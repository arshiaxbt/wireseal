// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  authenticateRequest,
  EMPTY_ENCRYPTED_CREDS_ISOLATE_TTL_MS,
  getFailedApiKeyKvWriteCountForTests,
  incrementApiKeyUsageAsync,
  invalidateApiKeyIsolateCache,
  invalidateEncryptedCredsIsolateCache,
  resetApiKeyUsageBufferForTests,
  resetFailedApiKeyKvWriteCountForTests,
  resolveAllUserProviderCredentials,
} from '../lib/auth.js';
import {
  fetchLiveMultiProviderCatalogSync,
  KV_CATALOG_LIVE_KEY,
  resetCatalogSyncCacheForTests,
} from '../lib/catalog-sync.js';
import {
  getLiveTelemetrySnapshotForTests,
  resetLiveTelemetryForTests,
} from '../lib/live-telemetry.js';
import {
  broadcastObservabilityEvents,
  invalidateObservabilityIsolateCache,
} from '../lib/observability-broadcast.js';
import {
  maybeTriggerPiggybackCompaction,
  resetPiggybackCompactorForTests,
} from '../lib/piggyback-compactor.js';
import { QuotaCoordinatorDO } from '../lib/quota-do.js';
import { emitGatewayTelemetryAndObservability } from '../lib/receipt-stream.js';
import { IncrementalSseFrameSplitter } from '../lib/sse-frame-splitter.js';
import { validateAgainstJsonSchema } from '../lib/structured-output.js';
import { encryptSecret, generateAesGcmMasterKeyBase64 } from '@wireseal/shared';
import { createBaseTestEnv, MockKVNamespace } from './helpers.js';

const dbState = vi.hoisted(() => ({
  sqlCalls: [] as Array<{ query: string; values: readonly unknown[] }>,
  obsRows: [] as Array<Record<string, unknown>>,
  credRows: [] as Array<Record<string, unknown>>,
  credQueryCount: 0,
  obsQueryCount: 0,
  apiKeyQueryCount: 0,
  apiKeyRow: null as Record<string, unknown> | null,
}));

