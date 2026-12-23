// SPDX-License-Identifier: AGPL-3.0-only
import { WIRESEAL_HEADERS, type WiresealReceipt } from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import {
  AnthropicMessagesRequestSchema,
  anthropicToOpenAiRequest,
  createOpenAiToAnthropicSseStream,
  openAiToAnthropicResponse,
} from '../lib/anthropic-translator.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { createReceiptHashingStream } from '../lib/receipt-stream.js';
import { resetModelStatusCacheForTests } from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import { mapStatusToAnthropicErrorType } from '../routes/messages.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createSseStream,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
  SqliteD1Database,
} from './helpers.js';

interface ParsedSseEvent {
  readonly event: string;
  readonly data: Record<string, unknown>;
}

function parseSseEvents(raw: string): ParsedSseEvent[] {
  const frames = raw.split(/\r?\n\r?\n/).filter((f) => f.trim().length > 0);
  const events: ParsedSseEvent[] = [];
  for (const frame of frames) {
    let eventName = '';
    let dataLine = '';
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      if (line.startsWith('data:')) dataLine = line.slice(5).trim();
    }
    if (eventName && dataLine && dataLine !== '[DONE]') {
      events.push({ event: eventName, data: JSON.parse(dataLine) as Record<string, unknown> });
    }
  }
  return events;
}

