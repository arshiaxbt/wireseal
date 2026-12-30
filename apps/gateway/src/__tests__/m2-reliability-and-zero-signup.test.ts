// SPDX-License-Identifier: AGPL-3.0-only
import {
  encryptSecret,
  UPSTREAM_PROVIDER_IDS,
  WIRESEAL_HEADERS,
  type ModelHealthSnapshotV1,
  type WiresealErrorContext,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { KVNamespaceLike } from '../env.js';
import { createGatewayApp } from '../index.js';
import {
  KV_ENCRYPTED_CREDS_PREFIX,
  KV_POOL_PREFERENCES_PREFIX,
  loadUserPoolPreferences,
  resolveAllUserProviderCredentials,
  saveUserPoolPreferences,
  resetAuthCachesForTests,
} from '../lib/auth.js';
import {
  fetchLiveMultiProviderCatalogSync,
  KV_MODELS_HEALTH_KEY,
  resetCatalogSyncCacheForTests,
} from '../lib/catalog-sync.js';
import {
  getLiveTelemetrySnapshotForTests,
  resetLiveTelemetryForTests,
} from '../lib/live-telemetry.js';
import {
  PROVIDER_RATE_WINDOW_DEFAULTS,
  QuotaCoordinatorDO,
  resetFallbackQuotaLimiterForTests,
} from '../lib/quota-do.js';
import { invokeOpenAiCompat } from '../lib/upstreams/openai-compat.js';
import { resetModelStatusCacheForTests } from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import { resetStatusRouteCacheForTests } from '../routes/status.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createSqliteDoState,
  createSseStream,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

describe('Milestone 2 — Zero-Signup Default-On Pools, New Providers, Health Pruning & Provider-Accurate Errors', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetLiveTelemetryForTests();
    resetModelStatusCacheForTests();
    resetSigningKeyCacheForTests();
    resetStatusRouteCacheForTests();
  });

  const principal = {
    userId: 'pool-tests', apiKeyId: null, isPlayground: false, isLiveProof: false, zdrOnly: false,
  };
  const preferenceKey = KV_POOL_PREFERENCES_PREFIX + principal.userId;

  it.each(['{', '{}', 'null', '{"disabledZeroSignupPools":["groq"]}'])(
    'does not use default pools while a stored opt-out is unreadable %#', async (value) => {
      const kv = new MockKVNamespace();
      kv.seed(preferenceKey, value);
      const env = createBaseTestEnv({ GATEWAY_KV: kv });
      const first = await resolveAllUserProviderCredentials({ principal, env });
      expect([...first.keys()]).toEqual([]);
      kv.seed(preferenceKey, { disabledZeroSignupPools: ['blockrun', 'aihorde'] });
      const next = await resolveAllUserProviderCredentials({ principal, env });
      expect([...next.keys()]).toEqual(['kilo-gateway']);
    },
  );

  it.each([true, false])('applies opt-outs to saved anonymous slots without dropping personal backups (disabled=%s)', async (disabled) => {
    const kv = new MockKVNamespace();
    const masterKey = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
    const env = createBaseTestEnv({ GATEWAY_KV: kv, WIRESEAL_BYOK_MASTER_KEY: masterKey });
    const label = `${principal.userId}:kilo-gateway`;
    const common = { provider: 'kilo-gateway', credentialType: 'byok', expiresAt: null, createdAtMs: Date.now() };
    kv.seed(KV_ENCRYPTED_CREDS_PREFIX + principal.userId, { version: 1, rows: [
      { ...common, keyLabel: 'primary', ...await encryptSecret('keyless', masterKey, label) },
      { ...common, keyLabel: 'backup', ...await encryptSecret(crypto.randomUUID(), masterKey, label + ':backup') },
    ] });
    kv.seed(preferenceKey, { disabledZeroSignupPools: disabled ? ['kilo-gateway'] : [] });
    const routes = await resolveAllUserProviderCredentials({
      principal, env, candidateProviders: new Set(['kilo-gateway']),
    });
    expect(routes.get('kilo-gateway')?.map((row) => row.quotaSource)).toEqual(
      disabled ? ['byok'] : ['zero-signup-cloud', 'byok'],
    );
  });

  it('bounds preference reads, preserves explicit BYOK and recovers after KV resumes', async () => {
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const read = vi.spyOn(kv, 'get').mockImplementation(() => new Promise<never>(() => {}));
    vi.useFakeTimers();
    try {
      const pending = loadUserPoolPreferences({ env, userId: principal.userId });
      let settled = false;
      void pending.then(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(1_501);
      expect(settled).toBe(true);
      expect((await pending).disabledZeroSignupPools).toEqual(['aihorde', 'blockrun', 'kilo-gateway']);
      const explicit = await resolveAllUserProviderCredentials({
        principal: { ...principal, statelessProviderKey: crypto.randomUUID(), preferredProvider: 'groq' },
        env, skipVaultLookup: true,
      });
      expect([...explicit.keys()]).toEqual(['groq']);
      read.mockRestore();
      expect((await loadUserPoolPreferences({ env, userId: principal.userId })).disabledZeroSignupPools).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not acknowledge or cache an unconfirmed preference write', async () => {
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const options = { env, userId: principal.userId };
    kv.seed(preferenceKey, { disabledZeroSignupPools: ['blockrun'] });
    vi.spyOn(kv, 'put').mockImplementation(() => new Promise<never>(() => {}));
    vi.useFakeTimers();
    try {
      const unconfirmed = saveUserPoolPreferences({ ...options, disabledZeroSignupPools: [] });
      const result = expect(unconfirmed).rejects.toThrow('could not be confirmed');
      await vi.advanceTimersByTimeAsync(1_501);
      await result;
      expect((await loadUserPoolPreferences(options)).disabledZeroSignupPools).toEqual(['blockrun']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('an earlier KV read cannot restore old settings after a successful opt-out', async () => {
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    let finish!: (value: null) => void;
    const pending = new Promise<null>((resolve) => { finish = resolve; });
    vi.spyOn(kv, 'get').mockImplementationOnce(() => pending);
    const options = { env, userId: principal.userId };
    const previous = loadUserPoolPreferences(options);
    await saveUserPoolPreferences({ ...options, disabledZeroSignupPools: ['aihorde'] });
    finish(null);
    expect((await previous).disabledZeroSignupPools).toEqual(['aihorde']);
    expect((await loadUserPoolPreferences(options)).disabledZeroSignupPools).toEqual(['aihorde']);
  });

  it('reports preference storage failures and invalid provider selections truthfully', async () => {
    const kv = new MockKVNamespace();
    const internal = crypto.randomUUID();
    const env = createBaseTestEnv({ GATEWAY_KV: kv, WIRESEAL_INTERNAL_SECRET: internal });
    const app = createGatewayApp();
    const url = 'http://localhost/v1/account/pool-preferences?userId=pool-tests';
    const headers = { 'X-Wireseal-Internal-Secret': internal, 'Content-Type': 'application/json' };
    const put = (provider: string, selected = env) => app.request(url, {
      method: 'PUT', headers,
      body: JSON.stringify({ userId: principal.userId, disabledZeroSignupPools: [provider] }),
    }, selected);
    kv.seed(preferenceKey, '{');
    expect((await app.request(url, { headers }, env)).status).toBe(503);
    expect((await put('groq')).status).toBe(400);
    expect((await put('blockrun', { ...env, GATEWAY_KV: undefined })).status).toBe(503);
    vi.spyOn(kv, 'put').mockRejectedValue(new Error('KV write failure'));
    expect((await put('aihorde')).status).toBe(503);
    expect((await app.request(url, { headers }, env)).status).toBe(503);
  });

  it('dispatches inpherio (with X-Inpherio-Free-Only: 1) and siliconflow with exact rate defaults', async () => {
    expect(PROVIDER_RATE_WINDOW_DEFAULTS.inpherio).toEqual({
      rpm: 10,
      rpd: 25,
      defaultCooldownSeconds: 60,
    });
    expect(PROVIDER_RATE_WINDOW_DEFAULTS.siliconflow).toEqual({
      rpm: 20,
      rpd: 200,
      defaultCooldownSeconds: 60,
    });
    expect(PROVIDER_RATE_WINDOW_DEFAULTS.inferaft).toEqual({
      rpm: 1200,
      rpd: 1200,
      defaultCooldownSeconds: 30,
    });
    expect(UPSTREAM_PROVIDER_IDS).toHaveLength(46);

    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_m2_new_providers_1';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_m2_new_prov' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const captured: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
    const app = createGatewayApp({
      now: () => 1_766_500_000_000,
      fetchImpl: async (input, init) => {
        const headers = new Headers(init?.headers);
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        captured.push({ url: String(input), headers, body });
        return new Response(
          JSON.stringify({
            id: 'chatcmpl_new_prov',
            object: 'chat.completion',
            created: 1766500000,
            model: String(body.model),
            choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const inpherioRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'inph_user_key_123',
          'X-Wireseal-Provider': 'inpherio',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-e4b',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
    );
    expect(inpherioRes.status).toBe(200);
    expect(inpherioRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('inpherio');
    expect(captured[0]?.url).toBe('https://inpherio.co.uk/v1/chat/completions');
    expect(captured[0]?.headers.get('authorization')).toBe('Bearer inph_user_key_123');
    expect(captured[0]?.headers.get('x-inpherio-free-only')).toBe('1');
    expect(captured[0]?.body.model).toBe('gemma4:e4b');

    const sfRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sf_user_key_456',
          'X-Wireseal-Provider': 'siliconflow',
        },
        body: JSON.stringify({
          model: 'paddlepaddle/paddleocr-vl-1.5',
          messages: [{ role: 'user', content: 'ocr' }],
        }),
      },
      env,
    );
    expect(sfRes.status).toBe(200);
    expect(sfRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('siliconflow');
    expect(captured[1]?.url).toBe('https://api.siliconflow.cn/v1/chat/completions');
    expect(captured[1]?.headers.get('authorization')).toBe('Bearer sf_user_key_456');
    expect(captured[1]?.body.model).toBe('PaddlePaddle/PaddleOCR-VL-1.5');
  });

  it.each([
    ['llm-kiwi', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'nemotron-3-ultra'],
    ['llm-kiwi', 'minimax/minimax-m3', 'minimax-m3'],
    ['z-ai', 'z-ai/glm-4.7-flash', 'GLM-4.7-Flash'],
    ['z-ai', 'z-ai/glm-4.6v-flash', 'GLM-4.6V-Flash'],
    ['inferaft', 'deepseek/deepseek-v4.1-flash-1214', 'deepseek-v4.1-flash'],
  ] as const)('routes %s BYOK for %s and blocks :zdr before dispatch', async (provider, id, slug) => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_opt_in_byok';
    const userId = 'user_opt_in_byok';
    await seedApiKeyInKv(kv, rawKey, { userId });
    const masterKey = Buffer.alloc(32, 0x44).toString('base64');
    const apiKey = `test_${provider}_key`;
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });
    const calls: Array<{ url: string; auth: string | null; model: string }> = [];
    const app = createGatewayApp({
      fetchImpl: async (url, init) => {
        const { model } = JSON.parse(String(init?.body)) as { model: string };
        calls.push({ url: String(url), auth: new Headers(init?.headers).get('authorization'), model });
        return Response.json({
          id: 'chatcmpl_opt_in',
          object: 'chat.completion',
          created: 1766500000,
          model,
          choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 },
        });
      },
    });

    // Exercise both the encrypted vault and explicit stateless BYOK for each provider.
    const useVault = slug === 'minimax-m3' || slug === 'GLM-4.6V-Flash';
    if (useVault) {
      const encrypted = await encryptSecret(apiKey, masterKey, `${userId}:${provider}`);
      kv.seed(`${KV_ENCRYPTED_CREDS_PREFIX}${userId}`, JSON.stringify({
        version: 1,
        rows: [{
          ...encrypted,
          provider,
          credentialType: 'byok',
          keyLabel: 'primary',
          complianceGate: provider === 'z-ai' ? 'z-ai-regional-non-zdr' : 'upstream-free-non-zdr',
          expiresAt: null,
          createdAtMs: 1_766_500_000_000,
        }],
      }));
    }
    const request = (model: string) => app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_ONLY]: provider,
          ...(useVault ? {} : {
            'X-Wireseal-Provider': provider,
            [WIRESEAL_HEADERS.PROVIDER_KEY]: apiKey,
            // A client cannot turn a BYOK-only provider into a zero-signup pool.
            'X-Wireseal-Provider-Auth': 'zero-signup-cloud',
          }),
        },
        body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hi' }] }),
      },
      env,
    );

    const blocked = await request(`${id}:zdr`);
    expect(blocked.status).toBe(422);
    expect(await blocked.json()).toMatchObject({ error: { code: 'zdr_route_unavailable' } });
    expect(calls).toEqual([]);

    const res = await request(id);
    expect(res.status).toBe(200);
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe(provider);
    expect(res.headers.get(WIRESEAL_HEADERS.QUOTA_SOURCE)).toBe('byok');
    expect(calls).toEqual([{
      url: provider === 'llm-kiwi'
        ? 'https://api.llm.kiwi/v1/chat/completions'
        : provider === 'inferaft'
          ? 'https://inferaft.com/v1/chat/completions'
          : 'https://api.z.ai/api/paas/v4/chat/completions',
      auth: `Bearer ${apiKey}`,
      model: slug,
    }]);
  });

  it('keeps mixed-privacy Nemotron out of the LLM.kiwi ZDR catalog even with offline routes included', async () => {
    const app = createGatewayApp({ fetchImpl: async () => Response.json({ data: [] }) });
    const res = await app.request(
      'http://api.wireseal.dev/v1/models?provider=llm-kiwi&zdr=true&include_offline=true',
      {},
      createBaseTestEnv(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      data: [],
      providers: { 'llm-kiwi': { credential_mode: 'byok' }, 'z-ai': { credential_mode: 'byok' } },
    });
  });

  it.each([
    { status: 202, stream: false }, { status: 200, stream: false },
    { status: 202, stream: true }, { status: 200, stream: true },
  ])('rejects AI Horde job envelopes before signing %j', async ({ status, stream }) => {
    const model = 'google/gemma-4-31b-it:free';
    await expect(invokeOpenAiCompat({
      provider: 'aihorde', upstreamModelId: 'Gemma-4-31B', servedModelId: model, apiKey: '0000000000',
      request: { model, messages: [{ role: 'user', content: 'hi' }], stream },
      fetchImpl: async () => stream
        ? new Response('data: {"id":"job-pending"}\n\n', { status, headers: { 'content-type': 'text/event-stream' } })
        : Response.json({ id: 'job-pending' }, { status }),
      nowMs: Date.now(),
    })).rejects.toMatchObject({
      status: 502, code: status === 202 ? 'upstream_job_pending' : 'upstream_invalid_choices',
    });
  });

  it('honors LLM.kiwi fair-use Retry-After on HTTP 429', async () => {
    const model = 'minimax/minimax-m3';
    await expect(invokeOpenAiCompat({
      provider: 'llm-kiwi',
      upstreamModelId: 'minimax-m3',
      servedModelId: model,
      apiKey: 'test_kiwi_key',
      request: { model, messages: [{ role: 'user', content: 'hi' }], stream: false },
      fetchImpl: async () => new Response('Slow down', { status: 429, headers: { 'Retry-After': '87' } }),
      nowMs: Date.now(),
    })).rejects.toMatchObject({ status: 429, retryAfterSeconds: 87 });
  });

  it('enables zero-signup cloud pools by default (keyless kilo-gateway -> quotaSource: zero-signup-cloud, OAuth -> oauth-kilo), persists durable opt-outs, and fails closed on :zdr', async () => {
    const putCalls: Array<{ key: string; options?: { expiration?: number; expirationTtl?: number } }> = [];
    const baseKv = new MockKVNamespace();
    const spyKv: KVNamespaceLike = {
      get: ((key: string, opts?: unknown) => baseKv.get(key, opts as never)) as KVNamespaceLike['get'],
      put: async (key, value, options) => {
        putCalls.push({ key, options });
        await baseKv.put(key, value);
      },
      delete: (key) => baseKv.delete(key),
    };

    const userId = 'user_m2_zero_signup_1';
    const rawKey = 'wsl_live_m2_zero_signup_key';
    await seedApiKeyInKv(baseKv, rawKey, { id: 'key_m2_zs_1', userId });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const capturedAuthHeaders: Array<string | null> = [];
    const app = createGatewayApp({
      now: () => 1_766_500_000_000,
      fetchImpl: async (_input, init) => {
        const headers = new Headers(init?.headers);
        capturedAuthHeaders.push(headers.get('authorization'));
        const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
        return new Response(
          JSON.stringify({
            id: 'chatcmpl_kilo_zs',
            object: 'chat.completion',
            created: 1766500000,
            model: body.model,
            choices: [{ index: 0, message: { role: 'assistant', content: 'zero signup ok' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const env = createBaseTestEnv({
      GATEWAY_KV: spyKv,
      WIRESEAL_INTERNAL_SECRET: 'internal_secret_m2_test',
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. Fresh user with ZERO stored vault credentials routes out-of-the-box via keyless kilo-gateway!
    const keylessRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'upstage/solar-mini-4-5-free',
          messages: [{ role: 'user', content: 'Hello zero signup' }],
        }),
      },
      env,
    );
    expect(keylessRes.status).toBe(200);
    expect(keylessRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('kilo-gateway');
    expect(keylessRes.headers.get(WIRESEAL_HEADERS.QUOTA_SOURCE)).toBe('zero-signup-cloud');
    expect(capturedAuthHeaders[0]).toBeNull();

    // 2. :zdr MUST fail closed (422 zdr_route_unavailable) even though non-ZDR zero-signup pools are default-on!
    const zdrFailRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'upstage/solar-mini-4-5-free:zdr',
          messages: [{ role: 'user', content: 'Strict ZDR' }],
        }),
      },
      env,
    );
    expect(zdrFailRes.status).toBe(422);
    const zdrJson = (await zdrFailRes.json()) as {
      error: { code: string; wireseal?: WiresealErrorContext };
    };
    expect(zdrJson.error.code).toBe('zdr_route_unavailable');
    expect(zdrJson.error.wireseal?.code).toBe('zdr_route_unavailable');

    // 3. OAuth-authenticated kilo-gateway emits quotaSource: 'oauth-kilo' and Bearer token!
    const oauthRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'kilo_oauth_user_jwt_999',
          'X-Wireseal-Provider-Auth': 'oauth-kilo',
        },
        body: JSON.stringify({
          model: 'upstage/solar-mini-4-5-free',
          messages: [{ role: 'user', content: 'OAuth Kilo' }],
        }),
      },
      env,
    );
    expect(oauthRes.status).toBe(200);
    expect(oauthRes.headers.get(WIRESEAL_HEADERS.QUOTA_SOURCE)).toBe('oauth-kilo');
    expect(capturedAuthHeaders[1]).toBe('Bearer kilo_oauth_user_jwt_999');

    // 4. GET /v1/account/pool-preferences works with both internal secret and API key auth
    const getPrefsRes = await app.request(
      `http://api.wireseal.dev/v1/account/pool-preferences?userId=${userId}`,
      {
        method: 'GET',
        headers: { 'X-Wireseal-Internal-Secret': 'internal_secret_m2_test' },
      },
      env,
    );
    expect(getPrefsRes.status).toBe(200);
    const getPrefsJson = (await getPrefsRes.json()) as {
      disabledZeroSignupPools: string[];
      enabledZeroSignupPools: string[];
    };
    expect(getPrefsJson.disabledZeroSignupPools).toEqual([]);
    expect(getPrefsJson.enabledZeroSignupPools).toEqual(['aihorde', 'blockrun', 'kilo-gateway']);

    // 5. PUT /v1/account/pool-preferences persists durably WITHOUT expirationTtl and disables kilo-gateway
    const putPrefsRes = await app.request(
      'http://api.wireseal.dev/v1/account/pool-preferences',
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ disabledZeroSignupPools: ['kilo-gateway'] }),
      },
      env,
    );
    expect(putPrefsRes.status).toBe(200);
    const prefPut = putCalls.find((p) => p.key === `${KV_POOL_PREFERENCES_PREFIX}${userId}`);
    expect(prefPut).toBeDefined();
    expect(prefPut?.options?.expirationTtl).toBeUndefined();

    // After disabling kilo-gateway, upstage/solar-mini-4-5 returns 401 user_credential_required
    const afterOptOutRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'upstage/solar-mini-4-5-free',
          messages: [{ role: 'user', content: 'Should fail after opt-out' }],
        }),
      },
      env,
    );
    expect(afterOptOutRes.status).toBe(401);
    const afterOptOutJson = (await afterOptOutRes.json()) as { error: { code: string } };
    expect(afterOptOutJson.error.code).toBe('user_credential_required');
  });

  it('filters BlockRun strictly to billing_mode === free, accepts Kilo isFree omitting pricing, and recognizes Runcrate live /v1/models', async () => {
    const kv = new MockKVNamespace();
    const sync = await fetchLiveMultiProviderCatalogSync({
      env: createBaseTestEnv({ GATEWAY_KV: kv }),
      nowMs: 1_766_500_000_000,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes('blockrun.ai')) {
          return new Response(
            JSON.stringify({
              data: [
                { id: 'nvidia/nemotron-3.5-lightning', billing_mode: 'free' },
                { id: 'paid/image-model', billing_mode: 'per_image', pricing: { per_image: 0.04 } },
                { id: 'paid/unmarked-model', pricing: { input: 0, output: 0 } },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.includes('ai-gateway.kilo.ai')) {
          return new Response(
            JSON.stringify({
              data: [
                { id: 'kilo-auto/free', isFree: true },
                { id: 'google/lyria-3-pro', isFree: true, pricing: { request: '0.08' } },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.includes('api.runcrate.ai')) {
          return new Response(
            JSON.stringify({
              data: [
                { id: 'zai-org/GLM-5.3', pricing: { prompt: '0.59', completion: '2.62' } },
                { id: 'MiniMaxAI/MiniMax-M3', pricing: { prompt: '0.30', completion: '1.20' } },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response('Not found', { status: 404 });
      },
    });

    expect(sync.providers.blockrun.source).toBe('live-fetch');
    expect([...sync.providers.blockrun.ids]).toEqual(['nvidia/nemotron-3.5-lightning']);
    expect(sync.providers['kilo-gateway'].ids.has('kilo-auto/free')).toBe(true);
    expect(sync.providers['kilo-gateway'].ids.has('google/lyria-3-pro')).toBe(false);
    expect(sync.providers.runcrate.source).toBe('live-fetch');
    expect(sync.providers.runcrate.ids.has('MiniMaxAI/MiniMax-M3')).toBe(true);
  });

  it('enforces models:health:v1 route-level and model-level pruning in router and /v1/models', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_m2_health_pruning';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_m2_health' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const healthSnapshot: ModelHealthSnapshotV1 = {
      version: 1,
      updatedAt: '2026-12-25T09:00:00.000Z',
      probesExecuted: 4,
      models: {
        // Only blockrun route pruned; openrouter/kilo-gateway remain healthy
        'nvidia/nemotron-3.5-lightning:free': {
          modelId: 'nvidia/nemotron-3.5-lightning:free',
          state: 'degraded',
          healthyRoutes: 3,
          totalRoutes: 4,
          consecutivePasses: 0,
          consecutiveFailures: 2,
          lastCheckedAt: '2026-12-25T09:00:00.000Z',
          routes: {
            'blockrun:nvidia/nemotron-3.5-lightning': {
              routeKey: 'blockrun:nvidia/nemotron-3.5-lightning',
              state: 'pruned',
              consecutivePasses: 0,
              consecutiveFailures: 2,
              lastCheckedAt: '2026-12-25T09:00:00.000Z',
              lastErrorCode: 'silent_swap',
              lastErrorMessage: 'Silent swap detected',
              checkSource: 'synthetic-zero-signup',
            },
          },
        },
        // Entire model pruned
        'upstage/solar-mini-4-5-free': {
          modelId: 'upstage/solar-mini-4-5-free',
          state: 'pruned',
          healthyRoutes: 0,
          totalRoutes: 2,
          consecutivePasses: 0,
          consecutiveFailures: 2,
          lastCheckedAt: '2026-12-25T09:00:00.000Z',
          prunedReason: 'Consecutive upstream 503 failures',
          routes: {
            'kilo-gateway:upstage/solar-mini-4-5-free': {
              routeKey: 'kilo-gateway:upstage/solar-mini-4-5-free',
              state: 'pruned',
              consecutivePasses: 0,
              consecutiveFailures: 2,
              lastCheckedAt: '2026-12-25T09:00:00.000Z',
              lastErrorCode: 'http_503',
              lastErrorMessage: 'Upstream 503',
              checkSource: 'synthetic-zero-signup',
            },
          },
        },
      },
    };
    kv.seed(KV_MODELS_HEALTH_KEY, healthSnapshot);

    const seenInferenceUrls: string[] = [];
    const app = createGatewayApp({
      now: () => 1_766_500_000_000,
      fetchImpl: async (input, init) => {
        const url = String(input);
        if ((init?.method ?? 'GET').toUpperCase() === 'POST') {
          seenInferenceUrls.push(url);
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
        return new Response(
          JSON.stringify({
            id: 'chatcmpl_health_ok',
            object: 'chat.completion',
            created: 1766500000,
            model: body.model,
            choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. Default /v1/models hides fully pruned model, keeps partially pruned model and marks its pruned route live_available: false
    const modelsRes = await app.request('http://api.wireseal.dev/v1/models', {}, env);
    expect(modelsRes.status).toBe(200);
    const modelsJson = (await modelsRes.json()) as {
      data: Array<{
        id: string;
        routes?: Array<{ provider: string; live_available: boolean }>;
        wireseal_meta?: { available: boolean; health_state: string; pruned_reason?: string };
      }>;
    };
    expect(modelsJson.data.some((m) => m.id === 'upstage/solar-mini-4-5-free')).toBe(false);
    const nemotron = modelsJson.data.find((m) => m.id === 'nvidia/nemotron-3.5-lightning:free');
    expect(nemotron).toBeDefined();
    expect(nemotron?.routes?.find((r) => r.provider === 'blockrun')?.live_available).toBe(false);

    // 2. ?include_offline=true returns pruned model with wireseal_meta
    const offlineRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_offline=true',
      {},
      env,
    );
    const offlineJson = (await offlineRes.json()) as typeof modelsJson;
    const solar = offlineJson.data.find((m) => m.id === 'upstage/solar-mini-4-5-free');
    expect(solar?.wireseal_meta).toEqual({
      available: false,
      health_state: 'pruned',
      pruned_reason: 'Consecutive upstream 503 failures',
    });

    // 3. Pinned pruned model returns 503 model_offline with prunedReason & WiresealErrorContext
    const pinnedRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'upstage/solar-mini-4-5-free',
          messages: [{ role: 'user', content: 'ping' }],
        }),
      },
      env,
    );
    expect(pinnedRes.status).toBe(503);
    const pinnedJson = (await pinnedRes.json()) as {
      error: { code: string; message: string; wireseal?: WiresealErrorContext };
    };
    expect(pinnedJson.error.code).toBe('model_offline');
    expect(pinnedJson.error.message).toContain('Consecutive upstream 503 failures');
    expect(pinnedJson.error.wireseal?.code).toBe('model_offline');

    // 4. Route-level pruning skips blockrun on nvidia/nemotron-3.5-lightning:free and uses kilo-gateway instead
    seenInferenceUrls.length = 0;
    const nemotronRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'nvidia/nemotron-3.5-lightning:free',
          messages: [{ role: 'user', content: 'ping nemotron' }],
        }),
      },
      env,
    );
    expect(nemotronRes.status).toBe(200);
    expect(nemotronRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('kilo-gateway');
    expect(seenInferenceUrls).toHaveLength(1);
    expect(seenInferenceUrls[0]).toContain('kilo.ai');
    expect(seenInferenceUrls.some((u) => u.includes('blockrun'))).toBe(false);

    // 5. :never-stop fails over to healthy model cleanly when pinned model is pruned
    const nsRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'upstage/solar-mini-4-5-free:never-stop',
          messages: [{ role: 'user', content: 'ping' }],
        }),
      },
      env,
    );
    expect(nsRes.status).toBe(200);
    expect(nsRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).not.toBe('upstage/solar-mini-4-5-free');
  });

  it('never shows misleading OpenRouter OAuth prompt for minimax/minimax-m3 or deepseek/deepseek-v4.1-flash-1214, emits WiresealErrorContext on HTTP/SSE errors, and records passive failure telemetry', async () => {
    const kv = new MockKVNamespace();
    const userId = 'user_m2_openrouter_connected';
    const rawKey = 'wsl_live_m2_or_connected_key';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_m2_or_1', userId });
    const masterKey = Buffer.alloc(32, 0x3c).toString('base64');
    const encOr = await encryptSecret('sk-or-v1-connected-user-token', masterKey, `${userId}:openrouter`);
    kv.seed(`${KV_ENCRYPTED_CREDS_PREFIX}${userId}`, {
      version: 1,
      rows: [
        {
          provider: 'openrouter',
          keyLabel: 'primary',
          credentialType: 'oauth-openrouter',
          ciphertext: encOr.ciphertext,
          iv: encOr.iv,
          authTag: encOr.authTag,
          expiresAt: null,
          createdAtMs: 1_766_400_000_000,
        },
      ],
    });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let mode: '429' | 'sse_err' = '429';
    const app = createGatewayApp({
      now: () => 1_766_500_000_000,
      fetchImpl: async () => {
        if (mode === '429') {
          return new Response(
            JSON.stringify({ error: { message: 'OpenRouter daily 50 RPD limit reached' } }),
            { status: 429, headers: { 'Retry-After': '37' } },
          );
        }
        return new Response(
          createSseStream([
            'data: {"id":"cmpl_mid","model":"z-ai/glm-5.3:free","choices":[{"index":0,"delta":{"content":"Hi "},"finish_reason":null}]}\n\n',
            'data: {"error":{"type":"rate_limit_error","code":429,"message":"Mid-stream 429 rate limit"}}\n\n',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        );
      },
    });

    const { state: doState } = createSqliteDoState();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
      QUOTA_DO: {
        idFromName: () => 'do_m2',
        get: () => new QuotaCoordinatorDO(doState, createBaseTestEnv()) as never,
      },
    });

    // 1. minimax/minimax-m3 with OpenRouter connected MUST NOT suggest OpenRouter OAuth
    const mmRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'minimax/minimax-m3',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
    );
    expect(mmRes.status).toBe(401);
    const mmJson = (await mmRes.json()) as {
      error: { code: string; message: string; wireseal?: WiresealErrorContext };
    };
    expect(mmJson.error.code).toBe('user_credential_required');
    expect(mmJson.error.message).not.toContain('connect 1-Click OpenRouter OAuth');
    expect(mmJson.error.wireseal?.requiredProviders).toContain('modelscope');
    expect(mmJson.error.wireseal?.requiredProviders).toContain('runcrate');
    expect(mmJson.error.wireseal?.connectedProviders).toContain('openrouter');
    expect(mmJson.error.wireseal?.supportsOAuth).toBe(false);

    // 2. deepseek/deepseek-v4.1-flash-1214 with OpenRouter connected MUST NOT suggest OpenRouter OAuth
    const dsRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'deepseek/deepseek-v4.1-flash-1214',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
    );
    expect(dsRes.status).toBe(401);
    const dsJson = (await dsRes.json()) as typeof mmJson;
    expect(dsJson.error.message).not.toContain('connect 1-Click OpenRouter OAuth');
    expect(dsJson.error.wireseal?.connectedProviders).toContain('openrouter');

    // 3. Upstream 429 on z-ai/glm-5.3:free returns WiresealErrorContext, Retry-After, RateLimit-* headers, and records passive failure telemetry
    const glmRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'z-ai/glm-5.3:free',
          messages: [{ role: 'user', content: 'test 429' }],
        }),
      },
      env,
    );
    expect(glmRes.status).toBe(429);
    expect(glmRes.headers.get('retry-after')).toBe('37');
    expect(glmRes.headers.get('ratelimit-limit')).toBeTruthy();
    const glmJson = (await glmRes.json()) as { error: { wireseal?: WiresealErrorContext } };
    expect(glmJson.error.wireseal?.code).toBe('upstream_rate_limited');
    expect(glmJson.error.wireseal?.exhaustedProviders?.[0]?.provider).toBe('openrouter');
    expect(glmJson.error.wireseal?.exhaustedProviders?.[0]?.retryAfterSeconds).toBe(37);

    const telemetrySnap = getLiveTelemetrySnapshotForTests();
    const routeTelemetry = telemetrySnap?.modelProviders['z-ai/glm-5.3:free::openrouter'];
    expect(routeTelemetry?.rateLimit429Count24h ?? 0).toBe(0);
    expect(routeTelemetry?.consecutiveFailures ?? 0).toBe(0);

    // 4. Mid-stream SSE error frame includes error.wireseal in /v1/chat/completions and /v1/messages
    // First clear cooldown so OpenRouter is attempted again
    await app.request(
      'http://api.wireseal.dev/v1/account/cooldowns/clear',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearAll: true }),
      },
      env,
    );
    mode = 'sse_err';
    const ctxStream = createMockExecutionContext();
    const sseRes = await app.request(
      'http://api.wireseal.dev/v1/messages',
      {
        method: 'POST',
        headers: { 'x-api-key': rawKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'z-ai/glm-5.3:free',
          max_tokens: 64,
          stream: true,
          messages: [{ role: 'user', content: 'stream mid error' }],
        }),
      },
      env,
      ctxStream.executionCtx,
    );
    expect(sseRes.status).toBe(200);
    const sseText = await sseRes.text();
    await ctxStream.flushWaitUntil();
    expect(sseText).toContain('"wireseal":');
    expect(sseText).toContain('"upstream_rate_limited"');

    // 5. Media endpoint enforces :zdr fail-closed (422 zdr_route_unavailable) with WiresealErrorContext
    const mediaZdrRes = await app.request(
      'http://api.wireseal.dev/v1/images/generations',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'black-forest-labs/flux-3-image-klein:zdr',
          prompt: 'Strict ZDR image check',
        }),
      },
      env,
    );
    expect(mediaZdrRes.status).toBe(422);
    const mediaZdrJson = (await mediaZdrRes.json()) as {
      error: { code: string; wireseal?: WiresealErrorContext };
    };
    expect(mediaZdrJson.error.code).toBe('zdr_route_unavailable');
    expect(mediaZdrJson.error.wireseal?.code).toBe('zdr_route_unavailable');
  });

  it('enforces X-Wireseal-Zdr: true fail-closed alias (chat & media + CORS), skips pruned routes on <=4s micro-queue retry, avoids masking 401 on partial pruning, flushes cold-isolate failure telemetry, reflects models:health:v1 in /v1/status live-fallback, and preserves scoped key rateLimitMax across 429s', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_m2_gate2_regressions';
    await seedApiKeyInKv(kv, rawKey, {
      userId: 'user_m2_gate2',
      id: 'key_m2_gate2',
      rateLimitMax: 25,
    });
    const masterKey = 'master-secret-m2-gate2-32bytes!';
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    let nowMs = 1_766_600_000_000;

    // Seed partial-route pruning on nemotron (blockrun + kilo-gateway pruned; openrouter/others unpruned)
    // and full pruning on upstage/solar-mini-4-5-free
    const partialAndFullHealth: ModelHealthSnapshotV1 = {
      version: 1,
      updatedAt: '2026-12-25T10:00:00.000Z',
      probesExecuted: 3,
      models: {
        'nvidia/nemotron-3.5-lightning:free': {
          modelId: 'nvidia/nemotron-3.5-lightning:free',
          state: 'degraded',
          healthyRoutes: 6,
          totalRoutes: 8,
          consecutivePasses: 0,
          consecutiveFailures: 2,
          lastCheckedAt: '2026-12-25T10:00:00.000Z',
          routes: {
            'blockrun:nvidia/nemotron-3.5-lightning': {
              routeKey: 'blockrun:nvidia/nemotron-3.5-lightning',
              state: 'pruned',
              consecutivePasses: 0,
              consecutiveFailures: 2,
              lastCheckedAt: '2026-12-25T10:00:00.000Z',
              lastErrorCode: 'http_503',
              lastErrorMessage: 'BlockRun pruned',
              checkSource: 'synthetic-zero-signup',
            },
            'kilo-gateway:nvidia/nemotron-3.5-lightning:free': {
              routeKey: 'kilo-gateway:nvidia/nemotron-3.5-lightning:free',
              state: 'pruned',
              consecutivePasses: 0,
              consecutiveFailures: 2,
              lastCheckedAt: '2026-12-25T10:00:00.000Z',
              lastErrorCode: 'http_503',
              lastErrorMessage: 'Kilo pruned',
              checkSource: 'synthetic-zero-signup',
            },
          },
        },
        'upstage/solar-mini-4-5-free': {
          modelId: 'upstage/solar-mini-4-5-free',
          state: 'pruned',
          healthyRoutes: 0,
          totalRoutes: 2,
          consecutivePasses: 0,
          consecutiveFailures: 2,
          lastCheckedAt: '2026-12-25T10:00:00.000Z',
          prunedReason: 'Solar Mini pruned globally',
          routes: {
            'kilo-gateway:upstage/solar-mini-4-5-free': {
              routeKey: 'kilo-gateway:upstage/solar-mini-4-5-free',
              state: 'pruned',
              consecutivePasses: 0,
              consecutiveFailures: 2,
              lastCheckedAt: '2026-12-25T10:00:00.000Z',
              lastErrorCode: 'http_503',
              lastErrorMessage: 'Solar Mini pruned globally',
              checkSource: 'synthetic-zero-signup',
            },
          },
        },
      },
    };
    kv.seed(KV_MODELS_HEALTH_KEY, partialAndFullHealth);

    let inferenceHits = 0;
    const seenPostUrls: string[] = [];
    let upstreamMode: 'ok' | '429' = 'ok';

    const { state: doState } = createSqliteDoState();
    const coordinator = new QuotaCoordinatorDO(doState, createBaseTestEnv());
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
      QUOTA_DO: {
        idFromName: () => 'do_gate2',
        get: () => coordinator as never,
      },
    });

    const app = createGatewayApp({
      now: () => nowMs,
      sleepImpl: async (ms) => { nowMs += ms; },
      fetchImpl: async (input, init) => {
        const url = String(input);
        if ((init?.method ?? 'GET').toUpperCase() === 'POST') {
          inferenceHits += 1;
          seenPostUrls.push(url);
          if (upstreamMode === '429') {
            return new Response(
              JSON.stringify({ error: { message: 'Upstream 429 busy', type: 'rate_limit_error' } }),
              { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '19' } },
            );
          }
          const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
          return new Response(
            JSON.stringify({
              id: 'chatcmpl_gate2_ok',
              object: 'chat.completion',
              created: 1766600000,
              model: body.model,
              choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            data: [
              { id: 'nvidia/nemotron-3.5-lightning:free', pricing: { prompt: 0, completion: 0 } },
              { id: 'upstage/solar-mini-4-5-free', isFree: true },
            ],
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      },
    });

    // 1. CORS OPTIONS exposes X-Wireseal-Zdr & X-Wireseal-Zdr: true fails closed with 422 on wireseal/auto (empty vault, 0 upstream hits)
    const corsRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'OPTIONS',
        headers: { Origin: 'https://wireseal.dev', 'Access-Control-Request-Method': 'POST' },
      },
      env,
    );
    expect(corsRes.headers.get('access-control-allow-headers')).toContain('X-Wireseal-Zdr');

    const zdrAliasRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Zdr': 'true',
        },
        body: JSON.stringify({
          model: 'wireseal/auto',
          messages: [{ role: 'user', content: 'zdr alias check' }],
        }),
      },
      env,
    );
    expect(zdrAliasRes.status).toBe(422);
    expect(inferenceHits).toBe(0);
    const zdrAliasJson = (await zdrAliasRes.json()) as { error: { code: string; wireseal?: WiresealErrorContext } };
    expect(zdrAliasJson.error.code).toBe('zdr_route_unavailable');
    expect(zdrAliasJson.error.wireseal?.code).toBe('zdr_route_unavailable');
    expect(zdrAliasRes.headers.get('ratelimit-limit')).toBe('25');

    const mediaZdrAliasRes = await app.request(
      'http://api.wireseal.dev/v1/images/generations',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Zdr': 'true',
        },
        body: JSON.stringify({
          model: 'black-forest-labs/flux-3-image-klein',
          prompt: 'ZDR header alias check',
        }),
      },
      env,
    );
    expect(mediaZdrAliasRes.status).toBe(422);
    const mediaZdrAliasJson = (await mediaZdrAliasRes.json()) as { error: { code: string } };
    expect(mediaZdrAliasJson.error.code).toBe('zdr_route_unavailable');

    // 2. Partial-route pruning must NOT mask 401 user_credential_required on nvidia/nemotron-3.5-lightning:free
    const partialRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'nvidia/nemotron-3.5-lightning:free',
          messages: [{ role: 'user', content: 'partial pruning check' }],
        }),
      },
      env,
    );
    expect(partialRes.status).toBe(401);
    const partialJson = (await partialRes.json()) as { error: { code: string } };
    expect(partialJson.error.code).toBe('user_credential_required');
    expect(partialRes.headers.get('ratelimit-limit')).toBe('25');

    // 3. /v1/status live-fallback reflects models:health:v1 pruning consistently
    const statusRes = await app.request('http://api.wireseal.dev/v1/status', {}, env);
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      source: string;
      models: Record<string, { liveAvailable: boolean; verificationState: string; activeProvider: string }>;
    };
    expect(statusJson.source).toBe('live-fallback');
    expect(statusJson.models['upstage/solar-mini-4-5-free']?.liveAvailable).toBe(false);
    expect(statusJson.models['upstage/solar-mini-4-5-free']?.verificationState).toBe('offline');
    expect(statusJson.models['nvidia/nemotron-3.5-lightning:free']?.liveAvailable).toBe(true);
    expect(statusJson.models['nvidia/nemotron-3.5-lightning:free']?.activeProvider).not.toBe('blockrun');
    expect(statusJson.models['nvidia/nemotron-3.5-lightning:free']?.activeProvider).not.toBe('kilo-gateway');

    // 4. <=4s micro-queue retry skips pruned blockrun route and uses cooled kilo-gateway route
    resetModelStatusCacheForTests();
    resetCatalogSyncCacheForTests();
    const microHealth: ModelHealthSnapshotV1 = {
      ...partialAndFullHealth,
      models: {
        'nvidia/nemotron-3.5-lightning:free': {
          modelId: 'nvidia/nemotron-3.5-lightning:free',
          state: 'degraded',
          healthyRoutes: 7,
          totalRoutes: 8,
          consecutivePasses: 0,
          consecutiveFailures: 2,
          lastCheckedAt: '2026-12-25T10:00:00.000Z',
          routes: {
            'blockrun:nvidia/nemotron-3.5-lightning': {
              routeKey: 'blockrun:nvidia/nemotron-3.5-lightning',
              state: 'pruned',
              consecutivePasses: 0,
              consecutiveFailures: 2,
              lastCheckedAt: '2026-12-25T10:00:00.000Z',
              lastErrorCode: 'http_503',
              lastErrorMessage: 'BlockRun pruned',
              checkSource: 'synthetic-zero-signup',
            },
          },
        },
      },
    };
    kv.seed(KV_MODELS_HEALTH_KEY, microHealth);
    await coordinator.setCooldown({
      userId: 'user_m2_gate2',
      provider: 'kilo-gateway',
      keyLabel: 'zero-signup-default',
      durationSeconds: 30,
      reason: 'upstream_429',
      nowMs: nowMs - 28_000,
    });
    seenPostUrls.length = 0;
    const microQueueRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'nvidia/nemotron-3.5-lightning:free',
          messages: [{ role: 'user', content: 'micro-queue skip pruned' }],
        }),
      },
      env,
    );
    expect(microQueueRes.status).toBe(200);
    expect(microQueueRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('kilo-gateway');
    expect(Number(microQueueRes.headers.get(WIRESEAL_HEADERS.QUEUED_MS))).toBeGreaterThan(0);
    expect(seenPostUrls).toHaveLength(1);
    expect(seenPostUrls[0]).toContain('kilo.ai');
    expect(seenPostUrls.some((u) => u.includes('blockrun'))).toBe(false);

    // 5. Cold-isolate passive failure telemetry flush & scoped key rateLimitMax=25 preserved on upstream 429 & DO cooldown 429
    // Restrict to only kilo-gateway via header and force upstream 429 on a fresh cold isolate
    resetLiveTelemetryForTests();
    upstreamMode = '429';
    const ctx429 = createMockExecutionContext();
    const upstream429Res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'kilo-gateway',
        },
        body: JSON.stringify({
          model: 'nvidia/nemotron-3.5-lightning:free',
          messages: [{ role: 'user', content: 'trigger upstream 429' }],
        }),
      },
      env,
      ctx429.executionCtx,
    );
    expect(upstream429Res.status).toBe(429);
    expect(upstream429Res.headers.get('ratelimit-limit')).toBe('25');
    expect(upstream429Res.headers.get('ratelimit-remaining')).toBe('0');
    await ctx429.flushWaitUntil();

    // Cold-isolate failure MUST have flushed immediately to KV observatory:telemetry:v1
    const rawTelemetry = await kv.get<{ modelProviders: Record<string, { rateLimit429Count24h: number; consecutiveFailures: number }> }>(
      'observatory:telemetry:v1',
      'json',
    );
    expect(rawTelemetry?.modelProviders['nvidia/nemotron-3.5-lightning:free::kilo-gateway']?.rateLimit429Count24h).toBeGreaterThanOrEqual(1);
    expect(rawTelemetry?.modelProviders['nvidia/nemotron-3.5-lightning:free::kilo-gateway']?.consecutiveFailures).toBeGreaterThanOrEqual(1);

    // Follow-up request hits DO cooldown 429 and MUST still preserve RateLimit-Limit: 25
    const cooldown429Res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'kilo-gateway',
        },
        body: JSON.stringify({
          model: 'nvidia/nemotron-3.5-lightning:free',
          messages: [{ role: 'user', content: 'trigger cooldown 429' }],
        }),
      },
      env,
    );
    expect(cooldown429Res.status).toBe(429);
    expect(cooldown429Res.headers.get('ratelimit-limit')).toBe('25');
    expect(cooldown429Res.headers.get('ratelimit-remaining')).toBe('0');
  });

  it('reports 503 model_offline (never misleading 401) when a user personal connected provider is pruned, and evicts isolate credential RAM cache on /v1/account/cooldowns/clear', async () => {
    const signing = await createTestSigningEnv();
    const kv = new MockKVNamespace();
    const userId = 'user_orca_regression';
    const rawKey = ['wsl_live', 'orca_regression_1234567890'].join('_');
    const masterKey = Buffer.alloc(32, 0x4b).toString('base64');
    await seedApiKeyInKv(kv, rawKey, { userId, id: 'key_orca_reg' });

    const encOrca = await encryptSecret(
      ['sk', 'orca', 'fixture-token'].join('-'),
      masterKey,
      `${userId}:orcarouter`,
    );
    const encOr = await encryptSecret(
      ['sk', 'or', 'v1', 'fixture-token'].join('-'),
      masterKey,
      `${userId}:openrouter`,
    );

    // 1. Seed initial KV with ONLY openrouter (warming isolate RAM cache)
    kv.seed(`${KV_ENCRYPTED_CREDS_PREFIX}${userId}`, {
      version: 1,
      rows: [
        {
          provider: 'openrouter',
          keyLabel: 'primary',
          credentialType: 'oauth-openrouter',
          ciphertext: encOr.ciphertext,
          iv: encOr.iv,
          authTag: encOr.authTag,
          expiresAt: null,
          createdAtMs: Date.now() - 10_000,
        },
      ],
    });

    const app = createGatewayApp({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            id: 'cmpl_orca_ok',
            model: 'deepseek/deepseek-v4.1-flash-1214-free',
            choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    });

    const env = createBaseTestEnv({
      WIRESEAL_ED25519_PRIVATE_KEY: signing.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: signing.keyId,
      GATEWAY_KV: kv,
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
      INTERNAL_VERIFIER_SECRET: 'internal-secret-orca-test',
    });

    // Warm isolate cache before OrcaRouter is connected -> 401 user_credential_required
    const beforeConnectRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'deepseek/deepseek-v4.1-flash-1214',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
    );
    expect(beforeConnectRes.status).toBe(401);

    // 2. Simulate user connecting OrcaRouter in /keys: KV now has openrouter + orcarouter,
    //    and web calls POST /v1/account/cooldowns/clear -> must evict isolate RAM cache immediately!
    kv.seed(`${KV_ENCRYPTED_CREDS_PREFIX}${userId}`, {
      version: 1,
      rows: [
        {
          provider: 'openrouter',
          keyLabel: 'primary',
          credentialType: 'oauth-openrouter',
          ciphertext: encOr.ciphertext,
          iv: encOr.iv,
          authTag: encOr.authTag,
          expiresAt: null,
          createdAtMs: Date.now() - 10_000,
        },
        {
          provider: 'orcarouter',
          keyLabel: 'primary',
          credentialType: 'oauth-orcarouter',
          ciphertext: encOrca.ciphertext,
          iv: encOrca.iv,
          authTag: encOrca.authTag,
          expiresAt: null,
          createdAtMs: Date.now(),
        },
      ],
    });
    const clearRes = await app.request(
      'http://api.wireseal.dev/v1/account/cooldowns/clear',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Wireseal-Internal-Secret': 'internal-secret-orca-test',
        },
        body: JSON.stringify({ userId, provider: 'orcarouter', keyLabel: 'primary' }),
      },
      env,
    );
    expect(clearRes.status).toBe(200);

    // Next request MUST immediately see OrcaRouter and succeed with 200 (zero stale isolate wait!)
    const afterConnectRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'deepseek/deepseek-v4.1-flash-1214',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
    );
    expect(afterConnectRes.status).toBe(200);

    // 3. If the user's personally connected OrcaRouter route IS structurally pruned in models:health:v1,
    //    router MUST return 503 model_offline (naming OrcaRouter Free), NEVER lying with 401 asking them to connect OrcaRouter!
    const prunedHealth: ModelHealthSnapshotV1 = {
      version: 1,
      updatedAt: new Date().toISOString(),
      probesExecuted: 1,
      models: {
        'deepseek/deepseek-v4.1-flash-1214': {
          modelId: 'deepseek/deepseek-v4.1-flash-1214',
          state: 'healthy',
          healthyRoutes: 8,
          totalRoutes: 9,
          consecutivePasses: 1,
          consecutiveFailures: 0,
          lastCheckedAt: new Date().toISOString(),
          routes: {
            'orcarouter:deepseek/deepseek-v4.1-flash-1214-free': {
              routeKey: 'orcarouter:deepseek/deepseek-v4.1-flash-1214-free',
              state: 'pruned',
              consecutivePasses: 0,
              consecutiveFailures: 3,
              lastCheckedAt: new Date().toISOString(),
              lastErrorCode: 'upstream_410',
              lastErrorMessage: 'Upstream route permanently removed',
              checkSource: 'passive-gateway',
            },
          },
        },
      },
    };
    kv.seed(KV_MODELS_HEALTH_KEY, prunedHealth);
    resetCatalogSyncCacheForTests();

    const offlineRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'deepseek/deepseek-v4.1-flash-1214',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
    );
    expect(offlineRes.status).toBe(503);
    const offlineJson = (await offlineRes.json()) as { error: { code: string; message: string } };
    expect(offlineJson.error.code).toBe('model_offline');
    expect(offlineJson.error.message).toContain('OrcaRouter');
  });
});
