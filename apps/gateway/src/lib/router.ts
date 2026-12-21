import {
  ALL_MODELS,
  ELITE_MODELS,
  getAliasById,
  getModelById,
  ModelStatusRecordSchema,
  ModelStatusSnapshotSchema,
  resolveModelOrAlias,
  type ModelStatusRecord,
  type ModelStatusSnapshot,
  type ProofTier,
  type QuotaSource,
  type SemanticAlias,
  type UpstreamProviderId,
  type UpstreamRoute,
  type WiresealModel,
} from '@wireseal/shared';
import type {
  GatewayBindings,
  ProviderCredentialResolver,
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
import {
  acquireQuotaWithCooldowns,
  getActiveProviderCooldowns,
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
const RETRYABLE_UPSTREAM_STATUSES = new Set([429, 502, 503]);

export class RouteResolutionError extends Error {
  readonly status: 401 | 403 | 404 | 422 | 429 | 503;
  readonly code: string;
  readonly retryAfterSeconds: number | null;

  constructor(options: {
    status: 401 | 403 | 404 | 422 | 429 | 503;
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
  readonly attemptedProviders: readonly string[];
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

function computeLiveLatencyBonus(
  aliasId: string,
  status: NormalizedModelStatusEntry | undefined,
): number {
  const passive = status?.v3Record?.passive;
  if (!passive || passive.observedCalls24h < 3) {
    return 0;
  }
  if (aliasId !== 'wireseal/fast' && aliasId !== 'wireseal/auto') {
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
  } else if (aliasId === 'wireseal/auto') {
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
): number {
  const isTarget = model.id === alias.targetModelId;
  const flagshipBonus = model.isFlagship ? 3 : 0;
  const liveBonus = computeLiveLatencyBonus(alias.id, status);

  switch (alias.id) {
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
    default:
      return (
        (model.isFlagship ? 15 : 0) +
        model.scores.reasoning * 0.45 +
        model.scores.coding * 0.45 +
        model.scores.speed * 0.1 +
        (isTarget ? 4 : 0) +
        liveBonus
      );
  }
}

function expandCandidatesForModel(options: {
  readonly model: WiresealModel;
  readonly status: NormalizedModelStatusEntry | undefined;
  readonly cachedCatalog: MultiProviderCatalogSyncResult | null;
  readonly userCreds: ReadonlyMap<UpstreamProviderId, ResolvedProviderCredential[]>;
  readonly cooldownMap: ReadonlyMap<string, CooldownRecord>;
  readonly preferredProvider: UpstreamProviderId | undefined;
  readonly zdrOnly: boolean;
  readonly isFallbackModel: boolean;
  readonly ignoreCooldowns?: boolean;
}): {
  readonly candidates: RouteCandidate[];
  readonly skippedQuarantined: boolean;
  readonly skippedZdr: boolean;
  readonly skippedOffline: boolean;
  readonly skippedCooldown: boolean;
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
    zdrOnly,
    isFallbackModel,
    ignoreCooldowns,
  } = options;

  const candidates: RouteCandidate[] = [];
  let skippedQuarantined = false;
  let skippedZdr = false;
  let skippedOffline = false;
  let skippedCooldown = false;
  let minCooldownSeconds: number | null = null;
  let missingCredential = false;

  if (isModelMarkedOffline(model, status, cachedCatalog)) {
    return {
      candidates,
      skippedQuarantined: false,
      skippedZdr: false,
      skippedOffline: true,
      skippedCooldown: false,
      minCooldownSeconds: null,
      missingCredential: false,
    };
  }

  const sortedRoutes = [...model.routes].sort((a, b) => {
    if (preferredProvider) {
      if (a.provider === preferredProvider && b.provider !== preferredProvider) return -1;
      if (b.provider === preferredProvider && a.provider !== preferredProvider) return 1;
    }
    return a.priority - b.priority;
  });

  const proofTier: ProofTier = status?.proofTier ?? 'T1-Audited';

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
      if (cd && !ignoreCooldowns) {
        skippedCooldown = true;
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
    minCooldownSeconds,
    missingCredential,
  };
}

export interface RoutePlan {
  readonly requestedModelId: string;
  readonly targetModel: WiresealModel;
  readonly isSemanticAlias: boolean;
  readonly allowFallback: boolean;
  readonly zdrOnly: boolean;
  readonly candidates: readonly RouteCandidate[];
  /** Populated when `quotaInput` is supplied to `planRouteExecution` (coalesced 1-RPC acquire+cooldowns). */
  readonly quotaLease?: Extract<AcquireQuotaResult, { readonly allowed: true }>;
}

/**
 * OmniRoute-in-the-Cloud Route Planner:
 * - Loads ALL user provider credentials across all 7 providers including multi-key labels (`keyLabel`),
 *   skipping Postgres/KV vault lookup completely when stateless `X-Provider-Key` already satisfies a pinned model.
 * - Coalesces `acquireQuotaWithCooldowns` into the single pre-upstream `Promise.all` (2 -> 1 DO RPC).
 * - Semantic aliases (`wireseal/auto`, `wireseal/flagship`, `wireseal/coding`, `wireseal/reasoning`,
 *   `wireseal/vision`, `wireseal/fast`): dynamically rank ALL user-connected matching models (incorporating
 *   live observed `p50TtftMs`, `p50TokPerSec`, and 24h success rate when `observedCalls24h >= 3`!) while
 *   filtering out offline models, quarantined routes, active DO 429 cooldowns, and non-ZDR routes.
 * - Pinned model IDs: maintain strict Zero-Silent-Swap (same-model cross-provider & multi-key rotation
 *   only; sibling fallback models ONLY when caller explicitly passes `X-Wireseal-Allow-Fallback: true`).
 * - Fail-closed `ZDR-Only`: returns HTTP 422 (`code: 'zdr_route_unavailable'`) when zero ZDR routes exist.
 */
export async function planRouteExecution(options: {
  readonly requestedModel: string;
  readonly allowFallback: boolean;
  readonly principal: AuthenticatedPrincipal;
  readonly env: GatewayBindings;
  readonly nowMs?: number;
  readonly quotaInput?: Omit<AcquireQuotaInput, 'modelId'> & { readonly modelId?: string };
  readonly onBackgroundWrite?: (promise: Promise<unknown>) => void;
  readonly resolveProviderCredential?: ProviderCredentialResolver;
  readonly resolveUserCredentials?: UserCredentialsListResolver;
}): Promise<RoutePlan> {
  const nowMs = options.nowMs ?? Date.now();
  const trimmedModel = options.requestedModel.trim();
  const alias = getAliasById(trimmedModel);
  const resolved = resolveModelOrAlias(trimmedModel);

  if (!resolved) {
    throw new RouteResolutionError({
      status: 404,
      code: 'model_not_found',
      message: `Unknown model "${options.requestedModel}". Query GET /v1/models?include_byok=true for available curated models and semantic aliases.`,
    });
  }

  const zdrOnly = options.principal.zdrOnly;
  const sortedPrimaryRoutes = [...resolved.model.routes].sort((a, b) => a.priority - b.priority);
  const defaultStatelessProvider =
    options.principal.preferredProvider ??
    inferProviderFromKeyPrefix(
      options.principal.statelessProviderKey,
      new Set(sortedPrimaryRoutes.map((r) => r.provider)),
    ) ??
    inferProviderFromKeyPrefix(options.principal.statelessProviderKey) ??
    sortedPrimaryRoutes[0]?.provider;

  // Skip Postgres/KV credential vault fetch entirely when stateless X-Provider-Key already satisfies a pinned model!
  const skipVaultLookup =
    !alias &&
    !options.allowFallback &&
    Boolean(options.principal.statelessProviderKey) &&
    Boolean(defaultStatelessProvider) &&
    resolved.model.routes.some(
      (r) => r.provider === defaultStatelessProvider && (!zdrOnly || r.privacyPolicy === 'zdr'),
    );

  const [statusMap, cachedCatalog, userCreds, doResult] = await Promise.all([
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
          modelId: options.quotaInput.modelId ?? resolved.model.id,
        }).then((res) => ({ kind: 'coalesced' as const, res }))
      : getActiveProviderCooldowns(options.env, {
          userId: options.principal.userId,
          nowMs,
        }).then((activeCooldowns) => ({ kind: 'cooldowns-only' as const, activeCooldowns })),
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
  // === Branch A: Semantic Alias (OmniRoute-in-the-Cloud Dynamic Auto-Router) ===
  if (alias) {
    const eligibleModels = ALL_MODELS.filter((model) => {
      if (alias.id === 'wireseal/vision' && !model.supportsVision) {
        return false;
      }
      return true;
    }).sort((a, b) => {
      const scoreDiff =
        scoreModelForSemanticAlias(b, alias, statusMap.get(b.id)) -
        scoreModelForSemanticAlias(a, alias, statusMap.get(a.id));
      if (scoreDiff !== 0) return scoreDiff;
      return a.popularityRank - b.popularityRank;
    });

    const allCandidates: RouteCandidate[] = [];
    let anySkippedZdr = false;
    let anySkippedQuarantined = false;
    let anySkippedCooldown = false;
    let minCooldownSeconds: number | null = null;
    let anyConnectedRouteFound = false;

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
        zdrOnly,
        isFallbackModel: false,
      });
      if (res.skippedZdr) anySkippedZdr = true;
      if (res.skippedQuarantined) anySkippedQuarantined = true;
      if (res.skippedCooldown) {
        anySkippedCooldown = true;
        if (res.minCooldownSeconds !== null) {
          minCooldownSeconds =
            minCooldownSeconds === null
              ? res.minCooldownSeconds
              : Math.min(minCooldownSeconds, res.minCooldownSeconds);
        }
      }
      allCandidates.push(...res.candidates);
    }

    if (allCandidates.length === 0) {
      if (zdrOnly && anySkippedZdr) {
        throw new RouteResolutionError({
          status: 422,
          code: 'zdr_route_unavailable',
          message: `No Zero-Data-Retention (ZDR) route is currently connected or available for "${alias.id}". Connect a ZDR provider (OpenRouter, Pollinations BYOP, Groq, or SambaNova).`,
        });
      }
      if (anySkippedCooldown) {
        throw new RouteResolutionError({
          status: 429,
          code: 'all_provider_routes_rate_limited',
          message: `All connected provider routes for "${alias.id}" are in 429 cooldown. Retry after ${minCooldownSeconds ?? 30}s.`,
          retryAfterSeconds: minCooldownSeconds ?? 30,
        });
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
      zdrOnly,
      candidates: allCandidates,
      ...(acquiredLease ? { quotaLease: acquiredLease } : {}),
    };
  }

  // === Branch B: Pinned Canonical Model ID (Strict Zero-Silent-Swap) ===
  const hasAnyZdrRoute = resolved.model.routes.some((r) => r.privacyPolicy === 'zdr');
  if (zdrOnly && !hasAnyZdrRoute && !options.allowFallback) {
    throw new RouteResolutionError({
      status: 422,
      code: 'zdr_route_unavailable',
      message: `Model "${resolved.model.id}" has zero Zero-Data-Retention (ZDR) upstream routes.`,
    });
  }

  const primary = expandCandidatesForModel({
    model: resolved.model,
    status: statusMap.get(resolved.model.id),
    cachedCatalog,
    userCreds,
    cooldownMap,
    preferredProvider: options.principal.preferredProvider,
    zdrOnly,
    isFallbackModel: false,
  });

  const allCandidates: RouteCandidate[] = [...primary.candidates];

  if (options.allowFallback) {
    const fallbackModelIds: string[] = [];
    for (const candidateModel of ELITE_MODELS) {
      if (
        candidateModel.id !== resolved.model.id &&
        candidateModel.category === resolved.model.category
      ) {
        fallbackModelIds.push(candidateModel.id);
      }
    }
    for (const candidateModel of ALL_MODELS) {
      if (
        candidateModel.id !== resolved.model.id &&
        candidateModel.category === resolved.model.category &&
        !fallbackModelIds.includes(candidateModel.id)
      ) {
        fallbackModelIds.push(candidateModel.id);
      }
    }
    for (const candidateModel of ELITE_MODELS) {
      if (candidateModel.id !== resolved.model.id && !fallbackModelIds.includes(candidateModel.id)) {
        fallbackModelIds.push(candidateModel.id);
      }
    }

    for (const fallbackId of fallbackModelIds) {
      const fallbackModel = getModelById(fallbackId);
      if (!fallbackModel) continue;
      if (zdrOnly && !fallbackModel.routes.some((r) => r.privacyPolicy === 'zdr')) continue;
      const fb = expandCandidatesForModel({
        model: fallbackModel,
        status: statusMap.get(fallbackModel.id),
        cachedCatalog,
        userCreds,
        cooldownMap,
        preferredProvider: options.principal.preferredProvider,
        zdrOnly,
        isFallbackModel: true,
        // Allow sibling model on same provider when caller explicitly opted into fallback
        ignoreCooldowns: primary.skippedCooldown,
      });
      allCandidates.push(...fb.candidates);
    }
  }

  if (allCandidates.length === 0) {
    if (zdrOnly && (primary.skippedZdr || !hasAnyZdrRoute)) {
      throw new RouteResolutionError({
        status: 422,
        code: 'zdr_route_unavailable',
        message: `No Zero-Data-Retention (ZDR) upstream route is currently available for "${resolved.model.id}".`,
      });
    }
    if (primary.skippedCooldown && !primary.missingCredential) {
      throw new RouteResolutionError({
        status: 429,
        code: 'all_provider_routes_rate_limited',
        message: `All connected routes for "${resolved.model.id}" are in 429 cooldown. Retry after ${primary.minCooldownSeconds ?? 30}s.`,
        retryAfterSeconds: primary.minCooldownSeconds ?? 30,
      });
    }
    if (primary.skippedQuarantined && !primary.missingCredential) {
      throw new RouteResolutionError({
        status: 503,
        code: 'route_quarantined',
        message: `All upstream routes for "${resolved.model.id}" are currently quarantined by authenticity verification. Pass X-Wireseal-Allow-Fallback: true to allow explicit fallback.`,
        retryAfterSeconds: 60,
      });
    }
    if (primary.skippedOffline) {
      throw new RouteResolutionError({
        status: 503,
        code: 'model_offline',
        message: `Model "${resolved.model.id}" is currently offline at upstream providers.`,
        retryAfterSeconds: 60,
      });
    }
    throw new RouteResolutionError({
      status: 401,
      code: 'user_credential_required',
      message: `Model "${resolved.model.id}" requires your own free provider credential (connect 1-Click OpenRouter / Pollinations BYOP OAuth or pass X-Provider-Key). Wireseal never uses operator API keys.`,
    });
  }

  return {
    requestedModelId: resolved.requestedId,
    targetModel: resolved.model,
    isSemanticAlias: false,
    allowFallback: options.allowFallback,
    zdrOnly,
    candidates: allCandidates,
    ...(acquiredLease ? { quotaLease: acquiredLease } : {}),
  };
  } catch (err) {
    releaseAcquiredLeaseOnAbort();
    throw err;
  }
}

/**
 * Executes an inference request across planned OmniRoute candidates:
 * - On upstream `429` / `502` / `503`:
 *   1. Records short-TTL `(provider, keyLabel)` cooldown (30s–90s) in the user's sharded DO!
 *   2. For semantic aliases, automatically rotates across user keys, providers, and ranked models.
 *   3. For pinned models, strictly enforces Zero-Silent-Swap: fails over across keys/providers serving
 *      the EXACT same canonical model, or sibling models ONLY when `X-Wireseal-Allow-Fallback: true`.
 * - Tracks `failoverCount` and `attemptedProviders` for transparent response headers and signed receipts.
 */
export async function executeRoutedInference(options: {
  readonly plan: RoutePlan;
  readonly request: NormalizedChatRequest;
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
  readonly userId?: string;
  readonly ttfbTimeoutMs?: number;
  readonly onBackgroundWrite?: (promise: Promise<unknown>) => void;
}): Promise<RoutedExecutionResult> {
  const { plan, request, env, fetchImpl, nowMs, userId, ttfbTimeoutMs, onBackgroundWrite } = options;
  let lastError: UpstreamHttpError | null = null;
  const attemptedProviders: string[] = [];
  const attemptedErrors: Array<{
    readonly provider: UpstreamProviderId;
    readonly keyLabel: string;
    readonly modelId: string;
    readonly status: number;
    readonly retryAfterSeconds: number | null;
    readonly message: string;
  }> = [];

  for (let i = 0; i < plan.candidates.length; i++) {
    const candidate = plan.candidates[i]!;

    // Defense-in-depth Zero-Silent-Swap: pinned models never execute a different model without opt-in
    if (
      !plan.isSemanticAlias &&
      !plan.allowFallback &&
      (candidate.isFallbackModel || candidate.model.id !== plan.targetModel.id)
    ) {
      break;
    }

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
        request: {
          ...request,
          model: candidate.route.upstreamModelId,
        },
        env,
        apiKey: candidate.apiKey,
        ttfbTimeoutMs: candidateTtfbTimeoutMs,
        fetchImpl,
        nowMs,
      });

      return {
        requestedModelId: plan.requestedModelId,
        servedModelId: candidate.model.id,
        candidate,
        upstream,
        failoverCount: i,
        attemptedProviders,
      };
    } catch (err) {
      if (!(err instanceof UpstreamHttpError)) {
        throw err;
      }
      lastError = err;
      attemptedErrors.push({
        provider: candidate.route.provider,
        keyLabel: candidate.keyLabel,
        modelId: candidate.model.id,
        status: err.status,
        retryAfterSeconds: err.retryAfterSeconds,
        message: err.message,
      });

      // Record short-TTL (30s–90s) cooldown in per-user DO non-blockingly via waitUntil so failover is instant!
      if (RETRYABLE_UPSTREAM_STATUSES.has(err.status) && userId) {
        const cooldownPromise = setProviderCooldown(env, {
          userId,
          provider: candidate.route.provider,
          keyLabel: candidate.keyLabel,
          durationSeconds: err.retryAfterSeconds ?? undefined,
          reason: err.code === 'upstream_ttfb_timeout' ? 'upstream_timeout' : `upstream_${err.status}`,
          nowMs,
        }).catch(() => {
          // Non-fatal DO cooldown write error
        });
        if (onBackgroundWrite) {
          onBackgroundWrite(cooldownPromise);
        } else {
          void cooldownPromise;
        }
      }

      // On 4xx client errors (other than 429), do not mask caller/key errors with failover/fallback
      if (err.status >= 400 && err.status < 500 && err.status !== 429) {
        throw err;
      }

      const nextCandidate = plan.candidates[i + 1];
      if (!nextCandidate) {
        break;
      }

      if (!RETRYABLE_UPSTREAM_STATUSES.has(err.status)) {
        break;
      }

      if (plan.isSemanticAlias) {
        continue;
      }

      const isSameModelFailover =
        !nextCandidate.isFallbackModel && nextCandidate.model.id === plan.targetModel.id;

      if (isSameModelFailover) {
        continue;
      }

      // Strict Zero-Silent-Swap: never silently retry on a different model unless opted in
      if (!plan.allowFallback) {
        break;
      }
    }
  }

  if (attemptedErrors.length > 1) {
    const anyRateLimited = attemptedErrors.some((entry) => entry.status === 429);
    const retryAfterCandidates = attemptedErrors
      .map((entry) => entry.retryAfterSeconds)
      .filter((sec): sec is number => sec !== null && Number.isFinite(sec) && sec > 0);
    const retryAfterSeconds =
      retryAfterCandidates.length > 0 ? Math.min(...retryAfterCandidates) : 30;
    const providersSummary = attemptedErrors
      .map((entry) => `${entry.provider} (${entry.status})`)
      .join(', ');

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
