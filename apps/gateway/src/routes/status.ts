import { createHyperdriveDb, createNeonHttpDb } from '@wireseal/db';
import {
  ALL_MODELS,
  createEmptyPassiveModelMetrics,
  type IncidentRecord,
  type ModelStatusRecord,
  type PassiveModelMetrics,
  type VerificationState,
} from '@wireseal/shared';
import { Hono } from 'hono';
import { resolveReceiptStore, safeWaitUntil, type AppEnv } from '../env.js';
import { authenticateRequest, verifyInternalSecretHeader } from '../lib/auth.js';
import {
  fetchLiveMultiProviderCatalogSync,
  isModelLiveAvailable,
  isRouteLiveAvailable,
} from '../lib/catalog-sync.js';
import { getUserDailyTelemetry } from '../lib/quota-do.js';
import { loadUnifiedModelStatusMap } from '../lib/router.js';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

async function fetchQuarantineIncidentsFromPostgres(
  env: AppEnv['Bindings'],
  limit: number,
): Promise<IncidentRecord[]> {
  const db = env.NEON_HD?.connectionString
    ? createHyperdriveDb(env.NEON_HD.connectionString, { maxConnections: 1 })
    : env.DATABASE_URL
      ? createNeonHttpDb(env.DATABASE_URL)
      : null;

  if (!db) {
    return [];
  }

  try {
    const rows = await db.query.modelQuarantineEvents.findMany({
      limit,
      orderBy: (table, { desc }) => [desc(table.createdAt)],
    });

    return rows.map((row) => ({
      id: `inc_quarantine_${row.id}`,
      type: 'drift-quarantine' as const,
      modelId: row.modelId,
      provider: row.upstreamProvider,
      ...(row.triggerReceiptId ? { receiptId: row.triggerReceiptId } : {}),
      detail: `[${row.action}] ${row.reason}`,
      createdAt: row.createdAt.toISOString(),
    }));
  } catch {
    // Non-fatal: D1 incidents still served cleanly
    return [];
  }
}

