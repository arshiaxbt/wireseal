// SPDX-License-Identifier: AGPL-3.0-only
import { DatabaseSync } from 'node:sqlite';
import {
  PROVIDER_RATE_WINDOW_DEFAULTS,
  WIRESEAL_HEADERS,
  type ProviderRateLimitSnapshot,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DurableObjectNamespaceLike } from '../env.js';
import { createGatewayApp } from '../index.js';
import { resetAuthCachesForTests, saveUserPoolPreferences } from '../lib/auth.js';
import {
  KV_CATALOG_LIVE_KEY,
  recordProviderMaintenanceOutage,
  resetCatalogSyncCacheForTests,
} from '../lib/catalog-sync.js';
import {
  getUserDailyTelemetry,
  normalizeDayBucket,
  parseStrictUtcDayBucket,
  PROVIDER_RATE_WINDOW_DEFAULTS as DO_PROVIDER_RATE_WINDOW_DEFAULTS,
  QuotaCoordinatorDO,
  releaseQuotaAndRecordCall,
  resetFallbackQuotaLimiterForTests,
  TELEMETRY_CACHE_MAX_ENTRIES,
  type SqlStorageLike,
  type UserDailyTelemetry,
} from '../lib/quota-do.js';
import {
  parseRateLimitHeaders,
  toProviderRateLimitSnapshot,
  toUpstream429RateLimitSnapshot,
} from '../lib/rate-limit-headers.js';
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

function createInstrumentedSqliteDoState() {
  const sqlite = new DatabaseSync(':memory:');
  const writeQueries: string[] = [];

  const sql: SqlStorageLike = {
    exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]) {
      const trimmed = query.trim();
      const stmt = sqlite.prepare(trimmed);
      if (/^SELECT\b/i.test(trimmed)) {
        const rows = stmt.all(...(bindings as never[])) as T[];
        return {
          toArray: () => rows,
          one: () => rows[0]!,
        };
      }
      if (/^(INSERT|UPDATE|DELETE)\b/i.test(trimmed)) {
        writeQueries.push(trimmed);
      }
      stmt.run(...(bindings as never[]));
      return {
        toArray: () => [] as T[],
      };
    },
  };

  const state = {
    storage: {
      sql,
      async setAlarm() {
        // no-op
      },
    },
  } as unknown as DurableObjectState;

  return { state, sqlite, writeQueries };
}

