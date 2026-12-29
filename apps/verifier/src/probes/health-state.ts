// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  ModelHealthSnapshotV1Schema,
  RouteHealthEntrySchema,
  UPSTREAM_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type ModelHealthEntry,
  type ModelHealthSnapshotV1,
  type ModelHealthState,
  type RouteHealthCheckSource,
  type RouteHealthEntry,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared';

export const KV_MODELS_HEALTH_KEY = 'models:health:v1';
export const KV_MODELS_HEALTH_TTL_SECONDS = 86_400;
export const KV_OBSERVATORY_TELEMETRY_KEY = 'observatory:telemetry:v1';

export const ROUTE_DEGRADED_FAILURE_THRESHOLD = 1;
export const ROUTE_PRUNE_FAILURE_THRESHOLD = 2;
export const ROUTE_RECOVERY_PASS_THRESHOLD = 3;
export const PASSIVE_FAILURE_PRUNE_THRESHOLD = 3;
/**
 * Half-open auto-recovery windows for passive BYOK/OAuth telemetry.
 * Because Verifier strictly enforces Zero-Operator-AI-Spend (zero active BYOK probing),
 * passive route states MUST auto-decay so no BYOK/OAuth route can ever lock out permanently.
 */
export const PASSIVE_DEGRADED_DECAY_MS = 30 * 60 * 1000; // 30 minutes
export const PASSIVE_PRUNED_DECAY_MS = 30 * 60 * 1000; // 30 minutes (for passive 404s)
export const PASSIVE_STRUCTURAL_PRUNE_DECAY_MS = 2 * 60 * 60 * 1000; // 2 hours (for silent_swap / paid_flip / 410)

const KNOWN_UPSTREAM_PROVIDERS = new Set<string>(UPSTREAM_PROVIDER_IDS);

const IMMEDIATE_PRUNE_ERROR_CODES = new Set<string>([
  'upstream_402',
  'upstream_402_balance_exhausted',
  'upstream_200_error_402',
  'upstream_payment_required',
  'paid_flip',
  'upstream_503',
  'upstream_410',
  'provider_offline',
  'silent_swap',
]);

/**
 * Only truly global, account-independent structural failures may globally prune a
 * personal BYOK/OAuth route from passive Gateway telemetry.
 * Per-user rate limits (429), personal account balances (402), and transient spikes (503/timeout)
 * are isolated per-key via Durable Object cooldowns and MUST NEVER poison other users globally.
 */
const PASSIVE_BYOK_IMMEDIATE_PRUNE_CODES = new Set<string>([
  'silent_swap',
  'paid_flip',
  'upstream_410',
  'provider_offline',
]);

const PASSIVE_BYOK_THRESHOLD_PRUNE_CODES = new Set<string>(['upstream_404']);

function extractProviderFromRouteKey(routeKey: string): UpstreamProviderId | null {
  const idx = routeKey.indexOf(':');
  if (idx <= 0) return null;
  const raw = routeKey.slice(0, idx);
  return KNOWN_UPSTREAM_PROVIDERS.has(raw) ? (raw as UpstreamProviderId) : null;
}

export function isPassiveByokPruneEligible(
  errorCode: string | undefined,
  consecutiveFailures: number,
): boolean {
  if (!errorCode) return false;
  if (PASSIVE_BYOK_IMMEDIATE_PRUNE_CODES.has(errorCode)) return true;
  if (
    PASSIVE_BYOK_THRESHOLD_PRUNE_CODES.has(errorCode) &&
    consecutiveFailures >= PASSIVE_FAILURE_PRUNE_THRESHOLD
  ) {
    return true;
  }
  return false;
}

function getPassivePruneDecayMs(errorCode: string | undefined): number {
  if (errorCode && PASSIVE_BYOK_IMMEDIATE_PRUNE_CODES.has(errorCode)) {
    return PASSIVE_STRUCTURAL_PRUNE_DECAY_MS;
  }
  return PASSIVE_PRUNED_DECAY_MS;
}

export interface RouteProbeOutcome {
  readonly modelId: string;
  readonly routeKey: string;
  readonly passed: boolean;
  readonly checkedAt: string;
  readonly checkSource: RouteHealthCheckSource;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly latencyMs?: number;
  readonly immediatePrune?: boolean;
}

