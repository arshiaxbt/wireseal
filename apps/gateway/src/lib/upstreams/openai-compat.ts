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

/** Providers known to accept OpenAI `stream_options: { include_usage: true }`. */
const STREAM_OPTIONS_CAPABLE_PROVIDERS = new Set<OpenAiCompatProviderId>([
  'openrouter',
  'pollinations-byop',
  'groq',
  'nvidia-nim',
  'kilo-gateway',
  'sambanova',
  'requesty',
  'modelscope',
]);

/** Providers that accept `reasoning_effort` across reasoning-capable models. */
const REASONING_EFFORT_CAPABLE_PROVIDERS = new Set<OpenAiCompatProviderId>([
  'openrouter',
  'kilo-gateway',
  'requesty',
]);

const POLLINATIONS_REASONING_EFFORT_MODEL_REGEX =
  /(?:gpt-6|kimi-k3|grok-4|glm-5\.3|nemotron-3-ultra|deepseek-v4|mistral-large-4|muse-spark-open)/i;

/** Strict providers that reject OpenAI structured-outputs `tools[].function.strict`. */
const STRICT_TOOL_REJECTING_PROVIDERS = new Set<OpenAiCompatProviderId>([
  'groq',
  'sambanova',
  'cloudflare-workers-ai',
  'cohere',
  'z-ai',
  'nvidia-nim',
  'modelscope',
]);

/** Strict providers that reject `seed` and `user` request parameters. */
const SEED_USER_UNSUPPORTED_PROVIDERS = new Set<OpenAiCompatProviderId>([
  'z-ai',
  'cohere',
  'cloudflare-workers-ai',
  'sambanova',
  'modelscope',
]);

/** Providers that reject `response_format: { type: 'json_schema', ... }` and require `json_object`. */
const JSON_SCHEMA_DOWNGRADE_PROVIDERS = new Set<OpenAiCompatProviderId>([
  'sambanova',
  'z-ai',
  'cohere',
  'modelscope',
  'cloudflare-workers-ai',
]);

/** Providers that reject `assistant.content: null` even when `tool_calls` is present. */
const COERCE_NULL_ASSISTANT_CONTENT_PROVIDERS = new Set<OpenAiCompatProviderId>([
  'cloudflare-workers-ai',
  'cohere',
  'z-ai',
  'modelscope',
]);

const POLLINATIONS_TIGHT_BUDGET_RETRY_MAX_TOKENS = 1024;
const CLOUDFLARE_DEFAULT_MAX_TOKENS = 4096;
const POLLINATIONS_DEFAULT_MAX_TOKENS = 4096;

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
const BALANCE_EXHAUSTED_TEXT_REGEX =
  /more than your balance|needs about \$|insufficient.*(?:pollen|balance|credits?|funds)|(?:pollen|credit|account)\s+balance.*(?:exhausted|depleted|insufficient|too low|exceeded)|not enough.*(?:pollen|credits?|balance)/i;
const POLLINATIONS_TIGHT_BUDGET_PREAUTH_REGEX =
  /more than your balance|needs about \$|estimated.*\$|exceeds.*balance|reduce.*max_tokens|max_tokens.*too (?:high|large)|pre-?auth/i;
const ZERO_BALANCE_REGEX = /balance\s*(?:of\s*|is\s*|:\s*)?\$?0(?:\.0+)?(?!(?:\.\d|\d))/i;

function isBalanceExhaustedErrorText(text: string): boolean {
  return BALANCE_EXHAUSTED_TEXT_REGEX.test(text);
}

function shouldRetryPollinationsTightBudget(
  provider: OpenAiCompatProviderId,
  status: number,
  errorDetail: string,
  attemptedMaxTokens: number | undefined,
): boolean {
  if (provider !== 'pollinations-byop') return false;
  if (
    typeof attemptedMaxTokens !== 'number' ||
    !Number.isFinite(attemptedMaxTokens) ||
    attemptedMaxTokens <= POLLINATIONS_TIGHT_BUDGET_RETRY_MAX_TOKENS
  ) {
    return false;
  }
  const isBudgetError =
    status === 402 || (status === 400 && isBalanceExhaustedErrorText(errorDetail));
  if (!isBudgetError) return false;
  if (ZERO_BALANCE_REGEX.test(errorDetail)) return false;
  return POLLINATIONS_TIGHT_BUDGET_PREAUTH_REGEX.test(errorDetail);
}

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

