// SPDX-License-Identifier: Apache-2.0
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseRetryAfter } from '../gateway.js';
import { createWiresealProvider, type LanguageModelV3StreamPart, WiresealProviderError } from '../index.js';

const encoder = new TextEncoder();
const completion = {
  id: 'test',
  choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
};

async function collect(stream: ReadableStream<LanguageModelV3StreamPart>) {
  const reader = stream.getReader();
  const parts: LanguageModelV3StreamPart[] = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return parts;
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

async function streamResponse(response: Response) {
  const model = createWiresealProvider({ fetch: async () => response })('m');
  return collect((await model.doStream({ prompt: [] })).stream);
}

describe('tool selection after provider-tool filtering', () => {
  const builtIn = { type: 'provider', id: 'vendor.search', name: 'search', args: {} } as const;
  const local = { type: 'function', name: 'timer', inputSchema: { type: 'object' } } as const;

  it.each([
    { tools: [builtIn], toolChoice: { type: 'required' } },
    { tools: [builtIn, local], toolChoice: { type: 'tool', toolName: 'search' } },
    { tools: [local], toolChoice: { type: 'tool', toolName: 'missing' } },
  ] as const)('rejects unsatisfiable tool choices before dispatch %j', async options => {
    const fetch = vi.fn(async () => Response.json(completion));
    const model = createWiresealProvider({ fetch })('m');
    const invalid = { name: 'WiresealProviderError', statusCode: 400, isRetryable: false };
    await expect(model.doGenerate({ ...options, prompt: [] })).rejects.toMatchObject(invalid);
    await expect(model.doStream({ ...options, prompt: [] })).rejects.toMatchObject(invalid);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['auto', 'none'] as const)('omits %s when there is no compatible function', async type => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(completion));
    const model = createWiresealProvider({ fetch })('m');
    const result = await model.doGenerate({ tools: [builtIn], toolChoice: { type }, prompt: [] });
    expect(result.warnings).toContainEqual(expect.objectContaining({ type: 'unsupported' }));
    expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body))).not.toHaveProperty('tool_choice');
  });

  it('keeps an explicit supported function alongside filtered tools', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(completion));
    await createWiresealProvider({ fetch })('m').doGenerate({
      tools: [builtIn, local], toolChoice: { type: 'tool', toolName: 'timer' }, prompt: [],
    });
    expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body))).toMatchObject({
      tools: [{ function: { name: 'timer' } }],
      tool_choice: { type: 'function', function: { name: 'timer' } },
    });
  });
});

