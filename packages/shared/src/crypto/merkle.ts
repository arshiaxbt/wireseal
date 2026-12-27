// SPDX-License-Identifier: Apache-2.0
import {
  base64ToBytes,
  base64UrlToBytes,
  bytesToBase64,
  concatBytes,
  constantTimeEqual,
  toArrayBufferBytes,
  utf8ToBytes,
} from './encoding.js';
import { verifyEd25519Pure } from './ed25519-verify.js';
import { importedPublicKeys } from './imported-public-keys.js';

export const MERKLE_HASH_BYTES = 32;
export const TILE_HEIGHT = 8;
export const TILE_WIDTH = 256;

const LEAF_PREFIX = new Uint8Array([0x00]);
const NODE_PREFIX = new Uint8Array([0x01]);
const ED25519_ALGORITHM = { name: 'Ed25519' } as const;

async function sha256Bytes(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return new Uint8Array(digest);
}

/**
 * C2SP / RFC 6962 leaf hash with 0x00 domain separation prefix:
 * SHA-256(0x00 || leafData)
 */
export async function hashLeaf(data: Uint8Array | string): Promise<Uint8Array<ArrayBuffer>> {
  const payload = typeof data === 'string' ? utf8ToBytes(data) : toArrayBufferBytes(data);
  return sha256Bytes(concatBytes(LEAF_PREFIX, payload));
}

/**
 * C2SP / RFC 6962 internal node hash with 0x01 domain separation prefix:
 * SHA-256(0x01 || left || right)
 */
export async function hashNode(
  left: Uint8Array,
  right: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  if (left.byteLength !== MERKLE_HASH_BYTES || right.byteLength !== MERKLE_HASH_BYTES) {
    throw new Error('Merkle node inputs must each be 32 bytes');
  }
  return sha256Bytes(concatBytes(NODE_PREFIX, left, right));
}

function largestPowerOfTwoLessThan(n: number): number {
  let k = 1;
  while (k * 2 < n) {
    k *= 2;
  }
  return k;
}

function isPowerOfTwo(n: number): boolean {
  if (!Number.isSafeInteger(n) || n <= 0) return false;
  const v = BigInt(n);
  return (v & (v - 1n)) === 0n;
}

function assertValidLeafHashes(leafHashes: readonly Uint8Array[]): void {
  for (let i = 0; i < leafHashes.length; i++) {
    if (leafHashes[i]!.byteLength !== MERKLE_HASH_BYTES) {
      throw new Error(`Leaf hash at index ${i} must be 32 bytes`);
    }
  }
}

async function computeSubtreeHash(
  leafHashes: readonly Uint8Array[],
  start: number,
  end: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const length = end - start;
  if (length === 0) {
    return sha256Bytes(new Uint8Array(new ArrayBuffer(0)));
  }
  if (length === 1) {
    return toArrayBufferBytes(leafHashes[start]!);
  }
  const split = largestPowerOfTwoLessThan(length);
  const [left, right] = await Promise.all([
    computeSubtreeHash(leafHashes, start, start + split),
    computeSubtreeHash(leafHashes, start + split, end),
  ]);
  return hashNode(left, right);
}

/**
 * Computes the RFC 6962 / C2SP Merkle Tree Hash (MTH) over pre-hashed 32-byte leaf hashes.
 */
export async function computeMerkleRoot(
  leafHashes: readonly Uint8Array[],
): Promise<Uint8Array<ArrayBuffer>> {
  assertValidLeafHashes(leafHashes);
  return computeSubtreeHash(leafHashes, 0, leafHashes.length);
}

async function inclusionPath(
  leafHashes: readonly Uint8Array[],
  index: number,
  start: number,
  end: number,
): Promise<Uint8Array<ArrayBuffer>[]> {
  const length = end - start;
  if (length <= 1) {
    return [];
  }
  const split = largestPowerOfTwoLessThan(length);
  if (index < split) {
    const [subPath, rightHash] = await Promise.all([
      inclusionPath(leafHashes, index, start, start + split),
      computeSubtreeHash(leafHashes, start + split, end),
    ]);
    return [...subPath, rightHash];
  }
  const [subPath, leftHash] = await Promise.all([
    inclusionPath(leafHashes, index - split, start + split, end),
    computeSubtreeHash(leafHashes, start, start + split),
  ]);
  return [...subPath, leftHash];
}

/**
 * Builds an RFC 6962 / C2SP inclusion proof for the leaf at `index`.
 */
export async function buildInclusionProof(
  leafHashes: readonly Uint8Array[],
  index: number,
): Promise<Uint8Array<ArrayBuffer>[]> {
  assertValidLeafHashes(leafHashes);
  if (!Number.isInteger(index) || index < 0 || index >= leafHashes.length) {
    throw new RangeError(`Leaf index ${index} out of bounds for tree size ${leafHashes.length}`);
  }
  return inclusionPath(leafHashes, index, 0, leafHashes.length);
}

