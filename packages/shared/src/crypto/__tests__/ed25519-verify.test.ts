// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it, vi } from 'vitest';
import {
  base64UrlToBytes,
  bytesToHex,
  hexToBytes,
  utf8ToBytes,
} from '../encoding.js';
import { sha512Pure, verifyEd25519Pure } from '../ed25519-verify.js';
import {
  computeMerkleRoot,
  hashLeaf,
  signCheckpoint,
  verifyCheckpoint,
  verifyCheckpointWithJwk,
} from '../merkle.js';
import {
  canonicalReceiptPayload,
  exportPublicJwk,
  generateEd25519KeyPair,
  signReceipt,
  type WiresealReceipt,
  type WiresealReceiptPayload,
} from '../receipt.js';

/**
 * Official RFC 8032 Section 7.1 Ed25519 Test Vectors 1, 2, and 3.
 */
const RFC8032_VECTORS = [
  {
    name: 'RFC 8032 Section 7.1 TEST 1 (empty message)',
    publicKeyHex: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
    messageHex: '',
    signatureHex:
      'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155' +
      '5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
  },
  {
    name: 'RFC 8032 Section 7.1 TEST 2 (1-byte message 0x72)',
    publicKeyHex: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
    messageHex: '72',
    signatureHex:
      '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da' +
      '085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
  },
  {
    name: 'RFC 8032 Section 7.1 TEST 3 (2-byte message 0xaf82)',
    publicKeyHex: 'fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025',
    messageHex: 'af82',
    signatureHex:
      '6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac' +
      '18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a',
  },
] as const;

/**
 * Real live production GPT-6.2 Astra receipt signed by `wireseal-prod-v1`.
 */
const PROD_PUBLIC_KEY_X = 'DfTZszcU0rcfrff6C-SiPawngQluH0yNkcg6XlGNTUA';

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

