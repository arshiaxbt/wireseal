// SPDX-License-Identifier: AGPL-3.0-only
import { quotaMultiplier } from './quota-estimates';
import type { PrivacyPolicy } from '@wireseal/shared/headers';
import {
  PROVIDER_METADATA,
  SEMANTIC_ALIASES,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type LlmUpstreamProviderId,
  type MediaOnlyProviderId,
  type QuotaResetSchedule,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared/models';
import type { WiresealMediaModel } from '@wireseal/shared/media-models';
import {
  MEDIA_PROVIDER_FREE_DEFAULTS,
  PROVIDER_RATE_WINDOW_DEFAULTS,
  type ProviderRateLimitSnapshot,
} from '@wireseal/shared/provider-quotas';
import { currentDailyCounter } from './credential-balances';
import type { ProviderBalanceSummary } from '@/app/api/credentials/balances/route';
import { formatProviderShort } from './catalog-utils';

export type QuotaState = 'ready' | 'low' | 'cooldown' | 'exhausted' | 'needs-setup';

export type ProviderAccessMethod = 'oauth' | 'byok' | 'zero-signup-cloud' | 'unconnected';

export type StoredCredentialMode = 'oauth' | 'byok' | 'zero-signup-cloud';

export type QuotaUnit = 'req' | 'chars' | 'credits' | 'minutes' | 'neurons';

export type QuotaSourceKind =
  | 'live-header'
  | 'live-balance'
  | 'tracked-daily'
  | 'free-cloud'
  | 'cooldown'
  | 'unconnected';

export interface ActiveCooldownEntry {
  readonly provider: string;
  readonly keyLabel: string;
  readonly reason: string;
  readonly cooldownUntilMs: number;
  readonly remainingSeconds: number;
}

export interface AccountQuotaSnapshot {
  readonly signedIn: boolean;
  readonly credentialCounts: Readonly<Record<string, number>>;
  readonly credentialModes: Readonly<Record<string, StoredCredentialMode>>;
  readonly disabledZeroSignupProviders: readonly string[];
  readonly balances: Readonly<Record<string, ProviderBalanceSummary>>;
  readonly byProvider: Readonly<Record<string, number>>;
  readonly activeCooldowns: readonly ActiveCooldownEntry[];
  readonly upstreamRateLimits: readonly ProviderRateLimitSnapshot[];
  readonly offlineProviders: readonly string[];
  readonly fetchedAtMs: number;
}

export interface ProviderQuotaStatus {
  readonly provider: UpstreamProviderId;
  readonly accessMethod: ProviderAccessMethod;
  readonly state: QuotaState;
  readonly isOffline: boolean;
  readonly keyCount: number;
  readonly healthyKeyCount: number;
  readonly remaining: number | null;
  readonly limit: number | null;
  readonly usedToday: number;
  readonly unit: QuotaUnit;
  readonly isEstimate: boolean;
  readonly source: QuotaSourceKind;
  readonly cooldownSeconds: number | null;
  readonly resetAtMs: number | null;
  readonly resetSchedule: QuotaResetSchedule;
  readonly balanceLabel: string | null;
}

export interface RouteQuotaDetail extends ProviderQuotaStatus {
  readonly upstreamModelId: string;
  readonly privacyPolicy: PrivacyPolicy;
  readonly priority: number;
}

export interface ModelQuotaStatus {
  readonly modelId: string;
  readonly state: QuotaState;
  readonly remaining: number | null;
  readonly limit: number | null;
  readonly usedToday: number;
  readonly unit: QuotaUnit;
  readonly isEstimate: boolean;
  readonly isFreeCloudOnly: boolean;
  readonly freeCloudProviders: readonly UpstreamProviderId[];
  readonly shortestCooldownSeconds: number | null;
  readonly resetSchedule: QuotaResetSchedule;
  readonly missingProviders: readonly UpstreamProviderId[];
  readonly zdrBlocked: boolean;
  readonly allOffline?: boolean;
  readonly allowanceLabel?: string | null;
  readonly activeRouteCount: number;
  readonly totalEligibleRoutes: number;
  readonly routes: readonly RouteQuotaDetail[];
}

export interface VirtualRouterQuotaStatus {
  readonly routerId: string;
  readonly state: QuotaState;
  readonly readyModelCount: number;
  readonly lowModelCount: number;
  readonly cooldownModelCount: number;
  readonly exhaustedModelCount: number;
  readonly totalCandidateModels: number;
  readonly oauthPoolCount: number;
  readonly byokPoolCount: number;
  readonly cloudPoolCount: number;
  readonly shortestCooldownSeconds: number | null;
  readonly missingProviders: readonly UpstreamProviderId[];
  readonly zdrBlocked: boolean;
  readonly allOffline?: boolean;
  readonly activePools: readonly ProviderQuotaStatus[];
  readonly routes: readonly ProviderQuotaStatus[];
}

const DIRECT_BALANCE_PROVIDERS = new Set<string>([
  'elevenlabs',
  'cartesia',
  'bazaarlink',
  'orcarouter',
  'inpherio',
]);

const RATE_LIMIT_SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const BALANCE_EXHAUSTION_REASON_RE =
  /\b402\b|balance_exhausted|upstream_balance_exhausted|insufficient_balance|quota_exhausted/i;

export function createEmptyAccountQuotaSnapshot(nowMs = Date.now()): AccountQuotaSnapshot {
  return {
    signedIn: false,
    credentialCounts: {},
    credentialModes: {},
    disabledZeroSignupProviders: [],
    balances: {},
    byProvider: {},
    activeCooldowns: [],
    upstreamRateLimits: [],
    offlineProviders: [],
    fetchedAtMs: nowMs,
  };
}

function getBaseLimitAndUnit(
  provider: UpstreamProviderId,
  effectiveKeyCount: number,
): { readonly baseLimit: number | null; readonly baseUnit: QuotaUnit } {
  const mult = quotaMultiplier(provider, effectiveKeyCount);
  if (Object.prototype.hasOwnProperty.call(MEDIA_PROVIDER_FREE_DEFAULTS, provider)) {
    const mediaDef = MEDIA_PROVIDER_FREE_DEFAULTS[provider as MediaOnlyProviderId];
    return {
      baseLimit: mediaDef.limit === null ? null : mediaDef.limit * mult,
      baseUnit: mediaDef.unit,
    };
  }
  const llmDef = PROVIDER_RATE_WINDOW_DEFAULTS[provider as LlmUpstreamProviderId];
  const rpd = llmDef?.rpd ?? PROVIDER_METADATA[provider]?.estimatedDailyRequests ?? 100;
  return {
    baseLimit: rpd * mult,
    baseUnit: 'req',
  };
}

function computeLowOrReadyState(remaining: number, limit: number | null, unit: QuotaUnit): QuotaState {
  if (remaining <= 0) return 'exhausted';
  const ratioLow = limit !== null && limit > 0 && remaining / limit <= 0.2;
  const absLow = unit === 'req' && remaining <= 5;
  return ratioLow || absLow ? 'low' : 'ready';
}

function formatMediaMonthlyAllowanceLabel(limit: number, unit: QuotaUnit): string {
  const compact = formatCompactCount(limit);
  switch (unit) {
    case 'minutes':
      return `${compact}m/mo`;
    case 'credits':
      return `${compact} cr/mo`;
    case 'chars':
      return `${compact} ch/mo`;
    default:
      return `${compact} ${unit}/mo`;
  }
}

/**
 * Pure, deterministic per-provider live quota resolver.
 * Strictly follows honest priority order:
 * 1. Active multi-key cooldown check (`activeCooldownsForProvider.length >= keyCount`)
 * 2. Live upstream rate-limit header snapshot (`upstreamRateLimits` with valid `resetAtMs`)
 * 3. Live provider balance summary (`/api/credentials/balances`)
 * 4. Default-on Zero-Signup Remote Cloud (`Free Cloud` when signed out or `usedToday === 0`)
 * 5. Tracked daily usage vs recurring free-tier cap (`PROVIDER_RATE_WINDOW_DEFAULTS`)
 */
export function computeProviderQuotaStatus(
  provider: UpstreamProviderId,
  snapshot: AccountQuotaSnapshot,
  nowMs = Date.now(),
): ProviderQuotaStatus {
  const meta = PROVIDER_METADATA[provider];
  const resetSchedule: QuotaResetSchedule = meta?.resetSchedule ?? '00:00 UTC';
  const isOffline = snapshot.offlineProviders.includes(provider);
  const rawKeyCount = Math.max(0, Math.floor(snapshot.credentialCounts[provider] ?? 0));
  const usedToday = Math.max(0, Math.floor(snapshot.byProvider[provider] ?? 0));

  let accessMethod: ProviderAccessMethod;
  if (rawKeyCount > 0) {
    const mode = snapshot.credentialModes[provider];
    if (mode === 'zero-signup-cloud') {
      accessMethod = snapshot.disabledZeroSignupProviders.includes(provider)
        ? 'unconnected'
        : 'zero-signup-cloud';
    } else {
      accessMethod = meta?.oauthSupported && mode === 'oauth' ? 'oauth' : 'byok';
    }
  } else if (
    ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(provider) &&
    !snapshot.disabledZeroSignupProviders.includes(provider)
  ) {
    accessMethod = 'zero-signup-cloud';
  } else {
    accessMethod = 'unconnected';
  }

  const keyCount =
    accessMethod === 'unconnected'
      ? 0
      : accessMethod === 'zero-signup-cloud'
        ? 1
        : Math.max(1, rawKeyCount);
  const { baseLimit, baseUnit } = getBaseLimitAndUnit(provider, keyCount);

  if (accessMethod === 'unconnected') {
    return {
      provider,
      accessMethod: 'unconnected',
      state: 'needs-setup',
      isOffline,
      keyCount: 0,
      healthyKeyCount: 0,
      remaining: null,
      limit: baseLimit,
      usedToday,
      unit: baseUnit,
      isEstimate: true,
      source: 'unconnected',
      cooldownSeconds: null,
      resetAtMs: null,
      resetSchedule,
      balanceLabel: null,
    };
  }

  // 1. Active cooldown check across all connected key slots for this provider
  const cooldownsBySlot = new Map<string, ActiveCooldownEntry>();
  for (const cd of snapshot.activeCooldowns) {
    if (cd.provider !== provider || !(cd.cooldownUntilMs > nowMs)) continue;
    const slot = (cd.keyLabel || 'primary').trim().toLowerCase() || 'primary';
    const prev = cooldownsBySlot.get(slot);
    if (!prev || cd.cooldownUntilMs > prev.cooldownUntilMs) {
      cooldownsBySlot.set(slot, cd);
    }
  }

  const cooledEntries = Array.from(cooldownsBySlot.values());
  const healthyKeyCount = Math.max(0, keyCount - cooledEntries.length);

  if (cooledEntries.length >= keyCount) {
    const allBalanceExhausted = cooledEntries.every((cd) =>
      BALANCE_EXHAUSTION_REASON_RE.test(cd.reason),
    );
    if (allBalanceExhausted) {
      return {
        provider,
        accessMethod,
        state: 'exhausted',
        isOffline,
        keyCount,
        healthyKeyCount: 0,
        remaining: 0,
        limit: baseLimit,
        usedToday,
        unit: baseUnit,
        isEstimate: false,
        source: 'cooldown',
        cooldownSeconds: null,
        resetAtMs: null,
        resetSchedule,
        balanceLabel: null,
      };
    }

    let minUntilMs = Number.POSITIVE_INFINITY;
    for (const cd of cooledEntries) {
      if (cd.cooldownUntilMs < minUntilMs) {
        minUntilMs = cd.cooldownUntilMs;
      }
    }
    const minRemainingSeconds = Math.max(1, Math.ceil((minUntilMs - nowMs) / 1000));
    return {
      provider,
      accessMethod,
      state: 'cooldown',
      isOffline,
      keyCount,
      healthyKeyCount: 0,
      remaining: null,
      limit: baseLimit,
      usedToday,
      unit: baseUnit,
      isEstimate: false,
      source: 'cooldown',
      cooldownSeconds: minRemainingSeconds,
      resetAtMs: minUntilMs,
      resetSchedule,
      balanceLabel: null,
    };
  }

  const reported = snapshot.balances[provider];
  const daily = provider === 'openrouter' ? currentDailyCounter(reported, nowMs) : null;
  const balance = reported?.catalogOnly || (reported?.freeModelDailyRequests && !daily)
    ? undefined : reported;
  // A monthly character, minute or credit allowance cannot bound an HTTP request counter.
  const effectiveDailyLimit = daily?.limit ?? (baseUnit === 'req' ? baseLimit : null);

  // 2. Live upstream rate-limit header snapshot (freshest non-expired observation)
  let freshestHeader: ProviderRateLimitSnapshot | null = null;
  for (const snap of snapshot.upstreamRateLimits) {
    if (snap.provider !== provider) continue;
    if (snap.remainingRequests === null || !Number.isFinite(snap.remainingRequests)) continue;
    if (nowMs - snap.observedAtMs > RATE_LIMIT_SNAPSHOT_MAX_AGE_MS) continue;
    if (snap.resetAtMs !== null && snap.resetAtMs <= nowMs) continue;
    if (!freshestHeader || snap.observedAtMs >= freshestHeader.observedAtMs) {
      freshestHeader = snap;
    }
  }

  if (freshestHeader && freshestHeader.remainingRequests !== null) {
    const remaining = Math.max(0, Math.floor(freshestHeader.remainingRequests));
    const limit =
      freshestHeader.limitRequests !== null &&
      Number.isFinite(freshestHeader.limitRequests) &&
      freshestHeader.limitRequests > 0
        ? Math.max(Math.floor(freshestHeader.limitRequests), remaining)
        : effectiveDailyLimit === null ? null : Math.max(effectiveDailyLimit, remaining);

    if (remaining === 0) {
      // Multi-key provider with healthy keys remaining: upstreamRateLimits is provider-scoped,
      // so 1 key hitting remainingRequests === 0 does not exhaust healthy sibling keys.
      if (!(keyCount >= 2 && healthyKeyCount > 0)) {
        const withinTwoMinutes =
          freshestHeader.resetAtMs !== null &&
          freshestHeader.resetAtMs > nowMs &&
          freshestHeader.resetAtMs - nowMs <= 120_000;
        const cdSec = withinTwoMinutes
          ? Math.max(1, Math.ceil((freshestHeader.resetAtMs! - nowMs) / 1000))
          : null;
        return {
          provider,
          accessMethod,
          state: withinTwoMinutes ? 'cooldown' : 'exhausted',
          isOffline,
          keyCount,
          healthyKeyCount,
          remaining: 0,
          limit,
          usedToday,
          unit: 'req',
          isEstimate: false,
          source: 'live-header',
          cooldownSeconds: cdSec,
          resetAtMs: freshestHeader.resetAtMs,
          resetSchedule,
          balanceLabel: balance?.ok ? balance.label || null : null,
        };
      }
    } else {
      return {
        provider,
        accessMethod,
        state: computeLowOrReadyState(remaining, limit, 'req'),
        isOffline,
        keyCount,
        healthyKeyCount,
        remaining,
        limit,
        usedToday,
        unit: 'req',
        isEstimate: false,
        source: 'live-header',
        cooldownSeconds: null,
        resetAtMs: freshestHeader.resetAtMs,
        resetSchedule,
        balanceLabel: balance?.ok ? balance.label || null : null,
      };
    }
  }

  // 3. Live provider balance summary (/api/credentials/balances)
  if (balance?.ok) {
    if (daily) {
      const { limit, remaining, used } = daily;
      return {
        provider,
        accessMethod,
        state: computeLowOrReadyState(remaining, limit, 'req'),
        isOffline,
        keyCount,
        healthyKeyCount,
        remaining,
        limit,
        usedToday: used,
        unit: 'req',
        isEstimate: false,
        source: 'live-balance',
        cooldownSeconds: null,
        resetAtMs: null,
        resetSchedule,
        balanceLabel: balance.label || null,
      };
    }

    if (
      balance.limitRemaining !== null &&
      Number.isFinite(balance.limitRemaining) &&
      DIRECT_BALANCE_PROVIDERS.has(provider)
    ) {
      const remaining = Math.max(0, Math.floor(balance.limitRemaining));
      let unit: QuotaUnit = 'req';
      let limit = Math.max(remaining, baseLimit ?? 0);

      if (provider === 'elevenlabs') {
        unit = 'chars';
        const usedChars = Math.max(0, Math.floor(balance.usageDaily ?? 0));
        limit = Math.max(remaining + usedChars, 10_000 * keyCount);
      } else if (provider === 'cartesia') {
        unit = 'credits';
        limit = Math.max(remaining, 20_000 * keyCount);
      }

      return {
        provider,
        accessMethod,
        state: computeLowOrReadyState(remaining, limit, unit),
        isOffline,
        keyCount,
        healthyKeyCount,
        remaining,
        limit,
        usedToday,
        unit,
        isEstimate: false,
        source: 'live-balance',
        cooldownSeconds: null,
        resetAtMs: null,
        resetSchedule,
        balanceLabel: balance.label || null,
      };
    }
  }

  // 4. Default-on Zero-Signup Remote Cloud (`aihorde`, `blockrun`, `kilo-gateway`) when signed out or untouched today
  if (accessMethod === 'zero-signup-cloud' && (!snapshot.signedIn || usedToday === 0)) {
    return {
      provider,
      accessMethod,
      state: 'ready',
      isOffline,
      keyCount,
      healthyKeyCount,
      remaining: null,
      limit: baseLimit,
      usedToday: 0,
      unit: baseUnit,
      isEstimate: true,
      source: 'free-cloud',
      cooldownSeconds: null,
      resetAtMs: null,
      resetSchedule,
      balanceLabel: balance?.ok ? balance.label || null : null,
    };
  }

  // 5. Daily request counts cannot measure remaining monthly units or fair-use capacity.
  if (baseUnit !== 'req' || baseLimit === null) {
    const allowanceLabel =
      (balance?.ok && balance.label ? balance.label : null) ??
      (baseLimit === null ? null : formatMediaMonthlyAllowanceLabel(baseLimit, baseUnit));
    return {
      provider,
      accessMethod,
      state: 'ready',
      isOffline,
      keyCount,
      healthyKeyCount,
      remaining: null,
      limit: null,
      usedToday,
      unit: baseUnit,
      isEstimate: true,
      source: 'tracked-daily',
      cooldownSeconds: null,
      resetAtMs: null,
      resetSchedule,
      balanceLabel: allowanceLabel,
    };
  }

  // 6. Tracked daily usage vs recurring free-tier cap
  const remaining = Math.max(0, baseLimit - usedToday);
  return {
    provider,
    accessMethod,
    state: computeLowOrReadyState(remaining, baseLimit, baseUnit),
    isOffline,
    keyCount,
    healthyKeyCount,
    remaining,
    limit: baseLimit,
    usedToday,
    unit: baseUnit,
    isEstimate: true,
    source: 'tracked-daily',
    cooldownSeconds: null,
    resetAtMs: null,
    resetSchedule,
    balanceLabel: balance?.ok ? balance.label || null : null,
  };
}

export interface GenericModelRouteLike {
  readonly provider: UpstreamProviderId;
  readonly upstreamModelId: string;
  readonly privacyPolicy: PrivacyPolicy;
  readonly priority: number;
  readonly liveAvailable?: boolean;
  readonly healthState?: 'healthy' | 'degraded' | 'pruned';
}

export function isQuotaRouteLive(
  route: GenericModelRouteLike,
  offlineSet: ReadonlySet<string>,
): boolean {
  return (
    !offlineSet.has(route.provider) &&
    route.liveAvailable !== false &&
    route.healthState !== 'pruned'
  );
}

/**
 * Overlays per-route `liveAvailable: false` / `healthState: 'pruned'` onto a model copy
 * without mutating the shared static catalog or losing model fields.
 */
export function withModelRouteHealth<T extends QuotaRoutableModel>(entry: {
  readonly model: T;
  readonly offlineRouteKeys?: readonly string[];
}): T {
  const offlineRouteKeys = entry.offlineRouteKeys;
  if (!offlineRouteKeys || offlineRouteKeys.length === 0) {
    return entry.model;
  }
  const offlineKeySet = new Set(offlineRouteKeys);
  const routes = entry.model.routes.map((route) => {
    const key = `${route.provider}:${route.upstreamModelId}`;
    if (!offlineKeySet.has(key)) return route;
    return {
      ...route,
      liveAvailable: false,
      healthState: 'pruned' as const,
    };
  });
  return { ...entry.model, routes } as T;
}

export interface QuotaRoutableModel {
  readonly id: string;
  readonly resetSchedule: QuotaResetSchedule;
  readonly routes: readonly GenericModelRouteLike[];
}

export interface UsableModelEvalOptions {
  readonly zdrOnly?: boolean;
  readonly zdrStrict?: boolean;
  readonly nowMs?: number;
}

function aggregateRoutesForModel(
  modelId: string,
  fallbackResetSchedule: QuotaResetSchedule,
  rawRoutes: readonly GenericModelRouteLike[],
  snapshot: AccountQuotaSnapshot,
  options?: { readonly zdrOnly?: boolean; readonly nowMs?: number },
): ModelQuotaStatus {
  const nowMs = options?.nowMs ?? Date.now();
  const zdrOnly = Boolean(options?.zdrOnly);
  const offlineSet = new Set<string>(snapshot.offlineProviders);

  const nonOfflineRoutes = [...rawRoutes]
    .filter((r) => isQuotaRouteLive(r, offlineSet))
    .sort((a, b) => a.priority - b.priority);
  const allOffline = rawRoutes.length > 0 && nonOfflineRoutes.length === 0;

  const zdrFiltered = zdrOnly
    ? nonOfflineRoutes.filter((r) => r.privacyPolicy === 'zdr')
    : nonOfflineRoutes;

  // Deduplicate by provider preserving highest-priority route
  const seenProviders = new Set<UpstreamProviderId>();
  const eligibleRoutes: GenericModelRouteLike[] = [];
  for (const r of zdrFiltered) {
    if (seenProviders.has(r.provider)) continue;
    seenProviders.add(r.provider);
    eligibleRoutes.push(r);
  }

  const zdrBlocked = zdrOnly && eligibleRoutes.length === 0 && nonOfflineRoutes.length > 0;

  const routeDetails: RouteQuotaDetail[] = eligibleRoutes.map((route) => {
    const provStatus = computeProviderQuotaStatus(route.provider, snapshot, nowMs);
    return {
      ...provStatus,
      upstreamModelId: route.upstreamModelId,
      privacyPolicy: route.privacyPolicy,
      priority: route.priority,
    };
  });

  const activeRoutes = routeDetails.filter((r) => r.accessMethod !== 'unconnected');
  const readyOrLow = activeRoutes.filter((r) => r.state === 'ready' || r.state === 'low');
  const cooldownRoutes = activeRoutes.filter((r) => r.state === 'cooldown');
  const exhaustedRoutes = activeRoutes.filter((r) => r.state === 'exhausted');
  const totalUsedToday = activeRoutes.reduce((acc, r) => acc + r.usedToday, 0);

  if (readyOrLow.length > 0) {
    const state: QuotaState = readyOrLow.some((r) => r.state === 'ready') ? 'ready' : 'low';
    const freeCloudProviders = readyOrLow
      .filter((r) => r.source === 'free-cloud')
      .map((r) => r.provider);
    const numericReady = readyOrLow.filter((r) => r.remaining !== null);

    if (numericReady.length === 0) {
      // Pure Free Cloud routes or monthly non-req media allowance routes
      const primary = readyOrLow[0]!;
      const isFreeCloudOnly =
        freeCloudProviders.length > 0 && readyOrLow.every((r) => r.source === 'free-cloud');
      return {
        modelId,
        state: 'ready',
        remaining: null,
        limit: null,
        usedToday: totalUsedToday,
        unit: primary.unit,
        isEstimate: true,
        isFreeCloudOnly,
        freeCloudProviders,
        shortestCooldownSeconds: null,
        resetSchedule: primary.resetSchedule,
        missingProviders: [],
        zdrBlocked: false,
        allOffline: false,
        allowanceLabel: isFreeCloudOnly ? null : primary.balanceLabel,
        activeRouteCount: activeRoutes.length,
        totalEligibleRoutes: routeDetails.length,
        routes: routeDetails,
      };
    }

    const primaryUnit = numericReady[0]!.unit;
    const sameUnitRoutes = numericReady.filter((r) => r.unit === primaryUnit);
    const totalRemaining = sameUnitRoutes.reduce((sum, r) => sum + (r.remaining ?? 0), 0);
    const allHaveLimit = sameUnitRoutes.every((r) => r.limit !== null);
    const totalLimit = allHaveLimit
      ? sameUnitRoutes.reduce((sum, r) => sum + (r.limit ?? 0), 0)
      : numericReady[0]!.limit;
    const anyEstimate = sameUnitRoutes.some((r) => r.isEstimate);

    return {
      modelId,
      state,
      remaining: totalRemaining,
      limit: totalLimit,
      usedToday: totalUsedToday,
      unit: primaryUnit,
      isEstimate: anyEstimate,
      isFreeCloudOnly: false,
      freeCloudProviders,
      shortestCooldownSeconds: null,
      resetSchedule: sameUnitRoutes[0]!.resetSchedule,
      missingProviders: [],
      zdrBlocked: false,
      allOffline: false,
      allowanceLabel: null,
      activeRouteCount: activeRoutes.length,
      totalEligibleRoutes: routeDetails.length,
      routes: routeDetails,
    };
  }

  if (cooldownRoutes.length > 0) {
    const shortest = Math.min(...cooldownRoutes.map((r) => r.cooldownSeconds ?? 1));
    return {
      modelId,
      state: 'cooldown',
      remaining: null,
      limit: cooldownRoutes[0]!.limit,
      usedToday: totalUsedToday,
      unit: cooldownRoutes[0]!.unit,
      isEstimate: false,
      isFreeCloudOnly: false,
      freeCloudProviders: [],
      shortestCooldownSeconds: Math.max(1, shortest),
      resetSchedule: cooldownRoutes[0]!.resetSchedule,
      missingProviders: [],
      zdrBlocked: false,
      allOffline: false,
      allowanceLabel: null,
      activeRouteCount: activeRoutes.length,
      totalEligibleRoutes: routeDetails.length,
      routes: routeDetails,
    };
  }

  if (exhaustedRoutes.length > 0) {
    const primaryUnit = exhaustedRoutes[0]!.unit;
    const sameUnit = exhaustedRoutes.filter((r) => r.unit === primaryUnit);
    const totalLimit = sameUnit.every((r) => r.limit !== null)
      ? sameUnit.reduce((sum, r) => sum + (r.limit ?? 0), 0)
      : exhaustedRoutes[0]!.limit;

    return {
      modelId,
      state: 'exhausted',
      remaining: 0,
      limit: totalLimit,
      usedToday: totalUsedToday,
      unit: primaryUnit,
      isEstimate: exhaustedRoutes.every((r) => r.isEstimate),
      isFreeCloudOnly: false,
      freeCloudProviders: [],
      shortestCooldownSeconds: null,
      resetSchedule: exhaustedRoutes[0]!.resetSchedule,
      missingProviders: [],
      zdrBlocked: false,
      allOffline: false,
      allowanceLabel: null,
      activeRouteCount: activeRoutes.length,
      totalEligibleRoutes: routeDetails.length,
      routes: routeDetails,
    };
  }

  const missingProviders = eligibleRoutes.map((r) => r.provider);
  return {
    modelId,
    state: 'needs-setup',
    remaining: null,
    limit: null,
    usedToday: 0,
    unit: 'req',
    isEstimate: true,
    isFreeCloudOnly: false,
    freeCloudProviders: [],
    shortestCooldownSeconds: null,
    resetSchedule: eligibleRoutes[0]
      ? PROVIDER_METADATA[eligibleRoutes[0].provider]?.resetSchedule ?? fallbackResetSchedule
      : fallbackResetSchedule,
    missingProviders,
    zdrBlocked,
    allOffline,
    allowanceLabel: null,
    activeRouteCount: 0,
    totalEligibleRoutes: routeDetails.length,
    routes: routeDetails,
  };
}

export function computeModelQuotaStatus(
  model: Pick<WiresealModel, 'id' | 'resetSchedule' | 'routes'>,
  snapshot: AccountQuotaSnapshot,
  options?: UsableModelEvalOptions,
): ModelQuotaStatus {
  const zdrOnly = Boolean(options?.zdrOnly ?? options?.zdrStrict);
  return aggregateRoutesForModel(
    model.id,
    model.resetSchedule,
    model.routes,
    snapshot,
    { zdrOnly, nowMs: options?.nowMs },
  );
}

export function computeMediaModelQuotaStatus(
  media: Pick<WiresealMediaModel, 'id' | 'resetSchedule' | 'routes'>,
  snapshot: AccountQuotaSnapshot,
  options?: UsableModelEvalOptions,
): ModelQuotaStatus {
  const zdrOnly = Boolean(options?.zdrOnly ?? options?.zdrStrict);
  return aggregateRoutesForModel(
    media.id,
    media.resetSchedule,
    media.routes,
    snapshot,
    { zdrOnly, nowMs: options?.nowMs },
  );
}

/**
 * Returns true when a computed model or virtual-router quota status represents a model
 * the user actually has provider access to (via enabled Free Cloud pools or connected
 * OAuth/BYOK credentials, including active cooldowns or daily-exhausted connected pools),
 * and false when setup is required, ZDR blocks all connected routes, or all routes are offline.
 */
export function isQuotaStatusUsable(status: {
  readonly state: QuotaState | 'no-zdr-route' | 'offline';
  readonly zdrBlocked?: boolean;
  readonly allOffline?: boolean;
}): boolean {
  if (status.allOffline || status.zdrBlocked) return false;
  return (
    status.state === 'ready' ||
    status.state === 'low' ||
    status.state === 'cooldown' ||
    status.state === 'exhausted'
  );
}

/**
 * Pure predicate checking whether an LLM or Multimodal/Decision model is usable for the
 * current account quota snapshot (respecting Free Cloud opt-outs, connected OAuth/BYOK,
 * offline providers, and strict `:zdr` routing).
 */
export function isModelUsableForAccount(
  model: QuotaRoutableModel,
  snapshot: AccountQuotaSnapshot,
  options?: UsableModelEvalOptions,
): boolean {
  const zdrOnly = Boolean(options?.zdrOnly ?? options?.zdrStrict);
  const status = aggregateRoutesForModel(
    model.id,
    model.resetSchedule,
    model.routes,
    snapshot,
    { zdrOnly, nowMs: options?.nowMs },
  );
  return isQuotaStatusUsable(status);
}

/**
 * Filters a list of LLM or Multimodal/Decision models down to those usable for the
 * current account quota snapshot.
 * @internal Batch adapter for quota fixtures.
 */
export function filterUsableModels<T extends QuotaRoutableModel>(
  models: readonly T[],
  snapshot: AccountQuotaSnapshot,
  options?: UsableModelEvalOptions,
): T[] {
  return models.filter((model) => isModelUsableForAccount(model, snapshot, options));
}

/** @internal Boolean adapter for router quota fixtures. */
export function isVirtualRouterUsableForAccount(
  routerId: string,
  liveModels: readonly WiresealModel[],
  snapshot: AccountQuotaSnapshot,
  options?: UsableModelEvalOptions,
): boolean {
  if (liveModels.length === 0) return false;
  const zdrOnly = Boolean(options?.zdrOnly ?? options?.zdrStrict);
  const status = computeVirtualRouterQuotaStatus(routerId, liveModels, snapshot, {
    zdrOnly,
    nowMs: options?.nowMs,
  });
  return isQuotaStatusUsable(status);
}

function selectCandidateModelsForRouter(
  routerId: string,
  liveModels: readonly WiresealModel[],
): readonly WiresealModel[] {
  const base = routerId.trim().split(':')[0]?.trim() ?? routerId;
  if (base === 'wireseal/auto-code' || base === 'wireseal/coding') {
    const filtered = liveModels.filter((m) => m.category === 'coding');
    if (filtered.length > 0) return filtered;
  } else if (base === 'wireseal/reasoning') {
    const filtered = liveModels.filter((m) => m.category === 'reasoning');
    if (filtered.length > 0) return filtered;
  } else if (base === 'wireseal/vision') {
    const filtered = liveModels.filter((m) => m.category === 'vision' || m.supportsVision);
    if (filtered.length > 0) return filtered;
  } else if (base === 'wireseal/flagship') {
    const filtered = liveModels.filter((m) => m.isFlagship);
    if (filtered.length > 0) return filtered;
  } else if (base === 'wireseal/subagent' || base === 'wireseal/fast') {
    const filtered = liveModels.filter((m) => m.isSubagent || m.category === 'fast');
    if (filtered.length > 0) return filtered;
  }

  const alias = SEMANTIC_ALIASES.find((a) => a.id === base);
  if (alias && base !== 'wireseal/never-stop') {
    const aliasIds = new Set<string>([alias.targetModelId, ...alias.fallbackModelIds]);
    const matched = liveModels.filter((m) => aliasIds.has(m.id));
    if (matched.length > 0) return matched;
  }

  return liveModels;
}

export function computeVirtualRouterQuotaStatus(
  routerId: string,
  liveModels: readonly WiresealModel[],
  snapshot: AccountQuotaSnapshot,
  options?: UsableModelEvalOptions,
): VirtualRouterQuotaStatus {
  const nowMs = options?.nowMs ?? Date.now();
  const zdrOnly = Boolean(options?.zdrOnly ?? options?.zdrStrict);
  const candidates = selectCandidateModelsForRouter(routerId, liveModels);
  const statuses = candidates.map((m) =>
    computeModelQuotaStatus(m, snapshot, { zdrOnly, nowMs }),
  );

  const readyOrLow = statuses.filter((s) => s.state === 'ready' || s.state === 'low');
  const lowOnly = statuses.filter((s) => s.state === 'low');
  const cooldownOnly = statuses.filter((s) => s.state === 'cooldown');
  const exhaustedOnly = statuses.filter((s) => s.state === 'exhausted');

  // Collect unique eligible providers across candidate models (respecting offline & ZDR),
  // ranked by model coverage so top actionable Get Key options surface first.
  const offlineSet = new Set<string>(snapshot.offlineProviders);
  const providerCoverage = new Map<UpstreamProviderId, number>();
  let hasAnyRawRoute = false;
  let hasAnyNonOfflineRoute = false;

  for (const m of candidates) {
    const seenInModel = new Set<UpstreamProviderId>();
    for (const r of m.routes as readonly GenericModelRouteLike[]) {
      hasAnyRawRoute = true;
      if (!isQuotaRouteLive(r, offlineSet)) continue;
      hasAnyNonOfflineRoute = true;
      if (zdrOnly && r.privacyPolicy !== 'zdr') continue;
      if (!seenInModel.has(r.provider)) {
        seenInModel.add(r.provider);
        providerCoverage.set(r.provider, (providerCoverage.get(r.provider) ?? 0) + 1);
      }
    }
  }

  const rankedCandidateProviders = Array.from(providerCoverage.entries())
    .sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      const aOauth = PROVIDER_METADATA[a[0]]?.oauthSupported ? 1 : 0;
      const bOauth = PROVIDER_METADATA[b[0]]?.oauthSupported ? 1 : 0;
      return bOauth - aOauth;
    })
    .map(([pid]) => pid);

  const poolStatuses: ProviderQuotaStatus[] = [];
  const unconnectedStatuses: ProviderQuotaStatus[] = [];
  for (const pid of rankedCandidateProviders) {
    const st = computeProviderQuotaStatus(pid, snapshot, nowMs);
    if (st.accessMethod !== 'unconnected') {
      poolStatuses.push(st);
    } else {
      unconnectedStatuses.push(st);
    }
  }

  const readyPools = poolStatuses.filter((p) => p.state === 'ready' || p.state === 'low');
  const oauthPoolCount = readyPools.filter((p) => p.accessMethod === 'oauth').length;
  const byokPoolCount = readyPools.filter((p) => p.accessMethod === 'byok').length;
  const cloudPoolCount = readyPools.filter((p) => p.accessMethod === 'zero-signup-cloud').length;

  let state: QuotaState = 'needs-setup';
  let shortestCooldownSeconds: number | null = null;
  if (readyOrLow.length > 0) {
    state = readyOrLow.some((s) => s.state === 'ready') ? 'ready' : 'low';
  } else if (cooldownOnly.length > 0) {
    state = 'cooldown';
    shortestCooldownSeconds = Math.min(
      ...cooldownOnly.map((s) => s.shortestCooldownSeconds ?? 1),
    );
  } else if (exhaustedOnly.length > 0) {
    state = 'exhausted';
  }

  const missingProviders = unconnectedStatuses.map((p) => p.provider).slice(0, 6);
  const allOffline = hasAnyRawRoute && !hasAnyNonOfflineRoute;
  const zdrBlocked =
    zdrOnly &&
    rankedCandidateProviders.length === 0 &&
    hasAnyNonOfflineRoute;

  const routes: readonly ProviderQuotaStatus[] =
    poolStatuses.length === 0
      ? unconnectedStatuses.slice(0, 6)
      : readyPools.length === 0
        ? [...poolStatuses, ...unconnectedStatuses.slice(0, 4)]
        : poolStatuses;

  return {
    routerId,
    state,
    readyModelCount: readyOrLow.length,
    lowModelCount: lowOnly.length,
    cooldownModelCount: cooldownOnly.length,
    exhaustedModelCount: exhaustedOnly.length,
    totalCandidateModels: candidates.length,
    oauthPoolCount,
    byokPoolCount,
    cloudPoolCount,
    shortestCooldownSeconds,
    missingProviders,
    zdrBlocked,
    allOffline,
    activePools: poolStatuses,
    routes,
  };
}

