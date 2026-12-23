// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  type QuantizationSummary,
  type UpstreamRoute,
  type WiresealModel,
} from '@wireseal/shared';
import type { GatewayBindings } from '../env.js';

export const OPENROUTER_MODELS_API_URL = 'https://openrouter.ai/api/v1/models';
export const POLLINATIONS_MODELS_API_URL = 'https://gen.pollinations.ai/v1/models';
export const NVIDIA_NIM_MODELS_API_URL = 'https://integrate.api.nvidia.com/v1/models';
export const KILO_GATEWAY_MODELS_API_URL = 'https://ai-gateway.kilo.ai/api/v1/models';
export const REQUESTY_MODELS_API_URL = 'https://router.requesty.ai/v1/models';
export const MODELSCOPE_MODELS_API_URL = 'https://api-inference.modelscope.cn/v1/models';

export const POLLINATIONS_WATCHLIST_MODELS = [
  'deepseek/deepseek-v4.1-flash-1214',
  'openai/gpt-6.3-astra',
  'anthropic/claude-opus-5.6',
  'google/gemini-nano-banana-3',
  'openai/gpt-image-2.6-flare',
  'black-forest-labs/flux-3-1-image',
  'bytedance-seed/seedream-5-5',
  'google/veo-3.1',
  'kuaishou/kling-v4',
] as const;

export interface PollinationsWatchEntry {
  readonly live: boolean;
  readonly paidOnly: boolean;
}

/** Consolidated single KV key (<= 144 writes/day across ALL providers + OpenRouter quantization metadata). */
export const KV_CATALOG_LIVE_KEY = 'catalog:live:v2';

/** Legacy read-compatibility keys (never written in V3.0). */
export const KV_OPENROUTER_FREE_SYNC_KEY = 'openrouter:free:live-ids:v1';
export const KV_POLLINATIONS_BYOP_SYNC_KEY = 'pollinations:byop:live-ids:v1';
export const KV_NVIDIA_NIM_SYNC_KEY = 'nvidia-nim:free:live-ids:v1';
export const KV_KILO_GATEWAY_FREE_SYNC_KEY = 'kilo-gateway:free:live-ids:v1';
export const KV_REQUESTY_FREE_SYNC_KEY = 'requesty:free:live-ids:v1';
export const KV_MODELSCOPE_SYNC_KEY = 'modelscope:free:live-ids:v1';

export const CATALOG_SYNC_TTL_MS = 10 * 60 * 1000; // 10 minutes logical freshness
export const CATALOG_SYNC_KV_TTL_SECONDS = 86_400; // 24 hours KV TTL for true SWR
export const CATALOG_SYNC_MAX_STALE_MS = CATALOG_SYNC_KV_TTL_SECONDS * 1000;
export const CATALOG_SYNC_TIMEOUT_MS = 4000;
const ENDPOINTS_FETCH_TIMEOUT_MS = 2500;
const ENDPOINTS_CONCURRENCY = 3;

export type SyncedCatalogProviderId =
  | 'openrouter'
  | 'pollinations-byop'
  | 'nvidia-nim'
  | 'kilo-gateway'
  | 'requesty'
  | 'modelscope';

export const SYNCED_CATALOG_PROVIDERS: readonly SyncedCatalogProviderId[] = [
  'openrouter',
  'pollinations-byop',
  'nvidia-nim',
  'kilo-gateway',
  'requesty',
  'modelscope',
] as const;

export type CatalogSyncSource = 'memory-cache' | 'kv-cache' | 'live-fetch' | 'fallback-catalog';

interface LegacyCachedCatalogRecord {
  readonly ids: readonly string[];
  readonly syncedAt: string;
  readonly fetchedAtMs: number;
}

export interface ConsolidatedCatalogCacheV2 {
  readonly version: 2;
  readonly syncedAt: string | null;
  readonly fetchedAtMs: number;
  readonly providers: Readonly<
    Record<
      SyncedCatalogProviderId,
      {
        readonly ids: readonly string[];
        readonly source: CatalogSyncSource;
        readonly syncedAt: string | null;
      }
    >
  >;
  readonly quantization: Readonly<Record<string, QuantizationSummary>>;
  readonly pollinationsWatch?: Readonly<Record<string, PollinationsWatchEntry>>;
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
  readonly quantization: Readonly<Record<string, QuantizationSummary>>;
  readonly pollinationsWatch: Readonly<Record<string, PollinationsWatchEntry>>;
  readonly summary: MultiProviderCatalogSyncSummary;
}

