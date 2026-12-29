// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_MODELS,
  UPSTREAM_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_IDS,
  createEmptyPassiveModelMetrics,
  type ModelHealthSnapshotV1,
  type ModelStatusRecord,
} from '@wireseal/shared';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import type { CloudflareKvBinding, WiresealCloudflareEnv } from '../runtime-env';

const {
  mockGetCloudflareEnv,
  mockGetCloudflareExecutionContext,
  mockResolveCredentialActor,
  mockListUserCredentials,
  mockNextHeadersState,
} = vi.hoisted(() => ({
  mockGetCloudflareEnv: vi.fn<() => Promise<WiresealCloudflareEnv | null>>(async () => null),
  mockGetCloudflareExecutionContext: vi.fn(async () => null),
  mockResolveCredentialActor: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  mockListUserCredentials: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(async () => []),
  mockNextHeadersState: { current: new Headers() },
}));

vi.mock('next/headers', () => ({
  headers: async () => mockNextHeadersState.current,
}));

vi.mock('../runtime-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../runtime-env')>();
  return {
    ...actual,
    getCloudflareEnv: () => mockGetCloudflareEnv(),
    getCloudflareExecutionContext: () => mockGetCloudflareExecutionContext(),
  };
});

vi.mock('../credentials-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../credentials-store')>();
  return {
    ...actual,
    resolveCredentialActor: (...args: unknown[]) => mockResolveCredentialActor(...args),
    listUserCredentials: (...args: unknown[]) => mockListUserCredentials(...args),
  };
});

import {
  getWiresealDirectoryData,
  KV_MODELS_HEALTH_KEY,
  KV_MODELS_STATUS_KEY,
  KV_QUARANTINE_INCIDENTS_KEY,
  resetWiresealDirectoryCacheForTests,
} from '../wireseal-data';
import { GET as getModels } from '@/app/api/models/route';
import { GET as getPoolPrefs, PUT as putPoolPrefs } from '@/app/api/account/pool-preferences/route';
import { GET as getModelQuotas } from '@/app/api/account/model-quotas/route';
import { POST as postKeys } from '@/app/api/keys/route';
import { parseChatSseLine, streamWiresealChat } from '../chat-stream';
import { AppProviders } from '@/components/app-providers';
import { AppShellFrame } from '@/components/app-shell-frame';
import {
  ChatTurn,
  classifyExhaustedProviderKind,
  formatExhaustedProviderBadge,
  isCooldownExhaustedEntry,
} from '@/components/chat/chat-turn';

