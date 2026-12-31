// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto';
import {
  DEFAULT_V30_RECEIPT_TTL_SECONDS,
  generateReceiptId,
  signReceipt,
  WIRESEAL_HEADERS,
  type PrivacyPolicy,
  type ProofTier,
  type QuotaSource,
  type ReceiptStore,
  type RouteComplexityTier,
  type ToolCallSafety,
  type WiresealReceipt,
  type WiresealReceiptPayload,
} from '@wireseal/shared';
import type { AnalyticsEngineDatasetLike, GatewayBindings } from '../env.js';
import type { EdgeCacheHeaderStatus } from './edge-cache.js';
import { recordLiveProviderObservation } from './live-telemetry.js';
import {
  broadcastObservabilityEvents,
  type GenAiOperationName,
  type ObservabilityEventType,
} from './observability-broadcast.js';
import { cancelSseReader, hasUsefulOpenAiDelta, sseFields } from './openai-sse.js';
import type { AuthenticatedPrincipal } from './auth.js';
import { releaseQuotaLease, type QuotaRateLimitInfo, type ReleaseQuotaInput } from './quota-do.js';
import type { RoutedExecutionResult } from './router.js';
import { getSigningKeyMaterial } from './signing.js';
import { IncrementalSseFrameSplitter, type SseFrameChunk } from './sse-frame-splitter.js';
import type { StructuredOutputHeaderStatus } from './structured-output.js';
import { extractCachedReadTokens, isTokenCount, type CompatFallback } from './upstreams/types.js';

const HEADER_WIRESEAL_FAILOVER_COUNT = WIRESEAL_HEADERS.FAILOVER_COUNT;
const HEADER_WIRESEAL_ATTEMPTED_PROVIDERS = WIRESEAL_HEADERS.ATTEMPTED_PROVIDERS;
const HEADER_WIRESEAL_ZDR_ENFORCED = WIRESEAL_HEADERS.ZDR_ENFORCED;
const HEADER_WIRESEAL_TOOL_SAFETY = WIRESEAL_HEADERS.TOOL_SAFETY;
export const HEADER_WIRESEAL_SILENT_SWAP = WIRESEAL_HEADERS.SILENT_SWAP;
export const HEADER_WIRESEAL_MAPPED_FROM = WIRESEAL_HEADERS.MAPPED_FROM;
export const HEADER_WIRESEAL_COMPAT_FALLBACK = 'X-Wireseal-Compat-Fallback';

export function buildCompatFallbackHeaders(fallbacks?: readonly CompatFallback[]): Record<string, string> {
  return fallbacks?.length ? { [HEADER_WIRESEAL_COMPAT_FALLBACK]: fallbacks.join(', ') } : {};
}

export interface ReceiptHeaderInput {
  readonly receiptId: string;
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly upstreamProvider: string;
  readonly upstreamRequestId: string | null;
  readonly proofTier: ProofTier;
  readonly quotaSource: QuotaSource;
  readonly failoverCount?: number;
  readonly failoverReason?: string;
  readonly attemptedProviders?: readonly string[];
  readonly zdrEnforced?: boolean;
  readonly toolCallSafety?: ToolCallSafety | 'streaming';
  readonly silentSwapDetected?: boolean;
  readonly mappedFrom?: string;
  readonly routeTier?: RouteComplexityTier;
  readonly routeReason?: string;
  readonly queuedMs?: number;
  readonly hedgeDelayMs?: number;
  readonly neverStopActive?: boolean;
  /** V5.0 power-feature response headers */
  readonly cacheStatus?: EdgeCacheHeaderStatus;
  readonly cacheReadTokens?: number;
  readonly redactedCount?: number;
  readonly compactedChars?: number;
  readonly compactedRatio?: number;
  readonly webSearchActive?: boolean;
  readonly webSearchSources?: number;
  readonly webSearchCitations?: string;
  readonly structuredOutput?: StructuredOutputHeaderStatus;
  readonly compatFallbacks?: readonly CompatFallback[];
  readonly receiptPersisted?: boolean;
  readonly persistence?: ReceiptPersistence;
  readonly rateLimit?: QuotaRateLimitInfo | null;
  /** Emitted ONLY on stream === false. Must be omitted on stream === true. */
  readonly signature?: string;
}

