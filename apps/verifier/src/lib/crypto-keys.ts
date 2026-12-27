// SPDX-License-Identifier: AGPL-3.0-only
import {
  base64ToBytes,
  buildVerificationKeyring,
  bytesToBase64Url,
  constantTimeEqual,
  exportPublicJwk,
  generateEd25519KeyPair,
  importPrivateKeyFromPkcs8Base64,
  importPublicKeyFromJwk,
  sha256Hex,
  utf8ToBytes,
  type Ed25519PublicJwk,
} from '@wireseal/shared';
import type { VerifierEnv } from '../types.js';

export interface VerifierSigningKeyMaterial {
  readonly keyId: string;
  readonly privateKey: CryptoKey;
  readonly publicKey: CryptoKey;
  readonly publicJwk: Ed25519PublicJwk;
  readonly ephemeral: boolean;
}

const DEFAULT_KEY_ID = 'wireseal-v1';

export function normalizePrivateKeyPemOrBase64(raw: string): string {
  return raw
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, '')
    .replace(/-----END [A-Z0-9 ]+-----/g, '')
    .replace(/\s+/g, '')
    .trim();
}

const configuredKeyCache = new Map<string, Promise<VerifierSigningKeyMaterial>>();

let cachedEphemeralPair: {
  readonly keyId: string;
  readonly keyPair: CryptoKeyPair;
  readonly publicJwk: Ed25519PublicJwk;
} | null = null;

/**
 * Derives the public CryptoKey + JWK from a PKCS#8 Ed25519 private key by
 * importing extractably once, exporting its JWK (which includes `x`), and then
 * re-importing the private key as non-extractable for runtime signing.
 */
async function loadConfiguredEd25519Key(
  pkcs8Input: string,
  keyId: string,
): Promise<VerifierSigningKeyMaterial> {
  const pkcs8Base64 = normalizePrivateKeyPemOrBase64(pkcs8Input);
  const keyBytes = base64ToBytes(pkcs8Base64);
  const extractablePrivate = await crypto.subtle.importKey(
    'pkcs8',
    keyBytes,
    { name: 'Ed25519' },
    true,
    ['sign'],
  );
  const privateJwk = (await crypto.subtle.exportKey('jwk', extractablePrivate)) as JsonWebKey;
  if (privateJwk.kty !== 'OKP' || privateJwk.crv !== 'Ed25519' || typeof privateJwk.x !== 'string') {
    throw new Error('WIRESEAL_ED25519_PRIVATE_KEY is not a valid Ed25519 PKCS#8 key');
  }

  const publicJwk: Ed25519PublicJwk = {
    kty: 'OKP',
    crv: 'Ed25519',
    x: privateJwk.x,
    kid: keyId,
    use: 'sig',
    alg: 'EdDSA',
  };

  const [privateKey, publicKey] = await Promise.all([
    importPrivateKeyFromPkcs8Base64(pkcs8Base64, false),
    importPublicKeyFromJwk(publicJwk, true),
  ]);

  return {
    keyId,
    privateKey,
    publicKey,
    publicJwk,
    ephemeral: false,
  };
}

/**
 * Resolves the verifier's Ed25519 signing keypair.
 * - Uses WIRESEAL_ED25519_PRIVATE_KEY whenever configured.
 * - Fails CLOSED in staging and production if missing.
 * - Falls back to a per-isolate ephemeral keypair ONLY in dev/test environments.
 */
export async function resolveSigningKeyMaterial(
  env: Pick<VerifierEnv, 'WIRESEAL_ED25519_PRIVATE_KEY' | 'WIRESEAL_ED25519_KEY_ID' | 'ENVIRONMENT'>,
): Promise<VerifierSigningKeyMaterial> {
  const keyId = env.WIRESEAL_ED25519_KEY_ID?.trim() || DEFAULT_KEY_ID;
  const configuredPrivateKey = env.WIRESEAL_ED25519_PRIVATE_KEY?.trim();

  if (configuredPrivateKey) {
    const cacheKey = `${keyId}:${await sha256Hex(
      base64ToBytes(normalizePrivateKeyPemOrBase64(configuredPrivateKey)),
    )}`;
    let pending = configuredKeyCache.get(cacheKey);
    if (!pending) {
      pending = loadConfiguredEd25519Key(configuredPrivateKey, keyId).catch((err) => {
        configuredKeyCache.delete(cacheKey);
        throw err;
      });
      configuredKeyCache.set(cacheKey, pending);
    }
    return pending;
  }

  const environment = (env.ENVIRONMENT ?? 'dev').trim().toLowerCase();
  if (environment !== 'dev' && environment !== 'test') {
    throw new Error(
      `WIRESEAL_ED25519_PRIVATE_KEY is required when ENVIRONMENT="${environment}" (refusing ephemeral key in staging/production)`,
    );
  }

  if (!cachedEphemeralPair || cachedEphemeralPair.keyId !== keyId) {
    const keyPair = await generateEd25519KeyPair(true);
    const publicJwk = await exportPublicJwk(keyPair.publicKey, keyId);
    cachedEphemeralPair = { keyId, keyPair, publicJwk };
  }

  return {
    keyId: cachedEphemeralPair.keyId,
    privateKey: cachedEphemeralPair.keyPair.privateKey,
    publicKey: cachedEphemeralPair.keyPair.publicKey,
    publicJwk: cachedEphemeralPair.publicJwk,
    ephemeral: true,
  };
}

/**
 * Timing-safe secret comparison using SHA-256 digests so differing lengths
 * never leak timing side channels.
 */
export async function timingSafeSecretEqual(provided: string, expected: string): Promise<boolean> {
  if (!provided || !expected) {
    return false;
  }
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest('SHA-256', utf8ToBytes(provided)),
    crypto.subtle.digest('SHA-256', utf8ToBytes(expected)),
  ]);
  return constantTimeEqual(new Uint8Array(digestA), new Uint8Array(digestB));
}

export function generateNonce(byteLength = 16): string {
  const bytes = new Uint8Array(new ArrayBuffer(byteLength));
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export function verifierJwks(active: Ed25519PublicJwk, env: VerifierEnv) {
  return buildVerificationKeyring(active, env.WIRESEAL_ED25519_PREVIOUS_PUBLIC_KEYS_JSON,
    env.WIRESEAL_ED25519_ADDITIONAL_PUBLIC_JWKS);
}
