// SPDX-License-Identifier: AGPL-3.0-only
import type { PassiveModelMetrics } from '@wireseal/shared';

export type IntegrityRoute = Pick<
  PassiveModelMetrics,
  'observedCalls24h' | 'silentSwapCount24h' | 'modelMatchPct'
> & {
  readonly modelId: string;
  /** Model-level snapshots can cover multiple upstream providers. */
  readonly provider: string | null;
  readonly receiptId?: string | null;
  /** Confirmed incident providers for a model-wide rate, linked receipt's provider first. */
  readonly swapProviders?: readonly string[];
};

function isFlagged(route: IntegrityRoute) {
  return route.silentSwapCount24h > 0 || (route.modelMatchPct != null && route.modelMatchPct < 99);
}

function bySeverity(a: IntegrityRoute, b: IntegrityRoute) {
  return (
    b.silentSwapCount24h - a.silentSwapCount24h ||
    (a.modelMatchPct ?? Infinity) - (b.modelMatchPct ?? Infinity) ||
    b.observedCalls24h - a.observedCalls24h ||
    a.modelId.localeCompare(b.modelId)
  );
}

/** Counts are over saved identity checks, independent of the speed leaderboard and its filters. */
export function summarizeObservatoryIntegrity(routes: readonly IntegrityRoute[]) {
  const groups = new Map<string, IntegrityRoute[]>();
  const swapProviders = new Set<string>();
  for (const route of routes) {
    if (route.observedCalls24h <= 0) continue;
    for (const id of route.swapProviders ?? []) swapProviders.add(id);
    const key = route.provider ?? `model:${route.modelId}`;
    const group = groups.get(key);
    if (group) group.push(route);
    else groups.set(key, [route]);
  }

  const providers = [];
  let verifiedProviders = 0;
  let silentSwapCount24h = 0;
  for (const group of groups.values()) {
    const measured = group.filter((r) => r.modelMatchPct != null || r.silentSwapCount24h > 0);
    if (!measured.length) continue;

    const flaggedRoutes = measured.filter(isFlagged).sort(bySeverity);
    const sample = flaggedRoutes[0] ?? measured[0]!;
    const calls = measured.reduce((sum, r) => sum + r.observedCalls24h, 0);
    const swaps = measured.reduce((sum, r) => sum + r.silentSwapCount24h, 0);
    const match = measured.every((r) => r.modelMatchPct != null)
      ? measured.reduce((sum, r) => sum + r.modelMatchPct! * r.observedCalls24h, 0) / calls
      : null;
    // A rounded aggregate can hide an individual mismatch or a single confirmed swap.
    const verified =
      sample.provider != null &&
      !swapProviders.has(sample.provider) &&
      !swaps &&
      group.every((r) => r.modelMatchPct === 100);
    if (verified) verifiedProviders++;
    silentSwapCount24h += swaps;
    providers.push({
      provider: sample.provider,
      swapProviders: sample.swapProviders,
      modelId: measured.length === 1 ? sample.modelId : null,
      receiptId: measured.length > 1 && flaggedRoutes.length ? null : sample.receiptId,
      observedCalls24h: calls,
      silentSwapCount24h: swaps,
      modelMatchPct: match,
      verified,
      flaggedRoutes,
    });
  }

  providers.sort(
    (a, b) =>
      b.silentSwapCount24h - a.silentSwapCount24h ||
      Number(b.flaggedRoutes.length > 0) - Number(a.flaggedRoutes.length > 0) ||
      Number(b.verified) - Number(a.verified) ||
      (a.modelMatchPct ?? Infinity) - (b.modelMatchPct ?? Infinity) ||
      b.observedCalls24h - a.observedCalls24h ||
      (a.provider ?? a.modelId!).localeCompare(b.provider ?? b.modelId!),
  );
  return { providers, verifiedProviders, silentSwapCount24h };
}
