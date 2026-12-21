import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  generateEd25519KeyPair,
  generateReceiptId,
  InMemoryReceiptStore,
  MemoryReceiptStore,
  sha256Hex,
  signReceipt,
  tilePathFor,
  verifyReceipt,
  type ReceiptStore,
  type WiresealReceipt,
  type WiresealReceiptPayload,
} from '@wireseal/shared';
import { getTableName } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  apikey,
  createReceiptStore,
  D1_RECEIPTS_SCHEMA_SQL,
  D1ReceiptStore,
  isApiKeyZdrOnly,
  modelProbeRuns,
  modelQuarantineEvents,
  parseApiKeyMetadata,
  providerCredentials,
  R2ReceiptStore,
  serializeApiKeyMetadata,
  user,
  userProviderCredentials,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type D1ResultLike,
  type R2BucketLike,
  type R2ListOptionsLike,
  type R2ListResultLike,
  type R2ObjectBodyLike,
} from '../index.js';

const D1_SCHEMA_SQL = readFileSync(
  resolve(import.meta.dirname, '../d1-receipt-schema.sql'),
  'utf8',
);

/**
 * Executes the real src/d1-receipt-schema.sql in Node 24's built-in SQLite engine
 * behind the exact D1DatabaseLike structural interface.
 */
function createSqliteBackedD1(): D1DatabaseLike {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(D1_SCHEMA_SQL);

  function makePrepared(query: string, params: unknown[] = []): D1PreparedStatementLike {
    const sqlParams = (): SQLInputValue[] => params as SQLInputValue[];
    return {
      bind(...values: unknown[]) {
        return makePrepared(query, values);
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const stmt = sqlite.prepare(query);
        const row = stmt.get(...sqlParams()) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName !== undefined) {
          return (row[colName] ?? null) as T | null;
        }
        return row as T;
      },
      async run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
        const stmt = sqlite.prepare(query);
        const info = stmt.run(...sqlParams());
        return {
          success: true,
          meta: {
            changes: Number(info.changes),
            rows_written: Number(info.changes),
          },
        };
      },
      async all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
        const stmt = sqlite.prepare(query);
        const rows = stmt.all(...sqlParams()) as T[];
        return { success: true, results: rows };
      },
    };
  }

  return {
    prepare(query: string) {
      return makePrepared(query);
    },
    async batch<T = Record<string, unknown>>(
      statements: readonly D1PreparedStatementLike[],
    ): Promise<D1ResultLike<T>[]> {
      const results: D1ResultLike<T>[] = [];
      for (const stmt of statements) {
        results.push(await stmt.run<T>());
      }
      return results;
    },
  };
}

function createInMemoryR2(): R2BucketLike {
  const objects = new Map<string, Uint8Array>();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  return {
    async get(key: string): Promise<R2ObjectBodyLike | null> {
      const data = objects.get(key);
      if (!data) return null;
      const copy = new Uint8Array(data);
      return {
        key,
        async text() {
          return decoder.decode(copy);
        },
        async arrayBuffer() {
          return copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength);
        },
      };
    },
    async put(key: string, value: string | ArrayBuffer | ArrayBufferView): Promise<void> {
      if (typeof value === 'string') {
        objects.set(key, encoder.encode(value));
      } else if (value instanceof ArrayBuffer) {
        objects.set(key, new Uint8Array(value.slice(0)));
      } else {
        objects.set(
          key,
          new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)),
        );
      }
    },
    async delete(keys: string | string[]): Promise<void> {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) {
        objects.delete(key);
      }
    },
    async list(options: R2ListOptionsLike = {}): Promise<R2ListResultLike> {
      const prefix = options.prefix ?? '';
      const matched = [...objects.keys()]
        .filter((k) => k.startsWith(prefix))
        .sort()
        .map((key) => ({ key }));
      return { objects: matched, truncated: false };
    },
  };
}

async function makeSignedReceipt(
  overrides: Partial<WiresealReceiptPayload> = {},
): Promise<{
  receipt: WiresealReceipt;
  publicKey: CryptoKey;
}> {
  const keyPair = await generateEd25519KeyPair(true);
  const receipt = await signReceipt(
    {
      version: '1',
      receiptId: generateReceiptId(),
      issuedAt: new Date().toISOString(),
      keyId: 'wireseal-ed25519-test',
      modelRequested: 'wireseal/fast',
      modelServed: 'openai/gpt-oss-120b',
      upstreamProvider: 'groq',
      upstreamRequestId: 'groq-req-123',
      proofTier: 'T1-Audited',
      quotaSource: 'byok',
      stream: true,
      requestSha256: await sha256Hex('req-body'),
      responseSha256: await sha256Hex('res-body'),
      promptTokens: 10,
      completionTokens: 20,
      ttftMs: 85,
      latencyMs: 210,
      ...overrides,
    },
    keyPair.privateKey,
  );
  return { receipt, publicKey: keyPair.publicKey };
}

