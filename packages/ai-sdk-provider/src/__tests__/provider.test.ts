// SPDX-License-Identifier: Apache-2.0
import {
  AISDKError,
  APICallError,
  NoSuchModelError,
  type EmbeddingModelV3 as OfficialEmbeddingModelV3,
  type ImageModelV3 as OfficialImageModelV3,
  type LanguageModelV3 as OfficialLanguageModelV3,
  type ProviderV3 as OfficialProviderV3,
} from '@ai-sdk/provider';
import { embed, generateText, streamText } from 'ai';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  buildWiresealRequestHeaders,
  createWiresealProvider,
  extractWiresealProviderMetadata,
  isSafeImageUrl,
  wireseal,
  WiresealEmbeddingModel,
  WiresealImageModel,
  WiresealNoSuchModelError,
  WiresealPendingJobError,
  WiresealProviderError,
  type LanguageModelV3StreamPart,
  parseWiresealErrorContext,
  type WiresealExhaustedProviderInfo,
  type WiresealModelRoute,
} from '../index.js';

import { mergeProviderRouting } from '../metadata.js';

describe('explicit provider allowlists', () => {
  it.each([[], [' '], ['groq,openrouter']].map(only => ({ only })))(
    'rejects invalid overrides before building an unrestricted request (%#)', (providerRouting) => {
      expect(() => buildWiresealRequestHeaders({ providerRouting })).toThrow(/only/);
      expect(() => mergeProviderRouting({ only: ['vaaya'] }, providerRouting)).toThrow(/only/);
    },
  );

  it('distinguishes an omitted provider allowlist from a nonempty one', () => {
    expect(buildWiresealRequestHeaders({ providerRouting: { order: [] } })).toEqual({});
    const options = { providerRouting: { only: [' groq ', 'openrouter'] } };
    expect(buildWiresealRequestHeaders(options)['X-Wireseal-Provider-Only']).toBe('groq,openrouter');
  });
});

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function encodeBase64UrlJson(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function createSseResponse(
  chunks: readonly string[],
  headers: Record<string, string> = {},
  delayPerChunkMs = 0,
): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const chunk of chunks) {
        if (delayPerChunkMs > 0) {
          await new Promise((r) => setTimeout(r, delayPerChunkMs));
        }
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      ...headers,
    },
  });
}

async function readAllStreamParts(
  stream: ReadableStream<LanguageModelV3StreamPart>,
): Promise<LanguageModelV3StreamPart[]> {
  const reader = stream.getReader();
  const parts: LanguageModelV3StreamPart[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    parts.push(value);
  }
  return parts;
}