export interface PassiveRouteObservation {
  readonly quotaSource?: string;
  readonly modelId: string;
  readonly provider: UpstreamProviderId;
  readonly routeKey: string;
  readonly calls24h: number;
  readonly successes24h: number;
  readonly rateLimit429Count24h: number;
  readonly balance402Count24h: number;
  readonly error5xxCount24h: number;
  readonly silentSwapCount24h: number;
  readonly consecutiveFailures: number;
  readonly consecutive404Failures?: number;
  readonly hasExplicitConsecutive: boolean;
  readonly lastObservedAt: string;
  readonly lastErrorCode?: string;
  readonly lastErrorMessage?: string;
}

export function makeRouteKey(provider: UpstreamProviderId, upstreamModelId: string): string {
  return `${provider}:${upstreamModelId}`;
}

export function isImmediatePruneErrorCode(errorCode: string | undefined): boolean {
  return typeof errorCode === 'string' && IMMEDIATE_PRUNE_ERROR_CODES.has(errorCode);
}

/**
 * Pure route-level hysteresis transition:
 * - `healthy` -> `degraded` after 1 failure
 * - `degraded` -> `pruned` after 2 consecutive failures (or 1 immediate-prune error: 402/503/410/silent_swap)
 * - `pruned` -> `healthy` ONLY after 3 consecutive passes across separate check cycles
 */
export function transitionRouteHealth(
  previous: RouteHealthEntry | undefined,
  outcome: RouteProbeOutcome,
): RouteHealthEntry {
  const checkedAt = outcome.checkedAt;
  const latency =
    typeof outcome.latencyMs === 'number' && Number.isFinite(outcome.latencyMs) && outcome.latencyMs >= 0
      ? Math.round(outcome.latencyMs)
      : undefined;

  if (outcome.passed) {
    const consecutivePasses = (previous?.consecutivePasses ?? 0) + 1;
    const nextState: ModelHealthState =
      previous?.state === 'pruned'
        ? consecutivePasses >= ROUTE_RECOVERY_PASS_THRESHOLD
          ? 'healthy'
          : 'pruned'
        : 'healthy';

    const entry: RouteHealthEntry = {
      routeKey: outcome.routeKey,
      state: nextState,
      consecutivePasses,
      consecutiveFailures: 0,
      lastCheckedAt: checkedAt,
      ...(nextState === 'pruned' && previous?.lastErrorCode
        ? { lastErrorCode: previous.lastErrorCode }
        : {}),
      ...(nextState === 'pruned' && previous?.lastErrorMessage
        ? { lastErrorMessage: previous.lastErrorMessage }
        : {}),
      ...(latency !== undefined ? { lastLatencyMs: latency } : {}),
      checkSource: outcome.checkSource,
    };
    return RouteHealthEntrySchema.parse(entry);
  }

  const consecutiveFailures = (previous?.consecutiveFailures ?? 0) + 1;
  const immediate =
    outcome.immediatePrune === true || isImmediatePruneErrorCode(outcome.errorCode);
  const nextState: ModelHealthState =
    previous?.state === 'pruned'
      ? 'pruned'
      : immediate || consecutiveFailures >= ROUTE_PRUNE_FAILURE_THRESHOLD
        ? 'pruned'
        : 'degraded';

  const errorCode = outcome.errorCode?.trim() || 'probe_failed';
  const errorMessage = outcome.errorMessage?.trim().slice(0, 240) || undefined;

  const entry: RouteHealthEntry = {
    routeKey: outcome.routeKey,
    state: nextState,
    consecutivePasses: 0,
    consecutiveFailures,
    lastCheckedAt: checkedAt,
    lastErrorCode: errorCode,
    ...(errorMessage ? { lastErrorMessage: errorMessage } : {}),
    ...(latency !== undefined ? { lastLatencyMs: latency } : {}),
    checkSource: outcome.checkSource,
  };
  return RouteHealthEntrySchema.parse(entry);
}

export function parseModelsHealthSnapshot(rawJson: string | null): ModelHealthSnapshotV1 | null {
  if (!rawJson) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  const checked = ModelHealthSnapshotV1Schema.safeParse(parsed);
  return checked.success ? checked.data : null;
}

function asNonNegativeInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

