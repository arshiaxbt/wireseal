// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_MODELS,
  CLOUDFLARE_ACCOUNT_ID_REGEX,
  COMBO_MODEL_PREFIX,
  COMBO_SLUG_REGEX,
  CURATED_MODELS,
  DECISION_MODELS,
  detectProviderFromKeyPrefix,
  ELITE_MODELS,
  estimateListPriceSavingsUsd,
  extractComboSlug,
  FEATURED_TOP_MODELS,
  formatNeverStopChain,
  getMediaModelById,
  getModelById,
  getNeverStopChainForModel,
  getProviderMetadata,
  HEADER_WIRESEAL_ATTEMPTED_PROVIDERS,
  HEADER_WIRESEAL_FAILOVER_COUNT,
  HEADER_WIRESEAL_FAILOVER_REASON,
  HEADER_WIRESEAL_MAPPED_FROM,
  HEADER_WIRESEAL_NEVER_STOP,
  HEADER_WIRESEAL_NEVER_STOP_ACTIVE,
  HEADER_WIRESEAL_QUEUED_MS,
  HEADER_WIRESEAL_ROUTE_REASON,
  HEADER_WIRESEAL_ROUTE_TIER,
  HEADER_WIRESEAL_SILENT_SWAP,
  HEADER_WIRESEAL_TOOL_SAFETY,
  HEADER_WIRESEAL_ZDR_ENFORCED,
  InMemoryReceiptStore,
  isComboModelId,
  isInlineModelChain,
  isValidReceiptModelMatch,
  LLM_PROVIDER_IDS,
  listMediaModels,
  listPublicModels,
  MAX_COMBO_STEPS,
  MAX_CREDENTIALS_PER_USER,
  MAX_USER_ROUTING_PRESETS,
  MEDIA_MODELS,
  MEDIA_ONLY_PROVIDER_IDS,
  MEDIA_SEMANTIC_ALIASES,
  OPTIONAL_BYOK_MODELS,
  parseCloudflareByokCredential,
  parseInlineModelChain,
  parseModelSlugModifiers,
  parseRoutingModifiers,
  POLLINATIONS_BYOP_MODELS,
  PROVIDER_LIST,
  PROVIDER_METADATA,
  QuotaSourceSchema,
  resolveMediaModelOrAlias,
  resolveModelOrAlias,
  SEMANTIC_ALIASES,
  SPECIALIST_EXTRA_MODELS,
  STARTER_COMBO_TEMPLATES,
  UPSTREAM_PROVIDER_IDS,
  UpstreamProviderIdSchema,
  WIRESEAL_HEADERS,
} from '../index.js';

