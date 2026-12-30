// SPDX-License-Identifier: AGPL-3.0-only
import { setImmediate } from 'node:timers/promises';
import { sha256Hex } from '@wireseal/shared';
import { describe, expect, it } from 'vitest';
import { IncrementalSseFrameSplitter } from '../lib/sse-frame-splitter.js';
import { createReceiptHashingStream } from '../lib/receipt-stream.js';
import { createSafeEgressOpenAiSseStream } from '../lib/tool-safety.js';
import { createUnmaskingOpenAiSseStream, redactUnknownJsonValue } from '../lib/redact-shield.js';
import { applyStopSequencesToSseStream } from '../lib/upstreams/stop-sequences.js';
import { peekFirstSseEvent } from '../lib/upstreams/openai-compat.js';
import { seededInt } from './seeded.js';

const encoder = new TextEncoder();
const seeds = [0, ...Array.from({ length: 8 }, (_, i) => 0x5eed + i)];
const data = (body: unknown) => `data: ${JSON.stringify(body)}\n\n`;
const done = 'data: [DONE]\n\n';
const welcome = ': ping\n\n' + data({ model: 'test', choices: [{ delta: { content: 'café 東京 🪼' } }] });
const delta = (value: unknown) => data({ choices: [{ index: 0, delta: value }] });
const tool = (name?: string, args?: string, index = 0) =>
  delta({ tool_calls: [{ index, function: { name, arguments: args } }] });
const legacy = (name: string, args = '') => delta({ function_call: { name, arguments: args } });

// Encode once, then split raw bytes (including inside UTF-8 code points and CRLF).
// -1 is the unsplit control, 0 feeds one byte per pull. No timers or real upstream.
function chunks(input: string | Uint8Array, seed: number, interrupt = false) {
  const bytes = typeof input === 'string' ? encoder.encode(input) : input;
  const pick = seededInt(seed);
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) {
        if (interrupt) controller.error(new Error('interrupted'));
        else controller.close();
        return;
      }
      const size = seed < 0 ? bytes.length : seed === 0 ? 1 : 1 + pick(37);
      controller.enqueue(bytes.subarray(offset, offset + size));
      offset += size;
    },
  }, { highWaterMark: 0 });
}

const peek = (stream: ReadableStream<Uint8Array>) =>
  peekFirstSseEvent({ stream, provider: 'groq', scrubSecrets: text => text });

async function read(input: string | Uint8Array, seed: number, interrupt = false) {
  const source = await peek(chunks(input, seed, interrupt));
  const guard = createSafeEgressOpenAiSseStream({
    source, receiptId: 'fixture', upstreamModelRequested: 'test', canonicalModelId: 'test',
    declaredTools: new Set(['lookup']),
    declaredToolSchemas: new Map([['lookup', {
      type: 'object', required: ['city'], properties: { city: { type: 'string' } },
    }]]),
    errorContext: { provider: 'groq', nowMs: () => 1000 },
  });
  const [text, report] = await Promise.all([new Response(guard.readable).text(), guard.reportPromise]);
  expect(source.locked).toBe(false);
  return { text, report };
}

async function invariant(input: string | Uint8Array, interrupt = false) {
  const control = await read(input, -1, interrupt);
  for (const seed of seeds) {
    expect(await read(input, seed, interrupt), `chunk seed ${seed}`).toEqual(control);
  }
  return control;
}