/**
 * Defensively parses bounded passive Gateway telemetry from `observatory:telemetry:v1`
 * so OAuth/BYOK models with `0` recent successes and `>= 3` consecutive failures
 * transition to `pruned` without spending extra AI tokens.
 */
export function parsePassiveTelemetryObservations(
  rawObservatoryJson: string | null,
  models: readonly WiresealModel[] = ALL_MODELS,
): PassiveRouteObservation[] {
  if (!rawObservatoryJson) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawObservatoryJson);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return [];
  }

  const root = parsed as Record<string, unknown>;
  const modelProviders = root.modelProviders;
  if (!modelProviders || typeof modelProviders !== 'object' || Array.isArray(modelProviders)) {
    return [];
  }

  const modelMap = new Map<string, WiresealModel>();
  for (const m of models) {
    modelMap.set(m.id, m);
  }

  const observations: PassiveRouteObservation[] = [];
  for (const [key, rawBucket] of Object.entries(modelProviders as Record<string, unknown>)) {
    const sepIdx = key.lastIndexOf('::');
    if (sepIdx <= 0) continue;
    const modelId = key.slice(0, sepIdx);
    const providerRaw = key.slice(sepIdx + 2);
    if (!KNOWN_UPSTREAM_PROVIDERS.has(providerRaw)) continue;
    const provider = providerRaw as UpstreamProviderId;

    const model = modelMap.get(modelId);
    if (!model) continue;
    const route = model.routes.find((r) => r.provider === provider);
    if (!route) continue;

    if (!rawBucket || typeof rawBucket !== 'object' || Array.isArray(rawBucket)) continue;
    const b = rawBucket as Record<string, unknown>;

    const lastObservedAt =
      typeof b.lastObservedAt === 'string' && Number.isFinite(Date.parse(b.lastObservedAt))
        ? b.lastObservedAt
        : typeof root.updatedAt === 'string' && Number.isFinite(Date.parse(root.updatedAt))
          ? root.updatedAt
          : null;
    if (!lastObservedAt) continue;

    const calls24h = asNonNegativeInt(b.calls24h);
    const successes24h = asNonNegativeInt(b.successes24h);
    const rateLimit429Count24h = asNonNegativeInt(b.rateLimit429Count24h);
    const balance402Count24h = asNonNegativeInt(b.balance402Count24h);
    const error5xxCount24h = asNonNegativeInt(b.error5xxCount24h);
    const silentSwapCount24h = asNonNegativeInt(b.silentSwapCount24h);
    const derivedFailures = Math.max(
      rateLimit429Count24h + balance402Count24h + error5xxCount24h + silentSwapCount24h,
      Math.max(0, calls24h - successes24h),
    );
    const explicitConsecutive =
      typeof b.consecutiveFailures === 'number' &&
      Number.isFinite(b.consecutiveFailures) &&
      b.consecutiveFailures >= 0
        ? Math.floor(b.consecutiveFailures)
        : null;
    const explicitConsecutive404 =
      typeof b.consecutive404Failures === 'number' &&
      Number.isFinite(b.consecutive404Failures) &&
      b.consecutive404Failures >= 0
        ? Math.floor(b.consecutive404Failures)
        : undefined;
    const hasExplicitConsecutive = explicitConsecutive !== null;
    const consecutiveFailures =
      explicitConsecutive !== null
        ? explicitConsecutive
        : successes24h === 0
          ? derivedFailures
          : 0;

    let lastErrorCode =
      typeof b.lastErrorCode === 'string' && b.lastErrorCode.trim().length > 0
        ? b.lastErrorCode.trim()
        : undefined;
    if (!lastErrorCode && consecutiveFailures > 0) {
      if (silentSwapCount24h > 0) lastErrorCode = 'silent_swap';
      else if (balance402Count24h > 0) lastErrorCode = 'upstream_402';
      else if (rateLimit429Count24h > 0) lastErrorCode = 'upstream_429';
      else if (error5xxCount24h > 0) lastErrorCode = 'upstream_5xx';
      else lastErrorCode = 'passive_failure';
    }

    const lastErrorMessage =
      typeof b.lastErrorMessage === 'string' && b.lastErrorMessage.trim().length > 0
        ? b.lastErrorMessage.trim().slice(0, 240)
        : consecutiveFailures > 0
          ? `Passive gateway telemetry observed ${consecutiveFailures} consecutive failures (${rateLimit429Count24h}x 429, ${balance402Count24h}x 402, ${error5xxCount24h}x 5xx)`
          : undefined;

    observations.push({
      modelId,
      provider,
      routeKey: makeRouteKey(route.provider, route.upstreamModelId),
      calls24h,
      successes24h,
      rateLimit429Count24h,
      balance402Count24h,
      error5xxCount24h,
      silentSwapCount24h,
      consecutiveFailures,
      ...(explicitConsecutive404 !== undefined
        ? { consecutive404Failures: explicitConsecutive404 }
        : {}),
      hasExplicitConsecutive,
      ...(typeof b.quotaSource === 'string' ? { quotaSource: b.quotaSource } : {}),
      lastObservedAt,
      ...(lastErrorCode ? { lastErrorCode } : {}),
      ...(lastErrorMessage ? { lastErrorMessage } : {}),
    });
  }

  return observations;
}

