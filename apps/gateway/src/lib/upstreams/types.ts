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

export interface NormalizedFunctionToolDefinition {
  readonly type: 'function';
  readonly function: {
    readonly name: string;
    readonly description?: string;
    readonly parameters?: Record<string, unknown>;
    readonly strict?: boolean;
  };
  readonly defer_loading?: boolean;
  readonly cache_control?: NormalizedCacheControl;
}

export interface NormalizedToolSearchDefinition {
  readonly type: string;
  readonly name?: string;
  readonly execution?: string;
  readonly description?: string;
  readonly parameters?: Record<string, unknown>;
  readonly cache_control?: NormalizedCacheControl;
  readonly [key: string]: unknown;
}

export type NormalizedToolDefinition =
  | NormalizedFunctionToolDefinition
  | NormalizedToolSearchDefinition;

export function isToolSearchToolType(type: unknown): type is string {
  return (
    typeof type === 'string' &&
    (type === 'tool_search' || type.startsWith('tool_search_tool_'))
  );
}

export function isNormalizedFunctionTool(
  tool: NormalizedToolDefinition,
): tool is NormalizedFunctionToolDefinition {
  return tool.type === 'function' && 'function' in tool && tool.function !== undefined;
}

export interface NormalizedChatRequest {
  readonly zdrRequired?: boolean;
  readonly redactActive?: boolean;
  readonly parallel_tool_calls?: boolean;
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
  readonly prompt_tokens?: number;
  readonly completion_tokens?: number;
  readonly total_tokens?: number;
  readonly prompt_tokens_details?: {
    readonly cached_tokens?: number;
  };
  readonly cache_read_input_tokens?: number;
  readonly cache_creation_input_tokens?: number;
}

export function isJsonResponse(response: Response): boolean {
  return /^application\/(?:[^;\s/]+\+)?json\s*(?:;|$)/i.test(response.headers.get('content-type') ?? '');
}

export function isTokenCount(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

/** Preserve provider extensions, but only accept counters that can be signed and settled. */
export function normalizeOpenAiUsage(raw: unknown): OpenAiUsage | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const usage: Record<string, unknown> = { ...raw };
  for (const key of [
    'prompt_tokens', 'completion_tokens', 'total_tokens', 'input_tokens', 'output_tokens',
    'cache_read_input_tokens', 'cache_creation_input_tokens', 'cachedContentTokenCount',
  ]) {
    if (key in usage && !isTokenCount(usage[key])) delete usage[key];
  }
  for (const key of ['prompt_tokens_details', 'input_tokens_details']) {
    const details = usage[key];
    if (details == null) continue;
    if (typeof details !== 'object' || Array.isArray(details)) {
      delete usage[key];
    } else if ('cached_tokens' in details && !isTokenCount(details.cached_tokens)) {
      const copy: Record<string, unknown> = { ...details };
      delete copy.cached_tokens;
      usage[key] = copy;
    }
  }
  if (usage.prompt_tokens == null && isTokenCount(usage.input_tokens)) usage.prompt_tokens = usage.input_tokens;
  if (usage.completion_tokens == null && isTokenCount(usage.output_tokens)) usage.completion_tokens = usage.output_tokens;
  return usage;
}

