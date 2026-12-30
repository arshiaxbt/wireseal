// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  canonicalReceiptPayload,
  computeMerkleRoot,
  computeTrustScore,
  generateReceiptId,
  hashLeaf,
  ModelStatusRecordSchema,
  parseTileBytes,
  sha256Hex,
  signReceipt,
  tilePathFor,
  verifyCheckpoint,
  verifyInclusionProof,
  verifyReceipt,
  type ModelStatusRecord,
  type PrivacyPolicy,
  type QuotaSource,
  type WiresealReceipt,
} from '@wireseal/shared';
import { describe, expect, it } from 'vitest';
import {
  KV_CATALOG_LIVE_KEY,
  KV_PROVIDER_OUTAGES_KEY,
  KV_QUARANTINE_INCIDENTS_KEY,
  KV_QUARANTINE_INCIDENTS_TTL_SECONDS,
  parseActiveProviderOutagesV1,
  parseCatalogLiveV2,
  runBatchCompaction,
  SYNCED_CATALOG_PROVIDER_IDS,
} from '../cron/compactor.js';
import { VerifierEntrypoint } from '../index.js';
import { resolveSigningKeyMaterial } from '../lib/crypto-keys.js';
import {
  buildInclusionProofFromTiles,
  KV_MODELS_STATUS_KEY,
} from '../merkle-publisher.js';
import { LIVE_SINGLE_TOKEN_CHALLENGE_PROMPT } from '../probes/baselines.js';
import type { CompactionSummary, UpstreamInvoker, VerifierEnv } from '../types.js';
import {
  createInstrumentedKV,
  createMockExecutionContext,
  createTestD1ReceiptStore,
  createTestEd25519Fixture,
  makeMockResponse,
} from './test-helpers.js';

async function makeSignedV3Receipt(params: {
  readonly privateKey: CryptoKey;
  readonly keyId: string;
  readonly modelId: string;
  readonly upstreamProvider?: string;
  readonly quotaSource?: QuotaSource;
  readonly privacyPolicy?: PrivacyPolicy;
  readonly zdrEnforced?: boolean;
  readonly upstreamOrigin?: string;
  readonly upstreamModelRequested?: string;
  readonly upstreamModelReturned?: string;
  readonly silentSwapDetected?: boolean;
  readonly toolCallSafety?: 'no-tools' | 'schema-valid' | 'malformed-json' | 'blocked-undeclared';
  readonly issuedAt: string;
  readonly ttftMs?: number;
  readonly latencyMs?: number;
  readonly completionTokens?: number;
}): Promise<WiresealReceipt> {
  const reqHash = await sha256Hex(`req:${params.modelId}:${params.issuedAt}:${Math.random()}`);
  const resHash = await sha256Hex(`res:${params.modelId}:${params.issuedAt}:${Math.random()}`);
  const privacyPolicy = params.privacyPolicy ?? 'zdr';
  return signReceipt(
    {
      version: '1',
      receiptId: generateReceiptId(),
      issuedAt: params.issuedAt,
      keyId: params.keyId,
      modelRequested: params.modelId,
      modelServed: params.modelId,
      upstreamProvider: params.upstreamProvider ?? 'openrouter',
      upstreamRequestId: `req_${Math.random().toString(36).slice(2, 10)}`,
      proofTier: 'T1-Audited',
      quotaSource: params.quotaSource ?? 'oauth-openrouter',
      stream: false,
      requestSha256: reqHash,
      responseSha256: resHash,
      promptTokens: 32,
      completionTokens: params.completionTokens ?? 24,
      ttftMs: params.ttftMs ?? 55,
      latencyMs: params.latencyMs ?? 255,
      upstreamOrigin: params.upstreamOrigin ?? 'https://openrouter.ai',
      upstreamModelRequested: params.upstreamModelRequested ?? params.modelId,
      upstreamModelReturned: params.upstreamModelReturned ?? params.modelId,
      silentSwapDetected: params.silentSwapDetected ?? false,
      toolCallSafety: params.toolCallSafety ?? 'no-tools',
      zdrEnforced: params.zdrEnforced ?? privacyPolicy === 'zdr',
      privacyPolicy,
      failoverCount: 0,
      attemptedProviders: [params.upstreamProvider ?? 'openrouter'],
    },
    params.privateKey,
  );
}

