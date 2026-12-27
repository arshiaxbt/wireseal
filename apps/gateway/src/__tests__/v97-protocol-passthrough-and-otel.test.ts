// SPDX-License-Identifier: AGPL-3.0-only
import {
  encryptSecret,
  exportPrivatePkcs8Base64,
  generateAesGcmMasterKeyBase64,
  generateEd25519KeyPair,
} from '@wireseal/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import {
  AnthropicMessagesRequestSchema,
  anthropicToOpenAiRequest,
} from '../lib/anthropic-translator.js';
import { compactNormalizedChatRequest } from '../lib/context-compactor.js';
import {
  broadcastObservabilityEvents,
  invalidateObservabilityIsolateCache,
  KV_OBSERVABILITY_PREFIX,
  type ObservabilityBroadcastEvent,
} from '../lib/observability-broadcast.js';
import { redactNormalizedChatRequest } from '../lib/redact-shield.js';
import { toGeminiPayload } from '../lib/upstreams/google-gemini.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

let privateKeyPkcs8Base64: string;
const keyId = 'wireseal-v97-test-k1';

beforeAll(async () => {
  const kp = await generateEd25519KeyPair(true);
  privateKeyPkcs8Base64 = await exportPrivatePkcs8Base64(kp.privateKey);
});

describe('OpenTelemetry GenAI SemConv v1.37+ observability attributes', () => {
  it('emits gen_ai.provider.name, gen_ai.operation.name, gen_ai.usage.cache_read.input_tokens, and gen_ai.response.finish_reasons', async () => {
    const userId = 'user_otel_v137';
    invalidateObservabilityIsolateCache(userId);
    const kv = new MockKVNamespace();
    const masterKey = await generateAesGcmMasterKeyBase64();
    const endpointEnc = await encryptSecret(
      'https://otel.example.com/v1/traces',
      masterKey,
      `${userId}:obs:otlp_1:endpoint`,
    );
    kv.seed(`${KV_OBSERVABILITY_PREFIX}${userId}`, [
      {
        id: 'otlp_1',
        name: 'OTel Collector v1.37',
        targetType: 'otlp',
        enabled: true,
        events: ['trace'],
        endpointCiphertext: endpointEnc.ciphertext,
        endpointIv: endpointEnc.iv,
        endpointAuthTag: endpointEnc.authTag,
        secretCiphertext: null,
        secretIv: null,
        secretAuthTag: null,
      },
    ]);

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
    });

    const payloads: Array<{
      resourceSpans: Array<{
        scopeSpans: Array<{
          schemaUrl?: string;
          scope: { name: string; version: string };
          spans: Array<{
            attributes: Array<{ key: string; value: Record<string, unknown> }>;
          }>;
        }>;
      }>;
    }> = [];

    const events: ObservabilityBroadcastEvent[] = [
      {
        eventType: 'trace',
        userId,
        timestampIso: '2026-12-27T12:00:00.000Z',
        receiptId: 'rcpt_otel_chat_1',
        protocol: 'anthropic',
        modelRequested: 'deepseek/deepseek-v3.2',
        modelServed: 'deepseek/deepseek-v3.2',
        upstreamProvider: 'openrouter',
        status: 200,
        promptTokens: 512,
        completionTokens: 128,
        cacheReadInputTokens: 384,
        finishReason: 'tool_calls',
        latencyMs: 420,
        zdrEnforced: true,
      },
      {
        eventType: 'trace',
        userId,
        timestampIso: '2026-12-27T12:00:01.000Z',
        receiptId: 'rcpt_otel_embed_1',
        protocol: 'embeddings',
        modelRequested: 'wireseal/embed',
        modelServed: 'google/gemini-embedding-2-preview',
        upstreamProvider: 'google-ai-studio',
        status: 200,
        promptTokens: 64,
        completionTokens: 0,
        latencyMs: 90,
      },
      {
        eventType: 'trace',
        userId,
        timestampIso: '2026-12-27T12:00:02.000Z',
        receiptId: 'rcpt_otel_text_1',
        operationName: 'text_completion',
        modelRequested: 'openai/gpt-6.2-sol',
        modelServed: 'openai/gpt-6.2-sol',
        upstreamProvider: 'groq',
        status: 200,
        promptTokens: 32,
        completionTokens: 16,
        cacheReadInputTokens: 0,
        finishReasons: ['stop', 'length'],
        latencyMs: 110,
      },
    ];

    await broadcastObservabilityEvents({
      env,
      events,
      fetchImpl: async (_url, init) => {
        payloads.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(null, { status: 204 });
      },
    });

    expect(payloads).toHaveLength(3);

    const attrMaps = payloads.map((payload) => {
      const scopeSpan = payload.resourceSpans[0]!.scopeSpans[0]!;
      expect(scopeSpan.schemaUrl).toBe('https://opentelemetry.io/schemas/1.37.0');
      const attrs = scopeSpan.spans[0]!.attributes;
      return new Map(attrs.map((a) => [a.key, a.value]));
    });
    const attrByOp = (op: string) => {
      const found = attrMaps.find((m) => m.get('gen_ai.operation.name')?.stringValue === op);
      expect(found, `missing OTel payload for operation ${op}`).toBeDefined();
      return found!;
    };

    const chatAttrs = attrByOp('chat');
    expect(chatAttrs.get('gen_ai.provider.name')).toEqual({ stringValue: 'openrouter' });
    expect(chatAttrs.has('gen_ai.system')).toBe(false);
    expect(chatAttrs.get('gen_ai.operation.name')).toEqual({ stringValue: 'chat' });
    expect(chatAttrs.get('gen_ai.usage.cache_read.input_tokens')).toEqual({ intValue: '384' });
    expect(chatAttrs.get('gen_ai.response.finish_reasons')).toEqual({
      arrayValue: { values: [{ stringValue: 'tool_calls' }] },
    });

    const embedAttrs = attrByOp('embeddings');
    expect(embedAttrs.get('gen_ai.provider.name')).toEqual({ stringValue: 'google-ai-studio' });
    expect(embedAttrs.get('gen_ai.operation.name')).toEqual({ stringValue: 'embeddings' });
    expect(embedAttrs.has('gen_ai.usage.cache_read.input_tokens')).toBe(false);
    expect(embedAttrs.has('gen_ai.response.finish_reasons')).toBe(false);

    const textAttrs = attrByOp('text_completion');
    expect(textAttrs.get('gen_ai.provider.name')).toEqual({ stringValue: 'groq' });
    expect(textAttrs.get('gen_ai.operation.name')).toEqual({ stringValue: 'text_completion' });
    expect(textAttrs.get('gen_ai.usage.cache_read.input_tokens')).toEqual({ intValue: '0' });
    expect(textAttrs.get('gen_ai.response.finish_reasons')).toEqual({
      arrayValue: { values: [{ stringValue: 'stop' }, { stringValue: 'length' }] },
    });
  });
});

