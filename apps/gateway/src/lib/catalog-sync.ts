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

/** Passive real-time maintenance / gone outage circuit breaker (shared between Gateway & Verifier). */
export const KV_PROVIDER_OUTAGES_KEY = 'provider:outage:v1';
export const PROVIDER_OUTAGE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const PROVIDER_OUTAGE_MEMORY_TTL_MS = 30 * 1000; // 30s isolate memory cache
const PROVIDER_OUTAGE_DEDUP_REMAINING_MS = 2 * 60 * 1000; // Skip redundant KV writes when >2m remains
const PROVIDER_OUTAGE_KV_TTL_SECONDS = Math.max(60, Math.ceil(PROVIDER_OUTAGE_TTL_MS / 1000));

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

export type CatalogSyncSource =
  | 'memory-cache'
  | 'kv-cache'
  | 'live-fetch'
  | 'provider-offline'
  | 'fallback-catalog';

export interface ProviderOutageEntry {
  readonly reason: string;
  readonly detectedAtMs: number;
  readonly expiresAtMs: number;
}

interface ProviderOutagesKvRecord {
  readonly version?: 1;
  readonly updatedAtMs?: number;
  readonly providers?: Readonly<Record<string, Partial<ProviderOutageEntry>>>;
}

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
          readonly reason?: string;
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
  readonly reason?: string;
}

