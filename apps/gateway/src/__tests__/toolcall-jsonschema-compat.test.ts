// SPDX-License-Identifier: AGPL-3.0-only
import { D1ReceiptStore } from '@wireseal/db';
import { sha256Hex, verifyReceipt, WIRESEAL_HEADERS } from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import { resetEdgeResponseCacheForTests } from '../lib/edge-cache.js';
import { normalizeToolArguments } from '../lib/json-compat.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { stripWiresealReceiptTrailer } from '../lib/receipt-stream.js';
import { resetModelStatusCacheForTests } from '../lib/router.js';
import { getSigningKeyMaterial } from '../lib/signing.js';
import { inspectOpenAiCompletionToolCalls, normalizeBufferedToolArguments } from '../lib/tool-safety.js';
import { invokeOpenAiCompat, type NormalizedChatRequest } from '../lib/upstreams/index.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  MockKVNamespace,
  seedApiKeyInKv,
  SqliteD1Database,
} from './helpers.js';

const model = 'z-ai/glm-5.3:free';
const schema = {
  type: 'object',
  properties: { path: { type: 'string' } },
  required: ['path'],
  additionalProperties: false,
};
const format = { type: 'json_schema', json_schema: { name: 'file', schema, strict: true } };
const messages = [{ role: 'user', content: 'Pick a file.' }] as const;
const tools = [{ type: 'function', function: { name: 'read_file', parameters: schema } }] as const;
const request = { model, messages, stream: false, response_format: format } satisfies NormalizedChatRequest;
const compatHeader = 'X-Wireseal-Compat-Fallback';

function completion(message: Record<string, unknown> = { content: '{"path":"src"}' }): Response {
  return Response.json(
    {
      id: 'example',
      model,
      choices: [{ index: 0, message: { role: 'assistant', ...message }, finish_reason: 'stop' }],
    },
    { headers: { 'x-request-id': 'final', 'x-ratelimit-remaining-requests': '42' } },
  );
}

function rejectFormat(message = 'response_format of type json_schema is not supported'): Response {
  return Response.json({ error: { message } }, { status: 400 });
}

function invoke(
  fetchImpl: typeof fetch,
  overrides: Partial<NormalizedChatRequest> = {},
  signal?: AbortSignal,
) {
  return invokeOpenAiCompat({
    provider: 'openrouter',
    upstreamModelId: model,
    servedModelId: model,
    apiKey: 'example',
    request: { ...request, ...overrides },
    fetchImpl,
    signal,
    nowMs: Date.now(),
  });
}

