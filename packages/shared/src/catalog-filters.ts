// SPDX-License-Identifier: Apache-2.0
/**
 * Shared pure catalog extraction & pricing guard helpers consumed by:
 * - `apps/gateway/src/lib/catalog-sync.ts`
 * - `apps/verifier/src/cron/compactor.ts`
 * - `scripts/scan-free-models.mjs`
 *
 * Strictly zero-Zod so client bundles can import safely if needed.
 */

export const BANNED_PROVIDER_IDS = [
  'llm7',
  'chutes',
  'opencode-zen',
  'pollinations-byop',
  'pollinations',
  'aion-labs',
  'aionlabs',
  'axforge',
  'hf-router',
  'cerebras',
  'sambanova',
  'mistral',
  'vercel-ai-gateway',
  'experientiallabs',
  'aihubmix',
  'inferbase',
  'sandbase',
  'assemblyai',
  'jina',
  'tripo3d',
  'github-models',
  'agentrouter',
  'ccode',
  'bynara',
  'freemodel',
  'beatapi',
  'freepi',
  'origincoder',
  'g4f',
  'electronhub',
  'voidai',
  'voyage',
  'deepgram',
  'gladia',
  'speechmatics',
  'sybil',
  'inception-labs',
  'inferaft',
] as const;

export const BANNED_PROVIDER_SET: ReadonlySet<string> = new Set<string>(BANNED_PROVIDER_IDS);

/** Shared routing state across the gateway, verifier and portal. */
export const KV_PROVIDER_MANUAL_PAUSES_KEY = 'provider:manual-pause:v1';
// Legacy Workers RPC preserves the message but can discard custom error properties.
export const LIVE_PROBE_PAUSED_MESSAGE = 'Live proofs are paused for this provider.';

export function catalogAgeWithin(timestamp: number, nowMs: number, maxAgeMs = 86_400_000): boolean {
  const age = nowMs - timestamp;
  // Allow small differences across isolates without pinning a future-dated cache.
  return age >= -60_000 && age < maxAgeMs;
}

export function isCatalogIdList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(id => typeof id === 'string' && id.trim().length > 0);
}

/** An explicit empty inventory means offline. A malformed inventory provides no signal. */
export function parseCatalogProviderState(entry: unknown, nowMs?: number): {
  readonly ids: ReadonlySet<string>;
  readonly liveChecked: boolean;
  readonly source?: string;
} | null {
  if (isCatalogIdList(entry)) return { ids: new Set(entry), liveChecked: entry.length > 0 };
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const row = entry as Record<string, unknown>;
  if (row.syncedAt != null) {
    const observed = typeof row.syncedAt === 'string' ? Date.parse(row.syncedAt) : NaN;
    if (!Number.isFinite(observed) || (nowMs !== undefined && !catalogAgeWithin(observed, nowMs))) return null;
  }
  const source = row.source;
  if (source === 'provider-offline') return { ids: new Set(), liveChecked: true, source };
  if (source !== undefined && (typeof source !== 'string' ||
      !['live-fetch', 'live-api', 'kv-cache', 'memory-cache', 'fallback-catalog'].includes(source))) return null;
  const ids = row.ids ?? row.liveIds;
  if (!isCatalogIdList(ids)) return null;
  const liveChecked = source !== undefined
    ? source !== 'fallback-catalog'
    : ids.length > 0 || row.live === true || typeof row.syncedAt === 'string';
  return { ids: new Set(ids), liveChecked, ...(source !== undefined ? { source } : {}) };
}

// A recognized list can be authoritative even when every model is filtered out.
export function hasCatalogModelRows(payload: unknown): boolean {
  const rows = Array.isArray(payload) ? payload : (payload as { data?: unknown } | null)?.data;
  return Array.isArray(rows) && rows.some((row) => typeof row?.id === 'string' && row.id.trim());
}

export function unwrapPriceValue(value: unknown): unknown {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const rec = value as Record<string, unknown>;
    if ('price_per_million_t' in rec) return rec.price_per_million_t;
    if ('price' in rec) return rec.price;
    if ('amount' in rec) return rec.amount;
    if ('cost' in rec) return rec.cost;
  }
  return value;
}

export function isZeroPrice(value: unknown): boolean {
  const unwrapped = unwrapPriceValue(value);
  if (unwrapped === 0) return true;
  if (typeof unwrapped !== 'string') return false;
  const trimmed = unwrapped.trim();
  if (!trimmed) return false;
  if (trimmed === '0') return true;
  const numeric = Number(trimmed);
  return Number.isFinite(numeric) && numeric === 0;
}

