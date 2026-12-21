import type { PrivacyPolicy, ProbeTrack } from './headers.js';

/**
 * Approved single-credential, zero-credit-card upstream providers (live-verified Dec 21, 2026).
 * Enforces 100% Zero-Operator-AI-Spend structurally:
 * - No operator Cloudflare Workers AI binding (`cloudflare-workers-ai` removed).
 * - No broken keyless Pollinations server proxy (replaced by user OAuth `pollinations-byop`).
 * - No client-locked OpenCode Zen free routes (`opencode-zen` removed).
 * - Every route requires a user-owned credential (1-Click OAuth PKCE or Free BYOK).
 */
export const UPSTREAM_PROVIDER_IDS = [
  'openrouter',
  'pollinations-byop',
  'nvidia-nim',
  'google-ai-studio',
  'groq',
  'kilo-gateway',
  'cohere',
  'z-ai',
  'sambanova',
] as const;

export type UpstreamProviderId = (typeof UPSTREAM_PROVIDER_IDS)[number];

export type ComplianceGate =
  | 'google-geo'
  | 'nim-non-commercial'
  | 'cohere-non-commercial'
  | 'pollinations-quest-balance';

export type ModelCategory = 'reasoning' | 'coding' | 'vision' | 'fast';

export type ModelAccessMode = 'openrouter-free' | 'pollinations-byop' | 'free-byok';

export type ModelInputModality = 'text' | 'image' | 'video' | 'audio';

export type SemanticAliasId =
  | 'wireseal/auto'
  | 'wireseal/flagship'
  | 'wireseal/reasoning'
  | 'wireseal/coding'
  | 'wireseal/vision'
  | 'wireseal/fast';

export interface ProviderMetadata {
  readonly id: UpstreamProviderId;
  readonly name: string;
  readonly shortName: string;
  readonly accessMode: ModelAccessMode;
  readonly oauthSupported: boolean;
  readonly inferenceBaseUrl: string;
  readonly signupUrl: string;
  readonly oauthUrl?: string;
  readonly keyPrefixHint: string;
  readonly freeLimits: string;
  readonly privacyPolicy: PrivacyPolicy;
  readonly complianceGate?: ComplianceGate;
  readonly badgeLabel: string;
}

/**
 * Single source of truth for all 9 live-verified single-credential zero-card providers.
 * Consumed by both `apps/gateway` and `apps/web`.
 */
export const PROVIDER_METADATA: Readonly<Record<UpstreamProviderId, ProviderMetadata>> = {
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter Free',
    shortName: 'OpenRouter',
    accessMode: 'openrouter-free',
    oauthSupported: true,
    inferenceBaseUrl: 'https://openrouter.ai/api/v1',
    signupUrl: 'https://openrouter.ai/keys',
    oauthUrl: 'https://openrouter.ai/auth',
    keyPrefixHint: 'sk-or-v1-...',
    freeLimits: '20 RPM / 50 RPD ($0 spend) or 1,000 RPD (≥$10 lifetime top-up); resets 00:00 UTC',
    privacyPolicy: 'zdr',
    badgeLabel: '1-Click PKCE',
  },
  'pollinations-byop': {
    id: 'pollinations-byop',
    name: 'Pollinations BYOP',
    shortName: 'Pollinations',
    accessMode: 'pollinations-byop',
    oauthSupported: true,
    inferenceBaseUrl: 'https://gen.pollinations.ai/v1',
    signupUrl: 'https://enter.pollinations.ai/keys',
    oauthUrl: 'https://enter.pollinations.ai/authorize',
    keyPrefixHint: 'sk_...',
    freeLimits:
      '$0.25 free starter Quest Pollen + earnable Quests; max 5 concurrent requests before $2 top-up',
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    badgeLabel: '1-Click BYOP',
  },
  'nvidia-nim': {
    id: 'nvidia-nim',
    name: 'NVIDIA NIM',
    shortName: 'NVIDIA NIM',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://integrate.api.nvidia.com/v1',
    signupUrl: 'https://build.nvidia.com/settings/api-keys',
    keyPrefixHint: 'nvapi-...',
    freeLimits: '~40 RPM dynamic shared eval pool (phone SMS required, zero card)',
    privacyPolicy: 'upstream-trains',
    complianceGate: 'nim-non-commercial',
    badgeLabel: 'Free BYOK',
  },
  'google-ai-studio': {
    id: 'google-ai-studio',
    name: 'Google AI Studio',
    shortName: 'Google AI',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    signupUrl: 'https://aistudio.google.com/apikey',
    keyPrefixHint: 'AIza...',
    freeLimits:
      'Dynamic per-project (~5–30 RPM, ~250–1,500 RPD; resets midnight PT; zero card, zero phone)',
    privacyPolicy: 'upstream-trains',
    complianceGate: 'google-geo',
    badgeLabel: 'Free BYOK',
  },
  groq: {
    id: 'groq',
    name: 'Groq Free',
    shortName: 'Groq',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.groq.com/openai/v1',
    signupUrl: 'https://console.groq.com/keys',
    keyPrefixHint: 'gsk_...',
    freeLimits: '10 RPM / 100 RPD / 8,000 TPM / 200,000 TPD per active Free Plan model',
    privacyPolicy: 'zdr',
    badgeLabel: 'Free BYOK',
  },
  'kilo-gateway': {
    id: 'kilo-gateway',
    name: 'Kilo Gateway',
    shortName: 'Kilo',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://ai-gateway.kilo.ai/api/v1',
    signupUrl: 'https://app.kilo.ai/profile',
    keyPrefixHint: 'kilo_pat_...',
    freeLimits: 'Per-account free-model request allowance ($0.00 free tier; zero card)',
    privacyPolicy: 'upstream-trains',
    badgeLabel: 'Free BYOK',
  },
  cohere: {
    id: 'cohere',
    name: 'Cohere Trial',
    shortName: 'Cohere',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.cohere.com/compatibility/v1',
    signupUrl: 'https://dashboard.cohere.com/api-keys',
    keyPrefixHint: 'cohere-key',
    freeLimits: 'Trial Key: 20 RPM / 1,000 calls/month across all Chat models (zero card, zero phone)',
    privacyPolicy: 'upstream-trains',
    complianceGate: 'cohere-non-commercial',
    badgeLabel: 'Free BYOK',
  },
  'z-ai': {
    id: 'z-ai',
    name: 'Z.ai Free',
    shortName: 'Z.ai',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.z.ai/api/paas/v4',
    signupUrl: 'https://z.ai/manage-apikey/apikey-list',
    keyPrefixHint: 'z-ai-key',
    freeLimits: 'Perpetual $0 on glm-4.7-flash, glm-4.6v-flash, glm-4.5-flash (~1 RPS concurrency)',
    privacyPolicy: 'zdr',
    badgeLabel: 'Free BYOK',
  },
  sambanova: {
    id: 'sambanova',
    name: 'SambaNova Cloud',
    shortName: 'SambaNova',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.sambanova.ai/v1',
    signupUrl: 'https://cloud.sambanova.ai/apis',
    keyPrefixHint: 'sambanova-key',
    freeLimits: '20 RPM / 20 RPD / 200,000 TPD (zero card; ideal same-model failover route)',
    privacyPolicy: 'zdr',
    badgeLabel: 'Free BYOK',
  },
} as const;

