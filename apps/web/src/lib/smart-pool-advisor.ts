// SPDX-License-Identifier: AGPL-3.0-only
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import {
  ALL_MODELS,
  PROVIDER_LIST,
  type ProviderMetadata,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import {
  PROVIDER_RATE_WINDOW_DEFAULTS,
  type ProviderRateWindowDefault,
} from '@wireseal/shared/provider-quotas';
import { isQuotaRouteLive, withModelRouteHealth } from './model-quota';
import type { EnrichedModelEntry } from './wireseal-data';

// Media-only accounts have monthly allowances in other units, with no request ceiling.
const PROVIDER_QUOTAS: Readonly<Partial<Record<UpstreamProviderId, ProviderRateWindowDefault>>> =
  PROVIDER_RATE_WINDOW_DEFAULTS;

interface PoolAdvisorOptions {
  readonly models?: readonly Pick<
    EnrichedModelEntry,
    'model' | 'liveAvailable' | 'healthState' | 'offlineRouteKeys'
  >[];
  readonly offlineProviders?: readonly UpstreamProviderId[];
  readonly oauthProviders?: ReadonlySet<UpstreamProviderId>;
}

export interface PoolRecommendation {
  readonly provider: ProviderMetadata;
  readonly newModels: number;
  readonly dailyRequests: number;
}

export interface SmartPoolAdvice {
  readonly connectedProviders: number;
  readonly unlockedModels: number;
  readonly dailyRequests: number;
  readonly recommendations: readonly PoolRecommendation[];
}

/** Each gain is relative to the current pool, independent of the other suggestions. */
export function computeSmartPoolAdvice(
  connectedProviderIds: Iterable<UpstreamProviderId>,
  { models, offlineProviders, oauthProviders }: PoolAdvisorOptions = {},
): SmartPoolAdvice {
  const connected = new Set(connectedProviderIds);
  const offline = new Set(offlineProviders);
  const liveLlms = models
    ? models
        .filter((entry) => entry.liveAvailable !== false && entry.healthState !== 'pruned')
        .map(withModelRouteHealth)
    : ALL_MODELS;
  const unlocked = new Set<string>();
  const modelsByProvider = new Map<UpstreamProviderId, Set<string>>();

  for (const model of [...liveLlms, ...MEDIA_MODELS]) {
    for (const route of model.routes) {
      if (!isQuotaRouteLive(route, offline)) continue;
      const { provider } = route;
      const ids = modelsByProvider.get(provider) ?? new Set<string>();
      ids.add(model.id);
      modelsByProvider.set(provider, ids);
      if (connected.has(provider)) unlocked.add(model.id);
    }
  }

  let dailyRequests = 0;
  const candidates: PoolRecommendation[] = [];
  for (const provider of PROVIDER_LIST) {
    if (provider.suspendedReason) continue;
    const ids = modelsByProvider.get(provider.id);
    const rpd = PROVIDER_QUOTAS[provider.id]?.rpd;
    if (!ids || !rpd || !provider.hardStopGuaranteed) continue;
    if (connected.has(provider.id)) {
      dailyRequests += rpd;
      continue;
    }
    const newModels = [...ids].filter((id) => !unlocked.has(id)).length;
    candidates.push({ provider, newModels, dailyRequests: rpd });
  }

  // Normalize both gains against the best available lift so their units are comparable.
  const maxModels = Math.max(1, ...candidates.map((c) => c.newModels));
  const maxRequests = Math.max(1, ...candidates.map((c) => c.dailyRequests));
  function score({ provider, newModels, dailyRequests }: PoolRecommendation): number {
    const oauth = provider.oauthSupported && (oauthProviders?.has(provider.id) ?? true);
    return (
      0.5 * (newModels / maxModels) +
      0.4 * (dailyRequests / maxRequests) +
      (provider.privacyPolicy === 'zdr' ? 0.05 : 0) +
      (oauth ? 0.05 : 0)
    );
  }

  // Stable sort preserves catalog order for otherwise identical offers.
  candidates.sort(
    (a, b) =>
      score(b) - score(a) || b.newModels - a.newModels || b.dailyRequests - a.dailyRequests,
  );
  return {
    connectedProviders: connected.size,
    unlockedModels: unlocked.size,
    dailyRequests,
    recommendations: candidates.slice(0, 3),
  };
}
