// SPDX-License-Identifier: AGPL-3.0-only
import { createReceiptHashingStream } from '../src/lib/receipt-stream.ts';
import { createUnmaskingOpenAiSseStream, redactNormalizedChatRequest, redactUnknownJsonValue } from '../src/lib/redact-shield.ts';
import { planRouteExecution } from '../src/lib/router.ts';
import { createSafeEgressOpenAiSseStream } from '../src/lib/tool-safety.ts';

const model = 'deepseek/deepseek-v4.1-flash-1214';
const credentials = ['inferaft', 'munito', 'tokenrouter', 'openrouter', 'kilo-gateway', 'blockrun']
  .map(provider => ({ provider, apiKey: 'fixture', quotaSource: 'byok' }));
const plan = requestedModel => planRouteExecution({
  requestedModel, allowFallback: true, env: { ENVIRONMENT: 'test' },
  principal: { userId: 'fixture', apiKeyId: 'fixture', isPlayground: false, isLiveProof: false, zdrOnly: false },
  resolveUserCredentials: async () => credentials,
  fetchImpl: async () => { throw new Error('Offline benchmark'); },
});
const code = 'function selectRoute(index, label) { return routes[index]?.name === label; }\n'.repeat(800);
const messages = Array.from({ length: 360 }, (_, i) => ({
  role: i % 2 ? 'user' : 'assistant',
  content: 'Review this code for clarity. ' + (i % 90 === 0 ? '也可以。 Email dev' + i + '@example.invalid' : 'ありがとう')
    + '\n' + code.slice(0, 320),
}));
const frame = (delta, finish_reason = null) => 'data: ' + JSON.stringify({
  id: 'c', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason }],
}) + '\n\n';
const tool = (name, args) => frame({ tool_calls: [{ index: 0, function: { name, arguments: args } }] });
const encoder = new TextEncoder();
const chunks = wire => wire.match(/[\s\S]{1,2048}/g).map(s => encoder.encode(s));
const text = chunks(frame({ content: ' the' }).repeat(1000) + frame({}, 'stop')
  + 'data: {"choices":[],"usage":{"prompt_tokens":42,"completion_tokens":1000}}\n\ndata: [DONE]\n\n');
const tools = chunks(tool('patch', '{"body":"') + tool(undefined, ' world').repeat(1000)
  + tool(undefined, '"}') + frame({}, 'tool_calls') + 'data: [DONE]\n\n');
const source = parts => new ReadableStream({ start(c) { for (const part of parts) c.enqueue(part); c.close(); } });
const safe = parts => createSafeEgressOpenAiSseStream({
  source: source(parts), declaredTools: new Set(['patch']), receiptId: 'fixture',
  upstreamModelRequested: model, canonicalModelId: model, protocol: 'openai',
});
const receipt = stream => createReceiptHashingStream({ source: stream, now: Date.now, startedAtMs: Date.now() });

async function drain(stream) {
  const reader = stream.getReader();
  let length = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) length += next.value.byteLength;
  return length;
}

export default {
  bench(b) {
    const run = (name, fn) => b.run(name, async () => b.blackBox(await fn()), { minTime: '500ms' });
    run('router.pinned', async () => (await plan(model + ':fast')).candidates.length);
    run('router.auto', async () => (await plan('wireseal/auto:never-stop:fast')).candidates.length);
    run('redact.code', () => redactNormalizedChatRequest({ model, messages: [{ role: 'user', content: code }] }).request.messages[0].content.length);
    run('redact.chat', () => redactNormalizedChatRequest({ model, messages }).session.redactedCount);
    const { value, session } = redactUnknownJsonValue({ password: 'fixture value' });
    const masked = chunks(frame({ content: value.password.slice(0, 8) }) + frame({ content: value.password.slice(8) }));
    const reply = [...masked, ...text];
    run('redact.reply', () => drain(createUnmaskingOpenAiSseStream(source(reply), session)));
    run('egress.text', () => drain(safe(text).readable));
    run('egress.tools', async () => {
      const handle = safe(tools);
      const length = await drain(handle.readable);
      if ((await handle.reportPromise).toolCallSafety !== 'schema-valid') throw new Error('Invalid tool fixture');
      return length;
    });
    run('receipt.text', () => drain(receipt(source(text)).readable));
    run('pipeline.text', async () => {
      const handle = receipt(safe(text).readable);
      await drain(handle.readable);
      return (await handle.telemetryPromise).responseSha256;
    });
  },
};
