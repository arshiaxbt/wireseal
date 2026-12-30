// SPDX-License-Identifier: Apache-2.0
import type {
  LlmUpstreamProviderId,
  MediaOnlyProviderId,
  SearchToolProviderId,
} from './models.js';

/**
 * Live upstream rate-limit header snapshot observed from a provider response
 * (`x-ratelimit-limit-requests`, `x-ratelimit-remaining-requests`, `x-ratelimit-reset-requests`, etc.).
 */
export interface ProviderRateLimitSnapshot {
  readonly provider: string;
  readonly limitRequests: number | null;
  readonly remainingRequests: number | null;
  readonly limitTokens: number | null;
  readonly remainingTokens: number | null;
  readonly resetAtMs: number | null;
  readonly observedAtMs: number;
}

export interface ProviderRateWindowDefault {
  readonly rpm: number;
  readonly rpd: number;
  readonly defaultCooldownSeconds: number;
}

/**
 * Per-provider conservative rate/window defaults across all recurring `$0.00` LLM/Multi providers
 * (shared single source of truth between Gateway `QuotaCoordinatorDO` and Web Portal quota indicators).
 */
export const PROVIDER_RATE_WINDOW_DEFAULTS: Readonly<
  Record<LlmUpstreamProviderId, ProviderRateWindowDefault>
> = {
  openrouter: { rpm: 20, rpd: 50, defaultCooldownSeconds: 45 },
  'google-ai-studio': { rpm: 15, rpd: 1000, defaultCooldownSeconds: 45 },
  'nvidia-nim': { rpm: 40, rpd: 400, defaultCooldownSeconds: 45 },
  groq: { rpm: 10, rpd: 400, defaultCooldownSeconds: 30 },
  'cloudflare-workers-ai': { rpm: 30, rpd: 500, defaultCooldownSeconds: 30 },
  'kilo-gateway': { rpm: 20, rpd: 150, defaultCooldownSeconds: 45 },
  requesty: { rpm: 20, rpd: 200, defaultCooldownSeconds: 45 },
  cohere: { rpm: 20, rpd: 33, defaultCooldownSeconds: 60 },
  vaaya: { rpm: 30, rpd: 200, defaultCooldownSeconds: 45 },
  clod: { rpm: 10, rpd: 50, defaultCooldownSeconds: 45 },
  freeinference: { rpm: 15, rpd: 100, defaultCooldownSeconds: 45 },
  orcarouter: { rpm: 10, rpd: 50, defaultCooldownSeconds: 45 },
  bazaarlink: { rpm: 10, rpd: 60, defaultCooldownSeconds: 45 },
  'nous-portal': { rpm: 50, rpd: 200, defaultCooldownSeconds: 30 },
  'amd-token-factory': { rpm: 25, rpd: 300, defaultCooldownSeconds: 45 },
  modelscope: { rpm: 30, rpd: 2000, defaultCooldownSeconds: 45 },
  coarena: { rpm: 30, rpd: 150, defaultCooldownSeconds: 45 },
  kado: { rpm: 60, rpd: 1000, defaultCooldownSeconds: 30 },
  aihorde: { rpm: 90, rpd: 400, defaultCooldownSeconds: 30 },
  blockrun: { rpm: 10, rpd: 240, defaultCooldownSeconds: 45 },
  munito: { rpm: 3, rpd: 200, defaultCooldownSeconds: 60 },
  tokenrouter: { rpm: 20, rpd: 150, defaultCooldownSeconds: 45 },
  'dl-new': { rpm: 20, rpd: 250, defaultCooldownSeconds: 45 },
  kitani: { rpm: 20, rpd: 200, defaultCooldownSeconds: 45 },
  tokenharbor: { rpm: 60, rpd: 300, defaultCooldownSeconds: 30 },
  zro: { rpm: 15, rpd: 100, defaultCooldownSeconds: 45 },
  waterfall: { rpm: 15, rpd: 150, defaultCooldownSeconds: 45 },
  llmtr: { rpm: 15, rpd: 150, defaultCooldownSeconds: 45 },
  gonka: { rpm: 10, rpd: 60, defaultCooldownSeconds: 45 },
  runcrate: { rpm: 20, rpd: 120, defaultCooldownSeconds: 45 },
  routeway: { rpm: 10, rpd: 200, defaultCooldownSeconds: 45 },
  merkium: { rpm: 30, rpd: 250, defaultCooldownSeconds: 30 },
  opentyphoon: { rpm: 200, rpd: 500, defaultCooldownSeconds: 30 },
  plugsky: { rpm: 30, rpd: 200, defaultCooldownSeconds: 45 },
  malibu: { rpm: 20, rpd: 250, defaultCooldownSeconds: 45 },
  synap402: { rpm: 10, rpd: 30, defaultCooldownSeconds: 45 },
  moondream: { rpm: 60, rpd: 150, defaultCooldownSeconds: 30 },
  inpherio: { rpm: 10, rpd: 25, defaultCooldownSeconds: 60 },
  siliconflow: { rpm: 20, rpd: 200, defaultCooldownSeconds: 60 },
  // Local estimates for variable free tiers. Upstream Retry-After takes precedence.
  'llm-kiwi': { rpm: 10, rpd: 100, defaultCooldownSeconds: 60 },
  'z-ai': { rpm: 10, rpd: 200, defaultCooldownSeconds: 60 },
};

export type MediaProviderFreeDefault =
  | { readonly limit: number; readonly unit: 'chars' | 'credits' | 'minutes' | 'req'; readonly period: 'monthly' }
  | { readonly limit: null; readonly unit: 'req'; readonly period: 'fair-use' };

export const MEDIA_PROVIDER_FREE_DEFAULTS = {
  elevenlabs: { limit: 10_000, unit: 'chars', period: 'monthly' },
  cartesia: { limit: 20_000, unit: 'credits', period: 'monthly' },
  inworld: { limit: 70, unit: 'minutes', period: 'monthly' },
  // https://docs.fish.audio/developer-guide/models-pricing/pricing-and-rate-limits
  'fish-audio': { limit: null, unit: 'req', period: 'fair-use' },
  'ocr-space': { limit: 25_000, unit: 'req', period: 'monthly' },
} as const satisfies Record<MediaOnlyProviderId, MediaProviderFreeDefault>;

export type SearchProviderFreeDefault = {
  readonly limit: number;
  readonly unit: 'req' | 'credits';
  readonly period: 'daily' | 'monthly';
};

export const SEARCH_PROVIDER_FREE_DEFAULTS = {
  openalex: { limit: 1_000, unit: 'req', period: 'daily' },
  tavily: { limit: 1_000, unit: 'credits', period: 'monthly' },
} as const satisfies Record<SearchToolProviderId, SearchProviderFreeDefault>;