function extractUpstreamErrorDetail(parsed: unknown, fallback: string): string {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return fallback;
  }
  const obj = parsed as {
    error?:
      | {
          message?: unknown;
          msg?: unknown;
          metadata?: { raw?: unknown };
        }
      | string;
    errors?: ReadonlyArray<{ message?: unknown; code?: unknown } | string>;
    message?: unknown;
    detail?: unknown;
  };

  if (typeof obj.error === 'string' && obj.error.trim().length > 0) {
    return obj.error.trim();
  }
  if (obj.error && typeof obj.error === 'object' && !Array.isArray(obj.error)) {
    const baseMsg =
      (typeof obj.error.message === 'string' && obj.error.message.trim()) ||
      (typeof obj.error.msg === 'string' && obj.error.msg.trim()) ||
      '';
    const rawMeta =
      typeof obj.error.metadata?.raw === 'string' && obj.error.metadata.raw.trim().length > 0
        ? obj.error.metadata.raw.trim()
        : '';
    if (baseMsg && rawMeta && !baseMsg.includes(rawMeta)) {
      return `${baseMsg} (${rawMeta.slice(0, 240)})`;
    }
    if (baseMsg) return baseMsg;
    if (rawMeta) return rawMeta.slice(0, 300);
  }

  // Cloudflare Workers AI envelope: { success: false, errors: [{ code, message }] }
  if (Array.isArray(obj.errors) && obj.errors.length > 0) {
    const parts = obj.errors
      .map((entry) => {
        if (typeof entry === 'string') return entry.trim();
        if (entry && typeof entry === 'object') {
          const msg = typeof entry.message === 'string' ? entry.message.trim() : '';
          const code =
            entry.code !== undefined && entry.code !== null ? String(entry.code).trim() : '';
          if (msg && code) return `[${code}] ${msg}`;
          return msg || code;
        }
        return '';
      })
      .filter(Boolean);
    if (parts.length > 0) {
      return parts.join('; ').slice(0, 400);
    }
  }

  // Cohere top-level `{ message: "..." }`
  if (typeof obj.message === 'string' && obj.message.trim().length > 0) {
    return obj.message.trim();
  }

  // NVIDIA NIM / FastAPI `{ detail: "..." | [{ msg: "..." }] }`
  if (typeof obj.detail === 'string' && obj.detail.trim().length > 0) {
    return obj.detail.trim();
  }
  if (Array.isArray(obj.detail) && obj.detail.length > 0) {
    const detailText = obj.detail
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object' && typeof (item as { msg?: unknown }).msg === 'string') {
          return (item as { msg: string }).msg.trim();
        }
        return '';
      })
      .filter(Boolean)
      .join('; ');
    if (detailText) return detailText.slice(0, 400);
  }

  return fallback;
}

