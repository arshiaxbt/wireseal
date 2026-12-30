// SPDX-License-Identifier: Apache-2.0
import {
  errorRecord,
  modelsPath,
  parseRetryAfter,
  streamErrorStatus,
  parseWiresealErrorContext,
  type ModelsListParams,
  type ModelsListResponse,
  type WiresealErrorContext,
} from './gateway.js';
import { SseLineDecoder } from './sse.js';
import {
  canonicalizeReceiptPayload,
  verifyReceiptSignature,
  type Ed25519PublicJwk,
  type ReceiptVerificationResult,
  type VerifiableReceipt,
  type WiresealJwks,
} from './verify.js';

export {
  parseWiresealErrorContext,
  type ModelsListParams,
  type ModelsListResponse,
  type WiresealErrorContext,
  type WiresealExhaustedProviderInfo,
  type WiresealExhaustedProviderKind,
  type WiresealModelEntry,
  type WiresealModelRoute,
} from './gateway.js';

export {
  canonicalizeReceiptPayload,
  verifyReceiptSignature,
  type Ed25519PublicJwk,
  type ReceiptVerificationResult,
  type VerifiableReceipt,
  type WiresealJwks,
};

/**
 * Default Wireseal AI Gateway OpenAI-compatible base URL.
 */
export const DEFAULT_WIRESEAL_BASE_URL = 'https://api.wireseal.dev/v1';

/**
 * Canonical Wireseal V5.0 HTTP request & response header names.
 */
export const WIRESEAL_SDK_HEADERS = {
  RECEIPT_ID: 'X-Wireseal-Receipt-Id',
  SIGNATURE: 'X-Wireseal-Signature',
  MODEL_REQUESTED: 'X-Wireseal-Model-Requested',
  MODEL_SERVED: 'X-Wireseal-Model-Served',
  UPSTREAM_PROVIDER: 'X-Wireseal-Upstream-Provider',
  UPSTREAM_REQUEST_ID: 'X-Wireseal-Upstream-Request-Id',
  PROOF_TIER: 'X-Wireseal-Proof-Tier',
  QUOTA_SOURCE: 'X-Wireseal-Quota-Source',
  ALLOW_FALLBACK: 'X-Wireseal-Allow-Fallback',
  PERSIST_RECEIPT: 'X-Wireseal-Persist-Receipt',
  ZDR_ONLY: 'X-Wireseal-Zdr-Only',
  ZDR_ENFORCED: 'X-Wireseal-Zdr-Enforced',
  FAILOVER_COUNT: 'X-Wireseal-Failover-Count',
  FAILOVER_REASON: 'X-Wireseal-Failover-Reason',
  ATTEMPTED_PROVIDERS: 'X-Wireseal-Attempted-Providers',
  TOOL_SAFETY: 'X-Wireseal-Tool-Safety',
  SILENT_SWAP: 'X-Wireseal-Silent-Swap',
  MAPPED_FROM: 'X-Wireseal-Mapped-From',
  ROUTE_TIER: 'X-Wireseal-Route-Tier',
  ROUTE_REASON: 'X-Wireseal-Route-Reason',
  QUEUED_MS: 'X-Wireseal-Queued-Ms',
  NEVER_STOP: 'X-Wireseal-Never-Stop',
  NEVER_STOP_ACTIVE: 'X-Wireseal-Never-Stop-Active',
  CACHE: 'X-Wireseal-Cache',
  CACHE_READ_TOKENS: 'X-Wireseal-Cache-Read-Tokens',
  SESSION_ID: 'X-Wireseal-Session-Id',
  REDACT: 'X-Wireseal-Redact',
  REDACT_MODE: 'X-Wireseal-Redact-Mode',
  REDACTED_COUNT: 'X-Wireseal-Redacted-Count',
  COMPACT: 'X-Wireseal-Compact',
  COMPACTED_CHARS: 'X-Wireseal-Compacted-Chars',
  COMPACTED_RATIO: 'X-Wireseal-Compacted-Ratio',
  ONLINE: 'X-Wireseal-Online',
  WEB_SEARCH: 'X-Wireseal-Web-Search',
  WEB_SOURCES: 'X-Wireseal-Web-Sources',
  WEB_CITATIONS: 'X-Wireseal-Web-Citations',
  STRUCTURED_OUTPUT: 'X-Wireseal-Structured-Output',
  COMPAT_FALLBACK: 'X-Wireseal-Compat-Fallback',
  RECEIPT_PERSISTED: 'X-Wireseal-Receipt-Persisted',
  RECEIPT_PERSISTENCE: 'X-Wireseal-Receipt-Persistence',
  PROVIDER_ORDER: 'X-Wireseal-Provider-Order',
  PROVIDER_IGNORE: 'X-Wireseal-Provider-Ignore',
  PROVIDER_ONLY: 'X-Wireseal-Provider-Only',
  SORT: 'X-Wireseal-Sort',
} as const;

/**
 * All 8 composable Wireseal V5.0 routing & privacy model modifiers.
 */
export interface WiresealModelModifiers {
  readonly zdr?: boolean;
  readonly fast?: boolean;
  readonly fallback?: boolean;
  readonly neverStop?: boolean;
  readonly redact?: boolean;
  readonly compact?: boolean;
  readonly online?: boolean;
  readonly cache?: boolean;
}

export type ProviderRoutingSort = 'latency' | 'throughput' | 'zdr';

/**
 * Granular upstream provider routing preferences.
 */
export interface ProviderRoutingOptions {
  readonly order?: readonly string[];
  readonly ignore?: readonly string[];
  readonly only?: readonly string[];
  readonly sort?: ProviderRoutingSort;
  readonly allow_fallbacks?: boolean;
}

/**
 * Structured web search citation decoded from `X-Wireseal-Web-Citations`.
 */
export interface WiresealWebCitation {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
  readonly source: string;
}

/**
 * Structured metadata parsed from Wireseal HTTP response headers (and SSE receipt trailer).
 */
export interface WiresealResponseMeta {
  readonly receiptId: string | null;
  readonly signature: string | null;
  readonly servedModel: string | null;
  readonly servedProvider: string | null;
  readonly neverStopActive: boolean;
  readonly zdrEnforced: boolean;
  readonly cacheStatus: string | null;
  readonly cacheReadTokens: number | null;
  readonly redactedCount: number;
  readonly compactedChars: number;
  readonly compactedRatio: number | null;
  readonly webSearchActive: boolean;
  readonly webSources: number;
  readonly webSourceUrls: readonly string[];
  readonly webCitations: readonly WiresealWebCitation[];
  readonly structuredOutput: string | null;
  /** Comma-separated compatibility fallbacks reported by the gateway. */
  readonly compatFallback?: string | null;
  readonly requestedModel: string | null;
  readonly upstreamRequestId: string | null;
  readonly proofTier: string | null;
  readonly quotaSource: string | null;
  readonly failoverCount: number;
  readonly failoverReason: string | null;
  readonly attemptedProviders: readonly string[];
  readonly routeTier: string | null;
  readonly routeReason: string | null;
  readonly queuedMs: number | null;
  readonly toolSafety: string | null;
  readonly silentSwap: boolean;
  readonly receiptPersisted: boolean | null;
  readonly receiptPersistence: string | null;
  readonly mappedFrom: string | null;
  readonly redactMode: string | null;
}

/**
 * Receipt trailer payload emitted in SSE comment line `: wireseal-receipt {...}` before `[DONE]`.
 */
export interface WiresealStreamReceiptTrailer {
  readonly id?: string;
  readonly kid?: string;
  readonly sig?: string;
  readonly sha256?: string;
  readonly toolCallSafety?: string;
  readonly silentSwap?: boolean;
  readonly upstreamModel?: string;
  readonly persistence?: string;
  readonly persisted?: boolean;
  readonly [key: string]: unknown;
}

export type WiresealHeadersLike =
  | Headers
  | Record<string, string | readonly string[] | undefined | null>
  | Iterable<readonly [string, string]>;

export interface WiresealClientOptions {
  readonly apiKey?: string;
  readonly baseUrl?: string;
  readonly defaultModifiers?: WiresealModelModifiers;
  readonly defaultProviderRouting?: ProviderRoutingOptions;
  readonly sessionId?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly defaultHeaders?: Record<string, string>;
  readonly timeoutMs?: number;
}

export interface WiresealRequestOptions {
  readonly modifiers?: WiresealModelModifiers;
  readonly provider?: ProviderRoutingOptions;
  readonly sessionId?: string;
  readonly headers?: Record<string, string>;
  readonly signal?: AbortSignal;
}

export interface WiresealResult<T> {
  readonly data: T;
  readonly meta: WiresealResponseMeta;
  readonly status: number;
}

export interface WiresealBinaryResult {
  readonly data: Uint8Array;
  readonly arrayBuffer: ArrayBuffer;
  readonly contentType: string;
  readonly meta: WiresealResponseMeta;
  readonly status: number;
}

// ---------------------------------------------------------------------------
// OpenAI-compatible & Wireseal API payload types
// ---------------------------------------------------------------------------

export interface ChatContentPart {
  readonly type: string;
  readonly text?: string;
  readonly image_url?: { readonly url: string; readonly detail?: 'auto' | 'low' | 'high' };
  readonly [key: string]: unknown;
}

export interface ChatToolCall {
  readonly id: string;
  readonly type: 'function';
  readonly function: {
    readonly name: string;
    readonly arguments: string;
  };
}

export interface ChatMessage {
  readonly role: 'system' | 'developer' | 'user' | 'assistant' | 'tool';
  readonly content: string | readonly ChatContentPart[] | null;
  readonly name?: string;
  readonly tool_call_id?: string;
  readonly tool_calls?: readonly ChatToolCall[];
  readonly reasoning_content?: string;
  readonly [key: string]: unknown;
}

export interface ChatToolDefinition {
  readonly type: 'function' | (string & {});
  readonly function?: {
    readonly name: string;
    readonly description?: string;
    readonly parameters?: Record<string, unknown>;
    readonly strict?: boolean;
  };
  readonly [key: string]: unknown;
}

export interface ChatCompletionCreateParamsBase extends WiresealRequestOptions {
  readonly model: string;
  readonly messages: readonly ChatMessage[];
  readonly temperature?: number;
  readonly top_p?: number;
  readonly max_tokens?: number;
  readonly max_completion_tokens?: number;
  readonly stop?: string | readonly string[];
  readonly tools?: readonly ChatToolDefinition[];
  readonly tool_choice?: unknown;
  readonly response_format?: Record<string, unknown>;
  readonly reasoning_effort?: string;
  readonly reasoning?: {
    readonly effort?: string;
    readonly max_tokens?: number;
    readonly exclude?: boolean;
    readonly enabled?: boolean;
  };
  readonly seed?: number;
  readonly logprobs?: boolean;
  readonly top_logprobs?: number;
  readonly user?: string;
  readonly [key: string]: unknown;
}

export interface ChatCompletionCreateParamsNonStreaming extends ChatCompletionCreateParamsBase {
  readonly stream?: false;
}

export interface ChatCompletionCreateParamsStreaming extends ChatCompletionCreateParamsBase {
  readonly stream: true;
}

