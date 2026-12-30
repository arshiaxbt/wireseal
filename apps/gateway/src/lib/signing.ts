// SPDX-License-Identifier: AGPL-3.0-only
import {
  buildVerificationKeyring,
  exportPublicJwk,
  generateEd25519KeyPair,
  importPrivateKeyFromPkcs8Base64,
  importPublicKeyFromJwk,
  type Ed25519PublicJwk,
  type WiresealJwks,
} from '@wireseal/shared';
import { isDevOrTestEnvironment, type GatewayBindings } from '../env.js';

export interface SigningKeyMaterial {
  readonly keyId: string;
  readonly privateKey: CryptoKey;
  readonly publicKey: CryptoKey;
  readonly publicJwk: Ed25519PublicJwk;
  readonly ephemeral: boolean;
}

export class SigningKeyUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SigningKeyUnavailableError';
  }
}

const configuredKeyCache = new Map<string, Promise<SigningKeyMaterial>>();
const ephemeralKeyCache = new Map<string, Promise<SigningKeyMaterial>>();

function normalizePkcs8Base64(raw: string): string {
  return raw
    .replace(/-----BEGIN [A-Z ]+-----/g, '')
    .replace(/-----END [A-Z ]+-----/g, '')
    .replace(/\s+/g, '')
    .trim();
}

async function deriveMaterialFromPkcs8(
  pkcs8Base64: string,
  keyId: string,
): Promise<SigningKeyMaterial> {
  // Temporarily import extractable ONLY to derive public coordinate `x` via JWK export.
  const extractablePrivate = await importPrivateKeyFromPkcs8Base64(pkcs8Base64, true);
  const exported = (await crypto.subtle.exportKey('jwk', extractablePrivate)) as JsonWebKey;

  if (exported.kty !== 'OKP' || exported.crv !== 'Ed25519' || typeof exported.x !== 'string') {
    throw new SigningKeyUnavailableError(
      'WIRESEAL_ED25519_PRIVATE_KEY did not yield a valid Ed25519 public coordinate',
    );
  }

  const publicJwk: Ed25519PublicJwk = {
    kty: 'OKP',
    crv: 'Ed25519',
    x: exported.x,
    kid: keyId,
    use: 'sig',
    alg: 'EdDSA',
  };

  // Re-import private key as non-extractable for runtime signing.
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

async function createEphemeralMaterial(keyId: string): Promise<SigningKeyMaterial> {
  const keyPair = await generateEd25519KeyPair(true);
  const publicJwk = await exportPublicJwk(keyPair.publicKey, keyId);
  return {
    keyId,
    privateKey: keyPair.privateKey,
    publicKey: keyPair.publicKey,
    publicJwk,
    ephemeral: true,
  };
}

/**
 * Resolves the active Ed25519 signing key material.
 * Ephemeral key fallback is permitted EXCLUSIVELY when ENVIRONMENT is `dev` or `test`.
 * Staging and production fail closed if WIRESEAL_ED25519_PRIVATE_KEY is missing.
 */
export async function getSigningKeyMaterial(env: GatewayBindings): Promise<SigningKeyMaterial> {
  const rawPrivate = env.WIRESEAL_ED25519_PRIVATE_KEY?.trim();

  if (rawPrivate) {
    const normalized = normalizePkcs8Base64(rawPrivate);
    const keyId = env.WIRESEAL_ED25519_KEY_ID?.trim() || 'wireseal-v1';
    const cacheKey = `${keyId}:${normalized}`;
    let cached = configuredKeyCache.get(cacheKey);
    if (!cached) {
      cached = deriveMaterialFromPkcs8(normalized, keyId);
      configuredKeyCache.set(cacheKey, cached);
    }
    try {
      return await cached;
    } catch (err) {
      configuredKeyCache.delete(cacheKey);
      throw err;
    }
  }

  const allowEphemeralFlag =
    env.ALLOW_EPHEMERAL_SIGNING_KEY?.trim().toLowerCase() === 'true';
  if (!isDevOrTestEnvironment(env) && !allowEphemeralFlag) {
    throw new SigningKeyUnavailableError(
      'WIRESEAL_ED25519_PRIVATE_KEY is required outside dev/test environments (unless ALLOW_EPHEMERAL_SIGNING_KEY=true for self-hosted instances)',
    );
  }

  const envMode = (env.ENVIRONMENT ?? 'dev').trim().toLowerCase();
  const keyId = env.WIRESEAL_ED25519_KEY_ID?.trim() || `wireseal-ephemeral-${envMode}`;
  const ephemeralCacheKey = `${envMode}:${keyId}`;
  let cached = ephemeralKeyCache.get(ephemeralCacheKey);
  if (!cached) {
    cached = createEphemeralMaterial(keyId);
    ephemeralKeyCache.set(ephemeralCacheKey, cached);
  }
  return cached;
}

export async function getGatewayJwks(env: GatewayBindings): Promise<WiresealJwks> {
  const active = await getSigningKeyMaterial(env);
  return buildVerificationKeyring(active.publicJwk, env.WIRESEAL_ED25519_PREVIOUS_PUBLIC_KEYS_JSON,
    env.WIRESEAL_ED25519_ADDITIONAL_PUBLIC_JWKS);
}

/** Clears cached signing keys (intended strictly for unit tests). @internal */
export function resetSigningKeyCacheForTests(): void {
  configuredKeyCache.clear();
  ephemeralKeyCache.clear();
}
