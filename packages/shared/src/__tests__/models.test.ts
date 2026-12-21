import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_MODELS,
  COMBO_MODEL_PREFIX,
  COMBO_SLUG_REGEX,
  CURATED_MODELS,
  ELITE_MODELS,
  estimateListPriceSavingsUsd,
  extractComboSlug,
  FEATURED_TOP_MODELS,
  getModelById,
  getProviderMetadata,
  HEADER_WIRESEAL_ATTEMPTED_PROVIDERS,
  HEADER_WIRESEAL_FAILOVER_COUNT,
  HEADER_WIRESEAL_MAPPED_FROM,
  HEADER_WIRESEAL_QUEUED_MS,
  HEADER_WIRESEAL_ROUTE_REASON,
  HEADER_WIRESEAL_ROUTE_TIER,
  HEADER_WIRESEAL_SILENT_SWAP,
  HEADER_WIRESEAL_TOOL_SAFETY,
  HEADER_WIRESEAL_ZDR_ENFORCED,
  InMemoryReceiptStore,
  isComboModelId,
  isValidReceiptModelMatch,
  listPublicModels,
  MAX_COMBO_STEPS,
  MAX_USER_ROUTING_PRESETS,
  OPTIONAL_BYOK_MODELS,
  parseModelSlugModifiers,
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

