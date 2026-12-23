// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  COMBO_MODEL_PREFIX,
  ELITE_MODELS,
  getAliasById,
  getModelById,
  getNeverStopChainForModel,
  isInlineModelChain,
  ModelStatusRecordSchema,
  ModelStatusSnapshotSchema,
  parseInlineModelChain,
  parseModelSlugModifiers,
  resolveModelOrAlias,
  type ModelStatusRecord,
  type ModelStatusSnapshot,
  type ProofTier,
  type QuotaSource,
  type RouteComplexityTier,
  type SemanticAlias,
  type UpstreamProviderId,
  type UpstreamRoute,
  type WiresealModel,
} from '@wireseal/shared';
import type {
  GatewayBindings,
  ProviderCredentialResolver,
  SleepFn,
  UserCombosResolver,
  UserCredentialsListResolver,
} from '../env.js';
import {
  inferProviderFromKeyPrefix,
  resolveAllUserProviderCredentials,
  type AuthenticatedPrincipal,
  type ResolvedProviderCredential,
} from './auth.js';
import {
  isModelLiveAvailable,
  isRouteLiveAvailable,
  readCachedCatalogSyncV2,
  type MultiProviderCatalogSyncResult,
} from './catalog-sync.js';
import { loadUserRoutingPresets } from './combos.js';
import {
  classifyPromptComplexity,
  type PromptComplexityInput,
  type PromptComplexityResult,
} from './complexity-classifier.js';
import {
  acquireQuotaWithCooldowns,
  BALANCE_EXHAUSTED_COOLDOWN_REASON,
  BALANCE_EXHAUSTED_COOLDOWN_SECONDS,
  getActiveProviderCooldowns,
  PARTIAL_BALANCE_COOLDOWN_REASON,
  PARTIAL_BALANCE_COOLDOWN_SECONDS,
  releaseQuotaLease,
  setProviderCooldown,
  type AcquireQuotaInput,
  type AcquireQuotaResult,
  type CooldownRecord,
} from './quota-do.js';
import {
  DEFAULT_UPSTREAM_TTFB_TIMEOUT_MS,
  dispatchToUpstream,
  REASONING_UPSTREAM_TTFB_TIMEOUT_MS,
  UpstreamHttpError,
  type NormalizedChatRequest,
  type UpstreamInvocationResult,
} from './upstreams/index.js';

export const KV_MODELS_STATUS_KEY = 'models:status:latest';
export const MODEL_STATUS_ISOLATE_TTL_MS = 15_000;
export const FAILOVER_UPSTREAM_STATUSES = new Set([402, 408, 429, 502, 503]);
const RETRYABLE_UPSTREAM_STATUSES = FAILOVER_UPSTREAM_STATUSES;
/**
 * Provider-specific 4xx rejections that fail over cleanly to the next candidate route/model
 * when another candidate exists, WITHOUT writing a global key-wide DO cooldown.
 */
export const ROUTE_FAILOVER_4XX_STATUSES = new Set([400, 401, 403, 404, 413, 422]);

const NON_ZERO_BALANCE_402_REGEX =
  /balance\s*(?:of\s*|is\s*|:\s*)?\$?0?\.[0-9]*[1-9]|more than your balance|needs about \$/i;
const EXPLICIT_ZERO_BALANCE_402_REGEX =
  /balance\s*(?:of\s*|is\s*|:\s*)?\$?0(?:\.0+)?(?!(?:\.\d|\d))/i;

function isPollinationsHighCostPartialBalance402(
  candidate: RouteCandidate,
  err: UpstreamHttpError,
): boolean {
  if (candidate.route.provider !== 'pollinations-byop' || err.status !== 402) {
    return false;
  }
  const outputPrice = candidate.model.estimatedListPricePer1M?.output ?? 0;
  if (outputPrice < 5) {
    return false;
  }
  if (EXPLICIT_ZERO_BALANCE_402_REGEX.test(err.message)) {
    return false;
  }
  return NON_ZERO_BALANCE_402_REGEX.test(err.message);
}

function isBalanceCooldownReason(reason: string): boolean {
  return (
    reason === BALANCE_EXHAUSTED_COOLDOWN_REASON ||
    reason === PARTIAL_BALANCE_COOLDOWN_REASON
  );
}

function buildCooldownExhaustedError(
  subject: string,
  minCooldownSeconds: number | null,
  reasons: ReadonlySet<string>,
): RouteResolutionError {
  const retryAfter = minCooldownSeconds ?? 30;
  const hasBalance = [...reasons].some(isBalanceCooldownReason);
  const hasNonBalance = [...reasons].some((r) => !isBalanceCooldownReason(r));

  if (hasBalance && !hasNonBalance) {
    return new RouteResolutionError({
      status: 402,
      code: 'all_provider_routes_balance_exhausted',
      message: `All connected routes for ${subject} are in 402 balance-exhausted cooldown. Retry after ${retryAfter}s or top up / clear cooldown.`,
      retryAfterSeconds: retryAfter,
    });
  }
  if (hasBalance && hasNonBalance) {
    return new RouteResolutionError({
      status: 429,
      code: 'all_provider_routes_rate_limited',
      message: `All connected routes for ${subject} are in 429/402 cooldown. Retry after ${retryAfter}s.`,
      retryAfterSeconds: retryAfter,
    });
  }
  return new RouteResolutionError({
    status: 429,
    code: 'all_provider_routes_rate_limited',
    message: `All connected routes for ${subject} are in 429 cooldown. Retry after ${retryAfter}s.`,
    retryAfterSeconds: retryAfter,
  });
}

/**
 * Parses `X-Wireseal-Never-Stop` header (`true` or `1`, case-insensitive).
 */
export function isNeverStopHeaderEnabled(value: string | null | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === 'true' || normalized === '1';
}

function classifyFailoverReason(err: UpstreamHttpError): string {
  if (err.status === 402) {
    return BALANCE_EXHAUSTED_COOLDOWN_REASON;
  }
  if (err.status === 408) {
    return 'upstream_408_timeout';
  }
  if (err.status === 429) {
    return 'upstream_429_rate_limited';
  }
  if (err.status === 400) {
    return 'upstream_400_provider_rejected';
  }
  if (err.status === 401) {
    return 'upstream_401_key_invalid';
  }
  if (err.status === 403) {
    return 'upstream_403_forbidden';
  }
  if (err.status === 404) {
    return 'upstream_404_route_unavailable';
  }
  if (err.status === 413) {
    return 'upstream_413_payload_too_large';
  }
  if (err.status === 422) {
    return 'upstream_422_provider_rejected';
  }
  if (err.code === 'upstream_ttfb_timeout') {
    return 'upstream_timeout';
  }
  if (err.status >= 500) {
    return 'upstream_5xx';
  }
  return `upstream_${err.status}`;
}

export class RouteResolutionError extends Error {
  readonly status: 401 | 402 | 403 | 404 | 422 | 429 | 503;
  readonly code: string;
  readonly retryAfterSeconds: number | null;

  constructor(options: {
    status: 401 | 402 | 403 | 404 | 422 | 429 | 503;
    code: string;
    message: string;
    retryAfterSeconds?: number | null;
  }) {
    super(options.message);
    this.name = 'RouteResolutionError';
    this.status = options.status;
    this.code = options.code;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
  }
}

export interface RouteCandidate {
  readonly model: WiresealModel;
  readonly route: UpstreamRoute;
  readonly keyLabel: string;
  readonly quotaSource: QuotaSource;
  readonly apiKey: string;
  readonly proofTier: ProofTier;
  readonly isFallbackModel: boolean;
}

export interface RoutedExecutionResult {
  readonly requestedModelId: string;
  readonly servedModelId: string;
  readonly candidate: RouteCandidate;
  readonly upstream: UpstreamInvocationResult;
  readonly failoverCount: number;
  readonly failoverReason?: string;
  readonly attemptedProviders: readonly string[];
  readonly routeTier?: RouteComplexityTier;
  readonly routeReason?: string;
  readonly comboSlug?: string;
  readonly neverStop?: boolean;
  readonly queuedMs: number;
}

export interface NormalizedModelStatusEntry {
  readonly modelId: string;
  readonly proofTier: ProofTier;
  readonly isQuarantined: boolean;
  readonly quarantinedProviders: readonly string[];
  readonly liveAvailable: boolean | null;
  readonly v3Record?: ModelStatusRecord;
  readonly legacySnapshot?: ModelStatusSnapshot;
}

export interface UnifiedModelStatusSnapshot {
  readonly entries: Map<string, NormalizedModelStatusEntry>;
  readonly updatedAtMs: number | null;
  readonly newestEntryTimestampMs: number | null;
}

interface IsolateModelStatusCacheEntry {
  readonly snapshot: UnifiedModelStatusSnapshot;
  readonly cachedAtMs: number;
}

const modelStatusIsolateCache = new Map<string, IsolateModelStatusCacheEntry>();

export function resetModelStatusCacheForTests(): void {
  modelStatusIsolateCache.clear();
}

function parseIsoTimestampMs(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function extractRootUpdatedAtMs(raw: unknown): number | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  return parseIsoTimestampMs(obj.updatedAt ?? obj.updated_at);
}

function extractKvStatusItems(raw: unknown): unknown[] {
  if (!raw || typeof raw !== 'object') return [];
  if (Array.isArray(raw)) return raw;
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.snapshots)) return obj.snapshots;
  if (Array.isArray(obj.data)) return obj.data;
  if (obj.models && typeof obj.models === 'object' && !Array.isArray(obj.models)) {
    return Object.values(obj.models as Record<string, unknown>);
  }
  return Object.values(obj);
}

/**
 * Loads `models:status:latest` from `GATEWAY_KV` with a 15s per-isolate memory cache
 * (eliminating 26x Zod parses on every request) while capturing root `updatedAt` and
 * newest entry timestamps for freshness enforcement.
 */