vi.mock('@wireseal/db', async () => {
  const actual = await vi.importActual<typeof import('@wireseal/db')>('@wireseal/db');
  const fakeDb = {
    $client: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      dbState.sqlCalls.push({ query: strings.join('?'), values });
      return [];
    },
    query: {
      apikey: {
        findFirst: async () => {
          dbState.apiKeyQueryCount++;
          await new Promise((r) => setTimeout(r, 10));
          return dbState.apiKeyRow;
        },
      },
      userObservabilityConfigs: {
        findMany: async () => {
          dbState.obsQueryCount++;
          return dbState.obsRows;
        },
      },
      userProviderCredentials: {
        findMany: async () => {
          dbState.credQueryCount++;
          return dbState.credRows;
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

function createFakeDoState() {
  const rows = new Map<string, Array<Record<string, unknown>>>();
  const executedSql: string[] = [];
  const state = {
    storage: {
      sql: {
        exec(query: string, ...params: unknown[]) {
          executedSql.push(query);
          const q = query.trim();
          if (q.startsWith('INSERT INTO quota_key_day')) {
            const list = rows.get('quota_key_day') ?? [];
            const [user_id, api_key_id, day_bucket, requests, tokens] = params;
            const existing = list.find(
              (r) =>
                r.user_id === user_id &&
                r.api_key_id === api_key_id &&
                r.day_bucket === day_bucket,
            );
            if (existing) {
              existing.requests = Number(existing.requests) + Number(requests);
              existing.tokens = Number(existing.tokens) + Number(tokens);
            } else {
              list.push({ user_id, api_key_id, day_bucket, requests, tokens });
            }
            rows.set('quota_key_day', list);
          }
          if (q.startsWith('SELECT') && q.includes('FROM quota_key_day')) {
            const list = rows.get('quota_key_day') ?? [];
            const matched = list.filter(
              (r) => r.user_id === params[0] && r.api_key_id === params[1] && r.day_bucket === params[2],
            );
            return { toArray: () => matched };
          }
          return { toArray: () => [] };
        },
      },
      transactionSync<T>(fn: () => T): T {
        return fn();
      },
      async setAlarm() {},
      async getAlarm() {
        return null;
      },
    },
  };
  return { state: state as unknown as DurableObjectState, rows, executedSql };
}

describe('V89 Codex Audit #4 Workers Cost, CPU & KV-Write Hardening', () => {
  beforeEach(() => {
    invalidateApiKeyIsolateCache();
    invalidateEncryptedCredsIsolateCache();
    resetApiKeyUsageBufferForTests();
    resetFailedApiKeyKvWriteCountForTests();
    resetCatalogSyncCacheForTests();
    resetLiveTelemetryForTests();
    invalidateObservabilityIsolateCache();
    resetPiggybackCompactorForTests();
    dbState.sqlCalls.length = 0;
    dbState.obsRows.length = 0;
    dbState.credRows.length = 0;
    dbState.credQueryCount = 0;
    dbState.obsQueryCount = 0;
    dbState.apiKeyQueryCount = 0;
    dbState.apiKeyRow = null;
  });

  it('#6: skips piggyback compaction in production environment', () => {
    const verifierFetch = vi.fn(async () => new Response('{}', { status: 200 }));
    const fakeCtx = {
      env: {
        ENVIRONMENT: 'production',
        VERIFIER: { fetch: verifierFetch },
        INTERNAL_VERIFIER_SECRET: 'test-internal-placeholder',
      },
      get: () => ({ now: () => Date.parse('2026-12-26T20:00:00.000Z') }),
      executionCtx: { waitUntil: () => {} },
    };
    expect(
      maybeTriggerPiggybackCompaction(fakeCtx as never, { updatedAtMs: 0 }),
    ).toBe(false);
    expect(verifierFetch).not.toHaveBeenCalled();

    const nonProdCtx = {
      ...fakeCtx,
      env: { ...fakeCtx.env, ENVIRONMENT: 'staging' },
    };
    expect(
      maybeTriggerPiggybackCompaction(nonProdCtx as never, { updatedAtMs: 0 }),
    ).toBe(true);
    expect(verifierFetch).toHaveBeenCalledTimes(1);
  });

  it('#28: skips Postgres apikey usage update for synthetic ping_* tokens', async () => {
    const env = createBaseTestEnv({ DATABASE_URL: 'postgres://user:pass@localhost/wireseal' });
    await incrementApiKeyUsageAsync({
      env,
      apiKeyId: 'ping_abc123',
      userId: 'user_ping_test',
      nowMs: Date.parse('2026-12-26T20:00:00.000Z'),
    });
    expect(dbState.sqlCalls).toHaveLength(0);

    await incrementApiKeyUsageAsync({
      env,
      apiKeyId: 'key_real_1',
      userId: 'user_real_1',
      nowMs: Date.parse('2026-12-26T20:00:00.000Z'),
    });
    expect(dbState.sqlCalls).toHaveLength(1);
  });

  it('#14: caches confirmed empty BYOK vault in isolate RAM for 120s instead of 15s', async () => {
    const masterKey = await generateAesGcmMasterKeyBase64();
    const env = createBaseTestEnv({
      DATABASE_URL: 'postgres://user:pass@localhost/wireseal',
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
    });
    const t0 = Date.parse('2026-12-26T20:00:00.000Z');
    const principal = {
      userId: 'user_empty_vault',
      apiKeyId: 'key_empty_vault',
      isPlayground: false,
      isLiveProof: false,
      zdrOnly: false,
    };

    await resolveAllUserProviderCredentials({ principal, env, nowMs: t0 });
    expect(dbState.credQueryCount).toBe(1);

    await resolveAllUserProviderCredentials({ principal, env, nowMs: t0 + 60_000 });
    expect(dbState.credQueryCount).toBe(1);

    await resolveAllUserProviderCredentials({
      principal,
      env,
      nowMs: t0 + EMPTY_ENCRYPTED_CREDS_ISOLATE_TTL_MS + 1,
    });
    expect(dbState.credQueryCount).toBe(2);
  });

  it('#3: broadcastObservabilityEvents loads config & decrypts endpoint once across multiple events', async () => {
    const masterKey = await generateAesGcmMasterKeyBase64();
    const endpointEnc = await encryptSecret(
      'https://hooks.example.com/wireseal',
      masterKey,
      'user_obs:obs:cfg_1:endpoint',
    );
    dbState.obsRows.push({
      id: 'cfg_1',
      name: 'Primary Webhook',
      targetType: 'webhook',
      enabled: true,
      endpointCiphertext: endpointEnc.ciphertext,
      endpointIv: endpointEnc.iv,
      endpointAuthTag: endpointEnc.authTag,
      secretCiphertext: null,
      secretIv: null,
      secretAuthTag: null,
      eventsJson: JSON.stringify(['trace', 'quota_exhausted']),
    });
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      DATABASE_URL: 'postgres://user:pass@localhost/wireseal',
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
    });
    const sent: string[] = [];
    const decryptSpy = vi.spyOn(crypto.subtle, 'decrypt');
    try {
      await broadcastObservabilityEvents({
        env,
        nowMs: Date.parse('2026-12-26T20:00:00.000Z'),
        fetchImpl: async (_input, init) => {
          sent.push(String(init?.body ?? ''));
          return new Response('ok', { status: 200 });
        },
        events: [
          {
            userId: 'user_obs',
            eventType: 'trace',
            timestampIso: '2026-12-26T20:00:00.000Z',
            protocol: 'openai',
            modelRequested: 'google/gemma-4-31b-it:free',
            modelServed: 'google/gemma-4-31b-it:free',
            upstreamProvider: 'openrouter',
            status: 429,
            promptTokens: 1,
            completionTokens: 0,
            ttftMs: 0,
            latencyMs: 100,
            failoverCount: 0,
            zdrEnforced: false,
            redactedCount: 0,
          },
          {
            userId: 'user_obs',
            eventType: 'quota_exhausted',
            timestampIso: '2026-12-26T20:00:00.000Z',
            protocol: 'openai',
            modelRequested: 'google/gemma-4-31b-it:free',
            modelServed: 'google/gemma-4-31b-it:free',
            upstreamProvider: 'openrouter',
            status: 429,
            promptTokens: 1,
            completionTokens: 0,
            ttftMs: 0,
            latencyMs: 100,
            failoverCount: 0,
            zdrEnforced: false,
            redactedCount: 0,
            detail: 'HTTP 429',
          },
        ],
      });
      expect(dbState.obsQueryCount).toBe(1);
      expect(decryptSpy).toHaveBeenCalledTimes(1);
      expect(sent).toHaveLength(2);
    } finally {
      decryptSpy.mockRestore();
    }
  });

  it('#8: IncrementalSseFrameSplitter preserves exact delimiters across fragmented chunks', () => {
    const raw =
      'data: {"a":1}\r\n\r\ndata: {"b":2}\n\ndata: {"c":3}\r\n\ndata: {"d":4}\n\r\ndata: [DONE]';
    const splitter = new IncrementalSseFrameSplitter();
    const collected: Array<{ frame: string; delimiter: string }> = [];
    for (let i = 0; i < raw.length; i++) {
      collected.push(...splitter.push(raw[i]!));
    }
    const tail = splitter.flush();
    expect(collected).toEqual([
      { frame: 'data: {"a":1}', delimiter: '\r\n\r\n' },
      { frame: 'data: {"b":2}', delimiter: '\n\n' },
      { frame: 'data: {"c":3}', delimiter: '\r\n\n' },
      { frame: 'data: {"d":4}', delimiter: '\n\r\n' },
    ]);
    expect(tail).toBe('data: [DONE]');

    // Large fragmented event finishes cleanly without quadratic rescan
    const big = `data: {"x":"${'a'.repeat(128 * 1024)}"}\n\n`;
    const bigSplitter = new IncrementalSseFrameSplitter();
    const bigFrames: string[] = [];
    for (let i = 0; i < big.length; i += 1024) {
      for (const f of bigSplitter.push(big.slice(i, i + 1024))) {
        bigFrames.push(f.frame);
      }
    }
    expect(bigFrames).toHaveLength(1);
    expect(bigFrames[0]!.length).toBe(big.length - 2);
  });

  it('#9: adopts fresh KV snapshot inside catalog refresh instead of refetching all providers', async () => {
    const kv = new MockKVNamespace();
    const nowMs = Date.parse('2026-12-26T20:00:00.000Z');
    await kv.put(
      KV_CATALOG_LIVE_KEY,
      JSON.stringify({
        version: 2,
        syncedAt: new Date(nowMs).toISOString(),
        fetchedAtMs: nowMs,
        providers: {
          openrouter: {
            ids: ['google/gemma-4-31b-it:free'],
            source: 'live-fetch',
            syncedAt: new Date(nowMs).toISOString(),
          },
        },
        quantization: {},
      }),
    );
    const fetchSpy = vi.fn(async () => new Response('{}', { status: 200 }));
    const res = await fetchLiveMultiProviderCatalogSync({
      env: createBaseTestEnv({ GATEWAY_KV: kv }),
      fetchImpl: fetchSpy as unknown as typeof fetch,
      nowMs,
    });
    expect(res.providers.openrouter.ids).toEqual(new Set(['google/gemma-4-31b-it:free']));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('#22 & #4: flushes only the budgeted key row synchronously and skips dashboard SELECTs in releaseAndRecordCall', async () => {
    const { state, rows, executedSql } = createFakeDoState();
    const coordinator = new QuotaCoordinatorDO(state, {} as never);
    const t0 = Date.parse('2026-12-26T20:00:00.000Z');

    // Unbudgeted key A stays in RAM dirtyKeyDays
    const acqA = await coordinator.acquire({
      userId: 'user_key_iso',
      apiKeyId: 'key_A',
      modelId: 'google/gemma-4-31b-it:free',
      estimatedTokens: 0,
      ttlMs: 30_000,
      quotaSource: 'byok',
      nowMs: t0,
    });
    expect(acqA.allowed).toBe(true);
    expect(rows.get('quota_key_day') ?? []).toHaveLength(0);

    // Budgeted key B flushes ONLY key B, leaving key A unflushed
    const acqB = await coordinator.acquire({
      userId: 'user_key_iso',
      apiKeyId: 'key_B',
      modelId: 'google/gemma-4-31b-it:free',
      estimatedTokens: 0,
      ttlMs: 30_000,
      quotaSource: 'byok',
      limits: { rpd: 10 },
      nowMs: t0 + 10,
    });
    expect(acqB.allowed).toBe(true);
    if (!acqB.allowed) throw new Error('expected allowed');
    const flushedRows = rows.get('quota_key_day') ?? [];
    expect(flushedRows.map((r) => r.api_key_id)).toEqual(['key_B']);

    executedSql.length = 0;
    const rel = await coordinator.releaseAndRecordCall({
      userId: 'user_key_iso',
      apiKeyId: 'key_B',
      leaseId: acqB.leaseId,
      actualTokens: 42,
      modelId: 'google/gemma-4-31b-it:free',
      provider: 'openrouter',
      promptTokens: 20,
      completionTokens: 22,
      nowMs: t0 + 50,
    });
    expect(rel.release.released).toBe(true);
    expect(rel.telemetry).toBeUndefined();
    expect(executedSql.some((s) => s.includes('FROM user_daily_metrics'))).toBe(false);
  });

  it('#23: honors skipLiveObservation without dropping Analytics Engine points', async () => {
    const writeDataPoint = vi.fn();
    const env = createBaseTestEnv({
      USAGE_AE: { writeDataPoint },
      GATEWAY_KV: new MockKVNamespace(),
    });
    await emitGatewayTelemetryAndObservability({
      env,
      fetchImpl: async () => new Response('{}', { status: 200 }),
      nowMs: Date.parse('2026-12-26T20:00:00.000Z'),
      userId: 'user_skip_obs',
      protocol: 'openai',
      modelRequested: 'google/gemma-4-31b-it:free',
      modelServed: 'google/gemma-4-31b-it:free',
      upstreamProvider: 'openrouter',
      quotaSource: 'byok',
      stream: true,
      status: 502,
      promptTokens: 1,
      completionTokens: 0,
      ttftMs: 0,
      latencyMs: 100,
      skipLiveObservation: true,
    });
    expect(writeDataPoint).toHaveBeenCalledTimes(1);
    expect(getLiveTelemetrySnapshotForTests()).toBeNull();
  });

  it('#24: bounds structured-output validation diagnostics and truncates oversized enum output', () => {
    const hugeEnum = Array.from({ length: 50 }, (_, i) => `very_long_enum_value_number_${i}`);
    const schema = {
      type: 'array',
      items: { type: 'string', enum: hugeEnum },
    };
    const badItems = Array.from({ length: 40 }, (_, i) => `bad_${i}`);

    const initial = validateAgainstJsonSchema(badItems, schema, { maxErrors: 12 });
    expect(initial.valid).toBe(false);
    expect(initial.errors).toHaveLength(12);
    expect(initial.errors[0]!.length).toBeLessThan(260);
    expect(initial.errors[0]).toContain('...');

    const retry = validateAgainstJsonSchema(badItems, schema, { maxErrors: 1 });
    expect(retry.valid).toBe(false);
    expect(retry.errors).toHaveLength(1);
  });

  it('#1: deduplicates concurrent cold apikey KV PUTs and counts rejected background writes safely', async () => {
    dbState.apiKeyRow = {
      id: 'key_conc_1',
      userId: 'user_conc_1',
      enabled: true,
      revokedAt: null,
      expiresAt: null,
      metadata: null,
      rateLimitEnabled: false,
      rateLimitMax: null,
    };
    const kvPutCalls: string[] = [];
    const bgTasks: Promise<unknown>[] = [];
    const kv = {
      async get() {
        return null;
      },
      async put(key: string) {
        kvPutCalls.push(key);
        throw new Error('KV 1 write/sec limit');
      },
      async delete() {},
    };
    const env = createBaseTestEnv({
      GATEWAY_KV: kv as unknown as KVNamespace,
      DATABASE_URL: 'postgres://user:pass@localhost/wireseal',
    });
    const req = new Request('https://api.wireseal.dev/v1/models', {
      headers: { Authorization: 'Bearer wsl_live_concurrent_placeholder' },
    });
    const makeCtx = () =>
      ({
        env,
        req: { raw: req, header: (name: string) => req.headers.get(name) },
        get: () => ({ now: () => Date.parse('2026-12-26T20:00:00.000Z'), fetchImpl: fetch }),
        set: () => {},
        executionCtx: { waitUntil: (p: Promise<unknown>) => bgTasks.push(p) },
      }) as never;

    const results = await Promise.all([
      authenticateRequest(makeCtx()),
      authenticateRequest(makeCtx()),
      authenticateRequest(makeCtx()),
    ]);
    await Promise.all(bgTasks);

    expect(results.every((r) => r.ok)).toBe(true);
    expect(kvPutCalls).toHaveLength(1);
    expect(getFailedApiKeyKvWriteCountForTests()).toBe(1);
  });
});
