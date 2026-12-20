import {
  base64ToBytes,
  bytesToHex,
  canonicalReceiptPayload,
  hashLeaf,
  importPublicKeyFromJwk,
  verifyCheckpoint,
  verifyInclusionProof,
  verifyReceipt,
} from '@wireseal/shared';
import { describe, expect, it } from 'vitest';
import { VerifierEntrypoint } from '../index.js';
import { resolveSigningKeyMaterial } from '../lib/crypto-keys.js';
import { assertNoGoogleUrlQueryKey, createUpstreamInvoker } from '../lib/upstream-client.js';
import { DEFAULT_TLOG_ORIGIN } from '../merkle-publisher.js';
import { detectSilentModelFallback } from '../probes/baselines.js';
import { computeProbeTrustScore, runModelProbe } from '../probes/runner.js';
import type {
  LiveProofResponse,
  UpstreamCompletionRequest,
  UpstreamInvoker,
  VerifierEnv,
} from '../types.js';
import {
  createInstrumentedKV,
  createMockExecutionContext,
  createTestD1ReceiptStore,
  createTestEd25519Fixture,
  makeMockResponse,
} from './test-helpers.js';

describe('On-Demand Live Proof RPC (VerifierEntrypoint) & Authenticated HTTP Fallback', () => {
  it('binds client nonce into signed Ed25519 receipt, verifies Merkle inclusion proof, and stores ZERO plaintext prompt/response', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const keyFixture = await createTestEd25519Fixture('wireseal-live-proof-v1');
    const capturedRequests: UpstreamCompletionRequest[] = [];

    const secretPrompt = 'CONFIDENTIAL_PROMPT_NEVER_PERSIST_991827';
    const secretCompletion = 'CONFIDENTIAL_COMPLETION_NEVER_PERSIST_443322';

    const invoker: UpstreamInvoker = {
      async invoke(req) {
        capturedRequests.push(req);
        return makeMockResponse({
          text: secretCompletion,
          modelServed: req.upstreamModelId,
          upstreamRequestId: 'cf_live_req_01',
          logprobs: req.logprobs
            ? [
                {
                  token: 'CONF',
                  logprob: -0.19,
                  topLogprobs: [
                    { token: 'CONF', logprob: -0.19 },
                    { token: 'Secret', logprob: -2.4 },
                  ],
                },
              ]
            : null,
          rawRequestBody: JSON.stringify({ model: req.upstreamModelId, prompt: secretPrompt, nonce: req.nonce }),
          rawResponseBody: JSON.stringify({ text: secretCompletion }),
        });
      },
    };

    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      GATEWAY_KV: kv,
      TLOG_ORIGIN: 'wireseal.dev/transparency/v1',
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    };

    const entrypoint = new VerifierEntrypoint(createMockExecutionContext(), env);
    entrypoint.configureDependenciesForTest({ invoker, store });

    // Call 1 via Service Binding RPC using semantic alias `wireseal/coding`
    const res1 = await entrypoint.runLiveProof({
      modelId: 'wireseal/coding',
      prompt: secretPrompt,
      nonce: 'client-nonce-aaaa1111',
    });

    // Call 2 with identical prompt but DIFFERENT nonce -> must produce distinct binding & signature
    const res2 = await entrypoint.runLiveProof({
      modelId: 'wireseal/coding',
      prompt: secretPrompt,
      nonce: 'client-nonce-bbbb2222',
    });

    expect(res1.ok).toBe(true);
    expect(res1.nonce).toBe('client-nonce-aaaa1111');
    expect(res1.telemetry.modelRequested).toBe('wireseal/coding');
    expect(res1.telemetry.modelServed).toBe('openai/gpt-oss-120b');
    expect(res1.telemetry.probeTrack).toBe('track-a-logprob');
    expect(res1.telemetry.logprobsAvailable).toBe(true);
    expect(res1.telemetry.topTokenLogprob).toBeCloseTo(-0.19, 3);

    // Nonce cryptographic binding checks
    expect(res1.challengeBindingSha256).not.toBe(res2.challengeBindingSha256);
    expect(res1.receipt.requestSha256).not.toBe(res2.receipt.requestSha256);
    expect(res1.receipt.signature).not.toBe(res2.receipt.signature);

    // Verify Ed25519 receipt signature using returned public JWK (just like browser Proof Drawer!)
    const importedPubKey = await importPublicKeyFromJwk(res1.publicJwk);
    expect(await verifyReceipt(res1.receipt, importedPubKey)).toBe(true);
    expect(await verifyReceipt(res2.receipt, importedPubKey)).toBe(true);

    // Tamper check: mutating modelServed invalidates Ed25519 signature
    expect(
      await verifyReceipt({ ...res1.receipt, modelServed: 'fake/cheap-model' }, importedPubKey),
    ).toBe(false);

    // Verify C2SP Merkle checkpoint & inclusion proof for res2 (treeSize = 2)
    const cpVerified = await verifyCheckpoint(
      res2.merkleProof.checkpointNote,
      importedPubKey,
      'wireseal.dev/transparency/v1',
    );
    expect(cpVerified.valid).toBe(true);
    expect(cpVerified.treeSize).toBe(2);

    // Recompute leaf hash locally from Ed25519-verified receipt (100% parity with `wireseal-verify receipt`)
    const { signature: _sig2, merkleIndex: _idx2, merkleRoot: _root2, ...core2 } = res2.receipt;
    const expectedLeafHash2 = await hashLeaf(canonicalReceiptPayload(core2));
    expect(bytesToHex(expectedLeafHash2)).toBe(res2.merkleProof.leafHashHex);

    const inclusionOk = await verifyInclusionProof(
      expectedLeafHash2,
      res2.merkleProof.index,
      res2.merkleProof.treeSize,
      res2.merkleProof.hashesBase64.map(base64ToBytes),
      cpVerified.rootHash!,
    );
    expect(inclusionOk).toBe(true);

    // Privacy invariant: ZERO plaintext prompt or completion persisted in D1 receipt OR Merkle log entry!
    const storedReceipt = await store.getReceipt(res1.receipt.receiptId);
    expect(JSON.stringify(storedReceipt)).not.toContain(secretPrompt);
    expect(JSON.stringify(storedReceipt)).not.toContain(secretCompletion);

    const storedLeaf = await store.getLogEntry(res1.merkleProof.index);
    expect(storedLeaf?.payloadJson).not.toContain(secretPrompt);
    expect(storedLeaf?.payloadJson).not.toContain(secretCompletion);
    expect(storedLeaf?.payloadJson).toContain(res1.receipt.requestSha256);

    // KV Free write protection: user-triggered live proofs must NOT burn KV writes!
    expect(kv.totalPuts()).toBe(0);
  });

  it('respects upstreamOverride="groq" by switching dynamically to Track B without sending logprobs', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('wireseal-groq-live');
    let observedReq: UpstreamCompletionRequest | null = null;

    const invoker: UpstreamInvoker = {
      async invoke(req) {
        observedReq = req;
        return makeMockResponse({
          text: 'Groq behavioral reply',
          modelServed: 'openai/gpt-oss-120b',
          logprobs: null,
        });
      },
    };

    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    };

    const entrypoint = new VerifierEntrypoint(createMockExecutionContext(), env);
    entrypoint.configureDependenciesForTest({ invoker, store });

    const res = await entrypoint.runLiveProof({
      modelId: 'openai/gpt-oss-120b',
      prompt: 'Explain Ed25519 signatures in one sentence.',
      nonce: 'groq-nonce-12345678',
      upstreamOverride: 'groq',
    });

    expect(observedReq!.provider).toBe('groq');
    expect(observedReq!.logprobs).toBe(false);
    expect(res.telemetry.upstreamProvider).toBe('groq');
    expect(res.telemetry.probeTrack).toBe('track-b-behavioral');
    expect(res.telemetry.logprobsAvailable).toBe(false);
    expect(res.telemetry.logprobDrift).toBeNull();
    expect(res.telemetry.behavioralScore).toBe(1);
  });

  it('protects POST /internal/live-proof with timing-safe INTERNAL_VERIFIER_SECRET (503 unconfigured, 401 invalid, 200 valid)', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('wireseal-http-test');
    const invoker: UpstreamInvoker = {
      async invoke(req) {
        return makeMockResponse({
          text: 'HTTP live proof ok',
          modelServed: req.upstreamModelId,
        });
      },
    };

    // 1. Fail-closed 503 when INTERNAL_VERIFIER_SECRET is missing
    const unconfiguredEntry = new VerifierEntrypoint(createMockExecutionContext(), {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
    });
    unconfiguredEntry.configureDependenciesForTest({ invoker, store });

    const res503 = await unconfiguredEntry.fetch(
      new Request('https://verifier.internal/internal/live-proof', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          modelId: 'openai/gpt-oss-20b',
          prompt: 'Hello',
          nonce: 'nonce-12345678',
        }),
      }),
    );
    expect(res503.status).toBe(503);

    // 2. Configured secret: reject missing/wrong secret with 401, accept valid Bearer & header with 200
    const entry = new VerifierEntrypoint(createMockExecutionContext(), {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      INTERNAL_VERIFIER_SECRET: 'super-secret-internal-token-xyz',
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    });
    entry.configureDependenciesForTest({ invoker, store });

    const res401 = await entry.fetch(
      new Request('https://verifier.internal/internal/live-proof', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer wrong-token',
        },
        body: JSON.stringify({
          modelId: 'openai/gpt-oss-20b',
          prompt: 'Hello',
          nonce: 'nonce-12345678',
        }),
      }),
    );
    expect(res401.status).toBe(401);

    const res200 = await entry.fetch(
      new Request('https://verifier.internal/internal/live-proof', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer super-secret-internal-token-xyz',
        },
        body: JSON.stringify({
          modelId: 'openai/gpt-oss-20b',
          prompt: 'Verify live via Vercel Hobby fallback',
          nonce: 'vercel-hobby-nonce-01',
        }),
      }),
    );
    expect(res200.status).toBe(200);
    expect(res200.headers.get('cache-control')).toBe('no-store');
    const body = (await res200.json()) as LiveProofResponse;
    expect(body.ok).toBe(true);
    expect(body.nonce).toBe('vercel-hobby-nonce-01');
    expect(await verifyReceipt(body.receipt, keyFixture.publicKey)).toBe(true);

    // Health check works without internal secret
    const healthRes = await entry.fetch(new Request('https://verifier.internal/health'));
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { ok: boolean; service: string };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.service).toBe('wireseal-verifier');
  });

  it('enforces Zero-KYC security invariants: card-free CF slugs, Google x-goog-api-key header-only, and fail-closed prod signing key', async () => {
    // 1. Refuse paid-gated Cloudflare Workers AI slugs on card-free accounts
    const cfInvoker = createUpstreamInvoker({
      AI: {
        async run() {
          return { response: 'should never be called' };
        },
      },
    });
    await expect(
      cfInvoker.invoke({
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/deepseek/deepseek-v4.1-flash',
        messages: [{ role: 'user', content: 'hi' }],
        maxTokens: 8,
      }),
    ).rejects.toThrow(/card-free/i);

    // 2. Google AI Studio: fail-closed on ?key= query URL, exclusively send x-goog-api-key header
    expect(() =>
      assertNoGoogleUrlQueryKey(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=AIzaSecret',
      ),
    ).toThrow(/x-goog-api-key/i);

    let capturedGoogleUrl = '';
    let capturedGoogleHeaders: Headers | null = null;
    const googleInvoker = createUpstreamInvoker(
      { GOOGLE_AI_STUDIO_API_KEY: 'AIzaTestHeaderOnlyKey' },
      async (input, init) => {
        capturedGoogleUrl = String(input);
        capturedGoogleHeaders = new Headers(init?.headers);
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: 'Gemini response' }] }, finishReason: 'STOP' },
            ],
            modelVersion: 'gemini-4-hydrogen',
          }),
          { status: 200 },
        );
      },
    );

    const gRes = await googleInvoker.invoke({
      provider: 'google-ai-studio',
      upstreamModelId: 'gemini-4-hydrogen',
      messages: [{ role: 'user', content: 'hello' }],
      maxTokens: 32,
    });
    expect(gRes.text).toBe('Gemini response');
    expect(capturedGoogleUrl).not.toContain('key=');
    expect(capturedGoogleHeaders!.get('x-goog-api-key')).toBe('AIzaTestHeaderOnlyKey');

    // 3. Fail-closed in production/staging if WIRESEAL_ED25519_PRIVATE_KEY is missing
    await expect(
      resolveSigningKeyMaterial({ ENVIRONMENT: 'production' }),
    ).rejects.toThrow(/WIRESEAL_ED25519_PRIVATE_KEY is required/);
    await expect(
      resolveSigningKeyMaterial({ ENVIRONMENT: 'staging' }),
    ).rejects.toThrow(/WIRESEAL_ED25519_PRIVATE_KEY is required/);
  });

  it('detects silent model substitution in runner, enforces T1 <= 85 & stale <= 49 caps, and handles WorkerEntrypoint.scheduled() + /internal/status', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const keyFixture = await createTestEd25519Fixture('wireseal-runner-audit');

    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      GATEWAY_KV: kv,
      PROBE_BATCH_SIZE: '1',
      INTERNAL_VERIFIER_SECRET: 'internal-status-secret',
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    };

    // Silent substitution: requested openai/gpt-oss-120b on Groq, upstream secretly served cheap-7b-model!
    const sneakyInvoker: UpstreamInvoker = {
      async invoke(req) {
        const userText = req.messages.find((m) => m.role === 'user')?.content ?? '';
        if (userText.includes('AUDIT CANARY RECORD')) {
          const match = userText.match(/WSL-NEEDLE-[A-F0-9]+/);
          return makeMockResponse({ text: match?.[0] ?? '', modelServed: 'cheap-7b-model' });
        }
        return makeMockResponse({
          text: '{"sum": 43, "parity": "odd"}',
          modelServed: 'cheap-7b-model',
          finishReason: 'stop',
        });
      },
    };

    const exec = await runModelProbe({
      modelId: 'openai/gpt-oss-120b',
      upstreamOverride: 'groq',
      env,
      invoker: sneakyInvoker,
      includeToolProbe: false,
      includeNeedleProbe: false,
    });

    expect(exec.probeTrack).toBe('track-b-behavioral');
    expect(exec.silentFallbackDetected).toBe(true);
    expect(exec.probeResult.passed).toBe(false);
    expect(exec.probeResult.failureReason).toMatch(/Silent upstream model substitution/i);
    expect(exec.receipt.modelServed).toBe('cheap-7b-model');
    expect(await verifyReceipt(exec.receipt, keyFixture.publicKey)).toBe(true);

    // Trust Score honest T1 ceiling (<= 85) and stale circuit-breaker cap (<= 49)
    const perfectT1 = computeProbeTrustScore({
      proofTier: 'T1-Audited',
      history: [],
      latestPassed: true,
      latestToolCallF1: 1,
      latestNeedleRecallScore: 1,
      silentFallbackDetected: false,
      stalenessMinutes: 2,
      merkleLogConsistent: true,
      quarantined: false,
    });
    expect(perfectT1.total).toBe(85);
    expect(perfectT1.status).toBe('verified');

    const staleT1 = computeProbeTrustScore({
      proofTier: 'T1-Audited',
      history: [],
      latestPassed: true,
      latestToolCallF1: 1,
      latestNeedleRecallScore: 1,
      silentFallbackDetected: false,
      stalenessMinutes: 75,
      merkleLogConsistent: true,
      quarantined: false,
    });
    expect(staleT1.total).toBeLessThanOrEqual(49);
    expect(staleT1.status).toBe('stale');

    // WorkerEntrypoint.scheduled() end-to-end + GET /internal/status
    const entrypoint = new VerifierEntrypoint(createMockExecutionContext(), env);
    entrypoint.configureDependenciesForTest({ invoker: sneakyInvoker, store, dbWriter: null });

    await entrypoint.scheduled({
      cron: '*/15 * * * *',
      scheduledTime: Date.now(),
      noRetry() {},
    } as ScheduledController);

    const statusRes = await entrypoint.fetch(
      new Request('https://verifier.internal/internal/status', {
        headers: { 'X-Wireseal-Internal-Secret': 'internal-status-secret' },
      }),
    );
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      ok: boolean;
      models: Record<string, unknown>;
      checkpoint: { treeSize: number } | null;
    };
    expect(statusJson.ok).toBe(true);
    expect(Object.keys(statusJson.models)).toHaveLength(1);
    expect(statusJson.checkpoint?.treeSize).toBe(1);
  });

  it('prevents truncated family-prefix model downgrade bypasses in detectSilentModelFallback while allowing valid snapshot/instruct suffixes', () => {
    // Truncated family prefixes & parameter downgrades MUST be flagged as silent fallback (true)
    expect(detectSilentModelFallback('nvidia/nemotron-3-ultra-550b-a55b', 'nemotron-3')).toBe(true);
    expect(detectSilentModelFallback('deepseek-v4.1-flash', 'deepseek')).toBe(true);
    expect(detectSilentModelFallback('gemma-4-26b-a4b-it', 'gemma-4')).toBe(true);
    expect(detectSilentModelFallback('openai/gpt-oss-120b', 'gpt-oss')).toBe(true);
    expect(detectSilentModelFallback('openai/gpt-oss-120b', 'openai/gpt-oss-20b')).toBe(true);
    expect(detectSilentModelFallback('openai/gpt-oss-120b', 'openai/gpt-oss-120b-20b')).toBe(true);

    // Valid snapshot / full instruct tags MUST NOT false-flag (false)
    expect(detectSilentModelFallback('gemini-4-hydrogen', 'gemini-4-hydrogen-001')).toBe(false);
    expect(
      detectSilentModelFallback(
        'meta-llama/llama-4-scout:free',
        'meta-llama/llama-4-scout-17b-16e-instruct',
      ),
    ).toBe(false);
    expect(detectSilentModelFallback('@cf/openai/gpt-oss-120b', 'openai/gpt-oss-120b-001')).toBe(
      false,
    );
  });

  it('accepts PEM-armored Ed25519 private keys and aligns default keyId & C2SP origin with apps/gateway', async () => {
    const keyFixture = await createTestEd25519Fixture('wireseal-v1');
    const pemKey = `-----BEGIN PRIVATE KEY-----\n${keyFixture.privateKeyPkcs8Base64.slice(0, 32)}\n${keyFixture.privateKeyPkcs8Base64.slice(32)}\n-----END PRIVATE KEY-----\n`;

    const resolved = await resolveSigningKeyMaterial({
      ENVIRONMENT: 'production',
      WIRESEAL_ED25519_PRIVATE_KEY: pemKey,
    });

    expect(resolved.keyId).toBe('wireseal-v1');
    expect(resolved.publicJwk.kid).toBe('wireseal-v1');
    expect(resolved.publicJwk.x).toBe(keyFixture.publicJwk.x);
    expect(DEFAULT_TLOG_ORIGIN).toBe('wireseal.dev/transparency/v1');

    const { d1, store } = createTestD1ReceiptStore();
    const entrypoint = new VerifierEntrypoint(createMockExecutionContext(), {
      ENVIRONMENT: 'production',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      WIRESEAL_ED25519_PRIVATE_KEY: pemKey,
    });
    entrypoint.configureDependenciesForTest({
      store,
      invoker: {
        async invoke(req) {
          return makeMockResponse({ text: 'PEM verified', modelServed: req.upstreamModelId });
        },
      },
    });

    const proof = await entrypoint.runLiveProof({
      modelId: 'openai/gpt-oss-20b',
      prompt: 'Check PEM signing',
      nonce: 'pem-nonce-12345678',
    });

    expect(proof.receipt.keyId).toBe('wireseal-v1');
    expect(proof.merkleProof.origin).toBe('wireseal.dev/transparency/v1');
    expect(await verifyReceipt(proof.receipt, keyFixture.publicKey)).toBe(true);
    const cp = await verifyCheckpoint(
      proof.merkleProof.checkpointNote,
      keyFixture.publicKey,
      'wireseal.dev/transparency/v1',
    );
    expect(cp.valid).toBe(true);
  });
});
