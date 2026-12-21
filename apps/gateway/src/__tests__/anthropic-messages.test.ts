// SPDX-License-Identifier: AGPL-3.0-only
import {
  importPublicKeyFromJwk,
  sha256Hex,
  verifyReceipt,
  WIRESEAL_HEADERS,
  type WiresealJwks,
  type WiresealReceipt,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { stripWiresealReceiptTrailer } from '../lib/receipt-stream.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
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

function parseAnthropicSse(raw: string): ParsedSseEvent[] {
  const frames = raw.split('\n\n').filter((f) => f.trim().length > 0);
  const events: ParsedSseEvent[] = [];
  for (const frame of frames) {
    let eventName = '';
    let dataLine = '';
    for (const line of frame.split('\n')) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      if (line.startsWith('data:')) dataLine = line.slice(5).trim();
    }
    if (eventName && dataLine) {
      events.push({ event: eventName, data: JSON.parse(dataLine) as Record<string, unknown> });
    }
  }
  return events;
}

describe('Anthropic /v1/messages drop-in translator', () => {
  beforeEach(() => {
    resetFallbackQuotaLimiterForTests();
    resetSigningKeyCacheForTests();
  });

  it('translates full Anthropic request (system, image, tool_use, tool_result, tools, tool_choice, thinking) and non-streaming response', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const rawKey = 'wsl_live_anthropic_sync_111';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let capturedUpstreamBody: Record<string, unknown> | null = null;
    const mockFetch: typeof globalThis.fetch = async (_input, init) => {
      capturedUpstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          id: 'chatcmpl_anth_sync_1',
          object: 'chat.completion',
          created: 1766269600,
          model: 'z-ai/glm-5.3:free',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                reasoning_content: 'Need to inspect the repository status first.',
                content: 'Checking git status now.',
                tool_calls: [
                  {
                    id: 'toolu_abc123',
                    type: 'function',
                    function: {
                      name: 'run_shell',
                      arguments: '{"cmd":"git status"}',
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 34, total_tokens: 154 },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'x-request-id': 'up_anth_1' },
        },
      );
    };

    const app = createGatewayApp({ fetchImpl: mockFetch, now: () => 1766269600_000 });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const { executionCtx, flushWaitUntil } = createMockExecutionContext();
    const reqBody = JSON.stringify({
      model: 'z-ai/glm-5.3:free',
      max_tokens: 1024,
      system: [{ type: 'text', text: 'You are Claude Code running on Wireseal.' }],
      thinking: { type: 'enabled', budget_tokens: 10_000 },
      tools: [
        {
          name: 'run_shell',
          description: 'Execute a shell command',
          input_schema: {
            type: 'object',
            properties: { cmd: { type: 'string' } },
            required: ['cmd'],
          },
        },
      ],
      tool_choice: { type: 'auto' },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Inspect this screenshot and check repo.' },
            {
              type: 'image',
              source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' },
            },
          ],
        },
        {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 'toolu_prev_1', name: 'run_shell', input: { cmd: 'ls' } },
          ],
        },
        {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'toolu_prev_1', content: 'README.md\napps/' },
            { type: 'text', text: 'Now run git status.' },
          ],
        },
      ],
    });

    const res = await app.request(
      'http://api.wireseal.dev/v1/messages',
      {
        method: 'POST',
        headers: {
          'x-api-key': rawKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-anth-user-key',
          'X-Wireseal-Provider-Auth': 'oauth-openrouter',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: reqBody,
      },
      env,
      executionCtx,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();

    // Verify translated upstream OpenAI request payload
    expect(capturedUpstreamBody).not.toBeNull();
    const upstream = capturedUpstreamBody as unknown as {
      reasoning_effort: string;
      tool_choice: string;
      tools: Array<{ type: string; function: { name: string } }>;
      messages: Array<{ role: string; tool_call_id?: string; tool_calls?: unknown[]; content: unknown }>;
    };
    expect(upstream.reasoning_effort).toBe('high');
    expect(upstream.tool_choice).toBe('auto');
    expect(upstream.tools[0]?.function.name).toBe('run_shell');
    expect(upstream.messages[0]).toEqual({
      role: 'system',
      content: 'You are Claude Code running on Wireseal.',
    });
    expect(Array.isArray(upstream.messages[1]?.content)).toBe(true);
    expect(upstream.messages[2]?.role).toBe('assistant');
    expect(upstream.messages[2]?.tool_calls).toHaveLength(1);
    expect(upstream.messages[3]).toEqual({
      role: 'tool',
      tool_call_id: 'toolu_prev_1',
      content: 'README.md\napps/',
    });
    expect(upstream.messages[4]).toEqual({ role: 'user', content: 'Now run git status.' });

    const rawResBody = await res.text();
    const parsedRes = JSON.parse(rawResBody) as {
      type: string;
      role: string;
      model: string;
      stop_reason: string;
      content: Array<{ type: string; thinking?: string; text?: string; name?: string; input?: unknown }>;
      usage: { input_tokens: number; output_tokens: number };
    };
    expect(parsedRes.type).toBe('message');
    expect(parsedRes.role).toBe('assistant');
    expect(parsedRes.model).toBe('z-ai/glm-5.3:free');
    expect(parsedRes.stop_reason).toBe('tool_use');
    expect(parsedRes.content).toEqual([
      { type: 'thinking', thinking: 'Need to inspect the repository status first.', signature: '' },
      { type: 'text', text: 'Checking git status now.' },
      { type: 'tool_use', id: 'toolu_abc123', name: 'run_shell', input: { cmd: 'git status' } },
    ]);
    expect(parsedRes.usage).toEqual({ input_tokens: 120, output_tokens: 34 });

    await flushWaitUntil();
    const receiptId = res.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    const receiptRes = await app.request(`http://api.wireseal.dev/v1/receipts/${receiptId}`, {}, env);
    const receipt = (await receiptRes.json()) as WiresealReceipt;
    const jwksRes = await app.request('http://api.wireseal.dev/.well-known/wireseal-jwks.json', {}, env);
    const jwks = (await jwksRes.json()) as WiresealJwks;
    const publicKey = await importPublicKeyFromJwk(jwks.keys[0]!);
    expect(receipt.responseSha256).toBe(await sha256Hex(rawResBody));
    expect(await verifyReceipt(receipt, publicKey)).toBe(true);
  });

  it('streams valid Anthropic SSE events (message_start, thinking_delta, text_delta, input_json_delta, content_block_stop, message_delta, message_stop) and signs receipt asynchronously', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const rawKey = 'wsl_live_anthropic_sse_222';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const openAiSseChunks = [
      'data: {"id":"chatcmpl_stream_anth","choices":[{"index":0,"delta":{"reasoning_content":"Step 1: "},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl_stream_anth","choices":[{"index":0,"delta":{"reasoning_content":"analyze."},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl_stream_anth","choices":[{"index":0,"delta":{"content":"Running tool"},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl_stream_anth","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"toolu_stream_0","type":"function","function":{"name":"read_file","arguments":"{\\"path\\":"}}]},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl_stream_anth","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"README.md\\"}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":45,"completion_tokens":28}}\n\n',
      'data: [DONE]\n\n',
    ];

    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(createSseStream(openAiSseChunks), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream', 'x-request-id': 'up_anth_sse_1' },
      });

    const app = createGatewayApp({ fetchImpl: mockFetch, now: () => 1766269700_000 });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const { executionCtx, flushWaitUntil } = createMockExecutionContext();
    const res = await app.request(
      'http://api.wireseal.dev/v1/messages',
      {
        method: 'POST',
        headers: {
          'x-api-key': rawKey,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-anth-stream-key',
          'X-Wireseal-Provider-Auth': 'oauth-openrouter',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: JSON.stringify({
          model: 'z-ai/glm-5.3:free',
          max_tokens: 512,
          stream: true,
          tools: [
            {
              name: 'read_file',
              description: 'Read a file from disk',
              input_schema: {
                type: 'object',
                properties: { path: { type: 'string' } },
                required: ['path'],
              },
            },
          ],
          messages: [{ role: 'user', content: 'Read README.md' }],
        }),
      },
      env,
      executionCtx,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    // Upfront signature MUST be omitted on stream: true
    expect(res.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeNull();

    const sseBody = await res.text();
    const events = parseAnthropicSse(sseBody);
    const eventTypes = events.map((e) => e.event);

    expect(eventTypes[0]).toBe('message_start');
    expect(eventTypes[eventTypes.length - 2]).toBe('message_delta');
    expect(eventTypes[eventTypes.length - 1]).toBe('message_stop');

    const deltas = events
      .filter((e) => e.event === 'content_block_delta')
      .map((e) => e.data.delta as Record<string, unknown>);

    expect(deltas).toEqual([
      { type: 'thinking_delta', thinking: 'Step 1: ' },
      { type: 'thinking_delta', thinking: 'analyze.' },
      { type: 'signature_delta', signature: '' },
      { type: 'text_delta', text: 'Running tool' },
      { type: 'input_json_delta', partial_json: '{"path":' },
      { type: 'input_json_delta', partial_json: '"README.md"}' },
    ]);

    const thinkingStart = events.find(
      (e) =>
        e.event === 'content_block_start' &&
        (e.data.content_block as { type: string }).type === 'thinking',
    );
    expect(thinkingStart?.data.content_block).toEqual({
      type: 'thinking',
      thinking: '',
      signature: '',
    });

    const starts = events
      .filter((e) => e.event === 'content_block_start')
      .map((e) => (e.data.content_block as { type: string }).type);
    expect(starts).toEqual(['thinking', 'text', 'tool_use']);

    const stops = events.filter((e) => e.event === 'content_block_stop');
    expect(stops).toHaveLength(3);

    const msgDelta = events.find((e) => e.event === 'message_delta')!.data as {
      delta: { stop_reason: string };
      usage: { output_tokens: number };
    };
    expect(msgDelta.delta.stop_reason).toBe('tool_use');
    expect(msgDelta.usage.output_tokens).toBe(28);

    // Verify async receipt signed over exact emitted Anthropic SSE bytes
    await flushWaitUntil();
    const receiptId = res.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    const receiptRes = await app.request(`http://api.wireseal.dev/v1/receipts/${receiptId}`, {}, env);
    expect(receiptRes.status).toBe(200);
    const receipt = (await receiptRes.json()) as WiresealReceipt;

    const jwksRes = await app.request('http://api.wireseal.dev/.well-known/wireseal-jwks.json', {}, env);
    const jwks = (await jwksRes.json()) as WiresealJwks;
    const publicKey = await importPublicKeyFromJwk(jwks.keys[0]!);

    expect(receipt.stream).toBe(true);
    expect(sseBody).toContain(': wireseal-receipt ');
    expect(receipt.responseSha256).toBe(await sha256Hex(stripWiresealReceiptTrailer(sseBody)));
    expect(receipt.toolCallSafety).toBe('schema-valid');
    expect(receipt.promptTokens).toBe(45);
    expect(receipt.completionTokens).toBe(28);
    expect(await verifyReceipt(receipt, publicKey)).toBe(true);
  });
});
