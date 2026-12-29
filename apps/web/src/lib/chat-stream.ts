// SPDX-License-Identifier: AGPL-3.0-only
import {
  WIRESEAL_HEADERS,
  type WiresealErrorContext,
} from '@wireseal/shared/header-constants';
import type { ChatTurnReceiptMeta, WebCitation } from './chat-db';
import { parseWiresealErrorContext } from './chat-records';

export type { WiresealErrorContext };

export const HEADER_WIRESEAL_WEB_CITATIONS = 'X-Wireseal-Web-Citations';
export const HEADER_WIRESEAL_COMPAT_FALLBACK = 'X-Wireseal-Compat-Fallback';
export const CHAT_STREAM_INTERRUPTED = 'Connection interrupted.';

export const CHAT_CONTEXT_LIMIT = 20;

export interface ChatModifierFlags {
  readonly neverStop: boolean;
  readonly zdr: boolean;
  readonly redact: boolean;
  readonly compact?: boolean;
  readonly online: boolean;
  readonly cache: boolean;
}

export const DEFAULT_CHAT_MODIFIERS: ChatModifierFlags = {
  neverStop: false,
  zdr: false,
  redact: false,
  compact: false,
  online: false,
  cache: false,
};

/**
 * Returns `true` when `modelId` is a built-in Wireseal virtual auto-router
 * (`wireseal/never-stop`, `wireseal/auto-code`, `wireseal/reasoning`, `wireseal/vision`, etc.),
 * excluding user-defined `wireseal/combo/*` presets.
 */
export function isVirtualRouterModel(modelId: string): boolean {
  const base = modelId.trim().split(':')[0]?.trim() ?? '';
  return base.startsWith('wireseal/') && !base.startsWith('wireseal/combo/');
}

/**
 * Builds the effective `model` slug sent by `/chat`:
 * - Virtual routers (`wireseal/never-stop`, `wireseal/auto-code`, `wireseal/reasoning`, `wireseal/vision`)
 *   never get redundant `:never-stop` appended.
 * - Concrete models with `modifiers.neverStop === false` never get `:never-stop` (strict Zero-Silent-Swap).
 */
export function buildChatModelSlug(modelId: string, modifiers: ChatModifierFlags): string {
  const trimmed = modelId.trim();
  if (!trimmed) return 'wireseal/never-stop';
  const stripped = trimmed.replace(/:never-stop(?=:|$)/gi, '');
  const base = stripped.split(':')[0]?.trim() ?? '';
  if (isVirtualRouterModel(base) || !modifiers.neverStop) {
    return stripped;
  }
  return `${stripped}:never-stop`;
}

export interface WiresealReceiptTrailer {
  readonly id?: string;
  readonly kid?: string;
  readonly sig?: string;
  readonly sha256?: string;
  readonly toolCallSafety?: string;
  readonly silentSwap?: boolean;
  readonly upstreamModel?: string;
  readonly persisted?: boolean;
}

export interface ChatRequestMessagePartText {
  readonly type: 'text';
  readonly text: string;
}

export interface ChatRequestMessagePartImage {
  readonly type: 'image_url';
  readonly image_url: { readonly url: string };
}

export type ChatRequestMessageContent =
  | string
  | readonly (ChatRequestMessagePartText | ChatRequestMessagePartImage)[];

export interface ChatRequestMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: ChatRequestMessageContent;
}

function decodeBase64UrlUtf8(input: string): string {
  const normalized = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);

  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(padded, 'base64').toString('utf8');
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const cleaned = base64.replace(/^data:[^;]+;base64,/i, '').trim();
  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(cleaned);
    const out = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  const buf = Buffer.from(cleaned, 'base64');
  const out = new Uint8Array(new ArrayBuffer(buf.byteLength));
  out.set(buf);
  return out;
}

/**
 * Validates that a remote media download URL strictly uses `https://` with a valid hostname.
 * Rejects `javascript:`, `data:`, `http:`, `file:`, credentials, and malformed URLs.
 */
export function sanitizeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Validates that a web citation link uses `https://` or `http://` with a valid hostname
 * and no embedded credentials. Strictly rejects `javascript:`, `data:`, `vbscript:`, `file:`, etc.
 */
export function sanitizeCitationUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.hostname || parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Parses `X-Wireseal-Web-Citations` base64url JSON (`[{t,u,s}]`) with strict `http:`/`https:` URL validation.
 */