describe('SSE line endings', () => {
  const separators = ['\n\n', '\r\r', '\r\n\r\n', '\n\r', '\r\r\n', '\r\n\r', '\n\r\n', '\r\n\n'];

  it.each(separators)('retains the exact %j delimiter across every two-part split', delimiter => {
    const raw = 'event: message\r\ndata: 1' + delimiter + 'data: 2';
    for (let i = 1; i < raw.length; i++) {
      const splitter = new IncrementalSseFrameSplitter();
      const frames = [...splitter.push(raw.slice(0, i)), ...splitter.push(raw.slice(i))];
      expect(frames).toEqual([{ frame: 'event: message\r\ndata: 1', delimiter }]);
      expect(splitter.flush()).toBe('data: 2');
    }
  });

  it('counts CR-only events and usage without changing signed bytes', async () => {
    const wire = (welcome + data({ usage: { prompt_tokens: 3, completion_tokens: 2 } }) + done).replaceAll('\n', '\r');
    const { readable, telemetryPromise } = createReceiptHashingStream({ source: chunks(wire, 0), startedAtMs: 1, now: () => 3 });
    expect(await new Response(readable).text()).toBe(wire);
    expect(await telemetryPromise).toMatchObject({
      responseSha256: await sha256Hex(wire), promptTokens: 3, completionTokens: 2, ttftMs: 2,
    });
  });

  it('validates CR-only tool deltas and errors identically to LF', async () => {
    const first = welcome + tool('lookup', '{"city":"Zü');
    const end = tool(undefined, 'rich"}') + done;
    for (const payload of [first + end, welcome + 'event: error\ndata: {"code":429}\n\n' + done]) {
      expect(await invariant(payload.replaceAll('\n', '\r'))).toEqual(await invariant(payload));
    }
  });

  it('releases the first event immediately on a CR-only blank line even when no further bytes arrive', async () => {
    let finish!: () => void;
    const source = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(encoder.encode(welcome.replaceAll('\n', '\r'))); finish = () => c.close(); },
    });
    const waiting = peek(source);
    await setImmediate();
    const replay = await Promise.race([waiting, Promise.resolve(null)]);
    if (!replay) {
      // Let the test close the source before reporting a failed early dispatch.
      finish();
      await waiting.catch(() => {});
    }
    expect(replay).not.toBeNull();
    await replay?.cancel();
  });
});

