// SPDX-License-Identifier: AGPL-3.0-only
import {
  canonicalReceiptPayload,
  verifyReceipt,
  type Ed25519PublicJwk,
  type WiresealJwks,
} from '@wireseal/shared/crypto/receipt';
import { verifyEd25519Pure } from '@wireseal/shared/crypto/ed25519-verify';
import type { WiresealReceipt } from '@wireseal/shared/headers';

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function verifySignatureServerSide(
  receipt: WiresealReceipt,
  jwks: WiresealJwks,
): Promise<{ readonly status: 'valid' | 'invalid' | 'missing-key'; readonly kid?: string }> {
  const matching = jwks.keys.filter((k) => k.kid === receipt.keyId);
  const candidates: readonly Ed25519PublicJwk[] = matching.length > 0 ? matching : jwks.keys;
  if (candidates.length === 0) {
    return { status: 'missing-key' };
  }

  const { signature, merkleIndex: _idx, merkleRoot: _root, ...core } = receipt;
  let sigBytes: Uint8Array<ArrayBuffer>;
  try {
    sigBytes = base64UrlToBytes(signature);
  } catch {
    return { status: 'invalid' };
  }
  const messageBytes = new TextEncoder().encode(canonicalReceiptPayload(core));

  for (const jwk of candidates) {
    try {
      const publicKey = await globalThis.crypto.subtle.importKey(
        'jwk',
        { kty: 'OKP', crv: 'Ed25519', x: jwk.x, ext: true },
        { name: 'Ed25519' },
        true,
        ['verify'],
      );
      if (await verifyReceipt(receipt, publicKey)) {
        return { status: 'valid', kid: jwk.kid };
      }
    } catch {
      try {
        const rawKey = base64UrlToBytes(jwk.x);
        if (await verifyEd25519Pure(sigBytes, messageBytes, rawKey)) {
          return { status: 'valid', kid: jwk.kid };
        }
      } catch {
        // Try next candidate JWK
      }
    }
  }

  return { status: 'invalid' };
}
