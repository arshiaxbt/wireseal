import { createReceiptStore } from '@wireseal/db';
import type { ReceiptStore } from '@wireseal/shared';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { timingSafeSecretEqual } from './lib/crypto-keys.js';
import type { FetchLike } from './lib/upstream-client.js';
import { executeLiveProof } from './live-proof.js';
import {
  DEFAULT_TLOG_ORIGIN,
  loadVerifierState,
  type TelemetryDbWriter,
} from './merkle-publisher.js';
import { runScheduledTask } from './scheduler.js';
import {
  LiveProofRequestSchema,
  type UpstreamInvoker,
  type VerifierEnv,
} from './types.js';

export interface VerifierAppDependencies {
  readonly invoker?: UpstreamInvoker;
  readonly store?: ReceiptStore;
  readonly dbWriter?: TelemetryDbWriter | null;
  readonly fetchFn?: FetchLike;
}

type VerifierAppEnv = {
  Bindings: VerifierEnv;
};

function extractInternalSecret(authHeader: string | undefined, secretHeader: string | undefined): string {
  if (secretHeader?.trim()) {
    return secretHeader.trim();
  }
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  return '';
}

const requireInternalSecret = createMiddleware<VerifierAppEnv>(async (c, next) => {
  const configuredSecret = c.env.INTERNAL_VERIFIER_SECRET?.trim();
  if (!configuredSecret) {
    return c.json(
      {
        error: 'Internal verifier HTTP endpoint is disabled (INTERNAL_VERIFIER_SECRET not configured)',
      },
      503,
    );
  }

  const provided = extractInternalSecret(
    c.req.header('Authorization'),
    c.req.header('X-Wireseal-Internal-Secret'),
  );
  const authorized = await timingSafeSecretEqual(provided, configuredSecret);
  if (!authorized) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  await next();
});

const CronTriggerBodySchema = z
  .object({
    cron: z.string().trim().min(1).default('*/15 * * * *'),
  })
  .strict();

export function createVerifierApp(deps: VerifierAppDependencies = {}) {
  const app = new Hono<VerifierAppEnv>();

  app.get('/health', (c) =>
    c.json({
      ok: true,
      service: 'wireseal-verifier',
      environment: c.env.ENVIRONMENT ?? 'dev',
      driver: c.env.RECEIPT_STORE_DRIVER ?? 'd1',
      tlogOrigin: c.env.TLOG_ORIGIN ?? DEFAULT_TLOG_ORIGIN,
    }),
  );

  app.post('/internal/live-proof', requireInternalSecret, async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    const parsed = LiveProofRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: 'Invalid live-proof request payload',
          issues: parsed.error.issues,
        },
        400,
      );
    }

    try {
      const headerProviderKey = c.req.header('X-Provider-Key')?.trim() || undefined;
      const result = await executeLiveProof({
        env: c.env,
        request: {
          ...parsed.data,
          ...(headerProviderKey && !parsed.data.providerApiKey
            ? { providerApiKey: headerProviderKey }
            : {}),
        },
        invoker: deps.invoker,
        store: deps.store,
        fetchFn: deps.fetchFn,
      });
      return c.json(result, 200, {
        'Cache-Control': 'no-store',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const status =
        message.startsWith('Unknown Wireseal model') || message.startsWith('No eligible Zero-KYC')
          ? 400
          : 502;
      return c.json({ error: message }, status);
    }
  });

  app.get('/internal/status', requireInternalSecret, async (c) => {
    const { statuses, state } = await loadVerifierState(c.env.GATEWAY_KV);
    let checkpoint = null;
    try {
      const store =
        deps.store ??
        createReceiptStore({
          driver: c.env.RECEIPT_STORE_DRIVER ?? 'd1',
          d1: c.env.RECEIPTS_D1,
          r2: c.env.RECEIPTS_R2,
        });
      checkpoint = await store.getCheckpoint(c.env.TLOG_ORIGIN);
    } catch {
      checkpoint = null;
    }

    return c.json({
      ok: true,
      cursor: state.cursor,
      lastUpdatedAt: state.lastUpdatedAt,
      models: statuses,
      checkpoint,
    });
  });

  app.post('/internal/cron/trigger', requireInternalSecret, async (c) => {
    let rawBody: unknown = {};
    try {
      const text = await c.req.text();
      if (text.trim().length > 0) {
        rawBody = JSON.parse(text);
      }
    } catch {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    const parsed = CronTriggerBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid cron trigger body', issues: parsed.error.issues }, 400);
    }

    const summary = await runScheduledTask({
      cron: parsed.data.cron,
      env: c.env,
      invoker: deps.invoker,
      store: deps.store,
      dbWriter: deps.dbWriter,
      fetchFn: deps.fetchFn,
    });
    return c.json({ ok: true, summary });
  });

  app.notFound((c) => c.json({ error: 'Not Found' }, 404));
  app.onError((err, c) => {
    return c.json(
      {
        error: 'Internal Verifier Error',
        message: err instanceof Error ? err.message : 'Unexpected failure',
      },
      500,
    );
  });

  return app;
}

export type VerifierAppType = ReturnType<typeof createVerifierApp>;