/**
 * Verifies an RFC 6962 / C2SP Merkle inclusion proof.
 */
export async function verifyInclusionProof(
  leafHash: Uint8Array,
  index: number,
  treeSize: number,
  proof: readonly Uint8Array[],
  expectedRoot: Uint8Array,
): Promise<boolean> {
  if (
    !Number.isSafeInteger(index) ||
    !Number.isSafeInteger(treeSize) ||
    index < 0 ||
    treeSize <= 0 ||
    index >= treeSize ||
    leafHash.byteLength !== MERKLE_HASH_BYTES ||
    expectedRoot.byteLength !== MERKLE_HASH_BYTES
  ) {
    return false;
  }

  let fn = BigInt(index);
  let sn = BigInt(treeSize - 1);
  let current: Uint8Array = leafHash;

  for (const sibling of proof) {
    if (sibling.byteLength !== MERKLE_HASH_BYTES) {
      return false;
    }
    if (sn === 0n) {
      return false;
    }
    if ((fn & 1n) === 1n || fn === sn) {
      current = await hashNode(sibling, current);
      while (fn !== 0n && (fn & 1n) === 0n) {
        fn >>= 1n;
        sn >>= 1n;
      }
    } else {
      current = await hashNode(current, sibling);
    }
    fn >>= 1n;
    sn >>= 1n;
  }

  return sn === 0n && constantTimeEqual(current, expectedRoot);
}

async function consistencySubproof(
  leafHashes: readonly Uint8Array[],
  firstSize: number,
  start: number,
  end: number,
  isCompleteSubtree: boolean,
): Promise<Uint8Array<ArrayBuffer>[]> {
  const length = end - start;
  if (firstSize === length) {
    if (isCompleteSubtree) {
      return [];
    }
    return [await computeSubtreeHash(leafHashes, start, end)];
  }
  const split = largestPowerOfTwoLessThan(length);
  if (firstSize <= split) {
    const [sub, rightHash] = await Promise.all([
      consistencySubproof(leafHashes, firstSize, start, start + split, isCompleteSubtree),
      computeSubtreeHash(leafHashes, start + split, end),
    ]);
    return [...sub, rightHash];
  }
  const [sub, leftHash] = await Promise.all([
    consistencySubproof(leafHashes, firstSize - split, start + split, end, false),
    computeSubtreeHash(leafHashes, start, start + split),
  ]);
  return [...sub, leftHash];
}

/**
 * Builds an RFC 6962 / C2SP append-only consistency proof from `firstTreeSize`
 * to `leafHashes.length`.
 */
export async function buildConsistencyProof(
  leafHashes: readonly Uint8Array[],
  firstTreeSize: number,
): Promise<Uint8Array<ArrayBuffer>[]> {
  assertValidLeafHashes(leafHashes);
  const secondTreeSize = leafHashes.length;
  if (
    !Number.isInteger(firstTreeSize) ||
    firstTreeSize < 0 ||
    firstTreeSize > secondTreeSize
  ) {
    throw new RangeError(
      `Invalid firstTreeSize ${firstTreeSize} for tree size ${secondTreeSize}`,
    );
  }
  if (firstTreeSize === 0 || firstTreeSize === secondTreeSize) {
    return [];
  }
  return consistencySubproof(leafHashes, firstTreeSize, 0, secondTreeSize, true);
}

/**
 * Verifies an RFC 6962 / C2SP consistency proof showing `secondRoot` is an append-only
 * extension of `firstRoot`.
 */
export async function verifyConsistencyProof(
  firstTreeSize: number,
  secondTreeSize: number,
  firstRoot: Uint8Array,
  secondRoot: Uint8Array,
  proof: readonly Uint8Array[],
): Promise<boolean> {
  if (
    !Number.isSafeInteger(firstTreeSize) ||
    !Number.isSafeInteger(secondTreeSize) ||
    firstTreeSize < 0 ||
    secondTreeSize < 0 ||
    firstTreeSize > secondTreeSize ||
    firstRoot.byteLength !== MERKLE_HASH_BYTES ||
    secondRoot.byteLength !== MERKLE_HASH_BYTES
  ) {
    return false;
  }

  if (firstTreeSize === 0) {
    if (proof.length !== 0) return false;
    const emptyRoot = await computeMerkleRoot([]);
    return (
      constantTimeEqual(firstRoot, emptyRoot) &&
      (secondTreeSize !== 0 || constantTimeEqual(secondRoot, emptyRoot))
    );
  }

  if (firstTreeSize === secondTreeSize) {
    return proof.length === 0 && constantTimeEqual(firstRoot, secondRoot);
  }

  if (proof.length === 0) {
    return false;
  }

  for (const node of proof) {
    if (node.byteLength !== MERKLE_HASH_BYTES) {
      return false;
    }
  }

  let fn = BigInt(firstTreeSize - 1);
  let sn = BigInt(secondTreeSize - 1);
  while ((fn & 1n) === 1n) {
    fn >>= 1n;
    sn >>= 1n;
  }

  let fr: Uint8Array;
  let sr: Uint8Array;
  let startIndex: number;

  if (isPowerOfTwo(firstTreeSize)) {
    fr = firstRoot;
    sr = firstRoot;
    startIndex = 0;
  } else {
    fr = proof[0]!;
    sr = proof[0]!;
    startIndex = 1;
  }

  for (let i = startIndex; i < proof.length; i++) {
    const c = proof[i]!;
    if (sn === 0n) {
      return false;
    }
    if ((fn & 1n) === 1n || fn === sn) {
      fr = await hashNode(c, fr);
      sr = await hashNode(c, sr);
      while (fn !== 0n && (fn & 1n) === 0n) {
        fn >>= 1n;
        sn >>= 1n;
      }
    } else {
      sr = await hashNode(sr, c);
    }
    fn >>= 1n;
    sn >>= 1n;
  }

  return sn === 0n && constantTimeEqual(fr, firstRoot) && constantTimeEqual(sr, secondRoot);
}

