// SPDX-License-Identifier: Apache-2.0

/** Incrementally decode SSE data, including CR-only streams and split CRLF. */
export async function* readSseData(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
  onComment?: (line: string) => void,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  let line = '';
  let afterCr = false;
  let data: string[] = [];
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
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
          if (data.length) yield data.join('\n');
          data = [];
        } else if (line.startsWith(':')) {
          onComment?.(line);
        } else if (line === 'data' || line.startsWith('data:')) {
          data.push(line.slice(line[5] === ' ' ? 6 : 5));
        }
        line = '';
      }
      if (done) return;
      line += chunk.slice(start);
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}
