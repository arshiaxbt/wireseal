// SPDX-License-Identifier: AGPL-3.0-only
import {
  estimateListPriceSavingsUsd,
  WIRESEAL_HEADERS,
  type WiresealReceipt,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DurableObjectNamespaceLike } from '../env.js';
import { createGatewayApp } from '../index.js';
import {
  DEFAULT_BYOK_USER_RPM,
  QuotaCoordinatorDO,
  resetFallbackQuotaLimiterForTests,
  type UserDailyTelemetry,
} from '../lib/quota-do.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import { resetModelStatusCacheForTests } from '../lib/router.js';
import { resetStatusRouteCacheForTests } from '../routes/status.js';
import { resetCatalogSyncCacheForTests } from '../lib/catalog-sync.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createSqliteDoState,
  createTestSigningEnv,
  MockAnalyticsEngine,
  MockKVNamespace,
  seedApiKeyInKv,
  SqliteD1Database,
} from './helpers.js';

function createShardedDoNamespace(envRef: { current: ReturnType<typeof createBaseTestEnv> }): {
  readonly namespace: DurableObjectNamespaceLike;
  readonly shardNames: string[];
  readonly instances: Map<string, QuotaCoordinatorDO>;
} {
  const shardNames: string[] = [];
  const instances = new Map<string, QuotaCoordinatorDO>();
  const namespace: DurableObjectNamespaceLike = {
    idFromName(name: string) {
      shardNames.push(name);
      return name;
    },
    get(id: unknown) {
      const name = String(id);
      let inst = instances.get(name);
      if (!inst) {
        const { state } = createSqliteDoState();
        inst = new QuotaCoordinatorDO(state, envRef.current);
        instances.set(name, inst);
      }
      return inst;
    },
  };
  return { namespace, shardNames, instances };
}

