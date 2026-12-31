// SPDX-License-Identifier: AGPL-3.0-only
import {
  InMemoryReceiptStore,
  verifyReceipt,
  WIRESEAL_HEADERS,
  type UpstreamProviderId,
} from '@wireseal/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGatewayApp } from '../index.js';
import { hedgeDelayMs } from '../lib/hedging.js';
import {
  recordLiveProviderObservation,
  resetLiveTelemetryForTests,
} from '../lib/live-telemetry.js';
import { getActiveProviderCooldowns, resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import {
  executeRoutedInference,
  planRouteExecution,
  resetSessionAffinityCacheForTests,
  type RoutePlan,
} from '../lib/router.js';
import { getSigningKeyMaterial } from '../lib/signing.js';
import { ClientAbortedError } from '../lib/upstreams/index.js';
import { createBaseTestEnv, createMockExecutionContext, MockAnalyticsEngine } from './helpers.js';

const model = 'deepseek/deepseek-v4.1-flash-1214';
const principal = {
  userId: 'test-fast',
  apiKeyId: 'test',
  isPlayground: false,
  isLiveProof: false,
  zdrOnly: false,
};
const env = createBaseTestEnv();
const messages = [{ role: 'user' as const, content: 'hello' }];
const credentials = (...providers: UpstreamProviderId[]) =>
  providers.map((provider) => ({
    provider,
    apiKey:
      provider === 'cloudflare-workers-ai'
        ? 'a1b2c3d4e5f60718293a4b5c6d7e8f90:cf-fixture-token'
        : 'fixture-' + provider,
    quotaSource: 'byok' as const,
  }));

function plan(
  requestedModel = model + ':fast',
  providers: UpstreamProviderId[] = ['munito', 'tokenrouter'],
) {
  return planRouteExecution({
    requestedModel,
    principal,
    env,
    allowFallback: false,
    resolveUserCredentials: async () => credentials(...providers),
  });
}

function execute(
  routePlan: RoutePlan,
  fetchImpl: typeof fetch,
  stream = false,
  signal?: AbortSignal,
) {
  return executeRoutedInference({
    plan: routePlan,
    env,
    fetchImpl,
    nowMs: Date.now(),
    now: Date.now,
    signal,
    userId: principal.userId,
    request: { model: routePlan.requestedModelId, messages, stream },
  });
}

function completion(init?: RequestInit): Response {
  return Response.json({
    id: 'chatcmpl-fast',
    object: 'chat.completion',
    created: 1,
    model: JSON.parse(String(init?.body)).model,
    choices: [
      { index: 0, message: { role: 'assistant', content: 'winner' }, finish_reason: 'stop' },
    ],
    usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
  });
}

function stalled(signal: AbortSignal) {
  return new Promise<Response>((_, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {
      once: true,
    });
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  resetFallbackQuotaLimiterForTests();
  resetLiveTelemetryForTests();
  resetSessionAffinityCacheForTests();
});
afterEach(() => {
  vi.useRealTimers();
});

describe(':fast before first response', () => {
  it('uses the live p95 for the primary, even with an explicit order, and bounds both tails', async () => {
    expect([undefined, 80, 1750, 9000].map(estimatedTtftMs => hedgeDelayMs({ estimatedTtftMs })))
      .toEqual([2200, 1200, 1750, 4500]);
    expect(hedgeDelayMs({ probeLatencyMs: 8900, estimatedTtftMs: 1800 })).toBe(1800);
    for (const invalid of [0, -1, NaN, Infinity]) {
      expect(hedgeDelayMs({ estimatedTtftMs: invalid, probeLatencyMs: invalid })).toBe(2200);
    }
    for (const ttftMs of [100, 500, 1777]) {
      await recordLiveProviderObservation(env, {
        provider: 'munito',
        modelId: model,
        status: 200,
        ttftMs,
        latencyMs: ttftMs,
        completionTokens: 1,
      });
    }
    const routePlan = await planRouteExecution({
      requestedModel: model + ':fast',
      principal,
      allowFallback: false,
      env,
      providerPrefs: { order: ['munito', 'tokenrouter'] },
      resolveUserCredentials: async () => credentials('munito', 'tokenrouter'),
    });
    const signals: AbortSignal[] = [];
    const result = execute(routePlan, async (_input, init) => {
      signals.push(init!.signal!);
      return signals.length === 1 ? stalled(init!.signal!) : completion(init);
    });
    await vi.advanceTimersByTimeAsync(1776);
    expect(signals).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(signals).toHaveLength(2);
    expect(await result).toMatchObject({
      candidate: { route: { provider: 'tokenrouter' } },
      hedgeDelayMs: 1777,
      attemptedProviders: ['munito', 'tokenrouter'],
      failoverCount: 0,
    });
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
    expect(
      await getActiveProviderCooldowns(env, { userId: principal.userId, nowMs: Date.now() }),
    ).toEqual([]);
  });

  it('does not launch a delayed call when the primary already succeeded', async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      completion(init),
    );
    const result = await execute(await plan('wireseal/never-stop:fast'), fetchImpl);
    expect(result.hedgeDelayMs).toBeUndefined();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each([
    ': processing\n\n',
    'data: {"choices":[{"index":0,"delta":{"role":"assistant","content":""}}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":35}}\n\n',
    'data: {"type":"ping"}\n\n',
  ])('does not let a stalled SSE preamble win the race %#', async (preamble) => {
    const cancel = vi.fn();
    const signals: AbortSignal[] = [];
    const chunk =
      'data: {"choices":[{"index":0,"delta":{"content":"winner"}}]}\n\ndata: [DONE]\n\n';
    const result = execute(
      await plan(),
      async (_input, init) => {
        signals.push(init!.signal!);
        const body =
          signals.length === 1
            ? new ReadableStream<Uint8Array>({
                start(c) {
                  c.enqueue(new TextEncoder().encode(preamble));
                },
                cancel,
              })
            : chunk;
        return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
      },
      true,
    );
    await vi.advanceTimersByTimeAsync(2199);
    expect(signals).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    const routed = await result;
    expect(routed.candidate.route.provider).toBe('tokenrouter');
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(routed.upstream.stream && (await new Response(routed.upstream.body).text())).toBe(chunk);
  });

  it('lets the primary win after the hedge starts and aborts the secondary', async () => {
    const signals: AbortSignal[] = [];
    const result = execute(await plan(), async (_input, init) => {
      signals.push(init!.signal!);
      if (signals.length > 1) return stalled(init!.signal!);
      await new Promise((resolve) => setTimeout(resolve, 2450));
      return completion(init);
    });
    await vi.advanceTimersByTimeAsync(2450);
    expect(await result).toMatchObject({
      candidate: { route: { provider: 'munito' } },
      hedgeDelayMs: 2200,
    });
    expect(signals.map((signal) => signal.aborted)).toEqual([false, true]);
  });

  it('keeps waiting for the primary after a fast 429 and charges the correct key once', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('tokenrouter'))
        return new Response('rate limited', { status: 429 });
      await new Promise((resolve) => setTimeout(resolve, 2600));
      return completion(init);
    });
    const result = execute(await plan(), fetchImpl);
    await vi.advanceTimersByTimeAsync(2600);
    expect(await result).toMatchObject({
      candidate: { route: { provider: 'munito' } },
      hedgeDelayMs: 2200,
      failoverCount: 1,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(
      await getActiveProviderCooldowns(env, { userId: principal.userId, nowMs: Date.now() }),
    ).toMatchObject([{ provider: 'tokenrouter', reason: 'upstream_429' }]);
  });

  it('continues once to #3 after both first attempts fail without re-dispatching either', async () => {
    const routePlan = await plan(model + ':never-stop:fast', [
      'munito',
      'tokenrouter',
      'orcarouter',
    ]);
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('munito'))
        await new Promise((resolve) => setTimeout(resolve, 2300));
      if (String(input).includes('orcarouter')) return completion(init);
      return new Response('busy', { status: 503 });
    });
    const result = execute(routePlan, fetchImpl);
    await vi.advanceTimersByTimeAsync(2300);
    expect(await result).toMatchObject({
      candidate: { route: { provider: 'orcarouter' } },
      hedgeDelayMs: 2200,
      failoverCount: 2,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it.each(['disabled', 'no modifier', 'ZDR', 'kill switch'])(
    'does not race when gated by %s',
    async (gate) => {
      const base =
        gate === 'ZDR'
          ? await plan('qwen/qwen3.8-27b:fast', ['cloudflare-workers-ai', 'groq'])
          : await plan(gate === 'no modifier' ? model : model + ':fast', [
              'munito',
              'orcarouter',
            ]);
      const routePlan = {
        ...base,
        // Deliberately pass a mixed plan to exercise the execution guard independently.
        zdrOnly: gate === 'ZDR',
        featureFlags: {
          ...base.featureFlags!,
          hedgingEnabled: gate !== 'disabled',
          killedProviders: new Set<UpstreamProviderId>(
            gate === 'kill switch' ? ['orcarouter'] : [],
          ),
        },
      };
      const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        await new Promise((resolve) => setTimeout(resolve, 5000));
        return completion(init);
      });
      const result = execute(routePlan, fetchImpl);
      await vi.advanceTimersByTimeAsync(5000);
      expect((await result).hedgeDelayMs).toBeUndefined();
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    },
  );

  it('propagates client cancellation to both pending requests without a third hop', async () => {
    const controller = new AbortController();
    const signals: AbortSignal[] = [];
    const result = execute(
      await plan(model + ':fast', ['munito', 'tokenrouter', 'orcarouter']),
      async (_input, init) => {
        signals.push(init!.signal!);
        return stalled(init!.signal!);
      },
      false,
      controller.signal,
    );
    await vi.advanceTimersByTimeAsync(2200);
    controller.abort();
    await expect(result).rejects.toBeInstanceOf(ClientAbortedError);
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
  });
});