export const PROVIDER_LIST: readonly ProviderMetadata[] = UPSTREAM_PROVIDER_IDS.map(
  (id) => PROVIDER_METADATA[id],
);

export function getProviderMetadata(id: UpstreamProviderId): ProviderMetadata;
export function getProviderMetadata(id: string): ProviderMetadata | undefined;
export function getProviderMetadata(id: string): ProviderMetadata | undefined {
  return PROVIDER_METADATA[id as UpstreamProviderId];
}

export interface ModelComparisonScores {
  readonly reasoning: number;
  readonly coding: number;
  readonly speed: number;
}

export interface UpstreamRoute {
  readonly provider: UpstreamProviderId;
  readonly upstreamModelId: string;
  /** True when this route requires zero credit card, zero phone, and zero KYC (1-Click OAuth PKCE). */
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
  /** Whether unlocked via 1-Click OpenRouter PKCE, 1-Click Pollinations BYOP, or Free BYOK key. */
  readonly accessMode: ModelAccessMode;
  readonly contextLength: number;
  readonly maxOutputTokens: number;
  readonly license: string;
  /** True for Tier-1 1-Click OpenRouter :free roster models. */
  readonly isElite: boolean;
  /** True for frontier/flagship standouts across all 4 tiers (powers crisp UI Flagship filter). */
  readonly isFlagship?: boolean;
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
 * Tier 1 — 9 live-verified 1-Click OpenRouter Free PKCE (`:free`, zero card, zero KYC) models.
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
    isFlagship: true,
    supportsLogprobs: true,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-a-logprob',
    description:
      '284B MoE (13B active) post-trained on DeepSeek-V4-Flash-Base with 1M context, agentic reasoning, tool calling, and native logprobs.',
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
      {
        provider: 'kilo-gateway',
        upstreamModelId: 'prime-intellect/intellect-4:free',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        priority: 2,
      },
    ],
  },
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    name: 'Nemotron 3 Ultra (550B)',
    family: 'nemotron-3',
    bestFor: 'Hardest Tasks',
    category: 'reasoning',
    scores: { reasoning: 96, coding: 89, speed: 68 },
    typicalTokPerSec: 90,
    accessMode: 'openrouter-free',
    contextLength: 1_000_000,
    maxOutputTokens: 65_536,
    license: 'OpenMDW-1.1',
    isElite: true,
    isFlagship: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      'Frontier 550B-A55B hybrid Transformer-Mamba reasoning powerhouse with 1M context and 4-provider same-model failover across OpenRouter, Pollinations BYOP, NVIDIA NIM, and Kilo Gateway.',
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
        provider: 'pollinations-byop',
        upstreamModelId: 'nvidia/nemotron-3-ultra',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 2,
      },
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'nvidia/nemotron-3-ultra-550b-a55b',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 3,
      },
      {
        provider: 'kilo-gateway',
        upstreamModelId: 'nvidia/nemotron-3-ultra-550b-a55b:free',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        priority: 4,
      },
    ],
  },
  {
    id: 'z-ai/glm-5.3:free',
    name: 'GLM-5.3 (753B MoE)',
    family: 'glm-5',
    bestFor: 'Coding Flagship',
    category: 'coding',
    scores: { reasoning: 90, coding: 95, speed: 74 },
    typicalTokPerSec: 88,
    accessMode: 'openrouter-free',
    contextLength: 1_048_576,
    maxOutputTokens: 943_718,
    license: 'MIT',
    isElite: true,
    isFlagship: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      'Flagship MIT-licensed 753B MoE software engineering and agentic coding model with 1M context, 943K max output, and 3-provider ZDR failover.',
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
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'z-ai/glm-5.3',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 2,
      },
      {
        provider: 'sambanova',
        upstreamModelId: 'GLM-5.3',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 3,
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
    maxOutputTokens: 235_929,
    license: 'Apache-2.0',
    isElite: true,
    supportsLogprobs: true,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-a-logprob',
    description:
      'Ultra-fast 40B MoE (2.5B active) repo coding agent with 256K context, tool calling, and native Track A logprob verification on OpenRouter.',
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
        provider: 'kilo-gateway',
        upstreamModelId: 'recursive/flint-v1.1:free',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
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
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 2,
      },
      {
        provider: 'kilo-gateway',
        upstreamModelId: 'nvidia/nemotron-3.5-super-vl:free',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        priority: 3,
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
        provider: 'sambanova',
        upstreamModelId: 'gemma-4-31B-it',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 2,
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
        priority: 3,
      },
    ],
  },
  {
    id: 'google/gemma-4-26b-a4b-it:free',
    name: 'Gemma 4 26B-A4B MoE',
    family: 'gemma-4',
    bestFor: 'Fast Multimodal',
    category: 'fast',
    scores: { reasoning: 79, coding: 78, speed: 94 },
    typicalTokPerSec: 215,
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
      'Apache-2.0 sparse MoE multimodal model (26B total / 4B active) built for high-speed text, image, and video workflows over 256K context.',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'google/gemma-4-26b-a4b-it:free',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'google-ai-studio',
        upstreamModelId: 'gemma-4-26b-a4b-it',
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
    typicalTokPerSec: 265,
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
      'Blazing-fast 30B-A3B MoE agentic reasoning model built for instant responses across 1M context with 4-provider redundancy.',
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
        provider: 'pollinations-byop',
        upstreamModelId: 'nvidia/nemotron-3.5-lightning',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 2,
      },
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'nvidia/nemotron-3.5-lightning-30b-a3b',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 3,
      },
      {
        provider: 'kilo-gateway',
        upstreamModelId: 'nvidia/nemotron-3.5-lightning:free',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        priority: 4,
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
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 2,
      },
      {
        provider: 'kilo-gateway',
        upstreamModelId: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        priority: 3,
      },
    ],
  },
] as const;

