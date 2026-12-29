// SPDX-License-Identifier: AGPL-3.0-only
import { ALL_MODELS } from '@wireseal/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CATALOG_SYNC_TIMEOUT_MS,
  fetchLiveMultiProviderCatalogSync,
  fetchLiveProviderCatalogIds,
  resetCatalogSyncCacheForTests,
} from '../lib/catalog-sync.js';
import { createBaseTestEnv } from './helpers.js';

describe('catalog availability during partial updates', () => {
  beforeEach(() => {
    resetCatalogSyncCacheForTests();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    resetCatalogSyncCacheForTests();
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
