// SPDX-License-Identifier: AGPL-3.0-only
import {
  base64ToBytes,
  buildConsistencyProof,
  bytesToBase64,
  bytesToHex,
  canonicalReceiptPayload,
  computeMerkleRoot,
  generateReceiptId,
  hashLeaf,
  hexToBytes,
  ModelStatusSnapshotSchema,
  parseTileBytes,
  sha256Hex,
  signReceipt,
  tilePathFor,
  verifyCheckpoint,
  verifyConsistencyProof,
  verifyInclusionProof,
  verifyReceipt,
} from '@wireseal/shared';
import { describe, expect, it, vi } from 'vitest';
import { KV_QUARANTINE_INCIDENTS_KEY } from '../cron/compactor.js';
import { resolveSigningKeyMaterial } from '../lib/crypto-keys.js';
import type { FetchLike } from '../lib/upstream-client.js';
import {
  appendReceiptToMerkleLog,
  buildInclusionProofFromTiles,
  DEFAULT_TLOG_ORIGIN,
  KV_MODELS_STATUS_KEY,
  KV_VERIFIER_STATE_KEY,
  loadVerifierState,
  MerkleAuditPublisher,
  mirrorCheckpointToGitHub,
} from '../merkle-publisher.js';
import { getLogprobBaseline } from '../probes/baselines.js';
import { runModelProbe } from '../probes/runner.js';
import { CRON_PRUNE_RECEIPTS, runScheduledTask } from '../scheduler.js';
import type { UpstreamInvoker, VerifierEnv } from '../types.js';
import {
  createInstrumentedKV,
  createMockTelemetryDb,
  createTestD1ReceiptStore,
  createTestEd25519Fixture,
  makeMockResponse,
} from './test-helpers.js';

function createTrackAInvoker(mode: 'pass' | 'fail-drift'): UpstreamInvoker {
  const baseline = getLogprobBaseline('intellect-4');
  let ltIndex = 0;

  return {
    async invoke(req) {
      // K2VV tool calls
      if (req.tools && req.tools.length > 0) {
        const lastMsg = req.messages[req.messages.length - 1]!;
        if (lastMsg.role === 'tool') {
          return makeMockResponse({ text: 'Trust Score 84 with 95 passed runs', finishReason: 'stop' });
        }
        const content = lastMsg.content ?? '';
        if (content.includes('Zurich')) {
          return makeMockResponse({
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: 'tc_1',
                type: 'function',
                function: {
                  name: 'get_weather_forecast',
                  arguments: JSON.stringify({ city: 'Zurich', units: 'celsius', days: 3 }),
                },
              },
            ],
          });
        }
        if (content.includes('audit ledger')) {
          return makeMockResponse({
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: 'tc_2',
                type: 'function',
                function: {
                  name: 'query_audit_ledger',
                  arguments: JSON.stringify({
                    model_id: 'prime-intellect/intellect-4:free',
                    window_hours: 24,
                    filters: { include_failures: true },
                  }),
                },
              },
            ],
          });
        }
        return makeMockResponse({ text: '84', finishReason: 'stop' });
      }

      // Single-token LT probes
      const promptSpec = baseline.prompts[ltIndex % baseline.prompts.length]!;
      ltIndex++;

      if (mode === 'fail-drift') {
        return makeMockResponse({
          text: ' wrong',
          modelServed: req.upstreamModelId,
          logprobs: [
            {
              token: ' wrong',
              logprob: -0.2,
              topLogprobs: [
                { token: ' wrong', logprob: -0.2 },
                { token: ' fake', logprob: -1.9 },
              ],
            },
          ],
        });
      }

      const ref = promptSpec.referenceTopLogprobs;
      return makeMockResponse({
        text: ref[0]!.token,
        modelServed: req.upstreamModelId,
        logprobs: [
          {
            token: ref[0]!.token,
            logprob: ref[0]!.logprob,
            topLogprobs: ref,
          },
        ],
      });
    },
  };
}