/**
 * Tier 2 — 14 Official Pollinations BYOP OAuth 2.1 PKCE Flagships
 * (`community === false && paid_only === false`, zero card, spends user's free Quest Pollen).
 */
export const POLLINATIONS_BYOP_MODELS: readonly WiresealModel[] = [
  {
    id: 'openai/gpt-6.2-astra',
    name: 'OpenAI GPT-6.2 Astra',
    family: 'gpt-6',
    bestFor: 'Apex Reasoning',
    category: 'reasoning',
    scores: { reasoning: 99, coding: 98, speed: 58 },
    typicalTokPerSec: 45,
    accessMode: 'pollinations-byop',
    contextLength: 1_048_576,
    maxOutputTokens: 131_072,
    license: 'Proprietary',
    isElite: false,
    isFlagship: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      'OpenAI frontier reasoning and multimodal flagship with 1M context unlocked via 1-Click Pollinations BYOP Quest Pollen.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'openai/gpt-6.2-astra',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
  },
  {
    id: 'openai/gpt-6.2-sol',
    name: 'OpenAI GPT-6.2 Sol',
    family: 'gpt-6',
    bestFor: 'Flagship Coding',
    category: 'coding',
    scores: { reasoning: 96, coding: 97, speed: 68 },
    typicalTokPerSec: 47,
    accessMode: 'pollinations-byop',
    contextLength: 1_048_576,
    maxOutputTokens: 131_072,
    license: 'Proprietary',
    isElite: false,
    isFlagship: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      'OpenAI flagship software engineering and multimodal workhorse with 1M context via 1-Click Pollinations BYOP.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'openai/gpt-6.2-sol',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
  },
  {
    id: 'openai/gpt-6.1-terra',
    name: 'OpenAI GPT-6.1 Terra',
    family: 'gpt-6',
    bestFor: 'Screen & Vision',
    category: 'vision',
    scores: { reasoning: 92, coding: 91, speed: 70 },
    typicalTokPerSec: 44,
    accessMode: 'pollinations-byop',
    contextLength: 1_048_576,
    maxOutputTokens: 131_072,
    license: 'Proprietary',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      'OpenAI GPT-6.1 multimodal specialist tuned for GUI screenshots, dense charts, and long-context visual analysis.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'openai/gpt-6.1-terra',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
  },
  {
    id: 'openai/gpt-6-luna',
    name: 'OpenAI GPT-6 Luna',
    family: 'gpt-6',
    bestFor: 'Fast GPT-6',
    category: 'fast',
    scores: { reasoning: 86, coding: 87, speed: 91 },
    typicalTokPerSec: 113,
    accessMode: 'pollinations-byop',
    contextLength: 1_048_576,
    maxOutputTokens: 131_072,
    license: 'Proprietary',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      'High-throughput GPT-6 tier delivering 1M context, tool calling, and vision at rapid interactive latencies.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'openai/gpt-6-luna',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
  },
  {
    id: 'openai/gpt-5.3-codex',
    name: 'OpenAI GPT-5.3 Codex',
    family: 'gpt-5',
    bestFor: 'Multi-File Debug',
    category: 'coding',
    scores: { reasoning: 91, coding: 96, speed: 72 },
    typicalTokPerSec: 65,
    accessMode: 'pollinations-byop',
    contextLength: 400_000,
    maxOutputTokens: 131_072,
    license: 'Proprietary',
    isElite: false,
    isFlagship: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      'Dedicated OpenAI Codex software engineering model specialized for multi-file diffs, test debugging, and CLI agent loops.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'openai/gpt-5.3-codex',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
  },
  {
    id: 'openai/gpt-5.4-nano',
    name: 'OpenAI GPT-5.4 Nano',
    family: 'gpt-5',
    bestFor: 'Micro-Cost Chat',
    category: 'fast',
    scores: { reasoning: 78, coding: 79, speed: 90 },
    typicalTokPerSec: 67,
    accessMode: 'pollinations-byop',
    contextLength: 400_000,
    maxOutputTokens: 65_536,
    license: 'Proprietary',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      'Ultra-efficient OpenAI Nano model stretching free Quest Pollen across thousands of everyday chat and extraction turns.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'openai/gpt-5.4-nano',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
  },
  {
    id: 'x-ai/grok-4.7',
    name: 'xAI Grok 4.7',
    family: 'grok-4',
    bestFor: 'Deep Research',
    category: 'reasoning',
    scores: { reasoning: 95, coding: 93, speed: 72 },
    typicalTokPerSec: 75,
    accessMode: 'pollinations-byop',
    contextLength: 500_000,
    maxOutputTokens: 131_072,
    license: 'Proprietary',
    isElite: false,
    isFlagship: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      'xAI flagship Grok 4.7 reasoning and research model with 500K context, tool calling, and vision via 1-Click Pollinations BYOP.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'x-ai/grok-4.7',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
  },
  {
    id: 'x-ai/grok-4.20',
    name: 'xAI Grok 4.20 Fast',
    family: 'grok-4',
    bestFor: 'Fast Reasoning',
    category: 'fast',
    scores: { reasoning: 88, coding: 86, speed: 89 },
    typicalTokPerSec: 135,
    accessMode: 'pollinations-byop',
    contextLength: 262_144,
    maxOutputTokens: 65_536,
    license: 'Proprietary',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      'Low-latency xAI Grok 4.20 reasoning and multimodal model built for snappy analytical and coding interactions.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'x-ai/grok-4.20',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
  },
  {
    id: 'mistralai/mistral-large-4',
    name: 'Mistral Large 4 (1T MoE)',
    family: 'mistral-large',
    bestFor: 'EU Flagship',
    category: 'reasoning',
    scores: { reasoning: 91, coding: 90, speed: 74 },
    typicalTokPerSec: 70,
    accessMode: 'pollinations-byop',
    contextLength: 524_288,
    maxOutputTokens: 131_072,
    license: 'Proprietary',
    isElite: false,
    isFlagship: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      'Mistral AI 1T MoE flagship with 512K context, multilingual mastery, vision, and tool calling via 1-Click Pollinations BYOP.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'mistralai/mistral-large-4',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
  },
  {
    id: 'meta/muse-spark-open',
    name: 'Meta Muse Spark Open',
    family: 'muse-spark',
    bestFor: 'Agentic Projects',
    category: 'coding',
    scores: { reasoning: 90, coding: 92, speed: 78 },
    typicalTokPerSec: 95,
    accessMode: 'pollinations-byop',
    contextLength: 1_000_000,
    maxOutputTokens: 131_072,
    license: 'Llama-4-Community',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      'Meta open-weights 1M-context multimodal coding and agentic reasoning model unlocked via 1-Click Pollinations BYOP.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'meta/muse-spark-open',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
  },
  {
    id: 'meta/llama-4-maverick',
    name: 'Meta Llama 4 Maverick',
    family: 'llama-4',
    bestFor: 'Open Multimodal',
    category: 'vision',
    scores: { reasoning: 82, coding: 81, speed: 80 },
    typicalTokPerSec: 95,
    accessMode: 'pollinations-byop',
    contextLength: 1_000_000,
    maxOutputTokens: 65_536,
    license: 'Llama-4-Community',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      'Meta Llama 4 Maverick 1M-context open-weights multimodal MoE for image understanding, chat, and structured tools.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'meta/llama-4-maverick',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
  },
  {
    id: 'deepseek/deepseek-v4.1-flash-1017',
    name: 'DeepSeek V4.1 Flash',
    family: 'deepseek-v4',
    bestFor: 'Fast SWE Agent',
    category: 'coding',
    scores: { reasoning: 91, coding: 94, speed: 94 },
    typicalTokPerSec: 249,
    accessMode: 'pollinations-byop',
    contextLength: 1_000_000,
    maxOutputTokens: 131_072,
    license: 'MIT',
    isElite: false,
    isFlagship: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      'MIT-licensed DeepSeek V4.1 Flash (1017) combining 1M context, vision, and 249 tok/s software engineering throughput.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'deepseek/deepseek-v4.1-flash-1017',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
  },
  {
    id: 'minimax/minimax-m3',
    name: 'MiniMax M3',
    family: 'minimax-m3',
    bestFor: 'Agentic Workflows',
    category: 'coding',
    scores: { reasoning: 88, coding: 91, speed: 78 },
    typicalTokPerSec: 85,
    accessMode: 'pollinations-byop',
    contextLength: 524_288,
    maxOutputTokens: 131_072,
    license: 'Modified-MIT',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      'MiniMax M3 512K-context agentic coding and multimodal workflow specialist via 1-Click Pollinations BYOP.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'minimax/minimax-m3',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
  },
  {
    id: 'tencent/hy4-flash',
    name: 'Tencent Hy4 Flash',
    family: 'hy4',
    bestFor: 'Backend & Code',
    category: 'fast',
    scores: { reasoning: 85, coding: 88, speed: 90 },
    typicalTokPerSec: 124,
    accessMode: 'pollinations-byop',
    contextLength: 524_288,
    maxOutputTokens: 65_536,
    license: 'Tencent-Open',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      'Fast 512K-context multimodal coding and backend assistant from Tencent unlocked via 1-Click Pollinations BYOP.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'tencent/hy4-flash',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
  },
] as const;