describe('Audit 6B completion validation', () => {
  it.each(['application/json; charset=utf-8', 'text/plain', 'application/problem+json'])(
    'reports HTTP 200 errors in %s even with plausible choices', async (type) => {
      const error = { code: 'rate_limit_exceeded', message: 'busy', param: null };
      const data = { ...completion, error };
      const provider = createWiresealProvider({
        fetch: async () => new Response(JSON.stringify(data, null, 2), {
          headers: { 'Content-Type': type, 'Retry-After': '4' },
        }),
      });
      const expected = { statusCode: 429, message: 'busy', code: error.code, data, retryAfterSeconds: 4 };
      await expect(provider('m').doGenerate({ prompt: [] })).rejects.toMatchObject(expected);
      const parts = await collect((await provider('m').doStream({ prompt: [] })).stream);
      expect(parts.find((p) => p.type === 'error')?.error).toMatchObject(expected);
      expect(parts.at(-1)).toMatchObject({ type: 'finish', finishReason: { unified: 'error', raw: undefined } });
      expect(parts.some((p) => p.type === 'text-delta')).toBe(false);
    },
  );

  it.each([
    'null', '[]', '{}', '{"error":"failed"}', '{"choices":[]}', '{"choices":[{}]}',
    '{"choices":[{"message":{}}]}', '{"choices":[{"message":{"content":42}}]}',
    '{"choices":[{"message":{"content":""},"finish_reason":"stop"}]}',
    '{"choices":[{"message":{"tool_calls":[{}]}}]}', 'invalid JSON',
    '{"choices":[{"message":{"content":"ok"},"finish_reason":42}]}',
  ])('rejects invalid HTTP 200 completion %s in both modes', async (body) => {
    const model = createWiresealProvider({
      fetch: async () => new Response(body, { headers: { 'Content-Type': 'application/json' } }),
    })('m');
    await expect(model.doGenerate({ prompt: [] })).rejects.toBeInstanceOf(WiresealProviderError);
    const parts = await collect((await model.doStream({ prompt: [] })).stream);
    expect(parts.find((p) => p.type === 'error')?.error).toBeInstanceOf(WiresealProviderError);
    expect(parts.at(-1)).toMatchObject({ type: 'finish', finishReason: { unified: 'error', raw: undefined } });
  });

  it('converts a real JSON fallback to stream parts and ignores empty error fields', async () => {
    const model = createWiresealProvider({ fetch: async () => Response.json({ ...completion, error: {} }) })('m');
    expect((await model.doGenerate({ prompt: [] })).content).toEqual([{ type: 'text', text: 'hello' }]);
    const parts = await collect((await model.doStream({ prompt: [] })).stream);
    expect(parts.map((p) => p.type)).toEqual([
      'stream-start', 'response-metadata', 'text-start', 'text-delta', 'text-end', 'finish',
    ]);
    expect(parts[3]).toMatchObject({ delta: 'hello' });
    expect(parts.at(-1)).toMatchObject({
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 2, text: 2, reasoning: undefined },
      },
    });
  });
});

