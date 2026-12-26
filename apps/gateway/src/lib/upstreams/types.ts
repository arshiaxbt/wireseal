// SPDX-License-Identifier: AGPL-3.0-only
import type { UpstreamProviderId, WiresealErrorContext } from '@wireseal/shared';
import type { RateLimitHints } from '../rate-limit-headers.js';

export type ReasoningEffort = 'low' | 'medium' | 'high';

export interface NormalizedImageUrl {
  readonly url: string;
  readonly detail?: 'auto' | 'low' | 'high';
}

export interface NormalizedInputAudio {
  readonly data: string;
  readonly format: string;
}

export interface NormalizedVideoUrl {
  readonly url: string;
}

export interface NormalizedCacheControl {
  readonly type: string;
  readonly ttl?: string;
  readonly [key: string]: unknown;
}

export type NormalizedContentPart =
  | { readonly type: 'text'; readonly text: string; readonly cache_control?: NormalizedCacheControl }
  | {
      readonly type: 'image_url';
      readonly image_url: NormalizedImageUrl;
      readonly cache_control?: NormalizedCacheControl;
    }
  | { readonly type: 'input_audio'; readonly input_audio: NormalizedInputAudio }
  | { readonly type: 'video_url'; readonly video_url: NormalizedVideoUrl };

export interface NormalizedToolCall {
  readonly id: string;
  readonly type: 'function';
  readonly function: {
    readonly name: string;
    readonly arguments: string;
  };
}

export interface NormalizedMessage {
  readonly role: 'system' | 'developer' | 'user' | 'assistant' | 'tool';
  readonly content: string | readonly NormalizedContentPart[] | null;
  readonly name?: string;
  readonly tool_call_id?: string;
  readonly tool_calls?: readonly NormalizedToolCall[];
  readonly reasoning_content?: string;
}

export interface NormalizedToolDefinition {
  readonly type: 'function';
  readonly function: {
    readonly name: string;
    readonly description?: string;
    readonly parameters?: Record<string, unknown>;
    readonly strict?: boolean;
  };
  readonly cache_control?: NormalizedCacheControl;
}

export interface NormalizedChatRequest {
  readonly model: string;
  readonly messages: readonly NormalizedMessage[];
  readonly stream: boolean;
  readonly temperature?: number;
  readonly top_p?: number;
  readonly max_tokens?: number;
  readonly stop?: string | readonly string[];
  readonly tools?: readonly NormalizedToolDefinition[];
  readonly tool_choice?: unknown;
  readonly reasoning_effort?: ReasoningEffort;
  readonly logprobs?: boolean;
  readonly top_logprobs?: number;
  readonly seed?: number;
  readonly response_format?: unknown;
  readonly user?: string;
  readonly safety_identifier?: string;
  readonly kado_web_search?: string;
  readonly prompt_cache_key?: string;
}

export interface OpenAiUsage {
  readonly prompt_tokens: number;
  readonly completion_tokens: number;
  readonly total_tokens: number;
  readonly prompt_tokens_details?: {
    readonly cached_tokens?: number;
  };
  readonly cache_read_input_tokens?: number;
  readonly cache_creation_input_tokens?: number;
}

/**
 * Extracts upstream prompt-cache read token count across OpenAI (`prompt_tokens_details.cached_tokens`),
 * Anthropic (`cache_read_input_tokens`), OpenAI Responses (`input_tokens_details.cached_tokens`),
 * and Google Gemini (`cachedContentTokenCount`) usage payloads.
 */
export function extractCachedReadTokens(usage: unknown): number {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) {
    return 0;
  }
  const u = usage as {
    prompt_tokens_details?: { cached_tokens?: unknown };
    input_tokens_details?: { cached_tokens?: unknown };
    cache_read_input_tokens?: unknown;
    cachedContentTokenCount?: unknown;
  };
  const candidates = [
    u.prompt_tokens_details?.cached_tokens,
    u.input_tokens_details?.cached_tokens,
    u.cache_read_input_tokens,
    u.cachedContentTokenCount,
  ];
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return Math.floor(val);
    }
  }
  return 0;
}

export interface NormalizedLegacyFunctionCall {
  readonly name: string;
  readonly arguments?: string;
}

export interface OpenAiChatCompletionChoice {
  readonly index: number;
  readonly message: {
    readonly role: 'assistant';
    readonly content: string | null;
    readonly reasoning_content?: string | null;
    readonly reasoning?: string | null;
    readonly tool_calls?: readonly NormalizedToolCall[];
    readonly function_call?: NormalizedLegacyFunctionCall | null;
  };
  readonly finish_reason: string | null;
  readonly logprobs?: unknown;
}

export interface OpenAiChatCompletion {
  readonly id: string;
  readonly object: 'chat.completion';
  readonly created: number;
  readonly model: string;
  readonly choices: readonly OpenAiChatCompletionChoice[];
  readonly usage?: OpenAiUsage;
}

