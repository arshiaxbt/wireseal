import type { PrivacyPolicy, ProbeTrack } from './headers.js';

export type UpstreamProviderId =
  | 'cloudflare-workers-ai'
  | 'groq'
  | 'openrouter'
  | 'pollinations'
  | 'google-ai-studio'
  | 'nvidia-nim';

export type ComplianceGate = 'google-geo' | 'nim-non-commercial';

export type ModelCategory = 'reasoning' | 'coding' | 'general' | 'fast' | 'multimodal';

export type SemanticAliasId = 'wireseal/reasoning' | 'wireseal/coding' | 'wireseal/fast';

export interface UpstreamRoute {
  readonly provider: UpstreamProviderId;
  readonly upstreamModelId: string;
  /** True when this route requires zero credit card, zero phone, and zero KYC. */
  readonly zeroKyc: boolean;
  /** True when user OAuth PKCE or BYOK credential is required (never pooled). */
  readonly requiresUserCredential: boolean;
  readonly supportsLogprobs: boolean;
  readonly probeTrack: ProbeTrack;
  readonly privacyPolicy: PrivacyPolicy;
  readonly complianceGate?: ComplianceGate;
  /** Lower number = higher routing priority. */
  readonly priority: number;
}

export interface WiresealModel {
  readonly id: string;
  readonly name: string;
  readonly family: string;
  readonly category: ModelCategory;
  readonly contextLength: number;
  readonly license: string;
  readonly isElite: boolean;
  readonly supportsLogprobs: boolean;
  readonly supportsTools: boolean;
  readonly supportsVision: boolean;
  readonly privacyPolicy: PrivacyPolicy;
  readonly complianceGate?: ComplianceGate;
  readonly probeTrack: ProbeTrack;
  readonly routes: readonly UpstreamRoute[];
  readonly description: string;
}

export interface SemanticAlias {
  readonly id: SemanticAliasId;
  readonly targetModelId: string;
  /** Only considered when caller explicitly passes X-Wireseal-Allow-Fallback: true. */
  readonly fallbackModelIds: readonly string[];
  readonly description: string;
}

/**
 * Verified card-free Cloudflare Workers AI slugs (Zero-Card / Zero-KYC accounts).
 * Paid-gated slugs (e.g. deepseek-v4*, glm-5.3*) are strictly excluded.
 */
export const CARD_FREE_CF_WORKERS_AI_SLUGS = new Set<string>([
  '@cf/openai/gpt-oss-120b',
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/qwen/qwen3.8-27b',
  '@cf/qwen/qwen3-30b-a3b-fp8',
  '@cf/openai/gpt-oss-20b',
  '@cf/nvidia/nemotron-3-120b-a12b',
  '@cf/meta/llama-4-scout-17b-16e-instruct',
]);

export function isCardFreeCloudflareSlug(slug: string): boolean {
  return CARD_FREE_CF_WORKERS_AI_SLUGS.has(slug);
}

/**
 * Canonical Elite 8 Superstars Zero-KYC roster (Dec 2026).
 * Strictly capped at 8 curated models under Wireseal's One-In / One-Out policy.
 */