export interface FetchLiveCatalogOptions {
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs?: number;
  readonly onBackgroundWrite?: (promise: Promise<unknown>) => void;
}

interface MemoryConsolidatedEntry {
  readonly raw: ConsolidatedCatalogCacheV2;
  readonly memoryResult: MultiProviderCatalogSyncResult;
  readonly kvResult: MultiProviderCatalogSyncResult;
  readonly liveResult: MultiProviderCatalogSyncResult;
}

let memoryConsolidatedEntry: MemoryConsolidatedEntry | null = null;
let inFlightMultiRefresh: Promise<MultiProviderCatalogSyncResult> | null = null;
const memorySingleProviderCaches = new Map<
  SyncedCatalogProviderId,
  LegacyCachedCatalogRecord & { readonly idSet: ReadonlySet<string> }
>();

export function resetCatalogSyncCacheForTests(): void {
  memoryConsolidatedEntry = null;
  inFlightMultiRefresh = null;
  memorySingleProviderCaches.clear();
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
 */
export function extractLiveOpenRouterFreeIds(payload: unknown): string[] {
  return extractFreePricingModelIds(payload);
}

/**
 * Extracts live official Pollinations BYOP text model IDs from `GET /v1/models`.
 * Strictly requires `community === false && paid_only === false` and text capability.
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
 * Inspects Pollinations' full `/v1/models` response for watchlist flagships
 * (`deepseek/deepseek-v4.1-flash-1214` and `openai/gpt-6.3-astra`) so Wireseal can detect
 * immediately if either flips `paid_only: false`.
 */
export function extractPollinationsWatchlist(
  payload: unknown,
): Record<string, PollinationsWatchEntry> {
  const result: Record<string, PollinationsWatchEntry> = {};
  const watchMap = new Map<string, string>();
  for (const modelId of POLLINATIONS_WATCHLIST_MODELS) {
    result[modelId] = { live: false, paidOnly: false };
    watchMap.set(modelId.toLowerCase(), modelId);
  }

  const items = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown }).data)
      ? ((payload as { data: unknown[] }).data)
      : null;

  if (!items) {
    return result;
  }

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const record = item as {
      id?: unknown;
      name?: unknown;
      paid_only?: unknown;
    };
    const candidates = [
      typeof record.id === 'string' ? record.id.trim() : '',
      typeof record.name === 'string' ? record.name.trim() : '',
    ];
    for (const candidate of candidates) {
      if (!candidate) continue;
      const canonical = watchMap.get(candidate.toLowerCase());
      if (canonical) {
        result[canonical] = {
          live: true,
          paidOnly: record.paid_only === true,
        };
      }
    }
  }

  return result;
}

function isFreeRequestyPricingObject(obj: Record<string, unknown>): boolean {
  if (hasPositiveNonZeroPrice(obj.request)) return false;
  const promptVal = obj.prompt ?? obj.input ?? obj.input_price ?? obj.input_token_price;
  const completionVal = obj.completion ?? obj.output ?? obj.output_price ?? obj.output_token_price;
  if (promptVal !== undefined || completionVal !== undefined) {
    return isZeroPrice(promptVal) && isZeroPrice(completionVal);
  }
  const singleVal = obj.price ?? obj.cost ?? obj.amount ?? obj.rate;
  if (singleVal !== undefined) {
    return isZeroPrice(singleVal);
  }
  return false;
}

/**
 * Extracts live `$0/$0` text-capable Requesty model IDs from `GET /v1/models`.
 * Supports Requesty's live JSON Array `pricing` field, OpenRouter-style `{ pricing: { prompt, completion } }`,
 * and top-level `{ input_price, output_price }` fields while fail-closing on any paid or unpriced entry.
 */
