// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  generateEd25519KeyPair,
  signReceipt,
  verifyReceipt,
  type WiresealReceipt,
} from '@wireseal/shared';
import { describe, expect, it } from 'vitest';
import { D1_RECEIPTS_SCHEMA_SQL } from '../d1-receipt-store.js';
import {
  MAX_R2_SHARD_BATCH_SIZE,
  R2ReceiptStore,
  type R2BucketLike,
  type R2ListOptionsLike,
  type R2ListResultLike,
  type R2ObjectBodyLike,
  type R2PutOptionsLike,
} from '../r2-receipt-store.js';

class InstrumentedMockR2Bucket implements R2BucketLike {
  private readonly objects = new Map<
    string,
    { readonly data: Uint8Array; readonly options?: R2PutOptionsLike }
  >();
  public putCount = 0;
  public readonly putKeys: string[] = [];

  async get(key: string): Promise<R2ObjectBodyLike | null> {
    const entry = this.objects.get(key);
    if (!entry) return null;
    return {
      key,
      async text() {
        return new TextDecoder().decode(entry.data);
      },
      async arrayBuffer() {
        const copy = new Uint8Array(entry.data.byteLength);
        copy.set(entry.data);
        return copy.buffer;
      },
    };
  }

  async put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView,
    options?: R2PutOptionsLike,
  ): Promise<void> {
    this.putCount++;
    this.putKeys.push(key);
    let bytes: Uint8Array;
    if (typeof value === 'string') {
      bytes = new TextEncoder().encode(value);
    } else if (value instanceof ArrayBuffer) {
      bytes = new Uint8Array(value.slice(0));
    } else {
      bytes = new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    }
    this.objects.set(key, { data: bytes, options });
  }

  async delete(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) {
      this.objects.delete(k);
    }
  }

  async list(options?: R2ListOptionsLike): Promise<R2ListResultLike> {
    const prefix = options?.prefix ?? '';
    const matched = [...this.objects.keys()]
      .filter((k) => k.startsWith(prefix))
      .sort()
      .map((key) => ({ key }));
    return { objects: matched, truncated: false };
  }

  getPutOptions(key: string): R2PutOptionsLike | undefined {
    return this.objects.get(key)?.options;
  }
}

async function makeSignedReceipts(count: number): Promise<WiresealReceipt[]> {
  const kp = await generateEd25519KeyPair(true);
  const template = await signReceipt(
    {
      version: '1',
      receiptId: 'rcpt_shard_template_00000001',
      issuedAt: '2026-12-21T15:00:00.000Z',
      keyId: 'wireseal-v35-r2',
      modelRequested: 'z-ai/glm-5.3:free',
      modelServed: 'z-ai/glm-5.3:free',
      upstreamProvider: 'openrouter',
      upstreamRequestId: 'req_0',
      proofTier: 'T2-Proven',
      quotaSource: 'oauth-openrouter',
      stream: false,
      requestSha256: 'a'.repeat(64),
      responseSha256: 'b'.repeat(64),
      promptTokens: 120,
      completionTokens: 45,
      ttftMs: 180,
      latencyMs: 620,
    },
    kp.privateKey,
  );

  // Produce `count` unique schema-valid receipts quickly for 1,000-item shard packing test
  const out: WiresealReceipt[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      ...template,
      receiptId: `rcpt_shard_${String(i).padStart(12, '0')}`,
      upstreamRequestId: `req_${i}`,
    });
  }
  return out;
}

