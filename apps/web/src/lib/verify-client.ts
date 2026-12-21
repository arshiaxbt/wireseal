'use client';

import {
  importPublicKeyFromJwk,
  resolveModelOrAlias,
  verifyReceipt,
  type Ed25519PublicJwk,
  type WiresealJwks,
  type WiresealReceipt,
} from '@wireseal/shared';

export type BrowserVerifyResult =
  | { readonly ok: true; readonly durationMs: number; readonly kid: string }
  | { readonly ok: false; readonly reason: string };

export interface LiveVerifyApiResponse {
  readonly passed: boolean;
  readonly nonce: string;
  readonly receipt: WiresealReceipt;
  readonly publicJwk?: Ed25519PublicJwk;
  readonly probeTrack: 'track-a-logprob' | 'track-b-behavioral';
  readonly signal:
    | {
        readonly kind: 'logprob';
        readonly logprobDeltaNats: number;
        readonly apiTailSurprisalZ: number;
        readonly toolCallF1: number;
      }
    | {
        readonly kind: 'behavioral';
        readonly llmmapMatchRate: number;
        readonly stabilityGapPassed: boolean;
        readonly toolCallF1: number;
      };
  readonly outputPreview: string;
  readonly cliCommand: string;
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
      if (candidate.kid === receiptToVerify.keyId) {
        matchingKid.push(candidate);
      } else {
        otherKid.push(candidate);
      }
    }

    const candidates = [...matchingKid, ...otherKid];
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
    const modelMatches = receiptToVerify.modelServed === expectedServed;
    const durationMs = Math.max(0.1, Number((performance.now() - started).toFixed(1)));

    if (verifiedJwk && modelMatches) {
      return { ok: true, durationMs, kid: verifiedJwk.kid };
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
