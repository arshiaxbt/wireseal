// SPDX-License-Identifier: AGPL-3.0-only
import type { ModelHealthSnapshotV1 } from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetCatalogSyncCacheForTests } from '../lib/catalog-sync.js';
import {
  executeRoutedInference,
  planRouteExecution,
  resetModelStatusCacheForTests,
  resetSessionAffinityCacheForTests,
  RouteResolutionError,
} from '../lib/router.js';
import {
  DEFAULT_GEMINI_TTFB_TIMEOUT_MS,
  DEFAULT_UPSTREAM_TTFB_TIMEOUT_MS,
  invokeOpenAiCompat,
  REASONING_GEMINI_TTFB_TIMEOUT_MS,
  REASONING_UPSTREAM_TTFB_TIMEOUT_MS,
  scrubUpstreamAccountIdentifiers,
  UpstreamHttpError,
} from '../lib/upstreams/index.js';
import { createBaseTestEnv, MockKVNamespace } from './helpers.js';

describe('V86 /chat Gateway Routing, Timeout, Error Scrubbing & Cooldown Consistency', () => {
  beforeEach(() => {
    resetModelStatusCacheForTests();
    resetSessionAffinityCacheForTests();
    resetCatalogSyncCacheForTests();
  });

  it('keeps badge requiredProviders consistent with message body and discloses offline zero-signup BlockRun', async () => {
    const kv = new MockKVNamespace();
    const healthSnapshot: ModelHealthSnapshotV1 = {
      version: 1,
      updatedAt: '2026-12-26T12:00:00.000Z',
      probesExecuted: 1,
      models: {
        'thinkingmachines/inkling-2-small': {
          modelId: 'thinkingmachines/inkling-2-small',
          state: 'healthy',
          healthyRoutes: 1,
          totalRoutes: 2,
          consecutivePasses: 1,
          consecutiveFailures: 0,
          lastCheckedAt: '2026-12-26T12:00:00.000Z',
          routes: {
            'blockrun:thinkingmachines/inkling-2-small': {
              routeKey: 'blockrun:thinkingmachines/inkling-2-small',
              state: 'pruned',
              consecutivePasses: 0,
              consecutiveFailures: 5,
              lastCheckedAt: '2026-12-26T12:00:00.000Z',
              lastErrorCode: 'silent_swap',
              lastErrorMessage: 'Silent swap detected',
              checkSource: 'synthetic-zero-signup',
            },
          },
        },
      },
    };
    await kv.put('models:health:v1', JSON.stringify(healthSnapshot));

    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    let caught: unknown;
    try {
      await planRouteExecution({
        requestedModel: 'thinkingmachines/inkling-2-small',
        allowFallback: false,
        principal: {
          userId: 'user_openrouter_only',
          apiKeyId: 'key_1',
          isPlayground: false,
          isLiveProof: false,
          zdrOnly: false,
        },
        env,
        nowMs: Date.parse('2026-12-26T12:05:00.000Z'),
        resolveUserCredentials: async () => [
          { provider: 'openrouter', keyLabel: 'primary', apiKey: 'sk-or-v1-test', quotaSource: 'oauth-openrouter' },
          { provider: 'blockrun', keyLabel: 'keyless', apiKey: 'keyless', quotaSource: 'zero-signup-cloud' },
        ],
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(RouteResolutionError);
    const routeErr = caught as RouteResolutionError;
    expect(routeErr.status).toBe(401);
    expect(routeErr.code).toBe('user_credential_required');
    expect(routeErr.message).toContain('BlockRun Free Cloud temporarily offline');
    expect(routeErr.message).toContain('NVIDIA NIM');
    expect(routeErr.wireseal?.requiredProviders).toEqual(['nvidia-nim']);
  });

  it('scrubs raw upstream account identifiers even on keyless zero-signup routes like kilo-gateway', async () => {
    expect(
      scrubUpstreamAccountIdentifiers(
        `Function '8c5526a6-7ce6-4d65-b5d6-62c72144cf15': Not found for account 'sxpm0VRabc123'`,
      ),
    ).toBe(`Function '8c5526a6-7ce6-4d65-b5d6-62c72144cf15': Not found for account '[REDACTED]'`);

    let caught: unknown;
    try {
      await invokeOpenAiCompat({
        provider: 'kilo-gateway',
        upstreamModelId: 'nvidia/nemotron-3-ultra-550b-a55b:free',
        servedModelId: 'nvidia/nemotron-3-ultra-550b-a55b:free',
        request: {
          model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
          stream: false,
          messages: [{ role: 'user', content: 'hi' }],
        },
        apiKey: 'keyless',
        nowMs: Date.parse('2026-12-26T12:05:00.000Z'),
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: {
                message: 'Provider returned error',
                code: 404,
                metadata: {
                  raw: JSON.stringify({
                    status: 404,
                    title: 'Not Found',
                    detail:
                      "Function '8c5526a6-7ce6-4d65-b5d6-62c72144cf15': Not found for account 'sxpm0VRSECRETACCOUNT'",
                  }),
                },
              },
            }),
            { status: 404, headers: { 'Content-Type': 'application/json' } },
          ),
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(UpstreamHttpError);
    const httpErr = caught as UpstreamHttpError;
    expect(httpErr.status).toBe(404);
    expect(httpErr.message).not.toContain('sxpm0VRSECRETACCOUNT');
    expect(httpErr.message).toContain('[REDACTED]');
  });

  it('raises Gemini/upstream TTFB timeouts and emits kind=timeout with retryAfterSeconds=0 instead of 429 cooldown', async () => {
    expect(DEFAULT_GEMINI_TTFB_TIMEOUT_MS).toBe(30_000);
    expect(REASONING_GEMINI_TTFB_TIMEOUT_MS).toBe(45_000);
    expect(DEFAULT_UPSTREAM_TTFB_TIMEOUT_MS).toBe(20_000);
    expect(REASONING_UPSTREAM_TTFB_TIMEOUT_MS).toBe(40_000);

    const env = createBaseTestEnv();
    const nowMs = Date.parse('2026-12-26T12:05:00.000Z');
    const plan = await planRouteExecution({
      requestedModel: 'google/gemini-4-hydrogen',
      allowFallback: false,
      principal: {
        userId: 'user_gemini_timeout',
        apiKeyId: 'key_gemini',
        isPlayground: false,
        isLiveProof: false,
        zdrOnly: false,
      },
      env,
      nowMs,
      resolveUserCredentials: async () => [
        { provider: 'google-ai-studio', keyLabel: 'primary', apiKey: 'test-gemini-placeholder', quotaSource: 'byok' },
      ],
    });

    let caught: unknown;
    try {
      await executeRoutedInference({
        plan,
        request: {
          model: 'google/gemini-4-hydrogen',
          stream: false,
          messages: [{ role: 'user', content: 'think deeply' }],
        },
        env,
        nowMs,
        userId: 'user_gemini_timeout',
        ttfbTimeoutMs: 25,
        fetchImpl: async (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('The operation was aborted', 'AbortError'));
            });
          }),
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(UpstreamHttpError);
    const timeoutErr = caught as UpstreamHttpError;
    expect(timeoutErr.status).toBe(503);
    expect(timeoutErr.code).toBe('upstream_ttfb_timeout');
    const exhausted = timeoutErr.wireseal?.exhaustedProviders;
    expect(exhausted).toHaveLength(1);
    expect(exhausted?.[0]).toMatchObject({
      provider: 'google-ai-studio',
      status: 503,
      kind: 'timeout',
      retryAfterSeconds: 0,
    });
  });

  it('clamps BazaarLink multi-hour Retry-After in exhaustedProviders to match QuotaCoordinatorDO MAX_COOLDOWN_SECONDS (90s)', async () => {
    const env = createBaseTestEnv();
    const nowMs = Date.parse('2026-12-26T12:05:00.000Z');
    const plan = await planRouteExecution({
      requestedModel: 'deepseek/deepseek-v4.1-flash-1017',
      allowFallback: false,
      principal: {
        userId: 'user_bazaar_429',
        apiKeyId: 'key_bz',
        isPlayground: false,
        isLiveProof: false,
        zdrOnly: false,
      },
      env,
      nowMs,
      resolveUserCredentials: async () => [
        { provider: 'bazaarlink', keyLabel: 'primary', apiKey: 'test-bazaar-placeholder', quotaSource: 'oauth-bazaarlink' },
      ],
    });

    let caught: unknown;
    try {
      await executeRoutedInference({
        plan,
        request: {
          model: 'deepseek/deepseek-v4.1-flash-1017',
          stream: false,
          messages: [{ role: 'user', content: 'hi' }],
        },
        env,
        nowMs,
        userId: 'user_bazaar_429',
        fetchImpl: async () =>
          new Response(
            JSON.stringify({ error: { message: 'Daily rate limit exceeded' } }),
            {
              status: 429,
              headers: { 'Content-Type': 'application/json', 'Retry-After': '13939' },
            },
          ),
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(UpstreamHttpError);
    const err429 = caught as UpstreamHttpError;
    expect(err429.status).toBe(429);
    // Raw upstream Retry-After stays available on the HTTP error while Wireseal cooldown aligns with DO (90s).
    expect(err429.retryAfterSeconds).toBe(13939);
    expect(err429.wireseal?.exhaustedProviders?.[0]).toMatchObject({
      provider: 'bazaarlink',
      status: 429,
      kind: 'rate_limited',
      retryAfterSeconds: 90,
      cooldownUntilMs: nowMs + 90_000,
    });
  });
});
