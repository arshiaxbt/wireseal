// SPDX-License-Identifier: AGPL-3.0-only
import { InMemoryReceiptStore, MEDIA_MODELS, PROVIDER_LIST } from '@wireseal/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as flags from '../lib/feature-flags.js';
import * as catalog from '../lib/catalog-sync.js';
import {
  buildObservatorySnapshot, getLiveProviderSpeedMap, getWarmLiveProviderSpeedMapSync,
  getLiveTelemetrySnapshotForTests, KV_OBSERVATORY_TELEMETRY_KEY, recordLiveProviderObservation,
  resetLiveTelemetryForTests, type LiveTelemetryStorePayload,
} from '../lib/live-telemetry.js';
import { getEffectiveProviderSpeedScore } from '../lib/router.js';
import { MockKVNamespace } from './helpers.js';

const nowMs = Date.parse('2026-03-04T12:00:00Z');
const day = 86_400_000;
const observation = {
  provider: 'groq', modelId: 'example', status: 200, ttftMs: 200, latencyMs: 300,
  completionTokens: 10, nowMs,
};
const fetchImpl: typeof fetch = async () => Response.json({ data: [] });
const build = (overrides: Partial<Parameters<typeof buildObservatorySnapshot>[0]> = {}) =>
  buildObservatorySnapshot({ env: {}, nowMs, fetchImpl, receiptStore: null, ...overrides });

afterEach(() => {
  vi.restoreAllMocks();
  resetLiveTelemetryForTests();
  catalog.resetCatalogSyncCacheForTests();
});

