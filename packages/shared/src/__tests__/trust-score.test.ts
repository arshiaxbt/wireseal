import { describe, expect, it } from 'vitest';
import { computeTrustScore, TrustScoreBreakdownSchema } from '../index.js';

describe('Deterministic Wireseal Trust Score formula', () => {
  it('honestly caps T1-Audited at 85/100 even with perfect metrics', () => {
    const score = computeTrustScore({
      proofTier: 'T1-Audited',
      passRate7d: 1,
      toolCallF1: 1,
      needleRecallScore: 1,
      zeroSilentFallbackClean: true,
      stalenessMinutes: 5,
      merkleLogConsistent: true,
      latestProbeFailed: false,
    });

    expect(TrustScoreBreakdownSchema.parse(score)).toEqual(score);
    expect(score.originScore).toBe(20);
    expect(score.fidelityScore).toBe(35);
    expect(score.integrityScore).toBe(20);
    expect(score.transparencyScore).toBe(10);
    expect(score.tierCeiling).toBe(85);
    expect(score.total).toBe(85);
    expect(score.cappedByCircuitBreaker).toBe(false);
    expect(score.status).toBe('verified');
  });

  it('awards 95/100 max for T2-Proven and 100/100 max for T3-Attested', () => {
    const base = {
      passRate7d: 1,
      toolCallF1: 1,
      needleRecallScore: 1,
      zeroSilentFallbackClean: true,
      stalenessMinutes: 10,
      merkleLogConsistent: true,
      latestProbeFailed: false,
    };

    const t2 = computeTrustScore({ ...base, proofTier: 'T2-Proven' });
    const t3 = computeTrustScore({ ...base, proofTier: 'T3-Attested' });

    expect(t2.originScore).toBe(30);
    expect(t2.total).toBe(95);
    expect(t3.originScore).toBe(35);
    expect(t3.total).toBe(100);
  });

  it('hard-caps score <= 49 when latestProbeFailed is true', () => {
    const score = computeTrustScore({
      proofTier: 'T3-Attested',
      passRate7d: 0.99,
      toolCallF1: 1,
      needleRecallScore: 1,
      zeroSilentFallbackClean: true,
      stalenessMinutes: 2,
      merkleLogConsistent: true,
      latestProbeFailed: true,
    });

    expect(score.total).toBeLessThanOrEqual(49);
    expect(score.total).toBe(49);
    expect(score.cappedByCircuitBreaker).toBe(true);
    expect(score.capReason).toBe('latest-probe-failed');
    expect(score.status).toBe('degraded');
  });

  it('hard-caps score <= 49 when stalenessMinutes > 60', () => {
    const fresh60 = computeTrustScore({
      proofTier: 'T1-Audited',
      passRate7d: 1,
      toolCallF1: 1,
      needleRecallScore: 1,
      zeroSilentFallbackClean: true,
      stalenessMinutes: 60,
      merkleLogConsistent: true,
      latestProbeFailed: false,
    });
    expect(fresh60.cappedByCircuitBreaker).toBe(false);
    expect(fresh60.transparencyScore).toBe(5); // >15m loses freshness points but not circuit-broken
    expect(fresh60.total).toBe(80);

    const stale61 = computeTrustScore({
      proofTier: 'T1-Audited',
      passRate7d: 1,
      toolCallF1: 1,
      needleRecallScore: 1,
      zeroSilentFallbackClean: true,
      stalenessMinutes: 61,
      merkleLogConsistent: true,
      latestProbeFailed: false,
    });
    expect(stale61.total).toBe(49);
    expect(stale61.cappedByCircuitBreaker).toBe(true);
    expect(stale61.capReason).toBe('stale-over-60m');
    expect(stale61.status).toBe('stale');
  });

  it('caps quarantined routes and handles NaN/out-of-range inputs safely', () => {
    const quarantined = computeTrustScore({
      proofTier: 'T1-Audited',
      passRate7d: 1,
      toolCallF1: 1,
      needleRecallScore: 1,
      zeroSilentFallbackClean: true,
      stalenessMinutes: 1,
      merkleLogConsistent: true,
      latestProbeFailed: false,
      quarantined: true,
    });
    expect(quarantined.total).toBeLessThanOrEqual(49);
    expect(quarantined.status).toBe('quarantined');

    const nanSafe = computeTrustScore({
      proofTier: 'T1-Audited',
      passRate7d: Number.NaN,
      toolCallF1: -5,
      needleRecallScore: 99,
      zeroSilentFallbackClean: false,
      stalenessMinutes: Number.NaN,
      merkleLogConsistent: false,
      latestProbeFailed: false,
    });
    expect(Number.isInteger(nanSafe.total)).toBe(true);
    expect(nanSafe.total).toBeLessThanOrEqual(49);
    expect(nanSafe.status).toBe('stale');
  });
});