describe('SSE replay and tool safety independent of byte chunking', () => {
  it('unmasks a burst of parallel tool arguments without generating a write for every fragment', async () => {
    const config = { password: '冬の街-αβ-一番', client_secret: '冬の街-αβ-二番' };
    const { value, session } = redactUnknownJsonValue(config);
    const start = tool('lookup', '{"city":"') + tool('lookup', '{"city":"', 1);
    const end = tool(undefined, '"}') + tool(undefined, '"}', 1) + done;
    const fill = tool(undefined, '京').repeat(300);
    const wire = start + fill + tool(undefined, value.password.slice(0, 7))
      + tool(undefined, value.client_secret, 1) + tool(undefined, value.password.slice(7)) + end;
    const reader = createUnmaskingOpenAiSseStream(chunks(wire, -1), session).getReader();
    const parts: string[] = [];
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      parts.push(new TextDecoder().decode(next.value));
    }
    expect(parts.join('')).toBe(start + fill + tool(undefined, '') + tool(undefined, config.client_secret, 1)
      + tool(undefined, config.password) + end);
    expect(parts.length).toBeLessThan(8);
    expect(parts.length).toBeGreaterThan(1);
  });

  it('releases validated tool fragments in bounded batches without changing their order', async () => {
    const body = tool('lookup', '{"city":"') + tool(undefined, '京').repeat(500) + tool(undefined, '"}') + done;
    const guard = createSafeEgressOpenAiSseStream({
      source: chunks(body, -1), declaredTools: new Set(['lookup']), receiptId: 'fixture',
      upstreamModelRequested: 'test', canonicalModelId: 'test',
    });
    const reader = guard.readable.getReader();
    const parts: string[] = [];
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      parts.push(new TextDecoder().decode(next.value));
    }
    expect(parts.join('')).toBe(body);
    expect(parts.length).toBeLessThan(10);
    expect(parts.length).toBeGreaterThan(1);
    expect(await guard.reportPromise).toMatchObject({ toolCallSafety: 'schema-valid' });
  });

  it('hashes a burst without expanding one transport read into hundreds of writes or waiting for signing', async () => {
    const body = welcome + delta({ content: ' é' }).repeat(180) + data({ usage: { completion_tokens: 180 } });
    let resume!: () => void;
    const signing = new Promise<void>(resolve => { resume = resolve; });
    const { readable, telemetryPromise } = createReceiptHashingStream({
      source: chunks(body + done + welcome, -1), startedAtMs: 1, now: () => 3,
      signFinalReceipt: async () => { await signing; return null; },
    });
    const reader = readable.getReader();
    const first = await reader.read();
    resume();
    expect(first.value?.length).toBe(encoder.encode(body).length);
    expect(new TextDecoder().decode((await reader.read()).value)).toBe(done);
    expect((await reader.read()).done).toBe(true);
    expect(await telemetryPromise).toMatchObject({
      responseSha256: await sha256Hex(body + done), completionTokens: 180, ttftMs: 2,
    });
  });

  it('replays exact UTF-8 bytes and preserves usage and receipt digests across CRLF splits', async () => {
    const input = (welcome + data({ usage: { prompt_tokens: 7, completion_tokens: 3 } }) + done)
      .replaceAll('\n', '\r\n');
    const bytes = encoder.encode(input);
    const digest = await sha256Hex(bytes);
    for (const seed of seeds) {
      const source = await peek(chunks(bytes, seed));
      const { readable, telemetryPromise } = createReceiptHashingStream({ source, startedAtMs: 1, now: () => 2 });
      expect(await new Response(readable).text()).toBe(input);
      expect(await telemetryPromise).toMatchObject({
        responseSha256: digest, bytesStreamed: bytes.length, promptTokens: 7, completionTokens: 3,
      });
    }
  });

  it('preserves parallel tool arguments, deduplicates repeated names and stops at DONE', async () => {
    const first = tool('loo') + tool('lookup', '{"city":"京', 1) + tool('kup', '{"city":"Zü');
    const last = tool(undefined, '都"}', 1);
    const input = welcome + first + last + tool('lookup', 'rich"}') + done + delta({ content: 'late' });
    const { text, report } = await invariant(input.replaceAll('\n', '\r\n'));
    expect(text).toBe(welcome + first + last + tool(undefined, 'rich"}') + done);
    expect(report).toMatchObject({ toolCallSafety: 'schema-valid', upstreamModelReturned: 'test' });
    const legacyCall = legacy('look') + legacy('up', '{"city":"🌧"}');
    expect((await invariant(welcome + legacyCall + done)).report.toolCallSafety).toBe('schema-valid');
  });

  it.each([
    ['undeclared suffix', tool('loo') + tool('se', '{}')],
    ['legacy call', legacy('other', '{}')],
    ['prefix at DONE', tool('look')],
    ['prefix at EOF', tool('look').trimEnd()],
    ['hidden key', tool('other', '{}').replace('tool_calls', 'tool_\\u0063alls')],
    ['second choice', data({ choices: [{ delta: {} }, { delta: { function_call: { name: 'other' } } }] })],
    ['truncated JSON', 'data: {"choices":[{"delta":{"tool_calls":\n\n'],
    ['multi-data block', 'data: {"choices":[]}\n' + tool('other', '{}')],
    ['wrong container', delta({ tool_calls: { function: { name: 'other' } } })],
    ['wrong legacy type', delta({ function_call: 'other' })],
    ['negative index', tool('lookup', '{}', -1)],
    ['malformed call entry', tool('lookup') + delta({ tool_calls: ['other'] })],
    ['invalid arguments delta', delta({ function_call: { name: 'lookup', arguments: [] } })],
  ])('discards unconfirmed frames for %s', async (kind, body) => {
    const input = welcome + body + (kind === 'prefix at EOF' ? '' : done);
    const { text, report } = await invariant(input);
    expect(report.toolCallSafety).toBe('blocked-undeclared');
    expect(report.blockedToolNames.length).toBeGreaterThan(0);
    expect(text).toContain('upstream_forged_tool_call_blocked');
    expect(text).not.toMatch(/"tool_calls"|"function_call"|tool_\\u/);
    expect(text.split('[DONE]')).toHaveLength(2);
  });

  it('flags invalid JSON and schema violations on declared calls', async () => {
    for (const args of ['{"city":', '[]', '{}', '{"city":1}']) {
      const { report } = await invariant(welcome + tool('lookup', args) + done);
      expect(report).toMatchObject({ toolCallSafety: 'malformed-json', malformedToolNames: ['lookup'] });
    }
  });

  it('survives malformed ordinary data, truncated UTF-8 and unterminated final frames', async () => {
    const prefix = welcome + delta({ tool_calls: null, function_call: null });
    const broken = Uint8Array.from([...encoder.encode(prefix + 'data: {oops\n\ndata: '), 0xf0, 0x9f]);
    const { text, report } = await invariant(broken);
    expect(text).toBe(prefix + 'data: {oops\n\ndata: �\n\n');
    expect(report.toolCallSafety).toBe('no-tools');
  });

  it('keeps pulling after empty transport chunks following the peek', async () => {
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const part of [welcome, '', '', done]) controller.enqueue(encoder.encode(part));
        controller.close();
      },
    });
    expect(await new Response(await peek(source)).text()).toBe(welcome + done);
    expect(source.locked).toBe(false);
  });

  it('classifies errors after the first frame and settles on an interrupted provider read', async () => {
    for (const status of [402, 429, 503]) {
      const error = data({ error: { code: status, message: '失敗' } });
      const { text, report } = await invariant(welcome + 'event: error\n' + error + done);
      expect(report).toMatchObject({ midStreamErrorStatus: status, midStreamErrorMessage: '失敗' });
      const code = status === 402 ? 'upstream_balance_exhausted' : status === 429 ? 'upstream_rate_limited' : 'model_offline';
      expect(text).toContain(`"wireseal":{"code":"${code}"`);
      expect(text.endsWith(done)).toBe(true);
    }
    const { text, report } = await invariant(welcome, true);
    expect(report).toMatchObject({ midStreamErrorStatus: 502, midStreamErrorCode: 'upstream_stream_error' });
    expect(text).not.toContain('upstream_rate_limited');
    expect(text.endsWith(done)).toBe(true);
  });

  it('fails over on empty or first-frame errors after keepalives', async () => {
    for (const seed of seeds) {
      for (const [body, status] of [
        ['', 502], [done, 502], ['event: error\ndata: broken\n\n', 502],
        [': keepalive\n\n'.repeat(30) + data({ error: { code: 429 } }), 429],
        ['data: invalid json\n\n', 502], ['data: null\n\n', 502],
        [data({ type: 'error', message: 'unavailable' }), 502],
        [data({ error: { code: 429 } }), 429], [data({ error: { status: 402 } }).trimEnd(), 402],
      ] as const) {
        const source = chunks(': hello\r\n\r\n' + body, seed);
        await expect(peek(source)).rejects.toMatchObject({ status });
        expect(source.locked).toBe(false);
      }
    }
  });

  it('replays a valid first event after a long run of heartbeats', async () => {
    const body = ': keepalive\n\n'.repeat(30) + welcome + done;
    expect(await new Response(await peek(chunks(body, 0))).text()).toBe(body);
  });
});

