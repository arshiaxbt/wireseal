// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import {
  getLiveTelemetrySnapshotForTests,
  recordLiveTelemetryFailure,
  resetLiveTelemetryForTests,
} from '../lib/live-telemetry.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import {
  classifyStructuralPaidFlipError,
  resetModelStatusCacheForTests,
} from '../lib/router.js';
import {
  createBaseTestEnv,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

describe('Commit 3 — Structural paid-flip classification & runtime passive auto-quarantine telemetry', () => {
  afterEach(() => {
    resetLiveTelemetryForTests();
    resetModelStatusCacheForTests();
    resetFallbackQuotaLimiterForTests();
  });

  it('classifies structural paid-flip error envelopes on 400/402/403 while isolating personal 402 balance and 429 rate-limit errors', () => {
    // Structural paid-flips MUST classify true
    expect(classifyStructuralPaidFlipError(402, 'The free tier has ended for this model.')).toBe(true);
    expect(classifyStructuralPaidFlipError(403, 'This endpoint is now paid-only.')).toBe(true);
    expect(classifyStructuralPaidFlipError(403, 'Credit card required to continue using this API.')).toBe(true);
    expect(classifyStructuralPaidFlipError(400, 'Model no longer free; requires a paid plan.')).toBe(true);
    expect(classifyStructuralPaidFlipError(402, 'Billing required to access inference.')).toBe(true);
    expect(classifyStructuralPaidFlipError(403, 'Please upgrade your plan to use this endpoint.')).toBe(true);

    // Personal account exhaustion / rate-limits MUST stay isolated (false)
    expect(classifyStructuralPaidFlipError(402, 'Insufficient credits on your account balance.')).toBe(false);
    expect(classifyStructuralPaidFlipError(402, 'Insufficient balance — please upgrade your plan to add credits.')).toBe(false);
    expect(classifyStructuralPaidFlipError(429, 'Rate limit exceeded. Upgrade plan for higher RPM.')).toBe(false);
    expect(classifyStructuralPaidFlipError(400, 'Invalid JSON body')).toBe(false);
    expect(classifyStructuralPaidFlipError(500, 'Free tier ended internal error')).toBe(false);
  });

  it('propagates structural paid_flip from BYOK inference into live telemetry while isolating personal 402/429 exhaustion', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_0000_0000_0000_0030';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_paid_flip_quarantine' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let mode: 'personal-402' | 'paid-flip-403' | 'gone-410' | 'not-found-404' = 'personal-402';
    const app = createGatewayApp({
      now: () => 1_767_100_000_000,
      resolveUserCredentials: async () => [
        { provider: 'groq', keyLabel: 'primary', apiKey: 'groq_test_0001', quotaSource: 'byok' },
      ],
      fetchImpl: async () => {
        if (mode === 'personal-402') {
          return new Response(
            JSON.stringify({ error: { message: 'Insufficient credits on your personal account.' } }),
            { status: 402, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (mode === 'paid-flip-403') {
          return new Response(
            JSON.stringify({ error: { message: 'Free tier has ended. Credit card required.' } }),
            { status: 403, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (mode === 'gone-410') {
          return new Response(JSON.stringify({ error: { message: 'Model retired.' } }), {
            status: 410,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: { message: 'Model not found.' } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const invoke = () =>
      app.request(
        'https://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            'X-Wireseal-Provider-Only': 'groq',
          },
          body: JSON.stringify({
            model: 'qwen/qwen3.8-27b',
            messages: [{ role: 'user', content: 'ping' }],
          }),
        },
        env,
      );

    // 1. Personal 402 balance error MUST NOT pollute global telemetry
    mode = 'personal-402';
    const personalRes = await invoke();
    expect(personalRes.status).toBe(402);
    expect(
      getLiveTelemetrySnapshotForTests()?.modelProviders['qwen/qwen3.8-27b::groq'],
    ).toBeUndefined();

    // 2. Structural paid-flip on HTTP 403 MUST record paid_flip globally (even on BYOK)
    resetFallbackQuotaLimiterForTests();
    mode = 'paid-flip-403';
    const flipRes = await invoke();
    expect(flipRes.status).toBe(403);
    const flipBucket =
      getLiveTelemetrySnapshotForTests()?.modelProviders['qwen/qwen3.8-27b::groq'];
    expect(flipBucket?.lastErrorCode).toBe('paid_flip');
    expect(flipBucket?.consecutiveFailures).toBe(1);

    // 3. Repeated 404s track consecutive404Failures accurately and 410 emits upstream_410
    resetLiveTelemetryForTests();
    for (let i = 0; i < 3; i++) {
      recordLiveTelemetryFailure(env, {
        quotaSource: 'byok',
        provider: 'groq',
        modelId: 'qwen/qwen3.8-27b',
        status: 404,
        errorCode: 'upstream_404',
        nowMs: 1_767_100_000_000 + i * 1_000,
      });
    }
    const bucket404 =
      getLiveTelemetrySnapshotForTests()?.modelProviders['qwen/qwen3.8-27b::groq'];
    expect(bucket404?.consecutive404Failures).toBe(3);
    expect(bucket404?.lastErrorCode).toBe('upstream_404');

    resetFallbackQuotaLimiterForTests();
    mode = 'gone-410';
    const goneRes = await invoke();
    expect(goneRes.status).toBe(410);
    const bucket410 =
      getLiveTelemetrySnapshotForTests()?.modelProviders['qwen/qwen3.8-27b::groq'];
    expect(bucket410?.lastErrorCode).toBe('upstream_410');
  });
});
