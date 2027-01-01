// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MEDIA_PROVIDER_FREE_DEFAULTS } from '../provider-quotas.js';
import {
  ALL_MODELS,
  BANNED_PROVIDER_IDS,
  BANNED_PROVIDER_SET,
  catalogAgeWithin,
  parseCatalogProviderState,
  CLOUDFLARE_ACCOUNT_ID_REGEX,
  COMBO_MODEL_PREFIX,
  COMBO_SLUG_REGEX,
  CURATED_MODELS,
  DECISION_MODELS,
  detectProviderFromKeyPrefix,
  ELITE_MODELS,
  estimateListPriceSavingsUsd,
  extractComboSlug,
  extractLiveBlockRunFreeIds,
  extractLiveKiloGatewayFreeIds,
  extractLiveOpenAiCompatFreeIds,
  extractLiveOpenRouterFreeIds,
  extractLiveRequestyFreeIds,
  extractLiveRuncrateFreeIds,
  FEATURED_TOP_MODELS,
  formatNeverStopChain,
  getMediaModelById,
  getModelById,
  getNeverStopChainForModel,
  getProviderMetadata,
  HEADER_WIRESEAL_ATTEMPTED_PROVIDERS,
  HEADER_WIRESEAL_CACHE,
  HEADER_WIRESEAL_CACHE_READ_TOKENS,
  HEADER_WIRESEAL_COMPACT,
  HEADER_WIRESEAL_COMPACTED_CHARS,
  HEADER_WIRESEAL_COMPACTED_RATIO,
  HEADER_WIRESEAL_FAILOVER_COUNT,
  HEADER_WIRESEAL_FAILOVER_REASON,
  HEADER_WIRESEAL_MAPPED_FROM,
  HEADER_WIRESEAL_NEVER_STOP,
  HEADER_WIRESEAL_NEVER_STOP_ACTIVE,
  HEADER_WIRESEAL_ONLINE,
  HEADER_WIRESEAL_PROVIDER_IGNORE,
  HEADER_WIRESEAL_PROVIDER_ONLY,
  HEADER_WIRESEAL_PROVIDER_ORDER,
  HEADER_WIRESEAL_QUEUED_MS,
  HEADER_WIRESEAL_REDACT,
  HEADER_WIRESEAL_REDACT_MODE,
  HEADER_WIRESEAL_REDACTED_COUNT,
  HEADER_WIRESEAL_ROUTE_REASON,
  HEADER_WIRESEAL_ROUTE_TIER,
  HEADER_WIRESEAL_SESSION_ID,
  HEADER_WIRESEAL_SILENT_SWAP,
  HEADER_WIRESEAL_SORT,
  HEADER_WIRESEAL_STRUCTURED_OUTPUT,
  HEADER_WIRESEAL_TOOL_SAFETY,
  HEADER_WIRESEAL_WEB_SEARCH,
  HEADER_WIRESEAL_WEB_SOURCES,
  HEADER_WIRESEAL_ZDR_ENFORCED,
  InMemoryReceiptStore,
  MemoryReceiptStore,
  isComboModelId,
  isInlineModelChain,
  isValidReceiptModelMatch,
  JSON_SCHEMA_NATIVE_PROVIDERS,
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
  parseModelChain,
  parseDisabledZeroSignupPools,
  parseModelSlugModifiers,
  parseRoutingModifiers,
  PROVIDER_LIST,
  PROVIDER_METADATA,
  PrivacyPolicySchema,
  QuotaSourceSchema,
  resolveMediaModelOrAlias,
  resolveModelOrAlias,
  SEARCH_TOOL_PROVIDER_IDS,
  SEMANTIC_ALIASES,
  SLUG_MODIFIER_SUFFIX_REGEX,
  SPECIALIST_EXTRA_MODELS,
  STARTER_COMBO_TEMPLATES,
  UPSTREAM_PROVIDER_IDS,
  UpstreamProviderIdSchema,
  WIRESEAL_HEADERS,
  ZERO_SIGNUP_CLOUD_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type ParsedModelSlugModifiers,
  type ProviderRoutingPreferences,
  type ProviderRoutingSort,
  type WiresealErrorContext,
} from '../index.js';

