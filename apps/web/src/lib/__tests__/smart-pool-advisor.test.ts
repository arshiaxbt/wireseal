// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import {
  ALL_MODELS,
  LLM_PROVIDER_IDS,
  MEDIA_ONLY_PROVIDER_IDS,
  PROVIDER_LIST,
  PROVIDER_METADATA,
  ZERO_SIGNUP_CLOUD_PROVIDER_IDS,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import { PROVIDER_RATE_WINDOW_DEFAULTS } from '@wireseal/shared/provider-quotas';
import { computeSmartPoolAdvice } from '../smart-pool-advisor';

const catalog = [...ALL_MODELS, ...MEDIA_MODELS];
const providers = PROVIDER_LIST.map((provider) => provider.id);
const rates = PROVIDER_RATE_WINDOW_DEFAULTS;

function offlineExcept(...ids: UpstreamProviderId[]) {
  return providers.filter((id) => !ids.includes(id));
}

// Use a small route graph to vary overlap and health independently of the live catalog.
function entry(id: string, ...providers: UpstreamProviderId[]) {
  const model = ALL_MODELS[0]!;
  return {
    model: {
      ...model,
      id,
      routes: providers.map((provider) => ({ ...model.routes[0]!, provider, upstreamModelId: id })),
    },
    liveAvailable: true,
  };
}

