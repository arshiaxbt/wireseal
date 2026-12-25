// SPDX-License-Identifier: Apache-2.0
import {
  HEADER_WIRESEAL_CACHE,
  HEADER_WIRESEAL_COMPACT,
  HEADER_WIRESEAL_FAILOVER_COUNT,
  HEADER_WIRESEAL_MODEL_SERVED,
  HEADER_WIRESEAL_NEVER_STOP,
  HEADER_WIRESEAL_NEVER_STOP_ACTIVE,
  HEADER_WIRESEAL_ONLINE,
  HEADER_WIRESEAL_PERSIST_RECEIPT,
  HEADER_WIRESEAL_RECEIPT_ID,
  HEADER_WIRESEAL_REDACT,
  HEADER_WIRESEAL_REDACTED_COUNT,
  HEADER_WIRESEAL_SESSION_ID,
  HEADER_WIRESEAL_SIGNATURE,
  HEADER_WIRESEAL_SILENT_SWAP,
  HEADER_WIRESEAL_TOOL_SAFETY,
  HEADER_WIRESEAL_UPSTREAM_PROVIDER,
  HEADER_WIRESEAL_WEB_SOURCES,
  HEADER_WIRESEAL_ZDR_ENFORCED,
  HEADER_WIRESEAL_ZDR_ONLY,
} from '@wireseal/shared';
import { createStyler, formatDivider } from '../lib/format.js';
import { DEFAULT_API_BASE_URL, normalizeApiBaseUrl, type FetchLike } from '../lib/http.js';

export const HEADER_WIRESEAL_WEB_CITATIONS = 'X-Wireseal-Web-Citations';
const HEADER_WIRESEAL_RECEIPT_PERSISTED = 'X-Wireseal-Receipt-Persisted';
const RECEIPT_TRAILER_PREFIX = ': wireseal-receipt ';

export interface ChatWebCitation {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
  readonly source: string;
}

export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export interface ChatCommandOptions {
  readonly prompt: string;
  readonly model?: string;
  readonly systemPrompt?: string;
  readonly zdr?: boolean;
  readonly redact?: boolean;
  readonly online?: boolean;
  readonly compact?: boolean;
  readonly cache?: boolean;
  readonly neverStop?: boolean;
  readonly persistReceipt?: boolean;
  readonly sessionId?: string;
  readonly signal?: AbortSignal;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly fetchFn?: FetchLike;
}

export interface ChatResult {
  readonly ok: boolean;
  readonly apiBaseUrl: string;
  readonly modelRequested: string;
  readonly content: string;
  readonly receiptId: string | null;
  readonly signature: string | null;
  readonly modelServed: string | null;
  readonly upstreamProvider: string | null;
  readonly redactedCount: number;
  readonly webSources: string | null;
  readonly webCitations: readonly ChatWebCitation[];
  readonly usage: Record<string, unknown> | null;
  readonly error: string | null;
}

export interface StreamChatTurnOptions {
  readonly messages: readonly ChatMessage[];
  readonly model?: string;
  readonly zdr?: boolean;
  readonly redact?: boolean;
  readonly online?: boolean;
  readonly compact?: boolean;
  readonly cache?: boolean;
  readonly neverStop?: boolean;
  readonly persistReceipt?: boolean;
  readonly sessionId?: string;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly signal?: AbortSignal;
  readonly fetchFn?: FetchLike;
  readonly onContentDelta?: (delta: string) => void;
  readonly onReasoningDelta?: (delta: string) => void;
}

