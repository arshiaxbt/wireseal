// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { detectSilentModelFallback } from '../probes/baselines.js';

describe('detectSilentModelFallback normalization', () => {
  it.each(['20260229', '0431', '1017-1214'])('keeps a non-snapshot or duplicate suffix %s in the model identity', (suffix) => {
    expect(detectSilentModelFallback('deepseek-v4.1-flash', `deepseek-v4-1-flash-${suffix}`)).toBe(true);
  });

  it('accepts OrcaRouter dot/hyphen and MMDD/YYMMDD equivalent snapshots', () => {
    expect(
      detectSilentModelFallback(
        'deepseek/deepseek-v4.1-flash-1214-free',
        'deepseek-v4-1-flash-261214',
      ),
    ).toBe(false);
    expect(
      detectSilentModelFallback(
        'deepseek/deepseek-v4.1-flash-1214',
        'deepseek-v4-1-flash-2026-12-14',
      ),
    ).toBe(false);
  });

  it('catches conflicting dates and all real BlockRun cross-model silent swaps', () => {
    expect(
      detectSilentModelFallback(
        'deepseek/deepseek-v4.1-flash-1214-free',
        'deepseek-v4-1-flash-1017',
      ),
    ).toBe(true);
    expect(
      detectSilentModelFallback(
        'nvidia/nemotron-3-ultra-550b',
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
      ),
    ).toBe(true);
    expect(
      detectSilentModelFallback(
        'thinkingmachines/inkling-2-small',
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
      ),
    ).toBe(true);
    expect(
      detectSilentModelFallback(
        'stepfun/step-5-preview',
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
      ),
    ).toBe(true);
    expect(
      detectSilentModelFallback(
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
        'nvidia/nemotron-3-super-120b',
      ),
    ).toBe(true);
    expect(
      detectSilentModelFallback(
        'deepseek/deepseek-v4.1-flash-1214-free',
        'deepseek-v4-1-flash-261214-mini',
      ),
    ).toBe(true);
    // Finding #1: transposed numeric version digits MUST be caught
    expect(
      detectSilentModelFallback('z-ai/glm-5.3', 'z-ai/glm-3.5'),
    ).toBe(true);
    expect(
      detectSilentModelFallback(
        'nvidia/nemotron-3.5-lightning',
        'FW-Nemotron-Lightning-5.3-30B-A3B',
      ),
    ).toBe(true);
    // Finding #3: arbitrary suffixes after stripping `preview` MUST be caught
    expect(
      detectSilentModelFallback('stepfun/step-5-preview', 'step-5.1'),
    ).toBe(true);
    expect(
      detectSilentModelFallback('stepfun/step-5-preview', 'step-5-pro'),
    ).toBe(true);
  });
});
