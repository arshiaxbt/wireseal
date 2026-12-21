import type { UpstreamRoute, WiresealModel } from '@wireseal/shared';
import type { GatewayBindings } from '../env.js';

export const OPENROUTER_MODELS_API_URL = 'https://openrouter.ai/api/v1/models';
export const POLLINATIONS_MODELS_API_URL = 'https://gen.pollinations.ai/v1/models';
export const NVIDIA_NIM_MODELS_API_URL = 'https://integrate.api.nvidia.com/v1/models';
export const KILO_GATEWAY_MODELS_API_URL = 'https://ai-gateway.kilo.ai/api/v1/models';

export const KV_OPENROUTER_FREE_SYNC_KEY = 'openrouter:free:live-ids:v1';
export const KV_POLLINATIONS_BYOP_SYNC_KEY = 'pollinations:byop:live-ids:v1';
export const KV_NVIDIA_NIM_SYNC_KEY = 'nvidia-nim:free:live-ids:v1';
export const KV_KILO_GATEWAY_FREE_SYNC_KEY = 'kilo-gateway:free:live-ids:v1';

export const CATALOG_SYNC_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const CATALOG_SYNC_KV_TTL_SECONDS = 600;
export const CATALOG_SYNC_TIMEOUT_MS = 4000;

export type SyncedCatalogProviderId =
  | 'openrouter'
  | 'pollinations-byop'
  | 'nvidia-nim'
  | 'kilo-gateway';

export type CatalogSyncSource = 'memory-cache' | 'kv-cache' | 'live-fetch' | 'fallback-catalog';

interface CachedCatalogRecord {
  readonly ids: readonly string[];
  readonly syncedAt: string;
  readonly fetchedAtMs: number;
}

export interface ProviderCatalogSyncResult {
  readonly provider: SyncedCatalogProviderId;
  readonly ids: ReadonlySet<string>;
  readonly source: CatalogSyncSource;
  readonly syncedAt: string | null;
}

export interface MultiProviderCatalogSyncSummary {
  readonly synced_at: string | null;
  readonly providers: Record<
    SyncedCatalogProviderId,
    {
      readonly source: CatalogSyncSource;
      readonly synced_at: string | null;
      readonly live_count: number;
    }
  >;
}

export interface MultiProviderCatalogSyncResult {
  readonly providers: Readonly<Record<SyncedCatalogProviderId, ProviderCatalogSyncResult>>;
  readonly openrouter: ProviderCatalogSyncResult;
  readonly summary: MultiProviderCatalogSyncSummary;
}

export interface FetchLiveCatalogOptions {
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs?: number;
  readonly onBackgroundWrite?: (promise: Promise<unknown>) => void;
}

const memoryCaches = new Map<SyncedCatalogProviderId, CachedCatalogRecord>();

export function resetCatalogSyncCacheForTests(): void {
  memoryCaches.clear();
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

function hasPositiveNonZeroPrice(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0;
  if (typeof value === 'string') {
    const numeric = Number(value.trim());
    return Number.isFinite(numeric) && numeric > 0;
  }
  return false;
}

function extractFreePricingModelIds(payload: unknown): string[] {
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
        request?: unknown;
      };
      architecture?: {
        output_modalities?: unknown;
      };
    };

    if (typeof record.id !== 'string') continue;
    const id = record.id.trim();
    if (!id) continue;

    // Exclude song-billed Google Lyria models and any positive per-request priced models
    if (id.toLowerCase().includes('lyria')) {
      continue;
    }
    if (hasPositiveNonZeroPrice(record.pricing?.request)) {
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

/**
 * Extracts live `$0` text-capable OpenRouter model IDs from `GET /api/v1/models`.
 * Filters `pricing.prompt === "0" && pricing.completion === "0"`, excludes positive
 * `pricing.request` (e.g. per-song Google Lyria), and requires text output when declared.
 */
export function extractLiveOpenRouterFreeIds(payload: unknown): string[] {
  return extractFreePricingModelIds(payload);
}

/**
 * Extracts live official Pollinations BYOP text model IDs from `GET /v1/models` (or `/text/models`).
 * Mandatory security & authenticity filter:
 * - Strictly requires `community === false && paid_only === false`
 * - Requires text category or text output modality when declared
 */
export function extractLivePollinationsByopIds(payload: unknown): string[] {
  const items = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown }).data)
      ? ((payload as { data: unknown[] }).data)
      : null;

  if (!items) {
    return [];
  }

  const ids: string[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const record = item as {
      id?: unknown;
      name?: unknown;
      community?: unknown;
      paid_only?: unknown;
      category?: unknown;
      output_modalities?: unknown;
    };

    // Mandatory filter: exclude community proxies and paid-only models!
    if (record.community !== false || record.paid_only !== false) {
      continue;
    }

    if (typeof record.category === 'string' && record.category.trim().toLowerCase() !== 'text') {
      continue;
    }

    if (Array.isArray(record.output_modalities) && record.output_modalities.length > 0) {
      const hasTextOut = record.output_modalities.some(
        (m) => typeof m === 'string' && m.trim().toLowerCase() === 'text',
      );
      if (!hasTextOut) {
        continue;
      }
    }

    const rawId =
      typeof record.id === 'string' && record.id.trim().length > 0
        ? record.id.trim()
        : typeof record.name === 'string' && record.name.trim().length > 0
          ? record.name.trim()
          : null;

    if (rawId) {
      ids.push(rawId);
    }
  }

  return ids;
}

