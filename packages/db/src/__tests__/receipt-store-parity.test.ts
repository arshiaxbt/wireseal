// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  generateEd25519KeyPair,
  generateReceiptId,
  InMemoryReceiptStore,
  MemoryReceiptStore,
  QuotaSourceSchema,
  sha256Hex,
  signReceipt,
  tilePathFor,
  verifyReceipt,
  type ReceiptStore,
  type WiresealReceipt,
  type WiresealReceiptPayload,
} from '@wireseal/shared';
import { getTableName } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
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
  schema,
  serializeApiKeyMetadata,
  user,
  userProviderCredentials,
  userRoutingPresets,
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
function createSqliteBackedD1(): D1DatabaseLike & Required<Pick<D1DatabaseLike, 'batch'>> {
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
  const etags = new Map<string, string>();
  let version = 0;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  return {
    async get(key: string): Promise<R2ObjectBodyLike | null> {
      const data = objects.get(key);
      if (!data) return null;
      const copy = new Uint8Array(data);
      return {
        key,
        etag: etags.get(key)!,
        async text() {
          return decoder.decode(copy);
        },
        async arrayBuffer() {
          return copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength);
        },
      };
    },
    async put(key, value, options) {
      const condition = options?.onlyIf;
      if (condition?.etagDoesNotMatch === '*' && objects.has(key)) return null;
      if (condition?.etagMatches && etags.get(key) !== condition.etagMatches) return null;
      const etag = String(++version);
      etags.set(key, etag);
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
      return { etag };
    },
    async delete(keys: string | string[]): Promise<void> {
      const list = Array.isArray(keys) ? keys : [keys];
      if (list.length > 1000) throw new Error('R2 bulk delete limit exceeded');
      for (const key of list) {
        objects.delete(key);
        etags.delete(key);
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

it('attributes D1 incidents to the served provider, bounds swaps and skips sandbox before LIMIT', async () => {
  const store = new D1ReceiptStore(createSqliteBackedD1());
  const drivers = [store, new InMemoryReceiptStore(), new R2ReceiptStore(createInMemoryR2())];
  const now = Date.now();
  const at = (age: number) => new Date(now - age).toISOString();
  for (const overrides of [
    { upstreamProvider: 'wireseal-sandbox', issuedAt: at(90_000_000) },
    { upstreamProvider: 'groq', issuedAt: at(87_000_000), silentSwapDetected: true },
    { upstreamProvider: 'groq', issuedAt: at(4000) },
    { upstreamProvider: 'openrouter', issuedAt: at(3000), silentSwapDetected: true },
    { upstreamProvider: 'openrouter', issuedAt: at(2000), toolCallSafety: 'malformed-json' },
    { upstreamProvider: 'openrouter', issuedAt: at(-2000), silentSwapDetected: true },
  ] as const) {
    const { receipt } = await makeSignedReceipt(overrides);
    for (const driver of drivers) await driver.putReceipt(receipt);
  }
  expect((await store.listUnmerklizedReceipts(1))[0]?.receipt.upstreamProvider).toBe('groq');
  const metrics = await store.getRouteMetrics24h(at(86_400_000), at(0));
  expect(metrics).toHaveLength(2);
  expect(metrics.find(row => row.provider === 'groq')).toMatchObject({ observedCalls24h: 1, successCount24h: 1 });
  expect(metrics.find(row => row.provider === 'openrouter')).toMatchObject({
    observedCalls24h: 2, successCount24h: 0, silentSwapCount24h: 1,
  });
  for (const driver of drivers) {
    const rows = await driver.getRouteMetrics24h(at(86_400_000), at(0));
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(expect.arrayContaining(metrics.map(row => expect.objectContaining(row))));
    const incidents = await driver.listIncidents(1, at(86_400_000), { silentSwapsOnly: true, untilIso: at(0) });
    expect(incidents).toMatchObject([{ provider: 'openrouter', type: 'silent-swap', createdAt: at(3000) }]);
  }
});

const DRIVERS: Array<{ name: string; create: () => ReceiptStore }> = [
  { name: 'InMemoryReceiptStore', create: () => new InMemoryReceiptStore() },
  { name: 'D1ReceiptStore (real SQLite + d1-receipt-schema.sql)', create: () => new D1ReceiptStore(createSqliteBackedD1()) },
  { name: 'R2ReceiptStore', create: () => new R2ReceiptStore(createInMemoryR2()) },
];

describe.each(DRIVERS)('ReceiptStore parity: $name', ({ create }) => {
  it('reads the oldest outstanding production receipt without reconciling or claiming unpublished entries', async () => {
    const store = create();
    const now = Date.now();
    const at = (age: number) => new Date(now - age).toISOString();
    const { receipt: expired } = await makeSignedReceipt({ issuedAt: at(4000) });
    const { receipt: sandbox } = await makeSignedReceipt({ issuedAt: at(3000), upstreamProvider: 'wireseal-sandbox' });
    const { receipt: earlier } = await makeSignedReceipt({ issuedAt: at(2000) });
    const { receipt: later } = await makeSignedReceipt({ issuedAt: at(1000) });
    await store.putReceipt(expired, 1);
    await store.putReceipt(sandbox);
    await store.putReceipt(later);
    await store.putReceipt(earlier);
    const read = (size: number) => store.getOldestPendingAt!(size, now + 5000);
    expect(await read(0)).toBe(earlier.issuedAt);
    await store.appendLogEntry({ receiptId: earlier.receiptId, leafHashHex: await sha256Hex('leaf'), payloadJson: '{}' });
    expect(await read(0)).toBe(earlier.issuedAt);
    expect(await read(1)).toBe(later.issuedAt);
    expect((await store.getReceipt(earlier.receiptId))?.merkleIndex).toBeUndefined();
    await store.appendLogEntry({ receiptId: later.receiptId, leafHashHex: await sha256Hex('leaf 2'), payloadJson: '{}' });
    expect(await read(2)).toBeNull();
    expect(await read(3)).toBeUndefined();
  });

  it('keeps the oldest time when an appended entry follows another pending receipt', async () => {
    const store = create();
    const now = Date.now();
    const { receipt: old } = await makeSignedReceipt({ issuedAt: new Date(now - 3000).toISOString() });
    const { receipt: recent } = await makeSignedReceipt({ issuedAt: new Date(now - 1000).toISOString() });
    await store.putReceipt(recent);
    await store.appendLogEntry({ receiptId: recent.receiptId, leafHashHex: await sha256Hex('late'), payloadJson: '{}' });
    await store.putReceipt(old);
    expect(await store.getOldestPendingAt!(0, now)).toBe(old.issuedAt);
    expect(await store.getOldestPendingAt!(1, now)).toBe(old.issuedAt);
  });

  it.each(['expired', 'marked'])('does not hide a previously %s unpublished entry behind a newer pending receipt', async state => {
    const store = create();
    const now = Date.now();
    const { receipt: old } = await makeSignedReceipt({ issuedAt: new Date(now - 3_600_000).toISOString() });
    const { receipt: recent } = await makeSignedReceipt({ issuedAt: new Date(now - 1000).toISOString() });
    await store.putReceipt(old, state === 'expired' ? 1 : 60);
    await store.appendLogEntry({ receiptId: old.receiptId, leafHashHex: await sha256Hex('tail'), payloadJson: '{}' });
    if (state === 'marked') {
      // The public reader fetched the old checkpoint before the compactor updated the index.
      await store.markReceiptsMerklized([{ receiptId: old.receiptId, merkleIndex: 0, merkleRoot: 'root' }]);
    }
    await store.putReceipt(recent);
    expect(await store.getOldestPendingAt!(0, now + 5000)).toBeUndefined();
    expect(await store.getOldestPendingAt!(1, now + 5000)).toBe(recent.issuedAt);
  });

  it('excludes sandbox receipts before applying the pending limit and computing public telemetry', async () => {
    const store = create();
    const now = Date.now();
    const since = new Date(now - 60_000).toISOString();
    const { receipt: sandbox } = await makeSignedReceipt({
      upstreamProvider: 'wireseal-sandbox', issuedAt: since, modelServed: 'wireseal/sandbox-echo',
    });
    const { receipt: real } = await makeSignedReceipt({ issuedAt: new Date(now - 1000).toISOString() });
    await store.putReceipt(sandbox, 60);
    await store.putReceipt(real);
    expect(await store.getReceipt(sandbox.receiptId)).toEqual(sandbox);
    expect.soft((await store.listUnmerklizedReceipts(1)).map(r => r.receiptId)).toEqual([real.receiptId]);
    const summary = await store.getCompactionWindowSummary24h!(since);
    for (const metrics of [await store.getPassiveMetrics24h(since), await store.getHourlyMetrics24h!(since),
      summary.passiveByModel, summary.hourlyByModel, summary.latestByModel]) {
      expect.soft(Object.keys(metrics)).toEqual([real.modelServed]);
    }
    expect(await store.deleteExpiredReceipts(new Date(now + 100_000).toISOString())).toBe(1);
    expect(await store.getReceipt(sandbox.receiptId)).toBeNull();
  });

  it('uses inclusive instant bounds for incidents regardless of timestamp offsets', async () => {
    const store = create();
    const instant = Date.now() - 60_000;
    const iso = (delta: number) => new Date(instant + delta).toISOString();
    const plusTwo = iso(7_200_000).replace('Z', '+02:00');
    const minusTwo = iso(-7_200_000).replace('Z', '-02:00');
    const { receipt } = await makeSignedReceipt({ issuedAt: plusTwo, silentSwapDetected: true });
    await store.putReceipt(receipt);
    for (const [since, untilIso] of [[iso(0), iso(0)], [plusTwo, minusTwo]] as const) {
      expect(await store.listIncidents(1, since, { untilIso })).toMatchObject([{ receiptId: receipt.receiptId }]);
    }
    expect(await store.listIncidents(1, iso(-1000), { untilIso: iso(-1) })).toEqual([]);
  });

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

  it('#15: reconciles post-checkpoint receipts missing markReceiptsMerklized before returning pending batches', async () => {
    const store = create();
    const r1 = await makeSignedReceipt();
    const r2 = await makeSignedReceipt();
    await store.putReceipt(r1.receipt, 7 * 24 * 60 * 60);
    await store.putReceipt(r2.receipt, 7 * 24 * 60 * 60);

    const leafHex = await sha256Hex('entry-1');
    const rootB64 = Buffer.alloc(32, 7).toString('base64');
    await store.appendLogEntry({
      receiptId: r1.receipt.receiptId,
      leafHashHex: leafHex,
      payloadJson: '{"mock":1}',
      createdAt: r1.receipt.issuedAt,
    });
    await store.putCheckpoint({
      origin: 'wireseal.dev/transparency/v1',
      treeSize: 1,
      rootHashBase64: rootB64,
      note: 'checkpoint-note',
      updatedAt: new Date().toISOString(),
    });

    // Simulate crash before markReceiptsMerklized: r1 is in checkpointed log entry 0,
    // while r1.receipt still has null Merkle coordinates.
    const pending = await store.listUnmerklizedReceipts(10);
    expect(pending.map((x) => x.receiptId)).toEqual([r2.receipt.receiptId]);

    const reconciled = await store.getReceipt(r1.receipt.receiptId);
    expect(reconciled?.merkleIndex).toBe(0);
    expect(reconciled?.merkleRoot).toBe(rootB64);
  });

  it('prunes expired or merklized old receipts while preserving unlogged unexpired receipts', async () => {
    const store = create();
    const now = Date.now();
    const tenDaysAgo = new Date(now - 10 * 24 * 60 * 60 * 1000).toISOString();
    const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    const oneHourAgo = new Date(now - 60 * 60 * 1000).toISOString();

    const oldUnmerklized = await makeSignedReceipt({ issuedAt: tenDaysAgo });
    const oldMerklized = await makeSignedReceipt({ issuedAt: tenDaysAgo });
    const freshShortLived = await makeSignedReceipt({ issuedAt: oneHourAgo });
    const freshReceipt = await makeSignedReceipt({ issuedAt: oneHourAgo });

    await store.putReceipt(oldUnmerklized.receipt, 30 * 24 * 60 * 60);
    await store.putReceipt(oldMerklized.receipt, 30 * 24 * 60 * 60);
    const rootHash = await sha256Hex('merklized-old-root');
    await store.markReceiptsMerklized([
      { receiptId: oldMerklized.receipt.receiptId, merkleIndex: 0, merkleRoot: rootHash },
    ]);
    await store.putReceipt(freshShortLived.receipt, 1);
    await store.putReceipt(freshReceipt.receipt, 30 * 24 * 60 * 60);
    await new Promise((resolve) => setTimeout(resolve, 1100));

    const pruned = await store.pruneExpiredReceipts(sevenDaysAgo);
    expect(pruned).toBe(2);
    expect(await store.getReceipt(oldMerklized.receipt.receiptId)).toBeNull();
    expect(await store.getReceipt(freshShortLived.receipt.receiptId)).toBeNull();
    expect(await store.getReceipt(oldUnmerklized.receipt.receiptId)).toEqual(
      oldUnmerklized.receipt,
    );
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
    expect(glm!.successCount24h).toBe(1);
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
    expect(gptOss!.successCount24h).toBe(0);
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

  it('batch-loads receipts via getReceiptsByIds, batch-appends log entries, and batch-writes C2SP tiles', async () => {
    const store = create();
    const [r1, r2, r3] = await Promise.all([
      makeSignedReceipt({ modelServed: 'z-ai/glm-5.3:free' }),
      makeSignedReceipt({ modelServed: 'openai/gpt-oss-120b' }),
      makeSignedReceipt({ modelServed: 'google/gemma-4-31b-it:free' }),
    ]);

    await store.putReceipt(r1.receipt, 3600);
    await store.putReceipt(r2.receipt, 3600);
    // r3 is inserted with 1s TTL then expired via deleteExpiredReceipts
    await store.putReceipt(r3.receipt, 1);
    await store.deleteExpiredReceipts(new Date(Date.now() + 5_000).toISOString());

    const emptyMap = await store.getReceiptsByIds([]);
    expect(emptyMap.size).toBe(0);

    const fetched = await store.getReceiptsByIds([
      r1.receipt.receiptId,
      r2.receipt.receiptId,
      r1.receipt.receiptId, // duplicate ID
      r3.receipt.receiptId, // deleted/expired
      'rcpt_missing00000000000000000',
    ]);
    expect(fetched.size).toBe(2);
    expect(fetched.get(r1.receipt.receiptId)).toEqual(r1.receipt);
    expect(fetched.get(r2.receipt.receiptId)).toEqual(r2.receipt);
    expect(fetched.has(r3.receipt.receiptId)).toBe(false);

    // Seed 1 entry then batch-append 3 more entries
    const seed = await store.appendLogEntry({
      receiptId: 'rcpt_batch_seed_0000000000000',
      leafHashHex: '0'.repeat(64),
      payloadJson: '{"seed":true}',
      createdAt: '2026-12-20T22:00:00.000Z',
    });
    expect(seed.merkleIndex).toBe(0);

    const batchAppended = await store.appendLogEntriesBatch([
      {
        receiptId: 'rcpt_batch_item_0000000000001',
        leafHashHex: '1'.repeat(64),
        payloadJson: '{"i":1}',
        createdAt: '2026-12-20T22:01:00.000Z',
      },
      {
        receiptId: 'rcpt_batch_item_0000000000002',
        leafHashHex: '2'.repeat(64),
        payloadJson: '{"i":2}',
        createdAt: '2026-12-20T22:02:00.000Z',
      },
      {
        receiptId: 'rcpt_batch_item_0000000000003',
        leafHashHex: '3'.repeat(64),
        payloadJson: '{"i":3}',
        createdAt: '2026-12-20T22:03:00.000Z',
      },
    ]);
    expect(batchAppended.map((e) => [e.merkleIndex, e.receiptId])).toEqual([
      [1, 'rcpt_batch_item_0000000000001'],
      [2, 'rcpt_batch_item_0000000000002'],
      [3, 'rcpt_batch_item_0000000000003'],
    ]);
    expect(await store.getTreeSize()).toBe(4);
    expect(await store.getLogEntry(2)).toEqual(batchAppended[1]);

    // Reject duplicate receiptId within batch or already present in log
    await expect(
      store.appendLogEntriesBatch([
        {
          receiptId: 'rcpt_batch_item_0000000000001',
          leafHashHex: '4'.repeat(64),
          payloadJson: '{}',
          createdAt: '2026-12-20T22:04:00.000Z',
        },
      ]),
    ).rejects.toThrow();

    // Batch-write C2SP tiles (with overwrite dedupe)
    const t0 = tilePathFor(0, 0, 2);
    const t1 = tilePathFor(0, 1, 1);
    const dataA = new Uint8Array(32).fill(0xaa);
    const dataB = new Uint8Array(64).fill(0xbb);
    const dataC = new Uint8Array(32).fill(0xcc);
    await store.putTilesBatch([
      { tilePath: t0, tileData: dataA },
      { tilePath: t0, tileData: dataB },
      { tilePath: t1, tileData: dataC },
    ]);
    expect(Array.from((await store.getTile(t0))!)).toEqual(Array.from(dataB));
    expect(Array.from((await store.getTile(t1))!)).toEqual(Array.from(dataC));
  });

  it('aggregates 24h hourly metric buckets with exact p50 medians, okRate, sorting, and 24-bucket cap', async () => {
    const store = create();
    const now = Date.now();
    // Anchor on a clean UTC hour boundary inside the last 24h so bucketing is deterministic
    const anchorHourMs = Math.floor((now - 2 * 60 * 60 * 1000) / 3_600_000) * 3_600_000;
    const hourAStart = anchorHourMs - 2 * 3_600_000; // H-2
    const hourBStart = anchorHourMs; // H
    const sinceIso = new Date(hourAStart - 3_600_000).toISOString();

    const isoAt = (baseMs: number, offsetMinutes: number) =>
      new Date(baseMs + offsetMinutes * 60_000).toISOString();
    const expectedHourA = `${new Date(hourAStart).toISOString().slice(0, 13)}:00:00Z`;
    const expectedHourB = `${new Date(hourBStart).toISOString().slice(0, 13)}:00:00Z`;

    // Outside window — must be excluded
    const tooOld = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      issuedAt: new Date(hourAStart - 2 * 3_600_000).toISOString(),
      ttftMs: 9999,
      latencyMs: 12000,
      completionTokens: 10,
    });

    // Hour A (3 calls: 2 ok, 1 silent swap)
    // ttfts: [100, 200, 600] -> median 200
    // tok/s:
    //   c1: 100 / (1100 - 100) * 1000 = 100
    //   c2: 150 / (950 - 200) * 1000 = 200
    //   c3: 300 / (1600 - 600) * 1000 = 300 -> median 200
    const hA1 = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      issuedAt: isoAt(hourAStart, 5),
      ttftMs: 100,
      latencyMs: 1100,
      completionTokens: 100,
      silentSwapDetected: false,
    });
    const hA2 = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      issuedAt: isoAt(hourAStart, 20),
      ttftMs: 200,
      latencyMs: 950,
      completionTokens: 150,
      silentSwapDetected: false,
    });
    const hA3 = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      issuedAt: isoAt(hourAStart, 45),
      ttftMs: 600,
      latencyMs: 1600,
      completionTokens: 300,
      silentSwapDetected: true,
    });

    // Hour B (2 calls, even count -> average of middle two)
    // ttfts: [120, 180] -> median 150
    // tok/s: [80, 120] -> median 100
    const hB1 = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      issuedAt: isoAt(hourBStart, 10),
      ttftMs: 120,
      latencyMs: 1120,
      completionTokens: 80,
      silentSwapDetected: false,
    });
    const hB2 = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      issuedAt: isoAt(hourBStart, 30),
      ttftMs: 180,
      latencyMs: 1180,
      completionTokens: 120,
      silentSwapDetected: false,
    });

    // Second model with null ttft and 0 completion tokens -> null medians
    const otherModel = await makeSignedReceipt({
      modelServed: 'openai/gpt-oss-120b',
      issuedAt: isoAt(hourBStart, 15),
      ttftMs: null,
      latencyMs: 200,
      completionTokens: 0,
      silentSwapDetected: false,
    });

    for (const item of [tooOld, hB2, hA3, hA1, hB1, hA2, otherModel]) {
      await store.putReceipt(item.receipt, 7 * 24 * 60 * 60);
    }

    expect(typeof store.getHourlyMetrics24h).toBe('function');
    const hourly = await store.getHourlyMetrics24h!(sinceIso);

    expect(hourly['z-ai/glm-5.3:free']).toEqual([
      {
        hourUtc: expectedHourA,
        calls: 3,
        okCalls: 2,
        okRate: 0.6667,
        p50TtftMs: 200,
        p50TokPerSec: 200,
      },
      {
        hourUtc: expectedHourB,
        calls: 2,
        okCalls: 2,
        okRate: 1,
        p50TtftMs: 150,
        p50TokPerSec: 100,
      },
    ]);

    expect(hourly['openai/gpt-oss-120b']).toEqual([
      {
        hourUtc: expectedHourB,
        calls: 1,
        okCalls: 1,
        okRate: 1,
        p50TtftMs: null,
        p50TokPerSec: null,
      },
    ]);
  });

  it('computes consolidated single-pass getCompactionWindowSummary24h matching passive, hourly, and latest receipts', async () => {
    const store = create();
    const now = Date.now();
    const anchorHourMs = Math.floor((now - 2 * 60 * 60 * 1000) / 3_600_000) * 3_600_000;
    const hourAStart = anchorHourMs - 2 * 3_600_000;
    const hourBStart = anchorHourMs;
    const sinceIso = new Date(hourAStart - 3_600_000).toISOString();

    const isoAt = (baseMs: number, offsetMinutes: number) =>
      new Date(baseMs + offsetMinutes * 60_000).toISOString();

    const stale = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      issuedAt: new Date(hourAStart - 3 * 3_600_000).toISOString(),
      ttftMs: 9999,
      latencyMs: 12000,
      completionTokens: 10,
    });

    const glmOlder = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      upstreamProvider: 'openrouter',
      issuedAt: isoAt(hourAStart, 10),
      ttftMs: 200,
      latencyMs: 1200,
      completionTokens: 100,
      silentSwapDetected: false,
      toolCallSafety: 'schema-valid',
    });

    const glmNewest = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      upstreamProvider: 'openrouter',
      issuedAt: isoAt(hourBStart, 25),
      ttftMs: 100,
      latencyMs: 600,
      completionTokens: 100,
      silentSwapDetected: true,
      toolCallSafety: 'blocked-undeclared',
    });

    const gptOnly = await makeSignedReceipt({
      modelServed: 'openai/gpt-oss-120b',
      upstreamProvider: 'groq',
      issuedAt: isoAt(hourBStart, 15),
      ttftMs: null,
      latencyMs: 250,
      completionTokens: 0,
      silentSwapDetected: false,
      toolCallSafety: 'malformed-json',
    });

    // Insert out of order to ensure latestByModel tracks max issuedAt regardless of insert order
    for (const item of [stale, glmNewest, gptOnly, glmOlder]) {
      await store.putReceipt(item.receipt, 7 * 24 * 60 * 60);
    }

    expect(typeof store.getCompactionWindowSummary24h).toBe('function');
    const [summary, passiveSeparate, hourlySeparate] = await Promise.all([
      store.getCompactionWindowSummary24h!(sinceIso),
      store.getPassiveMetrics24h(sinceIso),
      store.getHourlyMetrics24h!(sinceIso),
    ]);

    expect(summary.passiveByModel).toEqual(passiveSeparate);
    expect(summary.hourlyByModel).toEqual(hourlySeparate);
    expect(summary.latestByModel).toEqual({
      'z-ai/glm-5.3:free': {
        receiptId: glmNewest.receipt.receiptId,
        issuedAt: glmNewest.receipt.issuedAt,
      },
      'openai/gpt-oss-120b': {
        receiptId: gptOnly.receipt.receiptId,
        issuedAt: gptOnly.receipt.issuedAt,
      },
    });
  });

  it('preserves historical oauth-pollinations and retired-provider receipts losslessly for eternal cryptographic verification', async () => {
    const store = create();
    const { receipt, publicKey } = await makeSignedReceipt({
      modelRequested: 'openai/gpt-6.2-astra',
      modelServed: 'openai/gpt-6.2-astra',
      upstreamProvider: 'pollinations-byop',
      upstreamOrigin: 'https://gen.pollinations.ai',
      quotaSource: 'oauth-pollinations',
    });

    await store.putReceipt(receipt, 3600);
    const loaded = await store.getReceipt(receipt.receiptId);
    expect(loaded).toEqual(receipt);
    expect(loaded?.quotaSource).toBe('oauth-pollinations');
    expect(loaded?.upstreamProvider).toBe('pollinations-byop');
    expect(await verifyReceipt(loaded!, publicKey)).toBe(true);

    const rootHash = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
    await store.markReceiptsMerklized([
      { receiptId: receipt.receiptId, merkleIndex: 0, merkleRoot: rootHash },
    ]);
    const merklized = await store.getReceipt(receipt.receiptId);
    expect(merklized?.merkleIndex).toBe(0);
    expect(merklized?.merkleRoot).toBe(rootHash);
    expect(await verifyReceipt(merklized!, publicKey)).toBe(true);
  });

  it('persists, retrieves, and verifies all 11 V4.1 QuotaSource values and upstream-logs-no-train receipts losslessly', async () => {
    const store = create();
    const allSources = QuotaSourceSchema.options;
    expect(allSources).toHaveLength(11);

    for (const quotaSource of allSources) {
      const { receipt, publicKey } = await makeSignedReceipt({
        modelRequested: 'openai/gpt-6.2-sol',
        modelServed: 'openai/gpt-6.2-sol',
        upstreamProvider: quotaSource === 'zero-signup-cloud' ? 'aihorde' : 'coarena',
        upstreamOrigin:
          quotaSource === 'zero-signup-cloud' ? 'https://oai.aihorde.net' : 'https://coarena.ai',
        quotaSource,
        zdrEnforced: false,
        privacyPolicy: 'upstream-logs-no-train',
      });

      await store.putReceipt(receipt, 3600);
      const loaded = await store.getReceipt(receipt.receiptId);
      expect(loaded).toEqual(receipt);
      expect(loaded?.quotaSource).toBe(quotaSource);
      expect(loaded?.privacyPolicy).toBe('upstream-logs-no-train');
      expect(await verifyReceipt(loaded!, publicKey)).toBe(true);
    }
  });
});

