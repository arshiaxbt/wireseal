// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared/models';
import {
  MEDIA_MODELS,
  type WiresealMediaModel,
} from '@wireseal/shared/media-models';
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
}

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

export interface ProviderLiveStatus {
  readonly providerId: UpstreamProviderId;
  readonly isProviderOffline: boolean;
  readonly hasAnyLiveRoute: boolean;
  readonly liveLlms: readonly WiresealModel[];
  readonly liveMedia: readonly WiresealMediaModel[];
  readonly offlineLlms: readonly WiresealModel[];
  readonly offlineMedia: readonly WiresealMediaModel[];
  readonly offerAvailability: OfferAvailabilitySchemaUrl;
}

export interface LiveCatalogCounts {
  readonly liveLlms: number;
  readonly totalLlms: number;
  readonly liveMedia: number;
  readonly totalMedia: number;
  readonly liveTotal: number;
  readonly totalCatalog: number;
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

  const healthState = options?.modelHealth?.routes?.[routeKey]?.state;
  if (healthState === 'pruned' || options?.prunedRouteKeys?.has(routeKey)) {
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

export function evaluateLlmModelAvailability(
  model: WiresealModel,
  options?: {
    readonly entry?: EnrichedModelEntry | null;
    readonly offlineProviders?: Iterable<UpstreamProviderId> | ReadonlySet<UpstreamProviderId> | null;
    readonly modelHealth?: ModelHealthEntry | null;
    readonly prunedRouteKeys?: ReadonlySet<string> | null;
  },
): LiveModelAvailability {
  const entry = options?.entry ?? null;
  const modelHealth = options?.modelHealth ?? null;
  const sortedRoutes = [...model.routes].sort((a, b) => a.priority - b.priority);
  const evaluated = sortedRoutes.map((route) =>
    evaluateRouteHealth(route, {
      offlineProviders: options?.offlineProviders,
      modelHealth,
      prunedRouteKeys: options?.prunedRouteKeys,
    }),
  );

  const liveRoutes = evaluated.filter((r) => r.live);
  const deadRoutes = evaluated.filter((r) => !r.live);

  const entryExplicitlyOffline =
    entry !== null &&
    (entry.liveAvailable === false ||
      entry.healthState === 'pruned' ||
      entry.healthyRoutes === 0);
  const healthExplicitlyOffline =
    modelHealth !== null &&
    (modelHealth.state === 'pruned' || modelHealth.healthyRoutes === 0);

  const liveAvailable =
    !entryExplicitlyOffline && !healthExplicitlyOffline && liveRoutes.length > 0;

  const healthyRoutes = liveAvailable
    ? entry?.healthyRoutes !== undefined
      ? Math.min(entry.healthyRoutes, liveRoutes.length)
      : modelHealth !== null
        ? Math.min(modelHealth.healthyRoutes, liveRoutes.length)
        : liveRoutes.length
    : 0;

  const liveProviders = Array.from(new Set(liveRoutes.map((r) => r.provider)));
  const offlineProvidersList = Array.from(new Set(deadRoutes.map((r) => r.provider)));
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
  media: WiresealMediaModel,
  options?: {
    readonly offlineProviders?: Iterable<UpstreamProviderId> | ReadonlySet<UpstreamProviderId> | null;
    readonly modelHealth?: ModelHealthEntry | null;
    readonly prunedRouteKeys?: ReadonlySet<string> | null;
  },
): LiveModelAvailability {
  const modelHealth = options?.modelHealth ?? null;
  const sortedRoutes = [...media.routes].sort((a, b) => a.priority - b.priority);
  const evaluated = sortedRoutes.map((route) =>
    evaluateRouteHealth(route, {
      offlineProviders: options?.offlineProviders,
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
  const offlineProvidersList = Array.from(new Set(deadRoutes.map((r) => r.provider)));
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

export function routeMatchesLiveFilters(
  route: EvaluableRoute,
  options: {
    readonly offlineProviders?: Iterable<UpstreamProviderId> | ReadonlySet<UpstreamProviderId> | null;
    readonly modelHealth?: ModelHealthEntry | null;
    readonly prunedRouteKeys?: ReadonlySet<string> | null;
    readonly noSignupOnly?: boolean;
    readonly zdrOnly?: boolean;
    readonly readyNowOnly?: boolean;
  },
): boolean {
  if (options.noSignupOnly && !ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(route.provider)) {
    return false;
  }
  if (options.zdrOnly && route.privacyPolicy !== 'zdr') {
    return false;
  }
  if (options.readyNowOnly !== false) {
    const routeEval = evaluateRouteHealth(route, {
      offlineProviders: options.offlineProviders,
      modelHealth: options.modelHealth,
      prunedRouteKeys: options.prunedRouteKeys,
    });
    if (!routeEval.live) return false;
  }
  return true;
}

export function evaluateProviderLiveStatus(
  providerId: UpstreamProviderId,
  options?: {
    readonly offlineProviders?: Iterable<UpstreamProviderId> | ReadonlySet<UpstreamProviderId> | null;
    readonly directoryModels?: readonly EnrichedModelEntry[] | null;
    readonly modelHealthById?: Readonly<Record<string, ModelHealthEntry>> | null;
    readonly prunedRouteKeys?: ReadonlySet<string> | null;
  },
): ProviderLiveStatus {
  const offlineSet = toOfflineProviderSet(options?.offlineProviders);
  const providerOffline = offlineSet.has(providerId);
  const entryById = new Map<string, EnrichedModelEntry>(
    (options?.directoryModels ?? []).map((entry) => [entry.model.id, entry]),
  );

  const sortByPriority = <T extends { readonly isFlagship?: boolean; readonly popularityRank: number }>(
    items: T[],
  ): T[] =>
    items.sort((a, b) => {
      const flagDiff = Number(Boolean(b.isFlagship)) - Number(Boolean(a.isFlagship));
      return flagDiff !== 0 ? flagDiff : a.popularityRank - b.popularityRank;
    });

  const liveLlms: WiresealModel[] = [];
  const offlineLlms: WiresealModel[] = [];
  for (const model of ALL_MODELS) {
    const providerRoutes = model.routes.filter((r) => r.provider === providerId);
    if (providerRoutes.length === 0) continue;

    const entry = entryById.get(model.id) ?? null;
    const modelHealth = options?.modelHealthById?.[model.id] ?? null;
    const entryBlocked =
      entry !== null &&
      (entry.liveAvailable === false || entry.healthState === 'pruned' || entry.healthyRoutes === 0);
    const healthBlocked =
      modelHealth !== null && (modelHealth.state === 'pruned' || modelHealth.healthyRoutes === 0);

    const hasLiveRouteOnProvider =
      !providerOffline &&
      !entryBlocked &&
      !healthBlocked &&
      providerRoutes.some(
        (route) =>
          evaluateRouteHealth(route, {
            offlineProviders: offlineSet,
            modelHealth,
            prunedRouteKeys: options?.prunedRouteKeys,
          }).live,
      );

    if (hasLiveRouteOnProvider) {
      liveLlms.push(model);
    } else {
      offlineLlms.push(model);
    }
  }

  const liveMedia: WiresealMediaModel[] = [];
  const offlineMedia: WiresealMediaModel[] = [];
  for (const media of MEDIA_MODELS) {
    const providerRoutes = media.routes.filter((r) => r.provider === providerId);
    if (providerRoutes.length === 0) continue;

    const modelHealth = options?.modelHealthById?.[media.id] ?? null;
    const healthBlocked =
      modelHealth !== null && (modelHealth.state === 'pruned' || modelHealth.healthyRoutes === 0);

    const hasLiveRouteOnProvider =
      !providerOffline &&
      !healthBlocked &&
      providerRoutes.some(
        (route) =>
          evaluateRouteHealth(route, {
            offlineProviders: offlineSet,
            modelHealth,
            prunedRouteKeys: options?.prunedRouteKeys,
          }).live,
      );

    if (hasLiveRouteOnProvider) {
      liveMedia.push(media);
    } else {
      offlineMedia.push(media);
    }
  }

  sortByPriority(liveLlms);
  sortByPriority(offlineLlms);
  sortByPriority(liveMedia);
  sortByPriority(offlineMedia);

  const hasAnyLiveRoute = !providerOffline && (liveLlms.length > 0 || liveMedia.length > 0);

  return {
    providerId,
    isProviderOffline: providerOffline,
    hasAnyLiveRoute,
    liveLlms,
    liveMedia,
    offlineLlms,
    offlineMedia,
    offerAvailability: getOfferAvailabilitySchemaUrl(hasAnyLiveRoute),
  };
}

export function countLiveCatalogModels(
  directoryModels: readonly EnrichedModelEntry[],
  offlineProviders?: Iterable<UpstreamProviderId> | ReadonlySet<UpstreamProviderId> | null,
): LiveCatalogCounts {
  const offlineSet = toOfflineProviderSet(offlineProviders);
  const entryById = new Map(directoryModels.map((entry) => [entry.model.id, entry]));

  let liveLlms = 0;
  for (const model of ALL_MODELS) {
    const entry = entryById.get(model.id) ?? null;
    const avail = evaluateLlmModelAvailability(model, {
      entry,
      offlineProviders: offlineSet,
    });
    if (avail.liveAvailable) {
      liveLlms += 1;
    }
  }

  let liveMedia = 0;
  for (const media of MEDIA_MODELS) {
    const avail = evaluateMediaModelAvailability(media, {
      offlineProviders: offlineSet,
    });
    if (avail.liveAvailable) {
      liveMedia += 1;
    }
  }

  const totalLlms = ALL_MODELS.length;
  const totalMedia = MEDIA_MODELS.length;

  return {
    liveLlms,
    totalLlms,
    liveMedia,
    totalMedia,
    liveTotal: liveLlms + liveMedia,
    totalCatalog: totalLlms + totalMedia,
  };
}
