// SPDX-License-Identifier: Apache-2.0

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
  STRUCTURED_OUTPUT: 'X-Wireseal-Structured-Output',
  RECEIPT_PERSISTED: 'X-Wireseal-Receipt-Persisted',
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
  readonly structuredOutput: string | null;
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

export interface ModelsListParams {
  readonly modality?: string;
  readonly tab?: string;
  readonly include_media?: boolean;
  readonly headers?: Record<string, string>;
  readonly signal?: AbortSignal;
}

export interface WiresealModelEntry {
  readonly id: string;
  readonly object: 'model' | string;
  readonly created?: number;
  readonly owned_by?: string;
  readonly name?: string;
  readonly [key: string]: unknown;
}

export interface ModelsListResponse {
  readonly object: 'list' | string;
  readonly data: readonly WiresealModelEntry[];
  readonly authenticated_user?: string;
  readonly connected_providers?: readonly string[];
  readonly providers?: Record<string, unknown>;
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

  constructor(options: {
    readonly message: string;
    readonly status: number;
    readonly code?: string;
    readonly type?: string;
    readonly retryAfterSeconds?: number | null;
    readonly meta: WiresealResponseMeta;
    readonly body?: unknown;
  }) {
    super(options.message);
    this.name = 'WiresealError';
    this.status = options.status;
    this.code = options.code;
    this.type = options.type;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
    this.meta = options.meta;
    this.body = options.body;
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
 * - Always preserves upstream `:free` suffixes (e.g. `z-ai/glm-5.3:free:zdr:cache`).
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
  const only = cleanStringList(overrides?.only ?? defaults?.only);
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
  const only = cleanStringList(providerRouting?.only);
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
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    headers.forEach((value, key) => {
      map.set(key.toLowerCase(), value);
    });
    return map;
  }
  if (Symbol.iterator in headers) {
    for (const entry of headers as Iterable<readonly [string, string]>) {
      if (Array.isArray(entry) && entry.length >= 2) {
        map.set(String(entry[0]).toLowerCase(), String(entry[1]));
      }
    }
    return map;
  }
  for (const [key, rawVal] of Object.entries(headers)) {
    if (rawVal === undefined || rawVal === null) continue;
    const value = Array.isArray(rawVal) ? rawVal.join(', ') : String(rawVal);
    map.set(key.toLowerCase(), value);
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
  if (!/^-?\d+$/.test(val)) return null;
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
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
          if (typeof item === 'string' && item.trim()) {
            out.push(item.trim());
          } else if (
            item &&
            typeof item === 'object' &&
            'url' in item &&
            typeof (item as { url?: unknown }).url === 'string'
          ) {
            const url = (item as { url: string }).url.trim();
            if (url) out.push(url);
          }
        }
        return { count: out.length, urls: out };
      }
    } catch {
      // Fall through to CSV parsing
    }
  }
  const urls = parseCsvHeader(val);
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
    webSources: parsedWebSources.count,
    webSourceUrls: parsedWebSources.urls,
    structuredOutput: getHeader(map, WIRESEAL_SDK_HEADERS.STRUCTURED_OUTPUT),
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
    mappedFrom: getHeader(map, WIRESEAL_SDK_HEADERS.MAPPED_FROM),
    redactMode: getHeader(map, WIRESEAL_SDK_HEADERS.REDACT_MODE),
  };
}

/**
 * Edge-compatible SHA-256 hex digest using standard WebCrypto (`crypto.subtle`).
 */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// ---------------------------------------------------------------------------
// SSE AsyncIterable stream with final receipt trailer metadata
// ---------------------------------------------------------------------------

const RECEIPT_TRAILER_PREFIX = ': wireseal-receipt ';

/**
 * AsyncIterable SSE stream returned when `stream: true`.
 *
 * Exposes `meta` (initially populated from HTTP response headers and enriched with
 * the Ed25519 signature when the gateway emits `: wireseal-receipt {...}` before `[DONE]`)
 * and `finalMeta` (Promise resolving to the final metadata when streaming completes).
 */
export class WiresealStream<TChunk = ChatCompletionChunk> implements AsyncIterable<TChunk> {
  private _meta: WiresealResponseMeta;
  private _receiptTrailer: WiresealStreamReceiptTrailer | null = null;
  private _consumed = false;
  private _resolveFinalMeta!: (meta: WiresealResponseMeta) => void;
  private readonly _idleTimeoutMs: number | undefined;
  readonly finalMeta: Promise<WiresealResponseMeta>;
  readonly response: Response;