function extractHttp200ErrorEnvelope(
  parsed: unknown,
  provider: OpenAiCompatProviderId,
  scrubSecrets: (text: string) => string,
): UpstreamHttpError | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as {
    error?: unknown;
    choices?: unknown;
  };
  if (!obj.error) {
    return null;
  }
  if (Array.isArray(obj.choices) && obj.choices.length > 0) {
    return null;
  }

  const detail = scrubSecrets(
    extractUpstreamErrorDetail(parsed, `Upstream ${provider} returned an error envelope in HTTP 200 response`),
  );

  let rawCode: number | null = null;
  if (typeof obj.error === 'object' && obj.error !== null && !Array.isArray(obj.error)) {
    const errObj = obj.error as {
      code?: unknown;
      status?: unknown;
      metadata?: { status?: unknown; code?: unknown };
    };
    for (const candidate of [errObj.code, errObj.status, errObj.metadata?.status, errObj.metadata?.code]) {
      const num = typeof candidate === 'number' ? candidate : Number(candidate);
      if (Number.isInteger(num) && num >= 400 && num <= 599) {
        rawCode = num;
        break;
      }
    }
  }

  if (rawCode === 402 || isBalanceExhaustedErrorText(detail)) {
    return new UpstreamHttpError({
      status: 402,
      message: detail,
      provider,
      retryAfterSeconds: 900,
      code: 'upstream_402_balance_exhausted',
    });
  }
  if (rawCode === 429) {
    return new UpstreamHttpError({
      status: 429,
      message: detail,
      provider,
      retryAfterSeconds: 30,
      code: 'upstream_200_rate_limited',
    });
  }
  if (rawCode !== null) {
    const mappedStatus = rawCode === 502 ? 502 : rawCode >= 500 ? 503 : rawCode;
    return new UpstreamHttpError({
      status: mappedStatus,
      message: detail,
      provider,
      retryAfterSeconds: 15,
      code: `upstream_200_error_${rawCode}`,
    });
  }

  return new UpstreamHttpError({
    status: 502,
    message: detail,
    provider,
    retryAfterSeconds: 15,
    code: 'upstream_200_error_envelope',
  });
}

export interface InvokeOpenAiCompatOptions {
  readonly provider: OpenAiCompatProviderId;
  readonly upstreamModelId: string;
  readonly servedModelId: string;
  readonly request: NormalizedChatRequest;
  readonly apiKey?: string;
  /** Strictly controls whether `logprobs`/`top_logprobs` may be forwarded upstream. */
  readonly supportsLogprobs?: boolean;
  /** Canonical model maximum output tokens ceiling used for safe `max_tokens` clamping. */
  readonly maxOutputTokens?: number;
  /** Reference paid output price ($ per 1M output tokens) for Pollinations Pollen pre-auth safety caps. */
  readonly outputPricePer1M?: number;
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

const MISTRAL_VALID_TOOL_CALL_ID_REGEX = /^[a-zA-Z0-9]{9}$/;
const BASE62_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

function hashToBase62Fixed9(input: string, salt: number): string {
  let h1 = 0x811c9dc5 ^ salt;
  let h2 = 0x9e3779b9 ^ (salt * 31);
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((ch + i) & 0xff), 0x85ebca6b) >>> 0;
  }
  let out = '';
  let v1 = h1 >>> 0;
  let v2 = h2 >>> 0;
  for (let i = 0; i < 9; i++) {
    const mix = i < 5 ? v1 : v2;
    out += BASE62_ALPHABET[mix % BASE62_ALPHABET.length]!;
    if (i < 5) {
      v1 = Math.floor(v1 / 62) ^ ((v2 >>> (i * 3)) & 0x3f);
    } else {
      v2 = Math.floor(v2 / 62) ^ ((h1 >>> ((i - 5) * 4)) & 0x3f);
    }
  }
  return out;
}

function createMistralToolCallIdNormalizer(): (rawId: string) => string {
  const forward = new Map<string, string>();
  const used = new Set<string>();

  return (rawId: string): string => {
    const existing = forward.get(rawId);
    if (existing) return existing;

    if (MISTRAL_VALID_TOOL_CALL_ID_REGEX.test(rawId) && !used.has(rawId)) {
      forward.set(rawId, rawId);
      used.add(rawId);
      return rawId;
    }

    for (let salt = 0; salt < 64; salt++) {
      const candidate = hashToBase62Fixed9(rawId, salt);
      if (!used.has(candidate)) {
        forward.set(rawId, candidate);
        used.add(candidate);
        return candidate;
      }
    }
    const fallback = `m${String(used.size).padStart(8, '0').slice(-8)}`;
    forward.set(rawId, fallback);
    used.add(fallback);
    return fallback;
  };
}

/**
 * Computes a Pollen-safe `max_tokens` ceiling for Pollinations BYOP models so a starter `$0.25`
 * Quest Pollen balance never fails on Request #1 due to uncapped 64K-128K output pre-authorization.
 */
