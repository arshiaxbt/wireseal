// SPDX-License-Identifier: AGPL-3.0-only
import type { UpstreamRoute } from '@wireseal/shared';
import type { GatewayBindings } from '../../env.js';
import { invokeGoogleGemini } from './google-gemini.js';
import { invokeOpenAiCompat, type OpenAiCompatProviderId } from './openai-compat.js';
import {
  UpstreamHttpError,
  type NormalizedChatRequest,
  type UpstreamInvocationResult,
} from './types.js';

export * from './types.js';
export * from './openai-compat.js';
export * from './google-gemini.js';

export interface DispatchUpstreamOptions {
  readonly route: UpstreamRoute;
  readonly servedModelId: string;
  readonly request: NormalizedChatRequest;
  readonly env: GatewayBindings;
  /** Strictly user-owned OAuth PKCE or BYOK credential (NEVER an operator env secret). */
  readonly apiKey?: string;
  /** Authenticated Wireseal user ID used strictly for opaque hashed safety identifiers (e.g. Kado). */
  readonly userId?: string;
  /** Canonical model maximum output token ceiling used for safe upstream `max_tokens` clamping. */
  readonly maxOutputTokens?: number;
  readonly ttfbTimeoutMs?: number;
  /** Optional absolute epoch ms deadline charging inner compatibility retries against a shared request budget. */
  readonly deadlineAtMs?: number;
  readonly signal?: AbortSignal;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
  readonly now?: () => number;
}

const OPENAI_COMPAT_BASE_URL_ENV_KEYS: Readonly<
  Record<OpenAiCompatProviderId, keyof GatewayBindings>
> = {
  openrouter: 'OPENROUTER_BASE_URL',
  'nvidia-nim': 'NVIDIA_NIM_BASE_URL',
  groq: 'GROQ_BASE_URL',
  'cloudflare-workers-ai': 'CLOUDFLARE_AI_BASE_URL',
  'kilo-gateway': 'KILO_GATEWAY_BASE_URL',
  requesty: 'REQUESTY_BASE_URL',
  cohere: 'COHERE_BASE_URL',
  vaaya: 'VAAYA_BASE_URL',
  clod: 'CLOD_BASE_URL',
  freeinference: 'FREEINFERENCE_BASE_URL',
  orcarouter: 'ORCAROUTER_BASE_URL',
  bazaarlink: 'BAZAARLINK_BASE_URL',
  'nous-portal': 'NOUS_PORTAL_BASE_URL',
  'amd-token-factory': 'AMD_TOKEN_FACTORY_BASE_URL',
  modelscope: 'MODELSCOPE_BASE_URL',
  coarena: 'COARENA_BASE_URL',
  kado: 'KADO_BASE_URL',
  aihorde: 'AIHORDE_BASE_URL',
  blockrun: 'BLOCKRUN_BASE_URL',
  munito: 'MUNITO_BASE_URL',
  tokenrouter: 'TOKENROUTER_BASE_URL',
  'dl-new': 'DL_NEW_BASE_URL',
  kitani: 'KITANI_BASE_URL',
  tokenharbor: 'TOKENHARBOR_BASE_URL',
  zro: 'ZRO_BASE_URL',
  waterfall: 'WATERFALL_BASE_URL',
  llmtr: 'LLMTR_BASE_URL',
  gonka: 'GONKA_BASE_URL',
  runcrate: 'RUNCRATE_BASE_URL',
  routeway: 'ROUTEWAY_BASE_URL',
  merkium: 'MERKIUM_BASE_URL',
  opentyphoon: 'OPENTYPHOON_BASE_URL',
  plugsky: 'PLUGSKY_BASE_URL',
  malibu: 'MALIBU_BASE_URL',
  synap402: 'SYNAP402_BASE_URL',
  moondream: 'MOONDREAM_BASE_URL',
  inpherio: 'INPHERIO_BASE_URL',
  siliconflow: 'SILICONFLOW_BASE_URL',
  'llm-kiwi': 'LLM_KIWI_BASE_URL',
  'z-ai': 'Z_AI_BASE_URL',
  inferaft: 'INFERAFT_BASE_URL',
};

function isOpenAiCompatProvider(provider: string): provider is OpenAiCompatProviderId {
  return Object.prototype.hasOwnProperty.call(OPENAI_COMPAT_BASE_URL_ENV_KEYS, provider);
}

export async function dispatchToUpstream(
  options: DispatchUpstreamOptions,
): Promise<UpstreamInvocationResult> {
  const {
    route,
    servedModelId,
    request,
    env,
    apiKey,
    userId,
    maxOutputTokens,
    ttfbTimeoutMs,
    deadlineAtMs,
    signal,
    fetchImpl,
    nowMs,
    now,
  } = options;

  const userKey = apiKey?.trim();
  const isZeroSignupKeyless =
    (route.provider === 'blockrun' || route.provider === 'kilo-gateway') &&
    (!userKey || userKey.toLowerCase() === 'keyless');

  if (!userKey && !isZeroSignupKeyless) {
    throw new UpstreamHttpError({
      status: 401,
      message: `Provider "${route.provider}" requires a user-owned OAuth PKCE or BYOK credential.`,
      provider: route.provider,
      code: 'missing_user_credential',
    });
  }

  if (route.provider === 'google-ai-studio') {
    return invokeGoogleGemini({
      upstreamModelId: route.upstreamModelId,
      servedModelId,
      request,
      apiKey: userKey!,
      ...(userId ? { userId } : {}),
      baseUrlOverride: env.GOOGLE_GEMINI_BASE_URL,
      ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
      ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
      ...(deadlineAtMs !== undefined ? { deadlineAtMs } : {}),
      ...(signal ? { signal } : {}),
      fetchImpl,
      nowMs,
      ...(now ? { now } : {}),
    });
  }

  if (isOpenAiCompatProvider(route.provider)) {
    const envKey = OPENAI_COMPAT_BASE_URL_ENV_KEYS[route.provider];
    const rawOverride = env[envKey];
    const baseUrlOverride = typeof rawOverride === 'string' ? rawOverride : undefined;
    return invokeOpenAiCompat({
      provider: route.provider,
      upstreamModelId: route.upstreamModelId,
      servedModelId,
      request,
      ...(userKey !== undefined ? { apiKey: userKey } : {}),
      ...(userId ? { userId } : {}),
      supportsLogprobs: route.supportsLogprobs,
      baseUrlOverride,
      ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
      ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
      ...(deadlineAtMs !== undefined ? { deadlineAtMs } : {}),
      ...(signal ? { signal } : {}),
      fetchImpl,
      nowMs,
      ...(now ? { now } : {}),
    });
  }

  throw new UpstreamHttpError({
    status: 400,
    message: `Provider "${route.provider}" does not serve chat completions; use its dedicated multimodal endpoint.`,
    provider: route.provider,
    code: 'provider_not_chat_compatible',
  });
}
