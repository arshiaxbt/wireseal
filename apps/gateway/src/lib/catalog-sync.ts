// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  type QuantizationSummary,
  type UpstreamRoute,
  type WiresealModel,
} from '@wireseal/shared';
import type { GatewayBindings } from '../env.js';

export const OPENROUTER_MODELS_API_URL = 'https://openrouter.ai/api/v1/models';
export const NVIDIA_NIM_MODELS_API_URL = 'https://integrate.api.nvidia.com/v1/models';
export const KILO_GATEWAY_MODELS_API_URL = 'https://ai-gateway.kilo.ai/api/v1/models';
export const REQUESTY_MODELS_API_URL = 'https://router.requesty.ai/v1/models';
export const MODELSCOPE_MODELS_API_URL = 'https://api-inference.modelscope.cn/v1/models';
export const VAAYA_MODELS_API_URL = 'https://vaaya.ai/api/llm/v1/models';
export const CLOD_MODELS_API_URL = 'https://api.clod.io/v1/models';
export const FREEINFERENCE_MODELS_API_URL = 'https://freeinference.org/v1/models';
export const ORCAROUTER_MODELS_API_URL = 'https://api.orcarouter.ai/v1/models';
export const BAZAARLINK_MODELS_API_URL = 'https://api.bazaarlink.ai/v1/models';
export const NOUS_PORTAL_MODELS_API_URL = 'https://inference-api.nousresearch.com/v1/models';
export const COARENA_MODELS_API_URL = 'https://coarena.ai/api/v1/models';
export const KADO_MODELS_API_URL = 'https://api.kado.so/v1/models';
export const AIHORDE_MODELS_API_URL = 'https://oai.aihorde.net/v1/models';
export const BLOCKRUN_MODELS_API_URL = 'https://blockrun.ai/api/v1/models';
export const MUNITO_MODELS_API_URL = 'https://api.munito.ai/inference/v1/models';
export const KITANI_MODELS_API_URL = 'https://api.kitani.ai/v1/models';
export const WATERFALL_MODELS_API_URL = 'https://api.getwaterfall.org/v1/models';
export const LLMTR_MODELS_API_URL = 'https://llmtr.com/v1/models';
export const GONKA_MODELS_API_URL = 'https://proxy.gonkabroker.com/v1/models';
export const RUNCRATE_MODELS_API_URL = 'https://api.runcrate.ai/v1/models';
export const ROUTEWAY_MODELS_API_URL = 'https://api.routeway.ai/v1/models';
export const OPENTYPHOON_MODELS_API_URL = 'https://api.opentyphoon.ai/v1/models';
export const PLUGSKY_MODELS_API_URL = 'https://api.plugsky.com/v1/models';
export const MALIBU_MODELS_API_URL = 'https://api.malibu.tech/v1/models';
export const SYNAP402_MODELS_API_URL = 'https://synap402.com/v1/models';
export const MOONDREAM_MODELS_API_URL = 'https://api.moondream.ai/v1/models';

/** Consolidated single KV key (<= 144 writes/day across ALL providers + OpenRouter quantization metadata). */
export const KV_CATALOG_LIVE_KEY = 'catalog:live:v2';

/** Legacy read-compatibility keys (never written in V3.0+). */
export const KV_OPENROUTER_FREE_SYNC_KEY = 'openrouter:free:live-ids:v1';
export const KV_NVIDIA_NIM_SYNC_KEY = 'nvidia-nim:free:live-ids:v1';
export const KV_KILO_GATEWAY_FREE_SYNC_KEY = 'kilo-gateway:free:live-ids:v1';
export const KV_REQUESTY_FREE_SYNC_KEY = 'requesty:free:live-ids:v1';
export const KV_MODELSCOPE_SYNC_KEY = 'modelscope:free:live-ids:v1';
export const KV_VAAYA_SYNC_KEY = 'vaaya:free:live-ids:v1';
export const KV_CLOD_SYNC_KEY = 'clod:free:live-ids:v1';
export const KV_FREEINFERENCE_SYNC_KEY = 'freeinference:free:live-ids:v1';
export const KV_ORCAROUTER_SYNC_KEY = 'orcarouter:free:live-ids:v1';
export const KV_BAZAARLINK_SYNC_KEY = 'bazaarlink:free:live-ids:v1';
export const KV_NOUS_PORTAL_SYNC_KEY = 'nous-portal:free:live-ids:v1';
export const KV_COARENA_SYNC_KEY = 'coarena:free:live-ids:v1';
export const KV_KADO_SYNC_KEY = 'kado:free:live-ids:v1';
export const KV_AIHORDE_SYNC_KEY = 'aihorde:free:live-ids:v1';
export const KV_BLOCKRUN_SYNC_KEY = 'blockrun:free:live-ids:v1';
export const KV_MUNITO_SYNC_KEY = 'munito:free:live-ids:v1';
export const KV_KITANI_SYNC_KEY = 'kitani:free:live-ids:v1';
export const KV_WATERFALL_SYNC_KEY = 'waterfall:free:live-ids:v1';
export const KV_LLMTR_SYNC_KEY = 'llmtr:free:live-ids:v1';
export const KV_GONKA_SYNC_KEY = 'gonka:free:live-ids:v1';
export const KV_RUNCRATE_SYNC_KEY = 'runcrate:free:live-ids:v1';
export const KV_ROUTEWAY_SYNC_KEY = 'routeway:free:live-ids:v1';
export const KV_OPENTYPHOON_SYNC_KEY = 'opentyphoon:free:live-ids:v1';
export const KV_PLUGSKY_SYNC_KEY = 'plugsky:free:live-ids:v1';
export const KV_MALIBU_SYNC_KEY = 'malibu:free:live-ids:v1';
export const KV_SYNAP402_SYNC_KEY = 'synap402:free:live-ids:v1';
export const KV_MOONDREAM_SYNC_KEY = 'moondream:free:live-ids:v1';