describe('winning provider headers and signed receipts', () => {
  const createBindings = () => ({
    ...env,
    WIRESEAL_SELFHOST_API_KEY: 'test-self-host-key',
    USAGE_AE: new MockAnalyticsEngine(),
  });

  it('reports the winning attempt in MCP output, receipt and telemetry after failover', async () => {
    const store = new InMemoryReceiptStore();
    const bindings = createBindings();
    const app = createGatewayApp({
      receiptStore: store,
      resolveUserCredentials: async () => credentials('munito', 'tokenrouter'),
      fetchImpl: async (input, init) => {
        if (String(input).includes('munito')) {
          vi.setSystemTime(Date.now() + 500);
          return new Response('busy', { status: 429 });
        }
        vi.setSystemTime(Date.now() + 35);
        return completion(init);
      },
    });
    const { executionCtx, flushWaitUntil } = createMockExecutionContext();
    const res = await app.request(
      '/mcp',
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + bindings.WIRESEAL_SELFHOST_API_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'wireseal_delegate_subtask', arguments: { model, prompt: 'hello' } },
        }),
      },
      bindings,
      executionCtx,
    );
    const { result } = (await res.json()) as {
      result: { structuredContent: { receipt_id: string } };
    };
    expect(result.structuredContent).toMatchObject({
      provider: 'tokenrouter',
      failover_count: 1,
      ttft_ms: 35,
    });
    expect(await store.getReceipt(result.structuredContent.receipt_id)).toMatchObject({
      ttftMs: 35,
      latencyMs: 535,
    });
    await flushWaitUntil();
    expect(bindings.USAGE_AE.points).toMatchObject([{ doubles: [200, 3, 1, 35, 535] }]);
  });

  it.each([
    ['/v1/chat/completions', false],
    ['/v1/chat/completions', true],
    ['/v1/messages', false],
    ['/v1/responses', false],
  ] as const)('signs the actual winner on %s (stream %s)', async (path, stream) => {
    const store = new InMemoryReceiptStore();
    const signals: AbortSignal[] = [];
    let started!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const app = createGatewayApp({
      receiptStore: store,
      resolveUserCredentials: async () => credentials('munito', 'tokenrouter', 'orcarouter'),
      fetchImpl: async (_input, init) => {
        signals.push(init!.signal!);
        if (signals.length === 1) {
          started();
          return stalled(init!.signal!);
        }
        if (!stream) {
          await new Promise((resolve) => setTimeout(resolve, 35));
          return completion(init);
        }
        const frame = {
          id: 'chatcmpl-fast',
          object: 'chat.completion.chunk',
          created: 1,
          model: JSON.parse(String(init?.body)).model,
          choices: [
            { index: 0, delta: { role: 'assistant', content: 'winner' }, finish_reason: 'stop' },
          ],
        };
        return new Response('data: ' + JSON.stringify(frame) + '\n\ndata: [DONE]\n\n', {
          headers: { 'Content-Type': 'text/event-stream' },
        });
      },
    });
    const bindings = createBindings();
    const { executionCtx, flushWaitUntil } = createMockExecutionContext();
    const requested = 'deepseek/deepseek-v4.1:fast';
    const request = app.request(
      path,
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + bindings.WIRESEAL_SELFHOST_API_KEY,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: JSON.stringify({
          model: requested,
          stream,
          ...(path.includes('responses') ? { input: 'hello' } : { messages, max_tokens: 32 }),
        }),
      },
      bindings,
      executionCtx,
    );
    await firstStarted;
    await vi.advanceTimersByTimeAsync(stream ? 2200 : 2235);
    const res = await request;
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Wireseal-Hedged')).toBe('true');
    expect(res.headers.get('X-Wireseal-Hedge-Delay-Ms')).toBe('2200');
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('tokenrouter');
    expect(res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe(model);
    expect(res.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('false');
    expect(await res.text()).toContain('winner');
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
    await flushWaitUntil();
    const receipt = await store.getReceipt(res.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!);
    expect(receipt).toMatchObject({
      modelRequested: requested,
      modelServed: model,
      upstreamProvider: 'tokenrouter',
      attemptedProviders: ['munito', 'tokenrouter'],
      stream,
    });
    if (!stream) {
      expect(receipt).toMatchObject({ ttftMs: 35, latencyMs: 2235 });
      expect(bindings.USAGE_AE.points).toMatchObject([{ doubles: [200, 3, 1, 35, 2235] }]);
    }
    expect(await verifyReceipt(receipt!, (await getSigningKeyMaterial(bindings)).publicKey)).toBe(
      true,
    );
  });
});
