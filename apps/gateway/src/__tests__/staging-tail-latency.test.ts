// SPDX-License-Identifier: AGPL-3.0-only
import { getModelById } from '@wireseal/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCatalogSyncCacheForTests } from '../lib/catalog-sync.js';
import { resetLiveTelemetryForTests } from '../lib/live-telemetry.js';
import { createReceiptHashingStream } from '../lib/receipt-stream.js';
import { invokeGoogleGemini } from '../lib/upstreams/google-gemini.js';
import { invokeOpenAiCompat } from '../lib/upstreams/openai-compat.js';
import { fetchUpstreamHeaders, readResponseTextWithCap } from '../lib/upstreams/types.js';
import {
  executeRoutedInference,
  INTERACTIVE_FAILOVER_DEADLINE_MS,
  planRouteExecution,
  resetModelStatusCacheForTests,
  resetSessionAffinityCacheForTests,
  type RouteCandidate,
  type RoutePlan,
} from '../lib/router.js';
import { createBaseTestEnv } from './helpers.js';

function makeCandidate(
  modelId: string,
  provider: string,
  apiKey = 'test-key',
  keyLabel = 'default',
): RouteCandidate {
  const model = getModelById(modelId)!;
  const route = model.routes.find((r) => r.provider === provider)!;
  return {
    model,
    route,
    apiKey,
    keyLabel,
    quotaSource: provider === 'kilo-gateway' ? 'zero-signup-cloud' : 'byok',
    proofTier: 'T1-Audited',
    isFallbackModel: false,
  };
}

