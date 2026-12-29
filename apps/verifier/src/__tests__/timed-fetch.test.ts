// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InMemoryReceiptStore } from '@wireseal/shared';
import { runBatchCompaction } from '../cron/compactor.js';
import { sendVerifierHeartbeat } from '../lib/heartbeat.js';
import { createUpstreamInvoker, type FetchLike } from '../lib/upstream-client.js';
import { mirrorCheckpointToGitHub } from '../merkle-publisher.js';
import { buildZeroSignupProbeTargets, executeZeroSignupE2EProbe } from '../probes/runner.js';

function stalledBody(status = 200) {
  const cancel = vi.fn(() => new Promise<void>(() => {}));
  const response = new Response(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode('{')); },
    cancel,
  }), { status });
  return { response, cancel };
}

function invoke(fetchFn: FetchLike, provider: 'openrouter' | 'google-ai-studio') {
  return createUpstreamInvoker({ ENVIRONMENT: 'test' }, fetchFn).invoke({
    provider, apiKey: 'fixture', upstreamModelId: 'fixture',
    maxTokens: 4, messages: [{ role: 'user', content: 'ok' }], timeoutMs: 200,
  });
}

describe('verifier transport deadlines', () => {
  afterEach(() => { vi.useRealTimers(); });

  it.each(['openrouter', 'google-ai-studio'] as const)(
    'stops %s after the first byte if the stream ignores abort', async (provider) => {
      vi.useFakeTimers();
      const { response, cancel } = stalledBody();
      let init: RequestInit | undefined;
      let errorName = '';
      const proof = invoke(async (_, options) => {
        init = options;
        return response;
      }, provider).catch((err) => { errorName = err.name; });
      await vi.advanceTimersByTimeAsync(201);
      expect(init?.redirect).toBe('manual');
      expect(init?.signal?.aborted).toBe(true);
      expect(errorName).toBe('TimeoutError');
      expect(cancel).toHaveBeenCalledOnce();
      await proof;
      expect(response.body?.locked).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('disposes of late responses without continuing the request', async () => {
    vi.useFakeTimers();
    const { response, cancel } = stalledBody();
    let errorName = '';
    let finish!: (response: Response) => void;
    const fetchFn = () => new Promise<Response>((resolve) => { finish = resolve; });
    const proof = invoke(fetchFn, 'openrouter').catch((err) => { errorName = err.name; });
    await vi.advanceTimersByTimeAsync(201);
    expect(errorName).toBe('TimeoutError');
    finish(response);
    await vi.advanceTimersByTimeAsync(0);
    expect(cancel).toHaveBeenCalledOnce();
    await proof;
  });

  it.each([301, 307, 401, 503])('never waits for the discarded HTTP %i stream', async (status) => {
    vi.useFakeTimers();
    const { response, cancel } = stalledBody(status);
    let error = '';
    const proof = invoke(async () => response, 'openrouter').catch((err) => { error = err.message; });
    await vi.advanceTimersByTimeAsync(1);
    expect(error).toContain(`HTTP ${status}`);
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    await proof;
  });

  it.each([true, false])('rejects a large probe body before JSON parsing (declared length %s)', async (declared) => {
    const cancel = vi.fn();
    const response = new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(2 * 1024 * 1024 + 1)); },
      cancel,
    }), { headers: declared ? { 'Content-Length': '2097153' } : {} });
    vi.useFakeTimers();
    let error = '';
    const proof = invoke(async () => response, 'openrouter').catch((err) => { error = err.message; });
    await vi.advanceTimersByTimeAsync(1);
    expect(error).toContain('byte limit');
    expect(cancel).toHaveBeenCalledOnce();
    await proof;
  });

  it('bounds the status-only heartbeat and discards response bodies', async () => {
    vi.useFakeTimers();
    const { response, cancel } = stalledBody();
    const url = 'https://heartbeat.invalid/check';
    const outcomes: boolean[] = [];
    void sendVerifierHeartbeat(url, async () => response, 10).then((ok) => { outcomes.push(ok); });
    void sendVerifierHeartbeat(url, async () => new Promise<Response>(() => {}), 10)
      .then((ok) => { outcomes.push(ok); });
    await vi.advanceTimersByTimeAsync(11);
    expect(outcomes).toEqual([true, false]);
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('continues lightweight catalog refresh when one provider never completes its body', async () => {
    vi.useFakeTimers();
    const { response, cancel } = stalledBody();
    let started!: () => void;
    const first = new Promise<void>(resolve => { started = resolve; });
    let requests = 0;
    const run = runBatchCompaction({
      store: new InMemoryReceiptStore(), env: { ENVIRONMENT: 'test' },
      fetchFn: async () => {
        if (++requests === 1) {
          started();
          return response;
        }
        return new Response(null, { status: 404 });
      },
    });
    await first;
    const initial = requests;
    await vi.advanceTimersByTimeAsync(2001);
    expect(cancel).toHaveBeenCalledOnce();
    expect(requests).toBeGreaterThan(initial);
    await expect(run).resolves.toMatchObject({ treeSize: 0 });
  });

  it('classifies a stalled AI Horde status body as a timeout', async () => {
    vi.useFakeTimers();
    const { response, cancel } = stalledBody();
    const target = buildZeroSignupProbeTargets().find(({ route }) => route.provider === 'aihorde')!;
    let code: string | undefined;
    const task = executeZeroSignupE2EProbe({
      env: { ENVIRONMENT: 'test' }, target, fetchFn: async () => response,
      useAiHordeStatusProbe: true, timeoutMs: 500,
    }).then((result) => { code = result.errorCode; });
    await vi.advanceTimersByTimeAsync(501);
    expect(code).toBe('timeout');
    expect(cancel).toHaveBeenCalledOnce();
    await task;
  });

  it('skips the delayed AI Horde poll after the completion deadline', async () => {
    vi.useFakeTimers();
    const target = buildZeroSignupProbeTargets().find(({ route }) => route.provider === 'aihorde')!;
    const fetchFn = vi.fn(async () => Response.json({ id: 'queued' }, { status: 202 }));
    const probe = executeZeroSignupE2EProbe({
      env: { ENVIRONMENT: 'test' }, target, fetchFn, timeoutMs: 500, aiHordePollDelayMs: 800,
    });
    await vi.advanceTimersByTimeAsync(501);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(400);
    expect(fetchFn).toHaveBeenCalledOnce();
    expect((await probe).errorCode).toBe('timeout');
  });

  it('shares the mirror deadline across GET and PUT even if the second fetch ignores abort', async () => {
    vi.useFakeTimers();
    const methods: string[] = [];
    let settled = false;
    const task = mirrorCheckpointToGitHub({
      token: 'fixture', repo: 'example/demo',
      checkpoint: { origin: 'example', treeSize: 1, rootHashBase64: 'test', note: 'test', updatedAt: new Date().toISOString() },
      fetchFn: async (_, init) => {
        methods.push(init?.method ?? '');
        if (init?.method === 'GET') {
          await new Promise(resolve => setTimeout(resolve, 4800));
          return new Response(null, { status: 404 });
        }
        return new Promise<Response>(() => {});
      },
    }).catch(() => false).then((result) => { settled = true; return result; });
    await vi.advanceTimersByTimeAsync(5001);
    expect(methods).toEqual(['GET', 'PUT']);
    expect(settled).toBe(true);
    expect(await task).toBe(false);
  });
});
