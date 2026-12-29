// SPDX-License-Identifier: Apache-2.0

/** Incrementally decode SSE data, including CR-only streams and split CRLF. */
export async function* readSseData(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
  options: {
    onComment?: (line: string) => void;
    drainTrailers?: () => boolean;
    maxBytes?: number;
  } = {},
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  let line = '';
  let afterCr = false;
  let data: string[] = [];
  let remaining = options.maxBytes ?? Infinity;
  let drainTimer: ReturnType<typeof setTimeout> | undefined;
  let drainUntil = Infinity;
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      signal?.throwIfAborted();
      if (drainTimer && Date.now() >= drainUntil) return;
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      remaining -= value?.byteLength ?? 0;
      if (remaining < 0) {
        if (drainTimer) return;
        throw new Error('SSE response exceeds the read limit.');
      }
      // Flush a final unterminated event for compatible completion servers.
      const chunk = done ? decoder.decode() + '\n\n' : decoder.decode(value, { stream: true });
      let start = 0;
      for (let i = 0; i < chunk.length; i++) {
        const c = chunk[i];
        if (afterCr) {
          afterCr = false;
          if (c === '\n') {
            start = i + 1;
            continue;
          }
        }
        if (c !== '\r' && c !== '\n') continue;
        afterCr = c === '\r';
        line += chunk.slice(start, i);
        start = i + 1;
        if (line === '') {
          if (data.length) {
            yield data.join('\n');
            signal?.throwIfAborted();
            if (!drainTimer && options.drainTrailers?.()) {
              // A receipt comment may follow a terminal error on a still-open connection.
              remaining = Math.min(remaining, 64 * 1024 - (chunk.length - start));
              if (remaining < 0) return;
              drainUntil = Date.now() + 250;
              drainTimer = setTimeout(cancel, 250);
            }
          }
          data = [];
        } else if (line.startsWith(':')) {
          options.onComment?.(line);
        } else if (line === 'data' || line.startsWith('data:')) {
          data.push(line.slice(line[5] === ' ' ? 6 : 5));
        }
        line = '';
      }
      if (done) return;
      line += chunk.slice(start);
    }
  } finally {
    clearTimeout(drainTimer);
    signal?.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}
