// SPDX-License-Identifier: AGPL-3.0-only
import { GATEWAY_VERSION, WIRESEAL_HEADERS, type ReceiptStore } from '@wireseal/shared';
import { captureSentryException, diagnosticErrorType } from '@wireseal/shared/telemetry/sentry';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { routePath } from 'hono/route';
import {
  safeWaitUntil,
  type ApiKeyUsedHook,
  type AppEnv,
  type GatewayRuntimeDeps,
  type ProviderCredentialResolver,
  type SleepFn,
  type UserCombosResolver,
  type UserCredentialsListResolver,
} from './env.js';
import { AuthBackendUnavailableError, hasAuthHeader, verifySelfHostApiKey } from './lib/auth.js';
import { ClientAbortedError } from './lib/upstreams/types.js';
import { MAX_INFERENCE_BODY_BYTES, readBoundedRequestBytes } from './lib/body-limit.js';
import { DEFAULT_WEB_ORIGIN, getRequestOrigin, resolveWebOriginForOAuth } from './lib/origin.js';
import { QuotaCoordinatorDO, QuotaCoordinatorUnavailableError } from './lib/quota-do.js';
import { HEADER_WIRESEAL_COMPAT_FALLBACK } from './lib/receipt-stream.js';
import { chatCompletionsRoute } from './routes/chat-completions.js';
import { docsMcpRoute } from './routes/docs-mcp.js';
import { healthRoute } from './routes/health.js';
import { jwksRoute } from './routes/jwks.js';
import { mcpRoute } from './routes/mcp.js';
import { mediaRoute } from './routes/media.js';
import { messagesRoute } from './routes/messages.js';
import { modelsRoute } from './routes/models.js';
import { openaiResponsesRoute } from './routes/openai-responses.js';
import { receiptsRoute } from './routes/receipts.js';
import { routeExplainRoute } from './routes/route-explain.js';
import { sandboxRoute } from './routes/sandbox.js';
import { statusRoute } from './routes/status.js';
import { transparencyRoute } from './routes/transparency.js';

export interface CreateGatewayAppOptions {
  readonly standalone?: boolean;
  readonly fetchImpl?: typeof globalThis.fetch;
  /** DNS-pinned fetch for user-supplied outbound URLs (injected by `standalone.ts`). */
  readonly userOutboundFetchImpl?: typeof globalThis.fetch;
  readonly receiptStore?: ReceiptStore;
  readonly resolveProviderCredential?: ProviderCredentialResolver;
  readonly resolveUserCredentials?: UserCredentialsListResolver;
  readonly resolveUserCombos?: UserCombosResolver;
  readonly sleepImpl?: SleepFn;
  readonly onApiKeyUsed?: ApiKeyUsedHook;
  readonly now?: () => number;
}

const EXPOSED_CORS_HEADERS = [
  ...new Set([
    ...Object.values(WIRESEAL_HEADERS),
    HEADER_WIRESEAL_COMPAT_FALLBACK,
    'X-Wireseal-Sandbox',
    'Idempotency-Key',
    'Retry-After',
    'WWW-Authenticate',
    'RateLimit-Policy',
    'RateLimit-Limit',
    'RateLimit-Remaining',
    'RateLimit-Reset',
    'MCP-Protocol-Version',
    'Mcp-Method',
    'Mcp-Name',
  ]),
];
const DEFAULT_ALLOWED_CORS_HEADERS = [
  'Authorization',
  'Content-Type',
  'Accept',
  'Idempotency-Key',
  'MCP-Protocol-Version',
  'Mcp-Method',
  'Mcp-Name',
  'x-api-key',
  'anthropic-version',
  'anthropic-beta',
  WIRESEAL_HEADERS.PROVIDER_KEY,
  WIRESEAL_HEADERS.ALLOW_FALLBACK,
  WIRESEAL_HEADERS.ZDR_ONLY,
  'X-Wireseal-Zdr',
  WIRESEAL_HEADERS.PERSIST_RECEIPT,
  WIRESEAL_HEADERS.NEVER_STOP,
  WIRESEAL_HEADERS.CACHE,
  'X-Wireseal-Cache-Ttl',
  WIRESEAL_HEADERS.SESSION_ID,
  WIRESEAL_HEADERS.REDACT,
  WIRESEAL_HEADERS.REDACT_MODE,
  WIRESEAL_HEADERS.COMPACT,
  WIRESEAL_HEADERS.ONLINE,
  'X-Wireseal-Allow-Online-With-Zdr',
  WIRESEAL_HEADERS.PROVIDER_ORDER,
  WIRESEAL_HEADERS.PROVIDER_IGNORE,
  WIRESEAL_HEADERS.PROVIDER_ONLY,
  WIRESEAL_HEADERS.SORT,
  'X-Wireseal-Provider',
  'X-Wireseal-Provider-Auth',
  'X-Wireseal-Live-Proof',
  'X-Wireseal-Sandbox',
  'X-Kado-Web-Search',
];

