// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { resetLiveTelemetryForTests } from '../lib/live-telemetry.js';
import {
  clearProviderCooldown,
  getActiveProviderCooldowns,
  resetFallbackQuotaLimiterForTests,
} from '../lib/quota-do.js';
import { emitGatewayTelemetryAndObservability } from '../lib/receipt-stream.js';
import {
  applyMidStreamFailureCooldown,
  getSessionStickyProvider,
  recordSessionStickyProvider,
  resetSessionAffinityCacheForTests,
} from '../lib/router.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createTestSigningEnv,
  MockAnalyticsEngine,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

describe('V8.0 Backend Audit Hardening — Mid-Stream Cooldowns & Analytics Engine blob8 Tags', () => {
  afterEach(() => {
    resetLiveTelemetryForTests();
    resetFallbackQuotaLimiterForTests();
    resetSessionAffinityCacheForTests();
  });

  it('applies per-key DO cooldown and evicts session-sticky affinity after mid-stream 502 so the next :never-stop turn steers to a healthy fallback', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_midstream_cooldown_test';
    const userId = 'user_midstream_cooldown_1';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_midstream_1', userId });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v80-audit');
    const ae = new MockAnalyticsEngine();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
      USAGE_AE: ae,
    });

    const encoder = new TextEncoder();
    const calledUrls: string[] = [];
    let nowMs = Date.parse('2026-12-31T10:00:00.000Z');

    const app = createGatewayApp({
      now: () => nowMs,
      resolveUserCredentials: async () => [
        { provider: 'munito', keyLabel: 'munito-primary', apiKey: 'munito-test-key', quotaSource: 'byok' },
        { provider: 'tokenrouter', keyLabel: 'tr-backup', apiKey: 'tr-test-key', quotaSource: 'byok' },
      ],
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        calledUrls.push(url);
        if (url.includes('munito')) {
          let pullCount = 0;
          return new Response(
            new ReadableStream<Uint8Array>({
              pull(controller) {
                if (pullCount++ === 0) {
                  controller.enqueue(
                    encoder.encode(
                      'data: {"id":"m1","model":"deepseek-ai/deepseek-v4.1-flash-1214","choices":[{"index":0,"delta":{"content":"starting..."}}]}\n\n',
                    ),
                  );
                  return;
                }
                controller.enqueue(
                  encoder.encode(
                    'event: error\ndata: {"error":{"type":"upstream_error","status":502,"message":"upstream bad gateway mid-stream"}}\n\n',
                  ),
                );
                controller.close();
              },
            }),
            { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
          );
        }
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  'data: {"id":"tr1","model":"deepseek/deepseek-v4.1-flash-1214-free","choices":[{"index":0,"delta":{"content":"recovered cleanly"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
                ),
              );
              controller.close();
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        );
      },
    });

    // Turn 1: hits munito (priority 1), starts streaming, then fails mid-stream with 502.
    const ctx1 = createMockExecutionContext();
    const body = JSON.stringify({
      model: 'deepseek/deepseek-v4.1-flash-1214:never-stop',
      stream: true,
      messages: [{ role: 'user', content: 'Explain RFC 6962 proofs' }],
    });
    const res1 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body,
      },
      env,
      ctx1.executionCtx,
    );
    expect(res1.status).toBe(200);
    expect(res1.headers.get('X-Wireseal-Upstream-Provider')).toBe('munito');
    await res1.text();
    await ctx1.flushWaitUntil();

    // Verify Analytics Engine blob8 captured mid-stream error tag (not blank)
    expect(ae.points).toHaveLength(1);
    expect(ae.points[0]?.doubles?.[0]).toBe(502);
    expect(ae.points[0]?.blobs?.[7]).toBe('upstream_502');

    // Verify DO cooldown was actively registered on munito
    const cooldowns = await getActiveProviderCooldowns(env, { userId, nowMs: nowMs + 1_000 });
    expect(cooldowns.some((c) => c.provider === 'munito' && c.keyLabel === 'munito-primary')).toBe(true);

    // Turn 2 (5 seconds later, identical prompt/session): MUST bypass cooled-down munito and route to tokenrouter!
    nowMs += 5_000;
    const ctx2 = createMockExecutionContext();
    const res2 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body,
      },
      env,
      ctx2.executionCtx,
    );
    expect(res2.status).toBe(200);
    expect(res2.headers.get('X-Wireseal-Upstream-Provider')).toBe('tokenrouter');
    const sse2 = await res2.text();
    expect(sse2).toContain('recovered cleanly');
    await ctx2.flushWaitUntil();
    expect(calledUrls).toHaveLength(2);
    expect(ae.points).toHaveLength(2);
    expect(ae.points[1]?.doubles?.[0]).toBe(200);
    expect(ae.points[1]?.blobs?.[7]).toBe('');
  });

  it('enforces exact mid-stream cooldown durations (402=900s, 429/5xx=45s) and ignores client/policy tool errors', async () => {
    const env = createBaseTestEnv({ GATEWAY_KV: new MockKVNamespace() });
    const nowMs = Date.parse('2026-12-31T12:00:00.000Z');
    const userId = 'user_midstream_matrix';
    const sessionKey = `${userId}:fp:matrix`;

    recordSessionStickyProvider(sessionKey, 'munito', nowMs);
    expect(getSessionStickyProvider(sessionKey, nowMs)).toBe('munito');

    // Policy/client-bound tool error codes must NOT cool down the provider or evict affinity
    const skipped = await applyMidStreamFailureCooldown({
      env,
      userId,
      provider: 'munito',
      keyLabel: 'default',
      sessionKey,
      midStreamErrorStatus: 502,
      midStreamErrorCode: 'tool_call_resource_limit',
      nowMs,
    });
    expect(skipped).toBe(false);
    expect(getSessionStickyProvider(sessionKey, nowMs)).toBe('munito');
    expect(await getActiveProviderCooldowns(env, { userId, nowMs })).toHaveLength(0);

    // 402 balance exhausted -> 900s cooldown + clears session affinity
    const applied402 = await applyMidStreamFailureCooldown({
      env,
      userId,
      provider: 'munito',
      keyLabel: 'k-402',
      sessionKey,
      midStreamErrorStatus: 402,
      midStreamErrorCode: 'upstream_402',
      nowMs,
    });
    expect(applied402).toBe(true);
    expect(getSessionStickyProvider(sessionKey, nowMs)).toBeUndefined();
    const cds402 = await getActiveProviderCooldowns(env, { userId, nowMs });
    expect(cds402.find((c) => c.keyLabel === 'k-402')?.cooldownUntilMs).toBe(nowMs + 900_000);

    // 429 rate limit -> 45s cooldown
    await clearProviderCooldown(env, { userId });
    const applied429 = await applyMidStreamFailureCooldown({
      env,
      userId,
      provider: 'openrouter',
      keyLabel: 'k-429',
      midStreamErrorStatus: 429,
      midStreamErrorCode: 'upstream_429',
      nowMs,
    });
    expect(applied429).toBe(true);
    const cds429 = await getActiveProviderCooldowns(env, { userId, nowMs });
    expect(cds429.find((c) => c.keyLabel === 'k-429')?.cooldownUntilMs).toBe(nowMs + 45_000);
  });

  it('tags USAGE_AE blob8 distinctly for blocked_undeclared, silent_swap, and normal 200', async () => {
    const ae = new MockAnalyticsEngine();
    const env = createBaseTestEnv({ GATEWAY_KV: new MockKVNamespace(), USAGE_AE: ae });
    const nowMs = Date.parse('2026-12-31T12:30:00.000Z');
    const base = {
      env,
      fetchImpl: async () => new Response('{}', { status: 200 }),
      nowMs,
      userId: 'user_blob8_tag',
      protocol: 'openai' as const,
      modelRequested: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      modelServed: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      upstreamProvider: 'openrouter',
      quotaSource: 'oauth-openrouter' as const,
      stream: true,
      promptTokens: 10,
      completionTokens: 0,
      ttftMs: 900,
      latencyMs: 1300,
      skipLiveObservation: true,
    };

    await emitGatewayTelemetryAndObservability({ ...base, status: 502, toolCallBlocked: true });
    await emitGatewayTelemetryAndObservability({ ...base, status: 502, silentSwapDetected: true });
    await emitGatewayTelemetryAndObservability({ ...base, status: 200 });

    expect(ae.points.map((p) => [p.doubles?.[0], p.blobs?.[7]])).toEqual([
      [502, 'blocked_undeclared'],
      [502, 'silent_swap'],
      [200, ''],
    ]);
  });
});
