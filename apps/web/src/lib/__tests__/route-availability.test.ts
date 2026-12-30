// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { ALL_MODELS, createEmptyPassiveModelMetrics } from '@wireseal/shared';
import { modelMatchesSingleRouteFilters } from '@/components/beam-split-models/catalog-helpers';
import { liveChainRoutes } from '../chain-pools';
import {
  evaluateLlmModelAvailability,
  evaluateProviderLiveStatus,
  summarizeRoutePrivacy,
} from '../live-availability';
import { getModelDirectOAuthStart, isModelOAuthAccessible } from '../catalog-utils';
import type { EnrichedModelEntry } from '../wireseal-data';

const model = ALL_MODELS.find(m => m.id === 'google/gemma-4-26b-a4b-it:free')!;
const strict = model.routes.find(r => r.privacyPolicy === 'zdr')!;
const standard = model.routes.find(r => r.privacyPolicy !== 'zdr')!;
const key = (route: Pick<typeof strict, 'provider' | 'upstreamModelId'>) =>
  route.provider + ':' + route.upstreamModelId;
const entry: EnrichedModelEntry = {
  id: model.id, modelId: model.id, model, activeProvider: strict.provider, quotaBadge: 'BYOK',
  quotaSource: 'byok', aliasIds: [], liveAvailable: true, verificationState: 'catalog-live',
  offlineRouteKeys: model.routes.filter(r => r.privacyPolicy === 'zdr').map(key),
  trustScore: null, passive: createEmptyPassiveModelMetrics(), hourly24h: [], quantization: null,
  latestReceipt: null, latestReceiptId: null, latestReceiptAt: null,
};

describe('per-model live routes', () => {
  it('distinguishes all-route ZDR from an opt-in policy and never promotes mixed training routes', () => {
    const logs = { ...standard, privacyPolicy: 'upstream-logs-no-train' as const };
    const trains = { ...standard, privacyPolicy: 'upstream-trains' as const };
    const mixed = [strict, logs, trains];
    expect(summarizeRoutePrivacy(mixed, [])).toBeNull();
    expect(summarizeRoutePrivacy(mixed, [strict])).toBe('zdr-optional');
    expect(summarizeRoutePrivacy(mixed, [trains, logs])).toBe('upstream-trains');
    expect(summarizeRoutePrivacy(mixed, [logs])).toBe('upstream-logs-no-train');
    expect(summarizeRoutePrivacy([strict], [strict])).toBe('zdr');
  });

  it('normalizes an iterable of unavailable providers once for the whole model', () => {
    const providers = model.routes.map(r => r.provider);
    const result = evaluateLlmModelAvailability(model, { offlineProviders: providers.values() });
    expect(result.liveAvailable).toBe(false);
  });

  it('keeps the standard offer live without advertising a pruned ZDR provider', () => {
    const status = evaluateLlmModelAvailability(model, { entry });
    expect(status.liveAvailable).toBe(true);
    expect(status.hasLiveZdrRoute).toBe(false);
    expect(status.activeProvider).not.toBe(strict.provider);
    expect(status.liveProviders).not.toContain(strict.provider);
    expect(status.routes.find(r => r.provider === strict.provider)).toMatchObject({
      live: false, reason: 'route-pruned',
    });
    const listing = evaluateProviderLiveStatus(strict.provider, { directoryModels: [entry] });
    expect(listing.isProviderOffline).toBe(false);
    expect(listing.liveLlms).not.toContain(model);
    expect(listing.offlineLlms).toContain(model);
    expect(evaluateProviderLiveStatus(standard.provider, { directoryModels: [entry] }).liveLlms).toContain(model);
  });

  it('combines provider and route exclusions, without dropping an explicitly pruned set', () => {
    const sibling = { ...standard, upstreamModelId: 'independent' };
    const custom = { ...model, routes: [strict, standard, sibling] };
    const status = evaluateLlmModelAvailability(custom, { entry, prunedRouteKeys: new Set([key(standard)]) });
    expect(status.routes.filter(r => r.live).map(key)).toEqual([key(sibling)]);
    expect(status.offlineProviders).not.toContain(standard.provider);
    const offline = evaluateLlmModelAvailability(custom, { entry, offlineProviders: [standard.provider] });
    expect(offline.liveAvailable).toBe(false);
    expect(offline.offerAvailability).toBe('https://schema.org/OutOfStock');
  });

  it('uses the directory entry for live filters, preserving explicit offline browsing', () => {
    const opts = { entry, accessFilter: null, zdrOnly: true, requireLiveRoute: true };
    expect(modelMatchesSingleRouteFilters(model.routes, opts)).toBe(false);
    expect(modelMatchesSingleRouteFilters(model.routes, { ...opts, requireLiveRoute: false })).toBe(true);
    expect(modelMatchesSingleRouteFilters(model.routes, { ...opts, zdrOnly: false })).toBe(true);
  });

  it.each([{ healthyRoutes: 0 }, { liveAvailable: false }, { healthState: 'pruned' as const }])(
    'does not list a live pool for a model-wide stop %o', (overrides) => {
      const stopped = { ...entry, ...overrides, offlineRouteKeys: [] };
      expect(liveChainRoutes(stopped, new Set(), false)).toEqual([]);
      const status = evaluateLlmModelAvailability(model, { entry: stopped });
      expect(status.routes.some(r => r.live)).toBe(false);
      expect(status.liveProviders).toEqual([]);
      expect(status.healthyRoutes).toBe(0);
    },
  );

  it('does not reintroduce a removed OAuth route via the original access mode', () => {
    const filtered = { ...model, accessMode: 'openrouter-free' as const, routes: [strict] };
    expect(getModelDirectOAuthStart(filtered)).toBeNull();
    expect(isModelOAuthAccessible(filtered)).toBe(false);
    expect(getModelDirectOAuthStart({ ...filtered, routes: [{ ...strict, provider: 'kilo-gateway' }] })?.provider)
      .toBe('kilo-gateway');
  });
});
