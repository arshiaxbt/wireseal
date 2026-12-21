// SPDX-License-Identifier: AGPL-3.0-only
import { getCloudflareExecutionContext } from './runtime-env';

/**
 * Safely accesses Cloudflare Workers' default edge cache (`caches.default`) when available.
 * Returns `null` in local Node.js / Next.js dev environments.
 */
export function getEdgeCache(): Cache | null {
  try {
    const globalCaches = (globalThis as unknown as { caches?: { default?: Cache } }).caches;
    return globalCaches?.default ?? null;
  } catch {
    return null;
  }
}

/**
 * Wraps a `caches.default.match()` hit in a fresh Response with mutable Headers
 * so downstream Next.js/Hono header mutations never throw `Can't modify immutable headers`.
 */
export function cloneMutableCachedResponse(cached: Response): Response {
  return new Response(cached.body, {
    status: cached.status,
    statusText: cached.statusText,
    headers: new Headers(cached.headers),
  });
}

/**
 * Persists a response clone to `caches.default` asynchronously via `ctx.waitUntil` when available.
 */
export async function putEdgeCacheAsync(
  cache: Cache,
  cacheKey: Request,
  response: Response,
): Promise<void> {
  const writePromise = cache.put(cacheKey, response).catch(() => {});
  const ctx = await getCloudflareExecutionContext();
  if (ctx) {
    ctx.waitUntil(writePromise);
  } else {
    void writePromise;
  }
}