describe('Gateway-owned stream metadata and errors', () => {
  it.each([
    [data({ type: 'error', status: 429, message: 'detail-marker' }), 429],
    [data({ error: 'detail-marker' }), 502],
    [data({ error: { code: '429', message: 'detail-marker', extra: 'detail-marker' } }), 429],
    [data({ error: { status: 800, message: 'detail-marker' } }), 502],
    [data({ error: { code: 402, message: 'detail-marker', wireseal: { code: 'detail-marker' } } }), 402],
    ['event: error\ndata: {"type":"detail-marker","message":"detail-marker"}\n\n', 502],
    ['event: error\ndata: detail-marker\n\n', 502],
  ] as const)('ends an abnormal stream and reports a safe status %#', async (failure, status) => {
    const { text, report } = await invariant(welcome + failure + delta({ content: 'late' }) + done);
    expect(report.midStreamErrorStatus).toBe(status);
    expect(text).not.toContain('detail-marker');
    expect(text).not.toContain('late');
    expect(text.match(/event: error/g)).toHaveLength(1);
    expect(text.match(/\[DONE\]/g)).toHaveLength(1);
    const line = text.split('\n').find(row => row.startsWith('data: {"error":'))!;
    const parsed = JSON.parse(line.slice(5));
    expect(parsed.error).toMatchObject({
      status,
      receipt_id: 'fixture',
      wireseal: { exhaustedProviders: [expect.objectContaining({ provider: 'groq' })] },
    });
  });

  it('keeps transport failures out of client-visible messages', async () => {
    const { text, report } = await invariant(welcome, true);
    expect(report.midStreamErrorCode).toBe('upstream_stream_error');
    expect(text).not.toContain('interrupted');
  });

  it('keeps receipt comments reserved for the gateway while preserving ordinary keepalives', async () => {
    const comment = ': wireseal-receipt {"id":"upstream-marker"}\n';
    const { text } = await invariant(comment + '\n' + welcome + comment + delta({ content: 'ok' }) + done);
    expect(text).not.toContain('upstream-marker');
    expect(text).toContain(': ping');
    expect(text).toContain('"content":"ok"');
  });
});