export function buildWiresealHeaders(input: ReceiptHeaderInput): Record<string, string> {
  const headers: Record<string, string> = {
    [WIRESEAL_HEADERS.RECEIPT_ID]: input.receiptId,
    [WIRESEAL_HEADERS.MODEL_REQUESTED]: input.modelRequested,
    [WIRESEAL_HEADERS.MODEL_SERVED]: input.modelServed,
    [WIRESEAL_HEADERS.UPSTREAM_PROVIDER]: input.upstreamProvider,
    [WIRESEAL_HEADERS.UPSTREAM_REQUEST_ID]: input.upstreamRequestId ?? 'none',
    [WIRESEAL_HEADERS.PROOF_TIER]: input.proofTier,
    [WIRESEAL_HEADERS.QUOTA_SOURCE]: input.quotaSource,
    [HEADER_WIRESEAL_FAILOVER_COUNT]: String(input.failoverCount ?? 0),
    [HEADER_WIRESEAL_ATTEMPTED_PROVIDERS]:
      input.attemptedProviders && input.attemptedProviders.length > 0
        ? input.attemptedProviders.join(',')
        : input.upstreamProvider,
    [HEADER_WIRESEAL_ZDR_ENFORCED]: input.zdrEnforced ? 'true' : 'false',
    [HEADER_WIRESEAL_TOOL_SAFETY]: input.toolCallSafety ?? 'no-tools',
    ...buildCompatFallbackHeaders(input.compatFallbacks),
  };
  if (input.silentSwapDetected !== undefined) {
    headers[HEADER_WIRESEAL_SILENT_SWAP] = input.silentSwapDetected ? 'true' : 'false';
  }
  if (input.mappedFrom) {
    headers[HEADER_WIRESEAL_MAPPED_FROM] = input.mappedFrom;
  }
  if (input.routeTier) {
    headers[WIRESEAL_HEADERS.ROUTE_TIER] = input.routeTier;
  }
  if (input.routeReason) {
    headers[WIRESEAL_HEADERS.ROUTE_REASON] = input.routeReason;
  }
  if (typeof input.queuedMs === 'number' && input.queuedMs > 0) {
    headers[WIRESEAL_HEADERS.QUEUED_MS] = String(Math.round(input.queuedMs));
  }
  if (input.hedgeDelayMs !== undefined) {
    headers[WIRESEAL_HEADERS.HEDGED] = 'true';
    headers[WIRESEAL_HEADERS.HEDGE_DELAY_MS] = String(input.hedgeDelayMs);
  }
  if (input.failoverReason && (input.failoverCount ?? 0) > 0) {
    headers[WIRESEAL_HEADERS.FAILOVER_REASON] = input.failoverReason;
  }
  if (input.neverStopActive) {
    headers[WIRESEAL_HEADERS.NEVER_STOP_ACTIVE] = 'true';
  }
  if (input.cacheStatus) {
    headers[WIRESEAL_HEADERS.CACHE] = input.cacheStatus;
  }
  if (typeof input.cacheReadTokens === 'number' && input.cacheReadTokens > 0) {
    headers[WIRESEAL_HEADERS.CACHE_READ_TOKENS] = String(Math.floor(input.cacheReadTokens));
  }
  if (typeof input.redactedCount === 'number' && input.redactedCount >= 0) {
    headers[WIRESEAL_HEADERS.REDACTED_COUNT] = String(Math.floor(input.redactedCount));
  }
  if (typeof input.compactedChars === 'number' && input.compactedChars >= 0) {
    headers[WIRESEAL_HEADERS.COMPACTED_CHARS] = String(Math.floor(input.compactedChars));
  }
  if (typeof input.compactedRatio === 'number' && Number.isFinite(input.compactedRatio)) {
    headers[WIRESEAL_HEADERS.COMPACTED_RATIO] = String(input.compactedRatio);
  }
  if (input.webSearchActive) {
    headers[WIRESEAL_HEADERS.WEB_SEARCH] = 'active';
    headers[WIRESEAL_HEADERS.WEB_SOURCES] = String(Math.max(0, Math.floor(input.webSearchSources ?? 0)));
    if (input.webSearchCitations) {
      headers[WIRESEAL_HEADERS.WEB_CITATIONS] = input.webSearchCitations;
    }
  }
  if (input.structuredOutput) {
    headers[WIRESEAL_HEADERS.STRUCTURED_OUTPUT] = input.structuredOutput;
  }
  if (input.persistence) {
    headers[WIRESEAL_HEADERS.RECEIPT_PERSISTENCE] = input.persistence;
    headers[WIRESEAL_HEADERS.RECEIPT_PERSISTED] = String(input.persistence === 'confirmed');
  } else if (input.receiptPersisted !== undefined) {
    headers[WIRESEAL_HEADERS.RECEIPT_PERSISTED] = input.receiptPersisted ? 'true' : 'false';
  }
  if (input.rateLimit) {
    headers['RateLimit-Policy'] = input.rateLimit.policy;
    headers['RateLimit-Limit'] = String(Math.max(0, Math.floor(input.rateLimit.limit)));
    headers['RateLimit-Remaining'] = String(Math.max(0, Math.floor(input.rateLimit.remaining)));
    headers['RateLimit-Reset'] = String(Math.max(1, Math.ceil(input.rateLimit.resetSeconds)));
  }
  if (input.signature) {
    headers[WIRESEAL_HEADERS.SIGNATURE] = input.signature;
  }
  return headers;
}

export interface StreamReceiptTelemetry {
  readonly finishReasons: readonly string[];
  readonly responseSha256: string;
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly cachedTokens: number;
  readonly ttftMs: number | null;
  readonly latencyMs: number;
  readonly bytesStreamed: number;
  readonly aborted?: boolean;
  readonly signedReceipt?: WiresealReceipt;
}

