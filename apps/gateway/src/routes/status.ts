// SPDX-License-Identifier: AGPL-3.0-only
import { closeWiresealDb, createHyperdriveDb, createNeonHttpDb } from '@wireseal/db';
import {
  ALL_MODELS,
  createEmptyPassiveModelMetrics,
  challengeVerificationState,
  PROVIDER_RATE_WINDOW_DEFAULTS,
  UPSTREAM_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_IDS,
  type HourlyMetricBucket,
  type IncidentRecord,
  type ModelStatusRecord,
  type PassiveModelMetrics,
  type VerificationState,
} from '@wireseal/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  resolveReceiptStore,
  safeWaitUntil,
  type AppEnv,
} from '../env.js';
import {
  authenticateRequest,
  hasInferenceScope,
  invalidateEncryptedCredsIsolateCache,
  loadUserPoolPreferences,
  saveUserPoolPreferences,
  verifyInternalSecretHeader,
} from '../lib/auth.js';
import { readBoundedRequestText } from '../lib/body-limit.js';
import {
  fetchLiveMultiProviderCatalogSync,
  isModelLiveAvailable,
  isRouteLiveAvailable,
  readActiveProviderOutages,
  readCachedCatalogSyncV2,
  readModelHealthSnapshot,
} from '../lib/catalog-sync.js';
import {
  buildObservatorySnapshot,
  type ObservatorySnapshot,
} from '../lib/live-telemetry.js';
import { maybeTriggerPiggybackCompaction } from '../lib/piggyback-compactor.js';
import {
  clearProviderCooldown,
  getUserDailyTelemetry,
  parseStrictUtcDayBucket,
} from '../lib/quota-do.js';
import { readPublicCache, writePublicCache } from '../lib/public-cache.js';
import { loadUnifiedModelStatusSnapshot } from '../lib/router.js';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const ACTIVE_PROVIDER_SET = new Set<string>(UPSTREAM_PROVIDER_IDS);
export const MODELS_STATUS_MAX_AGE_MS = 30 * 60 * 1000; // 30 minutes
export const STATUS_ISOLATE_CACHE_TTL_MS = 15_000; // 15 seconds
const STATUS_CACHE_CONTROL = 'public, max-age=15, s-maxage=30, stale-while-revalidate=60';
const INCIDENTS_CACHE_CONTROL = 'public, max-age=15, s-maxage=30';

interface IsolateJsonCacheEntry {
  readonly body: string;
  readonly cachedAtMs: number;
}

const statusIsolateCache = new Map<string, IsolateJsonCacheEntry>();
const incidentsIsolateCache = new Map<string, IsolateJsonCacheEntry>();
const observatoryIsolateCache = new Map<string, IsolateJsonCacheEntry>();

export function resetStatusRouteCacheForTests(): void {
  statusIsolateCache.clear();
  incidentsIsolateCache.clear();
  observatoryIsolateCache.clear();
}

const KV_QUARANTINE_INCIDENTS_KEY = 'quarantine:incidents:v1';

async function fetchQuarantineIncidentsFromPostgres(
  env: AppEnv['Bindings'],
  limit: number,
  includeRetired: boolean,
): Promise<IncidentRecord[]> {
  if (env.GATEWAY_KV) {
    try {
      const cached = await env.GATEWAY_KV.get<IncidentRecord[]>(
        KV_QUARANTINE_INCIDENTS_KEY,
        'json',
      );
      if (Array.isArray(cached)) {
        return includeRetired ? cached : cached.filter((item) => ACTIVE_PROVIDER_SET.has(item.provider));
      }
    } catch {
      // Non-fatal: fall through to Neon Postgres
    }
  }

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
      where: includeRetired ? undefined : (table, { inArray }) =>
        inArray(table.upstreamProvider, [...UPSTREAM_PROVIDER_IDS]),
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
  } finally {
    await closeWiresealDb(db);
  }
}

