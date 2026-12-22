// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import {
  buildJwks,
  canonicalReceiptPayload,
  exportPrivatePkcs8Base64,
  exportPublicJwk,
  generateEd25519KeyPair,
  generateReceiptId,
  importPrivateKeyFromPkcs8Base64,
  importPublicKeyFromJwk,
  sha256Hex,
  signReceipt,
  verifyReceipt,
  type WiresealReceiptPayload,
} from '../index.js';

async function makeSamplePayload(): Promise<WiresealReceiptPayload> {
  return {
    version: '1',
    receiptId: generateReceiptId(),
    issuedAt: '2026-12-20T22:30:00.000Z',
    keyId: 'wireseal-ed25519-2026-01',
    modelRequested: 'wireseal/coding',
    modelServed: 'openai/gpt-oss-120b',
    upstreamProvider: 'cloudflare-workers-ai',
    upstreamRequestId: 'cf-req-987654321',
    proofTier: 'T1-Audited',
    quotaSource: 'sandbox',
    stream: false,
    requestSha256: await sha256Hex('{"model":"wireseal/coding","messages":[{"role":"user","content":"hi"}]}'),
    responseSha256: await sha256Hex('{"choices":[{"message":{"content":"hello"}}]}'),
    promptTokens: 12,
    completionTokens: 4,
    ttftMs: 140,
    latencyMs: 320,
  };
}

