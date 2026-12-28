// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';
import { ALL_MODELS, PROVIDER_LIST, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import {
  adminJson,
  rejectUnsupportedAdminMethod,
  requireAdminApiRequest,
} from '@/lib/admin-auth';
import { appendAdminAuditLog, KV_PROVIDER_MANUAL_PAUSES_KEY } from '@/lib/admin-controls';
import { getCloudflareEnv, getGatewayServiceBinding } from '@/lib/runtime-env';
import { getPublicApiBaseUrl } from '@/lib/utils';
import {
  KV_CATALOG_LIVE_KEY,
  KV_MODELS_HEALTH_KEY,
  KV_PROVIDER_OUTAGES_KEY,
  parseModelsHealthSnapshot,
} from '@/lib/wireseal-data';

export const dynamic = 'force-dynamic';

const KV_OBSERVATORY_TELEMETRY_KEY = 'observatory:telemetry:v1';
const TELEMETRY_WINDOW_MS = 24 * 60 * 60 * 1000;
const VALID_PROVIDER_SET = new Set<string>(UPSTREAM_PROVIDER_IDS);

export interface StrictOutageEntry {
  reason: string;
  detectedAtMs: number;
  expiresAtMs: number;
}

interface ProviderOutagesKvRecord {
  version: 1;
  updatedAtMs: number;
  providers: Record<string, StrictOutageEntry>;
}

const ProviderActionSchema = z.object({
  action: z.enum(['set_outage', 'clear_outage', 'clear_catalog_cache']),
  provider: z.string().trim().optional(),
  durationMinutes: z.number().int().min(5).max(1440).optional(),
  reason: z.string().trim().max(200).optional(),
  expectedUpdatedAtMs: z.number().int().nonnegative().optional(),
});

/**
 * Strict outage record parser matching Gateway `catalog-sync.ts`:
 * requires non-empty `reason`, finite `detectedAtMs`, and finite `expiresAtMs > nowMs`.
 * Returns `ok: false` if KV JSON is malformed so read-modify-write never wipes retained pauses.
 */
function parseStrictOutagesRecord(
  rawJson: string | null,
  nowMs = Date.now(),
): { readonly ok: boolean; readonly entries: Record<string, StrictOutageEntry> } {
  if (rawJson === null) {
    return { ok: true, entries: {} };
  }
  const active: Record<string, StrictOutageEntry> = {};
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, entries: {} };
    }
    const root = parsed as Record<string, unknown>;
    const source =
      root.providers && typeof root.providers === 'object' && !Array.isArray(root.providers)
        ? (root.providers as Record<string, unknown>)
        : root;
    for (const [provider, val] of Object.entries(source)) {
      if (!VALID_PROVIDER_SET.has(provider)) continue;
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      const entry = val as Partial<StrictOutageEntry>;
      if (
        typeof entry.reason === 'string' &&
        entry.reason.trim().length > 0 &&
        typeof entry.detectedAtMs === 'number' &&
        Number.isFinite(entry.detectedAtMs) &&
        typeof entry.expiresAtMs === 'number' &&
        Number.isFinite(entry.expiresAtMs) &&
        entry.expiresAtMs > nowMs
      ) {
        active[provider] = {
          reason: entry.reason.trim(),
          detectedAtMs: entry.detectedAtMs,
          expiresAtMs: entry.expiresAtMs,
        };
      }
    }
    return { ok: true, entries: active };
  } catch {
    return { ok: false, entries: {} };
  }
}

