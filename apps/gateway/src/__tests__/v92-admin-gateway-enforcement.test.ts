// SPDX-License-Identifier: AGPL-3.0-only
import { MEDIA_MODELS } from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import {
  KV_ADMIN_PAUSED_USERS_KEY,
  resetAuthCachesForTests,
} from '../lib/auth.js';
import {
  fetchLiveMultiProviderCatalogSync,
  KV_PROVIDER_MANUAL_PAUSES_KEY,
  KV_PROVIDER_OUTAGES_KEY,
  parseProviderOutageMap,
  readActiveProviderOutages,
  recordProviderMaintenanceOutage,
  resetCatalogSyncCacheForTests,
} from '../lib/catalog-sync.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { resetModelStatusCacheForTests } from '../lib/router.js';
import {
  createBaseTestEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

class TtlRecordingKV extends MockKVNamespace {
  readonly putTtls = new Map<string, number | undefined>();

  override async put(
    key: string,
    value: string,
    options?: KVNamespacePutOptions,
  ): Promise<void> {
    this.putTtls.set(key, options?.expirationTtl);
    await super.put(key, value);
  }
}

describe('v92: admin-gateway security enforcement (H4, H5, H1)', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetModelStatusCacheForTests();
  });

  it('H4: isolates 24h manual provider pauses from automatic catalog recovery and preserves max TTL on outage rewrites', async () => {
    const kv = new TtlRecordingKV();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const nowMs = Date.parse('2026-12-27T09:00:00.000Z');
    const oneDayMs = 24 * 60 * 60 * 1000;

    // Seed strict manual pause (24h) on nvidia-nim
    await kv.put(
      KV_PROVIDER_MANUAL_PAUSES_KEY,
      JSON.stringify({
        version: 1,
        updatedAtMs: nowMs,
        providers: {
          'nvidia-nim': {
            reason: 'manual_admin_pause',
            detectedAtMs: nowMs,
            expiresAtMs: nowMs + oneDayMs,
          },
        },
      }),
      { expirationTtl: 86_400 },
    );

    // Seed an unrelated longer-lived automatic entry (12h) in provider:outage:v1
    await kv.put(
      KV_PROVIDER_OUTAGES_KEY,
      JSON.stringify({
        version: 1,
        updatedAtMs: nowMs,
        providers: {
          groq: {
            reason: 'extended_maintenance',
            detectedAtMs: nowMs,
            expiresAtMs: nowMs + 12 * 60 * 60 * 1000,
          },
        },
      }),
      { expirationTtl: 43_200 },
    );

    // Strict parser MUST reject legacy/incomplete records without version: 1 or required fields
    expect(
      parseProviderOutageMap(
        JSON.stringify({ 'nvidia-nim': { expiresAtMs: nowMs + oneDayMs } }),
        nowMs,
      ).size,
    ).toBe(0);
    expect(
      parseProviderOutageMap(
        JSON.stringify({
          version: 1,
          providers: { 'nvidia-nim': { reason: '', detectedAtMs: nowMs, expiresAtMs: nowMs + 1000 } },
        }),
        nowMs,
      ).size,
    ).toBe(0);

    const mergedInitial = await readActiveProviderOutages(env, nowMs);
    expect(mergedInitial.get('nvidia-nim')?.reason).toBe('manual_admin_pause');
    expect(mergedInitial.get('groq')?.reason).toBe('extended_maintenance');

    // Trigger an unrelated automatic outage write -> MUST NOT shorten groq's 12h TTL or touch manual pause!
    await recordProviderMaintenanceOutage(env, 'orcarouter', 'maintenance', nowMs + 1000);
    expect(kv.putTtls.get(KV_PROVIDER_OUTAGES_KEY)).toBeGreaterThanOrEqual(43_199);

    // Trigger successful live catalog refresh returning nvidia-nim IDs -> MUST NOT clear manual pause!
    resetCatalogSyncCacheForTests();
    await fetchLiveMultiProviderCatalogSync({
      env,
      nowMs: nowMs + 2000,
      fetchImpl: async (input) => {
        const url = String(input);
        if (new URL(url).hostname.toLowerCase() === 'integrate.api.nvidia.com') {
          return new Response(
            JSON.stringify({ data: [{ id: 'moonshotai/kimi-k3.1-pro' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ data: [] }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    resetCatalogSyncCacheForTests();
    const afterRefresh = await readActiveProviderOutages(env, nowMs + 3000);
    expect(afterRefresh.get('nvidia-nim')?.reason).toBe('manual_admin_pause');
    expect(afterRefresh.get('nvidia-nim')?.expiresAtMs).toBe(nowMs + oneDayMs);
    expect(afterRefresh.get('orcarouter')?.reason).toBe('maintenance');
    expect(afterRefresh.get('groq')?.reason).toBe('extended_maintenance');
  });

  it('H5: excludes manually paused media providers (e.g. elevenlabs) with 503 model_offline while preserving fail-closed :zdr 422', async () => {
    const kv = new MockKVNamespace();
    const apiKey = 'wsl_live_v92_media_pause_key';
    await seedApiKeyInKv(kv, apiKey, { userId: 'user_v92_media' });
    const nowMs = Date.parse('2026-12-27T09:00:00.000Z');

    const ttsModel = MEDIA_MODELS.find(
      (m) => m.modality === 'audio-tts' && m.routes.some((r) => r.provider === 'elevenlabs'),
    )!;
    expect(ttsModel).toBeDefined();

    await kv.put(
      KV_PROVIDER_MANUAL_PAUSES_KEY,
      JSON.stringify({
        version: 1,
        updatedAtMs: nowMs,
        providers: {
          elevenlabs: {
            reason: 'manual_admin_pause',
            detectedAtMs: nowMs,
            expiresAtMs: nowMs + 3_600_000,
          },
        },
      }),
    );

    const app = createGatewayApp({
      now: () => nowMs,
      fetchImpl: async () => {
        throw new Error('paused elevenlabs provider must never be called');
      },
      resolveUserCredentials: async () => [
        {
          provider: 'elevenlabs',
          apiKey: 'el_test_key',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
      ],
    });
    const env = createBaseTestEnv({ GATEWAY_KV: kv });

    const offlineRes = await app.request(
      'https://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: ttsModel.id,
          input: 'Hello world',
        }),
      },
      env,
    );
    expect(offlineRes.status).toBe(503);
    const offlineJson = (await offlineRes.json()) as { error: { code: string; message: string } };
    expect(offlineJson.error.code).toBe('model_offline');
    expect(offlineJson.error.message).toContain('ElevenLabs');

    // Fail-closed :zdr MUST still return HTTP 422
    const zdrRes = await app.request(
      'https://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: `${ttsModel.id}:zdr`,
          input: 'Hello ZDR',
        }),
      },
      env,
    );
    expect(zdrRes.status).toBe(422);
    const zdrJson = (await zdrRes.json()) as { error: { code: string } };
    expect(zdrJson.error.code).toBe('zdr_route_unavailable');
  });

  it('H1: rejects users listed in admin:paused-users:v1 immediately even when their API key is warm in isolate RAM / KV cache', async () => {
    const kv = new MockKVNamespace();
    const apiKey = 'wsl_live_v92_paused_user_key';
    await seedApiKeyInKv(kv, apiKey, { userId: 'user_v92_paused' });
    let clockMs = Date.parse('2026-12-27T09:00:00.000Z');

    const app = createGatewayApp({
      now: () => clockMs,
      fetchImpl: async () => new Response('{}', { status: 200 }),
    });
    const env = createBaseTestEnv({ GATEWAY_KV: kv });

    // 1. Warm the API key inside isolate RAM + KV cache (user is not paused yet).
    const warmRes = await app.request(
      'https://api.wireseal.dev/v1/models',
      { headers: { Authorization: `Bearer ${apiKey}` } },
      env,
    );
    expect(warmRes.status).toBe(200);

    // 2. Admin pauses the user in KV without clearing this isolate's API-key cache.
    await kv.put(
      KV_ADMIN_PAUSED_USERS_KEY,
      JSON.stringify({
        version: 1,
        updatedAtMs: clockMs + 1000,
        users: {
          user_v92_paused: { pausedAtMs: clockMs + 1000 },
        },
      }),
    );

    // Advance past the 15s paused-users isolate TTL (still well inside the 60s API key RAM TTL!).
    clockMs += 16_000;

    // 3. Even though the API key record is still warm in isolate RAM & KV, user MUST be rejected 401!
    const blockedRes = await app.request(
      'https://api.wireseal.dev/v1/models',
      { headers: { Authorization: `Bearer ${apiKey}` } },
      env,
    );
    expect(blockedRes.status).toBe(401);
    const blockedJson = (await blockedRes.json()) as { error: { code: string } };
    expect(blockedJson.error.code).toBe('invalid_api_key');
  });

  it('H1 partial restore: enforces per-key pausedKeyIds so warm k1 stays allowed while warm k2 is rejected 401', async () => {
    const kv = new MockKVNamespace();
    const key1 = 'wsl_live_' + 'test_cap_key_1';
    const key2 = 'wsl_live_' + 'test_cap_key_2';
    await seedApiKeyInKv(kv, key1, { id: 'k1', userId: 'user_v92_capped' });
    await seedApiKeyInKv(kv, key2, { id: 'k2', userId: 'user_v92_capped' });
    let clockMs = Date.parse('2026-12-27T09:40:00.000Z');

    const app = createGatewayApp({
      now: () => clockMs,
      fetchImpl: async () => new Response('{}', { status: 200 }),
    });
    const env = createBaseTestEnv({ GATEWAY_KV: kv });

    // Warm both API keys in isolate RAM + KV cache.
    expect(
      (await app.request('https://api.wireseal.dev/v1/models', { headers: { Authorization: `Bearer ${key1}` } }, env)).status,
    ).toBe(200);
    expect(
      (await app.request('https://api.wireseal.dev/v1/models', { headers: { Authorization: `Bearer ${key2}` } }, env)).status,
    ).toBe(200);

    // Partial restore under lowered cap leaves k2 paused in admin:paused-users:v1.
    await kv.put(
      KV_ADMIN_PAUSED_USERS_KEY,
      JSON.stringify({
        version: 1,
        updatedAtMs: clockMs + 1000,
        users: {
          user_v92_capped: { pausedKeyIds: ['k2'] },
        },
      }),
    );

    clockMs += 16_000;

    const k1Res = await app.request(
      'https://api.wireseal.dev/v1/models',
      { headers: { Authorization: `Bearer ${key1}` } },
      env,
    );
    expect(k1Res.status).toBe(200);

    const k2Res = await app.request(
      'https://api.wireseal.dev/v1/models',
      { headers: { Authorization: `Bearer ${key2}` } },
      env,
    );
    expect(k2Res.status).toBe(401);
    const k2Json = (await k2Res.json()) as { error: { code: string } };
    expect(k2Json.error.code).toBe('invalid_api_key');
  });
});
