// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import {
  HourlyMetricBucketSchema,
  TrustScoreBreakdownSchema,
  type ModelHealthStatus,
  type ProofTier,
  type TrustScoreBreakdown,
  type TrustScoreCapReason,
} from './headers.js';
import { UPSTREAM_PROVIDER_IDS } from './models.js';

const UPSTREAM_PROVIDER_ID_SET: ReadonlySet<string> = new Set<string>(UPSTREAM_PROVIDER_IDS);

/**
 * Honest verification states distinguishing live catalog availability,
 * passive user-traffic observation, active cryptographic challenge verification,
 * and confirmed offline routes.
 */
export const VerificationStateSchema = z.enum([
  'catalog-live',
  'traffic-observed',
  'challenge-verified',
  'offline',
]);
export type VerificationState = z.infer<typeof VerificationStateSchema>;

/** A failed or expired attempt remains observable without qualifying as current verification. */
export function challengeVerificationState(
  score: TrustScoreBreakdown | null,
  checkedAt: string | null | undefined,
  nowMs: number,
): VerificationState {
  const age = nowMs - Date.parse(checkedAt ?? '');
  return score && score.capReason === 'none' && age >= 0 && age <= 60 * 60_000
    ? 'challenge-verified' : 'traffic-observed';
}

/**
 * Rolling 24-hour passive telemetry aggregated strictly from real signed receipts.
 */
export const PassiveModelMetricsSchema = z
  .object({
    observedCalls24h: z.number().int().nonnegative(),
    successCount24h: z.number().int().nonnegative(),
    rateLimit429Count24h: z.number().int().nonnegative(),
    p50TtftMs: z.number().nonnegative().nullable(),
    p50TokPerSec: z.number().nonnegative().nullable(),
    modelMatchPct: z.number().min(0).max(100).nullable(),
    toolSafetyPct: z.number().min(0).max(100).nullable(),
    silentSwapCount24h: z.number().int().nonnegative(),
    toolBlockCount24h: z.number().int().nonnegative(),
    lastObservedAt: z.string().datetime({ offset: true }).nullable(),
  })
  .strict();
export type PassiveModelMetrics = z.infer<typeof PassiveModelMetricsSchema>;
export type PassiveModelMetrics24h = PassiveModelMetrics;

export function createEmptyPassiveModelMetrics(): PassiveModelMetrics {
  return {
    observedCalls24h: 0,
    successCount24h: 0,
    rateLimit429Count24h: 0,
    p50TtftMs: null,
    p50TokPerSec: null,
    modelMatchPct: null,
    toolSafetyPct: null,
    silentSwapCount24h: 0,
    toolBlockCount24h: 0,
    lastObservedAt: null,
  };
}

/**
 * Aggregated upstream provider quantization & endpoint uptime summary.
 */
export const QuantizationSummarySchema = z
  .object({
    unknownPct: z.number().min(0).max(100),
    fourBitPct: z.number().min(0).max(100),
    fp8PlusPct: z.number().min(0).max(100),
    endpointCount: z.number().int().nonnegative(),
    uptime30mPct: z.number().min(0).max(100).nullable(),
    updatedAt: z.string().datetime({ offset: true }).nullable(),
  })
  .strict();
export type QuantizationSummary = z.infer<typeof QuantizationSummarySchema>;

/**
 * V3.0 honest model status record stored in KV `models:status:latest` and returned by `/v1/status`.
 */
export const ModelStatusRecordSchema = z
  .object({
    modelId: z.string().min(1),
    liveAvailable: z.boolean(),
    verificationState: VerificationStateSchema,
    trustScore: TrustScoreBreakdownSchema.nullable(),
    passive: PassiveModelMetricsSchema,
    quantization: QuantizationSummarySchema.nullable(),
    latestReceiptId: z.string().min(1).nullable(),
    latestReceiptAt: z.string().datetime({ offset: true }).nullable(),
    challengeReceiptId: z.string().min(1).nullable().optional(),
    challengeReceiptAt: z.string().datetime({ offset: true }).nullable().optional(),
    activeProvider: z.enum(UPSTREAM_PROVIDER_IDS),
    hourly24h: z.array(HourlyMetricBucketSchema).max(24).readonly().optional(),
  })
  .strict();
export type ModelStatusRecord = z.infer<typeof ModelStatusRecordSchema>;

export const IncidentTypeSchema = z.enum([
  'silent-swap',
  'forged-tool-blocked',
  'malformed-tool-json',
  'drift-quarantine',
  'upstream-offline',
]);
export type IncidentType = z.infer<typeof IncidentTypeSchema>;