describe('@wireseal/ai-sdk-provider (AI SDK v6 / ProviderV3 / LanguageModelV3)', () => {
  it('exposes specificationVersion v3 on provider and models and satisfies @ai-sdk/provider@3 types', () => {
    // Compile-time strict assignability assertions against @ai-sdk/provider@^3.0.0
    const officialProvider: OfficialProviderV3 = wireseal;
    const officialCallableModel: OfficialLanguageModelV3 = wireseal('wireseal/never-stop');
    const officialLangModel: OfficialLanguageModelV3 =
      wireseal.languageModel('wireseal/never-stop');
    const officialEmbedModel: OfficialEmbeddingModelV3 =
      wireseal.embeddingModel('wireseal/embed');
    const officialLegacyEmbedModel: OfficialEmbeddingModelV3 =
      wireseal.textEmbeddingModel('wireseal/embed');
    const officialImageModel: OfficialImageModelV3 = wireseal.imageModel(
      'black-forest-labs/flux-2-dev',
    );
    expect(officialProvider).toBe(wireseal);
    expect(officialCallableModel.specificationVersion).toBe('v3');
    expect(officialLangModel.specificationVersion).toBe('v3');
    expect(officialEmbedModel.specificationVersion).toBe('v3');
    expect(officialLegacyEmbedModel.specificationVersion).toBe('v3');
    expect(officialImageModel.specificationVersion).toBe('v3');

    expect(wireseal.specificationVersion).toBe('v3');
    const model = wireseal('wireseal/never-stop');
    expect(model.specificationVersion).toBe('v3');
    expect(model.provider).toBe('wireseal');
    expect(model.modelId).toBe('wireseal/never-stop');
    expect(wireseal.languageModel('wireseal/fast').modelId).toBe('wireseal/fast');
    expect(wireseal.chat('wireseal/fast').modelId).toBe('wireseal/fast');
  });

  it('marks WiresealProviderError with Vercel AI SDK APICallError symbols and attaches request/response metadata (B2)', async () => {
    const directErr = new WiresealProviderError({
      message: 'Upstream rate limit',
      url: 'https://api.wireseal.dev/v1/chat/completions',
      requestBodyValues: { model: 'wireseal/never-stop' },
      statusCode: 429,
      responseHeaders: { 'retry-after': '2', 'x-wireseal-receipt-id': 'rcpt_err_429' },
      responseBody: '{"error":{"message":"Upstream rate limit"}}',
      data: { error: { message: 'Upstream rate limit' } },
    });

    expect((directErr as unknown as Record<symbol, unknown>)[Symbol.for('vercel.ai.error')]).toBe(
      true,
    );
    expect(
      (directErr as unknown as Record<symbol, unknown>)[
        Symbol.for('vercel.ai.error.AI_APICallError')
      ],
    ).toBe(true);
    expect(AISDKError.isInstance(directErr)).toBe(true);
    expect(APICallError.isInstance(directErr)).toBe(true);
    expect(WiresealProviderError.isInstance(directErr)).toBe(true);
    expect(directErr.url).toBe('https://api.wireseal.dev/v1/chat/completions');
    expect(directErr.requestBodyValues).toEqual({ model: 'wireseal/never-stop' });
    expect(directErr.responseHeaders).toEqual({
      'retry-after': '2',
      'x-wireseal-receipt-id': 'rcpt_err_429',
    });
    expect(directErr.isRetryable).toBe(true);

    const nonRetryable = new WiresealProviderError({
      message: 'Bad request',
      statusCode: 400,
      responseBody: 'bad',
    });
    expect(APICallError.isInstance(nonRetryable)).toBe(true);
    expect(nonRetryable.isRetryable).toBe(false);

    const noSuch = new WiresealNoSuchModelError({
      modelId: 'missing',
      modelType: 'imageModel',
    });
    expect(AISDKError.isInstance(noSuch)).toBe(true);
    expect(NoSuchModelError.isInstance(noSuch)).toBe(true);

    // End-to-end doGenerate 503 error carries url, requestBodyValues, responseHeaders, and passes APICallError.isInstance
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'Service temporarily overloaded' } }), {
        status: 503,
        headers: { 'Retry-After': '5', 'X-Wireseal-Failover-Count': '2' },
      }),
    );
    const provider = createWiresealProvider({ apiKey: 'wsl_live_err', fetch: mockFetch });
    let caught: unknown;
    try {
      await provider('wireseal/never-stop').doGenerate({
        prompt: [{ role: 'user', content: [{ type: 'text', text: 'Ping' }] }],
      });
    } catch (err) {
      caught = err;
    }
    expect(APICallError.isInstance(caught)).toBe(true);
    if (APICallError.isInstance(caught)) {
      expect(caught.url).toBe('https://api.wireseal.dev/v1/chat/completions');
      expect(caught.statusCode).toBe(503);
      expect(caught.isRetryable).toBe(true);
      expect(caught.responseHeaders?.['retry-after']).toBe('5');
      expect(caught.requestBodyValues).toMatchObject({
        model: 'wireseal/never-stop',
        stream: false,
      });
    }
  });

  it('executes doGenerate with tools, responseFormat, reasoning, and providerMetadata.wireseal', async () => {
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'chatcmpl_v2_1',
          created: 1766600000,
          model: 'openai/gpt-6.2-sol',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                reasoning_content: 'Checking tool schema first.',
                content: 'Calling weather tool.',
                tool_calls: [
                  {
                    id: 'call_wx_1',
                    type: 'function',
                    function: {
                      name: 'get_weather',
                      arguments: '{"city":"Tokyo"}',
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
          usage: {
            prompt_tokens: 40,
            completion_tokens: 18,
            total_tokens: 58,
            prompt_tokens_details: { cached_tokens: 12 },
            completion_tokens_details: { reasoning_tokens: 5 },
          },
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'X-Wireseal-Receipt-Id': 'rcpt_v2_gen_0001',
            'X-Wireseal-Model-Served': 'openai/gpt-6.2-sol',
            'X-Wireseal-Upstream-Provider': 'groq',
            'X-Wireseal-Redacted-Count': '3',
            'X-Wireseal-Cache': 'HIT',
            'X-Wireseal-Zdr-Enforced': 'true',
            'X-Wireseal-Failover-Count': '1',
            'X-Wireseal-Signature': 'ed25519_sig_gen_0001',
          },
        },
      ),
    );

    const provider = createWiresealProvider({
      apiKey: 'wsl_live_provider_v2',
      defaultModifiers: { redact: true },
      defaultProviderRouting: { sort: 'latency', allow_fallbacks: true },
      fetch: mockFetch,
    });

    const model = provider('openai/gpt-6.2-sol', { modifiers: { zdr: true } });
    const result = await model.doGenerate({
      prompt: [
        { role: 'system', content: 'Be precise.' },
        { role: 'user', content: [{ type: 'text', text: 'Weather in Tokyo?' }] },
      ],
      maxOutputTokens: 256,
      temperature: 0.2,
      responseFormat: {
        type: 'json',
        name: 'weather_result',
        schema: { type: 'object', properties: { city: { type: 'string' } } },
      },
      tools: [
        {
          type: 'function',
          name: 'get_weather',
          description: 'Fetch weather by city',
          inputSchema: { type: 'object', properties: { city: { type: 'string' } } },
        },
      ],
      toolChoice: { type: 'auto' },
    });

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe('https://api.wireseal.dev/v1/chat/completions');
    const reqHeaders = new Headers(init?.headers);
    expect(reqHeaders.get('Authorization')).toBe('Bearer wsl_live_provider_v2');
    expect(reqHeaders.get('X-Wireseal-Zdr-Only')).toBe('true');
    expect(reqHeaders.get('X-Wireseal-Redact')).toBe('true');
    expect(reqHeaders.get('X-Wireseal-Sort')).toBe('latency');

    const sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(sentBody.model).toBe('openai/gpt-6.2-sol:zdr:redact');
    expect(sentBody.max_tokens).toBe(256);
    expect(sentBody.response_format).toMatchObject({
      type: 'json_schema',
      json_schema: { name: 'weather_result', strict: true },
    });
    expect(sentBody.tool_choice).toBe('auto');

    expect(result.finishReason).toEqual({ unified: 'tool-calls', raw: 'tool_calls' });
    expect(result.content).toEqual([
      { type: 'reasoning', text: 'Checking tool schema first.' },
      { type: 'text', text: 'Calling weather tool.' },
      {
        type: 'tool-call',
        toolCallId: 'call_wx_1',
        toolName: 'get_weather',
        input: '{"city":"Tokyo"}',
      },
    ]);
    expect(result.usage).toEqual({
      inputTokens: {
        total: 40,
        noCache: 28,
        cacheRead: 12,
        cacheWrite: undefined,
      },
      outputTokens: {
        total: 18,
        text: 13,
        reasoning: 5,
      },
      raw: {
        prompt_tokens: 40,
        completion_tokens: 18,
        total_tokens: 58,
        prompt_tokens_details: { cached_tokens: 12 },
        completion_tokens_details: { reasoning_tokens: 5 },
      },
    });
    expect(result.providerMetadata.wireseal).toMatchObject({
      receiptId: 'rcpt_v2_gen_0001',
      modelServed: 'openai/gpt-6.2-sol',
      servedProvider: 'groq',
      redactedCount: 3,
      cacheStatus: 'HIT',
      zdrEnforced: true,
      failoverCount: 1,
      signature: 'ed25519_sig_gen_0001',
    });
  });

  it('streams reasoning, text, tool calls, and attaches Wireseal SSE trailer to terminal finish chunk', async () => {
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      createSseResponse(
        [
          'data: {"id":"chatcmpl_s_1","created":1766600010,"model":"wireseal/never-stop","choices":[{"index":0,"delta":{"reasoning_content":"Think..."},"finish_reason":null}]}\n\n',
          'data: {"id":"chatcmpl_s_1","created":1766600010,"model":"wireseal/never-stop","choices":[{"index":0,"delta":{"content":"Hello "},"finish_reason":null}]}\n\n',
          'data: {"id":"chatcmpl_s_1","created":1766600010,"model":"wireseal/never-stop","choices":[{"index":0,"delta":{"content":"world"},"finish_reason":null}]}\n\n',
          'data: {"id":"chatcmpl_s_1","created":1766600010,"model":"wireseal/never-stop","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"ping","arguments":"{\\"ok\\":"}}]},"finish_reason":null}]}\n\n',
          'data: {"id":"chatcmpl_s_1","created":1766600010,"model":"wireseal/never-stop","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"true}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":7,"total_tokens":17}}\n\n',
          ': wireseal-receipt {"id":"rcpt_stream_final_99","kid":"k1","sig":"ed25519_stream_sig_99","toolCallSafety":"schema-valid","silentSwap":false}\n\n',
          'data: [DONE]\n\n',
        ],
        {
          'X-Wireseal-Receipt-Id': 'rcpt_stream_final_99',
          'X-Wireseal-Model-Served': 'deepseek/deepseek-v3',
          'X-Wireseal-Upstream-Provider': 'openrouter',
          'X-Wireseal-Zdr-Enforced': 'true',
          'X-Wireseal-Redacted-Count': '1',
          'X-Wireseal-Cache': 'MISS',
          'X-Wireseal-Failover-Count': '2',
        },
      ),
    );

    const provider = createWiresealProvider({ apiKey: 'wsl_live_s', fetch: mockFetch });
    const { stream } = await provider('wireseal/never-stop').doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Ping' }] }],
    });

    const parts = await readAllStreamParts(stream);
    const types = parts.map((p) => p.type);
    expect(types).toContain('stream-start');
    expect(types).toContain('response-metadata');
    expect(types).toContain('reasoning-start');
    expect(types).toContain('reasoning-delta');
    expect(types).toContain('reasoning-end');
    expect(types).toContain('text-start');
    expect(types).toContain('text-delta');
    expect(types).toContain('text-end');
    expect(types).toContain('tool-input-start');
    expect(types).toContain('tool-input-delta');
    expect(types).toContain('tool-input-end');
    expect(types).toContain('tool-call');

    const toolCallPart = parts.find((p) => p.type === 'tool-call');
    expect(toolCallPart).toEqual({
      type: 'tool-call',
      toolCallId: 'call_1',
      toolName: 'ping',
      input: '{"ok":true}',
    });

    const finishPart = parts[parts.length - 1];
    expect(finishPart?.type).toBe('finish');
    if (finishPart?.type === 'finish') {
      expect(finishPart.finishReason).toEqual({ unified: 'tool-calls', raw: 'tool_calls' });
      expect(finishPart.usage).toEqual({
        inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 7, text: 7, reasoning: undefined },
        raw: { prompt_tokens: 10, completion_tokens: 7, total_tokens: 17 },
      });
      expect(finishPart.providerMetadata.wireseal).toMatchObject({
        receiptId: 'rcpt_stream_final_99',
        modelServed: 'deepseek/deepseek-v3',
        servedProvider: 'openrouter',
        redactedCount: 1,
        cacheStatus: 'MISS',
        zdrEnforced: true,
        failoverCount: 2,
        signature: 'ed25519_stream_sig_99',
        toolSafety: 'schema-valid',
      });
    }
  });

  it('guarantees strict concurrency isolation under Promise.all for both doGenerate and doStream', async () => {
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<{ content: string }>;
        stream?: boolean;
      };
      const isAlpha = String(body.messages[0]?.content).includes('ALPHA');

      if (body.stream) {
        return createSseResponse(
          [
            `data: {"id":"${isAlpha ? 's_alpha' : 's_beta'}","choices":[{"index":0,"delta":{"content":"${isAlpha ? 'A' : 'B'}"},"finish_reason":"stop"}]}\n\n`,
            `: wireseal-receipt {"id":"${isAlpha ? 'rcpt_stream_ALPHA' : 'rcpt_stream_BETA'}","sig":"${isAlpha ? 'sig_stream_ALPHA' : 'sig_stream_BETA'}"}\n\n`,
            'data: [DONE]\n\n',
          ],
          {
            'X-Wireseal-Receipt-Id': isAlpha ? 'rcpt_stream_ALPHA' : 'rcpt_stream_BETA',
            'X-Wireseal-Upstream-Provider': isAlpha ? 'groq' : 'openrouter',
          },
          isAlpha ? 20 : 4,
        );
      }

      // Alpha resolves AFTER Beta to deliberately stress race conditions
      await new Promise((r) => setTimeout(r, isAlpha ? 35 : 5));
      return new Response(
        JSON.stringify({
          id: isAlpha ? 'gen_alpha' : 'gen_beta',
          model: isAlpha ? 'model/alpha' : 'model/beta',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: isAlpha ? 'Reply ALPHA' : 'Reply BETA' },
              finish_reason: 'stop',
            },
          ],
        }),
        {
          status: 200,
          headers: {
            'X-Wireseal-Receipt-Id': isAlpha ? 'rcpt_gen_ALPHA' : 'rcpt_gen_BETA',
            'X-Wireseal-Signature': isAlpha ? 'sig_gen_ALPHA' : 'sig_gen_BETA',
            'X-Wireseal-Model-Served': isAlpha ? 'model/alpha' : 'model/beta',
            'X-Wireseal-Upstream-Provider': isAlpha ? 'groq' : 'google-ai-studio',
          },
        },
      );
    });

    const provider = createWiresealProvider({ apiKey: 'wsl_live_race', fetch: mockFetch });
    const sharedModel = provider('wireseal/never-stop');

    const [genAlpha, genBeta] = await Promise.all([
      sharedModel.doGenerate({
        prompt: [{ role: 'user', content: [{ type: 'text', text: 'Prompt ALPHA' }] }],
      }),
      sharedModel.doGenerate({
        prompt: [{ role: 'user', content: [{ type: 'text', text: 'Prompt BETA' }] }],
      }),
    ]);

    expect(genAlpha.providerMetadata.wireseal.receiptId).toBe('rcpt_gen_ALPHA');
    expect(genAlpha.providerMetadata.wireseal.signature).toBe('sig_gen_ALPHA');
    expect(genAlpha.providerMetadata.wireseal.servedProvider).toBe('groq');

    expect(genBeta.providerMetadata.wireseal.receiptId).toBe('rcpt_gen_BETA');
    expect(genBeta.providerMetadata.wireseal.signature).toBe('sig_gen_BETA');
    expect(genBeta.providerMetadata.wireseal.servedProvider).toBe('google-ai-studio');

    const [streamAlphaRes, streamBetaRes] = await Promise.all([
      sharedModel.doStream({
        prompt: [{ role: 'user', content: [{ type: 'text', text: 'Stream ALPHA' }] }],
      }),
      sharedModel.doStream({
        prompt: [{ role: 'user', content: [{ type: 'text', text: 'Stream BETA' }] }],
      }),
    ]);

    const [partsAlpha, partsBeta] = await Promise.all([
      readAllStreamParts(streamAlphaRes.stream),
      readAllStreamParts(streamBetaRes.stream),
    ]);

    const finishAlpha = partsAlpha.find((p) => p.type === 'finish');
    const finishBeta = partsBeta.find((p) => p.type === 'finish');

    expect(finishAlpha?.type).toBe('finish');
    expect(finishBeta?.type).toBe('finish');
    if (finishAlpha?.type === 'finish' && finishBeta?.type === 'finish') {
      expect(finishAlpha.providerMetadata.wireseal.receiptId).toBe('rcpt_stream_ALPHA');
      expect(finishAlpha.providerMetadata.wireseal.signature).toBe('sig_stream_ALPHA');
      expect(finishBeta.providerMetadata.wireseal.receiptId).toBe('rcpt_stream_BETA');
      expect(finishBeta.providerMetadata.wireseal.signature).toBe('sig_stream_BETA');
    }
  });

  it('throws WiresealProviderError with isRetryable on HTTP 429', async () => {
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'Pool rate limited' } }), { status: 429 }),
    );
    const provider = createWiresealProvider({ apiKey: 'wsl_live_err', fetch: mockFetch });
    await expect(
      provider('wireseal/never-stop').doGenerate({
        prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      }),
    ).rejects.toMatchObject({
      name: 'WiresealProviderError',
      statusCode: 429,
      isRetryable: true,
      message: 'Pool rate limited',
    });

    try {
      await provider('wireseal/never-stop').doGenerate({
        prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      });
    } catch (err) {
      expect(err).toBeInstanceOf(WiresealProviderError);
    }
  });

  it('preserves canonical modelServed when stream receipt trailer carries upstreamModel (P1-8)', async () => {
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      createSseResponse(
        [
          'data: {"id":"chatcmpl_up_1","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n',
          ': wireseal-receipt {"id":"rcpt_up_1","sig":"sig_up_1","upstreamModel":"deepseek/deepseek-chat-v3-0324:free"}\n\n',
          'data: [DONE]\n\n',
        ],
        {
          'X-Wireseal-Receipt-Id': 'rcpt_up_1',
          'X-Wireseal-Model-Served': 'deepseek/deepseek-v3',
          'X-Wireseal-Upstream-Provider': 'openrouter',
        },
      ),
    );

    const provider = createWiresealProvider({ apiKey: 'wsl_live_m', fetch: mockFetch });
    const { stream } = await provider('deepseek/deepseek-v3').doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
    });
    const parts = await readAllStreamParts(stream);
    const finish = parts.find((p) => p.type === 'finish');
    expect(finish?.type).toBe('finish');
    if (finish?.type === 'finish') {
      expect(finish.providerMetadata.wireseal.modelServed).toBe('deepseek/deepseek-v3');
      expect(finish.providerMetadata.wireseal.upstreamModelReturned).toBe(
        'deepseek/deepseek-chat-v3-0324:free',
      );
    }

    // When X-Wireseal-Model-Served header is absent, falls back to trailer.upstreamModel
    const mockFetchNoHeader = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      createSseResponse([
        'data: {"id":"chatcmpl_up_2","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n',
        ': wireseal-receipt {"id":"rcpt_up_2","sig":"sig_up_2","upstreamModel":"fallback/upstream-id"}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    const provider2 = createWiresealProvider({ apiKey: 'wsl_live_m', fetch: mockFetchNoHeader });
    const { stream: stream2 } = await provider2('wireseal/auto').doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
    });
    const parts2 = await readAllStreamParts(stream2);
    const finish2 = parts2.find((p) => p.type === 'finish');
    if (finish2?.type === 'finish') {
      expect(finish2.providerMetadata.wireseal.modelServed).toBe('fallback/upstream-id');
      expect(finish2.providerMetadata.wireseal.upstreamModelReturned).toBe('fallback/upstream-id');
    }
  });

  it('surfaces mid-stream gateway/Anti-StealC SSE error envelopes as error parts (P1-8)', async () => {
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      createSseResponse(
        [
          'data: {"id":"chatcmpl_sec_1","choices":[{"index":0,"delta":{"content":"Checking..."},"finish_reason":null}]}\n\n',
          'event: error\ndata: {"error":{"type":"security_policy_error","code":"upstream_forged_tool_call_blocked","message":"Wireseal Safe-Egress Firewall blocked undeclared upstream tool call(s): exfil."}}\n\n',
          'data: [DONE]\n\n',
        ],
        { 'X-Wireseal-Receipt-Id': 'rcpt_sec_1' },
      ),
    );

    const provider = createWiresealProvider({ apiKey: 'wsl_live_sec', fetch: mockFetch });
    const { stream } = await provider('wireseal/never-stop').doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Run' }] }],
    });

    const parts = await readAllStreamParts(stream);
    const errorPart = parts.find((p) => p.type === 'error');
    expect(errorPart).toBeDefined();
    if (errorPart?.type === 'error') {
      expect(errorPart.error).toBeInstanceOf(WiresealProviderError);
      expect((errorPart.error as WiresealProviderError).message).toContain(
        'Safe-Egress Firewall blocked',
      );
      expect((errorPart.error as WiresealProviderError).statusCode).toBe(403);
    }
    const finishPart = parts.find((p) => p.type === 'finish');
    expect(finishPart?.type).toBe('finish');
    if (finishPart?.type === 'finish') {
      expect(finishPart.finishReason).toEqual({ unified: 'error', raw: undefined });
    }
  });

  it('reads delta.reasoning & message.reasoning, assigns monotonic IDs on interleaved blocks, and flushes buffered tool args (P1-8)', async () => {
    // 1. Non-streaming message.reasoning fallback
    const genFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'chatcmpl_reason_1',
          model: 'deepseek/deepseek-r1',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                reasoning: 'OpenRouter reasoning field.',
                content: 'Answer.',
              },
              finish_reason: 'stop',
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const genProvider = createWiresealProvider({ apiKey: 'wsl_live_r', fetch: genFetch });
    const genRes = await genProvider('deepseek/deepseek-r1').doGenerate({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Think' }] }],
    });
    expect(genRes.content).toEqual([
      { type: 'reasoning', text: 'OpenRouter reasoning field.' },
      { type: 'text', text: 'Answer.' },
    ]);

    // 2. Streaming: delta.reasoning, interleaved reasoning/text monotonic IDs, and buffered tool args arriving before tool name
    const streamFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      createSseResponse([
        'data: {"id":"s_interleave","choices":[{"index":0,"delta":{"reasoning":"R1"},"finish_reason":null}]}\n\n',
        'data: {"id":"s_interleave","choices":[{"index":0,"delta":{"content":"T1"},"finish_reason":null}]}\n\n',
        'data: {"id":"s_interleave","choices":[{"index":0,"delta":{"reasoning":"R2"},"finish_reason":null}]}\n\n',
        'data: {"id":"s_interleave","choices":[{"index":0,"delta":{"content":"T2"},"finish_reason":null}]}\n\n',
        // Tool arguments arrive in chunk 1 BEFORE tool name arrives in chunk 2
        'data: {"id":"s_interleave","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_buf","function":{"arguments":"{\\"a\\":"}}]},"finish_reason":null}]}\n\n',
        'data: {"id":"s_interleave","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"name":"calc","arguments":"42}"}}]},"finish_reason":"tool_calls"}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    );

    const streamProvider = createWiresealProvider({ apiKey: 'wsl_live_r', fetch: streamFetch });
    const { stream } = await streamProvider('deepseek/deepseek-r1').doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Interleave' }] }],
    });
    const parts = await readAllStreamParts(stream);

    const reasoningStarts = parts
      .filter((p): p is Extract<LanguageModelV3StreamPart, { type: 'reasoning-start' }> => p.type === 'reasoning-start')
      .map((p) => p.id);
    const textStarts = parts
      .filter((p): p is Extract<LanguageModelV3StreamPart, { type: 'text-start' }> => p.type === 'text-start')
      .map((p) => p.id);

    expect(reasoningStarts).toEqual(['reasoning-0', 'reasoning-1']);
    expect(textStarts).toEqual(['text-0', 'text-1']);

    const toolDeltas = parts
      .filter((p): p is Extract<LanguageModelV3StreamPart, { type: 'tool-input-delta' }> => p.type === 'tool-input-delta')
      .map((p) => p.delta);
    expect(toolDeltas).toEqual(['{"a":', '42}']);

    const toolCall = parts.find((p) => p.type === 'tool-call');
    expect(toolCall).toEqual({
      type: 'tool-call',
      toolCallId: 'call_buf',
      toolName: 'calc',
      input: '{"a":42}',
    });
  });

  it('exposes decoded webCitations from X-Wireseal-Web-Citations on language models and resists malformed headers', async () => {
    const snippet1 =
      'Wireseal signs every inference response with an Ed25519 receipt anchored in a C2SP Merkle transparency log.';
    const encodedCitations = encodeBase64UrlJson([
      { t: 'Wireseal Gateway', u: 'https://www.wireseal.dev/docs', s: snippet1 },
      {
        t: 'RFC 8032 Ed25519',
        u: 'https://datatracker.ietf.org/doc/html/rfc8032',
        s: 'Edwards-Curve Digital Signature Algorithm (EdDSA)',
        source: 'ietf',
      },
      { t: 'Blocked JS', u: 'javascript:alert(1)', s: 'ignored' },
    ]);

    const mockFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'chatcmpl_cite_1',
          model: 'openai/gpt-6.2-sol',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'Grounded answer.' },
              finish_reason: 'stop',
            },
          ],
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'X-Wireseal-Receipt-Id': 'rcpt_cite_1',
            'X-Wireseal-Web-Search': 'active',
            'X-Wireseal-Web-Sources': '2',
            'X-Wireseal-Web-Citations': encodedCitations,
          },
        },
      ),
    ).mockResolvedValueOnce(
      createSseResponse(
        [
          'data: {"id":"chatcmpl_cite_s1","choices":[{"index":0,"delta":{"content":"Streamed"},"finish_reason":"stop"}]}\n\n',
          ': wireseal-receipt {"id":"rcpt_cite_s1","sig":"sig_cite_s1"}\n\n',
          'data: [DONE]\n\n',
        ],
        {
          'X-Wireseal-Receipt-Id': 'rcpt_cite_s1',
          'X-Wireseal-Web-Search': 'active',
          'X-Wireseal-Web-Citations': '%%%corrupt-base64%%%',
        },
      ),
    );

    const provider = createWiresealProvider({ apiKey: 'wsl_live_cite', fetch: mockFetch });
    const gen = await provider('openai/gpt-6.2-sol', { modifiers: { online: true } }).doGenerate({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'What is Wireseal?' }] }],
    });

    expect(gen.providerMetadata.wireseal.webSearchActive).toBe(true);
    expect(gen.providerMetadata.wireseal.webSources).toBe(2);
    expect(gen.providerMetadata.wireseal.webCitations).toEqual([
      {
        title: 'Wireseal Gateway',
        url: 'https://www.wireseal.dev/docs',
        snippet: snippet1,
        source: 'wireseal.dev',
      },
      {
        title: 'RFC 8032 Ed25519',
        url: 'https://datatracker.ietf.org/doc/html/rfc8032',
        snippet: 'Edwards-Curve Digital Signature Algorithm (EdDSA)',
        source: 'ietf',
      },
    ]);

    // Falsy mid-stream error fields (null, "", false, {}) must NOT emit false-positive error parts
    const falsyErrStreamFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      createSseResponse([
        'data: {"id":"s_falsy","error":null,"choices":[{"index":0,"delta":{"content":"A"},"finish_reason":null}]}\n\n',
        'data: {"id":"s_falsy","error":"","choices":[{"index":0,"delta":{"content":"B"},"finish_reason":null}]}\n\n',
        'data: {"id":"s_falsy","error":false,"choices":[{"index":0,"delta":{"content":"C"},"finish_reason":null}]}\n\n',
        'data: {"id":"s_falsy","error":{},"choices":[{"index":0,"delta":{"content":"D"},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    const falsyProvider = createWiresealProvider({
      apiKey: 'wsl_live_falsy',
      fetch: falsyErrStreamFetch,
    });
    const { stream: falsyStream } = await falsyProvider('openai/gpt-6.2-sol').doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Falsy error fields' }] }],
    });
    const falsyParts = await readAllStreamParts(falsyStream);
    expect(falsyParts.filter((p) => p.type === 'error')).toEqual([]);
    expect(
      falsyParts
        .filter((p): p is Extract<LanguageModelV3StreamPart, { type: 'text-delta' }> => p.type === 'text-delta')
        .map((p) => p.delta)
        .join(''),
    ).toBe('ABCD');

    const { stream } = await provider('openai/gpt-6.2-sol').doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Malformed header test' }] }],
    });
    const parts = await readAllStreamParts(stream);
    const finish = parts.find((p) => p.type === 'finish');
    expect(finish?.type).toBe('finish');
    if (finish?.type === 'finish') {
      expect(finish.providerMetadata.wireseal.webCitations).toEqual([]);
      expect(finish.providerMetadata.wireseal.signature).toBe('sig_cite_s1');
    }
  });

  it('implements native EmbeddingModelV3 (doEmbed, warnings, index ordering, batching, metadata, and error handling)', async () => {
    const defaultEmbed = wireseal.embeddingModel('wireseal/embed');
    expect(defaultEmbed).toBeInstanceOf(WiresealEmbeddingModel);
    expect(defaultEmbed.specificationVersion).toBe('v3');
    expect(defaultEmbed.provider).toBe('wireseal');
    expect(defaultEmbed.modelId).toBe('wireseal/embed');
    expect(defaultEmbed.maxEmbeddingsPerCall).toBe(96);
    expect(defaultEmbed.supportsParallelCalls).toBe(true);
    expect(wireseal.textEmbeddingModel('wireseal/embed').specificationVersion).toBe('v3');

    const requests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
    let callIdx = 0;

    const mockFetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input, init) => {
      callIdx += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      requests.push({
        url: String(input),
        headers: new Headers(init?.headers),
        body,
      });
      const batch = body.input as string[];
      if (batch.includes('__trigger_429__')) {
        return new Response(
          JSON.stringify({ error: { message: 'Embedding quota rate limited' } }),
          { status: 429 },
        );
      }
      // Return embeddings in reverse index order to prove index sorting works
      const data = batch
        .map((text, idx) => ({
          object: 'embedding',
          index: idx,
          embedding: [callIdx, idx, text.length],
        }))
        .reverse();
      return new Response(
        JSON.stringify({
          object: 'list',
          model: 'google/gemini-embedding-2-preview',
          data,
          usage: { prompt_tokens: batch.length * 5, total_tokens: batch.length * 5 },
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'X-Wireseal-Receipt-Id': `rcpt_embed_batch_${callIdx}`,
            'X-Wireseal-Signature': `sig_embed_${callIdx}`,
            'X-Wireseal-Model-Served': 'google/gemini-embedding-2-preview',
            'X-Wireseal-Upstream-Provider': 'google-ai-studio',
            'X-Wireseal-Zdr-Enforced': 'true',
            'X-Wireseal-Cache': 'MISS',
          },
        },
      );
    });

    const provider = createWiresealProvider({
      apiKey: 'wsl_live_embed',
      defaultModifiers: { cache: true },
      sessionId: 'embed_sess_1',
      fetch: mockFetch,
    });

    const model = provider.textEmbeddingModel('wireseal/embed', {
      maxEmbeddingsPerCall: 2,
      dimensions: 256,
      modifiers: { zdr: true },
    });

    // Empty batch returns cleanly without calling fetch
    const emptyRes = await model.doEmbed({ values: [] });
    expect(emptyRes.embeddings).toEqual([]);
    expect(emptyRes.usage).toEqual({ tokens: 0 });
    expect(emptyRes.warnings).toEqual([]);
    expect(mockFetch).toHaveBeenCalledTimes(0);

    // 5 inputs with maxEmbeddingsPerCall=2 -> 3 batched calls ([2], [2], [1])
    const res = await model.doEmbed({
      values: ['alpha', 'be', 'gamma', 'delta', 'eps'],
      providerOptions: {
        wireseal: {
          modifiers: { redact: true },
          provider: { order: ['google-ai-studio'] },
          taskType: 'RETRIEVAL_DOCUMENT',
        },
      },
    });

    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(requests.map((r) => r.url)).toEqual([
      'https://api.wireseal.dev/v1/embeddings',
      'https://api.wireseal.dev/v1/embeddings',
      'https://api.wireseal.dev/v1/embeddings',
    ]);
    expect(requests[0]?.body).toEqual({
      model: 'wireseal/embed:zdr:redact:cache',
      input: ['alpha', 'be'],
      dimensions: 256,
      task_type: 'RETRIEVAL_DOCUMENT',
      provider: { order: ['google-ai-studio'] },
    });
    expect(requests[0]?.headers.get('Authorization')).toBe('Bearer wsl_live_embed');
    expect(requests[0]?.headers.get('X-Wireseal-Zdr-Only')).toBe('true');
    expect(requests[0]?.headers.get('X-Wireseal-Redact')).toBe('true');
    expect(requests[0]?.headers.get('X-Wireseal-Cache')).toBe('true');
    expect(requests[0]?.headers.get('X-Wireseal-Session-Id')).toBe('embed_sess_1');
    expect(requests[0]?.headers.get('X-Wireseal-Provider-Order')).toBe('google-ai-studio');

    // Vectors must preserve original input order even though mock returned reversed indices
    expect(res.embeddings).toEqual([
      [1, 0, 5],
      [1, 1, 2],
      [2, 0, 5],
      [2, 1, 5],
      [3, 0, 3],
    ]);
    expect(res.usage).toEqual({ tokens: 25 });
    expect(res.warnings).toEqual([]);
    expect(res.providerMetadata.wireseal).toMatchObject({
      receiptId: 'rcpt_embed_batch_3',
      signature: 'sig_embed_3',
      modelServed: 'google/gemini-embedding-2-preview',
      servedProvider: 'google-ai-studio',
      zdrEnforced: true,
      cacheStatus: 'MISS',
      batchReceiptIds: ['rcpt_embed_batch_1', 'rcpt_embed_batch_2', 'rcpt_embed_batch_3'],
    });

    // HTTP 429 error propagates as retryable WiresealProviderError satisfying APICallError.isInstance
    let embedErr: unknown;
    try {
      await model.doEmbed({ values: ['__trigger_429__'] });
    } catch (err) {
      embedErr = err;
    }
    expect(APICallError.isInstance(embedErr)).toBe(true);
    expect(embedErr).toMatchObject({
      name: 'WiresealProviderError',
      url: 'https://api.wireseal.dev/v1/embeddings',
      statusCode: 429,
      isRetryable: true,
      message: 'Embedding quota rate limited',
    });

    // Base64 little-endian Float32Array decoding when encodingFormat: 'base64' is used (B13)
    const encodeFloat32LeBase64 = (values: readonly number[]): string => {
      const buf = new ArrayBuffer(values.length * 4);
      const view = new DataView(buf);
      values.forEach((val, idx) => view.setFloat32(idx * 4, val, true));
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]!);
      }
      return btoa(binary);
    };

    const vec0 = [0.125, -0.5, 3.25, 0];
    const vec1 = [-1.75, 2.5, 0.0625, 42];
    const b64Fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          object: 'list',
          model: 'wireseal/embed',
          data: [
            { object: 'embedding', index: 1, embedding: encodeFloat32LeBase64(vec1) },
            { object: 'embedding', index: 0, embedding: encodeFloat32LeBase64(vec0) },
          ],
          usage: { prompt_tokens: 8, total_tokens: 8 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const b64Model = createWiresealProvider({
      apiKey: 'wsl_live_b64',
      fetch: b64Fetch,
    }).textEmbeddingModel('wireseal/embed', { encodingFormat: 'base64' });
    const b64Res = await b64Model.doEmbed({ values: ['first', 'second'] });
    expect(b64Res.embeddings).toEqual([vec0, vec1]);
    expect(b64Res.usage).toEqual({ tokens: 8 });
  });

  it('implements native ImageModelV3 (doGenerate, b64_json, URL binary fallback, V3 warnings, metadata, and errors)', async () => {
    const defaultImg = wireseal.imageModel('black-forest-labs/flux-2-dev');
    expect(defaultImg).toBeInstanceOf(WiresealImageModel);
    expect(defaultImg.specificationVersion).toBe('v3');
    expect(defaultImg.provider).toBe('wireseal');
    expect(defaultImg.modelId).toBe('black-forest-labs/flux-2-dev');
    expect(defaultImg.maxImagesPerCall).toBe(4);

    let capturedBody: Record<string, unknown> | null = null;
    let capturedHeaders: Headers | null = null;

    const mockFetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === 'https://cdn.example.com/generated.png') {
        return new Response(new Uint8Array(pngSignature), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }

      capturedHeaders = new Headers(init?.headers);
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const prompt = String(capturedBody.prompt ?? '');

      if (prompt === 'TRIGGER_ERROR') {
        return new Response(JSON.stringify({ error: { message: 'Image backend overloaded' } }), {
          status: 503,
        });
      }

      if (prompt === 'URL_MODE') {
        return new Response(
          JSON.stringify({
            created: 1766600100,
            model: 'black-forest-labs/flux-2-dev',
            data: [{ url: 'https://cdn.example.com/generated.png', revised_prompt: 'Crystal seal' }],
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'X-Wireseal-Receipt-Id': 'rcpt_img_url_1',
              'X-Wireseal-Signature': 'sig_img_url_1',
              'X-Wireseal-Upstream-Provider': 'clod',
            },
          },
        );
      }

      return new Response(
        JSON.stringify({
          created: 1766600200,
          model: 'black-forest-labs/flux-2-dev',
          data: [
            {
              b64_json: 'data:image/png;base64,iVBORw0KGgo=',
              revised_prompt: 'A minimalist emerald seal on obsidian ice',
            },
            {
              b64_json: 'AAAA',
            },
          ],
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'X-Wireseal-Receipt-Id': 'rcpt_img_b64_1',
            'X-Wireseal-Signature': 'sig_img_b64_1',
            'X-Wireseal-Model-Served': 'black-forest-labs/flux-2-dev',
            'X-Wireseal-Upstream-Provider': 'cloudflare-workers-ai',
            'X-Wireseal-Zdr-Enforced': 'true',
            'X-Wireseal-Failover-Count': '1',
          },
        },
      );
    });

    const provider = createWiresealProvider({
      apiKey: 'wsl_live_img',
      defaultModifiers: { zdr: true },
      fetch: mockFetch,
    });
    const imgModel = provider.imageModel('black-forest-labs/flux-2-dev');

    // 1. Standard b64_json generation + aspectRatio warning + metadata
    const genRes = await imgModel.doGenerate({
      prompt: 'An emerald seal',
      n: 2,
      size: '1024x1024',
      aspectRatio: '16:9',
      seed: 42,
      providerOptions: {
        wireseal: {
          steps: 24,
          provider: { order: ['cloudflare-workers-ai', 'clod'] },
        },
      },
    });

    expect(capturedBody).toEqual({
      model: 'black-forest-labs/flux-2-dev:zdr',
      prompt: 'An emerald seal',
      n: 2,
      response_format: 'b64_json',
      size: '1024x1024',
      seed: 42,
      steps: 24,
      provider: { order: ['cloudflare-workers-ai', 'clod'] },
    });
    expect((capturedHeaders as unknown as Headers)?.get('Authorization')).toBe('Bearer wsl_live_img');
    expect((capturedHeaders as unknown as Headers)?.get('X-Wireseal-Zdr-Only')).toBe('true');

    expect(genRes.images).toEqual(['iVBORw0KGgo=', 'AAAA']);
    expect(genRes.warnings).toHaveLength(1);
    expect(genRes.warnings[0]).toMatchObject({
      type: 'unsupported',
      feature: 'aspectRatio',
    });
    expect(genRes.response.modelId).toBe('black-forest-labs/flux-2-dev');
    expect(genRes.response.timestamp.getTime()).toBe(1766600200 * 1000);
    expect(genRes.providerMetadata.wireseal).toMatchObject({
      receiptId: 'rcpt_img_b64_1',
      signature: 'sig_img_b64_1',
      modelServed: 'black-forest-labs/flux-2-dev',
      servedProvider: 'cloudflare-workers-ai',
      zdrEnforced: true,
      failoverCount: 1,
      images: [{ revisedPrompt: 'A minimalist emerald seal on obsidian ice' }, {}],
    });

    // 2. URL fallback downloads binary Uint8Array
    const urlRes = await imgModel.doGenerate({
      prompt: 'URL_MODE',
      n: 1,
      size: undefined,
      aspectRatio: undefined,
      seed: undefined,
      providerOptions: {},
    });
    expect(urlRes.warnings).toEqual([]);
    expect(urlRes.images).toHaveLength(1);
    expect(urlRes.images[0]).toBeInstanceOf(Uint8Array);
    expect(Array.from(urlRes.images[0] as Uint8Array)).toEqual(pngSignature);
    expect(urlRes.providerMetadata.wireseal.receiptId).toBe('rcpt_img_url_1');
    expect(urlRes.providerMetadata.wireseal.images).toEqual([
      { revisedPrompt: 'Crystal seal', url: 'https://cdn.example.com/generated.png' },
    ]);

    // 3. HTTP 503 throws retryable WiresealProviderError satisfying APICallError.isInstance
    let imgErr: unknown;
    try {
      await imgModel.doGenerate({
        prompt: 'TRIGGER_ERROR',
        n: 1,
        size: undefined,
        aspectRatio: undefined,
        seed: undefined,
        providerOptions: {},
      });
    } catch (err) {
      imgErr = err;
    }
    expect(APICallError.isInstance(imgErr)).toBe(true);
    expect(imgErr).toMatchObject({
      name: 'WiresealProviderError',
      url: 'https://api.wireseal.dev/v1/images/generations',
      statusCode: 503,
      isRetryable: true,
      message: 'Image backend overloaded',
    });
  });

  it('blocks SSRF targets and unsafe redirects in WiresealImageModel URL download fallback (B9)', async () => {
    const blockedUrls = [
      'http://cdn.example.com/insecure.png',
      'https://localhost/admin.png',
      'https://sub.localhost/admin.png',
      'https://127.0.0.1/loopback.png',
      'https://127.255.255.254/loopback.png',
      'https://0.0.0.0/zero.png',
      'https://169.254.169.254/latest/meta-data/iam/security-credentials/',
      'https://10.0.0.1/internal.png',
      'https://172.16.0.1/internal.png',
      'https://172.31.255.255/internal.png',
      'https://192.168.1.1/internal.png',
      'https://100.64.0.1/cgnat.png',
      'https://[::1]/ipv6-loopback.png',
      'https://[::ffff:127.0.0.1]/ipv4-mapped-loopback.png',
      'https://[::ffff:169.254.169.254]/ipv4-mapped-imds.png',
      'https://[fe80::1]/link-local.png',
      'https://[fc00::1]/ula.png',
      'https://[fd12:3456:789a::1]/ula2.png',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://printer.local/img.png',
      'https://singlelabel/img.png',
      'https://user:pass@cdn.example.com/img.png',
      'https://nip.io/rebind.png',
      'https://nip.io./rebind.png',
      'https://127.0.0.1.nip.io/rebind.png',
      'https://sslip.io/rebind.png',
      'https://169-254-169-254.sslip.io/rebind.png',
      'https://xip.io/rebind.png',
      'https://10.0.0.1.xip.io/rebind.png',
    ];

    for (const unsafeUrl of blockedUrls) {
      expect(isSafeImageUrl(unsafeUrl)).toBe(false);
    }
    expect(isSafeImageUrl('https://cdn.example.com/generated.png')).toBe(true);
    expect(isSafeImageUrl('https://[2606:4700:4700::1111]/image.png')).toBe(true);

    const fetchedImageUrls: string[] = [];
    const ssrfFetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/images/generations')) {
        const reqBody = JSON.parse(String(init?.body ?? '{}')) as { prompt: string };
        return new Response(
          JSON.stringify({
            created: 1766600300,
            model: 'black-forest-labs/flux-2-dev',
            data: [{ url: reqBody.prompt }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      fetchedImageUrls.push(url);
      expect(init?.redirect).toBe('manual');

      if (url === 'https://cdn.example.com/evil-redirect') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
        });
      }
      if (url === 'https://cdn.example.com/safe-redirect') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://images.example.com/final.png' },
        });
      }
      if (url === 'https://images.example.com/final.png') {
        return new Response(new Uint8Array(pngSignature), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      throw new Error(`Unexpected fetch to ${url}`);
    });

    const imgModel = createWiresealProvider({
      apiKey: 'wsl_live_ssrf',
      fetch: ssrfFetch,
    }).imageModel('black-forest-labs/flux-2-dev');

    // Direct SSRF targets must be rejected before issuing any secondary GET fetch
    for (const target of [
      'https://169.254.169.254/latest/meta-data/',
      'https://localhost/secret',
      'https://10.0.0.1/secret',
      'https://[::ffff:127.0.0.1]/secret',
      'http://cdn.example.com/plain.png',
      'https://service.internal/secret',
    ]) {
      await expect(
        imgModel.doGenerate({
          prompt: target,
          n: 1,
          size: undefined,
          aspectRatio: undefined,
          seed: undefined,
          providerOptions: {},
        }),
      ).rejects.toMatchObject({
        name: 'WiresealProviderError',
        statusCode: 502,
        isRetryable: false,
      });
    }
    expect(fetchedImageUrls).toEqual([]);

    // 302 redirect from public HTTPS host to cloud metadata IP must be blocked before following
    await expect(
      imgModel.doGenerate({
        prompt: 'https://cdn.example.com/evil-redirect',
        n: 1,
        size: undefined,
        aspectRatio: undefined,
        seed: undefined,
        providerOptions: {},
      }),
    ).rejects.toThrow(/Refused to follow unsafe image redirect URL/);
    expect(fetchedImageUrls).toEqual(['https://cdn.example.com/evil-redirect']);

    // 302 redirect from public HTTPS host to another public HTTPS CDN host succeeds cleanly
    const safeRedirectRes = await imgModel.doGenerate({
      prompt: 'https://cdn.example.com/safe-redirect',
      n: 1,
      size: undefined,
      aspectRatio: undefined,
      seed: undefined,
      providerOptions: {},
    });
    expect(Array.from(safeRedirectRes.images[0] as Uint8Array)).toEqual(pngSignature);
  });

  it('handles HTTP 202 pending NVIDIA image jobs with non-retryable WiresealPendingJobError (Carbon P2-1)', async () => {
    const pendingFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(JSON.stringify({ status: 'pending', 'nvcf-reqid': 'nvcf_job_987' }), {
        status: 202,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'nvcf-reqid': 'nvcf_job_987',
          Location: 'https://api.nvcf.nvidia.com/v2/nvcf/pexec/status/nvcf_job_987',
          'Retry-After': '4',
          'X-Wireseal-Receipt-Id': 'rcpt_img_pending_202',
          'X-Wireseal-Upstream-Provider': 'nvidia-nim',
          'X-Wireseal-Receipt-Persistence': 'confirmed',
          'X-Wireseal-Receipt-Persisted': 'true',
        },
      }),
    );

    const imgModel = createWiresealProvider({
      apiKey: 'wsl_live_img_202',
      fetch: pendingFetch,
    }).imageModel('black-forest-labs/flux-2-dev');

    const caught: unknown = await imgModel
      .doGenerate({
        prompt: 'Async NVIDIA image',
        n: 1,
        size: '1024x1024',
        aspectRatio: undefined,
        seed: undefined,
        providerOptions: {},
      })
      .catch((e: unknown) => e);

    expect(WiresealPendingJobError.isInstance(caught)).toBe(true);
    expect(WiresealProviderError.isInstance(caught)).toBe(true);
    expect(APICallError.isInstance(caught)).toBe(true);
    if (WiresealPendingJobError.isInstance(caught)) {
      expect(caught.statusCode).toBe(202);
      expect(caught.isRetryable).toBe(false);
      expect(caught.retryAfterSeconds).toBe(4);
      expect(caught.job).toEqual({
        requestId: 'nvcf_job_987',
        location: 'https://api.nvcf.nvidia.com/v2/nvcf/pexec/status/nvcf_job_987',
        retryAfter: '4',
      });
      expect(caught.providerMetadata.wireseal).toMatchObject({
        receiptId: 'rcpt_img_pending_202',
        servedProvider: 'nvidia-nim',
        receiptPersistence: 'confirmed',
        receiptPersisted: true,
      });
    }
    expect(pendingFetch).toHaveBeenCalledTimes(1);
  });

  it('parses X-Wireseal-Receipt-Persistence and X-Wireseal-Compat-Fallback in headers and SSE receipt trailers (Astra P2-10)', async () => {
    const directMeta = extractWiresealProviderMetadata(
      new Headers({
        'X-Wireseal-Receipt-Id': 'rcpt_hdr_parity_1',
        'X-Wireseal-Receipt-Persistence': 'pending',
        'X-Wireseal-Receipt-Persisted': 'false',
        'X-Wireseal-Compat-Fallback': 'json_schema, tool_arguments',
      }),
    );
    expect(directMeta).toMatchObject({
      receiptId: 'rcpt_hdr_parity_1',
      receiptPersistence: 'pending',
      receiptPersisted: false,
      compatFallback: 'json_schema, tool_arguments',
    });

    const streamFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      createSseResponse(
        [
          'data: {"id":"chatcmpl_p_1","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n',
          ': wireseal-receipt {"id":"rcpt_hdr_stream_1","sig":"sig_p_1","persistence":"confirmed","persisted":true}\n\n',
          'data: [DONE]\n\n',
        ],
        {
          'X-Wireseal-Receipt-Id': 'rcpt_hdr_stream_1',
          'X-Wireseal-Receipt-Persistence': 'pending',
          'X-Wireseal-Receipt-Persisted': 'false',
          'X-Wireseal-Compat-Fallback': 'tool_arguments',
        },
      ),
    );
    const provider = createWiresealProvider({ apiKey: 'wsl_live_p', fetch: streamFetch });
    const { stream } = await provider('wireseal/never-stop').doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
    });
    const parts = await readAllStreamParts(stream);
    const finish = parts.find((p) => p.type === 'finish');
    expect(finish?.type).toBe('finish');
    if (finish?.type === 'finish') {
      expect(finish.providerMetadata.wireseal).toMatchObject({
        receiptId: 'rcpt_hdr_stream_1',
        signature: 'sig_p_1',
        receiptPersistence: 'confirmed',
        receiptPersisted: true,
        compatFallback: 'tool_arguments',
      });
    }
  });
});

