// SPDX-License-Identifier: Apache-2.0
import type { PrivacyPolicy, ProbeTrack } from './headers.js';
import { getMediaModelById, resolveMediaModelOrAlias } from './media-models.js';
export type { HourlyMetricBucket, RouteComplexityTier } from './header-constants.js';

/**
 * Approved single-credential, zero-credit-card, TRULY $0.00 recurring upstream providers
 * (V4.1 — Universal 1-Click OAuth + Full Free & Non-ZDR Data-for-Inference Ecosystem, Dec 23, 2026).
 * Enforces 100% Zero-Operator-AI-Spend and Zero-Finite-Starter-Trap structurally:
 * - Zero finite one-time starter-credit traps (Pollinations BYOP, AssemblyAI, Jina removed).
 * - Zero card-required / paid-only APIs and zero gray-market relays.
 * - Cloudflare Workers AI runs strictly on the user's OWN OAuth or BYOK `accountId:apiToken` (zero operator `[ai]` binding).
 * - Every route requires a user-owned credential (`requiresUserCredential: true`) with recurring hard-stop free tiers.
 */
export const LLM_PROVIDER_IDS = [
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
] as const;

export type LlmUpstreamProviderId = (typeof LLM_PROVIDER_IDS)[number];

export const MEDIA_ONLY_PROVIDER_IDS = [
  'elevenlabs',
  'cartesia',
  'inworld',
  'fish-audio',
] as const;

export type MediaOnlyProviderId = (typeof MEDIA_ONLY_PROVIDER_IDS)[number];

export const UPSTREAM_PROVIDER_IDS = [
  ...LLM_PROVIDER_IDS,
  ...MEDIA_ONLY_PROVIDER_IDS,
] as const;

export type UpstreamProviderId = (typeof UPSTREAM_PROVIDER_IDS)[number];

/**
 * Single source of truth for Zero-Signup Remote Cloud pools enabled by default on standard
 * non-`:zdr` requests (unless explicitly disabled by user preference or `:zdr`).
 */
export const ZERO_SIGNUP_CLOUD_PROVIDER_IDS = [
  'aihorde',
  'blockrun',
  'kilo-gateway',
] as const satisfies readonly UpstreamProviderId[];

export type ZeroSignupCloudProviderId = (typeof ZERO_SIGNUP_CLOUD_PROVIDER_IDS)[number];

export const ZERO_SIGNUP_CLOUD_PROVIDER_SET: ReadonlySet<UpstreamProviderId> =
  new Set<UpstreamProviderId>(ZERO_SIGNUP_CLOUD_PROVIDER_IDS);

/** An empty list means enabled by default. An unreadable preference is unknown. */
export function parseDisabledZeroSignupPools(raw: unknown): UpstreamProviderId[] | null {
  if (!Array.isArray(raw)) return null;
  const disabled = new Set<UpstreamProviderId>();
  for (const value of raw) {
    if (typeof value !== 'string') return null;
    const provider = value.trim().toLowerCase() as UpstreamProviderId;
    if (!ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(provider)) return null;
    disabled.add(provider);
  }
  return [...disabled];
}

export type ComplianceGate =
  | 'google-geo'
  | 'nim-non-commercial'
  | 'cohere-non-commercial'
  | 'harvard-research-logging'
  | 'amd-rocm-optin'
  | 'modelscope-cn-kyc'
  | 'z-ai-regional-non-zdr'
  | 'elevenlabs-non-commercial'
  | 'cartesia-non-commercial'
  | 'data-sale-optin'
  | 'ad-funded-non-zdr'
  | 'volunteer-gpu-non-zdr'
  | 'decentralized-miner-non-zdr'
  | 'prompt-archive-non-zdr'
  | 'free-tier-non-zdr'
  | 'upstream-free-non-zdr'
  | 'research-data-non-zdr'
  | 'fish-non-commercial';

/** Alias of ComplianceGate for V3.4+ consumers. */
export type ComplianceGateId = ComplianceGate;

/** Maximum encrypted BYOK / OAuth credential slots stored per user account across all providers. */
export const MAX_CREDENTIALS_PER_USER = 100;
export const MAX_ACTIVE_KEYS_PER_USER = 10;
export const MAX_KEYS_MINTED_PER_HOUR = 5;

export type ModelCategory = 'reasoning' | 'coding' | 'vision' | 'fast';

export type ModelAccessMode = 'openrouter-free' | 'free-byok';

export type ModelInputModality = 'text' | 'image' | 'video' | 'audio';

export type QuotaResetSchedule =
  | '00:00 UTC'
  | 'Midnight PT'
  | 'Rolling 24h'
  | 'Monthly Reset'
  | '18:30 UTC'
  | '00:00 CST';

export type ProviderResetScheduleType =
  | 'utc-midnight'
  | 'pacific-midnight'
  | 'monthly-reset'
  | 'rolling-rpm';

export interface EstimatedListPricePer1M {
  readonly input: number;
  readonly output: number;
}

export type SemanticAliasId =
  | 'wireseal/never-stop'
  | 'wireseal/auto'
  | 'wireseal/auto-code'
  | 'wireseal/flagship'
  | 'wireseal/subagent'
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
  readonly resetSchedule: QuotaResetSchedule;
  readonly estimatedDailyRequests: number;
  readonly estimatedDailyTokens: number;
  readonly resetScheduleType: ProviderResetScheduleType;
  readonly tokenExpiryDays: number | null;
  readonly privacyPolicy: PrivacyPolicy;
  /** Credential-dependent exceptions that prevent a strict retention guarantee. */
  readonly privacyNote?: string;
  readonly complianceGate?: ComplianceGate;
  /** Default secret / sentinel injected for zero-signup remote cloud pools (`'0000000000'` or `'keyless'`). */
  readonly zeroSignupDefaultSecret?: string;
  /** True when the upstream free tier enforces a hard stop (zero credit card / zero surprise overage billing). */
  readonly hardStopGuaranteed: boolean;
  readonly badgeLabel: string;
}

/**
 * Single source of truth for recurring zero-card providers, including media-only and OAuth providers.
 * Pool-deduped quota estimates reflect honest per-account ceilings without double-counting models.
 * Consumed by both `apps/gateway` and `apps/web`.
 */
