// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_MODELS,
  UPSTREAM_PROVIDER_IDS,
  createEmptyPassiveModelMetrics,
  type ModelStatusRecord,
} from '@wireseal/shared';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import type { CloudflareKvBinding, WiresealCloudflareEnv } from '../runtime-env';

const {
  mockCreateNeonHttpDb,
  mockGetCloudflareEnv,
  mockGetCloudflareExecutionContext,
} = vi.hoisted(() => ({
  mockCreateNeonHttpDb: vi.fn(),
  mockGetCloudflareEnv: vi.fn<() => Promise<WiresealCloudflareEnv | null>>(async () => null),
  mockGetCloudflareExecutionContext: vi.fn(async () => null),
}));

vi.mock('@wireseal/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wireseal/db')>();
  return {
    ...actual,
    createNeonHttpDb: (...args: unknown[]) => mockCreateNeonHttpDb(...args),
  };
});

vi.mock('../runtime-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../runtime-env')>();
  return {
    ...actual,
    getCloudflareEnv: () => mockGetCloudflareEnv(),
    getCloudflareExecutionContext: () => mockGetCloudflareExecutionContext(),
  };
});

import {
  getWiresealDirectoryData,
  KV_CATALOG_LIVE_KEY,
  KV_MODELS_STATUS_KEY,
  KV_PROVIDER_OUTAGES_KEY,
  KV_QUARANTINE_INCIDENTS_KEY,
  parseActiveProviderOutages,
  parseCatalogLiveFallback,
  resetWiresealDirectoryCacheForTests,
  toSlimDirectoryPayload,
} from '../wireseal-data';
import { KV_PROVIDER_MANUAL_PAUSES_KEY } from '../admin-controls';
import { readCachedLiveKvSnapshot, resetLiveKvSnapshotCacheForTests } from '../live-kv-snapshot';
import { GET as getModels } from '@/app/api/models/route';
import { readLiveModelFeed } from '../live-model-feed';
import ModelDetailPage from '@/app/models/[...slug]/page';
import ProviderDetailPage from '@/app/providers/[provider]/page';
import { AppProviders } from '@/components/app-providers';
import { AppShellFrame } from '@/components/app-shell-frame';
import { DirectoryProvider } from '@/components/directory-provider';

