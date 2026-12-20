import type { UpstreamRoute } from '@wireseal/shared';
import type { GatewayBindings } from '../../env.js';
import { invokeCloudflareWorkersAi } from './cloudflare-ai.js';
import { invokeGoogleGemini } from './google-gemini.js';
import { invokeOpenAiCompat } from './openai-compat.js';
import {
  UpstreamHttpError,
  type NormalizedChatRequest,
  type UpstreamInvocationResult,
} from './types.js';

export * from './types.js';
export * from './cloudflare-ai.js';
export * from './openai-compat.js';
export * from './google-gemini.js';

export interface DispatchUpstreamOptions {
  readonly route: UpstreamRoute;
  readonly servedModelId: string;
  readonly request: NormalizedChatRequest;
  readonly env: GatewayBindings;
  readonly apiKey?: string;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
}

export async function dispatchToUpstream(
  options: DispatchUpstreamOptions,
): Promise<UpstreamInvocationResult> {
  const { route, servedModelId, request, env, apiKey, fetchImpl, nowMs } = options;

  switch (route.provider) {
    case 'cloudflare-workers-ai': {
      if (!env.AI) {
        throw new UpstreamHttpError({
          status: 503,
          message: 'Cloudflare Workers AI binding is not configured',
          provider: 'cloudflare-workers-ai',
          retryAfterSeconds: 30,
          code: 'missing_ai_binding',
        });
      }
      return invokeCloudflareWorkersAi({
        ai: env.AI,
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        nowMs,
      });
    }

    case 'google-ai-studio': {
      return invokeGoogleGemini({
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: apiKey ?? '',
        baseUrlOverride: env.GOOGLE_GEMINI_BASE_URL,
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
        apiKey: apiKey ?? env.GROQ_API_KEY,
        baseUrlOverride: env.GROQ_BASE_URL,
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
        apiKey: apiKey ?? env.OPENROUTER_API_KEY,
        baseUrlOverride: env.OPENROUTER_BASE_URL,
        fetchImpl,
        nowMs,
      });
    }

    case 'pollinations': {
      return invokeOpenAiCompat({
        provider: 'pollinations',
        upstreamModelId: route.upstreamModelId,
        servedModelId,
        request,
        apiKey: apiKey ?? env.POLLINATIONS_API_KEY,
        baseUrlOverride: env.POLLINATIONS_BASE_URL,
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
        apiKey: apiKey ?? env.NVIDIA_NIM_API_KEY,
        baseUrlOverride: env.NVIDIA_NIM_BASE_URL,
        fetchImpl,
        nowMs,
      });
    }
  }
}
