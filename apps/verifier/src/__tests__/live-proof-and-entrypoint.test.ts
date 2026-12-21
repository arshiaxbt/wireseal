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
          upstreamRequestId: 'or_live_req_01',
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

    // Call 1 via Service Binding RPC using semantic alias `wireseal/flagship` -> prime-intellect/intellect-4:free (Track A!)
    const res1 = await entrypoint.runLiveProof({
      modelId: 'wireseal/flagship',
      prompt: secretPrompt,
      nonce: 'client-nonce-aaaa1111',
    });

    // Call 2 with identical prompt but DIFFERENT nonce -> must produce distinct binding & signature
    const res2 = await entrypoint.runLiveProof({
      modelId: 'wireseal/flagship',
      prompt: secretPrompt,
      nonce: 'client-nonce-bbbb2222',
    });

    expect(res1.ok).toBe(true);
    expect(res1.nonce).toBe('client-nonce-aaaa1111');
    expect(res1.telemetry.modelRequested).toBe('wireseal/flagship');
    expect(res1.telemetry.modelServed).toBe('prime-intellect/intellect-4:free');
    expect(res1.telemetry.probeTrack).toBe('track-a-logprob');
    expect(res1.telemetry.logprobsAvailable).toBe(true);
    expect(res1.telemetry.topTokenLogprob).toBeCloseTo(-0.19, 3);

    // Nonce cryptographic binding checks
    expect(res1.challengeBindingSha256).not.toBe(res2.challengeBindingSha256);
    expect(res1.receipt.requestSha256).not.toBe(res2.receipt.requestSha256);
    expect(res1.receipt.signature).not.toBe(res2.receipt.signature);

    // Verify Ed25519 receipt signature using returned public JWK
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

  it('respects upstreamOverride="kilo-gateway" on Flint 1.1 by switching dynamically to Track B without sending logprobs', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('wireseal-kilo-live');
    let observedReq: UpstreamCompletionRequest | null = null;

    const invoker: UpstreamInvoker = {
      async invoke(req) {
        observedReq = req;
        return makeMockResponse({
          text: 'Kilo Gateway behavioral reply',
          modelServed: 'recursive/flint-v1.1:free',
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
      modelId: 'recursive/flint-v1.1:free',
      prompt: 'Explain Ed25519 signatures in one sentence.',
      nonce: 'kilo-nonce-12345678',
      upstreamOverride: 'kilo-gateway',
    });

    expect(observedReq!.provider).toBe('kilo-gateway');
    expect(observedReq!.logprobs).toBe(false);
    expect(res.telemetry.upstreamProvider).toBe('kilo-gateway');
    expect(res.telemetry.probeTrack).toBe('track-b-behavioral');
    expect(res.telemetry.logprobsAvailable).toBe(false);
    expect(res.telemetry.logprobDrift).toBeNull();
    expect(res.telemetry.behavioralScore).toBe(1);
  });

  it('supports all 9 providers in upstream-client, rejects Pollinations pk_ keys, and strips logprobs on non-logprob providers', async () => {
    const seen: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch = async (input: string | URL, init?: RequestInit) => {
      seen.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return new Response(
        JSON.stringify({
          id: 'cmpl_ok',
          model: 'test-model',
          choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    // Reject Pollinations pk_ publishable keys
    const pkInvoker = createUpstreamInvoker({}, mockFetch, {
      'pollinations-byop': 'pk_publishable_bad_key',
    });
    await expect(
      pkInvoker.invoke({
        provider: 'pollinations-byop',
        upstreamModelId: 'openai/gpt-6.2-astra',
        messages: [{ role: 'user', content: 'hi' }],
        maxTokens: 16,
      }),
    ).rejects.toThrow(/publishable pk_ keys are rejected/i);

    const invoker = createUpstreamInvoker({}, mockFetch, {
      openrouter: 'sk-or-v1-test',
      'pollinations-byop': 'sk_pollinations_test',
      'nvidia-nim': 'nvapi-test',
      groq: 'gsk_test',
      'kilo-gateway': 'kilo_pat_test',
      cohere: 'cohere_test',
      'z-ai': 'zai_test',
      sambanova: 'samba_test',
    });

    await invoker.invoke({
      provider: 'pollinations-byop',
      upstreamModelId: 'openai/gpt-6.2-astra',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 16,
      logprobs: true,
    });
    await invoker.invoke({
      provider: 'kilo-gateway',
      upstreamModelId: 'subquadratic/subq-savant-1.4',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 16,
      logprobs: true,
    });
    await invoker.invoke({
      provider: 'cohere',
      upstreamModelId: 'command-a-plus-05-2026',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 16,
      logprobs: true,
    });
    await invoker.invoke({
      provider: 'z-ai',
      upstreamModelId: 'glm-4.7-flash',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 16,
      logprobs: true,
    });
    await invoker.invoke({
      provider: 'sambanova',
      upstreamModelId: 'GLM-5.3',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 16,
      logprobs: true,
    });

    expect(seen.map((s) => s.url)).toEqual([
      'https://gen.pollinations.ai/v1/chat/completions',
      'https://ai-gateway.kilo.ai/api/v1/chat/completions',
      'https://api.cohere.com/compatibility/v1/chat/completions',
      'https://api.z.ai/api/paas/v4/chat/completions',
      'https://api.sambanova.ai/v1/chat/completions',
    ]);
    for (const call of seen) {
      expect(call.body['logprobs']).toBeUndefined();
      expect(call.body['top_logprobs']).toBeUndefined();
    }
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
          modelId: 'nvidia/nemotron-3.5-lightning:free',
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
          modelId: 'nvidia/nemotron-3.5-lightning:free',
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
          modelId: 'nvidia/nemotron-3.5-lightning:free',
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

  it('enforces Zero-Operator-AI-Spend, Google x-goog-api-key header-only, and fail-closed prod signing key', async () => {
    // 1. Refuse calling any upstream without a caller-provided key (zero operator AI keys!)
    const keylessInvoker = createUpstreamInvoker({});
    await expect(
      keylessInvoker.invoke({
        provider: 'openrouter',
        upstreamModelId: 'prime-intellect/intellect-4:free',
        messages: [{ role: 'user', content: 'hi' }],
        maxTokens: 8,
      }),
    ).rejects.toThrow(/Caller-owned credential required/i);

    // 2. Google AI Studio: fail-closed on ?key= query URL, exclusively send x-goog-api-key header
    expect(() =>
      assertNoGoogleUrlQueryKey(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=AIzaSecret',
      ),
    ).toThrow(/x-goog-api-key/i);

    let capturedGoogleUrl = '';
    let capturedGoogleHeaders: Headers | null = null;
    const googleInvoker = createUpstreamInvoker(
      {},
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
      { 'google-ai-studio': 'AIzaTestHeaderOnlyKey' },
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

    // Silent substitution: requested z-ai/glm-5.3:free on OpenRouter, upstream secretly served cheap-7b-model!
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
      modelId: 'z-ai/glm-5.3:free',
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
    expect(detectSilentModelFallback('nvidia/nemotron-3-ultra-550b-a55b:free', 'nemotron-3')).toBe(
      true,
    );
    expect(detectSilentModelFallback('deepseek-v4.1-flash-free', 'deepseek')).toBe(true);
    expect(detectSilentModelFallback('google/gemma-4-31b-it:free', 'gemma-4')).toBe(true);
    expect(detectSilentModelFallback('prime-intellect/intellect-4:free', 'intellect')).toBe(true);
    expect(detectSilentModelFallback('qwen/qwen4-35b-a3b', 'qwen/qwen4-7b')).toBe(true);
    expect(detectSilentModelFallback('qwen/qwen4-35b-a3b', 'qwen/qwen4-35b-7b')).toBe(true);

    // Valid snapshot / full instruct / -free tags MUST NOT false-flag (false)
    expect(detectSilentModelFallback('gemini-4-hydrogen', 'gemini-4-hydrogen-001')).toBe(false);
    expect(
      detectSilentModelFallback('deepseek-v4.1-flash-free', 'deepseek-v4.1-flash-1214'),
    ).toBe(false);
    expect(
      detectSilentModelFallback(
        'prime-intellect/intellect-4:free',
        'prime-intellect/intellect-4-20261219',
      ),
    ).toBe(false);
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
      modelId: 'nvidia/nemotron-3.5-lightning:free',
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
