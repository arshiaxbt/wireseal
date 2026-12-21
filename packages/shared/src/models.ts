import type { PrivacyPolicy, ProbeTrack } from './headers.js';

/**
 * Supported user-authenticated upstream providers.
 * Enforces 100% Zero-Operator-AI-Spend structurally:
 * - No operator Cloudflare Workers AI binding (`cloudflare-workers-ai` removed).
 * - No broken keyless Pollinations server proxy (`pollinations` removed).
 * - Every route requires a user-owned credential (1-Click OpenRouter OAuth PKCE or Free BYOK).
 */
export type UpstreamProviderId =
  | 'openrouter'
  | 'nvidia-nim'
  | 'opencode-zen'
  | 'google-ai-studio'
  | 'groq';

export type ComplianceGate = 'google-geo' | 'nim-non-commercial';

export type ModelCategory = 'reasoning' | 'coding' | 'vision' | 'fast';

export type ModelAccessMode = 'openrouter-free' | 'free-byok';

export type ModelInputModality = 'text' | 'image' | 'video' | 'audio';

export type SemanticAliasId =
  | 'wireseal/auto'
  | 'wireseal/flagship'
  | 'wireseal/reasoning'
  | 'wireseal/coding'
  | 'wireseal/vision'
  | 'wireseal/fast';

export interface ModelComparisonScores {
  readonly reasoning: number;
  readonly coding: number;
  readonly speed: number;
}

export interface UpstreamRoute {
  readonly provider: UpstreamProviderId;
  readonly upstreamModelId: string;
  /** True when this route requires zero credit card, zero phone, and zero KYC (1-Click OpenRouter PKCE :free). */
  readonly zeroKyc: boolean;
  /**
   * Structurally fixed to `true` across all server routes to enforce 100% Zero-Operator-AI-Spend.
   * Every inference call runs strictly on the caller's own OAuth PKCE or Free BYOK credential.
   */
  readonly requiresUserCredential: true;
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
  /** Concise 2-3 word use-case label for Beam Split B comparison UI. */
  readonly bestFor: string;
  readonly category: ModelCategory;
  /** Benchmark-grounded 0-100 comparative scores for UI comparison bars. */
  readonly scores: ModelComparisonScores;
  /** Representative output throughput in tokens/sec. */
  readonly typicalTokPerSec: number;
  /** Whether unlocked via 1-Click OpenRouter PKCE (:free) or optional Free BYOK key. */
  readonly accessMode: ModelAccessMode;
  readonly contextLength: number;
  readonly maxOutputTokens: number;
  readonly license: string;
  /** True for the 8 core 1-Click OpenRouter :free roster models; false for the 4 Free BYOK superchargers. */
  readonly isElite: boolean;
  readonly supportsLogprobs: boolean;
  readonly supportsTools: boolean;
  readonly supportsVision: boolean;
  readonly inputModalities: readonly ModelInputModality[];
  readonly privacyPolicy: PrivacyPolicy;
  readonly complianceGate?: ComplianceGate;
  readonly probeTrack: ProbeTrack;
  readonly routes: readonly UpstreamRoute[];
  readonly description: string;
}

/** Alias of WiresealModel for V2 UI consumers. */
export type CuratedModel = WiresealModel;

export interface SemanticAlias {
  readonly id: SemanticAliasId;
  readonly targetModelId: string;
  /** Only considered when caller explicitly passes X-Wireseal-Allow-Fallback: true. */
  readonly fallbackModelIds: readonly string[];
  readonly description: string;
}

/**
 * Core 8 live-verified 1-Click OpenRouter Free PKCE (`:free`, zero card, zero KYC) models (Dec 2026).
 * Every route strictly enforces `requiresUserCredential: true` (Zero-Operator-AI-Spend).
 */