export async function loadUnifiedModelStatusSnapshot(
  env: GatewayBindings,
  nowMs = Date.now(),
): Promise<UnifiedModelStatusSnapshot> {
  if (!env.GATEWAY_KV) {
    return { entries: new Map(), updatedAtMs: null, newestEntryTimestampMs: null };
  }

  const cacheScope = env.WIRESEAL_ORIGIN?.trim() || 'default';
  const cached = modelStatusIsolateCache.get(cacheScope);
  if (
    cached &&
    nowMs >= cached.cachedAtMs &&
    nowMs - cached.cachedAtMs < MODEL_STATUS_ISOLATE_TTL_MS
  ) {
    return cached.snapshot;
  }

  const result = new Map<string, NormalizedModelStatusEntry>();
  let raw: unknown;
  try {
    raw = await env.GATEWAY_KV.get(KV_MODELS_STATUS_KEY, 'json');
  } catch {
    return { entries: result, updatedAtMs: null, newestEntryTimestampMs: null };
  }

  const updatedAtMs = extractRootUpdatedAtMs(raw);
  let newestEntryTimestampMs: number | null = null;
  const considerTimestamp = (ts: string | null | undefined) => {
    const ms = parseIsoTimestampMs(ts);
    if (ms !== null && (newestEntryTimestampMs === null || ms > newestEntryTimestampMs)) {
      newestEntryTimestampMs = ms;
    }
  };

  for (const item of extractKvStatusItems(raw)) {
    if (!item || typeof item !== 'object') continue;

    const v3 = ModelStatusRecordSchema.safeParse(item);
    if (v3.success) {
      considerTimestamp(v3.data.latestReceiptAt);
      considerTimestamp(v3.data.passive.lastObservedAt);
      considerTimestamp(v3.data.quantization?.updatedAt);
      result.set(v3.data.modelId, {
        modelId: v3.data.modelId,
        proofTier: v3.data.trustScore?.proofTier ?? 'T1-Audited',
        isQuarantined: v3.data.trustScore?.status === 'quarantined',
        quarantinedProviders: [],
        liveAvailable: v3.data.liveAvailable && v3.data.verificationState !== 'offline',
        v3Record: v3.data,
      });
      continue;
    }

    const legacy = ModelStatusSnapshotSchema.safeParse(item);
    if (legacy.success) {
      considerTimestamp(legacy.data.lastProbedAt);
      result.set(legacy.data.modelId, {
        modelId: legacy.data.modelId,
        proofTier: legacy.data.proofTier,
        isQuarantined: legacy.data.status === 'quarantined',
        quarantinedProviders: legacy.data.quarantinedProviders,
        liveAvailable: null,
        legacySnapshot: legacy.data,
      });
    }
  }

  const snapshot: UnifiedModelStatusSnapshot = {
    entries: result,
    updatedAtMs,
    newestEntryTimestampMs,
  };

  // Never negative-cache empty/absent KV snapshots
  if (result.size > 0) {
    modelStatusIsolateCache.set(cacheScope, { snapshot, cachedAtMs: nowMs });
  } else {
    modelStatusIsolateCache.delete(cacheScope);
  }

  return snapshot;
}

/**
 * Loads `models:status:latest` from `GATEWAY_KV` supporting BOTH V3.0 `ModelStatusRecord`
 * and legacy V1/V2 `ModelStatusSnapshot` entries seamlessly (cached 15s per isolate).
 */
export async function loadUnifiedModelStatusMap(
  env: GatewayBindings,
  nowMs = Date.now(),
): Promise<Map<string, NormalizedModelStatusEntry>> {
  const snapshot = await loadUnifiedModelStatusSnapshot(env, nowMs);
  return snapshot.entries;
}

/**
 * Backward-compatible loader returning legacy `ModelStatusSnapshot` entries when present.
 */
export async function loadModelStatusMap(
  env: GatewayBindings,
): Promise<Map<string, ModelStatusSnapshot>> {
  const unified = await loadUnifiedModelStatusMap(env);
  const out = new Map<string, ModelStatusSnapshot>();
  for (const [id, entry] of unified.entries()) {
    if (entry.legacySnapshot) {
      out.set(id, entry.legacySnapshot);
    }
  }
  return out;
}

function isRouteQuarantined(
  status: NormalizedModelStatusEntry | undefined,
  provider: UpstreamProviderId,
): boolean {
  if (!status) return false;
  if (status.isQuarantined) return true;
  return status.quarantinedProviders.includes(provider);
}

function isModelMarkedOffline(
  model: WiresealModel,
  status: NormalizedModelStatusEntry | undefined,
  cachedCatalog: MultiProviderCatalogSyncResult | null,
): boolean {
  if (status && status.liveAvailable === false) {
    return true;
  }
  if (cachedCatalog && !isModelLiveAvailable(model, cachedCatalog)) {
    return true;
  }
  return false;
}

function cooldownKey(provider: string, keyLabel: string): string {
  return `${provider}:${keyLabel}`;
}

/**
 * Ordered multi-pool / high-headroom fast models preferred for `trivial` boilerplate turns
 * on `wireseal/never-stop`, `wireseal/auto-code`, and `wireseal/auto` so scarce single-pool
 * Pollinations starter Pollen is reserved for `standard` / `frontier` turns.
 */
const NEVER_STOP_TRIVIAL_OFFLOAD_MODELS: readonly string[] = [
  'qwen/qwen3.8-27b',
  'google/gemma-4-31b-it:free',
  'nvidia/nemotron-3.5-lightning:free',
  'google/gemini-3.8-flash',
];

function deprioritizeProviders(
  candidates: readonly RouteCandidate[],
  deprioritizedProviders: ReadonlySet<UpstreamProviderId>,
): RouteCandidate[] {
  if (candidates.length <= 1 || deprioritizedProviders.size === 0) {
    return [...candidates];
  }
  const preferred: RouteCandidate[] = [];
  const deferred: RouteCandidate[] = [];
  for (const candidate of candidates) {
    if (deprioritizedProviders.has(candidate.route.provider)) {
      deferred.push(candidate);
    } else {
      preferred.push(candidate);
    }
  }
  return [...preferred, ...deferred];
}

const PROVIDER_STATIC_SPEED_RANK: Partial<Record<UpstreamProviderId, number>> = {
  groq: 1,
  sambanova: 2,
  'cloudflare-workers-ai': 3,
  'google-ai-studio': 4,
  openrouter: 5,
  requesty: 6,
  'z-ai': 7,
  'nvidia-nim': 8,
  'kilo-gateway': 9,
  cohere: 10,
  modelscope: 11,
  'pollinations-byop': 12,
};

const TRIVIAL_BOOST_MODELS = new Set<string>([
  'qwen/qwen3.8-27b',
  'scaledown/toolcall:free',
  'qwen/qwen4-35b-a3b',
  'google/gemma-4-31b-it:free',
  'google/gemini-3.8-flash',
]);

const STANDARD_BOOST_MODELS = new Set<string>([
  'z-ai/glm-5.3:free',
  'openai/gpt-6.1-sol',
  'deepseek/deepseek-v4-pro',
  'prime-intellect/intellect-4:free',
  'google/gemini-4-hydrogen',
]);

const FRONTIER_BOOST_MODELS = new Set<string>([
  'openai/gpt-6.2-astra',
  'openai/gpt-6.2-sol',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'x-ai/grok-4.7',
  'google/gemini-helium',
]);

const AUTO_CODE_TRIVIAL_MODELS = new Set<string>([
  'qwen/qwen3.8-27b',
  'scaledown/toolcall:free',
  'qwen/qwen4-35b-a3b',
  'google/gemma-4-31b-it:free',
  'google/gemini-3.8-flash',
  'deepseek/deepseek-v4.1-flash-1017',
]);

const AUTO_CODE_STANDARD_MODELS = new Set<string>([
  'z-ai/glm-5.3:free',
  'openai/gpt-6.1-sol',
  'deepseek/deepseek-v4-pro',
  'deepseek/deepseek-v4.1-flash-1017',
  'prime-intellect/intellect-4:free',
]);

const AUTO_CODE_FRONTIER_MODELS = new Set<string>([
  'openai/gpt-6.2-astra',
  'openai/gpt-6.2-sol',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'z-ai/glm-5.3:free',
  'google/gemini-helium',
]);

const MAX_MICRO_QUEUE_MS = 4_000;
const MICRO_QUEUE_MAX_RETRY_AFTER_SECONDS = 4;
const MICRO_QUEUE_JITTER_MS = 100;

const defaultSleepImpl: SleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function computeMicroQueueWaitMs(waitSeconds: number): number {
  const clampedSec = Math.max(0, Math.min(MICRO_QUEUE_MAX_RETRY_AFTER_SECONDS, waitSeconds));
  const rawMs = Math.round(clampedSec * 1000) + MICRO_QUEUE_JITTER_MS;
  return Math.max(100, Math.min(MAX_MICRO_QUEUE_MS, rawMs));
}

function sortProviderRoutesByFastest(candidates: readonly RouteCandidate[]): RouteCandidate[] {
  if (candidates.length <= 1) return [...candidates];
  return [...candidates].sort((a, b) => {
    const aProv = PROVIDER_STATIC_SPEED_RANK[a.route.provider] ?? 99;
    const bProv = PROVIDER_STATIC_SPEED_RANK[b.route.provider] ?? 99;
    if (aProv !== bProv) {
      return aProv - bProv;
    }
    return a.route.priority - b.route.priority;
  });
}

