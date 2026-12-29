// SPDX-License-Identifier: AGPL-3.0-only
import type { UpstreamProviderId } from '@wireseal/shared/models';
import { evaluateRouteHealth, type EvaluableRoute } from './model-availability';
import { computeProviderQuotaStatus, type AccountQuotaSnapshot } from './model-quota';

interface ChainStep {
  readonly model: {
    readonly id: string;
    readonly name: string;
    readonly routes: readonly EvaluableRoute[];
  };
  readonly offlineRouteKeys?: readonly string[];
}

export function liveChainRoutes(
  entry: ChainStep,
  offlineProviders: ReadonlySet<UpstreamProviderId>,
  zdrOnly: boolean,
) {
  const prunedRouteKeys = new Set(entry.offlineRouteKeys);
  return entry.model.routes.filter(
    (route) =>
      (!zdrOnly || route.privacyPolicy === 'zdr') &&
      evaluateRouteHealth(route, { offlineProviders, prunedRouteKeys }).live,
  );
}

// The router interleaves provider:keyLabel slots. A model or route alias never
// contributes another slot. The quota snapshot already accounts for key cooldowns.
export function foldChainPools(
  entries: readonly ChainStep[],
  offlineProviders: ReadonlySet<UpstreamProviderId>,
  zdrOnly: boolean,
  snapshot: AccountQuotaSnapshot,
  nowMs: number,
) {
  const groups = new Map<UpstreamProviderId, { models: Map<string, string>; zdr: boolean }>();
  for (const entry of entries) {
    for (const route of liveChainRoutes(entry, offlineProviders, zdrOnly)) {
      if (snapshot.offlineProviders.includes(route.provider)) continue;
      const group = groups.get(route.provider) ?? { models: new Map<string, string>(), zdr: false };
      group.models.set(entry.model.id, entry.model.name);
      group.zdr ||= route.privacyPolicy === 'zdr';
      groups.set(route.provider, group);
    }
  }

  const providers = Array.from(groups, ([id, group]) => {
    const status = computeProviderQuotaStatus(id, snapshot, nowMs);
    const pools = status.state === 'ready' || status.state === 'low' ? status.healthyKeyCount : 0;
    return { id, models: [...group.models.values()], pools, zdr: group.zdr, state: status.state };
  });
  const ready = providers.filter((provider) => provider.pools > 0);
  const modelCount = new Set(entries.map((entry) => entry.model.id)).size;
  return {
    modelCount,
    providers,
    poolCount: ready.reduce((sum, provider) => sum + provider.pools, 0),
    zdrPools: ready.reduce((sum, provider) => sum + (provider.zdr ? provider.pools : 0), 0),
    singleProvider:
      modelCount > 1 && (providers.length === 1 || ready.length === 1)
        ? (ready[0] ?? providers[0])?.id
        : undefined,
  };
}
