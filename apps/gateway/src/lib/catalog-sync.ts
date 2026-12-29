// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  fetchBoundedText,
  hasCatalogModelRows,
  isBlockRunFreeRow,
  extractLiveBlockRunFreeIds,
  extractLiveKiloGatewayFreeIds,
  extractLiveModelScopeIds,
  extractLiveNvidiaNimIds,
  extractLiveOpenAiCompatFreeIds,
  extractLiveOpenRouterFreeIds,
  extractLiveRequestyFreeIds,
  extractLiveRuncrateFreeIds,
  ModelHealthSnapshotV1Schema,
  PROVIDER_LIST,
  QuantizationSummarySchema,
  type ModelHealthSnapshotV1,
  type QuantizationSummary,
  type UpstreamRoute,
  type WiresealModel,
} from '@wireseal/shared';
import type { GatewayBindings, KVNamespaceLike } from '../env.js';

export {
  extractLiveBlockRunFreeIds,
  extractLiveKiloGatewayFreeIds,
  extractLiveModelScopeIds,
  extractLiveNvidiaNimIds,
  extractLiveOpenAiCompatFreeIds,
  extractLiveOpenRouterFreeIds,
  extractLiveRequestyFreeIds,
  extractLiveRuncrateFreeIds,
};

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

/** Continuous E2E + passive route health snapshot published by Verifier cron. */
export const KV_MODELS_HEALTH_KEY = 'models:health:v1';
export const MODEL_HEALTH_ISOLATE_TTL_MS = 30_000; // 30s isolate memory cache

/** Passive real-time maintenance / gone outage circuit breaker (shared between Gateway & Verifier). */
export const KV_PROVIDER_OUTAGES_KEY = 'provider:outage:v1';
const PROVIDER_OUTAGE_PREFIX = `${KV_PROVIDER_OUTAGES_KEY}:`;
/** Administratively paused providers isolated from automatic Gateway outage recovery. */
export const KV_PROVIDER_MANUAL_PAUSES_KEY = 'provider:manual-pause:v1';
export const PROVIDER_OUTAGE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const PROVIDER_OUTAGE_MEMORY_TTL_MS = 30 * 1000; // 30s isolate memory cache
export const PROVIDER_MANUAL_PAUSE_MEMORY_TTL_MS = 15 * 1000; // 15s isolate memory cache
const PROVIDER_OUTAGE_DEDUP_REMAINING_MS = 8 * 60 * 1000; // Skip redundant KV writes when >8m remains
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
const CATALOG_REFRESH_FAILURE_BACKOFF_MS = 60_000;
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
  readonly recordedAtMs: number;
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

interface CachedProviderCatalog {
  readonly ids: readonly string[];
  readonly source: CatalogSyncSource;
  readonly syncedAt: string | null;
  readonly reason?: string;
}