export const CATALOG_SYNC_TTL_MS = 10 * 60 * 1000; // 10 minutes logical freshness
export const CATALOG_SYNC_KV_TTL_SECONDS = 86_400; // 24 hours KV TTL for true SWR
export const CATALOG_SYNC_MAX_STALE_MS = CATALOG_SYNC_KV_TTL_SECONDS * 1000;
export const CATALOG_SYNC_TIMEOUT_MS = 1400;
const PROVIDER_FETCH_CONCURRENCY = 9;
const ENDPOINTS_FETCH_TIMEOUT_MS = 1400;
const ENDPOINTS_CONCURRENCY = 3;
const MAX_OPENROUTER_ENDPOINTS_PER_SYNC = 12;

export type SyncedCatalogProviderId =
  | 'openrouter'
  | 'nvidia-nim'
  | 'kilo-gateway'
  | 'requesty'
  | 'modelscope'
  | 'vaaya'
  | 'clod'
  | 'freeinference'
  | 'orcarouter'
  | 'bazaarlink'
  | 'nous-portal'
  | 'coarena'
  | 'kado'
  | 'aihorde'
  | 'blockrun'
  | 'munito'
  | 'kitani'
  | 'waterfall'
  | 'llmtr'
  | 'gonka'
  | 'runcrate'
  | 'routeway'
  | 'opentyphoon'
  | 'plugsky'
  | 'malibu'
  | 'synap402'
  | 'moondream';

export const SYNCED_CATALOG_PROVIDERS: readonly SyncedCatalogProviderId[] = [
  'openrouter',
  'nvidia-nim',
  'kilo-gateway',
  'requesty',
  'modelscope',
  'vaaya',
  'clod',
  'freeinference',
  'orcarouter',
  'bazaarlink',
  'nous-portal',
  'coarena',
  'kado',
  'aihorde',
  'blockrun',
  'munito',
  'kitani',
  'waterfall',
  'llmtr',
  'gonka',
  'runcrate',
  'routeway',
  'opentyphoon',
  'plugsky',
  'malibu',
  'synap402',
  'moondream',
] as const;

const SYNCED_CATALOG_PROVIDER_SET = new Set<string>(SYNCED_CATALOG_PROVIDERS);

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
    Partial<
      Record<
        SyncedCatalogProviderId,
        {
          readonly ids: readonly string[];
          readonly source: CatalogSyncSource;
          readonly syncedAt: string | null;
        }
      >
    >
  >;
  readonly quantization: Readonly<Record<string, QuantizationSummary>>;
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
  readonly summary: MultiProviderCatalogSyncSummary;
}

