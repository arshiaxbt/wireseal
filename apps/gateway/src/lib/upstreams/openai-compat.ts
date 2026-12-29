// SPDX-License-Identifier: AGPL-3.0-only
import { OPENROUTER_STRICT } from './openrouter-policy.js';
import {
  parseCloudflareByokCredential,
  sha256Hex,
  type LlmUpstreamProviderId,
  type UpstreamProviderId,
} from '@wireseal/shared';
import { sseFields } from '../openai-sse.js';
import { IncrementalSseFrameSplitter } from '../sse-frame-splitter.js';
import { parseRateLimitHeaders, type RateLimitHints } from '../rate-limit-headers.js';
import {
  detectSilentModelSwap,
  normalizeBufferedToolArguments,
  normalizeCompletionToolArguments,
  type ToolChatRequest,
} from '../tool-safety.js';
import { assertSafeMediaInputUrl } from './google-gemini.js';
import { buildJsonSchemaFallback, type ChatPayload } from './json-schema-fallback.js';
import {
  applyStopSequencesToCompletion,
  applyStopSequencesToSseStream,
  normalizeStopSequences,
} from './stop-sequences.js';
import {
  buildUnsupportedParamFallback,
  deriveUnsupportedParamsFromAllowlist,
  MalformedJsonSchemaError,
  stripProactiveUnsupportedParams,
  type OptionalStrippableParam,
} from './unsupported-param-fallback.js';
import {
  ClientAbortedError,
  DEFAULT_UPSTREAM_BODY_READ_TIMEOUT_MS,
  ERROR_BODY_READ_TIMEOUT_MS,
  extractUpstreamRequestId,
  fetchUpstreamHeaders,
  isNormalizedFunctionTool,
  isToolSearchToolType,
  MAX_UPSTREAM_ERROR_BODY_BYTES,
  MAX_UPSTREAM_RESPONSE_BYTES,
  parseRetryAfterSeconds,
  readResponseTextWithCap,
  redactUpstreamAccountFieldsInJson,
  scrubUpstreamAccountIdentifiers,
  UpstreamHttpError,
  withinUpstreamDeadline,
  type CompatFallback,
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

/** Providers that accept OpenAI-style `prompt_cache_key` prompt-cache routing hints. */
const PROMPT_CACHE_KEY_CAPABLE_PROVIDERS = new Set<OpenAiCompatProviderId>([
  'openrouter',
  'kilo-gateway',
  'requesty',
  'groq',
  'bazaarlink',
  'orcarouter',
  'kado',
]);

/** Providers known to accept OpenAI `stream_options: { include_usage: true }`. */
const STREAM_OPTIONS_CAPABLE_PROVIDERS = new Set<OpenAiCompatProviderId>([
  'openrouter',
  'groq',
  'nvidia-nim',
  'kilo-gateway',
  'requesty',
  'vaaya',
  'clod',
  'freeinference',
  'orcarouter',
  'bazaarlink',
  'nous-portal',
  'amd-token-factory',
  'modelscope',
  'coarena',
  'kado',
  'blockrun',
  'munito',
  'tokenrouter',
  'dl-new',
  'kitani',
  'tokenharbor',
  'zro',
  'waterfall',
  'llmtr',
  'gonka',
  'runcrate',
  'routeway',
  'merkium',
  'opentyphoon',
  'plugsky',
  'malibu',
  'synap402',
  'inpherio',
  'siliconflow',
  'llm-kiwi',
  'z-ai',
]);

/** Providers that accept `reasoning_effort` across reasoning-capable models. */
const REASONING_EFFORT_CAPABLE_PROVIDERS = new Set<OpenAiCompatProviderId>([
  'openrouter',
  'kilo-gateway',
  'requesty',
]);

/**
 * Per-model optional parameters (`reasoning_effort`, `stop`, `response_format`) omitted by
 * live `kilo-gateway` `GET /api/v1/models` `supported_parameters` allowlists. Stripping them
 * proactively avoids wasted HTTP 400 roundtrips while preserving every supported field
 * (and letting reactive `buildUnsupportedParamFallback` handle rarer `seed`/`user` rejections).
 */
const KILO_GATEWAY_MODEL_UNSUPPORTED_PARAMS: Readonly<
  Record<string, ReadonlySet<OptionalStrippableParam>>
> = {
  'nvidia/nemotron-3.5-lightning:free': new Set(['reasoning_effort', 'stop', 'response_format']),
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free': new Set([
    'reasoning_effort',
    'stop',
    'response_format',
  ]),
  'nvidia/nemotron-3.5-super-vl:free': new Set(['reasoning_effort', 'stop']),
  'nvidia/nemotron-3-ultra-550b-a55b:free': new Set(['stop', 'response_format']),
  'reflection/beam-contributor': new Set(['reasoning_effort']),
  'prime-intellect/intellect-4:free': new Set(['stop']),
  'recursive/flint-v1.1:free': new Set(['reasoning_effort']),
  'upstage/solar-mini-4-5-free': new Set(['reasoning_effort', 'stop', 'response_format']),
  'scaledown/toolcall:free': new Set(['reasoning_effort', 'stop', 'response_format']),
  'liquid/lfm-3-1.7b:free': new Set(['reasoning_effort']),
  'stealth/glyph-cluster': new Set(['reasoning_effort', 'response_format']),
};

function resolveProactiveUnsupportedParams(
  provider: OpenAiCompatProviderId,
  upstreamModelId: string,
  supportedParameters?: readonly string[],
): ReadonlySet<string> | null {
  if (Array.isArray(supportedParameters) && supportedParameters.length > 0) {
    return deriveUnsupportedParamsFromAllowlist(supportedParameters);
  }
  if (provider === 'kilo-gateway') {
    return KILO_GATEWAY_MODEL_UNSUPPORTED_PARAMS[upstreamModelId.trim().toLowerCase()] ?? null;
  }
  return null;
}