export interface ConsolidatedCatalogCacheV2 {
  readonly version: 2;
  readonly syncedAt: string | null;
  readonly fetchedAtMs: number;
  readonly providers: Readonly<Partial<Record<SyncedCatalogProviderId, CachedProviderCatalog>>>;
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
  readonly expiresAtMs: number;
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
let refreshObservedAtMs: number | null = null;
let nextRetryAllowedAtMs = 0;
let memoryProviderOutagesEntry: MemoryProviderOutagesEntry | null = null;
let outageMutations = Promise.resolve();
let pendingOutages: {
  readonly kv: KVNamespaceLike | undefined;
  readonly reports: Map<string, ProviderOutageEntry>;
  readonly done: Promise<void>;
} | null = null;
let memoryManualPausesEntry: MemoryProviderOutagesEntry | null = null;
let memoryModelHealthEntry: { readonly fetchedAtMs: number; readonly snapshot: ModelHealthSnapshotV1 } | null = null;
const memorySingleProviderCaches = new Map<
  SyncedCatalogProviderId,
  LegacyCachedCatalogRecord & { readonly idSet: ReadonlySet<string>; readonly offlineReason?: string }
>();

export function resetCatalogSyncCacheForTests(): void {
  memoryConsolidatedEntry = null;
  inFlightMultiRefresh = null;
  refreshObservedAtMs = null;
  nextRetryAllowedAtMs = 0;
  memoryProviderOutagesEntry = null;
  outageMutations = Promise.resolve();
  pendingOutages = null;
  memoryManualPausesEntry = null;
  memoryModelHealthEntry = null;
  memorySingleProviderCaches.clear();
}

/**
 * Reads continuous E2E + passive health snapshot (`models:health:v1`) from `GATEWAY_KV`
 * with a 30s per-isolate cache. Never throws and performs zero writes.
 */
export async function readModelHealthSnapshot(
  env: GatewayBindings,
  nowMs = Date.now(),
): Promise<ModelHealthSnapshotV1 | null> {
  if (
    memoryModelHealthEntry &&
    nowMs >= memoryModelHealthEntry.fetchedAtMs &&
    nowMs - memoryModelHealthEntry.fetchedAtMs < MODEL_HEALTH_ISOLATE_TTL_MS
  ) {
    return memoryModelHealthEntry.snapshot;
  }

  if (!env.GATEWAY_KV) {
    return null;
  }

  try {
    const raw = await env.GATEWAY_KV.get<unknown>(KV_MODELS_HEALTH_KEY, 'json');
    if (!raw) return null;
    const parsed = ModelHealthSnapshotV1Schema.safeParse(raw);
    if (!parsed.success) return null;
    memoryModelHealthEntry = {
      fetchedAtMs: nowMs,
      snapshot: parsed.data,
    };
    return parsed.data;
  } catch {
    return null;
  }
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

/**
 * Strictly parses a `version: 1` provider outage/pause KV payload JSON string.
 * Requires `version === 1`, plain object `providers`, non-empty `reason`, finite
 * `detectedAtMs`, and finite `expiresAtMs > nowMs` — never synthesizes missing fields.
 */
export function parseProviderOutageMap(
  raw: string | null,
  nowMs: number,
): Map<string, ProviderOutageEntry> {
  if (!raw || typeof raw !== 'string') {
    return new Map();
  }
  try {
    return parseStrictOutagesObject(JSON.parse(raw) as unknown, nowMs);
  } catch {
    return new Map();
  }
}

function parseStrictOutagesObject(
  raw: unknown,
  nowMs: number,
): Map<string, ProviderOutageEntry> {
  const active = new Map<string, ProviderOutageEntry>();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return active;
  }
  const root = raw as Partial<ProviderOutagesKvRecord>;
  if (root.version !== 1 || !root.providers || typeof root.providers !== 'object' || Array.isArray(root.providers)) {
    return active;
  }

  for (const [provider, value] of Object.entries(root.providers)) {
    if (!provider || !value || typeof value !== 'object' || Array.isArray(value)) continue;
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
        recordedAtMs: typeof entry.recordedAtMs === 'number' && Number.isFinite(entry.recordedAtMs)
          ? Math.max(entry.detectedAtMs, entry.recordedAtMs)
          : entry.detectedAtMs,
        expiresAtMs: entry.expiresAtMs,
      });
    }
  }
  return active;
}

function pruneExpiredOutageEntries(
  entries: ReadonlyMap<string, ProviderOutageEntry>,
  nowMs: number,
): { readonly entries: Map<string, ProviderOutageEntry>; readonly anyExpired: boolean } {
  let anyExpired = false;
  for (const entry of entries.values()) {
    if (entry.expiresAtMs <= nowMs) {
      anyExpired = true;
      break;
    }
  }
  if (!anyExpired) {
    return { entries: entries instanceof Map ? entries : new Map(entries), anyExpired: false };
  }
  const pruned = new Map<string, ProviderOutageEntry>();
  for (const [provider, entry] of entries.entries()) {
    if (entry.expiresAtMs > nowMs) {
      pruned.set(provider, entry);
    }
  }
  return { entries: pruned, anyExpired: true };
}

function computeOutagesKvTtlSeconds(
  entries: ReadonlyMap<string, ProviderOutageEntry>,
  nowMs: number,
): number {
  let maxRemainingMs = PROVIDER_OUTAGE_TTL_MS;
  for (const entry of entries.values()) {
    const remaining = entry.expiresAtMs - nowMs;
    if (Number.isFinite(remaining) && remaining > maxRemainingMs) {
      maxRemainingMs = remaining;
    }
  }
  return Math.max(PROVIDER_OUTAGE_KV_TTL_SECONDS, Math.ceil(maxRemainingMs / 1000));
}

