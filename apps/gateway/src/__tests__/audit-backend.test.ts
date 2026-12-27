// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compactNormalizedChatRequest } from '../lib/context-compactor.js';
import { validDecision } from '../lib/decision-contract.js';
import { resolveEdgeCacheDecision } from '../lib/edge-cache.js';
import {
  KV_OBSERVATORY_TELEMETRY_KEY,
  OBSERVATORY_FLUSH_INTERVAL_MS,
  recordLiveProviderObservation,
  resetLiveTelemetryForTests,
  type LiveTelemetryStorePayload,
} from '../lib/live-telemetry.js';
import { FallbackInMemoryQuotaLimiter } from '../lib/quota-do.js';
import { createReceiptHashingStream } from '../lib/receipt-stream.js';
import {
  redactNormalizedChatRequest,
  StreamingSecretUnmasker,
  unmaskText,
} from '../lib/redact-shield.js';
import { validateAgainstJsonSchema } from '../lib/structured-output.js';
import { createBaseTestEnv, createSseStream, MockKVNamespace } from './helpers.js';

describe('privacy and data fidelity', () => {
  it.each([
    [true, false],
    [false, true],
  ])('bypasses cache with redact=%s and stream=%s', (redactActive, stream) => {
    expect(
      resolveEdgeCacheDecision({
        headers: new Headers({ 'X-Wireseal-Cache': 'true' }),
        stream,
        redactActive,
        redactedCount: 0,
        allowStreamingCache: true,
        onlineActive: false,
        zdrOnly: false,
      }).bypass,
    ).toBe(true);
  });

  it('omits identifiers and preserves raw number tokens during reversible masking', () => {
    const raw = '{"n":9007199254740993,"email":"someone@example.org","x":1.00e-3}';
    const { request, session } = redactNormalizedChatRequest({
      model: 'test',
      stream: false,
      user: 'user-id',
      prompt_cache_key: 'user-id',
      safety_identifier: 'user-id',
      messages: [
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            { id: 'one', type: 'function', function: { name: 'write', arguments: raw } },
          ],
        },
      ],
    });
    expect(JSON.stringify(request)).not.toContain('user-id');
    const masked = request.messages[0]!.tool_calls![0]!.function.arguments;
    expect(masked).not.toContain('someone');
    expect(unmaskText(masked, session.placeholderToSecret, session.nonce)).toBe(raw);
  });

  it('restores multiline JSON strings across every streaming character boundary', () => {
    const secret = 'line 1\nline "2"\\last\r\n';
    const token = '__WSL_SECRET_0__';
    const decoder = new StreamingSecretUnmasker(new Map([[token, secret]]));
    const input = '  \n[{"id":9007199254740993,"text":"' + token + '"}]';
    const output = [...input].map((c) => decoder.push(c)).join('') + decoder.flush();
    expect(output).toContain('9007199254740993');
    expect(JSON.parse(output)[0].text).toBe(secret);
  });

  it('compacts a masked older tool result without leaving fragments at the trim boundary', () => {
    const { request, session } = redactNormalizedChatRequest({
      model: 'test',
      stream: false,
      messages: [
        {
          role: 'tool',
          tool_call_id: 'one',
          content: 'a '.repeat(990) + 'someone@example.org ' + 'b '.repeat(2200),
        },
        ...Array.from({ length: 4 }, () => ({ role: 'user' as const, content: 'next' })),
      ],
    });
    expect(session.redactedCount).toBe(1);
    const result = compactNormalizedChatRequest(request);
    expect(result.stats.compactedChars).toBeGreaterThan(0);
    expect(result.request.messages[0]!.content).not.toMatch(/someone|__WSL/);
  });
});