describe('Audit 6B provider streaming', () => {
  it('uses the specific ZDR failure over a generic request error type', async () => {
    const error = { type: 'invalid_request_error', code: 'zdr_route_unavailable' };
    const parts = await streamResponse(new Response(`data: ${JSON.stringify({ error })}\n\n`, {
      headers: { 'Retry-After': '8' },
    }));
    expect(parts.find(p => p.type === 'error')?.error).toMatchObject({
      statusCode: 422, code: error.code, retryAfterSeconds: 8, isRetryable: false,
    });
  });

  it.each([true, false])('finishes after an error on an open stream (late receipt = %s)', async late => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"error":{"message":"busy"}}\n\n'));
          if (late) controller.enqueue(encoder.encode(': wireseal-receipt {"id":"late"}\n\n'));
        },
        cancel,
      });
      const done = vi.fn();
      const pending = streamResponse(new Response(body)).then(done);
      await vi.advanceTimersByTimeAsync(300);
      expect(done).toHaveBeenCalledOnce();
      await pending;
      const parts = done.mock.calls[0]![0] as LanguageModelV3StreamPart[];
      expect(parts.map(part => part.type)).toEqual(['stream-start', 'error', 'finish']);
      expect(parts.at(-1)).toMatchObject({
        finishReason: { unified: 'error' }, providerMetadata: { wireseal: { receiptId: late ? 'late' : null } },
      });
      expect(cancel).toHaveBeenCalledOnce();
      expect(body.locked).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not await an unresponsive transport on consumer cancellation', async () => {
    const body = new ReadableStream<Uint8Array>({ cancel: () => new Promise<void>(() => {}) });
    const model = createWiresealProvider({ fetch: async () => new Response(body) })('m');
    const { stream } = await model.doStream({ prompt: [] });
    const closed = vi.fn();
    void stream.cancel().then(closed);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(closed).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it('rejects role-only streams and closes partial text on a transport error', async () => {
    const roleOnly = await streamResponse(new Response('data: {"choices":[{"delta":{"role":"assistant"}}]}\n\ndata: [DONE]\n\n'));
    expect.soft(roleOnly.at(-1)).toMatchObject({ finishReason: { unified: 'error' } });
    let first = true;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (first) controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'));
        else controller.error(new Error('connection lost'));
        first = false;
      },
    });
    const parts = await streamResponse(new Response(body));
    expect(parts.map(part => part.type)).toEqual([
      'stream-start', 'text-start', 'text-delta', 'text-end', 'error', 'finish',
    ]);
  });

  it.each(['\r', '\r\n', '\n'])('splits %j across reads without damaging text or trailers', async (eol) => {
    const data = [
      '\uFEFFdata: {"choices":[', 'data: {"delta":{"content":"hi😀\u2028"}}]}', '',
      ': wireseal-receipt {"sig":"ok"}', 'data: [DONE]', '', 'data: {"error":"ignored"}', '', '',
    ].join(eol);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of encoder.encode(data)) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    });
    const parts = await streamResponse(new Response(body));
    expect(parts.map((p) => p.type)).toEqual(['stream-start', 'text-start', 'text-delta', 'text-end', 'finish']);
    expect(parts[2]).toMatchObject({ delta: 'hi😀\u2028' });
    expect(parts.at(-1)).toMatchObject({ providerMetadata: { wireseal: { signature: 'ok' } } });
    expect(body.locked).toBe(false);
  });

  it('does not pull upstream while idle or while one event still has parts to deliver', async () => {
    const cancel = vi.fn();
    let remaining = 3;
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
      if (!remaining--) return controller.close();
      controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"a"}}]}\r\r'));
    });
    const body = new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 });
    const model = createWiresealProvider({ fetch: async () => new Response(body) })('m');
    const { stream } = await model.doStream({ prompt: [] });
    const reader = stream.getReader();
    expect(pull).not.toHaveBeenCalled();
    expect((await reader.read()).value?.type).toBe('stream-start');
    expect(pull).not.toHaveBeenCalled();
    expect((await reader.read()).value?.type).toBe('text-start');
    expect((await reader.read()).value?.type).toBe('text-delta');
    expect(pull).toHaveBeenCalledTimes(1);
    await reader.cancel('stop');
    expect(cancel).toHaveBeenCalledWith('stop');
    expect(body.locked).toBe(false);
  });

  it('caller abort stops buffered events and releases an uncooperative reader', async () => {
    const caller = new AbortController();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        const events = ['one', 'two'].map(content => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }));
        c.enqueue(encoder.encode([...events, 'data: [DONE]', ''].join('\n\n')));
      },
      cancel,
    });
    const provider = createWiresealProvider({ fetch: async () => new Response(body) });
    const { stream } = await provider('m').doStream({ prompt: [], abortSignal: caller.signal });
    const reader = stream.getReader();
    for (const type of ['stream-start', 'text-start', 'text-delta']) expect((await reader.read()).value?.type).toBe(type);
    const reason = new Error('stop');
    caller.abort(reason);
    await expect(reader.read()).rejects.toBe(reason);
    expect(cancel).toHaveBeenCalledWith(reason);
    expect(body.locked).toBe(false);
  });

  it('caller abort interrupts a blocked read even when the transport ignores signals', async () => {
    const caller = new AbortController();
    let start!: () => void;
    const reading = new Promise<void>(resolve => { start = resolve; });
    const body = new ReadableStream<Uint8Array>({
      pull() { start(); return new Promise<void>(() => {}); },
    }, { highWaterMark: 0 });
    const provider = createWiresealProvider({ fetch: async () => new Response(body) });
    const { stream } = await provider('m').doStream({ prompt: [], abortSignal: caller.signal });
    const reader = stream.getReader();
    await reader.read();
    const result = reader.read().catch(error => error);
    await reading;
    const reason = new Error('stop');
    caller.abort(reason);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(await Promise.race([result, Promise.resolve(null)])).toBe(reason);
    expect(body.locked).toBe(false);
  });

  it('checks caller cancellation before dispatch and removes the listener after completion', async () => {
    const c = new AbortController();
    const remove = vi.spyOn(c.signal, 'removeEventListener');
    const fetch = vi.fn(async () => Response.json(completion));
    const provider = createWiresealProvider({ fetch });
    const opts = { prompt: [], abortSignal: c.signal };
    const { stream } = await provider('m').doStream(opts);
    expect((await collect(stream)).at(-1)?.type).toBe('finish');
    expect(remove).toHaveBeenCalledOnce();
    c.abort();
    await expect(provider('m').doStream(opts)).rejects.toBe(c.signal.reason);
    await expect(provider('m').doGenerate(opts)).rejects.toBe(c.signal.reason);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('interrupts a pending upstream read, releases its lock and aborts the request', async () => {
    const cancel = vi.fn();
    let reading!: () => void;
    const pending = new Promise<void>((resolve) => { reading = resolve; });
    const body = new ReadableStream<Uint8Array>({
      pull() { reading(); return new Promise<void>(() => {}); },
      cancel,
    }, { highWaterMark: 0 });
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(body));
    const { stream } = await createWiresealProvider({ fetch })('m').doStream({ prompt: [] });
    const reader = stream.getReader();
    await reader.read();
    const blocked = reader.read();
    await pending;
    const reason = new Error('stop');
    await reader.cancel(reason);
    expect((await blocked).done).toBe(true);
    expect(cancel).toHaveBeenCalledWith(reason);
    expect(body.locked).toBe(false);
    expect(fetch.mock.calls[0]?.[1]?.signal?.reason).toBe(reason);
  });

  it('cancels before the first pull without touching the upstream body', async () => {
    const cancel = vi.fn();
    const pull = vi.fn();
    const body = new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 });
    const model = createWiresealProvider({ fetch: async () => new Response(body) })('m');
    const { stream } = await model.doStream({ prompt: [] });
    await stream.cancel('unused');
    expect(cancel).toHaveBeenCalledWith('unused');
    expect(pull).not.toHaveBeenCalled();
    expect(body.locked).toBe(false);
  });

  it.each([
    ['length', 'length'], ['content_filter', 'content-filter'], ['error', 'error'],
  ])('does not execute a tool after %s in JSON, fallback, or SSE', async (raw, unified) => {
    const tool = { id: 'tool', function: { name: 'weather', arguments: '{"city":"Paris"}' } };
    const message = { tool_calls: [tool] };
    const response = { choices: [{ message, finish_reason: raw }] };
    const provider = createWiresealProvider({ fetch: async () => Response.json(response) });
    const result = await provider('m').doGenerate({ prompt: [] });
    expect.soft(result.finishReason).toEqual({ unified, raw });
    expect.soft(result.content.some(item => item.type === 'tool-call')).toBe(false);
    const events = [
      { delta: message }, { delta: {}, finish_reason: raw }, { delta: {}, finish_reason: 'stop' },
    ].map(choice => 'data: ' + JSON.stringify({ choices: [choice] }) + '\n\n');
    for (const reply of [Response.json(response), new Response(events.join('') + 'data: [DONE]\n\n')]) {
      const parts = await streamResponse(reply);
      expect.soft(parts.map(p => p.type)).not.toContain('tool-call');
      expect.soft(parts.map(p => p.type).filter(type => type.startsWith('tool-input-'))).toEqual([
        'tool-input-start', 'tool-input-delta', 'tool-input-end',
      ]);
      expect.soft(parts.at(-1)).toMatchObject({ type: 'finish', finishReason: { unified, raw } });
    }
  });

  it('closes partial tool input without emitting a call on an interrupted SSE body', async () => {
    const choice = { delta: { tool_calls: [{ index: 0, id: 'tool', function: { name: 'weather', arguments: '{' } }] } };
    const parts = await streamResponse(new Response('data: ' + JSON.stringify({ choices: [choice] }) + '\n\n'));
    expect(parts.map(part => part.type)).toEqual([
      'stream-start', 'tool-input-start', 'tool-input-delta', 'tool-input-end', 'error', 'finish',
    ]);
    expect(parts.at(-1)).toMatchObject({ finishReason: { unified: 'error' } });
  });

  function toolsFrom(fragments: object[]) {
    const frames = fragments.map(tool => JSON.stringify({ choices: [{ delta: { tool_calls: [tool] } }] }));
    return streamResponse(new Response(frames.map(frame => 'data: ' + frame + '\n\n').join('') + 'data: [DONE]\n\n'));
  }

  it('joins interleaved indexless tool fragments by stable ID', async () => {
    const parts = await toolsFrom([
      { id: 'one', function: { name: 'weather', arguments: '{"city":' } },
      { id: 'two', function: { name: 'time', arguments: '{"utc":' } },
      { id: 'two', function: { arguments: 'true}' } },
      { id: 'one', function: { arguments: '"Paris"}' } },
    ]);
    expect(parts.filter(p => p.type === 'tool-call')).toEqual([
      { type: 'tool-call', toolName: 'weather', toolCallId: 'one', input: '{"city":"Paris"}' },
      { type: 'tool-call', toolName: 'time', toolCallId: 'two', input: '{"utc":true}' },
    ]);
  });

  it('binds a late ID on an indexless continuation without changing the emitted ID', async () => {
    const parts = await toolsFrom([
      { function: { name: 'weather', arguments: '{"city":' } },
      { id: 'real', function: { arguments: '"Paris"' } },
      { id: 'real', function: { arguments: '}' } },
    ]);
    expect(parts.filter(p => p.type === 'tool-call')).toMatchObject([
      { toolCallId: 'call_0', toolName: 'weather', input: '{"city":"Paris"}' },
    ]);
  });

  it('does not guess where a nameless fragment belongs among parallel tools', async () => {
    const parts = await toolsFrom([
      { id: 'one', function: { name: 'weather', arguments: '{"city":' } },
      { id: 'two', function: { name: 'time', arguments: '{"zone":' } },
      { function: { arguments: '"Paris"}' } },
    ]);
    expect(parts.filter(p => p.type === 'tool-call')).toHaveLength(0);
    expect(parts.at(-1)).toMatchObject({ finishReason: { unified: 'error' } });
  });

  it('continues a sole unindexed tool and does not collide with sparse indexes', async () => {
    const parts = await toolsFrom([
      { index: 1, id: 'one', function: { name: 'weather', arguments: '{"city":' } },
      { function: { arguments: '"Paris"}' } },
      { id: 'two', function: { name: 'time', arguments: '{}' } },
    ]);
    expect(parts.filter(p => p.type === 'tool-call')).toMatchObject([
      { toolCallId: 'one', toolName: 'weather', input: '{"city":"Paris"}' },
      { toolCallId: 'two', toolName: 'time', input: '{}' },
    ]);
  });

  it.each([
    { index: 0, id: 'one', function: { name: 'time', arguments: '{}' } },
    { index: 0, id: 'two', function: { name: 'weather', arguments: '{}' } },
    { index: 2, id: 'one', function: { arguments: '{}' } },
    { index: -1, id: 'two', function: { name: 'weather', arguments: '{}' } },
    { index: 0.5, id: 'two', function: { name: 'weather', arguments: '{}' } },
  ])('does not retarget a started tool on conflicting identity %j', async fragment => {
    const parts = await toolsFrom([{ index: 0, id: 'one', function: { name: 'weather' } }, fragment]);
    expect(parts.map(part => part.type)).toEqual([
      'stream-start', 'tool-input-start', 'tool-input-end', 'error', 'finish',
    ]);
    expect(parts.at(-1)).toMatchObject({ finishReason: { unified: 'error' } });
  });

  it('never emits a tool without a matching named input start', async () => {
    const parts = await toolsFrom([
      { index: 0, function: { name: 'weather', arguments: '{}' } },
      { index: 1, function: { name: '   ', arguments: '{}' } },
    ]);
    expect(parts.filter(p => p.type === 'tool-call').map(p => p.toolName)).toEqual(['weather']);
  });

  it('rejects duplicate call IDs in a complete choice', async () => {
    const tool = { id: 'one', function: { name: 'weather', arguments: '{}' } };
    const body = { choices: [{ message: { tool_calls: [tool, tool] }, finish_reason: 'tool_calls' }] };
    const provider = createWiresealProvider({ fetch: async () => Response.json(body) });
    await expect(provider('m').doGenerate({ prompt: [] })).rejects.toMatchObject({ statusCode: 502 });
    const parts = await streamResponse(Response.json(body));
    expect(parts.at(-1)).toMatchObject({ finishReason: { unified: 'error' } });
  });

  it('keeps a single tool ID when the upstream ID arrives after the name', async () => {
    const events = [
      { index: 0, function: { name: 'weather', arguments: '{"city":' } },
      { index: 0, id: 'late-id', function: { arguments: '"Paris"}' } },
    ].map((tool) => 'data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [tool] } }] }));
    const parts = await streamResponse(new Response([...events, 'data: [DONE]', ''].join('\r\r')));
    const tools = parts.filter((part) => part.type.startsWith('tool-'));
    expect(tools.map((part) => part.type)).toEqual([
      'tool-input-start', 'tool-input-delta', 'tool-input-delta', 'tool-input-end', 'tool-call',
    ]);
    const ids = tools.map((part) => part.type === 'tool-call' ? part.toolCallId : 'id' in part && part.id);
    expect(new Set(ids).size).toBe(1);
    expect(tools.at(-1)).toMatchObject({ toolName: 'weather', input: '{"city":"Paris"}' });
  });
});