export interface ReceiptStreamHandle {
  readonly readable: ReadableStream<Uint8Array>;
  readonly telemetryPromise: Promise<StreamReceiptTelemetry>;
}

export interface StreamTrailerReceiptContext {
  readonly cachedTokens: number;
  readonly responseSha256: string;
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly ttftMs: number | null;
  readonly latencyMs: number;
  readonly bytesStreamed: number;
}

/**
 * Strips the Wireseal SSE receipt comment trailer line (`: wireseal-receipt {...}\n\n`)
 * so verifiers can reproduce the exact SHA-256 response digest over emitted SSE bytes.
 * @internal Receipt replay helper for stream fixtures.
 */
export function stripWiresealReceiptTrailer(sseText: string): string {
  return sseText.replace(/: wireseal-receipt \{[^\n]*\}\r?\n\r?\n/g, '');
}

/**
 * Zero-copy SSE hashing & receipt-trailer stream:
 * - Emits every content frame immediately (real-time TTFT, zero full-body buffering).
 * - Computes incremental SHA-256 over exact emitted SSE frames (excluding the trailer comment itself).
 * - Right before `data: [DONE]` (or Anthropic `event: message_stop`), calls `signFinalReceipt`
 *   and injects `: wireseal-receipt {"id":"...","kid":"...","sig":"...","sha256":"...","toolCallSafety":"..."}\n\n`.
 */
