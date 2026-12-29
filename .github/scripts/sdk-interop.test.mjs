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
});
