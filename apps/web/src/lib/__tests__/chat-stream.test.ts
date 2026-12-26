// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CHAT_MODIFIERS,
  extractReceiptMetaFromHeaders,
  HEADER_WIRESEAL_COMPAT_FALLBACK,
  parseChatSseLine,
  streamWiresealChat,
  type StreamChatOptions,
} from '../chat-stream';

const options: StreamChatOptions = {
  apiBaseUrl: 'https://gateway.invalid',
  apiKey: 'test',
  threadId: 'thr_test',
  model: 'wireseal/never-stop',
  messages: [{ role: 'user', content: 'hello' }],
  modifiers: DEFAULT_CHAT_MODIFIERS,
};

const encoder = new TextEncoder();
const delta = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\r\n\r\n`;

function openStream(initial: string) {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      stream = controller;
      controller.enqueue(encoder.encode(initial));
    },
    cancel,
  });
  const fetchImpl = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(body, {
        headers: {
          'Content-Type': 'text/event-stream',
          'X-Wireseal-Compat-Fallback': 'json_schema, tool_arguments',
        },
      }),
  );
  return { body, stream, cancel, fetchImpl };
}

describe('chat stream lifetime', () => {
  it('passes the signal through to a pending fetch and skips already cancelled requests', async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const fetchImpl = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    );
    const run = () => streamWiresealChat({ ...options, signal, fetchImpl });
    const sending = run();
    expect(fetchImpl.mock.calls[0]?.[1]?.signal).toBe(signal);
    controller.abort();
    await expect(sending).rejects.toMatchObject({ name: 'AbortError' });
    await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('cancels a pending SSE read even when the source ignores fetch abort and cleanup stalls', async () => {
    const { body, cancel, fetchImpl } = openStream(delta('<think>test</think>سلام'));
    cancel.mockImplementation(() => new Promise(() => {}));
    const controller = new AbortController();
    const chunks: string[] = [];
    const reasoning: string[] = [];
    const sending = streamWiresealChat({
      ...options,
      fetchImpl,
      signal: controller.signal,
      onContentDelta: (piece) => chunks.push(piece),
      onReasoningDelta: (piece) => reasoning.push(piece),
    });
    await vi.waitFor(() => expect(chunks).toEqual(['سلام']));
    expect(body.locked).toBe(true);
    controller.abort();
    await expect(sending).rejects.toMatchObject({ name: 'AbortError' });
    expect(chunks).toEqual(['سلام']);
    expect(reasoning).toEqual(['test']);
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it('stops before the first read if onHeaders cancels', async () => {
    const { body, cancel, fetchImpl } = openStream(delta('late'));
    const controller = new AbortController();
    const onContentDelta = vi.fn();
    const sending = streamWiresealChat({
      ...options,
      fetchImpl,
      signal: controller.signal,
      onContentDelta,
      onHeaders: () => controller.abort(),
    });
    await expect(sending).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancel).toHaveBeenCalledOnce();
    expect(onContentDelta).not.toHaveBeenCalled();
    expect(body.locked).toBe(false);
  });

  it('drops buffered frames and incomplete think tags after Stop', async () => {
    const { cancel, fetchImpl } = openStream(delta('partial<thi') + delta('late') + 'data: [DONE]\n');
    cancel.mockRejectedValue(new Error('already disconnected'));
    const controller = new AbortController();
    const onContentDelta = vi.fn(() => controller.abort());
    await expect(
      streamWiresealChat({
        ...options,
        fetchImpl,
        signal: controller.signal,
        onContentDelta,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(onContentDelta.mock.calls).toEqual([['partial']]);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('finishes at [DONE] on a still-open connection, preserving the receipt and compatibility header', async () => {
    const { body, cancel, fetchImpl } = openStream(
      delta('first') +
        ': wireseal-receipt {"id":"rcpt_1","sig":"sig","persisted":true}\n\n' +
        'data: [DONE]\r\n\r\n' +
        delta('late'),
    );
    const controller = new AbortController();
    const onReceiptTrailer = vi.fn();
    const result = await streamWiresealChat({
      ...options,
      fetchImpl,
      onReceiptTrailer,
      signal: controller.signal,
    });
    expect(result.content).toBe('first');
    expect(result.error).toBeUndefined();
    expect(result.meta).toMatchObject({
      receiptId: 'rcpt_1',
      signature: 'sig',
      persisted: true,
      compatFallback: 'json_schema, tool_arguments',
    });
    expect(onReceiptTrailer.mock.calls[0]?.[1]).toMatchObject({ signature: 'sig' });
    expect(body.locked).toBe(false);
    controller.abort();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('returns an interrupted partial reply on unexpected EOF and ignores an incomplete frame', async () => {
    const { stream, fetchImpl } = openStream(delta('part') + 'data: {"choices":[');
    stream.close();
    const result = await streamWiresealChat({ ...options, fetchImpl });
    expect(result).toMatchObject({ content: 'part', error: 'Connection interrupted.' });
  });

  it('releases the lock when the network fails after a delta', async () => {
    const { stream, body, fetchImpl } = openStream(delta('received'));
    const onContentDelta = vi.fn(() => stream.error(new TypeError('network lost')));
    await expect(streamWiresealChat({ ...options, fetchImpl, onContentDelta })).rejects.toThrow(
      'network lost',
    );
    expect(onContentDelta.mock.calls).toEqual([['received']]);
    expect(body.locked).toBe(false);
  });

  it('keeps upstream errors and their context without waiting for a later EOF', async () => {
    const { fetchImpl, cancel } = openStream(
      delta('part') +
        'data: {"error":{"message":"Out of quota","wireseal":{"code":"user_rpd_exceeded"}}}\n\n',
    );
    expect(await streamWiresealChat({ ...options, fetchImpl })).toMatchObject({
      content: 'part',
      error: 'Out of quota',
      errorContext: { code: 'user_rpd_exceeded' },
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(['data: [DONE]', 'data: {"choices":[{"finish_reason":"stop"}]}'])(
    'decodes fragmented Persian UTF-8 and an unterminated final line %s',
    async (terminal) => {
      const bytes = encoder.encode(delta('پاسخ') + terminal);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
          controller.close();
        },
      });
      const result = await streamWiresealChat({ ...options, fetchImpl: async () => new Response(body) });
      expect(result.content).toBe('پاسخ');
      expect(result.error).toBeUndefined();
    },
  );

  it('ignores malformed SSE payloads and corrupt provider lists', () => {
    expect(parseChatSseLine('data: null')).toEqual({ kind: 'ignore' });
    expect(parseChatSseLine('{"error":{"message":{}}}')).toEqual({ kind: 'ignore' });
    expect(
      parseChatSseLine(
        'data: {"error":{"message":"oops","wireseal":{"code":"error","requiredProviders":7}}}',
      ),
    ).toEqual({ kind: 'error', errorMessage: 'oops' });
  });

  it('reads the compatibility header on JSON responses and ignores whitespace-only values', async () => {
    const result = await streamWiresealChat({
      ...options,
      fetchImpl: async () =>
        Response.json(
          { choices: [{ message: { content: 'ok' } }] },
          {
            headers: { 'x-wireseal-compat-fallback': '  json_schema  ' },
          },
        ),
    });
    expect(result.meta.compatFallback).toBe('json_schema');
    expect(extractReceiptMetaFromHeaders(new Headers()).compatFallback).toBeNull();
    expect(
      extractReceiptMetaFromHeaders(new Headers({ [HEADER_WIRESEAL_COMPAT_FALLBACK]: ' ' })).compatFallback,
    ).toBeNull();
  });
});