describe('Wireseal V7.9 — Live Per-Model Quota Visibility (Gateway Backend)', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetSigningKeyCacheForTests();
    resetStatusRouteCacheForTests();
  });

  // =========================================================================
  // 1. parseRateLimitHeaders & toProviderRateLimitSnapshot
  // =========================================================================
  describe('parseRateLimitHeaders & toProviderRateLimitSnapshot', () => {
    it('parses x-ratelimit-limit-requests, x-ratelimit-remaining-requests, x-ratelimit-limit-tokens, and builds snapshot', () => {
      const nowMs = Date.parse('2026-12-25T10:00:00.000Z');
      const hints = parseRateLimitHeaders(
        new Headers({
          'x-ratelimit-limit-requests': '50',
          'x-ratelimit-remaining-requests': '42',
          'x-ratelimit-limit-tokens': '100000',
          'x-ratelimit-remaining-tokens': '87500',
          'x-ratelimit-reset-requests': '3600s',
          'x-ratelimit-reset-tokens': '60s',
        }),
        nowMs,
      );

      expect(hints.limitRequests).toBe(50);
      expect(hints.remainingRequests).toBe(42);
      expect(hints.limitTokens).toBe(100000);
      expect(hints.remainingTokens).toBe(87500);
      expect(hints.resetRequestsSeconds).toBe(3600);
      expect(hints.resetTokensSeconds).toBe(60);
      expect(hints.shouldProactivelyCooldown).toBe(false);

      const snapshot = toProviderRateLimitSnapshot('openrouter', hints, nowMs);
      expect(snapshot).toEqual({
        provider: 'openrouter',
        limitRequests: 50,
        remainingRequests: 42,
        limitTokens: 100000,
        remainingTokens: 87500,
        resetAtMs: nowMs + 3_600_000,
        observedAtMs: nowMs,
      });
    });

    it('parses standard RFC RateLimit-Limit with policy suffix, RateLimit-Remaining, and RateLimit-Reset', () => {
      const nowMs = Date.parse('2026-12-25T10:00:00.000Z');
      const hints = parseRateLimitHeaders(
        new Headers({
          'RateLimit-Limit': '50, 50;w=86400',
          'RateLimit-Remaining': '19',
          'RateLimit-Reset': '1800',
        }),
        nowMs,
      );

      expect(hints.limitRequests).toBe(50);
      expect(hints.remainingRequests).toBe(19);
      expect(hints.limitTokens).toBeNull();
      expect(hints.remainingTokens).toBeNull();
      expect(hints.resetRequestsSeconds).toBe(1800);

      const snapshot = toProviderRateLimitSnapshot('groq', hints, nowMs);
      expect(snapshot).toEqual({
        provider: 'groq',
        limitRequests: 50,
        remainingRequests: 19,
        limitTokens: null,
        remainingTokens: null,
        resetAtMs: nowMs + 1_800_000,
        observedAtMs: nowMs,
      });
    });

    it('handles x-ratelimit-limit fallback, rejects malformed limits, and returns null snapshot when all counters are null', () => {
      const nowMs = Date.parse('2026-12-25T10:00:00.000Z');

      const xLimitHints = parseRateLimitHeaders(
        new Headers({
          'x-ratelimit-limit': '200;w=60',
          'x-ratelimit-remaining': '150',
          'Retry-After': '45',
        }),
        nowMs,
      );
      expect(xLimitHints.limitRequests).toBe(200);
      expect(xLimitHints.remainingRequests).toBe(150);
      const retrySnapshot = toProviderRateLimitSnapshot('vaaya', xLimitHints, nowMs);
      expect(retrySnapshot?.resetAtMs).toBe(nowMs + 45_000);

      const malformed = parseRateLimitHeaders(
        new Headers({
          'x-ratelimit-limit-requests': '-10',
          'ratelimit-limit': '50ms',
          'x-ratelimit-limit-tokens': 'not-a-number',
        }),
        nowMs,
      );
      expect(malformed.limitRequests).toBeNull();
      expect(malformed.limitTokens).toBeNull();
      expect(toProviderRateLimitSnapshot('openrouter', malformed, nowMs)).toBeNull();
      expect(toProviderRateLimitSnapshot('openrouter', undefined, nowMs)).toBeNull();

      // Token-only snapshot uses resetTokensSeconds for resetAtMs
      const tokenOnlyHints = parseRateLimitHeaders(
        new Headers({
          'x-ratelimit-limit-tokens': '60000',
          'x-ratelimit-remaining-tokens': '12000',
          'x-ratelimit-reset-tokens': '30s',
        }),
        nowMs,
      );
      expect(toProviderRateLimitSnapshot('groq', tokenOnlyHints, nowMs)).toEqual({
        provider: 'groq',
        limitRequests: null,
        remainingRequests: null,
        limitTokens: 60000,
        remainingTokens: 12000,
        resetAtMs: nowMs + 30_000,
        observedAtMs: nowMs,
      });
    });
  });

  // =========================================================================
  // 2. QuotaCoordinatorDO persistence, hydration, expiry & retention pruning
  // =========================================================================
  describe('QuotaCoordinatorDO provider_rate_limits caching, alarm flush, hydration & expiry', () => {
    it('re-exports PROVIDER_RATE_WINDOW_DEFAULTS directly from @wireseal/shared', () => {
      expect(DO_PROVIDER_RATE_WINDOW_DEFAULTS).toBe(PROVIDER_RATE_WINDOW_DEFAULTS);
    });

    it('stores upstreamRateLimit with 0 hot-path SQLite writes, flushes on alarm(), hydrates after cold restart, and expires passed resetAtMs / >24h snapshots', async () => {
      const { state, sqlite, writeQueries } = createInstrumentedSqliteDoState();
      const env = createBaseTestEnv();
      const coordinator = new QuotaCoordinatorDO(state, env);

      const t0 = Date.parse('2026-12-25T10:00:00.000Z');
      const acq = await coordinator.acquireWithCooldowns({
        userId: 'user_rl_do',
        modelId: 'google/gemma-4-31b-it:free',
        estimatedTokens: 100,
        quotaSource: 'byok',
        nowMs: t0,
      });
      expect(acq.lease.allowed).toBe(true);
      if (!acq.lease.allowed) throw new Error('expected lease allowed');

      const orSnapshot: ProviderRateLimitSnapshot = {
        provider: 'openrouter',
        limitRequests: 50,
        remainingRequests: 42,
        limitTokens: 100000,
        remainingTokens: 92000,
        resetAtMs: t0 + 3_600_000,
        observedAtMs: t0,
      };
      const groqSnapshotNoReset: ProviderRateLimitSnapshot = {
        provider: 'groq',
        limitRequests: 400,
        remainingRequests: 399,
        limitTokens: null,
        remainingTokens: null,
        resetAtMs: null,
        observedAtMs: t0,
      };

      const rel = await coordinator.releaseAndRecordCall({
        userId: 'user_rl_do',
        leaseId: acq.lease.leaseId,
        actualTokens: 90,
        modelId: 'google/gemma-4-31b-it:free',
        provider: 'openrouter',
        promptTokens: 60,
        completionTokens: 30,
        upstreamRateLimit: orSnapshot,
        nowMs: t0,
      });

      // Also record a second provider snapshot without resetAtMs
      await coordinator.recordCompletedCall({
        userId: 'user_rl_do',
        modelId: 'qwen/qwen3.8-27b',
        provider: 'groq',
        promptTokens: 40,
        completionTokens: 20,
        upstreamRateLimit: groqSnapshotNoReset,
        nowMs: t0,
      });

      // ZERO hot-path SQLite writes before alarm()!
      expect(writeQueries).toHaveLength(0);
      expect(rel.telemetry.upstreamRateLimits).toEqual([orSnapshot]);

      // Live RAM read before alarm includes both snapshots sorted by provider
      const liveBeforeFlush = await coordinator.getDailyTelemetry({
        userId: 'user_rl_do',
        nowMs: t0 + 5_000,
      });
      expect(liveBeforeFlush.upstreamRateLimits).toEqual([groqSnapshotNoReset, orSnapshot]);

      // Flush lazily in DO alarm()
      await coordinator.alarm();
      expect(writeQueries.some((q) => q.includes('INSERT INTO provider_rate_limits'))).toBe(true);

      // Cold restart over the exact same SQLite storage -> hydrates cleanly!
      const restarted = new QuotaCoordinatorDO(state, env);
      const afterRestart = await restarted.getDailyTelemetry({
        userId: 'user_rl_do',
        nowMs: t0 + 10_000,
      });
      expect(afterRestart.upstreamRateLimits).toEqual([groqSnapshotNoReset, orSnapshot]);

      // Exactly at openrouter's resetAtMs -> openrouter is immediately omitted, groq (resetAtMs: null) stays!
      const atReset = await restarted.getDailyTelemetry({
        userId: 'user_rl_do',
        nowMs: t0 + 3_600_000,
      });
      expect(atReset.upstreamRateLimits).toEqual([groqSnapshotNoReset]);

      // Past 24 hours -> even snapshots with resetAtMs: null are omitted!
      const after24h = await restarted.getDailyTelemetry({
        userId: 'user_rl_do',
        nowMs: t0 + 24 * 60 * 60 * 1000 + 1,
      });
      expect(after24h.upstreamRateLimits).toEqual([]);

      // Next-day call + alarm() prunes stale >24h rows from SQLite provider_rate_limits table!
      const tNextDay = t0 + 25 * 60 * 60 * 1000;
      await restarted.recordCompletedCall({
        userId: 'user_rl_do',
        modelId: 'google/gemma-4-31b-it:free',
        provider: 'vaaya',
        promptTokens: 10,
        completionTokens: 10,
        upstreamRateLimit: {
          provider: 'vaaya',
          limitRequests: 200,
          remainingRequests: 199,
          limitTokens: null,
          remainingTokens: null,
          resetAtMs: tNextDay + 60_000,
          observedAtMs: tNextDay,
        },
        nowMs: tNextDay,
      });
      await restarted.alarm();

      const remainingRows = sqlite
        .prepare('SELECT provider FROM provider_rate_limits WHERE user_id = ? ORDER BY provider')
        .all('user_rl_do') as Array<{ provider: string }>;
      expect(remainingRows.map((r) => r.provider)).toEqual(['vaaya']);
    });

    it('stores, expires, and resets upstreamRateLimits in FallbackInMemoryQuotaLimiter', async () => {
      const env = createBaseTestEnv(); // no QUOTA_DO binding -> fallback limiter
      const t0 = Date.parse('2026-12-25T10:00:00.000Z');
      await releaseQuotaAndRecordCall(env, {
        userId: 'user_fallback_rl',
        leaseId: 'lease_nonexistent',
        actualTokens: 50,
        modelId: 'google/gemma-4-31b-it:free',
        provider: 'openrouter',
        promptTokens: 30,
        completionTokens: 20,
        upstreamRateLimit: {
          provider: 'openrouter',
          limitRequests: 50,
          remainingRequests: 41,
          limitTokens: null,
          remainingTokens: null,
          resetAtMs: t0 + 120_000,
          observedAtMs: t0,
        },
        nowMs: t0,
      });

      const active = await getUserDailyTelemetry(env, {
        userId: 'user_fallback_rl',
        nowMs: t0 + 60_000,
      });
      expect(active.upstreamRateLimits).toHaveLength(1);
      expect(active.upstreamRateLimits[0]?.remainingRequests).toBe(41);

      const expired = await getUserDailyTelemetry(env, {
        userId: 'user_fallback_rl',
        nowMs: t0 + 120_000,
      });
      expect(expired.upstreamRateLimits).toEqual([]);

      resetFallbackQuotaLimiterForTests();
      const afterReset = await getUserDailyTelemetry(env, {
        userId: 'user_fallback_rl',
        nowMs: t0 + 1_000,
      });
      expect(afterReset.upstreamRateLimits).toEqual([]);
    });
  });

  // =========================================================================
  // 3. End-to-End Inference Capture + GET /v1/account/telemetry & /v1/account/quotas
  // =========================================================================
  describe('End-to-end inference header capture into /v1/account/telemetry and /v1/account/quotas', () => {
    it('captures upstream x-ratelimit-* headers from /v1/chat/completions (non-streaming & streaming), /v1/messages, and /v1/responses and exposes them in /v1/account/telemetry & /v1/account/quotas with zero extra upstream calls', async () => {
      const { state } = createSqliteDoState();
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v79_quota_e2e_key';
      const userId = 'user_v79_quota_e2e';
      await seedApiKeyInKv(kv, rawKey, { id: 'key_v79_1', userId });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v79-test');

      let coordinator!: QuotaCoordinatorDO;
      const quotaNamespace: DurableObjectNamespaceLike = {
        idFromName: (name) => name,
        get: () => coordinator,
      };

      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        QUOTA_DO: quotaNamespace,
        WIRESEAL_INTERNAL_SECRET: 'internal_v79_secret',
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });
      coordinator = new QuotaCoordinatorDO(state, env);

      const t0 = Date.parse('2026-12-25T10:30:00.000Z');

      // Seed disabled zero-signup pool preference + an offline provider in outage KV & catalog:live:v2
      await saveUserPoolPreferences({
        userId,
        env,
        disabledZeroSignupPools: ['kilo-gateway'],
        nowMs: t0,
      });
      await recordProviderMaintenanceOutage(env, 'coarena', 'maintenance', t0);
      kv.seed(KV_CATALOG_LIVE_KEY, {
        version: 2,
        syncedAt: new Date(t0).toISOString(),
        fetchedAtMs: t0,
        providers: {
          openrouter: {
            ids: ['google/gemma-4-31b-it:free'],
            source: 'live-fetch',
            syncedAt: new Date(t0).toISOString(),
          },
          vaaya: {
            ids: [],
            source: 'provider-offline',
            syncedAt: new Date(t0).toISOString(),
            reason: 'http-503',
          },
        },
        quantization: {},
      });

      let upstreamFetchCount = 0;
      const app = createGatewayApp({
        now: () => t0,
        resolveUserCredentials: async () => [
          {
            provider: 'openrouter',
            apiKey: 'sk-or-v1-v79-test-key',
            quotaSource: 'byok',
            keyLabel: 'primary',
          },
          {
            provider: 'groq',
            apiKey: 'gsk_v79_test_key',
            quotaSource: 'byok',
            keyLabel: 'primary',
          },
        ],
        fetchImpl: async (input, init) => {
          upstreamFetchCount++;
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          const bodyText = typeof init?.body === 'string' ? init.body : '';
          const isStream = bodyText.includes('"stream":true');

          if (new URL(url).hostname === 'api.groq.com') {
            if (isStream) {
              return new Response(
                createSseStream([
                  `data: ${JSON.stringify({
                    id: 'chatcmpl_groq_stream_1',
                    object: 'chat.completion.chunk',
                    created: Math.floor(t0 / 1000),
                    model: 'qwen/qwen3-32b',
                    choices: [{ index: 0, delta: { content: 'stream ok' }, finish_reason: null }],
                  })}\n\n`,
                  `data: ${JSON.stringify({
                    id: 'chatcmpl_groq_stream_1',
                    object: 'chat.completion.chunk',
                    created: Math.floor(t0 / 1000),
                    model: 'qwen/qwen3-32b',
                    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
                    usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
                  })}\n\n`,
                  'data: [DONE]\n\n',
                ]),
                {
                  status: 200,
                  headers: {
                    'Content-Type': 'text/event-stream; charset=utf-8',
                    'RateLimit-Limit': '400, 400;w=86400',
                    'RateLimit-Remaining': '388',
                    'RateLimit-Reset': '7200',
                  },
                },
              );
            }
            return new Response(
              JSON.stringify({
                id: 'chatcmpl_groq_1',
                object: 'chat.completion',
                created: Math.floor(t0 / 1000),
                model: 'qwen/qwen3-32b',
                choices: [
                  { index: 0, message: { role: 'assistant', content: 'groq ok' }, finish_reason: 'stop' },
                ],
                usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
              }),
              {
                status: 200,
                headers: {
                  'Content-Type': 'application/json',
                  'x-ratelimit-limit-requests': '400',
                  'x-ratelimit-remaining-requests': '390',
                  'x-ratelimit-reset-requests': '7200s',
                },
              },
            );
          }

          return new Response(
            JSON.stringify({
              id: 'chatcmpl_or_v79_1',
              object: 'chat.completion',
              created: Math.floor(t0 / 1000),
              model: 'google/gemma-4-31b-it:free',
              choices: [
                { index: 0, message: { role: 'assistant', content: 'openrouter ok' }, finish_reason: 'stop' },
              ],
              usage: { prompt_tokens: 14, completion_tokens: 6, total_tokens: 20 },
            }),
            {
              status: 200,
              headers: {
                'Content-Type': 'application/json',
                'x-ratelimit-limit-requests': '50',
                'x-ratelimit-remaining-requests': '42',
                'x-ratelimit-reset-requests': '3600s',
              },
            },
          );
        },
      });

      // 1. Non-streaming /v1/chat/completions on openrouter
      const ctx1 = createMockExecutionContext();
      const chatRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'openrouter',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            messages: [{ role: 'user', content: 'ping quota' }],
          }),
        },
        env,
        ctx1.executionCtx,
      );
      expect(chatRes.status).toBe(200);
      await ctx1.flushWaitUntil();

      // 2. Streaming /v1/chat/completions on groq (RFC RateLimit-* headers)
      const ctx2 = createMockExecutionContext();
      const streamRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'groq',
          },
          body: JSON.stringify({
            model: 'qwen/qwen3.8-27b',
            stream: true,
            messages: [{ role: 'user', content: 'ping stream quota' }],
          }),
        },
        env,
        ctx2.executionCtx,
      );
      expect(streamRes.status).toBe(200);
      await streamRes.text();
      await ctx2.flushWaitUntil();

      const fetchesAfterInference = upstreamFetchCount;
      expect(fetchesAfterInference).toBe(2);

      // 3. Verify GET /v1/account/telemetry exposes both live snapshots
      const telRes = await app.request(
        'http://api.wireseal.dev/v1/account/telemetry',
        { headers: { Authorization: `Bearer ${rawKey}` } },
        env,
      );
      expect(telRes.status).toBe(200);
      const telJson = (await telRes.json()) as UserDailyTelemetry;
      expect(telJson.upstreamRateLimits).toEqual([
        {
          provider: 'groq',
          limitRequests: 400,
          remainingRequests: 388,
          limitTokens: null,
          remainingTokens: null,
          resetAtMs: t0 + 7_200_000,
          observedAtMs: t0,
        },
        {
          provider: 'openrouter',
          limitRequests: 50,
          remainingRequests: 42,
          limitTokens: null,
          remainingTokens: null,
          resetAtMs: t0 + 3_600_000,
          observedAtMs: t0,
        },
      ]);

      // 4. Verify GET /v1/account/quotas via API key auth
      const quotasApiKeyRes = await app.request(
        'http://api.wireseal.dev/v1/account/quotas',
        { headers: { Authorization: `Bearer ${rawKey}` } },
        env,
      );
      expect(quotasApiKeyRes.status).toBe(200);
      expect(quotasApiKeyRes.headers.get('cache-control')).toBe('private, no-store');
      const quotasApiKeyJson = (await quotasApiKeyRes.json()) as {
        available: boolean;
        userId: string;
        day: string;
        byProvider: Record<string, number>;
        activeCooldowns: unknown[];
        upstreamRateLimits: ProviderRateLimitSnapshot[];
        disabledZeroSignupProviders: string[];
        offlineProviders: string[];
        providerDefaults: typeof PROVIDER_RATE_WINDOW_DEFAULTS;
      };
      expect(quotasApiKeyJson.available).toBe(true);
      expect(quotasApiKeyJson.userId).toBe(userId);
      expect(quotasApiKeyJson.day).toBe('2026-12-25');
      expect(quotasApiKeyJson.byProvider).toEqual({ openrouter: 1, groq: 1 });
      expect(quotasApiKeyJson.activeCooldowns).toEqual([]);
      expect(quotasApiKeyJson.upstreamRateLimits).toEqual(telJson.upstreamRateLimits);
      expect(quotasApiKeyJson.disabledZeroSignupProviders).toEqual(['kilo-gateway']);
      expect(quotasApiKeyJson.offlineProviders).toEqual(['coarena', 'vaaya']);
      expect(quotasApiKeyJson.providerDefaults.openrouter).toEqual(
        PROVIDER_RATE_WINDOW_DEFAULTS.openrouter,
      );

      // 5. Verify GET /v1/account/quotas via X-Wireseal-Internal-Secret + ?userId=...
      const quotasInternalRes = await app.request(
        `http://api.wireseal.dev/v1/account/quotas?userId=${userId}`,
        { headers: { 'X-Wireseal-Internal-Secret': 'internal_v79_secret' } },
        env,
      );
      expect(quotasInternalRes.status).toBe(200);
      expect(await quotasInternalRes.json()).toEqual(quotasApiKeyJson);

      // 6. Verify auth error guards on GET /v1/account/quotas
      const missingUserIdRes = await app.request(
        'http://api.wireseal.dev/v1/account/quotas',
        { headers: { 'X-Wireseal-Internal-Secret': 'internal_v79_secret' } },
        env,
      );
      expect(missingUserIdRes.status).toBe(400);

      const badSecretRes = await app.request(
        `http://api.wireseal.dev/v1/account/quotas?userId=${userId}`,
        { headers: { 'X-Wireseal-Internal-Secret': 'wrong_secret' } },
        env,
      );
      expect(badSecretRes.status).toBe(401);

      const unauthRes = await app.request(
        'http://api.wireseal.dev/v1/account/quotas',
        {},
        env,
      );
      expect(unauthRes.status).toBe(401);

      // CRITICAL: ZERO extra upstream network calls from /v1/account/telemetry or /v1/account/quotas!
      expect(upstreamFetchCount).toBe(fetchesAfterInference);
    });

    it('captures upstream rate-limit headers from /v1/messages and /v1/responses into telemetry & quotas', async () => {
      const { state } = createSqliteDoState();
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v79_multi_protocol_key';
      const userId = 'user_v79_multi_proto';
      await seedApiKeyInKv(kv, rawKey, { id: 'key_v79_2', userId });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v79-multi');

      let coordinator!: QuotaCoordinatorDO;
      const quotaNamespace: DurableObjectNamespaceLike = {
        idFromName: (name) => name,
        get: () => coordinator,
      };
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        QUOTA_DO: quotaNamespace,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });
      coordinator = new QuotaCoordinatorDO(state, env);

      const t0 = Date.parse('2026-12-25T11:00:00.000Z');
      const app = createGatewayApp({
        now: () => t0,
        resolveUserCredentials: async () => [
          {
            provider: 'openrouter',
            apiKey: 'sk-or-v1-v79-multi',
            quotaSource: 'byok',
            keyLabel: 'primary',
          },
          {
            provider: 'groq',
            apiKey: 'gsk_v79_multi',
            quotaSource: 'byok',
            keyLabel: 'primary',
          },
        ],
        fetchImpl: async (input) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (new URL(url).hostname === 'api.groq.com') {
            return new Response(
              JSON.stringify({
                id: 'chatcmpl_resp_groq',
                object: 'chat.completion',
                created: Math.floor(t0 / 1000),
                model: 'qwen/qwen3-32b',
                choices: [
                  { index: 0, message: { role: 'assistant', content: 'responses ok' }, finish_reason: 'stop' },
                ],
                usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 },
              }),
              {
                status: 200,
                headers: {
                  'Content-Type': 'application/json',
                  'x-ratelimit-limit-requests': '400',
                  'x-ratelimit-remaining-requests': '377',
                  'x-ratelimit-reset-requests': '600s',
                },
              },
            );
          }
          return new Response(
            JSON.stringify({
              id: 'chatcmpl_msg_or',
              object: 'chat.completion',
              created: Math.floor(t0 / 1000),
              model: 'google/gemma-4-31b-it:free',
              choices: [
                { index: 0, message: { role: 'assistant', content: 'messages ok' }, finish_reason: 'stop' },
              ],
              usage: { prompt_tokens: 9, completion_tokens: 5, total_tokens: 14 },
            }),
            {
              status: 200,
              headers: {
                'Content-Type': 'application/json',
                'x-ratelimit-limit-requests': '50',
                'x-ratelimit-remaining-requests': '31',
                'x-ratelimit-reset-requests': '1800s',
              },
            },
          );
        },
      });

      // 1. Anthropic /v1/messages -> openrouter
      const ctxMsg = createMockExecutionContext();
      const msgRes = await app.request(
        'http://api.wireseal.dev/v1/messages',
        {
          method: 'POST',
          headers: {
            'x-api-key': rawKey,
            'anthropic-version': '2023-06-01',
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'openrouter',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            max_tokens: 64,
            messages: [{ role: 'user', content: 'hello anthropic' }],
          }),
        },
        env,
        ctxMsg.executionCtx,
      );
      expect(msgRes.status).toBe(200);
      await ctxMsg.flushWaitUntil();

      // 2. OpenAI Responses /v1/responses -> groq
      const ctxResp = createMockExecutionContext();
      const respRes = await app.request(
        'http://api.wireseal.dev/v1/responses',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'groq',
          },
          body: JSON.stringify({
            model: 'qwen/qwen3.8-27b',
            input: 'hello responses',
          }),
        },
        env,
        ctxResp.executionCtx,
      );
      expect(respRes.status).toBe(200);
      await ctxResp.flushWaitUntil();

      const quotasRes = await app.request(
        'http://api.wireseal.dev/v1/account/quotas',
        { headers: { Authorization: `Bearer ${rawKey}` } },
        env,
      );
      expect(quotasRes.status).toBe(200);
      const quotas = (await quotasRes.json()) as {
        upstreamRateLimits: ProviderRateLimitSnapshot[];
      };
      expect(quotas.upstreamRateLimits).toEqual([
        {
          provider: 'groq',
          limitRequests: 400,
          remainingRequests: 377,
          limitTokens: null,
          remainingTokens: null,
          resetAtMs: t0 + 600_000,
          observedAtMs: t0,
        },
        {
          provider: 'openrouter',
          limitRequests: 50,
          remainingRequests: 31,
          limitTokens: null,
          remainingTokens: null,
          resetAtMs: t0 + 1_800_000,
          observedAtMs: t0,
        },
      ]);
    });
  });

  // =========================================================================
  // 4. Adversarial Review Regression Suite (Defects #1 - #4)
  // =========================================================================
  describe('Adversarial review regressions — 429 capture, header edge cases, drift/abort/repair, and DO/auth hardening', () => {
    // Defect #1: Upstream 429 preserves rate-limit headers past 90s cooldown & sibling key 200 overwrites
    it('records upstream 429 rate-limit headers into provider_rate_limits past 90s cooldown, synthesizes remainingRequests: 0 on Retry-After-only 429, and lets sibling key 200 OK overwrite cleanly', async () => {
      const { state } = createSqliteDoState();
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v79_429_capture_key';
      const userId = 'user_v79_429_capture';
      await seedApiKeyInKv(kv, rawKey, { id: 'key_v79_429', userId });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v79-429');

      let coordinator!: QuotaCoordinatorDO;
      const quotaNamespace: DurableObjectNamespaceLike = {
        idFromName: (name) => name,
        get: () => coordinator,
      };
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        QUOTA_DO: quotaNamespace,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });
      coordinator = new QuotaCoordinatorDO(state, env);

      const t0 = Date.parse('2026-12-25T10:00:00.000Z');
      let nowMs = t0;

      // 1A. Single-key upstream 429 with 12-hour RPD reset (43200s) — terminating 429
      const app429 = createGatewayApp({
        now: () => nowMs,
        resolveUserCredentials: async () => [
          {
            provider: 'openrouter',
            apiKey: 'sk-or-v1-exhausted-primary',
            quotaSource: 'byok',
            keyLabel: 'primary',
          },
          {
            provider: 'groq',
            apiKey: 'gsk_retry_after_only',
            quotaSource: 'byok',
            keyLabel: 'primary',
          },
        ],
        fetchImpl: async (input) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (new URL(url).hostname === 'api.groq.com') {
            // 429 without explicit remainingRequests — only Retry-After: 7200
            return new Response(
              JSON.stringify({ error: { message: 'Daily limit reached' } }),
              {
                status: 429,
                headers: {
                  'Content-Type': 'application/json',
                  'Retry-After': '7200',
                },
              },
            );
          }
          return new Response(
            JSON.stringify({ error: { message: 'Free daily RPD exhausted' } }),
            {
              status: 429,
              headers: {
                'Content-Type': 'application/json',
                'x-ratelimit-limit-requests': '50',
                'x-ratelimit-remaining-requests': '0',
                'x-ratelimit-reset-requests': '43200s',
              },
            },
          );
        },
      });

      const ctxOr429 = createMockExecutionContext();
      const orRes = await app429.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'openrouter',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            messages: [{ role: 'user', content: 'hit 429' }],
          }),
        },
        env,
        ctxOr429.executionCtx,
      );
      expect(orRes.status).toBe(429);
      await ctxOr429.flushWaitUntil();

      // Also hit groq with Retry-After-only 429 (no x-ratelimit-remaining-requests header)
      const ctxGroq429 = createMockExecutionContext();
      const groqRes = await app429.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'groq',
          },
          body: JSON.stringify({
            model: 'qwen/qwen3.8-27b',
            messages: [{ role: 'user', content: 'hit groq 429' }],
          }),
        },
        env,
        ctxGroq429.executionCtx,
      );
      expect(groqRes.status).toBe(429);
      await ctxGroq429.flushWaitUntil();

      // Flush to SQLite and cold-restart DO, then advance clock 120s (PAST the clamped 90s cooldown!)
      await coordinator.alarm();
      coordinator = new QuotaCoordinatorDO(state, env);
      nowMs = t0 + 120_000;

      const quotasAfterCooldownRes = await app429.request(
        'http://api.wireseal.dev/v1/account/quotas',
        { headers: { Authorization: `Bearer ${rawKey}` } },
        env,
      );
      expect(quotasAfterCooldownRes.status).toBe(200);
      const quotasAfterCooldown = (await quotasAfterCooldownRes.json()) as {
        activeCooldowns: unknown[];
        upstreamRateLimits: ProviderRateLimitSnapshot[];
      };
      // Cooldown expired after 90s, but BOTH 429 snapshots survive with exact real reset timestamps!
      expect(quotasAfterCooldown.activeCooldowns).toEqual([]);
      expect(quotasAfterCooldown.upstreamRateLimits).toEqual([
        {
          provider: 'groq',
          limitRequests: null,
          remainingRequests: 0,
          limitTokens: null,
          remainingTokens: null,
          resetAtMs: t0 + 7_200_000,
          observedAtMs: t0,
        },
        {
          provider: 'openrouter',
          limitRequests: 50,
          remainingRequests: 0,
          limitTokens: null,
          remainingTokens: null,
          resetAtMs: t0 + 43_200_000,
          observedAtMs: t0,
        },
      ]);

      // 1B. Multi-key failover on same provider: primary hits 429, secondary succeeds with 200 OK -> overwrites 429 snapshot!
      nowMs = t0 + 200_000;
      const tFailover = nowMs;
      const appSibling = createGatewayApp({
        now: () => nowMs,
        resolveUserCredentials: async () => [
          {
            provider: 'openrouter',
            apiKey: 'sk-or-v1-exhausted-key-1',
            quotaSource: 'byok',
            keyLabel: 'primary',
          },
          {
            provider: 'openrouter',
            apiKey: 'sk-or-v1-healthy-key-2',
            quotaSource: 'byok',
            keyLabel: 'secondary',
          },
        ],
        fetchImpl: async (_input, init) => {
          const authHeader =
            (init?.headers as Record<string, string> | undefined)?.Authorization ?? '';
          if (authHeader.includes('exhausted-key-1')) {
            return new Response(JSON.stringify({ error: { message: 'key 1 exhausted' } }), {
              status: 429,
              headers: {
                'Content-Type': 'application/json',
                'x-ratelimit-limit-requests': '50',
                'x-ratelimit-remaining-requests': '0',
                'x-ratelimit-reset-requests': '43200s',
              },
            });
          }
          return new Response(
            JSON.stringify({
              id: 'chatcmpl_sibling_ok',
              object: 'chat.completion',
              created: Math.floor(tFailover / 1000),
              model: 'google/gemma-4-31b-it:free',
              choices: [
                { index: 0, message: { role: 'assistant', content: 'key 2 ok' }, finish_reason: 'stop' },
              ],
              usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
            }),
            {
              status: 200,
              headers: {
                'Content-Type': 'application/json',
                'x-ratelimit-limit-requests': '50',
                'x-ratelimit-remaining-requests': '47',
                'x-ratelimit-reset-requests': '3600s',
              },
            },
          );
        },
      });

      const ctxSibling = createMockExecutionContext();
      const siblingRes = await appSibling.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'openrouter',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            messages: [{ role: 'user', content: 'sibling failover' }],
          }),
        },
        env,
        ctxSibling.executionCtx,
      );
      expect(siblingRes.status).toBe(200);
      await ctxSibling.flushWaitUntil();

      const quotasAfterSiblingRes = await appSibling.request(
        'http://api.wireseal.dev/v1/account/quotas',
        { headers: { Authorization: `Bearer ${rawKey}` } },
        env,
      );
      const quotasAfterSibling = (await quotasAfterSiblingRes.json()) as {
        upstreamRateLimits: ProviderRateLimitSnapshot[];
      };
      const orSnap = quotasAfterSibling.upstreamRateLimits.find((s) => s.provider === 'openrouter');
      expect(orSnap).toEqual({
        provider: 'openrouter',
        limitRequests: 50,
        remainingRequests: 47,
        limitTokens: null,
        remainingTokens: null,
        resetAtMs: tFailover + 3_600_000,
        observedAtMs: tFailover,
      });
    });

    // Defect #2: 0-second/past-epoch reset, cross-dimension reset isolation, negative remaining, token limit policy suffix
    it('handles 0-second/past-epoch resets without 24h pinning, avoids cross-dimension reset mixing, clamps negative remaining to 0, and parses token limit policy suffixes', async () => {
      const nowMs = Date.parse('2026-12-25T10:00:00.000Z');

      // 2A. 0-second reset header sets resetAtMs = observedAtMs (NOT null) and immediately expires in DO
      const zeroResetHints = parseRateLimitHeaders(
        new Headers({
          'x-ratelimit-limit-requests': '50',
          'x-ratelimit-remaining-requests': '0',
          'x-ratelimit-reset-requests': '0',
        }),
        nowMs,
      );
      expect(zeroResetHints.resetRequestsSeconds).toBe(0);
      const zeroResetSnap = toProviderRateLimitSnapshot('openrouter', zeroResetHints, nowMs);
      expect(zeroResetSnap).toEqual({
        provider: 'openrouter',
        limitRequests: 50,
        remainingRequests: 0,
        limitTokens: null,
        remainingTokens: null,
        resetAtMs: nowMs,
        observedAtMs: nowMs,
      });

      // Past epoch timestamp also evaluates to 0s -> resetAtMs = observedAtMs (NOT null!)
      const pastEpochHints = parseRateLimitHeaders(
        new Headers({
          'X-RateLimit-Limit': '50',
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(nowMs - 5_000),
        }),
        nowMs,
      );
      expect(pastEpochHints.resetRequestsSeconds).toBe(0);
      const pastEpochSnap = toProviderRateLimitSnapshot('groq', pastEpochHints, nowMs);
      expect(pastEpochSnap?.resetAtMs).toBe(nowMs);

      // Verify QuotaCoordinatorDO immediately expires resetAtMs === nowMs instead of pinning for 24h!
      const { state } = createSqliteDoState();
      const coordinator = new QuotaCoordinatorDO(state, createBaseTestEnv());
      const telZero = await coordinator.recordCompletedCall({
        userId: 'user_zero_reset',
        modelId: 'google/gemma-4-31b-it:free',
        provider: 'openrouter',
        promptTokens: 10,
        completionTokens: 5,
        upstreamRateLimit: zeroResetSnap,
        nowMs,
      });
      expect(telZero.upstreamRateLimits).toEqual([]);

      // 2B. Cross-dimension reset isolation: reset-tokens (60s TPM) MUST NOT mix into request-level resetAtMs!
      const crossDimHints = parseRateLimitHeaders(
        new Headers({
          'x-ratelimit-limit-requests': '50',
          'x-ratelimit-remaining-requests': '0',
          'x-ratelimit-limit-tokens': '100000;w=60',
          'x-ratelimit-remaining-tokens': '80000',
          'x-ratelimit-reset-tokens': '60s',
        }),
        nowMs,
      );
      expect(crossDimHints.limitTokens).toBe(100000);
      expect(crossDimHints.resetRequestsSeconds).toBeNull();
      expect(crossDimHints.resetTokensSeconds).toBe(60);
      const crossDimSnap = toProviderRateLimitSnapshot('openrouter', crossDimHints, nowMs);
      expect(crossDimSnap).toEqual({
        provider: 'openrouter',
        limitRequests: 50,
        remainingRequests: 0,
        limitTokens: 100000,
        remainingTokens: 80000,
        resetAtMs: null,
        observedAtMs: nowMs,
      });

      // Even on a 429 where retryAfterSeconds was derived from resetTokensSeconds, do NOT mix into request-level resetAtMs!
      const crossDim429Snap = toUpstream429RateLimitSnapshot(
        'openrouter',
        crossDimHints,
        60,
        nowMs,
      );
      expect(crossDim429Snap?.resetAtMs).toBeNull();

      // 2C. Negative remaining (Redis DECR sliding window) clamps to 0 & triggers proactive cooldown
      const negRemainingHints = parseRateLimitHeaders(
        new Headers({
          'x-ratelimit-limit': '100',
          'x-ratelimit-remaining': '-1',
          'x-ratelimit-limit-tokens': '100000;w=60',
          'x-ratelimit-remaining-tokens': '-42',
          'x-ratelimit-reset': '120',
        }),
        nowMs,
      );
      expect(negRemainingHints.remainingRequests).toBe(0);
      expect(negRemainingHints.remainingTokens).toBe(0);
      expect(negRemainingHints.limitTokens).toBe(100000);
      expect(negRemainingHints.shouldProactivelyCooldown).toBe(true);
      const negSnap = toProviderRateLimitSnapshot('vaaya', negRemainingHints, nowMs);
      expect(negSnap).toEqual({
        provider: 'vaaya',
        limitRequests: 100,
        remainingRequests: 0,
        limitTokens: 100000,
        remainingTokens: 0,
        resetAtMs: nowMs + 120_000,
        observedAtMs: nowMs,
      });
    });

    // Defect #3: Zero latency drift on epoch reset, aborted stream 499 preserves rate limit, structured-output repair propagates fresher hints
    it('prevents +latencyMs drift on epoch reset headers, preserves streamUpstreamRateLimit on mid-stream abort (499), and propagates structured-output repair retry rateLimitHints', async () => {
      const { state } = createSqliteDoState();
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v79_drift_abort_repair_key';
      const userId = 'user_v79_drift_abort_repair';
      await seedApiKeyInKv(kv, rawKey, { id: 'key_v79_d3', userId });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v79-d3');

      let coordinator!: QuotaCoordinatorDO;
      const quotaNamespace: DurableObjectNamespaceLike = {
        idFromName: (name) => name,
        get: () => coordinator,
      };
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        QUOTA_DO: quotaNamespace,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });
      coordinator = new QuotaCoordinatorDO(state, env);

      const tStart = Date.parse('2026-12-25T10:00:00.000Z');
      let clockMs = tStart;
      // Exact epoch reset 60s after header arrival (tStart + 5s + 60s = tStart + 65s)
      const exactResetEpochMs = tStart + 65_000;

      // 3A. Latency drift test: upstream takes 5s to return headers, then body read advances clock +4s
      const appDrift = createGatewayApp({
        now: () => clockMs,
        resolveUserCredentials: async () => [
          {
            provider: 'openrouter',
            apiKey: 'sk-or-v1-drift-test',
            quotaSource: 'byok',
            keyLabel: 'primary',
          },
        ],
        fetchImpl: async () => {
          // Simulate 5 seconds of upstream TTFB / failover latency before headers arrive
          clockMs = tStart + 5_000;
          const payload = JSON.stringify({
            id: 'chatcmpl_drift_1',
            object: 'chat.completion',
            created: Math.floor(clockMs / 1000),
            model: 'google/gemma-4-31b-it:free',
            choices: [
              { index: 0, message: { role: 'assistant', content: 'drift ok' }, finish_reason: 'stop' },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          });
          // Simulate body streaming taking another 4 seconds AFTER response headers arrive!
          const encoder = new TextEncoder();
          const slowBody = new ReadableStream<Uint8Array>(
            {
              pull(controller) {
                clockMs = tStart + 9_000;
                controller.enqueue(encoder.encode(payload));
                controller.close();
              },
            },
            { highWaterMark: 0 },
          );
          return new Response(slowBody, {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'X-RateLimit-Limit': '50',
              'X-RateLimit-Remaining': '40',
              'X-RateLimit-Reset': String(Math.floor(exactResetEpochMs / 1000)),
            },
          });
        },
      });

      const ctxDrift = createMockExecutionContext();
      const driftRes = await appDrift.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'openrouter',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            messages: [{ role: 'user', content: 'check drift' }],
          }),
        },
        env,
        ctxDrift.executionCtx,
      );
      expect(driftRes.status).toBe(200);
      await ctxDrift.flushWaitUntil();

      const driftTel = await coordinator.getDailyTelemetry({ userId, nowMs: clockMs });
      const orDriftSnap = driftTel.upstreamRateLimits.find((s) => s.provider === 'openrouter');
      expect(orDriftSnap).toEqual({
        provider: 'openrouter',
        limitRequests: 50,
        remainingRequests: 40,
        limitTokens: null,
        remainingTokens: null,
        // Exact epoch tStart + 65_000 (NOT drifted by +4s body read or +5s TTFB!)
        resetAtMs: exactResetEpochMs,
        observedAtMs: tStart + 5_000,
      });

      // 3B. Mid-stream client abort (499): cancelling reader still records streamUpstreamRateLimit via releaseQuotaLease!
      clockMs = tStart + 10_000;
      const tAbort = clockMs;
      const appAbort = createGatewayApp({
        now: () => clockMs,
        resolveUserCredentials: async () => [
          {
            provider: 'groq',
            apiKey: 'gsk_abort_stream_test',
            quotaSource: 'byok',
            keyLabel: 'primary',
          },
        ],
        fetchImpl: async () => {
          const encoder = new TextEncoder();
          let pulled = 0;
          const openEndedSse = new ReadableStream<Uint8Array>({
            pull(controller) {
              pulled++;
              if (pulled === 1) {
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({
                      id: 'chatcmpl_abort_1',
                      object: 'chat.completion.chunk',
                      created: Math.floor(tAbort / 1000),
                      model: 'qwen/qwen3-32b',
                      choices: [{ index: 0, delta: { content: 'chunk-1' }, finish_reason: null }],
                    })}\n\n`,
                  ),
                );
              }
              // Keep stream open waiting for next chunk until client aborts/cancels
            },
          });
          return new Response(openEndedSse, {
            status: 200,
            headers: {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'x-ratelimit-limit-requests': '400',
              'x-ratelimit-remaining-requests': '355',
              'x-ratelimit-reset-requests': '300s',
            },
          });
        },
      });

      const ctxAbort = createMockExecutionContext();
      const abortRes = await appAbort.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'groq',
          },
          body: JSON.stringify({
            model: 'qwen/qwen3.8-27b',
            stream: true,
            messages: [{ role: 'user', content: 'abort mid stream' }],
          }),
        },
        env,
        ctxAbort.executionCtx,
      );
      expect(abortRes.status).toBe(200);
      const reader = abortRes.body!.getReader();
      await reader.read(); // Consume first chunk
      await reader.cancel('client disconnected mid-stream');
      await ctxAbort.flushWaitUntil();

      // Verify groq's rate-limit snapshot was recorded even though the stream aborted!
      await coordinator.alarm();
      const restartedAfterAbort = new QuotaCoordinatorDO(state, env);
      const telAfterAbort = await restartedAfterAbort.getDailyTelemetry({
        userId,
        nowMs: tAbort + 1_000,
      });
      const groqAbortSnap = telAfterAbort.upstreamRateLimits.find((s) => s.provider === 'groq');
      expect(groqAbortSnap).toEqual({
        provider: 'groq',
        limitRequests: 400,
        remainingRequests: 355,
        limitTokens: null,
        remainingTokens: null,
        resetAtMs: tAbort + 300_000,
        observedAtMs: tAbort,
      });
      coordinator = restartedAfterAbort;

      // 3C. Structured-output auto-repair retry propagates fresher rateLimitHints & proactive cooldown!
      clockMs = tStart + 20_000;
      const tRepairInitial = clockMs;
      let repairCallCount = 0;
      const appRepair = createGatewayApp({
        now: () => clockMs,
        resolveUserCredentials: async () => [
          {
            provider: 'openrouter',
            apiKey: 'sk-or-v1-repair-test',
            quotaSource: 'byok',
            keyLabel: 'primary',
          },
        ],
        fetchImpl: async () => {
          repairCallCount++;
          if (repairCallCount === 1) {
            // Initial response fails JSON schema validation with remaining: 1
            return new Response(
              JSON.stringify({
                id: 'chatcmpl_repair_1',
                object: 'chat.completion',
                created: Math.floor(clockMs / 1000),
                model: 'google/gemma-4-31b-it:free',
                choices: [
                  {
                    index: 0,
                    message: { role: 'assistant', content: 'not valid json at all' },
                    finish_reason: 'stop',
                  },
                ],
                usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
              }),
              {
                status: 200,
                headers: {
                  'Content-Type': 'application/json',
                  'x-ratelimit-limit-requests': '50',
                  'x-ratelimit-remaining-requests': '1',
                  'x-ratelimit-reset-requests': '3600s',
                },
              },
            );
          }
          // Auto-repair retry succeeds 2s later with remaining: 0 (triggering proactive cooldown too!)
          clockMs = tRepairInitial + 2_000;
          return new Response(
            JSON.stringify({
              id: 'chatcmpl_repair_2',
              object: 'chat.completion',
              created: Math.floor(clockMs / 1000),
              model: 'google/gemma-4-31b-it:free',
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: '{"answer":"fixed"}' },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 20, completion_tokens: 6, total_tokens: 26 },
            }),
            {
              status: 200,
              headers: {
                'Content-Type': 'application/json',
                'x-ratelimit-limit-requests': '50',
                'x-ratelimit-remaining-requests': '0',
                'x-ratelimit-reset-requests': '3598s',
              },
            },
          );
        },
      });

      const ctxRepair = createMockExecutionContext();
      const repairRes = await appRepair.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'openrouter',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            messages: [{ role: 'user', content: 'return json' }],
            response_format: {
              type: 'json_schema',
              json_schema: {
                name: 'answer_schema',
                schema: {
                  type: 'object',
                  properties: { answer: { type: 'string' } },
                  required: ['answer'],
                },
              },
            },
          }),
        },
        env,
        ctxRepair.executionCtx,
      );
      expect(repairRes.status).toBe(200);
      expect(repairRes.headers.get(WIRESEAL_HEADERS.STRUCTURED_OUTPUT)).toBe('repaired');
      expect(repairCallCount).toBe(2);
      await ctxRepair.flushWaitUntil();

      const telAfterRepair = await coordinator.getDailyTelemetry({ userId, nowMs: clockMs });
      const orRepairSnap = telAfterRepair.upstreamRateLimits.find((s) => s.provider === 'openrouter');
      expect(orRepairSnap).toEqual({
        provider: 'openrouter',
        limitRequests: 50,
        remainingRequests: 0,
        limitTokens: null,
        remainingTokens: null,
        resetAtMs: tRepairInitial + 2_000 + 3_598_000,
        observedAtMs: tRepairInitial + 2_000,
      });
      // Repair retry's remainingRequests: 0 also triggered proactive cooldown!
      expect(
        telAfterRepair.activeCooldowns.some(
          (cd) => cd.provider === 'openrouter' && cd.reason === 'proactive_ratelimit_exhausted',
        ),
      ).toBe(true);
    });

    // Defect #4: Strict calendar validation, bounded telemetryCache, zero NaN SQLite bindings, and auth parity on GET /v1/account/quotas
    it('validates ?day= strictly, prevents NaN SQLite bounds, bounds telemetryCache size, and enforces X-Wireseal-User-Id & isPlayground auth parity on GET /v1/account/quotas', async () => {
      const nowMs = Date.parse('2026-12-25T12:00:00.000Z');

      // 4A. Strict Gregorian calendar validation & retention bounds
      expect(parseStrictUtcDayBucket('2026-12-25')).toBe('2026-12-25');
      expect(parseStrictUtcDayBucket('2024-02-29')).toBe('2024-02-29'); // leap year
      expect(parseStrictUtcDayBucket('2026-02-29')).toBeNull(); // non-leap year
      expect(parseStrictUtcDayBucket('2026-02-31')).toBeNull();
      expect(parseStrictUtcDayBucket('9999-99-99')).toBeNull();
      expect(parseStrictUtcDayBucket('0000-00-00')).toBeNull();

      expect(normalizeDayBucket('9999-99-99', nowMs)).toBe('2026-12-25');
      expect(normalizeDayBucket('2026-02-31', nowMs)).toBe('2026-12-25');
      expect(normalizeDayBucket('2020-01-01', nowMs)).toBe('2026-12-25'); // out of 35d retention
      expect(normalizeDayBucket('2026-12-26', nowMs)).toBe('2026-12-25'); // future date
      expect(normalizeDayBucket('2026-12-01', nowMs)).toBe('2026-12-01'); // within 35d retention

      // 4B. Zero NaN SQLite bindings + bounded telemetryCache in QuotaCoordinatorDO
      const sqlite = new DatabaseSync(':memory:');
      const observedBindings: unknown[] = [];
      const sql: SqlStorageLike = {
        exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]) {
          for (const b of bindings) {
            observedBindings.push(b);
            if (typeof b === 'number' && Number.isNaN(b)) {
              throw new Error(`NaN SQLite binding detected in query: ${query}`);
            }
          }
          const trimmed = query.trim();
          const stmt = sqlite.prepare(trimmed);
          if (/^SELECT\b/i.test(trimmed)) {
            const rows = stmt.all(...(bindings as never[])) as T[];
            return { toArray: () => rows, one: () => rows[0]! };
          }
          stmt.run(...(bindings as never[]));
          return { toArray: () => [] as T[] };
        },
      };
      const instrumentedState = {
        storage: {
          sql,
          async setAlarm() {},
        },
      } as unknown as DurableObjectState;
      const coordinator = new QuotaCoordinatorDO(instrumentedState, createBaseTestEnv());

      for (const badDay of ['9999-99-99', '2026-02-31', '0000-00-00', '1999-01-01']) {
        const tel = await coordinator.getDailyTelemetry({
          userId: 'user_day_guard',
          day: badDay,
          days: 1,
          nowMs,
        });
        expect(tel.day).toBe('2026-12-25');
      }
      expect(observedBindings.some((b) => typeof b === 'number' && Number.isNaN(b))).toBe(false);

      // Query >100 unique valid (userId, day) pairs -> telemetryCache stays strictly <= TELEMETRY_CACHE_MAX_ENTRIES!
      for (let i = 0; i < TELEMETRY_CACHE_MAX_ENTRIES + 40; i++) {
        await coordinator.getDailyTelemetry({
          userId: `user_cache_bound_${i}`,
          day: '2026-12-25',
          days: 1,
          nowMs,
        });
      }
      const cacheSize = (
        coordinator as unknown as { telemetryCache: Map<string, unknown> }
      ).telemetryCache.size;
      expect(cacheSize).toBeLessThanOrEqual(TELEMETRY_CACHE_MAX_ENTRIES);

      // 4C. GET /v1/account/quotas rejects bad/non-today ?day=, accepts X-Wireseal-User-Id header, and rejects isPlayground BEFORE waking DO or reading KV
      let doWakeCount = 0;
      let kvGetCount = 0;
      const rawKv = new MockKVNamespace();
      const rawKey = 'wsl_live_v79_auth_parity_key';
      const userId = 'user_v79_auth_parity';
      await seedApiKeyInKv(rawKv, rawKey, { id: 'key_v79_d4', userId });
      const spyingKv: MockKVNamespace = Object.create(rawKv);
      spyingKv.get = (async (key: string, options?: unknown) => {
        kvGetCount++;
        return rawKv.get(key, options as never);
      }) as MockKVNamespace['get'];

      const spyingQuotaNamespace: DurableObjectNamespaceLike = {
        idFromName: (name) => name,
        get: () => {
          doWakeCount++;
          return coordinator;
        },
      };
      const env = createBaseTestEnv({
        GATEWAY_KV: spyingKv,
        QUOTA_DO: spyingQuotaNamespace,
        WIRESEAL_INTERNAL_SECRET: 'internal_parity_secret',
      });
      const app = createGatewayApp({ now: () => nowMs });

      // Playground token rejected with 401 BEFORE waking DO or touching KV!
      kvGetCount = 0;
      doWakeCount = 0;
      const playgroundRes = await app.request(
        'http://api.wireseal.dev/v1/account/quotas',
        { headers: { 'X-Turnstile-Token': 'turnstile_test_pass_v79_quotas' } },
        env,
      );
      expect(playgroundRes.status).toBe(401);
      const playgroundJson = (await playgroundRes.json()) as { error: { code: string } };
      expect(playgroundJson.error.code).toBe('api_key_required');
      expect(doWakeCount).toBe(0);
      expect(kvGetCount).toBe(0);

      // Invalid / out-of-range / historical ?day= rejected with 400 BEFORE waking DO!
      for (const invalidDay of ['9999-99-99', '2026-02-31', '2026-12-20']) {
        doWakeCount = 0;
        const badDayRes = await app.request(
          `http://api.wireseal.dev/v1/account/quotas?day=${invalidDay}`,
          { headers: { Authorization: `Bearer ${rawKey}` } },
          env,
        );
        expect(badDayRes.status).toBe(400);
        const badDayJson = (await badDayRes.json()) as { error: { code: string } };
        expect(badDayJson.error.code).toBe('invalid_day');
        expect(doWakeCount).toBe(0);
      }

      // Today's valid ?day=2026-12-25 succeeds cleanly
      const todayRes = await app.request(
        'http://api.wireseal.dev/v1/account/quotas?day=2026-12-25',
        { headers: { Authorization: `Bearer ${rawKey}` } },
        env,
      );
      expect(todayRes.status).toBe(200);

      // X-Wireseal-Internal-Secret + X-Wireseal-User-Id header fallback (without ?userId=) succeeds cleanly!
      const headerParityRes = await app.request(
        'http://api.wireseal.dev/v1/account/quotas',
        {
          headers: {
            'X-Wireseal-Internal-Secret': 'internal_parity_secret',
            'X-Wireseal-User-Id': userId,
          },
        },
        env,
      );
      expect(headerParityRes.status).toBe(200);
      const headerParityJson = (await headerParityRes.json()) as {
        available: boolean;
        userId: string;
        day: string;
      };
      expect(headerParityJson.available).toBe(true);
      expect(headerParityJson.userId).toBe(userId);
      expect(headerParityJson.day).toBe('2026-12-25');
    });
  });
});
