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
  /** Reference paid output price ($ per 1M output tokens) for Pollinations Pollen pre-auth safety caps. */
  readonly outputPricePer1M?: number;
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
    outputPricePer1M,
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
    ...(outputPricePer1M !== undefined ? { outputPricePer1M } : {}),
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

    case 'pollinations-byop': {
      return invokeOpenAiCompat({
        provider: 'pollinations-byop',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.POLLINATIONS_BASE_URL,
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

    case 'sambanova': {
      return invokeOpenAiCompat({
        provider: 'sambanova',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.SAMBANOVA_BASE_URL,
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

    case 'z-ai': {
      return invokeOpenAiCompat({
        provider: 'z-ai',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        supportsLogprobs: route.supportsLogprobs,
        baseUrlOverride: env.Z_AI_BASE_URL,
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
