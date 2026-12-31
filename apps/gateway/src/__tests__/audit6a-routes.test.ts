// SPDX-License-Identifier: AGPL-3.0-only
import { setImmediate } from 'node:timers/promises';
import {
  getModelById,
  InMemoryReceiptStore,
  sha256Hex,
  verifyReceipt,
  WIRESEAL_HEADERS as H,
  type IncidentRecord,
  type UpstreamProviderId,
} from '@wireseal/shared';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createGatewayApp, type CreateGatewayAppOptions } from '../index.js';
import type { Context } from 'hono';
import { readBoundedRequestBytes, readBoundedRequestText } from '../lib/body-limit.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import * as observability from '../lib/observability-broadcast.js';
import { KV_MODELS_HEALTH_KEY, recordProviderMaintenanceOutage, resetCatalogSyncCacheForTests } from '../lib/catalog-sync.js';
import { resetUserCombosCacheForTests } from '../lib/combos.js';
import { parseCachedLlmReply, resetEdgeResponseCacheForTests } from '../lib/edge-cache.js';
import { createReceiptHashingStream } from '../lib/receipt-stream.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { resetModelStatusCacheForTests, resetSessionAffinityCacheForTests } from '../lib/router.js';
import { getSigningKeyMaterial } from '../lib/signing.js';
import { resetStatusRouteCacheForTests } from '../routes/status.js';
import { startStandaloneServer } from '../standalone.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createSseStream,
  MockAnalyticsEngine,
  MockEdgeCache,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

const now = Date.parse('2026-12-27T12:00:00Z');
const primary = 'z-ai/glm-5.3:free';
const second = 'prime-intellect/intellect-4:free';
const chat = { model: primary, messages: [{ role: 'user', content: 'hi' }] };
const decision = {
  model: 'wireseal/decision',
  state: { today: true },
  questions: { ok: { type: 'predicate', criteria: { true: 'yes', false: 'no' } } },
};
const decisionModel = 'perplexity/pplx-decider-v1.3:free';
const answers = { answers: { ok: true } };
const cached = { [H.CACHE]: 'true' };
const persist = { [H.PERSIST_RECEIPT]: 'true' };
const sync = { ...persist, 'x-wireseal-sync-receipt': 'true' };
const receiptPath = '/v1/receipts/rcpt_1234567890123456';

beforeEach(() => {
  resetAuthCachesForTests();
  resetCatalogSyncCacheForTests();
  resetModelStatusCacheForTests();
  resetSessionAffinityCacheForTests();
  resetUserCombosCacheForTests();
  resetEdgeResponseCacheForTests();
  resetFallbackQuotaLimiterForTests();
  resetStatusRouteCacheForTests();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => { open = resolve; });
  return { wait, open };
}

function rpc(method: string, id: string | number | null = 1, params?: unknown) {
  return { jsonrpc: '2.0', method, id, params };
}

function tool(name: string, args: Record<string, unknown>, id: number | string = 1) {
  return rpc('tools/call', id, { name, arguments: args });
}

function completion(model: string, content: string | null) {
  return Response.json({
    id: 'chatcmpl_audit6a',
    object: 'chat.completion',
    created: now / 1000,
    model,
    choices: [{
      index: 0,
      message: { role: 'assistant', content, reasoning_content: 'thinking' },
      finish_reason: content === null ? 'length' : 'stop',
    }],
    usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
  });
}