export const ELITE_MODELS: readonly WiresealModel[] = [
  {
    id: 'prime-intellect/intellect-4:free',
    name: 'INTELLECT-4 (284B MoE)',
    family: 'intellect-4',
    bestFor: 'Deep Reasoning',
    category: 'reasoning',
    scores: { reasoning: 94, coding: 92, speed: 78 },
    typicalTokPerSec: 95,
    accessMode: 'openrouter-free',
    contextLength: 1_048_576,
    maxOutputTokens: 131_072,
    license: 'MIT',
    isElite: true,
    supportsLogprobs: true,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-a-logprob',
    description:
      'Dec 19 2026 284B MoE (13B active) post-trained on DeepSeek-V4-Flash-Base with 1M context, agentic reasoning, tools, and native logprobs.',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'prime-intellect/intellect-4:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: true,
        probeTrack: 'track-a-logprob',
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
  },
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    name: 'Nemotron 3 Ultra (550B)',
    family: 'nemotron-3',
    bestFor: 'Hardest Tasks',
    category: 'reasoning',
    scores: { reasoning: 96, coding: 89, speed: 62 },
    typicalTokPerSec: 68,
    accessMode: 'openrouter-free',
    contextLength: 1_000_000,
    maxOutputTokens: 65_536,
    license: 'OpenMDW-1.1',
    isElite: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      'Frontier 550B-A55B hybrid Transformer-Mamba reasoning powerhouse with 1M context via 1-Click OpenRouter Free PKCE or optional NVIDIA NIM BYOK.',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'nvidia/nemotron-3-ultra-550b-a55b:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'nvidia/nemotron-3-ultra-550b-a55b',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'nim-non-commercial',
        priority: 2,
      },
    ],
  },
  {
    id: 'z-ai/glm-5.3:free',
    name: 'GLM-5.3',
    family: 'glm-5',
    bestFor: 'Coding & Agents',
    category: 'coding',
    scores: { reasoning: 89, coding: 95, speed: 74 },
    typicalTokPerSec: 88,
    accessMode: 'openrouter-free',
    contextLength: 1_048_576,
    maxOutputTokens: 943_718,
    license: 'MIT',
    isElite: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      'Flagship MIT-licensed software engineering and multi-turn agentic coding model with 1M context and 943K max output.',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'z-ai/glm-5.3:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
  },
  {
    id: 'recursive/flint-v1.1:free',
    name: 'Flint 1.1 (40B MoE)',
    family: 'flint-1',
    bestFor: 'Fast Coding Agent',
    category: 'coding',
    scores: { reasoning: 84, coding: 91, speed: 92 },
    typicalTokPerSec: 185,
    accessMode: 'openrouter-free',
    contextLength: 262_144,
    maxOutputTokens: 235_000,
    license: 'Apache-2.0',
    isElite: true,
    supportsLogprobs: true,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-a-logprob',
    description:
      'Dec 2 2026 ultra-fast 39.8B MoE (2.5B active) repo coding agent with 256K context, tools, and full logprob verification.',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'recursive/flint-v1.1:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: true,
        probeTrack: 'track-a-logprob',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'opencode-zen',
        upstreamModelId: 'flint-v1.1-free',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 2,
      },
    ],
  },
  {
    id: 'nvidia/nemotron-3.5-super-vl:free',
    name: 'Nemotron 3.5 Super VL',
    family: 'nemotron-3.5',
    bestFor: 'Images & Video',
    category: 'vision',
    scores: { reasoning: 86, coding: 82, speed: 84 },
    typicalTokPerSec: 132,
    accessMode: 'openrouter-free',
    contextLength: 1_000_000,
    maxOutputTokens: 131_072,
    license: 'OpenMDW-1.1',
    isElite: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image', 'video'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      '120B-A12B hybrid Mamba-2/MoE Vision-Language model with 1M context for documents, GUI screenshots, and video understanding.',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'nvidia/nemotron-3.5-super-vl:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'nim-non-commercial',
        priority: 2,
      },
    ],
  },
  {
    id: 'google/gemma-4-31b-it:free',
    name: 'Gemma 4 31B',
    family: 'gemma-4',
    bestFor: 'General & Vision',
    category: 'vision',
    scores: { reasoning: 83, coding: 81, speed: 86 },
    typicalTokPerSec: 140,
    accessMode: 'openrouter-free',
    contextLength: 262_144,
    maxOutputTokens: 32_768,
    license: 'Apache-2.0',
    isElite: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image', 'video'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      'Apache-2.0 dense 31B multimodal all-rounder with native thinking, text, image, and video understanding over 256K context.',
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
  {
    id: 'nvidia/nemotron-3.5-lightning:free',
    name: 'Nemotron 3.5 Lightning',
    family: 'nemotron-3.5',
    bestFor: 'Fast Everyday',
    category: 'fast',
    scores: { reasoning: 80, coding: 80, speed: 97 },
    typicalTokPerSec: 260,
    accessMode: 'openrouter-free',
    contextLength: 1_000_000,
    maxOutputTokens: 65_536,
    license: 'OpenMDW-1.1',
    isElite: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      'Blazing-fast 30B-A3B MoE agentic reasoning model built for instant responses and high-throughput loops across 1M context.',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'nvidia/nemotron-3.5-lightning:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'nvidia/nemotron-3.5-lightning-30b-a3b',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'nim-non-commercial',
        priority: 2,
      },
    ],
  },
  {
    id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    name: 'Nemotron 3 Nano Omni',
    family: 'nemotron-3',
    bestFor: 'Audio & Video',
    category: 'vision',
    scores: { reasoning: 79, coding: 75, speed: 93 },
    typicalTokPerSec: 220,
    accessMode: 'openrouter-free',
    contextLength: 256_000,
    maxOutputTokens: 65_536,
    license: 'OpenMDW-1.1',
    isElite: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'audio', 'image', 'video'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      'Full omni-modal 30B-A3B perception and reasoning model accepting native text, audio, image, and video inputs.',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'nim-non-commercial',
        priority: 2,
      },
    ],
  },
] as const;