export function formatCompactCount(value: number): string {
  if (value >= 1_000_000) {
    const m = value / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (value >= 10_000) {
    const k = value / 1_000;
    return `${Number.isInteger(k) ? k : k.toFixed(1).replace(/\.0$/, '')}K`;
  }
  return String(value);
}

export interface QuotaCopyLabels {
  readonly freeCloud: string;
  readonly quotaReady: string;
  readonly quotaExhausted: string;
  readonly quotaNeedsSetup: string;
  readonly quotaNoZdr: string;
  readonly quotaChecking?: string;
  readonly quotaOffline?: string;
}

/**
 * Formats an ultra-compact hairline quota label for pills and catalog rows.
 * - `compact: true` -> picker/table rows (`47/50`, `Free Cloud`, `429 · 18s`, `0 left`, `Needs Groq`)
 * - `compact: false` -> `/chat` header pill (`47/50 req`, `Free Cloud`, `429 · 18s`, `0/50 · 00:00 UTC`, `Needs Groq`)
 * @internal Reference formatter for compact quota fixtures.
 */
export function formatModelQuotaBadge(
  status: ModelQuotaStatus,
  labels: QuotaCopyLabels,
  options?: { readonly compact?: boolean },
): string {
  const compact = Boolean(options?.compact);

  if (status.state === 'ready' || status.state === 'low') {
    if (status.isFreeCloudOnly) {
      return labels.freeCloud;
    }
    if (status.remaining === null) {
      const routeAllowance =
        status.allowanceLabel ??
        status.routes.find((r) => (r.state === 'ready' || r.state === 'low') && r.balanceLabel)
          ?.balanceLabel;
      return (
        routeAllowance ??
        (status.freeCloudProviders.length > 0 ? labels.freeCloud : labels.quotaReady)
      );
    }
    if (status.unit === 'req') {
      if (status.limit !== null) {
        return compact
          ? `${status.remaining}/${status.limit}`
          : `${status.remaining}/${status.limit} req`;
      }
      return `${status.remaining} req`;
    }
    const remStr = formatCompactCount(status.remaining);
    if (!compact && status.limit !== null) {
      return `${remStr}/${formatCompactCount(status.limit)} ${status.unit}`;
    }
    return `${remStr} ${status.unit}`;
  }

  if (status.state === 'cooldown') {
    return `429 · ${Math.max(1, status.shortestCooldownSeconds ?? 1)}s`;
  }

  if (status.state === 'exhausted') {
    if (!compact && status.limit !== null && status.unit === 'req') {
      return `0/${status.limit} · ${status.resetSchedule}`;
    }
    return labels.quotaExhausted;
  }

  if (status.zdrBlocked) {
    return labels.quotaNoZdr;
  }

  if (status.allOffline) {
    return labels.quotaOffline ?? 'Offline';
  }

  const firstProvider = status.missingProviders[0];
  if (firstProvider) {
    return labels.quotaNeedsSetup.replace('{provider}', formatProviderShort(firstProvider));
  }
  return labels.quotaChecking ?? 'Checking...';
}

/** @internal Reference formatter for virtual router quota fixtures. */
export function formatVirtualRouterQuotaBadge(
  status: VirtualRouterQuotaStatus,
  labels: QuotaCopyLabels,
): string {
  if (status.totalCandidateModels === 0) {
    return labels.quotaChecking ?? 'Checking...';
  }
  if (status.state === 'ready' || status.state === 'low') {
    return `${status.readyModelCount} ${labels.quotaReady}`;
  }
  if (status.state === 'cooldown') {
    return `429 · ${Math.max(1, status.shortestCooldownSeconds ?? 1)}s`;
  }
  if (status.state === 'exhausted') {
    return labels.quotaExhausted;
  }
  if (status.zdrBlocked) {
    return labels.quotaNoZdr;
  }
  if (status.allOffline) {
    return labels.quotaOffline ?? 'Offline';
  }
  const firstProvider = status.missingProviders[0];
  if (firstProvider) {
    return labels.quotaNeedsSetup.replace('{provider}', formatProviderShort(firstProvider));
  }
  return labels.quotaChecking ?? 'Checking...';
}
