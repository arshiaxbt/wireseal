// SPDX-License-Identifier: AGPL-3.0-only
// Keep per-model evaluation independent of the full provider and model catalogs.
import type { UpstreamProviderId } from '@wireseal/shared/models';
import type { ModelHealthEntry, VerificationState } from '@wireseal/shared';
import type { PrivacyPolicy } from '@wireseal/shared/headers';
import type { EnrichedModelEntry } from './wireseal-data';

export type OfferAvailabilitySchemaUrl =
  | 'https://schema.org/InStock'
  | 'https://schema.org/OutOfStock';

export interface EvaluableRoute {
  readonly provider: UpstreamProviderId;
  readonly upstreamModelId: string;
  readonly privacyPolicy: PrivacyPolicy;
  readonly priority: number;
  readonly liveAvailable?: boolean;
  readonly healthState?: string;
}

export type DirectoryRouteHealth = Partial<Pick<EnrichedModelEntry,
  'offlineRouteKeys' | 'liveAvailable' | 'verificationState' | 'healthState' | 'healthyRoutes' |
  'activeProvider' | 'prunedReason'>>;

export interface LiveRouteEvaluation {
  readonly provider: UpstreamProviderId;
  readonly upstreamModelId: string;
  readonly privacyPolicy: PrivacyPolicy;
  readonly priority: number;
  readonly live: boolean;
  readonly reason: 'ok' | 'provider-offline' | 'route-pruned';
}

export interface LiveModelAvailability {
  readonly modelId: string;
  readonly kind: 'llm' | 'media';
  readonly liveAvailable: boolean;
  readonly healthyRoutes: number;
  readonly totalRoutes: number;
  readonly activeProvider: UpstreamProviderId | null;
  readonly liveProviders: readonly UpstreamProviderId[];
  readonly offlineProviders: readonly UpstreamProviderId[];
  readonly hasLiveZdrRoute: boolean;
  readonly routes: readonly LiveRouteEvaluation[];
  readonly verificationState: VerificationState | 'offline';
  readonly prunedReason: string | null;
  readonly offerAvailability: OfferAvailabilitySchemaUrl;
}

export interface AvailabilityModel {
  readonly id: string;
  readonly routes: readonly EvaluableRoute[];
}

export function toOfflineProviderSet(
  offlineProviders?: Iterable<UpstreamProviderId> | ReadonlySet<UpstreamProviderId> | null,
): ReadonlySet<UpstreamProviderId> {
  if (!offlineProviders) return new Set<UpstreamProviderId>();
  if (offlineProviders instanceof Set) return offlineProviders;
  return new Set<UpstreamProviderId>(offlineProviders);
}

export function getOfferAvailabilitySchemaUrl(liveAvailable: boolean): OfferAvailabilitySchemaUrl {
  return liveAvailable ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock';
}

