'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { fetchBoundedText, readBoundedText } from '@wireseal/shared/bounded-fetch';
import { isValidReceiptModelMatch } from '@wireseal/shared/models';
import {
  buildInclusionProofFromTiles,
  hashLeaf,
  hashNode,
  MERKLE_HASH_BYTES,
  TILE_WIDTH,
  verifyCheckpoint,
  verifyInclusionProof,
} from '@wireseal/shared/crypto/merkle';
import { verifyEd25519Pure } from '@wireseal/shared/crypto/ed25519-verify';
import type { Ed25519PublicJwk, WiresealJwks } from '@wireseal/shared/crypto/receipt';
import type { StoredCheckpoint } from '@wireseal/shared/storage/receipt-store';
import type { WiresealReceipt, WiresealReceiptPayload } from '@wireseal/shared/headers';
import { getPublicApiBaseUrl } from './utils';
import { getPublicTransparencyOrigin } from './public-env';
import { publicSigningKeys } from './public-jwks';

const ED25519_ALGORITHM = { name: 'Ed25519' } as const;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const RECEIPT_ID_REGEX = /^rcpt_[A-Za-z0-9_-]{16,64}$/;

export const ALLOWED_RECEIPT_CORE_KEYS: ReadonlySet<string> = new Set<string>([
  'version',
  'receiptId',
  'issuedAt',
  'keyId',
  'modelRequested',
  'modelServed',
  'upstreamProvider',
  'upstreamRequestId',
  'proofTier',
  'quotaSource',
  'stream',
  'requestSha256',
  'responseSha256',
  'promptTokens',
  'completionTokens',
  'ttftMs',
  'latencyMs',
  'upstreamOrigin',
  'upstreamModelRequested',
  'upstreamModelReturned',
  'silentSwapDetected',
  'toolCallSafety',
  'zdrEnforced',
  'privacyPolicy',
  'failoverCount',
  'failoverReason',
  'attemptedProviders',
  'routeTier',
  'routeReason',
  'comboSlug',
  'neverStopActive',
]);

const ALLOWED_ROUTE_TIERS = new Set(['trivial', 'standard', 'frontier']);

const ALLOWED_PROOF_TIERS = new Set(['T1-Audited', 'T2-Proven', 'T3-Attested']);
export const ALLOWED_QUOTA_SOURCES: ReadonlySet<string> = new Set([
  'sandbox',
  'byok',
  'oauth-openrouter',
  'oauth-bazaarlink',
  'oauth-orcarouter',
  'oauth-kilo',
  'oauth-cloudflare',
  'oauth-kado',
  'oauth-pollinations',
  'zero-signup-cloud',
  'playground-byok',
]);
const ALLOWED_TOOL_SAFETY = new Set([
  'no-tools',
  'schema-valid',
  'malformed-json',
  'blocked-undeclared',
]);
export const ALLOWED_PRIVACY_POLICIES: ReadonlySet<string> = new Set([
  'zdr',
  'upstream-logs-no-train',
  'upstream-trains',
]);

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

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

function utf8ToBytes(str: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(str);
  const out = new Uint8Array(new ArrayBuffer(encoded.byteLength));
  out.set(encoded);
  return out;
}

async function importPublicKeyFromJwk(jwk: Ed25519PublicJwk): Promise<CryptoKey> {
  if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || !jwk.x) {
    throw new Error('Invalid Ed25519 public JWK');
  }
  return globalThis.crypto.subtle.importKey(
    'jwk',
    {
      kty: jwk.kty,
      crv: jwk.crv,
      x: jwk.x,
      ext: true,
    },
    ED25519_ALGORITHM,
    true,
    ['verify'],
  );
}

/**
 * Verifies an Ed25519 signature against a public JWK with 3-tier browser resilience:
 * 1. Native WebCrypto `importKey('jwk', ...)` + `subtle.verify(...)`
 * 2. Native WebCrypto `importKey('raw', ...)` + `subtle.verify(...)` (Safari/WebKit JWK quirk)
 * 3. Pure-JS RFC 8032 `verifyEd25519Pure(...)` (Chrome/Edge <137, Brave, Arc, Opera, older Firefox, WebViews, non-HTTPS)
 */
