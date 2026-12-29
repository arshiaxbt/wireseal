// SPDX-License-Identifier: AGPL-3.0-only
import type { ModelHealthEntry } from '@wireseal/shared';
import type { UpstreamProviderId } from '@wireseal/shared/models';
import { getCloudflareEnv } from '@/lib/runtime-env';
import { getCatalogPrunedRoutes, readLiveRouteSnapshot } from '@/lib/wireseal-data';

export interface LiveKvSnapshot {
  readonly hasSnapshot: boolean;
  readonly offlineProviders: ReadonlySet<UpstreamProviderId>;
  readonly catalogPrunedRoutes: ReadonlyMap<string, ReadonlySet<string>>;
  readonly modelHealthById: Readonly<Record<string, ModelHealthEntry>>;
}

const EMPTY_SNAPSHOT: LiveKvSnapshot = {
  hasSnapshot: false,
  offlineProviders: new Set<UpstreamProviderId>(),
  catalogPrunedRoutes: new Map(),
  modelHealthById: {},
};

const SNAPSHOT_TTL_MS = 60_000;

let snapshotRequest = 0;
let cachedSnapshot: { readonly request: number; readonly value: LiveKvSnapshot; readonly expiresAt: number } | null = null;

async function resolveWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallback: T,
): Promise<T> {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.catch(() => fallback),
      new Promise<T>((resolve) => {
        timerId = setTimeout(() => resolve(fallback), timeoutMs);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }
}

/**
 * In-isolate 60-second memoized KV snapshot reader.
 * Shares ONLY the plain resolved snapshot object across requests (never an in-flight
 * I/O Promise, which Cloudflare workerd rejects across request IoContexts).
 */
export async function readCachedLiveKvSnapshot(): Promise<LiveKvSnapshot> {
  const now = Date.now();
  if (cachedSnapshot && cachedSnapshot.expiresAt > now) {
    return cachedSnapshot.value;
  }

  try {
    const request = ++snapshotRequest;
    const cfEnv = await resolveWithTimeout(getCloudflareEnv(), 200, null);
    const kv = cfEnv?.GATEWAY_KV;
    if (!kv) {
      return EMPTY_SNAPSHOT;
    }
    const { catalog, health, offlineProviders } = await readLiveRouteSnapshot(kv);
    if (cachedSnapshot && request < cachedSnapshot.request) return cachedSnapshot.value;
    const value: LiveKvSnapshot = {
      hasSnapshot: Boolean(catalog || offlineProviders.size > 0 || health),
      offlineProviders,
      catalogPrunedRoutes: getCatalogPrunedRoutes(catalog),
      modelHealthById: health?.models ?? {},
    };
    cachedSnapshot = { request, value, expiresAt: Date.now() + SNAPSHOT_TTL_MS };
    return value;
  } catch {
    return EMPTY_SNAPSHOT;
  }
}

export function resetLiveKvSnapshotCacheForTests(): void {
  cachedSnapshot = null;
}