describe('observatory measurement provenance', () => {
  it.each(['zdr', 'oauth'] as const)('filters %s routes before truncating to the fastest results', async (routeFilter) => {
    const receiptStore = new InMemoryReceiptStore();
    const eligible = (provider: (typeof PROVIDER_LIST)[number]) =>
      routeFilter === 'zdr' ? provider.privacyPolicy === 'zdr' : provider.oauthSupported;
    const excluded = PROVIDER_LIST.find((p) => !eligible(p))!;
    const included = PROVIDER_LIST.find(eligible)!;
    vi.spyOn(receiptStore, 'getRouteMetrics24h').mockResolvedValue(
      Array.from({ length: 31 }, (_, i) => ({
        provider: i < 30 ? excluded.id : included.id, modelId: 'example/' + i,
        observedCalls24h: 50, successCount24h: 49, silentSwapCount24h: 0,
        p50TtftMs: i + 1, p50TokPerSec: null, lastObservedAt: new Date(nowMs).toISOString(),
      })),
    );
    const snapshot = await build({ receiptStore, routeFilter });
    expect(snapshot.fastest_routes.map((r) => r.provider)).toEqual([included.id]);
    expect(snapshot.summary.total_observed_calls_24h).toBe(31 * 50);
  });

  it('distinguishes a missing 429 measurement from zero 429s in receipt-only data', async () => {
    const receiptStore = new InMemoryReceiptStore();
    vi.spyOn(receiptStore, 'getRouteMetrics24h').mockResolvedValue([{
      provider: 'groq', modelId: 'example', observedCalls24h: 50, successCount24h: 45,
      silentSwapCount24h: 0, p50TtftMs: 50, p50TokPerSec: null,
      lastObservedAt: new Date(nowMs).toISOString(),
    }]);
    const snapshot = await build({ receiptStore });
    expect(snapshot.data_source).toBe('receipt-store');
    expect(snapshot.providers.find((p) => p.provider === 'groq')).toMatchObject({
      rateLimit429Pct: null, successRatePct: 90, observedCalls24h: 50,
    });
    expect(snapshot.summary.global_429_rate_pct).toBeNull();
  });

  it.each([null, 'quantiles', 'empty'] as const)('reports only measured TTFT percentiles (%s)', async (mode) => {
    const queries: string[] = [];
    const snapshot = await build({
      env: { CF_ACCOUNT_ID: 'fixture', CF_AE_API_TOKEN: crypto.randomUUID() },
      fetchImpl: async (url, init) => {
        if (!String(url).includes('/analytics_engine/sql')) return Response.json({ data: [] });
        const sql = String(init?.body);
        queries.push(sql);
        if (sql.includes('AS p50_ttft')) {
          if (!mode) return new Response(null, { status: 503 });
          return Response.json({ data: mode === 'empty' ? [] : [
            { provider: 'groq', p50_ttft: 150, p95_ttft: 240 },
          ] });
        }
        return Response.json({ data: [{
          provider: 'groq', calls: '20', successes: '18', rl429: '2', avg_ttft: 181, latency_ms: '4500', latency_samples: '18',
        }] });
      },
    });
    expect(snapshot.data_source).toBe('analytics-engine');
    expect(snapshot.providers.find((p) => p.provider === 'groq')).toMatchObject({
      p50TtftMs: mode === 'quantiles' ? 150 : null,
      p95TtftMs: mode === 'quantiles' ? 240 : null, rateLimit429Pct: 10, avgLatencyMs: 250,
    });
    expect(snapshot.summary.median_ttft_ms).toBe(mode === 'quantiles' ? 150 : null);
    expect(queries).toHaveLength(2);
    expect(queries.every((query) => query.includes("blob5 != 'sandbox'"))).toBe(true);
  });

  it('does not count another route of the same model for a provider marked offline', async () => {
    const sync = await catalog.fetchLiveMultiProviderCatalogSync({ env: {}, nowMs, fetchImpl });
    const providers = { ...sync.providers };
    for (const id of ['kilo-gateway', 'nvidia-nim', 'openrouter'] as const) {
      providers[id] = { ...providers[id], ids: new Set<string>(), source: 'provider-offline' };
    }
    vi.spyOn(catalog, 'fetchLiveMultiProviderCatalogSync').mockResolvedValue({
      ...sync, providers, openrouter: providers.openrouter,
    });
    const snapshot = await build();
    for (const id of ['kilo-gateway', 'nvidia-nim', 'openrouter']) {
      expect(snapshot.providers.find((p) => p.provider === id)?.activeModelsCount, id).toBe(0);
    }
  });

  it('keeps media routes when their IDs are absent from a text catalog', async () => {
    const sync = await catalog.fetchLiveMultiProviderCatalogSync({ env: {}, nowMs, fetchImpl });
    const provider = 'nvidia-nim';
    const providers = {
      ...sync.providers,
      [provider]: { ...sync.providers[provider], ids: new Set<string>(), source: 'live-fetch' as const },
    };
    vi.spyOn(catalog, 'fetchLiveMultiProviderCatalogSync').mockResolvedValue({ ...sync, providers });
    const snapshot = await build();
    const mediaCount = MEDIA_MODELS.filter((m) => m.routes.some((r) => r.provider === provider)).length;
    expect(mediaCount).toBeGreaterThan(0);
    expect(snapshot.providers.find((p) => p.provider === provider)?.activeModelsCount).toBe(mediaCount);
  });

  it('excludes paused and disabled providers from active model counts', async () => {
    const kv = new MockKVNamespace();
    kv.seed(catalog.KV_PROVIDER_MANUAL_PAUSES_KEY, { version: 1, providers: {
      groq: { reason: 'maintenance', detectedAtMs: nowMs, expiresAtMs: nowMs + 60_000 },
    } });
    vi.spyOn(flags, 'loadGatewayFlags').mockResolvedValue({
      hedgingEnabled: true, routeExplainEnabled: true, killedProviders: new Set(['openrouter']),
    });
    const snapshot = await build({ env: { GATEWAY_KV: kv } });
    for (const id of ['groq', 'openrouter']) {
      expect(snapshot.providers.find((p) => p.provider === id)?.activeModelsCount, id).toBe(0);
    }
  });

  it('ignores malformed analytics counts and falls back to local measurements', async () => {
    await recordLiveProviderObservation({}, observation);
    const snapshot = await build({
      env: { CF_ACCOUNT_ID: 'fixture', CF_AE_API_TOKEN: crypto.randomUUID() },
      fetchImpl: async (url) => Response.json({
        data: String(url).includes('/analytics_engine/sql')
          ? [{ provider: 'groq', calls: '10', successes: '14', rl429: '5' }] : [],
      }),
    });
    expect(snapshot.data_source).toBe('live-rolling-kv');
    expect(snapshot.summary.global_success_rate_pct).toBe(100);
    expect(snapshot.summary.global_429_rate_pct).toBe(0);
  });

  it('drops the unused quantiles body on a failed analytics summary', async () => {
    const cancel = vi.fn();
    const snapshot = await build({
      env: { CF_ACCOUNT_ID: 'fixture', CF_AE_API_TOKEN: crypto.randomUUID() },
      fetchImpl: async (url, init) => {
        if (!String(url).includes('/analytics_engine/sql')) return Response.json({ data: [] });
        if (String(init?.body).includes('AS p50_ttft')) return new Response(new ReadableStream({ cancel }));
        return new Response('bad json');
      },
    });
    expect(snapshot.data_source).toBe('catalog-baseline');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([0, 1, 2])('retains static routing for %i measured first tokens after three successes', async count => {
    for (let i = 0; i < 3; i++) {
      await recordLiveProviderObservation({}, {
        ...observation, provider: 'blockrun', quotaSource: 'zero-signup-cloud', ttftMs: i < count ? 25 : 0,
        latencyMs: 65,
      });
    }
    const scores = getWarmLiveProviderSpeedMapSync(nowMs);
    expect(scores?.get('blockrun')).toMatchObject({ p50TtftMs: null, p95TtftMs: null, p50TokPerSec: null });
    for (const sort of ['latency', 'throughput'] as const) {
      expect(getEffectiveProviderSpeedScore('blockrun', sort, scores))
        .toBe(getEffectiveProviderSpeedScore('blockrun', sort, null));
    }
  });

  it('retains the failure penalty without a measured first token', async () => {
    for (let i = 0; i < 3; i++) {
      await recordLiveProviderObservation({}, { ...observation, status: 429, ttftMs: 0, latencyMs: 0 });
    }
    const scores = getWarmLiveProviderSpeedMapSync(nowMs);
    expect(getEffectiveProviderSpeedScore('groq', 'latency', scores))
      .toBeGreaterThan(getEffectiveProviderSpeedScore('groq', 'latency', null));
  });

  it('does not mix simulated activity into route health or measured traffic', async () => {
    await recordLiveProviderObservation({}, { ...observation, quotaSource: 'sandbox' });
    expect((await build()).summary.total_observed_calls_24h).toBe(0);
  });
});

describe('observatory window lifetime', () => {
  it('expires warm speed scores exactly at the end of the observation window', async () => {
    for (const offset of [0, 1, day - 1]) {
      await recordLiveProviderObservation({}, { ...observation, nowMs: nowMs + offset });
    }
    expect(getWarmLiveProviderSpeedMapSync(nowMs + day - 1)?.get('groq')?.observedCalls).toBe(3);
    expect(getWarmLiveProviderSpeedMapSync(nowMs + day)).toBeNull();
    expect(await getLiveProviderSpeedMap({}, nowMs + day)).toBeNull();
    expect((await build({ nowMs: nowMs + day })).summary.total_observed_calls_24h).toBe(0);
  });

  it.each(['missing', 'newer', 'expired'])('never extends buffered TTFT lifetime at the first %s KV read', async mode => {
    const kv = new MockKVNamespace();
    const env = { GATEWAY_KV: kv };
    for (let i = 0; i < 3; i++) await recordLiveProviderObservation(env, observation);
    if (mode !== 'missing') {
      const start = mode === 'newer' ? nowMs + 1_000 : nowMs - day;
      kv.seed(KV_OBSERVATORY_TELEMETRY_KEY, {
        version: 1, windowStartMs: start, updatedAt: new Date(start).toISOString(),
        providers: {}, modelProviders: {},
      });
      await build({ env, nowMs: nowMs + 60_000 });
      expect(getLiveTelemetrySnapshotForTests()?.windowStartMs).toBe(nowMs);
    }
    await recordLiveProviderObservation(env, { ...observation, nowMs: nowMs + 1_000_000 });
    const stored = await kv.get<LiveTelemetryStorePayload>(KV_OBSERVATORY_TELEMETRY_KEY, 'json');
    expect(stored?.providers.groq?.calls24h).toBe(4);
    expect(stored?.windowStartMs).toBe(nowMs);
    expect(await getLiveProviderSpeedMap(env, nowMs + day)).toBeNull();
    expect((await build({ env, nowMs: nowMs + day })).summary.total_observed_calls_24h).toBe(0);
  });

  it('drops expired unflushed observations before appending to a fresh window', async () => {
    const kv = new MockKVNamespace();
    const env = { GATEWAY_KV: kv };
    await recordLiveProviderObservation(env, observation);
    await recordLiveProviderObservation(env, { ...observation, status: 503, nowMs: nowMs + day + 1 });
    const stored = await kv.get<LiveTelemetryStorePayload>(KV_OBSERVATORY_TELEMETRY_KEY, 'json');
    expect(stored?.providers.groq).toMatchObject({ calls24h: 1, successes24h: 0 });
    expect(getLiveTelemetrySnapshotForTests()?.providers.groq?.calls24h).toBe(1);
  });

  it('refreshes cross-isolate speeds on schedule even when local observations keep arriving', async () => {
    const kv = new MockKVNamespace();
    const env = { GATEWAY_KV: kv };
    for (let i = 0; i < 3; i++) {
      await recordLiveProviderObservation({}, { ...observation, provider: 'blockrun', ttftMs: 2000 });
    }
    const remote = getLiveTelemetrySnapshotForTests();
    resetLiveTelemetryForTests();
    for (const offset of [0, 10_000, 20_000]) {
      await recordLiveProviderObservation(env, { ...observation, nowMs: nowMs + offset });
    }
    kv.seed(KV_OBSERVATORY_TELEMETRY_KEY, remote);
    expect((await getLiveProviderSpeedMap(env, nowMs + 29_999))?.has('blockrun')).toBe(false);
    const fresh = await getLiveProviderSpeedMap(env, nowMs + 30_000);
    expect(fresh?.get('blockrun')?.p50TtftMs).toBe(2000);
    expect(fresh?.get('groq')?.observedCalls).toBe(3);
    await getLiveProviderSpeedMap(env, nowMs + 30_010);
    expect(kv.getCount).toBe(1);
  });

  it('debounces empty KV refreshes while keeping recent local speed samples', async () => {
    const kv = new MockKVNamespace();
    const env = { GATEWAY_KV: kv };
    for (let i = 0; i < 3; i++) await recordLiveProviderObservation(env, observation);
    for (const offset of [31_000, 31_001, 59_999]) {
      expect((await getLiveProviderSpeedMap(env, nowMs + offset))?.get('groq')?.observedCalls).toBe(3);
    }
    expect(kv.getCount).toBe(1);
  });

  it('keeps new measurements when a delayed KV read finishes after the first flush', async () => {
    const kv = new MockKVNamespace();
    const env = { GATEWAY_KV: kv };
    let release!: (payload: LiveTelemetryStorePayload) => void;
    const delayed = new Promise<LiveTelemetryStorePayload>((resolve) => { release = resolve; });
    const get = vi.spyOn(kv, 'get').mockImplementationOnce(() => delayed);
    const slow = getLiveProviderSpeedMap(env, nowMs);
    for (let i = 1; i <= 3; i++) {
      await recordLiveProviderObservation(env, { ...observation, nowMs: nowMs + i }, { flushOnColdStart: true });
    }
    get.mockRestore();
    release({
      version: 1, updatedAt: new Date(nowMs - 1).toISOString(),
      windowStartMs: nowMs - 1, providers: {}, modelProviders: {},
    });
    expect(await slow).toBeNull();
    expect(getLiveTelemetrySnapshotForTests()?.providers.groq?.calls24h).toBe(3);
  });

  it('does not replace a confirmed write with an older read from another replica', async () => {
    const kv = new MockKVNamespace();
    const env = { GATEWAY_KV: kv };
    await recordLiveProviderObservation(env, observation, { flushOnColdStart: true });
    kv.seed(KV_OBSERVATORY_TELEMETRY_KEY, {
      version: 1, updatedAt: new Date(nowMs - 1).toISOString(),
      windowStartMs: nowMs - 1, providers: {}, modelProviders: {},
    });
    const snapshot = await build({ env, nowMs: nowMs + 31_000 });
    expect(snapshot.summary.total_observed_calls_24h).toBe(1);
    await recordLiveProviderObservation(env, { ...observation, nowMs: nowMs + 1_000_000 });
    const stored = await kv.get<LiveTelemetryStorePayload>(KV_OBSERVATORY_TELEMETRY_KEY, 'json');
    expect(stored?.providers.groq?.calls24h).toBe(2);
  });

  it('does not expose or discard a newer warm window when an earlier request resumes', async () => {
    const later = nowMs + 1_000;
    for (let i = 0; i < 3; i++) await recordLiveProviderObservation({}, { ...observation, nowMs: later });
    expect.soft(getWarmLiveProviderSpeedMapSync(nowMs)).toBeNull();
    expect.soft(await getLiveProviderSpeedMap({}, nowMs)).toBeNull();
    expect.soft((await build()).summary.total_observed_calls_24h).toBe(0);
    expect(getWarmLiveProviderSpeedMapSync(later)?.get('groq')?.observedCalls).toBe(3);
  });

  it('rejects future snapshots and keeps the new observation after clock correction', async () => {
    const kv = new MockKVNamespace();
    await recordLiveProviderObservation({}, { ...observation, nowMs: nowMs + day });
    kv.seed(KV_OBSERVATORY_TELEMETRY_KEY, getLiveTelemetrySnapshotForTests());
    resetLiveTelemetryForTests();
    const env = { GATEWAY_KV: kv };
    expect((await build({ env })).summary.total_observed_calls_24h).toBe(0);
    await recordLiveProviderObservation(env, observation, { flushOnColdStart: true });
    const stored = await kv.get<LiveTelemetryStorePayload>(KV_OBSERVATORY_TELEMETRY_KEY, 'json');
    expect(stored?.providers.groq?.calls24h).toBe(1);
    expect(stored?.windowStartMs).toBe(nowMs);
  });
});

describe('Public route diagnostics', () => {
  it.each([402, 404, 410, 429, 502])('stores only structural failure information for %i', async status => {
    const kv = new MockKVNamespace();
    await recordLiveProviderObservation({ GATEWAY_KV: kv }, {
      ...observation, status, errorCode: 'fixture-detail-code', errorMessage: 'fixture-detail-body',
    }, { flushOnColdStart: true });
    const stored = await kv.get<LiveTelemetryStorePayload>(KV_OBSERVATORY_TELEMETRY_KEY, 'json');
    for (const payload of [getLiveTelemetrySnapshotForTests(), stored]) {
      expect(payload?.modelProviders['example::groq']?.lastErrorCode).toBe('upstream_' + status);
      expect(JSON.stringify(payload)).not.toContain('fixture-detail');
    }
  });

  it('does not trust an upstream error code to assert a silent swap', async () => {
    await recordLiveProviderObservation({}, { ...observation, status: 502, errorCode: 'silent_swap' });
    expect(getLiveTelemetrySnapshotForTests()?.providers.groq?.lastErrorCode).toBe('upstream_502');
    await recordLiveProviderObservation({}, { ...observation, status: 502, silentSwap: true });
    expect(getLiveTelemetrySnapshotForTests()?.providers.groq?.lastErrorCode).toBe('silent_swap');
  });

  it('removes legacy free-form diagnostics before merging a KV bucket', async () => {
    const kv = new MockKVNamespace();
    await recordLiveProviderObservation({}, observation);
    const original = getLiveTelemetrySnapshotForTests()!;
    const bucket = original.providers.groq!;
    kv.seed(KV_OBSERVATORY_TELEMETRY_KEY, {
      ...original, providers: { groq: { ...bucket, lastErrorCode: 'upstream_404', lastErrorMessage: 'fixture-detail' } },
    });
    resetLiveTelemetryForTests();
    await getLiveProviderSpeedMap({ GATEWAY_KV: kv }, nowMs);
    const read = getLiveTelemetrySnapshotForTests()?.providers.groq;
    expect(read?.lastErrorCode).toBe('upstream_404');
    expect(JSON.stringify(read)).not.toContain('fixture-detail');
  });
});