export const PROVIDER_METADATA: Readonly<Record<UpstreamProviderId, ProviderMetadata>> = {
  // Endpoint inventory alone cannot exclude account-level Safety Retention or BYOK exceptions.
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
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 50,
    estimatedDailyTokens: 150_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    privacyNote: 'Endpoint retention and training policies vary. Strict routing excludes unverified account settings and BYOK exceptions.',
    hardStopGuaranteed: true,
    badgeLabel: '1-Click OAuth',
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
      'Dynamic per-project (~5–30 RPM, ~250–1,500 RPD LLMs + 10K RPD Decisions; resets midnight PT; zero card, zero phone)',
    resetSchedule: 'Midnight PT',
    estimatedDailyRequests: 1000,
    estimatedDailyTokens: 1_500_000,
    resetScheduleType: 'pacific-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'google-geo',
    hardStopGuaranteed: true,
    badgeLabel: 'Free BYOK',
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
    resetSchedule: 'Rolling 24h',
    estimatedDailyRequests: 400,
    estimatedDailyTokens: 800_000,
    resetScheduleType: 'rolling-rpm',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'nim-non-commercial',
    hardStopGuaranteed: true,
    badgeLabel: 'Free BYOK',
  },
  // Groq ZDR is organization/feature opt-in. A free key does not attest those settings.
  groq: {
    id: 'groq',
    name: 'Groq Free',
    shortName: 'Groq',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.groq.com/openai/v1',
    signupUrl: 'https://console.groq.com/keys',
    keyPrefixHint: 'gsk_...',
    freeLimits:
      '10 RPM · 100 RPD · 200,000 TPD (qwen/qwen3.8-27b) + 2h/d Whisper STT & Orpheus TTS separately',
    resetSchedule: 'Rolling 24h',
    estimatedDailyRequests: 100,
    estimatedDailyTokens: 200_000,
    resetScheduleType: 'rolling-rpm',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-logs-no-train',
    privacyNote: 'ZDR depends on organization settings and feature support. A Groq API key alone does not establish eligibility.',
    hardStopGuaranteed: true,
    badgeLabel: 'Free BYOK',
  },
  'cloudflare-workers-ai': {
    id: 'cloudflare-workers-ai',
    name: 'Cloudflare Workers AI',
    shortName: 'Cloudflare AI',
    accessMode: 'free-byok',
    oauthSupported: true,
    inferenceBaseUrl: 'https://api.cloudflare.com/client/v4',
    signupUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    oauthUrl: 'https://dash.cloudflare.com/oauth2/auth',
    keyPrefixHint: 'accountId:apiToken',
    freeLimits:
      '10,000 Neurons/day (~750K tok/day, ~23M/mo) on your own Cloudflare OAuth or BYOK account; resets 00:00 UTC (zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 500,
    estimatedDailyTokens: 750_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'OAuth / BYOK · ZDR',
  },
  'kilo-gateway': {
    id: 'kilo-gateway',
    name: 'Kilo Gateway',
    shortName: 'Kilo',
    accessMode: 'free-byok',
    oauthSupported: true,
    inferenceBaseUrl: 'https://ai-gateway.kilo.ai/api/v1',
    signupUrl: 'https://app.kilo.ai/profile',
    oauthUrl: 'https://uts.kiloapps.io/authorize',
    keyPrefixHint: 'kilo_pat_...',
    freeLimits:
      'Zero-signup keyless remote cloud OR 1-Click OAuth 2.1 CIMD / PAT ($0.00 free tier; zero card)',
    resetSchedule: 'Rolling 24h',
    estimatedDailyRequests: 150,
    estimatedDailyTokens: 350_000,
    resetScheduleType: 'rolling-rpm',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    zeroSignupDefaultSecret: 'keyless',
    hardStopGuaranteed: true,
    badgeLabel: 'Zero-Signup + OAuth',
  },
  requesty: {
    id: 'requesty',
    name: 'Requesty Free',
    shortName: 'Requesty',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://router.requesty.ai/v1',
    signupUrl: 'https://app.requesty.ai',
    keyPrefixHint: 'rqsty-...',
    freeLimits: '20 RPM / 200 RPD across $0 free-tier models; resets 00:00 UTC (zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 200,
    estimatedDailyTokens: 320_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    hardStopGuaranteed: true,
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
    keyPrefixHint: 'cohere-trial-key',
    freeLimits:
      '20 RPM / 1,000 req/mo recurring Trial key + north-mini-code-1.0 $0 up to 500 RPM (non-commercial, zero card)',
    resetSchedule: 'Monthly Reset',
    estimatedDailyRequests: 33,
    estimatedDailyTokens: 50_000,
    resetScheduleType: 'monthly-reset',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'cohere-non-commercial',
    hardStopGuaranteed: true,
    badgeLabel: 'Free BYOK',
  },
  vaaya: {
    id: 'vaaya',
    name: 'Vaaya AI Free',
    shortName: 'Vaaya',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://vaaya.ai/api/llm/v1',
    signupUrl: 'https://vaaya.ai/api-keys',
    keyPrefixHint: 'vaaya_sk_...',
    freeLimits:
      '30 RPM / 200K TPD chat + 1M TPD embeddings + 5K chars/day Kokoro TTS + 30 min/day Whisper STT; resets 18:30 UTC (GitHub acct ≥90d, zero card)',
    resetSchedule: '18:30 UTC',
    estimatedDailyRequests: 200,
    estimatedDailyTokens: 200_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'Free BYOK',
  },
  clod: {
    id: 'clod',
    name: 'CLōD Free',
    shortName: 'CLōD',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.clod.io/v1',
    signupUrl: 'https://app.clod.io',
    keyPrefixHint: 'clod-api-key',
    freeLimits:
      '50 RPD / 200K TPD self-hosted ZDR chat + 5 free images/day + 3 free videos/day; hard stop resets 00:00 UTC (email-only, zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 50,
    estimatedDailyTokens: 200_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'Free BYOK',
  },
  freeinference: {
    id: 'freeinference',
    name: 'Harvard FreeInference',
    shortName: 'FreeInference',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://freeinference.org/v1',
    signupUrl: 'https://freeinference.org',
    keyPrefixHint: 'freeinference-key',
    freeLimits:
      'Harvard SEAS MadSys Lab daily 1M-ctx flagship quota; resets 00:00 UTC (email-only, zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 100,
    estimatedDailyTokens: 300_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'harvard-research-logging',
    hardStopGuaranteed: true,
    badgeLabel: 'Academic BYOK',
  },
  orcarouter: {
    id: 'orcarouter',
    name: 'OrcaRouter Free',
    shortName: 'OrcaRouter',
    accessMode: 'free-byok',
    oauthSupported: true,
    inferenceBaseUrl: 'https://api.orcarouter.ai/v1',
    signupUrl: 'https://www.orcarouter.ai/console',
    oauthUrl: 'https://www.orcarouter.ai/auth',
    keyPrefixHint: 'sk-orca-...',
    freeLimits:
      '1-Click PKCE OAuth (90d TTL) or BYOK: 10 RPM / 50 RPD per workspace; hard stop resets 00:00 UTC (GitHub linkage, zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 50,
    estimatedDailyTokens: 150_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: 90,
    privacyPolicy: 'upstream-trains',
    hardStopGuaranteed: true,
    badgeLabel: '1-Click OAuth',
  },
  bazaarlink: {
    id: 'bazaarlink',
    name: 'BazaarLink Free',
    shortName: 'BazaarLink',
    accessMode: 'free-byok',
    oauthSupported: true,
    inferenceBaseUrl: 'https://api.bazaarlink.ai/v1',
    signupUrl: 'https://bazaarlink.ai',
    oauthUrl: 'https://bazaarlink.ai/auth',
    keyPrefixHint: 'sk-bl-...',
    freeLimits:
      '1-Click PKCE OAuth (permanent key) or BYOK: 10 RPM / 60 weighted units/day; hard stop resets 00:00 UTC (email-only, zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 60,
    estimatedDailyTokens: 180_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    hardStopGuaranteed: true,
    badgeLabel: '1-Click OAuth',
  },
  'nous-portal': {
    id: 'nous-portal',
    name: 'Nous Research Portal',
    shortName: 'Nous Portal',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://inference-api.nousresearch.com/v1',
    signupUrl: 'https://portal.nousresearch.com',
    keyPrefixHint: 'nous-api-key',
    freeLimits:
      '~50 RPM / 500K TPM on :free models with opt-out training (email-only, zero card)',
    resetSchedule: 'Rolling 24h',
    estimatedDailyRequests: 200,
    estimatedDailyTokens: 500_000,
    resetScheduleType: 'rolling-rpm',
    tokenExpiryDays: null,
    privacyPolicy: 'zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'Free BYOK',
  },
  'amd-token-factory': {
    id: 'amd-token-factory',
    name: 'AMD Token Factory',
    shortName: 'AMD ROCm',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://developer.amd.com.cn/radeon/api/v1',
    signupUrl: 'https://developer.amd.com.cn/radeon',
    keyPrefixHint: 'rc-...',
    freeLimits:
      'Official AMD ROCm daily points (20–30 RPM; 2-day rolling retention, no training, excluded from :zdr, personal single-user BYOK only); resets 00:00 CST (opt-in regional/SSO, zero card)',
    resetSchedule: '00:00 CST',
    estimatedDailyRequests: 300,
    estimatedDailyTokens: 600_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-logs-no-train',
    complianceGate: 'amd-rocm-optin',
    hardStopGuaranteed: true,
    badgeLabel: 'Opt-in BYOK',
  },
  modelscope: {
    id: 'modelscope',
    name: 'ModelScope Inference',
    shortName: 'ModelScope',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api-inference.modelscope.cn/v1',
    signupUrl: 'https://modelscope.cn/my/myaccesstoken',
    keyPrefixHint: 'ms-...',
    freeLimits:
      '2,000 req/day (500/model/day); resets 00:00 UTC (zero card; opt-in CN/Alibaba KYC)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 2000,
    estimatedDailyTokens: 2_000_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'modelscope-cn-kyc',
    hardStopGuaranteed: true,
    badgeLabel: 'Opt-in BYOK',
  },
  elevenlabs: {
    id: 'elevenlabs',
    name: 'ElevenLabs Free Audio',
    shortName: 'ElevenLabs',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.elevenlabs.io/v1',
    signupUrl: 'https://elevenlabs.io/app/settings/api-keys',
    keyPrefixHint: 'sk_...',
    freeLimits:
      '10,000 credits/mo recurring (~10 min eleven_v3 TTS or ~4.5h Scribe v3 STT; non-commercial, zero card)',
    resetSchedule: 'Monthly Reset',
    estimatedDailyRequests: 40,
    estimatedDailyTokens: 0,
    resetScheduleType: 'monthly-reset',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'elevenlabs-non-commercial',
    hardStopGuaranteed: true,
    badgeLabel: 'Free Audio BYOK',
  },
  cartesia: {
    id: 'cartesia',
    name: 'Cartesia Sonic Free',
    shortName: 'Cartesia',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.cartesia.ai',
    signupUrl: 'https://play.cartesia.ai/keys',
    keyPrefixHint: 'sk_car_...',
    freeLimits:
      '20,000 credits/mo recurring (~27 min Sonic 3.6 TTS or ~111 min Ink-2 STT; non-commercial, zero card)',
    resetSchedule: 'Monthly Reset',
    estimatedDailyRequests: 80,
    estimatedDailyTokens: 0,
    resetScheduleType: 'monthly-reset',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'cartesia-non-commercial',
    hardStopGuaranteed: true,
    badgeLabel: 'Free Audio BYOK',
  },
  inworld: {
    id: 'inworld',
    name: 'Inworld AI Audio',
    shortName: 'Inworld',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.inworld.ai',
    signupUrl: 'https://platform.inworld.ai',
    keyPrefixHint: 'base64-api-key',
    freeLimits:
      'Recurring monthly On-Demand Free plan: 70 min/mo TTS + 400 min/mo STT (5 concurrent, zero card, Basic Auth)',
    resetSchedule: 'Monthly Reset',
    estimatedDailyRequests: 60,
    estimatedDailyTokens: 0,
    resetScheduleType: 'monthly-reset',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    hardStopGuaranteed: true,
    badgeLabel: 'Free Audio BYOK',
  },
  coarena: {
    id: 'coarena',
    name: 'CoArena Free',
    shortName: 'CoArena',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://coarena.ai/api/v1',
    signupUrl: 'https://coarena.ai',
    keyPrefixHint: 'coarena-api-key',
    freeLimits:
      '30 RPM / 2 concurrent across 4 free GPT-6 models + DeepSeek V4.1 Flash 1017; Google sign-in, zero card (explicit dataset-licensing opt-in)',
    resetSchedule: 'Rolling 24h',
    estimatedDailyRequests: 150,
    estimatedDailyTokens: 300_000,
    resetScheduleType: 'rolling-rpm',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'data-sale-optin',
    hardStopGuaranteed: true,
    badgeLabel: '5 Free Models',
  },
  kado: {
    id: 'kado',
    name: 'Kado Ad-Funded',
    shortName: 'Kado',
    accessMode: 'free-byok',
    oauthSupported: true,
    inferenceBaseUrl: 'https://api.kado.so/v1',
    signupUrl: 'https://kado.so',
    oauthUrl: 'https://kado.so/oauth/authorize',
    keyPrefixHint: 'kado_live_...',
    freeLimits:
      '1-Click OAuth 2.0 PKCE or workspace key: 60 RPM / 1,000 RPD / 2M TPD permanently $0; resets 00:00 UTC (ad-funded, zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 1000,
    estimatedDailyTokens: 2_000_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-logs-no-train',
    complianceGate: 'ad-funded-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'OAuth · Ad-Funded',
  },
  aihorde: {
    id: 'aihorde',
    name: 'AI Horde Cloud',
    shortName: 'AI Horde',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://oai.aihorde.net/v1',
    signupUrl: 'https://aihorde.net/register',
    keyPrefixHint: '0000000000',
    freeLimits:
      'Zero-signup anonymous (0000000000) or free Horde key: 90 RPM remote volunteer cloud GPUs (Haidra non-profit, zero card)',
    resetSchedule: 'Rolling 24h',
    estimatedDailyRequests: 400,
    estimatedDailyTokens: 500_000,
    resetScheduleType: 'rolling-rpm',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-logs-no-train',
    complianceGate: 'volunteer-gpu-non-zdr',
    zeroSignupDefaultSecret: '0000000000',
    hardStopGuaranteed: true,
    badgeLabel: 'Zero-Signup Cloud',
  },
  blockrun: {
    id: 'blockrun',
    name: 'BlockRun Free Cloud',
    shortName: 'BlockRun',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://blockrun.ai/api/v1',
    signupUrl: 'https://blockrun.ai',
    keyPrefixHint: 'keyless',
    freeLimits:
      'Zero-signup HF0/NVIDIA Inception remote cloud pool (keyless): 10 RPM / 100 RPH across 9 $0 models (zero card)',
    resetSchedule: 'Rolling 24h',
    estimatedDailyRequests: 240,
    estimatedDailyTokens: 400_000,
    resetScheduleType: 'rolling-rpm',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'upstream-free-non-zdr',
    zeroSignupDefaultSecret: 'keyless',
    hardStopGuaranteed: true,
    badgeLabel: 'Zero-Signup Cloud',
  },
  munito: {
    id: 'munito',
    name: 'Munito EU ZDR',
    shortName: 'Munito',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.munito.ai/inference/v1',
    signupUrl: 'https://munito.ai',
    keyPrefixHint: 'munito-api-key',
    freeLimits:
      'YC F26 Paris EU ZDR spare-capacity tier: 1M TPD (2.5 RPM) across DeepSeek V4.1 Flash, GLM 5.3 Flash, Inkling 2 Mini & Decider; resets 00:00 UTC (phone-verified, zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 200,
    estimatedDailyTokens: 1_000_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'EU ZDR · 1M TPD',
  },
  tokenrouter: {
    id: 'tokenrouter',
    name: 'TokenRouter (PaleBlueDot)',
    shortName: 'TokenRouter',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.tokenrouter.com/v1',
    signupUrl: 'https://www.tokenrouter.com',
    keyPrefixHint: 'tokenrouter-key',
    freeLimits:
      'PaleBlueDot AI ($3.2B GPU Cloud) strict ZDR $0/$0 routes; resets 00:00 UTC (email-only, zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 150,
    estimatedDailyTokens: 400_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'ZDR GPU Cloud',
  },
  'dl-new': {
    id: 'dl-new',
    name: 'DL.new Free',
    shortName: 'DL.new',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.dl.new/v1',
    signupUrl: 'https://dl.new/free',
    keyPrefixHint: 'dl-new-api-key',
    freeLimits:
      '10M tokens/week on DeepSeek V4.1 Flash 1214 (1M ctx); resets Monday 00:00 UTC (GitHub login, zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 250,
    estimatedDailyTokens: 1_400_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-logs-no-train',
    complianceGate: 'upstream-free-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: '10M/wk Free',
  },
  kitani: {
    id: 'kitani',
    name: 'Kitani (Bittensor SN132)',
    shortName: 'Kitani',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.kitani.ai/v1',
    signupUrl: 'https://kitani.ai',
    keyPrefixHint: 'sk_kitani_...',
    freeLimits:
      '20 RPM / 200 RPD across Bittensor SN132 open-tier miners (32K in / 4K out); resets 00:00 UTC (verified email, zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 200,
    estimatedDailyTokens: 400_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-logs-no-train',
    complianceGate: 'decentralized-miner-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'Bittensor · 200 RPD',
  },
  tokenharbor: {
    id: 'tokenharbor',
    name: 'TokenHarbor Free',
    shortName: 'TokenHarbor',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://tokenharbor.ai/v1',
    signupUrl: 'https://tokenharbor.ai',
    keyPrefixHint: 'thk_live_...',
    freeLimits:
      'Singapore UEN gateway: 60 RPM / 1,800 RPH rolling 7-day personal :free pool (verified email + dashboard free opt-in, zero card)',
    resetSchedule: 'Rolling 24h',
    estimatedDailyRequests: 300,
    estimatedDailyTokens: 500_000,
    resetScheduleType: 'rolling-rpm',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'prompt-archive-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: '60 RPM · 7d Pool',
  },
  zro: {
    id: 'zro',
    name: 'Zro (MoonMath)',
    shortName: 'Zro',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://zro.moonmath.ai/v1',
    signupUrl: 'https://zro.moonmath.ai',
    keyPrefixHint: 'zro-api-key',
    freeLimits:
      'MoonMath bare-metal daily 256K-ctx free allowance on DeepSeek V4.1 Flash; resets 00:00 UTC (zero card; free tier non-ZDR)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 100,
    estimatedDailyTokens: 250_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'free-tier-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'Bare-Metal $0',
  },
  waterfall: {
    id: 'waterfall',
    name: 'Waterfall Free',
    shortName: 'Waterfall',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.getwaterfall.org/v1',
    signupUrl: 'https://getwaterfall.org',
    keyPrefixHint: 'waterfall-key',
    freeLimits:
      '16 recurring -free models with community daily rate limits; resets 00:00 UTC (zero card, upstream free pools)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 150,
    estimatedDailyTokens: 300_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'upstream-free-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: '16 Free Models',
  },
  llmtr: {
    id: 'llmtr',
    name: 'LLMTR Free',
    shortName: 'LLMTR',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://llmtr.com/v1',
    signupUrl: 'https://llmtr.com',
    keyPrefixHint: 'llmtr-api-key',
    freeLimits:
      'ISO 27001 Turkish gateway: 14 standing $0 models at $0 balance with daily per-model allowance; resets 00:00 UTC (zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 150,
    estimatedDailyTokens: 300_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'upstream-free-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: '14 Free Models',
  },
  gonka: {
    id: 'gonka',
    name: 'Gonka Broker',
    shortName: 'Gonka',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://proxy.gonkabroker.com/v1',
    signupUrl: 'https://gonkabroker.com',
    keyPrefixHint: 'gonka-api-key',
    freeLimits:
      'Decentralized GPU broker: 1M–1.2M chat tokens/mo (~6M embed) resetting 1st of month (non-VoIP SMS, zero card)',
    resetSchedule: 'Monthly Reset',
    estimatedDailyRequests: 60,
    estimatedDailyTokens: 40_000,
    resetScheduleType: 'monthly-reset',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-logs-no-train',
    complianceGate: 'decentralized-miner-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: '1.2M/mo Free',
  },
  runcrate: {
    id: 'runcrate',
    name: 'Runcrate Free',
    shortName: 'Runcrate',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.runcrate.ai/v1',
    signupUrl: 'https://runcrate.ai',
    keyPrefixHint: 'rc_live_...',
    freeLimits:
      'Weekly recurring free workspace allowance resetting every Monday 00:00 UTC (GitHub acct ≥30d, zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 120,
    estimatedDailyTokens: 300_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-logs-no-train',
    complianceGate: 'upstream-free-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'Weekly Free',
  },
  routeway: {
    id: 'routeway',
    name: 'Routeway Free',
    shortName: 'Routeway',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.routeway.ai/v1',
    signupUrl: 'https://routeway.ai',
    keyPrefixHint: 'routeway-key',
    freeLimits:
      '5–20 RPM / 200 RPD across :free models (1 concurrent); resets 00:00 UTC (email-only, zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 200,
    estimatedDailyTokens: 300_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-logs-no-train',
    complianceGate: 'upstream-free-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: '200 RPD Free',
  },
  merkium: {
    id: 'merkium',
    name: 'Merkium EU Lab',
    shortName: 'Merkium',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://chat.merkium.nl/api/v1',
    signupUrl: 'https://chat.merkium.nl',
    keyPrefixHint: 'merkium-api-key',
    freeLimits:
      'Independent EU lab: 30 RPM free ZDR access to Charon 1.2 (1M ctx) & Neptune 1.1 (zero card, never trains)',
    resetSchedule: 'Rolling 24h',
    estimatedDailyRequests: 250,
    estimatedDailyTokens: 500_000,
    resetScheduleType: 'rolling-rpm',
    tokenExpiryDays: null,
    privacyPolicy: 'zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'EU ZDR · 30 RPM',
  },
  opentyphoon: {
    id: 'opentyphoon',
    name: 'OpenTyphoon (SCB 10X)',
    shortName: 'OpenTyphoon',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.opentyphoon.ai/v1',
    signupUrl: 'https://opentyphoon.ai',
    keyPrefixHint: 'opentyphoon-key',
    freeLimits:
      'SCB 10X Bank Research Lab: 5 RPS / 200 RPM per model on Typhoon v2.5 30B & Typhoon OCR v1.5 (zero card, research logging)',
    resetSchedule: 'Rolling 24h',
    estimatedDailyRequests: 500,
    estimatedDailyTokens: 800_000,
    resetScheduleType: 'rolling-rpm',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'research-data-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: '200 RPM Lab',
  },
  plugsky: {
    id: 'plugsky',
    name: 'Plugsky Free',
    shortName: 'Plugsky',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.plugsky.com/v1',
    signupUrl: 'https://plugsky.com',
    keyPrefixHint: 'plugsky-key',
    freeLimits:
      'Plugsky Inc. (DE): permanent $0 plan with 30 RPM / 100–500 RPD (50K–250K TPD); resets 00:00 UTC (zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 200,
    estimatedDailyTokens: 100_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-logs-no-train',
    complianceGate: 'upstream-free-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: '30 RPM Free',
  },
  malibu: {
    id: 'malibu',
    name: 'Malibu Community Pool',
    shortName: 'Malibu',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.malibu.tech/v1',
    signupUrl: 'https://malibu.tech',
    keyPrefixHint: 'malibu-api-key',
    freeLimits:
      'Daily FREE rotating -free routes (GLM 5.3 Flash, DeepSeek V4.1 Flash 1214, GPT-6 Luna) + 1M TPD community pool; resets 00:00 UTC (GitHub/Google key, zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 250,
    estimatedDailyTokens: 1_000_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-logs-no-train',
    complianceGate: 'decentralized-miner-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: '1M TPD Pool',
  },
  synap402: {
    id: 'synap402',
    name: 'Synap402 US ZDR',
    shortName: 'Synap402',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://synap402.com/v1',
    signupUrl: 'https://synap402.com',
    keyPrefixHint: 'synap402-key',
    freeLimits:
      'US self-hosted ZDR GPUs: 10 RPM / 30K–100K TPD (25–50 RPD); resets 00:00 UTC (Google/email key, zero card)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 30,
    estimatedDailyTokens: 30_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'US ZDR Free',
  },
  moondream: {
    id: 'moondream',
    name: 'Moondream (M87 Labs)',
    shortName: 'Moondream',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.moondream.ai/v1',
    signupUrl: 'https://console.moondream.ai',
    keyPrefixHint: 'moondream-key',
    freeLimits:
      'M87 Labs HIPAA ZDR vision-OCR API: $5/mo recurring free credits (~2 RPS); resets monthly (zero card, never trains)',
    resetSchedule: 'Monthly Reset',
    estimatedDailyRequests: 150,
    estimatedDailyTokens: 200_000,
    resetScheduleType: 'monthly-reset',
    tokenExpiryDays: null,
    privacyPolicy: 'zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'HIPAA ZDR · $5/mo',
  },
  'fish-audio': {
    id: 'fish-audio',
    name: 'Fish Audio Free TTS',
    shortName: 'Fish Audio',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.fish.audio',
    signupUrl: 'https://fish.audio/app/api-keys',
    keyPrefixHint: 'sk-fish-...',
    freeLimits:
      '8,000 credits/mo recurring (~7 min s3-pro-free TTS, 500-char/req); resets monthly (non-commercial, zero card)',
    resetSchedule: 'Monthly Reset',
    estimatedDailyRequests: 30,
    estimatedDailyTokens: 0,
    resetScheduleType: 'monthly-reset',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-logs-no-train',
    complianceGate: 'fish-non-commercial',
    hardStopGuaranteed: true,
    badgeLabel: '8K cr/mo TTS',
  },
  inpherio: {
    id: 'inpherio',
    name: 'Inpherio Free Grid',
    shortName: 'Inpherio',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://inpherio.co.uk/v1',
    signupUrl: 'https://inpherio.co.uk/free-models',
    keyPrefixHint: 'inpherio-api-key',
    freeLimits:
      '25 RPD / 20K TPD across Free* open-grid models (1 concurrent, verified email + 2FA, zero card, X-Inpherio-Free-Only: 1)',
    resetSchedule: '00:00 UTC',
    estimatedDailyRequests: 25,
    estimatedDailyTokens: 20_000,
    resetScheduleType: 'utc-midnight',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-logs-no-train',
    complianceGate: 'upstream-free-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: '25 RPD Free Grid',
  },
  siliconflow: {
    id: 'siliconflow',
    name: 'SiliconFlow Free',
    shortName: 'SiliconFlow',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.siliconflow.cn/v1',
    signupUrl: 'https://siliconflow.cn/pricing',
    keyPrefixHint: 'sk-...',
    freeLimits:
      'Permanent ¥0 / $0.00 recurring free open-weight & OCR VLMs (opt-in CN KYC / phone, zero card)',
    resetSchedule: 'Rolling 24h',
    estimatedDailyRequests: 200,
    estimatedDailyTokens: 500_000,
    resetScheduleType: 'rolling-rpm',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'upstream-free-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'Opt-in CN BYOK',
  },
  'llm-kiwi': {
    id: 'llm-kiwi',
    name: 'LLM.kiwi',
    shortName: 'LLM.kiwi',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.llm.kiwi/v1',
    signupUrl: 'https://llm.kiwi/dashboard',
    keyPrefixHint: 'LLM.kiwi API key',
    freeLimits: 'Recurring $0.00 without a card, subject to fair-use throttling (HTTP 429 + Retry-After)',
    resetSchedule: 'Rolling 24h',
    estimatedDailyRequests: 100,
    estimatedDailyTokens: 100_000,
    resetScheduleType: 'rolling-rpm',
    tokenExpiryDays: null,
    // https://llm.kiwi/privacy-policy covers prompts and outputs. No no-training guarantee.
    privacyPolicy: 'upstream-trains',
    complianceGate: 'upstream-free-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'Opt-in BYOK',
  },
  'z-ai': {
    id: 'z-ai',
    name: 'Z AI (Zhipu AI)',
    shortName: 'Z AI',
    accessMode: 'free-byok',
    oauthSupported: false,
    inferenceBaseUrl: 'https://api.z.ai/api/paas/v4',
    signupUrl: 'https://z.ai/manage-apikey/apikey-list',
    keyPrefixHint: 'Z AI API key',
    freeLimits: 'Permanent $0 input and output on GLM-4.7-Flash and GLM-4.6V-Flash (regional opt-in, no card)',
    resetSchedule: 'Rolling 24h',
    estimatedDailyRequests: 200,
    estimatedDailyTokens: 200_000,
    resetScheduleType: 'rolling-rpm',
    tokenExpiryDays: null,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'z-ai-regional-non-zdr',
    hardStopGuaranteed: true,
    badgeLabel: 'Regional BYOK',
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
  /** Whether unlocked via 1-Click OpenRouter PKCE or Free BYOK key. */
  readonly accessMode: ModelAccessMode;
  readonly resetSchedule: QuotaResetSchedule;
  /** Paid API reference list prices (USD per 1M tokens) for honest $ Saved calculation. */
  readonly estimatedListPricePer1M?: EstimatedListPricePer1M;
  readonly contextLength: number;
  readonly maxOutputTokens: number;
  readonly license: string;
  /** ISO date (`YYYY-MM-DD`) of model release for freshness sorting and badges. */
  readonly releasedAt?: string;
  /** Unique ascending popularity/utility rank. */
  readonly popularityRank: number;
  /** True for featured models, false for specialists. */
  readonly isFeaturedTop: boolean;
  /** True for Tier-1 1-Click OpenRouter :free roster models. */
  readonly isElite: boolean;
  /** True for frontier/flagship standouts across all providers (powers crisp UI Flagship filter). */
  readonly isFlagship?: boolean;
  /** True for 2026 fast/high-volume/tool-calling/routing models optimized for Subagent workers. */
  readonly isSubagent?: boolean;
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
  readonly category?: ModelCategory;
  readonly description: string;
}

export const COMBO_MODEL_PREFIX = 'wireseal/combo/';
export const COMBO_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,31}$/;
export const MAX_USER_ROUTING_PRESETS = 10;
export const MAX_COMBO_STEPS = 8;

export type ProviderRoutingSort = 'latency' | 'throughput' | 'zdr';