describe('C2SP Merkle Transparency Publisher & Real D1ReceiptStore', () => {
  it('counts acknowledged probe writes and refuses to seed empty state on a KV timeout', async () => {
    const { store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const env: VerifierEnv = { ENVIRONMENT: 'test', GATEWAY_KV: kv };
    const signingKeys = { ...(await createTestEd25519Fixture()), ephemeral: false };
    const publisher = await MerkleAuditPublisher.create({ env, store, signingKeys });
    await publisher.publishProbeExecution(await runModelProbe({
      modelId: 'prime-intellect/intellect-4:free', env, signingKeys,
      invoker: createTrackAInvoker('pass'), maxLogprobProbes: 4,
    }));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      vi.spyOn(kv, 'put').mockImplementationOnce(() => new Promise(() => {}));
      const writing = publisher.flush();
      await vi.advanceTimersByTimeAsync(1_501);
      expect(await Promise.race([writing, Promise.resolve(null)])).toBe(1);
      expect(kv.store.has(KV_VERIFIER_STATE_KEY)).toBe(true);
      kv.get = () => new Promise(() => {});
      const reading = expect(loadVerifierState(kv)).rejects.toThrow('KV deadline exceeded');
      await vi.advanceTimersByTimeAsync(1_501);
      await reading;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('appends BOTH passing and failing probes (zero cherry-picking), builds tiles/checkpoints, and verifies Ed25519 + inclusion + consistency proofs', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const mockDb = createMockTelemetryDb();
    const keyFixture = await createTestEd25519Fixture('wireseal-ed25519-tlog');

    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      GATEWAY_KV: kv,
      TLOG_ORIGIN: 'wireseal.dev/transparency/v1',
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    };

    const signingKeys = await resolveSigningKeyMaterial(env);
    const publisher = await MerkleAuditPublisher.create({
      env,
      store,
      signingKeys,
      dbWriter: mockDb,
    });

    // Run 1: PASS (prime-intellect/intellect-4:free uses Track A logprobs on OpenRouter)
    const execPass = await runModelProbe({
      modelId: 'prime-intellect/intellect-4:free',
      env,
      invoker: createTrackAInvoker('pass'),
      signingKeys,
      maxLogprobProbes: 4,
    });
    expect(execPass.probeResult.passed).toBe(true);
    const pub1 = await publisher.publishProbeExecution(execPass);

    expect(pub1.merkleIndex).toBe(0);
    expect(pub1.treeSize).toBe(1);
    expect(pub1.modelSnapshot.trustScore.total).toBeLessThanOrEqual(85);
    expect(pub1.modelSnapshot.trustScore.status).toBe('verified');
    expect(pub1.receipt.merkleIndex).toBe(0);
    expect(pub1.receipt.merkleRoot).toBe(pub1.rootHashBase64);

    // Run 2: FAIL (must STILL be committed to the immutable Merkle log!)
    const execFail = await runModelProbe({
      modelId: 'prime-intellect/intellect-4:free',
      env,
      invoker: createTrackAInvoker('fail-drift'),
      signingKeys,
      maxLogprobProbes: 4,
    });
    expect(execFail.probeResult.passed).toBe(false);
    const pub2 = await publisher.publishProbeExecution(execFail);

    expect(pub2.merkleIndex).toBe(1);
    expect(pub2.treeSize).toBe(2);
    expect(pub2.modelSnapshot.trustScore.total).toBeLessThanOrEqual(49);
    expect(pub2.modelSnapshot.trustScore.status).toBe('degraded');
    expect(pub2.modelSnapshot.consecutiveFailures).toBe(1);
    expect(pub2.quarantineTransition).toBeNull(); // Only 1 failure so far

    // Verify stored receipts & Ed25519 signatures from real D1
    const storedR1 = await store.getReceipt(pub1.receipt.receiptId);
    const storedR2 = await store.getReceipt(pub2.receipt.receiptId);
    expect(storedR1).not.toBeNull();
    expect(storedR2).not.toBeNull();
    expect(await verifyReceipt(storedR1!, keyFixture.publicKey)).toBe(true);
    expect(await verifyReceipt(storedR2!, keyFixture.publicKey)).toBe(true);

    // Verify C2SP checkpoint signature & treeSize === 2
    const checkpoint = await store.getCheckpoint('wireseal.dev/transparency/v1');
    expect(checkpoint).not.toBeNull();
    const verifiedCp = await verifyCheckpoint(
      checkpoint!.note,
      keyFixture.publicKey,
      'wireseal.dev/transparency/v1',
    );
    expect(verifiedCp.valid).toBe(true);
    expect(verifiedCp.treeSize).toBe(2);

    // Verify partial tile `tile/0/000.p/2` in D1 and inclusion proof for BOTH pass & fail leaves
    const tileBytes = await store.getTile(tilePathFor(0, 0, 2));
    expect(tileBytes).not.toBeNull();
    const tileHashes = parseTileBytes(tileBytes!);
    expect(tileHashes).toHaveLength(2);

    const entry0 = await store.getLogEntry(0);
    const entry1 = await store.getLogEntry(1);
    expect(entry0?.receiptId).toBe(pub1.receipt.receiptId);
    expect(entry1?.receiptId).toBe(pub2.receipt.receiptId);
    expect(mockDb.probeRuns[0]?.passed).toBe(true);
    expect(mockDb.probeRuns[1]?.passed).toBe(false);

    // Offline wireseal-verify parity: leaf hash MUST equal hashLeaf(canonicalReceiptPayload(corePayload))
    const { signature: _s0, merkleIndex: _m0, merkleRoot: _r0, ...core0 } = storedR1!;
    const { signature: _s1, merkleIndex: _m1, merkleRoot: _r1, ...core1 } = storedR2!;
    const recomputedLeaf0 = await hashLeaf(canonicalReceiptPayload(core0));
    const recomputedLeaf1 = await hashLeaf(canonicalReceiptPayload(core1));
    expect(bytesToHex(recomputedLeaf0)).toBe(entry0!.leafHashHex);
    expect(bytesToHex(recomputedLeaf1)).toBe(entry1!.leafHashHex);

    const proof0 = await buildInclusionProofFromTiles(store, 2, 0);
    const proof1 = await buildInclusionProofFromTiles(store, 2, 1);
    expect(
      await verifyInclusionProof(recomputedLeaf0, 0, 2, proof0, verifiedCp.rootHash!),
    ).toBe(true);
    expect(
      await verifyInclusionProof(recomputedLeaf1, 1, 2, proof1, verifiedCp.rootHash!),
    ).toBe(true);

    // Verify RFC 6962 append-only consistency proof from treeSize=1 to treeSize=2
    const consistencyProof = await buildConsistencyProof(tileHashes, 1);
    expect(
      await verifyConsistencyProof(
        1,
        2,
        base64ToBytes(pub1.rootHashBase64),
        base64ToBytes(pub2.rootHashBase64),
        consistencyProof,
      ),
    ).toBe(true);
  });

  it('crosses the 256-leaf C2SP tile boundary cleanly and matches reference computeMerkleRoot & verifyInclusionProof bit-for-bit', async () => {
    const { store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('wireseal-boundary-test');
    const signingKeys = await resolveSigningKeyMaterial({
      ENVIRONMENT: 'test',
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    });

    const allLeafHashes: Uint8Array[] = [];
    const totalLeaves = 260; // Crosses 256 -> full tile/0/000, tile/1/000.p/1, partial tile/0/001.p/4!
    let lastRootBase64 = '';
    const reqHash = await sha256Hex('req');
    const resHash = await sha256Hex('res');

    for (let i = 0; i < totalLeaves; i++) {
      const receipt = await signReceipt(
        {
          version: '1',
          receiptId: generateReceiptId(),
          issuedAt: '2026-12-20T22:00:00.000Z',
          keyId: keyFixture.keyId,
          modelRequested: 'google/gemma-4-31b-it:free',
          modelServed: 'google/gemma-4-31b-it:free',
          upstreamProvider: 'openrouter',
          upstreamRequestId: `req_${i}`,
          proofTier: 'T1-Audited',
          quotaSource: 'oauth-openrouter',
          stream: false,
          requestSha256: reqHash,
          responseSha256: resHash,
          promptTokens: 5,
          completionTokens: 1,
          ttftMs: 10,
          latencyMs: 10,
        },
        signingKeys.privateKey,
      );

      const { signature: _sig, ...corePayload } = receipt;
      allLeafHashes.push(await hashLeaf(canonicalReceiptPayload(corePayload)));

      const appended = await appendReceiptToMerkleLog({
        store,
        receipt,
        signingKeys,
        origin: 'wireseal.dev/transparency/v1',
      });
      lastRootBase64 = appended.rootHashBase64;
    }

    // Confirm exact full tile at level 0, promoted root at level 1, and partial tile 1 at level 0
    const fullTile0 = await store.getTile(tilePathFor(0, 0));
    const partialTile1 = await store.getTile(tilePathFor(0, 1, 4));
    const level1Tile = await store.getTile(tilePathFor(1, 0, 1));
    expect(fullTile0?.byteLength).toBe(256 * 32);
    expect(partialTile1?.byteLength).toBe(4 * 32);
    expect(level1Tile?.byteLength).toBe(32);

    // Compare tile-computed root with reference @wireseal/shared computeMerkleRoot over all 260 leaves
    const expectedRoot = await computeMerkleRoot(allLeafHashes);
    expect(lastRootBase64).toBe(bytesToBase64(expectedRoot));

    // Verify inclusion proofs at indices spanning before, at, and after the 256 boundary
    for (const checkIndex of [0, 1, 127, 255, 256, 259]) {
      const proof = await buildInclusionProofFromTiles(store, totalLeaves, checkIndex);
      const valid = await verifyInclusionProof(
        allLeafHashes[checkIndex]!,
        checkIndex,
        totalLeaves,
        proof,
        expectedRoot,
      );
      expect(valid).toBe(true);
    }
  }, 20_000);

  it('leaves newer, identical and unrecognized GitHub notes alone and bounds mirror requests', async () => {
    const note = (size: number) => DEFAULT_TLOG_ORIGIN + '\n' + size + '\nroot\n\nsigned\n';
    const checkpoint = {
      origin: DEFAULT_TLOG_ORIGIN, treeSize: 1, note: note(1), rootHashBase64: 'root', updatedAt: new Date().toISOString(),
    };
    for (const existing of [note(2), note(1), 'invalid', note(1).replace('root', 'different')]) {
      const methods: string[] = [];
      const ok = await mirrorCheckpointToGitHub({
        repo: 'wireseal/audit-log', token: '', checkpoint,
        fetchFn: async (_, init) => {
          methods.push(init?.method ?? 'GET');
          expect.soft(init?.signal).toBeInstanceOf(AbortSignal);
          return Response.json({ sha: 'previous', content: btoa(existing) });
        },
      });
      expect.soft(methods).toEqual(['GET']);
      expect.soft(ok).toBe(existing === checkpoint.note);
    }
  });

  it('mirrors signed C2SP checkpoint to GitHub audit repo when GITHUB_AUDIT_TOKEN & GITHUB_AUDIT_REPO are set', async () => {
    const { store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('wireseal-gh-test');
    const signingKeys = await resolveSigningKeyMaterial({
      ENVIRONMENT: 'test',
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    });

    const githubCalls: Array<{ url: string; method: string; body?: string }> = [];
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      githubCalls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });
      if (method === 'GET') {
        return Response.json({ sha: 'prev_sha_abc123', content: btoa(DEFAULT_TLOG_ORIGIN + '\n0\nroot\n\nsigned\n') });
      }
      return new Response(JSON.stringify({ content: { sha: 'new_sha_def456' } }), { status: 200 });
    };

    const receipt = await signReceipt(
      {
        version: '1',
        receiptId: generateReceiptId(),
        issuedAt: '2026-12-20T22:00:00.000Z',
        keyId: keyFixture.keyId,
        modelRequested: 'prime-intellect/intellect-4:free',
        modelServed: 'prime-intellect/intellect-4:free',
        upstreamProvider: 'openrouter',
        upstreamRequestId: 'req_gh',
        proofTier: 'T1-Audited',
        quotaSource: 'oauth-openrouter',
        stream: false,
        requestSha256: await sha256Hex('r1'),
        responseSha256: await sha256Hex('r2'),
        promptTokens: 10,
        completionTokens: 1,
        ttftMs: 25,
        latencyMs: 25,
      },
      signingKeys.privateKey,
    );

    const res = await appendReceiptToMerkleLog({
      store,
      receipt,
      signingKeys,
      githubMirror: {
        token: 'ghp_test_token',
        repo: 'wireseal/audit-log',
        branch: 'main',
        path: 'checkpoints/latest.txt',
        fetchFn: mockFetch,
      },
    });

    expect(res.githubMirrored).toBe(true);
    expect(githubCalls).toHaveLength(2);
    expect(githubCalls[0]?.method).toBe('GET');
    expect(githubCalls[1]?.method).toBe('PUT');
    expect(githubCalls[1]?.url).toBe(
      'https://api.github.com/repos/wireseal/audit-log/contents/checkpoints/latest.txt',
    );
    const putPayload = JSON.parse(githubCalls[1]!.body!) as { sha: string; content: string };
    expect(putPayload.sha).toBe('prev_sha_abc123');
    expect(Buffer.from(putPayload.content, 'base64').toString('utf8')).toBe(res.checkpoint.note);
  });
});

