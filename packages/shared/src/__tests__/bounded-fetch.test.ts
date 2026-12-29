// SPDX-License-Identifier: Apache-2.0
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchBoundedText, readBoundedText } from '../index.js';

describe('bounded text requests', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('decodes split code points across empty chunks and counts the first nonempty bytes', async () => {
    vi.useFakeTimers({ now: 10 });
    const data = new TextEncoder().encode('日');
    const res = new Response(new ReadableStream<Uint8Array>({
      start(c) {
        setTimeout(() => c.enqueue(new Uint8Array()), 1);
        setTimeout(() => c.enqueue(data.slice(0, 1)), 4);
        setTimeout(() => { c.enqueue(data.slice(1)); c.close(); }, 9);
      },
    }));
    const result = readBoundedText(res, { startedAt: 10, maxBytes: data.length });
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toEqual({ rawResponseBody: '日', ttftMs: 4, latencyMs: 9 });
    expect(res.body?.locked).toBe(false);
  });

  it('uses a byte cap with chunked data, even if cancellation stalls', async () => {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const res = new Response(new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(new TextEncoder().encode('日')); }, cancel,
    }));
    await expect(readBoundedText(res, { maxBytes: 2 })).rejects.toThrow('byte limit');
    expect(cancel).toHaveBeenCalledOnce();
    expect(res.body?.locked).toBe(false);
  });

  it.each([200, 307, 503])('skips unused HTTP %i bodies without waiting on cancellation', async (status) => {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const response = new Response(new ReadableStream({ cancel }), { status });
    const send = vi.fn(async (_url: string, _init?: RequestInit) => response);
    const result = await fetchBoundedText(send, 'https://test.invalid/', { method: 'GET' },
      { maxBytes: status === 200 ? 0 : 50, timeoutMs: 500 });
    expect(send.mock.calls[0]?.[1]?.redirect).toBe('manual');
    expect(cancel).toHaveBeenCalledOnce();
    expect(result.response.status).toBe(status);
    expect(result.rawResponseBody).toBe('');
    expect(result.ttftMs).toBeNull();
  });

  it.each([307, 400, 503])('only reads opted-in error bodies for non-redirect status %i', async (status) => {
    const response = new Response('diagnostic', { status });
    const result = await fetchBoundedText(async () => response, 'https://test.invalid/', {},
      { maxBytes: 32, timeoutMs: 200, readErrorBody: true });
    expect(result.rawResponseBody).toBe(status === 307 ? '' : 'diagnostic');
    expect(response.body?.locked).toBe(false);
  });

  it('applies the same byte limit to opt-in error bodies', async () => {
    const response = new Response('diagnostic', { status: 422 });
    await expect(fetchBoundedText(async () => response, 'https://test.invalid/', {},
      { maxBytes: 2, timeoutMs: 200, readErrorBody: true })).rejects.toThrow('byte limit');
    expect(response.body?.locked).toBe(false);
  });

  it('aborts on caller disconnect before dispatch, while awaiting headers and while reading', async () => {
    vi.useFakeTimers();
    for (const stage of ['before', 'headers', 'body']) {
      const caller = new AbortController();
      const cancel = vi.fn();
      const send = vi.fn(async (_url: string, _init?: RequestInit) =>
        stage === 'headers' ? new Promise<Response>(() => {}) : new Response(new ReadableStream({ cancel })));
      if (stage === 'before') caller.abort();
      const request = fetchBoundedText(send, 'https://test.invalid/', { signal: caller.signal },
        { maxBytes: 20, timeoutMs: 500 });
      const outcome = expect(request).rejects.toMatchObject({ name: 'AbortError' });
      await vi.advanceTimersByTimeAsync(1);
      caller.abort();
      await outcome;
      expect(send).toHaveBeenCalledTimes(stage === 'before' ? 0 : 1);
      if (stage !== 'before') expect(send.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      expect(cancel).toHaveBeenCalledTimes(stage === 'body' ? 1 : 0);
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it('discards late replies after the deadline when the transport ignores abort', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const result = fetchBoundedText(
      async () => new Promise<Response>(resolve => setTimeout(() =>
        resolve(new Response(new ReadableStream({ cancel }))), 100)),
      'https://test.invalid/', {}, { maxBytes: 4, timeoutMs: 40 },
    );
    const rejected = expect(result).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(41);
    await rejected;
    await vi.advanceTimersByTimeAsync(60);
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