export interface StreamChatTurnResult {
  readonly ok: boolean;
  readonly aborted: boolean;
  readonly apiBaseUrl: string;
  readonly modelRequested: string;
  readonly content: string;
  readonly reasoning: string;
  readonly receiptId: string | null;
  readonly signature: string | null;
  readonly keyId: string | null;
  readonly modelServed: string | null;
  readonly upstreamProvider: string | null;
  readonly zdrEnforced: boolean;
  readonly neverStopActive: boolean;
  readonly cacheStatus: string | null;
  readonly failoverCount: number;
  readonly redactedCount: number;
  readonly webSources: string | null;
  readonly webCitations: readonly ChatWebCitation[];
  readonly toolSafety: string | null;
  readonly silentSwap: boolean;
  readonly receiptPersisted: boolean | null;
  readonly latencyMs: number;
  readonly usage: Record<string, unknown> | null;
  readonly error: string | null;
}

function appendModifier(model: string, suffix: string): string {
  const re = new RegExp(`:${suffix}(?:$|:)`, 'i');
  return re.test(model) ? model : `${model}:${suffix}`;
}

function buildEffectiveChatModel(options: {
  readonly model?: string;
  readonly zdr?: boolean;
  readonly redact?: boolean;
  readonly compact?: boolean;
  readonly online?: boolean;
  readonly cache?: boolean;
}): string {
  let effectiveModel = options.model?.trim() || 'wireseal/never-stop';
  if (options.zdr) effectiveModel = appendModifier(effectiveModel, 'zdr');
  if (options.redact) effectiveModel = appendModifier(effectiveModel, 'redact');
  if (options.compact) effectiveModel = appendModifier(effectiveModel, 'compact');
  if (options.online) effectiveModel = appendModifier(effectiveModel, 'online');
  if (options.cache) effectiveModel = appendModifier(effectiveModel, 'cache');
  return effectiveModel;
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

/**
 * Decodes Wireseal's compact base64url JSON `X-Wireseal-Web-Citations` header (`[{t,u,s}]`)
 * while filtering out unsafe or malformed URLs.
 */
export function parseWebCitationsHeader(raw: string | null): readonly ChatWebCitation[] {
  if (!raw) return [];
  const decoded = decodeBase64UrlToUtf8(raw);
  if (!decoded) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: ChatWebCitation[] = [];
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
    out.push({ title, url: rawUrl, snippet, source });
  }
  return out;
}

function parseBoolHeader(raw: string | null): boolean {
  if (!raw) return false;
  const low = raw.trim().toLowerCase();
  return low === 'true' || low === '1' || low === 'yes';
}

function parseOptionalBoolHeader(raw: string | null): boolean | null {
  if (!raw) return null;
  const low = raw.trim().toLowerCase();
  if (low === 'true' || low === '1' || low === 'yes') return true;
  if (low === 'false' || low === '0' || low === 'no') return false;
  return null;
}

function parseNonNegativeInt(raw: string | null): number {
  if (!raw) return 0;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError') {
    return true;
  }
  return false;
}

interface ThinkStreamSplitter {
  push(chunk: string): void;
  flush(): void;
}

/**
 * Stateful streaming splitter that separates inline `<think>...</think>` blocks from regular
 * assistant text across arbitrary SSE chunk boundaries.
 */
function createThinkStreamSplitter(
  onReasoning: (delta: string) => void,
  onContent: (delta: string) => void,
): ThinkStreamSplitter {
  const OPEN_TAG = '<think>';
  const CLOSE_TAG = '</think>';
  let inThink = false;
  let pending = '';

  const emit = (text: string): void => {
    if (!text) return;
    if (inThink) {
      onReasoning(text);
    } else {
      onContent(text);
    }
  };

  return {
    push(chunk: string): void {
      if (!chunk) return;
      let buf = pending + chunk;
      pending = '';

      while (buf.length > 0) {
        const target = inThink ? CLOSE_TAG : OPEN_TAG;
        const lowerBuf = buf.toLowerCase();
        const idx = lowerBuf.indexOf(target);

        if (idx !== -1) {
          emit(buf.slice(0, idx));
          inThink = !inThink;
          buf = buf.slice(idx + target.length);
          continue;
        }

        const maxPrefix = Math.min(buf.length, target.length - 1);
        let matchedPrefixLen = 0;
        for (let len = maxPrefix; len >= 1; len--) {
          if (lowerBuf.endsWith(target.slice(0, len))) {
            matchedPrefixLen = len;
            break;
          }
        }

        if (matchedPrefixLen > 0) {
          emit(buf.slice(0, buf.length - matchedPrefixLen));
          pending = buf.slice(buf.length - matchedPrefixLen);
        } else {
          emit(buf);
        }
        break;
      }
    },
    flush(): void {
      if (pending.length > 0) {
        emit(pending);
        pending = '';
      }
    },
  };
}