describe('Ed25519 receipt cryptography (WebCrypto)', () => {
  it('generates receipt IDs with rcpt_ prefix and sufficient entropy', () => {
    const ids = new Set(Array.from({ length: 50 }, () => generateReceiptId()));
    expect(ids.size).toBe(50);
    for (const id of ids) {
      expect(id).toMatch(/^rcpt_[A-Za-z0-9_-]{24}$/);
    }
  });

  it('computes RFC SHA-256 hex digests consistently', async () => {
    expect(await sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(await sha256Hex('wireseal')).toBe(
      await sha256Hex(new TextEncoder().encode('wireseal')),
    );
  });

  it('signs and verifies a receipt across PKCS8 and JWK export/import roundtrips', async () => {
    const keyPair = await generateEd25519KeyPair(true);
    const pkcs8 = await exportPrivatePkcs8Base64(keyPair.privateKey);
    const pubJwk = await exportPublicJwk(keyPair.publicKey, 'wireseal-ed25519-2026-01');
    const jwks = buildJwks([pubJwk]);

    expect(jwks.keys).toHaveLength(1);
    expect(jwks.keys[0]?.kty).toBe('OKP');
    expect(jwks.keys[0]?.crv).toBe('Ed25519');
    expect(jwks.keys[0]?.alg).toBe('EdDSA');

    const importedPriv = await importPrivateKeyFromPkcs8Base64(pkcs8);
    const importedPub = await importPublicKeyFromJwk(jwks.keys[0]!);

    const payload = await makeSamplePayload();
    const receipt = await signReceipt(payload, importedPriv);

    expect(await verifyReceipt(receipt, importedPub)).toBe(true);

    // Attaching post-logging Merkle coordinates does not break receipt Ed25519 signature
    const withMerkle = {
      ...receipt,
      merkleIndex: 42,
      merkleRoot: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    };
    expect(await verifyReceipt(withMerkle, importedPub)).toBe(true);
  });

  it('produces identical canonical payloads regardless of JS property order', async () => {
    const a = await makeSamplePayload();
    const b: WiresealReceiptPayload = {
      latencyMs: a.latencyMs,
      ttftMs: a.ttftMs,
      completionTokens: a.completionTokens,
      promptTokens: a.promptTokens,
      responseSha256: a.responseSha256,
      requestSha256: a.requestSha256,
      stream: a.stream,
      quotaSource: a.quotaSource,
      proofTier: a.proofTier,
      upstreamRequestId: a.upstreamRequestId,
      upstreamProvider: a.upstreamProvider,
      modelServed: a.modelServed,
      modelRequested: a.modelRequested,
      keyId: a.keyId,
      issuedAt: a.issuedAt,
      receiptId: a.receiptId,
      version: a.version,
    };
    expect(canonicalReceiptPayload(a)).toBe(canonicalReceiptPayload(b));
  });

  it('rejects any plaintext prompt or response fields via strict schema validation', async () => {
    const payload = await makeSamplePayload();
    const leakyPayload = {
      ...payload,
      prompt: 'secret user prompt',
    } as unknown as WiresealReceiptPayload;

    expect(() => canonicalReceiptPayload(leakyPayload)).toThrow();
  });

  it('detects tampering on signed fields, bad signatures, and wrong public keys', async () => {
    const keyPairA = await generateEd25519KeyPair(true);
    const keyPairB = await generateEd25519KeyPair(true);
    const payload = await makeSamplePayload();
    const receipt = await signReceipt(payload, keyPairA.privateKey);

    expect(await verifyReceipt({ ...receipt, modelServed: 'qwen/qwen3.8-27b' }, keyPairA.publicKey)).toBe(false);
    expect(await verifyReceipt({ ...receipt, proofTier: 'T3-Attested' }, keyPairA.publicKey)).toBe(false);
    expect(await verifyReceipt({ ...receipt, responseSha256: '0'.repeat(64) }, keyPairA.publicKey)).toBe(false);
    expect(await verifyReceipt({ ...receipt, upstreamProvider: 'groq' }, keyPairA.publicKey)).toBe(false);
    expect(await verifyReceipt({ ...receipt, signature: 'invalid-sig' }, keyPairA.publicKey)).toBe(false);
    expect(await verifyReceipt(receipt, keyPairB.publicKey)).toBe(false);
  });

  it('signs and verifies V3.0 optional safe-egress attestation fields and catches tampering on every one', async () => {
    const keyPair = await generateEd25519KeyPair(true);
    const base = await makeSamplePayload();
    const v3Payload: WiresealReceiptPayload = {
      ...base,
      upstreamOrigin: 'https://openrouter.ai',
      upstreamModelRequested: 'z-ai/glm-5.3:free',
      upstreamModelReturned: 'z-ai/glm-5.3:free',
      silentSwapDetected: false,
      toolCallSafety: 'schema-valid',
      zdrEnforced: true,
      privacyPolicy: 'zdr',
      failoverCount: 1,
      attemptedProviders: ['openrouter', 'sambanova'],
    };

    const signedV3 = await signReceipt(v3Payload, keyPair.privateKey);
    expect(await verifyReceipt(signedV3, keyPair.publicKey)).toBe(true);

    // Ensure canonical payload covers every V3.0 optional field
    const canonical = canonicalReceiptPayload(v3Payload);
    expect(canonical).toContain('"upstreamOrigin":"https://openrouter.ai"');
    expect(canonical).toContain('"toolCallSafety":"schema-valid"');
    expect(canonical).toContain('"zdrEnforced":true');

    // Tampering with any V3.0 field MUST invalidate the Ed25519 signature
    expect(
      await verifyReceipt({ ...signedV3, upstreamOrigin: 'https://evil.example' }, keyPair.publicKey),
    ).toBe(false);
    expect(
      await verifyReceipt({ ...signedV3, silentSwapDetected: true }, keyPair.publicKey),
    ).toBe(false);
    expect(
      await verifyReceipt({ ...signedV3, toolCallSafety: 'blocked-undeclared' }, keyPair.publicKey),
    ).toBe(false);
    expect(
      await verifyReceipt({ ...signedV3, zdrEnforced: false }, keyPair.publicKey),
    ).toBe(false);
    expect(
      await verifyReceipt({ ...signedV3, failoverCount: 2 }, keyPair.publicKey),
    ).toBe(false);
    expect(
      await verifyReceipt({ ...signedV3, attemptedProviders: ['openrouter'] }, keyPair.publicKey),
    ).toBe(false);

    // Backward compatibility: V1 payload without V3 optional fields omits them from canonical JSON
    const canonicalV1 = canonicalReceiptPayload(base);
    expect(canonicalV1).not.toContain('upstreamOrigin');
    expect(canonicalV1).not.toContain('toolCallSafety');
    expect(canonicalV1).not.toContain('routeTier');

    // V3.2 optional transparent routing & combo attestation fields + V3.6 neverStopActive
    const v32Payload: WiresealReceiptPayload = {
      ...v3Payload,
      routeTier: 'frontier',
      routeReason: 'auto-code: multi-file diff + tool schema',
      comboSlug: 'swe-daily',
      neverStopActive: true,
    };
    const signedV32 = await signReceipt(v32Payload, keyPair.privateKey);
    expect(await verifyReceipt(signedV32, keyPair.publicKey)).toBe(true);
    expect(
      await verifyReceipt({ ...signedV32, routeTier: 'trivial' }, keyPair.publicKey),
    ).toBe(false);
    expect(
      await verifyReceipt({ ...signedV32, comboSlug: 'tampered' }, keyPair.publicKey),
    ).toBe(false);
    expect(
      await verifyReceipt({ ...signedV32, neverStopActive: false }, keyPair.publicKey),
    ).toBe(false);
  });
});
