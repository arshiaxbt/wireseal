// SPDX-License-Identifier: AGPL-3.0-only
import { createEmptyPassiveModelMetrics, getModelById } from '@wireseal/shared';
import { createGatewayApp } from '../index.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KV_MODELS_HEALTH_KEY, resetCatalogSyncCacheForTests } from '../lib/catalog-sync.js';
import {
  KV_OBSERVATORY_TELEMETRY_KEY,
  resetLiveTelemetryForTests,
} from '../lib/live-telemetry.js';
import {
  executeRoutedInference,
  FAILOVER_FAST_HOP_TTFB_TIMEOUT_MS,
  FAILOVER_STANDARD_HOP_TTFB_TIMEOUT_MS,
  KV_MODELS_STATUS_KEY,
  planRouteExecution,
  resetModelStatusCacheForTests,
  resetSessionAffinityCacheForTests,
  type RouteCandidate,
  type RoutePlan,
} from '../lib/router.js';
import { hedgeDelayMs } from '../lib/hedging.js';
import { createBaseTestEnv, MockKVNamespace } from './helpers.js';

const pairedModel = 'nvidia/nemotron-3.5-lightning:free';
const poolProviders = ['kilo-gateway', 'blockrun'] as const;
const routeTime = Date.UTC(2026, 3, 5);
function poolPlan(kv: MockKVNamespace, overrides: Partial<Parameters<typeof planRouteExecution>[0]> = {}) {
  return planRouteExecution({
    requestedModel: pairedModel + ':fast', allowFallback: false, env: createBaseTestEnv({ GATEWAY_KV: kv }),
    principal: { userId: 'local', apiKeyId: 'local', isPlayground: false, isLiveProof: false, zdrOnly: false },
    nowMs: routeTime,
    resolveUserCredentials: async () => poolProviders.map(provider => ({
      provider, keyLabel: 'keyless', apiKey: crypto.randomUUID(), quotaSource: 'zero-signup-cloud' as const,
    })),
    ...overrides,
  });
}