export const statusRoute = new Hono<AppEnv>()
  .get('/v1/status', async (c) => {
    const runtime = c.get('runtime');
    const nowMs = runtime.now();
    const generatedAt = new Date(nowMs).toISOString();
    const since24hIso = new Date(nowMs - TWENTY_FOUR_HOURS_MS).toISOString();
    const receiptStore = resolveReceiptStore(c.env, runtime.receiptStore);

    const statusMap = await loadUnifiedModelStatusMap(c.env);
    const hasV3Snapshot = Array.from(statusMap.values()).some((entry) => Boolean(entry.v3Record));

    let source: 'kv-snapshot' | 'live-fallback' = hasV3Snapshot ? 'kv-snapshot' : 'live-fallback';
    const records: ModelStatusRecord[] = [];

    if (hasV3Snapshot) {
      for (const model of ALL_MODELS) {
        const entry = statusMap.get(model.id);
        if (entry?.v3Record) {
          records.push(entry.v3Record);
        } else {
          records.push({
            modelId: model.id,
            liveAvailable: true,
            verificationState: 'catalog-live',
            trustScore: null,
            passive: createEmptyPassiveModelMetrics(),
            quantization: null,
            latestReceiptId: null,
            latestReceiptAt: null,
            activeProvider: model.routes[0]!.provider,
          });
        }
      }
    } else {
      source = 'live-fallback';
      const [catalogSync, passiveMetrics] = await Promise.all([
        fetchLiveMultiProviderCatalogSync({
          env: c.env,
          fetchImpl: runtime.fetchImpl,
          nowMs,
          onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
        }),
        receiptStore
          ? receiptStore
              .getPassiveMetrics24h(since24hIso)
              .catch((): Record<string, PassiveModelMetrics> => ({}))
          : Promise.resolve<Record<string, PassiveModelMetrics>>({}),
      ]);

      for (const model of ALL_MODELS) {
        const liveAvailable = isModelLiveAvailable(model, catalogSync);
        const passive = passiveMetrics[model.id] ?? createEmptyPassiveModelMetrics();
        const quantization = catalogSync.quantization[model.id] ?? null;

        let verificationState: VerificationState;
        if (!liveAvailable) {
          verificationState = 'offline';
        } else if (passive.observedCalls24h > 0) {
          verificationState = 'traffic-observed';
        } else {
          verificationState = 'catalog-live';
        }

        const activeRoute =
          model.routes.find((r) => isRouteLiveAvailable(r, catalogSync)) ?? model.routes[0]!;

        records.push({
          modelId: model.id,
          liveAvailable,
          verificationState,
          trustScore: null, // Honest V3.0 invariant: NEVER fabricate 85/100 without real challenge proof!
          passive,
          quantization,
          latestReceiptId: null,
          latestReceiptAt: passive.lastObservedAt,
          activeProvider: activeRoute.provider,
        });
      }
    }

    const modelsById: Record<string, ModelStatusRecord> = {};
    let liveModels = 0;
    let offlineModels = 0;
    let trafficObservedModels = 0;
    let challengeVerifiedModels = 0;
    let totalObservedCalls24h = 0;
    let totalSilentSwaps24h = 0;
    let totalToolBlocks24h = 0;

    for (const rec of records) {
      modelsById[rec.modelId] = rec;
      if (rec.liveAvailable) liveModels++;
      else offlineModels++;
      if (rec.verificationState === 'traffic-observed') trafficObservedModels++;
      if (rec.verificationState === 'challenge-verified') challengeVerifiedModels++;
      totalObservedCalls24h += rec.passive.observedCalls24h;
      totalSilentSwaps24h += rec.passive.silentSwapCount24h;
      totalToolBlocks24h += rec.passive.toolBlockCount24h;
    }

    return new Response(
      JSON.stringify({
        object: 'status_list',
        generated_at: generatedAt,
        source,
        summary: {
          total_models: records.length,
          live_models: liveModels,
          offline_models: offlineModels,
          traffic_observed_models: trafficObservedModels,
          challenge_verified_models: challengeVerifiedModels,
          total_observed_calls_24h: totalObservedCalls24h,
          total_silent_swaps_24h: totalSilentSwaps24h,
          total_tool_blocks_24h: totalToolBlocks24h,
        },
        models: modelsById,
        data: records,
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=15, s-maxage=30, stale-while-revalidate=60',
        },
      },
    );
  })
  .get('/v1/incidents', async (c) => {
    const runtime = c.get('runtime');
    const rawLimit = Number.parseInt(c.req.query('limit') ?? '50', 10);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, rawLimit) : 50;
    const receiptStore = resolveReceiptStore(c.env, runtime.receiptStore);

    const [receiptIncidents, quarantineIncidents] = await Promise.all([
      receiptStore
        ? receiptStore.listIncidents(limit).catch((): IncidentRecord[] => [])
        : Promise.resolve<IncidentRecord[]>([]),
      fetchQuarantineIncidentsFromPostgres(c.env, limit),
    ]);

    const deduped = new Map<string, IncidentRecord>();
    for (const item of [...receiptIncidents, ...quarantineIncidents]) {
      if (!deduped.has(item.id)) {
        deduped.set(item.id, item);
      }
    }

    const sorted = Array.from(deduped.values())
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, limit);

    return new Response(
      JSON.stringify({
        object: 'list',
        generated_at: new Date(runtime.now()).toISOString(),
        count: sorted.length,
        data: sorted,
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=15, s-maxage=30',
        },
      },
    );
  })
  .get('/v1/account/telemetry', async (c) => {
    const runtime = c.get('runtime');
    const nowMs = runtime.now();
    const internalAuth = await verifyInternalSecretHeader(c.req.raw.headers, c.env);

    let targetUserId: string;
    if (internalAuth.present) {
      if (!internalAuth.configured) {
        return c.json(
          {
            error: {
              message: 'Internal telemetry auth secret is not configured on gateway.',
              type: 'server_error',
              code: 'internal_secret_unconfigured',
            },
          },
          503,
        );
      }
      if (!internalAuth.valid) {
        return c.json(
          {
            error: {
              message: 'Invalid X-Wireseal-Internal-Secret header.',
              type: 'authentication_error',
              code: 'invalid_internal_secret',
            },
          },
          401,
        );
      }
      const queryUserId = c.req.query('userId')?.trim() || '';
      if (!queryUserId) {
        return c.json(
          {
            error: {
              message: 'Query parameter "userId" is required when authenticating with X-Wireseal-Internal-Secret.',
              type: 'invalid_request_error',
              code: 'missing_user_id',
            },
          },
          400,
        );
      }
      targetUserId = queryUserId;
    } else {
      const auth = await authenticateRequest(c);
      if (!auth.ok) {
        return c.json(
          {
            error: {
              message: auth.message,
              type: 'authentication_error',
              code: auth.code,
            },
          },
          auth.status,
        );
      }
      targetUserId = auth.principal.userId;
    }

    const day = c.req.query('day')?.trim() || undefined;
    const telemetry = await getUserDailyTelemetry(c.env, {
      userId: targetUserId,
      day,
      nowMs,
    });

    return new Response(JSON.stringify(telemetry), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'private, no-store',
      },
    });
  });