function isMeaningfulErrorValue(val: unknown): boolean {
  if (val === null || val === undefined || val === false) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') {
    return Object.values(val as Record<string, unknown>).some(isMeaningfulErrorValue);
  }
  return Boolean(val);
}

function extractMidStreamError(parsed: Record<string, unknown>): string | null {
  let rawErr: unknown = undefined;
  let isResponseFailed = false;

  if ('error' in parsed && isMeaningfulErrorValue(parsed.error)) {
    rawErr = parsed.error;
  } else if (parsed.type === 'response.failed') {
    isResponseFailed = true;
    const respObj =
      parsed.response && typeof parsed.response === 'object' && !Array.isArray(parsed.response)
        ? (parsed.response as Record<string, unknown>)
        : undefined;
    if (respObj && isMeaningfulErrorValue(respObj.error)) {
      rawErr = respObj.error;
    }
  }

  if (rawErr === undefined && !isResponseFailed) {
    return null;
  }
  if (typeof rawErr === 'string' && rawErr.trim()) {
    return rawErr.trim();
  }
  if (rawErr && typeof rawErr === 'object' && !Array.isArray(rawErr)) {
    const errObj = rawErr as Record<string, unknown>;
    if (typeof errObj.message === 'string' && errObj.message.trim()) {
      return errObj.message.trim();
    }
    if (typeof errObj.code === 'string' && errObj.code.trim()) {
      return `Stream error (${errObj.code.trim()})`;
    }
    if (typeof errObj.type === 'string' && errObj.type.trim()) {
      return `Stream error (${errObj.type.trim()})`;
    }
  }
  return isResponseFailed ? 'Wireseal response stream failed' : 'Wireseal mid-stream error';
}

