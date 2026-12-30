// SPDX-License-Identifier: Apache-2.0
import {
  ToolCallSafetySchema,
  WiresealReceiptPayloadSchema,
  WiresealReceiptSchema,
  type ToolCallSafety,
  type WiresealReceipt,
  type WiresealReceiptPayload,
} from '../headers.js';

export {
  ToolCallSafetySchema,
  WiresealReceiptPayloadSchema,
  WiresealReceiptSchema,
  type ToolCallSafety,
  type WiresealReceipt,
  type WiresealReceiptPayload,
};
import {
  base64ToBytes,
  base64UrlToBytes,
  bytesToBase64,
  bytesToBase64Url,
  bytesToHex,
  toArrayBufferBytes,
  utf8ToBytes,
} from './encoding.js';
import { importedPublicKeys } from './imported-public-keys.js';

export interface Ed25519PublicJwk {
  readonly kty: 'OKP';
  readonly crv: 'Ed25519';
  readonly x: string;
  readonly kid: string;
  readonly use: 'sig';
  readonly alg: 'EdDSA';
}

export interface WiresealJwks {
  readonly keys: readonly Ed25519PublicJwk[];
}

const ED25519_ALGORITHM = { name: 'Ed25519' } as const;

export async function generateEd25519KeyPair(extractable = true): Promise<CryptoKeyPair> {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    ED25519_ALGORITHM,
    extractable,
    ['sign', 'verify'],
  );
  if (!('publicKey' in keyPair) || !('privateKey' in keyPair)) {
    throw new Error('Expected Ed25519 CryptoKeyPair');
  }
  return keyPair;
}

export async function exportPublicJwk(
  publicKey: CryptoKey,
  kid: string,
): Promise<Ed25519PublicJwk> {
  if (!kid.trim()) {
    throw new Error('kid must be a non-empty string');
  }
  const jwk = await globalThis.crypto.subtle.exportKey('jwk', publicKey);
  if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.x !== 'string') {
    throw new Error('Exported key is not a valid Ed25519 public JWK');
  }
  return {
    kty: 'OKP',
    crv: 'Ed25519',
    x: jwk.x,
    kid,
    use: 'sig',
    alg: 'EdDSA',
  };
}

export async function exportPrivatePkcs8Base64(privateKey: CryptoKey): Promise<string> {
  const pkcs8 = await globalThis.crypto.subtle.exportKey('pkcs8', privateKey);
  return bytesToBase64(new Uint8Array(pkcs8));
}

export async function importPrivateKeyFromPkcs8Base64(
  pkcs8Base64: string,
  extractable = false,
): Promise<CryptoKey> {
  const keyBytes = base64ToBytes(pkcs8Base64);
  return globalThis.crypto.subtle.importKey(
    'pkcs8',
    keyBytes,
    ED25519_ALGORITHM,
    extractable,
    ['sign'],
  );
}

export async function importPublicKeyFromJwk(
  jwk: Ed25519PublicJwk,
  extractable = true,
): Promise<CryptoKey> {
  if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || !jwk.x) {
    throw new Error('Invalid Ed25519 public JWK');
  }
  const x = jwk.x;
  const key = await globalThis.crypto.subtle.importKey(
    'jwk',
    {
      kty: jwk.kty,
      crv: jwk.crv,
      x,
      ext: true,
    },
    ED25519_ALGORITHM,
    extractable,
    ['verify'],
  );
  if (!extractable) importedPublicKeys.set(key, x);
  return key;
}

export function buildJwks(keys: readonly Ed25519PublicJwk[]): WiresealJwks {
  return {
    keys: keys.map((k) => ({
      kty: 'OKP',
      crv: 'Ed25519',
      x: k.x,
      kid: k.kid,
      use: 'sig',
      alg: 'EdDSA',
    })),
  };
}

export async function sha256Hex(data: string | Uint8Array | ArrayBuffer): Promise<string> {
  const bytes = typeof data === 'string' ? utf8ToBytes(data) : toArrayBufferBytes(data);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return bytesToHex(new Uint8Array(digest));
}