function computeLiveLatencyBonus(
  aliasId: string,
  status: NormalizedModelStatusEntry | undefined,
): number {
  const passive = status?.v3Record?.passive;
  if (!passive || passive.observedCalls24h < 3) {
    return 0;
  }
  if (
    aliasId !== 'wireseal/fast' &&
    aliasId !== 'wireseal/subagent' &&
    aliasId !== 'wireseal/auto' &&
    aliasId !== 'wireseal/auto-code'
  ) {
    return 0;
  }

  let delta = 0;
  const successRate = Math.min(1, Math.max(0, passive.successCount24h / passive.observedCalls24h));
  const modelMatchRate =
    passive.modelMatchPct !== null ? Math.min(1, Math.max(0, passive.modelMatchPct / 100)) : 1;

  if (aliasId === 'wireseal/fast') {
    if (passive.p50TtftMs !== null && Number.isFinite(passive.p50TtftMs)) {
      if (passive.p50TtftMs <= 300) delta += 18;
      else if (passive.p50TtftMs <= 600) delta += 12;
      else if (passive.p50TtftMs <= 1200) delta += 5;
      else if (passive.p50TtftMs >= 3000) delta -= 18;
      else if (passive.p50TtftMs >= 2000) delta -= 10;
    }
    if (passive.p50TokPerSec !== null && Number.isFinite(passive.p50TokPerSec)) {
      delta += Math.min(15, passive.p50TokPerSec / 30);
    }
    if (successRate < 0.9) {
      delta -= (1 - successRate) * 40;
    }
    if (modelMatchRate < 0.95) {
      delta -= (1 - modelMatchRate) * 30;
    }
  } else {
    if (passive.p50TtftMs !== null && Number.isFinite(passive.p50TtftMs)) {
      if (passive.p50TtftMs <= 400) delta += 6;
      else if (passive.p50TtftMs <= 800) delta += 3;
      else if (passive.p50TtftMs >= 3500) delta -= 8;
      else if (passive.p50TtftMs >= 2000) delta -= 4;
    }
    if (passive.p50TokPerSec !== null && Number.isFinite(passive.p50TokPerSec)) {
      delta += Math.min(5, passive.p50TokPerSec / 60);
    }
    if (successRate < 0.9) {
      delta -= (1 - successRate) * 25;
    }
    if (modelMatchRate < 0.95) {
      delta -= (1 - modelMatchRate) * 25;
    }
  }

  return delta;
}

function scoreModelForSemanticAlias(
  model: WiresealModel,
  alias: SemanticAlias,
  status?: NormalizedModelStatusEntry,
  complexity?: PromptComplexityResult,
): number {
  const isTarget = model.id === alias.targetModelId;
  const flagshipBonus = model.isFlagship ? 3 : 0;
  const liveBonus = computeLiveLatencyBonus(alias.id, status);
  const visionBoost = complexity?.requiresVision ? (model.supportsVision ? 500 : -500) : 0;

  switch (alias.id) {
    case 'wireseal/never-stop': {
      const cascade = [alias.targetModelId, ...alias.fallbackModelIds];
      const cascadeIdx = cascade.indexOf(model.id);

      if (cascadeIdx !== -1) {
        return 1000 - cascadeIdx * 30 + visionBoost;
      }
      return (
        200 +
        (model.isFlagship ? 30 : 0) +
        (model.scores.reasoning + model.scores.coding) * 0.5 +
        visionBoost
      );
    }
    case 'wireseal/auto-code': {
      let tierBoost = 0;
      if (complexity) {
        if (complexity.tier === 'trivial') {
          tierBoost =
            (AUTO_CODE_TRIVIAL_MODELS.has(model.id) ? 60 : 0) +
            model.scores.speed * 0.45 +
            model.scores.coding * 0.45 +
            Math.min(20, model.typicalTokPerSec / 25);
        } else if (complexity.tier === 'standard') {
          tierBoost =
            (AUTO_CODE_STANDARD_MODELS.has(model.id) ? 55 : 0) +
            (model.category === 'coding' ? 20 : 0) +
            model.scores.coding * 0.8 +
            model.scores.reasoning * 0.2;
        } else {
          // frontier
          tierBoost =
            (AUTO_CODE_FRONTIER_MODELS.has(model.id) ? 65 : 0) +
            (model.category === 'coding' ? 15 : 0) +
            (model.isFlagship ? 10 : 0) +
            model.scores.coding * 0.65 +
            model.scores.reasoning * 0.4;
        }
        return tierBoost + visionBoost + liveBonus;
      }
      return (
        (model.category === 'coding' ? 22 : 0) +
        model.scores.coding * 0.85 +
        model.scores.reasoning * 0.15 +
        (isTarget ? 4 : 0) +
        flagshipBonus +
        liveBonus
      );
    }
    case 'wireseal/coding':
      return (
        (model.category === 'coding' ? 20 : 0) +
        model.scores.coding +
        (isTarget ? 2 : 0) +
        flagshipBonus
      );
    case 'wireseal/reasoning':
      return (
        (model.category === 'reasoning' ? 20 : 0) +
        model.scores.reasoning +
        (isTarget ? 2 : 0) +
        flagshipBonus
      );
    case 'wireseal/vision':
      return (
        (model.category === 'vision' ? 15 : 0) +
        (model.scores.reasoning + model.scores.coding) / 2 +
        (isTarget ? 5 : 0) +
        flagshipBonus
      );
    case 'wireseal/subagent':
      return (
        (model.isSubagent ? 28 : 0) +
        (model.supportsTools ? 12 : -25) +
        model.scores.speed * 0.5 +
        model.scores.coding * 0.35 +
        model.scores.reasoning * 0.15 +
        Math.min(18, model.typicalTokPerSec / 25) +
        (isTarget ? 6 : 0) +
        liveBonus
      );
    case 'wireseal/fast':
      return (
        (model.category === 'fast' ? 10 : 0) +
        model.scores.speed +
        Math.min(25, model.typicalTokPerSec / 20) +
        (isTarget ? 5 : 0) +
        liveBonus
      );
    case 'wireseal/flagship':
      return (
        (model.isFlagship ? 25 : 0) +
        (model.scores.reasoning + model.scores.coding) / 2 +
        (isTarget ? 4 : 0)
      );
    case 'wireseal/auto':
    default: {
      const baseAutoScore =
        (model.isFlagship ? 15 : 0) +
        model.scores.reasoning * 0.45 +
        model.scores.coding * 0.45 +
        model.scores.speed * 0.1 +
        (isTarget ? 4 : 0) +
        liveBonus;

      if (complexity) {
        let tierBoost = 0;
        if (complexity.tier === 'trivial') {
          tierBoost = TRIVIAL_BOOST_MODELS.has(model.id) ? 65 : 0;
        } else if (complexity.tier === 'standard') {
          tierBoost = STANDARD_BOOST_MODELS.has(model.id) ? 55 : 0;
        } else {
          // frontier
          tierBoost = FRONTIER_BOOST_MODELS.has(model.id) ? 65 : 0;
        }
        return baseAutoScore + tierBoost + visionBoost;
      }
      return baseAutoScore;
    }
  }
}

function expandCandidatesForModel(options: {
  readonly model: WiresealModel;
  readonly status: NormalizedModelStatusEntry | undefined;
  readonly cachedCatalog: MultiProviderCatalogSyncResult | null;
  readonly userCreds: ReadonlyMap<UpstreamProviderId, ResolvedProviderCredential[]>;
  readonly cooldownMap: ReadonlyMap<string, CooldownRecord>;
  readonly preferredProvider: UpstreamProviderId | undefined;
  readonly restrictProvider?: UpstreamProviderId;
  readonly zdrOnly: boolean;
  readonly isFallbackModel: boolean;
  readonly ignoreCooldowns?: boolean;
  readonly skipBalanceExhaustedCooldowns?: boolean;
}): {
  readonly candidates: RouteCandidate[];
  readonly skippedQuarantined: boolean;
  readonly skippedZdr: boolean;
  readonly skippedOffline: boolean;
  readonly skippedCooldown: boolean;
  readonly skippedCooldownReasons: readonly string[];
  readonly minCooldownSeconds: number | null;
  readonly missingCredential: boolean;
} {
  const {
    model,
    status,
    cachedCatalog,
    userCreds,
    cooldownMap,
    preferredProvider,
    restrictProvider,
    zdrOnly,
    isFallbackModel,
    ignoreCooldowns,
    skipBalanceExhaustedCooldowns,
  } = options;

  const candidates: RouteCandidate[] = [];
  let skippedQuarantined = false;
  let skippedZdr = false;
  let skippedOffline = false;
  let skippedCooldown = false;
  const skippedCooldownReasons: string[] = [];
  let minCooldownSeconds: number | null = null;
  let missingCredential = false;

  if (isModelMarkedOffline(model, status, cachedCatalog)) {
    return {
      candidates,
      skippedQuarantined: false,
      skippedZdr: false,
      skippedOffline: true,
      skippedCooldown: false,
      skippedCooldownReasons,
      minCooldownSeconds: null,
      missingCredential: false,
    };
  }

  const baseRoutes = restrictProvider
    ? model.routes.filter((r) => r.provider === restrictProvider)
    : model.routes;

  const sortedRoutes = [...baseRoutes].sort((a, b) => {
    if (preferredProvider) {
      if (a.provider === preferredProvider && b.provider !== preferredProvider) return -1;
      if (b.provider === preferredProvider && a.provider !== preferredProvider) return 1;
    }
    return a.priority - b.priority;
  });

  const proofTier: ProofTier = status?.proofTier ?? 'T1-Audited';
  const isHighCostModel = (model.estimatedListPricePer1M?.output ?? 0) >= 5;

  for (const route of sortedRoutes) {
    if (zdrOnly && route.privacyPolicy !== 'zdr') {
      skippedZdr = true;
      continue;
    }

    if (isRouteQuarantined(status, route.provider)) {
      skippedQuarantined = true;
      continue;
    }

    if (cachedCatalog && !isRouteLiveAvailable(route, cachedCatalog)) {
      skippedOffline = true;
      continue;
    }

    const creds = userCreds.get(route.provider);
    if (!creds || creds.length === 0) {
      missingCredential = true;
      continue;
    }

    for (const cred of creds) {
      const cd = cooldownMap.get(cooldownKey(route.provider, cred.keyLabel));
      // Scoped Pollinations partial-balance cooldown: only blocks high-cost flagships ($5+/M out),
      // keeping cheap Pollinations models usable when non-zero Pollen remains!
      const cooldownApplies =
        cd !== undefined &&
        (cd.reason !== PARTIAL_BALANCE_COOLDOWN_REASON || isHighCostModel);
      const blockedByCooldown =
        cooldownApplies &&
        (!ignoreCooldowns ||
          (skipBalanceExhaustedCooldowns === true && isBalanceCooldownReason(cd.reason)));
      if (blockedByCooldown) {
        skippedCooldown = true;
        skippedCooldownReasons.push(cd.reason);
        minCooldownSeconds =
          minCooldownSeconds === null
            ? cd.remainingSeconds
            : Math.min(minCooldownSeconds, cd.remainingSeconds);
        continue;
      }

      candidates.push({
        model,
        route,
        keyLabel: cred.keyLabel,
        quotaSource: cred.quotaSource,
        apiKey: cred.apiKey,
        proofTier,
        isFallbackModel,
      });
    }
  }

  return {
    candidates,
    skippedQuarantined,
    skippedZdr,
    skippedOffline,
    skippedCooldown,
    skippedCooldownReasons,
    minCooldownSeconds,
    missingCredential,
  };
}

