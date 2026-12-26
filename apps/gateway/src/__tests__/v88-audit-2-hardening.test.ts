// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getLiveTelemetrySnapshotForTests,
  recordLiveTelemetryFailure,
  resetLiveTelemetryForTests,
} from '../lib/live-telemetry.js';
import {
  executeRoutedInference,
  planRouteExecution,
  resetModelStatusCacheForTests,
  resetSessionAffinityCacheForTests,
} from '../lib/router.js';
import { resetCatalogSyncCacheForTests } from '../lib/catalog-sync.js';
import { scrubUpstreamAccountIdentifiers } from '../lib/upstreams/types.js';
import { createBaseTestEnv, MockKVNamespace } from './helpers.js';

describe('V88 Codex Audit #2 gateway hardening & slow-TTFT routing', () => {
  beforeEach(() => {
    resetLiveTelemetryForTests();
    resetModelStatusCacheForTests();
    resetSessionAffinityCacheForTests();
    resetCatalogSyncCacheForTests();
  });

  it('B3: scrubs user_id in upstream error messages without touching safe text', () => {
    const scrubbed = scrubUpstreamAccountIdentifiers(
      '{"error":"denied","user_id":"org_demo_redacted","detail":"try again"}',
    );
    expect(scrubbed).not.toContain('org_demo_redacted');
    expect(scrubbed).toContain('[REDACTED]');
    expect(scrubbed).toContain('try again');
  });

  it('#19: tracks consecutive404Failures separately and resets on non-404 outcomes', () => {
    const env = createBaseTestEnv({ GATEWAY_KV: new MockKVNamespace() });
    const modelId = 'google/gemma-4-31b-it:free';
    const provider = 'openrouter';

    recordLiveTelemetryFailure(env, { provider, modelId, status: 429, errorCode: 'upstream_429' });
    recordLiveTelemetryFailure(env, { provider, modelId, status: 429, errorCode: 'upstream_429' });
    recordLiveTelemetryFailure(env, { provider, modelId, status: 404, errorCode: 'upstream_404' });

    const snapAfterMixed = getLiveTelemetrySnapshotForTests();
    const bucketAfterMixed = snapAfterMixed?.modelProviders[`${modelId}::${provider}`];
    expect(bucketAfterMixed?.consecutiveFailures).toBe(3);
    expect(bucketAfterMixed?.consecutive404Failures).toBe(1);
    expect(bucketAfterMixed?.lastErrorCode).toBe('upstream_404');

    recordLiveTelemetryFailure(env, { provider, modelId, status: 410, errorCode: 'upstream_410' });
    const bucketAfter410 = getLiveTelemetrySnapshotForTests()?.modelProviders[`${modelId}::${provider}`];
    expect(bucketAfter410?.consecutiveFailures).toBe(4);
    expect(bucketAfter410?.consecutive404Failures).toBe(0);
    expect(bucketAfter410?.lastErrorCode).toBe('upstream_410');
  });

  it('#19 & B1: forwards 404/410 failures from router into live telemetry and grants slow-TTFT timeout allowlist', async () => {
    const env = createBaseTestEnv({ GATEWAY_KV: new MockKVNamespace() });
    const nowMs = Date.parse('2026-12-26T14:00:00.000Z');
    const principal = {
      userId: 'user_v88_test',
      apiKeyId: 'key_v88_test',
      isPlayground: false,
      isLiveProof: false,
      zdrOnly: false,
    };
    const superVlPlan = await planRouteExecution({
      requestedModel: 'nvidia/nemotron-3.5-super-vl:free',
      allowFallback: false,
      principal,
      env,
      nowMs,
      resolveUserCredentials: async () => [
        {
          provider: 'kilo-gateway',
          keyLabel: 'primary',
          apiKey: 'test-kilo-placeholder',
          quotaSource: 'byok',
        },
      ],
    });
    const kiloOnlySuperPlan = {
      ...superVlPlan,
      candidates: superVlPlan.candidates.filter((c) => c.route.provider === 'kilo-gateway'),
    };
    expect(kiloOnlySuperPlan.candidates.length).toBeGreaterThan(0);

    const seenTimeouts: number[] = [];
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    try {
      const result404 = await executeRoutedInference({
        env,
        plan: kiloOnlySuperPlan,
        request: {
          model: 'nvidia/nemotron-3.5-super-vl:free',
          messages: [{ role: 'user', content: 'ping' }],
          stream: false,
        },
        nowMs,
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: { message: 'Model removed' } }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          }),
      }).catch((err: unknown) => err);

      expect(result404).toBeDefined();
      seenTimeouts.push(...timeoutSpy.mock.calls.map((c) => Number(c[1])));
      expect(seenTimeouts).toContain(45_000);
      const bucket =
        getLiveTelemetrySnapshotForTests()?.modelProviders[
          'nvidia/nemotron-3.5-super-vl:free::kilo-gateway'
        ];
      expect(bucket?.lastErrorCode).toBe('upstream_404');
      expect(bucket?.consecutive404Failures).toBe(1);

      timeoutSpy.mockClear();
      const lightningPlan = await planRouteExecution({
        requestedModel: 'nvidia/nemotron-3.5-lightning:free',
        allowFallback: false,
        principal,
        env,
        nowMs,
        resolveUserCredentials: async () => [
        {
          provider: 'kilo-gateway',
          keyLabel: 'primary',
          apiKey: 'test-kilo-placeholder',
          quotaSource: 'byok',
        },
      ],
      });
      const kiloOnlyLightningPlan = {
        ...lightningPlan,
        candidates: lightningPlan.candidates.filter((c) => c.route.provider === 'kilo-gateway'),
      };
      expect(kiloOnlyLightningPlan.candidates.length).toBeGreaterThan(0);

      let seenUrl = '';
      const okRes = await executeRoutedInference({
        env,
        plan: kiloOnlyLightningPlan,
        request: {
          model: 'nvidia/nemotron-3.5-lightning:free',
          messages: [{ role: 'user', content: 'hi' }],
          stream: false,
        },
        nowMs,
        fetchImpl: async (input) => {
          seenUrl = typeof input === 'string' ? input : input.toString();
          return new Response(
            JSON.stringify({
              id: 'chatcmpl_test',
              object: 'chat.completion',
              created: 1766755200,
              model: 'nvidia/nemotron-3.5-lightning:free',
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: 'ok' },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });
      expect(seenUrl.length).toBeGreaterThan(0);
      expect(okRes.upstream.stream).toBe(false);
      if (!okRes.upstream.stream) {
        expect(okRes.upstream.completion.choices[0]?.message.content).toBe('ok');
      }
      expect(timeoutSpy.mock.calls.map((c) => Number(c[1]))).toContain(40_000);
    } finally {
      timeoutSpy.mockRestore();
    }
  });
});
