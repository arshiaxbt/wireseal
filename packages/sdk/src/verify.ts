// SPDX-License-Identifier: Apache-2.0

/**
 * Minimal Ed25519 public JWK shape returned by Wireseal `/v1/jwks` and
 * `/.well-known/wireseal-jwks.json`.
 */
export interface Ed25519PublicJwk {
  readonly kty: 'OKP' | string;
  readonly crv: 'Ed25519' | string;
  readonly x: string;
  readonly kid?: string;
  readonly use?: string;
  readonly alg?: string;
}

export interface WiresealJwks {
  readonly keys: readonly Ed25519PublicJwk[];
}

export interface VerifiableReceipt {
  readonly receiptId?: string;
  readonly keyId?: string;
  readonly signature: string;
  readonly merkleIndex?: number | null;
  readonly merkleRoot?: string | null;
  readonly [key: string]: unknown;
}

export interface ReceiptVerificationResult {
  readonly valid: boolean;
  readonly receiptId: string | null;
  readonly keyId: string | null;
  readonly matchedKid: string | null;
  readonly receipt: VerifiableReceipt;
  readonly reason?: string;
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  if (!normalized || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) {
    throw new Error('Invalid base64url encoding');
  }
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);

  let binary: string;
  if (typeof atob === 'function') {
    binary = atob(padded);
  } else {
    throw new Error('Base64 decoder (atob) is unavailable in this runtime');
  }

  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  const sorted: Record<string, unknown> = {};
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const [k, v] of entries) {
    if (v !== undefined) {
      sorted[k] = canonicalizeValue(v);
    }
  }
  return sorted;
}

/**
 * Produces the exact deterministic canonical JSON string signed by the Wireseal gateway
 * (recursively sorted keys, excluding `signature`, `merkleIndex`, and `merkleRoot`).
 */
export function canonicalizeReceiptPayload(receipt: VerifiableReceipt): string {
  const core: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(receipt)) {
    if (k === 'signature' || k === 'merkleIndex' || k === 'merkleRoot') continue;
    if (v !== undefined) {
      core[k] = v;
    }
  }
  return JSON.stringify(canonicalizeValue(core));
}

function utf8ToArrayBufferBytes(text: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(text);
  const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength));
  copy.set(encoded);
  return copy;
}

/**
 * Offline Ed25519 cryptographic signature verification for a Wireseal receipt against a JWKS set
 * using standard zero-dependency WebCrypto (`crypto.subtle`).
 */
export async function verifyReceiptSignature(
  receipt: VerifiableReceipt,
  jwks: WiresealJwks,
): Promise<ReceiptVerificationResult> {
  const receiptId =
    typeof receipt.receiptId === 'string' && receipt.receiptId.trim()
      ? receipt.receiptId.trim()
      : null;
  const keyId =
    typeof receipt.keyId === 'string' && receipt.keyId.trim() ? receipt.keyId.trim() : null;

  if (typeof receipt.signature !== 'string' || !receipt.signature.trim()) {
    return {
      valid: false,
      receiptId,
      keyId,
      matchedKid: null,
      receipt,
      reason: 'Receipt is missing an Ed25519 signature.',
    };
  }

  let signatureBytes: Uint8Array<ArrayBuffer>;
  try {
    signatureBytes = base64UrlToBytes(receipt.signature);
  } catch {
    return {
      valid: false,
      receiptId,
      keyId,
      matchedKid: null,
      receipt,
      reason: 'Receipt signature is not valid base64url.',
    };
  }

  if (signatureBytes.byteLength !== 64) {
    return {
      valid: false,
      receiptId,
      keyId,
      matchedKid: null,
      receipt,
      reason: `Expected 64-byte Ed25519 signature, got ${signatureBytes.byteLength} bytes.`,
    };
  }

  const ed25519Keys = (Array.isArray(jwks?.keys) ? jwks.keys : []).filter(
    (k): k is Ed25519PublicJwk =>
      Boolean(k) &&
      k.kty === 'OKP' &&
      k.crv === 'Ed25519' &&
      typeof k.x === 'string' &&
      k.x.trim().length > 0,
  );

  if (ed25519Keys.length === 0) {
    return {
      valid: false,
      receiptId,
      keyId,
      matchedKid: null,
      receipt,
      reason: 'JWKS contains no valid Ed25519 public keys.',
    };
  }

  // Prefer matching kid first, then try remaining keys in case of key rotation
  const orderedKeys = keyId
    ? [
        ...ed25519Keys.filter((k) => k.kid === keyId),
        ...ed25519Keys.filter((k) => k.kid !== keyId),
      ]
    : ed25519Keys;

  const canonicalBytes = utf8ToArrayBufferBytes(canonicalizeReceiptPayload(receipt));

  if (typeof globalThis.crypto?.subtle?.importKey !== 'function') {
    return {
      valid: false,
      receiptId,
      keyId,
      matchedKid: null,
      receipt,
      reason: 'WebCrypto SubtleCrypto is unavailable in this runtime.',
    };
  }

  let sawImportError = false;
  for (const jwk of orderedKeys) {
    try {
      const publicKey = await globalThis.crypto.subtle.importKey(
        'jwk',
        {
          kty: 'OKP',
          crv: 'Ed25519',
          x: jwk.x,
          ext: true,
        },
        { name: 'Ed25519' },
        true,
        ['verify'],
      );
      const verified = await globalThis.crypto.subtle.verify(
        { name: 'Ed25519' },
        publicKey,
        signatureBytes,
        canonicalBytes,
      );
      if (verified) {
        return {
          valid: true,
          receiptId,
          keyId,
          matchedKid: jwk.kid ?? null,
          receipt,
        };
      }
    } catch {
      sawImportError = true;
    }
  }

  return {
    valid: false,
    receiptId,
    keyId,
    matchedKid: null,
    receipt,
    reason: sawImportError
      ? 'Ed25519 verification failed (signature mismatch or WebCrypto Ed25519 unsupported).'
      : 'Ed25519 signature did not match any public key in JWKS.',
  };
}