export interface MultiProviderCatalogSyncSummary {
  readonly synced_at: string | null;
  readonly providers: Record<
    SyncedCatalogProviderId,
    {
      readonly source: CatalogSyncSource;
      readonly synced_at: string | null;
      readonly live_count: number;
      readonly offline_reason?: string | null;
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

interface MemoryProviderOutagesEntry {
  readonly fetchedAtMs: number;
  readonly entries: Map<string, ProviderOutageEntry>;
}

let memoryConsolidatedEntry: MemoryConsolidatedEntry | null = null;
let inFlightMultiRefresh: Promise<MultiProviderCatalogSyncResult> | null = null;
let memoryProviderOutagesEntry: MemoryProviderOutagesEntry | null = null;
const memorySingleProviderCaches = new Map<
  SyncedCatalogProviderId,
  LegacyCachedCatalogRecord & { readonly idSet: ReadonlySet<string> }
>();

export function resetCatalogSyncCacheForTests(): void {
  memoryConsolidatedEntry = null;
  inFlightMultiRefresh = null;
  memoryProviderOutagesEntry = null;
  memorySingleProviderCaches.clear();
}

const EXPLICIT_MAINTENANCE_HEADER_VALUES = new Set([
  'switched-off',
  'off',
  'disabled',
  'maintenance',
]);

const EXPLICIT_MAINTENANCE_ERROR_REGEX =
  /maintenance_mode|in maintenance|under maintenance|switched[-_ ]?off|service disabled|permanently shut down|shutting down/i;

/**
 * Detects explicit maintenance / permanent-shutdown responses on upstream `GET /models` endpoints.
 * Intentionally ignores 401/403/404/429/500/502/3xx so auth-gated or rate-limited endpoints
 * never falsely hide working BYOK models.
 */
export function detectExplicitCatalogOutage(response: Response): string | null {
  const coarenaHeader = response.headers.get('x-coarena-model-api')?.trim().toLowerCase();
  if (coarenaHeader && EXPLICIT_MAINTENANCE_HEADER_VALUES.has(coarenaHeader)) {
    return 'maintenance';
  }
  if (response.status === 503) {
    return 'http-503';
  }
  if (response.status === 410) {
    return 'http-410';
  }
  return null;
}

/**
 * Returns true ONLY when an HTTP 200 `/models` JSON payload explicitly declares an empty model list
 * (`[]` or `{ data: [] }`), distinguishing intentional catalog switch-off from schema changes or
 * paid-only filtered lists.
 */
export function isExplicitEmptyModelList(payload: unknown): boolean {
  if (Array.isArray(payload)) {
    return payload.length === 0;
  }
  if (payload && typeof payload === 'object') {
    const data = (payload as { data?: unknown }).data;
    return Array.isArray(data) && data.length === 0;
  }
  return false;
}

/**
 * Detects explicit upstream maintenance or HTTP 410 Gone errors from live inference responses.
 */
export function isExplicitMaintenanceUpstreamError(
  status: number,
  message: string,
  code?: string,
): string | null {
  if (status === 410) {
    return 'gone';
  }
  if (status === 503 || status === 502) {
    if (
      EXPLICIT_MAINTENANCE_ERROR_REGEX.test(message) ||
      (code ? EXPLICIT_MAINTENANCE_ERROR_REGEX.test(code) : false)
    ) {
      return 'maintenance';
    }
  }
  return null;
}

function parseActiveOutagesMap(
  raw: unknown,
  nowMs: number,
): Map<string, ProviderOutageEntry> {
  const active = new Map<string, ProviderOutageEntry>();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return active;
  }
  const root = raw as ProviderOutagesKvRecord;
  const sourceMap =
    root.providers && typeof root.providers === 'object' && !Array.isArray(root.providers)
      ? root.providers
      : (raw as Readonly<Record<string, unknown>>);

  for (const [provider, value] of Object.entries(sourceMap)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const entry = value as Partial<ProviderOutageEntry>;
    if (
      typeof entry.reason === 'string' &&
      entry.reason.trim().length > 0 &&
      typeof entry.detectedAtMs === 'number' &&
      Number.isFinite(entry.detectedAtMs) &&
      typeof entry.expiresAtMs === 'number' &&
      Number.isFinite(entry.expiresAtMs) &&
      entry.expiresAtMs > nowMs
    ) {
      active.set(provider, {
        reason: entry.reason.trim(),
        detectedAtMs: entry.detectedAtMs,
        expiresAtMs: entry.expiresAtMs,
      });
    }
  }
  return active;
}

/**
 * Reads active passive maintenance outages from `provider:outage:v1` with a 30s isolate memory cache,
 * pruning expired entries (`expiresAtMs <= nowMs`). Zero network calls — safe on hot inference paths.
 */
export async function readActiveProviderOutages(
  env: GatewayBindings,
  nowMs = Date.now(),
): Promise<ReadonlyMap<string, ProviderOutageEntry>> {
  if (
    memoryProviderOutagesEntry &&
    nowMs >= memoryProviderOutagesEntry.fetchedAtMs &&
    nowMs - memoryProviderOutagesEntry.fetchedAtMs < PROVIDER_OUTAGE_MEMORY_TTL_MS
  ) {
    let anyExpired = false;
    for (const entry of memoryProviderOutagesEntry.entries.values()) {
      if (entry.expiresAtMs <= nowMs) {
        anyExpired = true;
        break;
      }
    }
    if (!anyExpired) {
      return memoryProviderOutagesEntry.entries;
    }
    const pruned = new Map<string, ProviderOutageEntry>();
    for (const [provider, entry] of memoryProviderOutagesEntry.entries.entries()) {
      if (entry.expiresAtMs > nowMs) {
        pruned.set(provider, entry);
      }
    }
    memoryProviderOutagesEntry = {
      fetchedAtMs: memoryProviderOutagesEntry.fetchedAtMs,
      entries: pruned,
    };
    return pruned;
  }

  if (!env.GATEWAY_KV) {
    if (memoryProviderOutagesEntry) {
      const pruned = new Map<string, ProviderOutageEntry>();
      for (const [provider, entry] of memoryProviderOutagesEntry.entries.entries()) {
        if (entry.expiresAtMs > nowMs) {
          pruned.set(provider, entry);
        }
      }
      memoryProviderOutagesEntry = { fetchedAtMs: nowMs, entries: pruned };
      return pruned;
    }
    return new Map();
  }

  try {
    const raw = await env.GATEWAY_KV.get<ProviderOutagesKvRecord>(KV_PROVIDER_OUTAGES_KEY, 'json');
    const active = parseActiveOutagesMap(raw, nowMs);
    memoryProviderOutagesEntry = { fetchedAtMs: nowMs, entries: active };
    return active;
  } catch {
    return new Map();
  }
}

/**
 * Records a passive real-time maintenance / gone outage for `provider` in `provider:outage:v1`
 * (10-minute TTL), deduplicating writes when an active entry still has >2 minutes remaining.
 */
export async function recordProviderMaintenanceOutage(
  env: GatewayBindings,
  provider: string,
  reason: string,
  nowMs = Date.now(),
): Promise<void> {
  const trimmedProvider = provider.trim();
  if (!trimmedProvider) return;

  const existingMem = memoryProviderOutagesEntry?.entries.get(trimmedProvider);
  if (existingMem && existingMem.expiresAtMs - nowMs > PROVIDER_OUTAGE_DEDUP_REMAINING_MS) {
    return;
  }

  let merged = new Map<string, ProviderOutageEntry>();
  if (env.GATEWAY_KV) {
    try {
      const raw = await env.GATEWAY_KV.get<ProviderOutagesKvRecord>(
        KV_PROVIDER_OUTAGES_KEY,
        'json',
      );
      merged = parseActiveOutagesMap(raw, nowMs);
      const existingKv = merged.get(trimmedProvider);
      if (existingKv && existingKv.expiresAtMs - nowMs > PROVIDER_OUTAGE_DEDUP_REMAINING_MS) {
        memoryProviderOutagesEntry = { fetchedAtMs: nowMs, entries: merged };
        return;
      }
    } catch {
      // Proceed with local isolate state if KV read fails
    }
  } else if (memoryProviderOutagesEntry) {
    for (const [p, entry] of memoryProviderOutagesEntry.entries.entries()) {
      if (entry.expiresAtMs > nowMs) {
        merged.set(p, entry);
      }
    }
  }

  merged.set(trimmedProvider, {
    reason: reason.trim() || 'maintenance',
    detectedAtMs: nowMs,
    expiresAtMs: nowMs + PROVIDER_OUTAGE_TTL_MS,
  });

  memoryProviderOutagesEntry = { fetchedAtMs: nowMs, entries: merged };

  if (env.GATEWAY_KV) {
    const payload: ProviderOutagesKvRecord = {
      version: 1,
      updatedAtMs: nowMs,
      providers: Object.fromEntries(merged.entries()),
    };
    await env.GATEWAY_KV
      .put(KV_PROVIDER_OUTAGES_KEY, JSON.stringify(payload), {
        expirationTtl: PROVIDER_OUTAGE_KV_TTL_SECONDS,
      })
      .catch(() => {
        // Non-fatal KV write error
      });
  }
}

async function clearRecoveredProviderOutages(
  env: GatewayBindings,
  recoveredProviders: readonly string[],
  nowMs: number,
): Promise<void> {
  if (recoveredProviders.length === 0) return;
  const recoveredSet = new Set(recoveredProviders);

  let hasFreshEmptyOrDisjointMemCache = false;
  if (memoryProviderOutagesEntry) {
    let memChanged = false;
    const nextMem = new Map<string, ProviderOutageEntry>();
    for (const [provider, entry] of memoryProviderOutagesEntry.entries.entries()) {
      if (recoveredSet.has(provider) || entry.expiresAtMs <= nowMs) {
        memChanged = true;
        continue;
      }
      nextMem.set(provider, entry);
    }
    if (memChanged) {
      memoryProviderOutagesEntry = { fetchedAtMs: nowMs, entries: nextMem };
    } else if (nowMs - memoryProviderOutagesEntry.fetchedAtMs < PROVIDER_OUTAGE_MEMORY_TTL_MS) {
      hasFreshEmptyOrDisjointMemCache = true;
    }
  }

  if (!env.GATEWAY_KV || hasFreshEmptyOrDisjointMemCache) return;

  try {
    const raw = await env.GATEWAY_KV.get<ProviderOutagesKvRecord>(KV_PROVIDER_OUTAGES_KEY, 'json');
    if (!raw || typeof raw !== 'object') {
      return;
    }
    const rawProviders =
      raw.providers && typeof raw.providers === 'object' && !Array.isArray(raw.providers)
        ? raw.providers
        : (raw as Readonly<Record<string, unknown>>);
    let touchedRecovered = false;
    for (const p of recoveredSet) {
      if (Object.prototype.hasOwnProperty.call(rawProviders, p)) {
        touchedRecovered = true;
      }
    }
    const current = parseActiveOutagesMap(raw, nowMs);
    for (const p of recoveredSet) {
      if (current.delete(p)) {
        touchedRecovered = true;
      }
    }
    if (!touchedRecovered) {
      return;
    }
    memoryProviderOutagesEntry = { fetchedAtMs: nowMs, entries: current };
    if (current.size === 0) {
      await env.GATEWAY_KV.delete(KV_PROVIDER_OUTAGES_KEY).catch(() => {});
    } else {
      await env.GATEWAY_KV
        .put(
          KV_PROVIDER_OUTAGES_KEY,
          JSON.stringify({
            version: 1,
            updatedAtMs: nowMs,
            providers: Object.fromEntries(current.entries()),
          }),
          { expirationTtl: PROVIDER_OUTAGE_KV_TTL_SECONDS },
        )
        .catch(() => {});
    }
  } catch {
    // Non-fatal KV recovery cleanup
  }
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
        : raw.source === 'provider-offline'
          ? 'provider-offline'
          : (sourceOverride ?? raw.source ?? 'fallback-catalog');
    const syncedAt = raw?.syncedAt ?? null;
    if (syncedAt) {
      syncedTimestamps.push(syncedAt);
    }
    const reason = raw?.reason;
    const entry: ProviderCatalogSyncResult = {
      provider,
      ids: preBuiltSets[provider],
      source,
      syncedAt,
      ...(reason ? { reason } : {}),
    };
    providers[provider] = entry;
    summaryProviders[provider] = {
      source: entry.source,
      synced_at: entry.syncedAt,
      live_count: entry.ids.size,
      ...(entry.source === 'provider-offline' ? { offline_reason: reason ?? 'offline' } : {}),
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
  readonly reason?: string;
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
      redirect: 'manual',
      signal: AbortSignal.timeout(CATALOG_SYNC_TIMEOUT_MS),
    });

