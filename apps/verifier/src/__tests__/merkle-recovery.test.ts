// SPDX-License-Identifier: AGPL-3.0-only
import { D1ReceiptStore, R2ReceiptStore, type R2BucketLike } from '@wireseal/db';
import {
  base64ToBytes,
  bytesToHex,
  canonicalReceiptPayload,
  generateReceiptId,
  hashLeaf,
  sha256Hex,
  signReceipt,
  tilePathFor,
  verifyCheckpoint,
  verifyInclusionProof,
  type WiresealReceipt,
} from '@wireseal/shared';
import { describe, expect, it, vi } from 'vitest';
import { runBatchCompaction } from '../cron/compactor.js';
import {
  appendReceiptsBatchToMerkleLog,
  appendReceiptToMerkleLog,
  buildInclusionProofFromTiles,
  DEFAULT_TLOG_ORIGIN,
  publishGenesisCheckpoint,
} from '../merkle-publisher.js';
import {
  createInstrumentedKV,
  createTestD1ReceiptStore,
  createTestEd25519Fixture,
} from './test-helpers.js';

async function makeSignedTestReceipt(
  keyFixture: Awaited<ReturnType<typeof createTestEd25519Fixture>>,
  seq: number,
): Promise<WiresealReceipt> {
  return signReceipt(
    {
      version: '1',
      receiptId: generateReceiptId(),
      issuedAt: new Date(Date.parse('2026-12-25T00:00:00.000Z') + seq * 1000).toISOString(),
      keyId: keyFixture.keyId,
      modelRequested: 'prime-intellect/intellect-4:free',
      modelServed: 'prime-intellect/intellect-4:free',
      upstreamProvider: 'openrouter',
      upstreamRequestId: `req_rec_${seq}`,
      proofTier: 'T1-Audited',
      quotaSource: 'oauth-openrouter',
      stream: false,
      requestSha256: await sha256Hex(`req-${seq}`),
      responseSha256: await sha256Hex(`res-${seq}`),
      promptTokens: 10,
      completionTokens: 5,
      ttftMs: 40,
      latencyMs: 100,
    },
    keyFixture.privateKey,
  );
}

function recoveryBucket(interrupt: () => boolean = () => false): R2BucketLike {
  const data = new Map<string, Uint8Array>();
  return {
    async put(key, value) {
      if (key === 'checkpoints/_latest.json' && interrupt()) throw new Error('latest write interrupted');
      data.set(key, typeof value === 'string' ? new TextEncoder().encode(value) :
        ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice() :
        new Uint8Array(value));
      return { etag: 'r2-test' };
    },
    async get(key) {
      const bytes = data.get(key);
      return bytes ? {
        key, etag: 'r2-test', text: async () => new TextDecoder().decode(bytes),
        arrayBuffer: async () => bytes.slice().buffer,
      } : null;
    },
    async delete(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) data.delete(key);
    },
    async list(options) {
      const keys = [...data.keys()].filter(k => k.startsWith(options?.prefix ?? '')).sort();
      return { objects: keys.map(key => ({ key })), truncated: false };
    },
  };
}