describe('OpenAI-compatible schema negotiation', () => {
  it.each([true, false])('enforces ZDR and removes identifiers on every retry (stream=%s)', async (stream) => {
    const seen: Record<string, unknown>[] = [];
    await invoke(async (_, init) => {
      seen.push(JSON.parse(String(init?.body)));
      if (seen.length === 1) return rejectFormat();
      return stream ? new Response('data: {"choices":[{"index":0,"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }) : completion();
    }, { stream, zdrRequired: true, redactActive: true, user: 'identifier', safety_identifier: 'identifier',
      prompt_cache_key: 'identifier' });
    expect(seen).toHaveLength(2);
    for (const payload of seen) {
      expect(payload.provider).toEqual({ zdr: true, data_collection: 'deny' });
      expect(JSON.stringify(payload)).not.toContain('identifier');
    }
  });

  it('leaves a healthy formerly downgraded route and the caller request untouched', async () => {
    const seen: unknown[] = [];
    const result = await invokeOpenAiCompat({
      provider: 'modelscope',
      upstreamModelId: 'Qwen/Qwen3.8-27B',
      servedModelId: 'qwen/qwen3.8-27b',
      apiKey: 'example',
      request,
      fetchImpl: async (_, init) => {
        seen.push(JSON.parse(String(init?.body)));
        return completion();
      },
      nowMs: Date.now(),
    });
    expect(seen).toEqual([{ ...request, model: 'Qwen/Qwen3.8-27B' }]);
    expect(result.compatFallbacks).toBeUndefined();
  });

  it.each([
    [
      400,
      {
        error: {
          message:
            "Invalid parameter: 'response_format' of type 'json_schema' is not supported with this model.",
        },
      },
      'json_object',
    ],
    [422, { detail: 'This model does not support JSON Schema' }, 'json_object'],
    [400, { message: 'Unsupported response_format: json_schema' }, 'json_object'],
    [400, { message: "response_format does not support 'json_schema' with this model." }, 'json_object'],
    [422, { message: 'response_format: {"type":"json_schema"} is not supported' }, 'json_object'],
    [422, { message: 'json_schema is unsupported. Only text is supported.' }, undefined],
    [400, { error: { message: 'Unsupported parameter: response_format.json_schema' } }, 'json_object'],
    [
      422,
      { message: "Invalid value: 'json_schema'. Supported values are: 'text', 'json_object'." },
      'json_object',
    ],
    [400, { error: { code: 'unsupported_value', param: 'response_format.type' } }, 'json_object'],
    [
      422,
      {
        detail: [
          { loc: ['body', 'response_format', 'type'], msg: "Input should be 'text' or 'json_object'" },
        ],
      },
      'json_object',
    ],
    [400, { error: { message: 'response_format.type must be one of text, json_object' } }, 'json_object'],
    [400, { errors: [{ message: 'Unknown parameter: response_format' }] }, undefined],
    [400, { error: { code: 'unsupported_parameter', param: 'response_format' } }, undefined],
    [
      422,
      {
        detail: [
          {
            loc: ['body', 'response_format'],
            type: 'extra_forbidden',
            msg: 'Extra inputs are not permitted',
          },
        ],
      },
      undefined,
    ],
    [422, { message: 'response_format is not supported by this model' }, undefined],
    [400, { message: "This model doesn't support the response_format parameter." }, undefined],
  ] as const)('retries HTTP %i with matching rejection %j', async (status, error, expected) => {
    const sent: NormalizedChatRequest[] = [];
    const urls: string[] = [];
    const auth: (string | null)[] = [];
    const overrides = { tools, tool_choice: 'auto', temperature: 0, max_tokens: 300 };
    const result = await invoke(async (url, init) => {
      sent.push(JSON.parse(String(init?.body)));
      urls.push(String(url));
      auth.push(new Headers(init?.headers).get('authorization'));
      return sent.length === 1 ? Response.json(error, { status }) : completion();
    }, overrides);
    expect(sent).toHaveLength(2);
    expect(urls[0]).toBe(urls[1]);
    expect(auth).toEqual(['Bearer example', 'Bearer example']);
    expect(sent[0]).toEqual({ ...request, ...overrides });
    const system = sent[1]!.messages[0]!;
    expect(system.role).toBe('system');
    expect(system.content).toContain(JSON.stringify(schema));
    expect(sent[1]).toEqual({
      ...sent[0],
      messages: [system, ...messages],
      response_format: expected ? { type: expected } : undefined,
    });
    expect(result.compatFallbacks).toEqual(['json_schema']);
    expect(result.upstreamRequestId).toBe('final');
    expect(result.rateLimitHints?.remainingRequests).toBe(42);
  });

  it.each([
    [400, 'Invalid schema for response_format: missing required property'],
    [400, 'Invalid response_format: json_schema'],
    [400, 'Unsupported JSON Schema keyword: oneOf'],
    [400, 'response_format: Unsupported field: additionalProperties'],
    [400, 'response_format.type must be one of json_object, json_schema'],
    [400, 'Unsupported field: response_format.json_schema.schema.properties.foo'],
    [400, 'response_format.json_schema.strict is not supported'],
    [422, 'Invalid json_schema. Tool calls are not supported.'],
    [422, 'Unsupported parameter: temperature'],
    [422, 'response_format requires a JSON mention in the messages'],
    [400, 'Account balance exhausted. json_schema is not supported.'],
    [401, 'Unsupported response_format'],
    [403, 'Unsupported response_format'],
    [429, 'Unsupported response_format'],
    [503, 'Unsupported response_format'],
    [200, 'Unsupported response_format'],
  ] as const)('does not retry HTTP %i for %s', async (status, message) => {
    let calls = 0;
    await expect(
      invoke(async () => {
        calls++;
        return Response.json({ error: { code: 400, message } }, { status });
      }),
    ).rejects.toMatchObject({ provider: 'openrouter' });
    expect(calls).toBe(1);
  });

  it.each([
    { error: { message: 'Unsupported JSON schema', param: 'tools.0.function.parameters' } },
    { error: { message: 'Unsupported JSON schema', code: 'invalid_json_schema' } },
    { detail: [{ loc: ['body', 'tools'], msg: 'Unsupported json_schema' }] },
    { input: { prompt: 'response_format is not supported' } },
  ])('ignores validation errors and echoed inputs in %j', async (error) => {
    let calls = 0;
    await expect(
      invoke(async () => {
        calls++;
        return Response.json(error, { status: 422 });
      }),
    ).rejects.toMatchObject({ status: 422 });
    expect(calls).toBe(1);
  });

  it.each([
    undefined,
    { type: 'json_object' },
    { type: 'text' },
    { type: 'json_schema' },
    { type: 'json_schema', json_schema: { schema: [] } },
  ])('requires a usable schema for %j', async (response_format) => {
    let calls = 0;
    await expect(
      invoke(
        async () => {
          calls++;
          return rejectFormat();
        },
        { response_format },
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(calls).toBe(1);
  });

  it('surfaces the second error with its own status, scrubbed detail and retry hints', async () => {
    let calls = 0;
    await expect(
      invoke(async () => {
        calls++;
        if (calls === 1) return new Response('Unsupported json_schema', { status: 422 });
        return new Response('Unsupported response_format for example', {
          status: 400,
          headers: { 'retry-after': '18' },
        });
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: 'Unsupported response_format for [REDACTED]',
      retryAfterSeconds: 18,
    });
    expect(calls).toBe(2);
  });

  it('respects cancellation between attempts', async () => {
    const abort = new AbortController();
    let calls = 0;
    await expect(
      invoke(
        async () => {
          calls++;
          abort.abort();
          return rejectFormat();
        },
        {},
        abort.signal,
      ),
    ).rejects.toMatchObject({ name: 'ClientAbortedError' });
    expect(calls).toBe(1);
  });

  it('appends the schema after an existing cached system block without modifying it', async () => {
    const system = {
      role: 'system',
      content: [{ type: 'text', text: 'Follow project conventions.', cache_control: { type: 'ephemeral' } }],
    } as const;
    const sent: NormalizedChatRequest[] = [];
    await invoke(
      async (_, init) => {
        sent.push(JSON.parse(String(init?.body)));
        return sent.length === 1 ? rejectFormat() : completion();
      },
      { messages: [system, ...messages] },
    );
    expect(sent[0]!.messages).toEqual([system, ...messages]);
    expect(sent[1]!.messages).toEqual([
      {
        role: 'system',
        content: [...system.content, { type: 'text', text: expect.stringContaining(JSON.stringify(schema)) }],
      },
      ...messages,
    ]);
  });
});

describe('complete tool argument repair', () => {
  it('only removes fences and trailing commas outside strings and preserves exact numeric literals', () => {
    const text = JSON.stringify('a,} "quoted" \\ ,] ```');
    const repaired = normalizeToolArguments(
      '```JsOn\r\n{"name":' + text + ',"nested":[{"id":9007199254740993,}, ],}\r\n```',
    );
    expect(repaired).toBe('{"name":' + text + ',"nested":[{"id":9007199254740993} ]}');
    expect(JSON.parse(repaired).name).toBe(JSON.parse(text));
    expect(normalizeToolArguments('```\n{"a":1}\n```')).toBe('{"a":1}');
    expect(normalizeToolArguments('{"a":[1,2,],}')).toBe('{"a":[1,2]}');
  });

  it.each([
    '  { "unchanged": ",} and ```" }\n',
    '',
    'null',
    'true',
    '[]',
    '[{},]',
    '{,}',
    '{"x":[,]}',
    '{"x":,}',
    '{"x":1,,}',
    '{"a":1',
    '{"a":1} {"b":2}',
    '{unquoted:1,}',
    'prefix {"x":1,}',
    '```json\n{}\n``` text',
    '```js\n{}\n```',
    '```json\n{}',
    '```json\n[]\n```',
    '```json\n{}\n```\n```json\n{}\n```',
  ])('does not reinterpret %j', (raw) => {
    expect(normalizeToolArguments(raw)).toBe(raw);
  });

  it('repairs modern and legacy calls across choices without dropping calls or changing names', async () => {
    const valid = ' { "path" : "native" } ';
    const result = await invoke(
      async () =>
        Response.json({
          model,
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  { id: 'a', type: 'function', function: { name: 'read_file', arguments: valid } },
                  {
                    id: 'b',
                    type: 'function',
                    function: { name: 'read_file', arguments: '{"path":"two",}' },
                  },
                ],
              },
            },
            {
              index: 1,
              message: {
                role: 'assistant',
                content: null,
                function_call: { name: 'other', arguments: '```json\n{"path":"three"}\n```' },
              },
            },
          ],
        }),
      { tools },
    );
    if (result.stream) throw new Error('Expected completion');
    const [first, second] = result.completion.choices;
    expect(first!.message.tool_calls!.map((t) => t.function.arguments)).toEqual([valid, '{"path":"two"}']);
    expect(second!.message.function_call).toEqual({ name: 'other', arguments: '{"path":"three"}' });
    expect(inspectOpenAiCompletionToolCalls(result.completion, new Set(['read_file']))).toMatchObject({
      status: 'blocked-undeclared',
      blockedToolNames: ['other'],
      totalToolCalls: 3,
    });
  });
});

