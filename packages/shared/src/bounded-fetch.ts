// SPDX-License-Identifier: Apache-2.0

interface ReadOptions {
  readonly maxBytes: number;
  readonly signal?: AbortSignal;
  readonly startedAt?: number;
}

type ReadableBody = Pick<Response, 'body' | 'headers'>;

function discard(response: ReadableBody): void {
  // A tee or a stalled transport can keep the cancellation promise pending.
  void response.body?.cancel().catch(() => undefined);
}

function checkLimit(bytes: number, maxBytes: number): void {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || bytes > maxBytes) {
    throw new RangeError('Response exceeded the byte limit.');
  }
}

/** Measure the first nonempty bytes and cap the decoded transport stream, including chunked replies. */
export async function readBoundedText(
  response: ReadableBody,
  { maxBytes, signal, startedAt = Date.now() }: ReadOptions,
) {
  try {
    signal?.throwIfAborted();
    checkLimit(Number(response.headers.get('content-length')), maxBytes);
  } catch (error) {
    discard(response);
    throw error;
  }

  let rawResponseBody = '';
  let ttftMs: number | null = null;
  const reader = response.body?.getReader();
  if (reader) {
    let count = 0;
    const decoder = new TextDecoder();
    const cancel = () => { void reader.cancel().catch(() => undefined); };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      for (;;) {
        const { done, value } = await reader.read();
        signal?.throwIfAborted();
        if (done) break;
        if (!value.byteLength) continue;
        count += value.byteLength;
        checkLimit(count, maxBytes);
        ttftMs ??= Math.max(0, Date.now() - startedAt);
        rawResponseBody += decoder.decode(value, { stream: true });
      }
      rawResponseBody += decoder.decode();
    } catch (error) {
      if (!signal?.aborted) cancel();
      throw error;
    } finally {
      signal?.removeEventListener('abort', cancel);
      reader.releaseLock();
    }
  }
  return { rawResponseBody, ttftMs, latencyMs: Math.max(0, Date.now() - startedAt) };
}

interface FetchOptions {
  /** A zero limit requests status and headers only. Redirect bodies are always discarded. */
  readonly maxBytes: number;
  readonly timeoutMs: number;
  /** Opt in only when the caller must classify a bounded API error. */
  readonly readErrorBody?: boolean;
  readonly skipBody?: (response: Response) => boolean;
}

/** One deadline covers dispatch, response headers, and body. Always inspect response.status. */
export async function fetchBoundedText(
  send: (url: string, init?: RequestInit) => Promise<Response>,
  url: string,
  init: Omit<RequestInit, 'redirect'>,
  { timeoutMs, maxBytes, skipBody, readErrorBody = false }: FetchOptions,
) {
  const startedAt = Date.now();
  const controller = new AbortController();
  const { signal } = controller;
  const caller = init.signal;
  if (caller?.aborted) throw new DOMException('Request cancelled.', 'AbortError');
  checkLimit(0, maxBytes);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('Invalid request timeout.');

  let rejectDeadline!: (error: Error) => void;
  const deadline = new Promise<never>((_, reject) => { rejectDeadline = reject; });
  const stop = (error: DOMException) => {
    rejectDeadline(error);
    controller.abort(error);
  };
  const cancel = () => stop(new DOMException('Request cancelled.', 'AbortError'));
  caller?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => stop(new DOMException('Request timed out.', 'TimeoutError')), timeoutMs);

  async function request() {
    const response = await send(url, { ...init, redirect: 'manual', signal });
    if (signal.aborted || (response.status >= 300 && response.status < 400) ||
        (!response.ok && !readErrorBody) || maxBytes === 0 || skipBody?.(response)) {
      discard(response);
      return { response, rawResponseBody: '', ttftMs: null, latencyMs: Math.max(0, Date.now() - startedAt) };
    }
    const result = await readBoundedText(response, { signal, startedAt, maxBytes });
    return { response, ...result };
  }

  try {
    return await Promise.race([request(), deadline]);
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener('abort', cancel);
  }
}