function makeOkJson(model: string, content = 'rescued reply'): Response {
  return new Response(
    JSON.stringify({
      id: 'chatcmpl_rescue',
      object: 'chat.completion',
      created: 1_798_000_000,
      model,
      choices: [
        { index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' },
      ],
      usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

function buildPlan(candidates: RouteCandidate[], overrides: Partial<RoutePlan> = {}): RoutePlan {
  return {
    requestedModelId: 'wireseal/never-stop',
    targetModel: candidates[0]!.model,
    isSemanticAlias: true,
    allowFallback: true,
    neverStop: true,
    zdrOnly: false,
    candidates,
    ...overrides,
  };
}

describe('P0 tail latency hardening (:never-stop deadline, pool diversity, retry budget, useful-delta TTFT)', () => {
  beforeEach(() => {
    resetModelStatusCacheForTests();
    resetSessionAffinityCacheForTests();
    resetCatalogSyncCacheForTests();
    resetLiveTelemetryForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('releases a stalled body at the deadline even if transport cancellation never resolves', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const body = new ReadableStream<Uint8Array>({ cancel });
    const read = readResponseTextWithCap(new Response(body), 512, 'openrouter', { timeoutMs: 200 })
      .catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(200);
    expect(await Promise.race([read, Promise.resolve('still waiting')])).toMatchObject({
      code: 'upstream_body_timeout',
    });
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it('detaches header listeners on a synchronous failure and after handing a live stream to the caller', async () => {
    const { signal } = new AbortController();
    const add = vi.spyOn(signal, 'addEventListener');
    const remove = vi.spyOn(signal, 'removeEventListener');
    const init = { signal, redirect: 'manual' as const };
    const failure = new Error('test network failure');
    await expect(fetchUpstreamHeaders(() => { throw failure; }, 'https://test.invalid', init)).rejects.toBe(failure);
    const cancel = vi.fn();
    const body = new ReadableStream({ cancel });
    const successful = await fetchUpstreamHeaders(async () => new Response(body), 'https://test.invalid', init);
    expect(successful.body).toBe(body);
    expect(cancel).not.toHaveBeenCalled();
    for (const [type, handler] of add.mock.calls) {
      expect(remove).toHaveBeenCalledWith(type, handler);
    }
    await body.cancel();
  });

  describe.each(['openai', 'gemini'])('%s header cancellation', provider => {
    function dispatch(fetchImpl: typeof fetch, signal?: AbortSignal) {
      const options = {
        apiKey: crypto.randomUUID(),
        upstreamModelId: 'gemini-2.5-flash',
        servedModelId: 'google/gemini-2.5-flash',
        nowMs: Date.now(),
        now: Date.now,
        ttfbTimeoutMs: 200,
        request: {
          model: 'google/gemini-2.5-flash', stream: false,
          messages: [{ role: 'user' as const, content: 'hello' }],
        },
        fetchImpl, signal,
      };
      return (provider === 'gemini' ? invokeGoogleGemini(options)
        : invokeOpenAiCompat({ ...options, provider: 'openrouter' })).catch((error: unknown) => error);
    }

    it.each(['timeout', 'disconnect'])('settles on %s and disposes headers delivered late by a transport ignoring abort', async cause => {
      vi.useFakeTimers();
      const caller = new AbortController();
      let finish!: (value: Response) => void;
      const send = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; }));
      const pending = dispatch(send, caller.signal);
      await vi.advanceTimersByTimeAsync(199);
      expect(send).toHaveBeenCalledOnce();
      if (cause === 'disconnect') caller.abort();
      await vi.advanceTimersByTimeAsync(1);
      const result = await Promise.race([pending, Promise.resolve('waiting')]);
      expect(result).toMatchObject(cause === 'timeout'
        ? { code: 'upstream_ttfb_timeout', status: 503 }
        : { name: 'ClientAbortedError' });
      expect(vi.getTimerCount()).toBe(0);
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      finish(new Response(new ReadableStream({ cancel })));
      await vi.advanceTimersByTimeAsync(0);
      expect(cancel).toHaveBeenCalledOnce();
    });

    it.each([307, 202])('does not await indefinite cancellation after HTTP %i', async status => {
      vi.useFakeTimers();
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      const pending = dispatch(async () => new Response(new ReadableStream({ cancel }), { status }));
      await vi.advanceTimersByTimeAsync(10);
      expect(cancel).toHaveBeenCalledOnce();
      expect(await Promise.race([pending, Promise.resolve('waiting')])).toMatchObject({
        status: 502,
        code: status === 307 ? 'upstream_redirect_blocked' : 'upstream_job_pending',
      });
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it.each(['openai', 'gemini'])('charges %s body reads and SSE peeks to the shared deadline', async (provider) => {
    vi.useFakeTimers();
    for (const phase of ['sse', 'json', 'http error']) {
      const cancel = vi.fn();
      const options = {
        upstreamModelId: 'gemini-2.5-flash',
        servedModelId: 'google/gemini-2.5-flash',
        apiKey: 'fixture',
        nowMs: Date.now(),
        now: Date.now,
        deadlineAtMs: Date.now() + 500,
        ttfbTimeoutMs: 12000,
        request: {
          model: 'google/gemini-2.5-flash',
          stream: phase === 'sse',
          messages: [{ role: 'user' as const, content: 'hello' }],
        },
        fetchImpl: async () => {
          await new Promise((resolve) => setTimeout(resolve, 400));
          return new Response(new ReadableStream<Uint8Array>({ cancel }), {
            headers: { 'Content-Type': phase === 'sse' ? 'text/event-stream' : 'application/json' },
            status: phase === 'http error' ? 429 : 200,
          });
        },
      };
      const result = (provider === 'gemini'
        ? invokeGoogleGemini(options)
        : invokeOpenAiCompat({ ...options, provider: 'openrouter' })
      ).catch((error: unknown) => error);

      await vi.advanceTimersByTimeAsync(499);
      expect(cancel).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(cancel, phase).toHaveBeenCalledOnce();
      expect(await result).toMatchObject({
        status: phase === 'sse' ? 503 : phase === 'http error' ? 429 : 504,
      });
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it.each(['planned', 'retry'])('stops a %s queue wait as soon as the client disconnects', async (phase) => {
    vi.useFakeTimers();
    const candidate = makeCandidate('deepseek/deepseek-v4.1-flash-1214', 'munito');
    const controller = new AbortController();
    const fetchImpl = vi.fn(async () => new Response('busy', {
      status: 429, headers: { 'Retry-After': '3' },
    }));
    const result = executeRoutedInference({
      plan: buildPlan([candidate], phase === 'planned' ? { preQueueWaitMs: 3000 } : {}),
      request: { model: candidate.model.id, stream: false, messages: [{ role: 'user', content: 'hi' }] },
      env: createBaseTestEnv(),
      signal: controller.signal,
      nowMs: Date.now(),
      now: Date.now,
      fetchImpl,
    }).catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(50);
    controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(await Promise.race([result, Promise.resolve('still waiting')])).toMatchObject({
      name: 'ClientAbortedError',
    });
    expect(vi.getTimerCount()).toBe(0);
    expect(fetchImpl).toHaveBeenCalledTimes(phase === 'planned' ? 0 : 1);
  });

  it('bounds interactive non-reasoning :never-stop failover strictly within the shared 12s deadline (including retries)', async () => {
    vi.useFakeTimers();
    const env = createBaseTestEnv();
    const startMs = Date.now();
    const c1 = makeCandidate('deepseek/deepseek-v4.1-flash-1214', 'munito', 'k1');
    const c2 = makeCandidate('deepseek/deepseek-v4.1-flash-1214', 'tokenrouter', 'k2');
    const c3 = makeCandidate('deepseek/deepseek-v4.1-flash-1017', 'kado', 'k3');

    const callTimestamps: number[] = [];
    const promise = executeRoutedInference({
      plan: buildPlan([c1, c2, c3], { routeTier: 'standard' }),
      request: {
        model: 'wireseal/never-stop',
        stream: false,
        messages: [{ role: 'user', content: 'quick answer' }],
      },
      env,
      nowMs: startMs,
      now: () => Date.now(),
      fetchImpl: async (_input, init) => {
        callTimestamps.push(Date.now() - startMs);
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      },
    });
    const rejection = expect(promise).rejects.toMatchObject({ status: 503 });

    await vi.advanceTimersByTimeAsync(INTERACTIVE_FAILOVER_DEADLINE_MS + 500);
    await rejection;

    // Hop 1 consumed ~12s deadline, so hops 2 & 3 MUST NOT stack into 30s+ stalls!
    expect(callTimestamps).toHaveLength(1);
    expect(Date.now() - startMs).toBeLessThanOrEqual(INTERACTIVE_FAILOVER_DEADLINE_MS + 500);
  });

  it('does not refund attempt budget on queued 429 retry and skips micro-queue when deadline lacks headroom', async () => {
    vi.useFakeTimers();
    const env = createBaseTestEnv();
    const startMs = Date.now();
    const c1 = makeCandidate('deepseek/deepseek-v4.1-flash-1214', 'munito', 'k1');
    let calls = 0;
    let sleptMs = 0;

    const promise = executeRoutedInference({
      plan: buildPlan([c1], {
        requestedModelId: 'deepseek/deepseek-v4.1-flash-1214',
        isSemanticAlias: false,
        allowFallback: false,
        neverStop: false,
      }),
      request: {
        model: 'deepseek/deepseek-v4.1-flash-1214',
        stream: false,
        messages: [{ role: 'user', content: 'hi' }],
      },
      env,
      nowMs: startMs,
      now: () => Date.now(),
      sleepImpl: async (ms) => {
        sleptMs += ms;
        await vi.advanceTimersByTimeAsync(ms);
      },
      fetchImpl: async () => {
        calls++;
        return new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '1' },
        });
      },
    });

    const rejection = expect(promise).rejects.toMatchObject({ status: 429 });
    await vi.runAllTimersAsync();
    await rejection;

    // Exactly 1 initial attempt + 1 bounded queued retry (no refund loop!)
    expect(calls).toBe(2);
    expect(sleptMs).toBe(1_100);
  });

  it('prefers independent healthy quota pools before revisiting another model on a slow/429 account', async () => {
    const env = createBaseTestEnv();
    const nowMs = Date.parse('2026-12-28T20:00:00.000Z');
    const c1 = makeCandidate('google/gemma-4-31b-it:free', 'openrouter', 'sk-or-1', 'default');
    const c2 = makeCandidate('nvidia/nemotron-3.5-lightning:free', 'openrouter', 'sk-or-1', 'default');
    const c3 = makeCandidate('deepseek/deepseek-v4.1-flash-1017', 'kado', 'kado-1', 'default');

    const visited: string[] = [];
    const res = await executeRoutedInference({
      plan: buildPlan([c1, c2, c3], { routeTier: 'standard' }),
      request: {
        model: 'wireseal/never-stop',
        stream: false,
        messages: [{ role: 'user', content: 'hi' }],
      },
      env,
      nowMs,
      fetchImpl: async (input) => {
        const url = String(input);
        visited.push(url);
        if (url.includes('openrouter.ai')) {
          return new Response(JSON.stringify({ error: { message: 'too many requests' } }), {
            status: 429,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return makeOkJson('deepseek/deepseek-v4.1-flash-1017');
      },
    });

    expect(res.candidate.route.provider).toBe('kado');
    expect(visited).toHaveLength(2);
    expect(visited[0]).toContain('openrouter.ai');
    expect(visited[1]).toContain('kado.so');
    expect(res.attemptStartedAtMs).toBeGreaterThanOrEqual(nowMs);
  });

  it('interleaves independent pools inside planRouteExecution for wireseal/never-stop', async () => {
    const env = createBaseTestEnv();
    const nowMs = Date.parse('2026-12-28T20:00:00.000Z');
    const plan = await planRouteExecution({
      requestedModel: 'wireseal/never-stop',
      allowFallback: true,
      principal: {
        userId: 'user_pool_diversity',
        apiKeyId: 'key_pool_div',
        isPlayground: false,
        isLiveProof: false,
        zdrOnly: false,
      },
      env,
      nowMs,
      complexityInput: { messages: [{ role: 'user', content: 'Explain CRDTs briefly.' }] },
      resolveUserCredentials: async () => [
        { provider: 'openrouter', keyLabel: 'default', apiKey: 'sk-or-test', quotaSource: 'oauth-openrouter' },
        { provider: 'kilo-gateway', keyLabel: 'keyless', apiKey: 'keyless', quotaSource: 'zero-signup-cloud' },
        { provider: 'kado', keyLabel: 'default', apiKey: 'kado_live_test', quotaSource: 'oauth-kado' },
      ],
    });

    const firstThreePools = new Set(
      plan.candidates.slice(0, 3).map((c) => `${c.route.provider}:${c.keyLabel}`),
    );
    expect(firstThreePools.size).toBe(3);
  });

  it('charges inner OpenAI compatibility retries against the shared interactive deadline', async () => {
    const env = createBaseTestEnv();
    let fakeNow = 1_798_000_000_000;
    const c1 = makeCandidate('deepseek/deepseek-v4.1-flash-1214', 'munito', 'k1');
    const c2 = makeCandidate('deepseek/deepseek-v4.1-flash-1017', 'kado', 'k2');

    let calls = 0;
    const res = await executeRoutedInference({
      plan: buildPlan([c1, c2], { routeTier: 'standard' }),
      request: {
        model: 'wireseal/never-stop',
        stream: false,
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'out', schema: { type: 'object', properties: { ok: { type: 'boolean' } } } },
        },
        messages: [{ role: 'user', content: 'return json' }],
      },
      env,
      nowMs: fakeNow,
      now: () => fakeNow,
      fetchImpl: async (input) => {
        calls++;
        if (calls === 1) {
          // Simulate a slow 400 rejection that exhausts the 12s deadline
          fakeNow += INTERACTIVE_FAILOVER_DEADLINE_MS + 100;
          return new Response(
            JSON.stringify({ error: { message: 'response_format json_schema is not supported' } }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return makeOkJson(String(input));
      },
    }).catch((err: unknown) => err);

    // Must NOT execute an inner schema retry OR a second slow hop after deadline expired!
    expect(calls).toBe(1);
    expect((res as { status?: number }).status).toBe(400);
  });

  it('measures ttftMs strictly to first useful content/tool delta relative to attemptStartedAtMs', async () => {
    const encoder = new TextEncoder();
    let clock = 1_000;
    const steps: Array<{ readonly at: number; readonly payload: string }> = [
      { at: 1_150, payload: ': keep-alive\n\n' },
      {
        at: 1_150,
        payload: `data: ${JSON.stringify({ id: 'c1', choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] })}\n\n`,
      },
      {
        at: 1_320,
        payload: `data: ${JSON.stringify({ id: 'c1', choices: [{ index: 0, delta: { content: 'Hello' }, finish_reason: null }] })}\n\n`,
      },
      { at: 1_500, payload: 'data: [DONE]\n\n' },
    ];
    let stepIdx = 0;
    const source = new ReadableStream<Uint8Array>({
      pull(controller) {
        const step = steps[stepIdx++];
        if (!step) {
          controller.close();
          return;
        }
        clock = step.at;
        controller.enqueue(encoder.encode(step.payload));
      },
    }, { highWaterMark: 0 });

    const { readable, telemetryPromise } = createReceiptHashingStream({
      source,
      startedAtMs: 0,
      attemptStartedAtMs: 1_000,
      now: () => clock,
      streamProtocol: 'openai',
    });

    const reader = readable.getReader();
    while (!(await reader.read()).done) {
      // drain
    }
    const telemetry = await telemetryPromise;
    expect(telemetry.ttftMs).toBe(320);
    expect(telemetry.latencyMs).toBe(1_500);
  });

  it('measures Anthropic and OpenAI Responses ttftMs strictly on first useful tool/text delta', async () => {
    const encoder = new TextEncoder();
    let clock = 500;
    const antSteps: Array<{ readonly at: number; readonly payload: string }> = [
      { at: 550, payload: `event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 5 } } })}\n\n` },
      { at: 700, payload: `event: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', content_block: { type: 'tool_use', id: 'tu_1', name: 'search' } })}\n\n` },
      { at: 900, payload: `event: message_stop\ndata: {"type":"message_stop"}\n\n` },
    ];
    let antIdx = 0;
    const anthropicSource = new ReadableStream<Uint8Array>({
      pull(controller) {
        const step = antSteps[antIdx++];
        if (!step) {
          controller.close();
          return;
        }
        clock = step.at;
        controller.enqueue(encoder.encode(step.payload));
      },
    }, { highWaterMark: 0 });
    const ant = createReceiptHashingStream({
      source: anthropicSource,
      startedAtMs: 0,
      attemptStartedAtMs: 500,
      now: () => clock,
      streamProtocol: 'anthropic',
    });
    const r1 = ant.readable.getReader();
    while (!(await r1.read()).done) {
      // drain
    }
    expect((await ant.telemetryPromise).ttftMs).toBe(200);
    expect((await ant.telemetryPromise).latencyMs).toBe(900);

    clock = 200;
    const respSteps: Array<{ readonly at: number; readonly payload: string }> = [
      { at: 260, payload: `data: ${JSON.stringify({ type: 'response.created' })}\n\n` },
      { at: 460, payload: `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'Hi' })}\n\n` },
      { at: 600, payload: `data: ${JSON.stringify({ type: 'response.completed' })}\n\n` },
    ];
    let respIdx = 0;
    const respSource = new ReadableStream<Uint8Array>({
      pull(controller) {
        const step = respSteps[respIdx++];
        if (!step) {
          controller.close();
          return;
        }
        clock = step.at;
        controller.enqueue(encoder.encode(step.payload));
      },
    }, { highWaterMark: 0 });
    const resp = createReceiptHashingStream({
      source: respSource,
      startedAtMs: 100,
      attemptStartedAtMs: 200,
      now: () => clock,
      streamProtocol: 'openai-responses',
    });
    const r2 = resp.readable.getReader();
    while (!(await r2.read()).done) {
      // drain
    }
    expect((await resp.telemetryPromise).ttftMs).toBe(260);
    expect((await resp.telemetryPromise).latencyMs).toBe(500);
  });
});