const FINISH_REASON_NON_NULL_RE = /"finish_reason"\s*:\s*"/;
const USAGE_OBJECT_RE = /"usage"\s*:\s*\{/;

export function createReceiptHashingStream(options: {
  readonly source: ReadableStream<Uint8Array>;
  readonly signal?: AbortSignal;
  readonly startedAtMs: number;
  /** Start timestamp of the winning upstream attempt so TTFT excludes prior failed hops. */
  readonly attemptStartedAtMs?: number;
  readonly now: () => number;
  readonly streamProtocol?: 'openai' | 'anthropic' | 'openai-responses';
  readonly willPersistReceipt?: boolean;
  readonly persistFinalReceipt?: (receipt: WiresealReceipt) => Promise<ReceiptPersistence>;
  readonly signFinalReceipt?: (
    telemetry: StreamTrailerReceiptContext,
  ) => Promise<WiresealReceipt | null>;
}): ReceiptStreamHandle {
  const hash = createHash('sha256');
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const protocol = options.streamProtocol ?? 'openai';
  const ttftOriginMs = options.attemptStartedAtMs ?? options.startedAtMs;

  const frameSplitter = new IncrementalSseFrameSplitter();
  let ttftMs: number | null = null;
  let promptTokens: number | null = null;
  let completionTokens: number | null = null;
  let cachedTokens = 0;
  const finishReasons: string[] = [];
  let bytesStreamed = 0;
  let trailerEmitted = false;
  let finalSignedReceipt: WiresealReceipt | undefined;

  let resolveTelemetry!: (value: StreamReceiptTelemetry) => void;
  let rejectTelemetry!: (err: unknown) => void;
  const telemetryPromise = new Promise<StreamReceiptTelemetry>((resolve, reject) => {
    resolveTelemetry = resolve;
    rejectTelemetry = reject;
  });

  function recordUsage(usage: unknown): void {
    if (!usage || typeof usage !== 'object') return;
    const u = usage as Record<string, unknown>;
    // Match normalizeOpenAiUsage precedence. Zero placeholders never erase an earlier count.
    const prompt = isTokenCount(u.prompt_tokens) ? u.prompt_tokens : u.input_tokens;
    const completion = isTokenCount(u.completion_tokens) ? u.completion_tokens : u.output_tokens;
    if (isTokenCount(prompt) && prompt > 0) promptTokens = prompt;
    if (isTokenCount(completion) && completion > 0) completionTokens = completion;
    cachedTokens = Math.max(cachedTokens, extractCachedReadTokens(u));
  }

  function parseSseFrame(frameText: string, forceJson: boolean): {
    readonly event: string;
    readonly data: string;
    readonly parsed: Record<string, unknown> | null;
  } {
    const { event, dataLines } = sseFields(frameText);
    const data = dataLines.length === 1 ? dataLines[0]!.trim() : dataLines.join('\n').trim();
    if (!data || data === '[DONE]') {
      return { event, data, parsed: null };
    }
    const needsJson = forceJson ||
      FINISH_REASON_NON_NULL_RE.test(data) ||
      data.includes('"stop_reason"') ||
      data.includes('response.completed') ||
      data.includes('response.incomplete') ||
      USAGE_OBJECT_RE.test(data) ||
      data.includes('\\u') ||
      data.includes('\\U');
    if (!needsJson) {
      return { event, data, parsed: null };
    }
    try {
      const decoded = JSON.parse(data) as unknown;
      if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
        return { event, data, parsed: decoded as Record<string, unknown> };
      }
    } catch {
      // Ignore non-JSON SSE frames.
    }
    return { event, data, parsed: null };
  }

  function hasUsefulStreamDelta(event: string, parsed: Record<string, unknown> | null): boolean {
    if (!parsed) return false;

    if (protocol === 'anthropic') {
      if (event === 'content_block_delta') {
        const delta = parsed.delta as Record<string, unknown> | undefined;
        if (!delta) return false;
        return (
          (typeof delta.text === 'string' && delta.text.length > 0) ||
          (typeof delta.thinking === 'string' && delta.thinking.length > 0) ||
          (typeof delta.partial_json === 'string' && delta.partial_json.length > 0)
        );
      }
      if (event === 'content_block_start') {
        const block = parsed.content_block as Record<string, unknown> | undefined;
        return block?.type === 'tool_use';
      }
      return false;
    }

    if (protocol === 'openai-responses') {
      const type = parsed.type;
      if (
        type === 'response.output_text.delta' ||
        type === 'response.function_call_arguments.delta' ||
        type === 'response.reasoning_summary_text.delta' ||
        type === 'response.reasoning_text.delta'
      ) {
        return typeof parsed.delta === 'string' && parsed.delta.length > 0;
      }
      if (type === 'response.output_item.added') {
        const item = parsed.item as Record<string, unknown> | undefined;
        return item?.type === 'function_call';
      }
      return false;
    }

    return hasUsefulOpenAiDelta(parsed.choices);
  }

  function inspectSseFrame(event: string, data: string, parsed: Record<string, unknown> | null): boolean {
    if (parsed) {
      recordUsage(parsed.usage);
      if (Array.isArray(parsed.choices)) {
        for (const choice of parsed.choices) {
          if (typeof choice?.finish_reason === 'string') finishReasons.push(choice.finish_reason);
        }
      }
      const delta = parsed.delta as { stop_reason?: unknown } | undefined;
      if (typeof delta?.stop_reason === 'string') finishReasons.push(delta.stop_reason);
      if (parsed.type === 'response.completed') {
        const response = parsed.response as { output?: Array<{ type?: string }>; usage?: unknown } | undefined;
        finishReasons.push(response?.output?.some?.((item) =>
          item.type === 'function_call') ? 'tool_calls' : 'stop');
        recordUsage(response?.usage);
      } else if (parsed.type === 'response.incomplete') {
        const response = parsed.response as { incomplete_details?: { reason?: string }; usage?: unknown } | undefined;
        finishReasons.push(response?.incomplete_details?.reason ?? 'incomplete');
        recordUsage(response?.usage);
      } else if (parsed.type === 'message_start') {
        const message = parsed.message as { usage?: unknown } | undefined;
        recordUsage(message?.usage);
      }
    }
    return protocol === 'anthropic'
      ? event === 'message_stop' || event === 'error'
      : data === '[DONE]';
  }

  let settled = false;
  let finalizedHashHex: string | null = null;

  function computeHashOnce(): string {
    if (finalizedHashHex === null) {
      finalizedHashHex = hash.digest('hex');
    }
    return finalizedHashHex;
  }

  async function buildTrailerAndSign(): Promise<string | null> {
    if (trailerEmitted || !options.signFinalReceipt) return null;
    trailerEmitted = true;
    const responseSha256 = computeHashOnce();
    const latencyMs = Math.max(0, options.now() - options.startedAtMs);
    const signed = await options.signFinalReceipt({
      responseSha256,
      cachedTokens,
      promptTokens,
      completionTokens,
      ttftMs,
      latencyMs,
      bytesStreamed,
    });
    if (!signed || cancelled) return null;
    finalSignedReceipt = signed;
    const persistence = options.persistFinalReceipt
      ? await options.persistFinalReceipt(signed)
      : options.willPersistReceipt ? 'pending' : 'skipped';
    const summary = JSON.stringify({
      id: signed.receiptId,
      kid: signed.keyId,
      sig: signed.signature,
      sha256: signed.responseSha256,
      toolCallSafety: signed.toolCallSafety ?? 'no-tools',
      silentSwap: signed.silentSwapDetected ?? false,
      ...(signed.upstreamModelReturned ? { upstreamModel: signed.upstreamModelReturned } : {}),
      persistence,
      persisted: persistence === 'confirmed',
    });
    return `: wireseal-receipt ${summary}\n\n`;
  }

  function settleTelemetry(aborted = false): void {
    if (settled) return;
    settled = true;
    detachSignal();
    const responseSha256 = computeHashOnce();
    const latencyMs = Math.max(0, options.now() - options.startedAtMs);
    resolveTelemetry({
      finishReasons,
      responseSha256,
      promptTokens,
      completionTokens,
      cachedTokens,
      ttftMs,
      latencyMs,
      bytesStreamed,
      ...(aborted ? { aborted: true } : {}),
      ...(!aborted && finalSignedReceipt ? { signedReceipt: finalSignedReceipt } : {}),
    });
  }

  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let cancelled = false;
  let finished = false;
  let onAbort: (() => void) | undefined;

  function detachSignal(): void {
    if (onAbort) options.signal?.removeEventListener('abort', onAbort);
    onAbort = undefined;
  }

  function cancelReader(reason?: unknown): void {
    const active = reader;
    reader = null;
    if (active) cancelSseReader(active, reason);
  }

  function cancelSource(reason?: unknown): void {
    if (settled) return;
    cancelled = true;
    finished = true;
    settleTelemetry(true);
    cancelReader(reason);
  }

  function hashBytes(text: string): Uint8Array {
    const bytes = encoder.encode(text);
    bytesStreamed += bytes.byteLength;
    hash.update(bytes);
    return bytes;
  }

  async function emitFrames(
    frames: SseFrameChunk[],
    controller: ReadableStreamDefaultController<Uint8Array>,
  ): Promise<void> {
    // Coalesce only events already in this read. Never hold a delta across
    // reads or behind the terminal signing/persistence round trip.
    let batch = '';
    for (const { frame, delimiter } of frames) {
      const { event, data, parsed } = parseSseFrame(frame, ttftMs === null);
      if (ttftMs === null && hasUsefulStreamDelta(event, parsed)) {
        ttftMs = Math.max(0, options.now() - ttftOriginMs);
      }
      if (inspectSseFrame(event, data, parsed)) {
        if (batch) controller.enqueue(hashBytes(batch));
        finished = true;
        const terminal = hashBytes(frame + delimiter);
        const trailer = await buildTrailerAndSign();
        if (cancelled) return;
        if (trailer) controller.enqueue(encoder.encode(trailer));
        controller.enqueue(terminal);
        return;
      }
      batch += frame + delimiter;
      if (batch.length >= 16_384) {
        controller.enqueue(hashBytes(batch));
        batch = '';
      }
    }
    if (batch) controller.enqueue(hashBytes(batch));
  }

  // Demand-driven pull() backpressure so slow downstream consumers naturally throttle upstream reads
  const guardedReadable = new ReadableStream<Uint8Array>({
    start(controller) {
      reader = options.source.getReader();
      // The request can disconnect without the runtime calling readable.cancel().
      if (options.signal) {
        onAbort = () => {
          const error = new DOMException('Client disconnected.', 'AbortError');
          cancelSource(error);
          controller.error(error);
        };
        if (options.signal.aborted) onAbort();
        else options.signal.addEventListener('abort', onAbort, { once: true });
      }
    },
    async pull(controller) {
      if (cancelled || finished) return;
      if (!reader) return;
      try {
        while (!cancelled && !finished) {
          const { done, value } = await reader.read();
          if (cancelled) return;
          if (done) {
            finished = true;
            const tail = frameSplitter.flush() + decoder.decode();
            if (tail.length > 0 && !cancelled) {
              await emitFrames([{ frame: tail, delimiter: '' }], controller);
            }
            if (!cancelled && !trailerEmitted && options.signFinalReceipt) {
              const trailer = await buildTrailerAndSign();
              if (!cancelled && trailer) {
                controller.enqueue(encoder.encode(trailer));
              }
            }
            settleTelemetry();
            const activeReader = reader;
            reader = null;
            try {
              activeReader?.releaseLock();
            } catch {
              // ignore if already released
            }
            if (!cancelled) {
              controller.close();
            }
            return;
          }

          if (value && value.byteLength > 0) {
            const frames = frameSplitter.push(decoder.decode(value, { stream: true }));
            if (!frames.length) continue;
            await emitFrames(frames, controller);
            if (cancelled) return;
            if (finished) {
              settleTelemetry();
              cancelReader();
              controller.close();
            }
            return;
          }
        }
      } catch (err) {
        finished = true;
        cancelReader(err);
        if (cancelled) {
          settleTelemetry(true);
        } else {
          if (!settled) {
            settled = true;
            detachSignal();
            rejectTelemetry(err);
          }
          controller.error(err);
        }
      }
    },
    cancel: cancelSource,
  });

  return { readable: guardedReadable, telemetryPromise };
}