/**
 * 4 Zero-Card Free BYOK Superchargers (optional user-supplied keys, never pooled, never operator-owned).
 * Surfaced with explicit privacyPolicy and complianceGate notices.
 */
export const OPTIONAL_BYOK_MODELS: readonly WiresealModel[] = [
  {
    id: 'moonshotai/kimi-k3.1-pro',
    name: 'Kimi K3.1 Pro',
    family: 'kimi-k3',
    bestFor: '#1 Open Weights',
    category: 'reasoning',
    scores: { reasoning: 98, coding: 96, speed: 72 },
    typicalTokPerSec: 85,
    accessMode: 'free-byok',
    contextLength: 1_048_576,
    maxOutputTokens: 131_072,
    license: 'Modified-MIT',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'zdr',
    complianceGate: 'nim-non-commercial',
    probeTrack: 'track-b-behavioral',
    description:
      '#1 open-weights model globally (2.8T/104B active MoE, 1M context) via optional NVIDIA NIM Free BYOK (non-commercial evaluation terms).',
    routes: [
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'moonshotai/kimi-k3.1-pro',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'nim-non-commercial',
        priority: 1,
      },
    ],
  },
  {
    id: 'google/gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    family: 'gemini-4',
    bestFor: '2M Multimodal',
    category: 'vision',
    scores: { reasoning: 91, coding: 88, speed: 88 },
    typicalTokPerSec: 155,
    accessMode: 'free-byok',
    contextLength: 2_097_152,
    maxOutputTokens: 65_536,
    license: 'Proprietary',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image', 'video', 'audio'],
    privacyPolicy: 'upstream-trains',
    complianceGate: 'google-geo',
    probeTrack: 'track-b-behavioral',
    description:
      '2M-context multimodal powerhouse via optional Google AI Studio Free BYOK. Subject to Google regional eligibility and free-tier training policy.',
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
    id: 'opencode/deepseek-v4.1-flash-free',
    name: 'DeepSeek V4.1 Flash (1214)',
    family: 'deepseek-v4',
    bestFor: 'Agentic Coding',
    category: 'coding',
    scores: { reasoning: 92, coding: 94, speed: 85 },
    typicalTokPerSec: 135,
    accessMode: 'free-byok',
    contextLength: 200_000,
    maxOutputTokens: 65_536,
    license: 'MIT',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      'Dec 14 2026 MIT-licensed DeepSeek V4.1 Flash coding and agentic specialist via optional OpenCode Zen Free BYOK.',
    routes: [
      {
        provider: 'opencode-zen',
        upstreamModelId: 'deepseek-v4.1-flash-free',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
  },
  {
    id: 'qwen/qwen4-35b-a3b',
    name: 'Qwen4 35B-A3B',
    family: 'qwen4',
    bestFor: 'Fast Multilingual',
    category: 'fast',
    scores: { reasoning: 85, coding: 87, speed: 95 },
    typicalTokPerSec: 230,
    accessMode: 'free-byok',
    contextLength: 1_048_576,
    maxOutputTokens: 65_536,
    license: 'Apache-2.0',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'zdr',
    complianceGate: 'nim-non-commercial',
    probeTrack: 'track-b-behavioral',
    description:
      'Dec 3 2026 Qwen4 hybrid-attention sparse MoE (35B total / 3B active, 1M context) via optional NVIDIA NIM Free BYOK.',
    routes: [
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'qwen/qwen4-35b-a3b',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'nim-non-commercial',
        priority: 1,
      },
    ],
  },
] as const;