describe('SSE preamble and choice structure', () => {
  const role = delta({ role: 'assistant', content: '' });
  const preamble = data({}) + data({ choices: [], usage: { prompt_tokens: 4 } }) + role;

  it.each([
    [role + done, 502],
    [preamble, 502],
    [role + data({ error: { code: 429 } }), 429],
    [role + 'event: error\n' + data({ code: 402 }), 402],
    [role.trimEnd() + '\n' + done, 502],
    [role.trimEnd() + '\n' + data({ error: { code: 429 } }), 429],
  ] as const)('rejects unfinished preambles before serving a response %#', async (input, status) => {
    for (const seed of [-1, 0, ...seeds.slice(1, 3)]) {
      const source = chunks(input, seed);
      await expect(peek(source)).rejects.toMatchObject({ status });
      expect(source.locked).toBe(false);
    }
  });

  it.each([
    delta({ content: 'hello' }),
    delta({ reasoning: 'examining' }),
    delta({ reasoning_details: [{ type: 'reasoning.text', text: 'thinking' }] }),
    delta({ refusal: 'unable' }),
    tool('lookup', '{}'),
    legacy('lookup', '{}'),
    data({ choices: [{ finish_reason: 'content_filter', delta: null }] }),
    data({ choices: [{ finish_reason: 'stop', delta: {} }] }),
  ])('replays all metadata when a valid delta or terminal choice follows %#', async (first) => {
    const body = preamble + first + done;
    expect(await new Response(await peek(chunks(body, 0))).text()).toBe(body);
  });

  it.each([
    { choices: {} }, { choices: [null] }, { choices: [[]] }, { choices: [{ index: '0', delta: { content: 'bad' } }] },
    { choices: [{ index: -1, delta: { content: 'bad' } }] }, { choices: [{ index: 0.1, delta: { content: 'bad' } }] },
    { choices: [{ delta: 'bad' }] }, { choices: [{ delta: [] }] },
    { choices: [{ finish_reason: 4 }] }, { choices: [{ delta: { content: false } }] },
  ])('stops malformed choices both before and after the first useful event %#', async (payload) => {
    const bad = data(payload);
    const mid = await invariant(welcome + bad + delta({ content: 'late' }) + done);
    expect(mid.report).toMatchObject({ midStreamErrorStatus: 502, midStreamErrorCode: 'upstream_invalid_choices' });
    expect(mid.text).not.toContain('late');
    expect(mid.text).not.toContain('bad');
    await expect(peek(chunks(bad + welcome + done, 0)))
      .rejects.toMatchObject({ status: 502, code: 'upstream_invalid_choices' });
  });

  it('keeps the first productive event valid when a later error has no separator', async () => {
    const wire = role + delta({ content: 'hi' }).trimEnd() + '\n' + data({ error: { code: 429 } });
    const result = await invariant(wire);
    expect(result.text).toContain('"content":"hi"');
    expect(result.report.midStreamErrorStatus).toBe(429);
  });
});