function makeOkResponse(model: string): Response {
  return new Response(
    JSON.stringify({
      id: 'chatcmpl_v91',
      object: 'chat.completion',
      created: 1_798_000_000,
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'fast reply' },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

function buildPlan(candidates: RouteCandidate[], overrides: Partial<RoutePlan> = {}): RoutePlan {
  return {
    requestedModelId: 'wireseal/never-stop',
    targetModel: candidates[0]!.model,
    isSemanticAlias: true,
    allowFallback: true,
    neverStop: true,
    zdrOnly: false,
    candidates,
    ...overrides,
  };
}

function makeCandidate(modelId: string, provider: string, apiKey = 'test-key'): RouteCandidate {
  const model = getModelById(modelId)!;
  const route = model.routes.find((r) => r.provider === provider)!;
  return {
    model,
    route,
    apiKey,
    keyLabel: 'default',
    quotaSource: provider === 'kilo-gateway' ? 'zero-signup-cloud' : 'byok',
    proofTier: 'T1-Audited',
    isFallbackModel: false,
  };
}

describe('v91: wireseal/never-stop fast-failover TTFB caps and live-speed routing', () => {
  beforeEach(() => {
    resetModelStatusCacheForTests();
    resetSessionAffinityCacheForTests();
    resetCatalogSyncCacheForTests();
    resetLiveTelemetryForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('caps non-final trivial hop at 8s (instead of 40s) and fails over cleanly to the next fast candidate', async () => {
    vi.useFakeTimers();
    const env = createBaseTestEnv();
    const nowMs = Date.parse('2026-12-27T08:50:00.000Z');
    const c1 = makeCandidate('nvidia/nemotron-3.5-lightning:free', 'openrouter', 'sk-or-test');
    const c2 = makeCandidate('nvidia/nemotron-3.5-lightning:free', 'kilo-gateway', 'keyless');

    let calls = 0;
    let firstElapsedMs = 0;
    const t0 = Date.now();
    const promise = executeRoutedInference({
      plan: buildPlan([c1, c2], { routeTier: 'trivial' }),
      request: {
        model: 'wireseal/never-stop',
        stream: false,
        messages: [{ role: 'user', content: 'hi' }],
      },
      env,
      nowMs,
      fetchImpl: async (_input, init) => {
        calls++;
        if (calls === 1) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              firstElapsedMs = Date.now() - t0;
              reject(new DOMException('Aborted', 'AbortError'));
            });
          });
        }
        return makeOkResponse('nvidia/nemotron-3.5-lightning:free');
      },
    });

    await vi.advanceTimersByTimeAsync(FAILOVER_FAST_HOP_TTFB_TIMEOUT_MS + 100);
    const res = await promise;
    expect(calls).toBe(2);
    expect(firstElapsedMs).toBe(FAILOVER_FAST_HOP_TTFB_TIMEOUT_MS);
    expect(res.candidate.route.provider).toBe('kilo-gateway');
    expect(res.failoverCount).toBe(1);
  });

  it('caps non-final reasoning/standard hop at 12s while preserving full 40s TTFB timeout on pinned single-candidate nemotron-3.5-lightning:free', async () => {
    vi.useFakeTimers();
    const env = createBaseTestEnv();
    const nowMs = Date.parse('2026-12-27T08:50:00.000Z');
    const c1 = makeCandidate('nvidia/nemotron-3.5-lightning:free', 'openrouter', 'sk-or-test');
    const c2 = makeCandidate('deepseek/deepseek-v4.1-flash-1017', 'kado', 'kado-test');

    let calls = 0;
    let firstElapsedMs = 0;
    let t0 = Date.now();
    const chainPromise = executeRoutedInference({
      plan: buildPlan([c1, c2], { routeTier: 'frontier' }),
      request: {
        model: 'wireseal/never-stop',
        stream: false,
        reasoning_effort: 'high',
        messages: [{ role: 'user', content: 'analyze race condition' }],
      },
      env,
      nowMs,
      fetchImpl: async (_input, init) => {
        calls++;
        if (calls === 1) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              firstElapsedMs = Date.now() - t0;
              reject(new DOMException('Aborted', 'AbortError'));
            });
          });
        }
        return makeOkResponse('deepseek/deepseek-v4.1-flash-1017');
      },
    });

    await vi.advanceTimersByTimeAsync(FAILOVER_STANDARD_HOP_TTFB_TIMEOUT_MS + 100);
    const chainRes = await chainPromise;
    expect(calls).toBe(2);
    expect(firstElapsedMs).toBe(FAILOVER_STANDARD_HOP_TTFB_TIMEOUT_MS);
    expect(chainRes.candidate.route.provider).toBe('kado');

    // Pinned single-candidate request MUST keep full 40,000ms slowTtfbMs budget!
    let pinnedAbortedAt = 0;
    t0 = Date.now();
    const pinnedPromise = executeRoutedInference({
      plan: buildPlan([c1], {
        requestedModelId: 'nvidia/nemotron-3.5-lightning:free',
        isSemanticAlias: false,
        allowFallback: false,
        neverStop: false,
        routeTier: undefined,
      }),
      request: {
        model: 'nvidia/nemotron-3.5-lightning:free',
        stream: false,
        messages: [{ role: 'user', content: 'pinned call' }],
      },
      env,
      nowMs,
      fetchImpl: async (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            pinnedAbortedAt = Date.now() - t0;
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    });
    const pinnedRejection = expect(pinnedPromise).rejects.toMatchObject({
      status: 503,
      code: 'upstream_ttfb_timeout',
    });

    await vi.advanceTimersByTimeAsync(39_000);
    expect(pinnedAbortedAt).toBe(0);
    await vi.advanceTimersByTimeAsync(1_500);
    await pinnedRejection;
    expect(pinnedAbortedAt).toBe(40_000);
  });

  it('ranks speed above a soft hint but keeps explicit pool order on a pinned model', async () => {
    const kv = new MockKVNamespace();
    const preferred = await poolPlan(kv, {
      principal: { userId: 'local', apiKeyId: 'local', isPlayground: false, isLiveProof: false,
        zdrOnly: false, preferredProvider: 'blockrun' },
    });
    const ordered = await poolPlan(kv, { providerPrefs: { order: ['blockrun'] } });
    expect(preferred.candidates.map(c => c.route.provider)).toEqual(['kilo-gateway', 'blockrun']);
    expect(ordered.candidates.map(c => c.route.provider)).toEqual(['blockrun', 'kilo-gateway']);
    for (const plan of [preferred, ordered]) {
      expect(plan.candidates.every(c => c.model.id === pairedModel)).toBe(true);
      expect(plan.fast).toBe(true);
    }
  });

  it.each(['synthetic-zero-signup', 'passive-gateway'])('does not re-promote a degraded pool under :fast (%s)', async checkSource => {
    const kv = new MockKVNamespace();
    const lastCheckedAt = new Date(routeTime).toISOString();
    const health = { consecutivePasses: 0, consecutiveFailures: 2, lastCheckedAt };
    const routes = Object.fromEntries(getModelById(pairedModel)!.routes
      .filter(r => poolProviders.some(id => r.provider === id))
      .map(r => {
        const routeKey = r.provider + ':' + r.upstreamModelId;
        return [routeKey, { ...health, routeKey, state: r.provider === 'kilo-gateway' ? 'degraded' : 'healthy',
          checkSource, credentialClass: 'zero-signup', lastLatencyMs: r.provider === 'kilo-gateway' ? 12_000 : 80 }];
      }));
    kv.seed(KV_MODELS_HEALTH_KEY, {
      version: 1, updatedAt: lastCheckedAt, probesExecuted: 1,
      models: { [pairedModel]: { ...health, modelId: pairedModel, state: 'healthy', healthyRoutes: 1, totalRoutes: 2, routes } },
    });
    const plan = await poolPlan(kv);
    expect(plan.candidates.map(c => c.healthState)).toEqual(['healthy', 'degraded']);
    expect(plan.candidates.map(c => c.route.provider)).toEqual(['blockrun', 'kilo-gateway']);
    if (checkSource === 'synthetic-zero-signup') {
      expect(plan.candidates.map(c => c.estimatedTtftMs)).toEqual([undefined, undefined]);
      expect(plan.candidates.map(c => hedgeDelayMs(c))).toEqual([2200, 4500]);
    }
    const aged = await poolPlan(kv, { nowMs: routeTime + 86_400_000 });
    expect(aged.candidates.map(c => c.healthState)).toEqual(['healthy', 'degraded']);
    expect(aged.candidates.map(c => c.estimatedTtftMs)).toEqual([undefined, undefined]);
    expect(aged.candidates.map(c => hedgeDelayMs(c))).toEqual([2200, 2200]);
    await expect(poolPlan(kv, { requestedModel: pairedModel + ':fast:zdr' }))
      .rejects.toMatchObject({ status: 422, code: 'zdr_route_unavailable' });
  });

  it('prefers fast live-telemetry providers over slow OpenRouter on wireseal/never-stop', async () => {
    const kv = new MockKVNamespace();
    const nowMs = Date.parse('2026-12-27T08:50:00.000Z');
    const bucket = (p50TtftMs: number, count: number) => ({
      calls24h: count,
      successes24h: count,
      rateLimit429Count24h: 0,
      balance402Count24h: 0,
      error5xxCount24h: 0,
      totalLatencyMs: p50TtftMs * count,
      totalOutputTokens: 200 * count,
      ttftSamplesMs: Array.from({ length: count }, () => p50TtftMs),
      tokPerSecSamples: Array.from({ length: count }, () => 80),
      lastObservedAt: new Date(nowMs - 60_000).toISOString(),
    });
    await kv.put(
      KV_OBSERVATORY_TELEMETRY_KEY,
      JSON.stringify({
        version: 1,
        updatedAt: new Date(nowMs - 60_000).toISOString(),
        windowStartMs: nowMs - 3_600_000,
        providers: {
          openrouter: bucket(12_000, 10),
          'kilo-gateway': bucket(1_800, 10),
          kado: bucket(1_500, 10),
        },
        modelProviders: {},
      }),
    );

    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const plan = await planRouteExecution({
      requestedModel: 'wireseal/never-stop',
      allowFallback: true,
      principal: {
        userId: 'user_v91_speed',
        apiKeyId: 'key_v91',
        isPlayground: false,
        isLiveProof: false,
        zdrOnly: false,
      },
      env,
      nowMs,
      complexityInput: {
        messages: [{ role: 'user', content: 'Say hello.' }],
      },
      resolveUserCredentials: async () => [
        { provider: 'openrouter', keyLabel: 'default', apiKey: 'sk-or-test', quotaSource: 'oauth-openrouter' },
        { provider: 'kilo-gateway', keyLabel: 'keyless', apiKey: 'keyless', quotaSource: 'zero-signup-cloud' },
        { provider: 'kado', keyLabel: 'default', apiKey: 'kado_live_test', quotaSource: 'oauth-kado' },
      ],
    });

    expect(plan.candidates.length).toBeGreaterThan(1);
    expect(plan.candidates[0]!.route.provider).toBe('kado');
    expect(plan.candidates[0]!.route.provider).not.toBe('openrouter');
  });

  it.each([
    [3, 0, 0, null], [2, 80, 0, null], [3, 80, -1, null], [3, 80, 86_400_000, null],
    [3, 1_800, 86_399_999, 1_800],
  ] as const)('checks model timing before hedging (%i calls, %i ms, age %i)', async (calls, ttft, age, expected) => {
    const kv = new MockKVNamespace();
    const now = new Date(routeTime).toISOString();
    kv.seed(KV_MODELS_STATUS_KEY, { updatedAt: now, [pairedModel]: {
      modelId: pairedModel, activeProvider: poolProviders[0], verificationState: 'traffic-observed',
      liveAvailable: true, trustScore: null, quantization: null, latestReceiptId: null, latestReceiptAt: now,
      passive: { ...createEmptyPassiveModelMetrics(), observedCalls24h: calls, successCount24h: calls,
        p50TtftMs: ttft, lastObservedAt: new Date(routeTime - age).toISOString() },
    } });
    const plan = await poolPlan(kv);
    expect(plan.candidates).toHaveLength(2);
    expect.soft(plan.candidates[0]?.estimatedTtftMs).toBe(expected ?? undefined);
    expect.soft(hedgeDelayMs(plan.candidates[0]!)).toBe(expected ?? 2_200);
    if (expected !== null) {
      const expired = await poolPlan(kv, { nowMs: routeTime + 1 });
      expect.soft(expired.candidates[0]?.estimatedTtftMs).toBeUndefined();
    }
    const app = createGatewayApp({ now: () => routeTime, fetchImpl: async () => new Response(null, { status: 503 }) });
    const res = await app.request('/v1/models?include_offline=true', {}, createBaseTestEnv({ GATEWAY_KV: kv }));
    const { data } = await res.json() as { data: { id: string; x_live_ttft_ms: number | null }[] };
    expect(data.find(row => row.id === pairedModel)?.x_live_ttft_ms).toBe(expected);
  });
});