export function formatCheckedUtcTimestamp(input?: string | Date | number | null): string {
  const date =
    input instanceof Date
      ? input
      : typeof input === 'number'
        ? new Date(input)
        : typeof input === 'string' && input.trim().length > 0
          ? new Date(input)
          : new Date();
  const resolved = Number.isNaN(date.getTime()) ? new Date() : date;
  const hh = String(resolved.getUTCHours()).padStart(2, '0');
  const mm = String(resolved.getUTCMinutes()).padStart(2, '0');
  const ss = String(resolved.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss} UTC`;
}

export function isProviderOffline(
  providerId: UpstreamProviderId,
  offlineProviders?: Iterable<UpstreamProviderId> | ReadonlySet<UpstreamProviderId> | null,
): boolean {
  return toOfflineProviderSet(offlineProviders).has(providerId);
}

export function evaluateRouteHealth(
  route: EvaluableRoute,
  options?: {
    readonly entry?: DirectoryRouteHealth | null;
    readonly offlineProviders?: Iterable<UpstreamProviderId> | ReadonlySet<UpstreamProviderId> | null;
    readonly modelHealth?: ModelHealthEntry | null;
    readonly prunedRouteKeys?: ReadonlySet<string> | null;
  },
): LiveRouteEvaluation {
  const offlineSet = toOfflineProviderSet(options?.offlineProviders);
  const routeKey = `${route.provider}:${route.upstreamModelId}`;

  if (offlineSet.has(route.provider)) {
    return {
      provider: route.provider,
      upstreamModelId: route.upstreamModelId,
      privacyPolicy: route.privacyPolicy,
      priority: route.priority,
      live: false,
      reason: 'provider-offline',
    };
  }

  const { entry, modelHealth } = options ?? {};
  if (
    entry?.liveAvailable === false || entry?.verificationState === 'offline' ||
    entry?.healthState === 'pruned' || entry?.healthyRoutes === 0 ||
    modelHealth?.state === 'pruned' || modelHealth?.healthyRoutes === 0 ||
    route.liveAvailable === false || route.healthState === 'pruned' ||
    modelHealth?.routes?.[routeKey]?.state === 'pruned' ||
    entry?.offlineRouteKeys?.includes(routeKey) || options?.prunedRouteKeys?.has(routeKey)
  ) {
    return {
      provider: route.provider,
      upstreamModelId: route.upstreamModelId,
      privacyPolicy: route.privacyPolicy,
      priority: route.priority,
      live: false,
      reason: 'route-pruned',
    };
  }

  return {
    provider: route.provider,
    upstreamModelId: route.upstreamModelId,
    privacyPolicy: route.privacyPolicy,
    priority: route.priority,
    live: true,
    reason: 'ok',
  };
}

export function getLiveModelRoutes<T extends EvaluableRoute>(
  entry: DirectoryRouteHealth & { readonly model: { readonly routes: readonly T[] } },
  offlineProviders: ReadonlySet<UpstreamProviderId>,
  zdrOnly = false,
): T[] {
  return entry.model.routes.filter(
    (route) => (!zdrOnly || route.privacyPolicy === 'zdr') &&
      evaluateRouteHealth(route, { entry, offlineProviders }).live,
  );
}

/** A temporary outage must never upgrade a mixed catalog to an all-routes guarantee. */
export function summarizeRoutePrivacy(
  catalog: readonly EvaluableRoute[],
  live: readonly EvaluableRoute[],
): PrivacyPolicy | 'zdr-optional' | null {
  if (!live.length) return null;
  if (live.some(r => r.privacyPolicy === 'zdr')) {
    return catalog.every(r => r.privacyPolicy === 'zdr') ? 'zdr' : 'zdr-optional';
  }
  return live.some(r => r.privacyPolicy === 'upstream-trains')
    ? 'upstream-trains' : 'upstream-logs-no-train';
}

/** Only describe ZDR as unconditional when the full catalog guarantees it. */
export function zdrBadgeLabel(model: AvailabilityModel, hasLiveZdr = true): 'ZDR' | 'Use :zdr' | null {
  if (!hasLiveZdr) return null;
  const policy = summarizeRoutePrivacy(model.routes, model.routes);
  return policy === 'zdr' ? 'ZDR' : policy === 'zdr-optional' ? 'Use :zdr' : null;
}

/** Describe configured routes consistently in the public directory and its mirrors. */
export function formatModelPrivacyTag(model: AvailabilityModel, format: 'text' | 'machine' = 'text'): string {
  const policy = summarizeRoutePrivacy(model.routes, model.routes);
  if (policy === 'zdr') return format === 'machine' ? 'zdr' : 'ZDR (all routes)';
  if (policy === 'zdr-optional') return format === 'machine' ? 'zdr-capable(use :zdr)' : 'ZDR-capable (use :zdr)';
  if (!policy) return format === 'machine' ? 'unavailable' : 'Unavailable';
  return format === 'machine' ? policy : policy.toUpperCase();
}

export function evaluateLlmModelAvailability(
  model: AvailabilityModel,
  options?: {
    readonly entry?: DirectoryRouteHealth | null;
    readonly offlineProviders?: Iterable<UpstreamProviderId> | ReadonlySet<UpstreamProviderId> | null;
    readonly modelHealth?: ModelHealthEntry | null;
    readonly prunedRouteKeys?: ReadonlySet<string> | null;
  },
): LiveModelAvailability {
  const entry = options?.entry ?? null;
  const modelHealth = options?.modelHealth ?? null;
  const offlineProviders = toOfflineProviderSet(options?.offlineProviders);
  const sortedRoutes = [...model.routes].sort((a, b) => a.priority - b.priority);
  const evaluated = sortedRoutes.map((route) =>
    evaluateRouteHealth(route, {
      entry,
      offlineProviders,
      modelHealth,
      prunedRouteKeys: options?.prunedRouteKeys,
    }),
  );

  const liveRoutes = evaluated.filter((r) => r.live);
  const deadRoutes = evaluated.filter((r) => !r.live);

  const liveAvailable = liveRoutes.length > 0;

  const healthyRoutes = liveAvailable
    ? entry?.healthyRoutes !== undefined
      ? Math.min(entry.healthyRoutes, liveRoutes.length)
      : modelHealth !== null
        ? Math.min(modelHealth.healthyRoutes, liveRoutes.length)
        : liveRoutes.length
    : 0;

  const liveProviders = Array.from(new Set(liveRoutes.map((r) => r.provider)));
  const offlineProvidersList = Array.from(new Set(deadRoutes.map((r) => r.provider)))
    .filter((provider) => !liveProviders.includes(provider));
  const hasLiveZdrRoute = liveAvailable && liveRoutes.some((r) => r.privacyPolicy === 'zdr');

  const activeProvider: UpstreamProviderId | null = liveAvailable
    ? (entry?.activeProvider && liveProviders.includes(entry.activeProvider)
        ? entry.activeProvider
        : liveRoutes[0]?.provider ?? null)
    : (entry?.activeProvider ?? sortedRoutes[0]?.provider ?? null);

  const verificationState: VerificationState | 'offline' = !liveAvailable
    ? 'offline'
    : entry?.verificationState ?? 'catalog-live';

  const prunedReason: string | null = !liveAvailable
    ? (entry?.prunedReason ??
        modelHealth?.prunedReason ??
        'All upstream routes for this model are currently offline or pruned.')
    : null;

  return {
    modelId: model.id,
    kind: 'llm',
    liveAvailable,
    healthyRoutes,
    totalRoutes: evaluated.length,
    activeProvider,
    liveProviders,
    offlineProviders: offlineProvidersList,
    hasLiveZdrRoute,
    routes: evaluated,
    verificationState,
    prunedReason,
    offerAvailability: getOfferAvailabilitySchemaUrl(liveAvailable),
  };
}

export function evaluateMediaModelAvailability(
  media: AvailabilityModel,
  options?: {
    readonly offlineProviders?: Iterable<UpstreamProviderId> | ReadonlySet<UpstreamProviderId> | null;
    readonly modelHealth?: ModelHealthEntry | null;
    readonly prunedRouteKeys?: ReadonlySet<string> | null;
  },
): LiveModelAvailability {
  const modelHealth = options?.modelHealth ?? null;
  const offlineProviders = toOfflineProviderSet(options?.offlineProviders);
  const sortedRoutes = [...media.routes].sort((a, b) => a.priority - b.priority);
  const evaluated = sortedRoutes.map((route) =>
    evaluateRouteHealth(route, {
      offlineProviders,
      modelHealth,
      prunedRouteKeys: options?.prunedRouteKeys,
    }),
  );

  const liveRoutes = evaluated.filter((r) => r.live);
  const deadRoutes = evaluated.filter((r) => !r.live);

  const healthExplicitlyOffline =
    modelHealth !== null &&
    (modelHealth.state === 'pruned' || modelHealth.healthyRoutes === 0);

  const liveAvailable =
    !healthExplicitlyOffline && (evaluated.length === 0 || liveRoutes.length > 0);
  const healthyRoutes = liveAvailable ? liveRoutes.length : 0;

  const liveProviders = Array.from(new Set(liveRoutes.map((r) => r.provider)));
  const offlineProvidersList = Array.from(new Set(deadRoutes.map((r) => r.provider)))
    .filter((provider) => !liveProviders.includes(provider));
  const hasLiveZdrRoute = liveAvailable && liveRoutes.some((r) => r.privacyPolicy === 'zdr');

  return {
    modelId: media.id,
    kind: 'media',
    liveAvailable,
    healthyRoutes,
    totalRoutes: evaluated.length,
    activeProvider: liveRoutes[0]?.provider ?? sortedRoutes[0]?.provider ?? null,
    liveProviders,
    offlineProviders: offlineProvidersList,
    hasLiveZdrRoute,
    routes: evaluated,
    verificationState: liveAvailable ? 'catalog-live' : 'offline',
    prunedReason: liveAvailable
      ? null
      : (modelHealth?.prunedReason ??
          'All upstream routes for this model are currently offline or pruned.'),
    offerAvailability: getOfferAvailabilitySchemaUrl(liveAvailable),
  };
}
