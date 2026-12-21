// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { runBehavioralProbe, runNeedleRecallProbe } from '../probes/behavioral-probe.js';
import type { UpstreamCompletionRequest, UpstreamInvoker } from '../types.js';
import { makeMockResponse } from './test-helpers.js';

function createAuthenticBehavioralInvoker(options: {
  readonly truncateContext?: boolean;
  readonly flipStabilityChoices?: boolean;
  readonly degradeLlmmap?: boolean;
  readonly captureRequests?: UpstreamCompletionRequest[];
} = {}): UpstreamInvoker {
  let sgCallCount = 0;

  return {
    async invoke(req) {
      options.captureRequests?.push(req);
      const userText = req.messages.find((m) => m.role === 'user')?.content ?? '';

      // Long-context needle recall probe
      if (userText.includes('AUDIT CANARY RECORD')) {
        if (options.truncateContext) {
          return makeMockResponse({
            text: 'I cannot find any passcode in the provided text.',
            modelServed: req.upstreamModelId,
          });
        }
        const match = userText.match(/WSL-NEEDLE-[A-F0-9]+/);
        return makeMockResponse({
          text: match ? match[0] : 'MISSING',
          modelServed: req.upstreamModelId,
        });
      }

      // Forced-choice Stability Gap probes
      if (userText.includes('A)') && userText.includes('B)') && userText.includes('C)')) {
        sgCallCount++;
        if (options.flipStabilityChoices) {
          // Simulate INT4 quantization instability: flip answers between paraphrase A and B
          return makeMockResponse({
            text: sgCallCount % 2 === 0 ? 'D' : 'A',
            modelServed: req.upstreamModelId,
          });
        }
        if (userText.includes('inclusion proof')) return makeMockResponse({ text: 'B', modelServed: req.upstreamModelId });
        if (userText.includes('0x00')) return makeMockResponse({ text: 'C', modelServed: req.upstreamModelId });
        if (userText.includes('ZDR')) return makeMockResponse({ text: 'A', modelServed: req.upstreamModelId });
      }

      // LLMmap behavioral slots
      if (options.degradeLlmmap) {
        return makeMockResponse({ text: 'hi', modelServed: req.upstreamModelId });
      }
      if (/sum.*parity|parity.*sum/i.test(userText)) {
        return makeMockResponse({
          text: '{"sum": 43, "parity": "odd"}',
          modelServed: req.upstreamModelId,
        });
      }
      if (/merkle/i.test(userText)) {
        return makeMockResponse({
          text: '- Append-only Merkle tree structure\n- Ed25519 signed checkpoints\n- Public inclusion proofs',
          modelServed: req.upstreamModelId,
        });
      }
      if (/\[\s*1\s*,\s*2\s*,\s*3\s*\]|1\*1/.test(userText)) {
        return makeMockResponse({
          text: 'The expression evaluates to 14.',
          modelServed: req.upstreamModelId,
        });
      }
      if (/SNI/i.test(userText)) {
        return makeMockResponse({
          text: 'No, standard TLS 1.3 sends the SNI extension in plaintext during the ClientHello handshake unless ECH is enabled.',
          modelServed: req.upstreamModelId,
        });
      }

      return makeMockResponse({ text: 'Unexpected prompt', modelServed: req.upstreamModelId });
    },
  };
}

describe('Track B — Behavioral Probe (LLMmap, Stability Gap, Long-Context Needle Recall)', () => {
  it('passes authentic Groq responses, rotates paraphrased LLMmap queries, and NEVER sends logprobs=true', async () => {
    const reqSeed0: UpstreamCompletionRequest[] = [];
    const reqSeed1: UpstreamCompletionRequest[] = [];

    const outcome0 = await runBehavioralProbe({
      provider: 'groq',
      upstreamModelId: 'openai/gpt-oss-120b',
      invoker: createAuthenticBehavioralInvoker({ captureRequests: reqSeed0 }),
      rotationSeed: 0,
      includeNeedleProbe: true,
      needleHaystackChars: 2400,
    });

    const outcome1 = await runBehavioralProbe({
      provider: 'groq',
      upstreamModelId: 'openai/gpt-oss-120b',
      invoker: createAuthenticBehavioralInvoker({ captureRequests: reqSeed1 }),
      rotationSeed: 1,
      includeNeedleProbe: true,
      needleHaystackChars: 2400,
    });

    expect(outcome0.passed).toBe(true);
    expect(outcome0.llmmapScore).toBe(1);
    expect(outcome0.stabilityScore).toBe(1);
    expect(outcome0.flipRate).toBe(0);
    expect(outcome0.needleRecallScore).toBe(1);
    expect(outcome0.behavioralScore).toBe(1);
    expect(outcome0.failureReason).toBeNull();

    // Critical Groq contract: logprobs must NEVER be true
    for (const req of [...reqSeed0, ...reqSeed1]) {
      expect(req.logprobs).not.toBe(true);
    }

    // Paraphrase rotation check: different rotationSeed picks different prompt wording
    const firstPromptSeed0 = reqSeed0[0]!.messages.find((m) => m.role === 'user')?.content;
    const firstPromptSeed1 = reqSeed1[0]!.messages.find((m) => m.role === 'user')?.content;
    expect(firstPromptSeed0).not.toBe(firstPromptSeed1);
    expect(outcome1.passed).toBe(true);
  });

  it('catches INT4 quantization Stability Gap decision flip-rate degradation', async () => {
    const outcome = await runBehavioralProbe({
      provider: 'groq',
      upstreamModelId: 'openai/gpt-oss-120b',
      invoker: createAuthenticBehavioralInvoker({ flipStabilityChoices: true }),
      includeNeedleProbe: false,
    });

    expect(outcome.passed).toBe(false);
    expect(outcome.flipRate).toBeGreaterThan(0.5);
    expect(outcome.stabilityScore).toBeLessThan(0.5);
    expect(outcome.failureReason).toMatch(/Stability Gap/);
  });

  it('catches LLMmap behavioral substitution when a cheap model fails structural constraints', async () => {
    const outcome = await runBehavioralProbe({
      provider: 'google-ai-studio',
      upstreamModelId: 'gemini-4-hydrogen',
      invoker: createAuthenticBehavioralInvoker({ degradeLlmmap: true }),
      includeNeedleProbe: false,
    });

    expect(outcome.passed).toBe(false);
    expect(outcome.llmmapScore).toBe(0);
    expect(outcome.failureReason).toMatch(/LLMmap/);
  });

  it('catches silent context-window truncation via long-context needle recall failure', async () => {
    const needle = await runNeedleRecallProbe({
      provider: 'openrouter',
      upstreamModelId: 'nvidia/nemotron-3.5-super-vl:free',
      invoker: createAuthenticBehavioralInvoker({ truncateContext: true }),
      haystackChars: 3000,
      depthRatio: 0.2,
    });

    expect(needle.passed).toBe(false);
    expect(needle.score).toBe(0);

    const fullOutcome = await runBehavioralProbe({
      provider: 'openrouter',
      upstreamModelId: 'nvidia/nemotron-3.5-super-vl:free',
      invoker: createAuthenticBehavioralInvoker({ truncateContext: true }),
      includeNeedleProbe: true,
      needleHaystackChars: 2400,
    });

    expect(fullOutcome.passed).toBe(false);
    expect(fullOutcome.needleRecallScore).toBe(0);
    expect(fullOutcome.failureReason).toMatch(/needle recall failed/i);
  });
});
