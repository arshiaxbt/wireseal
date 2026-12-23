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
  PARTIAL_BALANCE_COOLDOWN_REASON,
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

describe('Provider Compatibility, Pollinations 402 Pre-Auth Safety, Router Failover & Safe-Egress Torture Suite', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetModelStatusCacheForTests();
    resetSigningKeyCacheForTests();
  });

  it('prevents Pollinations $1.9809 402 pre-auth explosion: always sets Pollen-safe max_tokens, strips unsupported model params, and retries once at max_tokens=1024 on tight-budget 402', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const nowMs = Date.parse('2026-12-23T00:00:00.000Z');

    // 1. gpt-6.2-astra with OMITTED max_tokens AND Claude Code max_tokens=64000 -> BOTH cap to 4096 (<= $0.123 reserve!)
    //    AND strip temperature, top_p, stop, seed!
    for (const reqMaxTokens of [undefined, 64_000]) {
      capturedBodies.length = 0;
      await invokeOpenAiCompat({
        provider: 'pollinations-byop',
        upstreamModelId: 'openai/gpt-6.2-astra',
        servedModelId: 'openai/gpt-6.2-astra',
        apiKey: 'sk_poll_starter_25c',
        maxOutputTokens: 131_072,
        outputPricePer1M: 30,
        request: {
          model: 'openai/gpt-6.2-astra',
          messages: [{ role: 'user', content: 'Design a lock-free queue.' }],
          stream: false,
          ...(reqMaxTokens !== undefined ? { max_tokens: reqMaxTokens } : {}),
          temperature: 0.7,
          top_p: 0.9,
          stop: ['DONE'],
          seed: 42,
        },
        fetchImpl: async (_url, init) => {
          capturedBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
          return makeOkCompletion('openai/gpt-6.2-astra', 'safe astra reply');
        },
        nowMs,
      });
      const body = capturedBodies[0]!;
      expect(body.max_tokens).toBe(4096);
      expect(body.temperature).toBeUndefined();
      expect(body.top_p).toBeUndefined();
      expect(body.stop).toBeUndefined();
      expect(body.seed).toBeUndefined();
    }

    // 2. Model-specific Pollinations caps & unsupported param stripping across all tiers
    const modelExpectations: Array<{
      model: string;
      expectedCap: number;
      stripped: string[];
      kept: string[];
    }> = [
      {
        model: 'openai/gpt-6-astra',
        expectedCap: 4096,
        stripped: ['temperature', 'top_p', 'stop', 'seed'],
        kept: [],
      },
      {
        model: 'moonshotai/kimi-k3',
        expectedCap: 8192,
        stripped: ['top_p', 'seed'],
        kept: ['temperature', 'stop'],
      },
      {
        model: 'moonshotai/kimi-k3.1-pro',
        expectedCap: 12288,
        stripped: ['temperature', 'top_p', 'seed'],
        kept: ['stop'],
      },
      {
        model: 'openai/gpt-6.2-sol',
        expectedCap: 16384,
        stripped: ['temperature', 'top_p', 'stop', 'seed'],
        kept: [],
      },
      {
        model: 'x-ai/grok-4.7',
        expectedCap: 16384,
        stripped: ['stop'],
        kept: ['temperature', 'top_p', 'seed'],
      },
      {
        model: 'x-ai/grok-4.20',
        expectedCap: 16384,
        stripped: ['temperature', 'top_p', 'stop', 'seed'],
        kept: [],
      },
      {
        model: 'meta/muse-spark-open',
        expectedCap: 16384,
        stripped: ['seed', 'response_format'],
        kept: ['temperature', 'top_p', 'stop'],
      },
    ];

    for (const spec of modelExpectations) {
      let sentBody: Record<string, unknown> = {};
      await invokeOpenAiCompat({
        provider: 'pollinations-byop',
        upstreamModelId: spec.model,
        servedModelId: spec.model,
        apiKey: 'sk_poll_matrix_key',
        maxOutputTokens: 131_072,
        request: {
          model: spec.model,
          messages: [{ role: 'user', content: 'test' }],
          stream: false,
          max_tokens: 64_000,
          temperature: 0.5,
          top_p: 0.95,
          stop: ['END'],
          seed: 7,
          response_format: { type: 'json_object' },
        },
        fetchImpl: async (_url, init) => {
          sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return makeOkCompletion(spec.model);
        },
        nowMs,
      });
      expect(sentBody.max_tokens, spec.model).toBe(spec.expectedCap);
      for (const field of spec.stripped) {
        expect(sentBody[field], `${spec.model} should strip ${field}`).toBeUndefined();
      }
      for (const field of spec.kept) {
        expect(sentBody[field], `${spec.model} should keep ${field}`).toBeDefined();
      }
    }

    // 3. In-flight 402 tight-budget retry: remaining $0.05 balance fails at 4096 ($0.123),
    //    immediately retries ONCE at max_tokens=1024 ($0.031) and succeeds 200!
    const retryMaxTokensSeen: number[] = [];
    const tightResult = await invokeOpenAiCompat({
      provider: 'pollinations-byop',
      upstreamModelId: 'openai/gpt-6.2-astra',
      servedModelId: 'openai/gpt-6.2-astra',
      apiKey: 'sk_poll_low_5c',
      maxOutputTokens: 131_072,
      outputPricePer1M: 30,
      request: {
        model: 'openai/gpt-6.2-astra',
        messages: [{ role: 'user', content: 'Quick answer please.' }],
        stream: false,
        max_tokens: 32_000,
      },
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { max_tokens: number };
        retryMaxTokensSeen.push(body.max_tokens);
        if (body.max_tokens > 1024) {
          return new Response(
            JSON.stringify({
              error: {
                message: 'This request needs about $0.1230, which is more than your balance of $0.0500.',
              },
            }),
            { status: 402, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return makeOkCompletion('openai/gpt-6.2-astra', 'Rescued at 1024 max_tokens!');
      },
      nowMs,
    });
    expect(retryMaxTokensSeen).toEqual([4096, 1024]);
    expect(tightResult.stream).toBe(false);
    if (!tightResult.stream) {
      expect(tightResult.completion.choices[0]?.message.content).toBe('Rescued at 1024 max_tokens!');
    }

    // 4. Explicit $0.00 balance does NOT waste a retry and throws UpstreamHttpError(402)
    let zeroBalanceAttempts = 0;
    await expect(
      invokeOpenAiCompat({
        provider: 'pollinations-byop',
        upstreamModelId: 'openai/gpt-6.2-astra',
        servedModelId: 'openai/gpt-6.2-astra',
        apiKey: 'sk_poll_zero',
        maxOutputTokens: 131_072,
        outputPricePer1M: 30,
        request: {
          model: 'openai/gpt-6.2-astra',
          messages: [{ role: 'user', content: 'Zero balance' }],
          stream: false,
          max_tokens: 4096,
        },
        fetchImpl: async () => {
          zeroBalanceAttempts++;
          return new Response(
            JSON.stringify({
              error: {
                message: 'This request needs about $0.1230, which is more than your balance of $0.0000.',
              },
            }),
            { status: 402, headers: { 'Content-Type': 'application/json' } },
          );
        },
        nowMs,
      }),
    ).rejects.toMatchObject({ status: 402, code: 'upstream_402_balance_exhausted' });
    expect(zeroBalanceAttempts).toBe(1);
  });

  it('sanitizes all 11 OpenAI-compat providers cleanly (developer->system, reasoning_content stripped, multi-text flattened, tools.strict stripped, Mistral 9-char tool_call_id, provider param gating, max_tokens clamping)', async () => {
    const nowMs = Date.parse('2026-12-23T00:05:00.000Z');
    const cfKey = '0123456789abcdef0123456789abcdef:cf_tok_1234567890';
    const zaiKey = '0123456789abcdef0123456789abcdef.ZaiSecretToken123456';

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
        provider: 'pollinations-byop',
        model: 'openai/gpt-6.2-sol',
        apiKey: 'sk_poll_test_key',
        maxOut: 131_072,
        expectStreamOptions: true,
        expectReasoningEffort: true,
        expectSeedAndUser: false, // gpt-6* strips seed; user is still allowed (tested separately below)
        expectStrictTool: true,
        expectDeveloperPreserved: true,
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
        provider: 'sambanova',
        model: 'GLM-5.3',
        apiKey: 'samba-test-key',
        maxOut: 32_768,
        expectStreamOptions: true,
        expectReasoningEffort: false,
        expectSeedAndUser: false,
        expectStrictTool: false,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: true,
        expectNullAssistantCoerced: false,
        expectMaxTokens: 32_768,
      },
      {
        provider: 'cloudflare-workers-ai',
        model: '@cf/qwen/qwen-3.8-27b',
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
        provider: 'z-ai',
        model: 'glm-5.3-flash',
        apiKey: zaiKey,
        maxOut: 32_768,
        expectStreamOptions: false,
        expectReasoningEffort: false,
        expectSeedAndUser: false,
        expectStrictTool: false,
        expectDeveloperPreserved: false,
        expectJsonSchemaDowngraded: true,
        expectNullAssistantCoerced: true,
        expectMaxTokens: 32_768,
      },
      {
        provider: 'cohere',
        model: 'command-a-03-2025',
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
      let sent: Record<string, unknown> = {};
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
          sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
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
      } else if (cfg.provider !== 'pollinations-byop') {
        expect(sent.seed, `${cfg.provider} seed`).toBeUndefined();
        expect(sent.user, `${cfg.provider} user`).toBeUndefined();
      } else {
        expect(sent.seed, `${cfg.provider} seed`).toBeUndefined();
      }
      // 11. response_format json_schema downgrade
      if (cfg.expectJsonSchemaDowngraded) {
        expect(sent.response_format, `${cfg.provider} response_format`).toEqual({ type: 'json_object' });
      }
    }

    // Extra check: Cloudflare omitted max_tokens defaults to 4096, tool_choice omitted when tools absent,
    // Requesty nemotron-3-nano-omni caps at 20480, and Mistral remaps non-9-char tool_call_id deterministically!
    let cfDefaultBody: Record<string, unknown> = {};
    await invokeOpenAiCompat({
      provider: 'cloudflare-workers-ai',
      upstreamModelId: '@cf/qwen/qwen-3.8-27b',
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
        return makeOkCompletion('@cf/qwen/qwen-3.8-27b');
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
      provider: 'pollinations-byop',
      upstreamModelId: 'mistralai/mistral-large-4',
      servedModelId: 'mistralai/mistral-large-4',
      apiKey: 'sk_poll_mistral',
      request: {
        model: 'mistralai/mistral-large-4',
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
        return makeOkCompletion('mistralai/mistral-large-4');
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
        upstreamModelId: '@cf/qwen/qwen-3.8-27b',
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
        upstreamModelId: 'command-a-03-2025',
        servedModelId: 'cohere/command-a',
        apiKey: 'cohere-key',
        request: { model: 'cohere/command-a', messages: [{ role: 'user', content: 'hi' }], stream: false },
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

    // 3. End-to-end router failover on OpenRouter HTTP 200 `{ error: { code: 429, ... } }` -> SambaNova 200!
    const app = createGatewayApp({
      now: () => nowMs,
      resolveUserCredentials: async () => [
        { provider: 'openrouter', keyLabel: 'primary', apiKey: 'sk-or-v1-200err', quotaSource: 'oauth-openrouter' },
        { provider: 'sambanova', keyLabel: 'primary', apiKey: 'samba-backup-key', quotaSource: 'byok' },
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
        return makeOkCompletion('GLM-5.3', 'Recovered from OpenRouter HTTP 200 error!');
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
          model: 'z-ai/glm-5.3:free',
          messages: [{ role: 'user', content: 'recover from 200 error' }],
        }),
      },
      env,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('sambanova');
    expect(res.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
  });

  it('fails over cleanly on 413 (Groq->Cloudflare), 404 (Requesty->NIM), 400 (provider rejected), 401 (expired key), and 408 without writing global cooldowns on 4xx, and scopes Pollinations partial-balance 402 cooldowns', async () => {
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
        { provider: 'pollinations-byop', keyLabel: 'primary', apiKey: 'sk_expired_poll', quotaSource: 'oauth-pollinations' },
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
        if (url.includes('gen.pollinations.ai') && failureStatus === 401) {
          return new Response(JSON.stringify({ error: { message: 'Token expired' } }), { status: 401 });
        }
        if (url.includes('generativelanguage.googleapis.com')) {
          return new Response(
            JSON.stringify({
              modelVersion: 'gemini-helium',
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
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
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
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'nvidia/nemotron-3.5-lightning:free', messages: [{ role: 'user', content: 'hi' }] }),
      },
      env,
    );
    expect(res400.status).toBe(200);
    expect(res400.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(res400.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe('upstream_400_provider_rejected');

    // 4. 401 expired Pollinations token on openai/gpt-6.2-astra:never-stop -> fails over to Google Gemini Helium!
    failureStatus = 401;
    const res401 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'openai/gpt-6.2-astra:never-stop', messages: [{ role: 'user', content: 'hi' }] }),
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
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'nvidia/nemotron-3.5-lightning:free', messages: [{ role: 'user', content: 'hi' }] }),
      },
      env,
      ctx5.executionCtx,
    );
    await ctx5.flushWaitUntil();
    expect(res408.status).toBe(200);
    expect(res408.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(res408.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe('upstream_408_timeout');

    // 6. Scoped Pollinations partial-balance 402 cooldown: high-cost gpt-6.2-astra gets 120s cooldown
    //    returning honest HTTP 402 balance-cooldown error (NOT "in 429 cooldown"!), while cheap gpt-6-luna STILL runs!
    const pollUserKey = 'wsl_live_poll_scoped_402';
    await seedApiKeyInKv(kv, pollUserKey, { id: 'key_poll_scoped', userId: 'user_poll_scoped' });
    await setProviderCooldown(env, {
      userId: 'user_poll_scoped',
      provider: 'pollinations-byop',
      keyLabel: 'primary',
      durationSeconds: 120,
      reason: PARTIAL_BALANCE_COOLDOWN_REASON,
      nowMs,
    });

    const pollApp = createGatewayApp({
      now: () => nowMs,
      resolveUserCredentials: async () => [
        { provider: 'pollinations-byop', keyLabel: 'primary', apiKey: 'sk_poll_2cents', quotaSource: 'oauth-pollinations' },
      ],
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { model: string };
        return makeOkCompletion(body.model, 'cheap model still works!');
      },
    });

    // High-cost Astra is cooled -> returns honest HTTP 402 balance-exhausted cooldown!
    const astraBlocked = await pollApp.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${pollUserKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'openai/gpt-6.2-astra', messages: [{ role: 'user', content: 'hi' }] }),
      },
      env,
    );
    expect(astraBlocked.status).toBe(402);
    const astraErr = (await astraBlocked.json()) as { error: { code: string; message: string } };
    expect(astraErr.error.code).toBe('all_provider_routes_balance_exhausted');
    expect(astraErr.error.message).toContain('402 balance-exhausted cooldown');
    expect(astraErr.error.message).not.toContain('429 cooldown');

    // Cheap gpt-6-luna ($1.60/M < $5/M) bypasses PARTIAL_BALANCE_COOLDOWN_REASON and succeeds 200!
    const lunaOk = await pollApp.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${pollUserKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'openai/gpt-6-luna', messages: [{ role: 'user', content: 'hi' }] }),
      },
      env,
    );
    expect(lunaOk.status).toBe(200);

    // Full BALANCE_EXHAUSTED_COOLDOWN_REASON ($0) blocks ALL models cleanly with honest 402!
    await setProviderCooldown(env, {
      userId: 'user_poll_scoped',
      provider: 'pollinations-byop',
      keyLabel: 'primary',
      durationSeconds: 900,
      reason: BALANCE_EXHAUSTED_COOLDOWN_REASON,
      nowMs,
    });
    const lunaBlocked = await pollApp.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${pollUserKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'openai/gpt-6-luna', messages: [{ role: 'user', content: 'hi' }] }),
      },
      env,
    );
    expect(lunaBlocked.status).toBe(402);
  });

  it('prefers free-daily-reset flagships BEFORE burning finite Pollinations starter Pollen on wireseal/auto, wireseal/auto-code, and standard wireseal/never-stop', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_free_daily_first';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_free_daily_first' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    let pollinationsHits = 0;
    const app = createGatewayApp({
      now: () => Date.parse('2026-12-23T00:20:00.000Z'),
      resolveUserCredentials: async () => [
        { provider: 'pollinations-byop', keyLabel: 'primary', apiKey: 'sk_poll_precious', quotaSource: 'oauth-pollinations' },
        { provider: 'openrouter', keyLabel: 'primary', apiKey: 'sk-or-v1-daily-reset', quotaSource: 'oauth-openrouter' },
      ],
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.includes('pollinations.ai')) pollinationsHits++;
        const body = JSON.parse(String(init?.body)) as { model: string };
        return makeOkCompletion(body.model, 'daily reset flagship ok');
      },
    });

    // 1. wireseal/auto-code frontier -> OpenRouter flagship (0 Pollen burned!)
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

    // 2. wireseal/auto frontier -> OpenRouter flagship (0 Pollen burned!)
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

    // 3. wireseal/never-stop standard code turn -> OpenRouter flagship (0 Pollen burned!)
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
    expect(pollinationsHits).toBe(0);
  });

  it('keeps Safe-Egress immune to repeated tool-name chunks (vLLM/Cloudflare/SambaNova) AND fixes live Requesty Array pricing + OpenRouter :free endpoints lookup', async () => {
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