export interface ProviderRoutingPreferences {
  readonly order?: readonly UpstreamProviderId[];
  readonly ignore?: readonly UpstreamProviderId[];
  readonly only?: readonly UpstreamProviderId[];
  readonly sort?: ProviderRoutingSort;
  readonly allow_fallbacks?: boolean;
}

/**
 * Approved zero-card recurring providers supporting strict native `json_schema` `response_format`
 * without requiring client-side JSON extraction fallbacks.
 */
export const JSON_SCHEMA_NATIVE_PROVIDERS: ReadonlySet<UpstreamProviderId> = new Set<UpstreamProviderId>([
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
]);

export interface ModelSlugModifiers {
  readonly zdr: boolean;
  readonly fast: boolean;
  readonly fallback: boolean;
  readonly neverStop: boolean;
  readonly redact: boolean;
  readonly compact: boolean;
  readonly online: boolean;
  readonly cache: boolean;
}

/** Alias of `ModelSlugModifiers` for V5.0+ consumers importing `ParsedModelSlugModifiers`. */
export type ParsedModelSlugModifiers = ModelSlugModifiers;

export interface ParsedModelSlug {
  readonly raw: string;
  readonly baseModelId: string;
  readonly comboSlug: string | null;
  readonly modifiers: ModelSlugModifiers;
  readonly hasModifiers: boolean;
}

export interface UserRoutingPresetStep {
  readonly modelId: string;
  readonly provider?: UpstreamProviderId;
}

export interface UserRoutingPreset {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly steps: readonly UserRoutingPresetStep[];
  readonly zdrOnly: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface StarterComboTemplate {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly zdrOnly: boolean;
  readonly steps: readonly UserRoutingPresetStep[];
}

export interface CloudflareByokCredential {
  readonly accountId: string;
  readonly apiToken: string;
}

export const CLOUDFLARE_ACCOUNT_ID_REGEX = /^[a-f0-9]{32}$/;
const CLOUDFLARE_API_TOKEN_REGEX = /^[\x21-\x7e]{8,512}$/;

/**
 * Parses and validates a user-supplied Cloudflare Workers AI BYOK credential (`<accountId>:<apiToken>`).
 * Strictly enforces lowercase 32-char hex `accountId` (`^[a-f0-9]{32}$`) for SSRF safety before
 * interpolating into `https://api.cloudflare.com/client/v4/accounts/{accountId}/ai/v1`.
 */
export function parseCloudflareByokCredential(rawKey: string): CloudflareByokCredential | null {
  const trimmed = rawKey.trim();
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx <= 0 || colonIdx !== trimmed.lastIndexOf(':')) {
    return null;
  }
  const accountId = trimmed.slice(0, colonIdx);
  const apiToken = trimmed.slice(colonIdx + 1);
  if (!CLOUDFLARE_ACCOUNT_ID_REGEX.test(accountId)) {
    return null;
  }
  if (!CLOUDFLARE_API_TOKEN_REGEX.test(apiToken)) {
    return null;
  }
  return { accountId, apiToken };
}

/**
 * Infers an unambiguous upstream provider from a raw API key prefix or structural format.
 * Returns `null` for generic/ambiguous keys (e.g., generic `sk-` / `sk_`, Cohere Trial, CLōD,
 * FreeInference, Nous Portal, ElevenLabs `sk_...` keys so they never collide).
 */
export function detectProviderFromKeyPrefix(rawKey: string): UpstreamProviderId | null {
  const trimmed = rawKey.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('sk-or-')) return 'openrouter';
  if (trimmed.startsWith('sk-bl-')) return 'bazaarlink';
  if (trimmed.startsWith('sk-orca-')) return 'orcarouter';
  if (trimmed.startsWith('sk-fish-')) return 'fish-audio';
  if (trimmed.startsWith('nvapi-')) return 'nvidia-nim';
  if (trimmed.startsWith('AIza')) return 'google-ai-studio';
  if (trimmed.startsWith('gsk_')) return 'groq';
  if (trimmed.startsWith('kilo_pat_') || trimmed.startsWith('kilo_bot_')) return 'kilo-gateway';
  if (trimmed.startsWith('rqsty-')) return 'requesty';
  if (trimmed.startsWith('vaaya_sk_')) return 'vaaya';
  if (trimmed.startsWith('kado_live_') || trimmed.startsWith('kado_eu_')) return 'kado';
  if (trimmed.startsWith('thk_live_')) return 'tokenharbor';
  if (trimmed.startsWith('rc_live_')) return 'runcrate';
  if (trimmed.startsWith('sk_kitani_')) return 'kitani';
  if (trimmed.startsWith('rc-')) return 'amd-token-factory';
  if (trimmed.startsWith('ms-')) return 'modelscope';
  if (trimmed.startsWith('sk_car_')) return 'cartesia';
  if (trimmed === '0000000000') return 'aihorde';
  if (parseCloudflareByokCredential(trimmed) !== null) return 'cloudflare-workers-ai';

  return null;
}

export const SLUG_MODIFIER_SUFFIX_REGEX =
  /:(zdr|fast|fallback|never-stop|redact|compact|online|cache)$/i;

/**
 * Strips trailing Wireseal routing modifiers (`:zdr`, `:fast`, `:fallback`, `:never-stop`,
 * `:redact`, `:compact`, `:online`, `:cache`, case-insensitive, in any order) without ever
 * stripping upstream `:free` suffixes, and detects `wireseal/combo/<slug>` targets.
 */
export function parseModelSlugModifiers(rawId: string): ParsedModelSlug {
  const trimmed = rawId.trim();
  let baseModelId = trimmed;
  let zdr = false;
  let fast = false;
  let fallback = false;
  let neverStop = false;
  let redact = false;
  let compact = false;
  let online = false;
  let cache = false;

  for (;;) {
    const match = SLUG_MODIFIER_SUFFIX_REGEX.exec(baseModelId);
    if (!match) break;
    const mod = match[1]!.toLowerCase();
    if (mod === 'zdr') {
      zdr = true;
    } else if (mod === 'fast') {
      fast = true;
    } else if (mod === 'fallback') {
      fallback = true;
    } else if (mod === 'never-stop') {
      neverStop = true;
    } else if (mod === 'redact') {
      redact = true;
    } else if (mod === 'compact') {
      compact = true;
    } else if (mod === 'online') {
      online = true;
    } else if (mod === 'cache') {
      cache = true;
    }
    baseModelId = baseModelId.slice(0, match.index);
  }

  let comboSlug: string | null = null;
  if (baseModelId.startsWith(COMBO_MODEL_PREFIX)) {
    const candidate = baseModelId.slice(COMBO_MODEL_PREFIX.length);
    if (COMBO_SLUG_REGEX.test(candidate)) {
      comboSlug = candidate;
    }
  }

  const modifiers: ModelSlugModifiers = {
    zdr,
    fast,
    fallback,
    neverStop,
    redact,
    compact,
    online,
    cache,
  };
  return {
    raw: trimmed,
    baseModelId,
    comboSlug,
    modifiers,
    hasModifiers: zdr || fast || fallback || neverStop || redact || compact || online || cache,
  };
}

/** Alias of `parseModelSlugModifiers` for consumers importing `parseRoutingModifiers`. */
export const parseRoutingModifiers = parseModelSlugModifiers;

export function extractComboSlug(id: string): string | null {
  return parseModelSlugModifiers(id).comboSlug;
}

export function isComboModelId(id: string): boolean {
  return extractComboSlug(id) !== null;
}

export interface ParsedInlineModelChain {
  readonly raw: string;
  readonly steps: readonly ResolvedModelResult[];
  readonly modelIds: readonly string[];
  readonly modifiers: ModelSlugModifiers;
  readonly hasAliasStep: boolean;
  readonly invalidStep?: string;
  readonly exceedsMaxSteps?: boolean;
}

export function isInlineModelChain(rawId: string): boolean {
  return rawId.includes(',');
}

/**
 * Parses an inline comma-separated ordered failover chain such as:
 *   `google/gemini-helium,thinkingmachines/inkling-2-small,z-ai/glm-5.3:free`
 *   `z-ai/glm-5.3:free,deepseek/deepseek-v4.1-flash-1017,qwen/qwen3.8-27b:zdr`
 * Returns null when `rawId` is not a comma-separated chain.
 */
export function parseInlineModelChain(rawId: string): ParsedInlineModelChain | null {
  const trimmed = rawId.trim();
  if (!trimmed.includes(',')) return null;

  const rawParts = trimmed
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  const emptyModifiers: ModelSlugModifiers = {
    zdr: false,
    fast: false,
    fallback: false,
    neverStop: false,
    redact: false,
    compact: false,
    online: false,
    cache: false,
  };

  if (rawParts.length < 2) {
    return {
      raw: trimmed,
      steps: [],
      modelIds: [],
      modifiers: emptyModifiers,
      hasAliasStep: false,
      invalidStep: trimmed,
    };
  }

  if (rawParts.length > MAX_COMBO_STEPS) {
    return {
      raw: trimmed,
      steps: [],
      modelIds: [],
      modifiers: emptyModifiers,
      hasAliasStep: false,
      exceedsMaxSteps: true,
    };
  }

  let zdr = false;
  let fast = false;
  let fallback = false;
  let neverStop = false;
  let redact = false;
  let compact = false;
  let online = false;
  let cache = false;
  let hasAliasStep = false;
  const steps: ResolvedModelResult[] = [];
  const seenModelIds = new Set<string>();

  for (const part of rawParts) {
    const parsedPart = parseModelSlugModifiers(part);
    zdr = zdr || parsedPart.modifiers.zdr;
    fast = fast || parsedPart.modifiers.fast;
    fallback = fallback || parsedPart.modifiers.fallback;
    neverStop = neverStop || parsedPart.modifiers.neverStop;
    redact = redact || parsedPart.modifiers.redact;
    compact = compact || parsedPart.modifiers.compact;
    online = online || parsedPart.modifiers.online;
    cache = cache || parsedPart.modifiers.cache;

    const resolved = resolveModelOrAlias(parsedPart.baseModelId);
    if (!resolved) {
      return {
        raw: trimmed,
        steps,
        modelIds: steps.map((s) => s.resolvedModelId),
        modifiers: { zdr, fast, fallback, neverStop, redact, compact, online, cache },
        hasAliasStep,
        invalidStep: part,
      };
    }

    if (resolved.alias) {
      hasAliasStep = true;
    }

    if (!seenModelIds.has(resolved.resolvedModelId)) {
      seenModelIds.add(resolved.resolvedModelId);
      steps.push(resolved);
    }
  }

  return {
    raw: trimmed,
    steps,
    modelIds: steps.map((s) => s.resolvedModelId),
    modifiers: { zdr, fast, fallback, neverStop, redact, compact, online, cache },
    hasAliasStep,
  };
}

/** Alias of `parseInlineModelChain` for consumers importing `parseModelChain`. */
export const parseModelChain = parseInlineModelChain;

/**
 * Tier 1 — 12 live-verified 1-Click OpenRouter Free PKCE (`:free`, zero card, zero KYC) models.
 * Every route strictly enforces `requiresUserCredential: true` (Zero-Operator-AI-Spend) and
 * recurring `$0.00` quotas across all failover providers.
 */