export function extractLiveRequestyFreeIds(payload: unknown): string[] {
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
      input_price?: unknown;
      output_price?: unknown;
      pricing?: unknown;
      architecture?: {
        output_modalities?: unknown;
      };
    };

    if (typeof record.id !== 'string') continue;
    const id = record.id.trim();
    if (!id || id.toLowerCase().includes('lyria')) continue;

    let isStrictlyFree = false;
    if (Array.isArray(record.pricing)) {
      if (record.pricing.length > 0) {
        isStrictlyFree = record.pricing.every((entry) => {
          if (typeof entry === 'number' || typeof entry === 'string') {
            return isZeroPrice(entry);
          }
          if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
            return isFreeRequestyPricingObject(entry as Record<string, unknown>);
          }
          return false;
        });
      } else if ('input_price' in record || 'output_price' in record) {
        isStrictlyFree = isZeroPrice(record.input_price) && isZeroPrice(record.output_price);
      }
    } else if (record.pricing && typeof record.pricing === 'object') {
      isStrictlyFree = isFreeRequestyPricingObject(record.pricing as Record<string, unknown>);
    } else if ('input_price' in record || 'output_price' in record) {
      isStrictlyFree = isZeroPrice(record.input_price) && isZeroPrice(record.output_price);
    }

    if (!isStrictlyFree) {
      continue;
    }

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
 * Extracts live model IDs from ModelScope Inference `GET /v1/models`.
 */