/** Complete Curated Top 12 Dec-2026 roster (8 1-Click OpenRouter Free + 4 Free BYOK Superchargers). */
export const ALL_MODELS: readonly WiresealModel[] = [
  ...ELITE_MODELS,
  ...OPTIONAL_BYOK_MODELS,
];

/** Semantic alias of ALL_MODELS for V2 consumers. */
export const CURATED_MODELS: readonly CuratedModel[] = ALL_MODELS;

/**
 * Curated semantic aliases targeting live-verified 1-Click OpenRouter Free PKCE models.
 * Fallbacks are ONLY used when caller explicitly sets `X-Wireseal-Allow-Fallback: true`.
 */
export const SEMANTIC_ALIASES: readonly SemanticAlias[] = [
  {
    id: 'wireseal/auto',
    targetModelId: 'prime-intellect/intellect-4:free',
    fallbackModelIds: [
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'z-ai/glm-5.3:free',
      'nvidia/nemotron-3.5-lightning:free',
    ],
    description:
      'Smart default alias resolving to INTELLECT-4 (284B MoE) with opt-in live :free fallbacks.',
  },
  {
    id: 'wireseal/flagship',
    targetModelId: 'prime-intellect/intellect-4:free',
    fallbackModelIds: ['nvidia/nemotron-3-ultra-550b-a55b:free', 'z-ai/glm-5.3:free'],
    description: 'Flagship agentic & reasoning alias resolving to INTELLECT-4 (284B MoE).',
  },
  {
    id: 'wireseal/reasoning',
    targetModelId: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    fallbackModelIds: ['prime-intellect/intellect-4:free', 'z-ai/glm-5.3:free'],
    description: 'Frontier deep-reasoning alias resolving to Nemotron 3 Ultra (550B).',
  },
  {
    id: 'wireseal/coding',
    targetModelId: 'z-ai/glm-5.3:free',
    fallbackModelIds: ['recursive/flint-v1.1:free', 'prime-intellect/intellect-4:free'],
    description: 'Software engineering & tool-calling alias resolving to GLM-5.3.',
  },
  {
    id: 'wireseal/vision',
    targetModelId: 'nvidia/nemotron-3.5-super-vl:free',
    fallbackModelIds: [
      'google/gemma-4-31b-it:free',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    ],
    description: 'Multimodal image & video alias resolving to Nemotron 3.5 Super VL.',
  },
  {
    id: 'wireseal/fast',
    targetModelId: 'nvidia/nemotron-3.5-lightning:free',
    fallbackModelIds: ['recursive/flint-v1.1:free', 'google/gemma-4-31b-it:free'],
    description: 'Ultra-low-latency 1M-context alias resolving to Nemotron 3.5 Lightning.',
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
  readonly accessMode?: ModelAccessMode;
}

export function listPublicModels(options: ListPublicModelsOptions = {}): WiresealModel[] {
  const source =
    options.accessMode === 'free-byok'
      ? OPTIONAL_BYOK_MODELS
      : options.accessMode === 'openrouter-free'
        ? ELITE_MODELS
        : options.includeOptionalByok
          ? ALL_MODELS
          : ELITE_MODELS;

  return source.filter((model) => {
    if (options.zdrOnly && model.privacyPolicy !== 'zdr') {
      return false;
    }
    if (options.category && model.category !== options.category) {
      return false;
    }
    if (options.accessMode && model.accessMode !== options.accessMode) {
      return false;
    }
    return true;
  });
}