export function resolvePollinationsSafeMaxTokensCap(
  upstreamModelId: string,
  outputPricePer1M?: number,
): number {
  const slug = upstreamModelId.trim().toLowerCase();
  if (/gpt-6(?:\.[23])?-astra\b/.test(slug) || (outputPricePer1M !== undefined && outputPricePer1M >= 20)) {
    return 4096;
  }
  if (/kimi-k3\.1-pro\b/.test(slug)) {
    return 12288;
  }
  if (/kimi-k3\b/.test(slug) || (outputPricePer1M !== undefined && outputPricePer1M >= 10)) {
    return 8192;
  }
  if (outputPricePer1M !== undefined && outputPricePer1M >= 8) {
    return 12288;
  }
  return 16384;
}

function resolveEffectiveMaxTokens(options: {
  readonly provider: OpenAiCompatProviderId;
  readonly upstreamModelId: string;
  readonly requestedMaxTokens?: number;
  readonly maxOutputTokens?: number;
  readonly outputPricePer1M?: number;
}): number | undefined {
  const caps: number[] = [];
  if (
    typeof options.maxOutputTokens === 'number' &&
    Number.isFinite(options.maxOutputTokens) &&
    options.maxOutputTokens > 0
  ) {
    caps.push(Math.floor(options.maxOutputTokens));
  }

  // Provider-specific tighter output ceilings verified against live upstream catalogs
  if (options.provider === 'requesty') {
    if (/gemma-4-31b/i.test(options.upstreamModelId)) {
      caps.push(8192);
    } else if (/nemotron-3-nano-omni/i.test(options.upstreamModelId)) {
      caps.push(20480);
    }
  }

  const effectiveModelCap = caps.length > 0 ? Math.min(...caps) : undefined;
  const requested =
    typeof options.requestedMaxTokens === 'number' &&
    Number.isFinite(options.requestedMaxTokens) &&
    options.requestedMaxTokens > 0
      ? Math.floor(options.requestedMaxTokens)
      : undefined;

  if (options.provider === 'pollinations-byop') {
    let pollCap = resolvePollinationsSafeMaxTokensCap(
      options.upstreamModelId,
      options.outputPricePer1M,
    );
    if (effectiveModelCap !== undefined) {
      pollCap = Math.min(pollCap, effectiveModelCap);
    }
    return Math.max(1, Math.min(requested ?? POLLINATIONS_DEFAULT_MAX_TOKENS, pollCap));
  }

  if (options.provider === 'cloudflare-workers-ai') {
    if (requested !== undefined) {
      return Math.max(1, effectiveModelCap !== undefined ? Math.min(requested, effectiveModelCap) : requested);
    }
    return Math.min(CLOUDFLARE_DEFAULT_MAX_TOKENS, effectiveModelCap ?? CLOUDFLARE_DEFAULT_MAX_TOKENS);
  }

  if (requested !== undefined) {
    return Math.max(1, effectiveModelCap !== undefined ? Math.min(requested, effectiveModelCap) : requested);
  }

  return undefined;
}