export function extractLiveModelScopeIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') {
    return [];
  }
  const items = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { data?: unknown }).data)
      ? ((payload as { data: unknown[] }).data)
      : null;
  if (!items) {
    return [];
  }

  const ids: string[] = [];
  for (const item of items) {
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
 */
export function extractLiveKiloGatewayFreeIds(payload: unknown): string[] {
  return extractFreePricingModelIds(payload);
}

/**
 * Summarizes quantization distribution & 30m uptime from OpenRouter's free unauthenticated
 * `GET /api/v1/models/<id>/endpoints` response (`0` AI tokens spent).
 */
export function extractOpenRouterQuantizationSummary(
  payload: unknown,
  updatedAtIso: string,
): QuantizationSummary | null {
  if (!payload || typeof payload !== 'object') return null;
  const data = (payload as { data?: unknown }).data;
  const endpoints =
    data && typeof data === 'object' && Array.isArray((data as { endpoints?: unknown }).endpoints)
      ? ((data as { endpoints: unknown[] }).endpoints)
      : Array.isArray((payload as { endpoints?: unknown }).endpoints)
        ? ((payload as { endpoints: unknown[] }).endpoints)
        : null;

  if (!endpoints || endpoints.length === 0) {
    return null;
  }

  let unknownCount = 0;
  let fourBitCount = 0;
  let fp8PlusCount = 0;
  const uptimes: number[] = [];

  for (const ep of endpoints) {
    if (!ep || typeof ep !== 'object') continue;
    const rec = ep as { quantization?: unknown; uptime_last_30m?: unknown };
    const rawQuant =
      typeof rec.quantization === 'string' ? rec.quantization.trim().toLowerCase() : '';

    if (!rawQuant || rawQuant === 'unknown') {
      unknownCount++;
    } else if (/^(?:int4|fp4|nf4|mxfp4|nvfp4|awq|gptq|q4|4bit)/i.test(rawQuant)) {
      fourBitCount++;
    } else if (/(?:fp8|fp16|bf16|fp32|int8|8bit|16bit|32bit)/i.test(rawQuant)) {
      fp8PlusCount++;
    } else {
      unknownCount++;
    }

    if (
      typeof rec.uptime_last_30m === 'number' &&
      Number.isFinite(rec.uptime_last_30m) &&
      rec.uptime_last_30m >= 0
    ) {
      const normalized =
        rec.uptime_last_30m <= 1 ? rec.uptime_last_30m * 100 : rec.uptime_last_30m;
      uptimes.push(Math.min(100, Math.max(0, normalized)));
    }
  }

  const total = unknownCount + fourBitCount + fp8PlusCount;
  if (total === 0) return null;

  const uptime30mPct =
    uptimes.length > 0
      ? Number((uptimes.reduce((acc, v) => acc + v, 0) / uptimes.length).toFixed(1))
      : null;

  return {
    unknownPct: Number(((unknownCount / total) * 100).toFixed(1)),
    fourBitPct: Number(((fourBitCount / total) * 100).toFixed(1)),
    fp8PlusPct: Number(((fp8PlusCount / total) * 100).toFixed(1)),
    endpointCount: total,
    uptime30mPct,
    updatedAt: updatedAtIso,
  };
}

interface ProviderSyncSpec {
  readonly provider: SyncedCatalogProviderId;
  readonly legacyKvKey: string;
  readonly resolveEndpoint: (env: GatewayBindings) => string;
  readonly extractIds: (payload: unknown) => string[];
}

const PROVIDER_SYNC_SPECS: Readonly<Record<SyncedCatalogProviderId, ProviderSyncSpec>> = {
  openrouter: {
    provider: 'openrouter',
    legacyKvKey: KV_OPENROUTER_FREE_SYNC_KEY,
    resolveEndpoint: (env) => env.OPENROUTER_MODELS_URL?.trim() || OPENROUTER_MODELS_API_URL,
    extractIds: extractLiveOpenRouterFreeIds,
  },
  'pollinations-byop': {
    provider: 'pollinations-byop',
    legacyKvKey: KV_POLLINATIONS_BYOP_SYNC_KEY,
    resolveEndpoint: (env) => env.POLLINATIONS_MODELS_URL?.trim() || POLLINATIONS_MODELS_API_URL,
    extractIds: extractLivePollinationsByopIds,
  },
  'nvidia-nim': {
    provider: 'nvidia-nim',
    legacyKvKey: KV_NVIDIA_NIM_SYNC_KEY,
    resolveEndpoint: (env) => env.NVIDIA_NIM_MODELS_URL?.trim() || NVIDIA_NIM_MODELS_API_URL,
    extractIds: extractLiveNvidiaNimIds,
  },
  'kilo-gateway': {
    provider: 'kilo-gateway',
    legacyKvKey: KV_KILO_GATEWAY_FREE_SYNC_KEY,
    resolveEndpoint: (env) => env.KILO_GATEWAY_MODELS_URL?.trim() || KILO_GATEWAY_MODELS_API_URL,
    extractIds: extractLiveKiloGatewayFreeIds,
  },
  requesty: {
    provider: 'requesty',
    legacyKvKey: KV_REQUESTY_FREE_SYNC_KEY,
    resolveEndpoint: (env) => env.REQUESTY_MODELS_URL?.trim() || REQUESTY_MODELS_API_URL,
    extractIds: extractLiveRequestyFreeIds,
  },
  modelscope: {
    provider: 'modelscope',
    legacyKvKey: KV_MODELSCOPE_SYNC_KEY,
    resolveEndpoint: (env) => env.MODELSCOPE_MODELS_URL?.trim() || MODELSCOPE_MODELS_API_URL,
    extractIds: extractLiveModelScopeIds,
  },
};

function buildMultiProviderResultFromSets(
  cache: ConsolidatedCatalogCacheV2,
  preBuiltSets: Readonly<Record<SyncedCatalogProviderId, ReadonlySet<string>>>,
  sourceOverride?: 'memory-cache' | 'kv-cache',
): MultiProviderCatalogSyncResult {
  const buildEntry = (provider: SyncedCatalogProviderId): ProviderCatalogSyncResult => {
    const raw = cache.providers[provider];
    const source: CatalogSyncSource =
      raw?.source === 'fallback-catalog'
        ? 'fallback-catalog'
        : (sourceOverride ?? raw?.source ?? 'fallback-catalog');
    return {
      provider,
      ids: preBuiltSets[provider],
      source,
      syncedAt: raw?.syncedAt ?? null,
    };
  };

  const openrouter = buildEntry('openrouter');
  const pollinations = buildEntry('pollinations-byop');
  const nvidiaNim = buildEntry('nvidia-nim');
  const kiloGateway = buildEntry('kilo-gateway');
  const requesty = buildEntry('requesty');
  const modelscope = buildEntry('modelscope');

  const providers: Readonly<Record<SyncedCatalogProviderId, ProviderCatalogSyncResult>> = {
    openrouter,
    'pollinations-byop': pollinations,
    'nvidia-nim': nvidiaNim,
    'kilo-gateway': kiloGateway,
    requesty,
    modelscope,
  };

  const latestSyncedAt =
    cache.syncedAt ??
    ([
      openrouter.syncedAt,
      pollinations.syncedAt,
      nvidiaNim.syncedAt,
      kiloGateway.syncedAt,
      requesty.syncedAt,
      modelscope.syncedAt,
    ]
      .filter((ts): ts is string => ts !== null)
      .sort()
      .pop() ??
      null);

  return {
    providers,
    openrouter,
    quantization: cache.quantization ?? {},
    pollinationsWatch: cache.pollinationsWatch ?? {},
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
        requesty: {
          source: requesty.source,
          synced_at: requesty.syncedAt,
          live_count: requesty.ids.size,
        },
        modelscope: {
          source: modelscope.source,
          synced_at: modelscope.syncedAt,
          live_count: modelscope.ids.size,
        },
      },
    },
  };
}

