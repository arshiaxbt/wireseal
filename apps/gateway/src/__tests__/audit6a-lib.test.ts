// SPDX-License-Identifier: AGPL-3.0-only
import { encryptSecret, generateAesGcmMasterKeyBase64 } from '@wireseal/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CATALOG_SYNC_MAX_STALE_MS,
  CATALOG_SYNC_TTL_MS,
  COARENA_MODELS_API_URL,
  fetchLiveMultiProviderCatalogSync,
  KV_CATALOG_LIVE_KEY,
  KV_PROVIDER_OUTAGES_KEY,
  NVIDIA_NIM_MODELS_API_URL,
  OPENROUTER_MODELS_API_URL,
  readActiveProviderOutages,
  readCachedCatalogSyncV2,
  recordProviderMaintenanceOutage,
  resetCatalogSyncCacheForTests,
  SYNCED_CATALOG_PROVIDERS,
} from '../lib/catalog-sync.js';
import { compactNormalizedMessages } from '../lib/context-compactor.js';
import {
  buildSyntheticOpenAiSseFromCachedCompletion,
  createStreamingCompletionCacheAccumulator,
  readEdgeResponseCache,
  resetEdgeResponseCacheForTests,
  writeEdgeResponseCache,
} from '../lib/edge-cache.js';
import {
  broadcastObservabilityEvents,
  invalidateObservabilityIsolateCache,
  KV_OBSERVABILITY_PREFIX,
  type ObservabilityBroadcastEvent,
} from '../lib/observability-broadcast.js';
import { resetFallbackQuotaLimiterForTests, setProviderCooldown } from '../lib/quota-do.js';
import { createUnmaskingOpenAiSseStream, redactTextInMemory } from '../lib/redact-shield.js';
import { executeRoutedInference, planRouteExecution, resetModelStatusCacheForTests } from '../lib/router.js';
import { extractSearchQueryFromMessages, performLiveWebSearch } from '../lib/web-search.js';
import * as telemetry from '../lib/live-telemetry.js';
import { createBaseTestEnv, createSseStream, MockEdgeCache, MockKVNamespace } from './helpers.js';

