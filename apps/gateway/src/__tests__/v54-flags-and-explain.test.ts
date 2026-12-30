// SPDX-License-Identifier: AGPL-3.0-only
import { createEdgeClient } from '@featureflip/edge';
import {
  computeTrustScore,
  getAliasById,
  getModelById,
  sha256Hex,
  type UpstreamProviderId,
} from '@wireseal/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGatewayApp } from '../index.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import {
  KV_MODELS_HEALTH_KEY,
  KV_PROVIDER_OUTAGES_KEY,
  resetCatalogSyncCacheForTests,
} from '../lib/catalog-sync.js';
import {
  readEdgeResponseCache,
  resetEdgeResponseCacheForTests,
  writeEdgeResponseCache,
} from '../lib/edge-cache.js';
import { loadGatewayFlags } from '../lib/feature-flags.js';
import { resetLiveTelemetryForTests } from '../lib/live-telemetry.js';
import { resetFallbackQuotaLimiterForTests, setProviderCooldown } from '../lib/quota-do.js';
import {
  isWiresealModelAllowedByPrincipal,
  KV_MODELS_STATUS_KEY,
  planRouteExecution,
  resetModelStatusCacheForTests,
  resetSessionAffinityCacheForTests,
} from '../lib/router.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  MockEdgeCache,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

const sdk = vi.hoisted(() => ({
  load: vi.fn(),
  boolVariation: vi.fn(),
  jsonVariation: vi.fn(),
}));
vi.mock('@featureflip/edge', () => ({
  createEdgeClient: vi.fn(() => ({ load: sdk.load })),
}));

const model = 'deepseek/deepseek-v4.1-flash-1214';
const principal = {
  userId: 'private-account',
  apiKeyId: 'test',
  isPlayground: false,
  isLiveProof: false,
  zdrOnly: false,
};
const headers = { authorization: 'Bearer wsl_live_test_feature_flags' };
const credentials = (...providers: UpstreamProviderId[]) =>
  providers.map((provider) => ({
    provider,
    keyLabel: 'private-label',
    apiKey:
      provider === 'cloudflare-workers-ai'
        ? 'a1b2c3d4e5f60718293a4b5c6d7e8f90:private-key'
        : 'private-key',
    quotaSource: 'byok' as const,
  }));
const envWithFlags = () => createBaseTestEnv({ FEATUREFLIP_SERVER_KEY: crypto.randomUUID() });

