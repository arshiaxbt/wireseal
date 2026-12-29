// SPDX-License-Identifier: AGPL-3.0-only
import { ALL_MODELS } from '@wireseal/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CATALOG_SYNC_MAX_STALE_MS,
  CATALOG_SYNC_TIMEOUT_MS,
  CATALOG_SYNC_TTL_MS,
  KV_CATALOG_LIVE_KEY,
  readCachedCatalogSyncV2,
  fetchLiveMultiProviderCatalogSync,
  fetchLiveProviderCatalogIds,
  resetCatalogSyncCacheForTests,
} from '../lib/catalog-sync.js';
import { createBaseTestEnv, MockKVNamespace } from './helpers.js';

describe('catalog availability during partial updates', () => {
  beforeEach(() => {
    resetCatalogSyncCacheForTests();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    resetCatalogSyncCacheForTests();
  });

  it.each([null, 'misread', [{ id: 'bad' }], ['ok', 7]].map(ids => ({ ids })))(
    'isolates a malformed KV provider without discarding a sibling outage (%j)', async ({ ids }) => {
      const nowMs = Date.now();
      const kv = new MockKVNamespace();
      kv.seed(KV_CATALOG_LIVE_KEY, {
        version: 2, fetchedAtMs: nowMs,
        providers: {
          openrouter: { ids, source: 'live-fetch' },
          coarena: { ids: ['former'], source: 'provider-offline' },
        },
        quantization: { invalid: { unknownPct: -1 } },
      });
      const result = await readCachedCatalogSyncV2(createBaseTestEnv({ GATEWAY_KV: kv }), nowMs);
      expect(result?.providers.coarena.source).toBe('provider-offline');
      expect(result?.providers.coarena.ids.size).toBe(0);
      expect(result?.openrouter.source).toBe('fallback-catalog');
      expect(result?.openrouter.ids.size).toBe(0);
      expect(result?.quantization).toEqual({});
    },
  );

  it('rejects far-future KV clocks and rechecks old provider timestamps on partial snapshots', async () => {
    const nowMs = Date.now();
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const seed = (fetchedAtMs: number) => kv.seed(KV_CATALOG_LIVE_KEY, {
      version: 2, fetchedAtMs,
      providers: {
        openrouter: { ids: ['expiring'], source: 'kv-cache',
          syncedAt: new Date(nowMs - CATALOG_SYNC_MAX_STALE_MS + 1000).toISOString() },
        coarena: { ids: [], source: 'provider-offline', syncedAt: new Date(nowMs).toISOString() },
      },
    });
    seed(nowMs + CATALOG_SYNC_MAX_STALE_MS);
    expect(await readCachedCatalogSyncV2(env, nowMs)).toBeNull();
    seed(nowMs);
    const before = await readCachedCatalogSyncV2(env, nowMs);
    expect(before?.openrouter.ids.has('expiring')).toBe(true);
    const after = await readCachedCatalogSyncV2(env, nowMs + 1000);
    expect(after?.openrouter.source).toBe('fallback-catalog');
    expect(after?.openrouter.ids.size).toBe(0);
    expect(after?.providers.coarena.source).toBe('provider-offline');
  });

  it('never rolls a newer KV outage back when a prior catalog refresh finishes late', async () => {
    const now = Date.now();
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const seed = (fetchedAtMs: number, ids: string[]) => kv.seed(KV_CATALOG_LIVE_KEY, {
      version: 2, fetchedAtMs, providers: {
        openrouter: { ids, source: ids.length ? 'live-fetch' : 'provider-offline',
          syncedAt: new Date(fetchedAtMs).toISOString() },
      },
    });
    seed(now - 2 * CATALOG_SYNC_TTL_MS, ['previous']);
    let finish!: (res: Response) => void;
    const pending: Promise<unknown>[] = [];
    await fetchLiveMultiProviderCatalogSync({
      env, nowMs: now, onBackgroundWrite: p => pending.push(p),
      fetchImpl: async (url) => String(url).includes('openrouter.ai/') ?
        new Promise<Response>(resolve => { finish = resolve; }) : new Response(null, { status: 404 }),
    });
    await vi.advanceTimersByTimeAsync(1);
    seed(now + 100, []);
    expect((await readCachedCatalogSyncV2(env, now + 100))?.openrouter.source).toBe('provider-offline');
    finish(Response.json({ data: [{ id: 'superseded:free', pricing: { prompt: '0', completion: '0' } }] }));
    await Promise.all(pending);
    expect(kv.putCount).toBe(0);
    expect((await readCachedCatalogSyncV2(env, now + 101))?.openrouter.source).toBe('provider-offline');
  });

  it('retains explicit provider downtime after a subsequent network failure in the single-provider cache', async () => {
    const now = Date.now();
    const env = createBaseTestEnv();
    const first = await fetchLiveProviderCatalogIds('openrouter', {
      env, nowMs: now,
      fetchImpl: async () => Response.json({ data: [{ id: 'previous:free', pricing: { prompt: '0', completion: '0' } }] }),
    });
    expect(first.ids.size).toBe(1);
    const outage = await fetchLiveProviderCatalogIds('openrouter', {
      env, nowMs: now + CATALOG_SYNC_TTL_MS, fetchImpl: async () => new Response(null, { status: 503 }),
    });
    expect(outage.source).toBe('provider-offline');
    const recovered = await fetchLiveProviderCatalogIds('openrouter', {
      env, nowMs: now + 2 * CATALOG_SYNC_TTL_MS,
      fetchImpl: async () => { throw new Error('unavailable'); },
    });
    expect(recovered.source).toBe('provider-offline');
    expect(recovered.ids.size).toBe(0);
    expect(recovered.reason).toBe('http-503');
  });

  it.each(['headers', 'body', 'redirect', 'oversize'] as const)(
    'stops waiting for %s and keeps the curated fallback', async (stage) => {
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      let init: RequestInit | undefined;
      const task = fetchLiveProviderCatalogIds('openrouter', {
        env: createBaseTestEnv(),
        fetchImpl: async (_, options) => {
          init = options;
          if (stage === 'headers') return new Promise<Response>(() => {});
          return new Response(new ReadableStream({ cancel }), {
            status: stage === 'redirect' ? 302 : 200,
            headers: stage === 'redirect' ? { 'x-coarena-model-api': 'maintenance' }
              : stage === 'oversize' ? { 'Content-Length': String(5 * 1024 * 1024) } : {},
          });
        },
      });
      let result: string | undefined;
      void task.then(value => { result = value.source; });
      await vi.advanceTimersByTimeAsync(stage === 'headers' || stage === 'body' ? CATALOG_SYNC_TIMEOUT_MS + 1 : 1);
      expect(result).toBe('fallback-catalog');
      expect(init?.redirect).toBe('manual');
      expect(cancel).toHaveBeenCalledTimes(stage === 'headers' ? 0 : 1);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('settles an entire shared refresh even if endpoint metadata never arrives', async () => {
    const id = ALL_MODELS.flatMap(m => m.routes)
      .find(route => route.provider === 'openrouter' && route.upstreamModelId.endsWith(':free'))!.upstreamModelId;
    let metadataRequests = 0;
    const fetchImpl: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/endpoints')) {
        metadataRequests++;
        return new Promise<Response>(() => {});
      }
      return url.includes('openrouter.ai/') ?
        Response.json({ data: [{ id, pricing: { prompt: '0', completion: '0' } }] }) :
        new Response(null, { status: 404 });
    };
    const env = createBaseTestEnv();
    const results: Awaited<ReturnType<typeof fetchLiveMultiProviderCatalogSync>>[] = [];
    for (let i = 0; i < 2; i++) {
      void fetchLiveMultiProviderCatalogSync({ fetchImpl, env }).then(result => results.push(result));
    }
    await vi.advanceTimersByTimeAsync(CATALOG_SYNC_TIMEOUT_MS + 1);
    expect(metadataRequests).toBe(1);
    expect(results).toHaveLength(2);
    expect(results[0]).toBe(results[1]);
    expect(results[0]?.providers.openrouter.ids.has(id)).toBe(true);
    expect(results[0]?.quantization).toEqual({});
  });
});
