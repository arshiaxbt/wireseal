// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  applyChallengeScoreStaleness,
  buildTileBytes,
  computeTrustScore,
  getModelById,
  hashLeaf,
  KV_PROVIDER_MANUAL_PAUSES_KEY,
  ModelStatusRecordSchema,
  signReceipt,
  tilePathFor,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type ModelHealthSnapshotV1,
  type ModelStatusRecord,
} from '@wireseal/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  KV_QUARANTINE_INCIDENTS_KEY,
  runBatchCompaction,
} from '../cron/compactor.js';
import { resolveSigningKeyMaterial } from '../lib/crypto-keys.js';
import { executeLiveProof } from '../lib/live-proof.js';
import { createUpstreamInvoker } from '../lib/upstream-client.js';
import {
  appendReceiptToMerkleLog,
  KV_MODELS_STATUS_KEY,
  mirrorCheckpointToGitHub,
} from '../merkle-publisher.js';
import {
  KV_MODELS_HEALTH_KEY,
  makeRouteKey,
  parsePassiveTelemetryObservations,
  reconcileModelHealthSnapshot,
} from '../probes/health-state.js';
import {
  executeZeroSignupE2EProbe,
  MAX_PROBE_CHECK_AGE_MS,
  runZeroSignupHealthSweep,
  selectRotatingProbeBatch,
} from '../probes/runner.js';
import type {
  KVNamespaceLike,
  UpstreamCompletionRequest,
  UpstreamInvoker,
  VerifierEnv,
} from '../types.js';
import {
  createInstrumentedKV,
  createTestD1ReceiptStore,
  createTestEd25519Fixture,
  makeMockResponse,
} from './test-helpers.js';