export const ELITE_MODELS: readonly WiresealModel[] = (
  [
    {
      id: 'z-ai/glm-5.3:free',
      name: 'GLM-5.3 (753B MoE)',
      family: 'glm-5',
      bestFor: 'Coding Flagship',
      category: 'coding',
      scores: { reasoning: 90, coding: 95, speed: 74 },
      typicalTokPerSec: 88,
      accessMode: 'openrouter-free',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.8, output: 2.4 },
      contextLength: 1_048_576,
      maxOutputTokens: 943_718,
      license: 'MIT',
      releasedAt: '2026-08-18',
      popularityRank: 8,
      isFeaturedTop: true,
      isElite: true,
      isFlagship: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-logs-no-train',
      probeTrack: 'track-b-behavioral',
      description:
        'Flagship MIT-licensed 753B MoE software engineering and agentic coding model with 1M context, 943K max output, and 3-provider failover across OpenRouter :free, Runcrate, and Waterfall.',
      routes: [
        {
          provider: 'openrouter',
          upstreamModelId: 'z-ai/glm-5.3:free',
          zeroKyc: true,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 1,
        },
        {
          provider: 'runcrate',
          upstreamModelId: 'zai-org/GLM-5.3',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 2,
        },
        {
          provider: 'waterfall',
          upstreamModelId: 'glm-5.3-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 3,
        },
      ],
    },
    {
      id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      name: 'Nemotron 3 Ultra (550B)',
      family: 'nemotron-3',
      bestFor: 'Complex Reasoning',
      category: 'reasoning',
      scores: { reasoning: 96, coding: 89, speed: 68 },
      typicalTokPerSec: 90,
      accessMode: 'openrouter-free',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.9, output: 2.7 },
      contextLength: 1_000_000,
      maxOutputTokens: 65_536,
      license: 'OpenMDW-1.1',
      releasedAt: '2026-06-04',
      popularityRank: 12,
      isFeaturedTop: true,
      isElite: true,
      isFlagship: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-trains',
      probeTrack: 'track-b-behavioral',
      description:
        'Frontier 550B-A55B hybrid Transformer-Mamba reasoning powerhouse with 1M context and recurring $0 failover across OpenRouter, Requesty, NVIDIA NIM, Waterfall, LLMTR, BlockRun, and LLM.kiwi.',
      routes: [
        {
          provider: 'openrouter',
          upstreamModelId: 'nvidia/nemotron-3-ultra-550b-a55b:free',
          zeroKyc: true,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 1,
        },
        {
          provider: 'requesty',
          upstreamModelId: 'nvidia/nemotron-3-ultra-550b-a55b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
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
          provider: 'waterfall',
          upstreamModelId: 'nemotron-3-ultra-550b-a55b-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 4,
        },
        {
          provider: 'llmtr',
          upstreamModelId: 'nvidia/nemotron-3-ultra-550b-a55b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 5,
        },
        {
          provider: 'blockrun',
          upstreamModelId: 'nvidia/nemotron-3-ultra-550b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 6,
        },
        {
          provider: 'llm-kiwi',
          upstreamModelId: 'nemotron-3-ultra',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 7,
        },
      ],
    },
    {
      id: 'nvidia/nemotron-3.5-super-vl:free',
      name: 'Nemotron 3.5 Super VL (120B)',
      family: 'nemotron-3.5',
      bestFor: '6-Pool Images & Video',
      category: 'vision',
      scores: { reasoning: 86, coding: 82, speed: 84 },
      typicalTokPerSec: 132,
      accessMode: 'openrouter-free',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.35, output: 1.05 },
      contextLength: 1_000_000,
      maxOutputTokens: 131_072,
      license: 'OpenMDW-1.1',
      releasedAt: '2026-10-15',
      popularityRank: 25,
      isFeaturedTop: true,
      isElite: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image', 'video'],
      privacyPolicy: 'upstream-trains',
      probeTrack: 'track-b-behavioral',
      description:
        '120B-A12B hybrid Mamba-2/MoE Vision-Language model with 1M context for documents, GUI screenshots, and video understanding across 6 pools: OpenRouter, NVIDIA NIM, Kilo Gateway, Waterfall, LLMTR, and BlockRun.',
      routes: [
        {
          provider: 'openrouter',
          upstreamModelId: 'nvidia/nemotron-3.5-super-vl:free',
          zeroKyc: true,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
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
        {
          provider: 'waterfall',
          upstreamModelId: 'nemotron-3.5-super-vl-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 4,
        },
        {
          provider: 'llmtr',
          upstreamModelId: 'nvidia/nemotron-3.5-super-vl-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 5,
        },
        {
          provider: 'blockrun',
          upstreamModelId: 'nvidia/nemotron-3-super-120b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 6,
        },
      ],
    },
    {
      id: 'google/gemma-4-31b-it:free',
      name: 'Gemma 4 31B',
      family: 'gemma-4',
      bestFor: '6-Pool Vision',
      category: 'vision',
      scores: { reasoning: 83, coding: 81, speed: 86 },
      typicalTokPerSec: 140,
      accessMode: 'openrouter-free',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.15, output: 0.45 },
      contextLength: 262_144,
      maxOutputTokens: 32_768,
      license: 'Apache-2.0',
      releasedAt: '2026-04-02',
      popularityRank: 26,
      isFeaturedTop: true,
      isElite: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image', 'video'],
      privacyPolicy: 'zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Apache-2.0 dense 31B multimodal all-rounder with native thinking, text, image, and video understanding over 256K context and 6-provider failover across OpenRouter, CLōD (ZDR), Requesty, Google AI Studio, AMD Token Factory, and Waterfall.',
      routes: [
        {
          provider: 'openrouter',
          upstreamModelId: 'google/gemma-4-31b-it:free',
          zeroKyc: true,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 1,
        },
        {
          provider: 'clod',
          upstreamModelId: 'clod/gemma-4-31b-it',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'zdr',
          priority: 2,
        },
        {
          provider: 'requesty',
          upstreamModelId: 'google/gemma-4-31b-it',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 3,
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
          priority: 4,
        },
        {
          provider: 'amd-token-factory',
          upstreamModelId: 'Gemma-4-31B',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'amd-rocm-optin',
          priority: 5,
        },
        {
          provider: 'waterfall',
          upstreamModelId: 'gemma-4-31b-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 6,
        },
        {
          provider: 'runcrate',
          upstreamModelId: 'google/gemma-4-31B-it',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 7,
        },
      ],
    },
    {
      id: 'nvidia/nemotron-3.5-lightning:free',
      name: 'Nemotron 3.5 Lightning (30B)',
      family: 'nemotron-3.5',
      bestFor: '7-Pool 1M Subagent',
      category: 'fast',
      scores: { reasoning: 80, coding: 80, speed: 97 },
      typicalTokPerSec: 265,
      accessMode: 'openrouter-free',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.1, output: 0.3 },
      contextLength: 1_000_000,
      maxOutputTokens: 65_536,
      license: 'OpenMDW-1.1',
      releasedAt: '2026-08-11',
      popularityRank: 28,
      isFeaturedTop: true,
      isElite: true,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-logs-no-train',
      probeTrack: 'track-b-behavioral',
      description:
        'Ultra-fast 30B-A3B MoE agentic model with 1M context and 7-provider recurring $0 failover across OpenRouter, Requesty, BazaarLink, NVIDIA NIM, Kilo Gateway, Plugsky, and BlockRun.',
      routes: [
        {
          provider: 'openrouter',
          upstreamModelId: 'nvidia/nemotron-3.5-lightning:free',
          zeroKyc: true,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 1,
        },
        {
          provider: 'requesty',
          upstreamModelId: 'nvidia/nemotron-3.5-lightning-30b-a3b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 2,
        },
        {
          provider: 'bazaarlink',
          upstreamModelId: 'nvidia/nemotron-3.5-lightning-free:free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 3,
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
          priority: 4,
        },
        {
          provider: 'kilo-gateway',
          upstreamModelId: 'nvidia/nemotron-3.5-lightning:free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 5,
        },
        {
          provider: 'plugsky',
          upstreamModelId: 'plugsky-micro',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 6,
        },
        {
          provider: 'blockrun',
          upstreamModelId: 'nvidia/nemotron-3.5-lightning',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 7,
        },
        {
          provider: 'waterfall',
          upstreamModelId: 'nemotron-3.5-lightning-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 8,
        },
      ],
    },
    {
      id: 'google/gemma-4-26b-a4b-it:free',
      name: 'Gemma 4 26B MoE',
      family: 'gemma-4',
      bestFor: '6-Pool Fast Vision',
      category: 'fast',
      scores: { reasoning: 79, coding: 78, speed: 94 },
      typicalTokPerSec: 215,
      accessMode: 'openrouter-free',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.1, output: 0.3 },
      contextLength: 262_144,
      maxOutputTokens: 32_768,
      license: 'Apache-2.0',
      releasedAt: '2026-04-02',
      popularityRank: 31,
      isFeaturedTop: true,
      isElite: true,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image', 'video'],
      privacyPolicy: 'zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Apache-2.0 sparse 26B-A4B MoE multimodal model over 256K context with 6-provider failover across OpenRouter, Vaaya (ZDR), Cloudflare Workers AI (ZDR), Google AI Studio, Routeway, and Waterfall.',
      routes: [
        {
          provider: 'openrouter',
          upstreamModelId: 'google/gemma-4-26b-a4b-it:free',
          zeroKyc: true,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 1,
        },
        {
          provider: 'vaaya',
          upstreamModelId: 'google/gemma-4-26b-a4b-it:free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'zdr',
          priority: 2,
        },
        {
          provider: 'cloudflare-workers-ai',
          upstreamModelId: '@cf/google/gemma-4-26b-a4b-it',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'zdr',
          priority: 3,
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
          priority: 4,
        },
        {
          provider: 'routeway',
          upstreamModelId: 'gemma-4-26b-a4b-it-luminous:free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 5,
        },
        {
          provider: 'waterfall',
          upstreamModelId: 'gemma-4-26b-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 6,
        },
        {
          provider: 'synap402',
          upstreamModelId: 'gemma-4-26b-a4b-it',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'zdr',
          priority: 7,
        },
        {
          provider: 'runcrate',
          upstreamModelId: 'google/gemma-4-26B-A4B-it',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 8,
        },
      ],
    },
    {
      id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      name: 'Nemotron 3 Nano Omni (30B)',
      family: 'nemotron-3',
      bestFor: '8-Pool Omni A/V',
      category: 'vision',
      scores: { reasoning: 79, coding: 75, speed: 93 },
      typicalTokPerSec: 220,
      accessMode: 'openrouter-free',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.1, output: 0.3 },
      contextLength: 262_144,
      maxOutputTokens: 65_536,
      license: 'OpenMDW-1.1',
      releasedAt: '2026-04-28',
      popularityRank: 33,
      isFeaturedTop: true,
      isElite: true,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image', 'audio', 'video'],
      privacyPolicy: 'zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Full omni-modal 30B-A3B perception and reasoning model accepting text, image, audio, and video over 256K context with 8-provider failover across OpenRouter, TokenRouter (ZDR), Requesty, NVIDIA NIM, Kilo Gateway, BlockRun, Waterfall, and Plugsky (plugsky-lite text+image free tier).',
      routes: [
        {
          provider: 'openrouter',
          upstreamModelId: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
          zeroKyc: true,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 1,
        },
        {
          provider: 'tokenrouter',
          upstreamModelId: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'zdr',
          priority: 2,
        },
        {
          provider: 'requesty',
          upstreamModelId: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 3,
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
          priority: 4,
        },
        {
          provider: 'kilo-gateway',
          upstreamModelId: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 5,
        },
        {
          provider: 'blockrun',
          upstreamModelId: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 6,
        },
        {
          provider: 'waterfall',
          upstreamModelId: 'nemotron-3-nano-omni-30b-a3b-reasoning-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 7,
        },
        {
          provider: 'plugsky',
          upstreamModelId: 'plugsky-lite',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 8,
        },
      ],
    },
    {
      id: 'prime-intellect/intellect-4:free',
      name: 'INTELLECT-4 (284B MoE)',
      family: 'intellect-4',
      bestFor: 'Deep Reasoning',
      category: 'reasoning',
      scores: { reasoning: 94, coding: 92, speed: 78 },
      typicalTokPerSec: 95,
      accessMode: 'openrouter-free',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.4, output: 1.6 },
      contextLength: 1_048_576,
      maxOutputTokens: 131_072,
      license: 'MIT',
      releasedAt: '2026-12-19',
      popularityRank: 35,
      isFeaturedTop: false,
      isElite: true,
      isFlagship: true,
      supportsLogprobs: true,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-trains',
      probeTrack: 'track-a-logprob',
      description:
        '284B MoE (13B active) post-trained on DeepSeek-V4-Flash-Base with 1M context, agentic reasoning, tool calling, and native Track-A logprobs across OpenRouter, Kilo Gateway, and Waterfall.',
      routes: [
        {
          provider: 'openrouter',
          upstreamModelId: 'prime-intellect/intellect-4:free',
          zeroKyc: true,
          requiresUserCredential: true,
          supportsLogprobs: true,
          probeTrack: 'track-a-logprob',
          privacyPolicy: 'upstream-trains',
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
        {
          provider: 'waterfall',
          upstreamModelId: 'intellect-4-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 3,
        },
      ],
    },
    {
      id: 'recursive/flint-v1.1:free',
      name: 'Recursive Flint 1.1',
      family: 'flint-1',
      bestFor: '40B Open Coder',
      category: 'coding',
      scores: { reasoning: 84, coding: 89, speed: 93 },
      typicalTokPerSec: 195,
      accessMode: 'openrouter-free',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.15, output: 0.6 },
      contextLength: 262_144,
      maxOutputTokens: 65_536,
      license: 'Apache-2.0',
      releasedAt: '2026-12-02',
      popularityRank: 41,
      isFeaturedTop: false,
      isElite: true,
      isSubagent: true,
      supportsLogprobs: true,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-trains',
      probeTrack: 'track-a-logprob',
      description:
        'Apache-2.0 40B-A2.5B open coding specialist with 256K context, native Track-A logprob verification, and failover across OpenRouter, Kilo Gateway, and Waterfall.',
      routes: [
        {
          provider: 'openrouter',
          upstreamModelId: 'recursive/flint-v1.1:free',
          zeroKyc: true,
          requiresUserCredential: true,
          supportsLogprobs: true,
          probeTrack: 'track-a-logprob',
          privacyPolicy: 'upstream-trains',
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
        {
          provider: 'waterfall',
          upstreamModelId: 'flint-v1.1-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 3,
        },
      ],
    },
    {
      id: 'scaledown/toolcall:free',
      name: 'ScaleDown Toolcall',
      family: 'scaledown',
      bestFor: '1M Subagent Tools',
      category: 'fast',
      scores: { reasoning: 84, coding: 88, speed: 95 },
      typicalTokPerSec: 240,
      accessMode: 'openrouter-free',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.15, output: 0.45 },
      contextLength: 1_000_000,
      maxOutputTokens: 131_072,
      license: 'Proprietary',
      releasedAt: '2026-12-01',
      popularityRank: 42,
      isFeaturedTop: false,
      isElite: true,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-trains',
      probeTrack: 'track-b-behavioral',
      description:
        'Purpose-built Dec 2026 1M-context tool-calling and agent execution specialist with dual $0 failover across OpenRouter and Kilo Gateway.',
      routes: [
        {
          provider: 'openrouter',
          upstreamModelId: 'scaledown/toolcall:free',
          zeroKyc: true,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 1,
        },
        {
          provider: 'kilo-gateway',
          upstreamModelId: 'scaledown/toolcall:free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 2,
        },
        {
          provider: 'waterfall',
          upstreamModelId: 'toolcall-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 3,
        },
      ],
    },
    {
      id: 'particle-ai/particle-1:free',
      name: 'Particle-1 (Agentic Code)',
      family: 'particle-1',
      bestFor: '1M Agentic Code',
      category: 'fast',
      scores: { reasoning: 83, coding: 88, speed: 95 },
      typicalTokPerSec: 250,
      accessMode: 'openrouter-free',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.15, output: 0.6 },
      contextLength: 1_048_576,
      maxOutputTokens: 943_718,
      license: 'Proprietary',
      releasedAt: '2026-12-16',
      popularityRank: 44,
      isFeaturedTop: false,
      isElite: true,
      isSubagent: true,
      supportsLogprobs: true,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'upstream-trains',
      probeTrack: 'track-a-logprob',
      description:
        'Live Dec 2026 1M-context multimodal agentic coding model (943K max output, vision, native Track-A logprobs) with dual $0 failover across OpenRouter and Kilo Gateway.',
      routes: [
        {
          provider: 'openrouter',
          upstreamModelId: 'particle-ai/particle-1:free',
          zeroKyc: true,
          requiresUserCredential: true,
          supportsLogprobs: true,
          probeTrack: 'track-a-logprob',
          privacyPolicy: 'upstream-trains',
          priority: 1,
        },
        {
          provider: 'kilo-gateway',
          upstreamModelId: 'particle-ai/particle-1:free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 2,
        },
        {
          provider: 'waterfall',
          upstreamModelId: 'particle-1-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 3,
        },
      ],
    },
    {
      id: 'liquid/lfm-3-1.7b:free',
      name: 'Liquid LFM-3 1.7B',
      family: 'lfm-3',
      bestFor: 'Micro Subagent',
      category: 'fast',
      scores: { reasoning: 74, coding: 76, speed: 99 },
      typicalTokPerSec: 380,
      accessMode: 'openrouter-free',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.03, output: 0.1 },
      contextLength: 262_144,
      maxOutputTokens: 8_192,
      license: 'LFM-Open-1.0',
      releasedAt: '2026-11-06',
      popularityRank: 46,
      isFeaturedTop: false,
      isElite: true,
      isSubagent: true,
      supportsLogprobs: true,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-trains',
      probeTrack: 'track-a-logprob',
      description:
        'Ultra-compact Nov 2026 Liquid Foundation Model (1.7B, 256K context, native Track-A logprobs) built for massive parallel extraction, summarization, and micro-subagents.',
      routes: [
        {
          provider: 'openrouter',
          upstreamModelId: 'liquid/lfm-3-1.7b:free',
          zeroKyc: true,
          requiresUserCredential: true,
          supportsLogprobs: true,
          probeTrack: 'track-a-logprob',
          privacyPolicy: 'upstream-trains',
          priority: 1,
        },
        {
          provider: 'kilo-gateway',
          upstreamModelId: 'liquid/lfm-3-1.7b:free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 2,
        },
        {
          provider: 'waterfall',
          upstreamModelId: 'lfm-3-1.7b-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 3,
        },
        {
          provider: 'llmtr',
          upstreamModelId: 'liquid/lfm3-1.7b-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 4,
        },
      ],
    },
  ] satisfies readonly WiresealModel[]
)
  .slice()
  .sort((a, b) => a.popularityRank - b.popularityRank);

/**
 * Tier 2 — Recurring free BYOK, OAuth and zero-signup cloud models.
 * User-supplied credentials only, never pooled, never operator-owned, with explicit privacyPolicy & complianceGate.
 */
