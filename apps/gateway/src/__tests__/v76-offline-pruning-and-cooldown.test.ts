// SPDX-License-Identifier: AGPL-3.0-only
import { getModelById, WIRESEAL_HEADERS } from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import {
  CATALOG_SYNC_TTL_MS,
  detectExplicitCatalogOutage,
  fetchLiveMultiProviderCatalogSync,
  isExplicitEmptyModelList,
  isExplicitMaintenanceUpstreamError,
  isModelLiveAvailable,
  isProviderOfflineInCatalogOrOutages,
  isRouteLiveAvailable,
  KV_CATALOG_LIVE_KEY,
  KV_PROVIDER_OUTAGES_KEY,
  OPENROUTER_MODELS_API_URL,
  PROVIDER_OUTAGE_TTL_MS,
  readActiveProviderOutages,
  recordProviderMaintenanceOutage,
  resetCatalogSyncCacheForTests,
  type ConsolidatedCatalogCacheV2,
} from '../lib/catalog-sync.js';
import {
  COARENA_MODELS_API_URL,
  NVIDIA_NIM_MODELS_API_URL,
  RUNCRATE_MODELS_API_URL,
} from './catalog-fixtures.js';
import {
  resetFallbackQuotaLimiterForTests,
  setProviderCooldown,
} from '../lib/quota-do.js';
import { resetModelStatusCacheForTests } from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

function makeOpenAiOk(model: string, content: string): Response {
  return new Response(
    JSON.stringify({
      id: `chatcmpl_${Date.now()}`,
      object: 'chat.completion',
      created: 1798000000,
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'x-request-id': `req_${model}` },
    },
  );
}