describe('computeSmartPoolAdvice', () => {
  it('starts with an empty pool and caps recommendations at three distinct free providers', () => {
    const advice = computeSmartPoolAdvice([]);
    expect(advice).toMatchObject({ connectedProviders: 0, unlockedModels: 0, dailyRequests: 0 });
    expect(advice.recommendations).toHaveLength(3);
    expect(new Set(advice.recommendations.map((r) => r.provider.id)).size).toBe(3);
    for (const { provider, newModels, dailyRequests } of advice.recommendations) {
      expect(provider.hardStopGuaranteed).toBe(true);
      const offered = catalog.filter((m) => m.routes.some((r) => r.provider === provider.id));
      expect(newModels).toBe(new Set(offered.map((m) => m.id)).size);
      expect(dailyRequests).toBeGreaterThan(0);
    }
  });

  it('counts shared model IDs and provider limits once, including enabled default pools', () => {
    const ids = [...ZERO_SIGNUP_CLOUD_PROVIDER_IDS, 'openrouter', 'groq', 'groq'] as const;
    const connected = new Set<UpstreamProviderId>(ids);
    const unlocked = catalog.filter((m) => m.routes.some((r) => connected.has(r.provider)));
    const advice = computeSmartPoolAdvice(ids);
    expect(advice.connectedProviders).toBe(connected.size);
    expect(advice.unlockedModels).toBe(new Set(unlocked.map((m) => m.id)).size);
    expect(advice.dailyRequests).toBe(
      [...new Set(ids)].reduce((sum, id) => sum + rates[id].rpd, 0),
    );
    expect(advice).toEqual(computeSmartPoolAdvice([...connected].reverse()));
  });

  it('matches each advertised gain when that provider alone is added to the pool', () => {
    const connected = new Set<UpstreamProviderId>(ZERO_SIGNUP_CLOUD_PROVIDER_IDS);
    const before = computeSmartPoolAdvice(connected);
    for (const { provider, newModels, dailyRequests } of before.recommendations) {
      expect(connected.has(provider.id)).toBe(false);
      const after = computeSmartPoolAdvice([...connected, provider.id]);
      expect(after.unlockedModels - before.unlockedModels).toBe(newModels);
      expect(after.dailyRequests - before.dailyRequests).toBe(dailyRequests);
      expect(after.recommendations.some((r) => r.provider.id === provider.id)).toBe(false);
    }
    expect([...connected]).toEqual(ZERO_SIGNUP_CLOUD_PROVIDER_IDS);
  });

  it('uses the shared RPD for every active provider when it is the last daily source available', () => {
    for (const id of LLM_PROVIDER_IDS) {
      if (PROVIDER_METADATA[id].suspendedReason) continue;
      const connected = providers.filter((provider) => provider !== id);
      const { recommendations } = computeSmartPoolAdvice(connected);
      expect(recommendations, id).toMatchObject([
        { provider: { id }, dailyRequests: rates[id].rpd },
      ]);
    }
  });

  it('counts live media access without converting monthly credits, characters or minutes to RPD', () => {
    const advice = computeSmartPoolAdvice(MEDIA_ONLY_PROVIDER_IDS);
    const mediaIds = new Set<UpstreamProviderId>(MEDIA_ONLY_PROVIDER_IDS);
    expect(advice.connectedProviders).toBe(mediaIds.size);
    expect(advice.unlockedModels).toBe(
      MEDIA_MODELS.filter((m) => m.routes.some((r) => mediaIds.has(r.provider))).length,
    );
    expect(advice.dailyRequests).toBe(0);
    const onlyMonthly = computeSmartPoolAdvice([], {
      offlineProviders: offlineExcept(...MEDIA_ONLY_PROVIDER_IDS),
    });
    expect(onlyMonthly.recommendations).toEqual([]);
  });

  it('returns just the summary for a fully connected catalog', () => {
    const activeRpdTotal = (Object.entries(rates) as Array<[UpstreamProviderId, { rpd: number }]>)
      .filter(([id]) => !PROVIDER_METADATA[id].suspendedReason)
      .reduce((sum, [, quota]) => sum + quota.rpd, 0);
    expect(computeSmartPoolAdvice(providers)).toEqual({
      connectedProviders: PROVIDER_LIST.length,
      unlockedModels: new Set(catalog.map((m) => m.id)).size,
      dailyRequests: activeRpdTotal,
      recommendations: [],
    });
  });

  it('credits overlapping suggestions independently and never double counts alternate routes', () => {
    const advice = computeSmartPoolAdvice(['requesty'], {
      offlineProviders: offlineExcept('requesty', 'modelscope', 'llmtr'),
      models: [
        entry('owned', 'requesty', 'modelscope'),
        entry('shared', 'modelscope', 'modelscope', 'llmtr'),
        entry('extra', 'llmtr'),
      ],
    });
    expect(advice.unlockedModels).toBe(1);
    expect(advice.recommendations).toMatchObject([
      { provider: { id: 'modelscope' }, newModels: 1, dailyRequests: rates.modelscope.rpd },
      { provider: { id: 'llmtr' }, newModels: 2, dailyRequests: rates.llmtr.rpd },
    ]);
  });

  it('keeps a degraded but live route, removing offline providers, routes and pruned models', () => {
    const advice = computeSmartPoolAdvice(['requesty', 'groq'], {
      offlineProviders: offlineExcept('requesty', 'modelscope', 'llmtr', 'waterfall'),
      models: [
        { ...entry('degraded', 'requesty'), healthState: 'degraded' },
        { ...entry('partial', 'requesty', 'modelscope'), offlineRouteKeys: ['requesty:partial'] },
        { ...entry('hidden', 'requesty', 'llmtr'), liveAvailable: false },
        { ...entry('pruned', 'waterfall'), healthState: 'pruned' },
        { ...entry('dead', 'llmtr'), offlineRouteKeys: ['llmtr:dead'] },
        entry('offline', 'groq', 'kado'),
      ],
    });
    expect(advice).toMatchObject({
      connectedProviders: 2,
      unlockedModels: 1,
      dailyRequests: rates.requesty.rpd,
      recommendations: [{ provider: { id: 'modelscope' }, newModels: 1 }],
    });
  });

  it('still offers quota when every live model is already unlocked', () => {
    const advice = computeSmartPoolAdvice(['requesty'], {
      offlineProviders: offlineExcept('requesty', 'waterfall', 'modelscope'),
      models: [entry('shared', 'requesty', 'waterfall', 'modelscope')],
    });
    expect(advice.recommendations).toMatchObject([
      { provider: { id: 'modelscope' }, newModels: 0, dailyRequests: rates.modelscope.rpd },
      { provider: { id: 'waterfall' }, newModels: 0, dailyRequests: rates.waterfall.rpd },
    ]);
  });

  it('reorders the same sources as their marginal model gains change', () => {
    const options = {
      offlineProviders: offlineExcept('requesty', 'waterfall', 'llmtr'),
      models: [
        entry('shared', 'requesty', 'waterfall'),
        entry('also-shared', 'requesty', 'waterfall'),
        entry('unique', 'llmtr'),
      ],
    };
    const before = computeSmartPoolAdvice([], options);
    const after = computeSmartPoolAdvice(['requesty'], options);
    expect(before.recommendations.map((r) => r.provider.id)).toEqual([
      'requesty',
      'waterfall',
      'llmtr',
    ]);
    expect(after.recommendations.map((r) => r.provider.id)).toEqual(['llmtr', 'waterfall']);
  });

  it('prefers ZDR for equal gains and preserves catalog order when all factors tie', () => {
    const zdrOptions = {
      offlineProviders: offlineExcept('opentyphoon', 'cloudflare-workers-ai'),
      models: [entry('same', 'opentyphoon', 'cloudflare-workers-ai')],
      oauthProviders: new Set<UpstreamProviderId>(),
    };
    expect(computeSmartPoolAdvice([], zdrOptions).recommendations.map((r) => r.provider.id)).toEqual([
      'cloudflare-workers-ai',
      'opentyphoon',
    ]);

    const tieOptions = {
      offlineProviders: offlineExcept('requesty', 'kitani'),
      models: [entry('same', 'kitani', 'requesty')],
    };
    expect(computeSmartPoolAdvice([], tieOptions).recommendations.map((r) => r.provider.id)).toEqual([
      'requesty',
      'kitani',
    ]);
  });

  it('only gives the OAuth bonus for a connection available in this deployment', () => {
    const options = {
      offlineProviders: offlineExcept('modelscope', 'orcarouter', 'waterfall'),
      models: [entry('same', 'modelscope', 'orcarouter', 'waterfall')],
    };
    const order = (oauthProviders: ReadonlySet<UpstreamProviderId>) =>
      computeSmartPoolAdvice([], { ...options, oauthProviders }).recommendations.map(
        (r) => r.provider.id,
      );
    expect(order(new Set())).toEqual(['modelscope', 'waterfall', 'orcarouter']);
    expect(order(new Set(['orcarouter']))).toEqual(['modelscope', 'orcarouter', 'waterfall']);
  });
});
