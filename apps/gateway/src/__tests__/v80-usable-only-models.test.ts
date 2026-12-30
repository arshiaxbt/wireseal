// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  ELITE_MODELS,
  encryptSecret,
  MEDIA_MODELS,
  MEDIA_SEMANTIC_ALIASES,
  SEMANTIC_ALIASES,
  WIRESEAL_HEADERS,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type ModelHealthSnapshotV1,
  type UserRoutingPreset,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import {
  KV_ENCRYPTED_CREDS_PREFIX,
  KV_POOL_PREFERENCES_PREFIX,
  resetAuthCachesForTests,
} from '../lib/auth.js';
import {
  KV_MODELS_HEALTH_KEY,
  OPENROUTER_MODELS_API_URL,
  recordProviderMaintenanceOutage,
  resetCatalogSyncCacheForTests,
} from '../lib/catalog-sync.js';
import { COARENA_MODELS_API_URL, VAAYA_MODELS_API_URL } from './catalog-fixtures.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { resetModelStatusCacheForTests } from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import { resetStatusRouteCacheForTests } from '../routes/status.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

interface ModelsListResponse {
  object: string;
  catalog_filter: 'usable_only' | 'all';
  total_live_models: number;
  authenticated_user?: string;
  connected_providers?: string[];
  data: Array<{
    id: string;
    access_mode?: string;
    is_alias?: boolean;
    is_combo?: boolean;
    is_media?: boolean;
    liveAvailable?: boolean;
    live_available?: boolean;
    x_accessible?: boolean;
    routes?: Array<{ provider: string; live_available: boolean }>;
  }>;
}

interface McpListLiveModelsPayload {
  generatedAt: string;
  catalogFilter: 'usable_only' | 'all';
  totalLiveModels: number;
  connectedProviders?: string[];
  filters: {
    category: string | null;
    zdr_only: boolean;
    connected_only: boolean;
    include_unconnected: boolean;
  };
  modelCount: number;
  hint?: string;
  models: Array<{
    id: string;
    liveAvailable: boolean;
    live_available: boolean;
    routes: Array<{ provider: string; live_available: boolean }>;
    accessible?: boolean;
    providers: string[];
  }>;
  aliases: Array<{ id: string }>;
  combos?: Array<{ id: string }>;
}

const FALLBACK_CATALOG_FETCH: typeof globalThis.fetch = async () =>
  new Response('Unauthorized', { status: 401 });