export const OPTIONAL_BYOK_MODELS: readonly WiresealModel[] = (
  [
    {
      id: 'google/gemini-helium',
      name: 'Gemini Helium',
      family: 'gemini-helium',
      bestFor: '#1 Frontier Omni 1M',
      category: 'vision',
      scores: { reasoning: 95, coding: 93, speed: 91 },
      typicalTokPerSec: 180,
      accessMode: 'free-byok',
      resetSchedule: 'Midnight PT',
      estimatedListPricePer1M: { input: 1.25, output: 5.0 },
      contextLength: 1_048_576,
      maxOutputTokens: 65_536,
      license: 'Proprietary',
      releasedAt: '2026-12-18',
      popularityRank: 1,
      isFeaturedTop: true,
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
        'Google #1 frontier recurring $0 omni-modal reasoning flagship with 1M unified context across text, image, video, and audio via Google AI Studio Free BYOK.',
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
      id: 'openai/gpt-6.2-sol',
      name: 'GPT-6.2 Sol',
      family: 'gpt-6',
      bestFor: '1M Frontier GPT-6',
      category: 'reasoning',
      scores: { reasoning: 98, coding: 97, speed: 84 },
      typicalTokPerSec: 120,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 2.0, output: 10.0 },
      contextLength: 1_048_576,
      maxOutputTokens: 131_072,
      license: 'Proprietary',
      releasedAt: '2026-11-18',
      popularityRank: 2,
      isFeaturedTop: true,
      isElite: false,
      isFlagship: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'upstream-trains',
      complianceGate: 'data-sale-optin',
      probeTrack: 'track-b-behavioral',
      description:
        'Frontier 1M-context multimodal GPT-6.2 Sol reasoning flagship routed at $0 via CoArena Free BYOK (explicit data-sale-optin: CoArena logs & licenses prompts/replies in datasets; never send private data).',
      routes: [
        {
          provider: 'coarena',
          upstreamModelId: 'gpt-6-2-sol',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'data-sale-optin',
          priority: 1,
        },
      ],
    },
    {
      id: 'thinkingmachines/inkling-2-small',
      name: 'Inkling 2 Small (594B MoE)',
      family: 'inkling-2',
      bestFor: '2-Pool 1M Flagship',
      category: 'reasoning',
      scores: { reasoning: 96, coding: 95, speed: 78 },
      typicalTokPerSec: 115,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.75, output: 3.0 },
      contextLength: 1_048_576,
      maxOutputTokens: 943_718,
      license: 'Proprietary (Free NIM)',
      releasedAt: '2026-11-09',
      popularityRank: 3,
      isFeaturedTop: true,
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
        'Thinking Machines 594B MoE (18B active) multimodal reasoning and coding flagship with 1M context, 943K max output, and 2-provider failover across NVIDIA NIM and BlockRun.',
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
        {
          provider: 'blockrun',
          upstreamModelId: 'thinkingmachines/inkling-2-small',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 2,
        },
      ],
    },
    {
      id: 'moonshotai/kimi-k3.1-pro',
      name: 'Kimi K3.1 Pro (2.8T MoE)',
      family: 'kimi-k3',
      bestFor: '#1 Open Weights',
      category: 'reasoning',
      scores: { reasoning: 97, coding: 96, speed: 72 },
      typicalTokPerSec: 85,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.9, output: 3.0 },
      contextLength: 1_048_576,
      maxOutputTokens: 131_072,
      license: 'Modified-MIT',
      releasedAt: '2026-10-23',
      popularityRank: 4,
      isFeaturedTop: true,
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
        '#1 open-weights model globally (2.8T MoE, 1M context, vision + tools) with 2-provider recurring $0 failover across NVIDIA NIM and ModelScope Free BYOK.',
      routes: [
        {
          provider: 'nvidia-nim',
          upstreamModelId: 'moonshotai/kimi-k3.1-pro',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'nim-non-commercial',
          priority: 1,
        },
        {
          provider: 'modelscope',
          upstreamModelId: 'moonshotai/Kimi-K3.1-Pro',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'modelscope-cn-kyc',
          priority: 2,
        },
      ],
    },
    {
      id: 'openai/gpt-6.1-sol',
      name: 'GPT-6.1 Sol',
      family: 'gpt-6',
      bestFor: '1M Reasoning GPT-6',
      category: 'reasoning',
      scores: { reasoning: 96, coding: 95, speed: 86 },
      typicalTokPerSec: 130,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 2.0, output: 10.0 },
      contextLength: 1_048_576,
      maxOutputTokens: 131_072,
      license: 'Proprietary',
      releasedAt: '2026-09-15',
      popularityRank: 5,
      isFeaturedTop: true,
      isElite: false,
      isFlagship: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'upstream-trains',
      complianceGate: 'data-sale-optin',
      probeTrack: 'track-b-behavioral',
      description:
        '1M-context multimodal GPT-6.1 Sol reasoning flagship routed at $0 via CoArena Free BYOK (explicit data-sale-optin: never send private data).',
      routes: [
        {
          provider: 'coarena',
          upstreamModelId: 'gpt-6-1-sol',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'data-sale-optin',
          priority: 1,
        },
      ],
    },
    {
      id: 'deepseek/deepseek-v4-pro',
      name: 'DeepSeek V4 Pro 0813',
      family: 'deepseek-v4',
      bestFor: '2-Pool Pro Reasoning',
      category: 'reasoning',
      scores: { reasoning: 96, coding: 95, speed: 78 },
      typicalTokPerSec: 95,
      accessMode: 'free-byok',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.55, output: 2.2 },
      contextLength: 1_000_000,
      maxOutputTokens: 131_072,
      license: 'MIT',
      releasedAt: '2026-08-13',
      popularityRank: 6,
      isFeaturedTop: true,
      isElite: false,
      isFlagship: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-logs-no-train',
      complianceGate: 'modelscope-cn-kyc',
      probeTrack: 'track-b-behavioral',
      description:
        'MIT-licensed DeepSeek V4 Pro (0813 GA) flagship reasoning and engineering model with 1M context via ModelScope Inference BYOK (500 req/day).',
      routes: [
        {
          provider: 'modelscope',
          upstreamModelId: 'deepseek-ai/DeepSeek-V4-Pro-0813',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'modelscope-cn-kyc',
          priority: 1,
        },
        {
          provider: 'runcrate',
          upstreamModelId: 'deepseek-ai/DeepSeek-V4-Pro',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 2,
        },
      ],
    },
    {
      id: 'deepseek/deepseek-v4.1-flash-1214',
      name: 'DeepSeek V4.1 Flash 1214',
      family: 'deepseek-v4',
      bestFor: '9-Pool SWE MoE',
      category: 'coding',
      scores: { reasoning: 93, coding: 96, speed: 92 },
      typicalTokPerSec: 185,
      accessMode: 'free-byok',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.3, output: 1.2 },
      contextLength: 1_000_000,
      maxOutputTokens: 131_072,
      license: 'MIT',
      releasedAt: '2026-12-14',
      popularityRank: 7,
      isFeaturedTop: true,
      isElite: false,
      isFlagship: true,
      isSubagent: true,
      supportsLogprobs: true,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'zdr',
      probeTrack: 'track-a-logprob',
      description:
        'Latest Dec 14, 2026 552B MoE DeepSeek V4.1 Flash checkpoint with 1M context and 9-provider recurring $0 failover across Munito (EU ZDR), TokenRouter (ZDR), OrcaRouter (1-Click OAuth), DL.new (10M/wk), TokenHarbor, Runcrate, Zro, AMD Token Factory, and ModelScope (Track-A logprobs).',
      routes: [
        {
          provider: 'munito',
          upstreamModelId: 'deepseek-ai/deepseek-v4.1-flash-1214',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'zdr',
          priority: 1,
        },
        {
          provider: 'tokenrouter',
          upstreamModelId: 'deepseek/deepseek-v4.1-flash-1214-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'zdr',
          priority: 2,
        },
        {
          provider: 'orcarouter',
          upstreamModelId: 'deepseek/deepseek-v4.1-flash-1214-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 3,
        },
        {
          provider: 'dl-new',
          upstreamModelId: 'deepseek/deepseek-v4.1-flash-1214',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 4,
        },
        {
          provider: 'tokenharbor',
          upstreamModelId: 'deepseek-v4.1-flash:free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'prompt-archive-non-zdr',
          priority: 5,
        },
        {
          provider: 'runcrate',
          upstreamModelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 6,
        },
        {
          provider: 'zro',
          upstreamModelId: 'deepseek-v4.1-flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'free-tier-non-zdr',
          priority: 7,
        },
        {
          provider: 'amd-token-factory',
          upstreamModelId: 'DeepSeek-V4.1-Flash-1214',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'amd-rocm-optin',
          priority: 8,
        },
        {
          provider: 'modelscope',
          upstreamModelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: true,
          probeTrack: 'track-a-logprob',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'modelscope-cn-kyc',
          priority: 9,
        },
        {
          provider: 'malibu',
          upstreamModelId: 'deepseek-v4.1-flash-1214-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'decentralized-miner-non-zdr',
          priority: 10,
        },
      ],
    },
    {
      id: 'openai/gpt-6.1-terra',
      name: 'GPT-6.1 Terra',
      family: 'gpt-6',
      bestFor: '1M Coding GPT-6',
      category: 'coding',
      scores: { reasoning: 92, coding: 95, speed: 89 },
      typicalTokPerSec: 155,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 1.0, output: 5.0 },
      contextLength: 1_048_576,
      maxOutputTokens: 131_072,
      license: 'Proprietary',
      releasedAt: '2026-09-15',
      popularityRank: 9,
      isFeaturedTop: true,
      isElite: false,
      isFlagship: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'upstream-trains',
      complianceGate: 'data-sale-optin',
      probeTrack: 'track-b-behavioral',
      description:
        '1M-context multimodal GPT-6.1 Terra coding flagship routed at $0 via CoArena Free BYOK (explicit data-sale-optin: never send private data).',
      routes: [
        {
          provider: 'coarena',
          upstreamModelId: 'gpt-6-1-terra',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'data-sale-optin',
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
      resetSchedule: 'Midnight PT',
      estimatedListPricePer1M: { input: 0.5, output: 2.0 },
      contextLength: 1_048_576,
      maxOutputTokens: 65_536,
      license: 'Proprietary',
      releasedAt: '2026-11-12',
      popularityRank: 10,
      isFeaturedTop: true,
      isElite: false,
      isFlagship: true,
      isSubagent: true,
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
      id: 'cohere/command-a-plus-05-2026',
      name: 'Cohere Command A+ (218B MoE)',
      family: 'command-a',
      bestFor: '218B Apache-2.0',
      category: 'reasoning',
      scores: { reasoning: 91, coding: 90, speed: 80 },
      typicalTokPerSec: 105,
      accessMode: 'free-byok',
      resetSchedule: 'Monthly Reset',
      estimatedListPricePer1M: { input: 0.6, output: 2.0 },
      contextLength: 196_608,
      maxOutputTokens: 65_536,
      license: 'Apache-2.0',
      releasedAt: '2026-05-20',
      popularityRank: 11,
      isFeaturedTop: true,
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
        'Apache-2.0 218B MoE (25B active) multilingual reasoning and vision flagship with 192K context and 64K output via Cohere Trial Free BYOK (1,000 req/mo recurring).',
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
      id: 'qwen/qwen3.5-397b-a17b',
      name: 'Qwen3.5 397B-A17B',
      family: 'qwen3.5',
      bestFor: '2-Pool 397B Open MoE',
      category: 'reasoning',
      scores: { reasoning: 91, coding: 90, speed: 82 },
      typicalTokPerSec: 115,
      accessMode: 'free-byok',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.4, output: 1.6 },
      contextLength: 262_144,
      maxOutputTokens: 81_920,
      license: 'Apache-2.0',
      releasedAt: '2026-02-16',
      popularityRank: 13,
      isFeaturedTop: true,
      isElite: false,
      isFlagship: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'upstream-logs-no-train',
      complianceGate: 'modelscope-cn-kyc',
      probeTrack: 'track-b-behavioral',
      description:
        'Apache-2.0 flagship 397B-A17B multimodal MoE reasoning and multilingual powerhouse via ModelScope Inference BYOK.',
      routes: [
        {
          provider: 'modelscope',
          upstreamModelId: 'Qwen/Qwen3.5-397B-A17B',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'modelscope-cn-kyc',
          priority: 1,
        },
        {
          provider: 'runcrate',
          upstreamModelId: 'Qwen/Qwen3.5-397B-A17B',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 2,
        },
      ],
    },
    {
      id: 'qwen/qwen4-35b-a3b',
      name: 'Qwen4 35B-A3B',
      family: 'qwen4',
      bestFor: '6-Pool Multilingual',
      category: 'fast',
      scores: { reasoning: 86, coding: 88, speed: 95 },
      typicalTokPerSec: 230,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.15, output: 0.6 },
      contextLength: 1_048_576,
      maxOutputTokens: 65_536,
      license: 'Apache-2.0',
      releasedAt: '2026-12-04',
      popularityRank: 14,
      isFeaturedTop: true,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'zdr',
      complianceGate: 'nim-non-commercial',
      probeTrack: 'track-b-behavioral',
      description:
        'Qwen4 hybrid-attention sparse MoE (35B total / 3B active, 1M context, vision) with 6-provider failover across NVIDIA NIM, Kitani (Bittensor SN132), Harvard FreeInference, AI Horde, AMD Token Factory, and ModelScope.',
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
        {
          provider: 'freeinference',
          upstreamModelId: 'qwen4-35b-a3b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'harvard-research-logging',
          priority: 2,
        },
        {
          provider: 'kitani',
          upstreamModelId: 'qwen/qwen4-35b-a3b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'decentralized-miner-non-zdr',
          priority: 3,
        },
        {
          provider: 'aihorde',
          upstreamModelId: 'Qwen/Qwen4-35B-A3B',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'volunteer-gpu-non-zdr',
          priority: 4,
        },
        {
          provider: 'amd-token-factory',
          upstreamModelId: 'Qwen4-35B-A3B',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'amd-rocm-optin',
          priority: 5,
        },
        {
          provider: 'modelscope',
          upstreamModelId: 'Qwen/Qwen4-35B-A3B',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'modelscope-cn-kyc',
          priority: 6,
        },
        {
          provider: 'synap402',
          upstreamModelId: 'qwen/qwen4-35b-a3b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'zdr',
          priority: 7,
        },
      ],
    },
    {
      id: 'cohere/north-mini-code-1.0',
      name: 'Cohere North Mini Code',
      family: 'north-code',
      bestFor: '500 RPM Open Coder',
      category: 'coding',
      scores: { reasoning: 85, coding: 91, speed: 94 },
      typicalTokPerSec: 220,
      accessMode: 'free-byok',
      resetSchedule: 'Monthly Reset',
      estimatedListPricePer1M: { input: 0.15, output: 0.6 },
      contextLength: 262_144,
      maxOutputTokens: 65_536,
      license: 'Apache-2.0',
      releasedAt: '2026-06-15',
      popularityRank: 15,
      isFeaturedTop: true,
      isElite: false,
      isFlagship: true,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-trains',
      complianceGate: 'cohere-non-commercial',
      probeTrack: 'track-b-behavioral',
      description:
        'Apache-2.0 30B-A3B MoE coding specialist with 256K context running at $0 up to 500 RPM via Cohere Trial Free BYOK.',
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
    {
      id: 'poolside/laguna-xs-2.1',
      name: 'Poolside Laguna XS 2.1',
      family: 'laguna-2',
      bestFor: '2-Pool SWE 33B',
      category: 'coding',
      scores: { reasoning: 86, coding: 92, speed: 92 },
      typicalTokPerSec: 195,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.2, output: 0.8 },
      contextLength: 262_144,
      maxOutputTokens: 65_536,
      license: 'OpenMDW-1.1',
      releasedAt: '2026-07-02',
      popularityRank: 16,
      isFeaturedTop: true,
      isElite: false,
      isFlagship: true,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-trains',
      complianceGate: 'nim-non-commercial',
      probeTrack: 'track-b-behavioral',
      description:
        'Poolside 33B-A3B MoE agentic software engineering specialist with 256K context, interleaved reasoning, and 2-provider failover across NVIDIA NIM and BlockRun.',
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
        {
          provider: 'blockrun',
          upstreamModelId: 'poolside/laguna-xs-2.1',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 2,
        },
      ],
    },
    {
      id: 'minimax/minimax-m3',
      name: 'MiniMax M3',
      family: 'minimax-m3',
      bestFor: 'Multimodal Coding',
      category: 'coding',
      scores: { reasoning: 91, coding: 93, speed: 82 },
      typicalTokPerSec: 110,
      accessMode: 'free-byok',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.4, output: 1.6 },
      contextLength: 524_288,
      maxOutputTokens: 131_072,
      license: 'Modified-MIT',
      releasedAt: '2026-06-01',
      popularityRank: 17,
      isFeaturedTop: true,
      isElite: false,
      isFlagship: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'upstream-logs-no-train',
      complianceGate: 'modelscope-cn-kyc',
      probeTrack: 'track-b-behavioral',
      description:
        'MiniMax M3 flagship multimodal coding powerhouse with 512K context and free BYOK failover across ModelScope, Runcrate, and LLM.kiwi.',
      routes: [
        {
          provider: 'modelscope',
          upstreamModelId: 'MiniMax/MiniMax-M3',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'modelscope-cn-kyc',
          priority: 1,
        },
        {
          provider: 'runcrate',
          upstreamModelId: 'MiniMaxAI/MiniMax-M3',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 2,
        },
        {
          provider: 'llm-kiwi',
          upstreamModelId: 'minimax-m3',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 3,
        },
      ],
    },
    {
      id: 'deepseek/deepseek-v4.1-flash-1017',
      name: 'DeepSeek V4.1 Flash 1017',
      family: 'deepseek-v4',
      bestFor: '8-Pool SWE Agent',
      category: 'coding',
      scores: { reasoning: 91, coding: 94, speed: 94 },
      typicalTokPerSec: 249,
      accessMode: 'free-byok',
      resetSchedule: '18:30 UTC',
      estimatedListPricePer1M: { input: 0.27, output: 1.1 },
      contextLength: 1_000_000,
      maxOutputTokens: 131_072,
      license: 'MIT',
      releasedAt: '2026-10-17',
      popularityRank: 18,
      isFeaturedTop: true,
      isElite: false,
      isFlagship: true,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'MIT-licensed DeepSeek V4.1 Flash (1017) with 1M context, vision, and 249 tok/s throughput across 8 recurring $0 pools: Vaaya (ZDR 200K TPD), Kado (1-Click OAuth 1,000 RPD / 2M TPD), BazaarLink (1-Click OAuth), Harvard FreeInference, LLMTR, Gonka Broker, ModelScope, and CoArena (dataset-licensing opt-in).',
      routes: [
        {
          provider: 'vaaya',
          upstreamModelId: 'deepseek/deepseek-v4.1-flash:free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'zdr',
          priority: 1,
        },
        {
          provider: 'kado',
          upstreamModelId: 'kado',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'ad-funded-non-zdr',
          priority: 2,
        },
        {
          provider: 'bazaarlink',
          upstreamModelId: 'deepseek/deepseek-flash-free:free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 3,
        },
        {
          provider: 'freeinference',
          upstreamModelId: 'deepseek-v4-flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'harvard-research-logging',
          priority: 4,
        },
        {
          provider: 'llmtr',
          upstreamModelId: 'evren/deepseek-v4.1-flash-tr',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 5,
        },
        {
          provider: 'gonka',
          upstreamModelId: 'deepseek-ai/DeepSeek-V4-Flash-0731',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'decentralized-miner-non-zdr',
          priority: 6,
        },
        {
          provider: 'modelscope',
          upstreamModelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'modelscope-cn-kyc',
          priority: 7,
        },
        {
          provider: 'coarena',
          upstreamModelId: 'deepseek-v4-1-flash-1017',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'data-sale-optin',
          priority: 8,
        },
        {
          provider: 'munito',
          upstreamModelId: 'deepseek-ai/deepseek-v4.1-flash-1017',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'zdr',
          priority: 9,
        },
        {
          provider: 'runcrate',
          upstreamModelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 10,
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
      resetSchedule: 'Midnight PT',
      estimatedListPricePer1M: { input: 0.3, output: 1.2 },
      contextLength: 1_048_576,
      maxOutputTokens: 65_536,
      license: 'Proprietary',
      releasedAt: '2026-09-02',
      popularityRank: 19,
      isFeaturedTop: true,
      isElite: false,
      isSubagent: true,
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
      id: 'google/gemini-3.6-flash',
      name: 'Gemini 3.6 Flash',
      family: 'gemini-3.6',
      bestFor: '5-Modal Computer Use',
      category: 'vision',
      scores: { reasoning: 88, coding: 88, speed: 94 },
      typicalTokPerSec: 210,
      accessMode: 'free-byok',
      resetSchedule: 'Midnight PT',
      estimatedListPricePer1M: { input: 0.2, output: 0.8 },
      contextLength: 1_048_576,
      maxOutputTokens: 65_536,
      license: 'Proprietary',
      releasedAt: '2026-07-15',
      popularityRank: 20,
      isFeaturedTop: true,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image', 'video', 'audio'],
      privacyPolicy: 'upstream-trains',
      complianceGate: 'google-geo',
      probeTrack: 'track-b-behavioral',
      description:
        '5-modal computer-use and multimodal Flash model with 1M context and 65K max output via Google AI Studio Free BYOK (separate daily quota pool).',
      routes: [
        {
          provider: 'google-ai-studio',
          upstreamModelId: 'gemini-3.6-flash',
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
      id: 'minimaxai/minimax-m3.1-flash',
      name: 'MiniMax M3.1 Flash (428B)',
      family: 'minimax-m3',
      bestFor: '3-Pool Computer Use',
      category: 'vision',
      scores: { reasoning: 90, coding: 92, speed: 88 },
      typicalTokPerSec: 145,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.3, output: 1.2 },
      contextLength: 1_048_576,
      maxOutputTokens: 131_072,
      license: 'Modified-MIT',
      releasedAt: '2026-10-19',
      popularityRank: 21,
      isFeaturedTop: true,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image', 'video'],
      privacyPolicy: 'upstream-logs-no-train',
      complianceGate: 'nim-non-commercial',
      probeTrack: 'track-b-behavioral',
      description:
        '428B MoE computer-use and video/image agent with 1M context and 2-provider failover across NVIDIA NIM and BlockRun.',
      routes: [
        {
          provider: 'nvidia-nim',
          upstreamModelId: 'minimaxai/minimax-m3.1-flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'nim-non-commercial',
          priority: 1,
        },
        {
          provider: 'blockrun',
          upstreamModelId: 'nvidia/minimax-m3.1-flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 2,
        },
        {
          provider: 'runcrate',
          upstreamModelId: 'MiniMaxAI/minimax-m3-1-flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 3,
        },
      ],
    },
    {
      id: 'z-ai/glm-5.3-flash',
      name: 'GLM-5.3 Flash',
      family: 'glm-5',
      bestFor: '7-Pool Rapid Code',
      category: 'fast',
      scores: { reasoning: 87, coding: 90, speed: 92 },
      typicalTokPerSec: 152,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.2, output: 0.8 },
      contextLength: 1_000_000,
      maxOutputTokens: 131_072,
      license: 'MIT',
      releasedAt: '2026-08-26',
      popularityRank: 22,
      isFeaturedTop: true,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'zdr',
      complianceGate: 'nim-non-commercial',
      probeTrack: 'track-b-behavioral',
      description:
        'High-speed 1M-context multimodal GLM-5.3 Flash with 7-provider recurring $0 failover across NVIDIA NIM, OrcaRouter, Harvard FreeInference, AMD Token Factory, Runcrate, Gonka Broker, and Malibu.',
      routes: [
        {
          provider: 'nvidia-nim',
          upstreamModelId: 'z-ai/glm-5.3-flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'nim-non-commercial',
          priority: 1,
        },
        {
          provider: 'orcarouter',
          upstreamModelId: 'z-ai/glm-5.3-flash-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 2,
        },
        {
          provider: 'freeinference',
          upstreamModelId: 'glm-5.3-flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'harvard-research-logging',
          priority: 3,
        },
        {
          provider: 'amd-token-factory',
          upstreamModelId: 'GLM-5.3-Flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'amd-rocm-optin',
          priority: 4,
        },
        {
          provider: 'runcrate',
          upstreamModelId: 'zai-org/GLM-5.3-Flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 5,
        },
        {
          provider: 'gonka',
          upstreamModelId: 'zai-org/GLM-5.3-Flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'decentralized-miner-non-zdr',
          priority: 6,
        },
        {
          provider: 'malibu',
          upstreamModelId: 'glm-5.3-flash-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'decentralized-miner-non-zdr',
          priority: 7,
        },
        {
          provider: 'munito',
          upstreamModelId: 'zai-org/glm-5.3-flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'zdr',
          priority: 8,
        },
      ],
    },
    {
      id: 'thinkingmachines/inkling-2-mini',
      name: 'Inkling 2 Mini (26B)',
      family: 'inkling-2',
      bestFor: '3-Pool Vision Subagent (EU ZDR)',
      category: 'fast',
      scores: { reasoning: 84, coding: 85, speed: 95 },
      typicalTokPerSec: 240,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.12, output: 0.45 },
      contextLength: 1_048_576,
      maxOutputTokens: 65_536,
      license: 'Proprietary (Free NIM)',
      releasedAt: '2026-11-21',
      popularityRank: 23,
      isFeaturedTop: true,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'zdr',
      complianceGate: 'nim-non-commercial',
      probeTrack: 'track-b-behavioral',
      description:
        'Thinking Machines 26B/3.4B looped-transformer multimodal subagent with 1M context, 65K max output, and 2-provider failover across NVIDIA NIM and LLMTR.',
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
        {
          provider: 'llmtr',
          upstreamModelId: 'thinkingmachines/inkling-2-mini-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 2,
        },
        {
          provider: 'munito',
          upstreamModelId: 'thinkingmachines/inkling-2-mini',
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
      id: 'openai/gpt-6-luna',
      name: 'GPT-6 Luna',
      family: 'gpt-6',
      bestFor: '2-Pool 1M Fast GPT-6',
      category: 'fast',
      scores: { reasoning: 86, coding: 87, speed: 95 },
      typicalTokPerSec: 230,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.1, output: 0.5 },
      contextLength: 1_048_576,
      maxOutputTokens: 131_072,
      license: 'Proprietary',
      releasedAt: '2026-08-12',
      popularityRank: 24,
      isFeaturedTop: true,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'upstream-logs-no-train',
      complianceGate: 'data-sale-optin',
      probeTrack: 'track-b-behavioral',
      description:
        'Fast 1M-context multimodal GPT-6 Luna subagent model routed at $0 via CoArena Free BYOK (explicit data-sale-optin: never send private data).',
      routes: [
        {
          provider: 'coarena',
          upstreamModelId: 'gpt-6-luna',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'data-sale-optin',
          priority: 1,
        },
        {
          provider: 'malibu',
          upstreamModelId: 'gpt-6-luna-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'decentralized-miner-non-zdr',
          priority: 2,
        },
      ],
    },
    {
      id: 'qwen/qwen3.8-27b',
      name: 'Qwen3.8 27B',
      family: 'qwen3.8',
      bestFor: 'Fast Vision and Code',
      category: 'vision',
      scores: { reasoning: 85, coding: 86, speed: 97 },
      typicalTokPerSec: 450,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.15, output: 0.45 },
      contextLength: 131_072,
      maxOutputTokens: 16_384,
      license: 'Apache-2.0',
      releasedAt: '2026-08-14',
      popularityRank: 27,
      isFeaturedTop: true,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Apache-2.0 Qwen3.8 27B vision and code model accelerated to ~450 tok/s with 6-provider failover across Groq LPU, Cloudflare Workers AI (ZDR), Synap402 (US ZDR), AMD Token Factory, LLMTR, and ModelScope.',
      routes: [
        {
          provider: 'groq',
          upstreamModelId: 'qwen/qwen3.8-27b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          priority: 1,
        },
        {
          provider: 'cloudflare-workers-ai',
          upstreamModelId: '@cf/qwen/qwen3.8-27b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'zdr',
          priority: 2,
        },
        {
          provider: 'synap402',
          upstreamModelId: 'qwen3-coder-30b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'zdr',
          priority: 3,
        },
        {
          provider: 'amd-token-factory',
          upstreamModelId: 'Qwen3.8-27B',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'amd-rocm-optin',
          priority: 4,
        },
        {
          provider: 'llmtr',
          upstreamModelId: 'heabsy/qwen3.8-27b-heabsy-free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 5,
        },
        {
          provider: 'modelscope',
          upstreamModelId: 'Qwen/Qwen3.8-27B',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'modelscope-cn-kyc',
          priority: 6,
        },
        {
          provider: 'runcrate',
          upstreamModelId: 'Qwen/Qwen3.8-27B',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 7,
        },
      ],
    },
    {
      id: 'qwen/qwen3.8-flash-next',
      name: 'Qwen3.8 Flash Next',
      family: 'qwen3.8',
      bestFor: '4-Pool Fast Subagent',
      category: 'fast',
      scores: { reasoning: 83, coding: 85, speed: 96 },
      typicalTokPerSec: 260,
      accessMode: 'free-byok',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.08, output: 0.25 },
      contextLength: 262_144,
      maxOutputTokens: 32_768,
      license: 'Apache-2.0',
      releasedAt: '2026-08-26',
      popularityRank: 29,
      isFeaturedTop: true,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-logs-no-train',
      complianceGate: 'upstream-free-non-zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'High-speed Aug 2026 Qwen3.8 Flash Next worker model tuned for high-volume subagent loops with 4-provider failover across Runcrate, LLMTR, AI Horde, and ModelScope.',
      routes: [
        {
          provider: 'runcrate',
          upstreamModelId: 'Qwen/Qwen3.8-Flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 1,
        },
        {
          provider: 'llmtr',
          upstreamModelId: 'evren/qwen3.8-flash-next',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 2,
        },
        {
          provider: 'aihorde',
          upstreamModelId: 'Qwen/Qwen3.8-Flash-Next',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'volunteer-gpu-non-zdr',
          priority: 3,
        },
        {
          provider: 'modelscope',
          upstreamModelId: 'Qwen/Qwen3.8-Flash-Next',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'modelscope-cn-kyc',
          priority: 4,
        },
      ],
    },
    {
      id: 'google/gemini-3.5-flash-lite',
      name: 'Gemini 3.5 Flash Lite',
      family: 'gemini-3.5',
      bestFor: '1M Ultra-Fast Lite',
      category: 'fast',
      scores: { reasoning: 81, coding: 80, speed: 98 },
      typicalTokPerSec: 290,
      accessMode: 'free-byok',
      resetSchedule: 'Midnight PT',
      estimatedListPricePer1M: { input: 0.08, output: 0.3 },
      contextLength: 1_048_576,
      maxOutputTokens: 65_536,
      license: 'Proprietary',
      releasedAt: '2026-07-15',
      popularityRank: 30,
      isFeaturedTop: true,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image', 'video', 'audio'],
      privacyPolicy: 'upstream-trains',
      complianceGate: 'google-geo',
      probeTrack: 'track-b-behavioral',
      description:
        'High-volume 1M-context multimodal Flash Lite worker tuned for ultra-fast subagent loops on Google AI Studio Free BYOK.',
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
      id: 'nvidia/nemotron-3.5-bolt-e4b',
      name: 'Nemotron 3.5 Bolt E4B',
      family: 'nemotron-3.5',
      bestFor: '2-Pool Edge Subagent',
      category: 'fast',
      scores: { reasoning: 78, coding: 79, speed: 98 },
      typicalTokPerSec: 340,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.04, output: 0.12 },
      contextLength: 131_072,
      maxOutputTokens: 16_384,
      license: 'OpenMDW-1.1',
      releasedAt: '2026-10-15',
      popularityRank: 32,
      isFeaturedTop: true,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-trains',
      complianceGate: 'nim-non-commercial',
      probeTrack: 'track-b-behavioral',
      description:
        'Ultra-fast edge-class NVIDIA Nemotron 3.5 Bolt E4B worker for high-volume subagent extraction and tool loops across NVIDIA NIM and BlockRun.',
      routes: [
        {
          provider: 'nvidia-nim',
          upstreamModelId: 'nvidia/nemotron-3.5-bolt-e4b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'nim-non-commercial',
          priority: 1,
        },
        {
          provider: 'blockrun',
          upstreamModelId: 'nvidia/nemotron-3.5-bolt',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 2,
        },
      ],
    },
    {
      id: 'reflection/beam-contributor',
      name: 'Reflection Beam 1.0 (501B)',
      family: 'beam-1',
      bestFor: '2-Pool 501B MoE',
      category: 'coding',
      scores: { reasoning: 93, coding: 94, speed: 78 },
      typicalTokPerSec: 85,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.6, output: 1.8 },
      contextLength: 1_000_000,
      maxOutputTokens: 131_072,
      license: 'Apache-2.0',
      releasedAt: '2026-12-01',
      popularityRank: 34,
      isFeaturedTop: false,
      isElite: false,
      isFlagship: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-trains',
      probeTrack: 'track-b-behavioral',
      description:
        'Reflection 501B-A23B coding and reasoning MoE with 1M context and 2-provider recurring $0 failover across Kilo Gateway and BazaarLink.',
      routes: [
        {
          provider: 'kilo-gateway',
          upstreamModelId: 'reflection/beam-contributor',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 1,
        },
        {
          provider: 'bazaarlink',
          upstreamModelId: 'reflection/beam-contributor:free',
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
      id: 'stepfun-ai/step-5-preview',
      name: 'Step-5 Preview (600B MoE)',
      family: 'step-5',
      bestFor: '3-Pool Enterprise SWE',
      category: 'coding',
      scores: { reasoning: 92, coding: 93, speed: 74 },
      typicalTokPerSec: 82,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.7, output: 2.1 },
      contextLength: 1_000_000,
      maxOutputTokens: 131_072,
      license: 'Apache-2.0',
      releasedAt: '2026-09-20',
      popularityRank: 36,
      isFeaturedTop: false,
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
        '600B MoE enterprise software engineering and video-capable multimodal model with 1M context across NVIDIA NIM, BlockRun, and ModelScope.',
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
        {
          provider: 'blockrun',
          upstreamModelId: 'stepfun/step-5-preview',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 2,
        },
        {
          provider: 'modelscope',
          upstreamModelId: 'stepfun-ai/Step-5-Preview',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'modelscope-cn-kyc',
          priority: 3,
        },
      ],
    },
    {
      id: 'merkium/neptune-1.1',
      name: 'Merkium Neptune 1.1 (780B)',
      family: 'merkium',
      bestFor: 'EU ZDR Cyber/Code',
      category: 'coding',
      scores: { reasoning: 92, coding: 94, speed: 78 },
      typicalTokPerSec: 95,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.65, output: 2.2 },
      contextLength: 262_144,
      maxOutputTokens: 65_536,
      license: 'Proprietary (EU ZDR)',
      releasedAt: '2026-12-15',
      popularityRank: 37,
      isFeaturedTop: false,
      isElite: false,
      isFlagship: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Independent EU lab 780B/20B MoE security and software engineering specialist with 256K context running at 30 RPM strict ZDR via Merkium Free BYOK.',
      routes: [
        {
          provider: 'merkium',
          upstreamModelId: 'neptune-1.1',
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
      id: 'merkium/charon-1.2',
      name: 'Merkium Charon 1.2 (120B)',
      family: 'merkium',
      bestFor: '1M EU ZDR MoE',
      category: 'reasoning',
      scores: { reasoning: 90, coding: 88, speed: 84 },
      typicalTokPerSec: 125,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.35, output: 1.4 },
      contextLength: 1_048_576,
      maxOutputTokens: 65_536,
      license: 'Proprietary (EU ZDR)',
      releasedAt: '2026-12-10',
      popularityRank: 38,
      isFeaturedTop: false,
      isElite: false,
      isFlagship: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Independent EU lab 120B MoE long-context reasoning flagship with 1M context running at 30 RPM strict ZDR via Merkium Free BYOK.',
      routes: [
        {
          provider: 'merkium',
          upstreamModelId: 'charon-1.2',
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
      id: 'xiaomi/mimo-v2.6-flash:free',
      name: 'Xiaomi MiMo v2.6 Flash',
      family: 'mimo-2',
      bestFor: '2-Pool 256K Fast Coder',
      category: 'fast',
      scores: { reasoning: 87, coding: 90, speed: 94 },
      typicalTokPerSec: 225,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.12, output: 0.48 },
      contextLength: 262_144,
      maxOutputTokens: 65_536,
      license: 'Apache-2.0',
      releasedAt: '2026-10-28',
      popularityRank: 39,
      isFeaturedTop: false,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-logs-no-train',
      complianceGate: 'prompt-archive-non-zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Apache-2.0 256K-context Xiaomi MiMo v2.6 Flash fast coding subagent routed at 60 RPM via TokenHarbor rolling 7-day :free pool (opt-in prompt archive).',
      routes: [
        {
          provider: 'tokenharbor',
          upstreamModelId: 'mimo-v2.6-flash:free',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'prompt-archive-non-zdr',
          priority: 1,
        },
        {
          provider: 'runcrate',
          upstreamModelId: 'XiaomiMiMo/MiMo-V2.6-Flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 2,
        },
      ],
    },
    {
      id: 'tencent/hy4-flash',
      name: 'Tencent HY4 Flash',
      family: 'hy4',
      bestFor: '512K ZDR Worker',
      category: 'fast',
      scores: { reasoning: 85, coding: 88, speed: 93 },
      typicalTokPerSec: 185,
      accessMode: 'free-byok',
      resetSchedule: '00:00 CST',
      estimatedListPricePer1M: { input: 0.15, output: 0.6 },
      contextLength: 524_288,
      maxOutputTokens: 65_536,
      license: 'Tencent-Community',
      releasedAt: '2026-11-16',
      popularityRank: 40,
      isFeaturedTop: false,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'upstream-logs-no-train',
      complianceGate: 'amd-rocm-optin',
      probeTrack: 'track-b-behavioral',
      description:
        'Nov 2026 high-throughput 512K multimodal coding subagent worker routed at $0 via official AMD Token Factory ROCm daily points (2-day rolling retention, no training, non-ZDR).',
      routes: [
        {
          provider: 'amd-token-factory',
          upstreamModelId: 'Hy4-flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'amd-rocm-optin',
          priority: 1,
        },
      ],
    },
    {
      id: 'upstage/solar-mini-4-5-free',
      name: 'Upstage Solar Mini 4.5',
      family: 'solar-4.5',
      bestFor: '2-Pool 512K Worker',
      category: 'fast',
      scores: { reasoning: 83, coding: 84, speed: 94 },
      typicalTokPerSec: 210,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.1, output: 0.3 },
      contextLength: 524_288,
      maxOutputTokens: 65_536,
      license: 'Proprietary',
      releasedAt: '2026-11-24',
      popularityRank: 43,
      isFeaturedTop: false,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Fresh Nov 2026 Upstage Solar Mini 4.5 subagent workhorse with 512K context and 2-provider recurring $0 failover across Kilo Gateway and Nous Research Portal (ZDR).',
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
        {
          provider: 'nous-portal',
          upstreamModelId: 'upstage/solar-mini-4-5:free',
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
      id: 'opentyphoon/typhoon-v2.5-30b-a3b',
      name: 'Typhoon v2.5 30B-A3B',
      family: 'typhoon',
      bestFor: '200 RPM Multilingual',
      category: 'fast',
      scores: { reasoning: 82, coding: 81, speed: 95 },
      typicalTokPerSec: 235,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.1, output: 0.35 },
      contextLength: 131_072,
      maxOutputTokens: 32_768,
      license: 'Apache-2.0',
      releasedAt: '2026-07-20',
      popularityRank: 45,
      isFeaturedTop: false,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-trains',
      complianceGate: 'research-data-non-zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Apache-2.0 30B-A3B multilingual fast MoE from SCB 10X Bank Research Lab with 128K context and 200 RPM free tier via OpenTyphoon BYOK (research data logging).',
      routes: [
        {
          provider: 'opentyphoon',
          upstreamModelId: 'typhoon-v2.5-30b-a3b-instruct',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'research-data-non-zdr',
          priority: 1,
        },
      ],
    },
    {
      id: 'stealth/glyph-cluster',
      name: 'Stealth Glyph Cluster',
      family: 'glyph-cluster',
      bestFor: '2-Pool 256K Reasoning',
      category: 'reasoning',
      scores: { reasoning: 89, coding: 88, speed: 85 },
      typicalTokPerSec: 125,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.3, output: 1.2 },
      contextLength: 256_000,
      maxOutputTokens: 256_000,
      license: 'Proprietary (Free Cloaked)',
      releasedAt: '2026-12-06',
      popularityRank: 47,
      isFeaturedTop: false,
      isElite: false,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-trains',
      probeTrack: 'track-b-behavioral',
      description:
        'Late-2026 256K-context reasoning and tool-calling model with 2-provider recurring $0 failover across 1-Click Kilo Gateway and BazaarLink (opt-in upstream training).',
      routes: [
        {
          provider: 'kilo-gateway',
          upstreamModelId: 'stealth/glyph-cluster',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          priority: 1,
        },
        {
          provider: 'bazaarlink',
          upstreamModelId: 'stealth/glyph-cluster:free',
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
      id: 'qwen/qwen3.7-flash:free',
      name: 'Qwen3.7 Flash',
      family: 'qwen3.7',
      bestFor: '1M Multimodal Flash',
      category: 'fast',
      scores: { reasoning: 85, coding: 86, speed: 95 },
      typicalTokPerSec: 230,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.1, output: 0.4 },
      contextLength: 1_000_000,
      maxOutputTokens: 65_536,
      license: 'Apache-2.0',
      releasedAt: '2026-12-24',
      popularityRank: 48,
      isFeaturedTop: false,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image', 'video'],
      privacyPolicy: 'upstream-trains',
      probeTrack: 'track-b-behavioral',
      description:
        'Late-2026 Apache-2.0 Qwen3.7 Flash multimodal subagent accepting text, image, and video over a 1,000,000-token context window at $0 via 1-Click BazaarLink.',
      routes: [
        {
          provider: 'bazaarlink',
          upstreamModelId: 'qwen/qwen3.7-flash:free',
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
      id: 'google/gemma-4-e4b',
      name: 'Gemma 4 E4B',
      family: 'gemma-4',
      bestFor: '2-Pool Edge Vision',
      category: 'fast',
      scores: { reasoning: 76, coding: 75, speed: 97 },
      typicalTokPerSec: 290,
      accessMode: 'free-byok',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.04, output: 0.12 },
      contextLength: 131_072,
      maxOutputTokens: 16_384,
      license: 'Apache-2.0',
      releasedAt: '2026-04-02',
      popularityRank: 49,
      isFeaturedTop: false,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image', 'video'],
      privacyPolicy: 'upstream-logs-no-train',
      complianceGate: 'upstream-free-non-zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Apache-2.0 Gemma 4 E4B multimodal edge subagent (128K context, tools, vision) with 2-provider $0 failover across Inpherio Free Grid (25 RPD / 20K TPD) and AI Horde zero-signup cloud.',
      routes: [
        {
          provider: 'inpherio',
          upstreamModelId: 'gemma4:e4b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 1,
        },
        {
          provider: 'aihorde',
          upstreamModelId: 'koboldcpp/gemma-4-E4B-it',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'volunteer-gpu-non-zdr',
          priority: 2,
        },
      ],
    },
    {
      id: 'qwen/qwen3.5-2b',
      name: 'Qwen3.5 2B',
      family: 'qwen3.5',
      bestFor: '256K Micro Vision',
      category: 'fast',
      scores: { reasoning: 75, coding: 74, speed: 98 },
      typicalTokPerSec: 320,
      accessMode: 'free-byok',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.03, output: 0.09 },
      contextLength: 262_144,
      maxOutputTokens: 16_384,
      license: 'Apache-2.0',
      releasedAt: '2026-03-02',
      popularityRank: 50,
      isFeaturedTop: false,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'upstream-logs-no-train',
      complianceGate: 'upstream-free-non-zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Apache-2.0 Qwen3.5 2B compact multimodal reasoning and tool-calling subagent (256K context) on Inpherio Free Grid (25 RPD / 20K TPD, verified email + 2FA, zero card).',
      routes: [
        {
          provider: 'inpherio',
          upstreamModelId: 'qwen3.5:2b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 1,
        },
      ],
    },
    {
      id: 'paddlepaddle/paddleocr-vl-1.5',
      name: 'PaddleOCR-VL 1.5',
      family: 'paddleocr',
      bestFor: '111-Lang Vision OCR',
      category: 'vision',
      scores: { reasoning: 82, coding: 76, speed: 94 },
      typicalTokPerSec: 220,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.05, output: 0.15 },
      contextLength: 32_768,
      maxOutputTokens: 8_192,
      license: 'Apache-2.0',
      releasedAt: '2026-01-29',
      popularityRank: 51,
      isFeaturedTop: false,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: false,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'upstream-trains',
      complianceGate: 'upstream-free-non-zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Apache-2.0 Jan 2026 PaddleOCR-VL 1.5 multimodal document-parsing and OCR VLM supporting 111 languages at permanent ¥0 / $0.00 via opt-in regional SiliconFlow CN Free BYOK.',
      routes: [
        {
          provider: 'siliconflow',
          upstreamModelId: 'PaddlePaddle/PaddleOCR-VL-1.5',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'upstream-free-non-zdr',
          priority: 1,
        },
      ],
    },
    {
      id: 'z-ai/glm-4.7-flash',
      name: 'GLM-4.7-Flash',
      family: 'glm-4',
      bestFor: 'Agentic Coding',
      category: 'coding',
      scores: { reasoning: 84, coding: 86, speed: 88 },
      typicalTokPerSec: 80,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.07, output: 0.4 },
      contextLength: 200_000,
      maxOutputTokens: 128_000,
      license: 'MIT',
      releasedAt: '2026-01-19',
      popularityRank: 52,
      isFeaturedTop: false,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-trains',
      complianceGate: 'z-ai-regional-non-zdr',
      probeTrack: 'track-b-behavioral',
      description:
        '30B-A3B mixture-of-experts model for coding and tool use with 200K context on the Z AI permanent free tier.',
      routes: [
        {
          provider: 'z-ai',
          upstreamModelId: 'GLM-4.7-Flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'z-ai-regional-non-zdr',
          priority: 1,
        },
        {
          provider: 'modelscope',
          upstreamModelId: 'ZhipuAI/GLM-4.7-Flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'modelscope-cn-kyc',
          priority: 2,
        },
      ],
    },
    {
      id: 'z-ai/glm-4.6v-flash',
      name: 'GLM-4.6V-Flash',
      family: 'glm-4',
      bestFor: 'Visual Reasoning',
      category: 'vision',
      scores: { reasoning: 78, coding: 74, speed: 90 },
      typicalTokPerSec: 90,
      accessMode: 'free-byok',
      resetSchedule: 'Rolling 24h',
      estimatedListPricePer1M: { input: 0.04, output: 0.4 },
      contextLength: 128_000,
      maxOutputTokens: 32_768,
      license: 'MIT',
      releasedAt: '2025-12-08',
      popularityRank: 53,
      isFeaturedTop: false,
      isElite: false,
      isSubagent: true,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'upstream-trains',
      complianceGate: 'z-ai-regional-non-zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Vision model for image understanding and tool use with 128K context on the Z AI permanent free tier.',
      routes: [
        {
          provider: 'z-ai',
          upstreamModelId: 'GLM-4.6V-Flash',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-trains',
          complianceGate: 'z-ai-regional-non-zdr',
          priority: 1,
        },
      ],
    },
    {
      id: 'meta/muse-glimmer-30b',
      name: 'Meta Muse Glimmer 30B',
      family: 'muse-glimmer',
      bestFor: '2-Pool Vision Reasoning (US ZDR)',
      category: 'vision',
      scores: { reasoning: 89, coding: 87, speed: 88 },
      typicalTokPerSec: 95,
      accessMode: 'free-byok',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.24, output: 1.1 },
      contextLength: 131_072,
      maxOutputTokens: 32_768,
      license: 'Apache-2.0',
      releasedAt: '2026-10-31',
      popularityRank: 54,
      isFeaturedTop: false,
      isElite: false,
      isSubagent: false,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Meta open-weight 30B multimodal reasoning model with native vision understanding, tool calling, and 2-pool failover across Synap402 US ZDR and Runcrate free tier.',
      routes: [
        {
          provider: 'synap402',
          upstreamModelId: 'meta/muse-glimmer-30b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'zdr',
          priority: 1,
        },
        {
          provider: 'runcrate',
          upstreamModelId: 'meta-models/Muse-Glimmer-30B',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 2,
        },
      ],
    },
    {
      id: 'meta/muse-spark-open',
      name: 'Meta Muse Spark Open',
      family: 'muse-spark',
      bestFor: '1M Open Frontier Reasoning',
      category: 'reasoning',
      scores: { reasoning: 93, coding: 91, speed: 78 },
      typicalTokPerSec: 65,
      accessMode: 'free-byok',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 1.25, output: 4.25 },
      contextLength: 1_048_576,
      maxOutputTokens: 65_536,
      license: 'Apache-2.0',
      releasedAt: '2026-10-15',
      popularityRank: 55,
      isFeaturedTop: false,
      isElite: false,
      isSubagent: false,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: true,
      inputModalities: ['text', 'image'],
      privacyPolicy: 'upstream-logs-no-train',
      complianceGate: 'upstream-free-non-zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Meta open-weight frontier reasoning and coding model with 1M context window available through the weekly zero-card Runcrate workspace allowance.',
      routes: [
        {
          provider: 'runcrate',
          upstreamModelId: 'meta-llama/muse-spark-open',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 1,
        },
      ],
    },
    {
      id: 'mistralai/devstral-2-123b',
      name: 'Mistral Devstral 2 123B',
      family: 'devstral-2',
      bestFor: 'Agentic Repo Coding',
      category: 'coding',
      scores: { reasoning: 88, coding: 93, speed: 80 },
      typicalTokPerSec: 75,
      accessMode: 'free-byok',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.4, output: 2.0 },
      contextLength: 262_144,
      maxOutputTokens: 65_536,
      license: 'Apache-2.0',
      releasedAt: '2026-05-12',
      popularityRank: 56,
      isFeaturedTop: false,
      isElite: false,
      isSubagent: false,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-logs-no-train',
      complianceGate: 'upstream-free-non-zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Mistral 123B agentic software engineering model built for multi-file codebase navigation, patches, and tool execution with 256K context.',
      routes: [
        {
          provider: 'runcrate',
          upstreamModelId: 'mistralai/devstral-2-123b',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 1,
        },
      ],
    },
    {
      id: 'xiaomi/mimo-v2.6-pro',
      name: 'Xiaomi MiMo V2.6 Pro',
      family: 'mimo-v2',
      bestFor: '1M Frontier Coding & Reasoning',
      category: 'coding',
      scores: { reasoning: 91, coding: 92, speed: 84 },
      typicalTokPerSec: 85,
      accessMode: 'free-byok',
      resetSchedule: '00:00 UTC',
      estimatedListPricePer1M: { input: 0.3, output: 1.2 },
      contextLength: 1_048_576,
      maxOutputTokens: 65_536,
      license: 'MIT',
      releasedAt: '2026-10-05',
      popularityRank: 57,
      isFeaturedTop: false,
      isElite: false,
      isSubagent: false,
      supportsLogprobs: false,
      supportsTools: true,
      supportsVision: false,
      inputModalities: ['text'],
      privacyPolicy: 'upstream-logs-no-train',
      complianceGate: 'upstream-free-non-zdr',
      probeTrack: 'track-b-behavioral',
      description:
        'Xiaomi flagship 1M-context coding and reasoning model available through the recurring zero-card Runcrate workspace allowance.',
      routes: [
        {
          provider: 'runcrate',
          upstreamModelId: 'XiaomiMiMo/MiMo-V2.6-Pro',
          zeroKyc: false,
          requiresUserCredential: true,
          supportsLogprobs: false,
          probeTrack: 'track-b-behavioral',
          privacyPolicy: 'upstream-logs-no-train',
          complianceGate: 'upstream-free-non-zdr',
          priority: 1,
        },
      ],
    },
  ] satisfies readonly WiresealModel[]
)
  .slice()
  .sort((a, b) => a.popularityRank - b.popularityRank);

