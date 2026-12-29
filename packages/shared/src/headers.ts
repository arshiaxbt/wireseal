// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import { PROVIDER_METADATA, UPSTREAM_PROVIDER_IDS, type UpstreamProviderId } from './models.js';

export {
  WIRESEAL_HEADERS,
  type WiresealHeaderName,
  HEADER_WIRESEAL_RECEIPT_ID,
  HEADER_WIRESEAL_SIGNATURE,
  HEADER_WIRESEAL_MODEL_REQUESTED,
  HEADER_WIRESEAL_MODEL_SERVED,
  HEADER_WIRESEAL_UPSTREAM_PROVIDER,
  HEADER_WIRESEAL_UPSTREAM_REQUEST_ID,
  HEADER_WIRESEAL_PROOF_TIER,
  HEADER_WIRESEAL_QUOTA_SOURCE,
  HEADER_WIRESEAL_ALLOW_FALLBACK,
  HEADER_WIRESEAL_PERSIST_RECEIPT,
  HEADER_WIRESEAL_ZDR_ONLY,
  HEADER_PROVIDER_KEY,
  HEADER_WIRESEAL_FAILOVER_COUNT,
  HEADER_WIRESEAL_ATTEMPTED_PROVIDERS,
  HEADER_WIRESEAL_ZDR_ENFORCED,
  HEADER_WIRESEAL_TOOL_SAFETY,
  HEADER_WIRESEAL_SILENT_SWAP,
  HEADER_WIRESEAL_MAPPED_FROM,
  HEADER_WIRESEAL_ROUTE_TIER,
  HEADER_WIRESEAL_ROUTE_REASON,
  HEADER_WIRESEAL_QUEUED_MS,
  HEADER_WIRESEAL_HEDGED,
  HEADER_WIRESEAL_HEDGE_DELAY_MS,
  HEADER_WIRESEAL_FAILOVER_REASON,
  HEADER_WIRESEAL_NEVER_STOP,
  HEADER_WIRESEAL_NEVER_STOP_ACTIVE,
  HEADER_WIRESEAL_CACHE,
  HEADER_WIRESEAL_CACHE_READ_TOKENS,
  HEADER_WIRESEAL_SESSION_ID,
  HEADER_WIRESEAL_REDACT,
  HEADER_WIRESEAL_REDACT_MODE,
  HEADER_WIRESEAL_REDACTED_COUNT,
  HEADER_WIRESEAL_COMPACT,
  HEADER_WIRESEAL_COMPACTED_CHARS,
  HEADER_WIRESEAL_COMPACTED_RATIO,
  HEADER_WIRESEAL_ONLINE,
  HEADER_WIRESEAL_WEB_SEARCH,
  HEADER_WIRESEAL_WEB_SOURCES,
  HEADER_WIRESEAL_WEB_CITATIONS,
  HEADER_WIRESEAL_STRUCTURED_OUTPUT,
  HEADER_WIRESEAL_PROVIDER_ORDER,
  HEADER_WIRESEAL_PROVIDER_IGNORE,
  HEADER_WIRESEAL_PROVIDER_ONLY,
  HEADER_WIRESEAL_SORT,
  type RouteComplexityTier,
  type HourlyMetricBucket,
} from './header-constants.js';

export const UpstreamProviderIdSchema = z.enum(UPSTREAM_PROVIDER_IDS);

export const RouteComplexityTierSchema = z.enum(['trivial', 'standard', 'frontier']);

export const HourlyMetricBucketSchema = z
  .object({
    hourUtc: z.string().datetime({ offset: true }),
    calls: z.number().int().nonnegative(),
    okCalls: z.number().int().nonnegative(),
    okRate: z.number().min(0).max(1),
    p50TtftMs: z.number().nonnegative().nullable(),
    p50TokPerSec: z.number().nonnegative().nullable(),
  })
  .strict();

export const ProofTierSchema = z.enum(['T1-Audited', 'T2-Proven', 'T3-Attested']);
export type ProofTier = z.infer<typeof ProofTierSchema>;

