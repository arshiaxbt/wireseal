import type { UpstreamProviderId } from '@wireseal/shared';
import type {
  LogprobProbeOutcome,
  LogprobSampleTelemetry,
  TopLogprobCandidate,
  UpstreamCompletionResponse,
  UpstreamInvoker,
} from '../types.js';
import {
  getLogprobBaseline,
  type LogprobDiagnosticPrompt,
  type ModelLogprobBaseline,
} from './baselines.js';

export interface LogprobTrackerOptions {
  readonly provider: UpstreamProviderId;
  readonly upstreamModelId: string;
  readonly modelFamily: string;
  readonly invoker: UpstreamInvoker;
  /** Subset size for staggered cron runs; defaults to full baseline batch (6 probes). */
  readonly maxProbes?: number;
  readonly baselineOverride?: ModelLogprobBaseline;
  readonly timeoutMs?: number;
}

const MISSING_TOKEN_LOGPROB_FLOOR = -12.0;
const MIN_TEMP_SCALE = 0.55;
const MAX_TEMP_SCALE = 1.85;
const TEMP_GRID_STEPS = 26; // step = 0.05

interface AlignedSampleMetrics {
  readonly weightedLogprobDiff: number;
  readonly topKOverlap: number;
  readonly batchZScore: number;
  readonly observedLogprob: number;
  readonly observedToken: string;
  readonly referenceLogprobs: readonly TopLogprobCandidate[];
  readonly observedMap: ReadonlyMap<string, number>;
  readonly batchSigma: number;
  readonly expectedMeanLogprob: number;
  readonly promptId: string;
}

function logSumExp(values: readonly number[]): number {
  if (values.length === 0) return Number.NEGATIVE_INFINITY;
  let maxVal = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (v > maxVal) maxVal = v;
  }
  let sum = 0;
  for (const v of values) {
    sum += Math.exp(v - maxVal);
  }
  return maxVal + Math.log(sum);
}

/**
 * Computes temperature-scaled reference log-probabilities over the anchor support:
 *   q_k(beta) = beta * r_k - logSumExp(beta * r)
 */
function scaleReferenceDistribution(
  reference: readonly TopLogprobCandidate[],
  beta: number,
): number[] {
  const scaled = reference.map((c) => c.logprob * beta);
  const lse = logSumExp(scaled);
  return scaled.map((v) => v - lse);
}

/**
 * Computes the standardized temperature-aligned surprisal + distributional residual
 * for one sample at effective inverse-temperature `beta` (API-TAIL, arXiv:2610.36801).
 */
function computeAlignedResidual(sample: AlignedSampleMetrics, beta: number): number {
  const q = scaleReferenceDistribution(sample.referenceLogprobs, beta);
  const probs = q.map((lq) => Math.exp(lq));

  // Normalize observed logprobs over the anchor support to match q's support cleanly,
  // while penalizing missing high-probability anchors via MISSING_TOKEN_LOGPROB_FLOOR.
  const rawObs = sample.referenceLogprobs.map((ref) => {
    const exact = sample.observedMap.get(ref.token);
    if (exact !== undefined) return exact;
    return MISSING_TOKEN_LOGPROB_FLOOR;
  });

  // Probability-weighted mean absolute error in log-probability space
  let wmae = 0;
  let weightSum = 0;
  for (let i = 0; i < q.length; i++) {
    const w = probs[i]!;
    wmae += w * Math.abs(rawObs[i]! - q[i]!);
    weightSum += w;
  }
  const normalizedWmae = weightSum > 0 ? wmae / weightSum : 0;

  // Expected surprisal and variance under aligned reference distribution
  let expectedSurprisal = 0;
  for (let i = 0; i < q.length; i++) {
    expectedSurprisal += probs[i]! * -q[i]!;
  }
  let variance = sample.batchSigma * sample.batchSigma;
  for (let i = 0; i < q.length; i++) {
    const diff = -q[i]! - expectedSurprisal;
    variance += probs[i]! * diff * diff;
  }

  // Evaluate observed emitted token under the aligned reference model
  const emittedRefIdx = sample.referenceLogprobs.findIndex(
    (ref) => ref.token === sample.observedToken,
  );
  const emittedRefLogprob =
    emittedRefIdx >= 0 ? q[emittedRefIdx]! : MISSING_TOKEN_LOGPROB_FLOOR;
  const surprisalZ =
    Math.abs(-emittedRefLogprob - expectedSurprisal) / Math.sqrt(Math.max(variance, 1e-6));

  // Combine batch-normalized distributional discrepancy with surprisal tail z-score.
  // Under honest GPU batch noise (+/- 1 sigma) + mild temperature scaling, both terms remain small.
  // Under partial model substitution, the substituted probe spikes sharply in both terms.
  const wmaeNormalized = normalizedWmae / Math.max(sample.batchSigma, 0.02);
  return 0.65 * wmaeNormalized + 0.35 * surprisalZ;
}

