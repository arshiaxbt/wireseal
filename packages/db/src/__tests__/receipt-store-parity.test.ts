import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  generateEd25519KeyPair,
  generateReceiptId,
  InMemoryReceiptStore,
  sha256Hex,
  signReceipt,
  tilePathFor,
  verifyReceipt,
  type ReceiptStore,
  type WiresealReceipt,
} from '@wireseal/shared';
import { getTableName } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  apikey,
  createReceiptStore,
  D1ReceiptStore,
  modelProbeRuns,
  modelQuarantineEvents,
  R2ReceiptStore,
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

async function makeSignedReceipt(): Promise<{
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
      modelServed: 'openai/gpt-oss-20b',
      upstreamProvider: 'cloudflare-workers-ai',
      upstreamRequestId: 'cf-req-123',
      proofTier: 'T1-Audited',
      quotaSource: 'sandbox',
      stream: true,
      requestSha256: await sha256Hex('req-body'),
      responseSha256: await sha256Hex('res-body'),
      promptTokens: 10,
      completionTokens: 20,
      ttftMs: 85,
      latencyMs: 210,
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
      payloadJson: '{"model":"gemma-4-26b-a4b-it"}',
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

  it('defines canonical Cloud Neon Postgres tables and wsl_live_ apikey defaults', () => {
    expect(getTableName(user)).toBe('user');
    expect(getTableName(apikey)).toBe('apikey');
    expect(getTableName(userProviderCredentials)).toBe('user_provider_credentials');
    expect(getTableName(modelProbeRuns)).toBe('model_probe_runs');
    expect(getTableName(modelQuarantineEvents)).toBe('model_quarantine_events');
    expect(apikey.prefix.default).toBe('wsl_live_');
  });
});
