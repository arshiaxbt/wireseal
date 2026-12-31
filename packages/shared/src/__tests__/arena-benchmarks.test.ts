// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import {
  ALL_MODELS,
  ARENA_BENCHMARK_META,
  ARENA_BENCHMARKS,
  MEDIA_MODELS,
  UNRANKED_SCORE_CAP,
  getMediaModelById,
  getModelBenchmark,
  getModelById,
} from '../index.js';

describe('Official Arena (CC BY 4.0) Benchmark Engine', () => {
  it('exposes complete CC BY 4.0 attribution metadata and empirical OLS calibration fits', () => {
    expect(ARENA_BENCHMARK_META.source).toBe('Arena (lmarena.ai)');
    expect(ARENA_BENCHMARK_META.dataset).toBe('lmarena-ai/leaderboard-dataset');
    expect(ARENA_BENCHMARK_META.license).toBe('CC-BY-4.0');
    expect(ARENA_BENCHMARK_META.attributionUrl).toBe('https://arena.ai');
    expect(ARENA_BENCHMARK_META.publishedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(ARENA_BENCHMARK_META.syncedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    expect(ARENA_BENCHMARK_META.ceilings.textElo).toBeGreaterThan(1400);
    expect(ARENA_BENCHMARK_META.ceilings.codingElo).toBeGreaterThan(1400);
    expect(ARENA_BENCHMARK_META.ceilings.webdevElo).toBeGreaterThan(1500);
    expect(ARENA_BENCHMARK_META.ceilings.imageElo).toBeGreaterThan(1200);

    for (const fit of Object.values(ARENA_BENCHMARK_META.olsFits)) {
      expect(fit.sampleSize).toBeGreaterThanOrEqual(20);
      expect(fit.slope).toBeGreaterThan(0.05);
      expect(fit.r2).toBeGreaterThan(0.2);
    }
  });

  it('attaches verified Arena benchmarks to all 34 ranked LLMs and 3 FLUX.2 image models', () => {
    expect(Object.keys(ARENA_BENCHMARKS)).toHaveLength(37);

    const rankedLlms = ALL_MODELS.filter((m) => m.benchmark?.status === 'ranked');
    const unrankedLlms = ALL_MODELS.filter((m) => m.benchmark?.status === 'unranked');
    expect(rankedLlms).toHaveLength(34);
    expect(unrankedLlms).toHaveLength(20);

    const rankedMedia = MEDIA_MODELS.filter((m) => m.benchmark?.status === 'ranked');
    expect(rankedMedia.map((m) => m.id).sort()).toEqual([
      'black-forest-labs/flux-2-dev',
      'black-forest-labs/flux-2-klein-9b',
      'black-forest-labs/flux.2-klein-4b',
    ]);

    const fluxDev = getMediaModelById('black-forest-labs/flux-2-dev')!;
    expect(fluxDev.benchmark?.status).toBe('ranked');
    expect(fluxDev.benchmark?.imageElo).toBeGreaterThan(1000);
    expect(fluxDev.benchmark?.imageRank).toBeGreaterThan(0);
    expect(fluxDev.benchmark?.license).toBe('CC-BY-4.0');
  });

  it('orders ranked LLMs strictly by compositeElo descending and places all unranked models strictly below', () => {
    const ranked = ALL_MODELS.filter((m) => m.benchmark?.status === 'ranked');
    const unranked = ALL_MODELS.filter((m) => m.benchmark?.status === 'unranked');

    // Contiguous popularityRank 1..N for ranked models, strictly monotonic in compositeElo
    expect(ranked.map((m) => m.popularityRank)).toEqual(
      Array.from({ length: ranked.length }, (_, i) => i + 1),
    );
    for (let i = 1; i < ranked.length; i++) {
      expect(ranked[i - 1]!.benchmark!.compositeElo!).toBeGreaterThanOrEqual(
        ranked[i]!.benchmark!.compositeElo!,
      );
    }

    // All unranked models come strictly after ranked models with scores capped <= 70
    const maxRankedRank = Math.max(...ranked.map((m) => m.popularityRank));
    const minRankedScore = Math.min(
      ...ranked.map((m) => Math.min(m.scores.reasoning, m.scores.coding)),
    );
    for (const model of unranked) {
      expect(model.popularityRank, model.id).toBeGreaterThan(maxRankedRank);
      expect(model.scores.reasoning, model.id).toBeLessThanOrEqual(UNRANKED_SCORE_CAP);
      expect(model.scores.coding, model.id).toBeLessThanOrEqual(UNRANKED_SCORE_CAP);
      expect(model.scores.reasoning, model.id).toBeLessThan(minRankedScore);
      expect(model.scores.coding, model.id).toBeLessThan(minRankedScore);
    }

    // Key frontier monotonicity assertions
    const helium = getModelById('google/gemini-helium')!;
    const hydrogen = getModelById('google/gemini-4-hydrogen')!;
    const gemini38 = getModelById('google/gemini-3.8-flash')!;
    const ds1214 = getModelById('deepseek/deepseek-v4.1-flash-1214')!;
    const glm53 = getModelById('z-ai/glm-5.3:free')!;
    const inkling = getModelById('thinkingmachines/inkling-2-small')!;

    expect(helium.popularityRank).toBe(1);
    expect(hydrogen.popularityRank).toBe(2);
    expect(gemini38.popularityRank).toBe(3);
    expect(ds1214.popularityRank).toBe(4);
    expect(glm53.popularityRank).toBe(5);

    expect(helium.popularityRank).toBeLessThan(inkling.popularityRank);
    expect(hydrogen.popularityRank).toBeLessThan(inkling.popularityRank);
    expect(helium.benchmark!.compositeElo!).toBeGreaterThan(inkling.benchmark!.compositeElo!);
    expect(hydrogen.benchmark!.compositeElo!).toBeGreaterThan(inkling.benchmark!.compositeElo!);
  });

  it('handles unknown and prototype-property IDs safely in getModelBenchmark', () => {
    const unknown = getModelBenchmark('nonexistent/model-id');
    expect(unknown.status).toBe('unranked');
    expect(unknown.license).toBe('CC-BY-4.0');
    expect(unknown.compositeElo).toBeNull();

    expect(getModelBenchmark('toString').status).toBe('unranked');
    expect(getModelBenchmark('constructor').status).toBe('unranked');
    expect(getModelBenchmark('__proto__').status).toBe('unranked');
  });
});
