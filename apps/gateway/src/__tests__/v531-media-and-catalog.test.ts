// SPDX-License-Identifier: AGPL-3.0-only
import { ALL_MODELS, computeTrustScore, getModelById, MEDIA_MODELS } from '@wireseal/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGatewayApp } from '../index.js';
import {
  CATALOG_SYNC_TTL_MS, fetchLiveProviderCatalogIds,
  recordProviderMaintenanceOutage, resetCatalogSyncCacheForTests,
} from '../lib/catalog-sync.js';
import { BLOCKRUN_MODELS_API_URL } from './catalog-fixtures.js';
import { resetFallbackQuotaLimiterForTests, setProviderCooldown } from '../lib/quota-do.js';
import { redactNormalizedChatRequest, unmaskOpenAiCompletion } from '../lib/redact-shield.js';
import { KV_MODELS_STATUS_KEY, resetModelStatusCacheForTests } from '../lib/router.js';
import { performLiveWebSearch } from '../lib/web-search.js';
import { createBaseTestEnv, MockKVNamespace, seedApiKeyInKv } from './helpers.js';

const nowMs = Date.parse('2026-12-29T01:00:00Z');

beforeEach(() => {
  resetCatalogSyncCacheForTests();
  resetModelStatusCacheForTests();
  resetFallbackQuotaLimiterForTests();
});

async function mediaFixture() {
  const kv = new MockKVNamespace();
  const key = 'wsl_live_media_fixture_531';
  await seedApiKeyInKv(kv, key);
  const env = createBaseTestEnv({
    GATEWAY_KV: kv,
    NVIDIA_NIM_BASE_URL: 'https://proxy.test/nim/v1/chat/completions',
    OPENROUTER_BASE_URL: 'https://proxy.test/or/v1/',
  });
  const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    new Response('fixture', { status: 400 }));
  const app = createGatewayApp({
    now: () => nowMs, fetchImpl,
    resolveUserCredentials: async () => [
      { provider: 'nvidia-nim', apiKey: 'fixture', quotaSource: 'byok' },
      { provider: 'openrouter', apiKey: 'fixture', quotaSource: 'byok' },
      { provider: 'vaaya', apiKey: 'fixture', quotaSource: 'byok' },
      {
        provider: 'cloudflare-workers-ai',
        apiKey: 'a1b2c3d4e5f60718293a4b5c6d7e8f90:cf_fixture_token',
        quotaSource: 'byok',
      },
    ],
  });
  const post = (path: string, body: unknown, provider = 'nvidia-nim') =>
    app.request(path, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'x-wireseal-provider': provider },
      body: JSON.stringify(body),
    }, env);
  const get = (path: string) => app.request(path, { headers: { 'X-Api-Key': key } }, env);
  return { post, get, env, kv, fetchImpl };
}

describe('media input validation and redaction', () => {
  it.each([
    { fileData: { fileUri: 'http://127.0.0.1/image' } },
    { image_url: { url: 'https://localhost/image' } },
    { image_url: 'https://192.168.1.1/image' },
    { url: 'https://169.254.169.254/image' },
  ])('blocks unsafe content parts before embedding dispatch %j', async (part) => {
    const { post, fetchImpl } = await mediaFixture();
    const res = await post('/v1/embeddings', { input: [{ parts: [part] }] });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'unsafe_media_url' } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ['/v1/ocr', 'nvidia/nemotron-ocr-v2', 'image_url'],
    ['/v1/3d/generations', 'microsoft/trellis', 'image'],
    ['/v1/videos/generations', 'nvidia/cosmos-3', 'image'],
  ] as const)('scrubs signed image URLs before %s dispatch', async (path, model, field) => {
    const { post, fetchImpl } = await mediaFixture();
    await post(path, {
      model: model + ':redact', [field]: 'https://example.com/image.jpg?sig=privatevalue',
      ...(path.includes('videos') ? { prompt: 'A moving train' } : {}),
    });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toMatch(/^https:\/\/proxy\.test\/nim\/v1\//);
    expect(String(init?.body)).toContain('sig=__WSL_SECRET_');
    expect(String(init?.body)).not.toContain('privatevalue');
  });

  it('uses the configured NVIDIA NIM endpoint for embeddings and rejects retired OpenRouter route', async () => {
    const { post, fetchImpl } = await mediaFixture();
    await post('/v1/embeddings', { model: 'nvidia/nemotron-3.5-embed-8b:free', input: 'hi' }, 'nvidia-nim');
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://proxy.test/nim/v1/embeddings');
    const retired = await post('/v1/embeddings', { model: 'nvidia/nemotron-3.5-embed-8b:free', input: 'hi' }, 'openrouter');
    expect(retired.ok).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('masks message names and stop strings and restores nested reasoning details', () => {
    const secret = 'person@example.com';
    const { request, session } = redactNormalizedChatRequest({
      model: 'test', stream: false, messages: [{ role: 'user', name: secret, content: 'hello' }], stop: [secret],
    });
    expect(JSON.stringify(request)).not.toContain(secret);
    const completion = unmaskOpenAiCompletion({
      id: 'test', object: 'chat.completion', model: 'test', created: 0,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: null,
        reasoning_details: [{ text: request.messages[0]?.name }] } }],
    }, session);
    expect(completion.choices[0]?.message.reasoning_details).toEqual([{ text: secret }]);
  });
});