function buildMemoryConsolidatedEntry(cache: ConsolidatedCatalogCacheV2): MemoryConsolidatedEntry {
  const preBuiltSets: Readonly<Record<SyncedCatalogProviderId, ReadonlySet<string>>> = {
    openrouter: new Set(cache.providers.openrouter?.ids ?? []),
    'pollinations-byop': new Set(cache.providers['pollinations-byop']?.ids ?? []),
    'nvidia-nim': new Set(cache.providers['nvidia-nim']?.ids ?? []),
    'kilo-gateway': new Set(cache.providers['kilo-gateway']?.ids ?? []),
    requesty: new Set(cache.providers.requesty?.ids ?? []),
    modelscope: new Set(cache.providers.modelscope?.ids ?? []),
  };
  return {
    raw: cache,
    memoryResult: buildMultiProviderResultFromSets(cache, preBuiltSets, 'memory-cache'),
    kvResult: buildMultiProviderResultFromSets(cache, preBuiltSets, 'kv-cache'),
    liveResult: buildMultiProviderResultFromSets(cache, preBuiltSets),
  };
}

function isUsableConsolidatedCache(
  raw: unknown,
  nowMs: number,
): raw is ConsolidatedCatalogCacheV2 {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Partial<ConsolidatedCatalogCacheV2>;
  return (
    obj.version === 2 &&
    typeof obj.fetchedAtMs === 'number' &&
    nowMs - obj.fetchedAtMs < CATALOG_SYNC_MAX_STALE_MS &&
    Boolean(obj.providers) &&
    typeof obj.providers === 'object'
  );
}

function isFreshConsolidatedCache(cache: ConsolidatedCatalogCacheV2, nowMs: number): boolean {
  return nowMs - cache.fetchedAtMs < CATALOG_SYNC_TTL_MS;
}

/**
 * Read-only lookup of the consolidated `catalog:live:v2` cache from memory or KV.
 * Performs ZERO network calls and reuses prebuilt `ReadonlySet<string>`s — safe for the inference hot-path in `router.ts`.
 */
export async function readCachedCatalogSyncV2(
  env: GatewayBindings,
  nowMs = Date.now(),
): Promise<MultiProviderCatalogSyncResult | null> {
  if (
    memoryConsolidatedEntry &&
    nowMs - memoryConsolidatedEntry.raw.fetchedAtMs < CATALOG_SYNC_MAX_STALE_MS
  ) {
    return memoryConsolidatedEntry.memoryResult;
  }
  if (!env.GATEWAY_KV) {
    return null;
  }
  try {
    const cached = await env.GATEWAY_KV.get<ConsolidatedCatalogCacheV2>(KV_CATALOG_LIVE_KEY, 'json');
    if (isUsableConsolidatedCache(cached, nowMs)) {
      memoryConsolidatedEntry = buildMemoryConsolidatedEntry(cached);
      return memoryConsolidatedEntry.kvResult;
    }
  } catch {
    // Non-fatal KV error
  }
  return null;
}