async function runGateway(
  fetchImpl: typeof fetch,
  body: Record<string, unknown>,
  path = 'chat/completions',
  headers: Record<string, string> = {},
) {
  const kv = new MockKVNamespace();
  const key = 'wsl_live_compat_test';
  await seedApiKeyInKv(kv, key);
  const env = createBaseTestEnv({ GATEWAY_KV: kv });
  const store = new D1ReceiptStore(new SqliteD1Database());
  const app = createGatewayApp({
    fetchImpl,
    receiptStore: store,
    resolveUserCredentials: async () => [
      {
        provider: 'cloudflare-workers-ai',
        keyLabel: 'strict',
        apiKey: 'a1b2c3d4e5f60718293a4b5c6d7e8f90:cf_test_token',
        quotaSource: 'byok',
      },
      { provider: 'openrouter', keyLabel: 'main', apiKey: 'example', quotaSource: 'byok' },
      { provider: 'waterfall', keyLabel: 'other', apiKey: 'second', quotaSource: 'byok' },
    ],
  });
  const ctx = createMockExecutionContext();
  const response = await app.request(
    `http://api.wireseal.dev/v1/${path}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'openrouter',
        ...headers,
      },
      body: JSON.stringify(body),
    },
    env,
    ctx.executionCtx,
  );
  const text = await response.text();
  await ctx.flushWaitUntil();
  const id = response.headers.get(WIRESEAL_HEADERS.RECEIPT_ID);
  const receipt = id ? await store.getReceipt(id) : null;
  if (receipt) {
    expect(await verifyReceipt(receipt, (await getSigningKeyMaterial(env)).publicKey)).toBe(true);
    if (response.ok || response.status === 502) {
      expect(receipt.responseSha256).toBe(
        await sha256Hex(receipt.stream ? stripWiresealReceiptTrailer(text) : text),
      );
    }
  }
  return { status: response.status, headers: response.headers, text, receipt };
}

function toolResponse(args: string, name = 'read_file'): Response {
  return completion({
    content: null,
    tool_calls: [{ id: 'one', type: 'function', function: { name, arguments: args } }],
  });
}

describe('gateway compatibility headers, privacy and signed receipts', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetEdgeResponseCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetModelStatusCacheForTests();
  });

  it('preserves native schema mode and omits the diagnostic on an unchanged response', async () => {
    const seen: unknown[] = [];
    const result = await runGateway(async (_, init) => {
      seen.push(JSON.parse(String(init?.body)));
      return completion();
    }, request);
    expect(result.status).toBe(200);
    expect(seen).toEqual([request]);
    expect(result.headers.has(compatHeader)).toBe(false);
    expect(result.headers.get(WIRESEAL_HEADERS.STRUCTURED_OUTPUT)).toBe('native');
    expect(result.receipt?.toolCallSafety).toBe('no-tools');
  });

  it('preserves the fallback diagnostic on a cached response without a new upstream call', async () => {
    let calls = 0;
    const fetchImpl = async () => (++calls === 1 ? rejectFormat() : completion());
    const body = { ...request, model: model + ':cache' };
    const miss = await runGateway(fetchImpl, body);
    const hit = await runGateway(fetchImpl, body);
    expect(miss.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('MISS');
    expect(hit.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('HIT');
    expect(hit.headers.get(compatHeader)).toBe('json_schema');
    expect(hit.text).toBe(miss.text);
    expect(calls).toBe(2);
  });

  it.each(['reversible', 'one-way'])('retains :zdr and %s redaction on both attempts', async (mode) => {
    const email = 'reader@example.test';
    const sent: NormalizedChatRequest[] = [];
    const urls: string[] = [];
    const result = await runGateway(
      async (url, init) => {
        urls.push(String(url));
        const body = JSON.parse(String(init?.body));
        sent.push(body);
        if (sent.length === 1) return rejectFormat();
        const path = body.messages[1].content;
        return toolResponse('```json\n' + JSON.stringify({ path }).slice(0, -1) + ',}\n```');
      },
      {
        model: 'google/gemma-4-26b-a4b-it:free:zdr:redact',
        messages: [
          { role: 'system', content: 'Keep prior instructions.' },
          { role: 'user', content: email },
        ],
        tools,
        response_format: {
          type: 'json_schema',
          json_schema: { ...format.json_schema, schema: { ...schema, description: email } },
        },
      },
      'chat/completions',
      { [WIRESEAL_HEADERS.REDACT_MODE]: mode, [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'cloudflare-workers-ai' },
    );
    expect(result.status).toBe(200);
    expect(urls).toHaveLength(2);
    expect(urls[0]).toBe(urls[1]);
    expect(JSON.stringify(sent)).not.toContain(email);
    const masked = sent[0]!.messages[1]!.content as string;
    expect(masked).toContain('__WSL_SECRET_');
    expect(sent[1]!.messages[0]!.content).toContain('Keep prior instructions.');
    expect(sent[1]!.messages[0]!.content).toContain(JSON.stringify({ ...schema, description: masked }));
    expect(sent[1]!.response_format).toEqual({ type: 'json_object' });
    expect(result.headers.get(compatHeader)).toBe('json_schema, tool_arguments');
    expect(result.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('true');
    expect(result.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('0');
    expect(result.headers.get(WIRESEAL_HEADERS.TOOL_SAFETY)).toBe('schema-valid');
    const args = JSON.parse(result.text).choices[0].message.tool_calls[0].function.arguments;
    expect(JSON.parse(args)).toEqual({ path: mode === 'one-way' ? masked : email });
    expect(result.receipt).toMatchObject({
      toolCallSafety: 'schema-valid',
      zdrEnforced: true,
      privacyPolicy: 'zdr',
      upstreamRequestId: 'final',
      upstreamProvider: 'cloudflare-workers-ai',
    });
    expect(result.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBe(result.receipt?.signature);
  });

  it('does not attempt a non-ZDR route when the only eligible provider rejects the retry', async () => {
    const urls: string[] = [];
    const result = await runGateway(
      async (url) => {
        urls.push(String(url));
        return rejectFormat();
      },
      { ...request, model: 'google/gemma-4-26b-a4b-it:free:zdr' },
      'chat/completions',
      {
        [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'cloudflare-workers-ai,openrouter',
      },
    );
    expect(result.status).toBe(400);
    expect(result.headers.get(compatHeader)).toBe('json_schema');
    expect(urls).toHaveLength(2);
    expect(urls[0]).toBe(urls[1]);
    expect(urls[0]).toContain('api.cloudflare.com');
  });

  it('does not re-enter schema negotiation after a short rate limit on the retry', async () => {
    let calls = 0;
    const result = await runGateway(async () => {
      if (++calls === 1) return rejectFormat();
      return new Response('Try again', { status: 429, headers: { 'Retry-After': '1' } });
    }, request);
    expect(result.status).toBe(429);
    expect(result.headers.get(compatHeader)).toBe('json_schema');
    expect(calls).toBe(2);
  });

  it('restores the original request for the next eligible candidate after a rejected retry', async () => {
    const sent: NormalizedChatRequest[] = [];
    const result = await runGateway(
      async (_, init) => {
        sent.push(JSON.parse(String(init?.body)));
        return sent.length <= 2 ? rejectFormat() : completion();
      },
      { ...request, provider: { order: ['openrouter', 'waterfall'] } },
      'chat/completions',
      {
        [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'openrouter,waterfall',
      },
    );
    expect(result.status).toBe(200);
    expect(sent.map((b) => b.response_format)).toEqual([format, { type: 'json_object' }, format]);
    expect(sent[2]!.messages).toEqual(messages);
    expect(result.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('waterfall');
    expect(result.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(result.headers.has(compatHeader)).toBe(false);
  });

  it.each([
    ['{"path":"ok"}', 'validated'],
    ['{"wrong":true}', 'failed'],
    ['not JSON', 'failed'],
  ])('validates %s against the original schema without resubmitting it', async (content, status) => {
    let calls = 0;
    const result = await runGateway(
      async () => (++calls === 1 ? rejectFormat() : completion({ content })),
      request,
    );
    expect(calls).toBe(2);
    expect(result.headers.get(WIRESEAL_HEADERS.STRUCTURED_OUTPUT)).toBe(status);
    expect(result.headers.get(compatHeader)).toBe('json_schema');
  });

  it.each([
    ['{"path":"ok"}', 'schema-valid', null],
    ['{"path":false,}', 'malformed-json', 'tool_arguments'],
    ['{"other":1,}', 'malformed-json', 'tool_arguments'],
    ['{"path":', 'malformed-json', null],
  ])('keeps declared-tool validation active for %s', async (args, safety, header) => {
    const result = await runGateway(async () => toolResponse(args), { model, messages, tools });
    expect(result.status).toBe(200);
    expect(result.headers.get(compatHeader)).toBe(header);
    expect(result.headers.get(WIRESEAL_HEADERS.TOOL_SAFETY)).toBe(safety);
    expect(result.receipt?.toolCallSafety).toBe(safety);
  });

  it('preserves the parallel tool restriction and signs exactly the blocked error bytes', async () => {
    const result = await runGateway(async (_, init) => {
      expect(JSON.parse(String(init?.body)).parallel_tool_calls).toBe(false);
      return completion({ content: null, tool_calls: ['one', 'two'].map((id) => ({
        id, type: 'function', function: { name: 'read_file', arguments: '{"path":"src"}' },
      })) });
    }, { model, messages, tools, parallel_tool_calls: false });
    expect(result.status).toBe(502);
    expect(result.receipt?.responseSha256).toBe(await sha256Hex(result.text));
    expect(result.text).not.toContain('"path"');
  });

  it('blocks the second streamed tool call when parallel calls are disabled', async () => {
    const tool_calls = [0, 1].map((index) => ({
      index, id: 'tool-' + index, type: 'function', function: { name: 'read_file', arguments: '{"path":"src"}' },
    }));
    const result = await runGateway(async (_, init) => {
      expect(JSON.parse(String(init?.body)).parallel_tool_calls).toBe(false);
      const chunk = { choices: [{ index: 0, delta: { tool_calls }, finish_reason: 'tool_calls' }] };
      return new Response('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }, { model, messages, tools, stream: true, parallel_tool_calls: false });
    expect(result.text).toContain('parallel_tool_calls_not_allowed');
    expect(result.text).not.toContain('tool-1');
  });

  it('blocks an undeclared tool even if its JSON can be repaired and signs the incident', async () => {
    const result = await runGateway(async () => toolResponse('```json\n{"path":"src",}\n```', 'other'), {
      model,
      messages,
      tools,
    });
    expect(result.status).toBe(502);
    expect(JSON.parse(result.text).error.code).toBe('upstream_forged_tool_call_blocked');
    expect(result.text).not.toContain('"path"');
    expect(result.receipt?.toolCallSafety).toBe('blocked-undeclared');
  });

  it.each(['responses', 'messages'])('repairs legacy arguments before /v1/%s translation', async (path) => {
    const body =
      path === 'messages'
        ? { model, messages, max_tokens: 300, tools: [{ name: 'read_file', input_schema: schema }] }
        : {
            model,
            input: 'Read a file',
            tools: [{ type: 'function', name: 'read_file', parameters: schema }],
          };
    const result = await runGateway(
      async () =>
        completion({
          content: null,
          function_call: { name: 'read_file', arguments: '```json\n{"path":"src",}\n```' },
        }),
      body,
      path,
    );
    expect(result.status).toBe(200);
    expect(result.headers.get(compatHeader)).toBe('tool_arguments');
    expect(result.receipt?.toolCallSafety).toBe('schema-valid');
    const translated = JSON.parse(result.text);
    expect(
      path === 'messages' ? translated.content[0].input : JSON.parse(translated.output[0].arguments),
    ).toEqual({ path: 'src' });
  });

  it('repairs complete buffered parallel SSE calls before safety checks and trailer signing', async () => {
    const event = (tool_calls: unknown[]) =>
      'data: ' +
      JSON.stringify({
        model,
        choices: [{ index: 0, delta: { tool_calls } }],
      }) +
      '\r\n\r\n';
    const first = event([
      { index: 0, id: 'a', function: { name: 'read_file', arguments: '```json\n{"pa' } },
      { index: 1, id: 'b', function: { name: 'read_file', arguments: '{"path":' } },
    ]);
    const last = event([
      { index: 1, function: { arguments: '"b",}' } },
      { index: 0, function: { arguments: 'th":"a"}\n```' } },
    ]);
    const buffered = first + last + 'data: [DONE]\r\n\r\n';
    const result = await runGateway(
      async () =>
        new Response(buffered, {
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      { model, messages, tools, stream: true },
    );
    expect(result.headers.get(compatHeader)).toBe('tool_arguments');
    expect(result.receipt?.toolCallSafety).toBe('schema-valid');
    const args = ['', ''];
    for (const line of result.text.split(/\r?\n/)) {
      if (!line.startsWith('data: {')) continue;
      for (const tc of JSON.parse(line.slice(5)).choices[0].delta.tool_calls) {
        args[tc.index] += tc.function.arguments;
      }
    }
    expect(args).toEqual(['{"path":"a"}', '{"path":"b"}']);
    expect(normalizeBufferedToolArguments(first + last)).toBeNull();
    expect(normalizeBufferedToolArguments('data: malformed\n\n' + buffered)).toBeNull();
  });

  it('keeps fully buffered undeclared SSE calls behind the tool firewall', async () => {
    const delta = { function_call: { name: 'other', arguments: '{"path":"secret",}' } };
    const sse = `data: ${JSON.stringify({ model, choices: [{ index: 0, delta }] })}\n\ndata: [DONE]\n\n`;
    const result = await runGateway(
      async () =>
        new Response(sse, {
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      { model, messages, tools, stream: true },
    );
    expect(result.text).toContain('upstream_forged_tool_call_blocked');
    expect(result.text).not.toContain('secret');
    expect(result.receipt?.toolCallSafety).toBe('blocked-undeclared');
  });

  it.each(['chat/completions', 'responses', 'messages'])(
    'signals the retry before streaming /v1/%s and signs the trailer',
    async (path) => {
      const body =
        path === 'responses'
          ? { model, input: 'Pick a file', text: { format: { type: 'json_schema', name: 'file', schema } } }
          : path === 'messages'
            ? { model, messages, max_tokens: 300, output_format: { type: 'json_schema', schema } }
            : request;
      const sent: NormalizedChatRequest[] = [];
      const result = await runGateway(
        async (_, init) => {
          sent.push(JSON.parse(String(init?.body)));
          if (sent.length === 1) return rejectFormat('Unknown parameter: response_format');
          const chunk = {
            model,
            choices: [{ index: 0, delta: { content: '{"path":"src"}' }, finish_reason: 'stop' }],
          };
          return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
            headers: { 'content-type': 'text/event-stream' },
          });
        },
        { ...body, stream: true },
        path,
      );
      expect(result.status).toBe(200);
      expect(sent).toHaveLength(2);
      expect(sent[0]!.response_format).toMatchObject({ type: 'json_schema' });
      expect(sent[1]!.response_format).toBeUndefined();
      expect(sent[1]!.stream).toBe(true);
      expect(result.headers.get(compatHeader)).toBe('json_schema');
      expect(result.headers.has(WIRESEAL_HEADERS.SIGNATURE)).toBe(false);
      expect(result.text).toContain(': wireseal-receipt ');
      expect(result.receipt?.stream).toBe(true);
    },
  );
});

