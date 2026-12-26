// SPDX-License-Identifier: Apache-2.0
import {
  base64ToBytes,
  bytesToBase64,
  bytesToUtf8,
  concatBytes,
  utf8ToBytes,
} from './encoding.js';

export interface EncryptedEnvelope {
  readonly algorithm: 'AES-256-GCM';
  readonly ciphertext: string;
  readonly iv: string;
  readonly authTag: string;
}

const AES_GCM_IV_BYTES = 12;
const AES_GCM_TAG_BYTES = 16;
const AES_256_KEY_BYTES = 32;
const MAX_CACHED_AES_KEYS = 8;

/**
 * Bounded module-level cache of imported WebCrypto AES-256-GCM CryptoKeys keyed by
 * extractable flag + base64 master key string to avoid redundant `crypto.subtle.importKey`
 * overhead on every Gateway credential decrypt.
 */
const importedAesKeyCache = new Map<string, Promise<CryptoKey>>();

export async function generateAesGcmMasterKeyBase64(): Promise<string> {
  const raw = new Uint8Array(new ArrayBuffer(AES_256_KEY_BYTES));
  globalThis.crypto.getRandomValues(raw);
  return bytesToBase64(raw);
}

export async function importAesGcmKeyFromBase64(
  masterKeyBase64: string,
  extractable = false,
): Promise<CryptoKey> {
  const cacheKey = `${extractable ? '1' : '0'}:${masterKeyBase64}`;
  const cached = importedAesKeyCache.get(cacheKey);
  if (cached) {
    // Refresh insertion order for simple bounded LRU eviction
    importedAesKeyCache.delete(cacheKey);
    importedAesKeyCache.set(cacheKey, cached);
    return cached;
  }

  const normalized = masterKeyBase64.replace(/-/g, '+').replace(/_/g, '/');
  const padding =
    normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const rawBytes = base64ToBytes(normalized + padding);
  if (rawBytes.byteLength !== AES_256_KEY_BYTES) {
    throw new Error(
      `AES-256-GCM master key must be exactly 32 bytes (got ${rawBytes.byteLength})`,
    );
  }

  const pendingKey = globalThis.crypto.subtle
    .importKey('raw', rawBytes, { name: 'AES-GCM', length: 256 }, extractable, [
      'encrypt',
      'decrypt',
    ])
    .catch((err) => {
      importedAesKeyCache.delete(cacheKey);
      throw err;
    });

  if (importedAesKeyCache.size >= MAX_CACHED_AES_KEYS) {
    const oldestKey = importedAesKeyCache.keys().next().value;
    if (oldestKey !== undefined) {
      importedAesKeyCache.delete(oldestKey);
    }
  }
  importedAesKeyCache.set(cacheKey, pendingKey);
  return pendingKey;
}

async function resolveKey(masterKey: CryptoKey | string): Promise<CryptoKey> {
  const key =
    typeof masterKey === 'string' ? await importAesGcmKeyFromBase64(masterKey) : masterKey;
  if (
    key.type !== 'secret' ||
    key.algorithm.name !== 'AES-GCM' ||
    (key.algorithm as AesKeyAlgorithm).length !== 256
  ) {
    throw new Error('Expected an AES-256-GCM key');
  }
  return key;
}

/**
 * Encrypts a secret (e.g. optional BYOK or OpenRouter OAuth PKCE token) using pure WebCrypto
 * AES-256-GCM with a fresh 96-bit CSPRNG IV and optional AAD binding.
 */
export async function encryptSecret(
  plaintext: string,
  masterKey: CryptoKey | string,
  aad?: string,
): Promise<EncryptedEnvelope> {
  const cryptoKey = await resolveKey(masterKey);
  const iv = new Uint8Array(new ArrayBuffer(AES_GCM_IV_BYTES));
  globalThis.crypto.getRandomValues(iv);

  const params: AesGcmParams = {
    name: 'AES-GCM',
    iv,
    tagLength: AES_GCM_TAG_BYTES * 8,
    ...(aad !== undefined ? { additionalData: utf8ToBytes(aad) } : {}),
  };

  const encryptedBuffer = await globalThis.crypto.subtle.encrypt(
    params,
    cryptoKey,
    utf8ToBytes(plaintext),
  );
  const combined = new Uint8Array(encryptedBuffer);
  const tagStart = combined.byteLength - AES_GCM_TAG_BYTES;
  const ciphertext = combined.subarray(0, tagStart);
  const authTag = combined.subarray(tagStart);

  return {
    algorithm: 'AES-256-GCM',
    ciphertext: bytesToBase64(ciphertext),
    iv: bytesToBase64(iv),
    authTag: bytesToBase64(authTag),
  };
}

/**
 * Decrypts and authenticates an AES-256-GCM envelope.
 * Throws if ciphertext, IV, authTag, key, or AAD have been modified.
 */
export async function decryptSecret(
  envelope: EncryptedEnvelope,
  masterKey: CryptoKey | string,
  aad?: string,
): Promise<string> {
  if (envelope.algorithm !== 'AES-256-GCM') {
    throw new Error(`Unsupported cipher algorithm: ${String(envelope.algorithm)}`);
  }

  const cryptoKey = await resolveKey(masterKey);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const authTag = base64ToBytes(envelope.authTag);

  if (iv.byteLength !== AES_GCM_IV_BYTES) {
    throw new Error(`Invalid AES-GCM IV length: expected ${AES_GCM_IV_BYTES} bytes`);
  }
  if (authTag.byteLength !== AES_GCM_TAG_BYTES) {
    throw new Error(`Invalid AES-GCM authTag length: expected ${AES_GCM_TAG_BYTES} bytes`);
  }

  const combined = concatBytes(ciphertext, authTag);
  const params: AesGcmParams = {
    name: 'AES-GCM',
    iv,
    tagLength: AES_GCM_TAG_BYTES * 8,
    ...(aad !== undefined ? { additionalData: utf8ToBytes(aad) } : {}),
  };

  const plaintextBuffer = await globalThis.crypto.subtle.decrypt(params, cryptoKey, combined);
  return bytesToUtf8(new Uint8Array(plaintextBuffer));
}
