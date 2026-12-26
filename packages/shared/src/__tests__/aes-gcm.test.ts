// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it, vi } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  generateAesGcmMasterKeyBase64,
  importAesGcmKeyFromBase64,
} from '../index.js';

describe('AES-256-GCM envelope encryption (WebCrypto)', () => {
  it('encrypts and decrypts secrets with fresh random IVs and optional AAD', async () => {
    const masterKey = await generateAesGcmMasterKeyBase64();
    const secret = 'sk-or-v1-super-secret-pkce-token';

    const env1 = await encryptSecret(secret, masterKey, 'user_123:openrouter');
    const env2 = await encryptSecret(secret, masterKey, 'user_123:openrouter');

    expect(env1.algorithm).toBe('AES-256-GCM');
    expect(env1.iv).not.toBe(env2.iv);
    expect(env1.ciphertext).not.toBe(env2.ciphertext);

    const decrypted1 = await decryptSecret(env1, masterKey, 'user_123:openrouter');
    const decrypted2 = await decryptSecret(env2, masterKey, 'user_123:openrouter');
    expect(decrypted1).toBe(secret);
    expect(decrypted2).toBe(secret);
  });

  it('rejects wrong AAD, wrong key, or tampered ciphertext/tag', async () => {
    const keyA = await generateAesGcmMasterKeyBase64();
    const keyB = await generateAesGcmMasterKeyBase64();
    const env = await encryptSecret('byok-key-value', keyA, 'user_1:google-ai-studio');

    await expect(decryptSecret(env, keyA, 'user_2:google-ai-studio')).rejects.toThrow();
    await expect(decryptSecret(env, keyB, 'user_1:google-ai-studio')).rejects.toThrow();
    await expect(
      decryptSecret({ ...env, authTag: 'AAAAAAAAAAAAAAAAAAAAAA==' }, keyA, 'user_1:google-ai-studio'),
    ).rejects.toThrow();
  });

  it('rejects non-256-bit master keys', async () => {
    await expect(importAesGcmKeyFromBase64('c2hvcnQ=')).rejects.toThrow(/32 bytes/);
    const aes128Key = await globalThis.crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 128 },
      false,
      ['encrypt', 'decrypt'],
    );
    await expect(encryptSecret('secret-value', aes128Key)).rejects.toThrow(/AES-256-GCM/);
    const aes256 = await generateAesGcmMasterKeyBase64();
    const env = await encryptSecret('secret-value', aes256);
    await expect(decryptSecret(env, aes128Key)).rejects.toThrow(/AES-256-GCM/);
  });

  it('caches imported CryptoKey per base64 string up to 8 entries to avoid repeated importKey calls', async () => {
    const spy = vi.spyOn(globalThis.crypto.subtle, 'importKey');
    try {
      const masterKey = await generateAesGcmMasterKeyBase64();
      const env = await encryptSecret('cached-secret-token', masterKey, 'user:cached');

      // Repeated decrypts/imports using the same key reuse the cached CryptoKey
      expect(await decryptSecret(env, masterKey, 'user:cached')).toBe('cached-secret-token');
      expect(await decryptSecret(env, masterKey, 'user:cached')).toBe('cached-secret-token');
      const k1 = await importAesGcmKeyFromBase64(masterKey);
      const k2 = await importAesGcmKeyFromBase64(masterKey);
      expect(k1).toBe(k2);
      expect(spy).toHaveBeenCalledTimes(1);

      // Fill cache past 8 distinct keys to verify bounded LRU eviction
      for (let i = 0; i < 8; i++) {
        const otherKey = await generateAesGcmMasterKeyBase64();
        await importAesGcmKeyFromBase64(otherKey);
      }
      expect(spy).toHaveBeenCalledTimes(9);

      // Original key was evicted, so re-importing invokes importKey again
      await importAesGcmKeyFromBase64(masterKey);
      expect(spy).toHaveBeenCalledTimes(10);
    } finally {
      spy.mockRestore();
    }
  });
});
