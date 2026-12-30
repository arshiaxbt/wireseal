// SPDX-License-Identifier: AGPL-3.0-only
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { InMemoryReceiptStore, type WiresealReceipt } from '@wireseal/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  R2ReceiptStore,
  type R2BucketLike,
  type R2ListOptionsLike,
  type R2PutOptionsLike,
} from '../r2-receipt-store.js';
import {
  D1_RECEIPTS_SCHEMA_SQL,
  D1ReceiptStore,
  type D1PreparedStatementLike,
} from '../d1-receipt-store.js';

const NOW = Date.parse('2026-07-14T12:30:00Z');
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const since = iso(NOW - 24 * HOUR);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

function receipt(seq: number, overrides: Partial<WiresealReceipt> = {}): WiresealReceipt {
  return {
    version: '1',
    receiptId: 'rcpt_' + String(seq).padStart(16, '0'),
    issuedAt: iso(NOW - HOUR + seq),
    keyId: 'test',
    modelRequested: 'model',
    modelServed: 'model',
    upstreamProvider: 'groq',
    upstreamRequestId: null,
    proofTier: 'T1-Audited',
    quotaSource: 'byok',
    stream: false,
    requestSha256: 'a'.repeat(64),
    responseSha256: 'b'.repeat(64),
    promptTokens: 10,
    completionTokens: 50,
    ttftMs: seq,
    latencyMs: 1000 + seq,
    signature: 'fixture',
    ...overrides,
  };
}

// Count actual rows crossing the SQLite boundary, including single-row reads.
function sqliteStore() {
  const db = new DatabaseSync(':memory:');
  db.exec(D1_RECEIPTS_SCHEMA_SQL);
  const reads: { sql: string; rows: number }[] = [];
  function prepare(sql: string, args: SQLInputValue[] = []): D1PreparedStatementLike {
    return {
      bind: (...params) => prepare(sql, params as SQLInputValue[]),
      async first<T>(column?: string) {
        const row = db.prepare(sql).get(...args);
        reads.push({ sql, rows: row ? 1 : 0 });
        return row ? ((column ? row[column] : row) as T) : null;
      },
      async all<T>() {
        const results = db.prepare(sql).all(...args) as T[];
        reads.push({ sql, rows: results.length });
        return { success: true, results };
      },
      async run() {
        const { changes } = db.prepare(sql).run(...args);
        return { success: true, meta: { changes: Number(changes) } };
      },
    };
  }
  return { db, reads, store: new D1ReceiptStore({ prepare }) };
}

describe('Audit #5 D1 compaction', () => {
  it('uses the instant of both offset bounds for D1 telemetry, expiry and retention', async () => {
    const { store, db } = sqliteStore();
    try {
      const row = receipt(71, { issuedAt: iso(NOW - HOUR) });
      const offsetStart = iso(NOW + HOUR).replace('Z', '+02:00');
      const offsetEnd = iso(NOW - 2 * HOUR).replace('Z', '-02:00');
      await store.putReceipt(row, 60);
      await store.markReceiptsMerklized([{ receiptId: row.receiptId, merkleIndex: 1, merkleRoot: 'root' }]);
      expect(await store.getRouteMetrics24h(offsetStart, offsetEnd)).toMatchObject([{ observedCalls24h: 1 }]);
      expect(await store.pruneExpiredReceipts(offsetStart)).toBe(0);
      expect(await store.deleteExpiredReceipts(iso(NOW + 2 * HOUR).replace('Z', '+02:00'))).toBe(0);
      expect(await store.deleteExpiredReceipts(iso(NOW - 2 * HOUR + 60_000).replace('Z', '-02:00'))).toBe(1);
    } finally {
      db.close();
    }
  });

  it('#35 returns only model and hour aggregates for the entire indexed window', async () => {
    const { store, reads, db } = sqliteStore();
    const memory = new InMemoryReceiptStore();
    const samples = Array.from({ length: 1001 }, (_, i) =>
      receipt(i, {
        silentSwapDetected: i % 100 === 0,
        toolCallSafety:
          i === 0 ? 'blocked-undeclared' : i === 1 ? 'malformed-json' : 'schema-valid',
      }),
    );
    samples.push(
      receipt(1001, { modelServed: 'other', issuedAt: since, ttftMs: null, latencyMs: 0 }),
      receipt(1002, { modelServed: 'other', ttftMs: 0, latencyMs: 100, completionTokens: 0 }),
      receipt(1003, { modelServed: 'other', ttftMs: 13, latencyMs: 10 }),
      receipt(1004, { issuedAt: iso(NOW - 24 * HOUR - 1) }),
    );
    for (const sample of samples) {
      await store.putReceipt(sample);
      await memory.putReceipt(sample);
    }
    await store.putReceipt(receipt(1005), 1);
    vi.setSystemTime(NOW + 1000);

    const summary = await store.getCompactionWindowSummary24h(since);
    expect(summary).toEqual(await memory.getCompactionWindowSummary24h(since));
    expect(summary.passiveByModel.model).toMatchObject({
      observedCalls24h: 1001,
      p50TtftMs: 500,
      p50TokPerSec: 50,
      silentSwapCount24h: 11,
      toolBlockCount24h: 1,
      toolSafetyPct: 99.8,
    });
    expect(summary.latestByModel.model?.receiptId).toBe(receipt(1000).receiptId);
    expect(reads).toHaveLength(1);
    expect(reads[0]!.rows).toBeLessThanOrEqual(5);
    const sql = reads[0]!.sql;
    expect(sql).toMatch(/ROW_NUMBER\(\) OVER/i);
    expect(sql).toMatch(/COUNT\(\*\) OVER/i);
    expect(sql).not.toContain('receipt_json');
    const plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).all(since, iso(NOW));
    expect(plan.some((row) => String(row.detail).includes('idx_receipts_issued_at'))).toBe(true);
    db.close();
  });
});

