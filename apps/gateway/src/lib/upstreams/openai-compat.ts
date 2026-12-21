import type { UpstreamProviderId } from '@wireseal/shared';
import { parseRateLimitHeaders } from '../rate-limit-headers.js';
import { detectSilentModelSwap } from '../tool-safety.js';
import {
  extractUpstreamRequestId,
  parseRetryAfterSeconds,
  SecurityPolicyError,
  UpstreamHttpError,
  type NormalizedChatRequest,
  type OpenAiChatCompletion,
  type UpstreamInvocationResult,
} from './types.js';

export type OpenAiCompatProviderId = Exclude<UpstreamProviderId, 'google-ai-studio'>;

export const DEFAULT_UPSTREAM_TTFB_TIMEOUT_MS = 15_000;
export const REASONING_UPSTREAM_TTFB_TIMEOUT_MS = 25_000;

const DEFAULT_ENDPOINTS: Record<OpenAiCompatProviderId, string> = {
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  'pollinations-byop': 'https://gen.pollinations.ai/v1/chat/completions',
  'nvidia-nim': 'https://integrate.api.nvidia.com/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  'kilo-gateway': 'https://ai-gateway.kilo.ai/api/v1/chat/completions',
  sambanova: 'https://api.sambanova.ai/v1/chat/completions',
};

export interface InvokeOpenAiCompatOptions {
  readonly provider: OpenAiCompatProviderId;
  readonly upstreamModelId: string;
  readonly servedModelId: string;
  readonly request: NormalizedChatRequest;
  readonly apiKey?: string;
  /** Strictly controls whether `logprobs`/`top_logprobs` may be forwarded upstream. */
  readonly supportsLogprobs?: boolean;
  readonly baseUrlOverride?: string;
  readonly ttfbTimeoutMs?: number;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
}

export function resolveOpenAiCompatEndpoint(
  provider: OpenAiCompatProviderId,
  baseUrlOverride?: string,
): string {
  const trimmed = baseUrlOverride?.trim();
  if (!trimmed) {
    return DEFAULT_ENDPOINTS[provider];
  }
  const cleaned = trimmed.replace(/\/+$/, '');
  return cleaned.endsWith('/chat/completions') ? cleaned : `${cleaned}/chat/completions`;
}

function extractUrlOrigin(endpoint: string): string {
  try {
    return new URL(endpoint).origin;
  } catch {
    return endpoint;
  }
}

function scrubSecretFromText(text: string, secret: string | null | undefined): string {
  const trimmed = secret?.trim();
  if (!trimmed || trimmed.length < 6 || !text) {
    return text;
  }
  let sanitized = text.split(trimmed).join('[REDACTED]');
  const encoded = encodeURIComponent(trimmed);
  if (encoded !== trimmed && encoded.length >= 6) {
    sanitized = sanitized.split(encoded).join('[REDACTED]');
  }
  return sanitized;
}

