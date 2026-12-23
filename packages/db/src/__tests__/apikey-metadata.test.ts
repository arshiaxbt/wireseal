// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  API_KEY_SCOPE_PRESETS,
  getApiKeyAllowedModels,
  getApiKeyScopePreset,
  isApiKeyCacheEnabled,
  isApiKeyCompactEnabled,
  isApiKeyRedactEnabled,
  isApiKeyZdrOnly,
  isModelAllowedForApiKeyMetadata,
  parseApiKeyMetadata,
  serializeApiKeyMetadata,
  type ApiKeyMetadata,
  type ApiKeyScopePreset,
} from '../index.js';

describe('V5.0 Scoped Virtual API Key Metadata Helpers (Zero DB Migration)', () => {
  it('handles null, undefined, empty, malformed JSON, arrays, and primitives safely', () => {
    for (const bad of [null, undefined, '', 'not-json', '[]', '"str"', '42', 'true']) {
      expect(parseApiKeyMetadata(bad)).toEqual({});
      expect(isApiKeyZdrOnly(bad)).toBe(false);
      expect(isApiKeyRedactEnabled(bad)).toBe(false);
      expect(isApiKeyCompactEnabled(bad)).toBe(false);
      expect(isApiKeyCacheEnabled(bad)).toBe(false);
      expect(getApiKeyAllowedModels(bad)).toEqual([]);
      expect(getApiKeyScopePreset(bad)).toBe('all');
      expect(isModelAllowedForApiKeyMetadata(bad, 'google/gemini-helium')).toBe(true);
    }

    expect(API_KEY_SCOPE_PRESETS).toEqual(['all', 'zdr', 'fast', 'flagship', 'custom']);
  });

  it('round-trips V5.0 metadata flags and accepts both serialized JSON and parsed objects', () => {
    const meta: ApiKeyMetadata = {
      zdrOnly: true,
      redactSecrets: true,
      compactContext: true,
      cacheEnabled: true,
      scopePreset: 'custom',
      allowedModels: ['z-ai/glm-5.3:free', ' qwen/qwen3.8-27b ', 'z-ai/glm-5.3:free', ''],
    };
    const serialized = serializeApiKeyMetadata(meta);

    expect(parseApiKeyMetadata(serialized)).toEqual(meta);
    expect(parseApiKeyMetadata(meta)).toEqual(meta);

    for (const input of [serialized, meta] as const) {
      expect(isApiKeyZdrOnly(input)).toBe(true);
      expect(isApiKeyRedactEnabled(input)).toBe(true);
      expect(isApiKeyCompactEnabled(input)).toBe(true);
      expect(isApiKeyCacheEnabled(input)).toBe(true);
      expect(getApiKeyScopePreset(input)).toBe('custom');
      expect(getApiKeyAllowedModels(input)).toEqual(['z-ai/glm-5.3:free', 'qwen/qwen3.8-27b']);
    }

    // Non-string array entries in allowedModels are ignored safely
    const dirtyJson = JSON.stringify({
      allowedModels: ['google/gemini-helium', 123, null, false, '  ', 'z-ai/glm-5.3:free'],
    });
    expect(getApiKeyAllowedModels(dirtyJson)).toEqual([
      'google/gemini-helium',
      'z-ai/glm-5.3:free',
    ]);
  });

  it('resolves explicit scope presets and preserves legacy V3/V4 metadata inference', () => {
    const presets: readonly ApiKeyScopePreset[] = ['all', 'zdr', 'fast', 'flagship', 'custom'];
    for (const preset of presets) {
      expect(getApiKeyScopePreset(serializeApiKeyMetadata({ scopePreset: preset }))).toBe(preset);
    }

    // Legacy keys without explicit scopePreset
    expect(getApiKeyScopePreset({ zdrOnly: true })).toBe('zdr');
    expect(getApiKeyScopePreset({ noTrainingOnly: true })).toBe('zdr');
    expect(getApiKeyScopePreset({ allowedModels: ['google/gemini-helium'] })).toBe('custom');
    expect(getApiKeyScopePreset({ zdrOnly: false })).toBe('all');
    expect(getApiKeyScopePreset(JSON.stringify({ scopePreset: 'invalid-preset' }))).toBe('all');

    // scopePreset: 'zdr' enforces isApiKeyZdrOnly even without zdrOnly boolean
    expect(isApiKeyZdrOnly({ scopePreset: 'zdr' })).toBe(true);
    expect(isApiKeyZdrOnly({ noTrainingOnly: true })).toBe(true);
  });

  it('enforces model scope authorization fail-closed across all 5 presets and ZDR combinations', () => {
    // Reject blank canonical model IDs regardless of preset
    expect(isModelAllowedForApiKeyMetadata(null, '')).toBe(false);
    expect(isModelAllowedForApiKeyMetadata({ scopePreset: 'all' }, '   ')).toBe(false);

    // 1. Preset: 'all'
    expect(isModelAllowedForApiKeyMetadata({ scopePreset: 'all' }, 'google/gemini-helium')).toBe(
      true,
    );
    expect(
      isModelAllowedForApiKeyMetadata(
        { scopePreset: 'all', zdrOnly: true },
        'google/gemini-helium',
        { isZdr: false },
      ),
    ).toBe(false);
    expect(
      isModelAllowedForApiKeyMetadata(
        { scopePreset: 'all', zdrOnly: true },
        'z-ai/glm-5.3:free',
        { isZdr: true },
      ),
    ).toBe(true);

    // 2. Preset: 'zdr' (fail-closed when isZdr is false or omitted)
    const zdrMeta = serializeApiKeyMetadata({ scopePreset: 'zdr' });
    expect(isModelAllowedForApiKeyMetadata(zdrMeta, 'z-ai/glm-5.3:free', { isZdr: true })).toBe(
      true,
    );
    expect(isModelAllowedForApiKeyMetadata(zdrMeta, 'google/gemini-helium', { isZdr: false })).toBe(
      false,
    );
    expect(isModelAllowedForApiKeyMetadata(zdrMeta, 'z-ai/glm-5.3:free')).toBe(false);

    // 3. Preset: 'fast' (category === 'fast' OR isSubagent === true)
    const fastMeta = serializeApiKeyMetadata({ scopePreset: 'fast' });
    expect(
      isModelAllowedForApiKeyMetadata(fastMeta, 'qwen/qwen3.8-27b', { category: 'fast' }),
    ).toBe(true);
    expect(
      isModelAllowedForApiKeyMetadata(fastMeta, 'scaledown/toolcall:free', {
        isSubagent: true,
        category: 'coding',
      }),
    ).toBe(true);
    expect(
      isModelAllowedForApiKeyMetadata(fastMeta, 'google/gemini-helium', {
        isFlagship: true,
        isSubagent: false,
        category: 'reasoning',
      }),
    ).toBe(false);
    expect(isModelAllowedForApiKeyMetadata(fastMeta, 'qwen/qwen3.8-27b')).toBe(false);

    // Fast + ZDR combined
    const fastZdrMeta = serializeApiKeyMetadata({ scopePreset: 'fast', zdrOnly: true });
    expect(
      isModelAllowedForApiKeyMetadata(fastZdrMeta, 'qwen/qwen3.8-27b', {
        category: 'fast',
        isZdr: true,
      }),
    ).toBe(true);
    expect(
      isModelAllowedForApiKeyMetadata(fastZdrMeta, 'google/gemini-3.8-flash', {
        category: 'fast',
        isZdr: false,
      }),
    ).toBe(false);

    // 4. Preset: 'flagship'
    const flagshipMeta = serializeApiKeyMetadata({ scopePreset: 'flagship' });
    expect(
      isModelAllowedForApiKeyMetadata(flagshipMeta, 'google/gemini-helium', { isFlagship: true }),
    ).toBe(true);
    expect(
      isModelAllowedForApiKeyMetadata(flagshipMeta, 'qwen/qwen3.8-27b', {
        isFlagship: false,
        isSubagent: true,
        category: 'fast',
      }),
    ).toBe(false);
    expect(isModelAllowedForApiKeyMetadata(flagshipMeta, 'google/gemini-helium')).toBe(false);

    // Flagship + ZDR combined
    const flagshipZdrMeta = serializeApiKeyMetadata({ scopePreset: 'flagship', zdrOnly: true });
    expect(
      isModelAllowedForApiKeyMetadata(flagshipZdrMeta, 'z-ai/glm-5.3:free', {
        isFlagship: true,
        isZdr: true,
      }),
    ).toBe(true);
    expect(
      isModelAllowedForApiKeyMetadata(flagshipZdrMeta, 'google/gemini-helium', {
        isFlagship: true,
        isZdr: false,
      }),
    ).toBe(false);

    // 5. Preset: 'custom' (explicit allowlist, fail-closed on empty/missing allowlist)
    expect(
      isModelAllowedForApiKeyMetadata({ scopePreset: 'custom' }, 'google/gemini-helium'),
    ).toBe(false);
    expect(
      isModelAllowedForApiKeyMetadata(
        { scopePreset: 'custom', allowedModels: [] },
        'google/gemini-helium',
      ),
    ).toBe(false);

    const customMeta = serializeApiKeyMetadata({
      scopePreset: 'custom',
      allowedModels: ['google/gemini-helium', 'z-ai/glm-5.3:free'],
    });
    expect(isModelAllowedForApiKeyMetadata(customMeta, 'google/gemini-helium')).toBe(true);
    expect(isModelAllowedForApiKeyMetadata(customMeta, 'z-ai/glm-5.3:free')).toBe(true);
    expect(isModelAllowedForApiKeyMetadata(customMeta, 'qwen/qwen3.8-27b')).toBe(false);

    // Custom allowlist + ZDR lock enforces BOTH constraints
    const customZdrMeta = serializeApiKeyMetadata({
      scopePreset: 'custom',
      zdrOnly: true,
      allowedModels: ['google/gemini-helium', 'z-ai/glm-5.3:free'],
    });
    expect(
      isModelAllowedForApiKeyMetadata(customZdrMeta, 'z-ai/glm-5.3:free', { isZdr: true }),
    ).toBe(true);
    expect(
      isModelAllowedForApiKeyMetadata(customZdrMeta, 'google/gemini-helium', { isZdr: false }),
    ).toBe(false);
    expect(
      isModelAllowedForApiKeyMetadata(customZdrMeta, 'qwen/qwen3.8-27b', { isZdr: true }),
    ).toBe(false);

    // Vendor wildcard pattern support inside custom allowlists
    const vendorWildcardMeta = serializeApiKeyMetadata({
      scopePreset: 'custom',
      allowedModels: ['google/*'],
    });
    expect(isModelAllowedForApiKeyMetadata(vendorWildcardMeta, 'google/gemini-helium')).toBe(true);
    expect(isModelAllowedForApiKeyMetadata(vendorWildcardMeta, 'google/gemma-4-31b-it:free')).toBe(
      true,
    );
    expect(isModelAllowedForApiKeyMetadata(vendorWildcardMeta, 'google-other/model')).toBe(false);
    expect(isModelAllowedForApiKeyMetadata(vendorWildcardMeta, 'z-ai/glm-5.3:free')).toBe(false);
  });
});
