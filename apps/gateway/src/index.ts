// SPDX-License-Identifier: AGPL-3.0-only
import { WIRESEAL_HEADERS, type ReceiptStore } from '@wireseal/shared';
import { captureSentryException } from '@wireseal/shared/telemetry/sentry';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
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
import { QuotaCoordinatorDO } from './lib/quota-do.js';
import { chatCompletionsRoute } from './routes/chat-completions.js';
import { healthRoute } from './routes/health.js';
import { jwksRoute } from './routes/jwks.js';
import { mcpRoute } from './routes/mcp.js';
import { mediaRoute } from './routes/media.js';
import { messagesRoute } from './routes/messages.js';
import { modelsRoute } from './routes/models.js';
import { openaiResponsesRoute } from './routes/openai-responses.js';
import { receiptsRoute } from './routes/receipts.js';
import { statusRoute } from './routes/status.js';
import { transparencyRoute } from './routes/transparency.js';

export interface CreateGatewayAppOptions {
  readonly fetchImpl?: typeof globalThis.fetch;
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
    'Retry-After',
    'WWW-Authenticate',
    'RateLimit-Policy',
    'RateLimit-Limit',
    'RateLimit-Remaining',
    'RateLimit-Reset',
  ]),
];
const DEFAULT_ALLOWED_CORS_HEADERS = [
  'Authorization',
  'Content-Type',
  'Accept',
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
  'X-Kado-Web-Search',
];

export function createGatewayApp(options: CreateGatewayAppOptions = {}) {
  const runtimeDeps: GatewayRuntimeDeps = {
    fetchImpl: options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init)),
    ...(options.receiptStore ? { receiptStore: options.receiptStore } : {}),
    ...(options.resolveProviderCredential
      ? { resolveProviderCredential: options.resolveProviderCredential }
      : {}),
    ...(options.resolveUserCredentials
      ? { resolveUserCredentials: options.resolveUserCredentials }
      : {}),
    ...(options.resolveUserCombos ? { resolveUserCombos: options.resolveUserCombos } : {}),
    sleepImpl:
      options.sleepImpl ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    ...(options.onApiKeyUsed ? { onApiKeyUsed: options.onApiKeyUsed } : {}),
    now: options.now ?? (() => Date.now()),
  };

  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    await next();
    const isApiSurface = c.req.path.startsWith('/v1/') || c.req.path === '/mcp';
    const applyStandardHeaders = (headers: Headers) => {
      headers.set('X-Robots-Tag', 'noindex, nofollow');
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
        if (!lowerSet.has(WIRESEAL_HEADERS.NEVER_STOP.toLowerCase())) {
          c.res.headers.set(
            'Access-Control-Allow-Headers',
            `${existing}, ${WIRESEAL_HEADERS.NEVER_STOP}`,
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

  app.use('*', async (c, next) => {
    c.set('runtime', runtimeDeps);
    await next();
  });

  const GLAMA_CLAIM_PAYLOAD = {
    $schema: 'https://glama.ai/mcp/schemas/connector.json',
    claim: 'glama_claim_TPlw5UFM_rNn6jzRbkwOncu6vVgVNPIL',
  } as const;

  const routes = app
    .get('/', (c) =>
      c.json(
        {
          name: 'Wireseal AI Gateway',
          status: 'ok',
          version: '5.1.0',
          docs: 'https://wireseal.dev/developers',
          openapi: 'https://wireseal.dev/openapi.json',
          endpoints: {
            health: '/health',
            models: '/v1/models',
            observatory: '/v1/observatory',
            chat_completions: '/v1/chat/completions',
            responses: '/v1/responses',
            messages: '/v1/messages',
            decisions: '/v1/decisions',
            mcp: '/mcp',
            jwks: '/.well-known/wireseal-jwks.json',
          },
        },
        200,
        {
          'Cache-Control': 'public, max-age=300',
        },
      ),
    )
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
    .route('/', openaiResponsesRoute)
    .route('/', messagesRoute)
    .route('/', receiptsRoute)
    .route('/', statusRoute)
    .route('/', jwksRoute)
    .route('/', transparencyRoute)
    .route('/', mcpRoute)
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
        { 'X-Robots-Tag': 'noindex, nofollow' },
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
      { 'X-Robots-Tag': 'noindex, nofollow' },
    );
  });

  app.onError((err, c) => {
    console.error('[wireseal-gateway] unhandled error:', err);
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
            release: '5.0.0',
            route: c.req.path,
            tags: {
              path: c.req.path,
              method: c.req.method,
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
        { 'X-Robots-Tag': 'noindex, nofollow' },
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
      { 'X-Robots-Tag': 'noindex, nofollow' },
    );
  });

  return routes;
}

const app = createGatewayApp();

export type AppType = typeof app;
export { QuotaCoordinatorDO };
export default app;