const GATEWAY_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Resource-Policy': 'cross-origin',
};

function buildSecurityTxtBody(origin: string): string {
  const canonicalLines = [
    `Canonical: ${origin}/.well-known/security.txt`,
    ...(origin !== DEFAULT_WEB_ORIGIN
      ? [`Canonical: ${DEFAULT_WEB_ORIGIN}/.well-known/security.txt`]
      : []),
  ];
  return [
    'Contact: mailto:security@wireseal.dev',
    'Contact: https://github.com/arshiaxbt/wireseal/security/advisories/new',
    'Expires: 2027-12-25T00:00:00.000Z',
    'Preferred-Languages: en, fa',
    ...canonicalLines,
    'Policy: https://wireseal.dev/security',
    'Acknowledgments: https://github.com/arshiaxbt/wireseal/security/advisories',
    '',
  ].join('\n');
}

const PRINTABLE_ASCII_RE = /^[\x20-\x7E]{1,128}$/;

function sanitizeIdempotencyKey(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 128) return null;
  if (!PRINTABLE_ASCII_RE.test(trimmed)) return null;
  return trimmed;
}

export function createGatewayApp(options: CreateGatewayAppOptions = {}) {
  const runtimeDeps: GatewayRuntimeDeps = {
    fetchImpl: options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init)),
    ...(options.userOutboundFetchImpl
      ? { userOutboundFetchImpl: options.userOutboundFetchImpl }
      : {}),
    ...(options.receiptStore ? { receiptStore: options.receiptStore } : {}),
    ...(options.resolveProviderCredential
      ? { resolveProviderCredential: options.resolveProviderCredential }
      : {}),
    ...(options.resolveUserCredentials
      ? { resolveUserCredentials: options.resolveUserCredentials }
      : {}),
    ...(options.resolveUserCombos ? { resolveUserCombos: options.resolveUserCombos } : {}),
    ...(options.sleepImpl ? { sleepImpl: options.sleepImpl } : {}),
    ...(options.onApiKeyUsed ? { onApiKeyUsed: options.onApiKeyUsed } : {}),
    now: options.now ?? (() => Date.now()),
  };

  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    await next();
    const isApiSurface =
      c.req.path.startsWith('/v1/') || c.req.path === '/mcp' || c.req.path === '/docs/mcp';
    const sanitizedIdempotencyKey =
      c.req.method === 'POST' ? sanitizeIdempotencyKey(c.req.header('Idempotency-Key')) : null;
    const applyStandardHeaders = (headers: Headers) => {
      headers.set('X-Robots-Tag', 'noindex, nofollow');
      for (const [headerName, headerValue] of Object.entries(GATEWAY_SECURITY_HEADERS)) {
        headers.set(headerName, headerValue);
      }
      if (c.res.status === 401) {
        const existingWwwAuth = headers.get('WWW-Authenticate');
        if (!existingWwwAuth || !existingWwwAuth.includes('resource_metadata=')) {
          const origin = getRequestOrigin(c);
          headers.set(
            'WWW-Authenticate',
            `Bearer realm="wireseal", resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
          );
        }
      }
      if (sanitizedIdempotencyKey && !headers.has('Idempotency-Key')) {
        headers.set('Idempotency-Key', sanitizedIdempotencyKey);
      }
      if (isApiSurface) {
        const fallbackResetSec = String(
          Math.max(1, Math.ceil((60_000 - (runtimeDeps.now() % 60_000)) / 1000)),
        );
        const keyRateLimitRpm = typeof c.get === 'function' ? c.get('rateLimitRpm') : undefined;
        const effectiveLimit =
          typeof keyRateLimitRpm === 'number' && keyRateLimitRpm > 0 ? keyRateLimitRpm : 120;
        if (!headers.has('RateLimit-Policy')) {
          headers.set('RateLimit-Policy', `${effectiveLimit};w=60`);
        }
        if (!headers.has('RateLimit-Limit')) {
          headers.set('RateLimit-Limit', String(effectiveLimit));
        }
        if (!headers.has('RateLimit-Remaining')) {
          headers.set(
            'RateLimit-Remaining',
            c.res.status === 429 ? '0' : String(Math.max(0, effectiveLimit - 1)),
          );
        }
        if (!headers.has('RateLimit-Reset')) {
          headers.set('RateLimit-Reset', headers.get('Retry-After') || fallbackResetSec);
        }
      }
    };
    try {
      applyStandardHeaders(c.res.headers);
    } catch {
      const mutableHeaders = new Headers(c.res.headers);
      applyStandardHeaders(mutableHeaders);
      c.res = new Response(c.res.body, {
        status: c.res.status,
        statusText: c.res.statusText,
        headers: mutableHeaders,
      });
    }
    if (c.req.method === 'OPTIONS') {
      const existing = c.res.headers.get('Access-Control-Allow-Headers');
      if (!existing || existing.trim().length === 0) {
        c.res.headers.set('Access-Control-Allow-Headers', DEFAULT_ALLOWED_CORS_HEADERS.join(', '));
      } else {
        const lowerSet = new Set(
          existing
            .split(',')
            .map((h) => h.trim().toLowerCase())
            .filter(Boolean),
        );
        const extraAllowed: string[] = [];
        if (!lowerSet.has(WIRESEAL_HEADERS.NEVER_STOP.toLowerCase())) {
          extraAllowed.push(WIRESEAL_HEADERS.NEVER_STOP);
        }
        if (!lowerSet.has('idempotency-key')) {
          extraAllowed.push('Idempotency-Key');
        }
        for (const mcpHeader of ['MCP-Protocol-Version', 'Mcp-Method', 'Mcp-Name']) {
          if (!lowerSet.has(mcpHeader.toLowerCase())) {
            extraAllowed.push(mcpHeader);
          }
        }
        if (extraAllowed.length > 0) {
          c.res.headers.set(
            'Access-Control-Allow-Headers',
            `${existing}, ${extraAllowed.join(', ')}`,
          );
        }
      }
    }
  });

  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      exposeHeaders: EXPOSED_CORS_HEADERS,
      maxAge: 86400,
    }),
  );

  // Apply the single-user key before sandbox rewrites and normally public routes.
  app.use('*', async (c, next) => {
    const path = c.req.path;
    const protectedPath = path === '/api/models' ||
      ['/v1', '/mcp', '/docs/mcp'].some((prefix) => path === prefix || path.startsWith(prefix + '/'));
    if (!c.env?.WIRESEAL_SELFHOST_API_KEY || !protectedPath) return next();
    if (!(await verifySelfHostApiKey(c))) {
      return c.json(
        {
          ...(path.startsWith('/v1/messages') ? { type: 'error' } : {}),
          error: {
            type: 'authentication_error',
            code: hasAuthHeader(c.req.raw.headers) ? 'invalid_api_key' : 'missing_api_key',
            message: 'Provide the self-host API key via Authorization: Bearer or x-api-key.',
          },
        },
        401,
        { 'Cache-Control': 'no-store' },
      );
    }
    await next();
    // Public catalog and JWKS responses otherwise allow shared caching.
    c.header('Cache-Control', 'private, no-store');
  });

  const sandboxSubApp = new Hono<AppEnv>();
  sandboxSubApp.use('*', async (subC, subNext) => {
    subC.set('runtime', runtimeDeps);
    await subNext();
  });
  sandboxSubApp.route('/', sandboxRoute);

  app.use('*', async (c, next) => {
    c.set('runtime', runtimeDeps);
    const reqUrl = new URL(c.req.url);
    const reqHost = reqUrl.hostname.toLowerCase();
    if (!options.standalone && !c.env?.WIRESEAL_SELFHOST_API_KEY && reqHost === 'sandbox.wireseal.dev') {
      const p = reqUrl.pathname;
      const sandboxTargetPath =
        p === '/' || p === '/v1' || p === '/v1/'
          ? '/v1/sandbox'
          : p === '/v1/models'
            ? '/v1/sandbox/models'
            : p === '/v1/chat/completions'
              ? '/v1/sandbox/chat/completions'
              : p === '/v1/messages'
                ? '/v1/sandbox/messages'
                : p === '/v1/responses'
                  ? '/v1/sandbox/responses'
                  : null;
      if (sandboxTargetPath) {
        const rewrittenUrl = new URL(reqUrl.toString());
        rewrittenUrl.pathname = sandboxTargetPath;
        let forwardedBody: Uint8Array<ArrayBuffer> | undefined;
        if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
          const bodyRead = await readBoundedRequestBytes(c, MAX_INFERENCE_BODY_BYTES);
          if (!bodyRead.ok) {
            return c.json(
              {
                error: {
                  message:
                    bodyRead.reason === 'too_large'
                      ? 'Request body exceeds maximum 8 MiB limit.'
                      : 'Failed to read request body.',
                  type: 'invalid_request_error',
                  code: bodyRead.reason === 'too_large' ? 'payload_too_large' : 'invalid_body',
                },
              },
              bodyRead.reason === 'too_large' ? 413 : 400,
            );
          }
          forwardedBody = bodyRead.bytes;
        }
        const forwardedReq = new Request(rewrittenUrl.toString(), {
          method: c.req.method,
          headers: c.req.raw.headers,
          body: forwardedBody,
        });
        let execCtx: unknown;
        try {
          execCtx = c.executionCtx;
        } catch {
          execCtx = undefined;
        }
        return sandboxSubApp.fetch(
          forwardedReq,
          c.env,
          execCtx as Parameters<typeof sandboxSubApp.fetch>[2],
        );
      }
    }
    await next();
  });

  const GLAMA_CLAIM_PAYLOAD = {
    $schema: 'https://glama.ai/mcp/schemas/connector.json',
    claim: 'glama_claim_TPlw5UFM_rNn6jzRbkwOncu6vVgVNPIL',
  } as const;

  const routes = app
    .get('/', (c) => {
      const portal = resolveWebOriginForOAuth(getRequestOrigin(c), c.env);
      return c.json(
        {
          name: 'Wireseal AI Gateway',
          status: 'ok',
          version: GATEWAY_VERSION,
          docs: `${portal}/developers`,
          openapi: `${portal}/openapi.json`,
          discovery: {
            ard: `${portal}/.well-known/ard.json`,
            api_catalog: `${portal}/.well-known/api-catalog`,
            agent_card: `${portal}/.well-known/agent-card.json`,
            mcp: '/.well-known/mcp/server-card.json',
            docs_mcp: '/docs/mcp/server-card',
            auth: `${portal}/auth.md`,
            llms: `${portal}/llms.txt`,
            llms_full: `${portal}/llms-full.txt`,
            pricing: `${portal}/pricing.md`,
            skill: `${portal}/SKILL.md`,
            skills: `${portal}/.well-known/agent-skills/index.json`,
          },
          endpoints: {
            health: '/health',
            models: '/v1/models',
            observatory: '/v1/observatory',
            chat_completions: '/v1/chat/completions',
            route_explain: '/v1/route/explain',
            responses: '/v1/responses',
            messages: '/v1/messages',
            decisions: '/v1/decisions',
            sandbox: '/v1/sandbox',
            sandbox_models: '/v1/sandbox/models',
            sandbox_chat_completions: '/v1/sandbox/chat/completions',
            sandbox_messages: '/v1/sandbox/messages',
            sandbox_responses: '/v1/sandbox/responses',
            mcp: '/mcp',
            docs_mcp: '/docs/mcp',
            mcp_server_card: '/mcp/server-card',
            jwks: '/.well-known/wireseal-jwks.json',
            security_txt: '/.well-known/security.txt',
          },
        },
        200,
        {
          'Cache-Control': 'public, max-age=300',
          Link: `<${portal}/.well-known/api-catalog>; rel="api-catalog", <${portal}/openapi.json>; rel="service-desc"`,
        },
      );
    })
    .on('HEAD', '/', (c) => {
      c.header('Content-Type', 'application/json; charset=utf-8');
      c.header('Cache-Control', 'public, max-age=300');
      return c.body(null, 200);
    })
    .get('/robots.txt', (c) =>
      c.text('User-agent: *\nDisallow: /\n', 200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      }),
    )
    .get('/openapi.json', (c) => {
      const portal = resolveWebOriginForOAuth(getRequestOrigin(c), c.env);
      return new Response(null, {
        status: 308,
        headers: {
          Location: `${portal}/openapi.json`,
          'Cache-Control': 'public, max-age=3600',
        },
      });
    })
    .on('HEAD', '/openapi.json', (c) => {
      const portal = resolveWebOriginForOAuth(getRequestOrigin(c), c.env);
      return new Response(null, {
        status: 308,
        headers: {
          Location: `${portal}/openapi.json`,
          'Cache-Control': 'public, max-age=3600',
        },
      });
    })
    .get('/.well-known/security.txt', (c) => {
      const origin = getRequestOrigin(c);
      return new Response(buildSecurityTxtBody(origin), {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    })
    .get('/.well-known/glama.json', (c) =>
      c.json(GLAMA_CLAIM_PAYLOAD, 200, {
        'Cache-Control': 'public, max-age=3600',
      }),
    )
    .get('/mcp/.well-known/glama.json', (c) =>
      c.json(GLAMA_CLAIM_PAYLOAD, 200, {
        'Cache-Control': 'public, max-age=3600',
      }),
    )
    .route('/', healthRoute)
    .route('/', modelsRoute)
    .route('/', chatCompletionsRoute)
    .route('/', routeExplainRoute)
    .route('/', openaiResponsesRoute)
    .route('/', messagesRoute)
    .route('/', receiptsRoute)
    .route('/', sandboxRoute)
    .route('/', statusRoute)
    .route('/', jwksRoute)
    .route('/', transparencyRoute)
    .route('/', mcpRoute)
    .route('/', docsMcpRoute)
    .route('/', mediaRoute);

  app.notFound((c) => {
    const message = `Route ${c.req.method} ${c.req.path} not found.`;
    if (c.req.path.startsWith('/v1/messages')) {
      return c.json(
        {
          type: 'error',
          error: {
            type: 'not_found_error',
            message,
          },
        },
        404,
        {
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
          ...GATEWAY_SECURITY_HEADERS,
        },
      );
    }
    return c.json(
      {
        error: {
          message,
          type: 'not_found_error',
          code: 'route_not_found',
        },
      },
      404,
      {
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
        ...GATEWAY_SECURITY_HEADERS,
      },
    );
  });

  app.onError((err, c) => {
    if (err instanceof ClientAbortedError) {
      return new Response(null, { status: 499, headers: { 'Cache-Control': 'no-store', ...GATEWAY_SECURITY_HEADERS } });
    }
    if (err instanceof QuotaCoordinatorUnavailableError) {
      const anthropic = c.req.path.startsWith('/v1/messages');
      return c.json({
        ...(anthropic && { type: 'error' }),
        error: { type: anthropic ? 'api_error' : 'server_error', code: err.code, message: err.message },
      }, 503, { 'Cache-Control': 'no-store', 'Retry-After': '1', ...GATEWAY_SECURITY_HEADERS });
    }
    if (err instanceof AuthBackendUnavailableError) {
      return c.json(
        { error: { type: 'authentication_error', code: err.code, message: err.message } },
        503,
        { 'Cache-Control': 'no-store', 'Retry-After': '1', ...GATEWAY_SECURITY_HEADERS },
      );
    }
    const route = routePath(c, -1) || 'unknown';
    console.error('[wireseal-gateway] unhandled error:', diagnosticErrorType(err), route);
    const dsn = c.env?.SENTRY_DSN?.trim();
    if (dsn) {
      let fetchImpl: typeof globalThis.fetch | undefined;
      try {
        fetchImpl = c.get('runtime')?.fetchImpl;
      } catch {
        fetchImpl = runtimeDeps.fetchImpl;
      }
      safeWaitUntil(
        c,
        captureSentryException(
          dsn,
          err,
          {
            service: 'wireseal-gateway',
            environment: c.env?.ENVIRONMENT ?? 'dev',
            release: GATEWAY_VERSION,
            omitExceptionDetails: true,
            route,
            tags: {
              path: route,
              method: /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(c.req.method) ? c.req.method : 'other',
            },
          },
          fetchImpl ?? runtimeDeps.fetchImpl,
        ).catch(() => false),
      );
    }
    if (c.req.path.startsWith('/v1/messages')) {
      return c.json(
        {
          type: 'error',
          error: {
            type: 'api_error',
            message: 'Internal gateway error.',
          },
        },
        500,
        {
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
          ...GATEWAY_SECURITY_HEADERS,
        },
      );
    }
    return c.json(
      {
        error: {
          message: 'Internal gateway error.',
          type: 'server_error',
          code: 'internal_error',
        },
      },
      500,
      {
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
        ...GATEWAY_SECURITY_HEADERS,
      },
    );
  });

  return routes;
}

const app = createGatewayApp();

export type AppType = typeof app;
export { QuotaCoordinatorDO };
export default app;