export interface RoutePlan {
  readonly requestedModelId: string;
  readonly targetModel: WiresealModel;
  readonly isSemanticAlias: boolean;
  readonly allowFallback: boolean;
  readonly neverStop?: boolean;
  readonly zdrOnly: boolean;
  readonly candidates: readonly RouteCandidate[];
  /** V3.2 transparent micro-router complexity tier (populated for wireseal/auto, wireseal/auto-code & wireseal/never-stop). */
  readonly routeTier?: RouteComplexityTier;
  readonly routeReason?: string;
  /** V3.2 user custom combo slug (populated for wireseal/combo/<slug>). */
  readonly comboSlug?: string;
  /** V3.2 bounded pre-dispatch wait (<=4000ms) when all candidate keys have cooldown <=4s. */
  readonly preQueueWaitMs?: number;
  /** Populated when `quotaInput` is supplied to `planRouteExecution` (coalesced 1-RPC acquire+cooldowns). */
  readonly quotaLease?: Extract<AcquireQuotaResult, { readonly allowed: true }>;
}

/**
 * OmniRoute-in-the-Cloud Route Planner (V3.2):
 * - Parses slug modifiers (`:zdr`, `:fast`, `:fallback`) via `parseModelSlugModifiers`.
 * - Resolves user-owned custom failover combos (`wireseal/combo/<slug>`) via KV + Neon Postgres.
 * - Classifies prompt complexity (`trivial` | `standard` | `frontier`) strictly for
 *   `wireseal/auto` and `wireseal/auto-code` — NEVER overriding pinned canonical models.
 * - Coalesces `acquireQuotaWithCooldowns` into the single pre-upstream `Promise.all` (2 -> 1 DO RPC).
 * - Fail-closed `ZDR-Only`: returns HTTP 422 (`code: 'zdr_route_unavailable'`) when zero ZDR routes exist.
 * - Smart Micro-Queue (`<=4s`): when all candidate keys are in short cooldown (`<=4s`), attaches
 *   a bounded `preQueueWaitMs` so `executeRoutedInference` waits once instead of failing immediately.
 */