/**
 * Fits a single shared effective inverse-temperature `beta` across the probe batch
 * using a robust trimmed objective (median / lower-75% mean) so a low-rate partial
 * substitution outlier cannot distort `beta` and mask itself!
 */
function fitRobustTemperatureScale(samples: readonly AlignedSampleMetrics[]): {
  readonly beta: number;
  readonly residuals: readonly number[];
} {
  let bestBeta = 1.0;
  let bestObjective = Number.POSITIVE_INFINITY;

  const evaluateObjective = (beta: number): number => {
    const res = samples.map((s) => computeAlignedResidual(s, beta)).sort((a, b) => a - b);
    // Use lower 75% trimmed mean (at least 1 sample) so 1-2 substituted outliers cannot bias beta
    const keepCount = Math.max(1, Math.floor(res.length * 0.75));
    let sum = 0;
    for (let i = 0; i < keepCount; i++) {
      sum += res[i]!;
    }
    // Slight quadratic prior toward beta = 1.0 to avoid degenerate over-scaling
    const prior = 0.08 * (beta - 1.0) * (beta - 1.0);
    return sum / keepCount + prior;
  };

  for (let step = 0; step <= TEMP_GRID_STEPS; step++) {
    const beta =
      MIN_TEMP_SCALE + ((MAX_TEMP_SCALE - MIN_TEMP_SCALE) * step) / TEMP_GRID_STEPS;
    const obj = evaluateObjective(beta);
    if (obj < bestObjective) {
      bestObjective = obj;
      bestBeta = beta;
    }
  }

  // Fine local refinement around best grid point (+/- 0.04 at 0.01 increments)
  const coarseBeta = bestBeta;
  for (let delta = -0.04; delta <= 0.041; delta += 0.01) {
    const beta = Math.min(MAX_TEMP_SCALE, Math.max(MIN_TEMP_SCALE, coarseBeta + delta));
    const obj = evaluateObjective(beta);
    if (obj < bestObjective) {
      bestObjective = obj;
      bestBeta = beta;
    }
  }

  const residuals = samples.map((s) => computeAlignedResidual(s, bestBeta));
  return {
    beta: Number(bestBeta.toFixed(4)),
    residuals,
  };
}

function buildObservedLogprobMap(
  entry: { readonly token: string; readonly logprob: number; readonly topLogprobs: readonly TopLogprobCandidate[] },
): Map<string, number> {
  const map = new Map<string, number>();
  map.set(entry.token, entry.logprob);
  for (const candidate of entry.topLogprobs) {
    const existing = map.get(candidate.token);
    if (existing === undefined || candidate.logprob > existing) {
      map.set(candidate.token, candidate.logprob);
    }
  }
  return map;
}

