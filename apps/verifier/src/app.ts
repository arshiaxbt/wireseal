// SPDX-License-Identifier: AGPL-3.0-only
import { createReceiptStore } from '@wireseal/db';
import {
  bytesToBase64Url,
  GATEWAY_VERSION,
  utf8ToBytes,
  type IncidentRecord,
  type ReceiptStore,
} from '@wireseal/shared';
import { captureSentryException } from '@wireseal/shared/telemetry/sentry';
import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import {
  DEFAULT_COMPACT_BATCH_LIMIT,
  DEFAULT_RECEIPT_RETENTION_DAYS,
  loadModelStatusRecords,
  runBatchCompaction,
} from './cron/compactor.js';
import { resolveSigningKeyMaterial, timingSafeSecretEqual, verifierJwks } from './lib/crypto-keys.js';
import { executeLiveProof, LiveProofError } from './lib/live-proof.js';
import type { FetchLike } from './lib/upstream-client.js';
import { DEFAULT_TLOG_ORIGIN, type TelemetryDbWriter } from './merkle-publisher.js';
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

const CompactRequestBodySchema = z
  .object({
    batchLimit: z.number().int().min(1).max(500).optional(),
    retentionDays: z.number().int().min(1).max(30).optional(),
  })
  .strict();

const AgentCardSignBodySchema = z
  .object({
    card: z
      .object({
        name: z.string().trim().min(1).max(200),
        version: z.string().trim().min(1).max(64),
        provider: z
          .object({
            organization: z.literal('Wireseal'),
            url: z.string().url(),
          })
          .passthrough(),
        supportedInterfaces: z.array(z.record(z.string(), z.unknown())).min(1),
      })
      .passthrough(),
  })
  .strict();

function canonicalizeJsonValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue);
  }
  const sorted: Record<string, unknown> = {};
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const [k, v] of entries) {
    if (v !== undefined) {
      sorted[k] = canonicalizeJsonValue(v);
    }
  }
  return sorted;
}

export function createVerifierApp(deps: VerifierAppDependencies = {}) {
  const app = new Hono<VerifierAppEnv>();

  app.get('/health', (c) =>
    c.json(
      {
        ok: true,
        service: 'wireseal-verifier',
        version: GATEWAY_VERSION,
        environment: c.env.ENVIRONMENT ?? 'dev',
        driver: c.env.RECEIPT_STORE_DRIVER ?? 'd1',
        tlogOrigin: c.env.TLOG_ORIGIN ?? DEFAULT_TLOG_ORIGIN,
      },
      200,
      { 'Cache-Control': 'no-store' },
    ),
  );

  const handleJwks = async (c: Context<VerifierAppEnv>) => {
    try {
      const signingKeys = await resolveSigningKeyMaterial(c.env);
      const jwks = verifierJwks(signingKeys.publicJwk, c.env);
      return new Response(JSON.stringify(jwks), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=300, s-maxage=3600',
        },
      });
    } catch (err) {
      return c.json(
        {
          error: 'signing_key_unavailable',
          message: err instanceof Error ? err.message : 'Signing key unavailable',
        },
        503,
      );
    }
  };

  app.get('/.well-known/wireseal-jwks.json', handleJwks);
  app.get('/v1/jwks', handleJwks);

  app.post('/internal/compact', requireInternalSecret, async (c) => {
    let rawBody: unknown = {};
    try {
      const text = await c.req.text();
      if (text.trim().length > 0) {
        rawBody = JSON.parse(text);
      }
    } catch {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    const parsed = CompactRequestBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid compact request body', issues: parsed.error.issues }, 400);
    }

    const summary = await runBatchCompaction({
      env: c.env,
      store: deps.store,
      fetchFn: deps.fetchFn,
      batchLimit: parsed.data.batchLimit ?? DEFAULT_COMPACT_BATCH_LIMIT,
      retentionDays: parsed.data.retentionDays ?? DEFAULT_RECEIPT_RETENTION_DAYS,
    });
    return c.json({ ok: true, summary }, 200, { 'Cache-Control': 'no-store' });
  });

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
      if (err instanceof LiveProofError) {
        return c.json(
          {
            error: err.code,
            code: err.code,
            message: err.message,
          },
          err.status,
        );
      }
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: 'upstream_error', code: 'upstream_error', message }, 502);
    }
  });

  app.get('/internal/status', requireInternalSecret, async (c) => {
    const models = await loadModelStatusRecords(c.env.GATEWAY_KV);
    let checkpoint = null;
    let incidents: IncidentRecord[] = [];
    try {
      const store =
        deps.store ??
        createReceiptStore({
          driver: c.env.RECEIPT_STORE_DRIVER ?? 'd1',
          d1: c.env.RECEIPTS_D1,
          r2: c.env.RECEIPTS_R2,
        });
      [checkpoint, incidents] = await Promise.all([
        store.getCheckpoint(c.env.TLOG_ORIGIN),
        store.listIncidents(50),
      ]);
    } catch {
      checkpoint = null;
      incidents = [];
    }

    return c.json({
      ok: true,
      models,
      checkpoint,
      incidentsCount: incidents.length,
      incidents,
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

  app.post('/internal/sign-agent-card', requireInternalSecret, async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    const parsed = AgentCardSignBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid agent card payload', issues: parsed.error.issues }, 400);
    }

    const { signatures: _ignored, ...unsignedCard } = parsed.data.card as Record<string, unknown>;
    const canonicalPayload = JSON.stringify(canonicalizeJsonValue(unsignedCard));
    if (canonicalPayload.length > 65_536) {
      return c.json({ error: 'Agent card payload too large' }, 413);
    }

    const keyMaterial = await resolveSigningKeyMaterial(c.env);
    const protectedHeader = JSON.stringify({ alg: 'EdDSA', kid: keyMaterial.keyId });
    const protectedB64u = bytesToBase64Url(utf8ToBytes(protectedHeader));
    const payloadB64u = bytesToBase64Url(utf8ToBytes(canonicalPayload));
    const signingInput = utf8ToBytes(`${protectedB64u}.${payloadB64u}`);
    const sigBuffer = await crypto.subtle.sign(
      { name: 'Ed25519' },
      keyMaterial.privateKey,
      signingInput,
    );

    return c.json(
      {
        protected: protectedB64u,
        signature: bytesToBase64Url(new Uint8Array(sigBuffer)),
        kid: keyMaterial.keyId,
      },
      200,
      { 'Cache-Control': 'no-store' },
    );
  });

  app.notFound((c) => c.json({ error: 'Not Found' }, 404));
  app.onError((err, c) => {
    const dsn = c.env?.SENTRY_DSN?.trim();
    if (dsn) {
      const sentryFetch: typeof fetch | undefined = deps.fetchFn
        ? ((input: RequestInfo | URL, init?: RequestInit) =>
            deps.fetchFn!(
              typeof input === 'string' || input instanceof URL ? input : input.url,
              init,
            )) as typeof fetch
        : undefined;
      const report = captureSentryException(
        dsn,
        err,
        {
          service: 'wireseal-verifier',
          environment: c.env?.ENVIRONMENT ?? 'dev',
          release: GATEWAY_VERSION,
          route: c.req.path,
          tags: {
            path: c.req.path,
            method: c.req.method,
          },
        },
        sentryFetch,
      ).catch(() => false);
      try {
        c.executionCtx.waitUntil(report);
      } catch {
        void report;
      }
    }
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