async function readSingleOutageBucket(
  env: GatewayBindings,
  kvKey: string,
  ttlMs: number,
  currentMem: MemoryProviderOutagesEntry | null,
  setMem: (next: MemoryProviderOutagesEntry) => void,
  nowMs: number,
): Promise<Map<string, ProviderOutageEntry>> {
  if (currentMem && nowMs >= currentMem.fetchedAtMs && nowMs - currentMem.fetchedAtMs < ttlMs) {
    const { entries, anyExpired } = pruneExpiredOutageEntries(currentMem.entries, nowMs);
    if (anyExpired) {
      setMem({ fetchedAtMs: currentMem.fetchedAtMs, entries });
    }
    return entries;
  }

  if (!env.GATEWAY_KV) {
    if (currentMem) {
      const { entries } = pruneExpiredOutageEntries(currentMem.entries, nowMs);
      setMem({ fetchedAtMs: nowMs, entries });
      return entries;
    }
    return new Map();
  }

  try {
    const raw = await env.GATEWAY_KV.get(kvKey, 'text');
    const active = parseProviderOutageMap(raw, nowMs);
    if (kvKey === KV_PROVIDER_OUTAGES_KEY) {
      const merged = new Map(active);
      try {
        await mergeProviderOutages(env.GATEWAY_KV, merged, nowMs);
      } catch {
        // A partial scan cannot safely repair the web snapshot.
        return currentMem ? pruneExpiredOutageEntries(currentMem.entries, nowMs).entries : active;
      }
      const needsRepair = active.size !== merged.size ||
        [...merged].some(([provider, entry]) => active.get(provider) !== entry);
      if (needsRepair) {
        // Independent records can become visible after a concurrent aggregate put.
        await serializeOutageMutation(async () => {
          if (memoryProviderOutagesEntry === currentMem) {
            await publishAutomaticOutages(env, merged, nowMs);
          }
        });
      }
      // A concurrent mutation may have published a newer snapshot during KV I/O.
      if (memoryProviderOutagesEntry && memoryProviderOutagesEntry !== currentMem) {
        return pruneExpiredOutageEntries(memoryProviderOutagesEntry.entries, nowMs).entries;
      }
    }
    setMem({ fetchedAtMs: nowMs, entries: active });
    return active;
  } catch {
    // Fail soft to previously validated isolate entries on transient KV hiccup.
    if (currentMem) {
      return pruneExpiredOutageEntries(currentMem.entries, nowMs).entries;
    }
    return new Map();
  }
}

/**
 * Reads and merges active automatic outages (`provider:outage:v1`, 30s RAM cache) and
 * administrative manual pauses (`provider:manual-pause:v1`, 15s RAM cache), keeping the
 * later `expiresAtMs` when a provider exists in both.
 */
export async function readActiveProviderOutages(
  env: GatewayBindings,
  nowMs = Date.now(),
): Promise<ReadonlyMap<string, ProviderOutageEntry>> {
  const [autoOutages, manualPauses] = await Promise.all([
    readSingleOutageBucket(
      env,
      KV_PROVIDER_OUTAGES_KEY,
      PROVIDER_OUTAGE_MEMORY_TTL_MS,
      memoryProviderOutagesEntry,
      (next) => {
        memoryProviderOutagesEntry = next;
      },
      nowMs,
    ),
    readSingleOutageBucket(
      env,
      KV_PROVIDER_MANUAL_PAUSES_KEY,
      PROVIDER_MANUAL_PAUSE_MEMORY_TTL_MS,
      memoryManualPausesEntry,
      (next) => {
        memoryManualPausesEntry = next;
      },
      nowMs,
    ),
  ]);

  if (manualPauses.size === 0) return autoOutages;
  if (autoOutages.size === 0) return manualPauses;

  const merged = new Map<string, ProviderOutageEntry>(autoOutages);
  for (const [provider, manualEntry] of manualPauses.entries()) {
    const existingAuto = merged.get(provider);
    if (!existingAuto || manualEntry.expiresAtMs >= existingAuto.expiresAtMs) {
      merged.set(provider, manualEntry);
    }
  }
  return merged;
}