describe('Pure-JS RFC 8032 Ed25519 & RFC 6234 SHA-512 verification', () => {
  it('matches WebCrypto SHA-512 bit-for-bit across empty, short, block-boundary, and multi-block inputs', async () => {
    const inputs: Uint8Array[] = [
      new Uint8Array(0),
      utf8ToBytes('abc'),
      new Uint8Array(111).fill(0x61),
      new Uint8Array(112).fill(0x62),
      new Uint8Array(113).fill(0x63),
      new Uint8Array(127).fill(0x64),
      new Uint8Array(128).fill(0x65),
      new Uint8Array(129).fill(0x66),
      new Uint8Array(1000).map((_, i) => (i * 37 + 13) & 0xff),
    ];

    for (const input of inputs) {
      const pure = sha512Pure(input);
      const nativeBuf = await globalThis.crypto.subtle.digest(
        'SHA-512',
        new Uint8Array(input).buffer,
      );
      const native = new Uint8Array(nativeBuf);
      expect(bytesToHex(pure)).toBe(bytesToHex(native));
    }
  });

  it('verifies official RFC 8032 Section 7.1 test vectors 1, 2, and 3 (both with WebCrypto SHA-512 and pure-JS SHA-512 fallback)', async () => {
    for (const vec of RFC8032_VECTORS) {
      const pub = hexToBytes(vec.publicKeyHex);
      const msg = hexToBytes(vec.messageHex);
      const sig = hexToBytes(vec.signatureHex);
      expect(await verifyEd25519Pure(sig, msg, pub)).toBe(true);
    }

    // Force pure-JS RFC 6234 SHA-512 fallback by simulating unavailable crypto.subtle.digest
    const digestSpy = vi
      .spyOn(globalThis.crypto.subtle, 'digest')
      .mockRejectedValue(new DOMException('Unavailable', 'NotSupportedError'));
    try {
      for (const vec of RFC8032_VECTORS) {
        const pub = hexToBytes(vec.publicKeyHex);
        const msg = hexToBytes(vec.messageHex);
        const sig = hexToBytes(vec.signatureHex);
        expect(await verifyEd25519Pure(sig, msg, pub)).toBe(true);
      }
    } finally {
      digestSpy.mockRestore();
    }
  });

  it('strictly rejects mutated signatures, mutated messages, invalid points, non-canonical S >= L, and small-order keys', async () => {
    const vec = RFC8032_VECTORS[2];
    const pub = hexToBytes(vec.publicKeyHex);
    const msg = hexToBytes(vec.messageHex);
    const sig = hexToBytes(vec.signatureHex);

    // 1. Mutated signature byte in R
    const badR = new Uint8Array(sig);
    badR[0]! ^= 0x01;
    expect(await verifyEd25519Pure(badR, msg, pub)).toBe(false);

    // 2. Mutated signature byte in S
    const badS = new Uint8Array(sig);
    badS[32]! ^= 0x01;
    expect(await verifyEd25519Pure(badS, msg, pub)).toBe(false);

    // 3. Mutated message
    const badMsg = new Uint8Array(msg);
    badMsg[0]! ^= 0x01;
    expect(await verifyEd25519Pure(sig, badMsg, pub)).toBe(false);
    expect(await verifyEd25519Pure(sig, new Uint8Array([...msg, 0x00]), pub)).toBe(false);

    // 4. Wrong public key
    expect(await verifyEd25519Pure(sig, msg, hexToBytes(RFC8032_VECTORS[0].publicKeyHex))).toBe(
      false,
    );

    // 5. Wrong lengths
    expect(await verifyEd25519Pure(sig.subarray(0, 63), msg, pub)).toBe(false);
    expect(await verifyEd25519Pure(sig, msg, pub.subarray(0, 31))).toBe(false);

    // 6. Non-canonical S >= L (exact L encoded little-endian, and S + L malleable signature)
    const L = (1n << 252n) + 27742317777372353535851937790883648493n;
    const encodeLE32 = (n: bigint): Uint8Array => {
      const out = new Uint8Array(32);
      let v = n;
      for (let i = 0; i < 32; i++) {
        out[i] = Number(v & 0xffn);
        v >>= 8n;
      }
      return out;
    };
    const sigExactL = new Uint8Array(sig);
    sigExactL.set(encodeLE32(L), 32);
    expect(await verifyEd25519Pure(sigExactL, msg, pub)).toBe(false);

    // Malleable signature: S' = S + L (still satisfies [S']B = [S]B if L check were skipped!)
    let origS = 0n;
    for (let i = 63; i >= 32; i--) {
      origS = (origS << 8n) | BigInt(sig[i]!);
    }
    const malleableSig = new Uint8Array(sig);
    malleableSig.set(encodeLE32(origS + L), 32);
    expect(await verifyEd25519Pure(malleableSig, msg, pub)).toBe(false);

    // 7. Invalid curve points: non-canonical y = 2^255 - 19 (= p) and non-canonical negative zero (x=0, sign=1)
    const nonCanonicalY = new Uint8Array(32).fill(0xff);
    nonCanonicalY[31] = 0x7f; // 2^255 - 1 > p
    expect(await verifyEd25519Pure(sig, msg, nonCanonicalY)).toBe(false);

    const negativeZeroPoint = new Uint8Array(32);
    negativeZeroPoint[0] = 0x01; // y = 1 => x = 0
    negativeZeroPoint[31] = 0x80; // sign = 1 (forbidden for x = 0)
    expect(await verifyEd25519Pure(sig, msg, negativeZeroPoint)).toBe(false);

    // 8. Small-order identity public key A = (0, 1) with R = (0, 1), S = 0
    const identityPoint = new Uint8Array(32);
    identityPoint[0] = 0x01;
    const forgedIdentitySig = new Uint8Array(64);
    forgedIdentitySig[0] = 0x01; // R = (0, 1), S = 0
    expect(await verifyEd25519Pure(forgedIdentitySig, msg, identityPoint)).toBe(false);
  });

  it('verifies a freshly Node WebCrypto-signed Wireseal receipt AND the real production GPT-6.2 Astra receipt', async () => {
    // 1. Fresh WebCrypto-signed receipt
    const kp = await generateEd25519KeyPair(true);
    const jwk = await exportPublicJwk(kp.publicKey, 'wireseal-unit-v1');
    const corePayload: WiresealReceiptPayload = {
      version: '1',
      receiptId: 'rcpt_TestPureEd25519Verify1',
      issuedAt: '2026-12-23T00:00:00.000Z',
      keyId: 'wireseal-unit-v1',
      modelRequested: 'wireseal/never-stop',
      modelServed: 'openai/gpt-6.2-astra',
      upstreamProvider: 'pollinations-byop',
      upstreamRequestId: 'req_unit_01',
      proofTier: 'T1-Audited',
      quotaSource: 'oauth-pollinations',
      stream: false,
      requestSha256: 'a'.repeat(64),
      responseSha256: 'b'.repeat(64),
      promptTokens: 12,
      completionTokens: 24,
      ttftMs: 120,
      latencyMs: 340,
      neverStopActive: true,
    };
    const signedReceipt = await signReceipt(corePayload, kp.privateKey);
    const { signature, merkleIndex: _idx, merkleRoot: _root, ...core } = signedReceipt;
    const canonical = canonicalReceiptPayload(core);

    expect(
      await verifyEd25519Pure(
        base64UrlToBytes(signature),
        utf8ToBytes(canonical),
        base64UrlToBytes(jwk.x),
      ),
    ).toBe(true);

    // 2. Real production GPT-6.2 Astra receipt (`rcpt_5O1FIeRA99W2KyjfGhTrsnsT`)
    const {
      signature: prodSig,
      merkleIndex: _pIdx,
      merkleRoot: _pRoot,
      ...prodCore
    } = PROD_RECEIPT_ASTRA;
    const prodCanonical = canonicalReceiptPayload(prodCore);
    const prodPubBytes = base64UrlToBytes(PROD_PUBLIC_KEY_X);
    const prodSigBytes = base64UrlToBytes(prodSig);

    expect(await verifyEd25519Pure(prodSigBytes, utf8ToBytes(prodCanonical), prodPubBytes)).toBe(
      true,
    );

    // Tampering a single field in the real production receipt MUST fail
    const tamperedCanonical = canonicalReceiptPayload({
      ...prodCore,
      modelServed: 'meta-llama/llama-3-8b',
    });
    expect(
      await verifyEd25519Pure(prodSigBytes, utf8ToBytes(tamperedCanonical), prodPubBytes),
    ).toBe(false);
  });

  it('verifies C2SP Merkle checkpoints via verifyCheckpoint / verifyCheckpointWithJwk when WebCrypto Ed25519 throws NotSupportedError', async () => {
    const kp = await generateEd25519KeyPair(true);
    const jwk = await exportPublicJwk(kp.publicKey, 'wireseal-merkle-fallback');
    const root = await computeMerkleRoot([await hashLeaf('leaf-0'), await hashLeaf('leaf-1')]);
    const signedCp = await signCheckpoint(
      {
        origin: 'wireseal.dev/transparency/v1',
        treeSize: 2,
        rootHash: root,
      },
      kp.privateKey,
      'wireseal-merkle-fallback',
    );

    const importSpy = vi
      .spyOn(globalThis.crypto.subtle, 'importKey')
      .mockRejectedValue(new DOMException('Ed25519 not supported', 'NotSupportedError'));
    try {
      const viaJwk = await verifyCheckpointWithJwk(
        signedCp.note,
        jwk,
        'wireseal.dev/transparency/v1',
      );
      expect(viaJwk.valid).toBe(true);
      expect(viaJwk.treeSize).toBe(2);
      expect(viaJwk.keyName).toBe('wireseal-merkle-fallback');

      const viaRaw = await verifyCheckpoint(
        signedCp.note,
        base64UrlToBytes(jwk.x),
        'wireseal.dev/transparency/v1',
      );
      expect(viaRaw.valid).toBe(true);
      expect(viaRaw.treeSize).toBe(2);

      // Tampered checkpoint MUST still return valid: false
      const tampered = signedCp.note.replace('\n2\n', '\n3\n');
      const bad = await verifyCheckpointWithJwk(tampered, jwk, 'wireseal.dev/transparency/v1');
      expect(bad.valid).toBe(false);
    } finally {
      importSpy.mockRestore();
    }
  });
});
