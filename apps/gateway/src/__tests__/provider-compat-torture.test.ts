// SPDX-License-Identifier: AGPL-3.0-only
import { WIRESEAL_HEADERS } from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import {
  extractLiveRequestyFreeIds,
  fetchLiveMultiProviderCatalogSync,
  OPENROUTER_MODELS_API_URL,
  resetCatalogSyncCacheForTests,
} from '../lib/catalog-sync.js';
import {
  BALANCE_EXHAUSTED_COOLDOWN_REASON,
  getActiveProviderCooldowns,
  resetFallbackQuotaLimiterForTests,
  setProviderCooldown,
} from '../lib/quota-do.js';
import { resetModelStatusCacheForTests } from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import { createSafeEgressOpenAiSseStream } from '../lib/tool-safety.js';
import {
  invokeOpenAiCompat,
  type OpenAiCompatProviderId,
} from '../lib/upstreams/openai-compat.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createSseStream,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

function makeOkCompletion(model: string, content = 'ok'): Response {
  return new Response(
    JSON.stringify({
      id: `chatcmpl_${Date.now()}`,
      object: 'chat.completion',
      created: 1798000000,
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 15, completion_tokens: 8, total_tokens: 23 },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

describe('Provider Compatibility, V4.0 $0.00 Adapters, Router Failover & Safe-Egress Torture Suite', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetModelStatusCacheForTests();
    resetSigningKeyCacheForTests();
  });

  it('dispatches all 7 new V4.0 $0.00 OpenAI-compat providers to exact endpoints with safe sanitization and maps HTTP 402 cleanly', async () => {
    const nowMs = Date.parse('2026-12-23T00:00:00.000Z');
    const newProviders: ReadonlyArray<{
      provider: OpenAiCompatProviderId;
      expectedUrl: string;
      model: string;
      apiKey: string;
    }> = [
      {
        provider: 'vaaya',
        expectedUrl: 'https://vaaya.ai/api/llm/v1/chat/completions',
        model: 'deepseek/deepseek-v4.1-flash:free',
        apiKey: 'vaaya_sk_torture_1',
      },
      {
        provider: 'clod',
        expectedUrl: 'https://api.clod.io/v1/chat/completions',
        model: 'clod/gemma-4-31b-it',
        apiKey: 'clod_torture_key_1',
      },
      {
        provider: 'freeinference',
        expectedUrl: 'https://freeinference.org/v1/chat/completions',
        model: 'deepseek-v4-flash',
        apiKey: 'freeinf_torture_key_1',
      },
      {
        provider: 'orcarouter',
        expectedUrl: 'https://api.orcarouter.ai/v1/chat/completions',
        model: 'deepseek/deepseek-v4.1-flash-1214-free',
        apiKey: 'orca_torture_key_1',
      },
      {
        provider: 'bazaarlink',
        expectedUrl: 'https://api.bazaarlink.ai/v1/chat/completions',
        model: 'deepseek/deepseek-flash-free:free',
        apiKey: 'sk-bl-torture-key-1',
      },
      {
        provider: 'nous-portal',
        expectedUrl: 'https://inference-api.nousresearch.com/v1/chat/completions',
        model: 'upstage/solar-mini-4-5:free',
        apiKey: 'nous_torture_key_1',
      },
      {
        provider: 'amd-token-factory',
        expectedUrl: 'https://developer.amd.com.cn/radeon/api/v1/chat/completions',
        model: 'Hy4-flash',
        apiKey: 'rc-amd-torture-key-1',
      },
    ];

    for (const spec of newProviders) {
      let seenUrl = '';
      let seenAuth = '';
      const attempts: Record<string, unknown>[] = [];
      const res = await invokeOpenAiCompat({
        provider: spec.provider,
        upstreamModelId: spec.model,
        servedModelId: spec.model,
        apiKey: spec.apiKey,
        maxOutputTokens: 16_384,
        request: {
          model: spec.model,
          messages: [
            { role: 'developer', content: 'Be terse.' },
            { role: 'user', content: 'Ping.' },
            {
              role: 'assistant',
              content: null,
              reasoning_content: 'hidden thought',
              tool_calls: [
                { id: 'call_1', type: 'function', function: { name: 'ping', arguments: '{}' } },
              ],
            },
            { role: 'tool', tool_call_id: 'call_1', content: 'pong' },
          ],
          tools: [{ type: 'function', function: { name: 'ping', strict: true } }],
          stream: false,
          max_tokens: 64_000,
          reasoning_effort: 'high',
          seed: 42,
          user: 'usr_v4',
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'out', schema: { type: 'object' } },
          },
        },
        fetchImpl: async (input, init) => {
          seenUrl = String(input);
          seenAuth = new Headers(init?.headers).get('authorization') ?? '';
          attempts.push(JSON.parse(String(init?.body)));
          if (attempts.length === 1) return new Response('Unsupported json_schema', { status: 400 });
          return makeOkCompletion(spec.model, `ok from ${spec.provider}`);
        },
        nowMs,
      });

      expect(res.stream).toBe(false);
      expect(seenUrl, spec.provider).toBe(spec.expectedUrl);
      expect(seenAuth, spec.provider).toBe(`Bearer ${spec.apiKey}`);
      expect(attempts, spec.provider).toHaveLength(2);
      const sentBody = attempts[1]!;
      expect(sentBody.max_tokens, spec.provider).toBe(16_384);
      expect(sentBody.reasoning_effort, spec.provider).toBeUndefined();
      expect(sentBody.seed, spec.provider).toBeUndefined();
      expect(sentBody.user, spec.provider).toBeUndefined();
      expect(sentBody.response_format, spec.provider).toEqual({ type: 'json_object' });
      expect(attempts[0]!.response_format, spec.provider).toEqual({
        type: 'json_schema',
        json_schema: { name: 'out', schema: { type: 'object' } },
      });
      const msgs = sentBody.messages as Array<Record<string, unknown>>;
      expect(msgs[0]?.role, spec.provider).toBe('system');
      expect(msgs[2]?.content, spec.provider).toBe('');
      expect(msgs[2]?.reasoning_content, spec.provider).toBeUndefined();
      const tools = sentBody.tools as Array<{ function: Record<string, unknown> }>;
      expect(tools[0]?.function.strict, spec.provider).toBeUndefined();
      expect(tools[0]?.function.parameters, spec.provider).toEqual({ type: 'object', properties: {} });
    }

    // Explicit HTTP 402 maps cleanly to UpstreamHttpError(402, upstream_402_balance_exhausted)
    await expect(
      invokeOpenAiCompat({
        provider: 'vaaya',
        upstreamModelId: 'deepseek/deepseek-v4.1-flash:free',
        servedModelId: 'deepseek/deepseek-v4.1-flash-1017',
        apiKey: 'vaaya_sk_zero',
        maxOutputTokens: 16_384,
        request: {
          model: 'deepseek/deepseek-v4.1-flash-1017',
          messages: [{ role: 'user', content: 'Zero balance' }],
          stream: false,
          max_tokens: 4096,
        },
        fetchImpl: async () =>
          new Response(
            JSON.stringify({ error: { message: 'Account balance exhausted ($0.00).' } }),
            { status: 402, headers: { 'Content-Type': 'application/json' } },
          ),
        nowMs,
      }),
    ).rejects.toMatchObject({ status: 402, code: 'upstream_402_balance_exhausted' });
  });

  it('sanitizes all 15 OpenAI-compat providers cleanly (developer->system, reasoning_content stripped, multi-text flattened, tools.strict stripped, Mistral 9-char tool_call_id, provider param gating, max_tokens clamping)', async () => {
    const nowMs = Date.parse('2026-12-23T00:05:00.000Z');
    const cfKey = '0123456789abcdef0123456789abcdef:cf_tok_1234567890';

    const providers: Array<{
      provider: OpenAiCompatProviderId;
      model: string;
      apiKey: string;
      maxOut: number;
      expectStreamOptions: boolean;
      expectReasoningEffort: boolean;
      expectSeedAndUser: boolean;
      expectStrictTool: boolean;
      expectDeveloperPreserved: boolean;
      expectJsonSchemaDowngraded: boolean;
      expectNullAssistantCoerced: boolean;
      expectMaxTokens: number;
    }> = [
      {
        provider: 'openrouter',
        model: 'z-ai/glm-5.3:free',
        apiKey: 'sk-or-v1-test-key',
        maxOut: 16_384,
        expectStreamOptions: true,
        expectReasoningEffort: true,
        expectSeedAndUser: true,
        expectStrictTool: true,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: false,
        expectNullAssistantCoerced: false,
        expectMaxTokens: 16_384,
      },
      {
        provider: 'groq',
        model: 'qwen/qwen3.8-27b',
        apiKey: 'gsk_groq_test_key',
        maxOut: 16_384,
        expectStreamOptions: true,
        expectReasoningEffort: false,
        expectSeedAndUser: true,
        expectStrictTool: false,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: false,
        expectNullAssistantCoerced: false,
        expectMaxTokens: 16_384,
      },
      {
        provider: 'cloudflare-workers-ai',
        model: '@cf/qwen/qwen3.8-27b',
        apiKey: cfKey,
        maxOut: 16_384,
        expectStreamOptions: false,
        expectReasoningEffort: false,
        expectSeedAndUser: false,
        expectStrictTool: false,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: true,
        expectNullAssistantCoerced: true,
        expectMaxTokens: 16_384,
      },
      {
        provider: 'nvidia-nim',
        model: 'moonshotai/kimi-k3.1-pro',
        apiKey: 'nvapi-nim-test-key',
        maxOut: 32_768,
        expectStreamOptions: true,
        expectReasoningEffort: false,
        expectSeedAndUser: true,
        expectStrictTool: false,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: false,
        expectNullAssistantCoerced: false,
        expectMaxTokens: 32_768,
      },
      {
        provider: 'kilo-gateway',
        model: 'prime-intellect/intellect-4:free',
        apiKey: 'kilo_pat_test_key',
        maxOut: 32_768,
        expectStreamOptions: true,
        expectReasoningEffort: true,
        expectSeedAndUser: true,
        expectStrictTool: true,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: false,
        expectNullAssistantCoerced: false,
        expectMaxTokens: 32_768,
      },
      {
        provider: 'requesty',
        model: 'google/gemma-4-31b-it',
        apiKey: 'rqsty-test-key',
        maxOut: 32_768,
        expectStreamOptions: true,
        expectReasoningEffort: true,
        expectSeedAndUser: true,
        expectStrictTool: true,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: false,
        expectNullAssistantCoerced: false,
        expectMaxTokens: 8192, // Requesty gemma-4-31b-it provider cap!
      },
      {
        provider: 'cohere',
        model: 'command-a-plus-05-2026',
        apiKey: 'cohere-trial-key',
        maxOut: 16_384,
        expectStreamOptions: false,
        expectReasoningEffort: false,
        expectSeedAndUser: false,
        expectStrictTool: false,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: true,
        expectNullAssistantCoerced: true,
        expectMaxTokens: 16_384,
      },
      {
        provider: 'vaaya',
        model: 'deepseek/deepseek-v4.1-flash:free',
        apiKey: 'vaaya_sk_matrix_key',
        maxOut: 16_384,
        expectStreamOptions: true,
        expectReasoningEffort: false,
        expectSeedAndUser: false,
        expectStrictTool: false,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: true,
        expectNullAssistantCoerced: true,
        expectMaxTokens: 16_384,
      },
      {
        provider: 'clod',
        model: 'clod/gemma-4-31b-it',
        apiKey: 'clod_matrix_key',
        maxOut: 16_384,
        expectStreamOptions: true,
        expectReasoningEffort: false,
        expectSeedAndUser: false,
        expectStrictTool: false,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: true,
        expectNullAssistantCoerced: true,
        expectMaxTokens: 16_384,
      },
      {
        provider: 'freeinference',
        model: 'deepseek-v4-flash',
        apiKey: 'freeinf_matrix_key',
        maxOut: 16_384,
        expectStreamOptions: true,
        expectReasoningEffort: false,
        expectSeedAndUser: false,
        expectStrictTool: false,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: true,
        expectNullAssistantCoerced: true,
        expectMaxTokens: 16_384,
      },
      {
        provider: 'orcarouter',
        model: 'deepseek/deepseek-v4.1-flash-1214-free',
        apiKey: 'orca_matrix_key',
        maxOut: 16_384,
        expectStreamOptions: true,
        expectReasoningEffort: false,
        expectSeedAndUser: false,
        expectStrictTool: false,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: true,
        expectNullAssistantCoerced: true,
        expectMaxTokens: 16_384,
      },
      {
        provider: 'bazaarlink',
        model: 'deepseek/deepseek-flash-free:free',
        apiKey: 'sk-bl-matrix-key',
        maxOut: 16_384,
        expectStreamOptions: true,
        expectReasoningEffort: false,
        expectSeedAndUser: false,
        expectStrictTool: false,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: true,
        expectNullAssistantCoerced: true,
        expectMaxTokens: 16_384,
      },
      {
        provider: 'nous-portal',
        model: 'upstage/solar-mini-4-5:free',
        apiKey: 'nous_matrix_key',
        maxOut: 16_384,
        expectStreamOptions: true,
        expectReasoningEffort: false,
        expectSeedAndUser: false,
        expectStrictTool: false,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: true,
        expectNullAssistantCoerced: true,
        expectMaxTokens: 16_384,
      },
      {
        provider: 'amd-token-factory',
        model: 'Hy4-flash',
        apiKey: 'rc-amd-matrix-key',
        maxOut: 16_384,
        expectStreamOptions: true,
        expectReasoningEffort: false,
        expectSeedAndUser: false,
        expectStrictTool: false,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: true,
        expectNullAssistantCoerced: true,
        expectMaxTokens: 16_384,
      },
      {
        provider: 'modelscope',
        model: 'Qwen/Qwen3.8-27B',
        apiKey: 'ms-test-key',
        maxOut: 16_384,
        expectStreamOptions: true,
        expectReasoningEffort: false,
        expectSeedAndUser: false,
        expectStrictTool: false,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: true,
        expectNullAssistantCoerced: true,
        expectMaxTokens: 16_384,
      },
    ];

    for (const cfg of providers) {
      const attempts: Record<string, unknown>[] = [];
      await invokeOpenAiCompat({
        provider: cfg.provider,
        upstreamModelId: cfg.model,
        servedModelId: cfg.model,
        apiKey: cfg.apiKey,
        maxOutputTokens: cfg.maxOut,
        request: {
          model: cfg.model,
          stream: true,
          max_tokens: 64_000,
          reasoning_effort: 'high',
          seed: 123,
          user: 'usr_abc',
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'out', schema: { type: 'object' } },
          },
          tools: [
            {
              type: 'function',
              function: {
                name: 'read_file',
                description: 'Read a file',
                strict: true,
              },
            },
          ],
          tool_choice: 'auto',
          messages: [
            { role: 'developer', content: [{ type: 'text', text: 'Follow repo conventions.' }] },
            {
              role: 'user',
              content: [
                { type: 'text', text: '<system-reminder>Check tests</system-reminder>' },
                { type: 'text', text: 'Inspect router.ts' },
              ],
            },
            {
              role: 'assistant',
              content: null,
              reasoning_content: 'Internal chain of thought from Turn 1',
              tool_calls: [
                {
                  id: 'toolu_01ABCDEF123456789',
                  type: 'function',
                  function: { name: 'read_file', arguments: '{"path":"router.ts"}' },
                },
              ],
            },
            {
              role: 'tool',
              tool_call_id: 'toolu_01ABCDEF123456789',
              content: [{ type: 'text', text: 'line1' }, { type: 'text', text: 'line2' }],
            },
            {
              role: 'assistant',
              content: 'Done.',
              tool_calls: [],
            },
          ],
        },
        fetchImpl: async (_url, init) => {
          attempts.push(JSON.parse(String(init?.body)));
          if (cfg.expectJsonSchemaDowngraded && attempts.length === 1) {
            return new Response('json_schema is not supported', { status: 422 });
          }
          return new Response(
            createSseStream([
              `data: {"id":"cmpl_1","model":"${cfg.model}","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n`,
              'data: [DONE]\n\n',
            ]),
            { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
          );
        },
        nowMs,
      });

      const sent = attempts[0]!;
      const msgs = sent.messages as Array<Record<string, unknown>>;
      const tools = sent.tools as Array<{ function: Record<string, unknown> }>;

      // 1. max_tokens clamped safely
      expect(sent.max_tokens, `${cfg.provider} max_tokens`).toBe(cfg.expectMaxTokens);
      // 2. role: developer normalized
      expect(msgs[0]?.role, `${cfg.provider} developer role`).toBe(
        cfg.expectDeveloperPreserved ? 'developer' : 'system',
      );
      // 3. Multi-block text-only arrays flattened across ALL roles when no cache_control preserved
      expect(msgs[0]?.content, `${cfg.provider} system content`).toBe('Follow repo conventions.');
      expect(msgs[1]?.content, `${cfg.provider} multi-text user content`).toBe(
        '<system-reminder>Check tests</system-reminder>\n\nInspect router.ts',
      );
      expect(msgs[3]?.content, `${cfg.provider} multi-text tool content`).toBe('line1\n\nline2');
      // 4. reasoning_content stripped on ALL providers
      expect(msgs[2]?.reasoning_content, `${cfg.provider} reasoning_content`).toBeUndefined();
      // 5. assistant.content: null coerced on strict providers
      expect(msgs[2]?.content, `${cfg.provider} null assistant content`).toBe(
        cfg.expectNullAssistantCoerced ? '' : null,
      );
      // 6. Empty tool_calls: [] stripped
      expect(msgs[4]?.tool_calls, `${cfg.provider} empty tool_calls`).toBeUndefined();
      // 7. tools[].function.strict gated + parameters defaulted
      expect(tools[0]?.function.parameters).toEqual({ type: 'object', properties: {} });
      if (cfg.expectStrictTool) {
        expect(tools[0]?.function.strict, `${cfg.provider} strict`).toBe(true);
      } else {
        expect(tools[0]?.function.strict, `${cfg.provider} strict`).toBeUndefined();
      }
      // 8. stream_options gated
      if (cfg.expectStreamOptions) {
        expect(sent.stream_options, `${cfg.provider} stream_options`).toEqual({ include_usage: true });
      } else {
        expect(sent.stream_options, `${cfg.provider} stream_options`).toBeUndefined();
      }
      // 9. reasoning_effort gated
      if (cfg.expectReasoningEffort) {
        expect(sent.reasoning_effort, `${cfg.provider} reasoning_effort`).toBe('high');
      } else {
        expect(sent.reasoning_effort, `${cfg.provider} reasoning_effort`).toBeUndefined();
      }
      // 10. seed / user gated
      if (cfg.expectSeedAndUser) {
        expect(sent.seed, `${cfg.provider} seed`).toBe(123);
        expect(sent.user, `${cfg.provider} user`).toBe('usr_abc');
      } else {
        expect(sent.seed, `${cfg.provider} seed`).toBeUndefined();
        expect(sent.user, `${cfg.provider} user`).toBeUndefined();
      }
      // 11. Only downgrade after an explicit rejection on this route.
      expect(attempts, cfg.provider).toHaveLength(cfg.expectJsonSchemaDowngraded ? 2 : 1);
      if (cfg.expectJsonSchemaDowngraded) {
        expect(attempts[1]!.response_format, cfg.provider).toEqual({ type: 'json_object' });
      }
      expect(sent.response_format, `${cfg.provider} response_format`).toEqual({
        type: 'json_schema',
        json_schema: { name: 'out', schema: { type: 'object' } },
      });
    }

    // Extra check: Cloudflare omitted max_tokens defaults to 4096, tool_choice omitted when tools absent,
    // Requesty nemotron-3-nano-omni caps at 20480, and Mistral remaps non-9-char tool_call_id deterministically!
    let cfDefaultBody: Record<string, unknown> = {};
    await invokeOpenAiCompat({
      provider: 'cloudflare-workers-ai',
      upstreamModelId: '@cf/qwen/qwen3.8-27b',
      servedModelId: 'qwen/qwen3.8-27b',
      apiKey: cfKey,
      maxOutputTokens: 16_384,
      request: {
        model: 'qwen/qwen3.8-27b',
        messages: [{ role: 'user', content: 'No max_tokens and orphan tool_choice' }],
        stream: false,
        tool_choice: 'auto',
      },
      fetchImpl: async (_url, init) => {
        cfDefaultBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return makeOkCompletion('@cf/qwen/qwen3.8-27b');
      },
      nowMs,
    });
    expect(cfDefaultBody.max_tokens).toBe(4096);
    expect(cfDefaultBody.tool_choice).toBeUndefined();

    let reqNanoBody: Record<string, unknown> = {};
    await invokeOpenAiCompat({
      provider: 'requesty',
      upstreamModelId: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
      servedModelId: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      apiKey: 'rqsty-test',
      maxOutputTokens: 65_536,
      request: {
        model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
        messages: [{ role: 'user', content: 'hi' }],
        stream: false,
        max_tokens: 64_000,
      },
      fetchImpl: async (_url, init) => {
        reqNanoBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return makeOkCompletion('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning');
      },
      nowMs,
    });
    expect(reqNanoBody.max_tokens).toBe(20_480);

    let mistralBody: Record<string, unknown> = {};
    await invokeOpenAiCompat({
      provider: 'openrouter',
      upstreamModelId: 'mistralai/mistral-small-3.2:free',
      servedModelId: 'mistralai/mistral-small-3.2:free',
      apiKey: 'sk-or-v1-mistral',
      request: {
        model: 'mistralai/mistral-small-3.2:free',
        stream: false,
        tools: [{ type: 'function', function: { name: 'lookup', strict: true } }],
        messages: [
          { role: 'user', content: 'Look up status' },
          {
            role: 'assistant',
            content: null,
            tool_calls: [
              { id: 'toolu_01VeryLongClaudeToolId_999', type: 'function', function: { name: 'lookup', arguments: '{}' } },
              { id: 'call_gem_0', type: 'function', function: { name: 'lookup', arguments: '{}' } },
            ],
          },
          { role: 'tool', tool_call_id: 'toolu_01VeryLongClaudeToolId_999', content: 'ok1' },
          { role: 'tool', tool_call_id: 'call_gem_0', content: 'ok2' },
        ],
      },
      fetchImpl: async (_url, init) => {
        mistralBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return makeOkCompletion('mistralai/mistral-small-3.2:free');
      },
      nowMs,
    });
    const mMsgs = mistralBody.messages as Array<{
      content: unknown;
      tool_calls?: Array<{ id: string }>;
      tool_call_id?: string;
    }>;
    const id0 = mMsgs[1]!.tool_calls![0]!.id;
    const id1 = mMsgs[1]!.tool_calls![1]!.id;
    expect(id0).toMatch(/^[a-zA-Z0-9]{9}$/);
    expect(id1).toMatch(/^[a-zA-Z0-9]{9}$/);
    expect(id0).not.toBe(id1);
    expect(mMsgs[2]!.tool_call_id).toBe(id0);
    expect(mMsgs[3]!.tool_call_id).toBe(id1);
    expect(mMsgs[1]!.content).toBe('');
    expect((mistralBody.tools as Array<{ function: { strict?: boolean } }>)[0]!.function.strict).toBeUndefined();
  });

  it('extracts Cloudflare/Cohere/NIM/OpenRouter errors, maps HTTP 400 balance errors -> 402, catches invalid JSON -> 502, and fails over OpenRouter HTTP 200 {error} envelopes', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_err_envelopes_1';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_err_env' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const nowMs = Date.parse('2026-12-23T00:10:00.000Z');

    // 1. Cloudflare errors[] extraction
    await expect(
      invokeOpenAiCompat({
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/qwen/qwen3.8-27b',
        servedModelId: 'qwen/qwen3.8-27b',
        apiKey: '0123456789abcdef0123456789abcdef:cf_secret_tok',
        request: { model: 'qwen/qwen3.8-27b', messages: [{ role: 'user', content: 'hi' }], stream: false },
        fetchImpl: async () =>
          new Response(JSON.stringify({ success: false, errors: [{ code: 7000, message: 'Neuron quota exceeded' }] }), {
            status: 429,
          }),
        nowMs,
      }),
    ).rejects.toMatchObject({ status: 429, message: expect.stringContaining('Neuron quota exceeded') });

    // 2. Cohere top-level message + NVIDIA NIM detail + HTTP 400 balance -> 402 + Invalid JSON -> 502
    await expect(
      invokeOpenAiCompat({
        provider: 'cohere',
        upstreamModelId: 'command-a-plus-05-2026',
        servedModelId: 'cohere/command-a-plus-05-2026',
        apiKey: 'cohere-key',
        request: { model: 'cohere/command-a-plus-05-2026', messages: [{ role: 'user', content: 'hi' }], stream: false },
        fetchImpl: async () =>
          new Response(JSON.stringify({ message: 'invalid api token' }), { status: 401 }),
        nowMs,
      }),
    ).rejects.toMatchObject({ status: 401, message: 'invalid api token' });

    await expect(
      invokeOpenAiCompat({
        provider: 'nvidia-nim',
        upstreamModelId: 'moonshotai/kimi-k3.1-pro',
        servedModelId: 'moonshotai/kimi-k3.1-pro',
        apiKey: 'nvapi-key',
        request: { model: 'moonshotai/kimi-k3.1-pro', messages: [{ role: 'user', content: 'hi' }], stream: false },
        fetchImpl: async () =>
          new Response(JSON.stringify({ detail: 'Model temporarily overloaded on NIM' }), { status: 503 }),
        nowMs,
      }),
    ).rejects.toMatchObject({ status: 503, message: 'Model temporarily overloaded on NIM' });

    await expect(
      invokeOpenAiCompat({
        provider: 'openrouter',
        upstreamModelId: 'z-ai/glm-5.3:free',
        servedModelId: 'z-ai/glm-5.3:free',
        apiKey: 'sk-or-v1-low',
        request: { model: 'z-ai/glm-5.3:free', messages: [{ role: 'user', content: 'hi' }], stream: false },
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: {
                message: 'Provider error',
                metadata: { raw: 'Insufficient credits for this request' },
              },
            }),
            { status: 400 },
          ),
        nowMs,
      }),
    ).rejects.toMatchObject({ status: 402, code: 'upstream_402_balance_exhausted' });

    await expect(
      invokeOpenAiCompat({
        provider: 'groq',
        upstreamModelId: 'qwen/qwen3.8-27b',
        servedModelId: 'qwen/qwen3.8-27b',
        apiKey: 'gsk_key',
        request: { model: 'qwen/qwen3.8-27b', messages: [{ role: 'user', content: 'hi' }], stream: false },
        fetchImpl: async () => new Response('<html>502 Bad Gateway</html>', { status: 200 }),
        nowMs,
      }),
    ).rejects.toMatchObject({ status: 502, code: 'invalid_upstream_json' });

    // 3. End-to-end router failover on OpenRouter HTTP 200 `{ error: { code: 429, ... } }` -> Vaaya 200!
    const app = createGatewayApp({
      now: () => nowMs,
      resolveUserCredentials: async () => [
        { provider: 'openrouter', keyLabel: 'primary', apiKey: 'sk-or-v1-200err', quotaSource: 'oauth-openrouter' },
        { provider: 'vaaya', keyLabel: 'primary', apiKey: 'vaaya_sk_backup_key', quotaSource: 'byok' },
      ],
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes('openrouter.ai')) {
          return new Response(
            JSON.stringify({
              error: {
                code: 429,
                message: 'Provider returned error',
                metadata: { raw: 'Upstream rate limit hit' },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return makeOkCompletion('google/gemma-4-26b-a4b-it:free', 'Recovered from OpenRouter HTTP 200 error!');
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
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'google/gemma-4-26b-a4b-it:free',
          messages: [{ role: 'user', content: 'recover from 200 error' }],
        }),
      },
      env,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');
    expect(res.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
  });

  it('fails over cleanly on 413 (Groq->Cloudflare), 404 (Requesty->NIM), 400 (provider rejected), 401 (expired key), and 408 without writing global cooldowns on 4xx, and returns honest 402 on balance-exhausted cooldowns', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_router_4xx_failover';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_4xx_failover' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const cfKey = '0123456789abcdef0123456789abcdef:cf_failover_tok_99';
    const nowMs = Date.parse('2026-12-23T00:15:00.000Z');
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    let failureStatus: 413 | 404 | 400 | 401 | 408 = 413;
    const app = createGatewayApp({
      now: () => nowMs,
      sleepImpl: async () => {},
      resolveUserCredentials: async () => [
        { provider: 'groq', keyLabel: 'primary', apiKey: 'gsk_groq_1', quotaSource: 'byok' },
        { provider: 'cloudflare-workers-ai', keyLabel: 'primary', apiKey: cfKey, quotaSource: 'byok' },
        { provider: 'requesty', keyLabel: 'primary', apiKey: 'rqsty_1', quotaSource: 'byok' },
        { provider: 'nvidia-nim', keyLabel: 'primary', apiKey: 'nvapi_1', quotaSource: 'byok' },
        { provider: 'vaaya', keyLabel: 'primary', apiKey: 'vaaya_sk_expired', quotaSource: 'byok' },
        { provider: 'google-ai-studio', keyLabel: 'primary', apiKey: 'AIza_healthy_google', quotaSource: 'byok' },
      ],
      fetchImpl: async (input, init) => {
        const url = String(input);
        const body = init?.body ? (JSON.parse(String(init.body)) as { model?: string }) : {};
        if (url.includes('api.groq.com') && failureStatus === 413) {
          return new Response(JSON.stringify({ error: { message: 'Request too large for 8000 TPM' } }), { status: 413 });
        }
        if (url.includes('router.requesty.ai') && (failureStatus === 404 || failureStatus === 400 || failureStatus === 408)) {
          return new Response(JSON.stringify({ error: { message: `Requesty ${failureStatus}` } }), { status: failureStatus });
        }
        if (url.includes('vaaya.ai') && failureStatus === 401) {
          return new Response(JSON.stringify({ error: { message: 'Token expired' } }), { status: 401 });
        }
        if (url.includes('generativelanguage.googleapis.com')) {
          const gemModel = url.split('/models/')[1]?.split(':')[0] ?? 'gemini-4-hydrogen';
          return new Response(
            JSON.stringify({
              modelVersion: gemModel,
              candidates: [{ content: { role: 'model', parts: [{ text: 'Gemini backup ok' }] }, finishReason: 'STOP' }],
              usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return makeOkCompletion(body.model ?? 'ok');
      },
    });

    // 1. 413 on Groq -> Cloudflare Workers AI (0 DO cooldown!)
    failureStatus = 413;
    const ctx1 = createMockExecutionContext();
    const res413 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'qwen/qwen3.8-27b', messages: [{ role: 'user', content: 'big payload' }] }),
      },
      env,
      ctx1.executionCtx,
    );
    await ctx1.flushWaitUntil();
    expect(res413.status).toBe(200);
    expect(res413.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(res413.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe('upstream_413_payload_too_large');
    expect(await getActiveProviderCooldowns(env, { userId: 'user_4xx_failover', nowMs })).toHaveLength(0);

    // 2. 404 on Requesty -> NVIDIA NIM (0 DO cooldown!)
    failureStatus = 404;
    const ctx2 = createMockExecutionContext();
    const res404 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'requesty',
        },
        body: JSON.stringify({ model: 'nvidia/nemotron-3.5-lightning:free', messages: [{ role: 'user', content: 'hi' }] }),
      },
      env,
      ctx2.executionCtx,
    );
    await ctx2.flushWaitUntil();
    expect(res404.status).toBe(200);
    expect(res404.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(res404.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe('upstream_404_route_unavailable');
    expect(await getActiveProviderCooldowns(env, { userId: 'user_4xx_failover', nowMs })).toHaveLength(0);

    // 3. 400 provider rejection on Requesty -> NVIDIA NIM (0 DO cooldown!)
    failureStatus = 400;
    const res400 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'requesty',
        },
        body: JSON.stringify({ model: 'nvidia/nemotron-3.5-lightning:free', messages: [{ role: 'user', content: 'hi' }] }),
      },
      env,
    );
    expect(res400.status).toBe(200);
    expect(res400.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(res400.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe('upstream_400_provider_rejected');

    // 4. 401 expired Vaaya token on deepseek/deepseek-v4.1-flash-1017:never-stop -> fails over to Google AI Studio!
    failureStatus = 401;
    const res401 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'deepseek/deepseek-v4.1-flash-1017:never-stop', messages: [{ role: 'user', content: 'hi' }] }),
      },
      env,
    );
    expect(res401.status).toBe(200);
    expect(res401.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('google-ai-studio');
    expect(res401.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe('upstream_401_key_invalid');

    // 5. 408 timeout on Requesty -> NVIDIA NIM + records DO cooldown
    failureStatus = 408;
    const ctx5 = createMockExecutionContext();
    const res408 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'requesty',
        },
        body: JSON.stringify({ model: 'nvidia/nemotron-3.5-lightning:free', messages: [{ role: 'user', content: 'hi' }] }),
      },
      env,
      ctx5.executionCtx,
    );
    await ctx5.flushWaitUntil();
    expect(res408.status).toBe(200);
    expect(res408.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(res408.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe('upstream_408_timeout');

    // 6. Full BALANCE_EXHAUSTED_COOLDOWN_REASON blocks cleanly with honest HTTP 402 (NOT "in 429 cooldown"!)
    const balUserKey = 'wsl_live_bal_cooldown_402';
    await seedApiKeyInKv(kv, balUserKey, { id: 'key_bal_cd', userId: 'user_bal_cd' });
    await setProviderCooldown(env, {
      userId: 'user_bal_cd',
      provider: 'openrouter',
      keyLabel: 'primary',
      durationSeconds: 900,
      reason: BALANCE_EXHAUSTED_COOLDOWN_REASON,
      nowMs,
    });

    const balApp = createGatewayApp({
      now: () => nowMs,
      resolveUserCredentials: async () => [
        { provider: 'openrouter', keyLabel: 'primary', apiKey: 'sk-or-v1-zero', quotaSource: 'oauth-openrouter' },
      ],
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { model: string };
        return makeOkCompletion(body.model, 'should be cooled');
      },
    });

    const glmBlocked = await balApp.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${balUserKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'z-ai/glm-5.3:free', messages: [{ role: 'user', content: 'hi' }] }),
      },
      env,
    );
    expect(glmBlocked.status).toBe(402);
    const glmErr = (await glmBlocked.json()) as { error: { code: string; message: string } };
    expect(glmErr.error.code).toBe('all_provider_routes_balance_exhausted');
    expect(glmErr.error.message).toContain('402 balance-exhausted cooldown');
    expect(glmErr.error.message).not.toContain('429 cooldown');
  });

  it('prefers frontier flagships on wireseal/auto, wireseal/auto-code, and standard wireseal/never-stop while reserving Groq for trivial offload', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_free_daily_first';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_free_daily_first' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    let groqHits = 0;
    const app = createGatewayApp({
      now: () => Date.parse('2026-12-23T00:20:00.000Z'),
      resolveUserCredentials: async () => [
        { provider: 'groq', keyLabel: 'primary', apiKey: 'gsk_groq_fast_pool', quotaSource: 'byok' },
        { provider: 'openrouter', keyLabel: 'primary', apiKey: 'sk-or-v1-daily-reset', quotaSource: 'oauth-openrouter' },
      ],
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.includes('api.groq.com')) groqHits++;
        const body = JSON.parse(String(init?.body)) as { model: string };
        return makeOkCompletion(body.model, 'daily reset flagship ok');
      },
    });

    // 1. wireseal/auto-code frontier -> OpenRouter flagship
    const autoCodeFrontier = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'wireseal/auto-code',
          messages: [{ role: 'user', content: 'Analyze this race condition and refactor src/router.ts:\ndiff --git a/src/router.ts b/src/router.ts' }],
        }),
      },
      env,
    );
    expect(autoCodeFrontier.status).toBe(200);
    expect(autoCodeFrontier.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('openrouter');

    // 2. wireseal/auto frontier -> OpenRouter flagship
    const autoFrontier = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'wireseal/auto',
          messages: [{ role: 'user', content: 'Prove formally why Paxos guarantees safety under async message delays.' }],
        }),
      },
      env,
    );
    expect(autoFrontier.status).toBe(200);
    expect(autoFrontier.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('openrouter');

    // 3. wireseal/never-stop standard code turn -> OpenRouter flagship
    const neverStopStandard = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'wireseal/never-stop',
          messages: [{ role: 'user', content: 'Fix this helper:\n```ts\nconst add = (a: number, b: number) => a - b;\n```' }],
        }),
      },
      env,
    );
    expect(neverStopStandard.status).toBe(200);
    expect(neverStopStandard.headers.get(WIRESEAL_HEADERS.ROUTE_TIER)).toBe('standard');
    expect(neverStopStandard.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('openrouter');
    expect(groqHits).toBe(0);
  });

  it('keeps Safe-Egress immune to repeated tool-name chunks (vLLM/Cloudflare/Vaaya) AND fixes live Requesty Array pricing + OpenRouter :free endpoints lookup', async () => {
    // 1. Safe-Egress repeated full tool name on subsequent argument chunks MUST NOT corrupt to "read_fileread_file"
    const repeatedStream = createSafeEgressOpenAiSseStream({
      source: createSseStream([
        'data: {"id":"cmpl_vllm","model":"qwen/qwen3.8-27b","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"read_file","arguments":""}}]},"finish_reason":null}]}\n\n',
        'data: {"id":"cmpl_vllm","model":"qwen/qwen3.8-27b","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"name":"read_file","arguments":"{\\"path\\":\\"src/"}}]},"finish_reason":null}]}\n\n',
        'data: {"id":"cmpl_vllm","model":"qwen/qwen3.8-27b","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"name":"read_file","arguments":"router.ts\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
        'data: [DONE]\n\n',
      ]),
      declaredTools: new Set(['read_file']),
      receiptId: 'rcpt_vllm_repeat_ok',
      upstreamModelRequested: 'qwen/qwen3.8-27b',
      canonicalModelId: 'qwen/qwen3.8-27b',
    });
    const outText = await new Response(repeatedStream.readable).text();
    const report = await repeatedStream.reportPromise;
    expect(outText).not.toContain('upstream_forged_tool_call_blocked');
    expect(outText).toContain('router.ts');
    expect(report.toolCallSafety).toBe('schema-valid');
    expect(report.blockedToolNames).toEqual([]);

    // 2. Requesty JSON Array pricing extraction (live Requesty format!)
    const liveRequestyIds = extractLiveRequestyFreeIds({
      data: [
        {
          id: 'nvidia/nemotron-3.5-lightning-30b-a3b',
          pricing: [{ input_price: 0, output_price: 0 }],
        },
        {
          id: 'google/gemma-4-31b-it',
          pricing: [
            { type: 'input', price: '0' },
            { type: 'output', price: '0' },
          ],
        },
        {
          id: 'free/empty-array-with-top-level',
          pricing: [],
          input_price: 0,
          output_price: 0,
        },
        {
          id: 'paid/array-model',
          pricing: [{ input_price: 0.0005, output_price: 0.0015 }],
        },
        {
          id: 'untrusted/empty-array-no-prices',
          pricing: [],
        },
      ],
    });
    expect(liveRequestyIds).toEqual([
      'nvidia/nemotron-3.5-lightning-30b-a3b',
      'google/gemma-4-31b-it',
      'free/empty-array-with-top-level',
    ]);

    // 3. OpenRouter /endpoints tries exact `:free` ID FIRST, falling back to stripped ID on 404!
    const fetchedEndpointUrls: string[] = [];
    const syncRes = await fetchLiveMultiProviderCatalogSync({
      env: createBaseTestEnv({ GATEWAY_KV: new MockKVNamespace() }),
      nowMs: Date.parse('2026-12-23T00:25:00.000Z'),
      fetchImpl: async (input) => {
        const url = String(input);
        if (url === OPENROUTER_MODELS_API_URL) {
          return new Response(
            JSON.stringify({
              data: [
                { id: 'scaledown/toolcall:free', pricing: { prompt: '0', completion: '0' } },
                { id: 'z-ai/glm-5.3:free', pricing: { prompt: '0', completion: '0' } },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/endpoints')) {
          fetchedEndpointUrls.push(url);
          // scaledown/toolcall:free ONLY exists WITH :free (returns 404 without :free!)
          if (url.endsWith('/scaledown/toolcall:free/endpoints')) {
            return new Response(
              JSON.stringify({ data: { endpoints: [{ quantization: 'fp8', uptime_last_30m: 99.5 }] } }),
              { status: 200 },
            );
          }
          // z-ai/glm-5.3:free returns 404 on :free and succeeds on stripped fallback!
          if (url.endsWith('/z-ai/glm-5.3/endpoints')) {
            return new Response(
              JSON.stringify({ data: { endpoints: [{ quantization: 'bf16', uptime_last_30m: 99.1 }] } }),
              { status: 200 },
            );
          }
          return new Response('Not found', { status: 404 });
        }
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      },
    });

    expect(fetchedEndpointUrls).toContain(
      'https://openrouter.ai/api/v1/models/scaledown/toolcall:free/endpoints',
    );
    expect(fetchedEndpointUrls).not.toContain(
      'https://openrouter.ai/api/v1/models/scaledown/toolcall/endpoints',
    );
    expect(fetchedEndpointUrls).toContain(
      'https://openrouter.ai/api/v1/models/z-ai/glm-5.3:free/endpoints',
    );
    expect(fetchedEndpointUrls).toContain(
      'https://openrouter.ai/api/v1/models/z-ai/glm-5.3/endpoints',
    );
    expect(syncRes.quantization['scaledown/toolcall:free']?.fp8PlusPct).toBe(100);
    expect(syncRes.quantization['z-ai/glm-5.3:free']?.fp8PlusPct).toBe(100);
  });
});
