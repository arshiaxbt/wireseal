import {
  computeTrustScore,
  WIRESEAL_HEADERS,
  type ModelStatusSnapshot,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { KV_MODELS_STATUS_KEY } from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createMockWorkersAi,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

describe('Zero-Silent-Fallback Router, Quarantine & No-Training Only Policy', () => {
  beforeEach(() => {
    resetFallbackQuotaLimiterForTests();
    resetSigningKeyCacheForTests();
  });

  it('returns honest 429 with Retry-After on upstream rate limit when X-Wireseal-Allow-Fallback is absent, and falls back ONLY when explicitly opted in', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_fallback_test_1';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let groqCalls = 0;
    const ai = createMockWorkersAi(async () => {
      throw new Error('HTTP 429 Workers AI neurons daily rate limit exceeded');
    });

    const mockFetch: typeof globalThis.fetch = async () => {
      groqCalls++;
      return new Response(
        JSON.stringify({
          id: 'chatcmpl_groq_backup',
          object: 'chat.completion',
          created: 1766270000,
          model: 'openai/gpt-oss-120b',
          choices: [{ index: 0, message: { role: 'assistant', content: 'from groq backup' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json', 'x-groq-id': 'groq_fb_1' } },
      );
    };

    const app = createGatewayApp({ fetchImpl: mockFetch });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      AI: ai,
      GROQ_API_KEY: 'gsk_backup_key',
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. Default strict Zero-Silent-Fallback -> 429 + Retry-After, backup NEVER called
    const ctx1 = createMockExecutionContext();
    const res1 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          messages: [{ role: 'user', content: 'test' }],
        }),
      },
      env,
      ctx1.executionCtx,
    );
    expect(res1.status).toBe(429);
    expect(res1.headers.get('retry-after')).toBeTruthy();
    expect(groqCalls).toBe(0);
    await ctx1.flushWaitUntil();

    // 2. Explicit opt-in via X-Wireseal-Allow-Fallback: true -> falls back to Groq cleanly
    const ctx2 = createMockExecutionContext();
    const res2 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.ALLOW_FALLBACK]: 'true',
        },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          messages: [{ role: 'user', content: 'test' }],
        }),
      },
      env,
      ctx2.executionCtx,
    );
    expect(res2.status).toBe(200);
    expect(groqCalls).toBe(1);
    expect(res2.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('groq');
    expect(res2.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('openai/gpt-oss-120b');
    await ctx2.flushWaitUntil();
  });

  it('skips quarantined providers and enforces honest 503 for quarantined semantic alias targets unless opt-in fallback is passed', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_quarantine_test_2';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const quarantinedScore = computeTrustScore({
      proofTier: 'T1-Audited',
      passRate7d: 0.4,
      toolCallF1: 0.5,
      needleRecallScore: 0.5,
      zeroSilentFallbackClean: true,
      stalenessMinutes: 5,
      merkleLogConsistent: true,
      latestProbeFailed: true,
      quarantined: true,
    });

    const quarantinedSnapshot: ModelStatusSnapshot = {
      modelId: 'deepseek-v4.1-flash',
      proofTier: 'T1-Audited',
      status: 'quarantined',
      trustScore: quarantinedScore,
      lastProbedAt: '2026-12-20T22:00:00.000Z',
      passRate24h: 0,
      passRate7d: 0.4,
      consecutiveFailures: 2,
      quarantinedProviders: ['openrouter', 'pollinations'],
      medianTtftMs: null,
      medianTokensPerSec: null,
    };
    kv.seed(KV_MODELS_STATUS_KEY, { 'deepseek-v4.1-flash': quarantinedSnapshot });

    const ai = createMockWorkersAi(async (model) => {
      expect(model).toBe('@cf/nvidia/nemotron-3-120b-a12b');
      return {
        response: 'served by nemotron fallback',
        usage: { prompt_tokens: 6, completion_tokens: 4, total_tokens: 10 },
      };
    });

    const app = createGatewayApp();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      AI: ai,
      OPENROUTER_API_KEY: 'sk-or-test',
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // Without fallback header: wireseal/reasoning -> deepseek-v4.1-flash (quarantined) -> 503!
    const res1 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'wireseal/reasoning',
          messages: [{ role: 'user', content: 'solve 2+2' }],
        }),
      },
      env,
    );
    expect(res1.status).toBe(503);
    expect(res1.headers.get('retry-after')).toBeTruthy();

    // With X-Wireseal-Allow-Fallback: true -> falls back to nvidia/nemotron-3-120b-a12b cleanly & honestly!
    const res2 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.ALLOW_FALLBACK]: 'true',
        },
        body: JSON.stringify({
          model: 'wireseal/reasoning',
          messages: [{ role: 'user', content: 'solve 2+2' }],
        }),
      },
      env,
    );
    expect(res2.status).toBe(200);
    expect(res2.headers.get(WIRESEAL_HEADERS.MODEL_REQUESTED)).toBe('wireseal/reasoning');
    expect(res2.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('nvidia/nemotron-3-120b-a12b');
  });

  it('enforces No-Training Only (ZDR) header/workspace filter against upstream-trains models', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_zdr_test_3';
    await seedApiKeyInKv(kv, rawKey, { zdrOnly: true });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const app = createGatewayApp();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'AIza_test_byok',
        },
        body: JSON.stringify({
          model: 'gemini-4-hydrogen',
          messages: [{ role: 'user', content: 'private prompt' }],
        }),
      },
      env,
    );

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('zdr_policy_violation');
  });

  it('skips a single quarantined provider pre-flight and routes cleanly to a healthy provider for the exact same model', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_single_quarantine_4';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const degradedScore = computeTrustScore({
      proofTier: 'T1-Audited',
      passRate7d: 0.9,
      toolCallF1: 0.9,
      needleRecallScore: 0.9,
      zeroSilentFallbackClean: true,
      stalenessMinutes: 5,
      merkleLogConsistent: true,
      latestProbeFailed: false,
    });

    kv.seed(KV_MODELS_STATUS_KEY, {
      'openai/gpt-oss-120b': {
        modelId: 'openai/gpt-oss-120b',
        proofTier: 'T1-Audited',
        status: 'degraded',
        trustScore: degradedScore,
        lastProbedAt: '2026-12-20T22:00:00.000Z',
        passRate24h: 0.9,
        passRate7d: 0.9,
        consecutiveFailures: 0,
        quarantinedProviders: ['cloudflare-workers-ai'],
        medianTtftMs: 120,
        medianTokensPerSec: 450,
      } satisfies ModelStatusSnapshot,
    });

    let cfCalled = false;
    const ai = createMockWorkersAi(async () => {
      cfCalled = true;
      return { response: 'should not be called' };
    });

    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          id: 'chatcmpl_groq_healthy',
          object: 'chat.completion',
          created: 1766270000,
          model: 'openai/gpt-oss-120b',
          choices: [
            { index: 0, message: { role: 'assistant', content: 'from healthy groq' }, finish_reason: 'stop' },
          ],
          usage: { prompt_tokens: 4, completion_tokens: 3, total_tokens: 7 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const app = createGatewayApp({ fetchImpl: mockFetch });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      AI: ai,
      GROQ_API_KEY: 'gsk_healthy',
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      },
      env,
    );

    expect(res.status).toBe(200);
    expect(cfCalled).toBe(false);
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('groq');
    expect(res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('openai/gpt-oss-120b');
  });
});
