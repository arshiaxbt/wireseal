// SPDX-License-Identifier: Apache-2.0
import { concatBytes, toArrayBufferBytes } from './encoding.js';

/**
 * Pure-JavaScript RFC 8032 Ed25519 signature verifier with an RFC 6234 SHA-512 fallback.
 *
 * Designed as a zero-dependency, zero-Zod fallback for browsers and runtimes where
 * WebCrypto Ed25519 (`crypto.subtle.importKey(..., { name: 'Ed25519' })`) is unsupported
 * (e.g., Chrome/Edge <137, Brave, Arc, Opera, older Firefox, Safari JWK quirks, mobile
 * WebViews, and non-HTTPS contexts where `crypto.subtle` is absent).
 */

const P = (1n << 255n) - 19n;
const L = (1n << 252n) + 27742317777372353535851937790883648493n;

// d = -121665 / 121666 mod p
const D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
const D2 = (2n * D) % P;

// sqrt(-1) mod p = 2^((p - 1) / 4) mod p
const SQRT_M1 = 19681161376707505956807079304988542015446066515923890162744021073123829784752n;

// RFC 8032 Section 5.1 base point B = (Bx, By)
const BX = 15112221349535400772501151409588531511454012693041857206046113283949847762202n;
const BY = 46316835694926478169428394003475163141307993866256225615783033603165251855960n;

interface ExtendedPoint {
  readonly X: bigint;
  readonly Y: bigint;
  readonly Z: bigint;
  readonly T: bigint;
}

const NEUTRAL_POINT: ExtendedPoint = { X: 0n, Y: 1n, Z: 1n, T: 0n };
const BASE_POINT: ExtendedPoint = { X: BX, Y: BY, Z: 1n, T: (BX * BY) % P };

function mod(a: bigint, m: bigint = P): bigint {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

function modPow(base: bigint, exp: bigint, m: bigint): bigint {
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) {
      result = (result * b) % m;
    }
    b = (b * b) % m;
    e >>= 1n;
  }
  return result;
}

function bytesToBigIntLE(bytes: Uint8Array): bigint {
  let out = 0n;
  for (let i = bytes.byteLength - 1; i >= 0; i--) {
    out = (out << 8n) | BigInt(bytes[i]!);
  }
  return out;
}

/**
 * RFC 8032 Section 5.1.3 point decompression.
 * Rejects non-canonical y >= p, non-square coordinates, and non-canonical negative zero (x = 0, sign = 1).
 */
function decodePoint(bytes: Uint8Array): ExtendedPoint | null {
  if (bytes.byteLength !== 32) {
    return null;
  }

  const xSign = (bytes[31]! >> 7) & 1;
  let y = 0n;
  for (let i = 31; i >= 0; i--) {
    const byte = i === 31 ? bytes[i]! & 0x7f : bytes[i]!;
    y = (y << 8n) | BigInt(byte);
  }

  if (y >= P) {
    return null;
  }

  const y2 = (y * y) % P;
  const u = mod(y2 - 1n, P);
  const v = mod(D * y2 + 1n, P);

  // Candidate root x = u * v^3 * (u * v^7)^((p - 5) / 8) mod p
  const v2 = (v * v) % P;
  const v3 = (v2 * v) % P;
  const v7 = (v3 * v3 % P * v) % P;
  const uv7 = (u * v7) % P;
  let x = (((u * v3) % P) * modPow(uv7, (P - 5n) >> 3n, P)) % P;

  const vx2 = (v * ((x * x) % P)) % P;
  if (vx2 !== u) {
    if (vx2 === mod(-u, P)) {
      x = (x * SQRT_M1) % P;
    } else {
      return null;
    }
  }

  if (x === 0n && xSign === 1) {
    return null;
  }

  if ((x & 1n) !== BigInt(xSign)) {
    x = P - x;
  }

  return { X: x, Y: y, Z: 1n, T: (x * y) % P };
}

/**
 * Complete unified point addition on twisted Edwards curve with a = -1 (RFC 8032 Section 5.1.4).
 */
