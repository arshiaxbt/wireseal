// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildTileBytes,
  canonicalReceiptPayload,
  computeMerkleRoot,
  exportPublicJwk,
  generateEd25519KeyPair,
  hashLeaf,
  MERKLE_HASH_BYTES,
  TILE_WIDTH,
  PrivacyPolicySchema,
  QuotaSourceSchema,
  signCheckpoint,
  signReceipt,
  WiresealReceiptPayloadSchema,
  type Ed25519PublicJwk,
  type WiresealJwks,
  type WiresealReceipt,
  type WiresealReceiptPayload,
} from '@wireseal/shared';
import {
  ALLOWED_PRIVACY_POLICIES,
  ALLOWED_QUOTA_SOURCES,
  ALLOWED_RECEIPT_CORE_KEYS,
  resetClientJwksCacheForTests,
  verifyReceiptInBrowser,
  verifyReceiptProofInBrowser,
  verifyReceiptMerkleInclusionInBrowser,
} from '../verify-client';

const PROD_JWK: Ed25519PublicJwk = {
  kty: 'OKP',
  crv: 'Ed25519',
  x: 'DfTZszcU0rcfrff6C-SiPawngQluH0yNkcg6XlGNTUA',
  kid: 'wireseal-prod-v1',
  use: 'sig',
  alg: 'EdDSA',
};

const PROD_JWKS: WiresealJwks = { keys: [PROD_JWK] };

const PROD_RECEIPT_ASTRA: WiresealReceipt = {
  version: '1',
  receiptId: 'rcpt_5O1FIeRA99W2KyjfGhTrsnsT',
  issuedAt: '2026-12-22T23:57:57.942Z',
  keyId: 'wireseal-prod-v1',
  modelRequested: 'openai/gpt-6.2-astra',
  modelServed: 'openai/gpt-6.2-astra',
  upstreamProvider: 'pollinations-byop',
  upstreamRequestId: 'd7ae55be-3062-420a-843b-d2a090d3c9f4',
  proofTier: 'T1-Audited',
  quotaSource: 'oauth-pollinations',
  stream: false,
  requestSha256: 'b21226550dd6a58ca5c1d5392d21ef70a87ff2ff43c7c703275ab9c9aa9a0838',
  responseSha256: '2f627cc59fb4a46c41b9d7cb77f297b268ada0c02a798a8db0a798275986b864',
  promptTokens: 61,
  completionTokens: 32,
  ttftMs: 3747,
  latencyMs: 3747,
  upstreamOrigin: 'https://gen.pollinations.ai',
  upstreamModelRequested: 'openai/gpt-6.2-astra',
  upstreamModelReturned: 'gpt-6.2-astra',
  silentSwapDetected: false,
  toolCallSafety: 'no-tools',
  zdrEnforced: true,
  privacyPolicy: 'zdr',
  failoverCount: 0,
  attemptedProviders: ['pollinations-byop'],
  signature: 'JbWd9XJ9stK4gpXkJwLwLru11khVzehV9kuiucz9tddTubr_SX6Jqh1RmTXaNW8-vAvta5CTgpC4TigQIFpiDA',
  merkleIndex: 1,
  merkleRoot: 'u29LphidBo7tq2SZ6Hw1pWIg07+Dy+pd2gdPjnHqPPE=',
};

function oversizedResponse(limit: number, cancel: () => void, status = 200) {
  return new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(limit + 1)); },
    pull(controller) { controller.close(); }, cancel,
  }, { highWaterMark: 0 }), { status });
}