/** Strict providers that reject OpenAI structured-outputs `tools[].function.strict`. */
const STRICT_TOOL_REJECTING_PROVIDERS = new Set<OpenAiCompatProviderId>([
  'groq',
  'cloudflare-workers-ai',
  'cohere',
  'nvidia-nim',
  'vaaya',
  'clod',
  'freeinference',
  'orcarouter',
  'bazaarlink',
  'nous-portal',
  'amd-token-factory',
  'modelscope',
  'coarena',
  'kado',
  'aihorde',
  'blockrun',
  'munito',
  'tokenrouter',
  'dl-new',
  'kitani',
  'tokenharbor',
  'zro',
  'waterfall',
  'llmtr',
  'gonka',
  'runcrate',
  'routeway',
  'merkium',
  'opentyphoon',
  'plugsky',
  'malibu',
  'synap402',
  'moondream',
  'inpherio',
  'siliconflow',
  'llm-kiwi',
  'z-ai',
]);

/** Strict providers that reject `seed` and `user` request parameters. */
const SEED_USER_UNSUPPORTED_PROVIDERS = new Set<OpenAiCompatProviderId>([
  'cohere',
  'cloudflare-workers-ai',
  'vaaya',
  'clod',
  'freeinference',
  'orcarouter',
  'bazaarlink',
  'nous-portal',
  'amd-token-factory',
  'modelscope',
  'coarena',
  'kado',
  'aihorde',
  'blockrun',
  'munito',
  'tokenrouter',
  'dl-new',
  'kitani',
  'tokenharbor',
  'zro',
  'waterfall',
  'llmtr',
  'gonka',
  'runcrate',
  'routeway',
  'merkium',
  'opentyphoon',
  'plugsky',
  'malibu',
  'synap402',
  'moondream',
  'inpherio',
  'siliconflow',
  'llm-kiwi',
  'z-ai',
]);

/** Providers whose OpenAI compatibility layer rejects `parallel_tool_calls` (HTTP 422). */
const PARALLEL_TOOL_CALLS_UNSUPPORTED_PROVIDERS = new Set<OpenAiCompatProviderId>([
  'cohere',
]);

/** Providers that reject `assistant.content: null` even when `tool_calls` is present. */
const COERCE_NULL_ASSISTANT_CONTENT_PROVIDERS = new Set<OpenAiCompatProviderId>([
  'cloudflare-workers-ai',
  'cohere',
  'vaaya',
  'clod',
  'freeinference',
  'orcarouter',
  'bazaarlink',
  'nous-portal',
  'amd-token-factory',
  'modelscope',
  'coarena',
  'kado',
  'aihorde',
  'blockrun',
  'munito',
  'tokenrouter',
  'dl-new',
  'kitani',
  'tokenharbor',
  'zro',
  'waterfall',
  'llmtr',
  'gonka',
  'runcrate',
  'routeway',
  'merkium',
  'opentyphoon',
  'plugsky',
  'malibu',
  'synap402',
  'moondream',
  'inpherio',
  'siliconflow',
  'llm-kiwi',
  'z-ai',
]);

const CLOUDFLARE_DEFAULT_MAX_TOKENS = 4096;
const AIHORDE_MIN_MAX_TOKENS = 16;
const AIHORDE_DEFAULT_MAX_TOKENS = 512;
export const AIHORDE_CLIENT_AGENT = 'wireseal:1.0:https://wireseal.dev';

export const DEFAULT_UPSTREAM_TTFB_TIMEOUT_MS = 20_000;
export const REASONING_UPSTREAM_TTFB_TIMEOUT_MS = 40_000;

const DEFAULT_ENDPOINTS: Record<OpenAiCompatProviderId, string> = {
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  'nvidia-nim': 'https://integrate.api.nvidia.com/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  'cloudflare-workers-ai': 'https://api.cloudflare.com/client/v4',
  'kilo-gateway': 'https://ai-gateway.kilo.ai/api/v1/chat/completions',
  requesty: 'https://router.requesty.ai/v1/chat/completions',
  cohere: 'https://api.cohere.com/compatibility/v1/chat/completions',
  vaaya: 'https://vaaya.ai/api/llm/v1/chat/completions',
  clod: 'https://api.clod.io/v1/chat/completions',
  freeinference: 'https://freeinference.org/v1/chat/completions',
  orcarouter: 'https://api.orcarouter.ai/v1/chat/completions',
  bazaarlink: 'https://api.bazaarlink.ai/v1/chat/completions',
  'nous-portal': 'https://inference-api.nousresearch.com/v1/chat/completions',
  'amd-token-factory': 'https://developer.amd.com.cn/radeon/api/v1/chat/completions',
  modelscope: 'https://api-inference.modelscope.cn/v1/chat/completions',
  coarena: 'https://coarena.ai/api/v1/chat/completions',
  kado: 'https://api.kado.so/v1/chat/completions',
  aihorde: 'https://oai.aihorde.net/v1/chat/completions',
  blockrun: 'https://blockrun.ai/api/v1/chat/completions',
  munito: 'https://api.munito.ai/inference/v1/chat/completions',
  tokenrouter: 'https://api.tokenrouter.com/v1/chat/completions',
  'dl-new': 'https://api.dl.new/v1/chat/completions',
  kitani: 'https://api.kitani.ai/v1/chat/completions',
  tokenharbor: 'https://tokenharbor.ai/v1/chat/completions',
  zro: 'https://zro.moonmath.ai/v1/chat/completions',
  waterfall: 'https://api.getwaterfall.org/v1/chat/completions',
  llmtr: 'https://llmtr.com/v1/chat/completions',
  gonka: 'https://proxy.gonkabroker.com/v1/chat/completions',
  runcrate: 'https://api.runcrate.ai/v1/chat/completions',
  routeway: 'https://api.routeway.ai/v1/chat/completions',
  merkium: 'https://chat.merkium.nl/api/v1/chat/completions',
  opentyphoon: 'https://api.opentyphoon.ai/v1/chat/completions',
  plugsky: 'https://api.plugsky.com/v1/chat/completions',
  malibu: 'https://api.malibu.tech/v1/chat/completions',
  synap402: 'https://synap402.com/v1/chat/completions',
  moondream: 'https://api.moondream.ai/v1/chat/completions',
  inpherio: 'https://inpherio.co.uk/v1/chat/completions',
  siliconflow: 'https://api.siliconflow.cn/v1/chat/completions',
  'llm-kiwi': 'https://api.llm.kiwi/v1/chat/completions',
  'z-ai': 'https://api.z.ai/api/paas/v4/chat/completions',
};