describe('V3.5 Strictly-2026 Live-Verified 42-Model Ranked LLM Catalog, 50-Model Multimodal/Decision Catalog, Metadata & Aliases', () => {
  it('curates exact 42 strictly-2026 LLM models across 3 access tiers (12 OpenRouter :free + 14 Pollinations BYOP + 16 Free BYOK) and ranks 33 Famous Brands + 9 Specialist AI Labs cleanly', () => {
    expect(ELITE_MODELS).toHaveLength(12);
    expect(POLLINATIONS_BYOP_MODELS).toHaveLength(14);
    expect(OPTIONAL_BYOK_MODELS).toHaveLength(16);
    expect(ALL_MODELS).toHaveLength(42);
    expect(CURATED_MODELS).toBe(ALL_MODELS);
    expect(FEATURED_TOP_MODELS).toHaveLength(33);
    expect(SPECIALIST_EXTRA_MODELS).toHaveLength(9);

    // Every canonical ID must be unique, strictly 2026, and popularityRank strictly 1..42 ascending
    expect(new Set(ALL_MODELS.map((m) => m.id)).size).toBe(42);
    expect(ALL_MODELS.map((m) => m.popularityRank)).toEqual(
      Array.from({ length: 42 }, (_, idx) => idx + 1),
    );
    expect(ALL_MODELS.every((m) => m.releasedAt?.startsWith('2026-'))).toBe(true);
    expect(ALL_MODELS[0]?.id).toBe('openai/gpt-6.2-astra');
    expect(ALL_MODELS[0]?.name).toBe('OpenAI GPT-6.2 Astra');
    expect(getModelById('deepseek/deepseek-v4.1-flash-1017')?.name).toBe(
      'DeepSeek V4.1 Flash 1017',
    );
    expect(getModelById('x-ai/grok-4.20')?.name).toBe('xAI Grok 4.20');

    const expectedFeatured33 = [
      'openai/gpt-6.2-astra',
      'openai/gpt-6.2-sol',
      'google/gemini-helium',
      'moonshotai/kimi-k3.1-pro',
      'deepseek/deepseek-v4-pro',
      'deepseek/deepseek-v4.1-flash-1214',
      'x-ai/grok-4.7',
      'z-ai/glm-5.3:free',
      'google/gemini-4-hydrogen',
      'mistralai/mistral-large-4',
      'meta/muse-spark-open',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'openai/gpt-6.1-sol',
      'openai/gpt-6-astra',
      'openai/gpt-6.1-terra',
      'qwen/qwen3.5-397b-a17b',
      'qwen/qwen4-35b-a3b',
      'minimax/minimax-m3',
      'moonshotai/kimi-k3',
      'deepseek/deepseek-v4.1-flash-1017',
      'google/gemini-3.8-flash',
      'minimaxai/minimax-m3.1-flash',
      'z-ai/glm-5.3-flash',
      'openai/gpt-6-luna',
      'x-ai/grok-4.20',
      'nvidia/nemotron-3.5-super-vl:free',
      'google/gemma-4-31b-it:free',
      'qwen/qwen3.8-27b',
      'nvidia/nemotron-3.5-lightning:free',
      'qwen/qwen3.8-flash-next',
      'google/gemma-4-26b-a4b-it:free',
      'nvidia/nemotron-3.5-bolt-e4b',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    ];
    const expectedSpecialist9 = [
      'reflection/beam-contributor',
      'prime-intellect/intellect-4:free',
      'stepfun-ai/step-5-preview',
      'tencent/hy4-flash',
      'recursive/flint-v1.1:free',
      'scaledown/toolcall:free',
      'upstage/solar-mini-4-5-free',
      'particle-ai/particle-1:free',
      'liquid/lfm-3-1.7b:free',
    ];

    expect(FEATURED_TOP_MODELS.map((m) => m.id)).toEqual(expectedFeatured33);
    expect(FEATURED_TOP_MODELS.every((m) => m.isFeaturedTop === true && m.popularityRank <= 33)).toBe(
      true,
    );
    expect(SPECIALIST_EXTRA_MODELS.map((m) => m.id)).toEqual(expectedSpecialist9);
    expect(
      SPECIALIST_EXTRA_MODELS.every((m) => m.isFeaturedTop === false && m.popularityRank >= 34),
    ).toBe(true);
    expect(ALL_MODELS.map((m) => m.id)).toEqual([...expectedFeatured33, ...expectedSpecialist9]);

    // Verify paid, 2025, and explicitly pruned early-2026 models are absent
    for (const removedId of [
      'subquadratic/subq-savant-1.4',
      'meta/llama-4-maverick',
      'z-ai/glm-4.6v-flash',
      'z-ai/glm-4.7-flash',
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b',
      'openai/gpt-5.3-codex',
      'openai/gpt-5.4-mini',
      'openai/gpt-5.4-nano',
      'google/gemini-3.5-flash-lite',
      'cohere/command-a',
      'cohere/command-a-plus-05-2026',
      'cohere/command-a-03-2025',
      'cohere/north-mini-code-1.0',
      'thinkingmachines/inkling-2-small',
      'thinkingmachines/inkling-2-mini',
      'poolside/laguna-xs-2.1',
    ]) {
      expect(getModelById(removedId)).toBeUndefined();
      expect(resolveModelOrAlias(removedId)).toBeNull();
    }

    expect(ELITE_MODELS.map((m) => m.id)).toEqual([
      'z-ai/glm-5.3:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'nvidia/nemotron-3.5-super-vl:free',
      'google/gemma-4-31b-it:free',
      'nvidia/nemotron-3.5-lightning:free',
      'google/gemma-4-26b-a4b-it:free',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      'prime-intellect/intellect-4:free',
      'recursive/flint-v1.1:free',
      'scaledown/toolcall:free',
      'particle-ai/particle-1:free',
      'liquid/lfm-3-1.7b:free',
    ]);

    // Invariant: within every featured brand, popularityRank must strictly follow intelligence (R+C)/2 descending
    const byVendor = new Map<string, typeof FEATURED_TOP_MODELS[number][]>();
    for (const model of FEATURED_TOP_MODELS) {
      const vendor = model.id.split('/')[0] === 'minimaxai' ? 'minimax' : (model.id.split('/')[0] ?? '');
      const list = byVendor.get(vendor) ?? [];
      list.push(model);
      byVendor.set(vendor, list);
    }
    for (const [, vendorModels] of byVendor) {
      const sorted = [...vendorModels].sort((a, b) => a.popularityRank - b.popularityRank);
      for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1]!;
        const curr = sorted[i]!;
        const prevIntel = (prev.scores.reasoning + prev.scores.coding) / 2;
        const currIntel = (curr.scores.reasoning + curr.scores.coding) / 2;
        expect(prevIntel).toBeGreaterThanOrEqual(currIntel);
      }
    }

    expect(POLLINATIONS_BYOP_MODELS.map((m) => m.id)).toEqual([
      'openai/gpt-6.2-astra',
      'openai/gpt-6.2-sol',
      'x-ai/grok-4.7',
      'mistralai/mistral-large-4',
      'meta/muse-spark-open',
      'openai/gpt-6.1-sol',
      'openai/gpt-6-astra',
      'openai/gpt-6.1-terra',
      'minimax/minimax-m3',
      'moonshotai/kimi-k3',
      'deepseek/deepseek-v4.1-flash-1017',
      'openai/gpt-6-luna',
      'x-ai/grok-4.20',
      'tencent/hy4-flash',
    ]);
  });

  it('exports PROVIDER_METADATA and getProviderMetadata for all 18 approved single-credential zero-card providers (12 LLM + 6 Media/Audio/RAG/3D)', () => {
    expect(MAX_CREDENTIALS_PER_USER).toBe(54);
    expect(LLM_PROVIDER_IDS).toHaveLength(12);
    expect(MEDIA_ONLY_PROVIDER_IDS).toEqual([
      'elevenlabs',
      'cartesia',
      'inworld',
      'assemblyai',
      'jina',
      'tripo3d',
    ]);
    expect(UPSTREAM_PROVIDER_IDS).toEqual([
      'openrouter',
      'pollinations-byop',
      'nvidia-nim',
      'google-ai-studio',
      'groq',
      'kilo-gateway',
      'sambanova',
      'cloudflare-workers-ai',
      'requesty',
      'z-ai',
      'cohere',
      'modelscope',
      'elevenlabs',
      'cartesia',
      'inworld',
      'assemblyai',
      'jina',
      'tripo3d',
    ]);
    expect(Object.keys(PROVIDER_METADATA)).toHaveLength(18);
    expect(PROVIDER_LIST).toHaveLength(18);

    for (const id of UPSTREAM_PROVIDER_IDS) {
      expect(UpstreamProviderIdSchema.parse(id)).toBe(id);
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
      expect(meta.hardStopGuaranteed).toBe(true);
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
    expect(PROVIDER_METADATA['cloudflare-workers-ai'].privacyPolicy).toBe('zdr');
    expect(PROVIDER_METADATA['cloudflare-workers-ai'].keyPrefixHint).toBe('accountId:apiToken');
    expect(PROVIDER_METADATA['cloudflare-workers-ai'].signupUrl).toBe(
      'https://dash.cloudflare.com/profile/api-tokens',
    );
    expect(PROVIDER_METADATA['requesty'].inferenceBaseUrl).toBe('https://router.requesty.ai/v1');
    expect(PROVIDER_METADATA['requesty'].privacyPolicy).toBe('upstream-trains');
    expect(PROVIDER_METADATA['z-ai'].inferenceBaseUrl).toBe('https://api.z.ai/api/paas/v4');
    expect(PROVIDER_METADATA['z-ai'].privacyPolicy).toBe('upstream-trains');
    expect(PROVIDER_METADATA['cohere'].inferenceBaseUrl).toBe(
      'https://api.cohere.com/compatibility/v1',
    );
    expect(PROVIDER_METADATA['cohere'].complianceGate).toBe('cohere-non-commercial');
    expect(PROVIDER_METADATA['modelscope'].inferenceBaseUrl).toBe(
      'https://api-inference.modelscope.cn/v1',
    );
    expect(PROVIDER_METADATA['modelscope'].complianceGate).toBe('modelscope-cn-kyc');
    expect(getProviderMetadata('opencode-zen')).toBeUndefined();
    expect(getProviderMetadata('pollinations')).toBeUndefined();
    expect(UpstreamProviderIdSchema.safeParse('opencode-zen').success).toBe(false);
  });

  it('structurally enforces 100% Zero-Operator-AI-Spend, verified slugs, and compliance gates across all 12 providers', () => {
    const excludedProviders = new Set(['opencode-zen', 'pollinations', 'github-models', 'cerebras']);
    const deadSlugs = new Set([
      'subquadratic/subq-savant-1.4',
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
        if (route.provider === 'cohere') {
          expect(route.privacyPolicy).toBe('upstream-trains');
          expect(route.complianceGate).toBe('cohere-non-commercial');
        }
        if (route.provider === 'modelscope') {
          expect(route.privacyPolicy).toBe('upstream-trains');
          expect(route.complianceGate).toBe('modelscope-cn-kyc');
        }
        if (route.provider === 'cloudflare-workers-ai') {
          expect(route.privacyPolicy).toBe('zdr');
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

    // All 10 strictly-2026 LLM providers must be wired into the 45-model roster (z-ai & cohere retained in PROVIDER_METADATA for backwards-compat & upcoming embeddings)
    expect(usedProviders.size).toBe(10);
  });

  it('assigns Track A logprob probing accurately and verifies V3.5 deepened routes & 16 new 2026 main + subagent models', () => {
    const trackAModels = ALL_MODELS.filter((m) => m.probeTrack === 'track-a-logprob').map((m) => m.id);
    expect(trackAModels).toEqual([
      'deepseek/deepseek-v4.1-flash-1214',
      'prime-intellect/intellect-4:free',
      'recursive/flint-v1.1:free',
      'particle-ai/particle-1:free',
      'liquid/lfm-3-1.7b:free',
    ]);

    for (const model of ALL_MODELS) {
      expect(model.supportsLogprobs).toBe(model.probeTrack === 'track-a-logprob');
    }

    // Verified spec context & deepened multi-provider route counts
    expect(resolveModelOrAlias('google/gemini-4-hydrogen')?.model.contextLength).toBe(1_048_576);
    expect(resolveModelOrAlias('google/gemini-helium')?.model.contextLength).toBe(1_048_576);
    expect(resolveModelOrAlias('nvidia/nemotron-3-ultra-550b-a55b:free')?.model.routes).toHaveLength(5);
    expect(resolveModelOrAlias('google/gemma-4-31b-it:free')?.model.routes).toHaveLength(4);
    expect(resolveModelOrAlias('z-ai/glm-5.3:free')?.model.routes).toHaveLength(3);
    expect(resolveModelOrAlias('moonshotai/kimi-k3.1-pro')?.model.routes).toHaveLength(3);
    expect(resolveModelOrAlias('deepseek/deepseek-v4.1-flash-1017')?.model.routes).toHaveLength(2);
    expect(resolveModelOrAlias('qwen/qwen4-35b-a3b')?.model.routes).toHaveLength(2);
    expect(resolveModelOrAlias('stepfun-ai/step-5-preview')?.model.routes).toHaveLength(2);

    expect(
      resolveModelOrAlias('qwen/qwen3.8-27b')?.model.routes.map((r) => [r.provider, r.upstreamModelId, r.privacyPolicy]),
    ).toEqual([
      ['groq', 'qwen/qwen3.8-27b', 'zdr'],
      ['cloudflare-workers-ai', '@cf/qwen/qwen-3.8-27b', 'zdr'],
      ['modelscope', 'Qwen/Qwen3.8-27B', 'upstream-trains'],
    ]);

    // Verify new 2026 flagship + subagent additions
    expect(getModelById('deepseek/deepseek-v4-pro')?.releasedAt).toBe('2026-08-13');
    expect(getModelById('deepseek/deepseek-v4.1-flash-1214')?.releasedAt).toBe('2026-12-14');
    expect(getModelById('openai/gpt-6.1-sol')?.releasedAt).toBe('2026-09-29');
    expect(getModelById('openai/gpt-6-astra')?.releasedAt).toBe('2026-09-04');
    expect(getModelById('moonshotai/kimi-k3')?.releasedAt).toBe('2026-07-16');
    expect(getModelById('minimax/minimax-m3')?.releasedAt).toBe('2026-06-01');
    expect(getModelById('qwen/qwen3.5-397b-a17b')?.releasedAt).toBe('2026-02-16');
    expect(getModelById('scaledown/toolcall:free')?.isSubagent).toBe(true);
    expect(getModelById('particle-ai/particle-1:free')?.isSubagent).toBe(true);
    expect(getModelById('particle-ai/particle-1:free')?.supportsVision).toBe(true);
    expect(getModelById('particle-ai/particle-1:free')?.supportsLogprobs).toBe(true);
    expect(getModelById('scaledown/toolcall-fast:free')).toBeUndefined();
    expect(
      getModelById('nvidia/nemotron-3.5-lightning:free')?.routes.find((r) => r.provider === 'requesty')
        ?.upstreamModelId,
    ).toBe('nvidia/nemotron-3.5-lightning-30b-a3b');
    expect(getMediaModelById('openai/gpt-6-luna-decisions')?.isSubagent).toBe(true);
    expect(getMediaModelById('nvidia/nemotron-3.5-decision-8b')?.isSubagent).toBe(true);
    expect(getModelById('nvidia/nemotron-3.5-bolt-e4b')?.isSubagent).toBe(true);
    expect(getModelById('liquid/lfm-3-1.7b:free')?.isSubagent).toBe(true);
    expect(getModelById('nvidia/nemotron-3.5-lightning:free')?.routes).toHaveLength(5);
    expect(getModelById('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free')?.routes).toHaveLength(4);
    expect(getModelById('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free')?.inputModalities).toEqual([
      'text',
      'image',
      'audio',
      'video',
    ]);
  });

  it('resolves all 9 semantic aliases cleanly with valid targets & fallbacks and validates QuotaSource', () => {
    expect(SEMANTIC_ALIASES).toHaveLength(9);
    for (const alias of SEMANTIC_ALIASES) {
      expect(getModelById(alias.targetModelId)).toBeDefined();
      for (const fallbackId of alias.fallbackModelIds) {
        expect(getModelById(fallbackId)).toBeDefined();
      }
    }

    const neverStop = resolveModelOrAlias('wireseal/never-stop');
    expect(neverStop?.resolvedModelId).toBe('openai/gpt-6.2-astra');
    expect(neverStop?.alias?.fallbackModelIds).toEqual([
      'google/gemini-helium',
      'moonshotai/kimi-k3.1-pro',
      'z-ai/glm-5.3:free',
      'deepseek/deepseek-v4.1-flash-1017',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'google/gemini-4-hydrogen',
      'qwen/qwen3.8-27b',
    ]);
    expect(resolveModelOrAlias('wireseal/auto')?.resolvedModelId).toBe(
      'prime-intellect/intellect-4:free',
    );
    const autoCode = resolveModelOrAlias('wireseal/auto-code');
    expect(autoCode?.resolvedModelId).toBe('z-ai/glm-5.3:free');
    expect(autoCode?.alias?.category).toBe('coding');
    expect(resolveModelOrAlias('wireseal/flagship')?.resolvedModelId).toBe(
      'prime-intellect/intellect-4:free',
    );
    expect(resolveModelOrAlias('wireseal/subagent')?.resolvedModelId).toBe(
      'scaledown/toolcall:free',
    );
    expect(resolveModelOrAlias('wireseal/reasoning')?.resolvedModelId).toBe(
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    );
    expect(resolveModelOrAlias('wireseal/coding')?.resolvedModelId).toBe('z-ai/glm-5.3:free');
    expect(resolveModelOrAlias('wireseal/vision')?.resolvedModelId).toBe(
      'nvidia/nemotron-3.5-super-vl:free',
    );
    expect(resolveModelOrAlias('wireseal/fast')?.resolvedModelId).toBe(
      'qwen/qwen3.8-27b',
    );
    expect(resolveModelOrAlias('nonexistent/model')).toBeNull();

    expect(QuotaSourceSchema.parse('oauth-pollinations')).toBe('oauth-pollinations');
    expect(QuotaSourceSchema.parse('oauth-openrouter')).toBe('oauth-openrouter');
  });

  it('filters listPublicModels by zdrOnly, includeOptionalByok, accessMode, category, flagshipOnly, featuredOnly, and provider', () => {
    expect(listPublicModels()).toHaveLength(12);
    expect(listPublicModels({ includeOptionalByok: true })).toHaveLength(42);
    expect(listPublicModels({ accessMode: 'openrouter-free' })).toHaveLength(12);
    expect(listPublicModels({ accessMode: 'pollinations-byop' })).toHaveLength(14);
    expect(listPublicModels({ accessMode: 'free-byok' })).toHaveLength(16);
    expect(listPublicModels({ featuredOnly: true })).toHaveLength(33);

    const flagships = listPublicModels({ flagshipOnly: true });
    expect(flagships.length).toBeGreaterThanOrEqual(19);
    expect(flagships.every((m) => m.isFlagship === true)).toBe(true);
    expect(flagships.map((m) => m.id)).toEqual(
      expect.arrayContaining([
        'prime-intellect/intellect-4:free',
        'nvidia/nemotron-3-ultra-550b-a55b:free',
        'z-ai/glm-5.3:free',
        'openai/gpt-6.2-astra',
        'openai/gpt-6.2-sol',
        'openai/gpt-6.1-sol',
        'openai/gpt-6-astra',
        'x-ai/grok-4.7',
        'mistralai/mistral-large-4',
        'deepseek/deepseek-v4-pro',
        'deepseek/deepseek-v4.1-flash-1214',
        'deepseek/deepseek-v4.1-flash-1017',
        'moonshotai/kimi-k3.1-pro',
        'moonshotai/kimi-k3',
        'minimax/minimax-m3',
        'qwen/qwen3.5-397b-a17b',
        'reflection/beam-contributor',
        'stepfun-ai/step-5-preview',
        'google/gemini-helium',
        'google/gemini-4-hydrogen',
      ]),
    );

    expect(listPublicModels({ provider: 'groq' }).map((m) => m.id)).toEqual([
      'qwen/qwen3.8-27b',
    ]);
    expect(listPublicModels({ provider: 'kilo-gateway' })).toHaveLength(11);
    expect(listPublicModels({ provider: 'sambanova' })).toHaveLength(3);
    expect(listPublicModels({ provider: 'cloudflare-workers-ai' })).toHaveLength(1);
    expect(listPublicModels({ provider: 'requesty' })).toHaveLength(4);
    expect(listPublicModels({ provider: 'z-ai' })).toHaveLength(0);
    expect(listPublicModels({ provider: 'cohere' })).toHaveLength(0);
    expect(listPublicModels({ provider: 'modelscope' })).toHaveLength(10);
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
      'nvidia/nemotron-3.5-lightning:free',
      'qwen/qwen3.8-flash-next',
      'google/gemma-4-26b-a4b-it:free',
      'nvidia/nemotron-3.5-bolt-e4b',
      'tencent/hy4-flash',
      'scaledown/toolcall:free',
      'upstage/solar-mini-4-5-free',
      'particle-ai/particle-1:free',
      'liquid/lfm-3-1.7b:free',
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
    expect(estimateListPriceSavingsUsd('openai/gpt-6.2-astra', 1_000_000, 1_000_000)).toBe(36);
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
        modelServed: 'qwen/qwen3.8-27b',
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
      modifiers: { zdr: true, fast: false, fallback: false, neverStop: false },
      hasModifiers: true,
    });

    // Stacks multiple modifiers in any order & case-insensitively
    expect(parseModelSlugModifiers('wireseal/auto:zdr:fast')).toEqual({
      raw: 'wireseal/auto:zdr:fast',
      baseModelId: 'wireseal/auto',
      comboSlug: null,
      modifiers: { zdr: true, fast: true, fallback: false, neverStop: false },
      hasModifiers: true,
    });
    expect(parseModelSlugModifiers('z-ai/glm-5.3:free:FALLBACK:ZDR:Fast')).toEqual({
      raw: 'z-ai/glm-5.3:free:FALLBACK:ZDR:Fast',
      baseModelId: 'z-ai/glm-5.3:free',
      comboSlug: null,
      modifiers: { zdr: true, fast: true, fallback: true, neverStop: false },
      hasModifiers: true,
    });

    // Standalone :fallback modifier
    expect(parseModelSlugModifiers('openai/gpt-6.2-astra:fallback')).toEqual({
      raw: 'openai/gpt-6.2-astra:fallback',
      baseModelId: 'openai/gpt-6.2-astra',
      comboSlug: null,
      modifiers: { zdr: false, fast: false, fallback: true, neverStop: false },
      hasModifiers: true,
    });

    // :never-stop modifier (standalone and combined with :zdr and :fast via parseRoutingModifiers alias)
    expect(parseRoutingModifiers('openai/gpt-6.2-astra:never-stop')).toEqual({
      raw: 'openai/gpt-6.2-astra:never-stop',
      baseModelId: 'openai/gpt-6.2-astra',
      comboSlug: null,
      modifiers: { zdr: false, fast: false, fallback: false, neverStop: true },
      hasModifiers: true,
    });
    expect(parseRoutingModifiers('openai/gpt-6.2-astra:zdr:NEVER-STOP:fast')).toEqual({
      raw: 'openai/gpt-6.2-astra:zdr:NEVER-STOP:fast',
      baseModelId: 'openai/gpt-6.2-astra',
      comboSlug: null,
      modifiers: { zdr: true, fast: true, fallback: false, neverStop: true },
      hasModifiers: true,
    });

    // Does NOT strip wireseal/fast (slash, not colon) or :free alone
    expect(parseModelSlugModifiers('wireseal/fast')).toEqual({
      raw: 'wireseal/fast',
      baseModelId: 'wireseal/fast',
      comboSlug: null,
      modifiers: { zdr: false, fast: false, fallback: false, neverStop: false },
      hasModifiers: false,
    });
    expect(parseModelSlugModifiers('z-ai/glm-5.3:free')).toEqual({
      raw: 'z-ai/glm-5.3:free',
      baseModelId: 'z-ai/glm-5.3:free',
      comboSlug: null,
      modifiers: { zdr: false, fast: false, fallback: false, neverStop: false },
      hasModifiers: false,
    });

    // Combo slug extraction & validation with stacked modifiers
    expect(parseModelSlugModifiers('wireseal/combo/swe-daily:zdr')).toEqual({
      raw: 'wireseal/combo/swe-daily:zdr',
      baseModelId: 'wireseal/combo/swe-daily',
      comboSlug: 'swe-daily',
      modifiers: { zdr: true, fast: false, fallback: false, neverStop: false },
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
    expect(resolvedMod?.modifiers).toEqual({ zdr: true, fast: true, fallback: false, neverStop: false });

    const resolvedAutoCode = resolveModelOrAlias('wireseal/auto-code:zdr');
    expect(resolvedAutoCode?.resolvedModelId).toBe('z-ai/glm-5.3:free');
    expect(resolvedAutoCode?.alias?.id).toBe('wireseal/auto-code');
    expect(resolvedAutoCode?.modifiers).toEqual({ zdr: true, fast: false, fallback: false, neverStop: false });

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

  it('exposes V3.2/V3.4 transparent response headers, structured PROVIDER_METADATA free quota estimates, and zero-Zod client modules', () => {
    expect(WIRESEAL_HEADERS.ROUTE_TIER).toBe('X-Wireseal-Route-Tier');
    expect(WIRESEAL_HEADERS.ROUTE_REASON).toBe('X-Wireseal-Route-Reason');
    expect(WIRESEAL_HEADERS.QUEUED_MS).toBe('X-Wireseal-Queued-Ms');
    expect(WIRESEAL_HEADERS.FAILOVER_REASON).toBe('X-Wireseal-Failover-Reason');
    expect(WIRESEAL_HEADERS.routeTier).toBe('X-Wireseal-Route-Tier');
    expect(WIRESEAL_HEADERS.routeReason).toBe('X-Wireseal-Route-Reason');
    expect(WIRESEAL_HEADERS.queuedMs).toBe('X-Wireseal-Queued-Ms');
    expect(WIRESEAL_HEADERS.failoverReason).toBe('X-Wireseal-Failover-Reason');
    expect(HEADER_WIRESEAL_ROUTE_TIER).toBe('X-Wireseal-Route-Tier');
    expect(HEADER_WIRESEAL_ROUTE_REASON).toBe('X-Wireseal-Route-Reason');
    expect(HEADER_WIRESEAL_QUEUED_MS).toBe('X-Wireseal-Queued-Ms');
    expect(HEADER_WIRESEAL_FAILOVER_REASON).toBe('X-Wireseal-Failover-Reason');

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

    expect(PROVIDER_METADATA.groq.estimatedDailyRequests).toBe(400);
    expect(PROVIDER_METADATA.groq.estimatedDailyTokens).toBe(800_000);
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

    expect(PROVIDER_METADATA['cloudflare-workers-ai'].estimatedDailyRequests).toBe(500);
    expect(PROVIDER_METADATA['cloudflare-workers-ai'].estimatedDailyTokens).toBe(750_000);
    expect(PROVIDER_METADATA['cloudflare-workers-ai'].resetScheduleType).toBe('utc-midnight');
    expect(PROVIDER_METADATA['cloudflare-workers-ai'].tokenExpiryDays).toBeNull();

    expect(PROVIDER_METADATA.requesty.estimatedDailyRequests).toBe(200);
    expect(PROVIDER_METADATA.requesty.estimatedDailyTokens).toBe(320_000);
    expect(PROVIDER_METADATA.requesty.resetScheduleType).toBe('utc-midnight');
    expect(PROVIDER_METADATA.requesty.tokenExpiryDays).toBeNull();

    expect(PROVIDER_METADATA['z-ai'].estimatedDailyRequests).toBe(400);
    expect(PROVIDER_METADATA['z-ai'].estimatedDailyTokens).toBe(600_000);
    expect(PROVIDER_METADATA['z-ai'].resetScheduleType).toBe('rolling-rpm');
    expect(PROVIDER_METADATA['z-ai'].tokenExpiryDays).toBeNull();

    expect(PROVIDER_METADATA.cohere.estimatedDailyRequests).toBe(33);
    expect(PROVIDER_METADATA.cohere.estimatedDailyTokens).toBe(50_000);
    expect(PROVIDER_METADATA.cohere.resetScheduleType).toBe('rolling-rpm');
    expect(PROVIDER_METADATA.cohere.tokenExpiryDays).toBeNull();

    expect(PROVIDER_METADATA.modelscope.estimatedDailyRequests).toBe(2000);
    expect(PROVIDER_METADATA.modelscope.estimatedDailyTokens).toBe(2_000_000);
    expect(PROVIDER_METADATA.modelscope.resetScheduleType).toBe('utc-midnight');
    expect(PROVIDER_METADATA.modelscope.tokenExpiryDays).toBeNull();

    // Structural Zero-Zod invariant for client-safe @wireseal/web subpaths
    const modelsSrc = readFileSync(resolve(import.meta.dirname, '../models.ts'), 'utf8');
    const headerConstantsSrc = readFileSync(
      resolve(import.meta.dirname, '../header-constants.ts'),
      'utf8',
    );
    expect(modelsSrc).not.toMatch(/from\s+['"]zod['"]/);
    expect(headerConstantsSrc).not.toMatch(/from\s+['"]zod['"]/);
  });

  it('validates STARTER_COMBO_TEMPLATES, detectProviderFromKeyPrefix, and SSRF-safe parseCloudflareByokCredential', () => {
    expect(STARTER_COMBO_TEMPLATES).toHaveLength(4);
    expect(STARTER_COMBO_TEMPLATES.map((t) => t.slug)).toEqual([
      'endless-flagship',
      'endless-coding',
      'subagent-swarm',
      'strict-zdr',
    ]);

    for (const tpl of STARTER_COMBO_TEMPLATES) {
      expect(COMBO_SLUG_REGEX.test(tpl.slug)).toBe(true);
      expect(tpl.steps.length).toBeGreaterThanOrEqual(3);
      expect(tpl.steps.length).toBeLessThanOrEqual(MAX_COMBO_STEPS);
      for (const step of tpl.steps) {
        const model = getModelById(step.modelId);
        expect(model).toBeDefined();
        if (tpl.zdrOnly) {
          expect(model?.privacyPolicy).toBe('zdr');
        }
      }
    }

    const validCfAccount = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    expect(CLOUDFLARE_ACCOUNT_ID_REGEX.test(validCfAccount)).toBe(true);
    expect(parseCloudflareByokCredential(`${validCfAccount}:cf_live_token_123456`)).toEqual({
      accountId: validCfAccount,
      apiToken: 'cf_live_token_123456',
    });

    // Strict SSRF rejection tests
    expect(parseCloudflareByokCredential('')).toBeNull();
    expect(parseCloudflareByokCredential('not-a-valid-cred')).toBeNull();
    expect(parseCloudflareByokCredential(`${validCfAccount.toUpperCase()}:cf_live_token_123456`)).toBeNull();
    expect(parseCloudflareByokCredential('../../../etc/passwd:cf_live_token_123456')).toBeNull();
    expect(parseCloudflareByokCredential('a1b2c3d4e5f60718293a4b5c6d7e8f9:cf_live_token_123456')).toBeNull();
    expect(parseCloudflareByokCredential(`${validCfAccount}a:cf_live_token_123456`)).toBeNull();
    expect(parseCloudflareByokCredential(`${validCfAccount}?foo=bar:cf_live_token_123456`)).toBeNull();
    expect(parseCloudflareByokCredential(`${validCfAccount}:short`)).toBeNull();
    expect(parseCloudflareByokCredential(`${validCfAccount}:bad token with space`)).toBeNull();
    expect(parseCloudflareByokCredential(`${validCfAccount}:extra:colon_token`)).toBeNull();

    // Key prefix detection
    expect(detectProviderFromKeyPrefix('sk-or-v1-abc123456')).toBe('openrouter');
    expect(detectProviderFromKeyPrefix('nvapi-abc123456')).toBe('nvidia-nim');
    expect(detectProviderFromKeyPrefix('AIzaSyD1234567890')).toBe('google-ai-studio');
    expect(detectProviderFromKeyPrefix('gsk_abc1234567890')).toBe('groq');
    expect(detectProviderFromKeyPrefix('kilo_pat_abc123456')).toBe('kilo-gateway');
    expect(detectProviderFromKeyPrefix('kilo_bot_abc123456')).toBe('kilo-gateway');
    expect(detectProviderFromKeyPrefix('rqsty-abc123456')).toBe('requesty');
    expect(detectProviderFromKeyPrefix('ms-abc123456')).toBe('modelscope');
    expect(detectProviderFromKeyPrefix('jina_abc123456')).toBe('jina');
    expect(detectProviderFromKeyPrefix('tsk_abc123456')).toBe('tripo3d');
    expect(detectProviderFromKeyPrefix('sk_car_abc123456')).toBe('cartesia');
    expect(detectProviderFromKeyPrefix('sk_pollinations_123')).toBe('pollinations-byop');
    expect(detectProviderFromKeyPrefix(`${validCfAccount}:cf_live_token_123456`)).toBe(
      'cloudflare-workers-ai',
    );
    expect(detectProviderFromKeyPrefix(`${validCfAccount}.AbCdEfGh12345678`)).toBe('z-ai');
    expect(detectProviderFromKeyPrefix('')).toBeNull();
    expect(detectProviderFromKeyPrefix('generic-opaque-key-1234567890')).toBeNull();
  });

  it('curates 50 strictly-2026 multimodal & decision models (incl. 15 Decision models) & 8 aliases across Image, Audio, Decision, 3D/Video, and RAG/OCR with zero duplicate IDs and 100% Zero-Operator-AI-Spend', () => {
    expect(MEDIA_MODELS).toHaveLength(50);
    expect(new Set(MEDIA_MODELS.map((m) => m.id)).size).toBe(50);
    expect(MEDIA_MODELS.map((m) => m.popularityRank)).toEqual(
      Array.from({ length: 50 }, (_, idx) => idx + 1),
    );
    expect(MEDIA_MODELS.every((m) => m.releasedAt.startsWith('2026-'))).toBe(true);
    expect(listMediaModels({ tabGroup: 'image' })).toHaveLength(7);
    expect(listMediaModels({ tabGroup: 'audio' })).toHaveLength(14);
    expect(listMediaModels({ tabGroup: '3d-video' })).toHaveLength(4);
    expect(listMediaModels({ tabGroup: 'rag-ocr' })).toHaveLength(10);
    expect(listMediaModels({ tabGroup: 'decision' })).toHaveLength(15);
    expect(DECISION_MODELS).toHaveLength(15);
    expect(DECISION_MODELS.every((m) => m.modality === 'decision' && m.endpoint === '/v1/decisions')).toBe(
      true,
    );

    // Strictly ZERO duplicate IDs between ALL_MODELS (42 LLMs) and MEDIA_MODELS (50 Multimodal/Decision)
    const llmIds = new Set(ALL_MODELS.map((m) => m.id));
    for (const media of MEDIA_MODELS) {
      expect(llmIds.has(media.id)).toBe(false);
    }

    // Verify key 2026 Decision models and multi-pool failover routes
    expect(getMediaModelById('google/gemini-decision-2')?.routes[0]?.provider).toBe('google-ai-studio');
    expect(getMediaModelById('perplexity/pplx-decider-v1.3:free')?.routes.map((r) => r.provider)).toEqual([
      'openrouter',
      'nvidia-nim',
    ]);
    expect(getMediaModelById('nvidia/nemotron-3.5-decision-8b')?.routes.map((r) => r.provider)).toEqual([
      'openrouter',
      'nvidia-nim',
    ]);
    expect(getMediaModelById('respan/span-01-lite:free')?.routes.map((r) => r.provider)).toEqual([
      'openrouter',
      'pollinations-byop',
    ]);
    expect(getMediaModelById('cloudflare/clef-2')?.routes[0]?.upstreamModelId).toBe('@cf/cloudflare/clef-2');
    expect(getMediaModelById('langchain/raven-1:free')?.routes[0]?.provider).toBe('openrouter');
    expect(getMediaModelById('openai/gpt-6-luna-decisions')?.routes[0]?.provider).toBe('pollinations-byop');
    expect(getMediaModelById('microsoft/microsoft-decision-1.1')?.routes[0]?.provider).toBe('pollinations-byop');

    for (const model of MEDIA_MODELS) {
      expect(model.routes.length).toBeGreaterThan(0);
      for (const route of model.routes) {
        expect(route.requiresUserCredential).toBe(true);
        expect(UPSTREAM_PROVIDER_IDS).toContain(route.provider);
        if (route.provider === 'google-ai-studio') {
          expect(route.privacyPolicy).toBe('upstream-trains');
          expect(route.complianceGate).toBe('google-geo');
        }
        if (route.provider === 'nvidia-nim') {
          expect(route.privacyPolicy).toBe('upstream-trains');
          expect(route.complianceGate).toBe('nim-non-commercial');
        }
        if (route.provider === 'pollinations-byop') {
          expect(route.complianceGate).toBe('pollinations-quest-balance');
        }
        if (route.provider === 'cloudflare-workers-ai') {
          expect(route.privacyPolicy).toBe('zdr');
        }
      }
    }

    expect(MEDIA_SEMANTIC_ALIASES).toHaveLength(8);
    for (const alias of MEDIA_SEMANTIC_ALIASES) {
      expect(getMediaModelById(alias.targetModelId)).toBeDefined();
      for (const fb of alias.fallbackModelIds) {
        expect(getMediaModelById(fb)).toBeDefined();
      }
      expect(resolveMediaModelOrAlias(alias.id)?.model.id).toBe(alias.targetModelId);
    }
    expect(resolveMediaModelOrAlias('wireseal/decision')?.model.id).toBe(
      'perplexity/pplx-decider-v1.3:free',
    );

    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/decision',
        modelServed: 'google/gemini-decision-2',
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'cloudflare/clef-2',
        modelServed: 'cloudflare/clef-2',
      }),
    ).toEqual({ ok: true });

    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/image',
        modelServed: 'black-forest-labs/flux-3-image-klein',
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'cartesia/sonic-3.6',
        modelServed: 'cartesia/sonic-3.6',
      }),
    ).toEqual({ ok: true });

    // Inline ordered failover chains: parse & strictly enforce Zero-Silent-Swap receipt membership
    expect(isInlineModelChain('openai/gpt-6.2-astra,openai/gpt-6.1-sol,moonshotai/kimi-k3')).toBe(
      true,
    );
    expect(isInlineModelChain('openai/gpt-6.2-astra')).toBe(false);

    const parsedChain = parseInlineModelChain(
      'openai/gpt-6.2-astra, openai/gpt-6.1-sol, moonshotai/kimi-k3:zdr',
    );
    expect(parsedChain?.modelIds).toEqual([
      'openai/gpt-6.2-astra',
      'openai/gpt-6.1-sol',
      'moonshotai/kimi-k3',
    ]);
    expect(parsedChain?.modifiers).toEqual({ zdr: true, fast: false, fallback: false, neverStop: false });
    expect(parsedChain?.invalidStep).toBeUndefined();

    expect(
      isValidReceiptModelMatch({
        modelRequested: 'openai/gpt-6.2-astra,openai/gpt-6.1-sol,moonshotai/kimi-k3',
        modelServed: 'moonshotai/kimi-k3',
        failoverCount: 2,
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'openai/gpt-6.2-astra,openai/gpt-6.1-sol,moonshotai/kimi-k3',
        modelServed: 'liquid/lfm-3-1.7b:free',
        failoverCount: 1,
      }).ok,
    ).toBe(false);

    // Structural Zero-Zod invariant for client-safe media-models subpath
    const mediaModelsSrc = readFileSync(resolve(import.meta.dirname, '../media-models.ts'), 'utf8');
    expect(mediaModelsSrc).not.toMatch(/from\s+['"]zod['"]/);
  });

  it('builds deterministic 4-model cross-provider Never-Stop chains, headers, and receipt model matching (V3.6 Never-Stop Mode)', () => {
    // Canonical headers
    expect(WIRESEAL_HEADERS.NEVER_STOP).toBe('X-Wireseal-Never-Stop');
    expect(WIRESEAL_HEADERS.NEVER_STOP_ACTIVE).toBe('X-Wireseal-Never-Stop-Active');
    expect(WIRESEAL_HEADERS.neverStop).toBe('X-Wireseal-Never-Stop');
    expect(WIRESEAL_HEADERS.neverStopActive).toBe('X-Wireseal-Never-Stop-Active');
    expect(HEADER_WIRESEAL_NEVER_STOP).toBe('X-Wireseal-Never-Stop');
    expect(HEADER_WIRESEAL_NEVER_STOP_ACTIVE).toBe('X-Wireseal-Never-Stop-Active');

    // Marquee single-pool flagships produce deterministic 4-model chains spanning distinct providers
    expect(getNeverStopChainForModel('openai/gpt-6.2-astra')).toEqual([
      'openai/gpt-6.2-astra',
      'google/gemini-helium',
      'moonshotai/kimi-k3.1-pro',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    ]);
    expect(formatNeverStopChain('openai/gpt-6.2-astra')).toBe(
      'openai/gpt-6.2-astra,google/gemini-helium,moonshotai/kimi-k3.1-pro,nvidia/nemotron-3-ultra-550b-a55b:free',
    );
    expect(getNeverStopChainForModel('openai/gpt-6.2-sol')).toEqual([
      'openai/gpt-6.2-sol',
      'z-ai/glm-5.3:free',
      'google/gemini-4-hydrogen',
      'moonshotai/kimi-k3.1-pro',
    ]);
    expect(getNeverStopChainForModel('x-ai/grok-4.7')).toEqual([
      'x-ai/grok-4.7',
      'google/gemini-helium',
      'moonshotai/kimi-k3.1-pro',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    ]);
    expect(getNeverStopChainForModel('google/gemini-helium')[0]).toBe('google/gemini-helium');
    // Non-Pollinations primary prefers a free-daily-reset flagship peer BEFORE Pollinations-only gpt-6.2-astra!
    expect(getNeverStopChainForModel('google/gemini-helium')[1]).toBe('moonshotai/kimi-k3.1-pro');

    // ZDR-only Never-Stop chain excludes non-ZDR peers (e.g. google/gemini-helium)
    const zdrChain = getNeverStopChainForModel('openai/gpt-6.2-astra', { zdrOnly: true });
    expect(zdrChain).toHaveLength(4);
    expect(zdrChain[0]).toBe('openai/gpt-6.2-astra');
    expect(zdrChain).not.toContain('google/gemini-helium');
    for (const id of zdrChain) {
      expect(getModelById(id)?.routes.some((r) => r.privacyPolicy === 'zdr')).toBe(true);
    }
    expect(formatNeverStopChain('openai/gpt-6.2-astra:zdr')).toBe(`${zdrChain.join(',')}:zdr`);

    // Every single LLM in ALL_MODELS yields a valid 4-model unique chain with distinct provider peer #1
    for (const model of ALL_MODELS) {
      const chain = getNeverStopChainForModel(model.id);
      expect(chain).toHaveLength(4);
      expect(new Set(chain).size).toBe(4);
      expect(chain[0]).toBe(model.id);
      const formatted = formatNeverStopChain(model.id);
      const reparsed = parseInlineModelChain(formatted);
      expect(reparsed?.invalidStep).toBeUndefined();
      expect(reparsed?.modelIds).toEqual(chain);
      if (model.routes.length === 1) {
        const singleProvider = model.routes[0]!.provider;
        const peer1 = getModelById(chain[1]!);
        expect(peer1?.routes.some((r) => r.provider !== singleProvider)).toBe(true);
      }
    }

    // wireseal/never-stop alias returns its full ordered cascade
    expect(getNeverStopChainForModel('wireseal/never-stop')).toEqual([
      'openai/gpt-6.2-astra',
      'google/gemini-helium',
      'moonshotai/kimi-k3.1-pro',
      'z-ai/glm-5.3:free',
      'deepseek/deepseek-v4.1-flash-1017',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'google/gemini-4-hydrogen',
      'qwen/qwen3.8-27b',
    ]);

    // Receipt model-match allows :never-stop, wireseal/never-stop, and neverStopActive receipts,
    // while strictly rejecting silent swaps and unflagged bare pinned mismatches!
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/never-stop',
        modelServed: 'google/gemini-helium',
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'openai/gpt-6.2-astra:never-stop',
        modelServed: 'google/gemini-helium',
        failoverCount: 0,
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'openai/gpt-6.2-astra',
        modelServed: 'google/gemini-helium',
        failoverCount: 0,
        neverStopActive: true,
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'openai/gpt-6.2-astra',
        modelServed: 'google/gemini-helium',
        failoverCount: 0,
      }).ok,
    ).toBe(false);
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'openai/gpt-6.2-astra:never-stop',
        modelServed: 'google/gemini-helium',
        silentSwapDetected: true,
      }).ok,
    ).toBe(false);
  });
});