async function verifyEd25519WithJwk(
  signatureBytes: Uint8Array<ArrayBuffer>,
  messageBytes: Uint8Array<ArrayBuffer>,
  jwk: Ed25519PublicJwk,
): Promise<{ valid: boolean; ed25519Ms: number; engine: 'WebCrypto' | 'JS' } | null> {
  if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || !jwk.x) {
    return null;
  }
  let rawPublicKey: Uint8Array<ArrayBuffer>;
  try {
    rawPublicKey = base64UrlToBytes(jwk.x);
  } catch {
    return null;
  }
  if (rawPublicKey.byteLength !== 32) {
    return null;
  }

  const subtle = typeof globalThis.crypto !== 'undefined' ? globalThis.crypto.subtle : undefined;
  if (subtle && typeof subtle.importKey === 'function' && typeof subtle.verify === 'function') {
    let publicKey: CryptoKey | null = null;
    try {
      publicKey = await importPublicKeyFromJwk(jwk);
    } catch {
      try {
        publicKey = await subtle.importKey(
          'raw',
          rawPublicKey,
          ED25519_ALGORITHM,
          false,
          ['verify'],
        );
      } catch {
        publicKey = null;
      }
    }

    if (publicKey) {
      try {
        const start = performance.now();
        const valid = await subtle.verify(
          ED25519_ALGORITHM,
          publicKey,
          signatureBytes,
          messageBytes,
        );
        return { valid, ed25519Ms: performance.now() - start, engine: 'WebCrypto' };
      } catch {
        // Fall through to pure-JS RFC 8032 verification
      }
    }
  }

  const start = performance.now();
  const valid = await verifyEd25519Pure(signatureBytes, messageBytes, rawPublicKey);
  return { valid, ed25519Ms: performance.now() - start, engine: 'JS' };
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
 * Pure zero-Zod strict validator mirroring `WiresealReceiptPayloadSchema.strict()`
 * so browser verification never ships `zod` in client chunks while preserving
 * strict rejection of plaintext prompt/response fields.
 */
function isValidReceiptCorePayload(raw: unknown): raw is WiresealReceiptPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;

  for (const key of Object.keys(obj)) {
    if (!ALLOWED_RECEIPT_CORE_KEYS.has(key)) {
      return false;
    }
  }

  if (obj.version !== '1') return false;
  if (typeof obj.receiptId !== 'string' || !RECEIPT_ID_REGEX.test(obj.receiptId)) return false;
  if (typeof obj.issuedAt !== 'string' || Number.isNaN(Date.parse(obj.issuedAt))) return false;
  if (typeof obj.keyId !== 'string' || obj.keyId.length < 1 || obj.keyId.length > 128) return false;
  if (
    typeof obj.modelRequested !== 'string' ||
    obj.modelRequested.length < 1 ||
    obj.modelRequested.length > 512
  ) {
    return false;
  }
  if (
    typeof obj.modelServed !== 'string' ||
    obj.modelServed.length < 1 ||
    obj.modelServed.length > 200
  ) {
    return false;
  }
  if (
    typeof obj.upstreamProvider !== 'string' ||
    obj.upstreamProvider.length < 1 ||
    obj.upstreamProvider.length > 100
  ) {
    return false;
  }
  if (
    obj.upstreamRequestId !== null &&
    (typeof obj.upstreamRequestId !== 'string' ||
      obj.upstreamRequestId.length < 1 ||
      obj.upstreamRequestId.length > 256)
  ) {
    return false;
  }
  if (typeof obj.proofTier !== 'string' || !ALLOWED_PROOF_TIERS.has(obj.proofTier)) return false;
  if (typeof obj.quotaSource !== 'string' || !ALLOWED_QUOTA_SOURCES.has(obj.quotaSource)) {
    return false;
  }
  if (typeof obj.stream !== 'boolean') return false;
  if (typeof obj.requestSha256 !== 'string' || !SHA256_HEX_REGEX.test(obj.requestSha256)) {
    return false;
  }
  if (typeof obj.responseSha256 !== 'string' || !SHA256_HEX_REGEX.test(obj.responseSha256)) {
    return false;
  }
  if (
    obj.promptTokens !== null &&
    (typeof obj.promptTokens !== 'number' || !Number.isInteger(obj.promptTokens) || obj.promptTokens < 0)
  ) {
    return false;
  }
  if (
    obj.completionTokens !== null &&
    (typeof obj.completionTokens !== 'number' ||
      !Number.isInteger(obj.completionTokens) ||
      obj.completionTokens < 0)
  ) {
    return false;
  }
  if (
    obj.ttftMs !== null &&
    (typeof obj.ttftMs !== 'number' || !Number.isFinite(obj.ttftMs) || obj.ttftMs < 0)
  ) {
    return false;
  }
  if (
    obj.latencyMs !== null &&
    (typeof obj.latencyMs !== 'number' || !Number.isFinite(obj.latencyMs) || obj.latencyMs < 0)
  ) {
    return false;
  }
  if (obj.upstreamOrigin !== undefined) {
    if (typeof obj.upstreamOrigin !== 'string' || obj.upstreamOrigin.length > 256) {
      return false;
    }
    try {
      new URL(obj.upstreamOrigin);
    } catch {
      return false;
    }
  }
  if (
    obj.upstreamModelRequested !== undefined &&
    (typeof obj.upstreamModelRequested !== 'string' ||
      obj.upstreamModelRequested.length < 1 ||
      obj.upstreamModelRequested.length > 200)
  ) {
    return false;
  }
  if (
    obj.upstreamModelReturned !== undefined &&
    (typeof obj.upstreamModelReturned !== 'string' ||
      obj.upstreamModelReturned.length < 1 ||
      obj.upstreamModelReturned.length > 200)
  ) {
    return false;
  }
  if (obj.silentSwapDetected !== undefined && typeof obj.silentSwapDetected !== 'boolean') {
    return false;
  }
  if (
    obj.toolCallSafety !== undefined &&
    (typeof obj.toolCallSafety !== 'string' || !ALLOWED_TOOL_SAFETY.has(obj.toolCallSafety))
  ) {
    return false;
  }
  if (obj.zdrEnforced !== undefined && typeof obj.zdrEnforced !== 'boolean') return false;
  if (
    obj.privacyPolicy !== undefined &&
    (typeof obj.privacyPolicy !== 'string' || !ALLOWED_PRIVACY_POLICIES.has(obj.privacyPolicy))
  ) {
    return false;
  }
  if (
    obj.failoverCount !== undefined &&
    (typeof obj.failoverCount !== 'number' ||
      !Number.isInteger(obj.failoverCount) ||
      obj.failoverCount < 0)
  ) {
    return false;
  }
  if (
    obj.failoverReason !== undefined &&
    (typeof obj.failoverReason !== 'string' ||
      obj.failoverReason.length < 1 ||
      obj.failoverReason.length > 200)
  ) {
    return false;
  }
  if (
    obj.attemptedProviders !== undefined &&
    (!Array.isArray(obj.attemptedProviders) ||
      !obj.attemptedProviders.every((p) => typeof p === 'string' && p.length >= 1 && p.length <= 100))
  ) {
    return false;
  }
  if (
    obj.routeTier !== undefined &&
    (typeof obj.routeTier !== 'string' || !ALLOWED_ROUTE_TIERS.has(obj.routeTier))
  ) {
    return false;
  }
  if (
    obj.routeReason !== undefined &&
    (typeof obj.routeReason !== 'string' || obj.routeReason.length < 1 || obj.routeReason.length > 200)
  ) {
    return false;
  }
  if (
    obj.comboSlug !== undefined &&
    (typeof obj.comboSlug !== 'string' || obj.comboSlug.length < 1 || obj.comboSlug.length > 64)
  ) {
    return false;
  }
  if (obj.neverStopActive !== undefined && typeof obj.neverStopActive !== 'boolean') {
    return false;
  }

  return true;
}