/**
 * Public real-evidence incident record returned by `/v1/incidents`.
 */
export const IncidentRecordSchema = z
  .object({
    id: z.string().min(1),
    type: IncidentTypeSchema,
    modelId: z.string().min(1),
    provider: z.string().min(1),
    upstreamOrigin: z.string().min(1).optional(),
    upstreamModelRequested: z.string().min(1).optional(),
    upstreamModelReturned: z.string().min(1).optional(),
    receiptId: z.string().min(1).optional(),
    detail: z.string().min(1),
    createdAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type IncidentRecord = z.infer<typeof IncidentRecordSchema>;

export interface TrustScoreInput {
  readonly proofTier: ProofTier;
  /** Rolling 7-day empirical verification pass rate in [0, 1]. */
  readonly passRate7d: number | null;
  /** K2VV / tool-call JSON schema accuracy F1 in [0, 1]. */
  readonly toolCallF1: number | null;
  /** Long-context needle recall accuracy in [0, 1]. */
  readonly needleRecallScore: number | null;
  /** True when zero silent fallback was detected during audits. */
  readonly zeroSilentFallbackClean: boolean;
  /** Age of the most recent verification probe in minutes. */
  readonly stalenessMinutes: number;
  /** True when C2SP Merkle transparency log consistency checks pass. */
  readonly merkleLogConsistent: boolean | null;
  /** True when the most recent probe run failed. */
  readonly latestProbeFailed: boolean;
  /** True when the model/route is currently auto-quarantined. */
  readonly quarantined?: boolean;
}

const ORIGIN_WEIGHTS: Record<ProofTier, number> = {
  'T1-Audited': 20,
  'T2-Proven': 30,
  'T3-Attested': 35,
};

const TIER_CEILINGS: Record<ProofTier, number> = {
  'T1-Audited': 85,
  'T2-Proven': 95,
  'T3-Attested': 100,
};

const CIRCUIT_BREAKER_CAP = 49;
export const FRESHNESS_FULL_POINTS_MINUTES = 15;
export const STALENESS_CIRCUIT_BREAKER_MINUTES = 60;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * Pure deterministic 0-100 Wireseal Trust Score formula:
 * - W_origin (max 35): T1-Audited = 20, T2-Proven = 30, T3-Attested = 35
 * - W_fidelity (max 35): 7-day rolling probe pass rate * 35
 * - W_integrity (max 20): toolCallF1 * 10 + needleRecallScore * 5 + zeroSilentFallbackClean (5)
 * - W_transparency (max 10): freshness <= 15m (5) + valid C2SP Merkle consistency (5)
 *
 * Honest T1 ceiling: 85/100.
 * Hard circuit-breaker cap: <= 49 if quarantined, latestProbeFailed, or stalenessMinutes > 60.
 */
export function computeTrustScore(input: TrustScoreInput): TrustScoreBreakdown {
  const originScore = ORIGIN_WEIGHTS[input.proofTier];
  const tierCeiling = TIER_CEILINGS[input.proofTier];

  const fidelityScore = Math.round(clamp01(input.passRate7d ?? 0) * 35);

  const toolPoints = Math.round(clamp01(input.toolCallF1 ?? 0) * 10);
  const needlePoints = Math.round(clamp01(input.needleRecallScore ?? 0) * 5);
  const fallbackPoints = input.zeroSilentFallbackClean ? 5 : 0;
  const integrityScore = Math.min(20, toolPoints + needlePoints + fallbackPoints);

  const validStaleness =
    Number.isFinite(input.stalenessMinutes) && input.stalenessMinutes >= 0
      ? input.stalenessMinutes
      : Number.POSITIVE_INFINITY;

  const freshnessPoints = validStaleness <= FRESHNESS_FULL_POINTS_MINUTES ? 5 : 0;
  const merklePoints = input.merkleLogConsistent ? 5 : 0;
  const transparencyScore = freshnessPoints + merklePoints;

  const rawTotal = Math.min(
    tierCeiling,
    originScore + fidelityScore + integrityScore + transparencyScore,
  );

  let capReason: TrustScoreCapReason = 'none';
  let cappedByCircuitBreaker = false;
  let total = rawTotal;
  let status: ModelHealthStatus;

  if (input.quarantined) {
    capReason = 'quarantined';
    cappedByCircuitBreaker = true;
    total = Math.min(rawTotal, CIRCUIT_BREAKER_CAP);
    status = 'quarantined';
  } else if (input.latestProbeFailed) {
    capReason = 'latest-probe-failed';
    cappedByCircuitBreaker = true;
    total = Math.min(rawTotal, CIRCUIT_BREAKER_CAP);
    status = 'degraded';
  } else if (validStaleness > STALENESS_CIRCUIT_BREAKER_MINUTES) {
    capReason = 'stale-over-60m';
    cappedByCircuitBreaker = true;
    total = Math.min(rawTotal, CIRCUIT_BREAKER_CAP);
    status = 'stale';
  } else {
    status = total >= 65 ? 'verified' : 'degraded';
  }

  return {
    total,
    originScore,
    fidelityScore,
    integrityScore,
    transparencyScore,
    proofTier: input.proofTier,
    tierCeiling,
    cappedByCircuitBreaker,
    capReason,
    status,
  };
}

/**
 * Applies honest freshness decay (>15m removes the 5 freshness points) and the
 * stale circuit-breaker cap (>60m caps total at <=49) directly to an existing
 * TrustScoreBreakdown, preserving its exact origin/fidelity/integrity components
 * rather than reconstructing inputs from aggregate scores.
 */
export function applyChallengeScoreStaleness(
  existingScore: TrustScoreBreakdown,
  stalenessMinutes: number,
  options?: {
    readonly previousEvaluatedAgeMinutes?: number;
    readonly merkleLogConsistent?: boolean;
  },
): TrustScoreBreakdown {
  const validStaleness =
    Number.isFinite(stalenessMinutes) && stalenessMinutes >= 0
      ? stalenessMinutes
      : Number.POSITIVE_INFINITY;

  if (validStaleness <= FRESHNESS_FULL_POINTS_MINUTES || existingScore.capReason === 'stale-over-60m') {
    return existingScore;
  }

  const freshnessPoints = 0;
  let merklePoints: number;
  if (options?.merkleLogConsistent !== undefined) {
    merklePoints = options.merkleLogConsistent ? 5 : 0;
  } else if (existingScore.transparencyScore >= 10) {
    merklePoints = 5;
  } else if (existingScore.transparencyScore <= 0) {
    merklePoints = 0;
  } else {
    // existingScore.transparencyScore === 5: if it was evaluated while >15m old, the 5 points
    // can only be Merkle consistency; otherwise (<=15m or unknown) it was freshness without Merkle.
    merklePoints =
      options?.previousEvaluatedAgeMinutes !== undefined &&
      options.previousEvaluatedAgeMinutes > FRESHNESS_FULL_POINTS_MINUTES
        ? 5
        : 0;
  }

  const transparencyScore = freshnessPoints + merklePoints;
  const rawTotal = Math.min(
    existingScore.tierCeiling,
    existingScore.originScore +
      existingScore.fidelityScore +
      existingScore.integrityScore +
      transparencyScore,
  );

  if (existingScore.cappedByCircuitBreaker) {
    // Keep the original cap reason while removing any expired freshness points.
    return { ...existingScore, transparencyScore, total: Math.min(existingScore.total, rawTotal) };
  }
  if (validStaleness > STALENESS_CIRCUIT_BREAKER_MINUTES) {
    return {
      ...existingScore,
      transparencyScore,
      total: Math.min(rawTotal, CIRCUIT_BREAKER_CAP),
      cappedByCircuitBreaker: true,
      capReason: 'stale-over-60m',
      status: 'stale',
    };
  }

  return {
    ...existingScore,
    transparencyScore,
    total: rawTotal,
    cappedByCircuitBreaker: false,
    capReason: 'none',
    status: rawTotal >= 65 ? 'verified' : 'degraded',
  };
}

export const ModelHealthStateSchema = z.enum(['healthy', 'degraded', 'pruned']);
export type ModelHealthState = z.infer<typeof ModelHealthStateSchema>;

export const RouteHealthCheckSourceSchema = z.enum(['synthetic-zero-signup', 'passive-gateway']);
export type RouteHealthCheckSource = z.infer<typeof RouteHealthCheckSourceSchema>;

export const RouteHealthEntrySchema = z
  .object({
    routeKey: z.string().min(1),
    state: ModelHealthStateSchema,
    consecutivePasses: z.number().int().nonnegative(),
    consecutiveFailures: z.number().int().nonnegative(),
    lastCheckedAt: z.string().datetime({ offset: true }),
    lastErrorCode: z.string().min(1).optional(),
    lastErrorMessage: z.string().min(1).optional(),
    lastLatencyMs: z.number().nonnegative().optional(),
    checkSource: RouteHealthCheckSourceSchema,
    credentialClass: z.enum(['personal', 'zero-signup']).optional(),
  })
  .strict();
export type RouteHealthEntry = z.infer<typeof RouteHealthEntrySchema>;

export const ModelHealthEntrySchema = z
  .object({
    modelId: z.string().min(1),
    state: ModelHealthStateSchema,
    healthyRoutes: z.number().int().nonnegative(),
    totalRoutes: z.number().int().nonnegative(),
    consecutivePasses: z.number().int().nonnegative(),
    consecutiveFailures: z.number().int().nonnegative(),
    lastCheckedAt: z.string().datetime({ offset: true }),
    prunedReason: z.string().min(1).optional(),
    routes: z.record(z.string().min(1), RouteHealthEntrySchema),
  })
  .strict();
export type ModelHealthEntry = z.infer<typeof ModelHealthEntrySchema>;

export const ModelHealthSnapshotV1Schema = z
  .object({
    version: z.literal(1),
    updatedAt: z.string().datetime({ offset: true }),
    probesExecuted: z.number().int().nonnegative(),
    models: z.record(z.string().min(1), ModelHealthEntrySchema),
  })
  .strict();
export type ModelHealthSnapshotV1 = z.infer<typeof ModelHealthSnapshotV1Schema>;

const HEALTH_CODES = new Set([
  'silent_swap', 'paid_flip', 'provider_offline', 'probe_failed', 'passive_failure',
  'upstream_5xx', 'upstream_error', 'upstream_ttfb_timeout', 'upstream_body_timeout',
  'upstream_network_error', 'upstream_redirect_blocked', 'upstream_stream_error',
  'timeout', 'invalid_status_payload', 'no_active_workers', 'invalid_tool_call',
  'empty_completion', 'missing_model_identity',
]);

/** Health data reaches other accounts and the public catalog. Keep only known
 * categories, including legacy names used for shared pool quota decisions. */
export function routeHealthCode(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (HEALTH_CODES.has(value)) return value;
  const status = /^(?:upstream_(?:200_error_)?|http_)([45]\d\d)$/.exec(value)?.[1];
  if (status) return 'upstream_' + status;
  if (/^upstream_(?:402_balance_exhausted|payment_required|balance_exhausted)$/.test(value)) return 'upstream_402';
  if (/^(?:upstream_(?:200_)?rate_limited|quota_exhausted)$/.test(value)) return 'upstream_429';
  return undefined;
}

export function routeHealthMessage(code: string | undefined): string | undefined {
  if (code === 'silent_swap') return 'Upstream returned an unexpected model identity.';
  if (code === 'paid_flip') return 'The route is no longer free.';
  if (code === 'provider_offline') return 'The provider is offline.';
  if (code && /^upstream_[45]\d\d$/.test(code)) return 'Upstream returned HTTP ' + code.slice(-3) + '.';
  if (code?.endsWith('timeout')) return 'Upstream timed out.';
  return undefined;
}

/** Sanitize previously published snapshots as well as newly measured failures.
 * Zod returns a separate object, so this never changes a caller's cached input. */
export function parseModelHealthSnapshotV1(raw: unknown): ModelHealthSnapshotV1 | null {
  const parsed = ModelHealthSnapshotV1Schema.safeParse(raw);
  if (!parsed.success) return null;
  for (const model of Object.values(parsed.data.models)) {
    let summary: string | undefined;
    for (const route of Object.values(model.routes)) {
      const code = routeHealthCode(route.lastErrorCode);
      const message = routeHealthMessage(code);
      if (code) route.lastErrorCode = code;
      else delete route.lastErrorCode;
      if (message) route.lastErrorMessage = message;
      else delete route.lastErrorMessage;
      if (route.state === 'pruned' && !summary && code) {
        const provider = route.routeKey.split(':', 1)[0];
        summary = provider !== undefined && UPSTREAM_PROVIDER_ID_SET.has(provider)
          ? provider + ': ' + code
          : code;
      }
    }
    if (model.state !== 'pruned') delete model.prunedReason;
    else if (!/^Consecutive upstream [45]\d\d (?:failures|rate limits)$/.test(model.prunedReason ?? '')) {
      model.prunedReason = summary ?? 'All eligible routes are pruned or offline';
    }
  }
  return parsed.data;
}