export interface CreateSignedReceiptInput {
  readonly env: GatewayBindings;
  readonly receiptId?: string;
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly upstreamProvider: string;
  readonly upstreamRequestId: string | null;
  readonly proofTier: ProofTier;
  readonly quotaSource: QuotaSource;
  readonly stream: boolean;
  readonly requestSha256: string;
  readonly responseSha256: string;
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly ttftMs: number | null;
  readonly latencyMs: number | null;
  readonly issuedAtIso?: string;
  /** V3.0 verified safe-egress & OmniRoute attestation fields */
  readonly upstreamOrigin?: string;
  readonly upstreamModelRequested?: string;
  readonly upstreamModelReturned?: string | null;
  readonly silentSwapDetected?: boolean;
  readonly toolCallSafety?: ToolCallSafety;
  readonly zdrEnforced?: boolean;
  readonly privacyPolicy?: PrivacyPolicy;
  readonly failoverCount?: number;
  readonly failoverReason?: string;
  readonly attemptedProviders?: readonly string[];
  /** V3.2 transparent routing & custom combo attestation fields */
  readonly routeTier?: RouteComplexityTier;
  readonly routeReason?: string;
  readonly comboSlug?: string;
  /** V3.6 Never-Stop Mode attestation */
  readonly neverStopActive?: boolean;
}