function pointAdd(p1: ExtendedPoint, p2: ExtendedPoint): ExtendedPoint {
  const A = (mod(p1.Y - p1.X) * mod(p2.Y - p2.X)) % P;
  const B = (mod(p1.Y + p1.X) * mod(p2.Y + p2.X)) % P;
  const C = (((p1.T * D2) % P) * p2.T) % P;
  const Dval = (((p1.Z * 2n) % P) * p2.Z) % P;
  const E = mod(B - A);
  const F = mod(Dval - C);
  const G = mod(Dval + C);
  const H = mod(B + A);
  return {
    X: (E * F) % P,
    Y: (G * H) % P,
    Z: (F * G) % P,
    T: (E * H) % P,
  };
}

/**
 * Dedicated point doubling on twisted Edwards curve with a = -1 (RFC 8032 Section 5.1.4).
 */
function pointDouble(p1: ExtendedPoint): ExtendedPoint {
  const A = (p1.X * p1.X) % P;
  const B = (p1.Y * p1.Y) % P;
  const C = (2n * ((p1.Z * p1.Z) % P)) % P;
  const H = mod(A + B);
  const xPlusY = mod(p1.X + p1.Y);
  const E = mod(H - ((xPlusY * xPlusY) % P));
  const G = mod(A - B);
  const F = mod(C + G);
  return {
    X: (E * F) % P,
    Y: (G * H) % P,
    Z: (F * G) % P,
    T: (E * H) % P,
  };
}

function pointEqual(p1: ExtendedPoint, p2: ExtendedPoint): boolean {
  return mod(p1.X * p2.Z - p2.X * p1.Z) === 0n && mod(p1.Y * p2.Z - p2.Y * p1.Z) === 0n;
}

function isSmallOrderPoint(point: ExtendedPoint): boolean {
  const p8 = pointDouble(pointDouble(pointDouble(point)));
  return pointEqual(p8, NEUTRAL_POINT);
}

function scalarMult(point: ExtendedPoint, scalar: bigint): ExtendedPoint {
  let result = NEUTRAL_POINT;
  let addend = point;
  let k = scalar;
  while (k > 0n) {
    if ((k & 1n) === 1n) {
      result = pointAdd(result, addend);
    }
    addend = pointDouble(addend);
    k >>= 1n;
  }
  return result;
}

// ---------------------------------------------------------------------------
// RFC 6234 pure-JS SHA-512 fallback (used when WebCrypto crypto.subtle is absent)
// ---------------------------------------------------------------------------
const MASK64 = 0xffffffffffffffffn;

const SHA512_IV: readonly bigint[] = [
  0x6a09e667f3bcc908n,
  0xbb67ae8584caa73bn,
  0x3c6ef372fe94f82bn,
  0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n,
  0x9b05688c2b3e6c1fn,
  0x1f83d9abfb41bd6bn,
  0x5be0cd19137e2179n,
];

const SHA512_K: readonly bigint[] = [
  0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
  0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
  0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
  0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
  0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
  0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
  0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
  0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
  0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
  0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
  0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
  0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
  0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
  0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
  0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
  0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
  0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
  0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
  0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
  0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n,
];

function rotr64(x: bigint, n: bigint): bigint {
  return ((x >> n) | (x << (64n - n))) & MASK64;
}

/**
 * Pure-JS RFC 6234 SHA-512 implementation (zero dependencies, works without WebCrypto).
 */