async function fetchSingleProviderLive(
  provider: SyncedCatalogProviderId,
  options: FetchLiveCatalogOptions,
  nowMs: number,
): Promise<{
  readonly ids: string[];
  readonly source: CatalogSyncSource;
  readonly syncedAt: string | null;
  readonly pollinationsWatch?: Record<string, PollinationsWatchEntry>;
}> {
  const spec = PROVIDER_SYNC_SPECS[provider];
  const endpoint = spec.resolveEndpoint(options.env);

  try {
    const response = await options.fetchImpl(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(CATALOG_SYNC_TIMEOUT_MS),
    });

    if (!response.ok) {
      return { ids: [], source: 'fallback-catalog', syncedAt: null };
    }

    const json = (await response.json()) as unknown;
    const pollinationsWatch =
      provider === 'pollinations-byop' ? extractPollinationsWatchlist(json) : undefined;
    const ids = spec.extractIds(json);
    if (ids.length === 0) {
      return {
        ids: [],
        source: 'fallback-catalog',
        syncedAt: null,
        ...(pollinationsWatch ? { pollinationsWatch } : {}),
      };
    }

    return {
      ids,
      source: 'live-fetch',
      syncedAt: new Date(nowMs).toISOString(),
      ...(pollinationsWatch ? { pollinationsWatch } : {}),
    };
  } catch {
    return { ids: [], source: 'fallback-catalog', syncedAt: null };
  }
}

async function fetchOpenRouterEndpointsQuantization(options: {
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly liveOpenRouterIds: ReadonlySet<string>;
  readonly syncedAtIso: string;
}): Promise<Record<string, QuantizationSummary>> {
  const results: Record<string, QuantizationSummary> = {};
  if (options.liveOpenRouterIds.size === 0) {
    return results;
  }

  const baseModelsUrl = (
    options.env.OPENROUTER_MODELS_URL?.trim() || OPENROUTER_MODELS_API_URL
  ).replace(/\/+$/, '');

  const targets = ALL_MODELS.flatMap((model) => {
    const orRoute = model.routes.find((r) => r.provider === 'openrouter');
    if (!orRoute || !options.liveOpenRouterIds.has(orRoute.upstreamModelId)) {
      return [];
    }
    return [{ modelId: model.id, upstreamModelId: orRoute.upstreamModelId }];
  });

  if (targets.length === 0) {
    return results;
  }

  // Bounded concurrency fetch (`0` AI tokens spent — unauthenticated metadata GET only)
  for (let i = 0; i < targets.length; i += ENDPOINTS_CONCURRENCY) {
    const batch = targets.slice(i, i + ENDPOINTS_CONCURRENCY);
    await Promise.all(
      batch.map(async (target) => {
        const strippedSlug = target.upstreamModelId.replace(/:free$/i, '');
        const candidateSlugs =
          strippedSlug !== target.upstreamModelId
            ? [target.upstreamModelId, strippedSlug]
            : [target.upstreamModelId];
        for (const slug of candidateSlugs) {
          const url = `${baseModelsUrl}/${slug}/endpoints`;
          try {
            const res = await options.fetchImpl(url, {
              method: 'GET',
              headers: { Accept: 'application/json' },
              signal: AbortSignal.timeout(ENDPOINTS_FETCH_TIMEOUT_MS),
            });
            if (!res.ok) {
              if (res.status === 404) continue;
              return;
            }
            const json = (await res.json()) as unknown;
            const summary = extractOpenRouterQuantizationSummary(json, options.syncedAtIso);
            if (summary) {
              results[target.modelId] = summary;
            }
            return;
          } catch {
            // Graceful timeout / network fallback — never blocks catalog sync
            return;
          }
        }
      }),
    );
  }

  return results;
}