describe('response contracts', () => {
  it('enforces an empty property set and validates calibrated answers against each question', () => {
    const schema = { type: 'object', additionalProperties: false };
    expect(validateAgainstJsonSchema({ n: 1 }, schema).valid).toBe(false);
    expect(validateAgainstJsonSchema({}, schema).valid).toBe(true);
    expect(validDecision({ answers: {} }, {})).toBe(false);
    expect(validDecision({ model: 42, answers: { ok: true } }, { ok: { type: 'predicate' } })).toBe(
      false,
    );
    const check = (answer: unknown) =>
      validDecision(
        { answers: { q: answer } },
        { q: { type: 'score', criteria: ['low', 'mid', 'high'] } },
      );
    expect(check({ type: 'score', score: 1.5 })).toBe(true);
    for (const bad of [
      {},
      { type: 'noul', noul: 0.1 },
      { type: 'score', score: -1 },
      { type: 'score', score: 3 },
      { type: 'score', score: 1, confidence: 1.1 },
    ])
      expect(check(bad)).toBe(false);
  });

  it('extracts finish reasons and cache input tokens from independent SSE chunks', async () => {
    const stream = createReceiptHashingStream({
      source: createSseStream([
        'data: {"choices":[{"index":0,"delta":{},"finish_reason":"length"}]}\n\n',
        'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":2,"prompt_tokens_details":{"cached_tokens":8}}}\n\n',
        'data: [DONE]\n\n',
      ]),
      now: () => 110,
      startedAtMs: 100,
    });
    await new Response(stream.readable).text();
    expect(await stream.telemetryPromise).toMatchObject({
      cachedTokens: 8,
      finishReasons: ['length'],
    });
  });
});

describe('quota and passive health', () => {
  const nowMs = Date.parse('2026-03-05T00:00:00Z');
  afterEach(resetLiveTelemetryForTests);

  it('reconciles an expired reservation exactly once and expires obsolete counter buckets', () => {
    const limiter = new FallbackInMemoryQuotaLimiter();
    const env = createBaseTestEnv();
    const acquire = (time: number) =>
      limiter.acquire(env, {
        userId: 'user',
        apiKeyId: 'key',
        modelId: 'model',
        quotaSource: 'byok',
        estimatedTokens: 10,
        ttlMs: 1000,
        nowMs: time,
        limits: { tpd: 100 },
      });
    const first = acquire(nowMs);
    if (!first.allowed) throw new Error('test reservation denied');
    expect(acquire(nowMs + 60000).allowed).toBe(true);
    const input = { leaseId: first.leaseId, actualTokens: 87, nowMs: nowMs + 60001 };
    expect(limiter.release(input).reconciledTokens).toBe(87);
    expect(limiter.release(input).reconciledTokens).toBe(0);
    expect(acquire(nowMs + 60002).allowed).toBe(false);
    expect(limiter['userMinuteReq'].size).toBe(2);
    expect(acquire(nowMs + 86400000).allowed).toBe(true);
    expect(limiter['userDayTokens'].size).toBe(0);
  });

  const telemetry = () => {
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const observe = (offset: number, status = 200, quotaSource = 'zero-signup-cloud') =>
      recordLiveProviderObservation(
        env,
        {
          provider: 'kilo-gateway',
          modelId: 'example',
          status,
          quotaSource,
          ttftMs: 10,
          latencyMs: 100,
          completionTokens: 10,
          nowMs: nowMs + offset,
        },
        { flushOnColdStart: true },
      );
    const read = () => kv.get<LiveTelemetryStorePayload>(KV_OBSERVATORY_TELEMETRY_KEY, 'json');
    return { kv, observe, read };
  };

  it('retains the entire globally debounced batch beyond 500 calls', async () => {
    const { observe, read } = telemetry();
    await observe(0);
    resetLiveTelemetryForTests();
    for (let i = 1; i <= 505; i++) await observe(i);
    expect((await read())!.providers['kilo-gateway']!.calls24h).toBe(1);
    await observe(OBSERVATORY_FLUSH_INTERVAL_MS);
    const bucket = (await read())!.modelProviders['example::kilo-gateway']!;
    expect(bucket.calls24h).toBe(507);
    expect(bucket.ttftSamplesMs).toHaveLength(64);
  });

  it('retries failed KV writes together with arrivals during the write and isolates personal limits', async () => {
    const { kv, observe, read } = telemetry();
    vi.spyOn(kv, 'put').mockRejectedValueOnce(new Error('unavailable'));
    await observe(0, 429, 'byok');
    await observe(0, 402, 'oauth');
    await Promise.all([observe(1, 429), observe(2, 429)]);
    expect(await read()).toBeNull();
    await observe(OBSERVATORY_FLUSH_INTERVAL_MS + 2, 429);
    expect((await read())!.providers['kilo-gateway']).toMatchObject({
      calls24h: 3,
      rateLimit429Count24h: 3,
      consecutiveFailures: 3,
      balance402Count24h: 0,
    });
  });
});