export async function createSignedWiresealReceipt(
  input: CreateSignedReceiptInput,
): Promise<WiresealReceipt> {
  const signingKey = await getSigningKeyMaterial(input.env);
  const cleanOrigin = input.upstreamOrigin?.trim();
  const cleanReqModel = input.upstreamModelRequested?.trim();
  const cleanRetModel = input.upstreamModelReturned?.trim();

  const payload: WiresealReceiptPayload = {
    version: '1',
    receiptId: input.receiptId ?? generateReceiptId(),
    issuedAt: input.issuedAtIso ?? new Date().toISOString(),
    keyId: signingKey.keyId,
    modelRequested: input.modelRequested,
    modelServed: input.modelServed,
    upstreamProvider: input.upstreamProvider,
    upstreamRequestId: input.upstreamRequestId,
    proofTier: input.proofTier,
    quotaSource: input.quotaSource,
    stream: input.stream,
    requestSha256: input.requestSha256,
    responseSha256: input.responseSha256,
    promptTokens: input.promptTokens,
    completionTokens: input.completionTokens,
    ttftMs: input.ttftMs,
    latencyMs: input.latencyMs,
    ...(cleanOrigin ? { upstreamOrigin: cleanOrigin } : {}),
    ...(cleanReqModel ? { upstreamModelRequested: cleanReqModel } : {}),
    ...(cleanRetModel ? { upstreamModelReturned: cleanRetModel } : {}),
    ...(input.silentSwapDetected !== undefined
      ? { silentSwapDetected: input.silentSwapDetected }
      : {}),
    ...(input.toolCallSafety ? { toolCallSafety: input.toolCallSafety } : {}),
    ...(input.zdrEnforced !== undefined ? { zdrEnforced: input.zdrEnforced } : {}),
    ...(input.privacyPolicy ? { privacyPolicy: input.privacyPolicy } : {}),
    ...(input.failoverCount !== undefined ? { failoverCount: input.failoverCount } : {}),
    ...(input.attemptedProviders && input.attemptedProviders.length > 0
      ? { attemptedProviders: [...input.attemptedProviders] }
      : {}),
    ...(input.routeTier ? { routeTier: input.routeTier } : {}),
    ...(input.routeReason ? { routeReason: input.routeReason.slice(0, 200) } : {}),
    ...(input.comboSlug ? { comboSlug: input.comboSlug.slice(0, 64) } : {}),
    ...(input.failoverReason && (input.failoverCount ?? 0) > 0
      ? { failoverReason: input.failoverReason.slice(0, 200) }
      : {}),
    ...(input.neverStopActive ? { neverStopActive: true } : {}),
  };
  return signReceipt(payload, signingKey.privateKey);
}

/**
 * Persists a digest-only signed receipt (7-day V3.0 TTL retention for D1 Free 5GB cap safety).
 * Never persists plaintext prompts or responses!
 */
export async function persistReceiptIfRequested(options: {
  readonly shouldPersist: boolean;
  readonly receiptStore: ReceiptStore | null;
  readonly receipt: WiresealReceipt;
  readonly ttlSeconds?: number;
}): Promise<boolean> {
  if (!options.shouldPersist || !options.receiptStore) {
    return false;
  }
  await options.receiptStore.putReceipt(
    options.receipt,
    options.ttlSeconds ?? DEFAULT_V30_RECEIPT_TTL_SECONDS,
  );
  return true;
}

export type ReceiptPersistence = 'skipped' | 'pending' | 'confirmed' | 'failed';

export async function reportReceiptPersistence(options: {
  readonly headers: Headers;
  readonly receiptStore: ReceiptStore | null;
  readonly receipt: WiresealReceipt;
  readonly shouldPersist: boolean;
  readonly onBackgroundWrite: (promise: Promise<unknown>) => void;
}): Promise<ReceiptPersistence> {
  const { receipt, shouldPersist, receiptStore, headers } = options;
  const incident = receipt.silentSwapDetected || receipt.toolCallSafety === 'blocked-undeclared' ||
    receipt.toolCallSafety === 'malformed-json';
  if (!shouldPersist && !incident) return 'skipped';
  if (!receiptStore) return 'failed';
  const write = persistReceiptIfRequested({ receipt, receiptStore, shouldPersist: true })
    .catch(() => false);
  if (/^(true|1)$/i.test(headers.get(WIRESEAL_HEADERS.PERSIST_RECEIPT)?.trim() ?? '') ||
      headers.get('x-wireseal-sync-receipt') === 'true') {
    return await write ? 'confirmed' : 'failed';
  }
  options.onBackgroundWrite(write);
  return 'pending';
}