export type ChatCompletionCreateParams =
  | ChatCompletionCreateParamsNonStreaming
  | ChatCompletionCreateParamsStreaming
  | (ChatCompletionCreateParamsBase & { readonly stream?: boolean });

export interface ChatCompletionUsage {
  readonly prompt_tokens: number;
  readonly completion_tokens: number;
  readonly total_tokens: number;
  readonly [key: string]: unknown;
}

export interface ChatCompletionChoice {
  readonly index: number;
  readonly message: {
    readonly role: 'assistant' | string;
    readonly content: string | null;
    readonly tool_calls?: readonly ChatToolCall[];
    readonly reasoning_content?: string | null;
    readonly [key: string]: unknown;
  };
  readonly finish_reason: string | null;
  readonly logprobs?: unknown;
}

export interface ChatCompletion {
  readonly id: string;
  readonly object: 'chat.completion' | string;
  readonly created: number;
  readonly model: string;
  readonly choices: readonly ChatCompletionChoice[];
  readonly usage?: ChatCompletionUsage;
  readonly [key: string]: unknown;
}

export interface ChatCompletionChunkDelta {
  readonly role?: string;
  readonly content?: string | null;
  readonly reasoning_content?: string | null;
  readonly tool_calls?: readonly Record<string, unknown>[];
  readonly [key: string]: unknown;
}

export interface ChatCompletionChunk {
  readonly id: string;
  readonly object: 'chat.completion.chunk' | string;
  readonly created: number;
  readonly model: string;
  readonly choices: readonly {
    readonly index: number;
    readonly delta: ChatCompletionChunkDelta;
    readonly finish_reason: string | null;
  }[];
  readonly usage?: ChatCompletionUsage | null;
  readonly [key: string]: unknown;
}

export interface ResponseCreateParamsBase extends WiresealRequestOptions {
  readonly model: string;
  readonly input: string | readonly Record<string, unknown>[];
  readonly instructions?: string;
  readonly tools?: readonly Record<string, unknown>[];
  readonly tool_choice?: unknown;
  readonly max_output_tokens?: number;
  readonly max_tokens?: number;
  readonly temperature?: number;
  readonly top_p?: number;
  readonly reasoning?: Record<string, unknown>;
  readonly text?: Record<string, unknown>;
  readonly user?: string;
  readonly metadata?: Record<string, unknown>;
  readonly parallel_tool_calls?: boolean;
  readonly [key: string]: unknown;
}

export interface ResponseCreateParamsNonStreaming extends ResponseCreateParamsBase {
  readonly stream?: false;
}

export interface ResponseCreateParamsStreaming extends ResponseCreateParamsBase {
  readonly stream: true;
}

export type ResponseCreateParams =
  | ResponseCreateParamsNonStreaming
  | ResponseCreateParamsStreaming
  | (ResponseCreateParamsBase & { readonly stream?: boolean });

export interface ResponsesApiResponse {
  readonly id: string;
  readonly object: 'response' | string;
  readonly created_at?: number;
  readonly status?: string;
  readonly model: string;
  readonly output?: readonly Record<string, unknown>[];
  readonly output_text?: string;
  readonly usage?: Record<string, unknown>;
  readonly [key: string]: unknown;
}

export interface ResponsesStreamEvent {
  readonly type?: string;
  readonly [key: string]: unknown;
}

export interface DecisionCreateParams extends WiresealRequestOptions {
  readonly model?: string;
  readonly input?: unknown;
  readonly state?: unknown;
  readonly questions: Record<string, unknown>;
  readonly [key: string]: unknown;
}

export interface DecisionResponse {
  readonly model?: string;
  readonly provider?: string;
  readonly answers?: Record<string, unknown>;
  readonly results?: Record<string, unknown>;
  readonly [key: string]: unknown;
}

export interface EmbeddingCreateParams extends WiresealRequestOptions {
  readonly model?: string;
  readonly input: string | readonly string[] | readonly unknown[];
  readonly dimensions?: number;
  readonly encoding_format?: 'float' | 'base64' | string;
  readonly task_type?: string;
  readonly user?: string;
  readonly [key: string]: unknown;
}

export interface EmbeddingObject {
  readonly object: 'embedding' | string;
  readonly index: number;
  readonly embedding: readonly number[] | string;
}

export interface EmbeddingResponse {
  readonly object: 'list' | string;
  readonly model: string;
  readonly data: readonly EmbeddingObject[];
  readonly usage?: Record<string, unknown>;
  readonly [key: string]: unknown;
}

export interface WiresealReceipt {
  readonly version: string;
  readonly receiptId: string;
  readonly issuedAt: string;
  readonly keyId: string;
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly upstreamProvider: string;
  readonly upstreamRequestId: string | null;
  readonly proofTier: string;
  readonly quotaSource: string;
  readonly stream: boolean;
  readonly requestSha256: string;
  readonly responseSha256: string;
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly ttftMs: number | null;
  readonly latencyMs: number | null;
  readonly signature: string;
  readonly merkleIndex?: number | null;
  readonly merkleRoot?: string | null;
  readonly [key: string]: unknown;
}

export interface ReceiptVerifyOptions {
  readonly jwks?: WiresealJwks;
  readonly headers?: Record<string, string>;
  readonly signal?: AbortSignal;
}

// ---------------------------------------------------------------------------
// Anthropic Messages API (/v1/messages)
// ---------------------------------------------------------------------------

export interface AnthropicMessageParam {
  readonly role: 'user' | 'assistant';
  readonly content: string | readonly Record<string, unknown>[];
}

export interface AnthropicMessageCreateParamsBase extends WiresealRequestOptions {
  readonly model: string;
  readonly max_tokens: number;
  readonly messages: readonly AnthropicMessageParam[];
  readonly system?: string | readonly Record<string, unknown>[];
  readonly temperature?: number;
  readonly top_p?: number;
  readonly top_k?: number;
  readonly stop_sequences?: readonly string[];
  readonly tools?: readonly Record<string, unknown>[];
  readonly tool_choice?: Record<string, unknown>;
  readonly metadata?: Record<string, unknown>;
  readonly thinking?: Record<string, unknown>;
  readonly anthropicVersion?: string;
  readonly [key: string]: unknown;
}

export interface AnthropicMessageCreateParamsNonStreaming
  extends AnthropicMessageCreateParamsBase {
  readonly stream?: false;
}

export interface AnthropicMessageCreateParamsStreaming
  extends AnthropicMessageCreateParamsBase {
  readonly stream: true;
}

export type AnthropicMessageCreateParams =
  | AnthropicMessageCreateParamsNonStreaming
  | AnthropicMessageCreateParamsStreaming
  | (AnthropicMessageCreateParamsBase & { readonly stream?: boolean });

export interface AnthropicMessageResponse {
  readonly id: string;
  readonly type: 'message' | string;
  readonly role: 'assistant' | string;
  readonly model: string;
  readonly content: readonly Record<string, unknown>[];
  readonly stop_reason: string | null;
  readonly stop_sequence?: string | null;
  readonly usage?: {
    readonly input_tokens: number;
    readonly output_tokens: number;
    readonly [key: string]: unknown;
  };
  readonly [key: string]: unknown;
}