it('bounds each search provider response in bytes and cancels oversized streams', async () => {
  const cancel = vi.fn();
  const results = await performLiveWebSearch({
    query: 'example',
    fetchImpl: async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(800_000));
        controller.enqueue(new Uint8Array(300_000));
      },
      cancel,
    })),
  });
  expect(results).toEqual([]);
  expect(cancel).toHaveBeenCalledTimes(2);
});

it('retains the last good BlockRun list on parse errors but closes an unavailable-only catalog', async () => {
  const model = getModelById('stepfun-ai/step-5-preview')!;
  const id = model.routes[0]!.upstreamModelId;
  const env = createBaseTestEnv();
  const fetchAt = (offset: number, body: unknown) => fetchLiveProviderCatalogIds('blockrun', {
    env, nowMs: nowMs + offset * CATALOG_SYNC_TTL_MS,
    fetchImpl: async input => {
      expect(String(input)).toBe(BLOCKRUN_MODELS_API_URL);
      return Response.json(body);
    },
  });
  expect((await fetchAt(0, { data: [{ id, billing_mode: 'free' }] })).ids.has(id)).toBe(true);
  expect((await fetchAt(1, { data: [{ error: 'invalid' }] })).ids.has(id)).toBe(true);
  const none = await fetchAt(2, { data: [{ id, billing_mode: 'free', available: false }] });
  expect(none.source).toBe('live-fetch');
  expect(none.ids.size).toBe(0);
});

it.each(['maintenance', 'quarantine', 'cooldown'])('reports %s on connected ZDR media and chat routes', async (reason) => {
  const { post, env, kv, fetchImpl } = await mediaFixture();
  const media = MEDIA_MODELS.find(m => m.modality === 'embeddings' &&
    m.routes.some(r => r.provider === 'cloudflare-workers-ai' && r.privacyPolicy === 'zdr'))!;
  const chat = ALL_MODELS.find(m => m.routes.some(r => r.provider === 'cloudflare-workers-ai' && r.privacyPolicy === 'zdr'))!;
  if (reason === 'cooldown') {
    await setProviderCooldown(env, {
      userId: 'user_test_1', provider: 'cloudflare-workers-ai', keyLabel: 'primary', durationSeconds: 60, reason: 'upstream_429', nowMs,
    });
  } else if (reason === 'maintenance') {
    await recordProviderMaintenanceOutage(env, 'cloudflare-workers-ai', 'maintenance', nowMs);
  } else {
    const trustScore = computeTrustScore({
      proofTier: 'T1-Audited', passRate7d: 0.4, toolCallF1: 0.5, needleRecallScore: 0.5,
      zeroSilentFallbackClean: true, stalenessMinutes: 5, merkleLogConsistent: true,
      latestProbeFailed: true, quarantined: true,
    });
    kv.seed(KV_MODELS_STATUS_KEY, Object.fromEntries([media, chat].map(({ id }) => [id, {
      modelId: id, proofTier: 'T1-Audited', status: 'quarantined', trustScore,
      lastProbedAt: new Date(nowMs).toISOString(), passRate24h: 0, passRate7d: 0.4,
      consecutiveFailures: 2, quarantinedProviders: ['cloudflare-workers-ai'], medianTtftMs: null, medianTokensPerSec: null,
    }])));
  }
  const chatResult = await post('/v1/chat/completions', {
    model: chat.id + ':zdr', messages: [{ role: 'user', content: 'hi' }],
  }, 'cloudflare-workers-ai');
  const mediaResult = await post(media.endpoint, { model: media.id + ':zdr', input: 'hi' }, 'cloudflare-workers-ai');
  for (const result of [chatResult, mediaResult]) {
    expect(result.status).toBe(reason === 'cooldown' ? 429 : 503);
    if (reason === 'cooldown') expect(result.headers.get('Retry-After')).toBe('60');
  }
  expect(fetchImpl).not.toHaveBeenCalled();
});

