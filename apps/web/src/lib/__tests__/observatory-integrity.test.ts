// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  summarizeObservatoryIntegrity,
  type IntegrityRoute,
} from '@/components/observatory-integrity';

function route(
  provider: string | null,
  modelId: string,
  modelMatchPct: number | null,
  silentSwapCount24h = 0,
  observedCalls24h = 100,
): IntegrityRoute {
  return { provider, modelId, modelMatchPct, silentSwapCount24h, observedCalls24h };
}

describe('summarizeObservatoryIntegrity', () => {
  it('distinguishes no identity data from measured zero swaps', () => {
    const empty = summarizeObservatoryIntegrity([
      route('unseen', 'a', 100, 0, 0),
      route('unknown', 'b', null),
    ]);
    expect(empty.providers).toEqual([]);
    expect(empty.verifiedProviders).toBe(0);

    const clean = summarizeObservatoryIntegrity([
      route('alpha', 'a', 100),
      route('beta', 'a', 100),
      route('beta', 'b', 100),
      route('partial', 'a', 100),
      route('partial', 'b', null),
      route(null, 'multi-provider', 100),
    ]);
    expect(clean.verifiedProviders).toBe(2);
    expect(clean.silentSwapCount24h).toBe(0);
    expect(clean.providers.filter((p) => p.verified).map((p) => p.provider)).toEqual([
      'beta',
      'alpha',
    ]);
    expect(clean.providers.flatMap((p) => p.flaggedRoutes)).toEqual([]);
  });

  it('weights by checks and keeps every affected model even when the provider average looks clean', () => {
    const routes = [
      route('mixed', 'main', 100, 0, 990),
      route('mixed', 'second', 50, 2, 4),
      route('mixed', 'first', 0, 6, 6),
      route('clean', 'first', 100),
    ];
    const summary = summarizeObservatoryIntegrity(Object.freeze(routes));
    expect(summary.verifiedProviders).toBe(1);
    expect(summary.silentSwapCount24h).toBe(8);
    expect(summary.providers[0]).toMatchObject({
      provider: 'mixed',
      observedCalls24h: 1000,
      verified: false,
      modelMatchPct: 99.2,
      flaggedRoutes: [routes[2], routes[1]],
    });
  });

  it('withholds verification from every provider implicated by model-wide incidents', () => {
    const summary = summarizeObservatoryIntegrity([
      route('alpha', 'a', 100),
      route('beta', 'b', 100),
      { ...route(null, 'shared', 98, 2), swapProviders: ['alpha', 'beta'] },
    ]);
    expect(summary.verifiedProviders).toBe(0);
    expect(summary.silentSwapCount24h).toBe(2);
  });

  it('flags positive counts even with rounded or missing rates and never estimates swaps', () => {
    const summary = summarizeObservatoryIntegrity([
      route('border', 'a', 99),
      route('rounded', 'b', 100, 1, 10000),
      route('nearly', 'c', 99.9),
      route('low', 'd', 98.9),
      route(null, 'e', null, 2),
      route('lower', 'f', 75),
    ]);
    expect(summary.verifiedProviders).toBe(0);
    expect(summary.silentSwapCount24h).toBe(3);
    expect(summary.providers.flatMap((p) => p.flaggedRoutes.map((r) => r.modelId))).toEqual([
      'e',
      'b',
      'f',
      'd',
    ]);
  });
});