export function generateReceiptId(): string {
  const randomBytes = new Uint8Array(new ArrayBuffer(18));
  globalThis.crypto.getRandomValues(randomBytes);
  return `rcpt_${bytesToBase64Url(randomBytes)}`;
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

// RFC 8785 sorts raw UTF-16 keys. Stringifying a rebuilt object would enumerate
// integer-like extension keys numerically again. Keep the receipt format unchanged.
function cardJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(cardJson).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const pairs = Object.keys(obj).sort().filter(key => obj[key] !== undefined)
      .map(key => cardJson(key) + ':' + cardJson(obj[key]));
    return '{' + pairs.join(',') + '}';
  }
  if ((typeof value === 'string' && /[\ud800-\udfff]/u.test(value)) ||
      (typeof value === 'number' && !Number.isFinite(value))) {
    throw new TypeError('Invalid Agent Card JSON value');
  }
  return JSON.stringify(value);
}

/** Both Agent Card signers and the detached JWS verifier must use the same unsigned payload. */
export function canonicalizeAgentCardPayload(card: Record<string, unknown>): string {
  const { signatures: _signatures, ...unsigned } = card;
  return cardJson(unsigned);
}

function serializeCanonicalReceiptCore(validatedCore: WiresealReceiptPayload): string {
  return JSON.stringify(canonicalizeValue(validatedCore));
}

/**
 * Produces a deterministic canonical JSON string over the validated receipt core.
 * Strictly rejects any plaintext prompt/response fields via WiresealReceiptPayloadSchema.strict().
 * Excludes signature and post-logging Merkle coordinates (merkleIndex, merkleRoot).
 */
export function canonicalReceiptPayload(payload: WiresealReceiptPayload): string {
  const validated = WiresealReceiptPayloadSchema.parse(payload);
  return serializeCanonicalReceiptCore(validated);
}

export async function signReceipt(
  payload: WiresealReceiptPayload,
  privateKey: CryptoKey,
): Promise<WiresealReceipt> {
  const validated = WiresealReceiptPayloadSchema.parse(payload);
  const canonical = serializeCanonicalReceiptCore(validated);
  const sigBuffer = await globalThis.crypto.subtle.sign(
    ED25519_ALGORITHM,
    privateKey,
    utf8ToBytes(canonical),
  );
  const signature = bytesToBase64Url(new Uint8Array(sigBuffer));
  return {
    ...validated,
    signature,
  };
}

export async function verifyReceipt(
  receipt: WiresealReceipt,
  publicKey: CryptoKey,
): Promise<boolean> {
  const parsed = WiresealReceiptSchema.safeParse(receipt);
  if (!parsed.success) {
    return false;
  }

  const { signature, merkleIndex: _merkleIndex, merkleRoot: _merkleRoot, ...corePayload } =
    parsed.data;

  try {
    const signatureBytes = base64UrlToBytes(signature);
    if (signatureBytes.byteLength !== 64) {
      return false;
    }
    const canonical = serializeCanonicalReceiptCore(corePayload);
    return await globalThis.crypto.subtle.verify(
      ED25519_ALGORITHM,
      publicKey,
      signatureBytes,
      utf8ToBytes(canonical),
    );
  } catch {
    return false;
  }
}

function parseAdditionalPublicJwks(raw: string | undefined): Ed25519PublicJwk[] {
  if (!raw?.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    const keys = parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'keys' in parsed
      ? parsed.keys : parsed;
    if (!Array.isArray(keys)) return [];
    const result: Ed25519PublicJwk[] = [];
    for (const item of keys) {
      if (
        item &&
        typeof item === 'object' &&
        (item as Record<string, unknown>).kty === 'OKP' &&
        (item as Record<string, unknown>).crv === 'Ed25519' &&
        typeof (item as Record<string, unknown>).x === 'string' &&
        typeof (item as Record<string, unknown>).kid === 'string'
      ) {
        const rec = item as Record<string, string>;
        if (!rec.kid?.trim() || !/^[A-Za-z0-9_-]{43}$/.test(rec.x!)) continue;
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

export function buildVerificationKeyring(
  active: Ed25519PublicJwk, ...retained: Array<string | undefined>
): WiresealJwks {
  const additional = retained.flatMap(parseAdditionalPublicJwks);
  const deduped = new Map<string, Ed25519PublicJwk>();
  deduped.set(active.kid, active);
  for (const key of additional) {
    if (!deduped.has(key.kid)) {
      deduped.set(key.kid, key);
    }
  }
  return buildJwks(Array.from(deduped.values()));
}
