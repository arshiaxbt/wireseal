// SPDX-License-Identifier: AGPL-3.0-only
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { D1_RECEIPTS_SCHEMA_SQL, type D1PreparedStatementLike } from '@wireseal/db';
import { ALL_MODELS, createEmptyPassiveModelMetrics, type WiresealReceipt } from '@wireseal/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getCloudflareEnv, readRuntimeEnvVar } from '../runtime-env';
import { getWiresealDirectoryData, resetWiresealDirectoryCacheForTests } from '../wireseal-data';
import { liveProofReceipt } from './live-proof-fixture';

vi.mock('../runtime-env', () => ({
  getCloudflareEnv: vi.fn(async () => null),
  readRuntimeEnvVar: vi.fn(async () => undefined),
}));

const model = ALL_MODELS[0]!;
const provider = model.routes[0]!.provider;
const standardOrigin = 'wireseal.dev/transparency/v1';
const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
let db: DatabaseSync | undefined;

function mockDb() {
  const local = new DatabaseSync(':memory:');
  db = local;
  local.exec(D1_RECEIPTS_SCHEMA_SQL);
  function prepare(sql: string, values: SQLInputValue[] = []): D1PreparedStatementLike {
    return {
      bind: (...params) => prepare(sql, params as SQLInputValue[]),
      async first<T>() {
        return local.prepare(sql).get(...values) as T ?? null;
      },
      run: vi.fn(),
      async all<T>() {
        return { success: true, results: local.prepare(sql).all(...values) as T[] };
      },
    };
  }
  vi.mocked(getCloudflareEnv).mockResolvedValue({ RECEIPTS_D1: { prepare } });
  vi.mocked(readRuntimeEnvVar).mockImplementation(async name => name === 'WIRESEAL_OFFLINE_DEMO' ? 'true' : undefined);
  const statement = local.prepare(
    'INSERT INTO receipts (receipt_id, upstream_provider, model_requested, model_served, proof_tier, receipt_json, issued_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  function add(receipt: WiresealReceipt) {
    statement.run(receipt.receiptId, receipt.upstreamProvider, receipt.modelRequested, receipt.modelServed,
      receipt.proofTier, JSON.stringify(receipt), receipt.issuedAt, at(24));
  }
  return { local, add };
}

afterEach(() => {
  db?.close();
  db = undefined;
  resetWiresealDirectoryCacheForTests();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('directory evidence', () => {
  it('excludes demo traffic and future rows before limiting the D1 feed', async () => {
    const { add } = mockDb();
    const real = { ...liveProofReceipt(model.id, provider), issuedAt: at(-3) };
    add(real);
    add({ ...liveProofReceipt(model.id, provider), issuedAt: at(1) });
    for (let i = 0; i < 61; i++) {
      add({ ...liveProofReceipt(model.id, 'wireseal-sandbox', 'sandbox'), issuedAt: at(-1) });
    }
    const result = await getWiresealDirectoryData();
    expect(result.recentReceipts.map(row => row.receiptId)).toEqual([real.receiptId]);
    expect(result.models.find(entry => entry.id === model.id)?.latestReceiptId).toBe(real.receiptId);
  });

  it('never promotes a receipt stored under another row identifier', async () => {
    const { add, local } = mockDb();
    const wrong = { ...liveProofReceipt(model.id, provider), issuedAt: at(-3) };
    add(wrong);
    local.prepare('UPDATE receipts SET receipt_id = ? WHERE receipt_id = ?').run('different', wrong.receiptId);
    expect((await getWiresealDirectoryData()).recentReceipts.map(row => row.receiptId)).toEqual([]);
  });

  it('uses the active provider after failover instead of assigning the original route’s quota', async () => {
    const target = ALL_MODELS.find(item => item.accessMode === 'openrouter-free' &&
      item.routes.some(route => route.provider === 'blockrun'))!;
    const record = {
      modelId: target.id,
      activeProvider: 'blockrun', verificationState: 'catalog-live', liveAvailable: true,
      trustScore: null, passive: createEmptyPassiveModelMetrics(), quantization: null,
      latestReceiptId: null, latestReceiptAt: null,
    };
    vi.mocked(getCloudflareEnv).mockResolvedValue({
      GATEWAY_KV: { get: async key => key === 'models:status:latest' ? JSON.stringify({ [target.id]: record }) : null,
        put: vi.fn() },
    });
    vi.mocked(readRuntimeEnvVar).mockImplementation(async name => name === 'WIRESEAL_OFFLINE_DEMO' ? 'true' : undefined);
    const entry = (await getWiresealDirectoryData()).models.find(row => row.id === target.id);
    expect(entry).toMatchObject({ activeProvider: 'blockrun', quotaSource: 'zero-signup-cloud', quotaBadge: 'Free Cloud' });
  });

  it.each([undefined, ' portal.test/log '])('selects only the active transparency log origin %s', async configured => {
    const { local } = mockDb();
    const origin = configured?.trim() || standardOrigin;
    vi.stubEnv('NEXT_PUBLIC_TLOG_ORIGIN', configured);
    const insert = local.prepare(
      'INSERT INTO tlog_checkpoints (origin, tree_size, root_hash_base64, note, updated_at) VALUES (?, 4, ?, ?, ?)',
    );
    insert.run(origin, 'base64', 'note', at(-4));
    insert.run('other.test/log', 'other', 'other', at(-1));
    expect((await getWiresealDirectoryData()).checkpoint?.origin).toBe(origin);
  });

  it('rejects records indexed under a different model and discards malformed and future incidents individually', async () => {
    const record = {
      modelId: ALL_MODELS[1]!.id,
      activeProvider: provider, verificationState: 'offline', liveAvailable: false,
      trustScore: null, passive: createEmptyPassiveModelMetrics(), quantization: null,
      latestReceiptId: null, latestReceiptAt: null,
    };
    const event = { type: 'silent-swap', id: 'real', detail: 'evidence', provider, modelId: model.id, createdAt: at(-1) };
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('/v1/status')) return Response.json({ models: { [model.id]: record } });
      if (url.includes('/v1/incidents')) return Response.json({ data: [
        event, { ...event, id: 'future', createdAt: at(1) }, { ...event, id: 'invalid', createdAt: 'bad' },
        { ...event, id: 'unsupported', type: 'unsupported' },
      ] });
      if (url.includes('/transparency/')) return Response.json({ origin: 'other.test/log', treeSize: 5 });
      return Response.json({ keys: [] });
    });
    const data = await getWiresealDirectoryData();
    expect(data.incidents.map(item => item.id)).toEqual(['real']);
    expect(data.models.find(item => item.id === model.id)?.liveAvailable).toBe(true);
    expect(data.checkpoint).toBeNull();
  });

  it('stops waiting for an unresponsive public gateway, including a stalled body', async () => {
    vi.useFakeTimers();
    const cancelled = vi.fn();
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes('incidents')) return new Promise<Response>(() => {});
      return new Response(new ReadableStream({ cancel: cancelled }));
    });
    vi.stubGlobal('fetch', fetcher);
    const result = vi.fn();
    const pending = getWiresealDirectoryData().then(result);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(result).toHaveBeenCalledOnce();
    await pending;
    expect(cancelled).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
