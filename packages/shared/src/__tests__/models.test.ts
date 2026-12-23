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

describe('V4.0 100% $0.00 Recurring Zero-Card 38-Model 2026 LLM Catalog, 45-Model Multimodal/Decision Catalog, Metadata & Aliases', () => {
  it('curates exact 38 strictly-2026 $0 recurring LLM models across 2 access tiers (12 OpenRouter :free + 26 Free BYOK) and ranks 29 Featured + 9 Specialist cleanly', () => {
    expect(ELITE_MODELS).toHaveLength(12);
    expect(OPTIONAL_BYOK_MODELS).toHaveLength(26);
    expect(ALL_MODELS).toHaveLength(38);
    expect(CURATED_MODELS).toBe(ALL_MODELS);
    expect(FEATURED_TOP_MODELS).toHaveLength(29);
    expect(SPECIALIST_EXTRA_MODELS).toHaveLength(9);

    // Every canonical ID must be unique, strictly 2026, and popularityRank strictly 1..38 ascending
    expect(new Set(ALL_MODELS.map((m) => m.id)).size).toBe(38);
    expect(ALL_MODELS.map((m) => m.popularityRank)).toEqual(
      Array.from({ length: 38 }, (_, idx) => idx + 1),
    );
    expect(ALL_MODELS.every((m) => m.releasedAt?.startsWith('2026-'))).toBe(true);
    expect(ALL_MODELS[0]?.id).toBe('google/gemini-helium');
    expect(ALL_MODELS[0]?.name).toBe('Gemini Helium');
    expect(getModelById('deepseek/deepseek-v4.1-flash-1017')?.name).toBe(
      'DeepSeek V4.1 Flash 1017',
    );
    expect(getModelById('thinkingmachines/inkling-2-small')?.name).toBe(
      'Inkling 2 Small (594B MoE)',
    );

    const expectedFeatured29 = [
      'google/gemini-helium',
      'thinkingmachines/inkling-2-small',
      'moonshotai/kimi-k3.1-pro',
      'deepseek/deepseek-v4-pro',
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'google/gemini-4-hydrogen',
      'cohere/command-a-plus-05-2026',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'qwen/qwen3.5-397b-a17b',
      'qwen/qwen4-35b-a3b',
      'cohere/north-mini-code-1.0',
      'poolside/laguna-xs-2.1',
      'minimax/minimax-m3',
      'deepseek/deepseek-v4.1-flash-1017',
      'google/gemini-3.8-flash',
      'google/gemini-3.6-flash',
      'minimaxai/minimax-m3.1-flash',
      'z-ai/glm-5.3-flash',
      'thinkingmachines/inkling-2-mini',
      'nvidia/nemotron-3.5-super-vl:free',
      'google/gemma-4-31b-it:free',
      'qwen/qwen3.8-27b',
      'nvidia/nemotron-3.5-lightning:free',
      'qwen/qwen3.8-flash-next',
      'google/gemini-3.5-flash-lite',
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

    expect(FEATURED_TOP_MODELS.map((m) => m.id)).toEqual(expectedFeatured29);
    expect(FEATURED_TOP_MODELS.every((m) => m.isFeaturedTop === true && m.popularityRank <= 29)).toBe(
      true,
    );
    expect(SPECIALIST_EXTRA_MODELS.map((m) => m.id)).toEqual(expectedSpecialist9);
    expect(
      SPECIALIST_EXTRA_MODELS.every((m) => m.isFeaturedTop === false && m.popularityRank >= 30),
    ).toBe(true);
    expect(ALL_MODELS.map((m) => m.id)).toEqual([...expectedFeatured29, ...expectedSpecialist9]);

    // Verify all 11 Pollinations-only finite-Pollen LLMs and retired/paid models are strictly absent
    for (const removedId of [
      'openai/gpt-6.2-astra',
      'openai/gpt-6.2-sol',
      'openai/gpt-6.1-sol',
      'openai/gpt-6-astra',
      'openai/gpt-6.1-terra',
      'openai/gpt-6-luna',
      'x-ai/grok-4.7',
      'x-ai/grok-4.20',
      'mistralai/mistral-large-4',
      'meta/muse-spark-open',
      'moonshotai/kimi-k3',
      'subquadratic/subq-savant-1.4',
      'meta/llama-4-maverick',
      'z-ai/glm-4.6v-flash',
      'z-ai/glm-4.7-flash',
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b',
      'scaledown/toolcall-fast:free',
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
    const byVendor = new Map<string, (typeof FEATURED_TOP_MODELS)[number][]>();
    for (const model of FEATURED_TOP_MODELS) {
      const vendor =
        model.id.split('/')[0] === 'minimaxai' ? 'minimax' : (model.id.split('/')[0] ?? '');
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
  });

  it('exports PROVIDER_METADATA and getProviderMetadata for all 19 approved zero-card recurring $0.00 providers (16 LLM + 3 Media)', () => {
    expect(MAX_CREDENTIALS_PER_USER).toBe(60);
    expect(LLM_PROVIDER_IDS).toHaveLength(16);
    expect(MEDIA_ONLY_PROVIDER_IDS).toEqual(['elevenlabs', 'cartesia', 'inworld']);
    expect(UPSTREAM_PROVIDER_IDS).toEqual([
      'openrouter',
      'google-ai-studio',
      'nvidia-nim',
      'groq',
      'cloudflare-workers-ai',
      'kilo-gateway',
      'requesty',
      'cohere',
      'vaaya',
      'clod',
      'freeinference',
      'orcarouter',
      'bazaarlink',
      'nous-portal',
      'amd-token-factory',
      'modelscope',
      'elevenlabs',
      'cartesia',
      'inworld',
    ]);
    expect(Object.keys(PROVIDER_METADATA)).toHaveLength(19);
    expect(PROVIDER_LIST).toHaveLength(19);

    for (const id of UPSTREAM_PROVIDER_IDS) {
      expect(UpstreamProviderIdSchema.parse(id)).toBe(id);
      const meta = getProviderMetadata(id);
      expect(meta).toBe(PROVIDER_METADATA[id]);
      expect(meta.id).toBe(id);
      expect(meta.name.length).toBeGreaterThan(2);
      expect(meta.shortName.length).toBeGreaterThan(1);
      expect(['openrouter-free', 'free-byok']).toContain(meta.accessMode);
      expect(meta.inferenceBaseUrl).toMatch(/^https:\/\//);
      expect(meta.signupUrl).toMatch(/^https:\/\//);
      expect(meta.keyPrefixHint.length).toBeGreaterThan(2);
      expect(meta.freeLimits.length).toBeGreaterThan(10);
      expect(['zdr', 'upstream-trains']).toContain(meta.privacyPolicy);
      expect(meta.hardStopGuaranteed).toBe(true);
      expect(meta.badgeLabel.length).toBeGreaterThan(2);
    }

    // Core + 7 new recurring $0 providers verified endpoints, privacy, and gates
    expect(PROVIDER_METADATA['openrouter'].oauthSupported).toBe(true);
    expect(PROVIDER_METADATA['google-ai-studio'].complianceGate).toBe('google-geo');
    expect(PROVIDER_METADATA['nvidia-nim'].complianceGate).toBe('nim-non-commercial');
    expect(PROVIDER_METADATA['cloudflare-workers-ai'].privacyPolicy).toBe('zdr');
    expect(PROVIDER_METADATA['cloudflare-workers-ai'].keyPrefixHint).toBe('accountId:apiToken');
    expect(PROVIDER_METADATA['cohere'].complianceGate).toBe('cohere-non-commercial');
    expect(PROVIDER_METADATA['cohere'].resetSchedule).toBe('Monthly Reset');
    expect(PROVIDER_METADATA['cohere'].resetScheduleType).toBe('monthly-reset');
    expect(PROVIDER_METADATA['vaaya'].inferenceBaseUrl).toBe('https://vaaya.ai/api/llm/v1');
    expect(PROVIDER_METADATA['vaaya'].privacyPolicy).toBe('zdr');
    expect(PROVIDER_METADATA['vaaya'].resetSchedule).toBe('18:30 UTC');
    expect(PROVIDER_METADATA['clod'].inferenceBaseUrl).toBe('https://api.clod.io/v1');
    expect(PROVIDER_METADATA['clod'].privacyPolicy).toBe('zdr');
    expect(PROVIDER_METADATA['freeinference'].inferenceBaseUrl).toBe('https://freeinference.org/v1');
    expect(PROVIDER_METADATA['freeinference'].complianceGate).toBe('harvard-research-logging');
    expect(PROVIDER_METADATA['orcarouter'].inferenceBaseUrl).toBe('https://api.orcarouter.ai/v1');
    expect(PROVIDER_METADATA['bazaarlink'].inferenceBaseUrl).toBe('https://api.bazaarlink.ai/v1');
    expect(PROVIDER_METADATA['nous-portal'].inferenceBaseUrl).toBe(
      'https://inference-api.nousresearch.com/v1',
    );
    expect(PROVIDER_METADATA['nous-portal'].privacyPolicy).toBe('zdr');
    expect(PROVIDER_METADATA['amd-token-factory'].inferenceBaseUrl).toBe(
      'https://developer.amd.com.cn/radeon/api/v1',
    );
    expect(PROVIDER_METADATA['amd-token-factory'].privacyPolicy).toBe('zdr');
    expect(PROVIDER_METADATA['amd-token-factory'].resetSchedule).toBe('00:00 CST');
    expect(PROVIDER_METADATA['amd-token-factory'].complianceGate).toBe('amd-rocm-optin');
    expect(PROVIDER_METADATA['modelscope'].complianceGate).toBe('modelscope-cn-kyc');
    expect(PROVIDER_METADATA['elevenlabs'].resetScheduleType).toBe('monthly-reset');
    expect(PROVIDER_METADATA['cartesia'].resetScheduleType).toBe('monthly-reset');
    expect(PROVIDER_METADATA['inworld'].resetScheduleType).toBe('monthly-reset');

    // Removed finite/paid/card-required providers must NOT exist in PROVIDER_METADATA or schema
    for (const removedProvider of [
      'pollinations-byop',
      'pollinations',
      'sambanova',
      'z-ai',
      'tripo3d',
      'assemblyai',
      'jina',
      'opencode-zen',
      'github-models',
      'cerebras',
    ]) {
      expect(getProviderMetadata(removedProvider)).toBeUndefined();
      expect(UpstreamProviderIdSchema.safeParse(removedProvider).success).toBe(false);
    }
  });

  it('structurally enforces ZERO finite/paid provider routes, 100% Zero-Operator-AI-Spend, verified slugs, and compliance gates across all 19 providers', () => {
    const bannedProviders = new Set([
      'pollinations-byop',
      'pollinations',
      'sambanova',
      'z-ai',
      'tripo3d',
      'assemblyai',
      'jina',
      'opencode-zen',
      'github-models',
      'cerebras',
    ]);
    const deadSlugs = new Set([
      'subquadratic/subq-savant-1.4',
      'openai/gpt-oss-120b:free',
      'qwen/qwen3.8-27b:free',
      '@cf/qwen/qwen-3.8-27b',
      'nvidia/nemotron-3-120b-a12b:free',
      'meta-llama/llama-4-scout:free',
      'opencode/deepseek-v4.1-flash-free',
      'flint-v1.1-free',
    ]);

    const usedLlmProviders = new Set<string>();
    const usedAllProviders = new Set<string>();

    for (const model of ALL_MODELS) {
      expect(model.routes.length).toBeGreaterThan(0);
      expect(deadSlugs.has(model.id)).toBe(false);

      const hasVisualModality =
        model.inputModalities.includes('image') || model.inputModalities.includes('video');
      expect(model.supportsVision).toBe(hasVisualModality);

      const hasZdrRoute = model.routes.some((r) => r.privacyPolicy === 'zdr');
      expect(model.privacyPolicy).toBe(hasZdrRoute ? 'zdr' : 'upstream-trains');

      for (const route of model.routes) {
        expect(route.requiresUserCredential).toBe(true);
        expect(deadSlugs.has(route.upstreamModelId)).toBe(false);
        expect(bannedProviders.has(route.provider)).toBe(false);
        expect(LLM_PROVIDER_IDS).toContain(route.provider);
        usedLlmProviders.add(route.provider);
        usedAllProviders.add(route.provider);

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
        if (route.provider === 'freeinference') {
          expect(route.privacyPolicy).toBe('upstream-trains');
          expect(route.complianceGate).toBe('harvard-research-logging');
        }
        if (route.provider === 'amd-token-factory') {
          expect(route.privacyPolicy).toBe('zdr');
          expect(route.complianceGate).toBe('amd-rocm-optin');
        }
        if (route.provider === 'modelscope') {
          expect(route.privacyPolicy).toBe('upstream-trains');
          expect(route.complianceGate).toBe('modelscope-cn-kyc');
        }
        if (
          route.provider === 'cloudflare-workers-ai' ||
          route.provider === 'vaaya' ||
          route.provider === 'clod' ||
          route.provider === 'nous-portal' ||
          route.provider === 'groq'
        ) {
          expect(route.privacyPolicy).toBe('zdr');
        }
      }

      expect(model.bestFor.length).toBeGreaterThanOrEqual(4);
      expect(['reasoning', 'coding', 'vision', 'fast']).toContain(model.category);
      expect(['openrouter-free', 'free-byok']).toContain(model.accessMode);
      expect(model.typicalTokPerSec).toBeGreaterThan(0);
      for (const score of [model.scores.reasoning, model.scores.coding, model.scores.speed]) {
        expect(score).toBeGreaterThanOrEqual(0);
        expect(score).toBeLessThanOrEqual(100);
      }
    }

    for (const media of MEDIA_MODELS) {
      for (const route of media.routes) {
        expect(bannedProviders.has(route.provider)).toBe(false);
        usedAllProviders.add(route.provider);
      }
    }

    // ALL 16 LLM providers are actively wired in ALL_MODELS, and ALL 19 providers across ALL_MODELS + MEDIA_MODELS!
    expect(usedLlmProviders.size).toBe(16);
    expect(usedAllProviders.size).toBe(19);
  });

  it('verifies Track A logprobs, fixed Cloudflare slug, rescued hy4-flash, and upgraded multi-provider recurring $0 routes', () => {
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

    // Upgraded multi-provider route counts & exact slugs
    expect(getModelById('deepseek/deepseek-v4.1-flash-1214')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['orcarouter', 'deepseek/deepseek-v4.1-flash-1214-free'],
      ['amd-token-factory', 'DeepSeek-V4.1-Flash-1214'],
      ['modelscope', 'deepseek-ai/DeepSeek-V4.1-Flash-1214'],
    ]);
    expect(getModelById('qwen/qwen4-35b-a3b')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['nvidia-nim', 'qwen/qwen4-35b-a3b'],
      ['freeinference', 'qwen4-35b-a3b'],
      ['amd-token-factory', 'Qwen4-35B-A3B'],
      ['modelscope', 'Qwen/Qwen4-35B-A3B'],
    ]);
    expect(getModelById('deepseek/deepseek-v4.1-flash-1017')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['vaaya', 'deepseek/deepseek-v4.1-flash:free'],
      ['bazaarlink', 'deepseek/deepseek-flash-free:free'],
      ['freeinference', 'deepseek-v4-flash'],
      ['modelscope', 'deepseek-ai/DeepSeek-V4.1-Flash-1017'],
    ]);
    expect(getModelById('z-ai/glm-5.3-flash')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['nvidia-nim', 'z-ai/glm-5.3-flash'],
      ['orcarouter', 'z-ai/glm-5.3-flash-free'],
      ['freeinference', 'glm-5.3-flash'],
      ['amd-token-factory', 'GLM-5.3-Flash'],
    ]);
    expect(getModelById('google/gemma-4-31b-it:free')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['openrouter', 'google/gemma-4-31b-it:free'],
      ['clod', 'clod/gemma-4-31b-it'],
      ['requesty', 'google/gemma-4-31b-it'],
      ['google-ai-studio', 'gemma-4-31b-it'],
      ['amd-token-factory', 'Gemma-4-31B'],
    ]);
    // Fixed Cloudflare Workers AI slug: @cf/qwen/qwen3.8-27b (NO hyphen!)
    expect(
      getModelById('qwen/qwen3.8-27b')?.routes.map((r) => [r.provider, r.upstreamModelId, r.privacyPolicy]),
    ).toEqual([
      ['groq', 'qwen/qwen3.8-27b', 'zdr'],
      ['cloudflare-workers-ai', '@cf/qwen/qwen3.8-27b', 'zdr'],
      ['amd-token-factory', 'Qwen3.8-27B', 'zdr'],
      ['modelscope', 'Qwen/Qwen3.8-27B', 'upstream-trains'],
    ]);
    expect(getModelById('nvidia/nemotron-3.5-lightning:free')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['openrouter', 'nvidia/nemotron-3.5-lightning:free'],
      ['requesty', 'nvidia/nemotron-3.5-lightning-30b-a3b'],
      ['bazaarlink', 'nvidia/nemotron-3.5-lightning-free:free'],
      ['nvidia-nim', 'nvidia/nemotron-3.5-lightning-30b-a3b'],
      ['kilo-gateway', 'nvidia/nemotron-3.5-lightning:free'],
    ]);
    expect(getModelById('google/gemma-4-26b-a4b-it:free')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['openrouter', 'google/gemma-4-26b-a4b-it:free'],
      ['vaaya', 'google/gemma-4-26b-a4b-it:free'],
      ['cloudflare-workers-ai', '@cf/google/gemma-4-26b-a4b-it'],
      ['google-ai-studio', 'gemma-4-26b-a4b-it'],
    ]);
    expect(getModelById('reflection/beam-contributor')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['kilo-gateway', 'reflection/beam-contributor'],
      ['bazaarlink', 'reflection/beam-contributor:free'],
    ]);
    expect(getModelById('upstage/solar-mini-4-5-free')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['kilo-gateway', 'upstage/solar-mini-4-5-free'],
      ['nous-portal', 'upstage/solar-mini-4-5:free'],
    ]);
    // Rescued Tencent HY4 Flash on AMD Token Factory ZDR
    expect(getModelById('tencent/hy4-flash')?.routes.map((r) => [r.provider, r.upstreamModelId, r.privacyPolicy])).toEqual([
      ['amd-token-factory', 'Hy4-flash', 'zdr'],
    ]);
    expect(getModelById('nvidia/nemotron-3-ultra-550b-a55b:free')?.routes).toHaveLength(4);
    expect(getModelById('z-ai/glm-5.3:free')?.routes).toHaveLength(1);
    expect(getModelById('moonshotai/kimi-k3.1-pro')?.routes).toHaveLength(2);
    expect(getModelById('minimaxai/minimax-m3.1-flash')?.routes).toHaveLength(1);

    // Verify all 7 newly added 2026 LLMs
    expect(getModelById('thinkingmachines/inkling-2-small')?.contextLength).toBe(1_048_576);
    expect(getModelById('thinkingmachines/inkling-2-small')?.maxOutputTokens).toBe(943_718);
    expect(getModelById('thinkingmachines/inkling-2-small')?.releasedAt).toBe('2026-11-09');
    expect(getModelById('cohere/command-a-plus-05-2026')?.releasedAt).toBe('2026-05-20');
    expect(getModelById('cohere/command-a-plus-05-2026')?.routes[0]?.provider).toBe('cohere');
    expect(getModelById('cohere/north-mini-code-1.0')?.releasedAt).toBe('2026-06-15');
    expect(getModelById('poolside/laguna-xs-2.1')?.releasedAt).toBe('2026-07-02');
    expect(getModelById('google/gemini-3.6-flash')?.releasedAt).toBe('2026-07-15');
    expect(getModelById('thinkingmachines/inkling-2-mini')?.releasedAt).toBe('2026-11-21');
    expect(getModelById('google/gemini-3.5-flash-lite')?.releasedAt).toBe('2026-07-15');
  });

  it('resolves all 9 semantic aliases cleanly with 100% $0 recurring targets & fallbacks and preserves historical QuotaSourceSchema', () => {
    expect(SEMANTIC_ALIASES).toHaveLength(9);
    for (const alias of SEMANTIC_ALIASES) {
      expect(getModelById(alias.targetModelId)).toBeDefined();
      for (const fallbackId of alias.fallbackModelIds) {
        expect(getModelById(fallbackId)).toBeDefined();
      }
    }

    const neverStop = resolveModelOrAlias('wireseal/never-stop');
    expect(neverStop?.resolvedModelId).toBe('google/gemini-helium');
    expect(neverStop?.alias?.fallbackModelIds).toEqual([
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'z-ai/glm-5.3:free',
      'thinkingmachines/inkling-2-small',
      'moonshotai/kimi-k3.1-pro',
      'deepseek/deepseek-v4.1-flash-1214',
      'cohere/command-a-plus-05-2026',
      'google/gemma-4-31b-it:free',
    ]);
    expect(resolveModelOrAlias('wireseal/auto')?.resolvedModelId).toBe(
      'prime-intellect/intellect-4:free',
    );
    expect(resolveModelOrAlias('wireseal/auto-code')?.resolvedModelId).toBe('z-ai/glm-5.3:free');
    expect(resolveModelOrAlias('wireseal/flagship')?.resolvedModelId).toBe('google/gemini-helium');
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
    expect(resolveModelOrAlias('wireseal/fast')?.resolvedModelId).toBe('qwen/qwen3.8-27b');
    expect(resolveModelOrAlias('nonexistent/model')).toBeNull();

    // CRITICAL: Historical immutable C2SP Merkle receipts keep 'oauth-pollinations' verifiable forever!
    expect(QuotaSourceSchema.parse('oauth-pollinations')).toBe('oauth-pollinations');
    expect(QuotaSourceSchema.parse('oauth-openrouter')).toBe('oauth-openrouter');
  });

  it('filters listPublicModels by zdrOnly, includeOptionalByok, accessMode, category, flagshipOnly, featuredOnly, and provider', () => {
    expect(listPublicModels()).toHaveLength(12);
    expect(listPublicModels({ includeOptionalByok: true })).toHaveLength(38);
    expect(listPublicModels({ accessMode: 'openrouter-free' })).toHaveLength(12);
    expect(listPublicModels({ accessMode: 'free-byok' })).toHaveLength(26);
    expect(listPublicModels({ featuredOnly: true })).toHaveLength(29);

    const flagships = listPublicModels({ flagshipOnly: true });
    expect(flagships.length).toBeGreaterThanOrEqual(16);
    expect(flagships.every((m) => m.isFlagship === true)).toBe(true);
    expect(flagships.map((m) => m.id)).toEqual(
      expect.arrayContaining([
        'google/gemini-helium',
        'thinkingmachines/inkling-2-small',
        'moonshotai/kimi-k3.1-pro',
        'deepseek/deepseek-v4-pro',
        'deepseek/deepseek-v4.1-flash-1214',
        'z-ai/glm-5.3:free',
        'google/gemini-4-hydrogen',
        'cohere/command-a-plus-05-2026',
        'nvidia/nemotron-3-ultra-550b-a55b:free',
        'cohere/north-mini-code-1.0',
        'poolside/laguna-xs-2.1',
        'prime-intellect/intellect-4:free',
      ]),
    );

    expect(listPublicModels({ provider: 'groq' }).map((m) => m.id)).toEqual(['qwen/qwen3.8-27b']);
    expect(listPublicModels({ provider: 'kilo-gateway' })).toHaveLength(11);
    expect(listPublicModels({ provider: 'cloudflare-workers-ai' })).toHaveLength(2);
    expect(listPublicModels({ provider: 'requesty' })).toHaveLength(4);
    expect(listPublicModels({ provider: 'cohere' })).toHaveLength(2);
    expect(listPublicModels({ provider: 'vaaya' })).toHaveLength(2);
    expect(listPublicModels({ provider: 'clod' })).toHaveLength(1);
    expect(listPublicModels({ provider: 'freeinference' })).toHaveLength(3);
    expect(listPublicModels({ provider: 'orcarouter' })).toHaveLength(2);
    expect(listPublicModels({ provider: 'bazaarlink' })).toHaveLength(3);
    expect(listPublicModels({ provider: 'nous-portal' })).toHaveLength(1);
    expect(listPublicModels({ provider: 'amd-token-factory' })).toHaveLength(6);
    expect(listPublicModels({ provider: 'modelscope' })).toHaveLength(10);

    expect(
      listPublicModels({ includeOptionalByok: true, zdrOnly: true }).some(
        (m) => m.id === 'google/gemini-4-hydrogen' || m.id === 'stepfun-ai/step-5-preview',
      ),
    ).toBe(false);
    expect(
      listPublicModels({ includeOptionalByok: true, zdrOnly: true }).map((m) => m.id),
    ).toEqual(
      expect.arrayContaining([
        'z-ai/glm-5.3:free',
        'deepseek/deepseek-v4.1-flash-1017',
        'google/gemma-4-31b-it:free',
        'qwen/qwen3.8-27b',
        'tencent/hy4-flash',
        'upstage/solar-mini-4-5-free',
      ]),
    );
  });

  it('exposes all canonical X-Wireseal-* headers, honest resetSchedule & list-price savings, and works with InMemoryReceiptStore', async () => {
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

    const validSchedules = new Set([
      '00:00 UTC',
      'Midnight PT',
      'Rolling 24h',
      'Monthly Reset',
      '18:30 UTC',
      '00:00 CST',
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
    expect(estimateListPriceSavingsUsd('google/gemini-helium', 1_000_000, 1_000_000)).toBe(6.25);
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
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/auto',
        modelServed: 'google/gemini-helium',
        silentSwapDetected: true,
        failoverCount: 1,
      }),
    ).toEqual({ ok: false, reason: 'Upstream silent model swap detected.' });

    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/auto',
        modelServed: 'google/gemini-helium',
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/coding',
        modelServed: 'thinkingmachines/inkling-2-small',
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/auto',
        modelServed: 'cheap/spoofed-7b',
      }).ok,
    ).toBe(false);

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

  it('parses slug modifiers (:zdr/:fast/:fallback/:never-stop), combo slugs, and preserves :free suffixes', () => {
    expect(COMBO_MODEL_PREFIX).toBe('wireseal/combo/');
    expect(MAX_USER_ROUTING_PRESETS).toBe(10);
    expect(MAX_COMBO_STEPS).toBe(8);
    expect(COMBO_SLUG_REGEX.test('swe-daily')).toBe(true);
    expect(COMBO_SLUG_REGEX.test('a')).toBe(false);
    expect(COMBO_SLUG_REGEX.test('UPPER')).toBe(false);
    expect(COMBO_SLUG_REGEX.test('-leading-dash')).toBe(false);

    expect(parseModelSlugModifiers('z-ai/glm-5.3:free:zdr')).toEqual({
      raw: 'z-ai/glm-5.3:free:zdr',
      baseModelId: 'z-ai/glm-5.3:free',
      comboSlug: null,
      modifiers: { zdr: true, fast: false, fallback: false, neverStop: false },
      hasModifiers: true,
    });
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
    expect(parseModelSlugModifiers('google/gemini-helium:fallback')).toEqual({
      raw: 'google/gemini-helium:fallback',
      baseModelId: 'google/gemini-helium',
      comboSlug: null,
      modifiers: { zdr: false, fast: false, fallback: true, neverStop: false },
      hasModifiers: true,
    });
    expect(parseRoutingModifiers('google/gemini-helium:never-stop')).toEqual({
      raw: 'google/gemini-helium:never-stop',
      baseModelId: 'google/gemini-helium',
      comboSlug: null,
      modifiers: { zdr: false, fast: false, fallback: false, neverStop: true },
      hasModifiers: true,
    });
    expect(parseRoutingModifiers('google/gemini-helium:zdr:NEVER-STOP:fast')).toEqual({
      raw: 'google/gemini-helium:zdr:NEVER-STOP:fast',
      baseModelId: 'google/gemini-helium',
      comboSlug: null,
      modifiers: { zdr: true, fast: true, fallback: false, neverStop: true },
      hasModifiers: true,
    });
    expect(parseModelSlugModifiers('wireseal/fast')).toEqual({
      raw: 'wireseal/fast',
      baseModelId: 'wireseal/fast',
      comboSlug: null,
      modifiers: { zdr: false, fast: false, fallback: false, neverStop: false },
      hasModifiers: false,
    });
    expect(parseModelSlugModifiers('wireseal/combo/swe-daily:zdr')).toEqual({
      raw: 'wireseal/combo/swe-daily:zdr',
      baseModelId: 'wireseal/combo/swe-daily',
      comboSlug: 'swe-daily',
      modifiers: { zdr: true, fast: false, fallback: false, neverStop: false },
      hasModifiers: true,
    });
    expect(isComboModelId('wireseal/combo/swe-daily')).toBe(true);
    expect(extractComboSlug('wireseal/combo/swe-daily:zdr:fallback')).toBe('swe-daily');
    expect(isComboModelId('wireseal/combo/INVALID')).toBe(false);
    expect(extractComboSlug('wireseal/combo/a')).toBeNull();

    const resolvedMod = resolveModelOrAlias('z-ai/glm-5.3:free:zdr:fast');
    expect(resolvedMod?.resolvedModelId).toBe('z-ai/glm-5.3:free');
    expect(resolvedMod?.modifiers).toEqual({ zdr: true, fast: true, fallback: false, neverStop: false });

    const resolvedAutoCode = resolveModelOrAlias('wireseal/auto-code:zdr');
    expect(resolvedAutoCode?.resolvedModelId).toBe('z-ai/glm-5.3:free');
    expect(resolvedAutoCode?.alias?.id).toBe('wireseal/auto-code');

    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/combo/swe-daily:zdr',
        modelServed: 'z-ai/glm-5.3:free',
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'google/gemini-helium:fallback',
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
  });

  it('exposes transparent response headers, structured PROVIDER_METADATA free quota estimates, and zero-Zod client modules', () => {
    expect(WIRESEAL_HEADERS.ROUTE_TIER).toBe('X-Wireseal-Route-Tier');
    expect(WIRESEAL_HEADERS.ROUTE_REASON).toBe('X-Wireseal-Route-Reason');
    expect(WIRESEAL_HEADERS.QUEUED_MS).toBe('X-Wireseal-Queued-Ms');
    expect(WIRESEAL_HEADERS.FAILOVER_REASON).toBe('X-Wireseal-Failover-Reason');
    expect(HEADER_WIRESEAL_ROUTE_TIER).toBe('X-Wireseal-Route-Tier');
    expect(HEADER_WIRESEAL_ROUTE_REASON).toBe('X-Wireseal-Route-Reason');
    expect(HEADER_WIRESEAL_QUEUED_MS).toBe('X-Wireseal-Queued-Ms');
    expect(HEADER_WIRESEAL_FAILOVER_REASON).toBe('X-Wireseal-Failover-Reason');

    expect(PROVIDER_METADATA.openrouter.estimatedDailyRequests).toBe(50);
    expect(PROVIDER_METADATA.openrouter.resetScheduleType).toBe('utc-midnight');
    expect(PROVIDER_METADATA['google-ai-studio'].resetScheduleType).toBe('pacific-midnight');
    expect(PROVIDER_METADATA.vaaya.estimatedDailyTokens).toBe(200_000);
    expect(PROVIDER_METADATA.clod.estimatedDailyRequests).toBe(50);
    expect(PROVIDER_METADATA.orcarouter.estimatedDailyRequests).toBe(50);
    expect(PROVIDER_METADATA.bazaarlink.estimatedDailyRequests).toBe(60);
    expect(PROVIDER_METADATA['nous-portal'].resetScheduleType).toBe('rolling-rpm');
    expect(PROVIDER_METADATA['amd-token-factory'].estimatedDailyTokens).toBe(600_000);
    expect(PROVIDER_METADATA.cohere.resetScheduleType).toBe('monthly-reset');

    // Structural Zero-Zod invariant for client-safe @wireseal/web subpaths
    const modelsSrc = readFileSync(resolve(import.meta.dirname, '../models.ts'), 'utf8');
    const headerConstantsSrc = readFileSync(
      resolve(import.meta.dirname, '../header-constants.ts'),
      'utf8',
    );
    expect(modelsSrc).not.toMatch(/from\s+['"]zod['"]/);
    expect(headerConstantsSrc).not.toMatch(/from\s+['"]zod['"]/);
  });

  it('validates STARTER_COMBO_TEMPLATES, detectProviderFromKeyPrefix (no sk_ Pollinations collision!), and SSRF-safe parseCloudflareByokCredential', () => {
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

    // Key prefix detection — including new Vaaya, AMD Token Factory, BazaarLink, and zero sk_ Pollinations collision!
    expect(detectProviderFromKeyPrefix('sk-or-v1-abc123456')).toBe('openrouter');
    expect(detectProviderFromKeyPrefix('nvapi-abc123456')).toBe('nvidia-nim');
    expect(detectProviderFromKeyPrefix('AIzaSyD1234567890')).toBe('google-ai-studio');
    expect(detectProviderFromKeyPrefix('gsk_abc1234567890')).toBe('groq');
    expect(detectProviderFromKeyPrefix('kilo_pat_abc123456')).toBe('kilo-gateway');
    expect(detectProviderFromKeyPrefix('kilo_bot_abc123456')).toBe('kilo-gateway');
    expect(detectProviderFromKeyPrefix('rqsty-abc123456')).toBe('requesty');
    expect(detectProviderFromKeyPrefix('vaaya_sk_abc123456')).toBe('vaaya');
    expect(detectProviderFromKeyPrefix('sk-bl-abc123456')).toBe('bazaarlink');
    expect(detectProviderFromKeyPrefix('rc-amd-abc123456')).toBe('amd-token-factory');
    expect(detectProviderFromKeyPrefix('ms-abc123456')).toBe('modelscope');
    expect(detectProviderFromKeyPrefix('sk_car_abc123456')).toBe('cartesia');
    expect(detectProviderFromKeyPrefix(`${validCfAccount}:cf_live_token_123456`)).toBe(
      'cloudflare-workers-ai',
    );
    // Removed providers and ElevenLabs generic sk_ MUST NOT collide with Pollinations
    expect(detectProviderFromKeyPrefix('sk_elevenlabs_123456')).toBeNull();
    expect(detectProviderFromKeyPrefix('pk_pollinations_123')).toBeNull();
    expect(detectProviderFromKeyPrefix('jina_abc123456')).toBeNull();
    expect(detectProviderFromKeyPrefix('tsk_abc123456')).toBeNull();
    expect(detectProviderFromKeyPrefix(`${validCfAccount}.AbCdEfGh12345678`)).toBeNull();
    expect(detectProviderFromKeyPrefix('')).toBeNull();
    expect(detectProviderFromKeyPrefix('generic-opaque-key-1234567890')).toBeNull();
  });

  it('curates 45 recurring $0 multimodal & decision models (incl. 14 strictly-2026 Decision models) & 8 aliases with zero duplicate IDs and zero removed providers', () => {
    expect(MEDIA_MODELS).toHaveLength(45);
    expect(new Set(MEDIA_MODELS.map((m) => m.id)).size).toBe(45);
    expect(MEDIA_MODELS.map((m) => m.popularityRank)).toEqual(
      Array.from({ length: 45 }, (_, idx) => idx + 1),
    );
    expect(MEDIA_MODELS.every((m) => /^\d{4}-\d{2}-\d{2}$/.test(m.releasedAt))).toBe(true);
    expect(listMediaModels({ tabGroup: 'image' })).toHaveLength(4);
    expect(listMediaModels({ tabGroup: 'audio' })).toHaveLength(12);
    expect(listMediaModels({ modality: 'audio-tts' })).toHaveLength(7);
    expect(listMediaModels({ modality: 'audio-stt' })).toHaveLength(5);
    expect(listMediaModels({ tabGroup: '3d-video' })).toHaveLength(2);
    expect(listMediaModels({ tabGroup: 'rag-ocr' })).toHaveLength(13);
    expect(listMediaModels({ tabGroup: 'decision' })).toHaveLength(14);
    expect(DECISION_MODELS).toHaveLength(14);
    expect(
      DECISION_MODELS.every(
        (m) =>
          m.modality === 'decision' &&
          m.endpoint === '/v1/decisions' &&
          m.releasedAt.startsWith('2026-'),
      ),
    ).toBe(true);

    // Strictly ZERO duplicate IDs between ALL_MODELS (38 LLMs) and MEDIA_MODELS (45 Multimodal/Decision)
    const llmIds = new Set(ALL_MODELS.map((m) => m.id));
    for (const media of MEDIA_MODELS) {
      expect(llmIds.has(media.id)).toBe(false);
    }

    // Verify removed Pollinations / Tripo3D / AssemblyAI / Jina media models are absent
    for (const removedMediaId of [
      'microsoft/mai-image-2.7',
      'openmoss/moss-image',
      'microsoft/mai-voice-2.1',
      'zyphra/zonos3-mini',
      'openai/gpt-audio-1.5',
      'microsoft/mai-transcribe-2.5',
      'assemblyai/universal-3-pro',
      'pollinations/midijourney-large',
      'tripo3d/tripo-v3.5',
      'sandflow/sand3d-instant-v1',
      'sandflow/dust-v1-9b',
      'jina-ai/jina-reranker-v3.5',
      'jina-ai/jina-embeddings-v5.1-omni-small',
      'jina-ai/jina-ocr-v1',
      'microsoft/microsoft-decision-1.1',
      'openai/gpt-6-luna-decisions',
      'microsoft/microsoft-decision-1',
    ]) {
      expect(getMediaModelById(removedMediaId)).toBeUndefined();
    }

    // Verify new recurring $0 media & decision additions
    expect(getMediaModelById('black-forest-labs/flux-2-dev')?.routes[0]?.upstreamModelId).toBe(
      '@cf/black-forest-labs/flux-2-dev',
    );
    expect(getMediaModelById('black-forest-labs/flux.2-klein-4b')?.routes.map((r) => r.provider)).toEqual([
      'cloudflare-workers-ai',
    ]);
    expect(getMediaModelById('deepgram/aura-2-en')?.routes[0]?.upstreamModelId).toBe(
      '@cf/deepgram/aura-2-en',
    );
    expect(getMediaModelById('canopylabs/orpheus-v1-english')?.routes[0]?.provider).toBe('groq');
    expect(getMediaModelById('google/gemini-transcribe-1')?.routes[0]?.provider).toBe(
      'google-ai-studio',
    );
    expect(getMediaModelById('elevenlabs/scribe-v3')?.routes[0]?.upstreamModelId).toBe('scribe_v3');
    expect(getMediaModelById('cartesia/ink-2')?.routes[0]?.upstreamModelId).toBe('ink-2');
    expect(getMediaModelById('deepgram/nova-3')?.routes[0]?.upstreamModelId).toBe(
      '@cf/deepgram/nova-3',
    );
    expect(getMediaModelById('openai/whisper-large-v3-turbo')?.routes.map((r) => r.provider)).toEqual([
      'groq',
      'cloudflare-workers-ai',
    ]);
    expect(getMediaModelById('microsoft/trellis')?.routes[0]?.provider).toBe('nvidia-nim');
    expect(getMediaModelById('nvidia/cosmos-3')?.routes[0]?.provider).toBe('nvidia-nim');
    expect(getMediaModelById('google/gemini-embedding-2')?.routes[0]?.provider).toBe(
      'google-ai-studio',
    );
    expect(getMediaModelById('cohere/embed-v5.0-pro')?.routes[0]?.provider).toBe('cohere');
    expect(getMediaModelById('cohere/embed-v5.0-fast')?.routes[0]?.provider).toBe('cohere');
    expect(getMediaModelById('qwen/qwen3-embedding-8b:free')?.routes[0]?.provider).toBe('vaaya');
    expect(getMediaModelById('cohere/rerank-v5.0-pro')?.routes[0]?.provider).toBe('cohere');
    expect(getMediaModelById('cohere/rerank-v5.0-fast')?.routes[0]?.provider).toBe('cohere');
    expect(getMediaModelById('baai/bge-reranker-base-v2')?.routes[0]?.upstreamModelId).toBe(
      '@cf/baai/bge-reranker-base-v2',
    );
    expect(getMediaModelById('moondream/moondream3.1-9b-a2b')?.routes[0]?.upstreamModelId).toBe(
      '@cf/moondream/moondream3.1-9B-A2B',
    );
    expect(getMediaModelById('cloudflare/clairic')?.routes[0]?.upstreamModelId).toBe(
      '@cf/cloudflare/clairic',
    );
    expect(getMediaModelById('cloudflare/clairic-flash')?.routes[0]?.upstreamModelId).toBe(
      '@cf/cloudflare/clairic-flash',
    );
    expect(getMediaModelById('respan/span-01-lite:free')?.routes.map((r) => r.provider)).toEqual([
      'openrouter',
    ]);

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
        if (route.provider === 'cohere') {
          expect(route.privacyPolicy).toBe('upstream-trains');
          expect(route.complianceGate).toBe('cohere-non-commercial');
        }
        if (route.provider === 'elevenlabs') {
          expect(route.complianceGate).toBe('elevenlabs-non-commercial');
        }
        if (route.provider === 'cartesia') {
          expect(route.complianceGate).toBe('cartesia-non-commercial');
        }
        if (
          route.provider === 'cloudflare-workers-ai' ||
          route.provider === 'groq' ||
          route.provider === 'vaaya'
        ) {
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
    expect(resolveMediaModelOrAlias('wireseal/3d')?.model.id).toBe('microsoft/trellis');
    expect(resolveMediaModelOrAlias('wireseal/stt')?.model.id).toBe('google/gemini-transcribe-1');
    expect(resolveMediaModelOrAlias('wireseal/rerank')?.model.id).toBe('cohere/rerank-v5.0-pro');

    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/decision',
        modelServed: 'google/gemini-decision-2',
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'cloudflare/clairic',
        modelServed: 'cloudflare/clairic',
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/image',
        modelServed: 'black-forest-labs/flux-2-dev',
      }),
    ).toEqual({ ok: true });

    // Inline ordered failover chains: parse & strictly enforce Zero-Silent-Swap receipt membership
    expect(
      isInlineModelChain('google/gemini-helium,thinkingmachines/inkling-2-small,z-ai/glm-5.3:free'),
    ).toBe(true);
    expect(isInlineModelChain('google/gemini-helium')).toBe(false);

    const parsedChain = parseInlineModelChain(
      'google/gemini-helium, thinkingmachines/inkling-2-small, z-ai/glm-5.3:free:zdr',
    );
    expect(parsedChain?.modelIds).toEqual([
      'google/gemini-helium',
      'thinkingmachines/inkling-2-small',
      'z-ai/glm-5.3:free',
    ]);
    expect(parsedChain?.modifiers).toEqual({
      zdr: true,
      fast: false,
      fallback: false,
      neverStop: false,
    });
    expect(parsedChain?.invalidStep).toBeUndefined();

    expect(
      isValidReceiptModelMatch({
        modelRequested: 'google/gemini-helium,thinkingmachines/inkling-2-small,z-ai/glm-5.3:free',
        modelServed: 'z-ai/glm-5.3:free',
        failoverCount: 2,
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'google/gemini-helium,thinkingmachines/inkling-2-small,z-ai/glm-5.3:free',
        modelServed: 'liquid/lfm-3-1.7b:free',
        failoverCount: 1,
      }).ok,
    ).toBe(false);

    // Structural Zero-Zod invariant for client-safe media-models subpath
    const mediaModelsSrc = readFileSync(resolve(import.meta.dirname, '../media-models.ts'), 'utf8');
    expect(mediaModelsSrc).not.toMatch(/from\s+['"]zod['"]/);
  });

  it('builds deterministic 4-model cross-provider Never-Stop chains, headers, and receipt model matching across all 38 recurring $0 LLMs', () => {
    expect(WIRESEAL_HEADERS.NEVER_STOP).toBe('X-Wireseal-Never-Stop');
    expect(WIRESEAL_HEADERS.NEVER_STOP_ACTIVE).toBe('X-Wireseal-Never-Stop-Active');
    expect(HEADER_WIRESEAL_NEVER_STOP).toBe('X-Wireseal-Never-Stop');
    expect(HEADER_WIRESEAL_NEVER_STOP_ACTIVE).toBe('X-Wireseal-Never-Stop-Active');

    const heliumChain = getNeverStopChainForModel('google/gemini-helium');
    expect(heliumChain).toHaveLength(4);
    expect(heliumChain[0]).toBe('google/gemini-helium');
    expect(formatNeverStopChain('google/gemini-helium')).toBe(heliumChain.join(','));

    // ZDR-only Never-Stop chain includes ONLY ZDR-capable models
    const zdrChain = getNeverStopChainForModel('z-ai/glm-5.3:free', { zdrOnly: true });
    expect(zdrChain).toHaveLength(4);
    expect(zdrChain[0]).toBe('z-ai/glm-5.3:free');
    expect(zdrChain).not.toContain('google/gemini-helium');
    for (const id of zdrChain) {
      expect(getModelById(id)?.routes.some((r) => r.privacyPolicy === 'zdr')).toBe(true);
    }
    expect(formatNeverStopChain('z-ai/glm-5.3:free:zdr')).toBe(`${zdrChain.join(',')}:zdr`);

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

    // wireseal/never-stop alias returns its full ordered 8-model 100% $0 cross-provider cascade
    expect(getNeverStopChainForModel('wireseal/never-stop')).toEqual([
      'google/gemini-helium',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'z-ai/glm-5.3:free',
      'thinkingmachines/inkling-2-small',
      'moonshotai/kimi-k3.1-pro',
      'deepseek/deepseek-v4.1-flash-1214',
      'cohere/command-a-plus-05-2026',
      'google/gemma-4-31b-it:free',
    ]);

    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/never-stop',
        modelServed: 'thinkingmachines/inkling-2-small',
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'google/gemini-helium:never-stop',
        modelServed: 'z-ai/glm-5.3:free',
        failoverCount: 0,
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'google/gemini-helium',
        modelServed: 'z-ai/glm-5.3:free',
        failoverCount: 0,
        neverStopActive: true,
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'google/gemini-helium',
        modelServed: 'z-ai/glm-5.3:free',
        failoverCount: 0,
      }).ok,
    ).toBe(false);
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'google/gemini-helium:never-stop',
        modelServed: 'z-ai/glm-5.3:free',
        silentSwapDetected: true,
      }).ok,
    ).toBe(false);
  });
});
