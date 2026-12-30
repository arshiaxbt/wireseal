// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import {
  areModelDateTagsCompatible,
  normalizeModelVersionSeparators,
  parseModelRevision,
  tokenizeModelSlugPreservingVersions,
} from '../model-identity.js';

describe('model-identity canonicalizer', () => {
  it('normalizes dot-separated numeric versions to hyphens without merging distinct digits', () => {
    expect(normalizeModelVersionSeparators('deepseek-v4.1-flash')).toBe('deepseek-v4-1-flash');
    expect(normalizeModelVersionSeparators('nemotron-3.5-lightning')).toBe(
      'nemotron-3-5-lightning',
    );
    expect(normalizeModelVersionSeparators('qwen-2.5.1-coder')).toBe('qwen-2-5-1-coder');
    expect(normalizeModelVersionSeparators('glm-5.3')).not.toBe('glm-53');
    expect(normalizeModelVersionSeparators('deepseek-v4.1-flash')).not.toBe(
      normalizeModelVersionSeparators('deepseek-v4.2-flash'),
    );
  });

  it('parses MMDD, YYMMDD, YYYYMMDD, and YYYY-MM-DD snapshots consistently', () => {
    expect(parseModelRevision('deepseek-v4.1-flash-1214-free')).toEqual({
      base: 'deepseek-v4-1-flash',
      date: { year: null, mmdd: '1214' },
    });
    expect(parseModelRevision('deepseek-v4-1-flash-261214')).toEqual({
      base: 'deepseek-v4-1-flash',
      date: { year: '2026', mmdd: '1214' },
    });
    expect(parseModelRevision('deepseek-v4-1-flash-20261214')).toEqual({
      base: 'deepseek-v4-1-flash',
      date: { year: '2026', mmdd: '1214' },
    });
    expect(parseModelRevision('deepseek-v4.1-flash-2026-12-14-instruct')).toEqual({
      base: 'deepseek-v4-1-flash',
      date: { year: '2026', mmdd: '1214' },
    });
    // MM-YYYY tags like cohere/command-a-plus-05-2026 remain intact
    expect(parseModelRevision('command-a-plus-05-2026')).toEqual({
      base: 'command-a-plus-05-2026',
      date: null,
    });
  });

  it('keeps impossible calendar suffixes as identity tokens, including non-leap February 29', () => {
    for (const suffix of ['0230', '0431', '250229', '20260229', '2026-09-31', '0001', '1301']) {
      expect(parseModelRevision(`model-${suffix}-fp8`)).toEqual({ base: `model-${suffix}`, date: null });
    }
    for (const suffix of ['0229', '240229', '20000229', '2028-02-29']) {
      expect(parseModelRevision(`model-${suffix}`).date?.mmdd).toBe('0229');
    }
  });

  it('accepts compatible snapshot dates and rejects conflicting dates or years', () => {
    const mmdd1214 = { year: null, mmdd: '1214' };
    const yymmdd261214 = { year: '2026', mmdd: '1214' };
    const yyyymmdd251214 = { year: '2025', mmdd: '1214' };
    const mmdd1017 = { year: null, mmdd: '1017' };

    expect(areModelDateTagsCompatible(mmdd1214, yymmdd261214)).toBe(true);
    expect(areModelDateTagsCompatible(null, yymmdd261214)).toBe(true);
    expect(areModelDateTagsCompatible(mmdd1214, null)).toBe(true);
    expect(areModelDateTagsCompatible(mmdd1214, mmdd1017)).toBe(false);
    expect(areModelDateTagsCompatible(yymmdd261214, yyyymmdd251214)).toBe(false);
  });

  it('preserves numeric version component order when tokenizing for reordering', () => {
    expect(tokenizeModelSlugPreservingVersions('glm-5.3')).toEqual(['glm', '5.3']);
    expect(tokenizeModelSlugPreservingVersions('glm-3.5')).toEqual(['glm', '3.5']);
    expect(tokenizeModelSlugPreservingVersions('nemotron-3.5-lightning')).toEqual([
      'nemotron',
      '3.5',
      'lightning',
    ]);
    expect(tokenizeModelSlugPreservingVersions('nemotron-3-5-lightning')).toEqual([
      'nemotron',
      '3.5',
      'lightning',
    ]);
    expect(tokenizeModelSlugPreservingVersions('nemotron-lightning-5.3-30b-a3b')).toEqual([
      'nemotron',
      'lightning',
      '5.3',
      '30b',
      'a3b',
    ]);
    expect(tokenizeModelSlugPreservingVersions('deepseek-v4-1-flash')).toEqual([
      'deepseek',
      'v4.1',
      'flash',
    ]);
  });
});