export const ELITE_MODELS: readonly WiresealModel[] = [
  {
    id: 'openai/gpt-oss-120b',
    name: 'OpenAI gpt-oss-120b',
    family: 'gpt-oss',
    category: 'coding',
    contextLength: 131_072,
    license: 'Apache-2.0',
    isElite: true,
    supportsLogprobs: true,
    supportsTools: true,
    supportsVision: false,
    privacyPolicy: 'zdr',
    probeTrack: 'track-a-logprob',
    description: 'Flagship open-weight coding and reasoning model with high-speed Zero-KYC routing.',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/openai/gpt-oss-120b',
        zeroKyc: true,
        requiresUserCredential: false,
        supportsLogprobs: true,
        probeTrack: 'track-a-logprob',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'groq',
        upstreamModelId: 'openai/gpt-oss-120b',
        zeroKyc: true,
        requiresUserCredential: false,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 2,
      },
      {
        provider: 'openrouter',
        upstreamModelId: 'openai/gpt-oss-120b:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: true,
        probeTrack: 'track-a-logprob',
        privacyPolicy: 'zdr',
        priority: 3,
      },
    ],
  },
  {
    id: 'gemma-4-26b-a4b-it',
    name: 'Google Gemma 4 26B A4B',
    family: 'gemma-4',
    category: 'general',
    contextLength: 262_144,
    license: 'Apache-2.0',
    isElite: true,
    supportsLogprobs: true,
    supportsTools: true,
    supportsVision: true,
    privacyPolicy: 'zdr',
    probeTrack: 'track-a-logprob',
    description: 'Efficient 26B active-4B multimodal model with 256K context and vision support.',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/google/gemma-4-26b-a4b-it',
        zeroKyc: true,
        requiresUserCredential: false,
        supportsLogprobs: true,
        probeTrack: 'track-a-logprob',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'openrouter',
        upstreamModelId: 'google/gemma-4-26b-a4b-it:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 2,
      },
    ],
  },
  {
    id: 'qwen/qwen3.8-27b',
    name: 'Alibaba Qwen3.8-27B',
    family: 'qwen3.8',
    category: 'general',
    contextLength: 262_144,
    license: 'Apache-2.0',
    isElite: true,
    supportsLogprobs: true,
    supportsTools: true,
    supportsVision: false,
    privacyPolicy: 'zdr',
    probeTrack: 'track-a-logprob',
    description: 'Balanced multilingual general and structured tool-calling model.',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/qwen/qwen3.8-27b',
        zeroKyc: true,
        requiresUserCredential: false,
        supportsLogprobs: true,
        probeTrack: 'track-a-logprob',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'groq',
        upstreamModelId: 'qwen/qwen3.8-27b',
        zeroKyc: true,
        requiresUserCredential: false,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 2,
      },
      {
        provider: 'openrouter',
        upstreamModelId: 'qwen/qwen3.8-27b:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: true,
        probeTrack: 'track-a-logprob',
        privacyPolicy: 'zdr',
        priority: 3,
      },
    ],
  },
  {
    id: 'openai/gpt-oss-20b',
    name: 'OpenAI gpt-oss-20b',
    family: 'gpt-oss',
    category: 'fast',
    contextLength: 131_072,
    license: 'Apache-2.0',
    isElite: true,
    supportsLogprobs: true,
    supportsTools: true,
    supportsVision: false,
    privacyPolicy: 'zdr',
    probeTrack: 'track-a-logprob',
    description: 'Ultra-low-latency 20B open-weight model for fast agentic loops and completions.',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/openai/gpt-oss-20b',
        zeroKyc: true,
        requiresUserCredential: false,
        supportsLogprobs: true,
        probeTrack: 'track-a-logprob',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'groq',
        upstreamModelId: 'openai/gpt-oss-20b',
        zeroKyc: true,
        requiresUserCredential: false,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 2,
      },
      {
        provider: 'pollinations',
        upstreamModelId: 'openai/gpt-oss-20b',
        zeroKyc: true,
        requiresUserCredential: false,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 3,
      },
    ],
  },
  {
    id: 'nvidia/nemotron-3-120b-a12b',
    name: 'NVIDIA Nemotron 3 120B A12B',
    family: 'nemotron-3',
    category: 'reasoning',
    contextLength: 1_048_576,
    license: 'OpenMDW-1.1',
    isElite: true,
    supportsLogprobs: true,
    supportsTools: true,
    supportsVision: false,
    privacyPolicy: 'zdr',
    probeTrack: 'track-a-logprob',
    description: '1M-context MoE reasoning model served on card-free Cloudflare Workers AI.',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/nvidia/nemotron-3-120b-a12b',
        zeroKyc: true,
        requiresUserCredential: false,
        supportsLogprobs: true,
        probeTrack: 'track-a-logprob',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'openrouter',
        upstreamModelId: 'nvidia/nemotron-3-120b-a12b:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: true,
        probeTrack: 'track-a-logprob',
        privacyPolicy: 'zdr',
        priority: 2,
      },
    ],
  },
  {
    id: 'deepseek-v4.1-flash',
    name: 'DeepSeek-V4.1-Flash',
    family: 'deepseek-v4',
    category: 'reasoning',
    contextLength: 1_048_576,
    license: 'MIT',
    isElite: true,
    supportsLogprobs: true,
    supportsTools: true,
    supportsVision: false,
    privacyPolicy: 'zdr',
    probeTrack: 'track-a-logprob',
    description:
      'Flagship MIT-licensed reasoning model routed via Zero-KYC OpenRouter PKCE (:free) and Pollinations (excluded from card-free CF Workers AI).',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'deepseek/deepseek-v4.1-flash:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: true,
        probeTrack: 'track-a-logprob',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'pollinations',
        upstreamModelId: 'deepseek-v4.1-flash',
        zeroKyc: true,
        requiresUserCredential: false,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 2,
      },
    ],
  },
  {
    id: 'z-ai/glm-5.3',
    name: 'Z.ai GLM-5.3',
    family: 'glm-5',
    category: 'coding',
    contextLength: 1_048_576,
    license: 'MIT',
    isElite: true,
    supportsLogprobs: true,
    supportsTools: true,
    supportsVision: false,
    privacyPolicy: 'zdr',
    probeTrack: 'track-a-logprob',
    description:
      'Agentic coding and multi-turn tool-use model routed via Zero-KYC OpenRouter PKCE (:free) and Pollinations (excluded from card-free CF Workers AI).',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'z-ai/glm-5.3:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: true,
        probeTrack: 'track-a-logprob',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'pollinations',
        upstreamModelId: 'z-ai/glm-5.3',
        zeroKyc: true,
        requiresUserCredential: false,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 2,
      },
    ],
  },
  {
    id: 'meta/llama-4-scout-17b-16e-instruct',
    name: 'Meta Llama 4 Scout 17B 16E',
    family: 'llama-4',
    category: 'multimodal',
    contextLength: 1_048_576,
    license: 'Llama-4',
    isElite: true,
    supportsLogprobs: true,
    supportsTools: true,
    supportsVision: true,
    privacyPolicy: 'zdr',
    probeTrack: 'track-a-logprob',
    description: '1M+ context multimodal vision & text MoE model available across card-free CF Workers AI and Groq.',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/meta/llama-4-scout-17b-16e-instruct',
        zeroKyc: true,
        requiresUserCredential: false,
        supportsLogprobs: true,
        probeTrack: 'track-a-logprob',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'groq',
        upstreamModelId: 'meta-llama/llama-4-scout-17b-16e-instruct',
        zeroKyc: true,
        requiresUserCredential: false,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 2,
      },
      {
        provider: 'openrouter',
        upstreamModelId: 'meta-llama/llama-4-scout:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 3,
      },
    ],
  },
] as const;

