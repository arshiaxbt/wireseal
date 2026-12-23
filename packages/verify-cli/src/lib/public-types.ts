// SPDX-License-Identifier: Apache-2.0
/**
 * Standalone public TypeScript interfaces exported by `wireseal-verify` so published
 * `.d.ts` declarations never reference private/workspace `@wireseal/shared` imports.
 */
export interface WiresealEd25519PublicJwk {
  readonly kty: 'OKP';
  readonly crv: 'Ed25519';
  readonly x: string;
  readonly kid: string;
  readonly use?: 'sig';
  readonly alg?: 'EdDSA';
}

export interface WiresealPublicJwks {
  readonly keys: readonly WiresealEd25519PublicJwk[];
}

export interface WiresealVerifiedReceipt {
  readonly version: '1';
  readonly receiptId: string;
  readonly issuedAt: string;
  readonly keyId: string;
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly upstreamProvider: string;
  readonly upstreamRequestId: string | null;
  readonly proofTier: string;
  readonly quotaSource: string;
  readonly stream: boolean;
  readonly requestSha256: string;
  readonly responseSha256: string;
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly ttftMs: number | null;
  readonly latencyMs: number | null;
  readonly upstreamOrigin?: string;
  readonly upstreamModelRequested?: string;
  readonly upstreamModelReturned?: string | null;
  readonly silentSwapDetected?: boolean;
  readonly toolCallSafety?: string;
  readonly zdrEnforced?: boolean;
  readonly privacyPolicy?: string;
  readonly failoverCount?: number;
  readonly failoverReason?: string;
  readonly attemptedProviders?: readonly string[];
  readonly routeTier?: string;
  readonly routeReason?: string;
  readonly comboSlug?: string;
  readonly neverStopActive?: boolean;
  readonly signature: string;
  readonly merkleIndex?: number | null;
  readonly merkleRoot?: string | null;
}