it('#37 reads each ordered log page in one bounded SQLite query', async () => {
  const { db, reads, store } = sqliteStore();
  const entries = Array.from({ length: 80 }, (_, i) => ({
    receiptId: receipt(i).receiptId,
    leafHashHex: 'a'.repeat(64),
    payloadJson: JSON.stringify({ i }),
  }));
  const committed = await store.appendLogEntriesBatch(entries);
  reads.length = 0;
  expect(await store.getLogEntriesRange(30, 25)).toEqual(committed.slice(30, 55));
  expect(await store.getLogEntriesRange(75, 25)).toEqual(committed.slice(75));
  expect(await store.getLogEntriesRange(-1, 25)).toEqual([]);
  expect(await store.getLogEntriesRange(0, 0)).toEqual([]);
  expect(reads.map((read) => read.rows)).toEqual([25, 5]);
  expect(reads[0]!.sql).toMatch(/merkle_index >= \?\s+ORDER BY merkle_index ASC\s+LIMIT \?/i);
  db.close();
});

it('#33 initializes an existing D1 deployment and orders proofs by issued time then log index', async () => {
  const { db, store } = sqliteStore();
  db.exec('DROP TABLE IF EXISTS model_challenge_states');
  const current = {
    modelId: 'model',
    receiptId: receipt(1).receiptId,
    issuedAt: iso(NOW),
    version: 5,
    trustScore: null,
    evaluatedAtMs: NOW,
  };
  expect(await store.putModelChallengeState(current)).toBe(true);
  expect(
    await store.putModelChallengeState({
      ...current,
      issuedAt: iso(NOW - 1),
      receiptId: receipt(2).receiptId,
      version: 6,
    }),
  ).toBe(false);
  const latest = { ...current, version: 7, receiptId: receipt(3).receiptId };
  expect(await store.putModelChallengeState(latest)).toBe(true);
  expect(await store.putModelChallengeState(current)).toBe(false);
  expect(await store.getModelChallengeStates(since)).toEqual([latest]);
  expect(await store.getModelChallengeStates(iso(NOW + 1))).toEqual([]);
  expect(db.prepare("PRAGMA index_list('model_challenge_states')").all().length).toBeGreaterThan(1);
  db.close();
});

class Bucket implements R2BucketLike {
  readonly data = new Map<string, { value: string; etag: string }>();
  readonly gets: string[] = [];
  readonly lists: R2ListOptionsLike[] = [];
  private seq = 0;
  pageSize = 1000;

  resetCounters() {
    this.gets.length = 0;
    this.lists.length = 0;
  }

  async get(key: string) {
    this.gets.push(key);
    const object = this.data.get(key);
    return object
      ? {
          key,
          etag: object.etag,
          text: async () => object.value,
          arrayBuffer: async () => new TextEncoder().encode(object.value).buffer,
        }
      : null;
  }

