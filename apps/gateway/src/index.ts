import { WIRESEAL_HEADERS, type ReceiptStore } from '@wireseal/shared';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type {
  ApiKeyUsedHook,
  AppEnv,
  GatewayRuntimeDeps,
  ProviderCredentialResolver,
  UserCredentialsListResolver,
} from './env.js';
import { QuotaCoordinatorDO } from './lib/quota-do.js';
import {
  HEADER_WIRESEAL_ATTEMPTED_PROVIDERS,
  HEADER_WIRESEAL_FAILOVER_COUNT,
  HEADER_WIRESEAL_MAPPED_FROM,
  HEADER_WIRESEAL_SILENT_SWAP,
  HEADER_WIRESEAL_TOOL_SAFETY,
  HEADER_WIRESEAL_ZDR_ENFORCED,
} from './lib/receipt-stream.js';
import { chatCompletionsRoute } from './routes/chat-completions.js';
import { healthRoute } from './routes/health.js';
import { jwksRoute } from './routes/jwks.js';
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
  readonly onApiKeyUsed?: ApiKeyUsedHook;
  readonly now?: () => number;
}

const EXPOSED_CORS_HEADERS = [
  ...Object.values(WIRESEAL_HEADERS),
  HEADER_WIRESEAL_FAILOVER_COUNT,
  HEADER_WIRESEAL_ATTEMPTED_PROVIDERS,
  HEADER_WIRESEAL_ZDR_ENFORCED,
  HEADER_WIRESEAL_TOOL_SAFETY,
  HEADER_WIRESEAL_SILENT_SWAP,
  HEADER_WIRESEAL_MAPPED_FROM,
  'Retry-After',
];

const ALLOWED_CORS_HEADERS = [
  'Authorization',
  'Content-Type',
  'Accept',
  'x-api-key',
  'anthropic-version',
  'anthropic-beta',
  'X-Wireseal-Allow-Fallback',
  'X-Wireseal-Persist-Receipt',
  'X-Wireseal-No-Training',
  'X-Wireseal-Zdr-Only',
  'X-Wireseal-Privacy',
  'X-Wireseal-Live-Proof',
  'X-Wireseal-Playground-Token',
  'X-Wireseal-Provider',
  'X-Wireseal-Provider-Auth',
  'X-Wireseal-Internal-Secret',
  'X-Turnstile-Token',
  'cf-turnstile-response',
  'X-Provider-Key',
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
    ...(options.onApiKeyUsed ? { onApiKeyUsed: options.onApiKeyUsed } : {}),
    now: options.now ?? (() => Date.now()),
  };

  const app = new Hono<AppEnv>();

  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ALLOWED_CORS_HEADERS,
      exposeHeaders: EXPOSED_CORS_HEADERS,
      maxAge: 86400,
    }),
  );

  app.use('*', async (c, next) => {
    c.set('runtime', runtimeDeps);
    await next();
  });

  const routes = app
    .route('/', healthRoute)
    .route('/', modelsRoute)
    .route('/', chatCompletionsRoute)
    .route('/', openaiResponsesRoute)
    .route('/', messagesRoute)
    .route('/', receiptsRoute)
    .route('/', statusRoute)
    .route('/', jwksRoute)
    .route('/', transparencyRoute);

  app.notFound((c) => {
    return c.json(
      {
        error: {
          message: `Route ${c.req.method} ${c.req.path} not found.`,
          type: 'not_found_error',
          code: 'route_not_found',
        },
      },
      404,
    );
  });

  app.onError((err, c) => {
    console.error('[wireseal-gateway] unhandled error:', err);
    return c.json(
      {
        error: {
          message: 'Internal gateway error.',
          type: 'server_error',
          code: 'internal_error',
        },
      },
      500,
    );
  });

  return routes;
}

const app = createGatewayApp();

export type AppType = typeof app;
export { QuotaCoordinatorDO };
export default app;