/** A disconnect after upstream work consumes quota but never produces a success receipt. */
export async function settleCancelledInference(
  env: GatewayBindings,
  principal: Pick<AuthenticatedPrincipal, 'userId' | 'apiKeyId'>,
  routed: RoutedExecutionResult,
  input: Pick<ReleaseQuotaInput, 'leaseId' | 'actualTokens' | 'upstreamRateLimit' | 'nowMs'> & {
    readonly protocol: 'openai' | 'anthropic' | 'openai-responses';
    readonly modelRequested?: string;
    readonly promptTokens: number | null;
    readonly completionTokens: number | null;
    readonly ttftMs: number | null;
    readonly latencyMs: number;
  },
): Promise<void> {
  writeUsageAnalyticsPoint(env.USAGE_AE, {
    userId: principal.userId,
    protocol: input.protocol,
    modelRequested: input.modelRequested ?? routed.requestedModelId,
    modelServed: routed.servedModelId,
    upstreamProvider: routed.candidate.route.provider,
    quotaSource: routed.candidate.quotaSource,
    stream: routed.upstream.stream,
    status: 499,
    promptTokens: input.promptTokens ?? 0,
    completionTokens: input.completionTokens ?? 0,
    ttftMs: input.ttftMs ?? 0,
    latencyMs: input.latencyMs,
    errorKind: 'client_abort',
  });
  await releaseQuotaLease(env, {
    userId: principal.userId,
    ...(principal.apiKeyId ? { apiKeyId: principal.apiKeyId } : {}),
    leaseId: input.leaseId,
    actualTokens: input.actualTokens,
    ...(input.upstreamRateLimit ? { upstreamRateLimit: input.upstreamRateLimit } : {}),
    nowMs: input.nowMs,
  }).catch(() => {});
}

export function writeUsageAnalyticsPoint(
  dataset: AnalyticsEngineDatasetLike | undefined,
  point: {
    readonly userId: string;
    readonly protocol: 'openai' | 'anthropic' | 'openai-responses';
    readonly modelRequested: string;
    readonly modelServed: string;
    readonly upstreamProvider: string;
    readonly quotaSource: QuotaSource;
    readonly stream: boolean;
    readonly status: number;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly ttftMs: number;
    readonly latencyMs: number;
    readonly errorKind?: string;
  },
): void {
  if (!dataset) return;
  try {
    dataset.writeDataPoint({
      blobs: [
        point.protocol,
        point.modelRequested,
        point.modelServed,
        point.upstreamProvider,
        point.quotaSource,
        point.stream ? 'stream' : 'sync',
        point.userId,
        point.errorKind ?? '',
      ],
      doubles: [
        point.status,
        point.promptTokens,
        point.completionTokens,
        point.ttftMs,
        point.latencyMs,
      ],
      indexes: [point.modelServed],
    });
  } catch {
    // Non-blocking telemetry must never fail inference requests
  }
}

/**
 * Unified non-blocking post-inference telemetry & observability hook:
 * 1. Writes Cloudflare Analytics Engine data point (`USAGE_AE`)
 * 2. Updates rolling live provider/model telemetry for `:fast` routing & `/v1/observatory`
 * 3. Broadcasts zero-PII traces and smart incident alerts to user-configured observability targets
 */
export function emitGatewayTelemetryAndObservability(options: {
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
  readonly receiptId?: string | null;
  readonly userId: string;
  readonly protocol: 'openai' | 'anthropic' | 'openai-responses';
  readonly operationName?: GenAiOperationName;
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly upstreamProvider: string;
  readonly quotaSource: QuotaSource;
  readonly stream: boolean;
  readonly status: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cacheReadInputTokens?: number;
  readonly finishReason?: string | null;
  readonly finishReasons?: readonly string[];
  readonly ttftMs: number;
  readonly latencyMs: number;
  readonly failoverCount?: number;
  readonly zdrEnforced?: boolean;
  readonly redactedCount?: number;
  readonly cacheStatus?: string;
  readonly silentSwapDetected?: boolean;
  readonly toolCallBlocked?: boolean;
  readonly errorKind?: string;
  readonly skipLiveObservation?: boolean;
}): Promise<void> {
  const analyticsErrorKind =
    options.errorKind ??
    (options.toolCallBlocked
      ? 'blocked_undeclared'
      : options.silentSwapDetected
        ? 'silent_swap'
        : '');
  writeUsageAnalyticsPoint(options.env.USAGE_AE, {
    userId: options.userId,
    protocol: options.protocol,
    modelRequested: options.modelRequested,
    modelServed: options.modelServed,
    upstreamProvider: options.upstreamProvider,
    quotaSource: options.quotaSource,
    stream: options.stream,
    status: options.status,
    promptTokens: options.promptTokens,
    completionTokens: options.completionTokens,
    ttftMs: options.ttftMs,
    latencyMs: options.latencyMs,
    errorKind: analyticsErrorKind,
  });

  const tasks: Promise<unknown>[] = [];
  if (!options.skipLiveObservation) {
    tasks.push(
      recordLiveProviderObservation(options.env, {
        provider: options.upstreamProvider,
        quotaSource: options.quotaSource,
        modelId: options.modelServed,
        status: options.status,
        ...(options.silentSwapDetected ? { silentSwap: true, errorCode: 'silent_swap' } : {}),
        ttftMs: options.ttftMs,
        latencyMs: options.latencyMs,
        completionTokens: options.completionTokens,
        nowMs: options.nowMs,
      }),
    );
  }

  const timestampIso = new Date(options.nowMs).toISOString();
  const baseEvent = {
    userId: options.userId,
    timestampIso,
    receiptId: options.receiptId ?? null,
    protocol: options.protocol,
    ...(options.operationName ? { operationName: options.operationName } : {}),
    modelRequested: options.modelRequested,
    modelServed: options.modelServed,
    upstreamProvider: options.upstreamProvider,
    status: options.status,
    promptTokens: options.promptTokens,
    completionTokens: options.completionTokens,
    ...(options.cacheReadInputTokens !== undefined
      ? { cacheReadInputTokens: options.cacheReadInputTokens }
      : {}),
    ...(options.finishReason !== undefined ? { finishReason: options.finishReason } : {}),
    ...(options.finishReasons !== undefined ? { finishReasons: options.finishReasons } : {}),
    ttftMs: options.ttftMs,
    latencyMs: options.latencyMs,
    failoverCount: options.failoverCount,
    zdrEnforced: options.zdrEnforced,
    redactedCount: options.redactedCount,
    cacheStatus: options.cacheStatus,
  };

  const eventsToEmit: Array<{ type: ObservabilityEventType; detail?: string }> = [
    { type: 'trace' },
  ];
  if (options.silentSwapDetected) {
    eventsToEmit.push({
      type: 'silent_swap',
      detail: `Requested ${options.modelRequested}, upstream ${options.upstreamProvider} served ${options.modelServed}.`,
    });
  }
  if (options.toolCallBlocked) {
    eventsToEmit.push({
      type: 'tool_blocked',
      detail: `Anti-StealC blocked undeclared tool call from ${options.upstreamProvider}.`,
    });
  }
  if (options.status === 429 || options.status === 402) {
    eventsToEmit.push({
      type: 'quota_exhausted',
      detail: `Provider ${options.upstreamProvider} returned HTTP ${options.status}.`,
    });
  }

  tasks.push(
    broadcastObservabilityEvents({
      env: options.env,
      fetchImpl: options.fetchImpl,
      nowMs: options.nowMs,
      events: eventsToEmit.map((ev) => ({
        ...baseEvent,
        eventType: ev.type,
        ...(ev.detail ? { detail: ev.detail } : {}),
      })),
    }),
  );

  return Promise.allSettled(tasks).then(() => undefined);
}