export function parseWebCitationsHeader(rawHeader: string | null | undefined): WebCitation[] {
  if (!rawHeader || !rawHeader.trim()) return [];
  try {
    const decoded = decodeBase64UrlUtf8(rawHeader);
    const parsed: unknown = JSON.parse(decoded);
    if (!Array.isArray(parsed)) return [];

    const out: WebCitation[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const safeUrl = sanitizeCitationUrl(rec.u ?? rec.url);
      if (!safeUrl) continue;
      const dedupeKey = safeUrl.toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const rawTitle = rec.t ?? rec.title;
      let title =
        typeof rawTitle === 'string' && rawTitle.trim().length > 0
          ? rawTitle.trim().slice(0, 140)
          : new URL(safeUrl).hostname;
      if (!title) title = new URL(safeUrl).hostname;

      const rawSnippet = rec.s ?? rec.snippet;
      const snippet =
        typeof rawSnippet === 'string' && rawSnippet.trim().length > 0
          ? rawSnippet.trim().slice(0, 280)
          : undefined;

      out.push({ title, url: safeUrl, ...(snippet ? { snippet } : {}) });
      if (out.length >= 12) break;
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Parses a Wireseal SSE receipt comment trailer line (`: wireseal-receipt {...}`).
 */
export function parseWiresealReceiptTrailer(line: string): WiresealReceiptTrailer | null {
  const trimmed = line.trim();
  const prefix = ': wireseal-receipt ';
  if (!trimmed.startsWith(prefix)) return null;
  const jsonPart = trimmed.slice(prefix.length).trim();
  if (!jsonPart.startsWith('{') || !jsonPart.endsWith('}')) return null;
  try {
    const parsed = JSON.parse(jsonPart) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return {
      ...(typeof parsed.id === 'string' ? { id: parsed.id } : {}),
      ...(typeof parsed.kid === 'string' ? { kid: parsed.kid } : {}),
      ...(typeof parsed.sig === 'string' ? { sig: parsed.sig } : {}),
      ...(typeof parsed.sha256 === 'string' ? { sha256: parsed.sha256 } : {}),
      ...(typeof parsed.toolCallSafety === 'string' ? { toolCallSafety: parsed.toolCallSafety } : {}),
      ...(typeof parsed.silentSwap === 'boolean' ? { silentSwap: parsed.silentSwap } : {}),
      ...(typeof parsed.upstreamModel === 'string' ? { upstreamModel: parsed.upstreamModel } : {}),
      ...(typeof parsed.persisted === 'boolean' ? { persisted: parsed.persisted } : {}),
    };
  } catch {
    return null;
  }
}

export interface ThinkTagParser {
  readonly push: (chunk: string) => { readonly content: string; readonly reasoning: string };
  readonly flush: () => { readonly content: string; readonly reasoning: string };
  readonly isInsideThink: () => boolean;
}

const OPEN_THINK_TAG = '<think>';
const CLOSE_THINK_TAG = '</think>';

function findTrailingPartialTagLength(text: string, tag: string): number {
  const lower = text.toLowerCase();
  const maxCheck = Math.min(tag.length - 1, lower.length);
  for (let len = maxCheck; len >= 1; len--) {
    if (lower.endsWith(tag.slice(0, len))) {
      return len;
    }
  }
  return 0;
}

/**
 * Stateful streaming splitter for inline `<think>...</think>` blocks across arbitrary chunk boundaries.
 */
export function createThinkTagParser(): ThinkTagParser {
  let insideThink = false;
  let pending = '';

  function push(chunk: string): { readonly content: string; readonly reasoning: string } {
    if (!chunk) return { content: '', reasoning: '' };
    pending += chunk;

    let content = '';
    let reasoning = '';

    while (pending.length > 0) {
      const targetTag = insideThink ? CLOSE_THINK_TAG : OPEN_THINK_TAG;
      const lower = pending.toLowerCase();
      const idx = lower.indexOf(targetTag);

      if (idx !== -1) {
        const before = pending.slice(0, idx);
        if (insideThink) {
          reasoning += before;
        } else {
          content += before;
        }
        pending = pending.slice(idx + targetTag.length);
        insideThink = !insideThink;
        continue;
      }

      const partialLen = findTrailingPartialTagLength(pending, targetTag);
      const emitEnd = pending.length - partialLen;
      if (emitEnd > 0) {
        const safeText = pending.slice(0, emitEnd);
        if (insideThink) {
          reasoning += safeText;
        } else {
          content += safeText;
        }
        pending = pending.slice(emitEnd);
      }
      break;
    }

    return { content, reasoning };
  }

  function flush(): { readonly content: string; readonly reasoning: string } {
    if (!pending) return { content: '', reasoning: '' };
    const rest = pending;
    pending = '';
    return insideThink
      ? { content: '', reasoning: rest }
      : { content: rest, reasoning: '' };
  }

  return {
    push,
    flush,
    isInsideThink: () => insideThink,
  };
}

export function extractReceiptMetaFromHeaders(
  headers: Headers,
  overrides?: Partial<ChatTurnReceiptMeta>,
): ChatTurnReceiptMeta {
  const failoverRaw = Number.parseInt(headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT) ?? '0', 10);
  const redactedRaw = Number.parseInt(headers.get(WIRESEAL_HEADERS.REDACTED_COUNT) ?? '0', 10);
  const webSourcesRaw = Number.parseInt(headers.get(WIRESEAL_HEADERS.WEB_SOURCES) ?? '0', 10);

  return {
    receiptId: headers.get(WIRESEAL_HEADERS.RECEIPT_ID) ?? null,
    signature: headers.get(WIRESEAL_HEADERS.SIGNATURE) ?? null,
    keyId: null,
    modelRequested: headers.get(WIRESEAL_HEADERS.MODEL_REQUESTED) ?? null,
    modelServed: headers.get(WIRESEAL_HEADERS.MODEL_SERVED) ?? null,
    upstreamProvider: headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER) ?? null,
    proofTier: headers.get(WIRESEAL_HEADERS.PROOF_TIER) ?? null,
    quotaSource: headers.get(WIRESEAL_HEADERS.QUOTA_SOURCE) ?? null,
    ttftMs: null,
    latencyMs: null,
    promptTokens: null,
    completionTokens: null,
    failoverCount: Number.isFinite(failoverRaw) && failoverRaw > 0 ? failoverRaw : 0,
    failoverReason: headers.get(WIRESEAL_HEADERS.FAILOVER_REASON) ?? null,
    compatFallback: headers.get(HEADER_WIRESEAL_COMPAT_FALLBACK)?.trim() || null,
    zdrEnforced: headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED) === 'true',
    neverStopActive: headers.get(WIRESEAL_HEADERS.NEVER_STOP_ACTIVE) === 'true',
    redactedCount: Number.isFinite(redactedRaw) && redactedRaw > 0 ? redactedRaw : 0,
    cacheStatus: headers.get(WIRESEAL_HEADERS.CACHE) ?? null,
    webSearchActive: headers.get(WIRESEAL_HEADERS.WEB_SEARCH) === 'active',
    webSourcesCount: Number.isFinite(webSourcesRaw) && webSourcesRaw > 0 ? webSourcesRaw : 0,
    silentSwapDetected: headers.get(WIRESEAL_HEADERS.SILENT_SWAP) === 'true',
    toolCallSafety: headers.get(WIRESEAL_HEADERS.TOOL_SAFETY) ?? null,
    persisted: headers.get(WIRESEAL_HEADERS.RECEIPT_PERSISTED) === 'true',
    ...overrides,
  };
}

