// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  KV_PROVIDER_MANUAL_PAUSES_KEY,
  getModelById,
  ModelHealthSnapshotV1Schema,
  ModelStatusRecordSchema,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
} from '@wireseal/shared';
import { describe, expect, it, vi } from 'vitest';
import { KV_CATALOG_LIVE_KEY, KV_PROVIDER_OUTAGES_KEY } from '../cron/compactor.js';
import { KV_MODELS_STATUS_KEY } from '../merkle-publisher.js';
import {
  KV_MODELS_HEALTH_KEY,
  KV_OBSERVATORY_TELEMETRY_KEY,
  makeRouteKey,
  parseModelsHealthSnapshot,
  parsePassiveTelemetryObservations,
  reconcileModelHealthSnapshot,
  transitionRouteHealth,
} from '../probes/health-state.js';
import {
  buildZeroSignupProbeTargets,
  DEFAULT_ACTIVE_PROBE_CAP,
  executeZeroSignupE2EProbe,
  readManualProviderPauses,
  runZeroSignupHealthSweep,
  selectRotatingProbeBatch,
} from '../probes/runner.js';
import { CRON_COMPACT_BATCH, runScheduledTask } from '../scheduler.js';
import type { VerifierEnv } from '../types.js';
import {
  createInstrumentedKV,
  createTestD1ReceiptStore,
  createTestEd25519Fixture,
} from './test-helpers.js';

