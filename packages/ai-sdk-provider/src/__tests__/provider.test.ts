// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it, vi } from 'vitest';
import {
  createWiresealProvider,
  wireseal,
  WiresealEmbeddingModel,
  WiresealImageModel,
  WiresealProviderError,
  type LanguageModelV2StreamPart,
} from '../index.js';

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
  stream: ReadableStream<LanguageModelV2StreamPart>,
): Promise<LanguageModelV2StreamPart[]> {
  const reader = stream.getReader();
  const parts: LanguageModelV2StreamPart[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    parts.push(value);
  }
  return parts;
}

describe('@wireseal/ai-sdk-provider (ProviderV2 / LanguageModelV2)', () => {
  it('exposes specificationVersion v2 on provider and language models', () => {
    expect(wireseal.specificationVersion).toBe('v2');
    const model = wireseal('wireseal/never-stop');
    expect(model.specificationVersion).toBe('v2');
    expect(model.provider).toBe('wireseal');
    expect(model.modelId).toBe('wireseal/never-stop');
    expect(wireseal.languageModel('wireseal/fast').modelId).toBe('wireseal/fast');
    expect(wireseal.chat('wireseal/fast').modelId).toBe('wireseal/fast');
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

    expect(result.finishReason).toBe('tool-calls');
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
      inputTokens: 40,
      outputTokens: 18,
      totalTokens: 58,
      cachedInputTokens: 12,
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
      expect(finishPart.finishReason).toBe('tool-calls');
      expect(finishPart.usage).toEqual({ inputTokens: 10, outputTokens: 7, totalTokens: 17 });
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
      expect(finishPart.finishReason).toBe('error');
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
      .filter((p): p is Extract<LanguageModelV2StreamPart, { type: 'reasoning-start' }> => p.type === 'reasoning-start')
      .map((p) => p.id);
    const textStarts = parts
      .filter((p): p is Extract<LanguageModelV2StreamPart, { type: 'text-start' }> => p.type === 'text-start')
      .map((p) => p.id);

    expect(reasoningStarts).toEqual(['reasoning-0', 'reasoning-1']);
    expect(textStarts).toEqual(['text-0', 'text-1']);

    const toolDeltas = parts
      .filter((p): p is Extract<LanguageModelV2StreamPart, { type: 'tool-input-delta' }> => p.type === 'tool-input-delta')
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
    const encodedCitations = encodeBase64UrlJson([
      { t: 'Wireseal Gateway', u: 'https://wireseal.dev', s: 'duckduckgo' },
      { t: 'RFC 8032 Ed25519', u: 'https://datatracker.ietf.org/doc/html/rfc8032', s: 'wikipedia' },
      { t: 'Blocked JS', u: 'javascript:alert(1)', s: 'duckduckgo' },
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
      { title: 'Wireseal Gateway', url: 'https://wireseal.dev', source: 'duckduckgo' },
      {
        title: 'RFC 8032 Ed25519',
        url: 'https://datatracker.ietf.org/doc/html/rfc8032',
        source: 'wikipedia',
      },
    ]);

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

  it('implements native EmbeddingModelV2 (doEmbed, index ordering, batching, metadata, and error handling)', async () => {
    const defaultEmbed = wireseal.textEmbeddingModel('wireseal/embed');
    expect(defaultEmbed).toBeInstanceOf(WiresealEmbeddingModel);
    expect(defaultEmbed.specificationVersion).toBe('v2');
    expect(defaultEmbed.provider).toBe('wireseal');
    expect(defaultEmbed.modelId).toBe('wireseal/embed');
    expect(defaultEmbed.maxEmbeddingsPerCall).toBe(96);
    expect(defaultEmbed.supportsParallelCalls).toBe(true);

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
    expect(res.providerMetadata.wireseal).toMatchObject({
      receiptId: 'rcpt_embed_batch_3',
      signature: 'sig_embed_3',
      modelServed: 'google/gemini-embedding-2-preview',
      servedProvider: 'google-ai-studio',
      zdrEnforced: true,
      cacheStatus: 'MISS',
      batchReceiptIds: ['rcpt_embed_batch_1', 'rcpt_embed_batch_2', 'rcpt_embed_batch_3'],
    });

    // HTTP 429 error propagates as retryable WiresealProviderError
    await expect(model.doEmbed({ values: ['__trigger_429__'] })).rejects.toMatchObject({
      name: 'WiresealProviderError',
      statusCode: 429,
      isRetryable: true,
      message: 'Embedding quota rate limited',
    });
  });

  it('implements native ImageModelV2 (doGenerate, b64_json, URL binary fallback, warnings, metadata, and errors)', async () => {
    const defaultImg = wireseal.imageModel('black-forest-labs/flux-2-dev');
    expect(defaultImg).toBeInstanceOf(WiresealImageModel);
    expect(defaultImg.specificationVersion).toBe('v2');
    expect(defaultImg.provider).toBe('wireseal');
    expect(defaultImg.modelId).toBe('black-forest-labs/flux-2-dev');
    expect(defaultImg.maxImagesPerCall).toBe(4);

    let capturedBody: Record<string, unknown> | null = null;
    let capturedHeaders: Headers | null = null;

    const mockFetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === 'https://cdn.example.com/generated.png') {
        return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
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
      type: 'unsupported-setting',
      setting: 'aspectRatio',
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
    expect(Array.from(urlRes.images[0] as Uint8Array)).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(urlRes.providerMetadata.wireseal.receiptId).toBe('rcpt_img_url_1');
    expect(urlRes.providerMetadata.wireseal.images).toEqual([
      { revisedPrompt: 'Crystal seal', url: 'https://cdn.example.com/generated.png' },
    ]);

    // 3. HTTP 503 throws retryable WiresealProviderError
    await expect(
      imgModel.doGenerate({
        prompt: 'TRIGGER_ERROR',
        n: 1,
        size: undefined,
        aspectRatio: undefined,
        seed: undefined,
        providerOptions: {},
      }),
    ).rejects.toMatchObject({
      name: 'WiresealProviderError',
      statusCode: 503,
      isRetryable: true,
      message: 'Image backend overloaded',
    });
  });
});
