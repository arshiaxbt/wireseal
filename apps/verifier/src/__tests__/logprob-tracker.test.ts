// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  getLogprobBaseline,
  getModelFingerprintProfile,
  SINGLE_TOKEN_FINGERPRINT_PROMPTS,
  type ModelLogprobBaseline,
} from '../probes/baselines.js';
import { runLogprobTracker } from '../probes/logprob-tracker.js';
import type { UpstreamCompletionRequest, UpstreamInvoker } from '../types.js';
import { makeMockResponse } from './test-helpers.js';

function scaleLogprobs(
  entries: readonly { token: string; logprob: number }[],
  beta: number,
  jitter: number[] = [],
): { token: string; logprob: number }[] {
  const scaled = entries.map((e, i) => e.logprob * beta + (jitter[i] ?? 0));
  const maxVal = Math.max(...scaled);
  const lse = maxVal + Math.log(scaled.reduce((acc, v) => acc + Math.exp(v - maxVal), 0));
  return entries.map((e, i) => ({
    token: e.token,
    logprob: scaled[i]! - lse,
  }));
}

describe('Track A — Log-Probability Tracking (LT) & API-TAIL Detector', () => {
  it('passes cleanly under realistic dynamic GPU batch-variance noise and sends max_tokens=1, top_logprobs=20', async () => {
    const baseline = getLogprobBaseline('intellect-4');
    const seenRequests: UpstreamCompletionRequest[] = [];

    const invoker: UpstreamInvoker = {
      async invoke(req) {
        seenRequests.push(req);
        const promptIdx = seenRequests.length - 1;
        const promptSpec = baseline.prompts[promptIdx]!;
        // Simulate +/- 0.04 nat realistic vLLM/SGLang dynamic batch jitter
        const jitter = [0.035, -0.04, 0.02, -0.03];
        const noisyTop = promptSpec.referenceTopLogprobs.map((c, idx) => ({
          token: c.token,
          logprob: Math.min(-0.001, c.logprob + (jitter[idx] ?? 0) * (promptIdx % 2 === 0 ? 1 : -1)),
        }));
        const top1 = noisyTop[0]!;

        return makeMockResponse({
          text: top1.token,
          modelServed: 'prime-intellect/intellect-4:free',
          logprobs: [
            {
              token: top1.token,
              logprob: top1.logprob,
              topLogprobs: noisyTop,
            },
          ],
          latencyMs: 65,
        });
      },
    };

    const outcome = await runLogprobTracker({
      provider: 'openrouter',
      upstreamModelId: 'prime-intellect/intellect-4:free',
      modelFamily: 'intellect-4',
      invoker,
    });

    expect(seenRequests).toHaveLength(baseline.prompts.length);
    for (const req of seenRequests) {
      expect(req.maxTokens).toBe(1);
      expect(req.logprobs).toBe(true);
      expect(req.topLogprobs).toBe(20);
    }

    expect(outcome.passed).toBe(true);
    expect(outcome.logprobsAvailable).toBe(true);
    expect(outcome.verificationTrack).toBe('track-a-djs-logprob');
    expect(outcome.calibrationSource).toBe('anchor-prior');
    expect(outcome.meanJsDivergence).not.toBeNull();
    expect(outcome.meanJsDivergence!).toBeLessThan(0.05);
    expect(outcome.apiTailAnomalyDetected).toBe(false);
    expect(outcome.failureReason).toBeNull();
    expect(outcome.meanLogprobDrift).toBeLessThan(0.1);
    expect(outcome.topKOverlap).toBeGreaterThan(0.95);
  });

  it('does NOT false-alarm on close-margin top-1 string flips caused by GPU batch nondeterminism (avoids naive temp=0 matching)', async () => {
    const closeMarginBaseline: ModelLogprobBaseline = {
      modelFamily: 'intellect-4',
      verificationTrack: 'track-a-djs-logprob',
      calibrationSource: 'anchor-prior',
      maxJsDivergence: 0.32,
      maxMeanLogprobDrift: 0.35,
      maxBatchZScore: 3.5,
      minTopKOverlap: 0.72,
      maxApiTailScore: 3.8,
      prompts: [
        {
          id: 'close-margin-1',
          system: 'Single token only.',
          prompt: 'Pick alpha or beta:',
          calibrationSource: 'anchor-prior',
          expectedTokenDistribution: {
            ' alpha': 0.506,
            ' beta': 0.491,
            ' gamma': 0.003,
          },
          acceptableTokens: ['alpha', 'beta'],
          referenceTopLogprobs: [
            { token: ' alpha', logprob: -0.68 },
            { token: ' beta', logprob: -0.71 },
            { token: ' gamma', logprob: -4.2 },
          ],
          expectedMeanLogprob: -0.68,
          batchVarianceSigma: 0.08,
        },
        {
          id: 'close-margin-2',
          system: 'Single token only.',
          prompt: 'Pick yes or no:',
          calibrationSource: 'anchor-prior',
          expectedTokenDistribution: {
            ' yes': 0.517,
            ' no': 0.481,
            ' maybe': 0.002,
          },
          acceptableTokens: ['yes', 'no'],
          referenceTopLogprobs: [
            { token: ' yes', logprob: -0.66 },
            { token: ' no', logprob: -0.73 },
            { token: ' maybe', logprob: -4.4 },
          ],
          expectedMeanLogprob: -0.66,
          batchVarianceSigma: 0.08,
        },
      ],
    };

    let callIdx = 0;
    const invoker: UpstreamInvoker = {
      async invoke() {
        const p = closeMarginBaseline.prompts[callIdx++]!;
        // Flip top-1 string to the 2nd candidate with tiny batch-variance perturbation!
        const swappedTop = [
          { token: p.referenceTopLogprobs[1]!.token, logprob: -0.69 },
          { token: p.referenceTopLogprobs[0]!.token, logprob: -0.7 },
          { token: p.referenceTopLogprobs[2]!.token, logprob: -4.25 },
        ];
        return makeMockResponse({
          text: swappedTop[0]!.token, // Different top-1 string from golden!
          logprobs: [
            {
              token: swappedTop[0]!.token,
              logprob: swappedTop[0]!.logprob,
              topLogprobs: swappedTop,
            },
          ],
        });
      },
    };

    const outcome = await runLogprobTracker({
      provider: 'openrouter',
      upstreamModelId: 'prime-intellect/intellect-4:free',
      modelFamily: 'intellect-4',
      baselineOverride: closeMarginBaseline,
      invoker,
    });

    expect(outcome.passed).toBe(true);
    expect(outcome.samples[0]?.observedToken).toBe(' beta');
    expect(outcome.apiTailAnomalyDetected).toBe(false);
    expect(outcome.meanLogprobDrift).toBeLessThan(0.05);
  });

  it('tolerates honest mild provider effective-temperature scaling via API-TAIL alignment', async () => {
    const baseline = getLogprobBaseline('intellect-4');
    let idx = 0;

    const invoker: UpstreamInvoker = {
      async invoke() {
        const prompt = baseline.prompts[idx++]!;
        // Honest provider scaling logits by beta = 0.85 (slightly warmer effective temp)
        const scaled = scaleLogprobs(prompt.referenceTopLogprobs, 0.85, [0.01, -0.01, 0.01, -0.01]);
        return makeMockResponse({
          text: scaled[0]!.token,
          modelServed: 'prime-intellect/intellect-4:free',
          logprobs: [
            {
              token: scaled[0]!.token,
              logprob: scaled[0]!.logprob,
              topLogprobs: scaled,
            },
          ],
        });
      },
    };

    const outcome = await runLogprobTracker({
      provider: 'openrouter',
      upstreamModelId: 'prime-intellect/intellect-4:free',
      modelFamily: 'intellect-4',
      invoker,
    });

    expect(outcome.passed).toBe(true);
    expect(outcome.estimatedTemperatureScale).toBeGreaterThan(0.7);
    expect(outcome.estimatedTemperatureScale).toBeLessThan(1.0);
    expect(outcome.apiTailAnomalyDetected).toBe(false);
  });

  it('catches global model substitution / INT4 quantization drift via LT drift & top-k mismatch', async () => {
    const baseline = getLogprobBaseline('intellect-4');

    const invoker: UpstreamInvoker = {
      async invoke() {
        // Fake tiny substitute model assigning completely drifted probabilities and wrong tokens
        const fakeTop = [
          { token: ' unknown', logprob: -0.45 },
          { token: ' maybe', logprob: -1.3 },
          { token: ' sorry', logprob: -2.1 },
        ];
        return makeMockResponse({
          text: ' unknown',
          logprobs: [
            {
              token: fakeTop[0]!.token,
              logprob: fakeTop[0]!.logprob,
              topLogprobs: fakeTop,
            },
          ],
        });
      },
    };

    const outcome = await runLogprobTracker({
      provider: 'openrouter',
      upstreamModelId: 'prime-intellect/intellect-4:free',
      modelFamily: 'intellect-4',
      invoker,
    });

    expect(outcome.passed).toBe(false);
    expect(outcome.meanJsDivergence).toBe(1);
    expect(outcome.apiTailAnomalyDetected).toBe(true);
    expect(outcome.meanLogprobDrift).toBeGreaterThan(2.0);
    expect(outcome.topKOverlap).toBe(0);
    expect(outcome.failureReason).toMatch(/D_JS|API-TAIL|LT mean logprob drift/);
  });

  it('catches low-rate partial/randomized substitution (1 of 6 probes swapped) via API-TAIL tail detector', async () => {
    const baseline = getLogprobBaseline('intellect-4');
    let callIdx = 0;

    const invoker: UpstreamInvoker = {
      async invoke() {
        const prompt = baseline.prompts[callIdx]!;
        const isSubstituted = callIdx === 5; // Only the 6th probe is secretly routed to a cheap substitute!
        callIdx++;

        if (isSubstituted) {
          // Cheap model still puts true token in top-20, but with heavily degraded probability
          const degraded = [
            { token: ' UDP', logprob: -0.28 },
            { token: ' HTTP', logprob: -1.6 },
            { token: prompt.referenceTopLogprobs[0]!.token, logprob: -2.9 },
          ];
          return makeMockResponse({
            text: ' UDP',
            logprobs: [
              {
                token: degraded[0]!.token,
                logprob: degraded[0]!.logprob,
                topLogprobs: degraded,
              },
            ],
          });
        }

        const honest = prompt.referenceTopLogprobs;
        return makeMockResponse({
          text: honest[0]!.token,
          logprobs: [
            {
              token: honest[0]!.token,
              logprob: honest[0]!.logprob,
              topLogprobs: honest,
            },
          ],
        });
      },
    };

    const outcome = await runLogprobTracker({
      provider: 'openrouter',
      upstreamModelId: 'prime-intellect/intellect-4:free',
      modelFamily: 'intellect-4',
      invoker,
    });

    expect(outcome.passed).toBe(false);
    expect(outcome.apiTailAnomalyDetected).toBe(true);
    expect(outcome.apiTailScore).toBeGreaterThan(baseline.maxApiTailScore);
    expect(outcome.failureReason).toMatch(/API-TAIL/);
  });

  it('fails gracefully with logprobsAvailable=false when an upstream strips logprobs', async () => {
    const invoker: UpstreamInvoker = {
      async invoke() {
        return makeMockResponse({ text: ' 23', logprobs: null });
      },
    };

    const outcome = await runLogprobTracker({
      provider: 'openrouter',
      upstreamModelId: 'prime-intellect/intellect-4:free',
      modelFamily: 'intellect-4',
      maxProbes: 2,
      invoker,
    });

    expect(outcome.passed).toBe(false);
    expect(outcome.logprobsAvailable).toBe(false);
    expect(outcome.meanJsDivergence).toBeNull();
    expect(outcome.failureReason).toMatch(/no token logprobs/i);
  });

  it('replaces dummy universal -0.14 baselines with normalized anchor-prior distributions and tags Track A D_JS vs Track B behavioral/tool cleanly', () => {
    for (const prompt of SINGLE_TOKEN_FINGERPRINT_PROMPTS) {
      expect(prompt.calibrationSource).toBe('anchor-prior');
      expect(prompt.expectedMeanLogprob).not.toBe(-0.14);
      const sum = Object.values(prompt.expectedTokenDistribution).reduce((a, b) => a + b, 0);
      expect(sum).toBeCloseTo(1, 5);
    }

    const trackA = getModelFingerprintProfile('intellect-4', true);
    expect(trackA.probeTrack).toBe('track-a-logprob');
    expect(trackA.verificationTrack).toBe('track-a-djs-logprob');
    expect(trackA.maxJsDivergence).toBeGreaterThan(0);

    const trackB = getModelFingerprintProfile('gemma-4', false);
    expect(trackB.probeTrack).toBe('track-b-behavioral');
    expect(trackB.verificationTrack).toBe('track-b-behavioral-tool');
    expect(trackB.maxJsDivergence).toBeNull();
    expect(trackB.toolChallenge.expectedToolName).toBe('wireseal_attest_echo');
  });
});