export interface MerkleCheckpointInput {
  readonly origin: string;
  readonly treeSize: number;
  readonly rootHash: Uint8Array | string;
  readonly extensions?: readonly string[];
}

export interface SignedMerkleCheckpoint {
  readonly origin: string;
  readonly treeSize: number;
  readonly rootHashBase64: string;
  readonly body: string;
  readonly keyName: string;
  readonly signatureBase64: string;
  readonly note: string;
}

// Signed notes use canonical, padded RFC 4648 base64. The general-purpose decoder
// also accepts whitespace and missing padding, which are invalid in a checkpoint.
function decodeCheckpointBase64(text: string): Uint8Array<ArrayBuffer> {
  const decoded = base64ToBytes(text);
  if (bytesToBase64(decoded) !== text) throw new Error('Non-canonical checkpoint base64');
  return decoded;
}

const INVALID_NOTE_CONTROL = /[\x00-\x09\x0b-\x1f]/;

/**
 * Formats a C2SP tlog-checkpoint body:
 * <origin>\n
 * <treeSize>\n
 * <base64(rootHash)>\n
 * [optional extension lines\n]
 */
export function formatCheckpoint(input: MerkleCheckpointInput): string {
  const origin = input.origin.trim();
  if (!origin || origin.includes('\n') || INVALID_NOTE_CONTROL.test(origin)) {
    throw new Error('Checkpoint origin must be a single non-empty line');
  }
  if (!Number.isSafeInteger(input.treeSize) || input.treeSize < 0) {
    throw new RangeError('Checkpoint treeSize must be a non-negative safe integer');
  }

  const rootHashBase64 =
    typeof input.rootHash === 'string' ? input.rootHash : bytesToBase64(input.rootHash);
  const decoded = decodeCheckpointBase64(rootHashBase64);
  if (decoded.byteLength !== MERKLE_HASH_BYTES) {
    throw new Error('Checkpoint rootHash must decode to 32 bytes');
  }

  const lines = [origin, String(input.treeSize), rootHashBase64];
  if (input.extensions) {
    for (const ext of input.extensions) {
      if (!ext || ext.includes('\n') || INVALID_NOTE_CONTROL.test(ext)) {
        throw new Error('Checkpoint extension lines must be non-empty single lines');
      }
      lines.push(ext);
    }
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Computes the standard C2SP Ed25519 signed-note 4-byte key ID:
 * `SHA-256(keyName || 0x0a || 0x01 || rawPublicKey)[0..4]`.
 */
export async function computeC2spEd25519KeyId(
  keyName: string,
  rawPublicKey: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  const hash = await sha256Bytes(
    concatBytes(utf8ToBytes(keyName), new Uint8Array([0x0a, 0x01]), rawPublicKey),
  );
  return toArrayBufferBytes(hash.subarray(0, 4));
}

async function resolveRawPublicKeyForKeyId(
  key: CheckpointVerifyKey,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (key instanceof Uint8Array) {
    return key.byteLength === 32 ? toArrayBufferBytes(key) : null;
  }
  if (isCheckpointEd25519Jwk(key)) {
    if (key.kty !== 'OKP' || key.crv !== 'Ed25519' || !key.x) return null;
    const raw = base64UrlToBytes(key.x);
    return raw.byteLength === 32 ? raw : null;
  }
  const importedX = importedPublicKeys.get(key);
  if (importedX) return base64UrlToBytes(importedX);
  const subtle = typeof globalThis.crypto !== 'undefined' ? globalThis.crypto.subtle : undefined;
  if (key.extractable && subtle && typeof subtle.exportKey === 'function') {
    try {
      if (key.type === 'public') {
        const exported = await subtle.exportKey('raw', key);
        const bytes = new Uint8Array(exported);
        return bytes.byteLength === 32 ? toArrayBufferBytes(bytes) : null;
      }
      if (key.type === 'private') {
        const jwk = (await subtle.exportKey('jwk', key)) as { x?: string };
        if (typeof jwk.x === 'string' && jwk.x.length > 0) {
          const raw = base64UrlToBytes(jwk.x);
          return raw.byteLength === 32 ? raw : null;
        }
      }
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Signs a C2SP checkpoint as a C2SP signed-note using WebCrypto Ed25519.
 * Uses the standard C2SP 4-byte key ID when `publicKey` is provided (or when `privateKey` is extractable);
 * falls back to legacy key-name-only hash only if the raw public key is unavailable.
 */
export async function signCheckpoint(
  input: MerkleCheckpointInput,
  privateKey: CryptoKey,
  keyName: string,
  publicKey?: CheckpointVerifyKey,
): Promise<SignedMerkleCheckpoint> {
  const cleanKeyName = keyName.trim();
  if (!cleanKeyName || /\s/.test(cleanKeyName) || INVALID_NOTE_CONTROL.test(cleanKeyName)) {
    throw new Error('Checkpoint keyName must be non-empty and contain no whitespace');
  }

  const body = formatCheckpoint(input);
  const rootHashBase64 =
    typeof input.rootHash === 'string' ? input.rootHash : bytesToBase64(input.rootHash);

  const sigBuffer = await globalThis.crypto.subtle.sign(
    ED25519_ALGORITHM,
    privateKey,
    utf8ToBytes(body),
  );
  const sigBytes = new Uint8Array(sigBuffer);
  const rawPublicKey =
    (publicKey ? await resolveRawPublicKeyForKeyId(publicKey) : null) ??
    (await resolveRawPublicKeyForKeyId(privateKey));
  const keyIdBytes = rawPublicKey
    ? await computeC2spEd25519KeyId(cleanKeyName, rawPublicKey)
    : (await sha256Bytes(utf8ToBytes(cleanKeyName))).subarray(0, 4);
  const notePayload = concatBytes(keyIdBytes, sigBytes);
  const signatureBase64 = bytesToBase64(notePayload);
  const note = `${body}\n— ${cleanKeyName} ${signatureBase64}\n`;

  return {
    origin: input.origin.trim(),
    treeSize: input.treeSize,
    rootHashBase64,
    body,
    keyName: cleanKeyName,
    signatureBase64,
    note,
  };
}

export interface VerifiedCheckpointResult {
  readonly valid: boolean;
  readonly reason?: string;
  readonly origin?: string;
  readonly treeSize?: number;
  readonly rootHash?: Uint8Array<ArrayBuffer>;
  readonly keyName?: string;
}

/**
 * Minimal zero-Zod Ed25519 public JWK shape accepted by `verifyCheckpoint`
 * (structurally compatible with `Ed25519PublicJwk` without pulling `zod` into browser bundles).
 */
export interface CheckpointEd25519Jwk {
  readonly kty: 'OKP';
  readonly crv: 'Ed25519';
  readonly x: string;
}

export type CheckpointVerifyKey = CryptoKey | Uint8Array | CheckpointEd25519Jwk;

export interface CheckpointVerifyOptions {
  readonly allowLegacyKeyId?: boolean;
  /** Companion for an externally imported, non-extractable CryptoKey. */
  readonly publicKeyForKeyId?: Uint8Array | CheckpointEd25519Jwk;
  /** Trusted four-byte C2SP hash. Supply its key name too, since the signature
   * line containing the name is outside the signed checkpoint body. */
  readonly keyId?: Uint8Array;
  readonly keyName?: string;
}

function isCheckpointEd25519Jwk(key: CheckpointVerifyKey): key is CheckpointEd25519Jwk {
  return (
    typeof key === 'object' &&
    key !== null &&
    !(key instanceof Uint8Array) &&
    'kty' in key &&
    'crv' in key &&
    'x' in key
  );
}

async function verifyEd25519CheckpointSignature(
  publicKey: CheckpointVerifyKey,
  rawSig: Uint8Array<ArrayBuffer>,
  bodyBytes: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  const subtle = typeof globalThis.crypto !== 'undefined' ? globalThis.crypto.subtle : undefined;

  if (publicKey instanceof Uint8Array) {
    if (publicKey.byteLength !== 32) {
      return false;
    }
    if (subtle && typeof subtle.importKey === 'function' && typeof subtle.verify === 'function') {
      try {
        const imported = await subtle.importKey(
          'raw',
          toArrayBufferBytes(publicKey),
          ED25519_ALGORITHM,
          false,
          ['verify'],
        );
        return await subtle.verify(ED25519_ALGORITHM, imported, rawSig, bodyBytes);
      } catch {
        // Fall through to pure-JS RFC 8032 verification
      }
    }
    return verifyEd25519Pure(rawSig, bodyBytes, publicKey);
  }

  if (isCheckpointEd25519Jwk(publicKey)) {
    if (publicKey.kty !== 'OKP' || publicKey.crv !== 'Ed25519' || !publicKey.x) {
      return false;
    }
    const rawPubKey = base64UrlToBytes(publicKey.x);
    if (rawPubKey.byteLength !== 32) {
      return false;
    }
    if (subtle && typeof subtle.importKey === 'function' && typeof subtle.verify === 'function') {
      let imported: CryptoKey | null = null;
      try {
        imported = await subtle.importKey(
          'jwk',
          {
            kty: publicKey.kty,
            crv: publicKey.crv,
            x: publicKey.x,
            ext: true,
          },
          ED25519_ALGORITHM,
          true,
          ['verify'],
        );
      } catch {
        try {
          imported = await subtle.importKey(
            'raw',
            rawPubKey,
            ED25519_ALGORITHM,
            false,
            ['verify'],
          );
        } catch {
          imported = null;
        }
      }
      if (imported) {
        try {
          return await subtle.verify(ED25519_ALGORITHM, imported, rawSig, bodyBytes);
        } catch {
          // Fall through to pure-JS RFC 8032 verification
        }
      }
    }
    return verifyEd25519Pure(rawSig, bodyBytes, rawPubKey);
  }

  // CryptoKey path (with pure-JS fallback if extractable and native verify throws)
  if (subtle && typeof subtle.verify === 'function') {
    try {
      return await subtle.verify(ED25519_ALGORITHM, publicKey, rawSig, bodyBytes);
    } catch {
      if (publicKey.extractable && typeof subtle.exportKey === 'function') {
        try {
          const exported = await subtle.exportKey('raw', publicKey);
          return await verifyEd25519Pure(rawSig, bodyBytes, new Uint8Array(exported));
        } catch {
          return false;
        }
      }
      return false;
    }
  }
  return false;
}

/**
 * Verifies a C2SP signed-note checkpoint (string or SignedMerkleCheckpoint) against an Ed25519
 * public key (`CryptoKey`, raw 32-byte `Uint8Array`, or Ed25519 public JWK).
 * Seamlessly falls back to pure-JS RFC 8032 verification when WebCrypto Ed25519 is unavailable.
 */
export async function verifyCheckpoint(
  signed: string | SignedMerkleCheckpoint,
  publicKey: CheckpointVerifyKey,
  expectedOrigin?: string,
  options?: CheckpointVerifyOptions,
): Promise<VerifiedCheckpointResult> {
  const allowLegacyKeyId = options?.allowLegacyKeyId ?? true;
  try {
    const noteText = typeof signed === 'string' ? signed : signed.note;
    const sepIndex = noteText.indexOf('\n\n');
    if (sepIndex === -1 || !noteText.endsWith('\n') || INVALID_NOTE_CONTROL.test(noteText)) {
      return { valid: false };
    }

    const body = noteText.slice(0, sepIndex + 1);
    const sigSection = noteText.slice(sepIndex + 2, -1);
    const bodyLines = body.slice(0, -1).split('\n');
    if (bodyLines.length < 3) {
      return { valid: false };
    }

    const origin = bodyLines[0]!;
    const treeSizeText = bodyLines[1]!;
    const rootHashBase64 = bodyLines[2]!;

    if (!origin.trim() || (expectedOrigin !== undefined && origin !== expectedOrigin)) {
      return { valid: false };
    }
    if (!/^(0|[1-9][0-9]*)$/.test(treeSizeText)) {
      return { valid: false };
    }
    const treeSize = Number.parseInt(treeSizeText, 10);
    if (!Number.isSafeInteger(treeSize)) {
      return { valid: false };
    }
    // Callers receiving the structured form may consume its fields directly.
    // They must describe the same checkpoint as the signed text.
    if (typeof signed !== 'string' && (
      signed.body !== body || signed.origin !== origin ||
      signed.treeSize !== treeSize || signed.rootHashBase64 !== rootHashBase64
    )) {
      return { valid: false };
    }

    const rootHash = decodeCheckpointBase64(rootHashBase64);
    if (
      rootHash.byteLength !== MERKLE_HASH_BYTES ||
      (treeSize === 0 && !constantTimeEqual(rootHash, await computeMerkleRoot([])))
    ) {
      return { valid: false };
    }

    // Validate the entire signature section, including lines after a trusted
    // signature. Well-formed signatures by unknown witnesses are allowed.
    const bodyBytes = utf8ToBytes(body);
    const knownRaw = await resolveRawPublicKeyForKeyId(publicKey);
    let rawPubForId = knownRaw;
    if (options?.publicKeyForKeyId !== undefined) {
      rawPubForId = await resolveRawPublicKeyForKeyId(options.publicKeyForKeyId);
      if (!rawPubForId || (knownRaw && !constantTimeEqual(knownRaw, rawPubForId))) {
        return { valid: false, reason: 'Invalid or mismatched Ed25519 companion public key.' };
      }
    }
    const pinnedId = options?.keyId;
    if (pinnedId !== undefined &&
        (!(pinnedId instanceof Uint8Array) || pinnedId.byteLength !== 4 || !options?.keyName)) {
      return { valid: false, reason: 'A pinned C2SP key ID requires four bytes and a keyName.' };
    }
    const seen = new Set<string>();
    let verifiedKeyName: string | undefined;
    for (const line of sigSection.split('\n')) {
      const match = /^— (\S+) (\S+)$/.exec(line);
      if (!match) return { valid: false };
      const keyName = match[1]!;
      const payloadBytes = decodeCheckpointBase64(match[2]!);
      if (payloadBytes.length <= 4) return { valid: false };
      const keyIdPrefix = payloadBytes.subarray(0, 4);
      const signer = `${keyName} ${bytesToBase64(keyIdPrefix)}`;
      if (seen.has(signer)) return { valid: false };
      seen.add(signer);
      if (options?.keyName !== undefined && options.keyName !== keyName) continue;
      if (pinnedId && !constantTimeEqual(keyIdPrefix, pinnedId)) continue;
      const c2spMatch = rawPubForId
        ? constantTimeEqual(keyIdPrefix, await computeC2spEd25519KeyId(keyName, rawPubForId))
        : pinnedId !== undefined;
      const legacyMatch = allowLegacyKeyId && !pinnedId
        ? constantTimeEqual(keyIdPrefix, (await sha256Bytes(utf8ToBytes(keyName))).subarray(0, 4))
        : false;
      if (!c2spMatch && !legacyMatch) {
        continue;
      }

      if (payloadBytes.byteLength !== 68) return { valid: false };
      const rawSig = toArrayBufferBytes(payloadBytes.subarray(4));
      if (!(await verifyEd25519CheckpointSignature(publicKey, rawSig, bodyBytes))) return { valid: false };
      // An opaque key cannot be exported for comparison. Bind its companion
      // to the same signed body by verifying with both public keys.
      if (!knownRaw && rawPubForId &&
          !(await verifyEd25519CheckpointSignature(rawPubForId, rawSig, bodyBytes))) {
        return { valid: false };
      }
      if (typeof signed === 'string' || (signed.keyName === keyName && signed.signatureBase64 === match[2])) {
        verifiedKeyName ??= keyName;
      }
    }

    if (!verifiedKeyName && !rawPubForId && !pinnedId &&
        'extractable' in publicKey && !publicKey.extractable) {
      return {
        valid: false,
        reason: 'Non-extractable key needs publicKeyForKeyId (JWK or raw bytes) or a pinned keyName and keyId.',
      };
    }
    return verifiedKeyName
      ? { valid: true, origin, treeSize, rootHash, keyName: verifiedKeyName }
      : { valid: false };
  } catch {
    return { valid: false };
  }
}

/**
 * Convenience wrapper verifying a C2SP signed-note checkpoint directly from an Ed25519 public JWK,
 * using native WebCrypto when supported and seamlessly falling back to pure-JS RFC 8032 otherwise.
 */
export async function verifyCheckpointWithJwk(
  signed: string | SignedMerkleCheckpoint,
  jwk: CheckpointEd25519Jwk,
  expectedOrigin?: string,
): Promise<VerifiedCheckpointResult> {
  return verifyCheckpoint(signed, jwk, expectedOrigin);
}

/**
 * Formats a C2SP tlog-tiles path:
 * - tile/<L>/<N>
 * - tile/<L>/<N>.p/<W> (for partial tiles where 1 <= W <= 255)
 * - tile/data/<N>[.p/<W>]
 *
 * Index N is formatted in base-1000 3-digit zero-padded segments prefixed with `x`
 * for every segment except the rightmost (e.g., 1234 -> x001/234).
 */
export function tilePathFor(
  level: number | 'data',
  index: number,
  partialWidth?: number,
): string {
  if (level !== 'data' && (!Number.isInteger(level) || level < 0 || level > 63)) {
    throw new RangeError(`Invalid C2SP tile level: ${String(level)}`);
  }
  if (!Number.isSafeInteger(index) || index < 0) {
    throw new RangeError(`Invalid C2SP tile index: ${index}`);
  }
  if (
    partialWidth !== undefined &&
    (!Number.isInteger(partialWidth) || partialWidth < 1 || partialWidth > TILE_WIDTH - 1)
  ) {
    throw new RangeError(
      `Invalid C2SP partialWidth ${partialWidth}: must be an integer in 1..${TILE_WIDTH - 1}`,
    );
  }

  const groups: string[] = [];
  let remaining = index;
  groups.push(String(remaining % 1000).padStart(3, '0'));
  remaining = Math.floor(remaining / 1000);
  while (remaining > 0) {
    groups.push(`x${String(remaining % 1000).padStart(3, '0')}`);
    remaining = Math.floor(remaining / 1000);
  }
  groups.reverse();

  const basePath = `tile/${String(level)}/${groups.join('/')}`;
  return partialWidth === undefined ? basePath : `${basePath}.p/${partialWidth}`;
}

export function buildTileBytes(hashes: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  if (hashes.length === 0 || hashes.length > TILE_WIDTH) {
    throw new RangeError(`Tile must contain 1..${TILE_WIDTH} hashes`);
  }
  assertValidLeafHashes(hashes);
  return concatBytes(...hashes);
}

export function parseTileBytes(tileBytes: Uint8Array): Uint8Array<ArrayBuffer>[] {
  if (
    tileBytes.byteLength === 0 ||
    tileBytes.byteLength % MERKLE_HASH_BYTES !== 0 ||
    tileBytes.byteLength > TILE_WIDTH * MERKLE_HASH_BYTES
  ) {
    throw new RangeError('Invalid C2SP tile byte length');
  }
  const count = tileBytes.byteLength / MERKLE_HASH_BYTES;
  const hashes: Uint8Array<ArrayBuffer>[] = [];
  for (let i = 0; i < count; i++) {
    hashes.push(
      toArrayBufferBytes(
        tileBytes.subarray(i * MERKLE_HASH_BYTES, (i + 1) * MERKLE_HASH_BYTES),
      ),
    );
  }
  return hashes;
}

/**
 * Fetches raw bytes of a C2SP tlog-tile at the canonical relative path
 * (e.g. `tile/0/000` or `tile/0/000.p/7`). Return `null` when a tile is absent (HTTP 404).
 */
export type C2spTileFetcher = (
  tilePath: string,
) => Promise<Uint8Array | ArrayBuffer | null>;

function log2PowerOfTwo(n: number): number {
  let k = 0;
  let v = n;
  while (v > 1) {
    v /= 2;
    k++;
  }
  return k;
}

function createCachedTileReader(treeSize: number, tileFetcher: C2spTileFetcher) {
  const tileCache = new Map<string, Promise<Uint8Array<ArrayBuffer>[] | null>>();

  async function fetchRawTile(tilePath: string): Promise<Uint8Array<ArrayBuffer>[] | null> {
    let pending = tileCache.get(tilePath);
    if (!pending) {
      pending = (async () => {
        const raw = await tileFetcher(tilePath);
        if (raw === null) {
          return null;
        }
        const bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw;
        return parseTileBytes(bytes);
      })();
      tileCache.set(tilePath, pending);
    }
    return pending;
  }

  async function readTileSlice(
    level: number,
    index: number,
  ): Promise<Uint8Array<ArrayBuffer>[] | null> {
    const levelSpan = Math.pow(TILE_WIDTH, level);
    const totalNodesAtLevel = Math.floor(treeSize / levelSpan);
    const remaining = totalNodesAtLevel - index * TILE_WIDTH;
    if (remaining <= 0) {
      return null;
    }

    const expectedWidth = Math.min(TILE_WIDTH, remaining);
    const partialWidth = expectedWidth < TILE_WIDTH ? expectedWidth : undefined;
    const primaryPath = tilePathFor(level, index, partialWidth);

    let hashes = await fetchRawTile(primaryPath);
    if (hashes !== null && hashes.length !== expectedWidth) {
      hashes = null;
    }

    // Per C2SP tlog-tiles, a server may serve the full tile even when a partial tile is requested.
    if (hashes === null && partialWidth !== undefined) {
      const fullPath = tilePathFor(level, index);
      const fullHashes = await fetchRawTile(fullPath);
      hashes = fullHashes !== null && fullHashes.length === TILE_WIDTH ? fullHashes : null;
    }

    if (hashes === null || hashes.length < expectedWidth) {
      return null;
    }

    return hashes.slice(0, expectedWidth);
  }

  async function computeSubtreeHashFromTiles(
    start: number,
    end: number,
  ): Promise<Uint8Array<ArrayBuffer>> {
    const length = end - start;
    if (length === 0) {
      return computeMerkleRoot([]);
    }

    if (isPowerOfTwo(length) && start % length === 0) {
      const k = log2PowerOfTwo(length);
      const level = Math.floor(k / TILE_HEIGHT);
      const remBits = k % TILE_HEIGHT;
      const levelSpan = Math.pow(TILE_WIDTH, level);
      const startNode = start / levelSpan;
      const nodeCount = 1 << remBits;
      const tileIndex = Math.floor(startNode / TILE_WIDTH);
      const offsetInTile = startNode % TILE_WIDTH;

      const tileHashes = await readTileSlice(level, tileIndex);
      if (tileHashes !== null) {
        const segment = tileHashes.slice(offsetInTile, offsetInTile + nodeCount);
        if (segment.length === nodeCount) {
          return computeMerkleRoot(segment);
        }
      }

      // If an upper-level tile (level > 0) isn't materialized yet, fall back to splitting down
      // to lower-level tiles so verification still succeeds from level-0 tiles.
      if (level === 0) {
        const expectedWidth = Math.min(TILE_WIDTH, treeSize - tileIndex * TILE_WIDTH);
        const pathHint = tilePathFor(
          0,
          tileIndex,
          expectedWidth < TILE_WIDTH ? expectedWidth : undefined,
        );
        throw new Error(`Missing or incomplete C2SP tile "${pathHint}" for treeSize ${treeSize}`);
      }
    }

    const split = largestPowerOfTwoLessThan(length);
    const [left, right] = await Promise.all([
      computeSubtreeHashFromTiles(start, start + split),
      computeSubtreeHashFromTiles(start + split, end),
    ]);
    return hashNode(left, right);
  }

  return { computeSubtreeHashFromTiles };
}

/**
 * Builds an RFC 6962 / C2SP Merkle inclusion proof for `leafIndex` in a tree of size `treeSize`
 * by fetching only the O(log N) C2SP tiles required. Pure WebCrypto — works identically in
 * Browsers, Cloudflare Workers, and Node.js.
 */
export async function buildInclusionProofFromTiles(
  leafIndex: number,
  treeSize: number,
  tileFetcher: C2spTileFetcher,
): Promise<Uint8Array<ArrayBuffer>[]> {
  if (
    !Number.isSafeInteger(leafIndex) ||
    !Number.isSafeInteger(treeSize) ||
    treeSize <= 0 ||
    leafIndex < 0 ||
    leafIndex >= treeSize
  ) {
    throw new RangeError(`Leaf index ${leafIndex} out of bounds for tree size ${treeSize}`);
  }

  const { computeSubtreeHashFromTiles } = createCachedTileReader(treeSize, tileFetcher);

  async function inclusionPath(
    index: number,
    start: number,
    end: number,
  ): Promise<Uint8Array<ArrayBuffer>[]> {
    const length = end - start;
    if (length <= 1) {
      return [];
    }
    const split = largestPowerOfTwoLessThan(length);
    if (index < split) {
      const [subPath, rightHash] = await Promise.all([
        inclusionPath(index, start, start + split),
        computeSubtreeHashFromTiles(start + split, end),
      ]);
      return [...subPath, rightHash];
    }
    const [subPath, leftHash] = await Promise.all([
      inclusionPath(index - split, start + split, end),
      computeSubtreeHashFromTiles(start, start + split),
    ]);
    return [...subPath, leftHash];
  }

  return inclusionPath(leafIndex, 0, treeSize);
}

/**
 * Builds an RFC 6962 / C2SP append-only consistency proof from `firstTreeSize` to `secondTreeSize`
 * using a C2SP tile fetcher. Pure WebCrypto — works in Browsers, Workers, and Node.js.
 */
export async function buildConsistencyProofFromTiles(
  firstTreeSize: number,
  secondTreeSize: number,
  tileFetcher: C2spTileFetcher,
): Promise<Uint8Array<ArrayBuffer>[]> {
  if (
    !Number.isSafeInteger(firstTreeSize) ||
    !Number.isSafeInteger(secondTreeSize) ||
    firstTreeSize < 0 ||
    secondTreeSize < 0 ||
    firstTreeSize > secondTreeSize
  ) {
    throw new RangeError(
      `Invalid consistency proof bounds: firstTreeSize=${firstTreeSize}, secondTreeSize=${secondTreeSize}`,
    );
  }
  if (firstTreeSize === 0 || firstTreeSize === secondTreeSize) {
    return [];
  }

  const { computeSubtreeHashFromTiles } = createCachedTileReader(secondTreeSize, tileFetcher);

  async function subproof(
    firstSize: number,
    start: number,
    end: number,
    isCompleteSubtree: boolean,
  ): Promise<Uint8Array<ArrayBuffer>[]> {
    const length = end - start;
    if (firstSize === length) {
      if (isCompleteSubtree) {
        return [];
      }
      return [await computeSubtreeHashFromTiles(start, end)];
    }
    const split = largestPowerOfTwoLessThan(length);
    if (firstSize <= split) {
      const [sub, rightHash] = await Promise.all([
        subproof(firstSize, start, start + split, isCompleteSubtree),
        computeSubtreeHashFromTiles(start + split, end),
      ]);
      return [...sub, rightHash];
    }
    const [sub, leftHash] = await Promise.all([
      subproof(firstSize - split, start + split, end, false),
      computeSubtreeHashFromTiles(start, start + split),
    ]);
    return [...sub, leftHash];
  }

  return subproof(firstTreeSize, 0, secondTreeSize, true);
}