export function buildWiresealChatHeaders(options: {
  readonly apiKey: string;
  readonly threadId: string;
  readonly modifiers: ChatModifierFlags;
  readonly model?: string;
}): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${options.apiKey.trim()}`,
    'Content-Type': 'application/json',
    [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
    [WIRESEAL_HEADERS.SESSION_ID]: `webchat_${options.threadId}`,
  };

  const virtualRouter = options.model ? isVirtualRouterModel(options.model) : false;
  if (virtualRouter) {
    const baseModel = options.model!.trim().split(':')[0]?.trim();
    if (baseModel && baseModel !== 'wireseal/never-stop') {
      headers[WIRESEAL_HEADERS.ALLOW_FALLBACK] = 'true';
    }
  } else if (options.modifiers.neverStop) {
    headers[WIRESEAL_HEADERS.NEVER_STOP] = 'true';
    headers[WIRESEAL_HEADERS.ALLOW_FALLBACK] = 'true';
  }
  if (options.modifiers.zdr) {
    headers[WIRESEAL_HEADERS.ZDR_ONLY] = 'true';
  }
  if (options.modifiers.redact) {
    headers[WIRESEAL_HEADERS.REDACT] = 'true';
  }
  if (options.modifiers.compact) {
    headers[WIRESEAL_HEADERS.COMPACT] = 'true';
  }
  if (options.modifiers.online && !options.modifiers.zdr) {
    headers[WIRESEAL_HEADERS.ONLINE] = 'true';
  }
  if (options.modifiers.cache) {
    headers[WIRESEAL_HEADERS.CACHE] = 'true';
  }

  return headers;
}

export interface ParsedSseEvent {
  readonly kind: 'delta' | 'trailer' | 'usage' | 'error' | 'done' | 'ignore';
  readonly contentDelta?: string;
  readonly reasoningDelta?: string;
  readonly trailer?: WiresealReceiptTrailer;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly finishedChoice?: boolean;
  readonly errorMessage?: string;
  readonly errorContext?: WiresealErrorContext;
}

/**
 * Parses a single line of an OpenAI/Wireseal SSE stream into typed delta/trailer/error/done events.
 */
export function parseChatSseLine(rawLine: string, onIncomplete?: () => void): ParsedSseEvent {
  const line = rawLine.trim();
  if (!line) return { kind: 'ignore' };

  if (line.startsWith(': wireseal-receipt ')) {
    const trailer = parseWiresealReceiptTrailer(line);
    return trailer ? { kind: 'trailer', trailer } : { kind: 'ignore' };
  }

  if (line.startsWith(':')) {
    return { kind: 'ignore' };
  }

  if (!line.startsWith('data:')) {
    // Also handle bare JSON error envelopes emitted mid-stream without `data:` prefix
    if (line.startsWith('{') && line.includes('"error"')) {
      try {
        const parsed = JSON.parse(line) as {
          error?: { message?: string; wireseal?: unknown } | string;
        };
        const msg =
          typeof parsed.error === 'string'
            ? parsed.error
            : parsed.error?.message;
        const errorContext =
          typeof parsed.error === 'object' && parsed.error !== null
            ? parseWiresealErrorContext(parsed.error.wireseal)
            : undefined;
        if (typeof msg === 'string' && msg) {
          return {
            kind: 'error',
            errorMessage: msg,
            ...(errorContext ? { errorContext } : {}),
          };
        }
      } catch {
        // Ignore malformed non-SSE lines
      }
    }
    return { kind: 'ignore' };
  }

  const payload = line.slice(5).trim();
  if (!payload) return { kind: 'ignore' };
  if (payload === '[DONE]') return { kind: 'done' };

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(payload) as Record<string, unknown>;
  } catch {
    onIncomplete?.();
    return { kind: 'ignore' };
  }
  if (!parsed || typeof parsed !== 'object') return { kind: 'ignore' };

  // Mid-stream OpenAI/Gateway error envelope: `data: {"error": {"message": "...", "wireseal": ...}}`
  if (parsed.error || parsed.type === 'error') {
    const errObj = parsed.error;
    const message =
      typeof errObj === 'string'
        ? errObj
        : typeof errObj === 'object' &&
            errObj !== null &&
            typeof (errObj as { message?: unknown }).message === 'string'
          ? (errObj as { message: string }).message
          : parsed.message;
    const errorMessage = typeof message === 'string' && message.trim()
      ? message.trim() : 'Stream interrupted by upstream error.';
    const errorContext =
      typeof errObj === 'object' && errObj !== null
        ? parseWiresealErrorContext((errObj as { wireseal?: unknown }).wireseal)
        : undefined;
    return {
      kind: 'error',
      errorMessage,
      ...(errorContext ? { errorContext } : {}),
    };
  }

  const choices = Array.isArray(parsed.choices)
    ? (parsed.choices as Array<Record<string, unknown>>)
    : [];
  const firstChoice = choices[0];
  const delta =
    firstChoice && typeof firstChoice.delta === 'object' && firstChoice.delta !== null
      ? (firstChoice.delta as Record<string, unknown>)
      : null;

  let contentDelta = '';
  let reasoningDelta = '';

  if (delta) {
    if (typeof delta.content === 'string') {
      contentDelta = delta.content;
    }
    if (typeof delta.reasoning_content === 'string') {
      reasoningDelta += delta.reasoning_content;
    } else if (typeof delta.reasoning === 'string') {
      reasoningDelta += delta.reasoning;
    }
  }

  const usage =
    parsed.usage && typeof parsed.usage === 'object' && !Array.isArray(parsed.usage)
      ? (parsed.usage as Record<string, unknown>)
      : null;
  const promptTokens =
    usage && typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : undefined;
  const completionTokens =
    usage && typeof usage.completion_tokens === 'number' ? usage.completion_tokens : undefined;

  const finishedChoice = typeof firstChoice?.finish_reason === 'string' && firstChoice.finish_reason !== '';
  if (contentDelta || reasoningDelta || finishedChoice) {
    return {
      kind: 'delta',
      ...(finishedChoice ? { finishedChoice } : {}),
      ...(contentDelta ? { contentDelta } : {}),
      ...(reasoningDelta ? { reasoningDelta } : {}),
      ...(promptTokens !== undefined ? { promptTokens } : {}),
      ...(completionTokens !== undefined ? { completionTokens } : {}),
    };
  }

  if (promptTokens !== undefined || completionTokens !== undefined) {
    return {
      kind: 'usage',
      ...(promptTokens !== undefined ? { promptTokens } : {}),
      ...(completionTokens !== undefined ? { completionTokens } : {}),
    };
  }

  return { kind: 'ignore' };
}

export interface StreamChatOptions {
  readonly apiBaseUrl: string;
  readonly apiKey: string;
  readonly threadId: string;
  readonly model: string;
  readonly messages: readonly ChatRequestMessage[];
  readonly modifiers: ChatModifierFlags;
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly onHeaders?: (info: {
    readonly meta: ChatTurnReceiptMeta;
    readonly citations: readonly WebCitation[];
  }) => void;
  readonly onContentDelta?: (delta: string) => void;
  readonly onReasoningDelta?: (delta: string) => void;
  readonly onReceiptTrailer?: (trailer: WiresealReceiptTrailer, meta: ChatTurnReceiptMeta) => void;
}

export interface StreamChatResult {
  readonly content: string;
  readonly reasoning: string;
  readonly citations: readonly WebCitation[];
  readonly meta: ChatTurnReceiptMeta;
  readonly thinkingDurationMs?: number;
  readonly error?: string;
  readonly errorContext?: WiresealErrorContext;
  readonly httpStatus?: number;
}

export function extractGatewayErrorDetails(
  rawText: string,
  status: number,
): { readonly message: string; readonly context?: WiresealErrorContext } {
  try {
    const parsed = JSON.parse(rawText) as {
      error?: { message?: string; code?: string; wireseal?: unknown } | string;
      message?: string;
    };
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return { message: parsed.error.trim() };
    }
    if (parsed.error && typeof parsed.error === 'object') {
      const context = parseWiresealErrorContext(parsed.error.wireseal);
      if (typeof parsed.error.message === 'string' && parsed.error.message.trim()) {
        return {
          message: parsed.error.message.trim(),
          ...(context ? { context } : {}),
        };
      }
      if (context) {
        return {
          message: `Gateway returned HTTP ${status}.`,
          context,
        };
      }
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return { message: parsed.message.trim() };
    }
  } catch {
    // Plain text fallback
  }
  const snippet = rawText.trim().slice(0, 240);
  return { message: snippet || `Gateway returned HTTP ${status}.` };
}

export function extractGatewayErrorMessage(rawText: string, status: number): string {
  return extractGatewayErrorDetails(rawText, status).message;
}

async function readHttpFailure(res: Response, signal?: AbortSignal): Promise<ReturnType<typeof extractGatewayErrorDetails>> {
  if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
    void res.body?.cancel().catch(() => {});
    return { message: 'Unexpected redirect from Gateway.' };
  }
  const text = await res.text().catch(() => '');
  signal?.throwIfAborted();
  return extractGatewayErrorDetails(text, res.status);
}

const EMPTY_CHAT_RESPONSE = 'Gateway returned an empty reply.';

/**
 * Direct browser streaming fetch to `${apiBaseUrl}/v1/chat/completions`.
 * Zero server-side proxy; user's own `wsl_live_` key & zero-card quota stream directly from Gateway.
 */
export async function streamWiresealChat(options: StreamChatOptions): Promise<StreamChatResult> {
  const { signal } = options;
  signal?.throwIfAborted();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const apiBase = options.apiBaseUrl.replace(/\/+$/, '');
  const effectiveModel = buildChatModelSlug(options.model, options.modifiers);
  const headers = buildWiresealChatHeaders({
    apiKey: options.apiKey,
    threadId: options.threadId,
    modifiers: options.modifiers,
    model: effectiveModel,
  });

  const startedAt = performance.now();
  const res = await fetchImpl(`${apiBase}/v1/chat/completions`, {
    method: 'POST',
    redirect: 'manual',
    headers,
    body: JSON.stringify({
      model: effectiveModel,
      messages: options.messages,
      stream: true,
    }),
    signal,
  });

  const citations = parseWebCitationsHeader(res.headers.get(HEADER_WIRESEAL_WEB_CITATIONS));
  let meta = extractReceiptMetaFromHeaders(res.headers);

  if (!res.ok) {
    const details = await readHttpFailure(res, signal);
    return {
      content: '',
      reasoning: '',
      citations,
      meta: {
        ...meta,
        latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
      },
      error: details.message,
      ...(details.context ? { errorContext: details.context } : {}),
      httpStatus: res.status,
    };
  }

  if (!signal?.aborted) options.onHeaders?.({ meta, citations });
  if (signal?.aborted) {
    void res.body?.cancel().catch(() => {});
    signal.throwIfAborted();
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const thinkParser = createThinkTagParser();
  let fullContent = '';
  let fullReasoning = '';
  let ttftMs: number | null = null;
  let thinkingStartedAt: number | null = null;
  let thinkingEndedAt: number | null = null;
  let promptTokens: number | null = null;
  let completionTokens: number | null = null;
  let streamError: string | undefined;
  let streamErrorContext: WiresealErrorContext | undefined;

  const recordTokenDelta = (contentPiece: string, reasoningPiece: string) => {
    const now = performance.now();
    if (ttftMs === null && (contentPiece.trim() || reasoningPiece.trim())) {
      ttftMs = Math.max(1, Math.round(now - startedAt));
    }
    if (reasoningPiece.length > 0) {
      if (thinkingStartedAt === null) thinkingStartedAt = now;
      fullReasoning += reasoningPiece;
      options.onReasoningDelta?.(reasoningPiece);
    }
    if (contentPiece.length > 0) {
      signal?.throwIfAborted();
      if (thinkingStartedAt !== null && thinkingEndedAt === null) {
        thinkingEndedAt = now;
      }
      fullContent += contentPiece;
      options.onContentDelta?.(contentPiece);
    }
  };

  // Fallback for non-SSE JSON responses (e.g. edge cache HIT or non-streaming upstream)
  if (contentType.includes('application/json') || !res.body) {
    const text = await res.text();
    signal?.throwIfAborted();
    try {
      const json = JSON.parse(text) as {
        choices?: Array<{
          message?: { content?: string; reasoning_content?: string; reasoning?: string };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
        error?: { message?: string } | string;
      };
      if (json.error) {
        const message = typeof json.error === 'string' ? json.error : json.error.message;
        streamError = typeof message === 'string' && message ? message : 'Upstream returned an error.';
        if (typeof json.error === 'object' && json.error !== null) {
          streamErrorContext = parseWiresealErrorContext(
            (json.error as { wireseal?: unknown }).wireseal,
          );
        }
      } else {
        const msg = json.choices?.[0]?.message;
        const reasoning = msg?.reasoning_content ?? msg?.reasoning;
        const explicitReasoning = typeof reasoning === 'string' ? reasoning : '';
        const split = thinkParser.push(typeof msg?.content === 'string' ? msg.content : '');
        const flushed = thinkParser.flush();
        const reply = split.content + flushed.content;
        const thought = explicitReasoning + split.reasoning + flushed.reasoning;
        if (reply.trim() || thought.trim()) recordTokenDelta(reply, thought);
        else streamError = EMPTY_CHAT_RESPONSE;
        if (typeof json.usage?.prompt_tokens === 'number') promptTokens = json.usage.prompt_tokens;
        if (typeof json.usage?.completion_tokens === 'number') {
          completionTokens = json.usage.completion_tokens;
        }
      }
    } catch {
      streamError = 'Received malformed JSON response from Gateway.';
    }

    signal?.throwIfAborted();
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
    return {
      content: fullContent,
      reasoning: fullReasoning,
      citations,
      meta: {
        ...meta,
        ttftMs,
        latencyMs,
        promptTokens,
        completionTokens,
      },
      ...(thinkingStartedAt !== null
        ? { thinkingDurationMs: Math.max(100, Math.round((thinkingEndedAt ?? performance.now()) - thinkingStartedAt)) }
        : {}),
      ...(streamError ? { error: streamError } : {}),
      ...(streamErrorContext ? { errorContext: streamErrorContext } : {}),
    };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let lineBuffer = '';
  let afterCr = false;
  const data: string[] = [];
  let finishedChoice = false;
  let receivedDone = false;

  const processLine = (rawLine: string, onIncomplete?: () => void) => {
    const evt = parseChatSseLine(rawLine, onIncomplete);
    if (evt.kind === 'delta') {
      if (evt.finishedChoice) finishedChoice = true;
      if (evt.promptTokens !== undefined) promptTokens = evt.promptTokens;
      if (evt.completionTokens !== undefined) completionTokens = evt.completionTokens;
      let reasoningOut = evt.reasoningDelta ?? '';
      let contentOut = '';
      if (evt.contentDelta) {
        const split = thinkParser.push(evt.contentDelta);
        contentOut = split.content;
        reasoningOut += split.reasoning;
      }
      recordTokenDelta(contentOut, reasoningOut);
    } else if (evt.kind === 'usage') {
      if (evt.promptTokens !== undefined) promptTokens = evt.promptTokens;
      if (evt.completionTokens !== undefined) completionTokens = evt.completionTokens;
    } else if (evt.kind === 'trailer' && evt.trailer) {
      meta = {
        ...meta,
        receiptId: evt.trailer.id ?? meta.receiptId,
        keyId: evt.trailer.kid ?? meta.keyId,
        signature: evt.trailer.sig ?? meta.signature,
        toolCallSafety: evt.trailer.toolCallSafety ?? meta.toolCallSafety,
        silentSwapDetected: evt.trailer.silentSwap ?? meta.silentSwapDetected,
        persisted: evt.trailer.persisted ?? meta.persisted,
      };
      options.onReceiptTrailer?.(evt.trailer, meta);
    } else if (evt.kind === 'done') {
      receivedDone = true;
    } else if (evt.kind === 'error' && evt.errorMessage) {
      streamError = evt.errorMessage;
      if (evt.errorContext) {
        streamErrorContext = evt.errorContext;
      }
    }
  };

  // SSE dispatches consecutive data fields as one event. Comments (including
  // the receipt) and bare gateway errors have their own line syntax.
  const consumeLine = (line: string) => {
    if (line === '') {
      if (data.length) processLine('data: ' + data.join('\n'));
      data.length = 0;
    } else if (line.startsWith('data:') || line === 'data') {
      const field = line.slice(line[5] === ' ' ? 6 : 5);
      // Some providers omit blank separators. Consume complete JSON lines
      // immediately and keep an incomplete one for the following data fields.
      if (data.length || !/[}\]]\s*$/.test(field)) data.push(field);
      else processLine(line, () => data.push(field));
    } else {
      processLine(line);
    }
  };

  // Some fetch implementations don't propagate abort to a pending body read.
  // cancel() settles read() immediately even if the underlying cleanup stalls.
  const cancelReader = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', cancelReader, { once: true });
  try {
    if (signal?.aborted) cancelReader();
    signal?.throwIfAborted();
    while (!receivedDone && !streamError) {
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      const chunk = done ? decoder.decode() + '\n\n' : decoder.decode(value, { stream: true });
      let start = 0;
      for (let i = 0; i < chunk.length && !receivedDone && !streamError; i++) {
        const char = chunk[i];
        if (afterCr) {
          afterCr = false;
          if (char === '\n') {
            start = i + 1;
            continue;
          }
        }
        if (char !== '\n' && char !== '\r') continue;
        afterCr = char === '\r';
        consumeLine(lineBuffer + chunk.slice(start, i));
        lineBuffer = '';
        start = i + 1;
        signal?.throwIfAborted();
      }
      if (done) {
        // A few compatible providers close after finish_reason without [DONE].
        if (!receivedDone && !finishedChoice && !streamError) {
          streamError = CHAT_STREAM_INTERRUPTED;
        }
        break;
      }
      lineBuffer += chunk.slice(start);
    }

    signal?.throwIfAborted();
    if (!streamError) {
      const flushed = thinkParser.flush();
      recordTokenDelta(flushed.content, flushed.reasoning);
      if (ttftMs === null) streamError = EMPTY_CHAT_RESPONSE;
    }
  } finally {
    signal?.removeEventListener('abort', cancelReader);
    if (!signal?.aborted) cancelReader();
    reader.releaseLock();
  }

  const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
  return {
    content: fullContent,
    reasoning: fullReasoning,
    citations,
    meta: {
      ...meta,
      ttftMs,
      latencyMs,
      promptTokens,
      completionTokens,
    },
    ...(thinkingStartedAt !== null
      ? {
          thinkingDurationMs: Math.max(
            100,
            Math.round((thinkingEndedAt ?? performance.now()) - thinkingStartedAt),
          ),
        }
      : {}),
    ...(streamError ? { error: streamError } : {}),
    ...(streamErrorContext ? { errorContext: streamErrorContext } : {}),
  };
}

/**
 * Extracts readable text from `/v1/ocr` responses across all Wireseal OCR upstreams:
 * - Standard `{ text }` (Cloudflare, Moondream, OpenTyphoon)
 * - NVIDIA NIM `{ data: [{ text_detections: [{ text_prediction: { text } }] }] }` or top-level `text_detections`
 * - OpenAI-style `{ choices: [{ message: { content } }] }`
 */
export function extractOcrTextFromPayload(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const obj = payload as Record<string, unknown>;

  if (typeof obj.text === 'string' && obj.text.trim()) {
    return obj.text.trim();
  }
  if (typeof obj.markdown === 'string' && obj.markdown.trim()) {
    return obj.markdown.trim();
  }

  const extractDetections = (list: unknown): string[] => {
    if (!Array.isArray(list)) return [];
    const lines: string[] = [];
    for (const det of list) {
      if (!det || typeof det !== 'object') continue;
      const d = det as Record<string, unknown>;
      const pred =
        d.text_prediction && typeof d.text_prediction === 'object'
          ? (d.text_prediction as Record<string, unknown>)
          : null;
      const text =
        (pred && typeof pred.text === 'string' ? pred.text : null) ??
        (typeof d.text === 'string' ? d.text : null);
      if (text && text.trim()) {
        lines.push(text.trim());
      }
    }
    return lines;
  };

  // Top-level NIM text_detections
  const topDetections = extractDetections(obj.text_detections);
  if (topDetections.length > 0) {
    return topDetections.join('\n');
  }

  // Nested NIM data[].text_detections
  if (Array.isArray(obj.data)) {
    const collected: string[] = [];
    for (const item of obj.data) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      if (typeof entry.text === 'string' && entry.text.trim()) {
        collected.push(entry.text.trim());
      }
      collected.push(...extractDetections(entry.text_detections));
    }
    if (collected.length > 0) {
      return collected.join('\n');
    }
  }

  if (obj.result && typeof obj.result === 'object') {
    const r = obj.result as Record<string, unknown>;
    for (const field of ['text', 'response', 'description'] as const) {
      if (typeof r[field] === 'string' && (r[field] as string).trim()) {
        return (r[field] as string).trim();
      }
    }
  }

  if (Array.isArray(obj.choices)) {
    const first = obj.choices[0] as { message?: { content?: unknown } } | undefined;
    if (typeof first?.message?.content === 'string' && first.message.content.trim()) {
      return first.message.content.trim();
    }
  }

  return '';
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}

async function readMediaPayload(res: Response, signal?: AbortSignal): Promise<
  | { json: Record<string, unknown> }
  | { error: string; errorContext?: WiresealErrorContext }
> {
  if (!res.ok) {
    const details = await readHttpFailure(res, signal);
    return { error: details.message, errorContext: details.context };
  }
  try {
    const json = await res.json() as Record<string, unknown> | null;
    signal?.throwIfAborted();
    if (json && typeof json === 'object' && !Array.isArray(json)) {
      if (!json.error && json.type !== 'error') return { json };
      const error = typeof json.error === 'string' ? { message: json.error } : json.error;
      const details = error && typeof error === 'object'
        ? error as { message?: unknown; wireseal?: unknown } : json;
      return {
        error: typeof details.message === 'string' && details.message.trim()
          ? details.message.trim() : 'Media provider returned an error.',
        errorContext: parseWiresealErrorContext(details.wireseal),
      };
    }
  } catch (err) {
    if (isAbortError(err, signal)) throw err;
  }
  return { error: 'Received malformed media response from Gateway.' };
}

// Image URLs can return HTML error pages with status 200. Check the file
// signature before persisting a blob, even when the MIME header looks valid.
function rasterMimeType(bytes: Uint8Array): string | null {
  const head = String.fromCharCode(...bytes.subarray(0, 12));
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (head.startsWith('RIFF') && head.slice(8) === 'WEBP') return 'image/webp';
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'image/gif';
  if (head.slice(4) === 'ftypavif' || head.slice(4) === 'ftypavis') return 'image/avif';
  return null;
}

export async function runWiresealOcr(options: {
  readonly apiBaseUrl: string;
  readonly apiKey: string;
  readonly threadId: string;
  readonly imageDataUrl: string;
  readonly prompt?: string;
  readonly modifiers: ChatModifierFlags;
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof globalThis.fetch;
}): Promise<{
  readonly text: string;
  readonly meta: ChatTurnReceiptMeta;
  readonly error?: string;
  readonly errorContext?: WiresealErrorContext;
}> {
  options.signal?.throwIfAborted();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const apiBase = options.apiBaseUrl.replace(/\/+$/, '');
  const headers = buildWiresealChatHeaders({
    apiKey: options.apiKey,
    threadId: options.threadId,
    modifiers: { ...options.modifiers, online: false },
  });

  const startedAt = performance.now();
  const res = await fetchImpl(`${apiBase}/v1/ocr`, {
    method: 'POST',
    redirect: 'manual',
    headers,
    body: JSON.stringify({
      model: 'wireseal/ocr',
      image_url: options.imageDataUrl,
      ...(options.prompt?.trim() ? { prompt: options.prompt.trim() } : {}),
    }),
    signal: options.signal,
  });

  const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
  const meta = extractReceiptMetaFromHeaders(res.headers, {
    ttftMs: latencyMs,
    latencyMs,
  });

  const payload = await readMediaPayload(res, options.signal);
  if ('error' in payload) return { text: '', meta, ...payload };
  const { json } = payload;
  const extracted = extractOcrTextFromPayload(json);
  if (!extracted && typeof json.text !== 'string' && typeof json.markdown !== 'string' &&
      !Array.isArray(json.text_detections) && !Array.isArray(json.data)) {
    return { text: '', meta, error: 'Received malformed OCR response from Gateway.' };
  }
  return {
    text: extracted || 'No text detected in this image.',
    meta,
  };
}

export async function generateWiresealImage(options: {
  readonly apiBaseUrl: string;
  readonly apiKey: string;
  readonly threadId: string;
  readonly prompt: string;
  readonly modifiers: ChatModifierFlags;
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof globalThis.fetch;
}): Promise<{
  readonly blob: Blob | null;
  readonly mimeType: string;
  readonly revisedPrompt?: string;
  readonly meta: ChatTurnReceiptMeta;
  readonly error?: string;
  readonly errorContext?: WiresealErrorContext;
}> {
  options.signal?.throwIfAborted();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const apiBase = options.apiBaseUrl.replace(/\/+$/, '');
  const headers = buildWiresealChatHeaders({
    apiKey: options.apiKey,
    threadId: options.threadId,
    modifiers: { ...options.modifiers, online: false, cache: false },
  });

  const startedAt = performance.now();
  const res = await fetchImpl(`${apiBase}/v1/images/generations`, {
    method: 'POST',
    redirect: 'manual',
    headers,
    body: JSON.stringify({
      model: 'wireseal/image',
      prompt: options.prompt,
      size: '1024x1024',
      response_format: 'b64_json',
    }),
    signal: options.signal,
  });

  const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
  const meta = extractReceiptMetaFromHeaders(res.headers, {
    ttftMs: latencyMs,
    latencyMs,
  });

  const payload = await readMediaPayload(res, options.signal);
  if ('error' in payload) return { blob: null, mimeType: 'image/png', meta, ...payload };
  const first = Array.isArray(payload.json.data) ? payload.json.data[0] : undefined;
  const revisedPrompt = typeof first?.revised_prompt === 'string' ? first.revised_prompt : undefined;

  if (typeof first?.b64_json === 'string' && first.b64_json.trim().length > 0) {
    try {
      const bytes = base64ToUint8Array(first.b64_json);
      const mimeType = rasterMimeType(bytes);
      if (mimeType) return { blob: new Blob([bytes], { type: mimeType }), mimeType, revisedPrompt, meta };
    } catch {
      // Some providers also supply a usable URL when base64 decoding fails.
    }
  }

  const safeUrl = sanitizeHttpsUrl(first?.url);
  if (safeUrl) {
    try {
      const imgRes = await fetchImpl(safeUrl, {
        signal: options.signal, redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer',
      });
      if (imgRes.ok) {
        const blob = await imgRes.blob();
        const mimeType = rasterMimeType(new Uint8Array(await blob.slice(0, 12).arrayBuffer()));
        options.signal?.throwIfAborted();
        if (mimeType) return { blob: blob.slice(0, blob.size, mimeType), mimeType, revisedPrompt, meta };
      } else {
        void imgRes.body?.cancel().catch(() => {});
      }
    } catch (err) {
      if (isAbortError(err, options.signal)) {
        throw err;
      }
      // Fall through to error below
    }
  }

  return {
    blob: null,
    mimeType: 'image/png',
    meta,
    error: 'Image provider returned an empty or unsupported image.',
  };
}
