// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import {
  cloneMutableCachedResponse,
  getEdgeCache,
  putEdgeCacheAsync,
} from '@/lib/edge-cache';
import { getWiresealDirectoryData } from '@/lib/wireseal-data';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const edgeCache = getEdgeCache();
  const cacheKey = new Request(new URL('/api/status', url.origin).toString(), { method: 'GET' });
  if (edgeCache) {
    const cached = await edgeCache.match(cacheKey).catch(() => undefined);
    if (cached) {
      return cloneMutableCachedResponse(cached);
    }
  }

  const data = await getWiresealDirectoryData();

  let liveModels = 0;
  let offlineModels = 0;
  let challengeVerifiedModels = 0;
  let trafficObservedModels = 0;
  let totalObservedCalls24h = 0;

  for (const entry of data.models) {
    if (entry.liveAvailable) liveModels++;
    else offlineModels++;
    if (entry.verificationState === 'challenge-verified') challengeVerifiedModels++;
    if (entry.verificationState === 'traffic-observed') trafficObservedModels++;
    totalObservedCalls24h += entry.passive.observedCalls24h;
  }

  const response = NextResponse.json(
    {
      generatedAt: data.generatedAt,
      source: data.source,
      summary: {
        totalModels: data.models.length,
        liveModels,
        offlineModels,
        challengeVerifiedModels,
        trafficObservedModels,
        totalObservedCalls24h,
        totalProviders: data.providers.length,
        incidentsCount: data.incidents.length,
      },
      checkpoint: data.checkpoint,
      providers: data.providers,
      models: data.models,
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'public, max-age=15, s-maxage=15, stale-while-revalidate=60',
      },
    },
  );

  if (edgeCache) {
    await putEdgeCacheAsync(edgeCache, cacheKey, response.clone());
  }

  return response;
}