describe('Audit 6B embedding order', () => {
  it('normalizes malformed JSON and source counts in embedding metadata', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response('invalid'))
      .mockResolvedValueOnce(Response.json({ data: [{ embedding: [1] }] }, {
        headers: { 'x-wireseal-web-sources': '["https://one.test",null,{"url":"file:///local"}]' },
      }));
    const model = createWiresealProvider({ fetch }).textEmbeddingModel('m');
    await expect.soft(model.doEmbed({ values: ['a'] })).rejects.toMatchObject({ statusCode: 502 });
    expect(await model.doEmbed({ values: ['a'] })).toMatchObject({
      providerMetadata: { wireseal: { webSources: 1 } },
    });
  });

  it.each([1, 2])('rejects empty or inconsistent vector lengths at batch size %i', async maxEmbeddingsPerCall => {
    for (const vectors of [[[], [1]], [[1, 2], [3]], ['AACAPw==', [2, 3]]]) {
      const provider = createWiresealProvider({ fetch: async () => Response.json({
        data: vectors.splice(0, maxEmbeddingsPerCall).map(embedding => ({ embedding })),
      }) });
      await expect(provider.textEmbeddingModel('m', { maxEmbeddingsPerCall }).doEmbed({ values: ['a', 'b'] }))
        .rejects.toMatchObject({ statusCode: 502 });
    }
  });

  const embed = (indices: unknown[]) => {
    const data = indices.map((index, i) => ({ index, embedding: [i] }));
    const provider = createWiresealProvider({ fetch: async () => Response.json({ data }) });
    return provider.textEmbeddingModel('m').doEmbed({ values: ['a', 'b'] });
  };

  it.each([[0, 0], [1, 1], [1, undefined], [undefined, 1], [-1, 1], [0, 2], [0, null], [0, 1.5], [0, '1']])(
    'rejects invalid embedding indexes %j, %j', async (first, second) => {
      await expect(embed([first, second])).rejects.toMatchObject({
        name: 'WiresealProviderError', statusCode: 502, message: expect.stringMatching(/index/i),
      });
    },
  );

  it('permits a permutation or a fully unindexed batch', async () => {
    expect((await embed([1, 0])).embeddings).toEqual([[1], [0]]);
    expect((await embed([undefined, undefined])).embeddings).toEqual([[0], [1]]);
    await expect(embed([0])).rejects.toThrow(/vector/);
  });
});

