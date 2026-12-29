// SPDX-License-Identifier: AGPL-3.0-only
import type { Context } from 'hono';

/** Hard cap (8 MB) on incoming JSON inference payloads to prevent isolate OOM on 128 MB Workers. */
export const MAX_INFERENCE_BODY_BYTES = 8 * 1024 * 1024;

export type BoundedBodyReadResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: 'too_large' | 'read_error' };

export type BoundedBytesReadResult =
  | { readonly ok: true; readonly bytes: Uint8Array<ArrayBuffer> }
  | { readonly ok: false; readonly reason: 'too_large' | 'read_error' };

/**
 * Incrementally reads a `ReadableStream<Uint8Array>` with a strict byte ceiling,
 * cancelling the stream immediately on overflow to prevent Worker isolate OOM.
 */
export async function readBoundedBytesFromStream(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<BoundedBytesReadResult> {
  const reader = body.getReader();
  let totalBytes = 0;
  const chunks: Uint8Array[] = [];

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, reason: 'too_large' };
        }
        chunks.push(value);
      }
    }
    const merged = new Uint8Array(new ArrayBuffer(totalBytes));
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, bytes: merged };
  } catch {
    await reader.cancel().catch(() => {});
    return { ok: false, reason: 'read_error' };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

/**
 * Reads an incoming HTTP request body into a bounded `Uint8Array`, enforcing
 * `maxBytes` both via `Content-Length` pre-check and streaming reader cap.
 */
export async function readBoundedRequestBytes(
  c: Context,
  maxBytes: number = MAX_INFERENCE_BODY_BYTES,
): Promise<BoundedBytesReadResult> {
  const rawContentLength = c.req.header('content-length');
  if (rawContentLength) {
    const declared = Number(rawContentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, reason: 'too_large' };
    }
  }

  const body = c.req.raw.body;
  if (!body) {
    try {
      const ab = await c.req.raw.arrayBuffer();
      if (ab.byteLength > maxBytes) {
        return { ok: false, reason: 'too_large' };
      }
      const copy = new Uint8Array(new ArrayBuffer(ab.byteLength));
      copy.set(new Uint8Array(ab));
      return { ok: true, bytes: copy };
    } catch {
      return { ok: false, reason: 'read_error' };
    }
  }

  return readBoundedBytesFromStream(body, maxBytes);
}

/**
 * Reads an HTTP request body with a strict byte ceiling, rejecting oversized payloads
 * early via `Content-Length` or while streaming chunks (prevents OOM crashes).
 */
export async function readBoundedRequestText(
  c: Context,
  maxBytes: number = MAX_INFERENCE_BODY_BYTES,
): Promise<BoundedBodyReadResult> {
  const rawContentLength = c.req.header('content-length');
  if (rawContentLength) {
    const declared = Number(rawContentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, reason: 'too_large' };
    }
  }

  const body = c.req.raw.body;
  if (!body) {
    try {
      const text = await c.req.text();
      if (new TextEncoder().encode(text).byteLength > maxBytes) {
        return { ok: false, reason: 'too_large' };
      }
      return { ok: true, text };
    } catch {
      return { ok: false, reason: 'read_error' };
    }
  }

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  const parts: string[] = [];

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        const tail = decoder.decode();
        if (tail) parts.push(tail);
        break;
      }
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, reason: 'too_large' };
        }
        parts.push(decoder.decode(value, { stream: true }));
      }
    }
    return { ok: true, text: parts.join('') };
  } catch {
    return { ok: false, reason: 'read_error' };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}
