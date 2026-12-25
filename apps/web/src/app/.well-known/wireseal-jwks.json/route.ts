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
  const cacheKey = new Request(
    new URL('/.well-known/wireseal-jwks.json', url.origin).toString(),
    { method: 'GET' },
  );
  if (edgeCache) {
    const cached = await edgeCache.match(cacheKey).catch(() => undefined);
    if (cached) {
      const cloned = cloneMutableCachedResponse(cached);
      cloned.headers.set('X-Robots-Tag', 'noindex, follow');
      return cloned;
    }
  }

  const jwks = await fetchPublicJwks();
  const hasKeys = jwks.keys.length > 0;
  const response = NextResponse.json(jwks, {
    headers: {
      'Cache-Control': hasKeys
        ? 'public, max-age=60, s-maxage=300, stale-while-revalidate=600'
        : 'no-store',
      'X-Robots-Tag': 'noindex, follow',
    },
  });

  if (edgeCache && hasKeys) {
    await putEdgeCacheAsync(edgeCache, cacheKey, response.clone());
  }

  return response;
}
