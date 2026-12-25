// SPDX-License-Identifier: AGPL-3.0-only
import {
  buildJwks,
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

function parseAdditionalPublicJwks(raw: string | undefined): Ed25519PublicJwk[] {
  if (!raw?.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const result: Ed25519PublicJwk[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        (item as Record<string, unknown>).kty === 'OKP' &&
        (item as Record<string, unknown>).crv === 'Ed25519' &&
        typeof (item as Record<string, unknown>).x === 'string' &&
        typeof (item as Record<string, unknown>).kid === 'string'
      ) {
        const rec = item as Record<string, string>;
        result.push({
          kty: 'OKP',
          crv: 'Ed25519',
          x: rec.x!,
          kid: rec.kid!,
          use: 'sig',
          alg: 'EdDSA',
        });
      }
    }
    return result;
  } catch {
    return [];
  }
}

export async function getGatewayJwks(env: GatewayBindings): Promise<WiresealJwks> {
  const active = await getSigningKeyMaterial(env);
  const additional = parseAdditionalPublicJwks(env.WIRESEAL_ED25519_ADDITIONAL_PUBLIC_JWKS);
  const deduped = new Map<string, Ed25519PublicJwk>();
  deduped.set(active.publicJwk.kid, active.publicJwk);
  for (const key of additional) {
    if (!deduped.has(key.kid)) {
      deduped.set(key.kid, key);
    }
  }
  return buildJwks(Array.from(deduped.values()));
}

/** Clears cached signing keys (intended strictly for unit tests). */
export function resetSigningKeyCacheForTests(): void {
  configuredKeyCache.clear();
  ephemeralKeyCache.clear();
}