  async put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView,
    options?: R2PutOptionsLike,
  ) {
    const current = this.data.get(key);
    if (options?.onlyIf?.etagDoesNotMatch === '*' && current) return null;
    if (options?.onlyIf?.etagMatches && current?.etag !== options.onlyIf.etagMatches) return null;
    const etag = String(++this.seq);
    this.data.set(key, { value: String(value), etag });
    return { etag };
  }

  async list(options: R2ListOptionsLike = {}) {
    this.lists.push(options);
    const after = options.cursor ?? options.startAfter ?? '';
    const keys = [...this.data.keys()]
      .filter((key) => key.startsWith(options.prefix ?? '') && key > after)
      .sort();
    const page = keys.slice(0, Math.min(this.pageSize, options.limit ?? 1000));
    return {
      objects: page.map((key) => ({ key })),
      truncated: page.length < keys.length,
      cursor: page.at(-1),
    };
  }

  async delete(keys: string | string[]) {
    for (const key of [keys].flat()) this.data.delete(key);
  }
}

describe('Incident feed parity', () => {
  it('keeps older unexpired incidents when no time window was requested', async () => {
    const { store, db } = sqliteStore();
    try {
      const row = receipt(71, { issuedAt: iso(NOW - 36 * HOUR), silentSwapDetected: true });
      for (const driver of [store, new InMemoryReceiptStore(), new R2ReceiptStore(new Bucket())]) {
        await driver.putReceipt(row);
        expect((await driver.listIncidents(1)).map(r => r.receiptId)).toEqual([row.receiptId]);
        expect(await driver.listIncidents(1, since)).toEqual([]);
      }
    } finally {
      db.close();
    }
  });

  it('fills a D1 page past invalid incident rows and keeps the selected time window', async () => {
    const { store, db } = sqliteStore();
    try {
      for (const i of [1, 2, 3]) await store.putReceipt(receipt(i, { silentSwapDetected: true }));
      db.prepare('UPDATE receipts SET receipt_json = ? WHERE receipt_id = ?').run('{', receipt(3).receiptId);
      expect((await store.listIncidents(1)).map(r => r.receiptId)).toEqual([receipt(2).receiptId]);
      expect((await store.listIncidents(2, since, { silentSwapsOnly: true })).map(r => r.receiptId)).toEqual([
        receipt(2).receiptId, receipt(1).receiptId,
      ]);
      expect(await store.listIncidents(2, receipt(3).issuedAt)).toEqual([]);
    } finally {
      db.close();
    }
  });

  it.each([false, true])('keeps tied multi-incident prefixes stable across limits (reverse=%s)', async reverse => {
    const { store, db } = sqliteStore();
    const memory = new InMemoryReceiptStore();
    const issuedAt = iso(NOW - HOUR);
    try {
      const rows = [
        receipt(2, { issuedAt, silentSwapDetected: true, toolCallSafety: 'blocked-undeclared' }),
        receipt(3, { issuedAt, silentSwapDetected: true }),
        receipt(1, { issuedAt, toolCallSafety: 'malformed-json' }),
      ];
      for (const row of reverse ? rows.reverse() : rows) {
        await store.putReceipt(row);
        await memory.putReceipt(row);
      }
      for (const limit of [1, 2, 3, 4]) {
        expect(await store.listIncidents(limit)).toEqual(await memory.listIncidents(limit));
      }
    } finally {
      db.close();
    }
  });
});