export const DEFAULT_RECEIPT_PERSIST_SAMPLE_RATE = 0.01;

/**
 * Parses `RECEIPT_PERSIST_SAMPLE_RATE` into a clamped `[0, 1]` sampling fraction.
 * Defaults to `0.01` (1% passive telemetry sampling) when omitted or invalid.
 */
export function parseReceiptPersistSampleRate(raw?: string): number {
  if (raw === undefined) return DEFAULT_RECEIPT_PERSIST_SAMPLE_RATE;
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_RECEIPT_PERSIST_SAMPLE_RATE;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_RECEIPT_PERSIST_SAMPLE_RATE;
  }
  return Math.max(0, Math.min(1, parsed));
}

/**
 * Fast deterministic uniform bucket in `[0, 1)` computed via 32-bit FNV-1a over `receiptId`.
 */
function deterministicReceiptSampleBucket(receiptId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < receiptId.length; i++) {
    hash ^= receiptId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) / 0x100000000;
}

/**
 * V3.5 Stateless-First Ed25519 Receipt Persistence Policy:
 * - Every response ALWAYS receives a real-time Ed25519 signature header (sync) or SSE trailer (stream).
 * - D1 persistence is reserved for:
 *   1. Security incidents (`forcePersistIncident === true`) and live-proof challenges (`isLiveProof === true`) — ALWAYS persisted.
 *   2. Explicit caller override via `X-Wireseal-Persist-Receipt: true|1` (opt-in) or `false|0` (opt-out).
 *   3. Deterministic passive telemetry sampling (`sampleRate`, default `0.01` = 1%) using FNV-1a(`receiptId`).
 */
export function shouldPersistReceiptForRequest(options: {
  readonly headers: Headers;
  readonly isPlayground: boolean;
  readonly isLiveProof: boolean;
  readonly forcePersistIncident?: boolean;
  readonly receiptId?: string;
  readonly sampleRate?: number;
}): boolean {
  if (options.forcePersistIncident || options.isLiveProof) {
    return true;
  }
  const headerVal = options.headers
    .get(WIRESEAL_HEADERS.PERSIST_RECEIPT)
    ?.trim()
    .toLowerCase();
  if (headerVal === 'false' || headerVal === '0') {
    return false;
  }
  if (headerVal === 'true' || headerVal === '1') {
    return true;
  }
  const effectiveSampleRate =
    options.sampleRate !== undefined && Number.isFinite(options.sampleRate)
      ? Math.max(0, Math.min(1, options.sampleRate))
      : DEFAULT_RECEIPT_PERSIST_SAMPLE_RATE;
  if (effectiveSampleRate <= 0) {
    return false;
  }
  if (effectiveSampleRate >= 1) {
    return true;
  }
  const bucket = options.receiptId
    ? deterministicReceiptSampleBucket(options.receiptId)
    : Math.random();
  return bucket < effectiveSampleRate;
}