describe('Continuous E2E Health Testing & Route-First Hysteresis State Machine', () => {
  it('distinguishes a missing pause record from a corrupt or stalled binding', async () => {
    const kv = createInstrumentedKV();
    const env = { ENVIRONMENT: 'test', GATEWAY_KV: kv };
    expect(await readManualProviderPauses(env)).toEqual(new Set());
    for (const raw of ['{', 'null', '{"providers":[]}', '{"providers":{"blockrun":{"expiresAtMs":false}}}']) {
      await kv.put(KV_PROVIDER_MANUAL_PAUSES_KEY, raw);
      expect(await readManualProviderPauses(env)).toBeNull();
    }
    vi.useFakeTimers();
    try {
      kv.get = () => new Promise(() => {});
      const pending = readManualProviderPauses(env);
      await vi.advanceTimersByTimeAsync(1_501);
      expect(await pending).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('respects manual pauses without spending a probe slot or marking a provider unhealthy', async () => {
    const kv = createInstrumentedKV();
    const env = { ENVIRONMENT: 'test', GATEWAY_KV: kv };
    const nowMs = Date.now();
    const targets = buildZeroSignupProbeTargets();
    const first = targets.find(t => t.route.provider === 'kilo-gateway')!;
    const second = targets.find(t => t.route.provider === 'blockrun')!;
    const invoked: string[] = [];
    const invoker = {
      async invoke(req: { provider: string }): Promise<never> {
        invoked.push(req.provider);
        throw new Error('test response');
      },
    };
    const pause = { detectedAtMs: nowMs, expiresAtMs: nowMs + 60_000, reason: 'maintenance' };
    await kv.put(KV_PROVIDER_MANUAL_PAUSES_KEY, JSON.stringify({
      version: 1, providers: { [first.route.provider]: pause },
    }));
    const sweep = (list: typeof targets, time = nowMs) => runZeroSignupHealthSweep({
      env, models: [first.model, second.model], targetsOverride: list,
      invoker, maxProbes: 1, nowMs: time,
    });
    const result = await sweep([first]);
    expect(result.probesExecuted).toBe(0);
    expect(result.newlyPrunedRoutes).toBe(0);
    expect(result.outageProviders).toEqual(new Set());
    expect(invoked).toEqual([]);
    await kv.put(KV_PROVIDER_OUTAGES_KEY, JSON.stringify({ providers: { [second.route.provider]: pause } }));
    await sweep([first, second]);
    expect(invoked).toEqual([second.route.provider]);
    await sweep([first], pause.expiresAtMs);
    expect(invoked).toEqual([second.route.provider, first.route.provider]);
  });

  it('drops free-form passive diagnostics before published health reconciliation', () => {
    const { model, route, routeKey } = buildZeroSignupProbeTargets()[0]!;
    const nowIso = '2026-03-05T00:00:00.000Z';
    const observations = parsePassiveTelemetryObservations(JSON.stringify({
      modelProviders: { [model.id + '::' + route.provider]: {
        lastObservedAt: nowIso, calls24h: 4, consecutiveFailures: 4,
        lastErrorCode: 'upstream_200_rate_limited', lastErrorMessage: 'fixture-detail',
      } },
    }));
    expect(observations[0]?.lastErrorCode).toBe('upstream_429');
    expect(JSON.stringify(observations)).not.toContain('fixture-detail');
    const { snapshot } = reconcileModelHealthSnapshot({
      models: [{ ...model, routes: [route] }], probeOutcomes: [], probesExecuted: 0,
      offlineProviders: new Set(), nowIso, previous: null, passiveObservations: observations,
    });
    expect(snapshot.models[model.id]?.routes[routeKey]?.state).toBe('pruned');
    const cached = JSON.stringify(snapshot).replaceAll('upstream_429', 'fixture-detail');
    const parsed = parseModelsHealthSnapshot(cached);
    expect(parsed?.models[model.id]?.state).toBe('pruned');
    expect(JSON.stringify(parsed)).not.toContain('fixture-detail');
  });

  it('uses the gateway streak for shared passive failures and ignores duplicate active checks', () => {
    const { model, routeKey } = buildZeroSignupProbeTargets().find(t => t.route.provider === 'kilo-gateway')!;
    const iso = (step: number) => new Date(Date.UTC(2026, 0, 1, 0, step)).toISOString();
    const base = { models: [model], probeOutcomes: [], probesExecuted: 0, offlineProviders: new Set<never>() };
    const observe = (lastObservedAt: string, consecutiveFailures: number) =>
      parsePassiveTelemetryObservations(JSON.stringify({
        modelProviders: { [model.id + '::kilo-gateway']: {
          lastObservedAt, calls24h: 50, successes24h: 34, consecutiveFailures, lastErrorCode: 'upstream_5xx',
        } },
      }));
    let previous = null;
    for (const [step, failures] of [1, 1, 2, 3].entries()) {
      const { snapshot } = reconcileModelHealthSnapshot({
        ...base, previous, nowIso: iso(step), passiveObservations: observe(iso(step), failures),
      });
      expect(snapshot.models[model.id]?.routes[routeKey]).toMatchObject({
        consecutiveFailures: failures, state: failures < 3 ? 'degraded' : 'pruned',
      });
      previous = snapshot;
    }
    const recovered = reconcileModelHealthSnapshot({
      ...base, previous, nowIso: iso(5), passiveObservations: [],
      probeOutcomes: [5, 5, 4].map(step => ({
        modelId: model.id, routeKey, checkedAt: iso(step), passed: true, checkSource: 'synthetic-zero-signup' as const,
      })),
    });
    expect(recovered.snapshot.models[model.id]?.routes[routeKey]).toMatchObject({
      state: 'pruned', consecutivePasses: 1, lastCheckedAt: iso(5),
    });
    expect(observe('2026-01-01', 1)).toEqual([]);
    expect(observe(iso(5), Number.MAX_VALUE)).toEqual([]);
  });

  it.each([-86_400_000, 3_600_000])('ignores out-of-window passive pool failures (offset %i) before the next probe', offset => {
    const { model, routeKey } = buildZeroSignupProbeTargets().find(t => t.route.provider === 'kilo-gateway')!;
    const start = Date.UTC(2026, 0, 1);
    const iso = (ms: number) => new Date(start + ms).toISOString();
    const options = { models: [model], offlineProviders: new Set<never>() };
    const first = reconcileModelHealthSnapshot({
      ...options, previous: null, probeOutcomes: [], probesExecuted: 0, nowIso: iso(0),
      passiveObservations: parsePassiveTelemetryObservations(JSON.stringify({
        modelProviders: { [model.id + '::kilo-gateway']: {
          lastObservedAt: iso(offset), calls24h: 4, consecutiveFailures: 4, lastErrorCode: 'upstream_5xx',
          quotaSource: 'zero-signup-cloud',
        } },
      })),
    });
    const checkedAt = iso(900_000);
    const second = reconcileModelHealthSnapshot({
      ...options, previous: first.snapshot, nowIso: checkedAt, probesExecuted: 1, passiveObservations: [],
      probeOutcomes: [{ modelId: model.id, routeKey, checkedAt, passed: true, checkSource: 'synthetic-zero-signup' }],
    });
    expect(second.snapshot.models[model.id]?.routes[routeKey]).toMatchObject({
      lastCheckedAt: checkedAt, state: 'healthy', consecutivePasses: 1,
    });
    expect(first.newlyPrunedRoutes).toBe(0);
  });

  it('ignores a personal quota cooldown on a provider that also supports keyless traffic', async () => {
    const kv = createInstrumentedKV();
    const target = buildZeroSignupProbeTargets().find(t => t.route.provider === 'kilo-gateway')!;
    const nowMs = Date.parse('2026-03-05T00:00:00Z');
    const sweep = async (quotaSource: string) => {
      kv.store.set(KV_OBSERVATORY_TELEMETRY_KEY, JSON.stringify({
        version: 1, providers: {}, windowStartMs: nowMs, updatedAt: new Date(nowMs).toISOString(),
        modelProviders: { [target.model.id + '::kilo-gateway']: {
          calls24h: 4, successes24h: 0, rateLimit429Count24h: 4, consecutiveFailures: 4,
          lastErrorCode: 'upstream_429', quotaSource, lastObservedAt: new Date(nowMs).toISOString(),
        } },
      }));
      const { snapshot } = await runZeroSignupHealthSweep({
        env: { ENVIRONMENT: 'test', GATEWAY_KV: kv }, models: [target.model], nowMs,
      });
      return snapshot.models[target.model.id]?.routes[target.routeKey];
    };
    expect((await sweep('byok'))?.consecutiveFailures ?? 0).toBe(0);
    expect((await sweep('zero-signup-cloud'))?.consecutiveFailures).toBeGreaterThan(0);
  });

  it('persists personal Kilo structural failures through half-open recovery', () => {
    const { model, routeKey } = buildZeroSignupProbeTargets().find(t => t.route.provider === 'kilo-gateway')!;
    const start = Date.now();
    const nowIso = new Date(start).toISOString();
    const passiveObservations = parsePassiveTelemetryObservations(JSON.stringify({
      modelProviders: { [model.id + '::kilo-gateway']: {
        calls24h: 1, consecutiveFailures: 1, lastErrorCode: 'silent_swap',
        quotaSource: 'oauth-kilo', lastObservedAt: nowIso,
      } },
    }));
    const options = { models: [model], passiveObservations, probeOutcomes: [], probesExecuted: 0,
      offlineProviders: new Set<never>(), nowIso };
    const first = reconcileModelHealthSnapshot({ ...options, previous: null }).snapshot;
    expect(first.models[model.id]?.routes[routeKey]).toMatchObject({ state: 'pruned', credentialClass: 'personal' });
    const next = reconcileModelHealthSnapshot({ ...options, previous: parseModelsHealthSnapshot(JSON.stringify(first)),
      nowIso: new Date(start + 7_200_000).toISOString() }).snapshot;
    expect(next.models[model.id]?.routes[routeKey]).toMatchObject({ state: 'degraded', credentialClass: 'personal' });
    const recovered = reconcileModelHealthSnapshot({ ...options, previous: next,
      nowIso: new Date(start + 9_000_000).toISOString() }).snapshot;
    expect(recovered.models[model.id]?.routes[routeKey]?.state).toBe('healthy');
  });

  it('reports the probe result without waiting indefinitely for a health write', async () => {
    const kv = createInstrumentedKV();
    const target = buildZeroSignupProbeTargets(ALL_MODELS).find(t => t.route.provider === 'kilo-gateway')!;
    const put = vi.spyOn(kv, 'put').mockImplementation(() => new Promise(() => {}));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const job = runZeroSignupHealthSweep({
        env: { ENVIRONMENT: 'test', GATEWAY_KV: kv }, targetsOverride: [target],
        fetchFn: async () => new Response(null, { status: 503 }),
      });
      await vi.advanceTimersByTimeAsync(1_501);
      expect(put).toHaveBeenCalledTimes(1);
      expect(await Promise.race([job, Promise.resolve(null)])).toMatchObject({
        probesExecuted: 1, kvWrites: 0,
      });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves stored health on a failed KV read even when the probe batch completes', async () => {
    const kv = createInstrumentedKV();
    const target = buildZeroSignupProbeTargets(ALL_MODELS).find(t => t.route.provider === 'kilo-gateway')!;
    const env = { ENVIRONMENT: 'test', GATEWAY_KV: kv };
    const sweep = () => runZeroSignupHealthSweep({
      env, targetsOverride: [target], fetchFn: async () => new Response(null, { status: 503 }),
    });
    const first = await sweep();
    expect(first.kvWrites).toBe(1);
    const previous = kv.store.get(KV_MODELS_HEALTH_KEY);
    kv.get = async (key) => {
      if (key === KV_MODELS_HEALTH_KEY) throw new Error('KV unavailable');
      return kv.store.get(key) ?? null;
    };
    expect(await sweep()).toMatchObject({ inputsUnavailable: true, kvWrites: 0, probesExecuted: 1 });
    // A health read failure still allows probes. Losing the pause list as well must stop dispatch.
    kv.get = () => { throw new Error('KV binding unavailable'); };
    expect(await sweep()).toMatchObject({ inputsUnavailable: true, kvWrites: 0, probesExecuted: 0 });
    expect(kv.store.get(KV_MODELS_HEALTH_KEY)).toEqual(previous);
  });

  it('transitions route health with exact hysteresis: 1 fail -> degraded, 2 fails -> pruned, 3 passes -> healthy', () => {
    const modelId = 'stepfun-ai/step-5-preview';
    const routeKey = 'blockrun:stepfun/step-5-preview';

    // 1st failure: healthy -> degraded
    const afterFail1 = transitionRouteHealth(undefined, {
      modelId,
      routeKey,
      passed: false,
      checkedAt: '2026-12-25T10:00:00.000Z',
      checkSource: 'synthetic-zero-signup',
      errorCode: 'upstream_429',
      errorMessage: 'Rate limited',
    });
    expect(afterFail1.state).toBe('degraded');
    expect(afterFail1.consecutiveFailures).toBe(1);
    expect(afterFail1.consecutivePasses).toBe(0);

    // 2nd consecutive failure: degraded -> pruned
    const afterFail2 = transitionRouteHealth(afterFail1, {
      modelId,
      routeKey,
      passed: false,
      checkedAt: '2026-12-25T10:15:00.000Z',
      checkSource: 'synthetic-zero-signup',
      errorCode: 'upstream_429',
      errorMessage: 'Rate limited again',
    });
    expect(afterFail2.state).toBe('pruned');
    expect(afterFail2.consecutiveFailures).toBe(2);
    expect(afterFail2.consecutivePasses).toBe(0);

    // 1st recovery pass: MUST remain pruned!
    const afterPass1 = transitionRouteHealth(afterFail2, {
      modelId,
      routeKey,
      passed: true,
      checkedAt: '2026-12-25T10:30:00.000Z',
      checkSource: 'synthetic-zero-signup',
      latencyMs: 220,
    });
    expect(afterPass1.state).toBe('pruned');
    expect(afterPass1.consecutivePasses).toBe(1);
    expect(afterPass1.consecutiveFailures).toBe(0);

    // 2nd recovery pass: MUST still remain pruned!
    const afterPass2 = transitionRouteHealth(afterPass1, {
      modelId,
      routeKey,
      passed: true,
      checkedAt: '2026-12-25T10:45:00.000Z',
      checkSource: 'synthetic-zero-signup',
      latencyMs: 210,
    });
    expect(afterPass2.state).toBe('pruned');
    expect(afterPass2.consecutivePasses).toBe(2);

    // Failure during recovery resets consecutivePasses to 0 and keeps pruned
    const relapse = transitionRouteHealth(afterPass2, {
      modelId,
      routeKey,
      passed: false,
      checkedAt: '2026-12-25T11:00:00.000Z',
      checkSource: 'synthetic-zero-signup',
      errorCode: 'timeout',
    });
    expect(relapse.state).toBe('pruned');
    expect(relapse.consecutivePasses).toBe(0);
    expect(relapse.consecutiveFailures).toBe(1);

    // 3 consecutive passes across separate check cycles -> re-enabled (healthy)!
    const p1 = transitionRouteHealth(relapse, {
      modelId,
      routeKey,
      passed: true,
      checkedAt: '2026-12-25T11:15:00.000Z',
      checkSource: 'synthetic-zero-signup',
    });
    const p2 = transitionRouteHealth(p1, {
      modelId,
      routeKey,
      passed: true,
      checkedAt: '2026-12-25T11:30:00.000Z',
      checkSource: 'synthetic-zero-signup',
    });
    const p3 = transitionRouteHealth(p2, {
      modelId,
      routeKey,
      passed: true,
      checkedAt: '2026-12-25T11:45:00.000Z',
      checkSource: 'synthetic-zero-signup',
      latencyMs: 180,
    });
    expect(p1.state).toBe('pruned');
    expect(p2.state).toBe('pruned');
    expect(p3.state).toBe('healthy');
    expect(p3.consecutivePasses).toBe(3);
    expect(p3.lastErrorCode).toBeUndefined();
    expect(p3.lastErrorMessage).toBeUndefined();

    // Confirmed 402 paid-flip / 503 / 410 / silent_swap (including all Gateway 402 codes) prunes immediately on 1st failure
    for (const immediateCode of [
      'upstream_402',
      'upstream_402_balance_exhausted',
      'upstream_200_error_402',
      'upstream_payment_required',
      'upstream_503',
      'upstream_410',
      'silent_swap',
    ]) {
      const immediatePruned = transitionRouteHealth(p3, {
        modelId,
        routeKey,
        passed: false,
        checkedAt: '2026-12-25T12:00:00.000Z',
        checkSource: 'synthetic-zero-signup',
        errorCode: immediateCode,
      });
      expect(immediatePruned.state).toBe('pruned');
    }
  });

  it('prunes ONLY the failing route on multi-route models (never hiding healthy openrouter/nim/kilo routes) and prunes model ONLY when healthyRoutes === 0', () => {
    const lightning = getModelById('nvidia/nemotron-3.5-lightning:free')!;
    const qwen37 = getModelById('qwen/qwen3.7-flash:free')!;

    // Single zero-signup route failure (silent swap) on multi-route nemotron-3.5-lightning
    const res1 = reconcileModelHealthSnapshot({
      previous: null,
      probeOutcomes: [
        {
          modelId: lightning.id,
          routeKey: 'blockrun:nvidia/nemotron-3.5-lightning',
          passed: false,
          checkedAt: '2026-12-25T10:00:00.000Z',
          checkSource: 'synthetic-zero-signup',
          errorCode: 'silent_swap',
          errorMessage: 'Swapped to nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
          immediatePrune: true,
        },
        {
          modelId: qwen37.id,
          routeKey: 'bazaarlink:qwen/qwen3.7-flash:free',
          passed: false,
          checkedAt: '2026-12-25T10:00:00.000Z',
          checkSource: 'passive-gateway',
          errorCode: 'upstream_402',
          errorMessage: 'Paid flip',
          immediatePrune: true,
        },
      ],
      passiveObservations: [],
      offlineProviders: new Set(),
      nowIso: '2026-12-25T10:00:00.000Z',
      probesExecuted: 2,
    });

    const lightningHealth = res1.snapshot.models[lightning.id]!;
    expect(lightningHealth.state).toBe('healthy');
    expect(lightningHealth.totalRoutes).toBe(lightning.routes.length);
    expect(lightningHealth.healthyRoutes).toBe(lightning.routes.length - 1);
    expect(lightningHealth.routes['blockrun:nvidia/nemotron-3.5-lightning']?.state).toBe('pruned');
    expect(lightningHealth.prunedReason).toBeUndefined();

    // Single-route model with 0 healthy routes transitions to model.state === 'pruned'
    const qwen37Health = res1.snapshot.models[qwen37.id]!;
    expect(qwen37Health.state).toBe('pruned');
    expect(qwen37Health.healthyRoutes).toBe(0);
    expect(qwen37Health.totalRoutes).toBe(1);
    expect(qwen37Health.prunedReason).toContain('upstream_402');
  });

  it('enforces Zero-Operator-AI-Spend, detects silent swaps & empty completions, and caps AI Horde async polls to 1 per tick', async () => {
    const targets = buildZeroSignupProbeTargets(ALL_MODELS);
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.every((t) => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(t.route.provider))).toBe(true);

    // Refuses non-zero-signup routes (never spends OAuth/BYOK keys)
    const glm = getModelById('z-ai/glm-5.3:free')!;
    const openrouterRoute = glm.routes.find((r) => r.provider === 'openrouter')!;
    await expect(
      executeZeroSignupE2EProbe({
        target: {
          model: glm,
          route: openrouterRoute,
          routeKey: makeRouteKey(openrouterRoute.provider, openrouterRoute.upstreamModelId),
        },
        env: { ENVIRONMENT: 'test' },
      }),
    ).rejects.toThrow(/Zero-Operator-AI-Spend/i);

    // Detects BlockRun silent model swap (`nemotron-3.5-lightning` -> `nemotron-3-nano-omni-30b-a3b-reasoning`)
    const lightning = getModelById('nvidia/nemotron-3.5-lightning:free')!;
    const blockrunRoute = lightning.routes.find((r) => r.provider === 'blockrun')!;
    const seenHeaders: Array<{ url: string; auth: string | null }> = [];
    const swapOutcome = await executeZeroSignupE2EProbe({
      target: {
        model: lightning,
        route: blockrunRoute,
        routeKey: makeRouteKey(blockrunRoute.provider, blockrunRoute.upstreamModelId),
      },
      env: { ENVIRONMENT: 'test' },
      fetchFn: async (input, init) => {
        seenHeaders.push({
          url: String(input),
          auth: new Headers(init?.headers).get('authorization'),
        });
        return new Response(
          JSON.stringify({
            id: 'cmpl_swap',
            model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
            choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });
    expect(seenHeaders[0]?.auth).toBeNull(); // Keyless BlockRun sends zero Authorization header!
    expect(swapOutcome.passed).toBe(false);
    expect(swapOutcome.errorCode).toBe('silent_swap');
    expect(swapOutcome.immediatePrune).toBe(true);

    // Empty choices[0].message.content fails cleanly
    const solar = getModelById('upstage/solar-mini-4-5-free')!;
    const kiloRoute = solar.routes.find((r) => r.provider === 'kilo-gateway')!;
    const emptyOutcome = await executeZeroSignupE2EProbe({
      target: {
        model: solar,
        route: kiloRoute,
        routeKey: makeRouteKey(kiloRoute.provider, kiloRoute.upstreamModelId),
      },
      env: { ENVIRONMENT: 'test' },
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            id: 'cmpl_empty',
            model: 'upstage/solar-mini-4-5-free',
            choices: [{ message: { role: 'assistant', content: '   ' }, finish_reason: 'stop' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    });
    expect(emptyOutcome.passed).toBe(false);
    expect(emptyOutcome.errorCode).toBe('empty_completion');

    // AI Horde 202 async poll performs strictly 1 GET poll and succeeds when poll returns 200
    const qwen4 = getModelById('qwen/qwen4-35b-a3b')!;
    const hordeRoute = qwen4.routes.find((r) => r.provider === 'aihorde')!;
    const hordeCalls: Array<{ method: string; url: string }> = [];
    let pollsUsed = 0;
    const hordeOutcome = await executeZeroSignupE2EProbe({
      target: {
        model: qwen4,
        route: hordeRoute,
        routeKey: makeRouteKey(hordeRoute.provider, hordeRoute.upstreamModelId),
      },
      env: { ENVIRONMENT: 'test' },
      aiHordePollDelayMs: 0,
      tryConsumeAiHordePoll: () => {
        if (pollsUsed >= 1) return false;
        pollsUsed++;
        return true;
      },
      fetchFn: async (input, init) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        hordeCalls.push({ method, url });
        if (method === 'POST') {
          return new Response(
            JSON.stringify({ id: 'horde_job_123' }),
            { status: 202, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            id: 'horde_job_123',
            model: 'Qwen/Qwen4-35B-A3B',
            choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });
    expect(pollsUsed).toBe(1);
    expect(hordeCalls).toEqual([
      { method: 'POST', url: 'https://oai.aihorde.net/v1/chat/completions' },
      { method: 'GET', url: 'https://oai.aihorde.net/v1/chat/completions/horde_job_123' },
    ]);
    expect(hordeOutcome.passed).toBe(true);
  });

  it('respects Workers Free probe cap (<= 8 probes/tick), rotates across cycles, and fuses passive Gateway telemetry into models:health:v1', async () => {
    const kv = createInstrumentedKV();
    const { d1, store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('verifier-health-cron');
    const baseMs = Date.parse('2026-12-25T10:00:00.000Z');

    // Seed fresh catalog:live:v2 so compactor uses 0 external /models subrequests
    await kv.put(
      KV_CATALOG_LIVE_KEY,
      JSON.stringify({
        version: 2,
        syncedAt: new Date(baseMs).toISOString(),
        fetchedAtMs: baseMs,
        providers: {
          openrouter: { ids: ['z-ai/glm-5.3:free'], source: 'live-fetch' },
          modelscope: { ids: ['MiniMax/MiniMax-M3'], source: 'live-fetch' },
          runcrate: { ids: ['MiniMaxAI/MiniMax-M3', 'zai-org/GLM-5.3'], source: 'live-fetch' },
        },
      }),
    );

    const retiredRoute = {
      calls24h: 4,
      successes24h: 0,
      rateLimit429Count24h: 0,
      balance402Count24h: 0,
      error5xxCount24h: 0,
      consecutiveFailures: 4,
      lastErrorCode: 'upstream_410',
      lastErrorMessage: 'Model permanently retired upstream',
      lastObservedAt: new Date(baseMs - 60_000).toISOString(),
    };

    // Seed passive Gateway failure telemetry:
    // - minimax/minimax-m3 failing with GLOBAL structural errors (upstream_410 + silent_swap) on all routes -> pruned!
    // - z-ai/glm-5.3:free failing with paid_flip only on openrouter -> only openrouter pruned, 3 healthy routes remain!
    // - deepseek/deepseek-v4.1-flash-1214 failing on orcarouter with account-scoped 429 -> capped at `degraded`, NEVER globally pruned!
    // - google/gemini-helium failing on google-ai-studio with transient 503 -> capped at `degraded`, NEVER globally pruned!
    await kv.put(
      KV_OBSERVATORY_TELEMETRY_KEY,
      JSON.stringify({
        version: 1,
        updatedAt: new Date(baseMs - 60_000).toISOString(),
        windowStartMs: baseMs - 3_600_000,
        providers: {},
        modelProviders: {
          'minimax/minimax-m3::modelscope': retiredRoute,
          'minimax/minimax-m3::llm-kiwi': retiredRoute,
          'minimax/minimax-m3::runcrate': {
            calls24h: 3,
            successes24h: 0,
            rateLimit429Count24h: 0,
            balance402Count24h: 0,
            error5xxCount24h: 0,
            silentSwapCount24h: 3,
            consecutiveFailures: 3,
            lastErrorCode: 'silent_swap',
            lastErrorMessage: 'Silent upstream model swap detected',
            lastObservedAt: new Date(baseMs - 60_000).toISOString(),
          },
          'z-ai/glm-5.3:free::openrouter': {
            calls24h: 5,
            successes24h: 0,
            rateLimit429Count24h: 0,
            balance402Count24h: 0,
            error5xxCount24h: 0,
            consecutiveFailures: 5,
            lastErrorCode: 'paid_flip',
            lastErrorMessage: 'Model flipped to paid-only tier',
            lastObservedAt: new Date(baseMs - 60_000).toISOString(),
          },
          'deepseek/deepseek-v4.1-flash-1214::orcarouter': {
            calls24h: 17,
            successes24h: 0,
            rateLimit429Count24h: 17,
            balance402Count24h: 0,
            error5xxCount24h: 0,
            consecutiveFailures: 17,
            lastErrorCode: 'upstream_429',
            lastErrorMessage:
              'Free models are not available to this account yet. Link an older GitHub account.',
            lastObservedAt: new Date(baseMs - 60_000).toISOString(),
          },
          'google/gemini-helium::google-ai-studio': {
            calls24h: 2,
            successes24h: 0,
            rateLimit429Count24h: 0,
            balance402Count24h: 0,
            error5xxCount24h: 2,
            consecutiveFailures: 2,
            lastErrorCode: 'upstream_503',
            lastErrorMessage: 'This model is currently experiencing high demand.',
            lastObservedAt: new Date(baseMs - 60_000).toISOString(),
          },
        },
      }),
    );

    const passiveObs = parsePassiveTelemetryObservations(
      await kv.get(KV_OBSERVATORY_TELEMETRY_KEY),
    );
    expect(passiveObs).toHaveLength(5);

    const env: VerifierEnv = {
      ENVIRONMENT: 'test',
      RECEIPT_STORE_DRIVER: 'd1',
      RECEIPTS_D1: d1,
      GATEWAY_KV: kv,
      TLOG_ORIGIN: 'wireseal.dev/transparency/v1',
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    };

    const probedPairs: string[] = [];
    const mockFetch = async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
      const reqModel = body.model ?? '';
      probedPairs.push(`${url}::${reqModel}`);

      // Simulate stepfun/step-5-preview failing with 429; all others pass cleanly
      if (reqModel === 'stepfun/step-5-preview') {
        return new Response('{"error":"rate limited"}', { status: 429 });
      }
      return new Response(
        JSON.stringify({
          id: 'cmpl_pass',
          model: reqModel,
          choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    // Tick 1: runs <= 8 active probes, fuses passive telemetry, writes models:health:v1 + models:status:latest
    const tick1 = await runScheduledTask({
      cron: CRON_COMPACT_BATCH,
      env,
      store,
      fetchFn: mockFetch,
      nowMs: baseMs,
      maxActiveProbes: DEFAULT_ACTIVE_PROBE_CAP,
      aiHordePollDelayMs: 0,
    });

    expect(tick1.action).toBe('compact-batch');
    expect(tick1.probesExecuted).toBe(DEFAULT_ACTIVE_PROBE_CAP); // strictly 8!
    expect(tick1.probesExecuted).toBeLessThanOrEqual(8);
    const stepProbedInTick1 = probedPairs.some((p) => p.endsWith('::stepfun/step-5-preview'));
    expect(tick1.probesPassed).toBe(stepProbedInTick1 ? 7 : 8);
    expect(tick1.kvWrites).toBeGreaterThanOrEqual(2);

    const health1 = parseModelsHealthSnapshot(await kv.get(KV_MODELS_HEALTH_KEY));
    expect(health1).not.toBeNull();
    expect(ModelHealthSnapshotV1Schema.parse(health1)).toEqual(health1);
    expect(health1!.probesExecuted).toBe(8);

    // Passive telemetry pruned minimax/minimax-m3 (all routes failed >=3 with 0 successes) -> model pruned!
    expect(health1!.models['minimax/minimax-m3']?.state).toBe('pruned');
    expect(health1!.models['minimax/minimax-m3']?.healthyRoutes).toBe(0);

    // z-ai/glm-5.3:free had only openrouter pruned via passive paid_flip -> 1 healthy route remains!
    expect(health1!.models['z-ai/glm-5.3:free']?.state).toBe('healthy');
    expect(health1!.models['z-ai/glm-5.3:free']?.healthyRoutes).toBe(1);
    expect(
      health1!.models['z-ai/glm-5.3:free']?.routes['openrouter:z-ai/glm-5.3:free']?.state,
    ).toBe('pruned');

    // Account-scoped 429 on OrcaRouter and transient 503 on Google AI Studio MUST NEVER globally prune!
    expect(
      health1!.models['deepseek/deepseek-v4.1-flash-1214']?.routes[
        'orcarouter:deepseek/deepseek-v4.1-flash-1214-free'
      ]?.state,
    ).toBe('degraded');
    expect(health1!.models['google/gemini-helium']?.state).toBe('degraded');
    expect(health1!.models['google/gemini-helium']?.healthyRoutes).toBe(1);
    expect(
      health1!.models['google/gemini-helium']?.routes['google-ai-studio:gemini-helium']?.state,
    ).toBe('degraded');

    // models:status:latest reflects pruned minimax/minimax-m3 as offline while keeping z-ai/glm-5.3:free live!
    const statusMap1 = JSON.parse((await kv.get(KV_MODELS_STATUS_KEY))!) as Record<string, unknown>;
    const minimaxStatus = ModelStatusRecordSchema.parse(statusMap1['minimax/minimax-m3']);
    expect(minimaxStatus.liveAvailable).toBe(false);
    expect(minimaxStatus.verificationState).toBe('offline');
    const glmStatus = ModelStatusRecordSchema.parse(statusMap1['z-ai/glm-5.3:free']);
    expect(glmStatus.liveAvailable).toBe(true);
    expect(glmStatus.activeProvider).toBe('waterfall'); // skipped pruned openrouter route!

    // Verify rotating batches across 4 ticks cover all 23 zero-signup routes with <= 8 probes per tick
    const tick2 = await runScheduledTask({
      cron: CRON_COMPACT_BATCH,
      env,
      store,
      fetchFn: mockFetch,
      nowMs: baseMs + 15 * 60_000,
      maxActiveProbes: DEFAULT_ACTIVE_PROBE_CAP,
      aiHordePollDelayMs: 0,
    });
    const tick3 = await runScheduledTask({
      cron: CRON_COMPACT_BATCH,
      env,
      store,
      fetchFn: mockFetch,
      nowMs: baseMs + 30 * 60_000,
      maxActiveProbes: DEFAULT_ACTIVE_PROBE_CAP,
      aiHordePollDelayMs: 0,
    });
    const tick4 = await runScheduledTask({
      cron: CRON_COMPACT_BATCH,
      env,
      store,
      fetchFn: mockFetch,
      nowMs: baseMs + 45 * 60_000,
      maxActiveProbes: DEFAULT_ACTIVE_PROBE_CAP,
      aiHordePollDelayMs: 0,
    });

    expect(tick2.probesExecuted).toBe(8);
    expect(tick3.probesExecuted).toBe(8);
    expect(tick4.probesExecuted).toBe(8);

    const uniqueProbed = new Set(probedPairs);
    expect(uniqueProbed.size).toBe(23); // All 23 zero-signup routes rotated through cleanly!

    // stepfun/step-5-preview failed 1st time in tick3 -> degraded, then prioritized in tick4 and failed 2nd time -> its blockrun route is pruned (while nim/modelscope keep the model healthy)!
    const health4 = parseModelsHealthSnapshot(await kv.get(KV_MODELS_HEALTH_KEY));
    expect(health4!.models['stepfun-ai/step-5-preview']?.routes['blockrun:stepfun/step-5-preview']?.state).toBe('pruned');
    expect(health4!.models['stepfun-ai/step-5-preview']?.state).toBe('healthy');
    expect(health4!.models['stepfun-ai/step-5-preview']?.healthyRoutes).toBe(2);

    // Passive recovery: when minimax/minimax-m3 gets new successes across 3 separate cycles, it recovers to healthy!
    for (let cycle = 1; cycle <= 3; cycle++) {
      const obsTime = new Date(baseMs + (45 + cycle * 15) * 60_000).toISOString();
      await kv.put(
        KV_OBSERVATORY_TELEMETRY_KEY,
        JSON.stringify({
          version: 1,
          updatedAt: obsTime,
          windowStartMs: baseMs,
          providers: {},
          modelProviders: {
            'minimax/minimax-m3::modelscope': {
              calls24h: cycle,
              successes24h: cycle,
              rateLimit429Count24h: 0,
              balance402Count24h: 0,
              error5xxCount24h: 0,
              consecutiveFailures: 0,
              lastObservedAt: obsTime,
            },
          },
        }),
      );
      await runZeroSignupHealthSweep({
        env,
        fetchFn: mockFetch,
        nowMs: baseMs + (45 + cycle * 15) * 60_000,
        aiHordePollDelayMs: 0,
      });
    }

    const healthRecovered = parseModelsHealthSnapshot(await kv.get(KV_MODELS_HEALTH_KEY));
    expect(healthRecovered!.models['minimax/minimax-m3']?.state).toBe('healthy');
    expect(healthRecovered!.models['minimax/minimax-m3']?.healthyRoutes).toBe(1);

    // Verify selectRotatingProbeBatch never exceeds cap and caps aihorde to 1
    const allZeroTargets = buildZeroSignupProbeTargets(ALL_MODELS);
    const smallBatch = selectRotatingProbeBatch({
      targets: allZeroTargets,
      previousSnapshot: null,
      maxProbes: 99, // must clamp to 8
    });
    expect(smallBatch).toHaveLength(8);
    expect(smallBatch.filter((t) => t.route.provider === 'aihorde').length).toBeLessThanOrEqual(1);

    // M2 Gateway telemetry contract:
    // 1) Global structural errors (`upstream_404` >= 3, `silent_swap`, `paid_flip`, `upstream_410`) prune BYOK/OAuth routes even when earlier 24h successes > 0
    // 2) Account-scoped 429/402/503 on personal BYOK/OAuth routes stay strictly `degraded` (never poisoning other users),
    //    while shared zero-signup pools (`blockrun`) DO immediately prune on 402/503!
    const laterObsTime = new Date(baseMs + 120 * 60_000).toISOString();
    await kv.put(
      KV_OBSERVATORY_TELEMETRY_KEY,
      JSON.stringify({
        version: 1,
        updatedAt: laterObsTime,
        windowStartMs: baseMs,
        providers: {},
        modelProviders: {
          'minimax/minimax-m3::modelscope': {
            calls24h: 13,
            successes24h: 10,
            rateLimit429Count24h: 0,
            balance402Count24h: 0,
            error5xxCount24h: 0,
            silentSwapCount24h: 0,
            consecutiveFailures: 3,
            lastErrorCode: 'upstream_404',
            lastErrorMessage: 'ModelScope model endpoint not found',
            lastObservedAt: laterObsTime,
          },
        },
      }),
    );
    await runZeroSignupHealthSweep({
      env,
      fetchFn: mockFetch,
      nowMs: baseMs + 120 * 60_000,
      aiHordePollDelayMs: 0,
    });
    const healthAfterM2Contract = parseModelsHealthSnapshot(await kv.get(KV_MODELS_HEALTH_KEY));
    const msRoute = healthAfterM2Contract!.models['minimax/minimax-m3']?.routes['modelscope:MiniMax/MiniMax-M3'];
    expect(msRoute?.state).toBe('pruned');
    expect(msRoute?.lastErrorCode).toBe('upstream_404');
    expect(msRoute?.lastErrorMessage).toBe('Upstream returned HTTP 404.');

    // Regression: passive personal BYOK/OAuth 402s stay strictly `degraded` (account-scoped — never poison other users),
    // while shared zero-signup pools (`blockrun`) DO immediately prune on 402, AND routes with historical
    // balance402Count24h > 0 but consecutiveFailures === 0 stay untouched/healthy.
    const t402 = new Date(baseMs + 135 * 60_000).toISOString();
    await kv.put(
      KV_OBSERVATORY_TELEMETRY_KEY,
      JSON.stringify({
        version: 1,
        updatedAt: t402,
        windowStartMs: baseMs,
        providers: {},
        modelProviders: {
          'z-ai/glm-5.3:free::waterfall': {
            calls24h: 6,
            successes24h: 5,
            rateLimit429Count24h: 0,
            balance402Count24h: 1,
            error5xxCount24h: 0,
            silentSwapCount24h: 0,
            consecutiveFailures: 1,
            lastErrorCode: 'upstream_402_balance_exhausted',
            lastErrorMessage: 'Waterfall account balance exhausted',
            lastObservedAt: t402,
          },
          'deepseek/deepseek-v4.1-flash-1017::llmtr': {
            calls24h: 2,
            successes24h: 1,
            rateLimit429Count24h: 0,
            balance402Count24h: 1,
            error5xxCount24h: 0,
            silentSwapCount24h: 0,
            consecutiveFailures: 1,
            lastErrorCode: 'upstream_200_error_402',
            lastErrorMessage: 'HTTP 200 envelope 402 payment required',
            lastObservedAt: t402,
          },
          'qwen/qwen3.7-flash:free::bazaarlink': {
            calls24h: 1,
            successes24h: 0,
            rateLimit429Count24h: 0,
            balance402Count24h: 1,
            error5xxCount24h: 0,
            silentSwapCount24h: 0,
            consecutiveFailures: 1,
            lastErrorCode: 'upstream_payment_required',
            lastErrorMessage: 'Payment required on user account',
            lastObservedAt: t402,
          },
          'z-ai/glm-5.3:free::runcrate': {
            calls24h: 5,
            successes24h: 4,
            rateLimit429Count24h: 0,
            balance402Count24h: 1,
            error5xxCount24h: 0,
            silentSwapCount24h: 0,
            consecutiveFailures: 0,
            lastObservedAt: t402,
          },
          'nvidia/nemotron-3.5-lightning:free::blockrun': {
            calls24h: 3,
            successes24h: 2,
            rateLimit429Count24h: 0,
            balance402Count24h: 1,
            error5xxCount24h: 0,
            silentSwapCount24h: 0,
            consecutiveFailures: 1,
            lastErrorCode: 'upstream_402_balance_exhausted',
            lastErrorMessage: 'Shared zero-signup pool requires payment',
            lastObservedAt: t402,
          },
        },
      }),
    );

    await runZeroSignupHealthSweep({
      env,
      fetchFn: mockFetch,
      nowMs: baseMs + 135 * 60_000,
      aiHordePollDelayMs: 0,
      targetsOverride: [],
    });
    const health402 = parseModelsHealthSnapshot(await kv.get(KV_MODELS_HEALTH_KEY));
    expect(health402!.models['z-ai/glm-5.3:free']?.routes['waterfall:glm-5.3-free']?.state).toBe('degraded');
    expect(health402!.models['deepseek/deepseek-v4.1-flash-1017']?.routes['llmtr:evren/deepseek-v4.1-flash-tr']?.state).toBe('degraded');
    expect(health402!.models['qwen/qwen3.7-flash:free']?.state).toBe('degraded');
    expect(health402!.models['qwen/qwen3.7-flash:free']?.routes['bazaarlink:qwen/qwen3.7-flash:free']?.state).toBe('degraded');
    expect(health402!.models['z-ai/glm-5.3:free']?.routes['runcrate:zai-org/GLM-5.3']?.state).not.toBe('pruned');
    expect(
      health402!.models['nvidia/nemotron-3.5-lightning:free']?.routes['blockrun:nvidia/nemotron-3.5-lightning']?.state,
    ).toBe('pruned');

    // Half-open auto-recovery regression:
    // After 35 minutes without fresh errors, degraded BYOK routes auto-recover to `healthy`,
    // and previously pruned passive `upstream_404` routes half-open recover to `degraded`!
    await runZeroSignupHealthSweep({
      env,
      fetchFn: mockFetch,
      nowMs: baseMs + 170 * 60_000,
      aiHordePollDelayMs: 0,
      targetsOverride: [],
    });
    const healthDecayed = parseModelsHealthSnapshot(await kv.get(KV_MODELS_HEALTH_KEY));
    expect(healthDecayed!.models['z-ai/glm-5.3:free']?.routes['waterfall:glm-5.3-free']?.state).toBe('healthy');
    expect(healthDecayed!.models['qwen/qwen3.7-flash:free']?.routes['bazaarlink:qwen/qwen3.7-flash:free']?.state).toBe('healthy');
    expect(healthDecayed!.models['minimax/minimax-m3']?.routes['modelscope:MiniMax/MiniMax-M3']?.state).toBe('degraded');
    expect(healthDecayed!.models['google/gemini-helium']?.routes['google-ai-studio:gemini-helium']?.state).toBe('healthy');

    // Self-heal legacy poisoned KV snapshot: an existing passive BYOK `upstream_429` prune
    // is immediately healed back to `healthy` on the very next reconcile tick!
    const poisonedSnapshot = parseModelsHealthSnapshot(await kv.get(KV_MODELS_HEALTH_KEY))!;
    const poisonedWithOrca = {
      ...poisonedSnapshot,
      models: {
        ...poisonedSnapshot.models,
        'deepseek/deepseek-v4.1-flash-1214': {
          modelId: 'deepseek/deepseek-v4.1-flash-1214',
          state: 'healthy',
          healthyRoutes: 8,
          totalRoutes: 9,
          consecutivePasses: 1,
          consecutiveFailures: 0,
          lastCheckedAt: t402,
          routes: {
            'orcarouter:deepseek/deepseek-v4.1-flash-1214-free': {
              routeKey: 'orcarouter:deepseek/deepseek-v4.1-flash-1214-free',
              state: 'pruned',
              consecutivePasses: 0,
              consecutiveFailures: 17,
              lastCheckedAt: t402,
              lastErrorCode: 'upstream_429',
              lastErrorMessage: 'Free models are not available to this account yet.',
              checkSource: 'passive-gateway',
            },
          },
        },
      },
    };
    await kv.put(KV_MODELS_HEALTH_KEY, JSON.stringify(poisonedWithOrca));
    await runZeroSignupHealthSweep({
      env,
      fetchFn: mockFetch,
      nowMs: baseMs + 175 * 60_000,
      aiHordePollDelayMs: 0,
      targetsOverride: [],
    });
    const healed = parseModelsHealthSnapshot(await kv.get(KV_MODELS_HEALTH_KEY));
    expect(
      healed!.models['deepseek/deepseek-v4.1-flash-1214']?.routes[
        'orcarouter:deepseek/deepseek-v4.1-flash-1214-free'
      ]?.state,
    ).toBe('healthy');
  });

  it('uses lightweight worker-status probing for AI Horde crowd queues and 64-token probe budget for reasoning models', async () => {
    const qwen4 = getModelById('qwen/qwen4-35b-a3b')!;
    const hordeRoute = qwen4.routes.find((r) => r.provider === 'aihorde')!;

    const active = await executeZeroSignupE2EProbe({
      target: {
        model: qwen4,
        route: hordeRoute,
        routeKey: makeRouteKey(hordeRoute.provider, hordeRoute.upstreamModelId),
      },
      env: { ENVIRONMENT: 'test' },
      useAiHordeStatusProbe: true,
      fetchFn: async (input) => {
        expect(String(input)).toBe('https://aihorde.net/api/v2/status/models?type=text');
        return new Response(
          JSON.stringify([{ name: 'Qwen/Qwen4-35B-A3B', count: 2, eta: 180 }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    expect(active.passed).toBe(true);

    const idle = await executeZeroSignupE2EProbe({
      target: {
        model: qwen4,
        route: hordeRoute,
        routeKey: makeRouteKey(hordeRoute.provider, hordeRoute.upstreamModelId),
      },
      env: { ENVIRONMENT: 'test' },
      useAiHordeStatusProbe: true,
      fetchFn: async () =>
        new Response(
          JSON.stringify([{ name: 'Qwen/Qwen4-35B-A3B', count: 0, eta: 999 }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    expect(idle.passed).toBe(false);
    expect(idle.errorCode).toBe('no_active_workers');

    const glyph = getModelById('stealth/glyph-cluster')!;
    const glyphKilo = glyph.routes.find((r) => r.provider === 'kilo-gateway')!;
    let seenMaxTokens: number | undefined;
    const glyphRes = await executeZeroSignupE2EProbe({
      target: {
        model: glyph,
        route: glyphKilo,
        routeKey: makeRouteKey(glyphKilo.provider, glyphKilo.upstreamModelId),
      },
      env: { ENVIRONMENT: 'test' },
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { max_tokens?: number };
        seenMaxTokens = body.max_tokens;
        return new Response(
          JSON.stringify({
            id: 'g1',
            object: 'chat.completion',
            created: 1,
            model: 'stealth/glyph-cluster',
            choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    expect(seenMaxTokens).toBe(64);
    expect(glyphRes.passed).toBe(true);
  });

  it('auto-quarantines BYOK routes immediately on structural paid_flip/410 (2h decay) and at 3x consecutive 404 (30m decay), while isolating personal 402/429', () => {
    const model = getModelById('qwen/qwen3.8-27b')!;
    const groqRoute = model.routes.find((r) => r.provider === 'groq')!;
    const routeKey = makeRouteKey(groqRoute.provider, groqRoute.upstreamModelId);
    const t0 = '2026-12-30T10:00:00.000Z';
    const tPlus2h05m = '2026-12-30T12:05:00.000Z';

    // 1. Personal 402 & 429 MUST NOT prune globally on BYOK
    for (const personalCode of ['upstream_402', 'upstream_429'] as const) {
      const personalRes = reconcileModelHealthSnapshot({
        previous: null,
        probeOutcomes: [],
        passiveObservations: [
          {
            quotaSource: 'byok',
            modelId: model.id,
            provider: 'groq',
            routeKey,
            calls24h: 5,
            successes24h: 0,
            rateLimit429Count24h: personalCode === 'upstream_429' ? 5 : 0,
            balance402Count24h: personalCode === 'upstream_402' ? 5 : 0,
            error5xxCount24h: 0,
            silentSwapCount24h: 0,
            consecutiveFailures: 5,
            hasExplicitConsecutive: true,
            lastObservedAt: t0,
            lastErrorCode: personalCode,
          },
        ],
        offlineProviders: new Set(),
        nowIso: t0,
        probesExecuted: 0,
      });
      expect(personalRes.snapshot.models[model.id]?.routes[routeKey]?.state, personalCode).not.toBe('pruned');
    }

    // 2. Structural paid_flip prunes immediately with 2h half-open decay
    const paidFlipRes = reconcileModelHealthSnapshot({
      previous: null,
      probeOutcomes: [],
      passiveObservations: [
        {
          quotaSource: 'byok',
          modelId: model.id,
          provider: 'groq',
          routeKey,
          calls24h: 1,
          successes24h: 0,
          rateLimit429Count24h: 0,
          balance402Count24h: 0,
          error5xxCount24h: 0,
          silentSwapCount24h: 0,
          consecutiveFailures: 1,
          hasExplicitConsecutive: true,
          lastObservedAt: t0,
          lastErrorCode: 'paid_flip',
        },
      ],
      offlineProviders: new Set(),
      nowIso: t0,
      probesExecuted: 0,
    });
    expect(paidFlipRes.snapshot.models[model.id]?.routes[routeKey]?.state).toBe('pruned');

    // Half-open recovery after 2h window transitions pruned -> degraded (trial traffic allowed),
    // then degraded -> healthy after the 30m degraded decay window with no fresh failures
    const decayedRes = reconcileModelHealthSnapshot({
      previous: paidFlipRes.snapshot,
      probeOutcomes: [],
      passiveObservations: [],
      offlineProviders: new Set(),
      nowIso: tPlus2h05m,
      probesExecuted: 0,
    });
    expect(decayedRes.snapshot.models[model.id]?.routes[routeKey]?.state).toBe('degraded');

    const fullyRecoveredRes = reconcileModelHealthSnapshot({
      previous: decayedRes.snapshot,
      probeOutcomes: [],
      passiveObservations: [],
      offlineProviders: new Set(),
      nowIso: '2026-12-30T12:40:00.000Z',
      probesExecuted: 0,
    });
    expect(fullyRecoveredRes.snapshot.models[model.id]?.routes[routeKey]?.state).toBe('healthy');

    // 3. Repeated 404 (3 consecutive) prunes globally on BYOK
    const fourOhFourRes = reconcileModelHealthSnapshot({
      previous: null,
      probeOutcomes: [],
      passiveObservations: [
        {
          quotaSource: 'byok',
          modelId: model.id,
          provider: 'groq',
          routeKey,
          calls24h: 3,
          successes24h: 0,
          rateLimit429Count24h: 0,
          balance402Count24h: 0,
          error5xxCount24h: 0,
          silentSwapCount24h: 0,
          consecutiveFailures: 3,
          consecutive404Failures: 3,
          hasExplicitConsecutive: true,
          lastObservedAt: t0,
          lastErrorCode: 'upstream_404',
        },
      ],
      offlineProviders: new Set(),
      nowIso: t0,
      probesExecuted: 0,
    });
    expect(fourOhFourRes.snapshot.models[model.id]?.routes[routeKey]?.state).toBe('pruned');
  });

  it('skips active probing for zero-signup routes that fresh catalog:live:v2 already reports unavailable', async () => {
    const kv = createInstrumentedKV();
    const nowMs = Date.parse('2026-12-31T13:15:00.000Z');
    const blockrunModels = ALL_MODELS.filter((m) =>
      m.routes.some((r) => r.provider === 'blockrun'),
    );
    expect(blockrunModels.length).toBeGreaterThanOrEqual(2);

    const liveModel = blockrunModels[0]!;
    const liveRoute = liveModel.routes.find((r) => r.provider === 'blockrun')!;
    const offlineModel = blockrunModels[1]!;

    // Seed fresh catalog:live:v2 where only liveRoute is available on blockrun
    await kv.put(
      KV_CATALOG_LIVE_KEY,
      JSON.stringify({
        version: 2,
        syncedAt: new Date(nowMs).toISOString(),
        fetchedAtMs: nowMs,
        providers: {
          blockrun: { ids: [liveRoute.upstreamModelId], source: 'live-fetch' },
        },
      }),
    );

    const probedModels: string[] = [];
    const summary = await runZeroSignupHealthSweep({
      env: { ENVIRONMENT: 'test', GATEWAY_KV: kv },
      models: [liveModel, offlineModel],
      maxProbes: 4,
      nowMs,
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
        if (body.model) probedModels.push(body.model);
        return new Response(
          JSON.stringify({
            id: 'br_1',
            object: 'chat.completion',
            created: 1,
            model: body.model ?? liveRoute.upstreamModelId,
            choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    expect(summary.probesExecuted).toBe(1);
    expect(probedModels).toEqual([liveRoute.upstreamModelId]);
  });
});
