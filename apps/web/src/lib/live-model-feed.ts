// SPDX-License-Identifier: AGPL-3.0-only
import type { EnrichedModelEntry, WiresealDirectoryPayload } from './wireseal-data';

export function feedModelId(entry: Partial<EnrichedModelEntry>): string | undefined {
  return entry.id ?? entry.modelId ?? entry.model?.id;
}

function isStringList(raw: unknown): raw is string[] {
  return Array.isArray(raw) && raw.every(s => typeof s === 'string');
}

type FeedModel = Partial<EnrichedModelEntry> &
  Pick<EnrichedModelEntry, 'liveAvailable' | 'verificationState'>;

function hasHealthData(entry: FeedModel): boolean {
  if (!entry || typeof entry !== 'object') return false;
  const id = feedModelId(entry);
  return (
    typeof id === 'string' && id.length > 0 &&
    typeof entry.liveAvailable === 'boolean' &&
    ['catalog-live', 'traffic-observed', 'challenge-verified', 'offline'].includes(entry.verificationState) &&
    (entry.healthState === undefined || ['healthy', 'degraded', 'pruned'].includes(entry.healthState)) &&
    (entry.healthyRoutes === undefined || (Number.isSafeInteger(entry.healthyRoutes) && entry.healthyRoutes >= 0)) &&
    (entry.prunedReason == null || typeof entry.prunedReason === 'string') &&
    (entry.offlineRouteKeys === undefined || isStringList(entry.offlineRouteKeys))
  );
}

type LiveFeed = Pick<WiresealDirectoryPayload, 'source' | 'generatedAt' | 'offlineProviders'> &
  Partial<Omit<WiresealDirectoryPayload, 'models'>> & { readonly models: readonly FeedModel[] };

// Both the full directory and filtered detail requests use these fields for live verdicts.
// A media detail request can legitimately match no LLMs.
export function readLiveModelFeed(raw: unknown): LiveFeed | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Partial<LiveFeed>;
  if (
    !['kv-snapshot', 'catalog-live', 'gateway-live'].includes(data.source ?? '') ||
    typeof data.generatedAt !== 'string' || !Number.isFinite(Date.parse(data.generatedAt)) ||
    !isStringList(data.offlineProviders) ||
    !Array.isArray(data.models) || !data.models.every(hasHealthData)
  ) return null;
  return data as LiveFeed;
}