export function hasPositiveNonZeroPrice(value: unknown): boolean {
  const unwrapped = unwrapPriceValue(value);
  if (unwrapped === undefined || unwrapped === null || unwrapped === '') return false;
  if (typeof unwrapped === 'number') return Number.isFinite(unwrapped) && unwrapped > 0;
  if (typeof unwrapped === 'string') {
    const trimmed = unwrapped.trim();
    if (!trimmed) return false;
    const numeric = Number(trimmed);
    return Number.isFinite(numeric) && numeric > 0;
  }
  return false;
}

function hasPaidLabel(row: Record<string, unknown>): boolean {
  const tier = typeof row.tier === 'string' ? row.tier.trim().toLowerCase() : '';
  return row.isFree === false || row.is_free === false || (typeof row.billing_mode === 'string' && row.billing_mode.trim().toLowerCase() === 'paid') ||
    tier === 'paid' || tier === 'premium' || tier === 'pro';
}

const PRICE_FIELDS = [
  'price_per_million_t', 'per_image', 'per_track', 'per_second',
  'input_price', 'output_price', 'input_cost', 'output_cost', 'prompt_price', 'completion_price',
  'prompt_per_million', 'completion_per_million', 'input_token_price', 'output_token_price',
];
const NESTED_PRICE_FIELDS = [
  ...PRICE_FIELDS, 'prompt', 'completion', 'input', 'output', 'request', 'rate', 'price', 'cost', 'amount',
];

function isPaidPriceEntry(price: unknown): boolean {
  if (hasPositiveNonZeroPrice(price)) return true;
  if (!price || typeof price !== 'object') return false;
  const fields = price as Record<string, unknown>;
  return NESTED_PRICE_FIELDS.some(key => hasPositiveNonZeroPrice(fields[key]));
}

// Keep the runtime and discovery scanner in agreement when a provider adds a
// paid tier, changes price units, or leaves an old free flag in place.
export function hasPaidPricing(row: Record<string, unknown>): boolean {
  if (hasPaidLabel(row) || PRICE_FIELDS.some(key => hasPositiveNonZeroPrice(row[key]))) return true;
  if (Array.isArray(row.pricing) ? row.pricing.some(isPaidPriceEntry) : isPaidPriceEntry(row.pricing)) return true;
  const tiers = row.pricings as { prompt?: unknown; completion?: unknown } | undefined;
  return [tiers?.prompt, tiers?.completion].some(list =>
    Array.isArray(list) && list.some(entry => hasPositiveNonZeroPrice(entry?.value)),
  );
}

function hasTextOutputModality(record: {
  readonly architecture?: { readonly output_modalities?: unknown };
}): boolean {
  const outMods = record.architecture?.output_modalities;
  if (!Array.isArray(outMods) || outMods.length === 0) return true;
  return outMods.some((m) => typeof m === 'string' && m.trim().toLowerCase() === 'text');
}

/**
 * Checks whether a single OpenRouter model row is `$0/$0` text-capable and free of request fees.
 */
export function isOpenRouterFreeRow(row: unknown): boolean {
  if (!row || typeof row !== 'object') return false;
  const record = row as {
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
  if (typeof record.id !== 'string') return false;
  const id = record.id.trim();
  if (!id || id.toLowerCase().includes('lyria')) return false;

  const pricing = record.pricing;
  if (!pricing || typeof pricing !== 'object') return false;
  if (hasPaidPricing(record)) return false;

  const promptOk = isZeroPrice(pricing.prompt);
  const compOk =
    pricing.completion === undefined ||
    pricing.completion === null ||
    isZeroPrice(pricing.completion);
  if (!promptOk || !compOk) return false;

  return hasTextOutputModality(record);
}

/**
 * Extracts live `$0` text-capable OpenRouter model IDs from `GET /api/v1/models`.
 */
export function extractLiveOpenRouterFreeIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];

  const ids: string[] = [];
  for (const item of data) {
    if (isOpenRouterFreeRow(item)) {
      ids.push((item as { id: string }).id.trim());
    }
  }
  return ids;
}