export function sha512Pure(data: Uint8Array): Uint8Array<ArrayBuffer> {
  const len = data.byteLength;
  const totalLen = Math.ceil((len + 17) / 128) * 128;
  const padded = new Uint8Array(totalLen);
  padded.set(data, 0);
  padded[len] = 0x80;

  // 128-bit big-endian bit length in the final 16 bytes
  const bitLen = BigInt(len) * 8n;
  for (let i = 0; i < 16; i++) {
    padded[totalLen - 1 - i] = Number((bitLen >> BigInt(i * 8)) & 0xffn);
  }

  let h0 = SHA512_IV[0]!;
  let h1 = SHA512_IV[1]!;
  let h2 = SHA512_IV[2]!;
  let h3 = SHA512_IV[3]!;
  let h4 = SHA512_IV[4]!;
  let h5 = SHA512_IV[5]!;
  let h6 = SHA512_IV[6]!;
  let h7 = SHA512_IV[7]!;

  const W = new BigUint64Array(80);

  for (let offset = 0; offset < totalLen; offset += 128) {
    for (let t = 0; t < 16; t++) {
      const i = offset + t * 8;
      W[t] =
        (BigInt(padded[i]!) << 56n) |
        (BigInt(padded[i + 1]!) << 48n) |
        (BigInt(padded[i + 2]!) << 40n) |
        (BigInt(padded[i + 3]!) << 32n) |
        (BigInt(padded[i + 4]!) << 24n) |
        (BigInt(padded[i + 5]!) << 16n) |
        (BigInt(padded[i + 6]!) << 8n) |
        BigInt(padded[i + 7]!);
    }

    for (let t = 16; t < 80; t++) {
      const w15 = W[t - 15]!;
      const w2 = W[t - 2]!;
      const s0 = rotr64(w15, 1n) ^ rotr64(w15, 8n) ^ (w15 >> 7n);
      const s1 = rotr64(w2, 19n) ^ rotr64(w2, 61n) ^ (w2 >> 6n);
      W[t] = (W[t - 16]! + s0 + W[t - 7]! + s1) & MASK64;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let t = 0; t < 80; t++) {
      const S1 = rotr64(e, 14n) ^ rotr64(e, 18n) ^ rotr64(e, 41n);
      const ch = (e & f) ^ ((~e & MASK64) & g);
      const temp1 = (h + S1 + ch + SHA512_K[t]! + W[t]!) & MASK64;
      const S0 = rotr64(a, 28n) ^ rotr64(a, 34n) ^ rotr64(a, 39n);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) & MASK64;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) & MASK64;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) & MASK64;
    }

    h0 = (h0 + a) & MASK64;
    h1 = (h1 + b) & MASK64;
    h2 = (h2 + c) & MASK64;
    h3 = (h3 + d) & MASK64;
    h4 = (h4 + e) & MASK64;
    h5 = (h5 + f) & MASK64;
    h6 = (h6 + g) & MASK64;
    h7 = (h7 + h) & MASK64;
  }

  const out = new Uint8Array(new ArrayBuffer(64));
  const hs = [h0, h1, h2, h3, h4, h5, h6, h7];
  for (let w = 0; w < 8; w++) {
    const val = hs[w]!;
    for (let b = 0; b < 8; b++) {
      out[w * 8 + b] = Number((val >> BigInt((7 - b) * 8)) & 0xffn);
    }
  }
  return out;
}

async function sha512(data: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.subtle?.digest === 'function'
  ) {
    try {
      const digest = await globalThis.crypto.subtle.digest('SHA-512', toArrayBufferBytes(data));
      return new Uint8Array(digest);
    } catch {
      // Fall through to pure-JS RFC 6234 SHA-512
    }
  }
  return sha512Pure(data);
}

/**
 * Pure-JS RFC 8032 Ed25519 signature verification.
 *
 * Enforces:
 * - Exact 64-byte signature (`R || S`) and 32-byte public key (`A`).
 * - Canonical scalar bound `0 <= S < L`.
 * - Strict canonical RFC 8032 point decompression for both `A` and `R`.
 * - Rejection of small-order public keys (`[8]A == O`).
 * - Strict non-cofactored verification equation `[S]B == R + [k]A`, where
 *   `k = SHA-512(R || A || message) mod L`.
 */
export async function verifyEd25519Pure(
  signature: Uint8Array,
  message: Uint8Array,
  publicKey: Uint8Array,
): Promise<boolean> {
  try {
    if (signature.byteLength !== 64 || publicKey.byteLength !== 32) {
      return false;
    }

    const rBytes = signature.subarray(0, 32);
    const sBytes = signature.subarray(32, 64);

    // Canonical scalar check: S MUST be strictly less than L
    const s = bytesToBigIntLE(sBytes);
    if (s >= L) {
      return false;
    }

    const A = decodePoint(publicKey);
    if (!A || isSmallOrderPoint(A)) {
      return false;
    }

    const R = decodePoint(rBytes);
    if (!R) {
      return false;
    }

    const hDigest = await sha512(concatBytes(rBytes, publicKey, message));
    const k = bytesToBigIntLE(hDigest) % L;

    const lhs = scalarMult(BASE_POINT, s);
    const rhs = pointAdd(R, scalarMult(A, k));
    return pointEqual(lhs, rhs);
  } catch {
    return false;
  }
}