async function runDeduplicatedLiveMultiRefresh(
  options: FetchLiveCatalogOptions,
  nowMs: number,
  awaitKvWrite: boolean,
): Promise<MultiProviderCatalogSyncResult> {
  if (inFlightMultiRefresh) {
    return inFlightMultiRefresh;
  }

  const refreshPromise = (async (): Promise<MultiProviderCatalogSyncResult> => {
    const [
      openrouterRaw,
      pollinationsRaw,
      nvidiaNimRaw,
      kiloGatewayRaw,
      requestyRaw,
      modelscopeRaw,
    ] = await Promise.all([
      fetchSingleProviderLive('openrouter', options, nowMs),
      fetchSingleProviderLive('pollinations-byop', options, nowMs),
      fetchSingleProviderLive('nvidia-nim', options, nowMs),
      fetchSingleProviderLive('kilo-gateway', options, nowMs),
      fetchSingleProviderLive('requesty', options, nowMs),
      fetchSingleProviderLive('modelscope', options, nowMs),
    ]);

    const syncedAtIso = new Date(nowMs).toISOString();
    const quantization = await fetchOpenRouterEndpointsQuantization({
      env: options.env,
      fetchImpl: options.fetchImpl,
      liveOpenRouterIds: new Set(openrouterRaw.ids),
      syncedAtIso,
    });

    const anyLive =
      openrouterRaw.source === 'live-fetch' ||
      pollinationsRaw.source === 'live-fetch' ||
      nvidiaNimRaw.source === 'live-fetch' ||
      kiloGatewayRaw.source === 'live-fetch' ||
      requestyRaw.source === 'live-fetch' ||
      modelscopeRaw.source === 'live-fetch';

    const toProviderCache = (raw: {
      readonly ids: string[];
      readonly source: CatalogSyncSource;
      readonly syncedAt: string | null;
    }) => ({
      ids: raw.ids,
      source: raw.source,
      syncedAt: raw.syncedAt,
    });

    const record: ConsolidatedCatalogCacheV2 = {
      version: 2,
      syncedAt: anyLive ? syncedAtIso : null,
      fetchedAtMs: nowMs,
      providers: {
        openrouter: toProviderCache(openrouterRaw),
        'pollinations-byop': toProviderCache(pollinationsRaw),
        'nvidia-nim': toProviderCache(nvidiaNimRaw),
        'kilo-gateway': toProviderCache(kiloGatewayRaw),
        requesty: toProviderCache(requestyRaw),
        modelscope: toProviderCache(modelscopeRaw),
      },
      quantization,
      pollinationsWatch: pollinationsRaw.pollinationsWatch ?? {},
    };

    const entry = buildMemoryConsolidatedEntry(record);

    if (anyLive) {
      memoryConsolidatedEntry = entry;

      // Single consolidated KV write (24h KV TTL + 10m logical SWR freshness!)
      if (options.env.GATEWAY_KV) {
        const kvWrite = options.env.GATEWAY_KV
          .put(KV_CATALOG_LIVE_KEY, JSON.stringify(record), {
            expirationTtl: CATALOG_SYNC_KV_TTL_SECONDS,
          })
          .catch(() => {
            // Non-fatal cache write failure
          });
        if (!awaitKvWrite && options.onBackgroundWrite) {
          options.onBackgroundWrite(kvWrite);
        } else {
          await kvWrite;
        }
      }
    }

    return entry.liveResult;
  })().finally(() => {
    if (inFlightMultiRefresh === refreshPromise) {
      inFlightMultiRefresh = null;
    }
  });

  inFlightMultiRefresh = refreshPromise;
  return refreshPromise;
}

function scheduleBackgroundMultiRefresh(options: FetchLiveCatalogOptions, nowMs: number): void {
  const promise = runDeduplicatedLiveMultiRefresh(options, nowMs, true).catch(() => {
    // Non-fatal background SWR refresh failure
  });
  if (options.onBackgroundWrite) {
    options.onBackgroundWrite(promise);
  } else {
    void promise;
  }
}

/**
 * Fetches a single provider's live catalog IDs.
 * Reads from the consolidated `catalog:live:v2` cache first (with graceful read fallback to legacy key),
 * and writes ONLY to `catalog:live:v2` on live refresh (<= 144 KV writes/day).
 */