describe('model availability follows route selection', () => {
  type Listing = { data: Array<{
    id: string;
    live_available: boolean;
    x_accessible: boolean;
    routes: Array<{ provider: string; live_available: boolean }>;
  }> };
  const path = '/v1/models?include_media=true&provider=vaaya';
  const chat = ALL_MODELS.find((m) => m.routes.some((r) => r.provider === 'vaaya'))!;
  const media = MEDIA_MODELS.find((m) => m.routes.some((r) => r.provider === 'vaaya'))!;

  it.each(['quarantined', 'degraded', 'maintenance'])(
    'reports %s provider routes as unavailable for chat and media even in offline inspection',
    async (status) => {
      const { get, kv, env } = await mediaFixture();
      const initial = await (await get(path)).json() as Listing;
      for (const { id } of [chat, media]) {
        expect(initial.data.find((r) => r.id === id)).toMatchObject({ live_available: true, x_accessible: true });
      }
      if (status === 'maintenance') {
        await recordProviderMaintenanceOutage(env, 'vaaya', 'maintenance', nowMs);
      } else {
        const trustScore = computeTrustScore({
          proofTier: 'T1-Audited', passRate7d: 0.4, toolCallF1: 0.5, needleRecallScore: 0.5,
          zeroSilentFallbackClean: true, stalenessMinutes: 5, merkleLogConsistent: true,
          latestProbeFailed: true, quarantined: status === 'quarantined',
        });
        kv.seed(KV_MODELS_STATUS_KEY, Object.fromEntries([media, chat].map(({ id }) => [id, {
          modelId: id, proofTier: 'T1-Audited', status, trustScore,
          lastProbedAt: new Date(nowMs).toISOString(), passRate24h: 0, passRate7d: 0.4,
          consecutiveFailures: 2, quarantinedProviders: status === 'degraded' ? ['vaaya'] : [],
          medianTtftMs: null, medianTokensPerSec: null,
        }])));
      }
      const all = await (await get(path + '&include_offline=true&connected_only=false')).json() as Listing;
      const usable = await (await get(path + '&include_offline=true&connected_only=true')).json() as Listing;
      for (const { id } of [chat, media]) {
        const row = all.data.find((r) => r.id === id);
        expect(row).toMatchObject({ live_available: false, x_accessible: false });
        expect(row?.routes.find((route) => route.provider === 'vaaya')?.live_available).toBe(false);
        expect(usable.data.some((r) => r.id === id)).toBe(false);
      }
    },
  );

  it('keeps healthy siblings of a quarantined provider usable', async () => {
    const { get, kv } = await mediaFixture();
    const id = 'nvidia/nemotron-3-ultra-550b-a55b:free';
    const trustScore = computeTrustScore({
      proofTier: 'T1-Audited', passRate7d: 0.9, toolCallF1: 0.9, needleRecallScore: 0.9,
      zeroSilentFallbackClean: true, stalenessMinutes: 5, merkleLogConsistent: true, latestProbeFailed: false,
    });
    kv.seed(KV_MODELS_STATUS_KEY, { [id]: {
      modelId: id, proofTier: 'T1-Audited', status: 'degraded', trustScore,
      lastProbedAt: new Date(nowMs).toISOString(), passRate24h: 0.9, passRate7d: 0.9,
      consecutiveFailures: 0, quarantinedProviders: ['openrouter'], medianTtftMs: null, medianTokensPerSec: null,
    } });
    const listing = await (await get('/v1/models')).json() as Listing;
    expect(listing.data.find((m) => m.id === id)).toMatchObject({
      live_available: true, x_accessible: true,
      routes: expect.arrayContaining([
        expect.objectContaining({ provider: 'openrouter', live_available: false }),
        expect.objectContaining({ provider: 'nvidia-nim', live_available: true }),
      ]),
    });
  });

  it.each(['match', 'put'] as const)('serves the public catalog when cache %s fails', async (failure) => {
    const cache = {
      match() { if (failure === 'match') throw new Error('not available'); },
      put() { throw new Error('not writable'); },
    };
    vi.stubGlobal('caches', { default: cache });
    try {
      const app = createGatewayApp({ now: () => nowMs, fetchImpl: async () => new Response(null, { status: 503 }) });
      const response = await app.request('/v1/models', {}, createBaseTestEnv());
      expect(response.status).toBe(200);
      expect(((await response.json()) as Listing).data.length).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