describe('Audit 6B downloaded images', () => {
  const png = [137, 80, 78, 71, 13, 10, 26, 10];

  it('bounds direct image responses and rejects unusable successful envelopes', async () => {
    const generate = (response: Response) => createWiresealProvider({ fetch: async () => response })
      .imageModel('m').doGenerate({
        prompt: 'sky', n: 1, size: undefined, aspectRatio: undefined, seed: undefined, providerOptions: {},
      });
    const image = (bytes: number[], length = bytes.length) => new Response(new Uint8Array(bytes), {
      headers: { 'content-type': 'image/png', 'content-length': String(length) },
    });
    for (const response of [
      image([]), image([1, 2]), image(png, 16 * 1024 * 1024 + 1), Response.json(null), new Response('invalid'),
      Response.json({ data: [] }), Response.json({ data: [null] }), Response.json({ data: [{ url: ' ' }] }),
      Response.json({ data: [{ b64_json: 'data:image/png;base64,' }] }), Response.json({ data: [{ b64_json: '@' }] }),
    ]) await expect.soft(generate(response)).rejects.toMatchObject({ statusCode: 502 });
    expect((await generate(image(png))).images).toEqual([new Uint8Array(png)]);
  });

  function download(response: Response) {
    const provider = createWiresealProvider({
      fetch: async (_, init) => {
        if (init?.method === 'POST') return Response.json({ data: [{ url: 'https://cdn.example.com/image' }] });
        expect(init?.redirect).toBe('manual');
        return response;
      },
    });
    return provider.imageModel('m').doGenerate({
      prompt: 'sky', n: 1, size: undefined, aspectRatio: undefined, seed: undefined, providerOptions: {},
    });
  }

  it.each([
    ['image/png; charset=binary', png],
    ['image/jpeg', [255, 216, 255, 224]],
    ['image/gif', [...encoder.encode('GIF89a')]],
    ['image/webp', [...encoder.encode('RIFF1234WEBP')]],
    ['image/avif', [0, 0, 0, 16, ...encoder.encode('ftypavif')]],
    ['image/avif', [0, 0, 0, 20, ...encoder.encode('ftypmif10000avif')]],
    ['image/bmp', [66, 77, 12, 0]],
  ] as const)('accepts a matching %s signature split across chunks', async (mediaType, signature) => {
    const response = new Response(new ReadableStream({
      start(controller) {
        for (const b of signature) controller.enqueue(Uint8Array.of(b));
        controller.close();
      },
    }), { headers: { 'Content-Type': mediaType } });
    expect((await download(response)).images[0]).toEqual(Uint8Array.from(signature));
  });

  it.each([
    ['text/html', [...encoder.encode('<html>error')]],
    ['application/json', [...encoder.encode('{}')]],
    ['image/png', [...encoder.encode('<html>error')]],
    ['image/png', png.slice(0, 4)],
    ['image/gif', png],
    ['image/png', []],
    ['image/svg+xml', [...encoder.encode('<svg/>')]],
  ] as const)('rejects invalid %s downloads', async (mediaType, bytes) => {
    await expect(download(new Response(Uint8Array.from(bytes), { headers: { 'Content-Type': mediaType } })))
      .rejects.toMatchObject({ name: 'WiresealProviderError', statusCode: 502 });
  });

  it('rejects missing types and empty responses', async () => {
    await expect(download(new Response(Uint8Array.from(png)))).rejects.toThrow(/Content-Type/);
    await expect(download(new Response(null, { headers: { 'Content-Type': 'image/png' } }))).rejects.toThrow(/empty/);
  });

  it.each([true, false])('enforces the byte cap with a declared length of %s', async (declared) => {
    const cancel = vi.fn();
    const chunk = new Uint8Array(1024 * 1024);
    chunk.set(png);
    let remaining = 18;
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
      if (!remaining--) return controller.close();
      controller.enqueue(chunk);
    });
    const body = new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 });
    const headers = new Headers({ 'Content-Type': 'image/png' });
    if (declared) headers.set('Content-Length', String(16 * 1024 * 1024 + 1));
    await expect(download(new Response(body, { headers }))).rejects.toThrow(/16 MiB/);
    expect(pull).toHaveBeenCalledTimes(declared ? 0 : 17);
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });
});

describe('Audit 6B HTTP dates', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('treats the legacy asctime format as GMT', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(1994, 10, 6, 8, 49, 30));
    expect(parseRetryAfter('Sun Nov  6 08:49:37 1994')).toBe(7);
  });
});
