import { createHash } from 'node:crypto';
import {
  generateReceiptId,
  signReceipt,
  WIRESEAL_HEADERS,
  type ProofTier,
  type QuotaSource,
  type ReceiptStore,
  type WiresealReceipt,
  type WiresealReceiptPayload,
} from '@wireseal/shared';
import type { AnalyticsEngineDatasetLike, GatewayBindings } from '../env.js';
import { getSigningKeyMaterial } from './signing.js';

export interface ReceiptHeaderInput {
  readonly receiptId: string;
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly upstreamProvider: string;
  readonly upstreamRequestId: string | null;
  readonly proofTier: ProofTier;
  readonly quotaSource: QuotaSource;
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
  };
  if (input.signature) {
    headers[WIRESEAL_HEADERS.SIGNATURE] = input.signature;
  }
  return headers;
}

export interface StreamReceiptTelemetry {
  readonly responseSha256: string;
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly ttftMs: number | null;
  readonly latencyMs: number;
  readonly bytesStreamed: number;
}

export interface ReceiptStreamHandle {
  readonly readable: ReadableStream<Uint8Array>;
  readonly telemetryPromise: Promise<StreamReceiptTelemetry>;
}

/**
 * Zero-copy TransformStream computing incremental SHA-256 over the exact bytes
 * emitted to the client while extracting TTFT and SSE token usage without ever
 * buffering full prompt/response plaintext in memory.
 */
export function createReceiptHashingStream(options: {
  readonly source: ReadableStream<Uint8Array>;
  readonly startedAtMs: number;
  readonly now: () => number;
}): ReceiptStreamHandle {
  const hash = createHash('sha256');
  const decoder = new TextDecoder();
  let lineRemainder = '';
  let ttftMs: number | null = null;
  let promptTokens: number | null = null;
  let completionTokens: number | null = null;
  let bytesStreamed = 0;

  let resolveTelemetry!: (value: StreamReceiptTelemetry) => void;
  let rejectTelemetry!: (err: unknown) => void;
  const telemetryPromise = new Promise<StreamReceiptTelemetry>((resolve, reject) => {
    resolveTelemetry = resolve;
    rejectTelemetry = reject;
  });

  function inspectSseLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') return;

    try {
      const parsed = JSON.parse(payload) as Record<string, unknown>;

      // OpenAI SSE usage object
      if (parsed.usage && typeof parsed.usage === 'object') {
        const u = parsed.usage as Record<string, unknown>;
        if (typeof u.prompt_tokens === 'number') promptTokens = u.prompt_tokens;
        if (typeof u.completion_tokens === 'number') completionTokens = u.completion_tokens;
        if (typeof u.input_tokens === 'number') promptTokens = u.input_tokens;
        if (typeof u.output_tokens === 'number') completionTokens = u.output_tokens;
      }

      // Anthropic message_start usage
      if (parsed.type === 'message_start' && parsed.message && typeof parsed.message === 'object') {
        const msg = parsed.message as { usage?: { input_tokens?: number; output_tokens?: number } };
        if (typeof msg.usage?.input_tokens === 'number') promptTokens = msg.usage.input_tokens;
        if (typeof msg.usage?.output_tokens === 'number') {
          completionTokens = msg.usage.output_tokens;
        }
      }
    } catch {
      // Ignore partial or non-JSON SSE frames
    }
  }

  let settled = false;
  const finalize = (): void => {
    if (settled) return;
    settled = true;
    if (lineRemainder) {
      inspectSseLine(lineRemainder);
      lineRemainder = '';
    }
    const responseSha256 = hash.digest('hex');
    const latencyMs = Math.max(0, options.now() - options.startedAtMs);
    resolveTelemetry({
      responseSha256,
      promptTokens,
      completionTokens,
      ttftMs,
      latencyMs,
      bytesStreamed,
    });
  };

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      if (chunk.byteLength > 0) {
        if (ttftMs === null) {
          ttftMs = Math.max(0, options.now() - options.startedAtMs);
        }
        bytesStreamed += chunk.byteLength;
        hash.update(chunk);

        // Parse SSE metadata lines without retaining full body text
        const text = decoder.decode(chunk, { stream: true });
        lineRemainder += text;
        const lines = lineRemainder.split(/\r?\n/);
        lineRemainder = lines.pop() ?? '';
        // Guard against arbitrarily huge non-newline chunks
        if (lineRemainder.length > 65_536) {
          lineRemainder = '';
        }
        for (const line of lines) {
          inspectSseLine(line);
        }
      }
      controller.enqueue(chunk);
    },
    flush() {
      finalize();
    },
  });

  const readable = options.source.pipeThrough(transform);

  // Wrap reader cancellation so telemetryPromise always settles cleanly if client disconnects
  const guardedReadable = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = readable.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            finalize();
            controller.close();
            break;
          }
          controller.enqueue(value);
        }
      } catch (err) {
        if (!settled) {
          settled = true;
          rejectTelemetry(err);
        }
        controller.error(err);
      } finally {
        reader.releaseLock();
      }
    },
    cancel() {
      finalize();
    },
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
}

export async function createSignedWiresealReceipt(
  input: CreateSignedReceiptInput,
): Promise<WiresealReceipt> {
  const signingKey = await getSigningKeyMaterial(input.env);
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
  };
  return signReceipt(payload, signingKey.privateKey);
}

/**
 * Persists a signed receipt ONLY when explicitly opted in via `X-Wireseal-Persist-Receipt: true`,
 * anonymous Playground sessions, or Live Proof challenges.
 * Never persists plaintext prompts or responses!
 */
export async function persistReceiptIfRequested(options: {
  readonly shouldPersist: boolean;
  readonly receiptStore: ReceiptStore | null;
  readonly receipt: WiresealReceipt;
}): Promise<boolean> {
  if (!options.shouldPersist || !options.receiptStore) {
    return false;
  }
  await options.receiptStore.putReceipt(options.receipt);
  return true;
}

export function writeUsageAnalyticsPoint(
  dataset: AnalyticsEngineDatasetLike | undefined,
  point: {
    readonly protocol: 'openai' | 'anthropic';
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

export function shouldPersistReceiptForRequest(options: {
  readonly headers: Headers;
  readonly isPlayground: boolean;
  readonly isLiveProof: boolean;
}): boolean {
  const headerVal = options.headers
    .get(WIRESEAL_HEADERS.PERSIST_RECEIPT)
    ?.trim()
    .toLowerCase();
  return headerVal === 'true' || options.isPlayground || options.isLiveProof;
}
