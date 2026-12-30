// SPDX-License-Identifier: AGPL-3.0-only
import { setImmediate } from 'node:timers/promises';
import { ALL_MODELS, LLM_PROVIDER_IDS } from '@wireseal/shared';
import { describe, expect, it, vi } from 'vitest';
import { createReceiptHashingStream } from '../lib/receipt-stream.js';
import { createSafeEgressOpenAiSseStream } from '../lib/tool-safety.js';
import { dispatchToUpstream, extractCachedReadTokens } from '../lib/upstreams/index.js';
import { createBaseTestEnv } from './helpers.js';

const event = (payload: unknown) => 'data: ' + JSON.stringify(payload) + '\r\n\r\n';
const routes = ALL_MODELS.flatMap(model => model.routes);

// Test adapter behavior with synthetic replies, independently of live model availability.
describe.each(LLM_PROVIDER_IDS)('%s response contract', provider => {
  const google = provider === 'google-ai-studio';
  const route = routes.find(r => r.provider === provider) ?? {
    provider, upstreamModelId: 'fixture', requiresUserCredential: true, zeroKyc: true,
    supportsLogprobs: false, probeTrack: 'track-b-behavioral', privacyPolicy: 'upstream-trains', priority: 1,
  } as const;
  const first = event(google ? { candidates: [{ content: { parts: [{ text: '東京' }] } }] }
    : { choices: [{ index: 0, delta: { content: '東京' } }] });
  async function invoke(response: Response, stream = true) {
    return dispatchToUpstream({
      route, servedModelId: 'fixture', env: createBaseTestEnv(), nowMs: Date.now(),
      apiKey: provider === 'cloudflare-workers-ai' ? '0'.repeat(32) + ':synthetic' : 'fixture',
      request: { model: 'fixture', stream, messages: [{ role: 'user', content: 'hello' }] },
      fetchImpl: async (_, init) => {
        expect(init?.redirect).toBe('manual');
        return response;
      },
    });
  }

  async function streamReply(wire: string) {
    const res = await invoke(new Response(wire, { headers: { 'Content-Type': 'text/event-stream' } }));
    if (!res.stream) throw new Error('expected stream');
    const safe = createSafeEgressOpenAiSseStream({
      source: res.body, rawModelOverridePromise: res.rawModelPromise, receiptId: 'fixture',
      protocol: 'openai', declaredTools: new Set(['lookup']), upstreamModelRequested: route.upstreamModelId,
      canonicalModelId: 'fixture',
    });
    const hashed = createReceiptHashingStream({ source: safe.readable, startedAtMs: 1, now: () => 2 });
    const body = await new Response(hashed.readable).text();
    return { body, report: await safe.reportPromise, stats: await hashed.telemetryPromise };
  }

  it('agrees on tool arguments and token counts for JSON and SSE', async () => {
    const args = { city: '東京' };
    const tool = { name: 'lookup', arguments: JSON.stringify(args) };
    const message = { role: 'assistant', content: null, tool_calls: [{ type: 'function', id: 'one', function: tool }] };
    const json = google ? {
      candidates: [{ content: { parts: [{ functionCall: { name: 'lookup', args } }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 2, thoughtsTokenCount: 1, cachedContentTokenCount: 4 },
    } : {
      choices: [{ index: 0, message, finish_reason: 'tool_calls' }],
      usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10, prompt_tokens_details: { cached_tokens: 4 } },
    };
    const direct = await invoke(Response.json(json), false);
    if (direct.stream) throw new Error('expected JSON');
    expect(direct.completion.choices[0]?.message.tool_calls?.[0]?.function).toEqual(tool);
    expect(direct.completion.usage).toMatchObject({ prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 });
    expect(extractCachedReadTokens(direct.completion.usage)).toBe(4);
    const wire = google ? event(json) : event({ choices: [{ index: 0, delta: message, finish_reason: 'tool_calls' }] })
      + event({ choices: [], usage: json.usage }) + 'data: [DONE]\n\n';
    const { body, stats, report } = await streamReply(wire);
    expect(body).toContain(JSON.stringify(tool.arguments));
    expect(stats).toMatchObject({ promptTokens: 7, completionTokens: 3, cachedTokens: 4, finishReasons: ['tool_calls'] });
    expect(report.toolCallSafety).toBe('schema-valid');
  });

  it.each(['application/json', 'application/problem+json; charset=UTF-8'])(
    'classifies a %s error before the first event', async contentType => {
      const error = { code: 429, message: 'slow down' };
      await expect(invoke(Response.json({ error }, { headers: { 'Content-Type': contentType } })))
        .rejects.toMatchObject({ provider, status: 429 });
    },
  );

  it('stops at a mid-stream rate limit and keeps upstream diagnostics out of the public reply', async () => {
    const { body, report } = await streamReply(first + event({ error: { code: 429, message: 'private detail' } }) + first);
    expect(report.midStreamErrorStatus).toBe(429);
    expect(body.match(/東京/g)).toHaveLength(1);
    expect(body).not.toContain('private detail');
    expect(body.match(/\[DONE\]/g)).toHaveLength(1);
  });

  it('cancels the upstream and settles model metadata when the client leaves after a delta', async () => {
    const cancel = vi.fn();
    const source = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(new TextEncoder().encode(first)); }, cancel,
    });
    const result = await invoke(new Response(source, { headers: { 'Content-Type': 'text/event-stream' } }));
    if (!result.stream) throw new Error('expected stream');
    await result.body.cancel();
    await setImmediate();
    expect(cancel).toHaveBeenCalledOnce();
    expect(source.locked).toBe(false);
    if (result.rawModelPromise) {
      expect(await Promise.race([result.rawModelPromise, Promise.resolve('pending')])).toBeNull();
    }
  });
});