describe('V3.0 Per-User Sharded QuotaCoordinatorDO, Unthrottled 1M/4M BYOK, OmniRoute Multi-Key & Account Telemetry', () => {
  beforeEach(() => {
    resetFallbackQuotaLimiterForTests();
    resetSigningKeyCacheForTests();
    resetCatalogSyncCacheForTests();
    resetModelStatusCacheForTests();
    resetAuthCachesForTests();
    resetStatusRouteCacheForTests();
  });

  it('shards DO by userId, allows 400K-token 1M/4M BYOK prompts without user_tpd_exceeded, enforces 120 RPM burst guard, and tracks daily telemetry + $ Saved', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const ae = new MockAnalyticsEngine();
    const rawKeyA = 'wsl_live_sharded_user_a';
    const rawKeyB = 'wsl_live_sharded_user_b';
    await seedApiKeyInKv(kv, rawKeyA, { id: 'key_a', userId: 'user_alpha' });
    await seedApiKeyInKv(kv, rawKeyB, { id: 'key_b', userId: 'user_beta' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const envRef: { current: ReturnType<typeof createBaseTestEnv> } = {
      current: createBaseTestEnv(),
    };
    const { namespace, shardNames, instances } = createShardedDoNamespace(envRef);

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      QUOTA_DO: namespace,
      USAGE_AE: ae,
      WIRESEAL_INTERNAL_SECRET: 'super_internal_telemetry_secret',
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });
    envRef.current = env;

    // 1. Direct DO test: 400K token BYOK prompt succeeds (no artificial 250K TPD or 200 RPD cap!)
    const alphaDo = instances.get('user_alpha') ?? (namespace.get(namespace.idFromName('user_alpha')) as QuotaCoordinatorDO);
    const t0 = Date.parse('2026-12-21T10:00:00.000Z');
    const bigByokLease = await alphaDo.acquire({
      userId: 'user_alpha',
      modelId: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      estimatedTokens: 400_000,
      quotaSource: 'byok',
      nowMs: t0,
    });
    expect(bigByokLease.allowed).toBe(true);
    if (!bigByokLease.allowed) throw new Error('expected 400K BYOK lease to succeed');
    expect(bigByokLease.remaining.rpm).toBe(DEFAULT_BYOK_USER_RPM - 1);

    // Second 1,200,000 token OAuth prompt also succeeds without user_tpd_exceeded!
    const hugeOauthLease = await alphaDo.acquire({
      userId: 'user_alpha',
      modelId: 'z-ai/glm-5.3:free',
      estimatedTokens: 1_200_000,
      quotaSource: 'oauth-openrouter',
      nowMs: t0 + 100,
    });
    expect(hugeOauthLease.allowed).toBe(true);

    // 2. End-to-end 400K+ char/token prompt through POST /v1/chat/completions with sharded DO & Neon usage hook
    const apiKeyUsageHits: Array<{ apiKeyId: string; userId: string }> = [];
    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          id: 'chatcmpl_400k_byok',
          object: 'chat.completion',
          created: 1766311200,
          model: 'z-ai/glm-5.3:free',
          choices: [{ index: 0, message: { role: 'assistant', content: 'Analyzed 400K context!' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 400_000, completion_tokens: 2_000, total_tokens: 402_000 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const app = createGatewayApp({
      fetchImpl: mockFetch,
      now: () => t0 + 2_000,
      onApiKeyUsed: (info) => {
        apiKeyUsageHits.push({ apiKeyId: info.apiKeyId, userId: info.userId });
      },
    });

    // ~1.6MB prompt text (~400K tokens!)
    const hugePrompt = 'context '.repeat(200_000);
    const ctx1 = createMockExecutionContext();
    const res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKeyA}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-user-openrouter-1m',
          'X-Wireseal-Provider-Auth': 'oauth-openrouter',
        },
        body: JSON.stringify({
          model: 'z-ai/glm-5.3:free',
          messages: [{ role: 'user', content: hugePrompt }],
        }),
      },
      env,
      ctx1.executionCtx,
    );

    expect(res.status).toBe(200);
    await ctx1.flushWaitUntil();

    // Sharded strictly by userId (NEVER 'global-quota-coordinator')
    expect(shardNames).toContain('user_alpha');
    expect(shardNames).not.toContain('global-quota-coordinator');

    // Neon apikey usage hook fired asynchronously via waitUntil
    expect(apiKeyUsageHits).toEqual([{ apiKeyId: 'key_a', userId: 'user_alpha' }]);

    // USAGE_AE data point includes userId in blobs
    expect(ae.points).toHaveLength(1);
    expect(ae.points[0]?.blobs).toContain('user_alpha');

    // GET /v1/account/telemetry via user's wsl_live_ key
    const expectedUsd = estimateListPriceSavingsUsd('z-ai/glm-5.3:free', 400_000, 2_000);
    const userTelRes = await app.request(
      'http://api.wireseal.dev/v1/account/telemetry',
      { headers: { Authorization: `Bearer ${rawKeyA}` } },
      env,
    );
    expect(userTelRes.status).toBe(200);
    expect(userTelRes.headers.get('cache-control')).toBe('private, no-store');
    const userTel = (await userTelRes.json()) as UserDailyTelemetry;
    expect(userTel.userId).toBe('user_alpha');
    expect(userTel.day).toBe('2026-12-21');
    expect(userTel.requestsToday).toBe(1);
    expect(userTel.promptTokensToday).toBe(400_000);
    expect(userTel.completionTokensToday).toBe(2_000);
    expect(userTel.estimatedUsdSavedToday).toBeCloseTo(expectedUsd, 5);
    expect(userTel.byProvider).toEqual({ openrouter: 1 });

    // GET /v1/account/telemetry via X-Wireseal-Internal-Secret + ?userId=user_alpha (for apps/web!)
    const internalTelRes = await app.request(
      'http://api.wireseal.dev/v1/account/telemetry?userId=user_alpha',
      { headers: { 'X-Wireseal-Internal-Secret': 'super_internal_telemetry_secret' } },
      env,
    );
    expect(internalTelRes.status).toBe(200);
    const internalTel = (await internalTelRes.json()) as UserDailyTelemetry;
    expect(internalTel.requestsToday).toBe(1);
    expect(internalTel.estimatedUsdSavedToday).toBeCloseTo(expectedUsd, 5);

    // Bad internal secret rejected 401
    const badInternalRes = await app.request(
      'http://api.wireseal.dev/v1/account/telemetry?userId=user_alpha',
      { headers: { 'X-Wireseal-Internal-Secret': 'wrong_secret' } },
      env,
    );
    expect(badInternalRes.status).toBe(401);

    // Separate user_beta shard is completely isolated (0 requests!)
    const betaTelRes = await app.request(
      'http://api.wireseal.dev/v1/account/telemetry',
      { headers: { Authorization: `Bearer ${rawKeyB}` } },
      env,
    );
    const betaTel = (await betaTelRes.json()) as UserDailyTelemetry;
    expect(betaTel.userId).toBe('user_beta');
    expect(betaTel.requestsToday).toBe(0);
    expect(instances.size).toBe(2);
  });

  it('rotates across multiple labeled user keys for the same provider AND across providers on 429, records DO cooldowns & failoversDodgedToday, and enforces fail-closed ZDR-Only 422', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const rawKey = 'wsl_live_omniroute_multikey';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_omni', userId: 'user_omni' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const envRef: { current: ReturnType<typeof createBaseTestEnv> } = {
      current: createBaseTestEnv(),
    };
    const { namespace } = createShardedDoNamespace(envRef);

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      QUOTA_DO: namespace,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });
    envRef.current = env;

    let clockMs = Date.parse('2026-12-21T12:00:00.000Z');
    const seenAuths: string[] = [];

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      const authHeader = new Headers(init?.headers).get('authorization') ?? '';
      seenAuths.push(`${url}::${authHeader}`);

      // Key 1 on OpenRouter hits 429
      if (authHeader === 'Bearer sk-or-key-primary') {
        return new Response(JSON.stringify({ error: { message: 'OpenRouter key 1 429' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '60' },
        });
      }

      // Key 2 on OpenRouter also hits 503 -> fails over cross-provider to Vaaya (ZDR)!
      if (authHeader === 'Bearer sk-or-key-backup') {
        return new Response(JSON.stringify({ error: { message: 'OpenRouter key 2 503' } }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // Vaaya succeeds with exact same canonical model Gemma 4 26B A4B!
      return new Response(
        JSON.stringify({
          id: 'chatcmpl_vaaya_ok',
          object: 'chat.completion',
          created: 1766318400,
          model: 'google/gemma-4-26b-a4b-it:free',
          choices: [{ index: 0, message: { role: 'assistant', content: 'OmniRoute failover ok!' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const app = createGatewayApp({
      fetchImpl: mockFetch,
      now: () => clockMs,
      resolveUserCredentials: async () => [
        { provider: 'openrouter', keyLabel: 'primary', apiKey: 'sk-or-key-primary', quotaSource: 'oauth-openrouter' },
        { provider: 'openrouter', keyLabel: 'backup', apiKey: 'sk-or-key-backup', quotaSource: 'oauth-openrouter' },
        { provider: 'vaaya', keyLabel: 'primary', apiKey: 'vaaya_sk_zdr_key', quotaSource: 'byok' },
        { provider: 'google-ai-studio', keyLabel: 'primary', apiKey: 'AIza_google_key', quotaSource: 'byok' },
      ],
    });

    // 1. Request google/gemma-4-26b-a4b-it:free without strict ZDR -> tries openrouter:primary (429) -> openrouter:backup (503) -> vaaya:primary (200)!
    const ctx1 = createMockExecutionContext();
    const res1 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-26b-a4b-it:free',
          messages: [{ role: 'user', content: 'write quicksort' }],
        }),
      },
      env,
      ctx1.executionCtx,
    );

    expect(res1.status).toBe(200);
    expect(res1.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('google/gemma-4-26b-a4b-it:free');
    expect(res1.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');
    expect(res1.headers.get('x-wireseal-failover-count')).toBe('2');
    expect(res1.headers.get('x-wireseal-attempted-providers')).toBe('openrouter,vaaya');
    expect(res1.headers.get('x-wireseal-zdr-enforced')).toBe('false');
    expect(res1.headers.get('x-wireseal-tool-safety')).toBe('no-tools');
    expect(seenAuths).toEqual([
      'https://openrouter.ai/api/v1/chat/completions::Bearer sk-or-key-primary',
      'https://openrouter.ai/api/v1/chat/completions::Bearer sk-or-key-backup',
      'https://vaaya.ai/api/llm/v1/chat/completions::Bearer vaaya_sk_zdr_key',
    ]);

    await ctx1.flushWaitUntil();

    // Receipt records V3.0 OmniRoute attestation fields
    const receiptId = res1.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    const rcptRes = await app.request(`http://api.wireseal.dev/v1/receipts/${receiptId}`, {}, env);
    const receipt = (await rcptRes.json()) as WiresealReceipt;
    expect(receipt.failoverCount).toBe(2);
    expect(receipt.attemptedProviders).toEqual(['openrouter', 'vaaya']);
    expect(receipt.zdrEnforced).toBe(false);
    expect(receipt.privacyPolicy).toBe('upstream-logs-no-train');
    expect(receipt.upstreamOrigin).toBe('https://vaaya.ai');
    expect(receipt.upstreamModelRequested).toBe('google/gemma-4-26b-a4b-it:free');
    expect(receipt.upstreamModelReturned).toBe('google/gemma-4-26b-a4b-it:free');
    expect(receipt.silentSwapDetected).toBe(false);

    // Telemetry shows 2 failovers dodged + 2 active cooldowns (openrouter:primary 60s, openrouter:backup 30s)
    const telRes = await app.request(
      'http://api.wireseal.dev/v1/account/telemetry',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    const tel = (await telRes.json()) as UserDailyTelemetry;
    expect(tel.failoversDodgedToday).toBe(2);
    expect(tel.activeCooldowns).toHaveLength(2);
    expect(tel.activeCooldowns.map((c) => `${c.provider}:${c.keyLabel}`).sort()).toEqual([
      'openrouter:backup',
      'openrouter:primary',
    ]);

    // 2. Request 10s later skips BOTH cooled-down OpenRouter keys upfront -> hits Vaaya directly!
    clockMs += 10_000;
    seenAuths.length = 0;
    const res2 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-26b-a4b-it:free',
          messages: [{ role: 'user', content: 'fast second call' }],
        }),
      },
      env,
      ctx1.executionCtx,
    );
    expect(res2.status).toBe(200);
    expect(seenAuths).toEqual([
      'https://vaaya.ai/api/llm/v1/chat/completions::Bearer vaaya_sk_zdr_key',
    ]);

    // 3. Fail-closed HTTP 422 zdr_route_unavailable via X-Wireseal-Privacy: zdr-only on Google-only model
    const zdrFailRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Privacy': 'zdr-only',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: JSON.stringify({
          model: 'google/gemini-helium',
          messages: [{ role: 'user', content: 'secret code' }],
        }),
      },
      env,
    );
    expect(zdrFailRes.status).toBe(422);
    const zdrErr = (await zdrFailRes.json()) as { error: { code: string } };
    expect(zdrErr.error.code).toBe('zdr_route_unavailable');

    // 4. Fail-closed HTTP 422 zdr_route_unavailable via X-Wireseal-Zdr-Only: true header as well
    const zdrHeaderRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.ZDR_ONLY]: 'true',
        },
        body: JSON.stringify({
          model: 'google/gemini-3.8-flash',
          messages: [{ role: 'user', content: 'secret code' }],
        }),
      },
      env,
    );
    expect(zdrHeaderRes.status).toBe(422);
    expect(((await zdrHeaderRes.json()) as { error: { code: string } }).error.code).toBe(
      'zdr_route_unavailable',
    );
  });

  it('auto-routes wireseal/auto seamlessly for Vaaya-only users (fixing V2 OpenRouter lock-in)', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_vaaya_only_user';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_vaaya' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let calledModel = '';
    const app = createGatewayApp({
      fetchImpl: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { model: string };
        calledModel = body.model;
        return new Response(
          JSON.stringify({
            id: 'chatcmpl_vaaya_auto',
            object: 'chat.completion',
            created: 1766318400,
            model: body.model,
            choices: [{ index: 0, message: { role: 'assistant', content: 'Auto-routed via Vaaya!' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
      resolveUserCredentials: async () => [
        { provider: 'vaaya', keyLabel: 'primary', apiKey: 'vaaya_sk_only_secret', quotaSource: 'byok' },
      ],
    });

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'wireseal/auto',
          messages: [{ role: 'user', content: 'hello auto' }],
        }),
      },
      env,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');
    expect(['deepseek/deepseek-v4.1-flash-1017', 'google/gemma-4-26b-a4b-it:free']).toContain(
      res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED),
    );
    expect(['deepseek/deepseek-v4.1-flash:free', 'google/gemma-4-26b-a4b-it:free']).toContain(
      calledModel,
    );
  });

  it('enforces 120 RPM anti-abuse burst cap on BYOK while clamping cooldowns to 30s-90s and skipping offline models in semantic aliases', async () => {
    const { state } = createSqliteDoState();
    const doEnv = createBaseTestEnv();
    const coordinator = new QuotaCoordinatorDO(state, doEnv);
    const t0 = Date.parse('2026-12-21T14:00:00.000Z');

    // 1. Cooldown clamping: 5s -> 30s, 300s -> 90s
    const minCd = await coordinator.setCooldown({
      userId: 'user_burst',
      provider: 'openrouter',
      keyLabel: 'k1',
      durationSeconds: 5,
      nowMs: t0,
    });
    expect(minCd.remainingSeconds).toBe(30);

    const maxCd = await coordinator.setCooldown({
      userId: 'user_burst',
      provider: 'groq',
      keyLabel: 'k2',
      durationSeconds: 300,
      nowMs: t0,
    });
    expect(maxCd.remainingSeconds).toBe(90);

    // After 35s, k1 expires while k2 still has 55s left
    const activeAfter35s = await coordinator.getActiveCooldowns({
      userId: 'user_burst',
      nowMs: t0 + 35_000,
    });
    expect(activeAfter35s).toHaveLength(1);
    expect(activeAfter35s[0]?.provider).toBe('groq');
    expect(activeAfter35s[0]?.remainingSeconds).toBe(55);

    // 2. 120 RPM anti-abuse burst cap on BYOK (1..120 allowed, 121st hits user_rpm_exceeded)
    for (let i = 0; i < DEFAULT_BYOK_USER_RPM; i++) {
      const acq = await coordinator.acquire({
        userId: 'user_burst',
        modelId: 'google/gemini-helium',
        estimatedTokens: 300_000,
        quotaSource: 'byok',
        nowMs: t0 + i * 10,
      });
      expect(acq.allowed).toBe(true);
    }
    const burstBlocked = await coordinator.acquire({
      userId: 'user_burst',
      modelId: 'google/gemini-helium',
      estimatedTokens: 1_000,
      quotaSource: 'byok',
      nowMs: t0 + 2_000,
    });
    expect(burstBlocked.allowed).toBe(false);
    if (!burstBlocked.allowed) {
      expect(burstBlocked.reason).toBe('user_rpm_exceeded');
    }

    // 3. Semantic alias skips model marked liveAvailable=false in V3.0 models:status:latest!
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_offline_skip';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_offline_check' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    kv.seed('models:status:latest', {
      'z-ai/glm-5.3:free': {
        modelId: 'z-ai/glm-5.3:free',
        liveAvailable: false,
        verificationState: 'offline',
        trustScore: null,
        passive: {
          observedCalls24h: 0,
          successCount24h: 0,
          rateLimit429Count24h: 0,
          p50TtftMs: null,
          p50TokPerSec: null,
          modelMatchPct: null,
          toolSafetyPct: null,
          silentSwapCount24h: 0,
          toolBlockCount24h: 0,
          lastObservedAt: null,
        },
        quantization: null,
        latestReceiptId: null,
        latestReceiptAt: null,
        activeProvider: 'openrouter',
      },
    });

    const app = createGatewayApp({
      fetchImpl: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { model: string };
        return new Response(
          JSON.stringify({
            id: 'chatcmpl_skip_offline',
            object: 'chat.completion',
            created: 1766325600,
            model: body.model,
            choices: [{ index: 0, message: { role: 'assistant', content: 'routed live' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-live-check',
        },
        body: JSON.stringify({
          model: 'wireseal/coding',
          messages: [{ role: 'user', content: 'code' }],
        }),
      },
      createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      }),
    );

    expect(res.status).toBe(200);
    // z-ai/glm-5.3:free was marked offline, so wireseal/coding skipped it and routed straight to the top live Arena-ranked OpenRouter model!
    expect(res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe(
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    );
  });
});