/** Recurring free LLMs ranked by popularity. Decision models live in MEDIA_MODELS. */
export const ALL_MODELS: readonly WiresealModel[] = [
  ...ELITE_MODELS,
  ...OPTIONAL_BYOK_MODELS,
].sort((a, b) => a.popularityRank - b.popularityRank);

/** Semantic alias of ALL_MODELS for V2/V2.5 consumers. */
export const CURATED_MODELS: readonly CuratedModel[] = ALL_MODELS;

/** Featured 33 models across 11 major AI labs (`popularityRank` 1..33). */
export const FEATURED_TOP_MODELS: readonly WiresealModel[] = ALL_MODELS.filter(
  (m) => m.isFeaturedTop,
);

/** Remaining 13 specialist AI lab models (`popularityRank` 34..46). */
export const SPECIALIST_EXTRA_MODELS: readonly WiresealModel[] = ALL_MODELS.filter(
  (m) => !m.isFeaturedTop,
);

/**
 * Curated 1-click starter combo failover ladders referencing strictly valid 100% $0.00 recurring `ALL_MODELS` IDs.
 * Users can install any template into their routing presets with one click (`wireseal/combo/<slug>`).
 */
export const STARTER_COMBO_TEMPLATES: readonly StarterComboTemplate[] = [
  {
    slug: 'endless-flagship',
    name: 'Endless Flagship',
    description:
      'Frontier 2026 recurring $0 reasoning failover ladder spanning Google Gemini Helium, Inkling 2 Small, Kimi K3.1 Pro, DeepSeek V4 Pro, NVIDIA Nemotron Ultra, Cohere Command A+, and GLM-5.3.',
    zdrOnly: false,
    steps: [
      { modelId: 'google/gemini-helium' },
      { modelId: 'thinkingmachines/inkling-2-small' },
      { modelId: 'moonshotai/kimi-k3.1-pro' },
      { modelId: 'deepseek/deepseek-v4-pro' },
      { modelId: 'nvidia/nemotron-3-ultra-550b-a55b:free' },
      { modelId: 'cohere/command-a-plus-05-2026' },
      { modelId: 'z-ai/glm-5.3:free' },
    ],
  },
  {
    slug: 'endless-coding',
    name: 'Endless Coding',
    description:
      'High-throughput 2026 SWE & agentic coding ladder stepping from GLM-5.3, Kimi K3.1 Pro, and DeepSeek V4.1 Flash through Cohere North Mini Code, Poolside Laguna XS, and Qwen4.',
    zdrOnly: false,
    steps: [
      { modelId: 'z-ai/glm-5.3:free' },
      { modelId: 'moonshotai/kimi-k3.1-pro' },
      { modelId: 'deepseek/deepseek-v4.1-flash-1214' },
      { modelId: 'cohere/north-mini-code-1.0' },
      { modelId: 'poolside/laguna-xs-2.1' },
      { modelId: 'deepseek/deepseek-v4.1-flash-1017' },
      { modelId: 'qwen/qwen4-35b-a3b' },
    ],
  },
  {
    slug: 'subagent-swarm',
    name: 'Subagent Swarm',
    description:
      'High-throughput 2026 subagent & tool-calling failover chain built for parallel agent loops across ScaleDown, Nemotron Lightning, Gemini 3.8/3.5 Flash, GLM-5.3 Flash, Inkling 2 Mini, and Liquid LFM-3.',
    zdrOnly: false,
    steps: [
      { modelId: 'scaledown/toolcall:free' },
      { modelId: 'nvidia/nemotron-3.5-lightning:free' },
      { modelId: 'google/gemini-3.8-flash' },
      { modelId: 'google/gemini-3.5-flash-lite' },
      { modelId: 'z-ai/glm-5.3-flash' },
      { modelId: 'thinkingmachines/inkling-2-mini' },
      { modelId: 'liquid/lfm-3-1.7b:free' },
    ],
  },
  {
    slug: 'strict-zdr',
    name: 'Strict ZDR Pool',
    description: 'Failover restricted to recurring free routes with strict zero data retention.',
    zdrOnly: true,
    steps: [
      { modelId: 'z-ai/glm-5.3-flash' },
      { modelId: 'deepseek/deepseek-v4.1-flash-1017' },
      { modelId: 'google/gemma-4-31b-it:free' },
      { modelId: 'qwen/qwen3.8-27b' },
    ],
  },
] as const;

