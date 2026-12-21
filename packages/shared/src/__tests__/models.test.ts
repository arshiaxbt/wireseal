import { describe, expect, it } from 'vitest';
import {
  ALL_MODELS,
  CURATED_MODELS,
  ELITE_MODELS,
  FEATURED_TOP_MODELS,
  getModelById,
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
  SPECIALIST_EXTRA_MODELS,
  UPSTREAM_PROVIDER_IDS,
  WIRESEAL_HEADERS,
} from '../index.js';

describe('Live-Verified 36-Model / 8-Provider Ranked Catalog, Metadata & Aliases', () => {
  it('curates exact 36 models across 4 tiers (8 OpenRouter :free + 12 Pollinations BYOP + 16 Free BYOK) and ranks Top 15 + 21 Specialist cleanly', () => {
    expect(ELITE_MODELS).toHaveLength(8);
    expect(POLLINATIONS_BYOP_MODELS).toHaveLength(12);
    expect(OPTIONAL_BYOK_MODELS).toHaveLength(16);
    expect(ALL_MODELS).toHaveLength(36);
    expect(CURATED_MODELS).toBe(ALL_MODELS);
    expect(FEATURED_TOP_MODELS).toHaveLength(15);
    expect(SPECIALIST_EXTRA_MODELS).toHaveLength(21);

    // Every canonical ID must be unique and popularityRank strictly 1..36 ascending
    expect(new Set(ALL_MODELS.map((m) => m.id)).size).toBe(36);
    expect(ALL_MODELS.map((m) => m.popularityRank)).toEqual(
      Array.from({ length: 36 }, (_, idx) => idx + 1),
    );
    expect(ALL_MODELS[0]?.id).toBe('openai/gpt-6.2-astra');
    expect(ALL_MODELS[0]?.name).toBe('OpenAI GPT-6.2 Astra');

    const expectedTop15 = [
      'openai/gpt-6.2-astra',
      'openai/gpt-6.2-sol',
      'google/gemini-helium',
      'moonshotai/kimi-k3.1-pro',
      'deepseek/deepseek-v4.1-flash-1017',
      'x-ai/grok-4.7',
      'openai/gpt-5.3-codex',
      'z-ai/glm-5.3:free',
      'google/gemini-4-hydrogen',
      'mistralai/mistral-large-4',
      'meta/muse-spark-open',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'openai/gpt-oss-120b',
      'qwen/qwen4-35b-a3b',
      'google/gemma-4-31b-it:free',
    ];
    const expectedSpecialist21 = [
      'prime-intellect/intellect-4:free',
      'stepfun-ai/step-5-preview',
      'openai/gpt-6.1-terra',
      'minimaxai/minimax-m3.1-flash',
      'google/gemini-3.8-flash',
      'minimax/minimax-m3',
      'z-ai/glm-5.3-flash',
      'subquadratic/subq-savant-1.4',
      'x-ai/grok-4.20',
      'openai/gpt-6-luna',
      'qwen/qwen3.8-27b',
      'z-ai/glm-4.7-flash',
      'nvidia/nemotron-3.5-super-vl:free',
      'meta/llama-4-maverick',
      'google/gemini-3.5-flash-lite',
      'upstage/solar-mini-4-5-free',
      'nvidia/nemotron-3.5-lightning:free',
      'z-ai/glm-4.6v-flash',
      'google/gemma-4-26b-a4b-it:free',
      'openai/gpt-oss-20b',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    ];

    expect(FEATURED_TOP_MODELS.map((m) => m.id)).toEqual(expectedTop15);
    expect(FEATURED_TOP_MODELS.every((m) => m.isFeaturedTop === true && m.popularityRank <= 15)).toBe(
      true,
    );
    expect(SPECIALIST_EXTRA_MODELS.map((m) => m.id)).toEqual(expectedSpecialist21);
    expect(
      SPECIALIST_EXTRA_MODELS.every((m) => m.isFeaturedTop === false && m.popularityRank >= 16),
    ).toBe(true);
    expect(ALL_MODELS.map((m) => m.id)).toEqual([...expectedTop15, ...expectedSpecialist21]);

    // Verify all 9 removed models are absent
    for (const removedId of [
      'cohere/command-a-plus-05-2026',
      'cohere/command-a-03-2025',
      'cohere/north-mini-code-1.0',
      'thinkingmachines/inkling-2-small',
      'thinkingmachines/inkling-2-mini',
      'poolside/laguna-xs-2.1',
      'recursive/flint-v1.1:free',
      'tencent/hy4-flash',
      'openai/gpt-5.4-nano',
    ]) {
      expect(getModelById(removedId)).toBeUndefined();
      expect(resolveModelOrAlias(removedId)).toBeNull();
    }

    expect(ELITE_MODELS.map((m) => m.id)).toEqual([
      'z-ai/glm-5.3:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'google/gemma-4-31b-it:free',
      'prime-intellect/intellect-4:free',
      'nvidia/nemotron-3.5-super-vl:free',
      'nvidia/nemotron-3.5-lightning:free',
      'google/gemma-4-26b-a4b-it:free',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    ]);

    expect(POLLINATIONS_BYOP_MODELS.map((m) => m.id)).toEqual([
      'openai/gpt-6.2-astra',
      'openai/gpt-6.2-sol',
      'deepseek/deepseek-v4.1-flash-1017',
      'x-ai/grok-4.7',
      'openai/gpt-5.3-codex',
      'mistralai/mistral-large-4',
      'meta/muse-spark-open',
      'openai/gpt-6.1-terra',
      'minimax/minimax-m3',
      'x-ai/grok-4.20',
      'openai/gpt-6-luna',
      'meta/llama-4-maverick',
    ]);
  });

  it('exports PROVIDER_METADATA and getProviderMetadata for all 8 approved single-credential zero-card providers', () => {
    expect(UPSTREAM_PROVIDER_IDS).toEqual([
      'openrouter',
      'pollinations-byop',
      'nvidia-nim',
      'google-ai-studio',
      'groq',
      'kilo-gateway',
      'z-ai',
      'sambanova',
    ]);
    expect(Object.keys(PROVIDER_METADATA)).toHaveLength(8);
    expect(PROVIDER_LIST).toHaveLength(8);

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
    expect(PROVIDER_METADATA['kilo-gateway'].inferenceBaseUrl).toBe(
      'https://ai-gateway.kilo.ai/api/v1',
    );
    expect(PROVIDER_METADATA['z-ai'].inferenceBaseUrl).toBe('https://api.z.ai/api/paas/v4');
    expect(PROVIDER_METADATA['sambanova'].inferenceBaseUrl).toBe('https://api.sambanova.ai/v1');
    expect(getProviderMetadata('cohere')).toBeUndefined();
    expect(getProviderMetadata('opencode-zen')).toBeUndefined();
    expect(getProviderMetadata('cloudflare-workers-ai')).toBeUndefined();
  });

  it('structurally enforces 100% Zero-Operator-AI-Spend, verified slugs, and NVIDIA NIM upstream-trains policy', () => {
    const excludedProviders = new Set([
      'cohere',
      'opencode-zen',
      'cloudflare-workers-ai',
      'pollinations',
    ]);
    const deadSlugs = new Set([
      'openai/gpt-oss-120b:free',
      'qwen/qwen3.8-27b:free',
      'nvidia/nemotron-3-120b-a12b:free',
      'deepseek/deepseek-v4.1-flash:free',
      'meta-llama/llama-4-scout:free',
      'opencode/deepseek-v4.1-flash-free',
      'flint-v1.1-free',
      'recursive/flint-v1.1:free',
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

    // All 8 providers must actually be wired into the 36-model roster
    expect(usedProviders.size).toBe(8);
  });

  it('assigns Track A logprob probing exclusively to intellect-4 and verifies spec ground-truth fixes', () => {
    const trackAModels = ALL_MODELS.filter((m) => m.probeTrack === 'track-a-logprob').map((m) => m.id);
    expect(trackAModels).toEqual(['prime-intellect/intellect-4:free']);

    for (const model of ALL_MODELS) {
      expect(model.supportsLogprobs).toBe(model.probeTrack === 'track-a-logprob');
    }

    // Verified spec context/output/slug corrections
    expect(resolveModelOrAlias('google/gemini-4-hydrogen')?.model.contextLength).toBe(1_048_576);
    expect(resolveModelOrAlias('google/gemini-helium')?.model.contextLength).toBe(1_048_576);
    expect(resolveModelOrAlias('upstage/solar-mini-4-5-free')?.model.contextLength).toBe(524_288);
    expect(resolveModelOrAlias('upstage/solar-mini-4-5-free')?.model.maxOutputTokens).toBe(131_072);
    expect(resolveModelOrAlias('subquadratic/subq-savant-1.4')?.model.contextLength).toBe(4_194_304);

    // Multi-provider route counts for failover standouts
    expect(resolveModelOrAlias('nvidia/nemotron-3-ultra-550b-a55b:free')?.model.routes).toHaveLength(4);
    expect(resolveModelOrAlias('z-ai/glm-5.3:free')?.model.routes).toHaveLength(3);
    expect(resolveModelOrAlias('moonshotai/kimi-k3.1-pro')?.model.routes).toHaveLength(2);
    expect(resolveModelOrAlias('openai/gpt-oss-120b')?.model.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['groq', 'openai/gpt-oss-120b'],
      ['sambanova', 'gpt-oss-120b'],
    ]);
  });

  it('resolves all 6 semantic aliases cleanly with valid targets & fallbacks and validates QuotaSource', () => {
    expect(SEMANTIC_ALIASES).toHaveLength(6);
    for (const alias of SEMANTIC_ALIASES) {
      expect(getModelById(alias.targetModelId)).toBeDefined();
      for (const fallbackId of alias.fallbackModelIds) {
        expect(getModelById(fallbackId)).toBeDefined();
      }
    }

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

  it('filters listPublicModels by zdrOnly, includeOptionalByok, accessMode, category, flagshipOnly, featuredOnly, and provider', () => {
    expect(listPublicModels()).toHaveLength(8);
    expect(listPublicModels({ includeOptionalByok: true })).toHaveLength(36);
    expect(listPublicModels({ accessMode: 'openrouter-free' })).toHaveLength(8);
    expect(listPublicModels({ accessMode: 'pollinations-byop' })).toHaveLength(12);
    expect(listPublicModels({ accessMode: 'free-byok' })).toHaveLength(16);
    expect(listPublicModels({ featuredOnly: true })).toHaveLength(15);

    const flagships = listPublicModels({ flagshipOnly: true });
    expect(flagships.length).toBeGreaterThanOrEqual(14);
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
        'subquadratic/subq-savant-1.4',
        'google/gemini-helium',
        'google/gemini-4-hydrogen',
      ]),
    );

    expect(listPublicModels({ provider: 'groq' }).map((m) => m.id)).toEqual([
      'openai/gpt-oss-120b',
      'qwen/qwen3.8-27b',
      'openai/gpt-oss-20b',
    ]);
    expect(listPublicModels({ provider: 'z-ai' })).toHaveLength(2);
    expect(listPublicModels({ provider: 'sambanova' })).toHaveLength(4);
    expect(
      listPublicModels({ includeOptionalByok: true, zdrOnly: true }).some(
        (m) => m.id === 'google/gemini-4-hydrogen' || m.id === 'stepfun-ai/step-5-preview',
      ),
    ).toBe(false);
    expect(listPublicModels({ category: 'fast' }).map((m) => m.id)).toEqual([
      'nvidia/nemotron-3.5-lightning:free',
      'google/gemma-4-26b-a4b-it:free',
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
