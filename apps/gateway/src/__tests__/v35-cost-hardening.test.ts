// SPDX-License-Identifier: AGPL-3.0-only
import { DatabaseSync } from 'node:sqlite';
import {
  generateReceiptId,
  sha256Hex,
  WIRESEAL_HEADERS,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGatewayApp } from '../index.js';
import {
  API_KEY_KV_CACHE_TTL_SECONDS,
  API_KEY_USAGE_FLUSH_BATCH_THRESHOLD,
  API_KEY_USAGE_FLUSH_INTERVAL_MS,
  ENCRYPTED_CREDS_KV_TTL_SECONDS,
  flushPendingApiKeyUsage,
  getInvalidApiKeyIsolateCacheSizeForTests,
  getPendingApiKeyUsageCountForTests,
  incrementApiKeyUsageAsync,
  INVALID_API_KEY_ISOLATE_TTL_MS,
  invalidateApiKeyIsolateCache,
  resetApiKeyUsageBufferForTests,
  resetAuthCachesForTests,
} from '../lib/auth.js';
import { USER_COMBOS_KV_TTL_SECONDS } from '../lib/combos.js';
import {
  DO_FLUSH_ALARM_INTERVAL_MS,
  QuotaCoordinatorDO,
  type SqlStorageLike,
} from '../lib/quota-do.js';
import {
  DEFAULT_RECEIPT_PERSIST_SAMPLE_RATE,
  parseReceiptPersistSampleRate,
  shouldPersistReceiptForRequest,
} from '../lib/receipt-stream.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
  SqliteD1Database,
} from './helpers.js';

interface RecordedSqlCall {
  readonly query: string;
  readonly values: readonly unknown[];
}

interface MockApiKeyRow {
  readonly id: string;
  readonly userId: string;
  readonly enabled: boolean;
  readonly revokedAt: Date | null;
  readonly expiresAt: Date | null;
  readonly rateLimitMax: number | null;
  readonly metadata: string | null;
}

const mockSqlState = vi.hoisted(() => ({
  calls: [] as RecordedSqlCall[],
  shouldThrow: false,
  apiKeyLookups: 0,
  apiKeyLookupShouldThrow: false,
  apiKeyRowsByHash: new Map<string, MockApiKeyRow>(),
  lastLookupRow: null as MockApiKeyRow | null,
}));

vi.mock('@wireseal/db', async () => {
  const actual = await vi.importActual<typeof import('@wireseal/db')>('@wireseal/db');
  const fakeSqlClient = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join('?');
    mockSqlState.calls.push({ query, values });
    if (mockSqlState.shouldThrow) {
      throw new Error('Simulated Neon Postgres unavailable');
    }
    return [];
  };
  const fakeDb = {
    $client: fakeSqlClient,
    query: {
      apikey: {
        findFirst: async (opts?: { where?: (table: { key: string }, ops: { eq: (col: string, val: string) => string }) => string }) => {
          mockSqlState.apiKeyLookups++;
          if (mockSqlState.apiKeyLookupShouldThrow) {
            throw new Error('Simulated Neon Postgres lookup timeout');
          }
          const queriedHash = opts?.where
            ? opts.where({ key: 'key' }, { eq: (_col, val) => val })
            : undefined;
          if (queriedHash && mockSqlState.apiKeyRowsByHash.has(queriedHash)) {
            return mockSqlState.apiKeyRowsByHash.get(queriedHash)!;
          }
          return mockSqlState.lastLookupRow;
        },
      },
    },
  };
  return {
    ...actual,
    createNeonHttpDb: () => fakeDb,
    createHyperdriveDb: () => fakeDb,
  };
});

function createInstrumentedSqliteDoState() {
  const sqlite = new DatabaseSync(':memory:');
  const writeQueries: string[] = [];
  const readQueries: string[] = [];
  const scheduledAlarms: number[] = [];

  const sql: SqlStorageLike = {
    exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]) {
      const trimmed = query.trim();
      const stmt = sqlite.prepare(trimmed);
      if (/^SELECT\b/i.test(trimmed)) {
        readQueries.push(trimmed);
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
      async setAlarm(scheduledTime: number | Date) {
        const ts = scheduledTime instanceof Date ? scheduledTime.getTime() : scheduledTime;
        scheduledAlarms.push(ts);
      },
    },
  } as unknown as DurableObjectState;

  return { state, sqlite, writeQueries, readQueries, scheduledAlarms };
}

