// SPDX-License-Identifier: AGPL-3.0-only
import {
  parseCloudflareByokCredential,
  type LlmUpstreamProviderId,
} from '@wireseal/shared';
import { parseRateLimitHeaders } from '../rate-limit-headers.js';
import { detectSilentModelSwap } from '../tool-safety.js';
import {
  extractUpstreamRequestId,
  parseRetryAfterSeconds,
  SecurityPolicyError,
  UpstreamHttpError,
  type NormalizedChatRequest,
  type NormalizedContentPart,
  type NormalizedMessage,
  type NormalizedToolDefinition,
  type OpenAiChatCompletion,
  type UpstreamInvocationResult,
} from './types.js';

export type OpenAiCompatProviderId = Exclude<LlmUpstreamProviderId, 'google-ai-studio'>;

/**
 * Upstream OpenAI-compatible gateways that natively understand Anthropic/OpenRouter
 * `cache_control` prompt-caching breakpoints on content parts and tool definitions.
 * Strict providers outside this set receive cleanly sanitized payloads to prevent HTTP 400.
 */
const CACHE_CONTROL_CAPABLE_PROVIDERS = new Set<OpenAiCompatProviderId>([
  'openrouter',
  'kilo-gateway',
  'requesty',
]);

export const DEFAULT_UPSTREAM_TTFB_TIMEOUT_MS = 15_000;
export const REASONING_UPSTREAM_TTFB_TIMEOUT_MS = 25_000;

const DEFAULT_ENDPOINTS: Record<OpenAiCompatProviderId, string> = {
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  'pollinations-byop': 'https://gen.pollinations.ai/v1/chat/completions',
  'nvidia-nim': 'https://integrate.api.nvidia.com/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  'kilo-gateway': 'https://ai-gateway.kilo.ai/api/v1/chat/completions',
  sambanova: 'https://api.sambanova.ai/v1/chat/completions',
  'cloudflare-workers-ai': 'https://api.cloudflare.com/client/v4',
  requesty: 'https://router.requesty.ai/v1/chat/completions',
  'z-ai': 'https://api.z.ai/api/paas/v4/chat/completions',
  cohere: 'https://api.cohere.com/compatibility/v1/chat/completions',
  modelscope: 'https://api-inference.modelscope.cn/v1/chat/completions',
};

const ZAI_CONCURRENCY_ERROR_CODES = new Set(['1302', '1305']);

function extractZaiConcurrencyError(parsed: unknown): { readonly code: string; readonly message: string } | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as {
    code?: unknown;
    msg?: unknown;
    message?: unknown;
    error?: { code?: unknown; message?: unknown; msg?: unknown } | string;
  };
  const nestedError =
    obj.error && typeof obj.error === 'object' && !Array.isArray(obj.error)
      ? obj.error
      : null;

  const candidateCodes = [nestedError?.code, obj.code];
  for (const rawCode of candidateCodes) {
    if (rawCode === undefined || rawCode === null) continue;
    const normalized = String(rawCode).trim();
    if (ZAI_CONCURRENCY_ERROR_CODES.has(normalized)) {
      const msg =
        (typeof nestedError?.message === 'string' && nestedError.message.trim()) ||
        (typeof nestedError?.msg === 'string' && nestedError.msg.trim()) ||
        (typeof obj.message === 'string' && obj.message.trim()) ||
        (typeof obj.msg === 'string' && obj.msg.trim()) ||
        `Z.ai concurrency limit reached (code ${normalized})`;
      return { code: normalized, message: msg };
    }
  }
  return null;
}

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

function stripCacheControlFromPart(part: NormalizedContentPart): NormalizedContentPart {
  if (part.type === 'text') {
    return part.cache_control !== undefined ? { type: 'text', text: part.text } : part;
  }
  if (part.type === 'image_url') {
    return part.cache_control !== undefined
      ? { type: 'image_url', image_url: part.image_url }
      : part;
  }
  return part;
}

function sanitizeMessagesForProvider(
  messages: readonly NormalizedMessage[],
  preservesCacheControl: boolean,
): readonly NormalizedMessage[] {
  if (preservesCacheControl) {
    return messages;
  }
  return messages.map((msg) => {
    if (!Array.isArray(msg.content)) {
      return msg;
    }
    const strippedParts = msg.content.map(stripCacheControlFromPart);
    // Flatten text-only system/developer multipart blocks (or single-text user blocks created
    // solely to carry cache_control) back to plain strings for strict OpenAI-compat providers.
    if (
      (msg.role === 'system' || msg.role === 'developer') &&
      strippedParts.every((p) => p.type === 'text')
    ) {
      return {
        ...msg,
        content: strippedParts
          .map((p) => (p.type === 'text' ? p.text : ''))
          .join('\n\n'),
      };
    }
    if (
      msg.role === 'user' &&
      strippedParts.length === 1 &&
      strippedParts[0]!.type === 'text'
    ) {
      return {
        ...msg,
        content: strippedParts[0]!.text,
      };
    }
    return {
      ...msg,
      content: strippedParts,
    };
  });
}

function sanitizeToolsForProvider(
  tools: readonly NormalizedToolDefinition[],
  preservesCacheControl: boolean,
): readonly NormalizedToolDefinition[] {
  if (preservesCacheControl) {
    return tools;
  }
  return tools.map((tool) => {
    if (tool.cache_control === undefined) {
      return tool;
    }
    return {
      type: tool.type,
      function: tool.function,
    };
  });
}

