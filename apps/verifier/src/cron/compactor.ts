// SPDX-License-Identifier: AGPL-3.0-only
import { closeWiresealDb, createHyperdriveDb, createNeonHttpDb, createReceiptStore } from '@wireseal/db';
import {
  ALL_MODELS,
  catalogAgeWithin,
  parseCatalogProviderState,
  applyChallengeScoreStaleness,
  computeTrustScore,
  challengeVerificationState,
  createEmptyPassiveModelMetrics,
  fetchBoundedText,
  hasCatalogModelRows,
  extractLiveBlockRunFreeIds,
  extractLiveKiloGatewayFreeIds,
  extractLiveModelScopeIds,
  extractLiveNvidiaNimIds,
  extractLiveOpenAiCompatFreeIds,
  extractLiveOpenRouterFreeIds,
  extractLiveRequestyFreeIds,
  extractLiveRuncrateFreeIds,
  isNewerChallenge,
  KV_PROVIDER_MANUAL_PAUSES_KEY,
  ModelStatusRecordSchema,
  QuantizationSummarySchema,
  resolveModelOrAlias,
  UPSTREAM_PROVIDER_IDS,
  type HourlyMetricBucket,
  type IncidentRecord,
  type ModelChallengeState,
  type ModelHealthEntry,
  type ModelHealthSnapshotV1,
  type ModelStatusRecord,
  type QuantizationSummary,
  type ReceiptStore,
  type StoredCheckpoint,
  type StoredReceiptRecord,
  type TrustScoreBreakdown,
  type UpstreamProviderId,
  type VerificationState,
  type WiresealModel,
  type WiresealReceipt,
} from '@wireseal/shared';
import { readKvText, withinKvDeadline } from '../lib/kv-deadline.js';
import { resolveSigningKeyMaterial, type VerifierSigningKeyMaterial } from '../lib/crypto-keys.js';
import type { FetchLike } from '../lib/upstream-client.js';
import {
  appendReceiptsBatchToMerkleLog,
  DEFAULT_TLOG_ORIGIN,
  KV_MODELS_STATUS_KEY,
  publishGenesisCheckpoint,
} from '../merkle-publisher.js';
import {
  KV_MODELS_HEALTH_KEY,
  makeRouteKey,
  parseModelsHealthSnapshot,
} from '../probes/health-state.js';
import type { CompactionSummary, KVNamespaceLike, VerifierEnv } from '../types.js';

export const KV_CATALOG_LIVE_KEY = 'catalog:live:v2';
export const KV_PROVIDER_OUTAGES_KEY = 'provider:outage:v1';
export const KV_QUARANTINE_INCIDENTS_KEY = 'quarantine:incidents:v1';
/** 6h TTL keeps Neon Postgres suspended (scale-to-zero) between rare quarantine syncs (<4 wakeups/day instead of 96/day). */
export const KV_QUARANTINE_INCIDENTS_TTL_SECONDS = 21600;
export const KV_MODELS_STATUS_TTL_SECONDS = 86400; // 24 hours (freshness enforced via root updatedAt)
export const DEFAULT_COMPACT_BATCH_LIMIT = 500;
export const DEFAULT_RECEIPT_RETENTION_DAYS = 7;
const MAX_COMPACTION_LOG_ATTEMPTS = 3;
const QUARANTINE_INCIDENTS_LIMIT = 50;
const SANDBOX_UPSTREAM_PROVIDER = 'wireseal-sandbox';

function isConcurrentDuplicateLogEntryError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  if (/Log entry already exists for receiptId/i.test(msg)) {
    return true;
  }
  return /receipt_id/i.test(msg) && /(UNIQUE|SQLITE_CONSTRAINT)/i.test(msg);
}

const OPENROUTER_MODELS_API_URL = 'https://openrouter.ai/api/v1/models';
const NVIDIA_NIM_MODELS_API_URL = 'https://integrate.api.nvidia.com/v1/models';
const KILO_GATEWAY_MODELS_API_URL = 'https://ai-gateway.kilo.ai/api/v1/models';
const REQUESTY_MODELS_API_URL = 'https://router.requesty.ai/v1/models';
const MODELSCOPE_MODELS_API_URL = 'https://api-inference.modelscope.cn/v1/models';
const VAAYA_MODELS_API_URL = 'https://vaaya.ai/api/llm/v1/models';
const CLOD_MODELS_API_URL = 'https://api.clod.io/v1/models';
const FREEINFERENCE_MODELS_API_URL = 'https://freeinference.org/v1/models';
const ORCAROUTER_MODELS_API_URL = 'https://api.orcarouter.ai/v1/models';
const BAZAARLINK_MODELS_API_URL = 'https://api.bazaarlink.ai/v1/models';
const NOUS_PORTAL_MODELS_API_URL = 'https://inference-api.nousresearch.com/v1/models';
const COARENA_MODELS_API_URL = 'https://coarena.ai/api/v1/models';
const KADO_MODELS_API_URL = 'https://api.kado.so/v1/models';
const AIHORDE_MODELS_API_URL = 'https://oai.aihorde.net/v1/models';
const BLOCKRUN_MODELS_API_URL = 'https://blockrun.ai/api/v1/models';
const MUNITO_MODELS_API_URL = 'https://api.munito.ai/inference/v1/models';
const KITANI_MODELS_API_URL = 'https://api.kitani.ai/v1/models';
const WATERFALL_MODELS_API_URL = 'https://api.getwaterfall.org/v1/models';
const LLMTR_MODELS_API_URL = 'https://llmtr.com/v1/models';
const GONKA_MODELS_API_URL = 'https://proxy.gonkabroker.com/v1/models';
const RUNCRATE_MODELS_API_URL = 'https://api.runcrate.ai/v1/models';
const ROUTEWAY_MODELS_API_URL = 'https://api.routeway.ai/v1/models';
const OPENTYPHOON_MODELS_API_URL = 'https://api.opentyphoon.ai/v1/models';
const PLUGSKY_MODELS_API_URL = 'https://api.plugsky.com/v1/models';
const MALIBU_MODELS_API_URL = 'https://api.malibu.tech/v1/models';
const SYNAP402_MODELS_API_URL = 'https://synap402.com/v1/models';
const MOONDREAM_MODELS_API_URL = 'https://api.moondream.ai/v1/models';
const LIGHTWEIGHT_CATALOG_TIMEOUT_MS = 2000;
const LIGHTWEIGHT_CATALOG_CONCURRENCY = 5;

const DAY_MS = 24 * 60 * 60 * 1000;

const KNOWN_UPSTREAM_PROVIDER_IDS = new Set<string>(UPSTREAM_PROVIDER_IDS);

export const SYNCED_CATALOG_PROVIDER_IDS = [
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
] as const satisfies readonly UpstreamProviderId[];

const SYNCED_CATALOG_PROVIDERS = new Set<UpstreamProviderId>(SYNCED_CATALOG_PROVIDER_IDS);