// Workers KV can enumerate the short-lived records by prefix. Simpler KV
// adapters only expose get/put/delete, so use the catalog's provider IDs there.
async function mergeProviderOutages(
  kv: KVNamespaceLike & Partial<Pick<KVNamespace, 'list'>>,
  entries: Map<string, ProviderOutageEntry>,
  nowMs: number,
): Promise<void> {
  const keys: string[] = [];
  if (kv.list) {
    let cursor: string | undefined;
    do {
      const page = await kv.list({ prefix: PROVIDER_OUTAGE_PREFIX, cursor });
      for (const key of page.keys) keys.push(key.name);
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
  } else {
    for (const { id } of PROVIDER_LIST) keys.push(PROVIDER_OUTAGE_PREFIX + id);
  }

  await Promise.all(keys.map(async (key) => {
    const provider = key.slice(PROVIDER_OUTAGE_PREFIX.length);
    const raw = await kv.get(key, 'text');
    const entry = parseProviderOutageMap(raw, nowMs).get(provider);
    if (entry && entry.recordedAtMs > (entries.get(provider)?.recordedAtMs ?? -Infinity)) {
      entries.set(provider, entry);
    }
  }));

  await Promise.all([...entries].map(async ([provider, entry]) => {
    const recovered = await kv.get(recoveryKey(provider, entry), 'text');
    if (recovered && Number(recovered) >= entry.recordedAtMs) entries.delete(provider);
  }));
}

// A KV delete following a stale read could erase another isolate's newer
// outage. Mark only the observed version as recovered and let its TTL expire.
function recoveryKey(provider: string, entry: ProviderOutageEntry): string {
  return `provider:recovered:v1:${provider}:${entry.recordedAtMs}`;
}

function serializeOutageMutation(mutate: () => Promise<void>): Promise<void> {
  outageMutations = outageMutations.then(mutate).catch(() => {
    // A failed read must never overwrite the existing aggregate or block later updates.
  });
  return outageMutations;
}

async function currentAutomaticOutages(
  env: GatewayBindings,
  nowMs: number,
): Promise<Map<string, ProviderOutageEntry>> {
  const kv = env.GATEWAY_KV;
  const entries = kv
    ? parseProviderOutageMap(await kv.get(KV_PROVIDER_OUTAGES_KEY, 'text'), nowMs)
    : new Map<string, ProviderOutageEntry>();
  // KV may not yet reflect the previous mutation in this isolate.
  for (const [provider, entry] of memoryProviderOutagesEntry?.entries ?? []) {
    if (entry.expiresAtMs > nowMs && entry.recordedAtMs > (entries.get(provider)?.recordedAtMs ?? -Infinity)) {
      entries.set(provider, entry);
    }
  }
  if (kv) await mergeProviderOutages(kv, entries, nowMs);
  return entries;
}

async function publishAutomaticOutages(
  env: GatewayBindings,
  entries: Map<string, ProviderOutageEntry>,
  nowMs: number,
): Promise<void> {
  memoryProviderOutagesEntry = { fetchedAtMs: nowMs, entries };
  const kv = env.GATEWAY_KV;
  if (!kv) return;
  if (!entries.size) return kv.delete(KV_PROVIDER_OUTAGES_KEY);
  // Preserve the v1 aggregate for the web and verifier readers.
  const snapshot: ProviderOutagesKvRecord = {
    version: 1,
    updatedAtMs: nowMs,
    providers: Object.fromEntries(entries),
  };
  await kv.put(KV_PROVIDER_OUTAGES_KEY, JSON.stringify(snapshot), {
    expirationTtl: computeOutagesKvTtlSeconds(entries, nowMs),
  });
}

function alreadyRecorded(entry: ProviderOutageEntry | undefined, nowMs: number): boolean {
  if (!entry) return false;
  if (entry.recordedAtMs >= nowMs) return true;
  // A repeat observation during a refresh also needs a fresh recovery fence.
  return entry.expiresAtMs - nowMs > PROVIDER_OUTAGE_DEDUP_REMAINING_MS &&
    (refreshObservedAtMs === null || entry.recordedAtMs > refreshObservedAtMs);
}

async function writeOutageBatch(
  env: GatewayBindings,
  reports: ReadonlyMap<string, ProviderOutageEntry>,
): Promise<void> {
  const nowMs = Math.max(...Array.from(reports.values(), (entry) => entry.recordedAtMs));
  if ([...reports].every(([provider, report]) =>
    alreadyRecorded(memoryProviderOutagesEntry?.entries.get(provider), report.recordedAtMs)
  )) return;
  const entries = await currentAutomaticOutages(env, nowMs);
  const writes: Promise<void>[] = [];
  for (const [provider, entry] of reports) {
    if (alreadyRecorded(entries.get(provider), entry.recordedAtMs)) continue;
    entries.set(provider, entry);
    if (env.GATEWAY_KV) {
      writes.push(env.GATEWAY_KV.put(
        PROVIDER_OUTAGE_PREFIX + provider,
        JSON.stringify({ version: 1, providers: { [provider]: entry } }),
        { expirationTtl: PROVIDER_OUTAGE_KV_TTL_SECONDS },
      ));
    }
  }
  if (env.GATEWAY_KV && writes.length === 0) {
    memoryProviderOutagesEntry = { fetchedAtMs: nowMs, entries };
    return;
  }
  await Promise.allSettled(writes);
  // Include independent writes from other isolates visible by publication time.
  if (env.GATEWAY_KV) await mergeProviderOutages(env.GATEWAY_KV, entries, nowMs);
  await publishAutomaticOutages(env, entries, nowMs);
}

export async function recordProviderMaintenanceOutage(
  env: GatewayBindings,
  provider: string,
  reason: string,
  nowMs = Date.now(),
): Promise<void> {
  provider = provider.trim();
  if (!provider) return;

  // Publish concurrent reports in one aggregate put, avoiding same-key throttling.
  if (!pendingOutages || pendingOutages.kv !== env.GATEWAY_KV) {
    const reports = new Map<string, ProviderOutageEntry>();
    const done = serializeOutageMutation(async () => {
      if (pendingOutages?.reports === reports) pendingOutages = null;
      await writeOutageBatch(env, reports);
    });
    pendingOutages = { kv: env.GATEWAY_KV, reports, done };
  }
  const { reports, done } = pendingOutages;
  if ((reports.get(provider)?.recordedAtMs ?? -Infinity) < nowMs) {
    reports.set(provider, {
      reason: reason.trim() || 'maintenance',
      detectedAtMs: nowMs,
      recordedAtMs: nowMs,
      expiresAtMs: nowMs + PROVIDER_OUTAGE_TTL_MS,
    });
  }
  return done;
}

async function clearRecoveredProviderOutages(
  env: GatewayBindings,
  recoveredProviders: readonly string[],
  observedAtMs: number,
): Promise<void> {
  return serializeOutageMutation(async () => {
    const entries = await currentAutomaticOutages(env, observedAtMs);
    let changed = false;
    for (const provider of recoveredProviders) {
      const entry = entries.get(provider);
      if (!entry || entry.recordedAtMs > observedAtMs) continue;
      await env.GATEWAY_KV?.put(recoveryKey(provider, entry), String(observedAtMs), {
        expirationTtl: Math.max(60, Math.ceil((entry.expiresAtMs - observedAtMs) / 1000)),
      });
      entries.delete(provider);
      changed = true;
    }
    if (changed) await publishAutomaticOutages(env, entries, observedAtMs);
  });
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
    // Exposes reference list prices on /v1/models alongside Harvard SEAS recurring $0 daily quota.
    extractIds: extractLiveRuncrateFreeIds,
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
    extractIds: extractLiveBlockRunFreeIds,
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
    // Exposes reference list prices on /v1/models alongside recurring 1M–1.2M tokens/mo free tier.
    extractIds: extractLiveRuncrateFreeIds,
  },
  runcrate: {
    provider: 'runcrate',
    legacyKvKey: KV_RUNCRATE_SYNC_KEY,
    resolveEndpoint: (env) => env.RUNCRATE_MODELS_URL?.trim() || RUNCRATE_MODELS_API_URL,
    extractIds: extractLiveRuncrateFreeIds,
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
    // Exposes reference list prices on /v1/models alongside recurring $0 free tier allowance.
    extractIds: extractLiveRuncrateFreeIds,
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

function catalogAgeWithin(fetchedAtMs: number, nowMs: number, ttlMs: number): boolean {
  const age = nowMs - fetchedAtMs;
  // Tolerate small differences across isolates, but never pin a future-dated cache.
  return age >= -60_000 && age < ttlMs;
}

function isIdList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(id => typeof id === 'string' && id.trim().length > 0);
}

function buildMemoryConsolidatedEntry(
  input: ConsolidatedCatalogCacheV2,
  nowMs = input.fetchedAtMs,
): MemoryConsolidatedEntry {
  const preBuiltSets = {} as Record<SyncedCatalogProviderId, ReadonlySet<string>>;
  const providers: Partial<Record<SyncedCatalogProviderId, CachedProviderCatalog>> = {};
  let expiresAtMs = input.fetchedAtMs + CATALOG_SYNC_MAX_STALE_MS;
  for (const provider of SYNCED_CATALOG_PROVIDERS) {
    const row = input.providers[provider];
    const ids = row?.source === 'provider-offline' ? [] : row?.ids;
    // Keep an explicit empty/paid-only inventory distinct from an unreadable provider record.
    if (row && isIdList(ids) && ['provider-offline', 'live-fetch', 'kv-cache', 'memory-cache'].includes(row.source)) {
      const observedAt = row.syncedAt == null ? input.fetchedAtMs :
        typeof row.syncedAt === 'string' ? Date.parse(row.syncedAt) : NaN;
      if (catalogAgeWithin(observedAt, nowMs, CATALOG_SYNC_MAX_STALE_MS)) {
        expiresAtMs = Math.min(expiresAtMs, observedAt + CATALOG_SYNC_MAX_STALE_MS);
        providers[provider] = {
          ids, source: row.source, syncedAt: row.syncedAt ?? new Date(observedAt).toISOString(),
          ...(typeof row.reason === 'string' ? { reason: row.reason } : {}),
        };
      }
    }
    preBuiltSets[provider] = new Set(providers[provider]?.ids ?? []);
  }

  const quantization: Record<string, QuantizationSummary> = Object.create(null);
  if (input.quantization && typeof input.quantization === 'object' && !Array.isArray(input.quantization)) {
    for (const [id, value] of Object.entries(input.quantization)) {
      const parsed = QuantizationSummarySchema.safeParse(value);
      if (parsed.success) quantization[id] = parsed.data;
    }
  }
  const cache: ConsolidatedCatalogCacheV2 = {
    version: 2, fetchedAtMs: input.fetchedAtMs, providers, quantization,
    syncedAt: typeof input.syncedAt === 'string' && Number.isFinite(Date.parse(input.syncedAt)) ? input.syncedAt : null,
  };
  return {
    raw: cache, expiresAtMs,
    memoryResult: buildMultiProviderResultFromSets(cache, preBuiltSets, 'memory-cache'),
    kvResult: buildMultiProviderResultFromSets(cache, preBuiltSets, 'kv-cache'),
    liveResult: buildMultiProviderResultFromSets(cache, preBuiltSets),
  };
}

function currentCatalog(nowMs: number): MemoryConsolidatedEntry | null {
  const entry = memoryConsolidatedEntry;
  if (!entry || !catalogAgeWithin(entry.raw.fetchedAtMs, nowMs, CATALOG_SYNC_MAX_STALE_MS)) return null;
  if (nowMs < entry.expiresAtMs) return entry;
  // Partial refreshes can carry older provider observations. Rebuild only at their expiry.
  memoryConsolidatedEntry = buildMemoryConsolidatedEntry(entry.raw, nowMs);
  return memoryConsolidatedEntry;
}

function adoptCatalog(cache: ConsolidatedCatalogCacheV2, nowMs: number): MemoryConsolidatedEntry {
  if (memoryConsolidatedEntry && memoryConsolidatedEntry.raw.fetchedAtMs > cache.fetchedAtMs) {
    return memoryConsolidatedEntry;
  }
  memoryConsolidatedEntry = buildMemoryConsolidatedEntry(cache, nowMs);
  return memoryConsolidatedEntry;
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
    catalogAgeWithin(obj.fetchedAtMs, nowMs, CATALOG_SYNC_MAX_STALE_MS) &&
    Boolean(obj.providers) &&
    typeof obj.providers === 'object' && !Array.isArray(obj.providers)
  );
}