describe('Anthropic Tool Search, cache_control & OpenAI defer_loading / tool_search passthrough', () => {
  it('preserves Anthropic cache_control blocks, tool_search_tool_*, and defer_loading across parsing, translation, :compact, and :redact', () => {
    const repeatedTrace = Array.from(
      { length: 8 },
      () => '    at handler (/app/src/index.ts:42:10)',
    ).join('\n');

    const rawReq = {
      model: 'openai/gpt-oss-120b:compact',
      max_tokens: 512,
      cache_control: { type: 'ephemeral' },
      system: [
        {
          type: 'text',
          text: 'You are a coding assistant.\n\n\n\nFollow project conventions.',
          cache_control: { type: 'ephemeral', ttl: '1h' },
        },
      ],
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Older trace:\n${repeatedTrace}`,
              cache_control: { type: 'ephemeral' },
            },
          ],
        },
        {
          role: 'assistant',
          content: [
            {
              type: 'text',
              text: 'Checking tool output now.',
              cache_control: { type: 'ephemeral' },
            },
            {
              type: 'tool_use',
              id: 'toolu_01',
              name: 'lookup_docs',
              input: { q: 'cache_control' },
            },
          ],
        },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'toolu_01',
              content: [{ type: 'text', text: 'x'.repeat(5000) }],
              cache_control: { type: 'ephemeral' },
            },
          ],
        },
        { role: 'assistant', content: 'Got it.' },
        { role: 'user', content: 'Turn 2' },
        { role: 'assistant', content: 'Turn 2 reply' },
        { role: 'user', content: 'Final question?' },
      ],
      tools: [
        {
          type: 'tool_search_tool_regex_20251119',
          name: 'tool_search_tool_regex',
          cache_control: { type: 'ephemeral' },
        },
        {
          name: 'lookup_docs',
          description: 'Search API docs',
          input_schema: {
            type: 'object',
            properties: { q: { type: 'string' } },
            required: ['q'],
          },
          defer_loading: true,
          cache_control: { type: 'ephemeral', ttl: '5m' },
        },
      ],
    };

    const parsed = AnthropicMessagesRequestSchema.parse(rawReq);
    const translated = anthropicToOpenAiRequest(parsed);

    // 1. System, user, assistant, and tool_result cache_control preserved
    expect(translated.messages[0]).toEqual({
      role: 'system',
      content: [
        {
          type: 'text',
          text: 'You are a coding assistant.\n\n\n\nFollow project conventions.',
          cache_control: { type: 'ephemeral', ttl: '1h' },
        },
      ],
    });
    expect(translated.messages[1]?.content).toEqual([
      {
        type: 'text',
        text: `Older trace:\n${repeatedTrace}`,
        cache_control: { type: 'ephemeral' },
      },
    ]);
    expect(translated.messages[2]?.content).toEqual([
      {
        type: 'text',
        text: 'Checking tool output now.',
        cache_control: { type: 'ephemeral' },
      },
    ]);
    expect(translated.messages[3]).toEqual({
      role: 'tool',
      tool_call_id: 'toolu_01',
      content: [
        {
          type: 'text',
          text: 'x'.repeat(5000),
          cache_control: { type: 'ephemeral' },
        },
      ],
    });

    // 2. tool_search_tool_regex and defer_loading preserved on tools
    expect(translated.tools).toEqual([
      {
        type: 'tool_search_tool_regex_20251119',
        name: 'tool_search_tool_regex',
        cache_control: { type: 'ephemeral' },
      },
      {
        type: 'function',
        function: {
          name: 'lookup_docs',
          description: 'Search API docs',
          parameters: {
            type: 'object',
            properties: { q: { type: 'string' } },
            required: ['q'],
          },
        },
        defer_loading: true,
        cache_control: { type: 'ephemeral', ttl: '5m' },
      },
    ]);

    // 3. :compact trims stack traces / excess blank lines / middle tool output WITHOUT stripping cache_control or tool_search/defer_loading
    const { request: compacted, stats } = compactNormalizedChatRequest(translated);
    expect(stats.compactedChars).toBeGreaterThan(0);

    const sysPart = (compacted.messages[0]?.content as readonly Record<string, unknown>[])[0]!;
    expect(sysPart.cache_control).toEqual({ type: 'ephemeral', ttl: '1h' });
    expect(String(sysPart.text)).not.toContain('\n\n\n\n');

    const userPart = (compacted.messages[1]?.content as readonly Record<string, unknown>[])[0]!;
    expect(userPart.cache_control).toEqual({ type: 'ephemeral' });
    expect(String(userPart.text)).toContain('identical frames omitted');

    const assistantPart = (
      compacted.messages[2]?.content as readonly Record<string, unknown>[]
    )[0]!;
    expect(assistantPart.cache_control).toEqual({ type: 'ephemeral' });

    const toolPart = (compacted.messages[3]?.content as readonly Record<string, unknown>[])[0]!;
    expect(toolPart.cache_control).toEqual({ type: 'ephemeral' });
    expect(String(toolPart.text)).toContain('middle tool output compacted');

    expect(compacted.tools).toEqual(translated.tools);

    // 4. :redact handles both tool_search and defer_loading without crashing or stripping metadata
    const { request: redacted } = redactNormalizedChatRequest(compacted);
    expect(redacted.tools).toEqual(translated.tools);

    // 5. Gemini payload skips non-function tool_search cleanly without throwing
    const geminiPayload = toGeminiPayload(compacted, { upstreamModelId: 'gemini-2.5-flash' });
    expect(geminiPayload.tools).toHaveLength(1);
    expect(
      ((geminiPayload.tools as Array<{ functionDeclarations: Array<{ name: string }> }>)[0]!)
        .functionDeclarations.map((d) => d.name),
    ).toEqual(['lookup_docs']);
  });

  it('forwards Anthropic tool_search, defer_loading, and cache_control end-to-end on /v1/messages to OpenRouter and strips cleanly on Vaaya', async () => {
    const apiKey = 'wsl_live_v97_anthropic_tool_search';
    const kv = new MockKVNamespace();
    await seedApiKeyInKv(kv, apiKey, { userId: 'user_v97_anth' });

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const capturedUpstreamBodies: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      capturedUpstreamBodies.push({ url, body });
      return Response.json({
        id: 'chatcmpl_v97_anth',
        object: 'chat.completion',
        created: 1766700000,
        model: String(body.model),
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'Ready with tool search.' },
            finish_reason: 'stop',
          },
        ],
        usage: {
          prompt_tokens: 100,
          completion_tokens: 12,
          total_tokens: 112,
          prompt_tokens_details: { cached_tokens: 80 },
        },
      });
    };

    const app = createGatewayApp({
      fetchImpl: mockFetch,
      resolveProviderCredential: async ({ provider }) => {
        if (provider === 'openrouter') {
          return { apiKey: 'sk-or-v1-test', quotaSource: 'oauth-openrouter' };
        }
        if (provider === 'vaaya') {
          return { apiKey: 'vaaya_sk_test_key', quotaSource: 'byok' };
        }
        return null;
      },
    });

    const basePayload = {
      model: 'google/gemma-4-26b-a4b-it:free:compact',
      max_tokens: 128,
      system: [{ type: 'text', text: 'System prefix', cache_control: { type: 'ephemeral' } }],
      messages: [
        {
          role: 'user',
          content: [{ type: 'text', text: 'Use deferred tool', cache_control: { type: 'ephemeral' } }],
        },
      ],
      tools: [
        {
          type: 'tool_search_tool_bm25_20251119',
          name: 'tool_search_tool_bm25',
          cache_control: { type: 'ephemeral' },
        },
        {
          name: 'query_metrics',
          description: 'Query metrics',
          input_schema: { type: 'object', properties: { metric: { type: 'string' } } },
          defer_loading: true,
          cache_control: { type: 'ephemeral' },
        },
      ],
    };

    // 1. OpenRouter receives intact cache_control, tool_search_tool_bm25_20251119, and defer_loading: true
    const orRes = await app.fetch(
      new Request('https://api.wireseal.dev/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
          'X-Wireseal-Provider-Only': 'openrouter',
        },
        body: JSON.stringify(basePayload),
      }),
      env,
      createMockExecutionContext().executionCtx,
    );
    expect(orRes.status).toBe(200);
    const orBody = capturedUpstreamBodies[0]!.body;
    expect(orBody.tools).toEqual([
      {
        type: 'tool_search_tool_bm25_20251119',
        name: 'tool_search_tool_bm25',
        cache_control: { type: 'ephemeral' },
      },
      {
        type: 'function',
        function: {
          name: 'query_metrics',
          description: 'Query metrics',
          parameters: { type: 'object', properties: { metric: { type: 'string' } } },
        },
        defer_loading: true,
        cache_control: { type: 'ephemeral' },
      },
    ]);

    // 2. Strict provider (Vaaya) receives clean function-only tools with defer_loading and cache_control stripped
    const vaayaRes = await app.fetch(
      new Request('https://api.wireseal.dev/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
          'X-Wireseal-Provider-Only': 'vaaya',
        },
        body: JSON.stringify(basePayload),
      }),
      env,
      createMockExecutionContext().executionCtx,
    );
    expect(vaayaRes.status).toBe(200);
    const vaayaBody = capturedUpstreamBodies[1]!.body;
    expect(vaayaBody.tools).toEqual([
      {
        type: 'function',
        function: {
          name: 'query_metrics',
          description: 'Query metrics',
          parameters: { type: 'object', properties: { metric: { type: 'string' } } },
        },
      },
    ]);
  });

  it('forwards OpenAI Responses API defer_loading, tool_search, and cache_control end-to-end on /v1/responses', async () => {
    const apiKey = 'wsl_live_v97_responses_defer';
    const kv = new MockKVNamespace();
    await seedApiKeyInKv(kv, apiKey, { userId: 'user_v97_resp' });

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const capturedBodies: Record<string, unknown>[] = [];
    const mockFetch: typeof globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      capturedBodies.push(body);
      return Response.json({
        id: 'chatcmpl_v97_resp',
        object: 'chat.completion',
        created: 1766700001,
        model: String(body.model),
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'Found deferred tool.' },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 40, completion_tokens: 8, total_tokens: 48 },
      });
    };

    const app = createGatewayApp({
      fetchImpl: mockFetch,
      resolveProviderCredential: async ({ provider }) => {
        if (provider === 'openrouter') {
          return { apiKey: 'sk-or-v1-test', quotaSource: 'oauth-openrouter' };
        }
        if (provider === 'vaaya') {
          return { apiKey: 'vaaya_sk_test_key', quotaSource: 'byok' };
        }
        return null;
      },
    });

    const responsesPayload = {
      model: 'google/gemma-4-26b-a4b-it:free:compact',
      input: [
        {
          role: 'user',
          content: [
            {
              type: 'input_text',
              text: 'Check order #1234',
              cache_control: { type: 'ephemeral' },
            },
          ],
        },
      ],
      tools: [
        {
          type: 'tool_search',
          execution: 'server',
        },
        {
          type: 'function',
          name: 'get_order_status',
          description: 'Look up order status',
          parameters: { type: 'object', properties: { order_id: { type: 'string' } } },
          defer_loading: true,
          cache_control: { type: 'ephemeral' },
        },
      ],
    };

    // OpenRouter keeps tool_search, defer_loading, and cache_control intact
    const orRes = await app.fetch(
      new Request('https://api.wireseal.dev/v1/responses', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider-Only': 'openrouter',
        },
        body: JSON.stringify(responsesPayload),
      }),
      env,
      createMockExecutionContext().executionCtx,
    );
    expect(orRes.status).toBe(200);
    expect(capturedBodies[0]!.messages).toEqual([
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: 'Check order #1234',
            cache_control: { type: 'ephemeral' },
          },
        ],
      },
    ]);
    expect(capturedBodies[0]!.tools).toEqual([
      {
        type: 'tool_search',
        execution: 'server',
      },
      {
        type: 'function',
        function: {
          name: 'get_order_status',
          description: 'Look up order status',
          parameters: { type: 'object', properties: { order_id: { type: 'string' } } },
        },
        defer_loading: true,
        cache_control: { type: 'ephemeral' },
      },
    ]);

    // Strict provider (Vaaya) cleanly strips tool_search, defer_loading, and cache_control
    const vaayaRes = await app.fetch(
      new Request('https://api.wireseal.dev/v1/responses', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider-Only': 'vaaya',
        },
        body: JSON.stringify(responsesPayload),
      }),
      env,
      createMockExecutionContext().executionCtx,
    );
    expect(vaayaRes.status).toBe(200);
    expect(capturedBodies[1]!.messages).toEqual([
      { role: 'user', content: 'Check order #1234' },
    ]);
    expect(capturedBodies[1]!.tools).toEqual([
      {
        type: 'function',
        function: {
          name: 'get_order_status',
          description: 'Look up order status',
          parameters: { type: 'object', properties: { order_id: { type: 'string' } } },
        },
      },
    ]);
  });
});