export async function runChat(options: ChatCommandOptions): Promise<ChatResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const apiKey = options.apiKey?.trim();
  const effectiveModel = buildEffectiveChatModel(options);

  if (!apiKey) {
    return {
      ok: false,
      apiBaseUrl,
      modelRequested: effectiveModel,
      content: '',
      receiptId: null,
      signature: null,
      modelServed: null,
      upstreamProvider: null,
      redactedCount: 0,
      webSources: null,
      webCitations: [],
      usage: null,
      error:
        'Missing Wireseal API key. Run `wireseal login`, set WIRESEAL_API_KEY, or pass --key wsl_live_...',
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
  if (options.persistReceipt) headers[HEADER_WIRESEAL_PERSIST_RECEIPT] = 'true';
  if (options.sessionId?.trim()) headers[HEADER_WIRESEAL_SESSION_ID] = options.sessionId.trim();
  if (options.neverStop) headers[HEADER_WIRESEAL_NEVER_STOP] = 'true';
  if (options.zdr) headers[HEADER_WIRESEAL_ZDR_ONLY] = 'true';
  if (options.redact) headers[HEADER_WIRESEAL_REDACT] = 'true';
  if (options.online) headers[HEADER_WIRESEAL_ONLINE] = 'true';
  if (options.compact) headers[HEADER_WIRESEAL_COMPACT] = 'true';
  if (options.cache) headers[HEADER_WIRESEAL_CACHE] = 'true';

  const messages: Array<{ role: string; content: string }> = [];
  if (options.systemPrompt?.trim()) {
    messages.push({ role: 'system', content: options.systemPrompt.trim() });
  }
  messages.push({ role: 'user', content: options.prompt });

  let res: Response;
  try {
    res = await fetchFn(`${apiBaseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: effectiveModel,
        messages,
        stream: false,
      }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (err) {
    return {
      ok: false,
      apiBaseUrl,
      modelRequested: effectiveModel,
      content: '',
      receiptId: null,
      signature: null,
      modelServed: null,
      upstreamProvider: null,
      redactedCount: 0,
      webSources: null,
      webCitations: [],
      usage: null,
      error: `Chat request failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const receiptId = res.headers.get(HEADER_WIRESEAL_RECEIPT_ID);
  const signature = res.headers.get(HEADER_WIRESEAL_SIGNATURE);
  const modelServed = res.headers.get(HEADER_WIRESEAL_MODEL_SERVED);
  const upstreamProvider = res.headers.get(HEADER_WIRESEAL_UPSTREAM_PROVIDER);
  const redactedCount = parseNonNegativeInt(res.headers.get(HEADER_WIRESEAL_REDACTED_COUNT));
  const webSources = res.headers.get(HEADER_WIRESEAL_WEB_SOURCES);
  const webCitations = parseWebCitationsHeader(res.headers.get(HEADER_WIRESEAL_WEB_CITATIONS));

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as { error?: { message?: string } };
      if (errJson?.error?.message) detail = `HTTP ${res.status}: ${errJson.error.message}`;
    } catch {
      // ignore
    }
    return {
      ok: false,
      apiBaseUrl,
      modelRequested: effectiveModel,
      content: '',
      receiptId,
      signature,
      modelServed,
      upstreamProvider,
      redactedCount,
      webSources,
      webCitations,
      usage: null,
      error: `Chat completion failed (${detail}).`,
    };
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
    usage?: Record<string, unknown>;
  };
  const content = json.choices?.[0]?.message?.content ?? '';

  return {
    ok: true,
    apiBaseUrl,
    modelRequested: effectiveModel,
    content,
    receiptId,
    signature,
    modelServed,
    upstreamProvider,
    redactedCount,
    webSources,
    webCitations,
    usage: json.usage ?? null,
    error: null,
  };
}

/**
 * Executes a single streaming chat turn over SSE (`stream: true`) with support for
 * `delta.reasoning_content` / `delta.reasoning`, inline `<think>...</think>` tags,
 * `: wireseal-receipt {...}` cryptographic trailers, `X-Wireseal-Web-Citations`,
 * mid-stream `{"error": ...}` envelopes, and clean `AbortSignal` cancellation.
 */
export async function streamChatTurn(
  options: StreamChatTurnOptions,
): Promise<StreamChatTurnResult> {
  const startedAt = Date.now();
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const apiKey = options.apiKey?.trim();
  const effectiveModel = buildEffectiveChatModel(options);

  const makeFailure = (
    error: string | null,
    aborted: boolean,
    partial?: Partial<StreamChatTurnResult>,
  ): StreamChatTurnResult => ({
    ok: false,
    aborted,
    apiBaseUrl,
    modelRequested: effectiveModel,
    content: '',
    reasoning: '',
    receiptId: null,
    signature: null,
    keyId: null,
    modelServed: null,
    upstreamProvider: null,
    zdrEnforced: false,
    neverStopActive: false,
    cacheStatus: null,
    failoverCount: 0,
    redactedCount: 0,
    webSources: null,
    webCitations: [],
    toolSafety: null,
    silentSwap: false,
    receiptPersisted: null,
    latencyMs: Math.max(0, Date.now() - startedAt),
    usage: null,
    error,
    ...partial,
  });

  if (!apiKey) {
    return makeFailure(
      'Missing Wireseal API key. Run `wireseal login`, set WIRESEAL_API_KEY, or pass --key wsl_live_...',
      false,
    );
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    Authorization: `Bearer ${apiKey}`,
  };
  if (options.persistReceipt !== false) {
    headers[HEADER_WIRESEAL_PERSIST_RECEIPT] = 'true';
  }
  if (options.sessionId?.trim()) {
    headers[HEADER_WIRESEAL_SESSION_ID] = options.sessionId.trim();
  }
  if (options.neverStop) headers[HEADER_WIRESEAL_NEVER_STOP] = 'true';
  if (options.zdr) headers[HEADER_WIRESEAL_ZDR_ONLY] = 'true';
  if (options.redact) headers[HEADER_WIRESEAL_REDACT] = 'true';
  if (options.online) headers[HEADER_WIRESEAL_ONLINE] = 'true';
  if (options.compact) headers[HEADER_WIRESEAL_COMPACT] = 'true';
  if (options.cache) headers[HEADER_WIRESEAL_CACHE] = 'true';

  let res: Response;
  try {
    res = await fetchFn(`${apiBaseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: effectiveModel,
        messages: options.messages,
        stream: true,
      }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (err) {
    if (isAbortError(err, options.signal)) {
      return makeFailure(null, true);
    }
    return makeFailure(
      `Chat request failed: ${err instanceof Error ? err.message : String(err)}`,
      false,
    );
  }

  let receiptId = res.headers.get(HEADER_WIRESEAL_RECEIPT_ID);
  let signature = res.headers.get(HEADER_WIRESEAL_SIGNATURE);
  let keyId: string | null = null;
  let modelServed = res.headers.get(HEADER_WIRESEAL_MODEL_SERVED);
  const upstreamProvider = res.headers.get(HEADER_WIRESEAL_UPSTREAM_PROVIDER);
  const zdrEnforced = parseBoolHeader(res.headers.get(HEADER_WIRESEAL_ZDR_ENFORCED));
  const neverStopActive = parseBoolHeader(res.headers.get(HEADER_WIRESEAL_NEVER_STOP_ACTIVE));
  const cacheStatus = res.headers.get(HEADER_WIRESEAL_CACHE);
  const failoverCount = parseNonNegativeInt(res.headers.get(HEADER_WIRESEAL_FAILOVER_COUNT));
  const redactedCount = parseNonNegativeInt(res.headers.get(HEADER_WIRESEAL_REDACTED_COUNT));
  const webSources = res.headers.get(HEADER_WIRESEAL_WEB_SOURCES);
  const webCitations = parseWebCitationsHeader(res.headers.get(HEADER_WIRESEAL_WEB_CITATIONS));
  let toolSafety = res.headers.get(HEADER_WIRESEAL_TOOL_SAFETY);
  let silentSwap = parseBoolHeader(res.headers.get(HEADER_WIRESEAL_SILENT_SWAP));
  let receiptPersisted = parseOptionalBoolHeader(res.headers.get(HEADER_WIRESEAL_RECEIPT_PERSISTED));

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as { error?: { message?: string } };
      if (errJson?.error?.message) detail = `HTTP ${res.status}: ${errJson.error.message}`;
    } catch {
      // ignore
    }
    return makeFailure(`Chat completion failed (${detail}).`, false, {
      receiptId,
      signature,
      modelServed,
      upstreamProvider,
      zdrEnforced,
      neverStopActive,
      cacheStatus,
      failoverCount,
      redactedCount,
      webSources,
      webCitations,
      toolSafety,
      silentSwap,
      receiptPersisted,
    });
  }

  let content = '';
  let reasoning = '';
  let usage: Record<string, unknown> | null = null;
  let streamError: string | null = null;

  const emitReasoning = (delta: string): void => {
    if (!delta) return;
    reasoning += delta;
    options.onReasoningDelta?.(delta);
  };

  const emitContent = (delta: string): void => {
    if (!delta) return;
    content += delta;
    options.onContentDelta?.(delta);
  };

  const thinkSplitter = createThinkStreamSplitter(emitReasoning, emitContent);

  const responseContentType = (res.headers.get('content-type') ?? '').toLowerCase();
  if (responseContentType.includes('application/json')) {
    try {
      const json = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            reasoning_content?: string | null;
            reasoning?: string | null;
          };
        }>;
        usage?: Record<string, unknown>;
      };
      const msg = json.choices?.[0]?.message;
      const rText =
        typeof msg?.reasoning_content === 'string' && msg.reasoning_content.length > 0
          ? msg.reasoning_content
          : typeof msg?.reasoning === 'string' && msg.reasoning.length > 0
            ? msg.reasoning
            : null;
      if (rText) emitReasoning(rText);
      if (typeof msg?.content === 'string' && msg.content.length > 0) {
        thinkSplitter.push(msg.content);
        thinkSplitter.flush();
      }
      usage = json.usage ?? null;
    } catch (err) {
      if (isAbortError(err, options.signal)) {
        return makeFailure(null, true, { content, reasoning });
      }
      return makeFailure(
        `Failed to parse JSON response: ${err instanceof Error ? err.message : String(err)}`,
        false,
        { content, reasoning },
      );
    }
    return {
      ok: true,
      aborted: false,
      apiBaseUrl,
      modelRequested: effectiveModel,
      content,
      reasoning,
      receiptId,
      signature,
      keyId,
      modelServed,
      upstreamProvider,
      zdrEnforced,
      neverStopActive,
      cacheStatus,
      failoverCount,
      redactedCount,
      webSources,
      webCitations,
      toolSafety,
      silentSwap,
      receiptPersisted,
      latencyMs: Math.max(0, Date.now() - startedAt),
      usage,
      error: null,
    };
  }

  const rawBody = res.body;
  if (!rawBody) {
    return {
      ok: true,
      aborted: false,
      apiBaseUrl,
      modelRequested: effectiveModel,
      content,
      reasoning,
      receiptId,
      signature,
      keyId,
      modelServed,
      upstreamProvider,
      zdrEnforced,
      neverStopActive,
      cacheStatus,
      failoverCount,
      redactedCount,
      webSources,
      webCitations,
      toolSafety,
      silentSwap,
      receiptPersisted,
      latencyMs: Math.max(0, Date.now() - startedAt),
      usage,
      error: null,
    };
  }

  const applyTrailer = (rawJson: string): void => {
    try {
      const parsed: unknown = JSON.parse(rawJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      const trailer = parsed as Record<string, unknown>;
      if (typeof trailer.id === 'string' && trailer.id.trim()) {
        receiptId = trailer.id.trim();
      }
      if (typeof trailer.sig === 'string' && trailer.sig.trim()) {
        signature = trailer.sig.trim();
      }
      if (typeof trailer.kid === 'string' && trailer.kid.trim()) {
        keyId = trailer.kid.trim();
      }
      if (typeof trailer.toolCallSafety === 'string' && trailer.toolCallSafety.trim()) {
        toolSafety = trailer.toolCallSafety.trim();
      }
      if (typeof trailer.silentSwap === 'boolean') {
        silentSwap = trailer.silentSwap;
      }
      if (typeof trailer.persisted === 'boolean') {
        receiptPersisted = trailer.persisted;
      }
      if (
        (!modelServed || !modelServed.trim()) &&
        typeof trailer.upstreamModel === 'string' &&
        trailer.upstreamModel.trim()
      ) {
        modelServed = trailer.upstreamModel.trim();
      }
    } catch {
      // Ignore malformed receipt trailer
    }
  };

  let dataLines: string[] = [];
  const flushEvent = (): boolean => {
    if (dataLines.length === 0) return false;
    const payload = dataLines.join('\n').trim();
    dataLines = [];
    if (!payload) return false;
    if (payload === '[DONE]') return true;

    let parsed: Record<string, unknown>;
    try {
      const raw: unknown = JSON.parse(payload);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
      parsed = raw as Record<string, unknown>;
    } catch {
      return false;
    }

    const errMsg = extractMidStreamError(parsed);
    if (errMsg !== null) {
      streamError = errMsg;
      return false;
    }

    if (streamError !== null) {
      return false;
    }

    if (parsed.usage && typeof parsed.usage === 'object' && !Array.isArray(parsed.usage)) {
      usage = parsed.usage as Record<string, unknown>;
    }

    const choices = Array.isArray(parsed.choices)
      ? (parsed.choices as Array<Record<string, unknown>>)
      : [];
    const choice = choices[0];
    const delta =
      choice?.delta && typeof choice.delta === 'object'
        ? (choice.delta as Record<string, unknown>)
        : undefined;
    if (!delta) return false;

    const reasoningDelta =
      typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0
        ? delta.reasoning_content
        : typeof delta.reasoning === 'string' && delta.reasoning.length > 0
          ? delta.reasoning
          : null;
    if (reasoningDelta !== null) {
      emitReasoning(reasoningDelta);
    }

    if (typeof delta.content === 'string' && delta.content.length > 0) {
      thinkSplitter.push(delta.content);
    }

    return false;
  };

  const handleLine = (rawLine: string): boolean => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') {
      return flushEvent();
    }
    if (line.startsWith(RECEIPT_TRAILER_PREFIX)) {
      applyTrailer(line.slice(RECEIPT_TRAILER_PREFIX.length).trim());
      return false;
    }
    if (line.startsWith(':')) {
      return false;
    }
    if (line.startsWith('data:')) {
      const rawData = line.slice(5);
      dataLines.push(rawData.startsWith(' ') ? rawData.slice(1) : rawData);
    }
    return false;
  };

  const reader = rawBody.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let aborted = false;

  const onAbort = (): void => {
    aborted = true;
    void reader.cancel().catch(() => {});
  };
  if (options.signal) {
    if (options.signal.aborted) {
      onAbort();
    } else {
      options.signal.addEventListener('abort', onAbort, { once: true });
    }
  }

  try {
    let doneSeen = false;
    while (!aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let nl = buffer.indexOf('\n');
      while (nl !== -1) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        if (handleLine(line)) {
          doneSeen = true;
          break;
        }
        nl = buffer.indexOf('\n');
      }
      if (doneSeen) break;
    }

    if (!aborted && !doneSeen) {
      buffer += decoder.decode();
      if (buffer.length > 0) {
        for (const line of buffer.split(/\r?\n/)) {
          if (handleLine(line)) break;
        }
      }
      flushEvent();
    }
  } catch (err) {
    if (isAbortError(err, options.signal) || aborted) {
      aborted = true;
    } else {
      streamError = `Stream interrupted: ${err instanceof Error ? err.message : String(err)}`;
    }
  } finally {
    thinkSplitter.flush();
    if (options.signal) {
      options.signal.removeEventListener('abort', onAbort);
    }
    try {
      await reader.cancel();
    } catch {
      // Reader already closed
    }
    reader.releaseLock();
  }

  const latencyMs = Math.max(0, Date.now() - startedAt);
  if (aborted) {
    return makeFailure(null, true, {
      content,
      reasoning,
      receiptId,
      signature,
      keyId,
      modelServed,
      upstreamProvider,
      zdrEnforced,
      neverStopActive,
      cacheStatus,
      failoverCount,
      redactedCount,
      webSources,
      webCitations,
      toolSafety,
      silentSwap,
      receiptPersisted,
      latencyMs,
      usage,
    });
  }

  if (streamError !== null) {
    return makeFailure(streamError, false, {
      content,
      reasoning,
      receiptId,
      signature,
      keyId,
      modelServed,
      upstreamProvider,
      zdrEnforced,
      neverStopActive,
      cacheStatus,
      failoverCount,
      redactedCount,
      webSources,
      webCitations,
      toolSafety,
      silentSwap,
      receiptPersisted,
      latencyMs,
      usage,
    });
  }

  return {
    ok: true,
    aborted: false,
    apiBaseUrl,
    modelRequested: effectiveModel,
    content,
    reasoning,
    receiptId,
    signature,
    keyId,
    modelServed,
    upstreamProvider,
    zdrEnforced,
    neverStopActive,
    cacheStatus,
    failoverCount,
    redactedCount,
    webSources,
    webCitations,
    toolSafety,
    silentSwap,
    receiptPersisted,
    latencyMs,
    usage,
    error: null,
  };
}

export function formatChatCitations(
  citations: readonly ChatWebCitation[],
  noColor?: boolean,
): string {
  if (citations.length === 0) return '';
  const s = createStyler(noColor);
  const lines = [s.dim('Sources:')];
  for (let i = 0; i < citations.length; i++) {
    const c = citations[i]!;
    const label = c.title || c.url;
    const rawSource = c.source?.trim() ?? '';
    const cleanSource =
      rawSource && rawSource.length <= 64 && !/\s/.test(rawSource)
        ? rawSource
        : deriveCitationSource(c.url);
    const sourceSuffix = cleanSource ? s.dim(` (${cleanSource})`) : '';
    lines.push(`  ${s.emerald(`[${i + 1}]`)} ${label} — ${c.url}${sourceSuffix}`);
  }
  return lines.join('\n');
}

export function formatChatTurnFooter(
  result: StreamChatTurnResult,
  noColor?: boolean,
): string {
  const s = createStyler(noColor);
  const parts: string[] = [];

  if (result.signature) {
    parts.push(s.emerald('✓ Ed25519'));
  } else if (result.receiptId) {
    parts.push(s.dim('○ receipt'));
  }
  if (result.receiptId) {
    parts.push(result.receiptId);
  }
  if (result.modelServed && result.upstreamProvider) {
    parts.push(`${result.modelServed} via ${result.upstreamProvider}`);
  } else if (result.modelServed) {
    parts.push(result.modelServed);
  } else if (result.upstreamProvider) {
    parts.push(result.upstreamProvider);
  }
  if (result.zdrEnforced) {
    parts.push(s.emerald('ZDR'));
  }
  if (result.neverStopActive) {
    parts.push('never-stop');
  }
  if (result.cacheStatus) {
    parts.push(`cache:${result.cacheStatus}`);
  }
  if (result.failoverCount > 0) {
    parts.push(`failovers:${result.failoverCount}`);
  }
  if (result.redactedCount > 0) {
    parts.push(`redacted:${result.redactedCount}`);
  }
  if (result.webCitations.length > 0) {
    parts.push(`sources:${result.webCitations.length}`);
  } else if (result.webSources && result.webSources !== '0') {
    parts.push(`sources:${result.webSources}`);
  }
  if (result.silentSwap) {
    parts.push(s.red('SWAP-DETECTED'));
  }
  parts.push(`${result.latencyMs}ms`);

  return s.dim(parts.join(' · '));
}

export function formatChatResult(result: ChatResult, noColor?: boolean): string {
  const s = createStyler(noColor);
  if (!result.ok) {
    return `${s.failBadge('ERROR')} ${result.error ?? 'Chat completion failed.'}`;
  }

  const metaParts: string[] = [];
  if (result.signature) metaParts.push('✓ Ed25519');
  if (result.modelServed) metaParts.push(`model=${result.modelServed}`);
  if (result.upstreamProvider) metaParts.push(`provider=${result.upstreamProvider}`);
  if (result.receiptId) metaParts.push(`receipt=${result.receiptId}`);
  if (result.redactedCount > 0) metaParts.push(`redacted=${result.redactedCount}`);
  if (result.webCitations.length > 0) {
    metaParts.push(`sources=${result.webCitations.length}`);
  } else if (result.webSources) {
    metaParts.push(`sources=${result.webSources}`);
  }

  const lines = [result.content];
  if (result.webCitations.length > 0) {
    lines.push('');
    lines.push(formatChatCitations(result.webCitations, noColor));
  }
  if (metaParts.length > 0) {
    lines.push(formatDivider(s));
    lines.push(s.dim(metaParts.join(' · ')));
  }
  return lines.join('\n');
}
