// SPDX-License-Identifier: AGPL-3.0-only
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToUtf8,
  canonicalizeAgentCardPayload,
  importPrivateKeyFromPkcs8Base64,
  utf8ToBytes,
} from '@wireseal/shared';

export { canonicalizeAgentCardPayload };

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

export function agentCardSigningKeyId(sig: AgentCardJwsSignature): string | null {
  try {
    const header = JSON.parse(bytesToUtf8(base64UrlToBytes(sig.protected))) as Record<string, unknown>;
    if (header.alg !== 'EdDSA' || typeof header.kid !== 'string' || !header.kid.trim()) return null;
    return header.kid;
  } catch {
    return null;
  }
}

/** Verify a detached Ed25519 JWS signature over the canonical A2A Agent Card. */
export async function verifyAgentCardJws(
  card: Record<string, unknown>,
  sig: AgentCardJwsSignature,
  publicKey: CryptoKey,
): Promise<boolean> {
  try {
    if (!sig || typeof sig.protected !== 'string' || typeof sig.signature !== 'string') {
      return false;
    }
    if (!agentCardSigningKeyId(sig)) return false;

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