function sanitizeMessagesForProvider(
  messages: readonly NormalizedMessage[],
  provider: OpenAiCompatProviderId,
  upstreamModelId: string,
  preservesCacheControl: boolean,
): readonly Record<string, unknown>[] {
  const isNativeOpenAiModel = /^openai\//i.test(upstreamModelId);
  const allowsDeveloperRole =
    (provider === 'openrouter' || provider === 'pollinations-byop') && isNativeOpenAiModel;
  const isMistralModel = /mistral/i.test(upstreamModelId);
  const coerceNullAssistantContent =
    COERCE_NULL_ASSISTANT_CONTENT_PROVIDERS.has(provider) || isMistralModel;
  const normalizeMistralId = isMistralModel ? createMistralToolCallIdNormalizer() : null;

  return messages.map((msg) => {
    const role = msg.role === 'developer' && !allowsDeveloperRole ? 'system' : msg.role;

    let content: unknown = msg.content;
    if (Array.isArray(msg.content)) {
      const parts = preservesCacheControl
        ? msg.content
        : msg.content.map(stripCacheControlFromPart);
      const hasPreservedCacheControl =
        preservesCacheControl &&
        parts.some((p) => 'cache_control' in p && p.cache_control !== undefined);
      const allTextParts = parts.every((p) => p.type === 'text');

      if (allTextParts && !hasPreservedCacheControl) {
        content = parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n\n');
      } else {
        content = parts;
      }
    } else if (role === 'assistant' && msg.content === null && coerceNullAssistantContent) {
      content = '';
    }

    const sanitized: Record<string, unknown> = {
      role,
      content,
    };

    if (msg.name !== undefined) {
      sanitized.name = msg.name;
    }

    if (msg.tool_call_id !== undefined) {
      sanitized.tool_call_id = normalizeMistralId
        ? normalizeMistralId(msg.tool_call_id)
        : msg.tool_call_id;
    }

    if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
      sanitized.tool_calls = normalizeMistralId
        ? msg.tool_calls.map((tc) => ({
            ...tc,
            id: normalizeMistralId(tc.id),
          }))
        : msg.tool_calls;
    }

    // Intentionally omit `reasoning_content` from outgoing request messages on ALL providers
    // so Turn-2 replay never triggers HTTP 400 on strict OpenAI-compat upstreams.
    return sanitized;
  });
}

