// SPDX-License-Identifier: AGPL-3.0-only
import {
  bytesToBase64,
  computeMerkleRoot,
  generateEd25519KeyPair,
  InMemoryReceiptStore,
  signCheckpoint,
  verifyCheckpoint,
} from '@wireseal/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeWaitUntil, type ServiceBindingLike } from '../env.js';
import { createGatewayApp } from '../index.js';
import { resetCatalogSyncCacheForTests } from '../lib/catalog-sync.js';
import {
  maybeTriggerPiggybackCompaction,
  MIN_TRIGGER_INTERVAL_MS,
  PIGGYBACK_COMPACT_URL,
  resetPiggybackCompactorForTests,
} from '../lib/piggyback-compactor.js';
import { KV_MODELS_STATUS_KEY, resetModelStatusCacheForTests } from '../lib/router.js';
import { resetStatusRouteCacheForTests } from '../routes/status.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  MockKVNamespace,
} from './helpers.js';

const TEST_SENTRY_DSN = 'https://abc123def456@o123456.ingest.sentry.io/7890123';

function createCatalogMockFetch(): typeof globalThis.fetch {
  return async () =>
    new Response(
      JSON.stringify({
        data: [
          {
            id: 'google/gemma-4-31b-it:free',
            pricing: { prompt: '0', completion: '0' },
          },
        ],
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      },
    );
}

describe('V3.3 Wave 2 Backend Hardening: Sentry Error Reporting & Piggyback Compactor', () => {
  beforeEach(() => {
    resetPiggybackCompactorForTests();
    resetStatusRouteCacheForTests();
    resetModelStatusCacheForTests();
    resetCatalogSyncCacheForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('uses the registered route and error type for unhandled failures without recording request values', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    let body = '';
    const app = createGatewayApp({
      fetchImpl: async (_, init) => {
        body = String(init?.body);
        return new Response(null);
      },
    });
    app.get('/__test/detail/:id', () => { throw new TypeError('synthetic-failure-field'); });
    const ctx = createMockExecutionContext();
    const res = await app.fetch(
      new Request('https://api.wireseal.dev/__test/detail/synthetic-path-field'),
      createBaseTestEnv({ SENTRY_DSN: TEST_SENTRY_DSN }),
      ctx.executionCtx,
    );
    expect(res.status).toBe(500);
    await ctx.flushWaitUntil();
    expect(body.includes('synthetic-')).toBe(false);
    expect(body).toContain('/__test/detail/:id');
    expect(body).toContain('TypeError');
    expect(log).toHaveBeenCalledWith(
      '[wireseal-gateway] unhandled error:', 'TypeError', '/__test/detail/:id',
    );
  });

  it('handles rejected background promises before registering them with waitUntil', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = createGatewayApp();
    app.get('/__test/background', (c) => {
      safeWaitUntil(c, Promise.reject(new Error('synthetic-background-data')));
      return c.json({ ok: true });
    });
    const ctx = createMockExecutionContext();
    await app.fetch(new Request('https://api.wireseal.dev/__test/background'), createBaseTestEnv(), ctx.executionCtx);
    await expect(ctx.flushWaitUntil()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith('[wireseal-gateway] background task failed:', 'Error');
  });

  it.each(['stalled fetch', 'stalled discard', 'redirect'] as const)(
    'releases the piggyback lock after a %s without following redirects', async (scenario) => {
      vi.useFakeTimers();
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      let options: RequestInit | undefined;
      let finish!: (response: Response) => void;
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      const response = new Response(new ReadableStream({ cancel }), {
        status: scenario === 'redirect' ? 302 : 200,
      });
      const env = createBaseTestEnv({
        INTERNAL_VERIFIER_SECRET: 'test-binding',
        VERIFIER: {
          fetch: async (_input, init) => {
            options = init;
            if (scenario === 'stalled fetch') return new Promise<Response>((resolve) => { finish = resolve; });
            return response;
          },
        },
      });
      const app = createGatewayApp();
      app.get('/__test/compact', (c) => c.json(maybeTriggerPiggybackCompaction(c, null)));
      const ctx = createMockExecutionContext();
      const run = () => app.fetch(new Request('https://api.wireseal.dev/__test/compact'), env, ctx.executionCtx);
      expect(await (await run()).json()).toBe(true);
      let settled = false;
      void ctx.flushWaitUntil().then(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(16_000);
      expect(settled).toBe(true);
      expect(options?.redirect).toBe('manual');
      if (scenario === 'stalled fetch') {
        expect(options?.signal?.aborted).toBe(true);
        finish(response);
        await vi.advanceTimersByTimeAsync(0);
      } else if (scenario === 'redirect') {
        expect(log).toHaveBeenCalledTimes(1);
      }
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(await (await run()).json()).toBe(false);
      await vi.advanceTimersByTimeAsync(MIN_TRIGGER_INTERVAL_MS);
      env.VERIFIER = { fetch: async () => new Response(null) };
      expect(await (await run()).json()).toBe(true);
      await ctx.flushWaitUntil();
    },
  );

  it('app.onError sends non-blocking Sentry envelope via waitUntil when SENTRY_DSN is set and no-ops when unset', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const sentryRequests: Array<{ url: string; method: string; body: string }> = [];
    const fetchImpl: typeof globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      sentryRequests.push({
        url,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : '',
      });
      return new Response('{}', { status: 200 });
    };

    const app = createGatewayApp({ fetchImpl });
    app.get('/__test/boom', () => {
      throw new Error('Simulated unhandled gateway crash with secret sk-or-v1-supersecret12345');
    });

    // 1. SENTRY_DSN unset -> clean 500 and ZERO outbound Sentry calls
    const { executionCtx: ctxNoDsn, flushWaitUntil: flushNoDsn } = createMockExecutionContext();
    const resNoDsn = await app.fetch(
      new Request('http://api.wireseal.dev/__test/boom', { method: 'GET' }),
      createBaseTestEnv({ ENVIRONMENT: 'staging' }),
      ctxNoDsn,
    );
    expect(resNoDsn.status).toBe(500);
    await flushNoDsn();
    expect(sentryRequests).toHaveLength(0);

    // 2. SENTRY_DSN set -> returns 500 immediately and delivers Sentry envelope in waitUntil
    const { executionCtx: ctxWithDsn, flushWaitUntil: flushWithDsn } = createMockExecutionContext();
    const resWithDsn = await app.fetch(
      new Request('http://api.wireseal.dev/__test/boom', { method: 'GET' }),
      createBaseTestEnv({ ENVIRONMENT: 'staging', SENTRY_DSN: TEST_SENTRY_DSN }),
      ctxWithDsn,
    );
    expect(resWithDsn.status).toBe(500);
    await flushWithDsn();

    expect(sentryRequests).toHaveLength(1);
    expect(sentryRequests[0]!.url).toBe('https://o123456.ingest.sentry.io/api/7890123/envelope/');
    expect(sentryRequests[0]!.method).toBe('POST');

    const lines = sentryRequests[0]!.body.split('\n');
    expect(lines).toHaveLength(3);
    const eventPayload = JSON.parse(lines[2]!) as {
      environment: string;
      release: string;
      tags: Record<string, string>;
      exception: { values: Array<{ value: string }> };
    };
    expect(eventPayload.environment).toBe('staging');
    expect(eventPayload.release).toBe('5.5.0');
    expect(eventPayload.tags.service).toBe('wireseal-gateway');
    expect(eventPayload.tags.path).toBe('/__test/boom');
    expect(eventPayload.tags.method).toBe('GET');
    // Secret redaction preserved end-to-end
    expect(eventPayload.exception.values[0]!.value).not.toContain('sk-or-v1-supersecret12345');
    expect(eventPayload.exception.values[0]!.value).toContain('[REDACTED]');
  });

  it('piggyback-compactor triggers POST /internal/compact when models:status:latest is missing or >15m stale, throttles to 1 per 15m, and skips when fresh', async () => {
    const kv = new MockKVNamespace();
    let nowMs = Date.parse('2026-12-21T12:00:00.000Z');
    const verifierCalls: Array<{ url: string; method: string; secret: string | null; body: string }> = [];

    const mockVerifier: ServiceBindingLike = {
      async fetch(input, init) {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const headers = new Headers(init?.headers);
        verifierCalls.push({
          url,
          method: init?.method ?? 'GET',
          secret: headers.get('X-Wireseal-Internal-Secret'),
          body: typeof init?.body === 'string' ? init.body : '',
        });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    };

    const app = createGatewayApp({
      fetchImpl: createCatalogMockFetch(),
      now: () => nowMs,
    });

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      VERIFIER: mockVerifier,
      INTERNAL_VERIFIER_SECRET: 'internal-compact-secret-v33',
    });

    // 1. Fresh snapshot (updated 5 minutes ago) -> SKIPPED (0 triggers)
    kv.seed(KV_MODELS_STATUS_KEY, {
      updatedAt: new Date(nowMs - 5 * 60 * 1000).toISOString(),
    });
    const ctx1 = createMockExecutionContext();
    const res1 = await app.fetch(new Request('http://api.wireseal.dev/v1/status'), env, ctx1.executionCtx);
    expect(res1.status).toBe(200);
    await ctx1.flushWaitUntil();
    expect(verifierCalls).toHaveLength(0);

    // 2. Stale snapshot (updated 20 minutes ago) -> TRIGGERS ONCE via waitUntil
    resetStatusRouteCacheForTests();
    resetModelStatusCacheForTests();
    kv.seed(KV_MODELS_STATUS_KEY, {
      updatedAt: new Date(nowMs - 20 * 60 * 1000).toISOString(),
    });
    const ctx2 = createMockExecutionContext();
    const res2 = await app.fetch(new Request('http://api.wireseal.dev/v1/status'), env, ctx2.executionCtx);
    expect(res2.status).toBe(200);
    await ctx2.flushWaitUntil();
    expect(verifierCalls).toHaveLength(1);
    expect(verifierCalls[0]).toEqual({
      url: PIGGYBACK_COMPACT_URL,
      method: 'POST',
      secret: 'internal-compact-secret-v33',
      body: '{}',
    });

    // 3. Another request 5 minutes later (via GET /v1/models) while still stale -> THROTTLED (still 1 trigger total!)
    nowMs += 5 * 60 * 1000;
    resetStatusRouteCacheForTests();
    resetModelStatusCacheForTests();
    const ctx3 = createMockExecutionContext();
    const res3 = await app.fetch(new Request('http://api.wireseal.dev/v1/models'), env, ctx3.executionCtx);
    expect(res3.status).toBe(200);
    await ctx3.flushWaitUntil();
    expect(verifierCalls).toHaveLength(1);

    // 4. Request after >= 15m interval elapsed (via GET /v1/models) with missing updatedAt -> TRIGGERS AGAIN (2 total)
    nowMs += MIN_TRIGGER_INTERVAL_MS;
    resetStatusRouteCacheForTests();
    resetModelStatusCacheForTests();
    await kv.delete(KV_MODELS_STATUS_KEY);
    const ctx4 = createMockExecutionContext();
    const res4 = await app.fetch(new Request('http://api.wireseal.dev/v1/models'), env, ctx4.executionCtx);
    expect(res4.status).toBe(200);
    await ctx4.flushWaitUntil();
    expect(verifierCalls).toHaveLength(2);
    expect(verifierCalls[1]!.url).toBe(PIGGYBACK_COMPACT_URL);
  });

  it('piggyback-compactor enforces inFlight lock under concurrent requests and skips when VERIFIER or secret is unbound', async () => {
    const kv = new MockKVNamespace();
    const nowMs = Date.parse('2026-12-21T14:00:00.000Z');

    let resolveFetch!: () => void;
    let calls = 0;
    const slowVerifier: ServiceBindingLike = {
      async fetch() {
        calls++;
        await new Promise<void>((resolve) => {
          resolveFetch = resolve;
        });
        return new Response('{}', { status: 200 });
      },
    };

    const app = createGatewayApp({
      fetchImpl: createCatalogMockFetch(),
      now: () => nowMs,
    });

    // Missing secret -> no-op
    const ctxNoSecret = createMockExecutionContext();
    await app.fetch(
      new Request('http://api.wireseal.dev/v1/models'),
      createBaseTestEnv({ GATEWAY_KV: kv, VERIFIER: slowVerifier }),
      ctxNoSecret.executionCtx,
    );
    await ctxNoSecret.flushWaitUntil();
    expect(calls).toBe(0);

    // Two concurrent requests when snapshot is missing -> inFlight lock ensures only 1 trigger
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      VERIFIER: slowVerifier,
      INTERNAL_VERIFIER_SECRET: 'secret-lock-test',
    });
    const ctxA = createMockExecutionContext();
    const ctxB = createMockExecutionContext();
    await Promise.all([
      app.fetch(new Request('http://api.wireseal.dev/v1/models'), env, ctxA.executionCtx),
      app.fetch(new Request('http://api.wireseal.dev/v1/status'), env, ctxB.executionCtx),
    ]);
    expect(calls).toBe(1);
    resolveFetch();
    await Promise.all([ctxA.flushWaitUntil(), ctxB.flushWaitUntil()]);
    expect(calls).toBe(1);
  });

  it('GET /v1/transparency/checkpoint returns 200 signed genesis checkpoint (treeSize: 0) that passes verifyCheckpoint()', async () => {
    const store = new InMemoryReceiptStore();
    const keyPair = await generateEd25519KeyPair(true);
    const origin = 'test.wireseal.dev/transparency/v1';
    const emptyRoot = await computeMerkleRoot([]);
    const signedGenesis = await signCheckpoint(
      { origin, treeSize: 0, rootHash: emptyRoot },
      keyPair.privateKey,
      'wireseal-test-v1',
    );
    await store.putCheckpoint({
      origin: signedGenesis.origin,
      treeSize: 0,
      rootHashBase64: signedGenesis.rootHashBase64,
      note: signedGenesis.note,
      updatedAt: '2026-12-21T14:00:00.000Z',
    });

    const app = createGatewayApp({ receiptStore: store });
    const env = createBaseTestEnv({ WIRESEAL_ORIGIN: origin });

    const textRes = await app.request('http://api.wireseal.dev/v1/transparency/checkpoint', {}, env);
    expect(textRes.status).toBe(200);
    const noteText = await textRes.text();
    const verified = await verifyCheckpoint(noteText, keyPair.publicKey, origin);
    expect(verified.valid).toBe(true);
    expect(verified.treeSize).toBe(0);
    expect(bytesToBase64(verified.rootHash!)).toBe('47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=');

    const jsonRes = await app.request(
      'http://api.wireseal.dev/v1/transparency/checkpoint?format=json',
      {},
      env,
    );
    expect(jsonRes.status).toBe(200);
    const cpJson = (await jsonRes.json()) as { treeSize: number; rootHashBase64: string };
    expect(cpJson.treeSize).toBe(0);
    expect(cpJson.rootHashBase64).toBe('47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=');
  });
});