export interface FetchLiveCatalogOptions {
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs?: number;
  readonly onBackgroundWrite?: (promise: Promise<unknown>) => void;
  /** When true, cold KV/memory misses warm asynchronously via `onBackgroundWrite` and return immediate curated fallback. */
  readonly nonBlockingColdFallback?: boolean;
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
 * Extracts live model IDs from OpenAI-compatible `/v1/models` responses (best-effort non-fatal).
 * Accepts `{ data: [{ id, ... }] }` or `[{ id, ... }]` and excludes any entry carrying a
 * positive non-zero price so paid models are never advertised as `$0`.
 */
export function extractLiveOpenAiCompatFreeIds(payload: unknown): string[] {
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
    const record = item as {
      id?: unknown;
      isFree?: unknown;
      is_free?: unknown;
      pricing?: {
        prompt?: unknown;
        completion?: unknown;
        request?: unknown;
        input?: unknown;
        output?: unknown;
      };
    };
    if (typeof record.id !== 'string') continue;
    const id = record.id.trim();
    if (!id) continue;

    // Exclude song-billed Google Lyria models and non-text-only models
    if (id.toLowerCase().includes('lyria')) {
      continue;
    }

    if (record.isFree === false || record.is_free === false) {
      continue;
    }

    if (record.pricing && typeof record.pricing === 'object' && !Array.isArray(record.pricing)) {
      const p = record.pricing;
      if (
        hasPositiveNonZeroPrice(p.prompt) ||
        hasPositiveNonZeroPrice(p.completion) ||
        hasPositiveNonZeroPrice(p.request) ||
        hasPositiveNonZeroPrice(p.input) ||
        hasPositiveNonZeroPrice(p.output)
      ) {
        continue;
      }
    }

    ids.push(id);
  }
  return ids;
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
 * Supports BOTH Kilo's explicit `isFree` / `is_free` boolean flag AND OpenRouter-style `$0/$0` pricing.
 */
export function extractLiveKiloGatewayFreeIds(payload: unknown): string[] {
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
      isFree?: unknown;
      is_free?: unknown;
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
    if (!id || id.toLowerCase().includes('lyria')) continue;
    if (hasPositiveNonZeroPrice(record.pricing?.request)) continue;

    const explicitFree = record.isFree === true || record.is_free === true;
    const zeroPriced =
      isZeroPrice(record.pricing?.prompt) && isZeroPrice(record.pricing?.completion);
    if (!explicitFree && !zeroPriced) {
      continue;
    }
    if (
      explicitFree &&
      (hasPositiveNonZeroPrice(record.pricing?.prompt) ||
        hasPositiveNonZeroPrice(record.pricing?.completion))
    ) {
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
  vaaya: {
    provider: 'vaaya',
    legacyKvKey: KV_VAAYA_SYNC_KEY,
    resolveEndpoint: (env) => env.VAAYA_MODELS_URL?.trim() || VAAYA_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  clod: {
    provider: 'clod',
    legacyKvKey: KV_CLOD_SYNC_KEY,
    resolveEndpoint: (env) => env.CLOD_MODELS_URL?.trim() || CLOD_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  freeinference: {
    provider: 'freeinference',
    legacyKvKey: KV_FREEINFERENCE_SYNC_KEY,
    resolveEndpoint: (env) => env.FREEINFERENCE_MODELS_URL?.trim() || FREEINFERENCE_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  orcarouter: {
    provider: 'orcarouter',
    legacyKvKey: KV_ORCAROUTER_SYNC_KEY,
    resolveEndpoint: (env) => env.ORCAROUTER_MODELS_URL?.trim() || ORCAROUTER_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  bazaarlink: {
    provider: 'bazaarlink',
    legacyKvKey: KV_BAZAARLINK_SYNC_KEY,
    resolveEndpoint: (env) => env.BAZAARLINK_MODELS_URL?.trim() || BAZAARLINK_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  'nous-portal': {
    provider: 'nous-portal',
    legacyKvKey: KV_NOUS_PORTAL_SYNC_KEY,
    resolveEndpoint: (env) => env.NOUS_PORTAL_MODELS_URL?.trim() || NOUS_PORTAL_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  coarena: {
    provider: 'coarena',
    legacyKvKey: KV_COARENA_SYNC_KEY,
    resolveEndpoint: (env) => env.COARENA_MODELS_URL?.trim() || COARENA_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  kado: {
    provider: 'kado',
    legacyKvKey: KV_KADO_SYNC_KEY,
    resolveEndpoint: (env) => env.KADO_MODELS_URL?.trim() || KADO_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  aihorde: {
    provider: 'aihorde',
    legacyKvKey: KV_AIHORDE_SYNC_KEY,
    resolveEndpoint: (env) => env.AIHORDE_MODELS_URL?.trim() || AIHORDE_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  blockrun: {
    provider: 'blockrun',
    legacyKvKey: KV_BLOCKRUN_SYNC_KEY,
    resolveEndpoint: (env) => env.BLOCKRUN_MODELS_URL?.trim() || BLOCKRUN_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  munito: {
    provider: 'munito',
    legacyKvKey: KV_MUNITO_SYNC_KEY,
    resolveEndpoint: (env) => env.MUNITO_MODELS_URL?.trim() || MUNITO_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  kitani: {
    provider: 'kitani',
    legacyKvKey: KV_KITANI_SYNC_KEY,
    resolveEndpoint: (env) => env.KITANI_MODELS_URL?.trim() || KITANI_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  waterfall: {
    provider: 'waterfall',
    legacyKvKey: KV_WATERFALL_SYNC_KEY,
    resolveEndpoint: (env) => env.WATERFALL_MODELS_URL?.trim() || WATERFALL_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  llmtr: {
    provider: 'llmtr',
    legacyKvKey: KV_LLMTR_SYNC_KEY,
    resolveEndpoint: (env) => env.LLMTR_MODELS_URL?.trim() || LLMTR_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  gonka: {
    provider: 'gonka',
    legacyKvKey: KV_GONKA_SYNC_KEY,
    resolveEndpoint: (env) => env.GONKA_MODELS_URL?.trim() || GONKA_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  runcrate: {
    provider: 'runcrate',
    legacyKvKey: KV_RUNCRATE_SYNC_KEY,
    resolveEndpoint: (env) => env.RUNCRATE_MODELS_URL?.trim() || RUNCRATE_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  routeway: {
    provider: 'routeway',
    legacyKvKey: KV_ROUTEWAY_SYNC_KEY,
    resolveEndpoint: (env) => env.ROUTEWAY_MODELS_URL?.trim() || ROUTEWAY_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  opentyphoon: {
    provider: 'opentyphoon',
    legacyKvKey: KV_OPENTYPHOON_SYNC_KEY,
    resolveEndpoint: (env) => env.OPENTYPHOON_MODELS_URL?.trim() || OPENTYPHOON_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  plugsky: {
    provider: 'plugsky',
    legacyKvKey: KV_PLUGSKY_SYNC_KEY,
    resolveEndpoint: (env) => env.PLUGSKY_MODELS_URL?.trim() || PLUGSKY_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  malibu: {
    provider: 'malibu',
    legacyKvKey: KV_MALIBU_SYNC_KEY,
    resolveEndpoint: (env) => env.MALIBU_MODELS_URL?.trim() || MALIBU_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  synap402: {
    provider: 'synap402',
    legacyKvKey: KV_SYNAP402_SYNC_KEY,
    resolveEndpoint: (env) => env.SYNAP402_MODELS_URL?.trim() || SYNAP402_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  moondream: {
    provider: 'moondream',
    legacyKvKey: KV_MOONDREAM_SYNC_KEY,
    resolveEndpoint: (env) => env.MOONDREAM_MODELS_URL?.trim() || MOONDREAM_MODELS_API_URL,
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
};

function buildMultiProviderResultFromSets(
  cache: ConsolidatedCatalogCacheV2,
  preBuiltSets: Readonly<Record<SyncedCatalogProviderId, ReadonlySet<string>>>,
  sourceOverride?: 'memory-cache' | 'kv-cache',
): MultiProviderCatalogSyncResult {
  const providers = {} as Record<SyncedCatalogProviderId, ProviderCatalogSyncResult>;
  const summaryProviders = {} as MultiProviderCatalogSyncSummary['providers'];
  const syncedTimestamps: string[] = [];

  for (const provider of SYNCED_CATALOG_PROVIDERS) {
    const raw = cache.providers?.[provider];
    const source: CatalogSyncSource =
      !raw || raw.source === 'fallback-catalog'
        ? 'fallback-catalog'
        : (sourceOverride ?? raw.source ?? 'fallback-catalog');
    const syncedAt = raw?.syncedAt ?? null;
    if (syncedAt) {
      syncedTimestamps.push(syncedAt);
    }
    const entry: ProviderCatalogSyncResult = {
      provider,
      ids: preBuiltSets[provider],
      source,
      syncedAt,
    };
    providers[provider] = entry;
    summaryProviders[provider] = {
      source: entry.source,
      synced_at: entry.syncedAt,
      live_count: entry.ids.size,
    };
  }

  const latestSyncedAt = cache.syncedAt ?? (syncedTimestamps.sort().pop() ?? null);

  return {
    providers,
    openrouter: providers.openrouter,
    quantization: cache.quantization ?? {},
    summary: {
      synced_at: latestSyncedAt,
      providers: summaryProviders,
    },
  };
}

function buildMemoryConsolidatedEntry(cache: ConsolidatedCatalogCacheV2): MemoryConsolidatedEntry {
  const preBuiltSets = {} as Record<SyncedCatalogProviderId, ReadonlySet<string>>;
  for (const provider of SYNCED_CATALOG_PROVIDERS) {
    preBuiltSets[provider] = new Set(cache.providers?.[provider]?.ids ?? []);
  }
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
}> {
  const spec = PROVIDER_SYNC_SPECS[provider];
  const endpoint = spec.resolveEndpoint(options.env);

  try {
    const reqHeaders: Record<string, string> = { Accept: 'application/json' };
    if (provider === 'aihorde') {
      reqHeaders['Client-Agent'] = 'wireseal:1.0:https://wireseal.dev';
    }
    const response = await options.fetchImpl(endpoint, {
      method: 'GET',
      headers: reqHeaders,
      signal: AbortSignal.timeout(CATALOG_SYNC_TIMEOUT_MS),
    });

    if (!response.ok) {
      return { ids: [], source: 'fallback-catalog', syncedAt: null };
    }

    const json = (await response.json()) as unknown;
    const ids = spec.extractIds(json);
    if (ids.length === 0) {
      return {
        ids: [],
        source: 'fallback-catalog',
        syncedAt: null,
      };
    }

    return {
      ids,
      source: 'live-fetch',
      syncedAt: new Date(nowMs).toISOString(),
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
  }).slice(0, MAX_OPENROUTER_ENDPOINTS_PER_SYNC);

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
    // Bounded concurrency batches (<= 5 in flight) to stay safely under Cloudflare Worker limits
    const fetchedEntries: Array<{
      readonly provider: SyncedCatalogProviderId;
      readonly raw: Awaited<ReturnType<typeof fetchSingleProviderLive>>;
    }> = [];
    for (let i = 0; i < SYNCED_CATALOG_PROVIDERS.length; i += PROVIDER_FETCH_CONCURRENCY) {
      const batch = SYNCED_CATALOG_PROVIDERS.slice(i, i + PROVIDER_FETCH_CONCURRENCY);
      const batchRes = await Promise.all(
        batch.map(async (provider) => ({
          provider,
          raw: await fetchSingleProviderLive(provider, options, nowMs),
        })),
      );
      fetchedEntries.push(...batchRes);
    }

    const providerCacheMap = {} as Record<
      SyncedCatalogProviderId,
      {
        readonly ids: readonly string[];
        readonly source: CatalogSyncSource;
        readonly syncedAt: string | null;
      }
    >;
    let anyLive = false;
    let openrouterIds: string[] = [];

    for (const { provider, raw } of fetchedEntries) {
      if (raw.source === 'live-fetch') {
        anyLive = true;
      }
      if (provider === 'openrouter') {
        openrouterIds = raw.ids;
      }
      providerCacheMap[provider] = {
        ids: raw.ids,
        source: raw.source,
        syncedAt: raw.syncedAt,
      };
    }

    const syncedAtIso = new Date(nowMs).toISOString();
    const quantization = await fetchOpenRouterEndpointsQuantization({
      env: options.env,
      fetchImpl: options.fetchImpl,
      liveOpenRouterIds: new Set(openrouterIds),
      syncedAtIso,
    });

    const record: ConsolidatedCatalogCacheV2 = {
      version: 2,
      syncedAt: anyLive ? syncedAtIso : null,
      fetchedAtMs: nowMs,
      providers: providerCacheMap,
      quantization,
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
 * Syncs live free catalogs across OpenRouter, NVIDIA NIM, Kilo Gateway, Requesty, ModelScope,
 * plus best-effort non-fatal `/models` sync for Vaaya, CLōD, FreeInference, OrcaRouter,
 * BazaarLink, and Nous Portal, consolidated into **1 single KV key (`catalog:live:v2`, 24h KV TTL)**
 * with 10-minute logical freshness and true **stale-while-revalidate** via `ctx.waitUntil`.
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

  if (options.nonBlockingColdFallback && options.onBackgroundWrite) {
    scheduleBackgroundMultiRefresh(options, nowMs);
    const fallbackMap = {} as Record<
      SyncedCatalogProviderId,
      { readonly ids: readonly string[]; readonly source: CatalogSyncSource; readonly syncedAt: string | null }
    >;
    for (const provider of SYNCED_CATALOG_PROVIDERS) {
      fallbackMap[provider] = { ids: [], source: 'fallback-catalog', syncedAt: null };
    }
    return buildMemoryConsolidatedEntry({
      version: 2,
      syncedAt: null,
      fetchedAtMs: 0,
      providers: fallbackMap,
      quantization: {},
    }).liveResult;
  }

  return runDeduplicatedLiveMultiRefresh(options, nowMs, false);
}

function isSyncedProvider(provider: string): provider is SyncedCatalogProviderId {
  return SYNCED_CATALOG_PROVIDER_SET.has(provider);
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