/**
 * Curated semantic aliases targeting active live-verified 2026 100% $0.00 recurring Wireseal models.
 * Fallbacks are ONLY used when caller explicitly sets `X-Wireseal-Allow-Fallback: true`.
 */
export const SEMANTIC_ALIASES: readonly SemanticAlias[] = [
  {
    id: 'wireseal/never-stop',
    targetModelId: 'google/gemini-helium',
    fallbackModelIds: [
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'z-ai/glm-5.3:free',
      'thinkingmachines/inkling-2-small',
      'moonshotai/kimi-k3.1-pro',
      'deepseek/deepseek-v4.1-flash-1214',
      'cohere/command-a-plus-05-2026',
      'google/gemma-4-31b-it:free',
    ],
    category: 'reasoning',
    description:
      'Never-Stop Mode 8-model 100% $0.00 recurring cross-provider flagship cascade with automatic 402/429 failover, trivial-turn single-pool offloading, and Ed25519 receipt attestation.',
  },
  {
    id: 'wireseal/auto',
    targetModelId: 'prime-intellect/intellect-4:free',
    fallbackModelIds: [
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'z-ai/glm-5.3:free',
      'google/gemma-4-31b-it:free',
    ],
    category: 'reasoning',
    description:
      'Smart default alias resolving to INTELLECT-4 (284B MoE) with opt-in live :free fallbacks.',
  },
  {
    id: 'wireseal/auto-code',
    targetModelId: 'z-ai/glm-5.3:free',
    fallbackModelIds: [
      'moonshotai/kimi-k3.1-pro',
      'deepseek/deepseek-v4.1-flash-1214',
      'cohere/north-mini-code-1.0',
      'poolside/laguna-xs-2.1',
      'particle-ai/particle-1:free',
      'prime-intellect/intellect-4:free',
    ],
    category: 'coding',
    description:
      'Coding-focused complexity router resolving to GLM-5.3 (753B MoE) with adaptive SWE tier routing and recurring $0 coding fallbacks.',
  },
  {
    id: 'wireseal/flagship',
    targetModelId: 'google/gemini-helium',
    fallbackModelIds: [
      'thinkingmachines/inkling-2-small',
      'z-ai/glm-5.3:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'moonshotai/kimi-k3.1-pro',
      'cohere/command-a-plus-05-2026',
    ],
    category: 'reasoning',
    description:
      'Flagship frontier reasoning & multimodal alias resolving to Google Gemini Helium with cross-provider recurring $0 flagship fallbacks.',
  },
  {
    id: 'wireseal/subagent',
    targetModelId: 'scaledown/toolcall:free',
    fallbackModelIds: [
      'google/gemini-3.8-flash',
      'google/gemini-3.5-flash-lite',
      'z-ai/glm-5.3-flash',
      'deepseek/deepseek-v4.1-flash-1017',
      'nvidia/nemotron-3.5-lightning:free',
      'particle-ai/particle-1:free',
      'qwen/qwen3.8-27b',
      'thinkingmachines/inkling-2-mini',
    ],
    category: 'fast',
    description:
      'Dedicated 2026 subagent & tool-calling alias resolving to ScaleDown Toolcall (1M context) with multi-pool recurring $0 worker fallbacks.',
  },
  {
    id: 'wireseal/reasoning',
    targetModelId: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    fallbackModelIds: [
      'thinkingmachines/inkling-2-small',
      'prime-intellect/intellect-4:free',
      'cohere/command-a-plus-05-2026',
      'z-ai/glm-5.3:free',
    ],
    category: 'reasoning',
    description: 'Frontier deep-reasoning alias resolving to Nemotron 3 Ultra (550B).',
  },
  {
    id: 'wireseal/coding',
    targetModelId: 'z-ai/glm-5.3:free',
    fallbackModelIds: [
      'moonshotai/kimi-k3.1-pro',
      'deepseek/deepseek-v4.1-flash-1214',
      'cohere/north-mini-code-1.0',
      'poolside/laguna-xs-2.1',
      'particle-ai/particle-1:free',
      'prime-intellect/intellect-4:free',
    ],
    category: 'coding',
    description: 'Software engineering & tool-calling alias resolving to GLM-5.3 (753B MoE).',
  },
  {
    id: 'wireseal/vision',
    targetModelId: 'nvidia/nemotron-3.5-super-vl:free',
    fallbackModelIds: [
      'google/gemma-4-31b-it:free',
      'google/gemini-helium',
      'thinkingmachines/inkling-2-small',
      'google/gemini-3.6-flash',
    ],
    category: 'vision',
    description: 'Multimodal image & video alias resolving to Nemotron 3.5 Super VL (120B).',
  },
  {
    id: 'wireseal/fast',
    targetModelId: 'qwen/qwen3.8-27b',
    fallbackModelIds: [
      'google/gemini-3.8-flash',
      'google/gemini-3.5-flash-lite',
      'z-ai/glm-5.3-flash',
      'deepseek/deepseek-v4.1-flash-1017',
      'nvidia/nemotron-3.5-lightning:free',
      'particle-ai/particle-1:free',
      'thinkingmachines/inkling-2-mini',
    ],
    category: 'fast',
    description: 'Ultra-fast 450 tok/s LPU alias resolving to Qwen3.8 27B (Groq, Cloudflare and AMD).',
  },
] as const;

