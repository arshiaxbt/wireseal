import type {
  ModelHealthStatus,
  ProofTier,
  TrustScoreBreakdown,
  TrustScoreCapReason,
} from './headers.js';

export interface TrustScoreInput {
  readonly proofTier: ProofTier;
  /** Rolling 7-day empirical verification pass rate in [0, 1]. */
  readonly passRate7d: number;
  /** K2VV / tool-call JSON schema accuracy F1 in [0, 1]. */
  readonly toolCallF1: number;
  /** Long-context needle recall accuracy in [0, 1]. */
  readonly needleRecallScore: number;
  /** True when zero silent fallback was detected during audits. */
  readonly zeroSilentFallbackClean: boolean;
  /** Age of the most recent verification probe in minutes. */
  readonly stalenessMinutes: number;
  /** True when C2SP Merkle transparency log consistency checks pass. */
  readonly merkleLogConsistent: boolean;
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
const FRESHNESS_FULL_POINTS_MINUTES = 15;
const STALENESS_CIRCUIT_BREAKER_MINUTES = 60;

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

  const fidelityScore = Math.round(clamp01(input.passRate7d) * 35);

  const toolPoints = Math.round(clamp01(input.toolCallF1) * 10);
  const needlePoints = Math.round(clamp01(input.needleRecallScore) * 5);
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
