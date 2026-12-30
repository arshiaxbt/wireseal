// SPDX-License-Identifier: Apache-2.0
/**
 * Standalone public TypeScript interfaces exported by `wireseal-verify` so published
 * `.d.ts` declarations never reference workspace or dev-only dependency imports.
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

export type WiresealProofTier = 'T1-Audited' | 'T2-Proven' | 'T3-Attested';

export type WiresealQuotaSource =
  | 'sandbox'
  | 'byok'
  | 'oauth-openrouter'
  | 'oauth-bazaarlink'
  | 'oauth-orcarouter'
  | 'oauth-kilo'
  | 'oauth-cloudflare'
  | 'oauth-kado'
  | 'oauth-pollinations'
  | 'zero-signup-cloud'
  | 'playground-byok';

export type WiresealPrivacyPolicy = 'zdr' | 'upstream-logs-no-train' | 'upstream-trains';

export type WiresealLlmProviderId =
  | 'openrouter'
  | 'google-ai-studio'
  | 'nvidia-nim'
  | 'groq'
  | 'cloudflare-workers-ai'
  | 'kilo-gateway'
  | 'requesty'
  | 'cohere'
  | 'vaaya'
  | 'clod'
  | 'freeinference'
  | 'orcarouter'
  | 'bazaarlink'
  | 'nous-portal'
  | 'amd-token-factory'
  | 'modelscope'
  | 'coarena'
  | 'kado'
  | 'aihorde'
  | 'blockrun'
  | 'munito'
  | 'tokenrouter'
  | 'dl-new'
  | 'kitani'
  | 'tokenharbor'
  | 'zro'
  | 'waterfall'
  | 'llmtr'
  | 'gonka'
  | 'runcrate'
  | 'routeway'
  | 'merkium'
  | 'opentyphoon'
  | 'plugsky'
  | 'malibu'
  | 'synap402'
  | 'moondream'
  | 'inpherio'
  | 'siliconflow'
  | 'llm-kiwi'
  | 'z-ai'
  | 'inferaft';

export interface WiresealVerifiedReceipt {
  readonly version: '1';
  readonly receiptId: string;
  readonly issuedAt: string;
  readonly keyId: string;
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly upstreamProvider: string;
  readonly upstreamRequestId: string | null;
  readonly proofTier: WiresealProofTier;
  readonly quotaSource: WiresealQuotaSource;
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
  readonly privacyPolicy?: WiresealPrivacyPolicy;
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
