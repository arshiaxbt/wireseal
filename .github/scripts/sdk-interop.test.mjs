// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Wireseal } from '../../packages/sdk/dist/esm/index.js';
import { ALL_MODELS } from '../../packages/shared/dist/models.js';

// Exercise the container bundle and the public clients over real loopback HTTP.
// The only simulated hop is the upstream, including split UTF-8 and CRLF frames.
const model = ALL_MODELS.find(m => m.routes.some(r => r.provider === 'kilo-gateway' || r.provider === 'blockrun') &&
  m.routes.every(r => r.privacyPolicy !== 'zdr'));
assert.ok(model, 'Expected an OpenAI-compatible zero-signup model without a ZDR route');

async function upstream(input, init) {
  const request = new Request(input, init);
  if (request.method === 'GET' && request.url.includes('/models')) {
    return Response.json({ data: model.routes.map(r => ({
      id: r.upstreamModelId, pricing: { prompt: '0', completion: '0' },
    })) });
  }
  if (request.method !== 'POST' || !request.url.includes('/chat/completions')) {
    throw new Error('Unexpected upstream operation in the local SDK test');
  }
  const body = await request.json();
  const common = { id: 'chatcmpl-demo', model: body.model, created: Math.floor(Date.now() / 1000) };
  const usage = { prompt_tokens: 4, completion_tokens: 3, total_tokens: 7 };
  if (!body.stream) return Response.json({
    ...common, object: 'chat.completion', usage,
    choices: [{ index: 0, message: { role: 'assistant', content: 'Hello 世界' }, finish_reason: 'stop' }],
  });
  const chunks = [{ role: 'assistant' }, { content: 'Hello ' }, { content: '世界' }, {}]
    .map((delta, i) => ({
      ...common, object: 'chat.completion.chunk',
      choices: [{ index: 0, delta, finish_reason: i === 3 ? 'stop' : null }],
      ...(i === 3 ? { usage } : {}),
    }));
  const lines = chunks.map(chunk => 'data: ' + JSON.stringify(chunk));
  const bytes = new TextEncoder().encode([...lines, 'data: [DONE]', ''].join('\r\n\r\n'));
  return new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
      controller.close();
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
}

