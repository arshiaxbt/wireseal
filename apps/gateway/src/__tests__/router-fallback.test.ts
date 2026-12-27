// SPDX-License-Identifier: AGPL-3.0-only
import {
  computeTrustScore,
  WIRESEAL_HEADERS,
  type ModelStatusSnapshot,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { KV_MODELS_STATUS_KEY, resetModelStatusCacheForTests } from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

describe('Zero-Silent-Fallback Router, Quarantine & No-Training Only Policy', () => {
  beforeEach(() => {
    resetFallbackQuotaLimiterForTests();
    resetSigningKeyCacheForTests();
    resetModelStatusCacheForTests();
    resetAuthCachesForTests();
  });

  it('returns honest 429 with Retry-After for pinned models when X-Wireseal-Allow-Fallback is absent, and falls back ONLY when explicitly opted in', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_fallback_test_1';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const calledModels: string[] = [];
    const mockFetch: typeof globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      calledModels.push(body.model);

      if (body.model === 'z-ai/glm-5.3:free') {
        return new Response(
          JSON.stringify({ error: { message: 'OpenRouter rate limit exceeded' } }),
          { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '45' } },
        );
      }

      return new Response(
        JSON.stringify({
          id: 'chatcmpl_or_backup',
          object: 'chat.completion',
          created: 1766275200,
          model: body.model,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'from intellect-4 fallback' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'x-openrouter-request-id': 'or_fb_1' },
        },
      );
    };

    let nowMs = Date.parse('2026-12-27T00:00:00Z');
    const app = createGatewayApp({ fetchImpl: mockFetch, now: () => nowMs });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. Pinned model with strict Zero-Silent-Swap -> 429 + Retry-After, sibling model NEVER called
    const ctx1 = createMockExecutionContext();
    const res1 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-user-key',
          'X-Wireseal-Provider-Auth': 'oauth-openrouter',
        },
        body: JSON.stringify({
          model: 'z-ai/glm-5.3:free',
          messages: [{ role: 'user', content: 'test' }],
        }),
      },
      env,
      ctx1.executionCtx,
    );
    expect(res1.status).toBe(429);
    expect(res1.headers.get('retry-after')).toBe('45');
    expect(calledModels).toEqual(['z-ai/glm-5.3:free']);
    await ctx1.flushWaitUntil();

    // Opting into fallback cannot bypass the same key's active cooldown.
    const ctx2 = createMockExecutionContext();
    const requestWithFallback = () => app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-user-key',
          'X-Wireseal-Provider-Auth': 'oauth-openrouter',
          [WIRESEAL_HEADERS.ALLOW_FALLBACK]: 'true',
        },
        body: JSON.stringify({
          model: 'z-ai/glm-5.3:free',
          messages: [{ role: 'user', content: 'test' }],
        }),
      },
      env,
      ctx2.executionCtx,
    );
    const blocked = await requestWithFallback();
    expect(blocked.status).toBe(429);
    expect(calledModels).toEqual(['z-ai/glm-5.3:free']);
    await ctx2.flushWaitUntil();

    // The sibling becomes eligible once the credential cooldown expires.
    nowMs += 45_000;
    const res2 = await requestWithFallback();
    expect(res2.status).toBe(200);
    expect(res2.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('openrouter');
    expect(res2.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).not.toBe('z-ai/glm-5.3:free');
    await ctx2.flushWaitUntil();
  });

  it('enforces honest 503 for quarantined pinned models unless opt-in fallback is passed, while semantic aliases auto-route around quarantine', async () => {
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
      modelId: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      proofTier: 'T1-Audited',
      status: 'quarantined',
      trustScore: quarantinedScore,
      lastProbedAt: '2026-12-21T00:00:00.000Z',
      passRate24h: 0,
      passRate7d: 0.4,
      consecutiveFailures: 2,
      quarantinedProviders: ['openrouter', 'nvidia-nim'],
      medianTtftMs: null,
      medianTokensPerSec: null,
    };
    kv.seed(KV_MODELS_STATUS_KEY, {
      'nvidia/nemotron-3-ultra-550b-a55b:free': quarantinedSnapshot,
    });

    const mockFetch: typeof globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      expect(body.model).toBe('prime-intellect/intellect-4:free');
      return new Response(
        JSON.stringify({
          id: 'chatcmpl_intellect4_fb',
          object: 'chat.completion',
          created: 1766275200,
          model: 'prime-intellect/intellect-4:free',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'served by intellect-4 fallback' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 6, completion_tokens: 4, total_tokens: 10 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const app = createGatewayApp({ fetchImpl: mockFetch });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. Pinned model quarantined without fallback header -> 503!
    const res1 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-user-key',
          'X-Wireseal-Provider-Auth': 'oauth-openrouter',
        },
        body: JSON.stringify({
          model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
          messages: [{ role: 'user', content: 'solve 2+2' }],
        }),
      },
      env,
    );
    expect(res1.status).toBe(503);
    expect(res1.headers.get('retry-after')).toBeTruthy();

    // 2. Pinned model WITH X-Wireseal-Allow-Fallback: true -> falls back to healthy intellect-4!
    const res2 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-user-key',
          'X-Wireseal-Provider-Auth': 'oauth-openrouter',
          [WIRESEAL_HEADERS.ALLOW_FALLBACK]: 'true',
        },
        body: JSON.stringify({
          model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
          messages: [{ role: 'user', content: 'solve 2+2' }],
        }),
      },
      env,
    );
    expect(res2.status).toBe(200);
    expect(res2.headers.get(WIRESEAL_HEADERS.MODEL_REQUESTED)).toBe(
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    );
    expect(res2.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe(
      'prime-intellect/intellect-4:free',
    );

    // 3. Semantic alias wireseal/reasoning auto-skips quarantined nemotron-3-ultra and routes straight to intellect-4!
    const res3 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-user-key',
          'X-Wireseal-Provider-Auth': 'oauth-openrouter',
        },
        body: JSON.stringify({
          model: 'wireseal/reasoning',
          messages: [{ role: 'user', content: 'solve 2+2' }],
        }),
      },
      env,
    );
    expect(res3.status).toBe(200);
    expect(res3.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe(
      'prime-intellect/intellect-4:free',
    );
  });

  it('enforces fail-closed HTTP 422 zdr_route_unavailable when ZDR-only policy has zero ZDR routes', async () => {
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
          model: 'google/gemini-4-hydrogen',
          messages: [{ role: 'user', content: 'private prompt' }],
        }),
      },
      env,
    );

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('zdr_route_unavailable');
  });

  it('skips a single quarantined provider pre-flight and routes cleanly to a healthy preferred BYOK provider for the exact same model', async () => {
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
      'nvidia/nemotron-3-ultra-550b-a55b:free': {
        modelId: 'nvidia/nemotron-3-ultra-550b-a55b:free',
        proofTier: 'T1-Audited',
        status: 'degraded',
        trustScore: degradedScore,
        lastProbedAt: '2026-12-21T00:00:00.000Z',
        passRate24h: 0.9,
        passRate7d: 0.9,
        consecutiveFailures: 0,
        quarantinedProviders: ['openrouter'],
        medianTtftMs: 280,
        medianTokensPerSec: 68,
      } satisfies ModelStatusSnapshot,
    });

    let openRouterCalled = false;
    const mockFetch: typeof globalThis.fetch = async (input) => {
      if (String(input).includes('openrouter.ai')) {
        openRouterCalled = true;
      }
      expect(String(input)).toBe('https://integrate.api.nvidia.com/v1/chat/completions');
      return new Response(
        JSON.stringify({
          id: 'chatcmpl_nim_healthy',
          object: 'chat.completion',
          created: 1766275200,
          model: 'nvidia/nemotron-3-ultra-550b-a55b',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'from healthy nvidia-nim' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 4, completion_tokens: 3, total_tokens: 7 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const app = createGatewayApp({ fetchImpl: mockFetch });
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
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'nvapi-user-nim-key',
          'X-Wireseal-Provider': 'nvidia-nim',
        },
        body: JSON.stringify({
          model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      },
      env,
    );

    expect(res.status).toBe(200);
    expect(openRouterCalled).toBe(false);
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe(
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    );
  });

  it('performs same-model cross-provider 429/502/503 failover without ever silently swapping models (both /v1/chat/completions and /v1/messages)', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_same_model_failover_5';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const cfFailoverAcc = 'b1c2d3e4f5a60718293a4b5c6d7e8f90';
    const attempted: Array<{ url: string; model: string }> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body)) as { model: string };
      attempted.push({ url, model: body.model });

      // OpenRouter (priority 1) returns 429
      if (url.includes('openrouter.ai')) {
        return new Response(JSON.stringify({ error: { message: 'OR pool busy' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '45' },
        });
      }
      // Vaaya (priority 2, free ZDR) returns 502
      if (url.includes('vaaya.ai')) {
        return new Response(JSON.stringify({ error: { message: 'Vaaya bad gateway' } }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      // Cloudflare Workers AI (priority 3) serves exact same canonical model Gemma 4 26B A4B!
      return new Response(
        JSON.stringify({
          id: 'chatcmpl_cf_gemma26b',
          object: 'chat.completion',
          created: 1766275200,
          model: '@cf/google/gemma-4-26b-a4b-it',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'same canonical Gemma 4 26B via Cloudflare' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 8, completion_tokens: 6, total_tokens: 14 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const app = createGatewayApp({
      fetchImpl: mockFetch,
      resolveProviderCredential: async ({ provider }) => {
        if (provider === 'openrouter') {
          return { apiKey: 'sk-or-v1-user-or', quotaSource: 'oauth-openrouter' };
        }
        if (provider === 'vaaya') {
          return { apiKey: 'vaaya_sk_user_key', quotaSource: 'byok' };
        }
        if (provider === 'cloudflare-workers-ai') {
          return { apiKey: `${cfFailoverAcc}:cf_failover_tok`, quotaSource: 'byok' };
        }
        return null;
      },
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // Note: X-Wireseal-Allow-Fallback is NOT set — same-model failover MUST succeed without swapping models!
    const res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-26b-a4b-it:free',
          messages: [{ role: 'user', content: 'hello failover' }],
        }),
      },
      env,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('google/gemma-4-26b-a4b-it:free');
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(res.headers.get(WIRESEAL_HEADERS.QUOTA_SOURCE)).toBe('byok');
    expect(res.headers.get('x-wireseal-failover-count')).toBe('2');
    expect(res.headers.get('x-wireseal-attempted-providers')).toBe(
      'openrouter,vaaya,cloudflare-workers-ai',
    );
    expect(attempted).toEqual([
      { url: 'https://openrouter.ai/api/v1/chat/completions', model: 'google/gemma-4-26b-a4b-it:free' },
      { url: 'https://vaaya.ai/api/llm/v1/chat/completions', model: 'google/gemma-4-26b-a4b-it:free' },
      {
        url: `https://api.cloudflare.com/client/v4/accounts/${cfFailoverAcc}/ai/v1/chat/completions`,
        model: '@cf/google/gemma-4-26b-a4b-it',
      },
    ]);

    // Subsequent call on Anthropic /v1/messages skips cooled-down OpenRouter & Vaaya upfront -> straight to Cloudflare!
    attempted.length = 0;
    const msgRes = await app.request(
      'http://api.wireseal.dev/v1/messages',
      {
        method: 'POST',
        headers: {
          'x-api-key': rawKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-26b-a4b-it:free',
          max_tokens: 128,
          messages: [{ role: 'user', content: 'hello messages failover' }],
        }),
      },
      env,
    );
    expect(msgRes.status).toBe(200);
    expect(msgRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('google/gemma-4-26b-a4b-it:free');
    expect(msgRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(msgRes.headers.get('x-wireseal-failover-count')).toBe('0');
    expect(attempted).toEqual([
      {
        url: `https://api.cloudflare.com/client/v4/accounts/${cfFailoverAcc}/ai/v1/chat/completions`,
        model: '@cf/google/gemma-4-26b-a4b-it',
      },
    ]);
  });

  it('surfaces honest 429 with retry_after and NEVER silently downgrades models when all connected routes for a canonical model are rate-limited', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_all_routes_429_6';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const attemptedModels: string[] = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body)) as { model: string };
      attemptedModels.push(`${url}::${body.model}`);

      if (url.includes('api.groq.com')) {
        return new Response(JSON.stringify({ error: { message: 'Groq 429' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '40' },
        });
      }
      return new Response(JSON.stringify({ error: { message: 'Cloudflare 429' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '18' },
      });
    };

    const cfAccountId = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const app = createGatewayApp({
      fetchImpl: mockFetch,
      resolveProviderCredential: async ({ provider }) => {
        if (provider === 'groq') return { apiKey: 'gsk_user', quotaSource: 'byok' };
        if (provider === 'cloudflare-workers-ai') {
          return { apiKey: `${cfAccountId}:cf_user_tok_1234`, quotaSource: 'byok' };
        }
        if (provider === 'openrouter') return { apiKey: 'sk-or-v1-unused', quotaSource: 'oauth-openrouter' };
        return null;
      },
    });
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
        },
        body: JSON.stringify({
          model: 'qwen/qwen3.8-27b',
          messages: [{ role: 'user', content: 'fast reasoning' }],
        }),
      },
      env,
    );

    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('18');
    const body = (await res.json()) as {
      error: { code: string; message: string; retry_after?: number };
    };
    expect(body.error.code).toBe('all_provider_routes_rate_limited');
    expect(body.error.retry_after).toBe(18);
    expect(body.error.message).toContain('groq (429)');
    expect(body.error.message).toContain('cloudflare-workers-ai (429)');
    // Strictly ZERO silent model swap — only Groq and Cloudflare routes for qwen/qwen3.8-27b were tried!
    expect(attemptedModels).toEqual([
      'https://api.groq.com/openai/v1/chat/completions::qwen/qwen3.8-27b',
      `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/ai/v1/chat/completions::@cf/qwen/qwen3.8-27b`,
    ]);
  });
});