export async function planRouteExecution(options: {
  readonly requestedModel: string;
  readonly allowFallback: boolean;
  readonly neverStop?: boolean;
  readonly principal: AuthenticatedPrincipal;
  readonly env: GatewayBindings;
  readonly nowMs?: number;
  readonly complexityInput?: PromptComplexityInput;
  readonly quotaInput?: Omit<AcquireQuotaInput, 'modelId'> & { readonly modelId?: string };
  readonly onBackgroundWrite?: (promise: Promise<unknown>) => void;
  readonly resolveProviderCredential?: ProviderCredentialResolver;
  readonly resolveUserCredentials?: UserCredentialsListResolver;
  readonly resolveUserCombos?: UserCombosResolver;
}): Promise<RoutePlan> {
  const nowMs = options.nowMs ?? Date.now();
  const parsedSlug = parseModelSlugModifiers(options.requestedModel);
  const inlineChain = isInlineModelChain(options.requestedModel)
    ? parseInlineModelChain(options.requestedModel)
    : null;

  if (inlineChain) {
    if (inlineChain.exceedsMaxSteps) {
      throw new RouteResolutionError({
        status: 422,
        code: 'invalid_model_chain',
        message: 'Inline failover model chains support at most 8 ordered models.',
      });
    }
    if (inlineChain.invalidStep || inlineChain.steps.length < 2) {
      throw new RouteResolutionError({
        status: 404,
        code: 'model_not_found',
        message: `Unknown model "${inlineChain.invalidStep ?? options.requestedModel}" in inline failover chain. Provide 2–8 valid curated model IDs separated by commas.`,
      });
    }
  }

  const effectiveZdrOnly =
    options.principal.zdrOnly ||
    parsedSlug.modifiers.zdr ||
    Boolean(inlineChain?.modifiers.zdr);
  const effectiveAllowFallback =
    options.allowFallback ||
    parsedSlug.modifiers.fallback ||
    Boolean(inlineChain?.modifiers.fallback);
  const preferFast = parsedSlug.modifiers.fast || Boolean(inlineChain?.modifiers.fast);

  const isComboAttempt =
    !inlineChain &&
    (parsedSlug.comboSlug !== null || parsedSlug.baseModelId.startsWith(COMBO_MODEL_PREFIX));

  const alias = !inlineChain && !isComboAttempt ? getAliasById(parsedSlug.baseModelId) : undefined;
  const resolved =
    !inlineChain && !isComboAttempt ? resolveModelOrAlias(parsedSlug.raw) : null;
  const effectiveNeverStop =
    Boolean(options.neverStop) ||
    parsedSlug.modifiers.neverStop ||
    Boolean(inlineChain?.modifiers.neverStop) ||
    alias?.id === 'wireseal/never-stop';

  if (!inlineChain && !isComboAttempt && !resolved) {
    throw new RouteResolutionError({
      status: 404,
      code: 'model_not_found',
      message: `Unknown model "${options.requestedModel}". Query GET /v1/models?include_byok=true for available curated models and semantic aliases.`,
    });
  }

  if (isComboAttempt && (!parsedSlug.comboSlug || options.principal.isPlayground)) {
    throw new RouteResolutionError({
      status: 404,
      code: 'combo_not_found',
      message: `Custom routing combo "${options.requestedModel}" was not found for this account.`,
    });
  }

  const sortedPrimaryRoutes = inlineChain
    ? [...inlineChain.steps[0]!.model.routes].sort((a, b) => a.priority - b.priority)
    : resolved
      ? [...resolved.model.routes].sort((a, b) => a.priority - b.priority)
      : [];
  const defaultStatelessProvider =
    options.principal.preferredProvider ??
    inferProviderFromKeyPrefix(
      options.principal.statelessProviderKey,
      sortedPrimaryRoutes.length > 0
        ? new Set(sortedPrimaryRoutes.map((r) => r.provider))
        : undefined,
    ) ??
    inferProviderFromKeyPrefix(options.principal.statelessProviderKey) ??
    sortedPrimaryRoutes[0]?.provider;

  // Skip Postgres/KV credential vault fetch entirely when stateless X-Provider-Key already satisfies a pinned model!
  const skipVaultLookup =
    !inlineChain &&
    !isComboAttempt &&
    !alias &&
    !effectiveAllowFallback &&
    !effectiveNeverStop &&
    Boolean(options.principal.statelessProviderKey) &&
    Boolean(defaultStatelessProvider) &&
    Boolean(
      resolved?.model.routes.some(
        (r) => r.provider === defaultStatelessProvider && (!effectiveZdrOnly || r.privacyPolicy === 'zdr'),
      ),
    );

  const [statusMap, cachedCatalog, userCreds, doResult, userCombos] = await Promise.all([
    loadUnifiedModelStatusMap(options.env, nowMs),
    readCachedCatalogSyncV2(options.env, nowMs),
    resolveAllUserProviderCredentials({
      principal: options.principal,
      env: options.env,
      nowMs,
      defaultStatelessProvider,
      skipVaultLookup,
      onBackgroundWrite: options.onBackgroundWrite,
      runtimeResolver: options.resolveProviderCredential,
      runtimeListResolver: options.resolveUserCredentials,
    }),
    options.quotaInput
      ? acquireQuotaWithCooldowns(options.env, {
          ...options.quotaInput,
          modelId: options.quotaInput.modelId ?? resolved?.model.id ?? parsedSlug.baseModelId,
        }).then((res) => ({ kind: 'coalesced' as const, res }))
      : getActiveProviderCooldowns(options.env, {
          userId: options.principal.userId,
          nowMs,
        }).then((activeCooldowns) => ({ kind: 'cooldowns-only' as const, activeCooldowns })),
    isComboAttempt && parsedSlug.comboSlug
      ? loadUserRoutingPresets({
          userId: options.principal.userId,
          env: options.env,
          nowMs,
          onBackgroundWrite: options.onBackgroundWrite,
          runtimeResolver: options.resolveUserCombos,
        })
      : Promise.resolve(null),
  ]);

  let acquiredLease: Extract<AcquireQuotaResult, { readonly allowed: true }> | undefined;
  let activeCooldowns: readonly CooldownRecord[];
  if (doResult.kind === 'coalesced') {
    if (!doResult.res.lease.allowed) {
      throw new RouteResolutionError({
        status: 429,
        code: doResult.res.lease.reason,
        message: `Quota exceeded (${doResult.res.lease.reason}). Retry after ${doResult.res.lease.retryAfterSeconds}s.`,
        retryAfterSeconds: doResult.res.lease.retryAfterSeconds,
      });
    }
    acquiredLease = doResult.res.lease;
    activeCooldowns = doResult.res.activeCooldowns;
  } else {
    activeCooldowns = doResult.activeCooldowns;
  }

  const releaseAcquiredLeaseOnAbort = (): void => {
    if (!acquiredLease) return;
    const rel = releaseQuotaLease(options.env, {
      userId: options.principal.userId,
      leaseId: acquiredLease.leaseId,
      actualTokens: 0,
      nowMs,
    }).catch(() => {
      // non-fatal cleanup
    });
    if (options.onBackgroundWrite) {
      options.onBackgroundWrite(rel);
    } else {
      void rel;
    }
  };

  const cooldownMap = new Map<string, CooldownRecord>(
    activeCooldowns.map((cd) => [cooldownKey(cd.provider, cd.keyLabel), cd]),
  );

  try {
  // === Branch D: Inline Ordered Auto-Switch Chain (`model1,model2,model3[:zdr][:fast]`) ===
  if (inlineChain) {
    let allCandidates: RouteCandidate[] = [];
    let anySkippedZdr = false;
    let anySkippedQuarantined = false;
    let anySkippedCooldown = false;
    const skippedCooldownReasons = new Set<string>();
    let minCooldownSeconds: number | null = null;
    let anyConnectedRouteFound = false;

    const expandInlineChain = (ignoreCooldowns: boolean): RouteCandidate[] => {
      const list: RouteCandidate[] = [];
      for (let idx = 0; idx < inlineChain.steps.length; idx++) {
        const stepModel = inlineChain.steps[idx]!.model;
        if (stepModel.routes.some((r) => (userCreds.get(r.provider)?.length ?? 0) > 0)) {
          anyConnectedRouteFound = true;
        }
        const res = expandCandidatesForModel({
          model: stepModel,
          status: statusMap.get(stepModel.id),
          cachedCatalog,
          userCreds,
          cooldownMap,
          preferredProvider: options.principal.preferredProvider,
          zdrOnly: effectiveZdrOnly,
          isFallbackModel: idx > 0,
          ignoreCooldowns,
        });
        if (!ignoreCooldowns) {
          if (res.skippedZdr) anySkippedZdr = true;
          if (res.skippedQuarantined) anySkippedQuarantined = true;
          if (res.skippedCooldown) {
            anySkippedCooldown = true;
            for (const r of res.skippedCooldownReasons) skippedCooldownReasons.add(r);
            if (res.minCooldownSeconds !== null) {
              minCooldownSeconds =
                minCooldownSeconds === null
                  ? res.minCooldownSeconds
                  : Math.min(minCooldownSeconds, res.minCooldownSeconds);
            }
          }
        }
        const stepCandidates = preferFast
          ? sortProviderRoutesByFastest(res.candidates)
          : res.candidates;
        list.push(...stepCandidates);
      }
      return list;
    };

    allCandidates = expandInlineChain(false);
    let preQueueWaitMs: number | undefined;

    if (
      allCandidates.length === 0 &&
      anySkippedCooldown &&
      minCooldownSeconds !== null &&
      minCooldownSeconds <= MICRO_QUEUE_MAX_RETRY_AFTER_SECONDS
    ) {
      const cooledCandidates = expandInlineChain(true);
      if (cooledCandidates.length > 0) {
        allCandidates = cooledCandidates;
        preQueueWaitMs = computeMicroQueueWaitMs(minCooldownSeconds);
      }
    }

    if (allCandidates.length === 0) {
      if (effectiveZdrOnly && anySkippedZdr) {
        throw new RouteResolutionError({
          status: 422,
          code: 'zdr_route_unavailable',
          message: `No Zero-Data-Retention (ZDR) route is currently connected or available for chain "${inlineChain.raw}".`,
        });
      }
      if (anySkippedCooldown) {
        throw buildCooldownExhaustedError(
          `chain "${inlineChain.raw}"`,
          minCooldownSeconds,
          skippedCooldownReasons,
        );
      }
      if (anySkippedQuarantined && anyConnectedRouteFound) {
        throw new RouteResolutionError({
          status: 503,
          code: 'route_quarantined',
          message: `All connected routes in chain "${inlineChain.raw}" are currently quarantined by authenticity verification.`,
          retryAfterSeconds: 60,
        });
      }
      throw new RouteResolutionError({
        status: 401,
        code: 'user_credential_required',
        message: `Inline failover chain "${inlineChain.raw}" requires at least one connected free provider credential matching its models. Wireseal never uses operator API keys.`,
      });
    }

    return {
      requestedModelId: inlineChain.raw,
      targetModel: allCandidates[0]!.model,
      isSemanticAlias: true,
      allowFallback: true,
      ...(effectiveNeverStop ? { neverStop: true } : {}),
      zdrOnly: effectiveZdrOnly,
      candidates: allCandidates,
      ...(preQueueWaitMs !== undefined ? { preQueueWaitMs } : {}),
      ...(acquiredLease ? { quotaLease: acquiredLease } : {}),
    };
  }

  // === Branch C: Custom User Routing Combo (`wireseal/combo/<slug>`) ===
  if (isComboAttempt && parsedSlug.comboSlug) {
    const preset = userCombos?.find((p) => p.slug === parsedSlug.comboSlug);
    if (!preset) {
      throw new RouteResolutionError({
        status: 404,
        code: 'combo_not_found',
        message: `Custom routing combo "${parsedSlug.baseModelId}" was not found for this account.`,
      });
    }

    const comboZdrOnly = effectiveZdrOnly || preset.zdrOnly;
    let allCandidates: RouteCandidate[] = [];
    let anySkippedZdr = false;
    let anySkippedQuarantined = false;
    let anySkippedCooldown = false;
    const skippedCooldownReasons = new Set<string>();
    let minCooldownSeconds: number | null = null;
    let anyConnectedRouteFound = false;

    const expandComboSteps = (ignoreCooldowns: boolean): RouteCandidate[] => {
      const list: RouteCandidate[] = [];
      for (const step of preset.steps) {
        const stepModel = getModelById(step.modelId) ?? resolveModelOrAlias(step.modelId)?.model;
        if (!stepModel) continue;
        const candidateRoutes = step.provider
          ? stepModel.routes.filter((r) => r.provider === step.provider)
          : stepModel.routes;
        if (candidateRoutes.some((r) => (userCreds.get(r.provider)?.length ?? 0) > 0)) {
          anyConnectedRouteFound = true;
        }
        const res = expandCandidatesForModel({
          model: stepModel,
          status: statusMap.get(stepModel.id),
          cachedCatalog,
          userCreds,
          cooldownMap,
          preferredProvider: step.provider ?? options.principal.preferredProvider,
          restrictProvider: step.provider,
          zdrOnly: comboZdrOnly,
          isFallbackModel: false,
          ignoreCooldowns,
        });
        if (!ignoreCooldowns) {
          if (res.skippedZdr) anySkippedZdr = true;
          if (res.skippedQuarantined) anySkippedQuarantined = true;
          if (res.skippedCooldown) {
            anySkippedCooldown = true;
            for (const r of res.skippedCooldownReasons) skippedCooldownReasons.add(r);
            if (res.minCooldownSeconds !== null) {
              minCooldownSeconds =
                minCooldownSeconds === null
                  ? res.minCooldownSeconds
                  : Math.min(minCooldownSeconds, res.minCooldownSeconds);
            }
          }
        }
        // Sort provider routes within each combo step when :fast is active, strictly preserving Step 1 -> Step 2 -> Step 3 priority
        const stepCandidates = preferFast
          ? sortProviderRoutesByFastest(res.candidates)
          : res.candidates;
        list.push(...stepCandidates);
      }
      return list;
    };

    allCandidates = expandComboSteps(false);
    let preQueueWaitMs: number | undefined;

    if (
      allCandidates.length === 0 &&
      anySkippedCooldown &&
      minCooldownSeconds !== null &&
      minCooldownSeconds <= MICRO_QUEUE_MAX_RETRY_AFTER_SECONDS
    ) {
      const cooledCandidates = expandComboSteps(true);
      if (cooledCandidates.length > 0) {
        allCandidates = cooledCandidates;
        preQueueWaitMs = computeMicroQueueWaitMs(minCooldownSeconds);
      }
    }

    if (allCandidates.length === 0) {
      if (comboZdrOnly && anySkippedZdr) {
        throw new RouteResolutionError({
          status: 422,
          code: 'zdr_route_unavailable',
          message: `No Zero-Data-Retention (ZDR) route is currently connected or available for combo "${preset.slug}".`,
        });
      }
      if (anySkippedCooldown) {
        throw buildCooldownExhaustedError(
          `combo "${preset.slug}"`,
          minCooldownSeconds,
          skippedCooldownReasons,
        );
      }
      if (anySkippedQuarantined && anyConnectedRouteFound) {
        throw new RouteResolutionError({
          status: 503,
          code: 'route_quarantined',
          message: `All connected routes in combo "${preset.slug}" are currently quarantined by authenticity verification.`,
          retryAfterSeconds: 60,
        });
      }
      throw new RouteResolutionError({
        status: 401,
        code: 'user_credential_required',
        message: `Combo "${preset.slug}" requires at least one connected free provider credential matching its steps. Wireseal never uses operator API keys.`,
      });
    }

    return {
      requestedModelId: parsedSlug.raw,
      targetModel: allCandidates[0]!.model,
      isSemanticAlias: true,
      allowFallback: true,
      ...(effectiveNeverStop ? { neverStop: true } : {}),
      zdrOnly: comboZdrOnly,
      candidates: allCandidates,
      comboSlug: preset.slug,
      ...(preQueueWaitMs !== undefined ? { preQueueWaitMs } : {}),
      ...(acquiredLease ? { quotaLease: acquiredLease } : {}),
    };
  }

  // === Branch A: Semantic Alias (OmniRoute-in-the-Cloud Dynamic Auto-Router + V3.2 Prompt-Aware Micro-Router + V3.6 Never-Stop) ===
  if (alias && resolved) {
    const isPromptAwareAlias =
      alias.id === 'wireseal/auto' ||
      alias.id === 'wireseal/auto-code' ||
      alias.id === 'wireseal/never-stop';
    const complexity =
      isPromptAwareAlias && options.complexityInput
        ? classifyPromptComplexity(options.complexityInput)
        : undefined;

    const eligibleModels = ALL_MODELS.filter((model) => {
      if (alias.id === 'wireseal/vision' && !model.supportsVision) {
        return false;
      }
      return true;
    }).sort((a, b) => {
      const scoreDiff =
        scoreModelForSemanticAlias(b, alias, statusMap.get(b.id), complexity) -
        scoreModelForSemanticAlias(a, alias, statusMap.get(a.id), complexity);
      if (scoreDiff !== 0) return scoreDiff;
      return a.popularityRank - b.popularityRank;
    });

    let anySkippedZdr = false;
    let anySkippedQuarantined = false;
    let anySkippedCooldown = false;
    const skippedCooldownReasons = new Set<string>();
    let minCooldownSeconds: number | null = null;
    let anyConnectedRouteFound = false;

    const expandAliasCandidates = (ignoreCooldowns: boolean): RouteCandidate[] => {
      const list: RouteCandidate[] = [];
      for (const model of eligibleModels) {
        if (model.routes.some((r) => (userCreds.get(r.provider)?.length ?? 0) > 0)) {
          anyConnectedRouteFound = true;
        }
        const res = expandCandidatesForModel({
          model,
          status: statusMap.get(model.id),
          cachedCatalog,
          userCreds,
          cooldownMap,
          preferredProvider: options.principal.preferredProvider,
          zdrOnly: effectiveZdrOnly,
          isFallbackModel: false,
          ignoreCooldowns,
        });
        if (!ignoreCooldowns) {
          if (res.skippedZdr) anySkippedZdr = true;
          if (res.skippedQuarantined) anySkippedQuarantined = true;
          if (res.skippedCooldown) {
            anySkippedCooldown = true;
            for (const r of res.skippedCooldownReasons) skippedCooldownReasons.add(r);
            if (res.minCooldownSeconds !== null) {
              minCooldownSeconds =
                minCooldownSeconds === null
                  ? res.minCooldownSeconds
                  : Math.min(minCooldownSeconds, res.minCooldownSeconds);
            }
          }
        }
        // Sort provider routes within each model when :fast is active, preserving complexity tiering & semantic alias ranking.
        const modelCandidates = preferFast
          ? sortProviderRoutesByFastest(res.candidates)
          : res.candidates;
        list.push(...modelCandidates);
      }

      // Single-pool Pollen preservation on `trivial` turns for `wireseal/never-stop`, `wireseal/auto-code`,
      // and `wireseal/auto`: prefer connected non-Pollinations multi-pool fast routes FIRST so starter Pollen
      // on single-pool frontier models is reserved for harder turns.
      if (isPromptAwareAlias && complexity?.tier === 'trivial' && list.length > 1) {
        const offloadBuckets: RouteCandidate[][] = NEVER_STOP_TRIVIAL_OFFLOAD_MODELS.map(() => []);
        const otherNonPoll: RouteCandidate[] = [];
        const pollCandidates: RouteCandidate[] = [];

        for (const candidate of list) {
          if (candidate.route.provider === 'pollinations-byop') {
            pollCandidates.push(candidate);
            continue;
          }
          const offloadIdx = NEVER_STOP_TRIVIAL_OFFLOAD_MODELS.indexOf(candidate.model.id);
          if (
            offloadIdx !== -1 &&
            (!complexity.requiresVision || candidate.model.supportsVision)
          ) {
            offloadBuckets[offloadIdx]!.push(candidate);
          } else {
            otherNonPoll.push(candidate);
          }
        }

        const prioritizedOffload = offloadBuckets.flat();
        if (prioritizedOffload.length > 0 || otherNonPoll.length > 0) {
          return [...prioritizedOffload, ...otherNonPoll, ...pollCandidates];
        }
      }

      // Free-daily-reset flagship preservation on `wireseal/auto`, `wireseal/auto-code`, and
      // routine `standard` turns of `wireseal/never-stop`: when the user has free-daily-reset
      // flagship routes connected alongside finite `$0.25` Pollinations starter Pollen, prefer
      // those free-daily-reset flagship routes FIRST (without ever downgrading frontier turns
      // to non-flagship fast models or breaking Pollinations-only accounts!).
      const shouldPreferDailyResetFlagships =
        !options.principal.preferredProvider &&
        list.length > 1 &&
        (alias.id === 'wireseal/auto' ||
          alias.id === 'wireseal/auto-code' ||
          (alias.id === 'wireseal/never-stop' && complexity?.tier === 'standard'));

      if (shouldPreferDailyResetFlagships) {
        const requiresVision = Boolean(complexity?.requiresVision);
        const dailyResetFlagships: RouteCandidate[] = [];
        const remaining: RouteCandidate[] = [];
        for (const candidate of list) {
          const isDailyResetPool = candidate.route.provider !== 'pollinations-byop';
          const isQualifiedFlagship =
            candidate.model.isFlagship === true ||
            (complexity?.tier === 'frontier' &&
              (FRONTIER_BOOST_MODELS.has(candidate.model.id) ||
                AUTO_CODE_FRONTIER_MODELS.has(candidate.model.id))) ||
            (complexity?.tier === 'standard' &&
              (STANDARD_BOOST_MODELS.has(candidate.model.id) ||
                AUTO_CODE_STANDARD_MODELS.has(candidate.model.id)));
          const meetsVision = !requiresVision || candidate.model.supportsVision;
          if (isDailyResetPool && isQualifiedFlagship && meetsVision) {
            dailyResetFlagships.push(candidate);
          } else {
            remaining.push(candidate);
          }
        }
        if (dailyResetFlagships.length > 0) {
          return [...dailyResetFlagships, ...remaining];
        }
      }

      return list;
    };

    let allCandidates = expandAliasCandidates(false);
    let preQueueWaitMs: number | undefined;

    if (
      allCandidates.length === 0 &&
      anySkippedCooldown &&
      minCooldownSeconds !== null &&
      minCooldownSeconds <= MICRO_QUEUE_MAX_RETRY_AFTER_SECONDS
    ) {
      const cooledCandidates = expandAliasCandidates(true);
      if (cooledCandidates.length > 0) {
        allCandidates = cooledCandidates;
        preQueueWaitMs = computeMicroQueueWaitMs(minCooldownSeconds);
      }
    }

    if (allCandidates.length === 0) {
      if (effectiveZdrOnly && anySkippedZdr) {
        throw new RouteResolutionError({
          status: 422,
          code: 'zdr_route_unavailable',
          message: `No Zero-Data-Retention (ZDR) route is currently connected or available for "${alias.id}". Connect a ZDR provider (OpenRouter, Pollinations BYOP, Groq, or SambaNova).`,
        });
      }
      if (anySkippedCooldown) {
        throw buildCooldownExhaustedError(
          `"${alias.id}"`,
          minCooldownSeconds,
          skippedCooldownReasons,
        );
      }
      if (anySkippedQuarantined && anyConnectedRouteFound) {
        throw new RouteResolutionError({
          status: 503,
          code: 'route_quarantined',
          message: `All connected routes for "${alias.id}" are currently quarantined by authenticity verification.`,
          retryAfterSeconds: 60,
        });
      }
      throw new RouteResolutionError({
        status: 401,
        code: 'user_credential_required',
        message: `Alias "${alias.id}" requires at least one connected free provider credential (1-Click OpenRouter / Pollinations BYOP OAuth or X-Provider-Key). Wireseal never uses operator API keys.`,
      });
    }

    return {
      requestedModelId: resolved.requestedId,
      targetModel: allCandidates[0]!.model,
      isSemanticAlias: true,
      allowFallback: true,
      ...(effectiveNeverStop ? { neverStop: true } : {}),
      zdrOnly: effectiveZdrOnly,
      candidates: allCandidates,
      ...(complexity ? { routeTier: complexity.tier, routeReason: complexity.reason } : {}),
      ...(preQueueWaitMs !== undefined ? { preQueueWaitMs } : {}),
      ...(acquiredLease ? { quotaLease: acquiredLease } : {}),
    };
  }

  // === Branch B: Pinned Canonical Model ID (Strict Zero-Silent-Swap unless :never-stop / X-Wireseal-Never-Stop / :fallback) ===
  const targetModel = resolved!.model;
  const allowModelFailover = effectiveAllowFallback || effectiveNeverStop;
  const targetProviderSet = new Set<UpstreamProviderId>(targetModel.routes.map((r) => r.provider));
  const hasAnyZdrRoute = targetModel.routes.some((r) => r.privacyPolicy === 'zdr');
  if (effectiveZdrOnly && !hasAnyZdrRoute && !allowModelFailover) {
    throw new RouteResolutionError({
      status: 422,
      code: 'zdr_route_unavailable',
      message: `Model "${targetModel.id}" has zero Zero-Data-Retention (ZDR) upstream routes.`,
    });
  }

  const primary = expandCandidatesForModel({
    model: targetModel,
    status: statusMap.get(targetModel.id),
    cachedCatalog,
    userCreds,
    cooldownMap,
    preferredProvider: options.principal.preferredProvider,
    zdrOnly: effectiveZdrOnly,
    isFallbackModel: false,
  });

  let primaryCandidates = [...primary.candidates];
  if (preferFast && primaryCandidates.length > 1) {
    primaryCandidates = sortProviderRoutesByFastest(primaryCandidates);
  }

  let fallbackModelIds: string[] = [];
  const expandFallbackCandidates = (
    ignoreCooldowns: boolean,
    skipBalanceExhaustedCooldowns = false,
  ): RouteCandidate[] => {
    const list: RouteCandidate[] = [];
    for (const fallbackId of fallbackModelIds) {
      const fallbackModel = getModelById(fallbackId);
      if (!fallbackModel) continue;
      if (effectiveZdrOnly && !fallbackModel.routes.some((r) => r.privacyPolicy === 'zdr')) continue;
      const fb = expandCandidatesForModel({
        model: fallbackModel,
        status: statusMap.get(fallbackModel.id),
        cachedCatalog,
        userCreds,
        cooldownMap,
        preferredProvider: options.principal.preferredProvider,
        zdrOnly: effectiveZdrOnly,
        isFallbackModel: true,
        ignoreCooldowns,
        skipBalanceExhaustedCooldowns,
      });
      let stepCandidates = preferFast
        ? sortProviderRoutesByFastest(fb.candidates)
        : fb.candidates;
      if (effectiveNeverStop) {
        // Prioritize routes on distinct upstream providers ahead of targetModel's primary pool so 402/429 hops providers immediately!
        stepCandidates = deprioritizeProviders(stepCandidates, targetProviderSet);
      }
      list.push(...stepCandidates);
    }
    return list;
  };

  let fallbackCandidates: RouteCandidate[] = [];
  if (allowModelFailover) {
    fallbackModelIds = [];
    if (effectiveNeverStop) {
      const peerChain = getNeverStopChainForModel(targetModel.id, {
        zdrOnly: effectiveZdrOnly,
      });
      for (const peerId of peerChain) {
        if (peerId !== targetModel.id && !fallbackModelIds.includes(peerId)) {
          fallbackModelIds.push(peerId);
        }
      }
    }
    for (const candidateModel of ELITE_MODELS) {
      if (
        candidateModel.id !== targetModel.id &&
        candidateModel.category === targetModel.category &&
        !fallbackModelIds.includes(candidateModel.id)
      ) {
        fallbackModelIds.push(candidateModel.id);
      }
    }
    for (const candidateModel of ALL_MODELS) {
      if (
        candidateModel.id !== targetModel.id &&
        candidateModel.category === targetModel.category &&
        !fallbackModelIds.includes(candidateModel.id)
      ) {
        fallbackModelIds.push(candidateModel.id);
      }
    }
    for (const candidateModel of ELITE_MODELS) {
      if (candidateModel.id !== targetModel.id && !fallbackModelIds.includes(candidateModel.id)) {
        fallbackModelIds.push(candidateModel.id);
      }
    }
    for (const candidateModel of ALL_MODELS) {
      if (
        candidateModel.id !== targetModel.id &&
        candidateModel.isFlagship &&
        !fallbackModelIds.includes(candidateModel.id)
      ) {
        fallbackModelIds.push(candidateModel.id);
      }
    }
    for (const candidateModel of ALL_MODELS) {
      if (candidateModel.id !== targetModel.id && !fallbackModelIds.includes(candidateModel.id)) {
        fallbackModelIds.push(candidateModel.id);
      }
    }

    // First collect strictly uncooled fallback candidates so healthy providers ALWAYS run ahead of 429-cooled providers!
    fallbackCandidates = expandFallbackCandidates(false);
  }

  let allCandidates: RouteCandidate[] = [...primaryCandidates, ...fallbackCandidates];
  let preQueueWaitMs: number | undefined;

  const primaryCooldownReasons = new Set(primary.skippedCooldownReasons);
  const allPrimaryCooldownsBalanceExhausted =
    primaryCooldownReasons.size > 0 && [...primaryCooldownReasons].every(isBalanceCooldownReason);

  if (
    allCandidates.length === 0 &&
    primary.skippedCooldown &&
    !allPrimaryCooldownsBalanceExhausted &&
    primary.minCooldownSeconds !== null &&
    primary.minCooldownSeconds <= MICRO_QUEUE_MAX_RETRY_AFTER_SECONDS
  ) {
    const cooledPrimary = expandCandidatesForModel({
      model: targetModel,
      status: statusMap.get(targetModel.id),
      cachedCatalog,
      userCreds,
      cooldownMap,
      preferredProvider: options.principal.preferredProvider,
      zdrOnly: effectiveZdrOnly,
      isFallbackModel: false,
      ignoreCooldowns: true,
      skipBalanceExhaustedCooldowns: true,
    });
    if (cooledPrimary.candidates.length > 0) {
      const sortedPrimary = preferFast
        ? sortProviderRoutesByFastest(cooledPrimary.candidates)
        : cooledPrimary.candidates;
      const cooledFallbacks = allowModelFailover ? expandFallbackCandidates(true, true) : [];
      allCandidates = [...sortedPrimary, ...cooledFallbacks];
      preQueueWaitMs = computeMicroQueueWaitMs(primary.minCooldownSeconds);
    }
  } else if (
    allCandidates.length === 0 &&
    allowModelFailover &&
    primary.skippedCooldown &&
    !allPrimaryCooldownsBalanceExhausted
  ) {
    // Only fall back to 429-cooled sibling models on the same aggregator (never fire back into 402 balance-exhausted keys!)
    allCandidates = expandFallbackCandidates(true, true);
  }

  if (allCandidates.length === 0) {
    if (effectiveZdrOnly && (primary.skippedZdr || !hasAnyZdrRoute)) {
      throw new RouteResolutionError({
        status: 422,
        code: 'zdr_route_unavailable',
        message: `No Zero-Data-Retention (ZDR) upstream route is currently available for "${targetModel.id}".`,
      });
    }
    if (primary.skippedCooldown) {
      throw buildCooldownExhaustedError(
        `"${targetModel.id}"`,
        primary.minCooldownSeconds,
        primaryCooldownReasons,
      );
    }
    if (primary.skippedQuarantined && !primary.missingCredential) {
      throw new RouteResolutionError({
        status: 503,
        code: 'route_quarantined',
        message: `All upstream routes for "${targetModel.id}" are currently quarantined by authenticity verification. Pass X-Wireseal-Allow-Fallback: true to allow explicit fallback.`,
        retryAfterSeconds: 60,
      });
    }
    if (primary.skippedOffline) {
      throw new RouteResolutionError({
        status: 503,
        code: 'model_offline',
        message: `Model "${targetModel.id}" is currently offline at upstream providers.`,
        retryAfterSeconds: 60,
      });
    }
    throw new RouteResolutionError({
      status: 401,
      code: 'user_credential_required',
      message: `Model "${targetModel.id}" requires your own free provider credential (connect 1-Click OpenRouter / Pollinations BYOP OAuth or pass X-Provider-Key). Wireseal never uses operator API keys.`,
    });
  }

  return {
    requestedModelId: resolved!.requestedId,
    targetModel,
    isSemanticAlias: false,
    allowFallback: allowModelFailover,
    ...(effectiveNeverStop ? { neverStop: true } : {}),
    zdrOnly: effectiveZdrOnly,
    candidates: allCandidates,
    ...(preQueueWaitMs !== undefined ? { preQueueWaitMs } : {}),
    ...(acquiredLease ? { quotaLease: acquiredLease } : {}),
  };
  } catch (err) {
    releaseAcquiredLeaseOnAbort();
    throw err;
  }
}