describe('Persistent receipt store reliability', () => {
  const checkpoint = {
    origin: 'wireseal.dev/tlog/v1',
    treeSize: 10,
    rootHashBase64: 'root-A',
    note: 'signed note',
    updatedAt: '2026-12-20T22:00:00.000Z',
  };

  it.each([
    ['memory', () => new InMemoryReceiptStore()],
    ['D1', () => new D1ReceiptStore(createSqliteBackedD1())],
    ['R2', () => new R2ReceiptStore(createInMemoryR2())],
  ] as const)(
    '%s rejects checkpoint rollbacks and conflicting roots, allowing retries and growth',
    async (_, create) => {
      const store = create();
      await store.putCheckpoint(checkpoint);
      await expect(store.putCheckpoint({ ...checkpoint, treeSize: 9 })).rejects.toThrow(
        /rollback/i,
      );
      await expect(
        store.putCheckpoint({ ...checkpoint, rootHashBase64: 'root-B' }),
      ).rejects.toThrow(/conflict/i);
      await store.putCheckpoint({ ...checkpoint, note: 'retry' });
      expect(await store.getCheckpoint(checkpoint.origin)).toEqual(checkpoint);
      expect(await store.getCheckpoint()).toEqual(checkpoint);

      const next = { ...checkpoint, treeSize: 11, rootHashBase64: 'root-B' };
      await store.putCheckpoint(next);
      expect(await store.getCheckpoint(checkpoint.origin)).toEqual(next);
      expect(await store.getCheckpoint()).toEqual(next);
    },
  );

  it.each([false, true])(
    'R2 allows only one concurrent root (existing checkpoint = %s)',
    async (existing) => {
      const bucket = createInMemoryR2();
      const store = new R2ReceiptStore(bucket);
      if (existing) await store.putCheckpoint({ ...checkpoint, treeSize: 9 });
      const results = await Promise.allSettled([
        store.putCheckpoint(checkpoint),
        new R2ReceiptStore(bucket).putCheckpoint({ ...checkpoint, rootHashBase64: 'root-B' }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await store.getCheckpoint()).toEqual(await store.getCheckpoint(checkpoint.origin));
    },
  );

  it('preserves both same-origin ordering and the shared R2 head across an origin handover', async () => {
    const store = new R2ReceiptStore(createInMemoryR2());
    const partial = { ...checkpoint, origin: 'new-log', treeSize: 5, rootHashBase64: 'earlier-root' };
    await store.putCheckpoint(checkpoint);
    await store.putCheckpoint(partial);
    expect(await store.getCheckpointForCompaction(partial.origin)).toEqual(partial);
    expect(await store.getCheckpoint()).toEqual(checkpoint);
    await expect(store.putCheckpoint({ ...partial, treeSize: 4 })).rejects.toThrow(/rollback/i);
    await expect(store.putCheckpoint({ ...partial, treeSize: checkpoint.treeSize })).rejects.toThrow(/conflict/i);
    expect(await store.getCheckpoint(partial.origin)).toEqual(partial);
    const complete = { ...partial, treeSize: 11, rootHashBase64: 'root-B' };
    await store.putCheckpoint(complete);
    expect(await store.getCheckpoint()).toEqual(complete);
    expect(await store.getCheckpoint(checkpoint.origin)).toEqual(checkpoint);
  });

  it('uses a single indexed D1 read without materializing receipt bodies', async () => {
    const db = createSqliteBackedD1();
    const statements: string[] = [];
    const store = new D1ReceiptStore({ prepare(sql) {
      statements.push(sql);
      return db.prepare(sql);
    } });
    expect(await store.getOldestPendingAt(0, Date.now())).toBeNull();
    expect(statements).toHaveLength(1);
    expect(statements[0]).not.toMatch(/receipt_json|DELETE|UPDATE|INSERT/i);
    const plan = await db.prepare('EXPLAIN QUERY PLAN ' + statements[0])
      .bind(new Date().toISOString(), 0).all<{ detail: string }>();
    expect(plan.results?.some(row => row.detail.includes('idx_receipts_merkle_null'))).toBe(true);
    expect(plan.results?.some(row => /SEARCH te USING INTEGER PRIMARY KEY .rowid>.*rowid</.test(row.detail))).toBe(true);
    expect(plan.results?.some(row => row.detail.includes('USE TEMP B-TREE'))).toBe(false);
  });

  it('never backfills an incomplete R2 index or reads an unbounded manifest for public freshness', async () => {
    const bucket = createInMemoryR2();
    const store = new R2ReceiptStore(bucket);
    const pending = () => store.getOldestPendingAt(0, Date.now());
    expect(await pending()).toBeUndefined();
    expect((await bucket.list()).objects).toEqual([]);
    const { receipt } = await makeSignedReceipt();
    await store.putReceipt(receipt);
    expect(await pending()).toBe(receipt.issuedAt);
    await bucket.put('meta/receipt-index-v1/unfinished/version', '');
    expect(await pending()).toBeUndefined();
    expect(await bucket.get('meta/receipt-index-v1/unfinished/version')).toBeTruthy();
    await bucket.delete('meta/receipt-index-v1/unfinished/version');
    await bucket.put('meta/tree-state.json', ' '.repeat(1024 * 1024));
    expect(await store.getOldestPendingAt(1, Date.now())).toBeUndefined();
  });

  it('does not report an empty queue when an uncheckpointed R2 tail has lost its receipt', async () => {
    const store = new R2ReceiptStore(createInMemoryR2());
    const { receipt } = await makeSignedReceipt();
    await store.putReceipt(receipt, 1);
    await store.appendLogEntry({ receiptId: receipt.receiptId, leafHashHex: await sha256Hex('tail'), payloadJson: '{}' });
    expect(await store.getOldestPendingAt(0, Date.now() + 5000)).toBeUndefined();
  });

  it('R2 retries a failed latest write without replacing the accepted checkpoint', async () => {
    const bucket = createInMemoryR2();
    const store = new R2ReceiptStore(bucket);
    const put = bucket.put.bind(bucket);
    vi.spyOn(bucket, 'put').mockImplementationOnce(put).mockRejectedValueOnce(new Error('offline'));
    await expect(store.putCheckpoint(checkpoint)).rejects.toThrow('offline');
    expect(await store.getCheckpoint(checkpoint.origin)).toEqual(checkpoint);
    expect(await store.getCheckpoint()).toBeNull();
    await store.putCheckpoint({ ...checkpoint, note: 'retry' });
    expect(await store.getCheckpoint()).toEqual(checkpoint);
  });

  it('R2 rejects a delayed latest write after another publisher advances the checkpoint', async () => {
    const bucket = createInMemoryR2();
    const store = new R2ReceiptStore(bucket);
    await store.putCheckpoint({ ...checkpoint, treeSize: 9 });
    const next = { ...checkpoint, treeSize: 11, rootHashBase64: 'root-B' };
    const put = bucket.put.bind(bucket);
    vi.spyOn(bucket, 'put')
      .mockImplementationOnce(put)
      .mockImplementationOnce(async (...args) => {
        await new R2ReceiptStore(bucket).putCheckpoint(next);
        return put(...args);
      });

    await expect(store.putCheckpoint(checkpoint)).rejects.toThrow(/rollback/i);
    expect(await store.getCheckpoint()).toEqual(next);
    expect(await store.getCheckpoint(checkpoint.origin)).toEqual(next);
  });

  it.each(['rejected', 'missing', 'single'])('does not acknowledge %s D1 writes', async mode => {
    const db = createSqliteBackedD1();
    const store = new D1ReceiptStore(mode === 'single' ? {
      prepare(query) {
        const failed: D1PreparedStatementLike = {
          ...db.prepare(query),
          bind() { return this; },
          async run() { return { success: false }; },
        };
        return failed;
      },
    } : {
      ...db,
      async batch() { return mode === 'missing' ? [] : [{ success: false }]; },
    });
    const row = { receiptId: 'failed', leafHashHex: 'a'.repeat(64), payloadJson: '{}' };
    const tile = { tilePath: tilePathFor(0, 0, 1), tileData: new Uint8Array(32) };
    const mark = { receiptId: row.receiptId, merkleIndex: 0, merkleRoot: 'root' };
    await expect(store.appendLogEntriesBatch([row])).rejects.toThrow(/D1/);
    expect(await store.getTreeSize()).toBe(0);
    await expect(store.markReceiptsMerklized([mark])).rejects.toThrow(/D1/);
    await expect(store.putTilesBatch([tile])).rejects.toThrow(/D1/);
    expect(await store.getTile(tile.tilePath)).toBeNull();
    if (mode === 'single') {
      await expect(store.putTile(tile.tilePath, tile.tileData)).rejects.toThrow(/D1/);
      await expect(store.putReceipt((await makeSignedReceipt()).receipt)).rejects.toThrow(/D1/);
      await expect(store.deleteExpiredReceipts()).rejects.toThrow(/D1/);
      await expect(store.pruneExpiredReceipts(new Date().toISOString())).rejects.toThrow(/D1/);
    }
  });

  it('distinguishes a failed D1 read from empty pending, log or incident results', async () => {
    const db = createSqliteBackedD1();
    const store = new D1ReceiptStore({
      prepare(query) {
        const failed: D1PreparedStatementLike = {
          ...db.prepare(query),
          bind() { return this; },
          async all() { return { success: false }; },
        };
        return failed;
      },
    });
    await expect(store.listUnmerklizedReceipts(1)).rejects.toThrow(/D1/);
    await expect(store.getLogEntriesRange(0, 1)).rejects.toThrow(/D1/);
    await expect(store.listIncidents(1)).rejects.toThrow(/D1/);
  });

  it('D1 preserves committed indices when another writer takes the first index of chunk two', async () => {
    const db = createSqliteBackedD1();
    const store = new D1ReceiptStore(db);
    const entries = Array.from({ length: 205 }, (_, i) => ({
      receiptId: `rcpt_batch_${i}`,
      leafHashHex: 'a'.repeat(64),
      payloadJson: '{}',
    }));
    const batch = db.batch.bind(db);
    const spy = vi
      .spyOn(db, 'batch')
      .mockImplementationOnce(batch)
      .mockImplementationOnce(async (statements) => {
        await store.appendLogEntry({ ...entries[0]!, receiptId: 'other' });
        return batch(statements);
      });

    const result = await store.appendLogEntriesBatch(entries);
    expect(spy.mock.calls.map(([chunk]) => chunk.length)).toEqual([100, 100, 100, 5]);
    expect(result.map((entry) => entry.receiptId)).toEqual(entries.map((entry) => entry.receiptId));
    expect(result.map((entry) => entry.merkleIndex)).toEqual(
      entries.map((_, i) => (i < 100 ? i : i + 1)),
    );
    expect(await store.getLogEntry(100)).toMatchObject({ receiptId: 'other' });
    expect(await store.getTreeSize()).toBe(206);
  });

  it('D1 preserves committed rows when the binding only supports single statements', async () => {
    const db = createSqliteBackedD1();
    const store = new D1ReceiptStore({ prepare: db.prepare });
    const entry = { receiptId: 'first', leafHashHex: 'a'.repeat(64), payloadJson: '{}' };
    // Take index 1 immediately after the first commit, independent of promise scheduling.
    await db
      .prepare(
        `CREATE TRIGGER interleave AFTER INSERT ON tlog_entries
      WHEN NEW.merkle_index = 0 BEGIN
        INSERT INTO tlog_entries VALUES (1, 'other', NEW.leaf_hash_hex, '{}', NEW.created_at);
      END`,
      )
      .run();
    const result = await store.appendLogEntriesBatch([entry, { ...entry, receiptId: 'last' }]);
    expect(await store.getLogEntry(1)).toMatchObject({ receiptId: 'other' });
    expect(result.map((row) => row.merkleIndex)).toEqual([0, 2]);
  });

  const expired = JSON.stringify({ receipt: {}, expiresAt: '2000-01-01T00:00:00.000Z' });
  it.each(['deleteExpiredReceipts', 'pruneExpiredReceipts'] as const)(
    'R2 %s only deletes expired keys in bounded batches',
    async (method) => {
      const bucket = createInMemoryR2();
      const store = new R2ReceiptStore(bucket);
      for (let i = 0; i < 2001; i++) await bucket.put(`receipts/${i}.json`, expired);
      await bucket.put(
        'receipts/live.json',
        JSON.stringify({ receipt: {}, expiresAt: '2999-01-01T00:00:00.000Z' }),
      );
      const spy = vi.spyOn(bucket, 'delete');
      const now = new Date().toISOString();
      expect(await store[method](now)).toBe(2001);
      expect(await store[method](now)).toBe(0);
      expect(spy.mock.calls.map(([keys]) => keys.length)).toEqual([1000, 1000, 1]);
      expect((await bucket.list()).objects).toEqual([{ key: 'receipts/live.json' }]);
    },
  );

  it('R2 surfaces a failed delete batch and only retries remaining keys', async () => {
    const bucket = createInMemoryR2();
    const store = new R2ReceiptStore(bucket);
    for (let i = 0; i < 1001; i++) await bucket.put(`receipts/${i}.json`, expired);
    const remove = bucket.delete.bind(bucket);
    vi.spyOn(bucket, 'delete')
      .mockImplementationOnce(remove)
      .mockRejectedValueOnce(new Error('offline'));
    await expect(store.deleteExpiredReceipts()).rejects.toThrow('offline');
    expect(await store.deleteExpiredReceipts()).toBe(1);
  });
});

describe('D1ReceiptStore V3.1 SQL-side metrics & batch performance guarantees', () => {
  it('queries only lightweight columns (never receipt_json) in getPassiveMetrics24h with exact InMemoryReceiptStore parity', async () => {
    const d1 = createSqliteBackedD1();
    const prepareSpy = vi.spyOn(d1, 'prepare');
    const d1Store = new D1ReceiptStore(d1);
    const memStore = new InMemoryReceiptStore();

    const now = Date.now();
    const sinceIso = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const fixtures = await Promise.all([
      makeSignedReceipt({
        modelServed: 'z-ai/glm-5.3:free',
        issuedAt: new Date(now - 60_000).toISOString(),
        ttftMs: 120,
        latencyMs: 620,
        completionTokens: 100,
        silentSwapDetected: false,
        toolCallSafety: 'schema-valid',
      }),
      makeSignedReceipt({
        modelServed: 'z-ai/glm-5.3:free',
        issuedAt: new Date(now - 30_000).toISOString(),
        ttftMs: null,
        latencyMs: 500,
        completionTokens: 50,
        silentSwapDetected: true,
        toolCallSafety: 'blocked-undeclared',
      }),
      makeSignedReceipt({
        modelServed: 'openai/gpt-oss-120b',
        issuedAt: new Date(now - 10_000).toISOString(),
        ttftMs: 40,
        latencyMs: 240,
        completionTokens: 100,
        toolCallSafety: 'no-tools',
      }),
    ]);

    for (const f of fixtures) {
      await d1Store.putReceipt(f.receipt, 3600);
      await memStore.putReceipt(f.receipt, 3600);
    }

    prepareSpy.mockClear();
    const [d1Metrics, memMetrics] = await Promise.all([
      d1Store.getPassiveMetrics24h(sinceIso),
      memStore.getPassiveMetrics24h(sinceIso),
    ]);

    expect(d1Metrics).toEqual(memMetrics);
    expect(prepareSpy).toHaveBeenCalledTimes(1);
    const sql = prepareSpy.mock.calls[0]?.[0] ?? '';
    expect(sql).not.toContain('receipt_json');
    expect(sql).toContain('model_served');
    expect(sql).toContain('ttft_ms');
    expect(sql).toContain('silent_swap_detected');
    expect(sql).toContain('tool_call_safety');
  });

  it('queries only lightweight columns (never receipt_json) in getHourlyMetrics24h and caps at 24 most recent UTC hours', async () => {
    const d1 = createSqliteBackedD1();
    const prepareSpy = vi.spyOn(d1, 'prepare');
    const d1Store = new D1ReceiptStore(d1);
    const memStore = new InMemoryReceiptStore();

    // Seed 26 distinct UTC hours -> must cap to the 24 most recent sorted UTC hours
    const baseHourMs = Math.floor((Date.now() - 26 * 3_600_000) / 3_600_000) * 3_600_000;
    const sinceIso = new Date(baseHourMs - 60_000).toISOString();
    for (let h = 0; h < 26; h++) {
      const issuedAt = new Date(baseHourMs + h * 3_600_000 + 60_000).toISOString();
      const { receipt } = await makeSignedReceipt({
        modelServed: 'z-ai/glm-5.3:free',
        issuedAt,
        ttftMs: 100 + h,
        latencyMs: 1100 + h,
        completionTokens: 100,
      });
      await d1Store.putReceipt(receipt, 7 * 24 * 60 * 60);
      await memStore.putReceipt(receipt, 7 * 24 * 60 * 60);
    }

    prepareSpy.mockClear();
    const [d1Hourly, memHourly] = await Promise.all([
      d1Store.getHourlyMetrics24h(sinceIso),
      memStore.getHourlyMetrics24h(sinceIso),
    ]);

    expect(d1Hourly).toEqual(memHourly);
    expect(d1Hourly['z-ai/glm-5.3:free']).toHaveLength(24);
    expect(d1Hourly['z-ai/glm-5.3:free']?.[0]?.p50TtftMs).toBe(102);
    expect(d1Hourly['z-ai/glm-5.3:free']?.[23]?.p50TtftMs).toBe(125);

    expect(prepareSpy).toHaveBeenCalledTimes(1);
    const sql = prepareSpy.mock.calls[0]?.[0] ?? '';
    expect(sql).not.toContain('receipt_json');
    expect(sql).toContain("strftime('%Y-%m-%dT%H:00:00Z', issued_at)");
    expect(sql).toContain('silent_swap_detected');
  });

  it('normalizes non-Z timezone offsets and millisecond boundaries to UTC in getHourlyMetrics24h with exact InMemoryReceiptStore parity', async () => {
    const d1 = createSqliteBackedD1();
    const d1Store = new D1ReceiptStore(d1);
    const memStore = new InMemoryReceiptStore();

    // Anchor to a clean UTC hour inside the last 24h
    const anchorUtcMs = Math.floor((Date.now() - 3 * 3_600_000) / 3_600_000) * 3_600_000;
    const anchorDate = new Date(anchorUtcMs);
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const formatWithOffset = (utcMs: number, offsetHours: number, msPart: string): string => {
      const local = new Date(utcMs + offsetHours * 3_600_000);
      const sign = offsetHours >= 0 ? '+' : '-';
      const absOff = pad2(Math.abs(offsetHours));
      return `${local.getUTCFullYear()}-${pad2(local.getUTCMonth() + 1)}-${pad2(local.getUTCDate())}T${pad2(local.getUTCHours())}:${pad2(local.getUTCMinutes())}:${pad2(local.getUTCSeconds())}.${msPart}${sign}${absOff}:00`;
    };

    // sinceIso with +02:00 offset & .500ms boundary -> equals anchorUtcMs + 15m + 500ms UTC
    const sinceUtcMs = anchorUtcMs + 15 * 60_000 + 500;
    const sinceWithOffset = formatWithOffset(sinceUtcMs, 2, '500');

    // 1. Just BEFORE sinceIso by 100ms (.400ms), encoded with +02:00 -> MUST be excluded!
    const excludedBeforeBoundary = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      issuedAt: formatWithOffset(sinceUtcMs - 100, 2, '400'),
      ttftMs: 999,
      latencyMs: 1999,
      completionTokens: 50,
    });

    // 2. Inside anchor UTC hour (encoded with +02:00 so local hour is +2 ahead!) -> MUST bucket into anchor UTC hour!
    const includedPlus2 = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      issuedAt: formatWithOffset(anchorUtcMs + 20 * 60_000 + 250, 2, '250'),
      ttftMs: 100,
      latencyMs: 1100,
      completionTokens: 100,
    });

    // 3. Same anchor UTC hour (encoded with -05:00 so local hour is -5 behind!) -> MUST bucket into SAME anchor UTC hour!
    const includedMinus5 = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      issuedAt: formatWithOffset(anchorUtcMs + 40 * 60_000 + 750, -5, '750'),
      ttftMs: 300,
      latencyMs: 1300,
      completionTokens: 200,
    });

    for (const item of [excludedBeforeBoundary, includedPlus2, includedMinus5]) {
      await d1Store.putReceipt(item.receipt, 7 * 24 * 60 * 60);
      await memStore.putReceipt(item.receipt, 7 * 24 * 60 * 60);
    }

    const [d1Hourly, memHourly] = await Promise.all([
      d1Store.getHourlyMetrics24h(sinceWithOffset),
      memStore.getHourlyMetrics24h(sinceWithOffset),
    ]);

    const expectedHourUtc = `${anchorDate.toISOString().slice(0, 13)}:00:00Z`;
    expect(d1Hourly).toEqual(memHourly);
    expect(d1Hourly['z-ai/glm-5.3:free']).toEqual([
      {
        hourUtc: expectedHourUtc,
        calls: 2,
        okCalls: 2,
        okRate: 1,
        p50TtftMs: 200,
        p50TokPerSec: 150,
      },
    ]);
  });

  it('executes ONE single scalar-only SQL query in D1 getCompactionWindowSummary24h matching passive, hourly (24-cap), and latest receipts with InMemory & R2 parity', async () => {
    const d1 = createSqliteBackedD1();
    const prepareSpy = vi.spyOn(d1, 'prepare');
    const d1Store = new D1ReceiptStore(d1);
    const memStore = new InMemoryReceiptStore();
    const r2Store = new R2ReceiptStore(createInMemoryR2());

    // Seed 26 distinct UTC hours for model A + 2 receipts for model B + 1 stale outside window
    const baseHourMs = Math.floor((Date.now() - 26 * 3_600_000) / 3_600_000) * 3_600_000;
    const sinceIso = new Date(baseHourMs - 60_000).toISOString();

    const stale = await makeSignedReceipt({
      modelServed: 'z-ai/glm-5.3:free',
      issuedAt: new Date(baseHourMs - 2 * 3_600_000).toISOString(),
      ttftMs: 9999,
      latencyMs: 12000,
      completionTokens: 10,
    });
    for (const s of [d1Store, memStore, r2Store]) {
      await s.putReceipt(stale.receipt, 7 * 24 * 60 * 60);
    }

    let newestGlm: WiresealReceipt | null = null;
    for (let h = 0; h < 26; h++) {
      const issuedAt = new Date(baseHourMs + h * 3_600_000 + 60_000).toISOString();
      const { receipt } = await makeSignedReceipt({
        modelServed: 'z-ai/glm-5.3:free',
        upstreamProvider: 'openrouter',
        issuedAt,
        ttftMs: 100 + h,
        latencyMs: 1100 + h,
        completionTokens: 100,
        silentSwapDetected: h % 10 === 0,
        toolCallSafety:
          h % 3 === 0 ? 'schema-valid' : h % 3 === 1 ? 'blocked-undeclared' : 'malformed-json',
      });
      newestGlm = receipt;
      for (const s of [d1Store, memStore, r2Store]) {
        await s.putReceipt(receipt, 7 * 24 * 60 * 60);
      }
    }

    const gpt1 = await makeSignedReceipt({
      modelServed: 'openai/gpt-oss-120b',
      upstreamProvider: 'groq',
      issuedAt: new Date(baseHourMs + 5 * 3_600_000).toISOString(),
      ttftMs: 50,
      latencyMs: 250,
      completionTokens: 40,
      toolCallSafety: 'schema-valid',
    });
    const gpt2 = await makeSignedReceipt({
      modelServed: 'openai/gpt-oss-120b',
      upstreamProvider: 'groq',
      issuedAt: new Date(baseHourMs + 20 * 3_600_000).toISOString(),
      ttftMs: null,
      latencyMs: 300,
      completionTokens: 60,
      toolCallSafety: 'no-tools',
    });
    for (const r of [gpt2.receipt, gpt1.receipt]) {
      for (const s of [d1Store, memStore, r2Store]) {
        await s.putReceipt(r, 7 * 24 * 60 * 60);
      }
    }

    // Verify D1 executes strictly ONE prepared query without reading receipt_json
    prepareSpy.mockClear();
    const d1Summary = await d1Store.getCompactionWindowSummary24h(sinceIso);
    expect(prepareSpy).toHaveBeenCalledTimes(1);
    const sql = prepareSpy.mock.calls[0]?.[0] ?? '';
    expect(sql).not.toContain('receipt_json');
    expect(sql).toContain('receipt_id');
    expect(sql).toContain('GROUP BY model_id, provider, hour_utc');
    expect(sql).toContain("strftime('%Y-%m-%dT%H:00:00Z', issued_at) AS hour_utc");
    expect(sql).toContain('tok_per_sec');
    expect(sql).toContain('silent_swap_detected');

    // Verify 100% numerical equality against calling D1's separate queries AND against InMemory/R2
    const [d1Passive, d1Hourly, memSummary, r2Summary] = await Promise.all([
      d1Store.getPassiveMetrics24h(sinceIso),
      d1Store.getHourlyMetrics24h(sinceIso),
      memStore.getCompactionWindowSummary24h(sinceIso),
      r2Store.getCompactionWindowSummary24h(sinceIso),
    ]);

    expect(d1Summary.passiveByModel).toEqual(d1Passive);
    expect(d1Summary.hourlyByModel).toEqual(d1Hourly);
    expect(d1Summary.hourlyByModel['z-ai/glm-5.3:free']).toHaveLength(24);
    expect(d1Summary.latestByModel).toEqual({
      'z-ai/glm-5.3:free': {
        receiptId: newestGlm!.receiptId,
        issuedAt: newestGlm!.issuedAt,
      },
      'openai/gpt-oss-120b': {
        receiptId: gpt2.receipt.receiptId,
        issuedAt: gpt2.receipt.issuedAt,
      },
    });
    expect(d1Summary).toEqual(memSummary);
    expect(d1Summary).toEqual(r2Summary);
  });

  it('uses single WHERE receipt_id IN (...) query and d1.batch(...) for Merkle compaction batches', async () => {
    const d1 = createSqliteBackedD1();
    const prepareSpy = vi.spyOn(d1, 'prepare');
    const batchSpy = vi.spyOn(d1, 'batch');
    const store = new D1ReceiptStore(d1);

    const receipts = await Promise.all([
      makeSignedReceipt(),
      makeSignedReceipt(),
      makeSignedReceipt(),
    ]);
    for (const r of receipts) {
      await store.putReceipt(r.receipt, 3600);
    }

    prepareSpy.mockClear();
    const loaded = await store.getReceiptsByIds(receipts.map((r) => r.receipt.receiptId));
    expect(loaded.size).toBe(3);
    expect(prepareSpy).toHaveBeenCalledTimes(1);
    expect(prepareSpy.mock.calls[0]?.[0]).toContain('WHERE receipt_id IN (?, ?, ?)');

    // Append 250 log entries -> should chunk into ceil(250 / 100) = 3 d1.batch calls!
    batchSpy.mockClear();
    const entries = Array.from({ length: 250 }, (_, i) => ({
      receiptId: `rcpt_perfbatch_${String(i).padStart(16, '0')}`,
      leafHashHex: String(i % 10).repeat(64),
      payloadJson: `{"idx":${i}}`,
      createdAt: '2026-12-20T22:00:00.000Z',
    }));
    const appended = await store.appendLogEntriesBatch(entries);
    expect(appended).toHaveLength(250);
    expect(appended[0]?.merkleIndex).toBe(0);
    expect(appended[249]?.merkleIndex).toBe(249);
    expect(batchSpy).toHaveBeenCalledTimes(3);
    expect(await store.getTreeSize()).toBe(250);

    // Put 5 tiles in a single d1.batch call
    batchSpy.mockClear();
    await store.putTilesBatch(
      Array.from({ length: 5 }, (_, i) => ({
        tilePath: tilePathFor(0, i, 1),
        tileData: new Uint8Array(32).fill(i + 1),
      })),
    );
    expect(batchSpy).toHaveBeenCalledTimes(1);

    // Graceful fallback when D1 binding omits optional batch()
    const d1NoBatchBase = createSqliteBackedD1();
    const d1NoBatch: D1DatabaseLike = { prepare: (q) => d1NoBatchBase.prepare(q) };
    const fallbackStore = new D1ReceiptStore(d1NoBatch);
    const fbAppended = await fallbackStore.appendLogEntriesBatch([
      {
        receiptId: 'rcpt_nobatch_0000000000000001',
        leafHashHex: 'a'.repeat(64),
        payloadJson: '{}',
        createdAt: '2026-12-20T22:00:00.000Z',
      },
    ]);
    expect(fbAppended).toHaveLength(1);
    expect(fbAppended[0]?.merkleIndex).toBe(0);
    await fallbackStore.putTilesBatch([
      { tilePath: tilePathFor(0, 0, 1), tileData: new Uint8Array(32).fill(7) },
    ]);
    expect((await fallbackStore.getTile(tilePathFor(0, 0, 1)))?.[0]).toBe(7);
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
    expect(apikey.key.isUnique).toBe(true);
    const apikeyConfig = getTableConfig(apikey);
    const apikeyIndexNames = apikeyConfig.indexes.map((idx) => idx.config.name);
    expect(apikeyIndexNames).toContain('idx_apikey_user_id');
    expect(apikeyIndexNames).not.toContain('idx_apikey_key_hash');
    expect(MemoryReceiptStore).toBe(InMemoryReceiptStore);

    // Better Auth apikey.metadata ZDR helpers
    const serialized = serializeApiKeyMetadata({ zdrOnly: true });
    expect(parseApiKeyMetadata(serialized)).toEqual({ zdrOnly: true });
    expect(isApiKeyZdrOnly(serialized)).toBe(true);
    expect(isApiKeyZdrOnly(JSON.stringify({ zdrOnly: false }))).toBe(false);
    expect(isApiKeyZdrOnly(null)).toBe(false);
    expect(isApiKeyZdrOnly('not-json')).toBe(false);

    // D1_RECEIPTS_SCHEMA_SQL stays byte-identical to src/d1-receipt-schema.sql (4 lean indexes on receipts)
    expect(D1_RECEIPTS_SCHEMA_SQL.trim()).toBe(D1_SCHEMA_SQL.trim());
    expect(D1_RECEIPTS_SCHEMA_SQL).toContain('idx_receipts_expires_at');
    expect(D1_RECEIPTS_SCHEMA_SQL).toContain('idx_receipts_issued_at');
    expect(D1_RECEIPTS_SCHEMA_SQL).toContain('idx_receipts_merkle_null');
    expect(D1_RECEIPTS_SCHEMA_SQL).toContain('idx_receipts_incidents');
    expect(D1_RECEIPTS_SCHEMA_SQL).not.toContain('idx_receipts_model_issued');
    expect(D1_RECEIPTS_SCHEMA_SQL).not.toContain('idx_receipts_model_created');

    // Postgres quarantine index exists in Drizzle schema & idempotent V3.1 migration SQL
    const quarantineConfig = getTableConfig(modelQuarantineEvents);
    expect(quarantineConfig.indexes.map((idx) => idx.config.name)).toContain(
      'idx_quarantine_created_at',
    );
    const v31MigrationSql = readFileSync(
      resolve(import.meta.dirname, '../../drizzle/0004_v31_perf_indexes.sql'),
      'utf8',
    );
    expect(v31MigrationSql).toContain('CREATE INDEX IF NOT EXISTS "idx_quarantine_created_at"');
    expect(v31MigrationSql).toContain('"model_quarantine_events" ("created_at" DESC)');

    // Idempotent Postgres migration SQL exists with key_label, expires_at, and 3-col unique index
    const migrationSql = readFileSync(
      resolve(import.meta.dirname, '../../drizzle/0003_v30_multikey_and_expiry.sql'),
      'utf8',
    );
    expect(migrationSql).toContain('ADD COLUMN IF NOT EXISTS "key_label"');
    expect(migrationSql).toContain('ADD COLUMN IF NOT EXISTS "expires_at"');
    expect(migrationSql).toContain('("user_id", "provider", "key_label")');

    // V3.2 user_routing_presets Drizzle schema + idempotent Postgres migration SQL
    expect(getTableName(userRoutingPresets)).toBe('user_routing_presets');
    expect(schema.userRoutingPresets).toBe(userRoutingPresets);
    expect(userRoutingPresets.zdrOnly.default).toBe(false);
    const presetsConfig = getTableConfig(userRoutingPresets);
    expect(presetsConfig.indexes.map((idx) => idx.config.name)).toEqual(
      expect.arrayContaining([
        'idx_user_routing_presets_user_slug',
        'idx_user_routing_presets_user_id',
      ]),
    );
    const v32MigrationSql = readFileSync(
      resolve(import.meta.dirname, '../../drizzle/0005_v32_routing_combos.sql'),
      'utf8',
    );
    expect(v32MigrationSql).toContain('CREATE TABLE IF NOT EXISTS "user_routing_presets"');
    expect(v32MigrationSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "idx_user_routing_presets_user_slug"');
    expect(v32MigrationSql).toContain('CREATE INDEX IF NOT EXISTS "idx_user_routing_presets_user_id"');
  });

  it('keyset-paginates D1 listUnmerklizedReceipts past malformed oldest rows without starving valid receipts', async () => {
    const d1 = createSqliteBackedD1();
    const store = new D1ReceiptStore(d1);
    const now = Date.now();
    const oldestIso = new Date(now - 2 * 60 * 60 * 1000).toISOString();
    const newerIso = new Date(now - 60 * 60 * 1000).toISOString();
    const futureExpires = new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString();

    await d1
      .prepare(
        `INSERT INTO receipts (
           receipt_id, model_requested, model_served, upstream_provider,
           proof_tier, receipt_json, issued_at, expires_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        'rcpt_corrupt_oldest',
        'google/gemma-4-31b-it:free',
        'google/gemma-4-31b-it:free',
        'openrouter',
        'T1-Audited',
        '{invalid-json',
        oldestIso,
        futureExpires,
        oldestIso,
      )
      .run();

    const valid = await makeSignedReceipt({ issuedAt: newerIso });
    await store.putReceipt(valid.receipt, 7 * 24 * 60 * 60);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const pending = await store.listUnmerklizedReceipts(1);
      expect(pending.map((r) => r.receiptId)).toEqual([valid.receipt.receiptId]);
    } finally {
      warnSpy.mockRestore();
    }
  });
});

it('publishes parallel R2 single and batch appends atomically across independent stores', async () => {
  const bucket = createInMemoryR2();
  const a = new R2ReceiptStore(bucket);
  const b = new R2ReceiptStore(bucket);
  const entry = (receiptId: string) => ({ receiptId, payloadJson: '{}', leafHashHex: 'a'.repeat(64) });
  const [one, ...rest] = await Promise.all([
    a.appendLogEntry(entry('first')),
    b.appendLogEntriesBatch([entry('second'), entry('third')]),
    b.appendLogEntry(entry('fourth')),
  ]);
  const committed = [one, ...rest.flat()].sort((x, y) => x.merkleIndex - y.merkleIndex);
  expect(committed.map((item) => item.merkleIndex)).toEqual([0, 1, 2, 3]);
  expect(await a.getTreeSize()).toBe(4);
  expect(await b.getLogEntriesRange(0, 10)).toEqual(committed);
  const duplicate = await Promise.allSettled([a.appendLogEntry(entry('fifth')), b.appendLogEntry(entry('fifth'))]);
  expect(duplicate.filter((res) => res.status === 'fulfilled')).toHaveLength(1);
  expect(await a.getTreeSize()).toBe(5);
});

describe.each(['d1', 'r2'] as const)('isolates damaged %s receipt rows', driver => {
  async function fixture(kind: 'mismatched' | 'malformed') {
    const db = createSqliteBackedD1();
    const bucket = createInMemoryR2();
    const store = driver === 'd1' ? new D1ReceiptStore(db) : new R2ReceiptStore(bucket);
    const { receipt: bad } = await makeSignedReceipt({ issuedAt: new Date(Date.now() - 10_000).toISOString() });
    const { receipt: good } = await makeSignedReceipt({ issuedAt: new Date().toISOString() });
    const { receipt: other } = await makeSignedReceipt();
    await store.putReceipt(bad);
    await store.putReceipt(good);
    if (driver === 'd1') {
      const row = kind === 'malformed' ? '{broken' : JSON.stringify(other);
      await db.prepare('UPDATE receipts SET receipt_json = ? WHERE receipt_id = ?').bind(row, bad.receiptId).run();
    } else {
      const path = 'receipts/' + bad.receiptId + '.json';
      const original = JSON.parse(await (await bucket.get(path))!.text());
      await bucket.put(path, kind === 'malformed' ? '{broken' : JSON.stringify({ ...original, receipt: other }));
    }
    return { store, bad, good };
  }

  it.each(['mismatched', 'malformed'] as const)('omits a %s row without losing valid lookups', async kind => {
    const { store, bad, good } = await fixture(kind);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const batch = await store.getReceiptsByIds([bad.receiptId, good.receiptId]);
      expect([...batch.keys()]).toEqual([good.receiptId]);
      expect((await store.getReceipt(bad.receiptId))?.receiptId ?? null).toBeNull();
      expect(JSON.stringify(warn.mock.calls)).not.toContain(bad.receiptId);
    } finally {
      warn.mockRestore();
    }
  });

  it.each(['mismatched', 'malformed'] as const)('skips a %s pending row without starving a later valid receipt', async kind => {
    const { store, bad, good } = await fixture(kind);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const pending = await store.listUnmerklizedReceipts(1);
      expect(pending.map(r => [r.receiptId, r.receipt.receiptId])).toEqual([[good.receiptId, good.receiptId]]);
      expect(JSON.stringify(warn.mock.calls)).not.toContain(bad.receiptId);
      expect(JSON.stringify(warn.mock.calls)).not.toContain('broken');
    } finally {
      warn.mockRestore();
    }
  });
});

it('R2 index backfill tolerates an unreadable legacy object without deleting it', async () => {
  const bucket = createInMemoryR2();
  const { receipt } = await makeSignedReceipt();
  const legacy = 'receipts/legacy.json';
  await bucket.put(legacy, '{broken');
  const store = new R2ReceiptStore(bucket);
  await store.putReceipt(receipt);
  const pending = await store.listUnmerklizedReceipts(1);
  expect(pending.map(row => row.receiptId)).toEqual([receipt.receiptId]);
  expect(await bucket.get(legacy)).not.toBeNull();
});

it('does not attach another receipt to a damaged R2 envelope while marking a checkpoint', async () => {
  const bucket = createInMemoryR2();
  const store = new R2ReceiptStore(bucket);
  const { receipt } = await makeSignedReceipt();
  const { receipt: other } = await makeSignedReceipt();
  await store.putReceipt(receipt);
  const path = 'receipts/' + receipt.receiptId + '.json';
  const original = JSON.parse(await (await bucket.get(path))!.text());
  const damaged = JSON.stringify({ ...original, receipt: other });
  await bucket.put(path, damaged);
  await store.markReceiptsMerklized([{ receiptId: receipt.receiptId, merkleIndex: 7, merkleRoot: 'root' }]);
  expect((await (await bucket.get(path))!.text()) === damaged).toBe(true);
});

it('R2 uses the absolute expiry instant and treats an unreadable expiry as unavailable', async () => {
  const bucket = createInMemoryR2();
  const store = new R2ReceiptStore(bucket);
  const { receipt } = await makeSignedReceipt();
  const path = 'receipts/' + receipt.receiptId + '.json';
  const expired = new Date(Date.now() + 3600_000).toISOString().replace('Z', '+02:00');
  for (const expiresAt of [expired, undefined, 'unknown']) {
    await bucket.put(path, JSON.stringify({ receipt, expiresAt }));
    expect((await store.getReceipt(receipt.receiptId))?.receiptId ?? null).toBeNull();
  }
});