describe('V7.6 Real-Time Offline / Maintenance Provider Detection, Auto-Pruning & :never-stop Fallback Cooldown', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetModelStatusCacheForTests();
    resetSigningKeyCacheForTests();
  });

  it('detects explicit catalog outages, empty lists, and maintenance upstream errors with zero false positives', () => {
    // Explicit outage headers & statuses
    expect(
      detectExplicitCatalogOutage(
        new Response('{"object":"list","data":[]}', {
          status: 200,
          headers: { 'X-CoArena-Model-Api': 'switched-off' },
        }),
      ),
    ).toBe('maintenance');
    expect(
      detectExplicitCatalogOutage(
        new Response('{}', { status: 200, headers: { 'x-coarena-model-api': 'MAINTENANCE' } }),
      ),
    ).toBe('maintenance');
    expect(detectExplicitCatalogOutage(new Response('busy', { status: 503 }))).toBe('http-503');
    expect(detectExplicitCatalogOutage(new Response('gone', { status: 410 }))).toBe('http-410');

    // Zero false positives on auth-gated, rate-limited, missing, redirect, or generic 500/502 responses
    for (const status of [200, 302, 401, 403, 404, 429, 500, 502]) {
      expect(detectExplicitCatalogOutage(new Response('x', { status }))).toBeNull();
    }

    // Explicit empty model list detection
    expect(isExplicitEmptyModelList([])).toBe(true);
    expect(isExplicitEmptyModelList({ object: 'list', data: [] })).toBe(true);
    expect(isExplicitEmptyModelList({ data: [{ id: 'paid/model', pricing: { prompt: '0.01' } }] })).toBe(false);
    expect(isExplicitEmptyModelList({ models: [] })).toBe(false);
    expect(isExplicitEmptyModelList(null)).toBe(false);

    // Passive maintenance / gone upstream error detection
    expect(isExplicitMaintenanceUpstreamError(503, 'maintenance_mode')).toBe('maintenance');
    expect(isExplicitMaintenanceUpstreamError(503, 'CoArena is in maintenance mode.')).toBe('maintenance');
    expect(isExplicitMaintenanceUpstreamError(502, 'Service disabled until further notice')).toBe('maintenance');
    expect(isExplicitMaintenanceUpstreamError(503, 'Upstream unavailable', 'maintenance_mode')).toBe('maintenance');
    expect(isExplicitMaintenanceUpstreamError(410, 'Endpoint permanently removed')).toBe('gone');
    // Non-maintenance 503 / 429 must NOT trip outage circuit breaker
    expect(isExplicitMaintenanceUpstreamError(503, 'Temporary upstream overload')).toBeNull();
    expect(isExplicitMaintenanceUpstreamError(429, 'maintenance_mode')).toBeNull();
    expect(isExplicitMaintenanceUpstreamError(401, 'Invalid API key')).toBeNull();
  });

  it('marks CoArena x-coarena-model-api: switched-off + empty data as provider-offline, hides exclusive models from /v1/models by default (visible with ?include_offline=true), and auto-restores when CoArena recovers', async () => {
    const kv = new MockKVNamespace();
    let nowMs = Date.parse('2026-12-25T09:00:00.000Z');
    let coarenaOnline = false;
    const seenRedirects = new Set<string | undefined>();

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      seenRedirects.add(init?.redirect);

      if (url === COARENA_MODELS_API_URL) {
        if (!coarenaOnline) {
          return new Response(JSON.stringify({ object: 'list', data: [] }), {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'x-coarena-model-api': 'switched-off',
            },
          });
        }
        return new Response(
          JSON.stringify({
            object: 'list',
            data: [
              { id: 'gpt-6-2-sol' },
              { id: 'gpt-6-1-sol' },
              { id: 'gpt-6-1-terra' },
              { id: 'gpt-6-luna' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === NVIDIA_NIM_MODELS_API_URL) {
        return new Response('maintenance', { status: 503 });
      }

      // Auth-gated / unmocked providers stay fallback-catalog
      return new Response('Unauthorized', { status: 401 });
    };

    const env = createBaseTestEnv({ GATEWAY_KV: kv });

    // Seed a passive outage for CoArena at t0 + 5m so it is still unexpired (~5m left) when SWR refreshes at t0 + 10m + 1s
    await recordProviderMaintenanceOutage(env, 'coarena', 'maintenance', nowMs + 5 * 60 * 1000);
    expect(await kv.get(KV_PROVIDER_OUTAGES_KEY, 'json')).toBeTruthy();

    const app = createGatewayApp({
      fetchImpl: mockFetch,
      now: () => nowMs,
    });

    // 1. Default GET /v1/models prunes CoArena models while CoArena is switched off
    const ctx1 = createMockExecutionContext();
    const res1 = await app.request('http://api.wireseal.dev/v1/models', {}, env, ctx1.executionCtx);
    await ctx1.flushWaitUntil();

    expect(res1.status).toBe(200);
    expect(seenRedirects.has('manual')).toBe(true);
    expect(seenRedirects.has('error')).toBe(false);

    const body1 = (await res1.json()) as {
      catalog_sync: {
        providers: Record<
          string,
          { source: string; live_count: number; offline_reason?: string | null }
        >;
      };
      data: Array<{ id: string; live_available?: boolean }>;
    };

    expect(body1.catalog_sync.providers['coarena']?.source).toBe('provider-offline');
    expect(body1.catalog_sync.providers['coarena']?.live_count).toBe(0);
    expect(body1.catalog_sync.providers['coarena']?.offline_reason).toBe('maintenance');
    expect(body1.catalog_sync.providers['nvidia-nim']?.source).toBe('provider-offline');
    expect(body1.catalog_sync.providers['nvidia-nim']?.offline_reason).toBe('http-503');
    expect(body1.catalog_sync.providers['openrouter']?.source).toBe('fallback-catalog');

    // Exclusive CoArena models are pruned by default, while multi-pool gpt-6-luna stays live via Malibu!
    expect(body1.data.find((m) => m.id === 'openai/gpt-6.2-sol')).toBeUndefined();
    expect(body1.data.find((m) => m.id === 'openai/gpt-6.1-sol')).toBeUndefined();
    expect(body1.data.find((m) => m.id === 'openai/gpt-6.1-terra')).toBeUndefined();
    expect(body1.data.find((m) => m.id === 'openai/gpt-6-luna')).toBeDefined();

    // Persisted catalog:live:v2 preserves provider-offline even on cold isolate KV read!
    const storedV2 = await kv.get<ConsolidatedCatalogCacheV2>(KV_CATALOG_LIVE_KEY, 'json');
    expect(storedV2?.providers.coarena?.source).toBe('provider-offline');
    expect(storedV2?.providers.coarena?.reason).toBe('maintenance');

    resetCatalogSyncCacheForTests();
    const kvSync = await fetchLiveMultiProviderCatalogSync({
      env,
      fetchImpl: async () => {
        throw new Error('should hit KV cache without network');
      },
      nowMs: nowMs + 10_000,
    });
    expect(kvSync.providers.coarena.source).toBe('provider-offline');
    expect(kvSync.providers.coarena.reason).toBe('maintenance');
    expect(isProviderOfflineInCatalogOrOutages('coarena', kvSync)).toBe(true);

    // Memory-cache hit MUST ALSO preserve 'provider-offline' (never overwritten with 'memory-cache'!)
    const memSync = await fetchLiveMultiProviderCatalogSync({
      env,
      fetchImpl: async () => {
        throw new Error('should hit memory cache without network');
      },
      nowMs: nowMs + 20_000,
    });
    expect(memSync.providers.coarena.source).toBe('provider-offline');

    // 2. ?include_offline=true exposes openai/gpt-6.2-sol with live_available: false
    const resOffline = await app.request(
      'http://api.wireseal.dev/v1/models?include_offline=true',
      {},
      env,
    );
    expect(resOffline.status).toBe(200);
    const bodyOffline = (await resOffline.json()) as {
      data: Array<{
        id: string;
        liveAvailable?: boolean;
        live_available?: boolean;
        routes?: Array<{ provider: string; live_available: boolean }>;
      }>;
    };
    const solOffline = bodyOffline.data.find((m) => m.id === 'openai/gpt-6.2-sol');
    expect(solOffline).toBeDefined();
    expect(solOffline?.liveAvailable).toBe(false);
    expect(solOffline?.live_available).toBe(false);
    expect(solOffline?.routes?.[0]?.live_available).toBe(false);

    // 3. Media models whose sole provider (nvidia-nim) is offline are hidden unless ?include_offline=true
    const mediaDefaultRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_media=true',
      {},
      env,
    );
    const mediaDefaultBody = (await mediaDefaultRes.json()) as {
      data: Array<{ id: string; is_media?: boolean; live_available?: boolean }>;
    };
    expect(mediaDefaultBody.data.find((m) => m.id === 'black-forest-labs/flux-3-image-klein')).toBeUndefined();

    const mediaAllRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_media=true&include_offline=true',
      {},
      env,
    );
    const mediaAllBody = (await mediaAllRes.json()) as {
      data: Array<{ id: string; is_media?: boolean; live_available?: boolean }>;
    };
    const fluxMedia = mediaAllBody.data.find((m) => m.id === 'black-forest-labs/flux-3-image-klein');
    expect(fluxMedia).toBeDefined();
    expect(fluxMedia?.live_available).toBe(false);

    // 4. Auto-heal: CoArena comes back online after TTL expires -> live again & provider:outage:v1 cleared!
    coarenaOnline = true;
    nowMs += CATALOG_SYNC_TTL_MS + 1_000;

    // Trigger SWR background refresh on first stale request, then wait for background refresh to complete
    const ctxHeal = createMockExecutionContext();
    await app.request('http://api.wireseal.dev/v1/models', {}, env, ctxHeal.executionCtx);
    await ctxHeal.flushWaitUntil();

    // Passive outage key for CoArena must have been cleared by live recovery!
    const outagesAfterHeal = await readActiveProviderOutages(env, nowMs + 1_000);
    expect(outagesAfterHeal.has('coarena')).toBe(false);
    expect(await kv.get(KV_PROVIDER_OUTAGES_KEY, 'json')).toBeNull();

    const resHealed = await app.request('http://api.wireseal.dev/v1/models', {}, env);
    expect(resHealed.status).toBe(200);
    const bodyHealed = (await resHealed.json()) as {
      catalog_sync: { providers: Record<string, { source: string; live_count: number }> };
      data: Array<{ id: string; live_available?: boolean }>;
    };
    expect(bodyHealed.catalog_sync.providers['coarena']?.live_count).toBe(4);
    const solRestored = bodyHealed.data.find((m) => m.id === 'openai/gpt-6.2-sol');
    expect(solRestored).toBeDefined();
    expect(solRestored?.live_available).toBe(true);
  });

  it('keeps multi-provider models LIVE on healthy routes when 1 provider is offline, and distinguishes paid-only catalogs from unreachable providers', async () => {
    const kv = new MockKVNamespace();
    const nowMs = Date.parse('2026-12-25T09:10:00.000Z');

    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      if (url === RUNCRATE_MODELS_API_URL) {
        // Explicit empty model list on RunCrate -> provider-offline (empty-catalog)
        return new Response(JSON.stringify({ object: 'list', data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === OPENROUTER_MODELS_API_URL) {
        // OpenRouter serves z-ai/glm-5.3:free live
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'z-ai/glm-5.3:free',
                pricing: { prompt: '0', completion: '0' },
                architecture: { output_modalities: ['text'] },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === COARENA_MODELS_API_URL) {
        // A paid-only list is authoritative even when zero free IDs remain.
        return new Response(
          JSON.stringify({
            data: [{ id: 'paid/only-model', pricing: { prompt: '0.01', completion: '0.02' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Rate limited', { status: 429 });
    };

    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const sync = await fetchLiveMultiProviderCatalogSync({ env, fetchImpl: mockFetch, nowMs });

    expect(sync.providers.runcrate.source).toBe('provider-offline');
    expect(sync.providers.runcrate.reason).toBe('empty-catalog');
    expect(sync.providers.openrouter.source).toBe('live-fetch');
    expect(sync.providers.coarena.source).toBe('live-fetch');
    expect(sync.providers.coarena.ids.size).toBe(0);
    expect(isModelLiveAvailable(getModelById('openai/gpt-6.2-sol')!, sync)).toBe(false);
    expect(sync.providers.vaaya.source).toBe('fallback-catalog');

    const glm53 = getModelById('z-ai/glm-5.3:free')!;
    const orRoute = glm53.routes.find((r) => r.provider === 'openrouter')!;
    const runcrateRoute = glm53.routes.find((r) => r.provider === 'runcrate')!;

    expect(isRouteLiveAvailable(orRoute, sync)).toBe(true);
    expect(isRouteLiveAvailable(runcrateRoute, sync)).toBe(false);
    expect(isModelLiveAvailable(glm53, sync)).toBe(true);

    // Verify GET /v1/models keeps z-ai/glm-5.3:free visible with per-route live flags accurate
    const app = createGatewayApp({ fetchImpl: mockFetch, now: () => nowMs });
    const res = await app.request('http://api.wireseal.dev/v1/models', {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: Array<{
        id: string;
        live_available?: boolean;
        routes?: Array<{ provider: string; live_available: boolean }>;
      }>;
    };
    const glmEntry = body.data.find((m) => m.id === 'z-ai/glm-5.3:free');
    expect(glmEntry).toBeDefined();
    expect(glmEntry?.live_available).toBe(true);
    expect(glmEntry?.routes?.find((r) => r.provider === 'openrouter')?.live_available).toBe(true);
    expect(glmEntry?.routes?.find((r) => r.provider === 'runcrate')?.live_available).toBe(false);
  });

  it('records passive 503 maintenance_mode in provider:outage:v1, enriches error summary, deduplicates writes, and skips provider pre-flight on next request', async () => {
    const kv = new MockKVNamespace();
    const apiKey = 'wsl_live_v76_passive_outage_1';
    await seedApiKeyInKv(kv, apiKey, { userId: 'user_v76_outage_1' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let nowMs = Date.parse('2026-12-25T09:20:00.000Z');
    let coarenaCalls = 0;
    let groqShould429 = true;

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('coarena.ai/api/v1/chat/completions')) {
        coarenaCalls++;
        return new Response(
          JSON.stringify({
            error: 'maintenance_mode',
            message: 'CoArena is in maintenance mode.',
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (new URL(url).hostname === 'api.groq.com') {
        if (groqShould429) {
          return new Response(
            JSON.stringify({ error: { message: 'Groq rate limit exceeded' } }),
            {
              status: 429,
              headers: { 'Content-Type': 'application/json', 'Retry-After': '30' },
            },
          );
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
        return makeOpenAiOk(body.model, 'Recovered on Groq fallback');
      }
      if (url.includes('openrouter.ai/api/v1/chat/completions')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
        return makeOpenAiOk(body.model, 'Skipped offline CoArena straight to OpenRouter');
      }
      // /models endpoints return 404 (fallback-catalog) so outage detection comes strictly from passive 503!
      return new Response('Not Found', { status: 404 });
    };

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const app = createGatewayApp({
      now: () => nowMs,
      fetchImpl: mockFetch,
      sleepImpl: async () => {},
      resolveUserCredentials: async () => [
        {
          provider: 'coarena',
          apiKey: 'coarena_secret_token_never_leak',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
        {
          provider: 'groq',
          apiKey: 'gsk_v76_groq_secret',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
      ],
    });

    // 1. First request hits CoArena (503 maintenance_mode) and fails over to Groq (429)
    const ctx1 = createMockExecutionContext();
    const res1 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'openai/gpt-6.2-sol:never-stop',
          messages: [{ role: 'user', content: 'Hello maintenance test' }],
        }),
      },
      env,
      ctx1.executionCtx,
    );
    await ctx1.flushWaitUntil();

    expect(res1.status).toBe(429);
    expect(coarenaCalls).toBe(1);
    const err1 = (await res1.json()) as { error: { message: string } };
    expect(err1.error.message).toContain('coarena (503: maintenance)');
    expect(err1.error.message).toContain('groq (429)');
    expect(err1.error.message).not.toContain('coarena_secret_token_never_leak');

    // Verify provider:outage:v1 was persisted with 10-minute TTL
    const outageKv = await kv.get<{
      version: number;
      providers: Record<string, { reason: string; detectedAtMs: number; expiresAtMs: number }>;
    }>(KV_PROVIDER_OUTAGES_KEY, 'json');
    expect(outageKv?.providers.coarena?.reason).toBe('maintenance');
    expect(outageKv?.providers.coarena?.expiresAtMs).toBe(nowMs + PROVIDER_OUTAGE_TTL_MS);

    // Verify deduplication skips redundant KV writes when >2 min remains
    const putsBeforeDedup = kv.putCount;
    await recordProviderMaintenanceOutage(env, 'coarena', 'maintenance', nowMs + 60_000);
    expect(kv.putCount).toBe(putsBeforeDedup);

    // 2. GET /v1/models immediately hides CoArena exclusive models via activeOutages
    const modelsHiddenRes = await app.request('http://api.wireseal.dev/v1/models', {}, env);
    expect(modelsHiddenRes.status).toBe(200);
    const modelsHiddenBody = (await modelsHiddenRes.json()) as { data: Array<{ id: string }> };
    expect(modelsHiddenBody.data.find((m) => m.id === 'openai/gpt-6.2-sol')).toBeUndefined();

    // 3. Subsequent pinned request for openai/gpt-6.2-sol skips CoArena pre-flight (0 upstream calls!) -> 503 model_offline
    nowMs += 5_000;
    const resPinned = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'openai/gpt-6.2-sol',
          messages: [{ role: 'user', content: 'Should skip offline coarena' }],
        }),
      },
      env,
    );
    expect(resPinned.status).toBe(503);
    const pinnedBody = (await resPinned.json()) as { error: { code: string } };
    expect(pinnedBody.error.code).toBe('model_offline');
    expect(coarenaCalls).toBe(1); // ZERO extra network calls to offline CoArena!

    // 4. Subsequent :never-stop request once Groq cooldown clears skips CoArena pre-flight and succeeds on Groq!
    groqShould429 = false;
    nowMs += 45_000; // Past Groq 30s 429 cooldown, still inside CoArena 10-min outage
    const resSkip = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'openai/gpt-6.2-sol:never-stop',
          messages: [{ role: 'user', content: 'Skip offline coarena seamlessly' }],
        }),
      },
      env,
    );
    expect(resSkip.status).toBe(200);
    expect(resSkip.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('groq');
    expect(coarenaCalls).toBe(1); // CoArena was NEVER touched again!
  });

  it('fixes :never-stop fallback cooldown bug: unconnected primary + 429-cooled fallback returns honest 429 instead of false 401 user_credential_required', async () => {
    const kv = new MockKVNamespace();
    const apiKey = 'wsl_live_v76_never_stop_cooldown_1';
    const userId = 'user_v76_ns_cd_1';
    await seedApiKeyInKv(kv, apiKey, { userId });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let nowMs = Date.parse('2026-12-25T09:30:00.000Z');
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // Put the user's ONLY connected fallback provider (groq) into 30s 429 cooldown
    await setProviderCooldown(env, {
      userId,
      provider: 'groq',
      keyLabel: 'default',
      durationSeconds: 30,
      reason: 'upstream_429',
      nowMs,
    });

    let upstreamCalls = 0;
    const appWithGroq = createGatewayApp({
      now: () => nowMs,
      sleepImpl: async (ms) => { nowMs += ms; },
      fetchImpl: async (_input, init) => {
        upstreamCalls++;
        const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
        return makeOpenAiOk(body.model, 'Micro-queued fallback reply');
      },
      resolveUserCredentials: async () => [
        // Note: User has NO CoArena key, ONLY Groq!
        {
          provider: 'groq',
          apiKey: 'gsk_v76_cooled_fallback',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
      ],
    });

    // 1. Primary (CoArena) is unconnected, fallback (Groq) is in 30s 429 cooldown -> MUST return honest 429 (NOT 401!)
    const res429 = await appWithGroq.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'openai/gpt-6.2-sol:never-stop',
          messages: [{ role: 'user', content: 'Hello fallback cooldown check' }],
        }),
      },
      env,
    );

    expect(res429.status).toBe(429);
    expect(res429.headers.get('retry-after')).toBe('30');
    const body429 = (await res429.json()) as { error: { code: string; message: string } };
    expect(body429.error.code).toBe('all_provider_routes_rate_limited');
    expect(body429.error.message).toContain('Retry after 30s');
    expect(upstreamCalls).toBe(0);

    // 2. Once only 2s remain on Groq's cooldown (<= 4s), :never-stop micro-queues once and succeeds 200!
    nowMs += 28_000;

    const resQueued = await appWithGroq.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'openai/gpt-6.2-sol:never-stop',
          messages: [{ role: 'user', content: 'Hello micro-queued fallback' }],
        }),
      },
      env,
    );
    expect(resQueued.status).toBe(200);
    expect(resQueued.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('groq');
    expect(Number(resQueued.headers.get(WIRESEAL_HEADERS.QUEUED_MS))).toBeGreaterThanOrEqual(2000);
    expect(upstreamCalls).toBe(1);

    // 3. When user truly has ZERO connected providers, :never-stop still honestly returns 401 user_credential_required
    const appNoKeys = createGatewayApp({
      now: () => nowMs,
      resolveUserCredentials: async () => [],
    });
    const res401 = await appNoKeys.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'openai/gpt-6.2-sol:never-stop',
          messages: [{ role: 'user', content: 'No keys connected at all' }],
        }),
      },
      env,
    );
    expect(res401.status).toBe(401);
    const body401 = (await res401.json()) as { error: { code: string } };
    expect(body401.error.code).toBe('user_credential_required');
  });
});
