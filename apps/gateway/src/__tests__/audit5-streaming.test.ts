// SPDX-License-Identifier: AGPL-3.0-only
import { D1ReceiptStore } from '@wireseal/db';
import { sha256Hex, verifyReceipt, WIRESEAL_HEADERS } from '@wireseal/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGatewayApp } from '../index.js';
import { createOpenAiToAnthropicSseStream } from '../lib/anthropic-translator.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { translateOpenAiSse } from '../lib/openai-sse.js';
import { createReceiptHashingStream, stripWiresealReceiptTrailer } from '../lib/receipt-stream.js';
import { resetModelStatusCacheForTests } from '../lib/router.js';
import * as signing from '../lib/signing.js';
import { getSigningKeyMaterial } from '../lib/signing.js';
import { createSafeEgressOpenAiSseStream } from '../lib/tool-safety.js';
import { applyStopSequencesToSseStream } from '../lib/upstreams/stop-sequences.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  MockKVNamespace,
  seedApiKeyInKv,
  SqliteD1Database,
} from './helpers.js';

const model = 'z-ai/glm-5.3:free';
const schema = { type: 'object', properties: { path: { type: 'string' } } };
const encoder = new TextEncoder();
const done = 'data: [DONE]\n\n';
const data = (body: unknown) => 'data: ' + JSON.stringify(body) + '\n\n';
const delta = (value: unknown, finish: string | null = null) =>
  data({ model, choices: [{ index: 0, delta: value, finish_reason: finish }] });
const text = (content: string) => delta({ content });
const tool = (args: string, index = 0, name?: string, id?: string) => ({
  index, id, type: 'function', function: { name, arguments: args },
});
const call = (args: string, index = 0, name?: string, id?: string) =>
  delta({ tool_calls: [tool(args, index, name, id)] });
const finishTools = delta({}, 'tool_calls');
const completion = (calls: unknown[], finish = 'tool_calls', content: string | null = null) =>
  Response.json({
    id: 'chatcmpl_test', model,
    choices: [{ index: 0, message: { role: 'assistant', content, tool_calls: calls }, finish_reason: finish }],
  });

function stream(parts: readonly (string | Uint8Array)[], cancel?: () => void) {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const part = parts[index++];
      if (part === undefined) controller.close();
      else controller.enqueue(typeof part === 'string' ? encoder.encode(part) : part);
    },
    cancel,
  }, { highWaterMark: 0 });
}

const bytes = (s: string) => Array.from(encoder.encode(s), b => Uint8Array.of(b));
const sse = (parts: readonly (string | Uint8Array)[], cancel?: () => void) =>
  new Response(stream(parts, cancel), { headers: { 'Content-Type': 'text/event-stream' } });

function events(wire: string) {
  return wire.split(/\r?\n/).filter(line => line.startsWith('data: {')).map(line => JSON.parse(line.slice(6)));
}

function guard(source: ReadableStream<Uint8Array>) {
  return createSafeEgressOpenAiSseStream({
    source, declaredTools: new Set(['read', 'list']), receiptId: 'rcpt_test',
    declaredToolSchemas: new Map([['read', schema], ['list', schema]]),
    upstreamModelRequested: model, canonicalModelId: model,
  });
}

type Protocol = 'messages' | 'responses';

async function request(
  protocol: Protocol,
  upstream: (payload: Record<string, unknown>) => Response,
  streaming = true,
  extra: Record<string, unknown> = {},
  production = false,
) {
  const kv = new MockKVNamespace();
  const key = 'wsl_live_audit5_stream_test';
  await seedApiKeyInKv(kv, key);
  const env = createBaseTestEnv({ GATEWAY_KV: kv, ENVIRONMENT: production ? 'production' : 'test' });
  const db = new SqliteD1Database();
  const store = new D1ReceiptStore(db);
  const ctx = createMockExecutionContext();
  const sent: Record<string, unknown>[] = [];
  const app = createGatewayApp({
    receiptStore: store,
    resolveUserCredentials: async () => [
      { provider: 'openrouter', keyLabel: 'main', apiKey: 'example', quotaSource: 'byok' },
    ],
    fetchImpl: async (_, init) => {
      const payload = JSON.parse(String(init?.body));
      sent.push(payload);
      return upstream(payload);
    },
  });
  const body = protocol === 'messages'
    ? { max_tokens: 200, messages: [{ role: 'user', content: 'hi' }],
        tools: [{ name: 'read', input_schema: schema }] }
    : { input: 'hi', tools: [{ type: 'function', name: 'read', parameters: schema }] };
  try {
    const response = await app.request('http://api.wireseal.dev/v1/' + protocol, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key, 'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01', [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'openrouter',
      },
      body: JSON.stringify({ model, stream: streaming, ...body, ...extra }),
    }, env, ctx.executionCtx);
    const wire = await response.text();
    await ctx.flushWaitUntil();
    const id = response.headers.get(WIRESEAL_HEADERS.RECEIPT_ID);
    const receipt = id ? await store.getReceipt(id) : null;
    if (!production) {
      expect(receipt, wire.slice(0, 300)).toBeTruthy();
      expect(await verifyReceipt(receipt!, (await getSigningKeyMaterial(env)).publicKey)).toBe(true);
      expect(receipt!.responseSha256).toBe(await sha256Hex(streaming ? stripWiresealReceiptTrailer(wire) : wire));
    }
    return { status: response.status, receipt, wire, sent, frames: events(wire) };
  } finally {
    db.sqlite.close();
  }
}