beforeEach(() => {
  vi.clearAllMocks();
  sdk.load.mockResolvedValue(sdk);
  sdk.jsonVariation.mockReturnValue([]);
  sdk.boolVariation.mockReturnValue(true);
  resetAuthCachesForTests();
  resetEdgeResponseCacheForTests();
  resetCatalogSyncCacheForTests();
  resetModelStatusCacheForTests();
  resetSessionAffinityCacheForTests();
  resetLiveTelemetryForTests();
  resetFallbackQuotaLimiterForTests();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Featureflip edge flags', () => {
  const defaults = { killedProviders: new Set(), hedgingEnabled: true, routeExplainEnabled: true };

  it('does no SDK work or I/O without a key, even after a configured request', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await loadGatewayFlags({}, 'A')).toEqual(defaults);
    expect(createEdgeClient).not.toHaveBeenCalled();
    sdk.jsonVariation.mockReturnValue(['munito']);
    await loadGatewayFlags(envWithFlags(), 'A');
    expect(await loadGatewayFlags({ FEATUREFLIP_SERVER_KEY: '   ' }, 'B')).toEqual(defaults);
    expect(sdk.load).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reuses one client per key, passes ctx, isolates rollouts and pins SDK redirects to manual', async () => {
    const env = envWithFlags();
    const { executionCtx } = createMockExecutionContext();
    sdk.jsonVariation.mockReturnValue(['groq', 'groq', 'not-a-provider', 4]);
    sdk.boolVariation.mockImplementation((key) => key !== 'gateway-never-stop-fast-enabled');
    expect(await loadGatewayFlags(env, 'private-account', executionCtx)).toEqual({
      killedProviders: new Set(['groq']),
      hedgingEnabled: false,
      routeExplainEnabled: true,
    });
    await loadGatewayFlags(env, 'another', executionCtx);
    expect(createEdgeClient).toHaveBeenCalledTimes(1);
    expect(sdk.load).toHaveBeenCalledWith(executionCtx);
    expect(sdk.jsonVariation).toHaveBeenCalledWith(
      'gateway-provider-kill-switches',
      expect.any(Object),
      [],
    );
    expect(sdk.boolVariation).toHaveBeenCalledWith(
      'gateway-route-explain-enabled',
      expect.any(Object),
      true,
    );
    expect(sdk.jsonVariation.mock.calls[0]![1]).not.toEqual(sdk.jsonVariation.mock.calls[1]![1]);
    expect(JSON.stringify(sdk.jsonVariation.mock.calls)).not.toContain('private-account');
    const config = vi.mocked(createEdgeClient).mock.calls[0]![0];
    const fetch = vi.fn().mockResolvedValue(new Response());
    vi.stubGlobal('fetch', fetch);
    await config.fetch!('https://example.test');
    expect(fetch).toHaveBeenCalledWith('https://example.test', { redirect: 'manual' });
    await loadGatewayFlags(envWithFlags(), 'another');
    expect(createEdgeClient).toHaveBeenCalledTimes(2);
  });

  it('survives creation, load and evaluation failures, malformed values and a hung SDK', async () => {
    const env = envWithFlags();
    vi.mocked(createEdgeClient).mockImplementationOnce(() => {
      throw new Error('SDK');
    });
    expect(await loadGatewayFlags(env, 'A')).toEqual(defaults);
    sdk.load.mockRejectedValueOnce(new Error('offline'));
    expect(await loadGatewayFlags(env, 'A')).toEqual(defaults);
    sdk.jsonVariation.mockImplementationOnce(() => {
      throw new Error('bad snapshot');
    });
    expect(await loadGatewayFlags(env, 'A')).toEqual(defaults);
    sdk.jsonVariation.mockReturnValueOnce('groq');
    expect(await loadGatewayFlags(env, 'A')).toEqual(defaults);
    vi.useFakeTimers();
    sdk.load.mockReturnValueOnce(new Promise(() => {}));
    const waiting = loadGatewayFlags(env, 'A');
    await vi.advanceTimersByTimeAsync(10);
    expect(await waiting).toEqual(defaults);
  });

  it.each(['gateway-never-stop-fast-enabled', 'gateway-route-explain-enabled'])(
    'preserves evaluated switches when only %s throws',
    async (broken) => {
      sdk.jsonVariation.mockReturnValue(['groq']);
      sdk.boolVariation.mockImplementation((key) => {
        if (key === broken) throw new Error('one flag unavailable');
        return false;
      });
      const flags = await loadGatewayFlags(envWithFlags(), 'example');
      expect(flags.killedProviders.has('groq')).toBe(true);
      expect(flags.hedgingEnabled).toBe(broken === 'gateway-never-stop-fast-enabled');
      expect(flags.routeExplainEnabled).toBe(broken === 'gateway-route-explain-enabled');
    },
  );

  it('retains evaluated booleans if provider switches are unavailable', async () => {
    sdk.jsonVariation.mockImplementationOnce(() => { throw new Error('missing list'); });
    sdk.boolVariation.mockReturnValue(false);
    expect(await loadGatewayFlags(envWithFlags(), 'example')).toEqual({
      killedProviders: new Set(), hedgingEnabled: false, routeExplainEnabled: false,
    });
  });

  it('discards redirected SDK responses and releases their bodies', async () => {
    const cancel = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({ cancel }), { status: 307 })));
    await loadGatewayFlags(envWithFlags(), 'example');
    const config = vi.mocked(createEdgeClient).mock.calls[0]![0];
    await expect(config.fetch!('https://example.test')).rejects.toThrow();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('reports an offline connected account and ignores its cached generations while killed', async () => {
    const env = envWithFlags();
    sdk.jsonVariation.mockReturnValue(['munito']);
    const flags = await loadGatewayFlags(env, principal.userId);
    await expect(
      planRouteExecution({
        env,
        principal,
        featureFlags: flags,
        requestedModel: model,
        allowFallback: false,
        resolveUserCredentials: async () => credentials('munito'),
      }),
    ).rejects.toMatchObject({ status: 503, code: 'model_offline' });
    const url = 'https://cache.test/v54';
    const now = Date.now();
    await writeEdgeResponseCache(
      url,
      {
        bodyText: '{}',
        contentType: 'application/json',
        upstreamProvider: 'munito',
        modelServed: model,
        proofTier: 'T1-Audited',
        quotaSource: 'byok',
        promptTokens: 1,
        completionTokens: 1,
      },
      60,
      now,
    );
    expect(await readEdgeResponseCache(url, now, flags.killedProviders)).toBeNull();
    expect(await readEdgeResponseCache(url, now)).toMatchObject({ upstreamProvider: 'munito' });
  });

  it('excludes disabled providers from a chain and fails closed on a killed ZDR pool', async () => {
    const env = envWithFlags();
    const resolveUserCredentials = async () =>
      credentials('cloudflare-workers-ai', 'groq', 'orcarouter');
    sdk.jsonVariation.mockReturnValue(['groq']);
    const plan = await planRouteExecution({
      env,
      principal,
      allowFallback: true,
      resolveUserCredentials,
      requestedModel: 'qwen/qwen3.8-27b,google/gemma-4-26b-a4b-it:free:fast:zdr',
    });
    expect(plan.candidates.map((c) => c.route.provider)).toEqual([
      'cloudflare-workers-ai',
      'cloudflare-workers-ai',
    ]);
    sdk.jsonVariation.mockReturnValue(['cloudflare-workers-ai']);
    const fetchImpl = vi.fn();
    const app = createGatewayApp({ fetchImpl, resolveUserCredentials });
    const res = await app.request(
      '/v1/chat/completions',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: 'qwen/qwen3.8-27b:fast:zdr',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      { ...env, WIRESEAL_SELFHOST_API_KEY: headers.authorization.slice(7) },
    );
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ error: { code: 'zdr_route_unavailable' } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

async function fixture(...providers: UpstreamProviderId[]) {
  const kv = new MockKVNamespace();
  await seedApiKeyInKv(kv, headers.authorization.slice(7), { userId: principal.userId });
  const env = { ...envWithFlags(), GATEWAY_KV: kv };
  const fetchImpl = vi.fn();
  const resolveUserCredentials = vi.fn(async (userId: string) =>
    userId === principal.userId ? credentials(...providers) : credentials('zro'),
  );
  const app = createGatewayApp({ fetchImpl, resolveUserCredentials });
  const get = (slug: string) =>
    app.request('/v1/route/explain?model=' + encodeURIComponent(slug), { headers }, env);
  return { kv, env, app, get, fetchImpl, resolveUserCredentials };
}

it('matches a scoped key shorthand to its canonical model without expanding semantic aliases', async () => {
  const shorthand = 'deepseek/deepseek-v4.1';
  const plan = await planRouteExecution({
    env: createBaseTestEnv(),
    principal: { ...principal, allowedModels: [shorthand] },
    requestedModel: shorthand,
    allowFallback: false,
    resolveUserCredentials: async () => credentials('munito'),
  });
  expect(plan.targetModel.id).toBe(model);
  const allowed = (entry: string, id: string) =>
    isWiresealModelAllowedByPrincipal({ ...principal, allowedModels: [entry] }, getModelById(id)!);
  expect(allowed(shorthand, 'deepseek/deepseek-v4.1-flash-1017')).toBe(false);
  expect(allowed('deepseek/*', model)).toBe(true);
  expect(allowed('*', model)).toBe(true);
  expect(allowed('wireseal/auto', getAliasById('wireseal/auto')!.targetModelId)).toBe(false);
});

describe('provider kill switches in discovery', () => {
  it('bypasses the public /v1/models cache and marks disabled chat and media routes offline', async () => {
    const { app, env } = await fixture('munito');
    const cache = new MockEdgeCache();
    vi.stubGlobal('caches', { default: cache });
    const path = '/v1/models?include_media=true&include_offline=true';
    const { executionCtx, flushWaitUntil } = createMockExecutionContext();
    const unflagged = await app.request(
      path,
      {},
      { ...env, FEATUREFLIP_SERVER_KEY: ' ' },
      executionCtx,
    );
    await flushWaitUntil();
    expect(unflagged.headers.get('cache-control')).toContain('s-maxage=30');
    expect(cache.putCalls).toBe(1);

    sdk.jsonVariation.mockReturnValue(['munito', 'nvidia-nim']);
    const res = await app.request(path, {}, env, executionCtx);
    await flushWaitUntil();
    const { data } = (await res.json()) as { data: { id: string }[] };
    expect(data.find((entry) => entry.id === model)).toMatchObject({
      live_available: true,
      routes: expect.arrayContaining([
        expect.objectContaining({ provider: 'munito', live_available: false }),
        expect.objectContaining({ provider: 'tokenrouter', live_available: true }),
      ]),
    });
    expect(data.find((entry) => entry.id === 'black-forest-labs/flux-3-image-klein')).toMatchObject(
      {
        live_available: false,
        routes: [{ provider: 'nvidia-nim', live_available: false }],
      },
    );
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(cache.matchCalls).toBe(1);
    expect(cache.putCalls).toBe(1);

    const connected = await app.request('/v1/models?provider=munito', { headers }, env);
    expect(await connected.json()).toMatchObject({ data: [], total_live_models: 0 });
  });

  it('honors provider switches in MCP preflight, live models and the catalog resource', async () => {
    const { app, env } = await fixture('munito', 'tokenrouter');
    sdk.jsonVariation.mockReturnValue(['munito']);
    const res = await app.request(
      '/mcp',
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify([
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'wireseal_can_run', arguments: { model, require_zdr: false } },
          },
          {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: 'wireseal_list_live_models' },
          },
          {
            jsonrpc: '2.0',
            id: 3,
            method: 'resources/read',
            params: { uri: 'wireseal://catalog/models' },
          },
        ]),
      },
      env,
    );
    type Catalog = { models: { id: string; providers: string[] }[] };
    const [preflight, list, resource] = (await res.json()) as [
      { result: { structuredContent: unknown } },
      { result: { structuredContent: Catalog } },
      { result: { contents: [{ text: string }] } },
    ];
    expect(preflight.result.structuredContent).toMatchObject({
      eligible: true,
      eligibleProviders: expect.arrayContaining(['tokenrouter']),
    });
    expect(
      (preflight.result.structuredContent as { eligibleProviders: string[] }).eligibleProviders,
    ).not.toContain('munito');
    const listed = list.result.structuredContent.models.find((entry) => entry.id === model);
    expect(listed).toMatchObject({
      routes: expect.arrayContaining([
        { provider: 'munito', live_available: false },
        { provider: 'tokenrouter', live_available: true },
      ]),
    });
    const catalog = JSON.parse(resource.result.contents[0].text) as Catalog;
    const entry = catalog.models.find((entry) => entry.id === model);
    expect(entry?.providers).toContain('tokenrouter');
    expect(entry?.providers).not.toContain('munito');
  });
});