/**
 * Executes an inference request across planned OmniRoute candidates:
 * - Proactive Rate-Limit Steering: on successful responses where `remainingRequests === 0` or
 *   `remainingTokens < 256`, records non-blocking DO cooldown (`reason: 'proactive_ratelimit_exhausted'`, `5..90s`).
 * - Smart Micro-Queue (`<=4s`): when all candidate keys had cooldown `<=4s` or the last-resort
 *   attempt hits `429` with `retryAfterSeconds <= 4`, performs at most 1 bounded wait (`<=4000ms`)
 *   and retries cleanly, exposing `queuedMs` for `X-Wireseal-Queued-Ms`.
 * - On upstream `429` / `502` / `503`:
 *   1. Records short-TTL `(provider, keyLabel)` cooldown (30s–90s) in the user's sharded DO!
 *   2. For semantic aliases & combos, automatically rotates across user keys, providers, and ranked models.
 *   3. For pinned models, strictly enforces Zero-Silent-Swap: fails over across keys/providers serving
 *      the EXACT same canonical model, or sibling models ONLY when `X-Wireseal-Allow-Fallback: true` / `:fallback`.
 */
export async function executeRoutedInference(options: {
  readonly plan: RoutePlan;
  readonly request: NormalizedChatRequest;
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
  readonly userId?: string;
  readonly ttfbTimeoutMs?: number;
  readonly sleepImpl?: SleepFn;
  readonly onBackgroundWrite?: (promise: Promise<unknown>) => void;
}): Promise<RoutedExecutionResult> {
  const { plan, request, env, fetchImpl, nowMs, userId, ttfbTimeoutMs, onBackgroundWrite } = options;
  const sleep = options.sleepImpl ?? defaultSleepImpl;
  let lastError: UpstreamHttpError | null = null;
  let lastFailoverReason: string | undefined;
  let queuedMs = 0;
  let hasQueued = false;
  let failoverCount = 0;
  const attemptedProviders: string[] = [];
  const attemptedErrors: Array<{
    readonly provider: UpstreamProviderId;
    readonly keyLabel: string;
    readonly modelId: string;
    readonly status: number;
    readonly retryAfterSeconds: number | null;
    readonly message: string;
  }> = [];

  // Bounded 1-shot pre-dispatch micro-queue wait when all candidate keys were in short cooldown (<=4s)
  if (typeof plan.preQueueWaitMs === 'number' && plan.preQueueWaitMs > 0) {
    const waitMs = Math.min(MAX_MICRO_QUEUE_MS, Math.max(100, Math.round(plan.preQueueWaitMs)));
    await sleep(waitMs);
    queuedMs += waitMs;
    hasQueued = true;
  }

  const MAX_FAILOVER_ATTEMPTS = 8;
  const failedProviderKeys = new Set<string>();
  let upstreamAttempts = 0;

  for (let i = 0; i < plan.candidates.length; i++) {
    const candidate = plan.candidates[i]!;
    const providerKeyId = `${candidate.route.provider}:${candidate.keyLabel}`;

    // Skip candidates sharing a (provider, keyLabel) already proven exhausted/cooldown-failed in this request
    if (failedProviderKeys.has(providerKeyId)) {
      continue;
    }

    // Defense-in-depth Zero-Silent-Swap: pinned models never execute a different model without opt-in
    if (
      !plan.isSemanticAlias &&
      !plan.allowFallback &&
      (candidate.isFallbackModel || candidate.model.id !== plan.targetModel.id)
    ) {
      break;
    }

    if (upstreamAttempts >= MAX_FAILOVER_ATTEMPTS) {
      break;
    }
    upstreamAttempts++;

    if (!attemptedProviders.includes(candidate.route.provider)) {
      attemptedProviders.push(candidate.route.provider);
    }

    try {
      const candidateTtfbTimeoutMs =
        ttfbTimeoutMs ??
        (candidate.model.category === 'reasoning' || Boolean(request.reasoning_effort)
          ? REASONING_UPSTREAM_TTFB_TIMEOUT_MS
          : DEFAULT_UPSTREAM_TTFB_TIMEOUT_MS);
      const upstream = await dispatchToUpstream({
        route: candidate.route,
        servedModelId: candidate.model.id,
        maxOutputTokens: candidate.model.maxOutputTokens,
        ...(candidate.model.estimatedListPricePer1M?.output !== undefined
          ? { outputPricePer1M: candidate.model.estimatedListPricePer1M.output }
          : {}),
        request: {
          ...request,
          model: candidate.route.upstreamModelId,
        },
        env,
        apiKey: candidate.apiKey,
        ttfbTimeoutMs: candidateTtfbTimeoutMs,
        fetchImpl,
        nowMs: nowMs + queuedMs,
      });

      // V3.2 Proactive Rate-Limit Header Steering: cool down exhausted key BEFORE next request hits 429!
      if (userId && upstream.rateLimitHints?.shouldProactivelyCooldown) {
        const proactivePromise = setProviderCooldown(env, {
          userId,
          provider: candidate.route.provider,
          keyLabel: candidate.keyLabel,
          durationSeconds: upstream.rateLimitHints.proactiveCooldownSeconds ?? 30,
          reason: 'proactive_ratelimit_exhausted',
          nowMs: nowMs + queuedMs,
        }).catch(() => {
          // Non-fatal proactive DO cooldown write error
        });
        if (onBackgroundWrite) {
          onBackgroundWrite(proactivePromise);
        } else {
          void proactivePromise;
        }
      }

      return {
        requestedModelId: plan.requestedModelId,
        servedModelId: candidate.model.id,
        candidate,
        upstream,
        failoverCount,
        ...(failoverCount > 0 && lastFailoverReason ? { failoverReason: lastFailoverReason } : {}),
        attemptedProviders,
        ...(plan.routeTier ? { routeTier: plan.routeTier } : {}),
        ...(plan.routeReason ? { routeReason: plan.routeReason } : {}),
        ...(plan.comboSlug ? { comboSlug: plan.comboSlug } : {}),
        ...(plan.neverStop ? { neverStop: true } : {}),
        queuedMs,
      };
    } catch (err) {
      if (!(err instanceof UpstreamHttpError)) {
        throw err;
      }
      lastError = err;

      // Determine whether another eligible (non-failed) candidate exists to fail over to immediately.
      // HTTP 401/402/403 are account/key-wide -> skip ALL remaining candidates sharing (provider, keyLabel).
      // HTTP 400/404/413/422/408/429/5xx may be model- or provider-specific -> skip only this failing candidate
      // so other compatible models/providers can still succeed cleanly up to MAX_FAILOVER_ATTEMPTS!
      const isGlobalFailoverStatus = RETRYABLE_UPSTREAM_STATUSES.has(err.status);
      const isRouteLevel4xxFailover = ROUTE_FAILOVER_4XX_STATUSES.has(err.status);
      const willExhaustProviderKey =
        err.status === 402 || err.status === 401 || err.status === 403;
      let hasEligibleNext = false;
      if (
        (isGlobalFailoverStatus || isRouteLevel4xxFailover) &&
        upstreamAttempts < MAX_FAILOVER_ATTEMPTS
      ) {
        for (let j = i + 1; j < plan.candidates.length; j++) {
          const next = plan.candidates[j]!;
          const nextKeyId = `${next.route.provider}:${next.keyLabel}`;
          if (failedProviderKeys.has(nextKeyId)) continue;
          if (willExhaustProviderKey && nextKeyId === providerKeyId) continue;
          if (
            plan.isSemanticAlias ||
            (!next.isFallbackModel && next.model.id === plan.targetModel.id) ||
            plan.allowFallback
          ) {
            hasEligibleNext = true;
            break;
          }
        }
      }
      const canFailoverToNext = hasEligibleNext;

      // V3.2 Smart Micro-Queue (<=4s): when pinned/last-resort hits 429 with retryAfter <= 4s and no
      // other uncooled candidate exists, perform at most 1 bounded wait and retry cleanly!
      if (
        err.status === 429 &&
        !canFailoverToNext &&
        !hasQueued &&
        err.retryAfterSeconds !== null &&
        Number.isFinite(err.retryAfterSeconds) &&
        err.retryAfterSeconds >= 0 &&
        err.retryAfterSeconds <= MICRO_QUEUE_MAX_RETRY_AFTER_SECONDS
      ) {
        const waitMs = computeMicroQueueWaitMs(err.retryAfterSeconds);
        await sleep(waitMs);
        hasQueued = true;
        queuedMs += waitMs;
        upstreamAttempts = Math.max(0, upstreamAttempts - 1);
        i--; // Retry same candidate in place without incrementing failoverCount
        continue;
      }

      if (willExhaustProviderKey) {
        failedProviderKeys.add(providerKeyId);
      }

      attemptedErrors.push({
        provider: candidate.route.provider,
        keyLabel: candidate.keyLabel,
        modelId: candidate.model.id,
        status: err.status,
        retryAfterSeconds: err.retryAfterSeconds,
        message: err.message,
      });

      const failoverReason = classifyFailoverReason(err);

      // Record DO cooldown ONLY on global availability/rate-limit/balance errors (402/408/429/5xx) —
      // NEVER write a global key-wide DO cooldown on model/request-specific 400/401/403/404/413/422!
      if (isGlobalFailoverStatus && userId) {
        const isPartialPollinationsBudget402 = isPollinationsHighCostPartialBalance402(
          candidate,
          err,
        );
        const cooldownDurationSeconds =
          err.status === 402
            ? isPartialPollinationsBudget402
              ? PARTIAL_BALANCE_COOLDOWN_SECONDS
              : BALANCE_EXHAUSTED_COOLDOWN_SECONDS
            : (err.retryAfterSeconds ?? undefined);
        const cooldownReason =
          err.status === 402
            ? isPartialPollinationsBudget402
              ? PARTIAL_BALANCE_COOLDOWN_REASON
              : BALANCE_EXHAUSTED_COOLDOWN_REASON
            : err.code === 'upstream_ttfb_timeout'
              ? 'upstream_timeout'
              : `upstream_${err.status}`;
        const cooldownPromise = setProviderCooldown(env, {
          userId,
          provider: candidate.route.provider,
          keyLabel: candidate.keyLabel,
          durationSeconds: cooldownDurationSeconds,
          reason: cooldownReason,
          nowMs: nowMs + queuedMs,
        }).catch(() => {
          // Non-fatal DO cooldown write error
        });
        if (onBackgroundWrite) {
          onBackgroundWrite(cooldownPromise);
        } else {
          void cooldownPromise;
        }
      }

      if (!canFailoverToNext) {
        // When only a single candidate failed with a 4xx client/provider error, surface it verbatim.
        if (attemptedErrors.length === 1 && isRouteLevel4xxFailover) {
          throw err;
        }
        break;
      }

      lastFailoverReason = failoverReason;
      failoverCount++;
    }
  }

  if (attemptedErrors.length > 1) {
    const allBalanceExhausted = attemptedErrors.every((entry) => entry.status === 402);
    const anyRateLimited = attemptedErrors.some((entry) => entry.status === 429);
    const retryAfterCandidates = attemptedErrors
      .map((entry) => entry.retryAfterSeconds)
      .filter((sec): sec is number => sec !== null && Number.isFinite(sec) && sec > 0);
    const retryAfterSeconds =
      retryAfterCandidates.length > 0 ? Math.min(...retryAfterCandidates) : 30;
    const providersSummary = attemptedErrors
      .map((entry) => `${entry.provider} (${entry.status})`)
      .join(', ');

    if (allBalanceExhausted) {
      throw new UpstreamHttpError({
        status: 402,
        code: 'all_provider_routes_balance_exhausted',
        provider: lastError?.provider ?? plan.candidates[0]!.route.provider,
        retryAfterSeconds,
        message: `All connected provider routes for "${plan.targetModel.id}" returned balance exhaustion (${providersSummary}). Retry after ${retryAfterSeconds}s or top up balance.`,
      });
    }

    throw new UpstreamHttpError({
      status: anyRateLimited ? 429 : (lastError?.status ?? 503),
      code: anyRateLimited ? 'all_provider_routes_rate_limited' : 'all_provider_routes_unavailable',
      provider: lastError?.provider ?? plan.candidates[0]!.route.provider,
      retryAfterSeconds,
      message: `All connected provider routes for "${plan.targetModel.id}" are currently busy (${providersSummary}). Retry after ${retryAfterSeconds}s.`,
    });
  }

  throw (
    lastError ??
    new RouteResolutionError({
      status: 503,
      code: 'all_routes_exhausted',
      message: `All candidate routes for "${plan.requestedModelId}" failed.`,
      retryAfterSeconds: 30,
    })
  );
}