function isFreshConsolidatedCache(cache: ConsolidatedCatalogCacheV2, nowMs: number): boolean {
  return catalogAgeWithin(cache.fetchedAtMs, nowMs, CATALOG_SYNC_TTL_MS);
}

/**
 * Read-only lookup of the consolidated `catalog:live:v2` cache from memory or KV.
 * Revalidate stale RAM against shared KV without fetching from providers.
 */
export async function readCachedCatalogSyncV2(
  env: GatewayBindings,
  nowMs = Date.now(),
): Promise<MultiProviderCatalogSyncResult | null> {
  const memory = currentCatalog(nowMs);
  if (memory && isFreshConsolidatedCache(memory.raw, nowMs)) return memory.memoryResult;
  try {
    const cached = await env.GATEWAY_KV?.get<ConsolidatedCatalogCacheV2>(KV_CATALOG_LIVE_KEY, 'json');
    if (
      isUsableConsolidatedCache(cached, nowMs) &&
      (!memoryConsolidatedEntry || cached.fetchedAtMs > memoryConsolidatedEntry.raw.fetchedAtMs)
    ) {
      return adoptCatalog(cached, nowMs).kvResult;
    }
  } catch {
    // Non-fatal KV error
  }
  return currentCatalog(nowMs)?.memoryResult ?? null;
}

