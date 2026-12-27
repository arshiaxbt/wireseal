// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, generateAesGcmMasterKeyBase64 } from '../crypto/aes-gcm.js';
import { base64ToBytes, bytesToBase64, bytesToUtf8, utf8ToBytes } from '../crypto/encoding.js';
import { computeC2spEd25519KeyId, signCheckpoint, verifyCheckpoint } from '../crypto/merkle.js';
import { exportPublicJwk, generateEd25519KeyPair, importPublicKeyFromJwk } from '../crypto/receipt.js';
import { computeJensenShannonDivergence, logprobsToDistribution } from '../fingerprint.js';

describe('Audit 6B checkpoint key IDs', () => {
  const keyName = 'log-key';
  const input = { origin: 'example.org/log', treeSize: 1, rootHash: new Uint8Array(32) };
  const strict = { allowLegacyKeyId: false };

  async function fixture() {
    const pair = await generateEd25519KeyPair();
    const jwk = await exportPublicJwk(pair.publicKey, keyName);
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const opaque = await crypto.subtle.importKey('raw', raw, 'Ed25519', false, ['verify']);
    const signed = await signCheckpoint(input, pair.privateKey, keyName, pair.publicKey);
    const keyId = await computeC2spEd25519KeyId(keyName, raw);
    return { jwk, raw, opaque, signed, keyId };
  }

  it('retains the imported public coordinate without making the CryptoKey extractable', async () => {
    const { jwk, signed } = await fixture();
    const key = await importPublicKeyFromJwk(jwk, false);
    expect(key.extractable).toBe(false);
    expect(await verifyCheckpoint(signed, key, input.origin, strict)).toMatchObject({ valid: true });
    const renamed = signed.note.replace('— log-key ', '— other ');
    expect((await verifyCheckpoint(renamed, key, input.origin, strict)).valid).toBe(false);
  });

  it('verifies externally imported keys with a JWK, bytes or a pinned name and ID', async () => {
    const { opaque, jwk, raw, signed, keyId } = await fixture();
    expect(await verifyCheckpoint(signed, opaque, input.origin, strict)).toMatchObject({
      valid: false, reason: expect.stringMatching(/non-extractable/i),
    });
    for (const companion of [{ publicKeyForKeyId: jwk }, { publicKeyForKeyId: raw }, { keyId, keyName }]) {
      const options = { ...strict, ...companion };
      expect((await verifyCheckpoint(signed, opaque, input.origin, options)).valid).toBe(true);
      const payload = base64ToBytes(signed.signatureBase64);
      payload[0] = payload[0]! ^ 1;
      const altered = signed.note.replace(signed.signatureBase64, bytesToBase64(payload));
      expect((await verifyCheckpoint(altered, opaque, input.origin, options)).valid).toBe(false);
      const renamed = signed.note.replace('— log-key ', '— other ');
      expect((await verifyCheckpoint(renamed, opaque, input.origin, options)).valid).toBe(false);
    }
    expect((await verifyCheckpoint(signed, opaque, input.origin, { keyId })).valid).toBe(false);
    expect((await verifyCheckpoint(signed, opaque, input.origin, { keyName, keyId: raw })).valid).toBe(false);
  });

  it('rejects a signature with a matching ID for an unrelated companion', async () => {
    const { opaque, signed } = await fixture();
    const other = await fixture();
    const payload = base64ToBytes(signed.signatureBase64);
    payload.set(other.keyId);
    const altered = signed.note.replace(signed.signatureBase64, bytesToBase64(payload));
    expect((await verifyCheckpoint(altered, opaque, input.origin, {
      ...strict, publicKeyForKeyId: other.raw,
    })).valid).toBe(false);
  });
});

describe('Audit 6B exact token and secret handling', () => {
  it.each(['constructor', 'toString', '__proto__'])('treats %s as an ordinary token', (token) => {
    const p = logprobsToDistribution([{ token, logprob: 0 }, { token, logprob: 0 }, { token: 'x', logprob: 0 }]);
    expect(Object.hasOwn(p, token)).toBe(true);
    expect(p[token]).toBeCloseTo(2 / 3);
    expect(computeJensenShannonDivergence(p, { [token]: 2, x: 1 })).toBe(0);
    expect(computeJensenShannonDivergence({ [token]: 1 }, { y: 1 })).toBe(1);
    expect(computeJensenShannonDivergence({ y: 1 }, { [token]: 1 })).toBe(1);
  });

  it.each(['\uFEFFvalue', '\uFEFF\uFEFF密钥', '\uFEFF'])('preserves leading BOMs in %j', async (value) => {
    expect(bytesToUtf8(utf8ToBytes(value))).toBe(value);
    const key = await generateAesGcmMasterKeyBase64();
    expect(await decryptSecret(await encryptSecret(value, key), key)).toBe(value);
  });
});
