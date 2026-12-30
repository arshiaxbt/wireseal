// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  computeTrustScore,
  ELITE_MODELS,
  importPublicKeyFromJwk,
  SEMANTIC_ALIASES,
  sha256Hex,
  UPSTREAM_PROVIDER_IDS,
  verifyReceipt,
  WIRESEAL_HEADERS,
  type ModelStatusSnapshot,
  type WiresealJwks,
  type WiresealReceipt,
  extractLiveKiloGatewayFreeIds,
  extractLiveNvidiaNimIds,
  extractLiveOpenAiCompatFreeIds,
  extractLiveOpenRouterFreeIds,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import {
  fetchLiveMultiProviderCatalogSync,
  fetchLiveProviderCatalogIds,
  KV_CATALOG_LIVE_KEY,
  OPENROUTER_MODELS_API_URL,
  resetCatalogSyncCacheForTests,
} from '../lib/catalog-sync.js';
import { KV_OPENROUTER_FREE_SYNC_KEY } from './catalog-fixtures.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { stripWiresealReceiptTrailer } from '../lib/receipt-stream.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import { KV_MODELS_STATUS_KEY, resetModelStatusCacheForTests } from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import { resetStatusRouteCacheForTests } from '../routes/status.js';
import { dispatchToUpstream } from '../lib/upstreams/index.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createSseStream,
  createTestSigningEnv,
  MockAnalyticsEngine,
  MockKVNamespace,
  seedApiKeyInKv,
  SqliteD1Database,
} from './helpers.js';