describe('Browser Ed25519 receipt & C2SP Merkle verification (verify-client)', () => {
  it('cancels the transparency lookup with the caller while leaving the shared JWKS fetch alone', async () => {
    const stop = new AbortController();
    const signals: AbortSignal[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      if (url === '/api/jwks') return Response.json(PROD_JWKS);
      stop.abort();
      return new Response(null, { status: 503 });
    }));
    await verifyReceiptProofInBrowser(PROD_RECEIPT_ASTRA, PROD_JWKS, 'https://gateway.test', stop.signal);
    expect(signals.map(signal => signal.aborted)).toEqual([false, true]);
  });

  it('keeps the checkpoint body deadline when the caller provides a signal without AbortSignal.any', async () => {
    vi.stubGlobal('AbortSignal', Object.defineProperty(class extends AbortSignal {}, 'any', { value: undefined }));
    vi.useFakeTimers();
    const caller = new AbortController();
    const opened = Promise.withResolvers<void>();
    const cancel = vi.fn();
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === '/api/jwks') return Response.json(PROD_JWKS);
      return new Response(new ReadableStream({ pull: () => opened.resolve(), cancel }));
    });
    try {
      const reading = verifyReceiptProofInBrowser(PROD_RECEIPT_ASTRA, PROD_JWKS, 'https://gateway.test', caller.signal);
      await opened.promise;
      await vi.advanceTimersByTimeAsync(8_001);
      expect(cancel).toHaveBeenCalledOnce();
      expect(caller.signal.aborted).toBe(false);
      expect((await reading).merkle.status).toBe('failed');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([200, 307])('discards an oversized or redirected checkpoint body (HTTP %i)', async status => {
    const cancel = vi.fn();
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === '/api/jwks') return Response.json(PROD_JWKS);
      return oversizedResponse(64 * 1024, cancel, status);
    });
    const result = await verifyReceiptProofInBrowser(PROD_RECEIPT_ASTRA, PROD_JWKS, 'https://gateway.test');
    expect(result.signature.ok).toBe(true);
    expect(result.merkle.status).toBe('failed');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('fetches a real second leaf but stops a chunked tile exceeding the C2SP width', async () => {
    const key = await generateEd25519KeyPair();
    const jwk = await exportPublicJwk(key.publicKey, 'tiles');
    const { signature: _sig, merkleIndex: _index, merkleRoot: _root, ...core } = PROD_RECEIPT_ASTRA;
    const leaves = [await hashLeaf(canonicalReceiptPayload(core)), await hashLeaf('next')];
    const checkpoint = await signCheckpoint({
      origin: 'wireseal.dev/transparency/v1', treeSize: 2, rootHash: await computeMerkleRoot(leaves),
    }, key.privateKey, jwk.kid);
    const cancel = vi.fn();
    let oversized = false;
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === '/api/jwks') return Response.json({ keys: [jwk] });
      if (url.endsWith('/checkpoint')) return new Response(checkpoint.note);
      return oversized ? oversizedResponse(TILE_WIDTH * MERKLE_HASH_BYTES, cancel) : new Response(buildTileBytes(leaves));
    });
    const check = () => verifyReceiptMerkleInclusionInBrowser(
      { ...PROD_RECEIPT_ASTRA, merkleIndex: 0 }, { keys: [jwk] }, jwk, 'https://gateway.test',
    );
    expect((await check()).status).toBe('verified');
    oversized = true;
    expect((await check()).status).toBe('failed');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('caps the client key set like the gateway proxy and retains the valid hydrated key', async () => {
    const cancel = vi.fn();
    vi.stubGlobal('fetch', async () => oversizedResponse(256 * 1024, cancel));
    expect((await verifyReceiptInBrowser(PROD_RECEIPT_ASTRA, PROD_JWKS)).ok).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
  });

  beforeEach(() => {
    resetClientJwksCacheForTests();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(PROD_JWKS), { status: 200 })),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetClientJwksCacheForTests();
  });

  it('keeps ALLOWED_RECEIPT_CORE_KEYS, ALLOWED_QUOTA_SOURCES, and ALLOWED_PRIVACY_POLICIES in exact 1:1 schema parity with @wireseal/shared', () => {
    const clientKeys = Array.from(ALLOWED_RECEIPT_CORE_KEYS).sort();
    const sharedKeys = Object.keys(WiresealReceiptPayloadSchema.shape).sort();
    expect(clientKeys).toEqual(sharedKeys);
    expect(ALLOWED_RECEIPT_CORE_KEYS.has('neverStopActive')).toBe(true);

    const clientQuotaSources = Array.from(ALLOWED_QUOTA_SOURCES).sort();
    const sharedQuotaSources = [...QuotaSourceSchema.options].sort();
    expect(clientQuotaSources).toEqual(sharedQuotaSources);
    expect(ALLOWED_QUOTA_SOURCES.has('oauth-pollinations')).toBe(true);
    expect(ALLOWED_QUOTA_SOURCES.has('sandbox')).toBe(true);
    expect(ALLOWED_QUOTA_SOURCES.has('oauth-kilo')).toBe(true);
    expect(ALLOWED_QUOTA_SOURCES.has('zero-signup-cloud')).toBe(true);

    const clientPrivacy = Array.from(ALLOWED_PRIVACY_POLICIES).sort();
    const sharedPrivacy = [...PrivacyPolicySchema.options].sort();
    expect(clientPrivacy).toEqual(sharedPrivacy);
    expect(ALLOWED_PRIVACY_POLICIES.has('upstream-logs-no-train')).toBe(true);
  });

  it('verifies V4.1 signed receipts using oauth-kilo, zero-signup-cloud, and upstream-logs-no-train', async () => {
    const kp = await generateEd25519KeyPair(true);
    const jwk = await exportPublicJwk(kp.publicKey, 'wireseal-v41-test-v1');
    const jwks: WiresealJwks = { keys: [jwk] };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(jwks), { status: 200 })),
    );

    const kiloPayload: WiresealReceiptPayload = {
      version: '1',
      receiptId: 'rcpt_V41KiloOAuthVerify1',
      issuedAt: '2026-12-23T12:20:00.000Z',
      keyId: jwk.kid,
      modelRequested: 'prime-intellect/intellect-4:free',
      modelServed: 'prime-intellect/intellect-4:free',
      upstreamProvider: 'kilo-gateway',
      upstreamRequestId: 'req_kilo_01',
      proofTier: 'T1-Audited',
      quotaSource: 'oauth-kilo',
      stream: false,
      requestSha256: '3'.repeat(64),
      responseSha256: '4'.repeat(64),
      promptTokens: 32,
      completionTokens: 64,
      ttftMs: 180,
      latencyMs: 540,
      upstreamOrigin: 'https://ai-gateway.kilo.ai',
      upstreamModelRequested: 'prime-intellect/intellect-4:free',
      upstreamModelReturned: 'prime-intellect/intellect-4:free',
      silentSwapDetected: false,
      toolCallSafety: 'no-tools',
      zdrEnforced: false,
      privacyPolicy: 'upstream-trains',
      failoverCount: 0,
      attemptedProviders: ['kilo-gateway'],
    };

    const zeroSignupPayload: WiresealReceiptPayload = {
      version: '1',
      receiptId: 'rcpt_V41ZeroSignupCloud1',
      issuedAt: '2026-12-23T12:21:00.000Z',
      keyId: jwk.kid,
      modelRequested: 'deepseek/deepseek-v4.1-flash',
      modelServed: 'deepseek/deepseek-v4.1-flash',
      upstreamProvider: 'aihorde',
      upstreamRequestId: 'req_horde_01',
      proofTier: 'T2-Proven',
      quotaSource: 'zero-signup-cloud',
      stream: false,
      requestSha256: '5'.repeat(64),
      responseSha256: '6'.repeat(64),
      promptTokens: 18,
      completionTokens: 42,
      ttftMs: 390,
      latencyMs: 910,
      upstreamOrigin: 'https://oai.aihorde.net',
      upstreamModelRequested: 'deepseek/deepseek-v4.1-flash',
      upstreamModelReturned: 'deepseek/deepseek-v4.1-flash',
      silentSwapDetected: false,
      toolCallSafety: 'no-tools',
      zdrEnforced: false,
      privacyPolicy: 'upstream-logs-no-train',
      failoverCount: 0,
      attemptedProviders: ['aihorde'],
    };

    const kiloReceipt = await signReceipt(kiloPayload, kp.privateKey);
    const zeroSignupReceipt = await signReceipt(zeroSignupPayload, kp.privateKey);

    const kiloRes = await verifyReceiptInBrowser(kiloReceipt, jwks);
    expect(kiloRes.ok).toBe(true);

    const hordeRes = await verifyReceiptInBrowser(zeroSignupReceipt, jwks);
    expect(hordeRes.ok).toBe(true);
  });

  it('verifies the real production GPT-6.2 Astra receipt with BOTH native WebCrypto AND simulated NotSupportedError fallback', async () => {
    // 1. Native WebCrypto path
    const nativeRes = await verifyReceiptInBrowser(PROD_RECEIPT_ASTRA, PROD_JWKS);
    expect(nativeRes.ok).toBe(true);
    if (nativeRes.ok) {
      expect(nativeRes.kid).toBe('wireseal-prod-v1');
    }

    // 2. Simulated Chrome <137 / Brave / Edge <137 / WebView where Ed25519 importKey throws NotSupportedError
    const importSpy = vi
      .spyOn(globalThis.crypto.subtle, 'importKey')
      .mockRejectedValue(new DOMException('Algorithm not supported', 'NotSupportedError'));
    try {
      const fallbackRes = await verifyReceiptInBrowser(PROD_RECEIPT_ASTRA, PROD_JWKS);
      expect(fallbackRes.ok).toBe(true);
      if (fallbackRes.ok) {
        expect(fallbackRes.kid).toBe('wireseal-prod-v1');
      }

      // Tampered payload MUST still fail cryptographically on pure-JS fallback
      const tamperedRes = await verifyReceiptInBrowser(
        { ...PROD_RECEIPT_ASTRA, completionTokens: 999 },
        PROD_JWKS,
      );
      expect(tamperedRes.ok).toBe(false);
      if (!tamperedRes.ok) {
        expect(tamperedRes.reason).toContain('Ed25519 signature verification failed');
      }
    } finally {
      importSpy.mockRestore();
    }

    // 3. Simulated Safari/WebKit JWK quirk where importKey('jwk') throws DataError but importKey('raw') succeeds
    const realImportKey = globalThis.crypto.subtle.importKey.bind(globalThis.crypto.subtle);
    const safariSpy = vi
      .spyOn(globalThis.crypto.subtle, 'importKey')
      .mockImplementation((format: unknown, ...rest: unknown[]) => {
        if (format === 'jwk') {
          return Promise.reject(new DOMException('Unsupported JWK format', 'DataError'));
        }
        return (realImportKey as (...args: unknown[]) => Promise<CryptoKey>)(format, ...rest);
      });
    try {
      const safariRes = await verifyReceiptInBrowser(PROD_RECEIPT_ASTRA, PROD_JWKS);
      expect(safariRes.ok).toBe(true);
    } finally {
      safariSpy.mockRestore();
    }
  });

  it('verifies a signed Never-Stop receipt (neverStopActive: true) under native WebCrypto and pure-JS fallback', async () => {
    const kp = await generateEd25519KeyPair(true);
    const jwk = await exportPublicJwk(kp.publicKey, 'wireseal-never-stop-v1');
    const jwks: WiresealJwks = { keys: [jwk] };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(jwks), { status: 200 })),
    );

    const payload: WiresealReceiptPayload = {
      version: '1',
      receiptId: 'rcpt_NeverStopVerifyTest1',
      issuedAt: '2026-12-23T00:10:00.000Z',
      keyId: jwk.kid,
      modelRequested: 'wireseal/never-stop',
      modelServed: 'google/gemini-helium',
      upstreamProvider: 'google-ai-studio',
      upstreamRequestId: 'req_never_stop_01',
      proofTier: 'T1-Audited',
      quotaSource: 'byok',
      stream: false,
      requestSha256: '1'.repeat(64),
      responseSha256: '2'.repeat(64),
      promptTokens: 20,
      completionTokens: 48,
      ttftMs: 210,
      latencyMs: 620,
      upstreamOrigin: 'https://generativelanguage.googleapis.com',
      upstreamModelRequested: 'gemini-helium',
      upstreamModelReturned: 'gemini-helium',
      silentSwapDetected: false,
      toolCallSafety: 'no-tools',
      zdrEnforced: false,
      privacyPolicy: 'upstream-trains',
      failoverCount: 1,
      failoverReason: 'primary_rate_limited',
      attemptedProviders: ['openrouter', 'google-ai-studio'],
      neverStopActive: true,
    };

    const receipt = await signReceipt(payload, kp.privateKey);
    const nativeRes = await verifyReceiptInBrowser(receipt, jwks);
    expect(nativeRes.ok).toBe(true);

    const importSpy = vi
      .spyOn(globalThis.crypto.subtle, 'importKey')
      .mockRejectedValue(new DOMException('NotSupportedError', 'NotSupportedError'));
    try {
      const fallbackRes = await verifyReceiptInBrowser(receipt, jwks);
      expect(fallbackRes.ok).toBe(true);
    } finally {
      importSpy.mockRestore();
    }
  });

  it('distinguishes schema validation failures from cryptographic signature mismatch', async () => {
    const receiptWithPlaintext = {
      ...PROD_RECEIPT_ASTRA,
      prompt: 'secret plaintext must be rejected',
    } as unknown as WiresealReceipt;

    const res1 = await verifyReceiptInBrowser(receiptWithPlaintext, PROD_JWKS);
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.reason).toContain('schema validation');
      expect(res1.reason).not.toContain('Ed25519 signature verification failed');
    }

    const receiptWithBadOrigin = {
      ...PROD_RECEIPT_ASTRA,
      upstreamOrigin: 'not-a-valid-url',
    } as unknown as WiresealReceipt;
    const res2 = await verifyReceiptInBrowser(receiptWithBadOrigin, PROD_JWKS);
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.reason).toContain('schema validation');
    }
  });

  it('busts stale client JWKS cache once when keyId is missing from cached keys', async () => {
    const kp1 = await generateEd25519KeyPair(true);
    const jwk1 = await exportPublicJwk(kp1.publicKey, 'wireseal-old-key');
    const kp2 = await generateEd25519KeyPair(true);
    const jwk2 = await exportPublicJwk(kp2.publicKey, 'wireseal-rotated-key');

    let fetchCount = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        fetchCount++;
        const keys = fetchCount === 1 ? [jwk1] : [jwk1, jwk2];
        return new Response(JSON.stringify({ keys }), { status: 200 });
      }),
    );

    const basePayload: Omit<WiresealReceiptPayload, 'receiptId' | 'keyId'> = {
      version: '1',
      issuedAt: '2026-12-23T00:12:00.000Z',
      modelRequested: 'openai/gpt-6.2-astra',
      modelServed: 'openai/gpt-6.2-astra',
      upstreamProvider: 'pollinations-byop',
      upstreamRequestId: 'req_rotate',
      proofTier: 'T1-Audited',
      quotaSource: 'oauth-pollinations',
      stream: false,
      requestSha256: 'a'.repeat(64),
      responseSha256: 'b'.repeat(64),
      promptTokens: 10,
      completionTokens: 10,
      ttftMs: 100,
      latencyMs: 200,
    };

    const r1 = await signReceipt(
      { ...basePayload, receiptId: 'rcpt_RotateKeyFirst01', keyId: jwk1.kid },
      kp1.privateKey,
    );
    const r2 = await signReceipt(
      { ...basePayload, receiptId: 'rcpt_RotateKeySecond2', keyId: jwk2.kid },
      kp2.privateKey,
    );

    // Prime the 5-min cache with jwk1 only
    const res1 = await verifyReceiptInBrowser(r1, { keys: [] });
    expect(res1.ok).toBe(true);
    expect(fetchCount).toBe(1);

    // Receipt signed by rotated key should bust the stale cache and re-fetch once
    const res2 = await verifyReceiptInBrowser(r2, { keys: [] });
    expect(res2.ok).toBe(true);
    expect(fetchCount).toBe(2);
    if (res2.ok) {
      expect(res2.kid).toBe(jwk2.kid);
    }
  });

  it.each(['inline', 'remote', 'unpublished'])('refreshes a missing checkpoint signer once for an older receipt (%s)', async mode => {
    const key = await generateEd25519KeyPair();
    const jwk = await exportPublicJwk(key.publicKey, 'next-signer');
    const { signature: _sig, merkleIndex: _index, merkleRoot: _root, ...core } = PROD_RECEIPT_ASTRA;
    const leaf = await hashLeaf(canonicalReceiptPayload(core));
    const cp = await signCheckpoint({
      origin: 'wireseal.dev/transparency/v1', treeSize: 1, rootHash: leaf,
    }, key.privateKey, jwk.kid, jwk);
    const reads: (string | null)[] = [];
    let checkpointRequests = 0;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url === '/api/jwks') {
        reads.push(new Headers(init?.headers).get('cache-control'));
        return Response.json(reads.length === 1 || mode === 'unpublished' ? PROD_JWKS : { keys: [jwk, PROD_JWK] });
      }
      checkpointRequests++;
      return new Response(cp.note);
    });
    const check = () => verifyReceiptMerkleInclusionInBrowser(
      { ...PROD_RECEIPT_ASTRA, merkleIndex: 0 }, PROD_JWKS, undefined, 'https://gateway.test',
      mode === 'remote' ? undefined : { merkleProof: {
        index: 0, treeSize: 1, hashesBase64: [], checkpointNote: cp.note, origin: cp.origin,
        leafHashHex: Buffer.from(leaf).toString('hex'), rootHashBase64: cp.rootHashBase64,
      } },
    );
    expect((await check()).status).toBe(mode === 'unpublished' ? 'failed' : 'verified');
    expect(checkpointRequests).toBe(mode === 'inline' ? 0 : 1);
    expect(reads).toEqual([null, 'no-cache']);
  });

  it('coalesces cold-cache key rotation retries for a combined signature and inclusion check', async () => {
    const reads: (string | null)[] = [];
    const old = await exportPublicJwk((await generateEd25519KeyPair()).publicKey, 'older');
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url !== '/api/jwks') return new Response(null, { status: 404 });
      reads.push(new Headers(init?.headers).get('cache-control'));
      return Response.json({ keys: reads.length === 1 ? [old] : [PROD_JWK, old] });
    }));
    const result = await verifyReceiptProofInBrowser(PROD_RECEIPT_ASTRA, { keys: [] }, 'https://gateway.test');
    expect(result.signature.ok).toBe(true);
    expect(reads).toEqual([null, 'no-cache']);
  });

  it('does not let malformed candidates mask a valid hydrated public key', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      keys: [null, { ...PROD_JWK, kty: 'EC' }],
    })));
    expect((await verifyReceiptInBrowser(PROD_RECEIPT_ASTRA, PROD_JWKS)).ok).toBe(true);
  });

  it('prefers the requested key ID before deduplicating public material shared by two key IDs', async () => {
    const calls = vi.fn(async () => Response.json({ keys: [{ ...PROD_JWK, kid: 'prior-id' }, PROD_JWK] }));
    vi.stubGlobal('fetch', calls);
    const result = await verifyReceiptInBrowser(PROD_RECEIPT_ASTRA, { keys: [] });
    expect(result.kid).toBe(PROD_JWK.kid);
    expect(calls).toHaveBeenCalledOnce();
  });

  it('discards a malformed directory key list when direct discovery succeeds', async () => {
    const malformed = { keys: {} } as unknown as WiresealJwks;
    expect((await verifyReceiptInBrowser(PROD_RECEIPT_ASTRA, malformed)).ok).toBe(true);
  });

  it('verifies C2SP Merkle checkpoint & tile inclusion in browser even when WebCrypto Ed25519 throws NotSupportedError', async () => {
    const kp = await generateEd25519KeyPair(true);
    const jwk = await exportPublicJwk(kp.publicKey, 'wireseal-merkle-browser-v1');
    const jwks: WiresealJwks = { keys: [jwk] };

    const corePayload: WiresealReceiptPayload = {
      version: '1',
      receiptId: 'rcpt_MerkleBrowserFallb1',
      issuedAt: '2026-12-23T00:15:00.000Z',
      keyId: jwk.kid,
      modelRequested: 'openai/gpt-6.2-astra',
      modelServed: 'openai/gpt-6.2-astra',
      upstreamProvider: 'pollinations-byop',
      upstreamRequestId: 'req_merkle_01',
      proofTier: 'T1-Audited',
      quotaSource: 'oauth-pollinations',
      stream: false,
      requestSha256: 'c'.repeat(64),
      responseSha256: 'd'.repeat(64),
      promptTokens: 15,
      completionTokens: 25,
      ttftMs: 140,
      latencyMs: 390,
      neverStopActive: true,
    };
    const signedReceipt = await signReceipt(corePayload, kp.privateKey);
    const leafHash = await hashLeaf(canonicalReceiptPayload(corePayload));
    const rootHash = await computeMerkleRoot([leafHash]);
    const checkpoint = await signCheckpoint(
      {
        origin: 'wireseal.dev/transparency/v1',
        treeSize: 1,
        rootHash,
      },
      kp.privateKey,
      jwk.kid,
    );
    const tileBytes = buildTileBytes([leafHash]);

    const receiptWithMerkle: WiresealReceipt = {
      ...signedReceipt,
      merkleIndex: 0,
      merkleRoot: checkpoint.rootHashBase64,
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url === '/api/jwks') {
          return new Response(JSON.stringify(jwks), { status: 200 });
        }
        if (url.endsWith('/v1/transparency/checkpoint')) {
          return new Response(checkpoint.note, {
            status: 200,
            headers: { 'Content-Type': 'text/plain' },
          });
        }
        if (url.endsWith('/v1/transparency/tile/0/000.p/1')) {
          return new Response(tileBytes, { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      }),
    );

    const importSpy = vi
      .spyOn(globalThis.crypto.subtle, 'importKey')
      .mockRejectedValue(new DOMException('Ed25519 unsupported', 'NotSupportedError'));
    try {
      const merkleRes = await verifyReceiptMerkleInclusionInBrowser(
        receiptWithMerkle,
        jwks,
        jwk,
        'https://api.wireseal.dev',
      );
      expect(merkleRes.status).toBe('verified');
      if (merkleRes.status === 'verified') {
        expect(merkleRes.treeSize).toBe(1);
        expect(merkleRes.merkleIndex).toBe(0);
        expect(merkleRes.checkpointOrigin).toBe('wireseal.dev/transparency/v1');
      }
    } finally {
      importSpy.mockRestore();
    }
  });
});