function canonicalReceiptPayload(payload: WiresealReceiptPayload): string {
  if (!isValidReceiptCorePayload(payload)) {
    throw new Error('Receipt payload failed strict schema validation.');
  }
  return JSON.stringify(canonicalizeValue(payload));
}

export type BrowserVerifyResult = {
  /** Time inside the signature operation only. Excludes key lookup and import. */
  readonly ed25519Ms?: number;
  readonly engine?: 'WebCrypto' | 'JS';
} & (
  | {
      readonly ok: true;
      readonly signatureValid: true;
      readonly modelMatched: true;
      readonly durationMs: number;
      readonly kid: string;
    }
  | {
      readonly ok: false;
      readonly code: 'invalidReceipt' | 'missingJwk' | 'silentSwap' | 'mismatch' | 'invalidSignature';
      readonly reason: string;
      readonly signatureValid: boolean;
      readonly modelMatched: boolean;
      readonly durationMs?: number;
      readonly kid?: string;
    }
);

export type BrowserMerkleVerifyResult =
  | {
      readonly status: 'verified';
      readonly leafHashB64: string;
      readonly merkleIndex: number;
      readonly treeSize: number;
      readonly rootHashB64: string;
      readonly proofDepth: number;
      readonly path: Awaited<ReturnType<typeof traceMerklePath>>;
      readonly checkpointOrigin: string;
      readonly durationMs: number;
    }
  | {
      readonly status: 'uncompacted';
      readonly leafHashB64: string;
      readonly reason: string;
    }
  | {
      readonly status: 'pending';
      readonly rootHashB64: string;
      readonly leafHashB64: string;
      readonly merkleIndex: number;
      readonly treeSize: number;
      readonly reason: string;
    }
  | {
      readonly status: 'failed';
      readonly code: 'checkpointUnavailable' | 'missingJwk' | 'checkpointFailed' | 'merkleFailed';
      readonly leafHashB64: string;
      readonly reason: string;
    };