export async function fetchLiveProviderCatalogIds(
  provider: SyncedCatalogProviderId,
  options: FetchLiveCatalogOptions,
): Promise<ProviderCatalogSyncResult> {
  const nowMs = options.nowMs ?? Date.now();
  const spec = PROVIDER_SYNC_SPECS[provider];

  if (
    memoryConsolidatedEntry &&
    nowMs - memoryConsolidatedEntry.raw.fetchedAtMs < CATALOG_SYNC_MAX_STALE_MS
  ) {
    if (!isFreshConsolidatedCache(memoryConsolidatedEntry.raw, nowMs)) {
      scheduleBackgroundMultiRefresh(options, nowMs);
    }
    return memoryConsolidatedEntry.memoryResult.providers[provider];
  }

  const singleMem = memorySingleProviderCaches.get(provider);
  if (singleMem && nowMs - singleMem.fetchedAtMs < CATALOG_SYNC_TTL_MS) {
    return {
      provider,
      ids: singleMem.idSet,
      source: 'memory-cache',
      syncedAt: singleMem.syncedAt,
    };
  }

  if (options.env.GATEWAY_KV) {
    try {
      const consolidatedKv = await options.env.GATEWAY_KV.get<ConsolidatedCatalogCacheV2>(
        KV_CATALOG_LIVE_KEY,
        'json',
      );
      if (isUsableConsolidatedCache(consolidatedKv, nowMs)) {
        memoryConsolidatedEntry = buildMemoryConsolidatedEntry(consolidatedKv);
        if (!isFreshConsolidatedCache(consolidatedKv, nowMs)) {
          scheduleBackgroundMultiRefresh(options, nowMs);
        }
        return memoryConsolidatedEntry.kvResult.providers[provider];
      }

      // Backward-compatible read fallback for legacy per-provider KV keys
      const legacyKv = await options.env.GATEWAY_KV.get<LegacyCachedCatalogRecord>(
        spec.legacyKvKey,
        'json',
      );
      if (
        legacyKv &&
        Array.isArray(legacyKv.ids) &&
        typeof legacyKv.fetchedAtMs === 'number' &&
        nowMs - legacyKv.fetchedAtMs < CATALOG_SYNC_TTL_MS
      ) {
        const idSet = new Set(legacyKv.ids);
        memorySingleProviderCaches.set(provider, { ...legacyKv, idSet });
        return {
          provider,
          ids: idSet,
          source: 'kv-cache',
          syncedAt: legacyKv.syncedAt,
        };
      }
    } catch {
      // Ignore KV read errors
    }
  }

  const live = await fetchSingleProviderLive(provider, options, nowMs);
  const idSet = new Set(live.ids);
  if (live.source === 'live-fetch' && live.syncedAt) {
    memorySingleProviderCaches.set(provider, {
      ids: live.ids,
      syncedAt: live.syncedAt,
      fetchedAtMs: nowMs,
      idSet,
    });
  }

  return {
    provider,
    ids: idSet,
    source: live.source,
    syncedAt: live.syncedAt,
  };
}

/**
 * Syncs live free catalogs across OpenRouter, Pollinations BYOP, NVIDIA NIM, and Kilo Gateway
 * plus OpenRouter `/endpoints` quantization & 30m uptime metadata, consolidated into
 * **1 single KV key (`catalog:live:v2`, 24h KV TTL)** with 10-minute logical freshness and
 * true **stale-while-revalidate** via `ctx.waitUntil` + in-flight refresh deduplication!
 */
export async function fetchLiveMultiProviderCatalogSync(
  options: FetchLiveCatalogOptions,
): Promise<MultiProviderCatalogSyncResult> {
  const nowMs = options.nowMs ?? Date.now();

  if (
    memoryConsolidatedEntry &&
    nowMs - memoryConsolidatedEntry.raw.fetchedAtMs < CATALOG_SYNC_MAX_STALE_MS
  ) {
    if (!isFreshConsolidatedCache(memoryConsolidatedEntry.raw, nowMs)) {
      scheduleBackgroundMultiRefresh(options, nowMs);
    }
    return memoryConsolidatedEntry.memoryResult;
  }

  if (options.env.GATEWAY_KV) {
    try {
      const cachedKv = await options.env.GATEWAY_KV.get<ConsolidatedCatalogCacheV2>(
        KV_CATALOG_LIVE_KEY,
        'json',
      );
      if (isUsableConsolidatedCache(cachedKv, nowMs)) {
        memoryConsolidatedEntry = buildMemoryConsolidatedEntry(cachedKv);
        if (!isFreshConsolidatedCache(cachedKv, nowMs)) {
          scheduleBackgroundMultiRefresh(options, nowMs);
        }
        return memoryConsolidatedEntry.kvResult;
      }
    } catch {
      // Ignore KV read errors and proceed to live fetch
    }
  }

  return runDeduplicatedLiveMultiRefresh(options, nowMs, false);
}

function isSyncedProvider(provider: string): provider is SyncedCatalogProviderId {
  return (
    provider === 'openrouter' ||
    provider === 'pollinations-byop' ||
    provider === 'nvidia-nim' ||
    provider === 'kilo-gateway' ||
    provider === 'requesty' ||
    provider === 'modelscope'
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
 * Evaluates whether a canonical model is currently live-available across its routes.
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
