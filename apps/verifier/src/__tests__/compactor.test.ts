import {
  ALL_MODELS,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  canonicalReceiptPayload,
  computeMerkleRoot,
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
  type WiresealReceipt,
} from '@wireseal/shared';
import { describe, expect, it } from 'vitest';
import {
  KV_CATALOG_LIVE_KEY,
  runBatchCompaction,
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
      quotaSource: 'oauth-openrouter',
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
      zdrEnforced: true,
      privacyPolicy: 'zdr',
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
    //    - `subquadratic/subq-savant-1.4` is explicitly marked offline (`liveAvailable: false`)
    //    - `openai/gpt-6.2-astra` is omitted from Pollinations live IDs -> also `'offline'`!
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
          'pollinations-byop': {
            source: 'live-fetch',
            syncedAt: nowIso,
            ids: ['openai/gpt-6.2-sol'], // omits openai/gpt-6.2-astra -> offline!
          },
        },
        models: {
          'subquadratic/subq-savant-1.4': {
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

    await store.putReceipt(rNormal1);
    await store.putReceipt(rNormal2);
    await store.putReceipt(rSwapIncident);
    await store.putReceipt(rToolBlockIncident);
    await store.putReceipt(rExpiredOld);

    // Verify all 5 are initially un-merklized
    expect(await store.listUnmerklizedReceipts(500)).toHaveLength(5);

    // 3. Run the 15-min zero-token batch compactor
    const summary = await runBatchCompaction({
      env,
      store,
      nowMs,
    });

    expect(summary.receiptsCompacted).toBe(5);
    expect(summary.receiptsPruned).toBe(1); // 10-day old receipt pruned!
    expect(summary.treeSize).toBe(5);
    expect(summary.checkpointUpdated).toBe(true);
    expect(summary.checkpoint).not.toBeNull();
    expect(summary.modelsPublished).toBe(ALL_MODELS.length); // All 26 curated models!
    expect(summary.incidentsObserved).toBe(2); // silent-swap + forged-tool-blocked
    expect(summary.kvWrites).toBe(1);
    expect(kv.putCounts.get(KV_MODELS_STATUS_KEY)).toBe(1);
    expect(kv.totalPuts()).toBe(1);

    // 4. Confirm zero un-merklized receipts remain & every live receipt now has merkleIndex + merkleRoot
    expect(await store.listUnmerklizedReceipts(500)).toHaveLength(0);
    expect(await store.getReceipt(rExpiredOld.receiptId)).toBeNull();

    const verifiedCp = await verifyCheckpoint(
      summary.checkpoint!.note,
      keyFixture.publicKey,
      'wireseal.dev/transparency/v1',
    );
    expect(verifiedCp.valid).toBe(true);
    expect(verifiedCp.treeSize).toBe(5);

    // Verify C2SP tile `tile/0/000.p/5` and offline RFC 6962 inclusion proof for compacted receipts!
    const tileBytes = await store.getTile(tilePathFor(0, 0, 5));
    expect(tileBytes).not.toBeNull();
    expect(parseTileBytes(tileBytes!)).toHaveLength(5);

    for (const r of [rNormal1, rNormal2, rSwapIncident, rToolBlockIncident]) {
      const stored = await store.getReceipt(r.receiptId);
      expect(stored).not.toBeNull();
      expect(stored!.merkleIndex).not.toBeNull();
      expect(stored!.merkleRoot).toBe(summary.checkpoint!.rootHashBase64);
      expect(await verifyReceipt(stored!, keyFixture.publicKey)).toBe(true);

      const { signature: _s, merkleIndex: idx, merkleRoot: _root, ...core } = stored!;
      const leafHash = await hashLeaf(canonicalReceiptPayload(core));
      const proof = await buildInclusionProofFromTiles(store, 5, idx!);
      expect(await verifyInclusionProof(leafHash, idx!, 5, proof, verifiedCp.rootHash!)).toBe(true);
    }

    // 5. Inspect consolidated `models:status:latest` KV payload across all 26 models
    const rawKv = await kv.get(KV_MODELS_STATUS_KEY);
    expect(rawKv).not.toBeNull();
    const published = JSON.parse(rawKv!) as Record<string, unknown>;
    expect(Object.keys(published)).toHaveLength(ALL_MODELS.length);

    const parsedById = new Map<string, ModelStatusRecord>();
    for (const [id, entry] of Object.entries(published)) {
      parsedById.set(id, ModelStatusRecordSchema.parse(entry));
    }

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
    const offlineDirect = parsedById.get('subquadratic/subq-savant-1.4')!;
    expect(offlineDirect.liveAvailable).toBe(false);
    expect(offlineDirect.verificationState).toBe('offline');
    expect(offlineDirect.trustScore).toBeNull();

    const offlineOmitted = parsedById.get('openai/gpt-6.2-astra')!;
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
});