describe('Live-Verified 26-Model / 7-Provider Ranked Catalog, Metadata & Aliases', () => {
  it('curates exact 26 models across 4 tiers (5 OpenRouter :free + 10 Pollinations BYOP + 11 Free BYOK) and ranks 22 Famous Brands + 4 Specialist AI Labs cleanly', () => {
    expect(ELITE_MODELS).toHaveLength(5);
    expect(POLLINATIONS_BYOP_MODELS).toHaveLength(10);
    expect(OPTIONAL_BYOK_MODELS).toHaveLength(11);
    expect(ALL_MODELS).toHaveLength(26);
    expect(CURATED_MODELS).toBe(ALL_MODELS);
    expect(FEATURED_TOP_MODELS).toHaveLength(22);
    expect(SPECIALIST_EXTRA_MODELS).toHaveLength(4);

    // Every canonical ID must be unique and popularityRank strictly 1..26 ascending
    expect(new Set(ALL_MODELS.map((m) => m.id)).size).toBe(26);
    expect(ALL_MODELS.map((m) => m.popularityRank)).toEqual(
      Array.from({ length: 26 }, (_, idx) => idx + 1),
    );
    expect(ALL_MODELS[0]?.id).toBe('openai/gpt-6.2-astra');
    expect(ALL_MODELS[0]?.name).toBe('OpenAI GPT-6.2 Astra');

    const expectedFeatured22 = [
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
      'openai/gpt-6.1-terra',
      'google/gemini-3.8-flash',
      'z-ai/glm-5.3-flash',
      'openai/gpt-6-luna',
      'x-ai/grok-4.20',
      'nvidia/nemotron-3.5-super-vl:free',
      'qwen/qwen3.8-27b',
    ];
    const expectedSpecialist4 = [
      'prime-intellect/intellect-4:free',
      'stepfun-ai/step-5-preview',
      'minimaxai/minimax-m3.1-flash',
      'subquadratic/subq-savant-1.4',
    ];

    expect(FEATURED_TOP_MODELS.map((m) => m.id)).toEqual(expectedFeatured22);
    expect(FEATURED_TOP_MODELS.every((m) => m.isFeaturedTop === true && m.popularityRank <= 22)).toBe(
      true,
    );
    expect(SPECIALIST_EXTRA_MODELS.map((m) => m.id)).toEqual(expectedSpecialist4);
    expect(
      SPECIALIST_EXTRA_MODELS.every((m) => m.isFeaturedTop === false && m.popularityRank >= 23),
    ).toBe(true);
    expect(ALL_MODELS.map((m) => m.id)).toEqual([...expectedFeatured22, ...expectedSpecialist4]);

    // Verify all 10 newly removed models (plus previously retired models) are absent
    for (const removedId of [
      'meta/llama-4-maverick',
      'z-ai/glm-4.6v-flash',
      'z-ai/glm-4.7-flash',
      'openai/gpt-oss-20b',
      'google/gemini-3.5-flash-lite',
      'google/gemma-4-26b-a4b-it:free',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      'nvidia/nemotron-3.5-lightning:free',
      'minimax/minimax-m3',
      'upstage/solar-mini-4-5-free',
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
      'nvidia/nemotron-3.5-super-vl:free',
      'prime-intellect/intellect-4:free',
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
      'openai/gpt-6-luna',
      'x-ai/grok-4.20',
    ]);
  });

  it('exports PROVIDER_METADATA and getProviderMetadata for all 7 approved single-credential zero-card providers', () => {
    expect(UPSTREAM_PROVIDER_IDS).toEqual([
      'openrouter',
      'pollinations-byop',
      'nvidia-nim',
      'google-ai-studio',
      'groq',
      'kilo-gateway',
      'sambanova',
    ]);
    expect(Object.keys(PROVIDER_METADATA)).toHaveLength(7);
    expect(PROVIDER_LIST).toHaveLength(7);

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
    expect(PROVIDER_METADATA['sambanova'].inferenceBaseUrl).toBe('https://api.sambanova.ai/v1');
    expect(getProviderMetadata('z-ai')).toBeUndefined();
    expect(getProviderMetadata('cohere')).toBeUndefined();
    expect(getProviderMetadata('opencode-zen')).toBeUndefined();
    expect(getProviderMetadata('cloudflare-workers-ai')).toBeUndefined();
  });

  it('structurally enforces 100% Zero-Operator-AI-Spend, verified slugs, and NVIDIA NIM upstream-trains policy', () => {
    const excludedProviders = new Set([
      'z-ai',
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

    // All 7 active providers must actually be wired into the 26-model roster
    expect(usedProviders.size).toBe(7);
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

  it('resolves all 7 semantic aliases cleanly with valid targets & fallbacks and validates QuotaSource', () => {
    expect(SEMANTIC_ALIASES).toHaveLength(7);
    for (const alias of SEMANTIC_ALIASES) {
      expect(getModelById(alias.targetModelId)).toBeDefined();
      for (const fallbackId of alias.fallbackModelIds) {
        expect(getModelById(fallbackId)).toBeDefined();
      }
    }

    expect(resolveModelOrAlias('wireseal/auto')?.resolvedModelId).toBe(
      'prime-intellect/intellect-4:free',
    );
    const autoCode = resolveModelOrAlias('wireseal/auto-code');
    expect(autoCode?.resolvedModelId).toBe('z-ai/glm-5.3:free');
    expect(autoCode?.alias?.category).toBe('coding');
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
      'openai/gpt-oss-120b',
    );
    expect(resolveModelOrAlias('nonexistent/model')).toBeNull();

    expect(QuotaSourceSchema.parse('oauth-pollinations')).toBe('oauth-pollinations');
    expect(QuotaSourceSchema.parse('oauth-openrouter')).toBe('oauth-openrouter');
  });

  it('filters listPublicModels by zdrOnly, includeOptionalByok, accessMode, category, flagshipOnly, featuredOnly, and provider', () => {
    expect(listPublicModels()).toHaveLength(5);
    expect(listPublicModels({ includeOptionalByok: true })).toHaveLength(26);
    expect(listPublicModels({ accessMode: 'openrouter-free' })).toHaveLength(5);
    expect(listPublicModels({ accessMode: 'pollinations-byop' })).toHaveLength(10);
    expect(listPublicModels({ accessMode: 'free-byok' })).toHaveLength(11);
    expect(listPublicModels({ featuredOnly: true })).toHaveLength(22);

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
    ]);
    expect(listPublicModels({ provider: 'kilo-gateway' })).toHaveLength(4);
    expect(listPublicModels({ provider: 'sambanova' })).toHaveLength(4);
    expect(
      listPublicModels({ includeOptionalByok: true, zdrOnly: true }).some(
        (m) => m.id === 'google/gemini-4-hydrogen' || m.id === 'stepfun-ai/step-5-preview',
      ),
    ).toBe(false);
    expect(listPublicModels({ includeOptionalByok: true, category: 'fast' }).map((m) => m.id)).toEqual([
      'qwen/qwen4-35b-a3b',
      'z-ai/glm-5.3-flash',
      'openai/gpt-6-luna',
      'x-ai/grok-4.20',
    ]);
  });

  it('exposes all canonical X-Wireseal-* headers (including V3.0 headers) and works with InMemoryReceiptStore', async () => {
    expect(WIRESEAL_HEADERS.RECEIPT_ID).toBe('X-Wireseal-Receipt-Id');
    expect(WIRESEAL_HEADERS.ALLOW_FALLBACK).toBe('X-Wireseal-Allow-Fallback');
    expect(WIRESEAL_HEADERS.ZDR_ONLY).toBe('X-Wireseal-Zdr-Only');
    expect(WIRESEAL_HEADERS.PROVIDER_KEY).toBe('X-Provider-Key');
    expect(WIRESEAL_HEADERS.FAILOVER_COUNT).toBe('X-Wireseal-Failover-Count');
    expect(WIRESEAL_HEADERS.ATTEMPTED_PROVIDERS).toBe('X-Wireseal-Attempted-Providers');
    expect(WIRESEAL_HEADERS.ZDR_ENFORCED).toBe('X-Wireseal-Zdr-Enforced');
    expect(WIRESEAL_HEADERS.TOOL_SAFETY).toBe('X-Wireseal-Tool-Safety');
    expect(WIRESEAL_HEADERS.SILENT_SWAP).toBe('X-Wireseal-Silent-Swap');
    expect(WIRESEAL_HEADERS.MAPPED_FROM).toBe('X-Wireseal-Mapped-From');
    expect(HEADER_WIRESEAL_FAILOVER_COUNT).toBe('X-Wireseal-Failover-Count');
    expect(HEADER_WIRESEAL_ATTEMPTED_PROVIDERS).toBe('X-Wireseal-Attempted-Providers');
    expect(HEADER_WIRESEAL_ZDR_ENFORCED).toBe('X-Wireseal-Zdr-Enforced');
    expect(HEADER_WIRESEAL_TOOL_SAFETY).toBe('X-Wireseal-Tool-Safety');
    expect(HEADER_WIRESEAL_SILENT_SWAP).toBe('X-Wireseal-Silent-Swap');
    expect(HEADER_WIRESEAL_MAPPED_FROM).toBe('X-Wireseal-Mapped-From');

    // Every model and provider has honest resetSchedule and estimatedListPricePer1M
    const validSchedules = new Set([
      '00:00 UTC',
      'Midnight PT',
      'Rolling 24h',
      'Quest / Starter Pollen',
    ]);
    for (const meta of PROVIDER_LIST) {
      expect(validSchedules.has(meta.resetSchedule)).toBe(true);
    }
    for (const model of ALL_MODELS) {
      expect(validSchedules.has(model.resetSchedule)).toBe(true);
      expect(model.estimatedListPricePer1M).toBeDefined();
      expect(model.estimatedListPricePer1M!.input).toBeGreaterThan(0);
      expect(model.estimatedListPricePer1M!.output).toBeGreaterThan(0);
    }
    expect(estimateListPriceSavingsUsd('openai/gpt-6.2-astra', 1_000_000, 1_000_000)).toBe(20);
    expect(estimateListPriceSavingsUsd('wireseal/coding', 500_000, 500_000)).toBe(1.6);
    expect(estimateListPriceSavingsUsd('nonexistent/model', 1000, 1000)).toBe(0);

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

  it('validates receipt model matches cleanly for OmniRoute aliases, Claude-Haiku, failover, pinned models, and silent swaps', () => {
    // 1. Silent swap always fails regardless of alias or failoverCount
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/auto',
        modelServed: 'openai/gpt-6.2-astra',
        silentSwapDetected: true,
        failoverCount: 1,
      }),
    ).toEqual({ ok: false, reason: 'Upstream silent model swap detected.' });

    // 2. Semantic aliases accept any known canonical catalog model
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/auto',
        modelServed: 'openai/gpt-6.2-astra',
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/coding',
        modelServed: 'openai/gpt-6.2-sol',
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/auto',
        modelServed: 'cheap/spoofed-7b',
      }).ok,
    ).toBe(false);

    // 3. Claude-Haiku auto-mapped requests accept any known catalog model
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'claude-3-5-haiku-20241022',
        modelServed: 'openai/gpt-oss-120b',
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'claude-haiku-4-5',
        modelServed: 'unknown/spoofed',
      }).ok,
    ).toBe(false);

    // 4. Explicit failover (failoverCount > 0) accepts known catalog models
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'z-ai/glm-5.3:free',
        modelServed: 'prime-intellect/intellect-4:free',
        failoverCount: 1,
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'z-ai/glm-5.3:free',
        modelServed: 'cheap/spoofed-7b',
        failoverCount: 1,
      }).ok,
    ).toBe(false);

    // 5. Pinned canonical model with 0 failovers requires exact match
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'z-ai/glm-5.3:free',
        modelServed: 'z-ai/glm-5.3:free',
        failoverCount: 0,
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'z-ai/glm-5.3:free',
        modelServed: 'prime-intellect/intellect-4:free',
        failoverCount: 0,
      }).ok,
    ).toBe(false);
  });

  it('parses V3.2 slug modifiers (:zdr/:fast/:fallback), combo slugs, and preserves :free suffixes', () => {
    expect(COMBO_MODEL_PREFIX).toBe('wireseal/combo/');
    expect(MAX_USER_ROUTING_PRESETS).toBe(10);
    expect(MAX_COMBO_STEPS).toBe(8);
    expect(COMBO_SLUG_REGEX.test('swe-daily')).toBe(true);
    expect(COMBO_SLUG_REGEX.test('a')).toBe(false);
    expect(COMBO_SLUG_REGEX.test('UPPER')).toBe(false);
    expect(COMBO_SLUG_REGEX.test('-leading-dash')).toBe(false);

    // Preserves :free while stripping :zdr
    expect(parseModelSlugModifiers('z-ai/glm-5.3:free:zdr')).toEqual({
      raw: 'z-ai/glm-5.3:free:zdr',
      baseModelId: 'z-ai/glm-5.3:free',
      comboSlug: null,
      modifiers: { zdr: true, fast: false, fallback: false },
      hasModifiers: true,
    });

    // Stacks multiple modifiers in any order & case-insensitively
    expect(parseModelSlugModifiers('wireseal/auto:zdr:fast')).toEqual({
      raw: 'wireseal/auto:zdr:fast',
      baseModelId: 'wireseal/auto',
      comboSlug: null,
      modifiers: { zdr: true, fast: true, fallback: false },
      hasModifiers: true,
    });
    expect(parseModelSlugModifiers('z-ai/glm-5.3:free:FALLBACK:ZDR:Fast')).toEqual({
      raw: 'z-ai/glm-5.3:free:FALLBACK:ZDR:Fast',
      baseModelId: 'z-ai/glm-5.3:free',
      comboSlug: null,
      modifiers: { zdr: true, fast: true, fallback: true },
      hasModifiers: true,
    });

    // Standalone :fallback modifier
    expect(parseModelSlugModifiers('openai/gpt-6.2-astra:fallback')).toEqual({
      raw: 'openai/gpt-6.2-astra:fallback',
      baseModelId: 'openai/gpt-6.2-astra',
      comboSlug: null,
      modifiers: { zdr: false, fast: false, fallback: true },
      hasModifiers: true,
    });

    // Does NOT strip wireseal/fast (slash, not colon) or :free alone
    expect(parseModelSlugModifiers('wireseal/fast')).toEqual({
      raw: 'wireseal/fast',
      baseModelId: 'wireseal/fast',
      comboSlug: null,
      modifiers: { zdr: false, fast: false, fallback: false },
      hasModifiers: false,
    });
    expect(parseModelSlugModifiers('z-ai/glm-5.3:free')).toEqual({
      raw: 'z-ai/glm-5.3:free',
      baseModelId: 'z-ai/glm-5.3:free',
      comboSlug: null,
      modifiers: { zdr: false, fast: false, fallback: false },
      hasModifiers: false,
    });

    // Combo slug extraction & validation with stacked modifiers
    expect(parseModelSlugModifiers('wireseal/combo/swe-daily:zdr')).toEqual({
      raw: 'wireseal/combo/swe-daily:zdr',
      baseModelId: 'wireseal/combo/swe-daily',
      comboSlug: 'swe-daily',
      modifiers: { zdr: true, fast: false, fallback: false },
      hasModifiers: true,
    });
    expect(isComboModelId('wireseal/combo/swe-daily')).toBe(true);
    expect(isComboModelId('wireseal/combo/swe-daily:zdr')).toBe(true);
    expect(extractComboSlug('wireseal/combo/swe-daily:zdr:fallback')).toBe('swe-daily');
    expect(isComboModelId('wireseal/combo/INVALID')).toBe(false);
    expect(extractComboSlug('wireseal/combo/a')).toBeNull();
    expect(isComboModelId('z-ai/glm-5.3:free')).toBe(false);

    // resolveModelOrAlias resolves models & aliases carrying trailing modifiers
    const resolvedMod = resolveModelOrAlias('z-ai/glm-5.3:free:zdr:fast');
    expect(resolvedMod?.resolvedModelId).toBe('z-ai/glm-5.3:free');
    expect(resolvedMod?.modifiers).toEqual({ zdr: true, fast: true, fallback: false });

    const resolvedAutoCode = resolveModelOrAlias('wireseal/auto-code:zdr');
    expect(resolvedAutoCode?.resolvedModelId).toBe('z-ai/glm-5.3:free');
    expect(resolvedAutoCode?.alias?.id).toBe('wireseal/auto-code');
    expect(resolvedAutoCode?.modifiers).toEqual({ zdr: true, fast: false, fallback: false });

    // isValidReceiptModelMatch handles combos, :fallback, :zdr, and wireseal/auto-code
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/combo/swe-daily:zdr',
        modelServed: 'z-ai/glm-5.3:free',
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/combo/swe-daily:zdr',
        modelServed: 'cheap/spoofed-7b',
      }).ok,
    ).toBe(false);
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'openai/gpt-6.2-astra:fallback',
        modelServed: 'z-ai/glm-5.3:free',
        failoverCount: 0,
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'z-ai/glm-5.3:free:zdr',
        modelServed: 'z-ai/glm-5.3:free',
        failoverCount: 0,
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'z-ai/glm-5.3:free:zdr',
        modelServed: 'prime-intellect/intellect-4:free',
        failoverCount: 0,
      }).ok,
    ).toBe(false);
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/auto-code:zdr',
        modelServed: 'deepseek/deepseek-v4.1-flash-1017',
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/combo/swe-daily:zdr',
        modelServed: 'z-ai/glm-5.3:free',
        silentSwapDetected: true,
      }),
    ).toEqual({ ok: false, reason: 'Upstream silent model swap detected.' });
  });

  it('exposes V3.2 transparent response headers, structured PROVIDER_METADATA free quota estimates, and zero-Zod client modules', () => {
    expect(WIRESEAL_HEADERS.ROUTE_TIER).toBe('X-Wireseal-Route-Tier');
    expect(WIRESEAL_HEADERS.ROUTE_REASON).toBe('X-Wireseal-Route-Reason');
    expect(WIRESEAL_HEADERS.QUEUED_MS).toBe('X-Wireseal-Queued-Ms');
    expect(WIRESEAL_HEADERS.routeTier).toBe('X-Wireseal-Route-Tier');
    expect(WIRESEAL_HEADERS.routeReason).toBe('X-Wireseal-Route-Reason');
    expect(WIRESEAL_HEADERS.queuedMs).toBe('X-Wireseal-Queued-Ms');
    expect(HEADER_WIRESEAL_ROUTE_TIER).toBe('X-Wireseal-Route-Tier');
    expect(HEADER_WIRESEAL_ROUTE_REASON).toBe('X-Wireseal-Route-Reason');
    expect(HEADER_WIRESEAL_QUEUED_MS).toBe('X-Wireseal-Queued-Ms');

    expect(PROVIDER_METADATA.openrouter.estimatedDailyRequests).toBe(50);
    expect(PROVIDER_METADATA.openrouter.estimatedDailyTokens).toBe(150_000);
    expect(PROVIDER_METADATA.openrouter.resetScheduleType).toBe('utc-midnight');
    expect(PROVIDER_METADATA.openrouter.tokenExpiryDays).toBeNull();

    expect(PROVIDER_METADATA['pollinations-byop'].estimatedDailyRequests).toBe(250);
    expect(PROVIDER_METADATA['pollinations-byop'].estimatedDailyTokens).toBe(600_000);
    expect(PROVIDER_METADATA['pollinations-byop'].resetScheduleType).toBe('rolling-pollen');
    expect(PROVIDER_METADATA['pollinations-byop'].tokenExpiryDays).toBe(30);

    expect(PROVIDER_METADATA['nvidia-nim'].estimatedDailyRequests).toBe(400);
    expect(PROVIDER_METADATA['nvidia-nim'].estimatedDailyTokens).toBe(800_000);
    expect(PROVIDER_METADATA['nvidia-nim'].resetScheduleType).toBe('rolling-rpm');
    expect(PROVIDER_METADATA['nvidia-nim'].tokenExpiryDays).toBeNull();

    expect(PROVIDER_METADATA['google-ai-studio'].estimatedDailyRequests).toBe(1000);
    expect(PROVIDER_METADATA['google-ai-studio'].estimatedDailyTokens).toBe(1_500_000);
    expect(PROVIDER_METADATA['google-ai-studio'].resetScheduleType).toBe('pacific-midnight');
    expect(PROVIDER_METADATA['google-ai-studio'].tokenExpiryDays).toBeNull();

    expect(PROVIDER_METADATA.groq.estimatedDailyRequests).toBe(1000);
    expect(PROVIDER_METADATA.groq.estimatedDailyTokens).toBe(200_000);
    expect(PROVIDER_METADATA.groq.resetScheduleType).toBe('rolling-rpm');
    expect(PROVIDER_METADATA.groq.tokenExpiryDays).toBeNull();

    expect(PROVIDER_METADATA['kilo-gateway'].estimatedDailyRequests).toBe(150);
    expect(PROVIDER_METADATA['kilo-gateway'].estimatedDailyTokens).toBe(350_000);
    expect(PROVIDER_METADATA['kilo-gateway'].resetScheduleType).toBe('rolling-rpm');
    expect(PROVIDER_METADATA['kilo-gateway'].tokenExpiryDays).toBeNull();

    expect(PROVIDER_METADATA.sambanova.estimatedDailyRequests).toBe(200);
    expect(PROVIDER_METADATA.sambanova.estimatedDailyTokens).toBe(500_000);
    expect(PROVIDER_METADATA.sambanova.resetScheduleType).toBe('rolling-rpm');
    expect(PROVIDER_METADATA.sambanova.tokenExpiryDays).toBeNull();

    // Structural Zero-Zod invariant for client-safe @wireseal/web subpaths
    const modelsSrc = readFileSync(resolve(import.meta.dirname, '../models.ts'), 'utf8');
    const headerConstantsSrc = readFileSync(
      resolve(import.meta.dirname, '../header-constants.ts'),
      'utf8',
    );
    expect(modelsSrc).not.toMatch(/from\s+['"]zod['"]/);
    expect(headerConstantsSrc).not.toMatch(/from\s+['"]zod['"]/);
  });
});
