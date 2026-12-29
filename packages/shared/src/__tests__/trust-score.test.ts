// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import {
  applyChallengeScoreStaleness,
  computeTrustScore,
  createEmptyPassiveModelMetrics,
  HourlyMetricBucketSchema,
  IncidentRecordSchema,
  ModelHealthSnapshotV1Schema,
  ModelStatusRecordSchema,
  parseModelHealthSnapshotV1,
  PassiveModelMetricsSchema,
  QuantizationSummarySchema,
  TrustScoreBreakdownSchema,
  VerificationStateSchema,
} from '../index.js';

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

  it('ages freshness on low capped scores without erasing the original reason', () => {
    const input = {
      proofTier: 'T1-Audited' as const, passRate7d: 0, toolCallF1: 0, needleRecallScore: 0,
      zeroSilentFallbackClean: false, stalenessMinutes: 5, merkleLogConsistent: true, latestProbeFailed: true,
    };
    for (const quarantined of [false, true]) {
      const fresh = computeTrustScore({ ...input, quarantined });
      const aged = applyChallengeScoreStaleness(fresh, 90, { previousEvaluatedAgeMinutes: 5 });
      expect(aged).toEqual(computeTrustScore({ ...input, quarantined, stalenessMinutes: 90 }));
      expect(applyChallengeScoreStaleness(aged, 120, { previousEvaluatedAgeMinutes: 90 })).toEqual(aged);
    }
    const stale = computeTrustScore({ ...input, latestProbeFailed: false, stalenessMinutes: 90 });
    expect(applyChallengeScoreStaleness(stale, 120)).toEqual(stale);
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

  it('validates V3.0 honest verification states, passive telemetry, quantization, ModelStatusRecord, and IncidentRecord', () => {
    for (const state of ['catalog-live', 'traffic-observed', 'challenge-verified', 'offline']) {
      expect(VerificationStateSchema.parse(state)).toBe(state);
    }

    const emptyPassive = createEmptyPassiveModelMetrics();
    expect(PassiveModelMetricsSchema.parse(emptyPassive)).toEqual(emptyPassive);

    const quant = QuantizationSummarySchema.parse({
      unknownPct: 10,
      fourBitPct: 20,
      fp8PlusPct: 70,
      endpointCount: 4,
      uptime30mPct: 99.5,
      updatedAt: '2026-12-21T12:00:00.000Z',
    });

    const statusRecord = ModelStatusRecordSchema.parse({
      modelId: 'z-ai/glm-5.3:free',
      liveAvailable: true,
      verificationState: 'traffic-observed',
      trustScore: null,
      passive: {
        ...emptyPassive,
        observedCalls24h: 12,
        successCount24h: 12,
        p50TtftMs: 145,
        p50TokPerSec: 84.2,
        modelMatchPct: 100,
        toolSafetyPct: 100,
        lastObservedAt: '2026-12-21T11:55:00.000Z',
      },
      quantization: quant,
      latestReceiptId: 'rcpt_abcdefghijklmnopqrstuvwx',
      latestReceiptAt: '2026-12-21T11:55:00.000Z',
      activeProvider: 'openrouter',
    });
    expect(statusRecord.verificationState).toBe('traffic-observed');
    expect(statusRecord.trustScore).toBeNull();

    const incident = IncidentRecordSchema.parse({
      id: 'inc_swap_rcpt_abcdefghijklmnopqrstuvwx',
      type: 'silent-swap',
      modelId: 'z-ai/glm-5.3:free',
      provider: 'openrouter',
      upstreamOrigin: 'https://openrouter.ai',
      upstreamModelRequested: 'z-ai/glm-5.3:free',
      upstreamModelReturned: 'cheap/other-7b',
      receiptId: 'rcpt_abcdefghijklmnopqrstuvwx',
      detail: 'Upstream returned a different model ID than requested',
      createdAt: '2026-12-21T11:58:00.000Z',
    });
    expect(incident.type).toBe('silent-swap');

    // V3.2 optional hourly24h buckets on ModelStatusRecordSchema (max 24)
    const bucket = HourlyMetricBucketSchema.parse({
      hourUtc: '2026-12-21T17:00:00Z',
      calls: 10,
      okCalls: 9,
      okRate: 0.9,
      p50TtftMs: 120.5,
      p50TokPerSec: 94.2,
    });
    const withHourly = ModelStatusRecordSchema.parse({
      ...statusRecord,
      hourly24h: [bucket],
    });
    expect(withHourly.hourly24h).toEqual([bucket]);

    // Rejects > 24 hourly buckets
    const tooManyBuckets = Array.from({ length: 25 }, (_, i) => ({
      hourUtc: `2026-12-21T${String(i % 24).padStart(2, '0')}:00:00Z`,
      calls: 1,
      okCalls: 1,
      okRate: 1,
      p50TtftMs: 100,
      p50TokPerSec: 80,
    }));
    expect(() =>
      ModelStatusRecordSchema.parse({
        ...statusRecord,
        hourly24h: tooManyBuckets,
      }),
    ).toThrow();
  });

  it('rebuilds public route summaries from known codes and retains the original object', () => {
    const updatedAt = '2026-12-25T09:00:00.000Z';
    const route = {
      state: 'pruned', consecutivePasses: 0, consecutiveFailures: 3, lastCheckedAt: updatedAt,
      routeKey: 'groq:example', lastErrorCode: 'upstream_200_error_402',
      lastErrorMessage: 'fixture-detail', checkSource: 'passive-gateway',
    };
    const raw = {
      version: 1, updatedAt, probesExecuted: 0,
      models: { example: {
        state: 'pruned', consecutivePasses: 0, consecutiveFailures: 3, lastCheckedAt: updatedAt, modelId: 'example', healthyRoutes: 0, totalRoutes: 1,
        prunedReason: 'fixture-detail', routes: { [route.routeKey]: route },
      } },
    };
    const publicSnapshot = parseModelHealthSnapshotV1(raw);
    expect(publicSnapshot?.models.example?.prunedReason).toContain('upstream_402');
    expect(JSON.stringify(publicSnapshot)).not.toContain('fixture-detail');
    expect(route.lastErrorMessage).toBe('fixture-detail');
    expect(parseModelHealthSnapshotV1({ ...raw, updatedAt: 'bad' })).toBeNull();
  });

  it('validates ModelHealthSnapshotV1Schema for continuous route-first hysteresis health tracking', () => {
    const snapshot = ModelHealthSnapshotV1Schema.parse({
      version: 1,
      updatedAt: '2026-12-25T09:00:00.000Z',
      probesExecuted: 6,
      models: {
        'nvidia/nemotron-3.5-lightning:free': {
          modelId: 'nvidia/nemotron-3.5-lightning:free',
          state: 'healthy',
          healthyRoutes: 7,
          totalRoutes: 8,
          consecutivePasses: 3,
          consecutiveFailures: 0,
          lastCheckedAt: '2026-12-25T09:00:00.000Z',
          routes: {
            'blockrun:nvidia/nemotron-3.5-lightning': {
              routeKey: 'blockrun:nvidia/nemotron-3.5-lightning',
              state: 'pruned',
              consecutivePasses: 0,
              consecutiveFailures: 2,
              lastCheckedAt: '2026-12-25T09:00:00.000Z',
              lastErrorCode: 'silent_swap',
              lastErrorMessage: 'Upstream swapped model to nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
              lastLatencyMs: 620,
              checkSource: 'synthetic-zero-signup',
            },
          },
        },
      },
    });
    expect(snapshot.version).toBe(1);
    expect(snapshot.models['nvidia/nemotron-3.5-lightning:free']?.state).toBe('healthy');
    expect(
      snapshot.models['nvidia/nemotron-3.5-lightning:free']?.routes[
        'blockrun:nvidia/nemotron-3.5-lightning'
      ]?.state,
    ).toBe('pruned');
  });
});