/**
 * Extracts live model IDs from NVIDIA NIM `GET /v1/models`.
 */
export function extractLiveNvidiaNimIds(payload: unknown): string[] {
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
    const id = (item as { id?: unknown }).id;
    if (typeof id === 'string' && id.trim().length > 0) {
      ids.push(id.trim());
    }
  }
  return ids;
}

/**
 * Extracts live `$0` text-capable Kilo Gateway model IDs from `GET /api/v1/models`.
 * Filters `pricing.prompt === "0" && pricing.completion === "0"` and excludes `pricing.request > 0` / Lyria.
 */
export function extractLiveKiloGatewayFreeIds(payload: unknown): string[] {
  return extractFreePricingModelIds(payload);
}

interface ProviderSyncSpec {
  readonly provider: SyncedCatalogProviderId;
  readonly kvKey: string;
  readonly resolveEndpoint: (env: GatewayBindings) => string;
  readonly extractIds: (payload: unknown) => string[];
}

const PROVIDER_SYNC_SPECS: Readonly<Record<SyncedCatalogProviderId, ProviderSyncSpec>> = {
  openrouter: {
    provider: 'openrouter',
    kvKey: KV_OPENROUTER_FREE_SYNC_KEY,
    resolveEndpoint: (env) => env.OPENROUTER_MODELS_URL?.trim() || OPENROUTER_MODELS_API_URL,
    extractIds: extractLiveOpenRouterFreeIds,
  },
  'pollinations-byop': {
    provider: 'pollinations-byop',
    kvKey: KV_POLLINATIONS_BYOP_SYNC_KEY,
    resolveEndpoint: (env) => env.POLLINATIONS_MODELS_URL?.trim() || POLLINATIONS_MODELS_API_URL,
    extractIds: extractLivePollinationsByopIds,
  },
  'nvidia-nim': {
    provider: 'nvidia-nim',
    kvKey: KV_NVIDIA_NIM_SYNC_KEY,
    resolveEndpoint: (env) => env.NVIDIA_NIM_MODELS_URL?.trim() || NVIDIA_NIM_MODELS_API_URL,
    extractIds: extractLiveNvidiaNimIds,
  },
  'kilo-gateway': {
    provider: 'kilo-gateway',
    kvKey: KV_KILO_GATEWAY_FREE_SYNC_KEY,
    resolveEndpoint: (env) => env.KILO_GATEWAY_MODELS_URL?.trim() || KILO_GATEWAY_MODELS_API_URL,
    extractIds: extractLiveKiloGatewayFreeIds,
  },
};

