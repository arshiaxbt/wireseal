// SPDX-License-Identifier: AGPL-3.0-only
import type { ModelHealthEntry } from '@wireseal/shared';
import type { UpstreamProviderId } from '@wireseal/shared/models';
import { getCloudflareEnv } from '@/lib/runtime-env';
import {
  KV_CATALOG_LIVE_KEY,
  KV_MODELS_HEALTH_KEY,
  KV_PROVIDER_OUTAGES_KEY,
  parseActiveProviderOutages,
  parseCatalogLiveFallback,
  parseModelsHealthSnapshot,
} from '@/lib/wireseal-data';

export interface LiveKvSnapshot {
  readonly hasSnapshot: boolean;
  readonly offlineProviders: ReadonlySet<UpstreamProviderId>;
  readonly modelHealthById: Readonly<Record<string, ModelHealthEntry>>;
}

const EMPTY_SNAPSHOT: LiveKvSnapshot = {
  hasSnapshot: false,
  offlineProviders: new Set<UpstreamProviderId>(),
  modelHealthById: {},
};

const SNAPSHOT_TTL_MS = 60_000;

let cachedSnapshot: { readonly value: LiveKvSnapshot; readonly expiresAt: number } | null = null;
let inFlightSnapshot: Promise<LiveKvSnapshot> | null = null;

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
 * In-isolate 60-second memoized + in-flight-coalesced KV snapshot reader.
 * Prevents concurrent model/provider SSR pages from repeatedly reading and
 * JSON.parse()-ing the full catalog/health KV blobs under Cloudflare Workers
 * Free CPU/memory limits (Error 1102).
 */
export async function readCachedLiveKvSnapshot(): Promise<LiveKvSnapshot> {
  const now = Date.now();
  if (cachedSnapshot && cachedSnapshot.expiresAt > now) {
    return cachedSnapshot.value;
  }
  if (inFlightSnapshot) {
    return inFlightSnapshot;
  }

  inFlightSnapshot = (async (): Promise<LiveKvSnapshot> => {
    try {
      const cfEnv = await resolveWithTimeout(getCloudflareEnv(), 200, null);
      const kv = cfEnv?.GATEWAY_KV;
      if (!kv) {
        return EMPTY_SNAPSHOT;
      }
      const [rawCatalog, rawOutages, rawHealth] = await resolveWithTimeout(
        Promise.all([
          kv.get(KV_CATALOG_LIVE_KEY, 'text').catch(() => null),
          kv.get(KV_PROVIDER_OUTAGES_KEY, 'text').catch(() => null),
          kv.get(KV_MODELS_HEALTH_KEY, 'text').catch(() => null),
        ]),
        250,
        [null, null, null] as [string | null, string | null, string | null],
      );
      const catalog = parseCatalogLiveFallback(rawCatalog);
      const outages = parseActiveProviderOutages(rawOutages);
      const health = parseModelsHealthSnapshot(rawHealth);
      const offlineProviders = new Set<UpstreamProviderId>([
        ...(catalog?.offlineProviders ?? []),
        ...outages,
      ]);
      const value: LiveKvSnapshot = {
        hasSnapshot: Boolean(catalog || outages.size > 0 || health),
        offlineProviders,
        modelHealthById: health?.models ?? {},
      };
      cachedSnapshot = { value, expiresAt: Date.now() + SNAPSHOT_TTL_MS };
      return value;
    } catch {
      return EMPTY_SNAPSHOT;
    } finally {
      inFlightSnapshot = null;
    }
  })();

  return inFlightSnapshot;
}

export function resetLiveKvSnapshotCacheForTests(): void {
  cachedSnapshot = null;
  inFlightSnapshot = null;
}
