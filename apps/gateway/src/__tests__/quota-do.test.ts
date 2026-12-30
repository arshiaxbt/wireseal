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

  it('keeps a capped reservation and its original grant across coordinator replacement until TTL', async () => {
    const { state } = createSqliteDoState();
    const restart = () => new QuotaCoordinatorDO(state, createBaseTestEnv());
    const input = {
      userId: 'owner', apiKeyId: 'limited', modelId: 'model', quotaSource: 'zero-signup-cloud' as const,
      estimatedTokens: 70, ttlMs: 1_000, nowMs: Date.UTC(2026, 11, 19, 13), limits: { tpd: 100, rpd: 2 },
    };
    const attempt = { ...input, attemptId: 'attempt' };
    const grant = await restart().acquire(attempt);
    expect(grant).toMatchObject({ allowed: true, remaining: { tpd: 30, rpd: 1 } });
    expect(await restart().acquire(input)).toMatchObject({ allowed: false, reason: 'user_tpd_exceeded' });
    expect(await restart().acquire(attempt)).toEqual(grant);
    expect(await restart().acquire({ ...input, nowMs: input.nowMs + 1_000 }))
      .toMatchObject({ allowed: true, remaining: { tpd: 30, rpd: 0 } });
  });

  it.each([0, 25])('settles a capped grant once across cold starts for %i actual tokens', async actualTokens => {
    const { state } = createSqliteDoState();
    const restart = () => new QuotaCoordinatorDO(state, createBaseTestEnv());
    const input = {
      userId: 'owner', apiKeyId: 'limited', modelId: 'model', quotaSource: 'byok' as const,
      estimatedTokens: 70, nowMs: Date.UTC(2026, 11, 19, 13), limits: { tpd: 100 },
    };
    const grant = await restart().acquire(input);
    if (!grant.allowed) throw new Error('expected grant');
    const call = { ...input, leaseId: grant.leaseId, actualTokens, provider: 'groq',
      promptTokens: actualTokens, completionTokens: 0 };
    const first = restart();
    expect((await first.releaseAndRecordCall(call)).release)
      .toMatchObject({ released: true, reconciledTokens: actualTokens });
    await first.alarm();
    const retry = restart();
    expect((await retry.releaseAndRecordCall(call)).release)
      .toMatchObject({ released: false, reconciledTokens: 0 });
    expect(await retry.getDailyTelemetry(input)).toMatchObject({ requestsToday: 1 });
    expect(await restart().acquire(input)).toMatchObject({ allowed: true, remaining: { tpd: 30 - actualTokens } });
  });

  it('does not consume RPM or reserve a lease when a budgeted admission write fails', async () => {
    const { state, sqlite } = createSqliteDoState();
    const env = createBaseTestEnv();
    const coordinator = new QuotaCoordinatorDO(state, env);
    const input = {
      userId: 'write-fixture', apiKeyId: 'limited', modelId: 'model', quotaSource: 'byok' as const,
      estimatedTokens: 10, nowMs: Date.UTC(2026, 11, 19, 13), limits: { rpm: 1, rpd: 2, tpd: 50 },
    };
    await coordinator.getDailyTelemetry(input);
    sqlite.exec(`CREATE TRIGGER reject_reservation BEFORE INSERT ON quota_key_day
      BEGIN SELECT RAISE(FAIL, 'reservation write failed'); END`);
    await expect(coordinator.acquire(input)).rejects.toThrow('reservation write failed');
    sqlite.exec('DROP TRIGGER reject_reservation');
    expect(sqlite.prepare('SELECT COUNT(*) AS pending FROM capped_key_leases').get()).toEqual({ pending: 0 });
    const retried = await coordinator.acquire(input);
    expect(retried).toMatchObject({ allowed: true, remaining: { rpm: 0, rpd: 1, tpd: 40 } });
    coordinator.flushPendingNow();
    const rows = sqlite.prepare('SELECT requests FROM quota_key_day').all();
    expect(rows).toEqual([{ requests: 1 }]);
  });

  it.each([true, false])('keeps cold settlement retryable when the key cannot be read (capped=%s)', async capped => {
    const { state, sqlite } = createSqliteDoState();
    const restart = () => new QuotaCoordinatorDO(state, createBaseTestEnv());
    const input = {
      userId: 'owner', apiKeyId: 'limited', modelId: 'model', quotaSource: 'byok' as const,
      estimatedTokens: 70, nowMs: Date.UTC(2026, 11, 19, 13), limits: { tpd: 100 },
    };
    const grant = await restart().acquire(capped ? input : { ...input, limits: undefined });
    if (!grant.allowed) throw new Error('expected grant');
    const call = { ...input, leaseId: grant.leaseId, actualTokens: 25 };
    const cold = restart();
    await cold.getDailyTelemetry(input);
    sqlite.exec('ALTER TABLE quota_key_day RENAME TO unavailable');
    await expect(cold.release(call)).rejects.toThrow('quota_key_day');
    sqlite.exec('ALTER TABLE unavailable RENAME TO quota_key_day');
    if (capped) expect(await cold.acquire(input)).toMatchObject({ allowed: false, reason: 'user_tpd_exceeded' });
    expect(await cold.release(call)).toMatchObject({ userDayTokens: 25, reconciledTokens: 25 });
    expect(await restart().acquire(input)).toMatchObject({ allowed: true, remaining: { tpd: 5 } });
  });

  it.each(['alarm', 'retry'])('retains the exact per-key delta after a failed settlement for %s', async mode => {
    const { state, sqlite } = createSqliteDoState();
    const env = createBaseTestEnv();
    const coordinator = new QuotaCoordinatorDO(state, env);
    const input = {
      userId: 'write-fixture', apiKeyId: 'limited', modelId: 'model', quotaSource: 'byok' as const,
      estimatedTokens: 10, nowMs: Date.UTC(2026, 11, 19, 13), limits: { tpd: 100 },
    };
    const grant = await coordinator.acquire(input);
    if (!grant.allowed) throw new Error('expected grant');
    const settlement = { ...input, leaseId: grant.leaseId, actualTokens: 35 };
    sqlite.exec(`CREATE TRIGGER reject_settlement BEFORE INSERT ON quota_key_day
      BEGIN SELECT RAISE(FAIL, 'settlement write failed'); END`);
    await expect(coordinator.release(settlement)).rejects.toThrow('settlement write failed');
    sqlite.exec('DROP TRIGGER reject_settlement');
    if (mode === 'retry') {
      expect((await coordinator.release(settlement)).reconciledTokens).toBe(0);
    } else {
      await coordinator.alarm();
    }
    const readKey = () => sqlite.prepare('SELECT requests, tokens FROM quota_key_day').get();
    expect(readKey()).toMatchObject({ requests: 1, tokens: 35 });
    expect((await coordinator.release(settlement)).reconciledTokens).toBe(0);
    await coordinator.alarm();
    expect(readKey()).toMatchObject({ requests: 1, tokens: 35 });
    const restarted = new QuotaCoordinatorDO(state, env);
    expect(await restarted.release(settlement)).toMatchObject({ released: false, reconciledTokens: 0 });
    expect(await restarted.acquire(input)).toMatchObject({ allowed: true, remaining: { tpd: 55 } });
    const usage = sqlite.prepare('SELECT requests, tokens FROM quota_user_day').get();
    expect(usage).toMatchObject({ requests: 1, tokens: 35 });
  });

  it('reconciles expired reservations against the original key, day and sandbox budget', async () => {
    const { state, sqlite } = createSqliteDoState();
    const env = createBaseTestEnv();
    const coordinator = new QuotaCoordinatorDO(state, env);
    const nowMs = Date.parse('2026-12-19T23:59:58.000Z');
    const input = {
      userId: 'late-fixture', apiKeyId: 'late-key', modelId: 'model', quotaSource: 'sandbox' as const,
      estimatedTokens: 50, ttlMs: 1_000, nowMs,
    };
    const grant = await coordinator.acquire(input);
    if (!grant.allowed) throw new Error('expected grant');

    // Another request prunes the reservation between the timeout and stream completion.
    const next = await coordinator.acquire({ ...input, nowMs: nowMs + 3_000 });
    expect(next.allowed).toBe(true);
    const release = { userId: input.userId, leaseId: grant.leaseId, actualTokens: 35, nowMs: nowMs + 4_000 };
    const late = await coordinator.release(release);
    expect(late).toMatchObject({
      released: false, reconciledTokens: 35, userDayTokens: 35, globalDayTokens: 35,
    });
    expect((await coordinator.release(release)).reconciledTokens).toBe(0);
    coordinator.flushPendingNow();
    for (const table of ['quota_key_day', 'quota_user_day', 'quota_global_day']) {
      const row = sqlite.prepare(
        `SELECT tokens FROM ${table} WHERE day_bucket = ?`,
      ).get('2026-12-19');
      expect(row, table).toMatchObject({ tokens: 35 });
    }
  });

  it('keeps already-buffered usage if the next scoped admission fails', async () => {
    const { state, sqlite } = createSqliteDoState();
    const coordinator = new QuotaCoordinatorDO(state, createBaseTestEnv());
    const input = {
      userId: 'mixed-fixture', apiKeyId: 'limited', modelId: 'model', quotaSource: 'byok' as const,
      estimatedTokens: 10, nowMs: Date.UTC(2026, 11, 19, 13),
    };
    const grant = await coordinator.acquire(input);
    if (!grant.allowed) throw new Error('expected grant');
    await coordinator.release({ ...input, leaseId: grant.leaseId, actualTokens: 20 });
    sqlite.exec(`CREATE TRIGGER reject_reservation BEFORE INSERT ON quota_key_day
      BEGIN SELECT RAISE(FAIL, 'reservation write failed'); END`);
    await expect(coordinator.acquire({ ...input, limits: { rpd: 3 } })).rejects.toThrow(
      'reservation write failed',
    );
    sqlite.exec('DROP TRIGGER reject_reservation');
    await coordinator.alarm();
    const rows = sqlite.prepare('SELECT requests, tokens FROM quota_key_day').all();
    expect(rows).toEqual([{ requests: 1, tokens: 20 }]);
  });

  it('bounds local replay and late-stream history independently of total calls', async () => {
    const { state } = createSqliteDoState();
    const coordinator = new QuotaCoordinatorDO(state, createBaseTestEnv());
    const input = {
      userId: 'bounded-fixture', modelId: 'model', quotaSource: 'byok' as const,
      estimatedTokens: 1, ttlMs: 1_000,
    };
    const start = Date.UTC(2026, 11, 19, 13);
    for (let i = 0; i < 1_050; i++) {
      const nowMs = start + i * 2_000;
      const abandoned = await coordinator.acquire({ ...input, nowMs });
      const completed = await coordinator.acquire({ ...input, nowMs });
      if (!abandoned.allowed || !completed.allowed) throw new Error('expected grants');
      await coordinator.release({ leaseId: completed.leaseId, actualTokens: 1, nowMs });
    }
    expect(coordinator['expiredLeases'].size).toBe(1_024);
    expect(coordinator['settlements'].size).toBe(1_024);
    await coordinator.acquire({ ...input, nowMs: start + 2 * 86_400_000 });
    expect(coordinator['expiredLeases'].size).toBe(0);
  });

  it.each(['single', 'combined'])('reuses an accepted %s lease when the reply is lost', async mode => {
    const { state } = createSqliteDoState();
    const coordinator = new QuotaCoordinatorDO(state, createBaseTestEnv());
    const input = {
      userId: 'retry-fixture',
      modelId: 'model',
      estimatedTokens: 10,
      nowMs: Date.UTC(2026, 11, 19, 10),
      limits: { rpm: 1 },
    };
    let originalId: string | undefined;
    let attempts = 0;
    const env = createBaseTestEnv({
      QUOTA_DO: {
        idFromName: name => name,
        get: () => ({
          fetch: async (url, init) => {
            const response = await coordinator.fetch(new Request(url, init));
            if (++attempts === 1) {
              const result = await response.json() as { leaseId?: string; lease?: { leaseId: string } };
              originalId = result.leaseId ?? result.lease?.leaseId;
              throw new Error('Network connection lost.');
            }
            return response;
          },
        }),
      },
    });
    const acquire = async () => mode === 'single'
      ? acquireQuotaLease(env, input)
      : (await acquireQuotaWithCooldowns(env, input)).lease;
    const retried = await acquire();
    expect(attempts).toBe(2);
    expect(originalId).toBeTruthy();
    expect(retried).toMatchObject({ allowed: true, leaseId: originalId, remaining: { rpm: 0 } });
    // The same request fields in a separate call are not a retry.
    expect(await acquire()).toMatchObject({ allowed: false, reason: 'user_rpm_exceeded' });
  });

  it('charges once when a fresh stub retries a completed settlement after losing its reply', async () => {
    const { state } = createSqliteDoState();
    const env = createBaseTestEnv();
    const coordinator = new QuotaCoordinatorDO(state, env);
    const input = {
      userId: 'retry-fixture',
      apiKeyId: 'limited',
      modelId: 'model',
      quotaSource: 'byok' as const,
      estimatedTokens: 10,
      nowMs: Date.UTC(2026, 11, 19, 11),
      limits: { tpd: 100 },
    };
    const grant = await coordinator.acquire(input);
    if (!grant.allowed) throw new Error('expected grant');
    const call = {
      ...input, leaseId: grant.leaseId, actualTokens: 60, provider: 'groq',
      promptTokens: 48, completionTokens: 12, status: 499, cachedTokens: 3,
    };
    let attempts = 0;
    await releaseQuotaAndRecordCall({
      ...env,
      QUOTA_DO: {
        idFromName: name => name,
        get: () => ({
          fetch: async () => { throw new Error('unexpected HTTP fallback'); },
          releaseAndRecordCall: async value => {
            const result = await coordinator.releaseAndRecordCall(value as typeof call);
            if (++attempts === 1) throw new Error('Network connection lost.');
            return result;
          },
        }),
      },
    }, call);
    expect(attempts).toBe(2);
    expect(await coordinator.getDailyTelemetry(input)).toMatchObject({
      requestsToday: 1, promptTokensToday: 48, completionTokensToday: 12,
    });
    // A standalone release retry cannot charge the already-settled key again either.
    expect(await coordinator.release(call)).toMatchObject({ released: false, reconciledTokens: 0 });
    const restarted = new QuotaCoordinatorDO(state, env);
    expect(await restarted.acquire(input)).toMatchObject({ allowed: true, remaining: { tpd: 30 } });
  });

  it.each([0, 17])('deduplicates concurrent and delayed telemetry for %i tokens', async actualTokens => {
    const { state } = createSqliteDoState();
    const env = createBaseTestEnv();
    const coordinator = new QuotaCoordinatorDO(state, env);
    const fallback = new FallbackInMemoryQuotaLimiter();
    const input = {
      userId: 'retry-fixture', modelId: 'model', estimatedTokens: 1,
      nowMs: Date.UTC(2026, 11, 19, 12),
    };
    for (const limiter of [coordinator, fallback]) {
      const grant = limiter === coordinator
        ? await coordinator.acquire(input)
        : fallback.acquire(env, input);
      if (!grant.allowed) throw new Error('expected grant');
      const call = {
        ...input, leaseId: grant.leaseId, provider: 'groq', actualTokens,
        promptTokens: actualTokens, completionTokens: 0,
      };
      await Promise.all([limiter.releaseAndRecordCall(call), limiter.releaseAndRecordCall(call)]);
      await limiter.releaseAndRecordCall(call);
      expect(await limiter.getDailyTelemetry(input)).toMatchObject({
        requestsToday: 1, promptTokensToday: actualTokens,
      });
    }
  });

  it.each([[307, 1], [429, 1], [503, 2]])('does not trust an HTTP %i quota reply or reset a capped budget', async (status, attempts) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const send = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ allowed: true }, { status }));
      const env = createBaseTestEnv({ QUOTA_DO: { idFromName: name => name, get: () => ({ fetch: send }) } });
      await expect(acquireQuotaLease(env, {
        modelId: 'm', userId: 'daily', apiKeyId: 'limited', quotaSource: 'byok',
        limits: { rpd: 2 }, estimatedTokens: 10,
      })).rejects.toMatchObject({ code: 'quota_coordinator_unavailable' });
      expect(send).toHaveBeenCalledTimes(attempts);
      expect(send.mock.calls.every(([, init]) => init?.redirect === 'manual')).toBe(true);
      expect(new Set(send.mock.calls.map(([, init]) => init?.body)).size).toBe(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('keeps the first late reconciliation for an unknown lease and ignores a repeated release', async () => {
    const { state } = createSqliteDoState();
    const coordinator = new QuotaCoordinatorDO(state, createBaseTestEnv());
    const call = { userId: 'retry-fixture', leaseId: 'old-lease', actualTokens: 17 };
    expect(await coordinator.release(call)).toMatchObject({ released: false, reconciledTokens: 17 });
    expect(await coordinator.release(call)).toMatchObject({ released: false, reconciledTokens: 0 });
  });

  it.each([
    Object.assign(new Error('Busy'), { overloaded: true, retryable: true }),
    new Error('Durable Object is overloaded'),
  ])('does not retry an overloaded coordinator (%s)', async failure => {
    resetFallbackQuotaLimiterForTests();
    const acquire = vi.fn(async () => {
      throw failure;
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const env = createBaseTestEnv({
        QUOTA_DO: {
          idFromName: name => name,
          get: () => ({ fetch: async () => new Response(null, { status: 404 }), acquire }),
        },
      });
      const grant = await acquireQuotaLease(env, {
        userId: 'overload-fixture', modelId: 'model', estimatedTokens: 10,
      });
      expect(grant.allowed).toBe(true);
      expect(acquire).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
      resetFallbackQuotaLimiterForTests();
    }
  });

  it('preserves key scope and completion evidence for a legacy split quota binding', async () => {
    const release = vi.fn(async () => ({
      released: false, reconciledTokens: 7, userDayTokens: 7, globalDayTokens: 0,
    }));
    const record = vi.fn(async () => ({}));
    const cancel = vi.fn();
    const env = createBaseTestEnv({
      QUOTA_DO: {
        idFromName: name => name,
        get: () => ({
          fetch: async () => new Response(new ReadableStream({ cancel }), { status: 404 }),
          release,
          recordCompletedCall: record,
        }),
      },
    });
    const usage = {
      userId: 'legacy-fixture', apiKeyId: 'limited', modelId: 'model', provider: 'groq',
      modelRequested: 'wireseal/auto', promptTokens: 5, completionTokens: 2,
      status: 499, cachedTokens: 2, latencyMs: 42, isError: true, redactedCount: 1,
    };
    await releaseQuotaAndRecordCall(env, { ...usage, leaseId: 'expired', actualTokens: 7 });
    expect(release).toHaveBeenCalledWith(expect.objectContaining({ apiKeyId: usage.apiKeyId }));
    expect(record).toHaveBeenCalledWith(expect.objectContaining(usage));
    expect(cancel).toHaveBeenCalledTimes(1);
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

  it('caps FallbackInMemoryQuotaLimiter expired leases to 1024 entries matching QuotaCoordinatorDO', () => {
    const limiter = new FallbackInMemoryQuotaLimiter();
    const env = createBaseTestEnv({
      USER_DEFAULT_RPM: '10000',
      USER_DEFAULT_RPD: '10000',
      USER_DEFAULT_TPD: '100000000',
      GLOBAL_DAILY_REQUEST_BUDGET: '100000',
      GLOBAL_DAILY_TOKEN_BUDGET: '100000000',
    });
    const t0 = Date.parse('2026-12-29T12:00:00.000Z');
    const leaseIds: string[] = [];
    for (let i = 0; i < 1100; i++) {
      const grant = limiter.acquire(env, {
        userId: `user_cap_${i}`,
        modelId: 'wireseal/fast',
        estimatedTokens: 10,
        ttlMs: 1_000,
        nowMs: t0,
      });
      expect(grant.allowed).toBe(true);
      if (grant.allowed) leaseIds.push(grant.leaseId);
    }

    // Trigger expiry sweep at t0 + 2s (within 24h retention window, keeping minute rollover clean)
    const trigger = limiter.acquire(env, {
      userId: 'user_cap_trigger',
      modelId: 'wireseal/fast',
      estimatedTokens: 10,
      ttlMs: 1_000,
      nowMs: t0 + 2_000,
    });
    expect(trigger.allowed).toBe(true);

    const expiredMap = (limiter as unknown as { expired: Map<string, unknown> }).expired;
    expect(expiredMap.size).toBe(1024);
    expect(expiredMap.has(leaseIds[0]!)).toBe(false);
    expect(expiredMap.has(leaseIds[leaseIds.length - 1]!)).toBe(true);
  });
});
