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
] as const;

export const BANNED_PROVIDER_SET: ReadonlySet<string> = new Set<string>(BANNED_PROVIDER_IDS);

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
  if (hasPositiveNonZeroPrice(pricing.request)) return false;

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

  if (record.isFree === false || record.is_free === false) {
    return false;
  }

  const pricing =
    record.pricing && typeof record.pricing === 'object' && !Array.isArray(record.pricing)
      ? record.pricing
      : null;

  if (pricing) {
    if (
      hasPositiveNonZeroPrice(pricing.request) ||
      hasPositiveNonZeroPrice(pricing.prompt) ||
      hasPositiveNonZeroPrice(pricing.completion)
    ) {
      return false;
    }
  }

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
  const record = row as {
    id?: unknown;
    billing_mode?: unknown;
    pricing?: {
      input?: unknown;
      output?: unknown;
      prompt?: unknown;
      completion?: unknown;
      request?: unknown;
      per_image?: unknown;
      per_track?: unknown;
      per_second?: unknown;
    };
  };
  if (typeof record.id !== 'string') return false;
  const id = record.id.trim();
  if (!id || id.toLowerCase().includes('lyria')) return false;

  if (record.billing_mode !== 'free') {
    return false;
  }

  const p = record.pricing;
  if (p && typeof p === 'object' && !Array.isArray(p)) {
    if (
      hasPositiveNonZeroPrice(p.input) ||
      hasPositiveNonZeroPrice(p.output) ||
      hasPositiveNonZeroPrice(p.prompt) ||
      hasPositiveNonZeroPrice(p.completion) ||
      hasPositiveNonZeroPrice(p.request) ||
      hasPositiveNonZeroPrice(p.per_image) ||
      hasPositiveNonZeroPrice(p.per_track) ||
      hasPositiveNonZeroPrice(p.per_second)
    ) {
      return false;
    }
  }

  return true;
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
    if (!id || id.toLowerCase().includes('lyria')) continue;
    if (record.isFree === false || record.is_free === false) continue;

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

    if (!isStrictlyFree) continue;
    if (!hasTextOutputModality(record)) continue;

    ids.push(id);
  }

  return ids;
}
