'use client';

import {
  buildInclusionProofFromTiles,
  bytesToBase64,
  canonicalReceiptPayload,
  hashLeaf,
  importPublicKeyFromJwk,
  resolveModelOrAlias,
  verifyCheckpoint,
  verifyInclusionProof,
  verifyReceipt,
  type Ed25519PublicJwk,
  type StoredCheckpoint,
  type WiresealJwks,
  type WiresealReceipt,
} from '@wireseal/shared';
import { getPublicApiBaseUrl } from './utils';

export type BrowserVerifyResult =
  | { readonly ok: true; readonly durationMs: number; readonly kid: string }
  | { readonly ok: false; readonly reason: string };

export type BrowserMerkleVerifyResult =
  | {
      readonly status: 'verified';
      readonly leafHashB64: string;
      readonly merkleIndex: number;
      readonly treeSize: number;
      readonly rootHashB64: string;
      readonly proofDepth: number;
      readonly checkpointOrigin: string;
      readonly durationMs: number;
    }
  | {
      readonly status: 'uncompacted';
      readonly leafHashB64: string;
      readonly reason: string;
    }
  | {
      readonly status: 'failed';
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

async function resolveCandidatePublicJwks(
  hydratedJwks: WiresealJwks,
  preferredKid?: string,
  preferredJwk?: Ed25519PublicJwk,
): Promise<Ed25519PublicJwk[]> {
  let fetchedKeys: readonly Ed25519PublicJwk[] = [];
  try {
    const res = await fetch('/api/jwks');
    if (res.ok) {
      const fetched = (await res.json()) as WiresealJwks;
      if (Array.isArray(fetched?.keys)) {
        fetchedKeys = fetched.keys;
      }
    }
  } catch {
    // Fall back to hydrated directory JWKS
  }

  const rawCandidates: Ed25519PublicJwk[] = [
    ...(preferredJwk ? [preferredJwk] : []),
    ...fetchedKeys,
    ...hydratedJwks.keys,
  ];

  const seenX = new Set<string>();
  const matchingKid: Ed25519PublicJwk[] = [];
  const otherKid: Ed25519PublicJwk[] = [];
  for (const candidate of rawCandidates) {
    if (!candidate?.x || seenX.has(candidate.x)) continue;
    seenX.add(candidate.x);
    if (preferredKid && candidate.kid === preferredKid) {
      matchingKid.push(candidate);
    } else {
      otherKid.push(candidate);
    }
  }

  return [...matchingKid, ...otherKid];
}

/**
 * Performs real local browser WebCrypto Ed25519 signature verification against
 * runtime `/api/jwks`, optional inline publicJwk, and SSR hydrated JWKS fallback.
 */
export async function verifyReceiptInBrowser(
  receiptToVerify: WiresealReceipt,
  hydratedJwks: WiresealJwks,
  preferredJwk?: Ed25519PublicJwk,
): Promise<BrowserVerifyResult> {
  const started = performance.now();
  try {
    const candidates = await resolveCandidatePublicJwks(
      hydratedJwks,
      receiptToVerify.keyId,
      preferredJwk,
    );
    if (candidates.length === 0) {
      return {
        ok: false,
        reason: `No public Ed25519 JWK found for kid "${receiptToVerify.keyId}".`,
      };
    }

    let verifiedJwk: Ed25519PublicJwk | undefined;
    for (const candidate of candidates) {
      try {
        const publicKey = await importPublicKeyFromJwk(candidate);
        if (await verifyReceipt(receiptToVerify, publicKey)) {
          verifiedJwk = candidate;
          break;
        }
      } catch {
        // Try next candidate JWK
      }
    }

    const expectedServed =
      resolveModelOrAlias(receiptToVerify.modelRequested)?.resolvedModelId ??
      receiptToVerify.modelRequested;
    const modelMatches =
      receiptToVerify.modelServed === expectedServed || receiptToVerify.silentSwapDetected === true;
    const durationMs = Math.max(0.1, Number((performance.now() - started).toFixed(1)));

    if (verifiedJwk && !receiptToVerify.silentSwapDetected && receiptToVerify.modelServed === expectedServed) {
      return { ok: true, durationMs, kid: verifiedJwk.kid };
    }
    if (verifiedJwk && receiptToVerify.silentSwapDetected) {
      return {
        ok: false,
        reason: `Signed incident receipt: upstream silent swap detected (requested ${receiptToVerify.upstreamModelRequested ?? receiptToVerify.modelRequested}, returned ${receiptToVerify.upstreamModelReturned ?? receiptToVerify.modelServed}).`,
      };
    }
    if (!modelMatches) {
      return {
        ok: false,
        reason: `Model mismatch: requested ${receiptToVerify.modelRequested}, served ${receiptToVerify.modelServed}.`,
      };
    }
    return {
      ok: false,
      reason: 'Ed25519 signature verification failed (payload or key mismatch).',
    };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Browser WebCrypto Ed25519 verification failed.',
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
export async function verifyReceiptMerkleInclusionInBrowser(
  receiptToVerify: WiresealReceipt,
  hydratedJwks: WiresealJwks,
  preferredJwk?: Ed25519PublicJwk,
): Promise<BrowserMerkleVerifyResult> {
  const started = performance.now();
  const { signature: _sig, merkleIndex, merkleRoot: _root, ...core } = receiptToVerify;
  const leafHash = await hashLeaf(canonicalReceiptPayload(core));
  const leafHashB64 = bytesToBase64(leafHash);

  if (typeof merkleIndex !== 'number' || !Number.isInteger(merkleIndex) || merkleIndex < 0) {
    return {
      status: 'uncompacted',
      leafHashB64,
      reason: 'Receipt is not yet compacted into the C2SP Merkle tree (batch compaction runs every 15m).',
    };
  }

  const apiBase = getPublicApiBaseUrl();

  try {
    const checkpointRes = await fetch(`${apiBase}/v1/transparency/checkpoint`, {
      method: 'GET',
      headers: { Accept: 'text/plain' },
    });
    if (!checkpointRes.ok) {
      return {
        status: 'failed',
        leafHashB64,
        reason: `Transparency checkpoint unavailable (HTTP ${checkpointRes.status}).`,
      };
    }

    const checkpointNote = await checkpointRes.text();
    const candidates = await resolveCandidatePublicJwks(
      hydratedJwks,
      receiptToVerify.keyId,
      preferredJwk,
    );

    if (candidates.length === 0) {
      return {
        status: 'failed',
        leafHashB64,
        reason: 'No public Ed25519 JWK available to verify C2SP checkpoint signature.',
      };
    }

    let verifiedCp: Awaited<ReturnType<typeof verifyCheckpoint>> | null = null;
    for (const jwk of candidates) {
      try {
        const publicKey = await importPublicKeyFromJwk(jwk);
        const res = await verifyCheckpoint(checkpointNote, publicKey);
        if (res.valid) {
          verifiedCp = res;
          break;
        }
      } catch {
        // Try next candidate JWK
      }
    }

    if (
      !verifiedCp ||
      !verifiedCp.valid ||
      verifiedCp.treeSize === undefined ||
      !verifiedCp.rootHash ||
      !verifiedCp.origin
    ) {
      return {
        status: 'failed',
        leafHashB64,
        reason: 'Signed C2SP checkpoint Ed25519 signature verification failed.',
      };
    }

    if (merkleIndex >= verifiedCp.treeSize) {
      return {
        status: 'failed',
        leafHashB64,
        reason: `Receipt merkleIndex #${merkleIndex} exceeds published checkpoint tree size (${verifiedCp.treeSize}).`,
      };
    }

    const tileFetcher = async (tilePath: string): Promise<Uint8Array | null> => {
      const tileRes = await fetch(`${apiBase}/v1/transparency/${tilePath}`, {
        method: 'GET',
      });
      if (tileRes.status === 404) return null;
      if (!tileRes.ok) {
        throw new Error(`Tile fetch failed (${tilePath}: HTTP ${tileRes.status})`);
      }
      return new Uint8Array(await tileRes.arrayBuffer());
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
      checkpointOrigin: verifiedCp.origin,
      durationMs,
    };
  } catch (err) {
    return {
      status: 'failed',
      leafHashB64,
      reason:
        err instanceof Error
          ? err.message
          : 'Unable to verify RFC 6962 C2SP tile inclusion proof in browser.',
    };
  }
}