describe('Audit #5 R2 receipt indexes', () => {
  it('cleans up partial log uploads but keeps entries on a lost manifest acknowledgement', async () => {
    const bucket = new Bucket();
    const open = () => new R2ReceiptStore(bucket);
    const entries = [1, 2, 3].map(i => ({
      receiptId: receipt(i).receiptId, payloadJson: '{}', leafHashHex: 'a'.repeat(64),
    }));
    const put = bucket.put.bind(bucket);
    const uploads = vi.spyOn(bucket, 'put').mockImplementation(async (key, value, options) => {
      if (key.endsWith('/1.json')) throw new Error('partial upload');
      return put(key, value, options);
    });
    await expect(open().appendLogEntriesBatch(entries)).rejects.toThrow('partial upload');
    expect(await open().getTreeSize()).toBe(0);
    expect.soft(bucket.data.size).toBe(0);

    uploads.mockImplementation(async (key, value, options) => {
      const saved = await put(key, value, options);
      if (key === 'meta/tree-state.json') throw new Error('lost acknowledgement');
      return saved;
    });
    await expect(open().appendLogEntriesBatch(entries)).rejects.toThrow('lost acknowledgement');
    uploads.mockRestore();
    expect(await open().getLogEntriesRange(0, 3)).toMatchObject(entries);
    expect(bucket.data.size).toBe(4);
  });

  it('#36 makes zero GETs for idle pending and expiry passes and reads only occupied 24h partitions', async () => {
    const bucket = new Bucket();
    const writer = new R2ReceiptStore(bucket);
    const memory = new InMemoryReceiptStore();
    for (let i = 0; i < 10; i++) {
      const row = receipt(i, {
        issuedAt: i === 9 ? iso(NOW - 48 * HOUR) : iso(NOW - HOUR + i),
        silentSwapDetected: i === 2,
        toolCallSafety: i === 2 ? 'blocked-undeclared' : 'no-tools',
      });
      await writer.putReceipt(row);
      await memory.putReceipt(row);
      await writer.markReceiptsMerklized([
        { receiptId: row.receiptId, merkleIndex: i, merkleRoot: 'root' },
      ]);
    }
    const reader = new R2ReceiptStore(bucket);
    bucket.resetCounters();
    expect(await reader.listUnmerklizedReceipts(500)).toEqual([]);
    expect(await reader.pruneExpiredReceipts(iso(NOW - 7 * 24 * HOUR))).toBe(0);
    expect(bucket.gets).toEqual([]);
    expect(bucket.lists.every(({ prefix }) => prefix !== 'receipts/')).toBe(true);
    expect(bucket.lists.length).toBeLessThanOrEqual(4);
    bucket.resetCounters();
    const [summary, incidents] = await Promise.all([
      reader.getCompactionWindowSummary24h(since),
      reader.listIncidents(50),
    ]);
    expect(summary).toEqual(await memory.getCompactionWindowSummary24h(since));
    expect(incidents).toEqual(await memory.listIncidents(50));
    expect(bucket.gets.filter((key) => key.startsWith('receipts/'))).toEqual([]);
    expect(bucket.gets.length).toBeLessThanOrEqual(2);
    expect(bucket.lists.length).toBeLessThanOrEqual(2);
  });

  it('#36 paginates by issued time, renews TTLs, and only prunes old receipts after inclusion', async () => {
    const bucket = new Bucket();
    bucket.pageSize = 2;
    const store = new R2ReceiptStore(bucket);
    const old = receipt(30, { issuedAt: iso(NOW - 10 * 24 * HOUR) });
    await store.putReceipt(old);
    for (const i of [4, 3, 1, 2]) {
      await store.putReceipt(receipt(i, { silentSwapDetected: true }), 1);
    }
    await store.putReceipt(receipt(3), 60);
    bucket.resetCounters();
    const page = await store.listUnmerklizedReceipts(3);
    expect(page.map((r) => r.receiptId)).toEqual([
      old.receiptId,
      receipt(1).receiptId,
      receipt(2).receiptId,
    ]);
    expect(bucket.gets.filter((key) => key.startsWith('receipts/'))).toHaveLength(3);
    expect(bucket.lists.filter(({ prefix }) => prefix === 'pending/')).toHaveLength(2);
    vi.setSystemTime(NOW + 1000);
    const cutoff = iso(NOW - 7 * 24 * HOUR);
    expect(await store.pruneExpiredReceipts(cutoff)).toBe(3);
    expect(await store.getReceipt(old.receiptId)).toEqual(old);
    expect(await store.listIncidents(50)).toEqual([]);
    expect((await store.getPassiveMetrics24h(since)).model?.observedCalls24h).toBe(1);
    await store.markReceiptsMerklized([
      { receiptId: old.receiptId, merkleIndex: 0, merkleRoot: 'root' },
    ]);
    expect(await store.pruneExpiredReceipts(cutoff)).toBe(1);
    expect(await store.getReceipt(old.receiptId)).toBeNull();
    expect((await store.listUnmerklizedReceipts(5)).map((r) => r.receiptId)).toEqual([
      receipt(3).receiptId,
    ]);
  });

  it('#36 backfills legacy envelopes once, including sparse incidents and partial UTC hours', async () => {
    const bucket = new Bucket();
    bucket.pageSize = 1;
    const memory = new InMemoryReceiptStore();
    for (let i = 0; i < 5; i++) {
      const row = receipt(i, {
        issuedAt: iso(Date.parse(since) - 1 + i),
        silentSwapDetected: i === 3,
        merkleIndex: i % 2 ? i : null,
        ttftMs: i === 2 ? null : i,
      });
      await bucket.put(
        'receipts/' + row.receiptId + '.json',
        JSON.stringify({
          receipt: row,
          expiresAt: iso(NOW + HOUR),
        }),
      );
      await memory.putReceipt(row);
    }
    const reader = new R2ReceiptStore(bucket);
    expect(await reader.getCompactionWindowSummary24h(since)).toEqual(
      await memory.getCompactionWindowSummary24h(since),
    );
    expect(await reader.listIncidents(10)).toEqual(await memory.listIncidents(10));
    bucket.resetCounters();
    const freshReader = new R2ReceiptStore(bucket);
    const pending = await freshReader.listUnmerklizedReceipts(10);
    expect(pending.map((r) => r.receiptId)).toEqual([0, 2, 4].map((i) => receipt(i).receiptId));
    expect(bucket.lists.some(({ prefix }) => prefix === 'receipts/')).toBe(false);
    expect(bucket.lists.every(({ limit }) => limit && limit <= 256)).toBe(true);
  });

  it('#36 defers legacy backfill until reads and recovers after an interrupted index write', async () => {
    const bucket = new Bucket();
    const legacy = receipt(10);
    const oldKey = 'receipts/' + legacy.receiptId + '.json';
    await bucket.put(oldKey, JSON.stringify({ receipt: legacy, expiresAt: iso(NOW + HOUR) }));
    const store = new R2ReceiptStore(bucket);
    await store.putReceipt(receipt(20));
    expect(bucket.gets).not.toContain(oldKey);
    expect(await store.listUnmerklizedReceipts(20)).toHaveLength(2);

    const write = bucket.put.bind(bucket);
    const spy = vi.spyOn(bucket, 'put').mockImplementation(async (key, value, options) => {
      if (key.startsWith('pending/')) throw new Error('interrupted');
      return write(key, value, options);
    });
    await expect(store.putReceipt(receipt(30))).rejects.toThrow('interrupted');
    spy.mockRestore();
    const fresh = new R2ReceiptStore(bucket);
    expect(await fresh.listUnmerklizedReceipts(20)).toHaveLength(3);
    expect((await fresh.getPassiveMetrics24h(since)).model?.observedCalls24h).toBe(3);
  });

  it.each(['acknowledgement', 'handoff'])('recovers the exact receipt when the envelope %s is lost', async failure => {
    const bucket = new Bucket();
    const writer = new R2ReceiptStore(bucket);
    const row = receipt(40, { silentSwapDetected: true });
    const write = bucket.put.bind(bucket);
    const spy = vi.spyOn(bucket, 'put').mockImplementation(async (key, value, options) => {
      if (!key.startsWith('receipts/')) return write(key, value, options);
      if (failure === 'handoff') {
        // A second worker may list pending work after the intent but before the envelope.
        expect(await new R2ReceiptStore(bucket).listUnmerklizedReceipts(1)).toEqual([]);
      }
      const result = await write(key, value, options);
      expect(result).not.toBeNull();
      throw new Error('lost acknowledgement');
    });
    await expect(writer.putReceipt(row, 5)).rejects.toThrow('lost acknowledgement');
    spy.mockRestore();
    bucket.resetCounters();
    const fresh = new R2ReceiptStore(bucket);
    expect(await fresh.getReceipt(row.receiptId)).toEqual(row);
    expect((await fresh.listUnmerklizedReceipts(1)).map(r => r.receiptId)).toEqual([row.receiptId]);
    expect(await fresh.listIncidents(1)).toHaveLength(1);
    expect((await fresh.getPassiveMetrics24h(since)).model?.observedCalls24h).toBe(1);
    expect(await fresh.deleteExpiredReceipts(iso(NOW + 5_000))).toBe(1);
    expect(await fresh.getReceipt(row.receiptId)).toBeNull();
    expect(bucket.lists.some(({ prefix }) => prefix === 'receipts/')).toBe(false);
  });

  it.each([0, HOUR])('removes prior metrics and incident indexes after a lost replacement (hour shift=%i)', async delta => {
    const bucket = new Bucket();
    const writer = new R2ReceiptStore(bucket);
    const old = receipt(41, { silentSwapDetected: true });
    const updated = receipt(41, { issuedAt: iso(Date.parse(old.issuedAt) - delta) });
    await writer.putReceipt(old, 5);
    const spy = vi.spyOn(bucket, 'delete').mockRejectedValueOnce(new Error('interrupted'));
    await expect(writer.putReceipt(updated, 60)).rejects.toThrow('interrupted');
    spy.mockRestore();

    const fresh = new R2ReceiptStore(bucket);
    expect((await fresh.listUnmerklizedReceipts(2)).map(r => r.receipt)).toEqual([updated]);
    expect((await fresh.getPassiveMetrics24h(since)).model?.observedCalls24h).toBe(1);
    expect(await fresh.listIncidents(50)).toEqual([]);
    expect(await fresh.deleteExpiredReceipts(iso(NOW + 6_000))).toBe(0);
    expect(await fresh.getReceipt(updated.receiptId)).toEqual(updated);
  });

  it('does not acknowledge or persist an envelope if repair intent storage failed', async () => {
    const bucket = new Bucket();
    const writer = new R2ReceiptStore(bucket);
    const row = receipt(42);
    const write = bucket.put.bind(bucket);
    vi.spyOn(bucket, 'put').mockImplementation(async (key, value, options) => {
      if (key.startsWith('meta/receipt-index-') && !key.endsWith('/ready')) throw new Error('no intent');
      return write(key, value, options);
    });
    await expect(writer.putReceipt(row)).rejects.toThrow('no intent');
    expect(await writer.getReceipt(row.receiptId)).toBeNull();
  });

  it('retires abandoned intents after the write window without inventing receipts', async () => {
    const bucket = new Bucket();
    const writer = new R2ReceiptStore(bucket);
    const row = receipt(43);
    const write = bucket.put.bind(bucket);
    const spy = vi.spyOn(bucket, 'put').mockImplementation(async (key, value, options) => {
      if (key.startsWith('receipts/')) throw new Error('never committed');
      return write(key, value, options);
    });
    await expect(writer.putReceipt(row)).rejects.toThrow('never committed');
    spy.mockRestore();
    const reader = new R2ReceiptStore(bucket);
    expect(await reader.listUnmerklizedReceipts(1)).toEqual([]);
    const hasIntent = () => [...bucket.data.keys()].some(key => key.includes(row.receiptId));
    expect(hasIntent()).toBe(true);
    vi.setSystemTime(NOW + HOUR);
    expect(await reader.listUnmerklizedReceipts(1)).toEqual([]);
    expect(hasIntent()).toBe(false);
  });

  it('still recovers legacy retry pointers in an already indexed bucket', async () => {
    const bucket = new Bucket();
    const row = receipt(44);
    await bucket.put('meta/receipt-index-v1/ready', '');
    await bucket.put('meta/receipt-index-v1/' + row.receiptId, '');
    await bucket.put('receipts/' + row.receiptId + '.json', JSON.stringify({ receipt: row, expiresAt: iso(NOW + HOUR) }));
    const reader = new R2ReceiptStore(bucket);
    expect((await reader.listUnmerklizedReceipts(1)).map(r => r.receipt)).toEqual([row]);
    expect(bucket.lists.some(({ prefix }) => prefix === 'receipts/')).toBe(false);
  });

  it('only migrates legacy expiry keys during maintenance and resumes interrupted rewrites', async () => {
    const bucket = new Bucket();
    const row = receipt(55);
    const expiresAt = iso(NOW + HOUR).replace('Z', '+02:00');
    await bucket.put('meta/receipt-index-v1/ready', '');
    await bucket.put('receipts/' + row.receiptId + '.json', JSON.stringify({ receipt: row, expiresAt }));
    const legacy = `expiry/${expiresAt}/${row.receiptId}`;
    await bucket.put(legacy, '');
    const reader = new R2ReceiptStore(bucket);
    expect(await reader.listIncidents(1)).toEqual([]);
    expect(bucket.lists.some(({ prefix }) => prefix === 'expiry/')).toBe(false);
    const interrupted = vi.spyOn(bucket, 'delete').mockRejectedValueOnce(new Error('interrupted'));
    await expect(reader.deleteExpiredReceipts()).rejects.toThrow('interrupted');
    interrupted.mockRestore();
    expect(bucket.data.has(legacy)).toBe(true);
    expect(await new R2ReceiptStore(bucket).deleteExpiredReceipts()).toBe(1);
    expect([...bucket.data.keys()].some(key => key.includes(row.receiptId))).toBe(false);
  });

  it.each([true, false])('prunes offset expiries by instant across pages (already indexed=%s)', async initialized => {
    const bucket = new Bucket();
    bucket.pageSize = 1;
    if (initialized) await bucket.put('meta/receipt-index-v1/ready', '');
    const cases = [
      { row: receipt(50), expiresAt: iso(NOW - HOUR).replace('Z', '-02:00') }, // +1h
      { row: receipt(51), expiresAt: iso(NOW - 1) },
      { row: receipt(52), expiresAt: iso(NOW + HOUR).replace('Z', '+02:00') }, // -1h
      { row: receipt(53), expiresAt: iso(NOW + 1) },
    ];
    for (const { row, expiresAt } of cases) {
      await bucket.put('receipts/' + row.receiptId + '.json', JSON.stringify({ receipt: row, expiresAt }));
      if (initialized) await bucket.put(`expiry/${expiresAt}/${row.receiptId}`, '');
    }
    const reader = new R2ReceiptStore(bucket);
    expect(await reader.deleteExpiredReceipts(iso(NOW))).toBe(2);
    for (const { row, expiresAt } of cases) {
      expect(bucket.data.has('receipts/' + row.receiptId + '.json')).toBe(Date.parse(expiresAt) > NOW);
    }
    if (initialized) expect(bucket.lists.some(({ prefix }) => prefix === 'receipts/')).toBe(false);

    bucket.resetCounters();
    const restarted = new R2ReceiptStore(bucket);
    expect(await restarted.deleteExpiredReceipts(iso(NOW))).toBe(0);
    expect(bucket.gets).toEqual([]);
    expect(bucket.lists.filter(({ prefix }) => prefix === 'expiry/')).toHaveLength(1);
    expect(await restarted.deleteExpiredReceipts(iso(NOW + HOUR))).toBe(2);
  });

  it('#36 retries competing hourly updates without double counting a receipt', async () => {
    const bucket = new Bucket();
    const a = new R2ReceiptStore(bucket);
    const b = new R2ReceiptStore(bucket);
    await a.putReceipt(receipt(1));
    await Promise.all([a.putReceipt(receipt(2)), b.putReceipt(receipt(3))]);
    await b.putReceipt(receipt(2, { ttftMs: 200 }));
    expect((await a.getPassiveMetrics24h(since)).model).toMatchObject({
      observedCalls24h: 3,
      p50TtftMs: 3,
    });
  });
});