function createMemoryKv(): CloudflareKvBinding & { readonly store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    async get(key: string) {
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

function buildBaselineStatus(): Record<string, ModelStatusRecord> {
  const out: Record<string, ModelStatusRecord> = {};
  for (const model of ALL_MODELS) {
    out[model.id] = {
      modelId: model.id,
      liveAvailable: true,
      verificationState: 'catalog-live',
      activeProvider: model.routes[0]?.provider ?? 'openrouter',
      trustScore: null,
      passive: createEmptyPassiveModelMetrics(),
      hourly24h: [],
      quantization: null,
      latestReceiptId: null,
      latestReceiptAt: null,
    };
  }
  return out;
}

describe('Milestone 4: Health Pruning, Default-On Zero-Signup Pools, Error Context & Nav Invariants', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    (globalThis as unknown as { React?: typeof React }).React = React;
    process.env = { ...originalEnv, WIRESEAL_OFFLINE_DEMO: 'true' };
    delete process.env.DATABASE_URL;
    resetWiresealDirectoryCacheForTests();
    mockGetCloudflareEnv.mockReset();
    mockGetCloudflareEnv.mockResolvedValue(null);
    mockGetCloudflareExecutionContext.mockReset();
    mockGetCloudflareExecutionContext.mockResolvedValue(null);
    mockResolveCredentialActor.mockReset();
    mockListUserCredentials.mockReset();
    mockListUserCredentials.mockResolvedValue([]);
    mockNextHeadersState.current = new Headers();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetWiresealDirectoryCacheForTests();
    vi.restoreAllMocks();
  });

  it('keeps the public status of a legacy pruned model without provider diagnostic text', async () => {
    const kv = createMemoryKv();
    const target = ALL_MODELS[0]!;
    const updatedAt = '2026-12-25T10:00:00.000Z';
    kv.store.set(KV_MODELS_HEALTH_KEY, JSON.stringify({
      version: 1, updatedAt, probesExecuted: 0,
      models: { [target.id]: {
        modelId: target.id, state: 'pruned', healthyRoutes: 0, totalRoutes: target.routes.length,
        consecutivePasses: 0, consecutiveFailures: 3, lastCheckedAt: updatedAt,
        prunedReason: 'fixture-detail', routes: {},
      } },
    }));
    mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });
    const result = await getModels(new Request('https://wireseal.dev/api/models?include_offline=true'));
    const payload = await result.json() as { models: Array<{ id: string; prunedReason?: string }> };
    expect(payload.models.find(m => m.id === target.id)?.prunedReason).toBe('All eligible routes are pruned or offline');
    expect(JSON.stringify(payload)).not.toContain('fixture-detail');
  });

  it('hides pruned models (healthyRoutes === 0) from /api/models by default and exposes prunedReason under ?include_offline=true', async () => {
    const kv = createMemoryKv();
    const targetModel = ALL_MODELS[0]!;
    const snapshot: ModelHealthSnapshotV1 = {
      version: 1,
      updatedAt: '2026-12-25T10:00:00.000Z',
      probesExecuted: 4,
      models: {
        [targetModel.id]: {
          modelId: targetModel.id,
          state: 'pruned',
          healthyRoutes: 0,
          totalRoutes: targetModel.routes.length,
          consecutivePasses: 0,
          consecutiveFailures: 3,
          lastCheckedAt: '2026-12-25T10:00:00.000Z',
          prunedReason: 'Consecutive upstream 429 rate limits',
          routes: {},
        },
      },
    };

    kv.store.set(KV_QUARANTINE_INCIDENTS_KEY, '[]');
    kv.store.set(KV_MODELS_STATUS_KEY, JSON.stringify(buildBaselineStatus()));
    kv.store.set(KV_MODELS_HEALTH_KEY, JSON.stringify(snapshot));
    mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });

    const dir = await getWiresealDirectoryData();
    const prunedEntry = dir.models.find((m) => m.model.id === targetModel.id);
    expect(prunedEntry?.liveAvailable).toBe(false);
    expect(prunedEntry?.healthState).toBe('pruned');
    expect(prunedEntry?.prunedReason).toBe('Consecutive upstream 429 rate limits');

    const defaultRes = await getModels(new Request('https://wireseal.dev/api/models'));
    expect(defaultRes.status).toBe(200);
    const defaultJson = (await defaultRes.json()) as {
      models: Array<{ id: string }>;
      hiddenOfflineCount: number;
    };
    expect(defaultJson.models.some((m) => m.id === targetModel.id)).toBe(false);
    expect(defaultJson.hiddenOfflineCount).toBe(1);

    const allRes = await getModels(
      new Request('https://wireseal.dev/api/models?include_offline=true'),
    );
    expect(allRes.status).toBe(200);
    const allJson = (await allRes.json()) as {
      models: Array<{ id: string; healthState?: string; prunedReason?: string | null }>;
    };
    const found = allJson.models.find((m) => m.id === targetModel.id);
    expect(found?.healthState).toBe('pruned');
    expect(found?.prunedReason).toBe('Consecutive upstream 429 rate limits');
  });

  it.each(['absent', 'false', 'missing', 'confirmed'])(
    'requires ZDR confirmation on a strict test ping (%s)', async mode => {
      const kv = createMemoryKv();
      mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });
      mockResolveCredentialActor.mockResolvedValue({ userId: 'ping', isDemo: false });
      const route = ALL_MODELS.flatMap(m => m.routes).find(r => r.privacyPolicy === 'zdr')!;
      if (mode !== 'absent') mockListUserCredentials.mockResolvedValue([{ provider: route.provider }]);
      const fetchFn = vi.fn(async (_url: string, init?: RequestInit) => {
        expect(new Headers(init?.headers).get('X-Wireseal-Zdr-Only')).toBe('true');
        return Response.json({ choices: [{ message: { content: 'OK' } }] }, {
          headers: mode === 'missing' ? {} : { 'X-Wireseal-Zdr-Enforced': String(mode === 'confirmed') },
        });
      });
      vi.stubGlobal('fetch', fetchFn);
      const response = await postKeys(new Request('https://wireseal.dev/api/keys', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ping', zdrOnly: true }),
      }));
      expect(response.status).toBe(mode === 'confirmed' ? 200 : 422);
      expect(await response.json()).toMatchObject({ connected: mode === 'confirmed' });
      expect(fetchFn).toHaveBeenCalledTimes(mode === 'absent' ? 0 : 1);
      expect([...kv.store.keys()].some(k => k.startsWith('apikey:sha256:'))).toBe(false);
    },
  );

  it.each(['missing field', 'invalid JSON', 'unsupported provider', 'misbound account'])(
    'does not acknowledge unconfirmed gateway preferences (%s)', async (mode) => {
      process.env.WIRESEAL_INTERNAL_SECRET = crypto.randomUUID();
      mockResolveCredentialActor.mockResolvedValue({ userId: 'pool-reader', isDemo: false });
      vi.stubGlobal('fetch', vi.fn(async () => {
        if (mode === 'invalid JSON') return new Response('{');
        if (mode === 'unsupported provider') return Response.json({ disabledZeroSignupPools: ['groq'] });
        if (mode === 'misbound account') return Response.json({
          userId: 'different', disabledZeroSignupPools: ['aihorde'], ok: true,
        });
        return Response.json({});
      }));
      const url = 'https://wireseal.dev/api/account/pool-preferences';
      expect((await getPoolPrefs(new Request(url))).status).toBe(503);
      const put = await putPoolPrefs(new Request(url, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disabledZeroSignupPools: ['aihorde'] }),
      }));
      expect(put.status).toBe(503);
    },
  );

  it.each([
    { userId: 'other' },
    { daysRequested: 30 },
    { available: false },
    { activeCooldowns: [null] },
    { upstreamRateLimits: [{ provider: 'groq' }] },
  ])('rejects unusable quota telemetry and keeps the selected pools %#', async (overrides) => {
    process.env.WIRESEAL_INTERNAL_SECRET = crypto.randomUUID();
    mockResolveCredentialActor.mockResolvedValue({ userId: 'pool-reader', isDemo: false });
    mockNextHeadersState.current = new Headers({ 'x-wireseal-demo-session': '1' });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('/pool-preferences')
      ? Response.json({ disabledZeroSignupPools: ['aihorde'] })
      : Response.json({ requestsToday: 10, byProvider: { groq: 10 }, ...overrides })));
    const quota = await getModelQuotas(new Request('https://wireseal.dev/api/account/model-quotas'));
    const snapshot = await quota.json();
    expect(snapshot.disabledZeroSignupProviders).toEqual(['aihorde']);
    expect(snapshot.byProvider).toEqual({});
    expect(snapshot.activeCooldowns).toEqual([]);
    expect(snapshot.upstreamRateLimits).toEqual([]);
  });

  it('keeps demo pool choices consistent between the keys test and the quota panel', async () => {
    const actor = { userId: crypto.randomUUID(), isDemo: true };
    mockNextHeadersState.current = new Headers({ 'x-wireseal-demo-session': '1' });
    mockResolveCredentialActor.mockResolvedValue(actor);
    try {
      const updated = await putPoolPrefs(new Request('https://wireseal.dev/api/account/pool-preferences', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disabledZeroSignupPools: ZERO_SIGNUP_CLOUD_PROVIDER_IDS }),
      }));
      expect(updated.status).toBe(200);
      const quota = await getModelQuotas(new Request('https://wireseal.dev/api/account/model-quotas'));
      expect((await quota.json()).disabledZeroSignupProviders).toEqual([...ZERO_SIGNUP_CLOUD_PROVIDER_IDS]);
      const ping = await postKeys(new Request('https://wireseal.dev/api/keys', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ping' }),
      }));
      expect((await ping.json()).code).toBe('no_connected_providers');
    } finally {
      globalThis.__wiresealDemoPoolPrefs?.delete(actor.userId);
    }
  });

  it('requires gateway confirmation without replaying an uncertain PUT directly over newer KV preferences', async () => {
    vi.useFakeTimers();
    try {
      mockResolveCredentialActor.mockResolvedValue({ userId: 'pool-reader', isDemo: false });
      process.env.WIRESEAL_INTERNAL_SECRET = crypto.randomUUID();
      const kv = createMemoryKv();
      mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });
      const url = 'https://wireseal.dev/api/account/pool-preferences';
      const put = () => putPoolPrefs(new Request(url, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disabledZeroSignupPools: ['blockrun', 'aihorde'] }),
      }));
      const service = vi.fn(async () => Response.json({
        ok: true, userId: 'pool-reader', disabledZeroSignupPools: ['aihorde', 'blockrun'],
      }));
      vi.stubGlobal('fetch', service);
      expect((await put()).status).toBe(200);
      service.mockResolvedValueOnce(new Response(new ReadableStream()));
      const pending = put();
      await vi.advanceTimersByTimeAsync(2_501);
      expect((await pending).status).toBe(503);
      expect(kv.store.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not silently clear preferences on invalid or mismatched updates', async () => {
    const kv = createMemoryKv();
    mockResolveCredentialActor.mockResolvedValue({ userId: 'pool-reader', isDemo: false });
    mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });
    const url = 'https://wireseal.dev/api/account/pool-preferences';
    const put = (provider: string) => putPoolPrefs(new Request(url, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ disabledZeroSignupPools: [provider] }),
    }));
    expect((await put('groq')).status).toBe(400);
    expect(kv.store.size).toBe(0);
    mockGetCloudflareEnv.mockResolvedValue(null);
    process.env.WIRESEAL_INTERNAL_SECRET = crypto.randomUUID();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true, disabledZeroSignupPools: [] })));
    expect((await put('aihorde')).status).toBe(503);
  });

  it.each(['malformed', 'stalled', 'rejected'])(
    'does not advertise or ping automatic pools with %s preference storage', async (mode) => {
      vi.useFakeTimers();
      try {
        const kv = createMemoryKv();
        kv.get = async () => {
          if (mode === 'stalled') return new Promise<never>(() => {});
          if (mode === 'rejected') throw new Error('KV unavailable');
          return 'null';
        };
        mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });
        mockResolveCredentialActor.mockResolvedValue({ userId: 'pool-reader', isDemo: false });
        mockNextHeadersState.current = new Headers({ 'x-wireseal-demo-session': '1' });
        const network = vi.fn(async () => new Response(null, { status: 503 }));
        vi.stubGlobal('fetch', network);
        let statuses: number[] | undefined;
        let disabled: string[] | undefined;
        const pending = Promise.all([
          getPoolPrefs(new Request('https://wireseal.dev/api/account/pool-preferences')),
          getModelQuotas(new Request('https://wireseal.dev/api/account/model-quotas')),
          postKeys(new Request('https://wireseal.dev/api/keys', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'ping' }),
          })),
        ]).then(async ([get, quota, ping]) => {
          statuses = [get.status, quota.status, ping.status];
          disabled = (await quota.json()).disabledZeroSignupProviders;
        });
        await vi.advanceTimersByTimeAsync(3_000);
        expect(statuses).toEqual([503, 200, 503]);
        await pending;
        expect(disabled).toEqual([...ZERO_SIGNUP_CLOUD_PROVIDER_IDS]);
        expect(network.mock.calls.length).toBe(0);
        expect(kv.store.size).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('persists zero-signup pool opt-out preferences via /api/account/pool-preferences and allows ping with default-on pools', async () => {
    const kv = createMemoryKv();
    mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });
    mockResolveCredentialActor.mockResolvedValue({
      userId: 'usr_pool_prefs_1',
      isDemo: false,
    });
    mockListUserCredentials.mockResolvedValue([]);

    const initialRes = await getPoolPrefs(
      new Request('https://wireseal.dev/api/account/pool-preferences'),
    );
    expect(initialRes.status).toBe(200);
    const initialJson = (await initialRes.json()) as {
      disabledZeroSignupPools: string[];
      defaultEnabledPools: string[];
    };
    expect(initialJson.disabledZeroSignupPools).toEqual([]);
    expect(initialJson.defaultEnabledPools).toEqual([...ZERO_SIGNUP_CLOUD_PROVIDER_IDS]);

    // Disable all zero-signup pools
    const updateRes = await putPoolPrefs(
      new Request('https://wireseal.dev/api/account/pool-preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          disabledZeroSignupPools: [...ZERO_SIGNUP_CLOUD_PROVIDER_IDS],
        }),
      }),
    );
    expect(updateRes.status).toBe(200);
    const updatedJson = (await updateRes.json()) as {
      disabledZeroSignupPools: string[];
      defaultEnabledPools: string[];
    };
    expect(updatedJson.defaultEnabledPools).toEqual([]);

    // Now ping with 0 vault keys and all zero-signup pools disabled returns clear 400
    const pingDisabledRes = await postKeys(
      new Request('https://wireseal.dev/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ping' }),
      }),
    );
    expect(pingDisabledRes.status).toBe(400);
    const pingDisabledJson = (await pingDisabledRes.json()) as { code?: string };
    expect(pingDisabledJson.code).toBe('no_connected_providers');

    mockListUserCredentials.mockResolvedValueOnce([{
      provider: 'aihorde', credentialType: 'zero-signup-cloud', keyLabel: 'primary',
    }]);
    const oldAnonymousSlot = await postKeys(new Request('https://wireseal.dev/api/keys', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'ping' }),
    }));
    expect((await oldAnonymousSlot.json()).code).toBe('no_connected_providers');

    // Re-enable zero-signup pools and verify ping proceeds to Gateway with an ephemeral KV key
    await putPoolPrefs(
      new Request('https://wireseal.dev/api/account/pool-preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disabledZeroSignupPools: [] }),
      }),
    );

    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ id: 'chatcmpl_1', choices: [{ message: { content: 'OK' } }] }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'X-Wireseal-Receipt-Id': 'rcpt_zero_signup_1',
          'X-Wireseal-Upstream-Provider': 'kilo-gateway',
          'X-Wireseal-Model-Served': 'kilo-auto/free',
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const pingOkRes = await postKeys(
      new Request('https://wireseal.dev/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ping' }),
      }),
    );
    expect(pingOkRes.status).toBe(200);
    const pingOkJson = (await pingOkRes.json()) as {
      connected: boolean;
      upstreamProvider?: string;
    };
    expect(pingOkJson.connected).toBe(true);
    expect(pingOkJson.upstreamProvider).toBe('kilo-gateway');
  });

  it('parses error.wireseal context across both HTTP non-200 JSON and mid-stream SSE error frames', async () => {
    const sseEvt = parseChatSseLine(
      `data: ${JSON.stringify({
        error: {
          message: 'OpenRouter 429 cooldown',
          wireseal: {
            code: 'provider_cooldown_exhausted',
            limitType: 'cooldown',
            exhaustedProviders: [
              {
                provider: 'openrouter',
                reason: 'upstream_429',
                retryAfterSeconds: 42,
                cooldownUntilMs: 1_900_000_000_000,
              },
            ],
            suggestedModifiers: [':never-stop'],
          },
        },
      })}`,
    );
    expect(sseEvt.kind).toBe('error');
    expect(sseEvt.errorMessage).toBe('OpenRouter 429 cooldown');
    expect(sseEvt.errorContext?.code).toBe('provider_cooldown_exhausted');
    expect(sseEvt.errorContext?.exhaustedProviders?.[0]?.provider).toBe('openrouter');

    const httpErrorFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: {
            message: 'Model requires ModelScope or Runcrate',
            wireseal: {
              code: 'user_credential_required',
              limitType: 'credential_required',
              requiredProviders: ['modelscope', 'runcrate'],
              connectedProviders: ['openrouter'],
            },
          },
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await streamWiresealChat({
      apiBaseUrl: 'https://api.wireseal.dev',
      apiKey: 'wsl_live_test_123',
      threadId: 'thr_1',
      model: 'minimax/minimax-m3',
      messages: [{ role: 'user', content: 'hi' }],
      modifiers: {
        neverStop: false,
        zdr: false,
        redact: false,
        online: false,
        cache: false,
      },
      fetchImpl: httpErrorFetch as unknown as typeof fetch,
    });

    expect(res.httpStatus).toBe(401);
    expect(res.errorContext?.code).toBe('user_credential_required');
    expect(res.errorContext?.requiredProviders).toEqual(['modelscope', 'runcrate']);
    expect(res.errorContext?.connectedProviders).toEqual(['openrouter']);
  });

  it('renders timeout/upstream_error badges honestly without fake 429 cooldowns and suppresses cooldown overlays', () => {
    const timeoutEntry = {
      provider: 'google-ai-studio' as const,
      reason: 'Google Gemini TTFB timeout after 15000ms',
      retryAfterSeconds: 0,
      cooldownUntilMs: 0,
      status: 504,
      kind: 'timeout' as const,
    };
    const upstreamErrEntry = {
      provider: 'nvidia-nim' as const,
      reason: 'Upstream 503 service unavailable',
      retryAfterSeconds: 0,
      cooldownUntilMs: 0,
      status: 503,
      kind: 'upstream_error' as const,
    };
    const real429Entry = {
      provider: 'bazaarlink' as const,
      reason: 'Rate limited',
      retryAfterSeconds: 120,
      cooldownUntilMs: 1_900_000_000_000,
      status: 429,
      kind: 'rate_limited' as const,
    };

    expect(classifyExhaustedProviderKind(timeoutEntry)).toBe('timeout');
    expect(formatExhaustedProviderBadge(timeoutEntry).label).toBe('Google AI timeout');
    expect(isCooldownExhaustedEntry(timeoutEntry)).toBe(false);

    expect(classifyExhaustedProviderKind(upstreamErrEntry)).toBe('upstream_error');
    expect(formatExhaustedProviderBadge(upstreamErrEntry).label).toBe('NVIDIA NIM unavailable (503)');
    expect(isCooldownExhaustedEntry(upstreamErrEntry)).toBe(false);

    expect(isCooldownExhaustedEntry(real429Entry)).toBe(true);
    expect(formatExhaustedProviderBadge(real429Entry).label).toBe(
      'BazaarLink 429 cooldown · resets in 120s',
    );

    const html = renderToStaticMarkup(
      React.createElement(AppProviders, {
        modelCount: ALL_MODELS.length + MEDIA_MODELS.length,
        providerCount: UPSTREAM_PROVIDER_IDS.length,
        children: React.createElement(ChatTurn, {
          message: {
            id: 'msg_timeout',
            threadId: 'thr_1',
            role: 'assistant',
            content: '',
            createdAt: 1_800_000_000_000,
            error: 'Google Gemini TTFB timeout after 15000ms',
            errorContext: {
              code: 'model_offline',
              limitType: 'model_offline',
              exhaustedProviders: [timeoutEntry],
              requiredProviders: ['nvidia-nim', 'blockrun'],
              connectedProviders: ['blockrun'],
            },
          },
          onInspectReceipt: async () => {},
        }),
      }),
    );

    expect(html).toContain('Google AI timeout');
    expect(html).not.toContain('429 cooldown');
    expect(html).not.toContain('resets in 30s');
    // Required badge excludes already-connected providers (blockrun)
    expect(html).toContain('Requires NVIDIA NIM');
    expect(html).not.toContain('Requires NVIDIA NIM / BlockRun');
  });

  it('keeps Docs in footer next to Privacy · Terms · Security and keeps Observatory paired under Status tabs', () => {
    const html = renderToStaticMarkup(
      React.createElement(AppProviders, {
        modelCount: ALL_MODELS.length + MEDIA_MODELS.length,
        providerCount: UPSTREAM_PROVIDER_IDS.length,
        children: React.createElement(AppShellFrame, {
          pathname: '/',
          children: React.createElement('div', null, 'Home'),
        }),
      }),
    );

    expect(html).toContain('href="/developers"');
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/security"');
    expect(html).not.toContain('href="/observatory"');
  });
});