describe('Auto-Quarantine Circuit Breaker & Staggered Cron Scheduler', () => {
  it('flips route status to quarantined after 2 consecutive failures, records public quarantine event, and reinstates on recovery', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const mockDb = createMockTelemetryDb();
    const keyFixture = await createTestEd25519Fixture('wireseal-quarantine-test');

    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    };
    const signingKeys = await resolveSigningKeyMaterial(env);

    // Cycle 1: 1st failure -> degraded, NOT yet quarantined
    const pubA = await MerkleAuditPublisher.create({ env, store, signingKeys, dbWriter: mockDb });
    const fail1 = await runModelProbe({
      modelId: 'prime-intellect/intellect-4:free',
      env,
      invoker: createTrackAInvoker('fail-drift'),
      signingKeys,
      maxLogprobProbes: 3,
    });
    const out1 = await pubA.publishProbeExecution(fail1);
    await pubA.flush();

    expect(out1.modelSnapshot.status).toBe('degraded');
    expect(out1.modelSnapshot.consecutiveFailures).toBe(1);
    expect(out1.modelSnapshot.quarantinedProviders).toEqual([]);
    expect(out1.modelSnapshot.trustScore.total).toBeLessThanOrEqual(49);
    expect(out1.quarantineTransition).toBeNull();
    expect(mockDb.quarantineEvents).toHaveLength(0);

    // Cycle 2: 2nd consecutive failure -> AUTO-QUARANTINED!
    const pubB = await MerkleAuditPublisher.create({ env, store, signingKeys, dbWriter: mockDb });
    const fail2 = await runModelProbe({
      modelId: 'prime-intellect/intellect-4:free',
      env,
      invoker: createTrackAInvoker('fail-drift'),
      signingKeys,
      maxLogprobProbes: 3,
    });
    const out2 = await pubB.publishProbeExecution(fail2);
    await pubB.flush();

    expect(out2.modelSnapshot.status).toBe('quarantined');
    expect(out2.modelSnapshot.consecutiveFailures).toBe(2);
    expect(out2.modelSnapshot.quarantinedProviders).toEqual(['openrouter']);
    expect(out2.modelSnapshot.trustScore.total).toBeLessThanOrEqual(49);
    expect(out2.modelSnapshot.trustScore.capReason).toBe('quarantined');
    expect(out2.quarantineTransition?.action).toBe('quarantined');
    expect(mockDb.quarantineEvents).toHaveLength(1);
    expect(mockDb.quarantineEvents[0]?.action).toBe('quarantined');
    expect(mockDb.probeRuns).toHaveLength(2);

    // Confirm KV `models:status:latest` reflects quarantined state cleanly
    const kvRaw = await kv.get(KV_MODELS_STATUS_KEY);
    const kvStatuses = JSON.parse(kvRaw!) as Record<string, unknown>;
    const parsedKvSnap = ModelStatusSnapshotSchema.parse(
      kvStatuses['prime-intellect/intellect-4:free'],
    );
    expect(parsedKvSnap.status).toBe('quarantined');
    expect(parsedKvSnap.quarantinedProviders).toEqual(['openrouter']);

    // Cycle 3: Recovery pass -> reinstated, consecutiveFailures reset to 0!
    const pubC = await MerkleAuditPublisher.create({ env, store, signingKeys, dbWriter: mockDb });
    const pass3 = await runModelProbe({
      modelId: 'prime-intellect/intellect-4:free',
      env,
      invoker: createTrackAInvoker('pass'),
      signingKeys,
      maxLogprobProbes: 3,
    });
    const out3 = await pubC.publishProbeExecution(pass3);
    await pubC.flush();

    expect(out3.modelSnapshot.consecutiveFailures).toBe(0);
    expect(out3.modelSnapshot.quarantinedProviders).toEqual([]);
    expect(out3.quarantineTransition?.action).toBe('reinstated');
    expect(mockDb.quarantineEvents).toHaveLength(2);
    expect(mockDb.quarantineEvents[1]?.action).toBe('reinstated');
  });

  it('executes zero-token 15-min batch C2SP compaction with 1 KV write and prunes expired D1 receipts on 0 3 * * *', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const keyFixture = await createTestEd25519Fixture('wireseal-cron-test');

    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    };

    const signingKeys = await resolveSigningKeyMaterial(env);
    const nowIso = new Date().toISOString();
    const reqHash = await sha256Hex('cron-req');
    const resHash = await sha256Hex('cron-res');

    // Seed 2 un-merklized gateway receipts in D1
    for (let i = 0; i < 2; i++) {
      const receipt = await signReceipt(
        {
          version: '1',
          receiptId: generateReceiptId(),
          issuedAt: nowIso,
          keyId: keyFixture.keyId,
          modelRequested: 'prime-intellect/intellect-4:free',
          modelServed: 'prime-intellect/intellect-4:free',
          upstreamProvider: 'openrouter',
          upstreamRequestId: `or_cron_${i}`,
          proofTier: 'T1-Audited',
          quotaSource: 'oauth-openrouter',
          stream: false,
          requestSha256: reqHash,
          responseSha256: resHash,
          promptTokens: 20,
          completionTokens: 15,
          ttftMs: 42,
          latencyMs: 142,
          upstreamOrigin: 'https://openrouter.ai',
          upstreamModelRequested: 'prime-intellect/intellect-4:free',
          upstreamModelReturned: 'prime-intellect/intellect-4:free',
          silentSwapDetected: false,
          toolCallSafety: 'no-tools',
          zdrEnforced: true,
          privacyPolicy: 'zdr',
          failoverCount: 0,
          attemptedProviders: ['openrouter'],
        },
        signingKeys.privateKey,
      );
      await store.putReceipt(receipt);
    }

    const summary = await runScheduledTask({
      cron: '*/15 * * * *',
      env,
      store,
      signingKeys,
    });

    expect(summary.action).toBe('compact-batch');
    expect(summary.probesExecuted).toBe(0); // 100% Zero-Operator-AI-Spend!
    expect(summary.receiptsCompacted).toBe(2);
    expect(summary.treeSize).toBe(2);
    // Crucial KV Free 1k/day cap invariant: 1 write to models:status:latest + 1 seed write to quarantine:incidents:v1!
    expect(kv.putCounts.get(KV_MODELS_STATUS_KEY)).toBe(1);
    expect(kv.putCounts.get(KV_QUARANTINE_INCIDENTS_KEY)).toBe(1);
    expect(kv.putCounts.get(KV_VERIFIER_STATE_KEY)).toBeUndefined();
    expect(summary.kvWrites).toBe(2);

    // Insert an already-expired receipt into D1 directly and trigger daily `0 3 * * *` cleanup
    await d1
      .prepare(
        `INSERT INTO receipts (receipt_id, model_requested, model_served, upstream_provider, proof_tier, receipt_json, issued_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        'rcpt_expired0000000000000001',
        'google/gemma-4-31b-it:free',
        'google/gemma-4-31b-it:free',
        'openrouter',
        'T1-Audited',
        '{}',
        '2025-01-01T00:00:00.000Z',
        '2025-02-01T00:00:00.000Z',
      )
      .run();

    const pruneSummary = await runScheduledTask({
      cron: CRON_PRUNE_RECEIPTS,
      env,
      store,
    });

    expect(pruneSummary.action).toBe('prune-receipts');
    expect(pruneSummary.deletedExpiredReceipts).toBe(1);
    expect(pruneSummary.kvWrites).toBe(0);
    expect(bytesToHex(hexToBytes('0'.repeat(64)))).toHaveLength(64);
  });
});