async function listReceiptIncidents(
  store: NonNullable<ReturnType<typeof resolveReceiptStore>>,
  limit: number,
  includeRetired: boolean,
): Promise<IncidentRecord[]> {
  // The receipt store exposes only a newest-first limit. Grow the window
  // when retired providers occupy slots until the page is full or exhausted.
  for (let size = limit; ; size *= 2) {
    const rows = await store.listIncidents(size);
    if (includeRetired) return rows;
    const eligible = rows.filter((item) => ACTIVE_PROVIDER_SET.has(item.provider));
    if (eligible.length >= limit || rows.length < size) return eligible;
  }
}

const ClearCooldownBodySchema = z
  .object({
    userId: z.string().trim().min(1).max(200).optional(),
    provider: z.enum(UPSTREAM_PROVIDER_IDS).optional(),
    clearAll: z.boolean().optional(),
    keyLabel: z.string().trim().min(1).max(128).optional(),
  })
  .strict()
  .refine((data) => Boolean(data.provider || data.clearAll), {
    message: 'Either "provider" or "clearAll: true" is required.',
  });

const PoolPreferencesBodySchema = z
  .object({
    userId: z.string().trim().min(1).max(200).optional(),
    disabledZeroSignupPools: z.array(z.enum(ZERO_SIGNUP_CLOUD_PROVIDER_IDS)).max(32),
  })
  .strict();