export async function fetchLiveProviderCatalogIds(
  provider: SyncedCatalogProviderId,
  options: FetchLiveCatalogOptions,
): Promise<ProviderCatalogSyncResult> {
  const spec = PROVIDER_SYNC_SPECS[provider];
  const nowMs = options.nowMs ?? Date.now();

  const cachedMem = memoryCaches.get(provider);
  if (cachedMem && nowMs - cachedMem.fetchedAtMs < CATALOG_SYNC_TTL_MS) {
    return {
      provider,
      ids: new Set(cachedMem.ids),
      source: 'memory-cache',
      syncedAt: cachedMem.syncedAt,
    };
  }

  if (options.env.GATEWAY_KV) {
    try {
      const cachedKv = await options.env.GATEWAY_KV.get<CachedCatalogRecord>(spec.kvKey, 'json');
      if (
        cachedKv &&
        Array.isArray(cachedKv.ids) &&
        typeof cachedKv.fetchedAtMs === 'number' &&
        nowMs - cachedKv.fetchedAtMs < CATALOG_SYNC_TTL_MS
      ) {
        memoryCaches.set(provider, cachedKv);
        return {
          provider,
          ids: new Set(cachedKv.ids),
          source: 'kv-cache',
          syncedAt: cachedKv.syncedAt,
        };
      }
    } catch {
      // Ignore KV read errors and proceed to live fetch or fallback
    }
  }

  const endpoint = spec.resolveEndpoint(options.env);

  try {
    const response = await options.fetchImpl(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(CATALOG_SYNC_TIMEOUT_MS),
    });

    if (!response.ok) {
      return {
        provider,
        ids: new Set(),
        source: 'fallback-catalog',
        syncedAt: null,
      };
    }

    const json = (await response.json()) as unknown;
    const ids = spec.extractIds(json);
    if (ids.length === 0) {
      return {
        provider,
        ids: new Set(),
        source: 'fallback-catalog',
        syncedAt: null,
      };
    }

    const syncedAt = new Date(nowMs).toISOString();
    const record: CachedCatalogRecord = {
      ids,
      syncedAt,
      fetchedAtMs: nowMs,
    };
    memoryCaches.set(provider, record);

    if (options.env.GATEWAY_KV) {
      const kvWrite = options.env.GATEWAY_KV
        .put(spec.kvKey, JSON.stringify(record), {
          expirationTtl: CATALOG_SYNC_KV_TTL_SECONDS,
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
      provider,
      ids: new Set(ids),
      source: 'live-fetch',
      syncedAt,
    };
  } catch {
    return {
      provider,
      ids: new Set(),
      source: 'fallback-catalog',
      syncedAt: null,
    };
  }
}

/**
 * Syncs live free catalogs across OpenRouter, Pollinations BYOP, NVIDIA NIM, and Kilo Gateway
 * in parallel with 10-minute memory + KV caching, 4s per-provider timeout, and graceful fallback.
 */
export async function fetchLiveMultiProviderCatalogSync(
  options: FetchLiveCatalogOptions,
): Promise<MultiProviderCatalogSyncResult> {
  const [openrouter, pollinations, nvidiaNim, kiloGateway] = await Promise.all([
    fetchLiveProviderCatalogIds('openrouter', options),
    fetchLiveProviderCatalogIds('pollinations-byop', options),
    fetchLiveProviderCatalogIds('nvidia-nim', options),
    fetchLiveProviderCatalogIds('kilo-gateway', options),
  ]);

  const providers: Readonly<Record<SyncedCatalogProviderId, ProviderCatalogSyncResult>> = {
    openrouter,
    'pollinations-byop': pollinations,
    'nvidia-nim': nvidiaNim,
    'kilo-gateway': kiloGateway,
  };

  const latestSyncedAt =
    [openrouter.syncedAt, pollinations.syncedAt, nvidiaNim.syncedAt, kiloGateway.syncedAt]
      .filter((ts): ts is string => ts !== null)
      .sort()
      .pop() ?? null;

  return {
    providers,
    openrouter,
    summary: {
      synced_at: latestSyncedAt,
      providers: {
        openrouter: {
          source: openrouter.source,
          synced_at: openrouter.syncedAt,
          live_count: openrouter.ids.size,
        },
        'pollinations-byop': {
          source: pollinations.source,
          synced_at: pollinations.syncedAt,
          live_count: pollinations.ids.size,
        },
        'nvidia-nim': {
          source: nvidiaNim.source,
          synced_at: nvidiaNim.syncedAt,
          live_count: nvidiaNim.ids.size,
        },
        'kilo-gateway': {
          source: kiloGateway.source,
          synced_at: kiloGateway.syncedAt,
          live_count: kiloGateway.ids.size,
        },
      },
    },
  };
}

function isSyncedProvider(provider: string): provider is SyncedCatalogProviderId {
  return (
    provider === 'openrouter' ||
    provider === 'pollinations-byop' ||
    provider === 'nvidia-nim' ||
    provider === 'kilo-gateway'
  );
}

/**
 * Evaluates whether a route is live-available according to the multi-provider catalog sync.
 */
export function isRouteLiveAvailable(
  route: UpstreamRoute,
  sync: MultiProviderCatalogSyncResult,
): boolean {
  if (!isSyncedProvider(route.provider)) {
    return true;
  }
  const providerSync = sync.providers[route.provider];
  if (providerSync.source === 'fallback-catalog') {
    return true;
  }
  return providerSync.ids.has(route.upstreamModelId);
}

/**
 * Evaluates whether a canonical model is currently live-available across its routes:
 * - If any live-synced route is confirmed present -> `true`.
 * - If all synced providers for the model fell back to catalog metadata -> `true` (graceful fallback).
 * - If a BYOK model has a non-synced provider route (Google, Groq, Cohere, Z.ai, SambaNova) -> `true`.
 * - If the model's primary synced provider responded live and omitted it (and no other live-synced route has it) -> `false`.
 */
export function isModelLiveAvailable(
  model: WiresealModel,
  sync: MultiProviderCatalogSyncResult,
): boolean {
  let anyLiveSyncedProviderChecked = false;

  for (const route of model.routes) {
    if (!isSyncedProvider(route.provider)) {
      if (model.accessMode === 'free-byok') {
        return true;
      }
      continue;
    }
    const providerSync = sync.providers[route.provider];
    if (providerSync.source === 'fallback-catalog') {
      continue;
    }
    anyLiveSyncedProviderChecked = true;
    if (providerSync.ids.has(route.upstreamModelId)) {
      return true;
    }
  }

  return !anyLiveSyncedProviderChecked;
}
