// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';
import { PROVIDER_LIST, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { adminJson, requireAdminApiRequest } from '@/lib/admin-auth';
import { appendAdminAuditLog } from '@/lib/admin-controls';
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
const VALID_PROVIDER_SET = new Set<string>(UPSTREAM_PROVIDER_IDS);

interface OutageEntry {
  reason: string;
  detectedAtMs: number;
  expiresAtMs: number;
}

interface ProviderOutagesKvRecord {
  version: 1;
  updatedAtMs: number;
  providers: Record<string, OutageEntry>;
}

const ProviderActionSchema = z.object({
  action: z.enum(['set_outage', 'clear_outage', 'clear_catalog_cache']),
  provider: z.string().trim().optional(),
  durationMinutes: z.number().int().min(5).max(1440).optional(),
  reason: z.string().trim().max(200).optional(),
});

function parseActiveOutagesRecord(rawJson: string | null, nowMs = Date.now()): Record<string, OutageEntry> {
  const active: Record<string, OutageEntry> = {};
  if (!rawJson) return active;
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return active;
    const root = parsed as Record<string, unknown>;
    const source =
      root.providers && typeof root.providers === 'object' && !Array.isArray(root.providers)
        ? (root.providers as Record<string, unknown>)
        : root;
    for (const [provider, val] of Object.entries(source)) {
      if (!VALID_PROVIDER_SET.has(provider)) continue;
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      const entry = val as Partial<OutageEntry>;
      if (
        typeof entry.expiresAtMs === 'number' &&
        Number.isFinite(entry.expiresAtMs) &&
        entry.expiresAtMs > nowMs
      ) {
        active[provider] = {
          reason:
            typeof entry.reason === 'string' && entry.reason.trim().length > 0
              ? entry.reason.trim()
              : 'maintenance',
          detectedAtMs:
            typeof entry.detectedAtMs === 'number' && Number.isFinite(entry.detectedAtMs)
              ? entry.detectedAtMs
              : nowMs,
          expiresAtMs: entry.expiresAtMs,
        };
      }
    }
    return active;
  } catch {
    return active;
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

function parseTelemetryFromKv(rawJson: string | null): {
  metrics: Map<string, TelemetryMetrics>;
  updatedAt: string | null;
} {
  const metrics = new Map<string, TelemetryMetrics>();
  if (!rawJson) return { metrics, updatedAt: null };
  try {
    const parsed = JSON.parse(rawJson) as {
      updatedAt?: unknown;
      providers?: Record<string, Record<string, unknown>>;
    };
    const updatedAt = typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null;
    if (!parsed.providers || typeof parsed.providers !== 'object') {
      return { metrics, updatedAt };
    }
    for (const [provider, row] of Object.entries(parsed.providers)) {
      if (!row || typeof row !== 'object') continue;
      const calls = Number(row.calls24h ?? 0);
      const successes = Number(row.successes24h ?? 0);
      const rateLimited = Number(row.rateLimit429Count24h ?? 0);
      const ttftSamples = Array.isArray(row.ttftSamplesMs)
        ? (row.ttftSamplesMs as number[])
        : [];
      metrics.set(provider, {
        calls24h: Number.isFinite(calls) ? calls : 0,
        successRatePct:
          calls > 0 ? Math.round((successes / calls) * 1000) / 10 : null,
        rateLimit429Pct:
          calls > 0 ? Math.round((rateLimited / calls) * 1000) / 10 : null,
        p50TtftMs: computeMedian(ttftSamples),
      });
    }
    return { metrics, updatedAt };
  } catch {
    return { metrics, updatedAt: null };
  }
}

function countPrunedRoutesByProvider(rawHealthJson: string | null): {
  counts: Map<string, number>;
  updatedAt: string | null;
} {
  const counts = new Map<string, number>();
  const snapshot = parseModelsHealthSnapshot(rawHealthJson);
  if (!snapshot) return { counts, updatedAt: null };

  for (const modelEntry of Object.values(snapshot.models)) {
    for (const [routeKey, routeEntry] of Object.entries(modelEntry.routes)) {
      if (routeEntry.state !== 'pruned') continue;
      const separatorIdx = routeKey.indexOf(':');
      const providerCandidate =
        separatorIdx > 0 ? routeKey.slice(0, separatorIdx) : routeKey;
      const matched = VALID_PROVIDER_SET.has(providerCandidate)
        ? providerCandidate
        : Array.from(VALID_PROVIDER_SET).find((id) =>
            routeKey.includes(`${id}:`) || routeKey.endsWith(`@${id}`) || routeKey === id,
          );
      if (matched) {
        counts.set(matched, (counts.get(matched) ?? 0) + 1);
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

  const [rawOutages, rawTelemetry, rawHealth] = kv
    ? await Promise.all([
        kv.get(KV_PROVIDER_OUTAGES_KEY, 'text').catch(() => null),
        kv.get(KV_OBSERVATORY_TELEMETRY_KEY, 'text').catch(() => null),
        kv.get(KV_MODELS_HEALTH_KEY, 'text').catch(() => null),
      ])
    : [null, null, null];

  const activeOutages = parseActiveOutagesRecord(rawOutages, nowMs);
  const kvTelemetry = parseTelemetryFromKv(rawTelemetry);
  const telemetryMap =
    kvTelemetry.metrics.size > 0
      ? kvTelemetry.metrics
      : await fetchFallbackObservatoryMetrics();
  const prunedInfo = countPrunedRoutesByProvider(rawHealth);

  const providers = PROVIDER_LIST.map((provider) => {
    const telemetry = telemetryMap.get(provider.id);
    const outage = activeOutages[provider.id] ?? null;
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
      outage,
    };
  });

  return adminJson({
    providers,
    activeOutages,
    healthUpdatedAt: prunedInfo.updatedAt,
    telemetryUpdatedAt: kvTelemetry.updatedAt,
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
    await appendAdminAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'provider.clear_catalog_cache',
      target: KV_CATALOG_LIVE_KEY,
      detail: 'Cleared live catalog cache key',
    });
    return adminJson({ ok: true, action, clearedKey: KV_CATALOG_LIVE_KEY });
  }

  if (!provider || !VALID_PROVIDER_SET.has(provider)) {
    return adminJson({ error: 'Invalid or missing upstream provider ID.' }, 400);
  }

  try {
    const rawOutages = await kv.get(KV_PROVIDER_OUTAGES_KEY, 'text').catch(() => null);
    const merged = parseActiveOutagesRecord(rawOutages, nowMs);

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
      await kv.put(KV_PROVIDER_OUTAGES_KEY, JSON.stringify(payload), {
        expirationTtl: ttlSeconds,
      });

      await appendAdminAuditLog({
        actorUserId: admin.userId,
        actorEmail: admin.email,
        action: 'provider.set_outage',
        target: provider,
        detail: `Paused for ${minutes}m (${entryReason})`,
      });

      return adminJson({
        ok: true,
        action,
        provider,
        outage: merged[provider],
      });
    }

    // clear_outage
    delete merged[provider];
    const remainingKeys = Object.keys(merged);
    if (remainingKeys.length === 0 && typeof kv.delete === 'function') {
      await kv.delete(KV_PROVIDER_OUTAGES_KEY);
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
      await kv.put(KV_PROVIDER_OUTAGES_KEY, JSON.stringify(payload), {
        expirationTtl: ttlSeconds,
      });
    }

    await appendAdminAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'provider.clear_outage',
      target: provider,
      detail: 'Restored provider from manual/active outage list',
    });

    return adminJson({ ok: true, action, provider });
  } catch {
    return adminJson({ error: 'Unable to update provider outage state.' }, 500);
  }
}