describe.each([
  { name: 'memory', create: () => new InMemoryReceiptStore() },
  { name: 'R2', create: () => new R2ReceiptStore(new Bucket()) },
])('Audit #5 $name store', ({ create }) => {
  it('#33 keeps only the newest proof when writers race', async () => {
    const store = create();
    const old = {
      modelId: 'other/model',
      receiptId: receipt(1).receiptId,
      issuedAt: iso(NOW - 1),
      version: 1,
      trustScore: null,
      evaluatedAtMs: NOW - 1,
    };
    const recent = { ...old, issuedAt: iso(NOW), receiptId: receipt(2).receiptId, version: 2 };
    await Promise.all([store.putModelChallengeState(recent), store.putModelChallengeState(old)]);
    expect(await store.putModelChallengeState(old)).toBe(false);
    expect(await store.getModelChallengeStates(since)).toEqual([recent]);
  });

  it('#37 returns ordered ranges and a short final page', async () => {
    const store = create();
    const entries = await store.appendLogEntriesBatch(
      Array.from({ length: 80 }, (_, i) => ({
        receiptId: receipt(i).receiptId,
        payloadJson: '{}',
        leafHashHex: 'a'.repeat(64),
      })),
    );
    expect(await store.getLogEntriesRange(3, 65)).toEqual(entries.slice(3, 68));
    expect(await store.getLogEntriesRange(74, 20)).toEqual(entries.slice(74));
    expect(await store.getLogEntriesRange(80, 20)).toEqual([]);
  });
});
