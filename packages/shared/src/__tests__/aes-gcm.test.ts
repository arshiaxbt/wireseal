import { describe, expect, it } from 'vitest';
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
  });
});