async function setup(
  options: CreateGatewayAppOptions = {},
  providers: UpstreamProviderId[] = ['openrouter'],
  sampleRate = '0',
  rateLimitTpd?: number,
) {
  const kv = new MockKVNamespace();
  const apiKey = 'wsl_live_audit6a_routes_fixture';
  await seedApiKeyInKv(kv, apiKey, { id: 'key_audit6a', userId: 'user_audit6a', rateLimitTpd });
  const env = createBaseTestEnv({
    GATEWAY_KV: kv,
    RECEIPT_STORE_DRIVER: 'memory',
    RECEIPT_PERSIST_SAMPLE_RATE: sampleRate,
  });
  const store = new InMemoryReceiptStore();
  const used = vi.fn(async () => {});
  const fetchImpl = vi.fn<typeof fetch>(options.fetchImpl ?? (async () => Response.json(answers)));
  const ctx = createMockExecutionContext();
  const app = createGatewayApp({
    now: () => now,
    receiptStore: store,
    onApiKeyUsed: used,
    sleepImpl: async () => {},
    resolveUserCredentials: async () => providers.map((provider) => ({
      provider,
      apiKey:
        provider === 'cloudflare-workers-ai'
          ? 'a1b2c3d4e5f60718293a4b5c6d7e8f90:cf_fixture'
          : 'fixture',
      keyLabel: 'personal',
      quotaSource: 'byok' as const,
    })),
    ...options,
    fetchImpl,
  });
  const authorization = 'Bearer ' + apiKey;
  function post(path: string, body: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) {
    return app.request(path, {
      method: 'POST',
      headers: {
        authorization,
        ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        Accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: body instanceof FormData ? body : JSON.stringify(body),
      signal,
    }, env, ctx.executionCtx);
  }
  function upload(path: string, type: string, signal: AbortSignal, body: ReadableStream<Uint8Array>) {
    const init = { method: 'POST', headers: { authorization, 'Content-Type': type }, signal, body, duplex: 'half' };
    return app.request(path, init, env, ctx.executionCtx);
  }
  function get(path: string, headers: Record<string, string> = {}) {
    return app.request(path, { headers: { authorization, ...headers } }, env, ctx.executionCtx);
  }
  async function call(name: string, args: Record<string, unknown>, path = '/mcp') {
    const res = await post(path, tool(name, args));
    expect(res.status).toBe(200);
    const reply = await res.json() as { result: { isError: boolean; structuredContent: Record<string, unknown> } };
    expect(reply.result).toBeDefined();
    return reply.result;
  }
  function trackLeases() {
    const lease = { allowed: true, leaseId: 'lease-1', expiresAtMs: now + 60_000 };
    const stub = {
      fetch: vi.fn(async () => new Response(null, { status: 404 })),
      acquireWithCooldowns: vi.fn(async () => ({ lease, activeCooldowns: [] })),
      acquire: vi.fn(async () => lease),
      release: vi.fn(async (_input: unknown) => ({})),
      releaseAndRecordCall: vi.fn(async (_input: unknown) => ({})),
    };
    env.QUOTA_DO = { idFromName: (name) => name, get: () => stub };
    return stub;
  }
  return { kv, env, post, get, upload, call, fetchImpl, used, store, trackLeases, flush: ctx.flushWaitUntil };
}

describe('Request-wide fallback policy', () => {
  it.each([
    ['/v1/chat/completions', chat],
    ['/v1/responses', { input: 'hi', model: primary }],
    ['/v1/messages', { ...chat, max_tokens: 80 }],
    ['/v1/messages/count_tokens', chat],
    ['/v1/decisions', decision],
    ['/mcp', tool('wireseal_delegate_subtask', { prompt: 'hi', model: primary })],
  ] as const)('does not replace a durable daily budget with an empty isolate on %s', async (path, body) => {
    const { post, trackLeases, fetchImpl } = await setup({}, ['openrouter'], '0', 100_000);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const quota = trackLeases();
    const failure = new Error('Network connection lost.');
    quota.acquire.mockRejectedValue(failure);
    quota.acquireWithCooldowns.mockRejectedValue(failure);
    const res = await post(path, body);
    if (path === '/mcp') {
      expect(await res.json()).toMatchObject({ result: { isError: true, structuredContent: {
        status: 503, code: 'quota_coordinator_unavailable',
      } } });
    } else {
      expect(res.status).toBe(503);
      expect(res.headers.get('Retry-After')).toBe('1');
      expect(await res.json()).toMatchObject({ error: { code: 'quota_coordinator_unavailable' } });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  const model = 'google/gemma-4-26b-a4b-it:free';
  const options = { model: model + ':never-stop:fast', provider: {
    order: ['vaaya', 'openrouter'], allow_fallbacks: true,
  } };
  const noFallback = { [H.ALLOW_FALLBACK]: 'FALSE' };

  it.each([
    ['/v1/chat/completions', { ...chat, ...options }],
    ['/v1/responses', { input: 'hi', ...options }],
    ['/v1/messages', { ...chat, max_tokens: 80, ...options }],
    ['/mcp', tool('wireseal_delegate_subtask', { prompt: 'hi', ...options })],
  ] as const)('sends one attempt on %s when a header disables a requested hedge', async (path, body) => {
    const { post, fetchImpl, flush } = await setup({
      fetchImpl: async () => new Response(null, { status: 502 }),
    }, ['vaaya', 'openrouter']);
    const res = await post(path, body, noFallback);
    if (path === '/mcp') expect(await res.json()).toMatchObject({ result: { isError: true } });
    else expect(res.status).toBe(502);
    await flush();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('explains the same single attempt without dispatching', async () => {
    const { post, fetchImpl } = await setup({}, ['vaaya', 'openrouter']);
    const res = await post('/v1/route/explain', options, noFallback);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ eligibleCandidates: [{ model, provider: 'vaaya' }] });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ['header opt-in', {}, true],
    ['body veto', { allow_fallbacks: false }, false],
  ] as const)('uses the MCP fallback policy for a pinned model (%s)', async (_, provider, allowed) => {
    const { post, fetchImpl, flush } = await setup({
      fetchImpl: async () => new Response(null, { status: 502 }),
    });
    const res = await post('/mcp', tool('wireseal_delegate_subtask', {
      prompt: 'hi', model: primary, provider,
    }), { [H.ALLOW_FALLBACK]: 'true' });
    expect(await res.json()).toMatchObject({ result: { isError: true } });
    await flush();
    if (allowed) expect(fetchImpl.mock.calls.length).toBeGreaterThan(1);
    else expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('retains same-model failover without an override', async () => {
    const { post, fetchImpl, flush } = await setup({
      fetchImpl: async (url) => new URL(String(url)).hostname.includes('openrouter')
        ? completion(model, 'done') : new Response(null, { status: 502 }),
    }, ['vaaya', 'openrouter']);
    const res = await post('/v1/chat/completions', { ...chat, model, provider: options.provider });
    expect(res.status).toBe(200);
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe('Explicit provider allowlists', () => {
  it.each([[], [42], [' '], null, true, ' ', ','].map((only) => ({ only })))(
    'does not broaden an empty or malformed allowlist (%#)', async (provider) => {
      const { post, fetchImpl } = await setup({ fetchImpl: async () => completion(primary, 'unexpected') });
      const res = await post('/v1/chat/completions', { ...chat, provider });
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ error: { code: 'provider_routing_no_match' } });
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it('does not replace an explicitly blank header with a body default', async () => {
    const { post, fetchImpl } = await setup({ fetchImpl: async () => completion(primary, 'unexpected') });
    const res = await post('/v1/responses', { model: primary, input: 'hi', provider: { only: ['openrouter'] } },
      { [H.PROVIDER_ONLY]: '' });
    expect(res.status).toBe(422);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('keeps strict retention on an empty allowlist', async () => {
    const { post, fetchImpl } = await setup({}, ['vaaya']);
    const res = await post('/v1/messages', {
      ...chat, model: 'google/gemma-4-26b-a4b-it:free:zdr', max_tokens: 80, provider: { only: [] },
    });
    expect(res.status).toBe(422);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('applies empty lists before media dispatch', async () => {
    const { post, fetchImpl } = await setup();
    const res = await post('/v1/decisions', { ...decision, provider: { only: [] } });
    expect(res.status).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects a blank provider in MCP delegation', async () => {
    const { call, fetchImpl } = await setup({ fetchImpl: async () => completion(primary, 'unexpected') });
    const result = await call('wireseal_delegate_subtask', {
      prompt: 'hi', model: primary, provider: { only: ['  '] },
    });
    expect(result.isError).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('accepts a normalized nonempty intersection', async () => {
    const { post, fetchImpl } = await setup({ fetchImpl: async () => completion(primary, 'ok') });
    const res = await post('/v1/chat/completions', { ...chat, provider: { only: ['openrouter', 'unknown'] } },
      { [H.PROVIDER_ONLY]: 'OpenRouter, groq' });
    expect(res.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('cannot replay a cached answer outside an empty allowlist', async () => {
    const entry = {
      bodyText: await completion(primary, 'ok').text(), contentType: 'application/json',
      upstreamProvider: 'openrouter', modelServed: primary, proofTier: 'T1-Audited' as const,
      quotaSource: 'byok' as const, promptTokens: 3, completionTokens: 2,
      cachedAtMs: now, expiresAtMs: now + 60_000,
    };
    const options = { protocol: 'chat' as const, pinnedModel: primary };
    expect(parseCachedLlmReply(entry, options)).not.toBeNull();
    expect(parseCachedLlmReply(entry, { ...options, providerPrefs: { only: [] } })).toBeNull();
  });
});

describe('Stream completion status', () => {
  const cases = [
    ['/v1/chat/completions', chat, 'upstream_stream_error'],
    ['/v1/messages', { ...chat, max_tokens: 80 }, 'upstream_stream_error'],
    ['/v1/responses', { model: primary, input: 'hi' }, '"reason":"upstream_eof"'],
  ] as const;
  const frame = (value: string, reason: string | null = null) =>
    'data: ' + JSON.stringify({
      model: primary, choices: [{ index: 0, delta: { content: value }, finish_reason: reason }],
    }) + '\n\n';

  async function streamed(path: string, body: object, parts: string[]) {
    const { env, post, trackLeases, flush, store } = await setup({
      fetchImpl: async () => new Response(createSseStream(parts), { headers: { 'Content-Type': 'text/event-stream' } }),
    });
    const usage = new MockAnalyticsEngine();
    env.USAGE_AE = usage;
    const quota = trackLeases();
    const res = await post(path, { ...body, stream: true }, {
      ...persist, 'anthropic-version': '2023-06-01', [H.PROVIDER_ONLY]: 'openrouter',
    });
    expect(res.status).toBe(200);
    const wire = await res.text();
    await flush();
    const receipt = await store.getReceipt(res.headers.get(H.RECEIPT_ID)!);
    expect(receipt?.responseSha256).toBe(await sha256Hex(wire.replace(/^: wireseal-receipt .*\n\n/m, '')));
    return { wire, quota, statuses: usage.points.map(point => point.doubles?.[0]) };
  }

  it.each(cases)('records premature EOF as a provider failure on %s', async (path, body, marker) => {
    const { wire, statuses, quota } = await streamed(path, body, [frame('partial')]);
    expect(wire).toContain('partial');
    expect(wire).toContain(marker);
    expect(wire).not.toMatch(/message_stop|response\.completed/);
    expect(statuses).toEqual([502]);
    expect(quota.releaseAndRecordCall).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 502 }));
  });

  it.each(cases)('accepts a final finish reason or DONE without miscounting on %s', async (path, body) => {
    for (const end of [frame('', 'stop'), 'data: [DONE]\n\n']) {
      const { wire, statuses } = await streamed(path, body, [frame('complete'), end]);
      expect(wire).not.toMatch(/upstream_stream_error|upstream_eof/);
      expect(statuses).toEqual([200]);
    }
  });

  it.each(['', '{"p":"a"'])('keeps partial tool input %j incomplete on the Responses API', async partial => {
    const incomplete = { index: 0, id: 'tc', type: 'function', function: { name: 'read', arguments: partial } };
    const [path, body] = cases[2];
    const { wire } = await streamed(path, {
      ...body, tools: [{ type: 'function', name: 'read', parameters: { type: 'object' } }],
    }, [frame('partial'), 'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [incomplete] } }] }) + '\n\n']);
    const event = wire.split('\n').find(line => line.startsWith('data: {') && line.includes('"type":"response.incomplete"'));
    const output = JSON.parse(event!.slice(6)).response.output;
    expect(output.find((item: { type: string }) => item.type === 'function_call')).toMatchObject({
      arguments: incomplete.function.arguments, status: 'incomplete',
    });
  });
});

describe('Request cancellation after SSE headers', () => {
  it.each([
    ['/v1/chat/completions', chat],
    ['/v1/messages', { ...chat, max_tokens: 80 }],
    ['/v1/responses', { model: primary, input: 'hi' }],
  ] as const)('reconciles one 499 without archiving a partial reply on %s', async (path, body) => {
    const client = new AbortController();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const { env, post, trackLeases, store, flush } = await setup({
      fetchImpl: async () => new Response(new ReadableStream<Uint8Array>({
        start(c) {
          const chunk = { model: primary, choices: [{ index: 0, delta: { content: 'first' } }] };
          c.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(chunk) + '\n\n'));
        },
        cancel,
      }), { headers: { 'Content-Type': 'text/event-stream' } }),
    });
    const usage = new MockAnalyticsEngine();
    env.USAGE_AE = usage;
    const quota = trackLeases();
    const res = await post(path, { ...body, stream: true }, {
      ...persist, 'anthropic-version': '2023-06-01', [H.PROVIDER_ONLY]: 'openrouter',
    }, client.signal);
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    expect((await reader.read()).done).toBe(false);
    client.abort();
    await setImmediate();
    expect(cancel).toHaveBeenCalledOnce();
    await expect(reader.read()).rejects.toMatchObject({ name: 'AbortError' });
    await flush();
    expect(usage.points.map(point => point.doubles?.[0])).toEqual([499]);
    expect(quota.release).toHaveBeenCalledOnce();
    expect(quota.releaseAndRecordCall).not.toHaveBeenCalled();
    expect(await store.getReceipt(res.headers.get(H.RECEIPT_ID)!)).toBeNull();
  });

  it('settles consumer cancellation even when the underlying source never finishes cleanup', async () => {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const source = new ReadableStream<Uint8Array>({ cancel });
    const { readable, telemetryPromise } = createReceiptHashingStream({ source, startedAtMs: now, now: () => now });
    const pending = readable.cancel();
    await setImmediate();
    expect(await Promise.race([pending, Promise.resolve('waiting')])).toBeUndefined();
    expect(cancel).toHaveBeenCalledOnce();
    expect(source.locked).toBe(false);
    expect(await telemetryPromise).toMatchObject({ aborted: true });
  });

  it('discards a signature which finished after the reader left', async () => {
    const signing = gate();
    const finish = gate();
    const persistFinalReceipt = vi.fn(async () => 'confirmed' as const);
    const { readable, telemetryPromise } = createReceiptHashingStream({
      source: createSseStream(['data: [DONE]\n\n']), startedAtMs: now, now: () => now,
      signFinalReceipt: async () => {
        signing.open();
        await finish.wait;
        return {} as never;
      },
      persistFinalReceipt,
    });
    await signing.wait;
    await readable.cancel();
    finish.open();
    await setImmediate();
    expect(await telemetryPromise).toMatchObject({ aborted: true });
    expect(persistFinalReceipt).not.toHaveBeenCalled();
  });

  it.each(['pre-abort', 'success', 'failure'])('detaches the signal listener after %s', async mode => {
    const client = new AbortController();
    const remove = vi.spyOn(client.signal, 'removeEventListener');
    const cancel = vi.fn();
    if (mode === 'pre-abort') client.abort();
    const options = {
      source: new ReadableStream<Uint8Array>({
        pull(c) {
          if (mode === 'failure') c.error(new Error('interrupted'));
          else c.close();
        }, cancel,
      }),
      signal: client.signal, startedAtMs: now, now: () => now,
    };
    const { telemetryPromise, readable } = createReceiptHashingStream(options);
    const [stats, read] = await Promise.allSettled([telemetryPromise, new Response(readable).text()]);
    if (mode === 'pre-abort') {
      expect(stats).toMatchObject({ status: 'fulfilled', value: { aborted: true } });
      expect(cancel).toHaveBeenCalledOnce();
    } else {
      expect(stats.status).toBe(mode === 'failure' ? 'rejected' : 'fulfilled');
      expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    }
    expect(read.status).toBe(mode === 'success' ? 'fulfilled' : 'rejected');
  });
});

describe('Bounded inbound reads and remote audio', () => {
  it.each([
    ['/v1/chat/completions', 'application/json'],
    ['/v1/messages', 'application/json'],
    ['/v1/responses', 'application/json'],
    ['/v1/audio/transcriptions', 'multipart/form-data; boundary=a'],
    ['/v1/sandbox/chat/completions', 'application/json'],
    ['/mcp', 'application/json'],
    ['/docs/mcp', 'application/json'],
  ])('stops reading %s on client disconnect', async (path, type) => {
    const { upload, fetchImpl } = await setup();
    const client = new AbortController();
    const started = gate();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const body = new ReadableStream<Uint8Array>({ pull: () => started.open(), cancel }, { highWaterMark: 0 });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pending = upload(path!, type!, client.signal, body);
    await started.wait;
    client.abort();
    await vi.advanceTimersByTimeAsync(1);
    expect(await Promise.race([pending, Promise.resolve('waiting')])).toMatchObject({ status: 499 });
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ['declared', 'bytes'], ['declared', 'text'],
    ['streaming', 'bytes'], ['streaming', 'text'],
  ])('rejects %s overflow in %s without waiting for cleanup', async (mode, type) => {
    const read = type === 'bytes' ? readBoundedRequestBytes : readBoundedRequestText;
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const body = new ReadableStream<Uint8Array>({
      start: c => c.enqueue(new Uint8Array(4)),
      cancel,
    });
    const req = { raw: { body, signal: new AbortController().signal }, header: () => mode === 'declared' ? '4' : null };
    const pending = read({ req } as unknown as Context, 3);
    await setImmediate();
    expect(await Promise.race([pending, Promise.resolve('waiting')])).toEqual({ ok: false, reason: 'too_large' });
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it('counts wire bytes, decodes split UTF-8 once and detaches the listener', async () => {
    const signal = new AbortController().signal;
    const remove = vi.spyOn(signal, 'removeEventListener');
    const body = new ReadableStream<Uint8Array>({ start(c) {
      for (const byte of new TextEncoder().encode('☂')) c.enqueue(Uint8Array.of(byte));
      c.close();
    } });
    const req = { raw: { body, signal }, header: () => null };
    expect(await readBoundedRequestText({ req } as unknown as Context, 3)).toEqual({ ok: true, text: '☂' });
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    expect(body.locked).toBe(false);
  });

  it.each([
    ['headers', 'disconnect'], ['headers', 'deadline'],
    ['body', 'disconnect'], ['body', 'deadline'],
  ])('ends the remote audio %s wait on %s', async (phase, cause) => {
    const client = new AbortController();
    const started = gate();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const { post, fetchImpl } = await setup({ fetchImpl: async () => {
      if (phase === 'headers') {
        started.open();
        return new Promise<Response>(() => {});
      }
      return new Response(new ReadableStream({ pull: () => started.open(), cancel }, { highWaterMark: 0 }));
    } });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pending = post('/mcp', tool('wireseal_transcribe_audio', {
      audio_url: 'https://example.com/audio.mp3',
    }), {}, client.signal);
    await started.wait;
    if (cause === 'disconnect') client.abort();
    await vi.advanceTimersByTimeAsync(cause === 'deadline' ? 15_000 : 1);
    expect(await Promise.race([pending, Promise.resolve('waiting')])).toBeInstanceOf(Response);
    expect(await (await pending).json()).toMatchObject({
      result: { isError: true, structuredContent: { status: cause === 'deadline' ? 502 : 499 } },
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledTimes(phase === 'body' ? 1 : 0);
  });

  it('keeps transport text out of audio tool errors', async () => {
    const { call } = await setup({ fetchImpl: async () => { throw new Error('untrusted detail'); } });
    const reply = await call('wireseal_transcribe_audio', { audio_url: 'https://example.com/audio.mp3' });
    expect(reply).toMatchObject({ isError: true, structuredContent: { status: 502 } });
    expect(JSON.stringify(reply)).not.toContain('untrusted detail');
  });
});

describe('Audit 6A media execution and receipt ownership', () => {
  it.each(['http', 'mcp'])('#1 returns a storage failure once after successful %s inference', async (transport) => {
    const { call, post, fetchImpl, store, trackLeases, flush } = await setup({}, ['openrouter', 'nvidia-nim']);
    const quota = trackLeases();
    const put = vi.spyOn(store, 'putReceipt').mockRejectedValue(new Error('store unavailable'));
    if (transport === 'mcp') {
      const result = await call('wireseal_score_decision', decision);
      expect(result).toMatchObject({
        isError: true, structuredContent: { code: 'receipt_storage_error', status: 503 },
      });
    } else {
      const response = await post('/v1/decisions', decision, sync);
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ error: { code: 'receipt_storage_error' } });
    }
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledTimes(1);
    expect(quota.release).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ leaseId: 'lease-1' }));
    expect(quota.releaseAndRecordCall).not.toHaveBeenCalled();
  });

  it('#1 #23 never reinvokes a cached decision if its receipt cannot be stored', async () => {
    const { call, fetchImpl, store, trackLeases, flush, used } = await setup();
    const args = { ...decision, cache: true };
    expect((await call('wireseal_score_decision', args)).structuredContent.cache_status).toBe('MISS');
    await flush();
    const quota = trackLeases();
    const put = vi.spyOn(store, 'putReceipt').mockRejectedValue(new Error('down'));
    expect(await call('wireseal_score_decision', args)).toMatchObject({
      isError: true, structuredContent: { status: 503, code: 'receipt_storage_error' },
    });
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(used).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledTimes(1);
    expect(quota.release).toHaveBeenCalledTimes(1);
    expect(quota.releaseAndRecordCall).not.toHaveBeenCalled();
  });

  it.each(['disconnect', 'deadline'])('on %s releases a lease even if the media transport ignores abort', async cause => {
    const client = new AbortController();
    const started = gate();
    let finish!: (value: Response) => void;
    const { post, trackLeases, fetchImpl } = await setup({
      fetchImpl: async () => {
        started.open();
        return new Promise<Response>(resolve => { finish = resolve; });
      },
    });
    const quota = trackLeases();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pending = post('/v1/decisions', decision, {}, client.signal);
    await started.wait;
    if (cause === 'disconnect') client.abort();
    await vi.advanceTimersByTimeAsync(cause === 'deadline' ? 45_000 : 1);
    expect(await Promise.race([pending, Promise.resolve('waiting')])).toMatchObject({
      status: cause === 'deadline' ? 504 : 499,
    });
    expect(quota.release).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledOnce();
    const cancel = vi.fn();
    finish(new Response(new ReadableStream({ cancel })));
    await vi.advanceTimersByTimeAsync(1);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('#3 keeps the deadline until a stalled body has been cancelled', async () => {
    const bodyStarted = gate();
    const cancel = vi.fn();
    let signal: AbortSignal | undefined;
    const { post, trackLeases } = await setup({
      fetchImpl: async (_, init) => {
        signal = init?.signal ?? undefined;
        return new Response(new ReadableStream<Uint8Array>({
          pull: () => bodyStarted.open(),
          cancel,
        }));
      },
    });
    const quota = trackLeases();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pending = post('/v1/decisions', decision);
    await bodyStarted.wait;
    await vi.advanceTimersByTimeAsync(44_999);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await pending).status).toBe(504);
    expect(signal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(quota.release).toHaveBeenCalledTimes(1);
  });

  it.each(['declared', 'chunked'])('limits a %s media response before emitting a receipt', async kind => {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const started = gate();
    const { post, used, trackLeases, fetchImpl } = await setup({
      fetchImpl: async () => {
        started.open();
        const chunk = new Uint8Array(1024 * 1024);
        return new Response(new ReadableStream({
          start(controller) {
            if (kind === 'chunked') {
              for (let i = 0; i < 17; i++) controller.enqueue(chunk);
            }
          },
          cancel,
        }), { headers: kind === 'declared' ? { 'Content-Length': String(32 * 1024 * 1024) } : {} });
      },
    });
    const quota = trackLeases();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pending = post('/v1/decisions', decision);
    await started.wait;
    await vi.advanceTimersByTimeAsync(1);
    const result = await Promise.race([pending, Promise.resolve(null)]);
    expect(result?.status).toBe(502);
    expect(await result?.json()).toMatchObject({ error: { code: 'upstream_response_too_large' } });
    expect(cancel).toHaveBeenCalledTimes(fetchImpl.mock.calls.length);
    expect(used).not.toHaveBeenCalled();
    expect(quota.release).toHaveBeenCalledOnce();
  });

  it.each(['http', 'transport'])('keeps %s error text out of media responses and provider reasons', async kind => {
    const marker = 'private-example-phrase';
    const { post } = await setup({
      fetchImpl: async () => {
        if (kind === 'transport') throw new Error(marker);
        return Response.json({ error: { message: marker } }, { status: 503 });
      },
    });
    const res = await post('/v1/decisions', decision);
    expect(res.status).toBe(kind === 'http' ? 503 : 502);
    expect(await res.text()).not.toContain(marker);
  });

  it('honors throttling headers without buffering or waiting for the error body', async () => {
    const started = gate();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const { post } = await setup({
      fetchImpl: async () => {
        started.open();
        return new Response(new ReadableStream({ cancel }), { status: 429, headers: { 'Retry-After': '60' } });
      },
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pending = post('/v1/decisions', decision);
    await started.wait;
    await vi.advanceTimersByTimeAsync(1);
    const result = await Promise.race([pending, Promise.resolve(null)]);
    expect(result?.status).toBe(429);
    expect(result?.headers.get('Retry-After')).toBe('60');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('does not await a stalled successful body cancellation after a disconnect', async () => {
    const started = gate();
    const client = new AbortController();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const { post, trackLeases } = await setup({
      fetchImpl: async () => new Response(new ReadableStream({ pull: () => started.open(), cancel })),
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const quota = trackLeases();
    const pending = post('/v1/decisions', decision, {}, client.signal);
    await started.wait;
    await vi.advanceTimersByTimeAsync(1);
    client.abort();
    await vi.advanceTimersByTimeAsync(1);
    expect(await Promise.race([pending, Promise.resolve('waiting')])).toMatchObject({ status: 499 });
    expect(cancel).toHaveBeenCalledOnce();
    expect(quota.release).toHaveBeenCalledOnce();
  });

  it('#3 cancels a blocked redirect without reading the body', async () => {
    const cancel = vi.fn();
    const { post, fetchImpl } = await setup({
      fetchImpl: async () => new Response(new ReadableStream({ cancel }), { status: 307 }),
    });
    expect((await post('/v1/decisions', { ...decision, model: decisionModel })).status).toBe(502);
    expect(fetchImpl.mock.calls[0]?.[1]?.redirect).toBe('manual');
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it.each([402, 429])('#6 skips exhausted keys within and across requests after HTTP %i', async (status) => {
    let clock = now;
    const { post, fetchImpl } = await setup({
      now: () => clock,
      fetchImpl: async () => new Response('exhausted', { status, headers: { 'Retry-After': '90' } }),
    });
    const seconds = status === 402 ? 900 : 90;
    for (const elapsed of [0, 1, seconds - 1]) {
      clock = now + elapsed * 1000;
      const response = await post('/v1/decisions', decision);
      expect(response.status).toBe(429);
      expect(response.headers.get('Retry-After')).toBe(String(seconds - elapsed));
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
    clock = now + seconds * 1000;
    await post('/v1/decisions', decision);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('#6 permits another key for the same provider', async () => {
    const { post, fetchImpl } = await setup({
      resolveUserCredentials: async () => ['one', 'two'].map((keyLabel) => ({
        provider: 'openrouter', quotaSource: 'byok', keyLabel, apiKey: keyLabel,
      })),
      fetchImpl: async (_, init) => new Headers(init?.headers).get('authorization') === 'Bearer one'
        ? new Response('limited', { status: 429 }) : Response.json(answers),
    });
    expect((await post('/v1/decisions', decision)).status).toBe(200);
    expect((await post('/v1/decisions', decision)).status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('#7 stops decision failover when the client aborts before headers', async () => {
    const client = new AbortController();
    const { post, fetchImpl, trackLeases } = await setup({
      fetchImpl: async () => {
        client.abort();
        return new Response('unavailable', { status: 503 });
      },
    }, ['openrouter', 'nvidia-nim']);
    const quota = trackLeases();
    const response = await post('/v1/decisions', decision, {}, client.signal);
    expect(response.status).toBe(499);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(quota.release).toHaveBeenCalledTimes(1);
    expect(quota.releaseAndRecordCall).not.toHaveBeenCalled();
  });

  it('reports an interrupted MCP delegation as cancelled and releases its lease once', async () => {
    const client = new AbortController();
    const { post, fetchImpl, trackLeases, flush } = await setup({
      fetchImpl: async () => {
        client.abort();
        throw new DOMException('Aborted', 'AbortError');
      },
    });
    const quota = trackLeases();
    const res = await post('/mcp', tool('wireseal_delegate_subtask', {
      model: primary, prompt: 'hello',
    }), {}, client.signal);
    expect(await res.json()).toMatchObject({
      result: { isError: true, structuredContent: { status: 499, code: 'client_aborted' } },
    });
    await flush();
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(quota.release).toHaveBeenCalledOnce();
    expect(quota.releaseAndRecordCall).not.toHaveBeenCalled();
  });

  it('#3 #7 propagates cancellation during body reading through an MCP media subrequest', async () => {
    const client = new AbortController();
    const cancel = vi.fn();
    const bodyStarted = gate();
    const { post, fetchImpl, trackLeases } = await setup({
      fetchImpl: async () => new Response(new ReadableStream({ pull: () => bodyStarted.open(), cancel })),
    });
    const quota = trackLeases();
    const pending = post('/mcp', tool('wireseal_score_decision', decision), {}, client.signal);
    await bodyStarted.wait;
    await setImmediate();
    client.abort();
    expect(await (await pending).json()).toMatchObject({ result: { isError: true, structuredContent: { status: 499 } } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(quota.release).toHaveBeenCalledTimes(1);
  });

  it('#7 aborts MCP audio downloads and cancels unread bodies', async () => {
    const client = new AbortController();
    const cancel = vi.fn();
    const { post, fetchImpl } = await setup({
      fetchImpl: async () => {
        client.abort();
        return new Response(new ReadableStream({ cancel }));
      },
    });
    const res = await post('/mcp', tool('wireseal_transcribe_audio', {
      audio_url: 'https://example.com/audio.mp3',
    }), {}, client.signal);
    expect(await res.json()).toMatchObject({ result: { isError: true, structuredContent: { status: 499 } } });
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('#8 releases the lease when credential resolution rejects', async () => {
    const { post, trackLeases, fetchImpl, flush } = await setup({
      resolveUserCredentials: async () => { throw new Error('credentials offline'); },
    });
    const quota = trackLeases();
    expect((await post('/v1/decisions', decision)).status).toBe(500);
    await flush();
    expect(quota.acquireWithCooldowns).toHaveBeenCalledTimes(1);
    expect(quota.release).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ leaseId: 'lease-1' }));
    expect(quota.releaseAndRecordCall).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(['{"answers":', '{}', '[]', '{"answers":[]}', '{"answers":{"different":true}}',
    '{"answers":{"ok":{}}}', '{"answers":{"ok":{"type":"noul","noul":1.1}}}'])(
    '#9 rejects malformed decision data before signing or caching %s', async (body) => {
      const { post, call, fetchImpl, store, flush } = await setup({
        fetchImpl: async () => new Response(body, { headers: { 'Content-Type': 'application/json' } }),
      });
      const put = vi.spyOn(store, 'putReceipt');
      const request = { ...decision, model: decisionModel };
      for (let i = 0; i < 2; i++) {
        const res = await post('/v1/decisions', request, { ...cached, ...sync });
        expect(res.status).toBe(502);
        expect(res.headers.has(H.RECEIPT_ID)).toBe(false);
        expect(await res.json()).toMatchObject({ error: { code: 'invalid_upstream_response' } });
        await flush();
      }
      expect(await call('wireseal_score_decision', { ...request, cache: true })).toMatchObject({
        isError: true, structuredContent: { code: 'invalid_upstream_response', status: 502 },
      });
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      expect(put).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['google-ai-studio', 'google/gemini-embedding-2', { embeddings: [{ values: [1] }] }],
    ['cohere', 'cohere/embed-v5.0-pro', { embeddings: { float: [[1]] } }],
    ['cohere', 'cohere/embed-v5.0-pro', { embeddings: [[1], []] }],
    ['cohere', 'cohere/embed-v5.0-pro', { embeddings: [[1], ['2']] }],
    ['nvidia-nim', 'nvidia/nemotron-3.5-embed-8b:free', { data: [{ embedding: [1] }, { embedding: [null] }] }],
    ['nvidia-nim', 'nvidia/nemotron-3.5-embed-8b:free', { data: [{ index: 0, embedding: [1] }, { index: 0, embedding: [2] }] }],
  ] as const)('#10 rejects incomplete or malformed %s embedding batches', async (provider, model, body) => {
    const { post, fetchImpl, flush } = await setup({ fetchImpl: async () => Response.json(body) }, [provider]);
    for (let i = 0; i < 2; i++) {
      const res = await post('/v1/embeddings', { model, input: ['A', 'B'] }, cached);
      expect(res.status).toBe(502);
      expect(res.headers.has(H.RECEIPT_ID)).toBe(false);
      await flush();
    }
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['images', 'black-forest-labs/flux-3-image-klein'],
    ['videos', 'nvidia/cosmos-3'],
  ])('#11 preserves pending NVIDIA %s jobs and their polling metadata', async (kind, model) => {
    const headers = { Location: 'https://example.com/job/a', 'Retry-After': '4', 'nvcf-reqid': 'job-a' };
    const { post, fetchImpl, flush } = await setup({
      fetchImpl: async () => Response.json({ status: 'pending' }, { status: 202, headers }),
    }, ['nvidia-nim']);
    for (let i = 0; i < 2; i++) {
      const res = await post('/v1/' + kind + '/generations', { model, prompt: 'tree' }, cached);
      expect(res.status).toBe(202);
      for (const [name, value] of Object.entries(headers)) expect(res.headers.get(name)).toBe(value);
      expect(await res.json()).toEqual({ status: 'pending', 'nvcf-reqid': 'job-a' });
      await flush();
    }
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('#11 rejects invalid pending job metadata instead of forwarding it', async () => {
    const { post } = await setup({
      fetchImpl: async () => Response.json({ status: 'pending' }, {
        status: 202, headers: { 'nvcf-reqid': 'not a valid id', Location: 'data:,invalid' },
      }),
    }, ['nvidia-nim']);
    const res = await post('/v1/videos/generations', { model: 'nvidia/cosmos-3', prompt: 'tree' });
    expect(res.status).toBe(502);
    expect(res.headers.has('location')).toBe(false);
    expect(res.headers.has(H.RECEIPT_ID)).toBe(false);
  });

  it.each([
    ['inworld', 'inworld/tts-2', {}],
    ['inworld', 'inworld/tts-2', { audioContent: '  ' }],
    ['google-ai-studio', 'google/gemini-3.8-flash-tts', { candidates: [{ content: { parts: [{ text: 'sorry' }] } }] }],
    ['google-ai-studio', 'google/gemini-3.8-flash-tts', { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16', data: ' ' } }] } }] }],
  ] as const)('#12 rejects empty or text-only speech from %s', async (provider, model, body) => {
    const { post } = await setup({ fetchImpl: async () => Response.json(body) }, [provider]);
    const res = await post('/v1/audio/speech', { model, input: 'hi' });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: { code: 'invalid_upstream_response' } });
  });

  it.each([['audio/mpeg', ''], ['text/plain', 'no audio']])(
    '#12 rejects unusable binary speech responses of type %s', async (contentType, body) => {
      const { post } = await setup({
        fetchImpl: async () => new Response(body, { headers: { 'Content-Type': contentType } }),
      }, ['elevenlabs']);
      const res = await post('/v1/audio/speech', { model: 'elevenlabs/eleven-v3', input: 'hi' });
      expect(res.status).toBe(502);
      expect(await res.json()).toMatchObject({ error: { code: 'invalid_upstream_response' } });
    },
  );

  it.each([1, 2])('uses the declared Gemini PCM sample rate and %i channel(s) when signing WAV output', async channels => {
    const inlineData = { mimeType: 'audio/L16; codec=pcm; rate=16000; channels=' + channels, data: btoa('PCM0') };
    const { post, store } = await setup({
      fetchImpl: async () => Response.json({ candidates: [{ content: { parts: [{ inlineData }] } }] }),
    }, ['google-ai-studio']);
    const res = await post('/v1/audio/speech', { model: 'google/gemini-3.8-flash-tts', input: 'hi' }, sync);
    expect(res.headers.get('content-type')).toBe('audio/wav');
    const bytes = await res.arrayBuffer();
    const view = new DataView(bytes);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint16(22, true)).toBe(channels);
    expect(view.getUint32(28, true)).toBe(32_000 * channels);
    expect(view.getUint16(32, true)).toBe(2 * channels);
    expect(new TextDecoder().decode(bytes.slice(44))).toBe('PCM0');
    const receipt = await store.getReceipt(res.headers.get(H.RECEIPT_ID)!);
    expect(receipt?.responseSha256).toBe(await sha256Hex(new Uint8Array(bytes)));
  });

  it.each([['rate=0', 'ok'], ['rate=16000Hz', 'ok'], ['rate=4294967296', 'ok'],
    ['channels=2', 'ok'], ['channels=1', 'odd']])('rejects invalid PCM %s or partial samples', async (params, raw) => {
    const inlineData = { mimeType: 'audio/L16;' + params, data: btoa(raw) };
    const { post } = await setup({
      fetchImpl: async () => Response.json({ candidates: [{ content: { parts: [{ inlineData }] } }] }),
    }, ['google-ai-studio']);
    const res = await post('/v1/audio/speech', { model: 'google/gemini-3.8-flash-tts', input: 'hi' }, sync);
    expect(res.status).toBe(502);
    expect(res.headers.has(H.RECEIPT_ID)).toBe(false);
  });

  it.each([
    ['fish-audio', 'fish-audio/s3-pro-free', 'pcm', 'audio/pcm'],
    ['groq', 'canopylabs/orpheus-v1-english', 'mp3', 'audio/mpeg'],
    ['vaaya', 'vaaya/kokoro-82m', 'wav', 'audio/wav'],
  ] as const)('uses the requested format when %s omits the binary content type', async (provider, model, format, mime) => {
    const bytes = new Uint8Array([0x00, 0x80, 0xfe, 0xff]);
    const { post, store } = await setup({ fetchImpl: async () => new Response(bytes) }, [provider]);
    const res = await post('/v1/audio/speech', { model, input: 'hi', response_format: format }, sync);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe(mime);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    expect((await store.getReceipt(res.headers.get(H.RECEIPT_ID)!))?.responseSha256).toBe(await sha256Hex(bytes));
  });

  it.each(['binary', 'json'])('preserves the Cloudflare speech encoding in a %s reply', async reply => {
    const bytes = new Uint8Array([0x00, 0x80, 0xfe, 0xff]);
    const { post } = await setup({
      resolveUserCredentials: async () => [{
        provider: 'cloudflare-workers-ai', apiKey: '0'.repeat(32) + ':synthetic', quotaSource: 'byok',
      }],
      fetchImpl: async () => reply === 'binary' ? new Response(bytes)
        : Response.json({ result: { audio: Buffer.from(bytes).toString('base64') } }),
    });
    const res = await post('/v1/audio/speech', { model: 'deepgram/aura-2-en', input: 'hi', response_format: 'wav' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('audio/wav');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
  });

  it('#12 searches Gemini parts for the audio', async () => {
    const parts = [{ text: 'preface' }, { inlineData: { mimeType: 'audio/wav', data: btoa('WAV') } }];
    const { post } = await setup({
      fetchImpl: async () => Response.json({ candidates: [{ content: { parts } }] }),
    }, ['google-ai-studio']);
    const res = await post('/v1/audio/speech', { model: 'google/gemini-3.8-flash-tts', input: 'hi' });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('WAV');
  });

  it('#23 waits for a new persisted receipt on cached MCP decisions', async () => {
    const { call, flush, store, fetchImpl, post } = await setup();
    const args = { ...decision, cache: true };
    const miss = await call('wireseal_score_decision', args);
    await flush();
    expect(miss.structuredContent.cache_status).toBe('MISS');
    const first = String(miss.structuredContent.receipt_id);
    expect(await store.getReceipt(first)).not.toBeNull();

    const started = gate();
    const release = gate();
    const put = store.putReceipt.bind(store);
    vi.spyOn(store, 'putReceipt').mockImplementationOnce(async (...params) => {
      started.open();
      await release.wait;
      await put(...params);
    });
    let returned = false;
    const pending = call('wireseal_score_decision', args).then((result) => {
      returned = true;
      return result;
    });
    await started.wait;
    await setImmediate();
    expect(returned).toBe(false);
    release.open();
    const hit = await pending;
    const secondId = String(hit.structuredContent.receipt_id);
    expect(secondId).not.toBe(first);
    expect(hit.structuredContent.cache_status).toBe('HIT');
    expect(await store.getReceipt(secondId)).not.toBeNull();
    const res = await post('/v1/decisions', decision, { ...cached, 'x-wireseal-sync-receipt': 'true' });
    expect(res.headers.get(H.CACHE)).toBe('HIT');
    expect(res.headers.get(H.RECEIPT_PERSISTED)).toBe('true');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('Audit 6A Chat Completions cache', () => {
  it.each(['json_schema', 'json_object'])('#2 keeps unchecked streaming %s out of sync hits', async (type) => {
    const fenced = '```json\n{"ok":true}\n```';
    const { post, flush, fetchImpl } = await setup({
      fetchImpl: async (_, init) => {
        const { stream, model } = JSON.parse(String(init?.body));
        if (!stream) return completion(model, fenced);
        const chunk = {
          id: 'chatcmpl_test', model, object: 'chat.completion.chunk', created: now / 1000,
          choices: [{ index: 0, delta: { role: 'assistant', content: fenced }, finish_reason: 'stop' }],
        };
        return new Response(createSseStream(['data: ' + JSON.stringify(chunk) + '\n\n', 'data: [DONE]\n\n']), {
          headers: { 'Content-Type': 'text/event-stream' },
        });
      },
    });
    const schema = {
      type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false,
    };
    const response_format = type === 'json_object'
      ? { type } : { type, json_schema: { name: 'answer', strict: true, schema } };
    const body = { ...chat, response_format };
    const res = await post('/v1/chat/completions', { ...body, stream: true }, cached);
    expect(res.status).toBe(200);
    expect(res.headers.get(H.CACHE)).toBe('BYPASS');
    expect(await res.text()).toContain('[DONE]');
    await flush();
    const syncRes = await post('/v1/chat/completions', body, cached);
    expect(syncRes.status).toBe(200);
    expect(syncRes.headers.get(H.CACHE)).toBe('MISS');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    if (type === 'json_schema') {
      expect(syncRes.headers.get(H.STRUCTURED_OUTPUT)).toBe('validated');
      expect(await syncRes.json()).toMatchObject({ choices: [{ message: { content: '{"ok":true}' } }] });
    }
    await flush();
    const repeat = await post('/v1/chat/completions', body, cached);
    if (type === 'json_schema') {
      expect(repeat.headers.get(H.CACHE)).toBe('HIT');
      expect(repeat.headers.get(H.STRUCTURED_OUTPUT)).toBe('validated');
      expect(await repeat.json()).toMatchObject({ choices: [{ message: { content: '{"ok":true}' } }] });
    } else {
      expect(repeat.headers.get(H.CACHE)).toBe('MISS');
    }
  });

  it('#17 uses one resolved combo snapshot for lookup and routing, including ordered steps', async () => {
    let steps = [{ modelId: primary }, { modelId: second }];
    let revision = now;
    const resolveUserCombos = vi.fn(async () => [{
      slug: 'test', id: 'preset', name: 'Test', steps, zdrOnly: false,
      createdAt: new Date(now).toISOString(), updatedAt: new Date(revision).toISOString(),
    }]);
    const { post, fetchImpl, flush } = await setup({
      resolveUserCombos,
      fetchImpl: async (_, init) => {
        const { model } = JSON.parse(String(init?.body));
        return completion(model, model);
      },
    });
    async function run(expectedCache: string, model: string) {
      const res = await post('/v1/chat/completions', { ...chat, model: 'wireseal/combo/test' }, cached);
      expect(res.status).toBe(200);
      expect(res.headers.get(H.CACHE)).toBe(expectedCache);
      expect(res.headers.get(H.MODEL_SERVED)).toBe(model);
      await flush();
    }
    await run('MISS', primary);
    await run('HIT', primary);
    steps = [...steps].reverse();
    await run('MISS', second);
    revision += 1000;
    await run('MISS', second);
    await run('HIT', second);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(resolveUserCombos).toHaveBeenCalledTimes(5);
  });

  it('#17 invalidates a warm KV-backed combo when it is deleted', async () => {
    const { kv, post, flush, fetchImpl } = await setup({ fetchImpl: async () => completion(primary, 'hi') });
    const key = 'combos:v1:user_audit6a';
    kv.seed(key, [{ slug: 'test', name: 'Test', id: 'preset', steps: [{ modelId: primary }] }]);
    const body = { ...chat, model: 'wireseal/combo/test' };
    expect((await post('/v1/chat/completions', body, cached)).status).toBe(200);
    await flush();
    kv.seed(key, []);
    expect((await post('/v1/chat/completions', body, cached)).status).toBe(404);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('#19 bypasses a warm cache and cancels a stream without persisting or counting success', async () => {
    const { post, store, flush, used, trackLeases } = await setup({ fetchImpl: async (_, init) => JSON.parse(String(init?.body)).stream
      ? new Response(createSseStream(['data: {"choices":[{"delta":{"content":"hi"}}]}\n\n', 'data: [DONE]\n\n']), {
        headers: { 'Content-Type': 'text/event-stream' },
      }) : completion(primary, 'hi') });
    const headers = { ...persist, ...cached };
    const put = vi.spyOn(store, 'putReceipt');
    expect((await post('/v1/chat/completions', chat, headers)).status).toBe(200);
    await flush();
    expect(used).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledTimes(1);
    const quota = trackLeases();
    const res = await post('/v1/chat/completions', { ...chat, stream: true }, headers);
    expect(res.headers.get(H.CACHE)).toBe('BYPASS');
    await res.body!.cancel();
    await flush();
    expect(await store.getReceipt(res.headers.get(H.RECEIPT_ID)!)).toBeNull();
    expect(put).toHaveBeenCalledTimes(1);
    expect(used).toHaveBeenCalledTimes(1);
    expect(quota.release).toHaveBeenCalledTimes(1);
    expect(quota.releaseAndRecordCall).not.toHaveBeenCalled();
  });
});

describe('Audit 6A MCP transport and tools', () => {
  it('#24 isolates storage exceptions and preserves sibling results and IDs', async () => {
    const { store, post } = await setup();
    vi.spyOn(store, 'getReceipt').mockRejectedValue(new Error('database details'));
    const failing = tool('wireseal_verify_receipt', { receipt_id: 'rcpt_1234567890123456' }, 'failing');
    const single = await post('/mcp', failing);
    expect(single.status).toBe(200);
    expect(await single.json()).toMatchObject({ id: 'failing', error: { code: -32603 } });
    const res = await post('/mcp', [rpc('ping', 1), failing, rpc('ping', 3)]);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject([
      { id: 1, result: {} },
      { id: 'failing', error: { code: -32603 } },
      { id: 3, result: {} },
    ]);
  });

  describe.each(['/mcp', '/docs/mcp'])('%s', (path) => {
    it('#30 detects all explicit acceptable SSE ranges and keeps discovery available', async () => {
      const { get } = await setup();
      for (const Accept of ['application/json, text/event-stream', 'Text/Event-Stream, application/json', 'application/json, text/event-stream;q=0.1']) {
        const response = await get(path, { Accept });
        expect(response.status).toBe(405);
        expect(response.headers.get('allow')).toBe('POST, OPTIONS');
      }
      for (const Accept of ['application/json', 'text/html,*/*', 'application/json,text/event-stream; q=0']) {
        const res = await get(path, { Accept });
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ endpoint: path });
      }
    });

    it('#31 rejects invalid requests without dropping valid batch members', async () => {
      const { post } = await setup();
      const items = [
        rpc('ping', null),
        rpc('ping', 'bad', 42),
        rpc('initialize', 2, { capabilities: {}, protocolVersion: '2025-03-26' }),
        rpc('notifications/initialized', 3),
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 4, result: {} },
        rpc('ping', 0),
      ];
      const res = await post(path, items);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject([
        { id: null, error: { code: -32600 } },
        { id: 'bad', error: { code: -32600 } },
        { id: 2, error: { code: -32600 } },
        { id: 3, error: { code: -32601 } },
        { id: 0, result: {} },
      ]);
      for (const item of [items[0], items[1], items[3]]) {
        expect(await (await post(path, item)).json()).toHaveProperty('error.code');
      }
    });

    it('#31 accepts responses and notifications with empty 202, including batches', async () => {
      const { post } = await setup();
      const result = { jsonrpc: '2.0', id: 10, result: {} };
      const error = { jsonrpc: '2.0', id: 11, error: { code: -32603, message: 'down' } };
      const notification = { jsonrpc: '2.0', method: 'ping' };
      for (const payload of [result, error, notification, [result, error], [result, notification]]) {
        const response = await post(path, payload);
        expect(response.status).toBe(202);
        expect(await response.text()).toBe('');
      }
      for (const payload of [{ ...result, method: 'ping' }, { ...result, error: error.error }]) {
        expect(await (await post(path, payload)).json()).toMatchObject({ error: { code: -32600 } });
      }
    });
  });

  it('#32 advertises and executes string and batch embedding inputs and string decision state', async () => {
    const { post, call } = await setup({
      fetchImpl: async (url, init) => {
        if (String(url).includes('/decisions')) return Response.json(answers);
        const { input } = JSON.parse(String(init?.body));
        const count = Array.isArray(input) ? input.length : 1;
        return Response.json({ data: Array.from({ length: count }, (_, index) => ({ index, embedding: [1] })) });
      },
    }, ['openrouter', 'nvidia-nim']);
    const list = await (await post('/mcp', rpc('tools/list'))).json() as {
      result: { tools: { name: string; inputSchema: unknown }[] };
    };
    const schema = (name: string) => list.result.tools.find((t) => t.name === name)?.inputSchema;
    expect(schema('wireseal_create_embeddings')).toMatchObject({
      properties: { input: { type: ['string', 'array'] }, inputs: { type: 'array' } },
      anyOf: [{ required: ['input'] }, { required: ['inputs'] }],
    });
    expect(schema('wireseal_score_decision')).toMatchObject({ properties: { state: { type: ['object', 'string'] } } });
    expect(schema('wireseal_transcribe_audio')).toMatchObject({
      anyOf: [{ required: ['audio_url'] }, { required: ['audio_base64'] }],
    });
    for (const args of [{ input: 'A' }, { input: ['A', 'B'] }, { inputs: ['A', 'B'] }]) {
      const result = await call('wireseal_create_embeddings', { ...args, model: 'nvidia/nemotron-3.5-embed-8b:free' });
      expect(result.isError).toBe(false);
    }
    expect((await call('wireseal_score_decision', { ...decision, state: 'today' })).isError).toBe(false);
    for (const invalid of [
      tool('wireseal_create_embeddings', {}), tool('wireseal_transcribe_audio', {}),
      tool('wireseal_score_decision', { ...decision, state: 42 }),
    ]) {
      expect(await (await post('/mcp', invalid)).json()).toMatchObject({ error: { code: -32602 } });
    }
  });

  it('#32 rejects unknown arguments on each strict documentation tool', async () => {
    const { post } = await setup();
    const batch = [
      tool('search_docs', { query: 'docs', extra: true }, 1),
      tool('get_docs_page', { topic: 'overview', extra: true }, 2),
      tool('get_endpoint', { endpoint: '/v1/models', extra: true }, 3),
    ];
    expect(await (await post('/docs/mcp', batch)).json()).toMatchObject(
      batch.map(({ id }) => ({ id, error: { code: -32602 } })),
    );
  });

  it('#33 returns empty assistant text on both live and cached null content', async () => {
    const { call, fetchImpl, flush } = await setup({ fetchImpl: async () => completion(primary, null) });
    const args = { prompt: 'hi', model: primary, cache: true };
    const first = await call('wireseal_delegate_subtask', args);
    expect(first.structuredContent.content).toBe('');
    await flush();
    const hit = await call('wireseal_delegate_subtask', args);
    expect(hit.structuredContent).toMatchObject({ content: '', cache_status: 'HIT' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each(['{', '{"choices":[]}', '{"choices":[{"message":{"content":42}}]}'])(
    '#33 discards malformed cached completions %s', async (bodyText) => {
      const edge = new MockEdgeCache();
      vi.stubGlobal('caches', { default: edge });
      const { call, fetchImpl, flush } = await setup({ fetchImpl: async () => completion(primary, 'fresh') });
      const args = { prompt: 'hi', model: primary, cache: true };
      await call('wireseal_delegate_subtask', args);
      await flush();
      const match = edge.match.bind(edge);
      vi.spyOn(edge, 'match').mockImplementationOnce(async (key) => {
        const entry = await (await match(key))!.json() as Record<string, unknown>;
        return Response.json({ ...entry, bodyText });
      });
      const result = await call('wireseal_delegate_subtask', args);
      expect(result.structuredContent.content).toBe('fresh');
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    },
  );

  it('#34 excludes unavailable models from both the resource and the live tool', async () => {
    const { env, post, call, flush } = await setup({ fetchImpl: async () => new Response(null, { status: 503 }) });
    const model = getModelById(primary)!;
    for (const route of model.routes) {
      await recordProviderMaintenanceOutage(env, route.provider, 'maintenance', now);
    }
    const resource = await (await post('/mcp', rpc('resources/read', 1, { uri: 'wireseal://catalog/models' }))).json() as {
      result: { contents: [{ text: string }] };
    };
    const payload = JSON.parse(resource.result.contents[0].text) as { modelCount: number; models: { id: string }[] };
    const listed = await call('wireseal_list_live_models', { include_unconnected: true });
    const ids = payload.models.map((m) => m.id);
    expect(payload.modelCount).toBeGreaterThan(0);
    expect(payload.modelCount).toBe(ids.length);
    expect(ids).not.toContain(primary);
    expect(ids).toEqual((listed.structuredContent.models as { id: string }[]).map((m) => m.id));
    await flush();
  });

  it('#37 publishes the same account quota fields and types as the authenticated endpoint', async () => {
    const { get, call } = await setup();
    const endpoint = '/v1/account/quotas';
    const res = await get(endpoint);
    expect(res.status).toBe(200);
    const actual = await res.json() as Record<string, unknown>;
    const docs = await call('get_endpoint', { endpoint }, '/docs/mcp');
    const schema = docs.structuredContent.response_schema as { properties: Record<string, { type: string }> };
    expect(Object.keys(schema.properties).sort()).toEqual(Object.keys(actual).sort());
    for (const [field, value] of Object.entries(actual)) {
      expect(schema.properties[field]?.type).toBe(Array.isArray(value) ? 'array' : typeof value);
    }
  });

  it.each([primary + ':cache,' + second, primary + ',' + second + ':cache'])(
    '#38 honors inline cache modifiers on either step of %s', async (model) => {
      const { call, fetchImpl, flush } = await setup({ fetchImpl: async () => completion(primary, 'cached') });
      const args = { prompt: 'hi', model };
      expect((await call('wireseal_delegate_subtask', args)).structuredContent.content).toBe('cached');
      await flush();
      const hit = await call('wireseal_delegate_subtask', args);
      expect(hit.structuredContent).toMatchObject({ content: 'cached', cache_status: 'HIT' });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    },
  );
});

describe('Audit 6A public reads and sandbox', () => {
  it.each(['throw', 'reject'])('#26 continues on cache match/put failures that %s', async (failure) => {
    const { get, post, store, flush } = await setup({
      fetchImpl: async (url) => String(url).endsWith('/decisions')
        ? Response.json(answers)
        : new Response(null, { status: 503 }),
    });
    const inference = await post('/v1/decisions', decision, sync);
    const id = inference.headers.get(H.RECEIPT_ID)!;
    const receipt = (await store.getReceipt(id))!;
    const read = vi.spyOn(store, 'getReceipt').mockResolvedValue({ ...receipt, merkleIndex: 1 });
    const fail = () => {
      const error = new Error('cache failed');
      if (failure === 'throw') throw error;
      return Promise.reject(error);
    };
    const edge = { match: vi.fn(fail), put: vi.fn(fail) };
    vi.stubGlobal('caches', { default: edge });
    const paths = ['/v1/receipts/' + id, '/v1/status', '/v1/observatory', '/v1/incidents'];
    // Repeat to exercise the isolate-hit write path as well.
    for (const path of [...paths, ...paths]) {
      const res = await get(path);
      expect(res.status, path).toBe(200);
      expect(await res.json()).toBeTypeOf('object');
      await flush();
    }
    expect(read).toHaveBeenCalledWith(id);
    expect(edge.match).toHaveBeenCalledTimes(8);
    expect(edge.put).toHaveBeenCalledTimes(8);
  });

  it.each(['messages', 'responses'])('#27 emits and signs a complete %s event stream', async (protocol) => {
    const { post, store, env, fetchImpl } = await setup();
    const messages = protocol === 'messages';
    const body = messages ? { stream: true, messages: chat.messages } : { stream: true, input: 'hi' };
    const response = await post('/v1/sandbox/' + protocol, body, persist);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^text\/event-stream/);
    const wire = await response.text();
    const events = wire.trimEnd().split('\n\n').map((frame) => {
      const [event, data] = frame.split('\n');
      const payload = JSON.parse(data!.slice('data: '.length));
      expect(event).toBe('event: ' + payload.type);
      return payload;
    });
    if (messages) {
      expect(events.map((e) => e.type)).toEqual([
        'message_start', 'content_block_start', 'content_block_delta',
        'content_block_stop', 'message_delta', 'message_stop',
      ]);
      expect(events[0].message).toMatchObject({ role: 'assistant', content: [], stop_reason: null });
      expect(events[2].delta.type).toBe('text_delta');
      expect(events[2].delta.text).toContain('hi');
      expect(events[4].delta.stop_reason).toBe('end_turn');
      expect(events[4].usage.output_tokens).toBeGreaterThan(0);
    } else {
      expect(events.map((e) => e.type)).toEqual([
        'response.created', 'response.in_progress', 'response.output_item.added',
        'response.content_part.added', 'response.output_text.delta', 'response.output_text.done',
        'response.content_part.done', 'response.output_item.done', 'response.completed',
      ]);
      expect(events.map((e) => e.sequence_number)).toEqual(events.map((_, i) => i));
      expect(events[4].item_id).toBe(events[2].item.id);
      expect(events[4].delta).toContain('hi');
      expect(events[5].text).toBe(events[4].delta);
      expect(events[8].response).toMatchObject({
        id: events[0].response.id, status: 'completed', output_text: events[4].delta,
        output: [events[7].item],
      });
    }
    // Sandbox receipts are signed inline but NEVER persisted to production D1/Merkle stores.
    expect(await store.getReceipt(response.headers.get(H.RECEIPT_ID)!)).toBeNull();
    expect(response.headers.get(H.RECEIPT_ID)).toMatch(/^rcpt_/);
    expect(response.headers.get(H.SIGNATURE)).toBeTruthy();
    expect(response.headers.get(H.UPSTREAM_PROVIDER)).toBe('wireseal-sandbox');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(['kv', 'receipts'])('#36 fills the first page after filtering retired providers from %s', async (source) => {
    const { get, store, kv } = await setup();
    const incidents: IncidentRecord[] = ['retired', 'also-retired', 'openrouter', 'cohere'].map((provider, i) => ({
      id: 'event-' + i,
      type: 'drift-quarantine',
      modelId: primary,
      provider,
      detail: 'fixture',
      createdAt: new Date(now - i * 1000).toISOString(),
    }));
    if (source === 'kv') kv.seed('quarantine:incidents:v1', incidents);
    else vi.spyOn(store, 'listIncidents').mockImplementation(async (limit) => incidents.slice(0, limit));
    const page = await get('/v1/incidents?limit=1');
    expect(await page.json()).toMatchObject({ count: 1, data: [{ id: 'event-2' }] });
    const all = await get('/v1/incidents?limit=1&include_retired=true');
    expect(await all.json()).toMatchObject({ count: 1, data: [{ id: 'event-0' }] });
  });
});

describe('Audit 6A standalone response failures', () => {
  async function serve(body: ReadableStream<Uint8Array>, headers: Record<string, string>) {
    vi.stubGlobal('caches', {
      default: { match: async () => new Response(body, { headers }), put: async () => {} },
    });
    const server = startStandaloneServer({ port: 0, host: '127.0.0.1', env: { ENVIRONMENT: 'test' } });
    onTestFinished(() => server.close());
    return fetch('http://127.0.0.1:' + await server.ready + receiptPath);
  }

  it('#4 replaces a failed stream before the first byte with a fresh 502 entity', async () => {
    const response = await serve(new ReadableStream({
      start(controller) { controller.error(new Error('broken')); },
    }), {
      'Content-Length': '4096',
      'Content-Type': 'audio/mpeg',
      'Content-Encoding': 'gzip',
      ETag: 'stale',
      [H.SIGNATURE]: 'stale',
    });
    expect(response.status).toBe(502);
    expect(response.headers.get('content-length')).not.toBe('4096');
    expect(response.headers.has('content-encoding')).toBe(false);
    expect(response.headers.has('etag')).toBe(false);
    expect(response.headers.has(H.SIGNATURE)).toBe(false);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ error: { type: 'server_error' } });
  });

  it('#4 interrupts the socket after a partial body without a clean chunked EOF', async () => {
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const response = await serve(new ReadableStream({
      start(controller) {
        source = controller;
        controller.enqueue(new TextEncoder().encode('{"data":'));
      },
    }), { 'Content-Type': 'application/json' });
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('{"data":');
    source.error(new Error('truncated'));
    await expect(reader.read()).rejects.toThrow();
  });
});

describe('Privacy and admission across protocol adapters', () => {
  const protocols = [
    ['/v1/chat/completions', (model: string) => ({ ...chat, model })],
    ['/v1/messages', (model: string) => ({ ...chat, model, max_tokens: 32 })],
    ['/v1/responses', (model: string) => ({ model, input: 'hi' })],
    ['/mcp', (model: string) => tool('wireseal_delegate_subtask', { model, prompt: 'hi' })],
  ] as const;

  it.each(protocols)('%s rejects an incompatible strict combo before search, lookup or quota', async (path, body) => {
    const edge = new MockEdgeCache();
    vi.stubGlobal('caches', { default: edge });
    const resolveUserCombos = vi.fn(async () => [{
      slug: 'private', id: 'preset', name: 'Private', steps: [{ modelId: primary }], zdrOnly: true,
      createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(),
    }]);
    const { post, flush, fetchImpl, trackLeases } = await setup({ resolveUserCombos });
    const quota = trackLeases();
    const res = await post(path, body('wireseal/combo/private:online:cache'), {
      'anthropic-version': '2023-06-01', ...cached,
    });
    expect(await res.text()).toContain('zdr_online_conflict');
    if (path !== '/mcp') expect(res.status).toBe(422);
    expect(quota.acquireWithCooldowns).not.toHaveBeenCalled();
    const noRoute = await post(path, body('wireseal/combo/private:cache'), {
      'anthropic-version': '2023-06-01', ...cached,
    });
    expect(await noRoute.text()).toContain('zdr_route_unavailable');
    await flush();
    expect(resolveUserCombos).toHaveBeenCalledTimes(2);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect([edge.matchCalls, edge.putCalls]).toEqual([0, 0]);
  });

  it.each(protocols)('%s performs quota preflight before external grounding', async (path, body) => {
    const { post, fetchImpl, trackLeases } = await setup();
    const quota = trackLeases();
    quota.acquireWithCooldowns.mockResolvedValue({
      lease: { allowed: false, reason: 'user_rpm_exceeded', retryAfterSeconds: 30,
        rateLimit: { limit: 1, remaining: 0, resetSeconds: 30, policy: '1;w=60' } },
      activeCooldowns: [],
    } as never);
    const res = await post(path, body(primary + ':online'), { 'anthropic-version': '2023-06-01' });
    expect(await res.text()).toContain('user_rpm_exceeded');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(protocols)('%s pins the combo revision for both lookup and routing', async (path, body) => {
    let revision = now;
    const resolveUserCombos = vi.fn(async () => [{
      slug: 'demo', id: 'preset', name: 'Demo', steps: [{ modelId: primary }], zdrOnly: false,
      createdAt: new Date(now).toISOString(), updatedAt: new Date(revision).toISOString(),
    }]);
    const { post, flush, fetchImpl } = await setup({
      resolveUserCombos, fetchImpl: async () => completion(primary, 'hi'),
    });
    for (const delta of [0, 0, 1000]) {
      revision = now + delta;
      const res = await post(path, body('wireseal/combo/demo:cache'), {
        'anthropic-version': '2023-06-01', ...cached,
      });
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('hi');
      await flush();
    }
    expect(resolveUserCombos).toHaveBeenCalledTimes(3);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each(protocols.slice(0, 3))('%s waits for the requested persistence acknowledgement', async (path, body) => {
    const { post, store } = await setup({ fetchImpl: async () => completion(primary, 'hi') });
    const started = gate();
    const release = gate();
    const put = store.putReceipt.bind(store);
    const spy = vi.spyOn(store, 'putReceipt').mockImplementationOnce(async (...args) => {
      started.open();
      await release.wait;
      return put(...args);
    });
    const send = () => post(path, body(primary), { ...persist, 'anthropic-version': '2023-06-01' });
    let returned = false;
    const pending = Promise.resolve(send()).then((res) => { returned = true; return res; });
    await started.wait;
    await setImmediate();
    expect(returned).toBe(false);
    release.open();
    const res = await pending;
    expect(res.headers.get(H.RECEIPT_PERSISTENCE)).toBe('confirmed');
    expect(await store.getReceipt(res.headers.get(H.RECEIPT_ID)!)).not.toBeNull();
    spy.mockRejectedValueOnce(new Error('D1 unavailable'));
    const failed = await send();
    expect(failed.headers.get(H.RECEIPT_PERSISTED)).toBe('false');
    expect(failed.headers.get(H.RECEIPT_PERSISTENCE)).toBe('failed');
  });

  it.each(['/v1/messages', '/v1/responses'])('%s does not cache failed schema validation', async (path) => {
    const edge = new MockEdgeCache();
    vi.stubGlobal('caches', { default: edge });
    const { post, flush } = await setup({ fetchImpl: async () => completion(primary, '{"unexpected":1}') });
    const spec = { name: 'empty', schema: { type: 'object', additionalProperties: false } };
    const body = path === '/v1/messages'
      ? { ...chat, max_tokens: 32, response_format: { type: 'json_schema', json_schema: spec } }
      : { model: primary, input: 'hi', text: { format: { type: 'json_schema', ...spec } } };
    for (let i = 0; i < 2; i++) {
      const res = await post(path, body, { ...cached, 'anthropic-version': '2023-06-01' });
      expect(res.headers.get(H.STRUCTURED_OUTPUT)).toBe('failed');
      await flush();
    }
    expect(edge.putCalls).toBe(0);
  });

  it('reports background receipt writes as pending until storage has acknowledged them', async () => {
    const { post, store, flush } = await setup({ fetchImpl: async () => completion(primary, 'hi') }, ['openrouter'], '1');
    const release = gate();
    const put = store.putReceipt.bind(store);
    vi.spyOn(store, 'putReceipt').mockImplementationOnce(async (...args) => {
      await release.wait;
      return put(...args);
    });
    const result = await post('/v1/chat/completions', chat);
    expect(result.headers.get(H.RECEIPT_PERSISTENCE)).toBe('pending');
    expect(result.headers.get(H.RECEIPT_PERSISTED)).toBe('false');
    const id = result.headers.get(H.RECEIPT_ID)!;
    expect(await store.getReceipt(id)).toBeNull();
    release.open();
    await flush();
    expect(await store.getReceipt(id)).not.toBeNull();
  });

  it.each(['/v1/responses', '/v1/chat/completions'])('%s removes opaque identifiers even without a text match', async (path) => {
    const edge = new MockEdgeCache();
    vi.stubGlobal('caches', { default: edge });
    let upstream;
    const { post, flush } = await setup({ fetchImpl: async (_, init) => {
      upstream = JSON.parse(String(init?.body));
      return completion(primary, 'ok');
    } });
    const response = await post(path, {
      ...(path.endsWith('responses') ? { input: 'Hello' } : chat), model: primary + ':cache:redact',
      user: 'user107', safety_identifier: 'user107', prompt_cache_key: 'user107',
    });
    expect(response.status).toBe(200);
    expect(response.headers.get(H.CACHE)).toBe('BYPASS');
    await flush();
    expect(JSON.stringify(upstream)).not.toContain('user107');
    expect([edge.matchCalls, edge.putCalls]).toEqual([0, 0]);
  });

  it('uses a personal credential during a keyless pool cooldown', async () => {
    const model = getModelById(second)!;
    const target = model.routes.find(r => r.provider === 'kilo-gateway')!;
    const routeKey = target.provider + ':' + target.upstreamModelId;
    const { kv, post, fetchImpl } = await setup({
      fetchImpl: async () => completion(second, 'success'),
    }, ['kilo-gateway']);
    const lastCheckedAt = new Date(now).toISOString();
    const counts = { consecutivePasses: 0, consecutiveFailures: 3, lastCheckedAt };
    kv.seed(KV_MODELS_HEALTH_KEY, { version: 1, updatedAt: lastCheckedAt, probesExecuted: 1, models: {
      [second]: {
        ...counts, modelId: second, state: 'pruned', healthyRoutes: 0, totalRoutes: model.routes.length,
        routes: { [routeKey]: {
          ...counts, routeKey, state: 'pruned', lastErrorCode: 'upstream_429', checkSource: 'synthetic-zero-signup',
        } },
      },
    } });
    const res = await post('/v1/chat/completions', { ...chat, model: second });
    expect(res.status).toBe(200);
    expect(res.headers.get(H.QUOTA_SOURCE)).toBe('byok');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('coalesces a long history of parallel function calls in order', async () => {
    const calls = Array.from({ length: 1000 }, (_, i) => ({
      type: 'function_call', call_id: 'call-' + i, arguments: '{}', name: 'lookup',
    }));
    let history;
    const { post } = await setup({ fetchImpl: async (_, init) => {
      history = JSON.parse(String(init?.body)).messages;
      return completion(primary, 'hi');
    } });
    const res = await post('/v1/responses', { model: primary, input: [
      ...calls, { role: 'user', content: 'next' },
    ] });
    expect(res.status).toBe(200);
    expect(history).toMatchObject([
      { role: 'assistant', tool_calls: calls.map((item) => ({ id: item.call_id })) },
      { role: 'user', content: 'next' },
    ]);
  });

  it('numbers every Responses event and marks truncated nested messages incomplete', async () => {
    const broadcast = vi.spyOn(observability, 'broadcastObservabilityEvents');
    const { post, flush } = await setup({ fetchImpl: async () => new Response(createSseStream([
      'data: {"choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":"length"}],"usage":{"prompt_tokens_details":{"cached_tokens":5}}}\n\n',
      'data: [DONE]\n\n',
    ]), { headers: { 'Content-Type': 'text/event-stream' } }) });
    const res = await post('/v1/responses', { model: primary, input: 'hi', stream: true }, persist);
    const text = await res.text();
    const events = text.split('\n').filter((s) => s.startsWith('data: {')).map((s) => JSON.parse(s.slice(6)));
    expect(events.map((e) => e.sequence_number)).toEqual(events.map((_, i) => i));
    expect(events.at(-1)).toMatchObject({ type: 'response.incomplete', response: {
      status: 'incomplete', output: [{ type: 'message', status: 'incomplete' }],
    } });
    expect(text).toContain('"persistence":"confirmed"');
    await flush();
    expect(broadcast.mock.calls[0]?.[0].events[0]).toMatchObject({
      finishReasons: ['max_output_tokens'], cacheReadInputTokens: 5,
    });
  });
});

describe('Media evidence and quota reconciliation', () => {
  const model = 'nvidia/nemotron-3.5-embed-8b:free';
  const base64 = 'AACAPwAAAMA=';
  it.each(['float', 'base64'])('round-trips float32 vectors as %s and records real usage', async (encoding_format) => {
    const broadcast = vi.spyOn(observability, 'broadcastObservabilityEvents');
    const { post, trackLeases, store, flush } = await setup({
      fetchImpl: async () => Response.json({
        model: 'other/changed-embedding-model',
        data: [{ embedding: encoding_format === 'float' ? base64 : [1, -2] }],
        usage: { prompt_tokens: 87, total_tokens: 87 },
      }),
    }, ['nvidia-nim']);
    const quota = trackLeases();
    const res = await post('/v1/embeddings', { model, input: 'foo', encoding_format }, persist);
    expect(await res.json()).toMatchObject({ data: [{ embedding: encoding_format === 'float' ? [1, -2] : base64 }] });
    await flush();
    expect(quota.releaseAndRecordCall).toHaveBeenCalledWith(expect.objectContaining({ actualTokens: 87 }));
    expect(broadcast.mock.calls[0]?.[0].events[0]?.operationName).toBe('embeddings');
    expect(await store.getReceipt(res.headers.get(H.RECEIPT_ID)!)).toMatchObject({
      promptTokens: 87, upstreamModelReturned: 'other/changed-embedding-model', silentSwapDetected: true,
    });
  });
  it.each(['%%%=', 'AQI=', 'AADAfw=='])('rejects malformed or nonfinite vector %s', async (embedding) => {
    const { post } = await setup({ fetchImpl: async () => Response.json({ data: [{ embedding }] }) }, ['nvidia-nim']);
    expect((await post('/v1/embeddings', { model, input: 'foo', encoding_format: 'base64' })).status).toBe(502);
  });

  it('bypasses stochastic decision auto-cache and settles provider input and output usage', async () => {
    const { post, flush, trackLeases, fetchImpl, store } = await setup({
      fetchImpl: async () => Response.json({ ...answers, usage: { input_tokens: 80, output_tokens: 7 } }),
    });
    const quota = trackLeases();
    for (let i = 0; i < 2; i++) {
      const res = await post('/v1/decisions', { ...decision, model: decisionModel, temperature: 0.6 },
        { ...persist, [H.CACHE]: 'auto' });
      expect(res.headers.get(H.CACHE)).toBe('BYPASS');
      expect(await store.getReceipt(res.headers.get(H.RECEIPT_ID)!)).toMatchObject({
        promptTokens: 80, completionTokens: 7,
      });
      await flush();
    }
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(quota.releaseAndRecordCall).toHaveBeenCalledWith(expect.objectContaining({ actualTokens: 87 }));
  });

  it.each([
    ['/v1/ocr', { model: 'moondream/moondream3.1-9b-a2b', image_url: 'data:image/png;base64,AAAA' }, 'moondream'],
    ['/v1/rerank', { model: 'cohere/rerank-v5.0-pro', query: 'hi', documents: ['one'] }, 'cohere'],
  ] as const)('rejects original %s error envelopes before signing or caching', async (path, body, provider) => {
    const { post, fetchImpl, flush } = await setup({
      fetchImpl: async () => Response.json({
        error: { message: 'failed' }, results: [{ index: 0, relevance_score: 1 }], text: 'not valid',
      }),
    }, [provider]);
    const edge = new MockEdgeCache();
    vi.stubGlobal('caches', { default: edge });
    const res = await post(path, body, { ...cached, ...persist });
    expect(res.status).toBe(502);
    expect(res.headers.has(H.RECEIPT_ID)).toBe(false);
    await flush();
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(edge.putCalls).toBe(0);
  });

  it.each([
    ['/v1/embeddings', { model: model + ':redact', input: 'hi' }],
    ['/v1/decisions', { ...decision, model: decisionModel + ':redact' }],
  ] as const)('omits identifying %s metadata under redaction', async (path, body) => {
    let sent: unknown;
    const { post } = await setup({
      fetchImpl: async (_, init) => {
        sent = JSON.parse(String(init?.body));
        return Response.json(path.endsWith('decisions') ? answers : { data: [{ embedding: [1] }] });
      },
    }, ['openrouter', 'nvidia-nim']);
    const res = await post(path, { ...body, user: 'user107', safety_identifier: 'user107', prompt_cache_key: 'user107' });
    expect(res.status).toBe(200);
    expect(JSON.stringify(sent)).not.toContain('user107');
  });

  it.each([
    ['/v1/chat/completions', { ...chat, model: 'qwen/qwen3.8-27b:zdr' }, 'groq'],
    ['/v1/chat/completions', { ...chat, model: primary + ':zdr' }, 'openrouter'],
    ['/v1/embeddings', { model: model + ':zdr', input: 'hi' }, 'openrouter'],
    ['/v1/decisions', { ...decision, model: decisionModel + ':zdr' }, 'openrouter'],
  ] as const)('rejects %s with only unverified account retention on %s (%s)', async (path, body, provider) => {
    const { post, fetchImpl } = await setup({}, [provider]);
    const res = await post(path, body);
    expect(res.status).toBe(422);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('allows pinned fallback only with opt-in and keeps the modality', async () => {
    const { post, fetchImpl } = await setup({
      fetchImpl: async () => Response.json({ data: [{ embedding: [1] }] }),
    }, ['nvidia-nim']);
    const request = { input: 'foo', model: 'cohere/embed-v5.0-pro' };
    expect((await post('/v1/embeddings', request)).status).toBe(401);
    expect((await post('/v1/embeddings', { ...request, model: request.model + ':never-stop' })).status).toBe(200);
    expect((await post('/v1/embeddings', { ...request, model: request.model + ':never-stop:zdr' })).status).toBe(422);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('keeps normalized image model labels separate from upstream identity', async () => {
    const { post, store } = await setup({
      fetchImpl: async () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
        headers: { 'content-type': 'image/png' },
      }),
    }, ['clod']);
    const request = { model: 'black-forest-labs/flux-2-dev', prompt: 'a forest' };
    const res = await post('/v1/images/generations', request, persist);
    expect(await res.json()).toMatchObject({ model: request.model });
    const receipt = await store.getReceipt(res.headers.get(H.RECEIPT_ID)!);
    expect(receipt?.upstreamModelRequested).toBeTruthy();
    expect(receipt?.upstreamModelReturned).toBeUndefined();
    expect(receipt?.silentSwapDetected).toBeUndefined();
  });

  it('rejects empty images before signing', async () => {
    const { post } = await setup({ fetchImpl: async () => Response.json({ data: [] }) }, ['clod']);
    const res = await post('/v1/images/generations', { model: 'black-forest-labs/flux-2-dev', prompt: 'hi' }, persist);
    expect(res.status).toBe(502);
    expect(res.headers.has(H.RECEIPT_ID)).toBe(false);
  });

  it('recovers from pinned embedding quota exhaustion only with Never-Stop', async () => {
    const { post, fetchImpl } = await setup({
      fetchImpl: async (url) => {
        const host = new URL(String(url)).hostname.toLowerCase();
        return host === 'cohere.com' || host.endsWith('.cohere.com')
          ? new Response('limited', { status: 429 })
          : Response.json({ data: [{ embedding: [1] }] });
      },
    }, ['cohere', 'nvidia-nim']);
    const request = { input: 'foo', model: 'cohere/embed-v5.0-pro' };
    expect((await post('/v1/embeddings', request)).status).toBe(429);
    const res = await post('/v1/embeddings', request, { [H.NEVER_STOP]: 'true' });
    expect(res.status).toBe(200);
    expect(res.headers.get(H.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does not attest an unobserved model on a binary response', async () => {
    const { post, store } = await setup({
      fetchImpl: async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mpeg' } }),
    }, ['vaaya']);
    const res = await post('/v1/audio/speech', { input: 'hi', model: 'vaaya/kokoro-82m', voice: 'alloy' }, persist);
    const receipt = await store.getReceipt(res.headers.get(H.RECEIPT_ID)!);
    expect(receipt?.upstreamModelRequested).toBeTruthy();
    expect(receipt?.upstreamModelReturned).toBeUndefined();
    expect(receipt?.silentSwapDetected).toBeUndefined();
    expect(res.headers.has(H.SILENT_SWAP)).toBe(false);
  });
});

describe('media alias constraints and cache provenance', () => {
  const embedding = { input: 'foo', model: 'wireseal/embed' };
  const nvidia = { 'X-Wireseal-Provider': 'NVIDIA-NIM' };
  const vector = { data: [{ embedding: [1] }] };

  it.each([
    ['/v1/embeddings', embedding, vector],
    ['/v1/decisions', decision, answers],
  ] as const)('uses the requested provider on %s including on a warm cache', async (path, body, result) => {
    const { post, fetchImpl, flush } = await setup({
      fetchImpl: async () => Response.json(result),
    }, ['openrouter', 'nvidia-nim']);
    for (const cacheStatus of ['MISS', 'HIT']) {
      const res = await post(path, body, { ...nvidia, ...cached });
      expect(res.status).toBe(200);
      expect(res.headers.get(H.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
      expect(res.headers.get(H.CACHE)).toBe(cacheStatus);
      await flush();
    }
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it.each([
    ['header allowlist', { [H.PROVIDER_ONLY]: 'NVIDIA-NIM' }, undefined],
    ['header exclusion', { [H.PROVIDER_IGNORE]: 'openrouter' }, undefined],
    ['header order', { [H.PROVIDER_ORDER]: 'nvidia-nim,openrouter' }, undefined],
    ['body allowlist', {}, { only: ['nvidia-nim'] }],
    ['body exclusion', {}, { ignore: ['openrouter'] }],
    ['body order', {}, { order: ['nvidia-nim'] }],
    ['intersection', { [H.PROVIDER_ONLY]: 'openrouter,nvidia-nim' }, { only: ['nvidia-nim'] }],
    ['body order first', { [H.PROVIDER_ORDER]: 'openrouter' }, { order: ['nvidia-nim'] }],
  ] as const)('uses the media %s even with an unconstrained cache entry', async (_, headers, provider) => {
    const { post, fetchImpl, flush } = await setup({
      fetchImpl: async () => Response.json(answers),
    }, ['openrouter', 'nvidia-nim']);
    const first = await post('/v1/decisions', decision, cached);
    expect(first.headers.get(H.UPSTREAM_PROVIDER)).toBe('openrouter');
    await flush();
    for (const state of ['MISS', 'HIT']) {
      const res = await post('/v1/decisions', { ...decision, provider }, { ...cached, ...headers });
      expect(res.status).toBe(200);
      expect(res.headers.get(H.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
      expect(res.headers.get(H.CACHE)).toBe(state);
      await flush();
    }
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const sent = JSON.parse(String(fetchImpl.mock.calls[1]![1]?.body));
    expect(sent.provider).toBeUndefined();
  });

  it.each([
    ['disjoint lists', { [H.PROVIDER_ONLY]: 'openrouter' }, { only: ['nvidia-nim'] }],
    ['ignored pin', nvidia, { ignore: ['nvidia-nim'] }],
    ['blocked only', { [H.PROVIDER_IGNORE]: 'openrouter' }, { only: ['openrouter'] }],
    ['unknown only', { [H.PROVIDER_ONLY]: 'missing-provider' }, undefined],
    ['invalid only', {}, { only: ['unknown-provider'] }],
  ] as const)('stops before media credential resolution for %s', async (_, headers, provider) => {
    const resolveUserCredentials = vi.fn(async () => []);
    const { post, fetchImpl } = await setup({ resolveUserCredentials });
    const res = await post('/v1/decisions', { ...decision, model: decisionModel, provider }, headers);
    expect(res.status).toBe(400);
    expect((await res.json() as { error: { code: string } }).error.code).toBe('invalid_media_provider');
    expect(resolveUserCredentials).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ['/v1/images/generations', { prompt: 'test' }],
    ['/v1/audio/speech', { input: 'test' }],
    ['/v1/rerank', { query: 'hello', documents: ['one', 'two'] }],
    ['/v1/ocr', { image_url: 'https://wireseal.dev/samples/invoice-sample.png' }],
    ['/v1/3d/generations', { prompt: 'test' }],
    ['/v1/videos/generations', { prompt: 'test' }],
  ] as const)('rejects an empty intersection on %s', async (path, body) => {
    const { post, fetchImpl } = await setup();
    const res = await post(path, { ...body, provider: { only: ['vaaya'] } }, { [H.PROVIDER_ONLY]: 'groq' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'invalid_media_provider' } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('does not relax an explicit media allowlist to satisfy strict retention on an alias', async () => {
    const { post, fetchImpl } = await setup({ fetchImpl: async () => Response.json(vector) }, ['openrouter', 'vaaya']);
    const res = await post('/v1/embeddings', { ...embedding, model: 'wireseal/embed:zdr:never-stop',
      provider: { only: ['openrouter'] } });
    expect(res.status).toBe(422);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ['request body', {}, { allow_fallbacks: false }],
    ['request header', { [H.ALLOW_FALLBACK]: 'false' }, undefined],
    ['allowlist', {}, { only: ['openrouter'] }],
    ['ignore list', { [H.PROVIDER_IGNORE]: 'nvidia-nim' }, undefined],
  ] as const)('respects %s restrictions when the first media route fails', async (_, headers, provider) => {
    const { post, fetchImpl } = await setup({
      fetchImpl: async (url) => new URL(String(url)).hostname.includes('openrouter')
        ? new Response(null, { status: 502 }) : Response.json(answers),
    }, ['openrouter', 'nvidia-nim']);
    const res = await post('/v1/decisions', { ...decision, model: decisionModel, provider }, headers);
    expect(res.status).toBe(502);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('consumes gateway routing preferences without passing its provider IDs to OpenRouter', async () => {
    const { post, fetchImpl } = await setup();
    const res = await post('/v1/decisions', {
      ...decision, provider: { only: ['openrouter'], order: ['openrouter'], data_collection: 'deny' },
    });
    expect(res.status).toBe(200);
    const sent = JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body));
    expect(sent.provider).toEqual({ data_collection: 'deny' });
  });

  it('applies provider restrictions to multipart requests before dispatch', async () => {
    const { post, fetchImpl } = await setup({ fetchImpl: async () => Response.json({ text: 'hello' }) }, ['groq', 'vaaya']);
    const form = new FormData();
    form.set('model', 'openai/whisper-large-v3-turbo');
    form.set('file', new Blob(['wav'], { type: 'audio/wav' }), 'voice.wav');
    const res = await post('/v1/audio/transcriptions', form, { [H.PROVIDER_ONLY]: 'vaaya' });
    expect(res.status).toBe(200);
    expect(res.headers.get(H.UPSTREAM_PROVIDER)).toBe('vaaya');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('prefers strict routes on multipart requests sorted by retention', async () => {
    const { post } = await setup(
      { fetchImpl: async () => Response.json({ text: 'hello' }) },
      ['groq', 'cloudflare-workers-ai'],
    );
    const form = new FormData();
    form.set('model', 'openai/whisper-large-v3-turbo');
    form.set('file', new Blob(['wav'], { type: 'audio/wav' }), 'voice.wav');
    const res = await post('/v1/audio/transcriptions', form, { [H.SORT]: 'zdr' });
    expect(res.status).toBe(200);
    expect(res.headers.get(H.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
  });

  it('does not use an unrelated connected provider for an unavailable media pin', async () => {
    const { post, fetchImpl } = await setup({ fetchImpl: async () => Response.json(vector) });
    const res = await post('/v1/embeddings', embedding, nvidia);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      error: { code: 'missing_provider_credential', wireseal: { requiredProviders: ['nvidia-nim'] } },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('keeps strict no-retention and the provider restriction together through Never-Stop', async () => {
    const { post, fetchImpl } = await setup({ fetchImpl: async () => Response.json(vector) }, ['openrouter', 'vaaya']);
    const res = await post('/v1/embeddings', { ...embedding, model: 'wireseal/embed:never-stop:zdr' },
      { 'X-Wireseal-Provider': 'openrouter' });
    expect(res.status).toBe(422);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(['unknown-provider', 'elevenlabs'])('rejects %s outside the requested media chain before lookup', async (id) => {
    const resolveUserCredentials = vi.fn(async () => []);
    const { post, fetchImpl } = await setup({ resolveUserCredentials });
    const res = await post('/v1/embeddings', embedding, { 'X-Wireseal-Provider': id });
    expect(res.status).toBe(400);
    expect(resolveUserCredentials).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('attributes the stateless authentication mode consistently across media cache entries', async () => {
    const { post, fetchImpl, flush, store } = await setup({ fetchImpl: async () => Response.json(answers) });
    const headers = {
      ...cached, ...sync, 'X-Wireseal-Provider': 'openrouter', [H.PROVIDER_KEY]: crypto.randomUUID(),
    };
    for (const [mode, state] of [['byok', 'MISS'], ['oauth-openrouter', 'MISS'], ['oauth-openrouter', 'HIT']] as const) {
      const res = await post('/v1/decisions', decision, { ...headers, 'X-Wireseal-Provider-Auth': mode });
      await flush();
      expect(res.status).toBe(200);
      expect(res.headers.get(H.CACHE)).toBe(state);
      expect((await store.getReceipt(res.headers.get(H.RECEIPT_ID)!))?.quotaSource).toBe(mode);
    }
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['model-retired', 'openrouter'],
    ['perplexity/pplx-decider-v1.3:free', 'openrouter'],
    ['nvidia/nemotron-3.5-embed-8b:free', 'elevenlabs'],
  ])('skips stale cache rows outside the current model and provider chain (%s, %s)', async (modelServed, upstreamProvider) => {
    const { post, fetchImpl } = await setup({ fetchImpl: async () => Response.json(vector) }, ['nvidia-nim']);
    vi.stubGlobal('caches', { default: {
      match: async () => Response.json({
        bodyText: JSON.stringify({ data: [{ embedding: [2] }] }), modelServed, upstreamProvider,
        contentType: 'application/json', quotaSource: 'byok', proofTier: 'T1-Audited',
        promptTokens: 1, completionTokens: 0, cachedAtMs: now, expiresAtMs: now + 60_000,
      }),
      put: async () => {},
    } });
    const res = await post('/v1/embeddings', embedding, cached);
    expect(res.status).toBe(200);
    expect(res.headers.get(H.CACHE)).toBe('MISS');
    expect(await res.json()).toMatchObject(vector);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

describe('Redacted inference failures', () => {
  const cases = [
    ['/v1/chat/completions', chat],
    ['/v1/messages', { ...chat, max_tokens: 80 }],
    ['/v1/responses', { model: primary, input: 'hi' }],
    ['/mcp', tool('wireseal_delegate_subtask', { model: primary, prompt: 'hi' })],
  ] as const;

  it.each(cases)('keeps provider diagnostics out of the entire error on %s', async (path, body) => {
    for (const status of [400, 429]) {
      const { post, fetchImpl } = await setup({
        fetchImpl: async () => Response.json({
          error: { message: 'detail-marker exceeded a daily limit' },
        }, { status, headers: { 'Retry-After': '60' } }),
      });
      const res = await post(path, body, {
        'anthropic-version': '2023-06-01', [H.REDACT]: 'true', [H.PROVIDER_ONLY]: 'openrouter',
      });
      const wire = await res.text();
      expect(fetchImpl).toHaveBeenCalledOnce();
      expect(wire).not.toContain('detail-marker');
      if (path === '/mcp') {
        expect(JSON.parse(wire).result).toMatchObject({
          isError: true, structuredContent: { upstream_status: status, provider: 'openrouter' },
        });
      } else {
        expect(res.status).toBe(status);
        if (status === 429) {
          expect(res.headers.get('Retry-After')).toBe('60');
          expect(JSON.parse(wire).error.wireseal).toMatchObject({
            limitType: 'rpd', exhaustedProviders: [expect.objectContaining({ provider: 'openrouter' })],
          });
        }
      }
    }
  });

  it.each(['first event', 'network', 'malformed JSON', 'unexpected JSON'])('blocks diagnostic echo for %s failures', async phase => {
    const { post, fetchImpl } = await setup({
      fetchImpl: async () => {
        if (phase === 'network') throw new Error('detail-marker');
        if (phase === 'unexpected JSON') return Response.json({ content: 'detail-marker' });
        if (phase === 'first event') {
          return new Response('event: error\ndata: {"error":{"message":"detail-marker","code":502}}\n\n',
            { headers: { 'Content-Type': 'text/event-stream' } });
        }
        return new Response('detail-marker');
      },
    });
    const res = await post('/v1/chat/completions', {
      ...chat, model: primary + (phase === 'first event' ? ':redact' : ''),
      stream: phase === 'first event' || phase === 'unexpected JSON',
    }, { [H.PROVIDER_ONLY]: 'openrouter' });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(await res.text()).not.toContain('detail-marker');
  });
});

describe('Gateway usage accounting', () => {
  const cases = [
    ['/v1/chat/completions', chat],
    ['/v1/messages', { ...chat, max_tokens: 80 }],
    ['/v1/responses', { model: primary, input: 'hi' }],
  ] as const;

  async function exchange(path: string, body: object, usage: unknown, stream = false) {
    const { post, store, flush, trackLeases } = await setup({
      fetchImpl: async () => {
        if (stream) return new Response(createSseStream([
          'data: ' + JSON.stringify({
            model: primary, choices: [{ index: 0, delta: { content: 'done' }, finish_reason: 'stop' }],
          }) + '\n\n',
          ...(Array.isArray(usage) ? usage : [usage]).map(part =>
            'data: ' + JSON.stringify({ choices: [], usage: part }) + '\n\n'),
          'data: [DONE]\n\n',
        ]), { headers: { 'Content-Type': 'text/event-stream' } });
        const base = await completion(primary, 'done').json() as object;
        return Response.json({ ...base, usage });
      },
    });
    const quota = trackLeases();
    const res = await post(path, { ...body, stream }, persist);
    const wire = await res.text();
    await flush();
    expect(res.status).toBe(200);
    expect(quota.releaseAndRecordCall).toHaveBeenCalledTimes(1);
    const settlement = quota.releaseAndRecordCall.mock.calls[0]![0] as {
      actualTokens: number; promptTokens: number; completionTokens: number;
    };
    const receipt = await store.getReceipt(res.headers.get(H.RECEIPT_ID)!);
    return { wire, receipt, settlement };
  }

  it.each(cases)('uses safe counts and retains the valid split on %s', async (path, body) => {
    const { settlement, receipt, wire } = await exchange(path, body, {
      prompt_tokens: 'invalid-count', completion_tokens: 7, total_tokens: -1,
      prompt_tokens_details: { cached_tokens: 3.2 },
    });
    expect(settlement).toMatchObject({ actualTokens: 7, promptTokens: 0, completionTokens: 7 });
    expect(receipt?.completionTokens).toBe(7);
    expect(receipt?.promptTokens).toBeNull();
    expect(wire).not.toContain('invalid-count');
    expect(wire).not.toContain('"total_tokens":-1');
    expect(wire).not.toContain('"cached_tokens":3.2');
  });

  it.each(cases)('falls back to an estimate for zero placeholders on %s', async (path, body) => {
    const { settlement } = await exchange(path, body, { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 });
    expect(settlement.actualTokens).toBeGreaterThan(0);
  });

  it.each(cases)('uses the reported total when no split was supplied on %s', async (path, body) => {
    const { settlement, receipt } = await exchange(path, body, { total_tokens: 701 });
    expect(receipt).toMatchObject({ promptTokens: null, completionTokens: null });
    expect(settlement.actualTokens).toBe(701);
  });

  it.each(cases)('settles total-only stream usage on %s', async (path, body) => {
    const { settlement, wire } = await exchange(path, body, { total_tokens: 701 }, true);
    expect(settlement.actualTokens).toBe(701);
    if (path === '/v1/responses') expect(wire).toContain('"total_tokens":701');
  });

  it.each(cases)('keeps canonical usage over competing aliases on %s', async (path, body) => {
    for (const stream of [false, true]) {
      const { settlement, receipt } = await exchange(path, body, {
        prompt_tokens: 17, completion_tokens: 6, input_tokens: 8, output_tokens: 4,
      }, stream);
      expect(settlement).toMatchObject({ actualTokens: 23, promptTokens: 17, completionTokens: 6 });
      expect(receipt).toMatchObject({ promptTokens: 17, completionTokens: 6 });
    }
  });

  it.each(cases)('keeps positive stream counters across partial zero-filled frames on %s', async (path, body) => {
    const { settlement, receipt } = await exchange(path, body, [
      { prompt_tokens: 17, completion_tokens: 0 },
      { prompt_tokens: 0, completion_tokens: 6 },
    ], true);
    expect(settlement).toMatchObject({ actualTokens: 23, promptTokens: 17, completionTokens: 6 });
    expect(receipt).toMatchObject({ promptTokens: 17, completionTokens: 6 });
  });

  it.each(cases)('never charges less than a valid partial count when total is smaller on %s', async (path, body) => {
    for (const stream of [false, true]) {
      const { settlement, wire } = await exchange(path, body, { prompt_tokens: 17, total_tokens: 6 }, stream);
      expect(settlement.actualTokens).toBe(17);
      if (path === '/v1/responses') expect(wire).toContain('"total_tokens":17');
    }
  });

  it('settles a total-only delegated task without inventing token splits', async () => {
    const { call, trackLeases, flush } = await setup({
      fetchImpl: async () => Response.json({
        choices: [{ index: 0, message: { role: 'assistant', content: 'done' }, finish_reason: 'stop' }],
        usage: { total_tokens: 701 },
      }),
    });
    const quota = trackLeases();
    const result = await call('wireseal_delegate_subtask', { prompt: 'hi', model: primary });
    expect(result.structuredContent.content).toBe('done');
    await flush();
    expect(quota.releaseAndRecordCall).toHaveBeenCalledWith(expect.objectContaining({
      actualTokens: 701, promptTokens: 0, completionTokens: 0,
    }));
  });

  it.each(cases)('does not sign fractional or unsafe stream counts on %s', async (path, body) => {
    const { settlement, receipt, wire } = await exchange(path, body, {
      prompt_tokens: 10.25, completion_tokens: Number.MAX_SAFE_INTEGER + 1,
    }, true);
    expect(settlement.actualTokens).toBeGreaterThan(0);
    expect(settlement.actualTokens).toBeLessThan(10000);
    expect(settlement).toMatchObject({ promptTokens: 0, completionTokens: 0 });
    expect(receipt).toMatchObject({ promptTokens: null, completionTokens: null });
    expect(wire).not.toContain('10.25');
    expect(wire).not.toContain(String(Number.MAX_SAFE_INTEGER + 1));
  });

  it('keeps auxiliary provider data and maps input/output aliases to the same usage', async () => {
    const { wire, settlement } = await exchange('/v1/chat/completions', chat, {
      input_tokens: 19, output_tokens: 4, prompt_tokens_details: { cached_tokens: 3 },
      completion_tokens_details: { reasoning_tokens: 2 },
    });
    expect(settlement).toMatchObject({ actualTokens: 23, promptTokens: 19, completionTokens: 4 });
    expect(JSON.parse(wire).usage).toMatchObject({
      prompt_tokens: 19, completion_tokens: 4,
      prompt_tokens_details: { cached_tokens: 3 }, completion_tokens_details: { reasoning_tokens: 2 },
    });
  });
});

describe('Protocol-specific cache replay', () => {
  const cases = [
    ['/v1/chat/completions', chat],
    ['/v1/messages', { ...chat, max_tokens: 80 }],
    ['/v1/responses', { model: primary, input: 'hi' }],
    ['/mcp', tool('wireseal_delegate_subtask', { model: primary, prompt: 'hi', cache: true })],
  ] as const;
  const mutations = {
    truncated: () => ({ bodyText: '{' }),
    envelope: () => ({ bodyText: JSON.stringify({ model: primary, error: { message: 'unavailable' } }) }),
    wrongModel: (value: object) => ({ bodyText: JSON.stringify({ ...value, model: second }) }),
    wrongProvider: () => ({ upstreamProvider: 'elevenlabs' }),
    invalidChoice: (value: object) => ({
      bodyText: JSON.stringify({ ...value, choices: [null], output: [null], content: [null] }),
    }),
    undeclaredTool: (value: object) => ({
      bodyText: JSON.stringify({
        ...value,
        choices: [{ index: 0, message: { role: 'assistant', content: null, tool_calls: [
          { type: 'function', id: 'tool', function: { name: 'other', arguments: '{}' } },
        ] } }],
        output: [{ type: 'function_call', name: 'other', arguments: '{}', call_id: 'tool' }],
        content: [{ type: 'tool_use', name: 'other', id: 'tool', input: {} }],
      }),
    }),
  };
  async function replay(path: string, res: Response) {
    expect(res.status).toBe(200);
    if (path === '/mcp') {
      const rpc = await res.json() as { result: { structuredContent: { cache_status: string; receipt_id: string } } };
      return { state: rpc.result.structuredContent.cache_status, receiptId: rpc.result.structuredContent.receipt_id };
    }
    await res.arrayBuffer();
    return { state: res.headers.get(H.CACHE), receiptId: res.headers.get(H.RECEIPT_ID)! };
  }

  it.each(cases)('keeps stateless quota provenance distinct on %s', async (path, body) => {
    const { post, flush, store, fetchImpl } = await setup({ fetchImpl: async () => completion(primary, 'fresh') });
    const headers = {
      ...cached, ...sync, 'X-Wireseal-Provider': 'openrouter', [H.PROVIDER_KEY]: crypto.randomUUID(),
    };
    for (const [mode, state] of [['byok', 'MISS'], ['oauth-openrouter', 'MISS'], ['oauth-openrouter', 'HIT']] as const) {
      const result = await replay(path, await post(path, body, { ...headers, 'X-Wireseal-Provider-Auth': mode }));
      await flush();
      expect(result.state).toBe(state);
      expect((await store.getReceipt(result.receiptId))?.quotaSource).toBe(mode);
    }
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  const definition = { name: 'lookup', parameters: { type: 'object', required: ['path'], properties: { path: { type: 'string' } } } };
  it.each([
    ['/v1/chat/completions', { ...chat, tools: [{ type: 'function', function: definition }] }],
    ['/v1/messages', { ...chat, max_tokens: 80, tools: [{ name: definition.name, input_schema: definition.parameters }] }],
    ['/v1/responses', { model: primary, input: 'hi', tools: [{ type: 'function', ...definition }] }],
  ] as const)('serves well-formed declared tool results and skips malformed arguments on %s', async (path, body) => {
    const edge = new MockEdgeCache();
    vi.stubGlobal('caches', { default: edge });
    const { post, flush, fetchImpl } = await setup({
      fetchImpl: async () => Response.json({
        id: 'tool-answer', model: primary,
        choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [
          { type: 'function', id: 'call', function: { name: 'lookup', arguments: '{"path":"valid"}' } },
        ] } }],
      }),
    });
    const request = async () => {
      const { state } = await replay(path, await post(path, body, cached));
      await flush();
      return state;
    };
    expect(await request()).toBe('MISS');
    expect(await request()).toBe('HIT');
    const read = edge.match.bind(edge);
    vi.spyOn(edge, 'match').mockImplementationOnce(async input => {
      const row = await (await read(input))!.json() as { bodyText: string };
      return Response.json({ ...row, bodyText: row.bodyText.replace('path', 'other') });
    });
    expect(await request()).toBe('MISS');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  for (const [name, mutate] of Object.entries(mutations)) {
    it.each(cases)('skips ' + name + ' cache data on %s', async (path, body) => {
      const edge = new MockEdgeCache();
      vi.stubGlobal('caches', { default: edge });
      const { post, flush, fetchImpl } = await setup({ fetchImpl: async () => completion(primary, 'fresh') });
      const request = async () => {
        const { state } = await replay(path, await post(path, body, cached));
        await flush();
        return state;
      };
      expect(await request()).toBe('MISS');
      expect(await request()).toBe('HIT');
      const read = edge.match.bind(edge);
      vi.spyOn(edge, 'match').mockImplementationOnce(async (input) => {
        const row = await (await read(input))!.json() as { bodyText: string };
        return Response.json({ ...row, ...mutate(JSON.parse(row.bodyText)) });
      });
      expect(await request()).toBe('MISS');
      expect(await request()).toBe('HIT');
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });
  }
});

describe('OpenAI-compatible content and metadata', () => {
  const cases = [
    ['/v1/chat/completions', chat],
    ['/v1/messages', { ...chat, max_tokens: 80 }],
    ['/v1/responses', { model: primary, input: 'hi' }],
  ] as const;
  const parts = [{ type: 'text', text: 'first ' }, { type: 'output_text', text: 'second' }];

  it.each(cases)('preserves ordered text parts on %s and accepts numeric provider identifiers', async (path, body) => {
    const { post, flush, store } = await setup({
      fetchImpl: async () => Response.json({
        id: 21, created: 'not-a-timestamp', model: primary,
        choices: [{ index: 0, message: { role: 'assistant', content: parts }, finish_reason: 'stop' }],
      }),
    });
    const res = await post(path, body, persist);
    const wire = await res.text();
    await flush();
    expect(res.status).toBe(200);
    expect(wire).toContain('first second');
    expect(wire).not.toContain('not-a-timestamp');
    expect(typeof JSON.parse(wire).id).toBe('string');
    expect((await store.getReceipt(res.headers.get(H.RECEIPT_ID)!))?.responseSha256).toBe(await sha256Hex(wire));
  });

  it.each(cases)('preserves streamed text parts on %s and ignores unusable IDs', async (path, body) => {
    const { post, flush } = await setup({
      fetchImpl: async () => new Response(createSseStream([
        'data: ' + JSON.stringify({
          id: { broken: true }, created: 'not-a-timestamp', model: primary,
          choices: [{ index: 0, delta: { role: 'assistant', content: parts }, finish_reason: 'stop' }],
        }) + '\n\n', 'data: [DONE]\n\n',
      ]), { headers: { 'Content-Type': 'text/event-stream' } }),
    });
    const res = await post(path, { ...body, stream: true }, persist);
    const wire = await res.text();
    await flush();
    expect(res.status).toBe(200);
    expect(wire).toContain('first second');
    expect(wire).not.toContain('not-a-timestamp');
    expect(wire).not.toContain('"broken"');
    expect(wire).not.toContain('upstream_stream_error');
  });

  it('applies local stop matching across streamed text parts', async () => {
    let calls = 0;
    const { post, flush } = await setup({
      fetchImpl: async () => {
        if (++calls === 1) return Response.json({ error: { message: 'Unsupported parameter: stop' } }, { status: 400 });
        return new Response(createSseStream([
          'data: ' + JSON.stringify({
            model: primary, choices: [{ index: 0, delta: { content: parts }, finish_reason: 'stop' }],
          }) + '\n\n', 'data: [DONE]\n\n',
        ]), { headers: { 'Content-Type': 'text/event-stream' } });
      },
    });
    const res = await post('/v1/chat/completions', { ...chat, stop: ['t se'], stream: true });
    const wire = await res.text();
    await flush();
    expect(res.status).toBe(200);
    expect(wire).toContain('"content":"firs"');
    expect(wire).not.toContain('second');
  });

  it.each([
    { index: '0' }, { index: -1 }, { index: 0.1 }, { finish_reason: ['length'] },
  ])('rejects invalid nonstreaming choice metadata %#', async (meta) => {
    const { post } = await setup({
      fetchImpl: async () => Response.json({
        choices: [{ index: 0, message: { role: 'assistant', content: 'hello' }, finish_reason: 'stop', ...meta }],
      }),
    });
    expect((await post('/v1/chat/completions', chat)).status).toBe(502);
  });

  it('preserves the complete delegated text from split content parts', async () => {
    const { call } = await setup({
      fetchImpl: async () => Response.json({
        choices: [{ index: 0, message: { role: 'assistant', content: parts }, finish_reason: 'stop' }],
      }),
    });
    const result = await call('wireseal_delegate_subtask', { prompt: 'hi', model: primary });
    expect(result.structuredContent.content).toBe('first second');
  });
});

describe('Structured repair budget and cancellation', () => {
  const format = {
    type: 'json_schema', json_schema: {
      name: 'answer', schema: { type: 'object', required: ['answer'], properties: { answer: { type: 'string' } } },
    },
  };
  const cases = [
    ['/v1/chat/completions', { ...chat, response_format: format }],
    ['/v1/messages', { ...chat, max_tokens: 80, response_format: format }],
    ['/v1/responses', { model: primary, input: 'hi', text: { format } }],
  ] as const;

  it.each(cases)('ends a cancelled repair with one lease settlement and no receipt on %s', async (path, body) => {
    const client = new AbortController();
    const started = gate();
    let attempts = 0;
    const { env, post, trackLeases, store, flush, used } = await setup({
      fetchImpl: async () => {
        if (++attempts === 1) return completion(primary, 'invalid');
        started.open();
        return new Promise<Response>(() => {});
      },
    });
    const usage = new MockAnalyticsEngine();
    env.USAGE_AE = usage;
    const quota = trackLeases();
    const write = vi.spyOn(store, 'putReceipt');
    const pending = post(path, body, persist, client.signal);
    await started.wait;
    client.abort();
    const res = await pending;
    await flush();
    expect(attempts).toBe(2);
    expect(res.status).toBe(499);
    expect(usage.points.map(point => point.doubles?.[0])).toEqual([499]);
    expect(quota.release).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ actualTokens: 5 }));
    expect(quota.releaseAndRecordCall).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(used).not.toHaveBeenCalled();
    expect(res.headers.has(H.RECEIPT_ID)).toBe(false);
  });

  it.each(cases)('charges the repair to the remaining interactive deadline on %s', async (path, body) => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(now);
    let attempts = 0;
    const started = gate();
    let repairSignal: AbortSignal | undefined;
    const { post, flush } = await setup({
      now: Date.now,
      fetchImpl: async (_, init) => {
        if (++attempts === 1) {
          vi.setSystemTime(now + 11500);
          return completion(primary, 'invalid');
        }
        repairSignal = init?.signal ?? undefined;
        started.open();
        return new Promise<Response>(() => {});
      },
    });
    const controller = new AbortController();
    const pending = post(path, { ...body, model: primary + ':never-stop' }, {
      [H.PROVIDER_ONLY]: 'openrouter',
    }, controller.signal);
    await started.wait;
    await vi.advanceTimersByTimeAsync(500);
    const cancelled = repairSignal?.aborted;
    if (!cancelled) controller.abort();
    const res = await pending;
    await flush();
    expect(attempts).toBe(2);
    expect(cancelled).toBe(true);
    expect(res.status).toBe(200);
    expect(res.headers.get(H.STRUCTURED_OUTPUT)).toBe('failed');
  });
});