    const outageReason = detectExplicitCatalogOutage(response);
    if (outageReason) {
      await response.body?.cancel().catch(() => {});
      return {
        ids: [],
        source: 'provider-offline',
        syncedAt: new Date(nowMs).toISOString(),
        reason: outageReason,
      };
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return { ids: [], source: 'fallback-catalog', syncedAt: null };
    }

    const json = (await response.json()) as unknown;
    const ids = spec.extractIds(json);
    if (ids.length === 0) {
      if (isExplicitEmptyModelList(json)) {
        return {
          ids: [],
          source: 'provider-offline',
          syncedAt: new Date(nowMs).toISOString(),
          reason: 'empty-catalog',
        };
      }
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
        readonly reason?: string;
      }
    >;
    let anyLive = false;
    let openrouterIds: string[] = [];
    const recoveredProviders: SyncedCatalogProviderId[] = [];

    for (const { provider, raw } of fetchedEntries) {
      if (raw.source === 'live-fetch' || raw.source === 'provider-offline') {
        anyLive = true;
      }
      if (raw.source === 'live-fetch' && raw.ids.length > 0) {
        recoveredProviders.push(provider);
      }
      if (provider === 'openrouter') {
        openrouterIds = raw.ids;
      }
      providerCacheMap[provider] = {
        ids: raw.ids,
        source: raw.source,
        syncedAt: raw.syncedAt,
        ...(raw.reason ? { reason: raw.reason } : {}),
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

    // Instant self-healing: clear any active maintenance outage for providers now returning live IDs
    if (recoveredProviders.length > 0) {
      const healWrite = clearRecoveredProviderOutages(options.env, recoveredProviders, nowMs);
      if (!awaitKvWrite && options.onBackgroundWrite) {
        options.onBackgroundWrite(healWrite);
      } else {
        await healWrite;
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
    ...(live.reason ? { reason: live.reason } : {}),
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
 * Returns true if `provider` is explicitly marked offline in `catalogSync` (`'provider-offline'`)
 * or currently carries an unexpired maintenance/gone outage entry in `outages`.
 */
export function isProviderOfflineInCatalogOrOutages(
  provider: string,
  sync: MultiProviderCatalogSyncResult | null,
  outages?: ReadonlyMap<string, ProviderOutageEntry> | null,
  nowMs = Date.now(),
): boolean {
  const outage = outages?.get(provider);
  if (outage && outage.expiresAtMs > nowMs) {
    return true;
  }
  if (sync && isSyncedProvider(provider)) {
    return sync.providers[provider].source === 'provider-offline';
  }
  return false;
}

/**
 * Evaluates whether a route is live-available according to the multi-provider catalog sync
 * and optional active passive maintenance outages.
 */
export function isRouteLiveAvailable(
  route: UpstreamRoute,
  sync: MultiProviderCatalogSyncResult,
  outages?: ReadonlyMap<string, ProviderOutageEntry> | null,
  nowMs = Date.now(),
): boolean {
  const outage = outages?.get(route.provider);
  if (outage && outage.expiresAtMs > nowMs) {
    return false;
  }
  if (!isSyncedProvider(route.provider)) {
    return true;
  }
  const providerSync = sync.providers[route.provider];
  if (providerSync.source === 'provider-offline') {
    return false;
  }
  if (providerSync.source === 'fallback-catalog') {
    return true;
  }
  return providerSync.ids.has(route.upstreamModelId);
}

/**
 * Evaluates whether a canonical model is currently live-available across its routes,
 * factoring in both live catalog sync (`'provider-offline'` counts as checked with 0 live IDs)
 * and optional active passive maintenance outages.
 */
export function isModelLiveAvailable(
  model: WiresealModel,
  sync: MultiProviderCatalogSyncResult,
  outages?: ReadonlyMap<string, ProviderOutageEntry> | null,
  nowMs = Date.now(),
): boolean {
  const eligibleRoutes =
    outages && outages.size > 0
      ? model.routes.filter((route) => {
          const outage = outages.get(route.provider);
          return !(outage && outage.expiresAtMs > nowMs);
        })
      : model.routes;

  if (eligibleRoutes.length === 0) {
    return false;
  }

  let anyLiveSyncedProviderChecked = false;

  for (const route of eligibleRoutes) {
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
    if (providerSync.source === 'provider-offline') {
      continue;
    }
    if (providerSync.ids.has(route.upstreamModelId)) {
      return true;
    }
  }

  return !anyLiveSyncedProviderChecked;
}