export interface AnthropicStreamEvent {
  readonly type: string;
  readonly [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Media, Rerank, OCR, 3D & Video APIs
// ---------------------------------------------------------------------------

export interface ImageGenerateParams extends WiresealRequestOptions {
  readonly prompt: string;
  readonly model?: string;
  readonly size?: string;
  readonly n?: number;
  readonly quality?: string;
  readonly response_format?: 'url' | 'b64_json' | string;
  readonly seed?: number;
  readonly [key: string]: unknown;
}

export interface ImageGenerationItem {
  readonly url?: string;
  readonly b64_json?: string;
  readonly revised_prompt?: string;
  readonly [key: string]: unknown;
}

export interface ImageGenerationResponse {
  readonly created?: number;
  readonly data: readonly ImageGenerationItem[];
  readonly [key: string]: unknown;
}

export interface AudioSpeechParams extends WiresealRequestOptions {
  readonly input: string;
  readonly model?: string;
  readonly voice?: string;
  readonly response_format?: 'mp3' | 'opus' | 'aac' | 'flac' | 'wav' | 'pcm' | string;
  readonly speed?: number;
  readonly [key: string]: unknown;
}

export interface AudioTranscriptionParams extends WiresealRequestOptions {
  readonly file: Blob | Uint8Array | ArrayBuffer;
  readonly filename?: string;
  readonly contentType?: string;
  readonly model?: string;
  readonly language?: string;
  readonly prompt?: string;
  readonly response_format?: 'json' | 'text' | 'srt' | 'verbose_json' | 'vtt' | string;
  readonly temperature?: number;
}

export interface AudioTranscriptionResponse {
  readonly text: string;
  readonly language?: string;
  readonly duration?: number;
  readonly [key: string]: unknown;
}

export interface RerankCreateParams extends WiresealRequestOptions {
  readonly query: string;
  readonly documents: readonly (string | Record<string, unknown>)[];
  readonly model?: string;
  readonly top_n?: number;
  readonly return_documents?: boolean;
  readonly [key: string]: unknown;
}

export interface RerankResultItem {
  readonly index: number;
  readonly relevance_score: number;
  readonly document?: string | Record<string, unknown>;
  readonly [key: string]: unknown;
}

export interface RerankResponse {
  readonly id?: string;
  readonly model?: string;
  readonly results: readonly RerankResultItem[];
  readonly [key: string]: unknown;
}

export interface OcrCreateParams extends WiresealRequestOptions {
  readonly image_url: string;
  readonly model?: string;
  readonly prompt?: string;
  readonly [key: string]: unknown;
}

export interface OcrResponse {
  readonly text?: string;
  readonly markdown?: string;
  readonly pages?: readonly Record<string, unknown>[];
  readonly [key: string]: unknown;
}

export interface ThreeDGenerateParams extends WiresealRequestOptions {
  readonly prompt?: string;
  readonly image?: string;
  readonly model?: string;
  readonly seed?: number;
  readonly slat_cfg_scale?: number;
  readonly ss_cfg_scale?: number;
  readonly samples?: number;
  readonly [key: string]: unknown;
}

export interface ThreeDGenerateResponse {
  readonly [key: string]: unknown;
}

/** HTTP 202 is an acknowledgement. The SDK never follows the polling URL. */
export interface WiresealPendingJob extends WiresealResult<Record<string, unknown>> {
  readonly status: 202;
  readonly job: {
    readonly requestId: string | null;
    readonly location: string | null;
    readonly retryAfter: string | null;
  };
}

export type ThreeDGenerateResult =
  | WiresealResult<ThreeDGenerateResponse>
  | WiresealBinaryResult
  | WiresealPendingJob;

export interface VideoGenerateParams extends WiresealRequestOptions {
  readonly prompt: string;
  readonly model?: string;
  readonly image?: string;
  readonly duration?: number;
  readonly seed?: number;
  readonly [key: string]: unknown;
}

export interface VideoGenerateResponse {
  readonly [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Observatory, Status, Incidents & Account Telemetry / Cooldowns APIs
// ---------------------------------------------------------------------------

export interface SimpleGetOptions {
  readonly headers?: Record<string, string>;
  readonly signal?: AbortSignal;
}

export interface StatusResponse {
  readonly generated_at?: string;
  readonly source?: string;
  readonly models?: Record<string, Record<string, unknown>>;
  readonly data?: readonly Record<string, unknown>[];
  readonly [key: string]: unknown;
}

export interface ObservatoryResponse {
  readonly object: 'observatory_snapshot' | string;
  readonly generated_at: string;
  readonly window: string;
  readonly data_source: string;
  readonly summary: Record<string, unknown>;
  readonly providers: readonly Record<string, unknown>[];
  readonly fastest_routes: readonly Record<string, unknown>[];
  readonly [key: string]: unknown;
}

export interface IncidentsListParams extends SimpleGetOptions {
  readonly limit?: number;
  readonly include_retired?: boolean;
}

export interface IncidentEntry {
  readonly id: string;
  readonly type: string;
  readonly modelId: string;
  readonly provider: string;
  readonly receiptId?: string;
  readonly detail: string;
  readonly createdAt: string;
  readonly [key: string]: unknown;
}

export interface IncidentsListResponse {
  readonly object: 'list' | string;
  readonly generated_at?: string;
  readonly count?: number;
  readonly data: readonly IncidentEntry[];
  readonly [key: string]: unknown;
}

export interface AccountTelemetryParams extends SimpleGetOptions {
  readonly window?: '24h' | '7d' | '30d';
  readonly days?: number;
  readonly day?: string;
}

export interface AccountTelemetryResponse {
  readonly userId: string;
  readonly day: string;
  readonly requestsToday: number;
  readonly promptTokensToday: number;
  readonly completionTokensToday: number;
  readonly failoversDodgedToday: number;
  readonly estimatedUsdSavedToday: number;
  readonly byProvider: Record<string, number>;
  readonly activeCooldowns: readonly Record<string, unknown>[];
  readonly daysRequested?: number;
  readonly dailySeries?: readonly Record<string, unknown>[];
  readonly hourlySeries?: readonly Record<string, unknown>[];
  readonly byApiKey?: readonly Record<string, unknown>[];
  readonly byModel?: readonly Record<string, unknown>[];
  readonly recentLogs?: readonly Record<string, unknown>[];
  readonly totalsInWindow?: Record<string, unknown>;
  readonly [key: string]: unknown;
}

export interface ClearCooldownsParams extends SimpleGetOptions {
  readonly provider: string;
  readonly keyLabel?: string;
}

export interface ClearCooldownsResponse {
  readonly ok: boolean;
  readonly userId: string;
  readonly cleared: boolean;
  readonly provider: string;
  readonly keyLabel: string | null;
  readonly clearedCount: number;
  readonly [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Error class
// ---------------------------------------------------------------------------

export class WiresealError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly type: string | undefined;
  readonly retryAfterSeconds: number | null;
  readonly meta: WiresealResponseMeta;
  readonly body: unknown;
  readonly wireseal: WiresealErrorContext | undefined;
  readonly isRetryable: boolean;

  get exhaustedProviders() {
    return this.wireseal?.exhaustedProviders ?? [];
  }

  static isInstance(error: unknown): error is WiresealError {
    return error instanceof WiresealError;
  }

  constructor(options: {
    readonly message: string;
    readonly status: number;
    readonly code?: string;
    readonly type?: string;
    readonly retryAfterSeconds?: number | null;
    readonly meta: WiresealResponseMeta;
    readonly body?: unknown;
    readonly isRetryable?: boolean;
  }) {
    super(options.message);
    this.name = 'WiresealError';
    this.status = options.status;
    this.code = options.code;
    this.type = options.type;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
    this.meta = options.meta;
    this.body = options.body;
    this.wireseal = parseWiresealErrorContext(options.body);
    this.isRetryable =
      options.isRetryable ?? ([408, 409, 429].includes(this.status) || this.status >= 500);
  }
}

// ---------------------------------------------------------------------------
// Model modifier slug builder & provider routing helpers
// ---------------------------------------------------------------------------

const MODIFIER_SUFFIX_RE = /:(zdr|fast|fallback|never-stop|redact|compact|online|cache)$/i;

const CANONICAL_MODIFIER_ORDER: readonly (readonly [keyof WiresealModelModifiers, string])[] = [
  ['zdr', 'zdr'],
  ['fast', 'fast'],
  ['fallback', 'fallback'],
  ['neverStop', 'never-stop'],
  ['redact', 'redact'],
  ['compact', 'compact'],
  ['online', 'online'],
  ['cache', 'cache'],
];

const SUFFIX_TO_KEY: Readonly<Record<string, keyof WiresealModelModifiers>> = {
  zdr: 'zdr',
  fast: 'fast',
  fallback: 'fallback',
  'never-stop': 'neverStop',
  redact: 'redact',
  compact: 'compact',
  online: 'online',
  cache: 'cache',
};

/**
 * Builds a Wireseal model slug with composable trailing routing/privacy modifiers
 * (`:zdr`, `:fast`, `:fallback`, `:never-stop`, `:redact`, `:compact`, `:online`, `:cache`).
 *
 * - Always preserves upstream `:free` suffixes (e.g. `google/gemma-4-31b-it:free:zdr:fast`).
 * - Deduplicates any trailing Wireseal modifiers already present on `model`.
 * - Passing `false` for a modifier explicitly removes it; omitting / `undefined` preserves it.
 */
export function buildWiresealModelId(
  model: string,
  modifiers?: WiresealModelModifiers,
): string {
  const trimmed = model.trim();
  if (!trimmed) return '';

  const active: Record<keyof WiresealModelModifiers, boolean> = {
    zdr: false,
    fast: false,
    fallback: false,
    neverStop: false,
    redact: false,
    compact: false,
    online: false,
    cache: false,
  };

  let base = trimmed;
  for (;;) {
    const match = MODIFIER_SUFFIX_RE.exec(base);
    if (!match) break;
    const rawSuffix = match[1]?.toLowerCase() ?? '';
    const key = SUFFIX_TO_KEY[rawSuffix];
    if (key) {
      active[key] = true;
    }
    base = base.slice(0, match.index);
  }

  if (modifiers) {
    for (const [key] of CANONICAL_MODIFIER_ORDER) {
      const override = modifiers[key];
      if (typeof override === 'boolean') {
        active[key] = override;
      }
    }
  }

  let out = base;
  for (const [key, suffix] of CANONICAL_MODIFIER_ORDER) {
    if (active[key]) {
      out += `:${suffix}`;
    }
  }
  return out;
}

/**
 * Merges client-level default modifiers with per-request modifier overrides.
 */
export function mergeWiresealModifiers(
  defaults?: WiresealModelModifiers,
  overrides?: WiresealModelModifiers,
): WiresealModelModifiers | undefined {
  if (!defaults && !overrides) return undefined;
  const merged: { -readonly [K in keyof WiresealModelModifiers]?: boolean } = {};
  for (const [key] of CANONICAL_MODIFIER_ORDER) {
    const val = overrides?.[key] ?? defaults?.[key];
    if (typeof val === 'boolean') {
      merged[key] = val;
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function cleanAllowlist(values?: readonly string[]): string[] | undefined {
  if (values === undefined) return undefined;
  if (!Array.isArray(values) || !values.length ||
      Array.from(values).some(id => typeof id !== 'string' || !id.trim() || id.includes(','))) {
    throw new TypeError('provider.only must contain one or more individual provider IDs.');
  }
  return values.map(id => id.trim());
}

function cleanStringList(values?: readonly string[]): string[] | undefined {
  if (!values || values.length === 0) return undefined;
  const cleaned = values.map((v) => v.trim()).filter(Boolean);
  return cleaned.length > 0 ? cleaned : undefined;
}

/**
 * Merges client-level default provider routing options with per-request overrides.
 */
export function mergeProviderRouting(
  defaults?: ProviderRoutingOptions,
  overrides?: ProviderRoutingOptions,
): ProviderRoutingOptions | undefined {
  if (!defaults && !overrides) return undefined;
  const order = cleanStringList(overrides?.order ?? defaults?.order);
  const ignore = cleanStringList(overrides?.ignore ?? defaults?.ignore);
  const only = cleanAllowlist(overrides?.only !== undefined ? overrides.only : defaults?.only);
  const sort = overrides?.sort ?? defaults?.sort;
  const allowFallbacks =
    overrides?.allow_fallbacks !== undefined
      ? overrides.allow_fallbacks
      : defaults?.allow_fallbacks;

  const result: {
    order?: readonly string[];
    ignore?: readonly string[];
    only?: readonly string[];
    sort?: ProviderRoutingSort;
    allow_fallbacks?: boolean;
  } = {};

  if (order) result.order = order;
  if (ignore) result.ignore = ignore;
  if (only) result.only = only;
  if (sort) result.sort = sort;
  if (typeof allowFallbacks === 'boolean') result.allow_fallbacks = allowFallbacks;

  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Builds Wireseal `X-Wireseal-*` HTTP request headers from modifiers, provider routing, and session ID.
 */
export function buildWiresealRequestHeaders(options: {
  readonly modifiers?: WiresealModelModifiers;
  readonly providerRouting?: ProviderRoutingOptions;
  readonly sessionId?: string;
  readonly extraHeaders?: Record<string, string>;
}): Record<string, string> {
  const headers: Record<string, string> = {};
  const { modifiers, providerRouting, sessionId, extraHeaders } = options;

  if (modifiers?.zdr) {
    headers[WIRESEAL_SDK_HEADERS.ZDR_ONLY] = 'true';
  }
  if (modifiers?.neverStop) {
    headers[WIRESEAL_SDK_HEADERS.NEVER_STOP] = 'true';
  }
  if (modifiers?.redact) {
    headers[WIRESEAL_SDK_HEADERS.REDACT] = 'true';
  }
  if (modifiers?.compact) {
    headers[WIRESEAL_SDK_HEADERS.COMPACT] = 'true';
  }
  if (modifiers?.online) {
    headers[WIRESEAL_SDK_HEADERS.ONLINE] = 'true';
  }
  if (modifiers?.cache) {
    headers[WIRESEAL_SDK_HEADERS.CACHE] = 'true';
  }

  if (typeof providerRouting?.allow_fallbacks === 'boolean') {
    headers[WIRESEAL_SDK_HEADERS.ALLOW_FALLBACK] = String(providerRouting.allow_fallbacks);
  } else if (modifiers?.fallback) {
    headers[WIRESEAL_SDK_HEADERS.ALLOW_FALLBACK] = 'true';
  }

  const order = cleanStringList(providerRouting?.order);
  if (order) {
    headers[WIRESEAL_SDK_HEADERS.PROVIDER_ORDER] = order.join(',');
  }
  const ignore = cleanStringList(providerRouting?.ignore);
  if (ignore) {
    headers[WIRESEAL_SDK_HEADERS.PROVIDER_IGNORE] = ignore.join(',');
  }
  const only = cleanAllowlist(providerRouting?.only);
  if (only) {
    headers[WIRESEAL_SDK_HEADERS.PROVIDER_ONLY] = only.join(',');
  }

  if (providerRouting?.sort) {
    headers[WIRESEAL_SDK_HEADERS.SORT] = providerRouting.sort;
  } else if (modifiers?.fast) {
    headers[WIRESEAL_SDK_HEADERS.SORT] = 'latency';
  }

  const trimmedSession = sessionId?.trim();
  if (trimmedSession) {
    headers[WIRESEAL_SDK_HEADERS.SESSION_ID] = trimmedSession;
  }

  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (v !== undefined) {
        headers[k] = v;
      }
    }
  }

  return headers;
}

// ---------------------------------------------------------------------------
// Response header metadata parser
// ---------------------------------------------------------------------------

function toLowerHeaderMap(headers: WiresealHeadersLike): Map<string, string> {
  const map = new Map<string, string>();
  const add = (name: string, value: string) => {
    const key = name.toLowerCase();
    const previous = map.get(key);
    const list =
      key === 'x-wireseal-attempted-providers' ||
      key === 'x-wireseal-web-sources' ||
      key === 'x-wireseal-compat-fallback';
    map.set(key, list && previous ? previous + ', ' + value : value);
  };
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    headers.forEach((value, key) => add(key, value));
    return map;
  }
  if (Symbol.iterator in headers) {
    for (const entry of headers as Iterable<readonly [string, string]>) {
      if (Array.isArray(entry) && entry.length >= 2) {
        add(String(entry[0]), String(entry[1]));
      }
    }
    return map;
  }
  for (const [key, rawVal] of Object.entries(headers)) {
    if (rawVal === undefined || rawVal === null) continue;
    for (const value of Array.isArray(rawVal) ? rawVal : [rawVal]) add(key, String(value));
  }
  return map;
}

function getHeader(map: Map<string, string>, name: string): string | null {
  const val = map.get(name.toLowerCase());
  if (val === undefined) return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseOptionalBoolHeader(val: string | null): boolean | null {
  if (!val) return null;
  const lower = val.toLowerCase();
  if (lower === 'true' || lower === '1' || lower === 'yes') return true;
  if (lower === 'false' || lower === '0' || lower === 'no') return false;
  return null;
}

function parseBoolHeader(val: string | null): boolean {
  if (!val) return false;
  const lower = val.toLowerCase();
  return lower === 'true' || lower === '1' || lower === 'yes';
}

function parseWebSearchHeader(val: string | null): boolean {
  if (!val) return false;
  const lower = val.toLowerCase();
  return !['false', '0', 'off', 'none', 'disabled', 'no'].includes(lower);
}

function parseOptionalInt(val: string | null): number | null {
  if (!val) return null;
  if (!/^\d+$/.test(val)) return null;
  const n = Number.parseInt(val, 10);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function parseOptionalRatio(val: string | null): number | null {
  if (!val) return null;
  if (val.endsWith('%')) {
    const pct = Number(val.slice(0, -1).trim());
    return Number.isFinite(pct) ? pct / 100 : null;
  }
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function parseCsvHeader(val: string | null): readonly string[] {
  if (!val) return [];
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function isSafeHttpUrl(raw: string): boolean {
  if (!raw || /[\u0000-\u001f\u007f]/.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function decodeBase64UrlToUtf8(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || !/^[A-Za-z0-9\-_]+={0,2}$/.test(trimmed)) return null;
  const base64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (base64.length % 4)) % 4;
  const padded = base64 + '='.repeat(padLen);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

function deriveCitationSource(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function parseWebCitationsHeader(val: string | null): readonly WiresealWebCitation[] {
  if (!val) return [];
  const decoded = decodeBase64UrlToUtf8(val);
  if (!decoded) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const citations: WiresealWebCitation[] = [];
  const limit = Math.min(parsed.length, 50);
  for (let i = 0; i < limit; i++) {
    const item = parsed[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const rawUrl =
      typeof rec.u === 'string'
        ? rec.u.trim()
        : typeof rec.url === 'string'
          ? rec.url.trim()
          : '';
    if (!isSafeHttpUrl(rawUrl)) continue;
    const title =
      typeof rec.t === 'string'
        ? rec.t.trim()
        : typeof rec.title === 'string'
          ? rec.title.trim()
          : '';
    const snippet =
      typeof rec.s === 'string'
        ? rec.s.trim()
        : typeof rec.snippet === 'string'
          ? rec.snippet.trim()
          : '';
    const explicitSource = typeof rec.source === 'string' ? rec.source.trim() : '';
    const source = explicitSource || deriveCitationSource(rawUrl);
    citations.push({ title, url: rawUrl, snippet, source });
  }
  return citations;
}

function parseWebSourcesHeader(val: string | null): {
  readonly count: number;
  readonly urls: readonly string[];
} {
  if (!val) return { count: 0, urls: [] };
  const numericCount = parseOptionalInt(val);
  if (numericCount !== null) {
    return { count: numericCount, urls: [] };
  }
  if (val.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(val);
      if (Array.isArray(parsed)) {
        const out: string[] = [];
        for (const item of parsed) {
          if (typeof item === 'string' && isSafeHttpUrl(item.trim())) {
            out.push(item.trim());
          } else if (
            item &&
            typeof item === 'object' &&
            'url' in item &&
            typeof (item as { url?: unknown }).url === 'string'
          ) {
            const url = (item as { url: string }).url.trim();
            if (isSafeHttpUrl(url)) out.push(url);
          }
        }
        return { count: out.length, urls: out };
      }
    } catch {
      // Fall through to CSV parsing
    }
  }
  const urls = parseCsvHeader(val).filter(isSafeHttpUrl);
  return { count: urls.length, urls };
}

/**
 * Parses Wireseal response headers (`Headers`, plain object, or `[key, value]` iterable)
 * into a strongly typed `WiresealResponseMeta` object.
 */
export function parseWiresealHeaders(headers: WiresealHeadersLike): WiresealResponseMeta {
  const map = toLowerHeaderMap(headers);
  const rawUpstreamReqId = getHeader(map, WIRESEAL_SDK_HEADERS.UPSTREAM_REQUEST_ID);
  const parsedWebSources = parseWebSourcesHeader(getHeader(map, WIRESEAL_SDK_HEADERS.WEB_SOURCES));
  const webCitations = parseWebCitationsHeader(getHeader(map, WIRESEAL_SDK_HEADERS.WEB_CITATIONS));

  const urlSet = new Set<string>();
  for (const url of parsedWebSources.urls) {
    urlSet.add(url);
  }
  for (const citation of webCitations) {
    if (isSafeHttpUrl(citation.url)) {
      urlSet.add(citation.url);
    }
  }
  const webSourceUrls = Array.from(urlSet);
  const webSources = Math.max(parsedWebSources.count, webCitations.length);

  return {
    receiptId: getHeader(map, WIRESEAL_SDK_HEADERS.RECEIPT_ID),
    signature: getHeader(map, WIRESEAL_SDK_HEADERS.SIGNATURE),
    servedModel: getHeader(map, WIRESEAL_SDK_HEADERS.MODEL_SERVED),
    servedProvider: getHeader(map, WIRESEAL_SDK_HEADERS.UPSTREAM_PROVIDER),
    neverStopActive: parseBoolHeader(getHeader(map, WIRESEAL_SDK_HEADERS.NEVER_STOP_ACTIVE)),
    zdrEnforced: parseBoolHeader(getHeader(map, WIRESEAL_SDK_HEADERS.ZDR_ENFORCED)),
    cacheStatus: getHeader(map, WIRESEAL_SDK_HEADERS.CACHE),
    cacheReadTokens: parseOptionalInt(getHeader(map, WIRESEAL_SDK_HEADERS.CACHE_READ_TOKENS)),
    redactedCount: parseOptionalInt(getHeader(map, WIRESEAL_SDK_HEADERS.REDACTED_COUNT)) ?? 0,
    compactedChars: parseOptionalInt(getHeader(map, WIRESEAL_SDK_HEADERS.COMPACTED_CHARS)) ?? 0,
    compactedRatio: parseOptionalRatio(getHeader(map, WIRESEAL_SDK_HEADERS.COMPACTED_RATIO)),
    webSearchActive: parseWebSearchHeader(getHeader(map, WIRESEAL_SDK_HEADERS.WEB_SEARCH)),
    webSources,
    webSourceUrls,
    webCitations,
    structuredOutput: getHeader(map, WIRESEAL_SDK_HEADERS.STRUCTURED_OUTPUT),
    compatFallback: getHeader(map, WIRESEAL_SDK_HEADERS.COMPAT_FALLBACK),
    requestedModel: getHeader(map, WIRESEAL_SDK_HEADERS.MODEL_REQUESTED),
    upstreamRequestId: rawUpstreamReqId && rawUpstreamReqId !== 'none' ? rawUpstreamReqId : null,
    proofTier: getHeader(map, WIRESEAL_SDK_HEADERS.PROOF_TIER),
    quotaSource: getHeader(map, WIRESEAL_SDK_HEADERS.QUOTA_SOURCE),
    failoverCount: parseOptionalInt(getHeader(map, WIRESEAL_SDK_HEADERS.FAILOVER_COUNT)) ?? 0,
    failoverReason: getHeader(map, WIRESEAL_SDK_HEADERS.FAILOVER_REASON),
    attemptedProviders: parseCsvHeader(getHeader(map, WIRESEAL_SDK_HEADERS.ATTEMPTED_PROVIDERS)),
    routeTier: getHeader(map, WIRESEAL_SDK_HEADERS.ROUTE_TIER),
    routeReason: getHeader(map, WIRESEAL_SDK_HEADERS.ROUTE_REASON),
    queuedMs: parseOptionalInt(getHeader(map, WIRESEAL_SDK_HEADERS.QUEUED_MS)),
    toolSafety: getHeader(map, WIRESEAL_SDK_HEADERS.TOOL_SAFETY),
    silentSwap: parseBoolHeader(getHeader(map, WIRESEAL_SDK_HEADERS.SILENT_SWAP)),
    receiptPersisted: parseOptionalBoolHeader(getHeader(map, WIRESEAL_SDK_HEADERS.RECEIPT_PERSISTED)),
    receiptPersistence: getHeader(map, WIRESEAL_SDK_HEADERS.RECEIPT_PERSISTENCE),
    mappedFrom: getHeader(map, WIRESEAL_SDK_HEADERS.MAPPED_FROM),
    redactMode: getHeader(map, WIRESEAL_SDK_HEADERS.REDACT_MODE),
  };
}

const SDK_TEXT_ENCODER = new TextEncoder();
const SDK_HEX_TABLE: readonly string[] = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, '0'),
);

/**
 * Edge-compatible SHA-256 hex digest using standard WebCrypto (`crypto.subtle`).
 */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? SDK_TEXT_ENCODER.encode(input) : input;
  const data = bytes.buffer instanceof ArrayBuffer
    ? (bytes as Uint8Array<ArrayBuffer>)
    : new Uint8Array(bytes);
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', data));
  let out = '';
  for (let i = 0; i < digest.length; i++) {
    out += SDK_HEX_TABLE[digest[i]!]!;
  }
  return out;
}

// ---------------------------------------------------------------------------
// SSE AsyncIterable stream with final receipt trailer metadata
// ---------------------------------------------------------------------------

const RECEIPT_TRAILER_PREFIX = ': wireseal-receipt ';

function isMeaningfulStreamErrorValue(val: unknown): boolean {
  if (val === null || val === undefined || val === false) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') {
    return Object.values(val as Record<string, unknown>).some(isMeaningfulStreamErrorValue);
  }
  return Boolean(val);
}

function buildWiresealPayloadError(
  parsed: Record<string, unknown>,
  meta: WiresealResponseMeta,
  headers?: Headers,
  streaming = false,
): WiresealError | null {
  let rawErr: unknown = undefined;
  let isResponseFailed = false;

  if (isMeaningfulStreamErrorValue(parsed.error)) {
    rawErr = parsed.error;
  } else if (parsed.type === 'error') {
    rawErr = parsed;
  } else if (parsed.type === 'response.failed' || (parsed.object === 'response' && parsed.status === 'failed')) {
    isResponseFailed = true;
    const respObj =
      parsed.response && typeof parsed.response === 'object' && !Array.isArray(parsed.response)
        ? (parsed.response as Record<string, unknown>)
        : undefined;
    if (respObj && isMeaningfulStreamErrorValue(respObj.error)) {
      rawErr = respObj.error;
    }
  }

  if (rawErr === undefined && !isResponseFailed) {
    return null;
  }

  const errObj =
    rawErr && typeof rawErr === 'object' && !Array.isArray(rawErr)
      ? (rawErr as Record<string, unknown>)
      : undefined;
  const message =
    typeof errObj?.message === 'string' && errObj.message.trim()
      ? errObj.message.trim()
      : typeof rawErr === 'string' && rawErr.trim()
        ? rawErr.trim()
        : isResponseFailed
          ? (streaming ? 'Wireseal response stream failed' : 'Wireseal response failed')
          : (streaming ? 'Wireseal mid-stream error' : 'Wireseal application error');
  const code =
    typeof errObj?.code === 'string' && errObj.code.trim()
      ? errObj.code.trim()
      : undefined;
  const type =
    typeof errObj?.type === 'string' && errObj.type.trim()
      ? errObj.type.trim()
      : undefined;
  return new WiresealError({
    message,
    status: streamErrorStatus(errObj ?? parsed),
    retryAfterSeconds: parseRetryAfter(headers?.get('retry-after')),
    ...(code ? { code } : {}),
    ...(type ? { type } : {}),
    meta,
    body: parsed,
  });
}

/**
 * AsyncIterable SSE stream returned when `stream: true`.
 *
 * Exposes `meta` (initially populated from HTTP response headers and enriched with
 * the Ed25519 signature when the gateway emits `: wireseal-receipt {...}` before `[DONE]`)
 * and `finalMeta` (Promise resolving to the final metadata when streaming completes).
 */
export class WiresealStream<TChunk = ChatCompletionChunk> implements AsyncIterable<TChunk> {
  private _meta: WiresealResponseMeta;
  private readonly _servedModelFromHeader: boolean;
  private _receiptTrailer: WiresealStreamReceiptTrailer | null = null;
  private _consumed = false;
  private _closed = false;
  private _reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  private readonly _onAbort = () => this.close();
  private _resolveFinalMeta!: (meta: WiresealResponseMeta) => void;
  private readonly _idleTimeoutMs: number | undefined;
  readonly finalMeta: Promise<WiresealResponseMeta>;
  readonly response: Response;

  constructor(
    response: Response,
    initialMeta: WiresealResponseMeta,
    idleTimeoutMs?: number,
    private readonly onClose?: () => void,
    private readonly signal?: AbortSignal,
  ) {
    this.response = response;
    this._meta = initialMeta;
    this._servedModelFromHeader = Boolean(
      initialMeta.servedModel && initialMeta.servedModel.trim(),
    );
    this._idleTimeoutMs =
      typeof idleTimeoutMs === 'number' && idleTimeoutMs > 0 ? idleTimeoutMs : undefined;
    this.finalMeta = new Promise<WiresealResponseMeta>((resolve) => {
      this._resolveFinalMeta = resolve;
    });
    if (signal?.aborted) this.close();
    else signal?.addEventListener('abort', this._onAbort, { once: true });
  }

  get meta(): WiresealResponseMeta {
    return this._meta;
  }

  get receiptTrailer(): WiresealStreamReceiptTrailer | null {
    return this._receiptTrailer;
  }

  get receipt(): WiresealStreamReceiptTrailer | null {
    return this._receiptTrailer;
  }

  private applyTrailer(rawJson: string): void {
    try {
      const parsed: unknown = JSON.parse(rawJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      const trailer = parsed as WiresealStreamReceiptTrailer;
      this._receiptTrailer = trailer;
      const trailerModel =
        !this._servedModelFromHeader &&
        typeof trailer.upstreamModel === 'string' &&
        trailer.upstreamModel.trim()
          ? trailer.upstreamModel.trim()
          : this._meta.servedModel;
      this._meta = {
        ...this._meta,
        receiptId:
          typeof trailer.id === 'string' && trailer.id.trim()
            ? trailer.id.trim()
            : this._meta.receiptId,
        signature:
          typeof trailer.sig === 'string' && trailer.sig.trim()
            ? trailer.sig.trim()
            : this._meta.signature,
        servedModel: trailerModel,
        toolSafety:
          typeof trailer.toolCallSafety === 'string' && trailer.toolCallSafety.trim()
            ? trailer.toolCallSafety.trim()
            : this._meta.toolSafety,
        silentSwap:
          typeof trailer.silentSwap === 'boolean'
            ? trailer.silentSwap
            : this._meta.silentSwap,
        receiptPersisted:
          typeof trailer.persisted === 'boolean'
            ? trailer.persisted
            : this._meta.receiptPersisted,
        receiptPersistence:
          typeof trailer.persistence === 'string' && trailer.persistence.trim()
            ? trailer.persistence.trim()
            : this._meta.receiptPersistence,
      };
    } catch {
      // Ignore malformed trailer comment
    }
  }

  private close() {
    if (this._closed) return;
    this._closed = true;
    this.signal?.removeEventListener('abort', this._onAbort);
    // Never await transport cleanup. A slow cancel must not strand finalMeta.
    if (this._reader) {
      void this._reader.cancel().catch(() => {});
      this._reader.releaseLock();
      this._reader = undefined;
    } else if (this.response.body && !this.response.body.locked) {
      void this.response.body.cancel().catch(() => {});
    }
    this._resolveFinalMeta(this._meta);
    this.onClose?.();
  }

  [Symbol.asyncIterator](): AsyncIterableIterator<TChunk> {
    if (this._consumed) {
      return {
        [Symbol.asyncIterator]() { return this; },
        async next() { throw new Error('WiresealStream has already been consumed.'); },
      };
    }
    this._consumed = true;
    const events = this.readEvents();
    // Async generators queue return/throw behind an outstanding next(), and
    // skip finally altogether before the first next(). Cancel outside that queue.
    return {
      [Symbol.asyncIterator]() { return this; },
      next: () => events.next(),
      return: value => {
        this.close();
        return events.return(value);
      },
      throw: error => {
        this.close();
        return events.throw(error);
      },
    };
  }

  private async *readEvents(): AsyncGenerator<TChunk> {
    this.signal?.throwIfAborted();
    const decoder = new SseLineDecoder();
    let dataLines: string[] = [];
    let sawSseData = false;
    const nonSseLines: string[] = [];
    let nonSseChars = 0;
    let pendingErrorPayload: Record<string, unknown> | null = null;
    let drainDeadline = 0;
    let drainLines = 64;
    let drainBytes = 65536;

    const flushEvent = (): { done: boolean; chunk?: TChunk } => {
      if (dataLines.length === 0) return { done: false };
      const payload = dataLines.join('\n').trim();
      dataLines = [];
      if (!payload) return { done: false };
      if (payload === '[DONE]') return { done: true };
      if (pendingErrorPayload !== null) return { done: false };

      let parsed: unknown;
      try {
        parsed = JSON.parse(payload);
      } catch {
        return { done: false };
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { done: false };
      const record = parsed as Record<string, unknown>;
      if (buildWiresealPayloadError(record, this._meta) !== null) {
        pendingErrorPayload = record;
        drainDeadline = Date.now() + 250;
        return { done: false };
      }
      if (!this._servedModelFromHeader && !this._meta.servedModel) {
        for (const source of [record, record.response, record.type === 'message_start' ? record.message : null]) {
          if (!source || typeof source !== 'object' || !('model' in source)) continue;
          if (typeof source.model !== 'string' || !source.model.trim()) continue;
          this._meta = { ...this._meta, servedModel: source.model.trim() };
          break;
        }
      }
      return { done: false, chunk: parsed as TChunk };
    };

    const readNextChunk = async (source: ReadableStreamDefaultReader<Uint8Array>) => {
      const timeout = pendingErrorPayload
        ? Math.min(this._idleTimeoutMs ?? Infinity, drainDeadline - Date.now())
        : this._idleTimeoutMs;
      if (timeout === undefined) return source.read();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          source.read(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              reject(new Error(`Wireseal SSE stream idle timeout after ${timeout}ms`));
            }, timeout);
          }),
        ]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    };

    const mediaType = this.response.headers
      .get('content-type')
      ?.split(';', 1)[0]
      ?.trim()
      .toLowerCase();
    const isJsonContentType =
      mediaType === 'application/json' || Boolean(mediaType?.endsWith('+json'));

    try {
      if (!this.response.body) {
        if (isJsonContentType) {
          throw new WiresealError({
            message:
              'Expected text/event-stream SSE response for streaming request, but received application/json body.',
            status: 502,
            code: 'stream_protocol_error',
            type: 'protocol_error',
            isRetryable: false,
            meta: this._meta,
            body: null,
          });
        }
        return;
      }
      const reader = this.response.body.getReader();
      this._reader = reader;
      let drainFailure: unknown;
      try {
        // After an application error only look for receipt comments, within
        // a single time/byte/line budget even if the peer keeps sending data.
        read: for (;;) {
          if (pendingErrorPayload && (drainBytes <= 0 || Date.now() >= drainDeadline)) break;
          const { value, done } = await readNextChunk(reader);
          this.signal?.throwIfAborted();
          if (this._closed) return;
          let bytes = value;
          if (pendingErrorPayload && bytes) {
            bytes = bytes.subarray(0, drainBytes);
            drainBytes -= bytes.length;
          }
          for (const line of decoder.decode(bytes)) {
            if (pendingErrorPayload) {
              if (--drainLines < 0 || line.length > 65536) break read;
              if (line.startsWith('data:') && line.slice(5).trim() === '[DONE]') break read;
              if (!line.startsWith(RECEIPT_TRAILER_PREFIX)) continue;
            }
            if (line === '') {
              const event = flushEvent();
              if (event.done) break read;
              if (event.chunk !== undefined) {
                yield event.chunk;
                this.signal?.throwIfAborted();
                if (this._closed) return;
              }
            } else if (line.startsWith(RECEIPT_TRAILER_PREFIX)) {
              this.applyTrailer(line.slice(RECEIPT_TRAILER_PREFIX.length).trim());
            } else if (line.startsWith('data:')) {
              sawSseData = true;
              const rawData = line.slice(5);
              dataLines.push(rawData.startsWith(' ') ? rawData.slice(1) : rawData);
            } else if (
              !sawSseData &&
              !line.startsWith(':') &&
              !line.startsWith('event:') &&
              !line.startsWith('id:') &&
              !line.startsWith('retry:') &&
              nonSseChars < 65536
            ) {
              nonSseLines.push(line);
              nonSseChars += line.length;
            }
          }
          if (done) {
            const event = flushEvent();
            if (event.chunk !== undefined) {
              yield event.chunk;
              this.signal?.throwIfAborted();
              if (this._closed) return;
            }
            break;
          }
        }
      } catch (cause) {
        if (!pendingErrorPayload) throw cause;
        drainFailure = cause;
      }

      if (pendingErrorPayload) {
        // Rebuild with the final metadata, including any receipt just drained.
        const error = buildWiresealPayloadError(pendingErrorPayload, this._meta, this.response.headers, true)!;
        if (drainFailure !== undefined) error.cause = drainFailure;
        throw error;
      }

      if (!sawSseData && (isJsonContentType || nonSseLines.length > 0)) {
        const candidate = nonSseLines.join('\n').trim();
        let parsedBare: unknown = null;
        if (candidate) {
          try {
            parsedBare = JSON.parse(candidate);
          } catch {
            parsedBare = null;
          }
        }
        if (parsedBare && typeof parsedBare === 'object' && !Array.isArray(parsedBare)) {
          const bareErr = buildWiresealPayloadError(
            parsedBare as Record<string, unknown>,
            this._meta,
            this.response.headers,
            true,
          );
          if (bareErr !== null) throw bareErr;
        }
        if (isJsonContentType || candidate.length > 0) {
          throw new WiresealError({
            message:
              'Expected text/event-stream SSE response for streaming request, but received application/json body.',
            status: 502,
            code: 'stream_protocol_error',
            type: 'protocol_error',
            isRetryable: false,
            meta: this._meta,
            body: parsedBare ?? candidate,
          });
        }
      }
    } finally {
      this.close();
    }
  }

  /**
   * Collects all streamed chunks and returns them alongside the final receipt metadata.
   */
  async toArray(): Promise<{ readonly chunks: TChunk[]; readonly meta: WiresealResponseMeta }> {
    const chunks: TChunk[] = [];
    for await (const chunk of this) {
      chunks.push(chunk);
    }
    return { chunks, meta: this._meta };
  }
}

// ---------------------------------------------------------------------------
// Wireseal Client
// ---------------------------------------------------------------------------

function normalizeBaseUrl(raw?: string): string {
  let value = (raw ?? DEFAULT_WIRESEAL_BASE_URL).trim();
  while (value.endsWith('/')) {
    value = value.slice(0, -1);
  }
  if (!value) return DEFAULT_WIRESEAL_BASE_URL;
  try {
    const parsed = new URL(value);
    if (parsed.pathname === '/' || parsed.pathname === '') {
      return `${parsed.origin}/v1`;
    }
  } catch {
    // Keep non-URL relative strings untouched
  }
  return value;
}

/** Proxies may relay an application error inside an HTTP 200 envelope. */
async function readInferenceJson<T>(response: Response, meta: WiresealResponseMeta): Promise<T> {
  const data: unknown = await response.json();
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const error = buildWiresealPayloadError(data as Record<string, unknown>, meta, response.headers);
    if (error) throw error;
  }
  return data as T;
}

async function parseErrorResponse(response: Response, meta: WiresealResponseMeta): Promise<WiresealError> {
  const retryAfterSeconds = parseRetryAfter(response.headers.get('retry-after'));
  let body: unknown;
  let message = `Wireseal API request failed with status ${response.status}`;
  let code: string | undefined;
  let type: string | undefined;

  try {
    const text = await response.text();
    if (text) {
      try {
        body = JSON.parse(text) as unknown;
        const errObj = errorRecord(body);
        if (errObj) {
          if (typeof errObj.error === 'string' && errObj.error.trim()) message = errObj.error.trim();
          if (typeof errObj.message === 'string' && errObj.message.trim()) {
            message = errObj.message.trim();
          }
          if (typeof errObj.code === 'string' && errObj.code.trim()) {
            code = errObj.code.trim();
          }
          if (typeof errObj.type === 'string' && errObj.type.trim()) {
            type = errObj.type.trim();
          }
        }
      } catch {
        body = text;
        message = text.slice(0, 300);
      }
    }
  } catch {
    // Ignore body read error
  }

  return new WiresealError({
    message,
    status: response.status,
    ...(code ? { code } : {}),
    ...(type ? { type } : {}),
    retryAfterSeconds,
    meta,
    body,
  });
}

async function readPendingJob(
  response: Response,
  meta: WiresealResponseMeta,
): Promise<WiresealPendingJob> {
  const text = (await response.text()).trim();
  let data: Record<string, unknown> = { status: 'pending' };
  if (text) {
    try {
      const body: unknown = JSON.parse(text);
      if (body && typeof body === 'object' && !Array.isArray(body)) {
        data = body as Record<string, unknown>;
      }
    } catch {
      // A provider can acknowledge a job with plain text and polling headers alone.
      data.text = text;
    }
  }
  const bodyId = data['nvcf-reqid'];
  return {
    status: 202,
    data,
    meta,
    job: {
      requestId:
        response.headers.get('nvcf-reqid') ??
        (typeof bodyId === 'string' ? bodyId : meta.upstreamRequestId),
      location: response.headers.get('location'),
      retryAfter: response.headers.get('retry-after'),
    },
  };
}

function stripSdkOnlyKeys<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (
      key === 'modifiers' ||
      key === 'sessionId' ||
      key === 'headers' ||
      key === 'signal' ||
      key === 'provider' ||
      key === 'anthropicVersion'
    ) {
      continue;
    }
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

function toBlobPartBytes(input: Uint8Array | ArrayBuffer): Uint8Array<ArrayBuffer> {
  const source = input instanceof Uint8Array ? input : new Uint8Array(input);
  const copy = new Uint8Array(new ArrayBuffer(source.byteLength));
  copy.set(source);
  return copy;
}

function resolveOriginFromBaseUrl(baseUrl: string): string | null {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return null;
  }
}

export class Wireseal {
  readonly baseUrl: string;
  readonly sessionId: string | undefined;
  readonly defaultModifiers: WiresealModelModifiers | undefined;
  readonly defaultProviderRouting: ProviderRoutingOptions | undefined;

  private readonly apiKey: string | undefined;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly defaultHeaders: Record<string, string> | undefined;
  private readonly timeoutMs: number | undefined;

  readonly chat: {
    readonly completions: {
      create(params: ChatCompletionCreateParamsStreaming): Promise<WiresealStream<ChatCompletionChunk>>;
      create(params: ChatCompletionCreateParamsNonStreaming): Promise<WiresealResult<ChatCompletion>>;
      create(
        params: ChatCompletionCreateParams,
      ): Promise<WiresealResult<ChatCompletion> | WiresealStream<ChatCompletionChunk>>;
    };
  };

  readonly responses: {
    create(params: ResponseCreateParamsStreaming): Promise<WiresealStream<ResponsesStreamEvent>>;
    create(params: ResponseCreateParamsNonStreaming): Promise<WiresealResult<ResponsesApiResponse>>;
    create(
      params: ResponseCreateParams,
    ): Promise<WiresealResult<ResponsesApiResponse> | WiresealStream<ResponsesStreamEvent>>;
  };

  readonly messages: {
    create(
      params: AnthropicMessageCreateParamsStreaming,
    ): Promise<WiresealStream<AnthropicStreamEvent>>;
    create(
      params: AnthropicMessageCreateParamsNonStreaming,
    ): Promise<WiresealResult<AnthropicMessageResponse>>;
    create(
      params: AnthropicMessageCreateParams,
    ): Promise<WiresealResult<AnthropicMessageResponse> | WiresealStream<AnthropicStreamEvent>>;
  };

  readonly decisions: {
    create(params: DecisionCreateParams): Promise<WiresealResult<DecisionResponse>>;
  };

  readonly embeddings: {
    create(params: EmbeddingCreateParams): Promise<WiresealResult<EmbeddingResponse>>;
  };

  readonly images: {
    generate(
      params: ImageGenerateParams,
    ): Promise<WiresealResult<ImageGenerationResponse> | WiresealPendingJob>;
  };

  readonly audio: {
    speech(params: AudioSpeechParams): Promise<WiresealBinaryResult>;
    transcriptions(
      params: AudioTranscriptionParams,
    ): Promise<WiresealResult<AudioTranscriptionResponse>>;
  };

  readonly rerank: {
    create(params: RerankCreateParams): Promise<WiresealResult<RerankResponse>>;
  };

  readonly ocr: {
    create(params: OcrCreateParams): Promise<WiresealResult<OcrResponse>>;
  };

  readonly threeD: {
    generate(params: ThreeDGenerateParams): Promise<ThreeDGenerateResult>;
  };

  readonly videos: {
    generate(
      params: VideoGenerateParams,
    ): Promise<WiresealResult<VideoGenerateResponse> | WiresealPendingJob>;
  };

  readonly models: {
    list(params?: ModelsListParams): Promise<WiresealResult<ModelsListResponse>>;
  };

  readonly receipts: {
    get(
      receiptId: string,
      options?: SimpleGetOptions,
    ): Promise<WiresealResult<WiresealReceipt>>;
    verify(
      receiptOrId: string | VerifiableReceipt,
      options?: ReceiptVerifyOptions,
    ): Promise<ReceiptVerificationResult>;
  };

  readonly status: {
    get(options?: SimpleGetOptions): Promise<WiresealResult<StatusResponse>>;
  };

  readonly observatory: {
    get(options?: SimpleGetOptions): Promise<WiresealResult<ObservatoryResponse>>;
  };

  readonly incidents: {
    list(params?: IncidentsListParams): Promise<WiresealResult<IncidentsListResponse>>;
  };

  readonly account: {
    telemetry(params?: AccountTelemetryParams): Promise<WiresealResult<AccountTelemetryResponse>>;
    clearCooldowns(params: ClearCooldownsParams): Promise<WiresealResult<ClearCooldownsResponse>>;
  };

  constructor(options: WiresealClientOptions = {}) {
    this.apiKey = options.apiKey?.trim() || undefined;
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.defaultModifiers = options.defaultModifiers;
    this.defaultProviderRouting = options.defaultProviderRouting;
    this.sessionId = options.sessionId?.trim() || undefined;
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.defaultHeaders = options.defaultHeaders;
    this.timeoutMs = options.timeoutMs;

    this.chat = {
      completions: {
        create: ((params: ChatCompletionCreateParams) =>
          this.createChatCompletion(params)) as Wireseal['chat']['completions']['create'],
      },
    };

    this.responses = {
      create: ((params: ResponseCreateParams) =>
        this.createResponse(params)) as Wireseal['responses']['create'],
    };

    this.messages = {
      create: ((params: AnthropicMessageCreateParams) =>
        this.createMessage(params)) as Wireseal['messages']['create'],
    };

    this.decisions = {
      create: (params: DecisionCreateParams) => this.createDecision(params),
    };

    this.embeddings = {
      create: (params: EmbeddingCreateParams) => this.createEmbedding(params),
    };

    this.images = {
      generate: (params: ImageGenerateParams) => this.generateImage(params),
    };

    this.audio = {
      speech: (params: AudioSpeechParams) => this.createAudioSpeech(params),
      transcriptions: (params: AudioTranscriptionParams) => this.createAudioTranscription(params),
    };

    this.rerank = {
      create: (params: RerankCreateParams) => this.createRerank(params),
    };

    this.ocr = {
      create: (params: OcrCreateParams) => this.createOcr(params),
    };

    this.threeD = {
      generate: (params: ThreeDGenerateParams) => this.generateThreeD(params),
    };

    this.videos = {
      generate: (params: VideoGenerateParams) => this.generateVideo(params),
    };

    this.models = {
      list: (params?: ModelsListParams) => this.listModels(params),
    };

    this.receipts = {
      get: (receiptId, opts) => this.getReceipt(receiptId, opts),
      verify: (receiptOrId, opts) => this.verifyReceipt(receiptOrId, opts),
    };

    this.status = {
      get: (opts?: SimpleGetOptions) => this.getStatus(opts),
    };

    this.observatory = {
      get: (opts?: SimpleGetOptions) => this.getObservatory(opts),
    };

    this.incidents = {
      list: (params?: IncidentsListParams) => this.listIncidents(params),
    };

    this.account = {
      telemetry: (params?: AccountTelemetryParams) => this.getAccountTelemetry(params),
      clearCooldowns: (params: ClearCooldownsParams) => this.clearAccountCooldowns(params),
    };
  }

  private async requestRaw(options: {
    readonly method: 'GET' | 'POST';
    readonly path: string;
    readonly absoluteUrl?: string;
    readonly body?: Record<string, unknown>;
    readonly formData?: FormData;
    readonly modifiers?: WiresealModelModifiers;
    readonly providerRouting?: ProviderRoutingOptions;
    readonly sessionId?: string;
    readonly headers?: Record<string, string>;
    readonly signal?: AbortSignal;
    readonly acceptSse?: boolean;
    readonly accept?: string;
  }): Promise<{
    readonly response: Response;
    readonly meta: WiresealResponseMeta;
    readonly clearTimeout: () => void;
    readonly signal: AbortSignal | undefined;
  }> {
    const mergedHeaders = buildWiresealRequestHeaders({
      modifiers: options.modifiers,
      providerRouting: options.providerRouting,
      sessionId: options.sessionId ?? this.sessionId,
      extraHeaders: {
        ...this.defaultHeaders,
        ...options.headers,
      },
    });

    const headers = new Headers();
    if (this.apiKey) {
      headers.set('Authorization', `Bearer ${this.apiKey}`);
    }
    if (options.body !== undefined) {
      headers.set('Content-Type', 'application/json');
    }
    headers.set(
      'Accept',
      options.accept ?? (options.acceptSse ? 'text/event-stream' : 'application/json'),
    );

    for (const [k, v] of Object.entries(mergedHeaders)) {
      headers.set(k, v);
    }

    let timeoutController: AbortController | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let onExternalAbort: (() => void) | undefined;
    let signal = options.signal;

    const clearDeadline = () => {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }
    };
    const cleanupTimeout = () => {
      clearDeadline();
      if (options.signal && onExternalAbort) {
        options.signal.removeEventListener('abort', onExternalAbort);
        onExternalAbort = undefined;
      }
    };

    if (typeof this.timeoutMs === 'number' && this.timeoutMs > 0) {
      timeoutController = new AbortController();
      onExternalAbort = () => timeoutController?.abort(options.signal?.reason);
      if (options.signal) {
        if (options.signal.aborted) {
          timeoutController.abort(options.signal.reason);
        } else {
          options.signal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }
      timeoutId = setTimeout(() => {
        timeoutController?.abort(new Error(`Wireseal request timed out after ${this.timeoutMs}ms`));
      }, this.timeoutMs);
      signal = timeoutController.signal;
    }

    const url = options.absoluteUrl ?? `${this.baseUrl}${options.path}`;
    try {
      const requestBody = options.formData ?? JSON.stringify(options.body);
      const response = await this.fetchImpl(url, {
        method: options.method,
        headers,
        ...(requestBody !== undefined ? { body: requestBody } : {}),
        ...(signal ? { signal } : {}),
      });
      const meta = parseWiresealHeaders(response.headers);
      if (!response.ok) {
        try {
          throw await parseErrorResponse(response, meta);
        } finally {
          cleanupTimeout();
        }
      }
      if (options.acceptSse) {
        // Streaming responses switch to per-chunk idle timeout inside WiresealStream
        clearDeadline();
      }
      return { response, meta, clearTimeout: cleanupTimeout, signal };
    } catch (err) {
      cleanupTimeout();
      throw err;
    }
  }

  private prepareModelAndRouting(
    model: string,
    opts: WiresealRequestOptions,
  ): {
    readonly effectiveModel: string;
    readonly effectiveModifiers: WiresealModelModifiers | undefined;
    readonly effectiveProvider: ProviderRoutingOptions | undefined;
  } {
    const effectiveModifiers = mergeWiresealModifiers(this.defaultModifiers, opts.modifiers);
    const effectiveProvider = mergeProviderRouting(this.defaultProviderRouting, opts.provider);
    const effectiveModel = buildWiresealModelId(model, effectiveModifiers);
    return { effectiveModel, effectiveModifiers, effectiveProvider };
  }

  private async createChatCompletion(
    params: ChatCompletionCreateParams,
  ): Promise<WiresealResult<ChatCompletion> | WiresealStream<ChatCompletionChunk>> {
    const { effectiveModel, effectiveModifiers, effectiveProvider } = this.prepareModelAndRouting(
      params.model,
      params,
    );
    const body = stripSdkOnlyKeys(params);
    body.model = effectiveModel;
    if (effectiveProvider) {
      body.provider = effectiveProvider;
    }

    const isStream = params.stream === true;
    const { response, meta, signal, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'POST',
      path: '/chat/completions',
      body,
      modifiers: effectiveModifiers,
      providerRouting: effectiveProvider,
      sessionId: params.sessionId,
      headers: params.headers,
      signal: params.signal,
      acceptSse: isStream,
    });

    if (isStream) {
      return new WiresealStream<ChatCompletionChunk>(response, meta, this.timeoutMs, doneTimeout, signal);
    }

    try {
      const data = await readInferenceJson<ChatCompletion>(response, meta);
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async createResponse(
    params: ResponseCreateParams,
  ): Promise<WiresealResult<ResponsesApiResponse> | WiresealStream<ResponsesStreamEvent>> {
    const { effectiveModel, effectiveModifiers, effectiveProvider } = this.prepareModelAndRouting(
      params.model,
      params,
    );
    const body = stripSdkOnlyKeys(params);
    body.model = effectiveModel;
    if (effectiveProvider) {
      body.provider = effectiveProvider;
    }

    const isStream = params.stream === true;
    const { response, meta, signal, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'POST',
      path: '/responses',
      body,
      modifiers: effectiveModifiers,
      providerRouting: effectiveProvider,
      sessionId: params.sessionId,
      headers: params.headers,
      signal: params.signal,
      acceptSse: isStream,
    });

    if (isStream) {
      return new WiresealStream<ResponsesStreamEvent>(response, meta, this.timeoutMs, doneTimeout, signal);
    }

    try {
      const data = await readInferenceJson<ResponsesApiResponse>(response, meta);
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async createDecision(
    params: DecisionCreateParams,
  ): Promise<WiresealResult<DecisionResponse>> {
    const { effectiveModel, effectiveModifiers, effectiveProvider } = this.prepareModelAndRouting(
      params.model ?? 'wireseal/decision',
      params,
    );
    const body = stripSdkOnlyKeys(params);
    body.model = effectiveModel;
    if (effectiveProvider) {
      body.provider = effectiveProvider;
    }

    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'POST',
      path: '/decisions',
      body,
      modifiers: effectiveModifiers,
      providerRouting: effectiveProvider,
      sessionId: params.sessionId,
      headers: params.headers,
      signal: params.signal,
    });

    try {
      const data = await readInferenceJson<DecisionResponse>(response, meta);
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async createEmbedding(
    params: EmbeddingCreateParams,
  ): Promise<WiresealResult<EmbeddingResponse>> {
    const { effectiveModel, effectiveModifiers, effectiveProvider } = this.prepareModelAndRouting(
      params.model ?? 'wireseal/embed',
      params,
    );
    const body = stripSdkOnlyKeys(params);
    body.model = effectiveModel;
    if (effectiveProvider) {
      body.provider = effectiveProvider;
    }

    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'POST',
      path: '/embeddings',
      body,
      modifiers: effectiveModifiers,
      providerRouting: effectiveProvider,
      sessionId: params.sessionId,
      headers: params.headers,
      signal: params.signal,
    });

    try {
      const data = await readInferenceJson<EmbeddingResponse>(response, meta);
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async listModels(
    params?: ModelsListParams,
  ): Promise<WiresealResult<ModelsListResponse>> {
    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'GET',
      path: modelsPath(params),
      headers: params?.headers,
      signal: params?.signal,
    });

    try {
      const data = (await response.json()) as ModelsListResponse;
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async getReceipt(
    receiptId: string,
    options?: SimpleGetOptions,
  ): Promise<WiresealResult<WiresealReceipt>> {
    const trimmed = receiptId.trim();
    if (!trimmed) {
      throw new Error('receiptId must be a non-empty string.');
    }

    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'GET',
      path: `/receipts/${encodeURIComponent(trimmed)}`,
      headers: options?.headers,
      signal: options?.signal,
    });

    try {
      const data = (await response.json()) as WiresealReceipt;
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async fetchJwks(options?: SimpleGetOptions): Promise<WiresealJwks> {
    try {
      const { response, clearTimeout: doneTimeout } = await this.requestRaw({
        method: 'GET',
        path: '/jwks',
        headers: options?.headers,
        signal: options?.signal,
      });
      try {
        return (await response.json()) as WiresealJwks;
      } finally {
        doneTimeout();
      }
    } catch (err) {
      if (err instanceof WiresealError && err.status === 404) {
        const origin = resolveOriginFromBaseUrl(this.baseUrl);
        if (origin) {
          const { response, clearTimeout: doneTimeout } = await this.requestRaw({
            method: 'GET',
            path: '/.well-known/wireseal-jwks.json',
            absoluteUrl: `${origin}/.well-known/wireseal-jwks.json`,
            headers: options?.headers,
            signal: options?.signal,
          });
          try {
            return (await response.json()) as WiresealJwks;
          } finally {
            doneTimeout();
          }
        }
      }
      throw err;
    }
  }

  private async verifyReceipt(
    receiptOrId: string | VerifiableReceipt,
    options?: ReceiptVerifyOptions,
  ): Promise<ReceiptVerificationResult> {
    const receipt: VerifiableReceipt =
      typeof receiptOrId === 'string'
        ? (await this.getReceipt(receiptOrId, options)).data
        : receiptOrId;

    if (typeof receiptOrId === 'string') {
      const receiptId = typeof receipt?.receiptId === 'string' ? receipt.receiptId.trim() : null;
      if (receiptId !== receiptOrId.trim()) {
        return {
          valid: false,
          receiptId: receiptId || null,
          keyId: typeof receipt?.keyId === 'string' ? receipt.keyId.trim() || null : null,
          matchedKid: null,
          receipt,
          reason: 'Receipt ID mismatch. The returned receipt does not match the requested ID.',
        };
      }
    }

    const jwks = options?.jwks ?? (await this.fetchJwks(options));
    return verifyReceiptSignature(receipt, jwks);
  }

  private async createMessage(
    params: AnthropicMessageCreateParams,
  ): Promise<WiresealResult<AnthropicMessageResponse> | WiresealStream<AnthropicStreamEvent>> {
    const { effectiveModel, effectiveModifiers, effectiveProvider } = this.prepareModelAndRouting(
      params.model,
      params,
    );
    const body = stripSdkOnlyKeys(params);
    body.model = effectiveModel;
    if (effectiveProvider) {
      body.provider = effectiveProvider;
    }

    const extraHeaders: Record<string, string> = {
      'anthropic-version': params.anthropicVersion ?? '2023-06-01',
      ...params.headers,
    };

    const isStream = params.stream === true;
    const { response, meta, signal, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'POST',
      path: '/messages',
      body,
      modifiers: effectiveModifiers,
      providerRouting: effectiveProvider,
      sessionId: params.sessionId,
      headers: extraHeaders,
      signal: params.signal,
      acceptSse: isStream,
    });

    if (isStream) {
      return new WiresealStream<AnthropicStreamEvent>(response, meta, this.timeoutMs, doneTimeout, signal);
    }

    try {
      const data = await readInferenceJson<AnthropicMessageResponse>(response, meta);
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async generateImage(
    params: ImageGenerateParams,
  ): Promise<WiresealResult<ImageGenerationResponse> | WiresealPendingJob> {
    const { effectiveModel, effectiveModifiers, effectiveProvider } = this.prepareModelAndRouting(
      params.model ?? 'wireseal/image',
      params,
    );
    const body = stripSdkOnlyKeys(params);
    body.model = effectiveModel;
    if (effectiveProvider) {
      body.provider = effectiveProvider;
    }

    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'POST',
      path: '/images/generations',
      body,
      modifiers: effectiveModifiers,
      providerRouting: effectiveProvider,
      sessionId: params.sessionId,
      headers: params.headers,
      signal: params.signal,
    });

    try {
      if (response.status === 202) return await readPendingJob(response, meta);
      const data = (await response.json()) as ImageGenerationResponse;
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async createAudioSpeech(params: AudioSpeechParams): Promise<WiresealBinaryResult> {
    const { effectiveModel, effectiveModifiers, effectiveProvider } = this.prepareModelAndRouting(
      params.model ?? 'wireseal/tts',
      params,
    );
    const body = stripSdkOnlyKeys(params);
    body.model = effectiveModel;
    if (effectiveProvider) {
      body.provider = effectiveProvider;
    }

    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'POST',
      path: '/audio/speech',
      body,
      modifiers: effectiveModifiers,
      providerRouting: effectiveProvider,
      sessionId: params.sessionId,
      headers: params.headers,
      signal: params.signal,
      accept: 'audio/*, application/octet-stream, */*',
    });

    try {
      const arrayBuffer = await response.arrayBuffer();
      const data = new Uint8Array(arrayBuffer);
      const contentType = response.headers.get('content-type') ?? 'audio/mpeg';
      return {
        data,
        arrayBuffer,
        contentType,
        meta,
        status: response.status,
      };
    } finally {
      doneTimeout();
    }
  }

  private async createAudioTranscription(
    params: AudioTranscriptionParams,
  ): Promise<WiresealResult<AudioTranscriptionResponse>> {
    const { effectiveModel, effectiveModifiers, effectiveProvider } = this.prepareModelAndRouting(
      params.model ?? 'wireseal/stt',
      params,
    );

    const formData = new FormData();
    const filename =
      params.filename ??
      (typeof File !== 'undefined' && params.file instanceof File && params.file.name
        ? params.file.name
        : 'audio.mp3');
    const blob =
      params.file instanceof Blob
        ? params.file
        : new Blob([toBlobPartBytes(params.file)], {
            type: params.contentType ?? 'audio/mpeg',
          });
    formData.append('file', blob, filename);
    formData.append('model', effectiveModel);
    if (params.language !== undefined) formData.append('language', params.language);
    if (params.prompt !== undefined) formData.append('prompt', params.prompt);
    if (params.response_format !== undefined) {
      formData.append('response_format', params.response_format);
    }
    if (params.temperature !== undefined) {
      formData.append('temperature', String(params.temperature));
    }

    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'POST',
      path: '/audio/transcriptions',
      formData,
      modifiers: effectiveModifiers,
      providerRouting: effectiveProvider,
      sessionId: params.sessionId,
      headers: params.headers,
      signal: params.signal,
    });

    try {
      const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
      if (contentType === 'application/json' || contentType.endsWith('+json')) {
        const data = (await response.json()) as AudioTranscriptionResponse;
        return { data, meta, status: response.status };
      }
      const text = await response.text();
      if ((!contentType || contentType === 'application/octet-stream') &&
          !['text', 'srt', 'vtt'].includes(params.response_format ?? '') && text.trimStart().startsWith('{')) {
        try {
          return { data: JSON.parse(text) as AudioTranscriptionResponse, meta, status: response.status };
        } catch {
          // An untyped transcript may start with a literal brace.
        }
      }
      return { data: { text }, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async createRerank(
    params: RerankCreateParams,
  ): Promise<WiresealResult<RerankResponse>> {
    const { effectiveModel, effectiveModifiers, effectiveProvider } = this.prepareModelAndRouting(
      params.model ?? 'wireseal/rerank',
      params,
    );
    const body = stripSdkOnlyKeys(params);
    body.model = effectiveModel;
    if (effectiveProvider) {
      body.provider = effectiveProvider;
    }

    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'POST',
      path: '/rerank',
      body,
      modifiers: effectiveModifiers,
      providerRouting: effectiveProvider,
      sessionId: params.sessionId,
      headers: params.headers,
      signal: params.signal,
    });

    try {
      const data = (await response.json()) as RerankResponse;
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async createOcr(params: OcrCreateParams): Promise<WiresealResult<OcrResponse>> {
    const { effectiveModel, effectiveModifiers, effectiveProvider } = this.prepareModelAndRouting(
      params.model ?? 'wireseal/ocr',
      params,
    );
    const body = stripSdkOnlyKeys(params);
    body.model = effectiveModel;
    if (effectiveProvider) {
      body.provider = effectiveProvider;
    }

    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'POST',
      path: '/ocr',
      body,
      modifiers: effectiveModifiers,
      providerRouting: effectiveProvider,
      sessionId: params.sessionId,
      headers: params.headers,
      signal: params.signal,
    });

    try {
      const data = (await response.json()) as OcrResponse;
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async generateThreeD(params: ThreeDGenerateParams): Promise<ThreeDGenerateResult> {
    const { effectiveModel, effectiveModifiers, effectiveProvider } = this.prepareModelAndRouting(
      params.model ?? 'wireseal/3d',
      params,
    );
    const body = stripSdkOnlyKeys(params);
    body.model = effectiveModel;
    if (effectiveProvider) {
      body.provider = effectiveProvider;
    }

    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'POST',
      path: '/3d/generations',
      accept: 'application/json, model/gltf-binary, application/octet-stream',
      body,
      modifiers: effectiveModifiers,
      providerRouting: effectiveProvider,
      sessionId: params.sessionId,
      headers: params.headers,
      signal: params.signal,
    });

    try {
      if (response.status === 202) return await readPendingJob(response, meta);
      const contentType = response.headers.get('content-type') ?? '';
      const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase();
      if (mediaType === 'model/gltf-binary' || mediaType === 'application/octet-stream') {
        const arrayBuffer = await response.arrayBuffer();
        return {
          data: new Uint8Array(arrayBuffer),
          arrayBuffer,
          contentType,
          meta,
          status: response.status,
        };
      }
      const data = (await response.json()) as ThreeDGenerateResponse;
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async generateVideo(
    params: VideoGenerateParams,
  ): Promise<WiresealResult<VideoGenerateResponse> | WiresealPendingJob> {
    const { effectiveModel, effectiveModifiers, effectiveProvider } = this.prepareModelAndRouting(
      params.model ?? 'nvidia/cosmos-3',
      params,
    );
    const body = stripSdkOnlyKeys(params);
    body.model = effectiveModel;
    if (effectiveProvider) {
      body.provider = effectiveProvider;
    }

    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'POST',
      path: '/videos/generations',
      body,
      modifiers: effectiveModifiers,
      providerRouting: effectiveProvider,
      sessionId: params.sessionId,
      headers: params.headers,
      signal: params.signal,
    });

    try {
      if (response.status === 202) return await readPendingJob(response, meta);
      const data = (await response.json()) as VideoGenerateResponse;
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async getStatus(options?: SimpleGetOptions): Promise<WiresealResult<StatusResponse>> {
    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'GET',
      path: '/status',
      headers: options?.headers,
      signal: options?.signal,
    });

    try {
      const data = (await response.json()) as StatusResponse;
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async getObservatory(
    options?: SimpleGetOptions,
  ): Promise<WiresealResult<ObservatoryResponse>> {
    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'GET',
      path: '/observatory',
      headers: options?.headers,
      signal: options?.signal,
    });

    try {
      const data = (await response.json()) as ObservatoryResponse;
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async listIncidents(
    params?: IncidentsListParams,
  ): Promise<WiresealResult<IncidentsListResponse>> {
    const search = new URLSearchParams();
    if (params?.limit !== undefined) search.set('limit', String(params.limit));
    if (params?.include_retired !== undefined) {
      search.set('include_retired', String(params.include_retired));
    }
    const qs = search.toString();
    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'GET',
      path: qs ? `/incidents?${qs}` : '/incidents',
      headers: params?.headers,
      signal: params?.signal,
    });

    try {
      const data = (await response.json()) as IncidentsListResponse;
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async getAccountTelemetry(
    params?: AccountTelemetryParams,
  ): Promise<WiresealResult<AccountTelemetryResponse>> {
    const search = new URLSearchParams();
    if (params?.window) search.set('window', params.window);
    if (params?.days !== undefined) search.set('days', String(params.days));
    if (params?.day) search.set('day', params.day);
    const qs = search.toString();
    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'GET',
      path: qs ? `/account/telemetry?${qs}` : '/account/telemetry',
      headers: params?.headers,
      signal: params?.signal,
    });

    try {
      const data = (await response.json()) as AccountTelemetryResponse;
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async clearAccountCooldowns(
    params: ClearCooldownsParams,
  ): Promise<WiresealResult<ClearCooldownsResponse>> {
    const provider = params.provider.trim();
    if (!provider) {
      throw new Error('provider must be a non-empty string.');
    }
    const body: Record<string, unknown> = { provider };
    if (params.keyLabel?.trim()) {
      body.keyLabel = params.keyLabel.trim();
    }
    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'POST',
      path: '/account/cooldowns/clear',
      body,
      headers: params.headers,
      signal: params.signal,
    });

    try {
      const data = (await response.json()) as ClearCooldownsResponse;
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }
}

/**
 * Factory helper returning a configured `Wireseal` SDK client.
 */
export function createWiresealClient(options: WiresealClientOptions = {}): Wireseal {
  return new Wireseal(options);
}