const BALANCE_EXHAUSTED_TEXT_REGEX =
  /more than your balance|needs about \$|insufficient.*(?:balance|credits?|funds)|(?:credit|account)\s+balance.*(?:exhausted|depleted|insufficient|too low|exceeded)|not enough.*(?:credits?|balance)/i;

function isBalanceExhaustedErrorText(text: string): boolean {
  return BALANCE_EXHAUSTED_TEXT_REGEX.test(text);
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

export function extractHttp200ErrorEnvelope(
  parsed: unknown,
  provider: UpstreamProviderId,
  scrubSecrets: (text: string) => string,
  rateLimitMeta?: { readonly rateLimitHints?: RateLimitHints; readonly observedAtMs?: number },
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

  const rlExtra = {
    ...(rateLimitMeta?.rateLimitHints ? { rateLimitHints: rateLimitMeta.rateLimitHints } : {}),
    ...(rateLimitMeta?.observedAtMs !== undefined ? { observedAtMs: rateLimitMeta.observedAtMs } : {}),
  };

  if (rawCode === 402 || isBalanceExhaustedErrorText(detail)) {
    return new UpstreamHttpError({
      status: 402,
      message: detail,
      provider,
      retryAfterSeconds: 900,
      code: 'upstream_402_balance_exhausted',
      ...rlExtra,
    });
  }
  if (rawCode === 429) {
    return new UpstreamHttpError({
      status: 429,
      message: detail,
      provider,
      retryAfterSeconds:
        rateLimitMeta?.rateLimitHints?.retryAfterSeconds ??
        rateLimitMeta?.rateLimitHints?.resetRequestsSeconds ??
        30,
      code: 'upstream_200_rate_limited',
      ...rlExtra,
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
      ...rlExtra,
    });
  }

  return new UpstreamHttpError({
    status: 502,
    message: detail,
    provider,
    retryAfterSeconds: 15,
    code: 'upstream_200_error_envelope',
    ...rlExtra,
  });
}

const MAX_SSE_PEEK_BYTES = 64 * 1024;

/**
 * Peeks the first non-comment SSE event frame from an upstream HTTP 200 stream BEFORE
 * resolving `stream: true`:
 * - Transparently skips leading SSE keepalive comments (e.g. `: OPENROUTER PROCESSING\n\n`).
 * - If the stream closes immediately with zero `data:` events or frame 1 is `data: [DONE]`,
 *   throws `UpstreamHttpError` (`upstream_empty_sse_stream`) so `:never-stop` / failover triggers!
 * - If frame 1 contains `{"error": ...}` or `event: error`, throws the mapped `UpstreamHttpError`
 *   (`402` balance / `429` rate-limit / `502` error) so route/model failover triggers cleanly!
 * - Otherwise replays the peeked bytes, optionally repairing complete buffered tool calls.
 */
export async function peekFirstSseEvent(options: {
  readonly stream: ReadableStream<Uint8Array>;
  readonly provider: UpstreamProviderId;
  readonly scrubSecrets: (text: string) => string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly onToolArgumentsRepaired?: () => void;
}): Promise<ReadableStream<Uint8Array>> {
  if (options.signal?.aborted) {
    void options.stream.cancel().catch(() => {});
    throw new ClientAbortedError();
  }

  const effectiveTimeoutMs =
    options.timeoutMs !== undefined && Number.isFinite(options.timeoutMs)
      ? Math.max(1, Math.floor(options.timeoutMs))
      : undefined;

  const reader = options.stream.getReader();
  const decoder = new TextDecoder();
  const bufferedChunks: Uint8Array[] = [];
  let bufferedBytes = 0;
  const splitter = new IncrementalSseFrameSplitter('normalize');
  let diagnostic = '';
  let streamEnded = false;
  let timedOut = false;
  let abortedDuringPeek = false;
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  const cleanupListeners = (): void => {
    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
      timeoutHandle = undefined;
    }
    if (onAbort && options.signal) {
      options.signal.removeEventListener('abort', onAbort);
      onAbort = undefined;
    }
  };

  const makeTimeoutError = (): UpstreamHttpError =>
    new UpstreamHttpError({
      status: 503,
      message: `Upstream TTFB timeout (${options.provider}) after ${effectiveTimeoutMs ?? 0}ms`,
      provider: options.provider,
      retryAfterSeconds: 30,
      code: 'upstream_ttfb_timeout',
    });

  if (effectiveTimeoutMs !== undefined) {
    timeoutHandle = setTimeout(() => {
      timedOut = true;
      void reader.cancel().catch(() => {});
    }, effectiveTimeoutMs);
  }

  if (options.signal) {
    onAbort = () => {
      abortedDuringPeek = true;
      void reader.cancel().catch(() => {});
    };
    options.signal.addEventListener('abort', onAbort, { once: true });
    if (options.signal.aborted) {
      cleanupListeners();
      void reader.cancel().catch(() => {});
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
      throw new ClientAbortedError();
    }
  }

  const inspectSingleSseFrame = (frameText: string): 'comment' | 'valid' => {
    const { dataLines, event } = sseFields(frameText);
    const eventType = event.toLowerCase();
    if (dataLines.length === 0) {
      if (eventType === 'error') {
        throw new UpstreamHttpError({
          status: 502,
          provider: options.provider,
          message: `Upstream ${options.provider} returned SSE error event on frame 1`,
          retryAfterSeconds: 15,
          code: 'upstream_200_sse_error_event',
        });
      }
      return 'comment';
    }

    const combinedData = dataLines.join('\n').trim();
    if (!combinedData || combinedData === '[DONE]') {
      throw new UpstreamHttpError({
        status: 502,
        provider: options.provider,
        message: `Upstream ${options.provider} returned empty SSE stream ([DONE] on frame 1)`,
        retryAfterSeconds: 15,
        code: 'upstream_empty_sse_stream',
      });
    }

    const checkPayload = (candidate: string): boolean => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(candidate);
      } catch {
        return false;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
      const errorPayload = 'type' in parsed && parsed.type === 'error' && !('error' in parsed)
        ? { error: parsed }
        : parsed;
      const errEnv = extractHttp200ErrorEnvelope(errorPayload, options.provider, options.scrubSecrets);
      if (errEnv) throw errEnv;
      if (options.provider === 'aihorde' && !Array.isArray((parsed as { choices?: unknown } | null)?.choices)) {
        throw new UpstreamHttpError({
          provider: options.provider,
          status: 502,
          code: 'upstream_invalid_choices',
          message: 'AI Horde returned a stream event without completion choices',
          retryAfterSeconds: 15,
        });
      }
      return true;
    };
    let valid = checkPayload(combinedData);
    if (!valid && dataLines.length > 1) {
      // Compatibility with independent JSON events missing their separating blank line.
      for (const line of dataLines) valid = checkPayload(line) || valid;
    }

    if (eventType === 'error') {
      throw new UpstreamHttpError({
        status: 502,
        provider: options.provider,
        message: options.scrubSecrets(combinedData).slice(0, 300) ||
          `Upstream ${options.provider} returned SSE error event`,
        retryAfterSeconds: 15,
        code: 'upstream_200_sse_error_event',
      });
    }

    if (!valid) {
      throw new UpstreamHttpError({
        status: 502,
        provider: options.provider,
        message: 'Upstream returned invalid JSON in the first stream event.',
        code: 'upstream_invalid_sse_event',
        retryAfterSeconds: 15,
      });
    }
    return 'valid';
  };

  try {
    let verifiedFirstDataFrame = false;

    for (;;) {
      if (abortedDuringPeek || options.signal?.aborted) {
        throw new ClientAbortedError();
      }
      if (timedOut) {
        throw makeTimeoutError();
      }

      if (verifiedFirstDataFrame) break;
      if (bufferedBytes >= MAX_SSE_PEEK_BYTES) {
        // A large tool delta can span more than the peek window. Heartbeats alone cannot win a hedge.
        if (/(?:^|[\r\n])\s*data:/.test(splitter.flush())) break;
        throw new UpstreamHttpError({
          status: 502,
          provider: options.provider,
          message: 'Upstream exceeded the stream preamble limit without a data event.',
          retryAfterSeconds: 15,
          code: 'upstream_empty_sse_stream',
        });
      }

      // cancel() settles pending reads. Avoid retaining one promise reaction per transport chunk.
      const { done, value } = await reader.read();
      if (abortedDuringPeek || options.signal?.aborted) {
        throw new ClientAbortedError();
      }
      if (timedOut) {
        throw makeTimeoutError();
      }

      if (done) {
        streamEnded = true;
        const trailing = (splitter.flush() + decoder.decode()).trim();
        if (!trailing) {
          throw new UpstreamHttpError({
            status: 502,
            provider: options.provider,
            message: `Upstream ${options.provider} closed SSE stream immediately without emitting any tokens`,
            retryAfterSeconds: 15,
            code: 'upstream_empty_sse_stream',
          });
        }
        // Check if the unterminated trailing body is a raw JSON error envelope or SSE frame
        if (trailing.startsWith('{')) {
          let parsedRaw: unknown = null;
          try {
            parsedRaw = JSON.parse(trailing);
          } catch {
            parsedRaw = null;
          }
          const rawErr = extractHttp200ErrorEnvelope(
            parsedRaw,
            options.provider,
            options.scrubSecrets,
          );
          if (rawErr) {
            throw rawErr;
          }
        }
        const trailingVerdict = inspectSingleSseFrame(trailing);
        if (trailingVerdict === 'comment') {
          throw new UpstreamHttpError({
            status: 502,
            provider: options.provider,
            message: `Upstream ${options.provider} closed SSE stream after comments without emitting any tokens`,
            retryAfterSeconds: 15,
            code: 'upstream_empty_sse_stream',
          });
        }
        break;
      }

      if (value && value.byteLength > 0) {
        bufferedChunks.push(value);
        bufferedBytes += value.byteLength;
        const text = decoder.decode(value, { stream: true });
        if (options.onToolArgumentsRepaired && bufferedBytes <= MAX_SSE_PEEK_BYTES) diagnostic += text;
        for (const { frame } of splitter.push(text)) {
          if (inspectSingleSseFrame(frame) === 'valid') {
            verifiedFirstDataFrame = true;
            break;
          }
        }
      }
    }
  } catch (err) {
    cleanupListeners();
    void reader.cancel().catch(() => {});
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
    if (abortedDuringPeek || options.signal?.aborted || err instanceof ClientAbortedError) {
      throw new ClientAbortedError();
    }
    if (timedOut) {
      throw makeTimeoutError();
    }
    if (err instanceof UpstreamHttpError) {
      throw err;
    }
    throw new UpstreamHttpError({
      status: 503,
      provider: options.provider,
      message:
        err instanceof Error
          ? `Upstream stream read error (${options.provider}): ${options.scrubSecrets(err.message)}`
          : `Upstream stream read error (${options.provider})`,
      retryAfterSeconds: 15,
      code: 'upstream_stream_error',
    });
  } finally {
    cleanupListeners();
  }

  if (options.onToolArgumentsRepaired && bufferedBytes <= MAX_SSE_PEEK_BYTES) {
    // Only the upfront diagnostic can use the peek. Egress always normalizes the
    // complete call, regardless of how much of it fit in this transport read.
    if (normalizeBufferedToolArguments(diagnostic) !== null) {
      options.onToolArgumentsRepaired();
    }
  }

  let replayIdx = 0;
  let closed = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (closed) return;
      if (replayIdx < bufferedChunks.length) {
        controller.enqueue(bufferedChunks[replayIdx]!);
        replayIdx++;
        if (replayIdx >= bufferedChunks.length && streamEnded) {
          closed = true;
          try {
            reader.releaseLock();
          } catch {
            // ignore
          }
          controller.close();
        }
        return;
      }
      if (streamEnded) {
        closed = true;
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
        controller.close();
        return;
      }
      try {
        // A pull that neither enqueues nor closes can leave a pending read
        // unresolved. Skip empty transport chunks within this same pull.
        while (!closed) {
          const { done, value } = await reader.read();
          if (closed) return;
          if (done) {
            closed = true;
            reader.releaseLock();
            controller.close();
            return;
          }
          if (!value.byteLength) continue;
          controller.enqueue(value);
          return;
        }
      } catch (err) {
        closed = true;
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
        controller.error(err);
      }
    },
    async cancel(reason) {
      closed = true;
      void reader.cancel(reason).catch(() => {});
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
    },
  });
}