/**
 * Optional BYOK / OpenRouter PKCE supercharger models (outside the core Elite 8).
 * Surfaced with explicit privacyPolicy and complianceGate notices.
 */
export const OPTIONAL_BYOK_MODELS: readonly WiresealModel[] = [
  {
    id: 'gemini-4-hydrogen',
    name: 'Google Gemini 4 Hydrogen',
    family: 'gemini-4',
    category: 'multimodal',
    contextLength: 2_097_152,
    license: 'Proprietary',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'google-geo',
    probeTrack: 'track-b-behavioral',
    description:
      'Optional Google AI Studio BYOK multimodal model. Subject to Google regional availability and free-tier training policy.',
    routes: [
      {
        provider: 'google-ai-studio',
        upstreamModelId: 'gemini-4-hydrogen',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        complianceGate: 'google-geo',
        priority: 1,
      },
    ],
  },
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b',
    name: 'NVIDIA Nemotron 3 Ultra 550B A55B',
    family: 'nemotron-3',
    category: 'reasoning',
    contextLength: 1_048_576,
    license: 'OpenMDW-1.1',
    isElite: false,
    supportsLogprobs: true,
    supportsTools: true,
    supportsVision: false,
    privacyPolicy: 'zdr',
    complianceGate: 'nim-non-commercial',
    probeTrack: 'track-a-logprob',
    description:
      'Frontier 550B reasoning MoE unlocked via 1-click OpenRouter PKCE (:free) or optional NVIDIA NIM BYOK (non-commercial attestation).',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'nvidia/nemotron-3-ultra-550b-a55b:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: true,
        probeTrack: 'track-a-logprob',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'nvidia/nemotron-3-ultra-550b-a55b',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: true,
        probeTrack: 'track-a-logprob',
        privacyPolicy: 'zdr',
        complianceGate: 'nim-non-commercial',
        priority: 2,
      },
    ],
  },
  {
    id: 'gemma-4-31b-it',
    name: 'Google Gemma 4 31B IT',
    family: 'gemma-4',
    category: 'general',
    contextLength: 262_144,
    license: 'Apache-2.0',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      'Dense 31B Gemma 4 instruction & vision model available via OpenRouter PKCE (:free) or optional Google AI Studio BYOK.',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'google/gemma-4-31b-it:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'google-ai-studio',
        upstreamModelId: 'gemma-4-31b-it',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        complianceGate: 'google-geo',
        priority: 2,
      },
    ],
  },
] as const;