function pkcs8ToPem(pkcs8Base64: string): string {
  const lines = pkcs8Base64.match(/.{1,64}/g) ?? [pkcs8Base64];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----`;
}

describe('Codex Audit #2 hardening regressions (verifier)', () => {
  it('#1: distinguishes two different PEM Ed25519 private keys sharing the same keyId and length', async () => {
    const k1 = await createTestEd25519Fixture('wireseal-rot-test');
    const k2 = await createTestEd25519Fixture('wireseal-rot-test');
    const pem1 = pkcs8ToPem(k1.privateKeyPkcs8Base64);
    const pem2 = pkcs8ToPem(k2.privateKeyPkcs8Base64);
    expect(pem1.length).toBe(pem2.length);
    expect(pem1.slice(0, 24)).toBe(pem2.slice(0, 24));

    const r1 = await resolveSigningKeyMaterial({
      ENVIRONMENT: 'test',
      WIRESEAL_ED25519_KEY_ID: 'wireseal-rot-test',
      WIRESEAL_ED25519_PRIVATE_KEY: pem1,
    });
    const r2 = await resolveSigningKeyMaterial({
      ENVIRONMENT: 'test',
      WIRESEAL_ED25519_KEY_ID: 'wireseal-rot-test',
      WIRESEAL_ED25519_PRIVATE_KEY: pem2,
    });
    expect(r1.publicJwk.x).toBe(k1.publicJwk.x);
    expect(r2.publicJwk.x).toBe(k2.publicJwk.x);
    expect(r2.publicJwk.x).not.toBe(r1.publicJwk.x);
  });

  it('#3: treats health KV write failure as non-fatal and records kvWrites = 0', async () => {
    const failingKv: KVNamespaceLike = {
      async get() {
        return null;
      },
      async put() {
        throw new Error('kv write quota exceeded');
      },
      async delete() {},
    };
    const model = ALL_MODELS.find((m) =>
      m.routes.some((r) => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider)),
    )!;
    const route = model.routes.find((r) => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider))!;
    const result = await runZeroSignupHealthSweep({
      env: { ENVIRONMENT: 'test', GATEWAY_KV: failingKv },
      models: [model],
      maxProbes: 1,
      invoker: {
        async invoke() {
          return makeMockResponse({ text: 'ok', modelServed: route.upstreamModelId });
        },
      },
      nowMs: Date.parse('2026-12-26T13:00:00.000Z'),
    });
    expect(result.probesExecuted).toBe(1);
    expect(result.kvWrites).toBe(0);
  });

  it('#4: persists signed receipt via putReceipt BEFORE appendLogEntry, then calls markReceiptsMerklized', async () => {
    const { store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('wireseal-order-test');
    const signingKeys = await resolveSigningKeyMaterial({
      ENVIRONMENT: 'test',
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
    });
    const receipt = await signReceipt(
      {
        version: '1',
        receiptId: 'rcpt_order_test_000000000001',
        issuedAt: '2026-12-26T13:00:00.000Z',
        keyId: signingKeys.keyId,
        modelRequested: 'google/gemma-4-31b-it:free',
        modelServed: 'google/gemma-4-31b-it:free',
        upstreamProvider: 'openrouter',
        upstreamRequestId: 'req_order_1',
        proofTier: 'T1-Audited',
        quotaSource: 'byok',
        stream: false,
        requestSha256: 'a'.repeat(64),
        responseSha256: 'b'.repeat(64),
        promptTokens: 10,
        completionTokens: 5,
        ttftMs: 100,
        latencyMs: 200,
        upstreamOrigin: 'https://openrouter.ai',
        upstreamModelRequested: 'google/gemma-4-31b-it:free',
        upstreamModelReturned: 'google/gemma-4-31b-it:free',
        silentSwapDetected: false,
        toolCallSafety: 'no-tools',
        zdrEnforced: false,
        privacyPolicy: 'zdr',
        failoverCount: 0,
        attemptedProviders: ['openrouter'],
      },
      signingKeys.privateKey,
    );

    const callOrder: string[] = [];
    const origPut = store.putReceipt.bind(store);
    const origAppend = store.appendLogEntry.bind(store);
    const origMark = store.markReceiptsMerklized.bind(store);
    vi.spyOn(store, 'putReceipt').mockImplementation(async (...args) => {
      callOrder.push('putReceipt');
      return origPut(...args);
    });
    vi.spyOn(store, 'appendLogEntry').mockImplementation(async (...args) => {
      callOrder.push('appendLogEntry');
      return origAppend(...args);
    });
    vi.spyOn(store, 'markReceiptsMerklized').mockImplementation(async (...args) => {
      callOrder.push('markReceiptsMerklized');
      return origMark(...args);
    });

    await appendReceiptToMerkleLog({ store, receipt, signingKeys });
    expect(callOrder).toEqual(['putReceipt', 'appendLogEntry', 'markReceiptsMerklized']);
  });

  it('#5: reconstructs level-0 tile from committed entries when stored partial tile has wrong width', async () => {
    const { store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('wireseal-tile-width');
    const signingKeys = await resolveSigningKeyMaterial({
      ENVIRONMENT: 'test',
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
    });

    const makeReceipt = (id: string, sec: string) =>
      signReceipt(
        {
          version: '1',
          receiptId: id,
          issuedAt: `2026-12-26T13:00:${sec}.000Z`,
          keyId: signingKeys.keyId,
          modelRequested: 'google/gemma-4-31b-it:free',
          modelServed: 'google/gemma-4-31b-it:free',
          upstreamProvider: 'openrouter',
          upstreamRequestId: `req_${id}`,
          proofTier: 'T1-Audited',
          quotaSource: 'byok',
          stream: false,
          requestSha256: 'a'.repeat(64),
          responseSha256: 'b'.repeat(64),
          promptTokens: 10,
          completionTokens: 5,
          ttftMs: 100,
          latencyMs: 200,
          upstreamOrigin: 'https://openrouter.ai',
          upstreamModelRequested: 'google/gemma-4-31b-it:free',
          upstreamModelReturned: 'google/gemma-4-31b-it:free',
          silentSwapDetected: false,
          toolCallSafety: 'no-tools',
          zdrEnforced: false,
          privacyPolicy: 'zdr',
          failoverCount: 0,
          attemptedProviders: ['openrouter'],
        },
        signingKeys.privateKey,
      );

    await appendReceiptToMerkleLog({ store, receipt: await makeReceipt('rcpt_tile_width_test_0001', '01'), signingKeys });
    await appendReceiptToMerkleLog({ store, receipt: await makeReceipt('rcpt_tile_width_test_0002', '02'), signingKeys });

    // Corrupt tile/0/000.p/2 by truncating from 2 hashes down to 1 hash
    const onlyOneHash = await hashLeaf('bogus-single-hash');
    await store.putTile(tilePathFor(0, 0, 2), buildTileBytes([onlyOneHash]));

    const res3 = await appendReceiptToMerkleLog({
      store,
      receipt: await makeReceipt('rcpt_tile_width_test_0003', '03'),
      signingKeys,
    });
    expect(res3.treeSize).toBe(3);
    const tile3 = await store.getTile(tilePathFor(0, 0, 3));
    expect(tile3).not.toBeNull();
    expect(tile3!.byteLength).toBe(3 * 32);
  });

  it('#6 & #21: separates challengeReceiptId from latestReceiptId and does not cache empty quarantine array on Neon failure', async () => {
    const { store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const keyFixture = await createTestEd25519Fixture('wireseal-chal-sep');
    const nowMs = Date.parse('2026-12-26T14:00:00.000Z');
    const oldChallengeAt = new Date(nowMs - 25 * 60 * 60 * 1000).toISOString();
    const freshPassiveAt = new Date(nowMs - 5 * 60 * 1000).toISOString();
    const model = getModelById('google/gemma-4-31b-it:free')!;

    const passiveReceipt = await signReceipt(
      {
        version: '1',
        receiptId: 'rcpt_passive_fresh_00000001',
        issuedAt: freshPassiveAt,
        keyId: keyFixture.keyId,
        modelRequested: model.id,
        modelServed: model.id,
        upstreamProvider: model.routes[0]!.provider,
        upstreamRequestId: 'req_passive_1',
        proofTier: 'T2-Proven',
        quotaSource: 'byok',
        stream: false,
        requestSha256: 'c'.repeat(64),
        responseSha256: 'd'.repeat(64),
        promptTokens: 5,
        completionTokens: 5,
        ttftMs: 50,
        latencyMs: 100,
        upstreamOrigin: 'https://openrouter.ai',
        upstreamModelRequested: model.routes[0]!.upstreamModelId,
        upstreamModelReturned: model.routes[0]!.upstreamModelId,
        silentSwapDetected: false,
        toolCallSafety: 'no-tools',
        zdrEnforced: false,
        privacyPolicy: 'zdr',
        failoverCount: 0,
        attemptedProviders: [model.routes[0]!.provider],
      },
      keyFixture.privateKey,
    );
    await store.putReceipt(passiveReceipt, 7 * 24 * 60 * 60);

    const existingRecord: ModelStatusRecord = ModelStatusRecordSchema.parse({
      modelId: model.id,
      liveAvailable: true,
      verificationState: 'challenge-verified',
      trustScore: {
        total: 80,
        originScore: 15,
        fidelityScore: 35,
        integrityScore: 20,
        transparencyScore: 10,
        proofTier: 'T1-Audited',
        tierCeiling: 85,
        cappedByCircuitBreaker: false,
        capReason: 'none',
        status: 'verified',
      },
      passive: {
        observedCalls24h: 1,
        successCount24h: 1,
        rateLimit429Count24h: 0,
        p50TtftMs: 50,
        p50TokPerSec: 50,
        modelMatchPct: 100,
        toolSafetyPct: 100,
        silentSwapCount24h: 0,
        toolBlockCount24h: 0,
        lastObservedAt: freshPassiveAt,
      },
      quantization: null,
      latestReceiptId: passiveReceipt.receiptId,
      latestReceiptAt: freshPassiveAt,
      challengeReceiptId: 'rcpt_old_challenge_25h_0001',
      challengeReceiptAt: oldChallengeAt,
      activeProvider: model.routes[0]!.provider,
    });
    await kv.put(
      KV_MODELS_STATUS_KEY,
      JSON.stringify({ updatedAt: freshPassiveAt, [model.id]: existingRecord }),
    );
    await kv.put(KV_MODELS_HEALTH_KEY, JSON.stringify({ version: 1, updatedAt: freshPassiveAt, probesExecuted: 0, models: {} }));

    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
    };

    await runBatchCompaction({
      env,
      store,
      nowMs,
      fetchFn: async () => new Response('{}', { status: 404 }),
      quarantineIncidentsLoader: async () => {
        throw new Error('neon timeout');
      },
    });

    const updatedRoot = JSON.parse((await kv.get(KV_MODELS_STATUS_KEY))!) as Record<string, unknown>;
    const updatedModel = ModelStatusRecordSchema.parse(updatedRoot[model.id]);
    expect(updatedModel.verificationState).not.toBe('challenge-verified');
    expect(updatedModel.challengeReceiptId).toBeUndefined();
    expect(await kv.get(KV_QUARANTINE_INCIDENTS_KEY)).toBeNull();
  });

  it('#7 & #19: does not let historical silentSwapCount24h override current 429 on BYOK, and isolates consecutive404Failures', () => {
    const model = getModelById('google/gemma-4-31b-it:free')!;
    const route = model.routes.find((r) => !ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider))!;
    const rk = makeRouteKey(route.provider, route.upstreamModelId);
    const nowIso = '2026-12-26T14:00:00.000Z';

    const obs = parsePassiveTelemetryObservations(
      JSON.stringify({
        version: 1,
        updatedAt: nowIso,
        modelProviders: {
          [`${model.id}::${route.provider}`]: {
            calls24h: 4,
            successes24h: 1,
            rateLimit429Count24h: 3,
            balance402Count24h: 0,
            error5xxCount24h: 0,
            silentSwapCount24h: 1,
            consecutiveFailures: 2,
            consecutive404Failures: 0,
            lastErrorCode: 'upstream_429',
            lastObservedAt: nowIso,
          },
        },
      }),
      [model],
    );
    const reconciled = reconcileModelHealthSnapshot({
      models: [model],
      previous: null,
      probeOutcomes: [],
      passiveObservations: obs,
      offlineProviders: new Set(),
      nowIso,
      probesExecuted: 0,
    });
    expect(reconciled.snapshot.models[model.id]?.routes[rk]?.state).toBe('degraded');

    // Two 429s + one 404 (consecutiveFailures=3, consecutive404Failures=1) MUST NOT globally prune BYOK
    const mixed404Obs = parsePassiveTelemetryObservations(
      JSON.stringify({
        version: 1,
        updatedAt: nowIso,
        modelProviders: {
          [`${model.id}::${route.provider}`]: {
            calls24h: 3,
            successes24h: 0,
            rateLimit429Count24h: 2,
            balance402Count24h: 0,
            error5xxCount24h: 0,
            silentSwapCount24h: 0,
            consecutiveFailures: 3,
            consecutive404Failures: 1,
            lastErrorCode: 'upstream_404',
            lastObservedAt: nowIso,
          },
        },
      }),
      [model],
    );
    const mixed404Reconciled = reconcileModelHealthSnapshot({
      models: [model],
      previous: null,
      probeOutcomes: [],
      passiveObservations: mixed404Obs,
      offlineProviders: new Set(),
      nowIso,
      probesExecuted: 0,
    });
    expect(mixed404Reconciled.snapshot.models[model.id]?.routes[rk]?.state).toBe('degraded');
  });

  it('#8 & #11: fails live tool challenge on wrong nonce, verified=false, or plain text; aborts KV update on single-read failure', async () => {
    const { store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('wireseal-live-hard');
    const envBase: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
    };

    const runCase = async (toolCalls: UpstreamCompletionRequest['tools'] extends undefined ? never : ReturnType<typeof makeMockResponse>['toolCalls'], text: string) => {
      const invoker: UpstreamInvoker = {
        async invoke() {
          return makeMockResponse({
            text,
            modelServed: 'thinkingmachines/inkling-2-small',
            toolCalls,
          });
        },
      };
      return executeLiveProof({
        env: envBase,
        request: {
          modelId: 'thinkingmachines/inkling-2-small',
          nonce: 'expected-nonce-1234',
          providerApiKey: 'test-key-placeholder',
        },
        invoker,
        store,
      });
    };

    const wrongNonce = await runCase(
      [{ id: 'c1', type: 'function', function: { name: 'wireseal_attest_echo', arguments: JSON.stringify({ nonce: 'wrong-nonce', verified: true }) } }],
      'echoed',
    );
    expect(wrongNonce.passed).toBe(false);

    const verifiedFalse = await runCase(
      [{ id: 'c2', type: 'function', function: { name: 'wireseal_attest_echo', arguments: JSON.stringify({ nonce: 'expected-nonce-1234', verified: false }) } }],
      'echoed',
    );
    expect(verifiedFalse.passed).toBe(false);

    const plainTextOnly = await runCase([], 'plain text fallback');
    expect(plainTextOnly.passed).toBe(false);

    // #11: KV.get() failure must NOT call KV.put() and wipe other models
    let getCount = 0;
    let putCount = 0;
    const flakyKv: KVNamespaceLike = {
      async get(key) {
        if (key === KV_PROVIDER_MANUAL_PAUSES_KEY) return null;
        getCount++;
        throw new Error('kv transient read error');
      },
      async put() {
        putCount++;
      },
      async delete() {},
    };
    const res = await executeLiveProof({
      env: { ...envBase, GATEWAY_KV: flakyKv },
      request: {
        modelId: 'thinkingmachines/inkling-2-small',
        nonce: 'expected-nonce-1234',
        providerApiKey: 'test-key-placeholder',
      },
      store,
      invoker: {
        async invoke(req) {
          return makeMockResponse({
            text: 'ok',
            modelServed: 'thinkingmachines/inkling-2-small',
            toolCalls: [
              {
                id: 'c3',
                type: 'function',
                function: {
                  name: 'wireseal_attest_echo',
                  arguments: JSON.stringify({ nonce: req.nonce, verified: true }),
                },
              },
            ],
          });
        },
      },
    });
    expect(res.passed).toBe(true);
    expect(getCount).toBe(1);
    expect(putCount).toBe(0);
  });

  it('#16: mirrorCheckpointToGitHub passes redirect: manual and returns false on 302 for GET and PUT', async () => {
    const checkpoint = {
      origin: 'wireseal.dev/transparency/v1',
      treeSize: 1,
      rootHashBase64: 'A'.repeat(43) + '=',
      note: 'note',
      updatedAt: '2026-12-26T14:00:00.000Z',
    };
    const getRedirects: Array<string | undefined> = [];
    const okGet302 = await mirrorCheckpointToGitHub({
      token: 'ghp-test-placeholder',
      repo: 'arshiaxbt/wireseal-audit',
      checkpoint,
      fetchFn: async (_input, init) => {
        getRedirects.push(init?.redirect);
        return new Response(null, { status: 302, headers: { Location: 'https://evil.example' } });
      },
    });
    expect(okGet302).toBe(false);
    expect(getRedirects).toEqual(['manual']);

    const putRedirects: Array<string | undefined> = [];
    const okPut302 = await mirrorCheckpointToGitHub({
      token: 'ghp-test-placeholder',
      repo: 'arshiaxbt/wireseal-audit',
      checkpoint,
      fetchFn: async (_input, init) => {
        putRedirects.push(init?.redirect);
        if ((init?.method ?? 'GET') === 'GET') {
          return new Response(null, { status: 404 });
        }
        return new Response(null, { status: 302, headers: { Location: 'https://evil.example' } });
      },
    });
    expect(okPut302).toBe(false);
    expect(putRedirects).toEqual(['manual', 'manual']);
  });

  it('#17 & B2: promotes overdue healthy routes ahead of failing routes and attaches tools for scaledown/toolcall:free', async () => {
    const nowMs = Date.parse('2026-12-26T14:00:00.000Z');
    const recentIso = new Date(nowMs - 15 * 60 * 1000).toISOString();
    const overdueIso = new Date(nowMs - MAX_PROBE_CHECK_AGE_MS - 1_000).toISOString();
    const m1 = getModelById('scaledown/toolcall:free')!;
    const r1 = m1.routes.find((r) => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider))!;
    const m2 = ALL_MODELS.find(
      (m) => m.id !== m1.id && m.routes.some((r) => r.provider === 'kilo-gateway'),
    )!;
    const r2 = m2.routes.find((r) => r.provider === 'kilo-gateway')!;
    const rk1 = makeRouteKey(r1.provider, r1.upstreamModelId);
    const rk2 = makeRouteKey(r2.provider, r2.upstreamModelId);

    const prev: ModelHealthSnapshotV1 = {
      version: 1,
      updatedAt: recentIso,
      probesExecuted: 1,
      models: {
        [m1.id]: {
          modelId: m1.id,
          state: 'pruned',
          healthyRoutes: 0,
          totalRoutes: m1.routes.length,
          consecutivePasses: 0,
          consecutiveFailures: 5,
          lastCheckedAt: recentIso,
          routes: {
            [rk1]: {
              routeKey: rk1,
              state: 'pruned',
              consecutivePasses: 0,
              consecutiveFailures: 5,
              lastCheckedAt: recentIso,
              checkSource: 'synthetic-zero-signup',
            },
          },
        },
        [m2.id]: {
          modelId: m2.id,
          state: 'healthy',
          healthyRoutes: 1,
          totalRoutes: m2.routes.length,
          consecutivePasses: 3,
          consecutiveFailures: 0,
          lastCheckedAt: overdueIso,
          routes: {
            [rk2]: {
              routeKey: rk2,
              state: 'healthy',
              consecutivePasses: 3,
              consecutiveFailures: 0,
              lastCheckedAt: overdueIso,
              checkSource: 'synthetic-zero-signup',
            },
          },
        },
      },
    };

    const batch = selectRotatingProbeBatch({
      targets: [
        { model: m1, route: r1, routeKey: rk1 },
        { model: m2, route: r2, routeKey: rk2 },
      ],
      previousSnapshot: prev,
      maxProbes: 1,
      nowMs,
    });
    expect(batch.map((t) => t.model.id)).toEqual([m2.id]);

    let capturedToolsCount = 0;
    const toolOutcome = await executeZeroSignupE2EProbe({
      env: { ENVIRONMENT: 'test' },
      target: { model: m1, route: r1, routeKey: rk1 },
      nowMs,
      invoker: {
        async invoke(req) {
          capturedToolsCount = req.tools?.length ?? 0;
          return makeMockResponse({
            text: '',
            modelServed: r1.upstreamModelId,
            toolCalls: [
              {
                id: 'ping_1',
                type: 'function',
                function: { name: 'wireseal_probe_ping', arguments: '{"ok":true}' },
              },
            ],
          });
        },
      },
    });
    expect(capturedToolsCount).toBe(1);
    expect(toolOutcome.passed).toBe(true);
    const ping = { id: 'ping_1', type: 'function' as const,
      function: { name: 'wireseal_probe_ping', arguments: '{"ok":true}' } };
    for (const toolCalls of [
      [], [ping, ping], [{ ...ping, function: { ...ping.function, name: 'unexpected' } }],
      ...['{}', '{"ok":false}', 'not-json'].map(args => [{ ...ping, function: { ...ping.function, arguments: args } }]),
    ]) {
      const outcome = await executeZeroSignupE2EProbe({
        env: { ENVIRONMENT: 'test' }, target: { model: m1, route: r1, routeKey: rk1 }, nowMs,
        invoker: { invoke: async () => makeMockResponse({ text: 'ok', modelServed: r1.upstreamModelId, toolCalls }) },
      });
      expect(outcome).toMatchObject({ passed: false, errorCode: 'invalid_tool_call' });
    }
  });

  it('shares one ephemeral signing identity across simultaneous cold dev requests', async () => {
    const env = { ENVIRONMENT: 'test', WIRESEAL_ED25519_KEY_ID: 'cold-concurrency-test' } as const;
    const identities = await Promise.all(Array.from({ length: 8 }, () => resolveSigningKeyMaterial(env)));
    expect(new Set(identities.map(identity => identity.publicKey)).size).toBe(1);
    await expect(resolveSigningKeyMaterial({ ...env, ENVIRONMENT: 'production' })).rejects.toThrow(/required/);
  });

  it('#18: preserves absent upstream model identity as null, fails probes with missing_model_identity, and omits upstreamModelReturned from receipts', async () => {
    const { store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('wireseal-missing-model');
    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
    };

    // Upstream client must NOT substitute requested model when response omits model / modelVersion
    const openaiClient = createUpstreamInvoker(
      env,
      async () =>
        new Response(
          JSON.stringify({
            id: 'chatcmpl_nomodel',
            choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      { openrouter: 'test-key-placeholder' },
    );
    const oaRes = await openaiClient.invoke({
      provider: 'openrouter',
      upstreamModelId: 'google/gemma-4-31b-it:free',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 16,
    });
    expect(oaRes.modelServed).toBeNull();

    const geminiClient = createUpstreamInvoker(
      env,
      async () =>
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      { 'google-ai-studio': 'test-gemini-placeholder' },
    );
    const gemRes = await geminiClient.invoke({
      provider: 'google-ai-studio',
      upstreamModelId: 'gemini-3.5-flash-lite',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 16,
    });
    expect(gemRes.modelServed).toBeNull();

    // Zero-signup E2E probe fails with missing_model_identity when modelServed is null
    const zsModel = ALL_MODELS.find((m) =>
      m.routes.some((r) => r.provider === 'kilo-gateway' && ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider)),
    ) ?? ALL_MODELS.find((m) => m.routes.some((r) => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider)))!;
    const zsRoute = zsModel.routes.find((r) => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider))!;
    const probeOutcome = await executeZeroSignupE2EProbe({
      env,
      target: { model: zsModel, route: zsRoute, routeKey: makeRouteKey(zsRoute.provider, zsRoute.upstreamModelId) },
      invoker: {
        async invoke() {
          return makeMockResponse({ text: 'ok', modelServed: null });
        },
      },
    });
    expect(probeOutcome.passed).toBe(false);
    expect(probeOutcome.errorCode).toBe('missing_model_identity');

    // Live proof fails and omits upstreamModelReturned from signed receipt when modelServed is null
    const liveRes = await executeLiveProof({
      env,
      request: {
        modelId: 'thinkingmachines/inkling-2-small',
        nonce: 'missing-model-nonce-1234',
        providerApiKey: 'test-key-placeholder',
      },
      store,
      invoker: {
        async invoke(req) {
          return makeMockResponse({
            text: 'ok',
            modelServed: null,
            toolCalls: [
              {
                id: 'c_missing',
                type: 'function',
                function: {
                  name: 'wireseal_attest_echo',
                  arguments: JSON.stringify({ nonce: req.nonce, verified: true }),
                },
              },
            ],
          });
        },
      },
    });
    expect(liveRes.passed).toBe(false);
    expect(liveRes.telemetry.upstreamModelReturned).toBeNull();
    expect('upstreamModelReturned' in liveRes.receipt).toBe(false);
  });

  it('#20: decays challenge freshness points after 15 minutes while preserving exact fidelity and integrity components', async () => {
    // 10 integrity (tool=5 + needle=0 + fallback=5) + 35 fidelity + 20 origin + 10 transparency = 75
    const fresh = computeTrustScore({
      proofTier: 'T1-Audited',
      passRate7d: 1,
      toolCallF1: 0.5,
      needleRecallScore: 0,
      zeroSilentFallbackClean: true,
      stalenessMinutes: 5,
      merkleLogConsistent: true,
      latestProbeFailed: false,
    });
    expect(fresh.integrityScore).toBe(10);
    expect(fresh.transparencyScore).toBe(10);
    expect(fresh.total).toBe(75);

    // At 30m: loses 5 freshness points ONLY -> 70 (does NOT reconstruct integrity as 15!)
    const at30m = applyChallengeScoreStaleness(fresh, 30, { previousEvaluatedAgeMinutes: 5 });
    expect(at30m.integrityScore).toBe(10);
    expect(at30m.fidelityScore).toBe(35);
    expect(at30m.transparencyScore).toBe(5);
    expect(at30m.total).toBe(70);
    expect(at30m.cappedByCircuitBreaker).toBe(false);

    // At 61m: still preserves exact integrityScore=10 and applies 49 cap
    const at61m = applyChallengeScoreStaleness(at30m, 61, { previousEvaluatedAgeMinutes: 30 });
    expect(at61m.integrityScore).toBe(10);
    expect(at61m.transparencyScore).toBe(5);
    expect(at61m.total).toBe(49);
    expect(at61m.cappedByCircuitBreaker).toBe(true);
    expect(at61m.capReason).toBe('stale-over-60m');

    // End-to-end compactor test: 30m-old challenge receipt drops from 85 -> 80
    const { store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const keyFixture = await createTestEd25519Fixture('wireseal-fresh-decay');
    const nowMs = Date.parse('2026-12-26T14:30:00.000Z');
    const chalAt = new Date(nowMs - 30 * 60 * 1000).toISOString();
    const evalAt = new Date(nowMs - 25 * 60 * 1000).toISOString();
    const model = getModelById('google/gemma-4-31b-it:free')!;

    const challengeReceipt = await signReceipt(
      {
        version: '1',
        receiptId: 'rcpt_challenge_30m_0000001',
        issuedAt: chalAt,
        keyId: keyFixture.keyId,
        modelRequested: model.id,
        modelServed: model.id,
        upstreamProvider: model.routes[0]!.provider,
        upstreamRequestId: 'req_chal_30m',
        proofTier: 'T1-Audited',
        quotaSource: 'byok',
        stream: false,
        requestSha256: 'e'.repeat(64),
        responseSha256: 'f'.repeat(64),
        promptTokens: 5,
        completionTokens: 5,
        ttftMs: 50,
        latencyMs: 100,
        upstreamOrigin: 'https://openrouter.ai',
        upstreamModelRequested: model.routes[0]!.upstreamModelId,
        upstreamModelReturned: model.routes[0]!.upstreamModelId,
        silentSwapDetected: false,
        toolCallSafety: 'schema-valid',
        zdrEnforced: false,
        privacyPolicy: 'zdr',
        failoverCount: 0,
        attemptedProviders: [model.routes[0]!.provider],
      },
      keyFixture.privateKey,
    );
    await store.putReceipt(challengeReceipt, 7 * 24 * 60 * 60);

    const record85 = ModelStatusRecordSchema.parse({
      modelId: model.id,
      liveAvailable: true,
      verificationState: 'challenge-verified',
      trustScore: computeTrustScore({
        proofTier: 'T1-Audited',
        passRate7d: 1,
        toolCallF1: 1,
        needleRecallScore: 1,
        zeroSilentFallbackClean: true,
        stalenessMinutes: 5,
        merkleLogConsistent: true,
        latestProbeFailed: false,
      }),
      passive: {
        observedCalls24h: 1,
        successCount24h: 1,
        rateLimit429Count24h: 0,
        p50TtftMs: 50,
        p50TokPerSec: 50,
        modelMatchPct: 100,
        toolSafetyPct: 100,
        silentSwapCount24h: 0,
        toolBlockCount24h: 0,
        lastObservedAt: chalAt,
      },
      quantization: null,
      latestReceiptId: challengeReceipt.receiptId,
      latestReceiptAt: chalAt,
      challengeReceiptId: challengeReceipt.receiptId,
      challengeReceiptAt: chalAt,
      activeProvider: model.routes[0]!.provider,
    });
    expect(record85.trustScore?.total).toBe(85);
    await kv.put(
      KV_MODELS_STATUS_KEY,
      JSON.stringify({ updatedAt: evalAt, [model.id]: record85 }),
    );
    await kv.put(
      KV_MODELS_HEALTH_KEY,
      JSON.stringify({ version: 1, updatedAt: evalAt, probesExecuted: 0, models: {} }),
    );

    await runBatchCompaction({
      env: {
        ENVIRONMENT: 'test',
        RECEIPT_STORE_DRIVER: 'd1',
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
        WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      },
      store,
      nowMs,
      fetchFn: async () => new Response('{}', { status: 404 }),
      quarantineIncidentsLoader: async () => [],
    });

    const updatedRoot = JSON.parse((await kv.get(KV_MODELS_STATUS_KEY))!) as Record<string, unknown>;
    const updatedModel = ModelStatusRecordSchema.parse(updatedRoot[model.id]);
    expect(updatedModel.verificationState).toBe('challenge-verified');
    expect(updatedModel.trustScore?.transparencyScore).toBe(5);
    expect(updatedModel.trustScore?.total).toBe(80);
  });
});