export interface InvokeOpenAiCompatOptions {
  readonly provider: OpenAiCompatProviderId;
  readonly upstreamModelId: string;
  readonly servedModelId: string;
  readonly request: ToolChatRequest;
  readonly apiKey?: string;
  /** Authenticated Wireseal user ID used strictly for opaque hashed safety identifiers (e.g. Kado). */
  readonly userId?: string;
  /** Strictly controls whether `logprobs`/`top_logprobs` may be forwarded upstream. */
  readonly supportsLogprobs?: boolean;
  /** Optional live upstream `supported_parameters` allowlist used to proactively strip unsupported optional fields. */
  readonly supportedParameters?: readonly string[];
  /** Canonical model maximum output tokens ceiling used for safe `max_tokens` clamping. */
  readonly maxOutputTokens?: number;
  readonly baseUrlOverride?: string;
  readonly ttfbTimeoutMs?: number;
  readonly deadlineAtMs?: number;
  readonly signal?: AbortSignal;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
  readonly now?: () => number;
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

function resolveEffectiveMaxTokens(options: {
  readonly provider: OpenAiCompatProviderId;
  readonly upstreamModelId: string;
  readonly requestedMaxTokens?: number;
  readonly maxOutputTokens?: number;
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

  if (options.provider === 'cloudflare-workers-ai') {
    if (requested !== undefined) {
      return Math.max(1, effectiveModelCap !== undefined ? Math.min(requested, effectiveModelCap) : requested);
    }
    return Math.min(CLOUDFLARE_DEFAULT_MAX_TOKENS, effectiveModelCap ?? CLOUDFLARE_DEFAULT_MAX_TOKENS);
  }

  // CRITICAL LIVE GOTCHA: AI Horde rejects max_tokens < 16 with HTTP 400 UnsupportedChatParameter.
  // Always enforce max_tokens = Math.max(16, max_tokens ?? 512) (capped by model ceiling when above 16).
  if (options.provider === 'aihorde') {
    const base = requested ?? AIHORDE_DEFAULT_MAX_TOKENS;
    const capped = effectiveModelCap !== undefined ? Math.min(base, effectiveModelCap) : base;
    return Math.max(AIHORDE_MIN_MAX_TOKENS, capped);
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
  const allowsDeveloperRole = provider === 'openrouter' && isNativeOpenAiModel;
  const isMistralModel = /mistral/i.test(upstreamModelId);
  const coerceNullAssistantContent =
    COERCE_NULL_ASSISTANT_CONTENT_PROVIDERS.has(provider) || isMistralModel;
  const normalizeMistralId = isMistralModel ? createMistralToolCallIdNormalizer() : null;

  return messages.map((msg) => {
    const role = msg.role === 'developer' && !allowsDeveloperRole ? 'system' : msg.role;

    let content: unknown = msg.content;
    if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part.type === 'image_url' && typeof part.image_url?.url === 'string') {
          assertSafeMediaInputUrl(part.image_url.url);
        } else if (part.type === 'video_url' && typeof part.video_url?.url === 'string') {
          assertSafeMediaInputUrl(part.video_url.url);
        }
      }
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

    if (msg.name !== undefined && msg.name !== null) {
      sanitized.name = msg.name;
    }

    if (msg.tool_call_id !== undefined && msg.tool_call_id !== null) {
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
    STRICT_TOOL_REJECTING_PROVIDERS.has(provider) || /mistral/i.test(upstreamModelId);

  const sanitized: Record<string, unknown>[] = [];
  for (const tool of tools) {
    if (!isNormalizedFunctionTool(tool)) {
      if (preservesCacheControl && isToolSearchToolType(tool.type)) {
        const { cache_control, ...rest } = tool;
        sanitized.push({
          ...rest,
          ...(cache_control !== undefined ? { cache_control } : {}),
        });
      }
      continue;
    }

    const fn: Record<string, unknown> = {
      name: tool.function.name,
      ...(tool.function.description !== undefined && tool.function.description !== null
        ? { description: tool.function.description }
        : {}),
      parameters: tool.function.parameters ?? { type: 'object', properties: {} },
      ...(!stripStrict && tool.function.strict !== undefined ? { strict: tool.function.strict } : {}),
    };

    sanitized.push({
      type: tool.type,
      function: fn,
      ...(preservesCacheControl && typeof tool.defer_loading === 'boolean'
        ? { defer_loading: tool.defer_loading }
        : {}),
      ...(preservesCacheControl && tool.cache_control !== undefined
        ? { cache_control: tool.cache_control }
        : {}),
    });
  }
  return sanitized;
}

function buildPayload(
  request: ToolChatRequest,
  upstreamModelId: string,
  supportsLogprobs: boolean,
  provider: OpenAiCompatProviderId,
  maxOutputTokens?: number,
): ChatPayload {
  const preservesCacheControl = CACHE_CONTROL_CAPABLE_PROVIDERS.has(provider);

  const payload: ChatPayload = {
    ...(provider === 'openrouter' && request.zdrRequired ? { provider: OPENROUTER_STRICT } : {}),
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

  if (request.temperature !== undefined) {
    payload.temperature = request.temperature;
  }
  if (request.top_p !== undefined) {
    payload.top_p = request.top_p;
  }

  const effectiveMaxTokens = resolveEffectiveMaxTokens({
    provider,
    upstreamModelId,
    requestedMaxTokens: request.max_tokens,
    maxOutputTokens,
  });
  if (effectiveMaxTokens !== undefined) {
    payload.max_tokens = effectiveMaxTokens;
  }

  if (request.stop !== undefined) {
    payload.stop = request.stop;
  }

  let hasSentTools = false;
  if (request.tools !== undefined && request.tools.length > 0) {
    const sanitizedTools = sanitizeToolsForProvider(
      request.tools,
      provider,
      upstreamModelId,
      preservesCacheControl,
    );
    if (sanitizedTools.length > 0) {
      payload.tools = sanitizedTools;
      hasSentTools = true;
    }
  }
  // Strict providers require a non-empty tools list for either control.
  if (
    hasSentTools &&
    request.parallel_tool_calls !== undefined &&
    !PARALLEL_TOOL_CALLS_UNSUPPORTED_PROVIDERS.has(provider)
  ) {
    payload.parallel_tool_calls = request.parallel_tool_calls;
  }
  if (hasSentTools && request.tool_choice !== undefined) {
    payload.tool_choice = request.tool_choice;
  }

  if (
    request.reasoning_effort !== undefined &&
    REASONING_EFFORT_CAPABLE_PROVIDERS.has(provider)
  ) {
    payload.reasoning_effort = request.reasoning_effort;
  }

  // CRITICAL Parameter Guardrail:
  // ONLY forward `logprobs` / `top_logprobs` when `route.supportsLogprobs === true`.
  // Forwarding logprobs to Groq, Cloudflare, Vaaya, CLōD, etc. causes upstream HTTP 400.
  const routeAllowsLogprobs = supportsLogprobs === true;
  if (request.logprobs !== undefined && routeAllowsLogprobs) {
    payload.logprobs = request.logprobs;
  }
  if (request.top_logprobs !== undefined && routeAllowsLogprobs) {
    payload.top_logprobs = request.top_logprobs;
  }

  if (request.seed !== undefined && !SEED_USER_UNSUPPORTED_PROVIDERS.has(provider)) {
    payload.seed = request.seed;
  }

  if (request.response_format != null) {
    payload.response_format = request.response_format;
  }

  if (!request.redactActive && request.user !== undefined && !SEED_USER_UNSUPPORTED_PROVIDERS.has(provider)) {
    payload.user = request.user;
  }

  if (
    !request.redactActive && typeof request.prompt_cache_key === 'string' &&
    request.prompt_cache_key.trim().length > 0 &&
    PROMPT_CACHE_KEY_CAPABLE_PROVIDERS.has(provider)
  ) {
    payload.prompt_cache_key = request.prompt_cache_key.trim();
  }

  return payload;
}

export async function invokeOpenAiCompat(
  options: InvokeOpenAiCompatOptions,
): Promise<UpstreamInvocationResult> {
  const compatFallbacks: CompatFallback[] = [];
  const state = { schemaRetrySpent: false };
  try {
    const result = await invokeCandidate(options, compatFallbacks, state);
    return {
      ...result,
      ...(compatFallbacks.length ? { compatFallbacks } : {}),
      ...(state.schemaRetrySpent ? { schemaRetrySpent: true } : {}),
    };
  } catch (err) {
    if (err instanceof UpstreamHttpError) {
      if (compatFallbacks.length) err.compatFallbacks = compatFallbacks;
      if (state.schemaRetrySpent) err.schemaRetrySpent = true;
    }
    throw err;
  }
}

async function invokeCandidate(
  options: InvokeOpenAiCompatOptions,
  compatFallbacks: CompatFallback[],
  state: { schemaRetrySpent: boolean },
): Promise<UpstreamInvocationResult> {
  const trimmedKey = options.apiKey?.trim() ?? '';
  const isZeroSignupKeyless =
    (options.provider === 'blockrun' || options.provider === 'kilo-gateway') &&
    (trimmedKey.length === 0 || trimmedKey.toLowerCase() === 'keyless');

  if (!trimmedKey && !isZeroSignupKeyless) {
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
    const accountScrubbed = scrubUpstreamAccountIdentifiers(text);
    if (isZeroSignupKeyless) return accountScrubbed;
    let sanitized = scrubSecretFromText(accountScrubbed, trimmedKey);
    if (effectiveBearerToken !== trimmedKey) {
      sanitized = scrubSecretFromText(sanitized, effectiveBearerToken);
    }
    return sanitized;
  };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: options.request.stream ? 'text/event-stream' : 'application/json',
  };

  if (!isZeroSignupKeyless) {
    headers.Authorization = `Bearer ${effectiveBearerToken}`;
  }

  if (options.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://wireseal.dev';
    headers['X-Title'] = 'Wireseal Gateway';
  } else if (options.provider === 'aihorde') {
    headers['Client-Agent'] = AIHORDE_CLIENT_AGENT;
  } else if (options.provider === 'kado') {
    const webSearchPreference = options.request.kado_web_search?.trim();
    headers['x-kado-web-search'] = webSearchPreference || 'off';
  } else if (options.provider === 'inpherio') {
    headers['X-Inpherio-Free-Only'] = '1';
  }

  const ttfbTimeoutMs =
    options.ttfbTimeoutMs ??
    (options.request.reasoning_effort
      ? REASONING_UPSTREAM_TTFB_TIMEOUT_MS
      : DEFAULT_UPSTREAM_TTFB_TIMEOUT_MS);

  const executeUpstreamPost = async (bodyPayload: Record<string, unknown>): Promise<Response> => {
    if (options.signal?.aborted) {
      throw new ClientAbortedError();
    }
    const clockNowMs = options.now ? options.now() : Date.now();
    const effectiveTimeoutMs =
      options.deadlineAtMs !== undefined
        ? Math.min(ttfbTimeoutMs, options.deadlineAtMs - clockNowMs)
        : ttfbTimeoutMs;
    if (effectiveTimeoutMs <= 0) {
      throw new UpstreamHttpError({
        status: 504,
        message: `Upstream interactive deadline exceeded (${options.provider})`,
        provider: options.provider,
        retryAfterSeconds: 15,
        code: 'upstream_ttfb_timeout',
      });
    }
    const abortController = new AbortController();
    let timedOut = false;
    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      abortController.abort(new Error(`Upstream TTFB timeout after ${effectiveTimeoutMs}ms`));
    }, effectiveTimeoutMs);
    const combinedSignal = options.signal
      ? AbortSignal.any([abortController.signal, options.signal])
      : abortController.signal;

    try {
      const res = await fetchUpstreamHeaders(options.fetchImpl, endpoint, {
        method: 'POST',
        headers,
        // Reapply after every compatibility rewrite, including retries.
        body: JSON.stringify(options.provider === 'openrouter' && options.request.zdrRequired
          ? { ...bodyPayload, provider: OPENROUTER_STRICT } : bodyPayload),
        redirect: 'manual',
        signal: combinedSignal,
      });
      if (res.status >= 300 && res.status < 400) {
        void res.body?.cancel().catch(() => {});
        throw new UpstreamHttpError({
          status: 502,
          message: `Upstream ${options.provider} redirect blocked (HTTP ${res.status})`,
          provider: options.provider,
          retryAfterSeconds: 15,
          code: 'upstream_redirect_blocked',
        });
      }
      return res;
    } catch (err) {
      clearTimeout(timeoutHandle);
      if (err instanceof UpstreamHttpError) {
        throw err;
      }
      if (options.signal?.aborted) {
        throw new ClientAbortedError();
      }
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

  const rawPayload = buildPayload(
    options.request,
    options.upstreamModelId,
    options.supportsLogprobs === true,
    options.provider,
    options.maxOutputTokens,
  );
  const proactiveUnsupported = resolveProactiveUnsupportedParams(
    options.provider,
    options.upstreamModelId,
    options.supportedParameters,
  );
  let payload: ChatPayload = rawPayload;
  let removedStopSequences: string[] = [];
  if (proactiveUnsupported) {
    try {
      const stripped = stripProactiveUnsupportedParams(
        rawPayload,
        proactiveUnsupported,
        compatFallbacks,
      );
      payload = stripped.payload;
      if (stripped.strippedParams.includes('stop')) {
        removedStopSequences = normalizeStopSequences(options.request.stop);
      }
    } catch (err) {
      if (err instanceof MalformedJsonSchemaError) {
        throw new UpstreamHttpError({
          status: 400,
          message: err.message,
          provider: options.provider,
          code: 'invalid_json_schema',
        });
      }
      throw err;
    }
  }

  // Kado requires an opaque `safety_identifier` for workspace `kado_live_*` keys.
  // Preserve explicit caller `safety_identifier` when supplied; otherwise derive a deterministic
  // SHA-256 opaque handle from `userId` or `request.user` so no raw user identity leaks upstream.
  if (options.provider === 'kado') {
    const explicitSafetyId = options.request.redactActive ? undefined : options.request.safety_identifier?.trim();
    if (explicitSafetyId) {
      payload.safety_identifier = explicitSafetyId;
    } else {
      const seed = options.userId?.trim() || options.request.user?.trim() || 'anonymous';
      const digest = await sha256Hex(`wireseal:kado:safety:${seed}`);
      payload.safety_identifier = `ws_${digest.slice(0, 32)}`;
    }
  }

  const readErrorPayload = async (failedResponse: Response) => {
    let errorDetail = `Upstream ${options.provider} returned HTTP ${failedResponse.status}`;
    let parsed: unknown;
    let message = '';
    try {
      const text = await readResponseTextWithCap(
        failedResponse,
        MAX_UPSTREAM_ERROR_BODY_BYTES,
        options.provider,
        { timeoutMs: withinUpstreamDeadline(ERROR_BODY_READ_TIMEOUT_MS, options), signal: options.signal },
      );
      if (text) {
        try {
          parsed = redactUpstreamAccountFieldsInJson(JSON.parse(text) as unknown);
          message = typeof parsed === 'string' ? parsed : extractUpstreamErrorDetail(parsed, '');
        } catch {
          message = text.slice(0, 300);
        }
        // Keep a raw fallback for error reporting, never for capability detection.
        message = scrubSecrets(message);
        errorDetail = message || scrubSecrets(text.slice(0, 300));
      }
    } catch (err) {
      if (err instanceof ClientAbortedError) {
        throw err;
      }
      // ignore body read error/timeout on failed upstream response so original HTTP status surfaces
    }
    return { errorDetail, message, parsed };
  };

  const post = async (body: ChatPayload) => {
    const requestStartedAtMs = options.now ? options.now() : Date.now();
    const response = await executeUpstreamPost(body);
    const rateLimitObservedAtMs = options.now ? options.now() : options.nowMs;
    const rateLimitHints = parseRateLimitHeaders(response.headers, rateLimitObservedAtMs);
    const error = response.ok ? null : await readErrorPayload(response);
    return { requestStartedAtMs, response, rateLimitObservedAtMs, rateLimitHints, error };
  };

  // Only a real HTTP rejection can trigger bounded retries, never a 200 error envelope
  // or an SSE event. Keep retries local to this candidate and within any shared deadline.
  let currentPayload = payload;
  let usedJsonSchemaFallback = false;
  let unsupportedParamRetries = 0;
  const MAX_UNSUPPORTED_PARAM_RETRIES = 2;
  const strippedParams = new Set<OptionalStrippableParam>();
  let attempt = await post(currentPayload);
  while (
    attempt.error &&
    (attempt.response.status === 400 || attempt.response.status === 422) &&
    !isBalanceExhaustedErrorText(attempt.error.errorDetail)
  ) {
    if (options.deadlineAtMs !== undefined) {
      const remainingMs = options.deadlineAtMs - (options.now ? options.now() : Date.now());
      if (remainingMs <= 0) break;
    }
    if (!usedJsonSchemaFallback) {
      const schemaFallback = buildJsonSchemaFallback(
        currentPayload,
        attempt.error.message,
        attempt.error.parsed,
      );
      if (schemaFallback) {
        usedJsonSchemaFallback = true;
        state.schemaRetrySpent = true;
        strippedParams.add('response_format');
        if (!compatFallbacks.includes('json_schema')) {
          compatFallbacks.push('json_schema');
        }
        currentPayload = schemaFallback;
        attempt = await post(currentPayload);
        continue;
      }
    }
    if (unsupportedParamRetries < MAX_UNSUPPORTED_PARAM_RETRIES) {
      const paramFallback = buildUnsupportedParamFallback(
        currentPayload,
        attempt.error.message,
        attempt.error.parsed,
        strippedParams,
      );
      if (paramFallback) {
        unsupportedParamRetries++;
        for (const p of paramFallback.strippedParams) {
          strippedParams.add(p);
          if (p === 'stop' && removedStopSequences.length === 0) {
            removedStopSequences = normalizeStopSequences(options.request.stop);
          }
        }
        if (!compatFallbacks.includes('unsupported_param')) {
          compatFallbacks.push('unsupported_param');
        }
        currentPayload = paramFallback.payload;
        attempt = await post(currentPayload);
        continue;
      }
    }
    break;
  }
  const { requestStartedAtMs, response, rateLimitObservedAtMs, rateLimitHints, error } = attempt;
  if (error) {
    const { errorDetail } = error;
    const retryAfter =
      rateLimitHints.retryAfterSeconds ??
      rateLimitHints.resetRequestsSeconds ??
      rateLimitHints.resetTokensSeconds ??
      parseRetryAfterSeconds(response.headers.get('retry-after'));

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
      rateLimitHints,
      observedAtMs: rateLimitObservedAtMs,
    });
  }

  if (response.status === 202) {
    void response.body?.cancel().catch(() => {});
    throw new UpstreamHttpError({
      provider: options.provider,
      status: 502,
      code: 'upstream_job_pending',
      message: 'Upstream accepted an asynchronous job without a completion',
      retryAfterSeconds: 15,
    });
  }
  const upstreamRequestId = extractUpstreamRequestId(response.headers);

  if (options.request.stream) {
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
      const text = await readResponseTextWithCap(
        response,
        MAX_UPSTREAM_ERROR_BODY_BYTES,
        options.provider,
        { timeoutMs: withinUpstreamDeadline(ERROR_BODY_READ_TIMEOUT_MS, options), signal: options.signal },
      );
      let parsed: unknown = null;
      try {
        // Parse raw JSON FIRST so structural identifier redaction never corrupts JSON syntax.
        parsed = redactUpstreamAccountFieldsInJson(JSON.parse(text));
      } catch {
        // non-JSON body
      }
      const http200Err = extractHttp200ErrorEnvelope(parsed, options.provider, scrubSecrets, {
        rateLimitHints,
        observedAtMs: rateLimitObservedAtMs,
      });
      if (http200Err) {
        throw http200Err;
      }
      const scrubbed = scrubSecrets(text);
      throw new UpstreamHttpError({
        status: 502,
        message: `Upstream ${options.provider} returned unexpected JSON body for stream request: ${scrubbed.slice(0, 240)}`,
        provider: options.provider,
        rateLimitHints,
        observedAtMs: rateLimitObservedAtMs,
      });
    }
    if (!response.body) {
      throw new UpstreamHttpError({
        status: 502,
        message: `Upstream ${options.provider} returned empty stream body`,
        provider: options.provider,
        rateLimitHints,
        observedAtMs: rateLimitObservedAtMs,
      });
    }
    const elapsedHeaderMs = (options.now ?? Date.now)() - requestStartedAtMs;
    const peekFloorMs = Math.min(1_000, Math.max(1, Math.floor(ttfbTimeoutMs / 4)));
    const remainingTtfbTimeoutMs = Math.max(peekFloorMs, ttfbTimeoutMs - elapsedHeaderMs);
    const peekedStream = await peekFirstSseEvent({
      stream: response.body,
      provider: options.provider,
      scrubSecrets,
      timeoutMs: withinUpstreamDeadline(remainingTtfbTimeoutMs, options),
      onToolArgumentsRepaired: () => compatFallbacks.push('tool_arguments'),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const finalStream =
      removedStopSequences.length > 0
        ? applyStopSequencesToSseStream(peekedStream, removedStopSequences)
        : peekedStream;
    return {
      stream: true,
      body: finalStream,
      upstreamRequestId,
      upstreamOrigin,
      upstreamModelRequested: options.upstreamModelId,
      rateLimitHints,
      rateLimitObservedAtMs,
      attemptStartedAtMs: requestStartedAtMs,
    };
  }

  let rawJson: OpenAiChatCompletion;
  try {
    const rawText = await readResponseTextWithCap(
      response,
      MAX_UPSTREAM_RESPONSE_BYTES,
      options.provider,
      {
        timeoutMs: withinUpstreamDeadline(Math.max(DEFAULT_UPSTREAM_BODY_READ_TIMEOUT_MS, ttfbTimeoutMs), options),
        signal: options.signal,
      },
    );
    rawJson = JSON.parse(rawText) as OpenAiChatCompletion;
  } catch (err) {
    if (err instanceof UpstreamHttpError || err instanceof ClientAbortedError) {
      throw err;
    }
    throw new UpstreamHttpError({
      status: 502,
      message: `Upstream ${options.provider} returned invalid JSON body: ${scrubSecrets(err instanceof Error ? err.message : 'parse error')}`,
      provider: options.provider,
      retryAfterSeconds: 15,
      code: 'invalid_upstream_json',
      rateLimitHints,
      observedAtMs: rateLimitObservedAtMs,
    });
  }

  const http200Err = extractHttp200ErrorEnvelope(
    redactUpstreamAccountFieldsInJson(rawJson),
    options.provider,
    scrubSecrets,
    {
      rateLimitHints,
      observedAtMs: rateLimitObservedAtMs,
    },
  );
  if (http200Err) {
    throw http200Err;
  }

  if (!Array.isArray(rawJson?.choices) || rawJson.choices.length === 0 ||
      rawJson.choices.some((choice) => !choice?.message || typeof choice.message !== 'object' ||
        Array.isArray(choice.message))) {
    throw new UpstreamHttpError({
      provider: options.provider,
      status: 502,
      code: 'upstream_invalid_choices',
      message: 'Upstream returned no completion choices',
      retryAfterSeconds: 15,
    });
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

  const rawChoices = rawJson.choices;
  const choices = normalizeCompletionToolArguments(rawChoices);
  if (choices !== rawChoices) compatFallbacks.push('tool_arguments');
  const nowSec = Math.floor(options.nowMs / 1000);
  const rawCompletion: OpenAiChatCompletion = {
    ...rawJson,
    id: rawJson.id || `chatcmpl_${options.provider}_${nowSec}`,
    object: 'chat.completion',
    created: rawJson.created || nowSec,
    model: options.servedModelId,
    choices,
  };
  const completion =
    removedStopSequences.length > 0
      ? applyStopSequencesToCompletion(rawCompletion, removedStopSequences)
      : rawCompletion;
  return {
    stream: false,
    completion,
    upstreamRequestId,
    upstreamOrigin,
    upstreamModelRequested: options.upstreamModelId,
    upstreamModelReturned,
    silentSwapDetected,
    rateLimitHints,
    rateLimitObservedAtMs,
    attemptStartedAtMs: requestStartedAtMs,
  };
}