async function fetchSingleProviderLive(
  provider: SyncedCatalogProviderId,
  options: FetchLiveCatalogOptions,
  nowMs: number,
): Promise<{
  readonly ids: string[];
  readonly unavailableFreeIds?: ReadonlySet<string>;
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
    const { response, rawResponseBody } = await fetchBoundedText(
      options.fetchImpl, endpoint, { method: 'GET', headers: reqHeaders },
      {
        timeoutMs: CATALOG_SYNC_TIMEOUT_MS,
        maxBytes: 4 * 1024 * 1024,
        skipBody: res => detectExplicitCatalogOutage(res) !== null,
      },
    );
    if (response.status >= 300 && response.status < 400) {
      return { ids: [], source: 'fallback-catalog', syncedAt: null };
    }
    const outageReason = detectExplicitCatalogOutage(response);
    if (outageReason) {
      return {
        ids: [],
        source: 'provider-offline',
        syncedAt: new Date(nowMs).toISOString(),
        reason: outageReason,
      };
    }

    if (!response.ok) {
      return { ids: [], source: 'fallback-catalog', syncedAt: null };
    }

    const json: unknown = JSON.parse(rawResponseBody);
    const ids = spec.extractIds(json);
    if (ids.length === 0 && !hasCatalogModelRows(json)) {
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

    const rows = (json as { data?: unknown } | null)?.data;
    const unavailableFreeIds = provider === 'blockrun' && !ids.length && Array.isArray(rows)
      ? new Set<string>(rows.filter(row => row?.available === false && isBlockRunFreeRow(row))
        .map(row => row.id.trim()))
      : undefined;
    return {
      ids,
      unavailableFreeIds,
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
            const { response: res, rawResponseBody } = await fetchBoundedText(
              options.fetchImpl, url, { method: 'GET', headers: { Accept: 'application/json' } },
              { timeoutMs: ENDPOINTS_FETCH_TIMEOUT_MS, maxBytes: 512 * 1024 },
            );
            if (res.status >= 300 && res.status < 400) return;
            if (res.status === 404) continue;
            if (!res.ok) return;
            const json: unknown = JSON.parse(rawResponseBody);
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

  if (nowMs < nextRetryAllowedAtMs) {
    return currentCatalog(nowMs)?.memoryResult ?? coldCatalogFallback();
  }

  const observedAtMs = nowMs;
  refreshObservedAtMs = observedAtMs;
  const refreshPromise = (async (): Promise<MultiProviderCatalogSyncResult> => {
    // Recheck shared KV before the provider loop so stale isolates adopt a fresh snapshot immediately
    // and retain the prior stale KV snapshot to avoid wiping valid provider IDs on cold partial refreshes.
    if (options.env.GATEWAY_KV) {
      try {
        const freshKv = await options.env.GATEWAY_KV.get<ConsolidatedCatalogCacheV2>(
          KV_CATALOG_LIVE_KEY,
          'json',
        );
        if (isUsableConsolidatedCache(freshKv, nowMs)) {
          if (isFreshConsolidatedCache(freshKv, nowMs)) {
            nextRetryAllowedAtMs = 0;
            return adoptCatalog(freshKv, nowMs).kvResult;
          }
          adoptCatalog(freshKv, nowMs);
        }
      } catch {
        // Non-fatal KV read error — proceed to live refresh
      }
    }

    // Keep batches bounded so catalog responses can be released before starting the next batch.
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

    const providerCacheMap: Partial<Record<SyncedCatalogProviderId, CachedProviderCatalog>> = {};
    let anyLive = false;
    let openrouterIds: string[] = [];
    const recoveredProviders: SyncedCatalogProviderId[] = [];

    for (const { provider, raw } of fetchedEntries) {
      // A partial refresh must not reopen previously filtered routes or wipe valid cached IDs on cold isolates.
      const previous = memoryConsolidatedEntry?.raw.providers[provider];
      const previousIsUsable = previous?.syncedAt &&
        catalogAgeWithin(Date.parse(previous.syncedAt), nowMs, CATALOG_SYNC_MAX_STALE_MS);
      if (raw.source === 'fallback-catalog' && previousIsUsable && previous) {
        providerCacheMap[provider] =
          previous.source === 'provider-offline'
            ? previous
            : { ...previous, source: 'memory-cache' };
        continue;
      }
      // Only carry over routes still explicitly free during a temporary availability blip.
      // A paid flip or removed ID must displace stale KV even if no other provider refreshed.
      if (
        raw.unavailableFreeIds?.size &&
        previousIsUsable &&
        previous &&
        previous.ids.length > 0 &&
        previous.source !== 'provider-offline'
      ) {
        const ids = previous.ids.filter(id => raw.unavailableFreeIds?.has(id));
        anyLive = true;
        providerCacheMap[provider] = { ...previous, ids, source: 'kv-cache' };
        continue;
      }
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

    // Another request may have adopted a newer KV snapshot during the network fan-out.
    if (memoryConsolidatedEntry && memoryConsolidatedEntry.raw.fetchedAtMs > observedAtMs) {
      return memoryConsolidatedEntry.memoryResult;
    }
    const entry = buildMemoryConsolidatedEntry(record);

    if (anyLive) {
      nextRetryAllowedAtMs = 0;
      memoryConsolidatedEntry = entry;

      // Single consolidated KV write (24h KV TTL + 10m logical SWR freshness)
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
    } else {
      nextRetryAllowedAtMs = nowMs + CATALOG_REFRESH_FAILURE_BACKOFF_MS;
    }

    // Instant self-healing: clear any active maintenance outage for providers now returning live IDs
    if (recoveredProviders.length > 0) {
      const healWrite = clearRecoveredProviderOutages(options.env, recoveredProviders, observedAtMs);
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
      refreshObservedAtMs = null;
    }
  });

  inFlightMultiRefresh = refreshPromise;
  return refreshPromise;
}

function coldCatalogFallback(): MultiProviderCatalogSyncResult {
  return buildMemoryConsolidatedEntry({
    version: 2,
    syncedAt: null,
    fetchedAtMs: 0,
    providers: {},
    quantization: {},
  }).liveResult;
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

  const memory = currentCatalog(nowMs);
  if (memory) {
    if (!isFreshConsolidatedCache(memory.raw, nowMs)) {
      scheduleBackgroundMultiRefresh(options, nowMs);
    }
    return memory.memoryResult.providers[provider];
  }

  const singleMem = memorySingleProviderCaches.get(provider);
  const cached: ProviderCatalogSyncResult | null = singleMem ? {
    provider,
    ids: singleMem.idSet,
    source: singleMem.offlineReason ? 'provider-offline' : 'memory-cache',
    syncedAt: singleMem.syncedAt,
    ...(singleMem.offlineReason ? { reason: singleMem.offlineReason } : {}),
  } : null;
  if (singleMem && cached && catalogAgeWithin(singleMem.fetchedAtMs, nowMs, CATALOG_SYNC_TTL_MS)) {
    return cached;
  }

  if (options.env.GATEWAY_KV) {
    try {
      const consolidatedKv = await options.env.GATEWAY_KV.get<ConsolidatedCatalogCacheV2>(
        KV_CATALOG_LIVE_KEY,
        'json',
      );
      if (isUsableConsolidatedCache(consolidatedKv, nowMs)) {
        const entry = adoptCatalog(consolidatedKv, nowMs);
        if (!isFreshConsolidatedCache(entry.raw, nowMs)) {
          scheduleBackgroundMultiRefresh(options, nowMs);
        }
        return entry.kvResult.providers[provider];
      }

      // Backward-compatible read fallback for legacy per-provider KV keys
      const legacyKv = await options.env.GATEWAY_KV.get<LegacyCachedCatalogRecord>(
        spec.legacyKvKey,
        'json',
      );
      if (
        legacyKv &&
        isIdList(legacyKv.ids) &&
        typeof legacyKv.fetchedAtMs === 'number' &&
        catalogAgeWithin(legacyKv.fetchedAtMs, nowMs, CATALOG_SYNC_TTL_MS)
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
  if (live.source === 'fallback-catalog' && singleMem && cached &&
      catalogAgeWithin(singleMem.fetchedAtMs, nowMs, CATALOG_SYNC_MAX_STALE_MS)) {
    return cached;
  }
  const idSet = new Set(live.ids);
  if ((live.source === 'live-fetch' || live.source === 'provider-offline') && live.syncedAt &&
      (memorySingleProviderCaches.get(provider)?.fetchedAtMs ?? 0) <= nowMs) {
    memorySingleProviderCaches.set(provider, {
      ...(live.source === 'provider-offline' ? { offlineReason: live.reason ?? 'offline' } : {}),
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

  const memory = currentCatalog(nowMs);
  if (memory) {
    if (!isFreshConsolidatedCache(memory.raw, nowMs)) {
      scheduleBackgroundMultiRefresh(options, nowMs);
    }
    return memory.memoryResult;
  }

  if (options.env.GATEWAY_KV) {
    try {
      const cachedKv = await options.env.GATEWAY_KV.get<ConsolidatedCatalogCacheV2>(
        KV_CATALOG_LIVE_KEY,
        'json',
      );
      if (isUsableConsolidatedCache(cachedKv, nowMs)) {
        const entry = adoptCatalog(cachedKv, nowMs);
        if (!isFreshConsolidatedCache(entry.raw, nowMs)) {
          scheduleBackgroundMultiRefresh(options, nowMs);
        }
        return entry.kvResult;
      }
    } catch {
      // Ignore KV read errors and proceed to live fetch
    }
  }

  if (options.nonBlockingColdFallback && options.onBackgroundWrite) {
    scheduleBackgroundMultiRefresh(options, nowMs);
    return coldCatalogFallback();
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