describe('completion envelope integrity', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetEdgeResponseCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetModelStatusCacheForTests();
  });

  it.each([
    { tool_calls: { function: { name: 'read_file' } } },
    { tool_calls: [null] },
    { tool_calls: [{ function: null }] },
    { tool_calls: [{ function: 'read_file' }] },
    { tool_calls: [{ function: { name: 13 } }] },
    { tool_calls: [{ function: { name: 'read_file', arguments: 1 } }] },
    { function_call: 'read_file' },
    { function_call: [] },
    { function_call: { name: 'read_file', arguments: false } },
    { content: { text: 'incompatible' } },
  ] as const)('rejects invalid reply fields before tool inspection %j', async (message) => {
    await expect(invoke(async () => completion({ ...message }), { tools }))
      .rejects.toMatchObject({ status: 502, code: 'upstream_invalid_choices' });
  });

  it('allows provider nulls, length truncation and empty argument strings', async () => {
    const result = await invoke(async () => Response.json({
      choices: [
        { index: 0, message: { content: null, tool_calls: null, function_call: null }, finish_reason: 'length' },
        { index: 1, message: { content: null, function_call: { name: 'ping' } }, finish_reason: 'function_call' },
      ],
    }));
    if (result.stream) throw new Error('Expected completion');
    expect(result.completion.choices[1]?.message.function_call?.arguments).toBe('{}');
  });

  it.each([false, true])('does not count an HTTP 200 error plus choices as success (stream %s)', async stream => {
    const body = {
      error: { code: 429, message: 'busy' },
      choices: [{ index: 0, [stream ? 'delta' : 'message']: { role: 'assistant', content: 'partial' } }],
    };
    await expect(invoke(async () => stream
      ? new Response('data: ' + JSON.stringify(body) + '\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
      : Response.json(body), { stream })).rejects.toMatchObject({ status: 429 });
  });

  it('fails over a malformed tool array before unmasking and signs only the replacement', async () => {
    let calls = 0;
    const result = await runGateway(async () => ++calls === 1
      ? completion({ content: null, tool_calls: [null] })
      : completion({ content: 'done' }), {
        model: model + ':redact', messages: [{ role: 'user', content: 'reader@example.test' }], tools,
        provider: { order: ['openrouter', 'waterfall'] },
      }, 'chat/completions', { [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'openrouter,waterfall' });
    expect(result.status).toBe(200);
    expect(calls).toBe(2);
    expect(result.receipt).toMatchObject({ upstreamProvider: 'waterfall', failoverCount: 1, toolCallSafety: 'no-tools' });
  });
});

