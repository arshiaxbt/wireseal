// SPDX-License-Identifier: AGPL-3.0-only
import { GATEWAY_VERSION } from '@wireseal/shared';
import { describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { enforceStructuredOutput } from '../lib/structured-output.js';
import { detectSilentModelSwap } from '../lib/tool-safety.js';
import {
  fetchLiveMultiProviderCatalogSync,
  KV_CATALOG_LIVE_KEY,
  resetCatalogSyncCacheForTests,
} from '../lib/catalog-sync.js';
import { invokeOpenAiCompat } from '../lib/upstreams/openai-compat.js';
import { buildUnsupportedParamFallback } from '../lib/upstreams/unsupported-param-fallback.js';
import { createBaseTestEnv, MockKVNamespace } from './helpers.js';

function makeOkCompletion(model: string): Response {
  return new Response(
    JSON.stringify({
      id: 'chatcmpl_test',
      object: 'chat.completion',
      created: 1_766_782_000,
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: '{"ok":true}' },
          finish_reason: 'stop',
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

describe('v90: kilo-gateway parameter stripping, silent-swap normalization, and api grader polish', () => {
  it.each([false, true])('drops paid and removed BlockRun routes when refreshing a stale catalog (free outage: %s)', async (unavailable) => {
    resetCatalogSyncCacheForTests();
    const nowMs = Date.now();
    const fetchedAtMs = nowMs - 20 * 60_000;
    const syncedAt = new Date(fetchedAtMs).toISOString();
    const kv = new MockKVNamespace();
    kv.seed(KV_CATALOG_LIVE_KEY, {
      version: 2, fetchedAtMs, syncedAt, quantization: {},
      providers: { blockrun: { ids: ['changed', 'removed', 'priced', 'still-free'], source: 'live-fetch', syncedAt } },
    });
    const writes: Promise<unknown>[] = [];
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const fetchImpl = async (input: RequestInfo | URL) => String(input).includes('blockrun.ai')
      ? Response.json({ data: [
          { id: 'changed', billing_mode: 'paid', available: false },
          { id: 'priced', billing_mode: 'free', pricing: { per_second: 1 }, available: false },
          ...(unavailable ? [
            { id: 'still-free', billing_mode: 'free', available: false },
            { id: 'new', billing_mode: 'free', available: false },
          ] : []),
        ] })
      : new Response(null, { status: 503 });
    await fetchLiveMultiProviderCatalogSync({ env, nowMs, fetchImpl, onBackgroundWrite: p => writes.push(p) });
    await Promise.all(writes);
    for (const cold of [false, true]) {
      if (cold) resetCatalogSyncCacheForTests();
      const { providers } = await fetchLiveMultiProviderCatalogSync({ env, nowMs, fetchImpl });
      expect([...providers.blockrun.ids]).toEqual(unavailable ? ['still-free'] : []);
      expect(providers.blockrun.source).not.toBe('fallback-catalog');
    }
    resetCatalogSyncCacheForTests();
  });

  it('proactively strips unsupported kilo-gateway params on nemotron free models while preserving supported fields and converting json_schema', async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const fetchImpl: typeof globalThis.fetch = async (_input, init) => {
      sentBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return makeOkCompletion('nvidia/nemotron-3.5-lightning:free');
    };

    for (const modelId of [
      'nvidia/nemotron-3.5-lightning:free',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    ]) {
      const result = await invokeOpenAiCompat({
        provider: 'kilo-gateway',
        upstreamModelId: modelId,
        servedModelId: modelId,
        apiKey: 'keyless',
        fetchImpl,
        nowMs: 1_766_782_000_000,
        request: {
          model: modelId,
          stream: false,
          messages: [{ role: 'user', content: 'Return status json' }],
          reasoning_effort: 'high',
          stop: ['END'],
          user: 'dev-user-123',
          seed: 42,
          top_p: 0.9,
          temperature: 0.2,
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: 'Status',
              schema: {
                type: 'object',
                properties: { ok: { type: 'boolean' } },
                required: ['ok'],
              },
            },
          },
        },
      });

      expect(result.compatFallbacks).toEqual(['json_schema']);
      const body = sentBodies.at(-1)!;
      expect(body).not.toHaveProperty('reasoning_effort');
      expect(body).not.toHaveProperty('stop');
      expect(body).not.toHaveProperty('response_format');
      expect(body.user).toBe('dev-user-123');
      expect(body.seed).toBe(42);
      expect(body.top_p).toBe(0.9);
      expect(body.temperature).toBe(0.2);
      expect(JSON.stringify(body.messages)).toContain('Return only valid JSON matching this schema');
    }
  });

  it('converts json_object response_format to a system instruction when response_format is omitted by model allowlist', async () => {
    let sentBody: Record<string, unknown> | undefined;
    await invokeOpenAiCompat({
      provider: 'kilo-gateway',
      upstreamModelId: 'custom/new-free-model:free',
      servedModelId: 'custom/new-free-model:free',
      supportedParameters: ['max_tokens', 'temperature', 'tools', 'tool_choice'],
      apiKey: 'keyless',
      nowMs: 1_766_782_000_000,
      fetchImpl: async (_input, init) => {
        sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return makeOkCompletion('custom/new-free-model:free');
      },
      request: {
        model: 'custom/new-free-model:free',
        stream: false,
        messages: [{ role: 'user', content: 'Say hi in JSON' }],
        reasoning_effort: 'medium',
        stop: ['\n\n'],
        seed: 7,
        top_p: 0.8,
        response_format: { type: 'json_object' },
      },
    });

    expect(sentBody).toBeDefined();
    expect(sentBody).not.toHaveProperty('reasoning_effort');
    expect(sentBody).not.toHaveProperty('stop');
    expect(sentBody).not.toHaveProperty('seed');
    expect(sentBody).not.toHaveProperty('top_p');
    expect(sentBody).not.toHaveProperty('response_format');
    expect(JSON.stringify(sentBody!.messages)).toContain('Return only valid JSON.');
  });

  it('retries HTTP 400 unsupported-parameter rejections up to 2 passes and never silently drops json_schema', async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    let call = 0;
    const result = await invokeOpenAiCompat({
      provider: 'openrouter',
      upstreamModelId: 'vendor/strict-model:free',
      servedModelId: 'vendor/strict-model:free',
      apiKey: 'sk-or-v1-test',
      nowMs: 1_766_782_000_000,
      fetchImpl: async (_input, init) => {
        sentBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        call++;
        if (call === 1) {
          return new Response(
            JSON.stringify({
              error: {
                code: 'unsupported_parameter',
                param: 'reasoning_effort',
                message: 'Unsupported parameter: reasoning_effort',
              },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (call === 2) {
          return new Response(
            JSON.stringify({
              detail: [
                { loc: ['body', 'stop'], type: 'extra_forbidden', msg: 'Extra inputs are not permitted' },
              ],
            }),
            { status: 422, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return makeOkCompletion('vendor/strict-model:free');
      },
      request: {
        model: 'vendor/strict-model:free',
        stream: false,
        messages: [{ role: 'user', content: 'hi' }],
        reasoning_effort: 'high',
        stop: ['DONE'],
        temperature: 0.3,
      },
    });

    expect(call).toBe(3);
    expect(result.compatFallbacks).toEqual(['unsupported_param']);
    expect(sentBodies[0]).toHaveProperty('reasoning_effort');
    expect(sentBodies[1]).not.toHaveProperty('reasoning_effort');
    expect(sentBodies[1]).toHaveProperty('stop');
    expect(sentBodies[2]).not.toHaveProperty('stop');
    expect(sentBodies[2]!.temperature).toBe(0.3);

    // Ensure json_schema is NEVER silently dropped by buildUnsupportedParamFallback
    const schemaGuard = buildUnsupportedParamFallback(
      {
        messages: [{ role: 'user', content: 'hi' }],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'Out', schema: { type: 'object' } },
        },
      },
      'Unsupported parameter: response_format',
      { error: { code: 'unsupported_parameter', param: 'response_format' } },
    );
    expect(schemaGuard).toBeNull();
  });

  it.each(['20260229', '0431', '1017-1214'])('keeps a non-snapshot or duplicate suffix %s in the model identity', (suffix) => {
    expect(detectSilentModelSwap('deepseek-v4.1-flash', `deepseek-v4-1-flash-${suffix}`)).toBe(true);
  });

  it('normalizes OrcaRouter v4.1/v4-1 and 1214/261214 snapshots while strictly catching real BlockRun cross-model swaps', () => {
    // OrcaRouter false-positive fix
    expect(
      detectSilentModelSwap(
        'deepseek/deepseek-v4.1-flash-1214-free',
        'deepseek-v4-1-flash-261214',
        'deepseek/deepseek-v4.1-flash-1214',
      ),
    ).toBe(false);
    expect(
      detectSilentModelSwap(
        'deepseek/deepseek-v4.1-flash-1214',
        'deepseek-v4-1-flash-20261214',
      ),
    ).toBe(false);

    // Conflicting snapshot date MUST still be caught
    expect(
      detectSilentModelSwap(
        'deepseek/deepseek-v4.1-flash-1214-free',
        'deepseek-v4-1-flash-1017',
      ),
    ).toBe(true);
    expect(
      detectSilentModelSwap(
        'deepseek/deepseek-v4.1-flash-1214-free',
        'deepseek-v4-1-flash-260101',
      ),
    ).toBe(true);

    // Genuine BlockRun cross-model swaps MUST still be caught
    expect(
      detectSilentModelSwap(
        'nvidia/nemotron-3-ultra-550b',
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
        'nvidia/nemotron-3-ultra-550b-a55b:free',
      ),
    ).toBe(true);
    expect(
      detectSilentModelSwap(
        'thinkingmachines/inkling-2-small',
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
      ),
    ).toBe(true);
    expect(
      detectSilentModelSwap(
        'stepfun/step-5-preview',
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
        'stepfun-ai/step-5-preview',
      ),
    ).toBe(true);
    expect(
      detectSilentModelSwap(
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
        'nvidia/nemotron-3-super-120b',
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      ),
    ).toBe(true);
  });

  it('serves API grader redirects, synced GATEWAY_VERSION, cache headers, and global security headers', async () => {
    const app = createGatewayApp();
    const env = { ENVIRONMENT: 'production' } as Record<string, unknown>;

    const openApiGet = await app.request('https://api.wireseal.dev/openapi.json', {}, env);
    expect(openApiGet.status).toBe(308);
    expect(openApiGet.headers.get('location')).toBe('https://wireseal.dev/openapi.json');
    expect(openApiGet.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(openApiGet.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(openApiGet.headers.get('permissions-policy')).toBe(
      'camera=(), microphone=(), geolocation=()',
    );

    const openApiHead = await app.request(
      'https://api.wireseal.dev/openapi.json',
      { method: 'HEAD' },
      env,
    );
    expect(openApiHead.status).toBe(308);
    expect(openApiHead.headers.get('location')).toBe('https://wireseal.dev/openapi.json');

    const healthRes = await app.request('https://api.wireseal.dev/health', {}, env);
    const mcpRes = await app.request('https://api.wireseal.dev/mcp', {}, env);
    const docsMcpRes = await app.request('https://api.wireseal.dev/docs/mcp', {}, env);
    const healthJson = (await healthRes.json()) as { version: string };
    const mcpJson = (await mcpRes.json()) as { version: string };
    const docsMcpJson = (await docsMcpRes.json()) as { version: string };

    expect(healthJson.version).toBe(GATEWAY_VERSION);
    expect(mcpJson.version).toBe(GATEWAY_VERSION);
    expect(docsMcpJson.version).toBe(GATEWAY_VERSION);
    expect(mcpRes.headers.get('cache-control')).toBe('public, max-age=300');
    expect(docsMcpRes.headers.get('cache-control')).toBe('public, max-age=300');

    for (const res of [healthRes, mcpRes, docsMcpRes]) {
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(res.headers.get('permissions-policy')).toBe(
        'camera=(), microphone=(), geolocation=()',
      );
    }

    const notFoundOpenAi = await app.request('https://api.wireseal.dev/v1/does-not-exist', {}, env);
    expect(notFoundOpenAi.status).toBe(404);
    expect(notFoundOpenAi.headers.get('cache-control')).toBe('no-store');
    expect(notFoundOpenAi.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const notFoundAnthropic = await app.request(
      'https://api.wireseal.dev/v1/messages/does-not-exist',
      {},
      env,
    );
    expect(notFoundAnthropic.status).toBe(404);
    expect(notFoundAnthropic.headers.get('cache-control')).toBe('no-store');
    expect(notFoundAnthropic.headers.get('permissions-policy')).toBe(
      'camera=(), microphone=(), geolocation=()',
    );

    // Finding #9: Vary: Accept on cacheable GET /mcp and GET /docs/mcp + 405 SSE rejection
    expect(mcpRes.headers.get('vary')).toContain('Accept');
    expect(docsMcpRes.headers.get('vary')).toContain('Accept');
    const mcpSseRes = await app.request(
      'https://api.wireseal.dev/mcp',
      { headers: { Accept: 'text/event-stream' } },
      env,
    );
    expect(mcpSseRes.status).toBe(405);
    expect(mcpSseRes.headers.get('vary')).toContain('Accept');
    expect(mcpSseRes.headers.get('cache-control')).toBe('no-store');
    const docsMcpSseRes = await app.request(
      'https://api.wireseal.dev/docs/mcp',
      { headers: { Accept: 'text/event-stream' } },
      env,
    );
    expect(docsMcpSseRes.status).toBe(405);
    expect(docsMcpSseRes.headers.get('vary')).toContain('Accept');
    expect(docsMcpSseRes.headers.get('cache-control')).toBe('no-store');
  });

  it('Astra-Max review regressions: version order, canonical date enforcement, invalid-value & prose guards, local stop enforcement, malformed json_schema, and proactive retry separation', async () => {
    // Finding #1: transposed numeric versions MUST be caught as silent swaps
    expect(detectSilentModelSwap('z-ai/glm-5.3', 'z-ai/glm-3.5')).toBe(true);
    expect(
      detectSilentModelSwap(
        'nvidia/nemotron-3.5-lightning',
        'FW-Nemotron-Lightning-5.3-30B-A3B',
      ),
    ).toBe(true);
    expect(
      detectSilentModelSwap(
        'nvidia/nemotron-3.5-lightning',
        'FW-Nemotron-Lightning-3.5-30B-A3B',
      ),
    ).toBe(false);

    // Finding #2: explicit canonical date constrains undated upstream aliases
    expect(
      detectSilentModelSwap(
        'deepseek-v4.1-flash:free',
        'deepseek-v4-1-flash-261017',
        'deepseek/deepseek-v4.1-flash-1214',
      ),
    ).toBe(true);
    expect(
      detectSilentModelSwap(
        'deepseek-v4.1-flash:free',
        'deepseek-v4-1-flash-261214',
        'deepseek/deepseek-v4.1-flash-1214',
      ),
    ).toBe(false);
    expect(
      detectSilentModelSwap(
        'deepseek-v4.1-flash:free',
        'deepseek-v4-1-flash',
        'deepseek/deepseek-v4.1-flash-1214',
      ),
    ).toBe(false);

    // Finding #4: invalid parameter VALUES MUST NOT be stripped as unsupported parameters
    expect(
      buildUnsupportedParamFallback(
        {
          messages: [{ role: 'user', content: 'hi' }],
          stop: ['A', 'B', 'C', 'D', 'E'],
        },
        'Maximum of 4 stop sequences allowed',
        { error: { code: 'invalid_parameter', param: 'stop', params: ['stop'] } },
      ),
    ).toBeNull();
    expect(
      buildUnsupportedParamFallback(
        {
          messages: [{ role: 'user', content: 'hi' }],
          stop: ['A'],
        },
        'invalid stop parameter value',
        { error: { code: 'invalid_request_error', param: 'stop' } },
      ),
    ).toBeNull();

    // Finding #5: explanatory prose MUST NOT cause supported sampling params to be stripped
    const proseRes = buildUnsupportedParamFallback(
      {
        messages: [{ role: 'user', content: 'hi' }],
        reasoning_effort: 'high',
        temperature: 0.4,
        top_p: 0.9,
      },
      'Unsupported parameter: reasoning_effort, supported parameters: temperature, top_p',
      null,
    );
    expect(proseRes).not.toBeNull();
    expect(proseRes!.strippedParams).toEqual(['reasoning_effort']);
    expect(proseRes!.payload.temperature).toBe(0.4);
    expect(proseRes!.payload.top_p).toBe(0.9);
    expect(proseRes!.payload).not.toHaveProperty('reasoning_effort');

    // Finding #6: removed `stop` sequences MUST be enforced locally on BOTH completion and SSE
    const nonStreamStopped = await invokeOpenAiCompat({
      provider: 'kilo-gateway',
      upstreamModelId: 'nvidia/nemotron-3.5-lightning:free',
      servedModelId: 'nvidia/nemotron-3.5-lightning:free',
      apiKey: 'keyless',
      nowMs: 1_766_782_000_000,
      fetchImpl: async (_input, init) => {
        const sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
        expect(sent).not.toHaveProperty('stop');
        return new Response(
          JSON.stringify({
            id: 'chatcmpl_stop',
            object: 'chat.completion',
            created: 1_766_782_000,
            model: 'nvidia/nemotron-3.5-lightning:free',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'answerENDextra' },
                finish_reason: 'length',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
      request: {
        model: 'nvidia/nemotron-3.5-lightning:free',
        stream: false,
        messages: [{ role: 'user', content: 'test' }],
        stop: ['END'],
      },
    });
    expect(nonStreamStopped.stream).toBe(false);
    if (!nonStreamStopped.stream) {
      expect(nonStreamStopped.completion.choices[0]?.message.content).toBe('answer');
      expect(nonStreamStopped.completion.choices[0]?.finish_reason).toBe('stop');
    }

    const enc = new TextEncoder();
    const sseStopped = await invokeOpenAiCompat({
      provider: 'kilo-gateway',
      upstreamModelId: 'nvidia/nemotron-3.5-lightning:free',
      servedModelId: 'nvidia/nemotron-3.5-lightning:free',
      apiKey: 'keyless',
      nowMs: 1_766_782_000_000,
      fetchImpl: async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              const frames = [
                'data: {"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"role":"assistant","content":"ans"},"finish_reason":null}]}\n\n',
                'data: {"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"content":"werE"},"finish_reason":null}]}\n\n',
                'data: {"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"content":"NDextra"},"finish_reason":null}]}\n\n',
                'data: [DONE]\n\n',
              ];
              for (const f of frames) controller.enqueue(enc.encode(f));
              controller.close();
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
      request: {
        model: 'nvidia/nemotron-3.5-lightning:free',
        stream: true,
        messages: [{ role: 'user', content: 'test' }],
        stop: ['END'],
      },
    });
    expect(sseStopped.stream).toBe(true);
    if (sseStopped.stream) {
      const reader = sseStopped.body.getReader();
      const dec = new TextDecoder();
      let sseText = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseText += dec.decode(value, { stream: true });
      }
      let assembled = '';
      let finishReason: string | null = null;
      for (const line of sseText.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        const chunk = JSON.parse(data) as {
          choices?: Array<{ delta?: { content?: string }; finish_reason?: string | null }>;
        };
        assembled += chunk.choices?.[0]?.delta?.content ?? '';
        if (chunk.choices?.[0]?.finish_reason) {
          finishReason = chunk.choices[0].finish_reason;
        }
      }
      expect(assembled).toBe('answer');
      expect(finishReason).toBe('stop');
    }

    // Finding #7: malformed json_schema MUST fail with HTTP 400 (never silently dropped)
    await expect(
      invokeOpenAiCompat({
        provider: 'kilo-gateway',
        upstreamModelId: 'nvidia/nemotron-3.5-lightning:free',
        servedModelId: 'nvidia/nemotron-3.5-lightning:free',
        apiKey: 'keyless',
        nowMs: 1_766_782_000_000,
        fetchImpl: async () => {
          throw new Error('should not call upstream for malformed json_schema');
        },
        request: {
          model: 'nvidia/nemotron-3.5-lightning:free',
          stream: false,
          messages: [{ role: 'user', content: 'hi' }],
          response_format: { type: 'json_schema' },
        },
      }),
    ).rejects.toMatchObject({ status: 400, code: 'invalid_json_schema' });

    expect(
      buildUnsupportedParamFallback(
        {
          messages: [{ role: 'user', content: 'hi' }],
          response_format: { type: 'json_schema' },
        },
        'Unsupported parameter: response_format',
        { error: { code: 'unsupported_parameter', param: 'response_format' } },
      ),
    ).toBeNull();

    // Finding #8: proactive schema downgrade leaves schemaRetrySpent=false so repair + 429 micro-queue still work
    let repairCalls = 0;
    const proactiveResult = await invokeOpenAiCompat({
      provider: 'kilo-gateway',
      upstreamModelId: 'nvidia/nemotron-3.5-lightning:free',
      servedModelId: 'nvidia/nemotron-3.5-lightning:free',
      apiKey: 'keyless',
      nowMs: 1_766_782_000_000,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            id: 'chatcmpl_bad_json',
            object: 'chat.completion',
            created: 1_766_782_000,
            model: 'nvidia/nemotron-3.5-lightning:free',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'not json at all' },
                finish_reason: 'stop',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      request: {
        model: 'nvidia/nemotron-3.5-lightning:free',
        stream: false,
        messages: [{ role: 'user', content: 'return json' }],
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'Out',
            schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
          },
        },
      },
    });
    expect(proactiveResult.compatFallbacks).toEqual(['json_schema']);
    expect(proactiveResult.schemaRetrySpent).toBeUndefined();

    if (!proactiveResult.stream) {
      const enforced = await enforceStructuredOutput({
        completion: proactiveResult.completion,
        compatFallbacks: proactiveResult.compatFallbacks,
        schemaRetrySpent: proactiveResult.schemaRetrySpent,
        responseFormat: {
          type: 'json_schema',
          json_schema: {
            name: 'Out',
            schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
          },
        },
        provider: 'kilo-gateway',
        request: {
          model: 'nvidia/nemotron-3.5-lightning:free',
          stream: false,
          messages: [{ role: 'user', content: 'return json' }],
        },
        candidate: {
          model: { id: 'nvidia/nemotron-3.5-lightning:free', maxOutputTokens: 1024 } as never,
          route: {
            provider: 'kilo-gateway',
            upstreamModelId: 'nvidia/nemotron-3.5-lightning:free',
            zeroKyc: true,
            requiresUserCredential: true,
            supportsLogprobs: false,
            probeTrack: 'track-b-behavioral',
            privacyPolicy: 'upstream-trains',
            priority: 1,
          },
          apiKey: 'keyless',
          keyLabel: 'zero-signup',
          quotaSource: 'zero-signup-cloud',
          proofTier: 'T1-Audited',
          isFallbackModel: false,
        },
        env: {} as never,
        nowMs: 1_766_782_000_000,
        fetchImpl: async () => {
          repairCalls++;
          return makeOkCompletion('nvidia/nemotron-3.5-lightning:free');
        },
      });
      expect(repairCalls).toBe(1);
      expect(enforced.status).toBe('repaired');
    }

    // Reactive HTTP 400 json_schema fallback DOES set schemaRetrySpent: true
    let reactiveCalls = 0;
    await expect(
      invokeOpenAiCompat({
        provider: 'openrouter',
        upstreamModelId: 'vendor/no-schema:free',
        servedModelId: 'vendor/no-schema:free',
        apiKey: 'sk-or-v1-test',
        nowMs: 1_766_782_000_000,
        fetchImpl: async () => {
          reactiveCalls++;
          if (reactiveCalls === 1) {
            return new Response('Unsupported json_schema', { status: 400 });
          }
          return new Response('rate limited', { status: 429, headers: { 'retry-after': '1' } });
        },
        request: {
          model: 'vendor/no-schema:free',
          stream: false,
          messages: [{ role: 'user', content: 'return json' }],
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: 'Out',
              schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
            },
          },
        },
      }),
    ).rejects.toMatchObject({
      status: 429,
      compatFallbacks: ['json_schema'],
      schemaRetrySpent: true,
    });
  });

  it('Phase 2 audit regressions: silent-swap aliases & exact upstream date match, Cohere parallel_tool_calls stripping, listed free-quota sync, and cold-isolate BlockRun KV retention', async () => {
    // 1. NVIDIA NIM private/ prefix alias (verified live) & Gonka exact upstream date match
    expect(
      detectSilentModelSwap(
        'nvidia/nemotron-3.5-super-vl-120b-a12b',
        'private/nvidia/nemotron-3.5-super-120b-a12b',
        'nvidia/nemotron-3.5-super-vl:free',
      ),
    ).toBe(false);
    // Do NOT weaken -vl- checks for unaliased models
    expect(
      detectSilentModelSwap(
        'meta/other-vl-120b-a12b',
        'private/meta/other-120b-a12b',
      ),
    ).toBe(true);
    // Exact upstream model echo must not conflict with a different canonical date tag
    expect(
      detectSilentModelSwap(
        'deepseek-ai/DeepSeek-V4-Flash-0731',
        'deepseek-ai/DeepSeek-V4-Flash-0731',
        'deepseek/deepseek-v4.1-flash-1017',
      ),
    ).toBe(false);
    // Conflicting upstream returned date is still caught
    expect(
      detectSilentModelSwap(
        'deepseek-ai/DeepSeek-V4-Flash-0731',
        'deepseek-ai/DeepSeek-V4-Flash-1017',
        'deepseek/deepseek-v4.1-flash-1017',
      ),
    ).toBe(true);

    // 2. Reactive 422 stripping for parallel_tool_calls + proactive omission on Cohere
    const ptcFallback = buildUnsupportedParamFallback(
      {
        messages: [{ role: 'user', content: 'hi' }],
        parallel_tool_calls: true,
      },
      'Unsupported parameter: parallel_tool_calls',
      { error: { code: 'unsupported_parameter', param: 'parallel_tool_calls' } },
    );
    expect(ptcFallback).not.toBeNull();
    expect(ptcFallback!.strippedParams).toEqual(['parallel_tool_calls']);
    expect(ptcFallback!.payload.parallel_tool_calls).toBeUndefined();

    let sentCohereBody: Record<string, unknown> | null = null;
    await invokeOpenAiCompat({
      provider: 'cohere',
      upstreamModelId: 'north-mini-code-1.0',
      servedModelId: 'cohere/north-mini-code-1.0',
      apiKey: 'cohere-test-key',
      request: {
        model: 'cohere/north-mini-code-1.0',
        messages: [{ role: 'user', content: 'hi' }],
        tools: [
          {
            type: 'function',
            function: {
              name: 'ping',
              parameters: { type: 'object', properties: {} },
            },
          },
        ],
        parallel_tool_calls: false,
        stream: false,
      },
      fetchImpl: async (_input, init) => {
        sentCohereBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            id: 'c1',
            object: 'chat.completion',
            created: 1,
            model: 'north-mini-code-1.0',
            choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
      nowMs: Date.parse('2026-12-29T14:30:00.000Z'),
    });
    expect(sentCohereBody).not.toBeNull();
    expect(sentCohereBody!['parallel_tool_calls']).toBeUndefined();

    // 3. Cold-isolate catalog refresh retains prior KV BlockRun IDs on transient empty response
    //    and extracts listed free-quota models for freeinference, gonka, and synap402.
    resetCatalogSyncCacheForTests();
    const nowMs = Date.parse('2026-12-29T14:30:00.000Z');
    const staleSyncedAt = new Date(nowMs - 20 * 60_000).toISOString();
    const kv = new MockKVNamespace();
    kv.seed(KV_CATALOG_LIVE_KEY, {
      version: 2,
      syncedAt: staleSyncedAt,
      fetchedAtMs: nowMs - 20 * 60_000,
      providers: {
        blockrun: {
          ids: ['nvidia/nemotron-3-super-120b'],
          source: 'live-fetch',
          syncedAt: staleSyncedAt,
        },
      },
      quantization: {},
    });
    const pendingBg: Promise<unknown>[] = [];
    const envWithKv = createBaseTestEnv({ GATEWAY_KV: kv });
    const mockCatalogFetch: typeof globalThis.fetch = async (input) => {
      const host = new URL(input instanceof Request ? input.url : String(input)).hostname;
      if (host === 'blockrun.ai') {
        return new Response(
          JSON.stringify({ data: [{ id: 'nvidia/nemotron-3-super-120b', billing_mode: 'free', available: false }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (host === 'freeinference.org') {
        return new Response(
          JSON.stringify({ data: [{ id: 'glm-5.3-flash', pricing: { prompt: '0.3', completion: '1.0' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (host === 'proxy.gonkabroker.com') {
        return new Response(
          JSON.stringify({ data: [{ id: 'deepseek-ai/DeepSeek-V4-Flash-0731', pricing: { input: 0.1, output: 0.1 } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (host === 'synap402.com') {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'qwen3-coder-30b',
                output_modalities: [{ type: 'text' }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    };
    const initialSync = await fetchLiveMultiProviderCatalogSync({
      env: envWithKv,
      nowMs,
      fetchImpl: mockCatalogFetch,
      onBackgroundWrite: (p) => pendingBg.push(p),
    });
    expect(initialSync.providers['blockrun'].ids.has('nvidia/nemotron-3-super-120b')).toBe(true);
    await Promise.all(pendingBg);
    const refreshedSync = await fetchLiveMultiProviderCatalogSync({
      env: envWithKv,
      nowMs,
      fetchImpl: mockCatalogFetch,
    });
    expect(refreshedSync.providers['blockrun'].ids.has('nvidia/nemotron-3-super-120b')).toBe(true);
    expect(refreshedSync.providers['freeinference'].ids.has('glm-5.3-flash')).toBe(true);
    expect(refreshedSync.providers['gonka'].ids.has('deepseek-ai/DeepSeek-V4-Flash-0731')).toBe(true);
    expect(refreshedSync.providers['synap402'].ids.has('qwen3-coder-30b')).toBe(true);
  });
});