let _modelById: Map<string, WiresealModel> | null = null;
let _aliasById: Map<string, SemanticAlias> | null = null;

function getModelByIdMap(): Map<string, WiresealModel> {
  if (!_modelById) {
    _modelById = new Map<string, WiresealModel>(ALL_MODELS.map((m) => [m.id, m]));
    // A fixed shorthand, never a semantic alias that can select unrelated models.
    const deepseek = _modelById.get('deepseek/deepseek-v4.1-flash-1214');
    if (deepseek) _modelById.set('deepseek/deepseek-v4.1', deepseek);
  }
  return _modelById;
}

function getAliasByIdMap(): Map<string, SemanticAlias> {
  if (!_aliasById) {
    _aliasById = new Map<string, SemanticAlias>(SEMANTIC_ALIASES.map((a) => [a.id, a]));
  }
  return _aliasById;
}

export interface ResolvedModelResult {
  readonly requestedId: string;
  readonly resolvedModelId: string;
  readonly model: WiresealModel;
  readonly alias?: SemanticAlias;
  readonly modifiers?: ModelSlugModifiers;
}

export function getModelById(modelId: string): WiresealModel | undefined {
  return getModelByIdMap().get(modelId.trim());
}

export function getAliasById(aliasId: string): SemanticAlias | undefined {
  return getAliasByIdMap().get(aliasId.trim());
}

export function resolveModelOrAlias(modelOrAlias: string): ResolvedModelResult | null {
  const normalized = modelOrAlias.trim();
  if (!normalized) return null;

  const parsed = parseModelSlugModifiers(normalized);
  const lookupId = parsed.baseModelId;
  if (!lookupId) return null;

  const alias = getAliasByIdMap().get(lookupId);
  if (alias) {
    const target = getModelByIdMap().get(alias.targetModelId);
    if (!target) return null;
    return {
      requestedId: normalized,
      resolvedModelId: target.id,
      model: target,
      alias,
      ...(parsed.hasModifiers ? { modifiers: parsed.modifiers } : {}),
    };
  }

  const direct = getModelByIdMap().get(lookupId);
  if (!direct) return null;

  return {
    requestedId: normalized,
    resolvedModelId: direct.id,
    model: direct,
    ...(parsed.hasModifiers ? { modifiers: parsed.modifiers } : {}),
  };
}

export interface NeverStopChainOptions {
  /** When true, restrict fallback peers strictly to ZDR-capable models. */
  readonly zdrOnly?: boolean;
}

const NEVER_STOP_PEER_CHAIN_LENGTH = 4;
const OPT_IN_REGIONAL_PROVIDERS = new Set<UpstreamProviderId>([
  'modelscope',
  'amd-token-factory',
  'siliconflow',
  'z-ai',
]);

/**
 * Computes a deterministic 4-model ordered Never-Stop peer chain starting with `modelId`,
 * followed by the strongest peer models in the same category/tier from distinct upstream
 * providers so HTTP 402/429 on Pool #1 immediately fails over to another provider.
 *
 * When `modelId` is `wireseal/never-stop`, returns its ordered cross-provider flagship cascade
 * (filtered for ZDR when `zdrOnly` is active).
 */
export function getNeverStopChainForModel(
  modelId: string,
  options: NeverStopChainOptions = {},
): readonly string[] {
  const trimmed = modelId.trim();
  if (!trimmed) return [];

  const parsed = parseModelSlugModifiers(trimmed);
  const zdrOnly = options.zdrOnly === true || parsed.modifiers.zdr;

  const alias = getAliasByIdMap().get(parsed.baseModelId);
  if (alias) {
    const cascade = [alias.targetModelId, ...alias.fallbackModelIds];
    const filtered = zdrOnly
      ? cascade.filter((id) => {
          const m = getModelByIdMap().get(id);
          return Boolean(m?.routes.some((r) => r.privacyPolicy === 'zdr'));
        })
      : cascade;
    return filtered;
  }

  const target = getModelByIdMap().get(parsed.baseModelId);
  if (!target) {
    return [parsed.baseModelId];
  }

  const eligibleRoutesOf = (model: WiresealModel): readonly UpstreamRoute[] =>
    zdrOnly ? model.routes.filter((r) => r.privacyPolicy === 'zdr') : model.routes;

  const targetProviders = new Set<UpstreamProviderId>(
    eligibleRoutesOf(target).map((r) => r.provider),
  );
  const coveredProviders = new Set<UpstreamProviderId>(targetProviders);
  const chain: WiresealModel[] = targetProviders.size ? [target] : [];
  const usedIds = new Set<string>([target.id]);

  while (chain.length < NEVER_STOP_PEER_CHAIN_LENGTH) {
    let bestModel: WiresealModel | null = null;
    let bestScore = -Infinity;

    for (const candidate of ALL_MODELS) {
      if (usedIds.has(candidate.id)) continue;
      const routes = eligibleRoutesOf(candidate);
      if (routes.length === 0) continue;

      const providers = routes.map((r) => r.provider);
      const newProviders = providers.filter((p) => !coveredProviders.has(p));
      const newGlobalProviders = newProviders.filter((p) => !OPT_IN_REGIONAL_PROVIDERS.has(p));
      const primaryProvider = routes[0]!.provider;
      const distinctFromTarget = providers.filter((p) => !targetProviders.has(p));
      const distinctGlobalFromTarget = distinctFromTarget.filter(
        (p) => !OPT_IN_REGIONAL_PROVIDERS.has(p),
      );

      let score = 0;
      const isHighHeadroomPrimary =
        !coveredProviders.has(primaryProvider) &&
        !OPT_IN_REGIONAL_PROVIDERS.has(primaryProvider) &&
        primaryProvider !== 'nvidia-nim';
      if (newGlobalProviders.length > 0) {
        score += 200 + (isHighHeadroomPrimary ? 6 : 0);
      } else if (newProviders.length > 0) {
        score += 90;
      } else if (distinctGlobalFromTarget.length > 0) {
        score += 60;
      } else if (distinctFromTarget.length > 0) {
        score += 30;
      } else {
        score -= 100;
      }

      if (target.category === 'vision') {
        score +=
          (candidate.supportsVision ? 45 : -30) +
          (candidate.category === 'vision' ? 15 : 0) +
          (candidate.scores.reasoning + candidate.scores.coding) * 0.45;
      } else if (target.category === 'fast') {
        score +=
          (candidate.category === 'fast' ? 45 : candidate.isSubagent ? 35 : -25) +
          candidate.scores.speed * 0.55 +
          (candidate.scores.coding + candidate.scores.reasoning) * 0.2;
      } else if (target.category === 'coding') {
        score +=
          (candidate.category === 'coding' ? 35 : candidate.isFlagship ? 15 : 0) +
          candidate.scores.coding * 0.7 +
          candidate.scores.reasoning * 0.3;
      } else {
        score +=
          (candidate.category === 'reasoning' ? 22 : candidate.isFlagship ? 18 : 0) +
          candidate.scores.reasoning * 0.7 +
          candidate.scores.coding * 0.3;
      }

      if (target.isFlagship) {
        score += candidate.isFlagship ? 35 : -25;
      }
      if (candidate.isFeaturedTop) {
        score += 12;
      }
      // Prefer global zero-KYC recurring pools over opt-in regional pools when picking failover peers.
      const hasGlobalRoute = providers.some((p) => !OPT_IN_REGIONAL_PROVIDERS.has(p));
      if (hasGlobalRoute) {
        score += 18;
      }
      score += (55 - candidate.popularityRank) * 0.6;

      if (
        score > bestScore ||
        (score === bestScore && bestModel !== null && candidate.popularityRank < bestModel.popularityRank)
      ) {
        bestScore = score;
        bestModel = candidate;
      }
    }

    if (!bestModel) break;
    chain.push(bestModel);
    usedIds.add(bestModel.id);

    const bestProviders = eligibleRoutesOf(bestModel).map((r) => r.provider);
    const addedProvider =
      bestProviders.find((p) => !coveredProviders.has(p) && !OPT_IN_REGIONAL_PROVIDERS.has(p)) ??
      bestProviders.find((p) => !coveredProviders.has(p));
    if (addedProvider) {
      coveredProviders.add(addedProvider);
    }
  }

  return chain.map((m) => m.id);
}

/**
 * Formats a canonical model ID into its comma-separated Never-Stop inline failover chain string
 * (e.g. `google/gemini-helium,thinkingmachines/inkling-2-small,z-ai/glm-5.3:free,cohere/command-a-plus-05-2026`).
 */
export function formatNeverStopChain(
  modelId: string,
  options: NeverStopChainOptions = {},
): string {
  const parsed = parseModelSlugModifiers(modelId);
  const zdrOnly = options.zdrOnly === true || parsed.modifiers.zdr;
  const chain = getNeverStopChainForModel(modelId, { zdrOnly });
  if (chain.length === 0) return '';
  const joined = chain.join(',');
  return zdrOnly ? `${joined}:zdr` : joined;
}

export interface ListPublicModelsOptions {
  readonly includeOptionalByok?: boolean;
  readonly zdrOnly?: boolean;
  readonly category?: ModelCategory;
  readonly accessMode?: ModelAccessMode;
  readonly flagshipOnly?: boolean;
  readonly featuredOnly?: boolean;
  readonly provider?: UpstreamProviderId;
}

export function listPublicModels(options: ListPublicModelsOptions = {}): WiresealModel[] {
  const source =
    options.accessMode === 'free-byok'
      ? OPTIONAL_BYOK_MODELS
      : options.accessMode === 'openrouter-free'
        ? ELITE_MODELS
        : options.includeOptionalByok === true
          ? ALL_MODELS
          : options.includeOptionalByok === false
            ? ELITE_MODELS
            : options.provider || options.flagshipOnly || options.featuredOnly
              ? ALL_MODELS
              : ELITE_MODELS;

  return source.filter((model) => {
    if (options.category && model.category !== options.category) {
      return false;
    }
    if (options.accessMode && model.accessMode !== options.accessMode) {
      return false;
    }
    if (options.flagshipOnly && !model.isFlagship) {
      return false;
    }
    if (options.featuredOnly && !model.isFeaturedTop) {
      return false;
    }
    return model.routes.some(
      (route) =>
        (!options.provider || route.provider === options.provider) &&
        (!options.zdrOnly || route.privacyPolicy === 'zdr'),
    );
  });
}

export interface ListPriceModelUsageEntry {
  readonly modelId: string;
  readonly promptTokens: number;
  readonly completionTokens: number;
}

export interface ListPriceEquivalentSummary {
  /** Sum of USD list-price equivalents strictly across tokens with a known reference price. */
  readonly estimatedUsd: number;
  /** True when at least one usage entry had a known reference price. */
  readonly hasKnownPricing: boolean;
  /** Total tokens (prompt + completion) across all supplied entries. */
  readonly totalTokens: number;
  /** Tokens whose model had a known reference list price. */
  readonly pricedTokens: number;
  /** Tokens whose model had no known reference list price (excluded from coverage %). */
  readonly unpricedTokens: number;
  /** Percentage of total tokens covered by known reference prices (0-100, or null if 0 tokens). */
  readonly coveragePct: number | null;
  /** Sorted distinct model IDs that lacked reference pricing. */
  readonly unpricedModels: readonly string[];
  /** Explicit pricing basis label (list-price equivalent, not billed savings). */
  readonly methodology: 'list-price-equivalent';
}

/**
 * Computes an honest list-price equivalent across one or more model usage records.
 * Models lacking `estimatedListPricePer1M` (or unknown model IDs) are explicitly excluded from
 * priced coverage rather than silently treated as $0.00.
 */
export function estimateListPriceEquivalent(
  entries: readonly ListPriceModelUsageEntry[],
): ListPriceEquivalentSummary {
  let rawUsd = 0;
  let totalTokens = 0;
  let pricedTokens = 0;
  let hasKnownPricing = false;
  const unpriced = new Set<string>();

  for (const entry of entries) {
    const safePrompt =
      Number.isFinite(entry.promptTokens) && entry.promptTokens > 0 ? entry.promptTokens : 0;
    const safeCompletion =
      Number.isFinite(entry.completionTokens) && entry.completionTokens > 0
        ? entry.completionTokens
        : 0;
    const entryTokens = safePrompt + safeCompletion;
    totalTokens += entryTokens;

    const resolved = resolveModelOrAlias(entry.modelId);
    const price = resolved?.model.estimatedListPricePer1M;
    if (!price) {
      if (entryTokens > 0) {
        const label = entry.modelId.trim() || 'unknown';
        unpriced.add(label);
      }
      continue;
    }

    hasKnownPricing = true;
    pricedTokens += entryTokens;
    rawUsd += (safePrompt * price.input + safeCompletion * price.output) / 1_000_000;
  }

  const unpricedTokens = Math.max(0, totalTokens - pricedTokens);
  const coveragePct =
    totalTokens > 0 ? Number(((pricedTokens / totalTokens) * 100).toFixed(1)) : null;

  return {
    estimatedUsd: Number(rawUsd.toFixed(6)),
    hasKnownPricing,
    totalTokens,
    pricedTokens,
    unpricedTokens,
    coveragePct,
    unpricedModels: Array.from(unpriced).sort(),
    methodology: 'list-price-equivalent',
  };
}

/**
 * Estimates USD list-price equivalent relative to paid API list prices for a given model and token
 * count. Returns 0 when the model is unknown or lacks an `estimatedListPricePer1M` reference.
 */
export function estimateListPriceSavingsUsd(
  modelId: string,
  promptTokens: number,
  completionTokens: number,
): number {
  return estimateListPriceEquivalent([{ modelId, promptTokens, completionTokens }]).estimatedUsd;
}

export interface ReceiptModelMatchInput {
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly silentSwapDetected?: boolean;
  readonly failoverCount?: number;
  readonly neverStopActive?: boolean;
}

export interface ReceiptModelMatchResult {
  readonly ok: boolean;
  readonly reason?: string;
}

const ALLOWED_CLAUDE_HAIKU_CHARS = /^[a-z0-9._-]+$/;

function isClaudeHaikuModel(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return lower.startsWith('claude-') && lower.includes('haiku') && ALLOWED_CLAUDE_HAIKU_CHARS.test(lower);
}

/**
 * Validates that a signed receipt's `modelServed` legitimately satisfies `modelRequested`:
 * 1. Any receipt flagged with `silentSwapDetected === true` fails immediately.
 * 2. Dynamic routing (user combos `wireseal/combo/<slug>`, semantic aliases like `wireseal/auto`
 *    or `wireseal/auto-code`, Claude-Haiku auto-mapped calls, explicit `:fallback` slug modifier,
 *    or explicit failover with `failoverCount > 0`) accepts any known canonical model from the Wireseal catalog.
 * 3. Pinned canonical model requests (with optional `:zdr`/`:fast`/`:redact`/`:compact`/`:online`/`:cache`
 *    modifiers) and 0 failovers must match `resolveModelOrAlias(parsed.baseModelId)` strictly.
 */
export function isValidReceiptModelMatch(
  receipt: ReceiptModelMatchInput,
): ReceiptModelMatchResult {
  if (receipt.silentSwapDetected === true) {
    return { ok: false, reason: 'Upstream silent model swap detected.' };
  }

  const requested = receipt.modelRequested.trim();
  const served = receipt.modelServed.trim();
  if (!requested || !served) {
    return { ok: false, reason: 'Missing requested or served model identifier.' };
  }

  // Inline ordered failover chains (e.g. "google/gemini-helium,thinkingmachines/inkling-2-small,z-ai/glm-5.3:free"):
  // strictly accept ONLY models explicitly named in the chain (unless an alias or :fallback modifier is present).
  if (isInlineModelChain(requested)) {
    const chain = parseInlineModelChain(requested);
    if (!chain || chain.invalidStep || chain.exceedsMaxSteps || chain.steps.length < 2) {
      return {
        ok: false,
        reason: `Invalid inline model chain requested: ${requested}.`,
      };
    }
    if (chain.hasAliasStep || chain.modifiers.fallback || chain.modifiers.neverStop) {
      if (getModelById(served) !== undefined) {
        return { ok: true };
      }
      return {
        ok: false,
        reason: `Model mismatch: requested chain ${requested}, served unknown model ${served}.`,
      };
    }
    if (chain.modelIds.includes(served)) {
      return { ok: true };
    }
    return {
      ok: false,
      reason: `Model mismatch: requested chain ${requested}, served unlisted model ${served}.`,
    };
  }

  const parsed = parseModelSlugModifiers(requested);

  const mediaResolved = resolveMediaModelOrAlias(parsed.baseModelId);

  const isDynamicRouting =
    parsed.comboSlug !== null ||
    Boolean(getAliasById(parsed.baseModelId)) ||
    Boolean(mediaResolved?.alias) ||
    isClaudeHaikuModel(parsed.baseModelId) ||
    parsed.modifiers.fallback ||
    parsed.modifiers.neverStop ||
    receipt.neverStopActive === true ||
    (typeof receipt.failoverCount === 'number' && receipt.failoverCount > 0);

  if (isDynamicRouting) {
    if (getModelById(served) !== undefined || getMediaModelById(served) !== undefined) {
      return { ok: true };
    }
    return {
      ok: false,
      reason: `Model mismatch: requested ${requested}, served unknown model ${served}.`,
    };
  }

  const resolved = resolveModelOrAlias(parsed.baseModelId);
  const expectedServed = resolved
    ? resolved.resolvedModelId
    : mediaResolved
      ? mediaResolved.model.id
      : parsed.baseModelId;
  if (served === expectedServed) {
    return { ok: true };
  }

  return {
    ok: false,
    reason: `Model mismatch: requested ${requested}, served ${served}.`,
  };
}