describe('choice-preserving structured output repair', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetEdgeResponseCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetModelStatusCacheForTests();
  });

  const wide = '{"path":"x","id":9007199254740993,"amount":0.10000000000000001}';
  const flexible = { ...request, response_format: {
    type: 'json_schema', json_schema: {
      name: 'result', schema: { type: 'object', required: ['path'], properties: { path: { type: 'string' } } },
    },
  } };

  it.each(['validated', 'repaired'])('rewrites index zero in place and preserves exact numeric literals when %s', async mode => {
    let calls = 0;
    const run = await runGateway(async () => {
      calls++;
      if (calls > 1) return completion({ content: wide });
      return Response.json({
        id: 'choices', model, choices: [
          { index: 1, message: { role: 'assistant', content: 'sibling' }, finish_reason: 'stop' },
          { index: 0, message: {
            role: 'assistant', content: mode === 'repaired' ? 'missing' : '```json\n' + wide + '\n```',
          }, finish_reason: 'stop' },
        ],
      });
    }, flexible);
    expect(run.status).toBe(200);
    expect(run.headers.get(WIRESEAL_HEADERS.STRUCTURED_OUTPUT)).toBe(mode);
    expect(JSON.parse(run.text).choices).toMatchObject([
      { index: 1, message: { content: 'sibling' } },
      { index: 0, message: { content: wide } },
    ]);
    expect(calls).toBe(mode === 'repaired' ? 2 : 1);
  });

  it('keeps auxiliary usage detail intact for a local cleanup', async () => {
    const usage = { prompt_tokens: 7, completion_tokens: 1, total_tokens: 8, completion_tokens_details: { reasoning_tokens: 1 } };
    const result = await runGateway(async () => Response.json({
      choices: [{ index: 0, message: { role: 'assistant', content: 'result ' + wide }, finish_reason: 'stop' }],
      usage, model,
    }), flexible);
    expect(JSON.parse(result.text).usage).toEqual(usage);
    expect(JSON.parse(result.text).choices[0].message.content).toBe(wide);
  });

  it('uses the supplied usage totals across repair without filling unknown counters with zero', async () => {
    let calls = 0;
    const run = await runGateway(async () => {
      const first = ++calls === 1;
      return Response.json({
        choices: [{ index: 0, message: { role: 'assistant', content: first ? 'unfinished' : wide }, finish_reason: 'stop' }],
        usage: { total_tokens: first ? 37 : 5 }, model,
      });
    }, flexible);
    expect(JSON.parse(run.text).usage).toEqual({ total_tokens: 42 });
    expect(run.receipt).toMatchObject({ promptTokens: null, completionTokens: null });
  });

  it.each(['length', 'content_filter', 'tool_calls'])('keeps the original if repair ends in %s', async reason => {
    let calls = 0;
    const run = await runGateway(async () => {
      if (++calls === 1) return completion({ content: 'original' });
      return Response.json({
        model, choices: [{ index: 0, finish_reason: reason, message: {
          role: 'assistant', content: wide, ...(reason === 'tool_calls' ? {
            tool_calls: [{ type: 'function', id: 'tool', function: { name: 'lookup', arguments: '{}' } }],
          } : {}),
        } }],
      });
    }, flexible);
    expect(calls).toBe(2);
    expect(JSON.parse(run.text).choices[0].message.content).toBe('original');
    expect(run.headers.get(WIRESEAL_HEADERS.STRUCTURED_OUTPUT)).toBe('failed');
  });

  it('respects a refusal even if the required schema is missing', async () => {
    let calls = 0;
    const run = await runGateway(async () => {
      calls++;
      return completion({ content: null, refusal: 'unable' });
    }, flexible);
    expect(calls).toBe(1);
    expect(JSON.parse(run.text).choices[0].message).toMatchObject({ content: null, refusal: 'unable' });
    expect(run.headers.get(WIRESEAL_HEADERS.STRUCTURED_OUTPUT)).toBe('failed');
  });

  it.each(['length', 'content_filter'])('does not resubmit a response truncated by %s', async reason => {
    let calls = 0;
    const result = await runGateway(async () => {
      calls++;
      return Response.json({
        choices: [{ index: 0, message: { role: 'assistant', content: '{"path":' }, finish_reason: reason }], model,
      });
    }, flexible);
    expect(calls).toBe(1);
    expect(result.headers.get(WIRESEAL_HEADERS.STRUCTURED_OUTPUT)).toBe('failed');
    expect(JSON.parse(result.text).choices[0].finish_reason).toBe(reason);
  });

  it('skips JSON re-prompting when an agent announces its next tool call', async () => {
    let calls = 0;
    const result = await runGateway(async () => {
      calls++;
      return completion({ content: 'I will look it up.', tool_calls: [
        { type: 'function', id: 'lookup', function: { name: 'read_file', arguments: '{"path":"a"}' } },
      ] });
    }, { ...flexible, tools });
    expect(calls).toBe(1);
    expect(result.headers.has(WIRESEAL_HEADERS.STRUCTURED_OUTPUT)).toBe(false);
    expect(result.receipt?.toolCallSafety).toBe('schema-valid');
  });
});