function buildPayload(
  request: NormalizedChatRequest,
  upstreamModelId: string,
  supportsLogprobs: boolean,
  provider: OpenAiCompatProviderId,
): Record<string, unknown> {
  const preservesCacheControl = CACHE_CONTROL_CAPABLE_PROVIDERS.has(provider);
  const payload: Record<string, unknown> = {
    model: upstreamModelId,
    messages: sanitizeMessagesForProvider(request.messages, preservesCacheControl),
    stream: request.stream,
  };

  if (request.stream) {
    payload.stream_options = { include_usage: true };
  }
  if (request.temperature !== undefined) payload.temperature = request.temperature;
  if (request.top_p !== undefined) payload.top_p = request.top_p;
  if (request.max_tokens !== undefined) payload.max_tokens = request.max_tokens;
  if (request.stop !== undefined) payload.stop = request.stop;
  if (request.tools !== undefined && request.tools.length > 0) {
    payload.tools = sanitizeToolsForProvider(request.tools, preservesCacheControl);
  }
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
  const trimmedKey = options.apiKey?.trim();

  if (!trimmedKey) {
    throw new UpstreamHttpError({
      status: 401,
      message: `Missing user-owned API credential for provider "${options.provider}". Wireseal never uses operator API keys.`,
      provider: options.provider,
      code: 'missing_user_credential',
    });
  }

  let effectiveBearerToken = trimmedKey;
  let endpoint = resolveOpenAiCompatEndpoint(options.provider, options.baseUrlOverride);

  if (options.provider === 'cloudflare-workers-ai') {
    const parsedCf = parseCloudflareByokCredential(trimmedKey);
    if (!parsedCf) {
      throw new UpstreamHttpError({
        status: 400,
        message:
          'Invalid Cloudflare Workers AI BYOK credential. Expected "<32-char-lowercase-hex-accountId>:<apiToken>".',
        provider: 'cloudflare-workers-ai',
        code: 'invalid_cloudflare_credential',
      });
    }
    effectiveBearerToken = parsedCf.apiToken;
    if (!options.baseUrlOverride?.trim()) {
      endpoint = `https://api.cloudflare.com/client/v4/accounts/${parsedCf.accountId}/ai/v1/chat/completions`;
    }
  }

  const upstreamOrigin = extractUrlOrigin(endpoint);
  const scrubSecrets = (text: string): string => {
    let sanitized = scrubSecretFromText(text, trimmedKey);
    if (effectiveBearerToken !== trimmedKey) {
      sanitized = scrubSecretFromText(sanitized, effectiveBearerToken);
    }
    return sanitized;
  };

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
    Authorization: `Bearer ${effectiveBearerToken}`,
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
        buildPayload(
          options.request,
          options.upstreamModelId,
          options.supportsLogprobs === true,
          options.provider,
        ),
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
          ? `Upstream network error (${options.provider}): ${scrubSecrets(err.message)}`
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
    let parsedErrorBody: unknown = null;
    try {
      const text = await response.text();
      if (text) {
        const scrubbedText = scrubSecrets(text);
        try {
          const parsed = JSON.parse(scrubbedText) as { error?: { message?: string } | string };
          parsedErrorBody = parsed;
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
    errorDetail = scrubSecrets(errorDetail);

    if (options.provider === 'z-ai') {
      const zaiConcurrency = extractZaiConcurrencyError(parsedErrorBody);
      if (zaiConcurrency) {
        throw new UpstreamHttpError({
          status: 429,
          message: scrubSecrets(zaiConcurrency.message),
          provider: 'z-ai',
          retryAfterSeconds: retryAfter ?? 30,
          code: `zai_concurrency_${zaiConcurrency.code}`,
        });
      }
    }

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
      retryAfterSeconds:
        response.status === 402
          ? (retryAfter ?? 900)
          : (retryAfter ?? (response.status === 429 ? 30 : 15)),
      ...(response.status === 402 ? { code: 'upstream_402_balance_exhausted' } : {}),
    });
  }

  if (options.request.stream) {
    if (
      options.provider === 'z-ai' &&
      (response.headers.get('content-type') ?? '').toLowerCase().includes('application/json')
    ) {
      const text = await response.text();
      const scrubbed = scrubSecrets(text);
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(scrubbed);
      } catch {
        // non-JSON body
      }
      const zaiConcurrency = extractZaiConcurrencyError(parsed);
      if (zaiConcurrency) {
        throw new UpstreamHttpError({
          status: 429,
          message: scrubSecrets(zaiConcurrency.message),
          provider: 'z-ai',
          retryAfterSeconds: 30,
          code: `zai_concurrency_${zaiConcurrency.code}`,
        });
      }
      throw new UpstreamHttpError({
        status: 502,
        message: `Upstream z-ai returned unexpected JSON body for stream request: ${scrubbed.slice(0, 240)}`,
        provider: 'z-ai',
      });
    }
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
  if (options.provider === 'z-ai') {
    const zaiConcurrency = extractZaiConcurrencyError(rawJson);
    if (zaiConcurrency) {
      throw new UpstreamHttpError({
        status: 429,
        message: scrubSecrets(zaiConcurrency.message),
        provider: 'z-ai',
        retryAfterSeconds: 30,
        code: `zai_concurrency_${zaiConcurrency.code}`,
      });
    }
  }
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
