// SPDX-License-Identifier: AGPL-3.0-only
import {
  encryptSecret,
  UPSTREAM_PROVIDER_IDS,
  WIRESEAL_HEADERS,
  type LlmUpstreamProviderId,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import {
  KV_ENCRYPTED_CREDS_PREFIX,
  resetAuthCachesForTests,
  resolveAllUserProviderCredentials,
} from '../lib/auth.js';
import { resetCatalogSyncCacheForTests } from '../lib/catalog-sync.js';
import {
  PROVIDER_RATE_WINDOW_DEFAULTS,
  resetFallbackQuotaLimiterForTests,
} from '../lib/quota-do.js';
import { resetModelStatusCacheForTests } from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import {
  createBaseTestEnv,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

const ALL_16_LLM_PROVIDERS: readonly LlmUpstreamProviderId[] = [
  'openrouter',
  'google-ai-studio',
  'nvidia-nim',
  'groq',
  'cloudflare-workers-ai',
  'kilo-gateway',
  'requesty',
  'cohere',
  'vaaya',
  'clod',
  'freeinference',
  'orcarouter',
  'bazaarlink',
  'nous-portal',
  'amd-token-factory',
  'modelscope',
];

describe('Wireseal V4.0 — 100% Zero-Card Forever Backward Compatibility & Quota Coverage', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetModelStatusCacheForTests();
    resetSigningKeyCacheForTests();
  });

  it('silently skips ALL 6 retired provider rows in encrypted KV/DB credential caches without throwing HTTP 500', async () => {
    const kv = new MockKVNamespace();
    const masterKey = Buffer.alloc(32, 0x5a).toString('base64');
    const userId = 'user_legacy_v3_migrated';
    const rawKey = 'wsl_live_legacy_v3_migration_key';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_legacy_1', userId });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    // Encrypt BOTH legacy retired rows (from pre-V4 Neon DB / KV) AND valid V4.0 rows
    const retiredProviders = [
      'pollinations-byop',
      'sambanova',
      'z-ai',
      'tripo3d',
      'assemblyai',
      'jina',
    ] as const;

    const retiredRows = await Promise.all(
      retiredProviders.map(async (provider, idx) => {
        const enc = await encryptSecret(`legacy_secret_${provider}`, masterKey, `${userId}:${provider}`);
        return {
          provider,
          keyLabel: 'primary',
          credentialType: provider === 'pollinations-byop' ? 'oauth_pollinations' : 'byok',
          ciphertext: enc.ciphertext,
          iv: enc.iv,
          authTag: enc.authTag,
          expiresAt: null,
          createdAtMs: 1_700_000_000_000 + idx,
        };
      }),
    );

    const [encOr, encVaaya] = await Promise.all([
      encryptSecret('sk-or-v1-surviving-v4-key', masterKey, `${userId}:openrouter:primary`),
      encryptSecret('vaaya_sk_surviving_v4_key', masterKey, `${userId}:vaaya:primary`),
    ]);

    kv.seed(
      `${KV_ENCRYPTED_CREDS_PREFIX}${userId}`,
      JSON.stringify({
        version: 1,
        rows: [
          ...retiredRows,
          {
            provider: 'openrouter',
            keyLabel: 'primary',
            credentialType: 'oauth_openrouter',
            ciphertext: encOr.ciphertext,
            iv: encOr.iv,
            authTag: encOr.authTag,
            expiresAt: null,
            createdAtMs: 1_700_000_010_000,
          },
          {
            provider: 'vaaya',
            keyLabel: 'primary',
            credentialType: 'byok',
            ciphertext: encVaaya.ciphertext,
            iv: encVaaya.iv,
            authTag: encVaaya.authTag,
            expiresAt: null,
            createdAtMs: 1_700_000_011_000,
          },
        ],
      }),
    );

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. Direct resolveAllUserProviderCredentials silently skips all 6 retired providers & returns ONLY valid V4 rows
    const resolved = await resolveAllUserProviderCredentials({
      principal: {
        userId,
        apiKeyId: 'key_legacy_1',
        isPlayground: false,
        isLiveProof: false,
        zdrOnly: false,
      },
      env,
      nowMs: Date.parse('2026-12-23T10:00:00.000Z'),
    });
    expect([...resolved.keys()].sort()).toEqual(['openrouter', 'vaaya']);
    expect(resolved.get('openrouter')?.[0]?.apiKey).toBe('sk-or-v1-surviving-v4-key');
    expect(resolved.get('vaaya')?.[0]?.apiKey).toBe('vaaya_sk_surviving_v4_key');

    // 2. Runtime list resolver containing retired providers ALSO silently filters them out
    const legacyRuntimeResolver = (async () => [
      { provider: 'pollinations-byop', keyLabel: 'primary', apiKey: 'sk_old', quotaSource: 'byok' },
      { provider: 'sambanova', keyLabel: 'primary', apiKey: 'sn_old', quotaSource: 'byok' },
      { provider: 'z-ai', keyLabel: 'primary', apiKey: 'zai_old', quotaSource: 'byok' },
      { provider: 'clod', keyLabel: 'primary', apiKey: 'clod_live_1', quotaSource: 'byok' },
    ]) as unknown as NonNullable<
      Parameters<typeof resolveAllUserProviderCredentials>[0]['runtimeListResolver']
    >;

    const filteredRuntime = await resolveAllUserProviderCredentials({
      principal: {
        userId: 'user_runtime_legacy',
        apiKeyId: 'key_runtime_legacy',
        isPlayground: false,
        isLiveProof: false,
        zdrOnly: false,
      },
      env,
      nowMs: Date.parse('2026-12-23T10:00:00.000Z'),
      runtimeListResolver: legacyRuntimeResolver,
    });
    expect([...filteredRuntime.keys()]).toEqual(['clod']);
    expect(filteredRuntime.get('clod')?.[0]?.apiKey).toBe('clod_live_1');

    // 3. End-to-end POST /v1/chat/completions succeeds HTTP 200 (never 500) using surviving Vaaya credential!
    const seenUrls: string[] = [];
    const app = createGatewayApp({
      fetchImpl: async (input, init) => {
        seenUrls.push(String(input));
        const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
        return new Response(
          JSON.stringify({
            id: 'chatcmpl_legacy_ok',
            object: 'chat.completion',
            created: 1798000000,
            model: body.model,
            choices: [
              { index: 0, message: { role: 'assistant', content: 'Migrated cleanly!' }, finish_reason: 'stop' },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const chatRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'deepseek/deepseek-v4.1-flash-1017',
          messages: [{ role: 'user', content: 'Verify smooth V4 upgrade.' }],
        }),
      },
      env,
    );
    expect(chatRes.status).toBe(200);
    expect(chatRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');
    expect(seenUrls).toEqual(['https://vaaya.ai/api/llm/v1/chat/completions']);
  });

  it('defines quota rate/window defaults for all 16 V4.0 LLM providers and aligns with @wireseal/shared 19-provider roster', () => {
    expect(UPSTREAM_PROVIDER_IDS).toHaveLength(19);
    expect(ALL_16_LLM_PROVIDERS).toHaveLength(16);
    expect(Object.keys(PROVIDER_RATE_WINDOW_DEFAULTS).sort()).toEqual(
      [...ALL_16_LLM_PROVIDERS].sort(),
    );
    for (const provider of ALL_16_LLM_PROVIDERS) {
      const cfg = PROVIDER_RATE_WINDOW_DEFAULTS[provider];
      expect(cfg.rpm, provider).toBeGreaterThan(0);
      expect(cfg.rpd, provider).toBeGreaterThan(0);
      expect(cfg.defaultCooldownSeconds, provider).toBeGreaterThanOrEqual(30);
    }
  });
});