describe('GET and POST /v1/route/explain', () => {
  const munitoKeys = ['primary', 'backup'].map((keyLabel) => ({
    provider: 'munito' as const,
    keyLabel,
    apiKey: 'private-' + keyLabel,
    quotaSource: 'byok' as const,
  }));

  it('only skips a route once all its credentials are cooling down', async () => {
    const { env, get, resolveUserCredentials } = await fixture('munito');
    resolveUserCredentials.mockResolvedValue(munitoKeys);
    const coolDown = (keyLabel: string) =>
      setProviderCooldown(env, {
        userId: principal.userId,
        provider: 'munito',
        keyLabel,
        reason: 'upstream_429',
        durationSeconds: 30,
        nowMs: Date.now(),
      });
    const explain = async () =>
      (await (await get(model)).json()) as {
        eligibleCandidates: { provider: string }[];
        skippedCandidates: { provider: string; reason: string }[];
      };

    await coolDown('primary');
    const rescued = await explain();
    expect(rescued.eligibleCandidates).toMatchObject([{ provider: 'munito' }]);
    expect(rescued.skippedCandidates.some((r) => r.provider === 'munito')).toBe(false);

    await coolDown('backup');
    const exhausted = await explain();
    expect(exhausted.eligibleCandidates).toEqual([]);
    expect(exhausted.skippedCandidates.filter((r) => r.provider === 'munito')).toMatchObject([
      { reason: 'cooldown' },
    ]);
  });

  it('identifies each skipped model and reports disabled fallback routes once per model', async () => {
    const { app, env, resolveUserCredentials } = await fixture('munito');
    const fallback = 'deepseek/deepseek-v4.1-flash-1017';
    resolveUserCredentials.mockResolvedValue(munitoKeys);
    const res = await app.request(
      '/v1/route/explain',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: model + ',' + fallback,
          provider: { allow_fallbacks: false },
        }),
      },
      env,
    );
    const data = (await res.json()) as {
      skippedCandidates: { model: string; provider: string; reason: string }[];
    };
    expect(data).toMatchObject({ eligibleCandidates: [{ model, provider: 'munito' }] });
    expect(data.skippedCandidates.filter((c) => c.reason === 'fallbacks_disabled')).toMatchObject([
      { model: fallback, provider: 'munito' },
    ]);
    expect(data.skippedCandidates.filter((c) => c.provider === 'modelscope')).toMatchObject([
      { model },
      { model: fallback },
    ]);
  });

  it('requires chat authentication, inference scope and model access before inspecting credentials', async () => {
    const { app, env, kv, resolveUserCredentials } = await fixture('munito');
    const path = '/v1/route/explain?model=' + model;
    expect((await app.request(path, {}, env)).status).toBe(401);
    expect((await app.request(path, { method: 'POST' }, env)).status).toBe(401);
    const raw = 'wsl_live_test_readonly_scope';
    const record = await seedApiKeyInKv(kv, raw);
    kv.seed('apikey:sha256:' + (await sha256Hex(raw)), { ...record, oauthScopes: ['mcp:read'] });
    expect((await app.request(path, { headers: { 'x-api-key': raw } }, env)).status).toBe(403);
    const scoped = 'wsl_live_test_denied_model';
    await seedApiKeyInKv(kv, scoped, { allowedModels: ['qwen/qwen3.8-27b'] });
    expect((await app.request(path, { headers: { 'x-api-key': scoped } }, env)).status).toBe(403);
    expect(resolveUserCredentials).not.toHaveBeenCalled();
  });

  it('checks the self-host key, honors a disabled endpoint and rejects malformed input', async () => {
    const { app, env, get, resolveUserCredentials } = await fixture('munito');
    const self = { ...env, WIRESEAL_SELFHOST_API_KEY: 'test-self-host-key' };
    const path = '/v1/route/explain?model=' + model;
    expect((await app.request(path, { headers }, self)).status).toBe(401);
    expect(
      (await app.request(path, { headers: { 'x-api-key': self.WIRESEAL_SELFHOST_API_KEY } }, self))
        .status,
    ).toBe(200);
    expect(resolveUserCredentials).toHaveBeenCalledWith('selfhost');
    expect((await get('')).status).toBe(400);
    expect((await get('unknown')).status).toBe(404);
    expect((await app.request(path, { method: 'POST', headers, body: '{' }, env)).status).toBe(400);
    sdk.boolVariation.mockImplementation((key) => key !== 'gateway-route-explain-enabled');
    expect((await get(model)).status).toBe(503);
    expect((await app.request(path, { method: 'POST', headers, body: '{}' }, env)).status).toBe(
      503,
    );
    expect(resolveUserCredentials).toHaveBeenCalledTimes(1);
  });

  it('returns only safe ordered fields, with the same modifiers, flags and provider order as chat', async () => {
    const { app, env, fetchImpl, resolveUserCredentials } = await fixture(
      'munito',
      'tokenrouter',
      'orcarouter',
    );
    const requestedModel = 'deepseek/deepseek-v4.1:fast:cache:redact:compact:online';
    const { executionCtx } = createMockExecutionContext();
    const res = await app.request(
      '/v1/route/explain',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: requestedModel,
          provider: { order: ['tokenrouter', 'munito'], ignore: ['orcarouter'] },
          messages: [{ role: 'user', content: 'private-input' }],
        }),
      },
      env,
      executionCtx,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const body = await res.text();
    expect(body).not.toMatch(/private-|apiKey|keyLabel|wsl_live/);
    const data = JSON.parse(body);
    expect(data.requestedModel).toBe(requestedModel);
    expect(data.modifiers).toEqual({
      zdr: false,
      cache: true,
      fast: true,
      redact: true,
      compact: true,
      online: true,
      neverStop: false,
    });
    expect(data.eligibleCandidates).toMatchObject([
      {
        provider: 'tokenrouter',
        model,
        upstreamModel: 'deepseek/deepseek-v4.1-flash-1214-free',
        tier: 'T1-Audited',
        privacyPolicy: 'upstream-logs-no-train',
        healthState: 'unknown',
        estimatedTtftMs: null,
        hedgeEligible: true,
      },
      { provider: 'munito', privacyPolicy: 'upstream-logs-no-train', hedgeEligible: true },
    ]);
    expect(data.skippedCandidates).toContainEqual(
      expect.objectContaining({ provider: 'orcarouter', reason: 'provider_filtered' }),
    );
    expect(data.hedgeDelayMs).toBe(2200);
    expect(sdk.load).toHaveBeenCalledWith(executionCtx);
    expect(resolveUserCredentials).toHaveBeenCalledExactlyOnceWith(principal.userId);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('previews Never-Stop with a disabled rollout and only reads cooldowns', async () => {
    const { app, env, fetchImpl } = await fixture('munito', 'tokenrouter');
    sdk.boolVariation.mockImplementation((key) => key !== 'gateway-never-stop-fast-enabled');
    const getActiveCooldowns = vi.fn(async () => []);
    const acquireWithCooldowns = vi.fn();
    const network = vi.fn();
    vi.stubGlobal('fetch', network);
    const res = await app.request(
      '/v1/route/explain?model=wireseal/never-stop:fast',
      {
        headers: { ...headers, 'X-Wireseal-Cache': 'true' },
      },
      {
        ...env,
        QUOTA_DO: {
          idFromName: () => 'quota',
          get: () => ({ getActiveCooldowns, acquireWithCooldowns, fetch: network }),
        },
      },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { eligibleCandidates: { hedgeEligible: boolean }[] };
    expect(body).toMatchObject({
      modifiers: { fast: true, neverStop: true, cache: true },
      featureFlagState: { hedgingEnabled: false },
    });
    expect(body.eligibleCandidates.length).toBeGreaterThan(1);
    expect(body.eligibleCandidates.some((c) => c.hedgeEligible)).toBe(false);
    expect(getActiveCooldowns).toHaveBeenCalledOnce();
    expect(acquireWithCooldowns).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  it('preserves 429 when the only surviving ZDR pool is cooling down', async () => {
    const { env, get, fetchImpl } = await fixture('cloudflare-workers-ai', 'groq');
    await setProviderCooldown(env, {
      userId: principal.userId,
      provider: 'cloudflare-workers-ai',
      keyLabel: 'private-label',
      reason: 'upstream_429',
      durationSeconds: 30,
      nowMs: Date.now(),
    });
    const res = await get('qwen/qwen3.8-27b:zdr:fast');
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({
      eligibleCandidates: [],
      skippedCandidates: expect.arrayContaining([
        expect.objectContaining({ provider: 'groq', reason: 'zdr_excluded' }),
        expect.objectContaining({ provider: 'cloudflare-workers-ai', reason: 'cooldown' }),
      ]),
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('accounts for cooldowns, health, outages, missing credentials, opt-in and model-specific switches', async () => {
    const { kv, env, get, fetchImpl } = await fixture(
      'munito',
      'tokenrouter',
      'dl-new',
      'tokenharbor',
      'zro',
    );
    const nowMs = Date.now();
    const lastCheckedAt = new Date(nowMs).toISOString();
    const health = { consecutivePasses: 0, consecutiveFailures: 3, lastCheckedAt };
    const target = getModelById(model)!;
    const routes = Object.fromEntries(
      target.routes.slice(0, 2).map(({ provider, upstreamModelId }) => {
        const routeKey = provider + ':' + upstreamModelId;
        return [
          routeKey,
          {
            ...health,
            routeKey,
            state: provider === 'munito' ? 'healthy' : 'pruned',
            checkSource: 'passive-gateway',
            lastLatencyMs: 1800,
          },
        ];
      }),
    );
    kv.seed(KV_MODELS_HEALTH_KEY, {
      version: 1,
      updatedAt: lastCheckedAt,
      probesExecuted: 1,
      models: {
        [model]: {
          ...health,
          modelId: model,
          state: 'healthy',
          healthyRoutes: 1,
          totalRoutes: 2,
          routes,
        },
      },
    });
    kv.seed(KV_PROVIDER_OUTAGES_KEY, {
      version: 1,
      providers: { zro: { reason: 'offline', detectedAtMs: nowMs, expiresAtMs: nowMs + 60_000 } },
    });
    await setProviderCooldown(env, {
      userId: principal.userId,
      provider: 'dl-new',
      keyLabel: 'private-label',
      reason: 'upstream_429',
      durationSeconds: 30,
      nowMs,
    });
    sdk.jsonVariation.mockReturnValue(['tokenharbor', 'groq']);
    const res = await get(model + ':fast');
    const data = (await res.json()) as {
      skippedCandidates: { provider: string; reason: string }[];
    };
    expect(data).toMatchObject({
      featureFlagState: {
        killSwitchedProviders: ['tokenharbor'],
        killSwitchedProviderCount: 1,
        hedgingEnabled: true,
      },
      eligibleCandidates: [
        { provider: 'munito', healthState: 'healthy', estimatedTtftMs: 1800, hedgeEligible: false },
      ],
    });
    const reasons = Object.fromEntries(data.skippedCandidates.map((x) => [x.provider, x.reason]));
    expect(reasons).toMatchObject({
      tokenrouter: 'health_pruned',
      orcarouter: 'missing_byok_key',
      'dl-new': 'cooldown',
      tokenharbor: 'killed_by_flag',
      zro: 'available_false',
      'amd-token-factory': 'opt_in_required',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('explains filtered, fallback-disabled and quarantined routes, including an empty fail-closed plan', async () => {
    const { env, app, kv, get, fetchImpl } = await fixture('munito', 'tokenrouter', 'orcarouter');
    const res = await app.request(
      '/v1/route/explain',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: model + ':fast',
          provider: { only: ['munito', 'tokenrouter'], allow_fallbacks: false },
        }),
      },
      env,
    );
    expect(await res.json()).toMatchObject({
      eligibleCandidates: [{ provider: 'munito', hedgeEligible: false }],
      skippedCandidates: expect.arrayContaining([
        expect.objectContaining({ provider: 'tokenrouter', reason: 'fallbacks_disabled' }),
        expect.objectContaining({ provider: 'orcarouter', reason: 'provider_filtered' }),
      ]),
    });
    resetModelStatusCacheForTests();
    const trustScore = computeTrustScore({
      proofTier: 'T1-Audited',
      passRate7d: 0.4,
      toolCallF1: 0.5,
      needleRecallScore: 0.5,
      zeroSilentFallbackClean: true,
      stalenessMinutes: 5,
      merkleLogConsistent: true,
      latestProbeFailed: true,
      quarantined: true,
    });
    kv.seed(KV_MODELS_STATUS_KEY, {
      [model]: {
        modelId: model,
        proofTier: 'T1-Audited',
        status: 'quarantined',
        trustScore,
        lastProbedAt: new Date().toISOString(),
        passRate24h: 0,
        passRate7d: 0.4,
        consecutiveFailures: 2,
        quarantinedProviders: ['munito'],
        medianTtftMs: null,
        medianTokensPerSec: null,
      },
    });
    const pinned = await app.request('/v1/route/explain', {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, provider: { only: ['munito'] } }),
    }, env);
    expect(pinned.status).toBe(200);
    expect(await pinned.json()).toMatchObject({
      error: { status: 503, code: 'route_quarantined' },
      eligibleCandidates: [],
      skippedCandidates: expect.arrayContaining([
        expect.objectContaining({ provider: 'munito', reason: 'quarantined' }),
      ]),
    });
    const zdrModel = 'qwen/qwen3.8-27b';
    resetModelStatusCacheForTests();
    const { kv: cfKv, get: getCf, fetchImpl: cfFetch } = await fixture('cloudflare-workers-ai', 'groq');
    cfKv.seed(KV_MODELS_STATUS_KEY, {
      [zdrModel]: {
        modelId: zdrModel,
        proofTier: 'T1-Audited',
        status: 'quarantined',
        trustScore,
        lastProbedAt: new Date().toISOString(),
        passRate24h: 0,
        passRate7d: 0.4,
        consecutiveFailures: 2,
        quarantinedProviders: ['cloudflare-workers-ai'],
        medianTtftMs: null,
        medianTokensPerSec: null,
      },
    });
    const offline = await getCf(zdrModel + ':zdr');
    expect(offline.status).toBe(503);
    expect(await offline.json()).toMatchObject({
      eligibleCandidates: [],
      skippedCandidates: expect.arrayContaining([
        expect.objectContaining({ provider: 'cloudflare-workers-ai', reason: 'quarantined' }),
        expect.objectContaining({ provider: 'groq', reason: 'zdr_excluded' }),
      ]),
    });
    expect(cfFetch).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
