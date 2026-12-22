// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import {
  cloneMutableCachedResponse,
  getEdgeCache,
  putEdgeCacheAsync,
} from '@/lib/edge-cache';
import { getWiresealDirectoryData } from '@/lib/wireseal-data';

const MODELS_CACHE_CONTROL = 'public, max-age=15, s-maxage=30, stale-while-revalidate=60';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const category = url.searchParams.get('category')?.trim() || '';
  const accessMode = url.searchParams.get('accessMode')?.trim() || '';
  const provider = url.searchParams.get('provider')?.trim() || '';
  const flagship = url.searchParams.get('flagship')?.trim() || '';
  const q = url.searchParams.get('q')?.trim().toLowerCase() || '';

  const canonicalUrl = new URL('/api/models', url.origin);
  if (category) canonicalUrl.searchParams.set('category', category);
  if (accessMode) canonicalUrl.searchParams.set('accessMode', accessMode);
  if (provider) canonicalUrl.searchParams.set('provider', provider);
  if (flagship) canonicalUrl.searchParams.set('flagship', flagship);
  if (q) canonicalUrl.searchParams.set('q', q);

  const edgeCache = getEdgeCache();
  const cacheKey = new Request(canonicalUrl.toString(), { method: 'GET' });
  if (edgeCache) {
    const cached = await edgeCache.match(cacheKey).catch(() => undefined);
    if (cached) {
      return cloneMutableCachedResponse(cached);
    }
  }

  const data = await getWiresealDirectoryData();

  const models =
    !category && !accessMode && !provider && !flagship && !q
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

  const filteredIds = new Set(models.map((m) => m.model.id));
  const payload =
    models === data.models
      ? data
      : {
          ...data,
          models,
          eliteModels: data.eliteModels.filter((m) => filteredIds.has(m.model.id)),
          pollinationsModels: data.pollinationsModels.filter((m) => filteredIds.has(m.model.id)),
          optionalByokModels: data.optionalByokModels.filter((m) => filteredIds.has(m.model.id)),
          recentReceipts: [],
        };

  const response = NextResponse.json(payload, {
    headers: {
      'Cache-Control': MODELS_CACHE_CONTROL,
    },
  });

  if (edgeCache) {
    await putEdgeCacheAsync(edgeCache, cacheKey, response.clone());
  }

  return response;
}
