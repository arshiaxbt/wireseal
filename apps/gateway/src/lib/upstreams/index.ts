// SPDX-License-Identifier: AGPL-3.0-only
import type { UpstreamRoute } from '@wireseal/shared';
import type { GatewayBindings } from '../../env.js';
import { invokeGoogleGemini } from './google-gemini.js';
import { invokeOpenAiCompat } from './openai-compat.js';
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
  /** Canonical model maximum output token ceiling used for safe upstream `max_tokens` clamping. */
  readonly maxOutputTokens?: number;
  readonly ttfbTimeoutMs?: number;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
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
    maxOutputTokens,
    ttfbTimeoutMs,
    fetchImpl,
    nowMs,
  } = options;

  const userKey = apiKey?.trim();
  if (!userKey) {
    throw new UpstreamHttpError({
      status: 401,
      message: `Provider "${route.provider}" requires a user-owned OAuth PKCE or BYOK credential.`,
      provider: route.provider,
      code: 'missing_user_credential',
    });
  }

  const sharedCompatLimits = {
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
  };

  switch (route.provider) {
    case 'google-ai-studio': {
      return invokeGoogleGemini({
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        baseUrlOverride: env.GOOGLE_GEMINI_BASE_URL,
        ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    case 'openrouter': {
      return invokeOpenAiCompat({
        provider: 'openrouter',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.OPENROUTER_BASE_URL,
        ...sharedCompatLimits,
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    case 'nvidia-nim': {
      return invokeOpenAiCompat({
        provider: 'nvidia-nim',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.NVIDIA_NIM_BASE_URL,
        ...sharedCompatLimits,
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    case 'groq': {
      return invokeOpenAiCompat({
        provider: 'groq',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.GROQ_BASE_URL,
        ...sharedCompatLimits,
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    case 'cloudflare-workers-ai': {
      return invokeOpenAiCompat({
        provider: 'cloudflare-workers-ai',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.CLOUDFLARE_AI_BASE_URL,
        ...sharedCompatLimits,
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    case 'kilo-gateway': {
      return invokeOpenAiCompat({
        provider: 'kilo-gateway',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.KILO_GATEWAY_BASE_URL,
        ...sharedCompatLimits,
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    case 'requesty': {
      return invokeOpenAiCompat({
        provider: 'requesty',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.REQUESTY_BASE_URL,
        ...sharedCompatLimits,
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    case 'cohere': {
      return invokeOpenAiCompat({
        provider: 'cohere',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.COHERE_BASE_URL,
        ...sharedCompatLimits,
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    case 'vaaya': {
      return invokeOpenAiCompat({
        provider: 'vaaya',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.VAAYA_BASE_URL,
        ...sharedCompatLimits,
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    case 'clod': {
      return invokeOpenAiCompat({
        provider: 'clod',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.CLOD_BASE_URL,
        ...sharedCompatLimits,
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    case 'freeinference': {
      return invokeOpenAiCompat({
        provider: 'freeinference',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.FREEINFERENCE_BASE_URL,
        ...sharedCompatLimits,
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    case 'orcarouter': {
      return invokeOpenAiCompat({
        provider: 'orcarouter',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.ORCAROUTER_BASE_URL,
        ...sharedCompatLimits,
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    case 'bazaarlink': {
      return invokeOpenAiCompat({
        provider: 'bazaarlink',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.BAZAARLINK_BASE_URL,
        ...sharedCompatLimits,
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    case 'nous-portal': {
      return invokeOpenAiCompat({
        provider: 'nous-portal',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.NOUS_PORTAL_BASE_URL,
        ...sharedCompatLimits,
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    case 'amd-token-factory': {
      return invokeOpenAiCompat({
        provider: 'amd-token-factory',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.AMD_TOKEN_FACTORY_BASE_URL,
        ...sharedCompatLimits,
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    case 'modelscope': {
      return invokeOpenAiCompat({
        provider: 'modelscope',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.MODELSCOPE_BASE_URL,
        ...sharedCompatLimits,
        ...(ttfbTimeoutMs !== undefined ? { ttfbTimeoutMs } : {}),
        fetchImpl,
        nowMs,
      });
    }

    default: {
      throw new UpstreamHttpError({
        status: 400,
        message: `Provider "${route.provider}" does not serve chat completions; use its dedicated multimodal endpoint.`,
        provider: route.provider,
        code: 'provider_not_chat_compatible',
      });
    }
  }
}
