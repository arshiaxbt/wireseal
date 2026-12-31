// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  KV_PROVIDER_MANUAL_PAUSES_KEY,
  SYNCED_CATALOG_PROVIDER_SPECS,
  bytesToBase64,
  bytesToHex,
  computeMerkleRoot,
  hashLeaf,
  ModelStatusRecordSchema,
  signReceipt,
  verifyCheckpoint,
} from '@wireseal/shared';
import { describe, expect, it, vi } from 'vitest';
import { runBatchCompaction } from '../cron/compactor.js';
import { CRON_COMPACT_BATCH, runScheduledTask } from '../scheduler.js';
import { KV_MODELS_HEALTH_KEY } from '../probes/health-state.js';
import { executeLiveProof } from '../lib/live-proof.js';
import { LIVE_SINGLE_TOKEN_CHALLENGE_PROMPT } from '../probes/baselines.js';
import { DEFAULT_TLOG_ORIGIN, KV_MODELS_STATUS_KEY, KV_VERIFIER_STATE_KEY } from '../merkle-publisher.js';
import {
  createInstrumentedKV,
  createTestD1ReceiptStore,
  createTestEd25519Fixture,
  makeMockResponse,
} from './test-helpers.js';

const NOW = Date.parse('2026-07-14T12:30:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const modelId = 'prime-intellect/intellect-4:free';

async function fixture() {
  const { d1, store } = createTestD1ReceiptStore();
  const signingKeys = { ...(await createTestEd25519Fixture()), ephemeral: false };
  const env = { ENVIRONMENT: 'test', RECEIPTS_D1: d1, GATEWAY_KV: createInstrumentedKV() } as const;
  return { d1, store, signingKeys, env, nowMs: NOW };
}

describe('Audit #5 interrupted checkpoints', () => {
  it('#37 publishes bounded pages before appending fresh traffic, without point reads', async () => {
    const options = await fixture();
    const { store, signingKeys, d1 } = options;
    const leaves = await Promise.all(Array.from({ length: 80 }, (_, i) => hashLeaf(String(i))));
    await store.appendLogEntriesBatch(
      leaves.map((leaf, i) => ({
        receiptId: 'rcpt_' + String(i).padStart(16, '0'),
        leafHashHex: bytesToHex(leaf),
        payloadJson: String(i),
      })),
    );
    const fresh = await signReceipt(
      {
        version: '1',
        receiptId: 'rcpt_fresh_000000000001',
        issuedAt: iso(NOW),
        keyId: signingKeys.keyId,
        modelRequested: modelId,
        modelServed: modelId,
        upstreamProvider: 'openrouter',
        upstreamRequestId: null,
        proofTier: 'T1-Audited',
        quotaSource: 'byok',
        stream: false,
        requestSha256: 'a'.repeat(64),
        responseSha256: 'b'.repeat(64),
        promptTokens: 10,
        completionTokens: 5,
        ttftMs: 40,
        latencyMs: 100,
      },
      signingKeys.privateKey,
    );
    await store.putReceipt(fresh);
    const reads = vi.spyOn(d1, 'prepare');
    const pending = vi.spyOn(store, 'listUnmerklizedReceipts');
    const publish = vi.spyOn(store, 'putCheckpoint');
    const append = vi.spyOn(store, 'appendLogEntriesBatch');
    for (const size of [25, 50, 75]) {
      const result = await runBatchCompaction({ ...options, batchLimit: 25 });
      expect(result.receiptsCompacted).toBe(25);
      expect(result.treeSize).toBe(size);
      expect(result.checkpoint?.rootHashBase64).toBe(
        bytesToBase64(await computeMerkleRoot(leaves.slice(0, size))),
      );
      expect(
        (
          await verifyCheckpoint(
            result.checkpoint!.note,
            signingKeys.publicKey,
            DEFAULT_TLOG_ORIGIN,
          )
        ).valid,
      ).toBe(true);
      expect(append).not.toHaveBeenCalled();
      expect(pending).not.toHaveBeenCalled();
    }
    await runBatchCompaction({ ...options, batchLimit: 25 });
    expect(publish.mock.calls[3]![0].treeSize).toBe(80);
    expect(pending).toHaveBeenCalledWith(20);
    expect(append).toHaveBeenCalledTimes(1);
    expect(publish.mock.invocationCallOrder[3]).toBeLessThan(append.mock.invocationCallOrder[0]!);
    expect((await store.getReceipt(fresh.receiptId))?.merkleIndex).toBe(80);
    const sql = reads.mock.calls.map(([query]) => query);
    expect(sql.filter((q) => /FROM tlog_entries\s+WHERE merkle_index >= \?/.test(q))).toHaveLength(
      4,
    );
    expect(sql.filter((q) => /FROM tlog_entries\s+WHERE merkle_index = \?/.test(q))).toHaveLength(
      0,
    );
  });

  it('#37 refuses a gap even when SQLite returns another row at the requested offset', async () => {
    const options = await fixture();
    await options.store.appendLogEntriesBatch(
      [0, 1, 2].map((i) => ({
        receiptId: String(i),
        leafHashHex: 'a'.repeat(64),
        payloadJson: '{}',
      })),
    );
    await options.d1.prepare('DELETE FROM tlog_entries WHERE merkle_index = 1').run();
    await expect(runBatchCompaction({ ...options, batchLimit: 2 })).rejects.toThrow(/index 1/);
    expect(await options.store.getCheckpoint()).toBeNull();
  });
});

type Fixture = Awaited<ReturnType<typeof fixture>>;

function prove(options: Fixture, ms: number, skipGlobalStatusMutation = false, target = modelId) {
  const ref = LIVE_SINGLE_TOKEN_CHALLENGE_PROMPT.referenceTopLogprobs;
  return executeLiveProof({
    ...options,
    checkedAt: iso(ms),
    request: {
      modelId: target,
      nonce: 'audit5-proof-nonce',
      providerApiKey: 'fixture',
      skipGlobalStatusMutation,
    },
    invoker: {
      async invoke(req) {
        return makeMockResponse({
          modelServed: req.upstreamModelId,
          text: ref[0]!.token,
          logprobs: [{ token: ref[0]!.token, logprob: ref[0]!.logprob, topLogprobs: ref }],
        });
      },
    },
  });
}

function published({ env }: Fixture) {
  const raw = env.GATEWAY_KV.store.get(KV_MODELS_STATUS_KEY);
  return ModelStatusRecordSchema.parse(JSON.parse(raw!)[modelId]);
}

describe('scheduled work with degraded KV', () => {
  it.each(['scheduled', 'direct'])('keeps a short pause out of %s status so it can expire before the next compaction', async mode => {
    const options = await fixture();
    const kv = options.env.GATEWAY_KV;
    const synced = new Set<string>(SYNCED_CATALOG_PROVIDER_SPECS.map((s) => s.provider));
    const solo = ALL_MODELS.find(m => m.routes.length === 1)!;
    const multi = ALL_MODELS.find((m) => {
      const ordered = [...m.routes].sort((a, b) => a.priority - b.priority);
      return (
        m.accessMode === 'free-byok' &&
        new Set(ordered.map((r) => r.provider)).size > 1 &&
        !synced.has(ordered[0]!.provider) &&
        ordered.every((r) => r.provider !== solo.routes[0]!.provider)
      );
    })!;
    const primary = [...multi.routes].sort((a, b) => a.priority - b.priority)[0]!;
    const pause = { expiresAtMs: NOW + 60_000 };
    kv.store.set(KV_PROVIDER_MANUAL_PAUSES_KEY, JSON.stringify({
      providers: { [solo.routes[0]!.provider]: pause, [primary.provider]: pause },
    }));
    const read = vi.spyOn(kv, 'get');
    const publish = async (nowMs: number) => {
      if (mode === 'scheduled') await runScheduledTask({ ...options, nowMs, cron: CRON_COMPACT_BATCH });
      else await runBatchCompaction({ ...options, nowMs });
      return JSON.parse(kv.store.get(KV_MODELS_STATUS_KEY)!);
    };
    const during = await publish(NOW);
    expect(read.mock.calls.filter(([key]) => key === KV_PROVIDER_MANUAL_PAUSES_KEY)).toHaveLength(1);
    // Gateway routing and status and the web directory apply pauses on read.
    // Caching a model-wide offline flag would outlive the one-minute pause.
    expect(during[solo.id].liveAvailable).toBe(true);
    expect(during[multi.id].activeProvider).toBe(primary.provider);
    expect(during[multi.id].liveAvailable).toBe(true);
    const after = await publish(pause.expiresAtMs);
    expect(after[solo.id].liveAvailable).toBe(true);
    expect(after[multi.id].activeProvider).toBe(primary.provider);
  });

  it.each(['scheduled', 'direct'])('retains the prior %s status when pauses cannot be confirmed', async mode => {
    const options = await fixture();
    await prove(options, NOW);
    const kv = options.env.GATEWAY_KV;
    const status = kv.store.get(KV_MODELS_STATUS_KEY);
    kv.store.set(KV_PROVIDER_MANUAL_PAUSES_KEY, '{');
    const result = mode === 'scheduled'
      ? await runScheduledTask({ ...options, cron: CRON_COMPACT_BATCH })
      : await runBatchCompaction(options);
    expect(result.modelsPublished).toBe(0);
    expect(kv.store.get(KV_MODELS_STATUS_KEY)).toBe(status);
  });

  it('finishes a scheduled checkpoint even when every KV read stalls', async () => {
    const options = await fixture();
    const kv = options.env.GATEWAY_KV;
    await options.store.appendLogEntriesBatch([{
      receiptId: 'rcpt_pending_000000000001', leafHashHex: 'a'.repeat(64), payloadJson: '{}',
    }]);
    let reachedCompaction!: () => void;
    const secondBatch = new Promise<void>(resolve => { reachedCompaction = resolve; });
    kv.get = key => {
      if (key === KV_MODELS_STATUS_KEY) reachedCompaction();
      return new Promise(() => {});
    };
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const job = runScheduledTask({ ...options, cron: CRON_COMPACT_BATCH });
      // Allow WebCrypto to sign the durable checkpoint between the two independent KV batches.
      await vi.advanceTimersByTimeAsync(1_501);
      await secondBatch;
      await vi.advanceTimersByTimeAsync(1_501);
      expect(await Promise.race([job, Promise.resolve(null)])).toMatchObject({
        treeSize: 1, receiptsCompacted: 1, probesExecuted: 0, modelsPublished: 0, kvWrites: 0,
      });
      expect(await options.store.getCheckpoint()).toMatchObject({ treeSize: 1 });
      expect(kv.putCounts.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['', '{'])('keeps the previous status if saved health is corrupt (%j)', async raw => {
    const options = await fixture();
    const kv = options.env.GATEWAY_KV;
    await prove(options, NOW);
    const previous = kv.store.get(KV_MODELS_STATUS_KEY);
    kv.store.set(KV_MODELS_HEALTH_KEY, raw);
    expect(await runScheduledTask({ ...options, cron: CRON_COMPACT_BATCH }))
      .toMatchObject({ modelsPublished: 0 });
    expect(kv.store.get(KV_MODELS_STATUS_KEY)).toBe(previous);
    expect(kv.store.get(KV_MODELS_HEALTH_KEY)).toBe(raw);
  });

  it('counts only acknowledged KV writes and returns if status and incident puts stall', async () => {
    const options = await fixture();
    await prove(options, NOW);
    let reachedWrite!: () => void;
    const writing = new Promise<void>(resolve => { reachedWrite = resolve; });
    const put = vi.spyOn(options.env.GATEWAY_KV, 'put').mockImplementation(() => {
      reachedWrite();
      return new Promise(() => {});
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const job = runBatchCompaction(options);
      await writing;
      expect(put).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1_501);
      expect(await Promise.race([job, Promise.resolve(null)])).toMatchObject({
        treeSize: 1, modelsPublished: 0, kvWrites: 0,
      });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('records a live proof durably when the optional history read stalls', async () => {
    const options = await fixture();
    const kv = options.env.GATEWAY_KV;
    let reachedHistory!: () => void;
    const reading = new Promise<void>(resolve => { reachedHistory = resolve; });
    kv.get = key => {
      if (key !== KV_VERIFIER_STATE_KEY) return Promise.resolve(null);
      reachedHistory();
      return new Promise(() => {});
    };
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const job = prove(options, NOW);
      await reading;
      await vi.advanceTimersByTimeAsync(1_501);
      const proof = await Promise.race([job, Promise.resolve(null)]);
      expect(proof).not.toBeNull();
      expect(await options.store.getModelChallengeStates(iso(NOW - 1))).toMatchObject([
        { receiptId: proof!.receipt.receiptId },
      ]);
      expect(kv.putCounts.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Audit #5 public challenge state', () => {
  it('does not inherit another model’s traffic through a miskeyed snapshot', async () => {
    const options = await fixture();
    const kv = options.env.GATEWAY_KV;
    await prove(options, NOW - 60_000, true);
    await runBatchCompaction(options);
    const other = 'google/gemma-4-31b-it:free';
    const record = published(options);
    expect(record.passive.observedCalls24h).toBe(1);
    kv.store.set(KV_MODELS_STATUS_KEY, JSON.stringify({ [other]: record }));
    await prove(options, NOW, false, other);
    const latest = JSON.parse(kv.store.get(KV_MODELS_STATUS_KEY)!);
    expect(latest[other].passive.observedCalls24h).toBe(0);
  });

  it.each([1, 2])('does not rewind a newer compaction seen only on KV read %i', async visible => {
    const options = await fixture();
    const kv = options.env.GATEWAY_KV;
    const run = (nowMs: number, live: boolean) => runBatchCompaction({
      ...options, nowMs,
      preloadedCatalog: {
        providers: new Map(), modelLiveOverrides: new Map([[modelId, live]]), quantizations: new Map(),
      },
    });
    await run(NOW, true);
    const stale = kv.store.get(KV_MODELS_STATUS_KEY)!;
    await run(NOW + 60_000, false);
    const newer = kv.store.get(KV_MODELS_STATUS_KEY)!;
    expect(published(options).verificationState).toBe('offline');
    let reads = 0;
    const get = kv.get.bind(kv);
    const mock = vi.spyOn(kv, 'get').mockImplementation(async key =>
      key === KV_MODELS_STATUS_KEY && ++reads !== visible ? stale : get(key),
    );
    const late = await run(NOW + 30_000, true);
    expect(late.modelsPublished).toBe(0);
    expect(kv.store.get(KV_MODELS_STATUS_KEY)).toBe(newer);
    mock.mockRestore();
    expect((await run(NOW + 90_000, true)).modelsPublished).toBeGreaterThan(0);
    expect(published(options).liveAvailable).toBe(true);
  });

  it.each(['before', 'during'])('retains a second model whose proof arrived %s a cold KV write', async when => {
    const options = await fixture();
    const kv = options.env.GATEWAY_KV;
    const second = 'google/gemma-4-31b-it:free';
    let otherId: string;
    if (when === 'before') {
      otherId = (await prove(options, NOW - 60_000, false, second)).receipt.receiptId;
      kv.store.delete(KV_MODELS_STATUS_KEY);
      kv.putCounts.clear();
    } else {
      const put = kv.put.bind(kv);
      vi.spyOn(kv, 'put').mockImplementationOnce(async (key, value, meta) => {
        otherId = (await prove(options, NOW + 1, false, second)).receipt.receiptId;
        await put(key, value, meta);
      });
    }
    const mine = await prove(options, NOW);
    expect(published(options).challengeReceiptId).toBe(mine.receipt.receiptId);
    const raw = JSON.parse(kv.store.get(KV_MODELS_STATUS_KEY)!);
    expect(ModelStatusRecordSchema.parse(raw[second])).toMatchObject({
      modelId: second, latestReceiptId: otherId!, challengeReceiptId: otherId!,
      passive: { observedCalls24h: 0 }, hourly24h: [],
    });
    if (when === 'before') expect(kv.putCounts.get(KV_MODELS_STATUS_KEY)).toBe(1);
  });

  it('does not reintroduce a dangling challenge or a private proof on cold KV', async () => {
    const options = await fixture();
    const kv = options.env.GATEWAY_KV;
    const second = 'google/gemma-4-31b-it:free';
    await prove(options, NOW - 60_000, false, second);
    await options.store.deleteExpiredReceipts('2999-01-01T00:00:00.000Z');
    await prove(options, NOW - 1, true, second);
    kv.store.delete(KV_MODELS_STATUS_KEY);
    await prove(options, NOW);
    expect(JSON.parse(kv.store.get(KV_MODELS_STATUS_KEY)!)[second]).toBeUndefined();
  });

  it('updates the challenge without replacing a newer passive receipt', async () => {
    const options = await fixture();
    const traffic = await prove(options, NOW + 60_000, true);
    await runBatchCompaction({ ...options, nowMs: NOW + 60_000 });
    const challenge = await prove(options, NOW + 30_000);
    expect(published(options)).toMatchObject({
      latestReceiptId: traffic.receipt.receiptId,
      latestReceiptAt: iso(NOW + 60_000),
      challengeReceiptId: challenge.receipt.receiptId,
      challengeReceiptAt: iso(NOW + 30_000),
    });
  });

  it('#33 persists public proofs before KV, rejecting late older proofs and ignoring private ones', async () => {
    const options = await fixture();
    const latest = await prove(options, NOW);
    await prove(options, NOW - 60_000);
    await prove(options, NOW + 60_000, true);
    expect(published(options).challengeReceiptId).toBe(latest.receipt.receiptId);
    expect(await options.store.getModelChallengeStates(iso(NOW - 60_000))).toMatchObject([
      {
        modelId,
        receiptId: latest.receipt.receiptId,
        trustScore: { total: 30, fidelityScore: 0 },
      },
    ]);
  });

  it('#32 restores the original score and reference when KV reads and writes fail', async () => {
    const options = await fixture();
    const kv = options.env.GATEWAY_KV;
    const get = vi.spyOn(kv, 'get').mockImplementation(async (key) => {
      if (key === KV_MODELS_STATUS_KEY) throw new Error('KV unavailable');
      return null;
    });
    const proof = await prove(options, NOW - 30 * 60_000);
    expect(kv.store.has(KV_MODELS_STATUS_KEY)).toBe(false);
    await runBatchCompaction(options);
    expect(published(options)).toMatchObject({
      verificationState: 'challenge-verified',
      challengeReceiptId: proof.receipt.receiptId,
      trustScore: { total: 25, fidelityScore: 0 },
    });
    get.mockRestore();
    kv.store.delete(KV_MODELS_STATUS_KEY);
    vi.spyOn(kv, 'put').mockRejectedValueOnce(new Error('KV write unavailable'));
    expect((await runBatchCompaction(options)).kvWrites).toBe(0);
    await runBatchCompaction(options);
    expect(published(options).challengeReceiptId).toBe(proof.receipt.receiptId);
  });

  it('#32 handles synchronous KV failures and leaves unreadable cache entries alone', async () => {
    const options = await fixture();
    const kv = options.env.GATEWAY_KV;
    await prove(options, NOW);
    const original = kv.store.get(KV_MODELS_STATUS_KEY);
    vi.spyOn(kv, 'get').mockImplementation(() => {
      throw new Error('KV read failure');
    });
    const write = vi.spyOn(kv, 'put').mockImplementation(() => {
      throw new Error('KV write failure');
    });
    const result = await runBatchCompaction(options);
    expect(result.kvWrites).toBe(0);
    expect(result.modelsPublished).toBe(0);
    expect(result.stateCounts['challenge-verified']).toBe(1);
    expect(write).not.toHaveBeenCalled();
    expect(kv.store.get(KV_MODELS_STATUS_KEY)).toBe(original);
  });

  it('#32 preserves KV on simultaneous read failure while Merkle compaction continues', async () => {
    const options = await fixture();
    const kv = options.env.GATEWAY_KV;
    const proof = await prove(options, NOW - 60_000);
    const original = kv.store.get(KV_MODELS_STATUS_KEY);
    const { merkleIndex, merkleRoot, ...payload } = proof.receipt;
    await options.store.putReceipt({ ...payload, receiptId: 'rcpt_pending_000000000001' });
    vi.spyOn(kv, 'get').mockImplementation((key) => {
      if (key === KV_MODELS_STATUS_KEY) throw new Error('KV read failure');
      return Promise.resolve(null);
    });
    vi.spyOn(options.store, 'getModelChallengeStates').mockRejectedValue(
      new Error('D1 reader down'),
    );
    kv.putCounts.clear();
    const result = await runBatchCompaction(options);
    expect(result.receiptsCompacted).toBe(1);
    expect(result.checkpoint?.treeSize).toBe(2);
    expect(result.modelsPublished).toBe(0);
    expect(kv.putCounts.has(KV_MODELS_STATUS_KEY)).toBe(false);
    expect(kv.store.get(KV_MODELS_STATUS_KEY)).toBe(original);
  });

  it.each(['store', 'KV'] as const)(
    '#33 merges a concurrent newer proof visible only in %s',
    async (source) => {
      const options = await fixture();
      const kv = options.env.GATEWAY_KV;
      const first = await prove(options, NOW - 60_000);
      const original = kv.store.get(KV_MODELS_STATUS_KEY)!;
      const load = options.store.getReceiptsByIds.bind(options.store);
      let nextId = '';
      vi.spyOn(options.store, 'getReceiptsByIds').mockImplementationOnce(async (ids) => {
        const earlier = await load(ids);
        const next = await prove(options, NOW);
        nextId = next.receipt.receiptId;
        if (source === 'store') {
          kv.store.set(KV_MODELS_STATUS_KEY, original);
        } else {
          // Simulate a writer from before the challenge table rollout.
          await options.d1.prepare('DELETE FROM model_challenge_states').run();
        }
        return earlier;
      });
      const result = await runBatchCompaction(options);
      expect(nextId).not.toBe(first.receipt.receiptId);
      expect(published(options)).toMatchObject({
        verificationState: 'challenge-verified',
        challengeReceiptId: nextId,
        latestReceiptId: nextId,
      });
      expect(result.stateCounts['challenge-verified']).toBe(1);
      expect((await options.store.getModelChallengeStates(iso(NOW)))[0]?.receiptId).toBe(nextId);
    },
  );

  it('#33 repairs a write that was already in flight when the next proof was published', async () => {
    const options = await fixture();
    const kv = options.env.GATEWAY_KV;
    await prove(options, NOW - 60_000);
    const put = kv.put.bind(kv);
    let nextId = '';
    vi.spyOn(kv, 'put').mockImplementationOnce(async (key, value, metadata) => {
      const newer = await prove(options, NOW);
      nextId = newer.receipt.receiptId;
      return put(key, value, metadata);
    });
    await runBatchCompaction(options);
    expect(published(options).challengeReceiptId).toBe(nextId);
  });

  it.each(['offline', 'traffic-observed'] as const)(
    '#34 checks explicit evidence from %s even without a durable row',
    async (verificationState) => {
      const options = await fixture();
      const proof = await prove(options, NOW);
      const record = published(options);
      await options.d1.prepare('DELETE FROM model_challenge_states').run();
      options.env.GATEWAY_KV.store.set(
        KV_MODELS_STATUS_KEY,
        JSON.stringify({
          [modelId]: {
            ...record,
            verificationState,
            liveAvailable: verificationState !== 'offline',
            trustScore: null,
          },
        }),
      );
      await runBatchCompaction(options);
      expect(published(options)).toMatchObject({
        verificationState: 'traffic-observed',
        challengeReceiptId: proof.receipt.receiptId,
      });
      await options.store.deleteExpiredReceipts('2999-01-01T00:00:00.000Z');
      await runBatchCompaction(options);
      expect(published(options).challengeReceiptId).toBeUndefined();
    },
  );

  it('#34 migrates a KV-only proof, keeps score inputs offline, and rechecks the exact 24h cutoff', async () => {
    const options = await fixture();
    const proof = await prove(options, NOW);
    await options.d1.prepare('DELETE FROM model_challenge_states').run();
    const run = (nowMs: number, live: boolean) =>
      runBatchCompaction({
        ...options,
        nowMs,
        preloadedCatalog: {
          providers: new Map(),
          modelLiveOverrides: new Map([[modelId, live]]),
          quantizations: new Map(),
        },
      });
    await run(NOW, false);
    expect(published(options)).toMatchObject({
      verificationState: 'offline',
      trustScore: null,
      challengeReceiptId: proof.receipt.receiptId,
    });
    const traffic = await prove(options, NOW + 60_000, true);
    await run(NOW + 60_000, true);
    expect(published(options)).toMatchObject({
      verificationState: 'challenge-verified',
      trustScore: { total: 30, fidelityScore: 0 },
      challengeReceiptId: proof.receipt.receiptId,
      latestReceiptId: traffic.receipt.receiptId,
    });
    const cutoff = NOW + 86_400_000;
    await run(cutoff, true);
    expect(published(options).trustScore?.capReason).toBe('stale-over-60m');
    await run(cutoff + 1, true);
    expect(published(options).verificationState).toBe('traffic-observed');
    expect(published(options).challengeReceiptId).toBeUndefined();
  });
});
