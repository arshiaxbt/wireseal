import type { UpstreamProviderId } from '@wireseal/shared';
import {
  extractUpstreamRequestId,
  parseRetryAfterSeconds,
  UpstreamHttpError,
  type NormalizedChatRequest,
  type OpenAiChatCompletion,
  type UpstreamInvocationResult,
} from './types.js';

export type OpenAiCompatProviderId = Exclude<
  UpstreamProviderId,
  'cloudflare-workers-ai' | 'google-ai-studio'
>;

const DEFAULT_ENDPOINTS: Record<OpenAiCompatProviderId, string> = {
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  pollinations: 'https://text.pollinations.ai/openai',
  'nvidia-nim': 'https://integrate.api.nvidia.com/v1/chat/completions',
};

export interface InvokeOpenAiCompatOptions {
  readonly provider: OpenAiCompatProviderId;
  readonly upstreamModelId: string;
  readonly servedModelId: string;
  readonly request: NormalizedChatRequest;
  readonly apiKey?: string;
  readonly baseUrlOverride?: string;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
}

function buildPayload(
  request: NormalizedChatRequest,
  upstreamModelId: string,
  provider: OpenAiCompatProviderId,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    model: upstreamModelId,
    messages: request.messages,
    stream: request.stream,
  };

  if (request.stream) {
    payload.stream_options = { include_usage: true };
  }
  if (request.temperature !== undefined) payload.temperature = request.temperature;
  if (request.top_p !== undefined) payload.top_p = request.top_p;
  if (request.max_tokens !== undefined) payload.max_tokens = request.max_tokens;
  if (request.stop !== undefined) payload.stop = request.stop;
  if (request.tools !== undefined && request.tools.length > 0) payload.tools = request.tools;
  if (request.tool_choice !== undefined) payload.tool_choice = request.tool_choice;
  if (request.reasoning_effort !== undefined) {
    payload.reasoning_effort = request.reasoning_effort;
  }
  if (request.logprobs !== undefined && provider !== 'groq') {
    payload.logprobs = request.logprobs;
  }
  if (request.top_logprobs !== undefined && provider !== 'groq') {
    payload.top_logprobs = request.top_logprobs;
  }
  if (request.seed !== undefined) payload.seed = request.seed;
  if (request.response_format !== undefined) payload.response_format = request.response_format;
  if (request.user !== undefined) payload.user = request.user;

  return payload;
}

export async function invokeOpenAiCompat(
  options: InvokeOpenAiCompatOptions,
): Promise<UpstreamInvocationResult> {
  const endpoint = options.baseUrlOverride?.trim() || DEFAULT_ENDPOINTS[options.provider];

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: options.request.stream ? 'text/event-stream' : 'application/json',
  };

  if (options.apiKey && options.apiKey.trim().length > 0) {
    headers.Authorization = `Bearer ${options.apiKey.trim()}`;
  } else if (options.provider !== 'pollinations') {
    throw new UpstreamHttpError({
      status: 503,
      message: `Missing upstream API credential for provider "${options.provider}"`,
      provider: options.provider,
      retryAfterSeconds: 60,
      code: 'missing_upstream_credential',
    });
  }

  if (options.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://wireseal.dev';
    headers['X-Title'] = 'Wireseal Gateway';
  }

  let response: Response;
  try {
    response = await options.fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildPayload(options.request, options.upstreamModelId, options.provider)),
    });
  } catch (err) {
    throw new UpstreamHttpError({
      status: 503,
      message:
        err instanceof Error
          ? `Upstream network error (${options.provider}): ${err.message}`
          : `Upstream network error (${options.provider})`,
      provider: options.provider,
      retryAfterSeconds: 15,
      code: 'upstream_network_error',
    });
  }

  const upstreamRequestId = extractUpstreamRequestId(response.headers);

  if (!response.ok) {
    const retryAfter = parseRetryAfterSeconds(response.headers.get('retry-after'));
    let errorDetail = `Upstream ${options.provider} returned HTTP ${response.status}`;
    try {
      const text = await response.text();
      if (text) {
        try {
          const parsed = JSON.parse(text) as { error?: { message?: string } | string };
          if (typeof parsed.error === 'string') {
            errorDetail = parsed.error;
          } else if (parsed.error?.message) {
            errorDetail = parsed.error.message;
          }
        } catch {
          errorDetail = text.slice(0, 300);
        }
      }
    } catch {
      // ignore body read error on failed upstream response
    }

    throw new UpstreamHttpError({
      status: response.status === 429 ? 429 : response.status >= 500 ? 503 : response.status,
      message: errorDetail,
      provider: options.provider,
      retryAfterSeconds: retryAfter ?? (response.status === 429 ? 30 : 15),
    });
  }

  if (options.request.stream) {
    if (!response.body) {
      throw new UpstreamHttpError({
        status: 502,
        message: `Upstream ${options.provider} returned empty stream body`,
        provider: options.provider,
      });
    }
    return {
      stream: true,
      body: response.body,
      upstreamRequestId,
    };
  }

  const rawJson = (await response.json()) as OpenAiChatCompletion;
  const nowSec = Math.floor(options.nowMs / 1000);
  return {
    stream: false,
    completion: {
      ...rawJson,
      id: rawJson.id || `chatcmpl_${options.provider}_${nowSec}`,
      object: 'chat.completion',
      created: rawJson.created || nowSec,
      model: options.servedModelId,
    },
    upstreamRequestId,
  };
}