export interface LiveVerifyApiResponse {
  readonly ok?: boolean;
  readonly mode?: 'service-binding' | 'internal-http';
  readonly passed: boolean;
  readonly nonce: string;
  readonly checkedAt?: string;
  readonly durationMs?: number;
  readonly selectedProvider?: string;
  readonly zdrEnforced?: boolean;
  readonly receipt?: WiresealReceipt;
  readonly merkleCheckpoint?: StoredCheckpoint;
  readonly merkleProof?: {
    readonly index: number;
    readonly treeSize: number;
    readonly leafHashHex: string;
    readonly rootHashBase64: string;
    readonly hashesBase64: readonly string[];
    readonly checkpointNote: string;
    readonly origin: string;
  };
  readonly publicJwk?: Ed25519PublicJwk;
  readonly probeTrack?: 'track-a-logprob' | 'track-b-behavioral';
  readonly telemetry?: {
    readonly upstreamOrigin?: string;
    readonly upstreamModelRequested?: string;
    readonly upstreamModelReturned?: string;
    readonly silentSwapDetected?: boolean;
    readonly toolCallSafety?: string;
    readonly jsDivergence?: number | null;
    readonly logprobDrift?: number | null;
    readonly latencyMs?: number;
    readonly ttftMs?: number | null;
    readonly tokensPerSec?: number | null;
    readonly responsePreview?: string;
  } | null;
  readonly outputPreview?: string;
  readonly cliCommand?: string;
  readonly code?: string;
  readonly supportedProviders?: readonly string[];
  readonly error?: string;
}