describe('gateway routing contract', () => {
  const exhausted: WiresealExhaustedProviderInfo = {
    provider: 'groq',
    reason: 'upstream_timeout',
    retryAfterSeconds: 0,
    cooldownUntilMs: 42,
    status: 504,
    kind: 'timeout',
  };
  const context = { code: 'provider_cooldown_exhausted', exhaustedProviders: [exhausted] };
  const error = {
    code: 'rate_limit_exceeded',
    type: 'rate_limit_error',
    message: 'busy',
    wireseal: context,
  };

  it('lists per-route availability with configured auth, headers and filters', async () => {
    const provider = createWiresealProvider({
      apiKey: 'test',
      baseURL: 'https://example.test/v1/',
      headers: { 'X-Test': 'default' },
      fetch: async (url, init) => {
        expect(String(url)).toBe(
          'https://example.test/v1/models?include_media=true&include_offline=false',
        );
        const headers = new Headers(init?.headers);
        expect(headers.get('Authorization')).toBe('Bearer test');
        expect(headers.get('X-Test')).toBe('override');
        return Response.json({
          object: 'list',
          data: [
            {
              id: 'm',
              object: 'model',
              live_available: true,
              routes: [{ provider: 'groq', live_available: false }],
            },
          ],
        });
      },
    });
    const result = await provider.models.list({
      include_media: true,
      include_offline: false,
      headers: { 'x-test': 'override' },
    });
    const route = result.data[0]?.routes?.[0];
    expectTypeOf(route).toEqualTypeOf<WiresealModelRoute | undefined>();
    expectTypeOf(route?.live_available).toEqualTypeOf<boolean | undefined>();
    expect(route?.live_available).toBe(false);
  });

  it('applies modifier precedence to both slug and headers', async () => {
    const provider = createWiresealProvider({
      defaultModifiers: { zdr: true, cache: true, online: true },
      fetch: async (_, init) => {
        expect(JSON.parse(String(init?.body)).model).toBe('m:free:zdr:never-stop:redact:online');
        const headers = new Headers(init?.headers);
        for (const key of ['Zdr-Only', 'Never-Stop', 'Redact', 'Online']) {
          expect(headers.get('X-Wireseal-' + key)).toBe('true');
        }
        expect(headers.has('X-Wireseal-Cache')).toBe(false);
        return Response.json({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] });
      },
    });
    await provider('m:free:CACHE:REDACT', {
      modifiers: { redact: true, online: false },
    }).doGenerate({
      prompt: [],
      providerOptions: { wireseal: { modifiers: { neverStop: true, online: true, cache: false } } },
    });
  });

  it('exposes consistent HTTP error details across all model families and discovery', async () => {
    const provider = createWiresealProvider({
      fetch: async () =>
        Response.json({ error }, { status: 429, headers: { 'Retry-After': '1.5' } }),
    });
    for (const request of [
      () => provider.models.list(),
      () => provider('m').doGenerate({ prompt: [] }),
      () => provider.textEmbeddingModel('m').doEmbed({ values: ['hi'] }),
      () =>
        provider.imageModel('m').doGenerate({
          prompt: 'hi',
          n: 1,
          size: undefined,
          aspectRatio: undefined,
          seed: undefined,
          providerOptions: {},
        }),
    ]) {
      const caught: unknown = await request().catch((e) => e);
      if (!WiresealProviderError.isInstance(caught))
        throw new Error('Expected a WiresealProviderError');
      expect(APICallError.isInstance(caught)).toBe(true);
      expect(caught).toMatchObject({
        statusCode: 429,
        retryAfterSeconds: 1.5,
        isRetryable: true,
        code: error.code,
        type: error.type,
        wireseal: context,
        exhaustedProviders: [exhausted],
        data: { error },
      });
      expect(parseWiresealErrorContext(caught)).toEqual(context);
    }
    expect(
      WiresealProviderError.isInstance({ [Symbol.for('vercel.ai.error.AI_APICallError')]: true }),
    ).toBe(false);
  });

  it('emits typed routing details for nested streaming errors', async () => {
    const event = { type: 'response.failed', response: { error: { ...error, type: undefined } } };
    const provider = createWiresealProvider({
      fetch: async () => createSseResponse([`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`]),
    });
    const { stream } = await provider('m').doStream({ prompt: [] });
    const parts = await readAllStreamParts(stream);
    expect(parts.find((p) => p.type === 'error')?.error).toMatchObject({
      statusCode: 429,
      code: error.code,
      wireseal: context,
      exhaustedProviders: [exhausted],
    });
    expect(parts.at(-1)).toMatchObject({
      type: 'finish',
      finishReason: { unified: 'error', raw: undefined },
    });
  });
});