export const QuotaSourceSchema = z.enum([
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
export type QuotaSource = z.infer<typeof QuotaSourceSchema>;

type CredentialSource = Exclude<QuotaSource, 'sandbox' | 'playground-byok' | 'oauth-pollinations'>;
const OAUTH_SOURCES: Partial<Record<UpstreamProviderId, Extract<CredentialSource, `oauth-${string}`>>> = {
  openrouter: 'oauth-openrouter',
  bazaarlink: 'oauth-bazaarlink',
  orcarouter: 'oauth-orcarouter',
  'kilo-gateway': 'oauth-kilo',
  'cloudflare-workers-ai': 'oauth-cloudflare',
  kado: 'oauth-kado',
};

/**
 * Match how the adapter uses this credential, including legacy vault entries.
 * OAuth provenance is declarative and must match the provider. A personal key
 * never uses the anonymous pool, even when its provider offers both modes.
 */
export function credentialQuotaSource(
  provider: UpstreamProviderId,
  apiKey: string,
  declared?: QuotaSource,
): CredentialSource {
  const anonymous = PROVIDER_METADATA[provider].zeroSignupDefaultSecret;
  if (anonymous && apiKey.trim().toLowerCase() === anonymous) return 'zero-signup-cloud';
  const oauth = OAUTH_SOURCES[provider];
  return oauth && declared === oauth ? oauth : 'byok';
}

export const PrivacyPolicySchema = z.enum([
  'zdr',
  'upstream-logs-no-train',
  'upstream-trains',
]);
export type PrivacyPolicy = z.infer<typeof PrivacyPolicySchema>;

export const ToolCallSafetySchema = z.enum([
  'no-tools',
  'schema-valid',
  'malformed-json',
  'blocked-undeclared',
]);
export type ToolCallSafety = z.infer<typeof ToolCallSafetySchema>;

export const ProbeTrackSchema = z.enum(['track-a-logprob', 'track-b-behavioral']);
export type ProbeTrack = z.infer<typeof ProbeTrackSchema>;

export const ModelHealthStatusSchema = z.enum([
  'verified',
  'degraded',
  'stale',
  'quarantined',
]);
export type ModelHealthStatus = z.infer<typeof ModelHealthStatusSchema>;

export const TrustScoreCapReasonSchema = z.enum([
  'none',
  'latest-probe-failed',
  'stale-over-60m',
  'quarantined',
]);
export type TrustScoreCapReason = z.infer<typeof TrustScoreCapReasonSchema>;

export const TrustScoreBreakdownSchema = z
  .object({
    total: z.number().int().min(0).max(100),
    originScore: z.number().int().min(0).max(35),
    fidelityScore: z.number().int().min(0).max(35),
    integrityScore: z.number().int().min(0).max(20),
    transparencyScore: z.number().int().min(0).max(10),
    proofTier: ProofTierSchema,
    tierCeiling: z.number().int().min(85).max(100),
    cappedByCircuitBreaker: z.boolean(),
    capReason: TrustScoreCapReasonSchema,
    status: ModelHealthStatusSchema,
  })
  .strict();
export type TrustScoreBreakdown = z.infer<typeof TrustScoreBreakdownSchema>;

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
export const RECEIPT_ID_REGEX = /^rcpt_[A-Za-z0-9_-]{16,64}$/;

/**
 * Immutable signed payload of a Wireseal receipt.
 * Strictly forbids plaintext prompts or responses (only SHA-256 digests are stored).
 */
export const WiresealReceiptPayloadSchema = z
  .object({
    version: z.literal('1'),
    receiptId: z.string().regex(RECEIPT_ID_REGEX, 'Invalid Wireseal receipt ID format'),
    issuedAt: z.string().datetime({ offset: true }),
    keyId: z.string().min(1).max(128),
    modelRequested: z.string().min(1).max(512),
    modelServed: z.string().min(1).max(200),
    upstreamProvider: z.string().min(1).max(100),
    upstreamRequestId: z.string().min(1).max(256).nullable(),
    proofTier: ProofTierSchema,
    quotaSource: QuotaSourceSchema,
    stream: z.boolean(),
    requestSha256: z.string().regex(SHA256_HEX_REGEX, 'requestSha256 must be 64-char lowercase hex'),
    responseSha256: z
      .string()
      .regex(SHA256_HEX_REGEX, 'responseSha256 must be 64-char lowercase hex'),
    promptTokens: z.number().int().nonnegative().nullable(),
    completionTokens: z.number().int().nonnegative().nullable(),
    ttftMs: z.number().nonnegative().nullable(),
    latencyMs: z.number().nonnegative().nullable(),
    /** V3.0 optional verified egress & safety attestation fields (signed whenever present). */
    upstreamOrigin: z.string().url().max(256).optional(),
    upstreamModelRequested: z.string().min(1).max(200).optional(),
    upstreamModelReturned: z.string().min(1).max(200).optional(),
    silentSwapDetected: z.boolean().optional(),
    toolCallSafety: ToolCallSafetySchema.optional(),
    zdrEnforced: z.boolean().optional(),
    privacyPolicy: PrivacyPolicySchema.optional(),
    failoverCount: z.number().int().nonnegative().optional(),
    attemptedProviders: z.array(z.string().min(1).max(100)).optional(),
    /** V3.2 optional transparent routing & combo attestation fields (signed whenever present). */
    routeTier: RouteComplexityTierSchema.optional(),
    routeReason: z.string().min(1).max(200).optional(),
    comboSlug: z.string().min(1).max(64).optional(),
    /** V3.4 optional failover reason emitted via `X-Wireseal-Failover-Reason`. */
    failoverReason: z.string().min(1).max(200).optional(),
    /** V3.6 optional Never-Stop Mode attestation emitted via `X-Wireseal-Never-Stop-Active`. */
    neverStopActive: z.boolean().optional(),
  })
  .strict();
export type WiresealReceiptPayload = z.infer<typeof WiresealReceiptPayloadSchema>;

/**
 * Signed Wireseal receipt.
 * Optional merkleIndex / merkleRoot attach transparency-log coordinates after persistence
 * without altering the signed canonical payload.
 */
export const WiresealReceiptSchema = WiresealReceiptPayloadSchema.extend({
  signature: z.string().min(1),
  merkleIndex: z.number().int().nonnegative().nullable().optional(),
  merkleRoot: z.string().min(1).nullable().optional(),
}).strict();
export type WiresealReceipt = z.infer<typeof WiresealReceiptSchema>;

export const ProbeResultSchema = z
  .object({
    probeId: z.string().min(1),
    modelId: z.string().min(1),
    upstreamProvider: z.string().min(1),
    probeTrack: ProbeTrackSchema,
    passed: z.boolean(),
    checkedAt: z.string().datetime({ offset: true }),
    latencyMs: z.number().nonnegative(),
    logprobDrift: z.number().nullable().optional(),
    behavioralScore: z.number().min(0).max(1).nullable().optional(),
    toolCallF1: z.number().min(0).max(1).nullable().optional(),
    needleRecallScore: z.number().min(0).max(1).nullable().optional(),
    silentFallbackDetected: z.boolean().default(false),
    receiptId: z.string().regex(RECEIPT_ID_REGEX).nullable().optional(),
    merkleIndex: z.number().int().nonnegative().nullable().optional(),
    failureReason: z.string().nullable().optional(),
  })
  .strict();
export type ProbeResult = z.infer<typeof ProbeResultSchema>;

export const ModelStatusSnapshotSchema = z
  .object({
    modelId: z.string().min(1),
    proofTier: ProofTierSchema,
    status: ModelHealthStatusSchema,
    trustScore: TrustScoreBreakdownSchema,
    lastProbedAt: z.string().datetime({ offset: true }).nullable(),
    passRate24h: z.number().min(0).max(1),
    passRate7d: z.number().min(0).max(1),
    consecutiveFailures: z.number().int().nonnegative(),
    quarantinedProviders: z.array(z.string()),
    medianTtftMs: z.number().nonnegative().nullable(),
    medianTokensPerSec: z.number().nonnegative().nullable(),
    latestReceiptId: z.string().regex(RECEIPT_ID_REGEX).nullable().optional(),
    latestMerkleIndex: z.number().int().nonnegative().nullable().optional(),
  })
  .strict();
export type ModelStatusSnapshot = z.infer<typeof ModelStatusSnapshotSchema>;