function evaluateSinglePromptLogprobs(
  prompt: LogprobDiagnosticPrompt,
  entry: { readonly token: string; readonly logprob: number; readonly topLogprobs: readonly TopLogprobCandidate[] },
): AlignedSampleMetrics {
  const observedMap = buildObservedLogprobMap(entry);

  // Normalize reference probabilities over anchor support
  const refWeights = prompt.referenceTopLogprobs.map((c) => Math.exp(c.logprob));
  const totalRefWeight = refWeights.reduce((acc, w) => acc + w, 0) || 1;

  // Compute probability-weighted top-k support overlap & weighted logprob drift.
  // Explicitly avoids brittle `observedToken === expectedTop1` equality so dynamic GPU
  // batch-size top-1/top-2 swaps on close margins do NOT cause false failures.
  let overlapWeight = 0;
  let weightedDiff = 0;
  for (let i = 0; i < prompt.referenceTopLogprobs.length; i++) {
    const ref = prompt.referenceTopLogprobs[i]!;
    const w = refWeights[i]! / totalRefWeight;
    const obsLp = observedMap.get(ref.token);
    if (obsLp !== undefined) {
      overlapWeight += w;
      weightedDiff += w * Math.abs(obsLp - ref.logprob);
    } else {
      weightedDiff += w * Math.abs(MISSING_TOKEN_LOGPROB_FLOOR - ref.logprob);
    }
  }

  // Evaluate primary anchor logprob against calibrated batch-variance sigma
  const primaryAnchor = prompt.referenceTopLogprobs[0]!;
  const observedPrimaryLp = observedMap.get(primaryAnchor.token) ?? MISSING_TOKEN_LOGPROB_FLOOR;
  const batchZScore =
    Math.abs(observedPrimaryLp - prompt.expectedMeanLogprob) /
    Math.max(prompt.batchVarianceSigma, 0.02);

  return {
    promptId: prompt.id,
    observedToken: entry.token,
    observedLogprob: entry.logprob,
    expectedMeanLogprob: prompt.expectedMeanLogprob,
    batchSigma: prompt.batchVarianceSigma,
    batchZScore,
    weightedLogprobDiff: weightedDiff,
    topKOverlap: overlapWeight,
    referenceLogprobs: prompt.referenceTopLogprobs,
    observedMap,
  };
}

/**
 * Track A — Logprob-Capable Upstream Authenticity Verifier.
 *
 * Implements:
 * 1. Single-Token Log-Probability Tracking (LT, arXiv:2512.03816): `max_tokens: 1`,
 *    `logprobs: true`, `top_logprobs: 20`, evaluated with dynamic GPU batch-variance
 *    tolerance (explicitly avoiding brittle exact-string `temperature=0` checks).
 * 2. API-TAIL Temperature-Aligned Surprisal Tail Detector (arXiv:2610.36801): aligns
 *    shared effective temperature across the batch with a robust estimator to catch
 *    partial/randomized model substitution without false-alarming on honest temperature diffs.
 */