export function createClientNonce(): string {
  const bytes = new Uint8Array(6);
  if (typeof globalThis.crypto !== 'undefined') {
    globalThis.crypto.getRandomValues(bytes);
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `wsl_nonce_${hex}`;
}

const CLIENT_JWKS_CACHE_TTL_MS = 5 * 60_000;
let cachedClientJwks: { readonly keys: readonly Ed25519PublicJwk[]; readonly fetchedAt: number } | null = null;
let inFlightClientJwks: Promise<readonly Ed25519PublicJwk[]> | null = null;

/** @internal */
export function resetClientJwksCacheForTests(): void {
  cachedClientJwks = null;
  inFlightClientJwks = null;
}

async function fetchClientJwksMemoized(forceRefresh = false): Promise<readonly Ed25519PublicJwk[]> {
  const now = Date.now();
  if (!forceRefresh && cachedClientJwks && now - cachedClientJwks.fetchedAt < CLIENT_JWKS_CACHE_TTL_MS) {
    return cachedClientJwks.keys;
  }
  if (inFlightClientJwks) {
    return inFlightClientJwks;
  }
  if (forceRefresh) {
    cachedClientJwks = null;
  }
  const promise = fetchBoundedText(fetch, '/api/jwks',
    forceRefresh ? { cache: 'no-store', headers: { 'cache-control': 'no-cache' } } : {},
    { timeoutMs: 4_000, maxBytes: 256 * 1024 })
    .then(({ response, rawResponseBody }) => {
      if (!response.ok) return [] as readonly Ed25519PublicJwk[];
      const { keys } = publicSigningKeys(JSON.parse(rawResponseBody));
      if (keys.length > 0) {
        cachedClientJwks = { keys, fetchedAt: Date.now() };
      }
      return keys;
    })
    .catch((): readonly Ed25519PublicJwk[] => [])
    .finally(() => {
      if (inFlightClientJwks === promise) {
        inFlightClientJwks = null;
      }
    });
  inFlightClientJwks = promise;
  return promise;
}

function dedupeAndOrderJwks(
  rawCandidates: readonly Ed25519PublicJwk[],
  preferredKid?: string,
): Ed25519PublicJwk[] {
  const seenX = new Set<string>();
  const matchingKid: Ed25519PublicJwk[] = [];
  const otherKid: Ed25519PublicJwk[] = [];
  for (const candidate of rawCandidates) {
    if (preferredKid && candidate.kid === preferredKid) {
      matchingKid.push(candidate);
    } else {
      otherKid.push(candidate);
    }
  }
  return [...matchingKid, ...otherKid].filter(({ x }) => {
    if (seenX.has(x)) return false;
    seenX.add(x);
    return true;
  });
}

async function resolveCandidatePublicJwks(
  hydratedJwks: WiresealJwks,
  preferredKid?: string,
  preferredJwk?: Ed25519PublicJwk,
): Promise<Ed25519PublicJwk[]> {
  const hydrated = publicSigningKeys(hydratedJwks).keys;
  const preferred = publicSigningKeys({ keys: [preferredJwk] }).keys;
  let fetchedKeys = await fetchClientJwksMemoized(false);

  let ordered = dedupeAndOrderJwks(
    [...preferred, ...fetchedKeys, ...hydrated],
    preferredKid,
  );

  // A cold browser can still receive a stale edge response during rotation.
  const missingPreferredKid =
    Boolean(preferredKid) && !ordered.some((candidate) => candidate.kid === preferredKid);
  if (missingPreferredKid) {
    fetchedKeys = await fetchClientJwksMemoized(true);
    ordered = dedupeAndOrderJwks(
      [...preferred, ...fetchedKeys, ...hydrated],
      preferredKid,
    );
  }

  return ordered;
}

/**
 * Performs real local browser Ed25519 signature verification (WebCrypto with automatic
 * pure-JS RFC 8032 fallback) against runtime `/api/jwks`, optional inline publicJwk,
 * and SSR hydrated JWKS fallback.
 * Uses OmniRoute-aware `isValidReceiptModelMatch` from `@wireseal/shared/models`.
 */
export async function verifyReceiptInBrowser(
  receiptToVerify: WiresealReceipt,
  hydratedJwks: WiresealJwks,
  preferredJwk?: Ed25519PublicJwk,
): Promise<BrowserVerifyResult> {
  const started = performance.now();
  try {
    if (!receiptToVerify || typeof receiptToVerify !== 'object' || Array.isArray(receiptToVerify)) {
      return {
        ok: false,
        code: 'invalidReceipt',
        reason: 'Receipt payload failed schema validation.',
        signatureValid: false,
        modelMatched: false,
      };
    }
    if (typeof receiptToVerify.signature !== 'string' || receiptToVerify.signature.length === 0) {
      return {
        ok: false,
        code: 'invalidReceipt',
        reason: 'Receipt payload failed schema validation (missing Ed25519 signature).',
        signatureValid: false,
        modelMatched: false,
      };
    }

    const { signature, merkleIndex: _merkleIndex, merkleRoot: _merkleRoot, ...corePayload } =
      receiptToVerify;
    if (!isValidReceiptCorePayload(corePayload)) {
      return {
        ok: false,
        code: 'invalidReceipt',
        reason: 'Receipt payload failed schema validation.',
        signatureValid: false,
        modelMatched: false,
      };
    }

    let signatureBytes: Uint8Array<ArrayBuffer>;
    try {
      signatureBytes = base64UrlToBytes(signature);
    } catch {
      return {
        ok: false,
        code: 'invalidReceipt',
        reason: 'Receipt payload failed schema validation (invalid base64url signature).',
        signatureValid: false,
        modelMatched: false,
      };
    }
    if (signatureBytes.byteLength !== 64) {
      return {
        ok: false,
        code: 'invalidReceipt',
        reason: 'Receipt payload failed schema validation (signature must be 64 bytes).',
        signatureValid: false,
        modelMatched: false,
      };
    }

    const messageBytes = utf8ToBytes(canonicalReceiptPayload(corePayload));

    const candidates = await resolveCandidatePublicJwks(
      hydratedJwks,
      receiptToVerify.keyId,
      preferredJwk,
    );
    if (candidates.length === 0) {
      return {
        ok: false,
        code: 'missingJwk',
        kid: receiptToVerify.keyId,
        reason: `No public Ed25519 JWK found for kid "${receiptToVerify.keyId}".`,
        signatureValid: false,
        modelMatched: isValidReceiptModelMatch(receiptToVerify).ok,
      };
    }

    let verifiedJwk: Ed25519PublicJwk | undefined;
    let timing: Pick<BrowserVerifyResult, 'ed25519Ms' | 'engine'> = {};
    for (const candidate of candidates) {
      try {
        const result = await verifyEd25519WithJwk(signatureBytes, messageBytes, candidate);
        if (!result) continue;
        timing = { ed25519Ms: result.ed25519Ms, engine: result.engine };
        if (result.valid) {
          verifiedJwk = candidate;
          break;
        }
      } catch {
        // Try next candidate JWK
      }
    }

    const durationMs = Math.max(0.1, Number((performance.now() - started).toFixed(1)));
    const modelCheck = isValidReceiptModelMatch(receiptToVerify);

    if (verifiedJwk && modelCheck.ok) {
      return {
        ok: true,
        signatureValid: true,
        modelMatched: true,
        durationMs,
        ...timing,
        kid: verifiedJwk.kid,
      };
    }
    if (verifiedJwk && receiptToVerify.silentSwapDetected) {
      return {
        ok: false,
        code: 'silentSwap',
        signatureValid: true,
        modelMatched: false,
        durationMs,
        ...timing,
        kid: verifiedJwk.kid,
        reason: `Signed incident receipt: upstream silent swap detected (requested ${receiptToVerify.upstreamModelRequested ?? receiptToVerify.modelRequested}, returned ${receiptToVerify.upstreamModelReturned ?? receiptToVerify.modelServed}).`,
      };
    }
    if (verifiedJwk && !modelCheck.ok) {
      return {
        ok: false,
        code: 'mismatch',
        signatureValid: true,
        modelMatched: false,
        durationMs,
        ...timing,
        kid: verifiedJwk.kid,
        reason:
          modelCheck.reason ??
          `Model mismatch: requested ${receiptToVerify.modelRequested}, served ${receiptToVerify.modelServed}.`,
      };
    }
    if (!modelCheck.ok) {
      return {
        ok: false,
        ...timing,
        kid: receiptToVerify.keyId,
        code: 'mismatch',
        signatureValid: false,
        modelMatched: false,
        reason:
          modelCheck.reason ??
          `Model mismatch: requested ${receiptToVerify.modelRequested}, served ${receiptToVerify.modelServed}.`,
      };
    }
    return {
      ok: false,
      ...timing,
      kid: receiptToVerify.keyId,
      code: 'invalidSignature',
      signatureValid: false,
      modelMatched: true,
      reason: 'Ed25519 signature verification failed (payload or key mismatch).',
    };
  } catch (err) {
    return {
      ok: false,
      code: 'invalidSignature',
      signatureValid: false,
      modelMatched: false,
      reason: err instanceof Error ? err.message : 'Browser Ed25519 verification failed.',
    };
  }
}

/**
 * Performs TRUE browser WebCrypto RFC 6962 / C2SP Merkle tile inclusion verification:
 * 1. Computes canonical SHA-256(0x00 || canonicalReceiptPayload(core)) leaf hash.
 * 2. Fetches the signed C2SP checkpoint from Gateway `GET /v1/transparency/checkpoint`.
 * 3. Verifies the Ed25519 signed-note checkpoint signature locally via WebCrypto.
 * 4. Fetches O(log N) C2SP tlog-tiles via `buildInclusionProofFromTiles` against
 *    Gateway `GET /v1/transparency/<tilePath>`.
 * 5. Verifies the RFC 6962 inclusion proof cryptographically via `verifyInclusionProof`.
 *
 * NEVER short-circuits on `merkleIndex !== null`.
 */
function base64ToBytes(input: string): Uint8Array<ArrayBuffer> {
  const binary = atob(input.trim());
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

/** Match the exact non-streaming request and response before showing a verified result. */
export async function verifyGatewayExchangeInBrowser(
  receipt: WiresealReceipt,
  jwks: WiresealJwks,
  exchange: {
    readonly receiptId: string;
    readonly signature: string | null;
    readonly modelRequested: string;
    readonly modelRequestedHeader?: string | null;
    readonly modelServed?: string | null;
    readonly upstreamProvider?: string | null;
    readonly requireZdr: boolean;
  } & (
    | { readonly requestBody: string; readonly responseBody: string }
    | { readonly requestSha256: string; readonly responseSha256: string }
  ),
) {
  const check = await verifyReceiptInBrowser(receipt, jwks);
  if (!check.ok) return check;
  if (receipt.receiptId !== exchange.receiptId || receipt.stream ||
      receipt.modelRequested !== exchange.modelRequested ||
      (exchange.modelRequestedHeader != null && receipt.modelRequested !== exchange.modelRequestedHeader) ||
      (exchange.modelServed != null && receipt.modelServed !== exchange.modelServed) ||
      (exchange.upstreamProvider != null && receipt.upstreamProvider !== exchange.upstreamProvider) ||
      (exchange.signature !== null && receipt.signature !== exchange.signature)) {
    return { ok: false as const, code: 'receiptMismatch' as const };
  }
  if (exchange.requireZdr && (!receipt.zdrEnforced || receipt.privacyPolicy !== 'zdr')) {
    return { ok: false as const, code: 'missingZdr' as const };
  }
  const digest = async (text: string) =>
    bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8ToBytes(text))));
  const [request, response] = 'requestBody' in exchange
    ? await Promise.all([digest(exchange.requestBody), digest(exchange.responseBody)])
    : [exchange.requestSha256, exchange.responseSha256];
  if (receipt.requestSha256 !== request || receipt.responseSha256 !== response) {
    return { ok: false as const, code: 'receiptMismatch' as const };
  }
  return check;
}

