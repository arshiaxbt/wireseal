// SPDX-License-Identifier: AGPL-3.0-only
import { WIRESEAL_HEADERS } from '@wireseal/shared';
import { describe, expect, it, vi } from 'vitest';
import type { DurableObjectNamespaceLike } from '../env.js';
import { createGatewayApp } from '../index.js';
import {
  acquireQuotaLease,
  getUserDailyTelemetry,
  releaseQuotaLease,
  releaseQuotaAndRecordCall,
  setProviderCooldown,
  acquireQuotaWithCooldowns,
  FallbackInMemoryQuotaLimiter,
  getActiveProviderCooldowns,
  isTransientDurableObjectError,
  QuotaCoordinatorDO,
  resetFallbackQuotaLimiterForTests,
} from '../lib/quota-do.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createSqliteDoState,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

describe('QuotaCoordinatorDO Short-RPC TTL-Lease limiter', () => {
  it('enforces per-user RPM/RPD/TPD, TTL lease expiration, and release() token reconciliation on real SQLite', async () => {
    const { state } = createSqliteDoState();
    const env = createBaseTestEnv({
      USER_DEFAULT_RPM: '3',
      USER_DEFAULT_RPD: '10',
      USER_DEFAULT_TPD: '1000',
      GLOBAL_DAILY_REQUEST_BUDGET: '50',
      GLOBAL_DAILY_TOKEN_BUDGET: '5000',
    });

    const coordinator = new QuotaCoordinatorDO(state, env);
    const t0 = Date.parse('2026-12-20T12:00:00.000Z');

    // Acquire 1: reserves 700 tokens for 60s
    const lease1 = await coordinator.acquire({
      userId: 'user_a',
      modelId: 'openai/gpt-oss-120b',
      estimatedTokens: 700,
      ttlMs: 60_000,
      nowMs: t0,
    });
    expect(lease1.allowed).toBe(true);
    if (!lease1.allowed) throw new Error('expected allowed');
    expect(lease1.remaining.tpd).toBe(300);
    expect(lease1.remaining.rpm).toBe(2);

    // Acquire 2 immediately with 400 tokens -> rejected because 700 reserved + 400 > 1000 TPD
    const blockedTpd = await coordinator.acquire({
      userId: 'user_a',
      modelId: 'openai/gpt-oss-120b',
      estimatedTokens: 400,
      ttlMs: 60_000,
      nowMs: t0 + 1_000,
    });
    expect(blockedTpd.allowed).toBe(false);
    if (!blockedTpd.allowed) {
      expect(blockedTpd.reason).toBe('user_tpd_exceeded');
      expect(blockedTpd.retryAfterSeconds).toBeGreaterThan(0);
    }

    // Release lease1 with actualTokens=150 -> frees 550 reserved tokens and reconciles 150 committed!
    const rel1 = await coordinator.release({ leaseId: lease1.leaseId, actualTokens: 150 });
    expect(rel1.released).toBe(true);
    expect(rel1.reconciledTokens).toBe(150);
    expect(rel1.userDayTokens).toBe(150);
    expect(rel1.globalDayTokens).toBe(150);

    // Double release is safely idempotent
    const relDup = await coordinator.release({ leaseId: lease1.leaseId, actualTokens: 150 });
    expect(relDup.released).toBe(false);

    // Now acquiring 600 tokens succeeds (150 committed + 600 <= 1000)!
    const lease2 = await coordinator.acquire({
      userId: 'user_a',
      modelId: 'openai/gpt-oss-120b',
      estimatedTokens: 600,
      ttlMs: 60_000,
      nowMs: t0 + 2_000,
    });
    expect(lease2.allowed).toBe(true);

    // Lease2 never released -> after TTL expires (t0 + 65s), reserved 600 tokens auto-expire!
    const lease3 = await coordinator.acquire({
      userId: 'user_a',
      modelId: 'openai/gpt-oss-120b',
      estimatedTokens: 800,
      ttlMs: 60_000,
      nowMs: t0 + 65_000,
    });
    expect(lease3.allowed).toBe(true);
  });

  it('enforces global hard-capped sandbox budget while allowing BYOK requests to bypass sandbox pool cap', async () => {
    const { state } = createSqliteDoState();
    const env = createBaseTestEnv({
      USER_DEFAULT_RPM: '20',
      USER_DEFAULT_RPD: '100',
      USER_DEFAULT_TPD: '50000',
      GLOBAL_DAILY_REQUEST_BUDGET: '2',
      GLOBAL_DAILY_TOKEN_BUDGET: '500',
    });

    const coordinator = new QuotaCoordinatorDO(state, env);
    const t0 = Date.parse('2026-12-20T14:00:00.000Z');

    const s1 = await coordinator.acquire({
      userId: 'user_1',
      modelId: 'openai/gpt-oss-120b',
      estimatedTokens: 300,
      quotaSource: 'sandbox',
      nowMs: t0,
    });
    expect(s1.allowed).toBe(true);

    // Second sandbox user hits global token cap (300 reserved + 300 > 500)
    const s2 = await coordinator.acquire({
      userId: 'user_2',
      modelId: 'openai/gpt-oss-120b',
      estimatedTokens: 300,
      quotaSource: 'sandbox',
      nowMs: t0 + 100,
    });
    expect(s2.allowed).toBe(false);
    if (!s2.allowed) {
      expect(s2.reason).toBe('global_tpd_exceeded');
    }

    // BYOK user bypasses global sandbox pool budget cleanly!
    const byokRes = await coordinator.acquire({
      userId: 'user_byok',
      modelId: 'gemini-4-hydrogen',
      estimatedTokens: 1000,
      quotaSource: 'byok',
      nowMs: t0 + 200,
    });
    expect(byokRes.allowed).toBe(true);
  });

  it('supports HTTP fetch() endpoints on QuotaCoordinatorDO and matches FallbackInMemoryQuotaLimiter behavior', async () => {
    const { state } = createSqliteDoState();
    const env = createBaseTestEnv({ USER_DEFAULT_RPM: '1' });
    const coordinator = new QuotaCoordinatorDO(state, env);
    const fallback = new FallbackInMemoryQuotaLimiter();
    const t0 = Date.parse('2026-12-20T15:00:00.000Z');

    const acquireHttp = await coordinator.fetch(
      new Request('https://quota-do/acquire', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: 'http_user',
          modelId: 'openai/gpt-oss-120b',
          estimatedTokens: 100,
          nowMs: t0,
        }),
      }),
    );
    expect(acquireHttp.status).toBe(200);
    const acqJson = (await acquireHttp.json()) as { allowed: boolean; leaseId: string };
    expect(acqJson.allowed).toBe(true);

    const secondHttp = await coordinator.fetch(
      new Request('https://quota-do/acquire', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: 'http_user',
          modelId: 'openai/gpt-oss-120b',
          estimatedTokens: 100,
          nowMs: t0 + 1000,
        }),
      }),
    );
    const secondJson = (await secondHttp.json()) as { allowed: boolean; reason: string };
    expect(secondJson.allowed).toBe(false);
    expect(secondJson.reason).toBe('user_rpm_exceeded');

    const relHttp = await coordinator.fetch(
      new Request('https://quota-do/release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leaseId: acqJson.leaseId, actualTokens: 42 }),
      }),
    );
    const relJson = (await relHttp.json()) as { released: boolean; reconciledTokens: number };
    expect(relJson.released).toBe(true);
    expect(relJson.reconciledTokens).toBe(42);

    // Fallback limiter parity check
    const fb1 = fallback.acquire(env, {
      userId: 'fb_user',
      modelId: 'openai/gpt-oss-120b',
      estimatedTokens: 100,
      nowMs: t0,
    });
    expect(fb1.allowed).toBe(true);
    const fb2 = fallback.acquire(env, {
      userId: 'fb_user',
      modelId: 'openai/gpt-oss-120b',
      estimatedTokens: 100,
      nowMs: t0 + 500,
    });
    expect(fb2.allowed).toBe(false);
    if (fb1.allowed) {
      const fbRel = fallback.release({ leaseId: fb1.leaseId, actualTokens: 55 });
      expect(fbRel.released).toBe(true);
      expect(fbRel.userDayTokens).toBe(55);
    }
  });

  it('wires QuotaCoordinatorDO end-to-end through POST /v1/chat/completions with waitUntil release and 429 enforcement', async () => {
    const { state } = createSqliteDoState();
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_do_e2e_key';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let coordinator!: QuotaCoordinatorDO;
    const quotaNamespace: DurableObjectNamespaceLike = {
      idFromName: (name) => name,
      get: () => coordinator,
    };

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      QUOTA_DO: quotaNamespace,
      USER_DEFAULT_RPM: '1',
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });
    coordinator = new QuotaCoordinatorDO(state, env);

    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          id: 'chatcmpl_do_test',
          object: 'chat.completion',
          created: 1766275200,
          model: 'google/gemma-4-31b-it:free',
          choices: [{ index: 0, message: { role: 'assistant', content: 'done' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const app = createGatewayApp({
      fetchImpl: mockFetch,
      now: () => Date.parse('2026-12-20T16:00:00.000Z'),
    });

    const ctx1 = createMockExecutionContext();
    const res1 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-do-user-key',
          'X-Wireseal-Provider-Auth': 'oauth-openrouter',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-31b-it:free',
          messages: [{ role: 'user', content: 'first call' }],
        }),
      },
      env,
      ctx1.executionCtx,
    );
    expect(res1.status).toBe(200);
    await ctx1.flushWaitUntil();

    // 2nd request in the same minute hits user_rpm_exceeded via QuotaCoordinatorDO!
    const res2 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-do-user-key',
          'X-Wireseal-Provider-Auth': 'oauth-openrouter',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-31b-it:free',
          messages: [{ role: 'user', content: 'second call' }],
        }),
      },
      env,
    );
    expect(res2.status).toBe(429);
    expect(res2.headers.get('retry-after')).toBeTruthy();
    const errBody = (await res2.json()) as { error: { code: string } };
    expect(errBody.error.code).toBe('user_rpm_exceeded');
  });

  it('uses MAX(cooldown_until_ms) and preserves existing reason in setCooldown so short proactive cooldowns never overwrite longer upstream_429 cooldowns', async () => {
    const { state } = createSqliteDoState();
    const env = createBaseTestEnv();
    const coordinator = new QuotaCoordinatorDO(state, env);
    const fallback = new FallbackInMemoryQuotaLimiter();
    const t0 = Date.parse('2026-12-21T12:00:00.000Z');

    // 1. Set 90s hard upstream_429 cooldown on DO & fallback
    const hardDo = await coordinator.setCooldown({
      userId: 'user_cd',
      provider: 'openrouter',
      keyLabel: 'primary',
      durationSeconds: 90,
      reason: 'upstream_429',
      nowMs: t0,
    });
    expect(hardDo.reason).toBe('upstream_429');
    expect(hardDo.remainingSeconds).toBe(90);

    // 2. A shorter proactive cooldown 1s later MUST NOT overwrite the 90s upstream_429 cooldown or its reason!
    const shortDo = await coordinator.setCooldown({
      userId: 'user_cd',
      provider: 'openrouter',
      keyLabel: 'primary',
      durationSeconds: 5,
      reason: 'proactive_ratelimit_exhausted',
      nowMs: t0 + 1_000,
    });
    expect(shortDo.reason).toBe('upstream_429');
    expect(shortDo.cooldownUntilMs).toBe(t0 + 90_000);
    expect(shortDo.remainingSeconds).toBe(89);

    const activeDo = await coordinator.getActiveCooldowns({ userId: 'user_cd', nowMs: t0 + 1_000 });
    expect(activeDo).toHaveLength(1);
    expect(activeDo[0]?.reason).toBe('upstream_429');
    expect(activeDo[0]?.cooldownUntilMs).toBe(t0 + 90_000);

    // 3. A strictly longer cooldown DOES extend cooldown_until_ms and update reason
    const extendedDo = await coordinator.setCooldown({
      userId: 'user_cd',
      provider: 'openrouter',
      keyLabel: 'primary',
      durationSeconds: 90,
      reason: 'upstream_503',
      nowMs: t0 + 20_000,
    });
    expect(extendedDo.reason).toBe('upstream_503');
    expect(extendedDo.cooldownUntilMs).toBe(t0 + 110_000);

    // 4. FallbackInMemoryQuotaLimiter parity check
    fallback.setCooldown({
      userId: 'user_cd',
      provider: 'openrouter',
      keyLabel: 'primary',
      durationSeconds: 90,
      reason: 'upstream_429',
      nowMs: t0,
    });
    const shortFb = fallback.setCooldown({
      userId: 'user_cd',
      provider: 'openrouter',
      keyLabel: 'primary',
      durationSeconds: 5,
      reason: 'proactive_ratelimit_exhausted',
      nowMs: t0 + 1_000,
    });
    expect(shortFb.reason).toBe('upstream_429');
    expect(shortFb.cooldownUntilMs).toBe(t0 + 90_000);
  });

  it('retries once on a fresh DO stub for transient disconnects and degrades gracefully when both fail (WIRESEAL-C)', async () => {
    resetFallbackQuotaLimiterForTests();
    const t0 = Date.parse('2026-12-28T13:23:02.000Z');
    const input = {
      userId: 'user_do_retry',
      modelId: 'deepseek/deepseek-v4.1-flash-1214',
      estimatedTokens: 100,
      quotaSource: 'byok' as const,
      nowMs: t0,
    };

    expect(isTransientDurableObjectError(new Error('Network connection lost.'))).toBe(true);
    expect(isTransientDurableObjectError(Object.assign(new Error('reset'), { code: 1006 }))).toBe(true);
    expect(isTransientDurableObjectError(Object.assign(new Error('boom'), { retryable: true }))).toBe(true);
    expect(isTransientDurableObjectError(new Error('SQLite schema corrupt'))).toBe(false);

    // (a) First call throws Network connection lost. -> fresh stub retry succeeds
    const { state } = createSqliteDoState();
    const realDo = new QuotaCoordinatorDO(state, createBaseTestEnv());
    let getCalls = 0;
    const retryEnv = createBaseTestEnv({
      QUOTA_DO: {
        idFromName: (name) => name,
        get: () => {
          getCalls++;
          const attempt = getCalls;
          return {
            fetch: async (url, init) => {
              if (attempt === 1) {
                throw new Error('Network connection lost.');
              }
              return realDo.fetch(new Request(url, init));
            },
          };
        },
      },
    });
    const recovered = await acquireQuotaWithCooldowns(retryEnv, input);
    expect(getCalls).toBe(2);
    expect(recovered.lease.allowed).toBe(true);
    expect(recovered.activeCooldowns).toEqual([]);

    const release = { userId: input.userId, leaseId: 'missing', actualTokens: 0, nowMs: t0 };
    for (const invoke of [
      () => acquireQuotaLease(retryEnv, input),
      () => getUserDailyTelemetry(retryEnv, input),
      () => releaseQuotaLease(retryEnv, release),
      () => releaseQuotaAndRecordCall(retryEnv, {
        ...release, provider: 'groq', modelId: input.modelId, promptTokens: 1, completionTokens: 1,
      }),
      () => setProviderCooldown(retryEnv, { ...input, provider: 'groq', durationSeconds: 30 }),
    ]) {
      getCalls = 0;
      await invoke();
      expect(getCalls).toBe(2);
    }

    // (b) Both calls throw Network connection lost. -> logs warning and falls back cleanly without 500
    let failGetCalls = 0;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const alwaysFailEnv = createBaseTestEnv({
        QUOTA_DO: {
          idFromName: (name) => name,
          get: () => {
            failGetCalls++;
            return {
              fetch: async () => {
                throw new Error('Network connection lost.');
              },
            };
          },
        },
      });
      const fallbackRes = await acquireQuotaWithCooldowns(alwaysFailEnv, input);
      expect(failGetCalls).toBe(2);
      expect(fallbackRes.lease.allowed).toBe(true);
      expect(fallbackRes.activeCooldowns).toEqual([]);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(String(warnSpy.mock.calls[0]?.[0])).toContain('quota_do_transient_fallback');
      expect(String(warnSpy.mock.calls[0]?.[0])).not.toContain('Network connection lost');

      // Sibling getActiveProviderCooldowns also retries once and degrades gracefully
      let cdCalls = 0;
      const cdFailEnv = createBaseTestEnv({
        QUOTA_DO: {
          idFromName: (name) => name,
          get: () => {
            cdCalls++;
            return {
              fetch: async () => {
                throw new Error('Durable Object reset because its code was updated.');
              },
            };
          },
        },
      });
      expect(await getActiveProviderCooldowns(cdFailEnv, { userId: 'user_do_retry', nowMs: t0 })).toEqual([]);
      expect(cdCalls).toBe(2);

      // (c) Non-transient errors are NOT retried and NOT swallowed
      let hardCalls = 0;
      const hardFailEnv = createBaseTestEnv({
        QUOTA_DO: {
          idFromName: (name) => name,
          get: () => {
            hardCalls++;
            return {
              fetch: async () => {
                throw new Error('SQLite schema corrupt');
              },
            };
          },
        },
      });
      await expect(acquireQuotaWithCooldowns(hardFailEnv, input)).rejects.toThrow('SQLite schema corrupt');
      expect(hardCalls).toBe(1);

      // (d) End-to-end /v1/chat/completions succeeds (HTTP 200, never 500) when DO disconnects twice
      const kv = new MockKVNamespace();
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-do-retry');
      const rawKey = 'wsl_live_' + 'do_transient_test_key';
      await seedApiKeyInKv(kv, rawKey, { id: 'key_do_retry', userId: 'user_do_e2e' });
      const app = createGatewayApp({
        now: () => t0,
        resolveUserCredentials: async () => [
          {
            provider: 'munito',
            keyLabel: 'primary',
            apiKey: 'munito_' + 'test_key_0001',
            quotaSource: 'byok',
          },
        ],
        fetchImpl: async () =>
          Response.json({
            id: 'chatcmpl_do_ok',
            object: 'chat.completion',
            created: Math.floor(t0 / 1000),
            model: 'deepseek-ai/deepseek-v4.1-flash-1214',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'ok' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
          }),
      });
      const e2eEnv = createBaseTestEnv({
        GATEWAY_KV: kv,
        QUOTA_DO: alwaysFailEnv.QUOTA_DO,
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
            model: 'deepseek/deepseek-v4.1-flash-1214',
            messages: [{ role: 'user', content: 'hi' }],
          }),
        },
        e2eEnv,
      );
      expect(res.status).toBe(200);
    } finally {
      warnSpy.mockRestore();
      resetFallbackQuotaLimiterForTests();
    }
  });
});