export const ALL_MODELS: readonly WiresealModel[] = [
  ...ELITE_MODELS,
  ...OPTIONAL_BYOK_MODELS,
];

export const SEMANTIC_ALIASES: readonly SemanticAlias[] = [
  {
    id: 'wireseal/reasoning',
    targetModelId: 'deepseek-v4.1-flash',
    fallbackModelIds: ['nvidia/nemotron-3-120b-a12b', 'openai/gpt-oss-120b'],
    description: 'Curated flagship reasoning alias resolving to DeepSeek-V4.1-Flash.',
  },
  {
    id: 'wireseal/coding',
    targetModelId: 'openai/gpt-oss-120b',
    fallbackModelIds: ['z-ai/glm-5.3', 'qwen/qwen3.8-27b'],
    description: 'Curated coding & tool-calling alias resolving to OpenAI gpt-oss-120b.',
  },
  {
    id: 'wireseal/fast',
    targetModelId: 'openai/gpt-oss-20b',
    fallbackModelIds: ['meta/llama-4-scout-17b-16e-instruct', 'gemma-4-26b-a4b-it'],
    description: 'Curated ultra-low-latency alias resolving to OpenAI gpt-oss-20b.',
  },
] as const;

const MODEL_BY_ID = new Map<string, WiresealModel>(ALL_MODELS.map((m) => [m.id, m]));
const ALIAS_BY_ID = new Map<string, SemanticAlias>(SEMANTIC_ALIASES.map((a) => [a.id, a]));

export interface ResolvedModelResult {
  readonly requestedId: string;
  readonly resolvedModelId: string;
  readonly model: WiresealModel;
  readonly alias?: SemanticAlias;
}

export function getModelById(modelId: string): WiresealModel | undefined {
  return MODEL_BY_ID.get(modelId.trim());
}

export function getAliasById(aliasId: string): SemanticAlias | undefined {
  return ALIAS_BY_ID.get(aliasId.trim());
}

export function resolveModelOrAlias(modelOrAlias: string): ResolvedModelResult | null {
  const normalized = modelOrAlias.trim();
  if (!normalized) return null;

  const alias = ALIAS_BY_ID.get(normalized);
  if (alias) {
    const target = MODEL_BY_ID.get(alias.targetModelId);
    if (!target) return null;
    return {
      requestedId: normalized,
      resolvedModelId: target.id,
      model: target,
      alias,
    };
  }

  const direct = MODEL_BY_ID.get(normalized);
  if (!direct) return null;

  return {
    requestedId: normalized,
    resolvedModelId: direct.id,
    model: direct,
  };
}

export interface ListPublicModelsOptions {
  readonly includeOptionalByok?: boolean;
  readonly zdrOnly?: boolean;
  readonly category?: ModelCategory;
}

export function listPublicModels(options: ListPublicModelsOptions = {}): WiresealModel[] {
  const source = options.includeOptionalByok ? ALL_MODELS : ELITE_MODELS;
  return source.filter((model) => {
    if (options.zdrOnly && model.privacyPolicy !== 'zdr') {
      return false;
    }
    if (options.category && model.category !== options.category) {
      return false;
    }
    return true;
  });
}