describe('Recurring zero-card model catalog, providers and aliases', () => {
  it('keeps volatile model totals out of provider limits and badges', () => {
    for (const meta of PROVIDER_LIST) {
      expect.soft([meta.freeLimits, meta.badgeLabel].join(' '), meta.id).not.toMatch(
        /\b\d+ (?:free |standing |recurring |\$0 |-free |GPT-\S+ )*models\b/i,
      );
    }
    expect(PROVIDER_METADATA.coarena.complianceGate).toBe('data-sale-optin');
    expect(PROVIDER_METADATA.coarena.freeLimits).toMatch(/licens/i);
  });

  it('keeps volatile route counts, ranks and marketing dates out of evergreen card copy', () => {
    for (const model of [...ALL_MODELS, ...MEDIA_MODELS]) {
      const copy = [model.bestFor, model.description, 'specLabel' in model ? model.specLabel : ''].join(' ');
      expect.soft(copy, model.id).not.toMatch(/\b\d+[- ](?:pools?|providers?)\b|\bdual \$0 failover|across \d+ recurring \$0 pools|\b20\d\d\b|#1\b/i);
    }
  });

  it('keeps combo and alias descriptions independent of the current inventory', () => {
    for (const { description } of [...SEMANTIC_ALIASES, ...MEDIA_SEMANTIC_ALIASES, ...STARTER_COMBO_TEMPLATES]) {
      expect.soft(description).not.toMatch(/\b(?:20\d\d|\d+[- ](?:pools?|models?|providers?))\b/i);
    }
  });

  it('does not advertise blanket ZDR on cards with a non-ZDR route', () => {
    for (const model of [...ALL_MODELS, ...MEDIA_MODELS]) {
      if (model.routes.every(r => r.privacyPolicy === 'zdr')) continue;
      expect.soft([model.bestFor, 'specLabel' in model ? model.specLabel : ''].join(' '), model.id).not.toMatch(/\bZDR\b/i);
    }
  });

  it('forbids cross-family upstream mismatches on canonical models', () => {
    expect(
      getMediaModelById('qwen/qwen3-embedding-8b:free')?.routes.some((r) => r.provider === 'gonka'),
    ).toBe(false);
    expect(
      getModelById('qwen/qwen3.8-27b')?.routes.some((r) => r.provider === 'synap402'),
    ).toBe(false);
    expect(
      getModelById('deepseek/deepseek-v4.1-flash-1017')?.routes.some(
        (r) => r.provider === 'gonka' || r.provider === 'freeinference',
      ),
    ).toBe(false);
    expect(
      getModelById('nvidia/nemotron-3.5-super-vl:free')?.routes.some(
        (r) => r.provider === 'blockrun',
      ),
    ).toBe(false);
  });

  it('distinguishes an empty opt-out list from malformed or unknown pool preferences', () => {
    expect(parseDisabledZeroSignupPools([])).toEqual([]);
    expect(parseDisabledZeroSignupPools([' KILO-GATEWAY ', 'kilo-gateway', 'blockrun'])).toEqual(['kilo-gateway', 'blockrun']);
    for (const invalid of [null, undefined, {}, false, 'aihorde', ['groq'], ['aihorde', null]]) {
      expect(parseDisabledZeroSignupPools(invalid)).toBeNull();
    }
  });

  it('keeps the public compatibility names bound to the same values', () => {
    expect(CURATED_MODELS).toBe(ALL_MODELS);
    expect(parseRoutingModifiers).toBe(parseModelSlugModifiers);
    expect(parseModelChain).toBe(parseInlineModelChain);
    expect(MemoryReceiptStore).toBe(InMemoryReceiptStore);
  });

  it('ranks featured and specialist models across both access tiers', () => {
    expect(ELITE_MODELS).toHaveLength(12);
    expect(OPTIONAL_BYOK_MODELS).toHaveLength(42);
    expect(ALL_MODELS).toHaveLength(54);
    expect(FEATURED_TOP_MODELS).toHaveLength(30);
    expect(SPECIALIST_EXTRA_MODELS).toHaveLength(24);

    // Every canonical ID must be unique, with consecutive popularity ranks
    expect(new Set(ALL_MODELS.map((m) => m.id)).size).toBe(ALL_MODELS.length);
    expect(ALL_MODELS.map((m) => m.popularityRank)).toEqual(
      Array.from({ length: ALL_MODELS.length }, (_, idx) => idx + 1),
    );
    expect(
      new Set(ALL_MODELS.filter((m) => !m.releasedAt?.startsWith('2026-')).map((m) => m.id)),
    ).toEqual(
      new Set([
        'z-ai/glm-4.6v-flash',
        'openai/gpt-oss-120b',
        'openai/gpt-oss-20b',
        'mistralai/mistral-small-3.1-24b-instruct',
        'meta-llama/llama-4-scout-17b-16e-instruct',
      ]),
    );
    expect(getModelById('z-ai/glm-4.6v-flash')?.releasedAt).toBe('2025-12-08');
    expect(ALL_MODELS[0]?.id).toBe('google/gemini-helium');
    expect(ALL_MODELS[0]?.name).toBe('Gemini Helium');
    expect(getModelById('deepseek/deepseek-v4.1-flash-1017')?.name).toBe(
      'DeepSeek V4.1 Flash 1017',
    );
    expect(getModelById('thinkingmachines/inkling-2-small')?.name).toBe(
      'Inkling 2 Small (594B MoE)',
    );

    const expectedCatalog54 = new Set([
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
      'openai/gpt-6-luna',
      'nvidia/nemotron-3.5-super-vl:free',
      'google/gemma-4-31b-it:free',
      'qwen/qwen3.8-27b',
      'nvidia/nemotron-3.5-lightning:free',
      'qwen/qwen3.8-flash-next',
      'google/gemini-3.5-flash-lite',
      'google/gemma-4-26b-a4b-it:free',
      'nvidia/nemotron-3.5-bolt-e4b',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      'reflection/beam-contributor',
      'prime-intellect/intellect-4:free',
      'stepfun-ai/step-5-preview',
      'merkium/neptune-1.1',
      'merkium/charon-1.2',
      'xiaomi/mimo-v2.6-flash:free',
      'tencent/hy4-flash',
      'recursive/flint-v1.1:free',
      'scaledown/toolcall:free',
      'upstage/solar-mini-4-5-free',
      'particle-ai/particle-1:free',
      'opentyphoon/typhoon-v2.5-30b-a3b',
      'liquid/lfm-3-1.7b:free',
      'stealth/glyph-cluster',
      'qwen/qwen3.7-flash:free',
      'google/gemma-4-e4b',
      'qwen/qwen3.5-2b',
      'paddlepaddle/paddleocr-vl-1.5',
      'z-ai/glm-4.7-flash',
      'z-ai/glm-4.6v-flash',
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b',
      'mistralai/mistral-small-3.1-24b-instruct',
      'meta-llama/llama-4-scout-17b-16e-instruct',
    ]);

    expect(new Set(ALL_MODELS.map((m) => m.id))).toEqual(expectedCatalog54);
    expect(FEATURED_TOP_MODELS.every((m) => m.isFeaturedTop === true && m.popularityRank <= 30)).toBe(
      true,
    );
    expect(
      SPECIALIST_EXTRA_MODELS.every((m) => m.isFeaturedTop === false && m.popularityRank >= 31),
    ).toBe(true);
    expect(ALL_MODELS.map((m) => m.id)).toEqual([
      ...FEATURED_TOP_MODELS.map((m) => m.id),
      ...SPECIALIST_EXTRA_MODELS.map((m) => m.id),
    ]);

    // Verify all Pollinations-only finite-Pollen LLMs and retired/paid/quarantined models remain strictly absent
    for (const removedId of [
      'openai/gpt-6.2-astra',
      'openai/gpt-6.2-sol',
      'openai/gpt-6.1-sol',
      'openai/gpt-6.1-terra',
      'openai/gpt-6-astra',
      'x-ai/grok-4.7',
      'x-ai/grok-4.20',
      'mistralai/mistral-large-4',
      'mistralai/devstral-2-123b',
      'moonshotai/kimi-k3',
      'subquadratic/subq-savant-1.4',
      'meta/llama-4-maverick',
      'meta/muse-glimmer-30b',
      'meta/muse-spark-open',
      'xiaomi/mimo-v2.6-pro',
      'scaledown/toolcall-fast:free',
    ]) {
      expect(getModelById(removedId)).toBeUndefined();
      expect(resolveModelOrAlias(removedId)).toBeNull();
    }

    expect(new Set(ELITE_MODELS.map((m) => m.id))).toEqual(
      new Set([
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
      ]),
    );

    // Invariant: within every featured brand, popularityRank must strictly follow Arena compositeElo descending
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
        expect(prev.benchmark?.status).toBe('ranked');
        expect(curr.benchmark?.status).toBe('ranked');
        expect(prev.benchmark!.compositeElo!).toBeGreaterThanOrEqual(curr.benchmark!.compositeElo!);
      }
    }
  });

  it('enforces strict ZDR honesty: ONLY cloudflare-workers-ai, munito, and moondream hold verified ZDR across all providers and routes', () => {
    const allowedZdrProviders = new Set(['cloudflare-workers-ai', 'munito', 'moondream']);
    for (const id of UPSTREAM_PROVIDER_IDS) {
      if (allowedZdrProviders.has(id)) {
        expect(PROVIDER_METADATA[id].privacyPolicy, id).toBe('zdr');
      } else {
        expect(PROVIDER_METADATA[id].privacyPolicy, id).not.toBe('zdr');
      }
    }
    for (const model of [...ALL_MODELS, ...MEDIA_MODELS]) {
      for (const route of model.routes) {
        if (route.privacyPolicy === 'zdr') {
          expect(
            allowedZdrProviders.has(route.provider),
            `${model.id} -> ${route.provider}`,
          ).toBe(true);
        }
      }
    }
    // Calibrated OpenAI GPT-OSS naming, Arena-derived scores, and 3-pool routing (CF ZDR + Groq + Vaaya)
    const gptOss120 = getModelById('openai/gpt-oss-120b')!;
    const gptOss20 = getModelById('openai/gpt-oss-20b')!;
    expect(gptOss120.name).toBe('GPT-OSS 120B');
    expect(gptOss120.benchmark?.status).toBe('ranked');
    expect(gptOss120.scores).toEqual({
      reasoning: gptOss120.benchmark!.derivedReasoning,
      coding: gptOss120.benchmark!.derivedCoding,
      speed: 86,
    });
    expect(gptOss120.routes.map((r) => [r.provider, r.upstreamModelId, r.privacyPolicy])).toEqual([
      ['cloudflare-workers-ai', '@cf/openai/gpt-oss-120b', 'zdr'],
      ['groq', 'openai/gpt-oss-120b', 'upstream-logs-no-train'],
      ['vaaya', 'openai/gpt-oss-120b:free', 'upstream-logs-no-train'],
    ]);
    expect(gptOss20.name).toBe('GPT-OSS 20B');
    expect(gptOss20.benchmark?.status).toBe('ranked');
    expect(gptOss20.scores).toEqual({
      reasoning: gptOss20.benchmark!.derivedReasoning,
      coding: gptOss20.benchmark!.derivedCoding,
      speed: 94,
    });
    expect(gptOss120.scores.reasoning).toBeGreaterThan(gptOss20.scores.reasoning);
    expect(gptOss20.routes.map((r) => [r.provider, r.upstreamModelId, r.privacyPolicy])).toEqual([
      ['cloudflare-workers-ai', '@cf/openai/gpt-oss-20b', 'zdr'],
      ['groq', 'openai/gpt-oss-20b', 'upstream-logs-no-train'],
      ['vaaya', 'openai/gpt-oss-20b:free', 'upstream-logs-no-train'],
    ]);
    // Ensure zero catalog model names start with lowercase characters
    for (const model of [...ALL_MODELS, ...MEDIA_MODELS]) {
      expect(model.name, model.id).not.toMatch(/^[a-z]/);
    }
    expect(PROVIDER_METADATA['fish-audio'].privacyPolicy).toBe('upstream-trains');
    expect(PROVIDER_METADATA['plugsky'].privacyPolicy).toBe('upstream-trains');
    expect(PROVIDER_METADATA['nous-portal'].privacyPolicy).toBe('upstream-trains');
    expect(PROVIDER_METADATA['tokenharbor'].privacyPolicy).toBe('upstream-trains');
    for (const suspendedId of ['coarena', 'runcrate', 'synap402', 'plugsky', 'routeway'] as const) {
      expect(PROVIDER_METADATA[suspendedId].suspendedReason).toBeTruthy();
      expect(listPublicModels({ includeOptionalByok: true, provider: suspendedId })).toHaveLength(0);
    }
  });

  it('exports PROVIDER_METADATA and getProviderMetadata for approved providers and identifies OAuth support', () => {
    expect(MAX_CREDENTIALS_PER_USER).toBe(100);
    expect(LLM_PROVIDER_IDS).toHaveLength(41);
    expect(MEDIA_ONLY_PROVIDER_IDS).toEqual([
      'elevenlabs',
      'cartesia',
      'inworld',
      'fish-audio',
      'ocr-space',
    ]);
    expect(UPSTREAM_PROVIDER_IDS).toHaveLength(48);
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
      'coarena',
      'kado',
      'aihorde',
      'blockrun',
      'munito',
      'tokenrouter',
      'dl-new',
      'kitani',
      'tokenharbor',
      'zro',
      'waterfall',
      'llmtr',
      'gonka',
      'runcrate',
      'routeway',
      'merkium',
      'opentyphoon',
      'plugsky',
      'malibu',
      'synap402',
      'moondream',
      'inpherio',
      'siliconflow',
      'llm-kiwi',
      'z-ai',
      'elevenlabs',
      'cartesia',
      'inworld',
      'fish-audio',
      'ocr-space',
      'openalex',
      'tavily',
    ]);
    expect(Object.keys(PROVIDER_METADATA)).toHaveLength(48);
    expect(PROVIDER_LIST).toHaveLength(48);
    expect(ZERO_SIGNUP_CLOUD_PROVIDER_IDS).toEqual(['aihorde', 'blockrun', 'kilo-gateway']);
    expect(ZERO_SIGNUP_CLOUD_PROVIDER_SET.has('aihorde')).toBe(true);
    expect(ZERO_SIGNUP_CLOUD_PROVIDER_SET.has('blockrun')).toBe(true);
    expect(ZERO_SIGNUP_CLOUD_PROVIDER_SET.has('kilo-gateway')).toBe(true);
    expect(PROVIDER_METADATA['aihorde'].zeroSignupDefaultSecret).toBe('0000000000');
    expect(PROVIDER_METADATA['blockrun'].zeroSignupDefaultSecret).toBe('keyless');
    expect(PROVIDER_METADATA['kilo-gateway'].zeroSignupDefaultSecret).toBe('keyless');
    expect(PROVIDER_METADATA['kilo-gateway'].oauthSupported).toBe(true);
    expect(PROVIDER_METADATA['kilo-gateway'].privacyPolicy).toBe('upstream-trains');
    expect(PROVIDER_METADATA['inpherio'].inferenceBaseUrl).toBe('https://inpherio.co.uk/v1');
    expect(PROVIDER_METADATA['inpherio'].estimatedDailyRequests).toBe(25);
    expect(PROVIDER_METADATA['inpherio'].estimatedDailyTokens).toBe(20_000);
    expect(PROVIDER_METADATA['inpherio'].privacyPolicy).toBe('upstream-logs-no-train');
    expect(PROVIDER_METADATA['siliconflow'].inferenceBaseUrl).toBe('https://api.siliconflow.cn/v1');
    expect(PROVIDER_METADATA['siliconflow'].privacyPolicy).toBe('upstream-trains');
    expect((UPSTREAM_PROVIDER_IDS as readonly string[]).includes('inferaft')).toBe(false);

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
      expect(['zdr', 'upstream-logs-no-train', 'upstream-trains']).toContain(meta.privacyPolicy);
      expect(meta.hardStopGuaranteed).toBe(true);
      expect(meta.badgeLabel.length).toBeGreaterThan(2);
    }

    // Exact 6 1-Click OAuth providers verified
    const oauthProviders = PROVIDER_LIST.filter((p) => p.oauthSupported).map((p) => p.id);
    expect(oauthProviders).toEqual([
      'openrouter',
      'cloudflare-workers-ai',
      'kilo-gateway',
      'orcarouter',
      'bazaarlink',
      'kado',
    ]);
    expect(PROVIDER_METADATA['openrouter'].oauthUrl).toBe('https://openrouter.ai/auth');
    expect(PROVIDER_METADATA['bazaarlink'].oauthUrl).toBe('https://bazaarlink.ai/auth');
    expect(PROVIDER_METADATA['orcarouter'].oauthUrl).toBe('https://www.orcarouter.ai/auth');
    expect(PROVIDER_METADATA['orcarouter'].tokenExpiryDays).toBe(90);
    expect(PROVIDER_METADATA['kilo-gateway'].oauthUrl).toBe('https://uts.kiloapps.io/authorize');
    expect(PROVIDER_METADATA['cloudflare-workers-ai'].oauthUrl).toBe(
      'https://dash.cloudflare.com/oauth2/auth',
    );
    expect(PROVIDER_METADATA['kado'].oauthUrl).toBe('https://kado.so/oauth/authorize');

    // Verified endpoints, privacy policies, and compliance gates across existing + 22 new V4.1 providers
    expect(PROVIDER_METADATA['google-ai-studio'].complianceGate).toBe('google-geo');
    expect(PROVIDER_METADATA['nvidia-nim'].complianceGate).toBe('nim-non-commercial');
    expect(PROVIDER_METADATA['cloudflare-workers-ai'].privacyPolicy).toBe('zdr');
    expect(PROVIDER_METADATA['cloudflare-workers-ai'].keyPrefixHint).toBe('accountId:apiToken');
    expect(PROVIDER_METADATA['cohere'].complianceGate).toBe('cohere-non-commercial');
    expect(PROVIDER_METADATA['cohere'].resetSchedule).toBe('Monthly Reset');
    expect(PROVIDER_METADATA['cohere'].resetScheduleType).toBe('monthly-reset');
    expect(PROVIDER_METADATA['vaaya'].inferenceBaseUrl).toBe('https://vaaya.ai/api/llm/v1');
    expect(PROVIDER_METADATA['vaaya'].privacyPolicy).toBe('upstream-logs-no-train');
    expect(PROVIDER_METADATA['vaaya'].resetSchedule).toBe('18:30 UTC');
    expect(PROVIDER_METADATA['clod'].inferenceBaseUrl).toBe('https://api.clod.io/v1');
    expect(PROVIDER_METADATA['clod'].privacyPolicy).toBe('upstream-logs-no-train');
    expect(PROVIDER_METADATA['freeinference'].inferenceBaseUrl).toBe('https://freeinference.org/v1');
    expect(PROVIDER_METADATA['freeinference'].complianceGate).toBe('harvard-research-logging');
    expect(PROVIDER_METADATA['orcarouter'].inferenceBaseUrl).toBe('https://api.orcarouter.ai/v1');
    expect(PROVIDER_METADATA['bazaarlink'].inferenceBaseUrl).toBe('https://api.bazaarlink.ai/v1');
    expect(PROVIDER_METADATA['nous-portal'].inferenceBaseUrl).toBe(
      'https://inference-api.nousresearch.com/v1',
    );
    expect(PROVIDER_METADATA['nous-portal'].privacyPolicy).toBe('upstream-trains');
    expect(PROVIDER_METADATA['amd-token-factory'].inferenceBaseUrl).toBe(
      'https://developer.amd.com.cn/radeon/api/v1',
    );
    expect(PROVIDER_METADATA['amd-token-factory'].privacyPolicy).toBe('upstream-logs-no-train');
    expect(PROVIDER_METADATA['amd-token-factory'].resetSchedule).toBe('00:00 CST');
    expect(PROVIDER_METADATA['amd-token-factory'].complianceGate).toBe('amd-rocm-optin');
    expect(PROVIDER_METADATA['modelscope'].complianceGate).toBe('modelscope-cn-kyc');
    expect(PROVIDER_METADATA['coarena'].inferenceBaseUrl).toBe('https://coarena.ai/api/v1');
    expect(PROVIDER_METADATA['coarena'].complianceGate).toBe('data-sale-optin');
    expect(PROVIDER_METADATA['kado'].inferenceBaseUrl).toBe('https://api.kado.so/v1');
    expect(PROVIDER_METADATA['kado'].privacyPolicy).toBe('upstream-logs-no-train');
    expect(PROVIDER_METADATA['kado'].complianceGate).toBe('ad-funded-non-zdr');
    expect(PROVIDER_METADATA['aihorde'].inferenceBaseUrl).toBe('https://oai.aihorde.net/v1');
    expect(PROVIDER_METADATA['aihorde'].complianceGate).toBe('volunteer-gpu-non-zdr');
    expect(PROVIDER_METADATA['blockrun'].inferenceBaseUrl).toBe('https://blockrun.ai/api/v1');
    expect(PROVIDER_METADATA['blockrun'].complianceGate).toBe('upstream-free-non-zdr');
    expect(PROVIDER_METADATA['munito'].inferenceBaseUrl).toBe('https://api.munito.ai/inference/v1');
    expect(PROVIDER_METADATA['munito'].privacyPolicy).toBe('zdr');
    expect(PROVIDER_METADATA['tokenrouter'].inferenceBaseUrl).toBe('https://api.tokenrouter.com/v1');
    expect(PROVIDER_METADATA['tokenrouter'].privacyPolicy).toBe('upstream-logs-no-train');
    expect(PROVIDER_METADATA['dl-new'].inferenceBaseUrl).toBe('https://api.dl.new/v1');
    expect(PROVIDER_METADATA['kitani'].inferenceBaseUrl).toBe('https://api.kitani.ai/v1');
    expect(PROVIDER_METADATA['kitani'].complianceGate).toBe('decentralized-miner-non-zdr');
    expect(PROVIDER_METADATA['tokenharbor'].inferenceBaseUrl).toBe('https://tokenharbor.ai/v1');
    expect(PROVIDER_METADATA['tokenharbor'].complianceGate).toBe('prompt-archive-non-zdr');
    expect(PROVIDER_METADATA['zro'].inferenceBaseUrl).toBe('https://zro.moonmath.ai/v1');
    expect(PROVIDER_METADATA['zro'].complianceGate).toBe('free-tier-non-zdr');
    expect(PROVIDER_METADATA['waterfall'].inferenceBaseUrl).toBe('https://api.getwaterfall.org/v1');
    expect(PROVIDER_METADATA['llmtr'].inferenceBaseUrl).toBe('https://llmtr.com/v1');
    expect(PROVIDER_METADATA['gonka'].inferenceBaseUrl).toBe('https://proxy.gonkabroker.com/v1');
    expect(PROVIDER_METADATA['runcrate'].inferenceBaseUrl).toBe('https://api.runcrate.ai/v1');
    expect(PROVIDER_METADATA['routeway'].inferenceBaseUrl).toBe('https://api.routeway.ai/v1');
    expect(PROVIDER_METADATA['merkium'].inferenceBaseUrl).toBe('https://chat.merkium.nl/api/v1');
    expect(PROVIDER_METADATA['merkium'].privacyPolicy).toBe('upstream-logs-no-train');
    expect(PROVIDER_METADATA['opentyphoon'].inferenceBaseUrl).toBe('https://api.opentyphoon.ai/v1');
    expect(PROVIDER_METADATA['opentyphoon'].complianceGate).toBe('research-data-non-zdr');
    expect(PROVIDER_METADATA['plugsky'].inferenceBaseUrl).toBe('https://api.plugsky.com/v1');
    expect(PROVIDER_METADATA['malibu'].inferenceBaseUrl).toBe('https://api.malibu.tech/v1');
    expect(PROVIDER_METADATA['synap402'].inferenceBaseUrl).toBe('https://synap402.com/v1');
    expect(PROVIDER_METADATA['synap402'].privacyPolicy).toBe('upstream-logs-no-train');
    expect(PROVIDER_METADATA['moondream'].inferenceBaseUrl).toBe('https://api.moondream.ai/v1');
    expect(PROVIDER_METADATA['moondream'].privacyPolicy).toBe('zdr');
    expect(PROVIDER_METADATA['elevenlabs'].resetScheduleType).toBe('monthly-reset');
    expect(PROVIDER_METADATA['cartesia'].resetScheduleType).toBe('monthly-reset');
    expect(PROVIDER_METADATA['inworld'].resetScheduleType).toBe('monthly-reset');
    expect(PROVIDER_METADATA['fish-audio'].inferenceBaseUrl).toBe('https://api.fish.audio');
    const fish = PROVIDER_METADATA['fish-audio'];
    const speech = getMediaModelById('fish-audio/s3-pro-free')!;
    expect(fish.resetScheduleType).toBe('fair-use');
    expect(fish.resetSchedule).toBe('Fair use');
    expect(speech.resetSchedule).toBe(fish.resetSchedule);
    expect(MEDIA_PROVIDER_FREE_DEFAULTS['fish-audio']).toEqual({ limit: null, unit: 'req', period: 'fair-use' });
    expect([fish.freeLimits, fish.badgeLabel, speech.specLabel, speech.speedLabel].join(' ')).not.toMatch(/credits|\bcr\/|\dK?\/mo|monthly|\dms/i);
    expect(PROVIDER_METADATA['fish-audio'].complianceGate).toBe('fish-non-commercial');

    // Removed finite/paid/card-required & gray-market providers must NOT exist in PROVIDER_METADATA or schema
    for (const removedProvider of [
      'pollinations-byop',
      'pollinations',
      'sambanova',
      'tripo3d',
      'assemblyai',
      'jina',
      'opencode-zen',
      'github-models',
      'cerebras',
      'agentrouter',
      'ccode',
      'bynara',
      'freemodel',
      'beatapi',
      'freepi',
      'aihubmix',
      'inferbase',
      'sandbase',
      'experientiallabs',
      'axforge',
      'aionlabs',
    ]) {
      expect(getProviderMetadata(removedProvider)).toBeUndefined();
      expect(UpstreamProviderIdSchema.safeParse(removedProvider).success).toBe(false);
    }
  });

  it('restricts opt-in BYOK to the approved recurring free routes, including on mixed-privacy models', () => {
    const providers = [
      {
        id: 'llm-kiwi',
        baseUrl: 'https://api.llm.kiwi/v1',
        gate: 'upstream-free-non-zdr',
        pairs: [
          ['nvidia/nemotron-3-ultra-550b-a55b:free', 'nemotron-3-ultra'],
          ['minimax/minimax-m3', 'minimax-m3'],
        ],
      },
      {
        id: 'z-ai',
        baseUrl: 'https://api.z.ai/api/paas/v4',
        gate: 'z-ai-regional-non-zdr',
        pairs: [
          ['z-ai/glm-4.7-flash', 'GLM-4.7-Flash'],
          ['z-ai/glm-4.6v-flash', 'GLM-4.6V-Flash'],
        ],
      },
    ] as const;

    for (const { id, baseUrl, gate, pairs } of providers) {
      expect(PROVIDER_METADATA[id]).toMatchObject({
        inferenceBaseUrl: baseUrl,
        accessMode: 'free-byok',
        oauthSupported: false,
        hardStopGuaranteed: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: gate,
      });
      expect(PROVIDER_METADATA[id].zeroSignupDefaultSecret).toBeUndefined();
      expect(ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(id)).toBe(false);
      expect(listPublicModels({ provider: id, zdrOnly: true })).toEqual([]);
      const routes = ALL_MODELS.flatMap((model) =>
        model.routes.filter((r) => r.provider === id).map((r) => [model.id, r.upstreamModelId]),
      );
      expect(routes).toEqual(pairs);
      expect(MEDIA_MODELS.some((model) => model.routes.some((r) => r.provider === id))).toBe(false);
    }
    expect(getModelById('z-ai/glm-4.7-flash')).toMatchObject({
      contextLength: 131_072, supportsVision: false, inputModalities: ['text'], privacyPolicy: 'zdr',
    });
    expect(getModelById('z-ai/glm-4.6v-flash')).toMatchObject({
      contextLength: 128_000, supportsVision: true, inputModalities: ['text', 'image'],
    });
  });

  it('structurally enforces ZERO finite/paid/gray-market provider routes, 100% Zero-Operator-AI-Spend, verified slugs, and compliance gates across all providers', () => {
    const bannedProviders = new Set([
      'pollinations-byop',
      'pollinations',
      'sambanova',
      'tripo3d',
      'assemblyai',
      'jina',
      'opencode-zen',
      'github-models',
      'cerebras',
      'agentrouter',
      'ccode',
      'bynara',
      'freemodel',
      'beatapi',
      'freepi',
      'aihubmix',
      'inferbase',
      'sandbase',
      'experientiallabs',
      'axforge',
      'aionlabs',
    ]);
    const deadSlugs = new Set([
      'subquadratic/subq-savant-1.4',
      'qwen/qwen3.8-27b:free',
      '@cf/qwen/qwen-3.8-27b',
      'nvidia/nemotron-3-120b-a12b:free',
      'meta-llama/llama-4-scout:free',
      'opencode/deepseek-v4.1-flash-free',
    ]);
    const deadOpenRouterSlugs = new Set(['openai/gpt-oss-120b:free']);

    const usedLlmProviders = new Set<string>();
    const usedAllProviders = new Set<string>();

    for (const model of ALL_MODELS) {
      expect(model.routes.length).toBeGreaterThan(0);
      expect(deadSlugs.has(model.id)).toBe(false);

      const hasVisualModality =
        model.inputModalities.includes('image') || model.inputModalities.includes('video');
      expect(model.supportsVision).toBe(hasVisualModality);

      const hasZdrRoute = model.routes.some((r) => r.privacyPolicy === 'zdr');
      const hasLogsNoTrainRoute = model.routes.some(
        (r) => r.privacyPolicy === 'upstream-logs-no-train',
      );
      expect(model.privacyPolicy).toBe(
        hasZdrRoute ? 'zdr' : hasLogsNoTrainRoute ? 'upstream-logs-no-train' : 'upstream-trains',
      );

      for (const route of model.routes) {
        expect(route.requiresUserCredential).toBe(true);
        expect(deadSlugs.has(route.upstreamModelId)).toBe(false);
        if (route.provider === 'openrouter') {
          expect(deadOpenRouterSlugs.has(route.upstreamModelId)).toBe(false);
        }
        expect(bannedProviders.has(route.provider)).toBe(false);
        expect(LLM_PROVIDER_IDS).toContain(route.provider);
        usedLlmProviders.add(route.provider);
        usedAllProviders.add(route.provider);

        const providerMeta = PROVIDER_METADATA[route.provider];
        expect(route.privacyPolicy).toBe(providerMeta.privacyPolicy);
        expect(route.complianceGate).toBe(providerMeta.complianceGate);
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
      const hasZdrRoute = media.routes.some((r) => r.privacyPolicy === 'zdr');
      const hasLogsNoTrainRoute = media.routes.some(
        (r) => r.privacyPolicy === 'upstream-logs-no-train',
      );
      expect(media.privacyPolicy).toBe(
        hasZdrRoute ? 'zdr' : hasLogsNoTrainRoute ? 'upstream-logs-no-train' : 'upstream-trains',
      );

      for (const route of media.routes) {
        expect(bannedProviders.has(route.provider)).toBe(false);
        if ((LLM_PROVIDER_IDS as readonly string[]).includes(route.provider)) {
          usedLlmProviders.add(route.provider);
        }
        usedAllProviders.add(route.provider);
      }
    }

    const searchToolSet = new Set<string>(SEARCH_TOOL_PROVIDER_IDS);
    const activeLlmProviderCount = LLM_PROVIDER_IDS.filter(
      (id) => !PROVIDER_METADATA[id].suspendedReason,
    ).length;
    const activeModelProviderCount = UPSTREAM_PROVIDER_IDS.filter(
      (id) => !PROVIDER_METADATA[id].suspendedReason && !searchToolSet.has(id),
    ).length;
    expect(usedLlmProviders.size).toBe(activeLlmProviderCount);
    expect(usedAllProviders.size).toBe(activeModelProviderCount);
  });

  it('verifies Track A logprobs, fixed Cloudflare slug, rescued hy4-flash, 8 new 2026 LLMs, and upgraded multi-provider recurring $0 routes', () => {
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
    expect(
      getModelById('deepseek/deepseek-v4.1-flash-1214')?.routes.map((r) => [
        r.provider,
        r.upstreamModelId,
        r.privacyPolicy,
      ]),
    ).toEqual([
      ['munito', 'deepseek-ai/deepseek-v4.1-flash-1214', 'zdr'],
      ['tokenrouter', 'deepseek/deepseek-v4.1-flash-1214-free', 'upstream-logs-no-train'],
      ['orcarouter', 'deepseek/deepseek-v4.1-flash-1214-free', 'upstream-trains'],
      ['dl-new', 'deepseek/deepseek-v4.1-flash-1214', 'upstream-logs-no-train'],
      ['tokenharbor', 'deepseek-v4.1-flash:free', 'upstream-trains'],
      ['zro', 'deepseek-v4.1-flash', 'upstream-trains'],
      ['amd-token-factory', 'DeepSeek-V4.1-Flash-1214', 'upstream-logs-no-train'],
      ['modelscope', 'deepseek-ai/DeepSeek-V4.1-Flash-1214', 'upstream-trains'],
    ]);
    expect(getModelById('qwen/qwen4-35b-a3b')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['nvidia-nim', 'qwen/qwen4-35b-a3b'],
      ['freeinference', 'qwen4-35b-a3b'],
      ['kitani', 'qwen/qwen4-35b-a3b'],
      ['aihorde', 'Qwen/Qwen4-35B-A3B'],
      ['amd-token-factory', 'Qwen4-35B-A3B'],
      ['modelscope', 'Qwen/Qwen4-35B-A3B'],
    ]);
    expect(
      getModelById('deepseek/deepseek-v4.1-flash-1017')?.routes.map((r) => [r.provider, r.upstreamModelId]),
    ).toEqual([
      ['vaaya', 'deepseek/deepseek-v4.1-flash:free'],
      ['kado', 'kado'],
      ['bazaarlink', 'deepseek/deepseek-flash-free:free'],
      ['llmtr', 'evren/deepseek-v4.1-flash-tr'],
      ['modelscope', 'deepseek-ai/DeepSeek-V4.1-Flash-1017'],
      ['munito', 'deepseek-ai/deepseek-v4.1-flash-1017'],
    ]);
    expect(getModelById('z-ai/glm-5.3-flash')?.privacyPolicy).toBe('upstream-logs-no-train');
    expect(getModelById('z-ai/glm-5.3-flash')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['nvidia-nim', 'z-ai/glm-5.3-flash'],
      ['orcarouter', 'z-ai/glm-5.3-flash-free'],
      ['freeinference', 'glm-5.3-flash'],
      ['amd-token-factory', 'GLM-5.3-Flash'],
      ['gonka', 'zai-org/GLM-5.3-Flash'],
    ]);
    expect(
      getModelById('google/gemma-4-31b-it:free')?.routes.map((r) => [r.provider, r.upstreamModelId]),
    ).toEqual([
      ['openrouter', 'google/gemma-4-31b-it:free'],
      ['clod', 'clod/gemma-4-31b-it'],
      ['requesty', 'google/gemma-4-31b-it'],
      ['google-ai-studio', 'gemma-4-31b-it'],
      ['amd-token-factory', 'Gemma-4-31B'],
      ['waterfall', 'gemma-4-31b-free'],
    ]);
    // Verified Cloudflare Workers AI ZDR route (Synap402 mismatched qwen3-coder-30b & Runcrate paid-listed removed)
    expect(
      getModelById('qwen/qwen3.8-27b')?.routes.map((r) => [r.provider, r.upstreamModelId, r.privacyPolicy]),
    ).toEqual([
      ['groq', 'qwen/qwen3.8-27b', 'upstream-logs-no-train'],
      ['cloudflare-workers-ai', '@cf/qwen/qwen3.8-27b', 'zdr'],
      ['amd-token-factory', 'Qwen3.8-27B', 'upstream-logs-no-train'],
      ['modelscope', 'Qwen/Qwen3.8-27B', 'upstream-trains'],
    ]);
    expect(
      getModelById('nvidia/nemotron-3.5-lightning:free')?.routes.map((r) => [r.provider, r.upstreamModelId]),
    ).toEqual([
      ['openrouter', 'nvidia/nemotron-3.5-lightning:free'],
      ['requesty', 'nvidia/nemotron-3.5-lightning-30b-a3b'],
      ['bazaarlink', 'nvidia/nemotron-3.5-lightning-free:free'],
      ['nvidia-nim', 'nvidia/nemotron-3.5-lightning-30b-a3b'],
      ['kilo-gateway', 'nvidia/nemotron-3.5-lightning:free'],
      ['blockrun', 'nvidia/nemotron-3.5-lightning'],
      ['waterfall', 'nemotron-3.5-lightning-free'],
    ]);
    expect(
      getModelById('google/gemma-4-26b-a4b-it:free')?.routes.map((r) => [r.provider, r.upstreamModelId]),
    ).toEqual([
      ['openrouter', 'google/gemma-4-26b-a4b-it:free'],
      ['vaaya', 'google/gemma-4-26b-a4b-it:free'],
      ['cloudflare-workers-ai', '@cf/google/gemma-4-26b-a4b-it'],
      ['google-ai-studio', 'gemma-4-26b-a4b-it'],
      ['waterfall', 'gemma-4-26b-free'],
    ]);
    expect(getModelById('reflection/beam-contributor')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['kilo-gateway', 'reflection/beam-contributor'],
      ['bazaarlink', 'reflection/beam-contributor:free'],
    ]);
    expect(getModelById('upstage/solar-mini-4-5-free')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['kilo-gateway', 'upstage/solar-mini-4-5-free'],
      ['nous-portal', 'upstage/solar-mini-4-5:free'],
    ]);
    // Rescued Tencent HY4 Flash on AMD Token Factory (2-day rolling retention, no training, non-ZDR)
    expect(getModelById('tencent/hy4-flash')?.routes.map((r) => [r.provider, r.upstreamModelId, r.privacyPolicy])).toEqual([
      ['amd-token-factory', 'Hy4-flash', 'upstream-logs-no-train'],
    ]);
    expect(getModelById('nvidia/nemotron-3-ultra-550b-a55b:free')?.routes).toHaveLength(7);
    expect(getModelById('z-ai/glm-5.3:free')?.routes).toHaveLength(2);
    expect(getModelById('moonshotai/kimi-k3.1-pro')?.routes).toHaveLength(2);
    expect(getModelById('minimaxai/minimax-m3.1-flash')?.routes).toHaveLength(2);
    expect(getModelById('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free')?.routes).toHaveLength(7);
    expect(getModelById('qwen/qwen3.8-flash-next')?.routes).toHaveLength(3);
    expect(getModelById('qwen/qwen3.8-flash-next')?.routes[0]?.upstreamModelId).toBe(
      'evren/qwen3.8-flash-next',
    );
    expect(getModelById('z-ai/glm-5.3:free')?.routes[1]?.upstreamModelId).toBe('glm-5.3-free');
    expect(getModelById('prime-intellect/intellect-4:free')?.routes).toHaveLength(3);
    expect(getModelById('recursive/flint-v1.1:free')?.routes).toHaveLength(3);
    expect(getModelById('scaledown/toolcall:free')?.routes).toHaveLength(3);
    expect(getModelById('particle-ai/particle-1:free')?.routes).toHaveLength(3);
    expect(getModelById('liquid/lfm-3-1.7b:free')?.routes).toHaveLength(3);
    expect(getModelById('liquid/lfm-3-1.7b:free')?.routes.map((r) => r.provider)).toEqual([
      'openrouter',
      'kilo-gateway',
      'waterfall',
    ]);
    expect(getModelById('minimax/minimax-m3')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['modelscope', 'MiniMax/MiniMax-M3'],
      ['llm-kiwi', 'minimax-m3'],
    ]);
    expect(getModelById('google/gemma-4-e4b')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['inpherio', 'gemma4:e4b'],
      ['aihorde', 'koboldcpp/gemma-4-E4B-it'],
    ]);
    expect(getModelById('qwen/qwen3.5-2b')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['inpherio', 'qwen3.5:2b'],
    ]);
    expect(getModelById('paddlepaddle/paddleocr-vl-1.5')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['siliconflow', 'PaddlePaddle/PaddleOCR-VL-1.5'],
    ]);
    expect(getModelById('stealth/glyph-cluster')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['kilo-gateway', 'stealth/glyph-cluster'],
      ['bazaarlink', 'stealth/glyph-cluster:free'],
    ]);
    expect(getModelById('qwen/qwen3.7-flash:free')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['bazaarlink', 'qwen/qwen3.7-flash:free'],
    ]);

    expect(getModelById('openai/gpt-6-luna')?.isSubagent).toBe(true);
    expect(getModelById('xiaomi/mimo-v2.6-flash:free')?.routes[0]?.provider).toBe('tokenharbor');
    expect(getModelById('merkium/charon-1.2')?.privacyPolicy).toBe('upstream-logs-no-train');
    expect(getModelById('merkium/neptune-1.1')?.privacyPolicy).toBe('upstream-logs-no-train');
    expect(getModelById('opentyphoon/typhoon-v2.5-30b-a3b')?.routes[0]?.upstreamModelId).toBe(
      'typhoon-v2.5-30b-a3b-instruct',
    );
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
      'openai/gpt-oss-120b',
      'qwen/qwen3.8-27b',
      'z-ai/glm-4.7-flash',
      'google/gemma-4-26b-a4b-it:free',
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

    // CRITICAL: Historical immutable C2SP Merkle receipts keep 'sandbox' & 'oauth-pollinations' verifiable forever,
    // while V4.1 expands QuotaSourceSchema & PrivacyPolicySchema cleanly!
    for (const source of [
      'sandbox',
      'byok',
      'oauth-openrouter',
      'oauth-bazaarlink',
      'oauth-orcarouter',
      'oauth-kilo',
      'oauth-cloudflare',
      'oauth-kado',
      'oauth-pollinations',
      'zero-signup-cloud',
      'playground-byok',
    ] as const) {
      expect(QuotaSourceSchema.parse(source)).toBe(source);
    }
    for (const policy of ['zdr', 'upstream-logs-no-train', 'upstream-trains'] as const) {
      expect(PrivacyPolicySchema.parse(policy)).toBe(policy);
    }
  });

  it('filters listPublicModels by zdrOnly, includeOptionalByok, accessMode, category, flagshipOnly, featuredOnly, and provider', () => {
    expect(listPublicModels()).toHaveLength(12);
    expect(listPublicModels({ includeOptionalByok: true })).toHaveLength(54);
    expect(listPublicModels({ accessMode: 'openrouter-free' })).toHaveLength(12);
    expect(listPublicModels({ accessMode: 'free-byok' })).toHaveLength(42);
    expect(listPublicModels({ featuredOnly: true })).toHaveLength(30);

    const flagships = listPublicModels({ flagshipOnly: true });
    expect(flagships.length).toBeGreaterThanOrEqual(18);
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
        'merkium/charon-1.2',
        'merkium/neptune-1.1',
      ]),
    );

    expect(listPublicModels({ provider: 'groq' }).map((m) => m.id)).toEqual([
      'qwen/qwen3.8-27b',
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b',
    ]);
    expect(listPublicModels({ provider: 'kilo-gateway' })).toHaveLength(11);
    expect(listPublicModels({ provider: 'cloudflare-workers-ai' })).toHaveLength(7);
    expect(listPublicModels({ provider: 'requesty' })).toHaveLength(4);
    expect(listPublicModels({ provider: 'cohere' })).toHaveLength(2);
    expect(listPublicModels({ provider: 'vaaya' })).toHaveLength(4);
    expect(listPublicModels({ provider: 'clod' })).toHaveLength(1);
    expect(listPublicModels({ provider: 'freeinference' })).toHaveLength(2);
    expect(listPublicModels({ provider: 'orcarouter' })).toHaveLength(2);
    expect(listPublicModels({ provider: 'bazaarlink' })).toHaveLength(5);
    expect(listPublicModels({ provider: 'nous-portal' })).toHaveLength(1);
    expect(listPublicModels({ provider: 'amd-token-factory' })).toHaveLength(6);
    expect(listPublicModels({ provider: 'modelscope' })).toHaveLength(11);
    expect(listPublicModels({ provider: 'coarena' })).toHaveLength(0);
    expect(listPublicModels({ provider: 'kado' })).toHaveLength(1);
    expect(listPublicModels({ provider: 'aihorde' })).toHaveLength(3);
    expect(listPublicModels({ provider: 'blockrun' })).toHaveLength(8);
    expect(listPublicModels({ provider: 'munito' })).toHaveLength(3);
    expect(listPublicModels({ provider: 'tokenrouter' })).toHaveLength(2);
    expect(listPublicModels({ provider: 'dl-new' })).toHaveLength(1);
    expect(listPublicModels({ provider: 'kitani' })).toHaveLength(1);
    expect(listPublicModels({ provider: 'tokenharbor' })).toHaveLength(2);
    expect(listPublicModels({ provider: 'zro' })).toHaveLength(1);
    expect(listPublicModels({ provider: 'waterfall' })).toHaveLength(12);
    expect(listPublicModels({ provider: 'llmtr' })).toHaveLength(5);
    expect(listPublicModels({ provider: 'gonka' })).toHaveLength(1);
    expect(listPublicModels({ provider: 'runcrate' })).toHaveLength(0);
    expect(listPublicModels({ provider: 'inpherio' })).toHaveLength(2);
    expect(listPublicModels({ provider: 'siliconflow' })).toHaveLength(1);
    expect(listPublicModels({ provider: 'routeway' })).toHaveLength(0);
    expect(listPublicModels({ provider: 'merkium' })).toHaveLength(2);
    expect(listPublicModels({ provider: 'opentyphoon' })).toHaveLength(1);
    expect(listPublicModels({ provider: 'plugsky' })).toHaveLength(0);
    expect(listPublicModels({ provider: 'malibu' })).toHaveLength(1);
    expect(listPublicModels({ provider: 'synap402' })).toHaveLength(0);

    const zdrPublicModels = listPublicModels({ includeOptionalByok: true, zdrOnly: true });
    expect(new Set(zdrPublicModels.map((m) => m.id))).toEqual(
      new Set([
        'deepseek/deepseek-v4.1-flash-1214',
        'deepseek/deepseek-v4.1-flash-1017',
        'thinkingmachines/inkling-2-mini',
        'qwen/qwen3.8-27b',
        'google/gemma-4-26b-a4b-it:free',
        'z-ai/glm-4.7-flash',
        'openai/gpt-oss-120b',
        'openai/gpt-oss-20b',
        'mistralai/mistral-small-3.1-24b-instruct',
        'meta-llama/llama-4-scout-17b-16e-instruct',
      ]),
    );
    for (let i = 1; i < zdrPublicModels.length; i++) {
      expect(zdrPublicModels[i - 1]!.popularityRank).toBeLessThan(zdrPublicModels[i]!.popularityRank);
    }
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
      'Fair use',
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

  it('pins DeepSeek V4.1 shorthand to one checkpoint for routing and receipt validation', () => {
    const modelRequested = 'deepseek/deepseek-v4.1:fast:zdr:cache';
    const modelServed = 'deepseek/deepseek-v4.1-flash-1214';
    expect(resolveModelOrAlias(modelRequested)?.resolvedModelId).toBe(modelServed);
    expect(isValidReceiptModelMatch({ modelRequested, modelServed })).toEqual({ ok: true });
    expect(isValidReceiptModelMatch({
      modelRequested, modelServed: 'deepseek/deepseek-v4.1-flash-1017',
    }).ok).toBe(false);
  });

  it.each([
    ['wireseal/auto', 'microsoft/trellis'],
    ['wireseal/image', 'google/gemini-helium'],
    ['wireseal/tts:never-stop', 'google/gemini-transcribe-1'],
    ['black-forest-labs/flux-2-dev', 'cohere/rerank-v5.0-pro'],
    ['wireseal/coding', 'deepseek/deepseek-v4.1'],
    ['wireseal/auto,google/gemini-helium', 'deepseek/deepseek-v4.1'],
  ])('rejects a receipt for %s naming an incompatible modality or noncanonical %s', (modelRequested, modelServed) => {
    expect(isValidReceiptModelMatch({ modelRequested, modelServed, failoverCount: 1 }).ok).toBe(false);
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
      modifiers: {
        zdr: true,
        fast: false,
        fallback: false,
        neverStop: false,
        redact: false,
        compact: false,
        online: false,
        cache: false,
      },
      hasModifiers: true,
    });
    expect(parseModelSlugModifiers('wireseal/auto:zdr:fast')).toEqual({
      raw: 'wireseal/auto:zdr:fast',
      baseModelId: 'wireseal/auto',
      comboSlug: null,
      modifiers: {
        zdr: true,
        fast: true,
        fallback: false,
        neverStop: false,
        redact: false,
        compact: false,
        online: false,
        cache: false,
      },
      hasModifiers: true,
    });
    expect(parseModelSlugModifiers('z-ai/glm-5.3:free:FALLBACK:ZDR:Fast')).toEqual({
      raw: 'z-ai/glm-5.3:free:FALLBACK:ZDR:Fast',
      baseModelId: 'z-ai/glm-5.3:free',
      comboSlug: null,
      modifiers: {
        zdr: true,
        fast: true,
        fallback: true,
        neverStop: false,
        redact: false,
        compact: false,
        online: false,
        cache: false,
      },
      hasModifiers: true,
    });
    expect(parseModelSlugModifiers('google/gemini-helium:fallback')).toEqual({
      raw: 'google/gemini-helium:fallback',
      baseModelId: 'google/gemini-helium',
      comboSlug: null,
      modifiers: {
        zdr: false,
        fast: false,
        fallback: true,
        neverStop: false,
        redact: false,
        compact: false,
        online: false,
        cache: false,
      },
      hasModifiers: true,
    });
    expect(parseRoutingModifiers('google/gemini-helium:never-stop')).toEqual({
      raw: 'google/gemini-helium:never-stop',
      baseModelId: 'google/gemini-helium',
      comboSlug: null,
      modifiers: {
        zdr: false,
        fast: false,
        fallback: false,
        neverStop: true,
        redact: false,
        compact: false,
        online: false,
        cache: false,
      },
      hasModifiers: true,
    });
    expect(parseRoutingModifiers('google/gemini-helium:zdr:NEVER-STOP:fast')).toEqual({
      raw: 'google/gemini-helium:zdr:NEVER-STOP:fast',
      baseModelId: 'google/gemini-helium',
      comboSlug: null,
      modifiers: {
        zdr: true,
        fast: true,
        fallback: false,
        neverStop: true,
        redact: false,
        compact: false,
        online: false,
        cache: false,
      },
      hasModifiers: true,
    });
    expect(parseModelSlugModifiers('wireseal/fast')).toEqual({
      raw: 'wireseal/fast',
      baseModelId: 'wireseal/fast',
      comboSlug: null,
      modifiers: {
        zdr: false,
        fast: false,
        fallback: false,
        neverStop: false,
        redact: false,
        compact: false,
        online: false,
        cache: false,
      },
      hasModifiers: false,
    });
    expect(parseModelSlugModifiers('wireseal/combo/swe-daily:zdr')).toEqual({
      raw: 'wireseal/combo/swe-daily:zdr',
      baseModelId: 'wireseal/combo/swe-daily',
      comboSlug: 'swe-daily',
      modifiers: {
        zdr: true,
        fast: false,
        fallback: false,
        neverStop: false,
        redact: false,
        compact: false,
        online: false,
        cache: false,
      },
      hasModifiers: true,
    });
    expect(isComboModelId('wireseal/combo/swe-daily')).toBe(true);
    expect(extractComboSlug('wireseal/combo/swe-daily:zdr:fallback')).toBe('swe-daily');
    expect(isComboModelId('wireseal/combo/INVALID')).toBe(false);
    expect(extractComboSlug('wireseal/combo/a')).toBeNull();

    const resolvedMod = resolveModelOrAlias('z-ai/glm-5.3:free:zdr:fast');
    expect(resolvedMod?.resolvedModelId).toBe('z-ai/glm-5.3:free');
    expect(resolvedMod?.modifiers).toEqual({
      zdr: true,
      fast: true,
      fallback: false,
      neverStop: false,
      redact: false,
      compact: false,
      online: false,
      cache: false,
    });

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
    expect(PROVIDER_METADATA.groq.estimatedDailyRequests).toBe(100);
    expect(PROVIDER_METADATA.groq.estimatedDailyTokens).toBe(200_000);
    expect(PROVIDER_METADATA.groq.freeLimits).toContain('qwen/qwen3.8-27b');
    expect(PROVIDER_METADATA.groq.freeLimits).toContain('Whisper STT & Orpheus TTS separately');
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
      expect(tpl.steps.length).toBeGreaterThanOrEqual(tpl.zdrOnly ? 2 : 3);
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

    // Key prefix detection — including new V4.1 unambiguous prefixes and zero generic sk-/sk_ collision!
    expect(detectProviderFromKeyPrefix('sk-or-v1-abc123456')).toBe('openrouter');
    expect(detectProviderFromKeyPrefix('nvapi-abc123456')).toBe('nvidia-nim');
    expect(detectProviderFromKeyPrefix('AIzaSyD1234567890')).toBe('google-ai-studio');
    expect(detectProviderFromKeyPrefix('gsk_abc1234567890')).toBe('groq');
    expect(detectProviderFromKeyPrefix('kilo_pat_abc123456')).toBe('kilo-gateway');
    expect(detectProviderFromKeyPrefix('kilo_bot_abc123456')).toBe('kilo-gateway');
    expect(detectProviderFromKeyPrefix('rqsty-abc123456')).toBe('requesty');
    expect(detectProviderFromKeyPrefix('vaaya_sk_abc123456')).toBe('vaaya');
    expect(detectProviderFromKeyPrefix('sk-bl-abc123456')).toBe('bazaarlink');
    expect(detectProviderFromKeyPrefix('sk-orca-abc123456')).toBe('orcarouter');
    expect(detectProviderFromKeyPrefix('sk-fish-abc123456')).toBe('fish-audio');
    expect(detectProviderFromKeyPrefix('kado_live_abc123456')).toBe('kado');
    expect(detectProviderFromKeyPrefix('kado_eu_abc123456')).toBe('kado');
    expect(detectProviderFromKeyPrefix('thk_live_abc123456')).toBe('tokenharbor');
    expect(detectProviderFromKeyPrefix('rc_live_abc123456')).toBe('runcrate');
    expect(detectProviderFromKeyPrefix('sk_kitani_abc123456')).toBe('kitani');
    expect(detectProviderFromKeyPrefix('0000000000')).toBe('aihorde');
    expect(detectProviderFromKeyPrefix('rc-amd-abc123456')).toBe('amd-token-factory');
    expect(detectProviderFromKeyPrefix('ms-abc123456')).toBe('modelscope');
    expect(detectProviderFromKeyPrefix('sk_car_abc123456')).toBe('cartesia');
    expect(detectProviderFromKeyPrefix(`${validCfAccount}:cf_live_token_123456`)).toBe(
      'cloudflare-workers-ai',
    );
    // Generic sk-/sk_ and removed providers MUST NOT collide!
    expect(detectProviderFromKeyPrefix('sk-generic-123456')).toBeNull();
    expect(detectProviderFromKeyPrefix('sk_elevenlabs_123456')).toBeNull();
    expect(detectProviderFromKeyPrefix('pk_pollinations_123')).toBeNull();
    expect(detectProviderFromKeyPrefix('jina_abc123456')).toBeNull();
    expect(detectProviderFromKeyPrefix('tsk_abc123456')).toBeNull();
    expect(detectProviderFromKeyPrefix(`${validCfAccount}.AbCdEfGh12345678`)).toBeNull();
    expect(detectProviderFromKeyPrefix('')).toBeNull();
    expect(detectProviderFromKeyPrefix('generic-opaque-key-1234567890')).toBeNull();
  });

  it('curates 50 recurring $0 multimodal & decision models & 8 aliases with zero duplicate IDs and zero removed providers', () => {
    expect(MEDIA_MODELS).toHaveLength(50);
    expect(ALL_MODELS.length + MEDIA_MODELS.length).toBe(104);
    expect(new Set(MEDIA_MODELS.map((m) => m.id)).size).toBe(50);
    expect(MEDIA_MODELS.map((m) => m.popularityRank)).toEqual(
      Array.from({ length: 50 }, (_, idx) => idx + 1),
    );
    expect(MEDIA_MODELS.every((m) => /^\d{4}-\d{2}-\d{2}$/.test(m.releasedAt))).toBe(true);
    expect(listMediaModels({ tabGroup: 'image' })).toHaveLength(5);
    expect(listMediaModels({ tabGroup: 'audio' })).toHaveLength(14);
    expect(listMediaModels({ modality: 'audio-tts' })).toHaveLength(9);
    expect(listMediaModels({ modality: 'audio-stt' })).toHaveLength(5);
    expect(listMediaModels({ tabGroup: '3d-video' })).toHaveLength(2);
    expect(listMediaModels({ tabGroup: 'rag-ocr' })).toHaveLength(16);
    expect(listMediaModels({ modality: 'ocr' })).toHaveLength(4);
    expect(listMediaModels({ tabGroup: 'decision' })).toHaveLength(13);
    expect(DECISION_MODELS).toHaveLength(13);
    expect(
      DECISION_MODELS.every(
        (m) =>
          m.modality === 'decision' &&
          m.endpoint === '/v1/decisions' &&
          m.releasedAt.startsWith('2026-'),
      ),
    ).toBe(true);

    // Strictly ZERO duplicate IDs between ALL_MODELS (46 LLMs) and MEDIA_MODELS (48 Multimodal/Decision)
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
      'langchain/raven-1:free',
    ]) {
      expect(getMediaModelById(removedMediaId)).toBeUndefined();
    }

    // Verify new V4.1 recurring $0 media additions & upgraded multi-provider media pools
    expect(getMediaModelById('black-forest-labs/flux-2-dev')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['cloudflare-workers-ai', '@cf/black-forest-labs/flux-2-dev'],
      ['clod', 'clod/flux-2-dev'],
    ]);
    expect(getMediaModelById('black-forest-labs/flux.2-klein-4b')?.routes.map((r) => r.provider)).toEqual([
      'cloudflare-workers-ai',
    ]);
    expect(getMediaModelById('fish-audio/s3-pro-free')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['fish-audio', 's3-pro-free'],
    ]);
    expect(getMediaModelById('vaaya/kokoro-82m')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['vaaya', 'hexgrad/kokoro-82m:free'],
    ]);
    expect(getMediaModelById('opentyphoon/typhoon-ocr-v1.5')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['opentyphoon', 'typhoon-ocr-v1.5'],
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
    expect(getMediaModelById('openai/whisper-large-v3-turbo')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['groq', 'whisper-large-v3-turbo'],
      ['cloudflare-workers-ai', '@cf/openai/whisper-large-v3-turbo'],
      ['vaaya', 'openai/whisper-large-v3-turbo:free'],
    ]);
    expect(getMediaModelById('nvidia/nemotron-3.5-rerank-8b')?.routes.map((r) => [r.provider, r.upstreamModelId, r.privacyPolicy])).toEqual([
      ['nvidia-nim', 'nvidia/nemotron-3.5-rerank-8b', 'upstream-trains'],
    ]);
    expect(getMediaModelById('nvidia/nemotron-3.5-rerank-8b')?.privacyPolicy).toBe('upstream-trains');
    expect(getMediaModelById('nvidia/nemotron-3.5-embed-1b:free')?.routes.map((r) => [r.provider, r.upstreamModelId, r.privacyPolicy])).toEqual([
      ['nvidia-nim', 'nvidia/nemotron-3.5-embed-1b', 'upstream-trains'],
    ]);
    expect(getMediaModelById('nvidia/nemotron-3.5-embed-1b:free')?.privacyPolicy).toBe('upstream-trains');
    expect(getMediaModelById('nvidia/nemotron-3.5-embed-8b:free')?.routes.map((r) => [r.provider, r.upstreamModelId, r.privacyPolicy])).toEqual([
      ['nvidia-nim', 'nvidia/nemotron-3.5-embed-8b', 'upstream-trains'],
    ]);
    expect(getMediaModelById('nvidia/nemotron-3.5-embed-8b:free')?.accessMode).toBe('free-byok');
    expect(getMediaModelById('nvidia/nemotron-3.5-embed-8b:free')?.privacyPolicy).toBe('upstream-trains');
    expect(getMediaModelById('nvidia/nemotron-3.5-decision-8b')?.routes.map((r) => [r.provider, r.upstreamModelId, r.privacyPolicy])).toEqual([
      ['nvidia-nim', 'nvidia/nemotron-3.5-decision-8b', 'upstream-trains'],
    ]);
    expect(getMediaModelById('nvidia/nemotron-3.5-decision-8b')?.accessMode).toBe('free-byok');
    expect(getMediaModelById('nvidia/nemotron-3.5-decision-8b')?.privacyPolicy).toBe('upstream-trains');
    expect(getMediaModelById('microsoft/trellis')?.routes[0]?.provider).toBe('nvidia-nim');
    expect(getMediaModelById('nvidia/cosmos-3')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['nvidia-nim', 'nvidia/cosmos'],
      ['clod', 'clod/video-free'],
    ]);
    expect(getMediaModelById('nvidia/cosmos-3')?.privacyPolicy).toBe('upstream-logs-no-train');
    expect(getMediaModelById('google/gemini-embedding-2')?.routes[0]?.provider).toBe(
      'google-ai-studio',
    );
    expect(getMediaModelById('cohere/embed-v5.0-pro')?.routes[0]?.provider).toBe('cohere');
    expect(getMediaModelById('cohere/embed-v5.0-fast')?.routes[0]?.provider).toBe('cohere');
    expect(getMediaModelById('qwen/qwen3-embedding-8b:free')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['vaaya', 'qwen/qwen3-embedding-8b:free'],
    ]);
    expect(getMediaModelById('cohere/rerank-v5.0-pro')?.routes[0]?.provider).toBe('cohere');
    expect(getMediaModelById('cohere/rerank-v5.0-fast')?.routes[0]?.provider).toBe('cohere');
    expect(getMediaModelById('baai/bge-reranker-base-v2')?.routes[0]?.upstreamModelId).toBe(
      '@cf/baai/bge-reranker-base-v2',
    );
    expect(getMediaModelById('moondream/moondream3.1-9b-a2b')?.routes.map((r) => [r.provider, r.upstreamModelId])).toEqual([
      ['cloudflare-workers-ai', '@cf/moondream/moondream3.1-9B-A2B'],
      ['moondream', 'moondream/moondream3-preview'],
    ]);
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
        if (route.provider === 'fish-audio') {
          expect(route.privacyPolicy).toBe('upstream-trains');
          expect(route.complianceGate).toBe('fish-non-commercial');
        }
        if (route.provider === 'opentyphoon') {
          expect(route.privacyPolicy).toBe('upstream-trains');
          expect(route.complianceGate).toBe('research-data-non-zdr');
        }
        if (route.provider === 'gonka') {
          expect(route.privacyPolicy).toBe('upstream-logs-no-train');
          expect(route.complianceGate).toBe('decentralized-miner-non-zdr');
        }
        if (
          route.provider === 'cloudflare-workers-ai' ||
          route.provider === 'munito' ||
          route.provider === 'moondream'
        ) {
          expect(route.privacyPolicy).toBe('zdr');
        }
        if (route.provider === 'vaaya' || route.provider === 'clod') {
          expect(route.privacyPolicy).toBe('upstream-logs-no-train');
        }
      }
    }

    expect(MEDIA_SEMANTIC_ALIASES).toHaveLength(8);
    for (const alias of MEDIA_SEMANTIC_ALIASES) {
      expect(getMediaModelById(alias.targetModelId)).toBeDefined();
      for (const fb of alias.fallbackModelIds) {
        expect(getMediaModelById(fb)).toBeDefined();
        expect(isValidReceiptModelMatch({ modelRequested: alias.id, modelServed: fb }).ok).toBe(true);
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
      redact: false,
      compact: false,
      online: false,
      cache: false,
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

  it('builds deterministic 4-model cross-provider Never-Stop chains, headers, and receipt model matching across all 46 recurring $0 LLMs', () => {
    expect(WIRESEAL_HEADERS.NEVER_STOP).toBe('X-Wireseal-Never-Stop');
    expect(WIRESEAL_HEADERS.NEVER_STOP_ACTIVE).toBe('X-Wireseal-Never-Stop-Active');
    expect(HEADER_WIRESEAL_NEVER_STOP).toBe('X-Wireseal-Never-Stop');
    expect(HEADER_WIRESEAL_NEVER_STOP_ACTIVE).toBe('X-Wireseal-Never-Stop-Active');

    const heliumChain = getNeverStopChainForModel('google/gemini-helium');
    expect(heliumChain).toHaveLength(4);
    expect(heliumChain[0]).toBe('google/gemini-helium');
    expect(formatNeverStopChain('google/gemini-helium')).toBe(heliumChain.join(','));

    // ZDR-only Never-Stop chain includes ONLY verified ZDR-capable models
    const zdrChain = getNeverStopChainForModel('z-ai/glm-5.3:free', { zdrOnly: true });
    expect(zdrChain).toEqual([
      'deepseek/deepseek-v4.1-flash-1214',
      'openai/gpt-oss-120b',
      'deepseek/deepseek-v4.1-flash-1017',
      'z-ai/glm-4.7-flash',
    ]);
    expect(zdrChain).not.toContain('z-ai/glm-5.3:free');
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
      'openai/gpt-oss-120b',
      'qwen/qwen3.8-27b',
      'z-ai/glm-4.7-flash',
      'google/gemma-4-26b-a4b-it:free',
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

  it('supports all 8 V5.0 composable slug modifiers, parseModelChain, granular routing types, JSON_SCHEMA_NATIVE_PROVIDERS, receipt matching, and V5.0 headers', () => {
    expect(SLUG_MODIFIER_SUFFIX_REGEX.test('x:redact')).toBe(true);
    expect(SLUG_MODIFIER_SUFFIX_REGEX.test('x:compact')).toBe(true);
    expect(SLUG_MODIFIER_SUFFIX_REGEX.test('x:online')).toBe(true);
    expect(SLUG_MODIFIER_SUFFIX_REGEX.test('x:cache')).toBe(true);
    expect(SLUG_MODIFIER_SUFFIX_REGEX.test('x:free')).toBe(false);

    expect(parseModelSlugModifiers('openai/gpt-6.2-sol:redact:never-stop')).toEqual({
      raw: 'openai/gpt-6.2-sol:redact:never-stop',
      baseModelId: 'openai/gpt-6.2-sol',
      comboSlug: null,
      modifiers: {
        zdr: false,
        fast: false,
        fallback: false,
        neverStop: true,
        redact: true,
        compact: false,
        online: false,
        cache: false,
      },
      hasModifiers: true,
    });

    expect(parseRoutingModifiers('z-ai/glm-5.3:free:zdr:compact:cache')).toEqual({
      raw: 'z-ai/glm-5.3:free:zdr:compact:cache',
      baseModelId: 'z-ai/glm-5.3:free',
      comboSlug: null,
      modifiers: {
        zdr: true,
        fast: false,
        fallback: false,
        neverStop: false,
        redact: false,
        compact: true,
        online: false,
        cache: true,
      },
      hasModifiers: true,
    });

    expect(parseModelSlugModifiers('google/gemini-helium:online')).toEqual({
      raw: 'google/gemini-helium:online',
      baseModelId: 'google/gemini-helium',
      comboSlug: null,
      modifiers: {
        zdr: false,
        fast: false,
        fallback: false,
        neverStop: false,
        redact: false,
        compact: false,
        online: true,
        cache: false,
      },
      hasModifiers: true,
    });

    // All 8 composable modifiers in reverse/mixed-case order while strictly preserving :free
    const allEight: ParsedModelSlugModifiers = parseModelSlugModifiers(
      'z-ai/glm-5.3:free:CACHE:Online:COMPACT:Redact:NEVER-STOP:FALLBACK:Fast:ZDR',
    ).modifiers;
    expect(allEight).toEqual({
      zdr: true,
      fast: true,
      fallback: true,
      neverStop: true,
      redact: true,
      compact: true,
      online: true,
      cache: true,
    });
    expect(
      parseModelSlugModifiers(
        'z-ai/glm-5.3:free:CACHE:Online:COMPACT:Redact:NEVER-STOP:FALLBACK:Fast:ZDR',
      ).baseModelId,
    ).toBe('z-ai/glm-5.3:free');

    // Combo slug with V5.0 modifiers
    expect(parseModelSlugModifiers('wireseal/combo/swe-daily:redact:compact:cache:zdr')).toEqual({
      raw: 'wireseal/combo/swe-daily:redact:compact:cache:zdr',
      baseModelId: 'wireseal/combo/swe-daily',
      comboSlug: 'swe-daily',
      modifiers: {
        zdr: true,
        fast: false,
        fallback: false,
        neverStop: false,
        redact: true,
        compact: true,
        online: false,
        cache: true,
      },
      hasModifiers: true,
    });

    // parseModelChain alias + inline chains carrying V5.0 modifiers across multiple steps
    const v5Chain = parseModelChain(
      'deepseek/deepseek-v4.1-flash-1214:redact, z-ai/glm-5.3:free:compact:cache, google/gemini-helium:online:zdr',
    );
    expect(v5Chain?.invalidStep).toBeUndefined();
    expect(v5Chain?.modelIds).toEqual([
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'google/gemini-helium',
    ]);
    expect(v5Chain?.modifiers).toEqual({
      zdr: true,
      fast: false,
      fallback: false,
      neverStop: false,
      redact: true,
      compact: true,
      online: true,
      cache: true,
    });

    // Invalid chain branches return full 8-flag modifier objects
    const tooShortChain = parseModelChain('google/gemini-helium,');
    expect(tooShortChain?.invalidStep).toBe('google/gemini-helium,');
    expect(tooShortChain?.modifiers).toEqual({
      zdr: false,
      fast: false,
      fallback: false,
      neverStop: false,
      redact: false,
      compact: false,
      online: false,
      cache: false,
    });

    // ProviderRoutingSort, ProviderRoutingPreferences & JSON_SCHEMA_NATIVE_PROVIDERS
    const routingSort: ProviderRoutingSort = 'latency';
    const routingPrefs: ProviderRoutingPreferences = {
      order: ['openrouter', 'groq'],
      ignore: ['aihorde'],
      only: ['openrouter', 'groq', 'cloudflare-workers-ai'],
      sort: routingSort,
      allow_fallbacks: true,
    };
    expect(routingPrefs.sort).toBe('latency');
    expect(routingPrefs.order).toEqual(['openrouter', 'groq']);

    const expectedJsonSchemaProviders = [
      'openrouter',
      'google-ai-studio',
      'groq',
      'cloudflare-workers-ai',
      'coarena',
      'kado',
      'requesty',
      'kilo-gateway',
      'bazaarlink',
      'orcarouter',
      'tokenrouter',
      'munito',
    ] as const;
    expect(JSON_SCHEMA_NATIVE_PROVIDERS.size).toBe(12);
    for (const provider of expectedJsonSchemaProviders) {
      expect(JSON_SCHEMA_NATIVE_PROVIDERS.has(provider)).toBe(true);
      expect(UPSTREAM_PROVIDER_IDS).toContain(provider);
    }
    expect(JSON_SCHEMA_NATIVE_PROVIDERS.has('aihorde')).toBe(false);
    expect(JSON_SCHEMA_NATIVE_PROVIDERS.has('modelscope')).toBe(false);

    // Receipt model match verification seamlessly strips V5.0 modifiers without weakening silent-swap detection
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'z-ai/glm-5.3:free:zdr:compact:cache',
        modelServed: 'z-ai/glm-5.3:free',
        failoverCount: 0,
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'google/gemini-helium:online:redact:compact:cache',
        modelServed: 'google/gemini-helium',
        failoverCount: 0,
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'openai/gpt-6.2-sol:redact:never-stop',
        modelServed: 'z-ai/glm-5.3:free',
        failoverCount: 0,
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'google/gemini-helium:online:redact:compact:cache',
        modelServed: 'z-ai/glm-5.3:free',
        failoverCount: 0,
      }).ok,
    ).toBe(false);
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'google/gemini-helium:redact,z-ai/glm-5.3:free:compact:cache',
        modelServed: 'z-ai/glm-5.3:free',
        failoverCount: 1,
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'google/gemini-helium:redact,z-ai/glm-5.3:free:compact:cache',
        modelServed: 'liquid/lfm-3-1.7b:free',
        failoverCount: 1,
      }).ok,
    ).toBe(false);
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/auto:online:cache',
        modelServed: 'google/gemini-helium',
      }),
    ).toEqual({ ok: true });
    expect(
      isValidReceiptModelMatch({
        modelRequested: 'wireseal/combo/swe-daily:zdr:redact:compact',
        modelServed: 'z-ai/glm-5.3:free',
      }),
    ).toEqual({ ok: true });

    // All 17 V5.0 HTTP header constants exposed via WIRESEAL_HEADERS & HEADER_WIRESEAL_*
    expect(WIRESEAL_HEADERS.CACHE).toBe('X-Wireseal-Cache');
    expect(WIRESEAL_HEADERS.CACHE_READ_TOKENS).toBe('X-Wireseal-Cache-Read-Tokens');
    expect(WIRESEAL_HEADERS.SESSION_ID).toBe('X-Wireseal-Session-Id');
    expect(WIRESEAL_HEADERS.REDACT).toBe('X-Wireseal-Redact');
    expect(WIRESEAL_HEADERS.REDACT_MODE).toBe('X-Wireseal-Redact-Mode');
    expect(WIRESEAL_HEADERS.REDACTED_COUNT).toBe('X-Wireseal-Redacted-Count');
    expect(WIRESEAL_HEADERS.COMPACT).toBe('X-Wireseal-Compact');
    expect(WIRESEAL_HEADERS.COMPACTED_CHARS).toBe('X-Wireseal-Compacted-Chars');
    expect(WIRESEAL_HEADERS.COMPACTED_RATIO).toBe('X-Wireseal-Compacted-Ratio');
    expect(WIRESEAL_HEADERS.ONLINE).toBe('X-Wireseal-Online');
    expect(WIRESEAL_HEADERS.WEB_SEARCH).toBe('X-Wireseal-Web-Search');
    expect(WIRESEAL_HEADERS.WEB_SOURCES).toBe('X-Wireseal-Web-Sources');
    expect(WIRESEAL_HEADERS.STRUCTURED_OUTPUT).toBe('X-Wireseal-Structured-Output');
    expect(WIRESEAL_HEADERS.PROVIDER_ORDER).toBe('X-Wireseal-Provider-Order');
    expect(WIRESEAL_HEADERS.PROVIDER_IGNORE).toBe('X-Wireseal-Provider-Ignore');
    expect(WIRESEAL_HEADERS.PROVIDER_ONLY).toBe('X-Wireseal-Provider-Only');
    expect(WIRESEAL_HEADERS.SORT).toBe('X-Wireseal-Sort');

    expect(HEADER_WIRESEAL_CACHE).toBe('X-Wireseal-Cache');
    expect(HEADER_WIRESEAL_CACHE_READ_TOKENS).toBe('X-Wireseal-Cache-Read-Tokens');
    expect(HEADER_WIRESEAL_SESSION_ID).toBe('X-Wireseal-Session-Id');
    expect(HEADER_WIRESEAL_REDACT).toBe('X-Wireseal-Redact');
    expect(HEADER_WIRESEAL_REDACT_MODE).toBe('X-Wireseal-Redact-Mode');
    expect(HEADER_WIRESEAL_REDACTED_COUNT).toBe('X-Wireseal-Redacted-Count');
    expect(HEADER_WIRESEAL_COMPACT).toBe('X-Wireseal-Compact');
    expect(HEADER_WIRESEAL_COMPACTED_CHARS).toBe('X-Wireseal-Compacted-Chars');
    expect(HEADER_WIRESEAL_COMPACTED_RATIO).toBe('X-Wireseal-Compacted-Ratio');
    expect(HEADER_WIRESEAL_ONLINE).toBe('X-Wireseal-Online');
    expect(HEADER_WIRESEAL_WEB_SEARCH).toBe('X-Wireseal-Web-Search');
    expect(HEADER_WIRESEAL_WEB_SOURCES).toBe('X-Wireseal-Web-Sources');
    expect(HEADER_WIRESEAL_STRUCTURED_OUTPUT).toBe('X-Wireseal-Structured-Output');
    expect(HEADER_WIRESEAL_PROVIDER_ORDER).toBe('X-Wireseal-Provider-Order');
    expect(HEADER_WIRESEAL_PROVIDER_IGNORE).toBe('X-Wireseal-Provider-Ignore');
    expect(HEADER_WIRESEAL_PROVIDER_ONLY).toBe('X-Wireseal-Provider-Only');
    expect(HEADER_WIRESEAL_SORT).toBe('X-Wireseal-Sort');
  });

  it('distinguishes authoritative empty inventories from fallbacks, stale snapshots and malformed entries', () => {
    const now = Date.parse('2026-03-08T10:00:00Z');
    expect(catalogAgeWithin(now + 60_000, now)).toBe(true);
    expect(catalogAgeWithin(now + 60_001, now)).toBe(false);
    expect(catalogAgeWithin(now - 86_399_999, now)).toBe(true);
    expect(catalogAgeWithin(now - 86_400_000, now)).toBe(false);
    expect(parseCatalogProviderState(['id', 'id'], now)).toEqual({ ids: new Set(['id']), liveChecked: true });
    expect(parseCatalogProviderState([], now)?.liveChecked).toBe(false);
    expect(parseCatalogProviderState({ ids: [], source: 'live-api' }, now)?.liveChecked).toBe(true);
    expect(parseCatalogProviderState({ ids: ['id'], source: 'fallback-catalog' }, now)?.liveChecked).toBe(false);
    expect(parseCatalogProviderState({ source: 'provider-offline', ids: ['old'] }, now)?.ids.size).toBe(0);
    expect(parseCatalogProviderState({ liveIds: [], syncedAt: new Date(now).toISOString() }, now)?.liveChecked).toBe(true);
    for (const invalid of [
      null, ['id', 1], { ids: [' '] }, { ids: 'bad' }, { ids: [], source: 'unknown' },
      { source: 'provider-offline', syncedAt: 'bad' },
      { ids: ['id'], syncedAt: new Date(now - 86_400_000).toISOString() },
    ]) expect(parseCatalogProviderState(invalid, now)).toBeNull();
  });

  it('requires zero pricing for Requesty even with legacy or contradictory pricing fields', () => {
    const data = [
      { id: 'zero', pricing: { input: 0, output: 0 } },
      { id: 'legacy-zero', pricing: [], input_price: '0.00', output_price: 0 },
      { id: 'rates', pricing: [{ price: '0' }, { rate: '0' }] },
      { id: 'metered', pricing: { input: 0, output: 0, rate: 1 } },
      { id: 'flat', pricing: { prompt: 0, completion: 0 }, price_per_million_t: 0.1 },
      { id: 'tier', pricing: { price: 0 }, billing_mode: ' PAID ' },
      { id: 'incomplete', pricing: { prompt: 0 } },
      { id: 'empty', pricing: [] },
      { id: 'unknown' },
    ];
    expect(extractLiveRequestyFreeIds({ data })).toEqual(['zero', 'legacy-zero', 'rates']);
  });

  it('rejects alternate charge fields that disagree with a free label', () => {
    const data = [
      { id: 'media', per_image: '0.20' },
      { id: 'audio', per_track: { amount: 0.02 } },
      { id: 'seconds', per_second: 0.5 },
      { id: 'inconsistent', pricing: { price: 0, cost: 0.1 } },
      { id: 'free', pricing: { rate: '0' } },
    ];
    expect(extractLiveOpenAiCompatFreeIds(data)).toEqual(['free']);
    expect(extractLiveBlockRunFreeIds({ data: data.map(row => ({ ...row, billing_mode: 'free' })) }))
      .toEqual(['free']);
    expect(extractLiveRuncrateFreeIds([
      { id: 'included', pricing: { prompt: 2 } }, { id: 'premium', billing_mode: ' Paid ' },
    ])).toEqual(['included']);
  });

  it('rejects explicit paid tiers and alternate price fields even with stale free labels', () => {
    const paid = [
      { id: 'tier', tier: ' Premium ' },
      { id: 'tier-pro', tier: 'pro' },
      { id: 'tier-paid', tier: 'paid' },
      { id: 'input', input_price: '0.1' },
      { id: 'per-million', pricing: { prompt_per_million: '0.02' } },
      { id: 'completion', pricing: { completion_per_million: { amount: 0.1 } } },
      { id: 'tiered', pricing: [{ input_price: 0 }, { output_price: '1' }] },
      { id: 'nested', pricings: { completion: [{ value: 0.6 }] } },
      { id: 'conflict', is_free: false },
    ];
    const data = [...paid, { id: 'quota' }, { id: 'zero', tier: 'free', pricing: [{ output_price: '0' }] }];
    expect(extractLiveOpenAiCompatFreeIds(data)).toEqual(['quota', 'zero']);
    expect(extractLiveBlockRunFreeIds({ data: data.map(row => ({ ...row, billing_mode: 'free' })) }))
      .toEqual(['quota', 'zero']);
    expect(extractLiveKiloGatewayFreeIds({ data: data.map(row => ({ ...row, isFree: true })) }))
      .toEqual(['quota', 'zero']);
    expect(extractLiveRuncrateFreeIds([
      { id: 'metered', tier: 'paid' }, { id: 'removed', is_free: false },
      { id: 'included', pricing: { prompt: 1 } },
    ])).toEqual(['included']);
  });

  it('validates shared catalog-filters (BlockRun billing_mode, Kilo isFree, Runcrate live, OpenRouter $0) and WiresealErrorContext contract', () => {
    expect(BANNED_PROVIDER_IDS).toContain('chutes');
    expect(BANNED_PROVIDER_SET.has('llm7')).toBe(true);
    expect(BANNED_PROVIDER_SET.has('opencode-zen')).toBe(true);

    expect(
      extractLiveBlockRunFreeIds({
        data: [
          { id: 'nvidia/nemotron-3.5-lightning', billing_mode: 'free', pricing: { input: 0, output: 0 } },
          { id: 'minimax/music-2.5+', billing_mode: 'per_track', pricing: { per_track: 0.199 } },
          { id: 'flux/pro', billing_mode: 'per_image', pricing: { per_image: 0.05 } },
          { id: 'video/gen', billing_mode: 'per_second', pricing: { per_second: 0.08 } },
          { id: 'zai/glm-5.3', billing_mode: 'paid', pricing: { input: 1.4, output: 4.4 } },
          { id: 'offline', available: false, billing_mode: 'free' },
          { id: 'mystery/no-mode', pricing: { input: 0, output: 0 } },
        ],
      }),
    ).toEqual(['nvidia/nemotron-3.5-lightning']);

    expect(
      extractLiveKiloGatewayFreeIds({
        data: [
          { id: 'upstage/solar-mini-4-5-free', isFree: true },
          { id: 'reflection/beam-contributor', isFree: true, pricing: { prompt: '0', completion: '0' } },
          { id: 'google/lyria-4', isFree: false, pricing: { prompt: '0', completion: '0', request: '0.1' } },
          { id: 'recursive/flint-v1.1', isFree: false, pricing: { prompt: '0', completion: '0' } },
          { id: 'paid/prompt', isFree: true, pricing: { prompt: '0.01', completion: '0' } },
        ],
      }),
    ).toEqual(['upstage/solar-mini-4-5-free', 'reflection/beam-contributor']);

    expect(
      extractLiveRuncrateFreeIds({
        data: [
          {
            id: 'MiniMaxAI/MiniMax-M3',
            output_modalities: ['text'],
            pricing: { prompt: '0.000000294', completion: '0.000001155' },
          },
          {
            id: 'qwen3-coder-30b',
            output_modalities: [{ type: 'text', max_length: { value: 131072, unit: 'token' } }],
          },
          {
            id: 'minimax/hailuo-02',
            output_modalities: ['video'],
          },
        ],
      }),
    ).toEqual(['MiniMaxAI/MiniMax-M3', 'qwen3-coder-30b']);

    expect(
      extractLiveOpenRouterFreeIds({
        data: [
          { id: 'z-ai/glm-5.3:free', pricing: { prompt: '0', completion: '0', request: '0' } },
          { id: 'paid/fee:free', pricing: { prompt: '0', completion: '0', request: '0.01' } },
        ],
      }),
    ).toEqual(['z-ai/glm-5.3:free']);

    const errCtx: WiresealErrorContext = {
      code: 'user_rpd_exceeded',
      limitType: 'rpd',
      requiredProviders: ['runcrate', 'modelscope'],
      connectedProviders: ['openrouter'],
      exhaustedProviders: [
        {
          provider: 'openrouter',
          reason: 'Daily 50 RPD limit reached',
          retryAfterSeconds: 3600,
          cooldownUntilMs: 1_766_278_800_000,
        },
      ],
      supportsOAuth: false,
      suggestedModifiers: [':never-stop'],
    };
    expect(errCtx.code).toBe('user_rpd_exceeded');
    expect(errCtx.requiredProviders).toEqual(['runcrate', 'modelscope']);
  });
});
