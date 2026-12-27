// SPDX-License-Identifier: Apache-2.0
/**
 * Pure distributional fingerprinting helpers for "One Token Is Enough" (D_JS)
 * black-box & logprob model authenticity verification.
 * Runs identically in Browsers, Cloudflare Workers, and Node.js.
 */

export interface LogprobTokenEntry {
  readonly token: string;
  readonly logprob: number;
}

/**
 * Normalizes a non-negative token weight / count / probability map so entries sum to 1.
 * Non-finite and non-positive values are ignored.
 */
export function normalizeTokenDistribution(
  weights: Readonly<Record<string, number>>,
): Record<string, number> {
  let sum = 0;
  const positives: Array<[string, number]> = [];
  for (const [token, value] of Object.entries(weights)) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      positives.push([token, value]);
      sum += value;
    }
  }
  const normalized: Record<string, number> = Object.create(null);
  for (const [token, value] of positives) {
    normalized[token] = value / sum;
  }
  return normalized;
}

/**
 * Converts OpenAI-style `top_logprobs` entries into a normalized probability distribution.
 * Merges case-identical tokens if duplicates appear.
 */
export function logprobsToDistribution(
  entries: readonly LogprobTokenEntry[],
): Record<string, number> {
  const weights: Record<string, number> = Object.create(null);
  for (const entry of entries) {
    if (!Number.isFinite(entry.logprob)) continue;
    const prob = Math.exp(entry.logprob);
    if (!Number.isFinite(prob) || prob <= 0) continue;
    weights[entry.token] = (weights[entry.token] ?? 0) + prob;
  }
  return normalizeTokenDistribution(weights);
}

/**
 * Computes base-2 Jensen-Shannon Divergence D_JS(P || Q) in [0, 1] between two discrete
 * token distributions (either normalized probabilities or positive empirical token counts).
 *
 * - Returns 0 for identical distributions (or two empty distributions).
 * - Returns 1 for completely disjoint supports (or when one distribution is empty and the other is not).
 * - Symmetric: D_JS(p, q) === D_JS(q, p).
 */
export function computeJensenShannonDivergence(
  p: Record<string, number>,
  q: Record<string, number>,
): number {
  const normP = normalizeTokenDistribution(p);
  const normQ = normalizeTokenDistribution(q);

  const keysP = Object.keys(normP);
  const keysQ = Object.keys(normQ);

  if (keysP.length === 0 && keysQ.length === 0) {
    return 0;
  }
  if (keysP.length === 0 || keysQ.length === 0) {
    return 1;
  }

  const vocab = new Set<string>([...keysP, ...keysQ]);
  let klPM = 0;
  let klQM = 0;

  for (const token of vocab) {
    const pv = Object.hasOwn(normP, token) ? normP[token]! : 0;
    const qv = Object.hasOwn(normQ, token) ? normQ[token]! : 0;
    const m = 0.5 * (pv + qv);
    if (m <= 0) continue;

    if (pv > 0) {
      klPM += pv * Math.log2(pv / m);
    }
    if (qv > 0) {
      klQM += qv * Math.log2(qv / m);
    }
  }

  const js = 0.5 * (klPM + klQM);
  if (!Number.isFinite(js) || js <= 0) {
    return 0;
  }
  if (js >= 1) {
    return 1;
  }
  return js;
}

/**
 * Computes the Jensen-Shannon Distance sqrt(D_JS(P || Q)) in [0, 1], a true metric.
 */
export function computeJensenShannonDistance(
  p: Record<string, number>,
  q: Record<string, number>,
): number {
  return Math.sqrt(computeJensenShannonDivergence(p, q));
}