// Only trace paths accepted by the shared RFC 6962 verifier. On an uneven
// right edge, an unpaired node advances a level without consuming a sibling.
export async function traceMerklePath(
  leaf: Uint8Array,
  index: number,
  treeSize: number,
  proof: readonly Uint8Array[],
) {
  let hash = leaf;
  let position = index;
  let last = treeSize - 1;
  let level = 0;
  const steps = [];
  for (const sibling of proof) {
    while (position > 0 && position === last && position % 2 === 0) {
      position /= 2;
      last /= 2;
      level++;
    }
    const left = position % 2 === 1;
    hash = left ? await hashNode(sibling, hash) : await hashNode(hash, sibling);
    steps.push({
      level,
      side: left ? 'L' : 'R',
      sibling: bytesToBase64(sibling),
      parent: bytesToBase64(hash),
    });
    position = Math.floor(position / 2);
    last = Math.floor(last / 2);
    level++;
  }
  return { steps, computedRoot: bytesToBase64(hash) };
}

export async function verifyReceiptProofInBrowser(
  receipt: WiresealReceipt,
  jwks: WiresealJwks,
  apiBaseUrl: string,
  signal?: AbortSignal,
) {
  const [signature, merkle] = await Promise.all([
    verifyReceiptInBrowser(receipt, jwks),
    verifyReceiptMerkleInclusionInBrowser(receipt, jwks, undefined, apiBaseUrl, undefined, signal),
  ]);
  return { signature, merkle };
}