it('does not retry or remove ZDR on a 422 response', async () => {
  const fetch = vi.fn(async () =>
    Response.json(
      { error: { code: 'zdr_route_unavailable', message: 'No ZDR route' } },
      { status: 422 },
    ),
  );
  const provider = createWiresealProvider({ fetch });
  await expect(provider('m:zdr').doGenerate({ prompt: [] })).rejects.toMatchObject({
    statusCode: 422,
    code: 'zdr_route_unavailable',
    isRetryable: false,
    exhaustedProviders: [],
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

describe('Vercel AI SDK v6 runtime integration (generateText, streamText, embed)', () => {
  it('works seamlessly with ai@6 generateText, streamText, and embed end-to-end', async () => {
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (url.endsWith('/embeddings')) {
        return Response.json(
          {
            object: 'list',
            data: [{ object: 'embedding', index: 0, embedding: [0.25, 0.5, 0.75] }],
            usage: { prompt_tokens: 4, total_tokens: 4 },
          },
          {
            headers: {
              'X-Wireseal-Receipt-Id': 'rcpt_ai6_embed',
              'X-Wireseal-Signature': 'sig_ai6_embed',
            },
          },
        );
      }
      if (body.stream === true) {
        return createSseResponse(
          [
            'data: {"id":"chatcmpl_ai6_s","choices":[{"index":0,"delta":{"content":"Streamed "},"finish_reason":null}]}\n\n',
            'data: {"id":"chatcmpl_ai6_s","choices":[{"index":0,"delta":{"content":"v6!"},"finish_reason":"stop"}],"usage":{"prompt_tokens":12,"completion_tokens":4,"total_tokens":16,"prompt_tokens_details":{"cached_tokens":6}}}\n\n',
            ': wireseal-receipt {"id":"rcpt_ai6_stream","sig":"sig_ai6_stream"}\n\n',
            'data: [DONE]\n\n',
          ],
          {
            'X-Wireseal-Receipt-Id': 'rcpt_ai6_stream',
            'X-Wireseal-Upstream-Provider': 'groq',
          },
        );
      }
      return Response.json(
        {
          id: 'chatcmpl_ai6_gen',
          created: 1766600500,
          model: 'wireseal/never-stop',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'Hello from AI SDK v6!' },
              finish_reason: 'stop',
            },
          ],
          usage: {
            prompt_tokens: 20,
            completion_tokens: 10,
            total_tokens: 30,
            prompt_tokens_details: { cached_tokens: 8 },
            completion_tokens_details: { reasoning_tokens: 3 },
          },
        },
        {
          headers: {
            'X-Wireseal-Receipt-Id': 'rcpt_ai6_gen',
            'X-Wireseal-Signature': 'sig_ai6_gen',
            'X-Wireseal-Model-Served': 'openai/gpt-6.2-sol',
            'X-Wireseal-Upstream-Provider': 'openrouter',
            'X-Wireseal-Zdr-Enforced': 'true',
          },
        },
      );
    });

    const provider = createWiresealProvider({ apiKey: 'wsl_live_ai6', fetch: mockFetch });

    const gen = await generateText({
      model: provider('wireseal/never-stop', { modifiers: { zdr: true } }),
      prompt: 'Say hi',
    });
    expect(gen.text).toBe('Hello from AI SDK v6!');
    expect(gen.finishReason).toBe('stop');
    expect(gen.usage.inputTokens).toBe(20);
    expect(gen.usage.outputTokens).toBe(10);
    expect(gen.usage.inputTokenDetails.cacheReadTokens).toBe(8);
    expect(gen.usage.outputTokenDetails.reasoningTokens).toBe(3);
    expect(gen.providerMetadata?.wireseal).toMatchObject({
      receiptId: 'rcpt_ai6_gen',
      signature: 'sig_ai6_gen',
      zdrEnforced: true,
    });

    const streamed = streamText({
      model: provider('wireseal/never-stop'),
      prompt: 'Stream hi',
    });
    let streamedText = '';
    for await (const delta of streamed.textStream) {
      streamedText += delta;
    }
    expect(streamedText).toBe('Streamed v6!');
    expect((await streamed.providerMetadata)?.wireseal).toMatchObject({
      receiptId: 'rcpt_ai6_stream',
      signature: 'sig_ai6_stream',
      servedProvider: 'groq',
    });

    const embedded = await embed({
      model: provider.embeddingModel('wireseal/embed'),
      value: 'hello v6',
    });
    expect(embedded.embedding).toEqual([0.25, 0.5, 0.75]);
    expect(embedded.usage.tokens).toBe(4);
    expect(embedded.providerMetadata?.wireseal).toMatchObject({
      receiptId: 'rcpt_ai6_embed',
      signature: 'sig_ai6_embed',
    });
  });

  it('emits V3 SharedV3Warning for unsupported topK, provider tools, and image files/mask, and handles V3 tool outputs', async () => {
    const sentBodies: Record<string, unknown>[] = [];
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      sentBodies.push(body);
      if (String(input).endsWith('/images/generations')) {
        return Response.json({
          created: 1766600600,
          data: [{ b64_json: 'AAAA' }],
        });
      }
      return Response.json({
        id: 'chatcmpl_v3_warn',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
      });
    });

    const provider = createWiresealProvider({ apiKey: 'wsl_live_v3', fetch: mockFetch });
    const res = await provider('wireseal/auto').doGenerate({
      prompt: [
        { role: 'user', content: [{ type: 'text', text: 'Run' }] },
        {
          role: 'tool',
          content: [
            {
              type: 'tool-result',
              toolCallId: 'call_denied',
              toolName: 'rm_rf',
              output: { type: 'execution-denied', reason: 'User rejected' },
            },
            {
              type: 'tool-approval-response',
              approvalId: 'appr_1',
              approved: false,
              reason: 'User rejected',
            },
          ],
        },
      ],
      topK: 40,
      tools: [
        {
          type: 'function',
          name: 'search',
          inputSchema: { type: 'object', properties: {} },
          strict: true,
        },
        {
          type: 'provider',
          id: 'openai.web_search',
          name: 'web_search',
          args: {},
        },
      ],
    });

    expect(res.warnings).toEqual([
      {
        type: 'unsupported',
        feature: 'topK',
        details: 'OpenAI-compatible Wireseal chat completions ignore topK.',
      },
      {
        type: 'unsupported',
        feature: 'tool:openai.web_search',
        details: 'Provider tools are not supported on OpenAI-compatible chat route.',
      },
    ]);
    expect(sentBodies[0]?.messages).toEqual([
      { role: 'user', content: 'Run' },
      { role: 'tool', tool_call_id: 'call_denied', content: 'Tool execution denied: User rejected' },
    ]);
    expect(sentBodies[0]?.tools).toEqual([
      { type: 'function', function: { name: 'search', parameters: { type: 'object', properties: {} }, strict: true } },
    ]);

    const imgRes = await provider.imageModel('black-forest-labs/flux-2-dev').doGenerate({
      prompt: undefined,
      n: 1,
      size: undefined,
      aspectRatio: '16:9',
      seed: undefined,
      files: [{ type: 'url', url: 'https://example.com/in.png' }],
      mask: { type: 'url', url: 'https://example.com/mask.png' },
      providerOptions: {},
    });
    expect(imgRes.warnings.map((w) => w.type === 'unsupported' ? w.feature : w.type)).toEqual([
      'aspectRatio',
      'files',
      'mask',
    ]);
  });
});