export type UpstreamInvocationResult =
  | {
      readonly stream: false;
      readonly completion: OpenAiChatCompletion;
      readonly upstreamRequestId: string | null;
      readonly upstreamOrigin: string;
      readonly upstreamModelRequested: string;
      readonly upstreamModelReturned: string | null;
      readonly silentSwapDetected: boolean;
      readonly rateLimitHints?: RateLimitHints;
      readonly rateLimitObservedAtMs?: number;
    }
  | {
      readonly stream: true;
      readonly body: ReadableStream<Uint8Array>;
      readonly upstreamRequestId: string | null;
      readonly upstreamOrigin: string;
      readonly upstreamModelRequested: string;
      /** Populated by adapters that normalize SSE chunks (e.g. Gemini) so raw upstream modelVersion is preserved. */
      readonly rawModelPromise?: Promise<string | null>;
      readonly rateLimitHints?: RateLimitHints;
      readonly rateLimitObservedAtMs?: number;
    };

export class UpstreamHttpError extends Error {
  readonly status: number;
  readonly provider: UpstreamProviderId;
  readonly retryAfterSeconds: number | null;
  readonly code: string;
  readonly wireseal?: WiresealErrorContext;
  readonly rateLimitHints?: RateLimitHints;
  readonly observedAtMs?: number;

  constructor(options: {
    status: number;
    message: string;
    provider: UpstreamProviderId;
    retryAfterSeconds?: number | null;
    code?: string;
    wireseal?: WiresealErrorContext;
    rateLimitHints?: RateLimitHints;
    observedAtMs?: number;
  }) {
    super(options.message);
    this.name = 'UpstreamHttpError';
    this.status = options.status;
    this.provider = options.provider;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
    this.code = options.code ?? `upstream_${options.status}`;
    if (options.wireseal) {
      this.wireseal = options.wireseal;
    }
    if (options.rateLimitHints) {
      this.rateLimitHints = options.rateLimitHints;
    }
    if (options.observedAtMs !== undefined) {
      this.observedAtMs = options.observedAtMs;
    }
  }
}

export const MAX_UPSTREAM_RESPONSE_BYTES = 16 * 1024 * 1024;
export const MAX_UPSTREAM_ERROR_BODY_BYTES = 256 * 1024;

export class ClientAbortedError extends Error {
  constructor(message = 'Client disconnected before upstream completed.') {
    super(message);
    this.name = 'ClientAbortedError';
  }
}

/**
 * Stream-reads an upstream HTTP response body up to `maxBytes` (default 16 MiB for
 * non-streaming completions) so oversized or malicious chunked upstream responses
 * fail fast without OOM-crashing Cloudflare Workers.
 */
export async function readResponseTextWithCap(
  response: Response,
  maxBytes: number,
  provider: UpstreamProviderId,
): Promise<string> {
  const contentLengthRaw = response.headers.get('content-length');
  if (contentLengthRaw) {
    const declaredBytes = Number.parseInt(contentLengthRaw.trim(), 10);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      await response.body?.cancel().catch(() => {});
      throw new UpstreamHttpError({
        status: 502,
        provider,
        message: `Upstream ${provider} response body (${declaredBytes} bytes) exceeds ${maxBytes} byte limit`,
        retryAfterSeconds: 15,
        code: 'upstream_response_too_large',
      });
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new UpstreamHttpError({
        status: 502,
        provider,
        message: `Upstream ${provider} response body exceeds ${maxBytes} byte limit`,
        retryAfterSeconds: 15,
        code: 'upstream_response_too_large',
      });
    }
    return text;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let totalBytes = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        const tail = decoder.decode();
        if (tail) parts.push(tail);
        break;
      }
      if (value && value.byteLength > 0) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new UpstreamHttpError({
            status: 502,
            provider,
            message: `Upstream ${provider} response body exceeded ${maxBytes} byte limit`,
            retryAfterSeconds: 15,
            code: 'upstream_response_too_large',
          });
        }
        parts.push(decoder.decode(value, { stream: true }));
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }

  return parts.join('');
}

export class SecurityPolicyError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = 'SecurityPolicyError';
    this.code = code;
  }
}

export function parseRetryAfterSeconds(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  const asSeconds = Number.parseInt(trimmed, 10);
  if (/^\d+$/.test(trimmed) && Number.isFinite(asSeconds) && asSeconds >= 0) {
    return asSeconds;
  }
  const asDate = Date.parse(trimmed);
  if (Number.isFinite(asDate)) {
    return Math.max(1, Math.ceil((asDate - Date.now()) / 1000));
  }
  return null;
}

/**
 * Redacts raw upstream provider account / organization / tenant identifiers from
 * error payloads (e.g. NVIDIA NIM `Not found for account '<id>'` relayed via Kilo/OpenRouter).
 */
export function scrubUpstreamAccountIdentifiers(text: string): string {
  if (!text) return text;
  return text
    .replace(/\bfor account\s+\\?['"][^'"\\]{1,128}\\?['"]/gi, "for account '[REDACTED]'")
    .replace(
      /(\b(?:account_id|accountId|org_id|organization_id|tenant_id)\\?["']?\s*[:=]\s*\\?["']?)[^"',}\s\\]{4,128}/gi,
      '$1[REDACTED]',
    );
}

export function extractUpstreamRequestId(headers: Headers): string | null {
  const candidates = [
    headers.get('x-request-id'),
    headers.get('x-groq-id'),
    headers.get('x-openrouter-request-id'),
    headers.get('x-goog-request-id'),
    headers.get('cf-ray'),
  ];
  for (const val of candidates) {
    if (val && val.trim().length > 0) {
      return val.trim().slice(0, 256);
    }
  }
  return null;
}