function buildPayload(
  request: NormalizedChatRequest,
  upstreamModelId: string,
  supportsLogprobs: boolean,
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

  // CRITICAL Parameter Guardrail:
  // ONLY forward `logprobs` / `top_logprobs` when `route.supportsLogprobs === true`.
  // Forwarding logprobs to Groq, SambaNova, Pollinations, etc. causes upstream HTTP 400.
  const routeAllowsLogprobs = supportsLogprobs === true;
  if (request.logprobs !== undefined && routeAllowsLogprobs) {
    payload.logprobs = request.logprobs;
  }
  if (request.top_logprobs !== undefined && routeAllowsLogprobs) {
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
  const endpoint = resolveOpenAiCompatEndpoint(options.provider, options.baseUrlOverride);
  const upstreamOrigin = extractUrlOrigin(endpoint);
  const trimmedKey = options.apiKey?.trim();

  if (!trimmedKey) {
    throw new UpstreamHttpError({
      status: 401,
      message: `Missing user-owned API credential for provider "${options.provider}". Wireseal never uses operator API keys.`,
      provider: options.provider,
      code: 'missing_user_credential',
    });
  }

  if (options.provider === 'pollinations-byop') {
    if (trimmedKey.startsWith('pk_')) {
      throw new UpstreamHttpError({
        status: 401,
        message:
          'Pollinations BYOP requires a secret user token (sk_...) sent via Authorization: Bearer; publishable pk_ keys are rejected.',
        provider: 'pollinations-byop',
        code: 'invalid_pollinations_key_type',
      });
    }
    if (/[?&]key=/i.test(endpoint)) {
      throw new SecurityPolicyError(
        'Pollinations BYOP keys must never be passed via URL query parameters; use Authorization: Bearer sk_... exclusively',
        'POLLINATIONS_KEY_IN_URL_FORBIDDEN',
      );
    }
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: options.request.stream ? 'text/event-stream' : 'application/json',
    Authorization: `Bearer ${trimmedKey}`,
  };

  if (options.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://wireseal.dev';
    headers['X-Title'] = 'Wireseal Gateway';
  }

  const ttfbTimeoutMs =
    options.ttfbTimeoutMs ??
    (options.request.reasoning_effort
      ? REASONING_UPSTREAM_TTFB_TIMEOUT_MS
      : DEFAULT_UPSTREAM_TTFB_TIMEOUT_MS);
  const abortController = new AbortController();
  let timedOut = false;
  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    abortController.abort(new Error(`Upstream TTFB timeout after ${ttfbTimeoutMs}ms`));
  }, ttfbTimeoutMs);

  let response: Response;
  try {
    response = await options.fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(
        buildPayload(options.request, options.upstreamModelId, options.supportsLogprobs === true),
      ),
      signal: abortController.signal,
    });
  } catch (err) {
    clearTimeout(timeoutHandle);
    if (timedOut || abortController.signal.aborted) {
      throw new UpstreamHttpError({
        status: 503,
        message: `Upstream TTFB timeout (${options.provider}) after ${ttfbTimeoutMs}ms`,
        provider: options.provider,
        retryAfterSeconds: 30,
        code: 'upstream_ttfb_timeout',
      });
    }
    throw new UpstreamHttpError({
      status: 503,
      message:
        err instanceof Error
          ? `Upstream network error (${options.provider}): ${scrubSecretFromText(err.message, trimmedKey)}`
          : `Upstream network error (${options.provider})`,
      provider: options.provider,
      retryAfterSeconds: 15,
      code: 'upstream_network_error',
    });
  } finally {
    // Clear headers/TTFB timeout immediately once response headers arrive so long SSE streams never abort mid-generation!
    clearTimeout(timeoutHandle);
  }

  const upstreamRequestId = extractUpstreamRequestId(response.headers);
  const rateLimitHints = parseRateLimitHeaders(response.headers, options.nowMs);

  if (!response.ok) {
    const retryAfter =
      rateLimitHints.retryAfterSeconds ??
      rateLimitHints.resetRequestsSeconds ??
      rateLimitHints.resetTokensSeconds ??
      parseRetryAfterSeconds(response.headers.get('retry-after'));
    let errorDetail = `Upstream ${options.provider} returned HTTP ${response.status}`;
    try {
      const text = await response.text();
      if (text) {
        const scrubbedText = scrubSecretFromText(text, trimmedKey);
        try {
          const parsed = JSON.parse(scrubbedText) as { error?: { message?: string } | string };
          if (typeof parsed.error === 'string') {
            errorDetail = parsed.error;
          } else if (parsed.error?.message) {
            errorDetail = parsed.error.message;
          }
        } catch {
          errorDetail = scrubbedText.slice(0, 300);
        }
      }
    } catch {
      // ignore body read error on failed upstream response
    }
    errorDetail = scrubSecretFromText(errorDetail, trimmedKey);

    throw new UpstreamHttpError({
      status:
        response.status === 429
          ? 429
          : response.status === 502
            ? 502
            : response.status >= 500
              ? 503
              : response.status,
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
      upstreamOrigin,
      upstreamModelRequested: options.upstreamModelId,
      rateLimitHints,
    };
  }

  const rawJson = (await response.json()) as OpenAiChatCompletion;
  // Capture exact raw upstream model ID BEFORE normalizing to canonical servedModelId!
  const upstreamModelReturned =
    typeof rawJson.model === 'string' && rawJson.model.trim().length > 0
      ? rawJson.model.trim()
      : null;
  const silentSwapDetected = detectSilentModelSwap(
    options.upstreamModelId,
    upstreamModelReturned,
    options.servedModelId,
  );

  const nowSec = Math.floor(options.nowMs / 1000);
  return {
    stream: false,
    completion: {
      ...rawJson,
      id: rawJson.id || `chatcmpl_${options.provider}_${nowSec}`,
      object: 'chat.completion',
      created: rawJson.created || nowSec,
      model: options.servedModelId,
      choices: Array.isArray(rawJson.choices) ? rawJson.choices : [],
    },
    upstreamRequestId,
    upstreamOrigin,
    upstreamModelRequested: options.upstreamModelId,
    upstreamModelReturned,
    silentSwapDetected,
    rateLimitHints,
  };
}