describe('F-16 C2SP Merkle Crash Recovery & Recursive Level >= 1 Partial Tile Reconstruction', () => {
  it.each(['d1', 'r2'])('recovers once across consecutive tile, checkpoint and marking failures on %s', async driver => {
    const bucket = recoveryBucket();
    const { d1 } = createTestD1ReceiptStore();
    const open = () => driver === 'd1' ? new D1ReceiptStore(d1) : new R2ReceiptStore(bucket);
    const signingKeys = { ...(await createTestEd25519Fixture()), ephemeral: false };
    const receipts = await Promise.all([0, 1, 2, 3].map(i => makeSignedTestReceipt(signingKeys, i)));
    const options = { env: { ENVIRONMENT: 'test' } as const, signingKeys, nowMs: Date.parse(receipts[3]!.issuedAt) };
    for (const receipt of receipts) await open().putReceipt(receipt);

    for (const phase of ['putTilesBatch', 'putCheckpoint', 'markReceiptsMerklized'] as const) {
      const store = open();
      vi.spyOn(store, phase).mockRejectedValueOnce(new Error(phase));
      await expect(runBatchCompaction({ ...options, store })).rejects.toThrow(phase);
      expect(await open().getTreeSize()).toBe(receipts.length);
      expect((await open().getCheckpoint())?.treeSize ?? 0).toBe(phase === 'markReceiptsMerklized' ? receipts.length : 0);
    }

    const store = open();
    const read = vi.spyOn(bucket, 'get');
    expect(await store.listUnmerklizedReceipts(4)).toEqual([]);
    if (driver === 'r2') expect(read.mock.calls.filter(([key]) => key === 'meta/tree-state.json')).toHaveLength(1);
    for (const [i, receipt] of receipts.entries()) {
      expect((await store.getReceipt(receipt.receiptId))?.merkleIndex).toBe(i);
    }
    const fresh = await makeSignedTestReceipt(signingKeys, 4);
    await store.putReceipt(fresh);
    const result = await runBatchCompaction({ ...options, store: open() });
    expect(result).toMatchObject({ treeSize: 5, receiptsCompacted: 1 });
    expect((await verifyCheckpoint(result.checkpoint!.note, signingKeys.publicKey, DEFAULT_TLOG_ORIGIN)).valid).toBe(true);
    expect((await runBatchCompaction({ ...options, store: open() })).receiptsCompacted).toBe(0);
  });

  it.each(['batch', 'cron'])('reports the signed tree size when the checkpoint read wins a race in %s', async path => {
    const { store } = createTestD1ReceiptStore();
    const signingKeys = { ...(await createTestEd25519Fixture()), ephemeral: false };
    const receipt = await makeSignedTestReceipt(signingKeys, 1);
    const { checkpoint } = await appendReceiptsBatchToMerkleLog({ store, signingKeys, receipts: [receipt] });
    vi.spyOn(store, 'getTreeSize').mockResolvedValueOnce(0);
    const result = path === 'batch'
      ? await appendReceiptsBatchToMerkleLog({ store, signingKeys, receipts: [] })
      : await runBatchCompaction({ store, signingKeys, env: { ENVIRONMENT: 'test' } });
    expect(result).toMatchObject({ treeSize: 1, checkpoint });
  });

  it('lets a new origin catch up in bounded ticks without moving the latest pointer backwards', async () => {
    const bucket = recoveryBucket();
    const store = new R2ReceiptStore(bucket);
    const signingKeys = { ...(await createTestEd25519Fixture()), ephemeral: false };
    const first = await makeSignedTestReceipt(signingKeys, 1);
    const second = await makeSignedTestReceipt(signingKeys, 2);
    const previous = await appendReceiptsBatchToMerkleLog({ store, signingKeys, receipts: [first, second] });
    expect(previous.checkpoint?.treeSize).toBe(2);

    const origin = 'wireseal.test/new-origin';
    const tick = () => runBatchCompaction({
      store: new R2ReceiptStore(bucket), signingKeys, batchLimit: 1,
      env: { ENVIRONMENT: 'test', TLOG_ORIGIN: origin },
      fetchFn: async () => new Response(null, { status: 503 }),
    });
    const partial = await tick();
    expect(partial.checkpoint).toMatchObject({ origin, treeSize: 1 });
    expect(await store.getCheckpoint()).toEqual(previous.checkpoint);
    expect(await store.getCheckpoint(origin)).toEqual(partial.checkpoint);
    const complete = await tick();
    expect(complete.checkpoint).toMatchObject({ origin, treeSize: 2, rootHashBase64: previous.checkpoint!.rootHashBase64 });
    expect(await store.getCheckpoint(DEFAULT_TLOG_ORIGIN)).toEqual(previous.checkpoint);
    expect(await store.getCheckpoint(origin)).toEqual(complete.checkpoint);
    await expect(store.putCheckpoint(partial.checkpoint!)).rejects.toThrow(/rollback/i);
  });

  it('repairs an interrupted R2 latest pointer before picking up pending receipts on the next tick', async () => {
    let interrupt = true;
    const bucket = recoveryBucket(() => interrupt);
    const store = new R2ReceiptStore(bucket);
    const signingKeys = { ...(await createTestEd25519Fixture()), ephemeral: false };
    const receipt = await makeSignedTestReceipt(signingKeys, 1);
    await store.putReceipt(receipt);
    const options = {
      env: { ENVIRONMENT: 'test' } as const, signingKeys, nowMs: Date.parse(receipt.issuedAt),
      fetchFn: async () => new Response(null, { status: 503 }),
    };
    await expect(runBatchCompaction({ ...options, store })).rejects.toThrow('latest write interrupted');
    const origin = await store.getCheckpoint(DEFAULT_TLOG_ORIGIN);
    expect(origin?.treeSize).toBe(1);
    expect(await store.getCheckpoint()).toBeNull();
    interrupt = false;
    const restarted = new R2ReceiptStore(bucket);
    const result = await runBatchCompaction({ ...options, store: restarted });
    expect(result.treeSize).toBe(1);
    expect(await restarted.getCheckpoint()).toEqual(origin);
    expect(await restarted.getTreeSize()).toBe(1);
    expect((await restarted.getReceipt(receipt.receiptId))?.merkleIndex).toBe(0);
    expect(await restarted.listUnmerklizedReceipts(1)).toEqual([]);
  });

  it.each([false, true])('adopts a larger concurrent checkpoint during batch or genesis publication (genesis=%s)', async genesis => {
    const { store } = createTestD1ReceiptStore();
    const signingKeys = { ...(await createTestEd25519Fixture()), ephemeral: false };
    const first = await makeSignedTestReceipt(signingKeys, 0);
    const second = await makeSignedTestReceipt(signingKeys, 1);
    if (!genesis) await store.putReceipt(first);
    const put = store.putCheckpoint.bind(store);
    vi.spyOn(store, 'putCheckpoint').mockImplementationOnce(async checkpoint => {
      await appendReceiptsBatchToMerkleLog({ store, signingKeys, receipts: [second] });
      await put(checkpoint);
    });
    const head = genesis
      ? await publishGenesisCheckpoint({ store, signingKeys })
      : (await appendReceiptsBatchToMerkleLog({ store, signingKeys, receipts: [first] })).checkpoint;
    expect(head).toEqual(await store.getCheckpoint());
    expect(head?.treeSize).toBe(genesis ? 1 : 2);
    if (!genesis) expect((await store.getReceipt(first.receiptId))?.merkleRoot).toBe(head?.rootHashBase64);
  });

  it.each([false, true])('proves a reused receipt under a racing checkpoint (recovering=%s)', async (recovering) => {
    const { store } = createTestD1ReceiptStore();
    const key = await createTestEd25519Fixture('concurrent-append');
    const signingKeys = { ...key, ephemeral: false };
    const receipt = await makeSignedTestReceipt(key, 0);
    const second = await makeSignedTestReceipt(key, 1);
    if (recovering) {
      const { signature: _sig, merkleIndex: _idx, merkleRoot: _root, ...core } = receipt;
      const payloadJson = canonicalReceiptPayload(core);
      await store.appendLogEntry({
        receiptId: receipt.receiptId, payloadJson, leafHashHex: bytesToHex(await hashLeaf(payloadJson)),
      });
    }
    const put = store.putCheckpoint.bind(store);
    vi.spyOn(store, 'putCheckpoint').mockImplementationOnce(async checkpoint => {
      await appendReceiptsBatchToMerkleLog({ store, signingKeys, receipts: [second] });
      await put(checkpoint);
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await appendReceiptToMerkleLog({ store, receipt, signingKeys });
      expect(result.merkleIndex).toBe(0);
      expect(result.treeSize).toBe(2);
      expect(result.inclusionProof.checkpointNote).toBe((await store.getCheckpoint())?.note);
      expect(await verifyInclusionProof(
        await hashLeaf((await store.getLogEntry(0))!.payloadJson), 0, 2,
        result.inclusionProof.hashesBase64.map(hash => base64ToBytes(hash)), result.rootHash,
      )).toBe(true);
    }
    expect(await store.getTreeSize()).toBe(2);
  });

  it('does not prematurely mark uncommitted tlog_entries ahead of checkpoint in listUnmerklizedReceipts, and rolls them forward cleanly without UNIQUE errors', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('wireseal-f16-recovery');

    const r0 = await makeSignedTestReceipt(keyFixture, 0);
    const r1 = await makeSignedTestReceipt(keyFixture, 1);
    await store.putReceipt(r0);
    await store.putReceipt(r1);

    const signingKeys = {
      privateKey: keyFixture.privateKey,
      publicKey: keyFixture.publicKey,
      keyId: keyFixture.keyId,
      publicJwk: keyFixture.publicJwk,
      ephemeral: false,
    };

    // 1. First compaction commits r0, r1 cleanly -> checkpoint treeSize = 2
    const batch1 = await appendReceiptsBatchToMerkleLog({
      store,
      receipts: [r0, r1],
      signingKeys,
    });
    expect(batch1.treeSize).toBe(2);

    // 2. Simulate a crashed compaction: r2 and r3 were inserted into `receipts` AND `tlog_entries` (indices 2, 3),
    //    plus r4 arrived in `receipts`, BEFORE checkpoint (still treeSize = 2) or markReceiptsMerklized ran!
    const r2 = await makeSignedTestReceipt(keyFixture, 2);
    const r3 = await makeSignedTestReceipt(keyFixture, 3);
    const r4 = await makeSignedTestReceipt(keyFixture, 4);
    await store.putReceipt(r2);
    await store.putReceipt(r3);
    await store.putReceipt(r4);

    for (const orphan of [r2, r3]) {
      const { signature: _sig, merkleIndex: _idx, merkleRoot: _root, ...core } = orphan;
      const payloadJson = canonicalReceiptPayload(core);
      const leafHashHex = bytesToHex(await hashLeaf(payloadJson));
      await store.appendLogEntry({
        receiptId: orphan.receiptId,
        leafHashHex,
        payloadJson,
        createdAt: orphan.issuedAt,
      });
    }
    expect(await store.getTreeSize()).toBe(4);
    expect((await store.getCheckpoint(DEFAULT_TLOG_ORIGIN))?.treeSize).toBe(2);

    // 3. listUnmerklizedReceipts MUST NOT stamp r2 or r3 with the stale treeSize=2 merkle_root!
    const unmerklized = await store.listUnmerklizedReceipts(10);
    expect(unmerklized.map((u) => u.receiptId)).toEqual([
      r2.receiptId,
      r3.receiptId,
      r4.receiptId,
    ]);

    // 4. Next compaction rolls forward indices 2 & 3, appends r4 at index 4, signs checkpoint treeSize=5, and marks all 3!
    const batch2 = await appendReceiptsBatchToMerkleLog({
      store,
      receipts: unmerklized.map((u) => u.receipt),
      signingKeys,
    });
    expect(batch2.treeSize).toBe(5);
    expect(batch2.appendedCount).toBe(3);

    const cp = await store.getCheckpoint(DEFAULT_TLOG_ORIGIN);
    expect(cp?.treeSize).toBe(5);
    const verifiedCp = await verifyCheckpoint(cp!.note, keyFixture.publicKey, DEFAULT_TLOG_ORIGIN);
    expect(verifiedCp.valid).toBe(true);

    // Verify all 5 receipts (0..4) have valid C2SP inclusion proofs under the treeSize=5 root!
    const allFive = [r0, r1, r2, r3, r4];
    for (let idx = 0; idx < allFive.length; idx++) {
      const stored = await store.getReceipt(allFive[idx]!.receiptId);
      expect(stored?.merkleIndex).toBe(idx);
      if (idx >= 2) {
        expect(stored?.merkleRoot).toBe(batch2.rootHashBase64);
      }
      const { signature: _s, merkleIndex: _i, merkleRoot: _r, ...core } = allFive[idx]!;
      const leafHash = await hashLeaf(canonicalReceiptPayload(core));
      const proof = await buildInclusionProofFromTiles(store, 5, idx);
      expect(
        await verifyInclusionProof(leafHash, idx, 5, proof, base64ToBytes(batch2.rootHashBase64!)),
      ).toBe(true);
    }

    // Verify SQLite had zero duplicate or skipped indices
    const countRow = await d1
      .prepare('SELECT COUNT(*) AS cnt FROM tlog_entries')
      .first<{ cnt: number }>();
    expect(countRow?.cnt).toBe(5);
  });

  it('recursively reconstructs missing level >= 1 partial upper C2SP tiles across >512 leaves', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('wireseal-f16-level1');
    const signingKeys = {
      privateKey: keyFixture.privateKey,
      publicKey: keyFixture.publicKey,
      keyId: keyFixture.keyId,
      publicJwk: keyFixture.publicJwk,
      ephemeral: false,
    };

    // Build 512 leaves (2 full level-0 tiles -> produces partial level-1 tile `tile/1/000.p/2`)
    const first512 = await Promise.all(
      Array.from({ length: 512 }, (_, i) => makeSignedTestReceipt(keyFixture, i)),
    );
    const res512 = await appendReceiptsBatchToMerkleLog({
      store,
      receipts: first512,
      signingKeys,
    });
    expect(res512.treeSize).toBe(512);
    const level1Partial2 = tilePathFor(1, 0, 2);
    expect(await store.getTile(level1Partial2)).not.toBeNull();

    // Simulate missing prior partial upper tile `tile/1/000.p/2` (and even delete `tile/0/000` so level-1 -> level-0 -> tlog_entries recursion runs!)
    await d1
      .prepare('DELETE FROM tlog_tiles WHERE tile_path IN (?, ?)')
      .bind(level1Partial2, tilePathFor(0, 0))
      .run();
    expect(await store.getTile(level1Partial2)).toBeNull();
    expect(await store.getTile(tilePathFor(0, 0))).toBeNull();

    // Append 256 more leaves (indices 512..767) -> promotes tile(0, 2) into level 1 offset 2 (`tile/1/000.p/3`),
    // which MUST recursively reconstruct `tile/1/000.p/2` from child level-0 tiles / tlog_entries!
    const next255 = await Promise.all(
      Array.from({ length: 255 }, (_, i) => makeSignedTestReceipt(keyFixture, 512 + i)),
    );
    const res767 = await appendReceiptsBatchToMerkleLog({
      store,
      receipts: next255,
      signingKeys,
    });
    expect(res767.treeSize).toBe(767);

    // Final leaf #767 via single-append `appendReceiptToMerkleLog` completes level-0 tile 2 -> promotes into level-1 offset 2!
    const leaf767 = await makeSignedTestReceipt(keyFixture, 767);
    const res768 = await appendReceiptToMerkleLog({
      store,
      receipt: leaf767,
      signingKeys,
    });
    expect(res768.treeSize).toBe(768);
    expect(await store.getTile(tilePathFor(1, 0, 3))).not.toBeNull();

    expect(await store.getTile(tilePathFor(0, 0))).not.toBeNull();
    expect(await store.getTile(level1Partial2)).not.toBeNull();

    // A public proof reader has no entry table or repair permission.
    vi.spyOn(store, 'getLogEntriesRange').mockRejectedValue(new Error('private log'));
    vi.spyOn(store, 'putTile').mockRejectedValue(new Error('read only'));
    for (const checkIdx of [0, 255, 256, 497, 511, 512, 767]) {
      const target =
        checkIdx < 512
          ? first512[checkIdx]!
          : checkIdx < 767
            ? next255[checkIdx - 512]!
            : leaf767;
      const { signature: _s, merkleIndex: _i, merkleRoot: _r, ...core } = target;
      const leafHash = await hashLeaf(canonicalReceiptPayload(core));
      const proof = await buildInclusionProofFromTiles(store, 768, checkIdx);
      expect(
        await verifyInclusionProof(leafHash, checkIdx, 768, proof, res768.rootHash),
      ).toBe(true);
    }
  });

  it('A8: runBatchCompaction rolls forward orphaned tlog_entries ahead of checkpoint even when unmerklized.length === 0', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('wireseal-a8-compactor-rollforward');
    const signingKeys = {
      privateKey: keyFixture.privateKey,
      publicKey: keyFixture.publicKey,
      keyId: keyFixture.keyId,
      publicJwk: keyFixture.publicJwk,
      ephemeral: false,
    };

    const r0 = await makeSignedTestReceipt(keyFixture, 0);
    const r1 = await makeSignedTestReceipt(keyFixture, 1);
    await store.putReceipt(r0);
    await store.putReceipt(r1);
    const batch1 = await appendReceiptsBatchToMerkleLog({
      store,
      receipts: [r0, r1],
      signingKeys,
    });
    expect(batch1.treeSize).toBe(2);

    // Simulate orphaned tlog_entries (indices 2, 3) whose receipts rows were already pruned / absent
    const r2 = await makeSignedTestReceipt(keyFixture, 2);
    const r3 = await makeSignedTestReceipt(keyFixture, 3);
    for (const orphan of [r2, r3]) {
      const { signature: _sig, merkleIndex: _idx, merkleRoot: _root, ...core } = orphan;
      const payloadJson = canonicalReceiptPayload(core);
      const leafHashHex = bytesToHex(await hashLeaf(payloadJson));
      await store.appendLogEntry({
        receiptId: orphan.receiptId,
        leafHashHex,
        payloadJson,
        createdAt: orphan.issuedAt,
      });
    }

    expect(await store.listUnmerklizedReceipts(50)).toHaveLength(0);
    expect(await store.getTreeSize()).toBe(4);
    expect((await store.getCheckpoint(DEFAULT_TLOG_ORIGIN))?.treeSize).toBe(2);

    const kv = createInstrumentedKV();
    const summary = await runBatchCompaction({
      env: {
        ENVIRONMENT: 'test',
        TLOG_ORIGIN: DEFAULT_TLOG_ORIGIN,
        GATEWAY_KV: kv,
      },
      store,
      signingKeys,
      nowMs: Date.parse('2026-12-25T02:00:00.000Z'),
    });

    expect(summary.treeSize).toBe(4);
    expect(summary.checkpointUpdated).toBe(true);
    expect(summary.receiptsCompacted).toBe(2);

    const cp = await store.getCheckpoint(DEFAULT_TLOG_ORIGIN);
    expect(cp?.treeSize).toBe(4);
    const verified = await verifyCheckpoint(cp!.note, keyFixture.publicKey, DEFAULT_TLOG_ORIGIN);
    expect(verified.valid).toBe(true);

    // Verify all 4 leaves (0..3) have valid C2SP inclusion proofs under the rolled-forward treeSize=4 root!
    const allFour = [r0, r1, r2, r3];
    for (let idx = 0; idx < allFour.length; idx++) {
      const { signature: _s, merkleIndex: _i, merkleRoot: _r, ...core } = allFour[idx]!;
      const leafHash = await hashLeaf(canonicalReceiptPayload(core));
      const proof = await buildInclusionProofFromTiles(store, 4, idx);
      expect(
        await verifyInclusionProof(leafHash, idx, 4, proof, base64ToBytes(cp!.rootHashBase64)),
      ).toBe(true);
    }

    const cnt = await d1.prepare('SELECT COUNT(*) AS cnt FROM tlog_entries').first<{ cnt: number }>();
    expect(cnt?.cnt).toBe(4);
  });

  it('retries runBatchCompaction cleanly on concurrent tlog_entries.receipt_id UNIQUE collision', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('wireseal-w6-concurrent-compact');
    const signingKeys = {
      privateKey: keyFixture.privateKey,
      publicKey: keyFixture.publicKey,
      keyId: keyFixture.keyId,
      publicJwk: keyFixture.publicJwk,
      ephemeral: false,
    };

    const r0 = await makeSignedTestReceipt(keyFixture, 0);
    await store.putReceipt(r0);

    const origAppendBatch = store.appendLogEntriesBatch.bind(store);
    let injected = false;
    vi.spyOn(store, 'appendLogEntriesBatch').mockImplementationOnce(async (entries) => {
      // Simulate another worker committing r0 into tlog_entries between listUnmerklizedReceipts
      // and appendLogEntriesBatch, matching production Sentry WIRESEAL-6.
      if (!injected) {
        injected = true;
        await origAppendBatch(entries);
      }
      throw new Error(
        'D1_ERROR: UNIQUE constraint failed: tlog_entries.receipt_id: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_UNIQUE)',
      );
    });

    const kv = createInstrumentedKV();
    const summary = await runBatchCompaction({
      env: {
        ENVIRONMENT: 'test',
        TLOG_ORIGIN: DEFAULT_TLOG_ORIGIN,
        GATEWAY_KV: kv,
      },
      store,
      signingKeys,
      nowMs: Date.parse('2026-12-26T13:01:02.000Z'),
    });

    expect(injected).toBe(true);
    expect(summary.treeSize).toBe(1);
    expect(summary.receiptsCompacted).toBe(1);
    expect(summary.checkpointUpdated).toBe(true);
    expect(await store.listUnmerklizedReceipts(10)).toHaveLength(0);
    const cnt = await d1.prepare('SELECT COUNT(*) AS cnt FROM tlog_entries').first<{ cnt: number }>();
    expect(cnt?.cnt).toBe(1);
  });

  it('rethrows persistent tlog_entries.receipt_id UNIQUE errors after bounded retries', async () => {
    const { store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('wireseal-w6-persistent-dup');
    const signingKeys = {
      privateKey: keyFixture.privateKey,
      publicKey: keyFixture.publicKey,
      keyId: keyFixture.keyId,
      publicJwk: keyFixture.publicJwk,
      ephemeral: false,
    };

    const r0 = await makeSignedTestReceipt(keyFixture, 0);
    await store.putReceipt(r0);

    const spy = vi
      .spyOn(store, 'appendLogEntriesBatch')
      .mockRejectedValue(
        new Error(
          'D1_ERROR: UNIQUE constraint failed: tlog_entries.receipt_id: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_UNIQUE)',
        ),
      );

    await expect(
      runBatchCompaction({
        env: {
          ENVIRONMENT: 'test',
          TLOG_ORIGIN: DEFAULT_TLOG_ORIGIN,
          GATEWAY_KV: createInstrumentedKV(),
        },
        store,
        signingKeys,
        nowMs: Date.parse('2026-12-26T13:01:02.000Z'),
      }),
    ).rejects.toThrow(/UNIQUE constraint failed: tlog_entries\.receipt_id/);
    expect(spy).toHaveBeenCalledTimes(3);
  });
});