export async function runLogprobTracker(
  options: LogprobTrackerOptions,
): Promise<LogprobProbeOutcome> {
  const baseline = options.baselineOverride ?? getLogprobBaseline(options.modelFamily);
  const prompts =
    options.maxProbes !== undefined && options.maxProbes > 0
      ? baseline.prompts.slice(0, options.maxProbes)
      : baseline.prompts;

  const alignedMetrics: AlignedSampleMetrics[] = [];
  let totalLatencyMs = 0;
  let lastResponse: UpstreamCompletionResponse | null = null;
  let missingLogprobsCount = 0;

  for (const prompt of prompts) {
    const response = await options.invoker.invoke({
      provider: options.provider,
      upstreamModelId: options.upstreamModelId,
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.prompt },
      ],
      maxTokens: 1,
      temperature: 0,
      logprobs: true,
      topLogprobs: 20,
      timeoutMs: options.timeoutMs ?? 15_000,
    });

    totalLatencyMs += response.latencyMs;
    lastResponse = response;

    const firstToken = response.logprobs?.[0];
    if (!firstToken) {
      missingLogprobsCount++;
      continue;
    }

    alignedMetrics.push(evaluateSinglePromptLogprobs(prompt, firstToken));
  }

  if (alignedMetrics.length === 0) {
    return {
      passed: false,
      logprobsAvailable: false,
      meanLogprobDrift: null,
      maxBatchZScore: null,
      topKOverlap: null,
      estimatedTemperatureScale: null,
      apiTailScore: null,
      apiTailAnomalyDetected: false,
      probesRun: prompts.length,
      failureReason: `Upstream ${options.provider} returned no token logprobs across ${missingLogprobsCount} Track A probe(s)`,
      samples: [],
      totalLatencyMs,
      lastResponse,
    };
  }

  const { beta, residuals } = fitRobustTemperatureScale(alignedMetrics);

  const samples: LogprobSampleTelemetry[] = alignedMetrics.map((m, idx) => ({
    promptId: m.promptId,
    observedToken: m.observedToken,
    observedLogprob: Number(m.observedLogprob.toFixed(4)),
    expectedMeanLogprob: m.expectedMeanLogprob,
    batchSigma: m.batchSigma,
    batchZScore: Number(m.batchZScore.toFixed(4)),
    topKOverlap: Number(m.topKOverlap.toFixed(4)),
    alignedSurprisalResidual: Number((residuals[idx] ?? 0).toFixed(4)),
  }));

  const meanLogprobDrift =
    alignedMetrics.reduce((acc, m) => acc + m.weightedLogprobDiff, 0) / alignedMetrics.length;
  const maxBatchZScore = Math.max(...alignedMetrics.map((m) => m.batchZScore));
  const avgTopKOverlap =
    alignedMetrics.reduce((acc, m) => acc + m.topKOverlap, 0) / alignedMetrics.length;
  const apiTailScore = Math.max(...residuals);

  const apiTailAnomalyDetected = apiTailScore > baseline.maxApiTailScore;
  const driftFailed = meanLogprobDrift > baseline.maxMeanLogprobDrift;
  const overlapFailed = avgTopKOverlap < baseline.minTopKOverlap;
  const batchZFailed = maxBatchZScore > baseline.maxBatchZScore && apiTailAnomalyDetected;

  const reasons: string[] = [];
  if (apiTailAnomalyDetected) {
    reasons.push(
      `API-TAIL surprisal tail anomaly (${apiTailScore.toFixed(2)} > ${baseline.maxApiTailScore})`,
    );
  }
  if (driftFailed) {
    reasons.push(
      `LT mean logprob drift (${meanLogprobDrift.toFixed(3)} > ${baseline.maxMeanLogprobDrift})`,
    );
  }
  if (overlapFailed) {
    reasons.push(
      `Top-20 logprob support overlap too low (${avgTopKOverlap.toFixed(2)} < ${baseline.minTopKOverlap})`,
    );
  }
  if (batchZFailed && reasons.length === 0) {
    reasons.push(
      `Batch-variance z-score exceeded bound (${maxBatchZScore.toFixed(2)} > ${baseline.maxBatchZScore})`,
    );
  }

  const passed = !apiTailAnomalyDetected && !driftFailed && !overlapFailed && !batchZFailed;

  return {
    passed,
    logprobsAvailable: true,
    meanLogprobDrift: Number(meanLogprobDrift.toFixed(4)),
    maxBatchZScore: Number(maxBatchZScore.toFixed(4)),
    topKOverlap: Number(avgTopKOverlap.toFixed(4)),
    estimatedTemperatureScale: beta,
    apiTailScore: Number(apiTailScore.toFixed(4)),
    apiTailAnomalyDetected,
    probesRun: prompts.length,
    failureReason: passed ? null : reasons.join('; '),
    samples,
    totalLatencyMs,
    lastResponse,
  };
}