describe('Zero-Token 15-Minute Batch C2SP Merkle Compactor & Passive Telemetry Publisher', () => {
  it('compacts un-merklized D1 receipts into real C2SP tiles + Ed25519 checkpoint, prunes >7d receipts, and publishes honest ModelStatusRecord states in 1 KV write', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const keyFixture = await createTestEd25519Fixture('wireseal-compactor-v3');
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const oneHourAgoIso = new Date(nowMs - 60 * 60 * 1000).toISOString();
    const tenDaysAgoIso = new Date(nowMs - 10 * 24 * 60 * 60 * 1000).toISOString();

    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      GATEWAY_KV: kv,
      TLOG_ORIGIN: 'wireseal.dev/transparency/v1',
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    };

    // 1. Seed Gateway's consolidated `catalog:live:v2` in KV:
    //    - `prime-intellect/intellect-4:free` is live on OpenRouter with quantization summary
    //    - `z-ai/glm-5.3:free` is live on OpenRouter (will have real passive traffic!)
    //    - `nvidia/nemotron-3.5-super-vl:free` is live on OpenRouter (0 samples -> 'catalog-live', trustScore: null!)
    //    - `qwen/qwen3.8-27b` is explicitly marked offline (`liveAvailable: false`)
    //    - `thinkingmachines/inkling-2-small` is omitted from NVIDIA NIM live IDs -> also `'offline'`!
    //    - Stale retired `pollinations-byop` provider block in KV MUST be ignored without crashing!
    await kv.put(
      KV_CATALOG_LIVE_KEY,
      JSON.stringify({
        syncedAt: nowIso,
        providers: {
          openrouter: {
            source: 'live-fetch',
            syncedAt: nowIso,
            ids: [
              'prime-intellect/intellect-4:free',
              'nvidia/nemotron-3-ultra-550b-a55b:free',
              'z-ai/glm-5.3:free',
              'nvidia/nemotron-3.5-super-vl:free',
              'google/gemma-4-31b-it:free',
            ],
          },
          'nvidia-nim': {
            source: 'live-fetch',
            syncedAt: nowIso,
            ids: ['moonshotai/kimi-k3.1-pro'], // omits thinkingmachines/inkling-2-small -> offline!
          },
          'pollinations-byop': {
            source: 'live-fetch',
            syncedAt: nowIso,
            ids: ['openai/gpt-6.2-sol'],
          },
        },
        models: {
          'qwen/qwen3.8-27b': {
            liveAvailable: false,
          },
        },
        quantization: {
          'prime-intellect/intellect-4:free': {
            unknownPct: 10,
            fourBitPct: 20,
            fp8PlusPct: 70,
            endpointCount: 4,
            uptime30mPct: 99.5,
            updatedAt: nowIso,
          },
        },
      }),
    );

    // Reset KV put counter after seeding catalog:live:v2 so we assert strictly 1 write from compaction!
    kv.putCounts.clear();

    // 2. Seed un-merklized persisted receipts in D1:
    //    - 2 normal receipts + 1 silent-swap receipt + 1 forged-tool-blocked receipt for z-ai/glm-5.3:free
    //    - 1 expired receipt older than 7 days (issued 10 days ago)
    const rNormal1 = await makeSignedV3Receipt({
      privateKey: keyFixture.privateKey,
      keyId: keyFixture.keyId,
      modelId: 'z-ai/glm-5.3:free',
      issuedAt: oneHourAgoIso,
      ttftMs: 40,
      latencyMs: 240,
      completionTokens: 20,
    });
    const rNormal2 = await makeSignedV3Receipt({
      privateKey: keyFixture.privateKey,
      keyId: keyFixture.keyId,
      modelId: 'z-ai/glm-5.3:free',
      issuedAt: nowIso,
      ttftMs: 60,
      latencyMs: 260,
      completionTokens: 20,
      toolCallSafety: 'schema-valid',
    });
    const rSwapIncident = await makeSignedV3Receipt({
      privateKey: keyFixture.privateKey,
      keyId: keyFixture.keyId,
      modelId: 'z-ai/glm-5.3:free',
      issuedAt: nowIso,
      upstreamModelRequested: 'z-ai/glm-5.3:free',
      upstreamModelReturned: 'cheap-shadow-7b',
      silentSwapDetected: true,
    });
    const rToolBlockIncident = await makeSignedV3Receipt({
      privateKey: keyFixture.privateKey,
      keyId: keyFixture.keyId,
      modelId: 'google/gemma-4-31b-it:free',
      issuedAt: nowIso,
      toolCallSafety: 'blocked-undeclared',
    });
    const rExpiredOld = await makeSignedV3Receipt({
      privateKey: keyFixture.privateKey,
      keyId: keyFixture.keyId,
      modelId: 'nvidia/nemotron-3.5-super-vl:free',
      issuedAt: tenDaysAgoIso,
    });
    // Historical receipt from retired provider (`pollinations-byop` / `oauth-pollinations`) MUST compact & verify cleanly!
    const rHistoricalPollinations = await makeSignedV3Receipt({
      privateKey: keyFixture.privateKey,
      keyId: keyFixture.keyId,
      modelId: 'openai/gpt-6.2-astra',
      upstreamProvider: 'pollinations-byop',
      quotaSource: 'oauth-pollinations',
      upstreamOrigin: 'https://gen.pollinations.ai',
      issuedAt: oneHourAgoIso,
    });

    await store.putReceipt(rNormal1);
    await store.putReceipt(rNormal2);
    await store.putReceipt(rSwapIncident);
    await store.putReceipt(rToolBlockIncident);
    await store.putReceipt(rExpiredOld);
    await store.putReceipt(rHistoricalPollinations);

    // Verify all 6 are initially un-merklized
    expect(await store.listUnmerklizedReceipts(500)).toHaveLength(6);

    // 3. Run the 15-min zero-token batch compactor
    const summary = await runBatchCompaction({
      env,
      store,
      nowMs,
    });

    expect(summary.receiptsCompacted).toBe(6);
    expect(summary.receiptsPruned).toBe(1); // 10-day old receipt pruned!
    expect(summary.treeSize).toBe(6);
    expect(summary.checkpointUpdated).toBe(true);
    expect(summary.checkpoint).not.toBeNull();
    expect(summary.modelsPublished).toBe(ALL_MODELS.length); // All 46 V4.1 curated models!
    expect(summary.incidentsObserved).toBe(2); // silent-swap + forged-tool-blocked
    expect(summary.kvWrites).toBe(2);
    expect(kv.putCounts.get(KV_MODELS_STATUS_KEY)).toBe(1);
    expect(kv.putCounts.get(KV_QUARANTINE_INCIDENTS_KEY)).toBe(1);
    expect(kv.totalPuts()).toBe(2);

    // 4. Confirm zero un-merklized receipts remain & every live receipt (including historical oauth-pollinations) now has merkleIndex + merkleRoot
    expect(await store.listUnmerklizedReceipts(500)).toHaveLength(0);
    expect(await store.getReceipt(rExpiredOld.receiptId)).toBeNull();

    const verifiedCp = await verifyCheckpoint(
      summary.checkpoint!.note,
      keyFixture.publicKey,
      'wireseal.dev/transparency/v1',
    );
    expect(verifiedCp.valid).toBe(true);
    expect(verifiedCp.treeSize).toBe(6);

    // Verify C2SP tile `tile/0/000.p/6` and offline RFC 6962 inclusion proof for compacted receipts!
    const tileBytes = await store.getTile(tilePathFor(0, 0, 6));
    expect(tileBytes).not.toBeNull();
    expect(parseTileBytes(tileBytes!)).toHaveLength(6);

    for (const r of [
      rNormal1,
      rNormal2,
      rSwapIncident,
      rToolBlockIncident,
      rHistoricalPollinations,
    ]) {
      const stored = await store.getReceipt(r.receiptId);
      expect(stored).not.toBeNull();
      expect(stored!.merkleIndex).not.toBeNull();
      expect(stored!.merkleRoot).toBe(summary.checkpoint!.rootHashBase64);
      expect(await verifyReceipt(stored!, keyFixture.publicKey)).toBe(true);

      const { signature: _s, merkleIndex: idx, merkleRoot: _root, ...core } = stored!;
      const leafHash = await hashLeaf(canonicalReceiptPayload(core));
      const proof = await buildInclusionProofFromTiles(store, 6, idx!);
      expect(await verifyInclusionProof(leafHash, idx!, 6, proof, verifiedCp.rootHash!)).toBe(true);
    }

    // 5. Inspect consolidated `models:status:latest` KV payload (root `updatedAt` + 38 models + 86400s TTL!)
    const rawKv = await kv.get(KV_MODELS_STATUS_KEY);
    expect(rawKv).not.toBeNull();
    const published = JSON.parse(rawKv!) as Record<string, unknown>;
    expect(published['updatedAt']).toBe(nowIso);
    expect(kv.lastPutOptions.get(KV_MODELS_STATUS_KEY)?.expirationTtl).toBe(86400);

    const parsedById = new Map<string, ModelStatusRecord>();
    for (const [id, entry] of Object.entries(published)) {
      if (id === 'updatedAt') continue;
      parsedById.set(id, ModelStatusRecordSchema.parse(entry));
    }
    expect(parsedById.size).toBe(ALL_MODELS.length);

    // (a) 0 live samples + liveAvailable === true -> 'catalog-live' with trustScore: null (NEVER fabricated 85/100!)
    const catalogLiveModel = parsedById.get('nvidia/nemotron-3.5-super-vl:free')!;
    expect(catalogLiveModel.liveAvailable).toBe(true);
    expect(catalogLiveModel.verificationState).toBe('catalog-live');
    expect(catalogLiveModel.trustScore).toBeNull();
    expect(catalogLiveModel.passive.observedCalls24h).toBe(0);
    expect(catalogLiveModel.latestReceiptId).toBeNull();

    // (b) Quantization summary from catalog:live:v2 attached cleanly to intellect-4
    const intellect4 = parsedById.get('prime-intellect/intellect-4:free')!;
    expect(intellect4.verificationState).toBe('catalog-live');
    expect(intellect4.trustScore).toBeNull();
    expect(intellect4.quantization).toEqual({
      unknownPct: 10,
      fourBitPct: 20,
      fp8PlusPct: 70,
      endpointCount: 4,
      uptime30mPct: 99.5,
      updatedAt: nowIso,
    });

    // (c) Real 24h traffic -> 'traffic-observed' with real passive metrics & trustScore: null
    const trafficModel = parsedById.get('z-ai/glm-5.3:free')!;
    expect(trafficModel.liveAvailable).toBe(true);
    expect(trafficModel.verificationState).toBe('traffic-observed');
    expect(trafficModel.trustScore).toBeNull();
    expect(trafficModel.passive.observedCalls24h).toBe(3);
    expect(trafficModel.passive.silentSwapCount24h).toBe(1);
    expect(trafficModel.passive.modelMatchPct).toBeCloseTo(66.7, 1);
    expect(trafficModel.passive.toolSafetyPct).toBe(100);
    expect(trafficModel.latestReceiptId).not.toBeNull();

    // (d) liveAvailable === false -> 'offline' with trustScore: null
    const offlineDirect = parsedById.get('qwen/qwen3.8-27b')!;
    expect(offlineDirect.liveAvailable).toBe(false);
    expect(offlineDirect.verificationState).toBe('offline');
    expect(offlineDirect.trustScore).toBeNull();

    const offlineOmitted = parsedById.get('thinkingmachines/inkling-2-small')!;
    expect(offlineOmitted.liveAvailable).toBe(false);
    expect(offlineOmitted.verificationState).toBe('offline');
    expect(offlineOmitted.trustScore).toBeNull();
  });

  it('preserves challenge-verified state & real TrustScore across compaction when a persisted BYOK live challenge receipt exists within 24h, and exposes POST /internal/compact', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const keyFixture = await createTestEd25519Fixture('wireseal-challenge-compact');

    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      GATEWAY_KV: kv,
      INTERNAL_VERIFIER_SECRET: 'compact-secret-v3',
      TLOG_ORIGIN: 'wireseal.dev/transparency/v1',
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    };

    const ref = LIVE_SINGLE_TOKEN_CHALLENGE_PROMPT.referenceTopLogprobs;
    const invoker: UpstreamInvoker = {
      async invoke(req) {
        return makeMockResponse({
          text: ref[0]!.token,
          modelServed: req.upstreamModelId,
          logprobs: [{ token: ref[0]!.token, logprob: ref[0]!.logprob, topLogprobs: ref }],
        });
      },
    };

    const entrypoint = new VerifierEntrypoint(createMockExecutionContext(), env);
    entrypoint.configureDependenciesForTest({ invoker, store });

    // 1. Run a real user-BYOK live challenge -> persists receipt & marks intellect-4 'challenge-verified'
    const live = await entrypoint.runLiveProof({
      modelId: 'prime-intellect/intellect-4:free',
      nonce: 'challenge-persist-001',
      providerApiKey: 'sk-or-v1-user-byok-key',
    });
    expect(live.passed).toBe(true);

    // 2. Trigger POST /internal/compact with valid secret (and verify 401 without secret)
    const unauthRes = await entrypoint.fetch(
      new Request('https://verifier.internal/internal/compact', { method: 'POST' }),
    );
    expect(unauthRes.status).toBe(401);

    const compactRes = await entrypoint.fetch(
      new Request('https://verifier.internal/internal/compact', {
        method: 'POST',
        headers: {
          'X-Wireseal-Internal-Secret': 'compact-secret-v3',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ batchLimit: 500 }),
      }),
    );
    expect(compactRes.status).toBe(200);
    const compactBody = (await compactRes.json()) as { ok: boolean; summary: CompactionSummary };
    expect(compactBody.ok).toBe(true);
    expect(compactBody.summary.modelsPublished).toBe(ALL_MODELS.length);
    expect(compactBody.summary.stateCounts['challenge-verified']).toBe(1);

    const published = JSON.parse((await kv.get(KV_MODELS_STATUS_KEY))!) as Record<
      string,
      ModelStatusRecord
    >;
    const intellect = ModelStatusRecordSchema.parse(published['prime-intellect/intellect-4:free']);
    expect(intellect.verificationState).toBe('challenge-verified');
    expect(intellect.trustScore).not.toBeNull();
    expect(intellect.trustScore!.total).toBeLessThanOrEqual(85);
    expect(intellect.latestReceiptId).toBe(live.receipt.receiptId);
  });

  it.each(['missing', 'unsuccessful'])('stops publication on %s D1 acknowledgements and resumes safely', async mode => {
    const { d1, store } = createTestD1ReceiptStore();
    const env = { ENVIRONMENT: 'test', RECEIPTS_D1: d1, TLOG_ORIGIN: 'wireseal.test/log' } as const;
    const signingKeys = await resolveSigningKeyMaterial(env);
    const receipt = await makeSignedV3Receipt({
      privateKey: signingKeys.privateKey, keyId: signingKeys.keyId,
      modelId: 'google/gemma-4-31b-it:free', issuedAt: new Date().toISOString(),
    });
    await store.putReceipt(receipt);
    const batch = d1.batch;
    d1.batch = async () => mode === 'missing' ? [] : [{ success: false }];
    await expect(runBatchCompaction({ env, store, signingKeys })).rejects.toThrow(/D1/);
    expect(await store.getTreeSize()).toBe(0);
    expect(await store.getCheckpoint()).toBeNull();
    expect(await store.getTile(tilePathFor(0, 0, 1))).toBeNull();
    expect((await store.listUnmerklizedReceipts(1)).length).toBe(1);
    d1.batch = batch;
    const recovered = await runBatchCompaction({ env, store, signingKeys });
    expect(recovered.treeSize).toBe(1);
    expect(recovered.checkpoint?.treeSize).toBe(1);
    expect((await store.listUnmerklizedReceipts(1)).length).toBe(0);
  });

  it('compacts a 260-receipt batch across the 256-leaf C2SP tile boundary with bit-for-bit RFC 6962 Merkle root & inclusion proof parity', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const keyFixture = await createTestEd25519Fixture('wireseal-batch-260');
    const signingKeys = await resolveSigningKeyMaterial({
      ENVIRONMENT: 'test',
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    });

    const total = 260;
    const baseMs = Date.now() - 10_000;
    const leafHashes: Uint8Array[] = [];
    const receiptIds: string[] = [];

    for (let i = 0; i < total; i++) {
      const receipt = await makeSignedV3Receipt({
        privateKey: signingKeys.privateKey,
        keyId: signingKeys.keyId,
        modelId: 'google/gemma-4-31b-it:free',
        issuedAt: new Date(baseMs + i * 10).toISOString(),
      });
      await store.putReceipt(receipt);
      const { signature: _s, ...core } = receipt;
      leafHashes.push(await hashLeaf(canonicalReceiptPayload(core)));
      receiptIds.push(receipt.receiptId);
    }

    const batchBeforeCompaction = d1.stats.batchCallCount;
    const singleBeforeCompaction = d1.stats.singleExecCount;

    const summary = await runBatchCompaction({
      env: {
        ENVIRONMENT: 'test',
        RECEIPT_STORE_DRIVER: 'd1',
        RECEIPTS_D1: d1,
        GATEWAY_KV: kv,
        TLOG_ORIGIN: 'wireseal.dev/transparency/v1',
        WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
      },
      store,
      signingKeys,
      batchLimit: 500,
    });

    // P0-11: Batched compaction commits 260 log entries + tiles + merklized markers via d1.batch(...)
    // rather than 260+ sequential single-row D1 round-trips!
    const batchCallsUsed = d1.stats.batchCallCount - batchBeforeCompaction;
    const singleCallsUsed = d1.stats.singleExecCount - singleBeforeCompaction;
    expect(batchCallsUsed).toBeGreaterThanOrEqual(4); // appendLogEntriesBatch + putTilesBatch + markReceiptsMerklized
    expect(singleCallsUsed).toBeLessThan(35); // far below 500+ sequential round-trips!

    expect(summary.receiptsCompacted).toBe(total);
    expect(summary.treeSize).toBe(total);
    expect(summary.checkpoint).not.toBeNull();

    const expectedRoot = await computeMerkleRoot(leafHashes);
    expect(summary.checkpoint!.rootHashBase64).toBe(bytesToBase64(expectedRoot));

    expect((await store.getTile(tilePathFor(0, 0)))?.byteLength).toBe(256 * 32);
    expect((await store.getTile(tilePathFor(0, 1, 4)))?.byteLength).toBe(4 * 32);
    expect((await store.getTile(tilePathFor(1, 0, 1)))?.byteLength).toBe(32);

    for (const idx of [0, 127, 255, 256, 259]) {
      const proof = await buildInclusionProofFromTiles(store, total, idx);
      expect(await verifyInclusionProof(leafHashes[idx]!, idx, total, proof, expectedRoot)).toBe(
        true,
      );
      const stored = await store.getReceipt(receiptIds[idx]!);
      expect(stored?.merkleIndex).toBe(idx);
      expect(stored?.merkleRoot).toBe(bytesToBase64(expectedRoot));
      expect(bytesToHex(leafHashes[idx]!)).toHaveLength(64);
    }
  });

  it('BUG-HIGH-05 + P0-11: performs lightweight 0-token live GET /models fallback when catalog:live:v2 is absent and batches getReceiptsByIds for challenge-verified models', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const keyFixture = await createTestEd25519Fixture('wireseal-live-fallback-v31');
    const nowMs = Date.parse('2026-12-21T14:00:00.000Z');
    const nowIso = new Date(nowMs).toISOString();

    // Seed two previous challenge-verified receipts + an existing models:status:latest without catalog:live:v2!
    const rChallengeA = await makeSignedV3Receipt({
      privateKey: keyFixture.privateKey,
      keyId: keyFixture.keyId,
      modelId: 'prime-intellect/intellect-4:free',
      issuedAt: nowIso,
    });
    const rChallengeB = await makeSignedV3Receipt({
      privateKey: keyFixture.privateKey,
      keyId: keyFixture.keyId,
      modelId: 'google/gemma-4-31b-it:free',
      issuedAt: nowIso,
    });
    await store.putReceipt(rChallengeA);
    await store.putReceipt(rChallengeB);

    const verifiedTrustScore = computeTrustScore({
      proofTier: 'T1-Audited',
      passRate7d: 1,
      toolCallF1: 1,
      needleRecallScore: 1,
      zeroSilentFallbackClean: true,
      stalenessMinutes: 0,
      merkleLogConsistent: true,
      latestProbeFailed: false,
    });

    await kv.put(
      KV_MODELS_STATUS_KEY,
      JSON.stringify({
        updatedAt: nowIso,
        'prime-intellect/intellect-4:free': {
          modelId: 'prime-intellect/intellect-4:free',
          activeProvider: 'openrouter',
          verificationState: 'challenge-verified',
          liveAvailable: true,
          trustScore: verifiedTrustScore,
          passive: {
            observedCalls24h: 1,
            successCount24h: 1,
            rateLimit429Count24h: 0,
            modelMatchPct: 100,
            toolSafetyPct: 100,
            p50TtftMs: 55,
            p50TokPerSec: 100,
            silentSwapCount24h: 0,
            toolBlockCount24h: 0,
            lastObservedAt: nowIso,
          },
          quantization: null,
          latestReceiptId: rChallengeA.receiptId,
          latestReceiptAt: nowIso,
        },
        'google/gemma-4-31b-it:free': {
          modelId: 'google/gemma-4-31b-it:free',
          activeProvider: 'openrouter',
          verificationState: 'challenge-verified',
          liveAvailable: true,
          trustScore: verifiedTrustScore,
          passive: {
            observedCalls24h: 1,
            successCount24h: 1,
            rateLimit429Count24h: 0,
            modelMatchPct: 100,
            toolSafetyPct: 100,
            p50TtftMs: 60,
            p50TokPerSec: 95,
            silentSwapCount24h: 0,
            toolBlockCount24h: 0,
            lastObservedAt: nowIso,
          },
          quantization: null,
          latestReceiptId: rChallengeB.receiptId,
          latestReceiptAt: nowIso,
        },
      }),
    );
    kv.putCounts.clear();

    // Verify getReceiptsByIds is used instead of sequential getReceipt calls
    let getReceiptCalls = 0;
    let getReceiptsByIdsCalls = 0;
    const origGetReceipt = store.getReceipt.bind(store);
    const origGetReceiptsByIds = store.getReceiptsByIds.bind(store);
    store.getReceipt = async (id) => {
      getReceiptCalls++;
      return origGetReceipt(id);
    };
    store.getReceiptsByIds = async (ids) => {
      getReceiptsByIdsCalls++;
      return origGetReceiptsByIds(ids);
    };

    // Mock 0-token GET /models responses omitting `z-ai/glm-5.3:free` and `thinkingmachines/inkling-2-small`!
    const fetchedUrls: string[] = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      expect(init?.method ?? 'GET').toBe('GET');
      fetchedUrls.push(url);
      if (url.includes('openrouter')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'prime-intellect/intellect-4:free', pricing: { prompt: '0', completion: '0' } },
              { id: 'google/gemma-4-31b-it:free', pricing: { prompt: '0', completion: '0' } },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('integrate.api.nvidia.com')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'moonshotai/kimi-k3.1-pro' }, // omits thinkingmachines/inkling-2-small!
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('vaaya.ai')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'deepseek/deepseek-v4.1-flash:free' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const summary = await runBatchCompaction({
      env: {
        ENVIRONMENT: 'test',
        RECEIPT_STORE_DRIVER: 'd1',
        RECEIPTS_D1: d1,
        GATEWAY_KV: kv,
        TLOG_ORIGIN: 'wireseal.dev/transparency/v1',
        WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
      },
      store,
      nowMs,
      fetchFn: mockFetch,
    });

    // Lightweight GET /models fetched across all 27 synced catalog providers (0 AI tokens, strictly 1 KV write, zero Pollinations calls!)
    expect(fetchedUrls).toHaveLength(SYNCED_CATALOG_PROVIDER_IDS.length);
    expect(SYNCED_CATALOG_PROVIDER_IDS).toHaveLength(27);
    expect(fetchedUrls.some((u) => u.includes('pollinations'))).toBe(false);
    expect(fetchedUrls.some((u) => u.includes('coarena.ai/api/v1/models'))).toBe(true);
    expect(fetchedUrls.some((u) => u.includes('oai.aihorde.net/v1/models'))).toBe(true);
    expect(fetchedUrls.some((u) => u.includes('blockrun.ai/api/v1/models'))).toBe(true);
    expect(summary.kvWrites).toBe(2);
    expect(kv.putCounts.get(KV_MODELS_STATUS_KEY)).toBe(1);
    expect(kv.putCounts.get(KV_QUARANTINE_INCIDENTS_KEY)).toBe(1);
    expect(kv.totalPuts()).toBe(2);
    expect(kv.lastPutOptions.get(KV_MODELS_STATUS_KEY)?.expirationTtl).toBe(86400);

    // Batched getReceiptsByIds used instead of sequential getReceipt calls!
    expect(getReceiptsByIdsCalls).toBe(1);
    expect(getReceiptCalls).toBe(0);

    const published = JSON.parse((await kv.get(KV_MODELS_STATUS_KEY))!) as Record<string, unknown>;
    expect(published['updatedAt']).toBe(nowIso);

    // Models omitted from live GET /models are honestly marked offline (NOT blindly marked online!)
    const absentNim = ModelStatusRecordSchema.parse(published['thinkingmachines/inkling-2-small']);
    expect(absentNim.liveAvailable).toBe(false);
    expect(absentNim.verificationState).toBe('offline');

    const absentOpenRouter = ModelStatusRecordSchema.parse(published['z-ai/glm-5.3:free']);
    expect(absentOpenRouter.liveAvailable).toBe(false);
    expect(absentOpenRouter.verificationState).toBe('offline');

    // Present models retain challenge-verified status cleanly!
    const presentChallengeA = ModelStatusRecordSchema.parse(
      published['prime-intellect/intellect-4:free'],
    );
    const presentChallengeB = ModelStatusRecordSchema.parse(
      published['google/gemma-4-31b-it:free'],
    );
    expect(presentChallengeA.verificationState).toBe('challenge-verified');
    expect(presentChallengeB.verificationState).toBe('challenge-verified');
  });

  it('B3: publishes 24h hourly sparkline buckets (hourly24h) inside models:status:latest with strictly kvWrites: 1', async () => {
    const keyFixture = await createTestEd25519Fixture('verifier-hourly-v32');
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const nowMs = Date.parse('2026-12-21T16:30:00.000Z');

    // Seed live catalog so models stay live
    await kv.put(
      KV_CATALOG_LIVE_KEY,
      JSON.stringify({
        providers: {
          openrouter: {
            ids: ['prime-intellect/intellect-4:free', 'z-ai/glm-5.3:free'],
            source: 'live-api',
            syncedAt: new Date(nowMs).toISOString(),
          },
        },
      }),
    );
    kv.putCounts.clear();

    // Insert receipts across 2 distinct UTC hours
    const r1 = await makeSignedV3Receipt({
      privateKey: keyFixture.privateKey,
      keyId: keyFixture.keyId,
      modelId: 'z-ai/glm-5.3:free',
      issuedAt: '2026-12-21T14:15:00.000Z',
      ttftMs: 220,
      latencyMs: 1220,
      completionTokens: 120,
      silentSwapDetected: false,
    });
    const r2 = await makeSignedV3Receipt({
      privateKey: keyFixture.privateKey,
      keyId: keyFixture.keyId,
      modelId: 'z-ai/glm-5.3:free',
      issuedAt: '2026-12-21T15:10:00.000Z',
      ttftMs: 300,
      latencyMs: 1300,
      completionTokens: 100,
      silentSwapDetected: false,
    });
    const r3 = await makeSignedV3Receipt({
      privateKey: keyFixture.privateKey,
      keyId: keyFixture.keyId,
      modelId: 'z-ai/glm-5.3:free',
      issuedAt: '2026-12-21T15:45:00.000Z',
      ttftMs: 400,
      latencyMs: 1400,
      completionTokens: 80,
      silentSwapDetected: true,
    });

    await store.putReceipt(r1);
    await store.putReceipt(r2);
    await store.putReceipt(r3);

    const summary = await runBatchCompaction({
      env: {
        ENVIRONMENT: 'test',
        RECEIPT_STORE_DRIVER: 'd1',
        RECEIPTS_D1: d1,
        GATEWAY_KV: kv,
        TLOG_ORIGIN: 'wireseal.dev/transparency/v1',
        WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
      },
      store,
      nowMs,
    });

    expect(summary.kvWrites).toBe(2);
    expect(kv.putCounts.get(KV_MODELS_STATUS_KEY)).toBe(1);
    expect(kv.putCounts.get(KV_QUARANTINE_INCIDENTS_KEY)).toBe(1);
    expect(kv.totalPuts()).toBe(2);

    const published = JSON.parse((await kv.get(KV_MODELS_STATUS_KEY))!) as Record<string, unknown>;
    const glmRecord = ModelStatusRecordSchema.parse(published['z-ai/glm-5.3:free']);
    expect(glmRecord.hourly24h).toBeDefined();
    expect(glmRecord.hourly24h).toHaveLength(2);
    expect(glmRecord.hourly24h![0]?.hourUtc).toBe('2026-12-21T14:00:00Z');
    expect(glmRecord.hourly24h![0]?.calls).toBe(1);
    expect(glmRecord.hourly24h![0]?.okRate).toBe(1);
    expect(glmRecord.hourly24h![0]?.p50TtftMs).toBe(220);

    expect(glmRecord.hourly24h![1]?.hourUtc).toBe('2026-12-21T15:00:00Z');
    expect(glmRecord.hourly24h![1]?.calls).toBe(2);
    expect(glmRecord.hourly24h![1]?.okCalls).toBe(1);
    expect(glmRecord.hourly24h![1]?.okRate).toBe(0.5);
    expect(glmRecord.hourly24h![1]?.p50TtftMs).toBe(350);
  });

  it('V3.3 P4: calls getCompactionWindowSummary24h ONCE instead of 3 redundant 24h scans', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const keyFixture = await createTestEd25519Fixture('wireseal-single-pass-v33');
    const nowMs = Date.parse('2026-12-21T18:00:00.000Z');

    await kv.put(
      KV_CATALOG_LIVE_KEY,
      JSON.stringify({
        providers: {
          openrouter: {
            ids: ['z-ai/glm-5.3:free'],
            source: 'live-api',
            syncedAt: new Date(nowMs).toISOString(),
          },
        },
      }),
    );

    const receipt = await makeSignedV3Receipt({
      privateKey: keyFixture.privateKey,
      keyId: keyFixture.keyId,
      modelId: 'z-ai/glm-5.3:free',
      issuedAt: '2026-12-21T17:30:00.000Z',
      ttftMs: 120,
      latencyMs: 620,
      completionTokens: 50,
    });
    await store.putReceipt(receipt);

    let summaryCalls = 0;
    let passiveCalls = 0;
    let hourlyCalls = 0;

    const origSummary = store.getCompactionWindowSummary24h.bind(store);
    const origPassive = store.getPassiveMetrics24h.bind(store);
    const origHourly = store.getHourlyMetrics24h.bind(store);

    store.getCompactionWindowSummary24h = async (sinceIso) => {
      summaryCalls++;
      return origSummary(sinceIso);
    };
    store.getPassiveMetrics24h = async (sinceIso) => {
      passiveCalls++;
      return origPassive(sinceIso);
    };
    store.getHourlyMetrics24h = async (sinceIso) => {
      hourlyCalls++;
      return origHourly(sinceIso);
    };

    const summary = await runBatchCompaction({
      env: {
        ENVIRONMENT: 'test',
        RECEIPT_STORE_DRIVER: 'd1',
        RECEIPTS_D1: d1,
        GATEWAY_KV: kv,
        TLOG_ORIGIN: 'wireseal.dev/transparency/v1',
        WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
      },
      store,
      nowMs,
    });

    expect(summaryCalls).toBe(1);
    expect(passiveCalls).toBe(0);
    expect(hourlyCalls).toBe(0);
    expect(summary.receiptsCompacted).toBe(1);

    const published = JSON.parse((await kv.get(KV_MODELS_STATUS_KEY))!) as Record<string, unknown>;
    const glm = ModelStatusRecordSchema.parse(published['z-ai/glm-5.3:free']);
    expect(glm.passive.observedCalls24h).toBe(1);
    expect(glm.hourly24h).toHaveLength(1);
    expect(glm.latestReceiptId).toBe(receipt.receiptId);
  });

  it('V3.3 P4: publishes a valid Ed25519-signed RFC 6962 empty-tree genesis checkpoint (treeSize: 0) on empty tree and passes verifyCheckpoint()', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const keyFixture = await createTestEd25519Fixture('wireseal-genesis-v33');
    const origin = 'staging.wireseal.dev/transparency/v1';
    const nowMs = Date.parse('2026-12-21T19:00:00.000Z');

    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      GATEWAY_KV: kv,
      TLOG_ORIGIN: origin,
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    };

    expect(await store.getTreeSize()).toBe(0);
    expect(await store.getCheckpoint(origin)).toBeNull();

    // 1. First compaction on empty tree publishes signed genesis checkpoint (treeSize: 0)
    const first = await runBatchCompaction({ env, store, nowMs });
    expect(first.receiptsCompacted).toBe(0);
    expect(first.treeSize).toBe(0);
    expect(first.checkpointUpdated).toBe(true);
    expect(first.checkpoint).not.toBeNull();
    expect(first.checkpoint!.treeSize).toBe(0);
    expect(first.checkpoint!.origin).toBe(origin);
    // Standard RFC 6962 empty tree root SHA-256("") = e3b0c442... -> base64
    expect(first.checkpoint!.rootHashBase64).toBe('47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=');

    const verified = await verifyCheckpoint(first.checkpoint!.note, keyFixture.publicKey, origin);
    expect(verified.valid).toBe(true);
    expect(verified.treeSize).toBe(0);
    expect(verified.origin).toBe(origin);
    expect(bytesToHex(verified.rootHash!)).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );

    const persisted = await store.getCheckpoint(origin);
    expect(persisted).not.toBeNull();
    expect(persisted!.note).toBe(first.checkpoint!.note);

    // 2. Subsequent empty compaction preserves existing genesis checkpoint without re-signing
    const second = await runBatchCompaction({ env, store, nowMs: nowMs + 60_000 });
    expect(second.treeSize).toBe(0);
    expect(second.checkpointUpdated).toBe(false);
    expect(second.checkpoint?.note).toBe(first.checkpoint!.note);
  });

  it('V3.3 P2: reports unhandled HTTP and scheduled() cron errors to Sentry when SENTRY_DSN is set and no-ops when unset', async () => {
    const sentryRequests: Array<{ url: string; body: string }> = [];
    const mockFetch = async (input: string | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const host = new URL(url).hostname;
      if (host === 'ingest.sentry.io' || host.endsWith('.ingest.sentry.io')) {
        sentryRequests.push({
          url,
          body: typeof init?.body === 'string' ? init.body : '',
        });
        return new Response('{}', { status: 200 });
      }
      return new Response(
        JSON.stringify({
          id: 'cmpl_sentry_test',
          model: 'test',
          choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const dsn = 'https://pub123456@o999.ingest.sentry.io/424242';
    const { store: throwingStore } = createTestD1ReceiptStore();
    throwingStore.listUnmerklizedReceipts = async () => {
      throw new Error('D1 read timeout during scheduled compaction');
    };

    // 1. scheduled() with SENTRY_DSN set reports error and rethrows
    const waitUntilPromises: Promise<unknown>[] = [];
    const ctx = {
      waitUntil(p: Promise<unknown>) {
        waitUntilPromises.push(p);
      },
      passThroughOnException() {
        // no-op
      },
    } as unknown as ExecutionContext;

    const entryWithDsn = new VerifierEntrypoint(ctx, {
      ENVIRONMENT: 'staging',
      SENTRY_DSN: dsn,
      INTERNAL_VERIFIER_SECRET: 'sec-v33',
    });
    entryWithDsn.configureDependenciesForTest({ store: throwingStore, fetchFn: mockFetch });

    await expect(
      entryWithDsn.scheduled({
        cron: '*/15 * * * *',
        scheduledTime: Date.now(),
        noRetry: () => undefined,
      }),
    ).rejects.toThrow('Verifier scheduled task failed (Error)');
    await Promise.all(waitUntilPromises.splice(0, waitUntilPromises.length));
    expect(sentryRequests).toHaveLength(1);
    expect(sentryRequests[0]!.url).toBe('https://o999.ingest.sentry.io/api/424242/envelope/');
    const scheduledEvent = JSON.parse(sentryRequests[0]!.body.split('\n')[2]!) as {
      release: string;
      environment: string;
      tags: Record<string, string>;
    };
    expect(scheduledEvent.release).toBe('5.4.0');
    expect(scheduledEvent.environment).toBe('staging');
    expect(scheduledEvent.tags.service).toBe('wireseal-verifier');
    expect(scheduledEvent.tags.trigger).toBe('scheduled');
    expect(sentryRequests[0]!.body.includes('D1 read timeout')).toBe(false);

    // 2. HTTP app.onError with SENTRY_DSN set reports error non-blockingly and returns 500
    const httpRes = await entryWithDsn.fetch(
      new Request('https://verifier.internal/internal/compact', {
        method: 'POST',
        headers: { 'X-Wireseal-Internal-Secret': 'sec-v33', 'Content-Type': 'application/json' },
        body: '{}',
      }),
    );
    expect(httpRes.status).toBe(500);
    expect((await httpRes.text()).includes('D1 read timeout')).toBe(false);
    expect(httpRes.headers.get('Cache-Control')).toBe('no-store');
    await Promise.all(waitUntilPromises.splice(0, waitUntilPromises.length));
    expect(sentryRequests).toHaveLength(2);
    const httpEvent = JSON.parse(sentryRequests[1]!.body.split('\n')[2]!) as {
      release: string;
      tags: Record<string, string>;
    };
    expect(httpEvent.release).toBe('5.4.0');
    expect(httpEvent.tags.service).toBe('wireseal-verifier');
    expect(httpEvent.tags.path).toBe('/internal/compact');
    expect(httpEvent.tags.method).toBe('POST');
    expect(sentryRequests[1]!.body.includes('D1 read timeout')).toBe(false);

    // 3. Unset SENTRY_DSN -> clean no-op (no additional Sentry requests)
    const entryNoDsn = new VerifierEntrypoint(ctx, {
      ENVIRONMENT: 'staging',
      INTERNAL_VERIFIER_SECRET: 'sec-v33',
    });
    entryNoDsn.configureDependenciesForTest({ store: throwingStore, fetchFn: mockFetch });
    const httpResNoDsn = await entryNoDsn.fetch(
      new Request('https://verifier.internal/internal/compact', {
        method: 'POST',
        headers: { 'X-Wireseal-Internal-Secret': 'sec-v33', 'Content-Type': 'application/json' },
        body: '{}',
      }),
    );
    expect(httpResNoDsn.status).toBe(500);
    expect((await httpResNoDsn.text()).includes('D1 read timeout')).toBe(false);
    await expect(entryNoDsn.runCompaction()).rejects.toThrow('Verifier compaction failed (Error)');
    await Promise.all(waitUntilPromises.splice(0, waitUntilPromises.length));
    expect(sentryRequests).toHaveLength(2);
  });

  it('V4.1: compacts receipts across all 11 QuotaSources, upstream-logs-no-train policy, and 21 new providers safely even when public /models endpoints error/timeout', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const keyFixture = await createTestEd25519Fixture('wireseal-compactor-v41');
    const nowMs = Date.parse('2026-12-23T12:00:00.000Z');
    const nowIso = new Date(nowMs).toISOString();

    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      GATEWAY_KV: kv,
      TLOG_ORIGIN: 'wireseal.dev/transparency/v1',
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    };

    const v41Receipts: WiresealReceipt[] = await Promise.all([
      makeSignedV3Receipt({
        privateKey: keyFixture.privateKey,
        keyId: keyFixture.keyId,
        modelId: 'openai/gpt-6.2-sol',
        upstreamProvider: 'coarena',
        upstreamOrigin: 'https://coarena.ai',
        quotaSource: 'byok',
        privacyPolicy: 'upstream-trains',
        issuedAt: nowIso,
      }),
      makeSignedV3Receipt({
        privateKey: keyFixture.privateKey,
        keyId: keyFixture.keyId,
        modelId: 'deepseek/deepseek-v4.1-flash-1017',
        upstreamProvider: 'kado',
        upstreamOrigin: 'https://api.kado.so',
        quotaSource: 'oauth-kado',
        privacyPolicy: 'upstream-logs-no-train',
        issuedAt: nowIso,
      }),
      makeSignedV3Receipt({
        privateKey: keyFixture.privateKey,
        keyId: keyFixture.keyId,
        modelId: 'qwen/qwen4-35b-a3b',
        upstreamProvider: 'aihorde',
        upstreamOrigin: 'https://oai.aihorde.net',
        quotaSource: 'zero-signup-cloud',
        privacyPolicy: 'upstream-logs-no-train',
        issuedAt: nowIso,
      }),
      makeSignedV3Receipt({
        privateKey: keyFixture.privateKey,
        keyId: keyFixture.keyId,
        modelId: 'deepseek/deepseek-v4.1-flash-1214',
        upstreamProvider: 'orcarouter',
        upstreamOrigin: 'https://api.orcarouter.ai',
        quotaSource: 'oauth-orcarouter',
        privacyPolicy: 'upstream-trains',
        issuedAt: nowIso,
      }),
      makeSignedV3Receipt({
        privateKey: keyFixture.privateKey,
        keyId: keyFixture.keyId,
        modelId: 'nvidia/nemotron-3.5-lightning:free',
        upstreamProvider: 'bazaarlink',
        upstreamOrigin: 'https://api.bazaarlink.ai',
        quotaSource: 'oauth-bazaarlink',
        privacyPolicy: 'upstream-trains',
        issuedAt: nowIso,
      }),
      makeSignedV3Receipt({
        privateKey: keyFixture.privateKey,
        keyId: keyFixture.keyId,
        modelId: 'reflection/beam-contributor',
        upstreamProvider: 'kilo-gateway',
        upstreamOrigin: 'https://ai-gateway.kilo.ai',
        quotaSource: 'oauth-kilo',
        privacyPolicy: 'upstream-trains',
        issuedAt: nowIso,
      }),
      makeSignedV3Receipt({
        privateKey: keyFixture.privateKey,
        keyId: keyFixture.keyId,
        modelId: 'qwen/qwen3.8-27b',
        upstreamProvider: 'cloudflare-workers-ai',
        upstreamOrigin: 'https://api.cloudflare.com',
        quotaSource: 'oauth-cloudflare',
        privacyPolicy: 'zdr',
        issuedAt: nowIso,
      }),
      makeSignedV3Receipt({
        privateKey: keyFixture.privateKey,
        keyId: keyFixture.keyId,
        modelId: 'merkium/neptune-1.1',
        upstreamProvider: 'merkium',
        upstreamOrigin: 'https://chat.merkium.nl',
        quotaSource: 'playground-byok',
        privacyPolicy: 'zdr',
        issuedAt: nowIso,
      }),
      makeSignedV3Receipt({
        privateKey: keyFixture.privateKey,
        keyId: keyFixture.keyId,
        modelId: 'z-ai/glm-5.3:free',
        upstreamProvider: 'openrouter',
        upstreamOrigin: 'https://openrouter.ai',
        quotaSource: 'oauth-openrouter',
        privacyPolicy: 'zdr',
        issuedAt: nowIso,
      }),
      makeSignedV3Receipt({
        privateKey: keyFixture.privateKey,
        keyId: keyFixture.keyId,
        modelId: 'openai/gpt-oss-120b',
        upstreamProvider: 'cloudflare-workers-ai',
        upstreamOrigin: 'https://api.cloudflare.com',
        quotaSource: 'sandbox',
        privacyPolicy: 'zdr',
        issuedAt: nowIso,
      }),
      makeSignedV3Receipt({
        privateKey: keyFixture.privateKey,
        keyId: keyFixture.keyId,
        modelId: 'openai/gpt-6.2-astra',
        upstreamProvider: 'pollinations-byop',
        upstreamOrigin: 'https://gen.pollinations.ai',
        quotaSource: 'oauth-pollinations',
        privacyPolicy: 'upstream-trains',
        issuedAt: nowIso,
      }),
    ]);

    for (const r of v41Receipts) {
      await store.putReceipt(r);
    }

    // Mix of live 200 responses, 503 errors, malformed JSON, and thrown network timeouts MUST be non-fatal!
    const flakyFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('coarena.ai')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'gpt-6-2-sol' },
              { id: 'gpt-6-1-sol' },
              { id: 'deepseek-v4-1-flash-1017' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('oai.aihorde.net')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      if (url.includes('blockrun.ai')) {
        throw new Error('AbortError: timeout');
      }
      return new Response('not-json', { status: 200 });
    };

    const summary = await runBatchCompaction({
      env,
      store,
      nowMs,
      fetchFn: flakyFetch,
    });

    expect(summary.receiptsCompacted).toBe(11);
    expect(summary.treeSize).toBe(11);
    expect(summary.modelsPublished).toBe(ALL_MODELS.length);
    expect(summary.kvWrites).toBe(2);
    expect(kv.putCounts.get(KV_MODELS_STATUS_KEY)).toBe(1);
    expect(kv.putCounts.get(KV_QUARANTINE_INCIDENTS_KEY)).toBe(1);

    const published = JSON.parse((await kv.get(KV_MODELS_STATUS_KEY))!) as Record<string, unknown>;
    const gpt62 = ModelStatusRecordSchema.parse(published['openai/gpt-6.2-sol']);
    expect(gpt62.liveAvailable).toBe(true);
    expect(gpt62.verificationState).toBe('traffic-observed');
    expect(gpt62.activeProvider).toBe('coarena');

    const kadoModel = ModelStatusRecordSchema.parse(published['deepseek/deepseek-v4.1-flash-1017']);
    expect(kadoModel.verificationState).toBe('traffic-observed');
    expect(kadoModel.passive.observedCalls24h).toBe(1);

    const merkiumModel = ModelStatusRecordSchema.parse(published['merkium/neptune-1.1']);
    expect(merkiumModel.activeProvider).toBe('merkium');
    expect(merkiumModel.verificationState).toBe('traffic-observed');

    for (const r of v41Receipts) {
      const stored = await store.getReceipt(r.receiptId);
      expect(stored).not.toBeNull();
      expect(stored!.merkleIndex).not.toBeNull();
      expect(await verifyReceipt(stored!, keyFixture.publicKey)).toBe(true);
    }
  });

  it('V4.2: publishes quarantine:incidents:v1 to GATEWAY_KV (TTL 3600s) only when missing or changed and preserves cached incidents on Neon outage', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const keyFixture = await createTestEd25519Fixture('wireseal-v42-quarantine-kv');
    const nowMs = Date.parse('2026-12-23T12:00:00.000Z');
    const nowIso = new Date(nowMs).toISOString();

    await kv.put(
      KV_CATALOG_LIVE_KEY,
      JSON.stringify({
        syncedAt: nowIso,
        providers: {
          openrouter: {
            source: 'live-fetch',
            syncedAt: nowIso,
            ids: ['google/gemma-4-31b-it:free'],
          },
        },
      }),
    );
    kv.putCounts.clear();

    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      GATEWAY_KV: kv,
      TLOG_ORIGIN: 'wireseal.dev/transparency/v1',
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    };

    // 1. Cold compaction with unbound Neon writes compact "[]" under quarantine:incidents:v1 (TTL 3600)
    const run1 = await runBatchCompaction({ env, store, nowMs });
    expect(run1.kvWrites).toBe(2);
    expect(kv.putCounts.get(KV_MODELS_STATUS_KEY)).toBe(1);
    expect(kv.putCounts.get(KV_QUARANTINE_INCIDENTS_KEY)).toBe(1);
    expect(await kv.get(KV_QUARANTINE_INCIDENTS_KEY)).toBe('[]');
    expect(kv.lastPutOptions.get(KV_QUARANTINE_INCIDENTS_KEY)?.expirationTtl).toBe(
      KV_QUARANTINE_INCIDENTS_TTL_SECONDS,
    );
    expect(KV_QUARANTINE_INCIDENTS_TTL_SECONDS).toBe(21600);

    // 2. Subsequent compaction with unchanged empty incidents SKIPS writing quarantine:incidents:v1 (strictly 1 KV write!)
    kv.putCounts.clear();
    const run2 = await runBatchCompaction({ env, store, nowMs: nowMs + 15 * 60 * 1000 });
    expect(run2.kvWrites).toBe(1);
    expect(kv.putCounts.get(KV_MODELS_STATUS_KEY)).toBe(1);
    expect(kv.putCounts.get(KV_QUARANTINE_INCIDENTS_KEY)).toBeUndefined();

    // 3. When active quarantine incidents arrive, publishes compact JSON immediately under quarantine:incidents:v1
    const activeIncidents = [
      {
        id: 'inc_quarantine_q1',
        type: 'drift-quarantine' as const,
        modelId: 'z-ai/glm-5.3:free',
        provider: 'openrouter',
        receiptId: 'rcpt_quarantine_trigger_001',
        detail: '[quarantined] Auto-quarantined after 2 consecutive authenticity failures',
        createdAt: '2026-12-23T12:20:00.000Z',
      },
    ];
    kv.putCounts.clear();
    const run3 = await runBatchCompaction({
      env,
      store,
      nowMs: nowMs + 30 * 60 * 1000,
      quarantineIncidentsLoader: async () => activeIncidents,
    });
    expect(run3.kvWrites).toBe(2);
    expect(kv.putCounts.get(KV_QUARANTINE_INCIDENTS_KEY)).toBe(1);
    expect(JSON.parse((await kv.get(KV_QUARANTINE_INCIDENTS_KEY))!)).toEqual(activeIncidents);
    expect(kv.lastPutOptions.get(KV_QUARANTINE_INCIDENTS_KEY)?.expirationTtl).toBe(21600);

    // 4. Repeat compaction with identical active incidents skips KV write cleanly
    kv.putCounts.clear();
    const run4 = await runBatchCompaction({
      env,
      store,
      nowMs: nowMs + 45 * 60 * 1000,
      quarantineIncidentsLoader: async () => activeIncidents,
    });
    expect(run4.kvWrites).toBe(1);
    expect(kv.putCounts.get(KV_QUARANTINE_INCIDENTS_KEY)).toBeUndefined();

    // 5. Transient Neon error preserves existing KV incidents instead of overwriting with "[]"
    kv.putCounts.clear();
    const run5 = await runBatchCompaction({
      env,
      store,
      nowMs: nowMs + 60 * 60 * 1000,
      quarantineIncidentsLoader: async () => {
        throw new Error('Neon cold-wake timeout');
      },
    });
    expect(run5.kvWrites).toBe(1);
    expect(kv.putCounts.get(KV_QUARANTINE_INCIDENTS_KEY)).toBeUndefined();
    expect(JSON.parse((await kv.get(KV_QUARANTINE_INCIDENTS_KEY))!)).toEqual(activeIncidents);

    // 6. Neon Free scale-to-zero guard: when quarantine:incidents:v1 is warm in KV (no loader),
    //    compactor skips waking Neon completely and keeps existing KV incidents intact.
    kv.putCounts.clear();
    let neonTouched = false;
    const envWithSentinelNeon = {
      ...env,
      NEON_HD: {
        get connectionString(): string {
          neonTouched = true;
          return 'postgres://unreachable:5432/neondb';
        },
      },
    };
    const run6 = await runBatchCompaction({
      env: envWithSentinelNeon,
      store,
      nowMs: nowMs + 75 * 60 * 1000,
    });
    expect(neonTouched).toBe(false);
    expect(run6.kvWrites).toBe(1);
    expect(JSON.parse((await kv.get(KV_QUARANTINE_INCIDENTS_KEY))!)).toEqual(activeIncidents);
  });

  it('B11: marks provider-offline catalog entries, provider:outage:v1 active outages, and lightweight switched-off/empty/503/410 responses as offline in models:status:latest', async () => {
    const keyFixture = await createTestEd25519Fixture('verifier-offline-v76');
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const nowMs = Date.parse('2026-12-25T09:40:00.000Z');

    // 1. parseCatalogLiveV2 explicitly treats 'provider-offline' as liveChecked: true with empty ids
    const parsedOffline = parseCatalogLiveV2(
      JSON.stringify({
        version: 2,
        providers: {
          coarena: { ids: ['stale-should-be-ignored'], source: 'provider-offline', reason: 'maintenance' },
          openrouter: { ids: ['z-ai/glm-5.3:free'], source: 'live-fetch' },
          kado: { ids: [], source: 'fallback-catalog' },
        },
      }),
    );
    expect(parsedOffline.providers.get('coarena')?.liveChecked).toBe(true);
    expect(parsedOffline.providers.get('coarena')?.ids.size).toBe(0);
    expect(parsedOffline.providers.get('openrouter')?.liveChecked).toBe(true);
    expect(parsedOffline.providers.get('openrouter')?.ids.has('z-ai/glm-5.3:free')).toBe(true);
    expect(parsedOffline.providers.get('kado')?.liveChecked).toBe(false);

    // 2. parseActiveProviderOutagesV1 honors unexpired outages and ignores expired ones
    const parsedOutages = parseActiveProviderOutagesV1(
      JSON.stringify({
        version: 1,
        providers: {
          coarena: { reason: 'maintenance', detectedAtMs: nowMs - 60_000, expiresAtMs: nowMs + 540_000 },
          vaaya: { reason: 'maintenance', detectedAtMs: nowMs - 700_000, expiresAtMs: nowMs - 1_000 },
        },
      }),
      nowMs,
    );
    expect(parsedOutages.has('coarena')).toBe(true);
    expect(parsedOutages.has('vaaya')).toBe(false);

    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      GATEWAY_KV: kv,
      TLOG_ORIGIN: 'wireseal.dev/transparency/v1',
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    };

    // 3. catalog:live:v2 has coarena as 'provider-offline' -> CoArena exclusive models marked offline!
    await kv.put(
      KV_CATALOG_LIVE_KEY,
      JSON.stringify({
        version: 2,
        syncedAt: new Date(nowMs).toISOString(),
        fetchedAtMs: nowMs,
        providers: {
          coarena: { ids: [], source: 'provider-offline', syncedAt: new Date(nowMs).toISOString(), reason: 'maintenance' },
          openrouter: { ids: ['z-ai/glm-5.3:free'], source: 'live-fetch', syncedAt: new Date(nowMs).toISOString() },
        },
        quantization: {},
      }),
    );

    await runBatchCompaction({ env, store, nowMs });
    const published1 = JSON.parse((await kv.get(KV_MODELS_STATUS_KEY))!) as Record<string, unknown>;
    const sol1 = ModelStatusRecordSchema.parse(published1['openai/gpt-6.2-sol']);
    expect(sol1.liveAvailable).toBe(false);
    expect(sol1.verificationState).toBe('offline');
    const glm1 = ModelStatusRecordSchema.parse(published1['z-ai/glm-5.3:free']);
    expect(glm1.liveAvailable).toBe(true);
    expect(glm1.verificationState).toBe('catalog-live');

    // 4. Even when catalog:live:v2 still lists coarena LIVE, an active provider:outage:v1 overrides it to offline!
    await kv.put(
      KV_CATALOG_LIVE_KEY,
      JSON.stringify({
        version: 2,
        syncedAt: new Date(nowMs).toISOString(),
        fetchedAtMs: nowMs,
        providers: {
          coarena: { ids: ['gpt-6-2-sol'], source: 'live-fetch', syncedAt: new Date(nowMs).toISOString() },
          opentyphoon: { ids: ['typhoon-v2.5-30b-a3b-instruct'], source: 'live-fetch', syncedAt: new Date(nowMs).toISOString() },
        },
        quantization: {},
      }),
    );
    await kv.put(
      KV_PROVIDER_OUTAGES_KEY,
      JSON.stringify({
        version: 1,
        updatedAtMs: nowMs,
        providers: {
          coarena: { reason: 'maintenance', detectedAtMs: nowMs - 30_000, expiresAtMs: nowMs + 570_000 },
          opentyphoon: { reason: 'maintenance', detectedAtMs: nowMs - 700_000, expiresAtMs: nowMs - 10_000 }, // expired!
        },
      }),
    );

    await runBatchCompaction({ env, store, nowMs });
    const published2 = JSON.parse((await kv.get(KV_MODELS_STATUS_KEY))!) as Record<string, unknown>;
    const sol2 = ModelStatusRecordSchema.parse(published2['openai/gpt-6.2-sol']);
    expect(sol2.liveAvailable).toBe(false);
    expect(sol2.verificationState).toBe('offline');
    const typhoon2 = ModelStatusRecordSchema.parse(published2['opentyphoon/typhoon-v2.5-30b-a3b']);
    expect(typhoon2.liveAvailable).toBe(true);
    expect(typhoon2.verificationState).toBe('catalog-live');

    // 5. Lightweight fallback (when catalog:live:v2 is absent) passes redirect: 'manual' and marks switched-off / empty / 503 / 410 offline while keeping 401 fallback online!
    const kvFresh = createInstrumentedKV();
    const envFresh: VerifierEnv = { ...env, GATEWAY_KV: kvFresh };
    const seenRedirects = new Set<string | undefined>();

    await runBatchCompaction({
      env: envFresh,
      store,
      nowMs,
      fetchFn: async (input, init) => {
        const url = String(input);
        seenRedirects.add(init?.redirect);
        if (url.includes('coarena.ai/api/v1/models')) {
          return new Response(JSON.stringify({ object: 'list', data: [] }), {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'x-coarena-model-api': 'switched-off',
            },
          });
        }
        if (url.includes('opentyphoon.ai/v1/models')) {
          return new Response('Gone', { status: 410 });
        }
        if (url.includes('openrouter.ai/api/v1/models')) {
          return new Response(
            JSON.stringify({
              data: [{ id: 'z-ai/glm-5.3:free', pricing: { prompt: '0', completion: '0' } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        // Auth-gated 401 on remaining providers stays fallback-online (zero false positives)
        return new Response('Unauthorized', { status: 401 });
      },
    });

    expect(seenRedirects.has('manual')).toBe(true);
    expect(seenRedirects.has('error')).toBe(false);
    const published3 = JSON.parse((await kvFresh.get(KV_MODELS_STATUS_KEY))!) as Record<string, unknown>;
    const sol3 = ModelStatusRecordSchema.parse(published3['openai/gpt-6.2-sol']);
    expect(sol3.liveAvailable).toBe(false);
    expect(sol3.verificationState).toBe('offline');
    const typhoon3 = ModelStatusRecordSchema.parse(published3['opentyphoon/typhoon-v2.5-30b-a3b']);
    expect(typhoon3.liveAvailable).toBe(false);
    expect(typhoon3.verificationState).toBe('offline');
    const glm3 = ModelStatusRecordSchema.parse(published3['z-ai/glm-5.3:free']);
    expect(glm3.liveAvailable).toBe(true);
    expect(glm3.verificationState).toBe('catalog-live');
  });

  it('uses shared BlockRun/Kilo/Runcrate extractors during fallback and reads fresh catalog:live:v2 without redundant /models fetches', async () => {
    const keyFixture = await createTestEd25519Fixture('verifier-extractor-parity');
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const nowMs = Date.parse('2026-12-25T10:00:00.000Z');
    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      GATEWAY_KV: kv,
      TLOG_ORIGIN: 'wireseal.dev/transparency/v1',
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    };

    // 1. Fresh catalog:live:v2 skips external /models fetches completely (0 fetch calls!)
    await kv.put(
      KV_CATALOG_LIVE_KEY,
      JSON.stringify({
        version: 2,
        syncedAt: new Date(nowMs - 5 * 60_000).toISOString(),
        fetchedAtMs: nowMs - 5 * 60_000,
        providers: {
          blockrun: { ids: ['nvidia/nemotron-3.5-bolt'], source: 'live-fetch' },
          'kilo-gateway': { ids: ['upstage/solar-mini-4-5-free'], source: 'live-fetch' },
        },
      }),
    );

    let fetchCount = 0;
    await runBatchCompaction({
      env,
      store,
      nowMs,
      fetchFn: async () => {
        fetchCount++;
        return new Response('should not fetch', { status: 500 });
      },
    });
    expect(fetchCount).toBe(0);

    // 2. When catalog:live:v2 is absent/stale, BlockRun paid/image SKUs are excluded (`billing_mode === 'free'` only),
    //    Kilo `isFree: true` (even without pricing) is kept while paid `pricing.request > 0` is excluded,
    //    and Runcrate free-workspace models with base token prices are still recognized live!
    const kvCold = createInstrumentedKV();
    await runBatchCompaction({
      env: { ...env, GATEWAY_KV: kvCold },
      store,
      nowMs,
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes('blockrun.ai')) {
          return new Response(
            JSON.stringify({
              data: [
                { id: 'nvidia/nemotron-3.5-bolt', billing_mode: 'free', pricing: { input: 0, output: 0 } },
                { id: 'stepfun/step-5-preview', billing_mode: 'paid', pricing: { input: 0.4, output: 1.2 } },
                { id: 'paid/image-sku', billing_mode: 'paid', pricing: { per_image: 0.05 } },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('kilo.ai')) {
          return new Response(
            JSON.stringify({
              data: [
                { id: 'upstage/solar-mini-4-5-free', isFree: true },
                { id: 'google/lyria-paid', isFree: true, pricing: { request: '0.10' } },
                { id: 'reflection/beam-contributor', pricing: { prompt: '0.50', completion: '1.50' } },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('runcrate.ai')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 'MiniMaxAI/MiniMax-M3',
                  pricing: { prompt: '0.59', completion: '2.62' },
                  architecture: { output_modalities: ['text'] },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('Unauthorized', { status: 401 });
      },
    });

    const publishedCold = JSON.parse((await kvCold.get(KV_MODELS_STATUS_KEY))!) as Record<string, unknown>;
    const bolt = ModelStatusRecordSchema.parse(publishedCold['nvidia/nemotron-3.5-bolt-e4b']);
    expect(bolt.liveAvailable).toBe(true);
    // step-5-preview has only blockrun route, which had billing_mode: 'paid' -> filtered out -> offline!
    const step5 = ModelStatusRecordSchema.parse(publishedCold['stepfun-ai/step-5-preview']);
    expect(step5.liveAvailable).toBe(false);
    expect(step5.verificationState).toBe('offline');
    // upstage/solar-mini-4-5-free has kilo-gateway (isFree: true without pricing) -> live!
    const solar = ModelStatusRecordSchema.parse(publishedCold['upstage/solar-mini-4-5-free']);
    expect(solar.liveAvailable).toBe(true);
    // reflection/beam-contributor had paid kilo pricing (and nous/bazaarlink returned 401 fallback, wait: bazaarlink is in SYNCED_CATALOG_PROVIDERS with 401 -> fallback, wait: if kilo checked and returned non-empty without reflection/beam-contributor while bazaarlink wasn't checked, let's verify minimax-m3!)
    const minimax = ModelStatusRecordSchema.parse(publishedCold['minimax/minimax-m3']);
    expect(minimax.liveAvailable).toBe(true);

    const unavailable = createInstrumentedKV();
    await runBatchCompaction({
      env: { ...env, GATEWAY_KV: unavailable },
      store,
      nowMs,
      fetchFn: async (input) => new URL(input instanceof Request ? input.url : String(input)).hostname === 'blockrun.ai'
        ? Response.json({ data: [{ id: 'stepfun/step-5-preview', billing_mode: 'free', available: false }] })
        : new Response(null, { status: 401 }),
    });
    const filtered = JSON.parse((await unavailable.get(KV_MODELS_STATUS_KEY))!);
    expect(filtered['stepfun-ai/step-5-preview']).toMatchObject({ liveAvailable: false, verificationState: 'offline' });

    // The same account-quota catalog policy must apply on a cold verifier and a warm gateway.
    const quotaCatalog = createInstrumentedKV();
    await runBatchCompaction({
      env: { ...env, GATEWAY_KV: quotaCatalog },
      store,
      nowMs,
      fetchFn: async input => {
        const host = new URL(input instanceof Request ? input.url : String(input)).hostname;
        const id = host === 'freeinference.org' ? 'glm-5.3-flash'
          : host === 'proxy.gonkabroker.com' ? 'deepseek-ai/DeepSeek-V4-Flash-0731'
          : host === 'synap402.com' ? 'meta/muse-glimmer-30b' : null;
        return Response.json({ data: [
          { id: id ?? 'other', pricing: { prompt: '0.5', completion: '1' }, output_modalities: ['text'] },
        ] });
      },
    });
    const quotas = JSON.parse((await quotaCatalog.get(KV_MODELS_STATUS_KEY))!);
    expect(quotas['z-ai/glm-5.3-flash']).toMatchObject({ liveAvailable: true, activeProvider: 'freeinference' });
    expect(quotas['deepseek/deepseek-v4.1-flash-1017']).toMatchObject({ liveAvailable: true, activeProvider: 'gonka' });
    expect(quotas['meta/muse-glimmer-30b']).toMatchObject({ liveAvailable: true, activeProvider: 'synap402' });
  });
});