function poolPreferencesUnavailable() {
  return Response.json({
    error: { code: 'pool_preferences_unavailable', type: 'server_error', message: 'Pool preferences unavailable.' },
  }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
}

export const statusRoute = new Hono<AppEnv>()
  .get('/v1/status', async (c) => {
    const runtime = c.get('runtime');
    const nowMs = runtime.now();

    const cacheKey = new Request(c.req.url, { method: 'GET' });
    const cached = await readPublicCache(cacheKey);
    if (cached) return cached;

    const isolateKey = c.env.WIRESEAL_ORIGIN?.trim() || 'default';
    const isolateHit = statusIsolateCache.get(isolateKey);
    if (
      isolateHit &&
      nowMs >= isolateHit.cachedAtMs &&
      nowMs - isolateHit.cachedAtMs < STATUS_ISOLATE_CACHE_TTL_MS
    ) {
      const hitRes = new Response(isolateHit.body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': STATUS_CACHE_CONTROL,
        },
      });
      safeWaitUntil(c, writePublicCache(cacheKey, hitRes));
      return hitRes;
    }

    const generatedAt = new Date(nowMs).toISOString();
    const since24hIso = new Date(nowMs - TWENTY_FOUR_HOURS_MS).toISOString();
    const receiptStore = resolveReceiptStore(c.env, runtime.receiptStore);

    const snapshot = await loadUnifiedModelStatusSnapshot(c.env, nowMs);
    maybeTriggerPiggybackCompaction(c, snapshot);
    const statusMap = snapshot.entries;
    const hasV3Snapshot = Array.from(statusMap.values()).some((entry) => Boolean(entry.v3Record));
    const effectiveUpdatedAtMs = snapshot.updatedAtMs ?? snapshot.newestEntryTimestampMs;
    const hasFreshV3Snapshot =
      hasV3Snapshot &&
      effectiveUpdatedAtMs !== null &&
      nowMs - effectiveUpdatedAtMs <= MODELS_STATUS_MAX_AGE_MS;

    let source: 'kv-snapshot' | 'live-fallback' = hasFreshV3Snapshot
      ? 'kv-snapshot'
      : 'live-fallback';
    const records: ModelStatusRecord[] = [];

    if (hasFreshV3Snapshot) {
      for (const model of ALL_MODELS) {
        const entry = statusMap.get(model.id);
        if (entry?.v3Record) {
          records.push({
            ...entry.v3Record,
            verificationState: entry.v3Record.verificationState === 'challenge-verified'
              ? challengeVerificationState(entry.v3Record.trustScore, entry.v3Record.challengeReceiptAt ?? entry.v3Record.latestReceiptAt, nowMs)
              : entry.v3Record.verificationState,
            hourly24h: entry.v3Record.hourly24h ?? [],
          });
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
            hourly24h: [],
          });
        }
      }
    } else {
      source = 'live-fallback';
      const [catalogSync, activeOutages, healthSnapshot, windowSummary] = await Promise.all([
        fetchLiveMultiProviderCatalogSync({
          env: c.env,
          fetchImpl: runtime.fetchImpl,
          nowMs,
          onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
        }),
        readActiveProviderOutages(c.env, nowMs),
        readModelHealthSnapshot(c.env, nowMs),
        receiptStore?.getCompactionWindowSummary24h
          ? receiptStore
              .getCompactionWindowSummary24h(since24hIso)
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      let passiveMetrics: Record<string, PassiveModelMetrics> =
        windowSummary?.passiveByModel ?? {};
      let hourlyMetrics: Record<string, readonly HourlyMetricBucket[]> =
        windowSummary?.hourlyByModel ?? {};

      if (!windowSummary && receiptStore) {
        const [fallbackPassive, fallbackHourly] = await Promise.all([
          receiptStore
            .getPassiveMetrics24h(since24hIso)
            .catch((): Record<string, PassiveModelMetrics> => ({})),
          receiptStore.getHourlyMetrics24h
            ? receiptStore
                .getHourlyMetrics24h(since24hIso)
                .catch((): Record<string, readonly HourlyMetricBucket[]> => ({}))
            : Promise.resolve<Record<string, readonly HourlyMetricBucket[]>>({}),
        ]);
        passiveMetrics = fallbackPassive;
        hourlyMetrics = fallbackHourly;
      }

      for (const model of ALL_MODELS) {
        const healthEntry = healthSnapshot?.models[model.id];
        const healthPruned =
          healthEntry !== undefined &&
          (healthEntry.state === 'pruned' ||
            (healthEntry.totalRoutes > 0 && healthEntry.healthyRoutes === 0));
        const isHealthyRoute = (r: (typeof model.routes)[number]) =>
          healthEntry?.routes[`${r.provider}:${r.upstreamModelId}`]?.state !== 'pruned' &&
          isRouteLiveAvailable(r, catalogSync, activeOutages, nowMs);
        const allRoutesPrunedInHealth =
          healthEntry !== undefined &&
          model.routes.length > 0 &&
          model.routes.every(
            (r) => healthEntry.routes[`${r.provider}:${r.upstreamModelId}`]?.state === 'pruned',
          );
        const liveAvailable =
          !healthPruned &&
          !allRoutesPrunedInHealth &&
          isModelLiveAvailable(model, catalogSync, activeOutages, nowMs) &&
          (!healthEntry || model.routes.some(isHealthyRoute));
        const passive = passiveMetrics[model.id] ?? createEmptyPassiveModelMetrics();
        const quantization = catalogSync.quantization[model.id] ?? null;
        const hourly24h = (hourlyMetrics[model.id] ?? []).slice(-24);

        let verificationState: VerificationState;
        if (!liveAvailable) {
          verificationState = 'offline';
        } else if (passive.observedCalls24h > 0) {
          verificationState = 'traffic-observed';
        } else {
          verificationState = 'catalog-live';
        }

        const activeRoute =
          model.routes.find(isHealthyRoute) ??
          model.routes.find(
            (r) => healthEntry?.routes[`${r.provider}:${r.upstreamModelId}`]?.state !== 'pruned',
          ) ??
          model.routes[0]!;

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
          hourly24h,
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

    const responseBody = JSON.stringify({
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
    });

    statusIsolateCache.set(isolateKey, { body: responseBody, cachedAtMs: nowMs });

    const response = new Response(responseBody, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': STATUS_CACHE_CONTROL,
      },
    });

    safeWaitUntil(c, writePublicCache(cacheKey, response));

    return response;
  })
  .get('/v1/observatory', async (c) => {
    const runtime = c.get('runtime');
    const nowMs = runtime.now();

    const cacheKey = new Request(c.req.url, { method: 'GET' });
    const cached = await readPublicCache(cacheKey);
    if (cached) return cached;

    const isolateKey = c.env.WIRESEAL_ORIGIN?.trim() || 'default';
    const isolateHit = observatoryIsolateCache.get(isolateKey);
    if (
      isolateHit &&
      nowMs >= isolateHit.cachedAtMs &&
      nowMs - isolateHit.cachedAtMs < 60_000
    ) {
      const hitRes = new Response(isolateHit.body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=120',
        },
      });
      safeWaitUntil(c, writePublicCache(cacheKey, hitRes));
      return hitRes;
    }

    const receiptStore = resolveReceiptStore(c.env, runtime.receiptStore);
    const snapshot: ObservatorySnapshot = await buildObservatorySnapshot({
      env: c.env,
      fetchImpl: runtime.fetchImpl,
      nowMs,
      receiptStore,
    });
    const responseBody = JSON.stringify(snapshot);
    observatoryIsolateCache.set(isolateKey, { body: responseBody, cachedAtMs: nowMs });

    const response = new Response(responseBody, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=120',
      },
    });
    safeWaitUntil(c, writePublicCache(cacheKey, response));
    return response;
  })
  .get('/v1/incidents', async (c) => {
    const runtime = c.get('runtime');
    const nowMs = runtime.now();
    const rawLimit = Number.parseInt(c.req.query('limit') ?? '50', 10);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, rawLimit) : 50;
    const includeRetired = c.req.query('include_retired') === 'true';

    const cacheKey = new Request(c.req.url, { method: 'GET' });
    const cached = await readPublicCache(cacheKey);
    if (cached) return cached;

    const isolateKey = `${c.env.WIRESEAL_ORIGIN?.trim() || 'default'}:${limit}:${includeRetired ? 'all' : 'active'}`;
    const isolateHit = incidentsIsolateCache.get(isolateKey);
    if (
      isolateHit &&
      nowMs >= isolateHit.cachedAtMs &&
      nowMs - isolateHit.cachedAtMs < STATUS_ISOLATE_CACHE_TTL_MS
    ) {
      const hitRes = new Response(isolateHit.body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': INCIDENTS_CACHE_CONTROL,
        },
      });
      safeWaitUntil(c, writePublicCache(cacheKey, hitRes));
      return hitRes;
    }

    const receiptStore = resolveReceiptStore(c.env, runtime.receiptStore);

    const [receiptIncidents, quarantineIncidents] = await Promise.all([
      receiptStore
        ? listReceiptIncidents(receiptStore, limit, includeRetired).catch((): IncidentRecord[] => [])
        : Promise.resolve<IncidentRecord[]>([]),
      fetchQuarantineIncidentsFromPostgres(c.env, limit, includeRetired),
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

    const responseBody = JSON.stringify({
      object: 'list',
      generated_at: new Date(nowMs).toISOString(),
      count: sorted.length,
      data: sorted,
    });

    incidentsIsolateCache.set(isolateKey, { body: responseBody, cachedAtMs: nowMs });

    const response = new Response(responseBody, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': INCIDENTS_CACHE_CONTROL,
      },
    });

    safeWaitUntil(c, writePublicCache(cacheKey, response));

    return response;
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

    const rawDay = c.req.query('day')?.trim();
    let day: string | undefined;
    if (rawDay) {
      const parsedDay = parseStrictUtcDayBucket(rawDay);
      if (!parsedDay) {
        return c.json(
          {
            error: {
              message: 'Query parameter "day" must be a valid UTC calendar date (YYYY-MM-DD).',
              type: 'invalid_request_error',
              code: 'invalid_day',
            },
          },
          400,
        );
      }
      day = parsedDay;
    }
    const rawWindow = c.req.query('window')?.trim().toLowerCase();
    const rawDays = c.req.query('days')?.trim();
    const windowDays =
      rawWindow === '24h' || rawWindow === '1d'
        ? 1
        : rawWindow === '7d'
          ? 7
          : rawWindow === '30d'
            ? 30
            : undefined;
    const parsedDays = rawDays ? Number.parseInt(rawDays, 10) : undefined;
    const days =
      windowDays !== undefined
        ? windowDays
        : parsedDays !== undefined && Number.isFinite(parsedDays)
          ? parsedDays
          : undefined;
    const telemetry = await getUserDailyTelemetry(c.env, {
      userId: targetUserId,
      day,
      ...(days !== undefined ? { days } : {}),
      nowMs,
    });

    return new Response(JSON.stringify(telemetry), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'private, no-store',
      },
    });
  })
  .get('/v1/account/quotas', async (c) => {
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
      const queryOrHeaderUserId =
        c.req.query('userId')?.trim() || c.req.header('x-wireseal-user-id')?.trim() || '';
      if (!queryOrHeaderUserId) {
        return c.json(
          {
            error: {
              message:
                'Query parameter "userId" or header "X-Wireseal-User-Id" is required when authenticating with X-Wireseal-Internal-Secret.',
              type: 'invalid_request_error',
              code: 'missing_user_id',
            },
          },
          400,
        );
      }
      targetUserId = queryOrHeaderUserId;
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
      if (auth.principal.isPlayground) {
        return c.json(
          {
            error: {
              message: 'Personal Wireseal API key (wsl_live_...) is required to read account quotas.',
              type: 'authentication_error',
              code: 'api_key_required',
            },
          },
          401,
        );
      }
      targetUserId = auth.principal.userId;
    }

    const currentUtcDay = new Date(nowMs).toISOString().slice(0, 10);
    const rawDay = c.req.query('day')?.trim();
    if (rawDay) {
      const parsedDay = parseStrictUtcDayBucket(rawDay);
      if (!parsedDay || parsedDay !== currentUtcDay) {
        return c.json(
          {
            error: {
              message:
                'Query parameter "day" on /v1/account/quotas must be today\'s valid UTC date (YYYY-MM-DD) or omitted.',
              type: 'invalid_request_error',
              code: 'invalid_day',
            },
          },
          400,
        );
      }
    }

    const [telemetry, poolPrefs, activeOutages, cachedCatalog] = await Promise.all([
      getUserDailyTelemetry(c.env, {
        userId: targetUserId,
        day: currentUtcDay,
        days: 1,
        nowMs,
      }),
      loadUserPoolPreferences({
        userId: targetUserId,
        env: c.env,
        nowMs,
      }),
      readActiveProviderOutages(c.env, nowMs),
      readCachedCatalogSyncV2(c.env, nowMs),
    ]);

    const offlineProviderSet = new Set<string>();
    for (const [providerId, outage] of activeOutages.entries()) {
      if (outage.expiresAtMs > nowMs) {
        offlineProviderSet.add(providerId);
      }
    }
    if (cachedCatalog) {
      for (const [providerId, entry] of Object.entries(cachedCatalog.providers)) {
        if (
          entry.source === 'provider-offline' ||
          (entry.source !== 'fallback-catalog' && entry.ids.size === 0)
        ) {
          offlineProviderSet.add(providerId);
        }
      }
    }
    const offlineProviders = Array.from(offlineProviderSet).sort();

    return new Response(
      JSON.stringify({
        available: true,
        userId: targetUserId,
        day: telemetry.day,
        byProvider: telemetry.byProvider,
        activeCooldowns: telemetry.activeCooldowns,
        upstreamRateLimits: telemetry.upstreamRateLimits,
        disabledZeroSignupProviders: poolPrefs.disabledZeroSignupPools,
        offlineProviders,
        providerDefaults: PROVIDER_RATE_WINDOW_DEFAULTS,
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'private, no-store',
        },
      },
    );
  })
  .post('/v1/account/cooldowns/clear', async (c) => {
    const internalAuth = await verifyInternalSecretHeader(c.req.raw.headers, c.env);
    let authenticatedUserId: string | null = null;

    if (internalAuth.present) {
      if (!internalAuth.configured) {
        return c.json(
          {
            error: {
              message: 'Internal cooldown auth secret is not configured on gateway.',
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
      if (auth.principal.isPlayground) {
        return c.json(
          {
            error: {
              message: 'Personal Wireseal API key (wsl_live_...) is required to clear cooldowns.',
              type: 'authentication_error',
              code: 'api_key_required',
            },
          },
          401,
        );
      }
      if (!hasInferenceScope(auth.principal)) {
        return c.json(
          {
            error: {
              message:
                'This OAuth token is restricted to read-only MCP scopes (mcp:read) and cannot modify provider cooldowns.',
              type: 'permission_error',
              code: 'insufficient_scope',
            },
          },
          403,
        );
      }
      authenticatedUserId = auth.principal.userId;
    }

    const bodyResult = await readBoundedRequestText(c);
    if (!bodyResult.ok) {
      return c.json(
        {
          error: {
            message:
              bodyResult.reason === 'too_large'
                ? 'Request body exceeds maximum 8 MiB limit.'
                : 'Failed to read request body.',
            type: 'invalid_request_error',
            code: bodyResult.reason === 'too_large' ? 'payload_too_large' : 'invalid_body',
          },
        },
        bodyResult.reason === 'too_large' ? 413 : 400,
      );
    }

    let rawBody: unknown;
    try {
      rawBody = JSON.parse(bodyResult.text);
    } catch {
      return c.json(
        {
          error: {
            message: 'Request body must be valid JSON.',
            type: 'invalid_request_error',
            code: 'invalid_json',
          },
        },
        400,
      );
    }

    const parsed = ClearCooldownBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
            type: 'invalid_request_error',
            code: 'invalid_request_schema',
          },
        },
        400,
      );
    }

    let targetUserId: string;
    if (internalAuth.present) {
      if (!parsed.data.userId) {
        return c.json(
          {
            error: {
              message: 'Body field "userId" is required when authenticating with X-Wireseal-Internal-Secret.',
              type: 'invalid_request_error',
              code: 'missing_user_id',
            },
          },
          400,
        );
      }
      targetUserId = parsed.data.userId;
    } else {
      if (parsed.data.userId && parsed.data.userId !== authenticatedUserId) {
        return c.json(
          {
            error: {
              message: 'Callers may only clear cooldowns belonging to their own userId.',
              type: 'permission_error',
              code: 'forbidden_user_id',
            },
          },
          403,
        );
      }
      targetUserId = authenticatedUserId!;
    }

    // Immediately evict this isolate's RAM credential cache so freshly connected OAuth/BYOK keys
    // become routable on the very next request without waiting for isolate TTL expiry.
    invalidateEncryptedCredsIsolateCache(targetUserId);

    const result = await clearProviderCooldown(c.env, {
      userId: targetUserId,
      ...(parsed.data.provider ? { provider: parsed.data.provider } : {}),
      ...(parsed.data.clearAll ? { clearAll: true } : {}),
      ...(parsed.data.keyLabel ? { keyLabel: parsed.data.keyLabel } : {}),
    });

    return new Response(
      JSON.stringify({
        ok: true,
        userId: targetUserId,
        ...result,
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'private, no-store',
        },
      },
    );
  })
  .get('/v1/account/pool-preferences', async (c) => {
    const runtime = c.get('runtime');
    const nowMs = runtime.now();
    const internalAuth = await verifyInternalSecretHeader(c.req.raw.headers, c.env);

    let targetUserId: string;
    if (internalAuth.present) {
      if (!internalAuth.configured) {
        return c.json(
          {
            error: {
              message: 'Internal auth secret is not configured on gateway.',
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
      const queryOrHeaderUserId =
        c.req.query('userId')?.trim() || c.req.header('x-wireseal-user-id')?.trim() || '';
      if (!queryOrHeaderUserId) {
        return c.json(
          {
            error: {
              message:
                'Query parameter "userId" or header "X-Wireseal-User-Id" is required when authenticating with X-Wireseal-Internal-Secret.',
              type: 'invalid_request_error',
              code: 'missing_user_id',
            },
          },
          400,
        );
      }
      targetUserId = queryOrHeaderUserId;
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
      if (auth.principal.isPlayground) {
        return c.json(
          {
            error: {
              message: 'Personal Wireseal API key (wsl_live_...) is required to read pool preferences.',
              type: 'authentication_error',
              code: 'api_key_required',
            },
          },
          401,
        );
      }
      targetUserId = auth.principal.userId;
    }

    const prefs = await loadUserPoolPreferences({
      userId: targetUserId,
      env: c.env,
      nowMs,
    });
    if (prefs.unavailable) return poolPreferencesUnavailable();
    const disabledSet = new Set(prefs.disabledZeroSignupPools);
    const enabledZeroSignupPools = ZERO_SIGNUP_CLOUD_PROVIDER_IDS.filter(
      (pid) => !disabledSet.has(pid),
    );

    return new Response(
      JSON.stringify({
        userId: targetUserId,
        disabledZeroSignupPools: prefs.disabledZeroSignupPools,
        enabledZeroSignupPools,
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'private, no-store',
        },
      },
    );
  })
  .put('/v1/account/pool-preferences', async (c) => {
    const runtime = c.get('runtime');
    const nowMs = runtime.now();
    const internalAuth = await verifyInternalSecretHeader(c.req.raw.headers, c.env);
    let authenticatedUserId: string | null = null;

    if (internalAuth.present) {
      if (!internalAuth.configured) {
        return c.json(
          {
            error: {
              message: 'Internal auth secret is not configured on gateway.',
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
      if (auth.principal.isPlayground) {
        return c.json(
          {
            error: {
              message: 'Personal Wireseal API key (wsl_live_...) is required to update pool preferences.',
              type: 'authentication_error',
              code: 'api_key_required',
            },
          },
          401,
        );
      }
      if (!hasInferenceScope(auth.principal)) {
        return c.json(
          {
            error: {
              message:
                'This OAuth token is restricted to read-only MCP scopes (mcp:read) and cannot modify pool preferences.',
              type: 'permission_error',
              code: 'insufficient_scope',
            },
          },
          403,
        );
      }
      authenticatedUserId = auth.principal.userId;
    }

    const bodyResult = await readBoundedRequestText(c);
    if (!bodyResult.ok) {
      return c.json(
        {
          error: {
            message:
              bodyResult.reason === 'too_large'
                ? 'Request body exceeds maximum 8 MiB limit.'
                : 'Failed to read request body.',
            type: 'invalid_request_error',
            code: bodyResult.reason === 'too_large' ? 'payload_too_large' : 'invalid_body',
          },
        },
        bodyResult.reason === 'too_large' ? 413 : 400,
      );
    }

    let rawBody: unknown;
    try {
      rawBody = JSON.parse(bodyResult.text);
    } catch {
      return c.json(
        {
          error: {
            message: 'Request body must be valid JSON.',
            type: 'invalid_request_error',
            code: 'invalid_json',
          },
        },
        400,
      );
    }

    const parsed = PoolPreferencesBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
            type: 'invalid_request_error',
            code: 'invalid_request_schema',
          },
        },
        400,
      );
    }

    let targetUserId: string;
    if (internalAuth.present) {
      const resolvedInternalUserId =
        parsed.data.userId ||
        c.req.header('x-wireseal-user-id')?.trim() ||
        c.req.query('userId')?.trim() ||
        '';
      if (!resolvedInternalUserId) {
        return c.json(
          {
            error: {
              message:
                'Field "userId" or header "X-Wireseal-User-Id" is required when authenticating with X-Wireseal-Internal-Secret.',
              type: 'invalid_request_error',
              code: 'missing_user_id',
            },
          },
          400,
        );
      }
      targetUserId = resolvedInternalUserId;
    } else {
      if (parsed.data.userId && parsed.data.userId !== authenticatedUserId) {
        return c.json(
          {
            error: {
              message: 'Callers may only modify pool preferences belonging to their own userId.',
              type: 'permission_error',
              code: 'forbidden_user_id',
            },
          },
          403,
        );
      }
      targetUserId = authenticatedUserId!;
    }

    const saved = await saveUserPoolPreferences({
      userId: targetUserId,
      env: c.env,
      disabledZeroSignupPools: parsed.data.disabledZeroSignupPools,
      nowMs,
    }).catch(() => null);
    if (!saved) return poolPreferencesUnavailable();
    const disabledSet = new Set(saved.disabledZeroSignupPools);
    const enabledZeroSignupPools = ZERO_SIGNUP_CLOUD_PROVIDER_IDS.filter(
      (pid) => !disabledSet.has(pid),
    );

    return new Response(
      JSON.stringify({
        ok: true,
        userId: targetUserId,
        disabledZeroSignupPools: saved.disabledZeroSignupPools,
        enabledZeroSignupPools,
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'private, no-store',
        },
      },
    );
  });