beforeEach(() => {
  resetAuthCachesForTests();
  resetFallbackQuotaLimiterForTests();
  resetModelStatusCacheForTests();
});

describe.each(['messages', 'responses'] as const)('Audit 5 /v1/%s', protocol => {
  const anthropic = protocol === 'messages';

  it('#6 signs and returns the same serialized 502 bytes and receipt ID', async () => {
    const result = await request(protocol, () => completion([tool('{"path":"private"}', 0, 'unknown🌍', 'x')]), false);
    expect(result.status).toBe(502);
    expect(JSON.parse(result.wire).error).toMatchObject({
      code: 'upstream_forged_tool_call_blocked', receipt_id: result.receipt!.receiptId,
      blocked_tools: ['unknown🌍'],
    });
    expect(result.wire).not.toContain('private');
    expect(result.receipt!.toolCallSafety).toBe('blocked-undeclared');
  });

  it('#7 cancels on the first error, seals only visible bytes and never stalls on later reads', async () => {
    const cancel = vi.fn();
    const result = await request(protocol, () => sse([
      text('before'), data({ error: { message: 'interrupted', code: 'failed' } }),
      text('after1'), text('after2'), text('after3'), done,
    ], cancel));
    expect(result.wire).toContain('before');
    expect(result.wire).not.toMatch(/after[123]|message_stop|response\.completed/);
    expect(result.frames.filter(f => f.type === 'error')).toHaveLength(1);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(['length', 'content_filter'])('#9 never completes a %s tool', async reason => {
    const partial = tool('{"path":', 0, 'read', 'real');
    const sync = await request(protocol, () => completion([partial], reason), false);
    const streamed = await request(protocol, () => sse([delta({ tool_calls: [partial] }), delta({}, reason), done]));
    const json = JSON.parse(sync.wire);
    if (anthropic) {
      const stop = reason === 'length' ? 'max_tokens' : 'refusal';
      expect(json.stop_reason).toBe(stop);
      expect(sync.wire).not.toMatch(/"raw"|"tool_use"/);
      expect(streamed.frames.find(f => f.type === 'message_delta').delta.stop_reason).toBe(stop);
      expect(streamed.wire).not.toContain('"tool_use"');
    } else {
      for (const response of [json, streamed.frames.find(f => f.type === 'response.incomplete').response]) {
        expect(response.status).toBe('incomplete');
        expect(response.output[0]).toMatchObject({ type: 'function_call', status: 'incomplete', arguments: '{"path":' });
      }
      expect(streamed.frames.find(f => f.type === 'response.output_item.done').item.status).toBe('incomplete');
    }
  });

  it('#10 joins multiline data and handles CRLF and UTF-8 split at every byte', async () => {
    const multi = 'event: message\r\ndata: {"choices":[\r\ndata: {"delta":{"content":"hi🌍"},"finish_reason":"stop"}]}\r\n\r\n';
    const result = await request(protocol, () => sse(bytes(multi + done)));
    expect(result.wire).toContain('hi🌍');
    expect(result.wire).not.toContain('�');
  });

  it('#15 fails before opening an upstream stream without a production key', async () => {
    const result = await request(protocol, () => sse([text('unused'), done]), true, {}, true);
    expect(result.status).toBe(503);
    expect(result.wire).toContain('signing_key_unavailable');
    expect(result.sent).toEqual([]);
  });

  it('#15 cancels the opened body if signing material becomes unavailable after preflight', async () => {
    const cancel = vi.fn();
    const source = sse([text('unused'), done], cancel);
    const material = await getSigningKeyMaterial(createBaseTestEnv());
    const spy = vi.spyOn(signing, 'getSigningKeyMaterial')
      .mockResolvedValueOnce(material)
      .mockRejectedValueOnce(new signing.SigningKeyUnavailableError('key unavailable'));
    try {
      const result = await request(protocol, () => source, true, {}, true);
      expect(result.sent).toHaveLength(1);
      expect(result.status).toBe(503);
      expect(cancel).toHaveBeenCalledOnce();
      expect(source.body!.locked).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('#18 forwards the single-call constraint and rejects a provider violating it', async () => {
    const policy = anthropic
      ? { tool_choice: { type: 'auto', disable_parallel_tool_use: true } }
      : { parallel_tool_calls: false };
    const calls = [tool('{}', 0, 'read', 'a'), tool('{}', 1, 'read', 'b')];
    for (const streaming of [false, true]) {
      const result = await request(protocol, () => streaming
        ? sse([delta({ tool_calls: [calls[0]] }), delta({ tool_calls: [calls[1]] }), finishTools, done])
        : completion(calls), streaming, policy);
      expect(result.sent[0]?.parallel_tool_calls).toBe(false);
      expect(result.status).toBe(streaming ? 200 : 502);
      expect(result.wire).toContain('parallel_tool_calls_not_allowed');
      expect(result.wire).not.toMatch(/"type":"(tool_use|function_call)"/);
    }
  });

  it('#18 preserves explicit parallel opt-in and accepts both calls', async () => {
    const policy = anthropic
      ? { tool_choice: { type: 'any', disable_parallel_tool_use: false } }
      : { parallel_tool_calls: true };
    const calls = [tool('{}', 0, 'read', 'a'), tool('{}', 1, 'read', 'b')];
    const result = await request(protocol, () => sse([delta({ tool_calls: calls }), finishTools, done]), true, policy);
    expect(result.sent[0]?.parallel_tool_calls).toBe(true);
    expect(result.receipt!.toolCallSafety).toBe('schema-valid');
    const items = anthropic
      ? result.frames.filter(f => f.content_block?.type === 'tool_use')
      : result.frames.find(f => f.type === 'response.completed').response.output;
    expect(items).toHaveLength(2);
  });

  it('#20 normalizes complete arguments before emission and validation for any read boundaries', async () => {
    const parts = [call('{"path":', 0, 'read', 'real'), call('"ok",}'), finishTools, done];
    for (const chunks of [[parts.join('')], parts, bytes(parts.join(''))]) {
      const result = await request(protocol, () => sse(chunks));
      expect(result.receipt!.toolCallSafety).toBe('schema-valid');
      if (anthropic) {
        expect(result.frames.map(f => f.delta?.partial_json).join('')).toBe('{"path":"ok"}');
      } else {
        expect(result.frames.find(f => f.type === 'response.function_call_arguments.done').arguments).toBe('{"path":"ok"}');
      }
    }
  });

  it.each([{ prompt_tokens_details: { cached_tokens: 7 } }, { cache_read_input_tokens: 7 }])(
    '#40 retains cached tokens in terminal usage and receipt telemetry for %j', async cached => {
      const result = await request(protocol, () => sse([
        text('hi'), delta({}, 'stop'), data({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2, ...cached } }),
        data({ choices: [], usage: { completion_tokens: 3 } }), done,
      ]));
      if (anthropic) {
        expect(result.frames.find(f => f.type === 'message_delta').usage.cache_read_input_tokens).toBe(7);
      } else {
        expect(result.frames.find(f => f.type === 'response.completed').response.usage.input_tokens_details).toEqual({ cached_tokens: 7 });
      }
      const hashed = createReceiptHashingStream({
        source: stream(bytes(stripWiresealReceiptTrailer(result.wire))), startedAtMs: 1, now: () => 2,
        streamProtocol: anthropic ? 'anthropic' : 'openai-responses',
      });
      await new Response(hashed.readable).text();
      expect(await hashed.telemetryPromise).toMatchObject({ cachedTokens: 7, promptTokens: 10, completionTokens: 3 });
    },
  );
});

describe('tool and stream lifecycles', () => {
  it('#7 stops on a named error event even with no error context and an unresolved model promise', async () => {
    const cancel = vi.fn();
    const source = stream([data({ choices: [{ delta: { content: 'before' } }] }) + 'event: error\ndata: {"message":"lost"}\n\n' + text('after') + done], cancel);
    const safe = createSafeEgressOpenAiSseStream({
      source, receiptId: 'rcpt_test', declaredTools: new Set(), canonicalModelId: model,
      upstreamModelRequested: model, rawModelOverridePromise: new Promise(() => {}),
    });
    const output = await new Response(safe.readable).text();
    expect(output).not.toContain('after');
    expect(output).toContain('"error"');
    expect((await safe.reportPromise).midStreamErrorStatus).toBe(502);
    expect(cancel).toHaveBeenCalledOnce();
    expect(source.locked).toBe(false);
  });

  it.each([
    ['receipt', 'disconnect'], ['receipt', 'terminal'],
    ['egress', 'disconnect'], ['egress', 'terminal'],
  ] as const)('releases a terminated translator with queued bytes in %s on %s', async (stage, mode) => {
    let translated!: () => void;
    const ready = new Promise<void>(resolve => { translated = resolve; });
    const source = translateOpenAiSse(stream([done]), () => {}, controller => {
      controller.enqueue(encoder.encode(mode === 'disconnect' ? text('first') : done));
      controller.enqueue(encoder.encode(done));
      translated();
    });
    if (stage === 'egress') {
      const safe = createSafeEgressOpenAiSseStream({
        source, receiptId: 'rcpt_test', declaredTools: new Set(), canonicalModelId: model,
        upstreamModelRequested: model,
      });
      await ready;
      if (mode === 'disconnect') await safe.readable.cancel('client left');
      else expect(await new Response(safe.readable).text()).toBe(done);
      await safe.reportPromise;
      expect(source.locked).toBe(false);
      return;
    }
    const sign = vi.fn(async () => null);
    const hashed = createReceiptHashingStream({ source, startedAtMs: 1, now: () => 2, signFinalReceipt: sign });
    await ready;
    if (mode === 'disconnect') {
      await hashed.readable.cancel('client left');
      expect((await hashed.telemetryPromise).aborted).toBe(true);
      expect(sign).not.toHaveBeenCalled();
    } else {
      expect(await new Response(hashed.readable).text()).toBe(done);
      expect((await hashed.telemetryPromise).aborted).not.toBe(true);
      expect(sign).toHaveBeenCalledOnce();
    }
    expect(source.locked).toBe(false);
  });

  it('#7 and #40 seal the terminal event exactly once and keep multiline usage in the digest', async () => {
    const usage = 'data: {"usage":\r\ndata: {"prompt_tokens_details":{"cached_tokens":8}}}\r\n\r\n';
    const cancel = vi.fn();
    const source = stream([usage + done + text('unhashed'), text('late')], cancel);
    const sign = vi.fn(async () => null);
    const hashed = createReceiptHashingStream({ source, startedAtMs: 1, now: () => 2, signFinalReceipt: sign });
    const output = await new Response(hashed.readable).text();
    expect(output).toBe(usage + done);
    expect(sign).toHaveBeenCalledOnce();
    expect(sign).toHaveBeenCalledWith(expect.objectContaining({ cachedTokens: 8 }));
    expect(await hashed.telemetryPromise).toMatchObject({ cachedTokens: 8, responseSha256: await sha256Hex(output) });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('skips JSON.parse on post-TTFT chunks with null usage/finish_reason while parsing usage objects', async () => {
    const first = 'data: {"choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":null}],"usage":null}\n\n';
    const middle = 'data: {"choices":[{"index":0,"delta":{},"finish_reason":null}],"usage":null}\n\n';
    const last = 'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":2}}\n\n';
    const parseSpy = vi.spyOn(JSON, 'parse');
    try {
      const hashed = createReceiptHashingStream({
        source: stream([first, middle, last, done]),
        startedAtMs: 1,
        now: () => 5,
      });
      const output = await new Response(hashed.readable).text();
      expect(output).toBe(first + middle + last + done);
      expect(await hashed.telemetryPromise).toMatchObject({
        ttftMs: 4,
        promptTokens: 5,
        completionTokens: 2,
        finishReasons: ['stop'],
      });
      expect(parseSpy).toHaveBeenCalledTimes(2);
    } finally {
      parseSpy.mockRestore();
    }
  });

  it('#7 guards the direct Anthropic translator at errors and DONE within a single read', async () => {
    for (const end of [done, data({ error: { message: 'lost' } })]) {
      const cancel = vi.fn();
      const raw = stream([text('start') + end + text('trailing'), text('later')], cancel);
      const wire = await new Response(createOpenAiToAnthropicSseStream(raw, model)).text();
      expect(wire).not.toMatch(/trailing|later/);
      expect(events(wire).at(-1).type).toBe(end === done ? 'message_stop' : 'error');
      expect(cancel).toHaveBeenCalledOnce();
    }
  });

  it('#8 keeps a single real Anthropic block through intervening text, thinking and parallel calls', async () => {
    const parts = [
      call('{"path":', 0, 'read', 'first'), text('checking'), delta({ reasoning: 'thinking' }),
      call('{}', 1, 'read', 'second'), call('"file"}'), finishTools, done,
    ];
    const result = await request('messages', () => sse(parts));
    expect(result.receipt!.toolCallSafety).toBe('schema-valid');
    const direct = createOpenAiToAnthropicSseStream(stream(parts), model);
    for (const frames of [result.frames, events(await new Response(direct).text())]) {
      const blocks = frames.filter(f => f.content_block?.type === 'tool_use');
      expect(blocks.map(f => [f.content_block.id, f.content_block.name])).toEqual([['first', 'read'], ['second', 'read']]);
      expect(frames.filter(f => f.index === blocks[0].index).map(f => f.delta?.partial_json).join('')).toBe('{"path":"file"}');
      expect(frames.find(f => f.delta?.text)?.delta.text).toBe('checking');
      expect(frames.find(f => f.delta?.thinking)?.delta.thinking).toBe('thinking');
      let active: number | undefined;
      for (const f of frames) {
        if (f.type === 'content_block_start') {
          expect(active).toBeUndefined();
          active = f.index;
        } else if (f.type === 'content_block_stop' || f.type === 'content_block_delta') {
          expect(f.index).toBe(active);
          if (f.type === 'content_block_stop') active = undefined;
        }
      }
      expect(active).toBeUndefined();
    }
  });

  it('#16 keeps Responses item and call IDs stable when the real ID is late', async () => {
    const { frames } = await request('responses', () => sse([
      call('{"path":', 0, 'read'), call('"x"}', 0, undefined, 'real'), finishTools, done,
    ]));
    const added = frames.find(f => f.type === 'response.output_item.added').item;
    expect(added.id).toBeTruthy();
    expect(added.call_id).toBeTruthy();
    const ids = { id: added.id, call_id: added.call_id };
    for (const f of frames.filter(f => f.type.startsWith('response.function_call_arguments.'))) {
      expect(f.item_id).toBe(added.id);
    }
    expect(frames.find(f => f.type === 'response.output_item.done').item).toMatchObject(ids);
    expect(frames.find(f => f.type === 'response.completed').response.output[0]).toMatchObject(ids);
  });

  it('#17 isolates a pending empty call from another call with 132 fragments', async () => {
    const safe = guard(stream([
      call('', 0, 'list', 'a'), call('{"path":"', 1, 'read', 'b'),
      ...Array.from({ length: 132 }, () => call('x', 1)), call('"}', 1), finishTools, done,
    ]));
    const wire = await new Response(safe.readable).text();
    expect(await safe.reportPromise).toMatchObject({ toolCallSafety: 'schema-valid', blockedToolNames: [] });
    const args = ['', ''];
    for (const f of events(wire)) {
      for (const t of f.choices[0].delta.tool_calls ?? []) args[t.index] += t.function.arguments ?? '';
    }
    expect(args).toEqual(['{}', JSON.stringify({ path: 'x'.repeat(132) })]);
  });

  it('#17 lets a completed choice through while another header is provisional', async () => {
    const mixed = data({
      choices: [
        { delta: { tool_calls: [tool('', 0, 'rea')] } },
        { delta: { tool_calls: [tool('{}', 0, 'list', 'b')] }, finish_reason: 'tool_calls' },
      ],
    });
    let upstream!: ReadableStreamDefaultController<Uint8Array>;
    const safe = guard(new ReadableStream({ start(controller) { upstream = controller; } }));
    const reader = safe.readable.getReader();
    upstream.enqueue(encoder.encode(mixed));
    const first = events(new TextDecoder().decode((await reader.read()).value));
    expect(first[0].choices).toHaveLength(1);
    expect(first[0].choices[0]).toMatchObject({ index: 1, finish_reason: 'tool_calls' });
    upstream.enqueue(encoder.encode(call('{}', 0, 'd') + finishTools + done));
    while (!(await reader.read()).done) { /* drain the remaining choice */ }
    expect((await safe.reportPromise).toolCallSafety).toBe('schema-valid');
  });

  it('#17 reports a per-call provisional header limit separately from an undeclared name', async () => {
    const safe = guard(stream([call('', 0, 'rea'), ...Array.from({ length: 130 }, () => call('')), done]));
    const wire = await new Response(safe.readable).text();
    expect(wire).toContain('resource_limit');
    expect(wire).not.toContain('upstream_forged_tool_call_blocked');
    expect((await safe.reportPromise).blockedToolNames).toEqual([]);
  });

  it('#19 distinguishes interrupted Anthropic EOF from finish-only and DONE-only completion', async () => {
    const result = await request('messages', () => sse([text('partial')]));
    expect(result.wire).toContain('event: error');
    expect(result.wire).toContain('upstream_stream_error');
    expect(result.wire).not.toMatch(/end_turn|message_stop/);
    for (const end of [done, delta({}, 'stop')]) {
      const output = createOpenAiToAnthropicSseStream(stream([text('ok'), end]), model);
      expect(await new Response(output).text()).toContain('event: message_stop');
    }
  });

  it('#20 repairs interleaved legacy and modern calls independently across choices', async () => {
    const parts = [
      data({ choices: [{ index: 0, delta: { function_call: { name: 'read', arguments: '{"pa' } } }] }),
      data({ choices: [{ index: 1, delta: { tool_calls: [tool('{"path":"b",}', 0, 'read', 'b')] } }] }),
      data({ choices: [{ index: 0, delta: { function_call: { arguments: 'th":"a",}' } } }] }), done,
    ];
    for (const chunks of [parts, bytes(parts.join(''))]) {
      const safe = guard(stream(chunks));
      const frames = events(await new Response(safe.readable).text());
      expect(frames.map(f => f.choices[0].delta.function_call?.arguments).join('')).toBe('{"path":"a"}');
      expect(frames.map(f => f.choices[0].delta.tool_calls?.[0].function.arguments).join('')).toBe('{"path":"b"}');
      expect((await safe.reportPromise).toolCallSafety).toBe('schema-valid');
    }
  });

  it('#39 delivers the same empty object it validates, subject to the declared schema', async () => {
    for (const required of [[], ['path']]) {
      const tools = [{ type: 'function', name: 'read', parameters: { ...schema, required } }];
      const safety = required.length ? 'malformed-json' : 'schema-valid';
      const sync = await request('responses', () => completion([tool('', 0, 'read', 'a')]), false, { tools });
      expect(sync.receipt!.toolCallSafety).toBe(safety);
      expect(JSON.parse(sync.wire).output[0].arguments).toBe('{}');
      const result = await request('responses', () => sse([call('', 0, 'read', 'a'), finishTools, done]), true, { tools });
      expect(result.receipt!.toolCallSafety).toBe(safety);
      expect(result.frames.find(f => f.type === 'response.function_call_arguments.done').arguments).toBe('{}');
      expect(result.frames.find(f => f.type === 'response.completed').response.output[0].arguments).toBe('{}');
    }
  });
});

async function stopped(parts: readonly (string | Uint8Array)[], stops: string[]) {
  const output = applyStopSequencesToSseStream(stream(parts), stops);
  const wire = await new Response(output).text();
  const choices = events(wire).flatMap(f => f.choices);
  const deltas = choices.map(c => c.delta);
  return { wire, choices, deltas, content: deltas.map(d => d.content).join('') };
}

describe('local stop fallback', () => {
  it('#10 applies fallback after multiline UTF-8 SSE framing', async () => {
    const multi = 'data: {"choices":[\r\ndata: {"delta":{"content":"hi🌍STOPafter"}}]}\r\n\r\n';
    const result = await stopped(bytes(multi + done), ['STOP']);
    expect(result.content).toBe('hi🌍');
    expect(result.wire).not.toContain('after');
  });

  it('#11 resolves earlier viable prefixes on match, mismatch, DONE, finish or EOF', async () => {
    for (const [input, expected] of [['abc', ''], ['ab!', 'a'], ['ab', 'a'], ['zabcx', 'z']] as const) {
      for (let split = 0; split <= input.length; split++) {
        for (const end of [[], [done], [delta({}, 'stop')]]) {
          const result = await stopped([text(input.slice(0, split)), text(input.slice(split)), ...end], ['abc', 'b']);
          expect(result.content, input + '/' + split).toBe(expected);
          expect(result.choices.at(-1).finish_reason).toBe('stop');
        }
      }
    }
  });

  it('#12 never splits a surrogate pair or holds unrelated text across tools', async () => {
    const result = await stopped([text('😀'), text('!'), done], ['XY']);
    expect(result.deltas.map(d => d.content)).toEqual(['😀', '!']);
    const ordered = await stopped([text('Hello!'), call('{}', 0, 'read', 'a'), done], ['STOP']);
    expect(ordered.deltas.map(d => d.content ?? d.tool_calls?.[0].id)).toEqual(['Hello!', 'a']);
    const pending = await stopped([text('aST'), delta({ reasoning: 'wait' }), text('uff'), done], ['STOP']);
    expect(pending.deltas.map(d => d.content ?? d.reasoning).join('')).toBe('aSTwaituff');
  });

  it('#12 waits for a complete UTF-16 character even across an intervening delta', async () => {
    const parts = [text('ok\ud83d'), delta({ reasoning: 'wait' }), text('\ude00!'), done];
    const result = await stopped(parts, ['XY']);
    expect(result.content).toBe('ok😀!');
    for (const d of result.deltas) {
      if (d.content) expect(d.content).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
    }
  });

  it('#13 preserves the matched stop and removes modern and legacy calls from the stopped choice', async () => {
    const tc = tool('{}', 0, 'read', 'a');
    const extra = { stop_sequences: ['END', 'STOP'] };
    const unsupported = () => Response.json({ error: { message: 'Unsupported parameter: stop' } }, { status: 400 });
    const sync = await request('messages', p => p.stop ? unsupported() : completion([tc], 'tool_calls', 'abcSTOPtail'), false, extra);
    expect(JSON.parse(sync.wire)).toMatchObject({
      stop_reason: 'stop_sequence', stop_sequence: 'STOP', content: [{ type: 'text', text: 'abc' }],
    });
    const result = await request('messages', p => p.stop ? unsupported() : sse([
      text('abcST'), call('{}', 0, 'read', 'a'), delta({ content: 'OPtail', function_call: tc.function }), done,
    ]), true, extra);
    expect(result.wire).not.toMatch(/tool_use|tail/);
    expect(result.frames.find(f => f.type === 'message_delta').delta).toEqual({
      stop_reason: 'stop_sequence', stop_sequence: 'STOP',
    });
    expect(result.receipt!.toolCallSafety).toBe('no-tools');
  });

  it('#13 removes earlier calls at a local stop without exposing stop metadata in public OpenAI output', async () => {
    const stopped = applyStopSequencesToSseStream(stream([
      text('hello'), call('{}', 0, 'read', 'id'), text('STOPtail'), done,
    ]), ['STOP']);
    const safe = guard(stopped);
    const output = await new Response(safe.readable).text();
    expect(output).toContain('hello');
    expect(output).not.toMatch(/tool_calls|stop_sequence|STOP|tail/);
    expect((await safe.reportPromise).toolCallSafety).toBe('no-tools');
  });

  it('#14 reads on demand and propagates consumer and terminal cancellation', async () => {
    let pulls = 0;
    const cancel = vi.fn();
    const source = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (++pulls > 500) controller.close();
        else controller.enqueue(encoder.encode(text('hello')));
      },
      cancel,
    }, { highWaterMark: 0 });
    const reader = applyStopSequencesToSseStream(source, ['STOP']).getReader();
    await new Promise(resolve => setImmediate(resolve));
    expect(pulls).toBeLessThanOrEqual(1);
    await reader.read();
    expect(pulls).toBeLessThanOrEqual(2);
    await reader.cancel('disconnect');
    expect(cancel).toHaveBeenCalledWith('disconnect');
    expect(source.locked).toBe(false);
    for (const end of [done, text('STOP'), data({ error: { message: 'broken' } })]) {
      const terminalCancel = vi.fn();
      const output = applyStopSequencesToSseStream(stream([end, text('late')], terminalCancel), ['STOP']);
      expect(await new Response(output).text()).not.toContain('late');
      expect(terminalCancel).toHaveBeenCalledOnce();
    }
  });
});
