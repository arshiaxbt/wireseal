// SPDX-License-Identifier: AGPL-3.0-only
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToUtf8,
  importPrivateKeyFromPkcs8Base64,
  utf8ToBytes,
} from '@wireseal/shared';

export interface AgentCardJwsSignature {
  readonly protected: string;
  readonly signature: string;
}

const ED25519_ALGORITHM = { name: 'Ed25519' } as const;

export function normalizeEd25519Pkcs8(raw: string): string {
  return raw
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, '')
    .replace(/-----END [A-Z0-9 ]+-----/g, '')
    .replace(/\s+/g, '')
    .trim();
}

function canonicalizeJsonValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue);
  }
  const sorted: Record<string, unknown> = {};
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const [k, v] of entries) {
    if (v !== undefined) {
      sorted[k] = canonicalizeJsonValue(v);
    }
  }
  return sorted;
}

/**
 * Produces canonical JSON over an A2A Agent Card payload with `signatures` stripped
 * and all object keys sorted lexicographically for deterministic JWS signing/verification.
 */
export function canonicalizeAgentCardPayload(card: Record<string, unknown>): string {
  const { signatures: _signatures, ...unsignedCard } = card;
  return JSON.stringify(canonicalizeJsonValue(unsignedCard));
}

/**
 * Computes an RFC 7515 detached Ed25519 JWS signature (`alg: "EdDSA"`) over the canonical
 * JSON payload of an A2A v1.0 Agent Card.
 */
export async function signAgentCardJws(
  card: Record<string, unknown>,
  privateKeyPkcs8OrPem: string,
  kid: string,
): Promise<AgentCardJwsSignature> {
  const normalizedKey = normalizeEd25519Pkcs8(privateKeyPkcs8OrPem);
  const keyId = kid.trim();
  if (!normalizedKey || !keyId) {
    throw new Error('Ed25519 private key and kid are required to sign Agent Card JWS.');
  }

  const privateKey = await importPrivateKeyFromPkcs8Base64(normalizedKey, false);
  const protectedHeader = JSON.stringify({ alg: 'EdDSA', kid: keyId });
  const protectedB64u = bytesToBase64Url(utf8ToBytes(protectedHeader));
  const payloadB64u = bytesToBase64Url(utf8ToBytes(canonicalizeAgentCardPayload(card)));
  const signingInput = utf8ToBytes(`${protectedB64u}.${payloadB64u}`);

  const sigBuffer = await globalThis.crypto.subtle.sign(
    ED25519_ALGORITHM,
    privateKey,
    signingInput,
  );

  return {
    protected: protectedB64u,
    signature: bytesToBase64Url(new Uint8Array(sigBuffer)),
  };
}

/**
 * Verifies an RFC 7515 detached Ed25519 JWS signature over a canonical A2A Agent Card payload.
 */
export async function verifyAgentCardJws(
  card: Record<string, unknown>,
  sig: AgentCardJwsSignature,
  publicKey: CryptoKey,
): Promise<boolean> {
  try {
    if (!sig || typeof sig.protected !== 'string' || typeof sig.signature !== 'string') {
      return false;
    }
    const headerJson = bytesToUtf8(base64UrlToBytes(sig.protected));
    const header = JSON.parse(headerJson) as Record<string, unknown>;
    if (header.alg !== 'EdDSA' || typeof header.kid !== 'string' || !header.kid.trim()) {
      return false;
    }

    const sigBytes = base64UrlToBytes(sig.signature);
    if (sigBytes.byteLength !== 64) {
      return false;
    }

    const payloadB64u = bytesToBase64Url(utf8ToBytes(canonicalizeAgentCardPayload(card)));
    const signingInput = utf8ToBytes(`${sig.protected}.${payloadB64u}`);

    return await globalThis.crypto.subtle.verify(
      ED25519_ALGORITHM,
      publicKey,
      sigBytes,
      signingInput,
    );
  } catch {
    return false;
  }
}