function computeMedian(samples: readonly number[]): number | null {
  const valid = samples.filter((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0);
  if (valid.length === 0) return null;
  const sorted = [...valid].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return Math.round(sorted[mid]!);
  return Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

interface TelemetryMetrics {
  calls24h: number;
  successRatePct: number | null;
  rateLimit429Pct: number | null;
  p50TtftMs: number | null;
}

/**
 * Validates `version === 1` and current `windowStartMs` (< 24h old) so expired
 * observatory snapshots fall back cleanly to live Gateway `/v1/observatory`.
 */
function parseTelemetryFromKv(
  rawJson: string | null,
  nowMs = Date.now(),
): {
  valid: boolean;
  metrics: Map<string, TelemetryMetrics>;
  updatedAt: string | null;
} {
  const metrics = new Map<string, TelemetryMetrics>();
  if (!rawJson) return { valid: false, metrics, updatedAt: null };
  try {
    const parsed = JSON.parse(rawJson) as {
      version?: unknown;
      windowStartMs?: unknown;
      updatedAt?: unknown;
      providers?: Record<string, Record<string, unknown>>;
    };
    if (
      parsed.version !== 1 ||
      typeof parsed.windowStartMs !== 'number' ||
      !Number.isFinite(parsed.windowStartMs) ||
      nowMs - parsed.windowStartMs >= TELEMETRY_WINDOW_MS ||
      parsed.windowStartMs > nowMs + 60_000
    ) {
      return { valid: false, metrics, updatedAt: null };
    }
    const updatedAt = typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null;
    if (!parsed.providers || typeof parsed.providers !== 'object' || Array.isArray(parsed.providers)) {
      return { valid: false, metrics, updatedAt };
    }
    for (const [provider, row] of Object.entries(parsed.providers)) {
      if (!row || typeof row !== 'object') continue;
      const calls = Number(row.calls24h ?? 0);
      const successes = Number(row.successes24h ?? 0);
      const rateLimited = Number(row.rateLimit429Count24h ?? 0);
      const ttftSamples = Array.isArray(row.ttftSamplesMs) ? (row.ttftSamplesMs as number[]) : [];
      metrics.set(provider, {
        calls24h: Number.isFinite(calls) ? calls : 0,
        successRatePct: calls > 0 ? Math.round((successes / calls) * 1000) / 10 : null,
        rateLimit429Pct: calls > 0 ? Math.round((rateLimited / calls) * 1000) / 10 : null,
        p50TtftMs: computeMedian(ttftSamples),
      });
    }
    return { valid: true, metrics, updatedAt };
  } catch {
    return { valid: false, metrics, updatedAt: null };
  }
}

/**
 * Counts pruned routes strictly against current catalog routes using exact
 * `${route.provider}:${route.upstreamModelId}` keys (ignoring stale/unknown keys).
 */
function countPrunedRoutesByProvider(rawHealthJson: string | null): {
  counts: Map<string, number>;
  updatedAt: string | null;
} {
  const counts = new Map<string, number>();
  const snapshot = parseModelsHealthSnapshot(rawHealthJson);
  if (!snapshot) return { counts, updatedAt: null };

  const allCatalogModels = [...ALL_MODELS, ...MEDIA_MODELS];
  for (const model of allCatalogModels) {
    const modelHealth = snapshot.models[model.id];
    if (!modelHealth) continue;
    for (const route of model.routes) {
      const exactKey = `${route.provider}:${route.upstreamModelId}`;
      const routeEntry = modelHealth.routes[exactKey];
      if (routeEntry?.state === 'pruned') {
        counts.set(route.provider, (counts.get(route.provider) ?? 0) + 1);
      }
    }
  }
  return { counts, updatedAt: snapshot.updatedAt };
}

async function fetchFallbackObservatoryMetrics(): Promise<Map<string, TelemetryMetrics>> {
  const metrics = new Map<string, TelemetryMetrics>();
  try {
    const apiBase = getPublicApiBaseUrl().replace(/\/+$/, '');
    const gateway = await getGatewayServiceBinding();
    const req = new Request(`${apiBase}/v1/observatory`, {
      headers: { Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(4_000),
    });
    const res = gateway
      ? await gateway.fetch(req)
      : await fetch(req, { cache: 'no-store', redirect: 'manual' });
    if (res.status >= 300 || !res.ok) return metrics;
    const body = (await res.json().catch(() => null)) as {
      providers?: Array<Record<string, unknown>>;
    } | null;
    if (!Array.isArray(body?.providers)) return metrics;
    for (const row of body.providers) {
      const id = typeof row.provider === 'string' ? row.provider : '';
      if (!id) continue;
      metrics.set(id, {
        calls24h: Number(row.observedCalls24h ?? 0),
        successRatePct: typeof row.successRatePct === 'number' ? row.successRatePct : null,
        rateLimit429Pct: typeof row.rateLimit429Pct === 'number' ? row.rateLimit429Pct : null,
        p50TtftMs: typeof row.p50TtftMs === 'number' ? row.p50TtftMs : null,
      });
    }
  } catch {
    // Non-fatal fallback
  }
  return metrics;
}

export async function GET(request: Request) {
  const authResult = await requireAdminApiRequest(request);
  if (!authResult.ok) return authResult.response;

  const cfEnv = await getCloudflareEnv();
  const kv = cfEnv?.GATEWAY_KV;
  const nowMs = Date.now();

  const [rawManual, rawAuto, rawTelemetry, rawHealth] = kv
    ? await Promise.all([
        kv.get(KV_PROVIDER_MANUAL_PAUSES_KEY, 'text').catch(() => null),
        kv.get(KV_PROVIDER_OUTAGES_KEY, 'text').catch(() => null),
        kv.get(KV_OBSERVATORY_TELEMETRY_KEY, 'text').catch(() => null),
        kv.get(KV_MODELS_HEALTH_KEY, 'text').catch(() => null),
      ])
    : [null, null, null, null];

  const manualPauses = parseStrictOutagesRecord(rawManual, nowMs).entries;
  const autoOutages = parseStrictOutagesRecord(rawAuto, nowMs).entries;
  const kvTelemetry = parseTelemetryFromKv(rawTelemetry, nowMs);
  const telemetryMap =
    kvTelemetry.valid && kvTelemetry.metrics.size > 0
      ? kvTelemetry.metrics
      : await fetchFallbackObservatoryMetrics();
  const prunedInfo = countPrunedRoutesByProvider(rawHealth);

  const providers = PROVIDER_LIST.map((provider) => {
    const telemetry = telemetryMap.get(provider.id);
    const manualPause = manualPauses[provider.id] ?? null;
    const autoOutage = autoOutages[provider.id] ?? null;
    return {
      id: provider.id,
      name: provider.name,
      shortName: provider.shortName,
      privacyPolicy: provider.privacyPolicy,
      oauthSupported: provider.oauthSupported,
      calls24h: telemetry?.calls24h ?? 0,
      successRatePct: telemetry?.successRatePct ?? null,
      rateLimit429Pct: telemetry?.rateLimit429Pct ?? null,
      p50TtftMs: telemetry?.p50TtftMs ?? null,
      prunedRoutes: prunedInfo.counts.get(provider.id) ?? 0,
      manualPause,
      autoOutage,
      outage: manualPause ?? autoOutage,
    };
  });

  return adminJson({
    providers,
    manualPauses,
    autoOutages,
    activeOutages: { ...autoOutages, ...manualPauses },
    healthUpdatedAt: prunedInfo.updatedAt,
    telemetryUpdatedAt: kvTelemetry.valid ? kvTelemetry.updatedAt : null,
  });
}

export async function POST(request: Request) {
  const authResult = await requireAdminApiRequest(request, { mutate: true });
  if (!authResult.ok) return authResult.response;
  const { admin } = authResult;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return adminJson({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = ProviderActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return adminJson({ error: 'Invalid provider action payload.', issues: parsed.error.issues }, 400);
  }

  const cfEnv = await getCloudflareEnv();
  const kv = cfEnv?.GATEWAY_KV;
  if (!kv) {
    return adminJson({ error: 'GATEWAY_KV binding is unavailable.' }, 503);
  }

  const { action, provider, durationMinutes, reason } = parsed.data;
  const nowMs = Date.now();

  if (action === 'clear_catalog_cache') {
    if (typeof kv.delete === 'function') {
      await kv.delete(KV_CATALOG_LIVE_KEY);
    } else {
      await kv.put(KV_CATALOG_LIVE_KEY, '', { expirationTtl: 60 });
    }
    const auditRecorded = await appendAdminAuditLog({
      actorUserId: admin.userId,
      action: 'cache.delete_catalog_snapshot',
      targetType: 'cache',
      targetId: KV_CATALOG_LIVE_KEY,
      outcome: 'ok',
      status: 200,
    });
    return adminJson({
      ok: true,
      action,
      clearedKey: KV_CATALOG_LIVE_KEY,
      ...(auditRecorded ? {} : { auditWarning: true }),
    });
  }

  if (!provider || !VALID_PROVIDER_SET.has(provider)) {
    return adminJson({ error: 'Invalid or missing upstream provider ID.' }, 400);
  }

  try {
    // Strictly isolate manual pauses in `provider:manual-pause:v1` (NEVER touch `provider:outage:v1`).
    // Abort with 503 on KV read failure so retained manual pauses are never wiped.
    let rawManual: string | null;
    try {
      rawManual = await kv.get(KV_PROVIDER_MANUAL_PAUSES_KEY, 'text');
    } catch {
      return adminJson(
        { error: 'Failed to read existing manual pauses from KV; mutation aborted.' },
        503,
      );
    }

    const parsedManual = parseStrictOutagesRecord(rawManual, nowMs);
    if (!parsedManual.ok) {
      return adminJson(
        { error: 'Existing provider:manual-pause:v1 payload is invalid; mutation aborted.' },
        503,
      );
    }
    const existingUpdatedAtMs = (() => {
      if (!rawManual) return 0;
      try {
        const parsed = JSON.parse(rawManual) as { updatedAtMs?: unknown };
        return typeof parsed.updatedAtMs === 'number' && Number.isFinite(parsed.updatedAtMs)
          ? parsed.updatedAtMs
          : 0;
      } catch {
        return 0;
      }
    })();
    if (
      parsed.data.expectedUpdatedAtMs !== undefined &&
      parsed.data.expectedUpdatedAtMs !== existingUpdatedAtMs
    ) {
      return adminJson(
        {
          error: 'Provider manual pauses were updated concurrently. Refresh and retry.',
          code: 'provider_pause_conflict',
          currentUpdatedAtMs: existingUpdatedAtMs,
        },
        409,
      );
    }
    const merged = { ...parsedManual.entries };

    if (action === 'set_outage') {
      const minutes = durationMinutes ?? 60;
      const expiresAtMs = nowMs + minutes * 60_000;
      const entryReason = reason && reason.length > 0 ? reason : 'admin_manual_pause';
      merged[provider] = {
        reason: entryReason,
        detectedAtMs: nowMs,
        expiresAtMs,
      };
      const maxExpiresAtMs = Object.values(merged).reduce(
        (max, item) => Math.max(max, item.expiresAtMs),
        expiresAtMs,
      );
      const ttlSeconds = Math.max(60, Math.ceil((maxExpiresAtMs - nowMs) / 1000));
      const payload: ProviderOutagesKvRecord = {
        version: 1,
        updatedAtMs: nowMs,
        providers: merged,
      };
      await kv.put(KV_PROVIDER_MANUAL_PAUSES_KEY, JSON.stringify(payload), {
        expirationTtl: ttlSeconds,
      });

      const auditRecorded = await appendAdminAuditLog({
        actorUserId: admin.userId,
        action: 'provider.manual_pause',
        targetType: 'provider',
        targetId: provider,
        count: minutes,
        outcome: 'ok',
        status: 200,
      });

      return adminJson({
        ok: true,
        action,
        provider,
        updatedAtMs: nowMs,
        manualPause: merged[provider],
        outage: merged[provider],
        ...(auditRecorded ? {} : { auditWarning: true }),
      });
    }

    // clear_outage (removes ONLY from `provider:manual-pause:v1`)
    delete merged[provider];
    const remainingKeys = Object.keys(merged);
    if (remainingKeys.length === 0 && typeof kv.delete === 'function') {
      await kv.delete(KV_PROVIDER_MANUAL_PAUSES_KEY);
    } else {
      const maxExpiresAtMs = remainingKeys.reduce(
        (max, id) => Math.max(max, merged[id]!.expiresAtMs),
        nowMs + 60_000,
      );
      const ttlSeconds = Math.max(60, Math.ceil((maxExpiresAtMs - nowMs) / 1000));
      const payload: ProviderOutagesKvRecord = {
        version: 1,
        updatedAtMs: nowMs,
        providers: merged,
      };
      await kv.put(KV_PROVIDER_MANUAL_PAUSES_KEY, JSON.stringify(payload), {
        expirationTtl: ttlSeconds,
      });
    }

    const auditRecorded = await appendAdminAuditLog({
      actorUserId: admin.userId,
      action: 'provider.manual_restore',
      targetType: 'provider',
      targetId: provider,
      outcome: 'ok',
      status: 200,
    });

    return adminJson({
      ok: true,
      action,
      provider,
      updatedAtMs: remainingKeys.length === 0 ? 0 : nowMs,
      ...(auditRecorded ? {} : { auditWarning: true }),
    });
  } catch {
    await appendAdminAuditLog({
      actorUserId: admin.userId,
      action: action === 'set_outage' ? 'provider.manual_pause' : 'provider.manual_restore',
      targetType: 'provider',
      targetId: provider,
      outcome: 'error',
      status: 500,
    });
    return adminJson({ error: 'Unable to update manual provider pause state.' }, 500);
  }
}

export const PUT = rejectUnsupportedAdminMethod;
export const PATCH = rejectUnsupportedAdminMethod;
export const DELETE = rejectUnsupportedAdminMethod;
export const OPTIONS = rejectUnsupportedAdminMethod;
