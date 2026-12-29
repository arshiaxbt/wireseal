// SPDX-License-Identifier: AGPL-3.0-only
import type { Context } from 'hono';
import { ClientAbortedError } from './upstreams/types.js';

/** Hard cap (8 MB) on incoming JSON inference payloads to prevent isolate OOM on 128 MB Workers. */
export const MAX_INFERENCE_BODY_BYTES = 8 * 1024 * 1024;

export type BoundedBodyReadResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: 'too_large' | 'read_error' };

export type BoundedBytesReadResult =
  | { readonly ok: true; readonly bytes: Uint8Array<ArrayBuffer> }
  | { readonly ok: false; readonly reason: 'too_large' | 'read_error' };

type ReadFailure = Extract<BoundedBodyReadResult, { ok: false }>;

async function readChunks(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
  consume: (chunk: Uint8Array) => void,
  signal?: AbortSignal,
): Promise<{ ok: true; size: number } | ReadFailure> {
  if (body.locked) return { ok: false, reason: 'read_error' };
  const reader = body.getReader();
  // Cancelling settles any pending read. The underlying source's cleanup
  // promise can outlive the request, so never block the caller on it.
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  let size = 0;
  try {
    if (signal?.aborted) cancel();
    while (!signal?.aborted) {
      const { done, value } = await reader.read();
      if (signal?.aborted) break;
      if (done) return { ok: true, size };
      if (!value.byteLength) continue;
      size += value.byteLength;
      if (size > maxBytes) {
        cancel();
        return { ok: false, reason: 'too_large' };
      }
      consume(value);
    }
    return { ok: false, reason: 'read_error' };
  } catch {
    cancel();
    return { ok: false, reason: 'read_error' };
  } finally {
    signal?.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

export async function readBoundedBytesFromStream(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<BoundedBytesReadResult> {
  const chunks: Uint8Array[] = [];
  const result = await readChunks(body, maxBytes, chunk => chunks.push(chunk), signal);
  if (!result.ok) return result;
  const bytes = new Uint8Array(result.size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

function checkRequest(c: Context, maxBytes: number): ReadFailure | null {
  const { body, signal } = c.req.raw;
  const declared = Number(c.req.header('content-length'));
  if (signal.aborted || (Number.isFinite(declared) && declared > maxBytes)) {
    void body?.cancel().catch(() => {});
    if (signal.aborted) throw new ClientAbortedError();
    return { ok: false, reason: 'too_large' };
  }
  return null;
}

export async function readBoundedRequestBytes(
  c: Context,
  maxBytes: number = MAX_INFERENCE_BODY_BYTES,
): Promise<BoundedBytesReadResult> {
  const failure = checkRequest(c, maxBytes);
  if (failure) return failure;
  const { body, signal } = c.req.raw;
  if (!body) return { ok: true, bytes: new Uint8Array(0) };
  const result = await readBoundedBytesFromStream(body, maxBytes, signal);
  if (signal.aborted) throw new ClientAbortedError();
  return result;
}

/** Enforce the wire byte limit while decoding split UTF-8 without a second full binary copy. */
export async function readBoundedRequestText(
  c: Context,
  maxBytes: number = MAX_INFERENCE_BODY_BYTES,
): Promise<BoundedBodyReadResult> {
  const failure = checkRequest(c, maxBytes);
  if (failure) return failure;
  const { body, signal } = c.req.raw;
  if (!body) return { ok: true, text: '' };
  const decoder = new TextDecoder();
  const parts: string[] = [];
  const result = await readChunks(body, maxBytes, chunk => {
    parts.push(decoder.decode(chunk, { stream: true }));
  }, signal);
  if (signal.aborted) throw new ClientAbortedError();
  if (!result.ok) return result;
  parts.push(decoder.decode());
  return { ok: true, text: parts.join('') };
}