export interface ReconcileHealthSnapshotOptions {
  readonly previous: ModelHealthSnapshotV1 | null;
  readonly probeOutcomes: readonly RouteProbeOutcome[];
  readonly passiveObservations: readonly PassiveRouteObservation[];
  readonly offlineProviders: ReadonlySet<UpstreamProviderId>;
  readonly nowIso: string;
  readonly probesExecuted: number;
  readonly models?: readonly WiresealModel[];
}

export interface ReconcileHealthSnapshotResult {
  readonly snapshot: ModelHealthSnapshotV1;
  readonly newlyPrunedRoutes: number;
  readonly newlyPrunedModels: number;
  readonly changed: boolean;
}

/**
 * Reconciles previous `ModelHealthSnapshotV1` with active E2E probe outcomes,
 * passive Gateway telemetry failures, and explicit provider outages into the next
 * atomic `ModelHealthSnapshotV1` snapshot.
 */
export function reconcileModelHealthSnapshot(
  options: ReconcileHealthSnapshotOptions,
): ReconcileHealthSnapshotResult {
  const models = options.models ?? ALL_MODELS;
  const previousModels = options.previous?.models ?? {};
  const nowMs = Date.parse(options.nowIso);

  // Clone mutable per-model route maps from previous snapshot and auto-heal stale/account-scoped
  // passive BYOK/OAuth entries so no BYOK/OAuth route can ever become permanently locked out.
  const routesByModel = new Map<string, Map<string, RouteHealthEntry>>();
  let newlyPrunedRoutes = 0;
  let changed = false;

  for (const [modelId, modelEntry] of Object.entries(previousModels)) {
    const rMap = new Map<string, RouteHealthEntry>();
    for (const [rk, rEntry] of Object.entries(modelEntry.routes)) {
      if (rEntry.checkSource === 'passive-gateway' && rEntry.state !== 'healthy') {
        const provider = extractProviderFromRouteKey(rk);
        const isSharedZeroSignup = rEntry.credentialClass
          ? rEntry.credentialClass === 'zero-signup'
          : provider !== null && ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(provider);
        const lastMs = Date.parse(rEntry.lastCheckedAt);
        const ageMs =
          Number.isFinite(nowMs) && Number.isFinite(lastMs) ? Math.max(0, nowMs - lastMs) : 0;

        if (!isSharedZeroSignup) {
          if (rEntry.state === 'pruned') {
            if (!isPassiveByokPruneEligible(rEntry.lastErrorCode, rEntry.consecutiveFailures)) {
              // Legacy/account-scoped 429/402/503 passive prune on BYOK/OAuth: self-heal immediately!
              rMap.set(
                rk,
                RouteHealthEntrySchema.parse({
                  routeKey: rEntry.routeKey,
                  credentialClass: 'personal',
                  state: 'healthy',
                  consecutivePasses: 1,
                  consecutiveFailures: 0,
                  lastCheckedAt: rEntry.lastCheckedAt,
                  checkSource: 'passive-gateway',
                }),
              );
              changed = true;
              continue;
            }
            if (ageMs >= getPassivePruneDecayMs(rEntry.lastErrorCode)) {
              // Half-open circuit breaker: allow trial traffic after structural prune decay window.
              rMap.set(
                rk,
                RouteHealthEntrySchema.parse({
                  routeKey: rEntry.routeKey,
                  credentialClass: 'personal',
                  state: 'degraded',
                  consecutivePasses: 0,
                  consecutiveFailures: 1,
                  lastCheckedAt: options.nowIso,
                  ...(rEntry.lastErrorCode ? { lastErrorCode: rEntry.lastErrorCode } : {}),
                  ...(rEntry.lastErrorMessage ? { lastErrorMessage: rEntry.lastErrorMessage } : {}),
                  checkSource: 'passive-gateway',
                }),
              );
              changed = true;
              continue;
            }
          } else if (rEntry.state === 'degraded' && ageMs >= PASSIVE_DEGRADED_DECAY_MS) {
            rMap.set(
              rk,
              RouteHealthEntrySchema.parse({
                routeKey: rEntry.routeKey,
                credentialClass: 'personal',
                state: 'healthy',
                consecutivePasses: 1,
                consecutiveFailures: 0,
                lastCheckedAt: rEntry.lastCheckedAt,
                checkSource: 'passive-gateway',
              }),
            );
            changed = true;
            continue;
          }
        }
      }
      rMap.set(rk, rEntry);
    }
    routesByModel.set(modelId, rMap);
  }

  const activelyProbedKeys = new Set<string>();

  // 1. Apply active E2E probe outcomes
  for (const outcome of options.probeOutcomes) {
    let rMap = routesByModel.get(outcome.modelId);
    if (!rMap) {
      rMap = new Map<string, RouteHealthEntry>();
      routesByModel.set(outcome.modelId, rMap);
    }
    const prevRoute = rMap.get(outcome.routeKey);
    const nextRoute = transitionRouteHealth(prevRoute, outcome);
    if (prevRoute?.state !== 'pruned' && nextRoute.state === 'pruned') {
      newlyPrunedRoutes++;
    }
    rMap.set(outcome.routeKey, { ...nextRoute, credentialClass: 'zero-signup' });
    activelyProbedKeys.add(`${outcome.modelId}::${outcome.routeKey}`);
    changed = true;
  }

  // 2. Apply passive Gateway telemetry (for routes not actively probed in this cycle)
  for (const obs of options.passiveObservations) {
    if (activelyProbedKeys.has(`${obs.modelId}::${obs.routeKey}`)) {
      continue;
    }
    let rMap = routesByModel.get(obs.modelId);
    if (!rMap) {
      rMap = new Map<string, RouteHealthEntry>();
      routesByModel.set(obs.modelId, rMap);
    }
    const prevRoute = rMap.get(obs.routeKey);
    const obsMs = Date.parse(obs.lastObservedAt);
    if (prevRoute) {
      const prevMs = Date.parse(prevRoute.lastCheckedAt);
      if (Number.isFinite(prevMs) && Number.isFinite(obsMs) && obsMs <= prevMs) {
        continue;
      }
    }

    const personal = obs.quotaSource && obs.quotaSource !== 'zero-signup-cloud';
    if (personal && obs.consecutiveFailures > 0 &&
        /^(upstream_(402|429|rate_limited|balance_exhausted)|quota_exhausted)/.test(obs.lastErrorCode ?? '')) continue;
    const isSharedZeroSignup = !personal && ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(obs.provider);
    const credentialClass = isSharedZeroSignup ? 'zero-signup' : 'personal';
    const obsAgeMs =
      Number.isFinite(nowMs) && Number.isFinite(obsMs) ? Math.max(0, nowMs - obsMs) : 0;

    const noRecentSuccessSinceFailures =
      obs.hasExplicitConsecutive ? obs.consecutiveFailures > 0 : obs.successes24h === 0;

    if (noRecentSuccessSinceFailures && obs.consecutiveFailures > 0) {
      if (!isSharedZeroSignup) {
        // Personal BYOK / OAuth route: ONLY truly global structural errors may prune globally.
        // Account-scoped/transient 429, 402, 503, 5xx, timeout are strictly capped at `degraded`
        // (and expire after PASSIVE_DEGRADED_DECAY_MS) so one user never poisons other users!
        const effectiveErrorCode = obs.lastErrorCode;
        const effectiveConsecutive =
          effectiveErrorCode === 'upstream_404' && obs.consecutive404Failures !== undefined
            ? obs.consecutive404Failures
            : obs.consecutiveFailures;
        const canGloballyPruneByok = isPassiveByokPruneEligible(
          effectiveErrorCode,
          effectiveConsecutive,
        );
        if (canGloballyPruneByok) {
          if (obsAgeMs >= getPassivePruneDecayMs(effectiveErrorCode)) {
            continue;
          }
          const nextRoute = transitionRouteHealth(prevRoute, {
            modelId: obs.modelId,
            routeKey: obs.routeKey,
            passed: false,
            checkedAt: obs.lastObservedAt,
            checkSource: 'passive-gateway',
            errorCode: effectiveErrorCode ?? 'passive_failure',
            errorMessage: obs.lastErrorMessage,
            immediatePrune: true,
          });
          const adjustedRoute: RouteHealthEntry =
            nextRoute.consecutiveFailures < obs.consecutiveFailures
              ? RouteHealthEntrySchema.parse({
                  ...nextRoute,
                  consecutiveFailures: obs.consecutiveFailures,
                })
              : nextRoute;
          if (prevRoute?.state !== 'pruned' && adjustedRoute.state === 'pruned') {
            newlyPrunedRoutes++;
          }
          rMap.set(obs.routeKey, { ...adjustedRoute, credentialClass });
          changed = true;
        } else {
          // Account-scoped / transient BYOK failure -> cap at `degraded`, never `pruned`!
          if (obsAgeMs >= PASSIVE_DEGRADED_DECAY_MS) {
            continue;
          }
          const degradedEntry = RouteHealthEntrySchema.parse({
            credentialClass,
            routeKey: obs.routeKey,
            state: 'degraded',
            consecutivePasses: 0,
            consecutiveFailures: obs.consecutiveFailures,
            lastCheckedAt: obs.lastObservedAt,
            lastErrorCode: obs.lastErrorCode?.trim() || 'passive_failure',
            ...(obs.lastErrorMessage?.trim()
              ? { lastErrorMessage: obs.lastErrorMessage.trim().slice(0, 240) }
              : {}),
            checkSource: 'passive-gateway',
          });
          rMap.set(obs.routeKey, degradedEntry);
          changed = true;
        }
        continue;
      }

      // Shared zero-signup cloud pool: keep full passive pruning (actively re-probed every 15m).
      const isImmediatePassiveError = isImmediatePruneErrorCode(obs.lastErrorCode);

      if (obs.consecutiveFailures >= PASSIVE_FAILURE_PRUNE_THRESHOLD || isImmediatePassiveError) {
        const nextRoute = transitionRouteHealth(prevRoute, {
          modelId: obs.modelId,
          routeKey: obs.routeKey,
          passed: false,
          checkedAt: obs.lastObservedAt,
          checkSource: 'passive-gateway',
          errorCode: obs.lastErrorCode ?? 'passive_failure',
          errorMessage: obs.lastErrorMessage,
          immediatePrune: true,
        });
        const adjustedRoute: RouteHealthEntry =
          nextRoute.consecutiveFailures < obs.consecutiveFailures
            ? RouteHealthEntrySchema.parse({
                ...nextRoute,
                consecutiveFailures: obs.consecutiveFailures,
              })
            : nextRoute;
        if (prevRoute?.state !== 'pruned' && adjustedRoute.state === 'pruned') {
          newlyPrunedRoutes++;
        }
        rMap.set(obs.routeKey, { ...adjustedRoute, credentialClass });
        changed = true;
      } else {
        const nextRoute = transitionRouteHealth(prevRoute, {
          modelId: obs.modelId,
          routeKey: obs.routeKey,
          passed: false,
          checkedAt: obs.lastObservedAt,
          checkSource: 'passive-gateway',
          errorCode: obs.lastErrorCode ?? 'passive_failure',
          errorMessage: obs.lastErrorMessage,
        });
        if (prevRoute?.state !== 'pruned' && nextRoute.state === 'pruned') {
          newlyPrunedRoutes++;
        }
        rMap.set(obs.routeKey, { ...nextRoute, credentialClass });
        changed = true;
      }
    } else if (
      obs.successes24h > 0 &&
      obs.consecutiveFailures === 0 &&
      prevRoute?.checkSource === 'passive-gateway' &&
      prevRoute.state !== 'healthy'
    ) {
      const nextRoute = transitionRouteHealth(prevRoute, {
        modelId: obs.modelId,
        routeKey: obs.routeKey,
        passed: true,
        checkedAt: obs.lastObservedAt,
        checkSource: 'passive-gateway',
      });
      rMap.set(obs.routeKey, { ...nextRoute, credentialClass });
      changed = true;
    }
  }

  // 3. Reconcile model-level health entries
  const nextModels: Record<string, ModelHealthEntry> = {};
  let newlyPrunedModels = 0;

  for (const model of models) {
    const rMap = routesByModel.get(model.id);
    const totalRoutes = model.routes.length;
    let healthyRoutes = 0;
    let hasExplicitHealthyOrUncheckedRoute = false;
    let maxHealthyPasses = 0;
    let maxFailures = 0;
    let latestCheckedAtMs = Number.NEGATIVE_INFINITY;
    let latestCheckedAtIso = options.nowIso;
    const failureReasons: string[] = [];

    const routeRecord: Record<string, RouteHealthEntry> = {};
    for (const route of model.routes) {
      const rk = makeRouteKey(route.provider, route.upstreamModelId);
      const rEntry = rMap?.get(rk);
      if (rEntry) {
        routeRecord[rk] = rEntry;
        const ts = Date.parse(rEntry.lastCheckedAt);
        if (Number.isFinite(ts) && ts >= latestCheckedAtMs) {
          latestCheckedAtMs = ts;
          latestCheckedAtIso = rEntry.lastCheckedAt;
        }
      }

      const isOfflineProvider = options.offlineProviders.has(route.provider);
      if (isOfflineProvider) {
        failureReasons.push(`${route.provider}: provider-offline`);
        continue;
      }

      if (rEntry?.state === 'pruned') {
        maxFailures = Math.max(maxFailures, rEntry.consecutiveFailures);
        failureReasons.push(
          `${route.provider}: ${rEntry.lastErrorCode ?? 'pruned'}${
            rEntry.lastErrorMessage ? ` (${rEntry.lastErrorMessage})` : ''
          }`,
        );
        continue;
      }

      healthyRoutes++;
      if (!rEntry || rEntry.state === 'healthy') {
        hasExplicitHealthyOrUncheckedRoute = true;
        maxHealthyPasses = Math.max(maxHealthyPasses, rEntry?.consecutivePasses ?? 1);
      } else {
        // route is 'degraded'
        maxFailures = Math.max(maxFailures, rEntry.consecutiveFailures);
      }
    }

    const hadPrevious = previousModels[model.id] !== undefined;
    const hasCheckedRoutes = Object.keys(routeRecord).length > 0;
    const hasOfflineImpact = healthyRoutes < totalRoutes;

    if (!hadPrevious && !hasCheckedRoutes && !hasOfflineImpact) {
      continue;
    }

    const modelState: ModelHealthState =
      healthyRoutes === 0
        ? 'pruned'
        : hasExplicitHealthyOrUncheckedRoute
          ? 'healthy'
          : 'degraded';

    if (previousModels[model.id]?.state !== 'pruned' && modelState === 'pruned') {
      newlyPrunedModels++;
    }
    if (previousModels[model.id]?.state !== modelState || previousModels[model.id]?.healthyRoutes !== healthyRoutes) {
      changed = true;
    }

    const prunedReason =
      modelState === 'pruned'
        ? (failureReasons[0] ?? 'All eligible routes are pruned or offline').slice(0, 300)
        : undefined;

    nextModels[model.id] = {
      modelId: model.id,
      state: modelState,
      healthyRoutes,
      totalRoutes,
      consecutivePasses: modelState === 'pruned' ? 0 : maxHealthyPasses,
      consecutiveFailures: modelState === 'pruned' ? Math.max(1, maxFailures) : 0,
      lastCheckedAt: latestCheckedAtIso,
      ...(prunedReason ? { prunedReason } : {}),
      routes: routeRecord,
    };
  }

  const snapshot = ModelHealthSnapshotV1Schema.parse({
    version: 1,
    updatedAt: options.nowIso,
    probesExecuted: options.probesExecuted,
    models: nextModels,
  });

  return {
    snapshot,
    newlyPrunedRoutes,
    newlyPrunedModels,
    changed,
  };
}