export type BrowserProof = Awaited<ReturnType<typeof verifyReceiptProofInBrowser>>;

export async function verifyReceiptMerkleInclusionInBrowser(
  receiptToVerify: WiresealReceipt,
  hydratedJwks: WiresealJwks,
  preferredJwk?: Ed25519PublicJwk,
  apiBaseUrlOverride?: string,
  supplied?: {
    readonly merkleProof?: LiveVerifyApiResponse['merkleProof'];
    readonly merkleCheckpoint?: StoredCheckpoint;
  },
  signal?: AbortSignal,
): Promise<BrowserMerkleVerifyResult> {
  const started = performance.now();
  const { signature: _sig, merkleIndex, merkleRoot: _root, ...core } = receiptToVerify;
  let leafHashB64 = '';
  let transport: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => transport?.abort();

  try {
    const leafHash = await hashLeaf(canonicalReceiptPayload(core));
    leafHashB64 = bytesToBase64(leafHash);
    const leafHashHex = bytesToHex(leafHash);

    const candidates = await resolveCandidatePublicJwks(
      hydratedJwks,
      receiptToVerify.keyId,
      preferredJwk,
    );

    // 1. Verify inline supplied signed checkpoint + inclusion proof first (avoids false failure
    //    when the public /v1/transparency/checkpoint edge cache lags behind a freshly minted proof).
    const origin = getPublicTransparencyOrigin();
    // A checkpoint can rotate to a newer signer while the receipt's key is still cached.
    // The note only hints when to refresh. Always verify against the trusted key set.
    let canRefresh = candidates.some(key => key.kid === receiptToVerify.keyId);
    async function checkCheckpoint(note: string) {
      async function tryKeys(keys: readonly Ed25519PublicJwk[]) {
        for (const key of keys) {
          const result = await verifyCheckpoint(note, key, origin);
          if (result.valid) return result;
        }
      }
      const verified = await tryKeys(candidates);
      if (verified || !canRefresh || !note.startsWith(origin + '\n')) return verified;
      const signer = /\n\n— (\S+) /.exec(note)?.[1];
      if (!signer || candidates.some(key => key.kid === signer)) return;
      canRefresh = false;
      signal?.throwIfAborted();
      transport?.signal.throwIfAborted();
      const fresh = await fetchClientJwksMemoized(true);
      signal?.throwIfAborted();
      transport?.signal.throwIfAborted();
      const known = new Set(candidates.map(key => key.x));
      const added = dedupeAndOrderJwks(fresh, signer).filter(key => !known.has(key.x));
      candidates.push(...added);
      return tryKeys(added);
    }
    const suppliedProof = supplied?.merkleProof;
    if (suppliedProof?.checkpointNote && candidates.length > 0) {
      const verifiedSuppliedCp = await checkCheckpoint(suppliedProof.checkpointNote);
      if (
        verifiedSuppliedCp &&
        verifiedSuppliedCp.treeSize !== undefined &&
        suppliedProof.treeSize === verifiedSuppliedCp.treeSize &&
        (!suppliedProof.origin || suppliedProof.origin === verifiedSuppliedCp.origin) &&
        verifiedSuppliedCp.rootHash &&
        verifiedSuppliedCp.origin &&
        (!suppliedProof.leafHashHex ||
          suppliedProof.leafHashHex.toLowerCase() === leafHashHex.toLowerCase()) &&
        suppliedProof.index >= 0 &&
        suppliedProof.index < verifiedSuppliedCp.treeSize &&
        (merkleIndex === null || merkleIndex === undefined || merkleIndex === suppliedProof.index)
      ) {
        const proofBytes = suppliedProof.hashesBase64.map((h) => base64ToBytes(h));
        const suppliedRootBytes = suppliedProof.rootHashBase64
          ? base64ToBytes(suppliedProof.rootHashBase64)
          : verifiedSuppliedCp.rootHash;
        const cpRootB64 = bytesToBase64(verifiedSuppliedCp.rootHash);
        const matchesCheckpointRoot = bytesToBase64(suppliedRootBytes) === cpRootB64;

        if (matchesCheckpointRoot) {
          const included = await verifyInclusionProof(
            leafHash,
            suppliedProof.index,
            verifiedSuppliedCp.treeSize,
            proofBytes,
            verifiedSuppliedCp.rootHash,
          );
          if (included) {
            const durationMs = Math.max(0.1, Number((performance.now() - started).toFixed(1)));
            return {
              status: 'verified',
              leafHashB64,
              merkleIndex: suppliedProof.index,
              treeSize: verifiedSuppliedCp.treeSize,
              rootHashB64: cpRootB64,
              proofDepth: proofBytes.length,
              path: await traceMerklePath(
                leafHash,
                suppliedProof.index,
                verifiedSuppliedCp.treeSize,
                proofBytes,
              ),
              checkpointOrigin: verifiedSuppliedCp.origin,
              durationMs,
            };
          }
        }
      }
    }

    if (typeof merkleIndex !== 'number' || !Number.isInteger(merkleIndex) || merkleIndex < 0) {
      return {
        status: 'uncompacted',
        leafHashB64,
        reason: 'Receipt is not yet compacted into the C2SP Merkle tree (batch compaction runs every 15m).',
      };
    }

    const apiBase = (apiBaseUrlOverride || getPublicApiBaseUrl()).replace(/\/+$/, '');
    // Bound the entire checkpoint + tile read, independent of the shared JWKS request.
    signal?.throwIfAborted();
    transport = new AbortController();
    const proofSignal = transport.signal;
    signal?.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(cancel, 8_000);
    const checkpointRes = await fetch(`${apiBase}/v1/transparency/checkpoint`, {
      method: 'GET',
      redirect: 'manual',
      signal: proofSignal,
      headers: { Accept: 'text/plain' },
    });
    if (!checkpointRes.ok) {
      void checkpointRes.body?.cancel().catch(() => undefined);
      return {
        status: 'failed',
        leafHashB64,
        code: 'checkpointUnavailable',
        reason: `Transparency checkpoint unavailable (HTTP ${checkpointRes.status}).`,
      };
    }

    const { rawResponseBody: checkpointNote } = await readBoundedText(checkpointRes, {
      maxBytes: 64 * 1024, signal: proofSignal,
    });

    if (candidates.length === 0) {
      return {
        status: 'failed',
        leafHashB64,
        code: 'missingJwk',
        reason: 'No public Ed25519 JWK available to verify C2SP checkpoint signature.',
      };
    }

    const verifiedCp = await checkCheckpoint(checkpointNote);
    if (
      !verifiedCp ||
      verifiedCp.treeSize === undefined ||
      !verifiedCp.rootHash ||
      !verifiedCp.origin
    ) {
      return {
        status: 'failed',
        leafHashB64,
        code: 'checkpointFailed',
        reason: 'Signed C2SP checkpoint Ed25519 signature verification failed.',
      };
    }

    if (merkleIndex >= verifiedCp.treeSize) {
      return {
        status: 'pending',
        rootHashB64: bytesToBase64(verifiedCp.rootHash),
        leafHashB64,
        merkleIndex,
        treeSize: verifiedCp.treeSize,
        reason: `Receipt merkleIndex #${merkleIndex} is ahead of the cached public checkpoint (tree size ${verifiedCp.treeSize}). Checkpoint propagation can lag up to 30s — retry shortly.`,
      };
    }

    const tileFetcher = async (tilePath: string): Promise<Uint8Array | null> => {
      const tileRes = await fetch(`${apiBase}/v1/transparency/${tilePath}`, {
        method: 'GET',
        redirect: 'manual',
        signal: proofSignal,
      });
      if (!tileRes.ok || !tileRes.body) {
        void tileRes.body?.cancel().catch(() => undefined);
        if (tileRes.status === 404) return null;
        throw new Error(`Tile fetch failed (${tilePath}: HTTP ${tileRes.status})`);
      }
      let remaining = TILE_WIDTH * MERKLE_HASH_BYTES;
      const bounded = tileRes.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          remaining -= chunk.byteLength;
          if (remaining < 0) throw new RangeError('C2SP tile exceeded the byte limit.');
          controller.enqueue(chunk);
        },
      }), { signal: proofSignal });
      return new Uint8Array(await new Response(bounded).arrayBuffer());
    };

    const proof = await buildInclusionProofFromTiles(
      merkleIndex,
      verifiedCp.treeSize,
      tileFetcher,
    );
    const included = await verifyInclusionProof(
      leafHash,
      merkleIndex,
      verifiedCp.treeSize,
      proof,
      verifiedCp.rootHash,
    );

    if (!included) {
      return {
        status: 'failed',
        leafHashB64,
        code: 'merkleFailed',
        reason: `RFC 6962 tile inclusion proof failed for leaf #${merkleIndex} against root hash.`,
      };
    }

    const durationMs = Math.max(0.1, Number((performance.now() - started).toFixed(1)));
    return {
      status: 'verified',
      leafHashB64,
      merkleIndex,
      treeSize: verifiedCp.treeSize,
      rootHashB64: bytesToBase64(verifiedCp.rootHash),
      proofDepth: proof.length,
      path: await traceMerklePath(leafHash, merkleIndex, verifiedCp.treeSize, proof),
      checkpointOrigin: verifiedCp.origin,
      durationMs,
    };
  } catch (err) {
    return {
      status: 'failed',
      leafHashB64,
      code: 'merkleFailed',
      reason:
        err instanceof Error
          ? err.message
          : 'Unable to verify RFC 6962 C2SP tile inclusion proof in browser.',
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    cancel(); // Also stop concurrent tile requests when another tile failed.
  }
}
