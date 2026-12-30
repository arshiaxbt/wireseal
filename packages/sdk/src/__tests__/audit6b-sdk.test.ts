// SPDX-License-Identifier: Apache-2.0
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseRetryAfter } from '../gateway.js';
import {
  canonicalizeReceiptPayload,
  createWiresealClient,
  parseWiresealHeaders,
  WiresealError,
  WiresealStream,
} from '../index.js';

const encoder = new TextEncoder();
const meta = parseWiresealHeaders({ 'X-Wireseal-Receipt-Id': 'initial' });
const failure = { type: 'error', code: 'rate_limit_exceeded', message: 'busy', param: 'model' };
const failureEvent = 'data: ' + JSON.stringify(failure) + '\r\r';

function streamOf(...chunks: Uint8Array[]) {
  return new WiresealStream(new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  })), meta);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('Audit 6B receipt verification', () => {
  // The Python suite verifies this same WebCrypto-signed vector.
  const receipt = {
    keyId: 'k1',
    numbers: [1, 0.00001, 0.000001, 1e-7, 1e21, -0.0, 1e20, 1.2345678901234567, 5e-324],
    receiptId: 'rcpt_signed',
    signature: 'bCrM-msKxh84Bln-IadQADVA6OSakQYB48F8lwrKfCpqKjYKXLtXmBeAyE92LPdFQYoiTaE1h6prpVU5y3rGCg',
  };
  const jwks = { keys: [{ kty: 'OKP', crv: 'Ed25519', kid: 'k1', x: 'ShxYNHk2e0lb8KyoFMHDJKZ7X042zG6vZAxW_jBzTZI' }] };

  it('rejects a valid signature for a different ID before fetching keys', async () => {
    const fetch = vi.fn(async () => Response.json(receipt));
    const { receipts } = createWiresealClient({ fetch });
    expect(canonicalizeReceiptPayload(receipt)).toContain('[1,0.00001,0.000001,1e-7,1e+21,0,100000000000000000000,1.2345678901234567,5e-324]');
    expect((await receipts.verify(' rcpt_signed ', { jwks })).valid).toBe(true);
    expect(await receipts.verify('rcpt_other')).toMatchObject({
      valid: false, matchedKid: null, reason: expect.stringMatching(/ID mismatch/i),
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([undefined, null, '', 3])('rejects malformed receipt ID %j', async (receiptId) => {
    const { receipts } = createWiresealClient({ fetch: async () => Response.json({ ...receipt, receiptId }) });
    expect((await receipts.verify('rcpt_signed', { jwks })).valid).toBe(false);
  });

  it('returns a failed verification result for a malformed JWKS keys collection', async () => {
    const client = createWiresealClient({ fetch: async () => Response.json({ keys: {} }) });
    expect(await client.receipts.verify(receipt)).toMatchObject({
      valid: false, matchedKid: null, reason: expect.stringMatching(/no valid Ed25519/i),
    });
  });
});

describe('non-streaming application errors', () => {
  it.each(['chat', 'responses', 'messages', 'decisions', 'embeddings'])('rejects HTTP 200 %s errors with retry and receipt metadata', async method => {
    const body = { error: { code: 'upstream_429', message: 'busy', wireseal: { code: 'provider_cooldown_exhausted' } } };
    const client = createWiresealClient({ fetch: async () => Response.json(body, {
      headers: { 'Retry-After': '4', 'X-Wireseal-Receipt-Id': 'rcpt_failure' },
    }) });
    const result = method === 'chat' ? client.chat.completions.create({ model: 'm', messages: [] })
      : method === 'responses' ? client.responses.create({ model: 'm', input: 'test' })
      : method === 'messages' ? client.messages.create({ model: 'm', messages: [], max_tokens: 1 })
      : method === 'decisions' ? client.decisions.create({ model: 'm', questions: {} })
      : client.embeddings.create({ model: 'm', input: 'test' });
    await expect(result).rejects.toMatchObject({
      name: 'WiresealError', status: 429, message: 'busy', code: 'upstream_429', body,
      meta: { receiptId: 'rcpt_failure' }, wireseal: { code: 'provider_cooldown_exhausted' },
      retryAfterSeconds: 4, isRetryable: true,
    });
  });

  it('distinguishes explicit failed envelopes from empty error fields', async () => {
    const client = createWiresealClient({ fetch: vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ type: 'response.failed', response: { error: { code: 'zdr_route_unavailable' } } }))
      .mockResolvedValueOnce(Response.json({ object: 'response', status: 'failed', error: null }))
      .mockResolvedValueOnce(Response.json({ status: 'completed', error: { message: '  ' } })) });
    const run = () => client.responses.create({ model: 'm', input: 'test' });
    await expect(run()).rejects.toMatchObject({ status: 422, isRetryable: false });
    await expect(run()).rejects.toMatchObject({ status: 502 });
    await expect(run()).resolves.toMatchObject({ data: { status: 'completed' } });
  });
});

describe('Audit 6B SSE lifecycle', () => {
  it.each([
    [{ type: 'invalid_request_error', code: 'zdr_route_unavailable' }, 422],
    [{ type: 'error', code: 'upstream_429' }, 429],
    [{ type: 'invalid_request_error', code: 'upstream_429', status: 409 }, 409],
  ] as const)('preserves status, retry hints and late metadata for %o', async (error, status) => {
    const data = JSON.stringify({ error });
    for (const body of [data, `data: ${data}\n\n: wireseal-receipt {"id":"late"}\n\n`]) {
      const stream = new WiresealStream(new Response(body, { headers: { 'Retry-After': '8' } }), meta);
      await expect(stream.toArray()).rejects.toMatchObject({
        status, retryAfterSeconds: 8, meta: { receiptId: body === data ? 'initial' : 'late' },
      });
    }
  });

  it.each(['return', 'throw'] as const)('settles finalMeta on %s before the first read', async action => {
    const cancel = vi.fn();
    const closed = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const stream = new WiresealStream(new Response(body), meta, 250, closed);
    const iterator = stream[Symbol.asyncIterator]();
    if (action === 'return') await iterator.return!();
    else await expect(iterator.throw!(new Error('stop'))).rejects.toThrow('stop');
    expect(cancel).toHaveBeenCalledOnce();
    expect(closed).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
    expect(await Promise.race([stream.finalMeta, Promise.resolve(null)])).toEqual(meta);
    await expect(iterator.next()).resolves.toMatchObject({ done: true });
  });

  it('a duplicate iterator cannot close the active reader or settle its metadata', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(encoder.encode('data: {"id":"a"}\n\ndata: [DONE]\n\n')); },
      cancel,
    });
    const stream = new WiresealStream(new Response(body), meta);
    const first = stream[Symbol.asyncIterator]();
    expect((await first.next()).value).toEqual({ id: 'a' });
    await expect(stream.toArray()).rejects.toThrow('already been consumed');
    expect(cancel).not.toHaveBeenCalled();
    expect(await Promise.race([stream.finalMeta, Promise.resolve(null)])).toBeNull();
    expect((await first.next()).done).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
    expect(await stream.finalMeta).toEqual(meta);
  });

  it('unblocks a pending read on return even if transport cancellation stalls', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const body = new ReadableStream<Uint8Array>({ cancel });
    const stream = new WiresealStream(new Response(body), meta, 1000);
    const iterator = stream[Symbol.asyncIterator]();
    const result = Promise.all([iterator.next(), iterator.return!()]);
    await vi.advanceTimersByTimeAsync(0);
    expect(await Promise.race([result, Promise.resolve(null)])).toMatchObject([
      { done: true }, { done: true },
    ]);
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(await stream.finalMeta).toEqual(meta);
  });

  it('drops buffered frames and late receipts when the caller aborts between chunks', async () => {
    const caller = new AbortController();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(encoder.encode('data: {"id":"a"}\n\ndata: {"id":"b"}\n\n' +
          ': wireseal-receipt {"id":"late"}\n\ndata: [DONE]\n\n'));
      },
      cancel,
    });
    const client = createWiresealClient({ fetch: async () => new Response(body), timeoutMs: 200 });
    const stream = await client.chat.completions.create({ model: 'm', messages: [], stream: true, signal: caller.signal });
    const iterator = stream[Symbol.asyncIterator]();
    expect((await iterator.next()).value).toEqual({ id: 'a' });
    const reason = new Error('stop reading');
    caller.abort(reason);
    await expect(iterator.next()).rejects.toBe(reason);
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
    expect((await stream.finalMeta).receiptId).toBeFalsy();
  });

  it('cancels unopened streams on abort even when the fetch implementation ignores signals', async () => {
    const caller = new AbortController();
    const cancel = vi.fn();
    const client = createWiresealClient({
      fetch: async () => new Response(new ReadableStream({ cancel })), timeoutMs: 0,
    });
    const stream = await client.responses.create({ model: 'm', input: 'test', stream: true, signal: caller.signal });
    caller.abort();
    expect(cancel).toHaveBeenCalledOnce();
    expect(await Promise.race([stream.finalMeta, Promise.resolve(null)])).toEqual(stream.meta);
    await expect(stream.toArray()).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('ignores non-object SSE frames and captures the Anthropic message_start model', async () => {
    const start = { type: 'message_start', message: { model: ' actual ' } };
    const data = [null, 1, [], 'noise', start].map(event => 'data: ' + JSON.stringify(event) + '\n\n');
    const result = await streamOf(encoder.encode(data.join(''))).toArray();
    expect(result.chunks).toEqual([start]);
    expect(result.meta.servedModel).toBe('actual');
  });

  it('does not strand timers or abort listeners when JSON serialization fails', async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const add = vi.spyOn(caller.signal, 'addEventListener');
    const remove = vi.spyOn(caller.signal, 'removeEventListener');
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = createWiresealClient({ fetch, timeoutMs: 1000 });
    const metadata: Record<string, unknown> = {};
    metadata.self = metadata;
    await expect(client.responses.create({ model: 'm', input: 'test', metadata, signal: caller.signal }))
      .rejects.toThrow(TypeError);
    expect(fetch).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(remove.mock.calls.length).toBe(add.mock.calls.length);
  });

  it.each(['\r', '\n', '\r\n'])('handles %j delimiters split at every byte', async (eol) => {
    const text = [
      '\uFEFFdata: {"text":', 'data: "☀️\u2028\u2029"}', '',
      'data: {"id":"two"}', '', ': wireseal-receipt {"sig":"ok"}', '',
      'data: [DONE]', '', 'data: {"ignored":true}', '', '',
    ].join(eol);
    const stream = streamOf(...Array.from(encoder.encode(text), (b) => Uint8Array.of(b)));
    expect((await stream.toArray()).chunks).toEqual([{ text: '☀️\u2028\u2029' }, { id: 'two' }]);
    expect((await stream.finalMeta).signature).toBe('ok');
  });

  it('raises a typed Responses top-level error, preserving fields and trailers', async () => {
    const client = createWiresealClient({
      fetch: async () => new Response(failureEvent + ': wireseal-receipt {"sig":"s"}\rdata: [DONE]\r\r'),
    });
    const stream = await client.responses.create({ model: 'm', input: 'test', stream: true });
    await expect(stream.toArray()).rejects.toMatchObject({
      name: 'WiresealError', status: 429, message: 'busy', code: failure.code,
      body: failure, meta: { signature: 's' },
    });
    expect((await stream.finalMeta).signature).toBe('s');
  });

  it('retains a reset as the cause after an error and a receipt', async () => {
    const reset = new Error('socket reset');
    let reads = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (reads++ === 0) controller.enqueue(encoder.encode(failureEvent + ': wireseal-receipt {"id":"late"}\r'));
        else controller.error(reset);
      },
    }, { highWaterMark: 0 });
    const stream = new WiresealStream(new Response(body), meta);
    const caught = await stream.toArray().catch((e: unknown) => e);
    expect(caught).toBeInstanceOf(WiresealError);
    expect(caught).toMatchObject({ cause: reset, status: 429, meta: { receiptId: 'late' } });
    expect((await stream.finalMeta).receiptId).toBe('late');
    expect(body.locked).toBe(false);
  });

  it('bounds trailer reads when the transport stays open', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(encoder.encode(failureEvent)); },
      cancel,
    });
    const stream = new WiresealStream(new Response(body), meta);
    const check = expect(stream.toArray()).rejects.toMatchObject({ name: 'WiresealError', status: 429 });
    await vi.advanceTimersByTimeAsync(1000);
    await check;
    expect(cancel).toHaveBeenCalledOnce();
    expect(await stream.finalMeta).toEqual(meta);
  });

  it('keeps the caller signal connected after headers and removes it on abort', async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const remove = vi.spyOn(caller.signal, 'removeEventListener');
    const abort = new Error('caller cancelled');
    const client = createWiresealClient({
      timeoutMs: 100,
      fetch: async (_, init) => new Response(new ReadableStream({
        start(controller) {
          init!.signal!.addEventListener('abort', () => controller.error(init!.signal!.reason));
        },
      })),
    });
    const stream = await client.chat.completions.create({ model: 'm', messages: [], stream: true, signal: caller.signal });
    await vi.advanceTimersByTimeAsync(200);
    expect(remove).not.toHaveBeenCalled();
    const result = stream.toArray();
    caller.abort(abort);
    await expect(result).rejects.toBe(abort);
    expect(remove).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    expect(await stream.finalMeta).toEqual(stream.meta);
  });

  it('detaches the signal and cancels the body on early iteration exit', async () => {
    const caller = new AbortController();
    const remove = vi.spyOn(caller.signal, 'removeEventListener');
    const cancel = vi.fn();
    const client = createWiresealClient({
      timeoutMs: 500,
      fetch: async () => new Response(new ReadableStream({
        start(controller) { controller.enqueue(encoder.encode('data: {"id":1}\r\r')); },
        cancel,
      })),
    });
    const stream = await client.responses.create({ model: 'm', input: 'test', stream: true, signal: caller.signal });
    for await (const chunk of stream) {
      expect(chunk).toEqual({ id: 1 });
      break;
    }
    expect(cancel).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledOnce();
    expect(await stream.finalMeta).toEqual(stream.meta);
  });

  it('settles finalMeta even if another reader has the lock', async () => {
    const response = new Response('locked');
    const owner = response.body!.getReader();
    const stream = new WiresealStream(response, meta);
    await expect(stream.toArray()).rejects.toThrow(TypeError);
    expect(await stream.finalMeta).toEqual(meta);
    expect(response.body!.locked).toBe(true);
    owner.releaseLock();
  });

  it('detaches the signal on normal Messages completion and leaves idle timeouts active', async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const remove = vi.spyOn(caller.signal, 'removeEventListener');
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response('data: [DONE]\r\r'))
      .mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>()));
    const client = createWiresealClient({ fetch, timeoutMs: 100 });
    const params = { model: 'm', max_tokens: 1, messages: [], signal: caller.signal, stream: true } as const;
    const normal = await client.messages.create(params);
    await normal.toArray();
    expect(remove).toHaveBeenCalledOnce();
    const stalled = await client.messages.create(params);
    const result = expect(stalled.toArray()).rejects.toThrow(/idle timeout/);
    await vi.advanceTimersByTimeAsync(101);
    await result;
    expect(remove).toHaveBeenCalledTimes(2);
    expect(await stalled.finalMeta).toEqual(stalled.meta);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('Audit 6B HTTP normalization', () => {
  it.each([
    'https://one.test, data:text/plain, invalid, https://two.test',
    JSON.stringify(['https://one.test', { url: 'file:///local' }, { url: 'https://two.test' }]),
  ])('exposes only HTTP source URLs in list headers', sources => {
    const result = parseWiresealHeaders({ 'x-wireseal-web-sources': sources });
    expect(result.webSourceUrls).toEqual(['https://one.test', 'https://two.test']);
    expect(result.webSources).toBe(2);
  });

  it.each([
    ['Application/Json; charset=UTF-8', undefined, '{"text":"structured"}', 'structured'],
    ['application/vnd.example+json', undefined, '{"text":"structured"}', 'structured'],
    ['application/octet-stream', undefined, '{"text":"structured"}', 'structured'],
    ['application/octet-stream', 'srt', '{"text":"literal"}', '{"text":"literal"}'],
    ['application/octet-stream', undefined, '{spoken', '{spoken'],
    ['text/plain', 'text', '{"text":"literal"}', '{"text":"literal"}'],
  ] as const)('decodes transcription type %s and format %s', async (type, response_format, body, text) => {
    const client = createWiresealClient({ fetch: async () => new Response(body, { headers: { 'content-type': type } }) });
    const result = await client.audio.transcriptions({ file: new Uint8Array([0]), response_format });
    expect(result.data).toEqual({ text });
  });

  it('joins attempted providers in order without merging singleton values', () => {
    const fields = [
      ['x-wireseal-attempted-providers', 'a, b'], ['X-Wireseal-Attempted-Providers', 'c'],
      ['X-Wireseal-Receipt-Id', 'old'], ['x-wireseal-receipt-id', 'id'],
      ['X-Wireseal-Signature', 'sig'],
    ] as const;
    expect(parseWiresealHeaders(fields.values())).toMatchObject({
      attemptedProviders: ['a', 'b', 'c'], receiptId: 'id', signature: 'sig',
    });
  });

  it('interprets asctime dates in GMT in a non-UTC timezone', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(1994, 10, 6, 8, 49, 30));
    expect(parseRetryAfter('Sun Nov  6 08:49:37 1994')).toBe(7);
  });
});
