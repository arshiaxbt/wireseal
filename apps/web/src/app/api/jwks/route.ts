// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import {
  cloneMutableCachedResponse,
  getEdgeCache,
  putEdgeCacheAsync,
} from '@/lib/edge-cache';
import { fetchPublicJwks } from '@/lib/wireseal-data';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const edgeCache = getEdgeCache();
  const refresh = /(?:^|,)\s*no-cache\s*(?:,|$)/i.test(request.headers.get('cache-control') ?? '');
  const cacheKey = new Request(new URL('/api/jwks', url.origin).toString(), { method: 'GET' });
  if (edgeCache && !refresh) {
    const cached = await edgeCache.match(cacheKey).catch(() => undefined);
    if (cached) {
      return cloneMutableCachedResponse(cached);
    }
  }

  const jwks = await fetchPublicJwks(undefined, refresh);
  const hasKeys = jwks.keys.length > 0;
  const response = NextResponse.json(jwks, {
    headers: {
      'Cache-Control': hasKeys
        ? 'public, max-age=60, s-maxage=300, stale-while-revalidate=600'
        : 'no-store',
    },
  });

  if (edgeCache && hasKeys) {
    await putEdgeCacheAsync(edgeCache, cacheKey, response.clone());
  }

  return response;
}