  constructor(response: Response, initialMeta: WiresealResponseMeta, idleTimeoutMs?: number) {
    this.response = response;
    this._meta = initialMeta;
    this._idleTimeoutMs =
      typeof idleTimeoutMs === 'number' && idleTimeoutMs > 0 ? idleTimeoutMs : undefined;
    this.finalMeta = new Promise<WiresealResponseMeta>((resolve) => {
      this._resolveFinalMeta = resolve;
    });
  }

  get meta(): WiresealResponseMeta {
    return this._meta;
  }

  get receiptTrailer(): WiresealStreamReceiptTrailer | null {
    return this._receiptTrailer;
  }

  private applyTrailer(rawJson: string): void {
    try {
      const parsed: unknown = JSON.parse(rawJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      const trailer = parsed as WiresealStreamReceiptTrailer;
      this._receiptTrailer = trailer;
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
      };
    } catch {
      // Ignore malformed trailer comment
    }
  }

  async *[Symbol.asyncIterator](): AsyncIterator<TChunk> {
    if (this._consumed) {
      throw new Error('WiresealStream has already been consumed.');
    }
    this._consumed = true;

    const body = this.response.body;
    if (!body) {
      this._resolveFinalMeta(this._meta);
      return;
    }

    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let dataLines: string[] = [];

    const flushEvent = (): { done: boolean; chunk?: TChunk } => {
      if (dataLines.length === 0) return { done: false };
      const payload = dataLines.join('\n').trim();
      dataLines = [];
      if (!payload) return { done: false };
      if (payload === '[DONE]') return { done: true };
      try {
        return { done: false, chunk: JSON.parse(payload) as TChunk };
      } catch {
        return { done: false };
      }
    };

    const readNextChunk = async (): Promise<ReadableStreamReadResult<Uint8Array>> => {
      if (!this._idleTimeoutMs) {
        return reader.read();
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              reject(new Error(`Wireseal SSE stream idle timeout after ${this._idleTimeoutMs}ms`));
            }, this._idleTimeoutMs);
          }),
        ]);
      } finally {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
      }
    };

    try {
      for (;;) {
        const { value, done } = await readNextChunk();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIndex = buffer.indexOf('\n');
        while (newlineIndex !== -1) {
          let line = buffer.slice(0, newlineIndex);
          buffer = buffer.slice(newlineIndex + 1);
          if (line.endsWith('\r')) {
            line = line.slice(0, -1);
          }

          if (line === '') {
            const evt = flushEvent();
            if (evt.done) return;
            if (evt.chunk !== undefined) yield evt.chunk;
          } else if (line.startsWith(RECEIPT_TRAILER_PREFIX)) {
            this.applyTrailer(line.slice(RECEIPT_TRAILER_PREFIX.length).trim());
          } else if (line.startsWith(':')) {
            // Other SSE comment line — ignore
          } else if (line.startsWith('data:')) {
            const rawData = line.slice(5);
            dataLines.push(rawData.startsWith(' ') ? rawData.slice(1) : rawData);
          }

          newlineIndex = buffer.indexOf('\n');
        }
      }

      buffer += decoder.decode();
      if (buffer.length > 0) {
        const trailingLines = buffer.split(/\r?\n/);
        for (const line of trailingLines) {
          if (line === '') {
            const evt = flushEvent();
            if (evt.done) return;
            if (evt.chunk !== undefined) yield evt.chunk;
          } else if (line.startsWith(RECEIPT_TRAILER_PREFIX)) {
            this.applyTrailer(line.slice(RECEIPT_TRAILER_PREFIX.length).trim());
          } else if (line.startsWith('data:')) {
            const rawData = line.slice(5);
            dataLines.push(rawData.startsWith(' ') ? rawData.slice(1) : rawData);
          }
        }
      }

      const finalEvt = flushEvent();
      if (!finalEvt.done && finalEvt.chunk !== undefined) {
        yield finalEvt.chunk;
      }
    } finally {
      this._resolveFinalMeta(this._meta);
      try {
        await reader.cancel();
      } catch {
        // Reader may already be closed
      }
      reader.releaseLock();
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

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.ceil((dateMs - Date.now()) / 1000));
  }
  return null;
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
        if (body && typeof body === 'object' && !Array.isArray(body)) {
          const record = body as Record<string, unknown>;
          const errObj =
            record.error && typeof record.error === 'object' && !Array.isArray(record.error)
              ? (record.error as Record<string, unknown>)
              : record;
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

function stripSdkOnlyKeys<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (
      key === 'modifiers' ||
      key === 'sessionId' ||
      key === 'headers' ||
      key === 'signal' ||
      key === 'provider'
    ) {
      continue;
    }
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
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

  readonly decisions: {
    create(params: DecisionCreateParams): Promise<WiresealResult<DecisionResponse>>;
  };

  readonly embeddings: {
    create(params: EmbeddingCreateParams): Promise<WiresealResult<EmbeddingResponse>>;
  };

  readonly models: {
    list(params?: ModelsListParams): Promise<WiresealResult<ModelsListResponse>>;
  };

  readonly receipts: {
    get(
      receiptId: string,
      options?: { readonly headers?: Record<string, string>; readonly signal?: AbortSignal },
    ): Promise<WiresealResult<WiresealReceipt>>;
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

    this.decisions = {
      create: (params: DecisionCreateParams) => this.createDecision(params),
    };

    this.embeddings = {
      create: (params: EmbeddingCreateParams) => this.createEmbedding(params),
    };

    this.models = {
      list: (params?: ModelsListParams) => this.listModels(params),
    };

    this.receipts = {
      get: (receiptId, opts) => this.getReceipt(receiptId, opts),
    };
  }

  private async requestRaw(options: {
    readonly method: 'GET' | 'POST';
    readonly path: string;
    readonly body?: Record<string, unknown>;
    readonly modifiers?: WiresealModelModifiers;
    readonly providerRouting?: ProviderRoutingOptions;
    readonly sessionId?: string;
    readonly headers?: Record<string, string>;
    readonly signal?: AbortSignal;
    readonly acceptSse?: boolean;
  }): Promise<{
    readonly response: Response;
    readonly meta: WiresealResponseMeta;
    readonly clearTimeout: () => void;
  }> {
    const mergedHeaders = buildWiresealRequestHeaders({
      modifiers: options.modifiers,
      providerRouting: options.providerRouting,
      sessionId: options.sessionId ?? this.sessionId,
      extraHeaders: {
        ...(this.defaultHeaders ?? {}),
        ...(options.headers ?? {}),
      },
    });

    const headers = new Headers();
    if (this.apiKey) {
      headers.set('Authorization', `Bearer ${this.apiKey}`);
    }
    if (options.body !== undefined) {
      headers.set('Content-Type', 'application/json');
    }
    headers.set('Accept', options.acceptSse ? 'text/event-stream' : 'application/json');

    for (const [k, v] of Object.entries(mergedHeaders)) {
      headers.set(k, v);
    }

    let timeoutController: AbortController | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let onExternalAbort: (() => void) | undefined;
    let signal = options.signal;

    const cleanupTimeout = () => {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }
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

    const url = `${this.baseUrl}${options.path}`;
    try {
      const response = await this.fetchImpl(url, {
        method: options.method,
        headers,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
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
        cleanupTimeout();
      }
      return { response, meta, clearTimeout: cleanupTimeout };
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
    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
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
      return new WiresealStream<ChatCompletionChunk>(response, meta, this.timeoutMs);
    }

    try {
      const data = (await response.json()) as ChatCompletion;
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
    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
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
      return new WiresealStream<ResponsesStreamEvent>(response, meta, this.timeoutMs);
    }

    try {
      const data = (await response.json()) as ResponsesApiResponse;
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
      const data = (await response.json()) as DecisionResponse;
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
      const data = (await response.json()) as EmbeddingResponse;
      return { data, meta, status: response.status };
    } finally {
      doneTimeout();
    }
  }

  private async listModels(
    params?: ModelsListParams,
  ): Promise<WiresealResult<ModelsListResponse>> {
    const search = new URLSearchParams();
    if (params?.modality) search.set('modality', params.modality);
    if (params?.tab) search.set('tab_group', params.tab);
    if (params?.include_media !== undefined) {
      search.set('include_media', String(params.include_media));
    }
    const qs = search.toString();
    const { response, meta, clearTimeout: doneTimeout } = await this.requestRaw({
      method: 'GET',
      path: qs ? `/models?${qs}` : '/models',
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
    options?: { readonly headers?: Record<string, string>; readonly signal?: AbortSignal },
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
}

/**
 * Factory helper returning a configured `Wireseal` SDK client.
 */
export function createWiresealClient(options: WiresealClientOptions = {}): Wireseal {
  return new Wireseal(options);
}