export interface RunBatchCompactionOptions {
  readonly env: VerifierEnv;
  readonly store?: ReceiptStore;
  readonly signingKeys?: VerifierSigningKeyMaterial;
  readonly fetchFn?: FetchLike;
  readonly batchLimit?: number;
  readonly retentionDays?: number;
  readonly nowMs?: number;
  /** Optional explicit set of receipt IDs known to be active cryptographic challenge receipts. */
  readonly challengeReceiptIds?: ReadonlySet<string>;
  /** Optional loader override for quarantine incidents (defaults to Neon Postgres when bound, else `[]`). */
  readonly quarantineIncidentsLoader?: (limit: number) => Promise<readonly IncidentRecord[]>;
  /** Optional preloaded sweep outputs to avoid redundant KV GETs/parses during scheduled cron runs. */
  readonly preloadedHealthSnapshot?: ModelHealthSnapshotV1 | null;
  readonly preloadedCatalog?: ParsedCatalogLiveV2;
  readonly preloadedOutageProviders?: ReadonlySet<UpstreamProviderId>;
  readonly preloadedManualPauses?: ReadonlySet<UpstreamProviderId>;
}

interface ParsedProviderCatalogEntry {
  readonly ids: ReadonlySet<string>;
  readonly liveChecked: boolean;
}

interface ParsedCatalogLiveV2 {
  readonly providers: ReadonlyMap<UpstreamProviderId, ParsedProviderCatalogEntry>;
  readonly modelLiveOverrides: ReadonlyMap<string, boolean>;
  readonly quantizations: ReadonlyMap<string, QuantizationSummary>;
  readonly fetchedAtMs?: number | null;
  readonly syncedAt?: string | null;
}

function parseQuantization(raw: unknown): QuantizationSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = QuantizationSummarySchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function addQuantizationsFromRecord(
  target: Map<string, QuantizationSummary>,
  record: unknown,
): void {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return;
  for (const [key, value] of Object.entries(record as Record<string, unknown>)) {
    const parsed = parseQuantization(value);
    if (parsed) {
      target.set(key, parsed);
    }
  }
}

/**
 * Defensively parses Gateway's consolidated `catalog:live:v2` KV payload.
 * Supports provider live-ID maps (`providers[p].ids` / `liveIdsByProvider[p]`),
 * per-model `liveAvailable` overrides (`models[id].liveAvailable`), and OpenRouter
 * `/endpoints` quantization summaries (`quantization` / `quantizations` / `endpoints`).
 */
export function parseCatalogLiveV2(rawJson: string | null, nowMs?: number): ParsedCatalogLiveV2 {
  const providers = new Map<UpstreamProviderId, ParsedProviderCatalogEntry>();
  const modelLiveOverrides = new Map<string, boolean>();
  const quantizations = new Map<string, QuantizationSummary>();

  if (!rawJson) {
    return { providers, modelLiveOverrides, quantizations, fetchedAtMs: null, syncedAt: null };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { providers, modelLiveOverrides, quantizations, fetchedAtMs: null, syncedAt: null };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { providers, modelLiveOverrides, quantizations, fetchedAtMs: null, syncedAt: null };
  }

  const root = parsed as Record<string, unknown>;
  const fetchedAtMs =
    typeof root.fetchedAtMs === 'number' && Number.isFinite(root.fetchedAtMs)
      ? root.fetchedAtMs
      : null;
  const syncedAt = typeof root.syncedAt === 'string' && root.syncedAt.trim() ? root.syncedAt : null;
  if ((root.fetchedAtMs != null && fetchedAtMs === null) ||
      (root.syncedAt != null && (syncedAt === null || !Number.isFinite(Date.parse(syncedAt))))) {
    return { providers, modelLiveOverrides, quantizations, fetchedAtMs: null, syncedAt: null };
  }

  // 1. Provider-keyed live ID lists (`providers` or `liveIdsByProvider` or `liveIds`)
  const providerMaps = [root.providers, root.liveIdsByProvider, root.liveIds];
  for (const mapObj of providerMaps) {
    if (!mapObj || typeof mapObj !== 'object' || Array.isArray(mapObj)) continue;
    for (const [providerId, entry] of Object.entries(mapObj as Record<string, unknown>)) {
      if (!KNOWN_UPSTREAM_PROVIDER_IDS.has(providerId)) continue;
      const typedProvider = providerId as UpstreamProviderId;

      const provider = parseCatalogProviderState(entry, nowMs);
      if (provider) providers.set(typedProvider, provider);
    }
  }

  // 2. Per-model live availability & quantization overrides (`models`)
  if (root.models && typeof root.models === 'object' && !Array.isArray(root.models)) {
    for (const [modelId, entry] of Object.entries(root.models as Record<string, unknown>)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const obj = entry as Record<string, unknown>;
      if (typeof obj.liveAvailable === 'boolean') {
        modelLiveOverrides.set(modelId, obj.liveAvailable);
      } else if (typeof obj.live_available === 'boolean') {
        modelLiveOverrides.set(modelId, obj.live_available);
      }
      const quant = parseQuantization(obj.quantization);
      if (quant) {
        quantizations.set(modelId, quant);
      }
    }
  }

  // 3. Consolidated quantization maps (`quantization`, `quantizations`, `quantizationByModel`, `endpoints`, `openrouterEndpoints`)
  addQuantizationsFromRecord(quantizations, root.quantization);
  addQuantizationsFromRecord(quantizations, root.quantizations);
  addQuantizationsFromRecord(quantizations, root.quantizationByModel);
  addQuantizationsFromRecord(quantizations, root.endpoints);
  addQuantizationsFromRecord(quantizations, root.openrouterEndpoints);

  return { providers, modelLiveOverrides, quantizations, fetchedAtMs, syncedAt };
}

export function isCatalogLiveV2Fresh(
  catalog: ParsedCatalogLiveV2,
  nowMs: number,
  maxAgeMs = DAY_MS,
): boolean {
  if (catalog.providers.size === 0 && catalog.modelLiveOverrides.size === 0) {
    return false;
  }
  if (typeof catalog.fetchedAtMs === 'number' && Number.isFinite(catalog.fetchedAtMs)) {
    return catalogAgeWithin(catalog.fetchedAtMs, nowMs, maxAgeMs);
  }
  if (typeof catalog.syncedAt === 'string') {
    return catalogAgeWithin(Date.parse(catalog.syncedAt), nowMs, maxAgeMs);
  }
  // Old snapshots without clocks were already bounded by their KV expiration.
  return true;
}

const EXPLICIT_MAINTENANCE_HEADER_VALUES = new Set([
  'switched-off',
  'off',
  'disabled',
  'maintenance',
]);

