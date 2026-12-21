// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import {
  computeJensenShannonDistance,
  computeJensenShannonDivergence,
  logprobsToDistribution,
  normalizeTokenDistribution,
} from '../index.js';

describe('One Token Is Enough (D_JS) distributional fingerprinting', () => {
  it('returns 0 for identical distributions and 1 for completely disjoint supports', () => {
    expect(
      computeJensenShannonDivergence(
        { Au: 0.9, Gold: 0.1 },
        { Au: 0.9, Gold: 0.1 },
      ),
    ).toBe(0);

    expect(
      computeJensenShannonDivergence(
        { Au: 1.0 },
        { Ag: 1.0 },
      ),
    ).toBe(1);

    expect(computeJensenShannonDivergence({}, {})).toBe(0);
    expect(computeJensenShannonDivergence({ Au: 1 }, {})).toBe(1);
    expect(computeJensenShannonDivergence({}, { Au: 1 })).toBe(1);
  });

  it('matches exact analytical base-2 Jensen-Shannon divergence and is symmetric', () => {
    const p = { A: 1.0 };
    const q = { A: 0.5, B: 0.5 };
    // M = { A: 0.75, B: 0.25 }
    // D_JS = 0.5 * (1*log2(1/0.75) + 0.5*log2(0.5/0.75) + 0.5*log2(0.5/0.25))
    const expected =
      0.5 *
      (1 * Math.log2(1 / 0.75) + 0.5 * Math.log2(0.5 / 0.75) + 0.5 * Math.log2(0.5 / 0.25));

    const dPQ = computeJensenShannonDivergence(p, q);
    const dQP = computeJensenShannonDivergence(q, p);

    expect(dPQ).toBeCloseTo(expected, 10);
    expect(dQP).toBeCloseTo(expected, 10);
    expect(computeJensenShannonDistance(p, q)).toBeCloseTo(Math.sqrt(expected), 10);
  });

  it('normalizes raw token counts, ignores invalid weights, and converts OpenAI top_logprobs', () => {
    expect(
      computeJensenShannonDivergence(
        { Paris: 18, London: 2, invalid: -5, nan: Number.NaN },
        { Paris: 0.9, London: 0.1 },
      ),
    ).toBeCloseTo(0, 12);

    const normalized = normalizeTokenDistribution({ x: 3, y: 1, zero: 0, neg: -2 });
    expect(normalized).toEqual({ x: 0.75, y: 0.25 });

    const distA = logprobsToDistribution([
      { token: 'Au', logprob: -0.05 },
      { token: 'Gold', logprob: -3.2 },
    ]);
    const distB = logprobsToDistribution([
      { token: 'Au', logprob: -0.06 },
      { token: 'Gold', logprob: -3.1 },
    ]);
    const distDifferentModel = logprobsToDistribution([
      { token: 'The', logprob: -0.2 },
      { token: 'Gold', logprob: -1.8 },
    ]);

    const sameModelDjs = computeJensenShannonDivergence(distA, distB);
    const swappedModelDjs = computeJensenShannonDivergence(distA, distDifferentModel);
    expect(sameModelDjs).toBeLessThan(0.01);
    expect(swappedModelDjs).toBeGreaterThan(0.5);
  });
});