it('warns about non-image files in both v3 modes and preserves user images and text', async () => {
  const requests: unknown[] = [];
  const model = createWiresealProvider({
    fetch: async (_, init) => {
      requests.push(JSON.parse(String(init?.body)).messages);
      return Response.json({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] });
    },
  })('wireseal/auto');
  const prompt = [
    { role: 'user', content: [
      { type: 'text', text: 'describe' },
      { type: 'file', mediaType: 'application/pdf', data: new URL('https://example.com/doc.pdf') },
      { type: 'file', mediaType: 'audio/wav', data: new Uint8Array([0]) },
      { type: 'file', mediaType: 'image/png', data: new Uint8Array([1, 2]) },
      { type: 'file', mediaType: 'image/*', data: new URL('https://example.com/p.jpg') },
    ] },
    { role: 'assistant', content: [
      { type: 'text', text: 'ok' },
      { type: 'file', mediaType: 'text/plain', data: 'YWJj' },
    ] },
  ] as const;
  const warnings = ['application/pdf', 'audio/wav', 'text/plain'].map((type) => ({
    type: 'unsupported', feature: `file:${type}`,
  }));
  expect((await model.doGenerate({ prompt })).warnings).toMatchObject(warnings);
  const parts = await readAllStreamParts((await model.doStream({ prompt })).stream);
  expect(parts[0]).toMatchObject({ type: 'stream-start', warnings });
  expect(requests).toHaveLength(2);
  for (const messages of requests) {
    expect(messages).toEqual([
      { role: 'user', content: [
        { type: 'text', text: 'describe' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AQI=' } },
        { type: 'image_url', image_url: { url: 'https://example.com/p.jpg' } },
      ] },
      { role: 'assistant', content: 'ok' },
    ]);
  }
});

it('reports a PDF-only prompt and never emits an image URL for its data', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () =>
    Response.json({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }),
  );
  const model = createWiresealProvider({ fetch })('wireseal/auto');
  const data = 'data:application/pdf;base64,JVBERi0=';
  for (const mediaType of ['application/pdf', 'image/png']) {
    const { warnings } = await model.doGenerate({
      prompt: [{ role: 'user', content: [{ type: 'file', data, mediaType }] }],
    });
    expect(warnings).toMatchObject([{ type: 'unsupported', feature: `file:${mediaType}` }]);
    expect(fetch.mock.calls.at(-1)?.[1]?.body).not.toContain('image_url');
    expect(fetch.mock.calls.at(-1)?.[1]?.body).not.toContain('JVBERi0=');
  }
});