function detectExplicitCatalogOutage(response: Response): string | null {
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

function isExplicitEmptyModelList(payload: unknown): boolean {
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
 * Defensively parses Gateway's `provider:outage:v1` KV payload and returns providers with an
 * active unexpired maintenance/gone outage (`expiresAtMs > nowMs`).
 */
export function parseActiveProviderOutagesV1(
  rawJson: string | null,
  nowMs: number,
): ReadonlySet<UpstreamProviderId> {
  return tryParseProviderOutagesV1(rawJson, nowMs, { skipMalformed: true }) ?? new Set();
}

/** Distinguish an absent record from an unreadable administrative pause list. */
export function tryParseProviderOutagesV1(
  rawJson: string | null,
  nowMs: number,
  { skipMalformed = false } = {},
): ReadonlySet<UpstreamProviderId> | null {
  const active = new Set<UpstreamProviderId>();
  if (rawJson === null) return active;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  const root = parsed as Record<string, unknown>;
  if (!skipMalformed && 'providers' in root &&
      (!root.providers || typeof root.providers !== 'object' || Array.isArray(root.providers))) {
    return null;
  }
  const sourceMap =
    root.providers && typeof root.providers === 'object' && !Array.isArray(root.providers)
      ? (root.providers as Record<string, unknown>)
      : root;

  for (const [providerId, value] of Object.entries(sourceMap)) {
    if (!KNOWN_UPSTREAM_PROVIDER_IDS.has(providerId)) continue;
    const expiresAtMs = (value as { expiresAtMs?: unknown } | null)?.expiresAtMs;
    if (typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs)) {
      if (!skipMalformed) return null;
      continue;
    }
    if (expiresAtMs > nowMs) active.add(providerId as UpstreamProviderId);
  }

  return active;
}

/**
 * Lightweight zero-token fallback catalog fetch (`GET /models` only — 0 AI tokens spent!)
 * executed ONLY when `catalog:live:v2` is absent during compaction so offline models are
 * never blindly marked online. Best-effort, non-fatal, short timeout per provider.
 */
async function fetchLightweightLiveCatalogFallback(
  env: VerifierEnv,
  fetchFn: FetchLike,
): Promise<ParsedCatalogLiveV2> {
  const providers = new Map<UpstreamProviderId, ParsedProviderCatalogEntry>();
  const modelLiveOverrides = new Map<string, boolean>();
  const quantizations = new Map<string, QuantizationSummary>();

  const targets: ReadonlyArray<{
    readonly provider: UpstreamProviderId;
    readonly url: string;
    readonly extract: (payload: unknown) => string[];
    readonly headers?: Readonly<Record<string, string>>;
  }> = [
    {
      provider: 'openrouter',
      url: env.OPENROUTER_MODELS_URL?.trim() || OPENROUTER_MODELS_API_URL,
      extract: extractLiveOpenRouterFreeIds,
    },
    {
      provider: 'nvidia-nim',
      url: env.NVIDIA_NIM_MODELS_URL?.trim() || NVIDIA_NIM_MODELS_API_URL,
      extract: extractLiveNvidiaNimIds,
    },
    {
      provider: 'kilo-gateway',
      url: env.KILO_GATEWAY_MODELS_URL?.trim() || KILO_GATEWAY_MODELS_API_URL,
      extract: extractLiveKiloGatewayFreeIds,
    },
    {
      provider: 'requesty',
      url: env.REQUESTY_MODELS_URL?.trim() || REQUESTY_MODELS_API_URL,
      extract: extractLiveRequestyFreeIds,
    },
    {
      provider: 'modelscope',
      url: env.MODELSCOPE_MODELS_URL?.trim() || MODELSCOPE_MODELS_API_URL,
      extract: extractLiveModelScopeIds,
    },
    {
      provider: 'vaaya',
      url: env.VAAYA_MODELS_URL?.trim() || VAAYA_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
    {
      provider: 'clod',
      url: env.CLOD_MODELS_URL?.trim() || CLOD_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
    {
      provider: 'freeinference',
      url: env.FREEINFERENCE_MODELS_URL?.trim() || FREEINFERENCE_MODELS_API_URL,
      extract: extractLiveRuncrateFreeIds,
    },
    {
      provider: 'orcarouter',
      url: env.ORCAROUTER_MODELS_URL?.trim() || ORCAROUTER_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
    {
      provider: 'bazaarlink',
      url: env.BAZAARLINK_MODELS_URL?.trim() || BAZAARLINK_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
    {
      provider: 'nous-portal',
      url: env.NOUS_PORTAL_MODELS_URL?.trim() || NOUS_PORTAL_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
    {
      provider: 'coarena',
      url: env.COARENA_MODELS_URL?.trim() || COARENA_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
    {
      provider: 'kado',
      url: env.KADO_MODELS_URL?.trim() || KADO_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
    {
      provider: 'aihorde',
      url: env.AIHORDE_MODELS_URL?.trim() || AIHORDE_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
      headers: { 'Client-Agent': 'wireseal:1.0:https://wireseal.dev' },
    },
    {
      provider: 'blockrun',
      url: env.BLOCKRUN_MODELS_URL?.trim() || BLOCKRUN_MODELS_API_URL,
      extract: extractLiveBlockRunFreeIds,
    },
    {
      provider: 'munito',
      url: env.MUNITO_MODELS_URL?.trim() || MUNITO_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
    {
      provider: 'kitani',
      url: env.KITANI_MODELS_URL?.trim() || KITANI_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
    {
      provider: 'waterfall',
      url: env.WATERFALL_MODELS_URL?.trim() || WATERFALL_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
    {
      provider: 'llmtr',
      url: env.LLMTR_MODELS_URL?.trim() || LLMTR_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
    {
      provider: 'gonka',
      url: env.GONKA_MODELS_URL?.trim() || GONKA_MODELS_API_URL,
      extract: extractLiveRuncrateFreeIds,
    },
    {
      provider: 'runcrate',
      url: env.RUNCRATE_MODELS_URL?.trim() || RUNCRATE_MODELS_API_URL,
      extract: extractLiveRuncrateFreeIds,
    },
    {
      provider: 'routeway',
      url: env.ROUTEWAY_MODELS_URL?.trim() || ROUTEWAY_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
    {
      provider: 'opentyphoon',
      url: env.OPENTYPHOON_MODELS_URL?.trim() || OPENTYPHOON_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
    {
      provider: 'plugsky',
      url: env.PLUGSKY_MODELS_URL?.trim() || PLUGSKY_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
    {
      provider: 'malibu',
      url: env.MALIBU_MODELS_URL?.trim() || MALIBU_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
    {
      provider: 'synap402',
      url: env.SYNAP402_MODELS_URL?.trim() || SYNAP402_MODELS_API_URL,
      extract: extractLiveRuncrateFreeIds,
    },
    {
      provider: 'moondream',
      url: env.MOONDREAM_MODELS_URL?.trim() || MOONDREAM_MODELS_API_URL,
      extract: extractLiveOpenAiCompatFreeIds,
    },
  ];

  for (let i = 0; i < targets.length; i += LIGHTWEIGHT_CATALOG_CONCURRENCY) {
    const batch = targets.slice(i, i + LIGHTWEIGHT_CATALOG_CONCURRENCY);
    await Promise.all(
      batch.map(async (target) => {
        try {
          const { response: res, rawResponseBody } = await fetchBoundedText(fetchFn, target.url, {
            method: 'GET',
            headers: { Accept: 'application/json', ...(target.headers ?? {}) },
          }, {
            timeoutMs: LIGHTWEIGHT_CATALOG_TIMEOUT_MS,
            maxBytes: 4 * 1024 * 1024,
            skipBody: response => detectExplicitCatalogOutage(response) !== null,
          });
          if (res.status >= 300 && res.status < 400) return;
          if (detectExplicitCatalogOutage(res) !== null) {
            providers.set(target.provider, {
              ids: new Set(),
              liveChecked: true,
            });
            return;
          }
          if (!res.ok) return;
          const json: unknown = JSON.parse(rawResponseBody);
          const ids = target.extract(json);
          if (ids.length > 0) {
            providers.set(target.provider, {
              ids: new Set(ids),
              liveChecked: true,
            });
          } else if (hasCatalogModelRows(json) || isExplicitEmptyModelList(json)) {
            providers.set(target.provider, {
              ids: new Set(),
              liveChecked: true,
            });
          }
        } catch {
          // Non-fatal network/timeout fallback per provider
        }
      }),
    );
  }

  return { providers, modelLiveOverrides, quantizations };
}

function resolveModelCatalogState(
  model: WiresealModel,
  catalog: ParsedCatalogLiveV2,
  excluded: ReadonlySet<UpstreamProviderId>,
  healthEntry?: ModelHealthEntry,
): {
  readonly liveAvailable: boolean;
  readonly activeProvider: UpstreamProviderId;
  readonly quantization: QuantizationSummary | null;
} {
  const byPriority = [...model.routes].sort((a, b) => a.priority - b.priority);
  const fallbackProvider = byPriority[0]?.provider ?? 'openrouter';
  // As in the gateway, a paused route does not count as a checked catalog.
  const sortedRoutes = byPriority.filter(route => !excluded.has(route.provider));

  // Resolve quantization by canonical model ID or any upstream route ID
  let quantization: QuantizationSummary | null = catalog.quantizations.get(model.id) ?? null;
  if (!quantization) {
    for (const route of sortedRoutes) {
      const hit =
        catalog.quantizations.get(route.upstreamModelId) ??
        catalog.quantizations.get(`${route.provider}:${route.upstreamModelId}`);
      if (hit) {
        quantization = hit;
        break;
      }
    }
  }

  const isRoutePruned = (provider: UpstreamProviderId, upstreamModelId: string): boolean => {
    if (!healthEntry) return false;
    return healthEntry.routes[makeRouteKey(provider, upstreamModelId)]?.state === 'pruned';
  };

  // Determine first live & non-pruned route for activeProvider
  let activeProvider: UpstreamProviderId | undefined;
  for (const route of sortedRoutes) {
    if (isRoutePruned(route.provider, route.upstreamModelId)) {
      continue;
    }
    const providerCatalog = catalog.providers.get(route.provider);
    if (!providerCatalog || !providerCatalog.liveChecked) {
      activeProvider = route.provider;
      break;
    }
    if (providerCatalog.ids.has(route.upstreamModelId)) {
      activeProvider = route.provider;
      break;
    }
  }

  if (healthEntry?.state === 'pruned' || !activeProvider) {
    return {
      liveAvailable: false,
      activeProvider: activeProvider ?? fallbackProvider,
      quantization,
    };
  }

  // A legacy override can only apply if there is still an eligible route.
  const directOverride = catalog.modelLiveOverrides.get(model.id);
  if (directOverride !== undefined) {
    return {
      liveAvailable: directOverride,
      activeProvider,
      quantization,
    };
  }

  // Otherwise match Gateway's `isModelLiveAvailable` semantics across all non-pruned routes
  let anyLiveSyncedProviderChecked = false;
  for (const route of sortedRoutes) {
    if (isRoutePruned(route.provider, route.upstreamModelId)) {
      continue;
    }
    const providerCatalog = catalog.providers.get(route.provider);
    if (!SYNCED_CATALOG_PROVIDERS.has(route.provider)) {
      if (providerCatalog && providerCatalog.liveChecked) {
        anyLiveSyncedProviderChecked = true;
        if (providerCatalog.ids.has(route.upstreamModelId)) {
          return { liveAvailable: true, activeProvider: route.provider, quantization };
        }
        continue;
      }
      if (model.accessMode === 'free-byok') {
        return { liveAvailable: true, activeProvider: route.provider, quantization };
      }
      continue;
    }
    if (!providerCatalog || !providerCatalog.liveChecked) {
      continue;
    }
    anyLiveSyncedProviderChecked = true;
    if (providerCatalog.ids.has(route.upstreamModelId)) {
      return { liveAvailable: true, activeProvider: route.provider, quantization };
    }
  }

  return {
    liveAvailable: !anyLiveSyncedProviderChecked,
    activeProvider,
    quantization,
  };
}

interface StatusSnapshot {
  readonly records: Record<string, ModelStatusRecord>;
  readonly updatedAtMs?: number;
  readonly readFailed?: true;
}

/**
 * Loads existing V3.0 `ModelStatusRecord` entries from `models:status:latest` defensively.
 * Legacy V2 `ModelStatusSnapshot` entries that do not match `ModelStatusRecordSchema` are skipped.
 */
export async function loadModelStatusSnapshotWithMeta(
  kv: KVNamespaceLike | undefined,
): Promise<StatusSnapshot> {
  const raw = await readKvText(kv, KV_MODELS_STATUS_KEY);
  if (raw === null) return { records: {} };
  if (raw === undefined) return { records: {}, readFailed: true };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { records: {}, readFailed: true };
    }
    const rootObj = parsed as Record<string, unknown>;
    const updatedAtMs =
      typeof rootObj.updatedAt === 'string' && Number.isFinite(Date.parse(rootObj.updatedAt))
        ? Date.parse(rootObj.updatedAt)
        : undefined;
    const records: Record<string, ModelStatusRecord> = {};
    for (const [modelId, value] of Object.entries(rootObj)) {
      const checked = ModelStatusRecordSchema.safeParse(value);
      if (checked.success) {
        records[modelId] = checked.data;
      }
    }
    return updatedAtMs !== undefined ? { records, updatedAtMs } : { records };
  } catch {
    return { records: {}, readFailed: true };
  }
}

export async function loadModelStatusRecords(
  kv: KVNamespaceLike | undefined,
): Promise<Record<string, ModelStatusRecord>> {
  return (await loadModelStatusSnapshotWithMeta(kv)).records;
}

interface LatestReceiptSummary {
  readonly receiptId: string;
  readonly issuedAt: string;
}

async function queryLatestReceiptsByModelFromD1(
  env: VerifierEnv,
  sinceIso: string,
  nowIso: string,
): Promise<Map<string, LatestReceiptSummary>> {
  const map = new Map<string, LatestReceiptSummary>();
  if (!env.RECEIPTS_D1) return map;

  try {
    const res = await env.RECEIPTS_D1
      .prepare(
        `SELECT model_served, receipt_id, issued_at
         FROM (
           SELECT
             model_served,
             receipt_id,
             issued_at,
             ROW_NUMBER() OVER (PARTITION BY model_served ORDER BY issued_at DESC, created_at DESC) AS rn
           FROM receipts
           WHERE issued_at >= ? AND expires_at > ?
         )
         WHERE rn = 1`,
      )
      .bind(sinceIso, nowIso)
      .all<{ readonly model_served: string; readonly receipt_id: string; readonly issued_at: string }>();

    for (const row of res.results ?? []) {
      if (!row.model_served || !row.receipt_id || !row.issued_at) continue;
      if (!map.has(row.model_served)) {
        map.set(row.model_served, {
          receiptId: row.receipt_id,
          issuedAt: row.issued_at,
        });
      }
    }
  } catch {
    // Non-fatal: fall back to newly compacted batch + preserved KV metadata
  }
  return map;
}

function applyHonestStalenessToChallengeScore(
  existingScore: TrustScoreBreakdown,
  latestReceiptAtIso: string,
  nowMs: number,
  previousEvaluatedAtMs?: number,
): TrustScoreBreakdown {
  const receiptMs = Date.parse(latestReceiptAtIso);
  if (!Number.isFinite(receiptMs)) {
    return existingScore;
  }
  const stalenessMinutes = Math.max(0, (nowMs - receiptMs) / 60_000);
  const previousEvaluatedAgeMinutes =
    previousEvaluatedAtMs !== undefined && Number.isFinite(previousEvaluatedAtMs)
      ? Math.max(0, (previousEvaluatedAtMs - receiptMs) / 60_000)
      : undefined;

  return applyChallengeScoreStaleness(existingScore, stalenessMinutes, {
    ...(previousEvaluatedAgeMinutes !== undefined ? { previousEvaluatedAgeMinutes } : {}),
  });
}

function snapshotChallenges(snapshot: StatusSnapshot): ModelChallengeState[] {
  const candidates: ModelChallengeState[] = [];
  for (const { id } of ALL_MODELS) {
    const record = snapshot.records[id];
    if (!record || record.modelId !== id) continue;
    // Only legacy verified records may use the passive pointer as evidence.
    const legacy =
      record.verificationState === 'challenge-verified' &&
      record.challengeReceiptId === undefined &&
      record.challengeReceiptAt === undefined;
    const receiptId = legacy ? record.latestReceiptId : record.challengeReceiptId;
    const issuedAt = legacy ? record.latestReceiptAt : record.challengeReceiptAt;
    if (!receiptId || !issuedAt) continue;
    candidates.push({
      modelId: id,
      receiptId,
      issuedAt,
      version: -1, // Replaced by the persisted receipt's Merkle index below.
      trustScore: record.trustScore,
      evaluatedAtMs: snapshot.updatedAtMs ?? Date.parse(issuedAt),
    });
  }
  return candidates;
}

function flaggedChallenge(receipt: WiresealReceipt): ModelChallengeState {
  const passed =
    !receipt.silentSwapDetected &&
    receipt.toolCallSafety !== 'blocked-undeclared' &&
    receipt.toolCallSafety !== 'malformed-json';
  return {
    modelId: receipt.modelServed,
    receiptId: receipt.receiptId,
    issuedAt: receipt.issuedAt,
    version: receipt.merkleIndex ?? -1,
    evaluatedAtMs: Date.parse(receipt.issuedAt),
    trustScore: computeTrustScore({
      proofTier: receipt.proofTier,
      passRate7d: null,
      toolCallF1: null,
      needleRecallScore: null,
      zeroSilentFallbackClean: !receipt.silentSwapDetected,
      stalenessMinutes: 0,
      merkleLogConsistent: null,
      latestProbeFailed: !passed,
      quarantined: false,
    }),
  };
}

function matchesChallenge(state: ModelChallengeState, receipt?: WiresealReceipt): boolean {
  if (
    !receipt ||
    receipt.receiptId !== state.receiptId ||
    Date.parse(receipt.issuedAt) !== Date.parse(state.issuedAt)
  )
    return false;
  // A failed silent-swap probe records the actual upstream response as modelServed.
  return (
    receipt.modelServed === state.modelId ||
    (receipt.silentSwapDetected === true &&
      resolveModelOrAlias(receipt.modelRequested)?.model.id === state.modelId)
  );
}

/** Validate references in batches and migrate pre-existing KV-only proofs before publication. */
async function loadCompactionChallenges(
  store: ReceiptStore,
  kv: KVNamespaceLike | undefined,
  snapshot: StatusSnapshot,
  flaggedIds: readonly string[],
  sinceIso: string,
): Promise<Map<string, ModelChallengeState> | null> {
  const cutoff = Date.parse(sinceIso);
  const receipts = new Map<string, WiresealReceipt>();
  const challenges = new Map<string, ModelChallengeState>();

  async function merge(candidates: readonly ModelChallengeState[]) {
    const recent = candidates.filter((state) => Date.parse(state.issuedAt) >= cutoff);
    const missing = new Set(
      recent.map((state) => state.receiptId).filter((id) => !receipts.has(id)),
    );
    if (missing.size) {
      for (const [id, receipt] of await store.getReceiptsByIds([...missing]))
        receipts.set(id, receipt);
    }
    for (const candidate of recent) {
      const receipt = receipts.get(candidate.receiptId);
      if (!receipt || !matchesChallenge(candidate, receipt)) continue;
      const state = { ...candidate, version: receipt.merkleIndex ?? candidate.version };
      if (isNewerChallenge(state, challenges.get(state.modelId)))
        challenges.set(state.modelId, state);
    }
  }

  const persisted = await store.getModelChallengeStates(sinceIso);
  if (flaggedIds.length) {
    for (const [id, receipt] of await store.getReceiptsByIds(flaggedIds)) receipts.set(id, receipt);
  }
  const flagged = Array.from(receipts.values(), flaggedChallenge);
  await merge([...persisted, ...flagged, ...snapshotChallenges(snapshot)]);

  // Catalog queries, receipt validation and quarantine refresh can all overlap a live proof.
  const latest = kv ? await loadModelStatusSnapshotWithMeta(kv) : snapshot;
  await merge(snapshotChallenges(latest));
  const previous = new Map(persisted.map((state) => [state.modelId, state]));
  for (const state of challenges.values()) {
    if (isNewerChallenge(state, previous.get(state.modelId))) {
      await store.putModelChallengeState(state);
    }
  }

  // Read after any conditional writes, including lost races. Usually no new receipts are needed.
  await merge(await store.getModelChallengeStates(sinceIso));
  // During rollout a KV-only proof may still exist even if the table is empty.
  if (snapshot.readFailed && latest.readFailed && !challenges.size) return null;
  return challenges;
}

/**
 * KV has no conditional put. Check for a proof committed while the write was
 * in flight, repairing only a superseded snapshot. Bound retries on a hot key.
 * The next compaction can always rebuild from the durable challenge records.
 */
export async function publishModelStatus(
  kv: KVNamespaceLike,
  store: ReceiptStore,
  records: Record<string, ModelStatusRecord>,
  challenges: Map<string, ModelChallengeState>,
  updatedAt: string,
  nowMs: number,
  live?: {
    readonly current: readonly ModelChallengeState[];
    readonly pauses: ReadonlySet<UpstreamProviderId>;
  },
): Promise<number> {
  async function merge(candidates: readonly ModelChallengeState[]): Promise<boolean> {
    const newer = candidates.filter((state) => {
      const record = records[state.modelId];
      if (!record) return live !== undefined;
      if (record.challengeReceiptId === state.receiptId) return false;
      if (
        record.challengeReceiptAt &&
        Date.parse(record.challengeReceiptAt) > Date.parse(state.issuedAt)
      )
        return false;
      return isNewerChallenge(state, challenges.get(state.modelId));
    });
    if (!newer.length) return false;
    const receipts = await store.getReceiptsByIds(newer.map((state) => state.receiptId));
    let changed = false;
    for (const state of newer) {
      const receipt = receipts.get(state.receiptId);
      if (!receipt || !matchesChallenge(state, receipt)) continue;
      let record = records[state.modelId];
      if (!record) {
        // A live proof can race another model on cold KV. Recreate only
        // evidence tied to a current route, without inventing traffic.
        const model = ALL_MODELS.find(m => m.id === state.modelId);
        const route = model?.routes.find(r => r.provider === receipt.upstreamProvider);
        if (!live || !route) continue;
        record = {
          modelId: state.modelId,
          activeProvider: route.provider,
          liveAvailable: !live.pauses.has(route.provider),
          verificationState: 'traffic-observed',
          passive: createEmptyPassiveModelMetrics(),
          hourly24h: [],
          quantization: null,
          latestReceiptId: null,
          latestReceiptAt: null,
          trustScore: null,
        };
      }
      const latest =
        !record.latestReceiptAt ||
        Date.parse(state.issuedAt) >= Date.parse(record.latestReceiptAt);
      records[state.modelId] = {
        ...record,
        verificationState: record.liveAvailable ? challengeVerificationState(state.trustScore, state.issuedAt, nowMs) : 'offline',
        trustScore:
          record.liveAvailable && state.trustScore
            ? applyHonestStalenessToChallengeScore(
                state.trustScore,
                state.issuedAt,
                nowMs,
                state.evaluatedAtMs,
              )
            : null,
        challengeReceiptId: state.receiptId,
        challengeReceiptAt: state.issuedAt,
        ...(latest ? { latestReceiptId: state.receiptId, latestReceiptAt: state.issuedAt } : {}),
      };
      challenges.set(state.modelId, state);
      changed = true;
    }
    return changed;
  }

  let writes = 0;
  try {
    const sinceIso = new Date(nowMs - DAY_MS).toISOString();
    // A cold reader should publish all known proofs in its first put. KV
    // can throttle a second write to the same key within one second.
    if (live) await merge(live.current);
    for (;;) {
      await withinKvDeadline(() => kv.put(KV_MODELS_STATUS_KEY, JSON.stringify({ updatedAt, ...records }), {
        expirationTtl: KV_MODELS_STATUS_TTL_SECONDS,
        metadata: { updatedAt },
      }));
      if (++writes >= 3) break;

      if (!await merge(await store.getModelChallengeStates(sinceIso))) break;
    }
  } catch {
    // The durable checkpoint and challenge state do not depend on the KV mirror.
  }
  return writes;
}

async function loadQuarantineIncidentsForCompaction(
  options: RunBatchCompactionOptions,
): Promise<
  { readonly ok: true; readonly incidents: readonly IncidentRecord[] } | { readonly ok: false }
> {
  if (options.quarantineIncidentsLoader) {
    try {
      const incidents = await options.quarantineIncidentsLoader(QUARANTINE_INCIDENTS_LIMIT);
      return { ok: true, incidents: incidents.slice(0, QUARANTINE_INCIDENTS_LIMIT) };
    } catch {
      return { ok: false };
    }
  }

  const db = options.env.NEON_HD?.connectionString
    ? createHyperdriveDb(options.env.NEON_HD.connectionString, { maxConnections: 1 })
    : options.env.DATABASE_URL
      ? createNeonHttpDb(options.env.DATABASE_URL)
      : null;

  if (!db || typeof db.query?.modelQuarantineEvents?.findMany !== 'function') {
    await closeWiresealDb(db);
    return { ok: true, incidents: [] };
  }

  try {
    const rows = await db.query.modelQuarantineEvents.findMany({
      limit: QUARANTINE_INCIDENTS_LIMIT,
      orderBy: (table, { desc }) => [desc(table.createdAt)],
    });

    const incidents: IncidentRecord[] = rows.map((row) => ({
      id: `inc_quarantine_${row.id}`,
      type: 'drift-quarantine' as const,
      modelId: row.modelId,
      provider: row.upstreamProvider,
      ...(row.triggerReceiptId ? { receiptId: row.triggerReceiptId } : {}),
      detail: `[${row.action}] ${row.reason}`,
      createdAt: row.createdAt.toISOString(),
    }));
    return { ok: true, incidents };
  } catch {
    return { ok: false };
  } finally {
    await closeWiresealDb(db);
  }
}

/**
 * Zero-Token 15-Minute Batch C2SP Merkle Compactor & Passive Telemetry Publisher.
 *
 * Strictly obeys 100% `$0` Operator AI Spend (0 AI tokens invoked):
 * 1. Pulls up to 500 un-merklized persisted receipts from D1 (`listUnmerklizedReceipts(500)`).
 * 2. Appends each receipt's canonical leaf hash to the real C2SP `tlog-tiles` Merkle log,
 *    signs a real Ed25519 `StoredCheckpoint`, and marks receipts merklized (`markReceiptsMerklized`).
 * 3. Prunes receipts older than 7 days (`pruneExpiredReceipts`) to stay well under D1 Free 5GB.
 * 4. Aggregates real 24h passive telemetry (`getPassiveMetrics24h`) + real incidents (`listIncidents(50)`).
 * 5. Reads Gateway's consolidated `catalog:live:v2` from `GATEWAY_KV` and constructs an honest
 *    `Record<string, ModelStatusRecord>` across all curated models (`trustScore: null` when
 *    `'catalog-live'`, `'traffic-observed'`, or `'offline'` — NEVER fabricates `85/100`!).
 * 6. Writes ONE consolidated KV key `models:status:latest` (`96` writes/day << KV Free 1,000/day).
 */
export async function runBatchCompaction(
  options: RunBatchCompactionOptions,
): Promise<CompactionSummary> {
  const nowMs = options.nowMs ?? Date.now();
  const startedAt = new Date(nowMs).toISOString();
  const batchLimit = Number.isFinite(options.batchLimit)
    ? Math.max(1, Math.min(500, Math.floor(options.batchLimit!)))
    : DEFAULT_COMPACT_BATCH_LIMIT;
  const retentionDays = Math.max(1, options.retentionDays ?? DEFAULT_RECEIPT_RETENTION_DAYS);
  const origin = options.env.TLOG_ORIGIN?.trim() || DEFAULT_TLOG_ORIGIN;

  const store =
    options.store ??
    createReceiptStore({
      driver: options.env.RECEIPT_STORE_DRIVER ?? 'd1',
      d1: options.env.RECEIPTS_D1,
      r2: options.env.RECEIPTS_R2,
    });

  // 1–2. Pull up to 500 un-merklized receipts ordered oldest-first, append canonical leaves to
  //      real C2SP tlog-tiles, sign Ed25519 checkpoint, & mark merklized. Retry bounded times if
  //      a concurrent compaction/live-proof commits an overlapping `tlog_entries.receipt_id`.
  let unmerklized: StoredReceiptRecord[] = [];
  let treeSize = 0;
  let checkpoint: StoredCheckpoint | null = null;
  let checkpointUpdated = false;

  const githubMirror =
    options.env.GITHUB_AUDIT_TOKEN && options.env.GITHUB_AUDIT_REPO
      ? {
          token: options.env.GITHUB_AUDIT_TOKEN,
          repo: options.env.GITHUB_AUDIT_REPO,
          branch: options.env.GITHUB_AUDIT_BRANCH,
          path: options.env.GITHUB_AUDIT_PATH,
          fetchFn: options.fetchFn,
        }
      : undefined;

  const compactedIds = new Set<string>();
  let signingKeys = options.signingKeys;
  async function publish(receipts: readonly WiresealReceipt[]) {
    signingKeys ??= await resolveSigningKeyMaterial(options.env);
    const result = await appendReceiptsBatchToMerkleLog({
      store,
      receipts,
      signingKeys,
      origin,
      githubMirror,
      batchLimit: batchLimit - compactedIds.size,
    });
    treeSize = result.treeSize;
    checkpoint = result.checkpoint;
    checkpointUpdated ||= result.appendedCount > 0;
    for (const update of result.updates) compactedIds.add(update.receiptId);
  }

  for (let attempt = 0; attempt < MAX_COMPACTION_LOG_ATTEMPTS; attempt++) {
    try {
      [treeSize, checkpoint] = await Promise.all([
        store.getTreeSize(),
        store.getCheckpointForCompaction?.(origin) ?? store.getCheckpoint(origin),
      ]);
      // An interrupted batch gets first claim on this tick's budget. Do not even
      // load fresh envelopes until the recovered prefix has a durable checkpoint.
      if (treeSize > (checkpoint?.treeSize ?? 0)) {
        await publish([]);
        if (compactedIds.size >= batchLimit) break;
      }
      const rawUnmerklized = await store.listUnmerklizedReceipts(batchLimit - compactedIds.size);
      // Defense-in-depth: never compact ephemeral sandbox receipts into the production Merkle log.
      unmerklized = rawUnmerklized.filter(
        (item) => item.receipt.upstreamProvider !== SANDBOX_UPSTREAM_PROVIDER,
      );
      if (unmerklized.length) {
        await publish(unmerklized.map((item) => item.receipt));
      } else if (treeSize === 0 && checkpoint === null) {
        signingKeys ??= await resolveSigningKeyMaterial(options.env);
        checkpoint = await publishGenesisCheckpoint({
          store,
          signingKeys,
          origin,
          nowIso: startedAt,
        });
        treeSize = checkpoint.treeSize;
        checkpointUpdated = true;
      }
      break;
    } catch (err) {
      if (!isConcurrentDuplicateLogEntryError(err) || attempt === MAX_COMPACTION_LOG_ATTEMPTS - 1) {
        throw err;
      }
    }
  }

  // 3. Prune receipts older than 7 days to stay cleanly inside D1 Free 5GB
  const retentionCutoffIso = new Date(nowMs - retentionDays * DAY_MS).toISOString();
  const receiptsPruned = await store.pruneExpiredReceipts(retentionCutoffIso);

  // 4. Read the full window independently of the Merkle budget. Custom stores
  //    without a consolidated summary can still supply the individual metrics.
  const since24hIso = new Date(nowMs - DAY_MS).toISOString();
  const [
    windowSummary,
    incidents,
    existingStatusMeta,
    rawCatalogJson,
    rawProviderOutagesJson,
    rawManualPausesJson,
    existingQuarantineJson,
    rawHealthSnapshotJson,
  ] = await Promise.all([
    typeof store.getCompactionWindowSummary24h === 'function'
      ? store.getCompactionWindowSummary24h(since24hIso)
      : Promise.all([
          store.getPassiveMetrics24h(since24hIso),
          store.getHourlyMetrics24h
            ? store
                .getHourlyMetrics24h(since24hIso)
                .catch((): Record<string, readonly HourlyMetricBucket[]> => ({}))
            : Promise.resolve<Record<string, readonly HourlyMetricBucket[]>>({}),
          queryLatestReceiptsByModelFromD1(options.env, since24hIso, startedAt),
        ]).then(([passive, hourly, latestMap]) => ({
          passiveByModel: passive,
          hourlyByModel: hourly,
          latestByModel: Object.fromEntries(latestMap.entries()),
        })),
    store.listIncidents(50, since24hIso),
    loadModelStatusSnapshotWithMeta(options.env.GATEWAY_KV),
    options.preloadedCatalog === undefined
      ? readKvText(options.env.GATEWAY_KV, KV_CATALOG_LIVE_KEY)
      : null,
    options.preloadedOutageProviders === undefined
      ? readKvText(options.env.GATEWAY_KV, KV_PROVIDER_OUTAGES_KEY)
      : null,
    options.preloadedManualPauses === undefined
      ? readKvText(options.env.GATEWAY_KV, KV_PROVIDER_MANUAL_PAUSES_KEY)
      : null,
    readKvText(options.env.GATEWAY_KV, KV_QUARANTINE_INCIDENTS_KEY),
    options.preloadedHealthSnapshot === undefined
      ? readKvText(options.env.GATEWAY_KV, KV_MODELS_HEALTH_KEY)
      : null,
  ]);
  const existingRecords = existingStatusMeta.records;

  // Neon Free scale-to-zero guard: ONLY wake Neon Postgres when `quarantine:incidents:v1` is
  // absent/expired (every 6h, or immediately after a real quarantine insert invalidates KV)
  // or when an explicit test `quarantineIncidentsLoader` is injected.
  const shouldQueryNeonQuarantine =
    Boolean(options.env.GATEWAY_KV) &&
    existingQuarantineJson !== undefined &&
    (typeof options.quarantineIncidentsLoader === 'function' || existingQuarantineJson === null);
  const quarantineResult:
    | {
        readonly ok: true;
        readonly incidents: readonly IncidentRecord[];
        readonly skipped?: boolean;
      }
    | { readonly ok: false } = shouldQueryNeonQuarantine
    ? await loadQuarantineIncidentsForCompaction(options)
    : { ok: true, incidents: [], skipped: true };

  const { passiveByModel, hourlyByModel } = windowSummary;

  // Also index latest receipt per model from the newly compacted batch (covers InMemoryReceiptStore / custom mocks)
  const latestByModel = new Map<string, LatestReceiptSummary>(
    Object.entries(windowSummary.latestByModel),
  );
  for (const item of unmerklized) {
    const r = item.receipt;
    const issuedMs = Date.parse(r.issuedAt);
    if (Number.isFinite(issuedMs) && issuedMs < nowMs - DAY_MS) continue;
    const prev = latestByModel.get(r.modelServed);
    if (!prev || Date.parse(r.issuedAt) > Date.parse(prev.issuedAt)) {
      latestByModel.set(r.modelServed, {
        receiptId: r.receiptId,
        issuedAt: r.issuedAt,
      });
    }
  }

  // 5. Build honest Record<string, ModelStatusRecord> across all curated models.
  //    Read `catalog:live:v2` when fresh before re-fetching external `/models` endpoints so we
  //    respect Cloudflare Workers Free's 50-subrequest limit and preserve filtered counts.
  let catalog = options.preloadedCatalog ?? parseCatalogLiveV2(rawCatalogJson ?? null, nowMs);
  const catalogIsFresh = isCatalogLiveV2Fresh(catalog, nowMs);
  if (!catalogIsFresh && rawCatalogJson !== undefined) {
    const fallbackFetch: FetchLike | undefined =
      options.fetchFn ??
      ((options.env.ENVIRONMENT ?? '').trim().toLowerCase() !== 'test'
        ? (input, init) => globalThis.fetch(input, init)
        : undefined);
    catalog = fallbackFetch
      ? await fetchLightweightLiveCatalogFallback(options.env, fallbackFetch)
      : parseCatalogLiveV2(null);
  }

  const healthSnapshot: ModelHealthSnapshotV1 | null =
    options.preloadedHealthSnapshot !== undefined
      ? options.preloadedHealthSnapshot
      : parseModelsHealthSnapshot(rawHealthSnapshotJson ?? null);

  // Pauses affect availability but must not be interpreted as measured failures.
  const manualPauses = options.preloadedManualPauses ??
    (rawManualPausesJson === undefined ? null : tryParseProviderOutagesV1(rawManualPausesJson, nowMs));
  const excluded = new Set(
    options.preloadedOutageProviders ?? parseActiveProviderOutagesV1(rawProviderOutagesJson ?? null, nowMs),
  );
  for (const provider of manualPauses ?? []) excluded.add(provider);

  const records: Record<string, ModelStatusRecord> = {};
  const stateCounts: Record<VerificationState, number> = {
    'catalog-live': 0,
    'traffic-observed': 0,
    'challenge-verified': 0,
    offline: 0,
  };

  const flaggedIds = [...compactedIds].filter((id) => options.challengeReceiptIds?.has(id));
  const availabilityUnknown =
    rawCatalogJson === undefined ||
    rawProviderOutagesJson === undefined ||
    manualPauses === null ||
    rawHealthSnapshotJson === undefined ||
    (rawHealthSnapshotJson !== null && !healthSnapshot);
  const challenges = await loadCompactionChallenges(
    store,
    // No overwrite is possible while degraded, so a second KV read is unnecessary.
    availabilityUnknown ? undefined : options.env.GATEWAY_KV,
    existingStatusMeta,
    flaggedIds,
    since24hIso,
  ).catch(() => null);

  for (const model of ALL_MODELS) {
    const { liveAvailable, activeProvider, quantization } = resolveModelCatalogState(
      model,
      catalog,
      excluded,
      healthSnapshot?.models[model.id],
    );
    const passive = passiveByModel[model.id] ?? createEmptyPassiveModelMetrics();
    const existing = existingRecords[model.id];
    const latestFromStore = latestByModel.get(model.id);

    const challenge = challenges?.get(model.id);
    let verificationState: VerificationState;
    if (!liveAvailable) {
      verificationState = 'offline';
    } else if (challenge) {
      verificationState = challengeVerificationState(challenge.trustScore, challenge.issuedAt, nowMs);
    } else if (passive.observedCalls24h > 0) {
      verificationState = 'traffic-observed';
    } else {
      verificationState = 'catalog-live';
    }

    // NEVER fabricate 85/100: only genuine active challenge-verified models carry a TrustScore!
    const trustScore: TrustScoreBreakdown | null =
      liveAvailable && challenge?.trustScore
        ? applyHonestStalenessToChallengeScore(
            challenge.trustScore,
            challenge.issuedAt,
            nowMs,
            challenge.evaluatedAtMs,
          )
        : null;

    let latestReceiptId: string | null = null;
    let latestReceiptAt: string | null = null;

    if (latestFromStore) {
      latestReceiptId = latestFromStore.receiptId;
      latestReceiptAt = latestFromStore.issuedAt;
    }
    if (
      challenge &&
      (!latestReceiptAt || Date.parse(challenge.issuedAt) >= Date.parse(latestReceiptAt))
    ) {
      latestReceiptId = challenge.receiptId;
      latestReceiptAt = challenge.issuedAt;
    }
    if (!latestReceiptId && existing?.latestReceiptId && passive.observedCalls24h > 0) {
      latestReceiptId = existing.latestReceiptId;
      latestReceiptAt = existing.latestReceiptAt ?? passive.lastObservedAt;
    }
    if (!latestReceiptAt && passive.lastObservedAt) {
      latestReceiptAt = passive.lastObservedAt;
    }

    const hourly24h = (hourlyByModel[model.id] ?? []).slice(-24);

    const record = ModelStatusRecordSchema.parse({
      modelId: model.id,
      liveAvailable,
      verificationState,
      trustScore,
      passive,
      quantization,
      latestReceiptId,
      latestReceiptAt,
      ...(challenge
        ? {
            challengeReceiptId: challenge.receiptId,
            challengeReceiptAt: challenge.issuedAt,
          }
        : {}),
      activeProvider,
      hourly24h,
    });

    records[model.id] = record;
  }

  // 6. Refresh the two caches independently. Unavailable proof data must never
  //    cause a degraded snapshot to replace the last known status.
  let kvWrites = 0;
  let modelsPublished = 0;
  const kv = options.env.GATEWAY_KV;
  if (kv) {
    const statusWrites =
      challenges === null || availabilityUnknown
        ? Promise.resolve(0)
        : publishModelStatus(kv, store, records, challenges, startedAt, nowMs);

    const nextQuarantineJson =
      quarantineResult.ok && !quarantineResult.skipped
        ? JSON.stringify(quarantineResult.incidents)
        : null;

    if (nextQuarantineJson !== null && existingQuarantineJson !== nextQuarantineJson) {
      try {
        await withinKvDeadline(() => kv.put(KV_QUARANTINE_INCIDENTS_KEY, nextQuarantineJson, {
          expirationTtl: KV_QUARANTINE_INCIDENTS_TTL_SECONDS,
          metadata: { updatedAt: startedAt },
        }));
        kvWrites++;
      } catch {
        // A failed cache refresh must not stall Merkle compaction.
      }
    }
    const published = await statusWrites;
    if (published > 0) modelsPublished = Object.keys(records).length;
    kvWrites += published;
  }

  for (const record of Object.values(records)) stateCounts[record.verificationState]++;
  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    receiptsCompacted: compactedIds.size,
    receiptsPruned,
    treeSize,
    checkpointUpdated,
    checkpoint,
    modelsPublished,
    incidentsObserved: incidents.length,
    kvWrites,
    stateCounts,
  };
}
