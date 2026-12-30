// SPDX-License-Identifier: AGPL-3.0-only
import { ALL_MODELS, InMemoryReceiptStore } from '@wireseal/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  isCatalogLiveV2Fresh, KV_CATALOG_LIVE_KEY, KV_PROVIDER_OUTAGES_KEY, parseCatalogLiveV2, runBatchCompaction,
} from '../cron/compactor.js';
import { KV_MODELS_STATUS_KEY } from '../merkle-publisher.js';
import { runZeroSignupHealthSweep } from '../probes/runner.js';
import { createInstrumentedKV } from './test-helpers.js';

const day = 86_400_000;
const nowMs = Date.parse('2026-12-24T11:00:00Z');
const solo = ALL_MODELS.find(m => m.routes.length === 1 && m.routes[0]?.provider === 'opentyphoon')!;
const route = solo.routes[0]!;

function fixture(payload: unknown) {
  const kv = createInstrumentedKV();
  kv.store.set(KV_CATALOG_LIVE_KEY, JSON.stringify(payload));
  return { kv, env: { ENVIRONMENT: 'test', GATEWAY_KV: kv }, store: new InMemoryReceiptStore() };
}

describe('catalog and health agreement', () => {
  it.each([null, 'bad', [1], ['ok', null]].map(ids => ({ ids })))(
    'does not interpret malformed IDs as a checked empty list (%j)', ({ ids }) => {
      const result = parseCatalogLiveV2(JSON.stringify({
        version: 2, fetchedAtMs: nowMs, providers: {
          coarena: { ids, source: 'live-fetch' },
          blockrun: { ids: [], source: 'live-fetch' },
          openrouter: { ids: [], source: 'provider-offline' },
        },
      }));
      expect(result.providers.has('coarena')).toBe(false);
      expect(result.providers.get('blockrun')?.liveChecked).toBe(true);
      expect(result.providers.get('openrouter')?.liveChecked).toBe(true);
    },
  );

  it.each([nowMs - day, nowMs + day])('expires an invalid catalog timestamp %d before the health sweep', async fetchedAtMs => {
    const data = { version: 2, fetchedAtMs, providers: { opentyphoon: { source: 'provider-offline', ids: [] } } };
    expect(isCatalogLiveV2Fresh(parseCatalogLiveV2(JSON.stringify(data)), nowMs)).toBe(false);
    const { env } = fixture(data);
    const sweep = await runZeroSignupHealthSweep({ env, nowMs, models: [solo], maxProbes: 0 });
    expect(sweep.snapshot.models[solo.id]?.state).not.toBe('pruned');
  });

  it('treats a malformed timestamp as missing evidence, keeping undated legacy arrays compatible', () => {
    const providers = { opentyphoon: [route.upstreamModelId] };
    expect(isCatalogLiveV2Fresh(parseCatalogLiveV2(JSON.stringify({ providers, syncedAt: 'bad' })), nowMs)).toBe(false);
    expect(isCatalogLiveV2Fresh(parseCatalogLiveV2(JSON.stringify({ providers })), nowMs)).toBe(true);
  });

  it('expires only carried observations in an otherwise fresh KV payload', async () => {
    const { env, kv, store } = fixture({
      version: 2, fetchedAtMs: nowMs, providers: {
        opentyphoon: { source: 'provider-offline', ids: [], syncedAt: new Date(nowMs - day).toISOString() },
        blockrun: { source: 'kv-cache', ids: ['active'] },
      },
    });
    const fetchFn = vi.fn(async () => new Response(null, { status: 404 }));
    const sweep = await runZeroSignupHealthSweep({ env, nowMs, models: [solo], maxProbes: 0 });
    expect(sweep.snapshot.models[solo.id]?.state).not.toBe('pruned');
    await runBatchCompaction({ env, store, nowMs, fetchFn });
    expect(fetchFn).not.toHaveBeenCalled();
    const status = JSON.parse(kv.store.get(KV_MODELS_STATUS_KEY)!);
    expect(status[solo.id].liveAvailable).toBe(true);
  });

  it('never applies an expired exclusion after an unsuccessful provider refresh', async () => {
    const { env, kv, store } = fixture({
      version: 2, fetchedAtMs: nowMs - 2 * day,
      providers: { opentyphoon: { source: 'provider-offline', ids: [] } },
    });
    await runBatchCompaction({ env, store, nowMs, fetchFn: async () => new Response(null, { status: 404 }) });
    const status = JSON.parse(kv.store.get(KV_MODELS_STATUS_KEY)!);
    expect(status[solo.id].liveAvailable).toBe(true);
  });

  it('never lets a legacy live override contradict an active provider outage', async () => {
    const { env, kv, store } = fixture({
      version: 2, fetchedAtMs: nowMs,
      providers: { opentyphoon: { source: 'live-fetch', ids: [route.upstreamModelId] } },
      models: { [solo.id]: { liveAvailable: true } },
    });
    kv.store.set(KV_PROVIDER_OUTAGES_KEY, JSON.stringify({
      version: 1, providers: { opentyphoon: { expiresAtMs: nowMs + 1000 } },
    }));
    await runBatchCompaction({ env, store, nowMs });
    const status = JSON.parse(kv.store.get(KV_MODELS_STATUS_KEY)!);
    expect(status[solo.id]).toMatchObject({ liveAvailable: false, verificationState: 'offline' });
  });
});