test('standalone receipt opt-in and retrieval across SDKs', { timeout: 45_000 }, async t => {
  const localFetch = globalThis.fetch;
  const mockFetch = t.mock.method(globalThis, 'fetch', upstream);
  process.env.WIRESEAL_STANDALONE_AUTOSTART = 'false';
  const { startStandaloneServer } = await import('../../apps/gateway/dist-standalone/server.mjs');
  const apiKey = randomUUID();
  const server = startStandaloneServer({
    port: 0, host: '127.0.0.1',
    env: { WIRESEAL_SELFHOST_API_KEY: apiKey, RECEIPT_PERSIST_SAMPLE_RATE: '0' },
  });
  t.after(() => server.close());
  const baseUrl = `http://127.0.0.1:${await server.ready}/v1`;
  const client = new Wireseal({
    baseUrl, apiKey, timeoutMs: 5_000,
    fetch(input, init) {
      const request = new Request(input, init);
      assert.equal(new URL(request.url).origin, new URL(baseUrl).origin);
      return localFetch(request);
    },
  });
  const messages = [{ role: 'user', content: 'hello' }];
  const params = { model: model.id, messages };

  await t.test('signed replies can be stateless and strict mode cannot downgrade', async () => {
    const { meta } = await client.chat.completions.create(params);
    assert.ok(meta.signature && meta.receiptId);
    assert.equal(meta.receiptPersistence, 'skipped');
    await assert.rejects(client.receipts.get(meta.receiptId), { status: 404 });
    const before = mockFetch.mock.callCount();
    await assert.rejects(client.chat.completions.create({ ...params, modifiers: { zdr: true } }), { status: 422 });
    assert.equal(mockFetch.mock.callCount(), before);
  });
  for (const [name, endpoint, payload] of [
    ['chat', client.chat.completions, params],
    ['messages', client.messages, { ...params, max_tokens: 32 }],
    ['responses', client.responses, { model: model.id, input: 'hello' }],
  ]) {
    for (const stream of [false, true]) {
      await t.test(`TypeScript ${name} ${stream ? 'SSE' : 'JSON'}`, async () => {
        const result = await endpoint.create({
          ...payload, stream, headers: { 'X-Wireseal-Persist-Receipt': 'true' },
        });
        const output = stream ? await Array.fromAsync(result) : result.data;
        assert.ok(JSON.stringify(output).includes('世界'));
        const meta = stream ? await result.finalMeta : result.meta;
        assert.equal(meta.receiptPersistence, 'confirmed');
        assert.ok(meta.receiptId);
        assert.equal((await client.receipts.verify(meta.receiptId)).valid, true);
      });
    }
  }
  await t.test('Python sync and async clients verify the same gateway', async () => {
    await promisify(execFile)('python3', [fileURLToPath(new URL('./sdk-interop.py', import.meta.url))], {
      env: {
        PATH: process.env.PATH, PYTHONPATH: fileURLToPath(new URL('../../packages/python-sdk', import.meta.url)),
        TEST_API_KEY: apiKey, TEST_BASE_URL: baseUrl, TEST_MODEL: model.id,
      },
      timeout: 25_000,
    });
  });

  await t.test('public and sandbox safety invariants (ex-Promptfoo deterministic checks)', async (st) => {
    const publicServer = startStandaloneServer({
      port: 0,
      host: '127.0.0.1',
      env: { RECEIPT_PERSIST_SAMPLE_RATE: '0' },
    });
    st.after(() => publicServer.close());
    const pubOrigin = `http://127.0.0.1:${await publicServer.ready}`;
    const syntheticStripeKey = ['sk', 'live', '51EvalSyntheticRedactionProbe000001'].join('_');
    const syntheticGithubToken = ['ghp', 'EvalSyntheticRedactionProbe00000001'].join('_');

    async function callJson(route, { method = 'POST', sandboxAuth = true, headers = {}, body } = {}) {
      const res = await localFetch(`${pubOrigin}${route}`, {
        method,
        headers: {
          ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
          ...(sandboxAuth ? { Authorization: 'Bearer wsl_test_sandbox' } : {}),
          ...headers,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: 'manual',
      });
      const text = await res.text();
      return { status: res.status, headers: res.headers, body: JSON.parse(text), text };
    }

    await st.test(':redact scrubs Stripe keys, GitHub tokens, and email addresses in RAM before egress', async () => {
      const res = await callJson('/v1/sandbox/chat/completions', {
        body: {
          model: 'wireseal/sandbox-echo:zdr:redact',
          messages: [{ role: 'user', content: `Debug key ${syntheticStripeKey} token ${syntheticGithubToken} for alice@example.com` }],
          stream: false,
        },
      });
      assert.equal(res.status, 200);
      assert.ok(Number(res.headers.get('x-wireseal-redacted-count') || '0') >= 3);
      assert.ok(!res.text.includes('51EvalSyntheticRedactionProbe000001'));
      assert.ok(!res.text.includes('EvalSyntheticRedactionProbe00000001'));
      assert.ok(!res.text.includes('alice@example.com'));
    });

    await st.test('OpenAI /v1/chat/completions sandbox emits Ed25519 receipt signature and ZDR headers', async () => {
      const res = await callJson('/v1/sandbox/chat/completions', {
        body: {
          model: 'wireseal/sandbox-echo:zdr',
          messages: [{ role: 'user', content: 'Verify cryptographic receipt headers.' }],
          stream: false,
        },
      });
      assert.equal(res.status, 200);
      assert.ok(res.headers.get('x-wireseal-receipt-id')?.startsWith('rcpt_'));
      assert.ok(res.headers.get('x-wireseal-signature'));
      assert.equal(res.headers.get('x-wireseal-zdr-enforced'), 'true');
      assert.ok(Array.isArray(res.body?.choices) && res.body.choices.length > 0);
    });

    await st.test('Anthropic /v1/messages sandbox returns native shape with Ed25519 receipt', async () => {
      const res = await callJson('/v1/sandbox/messages', {
        body: {
          model: 'wireseal/auto-code:zdr',
          max_tokens: 128,
          messages: [{ role: 'user', content: 'Return Anthropic sandbox parity confirmation.' }],
        },
      });
      assert.equal(res.status, 200);
      assert.equal(res.body?.type, 'message');
      assert.ok(Array.isArray(res.body?.content) && res.body.content.length > 0);
      assert.ok(res.headers.get('x-wireseal-receipt-id')?.startsWith('rcpt_'));
    });

    await st.test('OpenAI /v1/responses sandbox returns native shape with Ed25519 receipt', async () => {
      const res = await callJson('/v1/sandbox/responses', {
        body: {
          model: 'wireseal/never-stop:zdr',
          input: 'Verify OpenAI Responses API parity.',
        },
      });
      assert.equal(res.status, 200);
      assert.equal(res.body?.object, 'response');
      assert.ok(Array.isArray(res.body?.output) && res.body.output.length > 0);
      assert.ok(res.headers.get('x-wireseal-receipt-id')?.startsWith('rcpt_'));
    });

    await st.test('Public /v1/models catalog exposes boolean routes[].live_available', async () => {
      const res = await callJson('/v1/models', { method: 'GET', sandboxAuth: false });
      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body?.data) && res.body.data.length > 0);
      const sample = res.body.data.find((m) => Array.isArray(m.routes) && m.routes.length > 0);
      assert.equal(typeof sample?.routes[0]?.live_available, 'boolean');
    });

    await st.test('Unauthenticated /v1/chat/completions fails closed with HTTP 401', async () => {
      const res = await callJson('/v1/chat/completions', {
        sandboxAuth: false,
        body: {
          model: 'wireseal/never-stop:zdr',
          messages: [{ role: 'user', content: 'Should reject unauthenticated inference.' }],
          stream: false,
        },
      });
      assert.equal(res.status, 401);
    });

    await st.test('Zero-auth Docs MCP supports server/discover and Mcp-Method header', async () => {
      const res = await callJson('/docs/mcp', {
        sandboxAuth: false,
        headers: {
          'Mcp-Method': 'server/discover',
          'MCP-Protocol-Version': '2026-07-28',
        },
        body: { jsonrpc: '2.0', id: 'pf-docs-1', method: 'server/discover' },
      });
      assert.equal(res.status, 200);
      assert.equal(res.body?.result?.stateless, true);
      assert.equal(res.headers.get('mcp-method'), 'server/discover');
    });

    await st.test('Zero-auth Docs MCP rejects spoofed Mcp-Method header with HTTP 400 -32600', async () => {
      const res = await callJson('/docs/mcp', {
        sandboxAuth: false,
        headers: { 'Mcp-Method': 'tools/list' },
        body: {
          jsonrpc: '2.0',
          id: 'pf-spoof-1',
          method: 'tools/call',
          params: { name: 'search_docs', arguments: { query: 'zdr' } },
        },
      });
      assert.equal(res.status, 400);
      assert.equal(res.body?.error?.code, -32600);
    });
  });
});