describe('Wireseal V3.5 — R2 Batched NDJSON Receipt Shards & Pruned D1 Indexes', () => {
  it('packs 1,000 receipts into ONE single R2 put() call and round-trips losslessly via readReceiptShard & listReceiptShards', async () => {
    expect(MAX_R2_SHARD_BATCH_SIZE).toBe(1000);

    const bucket = new InstrumentedMockR2Bucket();
    const store = new R2ReceiptStore(bucket);
    const receipts = await makeSignedReceipts(1000);

    const writeResult = await store.putReceiptsShardBatch(receipts, {
      shardId: 'daily01',
      nowIso: '2026-12-21T15:00:00.000Z',
      ttlSeconds: 86_400 * 30,
    });

    // CRITICAL: 1,000 receipts -> 1 single R2 Class A PUT op!
    expect(bucket.putCount).toBe(1);
    expect(writeResult.shardCount).toBe(1);
    expect(writeResult.receiptCount).toBe(1000);
    expect(writeResult.shardKey).toBe('shards/2026-12-21/shard_daily01.ndjson');
    expect(writeResult.shardKeys).toEqual(['shards/2026-12-21/shard_daily01.ndjson']);

    const putMeta = bucket.getPutOptions(writeResult.shardKey);
    expect(putMeta?.httpMetadata?.contentType).toContain('application/x-ndjson');
    expect(putMeta?.customMetadata?.receiptCount).toBe('1000');

    // listReceiptShards returns exact shard key
    expect(await store.listReceiptShards()).toEqual(['shards/2026-12-21/shard_daily01.ndjson']);
    expect(await store.listReceiptShards('2026-12-21/')).toEqual([
      'shards/2026-12-21/shard_daily01.ndjson',
    ]);
    expect(await store.listReceiptShards('2026-12-22/')).toEqual([]);

    // readReceiptShard round-trips all 1,000 receipts cleanly
    const loaded = await store.readReceiptShard(writeResult.shardKey);
    expect(loaded).toHaveLength(1000);
    expect(loaded[0]).toEqual(receipts[0]);
    expect(loaded[500]).toEqual(receipts[500]);
    expect(loaded[999]).toEqual(receipts[999]);
  });

  it('automatically chunks >1,000 receipts into sequential 1,000-item shards and handles empty batches with 0 puts', async () => {
    const bucket = new InstrumentedMockR2Bucket();
    const store = new R2ReceiptStore(bucket);

    const empty = await store.putReceiptsShardBatch([]);
    expect(empty.shardCount).toBe(0);
    expect(empty.receiptCount).toBe(0);
    expect(bucket.putCount).toBe(0);

    const receipts = await makeSignedReceipts(1005);
    const res = await store.putReceiptsShardBatch(receipts, {
      shardId: 'multi',
      nowIso: '2026-12-21T16:00:00.000Z',
    });

    expect(bucket.putCount).toBe(2);
    expect(res.shardCount).toBe(2);
    expect(res.shardKeys).toEqual([
      'shards/2026-12-21/shard_multi_0.ndjson',
      'shards/2026-12-21/shard_multi_1.ndjson',
    ]);

    const part0 = await store.readReceiptShard(res.shardKeys[0]!);
    const part1 = await store.readReceiptShard(res.shardKeys[1]!);
    expect(part0).toHaveLength(1000);
    expect(part1).toHaveLength(5);
    expect(part1[4]).toEqual(receipts[1004]);
  });

  it('prunes D1 receipts schema to 4 lean indexes and provides idempotent v3.5 DROP INDEX migration SQL', () => {
    const schemaFileSql = readFileSync(
      resolve(import.meta.dirname, '../d1-receipt-schema.sql'),
      'utf8',
    );
    const migrationSql = readFileSync(
      resolve(import.meta.dirname, '../d1-migration-v35-cost-hardening.sql'),
      'utf8',
    );

    expect(D1_RECEIPTS_SCHEMA_SQL.trim()).toBe(schemaFileSql.trim());
    expect(migrationSql).toContain('DROP INDEX IF EXISTS idx_receipts_model_issued;');
    expect(migrationSql).toContain('DROP INDEX IF EXISTS idx_receipts_model_created;');

    // Verify exact 4 secondary indexes on `receipts` in real SQLite
    const db = new DatabaseSync(':memory:');
    db.exec(D1_RECEIPTS_SCHEMA_SQL);
    const receiptIndexes = (
      db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'receipts' AND name NOT LIKE 'sqlite_autoindex%' ORDER BY name ASC`,
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);

    expect(receiptIndexes).toEqual([
      'idx_receipts_expires_at',
      'idx_receipts_incidents',
      'idx_receipts_issued_at',
      'idx_receipts_merkle_null',
    ]);

    // Verify migration SQL cleanly drops legacy indexes on an existing pre-V3.5 database
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_receipts_model_issued ON receipts (model_served, issued_at DESC);
       CREATE INDEX IF NOT EXISTS idx_receipts_model_created ON receipts (model_served, created_at DESC);`,
    );
    db.exec(migrationSql);
    // Idempotent second run must succeed cleanly too
    db.exec(migrationSql);

    const postMigrationIndexes = (
      db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'receipts' AND name NOT LIKE 'sqlite_autoindex%' ORDER BY name ASC`,
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    expect(postMigrationIndexes).toEqual([
      'idx_receipts_expires_at',
      'idx_receipts_incidents',
      'idx_receipts_issued_at',
      'idx_receipts_merkle_null',
    ]);
  });

  it('archives and verifies historical oauth-pollinations receipts inside R2 NDJSON shards losslessly', async () => {
    const bucket = new InstrumentedMockR2Bucket();
    const store = new R2ReceiptStore(bucket);
    const kp = await generateEd25519KeyPair(true);

    const historical = await signReceipt(
      {
        version: '1',
        receiptId: 'rcpt_hist_pollinations_000001',
        issuedAt: '2026-12-20T15:00:00.000Z',
        keyId: 'wireseal-prod-v1',
        modelRequested: 'openai/gpt-6.2-astra',
        modelServed: 'openai/gpt-6.2-astra',
        upstreamProvider: 'pollinations-byop',
        upstreamRequestId: 'poll_req_01',
        proofTier: 'T1-Audited',
        quotaSource: 'oauth-pollinations',
        stream: false,
        requestSha256: 'c'.repeat(64),
        responseSha256: 'd'.repeat(64),
        promptTokens: 32,
        completionTokens: 16,
        ttftMs: 95,
        latencyMs: 280,
      },
      kp.privateKey,
    );

    const writeRes = await store.putReceiptsShardBatch([historical], {
      shardId: 'historical01',
      nowIso: '2026-12-20T15:00:00.000Z',
    });
    expect(writeRes.receiptCount).toBe(1);

    const loaded = await store.readReceiptShard(writeRes.shardKey);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]).toEqual(historical);
    expect(await verifyReceipt(loaded[0]!, kp.publicKey)).toBe(true);
  });
});
