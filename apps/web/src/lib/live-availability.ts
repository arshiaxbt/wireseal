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
import type { ModelHealthEntry } from '@wireseal/shared';
import type { EnrichedModelEntry } from './wireseal-data';
import {
  evaluateLlmModelAvailability,
  evaluateMediaModelAvailability,
  evaluateRouteHealth,
  getOfferAvailabilitySchemaUrl,
  toOfflineProviderSet,
  type EvaluableRoute,
  type OfferAvailabilitySchemaUrl,
} from './model-availability';

export * from './model-availability';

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