/**
 * Checks whether a single Kilo Gateway model row is genuinely `$0` free:
 * - Rejects `lyria`, `isFree === false` / `is_free === false`, and any positive `request`/`prompt`/`completion` price.
 * - Accepts `isFree === true` / `is_free === true` (even when `pricing` is omitted).
 * - Accepts explicit `$0/$0` pricing when `isFree` is not false, or `:free` suffix when `pricing` is omitted.
 */
export function isKiloFreeRow(row: unknown): boolean {
  if (!row || typeof row !== 'object') return false;
  const record = row as {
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
  if (typeof record.id !== 'string') return false;
  const id = record.id.trim();
  if (!id || id.toLowerCase().includes('lyria')) return false;

  if (hasPaidPricing(record)) return false;

  const pricing =
    record.pricing && typeof record.pricing === 'object' && !Array.isArray(record.pricing)
      ? record.pricing
      : null;

  const explicitFree = record.isFree === true || record.is_free === true;
  const zeroPriced =
    pricing !== null &&
    isZeroPrice(pricing.prompt) &&
    isZeroPrice(pricing.completion ?? 0);

  if (!explicitFree && !zeroPriced) {
    // Allow omitted pricing object ONLY for explicit `:free` suffix rows
    if (!pricing && id.endsWith(':free')) {
      return hasTextOutputModality(record);
    }
    return false;
  }

  return hasTextOutputModality(record);
}

/**
 * Extracts live `$0` text-capable Kilo Gateway model IDs from `GET /api/v1/models`.
 */
export function extractLiveKiloGatewayFreeIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];

  const ids: string[] = [];
  for (const item of data) {
    if (isKiloFreeRow(item)) {
      ids.push((item as { id: string }).id.trim());
    }
  }
  return ids;
}

/**
 * Checks whether a single BlockRun model row is genuinely `$0` free:
 * - Strictly requires `billing_mode === 'free'`.
 * - Rejects `per_image`, `per_track`, `per_second`, `paid`, or any positive pricing fields.
 */
export function isBlockRunFreeRow(row: unknown): boolean {
  if (!row || typeof row !== 'object') return false;
  const record = row as Record<string, unknown>;
  if (typeof record.id !== 'string') return false;
  const id = record.id.trim();
  if (!id || id.toLowerCase().includes('lyria')) return false;

  return record.billing_mode === 'free' && !hasPaidPricing(record);
}

/**
 * Extracts live `$0` free BlockRun model IDs from `GET /api/v1/models`
 * (strictly `billing_mode === 'free'`, excluding `per_image`/`per_track`/`per_second`/paid SKUs).
 */
export function extractLiveBlockRunFreeIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];

  const ids: string[] = [];
  for (const item of data) {
    if (isBlockRunFreeRow(item) && item.available !== false) {
      ids.push((item as { id: string }).id.trim());
    }
  }
  return ids;
}

/**
 * Extracts live model IDs from Runcrate `GET /v1/models`.
 * Runcrate exposes base token pricing on models covered by its free weekly GitHub workspace quota,
 * so a live HTTP 200 non-empty `/v1/models` response marks text-capable listed models as live.
 */
export function extractLiveRuncrateFreeIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const items = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { data?: unknown }).data)
      ? ((payload as { data: unknown[] }).data)
      : null;
  if (!items) return [];

  const ids: string[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const record = item as {
      id?: unknown;
      output_modalities?: unknown;
      architecture?: { output_modalities?: unknown };
    };
    if (typeof record.id !== 'string') continue;
    const id = record.id.trim();
    if (!id || id.toLowerCase().includes('lyria')) continue;

    if (hasPaidLabel(record)) continue;
    const outMods = Array.isArray(record.output_modalities)
      ? record.output_modalities
      : record.architecture?.output_modalities;
    if (Array.isArray(outMods) && outMods.length > 0) {
      const hasTextOut = outMods.some((m) => {
        const label =
          typeof m === 'string'
            ? m
            : m && typeof m === 'object' && typeof (m as { type?: unknown }).type === 'string'
              ? (m as { type: string }).type
              : '';
        return label.trim().toLowerCase() === 'text';
      });
      if (!hasTextOut) continue;
    }

    ids.push(id);
  }
  return ids;
}

/**
 * Extracts live model IDs from NVIDIA NIM `GET /v1/models`.
 */
export function extractLiveNvidiaNimIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];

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
 * Extracts live model IDs from ModelScope Inference `GET /v1/models`.
 */