function sanitizeToolsForProvider(
  tools: readonly NormalizedToolDefinition[],
  provider: OpenAiCompatProviderId,
  upstreamModelId: string,
  preservesCacheControl: boolean,
): readonly Record<string, unknown>[] {
  const stripStrict =
    STRICT_TOOL_REJECTING_PROVIDERS.has(provider) ||
    (provider === 'pollinations-byop' && !/^openai\//i.test(upstreamModelId));

  return tools.map((tool) => {
    const fn: Record<string, unknown> = {
      name: tool.function.name,
      ...(tool.function.description !== undefined ? { description: tool.function.description } : {}),
      parameters: tool.function.parameters ?? { type: 'object', properties: {} },
      ...(!stripStrict && tool.function.strict !== undefined ? { strict: tool.function.strict } : {}),
    };

    return {
      type: tool.type,
      function: fn,
      ...(preservesCacheControl && tool.cache_control !== undefined
        ? { cache_control: tool.cache_control }
        : {}),
    };
  });
}

function sanitizeResponseFormatForProvider(
  responseFormat: unknown,
  provider: OpenAiCompatProviderId,
  upstreamModelId: string,
): unknown {
  if (responseFormat === undefined) return undefined;
  if (provider === 'pollinations-byop' && /muse-spark-open\b/i.test(upstreamModelId)) {
    return undefined;
  }
  if (
    JSON_SCHEMA_DOWNGRADE_PROVIDERS.has(provider) &&
    responseFormat &&
    typeof responseFormat === 'object' &&
    !Array.isArray(responseFormat) &&
    (responseFormat as { type?: unknown }).type === 'json_schema'
  ) {
    return { type: 'json_object' };
  }
  return responseFormat;
}

function getPollinationsUnsupportedParams(upstreamModelId: string): ReadonlySet<string> {
  const slug = upstreamModelId.trim().toLowerCase();
  if (/gpt-6/i.test(slug) || /grok-4\.20\b/i.test(slug)) {
    return new Set(['temperature', 'top_p', 'stop', 'seed']);
  }
  if (/kimi-k3\.1-pro\b/i.test(slug)) {
    return new Set(['temperature', 'top_p', 'seed']);
  }
  if (/kimi-k3\b/i.test(slug)) {
    return new Set(['top_p', 'seed']);
  }
  if (/grok-4\.7\b/i.test(slug)) {
    return new Set(['stop']);
  }
  if (/muse-spark-open\b/i.test(slug)) {
    return new Set(['seed', 'response_format']);
  }
  return new Set();
}

function buildPayload(
  request: NormalizedChatRequest,
  upstreamModelId: string,
  supportsLogprobs: boolean,
  provider: OpenAiCompatProviderId,
  maxOutputTokens?: number,
  outputPricePer1M?: number,
): Record<string, unknown> {
  const preservesCacheControl = CACHE_CONTROL_CAPABLE_PROVIDERS.has(provider);
  const pollBlockedParams =
    provider === 'pollinations-byop'
      ? getPollinationsUnsupportedParams(upstreamModelId)
      : new Set<string>();

  const payload: Record<string, unknown> = {
    model: upstreamModelId,
    messages: sanitizeMessagesForProvider(
      request.messages,
      provider,
      upstreamModelId,
      preservesCacheControl,
    ),
    stream: request.stream,
  };

  if (request.stream && STREAM_OPTIONS_CAPABLE_PROVIDERS.has(provider)) {
    payload.stream_options = { include_usage: true };
  }

  if (request.temperature !== undefined && !pollBlockedParams.has('temperature')) {
    payload.temperature = request.temperature;
  }
  if (request.top_p !== undefined && !pollBlockedParams.has('top_p')) {
    payload.top_p = request.top_p;
  }

  const effectiveMaxTokens = resolveEffectiveMaxTokens({
    provider,
    upstreamModelId,
    requestedMaxTokens: request.max_tokens,
    maxOutputTokens,
    outputPricePer1M,
  });
  if (effectiveMaxTokens !== undefined) {
    payload.max_tokens = effectiveMaxTokens;
  }

  if (request.stop !== undefined && !pollBlockedParams.has('stop')) {
    payload.stop = request.stop;
  }

  const hasTools = request.tools !== undefined && request.tools.length > 0;
  if (hasTools) {
    payload.tools = sanitizeToolsForProvider(
      request.tools!,
      provider,
      upstreamModelId,
      preservesCacheControl,
    );
  }
  // ONLY emit `tool_choice` when `tools` is present and non-empty (prevents HTTP 400 on strict providers!)
  if (hasTools && request.tool_choice !== undefined) {
    payload.tool_choice = request.tool_choice;
  }

  const allowsReasoningEffort =
    REASONING_EFFORT_CAPABLE_PROVIDERS.has(provider) ||
    (provider === 'pollinations-byop' &&
      POLLINATIONS_REASONING_EFFORT_MODEL_REGEX.test(upstreamModelId));
  if (request.reasoning_effort !== undefined && allowsReasoningEffort) {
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

  if (
    request.seed !== undefined &&
    !SEED_USER_UNSUPPORTED_PROVIDERS.has(provider) &&
    !pollBlockedParams.has('seed')
  ) {
    payload.seed = request.seed;
  }

  const sanitizedResponseFormat = sanitizeResponseFormatForProvider(
    request.response_format,
    provider,
    upstreamModelId,
  );
  if (sanitizedResponseFormat !== undefined && !pollBlockedParams.has('response_format')) {
    payload.response_format = sanitizedResponseFormat;
  }

  if (request.user !== undefined && !SEED_USER_UNSUPPORTED_PROVIDERS.has(provider)) {
    payload.user = request.user;
  }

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

  const executeUpstreamPost = async (bodyPayload: Record<string, unknown>): Promise<Response> => {
    const abortController = new AbortController();
    let timedOut = false;
    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      abortController.abort(new Error(`Upstream TTFB timeout after ${ttfbTimeoutMs}ms`));
    }, ttfbTimeoutMs);

    try {
      return await options.fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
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
  };

  const payload = buildPayload(
    options.request,
    options.upstreamModelId,
    options.supportsLogprobs === true,
    options.provider,
    options.maxOutputTokens,
    options.outputPricePer1M,
  );

  let response = await executeUpstreamPost(payload);

  const readErrorPayload = async (
    failedResponse: Response,
  ): Promise<{ readonly errorDetail: string; readonly parsedErrorBody: unknown }> => {
    let errorDetail = `Upstream ${options.provider} returned HTTP ${failedResponse.status}`;
    let parsedErrorBody: unknown = null;
    try {
      const text = await failedResponse.text();
      if (text) {
        const scrubbedText = scrubSecrets(text);
        try {
          const parsed = JSON.parse(scrubbedText) as unknown;
          parsedErrorBody = parsed;
          errorDetail = extractUpstreamErrorDetail(parsed, scrubbedText.slice(0, 300));
        } catch {
          errorDetail = scrubbedText.slice(0, 300);
        }
      }
    } catch {
      // ignore body read error on failed upstream response
    }
    return { errorDetail: scrubSecrets(errorDetail), parsedErrorBody };
  };

  if (!response.ok) {
    let { errorDetail, parsedErrorBody } = await readErrorPayload(response);

    // In-flight Pollinations 402 tight-budget retry: if pre-auth exceeded a remaining non-zero Pollen balance
    // and attempted max_tokens > 1024, retry ONCE immediately at max_tokens: 1024 (~$0.03 reserve on Astra!).
    const attemptedMaxTokens =
      typeof payload.max_tokens === 'number' ? payload.max_tokens : undefined;
    if (
      shouldRetryPollinationsTightBudget(
        options.provider,
        response.status,
        errorDetail,
        attemptedMaxTokens,
      )
    ) {
      response = await executeUpstreamPost({
        ...payload,
        max_tokens: POLLINATIONS_TIGHT_BUDGET_RETRY_MAX_TOKENS,
      });
      if (!response.ok) {
        ({ errorDetail, parsedErrorBody } = await readErrorPayload(response));
      }
    }

    if (!response.ok) {
      const failedRateLimitHints = parseRateLimitHeaders(response.headers, options.nowMs);
      const retryAfter =
        failedRateLimitHints.retryAfterSeconds ??
        failedRateLimitHints.resetRequestsSeconds ??
        failedRateLimitHints.resetTokensSeconds ??
        parseRetryAfterSeconds(response.headers.get('retry-after'));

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

      const mappedTo402 =
        response.status === 402 ||
        (response.status === 400 && isBalanceExhaustedErrorText(errorDetail));

      const normalizedStatus = mappedTo402
        ? 402
        : response.status === 429
          ? 429
          : response.status === 502
            ? 502
            : response.status >= 500
              ? 503
              : response.status;

      throw new UpstreamHttpError({
        status: normalizedStatus,
        message: errorDetail,
        provider: options.provider,
        retryAfterSeconds: mappedTo402
          ? (retryAfter ?? 900)
          : (retryAfter ?? (normalizedStatus === 429 ? 30 : 15)),
        ...(mappedTo402 ? { code: 'upstream_402_balance_exhausted' } : {}),
      });
    }
  }

  const upstreamRequestId = extractUpstreamRequestId(response.headers);
  const rateLimitHints = parseRateLimitHeaders(response.headers, options.nowMs);

  if (options.request.stream) {
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
      const text = await response.text();
      const scrubbed = scrubSecrets(text);
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(scrubbed);
      } catch {
        // non-JSON body
      }
      if (options.provider === 'z-ai') {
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
      }
      const http200Err = extractHttp200ErrorEnvelope(parsed, options.provider, scrubSecrets);
      if (http200Err) {
        throw http200Err;
      }
      throw new UpstreamHttpError({
        status: 502,
        message: `Upstream ${options.provider} returned unexpected JSON body for stream request: ${scrubbed.slice(0, 240)}`,
        provider: options.provider,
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

  let rawJson: OpenAiChatCompletion;
  try {
    const rawText = await response.text();
    rawJson = JSON.parse(rawText) as OpenAiChatCompletion;
  } catch (err) {
    throw new UpstreamHttpError({
      status: 502,
      message: `Upstream ${options.provider} returned invalid JSON body: ${scrubSecrets(err instanceof Error ? err.message : 'parse error')}`,
      provider: options.provider,
      retryAfterSeconds: 15,
      code: 'invalid_upstream_json',
    });
  }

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

  const http200Err = extractHttp200ErrorEnvelope(rawJson, options.provider, scrubSecrets);
  if (http200Err) {
    throw http200Err;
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
