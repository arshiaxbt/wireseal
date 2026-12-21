import type { GatewayBindings } from '../env.js';

export const OPENROUTER_MODELS_API_URL = 'https://openrouter.ai/api/v1/models';
export const KV_OPENROUTER_FREE_SYNC_KEY = 'openrouter:free:live-ids:v1';
export const OPENROUTER_SYNC_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const OPENROUTER_SYNC_KV_TTL_SECONDS = 600;
const OPENROUTER_SYNC_TIMEOUT_MS = 3500;

interface CachedOpenRouterFreeRecord {
  readonly ids: readonly string[];
  readonly syncedAt: string;
  readonly fetchedAtMs: number;
}

export interface LiveOpenRouterSyncResult {
  readonly ids: ReadonlySet<string>;
  readonly source: 'memory-cache' | 'kv-cache' | 'live-fetch' | 'fallback-catalog';
  readonly syncedAt: string | null;
}

let memoryCache: CachedOpenRouterFreeRecord | null = null;

export function resetOpenRouterSyncCacheForTests(): void {
  memoryCache = null;
}

function isZeroPrice(value: unknown): boolean {
  if (value === 0) return true;
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed === '0') return true;
  const numeric = Number(trimmed);
  return Number.isFinite(numeric) && numeric === 0;
}

/**
 * Extracts live `$0` text-capable OpenRouter model IDs from `GET /api/v1/models`.
 * Filters `pricing.prompt === "0" && pricing.completion === "0"` AND excludes
 * song-billed / non-text models (e.g., Google Lyria music models).
 */
export function extractLiveOpenRouterFreeIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') {
    return [];
  }
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) {
    return [];
  }

  const ids: string[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const record = item as {
      id?: unknown;
      pricing?: {
        prompt?: unknown;
        completion?: unknown;
      };
      architecture?: {
        output_modalities?: unknown;
      };
    };

    if (typeof record.id !== 'string') continue;
    const id = record.id.trim();
    if (!id) continue;

    // Exclude song-billed Google Lyria models that report 0/0 token pricing
    if (id.toLowerCase().includes('lyria')) {
      continue;
    }

    if (!isZeroPrice(record.pricing?.prompt) || !isZeroPrice(record.pricing?.completion)) {
      continue;
    }

    // If output_modalities is provided, ensure text output is supported
    const outMods = record.architecture?.output_modalities;
    if (Array.isArray(outMods) && outMods.length > 0) {
      const hasTextOut = outMods.some(
        (m) => typeof m === 'string' && m.trim().toLowerCase() === 'text',
      );
      if (!hasTextOut) {
        continue;
      }
    }

    ids.push(id);
  }

  return ids;
}

export interface FetchLiveOpenRouterFreeIdsOptions {
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs?: number;
  readonly onBackgroundWrite?: (promise: Promise<unknown>) => void;
}

/**
 * Fetches live OpenRouter `:free` model IDs with a 10-minute memory + KV cache.
 * Never throws or blocks on network failure — gracefully falls back to catalog metadata.
 */
export async function fetchLiveOpenRouterFreeIds(
  options: FetchLiveOpenRouterFreeIdsOptions,
): Promise<LiveOpenRouterSyncResult> {
  const nowMs = options.nowMs ?? Date.now();

  if (memoryCache && nowMs - memoryCache.fetchedAtMs < OPENROUTER_SYNC_TTL_MS) {
    return {
      ids: new Set(memoryCache.ids),
      source: 'memory-cache',
      syncedAt: memoryCache.syncedAt,
    };
  }

  if (options.env.GATEWAY_KV) {
    try {
      const cachedKv = await options.env.GATEWAY_KV.get<CachedOpenRouterFreeRecord>(
        KV_OPENROUTER_FREE_SYNC_KEY,
        'json',
      );
      if (
        cachedKv &&
        Array.isArray(cachedKv.ids) &&
        typeof cachedKv.fetchedAtMs === 'number' &&
        nowMs - cachedKv.fetchedAtMs < OPENROUTER_SYNC_TTL_MS
      ) {
        memoryCache = cachedKv;
        return {
          ids: new Set(cachedKv.ids),
          source: 'kv-cache',
          syncedAt: cachedKv.syncedAt,
        };
      }
    } catch {
      // Ignore KV read errors and proceed to live fetch or fallback
    }
  }

  const endpoint = options.env.OPENROUTER_MODELS_URL?.trim() || OPENROUTER_MODELS_API_URL;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OPENROUTER_SYNC_TIMEOUT_MS);

  try {
    const response = await options.fetchImpl(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        ids: new Set(),
        source: 'fallback-catalog',
        syncedAt: null,
      };
    }

    const json = (await response.json()) as unknown;
    const ids = extractLiveOpenRouterFreeIds(json);
    if (ids.length === 0) {
      return {
        ids: new Set(),
        source: 'fallback-catalog',
        syncedAt: null,
      };
    }

    const syncedAt = new Date(nowMs).toISOString();
    const record: CachedOpenRouterFreeRecord = {
      ids,
      syncedAt,
      fetchedAtMs: nowMs,
    };
    memoryCache = record;

    if (options.env.GATEWAY_KV) {
      const kvWrite = options.env.GATEWAY_KV
        .put(KV_OPENROUTER_FREE_SYNC_KEY, JSON.stringify(record), {
          expirationTtl: OPENROUTER_SYNC_KV_TTL_SECONDS,
        })
        .catch(() => {
          // Non-fatal cache write failure
        });
      if (options.onBackgroundWrite) {
        options.onBackgroundWrite(kvWrite);
      } else {
        await kvWrite;
      }
    }

    return {
      ids: new Set(ids),
      source: 'live-fetch',
      syncedAt,
    };
  } catch {
    return {
      ids: new Set(),
      source: 'fallback-catalog',
      syncedAt: null,
    };
  } finally {
    clearTimeout(timer);
  }
}