/** Some providers report only a total, or all-zero placeholders. Keep estimates out of receipts. */
export function quotaTokenCount(
  prompt: number | null,
  completion: number | null,
  total: number | undefined,
  requestAndResponseSize: number,
): number {
  const split = (prompt ?? 0) + (completion ?? 0);
  if (isTokenCount(total) && total > 0 && (!prompt || !completion)) {
    return isTokenCount(split) ? Math.max(total, split) : total;
  }
  if (isTokenCount(split) && split > 0) return split;
  return Math.max(1, Math.ceil(requestAndResponseSize / 4));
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
    if (isTokenCount(val) && val > 0) return val;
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
    readonly refusal?: string | null;
    readonly reasoning_content?: string | null;
    readonly reasoning?: string | null;
    readonly reasoning_details?: unknown;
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

export type CompatFallback = 'json_schema' | 'tool_arguments' | 'unsupported_param';

export type UpstreamInvocationResult =
  | {
      readonly stream: false;
      readonly completion: OpenAiChatCompletion;
      readonly compatFallbacks?: readonly CompatFallback[];
      /** True strictly when a reactive HTTP 400/422 json_schema retry was actually executed upstream. */
      readonly schemaRetrySpent?: boolean;
      readonly upstreamRequestId: string | null;
      readonly upstreamOrigin: string;
      readonly upstreamModelRequested: string;
      readonly upstreamModelReturned: string | null;
      readonly silentSwapDetected: boolean;
      readonly rateLimitHints?: RateLimitHints;
      readonly rateLimitObservedAtMs?: number;
      /** Start timestamp (ms) of the winning upstream HTTP attempt, excluding prior failed hops. */
      readonly attemptStartedAtMs?: number;
    }
  | {
      readonly stream: true;
      readonly body: ReadableStream<Uint8Array>;
      readonly compatFallbacks?: readonly CompatFallback[];
      /** True strictly when a reactive HTTP 400/422 json_schema retry was actually executed upstream. */
      readonly schemaRetrySpent?: boolean;
      readonly upstreamRequestId: string | null;
      readonly upstreamOrigin: string;
      readonly upstreamModelRequested: string;
      /** Populated by adapters that normalize SSE chunks (e.g. Gemini) so raw upstream modelVersion is preserved. */
      readonly rawModelPromise?: Promise<string | null>;
      readonly rateLimitHints?: RateLimitHints;
      readonly rateLimitObservedAtMs?: number;
      /** Start timestamp (ms) of the winning upstream HTTP attempt, excluding prior failed hops. */
      readonly attemptStartedAtMs?: number;
    };

export class UpstreamHttpError extends Error {
  compatFallbacks?: readonly CompatFallback[];
  schemaRetrySpent?: boolean;
  readonly status: number;
  readonly provider: UpstreamProviderId;
  readonly retryAfterSeconds: number | null;
  readonly code: string;
  readonly wireseal?: WiresealErrorContext;
  readonly rateLimitHints?: RateLimitHints;
  readonly observedAtMs?: number;

  constructor(options: {
    status: number;
    compatFallbacks?: readonly CompatFallback[];
    schemaRetrySpent?: boolean;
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
    this.compatFallbacks = options.compatFallbacks;
    if (options.schemaRetrySpent !== undefined) {
      this.schemaRetrySpent = options.schemaRetrySpent;
    }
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
export const DEFAULT_UPSTREAM_BODY_READ_TIMEOUT_MS = 30_000;
export const ERROR_BODY_READ_TIMEOUT_MS = 10_000;

/**
 * A service binding or injected transport may stop watching the signal before
 * headers arrive. Bound just that wait and leave an accepted SSE body alone.
 */
export async function fetchUpstreamHeaders(
  send: typeof globalThis.fetch,
  url: string,
  init: RequestInit & { signal: AbortSignal; redirect: 'manual' },
): Promise<Response> {
  const { signal } = init;
  signal.throwIfAborted();
  let onAbort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  async function dispatch() {
    const response = await send(url, init);
    if (signal.aborted) {
      void response.body?.cancel().catch(() => {});
      signal.throwIfAborted();
    }
    return response;
  }
  try {
    return await Promise.race([dispatch(), cancelled]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/** Recalculate after headers and each compatibility retry. A zero timeout disables the reader timer. */
export function withinUpstreamDeadline(
  timeoutMs: number,
  { deadlineAtMs, now }: { readonly deadlineAtMs?: number; readonly now?: () => number },
): number {
  if (deadlineAtMs === undefined) return timeoutMs;
  return Math.max(1, Math.min(timeoutMs, deadlineAtMs - (now ?? Date.now)()));
}

export interface ReadBodyWithCapOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export async function readResponseTextWithCap(
  response: Response,
  maxBytes: number,
  provider: UpstreamProviderId,
  options?: ReadBodyWithCapOptions,
): Promise<string> {
  const timeoutMs = options?.timeoutMs;
  const signal = options?.signal;
  const contentLengthRaw = response.headers.get('content-length');
  if (contentLengthRaw) {
    const declaredBytes = Number.parseInt(contentLengthRaw.trim(), 10);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      void response.body?.cancel().catch(() => {});
      throw new UpstreamHttpError({
        status: 502,
        provider,
        message: `Upstream ${provider} response body (${declaredBytes} bytes) exceeds ${maxBytes} byte limit`,
        retryAfterSeconds: 15,
        code: 'upstream_response_too_large',
      });
    }
  }

  if (signal?.aborted) {
    void response.body?.cancel().catch(() => {});
    throw new ClientAbortedError();
  }

  const reader = response.body?.getReader();
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  let onClientAbort: (() => void) | undefined;

  const readBody = async (): Promise<string> => {
    if (!reader) {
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
    const decoder = new TextDecoder();
    const parts: string[] = [];
    let totalBytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        const tail = decoder.decode();
        if (tail) parts.push(tail);
        return parts.join('');
      }
      if (!value.byteLength) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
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
  };

  try {
    const hasDeadline = typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0;
    if (!hasDeadline && !signal) return await readBody();
    // Race once per body. Racing each chunk retains a handler per read until the deadline settles.
    const deadline = new Promise<never>((_, reject) => {
      if (hasDeadline) {
        timeoutHandle = setTimeout(() => reject(new UpstreamHttpError({
          status: 504,
          provider,
          message: `Upstream body read timeout (${provider}) after ${timeoutMs}ms`,
          retryAfterSeconds: 15,
          code: 'upstream_body_timeout',
        })), timeoutMs);
      }
      if (signal) {
        onClientAbort = () => reject(new ClientAbortedError());
        signal.addEventListener('abort', onClientAbort, { once: true });
      }
    });
    return await Promise.race([readBody(), deadline]);
  } catch (err) {
    // Cancellation settles pending reads immediately, but the transport's cleanup may stall.
    void reader?.cancel().catch(() => {});
    if (signal?.aborted) throw new ClientAbortedError();
    throw err;
  } finally {
    if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
    if (onClientAbort) signal?.removeEventListener('abort', onClientAbort);
    reader?.releaseLock();
  }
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

const SENSITIVE_UPSTREAM_IDENTIFIER_KEYS = new Set([
  'account_id',
  'accountid',
  'org_id',
  'organization_id',
  'tenant_id',
  'user_id',
]);

/**
 * Redacts raw upstream provider account / organization / tenant identifiers from
 * plain-text error messages (e.g. NVIDIA NIM `Not found for account '<id>'`).
 * For structured JSON payloads, use `redactUpstreamAccountFieldsInJson()` first
 * so numeric/null identifier fields remain valid JSON.
 */
export function scrubUpstreamAccountIdentifiers(text: string): string {
  if (!text) return text;
  return text
    .replace(/\bfor account\s+\\?['"][^'"\\]{1,128}\\?['"]/gi, "for account '[REDACTED]'")
    .replace(
      /(\b(?:account_id|accountId|org_id|organization_id|tenant_id|user_id)\\?["']?\s*[:=]\s*\\?["']?)[^"',}\s\\]{4,128}/gi,
      '$1[REDACTED]',
    );
}

/**
 * Structurally redacts upstream identifier fields inside already-parsed JSON payloads
 * without corrupting JSON syntax (preserving `null` and quoting redacted string/number values).
 * Also parses and re-serializes nested JSON strings (e.g. `error.metadata.raw`).
 */
export function redactUpstreamAccountFieldsInJson(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        const nested = JSON.parse(trimmed) as unknown;
        return JSON.stringify(redactUpstreamAccountFieldsInJson(nested, depth + 1));
      } catch {
        // Fall back to plain-text scrubbing for non-JSON strings
      }
    }
    return scrubUpstreamAccountIdentifiers(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactUpstreamAccountFieldsInJson(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_UPSTREAM_IDENTIFIER_KEYS.has(k.toLowerCase())) {
        out[k] = v === null || v === undefined ? v : '[REDACTED]';
      } else {
        out[k] = redactUpstreamAccountFieldsInJson(v, depth + 1);
      }
    }
    return out;
  }
  return value;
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