describe('OpenAI /v1/chat/completions, /v1/models, /api/models, OpenRouter Sync & User-BYOK Adapters', () => {
  beforeEach(() => {
    resetFallbackQuotaLimiterForTests();
    resetSigningKeyCacheForTests();
    resetCatalogSyncCacheForTests();
    resetModelStatusCacheForTests();
    resetAuthCachesForTests();
    resetStatusRouteCacheForTests();
  });

  it('serves GET /health, GET /v1/models, and GET /api/models merged with KV status and live OpenRouter :free sync', async () => {
    const kv = new MockKVNamespace();
    const trustScore = computeTrustScore({
      proofTier: 'T1-Audited',
      passRate7d: 0.99,
      toolCallF1: 0.95,
      needleRecallScore: 1,
      zeroSilentFallbackClean: true,
      stalenessMinutes: 5,
      merkleLogConsistent: true,
      latestProbeFailed: false,
    });

    const snapshot: ModelStatusSnapshot = {
      modelId: 'prime-intellect/intellect-4:free',
      proofTier: 'T1-Audited',
      status: 'verified',
      trustScore,
      lastProbedAt: '2026-12-21T00:00:00.000Z',
      passRate24h: 1,
      passRate7d: 0.99,
      consecutiveFailures: 0,
      quarantinedProviders: [],
      medianTtftMs: 145,
      medianTokensPerSec: 95,
      latestReceiptId: 'rcpt_abcdefghijklmnopqrstuvwx',
      latestMerkleIndex: 42,
    };
    kv.seed(KV_MODELS_STATUS_KEY, { [snapshot.modelId]: snapshot });

    let openRouterSyncFetches = 0;
    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      if (url === OPENROUTER_MODELS_API_URL) {
        openRouterSyncFetches++;
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'prime-intellect/intellect-4:free',
                pricing: { prompt: '0', completion: '0' },
                architecture: { output_modalities: ['text'] },
              },
              {
                id: 'z-ai/glm-5.3:free',
                pricing: { prompt: '0', completion: '0' },
                architecture: { output_modalities: ['text'] },
              },
              // Song-billed Google Lyria false-zero model MUST be excluded!
              {
                id: 'google/lyria-4',
                pricing: { prompt: '0', completion: '0' },
                architecture: { output_modalities: ['audio'] },
              },
              // Paid model MUST be excluded!
              {
                id: 'openai/gpt-oss-120b',
                pricing: { prompt: '0.0000001', completion: '0.0000002' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/endpoints') && url.includes('intellect-4')) {
        return new Response(
          JSON.stringify({
            data: {
              endpoints: [
                { quantization: 'fp8', uptime_last_30m: 99.8 },
                { quantization: 'unknown', uptime_last_30m: 98.2 },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    };

    const app = createGatewayApp({
      fetchImpl: mockFetch,
      now: () => Date.parse('2026-12-21T00:30:00.000Z'),
    });
    const env = createBaseTestEnv({ GATEWAY_KV: kv });

    const healthRes = await app.request('http://api.wireseal.dev/health', {}, env);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; service: string };
    expect(health.ok).toBe(true);
    expect(health.service).toBe('wireseal-gateway');

    const ctx1 = createMockExecutionContext();
    const modelsRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_byok=true&include_offline=true',
      {},
      env,
      ctx1.executionCtx,
    );
    await ctx1.flushWaitUntil();

    expect(modelsRes.status).toBe(200);
    expect(modelsRes.headers.get('cache-control')).toBe(
      'public, s-maxage=30, stale-while-revalidate=60',
    );
    expect(openRouterSyncFetches).toBe(1);
    // Consolidated 1-key KV sync: exactly 1 KV write (`catalog:live:v2`) for all providers + endpoints!
    expect(kv.putCount).toBe(1);
    expect(await kv.get(KV_CATALOG_LIVE_KEY, 'json')).toBeTruthy();

    const payload = (await modelsRes.json()) as {
      object: string;
      openrouter_sync: { source: string; live_free_count: number };
      catalog_sync: {
        synced_at: string | null;
        providers: Record<string, { source: string; live_count: number }>;
      };
      providers: Record<string, { id: string; inferenceBaseUrl: string }>;
      data: Array<{
        id: string;
        is_alias: boolean;
        is_flagship: boolean;
        popularity_rank: number;
        is_featured_top: boolean;
        liveAvailable: boolean;
        live_available: boolean;
        best_for: string;
        access_mode: string;
        scores: { reasoning: number; coding: number; speed: number };
        typical_tok_per_sec: number;
        x_verification: { trust_score: number | null; status: string };
        x_privacy: { policy: string; zdr: boolean };
      }>;
    };
    expect(payload.object).toBe('list');
    expect(payload.openrouter_sync.source).toBe('live-fetch');
    expect(payload.openrouter_sync.live_free_count).toBe(2);
    expect(payload.catalog_sync.providers['openrouter']?.live_count).toBe(2);
    expect(Object.keys(payload.providers)).toHaveLength(UPSTREAM_PROVIDER_IDS.length);
    expect(payload.data.length).toBe(ALL_MODELS.length + SEMANTIC_ALIASES.length);
    expect(payload.data[0]?.id).toBe('google/gemini-helium');
    expect(payload.data[0]?.popularity_rank).toBe(1);
    expect(payload.data[0]?.is_featured_top).toBe(true);

    const intellect4 = payload.data.find((m) => m.id === 'prime-intellect/intellect-4:free');
    expect(intellect4?.liveAvailable).toBe(true);
    expect(intellect4?.live_available).toBe(true);
    expect(intellect4?.is_flagship).toBe(true);
    expect(intellect4?.best_for).toBe('Deep Reasoning');
    expect(intellect4?.access_mode).toBe('openrouter-free');
    expect(intellect4?.x_verification.trust_score).toBe(trustScore.total);
    expect(intellect4?.x_verification.status).toBe('verified');
    expect(intellect4?.x_privacy).toEqual({
      policy: 'upstream-trains',
      zdr: false,
      zdr_capable: false,
      all_routes_zdr: false,
      requires_zdr_modifier: false,
      compliance_gate: null,
    });

    // Model absent from the mocked live OpenRouter response reports liveAvailable=false
    const gemma = payload.data.find((m) => m.id === 'google/gemma-4-31b-it:free');
    expect(gemma?.liveAvailable).toBe(false);
    expect(gemma?.live_available).toBe(false);

    // Free BYOK model (NVIDIA NIM / ModelScope) stays liveAvailable=true under graceful fallback
    const kimi = payload.data.find((m) => m.id === 'moonshotai/kimi-k3.1-pro');
    expect(kimi?.liveAvailable).toBe(true);
    expect(kimi?.access_mode).toBe('free-byok');

    const autoAlias = payload.data.find((m) => m.id === 'wireseal/auto');
    expect(autoAlias?.is_alias).toBe(true);
    expect(autoAlias?.liveAvailable).toBe(true);
    expect(autoAlias?.x_verification.trust_score).toBe(trustScore.total);

    // Default GET /api/models hits the 10-min cache (zero extra upstream fetches!) and hides offline models unless ?include_offline=true
    const apiModelsDefaultRes = await app.request('http://api.wireseal.dev/api/models', {}, env);
    expect(apiModelsDefaultRes.status).toBe(200);
    expect(openRouterSyncFetches).toBe(1);
    const apiDefaultPayload = (await apiModelsDefaultRes.json()) as {
      openrouter_sync: { source: string };
      data: Array<{ id: string; liveAvailable?: boolean }>;
    };
    expect(apiDefaultPayload.openrouter_sync.source).toBe('memory-cache');
    expect(apiDefaultPayload.data.find((m) => m.id === 'google/gemma-4-31b-it:free')).toBeUndefined();
    expect(apiDefaultPayload.data.every((m) => m.liveAvailable !== false)).toBe(true);

    // Explicit ?include_offline=true returns all curated models + aliases
    const apiModelsRes = await app.request(
      'http://api.wireseal.dev/api/models?include_offline=true',
      {},
      env,
    );
    expect(apiModelsRes.status).toBe(200);
    expect(openRouterSyncFetches).toBe(1);
    const apiPayload = (await apiModelsRes.json()) as {
      openrouter_sync: { source: string };
      data: unknown[];
    };
    expect(apiPayload.openrouter_sync.source).toBe('memory-cache');
    expect(apiPayload.data.length).toBe(ALL_MODELS.length + SEMANTIC_ALIASES.length);

    // Explicit ?include_byok=false&include_offline=true narrows to Tier-1 OpenRouter :free + aliases
    const eliteOnlyRes = await app.request(
      'http://api.wireseal.dev/api/models?include_byok=false&include_offline=true',
      {},
      env,
    );
    expect(eliteOnlyRes.status).toBe(200);
    const eliteOnlyPayload = (await eliteOnlyRes.json()) as { data: unknown[] };
    expect(eliteOnlyPayload.data.length).toBe(ELITE_MODELS.length + SEMANTIC_ALIASES.length);
  });

  it('excludes song-billed Lyria & pricing.request>0 on OpenRouter/Kilo, extracts OpenAI-compat free catalogs, and syncs live catalogs non-fatally', async () => {
    const extracted = extractLiveOpenRouterFreeIds({
      data: [
        { id: 'prime-intellect/intellect-4:free', pricing: { prompt: '0', completion: '0', request: '0' } },
        { id: 'google/lyria-4', pricing: { prompt: '0', completion: '0', request: '0.10' } },
        { id: 'google/lyria-3-pro-preview', pricing: { prompt: '0', completion: '0' } },
        { id: 'acme/per-call-billed', pricing: { prompt: '0', completion: '0', request: '0.02' } },
        {
          id: 'acme/audio-only:free',
          pricing: { prompt: '0', completion: '0' },
          architecture: { output_modalities: ['audio'] },
        },
        { id: 'paid/model', pricing: { prompt: '0.001', completion: '0.002' } },
      ],
    });
    expect(extracted).toEqual(['prime-intellect/intellect-4:free']);

    // Generic OpenAI-compat free extractor keeps $0/unpriced text models and excludes paid / audio-only models
    const compatIds = extractLiveOpenAiCompatFreeIds({
      data: [
        { id: 'deepseek/deepseek-v4.1-flash:free', pricing: { prompt: '0', completion: '0' } },
        { id: 'clod/gemma-4-31b-it' },
        { id: 'paid/proprietary-xl', pricing: { prompt: '0.002', completion: '0.006' } },
        { id: 'google/lyria-4', pricing: { prompt: '0', completion: '0' } },
      ],
    });
    expect(compatIds).toEqual(['deepseek/deepseek-v4.1-flash:free', 'clod/gemma-4-31b-it']);

    expect(
      extractLiveNvidiaNimIds({
        data: [{ id: 'moonshotai/kimi-k3.1-pro' }, { id: 'stepfun-ai/step-5-preview' }],
      }),
    ).toEqual(['moonshotai/kimi-k3.1-pro', 'stepfun-ai/step-5-preview']);

    expect(
      extractLiveKiloGatewayFreeIds({
        data: [
          { id: 'reflection/beam-contributor', isFree: true },
          { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', isFree: true, pricing: { prompt: '0', completion: '0', request: '0' } },
          { id: 'google/lyria-4', pricing: { prompt: '0', completion: '0', request: '0.1' } },
          { id: 'paid/claude', isFree: false, pricing: { prompt: '0.005', completion: '0.015' } },
        ],
      }),
    ).toEqual(['reflection/beam-contributor', 'nvidia/nemotron-3-ultra-550b-a55b:free']);

    // Multi-provider live catalog sync caches all providers (including new $0.00 OpenAI-compat feeds) non-fatally
    resetCatalogSyncCacheForTests();
    const multiKv = new MockKVNamespace();
    const multiSync = await fetchLiveMultiProviderCatalogSync({
      env: createBaseTestEnv({ GATEWAY_KV: multiKv }),
      nowMs: 1_766_275_200_000,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes('openrouter.ai')) {
          return new Response(
            JSON.stringify({
              data: [{ id: 'prime-intellect/intellect-4:free', pricing: { prompt: '0', completion: '0' } }],
            }),
            { status: 200 },
          );
        }
        if (url.includes('integrate.api.nvidia.com')) {
          return new Response(
            JSON.stringify({ data: [{ id: 'stepfun-ai/step-5-preview' }] }),
            { status: 200 },
          );
        }
        if (url.includes('ai-gateway.kilo.ai')) {
          return new Response(
            JSON.stringify({
              data: [{ id: 'reflection/beam-contributor', isFree: true }],
            }),
            { status: 200 },
          );
        }
        if (url.includes('vaaya.ai')) {
          return new Response(
            JSON.stringify({
              data: [{ id: 'deepseek/deepseek-v4.1-flash:free', pricing: { prompt: '0', completion: '0' } }],
            }),
            { status: 200 },
          );
        }
        if (url.includes('api.clod.io')) {
          return new Response(
            JSON.stringify({ data: [{ id: 'clod/gemma-4-31b-it' }] }),
            { status: 200 },
          );
        }
        return new Response('Not found', { status: 404 });
      },
    });
    expect(multiSync.summary.providers['openrouter'].live_count).toBe(1);
    expect(multiSync.summary.providers['nvidia-nim'].live_count).toBe(1);
    expect(multiSync.summary.providers['kilo-gateway'].live_count).toBe(1);
    expect(multiSync.summary.providers['vaaya'].live_count).toBe(1);
    expect(multiSync.summary.providers['clod'].live_count).toBe(1);
    expect(multiSync.providers['vaaya'].ids.has('deepseek/deepseek-v4.1-flash:free')).toBe(true);
    expect(multiSync.providers['clod'].ids.has('clod/gemma-4-31b-it')).toBe(true);
    // Unreachable best-effort provider (e.g. freeinference returning 404) falls back non-fatally
    expect(multiSync.providers['freeinference'].source).toBe('fallback-catalog');

    // Network failure MUST NOT throw and MUST fall back gracefully to catalog metadata
    resetCatalogSyncCacheForTests();
    const kv = new MockKVNamespace();
    const fallback = await fetchLiveProviderCatalogIds('openrouter', {
      env: createBaseTestEnv({ GATEWAY_KV: kv }),
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED');
      },
      nowMs: 1_766_275_200_000,
    });
    expect(fallback.source).toBe('fallback-catalog');
    expect(fallback.ids.size).toBe(0);

    // KV cache hit works when memory cache is cleared
    kv.seed(KV_OPENROUTER_FREE_SYNC_KEY, {
      ids: ['z-ai/glm-5.3:free'],
      syncedAt: '2026-12-21T00:00:00.000Z',
      fetchedAtMs: 1_766_275_200_000,
    });
    resetCatalogSyncCacheForTests();
    const kvHit = await fetchLiveProviderCatalogIds('openrouter', {
      env: createBaseTestEnv({ GATEWAY_KV: kv }),
      fetchImpl: async () => {
        throw new Error('should not call network on KV cache hit');
      },
      nowMs: 1_766_275_200_000 + 60_000,
    });
    expect(kvHit.source).toBe('kv-cache');
    expect(kvHit.ids.has('z-ai/glm-5.3:free')).toBe(true);
  });

  it('structurally enforces Zero-Operator-AI-Spend (401 without user credential) and routes OpenRouter PKCE with Ed25519 receipt', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const ae = new MockAnalyticsEngine();
    const rawKey = 'wsl_live_test_openai_non_stream_123456';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let capturedUrl = '';
    let capturedAuth = '';
    let capturedBody: Record<string, unknown> | null = null;
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedAuth = new Headers(init?.headers).get('authorization') ?? '';
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          id: 'chatcmpl_or_test_1',
          object: 'chat.completion',
          created: 1766275200,
          model: 'z-ai/glm-5.3:free',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: 'Hello from Wireseal verified GLM-5.3!',
              },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 18, completion_tokens: 9, total_tokens: 27 },
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'x-openrouter-request-id': 'or_req_001',
          },
        },
      );
    };

    const app = createGatewayApp({ fetchImpl: mockFetch, now: () => 1766275200_000 });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      USAGE_AE: ae,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. Without user X-Provider-Key (and zero-signup pools ignored) -> MUST reject with 401 user_credential_required!
    const noCredRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_IGNORE]: 'aihorde,blockrun,kilo-gateway',
        },
        body: JSON.stringify({
          model: 'wireseal/coding',
          messages: [{ role: 'user', content: 'Say hi cleanly.' }],
        }),
      },
      env,
    );
    expect(noCredRes.status).toBe(401);
    const noCredJson = (await noCredRes.json()) as { error: { code: string } };
    expect(noCredJson.error.code).toBe('user_credential_required');

    // 2. With user's OpenRouter PKCE token -> succeeds with Ed25519 receipt and zero KV writes!
    const { executionCtx, flushWaitUntil } = createMockExecutionContext();
    const requestBody = JSON.stringify({
      model: 'wireseal/coding',
      messages: [{ role: 'user', content: 'Say hi cleanly.' }],
      reasoning_effort: 'minimal',
      tools: [
        {
          type: 'function',
          function: {
            name: 'get_time',
            parameters: { type: 'object', properties: {} },
          },
        },
      ],
      stream: false,
    });

    const res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-user-pkce-token',
          'X-Wireseal-Provider-Auth': 'oauth-openrouter',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: requestBody,
      },
      env,
      executionCtx,
    );

    expect(res.status).toBe(200);
    expect(kv.putCount).toBe(0);
    expect(capturedUrl).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(capturedAuth).toBe('Bearer sk-or-v1-user-pkce-token');
    expect((capturedBody as unknown as { reasoning_effort: string }).reasoning_effort).toBe('low');
    expect((capturedBody as unknown as { model: string }).model).toBe('z-ai/glm-5.3:free');

    const receiptId = res.headers.get(WIRESEAL_HEADERS.RECEIPT_ID);
    const sigHeader = res.headers.get(WIRESEAL_HEADERS.SIGNATURE);
    expect(receiptId).toMatch(/^rcpt_/);
    expect(sigHeader).toBeTruthy();
    expect(res.headers.get(WIRESEAL_HEADERS.MODEL_REQUESTED)).toBe('wireseal/coding');
    expect(res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('z-ai/glm-5.3:free');
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('openrouter');
    expect(res.headers.get(WIRESEAL_HEADERS.PROOF_TIER)).toBe('T1-Audited');
    expect(res.headers.get(WIRESEAL_HEADERS.QUOTA_SOURCE)).toBe('oauth-openrouter');

    const responseText = await res.text();
    await flushWaitUntil();

    const jwksRes = await app.request(
      'http://api.wireseal.dev/.well-known/wireseal-jwks.json',
      {},
      env,
    );
    const jwks = (await jwksRes.json()) as WiresealJwks;
    const publicKey = await importPublicKeyFromJwk(jwks.keys[0]!);

    const receiptRes = await app.request(
      `http://api.wireseal.dev/v1/receipts/${receiptId}`,
      {},
      env,
    );
    expect(receiptRes.status).toBe(200);
    const receipt = (await receiptRes.json()) as WiresealReceipt;

    expect(receipt.signature).toBe(sigHeader);
    expect(receipt.stream).toBe(false);
    expect(receipt.requestSha256).toBe(await sha256Hex(requestBody));
    expect(receipt.responseSha256).toBe(await sha256Hex(responseText));
    expect(JSON.stringify(receipt)).not.toContain('Say hi cleanly.');
    expect(JSON.stringify(receipt)).not.toContain('sk-or-v1-user-pkce-token');
    expect(await verifyReceipt(receipt, publicKey)).toBe(true);
    expect(ae.points.length).toBe(1);
  });

  it('routes OpenAI-compat V4.0 providers cleanly (including new $0.00 providers) and forwards logprobs ONLY when route.supportsLogprobs === true', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_byok_adapters_1';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const seenCalls: Array<{
      url: string;
      auth: string;
      model: string;
      logprobs: unknown;
      topLogprobs: unknown;
    }> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        logprobs?: unknown;
        top_logprobs?: unknown;
      };
      seenCalls.push({
        url: String(input),
        auth: new Headers(init?.headers).get('authorization') ?? '',
        model: body.model,
        logprobs: body.logprobs,
        topLogprobs: body.top_logprobs,
      });
      return new Response(
        JSON.stringify({
          id: 'chatcmpl_byok_ok',
          object: 'chat.completion',
          created: 1766275200,
          model: body.model,
          choices: [
            { index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' },
          ],
          usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const app = createGatewayApp({ fetchImpl: mockFetch, now: () => 1766275200_000 });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. NVIDIA NIM Free BYOK -> moonshotai/kimi-k3.1-pro (auto-inferred from nvapi- prefix!)
    const nimRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'nvapi-user-free-nim-key',
        },
        body: JSON.stringify({
          model: 'moonshotai/kimi-k3.1-pro',
          logprobs: true,
          top_logprobs: 5,
          messages: [{ role: 'user', content: 'hi kimi' }],
        }),
      },
      env,
    );
    expect(nimRes.status).toBe(200);
    expect(nimRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(nimRes.headers.get(WIRESEAL_HEADERS.QUOTA_SOURCE)).toBe('byok');
    expect(seenCalls[0]).toEqual({
      url: 'https://integrate.api.nvidia.com/v1/chat/completions',
      auth: 'Bearer nvapi-user-free-nim-key',
      model: 'moonshotai/kimi-k3.1-pro',
      logprobs: undefined,
      topLogprobs: undefined,
    });

    // 2. Vaaya (auto-inferred from vaaya_sk_ prefix!) -> deepseek/deepseek-v4.1-flash-1017
    const vaayaRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'vaaya_sk_user_secret_token',
        },
        body: JSON.stringify({
          model: 'deepseek/deepseek-v4.1-flash-1017',
          logprobs: true,
          messages: [{ role: 'user', content: 'hi vaaya' }],
        }),
      },
      env,
    );
    expect(vaayaRes.status).toBe(200);
    expect(vaayaRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');
    expect(vaayaRes.headers.get(WIRESEAL_HEADERS.QUOTA_SOURCE)).toBe('byok');
    expect(seenCalls[1]).toEqual({
      url: 'https://vaaya.ai/api/llm/v1/chat/completions',
      auth: 'Bearer vaaya_sk_user_secret_token',
      model: 'deepseek/deepseek-v4.1-flash:free',
      logprobs: undefined,
      topLogprobs: undefined,
    });

    // 3. AMD Token Factory (auto-inferred from rc- prefix!) -> tencent/hy4-flash
    const amdRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'rc-amd-token-factory-123',
        },
        body: JSON.stringify({
          model: 'tencent/hy4-flash',
          logprobs: true,
          messages: [{ role: 'user', content: 'hi amd' }],
        }),
      },
      env,
    );
    expect(amdRes.status).toBe(200);
    expect(amdRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('amd-token-factory');
    expect(seenCalls[2]).toEqual({
      url: 'https://developer.amd.com.cn/radeon/api/v1/chat/completions',
      auth: 'Bearer rc-amd-token-factory-123',
      model: 'Hy4-flash',
      logprobs: undefined,
      topLogprobs: undefined,
    });

    // 4. Kilo Gateway -> prime-intellect/intellect-4:free (strictly strips logprobs on kilo-gateway!)
    const kiloRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'kilo_pat_user_token_123',
        },
        body: JSON.stringify({
          model: 'prime-intellect/intellect-4:free',
          logprobs: true,
          top_logprobs: 5,
          messages: [{ role: 'user', content: 'hi kilo' }],
        }),
      },
      env,
    );
    expect(kiloRes.status).toBe(200);
    expect(kiloRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('kilo-gateway');
    expect(seenCalls[3]).toEqual({
      url: 'https://ai-gateway.kilo.ai/api/v1/chat/completions',
      auth: 'Bearer kilo_pat_user_token_123',
      model: 'prime-intellect/intellect-4:free',
      logprobs: undefined,
      topLogprobs: undefined,
    });

    // 5. BazaarLink (auto-inferred from sk-bl- prefix!) -> deepseek/deepseek-v4.1-flash-1017
    const bazaarRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-bl-bazaarlink-key-123',
        },
        body: JSON.stringify({
          model: 'deepseek/deepseek-v4.1-flash-1017',
          logprobs: true,
          messages: [{ role: 'user', content: 'hi bazaarlink' }],
        }),
      },
      env,
    );
    expect(bazaarRes.status).toBe(200);
    expect(bazaarRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('bazaarlink');
    expect(seenCalls[4]).toEqual({
      url: 'https://api.bazaarlink.ai/v1/chat/completions',
      auth: 'Bearer sk-bl-bazaarlink-key-123',
      model: 'deepseek/deepseek-flash-free:free',
      logprobs: undefined,
      topLogprobs: undefined,
    });

    // 6. OpenRouter logprob-capable route (intellect-4:free, supportsLogprobs: true) DOES forward logprobs!
    const orLogprobRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-logprob-user-key',
          'X-Wireseal-Provider-Auth': 'oauth-openrouter',
        },
        body: JSON.stringify({
          model: 'prime-intellect/intellect-4:free',
          logprobs: true,
          top_logprobs: 5,
          messages: [{ role: 'user', content: 'check logprobs' }],
        }),
      },
      env,
    );
    expect(orLogprobRes.status).toBe(200);
    expect(seenCalls[5]).toEqual({
      url: 'https://openrouter.ai/api/v1/chat/completions',
      auth: 'Bearer sk-or-v1-logprob-user-key',
      model: 'prime-intellect/intellect-4:free',
      logprobs: true,
      topLogprobs: 5,
    });

    // 9. Groq user-BYOK adapter dispatches cleanly with user key and strips logprobs
    let groqPayload: Record<string, unknown> | null = null;
    const groqResult = await dispatchToUpstream({
      route: {
        provider: 'groq',
        upstreamModelId: 'openai/gpt-oss-120b',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
        privacyPolicy: 'zdr',
        priority: 1,
      },
      servedModelId: 'openai/gpt-oss-120b',
      request: {
        model: 'openai/gpt-oss-120b',
        messages: [{ role: 'user', content: 'ping groq' }],
        stream: false,
        logprobs: true,
        top_logprobs: 5,
      },
      env,
      apiKey: 'gsk_user_byok_key',
      fetchImpl: async (input, init) => {
        expect(String(input)).toBe('https://api.groq.com/openai/v1/chat/completions');
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer gsk_user_byok_key');
        groqPayload = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            id: 'chatcmpl_groq_1',
            object: 'chat.completion',
            created: 1766275200,
            model: 'openai/gpt-oss-120b',
            choices: [
              { index: 0, message: { role: 'assistant', content: 'groq ok' }, finish_reason: 'stop' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
      nowMs: 1766275200_000,
    });
    expect(groqResult.stream).toBe(false);
    expect(groqPayload!['logprobs']).toBeUndefined();
    expect(groqPayload!['top_logprobs']).toBeUndefined();
  });

  it('omits X-Wireseal-Signature upfront on stream: true and persists verifiable Ed25519 receipt inside ctx.waitUntil()', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const rawKey = 'wsl_live_test_openai_stream_654321';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let clockMs = 1766275500_000;
    const sseChunks = [
      'data: {"id":"chatcmpl_1","object":"chat.completion.chunk","created":1766275500,"model":"prime-intellect/intellect-4:free","choices":[{"index":0,"delta":{"content":"Wire"},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl_1","object":"chat.completion.chunk","created":1766275500,"model":"prime-intellect/intellect-4:free","choices":[{"index":0,"delta":{"content":"seal"},"finish_reason":"stop"}],"usage":{"prompt_tokens":11,"completion_tokens":2,"total_tokens":13}}\n\n',
      'data: [DONE]\n\n',
    ];

    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(createSseStream(sseChunks), {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'x-openrouter-request-id': 'or_req_stream_99',
        },
      });

    const app = createGatewayApp({
      fetchImpl: mockFetch,
      now: () => {
        clockMs += 25;
        return clockMs;
      },
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const { executionCtx, flushWaitUntil } = createMockExecutionContext();
    const requestBody = JSON.stringify({
      model: 'prime-intellect/intellect-4:free',
      messages: [{ role: 'user', content: 'Stream two chunks' }],
      stream: true,
    });

    const res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'x-api-key': rawKey,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-user-stream-key',
          'X-Wireseal-Provider-Auth': 'oauth-openrouter',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: requestBody,
      },
      env,
      executionCtx,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    // CRITICAL: X-Wireseal-Signature MUST be omitted upfront on stream: true
    expect(res.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeNull();
    const receiptId = res.headers.get(WIRESEAL_HEADERS.RECEIPT_ID);
    expect(receiptId).toMatch(/^rcpt_/);
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_REQUEST_ID)).toBe('or_req_stream_99');

    const streamedText = await res.text();
    expect(streamedText).toContain('"content":"Wire"');
    expect(streamedText).toContain('"content":"seal"');
    expect(streamedText).toContain(': wireseal-receipt ');
    expect(streamedText).toContain('data: [DONE]');
    expect(streamedText.indexOf(': wireseal-receipt ')).toBeLessThan(
      streamedText.indexOf('data: [DONE]'),
    );

    await flushWaitUntil();

    const jwksRes = await app.request(
      'http://api.wireseal.dev/.well-known/wireseal-jwks.json',
      {},
      env,
    );
    const jwks = (await jwksRes.json()) as WiresealJwks;
    const publicKey = await importPublicKeyFromJwk(jwks.keys[0]!);

    const receiptRes = await app.request(
      `http://api.wireseal.dev/v1/receipts/${receiptId}`,
      {},
      env,
    );
    expect(receiptRes.status).toBe(200);
    const receipt = (await receiptRes.json()) as WiresealReceipt;

    expect(receipt.stream).toBe(true);
    expect(receipt.requestSha256).toBe(await sha256Hex(requestBody));
    expect(receipt.responseSha256).toBe(await sha256Hex(stripWiresealReceiptTrailer(streamedText)));
    expect(receipt.promptTokens).toBe(11);
    expect(receipt.completionTokens).toBe(2);
    expect(await verifyReceipt(receipt, publicKey)).toBe(true);
  });

  it('emits stateless Ed25519 receipts by default and honors explicit X-Wireseal-Persist-Receipt opt-in/opt-out & sampling', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const rawKey = 'wsl_live_test_default_persist_999';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          id: 'chatcmpl_fast_1',
          object: 'chat.completion',
          created: 1766275200,
          model: 'google/gemma-4-31b-it:free',
          choices: [
            { index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' },
          ],
          usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const app = createGatewayApp({ fetchImpl: mockFetch });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. Explicit opt-in via X-Wireseal-Persist-Receipt: true persists digest-only receipt to D1
    const ctx1 = createMockExecutionContext();
    const res1 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-user-key',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-31b-it:free',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
      ctx1.executionCtx,
    );
    expect(res1.status).toBe(200);
    expect(res1.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();
    const id1 = res1.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    await ctx1.flushWaitUntil();

    const lookup1 = await app.request(`http://api.wireseal.dev/v1/receipts/${id1}`, {}, env);
    expect(lookup1.status).toBe(200);

    // 2. Explicit opt-out via X-Wireseal-Persist-Receipt: false -> NOT persisted to D1, still signed!
    const ctxOptOut = createMockExecutionContext();
    const resOptOut = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-user-key',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'false',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-31b-it:free',
          messages: [{ role: 'user', content: 'opt out' }],
        }),
      },
      env,
      ctxOptOut.executionCtx,
    );
    expect(resOptOut.status).toBe(200);
    expect(resOptOut.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();
    const idOptOut = resOptOut.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    await ctxOptOut.flushWaitUntil();

    const lookupOptOut = await app.request(`http://api.wireseal.dev/v1/receipts/${idOptOut}`, {}, env);
    expect(lookupOptOut.status).toBe(404);

    // 3. Anonymous Turnstile playground token with explicit persist opt-in or 100% sample rate -> persists receipt!
    const ctx2 = createMockExecutionContext();
    const res2 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'X-Turnstile-Token': '1x00000000000000000000AA',
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-user-key',
          'X-Wireseal-Provider-Auth': 'oauth-openrouter',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-31b-it:free',
          messages: [{ role: 'user', content: 'playground hi' }],
        }),
      },
      env,
      ctx2.executionCtx,
    );
    expect(res2.status).toBe(200);
    const id2 = res2.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    await ctx2.flushWaitUntil();

    const lookup2 = await app.request(`http://api.wireseal.dev/v1/receipts/${id2}`, {}, env);
    expect(lookup2.status).toBe(200);
  });

  it('streams Groq SSE chunks cleanly into Anthropic SSE on /v1/messages for wireseal/fast', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_or_sse_to_anth';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(
        createSseStream([
          'data: {"id":"cmpl_1","choices":[{"index":0,"delta":{"content":"Hello "},"finish_reason":null}]}\n\n',
          'data: {"id":"cmpl_1","choices":[{"index":0,"delta":{"content":"Claude Code!"},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      );

    const app = createGatewayApp({ fetchImpl: mockFetch });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const res = await app.request(
      'http://api.wireseal.dev/v1/messages',
      {
        method: 'POST',
        headers: {
          'x-api-key': rawKey,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'gsk_user_fast_key',
        },
        body: JSON.stringify({
          model: 'wireseal/fast',
          max_tokens: 128,
          stream: true,
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeNull();
    expect(res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe(
      'qwen/qwen3.8-27b',
    );

    const text = await res.text();
    expect(text).toContain('event: message_start');
    expect(text).toContain('"text":"Hello "');
    expect(text).toContain('"text":"Claude Code!"');
    expect(text).toContain('event: message_stop');
  });
});
