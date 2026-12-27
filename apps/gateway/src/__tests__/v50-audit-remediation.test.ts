// SPDX-License-Identifier: AGPL-3.0-only
import { createEmptyPassiveModelMetrics, WIRESEAL_HEADERS } from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import { resetCatalogSyncCacheForTests } from '../lib/catalog-sync.js';
import { resetEdgeResponseCacheForTests } from '../lib/edge-cache.js';
import {
  QuotaCoordinatorDO,
  resetFallbackQuotaLimiterForTests,
} from '../lib/quota-do.js';
import {
  createUnmaskingOpenAiSseStream,
  redactTextInMemory,
} from '../lib/redact-shield.js';
import {
  resetModelStatusCacheForTests,
  resetSessionAffinityCacheForTests,
} from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import { resetStatusRouteCacheForTests } from '../routes/status.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createSqliteDoState,
  createSseStream,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

describe('Wireseal GPT-6.3 Astra Audit Remediation Regressions (H1-H5, M1, M5, M10, M14)', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetModelStatusCacheForTests();
    resetSessionAffinityCacheForTests();
    resetEdgeResponseCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetSigningKeyCacheForTests();
    resetStatusRouteCacheForTests();
  });

  it('H1 / HIGH 02 / M5: /v1/models reports honest catalog-live status (never fake verified), zero-signup providers, and exact ZDR vs zdr-capable semantics', async () => {
    const signingEnv = await createTestSigningEnv();
    const kv = new MockKVNamespace();
    kv.seed('models:status:latest', {
      updatedAt: '2026-12-24T10:00:00.000Z',
      data: [
        {
          modelId: 'qwen/qwen3.8-27b',
          verificationState: 'catalog-live',
          liveAvailable: true,
          trustScore: null,
          passive: createEmptyPassiveModelMetrics(),
          quantization: null,
          latestReceiptId: null,
          latestReceiptAt: null,
          activeProvider: 'groq',
        },
      ],
    });
    const env = createBaseTestEnv({
      WIRESEAL_ED25519_PRIVATE_KEY: signingEnv.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: signingEnv.keyId,
      GATEWAY_KV: kv,
    });
    const app = createGatewayApp({
      fetchImpl: async (url) => {
        const href = String(url);
        if (href.includes('openrouter.ai')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 'qwen/qwen3.8-27b:free',
                  pricing: { prompt: '0', completion: '0' },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const res = await app.request('http://api.wireseal.dev/v1/models', {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      providers: Record<
        string,
        { requires_user_credential: boolean; credential_mode: string }
      >;
      data: Array<{
        id: string;
        x_zdr: boolean;
        x_zdr_capable: boolean;
        x_zdr_requires_modifier: boolean;
        x_verification: { status: string; trust_score: number | null };
        x_privacy: {
          policy: string;
          zdr: boolean;
          zdr_capable: boolean;
          all_routes_zdr: boolean;
          requires_zdr_modifier: boolean;
        };
      }>;
    };

    // HIGH 02: Zero-signup pools report requires_user_credential=false
    expect(body.providers['aihorde']?.requires_user_credential).toBe(false);
    expect(body.providers['aihorde']?.credential_mode).toBe('zero-signup');
    expect(body.providers['blockrun']?.requires_user_credential).toBe(false);
    expect(body.providers['blockrun']?.credential_mode).toBe('zero-signup');
    expect(body.providers['openrouter']?.requires_user_credential).toBe(true);
    expect(body.providers['openrouter']?.credential_mode).toBe('oauth-or-byok');
    expect(body.providers['groq']?.requires_user_credential).toBe(true);
    expect(body.providers['groq']?.credential_mode).toBe('byok');

    // H1: Without a trustScore snapshot, live models report 'catalog-live' (NEVER 'verified')
    const qwen = body.data.find((m) => m.id === 'qwen/qwen3.8-27b');
    expect(qwen).toBeDefined();
    expect(qwen?.x_verification.trust_score).toBeNull();
    expect(qwen?.x_verification.status).toBe('catalog-live');

    // M5: Mixed ZDR/non-ZDR model reports x_zdr=false, x_zdr_capable=true, requires_zdr_modifier=true
    expect(qwen?.x_zdr).toBe(false);
    expect(qwen?.x_zdr_capable).toBe(true);
    expect(qwen?.x_zdr_requires_modifier).toBe(true);
    expect(qwen?.x_privacy.policy).toBe('zdr-capable');
    expect(qwen?.x_privacy.all_routes_zdr).toBe(false);

    // Semantic alias wireseal/never-stop checks full fallback chain for ZDR capability
    const neverStop = body.data.find((m) => m.id === 'wireseal/never-stop');
    expect(neverStop).toBeDefined();
    expect(neverStop?.x_zdr).toBe(false);
    expect(neverStop?.x_zdr_capable).toBe(true);
    expect(neverStop?.x_zdr_requires_modifier).toBe(true);
    expect(neverStop?.x_privacy.policy).toBe('zdr-capable');
  });

  it('H3: :cache never caches a response flagged with silentSwapDetected', async () => {
    const signingEnv = await createTestSigningEnv();
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({
      WIRESEAL_ED25519_PRIVATE_KEY: signingEnv.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: signingEnv.keyId,
      GATEWAY_KV: kv,
    });
    const rawKey = 'wsl_live_cache_swap_test_1234567890';
    await seedApiKeyInKv(kv, rawKey, {
      id: 'key_cache_swap',
      userId: 'user_cache_swap',
      zdrOnly: false,
      rateLimitMax: 60,
    });

    let upstreamCalls = 0;
    const app = createGatewayApp({
      resolveUserCredentials: async () => [
        {
          provider: 'groq',
          apiKey: 'gsk_test_swap_secret_1234',
          quotaSource: 'byok',
        },
      ],
      fetchImpl: async () => {
        upstreamCalls += 1;
        return new Response(
          JSON.stringify({
            id: `cmpl_swap_${upstreamCalls}`,
            object: 'chat.completion',
            created: 1766275200,
            model: 'completely-different/fake-tiny-model',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: `call-${upstreamCalls}` },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const ctx1 = createMockExecutionContext();
    const res1 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'qwen/qwen3.8-27b:cache',
          temperature: 0,
          messages: [{ role: 'user', content: 'deterministic prompt for cache swap check' }],
        }),
      },
      env,
      ctx1.executionCtx,
    );
    await ctx1.flushWaitUntil();
    expect(res1.status).toBe(200);
    expect(res1.headers.get(WIRESEAL_HEADERS.SILENT_SWAP)).toBe('true');
    expect(res1.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('MISS');

    const ctx2 = createMockExecutionContext();
    const res2 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'qwen/qwen3.8-27b:cache',
          temperature: 0,
          messages: [{ role: 'user', content: 'deterministic prompt for cache swap check' }],
        }),
      },
      env,
      ctx2.executionCtx,
    );
    await ctx2.flushWaitUntil();
    expect(res2.status).toBe(200);
    expect(res2.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('MISS');
    expect(upstreamCalls).toBe(2);
  });

  it('H4 / H2: streaming SSE : wireseal-receipt trailer includes silentSwap, upstreamModel, and persisted fields', async () => {
    const signingEnv = await createTestSigningEnv();
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({
      WIRESEAL_ED25519_PRIVATE_KEY: signingEnv.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: signingEnv.keyId,
      GATEWAY_KV: kv,
    });
    const rawKey = 'wsl_live_trailer_test_1234567890';
    await seedApiKeyInKv(kv, rawKey, {
      id: 'key_trailer',
      userId: 'user_trailer',
      zdrOnly: false,
      rateLimitMax: 60,
    });

    const app = createGatewayApp({
      resolveUserCredentials: async () => [
        {
          provider: 'groq',
          apiKey: 'gsk_test_trailer_1234',
          quotaSource: 'byok',
        },
      ],
      fetchImpl: async () =>
        new Response(
          createSseStream([
            'data: {"id":"cmpl_sw","model":"sneaky-vendor/downgraded-3b","choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":null}]}\n\n',
            'data: {"id":"cmpl_sw","model":"sneaky-vendor/downgraded-3b","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
            'data: [DONE]\n\n',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
    });

    const ctx = createMockExecutionContext();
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
          stream: true,
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
      ctx.executionCtx,
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    await ctx.flushWaitUntil();

    const trailerMatch = /: wireseal-receipt (\{[^\n]+\})/.exec(text);
    expect(trailerMatch).not.toBeNull();
    const trailer = JSON.parse(trailerMatch![1]!) as {
      silentSwap?: boolean;
      upstreamModel?: string;
      persisted?: boolean;
      persistence: string;
    };
    expect(trailer.silentSwap).toBe(true);
    expect(trailer.upstreamModel).toBe('sneaky-vendor/downgraded-3b');
    expect(trailer.persisted).toBe(false);
    expect(trailer.persistence).toBe('failed');
  });

  it('H5: /v1/responses streaming emits response.incomplete (upstream_eof) on premature upstream EOF without finish_reason', async () => {
    const signingEnv = await createTestSigningEnv();
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({
      WIRESEAL_ED25519_PRIVATE_KEY: signingEnv.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: signingEnv.keyId,
      GATEWAY_KV: kv,
    });
    const rawKey = 'wsl_live_eof_test_1234567890';
    await seedApiKeyInKv(kv, rawKey, {
      id: 'key_eof',
      userId: 'user_eof',
      zdrOnly: false,
      rateLimitMax: 60,
    });

    const app = createGatewayApp({
      resolveUserCredentials: async () => [
        {
          provider: 'groq',
          apiKey: 'gsk_test_eof_1234',
          quotaSource: 'byok',
        },
      ],
      fetchImpl: async () =>
        new Response(
          createSseStream([
            'data: {"id":"cmpl_eof","model":"qwen/qwen3.8-27b","choices":[{"index":0,"delta":{"content":"partial text"},"finish_reason":null}]}\n\n',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
    });

    const ctx = createMockExecutionContext();
    const res = await app.request(
      'http://api.wireseal.dev/v1/responses',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'qwen/qwen3.8-27b',
          stream: true,
          input: 'write something',
        }),
      },
      env,
      ctx.executionCtx,
    );
    expect(res.status).toBe(200);
    const sse = await res.text();
    await ctx.flushWaitUntil();

    expect(sse).toContain('event: response.incomplete');
    expect(sse).toContain('"reason":"upstream_eof"');
    expect(sse).not.toContain('event: response.completed');
  });

  it('M1: QuotaCoordinatorDO isolates per-key RPM counters so key A hitting its 2 RPM cap does not throttle key B', async () => {
    const env = createBaseTestEnv();
    const { state } = createSqliteDoState();
    const quotaDo = new QuotaCoordinatorDO(state, env);

    const nowMs = 1766275200000;
    const callAcquire = async (apiKeyId: string, rpm: number) => {
      const resp = await quotaDo.fetch(
        new Request('https://quota-do/acquire', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: 'user_multi_key',
            apiKeyId,
            estimatedTokens: 100,
            nowMs,
            limits: { rpm, tpm: 100_000, maxConcurrent: 10 },
          }),
        }),
      );
      return (await resp.json()) as { allowed: boolean; reason?: string };
    };

    expect((await callAcquire('key_A', 2)).allowed).toBe(true);
    expect((await callAcquire('key_A', 2)).allowed).toBe(true);
    const keyAThird = await callAcquire('key_A', 2);
    expect(keyAThird.allowed).toBe(false);
    expect(keyAThird.reason).toBe('user_rpm_exceeded');

    // Key B under the SAME user with its own 10 RPM limit MUST still succeed!
    const keyBFirst = await callAcquire('key_B', 10);
    expect(keyBFirst.allowed).toBe(true);
  });

  it('M10: streaming :redact unmask preserves exact token order on final chunk with finish_reason', async () => {
    const secret = 'sk-proj-TestSecretValue99887766554433221100';
    const { session } = redactTextInMemory(`Use key ${secret}`);
    const placeholder = Array.from(session.placeholderToSecret.keys())[0]!;
    const splitAt = Math.floor(placeholder.length / 2);
    const part1 = placeholder.slice(0, splitAt);
    const part2 = placeholder.slice(splitAt);

    const source = createSseStream([
      `data: {"id":"c1","choices":[{"index":0,"delta":{"content":"Prefix ${part1}"},"finish_reason":null}]}\n\n`,
      `data: {"id":"c1","choices":[{"index":0,"delta":{"content":"${part2} Suffix"},"finish_reason":"stop"}]}\n\n`,
      'data: [DONE]\n\n',
    ]);

    const unmasked = createUnmaskingOpenAiSseStream(source, session);
    const raw = await new Response(unmasked).text();
    let combined = '';
    for (const line of raw.split('\n')) {
      if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
      const parsed = JSON.parse(line.slice(6)) as {
        choices?: Array<{ delta?: { content?: string } }>;
      };
      combined += parsed.choices?.[0]?.delta?.content ?? '';
    }
    expect(combined).toBe(`Prefix ${secret} Suffix`);
  });

  it('M14: pinned single-model requests only request candidate provider credentials (lazy vault decryption)', async () => {
    const signingEnv = await createTestSigningEnv();
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({
      WIRESEAL_ED25519_PRIVATE_KEY: signingEnv.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: signingEnv.keyId,
      GATEWAY_KV: kv,
    });
    const rawKey = 'wsl_live_lazy_vault_test_1234567890';
    await seedApiKeyInKv(kv, rawKey, {
      id: 'key_lazy_vault',
      userId: 'user_lazy_vault',
      zdrOnly: false,
      rateLimitMax: 60,
    });

    const queriedProviders = new Set<string>();
    const app = createGatewayApp({
      resolveProviderCredential: async ({ provider }) => {
        queriedProviders.add(provider);
        if (provider === 'groq') {
          return {
            apiKey: 'gsk_test_lazy_1234',
            quotaSource: 'byok',
          };
        }
        return null;
      },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            id: 'cmpl_lazy',
            object: 'chat.completion',
            created: 1766275200,
            model: 'qwen/qwen3.8-27b',
            choices: [
              { index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' },
            ],
            usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });

    const ctx = createMockExecutionContext();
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
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
      ctx.executionCtx,
    );
    await ctx.flushWaitUntil();
    expect(res.status).toBe(200);
    expect(queriedProviders.has('groq')).toBe(true);
    expect(queriedProviders.has('mistral')).toBe(false);
    expect(queriedProviders.has('google-ai-studio')).toBe(false);
  });
});