const DRIVERS: Array<{ name: string; create: () => ReceiptStore }> = [
  { name: 'InMemoryReceiptStore', create: () => new InMemoryReceiptStore() },
  { name: 'D1ReceiptStore (real SQLite + d1-receipt-schema.sql)', create: () => new D1ReceiptStore(createSqliteBackedD1()) },
  { name: 'R2ReceiptStore', create: () => new R2ReceiptStore(createInMemoryR2()) },
];

describe.each(DRIVERS)('ReceiptStore parity: $name', ({ create }) => {
  it('stores, retrieves, verifies, and expires receipts consistently', async () => {
    const store = create();
    const { receipt, publicKey } = await makeSignedReceipt();

    await store.putReceipt(receipt, 3600);
    const loaded = await store.getReceipt(receipt.receiptId);
    expect(loaded).toEqual(receipt);
    expect(await verifyReceipt(loaded!, publicKey)).toBe(true);

    // Non-existent receipt returns null
    expect(await store.getReceipt('rcpt_nonexistent000000000000')).toBeNull();

    // Delete expired receipts using a future cutoff
    const futureIso = new Date(Date.now() + 7200 * 1000).toISOString();
    const deleted = await store.deleteExpiredReceipts(futureIso);
    expect(deleted).toBe(1);
    expect(await store.getReceipt(receipt.receiptId)).toBeNull();
  });

  it('stores and retrieves binary C2SP Merkle tiles losslessly', async () => {
    const store = create();
    const path = tilePathFor(0, 0, 2);
    const bytes = new Uint8Array(64);
    for (let i = 0; i < 64; i++) bytes[i] = i;

    await store.putTile(path, bytes);
    const loaded = await store.getTile(path);
    expect(loaded).toBeInstanceOf(Uint8Array);
    expect(Array.from(loaded!)).toEqual(Array.from(bytes));

    expect(await store.getTile(tilePathFor(0, 99))).toBeNull();
  });

  it('persists and retrieves signed C2SP checkpoints by origin and latest', async () => {
    const store = create();
    expect(await store.getCheckpoint()).toBeNull();

    const cp1 = {
      origin: 'wireseal.dev/tlog/v1',
      treeSize: 1,
      rootHashBase64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      note: 'wireseal.dev/tlog/v1\n1\nAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=\n\n— sig\n',
      updatedAt: '2026-12-20T22:00:00.000Z',
    };
    await store.putCheckpoint(cp1);
    expect(await store.getCheckpoint('wireseal.dev/tlog/v1')).toEqual(cp1);
    expect(await store.getCheckpoint()).toEqual(cp1);

    const cp2 = {
      ...cp1,
      treeSize: 2,
      updatedAt: '2026-12-20T22:05:00.000Z',
    };
    await store.putCheckpoint(cp2);
    expect(await store.getCheckpoint()).toEqual(cp2);
  });

  it('appends 0-indexed Merkle log entries, increments tree size, and rejects duplicate receiptIds', async () => {
    const store = create();
    expect(await store.getTreeSize()).toBe(0);

    const first = await store.appendLogEntry({
      receiptId: 'rcpt_firstentry00000000000001',
      leafHashHex: 'a'.repeat(64),
      payloadJson: '{"model":"openai/gpt-oss-120b"}',
    });
    const second = await store.appendLogEntry({
      receiptId: 'rcpt_secondentry0000000000002',
      leafHashHex: 'b'.repeat(64),
      payloadJson: '{"model":"gemma-4-31b-it"}',
    });

    expect(first.merkleIndex).toBe(0);
    expect(second.merkleIndex).toBe(1);
    expect(await store.getTreeSize()).toBe(2);
    expect(await store.getLogEntry(0)).toEqual(first);
    expect(await store.getLogEntry(1)).toEqual(second);
    expect(await store.getLogEntry(2)).toBeNull();

    await expect(
      store.appendLogEntry({
        receiptId: 'rcpt_firstentry00000000000001',
        leafHashHex: 'c'.repeat(64),
        payloadJson: '{}',
      }),
    ).rejects.toThrow();
  });

  it('lists unmerklized receipts oldest-first, marks them merklized, and preserves Ed25519 validity', async () => {
    const store = create();
    const now = Date.now();
    const r1 = await makeSignedReceipt({ issuedAt: new Date(now - 30_000).toISOString() });
    const r2 = await makeSignedReceipt({ issuedAt: new Date(now - 20_000).toISOString() });
    const r3 = await makeSignedReceipt({ issuedAt: new Date(now - 10_000).toISOString() });

    // Insert out of chronological order to verify oldest-first sorting
    await store.putReceipt(r3.receipt, 3600);
    await store.putReceipt(r1.receipt, 3600);
    await store.putReceipt(r2.receipt, 3600);

    const firstTwo = await store.listUnmerklizedReceipts(2);
    expect(firstTwo.map((x) => x.receiptId)).toEqual([r1.receipt.receiptId, r2.receipt.receiptId]);
    expect(firstTwo.every((x) => x.merkleIndex === null && x.merkleRoot === null)).toBe(true);

    const rootHash = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
    await store.markReceiptsMerklized([
      { receiptId: r1.receipt.receiptId, merkleIndex: 0, merkleRoot: rootHash },
      { receiptId: r2.receipt.receiptId, merkleIndex: 1, merkleRoot: rootHash },
    ]);

    const remaining = await store.listUnmerklizedReceipts(10);
    expect(remaining.map((x) => x.receiptId)).toEqual([r3.receipt.receiptId]);

    const loaded1 = await store.getReceipt(r1.receipt.receiptId);
    expect(loaded1?.merkleIndex).toBe(0);
    expect(loaded1?.merkleRoot).toBe(rootHash);
    expect(await verifyReceipt(loaded1!, r1.publicKey)).toBe(true);
  });

  it('prunes expired/old receipts by cutoff ISO timestamp (7-day retention)', async () => {
    const store = create();
    const now = Date.now();
    const tenDaysAgo = new Date(now - 10 * 24 * 60 * 60 * 1000).toISOString();
    const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    const oneHourAgo = new Date(now - 60 * 60 * 1000).toISOString();

    const oldReceipt = await makeSignedReceipt({ issuedAt: tenDaysAgo });
    const freshReceipt = await makeSignedReceipt({ issuedAt: oneHourAgo });

    await store.putReceipt(oldReceipt.receipt, 30 * 24 * 60 * 60);
    await store.putReceipt(freshReceipt.receipt, 30 * 24 * 60 * 60);

    const pruned = await store.pruneExpiredReceipts(sevenDaysAgo);
    expect(pruned).toBe(1);
    expect(await store.getReceipt(oldReceipt.receipt.receiptId)).toBeNull();
    expect(await store.getReceipt(freshReceipt.receipt.receiptId)).toEqual(freshReceipt.receipt);
  });

  it('aggregates 24h passive model telemetry and extracts real incidents consistently', async () => {
    const store = create();
    const now = Date.now();
    const sinceIso = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const twoDaysAgo = new Date(now - 48 * 60 * 60 * 1000).toISOString();

    // Old receipt (outside 24h window) — must be excluded from 24h metrics
    const stale = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      issuedAt: twoDaysAgo,
      ttftMs: 9999,
      latencyMs: 12000,
      completionTokens: 10,
    });

    // Clean call #1: effective decode = 1200 - 200 = 1000ms -> 100 tok/s
    const clean1 = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      upstreamProvider: 'openrouter',
      upstreamOrigin: 'https://openrouter.ai',
      upstreamModelRequested: 'z-ai/glm-5.3:free',
      upstreamModelReturned: 'z-ai/glm-5.3:free',
      silentSwapDetected: false,
      toolCallSafety: 'schema-valid',
      issuedAt: new Date(now - 300_000).toISOString(),
      ttftMs: 200,
      latencyMs: 1200,
      completionTokens: 100,
    });

    // Silent swap + forged tool blocked call #2: effective decode = 600 - 100 = 500ms -> 200 tok/s
    const swapAndBlock = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      upstreamProvider: 'openrouter',
      upstreamOrigin: 'https://openrouter.ai',
      upstreamModelRequested: 'z-ai/glm-5.3:free',
      upstreamModelReturned: 'cheap/spoofed-7b',
      silentSwapDetected: true,
      toolCallSafety: 'blocked-undeclared',
      issuedAt: new Date(now - 120_000).toISOString(),
      ttftMs: 100,
      latencyMs: 600,
      completionTokens: 100,
    });

    // Malformed tool JSON call #3 on a second model
    const malformed = await makeSignedReceipt({
      modelServed: 'openai/gpt-oss-120b',
      upstreamProvider: 'groq',
      upstreamOrigin: 'https://api.groq.com',
      silentSwapDetected: false,
      toolCallSafety: 'malformed-json',
      issuedAt: new Date(now - 60_000).toISOString(),
      ttftMs: 50,
      latencyMs: 250,
      completionTokens: 80,
    });

    for (const item of [stale, clean1, swapAndBlock, malformed]) {
      await store.putReceipt(item.receipt, 7 * 24 * 60 * 60);
    }

    const metrics = await store.getPassiveMetrics24h(sinceIso);
    const glm = metrics['z-ai/glm-5.3:free'];
    expect(glm).toBeDefined();
    expect(glm!.observedCalls24h).toBe(2);
    expect(glm!.successCount24h).toBe(2);
    expect(glm!.p50TtftMs).toBe(150);
    expect(glm!.p50TokPerSec).toBe(150);
    expect(glm!.silentSwapCount24h).toBe(1);
    expect(glm!.modelMatchPct).toBe(50);
    expect(glm!.toolBlockCount24h).toBe(1);
    expect(glm!.toolSafetyPct).toBe(50);
    expect(glm!.lastObservedAt).toBe(swapAndBlock.receipt.issuedAt);

    const gptOss = metrics['openai/gpt-oss-120b'];
    expect(gptOss).toBeDefined();
    expect(gptOss!.observedCalls24h).toBe(1);
    expect(gptOss!.toolSafetyPct).toBe(0);
    expect(gptOss!.toolBlockCount24h).toBe(0);

    const incidents = await store.listIncidents(10);
    expect(incidents).toHaveLength(3);
    expect(incidents[0]?.type).toBe('malformed-tool-json');
    expect(incidents[0]?.receiptId).toBe(malformed.receipt.receiptId);
    expect(incidents.slice(1).map((i) => i.type).sort()).toEqual([
      'forged-tool-blocked',
      'silent-swap',
    ]);
    const swapIncident = incidents.find((i) => i.type === 'silent-swap');
    expect(swapIncident?.upstreamOrigin).toBe('https://openrouter.ai');
    expect(swapIncident?.upstreamModelReturned).toBe('cheap/spoofed-7b');

    const limited = await store.listIncidents(1);
    expect(limited).toHaveLength(1);
  });
});