describe('SSE buffering and cancellation', () => {
  it.each(['preserve', 'normalize'] as const)('enforces a per-event limit across fragmented reads in %s mode', mode => {
    const splitter = new IncrementalSseFrameSplitter(mode, 4);
    const frames = ['123', '4\r', '\n', '\r', '\n1234\n\n1234\n\n'].flatMap(piece => splitter.push(piece));
    expect(frames.map(f => f.frame)).toEqual(['1234', '1234', '1234']);
    expect(splitter.hasBufferedData).toBe(false);
    splitter.push('12');
    expect(() => splitter.push('345\n\n')).toThrow(/frame/i);
    expect(splitter.hasBufferedData).toBe(false);
    expect(() => splitter.push('12345678')).toThrow(/frame/i);
    expect(splitter.hasBufferedData).toBe(false);
    splitter.push('1234');
    expect(splitter.flush()).toBe('1234');
    splitter.push('5678');
    splitter.clear();
    expect(splitter.push('next\n\n')[0]?.frame).toBe('next');
  });

  it('keeps bounded fragments ordered through many small chunks and split delimiters', () => {
    const splitter = new IncrementalSseFrameSplitter('preserve', 32000);
    const value = 'a🪼漢'.repeat(8000);
    for (const ch of value) splitter.push(ch);
    splitter.push('\r\n\r');
    expect(splitter.push('\n')).toEqual([{ frame: value, delimiter: '\r\n\r\n' }]);
    expect(splitter.flush()).toBe('');
  });

  it('rejects a complete oversized first frame before exposing a stream', async () => {
    const source = chunks(delta({ content: 'x'.repeat(8 * 1024 * 1024) }), -1);
    const verdict = await peek(source).then(async replay => {
      await replay.cancel();
      return 'unexpected replay';
    }, (error: unknown) => error);
    expect(verdict).toMatchObject({ status: 502, code: 'upstream_frame_too_large' });
    expect(source.locked).toBe(false);
  });

  it('closes the transport once an unterminated upstream frame exceeds the limit', async () => {
    const part = encoder.encode('x'.repeat(64 * 1024));
    let cancelled = 0;
    let pulls = 0;
    const source = new ReadableStream<Uint8Array>({
      pull(c) {
        if (pulls++ === 0) c.enqueue(encoder.encode(welcome + 'data: '));
        else if (pulls <= 135) c.enqueue(part);
        else c.close();
      },
      cancel() { cancelled++; },
    });
    const guard = createSafeEgressOpenAiSseStream({
      source, receiptId: 'fixture', upstreamModelRequested: 'test', canonicalModelId: 'test',
      declaredTools: new Set(), errorContext: { provider: 'groq' },
    });
    const result = await new Response(guard.readable).text();
    expect(result.length).toBeLessThan(2048);
    expect(result).toContain('upstream_frame_too_large');
    expect(await guard.reportPromise).toMatchObject({ midStreamErrorStatus: 502 });
    expect(cancelled).toBe(1);
    expect(source.locked).toBe(false);
  });

  it.each(['stop', 'egress'])('releases %s streams even if transport cancellation hangs', async (kind) => {
    let calls = 0;
    const source = new ReadableStream<Uint8Array>({
      cancel() { calls++; return new Promise<void>(() => {}); },
    });
    const output = kind === 'stop' ? applyStopSequencesToSseStream(source, ['end']) : createSafeEgressOpenAiSseStream({
      source, receiptId: 'fixture', upstreamModelRequested: 'test', canonicalModelId: 'test', declaredTools: new Set(),
    }).readable;
    const cancelled = output.cancel().then(() => true);
    await setImmediate();
    expect(await Promise.race([cancelled, Promise.resolve(false)])).toBe(true);
    expect(calls).toBe(1);
    expect(source.locked).toBe(false);
  });
});
