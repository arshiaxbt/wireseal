// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { getLiveModelRoutes, toOfflineProviderSet } from '@/lib/model-availability';
import {
  cloneMutableCachedResponse,
  getEdgeCache,
  putEdgeCacheAsync,
} from '@/lib/edge-cache';
import {
  getWiresealDirectoryData,
  toModelAvailability,
  toSlimModelState,
  type EnrichedModelEntry,
} from '@/lib/wireseal-data';

const MODELS_CACHE_CONTROL = 'public, max-age=15, s-maxage=30, stale-while-revalidate=60';

/**
 * Compact tier summary for `eliteModels` / `optionalByokModels` so `/api/models` preserves
 * backward-compatible array length & ID/name/status fields without serializing the full
 * `EnrichedModelEntry` (routes, benchmarks, hourly24h, latestReceipt) a second time.
 */
function toCompactTierEntry(entry: EnrichedModelEntry) {
  return {
    id: entry.id,
    modelId: entry.modelId,
    model: {
      id: entry.model.id,
      name: entry.model.name,
      category: entry.model.category,
      accessMode: entry.model.accessMode,
      isFlagship: entry.model.isFlagship,
      popularityRank: entry.model.popularityRank,
    },
    activeProvider: entry.activeProvider,
    quotaBadge: entry.quotaBadge,
    quotaSource: entry.quotaSource,
    liveAvailable: entry.liveAvailable,
    verificationState: entry.verificationState,
    ...(entry.healthState !== undefined ? { healthState: entry.healthState } : {}),
    ...(entry.prunedReason !== undefined ? { prunedReason: entry.prunedReason } : {}),
    ...(entry.healthyRoutes !== undefined ? { healthyRoutes: entry.healthyRoutes } : {}),
    latestReceiptId: entry.latestReceiptId,
    latestReceiptAt: entry.latestReceiptAt,
  };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const category = url.searchParams.get('category')?.trim() || '';
  const accessMode = url.searchParams.get('accessMode')?.trim() || '';
  const provider = url.searchParams.get('provider')?.trim() || '';
  const flagship = url.searchParams.get('flagship')?.trim() || '';
  const q = url.searchParams.get('q')?.trim().toLowerCase() || '';
  const rawIncludeOffline = url.searchParams.get('include_offline')?.trim().toLowerCase() || '';
  const includeOffline = rawIncludeOffline === 'true' || rawIncludeOffline === '1';
  const rawLimit = url.searchParams.get('limit')?.trim() || '';
  const parsedLimitNum = /^\d+$/.test(rawLimit) ? Number.parseInt(rawLimit, 10) : NaN;
  const limit =
    Number.isFinite(parsedLimitNum) && parsedLimitNum > 0
      ? Math.min(500, parsedLimitNum)
      : null;

  // Portal clients already have the static catalog. Keep these projections
  // opt-in and separate in the edge cache, even when the filters coincide.
  const requestedView = url.searchParams.get('view');
  const view = requestedView === 'live' || requestedView === 'availability' ? requestedView : null;
  const canonicalUrl = new URL('/api/models', url.origin);
  if (view) canonicalUrl.searchParams.set('view', view);
  if (category) canonicalUrl.searchParams.set('category', category);
  if (accessMode) canonicalUrl.searchParams.set('accessMode', accessMode);
  if (provider) canonicalUrl.searchParams.set('provider', provider);
  if (flagship) canonicalUrl.searchParams.set('flagship', flagship);
  if (q) canonicalUrl.searchParams.set('q', q);
  if (includeOffline) canonicalUrl.searchParams.set('include_offline', 'true');
  if (limit !== null) canonicalUrl.searchParams.set('limit', String(limit));

  const edgeCache = getEdgeCache();
  const cacheKey = new Request(canonicalUrl.toString(), { method: 'GET' });
  if (edgeCache) {
    const cached = await edgeCache.match(cacheKey).catch(() => undefined);
    if (cached) {
      return cloneMutableCachedResponse(cached);
    }
  }

  const data = await getWiresealDirectoryData();
  const isUnfiltered = !category && !accessMode && !provider && !flagship && !q;

  const matchingModels = isUnfiltered
    ? data.models
    : data.models.filter((entry) => {
        if (category && entry.model.category !== category) return false;
        if (accessMode && entry.model.accessMode !== accessMode) return false;
        if (flagship === 'true' && !entry.model.isFlagship) return false;
        if (provider && !entry.model.routes.some((r) => r.provider === provider)) return false;
        if (q) {
          const hit =
            entry.model.id.toLowerCase().includes(q) ||
            entry.model.name.toLowerCase().includes(q) ||
            entry.model.bestFor.toLowerCase().includes(q) ||
            entry.model.routes.some((r) => r.provider.toLowerCase().includes(q));
          if (!hit) return false;
        }
        return true;
      });

  const offlineProviders = toOfflineProviderSet(data.offlineProviders);
  const allVisibleModels = includeOffline
    ? matchingModels
    : matchingModels.filter((entry) => {
        const routes = getLiveModelRoutes(entry, offlineProviders);
        return provider ? routes.some(r => r.provider === provider) : routes.length > 0;
      });
  const hiddenOfflineCount = matchingModels.length - allVisibleModels.length;
  const models = limit !== null ? allVisibleModels.slice(0, limit) : allVisibleModels;

  const response = responseForModels();
  if (edgeCache) {
    await putEdgeCacheAsync(edgeCache, cacheKey, response.clone());
  }
  return response;

  function responseForModels() {
    const shared = {
      source: data.source,
      generatedAt: data.generatedAt,
      offlineProviders: data.offlineProviders,
      totalModels: allVisibleModels.length,
      hiddenOfflineCount,
    };
    const headers = { 'Cache-Control': MODELS_CACHE_CONTROL };
    if (view === 'availability') {
      return NextResponse.json({ ...shared, models: models.map(toModelAvailability) }, { headers });
    }

    // Deduplicate `recentReceipts` against receipts already embedded in `models[].latestReceipt`
    // so signed receipts are never serialized twice in the same `/api/models` payload.
    const embeddedReceiptIds = new Set<string>();
    for (const entry of models) {
      if (entry.latestReceipt?.receiptId) {
        embeddedReceiptIds.add(entry.latestReceipt.receiptId);
      }
    }
    const deduplicatedRecentReceipts = isUnfiltered
      ? data.recentReceipts.filter((receipt) => !embeddedReceiptIds.has(receipt.receiptId))
      : [];

    const evidence = {
      ...shared,
      incidentsLoaded: data.incidentsLoaded ?? false,
      keyId: data.keyId,
      jwks: data.jwks,
      checkpoint: data.checkpoint,
      incidents: data.incidents,
      recentReceipts: deduplicatedRecentReceipts,
    };
    if (view === 'live') {
      return NextResponse.json({ ...evidence, models: models.map(toSlimModelState) }, { headers });
    }

    const filteredIds =
      isUnfiltered && includeOffline && limit === null
        ? null
        : new Set(models.map((m) => m.model.id));
    const eliteSource = filteredIds
      ? data.eliteModels.filter((m) => filteredIds.has(m.model.id))
      : data.eliteModels;
    const optionalByokSource = filteredIds
      ? data.optionalByokModels.filter((m) => filteredIds.has(m.model.id))
      : data.optionalByokModels;
    return NextResponse.json({
      ...evidence,
      models,
      eliteModels: eliteSource.map(toCompactTierEntry),
      optionalByokModels: optionalByokSource.map(toCompactTierEntry),
      eliteModelIds: eliteSource.map((m) => m.id),
      optionalByokModelIds: optionalByokSource.map((m) => m.id),
      providers: data.providers,
      aliases: data.aliases,
    }, { headers });
  }
}