describe('createReceiptStore factory and Drizzle Neon Postgres schema', () => {
  it('defaults to d1 driver, validates bindings, and dispatches r2/memory cleanly', () => {
    expect(() => createReceiptStore({})).toThrow(/RECEIPT_STORE_DRIVER=d1/);
    expect(() => createReceiptStore({ driver: 'r2' })).toThrow(/RECEIPT_STORE_DRIVER=r2/);
    expect(() => createReceiptStore({ driver: 'unknown' })).toThrow(/Unsupported/);

    expect(createReceiptStore({ d1: createSqliteBackedD1() })).toBeInstanceOf(D1ReceiptStore);
    expect(createReceiptStore({ driver: 'r2', r2: createInMemoryR2() })).toBeInstanceOf(
      R2ReceiptStore,
    );
    expect(createReceiptStore({ driver: 'memory' })).toBeInstanceOf(InMemoryReceiptStore);
  });

  it('defines canonical Cloud Neon Postgres tables, V3.0 multi-key vault columns, migration SQL, and D1 DDL parity', () => {
    expect(getTableName(user)).toBe('user');
    expect(getTableName(apikey)).toBe('apikey');
    expect(getTableName(userProviderCredentials)).toBe('user_provider_credentials');
    expect(providerCredentials).toBe(userProviderCredentials);
    expect(userProviderCredentials.keyLabel.default).toBe('primary');
    expect(userProviderCredentials.expiresAt.name).toBe('expires_at');
    expect(getTableName(modelProbeRuns)).toBe('model_probe_runs');
    expect(getTableName(modelQuarantineEvents)).toBe('model_quarantine_events');
    expect(apikey.prefix.default).toBe('wsl_live_');
    expect(MemoryReceiptStore).toBe(InMemoryReceiptStore);

    // Better Auth apikey.metadata ZDR helpers
    const serialized = serializeApiKeyMetadata({ zdrOnly: true });
    expect(parseApiKeyMetadata(serialized)).toEqual({ zdrOnly: true });
    expect(isApiKeyZdrOnly(serialized)).toBe(true);
    expect(isApiKeyZdrOnly(JSON.stringify({ zdrOnly: false }))).toBe(false);
    expect(isApiKeyZdrOnly(null)).toBe(false);
    expect(isApiKeyZdrOnly('not-json')).toBe(false);

    // D1_RECEIPTS_SCHEMA_SQL stays byte-identical to src/d1-receipt-schema.sql
    expect(D1_RECEIPTS_SCHEMA_SQL.trim()).toBe(D1_SCHEMA_SQL.trim());
    expect(D1_RECEIPTS_SCHEMA_SQL).toContain('idx_receipts_merkle_null');
    expect(D1_RECEIPTS_SCHEMA_SQL).toContain('idx_receipts_model_created');

    // Idempotent Postgres migration SQL exists with key_label, expires_at, and 3-col unique index
    const migrationSql = readFileSync(
      resolve(import.meta.dirname, '../../drizzle/0003_v30_multikey_and_expiry.sql'),
      'utf8',
    );
    expect(migrationSql).toContain('ADD COLUMN IF NOT EXISTS "key_label"');
    expect(migrationSql).toContain('ADD COLUMN IF NOT EXISTS "expires_at"');
    expect(migrationSql).toContain('("user_id", "provider", "key_label")');
  });
});
