// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CHAT_MODIFIERS,
  extractReceiptMetaFromHeaders,
  generateWiresealImage,
  HEADER_WIRESEAL_COMPAT_FALLBACK,
  parseChatSseLine,
  runWiresealOcr,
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
  it('still accepts consecutive JSON data lines from servers omitting the blank separator', async () => {
    const text = (delta('x') + delta('y') + 'data: [DONE]\n').replaceAll('\r\n\r\n', '\n');
    const result = await streamWiresealChat({ ...options, fetchImpl: async () => new Response(text) });
    expect(result.content).toBe('xy');
    expect(result.error).toBeUndefined();
  });

  it('cancels a cached JSON reply without reading it if onHeaders stops the turn', async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const res = new Response(new ReadableStream({ cancel }), { headers: { 'Content-Type': 'application/json' } });
    const text = vi.spyOn(res, 'text').mockResolvedValue('{}');
    await expect(streamWiresealChat({
      ...options, signal: controller.signal, fetchImpl: async () => res, onHeaders: () => controller.abort(),
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(text).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([{}, { choices: [] }, { choices: [{ message: { content: '   ' } }] },
    { choices: [{ message: { reasoning: { unsupported: true } } }] }])(
    'reports an unusable JSON response instead of rendering a blank reply (%#)',
    async (payload) => {
      const result = await streamWiresealChat({ ...options, fetchImpl: async () => Response.json(payload) });
      expect(result.error).toBeTruthy();
      expect(result.content).toBe('');
      expect(result.reasoning).toBe('');
      expect(result.meta.ttftMs).toBeNull();
    },
  );

  it.each([
    'data: [DONE]\n\n',
    'data: {"choices":[{"delta":{"role":"assistant"},"finish_reason":"stop"}]}\n\n',
    'data: {"choices":[{"delta":{"content":" "}}]}\n\ndata: [DONE]\n\n',
  ])('rejects a terminal SSE frame with no visible answer or reasoning (%#)', async (text) => {
    const result = await streamWiresealChat({ ...options, fetchImpl: async () => new Response(text) });
    expect(result.error).toBeTruthy();
    expect(result.meta.ttftMs).toBeNull();
  });

  it.each(['\r', '\r\n', '\n'])('decodes multiline SSE, comments and UTF-8 across splits (%#)', async (eol) => {
    const text = [
      'event: message', 'data: {"choices":', ': keepalive', 'data: [{"delta":{"content":"لغت"}}]}', '',
      ': wireseal-receipt {"id":"rcpt_test","persisted":true}', '', 'data: [DONE]', '',
    ].join(eol);
    const body = new ReadableStream({
      start(controller) {
        for (const byte of encoder.encode(text)) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    });
    const result = await streamWiresealChat({ ...options, fetchImpl: async () => new Response(body) });
    expect(result).toMatchObject({ content: 'لغت', meta: { receiptId: 'rcpt_test', persisted: true } });
    expect(result.error).toBeUndefined();
  });

  it.each(['{"type":"error","message":"quota"}', '{"error":{"message":""}}'])(
    'ends immediately on an error before a later delta (%#)', async (error) => {
      const { fetchImpl, cancel } = openStream(delta('partial') + 'data: ' + error + '\n\n' +
        delta('late') + 'data: [DONE]\n\n');
      const result = await streamWiresealChat({ ...options, fetchImpl });
      expect(result.content).toBe('partial');
      expect(result.error).toBeTruthy();
      expect(cancel).toHaveBeenCalledOnce();
    },
  );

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

describe('chat media response boundaries', () => {
  const media = { ...options, prompt: 'draw', imageDataUrl: 'data:image/png;base64,AAAA' };
  const jpeg = Uint8Array.of(255, 216, 255, 224, 0, 16, 74, 70, 73, 70);

  it('handles redirects locally for every authenticated call, without displaying the redirect body', async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      new Response('moved', { status: 307, headers: { location: 'https://other.invalid' } }));
    const params = { ...media, fetchImpl };
    const replies = await Promise.all([streamWiresealChat(params), runWiresealOcr(params), generateWiresealImage(params)]);
    expect(fetchImpl.mock.calls.map(([, init]) => init?.redirect)).toEqual(['manual', 'manual', 'manual']);
    for (const reply of replies) expect(reply.error).toMatch(/redirect/i);
  });

  it.each(['broken', '{}', '{"text":42}'])('distinguishes malformed OCR from no detections (%#)', async (text) => {
    const result = await runWiresealOcr({ ...media, fetchImpl: async () => new Response(text) });
    expect(result.error).toBeTruthy();
    expect(result.text).toBe('');
  });

  it.each([{ text: '' }, { text_detections: [] }])('preserves a real empty OCR outcome (%#)', async (payload) => {
    const result = await runWiresealOcr({ ...media, fetchImpl: async () => Response.json(payload) });
    expect(result.error).toBeUndefined();
    expect(result.text).toMatch(/No text detected/);
  });

  it('surfaces provider errors and quota hints in media responses with status 200', async () => {
    const fetchImpl = async () => Response.json({
      error: { message: 'Exhausted', wireseal: { code: 'user_rpd_exceeded' } },
    });
    const params = { ...media, fetchImpl };
    for (const reply of [await runWiresealOcr(params), await generateWiresealImage(params)]) {
      expect(reply).toMatchObject({ error: 'Exhausted', errorContext: { code: 'user_rpd_exceeded' } });
    }
  });

  it.each(['!?', 'data:image/jpeg;base64,', btoa('<html>')])('rejects a corrupt image cleanly (%#)', async (b64_json) => {
    const result = await generateWiresealImage({ ...media, fetchImpl: async () => Response.json({ data: [{ b64_json }] }) });
    expect(result.blob).toBeNull();
    expect(result.error).toBeTruthy();
  });

  it('identifies JPEG bytes in a data URL and uses matching blob metadata', async () => {
    const b64_json = 'data:image/jpeg;base64,' + Buffer.from(jpeg).toString('base64');
    const result = await generateWiresealImage({ ...media, fetchImpl: async () => Response.json({ data: [{ b64_json }] }) });
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.blob?.type).toBe('image/jpeg');
  });

  it.each(['empty', 'html', 'redirect', 'jpeg'])('checks the remote image before saving (%s)', async (mode) => {
    const url = 'https://cdn.invalid/test';
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      if (String(input) !== url) return Response.json({ data: [{ url }] });
      if (mode === 'redirect') return new Response(null, { status: 302, headers: { location: 'https://other.invalid' } });
      if (mode === 'html') return new Response('<html>', { headers: { 'content-type': 'image/png' } });
      return new Response(mode === 'jpeg' ? jpeg : null);
    });
    const result = await generateWiresealImage({ ...media, fetchImpl });
    if (mode === 'jpeg') {
      expect(result.mimeType).toBe('image/jpeg');
      expect(result.blob?.type).toBe('image/jpeg');
    } else {
      expect(result.blob).toBeNull();
      expect(result.error).toBeTruthy();
    }
    expect(fetchImpl.mock.calls[1]?.[1]).toMatchObject({ redirect: 'manual', credentials: 'omit' });
    expect(fetchImpl.mock.calls[1]?.[1]?.headers).toBeUndefined();
  });
});