export function extractLiveModelScopeIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const items = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { data?: unknown }).data)
      ? ((payload as { data: unknown[] }).data)
      : null;
  if (!items) return [];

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
 * Extracts live model IDs from OpenAI-compatible `/v1/models` responses (best-effort non-fatal).
 * Accepts `{ data: [{ id, ... }] }` or `[{ id, ... }]` and excludes any entry carrying a
 * positive non-zero price so paid models are never advertised as `$0`.
 */
export function extractLiveOpenAiCompatFreeIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const items = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { data?: unknown }).data)
      ? ((payload as { data: unknown[] }).data)
      : null;
  if (!items) return [];

  const ids: string[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== 'string') continue;
    const id = record.id.trim();
    if (!id || id.toLowerCase().includes('lyria')) continue;
    if (hasPaidPricing(record)) continue;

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
 */
export function extractLiveRequestyFreeIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];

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

    if (!isStrictlyFree || hasPaidPricing(record)) continue;
    if (!hasTextOutputModality(record)) continue;

    ids.push(id);
  }

  return ids;
}

export interface SyncedCatalogProviderSpec<
  TProvider extends string = string,
  TEnvKey extends string = string,
> {
  readonly provider: TProvider;
  readonly envUrlKey: TEnvKey;
  readonly defaultUrl: string;
  readonly legacyKvKey: string;
  readonly extractIds: (payload: unknown) => string[];
  readonly headers?: Readonly<Record<string, string>>;
}