/**
 * Tier 3 (15 Open/Speed/4M BYOK) + Tier 4 (7 Direct Proprietary BYOK) = 22 Zero-Card Free BYOK models.
 * User-supplied credentials only, never pooled, never operator-owned, with explicit privacyPolicy & complianceGate.
 */
export const OPTIONAL_BYOK_MODELS: readonly WiresealModel[] = [
  // --- Tier 3: Open-Weights, 4M-Context & LPU Superchargers (15 Models) ---
  {
    id: 'moonshotai/kimi-k3.1-pro',
    name: 'Kimi K3.1 Pro (2.8T MoE)',
    family: 'kimi-k3',
    bestFor: '#1 Open Weights',
    category: 'reasoning',
    scores: { reasoning: 97, coding: 96, speed: 72 },
    typicalTokPerSec: 85,
    accessMode: 'free-byok',
    contextLength: 1_048_576,
    maxOutputTokens: 131_072,
    license: 'Modified-MIT',
    isElite: false,
    isFlagship: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      '#1 open-weights model globally (2.8T MoE, 1M context, vision + tools) via Pollinations BYOP (ZDR) or NVIDIA NIM Free BYOK.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'moonshotai/kimi-k3.1-pro',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'moonshotai/kimi-k3.1-pro',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 2,
      },
    ],
  },
  {
    id: 'stepfun-ai/step-5-preview',
    name: 'Step-5 Preview (600B MoE)',
    family: 'step-5',
    bestFor: 'Enterprise SWE',
    category: 'coding',
    scores: { reasoning: 92, coding: 93, speed: 74 },
    typicalTokPerSec: 82,
    accessMode: 'free-byok',
    contextLength: 1_000_000,
    maxOutputTokens: 131_072,
    license: 'Apache-2.0',
    isElite: false,
    isFlagship: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image', 'video'],
    privacyPolicy: 'upstream-trains',
    complianceGate: 'nim-non-commercial',
    probeTrack: 'track-b-behavioral',
    description:
      '600B MoE enterprise software engineering and video-capable multimodal model with 1M context via NVIDIA NIM Free BYOK.',
    routes: [
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'stepfun-ai/step-5-preview',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 1,
      },
    ],
  },
  {
    id: 'thinkingmachines/inkling-2-small',
    name: 'Inkling 2 Small (594B MoE)',
    family: 'inkling-2',
    bestFor: 'Frontier MoE',
    category: 'reasoning',
    scores: { reasoning: 93, coding: 91, speed: 78 },
    typicalTokPerSec: 98,
    accessMode: 'free-byok',
    contextLength: 1_000_000,
    maxOutputTokens: 131_072,
    license: 'Apache-2.0',
    isElite: false,
    isFlagship: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'upstream-trains',
    complianceGate: 'nim-non-commercial',
    probeTrack: 'track-b-behavioral',
    description:
      'Thinking Machines 594B MoE frontier reasoning and multimodal model with 1M context via NVIDIA NIM Free BYOK.',
    routes: [
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'thinkingmachines/inkling-2-small',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 1,
      },
    ],
  },
  {
    id: 'minimaxai/minimax-m3.1-flash',
    name: 'MiniMax M3.1 Flash (428B)',
    family: 'minimax-m3',
    bestFor: 'Computer Use',
    category: 'vision',
    scores: { reasoning: 90, coding: 92, speed: 88 },
    typicalTokPerSec: 145,
    accessMode: 'free-byok',
    contextLength: 1_048_576,
    maxOutputTokens: 131_072,
    license: 'Modified-MIT',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image', 'video'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      '428B MoE computer-use and video/image agent with 1M context routed via SambaNova Cloud (ZDR) or NVIDIA NIM Free BYOK.',
    routes: [
      {
        provider: 'sambanova',
        upstreamModelId: 'MiniMax-M3.1-Flash',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'minimaxai/minimax-m3.1-flash',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 2,
      },
    ],
  },
  {
    id: 'qwen/qwen4-35b-a3b',
    name: 'Qwen4 35B-A3B',
    family: 'qwen4',
    bestFor: 'Fast Multilingual',
    category: 'fast',
    scores: { reasoning: 86, coding: 88, speed: 95 },
    typicalTokPerSec: 230,
    accessMode: 'free-byok',
    contextLength: 1_048_576,
    maxOutputTokens: 65_536,
    license: 'Apache-2.0',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'upstream-trains',
    complianceGate: 'nim-non-commercial',
    probeTrack: 'track-b-behavioral',
    description:
      'Qwen4 hybrid-attention sparse MoE (35B total / 3B active, 1M context, vision) via NVIDIA NIM Free BYOK.',
    routes: [
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'qwen/qwen4-35b-a3b',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 1,
      },
    ],
  },
  {
    id: 'z-ai/glm-5.3-flash',
    name: 'GLM-5.3 Flash',
    family: 'glm-5',
    bestFor: 'Rapid Coding',
    category: 'fast',
    scores: { reasoning: 87, coding: 90, speed: 92 },
    typicalTokPerSec: 152,
    accessMode: 'free-byok',
    contextLength: 1_000_000,
    maxOutputTokens: 131_072,
    license: 'MIT',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    probeTrack: 'track-b-behavioral',
    description:
      'High-speed 1M-context multimodal GLM-5.3 Flash variant via Pollinations BYOP (ZDR) or NVIDIA NIM Free BYOK.',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'z-ai/glm-5.3-flash',
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'z-ai/glm-5.3-flash',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 2,
      },
    ],
  },
  {
    id: 'poolside/laguna-xs-2.1',
    name: 'Poolside Laguna XS 2.1',
    family: 'laguna-2',
    bestFor: 'Code Agents',
    category: 'coding',
    scores: { reasoning: 84, coding: 92, speed: 94 },
    typicalTokPerSec: 210,
    accessMode: 'free-byok',
    contextLength: 262_144,
    maxOutputTokens: 65_536,
    license: 'Proprietary',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'upstream-trains',
    complianceGate: 'nim-non-commercial',
    probeTrack: 'track-b-behavioral',
    description:
      'Poolside RL-trained software engineering MoE engineered for fast autonomous repository editing via NVIDIA NIM Free BYOK.',
    routes: [
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'poolside/laguna-xs-2.1',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 1,
      },
    ],
  },
  {
    id: 'thinkingmachines/inkling-2-mini',
    name: 'Inkling 2 Mini',
    family: 'inkling-2',
    bestFor: 'Quick Reasoning',
    category: 'fast',
    scores: { reasoning: 85, coding: 84, speed: 93 },
    typicalTokPerSec: 195,
    accessMode: 'free-byok',
    contextLength: 262_144,
    maxOutputTokens: 65_536,
    license: 'Apache-2.0',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'upstream-trains',
    complianceGate: 'nim-non-commercial',
    probeTrack: 'track-b-behavioral',
    description:
      'Compact Thinking Machines Inkling 2 reasoning MoE delivering low-latency 256K thinking chains via NVIDIA NIM Free BYOK.',
    routes: [
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'thinkingmachines/inkling-2-mini',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 1,
      },
    ],
  },
  {
    id: 'openai/gpt-oss-120b',
    name: 'OpenAI GPT-OSS 120B',
    family: 'gpt-oss',
    bestFor: '500 t/s Reasoning',
    category: 'reasoning',
    scores: { reasoning: 88, coding: 87, speed: 98 },
    typicalTokPerSec: 500,
    accessMode: 'free-byok',
    contextLength: 131_072,
    maxOutputTokens: 65_536,
    license: 'Apache-2.0',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      'OpenAI open-weights 120B reasoning model accelerated to ~500 tok/s on Groq LPU with automatic ZDR failover to SambaNova Cloud.',
    routes: [
      {
        provider: 'groq',
        upstreamModelId: 'openai/gpt-oss-120b',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'sambanova',
        upstreamModelId: 'gpt-oss-120b',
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
    id: 'openai/gpt-oss-20b',
    name: 'OpenAI GPT-OSS 20B',
    family: 'gpt-oss',
    bestFor: '1000 t/s Instant',
    category: 'fast',
    scores: { reasoning: 78, coding: 79, speed: 100 },
    typicalTokPerSec: 1000,
    accessMode: 'free-byok',
    contextLength: 131_072,
    maxOutputTokens: 65_536,
    license: 'Apache-2.0',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      'Apache-2.0 OpenAI GPT-OSS 20B running at ~1,000 tok/s on Groq Free LPU for instant agent routing and real-time autocomplete.',
    routes: [
      {
        provider: 'groq',
        upstreamModelId: 'openai/gpt-oss-20b',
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
    id: 'qwen/qwen3.8-27b',
    name: 'Qwen3.8 27B',
    family: 'qwen3.8',
    bestFor: 'LPU Vision & Code',
    category: 'vision',
    scores: { reasoning: 85, coding: 86, speed: 97 },
    typicalTokPerSec: 450,
    accessMode: 'free-byok',
    contextLength: 131_072,
    maxOutputTokens: 16_384,
    license: 'Apache-2.0',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      'Apache-2.0 Qwen3.8 27B vision and code model accelerated to ~450 tok/s on Groq Free LPU with ZDR.',
    routes: [
      {
        provider: 'groq',
        upstreamModelId: 'qwen/qwen3.8-27b',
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
    id: 'z-ai/glm-4.7-flash',
    name: 'GLM-4.7 Flash',
    family: 'glm-4',
    bestFor: 'High-Quota Coding',
    category: 'coding',
    scores: { reasoning: 83, coding: 86, speed: 92 },
    typicalTokPerSec: 165,
    accessMode: 'free-byok',
    contextLength: 200_000,
    maxOutputTokens: 131_072,
    license: 'MIT',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      'Perpetual $0 Z.ai international API coding model with 200K context and 128K max output via user Z.ai Free BYOK.',
    routes: [
      {
        provider: 'z-ai',
        upstreamModelId: 'glm-4.7-flash',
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
    id: 'z-ai/glm-4.6v-flash',
    name: 'GLM-4.6V Flash',
    family: 'glm-4',
    bestFor: 'Vision Tool Calls',
    category: 'vision',
    scores: { reasoning: 80, coding: 79, speed: 91 },
    typicalTokPerSec: 150,
    accessMode: 'free-byok',
    contextLength: 131_072,
    maxOutputTokens: 32_768,
    license: 'MIT',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image', 'video'],
    privacyPolicy: 'zdr',
    probeTrack: 'track-b-behavioral',
    description:
      'Perpetual $0 Z.ai Vision+Video+Tools model with 128K context via international Z.ai Free BYOK.',
    routes: [
      {
        provider: 'z-ai',
        upstreamModelId: 'glm-4.6v-flash',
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
    id: 'subquadratic/subq-savant-1.4',
    name: 'SubQ Savant 1.4 (4M Ctx)',
    family: 'subq-savant',
    bestFor: '4M Ultra Context',
    category: 'reasoning',
    scores: { reasoning: 89, coding: 87, speed: 76 },
    typicalTokPerSec: 95,
    accessMode: 'free-byok',
    contextLength: 4_194_304,
    maxOutputTokens: 4_194_304,
    license: 'Proprietary',
    isElite: false,
    isFlagship: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'upstream-trains',
    probeTrack: 'track-b-behavioral',
    description:
      'Subquadratic 4-million-token ultra-context reasoning and vision model routed legally at $0 via Kilo Gateway Free BYOK.',
    routes: [
      {
        provider: 'kilo-gateway',
        upstreamModelId: 'subquadratic/subq-savant-1.4',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        priority: 1,
      },
    ],
  },
  {
    id: 'upstage/solar-mini-4-5-free',
    name: 'Upstage Solar Mini 4.5',
    family: 'solar-mini',
    bestFor: 'Fast Structured',
    category: 'fast',
    scores: { reasoning: 81, coding: 80, speed: 93 },
    typicalTokPerSec: 175,
    accessMode: 'free-byok',
    contextLength: 524_288,
    maxOutputTokens: 131_072,
    license: 'Proprietary',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'upstream-trains',
    probeTrack: 'track-b-behavioral',
    description:
      'Upstage Solar Mini 4.5 with 524K context and 131K max output for fast structured JSON extraction via Kilo Gateway Free BYOK.',
    routes: [
      {
        provider: 'kilo-gateway',
        upstreamModelId: 'upstage/solar-mini-4-5-free',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        priority: 1,
      },
    ],
  },

  // --- Tier 4: Direct Proprietary Multimodal & Enterprise RAG (7 Models) ---
  {
    id: 'google/gemini-helium',
    name: 'Gemini Helium',
    family: 'gemini-helium',
    bestFor: 'Flagship Omni 1M',
    category: 'vision',
    scores: { reasoning: 95, coding: 93, speed: 91 },
    typicalTokPerSec: 180,
    accessMode: 'free-byok',
    contextLength: 1_048_576,
    maxOutputTokens: 65_536,
    license: 'Proprietary',
    isElite: false,
    isFlagship: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image', 'video', 'audio'],
    privacyPolicy: 'upstream-trains',
    complianceGate: 'google-geo',
    probeTrack: 'track-b-behavioral',
    description:
      'Google flagship free-tier omni-modal model with 1M unified context across text, image, video, and audio via Google AI Studio BYOK.',
    routes: [
      {
        provider: 'google-ai-studio',
        upstreamModelId: 'gemini-helium',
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
    id: 'google/gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    family: 'gemini-4',
    bestFor: '1M Coding & Docs',
    category: 'coding',
    scores: { reasoning: 92, coding: 91, speed: 89 },
    typicalTokPerSec: 165,
    accessMode: 'free-byok',
    contextLength: 1_048_576,
    maxOutputTokens: 65_536,
    license: 'Proprietary',
    isElite: false,
    isFlagship: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image', 'video', 'audio'],
    privacyPolicy: 'upstream-trains',
    complianceGate: 'google-geo',
    probeTrack: 'track-b-behavioral',
    description:
      '1M unified-context multimodal coding and document powerhouse via Google AI Studio Free BYOK (x-goog-api-key header only).',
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
    id: 'google/gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    family: 'gemini-3.8',
    bestFor: 'Agentic Flash',
    category: 'coding',
    scores: { reasoning: 90, coding: 91, speed: 92 },
    typicalTokPerSec: 190,
    accessMode: 'free-byok',
    contextLength: 1_048_576,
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
      'Long-horizon agentic Flash model with 1M context and native audio/video/image understanding via Google AI Studio Free BYOK.',
    routes: [
      {
        provider: 'google-ai-studio',
        upstreamModelId: 'gemini-3.8-flash',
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
    id: 'google/gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash-Lite',
    family: 'gemini-3.5',
    bestFor: 'Subagent Speed',
    category: 'fast',
    scores: { reasoning: 81, coding: 80, speed: 96 },
    typicalTokPerSec: 260,
    accessMode: 'free-byok',
    contextLength: 1_048_576,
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
      'Ultra-low-latency 1M-context multimodal Flash-Lite built for high-volume subagent extraction via Google AI Studio Free BYOK.',
    routes: [
      {
        provider: 'google-ai-studio',
        upstreamModelId: 'gemini-3.5-flash-lite',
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
    id: 'cohere/command-a-plus-05-2026',
    name: 'Cohere Command A+ (MoE)',
    family: 'command-a',
    bestFor: 'Enterprise RAG+VL',
    category: 'vision',
    scores: { reasoning: 89, coding: 86, speed: 84 },
    typicalTokPerSec: 120,
    accessMode: 'free-byok',
    contextLength: 131_072,
    maxOutputTokens: 65_536,
    license: 'CC-BY-NC-4.0',
    isElite: false,
    isFlagship: true,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: true,
    inputModalities: ['text', 'image'],
    privacyPolicy: 'upstream-trains',
    complianceGate: 'cohere-non-commercial',
    probeTrack: 'track-b-behavioral',
    description:
      'Cohere flagship MoE combining enterprise grounded RAG, visual document analysis, and tool use via Cohere Free Trial BYOK.',
    routes: [
      {
        provider: 'cohere',
        upstreamModelId: 'command-a-plus-05-2026',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        complianceGate: 'cohere-non-commercial',
        priority: 1,
      },
    ],
  },
  {
    id: 'cohere/command-a-03-2025',
    name: 'Cohere Command A',
    family: 'command-a',
    bestFor: '256K RAG & Tools',
    category: 'reasoning',
    scores: { reasoning: 85, coding: 83, speed: 85 },
    typicalTokPerSec: 130,
    accessMode: 'free-byok',
    contextLength: 262_144,
    maxOutputTokens: 8_192,
    license: 'CC-BY-NC-4.0',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'upstream-trains',
    complianceGate: 'cohere-non-commercial',
    probeTrack: 'track-b-behavioral',
    description:
      'Cohere 256K-context enterprise RAG, citation, and multi-step tool-use specialist via Cohere Free Trial BYOK.',
    routes: [
      {
        provider: 'cohere',
        upstreamModelId: 'command-a-03-2025',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        complianceGate: 'cohere-non-commercial',
        priority: 1,
      },
    ],
  },
  {
    id: 'cohere/north-mini-code-1.0',
    name: 'Cohere North Mini Code',
    family: 'north-code',
    bestFor: 'Enterprise Coder',
    category: 'coding',
    scores: { reasoning: 83, coding: 89, speed: 93 },
    typicalTokPerSec: 195,
    accessMode: 'free-byok',
    contextLength: 262_144,
    maxOutputTokens: 65_536,
    license: 'CC-BY-NC-4.0',
    isElite: false,
    supportsLogprobs: false,
    supportsTools: true,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy: 'upstream-trains',
    complianceGate: 'cohere-non-commercial',
    probeTrack: 'track-b-behavioral',
    description:
      'Cohere fast 256K-context enterprise coding MoE available on zero-card Cohere Free Trial BYOK.',
    routes: [
      {
        provider: 'cohere',
        upstreamModelId: 'north-mini-code-1.0',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'upstream-trains',
        complianceGate: 'cohere-non-commercial',
        priority: 1,
      },
    ],
  },
] as const;

/** Complete Curated 45-model roster across all 4 tiers & 9 zero-card single-credential providers. */
export const ALL_MODELS: readonly WiresealModel[] = [
  ...ELITE_MODELS,
  ...POLLINATIONS_BYOP_MODELS,
  ...OPTIONAL_BYOK_MODELS,
];

/** Semantic alias of ALL_MODELS for V2/V2.5 consumers. */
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
    description: 'Software engineering & tool-calling alias resolving to GLM-5.3 (753B MoE).',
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
    fallbackModelIds: [
      'recursive/flint-v1.1:free',
      'google/gemma-4-26b-a4b-it:free',
      'google/gemma-4-31b-it:free',
    ],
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
  readonly flagshipOnly?: boolean;
  readonly provider?: UpstreamProviderId;
}

export function listPublicModels(options: ListPublicModelsOptions = {}): WiresealModel[] {
  const source =
    options.accessMode === 'free-byok'
      ? OPTIONAL_BYOK_MODELS
      : options.accessMode === 'pollinations-byop'
        ? POLLINATIONS_BYOP_MODELS
        : options.accessMode === 'openrouter-free'
          ? ELITE_MODELS
          : options.includeOptionalByok === true
            ? ALL_MODELS
            : options.includeOptionalByok === false
              ? ELITE_MODELS
              : options.provider || options.flagshipOnly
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
    if (options.flagshipOnly && !model.isFlagship) {
      return false;
    }
    if (options.provider && !model.routes.some((r) => r.provider === options.provider)) {
      return false;
    }
    return true;
  });
}