describe('Agent Protocol Compatibility Torture Suite (Claude Code 2026, Codex CLI /v1/responses, OpenAI Python SDK /v1/chat/completions)', () => {
  beforeEach(() => {
    resetFallbackQuotaLimiterForTests();
    resetSigningKeyCacheForTests();
    resetModelStatusCacheForTests();
    resetAuthCachesForTests();
  });

  // =========================================================================
  // 1. CLAUDE CODE 2026 & ANTHROPIC /v1/messages TORTURE TESTS
  // =========================================================================
  describe('Anthropic /v1/messages (Claude Code 2026 & SDK parity)', () => {
    it('accepts thinking:{type:"adaptive"}, budget_tokens:0, newer server blocks (server_tool_use/web_search_tool_result/mcp_tool_use/mcp_tool_result/compaction/search_result), and all nullable SDK fields', async () => {
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_claude_code_2026_schema';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_cc_2026' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

      const capturedPayloads: Array<Record<string, unknown>> = [];
      const app = createGatewayApp({
        fetchImpl: async (_input, init) => {
          capturedPayloads.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          return new Response(
            JSON.stringify({
              id: 'chatcmpl_cc2026_1',
              object: 'chat.completion',
              created: 1766400000,
              model: 'z-ai/glm-5.3:free',
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: 'All blocks parsed cleanly.' },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      // Case A: Claude Code 2026 adaptive thinking + server blocks + passthrough metadata/tool_choice
      const resAdaptive = await app.request(
        'http://api.wireseal.dev/v1/messages',
        {
          method: 'POST',
          headers: {
            'x-api-key': rawKey,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-cc2026-key',
          },
          body: JSON.stringify({
            model: 'z-ai/glm-5.3:free',
            max_tokens: 1024,
            thinking: { type: 'adaptive', display: 'summarized' },
            metadata: { user_id: null, session_id: 'cc_sess_123' },
            tool_choice: { type: 'auto', disable_parallel_tool_use: null, custom_flag: true },
            tools: [
              {
                name: 'read_file',
                description: null,
                input_schema: { type: 'object', properties: { path: { type: 'string' } } },
              },
            ],
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'compaction', content: 'Prior turn summary: editing gateway routes.' },
                  {
                    type: 'search_result',
                    title: 'Gateway Docs',
                    source: 'https://docs.wireseal.dev',
                    content: [{ type: 'text', text: 'Use /v1/messages for Claude Code.' }],
                  },
                  { type: 'text', text: 'Continue.' },
                ],
              },
              {
                role: 'assistant',
                content: [
                  {
                    type: 'server_tool_use',
                    id: 'srvtoolu_1',
                    name: 'web_search',
                    input: { query: 'wireseal' },
                  },
                  {
                    type: 'web_search_tool_result',
                    tool_use_id: 'srvtoolu_1',
                    content: [{ type: 'web_search_result', title: 'Wireseal', url: 'https://wireseal.dev' }],
                  },
                  {
                    type: 'mcp_tool_use',
                    id: 'mcptoolu_1',
                    name: 'lookup_issue',
                    server_name: 'github',
                    input: { id: 42 },
                  },
                  {
                    type: 'mcp_tool_result',
                    tool_use_id: 'mcptoolu_1',
                    is_error: false,
                    content: [{ type: 'text', text: 'Issue #42 is open.' }],
                  },
                  { type: 'tool_use', id: 'toolu_null_in', name: 'read_file', input: null },
                ],
              },
              {
                role: 'user',
                content: [
                  { type: 'tool_result', tool_use_id: 'toolu_null_in', content: null },
                  { type: 'text', text: 'Proceed.' },
                ],
              },
            ],
          }),
        },
        env,
      );
      expect(resAdaptive.status).toBe(200);
      const upstreamAdaptive = capturedPayloads[0]!;
      expect(upstreamAdaptive.reasoning_effort).toBe('medium');
      const sentMsgs = upstreamAdaptive.messages as Array<{
        role: string;
        content: unknown;
        tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
      }>;
      // Compaction and search_result text preserved
      expect(JSON.stringify(sentMsgs[0]!.content)).toContain('Prior turn summary: editing gateway routes.');
      expect(JSON.stringify(sentMsgs[0]!.content)).toContain('Use /v1/messages for Claude Code.');
      // Only client tool_use became tool_calls (server_tool_use / mcp_tool_use NOT turned into client tool_calls)
      expect(sentMsgs[1]!.tool_calls).toHaveLength(1);
      expect(sentMsgs[1]!.tool_calls![0]!.id).toBe('toolu_null_in');
      expect(sentMsgs[1]!.tool_calls![0]!.function.arguments).toBe('{}');

      // Case B: Anthropic Python SDK / LiteLLM sending `null` on EVERY optional field + budget_tokens: 0
      const resNulls = await app.request(
        'http://api.wireseal.dev/v1/messages',
        {
          method: 'POST',
          headers: {
            'x-api-key': rawKey,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-cc2026-key',
          },
          body: JSON.stringify({
            model: 'z-ai/glm-5.3:free',
            max_tokens: 256,
            system: null,
            temperature: null,
            top_p: null,
            top_k: null,
            stop_sequences: null,
            metadata: null,
            tools: null,
            tool_choice: null,
            thinking: { type: 'enabled', budget_tokens: 0 },
            stream: null,
            messages: [{ role: 'user', content: 'Hello from Python SDK' }],
          }),
        },
        env,
      );
      expect(resNulls.status).toBe(200);
      const upstreamNulls = capturedPayloads[1]!;
      expect(upstreamNulls.temperature).toBeUndefined();
      expect(upstreamNulls.top_p).toBeUndefined();
      expect(upstreamNulls.stop).toBeUndefined();
      expect(upstreamNulls.tools).toBeUndefined();
      expect(upstreamNulls.tool_choice).toBeUndefined();
      expect(upstreamNulls.reasoning_effort).toBeUndefined();
      expect(upstreamNulls.user).toBeUndefined();

      // Case C: POST /v1/messages/count_tokens accepts adaptive thinking, null optionals, and server blocks
      const resCount = await app.request(
        'http://api.wireseal.dev/v1/messages/count_tokens',
        {
          method: 'POST',
          headers: { 'x-api-key': rawKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'z-ai/glm-5.3:free',
            system: null,
            tools: null,
            tool_choice: null,
            thinking: { type: 'adaptive' },
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'compaction', content: 'Compacted summary' },
                  {
                    type: 'tool_result',
                    tool_use_id: 'toolu_img',
                    content: [
                      {
                        type: 'image',
                        source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' },
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        },
        env,
      );
      expect(resCount.status).toBe(200);
      const countJson = (await resCount.json()) as { input_tokens: number };
      expect(countJson.input_tokens).toBeGreaterThanOrEqual(1024);
    });

    it('extracts tool_result image blocks into trailing role:user image_url parts (never JSON.stringify base64!) and preserves is_error with [Tool Error] prefix', () => {
      const parsed = AnthropicMessagesRequestSchema.parse({
        model: 'z-ai/glm-5.3:free',
        max_tokens: 512,
        messages: [
          {
            role: 'assistant',
            content: [
              { type: 'tool_use', id: 'toolu_ss', name: 'take_screenshot', input: {} },
              { type: 'tool_use', id: 'toolu_sh', name: 'run_shell', input: { cmd: 'false' } },
            ],
          },
          {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'toolu_ss',
                content: [
                  {
                    type: 'image',
                    source: {
                      type: 'base64',
                      media_type: 'image/png',
                      data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk',
                    },
                  },
                ],
              },
              {
                type: 'tool_result',
                tool_use_id: 'toolu_sh',
                is_error: true,
                content: [{ type: 'text', text: 'exit code 1: permission denied' }],
              },
              { type: 'text', text: 'Analyze both results.' },
            ],
          },
        ],
      });

      const openAiReq = anthropicToOpenAiRequest(parsed);
      expect(openAiReq.messages).toHaveLength(4);
      // Tool 1: image-only tool_result gets concise note, ZERO base64 JSON in tool message!
      expect(openAiReq.messages[1]).toEqual({
        role: 'tool',
        tool_call_id: 'toolu_ss',
        content: '[Image attached in follow-up user message]',
      });
      expect(String(openAiReq.messages[1]!.content)).not.toContain('iVBORw0KGgo');
      // Tool 2: is_error: true prefixes [Tool Error]\n
      expect(openAiReq.messages[2]).toEqual({
        role: 'tool',
        tool_call_id: 'toolu_sh',
        content: '[Tool Error]\nexit code 1: permission denied',
      });
      // Trailing user message carries the extracted image_url part AND the user text
      expect(openAiReq.messages[3]).toEqual({
        role: 'user',
        content: [
          {
            type: 'image_url',
            image_url: {
              url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk',
            },
          },
          {
            type: 'text',
            text: 'Analyze both results.',
          },
        ],
      });
    });

    it('streams interleaved parallel tool calls in clean non-overlapping Anthropic SSE order without duplicate "tool" names or corrupted JSON', async () => {
      const interleavedChunks = [
        // Split names & interleaved indices 0, 1, 0, 1, plus repeated full name chunk
        'data: {"id":"chatcmpl_inter","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"toolu_a","type":"function","function":{"name":"read_","arguments":""}},{"index":1,"id":"toolu_b","type":"function","function":{"name":"grep_","arguments":""}}]},"finish_reason":null}]}\n\n',
        'data: {"id":"chatcmpl_inter","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"name":"file","arguments":"{\\"path\\":"}}]},"finish_reason":null}]}\n\n',
        'data: {"id":"chatcmpl_inter","choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"function":{"name":"search","arguments":"{\\"pattern\\":"}}]},"finish_reason":null}]}\n\n',
        'data: {"id":"chatcmpl_inter","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"name":"read_file","arguments":"\\"README.md\\"}"}}]},"finish_reason":null}]}\n\n',
        'data: {"id":"chatcmpl_inter","choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"function":{"name":"grep_search","arguments":"\\"TODO\\"}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":30,"completion_tokens":20}}\n\n',
        'data: [DONE]\n\n',
      ];

      const outStream = createOpenAiToAnthropicSseStream(
        createSseStream(interleavedChunks),
        'z-ai/glm-5.3:free',
        'msg_interleaved_1',
      );
      const sseText = await new Response(outStream).text();
      const events = parseSseEvents(sseText);

      const starts = events.filter((e) => e.event === 'content_block_start');
      const stops = events.filter((e) => e.event === 'content_block_stop');
      expect(starts).toHaveLength(2);
      expect(stops).toHaveLength(2);

      // Verify exact tool metadata (ZERO placeholder "tool" names, ZERO repeated-name corruption!)
      expect(starts[0]!.data.index).toBe(0);
      expect(starts[0]!.data.content_block).toEqual({
        type: 'tool_use',
        id: 'toolu_a',
        name: 'read_file',
        input: {},
      });
      expect(starts[1]!.data.index).toBe(1);
      expect(starts[1]!.data.content_block).toEqual({
        type: 'tool_use',
        id: 'toolu_b',
        name: 'grep_search',
        input: {},
      });

      // Verify strict non-overlapping lifecycle: stop(0) precedes start(1)
      const stop0Idx = events.findIndex((e) => e.event === 'content_block_stop' && e.data.index === 0);
      const start1Idx = events.findIndex((e) => e.event === 'content_block_start' && e.data.index === 1);
      expect(stop0Idx).toBeGreaterThan(0);
      expect(stop0Idx).toBeLessThan(start1Idx);

      // Reconstruct JSON arguments per block index and verify BOTH parse cleanly
      const jsonByIndex = new Map<number, string>();
      for (const ev of events) {
        if (ev.event === 'content_block_delta') {
          const idx = ev.data.index as number;
          const delta = ev.data.delta as { type: string; partial_json?: string };
          if (delta.type === 'input_json_delta' && delta.partial_json) {
            jsonByIndex.set(idx, (jsonByIndex.get(idx) ?? '') + delta.partial_json);
          }
        }
      }
      expect(JSON.parse(jsonByIndex.get(0)!)).toEqual({ path: 'README.md' });
      expect(JSON.parse(jsonByIndex.get(1)!)).toEqual({ pattern: 'TODO' });
    });

    it('fixes "" ?? reasoning bug and extracts reasoning / reasoning_details in BOTH sync and SSE, and preserves mid-stream error types without mislabeling as firewall block', async () => {
      // 1. Sync: reasoning_content: "" falls back to reasoning
      const syncFromReasoning = openAiToAnthropicResponse(
        {
          id: 'chatcmpl_r1',
          object: 'chat.completion',
          created: 1766400000,
          model: 'z-ai/glm-5.3:free',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                reasoning_content: '',
                reasoning: 'Fallback reasoning text.',
                content: 'Answer 1.',
              },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        },
        'z-ai/glm-5.3:free',
      );
      expect(syncFromReasoning.content[0]).toEqual({
        type: 'thinking',
        thinking: 'Fallback reasoning text.',
        signature: '',
      });

      // 2. Sync: reasoning_content: "" and reasoning: "" falls back to reasoning_details
      const syncFromDetails = openAiToAnthropicResponse(
        {
          id: 'chatcmpl_r2',
          object: 'chat.completion',
          created: 1766400000,
          model: 'z-ai/glm-5.3:free',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                reasoning_content: '',
                reasoning: '',
                content: 'Answer 2.',
                ...({
                  reasoning_details: [
                    { type: 'reasoning.text', text: 'Detail step A. ' },
                    { type: 'reasoning.encrypted', data: 'opaque-skip' },
                    { type: 'reasoning.summary', summary: 'Detail step B.' },
                  ],
                } as Record<string, unknown>),
              },
              finish_reason: 'stop',
            },
          ],
        },
        'z-ai/glm-5.3:free',
      );
      expect(syncFromDetails.content[0]).toEqual({
        type: 'thinking',
        thinking: 'Detail step A. Detail step B.',
        signature: '',
      });

      // 3. SSE: reasoning_content: "" falls back to reasoning & reasoning_details
      const sseReasoningOut = await new Response(
        createOpenAiToAnthropicSseStream(
          createSseStream([
            'data: {"id":"chatcmpl_r_sse","choices":[{"index":0,"delta":{"reasoning_content":"","reasoning":"Chunk 1. "},"finish_reason":null}]}\n\n',
            'data: {"id":"chatcmpl_r_sse","choices":[{"index":0,"delta":{"reasoning_content":"","reasoning":"","reasoning_details":[{"type":"reasoning.text","text":"Chunk 2."}]},"finish_reason":null}]}\n\n',
            'data: {"id":"chatcmpl_r_sse","choices":[{"index":0,"delta":{"content":"Done."},"finish_reason":"stop"}]}\n\n',
            'data: [DONE]\n\n',
          ]),
          'z-ai/glm-5.3:free',
        ),
      ).text();
      const reasoningDeltas = parseSseEvents(sseReasoningOut)
        .filter((e) => e.event === 'content_block_delta')
        .map((e) => e.data.delta);
      expect(reasoningDeltas).toEqual([
        { type: 'thinking_delta', thinking: 'Chunk 1. ' },
        { type: 'thinking_delta', thinking: 'Chunk 2.' },
        { type: 'signature_delta', signature: '' },
        { type: 'text_delta', text: 'Done.' },
      ]);

      // 4. Mid-stream upstream 429 error (no code) is NOT mislabeled as upstream_forged_tool_call_blocked!
      const sseErr429 = await new Response(
        createOpenAiToAnthropicSseStream(
          createSseStream([
            'data: {"id":"chatcmpl_e1","choices":[{"index":0,"delta":{"content":"Partial"},"finish_reason":null}]}\n\n',
            'data: {"error":{"type":"rate_limit_error","message":"Upstream 429 mid-stream"}}\n\n',
          ]),
          'z-ai/glm-5.3:free',
        ),
      ).text();
      const errEvents429 = parseSseEvents(sseErr429).filter((e) => e.event === 'error');
      expect(errEvents429).toHaveLength(1);
      expect(errEvents429[0]!.data.error).toEqual({
        type: 'rate_limit_error',
        message: 'Upstream 429 mid-stream',
      });
      expect(sseErr429).not.toContain('upstream_forged_tool_call_blocked');

      // 5. Mid-stream upstream 500 error (no type, no code) defaults to api_error with no forged-tool code!
      const sseErr500 = await new Response(
        createOpenAiToAnthropicSseStream(
          createSseStream(['data: {"error":{"message":"Upstream internal failure"}}\n\n']),
          'z-ai/glm-5.3:free',
        ),
      ).text();
      const errEvents500 = parseSseEvents(sseErr500).filter((e) => e.event === 'error');
      expect(errEvents500).toHaveLength(1);
      expect(errEvents500[0]!.data.error).toEqual({
        type: 'api_error',
        message: 'Upstream internal failure',
      });
    });

    it('maps UpstreamHttpError statuses to exact Anthropic error.type values and returns Anthropic error envelope from index.ts onError & notFound', async () => {
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_anth_err_map';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_err_map' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

      // Direct mapping verification for ALL required HTTP statuses (including 500 & 529)
      const fullMappingTable: Array<[number, string]> = [
        [400, 'invalid_request_error'],
        [401, 'authentication_error'],
        [402, 'rate_limit_error'],
        [403, 'permission_error'],
        [404, 'not_found_error'],
        [429, 'rate_limit_error'],
        [500, 'api_error'],
        [502, 'api_error'],
        [503, 'overloaded_error'],
        [529, 'overloaded_error'],
      ];
      for (const [status, expectedType] of fullMappingTable) {
        expect(mapStatusToAnthropicErrorType(status), `direct map for ${status}`).toBe(expectedType);
      }

      // E2E HTTP verification through POST /v1/messages
      const e2eStatusToExpectedType: Array<[number, string]> = [
        [400, 'invalid_request_error'],
        [401, 'authentication_error'],
        [402, 'rate_limit_error'],
        [403, 'permission_error'],
        [404, 'not_found_error'],
        [429, 'rate_limit_error'],
        [502, 'api_error'],
        [503, 'overloaded_error'],
      ];

      for (const [upstreamStatus, expectedType] of e2eStatusToExpectedType) {
        resetFallbackQuotaLimiterForTests();
        resetModelStatusCacheForTests();
        const app = createGatewayApp({
          fetchImpl: async () =>
            new Response(JSON.stringify({ error: { message: `Upstream ${upstreamStatus}` } }), {
              status: upstreamStatus,
              headers: { 'Content-Type': 'application/json' },
            }),
          sleepImpl: async () => {},
        });
        const env = createBaseTestEnv({
          GATEWAY_KV: kv,
          WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
          WIRESEAL_ED25519_KEY_ID: keyId,
        });

        const ctx = createMockExecutionContext();
        const res = await app.request(
          'http://api.wireseal.dev/v1/messages',
          {
            method: 'POST',
            headers: {
              'x-api-key': rawKey,
              'Content-Type': 'application/json',
              [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-err-map-key',
              'X-Wireseal-Provider': 'openrouter',
            },
            body: JSON.stringify({
              model: 'z-ai/glm-5.3:free',
              max_tokens: 64,
              messages: [{ role: 'user', content: 'hi' }],
            }),
          },
          env,
          ctx.executionCtx,
        );
        await ctx.flushWaitUntil();
        expect(res.status, `status ${upstreamStatus}`).toBe(upstreamStatus);
        const body = (await res.json()) as { type: string; error: { type: string; message: string } };
        expect(body.type, `envelope type for ${upstreamStatus}`).toBe('error');
        expect(body.error.type, `error.type for ${upstreamStatus}`).toBe(expectedType);
      }

      // Unhandled exception in /v1/messages -> index.ts onError returns Anthropic { type: 'error', error: { type: 'api_error', message } }
      const crashingApp = createGatewayApp({
        fetchImpl: async () => {
          throw new Error('Unexpected fetch crash');
        },
        resolveUserCredentials: async () => {
          throw new Error('Unhandled KV explosion');
        },
      });
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      const crashAnthRes = await crashingApp.request(
        'http://api.wireseal.dev/v1/messages',
        {
          method: 'POST',
          headers: { 'x-api-key': rawKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'z-ai/glm-5.3:free',
            max_tokens: 64,
            messages: [{ role: 'user', content: 'hi' }],
          }),
        },
        env,
      );
      expect(crashAnthRes.status).toBe(500);
      const crashAnthBody = (await crashAnthRes.json()) as {
        type: string;
        error: { type: string; message: string };
      };
      expect(crashAnthBody).toEqual({
        type: 'error',
        error: {
          type: 'api_error',
          message: 'Internal gateway error.',
        },
      });

      // Unknown sub-route under /v1/messages returns Anthropic 404 envelope
      const notFoundAnth = await crashingApp.request(
        'http://api.wireseal.dev/v1/messages/unknown_endpoint',
        { method: 'POST' },
        env,
      );
      expect(notFoundAnth.status).toBe(404);
      const nfBody = (await notFoundAnth.json()) as { type: string; error: { type: string } };
      expect(nfBody.type).toBe('error');
      expect(nfBody.error.type).toBe('not_found_error');

      // Non-Anthropic route unhandled error preserves OpenAI error envelope
      const crashOpenAiRes = await crashingApp.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'z-ai/glm-5.3:free',
            messages: [{ role: 'user', content: 'hi' }],
          }),
        },
        env,
      );
      expect(crashOpenAiRes.status).toBe(500);
      const crashOpenAiBody = (await crashOpenAiRes.json()) as {
        type?: string;
        error: { type: string; code: string };
      };
      expect(crashOpenAiBody.type).toBeUndefined();
      expect(crashOpenAiBody.error.type).toBe('server_error');
      expect(crashOpenAiBody.error.code).toBe('internal_error');
    });

    it('does NOT overwrite promptTokens/completionTokens with 0 from Anthropic message_start/message_delta when upstream omits usage (enables byte-estimate fallback)', async () => {
      const anthropicSseWithoutUsage = createOpenAiToAnthropicSseStream(
        createSseStream([
          'data: {"id":"chatcmpl_no_usage","choices":[{"index":0,"delta":{"content":"Hello without usage!"},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ]),
        'z-ai/glm-5.3:free',
        'msg_no_usage',
      );

      const { readable, telemetryPromise } = createReceiptHashingStream({
        source: anthropicSseWithoutUsage,
        startedAtMs: 1000,
        now: () => 1150,
        streamProtocol: 'anthropic',
      });

      const sseBody = await new Response(readable).text();
      const telemetry = await telemetryPromise;
      expect(sseBody).toContain('event: message_start');
      expect(sseBody).toContain('event: message_stop');
      // Must remain null (NOT 0!) so route byte-estimate fallback activates!
      expect(telemetry.promptTokens).toBeNull();
      expect(telemetry.completionTokens).toBeNull();
      expect(telemetry.bytesStreamed).toBeGreaterThan(50);
    });
  });

  // =========================================================================
  // 2. CODEX CLI & OPENAI /v1/responses TORTURE TESTS
  // =========================================================================
  describe('OpenAI /v1/responses (Codex CLI & Responses API parity)', () => {
    it('streams reasoning tokens with full Responses API reasoning events, emits response.in_progress & response.content_part.added, and guards repeated tool names', async () => {
      const kv = new MockKVNamespace();
      const d1 = new SqliteD1Database();
      const rawKey = 'wsl_live_codex_stream_reasoning';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_codex_sse' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

      const app = createGatewayApp({
        fetchImpl: async () =>
          new Response(
            createSseStream([
              'data: {"id":"chatcmpl_codex_1","model":"z-ai/glm-5.3:free","choices":[{"index":0,"delta":{"reasoning_content":"Inspecting "},"finish_reason":null}]}\n\n',
              'data: {"id":"chatcmpl_codex_1","model":"z-ai/glm-5.3:free","choices":[{"index":0,"delta":{"reasoning_content":"","reasoning":"codebase."},"finish_reason":null}]}\n\n',
              'data: {"id":"chatcmpl_codex_1","model":"z-ai/glm-5.3:free","choices":[{"index":0,"delta":{"content":"Let me open it."},"finish_reason":null}]}\n\n',
              'data: {"id":"chatcmpl_codex_1","model":"z-ai/glm-5.3:free","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_rd_1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\":"}}]},"finish_reason":null}]}\n\n',
              // Simulate vLLM/Cloudflare repeating full tool name on subsequent argument chunk!
              'data: {"id":"chatcmpl_codex_1","model":"z-ai/glm-5.3:free","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"name":"read_file","arguments":"\\"index.ts\\"}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":60,"completion_tokens":35,"total_tokens":95}}\n\n',
              'data: [DONE]\n\n',
            ]),
            { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
          ),
      });
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        RECEIPTS_D1: d1,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      const ctx = createMockExecutionContext();
      const res = await app.request(
        'http://api.wireseal.dev/v1/responses',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-codex-sse-key',
          },
          body: JSON.stringify({
            model: 'z-ai/glm-5.3:free',
            stream: true,
            input: 'Inspect index.ts',
            tools: [{ type: 'function', name: 'read_file', parameters: { type: 'object' } }],
          }),
        },
        env,
        ctx.executionCtx,
      );

      expect(res.status).toBe(200);
      const sseText = await res.text();
      await ctx.flushWaitUntil();

      const events = parseSseEvents(sseText);
      const names = events.map((e) => e.event);

      // Required lifecycle events in exact spec order
      expect(names[0]).toBe('response.created');
      expect(names[1]).toBe('response.in_progress');
      expect(names).toContain('response.reasoning_summary_part.added');
      expect(names).toContain('response.reasoning_summary_text.delta');
      expect(names).toContain('response.reasoning_summary_text.done');
      expect(names).toContain('response.reasoning_summary_part.done');
      expect(names).toContain('response.content_part.added');
      expect(names).toContain('response.output_text.delta');
      expect(names).toContain('response.function_call_arguments.delta');
      expect(names).toContain('response.completed');

      // Reasoning deltas emitted both chunks
      const reasoningDeltas = events
        .filter((e) => e.event === 'response.reasoning_summary_text.delta')
        .map((e) => e.data.delta);
      expect(reasoningDeltas).toEqual(['Inspecting ', 'codebase.']);

      // Reasoning output_item.added had type: 'reasoning'
      const reasoningAdded = events.find(
        (e) =>
          e.event === 'response.output_item.added' &&
          (e.data.item as { type: string }).type === 'reasoning',
      );
      expect(reasoningAdded).toBeDefined();

      // Completed response has ordered output: [reasoning, message, function_call] with clean tool name (NOT read_fileread_file!)
      const completed = events.find((e) => e.event === 'response.completed')!;
      const respObj = completed.data.response as {
        status: string;
        incomplete_details: unknown;
        output: Array<{ type: string; name?: string; arguments?: string; summary?: Array<{ text: string }> }>;
      };
      expect(respObj.status).toBe('completed');
      expect(respObj.incomplete_details).toBeNull();
      expect(respObj.output.map((o) => o.type)).toEqual(['reasoning', 'message', 'function_call']);
      expect(respObj.output[0]!.summary![0]!.text).toBe('Inspecting codebase.');
      expect(respObj.output[2]!.name).toBe('read_file');
      expect(JSON.parse(respObj.output[2]!.arguments!)).toEqual({ path: 'index.ts' });
    });

    it('rejects previous_response_id honestly with HTTP 400 previous_response_id_unsupported, converts flat tool_choice, skips non-function tools, joins array function_call_output, maps text.format, and coalesces assistant text+function_call', async () => {
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_codex_schema_torture';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_codex_schema' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

      let capturedUpstreamBody: Record<string, unknown> | null = null;
      const app = createGatewayApp({
        fetchImpl: async (_input, init) => {
          capturedUpstreamBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          return new Response(
            JSON.stringify({
              id: 'chatcmpl_codex_sync',
              object: 'chat.completion',
              created: 1766400000,
              model: 'z-ai/glm-5.3:free',
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: '{"ok":true}' },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 55, completion_tokens: 8, total_tokens: 63 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      // 1. Non-null previous_response_id MUST fail honestly with HTTP 400 previous_response_id_unsupported
      const prevIdRes = await app.request(
        'http://api.wireseal.dev/v1/responses',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-codex-key',
          },
          body: JSON.stringify({
            model: 'z-ai/glm-5.3:free',
            previous_response_id: 'resp_prev_999',
            input: 'Follow up',
          }),
        },
        env,
      );
      expect(prevIdRes.status).toBe(400);
      const prevIdErr = (await prevIdRes.json()) as { error: { code: string; message: string } };
      expect(prevIdErr.error.code).toBe('previous_response_id_unsupported');
      expect(prevIdErr.error.message).toContain('input');

      // 2. Full Codex CLI torture payload: non-function tools, flat tool_choice, array output, null optionals, text.format json_schema, assistant text + function_call coalescing
      const res = await app.request(
        'http://api.wireseal.dev/v1/responses',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-codex-key',
          },
          body: JSON.stringify({
            model: 'z-ai/glm-5.3:free',
            previous_response_id: null,
            instructions: null,
            temperature: null,
            top_p: null,
            max_output_tokens: null,
            user: null,
            reasoning: { effort: 'high', summary: 'auto' },
            text: {
              format: {
                type: 'json_schema',
                name: 'patch_result',
                strict: true,
                schema: {
                  type: 'object',
                  properties: { ok: { type: 'boolean' } },
                  required: ['ok'],
                },
              },
            },
            tools: [
              { type: 'web_search' },
              { type: 'mcp', server_label: 'docs', server_url: 'https://mcp.example.com' },
              { type: 'local_shell' },
              { type: 'apply_patch' },
              { type: 'custom', name: 'my_custom_tool' },
              {
                type: 'function',
                name: 'run_tests',
                description: null,
                parameters: { type: 'object', properties: { filter: { type: 'string' } } },
                strict: null,
              },
            ],
            tool_choice: { type: 'function', name: 'run_tests' },
            input: [
              { role: 'user', content: 'Run unit tests' },
              { type: 'reasoning', id: 'rs_prev_1', summary: [{ type: 'summary_text', text: 'Thinking...' }] },
              {
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'I will run tests now.' }],
              },
              {
                type: 'function_call',
                call_id: 'call_test_1',
                name: 'run_tests',
                arguments: '{"filter":"auth"}',
              },
              {
                type: 'function_call_output',
                call_id: 'call_test_1',
                output: [
                  { type: 'input_text', text: 'PASS src/auth.test.ts' },
                  { type: 'input_text', text: '12 passed' },
                ],
              },
            ],
          }),
        },
        env,
      );

      expect(res.status).toBe(200);
      expect(capturedUpstreamBody).not.toBeNull();

      // Flat tool_choice converted to nested Chat Completions format!
      expect(capturedUpstreamBody!.tool_choice).toEqual({
        type: 'function',
        function: { name: 'run_tests' },
      });

      // Only function tool forwarded (non-function tools skipped cleanly!)
      const sentTools = capturedUpstreamBody!.tools as Array<{ type: string; function: { name: string } }>;
      expect(sentTools).toHaveLength(1);
      expect(sentTools[0]!.function.name).toBe('run_tests');

      // text.format json_schema mapped to response_format!
      expect(capturedUpstreamBody!.response_format).toEqual({
        type: 'json_schema',
        json_schema: {
          name: 'patch_result',
          strict: true,
          schema: {
            type: 'object',
            properties: { ok: { type: 'boolean' } },
            required: ['ok'],
          },
        },
      });

      // Assistant text + function_call coalesced into ONE assistant message with BOTH content & tool_calls!
      const sentMsgs = capturedUpstreamBody!.messages as Array<{
        role: string;
        content: unknown;
        tool_calls?: Array<{ id: string; function: { name: string } }>;
        tool_call_id?: string;
      }>;
      expect(sentMsgs).toEqual([
        { role: 'user', content: 'Run unit tests' },
        {
          role: 'assistant',
          content: 'I will run tests now.',
          tool_calls: [
            {
              id: 'call_test_1',
              type: 'function',
              function: { name: 'run_tests', arguments: '{"filter":"auth"}' },
            },
          ],
        },
        {
          role: 'tool',
          tool_call_id: 'call_test_1',
          content: 'PASS src/auth.test.ts\n12 passed',
        },
      ]);
    });

    it('sets status:"incomplete" + incomplete_details on finish_reason "length" and "content_filter" for BOTH sync and streaming /v1/responses', async () => {
      const kv = new MockKVNamespace();
      const d1 = new SqliteD1Database();
      const rawKey = 'wsl_live_codex_incomplete';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_codex_inc' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

      let mode: 'sync-length' | 'sync-filter' | 'sse-length' = 'sync-length';
      const app = createGatewayApp({
        fetchImpl: async () => {
          if (mode === 'sse-length') {
            return new Response(
              createSseStream([
                'data: {"id":"chatcmpl_inc_sse","model":"z-ai/glm-5.3:free","choices":[{"index":0,"delta":{"content":"Cut off mid-sent"},"finish_reason":null}]}\n\n',
                'data: {"id":"chatcmpl_inc_sse","model":"z-ai/glm-5.3:free","choices":[{"index":0,"delta":{},"finish_reason":"length"}],"usage":{"prompt_tokens":15,"completion_tokens":16,"total_tokens":31}}\n\n',
                'data: [DONE]\n\n',
              ]),
              { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
            );
          }
          return new Response(
            JSON.stringify({
              id: 'chatcmpl_inc_sync',
              object: 'chat.completion',
              created: 1766400000,
              model: 'z-ai/glm-5.3:free',
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: 'Truncated' },
                  finish_reason: mode === 'sync-length' ? 'length' : 'content_filter',
                },
              ],
              usage: { prompt_tokens: 10, completion_tokens: 16, total_tokens: 26 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        RECEIPTS_D1: d1,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      // 1. Sync length -> status: 'incomplete', reason: 'max_output_tokens'
      mode = 'sync-length';
      const resLen = await app.request(
        'http://api.wireseal.dev/v1/responses',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-inc-key',
          },
          body: JSON.stringify({ model: 'z-ai/glm-5.3:free', input: 'Write a novel', max_output_tokens: 16 }),
        },
        env,
      );
      expect(resLen.status).toBe(200);
      const lenBody = (await resLen.json()) as {
        status: string;
        incomplete_details: { reason: string } | null;
      };
      expect(lenBody.status).toBe('incomplete');
      expect(lenBody.incomplete_details).toEqual({ reason: 'max_output_tokens' });

      // 2. Sync content_filter -> status: 'incomplete', reason: 'content_filter'
      mode = 'sync-filter';
      const resFilter = await app.request(
        'http://api.wireseal.dev/v1/responses',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-inc-key',
          },
          body: JSON.stringify({ model: 'z-ai/glm-5.3:free', input: 'Filtered prompt' }),
        },
        env,
      );
      expect(resFilter.status).toBe(200);
      const filterBody = (await resFilter.json()) as {
        status: string;
        incomplete_details: { reason: string } | null;
      };
      expect(filterBody.status).toBe('incomplete');
      expect(filterBody.incomplete_details).toEqual({ reason: 'content_filter' });

      // 3. Streaming length -> emits event: response.incomplete with incomplete_details & persists receipt usage
      mode = 'sse-length';
      const ctx = createMockExecutionContext();
      const resSse = await app.request(
        'http://api.wireseal.dev/v1/responses',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-inc-key',
            [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
          },
          body: JSON.stringify({
            model: 'z-ai/glm-5.3:free',
            input: 'Write a novel',
            max_output_tokens: 16,
            stream: true,
          }),
        },
        env,
        ctx.executionCtx,
      );
      expect(resSse.status).toBe(200);
      const sseText = await resSse.text();
      await ctx.flushWaitUntil();

      const incEvents = parseSseEvents(sseText).filter((e) => e.event === 'response.incomplete');
      expect(incEvents).toHaveLength(1);
      const incResp = incEvents[0]!.data.response as {
        status: string;
        incomplete_details: { reason: string };
      };
      expect(incResp.status).toBe('incomplete');
      expect(incResp.incomplete_details).toEqual({ reason: 'max_output_tokens' });

      // Verify receipt-stream captured usage from response.incomplete!
      const receiptId = resSse.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
      const rcpt = (await (
        await app.request(`http://api.wireseal.dev/v1/receipts/${receiptId}`, {}, env)
      ).json()) as WiresealReceipt;
      expect(rcpt.promptTokens).toBe(15);
      expect(rcpt.completionTokens).toBe(16);
    });
  });

  // =========================================================================
  // 3. OPENAI PYTHON SDK / LITELLM / CLINE /v1/chat/completions TORTURE TESTS
  // =========================================================================
  describe('OpenAI /v1/chat/completions (Python SDK, LiteLLM, Cline, Turn-2 replay)', () => {
    it('accepts null on ALL optional fields, strips empty tool_calls:[], accepts refusal parts & legacy role:"function", and maps OpenRouter/Cline reasoning:{effort} object', async () => {
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_py_sdk_nulls';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_py_sdk' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

      const capturedBodies: Array<Record<string, unknown>> = [];
      const app = createGatewayApp({
        fetchImpl: async (_input, init) => {
          capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          return new Response(
            JSON.stringify({
              id: 'chatcmpl_py_1',
              object: 'chat.completion',
              created: 1766400000,
              model: 'z-ai/glm-5.3:free',
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: 'Turn 2 succeeded.' },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 25, completion_tokens: 5, total_tokens: 30 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      // Request 1: ALL nullable fields sent as null simultaneously (Python SDK / LiteLLM Turn-2 replay)
      const resNulls = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-py-sdk-key',
          },
          body: JSON.stringify({
            model: 'z-ai/glm-5.3:free',
            stream: null,
            stop: null,
            max_tokens: null,
            max_completion_tokens: null,
            temperature: null,
            top_p: null,
            tools: null,
            tool_choice: null,
            seed: null,
            user: null,
            reasoning_effort: null,
            response_format: null,
            logprobs: null,
            top_logprobs: null,
            reasoning: { effort: 'high' },
            messages: [
              {
                role: 'user',
                name: null,
                tool_call_id: null,
                tool_calls: null,
                reasoning_content: null,
                content: 'Hello',
              },
              {
                role: 'assistant',
                name: null,
                tool_call_id: null,
                tool_calls: [], // empty tool_calls MUST be stripped!
                reasoning_content: null,
                refusal: null,
                content: [
                  { type: 'text', text: 'First response.' },
                  { type: 'refusal', refusal: 'Policy note.' },
                ],
              },
              {
                role: 'function',
                name: 'get_weather',
                content: '{"temp":72}',
              },
              {
                role: 'user',
                content: 'Thanks!',
              },
            ],
          }),
        },
        env,
      );

      expect(resNulls.status).toBe(200);
      const sent1 = capturedBodies[0]!;
      expect(sent1.reasoning_effort).toBe('high');
      expect(sent1.temperature).toBeUndefined();
      expect(sent1.top_p).toBeUndefined();
      expect(sent1.stop).toBeUndefined();
      expect(sent1.seed).toBeUndefined();
      expect(sent1.user).toBeUndefined();
      expect(sent1.tools).toBeUndefined();
      expect(sent1.tool_choice).toBeUndefined();
      expect(sent1.response_format).toBeUndefined();
      expect(sent1.logprobs).toBeUndefined();
      expect(sent1.top_logprobs).toBeUndefined();

      const msgs1 = sent1.messages as Array<Record<string, unknown>>;
      // Assistant message had empty tool_calls: [] stripped and refusal part converted to text
      expect(msgs1[1]!.tool_calls).toBeUndefined();
      expect(msgs1[1]!.reasoning_content).toBeUndefined();
      expect(JSON.stringify(msgs1[1]!.content)).toContain('Policy note.');
      // Legacy role: 'function' normalized to role: 'tool' with tool_call_id
      expect(msgs1[2]!.role).toBe('tool');
      expect(msgs1[2]!.tool_call_id).toBe('get_weather');

      // Request 2: tools[].function.strict: null and tools[].function.description: null accepted cleanly!
      const resToolNulls = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-py-sdk-key',
          },
          body: JSON.stringify({
            model: 'z-ai/glm-5.3:free',
            reasoning: { effort: 'low' },
            tools: [
              {
                type: 'function',
                function: {
                  name: 'ping',
                  description: null,
                  parameters: { type: 'object', properties: {} },
                  strict: null,
                },
                cache_control: null,
              },
            ],
            messages: [{ role: 'user', content: 'Ping' }],
          }),
        },
        env,
      );
      expect(resToolNulls.status).toBe(200);
      const sent2 = capturedBodies[1]!;
      expect(sent2.reasoning_effort).toBe('low');
      const tools2 = sent2.tools as Array<{ function: Record<string, unknown> }>;
      expect(tools2).toHaveLength(1);
      expect(tools2[0]!.function.name).toBe('ping');
      expect(tools2[0]!.function.description).toBeUndefined();
      expect(tools2[0]!.function.strict).toBeUndefined();
    });
  });
});
