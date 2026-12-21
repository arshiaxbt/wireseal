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
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
}

export async function dispatchToUpstream(
  options: DispatchUpstreamOptions,
): Promise<UpstreamInvocationResult> {
  const { route, servedModelId, request, env, apiKey, fetchImpl, nowMs } = options;

  const userKey = apiKey?.trim();
  if (!userKey) {
    throw new UpstreamHttpError({
      status: 401,
      message: `Provider "${route.provider}" requires a user-owned OAuth PKCE or BYOK credential.`,
      provider: route.provider,
      code: 'missing_user_credential',
    });
  }

  switch (route.provider) {
    case 'google-ai-studio': {
      return invokeGoogleGemini({
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        baseUrlOverride: env.GOOGLE_GEMINI_BASE_URL,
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
        baseUrlOverride: env.OPENROUTER_BASE_URL,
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
        baseUrlOverride: env.NVIDIA_NIM_BASE_URL,
        fetchImpl,
        nowMs,
      });
    }

    case 'opencode-zen': {
      return invokeOpenAiCompat({
        provider: 'opencode-zen',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: userKey,
        baseUrlOverride: env.OPENCODE_ZEN_BASE_URL,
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
        baseUrlOverride: env.GROQ_BASE_URL,
        fetchImpl,
        nowMs,
      });
    }
  }
}
