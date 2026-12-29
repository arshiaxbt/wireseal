// SPDX-License-Identifier: AGPL-3.0-only
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { D1_RECEIPTS_SCHEMA_SQL, type D1PreparedStatementLike } from '@wireseal/db';
import { ALL_MODELS, createEmptyPassiveModelMetrics } from '@wireseal/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getCloudflareEnv } from '../runtime-env';
import { getObservatoryIntegrityRoutes } from '../wireseal-data';

vi.mock('../runtime-env', () => ({
  getCloudflareEnv: vi.fn(async () => null),
  readRuntimeEnvVar: vi.fn(async () => undefined),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getObservatoryIntegrityRoutes', () => {
  it('groups checked receipts by the actual upstream and links to a swap when present', async () => {
    const db = new DatabaseSync(':memory:');
    db.exec(D1_RECEIPTS_SCHEMA_SQL);
    function prepare(query: string, params: unknown[] = []): D1PreparedStatementLike {
      return {
        bind: (...values) => prepare(query, values),
        first: vi.fn(),
        run: vi.fn(),
        async all<T>() {
          return {
            success: true,
            results: db.prepare(query).all(...(params as SQLInputValue[])) as T[],
          };
        },
      };
    }
    vi.mocked(getCloudflareEnv).mockResolvedValueOnce({ RECEIPTS_D1: { prepare } });
    const insert = db.prepare(
      `INSERT INTO receipts (receipt_id, upstream_provider, model_requested, model_served,
        proof_tier, receipt_json, issued_at, expires_at, silent_swap_detected)
       VALUES (?, ?, 'model', 'model', 'T3-Attested', ?, ?, ?, ?)`,
    );
    const at = (hours: number) => new Date(Date.now() + hours * 3600000).toISOString();
    const match = {
      quotaSource: 'byok',
      upstreamModelRequested: 'model',
      upstreamModelReturned: 'model',
      silentSwapDetected: false,
    };
    const swap = { ...match, upstreamModelReturned: 'other', silentSwapDetected: true };
    insert.run('match', 'one', JSON.stringify(match), at(-1), at(24), 0);
    insert.run('swap', 'two', JSON.stringify(swap), at(-2), at(24), 1);
    insert.run('z-match', 'two', JSON.stringify(match), at(-1), at(24), 0);
    insert.run('old', 'one', JSON.stringify(swap), at(-25), at(24), 1);
    insert.run('expired', 'one', JSON.stringify(swap), at(-2), at(-1), 1);
    insert.run('future', 'one', JSON.stringify(swap), at(1), at(24), 1);
    insert.run(
      'demo',
      'one',
      JSON.stringify({ ...match, quotaSource: 'sandbox' }),
      at(-1),
      at(24),
      0,
    );
    insert.run('legacy', 'one', JSON.stringify({ quotaSource: 'byok' }), at(-1), at(24), 0);
    insert.run(
      'missing',
      'one',
      JSON.stringify({ ...match, upstreamModelReturned: null }),
      at(-1),
      at(24),
      0,
    );

    insert.run('malformed', 'one', '{broken', at(-1), at(24), 1);

    const routes = await getObservatoryIntegrityRoutes();
    db.close();
    expect(routes).toHaveLength(2);
    expect(routes).toContainEqual({
      modelId: 'model',
      provider: 'one',
      receiptId: 'match',
      observedCalls24h: 1,
      silentSwapCount24h: 0,
      modelMatchPct: 100,
    });
    expect(routes).toContainEqual({
      modelId: 'model',
      provider: 'two',
      receiptId: 'swap',
      observedCalls24h: 2,
      silentSwapCount24h: 1,
      modelMatchPct: 50,
    });
  });

  it('keeps a model-wide rate separate from the provider on a real incident', async () => {
    const model = ALL_MODELS.find((m) => new Set(m.routes.map((r) => r.provider)).size > 1)!;
    const activeProvider = model.routes[0]!.provider;
    const provider = model.routes.find((r) => r.provider !== activeProvider)!.provider;
    const lastObservedAt = new Date(Date.now() - 60000).toISOString();
    const record = {
      modelId: model.id,
      activeProvider,
      liveAvailable: true,
      verificationState: 'traffic-observed',
      trustScore: null,
      quantization: null,
      latestReceiptId: 'latest',
      latestReceiptAt: lastObservedAt,
      passive: {
        ...createEmptyPassiveModelMetrics(),
        observedCalls24h: 4,
        silentSwapCount24h: 1,
        modelMatchPct: 75,
        lastObservedAt,
      },
    };
    const incident = {
      id: 'incident', detail: 'evidence',
      type: 'silent-swap',
      modelId: model.id,
      provider,
      createdAt: lastObservedAt,
      receiptId: 'proof',
    };
    vi.stubGlobal('fetch', async (url: string) =>
      Response.json({
        data: url.includes('/v1/status') ? [record] : [incident],
      }),
    );
    expect(await getObservatoryIntegrityRoutes()).toEqual([
      {
        modelId: model.id,
        provider: null,
        swapProviders: [provider],
        receiptId: 'proof',
        observedCalls24h: 4,
        silentSwapCount24h: 1,
        modelMatchPct: 75,
      },
    ]);
  });
});