const findObservabilityConfigs = vi.hoisted(() => vi.fn());
vi.mock('@wireseal/db', async (original) => ({
  ...(await original<typeof import('@wireseal/db')>()),
  createNeonHttpDb: () => ({
    query: { userObservabilityConfigs: { findMany: findObservabilityConfigs } },
  }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetEdgeResponseCacheForTests();
  invalidateObservabilityIsolateCache();
  resetCatalogSyncCacheForTests();
  resetFallbackQuotaLimiterForTests();
  resetModelStatusCacheForTests();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('online search', () => {
  it('#22 truncates at a code point boundary and safely encodes lone surrogates', async () => {
    const extract = (content: string) => extractSearchQueryFromMessages([{ role: 'user', content }]);
    expect(extract('a'.repeat(218) + '😀!')).toBe('a'.repeat(218) + '😀');
    const query = extract('a'.repeat(219) + '😀');
    expect(query).toBe('a'.repeat(219));
    const urls: string[] = [];
    await performLiveWebSearch({
      query: query + '\ud800',
      fetchImpl: async (url) => {
        urls.push(String(url));
        return new Response(null, { status: 204 });
      },
    });
    expect(urls).toHaveLength(2);
    for (const url of urls) expect(decodeURIComponent(url)).toContain(query + '\ufffd');
  });

  it.each(['timeout', 'parent abort'])('#3 cancels stalled bodies after headers on %s', async (cause) => {
    vi.useFakeTimers();
    const parent = new AbortController();
    const signals: AbortSignal[] = [];
    const cancel = vi.fn();
    const search = performLiveWebSearch({
      query: 'gateway',
      timeoutMs: 10,
      signal: parent.signal,
      fetchImpl: async (_, init) => {
        signals.push(init!.signal!);
        return new Response(new ReadableStream({ cancel }));
      },
    });
    await vi.advanceTimersByTimeAsync(1);
    expect(signals.map((s) => s.aborted)).toEqual([false, false]);
    if (cause === 'parent abort') parent.abort();
    else await vi.advanceTimersByTimeAsync(9);
    expect(signals.map((s) => s.aborted)).toEqual([true, true]);
    expect(cancel).toHaveBeenCalledTimes(2);
    await expect(search).resolves.toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('#3 discards unused error bodies while retaining a successful source', async () => {
    const cancel = vi.fn();
    const sources = await performLiveWebSearch({
      query: 'gateway',
      fetchImpl: async (url) =>
        String(url).includes('duckduckgo')
          ? new Response(new ReadableStream({ cancel }), { status: 429 })
          : Response.json(['gateway', ['Gateway'], ['Result'], ['https://example.com/']]),
    });
    expect(sources.map((item) => item.title)).toEqual(['Gateway']);
    expect(cancel).toHaveBeenCalledOnce();
  });
});

describe('context compaction', () => {
  const code = 'if x:\n  if x:\n    if x:\n      if x:\n        run()';
  const frame = '    at recurse (app.ts:42:10)';
  const trace = [frame, frame, frame, frame].join('\n');
  const recent = Array.from({ length: 4 }, () => ({ role: 'assistant' as const, content: trace }));

  it('#21 protects the latest user message even outside the last four messages', () => {
    const messages = [
      { role: 'user' as const, content: [{ type: 'text' as const, text: code + '\n\n\n' + trace }] },
      ...recent,
    ];
    expect(compactNormalizedMessages(messages).messages).toEqual(messages);
    expect(compactNormalizedMessages([{ role: 'user', content: code }]).compactedChars).toBe(0);
  });

  it('#21 shortens only repeated, identically indented frames in old messages', () => {
    const untouched = [
      code,
      'x = 1\nx = 1\nx = 1\nx = 1',
      frame,
      '  ' + frame,
      frame,
      '  ' + frame,
      ...Array<string>(4).fill('at the end of the meeting at 12:00'),
      ...Array<string>(4).fill('    important_operation_must_run_again()'),
      '    at f (a:1:1)',
      '    at f (a:1:1)',
    ].join('\n');
    const result = compactNormalizedMessages([
      { role: 'assistant', content: untouched + '\n' + trace },
      ...recent,
    ]);
    expect(result.messages[0]?.content).toBe(
      untouched + '\n' + frame + '\n    ... (3 identical frames omitted)',
    );
    expect(result.finalChars).toBeLessThan(result.originalChars);
  });
});

function sseChoice(delta: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const choice = { index: 0, delta, finish_reason: null, ...extra };
  return `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
}

it('#20 preserves refusal and choice metadata, suppressing only held placeholder fragments', async () => {
  const { session, redactedText } = redactTextInMemory('person@example.com');
  const input = [
    sseChoice({ role: 'assistant' }),
    sseChoice({ content: redactedText.slice(0, 15) }),
    sseChoice({ refusal: 'Cannot help.' }),
    sseChoice({ annotations: ['note'] }),
    sseChoice({ content: redactedText.slice(15, 20) }, { logprobs: { content: [] } }),
    sseChoice({ content: redactedText.slice(20) }),
    sseChoice({}, { finish_reason: 'stop' }),
    'data: [DONE]\n\n',
  ].join('');
  const stream = createUnmaskingOpenAiSseStream(new Response(input).body!, session);
  const output = await new Response(stream).text();
  expect(output).toContain('"refusal":"Cannot help."');
  expect(output).toContain('"annotations":["note"]');
  expect(output).toContain('"logprobs"');
  expect(output).toContain('person@example.com');
  expect(output).not.toContain('__WSL_');
  expect(output.match(/"choices"/g)).toHaveLength(6);
});

describe('streaming edge cache', () => {
  const tokens = [
    { token: 'O', logprob: -0.1, bytes: [79], top_logprobs: [{ token: 'o', logprob: -2 }] },
    { token: 'K', logprob: -0.2, bytes: [75], top_logprobs: [] },
  ];

  async function accumulate(maxBytes?: number) {
    const frames = [
      ...tokens.map((token) =>
        sseChoice(
          { content: token.token },
          {
            logprobs: { content: [token], refusal: null },
          },
        ),
      ),
      sseChoice({}, { finish_reason: 'stop', logprobs: null }),
      'data: [DONE]\n\n',
    ];
    const accumulator = createStreamingCompletionCacheAccumulator({
      source: createSseStream(frames),
      servedModelId: 'test',
      nowMs: 1_000,
      maxBytes,
    });
    expect(await new Response(accumulator.readable).text()).toBe(frames.join(''));
    return accumulator.buildCachedCompletion();
  }

  it('#18 retains ordered token probabilities and alternatives on JSON and SSE hits', async () => {
    const cached = await accumulate();
    const logprobs = { content: tokens, refusal: null };
    expect(cached?.choices[0]).toMatchObject({ message: { content: 'OK' }, logprobs });
    const replay = buildSyntheticOpenAiSseFromCachedCompletion(cached!, 'test');
    const text = await new Response(replay).text();
    const first = JSON.parse(text.split('\n')[0]!.slice('data: '.length));
    expect(first.choices[0]).toMatchObject({ delta: { content: 'OK' }, logprobs });
  });

  it('#18 counts the token probability metadata toward the stream cache budget', async () => {
    expect(await accumulate(200)).toBeNull();
  });
});

describe('edge and memory cache writes', () => {
  const url = 'https://cache.wireseal.internal/v1/audit';
  const write = (bodyText: string, ttl: number, now: number) =>
    writeEdgeResponseCache(
      url,
      {
        bodyText,
        contentType: 'application/json',
        modelServed: 'test',
        upstreamProvider: 'openrouter',
        proofTier: 'T1-Audited',
        quotaSource: 'byok',
        promptTokens: 1,
        completionTokens: 1,
      },
      ttl,
      now,
    );

  it('#35 does not resurrect an older memory response after the newer edge TTL', async () => {
    const edge = new MockEdgeCache();
    vi.stubGlobal('caches', { default: edge });
    vi.spyOn(edge, 'put').mockRejectedValueOnce(new Error('offline'));
    await write('A', 300, 0);
    expect((await readEdgeResponseCache(url, 500))?.bodyText).toBe('A');
    await write('B', 30, 1_000);
    expect((await readEdgeResponseCache(url, 2_000))?.bodyText).toBe('B');
    expect(await readEdgeResponseCache(url, 32_000)).toBeNull();
  });

  it('#35 a late edge success preserves a newer fallback from the same millisecond', async () => {
    const edge = new MockEdgeCache();
    vi.stubGlobal('caches', { default: edge });
    const slow = deferred<void>();
    vi.spyOn(edge, 'put')
      .mockImplementationOnce(() => slow.promise)
      .mockRejectedValueOnce(new Error('offline'));
    const older = write('B', 30, 1_000);
    await write('C', 300, 1_000);
    slow.resolve();
    await older;
    expect((await readEdgeResponseCache(url, 32_000))?.bodyText).toBe('C');
  });

  it('#35 ignores an older failed edge write that settles after a newer success', async () => {
    const edge = new MockEdgeCache();
    vi.stubGlobal('caches', { default: edge });
    const slow = deferred<void>();
    vi.spyOn(edge, 'put').mockImplementationOnce(async () => {
      await slow.promise;
      throw new Error('offline');
    });
    const older = write('A', 300, 0);
    await write('B', 30, 1_000);
    slow.resolve();
    await older;
    expect(await readEdgeResponseCache(url, 32_000)).toBeNull();
  });
});

describe('observability', () => {
  const userId = 'audit-observability';
  const event: ObservabilityBroadcastEvent = {
    userId,
    eventType: 'trace',
    timestampIso: '2026-12-27T00:00:00.000Z',
    receiptId: 'rcpt_1234567890123456',
  };

  async function collector(useDb = false) {
    const kv = new MockKVNamespace();
    const masterKey = await generateAesGcmMasterKeyBase64();
    const endpoint = await encryptSecret(
      'https://otel.example.com/v1/traces',
      masterKey,
      `${userId}:obs:cfg:endpoint`,
    );
    const config = {
      id: 'cfg',
      name: 'Collector',
      targetType: 'otlp',
      enabled: true,
      events: ['trace', 'silent_swap'],
      endpointCiphertext: endpoint.ciphertext,
      endpointIv: endpoint.iv,
      endpointAuthTag: endpoint.authTag,
      secretCiphertext: null,
      secretIv: null,
      secretAuthTag: null,
    };
    if (!useDb) kv.seed(KV_OBSERVABILITY_PREFIX + userId, [config]);
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
      DATABASE_URL: useDb ? 'postgres://localhost/test' : undefined,
    });
    const spans: Array<{ name: string; traceId: string; spanId: string }> = [];
    const send = (...events: ObservabilityBroadcastEvent[]) =>
      broadcastObservabilityEvents({
        env,
        events,
        fetchImpl: async (_, init) => {
          spans.push(JSON.parse(String(init?.body)).resourceSpans[0].scopeSpans[0].spans[0]);
          return new Response(null, { status: 204 });
        },
      });
    return { kv, send, spans, config, env };
  }

  it('uses the owner of each event when choosing a destination', async () => {
    const { send, spans } = await collector();
    await send(event, { ...event, userId: 'second-fixture' });
    expect(spans).toHaveLength(1);
  });

  it.each(['headers', 'cleanup'])('finishes delivery with stalled %s', async phase => {
    const { env } = await collector();
    const started = deferred<void>();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      started.resolve();
      return phase === 'headers'
        ? new Promise<Response>(() => {})
        : new Response(new ReadableStream({ cancel }));
    });
    const pending = broadcastObservabilityEvents({ env, events: [event], fetchImpl });
    await started.promise;
    await vi.advanceTimersByTimeAsync(4000);
    expect(await Promise.race([pending, Promise.resolve('waiting')])).toBeUndefined();
    expect(fetchImpl.mock.calls[0]?.[1]?.redirect).toBe('manual');
    expect(cancel).toHaveBeenCalledTimes(phase === 'cleanup' ? 1 : 0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([userId, undefined])('#28 fences delayed KV reads after invalidation for %s', async (target) => {
    const { kv, send, spans } = await collector();
    const stale = deferred<never[]>();
    vi.spyOn(kv, 'get').mockImplementationOnce(() => stale.promise);
    const old = send(event);
    invalidateObservabilityIsolateCache(target);
    await send(event);
    stale.resolve([]);
    await old;
    await send(event);
    expect(spans).toHaveLength(2);
    expect(kv.getCount).toBe(1);
  });

  it('#28 prevents an old database read from republishing a disabled target to KV', async () => {
    const { send, spans, kv, config } = await collector(true);
    const started = deferred<void>();
    const finish = deferred<void>();
    findObservabilityConfigs.mockImplementationOnce(async () => {
      started.resolve();
      await finish.promise;
      return [{ ...config, eventsJson: JSON.stringify(config.events) }];
    });
    const old = send(event);
    await started.promise;
    invalidateObservabilityIsolateCache(userId);
    kv.seed(KV_OBSERVABILITY_PREFIX + userId, []);
    await send(event);
    finish.resolve();
    await old;
    await send(event);
    expect(kv.putCount).toBe(0);
    expect(spans).toHaveLength(0);
  });

  it('#29 groups events by receipt and gives every OTLP span its own ID', async () => {
    const { send, spans } = await collector();
    await send(event, { ...event, eventType: 'silent_swap' });
    await send({ ...event, receiptId: null }, { ...event, receiptId: null });
    expect(spans).toHaveLength(4);
    for (const span of spans) {
      expect(span.traceId).toMatch(/^(?!0+$)[a-f0-9]{32}$/);
      expect(span.spanId).toMatch(/^(?!0+$)[a-f0-9]{16}$/);
    }
    expect(spans[0]!.traceId).toBe(spans[1]!.traceId);
    expect(new Set(spans.map((s) => s.traceId))).toHaveLength(3);
    expect(new Set(spans.map((s) => s.spanId))).toHaveLength(4);
  });
});

const primary = 'z-ai/glm-5.3:free';
const second = 'prime-intellect/intellect-4:free';
const now = Date.parse('2026-12-27T00:00:00Z');

describe('catalog refresh', () => {
  it.each([false, true])('#14 fences recovery at refresh start (existing outage %s)', async (existing) => {
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const paused = deferred<void>();
    const resume = deferred<void>();
    await recordProviderMaintenanceOutage(env, 'nvidia-nim', 'maintenance', now - 1_000);
    if (existing) await recordProviderMaintenanceOutage(env, 'openrouter', 'maintenance', now - 1_000);
    const refresh = fetchLiveMultiProviderCatalogSync({
      env,
      nowMs: now,
      fetchImpl: async (url) => {
        if (url === OPENROUTER_MODELS_API_URL) {
          return Response.json({ data: [{ id: primary, pricing: { prompt: '0', completion: '0' } }] });
        }
        if (url === NVIDIA_NIM_MODELS_API_URL) {
          return Response.json({ data: [{ id: 'moonshotai/kimi-k3.1-pro' }] });
        }
        if (url === COARENA_MODELS_API_URL) {
          paused.resolve();
          await resume.promise;
        }
        return new Response(null, { status: 401 });
      },
    });
    await paused.promise;
    await recordProviderMaintenanceOutage(env, 'openrouter', 'maintenance', now + 2_000);
    resume.resolve();
    expect((await refresh).openrouter.source).toBe('live-fetch');
    const expected = { detectedAtMs: now + 2_000, recordedAtMs: now + 2_000 };
    expect(await kv.get(KV_PROVIDER_OUTAGES_KEY, 'json')).toMatchObject({
      providers: { openrouter: expected },
    });
    for (const cold of [false, true]) {
      if (cold) resetCatalogSyncCacheForTests();
      const active = await readActiveProviderOutages(env, now + 3_000);
      expect(active.get('openrouter')).toMatchObject(expected);
      expect(active.has('nvidia-nim')).toBe(false);
    }
  });

  it('#13 retains concurrent outages in RAM, the web snapshot and independent KV records', async () => {
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const providers = ['openrouter', 'nvidia-nim'];
    const put = kv.put.bind(kv);
    let published = false;
    vi.spyOn(kv, 'put').mockImplementation(async (key, value) => {
      if (key === KV_PROVIDER_OUTAGES_KEY) {
        if (published) throw new Error('Second write to the same KV key throttled');
        published = true;
      }
      await put(key, value);
    });
    await Promise.all(providers.map((id) => recordProviderMaintenanceOutage(env, id, 'maintenance', now)));
    expect(new Set((await readActiveProviderOutages(env, now)).keys())).toEqual(new Set(providers));
    const snapshot = await kv.get<{ providers: Record<string, unknown> }>(KV_PROVIDER_OUTAGES_KEY, 'json');
    expect(Object.keys(snapshot!.providers).sort()).toEqual([...providers].sort());

    // Another isolate can see an older aggregate even after individual records are visible.
    published = false;
    resetCatalogSyncCacheForTests();
    await kv.delete(KV_PROVIDER_OUTAGES_KEY);
    const cold = await readActiveProviderOutages(env, now + 1_000);
    expect(new Set(cold.keys())).toEqual(new Set(providers));
    expect(await kv.get(KV_PROVIDER_OUTAGES_KEY, 'json')).toMatchObject({
      version: 1,
      providers: { openrouter: {}, 'nvidia-nim': {} },
    });
    published = false;
    await recordProviderMaintenanceOutage(env, 'groq', 'gone', now + 2_000);
    expect(await kv.get(KV_PROVIDER_OUTAGES_KEY, 'json')).toMatchObject({
      version: 1,
      providers: { openrouter: {}, 'nvidia-nim': {}, groq: {} },
    });
  });

  it('#13 merges records returned on different pages of the Workers KV prefix listing', async () => {
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const prefix = KV_PROVIDER_OUTAGES_KEY + ':';
    const listed = ['openrouter', 'nvidia-nim'];
    for (const id of listed) {
      kv.seed(prefix + id, {
        version: 1,
        providers: {
          [id]: { reason: 'maintenance', detectedAtMs: now, expiresAtMs: now + 60_000 },
        },
      });
    }
    Object.assign(kv, {
      list: async (options: { prefix: string; cursor?: string }) => ({
        keys: [{ name: options.prefix + listed[options.cursor ? 1 : 0] }],
        list_complete: Boolean(options.cursor),
        cursor: options.cursor ? undefined : 'next',
      }),
    });
    const active = await readActiveProviderOutages(env, now);
    expect(new Set(active.keys())).toEqual(new Set(listed));
    expect(active.get('openrouter')?.recordedAtMs).toBe(now);
  });

  it('#16 refreshes a warm offline snapshot at logical expiry and bounds stale fallback', async () => {
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const seed = (fetchedAtMs: number, ids: string[]) =>
      kv.seed(KV_CATALOG_LIVE_KEY, {
        version: 2,
        fetchedAtMs,
        providers: { openrouter: { ids, source: ids.length ? 'live-fetch' : 'provider-offline' } },
        quantization: {},
      });
    seed(now, []);
    expect((await readCachedCatalogSyncV2(env, now))?.openrouter.source).toBe('provider-offline');
    const expiry = now + CATALOG_SYNC_TTL_MS;
    seed(expiry, [primary]);
    await readCachedCatalogSyncV2(env, expiry - 1);
    expect(kv.getCount).toBe(1);
    expect((await readCachedCatalogSyncV2(env, expiry))?.openrouter.ids.has(primary)).toBe(true);

    await kv.delete(KV_CATALOG_LIVE_KEY);
    const stale = expiry + CATALOG_SYNC_TTL_MS;
    expect((await readCachedCatalogSyncV2(env, stale))?.openrouter.ids.has(primary)).toBe(true);
    vi.spyOn(kv, 'get').mockRejectedValueOnce(new Error('KV unavailable'));
    expect((await readCachedCatalogSyncV2(env, stale + 1))?.openrouter.ids.has(primary)).toBe(true);
    expect(await readCachedCatalogSyncV2(env, expiry + CATALOG_SYNC_MAX_STALE_MS)).toBeNull();
  });

  it('#15 backs off after a completely failed cold refresh and retries at 60 seconds', async () => {
    const env = createBaseTestEnv({ GATEWAY_KV: new MockKVNamespace() });
    const fetchImpl = vi.fn(async () => {
      throw new Error('unavailable');
    });
    const refresh = (nowMs: number) => fetchLiveMultiProviderCatalogSync({ env, fetchImpl, nowMs });
    const attempts = SYNCED_CATALOG_PROVIDERS.length;
    expect((await refresh(now)).openrouter.source).toBe('fallback-catalog');
    expect(fetchImpl).toHaveBeenCalledTimes(attempts);
    expect((await refresh(now + 1_000)).openrouter.source).toBe('fallback-catalog');
    await refresh(now + 59_999);
    expect(fetchImpl).toHaveBeenCalledTimes(attempts);
    await refresh(now + 60_000);
    expect(fetchImpl).toHaveBeenCalledTimes(2 * attempts);
  });
});

describe('route selection', () => {
  const routes = [primary, `${primary},${second}`, 'wireseal/auto', 'wireseal/combo/week'];
  const principal = {
    userId: 'audit-router',
    apiKeyId: 'key',
    isPlayground: false,
    isLiveProof: false,
    zdrOnly: false,
  };
  const openrouter = {
    provider: 'openrouter',
    keyLabel: 'primary',
    apiKey: 'test-or',
    quotaSource: 'byok',
  } as const;
  const runcrate = {
    provider: 'waterfall',
    keyLabel: 'primary',
    apiKey: 'test-wf',
    quotaSource: 'byok',
  } as const;
  const planOptions = {
    principal,
    allowFallback: false,
    nowMs: now,
    resolveUserCombos: async () => [
      {
        id: 'preset',
        slug: 'week',
        name: 'Week',
        zdrOnly: false,
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
        steps: [{ modelId: primary }, { modelId: second }],
      },
    ],
  };

  it.each(routes)('preserves an allowed personal outage on %s after filtering other providers', async (requestedModel) => {
    const env = createBaseTestEnv({ GATEWAY_KV: new MockKVNamespace() });
    await recordProviderMaintenanceOutage(env, 'openrouter', 'maintenance', now);
    await expect(planRouteExecution({
      ...planOptions, requestedModel, env,
      providerPrefs: { only: ['openrouter'] },
      resolveUserCredentials: async () => [openrouter, runcrate],
    })).rejects.toMatchObject({
      status: 503,
      code: 'model_offline',
      message: expect.stringContaining('OpenRouter'),
      wireseal: { limitType: 'model_offline', requiredProviders: ['openrouter'] },
    });
  });

  it.each(routes)('does not count a disallowed personal outage toward %s', async (requestedModel) => {
    const env = createBaseTestEnv({ GATEWAY_KV: new MockKVNamespace() });
    await recordProviderMaintenanceOutage(env, 'openrouter', 'maintenance', now);
    await expect(planRouteExecution({
      ...planOptions, requestedModel, env,
      providerPrefs: { only: [] },
      resolveUserCredentials: async () => [openrouter],
    })).rejects.toMatchObject({
      status: 422, code: 'provider_routing_no_match', wireseal: { requiredProviders: [] },
    });
  });

  it('does not recommend excluded providers as strict-capable on an alias', async () => {
    await expect(planRouteExecution({
      ...planOptions,
      env: createBaseTestEnv(),
      requestedModel: 'wireseal/auto:zdr',
      providerPrefs: { only: ['openrouter'] },
      resolveUserCredentials: async () => [openrouter],
    })).rejects.toMatchObject({
      status: 422, code: 'zdr_route_unavailable', message: expect.not.stringContaining('OpenRouter'),
      wireseal: { requiredProviders: [] },
    });
  });

  it('distinguishes a paused allowed fallback provider from an impossible filter', async () => {
    const env = createBaseTestEnv({ GATEWAY_KV: new MockKVNamespace() });
    const options = {
      ...planOptions, requestedModel: primary + ':never-stop', env,
      providerPrefs: { only: ['vaaya'] as const },
      resolveUserCredentials: async () => [{ ...openrouter, provider: 'vaaya' as const }],
    };
    expect((await planRouteExecution(options)).candidates[0]?.route.provider).toBe('vaaya');
    await recordProviderMaintenanceOutage(env, 'vaaya', 'maintenance', now);
    await expect(planRouteExecution(options)).rejects.toMatchObject({
      status: 503, code: 'model_offline', wireseal: { requiredProviders: ['vaaya'] },
    });
  });

  it.each([primary, `${primary},${second}`, 'wireseal/combo/week'])(
    'preserves explicit throughput order under :fast on %s', async (model) => {
      const metrics = { observedCalls: 9, successRate: 1, rateLimit429Rate: 0, p95TtftMs: null };
      vi.spyOn(telemetry, 'getLiveProviderSpeedMap').mockResolvedValue(new Map([
        ['openrouter', { ...metrics, provider: 'openrouter', p50TtftMs: 100, p50TokPerSec: 10, compositeRankMs: 100 }],
        ['waterfall', { ...metrics, provider: 'waterfall', p50TtftMs: 900, p50TokPerSec: 100, compositeRankMs: 900 }],
      ] as const));
      const firstRoute = async (sort?: 'latency' | 'throughput') => {
        const plan = await planRouteExecution({
          ...planOptions, requestedModel: model + ':fast', env: createBaseTestEnv(),
          providerPrefs: { sort }, resolveUserCredentials: async () => [openrouter, runcrate],
        });
        expect(plan.fast).toBe(true);
        return plan.candidates[0]?.route.provider;
      };
      expect(await firstRoute()).toBe('openrouter');
      expect(await firstRoute('latency')).toBe('openrouter');
      expect(await firstRoute('throughput')).toBe('waterfall');
    },
  );

  async function queuedPlan(requestedModel: string) {
    const env = createBaseTestEnv();
    for (const [provider, durationSeconds] of [
      ['openrouter', 120],
      ['waterfall', 30],
    ] as const) {
      await setProviderCooldown(env, {
        userId: principal.userId,
        provider,
        keyLabel: 'primary',
        durationSeconds,
        reason: 'upstream_429',
        nowMs: now - 29_000,
      });
    }
    const plan = await planRouteExecution({
      ...planOptions,
      env,
      requestedModel,
      providerPrefs: { order: ['openrouter', 'waterfall'] },
      resolveUserCredentials: async () => [openrouter, runcrate],
    });
    return { env, plan };
  }

  it.each([...routes, `${primary}:fallback`])('#5 queues only eligible keys for %s', async (model) => {
    const { env, plan } = await queuedPlan(model);
    const hosts: string[] = [];
    let clock = now;
    const result = await executeRoutedInference({
      env,
      plan,
      userId: principal.userId,
      nowMs: clock,
      now: () => clock,
      request: { model, messages: [{ role: 'user', content: 'hi' }], stream: false },
      sleepImpl: async (ms) => {
        clock += ms;
      },
      fetchImpl: async (url, init) => {
        hosts.push(new URL(String(url)).hostname);
        return Response.json({
          id: 'chatcmpl-audit',
          object: 'chat.completion',
          created: 1,
          model: JSON.parse(String(init?.body)).model,
          choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        });
      },
    });
    expect(result.queuedMs).toBe(1_100);
    expect(hosts).toEqual(['api.getwaterfall.org']);
    expect(plan.candidates.every((candidate) => candidate.route.provider === 'waterfall')).toBe(true);
  });

  it('#5 does not dispatch when the clock is still before the key deadline', async () => {
    const { env, plan } = await queuedPlan(primary);
    const fetchImpl = vi.fn(async () => new Response(null, { status: 500 }));
    await expect(
      executeRoutedInference({
        env,
        plan,
        userId: principal.userId,
        nowMs: now,
        now: () => now + 999,
        fetchImpl,
        request: { model: primary, messages: [{ role: 'user', content: 'hi' }], stream: false },
        sleepImpl: async () => {},
      }),
    ).rejects.toMatchObject({ status: 429, retryAfterSeconds: 1 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('#5 distinguishes two labels on the same connected provider', async () => {
    const env = createBaseTestEnv();
    for (const [keyLabel, durationSeconds] of [
      ['primary', 120],
      ['secondary', 30],
    ] as const) {
      await setProviderCooldown(env, {
        userId: principal.userId,
        provider: 'openrouter',
        keyLabel,
        durationSeconds,
        reason: 'upstream_429',
        nowMs: now - 29_000,
      });
    }
    const plan = await planRouteExecution({
      ...planOptions,
      env,
      requestedModel: primary,
      providerPrefs: { allow_fallbacks: false },
      resolveUserCredentials: async () => [
        openrouter,
        { ...openrouter, keyLabel: 'secondary', apiKey: 'second' },
      ],
    });
    expect(plan.candidates.map((candidate) => candidate.keyLabel)).toEqual(['secondary']);
  });

  it('#5 rechecks a key whose cooldown was extended during the wait', async () => {
    const { env, plan } = await queuedPlan(primary);
    const fetchImpl = vi.fn(async () => new Response(null, { status: 500 }));
    let clock = now;
    await expect(
      executeRoutedInference({
        env,
        plan,
        userId: principal.userId,
        nowMs: clock,
        now: () => clock,
        fetchImpl,
        request: { model: primary, messages: [{ role: 'user', content: 'hi' }], stream: false },
        sleepImpl: async (ms) => {
          clock += ms;
          await setProviderCooldown(env, {
            userId: principal.userId,
            provider: 'waterfall',
            keyLabel: 'primary',
            reason: 'upstream_429',
            durationSeconds: 30,
            nowMs: clock,
          });
        },
      }),
    ).rejects.toMatchObject({ status: 429, retryAfterSeconds: 30 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(routes)(
    '#25 reports a connected outage on %s and distinguishes an empty vault',
    async (requestedModel) => {
      const env = createBaseTestEnv({ GATEWAY_KV: new MockKVNamespace() });
      const plan = (connected: boolean) =>
        planRouteExecution({
          ...planOptions,
          requestedModel,
          env,
          resolveUserCredentials: async () => (connected ? [openrouter] : []),
        });
      expect((await plan(true)).candidates[0]?.route.provider).toBe('openrouter');
      await recordProviderMaintenanceOutage(env, 'openrouter', 'maintenance', now);
      await expect(plan(true)).rejects.toMatchObject({
        status: 503,
        code: 'model_offline',
        message: expect.stringContaining('OpenRouter'),
        wireseal: { limitType: 'model_offline', connectedProviders: ['openrouter'] },
      });
      await expect(plan(false)).rejects.toMatchObject({ status: 401, code: 'user_credential_required' });
    },
  );

  it('#25 leaves the connection prompt actionable when only a default pool is offline', async () => {
    const env = createBaseTestEnv({ GATEWAY_KV: new MockKVNamespace() });
    await recordProviderMaintenanceOutage(env, 'kilo-gateway', 'maintenance', now);
    await expect(
      planRouteExecution({
        ...planOptions,
        requestedModel: 'wireseal/auto',
        env,
        resolveUserCredentials: async () => [
          {
            provider: 'kilo-gateway',
            keyLabel: 'zero-signup-default',
            apiKey: 'default',
            quotaSource: 'zero-signup-cloud',
          },
        ],
      }),
    ).rejects.toMatchObject({ status: 401, code: 'user_credential_required' });
  });
});

describe('response cache boundaries', () => {
  const url = 'https://cache.wireseal.internal/v1/boundary';
  const base = {
    bodyText: '{"value":1}', contentType: 'application/json', modelServed: 'test',
    upstreamProvider: 'openrouter', proofTier: 'T1-Audited', quotaSource: 'byok',
    promptTokens: 1, completionTokens: null,
  } as const;
  const entry = { ...base, cachedAtMs: 100, expiresAtMs: 60100 };
  const useEdge = (match: () => Promise<Response>, put = async () => {}) =>
    vi.stubGlobal('caches', { default: { match, put } });

  it.each([
    { contentType: 'text/plain' }, { contentType: 'application/json\ninvalid' },
    { quotaSource: 'other' }, { proofTier: 'other' }, { upstreamProvider: 'retired' },
    { modelServed: '' }, { promptTokens: '1' }, { completionTokens: -1 }, { completionTokens: 1.5 },
    { toolCallSafety: 'blocked-undeclared' }, { compatFallbacks: 'not-an-array' },
    { structuredOutput: 'failed' }, { cachedAtMs: 70000 },
    { expiresAtMs: 86400000 }, { expiresAtMs: '999999' },
  ])('treats malformed metadata as a miss %#', async (patch) => {
    useEdge(async () => Response.json({ ...entry, ...patch }));
    expect(await readEdgeResponseCache(url, 1000)).toBeNull();
  });

  it.each([206, 302, 500])('ignores a cache response with status %i', async status => {
    useEdge(async () => Response.json(entry, { status }));
    expect(await readEdgeResponseCache(url, 1000)).toBeNull();
  });

  it.each(['headers', 'body', 'size', 'abort'] as const)('cancels a stalled or oversized cache read at %s', async mode => {
    vi.useFakeTimers();
    const match = deferred<Response>();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const signal = new AbortController();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const cached = new Response(body, {
      headers: mode === 'size' ? { 'content-length': '999999999' } : {},
    });
    useEdge(() => mode === 'headers' ? match.promise : Promise.resolve(cached));
    let state = 'waiting';
    const result = readEdgeResponseCache(url, 1000, undefined, signal.signal).then(hit => {
      state = hit === null ? 'miss' : 'hit';
    });
    await vi.advanceTimersByTimeAsync(0);
    if (mode === 'abort') signal.abort();
    await vi.advanceTimersByTimeAsync(mode === 'size' || mode === 'abort' ? 0 : 300);
    expect(state).toBe('miss');
    if (mode === 'headers') match.resolve(cached);
    await result;
    await vi.advanceTimersByTimeAsync(0);
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('settles a stalled write, prefers the recent fallback over a stale edge hit and respects its TTL', async () => {
    vi.useFakeTimers();
    useEdge(async () => Response.json(entry), () => new Promise<void>(() => {}));
    let written = false;
    const pending = writeEdgeResponseCache(url, { ...base, bodyText: 'newer' }, 120, 500)
      .then(() => { written = true; });
    await vi.advanceTimersByTimeAsync(1000);
    expect(written).toBe(true);
    await pending;
    expect((await readEdgeResponseCache(url, 1000))?.bodyText).toBe('newer');
    expect(await readEdgeResponseCache(url, 130000)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('evicts the oldest large local entry by total size and accounts for replacement', async () => {
    vi.stubGlobal('caches', undefined);
    const large = { ...base, bodyText: 'a'.repeat(1024 * 1024) };
    for (let i = 0; i < 4; i++) await writeEdgeResponseCache(url + i, large, 60, 100);
    for (let i = 0; i < 5; i++) await writeEdgeResponseCache(url + 1, large, 60, 200);
    expect(Boolean(await readEdgeResponseCache(url + 0, 1000))).toBe(true);
    await writeEdgeResponseCache(url + 4, large, 60, 300);
    expect(Boolean(await readEdgeResponseCache(url + 2, 1000))).toBe(false);
    expect(Boolean(await readEdgeResponseCache(url + 1, 1000))).toBe(true);
    expect(Boolean(await readEdgeResponseCache(url + 0, 1000))).toBe(true);
    await writeEdgeResponseCache(url + 5, { ...base, bodyText: 'a'.repeat(5 * 1024 * 1024) }, 60, 500);
    expect(Boolean(await readEdgeResponseCache(url + 5, 1000))).toBe(false);
    expect(Boolean(await readEdgeResponseCache(url + 0, 1000))).toBe(true);
  });

  it('applies the same metadata rules before storing a local fallback', async () => {
    vi.stubGlobal('caches', undefined);
    await writeEdgeResponseCache(url, { ...base, contentType: 'text/plain' }, 60, 100);
    expect(await readEdgeResponseCache(url, 1000)).toBeNull();
  });

  it('never retains a non-finite fallback TTL indefinitely', async () => {
    vi.stubGlobal('caches', undefined);
    await writeEdgeResponseCache(url, base, Number.NaN, 0);
    expect(await readEdgeResponseCache(url, 3600001)).toBeNull();
  });
});