function createMemoryKv(): CloudflareKvBinding & {
  readonly store: Map<string, string>;
  readonly getCalls: string[];
} {
  const store = new Map<string, string>();
  const getCalls: string[] = [];
  return {
    store,
    getCalls,
    async get(key: string) {
      getCalls.push(key);
      return store.get(key) ?? null;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
  };
}

function buildBaselineStatusSnapshot(): Record<string, ModelStatusRecord> {
  const out: Record<string, ModelStatusRecord> = {};
  for (const model of ALL_MODELS) {
    out[model.id] = {
      modelId: model.id,
      liveAvailable: true,
      verificationState: 'catalog-live',
      activeProvider: model.routes[0]?.provider ?? 'openrouter',
      trustScore: null,
      passive: createEmptyPassiveModelMetrics(),
      hourly24h: [
        {
          hourUtc: '2026-12-25T07:00:00.000Z',
          calls: 4,
          okCalls: 4,
          okRate: 1,
          p50TtftMs: 180,
          p50TokPerSec: 85,
        },
      ],
      quantization: null,
      latestReceiptId: null,
      latestReceiptAt: null,
    };
  }
  return out;
}

describe('V7.8 /chat Layout & Scroll Fix + Self-Healing Offline Provider & Model Hiding', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    (globalThis as unknown as { React?: typeof React }).React = React;
    process.env = { ...originalEnv, WIRESEAL_OFFLINE_DEMO: 'true' };
    delete process.env.DATABASE_URL;
    resetWiresealDirectoryCacheForTests();
    resetLiveKvSnapshotCacheForTests();
    mockCreateNeonHttpDb.mockReset();
    mockGetCloudflareEnv.mockReset();
    mockGetCloudflareEnv.mockResolvedValue(null);
    mockGetCloudflareExecutionContext.mockReset();
    mockGetCloudflareExecutionContext.mockResolvedValue(null);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetWiresealDirectoryCacheForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('1. wireseal-data.ts Real-Time Self-Healing Overlay (catalog:live:v2 + provider:outage:v1)', () => {
    it('parses active provider:outage:v1 entries while ignoring expired and unknown entries', () => {
      const nowMs = 1_800_000_000_000;
      const outages = parseActiveProviderOutages(
        JSON.stringify({
          coarena: { expiresAtMs: nowMs + 600_000, reason: 'switched-off' },
          groq: { expiresAtMs: nowMs - 1, reason: 'expired-window' },
          'unknown-provider': { expiresAtMs: nowMs + 600_000 },
        }),
        nowMs,
      );
      expect(Array.from(outages)).toEqual(['coarena']);

      // Also supports Gateway's enveloped `{ version: 1, providers: { ... } }` KV shape
      const envelopedOutages = parseActiveProviderOutages(
        JSON.stringify({
          version: 1,
          updatedAt: '2026-12-25T08:55:00.000Z',
          providers: {
            coarena: {
              reason: 'switched-off',
              detectedAtMs: nowMs - 1_000,
              expiresAtMs: nowMs + 600_000,
            },
            groq: {
              reason: 'expired',
              detectedAtMs: nowMs - 700_000,
              expiresAtMs: nowMs - 1,
            },
          },
        }),
        nowMs,
      );
      expect(Array.from(envelopedOutages)).toEqual(['coarena']);

      expect(parseActiveProviderOutages(null, nowMs).size).toBe(0);
      expect(parseActiveProviderOutages('not-json', nowMs).size).toBe(0);
    });

    it('extracts offlineProviders from catalog:live:v2 for provider-offline and empty live-checked feeds', () => {
      const parsed = parseCatalogLiveFallback(
        JSON.stringify({
          version: 2,
          providers: {
            coarena: { ids: [], source: 'provider-offline', syncedAt: new Date().toISOString() },
            vaaya: { ids: [], source: 'live-fetch', syncedAt: new Date().toISOString() },
            kado: { ids: [], source: 'fallback-catalog', syncedAt: null },
            openrouter: { ids: ['z-ai/glm-5.3:free'], source: 'live-fetch', syncedAt: new Date().toISOString() },
          },
        }),
      );
      expect(parsed).not.toBeNull();
      expect(Array.from(parsed!.offlineProviders).sort()).toEqual(['coarena', 'vaaya']);
    });

    it.each([
      { fetchedAtMs: Date.now() - 86_400_000 },
      { fetchedAtMs: Date.now() + 120_000 },
      { syncedAt: 'unreadable' },
      { fetchedAtMs: 'recent' },
    ])('ignores a snapshot with an expired or invalid clock %j', clock => {
      expect(parseCatalogLiveFallback(JSON.stringify({
        ...clock, providers: { coarena: { source: 'provider-offline' } },
      }))).toBeNull();
    });

    it('keeps fresh sibling outages when an individual provider row cannot be trusted', () => {
      const now = Date.now();
      const catalog = parseCatalogLiveFallback(JSON.stringify({
        fetchedAtMs: now,
        providers: {
          coarena: { source: 'live-fetch', ids: [7] },
          openrouter: { source: 'live-fetch', ids: ['one', ''] },
          groq: { source: 'live-fetch' },
          kado: { source: 'provider-offline', syncedAt: new Date(now - 86_400_000).toISOString() },
          vaaya: { source: 'provider-offline', syncedAt: new Date(now).toISOString() },
          'kilo-gateway': { source: 'malformed', ids: [] },
        },
      }));
      expect([...(catalog?.providers.keys() ?? [])]).toEqual(['vaaya']);
      expect([...(catalog?.offlineProviders ?? [])]).toEqual(['vaaya']);
    });

    it('applies temporary administrative pauses on directory and detail pages without publishing reasons', async () => {
      const kv = createMemoryKv();
      mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });
      kv.store.set(KV_MODELS_STATUS_KEY, JSON.stringify(buildBaselineStatusSnapshot()));
      kv.store.set(KV_QUARANTINE_INCIDENTS_KEY, '[]');
      kv.store.set(KV_PROVIDER_OUTAGES_KEY, JSON.stringify({ vaaya: { expiresAtMs: Date.now() + 60_000 } }));
      expect(KV_PROVIDER_MANUAL_PAUSES_KEY).toBe('provider:manual-pause:v1');
      kv.store.set(KV_PROVIDER_MANUAL_PAUSES_KEY, JSON.stringify({
        version: 1,
        providers: {
          coarena: { expiresAtMs: Date.now() + 60_000, reason: 'internal-break' },
          kado: { expiresAtMs: Date.now() - 1 },
        },
      }));
      const [directory, details] = await Promise.all([getWiresealDirectoryData(), readCachedLiveKvSnapshot()]);
      expect(directory.offlineProviders).toEqual(['coarena', 'vaaya']);
      expect([...details.offlineProviders].sort()).toEqual(directory.offlineProviders);
      expect(directory.models.find(m => m.id === 'openai/gpt-6.2-sol')?.liveAvailable).toBe(false);
      expect(JSON.stringify(directory)).not.toContain('internal-break');
      kv.store.delete(KV_PROVIDER_MANUAL_PAUSES_KEY);
      resetWiresealDirectoryCacheForTests();
      resetLiveKvSnapshotCacheForTests();
      expect((await getWiresealDirectoryData()).offlineProviders).toEqual(['vaaya']);
      expect([...(await readCachedLiveKvSnapshot()).offlineProviders]).toEqual(['vaaya']);
    });

    it.each([
      ['live-api', 'charon-1.2', false],
      ['live-api', 'neptune-1.1', true],
      ['live-fetch', 'merkium/neptune-1.1', true],
      ['fallback-catalog', 'charon-1.2', true],
    ] as const)('matches the directory, model offer and ZDR badge for %s inventory containing %s', async (source, id, live) => {
      const kv = createMemoryKv();
      kv.store.set(KV_MODELS_STATUS_KEY, JSON.stringify(buildBaselineStatusSnapshot()));
      kv.store.set(KV_CATALOG_LIVE_KEY, JSON.stringify({
        version: 2, providers: { merkium: { ids: [id], source } },
      }));
      mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });
      const entry = (await getWiresealDirectoryData()).models.find(m => m.id === 'merkium/neptune-1.1');
      expect(entry?.liveAvailable).toBe(live);

      const page = await ModelDetailPage({ params: Promise.resolve({ slug: ['merkium', 'neptune-1.1'] }) });
      const html = renderToStaticMarkup(React.createElement(AppProviders, { children: page }));
      expect(html.includes('"availability":"https://schema.org/InStock"')).toBe(live);
      expect(html.includes('"availability":"https://schema.org/OutOfStock"')).toBe(!live);
      const header = html.match(/<header\b[^]*?<\/header>/)?.[0];
      expect(header?.includes('<span dir="ltr">ZDR</span>')).toBe(live);
      const related = html.match(/<a [^>]+href="\/models\/merkium\/charon-1\.2"[^>]*>[^]*?<\/a>/);
      expect(related?.[0].includes('>ZDR</span>')).toBe(id === 'charon-1.2');
      if (!live) expect(html.includes('ZDR) routing available')).toBe(false);
    });

    it.each(['charon-1.2', 'unrelated'])('counts only listed routes in a partially available provider snapshot with %s', async id => {
      const kv = createMemoryKv();
      kv.store.set(KV_CATALOG_LIVE_KEY, JSON.stringify({
        providers: { merkium: { ids: [id], source: 'live-api' } },
      }));
      mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });
      const page = await ProviderDetailPage({ params: Promise.resolve({ provider: 'merkium' }) });
      const html = renderToStaticMarkup(React.createElement(AppProviders, { children: page }));
      const live = id === 'charon-1.2';
      expect(html.includes('Alternative (cURL)')).toBe(!live);
      if (!live) expect(html.includes('wireseal/never-stop:zdr')).toBe(true);
      expect(html.includes('"availability":"https://schema.org/InStock"')).toBe(live);
      expect(html.includes('"availability":"https://schema.org/OutOfStock"')).toBe(!live);
      const total = ALL_MODELS.filter(m => m.routes.some(r => r.provider === 'merkium')).length;
      expect(html.includes(`${Number(live)}/${total} live models`)).toBe(true);
      const rows = html.split('<tr');
      expect(rows.find(row => row.includes('merkium/neptune-1.1</div>'))?.includes('Offline')).toBe(true);
      expect(rows.find(row => row.includes('merkium/charon-1.2</div>'))?.includes('Offline')).toBe(!live);
    });

    it.each(['throws', 'stalls'])('keeps other reads when a single KV binding %s', async mode => {
      const kv = createMemoryKv();
      kv.store.set(KV_MODELS_STATUS_KEY, JSON.stringify(buildBaselineStatusSnapshot()));
      kv.store.set(KV_QUARANTINE_INCIDENTS_KEY, '[]');
      kv.store.set(KV_PROVIDER_OUTAGES_KEY, JSON.stringify({ vaaya: { expiresAtMs: Date.now() + 60_000 } }));
      const read = kv.get;
      kv.get = key => {
        if (key === KV_CATALOG_LIVE_KEY) {
          if (mode === 'stalls') return new Promise(() => {});
          throw new Error('one read failed');
        }
        return read(key);
      };
      mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });
      expect((await getWiresealDirectoryData()).offlineProviders).toEqual(['vaaya']);
      expect([...(await readCachedLiveKvSnapshot()).offlineProviders]).toEqual(['vaaya']);
    });

    it.each(['directory', 'details'])('does not replace a newer %s outage with a slow request', async view => {
      const kv = createMemoryKv();
      kv.store.set(KV_QUARANTINE_INCIDENTS_KEY, '[]');
      kv.store.set(KV_MODELS_STATUS_KEY, JSON.stringify(buildBaselineStatusSnapshot()));
      mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });
      const load = view === 'directory' ? getWiresealDirectoryData : readCachedLiveKvSnapshot;
      const read = kv.get;
      let announce!: () => void;
      const started = new Promise<void>(resolve => { announce = resolve; });
      let finish!: (value: null) => void;
      kv.get = key => {
        if (key !== KV_PROVIDER_OUTAGES_KEY) return read(key);
        kv.get = read;
        announce();
        return new Promise<null>(resolve => { finish = resolve; });
      };
      const older = load();
      await started;
      kv.store.set(KV_PROVIDER_OUTAGES_KEY, JSON.stringify({ vaaya: { expiresAtMs: Date.now() + 60_000 } }));
      expect([...(await load()).offlineProviders]).toEqual(['vaaya']);
      finish(null);
      await older;
      expect([...(await load()).offlineProviders]).toEqual(['vaaya']);
    });

    it('overlays catalog:live:v2 provider-offline AND provider:outage:v1 onto models:status:latest and auto-restores on recovery', async () => {
      const kv = createMemoryKv();
      const baselineStatus = buildBaselineStatusSnapshot();
      kv.store.set(KV_QUARANTINE_INCIDENTS_KEY, '[]');
      kv.store.set(KV_MODELS_STATUS_KEY, JSON.stringify(baselineStatus));
      kv.store.set(
        KV_CATALOG_LIVE_KEY,
        JSON.stringify({
          version: 2,
          providers: {
            coarena: { ids: [], source: 'provider-offline', syncedAt: new Date().toISOString() },
          },
        }),
      );

      mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });

      // Phase A: CoArena goes offline via catalog:live:v2 BEFORE 15-min verifier cron updates models:status:latest
      const offlineDir = await getWiresealDirectoryData();
      expect(offlineDir.source).toBe('kv-snapshot');
      expect(offlineDir.offlineProviders).toEqual(['coarena']);
      expect(toSlimDirectoryPayload(offlineDir).offlineProviders).toEqual(['coarena']);

      // All 3 KV keys + quarantine cache read in parallel; zero Neon Postgres queries
      expect(kv.getCalls).toContain(KV_MODELS_STATUS_KEY);
      expect(kv.getCalls).toContain(KV_CATALOG_LIVE_KEY);
      expect(kv.getCalls).toContain(KV_PROVIDER_OUTAGES_KEY);
      expect(mockCreateNeonHttpDb).not.toHaveBeenCalled();

      const coarenaExclusiveIds = [
        'openai/gpt-6.2-sol',
        'openai/gpt-6.1-sol',
        'openai/gpt-6.1-terra',
      ];
      for (const id of coarenaExclusiveIds) {
        const entry = offlineDir.models.find((m) => m.model.id === id);
        expect(entry, `Expected ${id} in directory`).toBeDefined();
        expect(entry!.liveAvailable).toBe(false);
        expect(entry!.verificationState).toBe('offline');
      }

      // Multi-provider & healthy-route models remain liveAvailable: true
      const multiProviderModel = offlineDir.models.find((m) => m.model.routes.length > 1);
      expect(multiProviderModel).toBeDefined();
      expect(multiProviderModel!.liveAvailable).toBe(true);

      // Phase B: Even if catalog:live:v2 still had stale IDs, active provider:outage:v1 immediately hides CoArena
      resetWiresealDirectoryCacheForTests();
      kv.store.set(
        KV_CATALOG_LIVE_KEY,
        JSON.stringify({
          version: 2,
          providers: {
            coarena: {
              ids: ['gpt-6-2-sol', 'gpt-6-1-sol', 'gpt-6-1-terra', 'gpt-6-luna'],
              source: 'live-fetch',
              syncedAt: new Date().toISOString(),
            },
          },
        }),
      );
      kv.store.set(
        KV_PROVIDER_OUTAGES_KEY,
        JSON.stringify({
          coarena: { expiresAtMs: Date.now() + 300_000, reason: 'switched-off' },
        }),
      );

      const outageDir = await getWiresealDirectoryData();
      expect(outageDir.offlineProviders).toEqual(['coarena']);
      const gpt62DuringOutage = outageDir.models.find((m) => m.model.id === 'openai/gpt-6.2-sol');
      expect(gpt62DuringOutage?.liveAvailable).toBe(false);
      expect(gpt62DuringOutage?.verificationState).toBe('offline');

      // Phase C: CoArena recovers in catalog:live:v2 and provider:outage:v1 expires, while models:status:latest still had offline
      resetWiresealDirectoryCacheForTests();
      const staleOfflineStatus = buildBaselineStatusSnapshot();
      for (const id of coarenaExclusiveIds) {
        staleOfflineStatus[id] = {
          ...staleOfflineStatus[id]!,
          liveAvailable: false,
          verificationState: 'offline',
        };
      }
      kv.store.set(KV_MODELS_STATUS_KEY, JSON.stringify(staleOfflineStatus));
      kv.store.set(
        KV_PROVIDER_OUTAGES_KEY,
        JSON.stringify({
          coarena: { expiresAtMs: Date.now() - 1_000, reason: 'switched-off' },
        }),
      );

      const recoveredDir = await getWiresealDirectoryData();
      expect(recoveredDir.offlineProviders).toEqual([]);
      for (const id of coarenaExclusiveIds) {
        const entry = recoveredDir.models.find((m) => m.model.id === id);
        expect(entry?.liveAvailable).toBe(true);
        expect(entry?.verificationState).toBe('catalog-live');
      }
    });
  });

  describe('2. GET /api/models Auto-Hides Offline Models by Default & Supports ?include_offline=true', () => {
    it('caches full, dynamic and availability-only responses independently', async () => {
      const kv = createMemoryKv();
      kv.store.set(KV_QUARANTINE_INCIDENTS_KEY, '[]');
      kv.store.set(KV_MODELS_STATUS_KEY, JSON.stringify(buildBaselineStatusSnapshot()));
      mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });
      const snapshots = new Map<string, Response>();
      vi.stubGlobal('caches', { default: {
        match: async (req: Request) => snapshots.get(req.url)?.clone(),
        put: async (req: Request, response: Response) => { snapshots.set(req.url, response); },
      } });
      const get = async (suffix: string) => {
        const response = await getModels(new Request('https://wireseal.dev/api/models?include_offline=true' + suffix));
        expect(response.status).toBe(200);
        return (await response.json()) as Record<string, unknown> & { models: Array<Record<string, unknown>> };
      };

      const full = await get('');
      const dynamic = await get('&view=live');
      const availability = await get('&view=availability');
      expect([...snapshots.keys()].filter(k => k.includes('/api/models?'))).toHaveLength(3);
      expect(readLiveModelFeed(dynamic)?.models.length).toBe(full.models.length);
      expect(readLiveModelFeed(availability)?.models.length).toBe(full.models.length);
      const slim = toSlimDirectoryPayload(await getWiresealDirectoryData());
      expect(dynamic.models).toEqual(JSON.parse(JSON.stringify(slim.modelStates)));
      expect(dynamic.recentReceipts).toEqual(full.recentReceipts);
      expect(dynamic.incidents).toEqual(full.incidents);
      expect(dynamic).not.toHaveProperty('providers');
      expect(dynamic).not.toHaveProperty('aliases');
      expect(availability).not.toHaveProperty('recentReceipts');
      expect(availability).not.toHaveProperty('jwks');
      expect(availability.models.length).toBeGreaterThan(0);
      for (const [i, state] of availability.models.entries()) {
        for (const field of ['id', 'activeProvider', 'liveAvailable', 'verificationState', 'healthState',
          'healthyRoutes', 'prunedReason', 'offlineRouteKeys']) {
          expect(state[field]).toEqual(dynamic.models[i]?.[field]);
        }
        expect(state).not.toHaveProperty('model');
        expect(state).not.toHaveProperty('latestReceipt');
      }
      expect((await get('&view=unknown')).models[0]).toHaveProperty('model');
      expect((await get('&view=live')).models[0]).not.toHaveProperty('model');
      expect((await get('&view=availability&flagship=true&limit=1')).models).toHaveLength(1);
      expect((await get('&view=availability&q=no-match-here')).models).toEqual([]);
    });

    it('requires a live route on the requested provider for multi-provider models', async () => {
      const kv = createMemoryKv();
      kv.store.set(KV_QUARANTINE_INCIDENTS_KEY, '[]');
      kv.store.set(KV_MODELS_STATUS_KEY, JSON.stringify(buildBaselineStatusSnapshot()));
      kv.store.set(KV_CATALOG_LIVE_KEY, JSON.stringify({
        version: 2,
        providers: { 'nous-portal': { ids: [], source: 'provider-offline', syncedAt: new Date().toISOString() } },
      }));
      mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });
      const id = 'upstage/solar-mini-4-5-free';
      const models = async (filters: string) => {
        const res = await getModels(new Request('https://wireseal.dev/api/models?q=' + id + filters));
        return (await res.json() as { models: Array<{ id: string; liveAvailable: boolean }> }).models;
      };
      expect((await models('&provider=nous-portal')).some(m => m.id === id)).toBe(false);
      expect((await models('&provider=kilo-gateway')).find(m => m.id === id)?.liveAvailable).toBe(true);
      expect((await models('&provider=nous-portal&include_offline=1')).some(m => m.id === id)).toBe(true);
    });

    it('excludes liveAvailable: false models by default and returns them with ?include_offline=true', async () => {
      const kv = createMemoryKv();
      kv.store.set(KV_QUARANTINE_INCIDENTS_KEY, '[]');
      kv.store.set(KV_MODELS_STATUS_KEY, JSON.stringify(buildBaselineStatusSnapshot()));
      kv.store.set(
        KV_CATALOG_LIVE_KEY,
        JSON.stringify({
          version: 2,
          providers: {
            coarena: { ids: [], source: 'provider-offline', syncedAt: new Date().toISOString() },
          },
        }),
      );
      mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });

      const defaultRes = await getModels(new Request('https://wireseal.dev/api/models'));
      expect(defaultRes.status).toBe(200);
      const defaultJson = (await defaultRes.json()) as {
        models: Array<{ id: string; liveAvailable: boolean }>;
        optionalByokModelIds: string[];
        offlineProviders: string[];
        hiddenOfflineCount: number;
      };

      expect(defaultJson.offlineProviders).toEqual(['coarena']);
      expect(defaultJson.hiddenOfflineCount).toBe(3);
      expect(defaultJson.models.length).toBe(ALL_MODELS.length - 3);
      expect(defaultJson.models.some((m) => m.id === 'openai/gpt-6.2-sol')).toBe(false);
      expect(defaultJson.models.every((m) => m.liveAvailable !== false)).toBe(true);
      expect(defaultJson.optionalByokModelIds).not.toContain('openai/gpt-6.2-sol');

      const fullRes = await getModels(
        new Request('https://wireseal.dev/api/models?include_offline=true'),
      );
      expect(fullRes.status).toBe(200);
      const fullJson = (await fullRes.json()) as {
        models: Array<{ id: string; liveAvailable: boolean }>;
        optionalByokModelIds: string[];
        offlineProviders: string[];
        hiddenOfflineCount: number;
      };

      expect(fullJson.offlineProviders).toEqual(['coarena']);
      expect(fullJson.hiddenOfflineCount).toBe(0);
      expect(fullJson.models.length).toBe(ALL_MODELS.length);
      const offlineGpt = fullJson.models.find((m) => m.id === 'openai/gpt-6.2-sol');
      expect(offlineGpt?.liveAvailable).toBe(false);
      expect(fullJson.optionalByokModelIds).toContain('openai/gpt-6.2-sol');

      // Detail pages query one ID, but still need the complete provider outage list
      // even for media IDs that have no matching LLM in the directory.
      for (const id of ['openai/gpt-6.2-sol', MEDIA_MODELS[0]!.id]) {
        const detail = await getModels(
          new Request(`https://wireseal.dev/api/models?include_offline=true&q=${encodeURIComponent(id)}`),
        );
        const filtered = (await detail.json()) as typeof fullJson;
        expect(filtered.offlineProviders).toEqual(fullJson.offlineProviders);
        expect(filtered.models.find((m) => m.id === id)).toEqual(fullJson.models.find((m) => m.id === id));
        expect(filtered.models.length).toBeLessThan(fullJson.models.length);
      }
    });
  });

  describe('3. /chat Layout Collapse, Scroll Lock & Client Catalog Self-Healing', () => {
    const chatSrc = readFileSync(
      resolve(import.meta.dirname, '../../components/chat-workspace.tsx'),
      'utf8',
    );
    const shellSrc = readFileSync(
      resolve(import.meta.dirname, '../../components/app-shell-frame.tsx'),
      'utf8',
    );
    const modelsSrc = readFileSync(
      resolve(import.meta.dirname, '../../components/beam-split-models.tsx'),
      'utf8',
    );
    const paletteSrc = readFileSync(
      resolve(import.meta.dirname, '../../components/command-palette.tsx'),
      'utf8',
    );
    const statusSrc = readFileSync(
      resolve(import.meta.dirname, '../../components/status-registry.tsx'),
      'utf8',
    );

    it('never calls .scrollIntoView( in chat-workspace.tsx and scrolls messagesScrollRef directly', () => {
      expect(chatSrc).not.toContain('.scrollIntoView(');
      expect(chatSrc).not.toContain('scrollEndRef');
      expect(chatSrc).toContain('messagesScrollRef');
      expect(chatSrc).toContain('el.scrollTo({');
      expect(chatSrc).toContain('distanceFromBottom <= 80');
      expect(chatSrc).toContain(
        'className="flex h-full min-h-0 w-full flex-1 overflow-hidden bg-background text-foreground"',
      );
    });

    it('resets mainRef.current.scrollTop = 0 on pathname change and locks isChatRoute flex/h-full/overflow-hidden without importing @wireseal/shared', () => {
      expect(shellSrc).not.toMatch(/^import\s+.*from\s+['"]@wireseal\/shared/m);
      expect(shellSrc).toContain('ref={mainRef}');
      expect(shellSrc).toContain('mainRef.current.scrollTop = 0');
      expect(shellSrc).toContain(
        "'flex flex-col overflow-hidden pb-[var(--mobile-nav-height)] md:pb-0'",
      );
      expect(shellSrc).toContain("'flex h-full min-h-0 flex-1 flex-col overflow-hidden'");
    });

    it('SSR-renders AppShellFrame on /chat with full-height locked wrappers and live-adjusted sidebar Models count', async () => {
      const kv = createMemoryKv();
      kv.store.set(KV_QUARANTINE_INCIDENTS_KEY, '[]');
      kv.store.set(KV_MODELS_STATUS_KEY, JSON.stringify(buildBaselineStatusSnapshot()));
      kv.store.set(
        KV_CATALOG_LIVE_KEY,
        JSON.stringify({
          version: 2,
          providers: {
            coarena: { ids: [], source: 'provider-offline', syncedAt: new Date().toISOString() },
          },
        }),
      );
      mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });

      const fullDir = await getWiresealDirectoryData();
      const slimDir = toSlimDirectoryPayload(fullDir);
      const totalCount = ALL_MODELS.length + MEDIA_MODELS.length;
      const expectedLiveCount = totalCount - 4;

      const html = renderToStaticMarkup(
        React.createElement(AppProviders, {
          modelCount: totalCount,
          providerCount: UPSTREAM_PROVIDER_IDS.length,
          children: React.createElement(DirectoryProvider, {
            slimDirectory: slimDir,
            children: React.createElement(AppShellFrame, {
              pathname: '/chat',
              children: React.createElement('div', { 'data-chat-child': 'true' }, 'Chat Ready'),
            }),
          }),
        }),
      );

      expect(html).toContain('id="main-content"');
      expect(html).toContain('flex flex-col overflow-hidden pb-[var(--mobile-nav-height)] md:pb-0');
      expect(html).toContain('flex h-full min-h-0 flex-1 flex-col overflow-hidden');
      // Sidebar stays minimal without fluctuating numeric count badges (95 <-> 99)
      expect(html).not.toContain(`>${expectedLiveCount}</span>`);

      // Non-directory routes (/developers, etc.) keep standard scroll layout without fluctuating count badges
      const unhydratedHtml = renderToStaticMarkup(
        React.createElement(AppProviders, {
          modelCount: totalCount,
          providerCount: UPSTREAM_PROVIDER_IDS.length,
          children: React.createElement(AppShellFrame, {
            pathname: '/developers',
            children: React.createElement('div', null, 'Docs'),
          }),
        }),
      );
      expect(unhydratedHtml).toContain('overflow-y-auto pb-[var(--mobile-nav-height)] md:pb-0');
      expect(unhydratedHtml).not.toContain(`>${totalCount}</span>`);
    });

    it('auto-hides offline models & offline media routes across /models, /chat, and Cmd+K while keeping /status transparent', () => {
      // /models filters both LLM models and MEDIA_MODELS
      expect(modelsSrc).toContain('getLiveModelRoutes(entry, offlineProviderSet).length > 0');
      expect(modelsSrc).toContain('new Set<UpstreamProviderId>(directory.offlineProviders ?? [])');
      expect(modelsSrc).toContain('const totalCatalogCount = allModels.length + liveMediaModels.length');

      // /chat filters Model Picker, computes liveModelCount, and self-heals selectedModelId to DEFAULT_CHAT_MODEL
      expect(chatSrc.replace(/\s+\./g, '.')).toContain(
        "directory.models.filter((e) => e.liveAvailable !== false).filter((e) => e.healthState !== 'pruned')",
      );
      expect(chatSrc).toContain('setSelectedModelId(DEFAULT_CHAT_MODEL)');
      expect(chatSrc).toContain('formatChatSubtitle(t.chat.subtitle, liveModelCount, locale)');

      expect(chatSrc).toContain('absolute inset-x-0 bottom-4');
      const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
      expect(css).toContain('--mobile-nav-height: calc(58px + env(safe-area-inset-bottom, 0px))');

      // Cmd+K filters both directory.models and MEDIA_MODELS
      expect(paletteSrc.replace(/\s+\./g, '.')).toContain(
        "directory.models.filter((entry) => entry.liveAvailable !== false).filter((entry) => entry.healthState !== 'pruned')",
      );
      expect(paletteSrc).toContain('const totalModelsCount = liveModels.length + liveMediaModels.length');

      // /status keeps full transparency in 'all' tab and filters in 'online' tab
      expect(statusSrc).toContain("if (filter === 'online' && !entry.liveAvailable) return false;");
      expect(statusSrc).toContain('{t.common.offline}');
    });
  });
});
