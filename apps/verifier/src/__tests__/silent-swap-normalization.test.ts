// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { detectSilentModelFallback } from '../probes/baselines.js';

describe('detectSilentModelFallback normalization', () => {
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
  });
});