describe('V8.0 Default Usable-Only Model Filtering (/v1/models, /api/models & MCP wireseal_list_live_models)', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetModelStatusCacheForTests();
    resetSigningKeyCacheForTests();
    resetStatusRouteCacheForTests();
  });

  it('1. returns ONLY enabled Free Cloud models + usable aliases by default for authenticated wsl_live_ users with zero BYOK keys', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_v80_zero_byok_user';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v80_1', userId: 'user_v80_zero_byok' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const app = createGatewayApp({
      fetchImpl: FALLBACK_CATALOG_FETCH,
      now: () => Date.parse('2026-12-25T11:00:00.000Z'),
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const expectedZeroSignupIds = ALL_MODELS.filter((m) =>
      m.routes.some((r) => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider)),
    )
      .map((m) => m.id)
      .sort();
    expect(expectedZeroSignupIds.length).toBeGreaterThan(0);

    for (const path of ['/v1/models', '/api/models']) {
      const res = await app.request(
        `http://api.wireseal.dev${path}`,
        { headers: { Authorization: `Bearer ${rawKey}` } },
        env,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, no-store');

      const body = (await res.json()) as ModelsListResponse;
      expect(body.catalog_filter).toBe('usable_only');
      expect(body.total_live_models).toBe(ALL_MODELS.length);
      expect([...(body.connected_providers ?? [])].sort()).toEqual([
        'aihorde',
        'blockrun',
        'kilo-gateway',
      ]);

      const nonAliasModels = body.data.filter((m) => !m.is_alias);
      const aliasModels = body.data.filter((m) => m.is_alias);
      expect(nonAliasModels.map((m) => m.id).sort()).toEqual(expectedZeroSignupIds);
      expect(body.data.every((m) => m.x_accessible === true)).toBe(true);
      expect(aliasModels.length).toBe(SEMANTIC_ALIASES.length);

      // Strictly ZERO locked Google AI / Groq / CoArena-only models!
      expect(body.data.find((m) => m.id === 'google/gemini-helium')).toBeUndefined();
      expect(body.data.find((m) => m.id === 'qwen/qwen3.8-27b')).toBeUndefined();
      expect(body.data.find((m) => m.id === 'openai/gpt-6.2-sol')).toBeUndefined();
    }
  });

  it('2. hides models exclusive to a disabled Free Cloud pool immediately via KV pool preferences', async () => {
    const kv = new MockKVNamespace();
    const userId = 'user_v80_pool_optout';
    const rawKey = 'wsl_live_v80_pool_optout_key';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v80_2', userId });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const app = createGatewayApp({
      fetchImpl: FALLBACK_CATALOG_FETCH,
      now: () => Date.parse('2026-12-25T11:05:00.000Z'),
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // Disable kilo-gateway via pool preferences API
    const disableKiloRes = await app.request(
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
    expect(disableKiloRes.status).toBe(200);

    const afterDisableRes = await app.request(
      'http://api.wireseal.dev/v1/models',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    expect(afterDisableRes.status).toBe(200);
    const afterDisable = (await afterDisableRes.json()) as ModelsListResponse;
    expect(afterDisable.catalog_filter).toBe('usable_only');
    expect([...(afterDisable.connected_providers ?? [])].sort()).toEqual(['aihorde', 'blockrun']);

    // Kilo-exclusive Free Cloud models vanish immediately
    expect(afterDisable.data.find((m) => m.id === 'upstage/solar-mini-4-5-free')).toBeUndefined();
    expect(afterDisable.data.find((m) => m.id === 'scaledown/toolcall:free')).toBeUndefined();
    expect(
      afterDisable.data.find((m) => m.id === 'prime-intellect/intellect-4:free'),
    ).toBeUndefined();

    // BlockRun & AI Horde models remain ready
    expect(afterDisable.data.find((m) => m.id === 'thinkingmachines/inkling-2-small')).toBeDefined();
    expect(afterDisable.data.find((m) => m.id === 'qwen/qwen4-35b-a3b')).toBeDefined();

    // Disabling ALL 3 zero-signup pools with 0 BYOK keys returns empty usable catalog (0 models, 0 aliases)
    const disableAllRes = await app.request(
      'http://api.wireseal.dev/v1/account/pool-preferences',
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          disabledZeroSignupPools: ['kilo-gateway', 'blockrun', 'aihorde'],
        }),
      },
      env,
    );
    expect(disableAllRes.status).toBe(200);

    const emptyRes = await app.request(
      'http://api.wireseal.dev/v1/models',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    expect(emptyRes.status).toBe(200);
    const emptyBody = (await emptyRes.json()) as ModelsListResponse;
    expect(emptyBody.catalog_filter).toBe('usable_only');
    expect(emptyBody.total_live_models).toBe(ALL_MODELS.length);
    expect(emptyBody.connected_providers).toEqual([]);
    expect(emptyBody.data).toEqual([]);
  });

  it('3. surfaces Google AI & Groq models alongside enabled Free Cloud models when connected in vault', async () => {
    const kv = new MockKVNamespace();
    const userId = 'user_v80_google_groq';
    const rawKey = 'wsl_live_v80_google_groq_key';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v80_3', userId });

    const masterKey = Buffer.alloc(32, 0x42).toString('base64');
    const encGoogle = await encryptSecret('AIzaSyTestGoogleKey123', masterKey, `${userId}:google-ai-studio`);
    const encGroq = await encryptSecret('gsk_test_groq_key_456', masterKey, `${userId}:groq`);
    kv.seed(`${KV_ENCRYPTED_CREDS_PREFIX}${userId}`, {
      version: 1,
      rows: [
        {
          provider: 'google-ai-studio',
          keyLabel: 'primary',
          credentialType: 'byok',
          ciphertext: encGoogle.ciphertext,
          iv: encGoogle.iv,
          authTag: encGoogle.authTag,
          expiresAt: null,
          createdAtMs: 1_766_500_000_000,
        },
        {
          provider: 'groq',
          keyLabel: 'primary',
          credentialType: 'byok',
          ciphertext: encGroq.ciphertext,
          iv: encGroq.iv,
          authTag: encGroq.authTag,
          expiresAt: null,
          createdAtMs: 1_766_500_000_000,
        },
      ],
    });

    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const app = createGatewayApp({
      fetchImpl: FALLBACK_CATALOG_FETCH,
      now: () => Date.parse('2026-12-25T11:10:00.000Z'),
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const res = await app.request(
      'http://api.wireseal.dev/v1/models',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as ModelsListResponse;
    expect(body.catalog_filter).toBe('usable_only');
    expect([...(body.connected_providers ?? [])].sort()).toEqual([
      'aihorde',
      'blockrun',
      'google-ai-studio',
      'groq',
      'kilo-gateway',
    ]);

    // Connected Google AI & Groq models appear right alongside Free Cloud models
    expect(body.data.find((m) => m.id === 'google/gemini-helium')?.x_accessible).toBe(true);
    expect(body.data.find((m) => m.id === 'qwen/qwen3.8-27b')?.x_accessible).toBe(true);
    expect(body.data.find((m) => m.id === 'upstage/solar-mini-4-5-free')?.x_accessible).toBe(true);
    expect(body.data.find((m) => m.id === 'thinkingmachines/inkling-2-small')?.x_accessible).toBe(
      true,
    );

    // Still excludes unconnected CoArena-only models
    expect(body.data.find((m) => m.id === 'openai/gpt-6.2-sol')).toBeUndefined();
  });

  it('4. supports ?include_unconnected=true, ?all=true, ?all=1, ?connected_only=false, and does not empty-filter anonymous playground tokens', async () => {
    const kv = new MockKVNamespace();
    const userId = 'user_v80_opt_out_filter';
    const rawKey = 'wsl_live_v80_opt_out_filter_key';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v80_4', userId });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const app = createGatewayApp({
      fetchImpl: async (input) => {
        if (String(input).includes('challenges.cloudflare.com/turnstile')) {
          return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('Unauthorized', { status: 401 });
      },
      now: () => Date.parse('2026-12-25T11:15:00.000Z'),
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      TURNSTILE_SECRET_KEY: 'turnstile_test_secret',
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    for (const query of [
      '?include_unconnected=true',
      '?include_unconnected=1',
      '?all=true',
      '?all=1',
      '?connected_only=false',
    ]) {
      const res = await app.request(
        `http://api.wireseal.dev/v1/models${query}`,
        { headers: { Authorization: `Bearer ${rawKey}` } },
        env,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, no-store');

      const body = (await res.json()) as ModelsListResponse;
      expect(body.catalog_filter).toBe('all');
      expect(body.total_live_models).toBe(ALL_MODELS.length);
      expect(body.data.filter((m) => !m.is_alias)).toHaveLength(ALL_MODELS.length);

      // Accurate x_accessible booleans
      expect(body.data.find((m) => m.id === 'upstage/solar-mini-4-5-free')?.x_accessible).toBe(
        true,
      );
      expect(body.data.find((m) => m.id === 'google/gemini-helium')?.x_accessible).toBe(false);
    }

    // Anonymous playground token cannot use zero-signup cloud pools -> must NOT default to empty!
    const playRes = await app.request(
      'http://api.wireseal.dev/v1/models',
      { headers: { 'X-Wireseal-Playground-Token': 'valid_turnstile_tok' } },
      env,
    );
    expect(playRes.status).toBe(200);
    expect(playRes.headers.get('cache-control')).toBe('private, no-store');
    const playBody = (await playRes.json()) as ModelsListResponse;
    expect(playBody.catalog_filter).toBe('all');
    expect(playBody.data.filter((m) => !m.is_alias)).toHaveLength(ALL_MODELS.length);
  });

  it('5. preserves full public catalog & public Cache-Control for unauthenticated GET /v1/models', async () => {
    const kv = new MockKVNamespace();
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const app = createGatewayApp({
      fetchImpl: FALLBACK_CATALOG_FETCH,
      now: () => Date.parse('2026-12-25T11:20:00.000Z'),
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const ctx = createMockExecutionContext();
    const res = await app.request('http://api.wireseal.dev/v1/models', {}, env, ctx.executionCtx);
    await ctx.flushWaitUntil();

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(
      'public, s-maxage=30, stale-while-revalidate=60',
    );
    const body = (await res.json()) as ModelsListResponse;
    expect(body.catalog_filter).toBe('all');
    expect(body.total_live_models).toBe(ALL_MODELS.length);
    expect(body.authenticated_user).toBeUndefined();
    expect(body.connected_providers).toBeUndefined();
    expect(body.data.filter((m) => !m.is_alias)).toHaveLength(ALL_MODELS.length);
    expect(body.data.find((m) => m.id === 'google/gemini-helium')).toBeDefined();
    expect(body.data.find((m) => m.id === 'openai/gpt-6.2-sol')).toBeDefined();
  });

  it('6. enforces per-route offline & health pruning accuracy (dual-route model stays hidden if only user-connected route is offline/pruned)', async () => {
    const kv = new MockKVNamespace();
    const userId = 'user_v80_per_route_offline';
    const rawKey = 'wsl_live_v80_per_route_offline_key';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v80_6', userId });
    const nowMs = Date.parse('2026-12-25T11:25:00.000Z');
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    // User ONLY connected coarena + vaaya (via explicit test vault override, so zero-signup pools aren't mixed in)
    const app = createGatewayApp({
      fetchImpl: async (input) => {
        const url = String(input);
        if (url === COARENA_MODELS_API_URL) {
          return new Response(JSON.stringify({ object: 'list', data: [] }), {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'x-coarena-model-api': 'switched-off',
            },
          });
        }
        if (url === VAAYA_MODELS_API_URL) {
          return new Response('maintenance', { status: 503 });
        }
        if (url === OPENROUTER_MODELS_API_URL) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 'google/gemma-4-26b-a4b-it:free',
                  pricing: { prompt: '0', completion: '0' },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('Unauthorized', { status: 401 });
      },
      now: () => nowMs,
      resolveUserCredentials: async () => [
        { provider: 'coarena', keyLabel: 'primary', apiKey: 'coarena_key_1', quotaSource: 'byok' },
        { provider: 'vaaya', keyLabel: 'primary', apiKey: 'vaaya_key_1', quotaSource: 'byok' },
      ],
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // Public catalog STILL lists multi-route google/gemma-4-26b-a4b-it:free (because google-ai-studio/cloudflare remain live)
    const publicRes = await app.request('http://api.wireseal.dev/v1/models', {}, env);
    expect(publicRes.status).toBe(200);
    const publicBody = (await publicRes.json()) as ModelsListResponse;
    const publicGemma = publicBody.data.find((m) => m.id === 'google/gemma-4-26b-a4b-it:free');
    expect(publicGemma).toBeDefined();
    expect(publicGemma?.routes?.find((r) => r.provider === 'vaaya')?.live_available).toBe(false);
    expect(
      publicGemma?.routes?.find((r) => r.provider === 'google-ai-studio')?.live_available,
    ).toBe(true);

    // Authenticated user who ONLY connected offline coarena + offline vaaya MUST NOT see google/gemma-4-26b-a4b-it:free or openai/gpt-6.2-sol!
    const authRes = await app.request(
      'http://api.wireseal.dev/v1/models',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    expect(authRes.status).toBe(200);
    const authBody = (await authRes.json()) as ModelsListResponse;
    expect(authBody.catalog_filter).toBe('usable_only');
    expect(authBody.data.find((m) => m.id === 'google/gemma-4-26b-a4b-it:free')).toBeUndefined();
    expect(authBody.data.find((m) => m.id === 'openai/gpt-6.2-sol')).toBeUndefined();
    expect(authBody.data).toEqual([]);

    // With ?include_unconnected=true, google/gemma-4-26b-a4b-it:free appears with x_accessible: false (honest!)
    const authAllRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_unconnected=true',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    const authAllBody = (await authAllRes.json()) as ModelsListResponse;
    expect(
      authAllBody.data.find((m) => m.id === 'google/gemma-4-26b-a4b-it:free')?.x_accessible,
    ).toBe(false);

    // Now test route-level models:health:v1 pruning for a user with ONLY blockrun enabled:
    resetCatalogSyncCacheForTests();
    resetAuthCachesForTests();
    const kvHealth = new MockKVNamespace();
    const userHealthId = 'user_v80_health_route';
    const healthKey = 'wsl_live_v80_health_route_key';
    await seedApiKeyInKv(kvHealth, healthKey, { id: 'key_v80_6b', userId: userHealthId });
    kvHealth.seed(`${KV_POOL_PREFERENCES_PREFIX}${userHealthId}`, {
      disabledZeroSignupPools: ['kilo-gateway', 'aihorde'],
    });
    const healthSnapshot: ModelHealthSnapshotV1 = {
      version: 1,
      updatedAt: '2026-12-25T11:25:00.000Z',
      probesExecuted: 2,
      models: {
        'nvidia/nemotron-3.5-lightning:free': {
          modelId: 'nvidia/nemotron-3.5-lightning:free',
          state: 'degraded',
          healthyRoutes: 3,
          totalRoutes: 4,
          consecutivePasses: 0,
          consecutiveFailures: 2,
          lastCheckedAt: '2026-12-25T11:25:00.000Z',
          routes: {
            'blockrun:nvidia/nemotron-3.5-lightning': {
              routeKey: 'blockrun:nvidia/nemotron-3.5-lightning',
              state: 'pruned',
              consecutivePasses: 0,
              consecutiveFailures: 2,
              lastCheckedAt: '2026-12-25T11:25:00.000Z',
              lastErrorCode: 'http_503',
              lastErrorMessage: 'BlockRun route pruned',
              checkSource: 'synthetic-zero-signup',
            },
          },
        },
      },
    };
    kvHealth.seed(KV_MODELS_HEALTH_KEY, healthSnapshot);

    const appHealth = createGatewayApp({
      fetchImpl: FALLBACK_CATALOG_FETCH,
      now: () => nowMs,
    });
    const envHealth = createBaseTestEnv({
      GATEWAY_KV: kvHealth,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const healthUserRes = await appHealth.request(
      'http://api.wireseal.dev/v1/models',
      { headers: { Authorization: `Bearer ${healthKey}` } },
      envHealth,
    );
    expect(healthUserRes.status).toBe(200);
    const healthUserBody = (await healthUserRes.json()) as ModelsListResponse;
    expect(healthUserBody.connected_providers).toEqual(['blockrun']);
    // Pruned on user's ONLY connected route (blockrun) -> hidden!
    expect(
      healthUserBody.data.find((m) => m.id === 'nvidia/nemotron-3.5-lightning:free'),
    ).toBeUndefined();
    // Other healthy blockrun models remain visible!
    expect(
      healthUserBody.data.find((m) => m.id === 'thinkingmachines/inkling-2-small'),
    ).toBeDefined();
  });

  it('7. applies default usable-only filtering to media models (?include_media=true, ?modality=, ?tab_group=) & media aliases when authenticated', async () => {
    const kv = new MockKVNamespace();
    const userZeroId = 'user_v80_media_zero';
    const rawKeyZero = 'wsl_live_v80_media_zero_key';
    await seedApiKeyInKv(kv, rawKeyZero, { id: 'key_v80_7a', userId: userZeroId });

    const userGroqId = 'user_v80_media_groq';
    const rawKeyGroq = 'wsl_live_v80_media_groq_key';
    await seedApiKeyInKv(kv, rawKeyGroq, { id: 'key_v80_7b', userId: userGroqId });

    const masterKey = Buffer.alloc(32, 0x77).toString('base64');
    const encGroq = await encryptSecret('gsk_media_groq_key', masterKey, `${userGroqId}:groq`);
    kv.seed(`${KV_ENCRYPTED_CREDS_PREFIX}${userGroqId}`, {
      version: 1,
      rows: [
        {
          provider: 'groq',
          keyLabel: 'primary',
          credentialType: 'byok',
          ciphertext: encGroq.ciphertext,
          iv: encGroq.iv,
          authTag: encGroq.authTag,
          expiresAt: null,
          createdAtMs: 1_766_500_000_000,
        },
      ],
    });

    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const app = createGatewayApp({
      fetchImpl: FALLBACK_CATALOG_FETCH,
      now: () => Date.parse('2026-12-25T11:30:00.000Z'),
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // A. Zero BYOK user: ?include_media=true returns 0 media models & 0 media aliases (Free Cloud pools have no media routes)
    const zeroMediaRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_media=true',
      { headers: { Authorization: `Bearer ${rawKeyZero}` } },
      env,
    );
    expect(zeroMediaRes.status).toBe(200);
    const zeroMediaBody = (await zeroMediaRes.json()) as ModelsListResponse;
    expect(zeroMediaBody.catalog_filter).toBe('usable_only');
    expect(zeroMediaBody.total_live_models).toBe(ALL_MODELS.length + MEDIA_MODELS.length);
    expect(zeroMediaBody.data.filter((m) => m.is_media)).toEqual([]);

    // B. Groq-connected user: ?include_media=true returns ONLY Groq's 2 audio media models + wireseal/tts & wireseal/stt!
    const groqMediaRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_media=true',
      { headers: { Authorization: `Bearer ${rawKeyGroq}` } },
      env,
    );
    expect(groqMediaRes.status).toBe(200);
    const groqMediaBody = (await groqMediaRes.json()) as ModelsListResponse;
    expect(groqMediaBody.catalog_filter).toBe('usable_only');
    const groqMediaNonAliases = groqMediaBody.data
      .filter((m) => m.is_media && !m.is_alias)
      .map((m) => m.id)
      .sort();
    const groqMediaAliases = groqMediaBody.data
      .filter((m) => m.is_media && m.is_alias)
      .map((m) => m.id)
      .sort();
    expect(groqMediaNonAliases).toEqual([
      'canopylabs/orpheus-v1-english',
      'openai/whisper-large-v3-turbo',
    ]);
    expect(groqMediaAliases).toEqual(['wireseal/stt', 'wireseal/tts']);
    expect(groqMediaBody.data.find((m) => m.id === 'wireseal/image')).toBeUndefined();

    // C. ?modality=image for Groq-only user -> empty (Groq has no image route), while ?modality=image&include_unconnected=true returns full image catalog!
    const groqImgRes = await app.request(
      'http://api.wireseal.dev/v1/models?modality=image',
      { headers: { Authorization: `Bearer ${rawKeyGroq}` } },
      env,
    );
    const groqImgBody = (await groqImgRes.json()) as ModelsListResponse;
    expect(groqImgBody.catalog_filter).toBe('usable_only');
    expect(groqImgBody.total_live_models).toBe(4);
    expect(groqImgBody.data).toEqual([]);

    const groqAllMediaRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_media=true&include_unconnected=true',
      { headers: { Authorization: `Bearer ${rawKeyGroq}` } },
      env,
    );
    const groqAllMediaBody = (await groqAllMediaRes.json()) as ModelsListResponse;
    expect(groqAllMediaBody.catalog_filter).toBe('all');
    expect(groqAllMediaBody.data.filter((m) => m.is_media && !m.is_alias)).toHaveLength(
      MEDIA_MODELS.length,
    );
    expect(groqAllMediaBody.data.filter((m) => m.is_media && m.is_alias)).toHaveLength(
      MEDIA_SEMANTIC_ALIASES.length,
    );
    expect(
      groqAllMediaBody.data.find((m) => m.id === 'canopylabs/orpheus-v1-english')?.x_accessible,
    ).toBe(true);
    expect(
      groqAllMediaBody.data.find((m) => m.id === 'black-forest-labs/flux-3-image-klein')
        ?.x_accessible,
    ).toBe(false);
    expect(groqAllMediaBody.data.find((m) => m.id === 'wireseal/tts')?.x_accessible).toBe(true);
    expect(groqAllMediaBody.data.find((m) => m.id === 'wireseal/image')?.x_accessible).toBe(false);
  });

  it('8. defaults MCP wireseal_list_live_models to usable-only for authenticated callers, supports include_unconnected, emits zero-model hint, and enforces outages/health pruning', async () => {
    const kv = new MockKVNamespace();
    const userId = 'user_v80_mcp';
    const rawKey = 'wsl_live_v80_mcp_key';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v80_8', userId });
    const nowMs = Date.parse('2026-12-25T11:35:00.000Z');
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // Mark upstage/solar-mini-4-5-free as health-pruned AND coarena as active passive outage!
    await recordProviderMaintenanceOutage(env, 'coarena', 'maintenance', nowMs);
    const healthSnapshot: ModelHealthSnapshotV1 = {
      version: 1,
      updatedAt: '2026-12-25T11:35:00.000Z',
      probesExecuted: 2,
      models: {
        'upstage/solar-mini-4-5-free': {
          modelId: 'upstage/solar-mini-4-5-free',
          state: 'pruned',
          healthyRoutes: 0,
          totalRoutes: 2,
          consecutivePasses: 0,
          consecutiveFailures: 2,
          lastCheckedAt: '2026-12-25T11:35:00.000Z',
          prunedReason: 'Consecutive 503s',
          routes: {
            'kilo-gateway:upstage/solar-mini-4-5-free': {
              routeKey: 'kilo-gateway:upstage/solar-mini-4-5-free',
              state: 'pruned',
              consecutivePasses: 0,
              consecutiveFailures: 2,
              lastCheckedAt: '2026-12-25T11:35:00.000Z',
              lastErrorCode: 'http_503',
              lastErrorMessage: '503',
              checkSource: 'synthetic-zero-signup',
            },
          },
        },
      },
    };
    kv.seed(KV_MODELS_HEALTH_KEY, healthSnapshot);

    const app = createGatewayApp({
      fetchImpl: FALLBACK_CATALOG_FETCH,
      now: () => nowMs,
    });

    const callListModels = async (
      args: Record<string, unknown>,
      authHeader?: string,
    ): Promise<McpListLiveModelsPayload> => {
      const res = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(authHeader ? { Authorization: authHeader } : {}),
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 'mcp-v80',
            method: 'tools/call',
            params: { name: 'wireseal_list_live_models', arguments: args },
          }),
        },
        env,
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        result: { structuredContent: McpListLiveModelsPayload };
      };
      return json.result.structuredContent;
    };

    // 8A. Verify tools/list exposes include_unconnected in inputSchema
    const toolsListRes = await app.request(
      'http://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'tl', method: 'tools/list' }),
      },
      env,
    );
    const toolsListJson = (await toolsListRes.json()) as {
      result: {
        tools: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }>;
      };
    };
    const listTool = toolsListJson.result.tools.find((t) => t.name === 'wireseal_list_live_models');
    expect(listTool?.inputSchema.properties).toHaveProperty('include_unconnected');
    expect(listTool?.inputSchema.properties).toHaveProperty('connected_only');

    // 8B. Authenticated default {} -> usable_only (Free Cloud minus pruned upstage/solar-mini-4-5-free!)
    const authDefault = await callListModels({}, `Bearer ${rawKey}`);
    expect(authDefault.catalogFilter).toBe('usable_only');
    expect(authDefault.filters.connected_only).toBe(true);
    expect(authDefault.filters.include_unconnected).toBe(false);
    expect(authDefault.models.length).toBeGreaterThan(0);
    expect(authDefault.models.every((m) => m.accessible === true && m.liveAvailable === true)).toBe(
      true,
    );
    expect(authDefault.models.find((m) => m.id === 'google/gemini-helium')).toBeUndefined();
    expect(authDefault.models.find((m) => m.id === 'upstage/solar-mini-4-5-free')).toBeUndefined();
    expect(authDefault.models.find((m) => m.id === 'openai/gpt-6.2-sol')).toBeUndefined();
    expect(authDefault.hint).toBeUndefined();

    // 8C. Authenticated with include_unconnected: true -> full live catalog (excluding pruned & outage models!)
    const authAll = await callListModels({ include_unconnected: true }, `Bearer ${rawKey}`);
    expect(authAll.catalogFilter).toBe('all');
    expect(authAll.filters.connected_only).toBe(false);
    expect(authAll.filters.include_unconnected).toBe(true);
    for (const model of authAll.models) {
      expect(model.live_available).toBe(model.liveAvailable);
      expect(model.routes.map((route) => route.provider)).toEqual(model.providers);
      expect(model.routes.some((route) => route.live_available)).toBe(true);
      for (const route of model.routes) {
        expect(typeof route.live_available).toBe('boolean');
        if (route.provider === 'coarena') expect(route.live_available).toBe(false);
      }
    }
    expect(authAll.modelCount).toBe(authAll.totalLiveModels);
    expect(authAll.totalLiveModels).toBe(authDefault.totalLiveModels);
    expect(authAll.models.find((m) => m.id === 'google/gemini-helium')?.accessible).toBe(false);
    expect(authAll.models.find((m) => m.id === 'thinkingmachines/inkling-2-small')?.accessible).toBe(
      true,
    );
    // Pruned solar-mini & CoArena outage models are NEVER falsely advertised as live/ready
    expect(authAll.models.find((m) => m.id === 'upstage/solar-mini-4-5-free')).toBeUndefined();
    expect(authAll.models.find((m) => m.id === 'openai/gpt-6.2-sol')).toBeUndefined();

    // 8D. Legacy connected_only: false also returns full live catalog
    const authLegacyAll = await callListModels({ connected_only: false }, `Bearer ${rawKey}`);
    expect(authLegacyAll.catalogFilter).toBe('all');
    expect(authLegacyAll.modelCount).toBe(authAll.modelCount);

    // 8E. Unauthenticated caller -> catalogFilter: 'all', full live catalog
    const unauth = await callListModels({});
    expect(unauth.catalogFilter).toBe('all');
    expect(unauth.modelCount).toBe(authAll.modelCount);

    // 8F. Authenticated caller with 0 usable models receives actionable hint pointing to wireseal.dev/keys & include_unconnected
    await app.request(
      'http://api.wireseal.dev/v1/account/pool-preferences',
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          disabledZeroSignupPools: ['kilo-gateway', 'blockrun', 'aihorde'],
        }),
      },
      env,
    );
    const authEmpty = await callListModels({}, `Bearer ${rawKey}`);
    expect(authEmpty.catalogFilter).toBe('usable_only');
    expect(authEmpty.modelCount).toBe(0);
    expect(authEmpty.models).toEqual([]);
    expect(authEmpty.aliases).toEqual([]);
    expect(authEmpty.hint).toContain('https://wireseal.dev/keys');
    expect(authEmpty.hint).toContain('include_unconnected: true');
  });

  it('9. [Defect 1] emits explicit header-name Vary (never *) on /v1/models & /api/models (public, authenticated, and auth errors) + private no-store on auth errors', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_v80_vary_test_key';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v80_9', userId: 'user_v80_vary' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const app = createGatewayApp({
      fetchImpl: FALLBACK_CATALOG_FETCH,
      now: () => Date.parse('2026-12-25T11:40:00.000Z'),
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const expectedVary =
      'Authorization, X-API-Key, X-Wireseal-Playground-Token, X-Turnstile-Token, CF-Turnstile-Response, X-Provider-Key';

    for (const path of ['/v1/models', '/api/models']) {
      // Public 200
      const pubRes = await app.request(`http://api.wireseal.dev${path}`, {}, env);
      expect(pubRes.status).toBe(200);
      expect(pubRes.headers.get('vary')).toBe(expectedVary);
      expect(pubRes.headers.get('vary')).not.toContain('*');

      // Authenticated 200
      const authRes = await app.request(
        `http://api.wireseal.dev${path}`,
        { headers: { Authorization: `Bearer ${rawKey}` } },
        env,
      );
      expect(authRes.status).toBe(200);
      expect(authRes.headers.get('cache-control')).toBe('private, no-store');
      expect(authRes.headers.get('vary')).toBe(expectedVary);

      // Invalid API key 401 -> MUST carry private, no-store AND Vary
      const badAuthRes = await app.request(
        `http://api.wireseal.dev${path}`,
        { headers: { Authorization: 'Bearer wsl_live_invalid_nonexistent_key' } },
        env,
      );
      expect(badAuthRes.status).toBe(401);
      expect(badAuthRes.headers.get('cache-control')).toBe('private, no-store');
      expect(badAuthRes.headers.get('vary')).toBe(expectedVary);
    }
  });

  it('10. [Defect 2] rejects unauthenticated ?connected_only=true with uncached 401 missing_api_key and preserves zero-signup pools for opaque unprefixed X-Provider-Key on catalog lookup', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_v80_stateless_edge_key';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v80_10', userId: 'user_v80_stateless_edge' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const app = createGatewayApp({
      fetchImpl: FALLBACK_CATALOG_FETCH,
      now: () => Date.parse('2026-12-25T11:45:00.000Z'),
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 10A. Unauthenticated ?connected_only=true MUST return 401 missing_api_key (never 200 data: [] or public cache!)
    for (const path of ['/v1/models?connected_only=true', '/api/models?connected_only=true']) {
      const unauthConnRes = await app.request(`http://api.wireseal.dev${path}`, {}, env);
      expect(unauthConnRes.status).toBe(401);
      expect(unauthConnRes.headers.get('cache-control')).toBe('private, no-store');
      expect(unauthConnRes.headers.get('vary')).toContain('Authorization');
      const errBody = (await unauthConnRes.json()) as {
        error: { code: string; type: string; message: string };
      };
      expect(errBody.error.code).toBe('missing_api_key');
      expect(errBody.error.type).toBe('authentication_error');
    }

    // 10B. Authenticated caller with opaque/unprefixed X-Provider-Key (no X-Wireseal-Provider) still sees enabled Free Cloud pools
    const opaqueRes = await app.request(
      'http://api.wireseal.dev/v1/models',
      {
        headers: {
          Authorization: `Bearer ${rawKey}`,
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'opaque_unprefixed_secret_token_xyz',
        },
      },
      env,
    );
    expect(opaqueRes.status).toBe(200);
    const opaqueBody = (await opaqueRes.json()) as ModelsListResponse;
    expect([...(opaqueBody.connected_providers ?? [])].sort()).toEqual([
      'aihorde',
      'blockrun',
      'kilo-gateway',
    ]);
    expect(opaqueBody.data.length).toBeGreaterThan(0);

    // 10C. Authenticated caller with recognized stateless X-Provider-Key prefix STILL enforces strict stateless isolation (suppresses zero-signup pools!)
    const prefixedRes = await app.request(
      'http://api.wireseal.dev/v1/models',
      {
        headers: {
          Authorization: `Bearer ${rawKey}`,
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'gsk_stateless_strict_isolation_key',
        },
      },
      env,
    );
    expect(prefixedRes.status).toBe(200);
    const prefixedBody = (await prefixedRes.json()) as ModelsListResponse;
    expect(prefixedBody.connected_providers).toEqual(['groq']);
    expect(prefixedBody.data.find((m) => m.id === 'qwen/qwen3.8-27b')?.x_accessible).toBe(true);
    expect(prefixedBody.data.find((m) => m.id === 'upstage/solar-mini-4-5-free')).toBeUndefined();
  });

  it('11. [Defect 3] enforces scoped virtual API keys (scopePreset / allowedModels) across LLM models, media models, aliases, combos, and MCP', async () => {
    const kv = new MockKVNamespace();
    const userId = 'user_v80_scoped_key';
    const rawKey = 'wsl_live_v80_scoped_custom_key';
    // Allow ONLY one non-vision Free Cloud LLM model + one Groq media model!
    await seedApiKeyInKv(kv, rawKey, {
      id: 'key_v80_11',
      userId,
      scopePreset: 'custom',
      allowedModels: ['upstage/solar-mini-4-5-free', 'openai/whisper-large-v3-turbo'],
    });

    const masterKey = Buffer.alloc(32, 0x55).toString('base64');
    const encGroq = await encryptSecret('gsk_scoped_groq_key', masterKey, `${userId}:groq`);
    kv.seed(`${KV_ENCRYPTED_CREDS_PREFIX}${userId}`, {
      version: 1,
      rows: [
        {
          provider: 'groq',
          keyLabel: 'primary',
          credentialType: 'byok',
          ciphertext: encGroq.ciphertext,
          iv: encGroq.iv,
          authTag: encGroq.authTag,
          expiresAt: null,
          createdAtMs: 1_766_500_000_000,
        },
      ],
    });

    const userCombos: UserRoutingPreset[] = [
      {
        id: 'combo_allowed',
        slug: 'allowed-combo',
        name: 'Allowed Combo',
        zdrOnly: false,
        steps: [{ modelId: 'upstage/solar-mini-4-5-free' }],
        createdAt: '2026-12-25T10:00:00.000Z',
        updatedAt: '2026-12-25T10:00:00.000Z',
      },
      {
        id: 'combo_forbidden',
        slug: 'forbidden-combo',
        name: 'Forbidden Combo',
        zdrOnly: false,
        steps: [{ modelId: 'thinkingmachines/inkling-2-small' }],
        createdAt: '2026-12-25T10:00:00.000Z',
        updatedAt: '2026-12-25T10:00:00.000Z',
      },
    ];

    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const app = createGatewayApp({
      fetchImpl: FALLBACK_CATALOG_FETCH,
      now: () => Date.parse('2026-12-25T11:50:00.000Z'),
      resolveUserCombos: async () => userCombos,
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 11A. GET /v1/models?include_media=true (usable_only)
    const usableRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_media=true',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    expect(usableRes.status).toBe(200);
    const usableBody = (await usableRes.json()) as ModelsListResponse;
    expect(usableBody.catalog_filter).toBe('usable_only');

    // Only upstage/solar-mini-4-5-free among LLM models (even though blockrun & groq are connected!)
    const usableLlms = usableBody.data.filter((m) => !m.is_alias && !m.is_media).map((m) => m.id);
    expect(usableLlms).toEqual(['upstage/solar-mini-4-5-free']);
    // Only openai/whisper-large-v3-turbo among media models (canopylabs/orpheus-v1-english excluded!)
    const usableMedia = usableBody.data.filter((m) => m.is_media && !m.is_alias).map((m) => m.id);
    expect(usableMedia).toEqual(['openai/whisper-large-v3-turbo']);
    // Media aliases: wireseal/stt allowed, wireseal/tts excluded!
    const usableMediaAliases = usableBody.data
      .filter((m) => m.is_media && m.is_alias)
      .map((m) => m.id);
    expect(usableMediaAliases).toEqual(['wireseal/stt']);
    // LLM aliases: wireseal/vision excluded because allowed model does not support vision; wireseal/auto remains allowed!
    expect(usableBody.data.find((m) => m.id === 'wireseal/vision')).toBeUndefined();
    expect(usableBody.data.find((m) => m.id === 'wireseal/auto')?.x_accessible).toBe(true);
    // Combos: allowed-combo included, forbidden-combo excluded!
    expect(usableBody.data.find((m) => m.id === 'wireseal/combo/allowed-combo')).toBeDefined();
    expect(usableBody.data.find((m) => m.id === 'wireseal/combo/forbidden-combo')).toBeUndefined();

    // 11B. GET /v1/models?include_media=true&include_unconnected=true -> x_accessible accurately reflects scope!
    const allRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_media=true&include_unconnected=true',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    const allBody = (await allRes.json()) as ModelsListResponse;
    expect(allBody.data.find((m) => m.id === 'upstage/solar-mini-4-5-free')?.x_accessible).toBe(
      true,
    );
    expect(allBody.data.find((m) => m.id === 'thinkingmachines/inkling-2-small')?.x_accessible).toBe(
      false,
    );
    expect(allBody.data.find((m) => m.id === 'qwen/qwen3.8-27b')?.x_accessible).toBe(false);
    expect(allBody.data.find((m) => m.id === 'canopylabs/orpheus-v1-english')?.x_accessible).toBe(
      false,
    );
    expect(allBody.data.find((m) => m.id === 'wireseal/vision')?.x_accessible).toBe(false);
    expect(allBody.data.find((m) => m.id === 'wireseal/tts')?.x_accessible).toBe(false);
    expect(
      allBody.data.find((m) => m.id === 'wireseal/combo/forbidden-combo')?.x_accessible,
    ).toBe(false);

    // 11C. MCP wireseal_list_live_models also enforces scope across models, aliases, combos, and accessible flags
    const mcpUsableRes = await app.request(
      'http://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${rawKey}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'mcp-scope-1',
          method: 'tools/call',
          params: { name: 'wireseal_list_live_models', arguments: {} },
        }),
      },
      env,
    );
    const mcpUsable = (
      (await mcpUsableRes.json()) as { result: { structuredContent: McpListLiveModelsPayload } }
    ).result.structuredContent;
    expect(mcpUsable.models.map((m) => m.id)).toEqual(['upstage/solar-mini-4-5-free']);
    expect(mcpUsable.aliases.find((a) => a.id === 'wireseal/vision')).toBeUndefined();
    expect(mcpUsable.aliases.find((a) => a.id === 'wireseal/auto')).toBeDefined();
    expect(mcpUsable.combos?.map((c) => c.id)).toEqual(['wireseal/combo/allowed-combo']);

    const mcpAllRes = await app.request(
      'http://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${rawKey}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'mcp-scope-2',
          method: 'tools/call',
          params: {
            name: 'wireseal_list_live_models',
            arguments: { include_unconnected: true },
          },
        }),
      },
      env,
    );
    const mcpAll = (
      (await mcpAllRes.json()) as { result: { structuredContent: McpListLiveModelsPayload } }
    ).result.structuredContent;
    expect(mcpAll.models.find((m) => m.id === 'upstage/solar-mini-4-5-free')?.accessible).toBe(
      true,
    );
    expect(mcpAll.models.find((m) => m.id === 'thinkingmachines/inkling-2-small')?.accessible).toBe(
      false,
    );
  });

  it('12. [Defect 4] honors explicit ?include_byok=false for authenticated callers instead of overriding with filterToConnected', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_v80_include_byok_false_key';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v80_12', userId: 'user_v80_include_byok_false' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const app = createGatewayApp({
      fetchImpl: FALLBACK_CATALOG_FETCH,
      now: () => Date.parse('2026-12-25T11:55:00.000Z'),
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const eliteIdSet = new Set(ELITE_MODELS.map((m) => m.id));
    const res = await app.request(
      'http://api.wireseal.dev/v1/models?include_byok=false',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as ModelsListResponse;
    expect(body.catalog_filter).toBe('usable_only');

    const nonAliasModels = body.data.filter((m) => !m.is_alias);
    expect(nonAliasModels.length).toBeGreaterThan(0);
    // Every returned model MUST belong to ELITE_MODELS (ZERO free-byok models!)
    expect(nonAliasModels.every((m) => eliteIdSet.has(m.id))).toBe(true);
    expect(nonAliasModels.every((m) => m.access_mode === 'openrouter-free')).toBe(true);
    expect(body.data.find((m) => m.id === 'upstage/solar-mini-4-5-free')).toBeUndefined();
    expect(body.data.find((m) => m.id === 'thinkingmachines/inkling-2-small')).toBeUndefined();
  });

  it('13. [Defect 5] enforces per-provider accessibility for ?provider=<id> across LLM models, aliases, media models, and media aliases', async () => {
    const kv = new MockKVNamespace();
    const userId = 'user_v80_provider_filter';
    const rawKey = 'wsl_live_v80_provider_filter_key';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v80_13', userId });

    const masterKey = Buffer.alloc(32, 0x66).toString('base64');
    // Connect ONLY groq (NOT google-ai-studio, NOT cloudflare-workers-ai); Free Cloud pools (kilo/blockrun/aihorde) are also active
    const encGroq = await encryptSecret('gsk_provider_filter_groq', masterKey, `${userId}:groq`);
    kv.seed(`${KV_ENCRYPTED_CREDS_PREFIX}${userId}`, {
      version: 1,
      rows: [
        {
          provider: 'groq',
          keyLabel: 'primary',
          credentialType: 'byok',
          ciphertext: encGroq.ciphertext,
          iv: encGroq.iv,
          authTag: encGroq.authTag,
          expiresAt: null,
          createdAtMs: 1_766_500_000_000,
        },
      ],
    });

    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const app = createGatewayApp({
      fetchImpl: FALLBACK_CATALOG_FETCH,
      now: () => Date.parse('2026-12-25T12:00:00.000Z'),
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 13A. ?provider=google-ai-studio when user has ZERO google-ai-studio creds (despite connected aihorde on gemma-4-31b-it:free!)
    // MUST return ZERO models and ZERO phantom aliases!
    const googleUsableRes = await app.request(
      'http://api.wireseal.dev/v1/models?provider=google-ai-studio',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    expect(googleUsableRes.status).toBe(200);
    const googleUsable = (await googleUsableRes.json()) as ModelsListResponse;
    expect(googleUsable.catalog_filter).toBe('usable_only');
    expect(googleUsable.data).toEqual([]);

    // With ?include_unconnected=true, multi-route gemma-4-31b-it:free & aliases MUST report x_accessible: false for google-ai-studio!
    const googleAllRes = await app.request(
      'http://api.wireseal.dev/v1/models?provider=google-ai-studio&include_unconnected=true',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    const googleAll = (await googleAllRes.json()) as ModelsListResponse;
    expect(googleAll.data.length).toBeGreaterThan(0);
    expect(googleAll.data.every((m) => m.x_accessible === false)).toBe(true);

    // 13B. ?include_media=true&provider=cloudflare-workers-ai when user connected groq (which shares openai/whisper-large-v3-turbo!)
    // MUST return ZERO media models and ZERO media aliases!
    const cfMediaUsableRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_media=true&provider=cloudflare-workers-ai',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    expect(cfMediaUsableRes.status).toBe(200);
    const cfMediaUsable = (await cfMediaUsableRes.json()) as ModelsListResponse;
    expect(cfMediaUsable.data).toEqual([]);

    const cfMediaAllRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_media=true&provider=cloudflare-workers-ai&include_unconnected=true',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    const cfMediaAll = (await cfMediaAllRes.json()) as ModelsListResponse;
    expect(
      cfMediaAll.data.find((m) => m.id === 'openai/whisper-large-v3-turbo')?.x_accessible,
    ).toBe(false);
    expect(cfMediaAll.data.find((m) => m.id === 'wireseal/stt')?.x_accessible).toBe(false);

    // 13C. ?include_media=true&provider=groq DOES return Groq's accessible models & aliases!
    const groqMediaRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_media=true&provider=groq',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    const groqMedia = (await groqMediaRes.json()) as ModelsListResponse;
    expect(groqMedia.data.find((m) => m.id === 'qwen/qwen3.8-27b')?.x_accessible).toBe(true);
    expect(groqMedia.data.find((m) => m.id === 'openai/whisper-large-v3-turbo')?.x_accessible).toBe(
      true,
    );
    expect(groqMedia.data.find((m) => m.id === 'wireseal/stt')?.x_accessible).toBe(true);
  });

  it('14. [Defect 6] hides degraded multi-route models whose remaining routes are all dead AND enforces ZDR/provider route liveness in /v1/models & MCP', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_v80_liveness_key';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v80_14', userId: 'user_v80_liveness' });
    const nowMs = Date.parse('2026-12-25T12:05:00.000Z');
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // upstage/solar-mini-4-5-free has 2 routes:
    //   1) kilo-gateway:upstage/solar-mini-4-5-free (upstream-trains)
    //   2) nous-portal:upstage/solar-mini-4-5:free (zdr)
    // First, put ONLY nous-portal (the ZDR route) into activeOutages while kilo-gateway stays live.
    await recordProviderMaintenanceOutage(env, 'nous-portal', 'maintenance', nowMs);

    const app = createGatewayApp({
      fetchImpl: FALLBACK_CATALOG_FETCH,
      now: () => nowMs,
    });

    // 14A. ZDR-only query: solar-mini's ONLY ZDR route (nous-portal) is offline -> MUST be excluded from ?zdr=true & MCP zdr_only!
    const zdrPublicRes = await app.request('http://api.wireseal.dev/v1/models?zdr=true', {}, env);
    expect(zdrPublicRes.status).toBe(200);
    const zdrPublic = (await zdrPublicRes.json()) as ModelsListResponse;
    expect(zdrPublic.data.find((m) => m.id === 'upstage/solar-mini-4-5-free')).toBeUndefined();
    expect(zdrPublic.total_live_models).toBe(
      zdrPublic.data.filter((m) => !m.is_alias).length,
    );

    // Same for ?provider=nous-portal: solar-mini's nous-portal route is offline -> excluded!
    const nousPublicRes = await app.request(
      'http://api.wireseal.dev/v1/models?provider=nous-portal',
      {},
      env,
    );
    const nousPublic = (await nousPublicRes.json()) as ModelsListResponse;
    expect(nousPublic.data.find((m) => m.id === 'upstage/solar-mini-4-5-free')).toBeUndefined();
    expect(nousPublic.total_live_models).toBe(0);

    // Same for MCP zdr_only: true!
    const mcpZdrRes = await app.request(
      'http://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'mcp-zdr-live',
          method: 'tools/call',
          params: { name: 'wireseal_list_live_models', arguments: { zdr_only: true } },
        }),
      },
      env,
    );
    const mcpZdr = (
      (await mcpZdrRes.json()) as { result: { structuredContent: McpListLiveModelsPayload } }
    ).result.structuredContent;
    expect(mcpZdr.models.find((m) => m.id === 'upstage/solar-mini-4-5-free')).toBeUndefined();

    // 14B. Now ALSO prune kilo-gateway route in models:health:v1 with model state = 'degraded' (healthyRoutes: 1)!
    // Route A (kilo-gateway) is pruned in health snapshot AND Route B (nous-portal) is offline in activeOutages -> ALL routes dead!
    resetCatalogSyncCacheForTests();
    const degradedHealth: ModelHealthSnapshotV1 = {
      version: 1,
      updatedAt: '2026-12-25T12:05:00.000Z',
      probesExecuted: 2,
      models: {
        'upstage/solar-mini-4-5-free': {
          modelId: 'upstage/solar-mini-4-5-free',
          state: 'degraded',
          healthyRoutes: 1,
          totalRoutes: 2,
          consecutivePasses: 0,
          consecutiveFailures: 2,
          lastCheckedAt: '2026-12-25T12:05:00.000Z',
          routes: {
            'kilo-gateway:upstage/solar-mini-4-5-free': {
              routeKey: 'kilo-gateway:upstage/solar-mini-4-5-free',
              state: 'pruned',
              consecutivePasses: 0,
              consecutiveFailures: 2,
              lastCheckedAt: '2026-12-25T12:05:00.000Z',
              lastErrorCode: 'http_503',
              lastErrorMessage: 'Kilo route pruned',
              checkSource: 'synthetic-zero-signup',
            },
          },
        },
      },
    };
    kv.seed(KV_MODELS_HEALTH_KEY, degradedHealth);

    // Public /v1/models MUST NOT leak upstage/solar-mini-4-5-free (all routes dead!)
    const pubAfterRes = await app.request('http://api.wireseal.dev/v1/models', {}, env);
    const pubAfter = (await pubAfterRes.json()) as ModelsListResponse;
    expect(pubAfter.data.find((m) => m.id === 'upstage/solar-mini-4-5-free')).toBeUndefined();

    // Authenticated ?include_unconnected=true MUST NOT leak it either!
    const authAllAfterRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_unconnected=true',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    const authAllAfter = (await authAllAfterRes.json()) as ModelsListResponse;
    expect(authAllAfter.data.find((m) => m.id === 'upstage/solar-mini-4-5-free')).toBeUndefined();

    // With ?include_offline=true it IS visible with liveAvailable: false and every route live_available: false
    const offlineAfterRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_offline=true',
      {},
      env,
    );
    const offlineAfter = (await offlineAfterRes.json()) as ModelsListResponse;
    const solarOffline = offlineAfter.data.find((m) => m.id === 'upstage/solar-mini-4-5-free');
    expect(solarOffline).toBeDefined();
    expect(solarOffline?.liveAvailable).toBe(false);
    expect(solarOffline?.routes?.every((r) => r.live_available === false)).toBe(true);

    // MCP wireseal_list_live_models (include_unconnected: true) MUST also exclude it!
    const mcpAfterRes = await app.request(
      'http://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rawKey}` },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'mcp-degraded-dead',
          method: 'tools/call',
          params: {
            name: 'wireseal_list_live_models',
            arguments: { include_unconnected: true },
          },
        }),
      },
      env,
    );
    const mcpAfter = (
      (await mcpAfterRes.json()) as { result: { structuredContent: McpListLiveModelsPayload } }
    ).result.structuredContent;
    expect(mcpAfter.models.find((m) => m.id === 'upstage/solar-mini-4-5-free')).toBeUndefined();
  });

  it('15. [Defect 7] guarantees semantic alias monotonicity between usable_only, all (?include_unconnected=true), and ?include_offline=true across REST & MCP', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_v80_alias_monotonic_key';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v80_15', userId: 'user_v80_alias_monotonic' });
    const nowMs = Date.parse('2026-12-25T12:10:00.000Z');
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    // Prune ALL models in wireseal/auto's explicit chainModels while leaving other ALL_MODELS (e.g. blockrun's thinkingmachines/inkling-2-small) live & connected!
    const autoAlias = SEMANTIC_ALIASES.find((a) => a.id === 'wireseal/auto')!;
    const autoChainIds = [autoAlias.targetModelId, ...autoAlias.fallbackModelIds];
    const prunedModels: ModelHealthSnapshotV1['models'] = {};
    for (const modelId of autoChainIds) {
      prunedModels[modelId] = {
        modelId,
        state: 'pruned',
        healthyRoutes: 0,
        totalRoutes: 1,
        consecutivePasses: 0,
        consecutiveFailures: 3,
        lastCheckedAt: '2026-12-25T12:10:00.000Z',
        prunedReason: 'Chain offline in test',
        routes: {},
      };
    }
    kv.seed(KV_MODELS_HEALTH_KEY, {
      version: 1,
      updatedAt: '2026-12-25T12:10:00.000Z',
      probesExecuted: autoChainIds.length,
      models: prunedModels,
    } satisfies ModelHealthSnapshotV1);

    const app = createGatewayApp({
      fetchImpl: FALLBACK_CATALOG_FETCH,
      now: () => nowMs,
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 15A. REST: usable_only, all (?include_unconnected=true), public, and ?include_offline=true MUST ALL agree wireseal/auto is liveAvailable: true!
    const usableRes = await app.request(
      'http://api.wireseal.dev/v1/models',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    const allRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_unconnected=true',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );
    const pubRes = await app.request('http://api.wireseal.dev/v1/models', {}, env);
    const includeOfflineRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_offline=true',
      { headers: { Authorization: `Bearer ${rawKey}` } },
      env,
    );

    const usableBody = (await usableRes.json()) as ModelsListResponse;
    const allBody = (await allRes.json()) as ModelsListResponse;
    const pubBody = (await pubRes.json()) as ModelsListResponse;
    const includeOfflineBody = (await includeOfflineRes.json()) as ModelsListResponse;

    const usableAuto = usableBody.data.find((m) => m.id === 'wireseal/auto');
    const allAuto = allBody.data.find((m) => m.id === 'wireseal/auto');
    const pubAuto = pubBody.data.find((m) => m.id === 'wireseal/auto');
    const offlineAuto = includeOfflineBody.data.find((m) => m.id === 'wireseal/auto');

    expect(usableAuto?.liveAvailable).toBe(true);
    expect(allAuto?.liveAvailable).toBe(true);
    expect(pubAuto?.liveAvailable).toBe(true);
    // Passing ?include_offline=true MUST NEVER flip liveAvailable from true to false!
    expect(offlineAuto?.liveAvailable).toBe(true);

    // Monotonicity invariant: usable_only MUST be a strict subset of all (?include_unconnected=true)
    const allIdSet = new Set(allBody.data.map((m) => m.id));
    for (const item of usableBody.data) {
      expect(allIdSet.has(item.id)).toBe(true);
    }

    // 15B. MCP: usable_only aliases MUST be a subset of include_unconnected: true aliases AND unauthenticated aliases!
    const callMcp = async (args: Record<string, unknown>, auth?: string) => {
      const res = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(auth ? { Authorization: auth } : {}),
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 'mcp-mono',
            method: 'tools/call',
            params: { name: 'wireseal_list_live_models', arguments: args },
          }),
        },
        env,
      );
      return ((await res.json()) as { result: { structuredContent: McpListLiveModelsPayload } })
        .result.structuredContent;
    };

    const mcpUsable = await callMcp({}, `Bearer ${rawKey}`);
    const mcpAll = await callMcp({ include_unconnected: true }, `Bearer ${rawKey}`);
    const mcpPublic = await callMcp({});

    expect(mcpUsable.aliases.some((a) => a.id === 'wireseal/auto')).toBe(true);
    expect(mcpAll.aliases.some((a) => a.id === 'wireseal/auto')).toBe(true);
    expect(mcpPublic.aliases.some((a) => a.id === 'wireseal/auto')).toBe(true);

    const mcpAllAliasSet = new Set(mcpAll.aliases.map((a) => a.id));
    for (const alias of mcpUsable.aliases) {
      expect(mcpAllAliasSet.has(alias.id)).toBe(true);
    }
  });
});