export const SYNCED_CATALOG_PROVIDER_SPECS = [
  {
    provider: 'openrouter',
    envUrlKey: 'OPENROUTER_MODELS_URL',
    defaultUrl: 'https://openrouter.ai/api/v1/models',
    legacyKvKey: 'openrouter:free:live-ids:v1',
    extractIds: extractLiveOpenRouterFreeIds,
  },
  {
    provider: 'nvidia-nim',
    envUrlKey: 'NVIDIA_NIM_MODELS_URL',
    defaultUrl: 'https://integrate.api.nvidia.com/v1/models',
    legacyKvKey: 'nvidia-nim:free:live-ids:v1',
    extractIds: extractLiveNvidiaNimIds,
  },
  {
    provider: 'kilo-gateway',
    envUrlKey: 'KILO_GATEWAY_MODELS_URL',
    defaultUrl: 'https://ai-gateway.kilo.ai/api/v1/models',
    legacyKvKey: 'kilo-gateway:free:live-ids:v1',
    extractIds: extractLiveKiloGatewayFreeIds,
  },
  {
    provider: 'requesty',
    envUrlKey: 'REQUESTY_MODELS_URL',
    defaultUrl: 'https://router.requesty.ai/v1/models',
    legacyKvKey: 'requesty:free:live-ids:v1',
    extractIds: extractLiveRequestyFreeIds,
  },
  {
    provider: 'modelscope',
    envUrlKey: 'MODELSCOPE_MODELS_URL',
    defaultUrl: 'https://api-inference.modelscope.cn/v1/models',
    legacyKvKey: 'modelscope:free:live-ids:v1',
    extractIds: extractLiveModelScopeIds,
  },
  {
    provider: 'vaaya',
    envUrlKey: 'VAAYA_MODELS_URL',
    defaultUrl: 'https://vaaya.ai/api/llm/v1/models',
    legacyKvKey: 'vaaya:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  {
    provider: 'clod',
    envUrlKey: 'CLOD_MODELS_URL',
    defaultUrl: 'https://api.clod.io/v1/models',
    legacyKvKey: 'clod:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  {
    provider: 'freeinference',
    envUrlKey: 'FREEINFERENCE_MODELS_URL',
    defaultUrl: 'https://freeinference.org/v1/models',
    legacyKvKey: 'freeinference:free:live-ids:v1',
    // Exposes reference list prices on /v1/models alongside Harvard SEAS recurring $0 daily quota.
    extractIds: extractLiveRuncrateFreeIds,
  },
  {
    provider: 'orcarouter',
    envUrlKey: 'ORCAROUTER_MODELS_URL',
    defaultUrl: 'https://api.orcarouter.ai/v1/models',
    legacyKvKey: 'orcarouter:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  {
    provider: 'bazaarlink',
    envUrlKey: 'BAZAARLINK_MODELS_URL',
    defaultUrl: 'https://api.bazaarlink.ai/v1/models',
    legacyKvKey: 'bazaarlink:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  {
    provider: 'nous-portal',
    envUrlKey: 'NOUS_PORTAL_MODELS_URL',
    defaultUrl: 'https://inference-api.nousresearch.com/v1/models',
    legacyKvKey: 'nous-portal:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  {
    provider: 'coarena',
    envUrlKey: 'COARENA_MODELS_URL',
    defaultUrl: 'https://coarena.ai/api/v1/models',
    legacyKvKey: 'coarena:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  {
    provider: 'kado',
    envUrlKey: 'KADO_MODELS_URL',
    defaultUrl: 'https://api.kado.so/v1/models',
    legacyKvKey: 'kado:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  {
    provider: 'aihorde',
    envUrlKey: 'AIHORDE_MODELS_URL',
    defaultUrl: 'https://oai.aihorde.net/v1/models',
    legacyKvKey: 'aihorde:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
    headers: { 'Client-Agent': 'wireseal:1.0:https://wireseal.dev' },
  },
  {
    provider: 'blockrun',
    envUrlKey: 'BLOCKRUN_MODELS_URL',
    defaultUrl: 'https://blockrun.ai/api/v1/models',
    legacyKvKey: 'blockrun:free:live-ids:v1',
    extractIds: extractLiveBlockRunFreeIds,
  },
  {
    provider: 'munito',
    envUrlKey: 'MUNITO_MODELS_URL',
    defaultUrl: 'https://api.munito.ai/inference/v1/models',
    legacyKvKey: 'munito:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  {
    provider: 'kitani',
    envUrlKey: 'KITANI_MODELS_URL',
    defaultUrl: 'https://api.kitani.ai/v1/models',
    legacyKvKey: 'kitani:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  {
    provider: 'waterfall',
    envUrlKey: 'WATERFALL_MODELS_URL',
    defaultUrl: 'https://api.getwaterfall.org/v1/models',
    legacyKvKey: 'waterfall:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  {
    provider: 'llmtr',
    envUrlKey: 'LLMTR_MODELS_URL',
    defaultUrl: 'https://llmtr.com/v1/models',
    legacyKvKey: 'llmtr:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  {
    provider: 'gonka',
    envUrlKey: 'GONKA_MODELS_URL',
    defaultUrl: 'https://proxy.gonkabroker.com/v1/models',
    legacyKvKey: 'gonka:free:live-ids:v1',
    // Exposes reference list prices on /v1/models alongside recurring 1M–1.2M tokens/mo free tier.
    extractIds: extractLiveRuncrateFreeIds,
  },
  {
    provider: 'runcrate',
    envUrlKey: 'RUNCRATE_MODELS_URL',
    defaultUrl: 'https://api.runcrate.ai/v1/models',
    legacyKvKey: 'runcrate:free:live-ids:v1',
    extractIds: extractLiveRuncrateFreeIds,
  },
  {
    provider: 'routeway',
    envUrlKey: 'ROUTEWAY_MODELS_URL',
    defaultUrl: 'https://api.routeway.ai/v1/models',
    legacyKvKey: 'routeway:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  {
    provider: 'opentyphoon',
    envUrlKey: 'OPENTYPHOON_MODELS_URL',
    defaultUrl: 'https://api.opentyphoon.ai/v1/models',
    legacyKvKey: 'opentyphoon:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  {
    provider: 'plugsky',
    envUrlKey: 'PLUGSKY_MODELS_URL',
    defaultUrl: 'https://api.plugsky.com/v1/models',
    legacyKvKey: 'plugsky:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  {
    provider: 'malibu',
    envUrlKey: 'MALIBU_MODELS_URL',
    defaultUrl: 'https://api.malibu.tech/v1/models',
    legacyKvKey: 'malibu:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
  {
    provider: 'synap402',
    envUrlKey: 'SYNAP402_MODELS_URL',
    defaultUrl: 'https://synap402.com/v1/models',
    legacyKvKey: 'synap402:free:live-ids:v1',
    // Exposes reference list prices on /v1/models alongside recurring $0 free tier allowance.
    extractIds: extractLiveRuncrateFreeIds,
  },
  {
    provider: 'moondream',
    envUrlKey: 'MOONDREAM_MODELS_URL',
    defaultUrl: 'https://api.moondream.ai/v1/models',
    legacyKvKey: 'moondream:free:live-ids:v1',
    extractIds: extractLiveOpenAiCompatFreeIds,
  },
] as const;

export type SyncedCatalogProviderId = (typeof SYNCED_CATALOG_PROVIDER_SPECS)[number]['provider'];
