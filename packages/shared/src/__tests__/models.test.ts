import { describe, expect, it } from 'vitest';
import {
  ALL_MODELS,
  CURATED_MODELS,
  ELITE_MODELS,
  getProviderMetadata,
  InMemoryReceiptStore,
  listPublicModels,
  OPTIONAL_BYOK_MODELS,
  POLLINATIONS_BYOP_MODELS,
  PROVIDER_LIST,
  PROVIDER_METADATA,
  QuotaSourceSchema,
  resolveModelOrAlias,
  SEMANTIC_ALIASES,
  UPSTREAM_PROVIDER_IDS,
  WIRESEAL_HEADERS,
} from '../index.js';

describe('Wave 3 Live-Verified 45-Model / 9-Provider Catalog, Metadata & Aliases', () => {
  it('curates exact 45 models across 4 tiers (9 OpenRouter :free + 14 Pollinations BYOP + 22 Free BYOK)', () => {
    expect(ELITE_MODELS).toHaveLength(9);
    expect(POLLINATIONS_BYOP_MODELS).toHaveLength(14);
    expect(OPTIONAL_BYOK_MODELS).toHaveLength(22);
    expect(ALL_MODELS).toHaveLength(45);
    expect(CURATED_MODELS).toBe(ALL_MODELS);

    // Every canonical ID must be unique
    expect(new Set(ALL_MODELS.map((m) => m.id)).size).toBe(45);

    expect(ELITE_MODELS.map((m) => m.id)).toEqual([
      'prime-intellect/intellect-4:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'z-ai/glm-5.3:free',
      'recursive/flint-v1.1:free',
      'nvidia/nemotron-3.5-super-vl:free',
      'google/gemma-4-31b-it:free',
      'google/gemma-4-26b-a4b-it:free',
      'nvidia/nemotron-3.5-lightning:free',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    ]);

    expect(POLLINATIONS_BYOP_MODELS.map((m) => m.id)).toEqual([
      'openai/gpt-6.2-astra',
      'openai/gpt-6.2-sol',
      'openai/gpt-6.1-terra',
      'openai/gpt-6-luna',
      'openai/gpt-5.3-codex',
      'openai/gpt-5.4-nano',
      'x-ai/grok-4.7',
      'x-ai/grok-4.20',
      'mistralai/mistral-large-4',
      'meta/muse-spark-open',
      'meta/llama-4-maverick',
      'deepseek/deepseek-v4.1-flash-1017',
      'minimax/minimax-m3',
      'tencent/hy4-flash',
    ]);
  });

  it('exports PROVIDER_METADATA and getProviderMetadata for all 9 approved single-credential zero-card providers', () => {
    expect(UPSTREAM_PROVIDER_IDS).toEqual([
      'openrouter',
      'pollinations-byop',
      'nvidia-nim',
      'google-ai-studio',
      'groq',
      'kilo-gateway',
      'cohere',
      'z-ai',
      'sambanova',
    ]);
    expect(Object.keys(PROVIDER_METADATA)).toHaveLength(9);
    expect(PROVIDER_LIST).toHaveLength(9);

    for (const id of UPSTREAM_PROVIDER_IDS) {
      const meta = getProviderMetadata(id);
      expect(meta).toBe(PROVIDER_METADATA[id]);
      expect(meta.id).toBe(id);
      expect(meta.name.length).toBeGreaterThan(2);
      expect(meta.shortName.length).toBeGreaterThan(1);
      expect(['openrouter-free', 'pollinations-byop', 'free-byok']).toContain(meta.accessMode);
      expect(meta.inferenceBaseUrl).toMatch(/^https:\/\//);
      expect(meta.signupUrl).toMatch(/^https:\/\//);
      expect(meta.keyPrefixHint.length).toBeGreaterThan(2);
      expect(meta.freeLimits.length).toBeGreaterThan(10);
      expect(['zdr', 'upstream-trains']).toContain(meta.privacyPolicy);
      expect(meta.badgeLabel.length).toBeGreaterThan(2);
    }

    expect(PROVIDER_METADATA['openrouter'].oauthSupported).toBe(true);
    expect(PROVIDER_METADATA['pollinations-byop'].oauthSupported).toBe(true);
    expect(PROVIDER_METADATA['pollinations-byop'].complianceGate).toBe('pollinations-quest-balance');
    expect(PROVIDER_METADATA['nvidia-nim'].privacyPolicy).toBe('upstream-trains');
    expect(PROVIDER_METADATA['nvidia-nim'].complianceGate).toBe('nim-non-commercial');
    expect(PROVIDER_METADATA['google-ai-studio'].complianceGate).toBe('google-geo');
    expect(PROVIDER_METADATA['cohere'].complianceGate).toBe('cohere-non-commercial');
    expect(PROVIDER_METADATA['kilo-gateway'].inferenceBaseUrl).toBe(
      'https://ai-gateway.kilo.ai/api/v1',
    );
    expect(PROVIDER_METADATA['cohere'].inferenceBaseUrl).toBe(
      'https://api.cohere.com/compatibility/v1',
    );
    expect(PROVIDER_METADATA['z-ai'].inferenceBaseUrl).toBe('https://api.z.ai/api/paas/v4');
    expect(PROVIDER_METADATA['sambanova'].inferenceBaseUrl).toBe('https://api.sambanova.ai/v1');
    expect(getProviderMetadata('opencode-zen')).toBeUndefined();
    expect(getProviderMetadata('cloudflare-workers-ai')).toBeUndefined();
  });

  it('structurally enforces 100% Zero-Operator-AI-Spend, verified slugs, and NVIDIA NIM upstream-trains policy', () => {
    const excludedProviders = new Set(['opencode-zen', 'cloudflare-workers-ai', 'pollinations']);
    const deadSlugs = new Set([
      'openai/gpt-oss-120b:free',
      'qwen/qwen3.8-27b:free',
      'nvidia/nemotron-3-120b-a12b:free',
      'deepseek/deepseek-v4.1-flash:free',
      'meta-llama/llama-4-scout:free',
      'opencode/deepseek-v4.1-flash-free',
      'flint-v1.1-free',
    ]);

    const usedProviders = new Set<string>();

    for (const model of ALL_MODELS) {
      expect(model.routes.length).toBeGreaterThan(0);
      expect(deadSlugs.has(model.id)).toBe(false);

      const hasVisualModality =
        model.inputModalities.includes('image') || model.inputModalities.includes('video');
      expect(model.supportsVision).toBe(hasVisualModality);

      for (const route of model.routes) {
        expect(route.requiresUserCredential).toBe(true);
        expect(deadSlugs.has(route.upstreamModelId)).toBe(false);
        expect(excludedProviders.has(route.provider)).toBe(false);
        expect(UPSTREAM_PROVIDER_IDS).toContain(route.provider);
        usedProviders.add(route.provider);

        // NVIDIA NIM Trial ToS logs de-identified sessions -> MUST be upstream-trains + nim-non-commercial
        if (route.provider === 'nvidia-nim') {
          expect(route.privacyPolicy).toBe('upstream-trains');
          expect(route.complianceGate).toBe('nim-non-commercial');
        }
        if (route.provider === 'google-ai-studio') {
          expect(route.privacyPolicy).toBe('upstream-trains');
          expect(route.complianceGate).toBe('google-geo');
        }
        if (route.provider === 'cohere') {
          expect(route.privacyPolicy).toBe('upstream-trains');
          expect(route.complianceGate).toBe('cohere-non-commercial');
        }
        if (route.provider === 'pollinations-byop') {
          expect(route.complianceGate).toBe('pollinations-quest-balance');
        }
      }

      expect(model.bestFor.length).toBeGreaterThanOrEqual(4);
      expect(['reasoning', 'coding', 'vision', 'fast']).toContain(model.category);
      expect(['openrouter-free', 'pollinations-byop', 'free-byok']).toContain(model.accessMode);
      expect(model.typicalTokPerSec).toBeGreaterThan(0);
      for (const score of [model.scores.reasoning, model.scores.coding, model.scores.speed]) {
        expect(score).toBeGreaterThanOrEqual(0);
        expect(score).toBeLessThanOrEqual(100);
      }
    }

    // All 9 providers must actually be wired into the 45-model roster
    expect(usedProviders.size).toBe(9);
  });

  it('assigns Track A logprob probing exclusively to intellect-4 and flint-v1.1 and verifies spec ground-truth fixes', () => {
    const trackAModels = ALL_MODELS.filter((m) => m.probeTrack === 'track-a-logprob').map((m) => m.id);
    expect(trackAModels).toEqual([
      'prime-intellect/intellect-4:free',
      'recursive/flint-v1.1:free',
    ]);

    for (const model of ALL_MODELS) {
      expect(model.supportsLogprobs).toBe(model.probeTrack === 'track-a-logprob');
    }

    // Verified spec context/output/slug corrections
    expect(resolveModelOrAlias('google/gemini-4-hydrogen')?.model.contextLength).toBe(1_048_576);
    expect(resolveModelOrAlias('google/gemini-helium')?.model.contextLength).toBe(1_048_576);
    expect(resolveModelOrAlias('upstage/solar-mini-4-5-free')?.model.contextLength).toBe(524_288);
    expect(resolveModelOrAlias('upstage/solar-mini-4-5-free')?.model.maxOutputTokens).toBe(131_072);
    expect(resolveModelOrAlias('subquadratic/subq-savant-1.4')?.model.contextLength).toBe(4_194_304);
    expect(resolveModelOrAlias('recursive/flint-v1.1:free')?.model.maxOutputTokens).toBe(235_929);

    // Multi-provider route counts for failover standouts
    expect(resolveModelOrAlias('nvidia/nemotron-3-ultra-550b-a55b:free')?.model.routes).toHaveLength(4);
    expect(resolveModelOrAlias('z-ai/glm-5.3:free')?.model.routes).toHaveLength(3);
    expect(resolveModelOrAlias('moonshotai/kimi-k3.1-pro')?.model.routes).toHaveLength(2);
    expect(resolveModelOrAlias('openai/gpt-oss-120b')?.model.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['groq', 'openai/gpt-oss-120b'],
      ['sambanova', 'gpt-oss-120b'],
    ]);
  });

  it('resolves all 6 semantic aliases and validates QuotaSource including oauth-pollinations', () => {
    expect(SEMANTIC_ALIASES).toHaveLength(6);
    expect(resolveModelOrAlias('wireseal/auto')?.resolvedModelId).toBe(
      'prime-intellect/intellect-4:free',
    );
    expect(resolveModelOrAlias('wireseal/flagship')?.resolvedModelId).toBe(
      'prime-intellect/intellect-4:free',
    );
    expect(resolveModelOrAlias('wireseal/reasoning')?.resolvedModelId).toBe(
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    );
    expect(resolveModelOrAlias('wireseal/coding')?.resolvedModelId).toBe('z-ai/glm-5.3:free');
    expect(resolveModelOrAlias('wireseal/vision')?.resolvedModelId).toBe(
      'nvidia/nemotron-3.5-super-vl:free',
    );
    expect(resolveModelOrAlias('wireseal/fast')?.resolvedModelId).toBe(
      'nvidia/nemotron-3.5-lightning:free',
    );
    expect(resolveModelOrAlias('nonexistent/model')).toBeNull();

    expect(QuotaSourceSchema.parse('oauth-pollinations')).toBe('oauth-pollinations');
    expect(QuotaSourceSchema.parse('oauth-openrouter')).toBe('oauth-openrouter');
  });

  it('filters listPublicModels by zdrOnly, includeOptionalByok, accessMode, category, flagshipOnly, and provider', () => {
    expect(listPublicModels()).toHaveLength(9);
    expect(listPublicModels({ includeOptionalByok: true })).toHaveLength(45);
    expect(listPublicModels({ accessMode: 'openrouter-free' })).toHaveLength(9);
    expect(listPublicModels({ accessMode: 'pollinations-byop' })).toHaveLength(14);
    expect(listPublicModels({ accessMode: 'free-byok' })).toHaveLength(22);

    const flagships = listPublicModels({ flagshipOnly: true });
    expect(flagships.length).toBeGreaterThanOrEqual(15);
    expect(flagships.every((m) => m.isFlagship === true)).toBe(true);
    expect(flagships.map((m) => m.id)).toEqual(
      expect.arrayContaining([
        'prime-intellect/intellect-4:free',
        'nvidia/nemotron-3-ultra-550b-a55b:free',
        'z-ai/glm-5.3:free',
        'openai/gpt-6.2-astra',
        'openai/gpt-6.2-sol',
        'openai/gpt-5.3-codex',
        'x-ai/grok-4.7',
        'mistralai/mistral-large-4',
        'deepseek/deepseek-v4.1-flash-1017',
        'moonshotai/kimi-k3.1-pro',
        'stepfun-ai/step-5-preview',
        'thinkingmachines/inkling-2-small',
        'subquadratic/subq-savant-1.4',
        'google/gemini-helium',
        'google/gemini-4-hydrogen',
        'cohere/command-a-plus-05-2026',
      ]),
    );

    expect(listPublicModels({ provider: 'groq' }).map((m) => m.id)).toEqual([
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b',
      'qwen/qwen3.8-27b',
    ]);
    expect(listPublicModels({ provider: 'cohere' })).toHaveLength(3);
    expect(listPublicModels({ provider: 'z-ai' })).toHaveLength(2);
    expect(listPublicModels({ provider: 'sambanova' })).toHaveLength(4);
    expect(
      listPublicModels({ includeOptionalByok: true, zdrOnly: true }).some(
        (m) => m.id === 'google/gemini-4-hydrogen' || m.id === 'stepfun-ai/step-5-preview',
      ),
    ).toBe(false);
    expect(listPublicModels({ category: 'fast' }).map((m) => m.id)).toEqual([
      'google/gemma-4-26b-a4b-it:free',
      'nvidia/nemotron-3.5-lightning:free',
    ]);
  });

  it('exposes all canonical X-Wireseal-* headers and works with InMemoryReceiptStore', async () => {
    expect(WIRESEAL_HEADERS.RECEIPT_ID).toBe('X-Wireseal-Receipt-Id');
    expect(WIRESEAL_HEADERS.ALLOW_FALLBACK).toBe('X-Wireseal-Allow-Fallback');
    expect(WIRESEAL_HEADERS.PROVIDER_KEY).toBe('X-Provider-Key');

    const store = new InMemoryReceiptStore();
    expect(await store.getTreeSize()).toBe(0);
    const entry = await store.appendLogEntry({
      receiptId: 'rcpt_abcdefghijklmnopqrstuvwx',
      leafHashHex: 'a'.repeat(64),
      payloadJson: '{"v":1}',
    });
    expect(entry.merkleIndex).toBe(0);
    expect(await store.getTreeSize()).toBe(1);
    expect((await store.getLogEntry(0))?.receiptId).toBe('rcpt_abcdefghijklmnopqrstuvwx');
  });
});
