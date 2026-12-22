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

const EXPOSED_CORS_HEADERS = [...new Set([...Object.values(WIRESEAL_HEADERS), 'Retry-After'])];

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

  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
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
    .route('/', transparencyRoute)
    .route('/', mcpRoute)
    .route('/', mediaRoute);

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
            release: '3.5.0',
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