describe('Wireseal V3.5 — Infrastructure Cost Hardening (All 4 Cost Cliffs)', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetApiKeyUsageBufferForTests();
    resetSigningKeyCacheForTests();
    mockSqlState.calls.length = 0;
    mockSqlState.shouldThrow = false;
    mockSqlState.apiKeyLookups = 0;
    mockSqlState.apiKeyLookupShouldThrow = false;
    mockSqlState.apiKeyRowsByHash.clear();
    mockSqlState.lastLookupRow = null;
  });

  // =========================================================================
  // Fix #1: Immediate First-Hit + Debounced/Batched Neon `UPDATE apikey` (V4.2)
  // =========================================================================
  describe('Fix #1: Immediate First-Hit & Debounced/Batched Neon UPDATE apikey (60s / batch 10)', () => {
    it('flushes immediately on the first call for an apiKeyId in an isolate, batches calls 2..10, flushes (+10) on call 11, flushes after 60s, and fires onApiKeyUsed on every call', async () => {
      expect(API_KEY_USAGE_FLUSH_INTERVAL_MS).toBe(60 * 1000);
      expect(API_KEY_USAGE_FLUSH_BATCH_THRESHOLD).toBe(10);

      const env = createBaseTestEnv({ DATABASE_URL: 'postgres://user:pass@neon.local/db' });
      const t0 = Date.parse('2026-12-21T12:00:00.000Z');
      let hookCalls = 0;

      // Call #1 in fresh isolate -> MUST flush immediately (+1) so low-traffic isolates never lose request_count/last_request on recycle!
      await incrementApiKeyUsageAsync({
        env,
        apiKeyId: 'key_batch_1',
        userId: 'user_batch_1',
        nowMs: t0,
        onApiKeyUsed: () => {
          hookCalls++;
        },
      });
      expect(hookCalls).toBe(1);
      expect(mockSqlState.calls).toHaveLength(1);
      expect(mockSqlState.calls[0]!.query).toContain('UPDATE apikey SET request_count = request_count +');
      expect(mockSqlState.calls[0]!.query).toContain('::timestamptz');
      expect(mockSqlState.calls[0]!.values[0]).toBe(1);
      expect(typeof mockSqlState.calls[0]!.values[1]).toBe('string');
      expect(mockSqlState.calls[0]!.values[1]).toBe('2026-12-21T12:00:00.000Z');
      expect(mockSqlState.calls[0]!.values[2]).toBe('2026-12-21T12:00:00.000Z');
      expect(mockSqlState.calls[0]!.values[3]).toBe('2026-12-21T12:00:00.000Z');
      expect(mockSqlState.calls[0]!.values[4]).toBe('2026-12-21T12:00:00.000Z');
      expect(mockSqlState.calls[0]!.values[5]).toBe('key_batch_1');
      expect(mockSqlState.calls[0]!.values[6]).toBe('user_batch_1');
      expect(getPendingApiKeyUsageCountForTests('key_batch_1')).toBe(0);

      // Calls #2..#10 within 60s -> 0 additional Neon SQL UPDATEs, 9 buffered pending increments
      for (let i = 1; i < 10; i++) {
        await incrementApiKeyUsageAsync({
          env,
          apiKeyId: 'key_batch_1',
          userId: 'user_batch_1',
          nowMs: t0 + i * 1000,
          onApiKeyUsed: () => {
            hookCalls++;
          },
        });
      }
      expect(hookCalls).toBe(10);
      expect(mockSqlState.calls).toHaveLength(1);
      expect(getPendingApiKeyUsageCountForTests('key_batch_1')).toBe(9);

      // Call #11 -> reaches batch threshold (10) -> triggers 1 single batched UPDATE with delta = 10
      await incrementApiKeyUsageAsync({
        env,
        apiKeyId: 'key_batch_1',
        userId: 'user_batch_1',
        nowMs: t0 + 10_000,
        onApiKeyUsed: () => {
          hookCalls++;
        },
      });
      expect(hookCalls).toBe(11);
      expect(mockSqlState.calls).toHaveLength(2);
      expect(mockSqlState.calls[1]!.values[0]).toBe(10);
      expect(mockSqlState.calls[1]!.values[5]).toBe('key_batch_1');
      expect(mockSqlState.calls[1]!.values[6]).toBe('user_batch_1');
      expect(getPendingApiKeyUsageCountForTests('key_batch_1')).toBe(0);

      // Time-window flush after 60 seconds (even with small delta < 10)
      mockSqlState.calls.length = 0;
      await incrementApiKeyUsageAsync({
        env,
        apiKeyId: 'key_time_1',
        userId: 'user_time_1',
        nowMs: t0,
      });
      // First hit flushed immediately (+1)
      expect(mockSqlState.calls).toHaveLength(1);
      expect(mockSqlState.calls[0]!.values[0]).toBe(1);

      // Follow-up calls within 60s buffer cleanly
      await incrementApiKeyUsageAsync({
        env,
        apiKeyId: 'key_time_1',
        userId: 'user_time_1',
        nowMs: t0 + 5_000,
      });
      await incrementApiKeyUsageAsync({
        env,
        apiKeyId: 'key_time_1',
        userId: 'user_time_1',
        nowMs: t0 + 5_000 + API_KEY_USAGE_FLUSH_INTERVAL_MS - 1_000,
      });
      expect(mockSqlState.calls).toHaveLength(1);
      expect(getPendingApiKeyUsageCountForTests('key_time_1')).toBe(2);

      // Crossing the 60-second boundary triggers 1 batched UPDATE with delta = 3
      await incrementApiKeyUsageAsync({
        env,
        apiKeyId: 'key_time_1',
        userId: 'user_time_1',
        nowMs: t0 + 5_000 + API_KEY_USAGE_FLUSH_INTERVAL_MS,
      });
      expect(mockSqlState.calls).toHaveLength(2);
      expect(mockSqlState.calls[1]!.values[0]).toBe(3);
      expect(getPendingApiKeyUsageCountForTests('key_time_1')).toBe(0);

      // Low-traffic lone call arriving >60s after last flush flushes immediately too!
      await incrementApiKeyUsageAsync({
        env,
        apiKeyId: 'key_time_1',
        userId: 'user_time_1',
        nowMs: t0 + 5_000 + API_KEY_USAGE_FLUSH_INTERVAL_MS * 3,
      });
      expect(mockSqlState.calls).toHaveLength(3);
      expect(mockSqlState.calls[2]!.values[0]).toBe(1);
      expect(getPendingApiKeyUsageCountForTests('key_time_1')).toBe(0);

      // Explicit flushPendingApiKeyUsage drains buffered entries cleanly
      mockSqlState.calls.length = 0;
      await incrementApiKeyUsageAsync({
        env,
        apiKeyId: 'key_manual_1',
        userId: 'user_manual_1',
        nowMs: t0,
      });
      expect(mockSqlState.calls).toHaveLength(1); // immediate first hit
      await incrementApiKeyUsageAsync({
        env,
        apiKeyId: 'key_manual_1',
        userId: 'user_manual_1',
        nowMs: t0 + 2_000,
      });
      expect(getPendingApiKeyUsageCountForTests('key_manual_1')).toBe(1);
      const flushedCount = await flushPendingApiKeyUsage(env);
      expect(flushedCount).toBe(1);
      expect(mockSqlState.calls).toHaveLength(2);
      expect(mockSqlState.calls[1]!.values[0]).toBe(1);
      expect(getPendingApiKeyUsageCountForTests('key_manual_1')).toBe(0);

      // Neon outage never throws/fails inference, logs structured redacted error, restores delta, and does not spam retries
      mockSqlState.calls.length = 0;
      mockSqlState.shouldThrow = true;
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await expect(
          incrementApiKeyUsageAsync({
            env,
            apiKeyId: 'key_err_1',
            userId: 'user_err_1',
            nowMs: t0,
          }),
        ).resolves.toBeUndefined();
        expect(mockSqlState.calls).toHaveLength(1);
        expect(getPendingApiKeyUsageCountForTests('key_err_1')).toBe(1);
        expect(errorSpy).toHaveBeenCalledTimes(1);
        const loggedPayload = String(errorSpy.mock.calls[0]?.[1] ?? '');
        expect(loggedPayload).toContain('"event":"apikey_usage_flush_failed"');
        expect(loggedPayload).toContain('"apiKeyId":"key_err_1"');
        expect(loggedPayload).toContain('"driver":"neon-http"');
        expect(loggedPayload).not.toContain('postgres://user:pass@');

        // Immediate next call within 60s buffers instead of spamming broken Neon
        await expect(
          incrementApiKeyUsageAsync({
            env,
            apiKeyId: 'key_err_1',
            userId: 'user_err_1',
            nowMs: t0 + 1_000,
          }),
        ).resolves.toBeUndefined();
        expect(mockSqlState.calls).toHaveLength(1);
        expect(getPendingApiKeyUsageCountForTests('key_err_1')).toBe(2);

        // Crossing 60s window retries cleanly and restores full delta if still failing
        await expect(
          incrementApiKeyUsageAsync({
            env,
            apiKeyId: 'key_err_1',
            userId: 'user_err_1',
            nowMs: t0 + API_KEY_USAGE_FLUSH_INTERVAL_MS,
          }),
        ).resolves.toBeUndefined();
        expect(mockSqlState.calls).toHaveLength(2);
        expect(getPendingApiKeyUsageCountForTests('key_err_1')).toBe(3);
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('flushes first-hit apikey.request_count & last_request via safeWaitUntil on the very first /v1/chat/completions request', async () => {
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v42_first_hit_flush';
      await seedApiKeyInKv(kv, rawKey, { id: 'key_v42_first_1', userId: 'user_v42_first_1' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v42-first');

      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        DATABASE_URL: 'postgres://user:pass@neon.local/db',
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      const app = createGatewayApp({
        now: () => Date.parse('2026-12-23T12:00:00.000Z'),
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              id: 'chatcmpl_v42_1',
              object: 'chat.completion',
              created: 1766491200,
              model: 'google/gemma-4-31b-it:free',
              choices: [
                { index: 0, message: { role: 'assistant', content: 'first hit ok' }, finish_reason: 'stop' },
              ],
              usage: { prompt_tokens: 8, completion_tokens: 3, total_tokens: 11 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      });

      const ctx = createMockExecutionContext();
      const res = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-first-hit-key',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            messages: [{ role: 'user', content: 'single request before recycle' }],
          }),
        },
        env,
        ctx.executionCtx,
      );

      expect(res.status).toBe(200);
      await ctx.flushWaitUntil();

      expect(mockSqlState.calls).toHaveLength(1);
      expect(mockSqlState.calls[0]!.query).toContain('UPDATE apikey SET request_count = request_count +');
      expect(mockSqlState.calls[0]!.values[0]).toBe(1);
      expect(mockSqlState.calls[0]!.values[5]).toBe('key_v42_first_1');
      expect(mockSqlState.calls[0]!.values[6]).toBe('user_v42_first_1');
      expect(getPendingApiKeyUsageCountForTests('key_v42_first_1')).toBe(0);
    });
  });

  // =========================================================================
  // V4.2 Security & Cost Hardening: 30s Isolate-Only Invalid Key Negative Cache
  // =========================================================================
  describe('V4.2: 30s Isolate-Only Negative Cache for Invalid wsl_live_ Keys', () => {
    it('caches confirmed DB-missing wsl_live_ keys for 30s, skips Neon & KV on repeated sprays, expires cleanly, never caches DB outages, and bounds to 512 entries', async () => {
      expect(INVALID_API_KEY_ISOLATE_TTL_MS).toBe(30_000);

      const kv = new MockKVNamespace();
      let kvGetCalls = 0;
      const origKvGet = kv.get.bind(kv);
      kv.get = (async (...args: Parameters<typeof origKvGet>) => {
        kvGetCalls++;
        return origKvGet(...args);
      }) as typeof kv.get;

      let nowMs = Date.parse('2026-12-23T12:00:00.000Z');
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        DATABASE_URL: 'postgres://user:pass@neon.local/db',
      });
      const app = createGatewayApp({ now: () => nowMs });

      const bogusKey = 'wsl_live_bogus_spray_key_001';

      // 1. First request misses KV and confirms key does NOT exist in Neon Postgres (1 DB query, 1 KV read)
      const r1 = await app.request(
        'http://api.wireseal.dev/v1/account/telemetry',
        { headers: { Authorization: `Bearer ${bogusKey}` } },
        env,
      );
      expect(r1.status).toBe(401);
      const b1 = (await r1.json()) as { error: { code: string } };
      expect(b1.error.code).toBe('invalid_api_key');
      expect(mockSqlState.apiKeyLookups).toBe(1);
      expect(kvGetCalls).toBe(1);
      expect(getInvalidApiKeyIsolateCacheSizeForTests()).toBe(1);

      // 2. Repeated bogus key spray within 30s -> 401 invalid_api_key with ZERO extra Neon queries and ZERO KV reads!
      for (let i = 0; i < 10; i++) {
        nowMs += 1_000;
        const rSpray = await app.request(
          'http://api.wireseal.dev/v1/account/telemetry',
          { headers: { Authorization: `Bearer ${bogusKey}` } },
          env,
        );
        expect(rSpray.status).toBe(401);
        const bSpray = (await rSpray.json()) as { error: { code: string } };
        expect(bSpray.error.code).toBe('invalid_api_key');
      }
      expect(mockSqlState.apiKeyLookups).toBe(1);
      expect(kvGetCalls).toBe(1);

      // 3. Explicit invalidateApiKeyIsolateCache(keyHash) clears the negative cache entry
      const bogusHash = await sha256Hex(bogusKey);
      invalidateApiKeyIsolateCache(bogusHash);
      expect(getInvalidApiKeyIsolateCacheSizeForTests()).toBe(0);

      const rAfterInvalidate = await app.request(
        'http://api.wireseal.dev/v1/account/telemetry',
        { headers: { Authorization: `Bearer ${bogusKey}` } },
        env,
      );
      expect(rAfterInvalidate.status).toBe(401);
      expect(mockSqlState.apiKeyLookups).toBe(2);
      expect(kvGetCalls).toBe(2);

      // 4. After 30s TTL expiry, key is re-checked against Neon (and succeeds if now provisioned!)
      nowMs += INVALID_API_KEY_ISOLATE_TTL_MS;
      mockSqlState.apiKeyRowsByHash.set(bogusHash, {
        id: 'key_now_valid',
        userId: 'user_now_valid',
        enabled: true,
        revokedAt: null,
        expiresAt: null,
        rateLimitMax: 120,
        metadata: null,
      });
      const rAfterTtl = await app.request(
        'http://api.wireseal.dev/v1/account/telemetry',
        { headers: { Authorization: `Bearer ${bogusKey}` } },
        env,
      );
      expect(rAfterTtl.status).toBe(200);
      expect(mockSqlState.apiKeyLookups).toBe(3);

      // 5. Transient DB outage MUST return 503 and NEVER poison invalidApiKeyIsolateCache!
      const outageKey = 'wsl_live_during_neon_outage';
      mockSqlState.apiKeyLookupShouldThrow = true;
      const rOutage = await app.request(
        'http://api.wireseal.dev/v1/account/telemetry',
        { headers: { Authorization: `Bearer ${outageKey}` } },
        env,
      );
      expect(rOutage.status).toBe(503);
      const bOutage = (await rOutage.json()) as { error: { code: string } };
      expect(bOutage.error.code).toBe('auth_backend_unavailable');
      expect(mockSqlState.apiKeyLookups).toBe(4);
      expect(getInvalidApiKeyIsolateCacheSizeForTests()).toBe(0);

      // Next request after Neon recovers immediately hits Postgres instead of being stuck in negative cache!
      mockSqlState.apiKeyLookupShouldThrow = false;
      const outageHash = await sha256Hex(outageKey);
      mockSqlState.apiKeyRowsByHash.set(outageHash, {
        id: 'key_recovered',
        userId: 'user_recovered',
        enabled: true,
        revokedAt: null,
        expiresAt: null,
        rateLimitMax: 120,
        metadata: null,
      });
      const rRecovered = await app.request(
        'http://api.wireseal.dev/v1/account/telemetry',
        { headers: { Authorization: `Bearer ${outageKey}` } },
        env,
      );
      expect(rRecovered.status).toBe(200);
      expect(mockSqlState.apiKeyLookups).toBe(5);

      // 6. Bounded LRU capacity (max 512 entries) prevents unbounded isolate memory growth
      resetAuthCachesForTests();
      for (let i = 0; i < 530; i++) {
        const res = await app.request(
          'http://api.wireseal.dev/v1/account/telemetry',
          { headers: { Authorization: `Bearer wsl_live_spray_cap_${i}` } },
          env,
        );
        expect(res.status).toBe(401);
      }
      expect(getInvalidApiKeyIsolateCacheSizeForTests()).toBe(512);

      // resetAuthCachesForTests clears all negative cache entries cleanly
      resetAuthCachesForTests();
      expect(getInvalidApiKeyIsolateCacheSizeForTests()).toBe(0);
    });
  });

  // =========================================================================
  // Fix #2: RAM-Buffered + setAlarm() Batched SQLite Writes in QuotaCoordinatorDO
  // =========================================================================
  describe('Fix #2: QuotaCoordinatorDO RAM-buffered + 30s alarm batched SQLite writes', () => {
    it('executes 0 hot-path SQLite writes across 50 acquireWithCooldowns + releaseAndRecordCall cycles and persists cleanly across cold restart after alarm()', async () => {
      expect(DO_FLUSH_ALARM_INTERVAL_MS).toBe(30_000);

      const { state, writeQueries, scheduledAlarms } = createInstrumentedSqliteDoState();
      const env = createBaseTestEnv({
        USER_BYOK_RPM: '200',
        USER_DEFAULT_RPD: '500',
        USER_DEFAULT_TPD: '500000',
      });

      const coordinator = new QuotaCoordinatorDO(state, env);
      const t0 = Date.parse('2026-12-21T14:00:00.000Z');

      // Run 50 full acquireWithCooldowns + releaseAndRecordCall hot-path cycles!
      for (let i = 0; i < 50; i++) {
        const acq = await coordinator.acquireWithCooldowns({
          userId: 'user_hotpath',
          modelId: 'z-ai/glm-5.3:free',
          estimatedTokens: 200,
          quotaSource: 'byok',
          nowMs: t0 + i * 100,
        });
        expect(acq.lease.allowed).toBe(true);
        if (!acq.lease.allowed) throw new Error('expected allowed');
        expect(acq.activeCooldowns).toEqual([]);

        const rel = await coordinator.releaseAndRecordCall({
          userId: 'user_hotpath',
          leaseId: acq.lease.leaseId,
          actualTokens: 150,
          modelId: 'z-ai/glm-5.3:free',
          provider: i % 2 === 0 ? 'openrouter' : 'groq',
          promptTokens: 100,
          completionTokens: 50,
          failoversDodged: i === 0 ? 1 : 0,
          nowMs: t0 + i * 100 + 50,
        });
        expect(rel.release.released).toBe(true);
        expect(rel.release.userDayTokens).toBe((i + 1) * 150);
        expect(rel.telemetry.requestsToday).toBe(i + 1);
      }

      // CRITICAL: ZERO SQLite DML writes (INSERT/UPDATE/DELETE) during all 50 hot-path cycles!
      expect(writeQueries).toHaveLength(0);
      // Alarm scheduled exactly ONCE on clean -> dirty transition!
      expect(scheduledAlarms).toHaveLength(1);

      // Live RAM telemetry is exact BEFORE alarm flush
      const liveTel = await coordinator.getDailyTelemetry({
        userId: 'user_hotpath',
        nowMs: t0 + 10_000,
      });
      expect(liveTel.requestsToday).toBe(50);
      expect(liveTel.promptTokensToday).toBe(5000);
      expect(liveTel.completionTokensToday).toBe(2500);
      expect(liveTel.failoversDodgedToday).toBe(1);
      expect(liveTel.byProvider).toEqual({ openrouter: 25, groq: 25 });
      expect(writeQueries).toHaveLength(0);

      // Fire 30s DO alarm() -> flushes ALL dirty deltas in ONE batched pass
      // (1 user_day + 1 legacy telemetry + 2 providers + V5.0 daily/model/9×<=6-row-logs (<=96 params <= Cloudflare DO 100-param limit)/35d-prune (+3 quota_*_day prunes + 1 provider_rate_limits 24h prune) + V5.1 hourly upsert & 48h prune = 26 statements, still 0 hot-path writes!)
      await coordinator.alarm();
      expect(writeQueries.length).toBe(26);

      // Second alarm with clean state executes 0 writes
      await coordinator.alarm();
      expect(writeQueries.length).toBe(26);

      // Cold restart: instantiate a brand-new QuotaCoordinatorDO over the same SQLite database
      const restarted = new QuotaCoordinatorDO(state, env);
      const persistedTel = await restarted.getDailyTelemetry({
        userId: 'user_hotpath',
        nowMs: t0 + 40_000,
      });
      expect(persistedTel.requestsToday).toBe(50);
      expect(persistedTel.promptTokensToday).toBe(5000);
      expect(persistedTel.completionTokensToday).toBe(2500);
      expect(persistedTel.failoversDodgedToday).toBe(1);
      expect(persistedTel.byProvider).toEqual({ openrouter: 25, groq: 25 });

      // Verify sandbox daily caps hydrate persisted user_day tokens (50 * 150 = 7500) accurately after restart!
      const capCheck = await restarted.acquire({
        userId: 'user_hotpath',
        modelId: 'z-ai/glm-5.3:free',
        estimatedTokens: 300,
        quotaSource: 'sandbox',
        limits: { rpm: 100, rpd: 500, tpd: 7700 },
        nowMs: t0 + 120_000,
      });
      expect(capCheck.allowed).toBe(false);
      if (!capCheck.allowed) {
        expect(capCheck.reason).toBe('user_tpd_exceeded');
      }
    });

    it('never runs DELETE on getActiveCooldowns unless an expired cooldown actually exists in cache', async () => {
      const { state, writeQueries } = createInstrumentedSqliteDoState();
      const env = createBaseTestEnv();
      const coordinator = new QuotaCoordinatorDO(state, env);
      const t0 = Date.parse('2026-12-21T15:00:00.000Z');

      // Repeated cooldown checks with no cooldowns -> 0 writes
      await coordinator.getActiveCooldowns({ userId: 'user_cd_opt', nowMs: t0 });
      await coordinator.getActiveCooldowns({ userId: 'user_cd_opt', nowMs: t0 + 1000 });
      expect(writeQueries).toHaveLength(0);

      // Set a 60s cooldown (rare 429 write -> 1 INSERT/UPSERT)
      await coordinator.setCooldown({
        userId: 'user_cd_opt',
        provider: 'openrouter',
        keyLabel: 'primary',
        durationSeconds: 60,
        reason: 'upstream_429',
        nowMs: t0,
      });
      const writesAfterSet = writeQueries.length;
      expect(writesAfterSet).toBe(1);

      // Checking active cooldown while still unexpired -> 0 writes!
      const active = await coordinator.getActiveCooldowns({ userId: 'user_cd_opt', nowMs: t0 + 10_000 });
      expect(active).toHaveLength(1);
      expect(writeQueries.length).toBe(writesAfterSet);

      // Checking after expiry -> triggers 1 DELETE cleanup and returns []
      const afterExpiry = await coordinator.getActiveCooldowns({
        userId: 'user_cd_opt',
        nowMs: t0 + 61_000,
      });
      expect(afterExpiry).toEqual([]);
      expect(writeQueries.length).toBe(writesAfterSet + 1);
      expect(writeQueries[writeQueries.length - 1]).toContain('DELETE FROM provider_key_cooldowns');
    });
  });

  // =========================================================================
  // Fix #3: Stateless Ed25519 Free Receipts + Sampling
  // =========================================================================
  describe('Fix #3: Stateless Ed25519 Free Receipts & Deterministic D1 Sampling', () => {
    it('enforces deterministic 1% sampling, always persists incidents & live-proof, and honors explicit opt-in/opt-out', () => {
      expect(DEFAULT_RECEIPT_PERSIST_SAMPLE_RATE).toBe(0.01);
      expect(parseReceiptPersistSampleRate(undefined)).toBe(0.01);
      expect(parseReceiptPersistSampleRate('')).toBe(0.01);
      expect(parseReceiptPersistSampleRate('invalid')).toBe(0.01);
      expect(parseReceiptPersistSampleRate('-0.5')).toBe(0);
      expect(parseReceiptPersistSampleRate('2.5')).toBe(1);
      expect(parseReceiptPersistSampleRate('0.05')).toBe(0.05);

      // Deterministic 1% sampling across 2,000 receipt IDs
      let sampledTrue = 0;
      for (let i = 0; i < 2000; i++) {
        const id = `rcpt_sampletest_${String(i).padStart(8, '0')}`;
        const decision1 = shouldPersistReceiptForRequest({
          headers: new Headers(),
          isPlayground: false,
          isLiveProof: false,
          receiptId: id,
          sampleRate: DEFAULT_RECEIPT_PERSIST_SAMPLE_RATE,
        });
        const decision2 = shouldPersistReceiptForRequest({
          headers: new Headers(),
          isPlayground: false,
          isLiveProof: false,
          receiptId: id,
          sampleRate: DEFAULT_RECEIPT_PERSIST_SAMPLE_RATE,
        });
        expect(decision1).toBe(decision2); // 100% deterministic for same receiptId
        if (decision1) sampledTrue++;
      }
      // Expect ~20 out of 2000 (1%); wide statistical bounds [5, 45] eliminate flakiness while proving ~1%
      expect(sampledTrue).toBeGreaterThanOrEqual(5);
      expect(sampledTrue).toBeLessThanOrEqual(45);

      // Incidents ALWAYS persist even with opt-out header and 0% sample rate
      expect(
        shouldPersistReceiptForRequest({
          headers: new Headers({ [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'false' }),
          isPlayground: false,
          isLiveProof: false,
          forcePersistIncident: true,
          receiptId: generateReceiptId(),
          sampleRate: 0,
        }),
      ).toBe(true);

      // Live-proof ALWAYS persists even with 0% sample rate
      expect(
        shouldPersistReceiptForRequest({
          headers: new Headers(),
          isPlayground: false,
          isLiveProof: true,
          receiptId: generateReceiptId(),
          sampleRate: 0,
        }),
      ).toBe(true);

      // Explicit opt-in persists even with 0% sample rate
      expect(
        shouldPersistReceiptForRequest({
          headers: new Headers({ [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true' }),
          isPlayground: false,
          isLiveProof: false,
          receiptId: generateReceiptId(),
          sampleRate: 0,
        }),
      ).toBe(true);

      // Explicit opt-out skips persistence even with 100% sample rate
      expect(
        shouldPersistReceiptForRequest({
          headers: new Headers({ [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'false' }),
          isPlayground: false,
          isLiveProof: false,
          receiptId: generateReceiptId(),
          sampleRate: 1,
        }),
      ).toBe(false);
    });

    it('emits valid Ed25519 signature header on /v1/chat/completions even when NOT persisted to D1', async () => {
      const kv = new MockKVNamespace();
      const d1 = new SqliteD1Database();
      const rawKey = 'wsl_live_v35_stateless_sig';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_v35_stateless' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v35-sig');

      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        RECEIPTS_D1: d1,
        RECEIPT_PERSIST_SAMPLE_RATE: '0', // Force unsampled stateless mode
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      const app = createGatewayApp({
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              id: 'chatcmpl_stateless_1',
              object: 'chat.completion',
              created: 1766275200,
              model: 'google/gemma-4-31b-it:free',
              choices: [
                { index: 0, message: { role: 'assistant', content: 'stateless ok' }, finish_reason: 'stop' },
              ],
              usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      });

      const ctx = createMockExecutionContext();
      const res = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-stateless-user-key',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            messages: [{ role: 'user', content: 'hello stateless receipt' }],
          }),
        },
        env,
        ctx.executionCtx,
      );

      expect(res.status).toBe(200);
      const receiptId = res.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
      const signature = res.headers.get(WIRESEAL_HEADERS.SIGNATURE)!;
      expect(receiptId).toMatch(/^rcpt_/);
      expect(signature).toBeTruthy();
      expect(signature.length).toBeGreaterThanOrEqual(80); // Base64url-encoded 64-byte Ed25519 signature

      await ctx.flushWaitUntil();

      // Confirm ZERO D1 receipt rows were persisted
      const countRow = d1.sqlite
        .prepare('SELECT COUNT(*) AS cnt FROM receipts')
        .get() as { cnt: number };
      expect(countRow.cnt).toBe(0);

      const lookup = await app.request(`http://api.wireseal.dev/v1/receipts/${receiptId}`, {}, env);
      expect(lookup.status).toBe(404);
    });
  });

  // =========================================================================
  // Fix #4: Raised KV Cache TTLs (300s -> 3600s -> 21600s to stay well inside KV Free 1k puts/day)
  // =========================================================================
  describe('Fix #4: KV Cache TTLs raised to 21600s (6h)', () => {
    it('exports 21600s KV TTL constants for API keys, encrypted credentials, and user combos', () => {
      expect(API_KEY_KV_CACHE_TTL_SECONDS).toBe(21_600);
      expect(ENCRYPTED_CREDS_KV_TTL_SECONDS).toBe(21_600);
      expect(USER_COMBOS_KV_TTL_SECONDS).toBe(21_600);
    });
  });
});
