// SPDX-License-Identifier: AGPL-3.0-only
import {
  verifyReceipt,
  WIRESEAL_HEADERS,
  type WiresealReceipt,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DurableObjectNamespaceLike } from '../env.js';
import { createGatewayApp } from '../index.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import { resetCatalogSyncCacheForTests } from '../lib/catalog-sync.js';
import { compactNormalizedMessages } from '../lib/context-compactor.js';
import { resetEdgeResponseCacheForTests } from '../lib/edge-cache.js';
import {
  clampTelemetryDays,
  QuotaCoordinatorDO,
  recordUserCompletedCall,
  resetFallbackQuotaLimiterForTests,
  type HourlyUsagePoint,
  type UserDailyTelemetry,
} from '../lib/quota-do.js';
import {
  createUnmaskingTextStream,
  redactTextInMemory,
  unmaskText,
} from '../lib/redact-shield.js';
import {
  resetModelStatusCacheForTests,
  resetSessionAffinityCacheForTests,
} from '../lib/router.js';
import { getSigningKeyMaterial, resetSigningKeyCacheForTests } from '../lib/signing.js';
import {
  cleanAndParseJson,
  validateAgainstJsonSchema,
} from '../lib/structured-output.js';
import { resetStatusRouteCacheForTests } from '../routes/status.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createSqliteDoState,
  createSseStream,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

function createShardedDoNamespace(envRef: { current: ReturnType<typeof createBaseTestEnv> }): {
  readonly namespace: DurableObjectNamespaceLike;
  readonly instances: Map<string, QuotaCoordinatorDO>;
} {
  const instances = new Map<string, QuotaCoordinatorDO>();
  const namespace: DurableObjectNamespaceLike = {
    idFromName: (name) => name,
    get(id: unknown) {
      const name = String(id);
      let inst = instances.get(name);
      if (!inst) {
        const { state } = createSqliteDoState();
        inst = new QuotaCoordinatorDO(state, envRef.current);
        instances.set(name, inst);
      }
      return inst;
    },
  };
  return { namespace, instances };
}

describe('Wireseal V5.0 Gateway Power Features (All 9 Capabilities)', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetModelStatusCacheForTests();
    resetSessionAffinityCacheForTests();
    resetEdgeResponseCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetSigningKeyCacheForTests();
    resetStatusRouteCacheForTests();
  });

  // ===========================================================================
  // Feature 1: Reversible Pre-Egress Secret & PII Redaction Shield
  // ===========================================================================
  describe('1. Reversible Pre-Egress Secret & PII Redaction Shield (:redact)', () => {
    it('detects all secret/PII classes deterministically and supports chunk-boundary streaming unmasking', async () => {
      const pemKey = [
        '-----BEGIN PRIVATE KEY-----',
        'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCtestpemkeydata',
        '-----END PRIVATE KEY-----',
      ].join('\n');
      const jwtToken =
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzEyMzQ1NiIsImFkbWluIjp0cnVlfQ.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
      const dbUrl = 'postgres://admin:supersecret99@db.internal.example.com:5432/prod';
      const openAiKey = 'sk-proj-1234567890abcdef1234567890';
      const wiresealKey = 'wsl_live_abcdef1234567890abcd';
      const ghpKey = 'ghp_1234567890abcdefghij1234567890';
      const ghPat = 'github_pat_1234567890_abcdefghij1234567890';
      const googleKey = 'AIzaSyD1234567890abcdefghijklmnop12345';
      const nimKey = 'nvapi-1234567890abcdefghijklmnop';
      const groqKey = 'gsk_1234567890abcdefghijklmnop';
      const slackKey = 'xoxb-1234567890-abcdef12345';
      const awsKey = 'AKIAIOSFODNN7EXAMPLE';
      const bearerToken = 'tok_live_9876543210abcdefghijklmno';
      const email = 'alice.smith@acme-corp.io';

      const input = [
        pemKey,
        `DB=${dbUrl}`,
        `JWT=${jwtToken}`,
        `OPENAI=${openAiKey} REPEAT=${openAiKey}`,
        `WSL=${wiresealKey}`,
        `GHP=${ghpKey}`,
        `GHPAT=${ghPat}`,
        `GOOG=${googleKey}`,
        `NIM=${nimKey}`,
        `GROQ=${groqKey}`,
        `SLACK=${slackKey}`,
        `AWS=${awsKey}`,
        `Authorization: Bearer ${bearerToken}`,
        `Contact: ${email}`,
      ].join('\n');

      const { redactedText, session } = redactTextInMemory(input);
      expect(session.redactedCount).toBe(14);
      for (const secret of [
        pemKey,
        dbUrl,
        jwtToken,
        openAiKey,
        wiresealKey,
        ghpKey,
        ghPat,
        googleKey,
        nimKey,
        groqKey,
        slackKey,
        awsKey,
        bearerToken,
        email,
      ]) {
        expect(redactedText).not.toContain(secret);
      }
      // Duplicate openAiKey reuses the exact same deterministic placeholder!
      const openAiPlaceholder = session.secretToPlaceholder.get(openAiKey)!;
      expect(redactedText).toContain(`OPENAI=${openAiPlaceholder} REPEAT=${openAiPlaceholder}`);

      // Sync round-trip restores 100% verbatim
      expect(unmaskText(redactedText, session.placeholderToSecret)).toBe(input);

      // Streaming raw byte-chunk split right inside placeholders restores 100% verbatim!
      const chunkedPieces: string[] = [];
      for (let i = 0; i < redactedText.length; i += 3) {
        chunkedPieces.push(redactedText.slice(i, i + 3));
      }
      const unmaskedStream = createUnmaskingTextStream(createSseStream(chunkedPieces), session);
      const streamedOut = await new Response(unmaskedStream).text();
      expect(streamedOut).toBe(input);
    });

    it('scrubs secrets pre-egress, unmasks sync & SSE chunk-split responses, and honors X-Wireseal-Redact-Mode: one-way', async () => {
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v50_redact_test';
      await seedApiKeyInKv(kv, rawKey, { id: 'key_redact', userId: 'user_redact' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v50-redact');
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      const secretEmail = 'ceo@secret-startup.io';
      const secretApiKey = 'sk-live-99998888777766665555';
      const capturedBodies: string[] = [];

      const app = createGatewayApp({
        now: () => Date.parse('2026-12-23T12:00:00.000Z'),
        fetchImpl: async (_url, init) => {
          const bodyStr = String(init?.body ?? '');
          capturedBodies.push(bodyStr);
          const parsed = JSON.parse(bodyStr) as { stream?: boolean };
          const tokens = [...new Set(bodyStr.match(/__WSL_SECRET_[0-9a-f]{32}_\d+__/g) ?? [])];
          const tok1 = tokens.find((t) => t.endsWith('_1__')) ?? '__WSL_SECRET_1__';
          const tok2 = tokens.find((t) => t.endsWith('_2__')) ?? '__WSL_SECRET_2__';

          if (parsed.stream) {
            // Split __WSL_SECRET_<nonce>_1__ and __WSL_SECRET_<nonce>_2__ across multiple SSE delta chunks!
            const sse = createSseStream([
              `data: {"id":"chatcmpl_r_s","object":"chat.completion.chunk","created":1766491200,"model":"google/gemma-4-31b-it:free","choices":[{"index":0,"delta":{"role":"assistant","content":"Key is ${tok1.slice(0, 18)}"},"finish_reason":null}]}\n\n`,
              `data: {"id":"chatcmpl_r_s","object":"chat.completion.chunk","created":1766491200,"model":"google/gemma-4-31b-it:free","choices":[{"index":0,"delta":{"content":"${tok1.slice(18)} and mail ${tok2.slice(0, 24)}"},"finish_reason":null}]}\n\n`,
              `data: {"id":"chatcmpl_r_s","object":"chat.completion.chunk","created":1766491200,"model":"google/gemma-4-31b-it:free","choices":[{"index":0,"delta":{"content":"${tok2.slice(24)}!"},"finish_reason":"stop"}]}\n\n`,
              'data: [DONE]\n\n',
            ]);
            return new Response(sse, {
              status: 200,
              headers: { 'Content-Type': 'text/event-stream' },
            });
          }

          return new Response(
            JSON.stringify({
              id: 'chatcmpl_r_sync',
              object: 'chat.completion',
              created: 1766491200,
              model: 'google/gemma-4-31b-it:free',
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    content: `Echoing ${tok1} for ${tok2}`,
                  },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });

      // 1. Reversible sync via :redact modifier
      const syncRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-redact-upstream-key',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free:redact',
            messages: [
              { role: 'system', content: `Operator email: ${secretEmail}` },
              { role: 'user', content: `Rotate key ${secretApiKey} for ${secretEmail}` },
            ],
          }),
        },
        env,
      );
      expect(syncRes.status).toBe(200);
      expect(syncRes.headers.get(WIRESEAL_HEADERS.REDACTED_COUNT)).toBe('2');
      // Upstream NEVER saw the raw secrets!
      expect(capturedBodies[0]).not.toContain(secretApiKey);
      expect(capturedBodies[0]).not.toContain(secretEmail);
      expect(capturedBodies[0]).toMatch(/__WSL_SECRET_[0-9a-f]{32}_1__/);
      expect(capturedBodies[0]).toMatch(/__WSL_SECRET_[0-9a-f]{32}_2__/);
      // Client received restored plaintext secrets!
      const syncJson = (await syncRes.json()) as { choices: Array<{ message: { content: string } }> };
      expect(syncJson.choices[0]?.message.content).toContain(secretEmail);
      expect(syncJson.choices[0]?.message.content).toContain(secretApiKey);

      // 2. One-way mode via header keeps placeholders masked
      const oneWayRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-redact-upstream-key',
            [WIRESEAL_HEADERS.REDACT]: 'true',
            [WIRESEAL_HEADERS.REDACT_MODE]: 'one-way',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            messages: [{ role: 'user', content: `Key ${secretApiKey} email ${secretEmail}` }],
          }),
        },
        env,
      );
      expect(oneWayRes.status).toBe(200);
      expect(oneWayRes.headers.get(WIRESEAL_HEADERS.REDACTED_COUNT)).toBe('2');
      const oneWayJson = (await oneWayRes.json()) as { choices: Array<{ message: { content: string } }> };
      expect(oneWayJson.choices[0]?.message.content).toMatch(
        /^Echoing __WSL_SECRET_[0-9a-f]{32}_1__ for __WSL_SECRET_[0-9a-f]{32}_2__$/,
      );

      // 3. Streaming SSE response unmasks placeholders split across chunks cleanly!
      const streamRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-redact-upstream-key',
            [WIRESEAL_HEADERS.REDACT]: 'true',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            stream: true,
            messages: [{ role: 'user', content: `Key ${secretApiKey} email ${secretEmail}` }],
          }),
        },
        env,
      );
      expect(streamRes.status).toBe(200);
      expect(streamRes.headers.get(WIRESEAL_HEADERS.REDACTED_COUNT)).toBe('2');
      const sseText = await streamRes.text();
      // Reassemble streamed content deltas
      let fullStreamedText = '';
      for (const line of sseText.split(/\r?\n/)) {
        if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
        const parsed = JSON.parse(line.slice(6)) as {
          choices?: Array<{ delta?: { content?: string } }>;
        };
        fullStreamedText += parsed.choices?.[0]?.delta?.content ?? '';
      }
      expect(fullStreamedText).toBe(`Key is ${secretApiKey} and mail ${secretEmail}!`);
      expect(sseText).toContain(': wireseal-receipt ');

      // 4. Anthropic /v1/messages streaming with :redact unmasks chunk-split secret cleanly!
      const anthropicRes = await app.request(
        'http://api.wireseal.dev/v1/messages',
        {
          method: 'POST',
          headers: {
            'x-api-key': rawKey,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-redact-upstream-key',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free:redact',
            max_tokens: 128,
            stream: true,
            messages: [{ role: 'user', content: `Key ${secretApiKey} email ${secretEmail}` }],
          }),
        },
        env,
      );
      expect(anthropicRes.status).toBe(200);
      expect(anthropicRes.headers.get(WIRESEAL_HEADERS.REDACTED_COUNT)).toBe('2');
      const anthropicSse = await anthropicRes.text();
      expect(anthropicSse).toContain(secretApiKey);
      expect(anthropicSse).toContain(secretEmail);

      // 5. OpenAI /v1/responses sync with :redact unmasks cleanly!
      const responsesRes = await app.request(
        'http://api.wireseal.dev/v1/responses',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-redact-upstream-key',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free:redact',
            input: `Key ${secretApiKey} email ${secretEmail}`,
          }),
        },
        env,
      );
      expect(responsesRes.status).toBe(200);
      expect(responsesRes.headers.get(WIRESEAL_HEADERS.REDACTED_COUNT)).toBe('2');
      const responsesJson = (await responsesRes.json()) as { output_text: string };
      expect(responsesJson.output_text).toBe(`Echoing ${secretApiKey} for ${secretEmail}`);
    });
  });

  // ===========================================================================
  // Feature 2: Smart Prompt Context Compactor (:compact)
  // ===========================================================================
  describe('2. Smart Prompt Context Compactor (:compact)', () => {
    it('collapses repeated stack frames, normalizes blank lines, shrinks base64/hex dumps, trims old middle tool outputs, and preserves system/recent/indentation', async () => {
      const repeatedStack = [
        'Error: Stack overflow',
        '    at recurse (app.ts:42:10)',
        '    at recurse (app.ts:42:10)',
        '    at recurse (app.ts:42:10)',
        '    at recurse (app.ts:42:10)',
        '    at main (index.ts:1:1)',
        '  File "worker.py", line 10, in loop',
        '    return loop()',
        '  File "worker.py", line 10, in loop',
        '    return loop()',
        '  File "worker.py", line 10, in loop',
        '    return loop()',
      ].join('\n');
      const giantBase64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.repeat(30);
      const longMiddleToolOutput = Array.from(
        { length: 200 },
        (_, i) => `    line_${i}: unique_indented_output_payload_${i * 17}`,
      ).join('\n');
      const recentToolOutput = '    recent_tool_must_stay_full_'.repeat(200); // > 4000 chars but in recent 4!

      const result = compactNormalizedMessages([
        { role: 'system', content: 'System prompt\n\n\n\n    indented rule' },
        { role: 'user', content: `Crash:\n${repeatedStack}\n\n\n\nBlob: ${giantBase64}` },
        { role: 'tool', tool_call_id: 'old_tool_1', content: longMiddleToolOutput },
        { role: 'assistant', content: 'Checking...' },
        { role: 'tool', tool_call_id: 'recent_tool_2', content: recentToolOutput },
        { role: 'assistant', content: 'Almost done' },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Latest turn\n    keep_indent_here()' },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${giantBase64}` } },
          ],
        },
      ]);

      expect(result.compactedChars).toBeGreaterThan(2000);
      expect(result.compactedRatio).toBeGreaterThan(0.1);
      // System indentation preserved, excess blank lines normalized
      expect(result.messages[0]?.content).toBe('System prompt\n\n    indented rule');
      // Repeated stack frames collapsed (both JS 1-line and Python 2-line) + base64 dump shrunk
      const msg1 = String(result.messages[1]?.content);
      expect(msg1).toContain('... (3 identical frames omitted)');
      expect(msg1).toContain('... (2 identical frames omitted)');
      expect(msg1).toContain('base64 dump compacted');
      // Old middle tool output trimmed
      const oldTool = String(result.messages[2]?.content);
      expect(oldTool).toContain('middle tool output compacted');
      expect(oldTool.length).toBeLessThan(longMiddleToolOutput.length);
      // Recent 4 messages & latest user turn & image_url preserved completely!
      expect(result.messages[4]?.content).toBe(recentToolOutput);
      const latestParts = result.messages[6]?.content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
      expect(latestParts[0]?.text).toBe('Latest turn\n    keep_indent_here()');
      expect(latestParts[1]?.image_url?.url).toBe(`data:image/png;base64,${giantBase64}`);
    });

    it('emits X-Wireseal-Compacted-Chars and X-Wireseal-Compacted-Ratio headers via :compact modifier', async () => {
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v50_compact_hdr';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_compact' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      const app = createGatewayApp({
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              id: 'chatcmpl_cmp',
              object: 'chat.completion',
              created: 1766491200,
              model: 'google/gemma-4-31b-it:free',
              choices: [{ index: 0, message: { role: 'assistant', content: 'compacted ok' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 15, completion_tokens: 5, total_tokens: 20 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      });

      const hexDump = 'deadbeef01234567'.repeat(120);
      const res = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-compact-key',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free:compact',
            messages: [
              { role: 'user', content: `Analyze dump:\n\n\n\n${hexDump}` },
              { role: 'assistant', content: 'Which section?' },
              { role: 'user', content: 'The header.' },
              { role: 'assistant', content: 'The header is intact.' },
              { role: 'user', content: 'What about the footer?' },
            ],
          }),
        },
        env,
      );

      expect(res.status).toBe(200);
      expect(Number(res.headers.get(WIRESEAL_HEADERS.COMPACTED_CHARS))).toBeGreaterThan(1500);
      expect(Number(res.headers.get(WIRESEAL_HEADERS.COMPACTED_RATIO))).toBeGreaterThan(0.5);
    });
  });

  // ===========================================================================
  // Feature 3: Zero-Cost Edge Exact-Match Response Caching (:cache)
  // ===========================================================================
  describe('3. Zero-Cost Edge Exact-Match Response Caching (:cache)', () => {
    it('serves HIT without upstream call while signing a valid Ed25519 receipt, enforces all STRICT BYPASS rules, and caches /v1/embeddings', async () => {
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v50_cache_key';
      await seedApiKeyInKv(kv, rawKey, { id: 'key_cache', userId: 'user_cache' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v50-cache');
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      let upstreamCalls = 0;
      let clockMs = Date.parse('2026-12-23T12:00:00.000Z');
      const app = createGatewayApp({
        now: () => clockMs,
        fetchImpl: async (url) => {
          upstreamCalls++;
          if (String(url).includes('/embeddings')) {
            return new Response(
              JSON.stringify({
                object: 'list',
                model: 'nvidia/nemotron-3.5-embed-8b:free',
                data: [{ object: 'embedding', index: 0, embedding: [0.1, 0.2, 0.3] }],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({
              id: `chatcmpl_cache_${upstreamCalls}`,
              object: 'chat.completion',
              created: 1766491200,
              model: 'google/gemma-4-31b-it:free',
              choices: [{ index: 0, message: { role: 'assistant', content: 'Deterministic 42' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });

      const chatReqBody = JSON.stringify({
        model: 'google/gemma-4-31b-it:free:cache',
        temperature: 0,
        messages: [{ role: 'user', content: 'What is 6 * 7?' }],
      });

      // 1. First request -> MISS (1 upstream call)
      const ctx1 = createMockExecutionContext();
      const res1 = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-cache-key',
          },
          body: chatReqBody,
        },
        env,
        ctx1.executionCtx,
      );
      expect(res1.status).toBe(200);
      expect(res1.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('MISS');
      expect(upstreamCalls).toBe(1);
      await ctx1.flushWaitUntil();

      // 2. Identical second request -> HIT (0 additional upstream calls!) + valid Ed25519 signature!
      clockMs += 5_000;
      const ctx2 = createMockExecutionContext();
      const res2 = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-cache-key',
          },
          body: chatReqBody,
        },
        env,
        ctx2.executionCtx,
      );
      expect(res2.status).toBe(200);
      expect(res2.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('HIT');
      expect(upstreamCalls).toBe(1);
      expect(res2.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();
      expect(res2.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)).not.toBe(
        res1.headers.get(WIRESEAL_HEADERS.RECEIPT_ID),
      );
      const body2 = (await res2.json()) as { choices: Array<{ message: { content: string } }> };
      expect(body2.choices[0]?.message.content).toBe('Deterministic 42');
      await ctx2.flushWaitUntil();

      // Verify Ed25519 signing key material is valid
      const signingKey = await getSigningKeyMaterial(env);
      expect(signingKey.keyId).toBe(keyId);

      // Verify X-Wireseal-Cache: auto caches when temperature === 0 and BYPASSes when temperature > 0!
      const autoZero1 = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-cache-key',
            [WIRESEAL_HEADERS.CACHE]: 'auto',
            'X-Wireseal-Cache-Ttl': '60',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            temperature: 0,
            messages: [{ role: 'user', content: 'Auto cache temp zero' }],
          }),
        },
        env,
      );
      expect(autoZero1.status).toBe(200);
      expect(autoZero1.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('MISS');
      const callsAfterAuto1 = upstreamCalls;

      const autoZero2 = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-cache-key',
            [WIRESEAL_HEADERS.CACHE]: 'auto',
            [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            temperature: 0,
            messages: [{ role: 'user', content: 'Auto cache temp zero' }],
          }),
        },
        env,
      );
      expect(autoZero2.status).toBe(200);
      expect(autoZero2.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('HIT');
      expect(upstreamCalls).toBe(callsAfterAuto1);
      expect(autoZero2.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();

      const autoNonZero = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-cache-key',
            [WIRESEAL_HEADERS.CACHE]: 'auto',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            temperature: 0.7,
            messages: [{ role: 'user', content: 'Auto cache temp 0.7' }],
          }),
        },
        env,
      );
      expect(autoNonZero.status).toBe(200);
      expect(autoNonZero.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('BYPASS');

      // 3. STRICT BYPASS when :zdr is active
      const callsBeforeZdr = upstreamCalls;
      const zdrRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'a1b2c3d4e5f60718293a4b5c6d7e8f90:cf_cache_test_key',
            'X-Wireseal-Provider': 'cloudflare-workers-ai',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-26b-a4b-it:free:cache:zdr',
            temperature: 0,
            messages: [{ role: 'user', content: 'What is 6 * 7?' }],
          }),
        },
        env,
      );
      expect(zdrRes.status).toBe(200);
      expect(zdrRes.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('BYPASS');
      expect(upstreamCalls).toBe(callsBeforeZdr + 1);

      // 4. STRICT BYPASS when X-Wireseal-Cache: no-store
      const noStoreRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-cache-key',
            [WIRESEAL_HEADERS.CACHE]: 'no-store',
          },
          body: chatReqBody,
        },
        env,
      );
      expect(noStoreRes.status).toBe(200);
      expect(noStoreRes.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('BYPASS');
      expect(upstreamCalls).toBe(callsBeforeZdr + 2);

      // 5. STRICT BYPASS when :redact found > 0 secrets
      const redactBypassRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-cache-key',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free:cache:redact',
            messages: [{ role: 'user', content: 'Secret sk-secretkey1234567890abcdef' }],
          }),
        },
        env,
      );
      expect(redactBypassRes.status).toBe(200);
      expect(redactBypassRes.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('BYPASS');
      expect(upstreamCalls).toBe(callsBeforeZdr + 3);

      // 6. Media endpoint caching: /v1/embeddings MISS -> HIT skipping upstream!
      const embedBody = JSON.stringify({
        model: 'nvidia/nemotron-3.5-embed-8b:free:cache',
        input: 'Wireseal cryptographic receipts',
      });
      const emb1 = await app.request(
        'http://api.wireseal.dev/v1/embeddings',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'nvapi-1234567890abcdefghijklmnop',
          },
          body: embedBody,
        },
        env,
      );
      expect(emb1.status).toBe(200);
      expect(emb1.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('MISS');
      expect(upstreamCalls).toBe(callsBeforeZdr + 4);

      const emb2 = await app.request(
        'http://api.wireseal.dev/v1/embeddings',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'nvapi-1234567890abcdefghijklmnop',
          },
          body: embedBody,
        },
        env,
      );
      expect(emb2.status).toBe(200);
      expect(emb2.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('HIT');
      expect(upstreamCalls).toBe(callsBeforeZdr + 4); // Zero extra upstream calls!

      // 7. STRICT BYPASS when stream: true or :online is active
      const streamBypassApp = createGatewayApp({
        now: () => clockMs,
        fetchImpl: async (url) => {
          if (String(url).includes('duckduckgo') || String(url).includes('wikipedia')) {
            return new Response('', { status: 404 });
          }
          return new Response(
            createSseStream([
              'data: {"id":"chatcmpl_sb","object":"chat.completion.chunk","created":1766491200,"model":"google/gemma-4-31b-it:free","choices":[{"index":0,"delta":{"role":"assistant","content":"hi"},"finish_reason":"stop"}]}\n\n',
              'data: [DONE]\n\n',
            ]),
            { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
          );
        },
      });
      const streamBypassRes = await streamBypassApp.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-cache-key',
            [WIRESEAL_HEADERS.CACHE]: 'auto',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            stream: true,
            temperature: 0,
            messages: [{ role: 'user', content: 'Stream auto bypass test' }],
          }),
        },
        env,
      );
      expect(streamBypassRes.status).toBe(200);
      expect(streamBypassRes.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('BYPASS');
      await streamBypassRes.text();

      // Streaming bypasses even explicit caching.
      const streamCacheMissRes = await streamBypassApp.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-cache-key',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free:cache',
            stream: true,
            messages: [{ role: 'user', content: 'Explicit stream cache test' }],
          }),
        },
        env,
      );
      expect(streamCacheMissRes.status).toBe(200);
      expect(streamCacheMissRes.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('BYPASS');
      await streamCacheMissRes.text();

      const streamCacheHitRes = await streamBypassApp.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-cache-key',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free:cache',
            stream: true,
            messages: [{ role: 'user', content: 'Explicit stream cache test' }],
          }),
        },
        env,
      );
      expect(streamCacheHitRes.status).toBe(200);
      expect(streamCacheHitRes.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('BYPASS');
      const streamHitText = await streamCacheHitRes.text();
      expect(streamHitText).toContain('"content":"hi"');
      expect(streamHitText).toContain(': wireseal-receipt ');

      const onlineBypassRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-cache-key',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free:cache:online',
            messages: [{ role: 'user', content: 'Online bypass test' }],
          }),
        },
        env,
      );
      expect(onlineBypassRes.status).toBe(200);
      expect(onlineBypassRes.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('BYPASS');

      // 8. Media caching on /v1/decisions, /v1/rerank, and /v1/ocr (MISS -> HIT!)
      let mediaCalls = 0;
      const mediaCacheApp = createGatewayApp({
        now: () => clockMs,
        fetchImpl: async (url) => {
          mediaCalls++;
          const u = String(url);
          if (u.includes('/decisions')) {
            return new Response(JSON.stringify({ answers: { safe: true } }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          if (u.includes('/rerank')) {
            return new Response(
              JSON.stringify({ results: [{ index: 0, relevance_score: 0.99 }] }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({ choices: [{ message: { content: 'Extracted OCR text' } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });

      const decReq = {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-dec',
          [WIRESEAL_HEADERS.CACHE]: 'true',
        },
        body: JSON.stringify({
          model: 'wireseal/decision',
          state: { text: 'Hello' },
          questions: { safe: { type: 'predicate', criteria: { true: 'safe', false: 'unsafe' } } },
        }),
      };
      const dec1 = await mediaCacheApp.request('http://api.wireseal.dev/v1/decisions', decReq, env);
      const dec2 = await mediaCacheApp.request('http://api.wireseal.dev/v1/decisions', decReq, env);
      expect(dec1.status).toBe(200);
      expect(dec1.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('MISS');
      expect(dec2.status).toBe(200);
      expect(dec2.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('HIT');
      expect(mediaCalls).toBe(1);

      const rerankReq = {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'cohere_trial_key_123456',
          'X-Wireseal-Provider': 'cohere',
          [WIRESEAL_HEADERS.CACHE]: 'true',
        },
        body: JSON.stringify({
          model: 'cohere/rerank-v5.0-fast',
          query: 'cryptographic receipt',
          documents: ['Ed25519 receipt', 'banana bread'],
        }),
      };
      const rr1 = await mediaCacheApp.request('http://api.wireseal.dev/v1/rerank', rerankReq, env);
      const rr2 = await mediaCacheApp.request('http://api.wireseal.dev/v1/rerank', rerankReq, env);
      expect(rr1.status).toBe(200);
      expect(rr1.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('MISS');
      expect(rr2.status).toBe(200);
      expect(rr2.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('HIT');
      expect(mediaCalls).toBe(2);

      const ocrReq = {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'moondream_key_123456',
          'X-Wireseal-Provider': 'moondream',
          [WIRESEAL_HEADERS.CACHE]: 'true',
        },
        body: JSON.stringify({
          model: 'moondream/moondream3.1-9b-a2b',
          image_url: 'https://example.com/doc.png',
        }),
      };
      const ocr1 = await mediaCacheApp.request('http://api.wireseal.dev/v1/ocr', ocrReq, env);
      const ocr2 = await mediaCacheApp.request('http://api.wireseal.dev/v1/ocr', ocrReq, env);
      expect(ocr1.status).toBe(200);
      expect(ocr1.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('MISS');
      expect(ocr2.status).toBe(200);
      expect(ocr2.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('HIT');
      expect(mediaCalls).toBe(3);

      // Verify Ed25519 receipt verification helper works with a persisted cache-HIT receipt!
      const { createSignedWiresealReceipt } = await import('../lib/receipt-stream.js');
      const { sha256Hex } = await import('@wireseal/shared');
      const sampleReceipt: WiresealReceipt = await createSignedWiresealReceipt({
        env,
        modelRequested: 'google/gemma-4-31b-it:free:cache',
        modelServed: 'google/gemma-4-31b-it:free',
        upstreamProvider: 'openrouter',
        upstreamRequestId: 'edge-cache-hit',
        proofTier: 'T1-Audited',
        quotaSource: 'byok',
        stream: false,
        requestSha256: await sha256Hex('req'),
        responseSha256: await sha256Hex('res'),
        promptTokens: 10,
        completionTokens: 4,
        ttftMs: 1,
        latencyMs: 1,
      });
      const verified = await verifyReceipt(sampleReceipt, signingKey.publicKey);
      expect(verified).toBe(true);
    });
  });

  // ===========================================================================
  // Feature 4: Live Web Search Grounding (:online)
  // ===========================================================================
  describe('4. Live Web Search Grounding (:online)', () => {
    it('blocks :online + :zdr with 422 zdr_online_conflict unless explicitly overridden, injects DDG/Wikipedia context, and enables native x-kado-web-search: on', async () => {
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v50_online_key';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_online' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      const captured = {
        payload: null as Record<string, unknown> | null,
        kadoSearchHeader: null as string | null,
      };

      const app = createGatewayApp({
        now: () => Date.parse('2026-12-23T15:00:00.000Z'),
        fetchImpl: async (input, init) => {
          const url = String(input);
          if (url.startsWith('https://html.duckduckgo.com/html/')) {
            return new Response(
              `<div class="result">
                <a class="result__a" href="https://wireseal.dev/changelog">Wireseal V5.0 Release</a>
                <a class="result__snippet">Wireseal V5.0 launches reversible secret redaction and live search.</a>
              </div>`,
              { status: 200, headers: { 'Content-Type': 'text/html' } },
            );
          }
          if (url.startsWith('https://en.wikipedia.org/w/api.php')) {
            return new Response(
              JSON.stringify([
                'wireseal',
                ['Ed25519'],
                ['Ed25519 is an EdDSA digital signature scheme using Curve25519.'],
                ['https://en.wikipedia.org/wiki/EdDSA'],
              ]),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }

          captured.payload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          captured.kadoSearchHeader = new Headers(init?.headers).get('x-kado-web-search');
          return new Response(
            JSON.stringify({
              id: 'chatcmpl_online_1',
              object: 'chat.completion',
              created: 1766502000,
              model: 'deepseek/deepseek-v4.1-flash-1017',
              choices: [{ index: 0, message: { role: 'assistant', content: 'Grounded answer!' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 80, completion_tokens: 12, total_tokens: 92 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });

      // 1. :online + :zdr without override -> 422 zdr_online_conflict
      const conflictRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-online-key',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free:zdr:online',
            messages: [{ role: 'user', content: 'Latest Wireseal V5 news' }],
          }),
        },
        env,
      );
      expect(conflictRes.status).toBe(422);
      const conflictJson = (await conflictRes.json()) as { error: { code: string } };
      expect(conflictJson.error.code).toBe('zdr_online_conflict');

      // 2. :online on Kado sets native `x-kado-web-search: on` AND injects DDG + Wikipedia grounding block!
      const onlineRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'kado_live_1234567890abcdef',
          },
          body: JSON.stringify({
            model: 'deepseek/deepseek-v4.1-flash-1017:online',
            messages: [{ role: 'user', content: 'What is in Wireseal V5.0?' }],
          }),
        },
        env,
      );
      expect(onlineRes.status).toBe(200);
      expect(onlineRes.headers.get(WIRESEAL_HEADERS.WEB_SEARCH)).toBe('active');
      expect(onlineRes.headers.get(WIRESEAL_HEADERS.WEB_SOURCES)).toBe('2');
      expect(captured.kadoSearchHeader).toBe('on');
      const sentMsgs = captured.payload?.messages as Array<{ role: string; content: string }>;
      expect(sentMsgs[0]?.role).toBe('system');
      expect(sentMsgs[0]?.content).toContain('[Live Web Search Results — 2026-12-23 UTC]');
      expect(sentMsgs[0]?.content).toContain('Wireseal V5.0 Release');
      expect(sentMsgs[0]?.content).toContain('https://en.wikipedia.org/wiki/EdDSA');

      // 3. :online + :zdr WITH explicit X-Wireseal-Allow-Online-With-Zdr: true override succeeds!
      const overrideRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'a1b2c3d4e5f60718293a4b5c6d7e8f90:cf_online_test_key',
            'X-Wireseal-Provider': 'cloudflare-workers-ai',
            'X-Wireseal-Allow-Online-With-Zdr': 'true',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-26b-a4b-it:free:zdr:online',
            messages: [{ role: 'user', content: 'Wireseal release' }],
          }),
        },
        env,
      );
      expect(overrideRes.status).toBe(200);
      expect(overrideRes.headers.get(WIRESEAL_HEADERS.WEB_SEARCH)).toBe('active');
      expect(overrideRes.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('true');

      // 4. Non-fatal offline/error web search still succeeds with 0 sources!
      const offlineApp = createGatewayApp({
        now: () => Date.parse('2026-12-23T15:00:00.000Z'),
        fetchImpl: async (input) => {
          const url = String(input);
          if (url.includes('duckduckgo.com') || url.includes('wikipedia.org')) {
            throw new Error('Simulated offline network');
          }
          return new Response(
            JSON.stringify({
              id: 'chatcmpl_offline_online',
              object: 'chat.completion',
              created: 1766502000,
              model: 'google/gemma-4-31b-it:free',
              choices: [{ index: 0, message: { role: 'assistant', content: 'Still succeeded!' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });
      const offlineRes = await offlineApp.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-online-key',
            [WIRESEAL_HEADERS.ONLINE]: 'true',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            messages: [{ role: 'user', content: 'Offline check' }],
          }),
        },
        env,
      );
      expect(offlineRes.status).toBe(200);
      expect(offlineRes.headers.get(WIRESEAL_HEADERS.WEB_SEARCH)).toBe('active');
      expect(offlineRes.headers.get(WIRESEAL_HEADERS.WEB_SOURCES)).toBe('0');
    });
  });

  // ===========================================================================
  // Feature 5: Strict Structured Output (`json_schema`) Enforcement & Auto-Repair
  // ===========================================================================
  describe('5. Strict Structured Output (json_schema) Enforcement & Auto-Repair', () => {
    it('validates schema rules, strips markdown fences/trailing commas (validated), and runs 1 auto-repair retry (repaired)', async () => {
      const schema = {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['ok', 'fail'] },
          score: { type: 'integer' },
          tags: { type: 'array', items: { type: 'string' } },
        },
        required: ['status', 'score'],
        additionalProperties: false,
      };

      const cleaned = cleanAndParseJson('```json\n{"status":"ok","score":99,}\n```');
      expect(cleaned.ok).toBe(true);
      if (cleaned.ok) {
        expect(validateAgainstJsonSchema(cleaned.value, schema).valid).toBe(true);
      }

      const invalidCheck = validateAgainstJsonSchema(
        { status: 'maybe', score: 3.5, extra: true },
        schema,
      );
      expect(invalidCheck.valid).toBe(false);
      expect(invalidCheck.errors.length).toBeGreaterThanOrEqual(3);

      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v50_json_schema';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_json_schema' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      // Test auto-repair retry on non-native provider (vaaya): Attempt 1 returns invalid schema, Attempt 2 repairs!
      let callNum = 0;
      const seenBodies: Array<Record<string, unknown>> = [];
      const app = createGatewayApp({
        fetchImpl: async (_url, init) => {
          callNum++;
          seenBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          const content =
            callNum !== 2
              ? '```json\n{"status":"invalid_enum"}\n```'
              : '{"status":"ok","score":100,"tags":["verified"]}';
          return new Response(
            JSON.stringify({
              id: `chatcmpl_so_${callNum}`,
              object: 'chat.completion',
              created: 1766491200,
              model: 'google/gemma-4-26b-a4b-it:free',
              choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });

      const requestStructured = () => app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'vaaya_sk_non_native_key',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-26b-a4b-it:free',
            response_format: {
              type: 'json_schema',
              json_schema: { name: 'audit_result', strict: true, schema },
            },
            messages: [{ role: 'user', content: 'Audit this' }],
          }),
        },
        env,
      );

      const repairedRes = await requestStructured();
      expect(repairedRes.status).toBe(200);
      expect(callNum).toBe(2);
      expect(repairedRes.headers.get(WIRESEAL_HEADERS.STRUCTURED_OUTPUT)).toBe('repaired');
      const repairedBody = (await repairedRes.json()) as {
        choices: Array<{ message: { content: string } }>;
      };
      expect(JSON.parse(repairedBody.choices[0]!.message.content)).toEqual({
        status: 'ok',
        score: 100,
        tags: ['verified'],
      });
      // Repair prompt contained the validation errors and schema!
      const repairMsgs = seenBodies[1]?.messages as Array<{ role: string; content: string }>;
      expect(repairMsgs[repairMsgs.length - 1]?.content).toContain('missing required property "score"');
      const failed = await requestStructured();
      expect(failed.headers.get(WIRESEAL_HEADERS.STRUCTURED_OUTPUT)).toBe('failed');
      expect(await failed.json()).toMatchObject({
        usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
      });
    });

    it('prioritizes JSON_SCHEMA_NATIVE_PROVIDERS in router.ts and emits X-Wireseal-Structured-Output: native', async () => {
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v50_native_schema';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_native_schema' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      const app = createGatewayApp({
        resolveUserCredentials: async () => [
          { provider: 'vaaya', keyLabel: 'primary', apiKey: 'vaaya_sk_test', quotaSource: 'byok' },
          { provider: 'openrouter', keyLabel: 'primary', apiKey: 'sk-or-v1-native', quotaSource: 'oauth-openrouter' },
        ],
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              id: 'chatcmpl_native_so',
              object: 'chat.completion',
              created: 1766491200,
              model: 'google/gemma-4-31b-it:free',
              choices: [{ index: 0, message: { role: 'assistant', content: '{"ok":true}' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 15, completion_tokens: 5, total_tokens: 20 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      });

      const res = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            response_format: {
              type: 'json_schema',
              json_schema: {
                name: 'bool_out',
                schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
              },
            },
            messages: [{ role: 'user', content: 'return ok' }],
          }),
        },
        env,
      );

      expect(res.status).toBe(200);
      expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('openrouter');
      expect(res.headers.get(WIRESEAL_HEADERS.STRUCTURED_OUTPUT)).toBe('native');
    });
  });

  // ===========================================================================
  // Feature 6: Session-Sticky Provider Affinity + Prompt Caching Analytics
  // ===========================================================================
  describe('6. Session-Sticky Provider Affinity & Prompt Caching Passthrough/Analytics', () => {
    it('pins session to sticky provider across turns, forwards prompt_cache_key, surfaces X-Wireseal-Cache-Read-Tokens, and records cachedTokens in DO', async () => {
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v50_sticky_key';
      await seedApiKeyInKv(kv, rawKey, { id: 'key_sticky', userId: 'user_sticky' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

      const envRef: { current: ReturnType<typeof createBaseTestEnv> } = { current: createBaseTestEnv() };
      const { namespace } = createShardedDoNamespace(envRef);
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        QUOTA_DO: namespace,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });
      envRef.current = env;

      const providersHit: string[] = [];
      let capturedPromptCacheKey: unknown = undefined;
      let clockMs = Date.parse('2026-12-23T14:00:00.000Z');

      const app = createGatewayApp({
        now: () => clockMs,
        resolveUserCredentials: async () => [
          { provider: 'openrouter', keyLabel: 'primary', apiKey: 'sk-or-v1-sticky', quotaSource: 'oauth-openrouter' },
          { provider: 'vaaya', keyLabel: 'primary', apiKey: 'vaaya_sk_sticky', quotaSource: 'byok' },
        ],
        fetchImpl: async (input, init) => {
          const url = String(input);
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          if (body.prompt_cache_key !== undefined) {
            capturedPromptCacheKey = body.prompt_cache_key;
          }
          if (url.includes('vaaya.ai')) {
            providersHit.push('vaaya');
            return new Response(
              JSON.stringify({
                id: 'chatcmpl_vaaya_sticky',
                object: 'chat.completion',
                created: 1766498400,
                model: 'google/gemma-4-26b-a4b-it:free',
                choices: [{ index: 0, message: { role: 'assistant', content: 'from vaaya' }, finish_reason: 'stop' }],
                usage: {
                  prompt_tokens: 1000,
                  completion_tokens: 20,
                  total_tokens: 1020,
                  prompt_tokens_details: { cached_tokens: 800 },
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          providersHit.push('openrouter');
          return new Response(
            JSON.stringify({
              id: 'chatcmpl_or_sticky',
              object: 'chat.completion',
              created: 1766498400,
              model: 'google/gemma-4-26b-a4b-it:free',
              choices: [{ index: 0, message: { role: 'assistant', content: 'from openrouter' }, finish_reason: 'stop' }],
              usage: {
                prompt_tokens: 1000,
                completion_tokens: 20,
                total_tokens: 1020,
                prompt_tokens_details: { cached_tokens: 750 },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });

      // Turn 1: explicitly route to vaaya with X-Wireseal-Session-Id -> records affinity = vaaya!
      const ctx1 = createMockExecutionContext();
      const r1 = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.SESSION_ID]: 'sess_agent_007',
            [WIRESEAL_HEADERS.PROVIDER_ORDER]: 'vaaya,openrouter',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-26b-a4b-it:free',
            messages: [{ role: 'user', content: 'Turn 1' }],
          }),
        },
        env,
        ctx1.executionCtx,
      );
      expect(r1.status).toBe(200);
      expect(r1.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');
      expect(r1.headers.get(WIRESEAL_HEADERS.CACHE_READ_TOKENS)).toBe('800');
      await ctx1.flushWaitUntil();

      // Turn 2: same X-Wireseal-Session-Id WITHOUT order header -> stays sticky on vaaya instead of openrouter!
      clockMs += 30_000;
      const ctx2 = createMockExecutionContext();
      const r2 = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.SESSION_ID]: 'sess_agent_007',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-26b-a4b-it:free',
            messages: [
              { role: 'user', content: 'Turn 1' },
              { role: 'assistant', content: 'from vaaya' },
              { role: 'user', content: 'Turn 2' },
            ],
          }),
        },
        env,
        ctx2.executionCtx,
      );
      expect(r2.status).toBe(200);
      expect(r2.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');
      await ctx2.flushWaitUntil();

      // Turn 3: new session on OpenRouter with prompt_cache_key -> forwards prompt_cache_key and reports cached_tokens!
      const ctx3 = createMockExecutionContext();
      const r3 = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.SESSION_ID]: 'sess_fresh_or',
            [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'openrouter',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-26b-a4b-it:free',
            prompt_cache_key: 'repo_v50_prefix_key',
            messages: [{ role: 'user', content: 'Check cache key' }],
          }),
        },
        env,
        ctx3.executionCtx,
      );
      expect(r3.status).toBe(200);
      expect(capturedPromptCacheKey).toBe('repo_v50_prefix_key');
      expect(r3.headers.get(WIRESEAL_HEADERS.CACHE_READ_TOKENS)).toBe('750');
      await ctx3.flushWaitUntil();

      expect(providersHit).toEqual(['vaaya', 'vaaya', 'openrouter']);

      // Verify cachedTokens accumulated in QuotaCoordinatorDO telemetry (800 + 800 + 750 = 2350)
      const telRes = await app.request(
        'http://api.wireseal.dev/v1/account/telemetry?days=7',
        { headers: { Authorization: `Bearer ${rawKey}` } },
        env,
      );
      const tel = (await telRes.json()) as UserDailyTelemetry;
      expect(tel.totalsInWindow.cachedTokens).toBe(2350);

      // Turn 4 & 5: implicit session affinity WITHOUT X-Wireseal-Session-Id (hashed from systemPrompt + firstUserTurn)
      const imp1 = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_ORDER]: 'vaaya,openrouter',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-26b-a4b-it:free',
            messages: [
              { role: 'system', content: 'You are a TypeScript assistant.' },
              { role: 'user', content: 'Fix my tsconfig.' },
            ],
          }),
        },
        env,
      );
      expect(imp1.status).toBe(200);
      expect(imp1.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');

      const imp2 = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-26b-a4b-it:free',
            messages: [
              { role: 'system', content: 'You are a TypeScript assistant.' },
              { role: 'user', content: 'Fix my tsconfig.' },
              { role: 'assistant', content: 'from vaaya' },
              { role: 'user', content: 'Also check strictNullChecks.' },
            ],
          }),
        },
        env,
      );
      expect(imp2.status).toBe(200);
      expect(imp2.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');
    });
  });

  // ===========================================================================
  // Feature 7: Granular Request-Level Routing (body.provider + X-Wireseal-Provider-*)
  // ===========================================================================
  describe('7. Granular Request-Level Provider Routing (order, ignore, only, sort, allow_fallbacks)', () => {
    it('enforces body.provider and header routing constraints accurately including allow_fallbacks: false', async () => {
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v50_routing_key';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_routing' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      let forceFirst429 = false;
      const app = createGatewayApp({
        resolveUserCredentials: async () => [
          { provider: 'openrouter', keyLabel: 'primary', apiKey: 'sk-or-v1-r', quotaSource: 'oauth-openrouter' },
          { provider: 'groq', keyLabel: 'primary', apiKey: 'gsk_r_1234567890abcdefghij', quotaSource: 'byok' },
          { provider: 'google-ai-studio', keyLabel: 'primary', apiKey: 'AIzaSyD1234567890abcdefghijklmnop12345', quotaSource: 'byok' },
          { provider: 'vaaya', keyLabel: 'primary', apiKey: 'vaaya_sk_r', quotaSource: 'byok' },
        ],
        fetchImpl: async (input) => {
          const url = String(input);
          if (forceFirst429 && url.includes('vaaya.ai')) {
            return new Response(JSON.stringify({ error: { message: 'vaaya busy' } }), {
              status: 429,
              headers: { 'Content-Type': 'application/json', 'Retry-After': '60' },
            });
          }
          if (url.includes('generativelanguage.googleapis.com')) {
            return new Response(
              JSON.stringify({
                modelVersion: 'gemma-4-26b-a4b-it',
                candidates: [{ content: { parts: [{ text: 'from google' }] }, finishReason: 'STOP' }],
                usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15, cachedContentTokenCount: 400 },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({
              id: 'chatcmpl_route_ok',
              object: 'chat.completion',
              created: 1766491200,
              model: 'google/gemma-4-26b-a4b-it:free',
              choices: [{ index: 0, message: { role: 'assistant', content: 'routed ok' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });

      // 1. body.provider.order puts google-ai-studio first (and Gemini cachedContentTokenCount surfaces header!)
      const orderRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'google/gemma-4-26b-a4b-it:free',
            provider: { order: ['google-ai-studio', 'openrouter'] },
            messages: [{ role: 'user', content: 'Order test' }],
          }),
        },
        env,
      );
      expect(orderRes.status).toBe(200);
      expect(orderRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('google-ai-studio');
      expect(orderRes.headers.get(WIRESEAL_HEADERS.CACHE_READ_TOKENS)).toBe('400');

      // 2. body.provider.ignore excludes openrouter & google-ai-studio -> selects vaaya
      const ignoreRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'google/gemma-4-26b-a4b-it:free',
            provider: { ignore: ['openrouter', 'google-ai-studio'] },
            messages: [{ role: 'user', content: 'Ignore test' }],
          }),
        },
        env,
      );
      expect(ignoreRes.status).toBe(200);
      expect(ignoreRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');

      // 3. body.provider.only restricts strictly to ['groq'] which is not on gemma-4-26b -> fails closed 422!
      const onlyNoMatch = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'google/gemma-4-26b-a4b-it:free',
            provider: { only: ['groq'] },
            messages: [{ role: 'user', content: 'Only mismatch' }],
          }),
        },
        env,
      );
      expect(onlyNoMatch.status).toBe(422);
      const onlyErr = (await onlyNoMatch.json()) as { error: { code: string } };
      expect(onlyErr.error.code).toBe('provider_routing_no_match');

      // 4. X-Wireseal-Sort: zdr prioritizes ZDR route (vaaya) ahead of non-ZDR google-ai-studio
      const sortZdrRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.SORT]: 'zdr',
            [WIRESEAL_HEADERS.PROVIDER_IGNORE]: 'openrouter',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-26b-a4b-it:free',
            messages: [{ role: 'user', content: 'Sort ZDR test' }],
          }),
        },
        env,
      );
      expect(sortZdrRes.status).toBe(200);
      expect(sortZdrRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');

      // 5. provider.allow_fallbacks: false blocks failover when top route returns 429!
      forceFirst429 = true;
      const noFbRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'google/gemma-4-26b-a4b-it:free',
            provider: { order: ['vaaya', 'openrouter'], allow_fallbacks: false },
            messages: [{ role: 'user', content: 'No fallback test' }],
          }),
        },
        env,
      );
      expect(noFbRes.status).toBe(429);
    });
  });

  // ===========================================================================
  // Feature 8: Scoped Virtual Keys Enforcement
  // ===========================================================================
  describe('8. Scoped Virtual Keys Enforcement (401 api_key_expired + 403 model_not_allowed_for_key + defaults)', () => {
    it('enforces 401 api_key_expired, 403 model_not_allowed_for_key across LLM & media routes, and applies key default flags', async () => {
      const kv = new MockKVNamespace();
      const nowMs = Date.parse('2026-12-23T12:00:00.000Z');
      const expiredKey = 'wsl_live_v50_expired_key';
      const scopedKey = 'wsl_live_v50_scoped_custom';
      const defaultFlagsKey = 'wsl_live_v50_defaults_key';

      await seedApiKeyInKv(kv, expiredKey, {
        id: 'key_expired',
        userId: 'user_scope',
        expiresAt: new Date(nowMs - 60_000).toISOString(),
      });
      await seedApiKeyInKv(kv, scopedKey, {
        id: 'key_scoped',
        userId: 'user_scope',
        scopePreset: 'custom',
        allowedModels: ['google/*'],
      });
      await seedApiKeyInKv(kv, defaultFlagsKey, {
        id: 'key_defaults',
        userId: 'user_scope',
        redactSecrets: true,
        compactContext: true,
        cacheEnabled: true,
      });

      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      const app = createGatewayApp({
        now: () => nowMs,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              id: 'chatcmpl_scope_ok',
              object: 'chat.completion',
              created: 1766491200,
              model: 'google/gemma-4-31b-it:free',
              choices: [{ index: 0, message: { role: 'assistant', content: 'allowed ok' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      });

      // 1. Expired API key -> 401 api_key_expired
      const expRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${expiredKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            messages: [{ role: 'user', content: 'hi' }],
          }),
        },
        env,
      );
      expect(expRes.status).toBe(401);
      const expJson = (await expRes.json()) as { error: { code: string } };
      expect(expJson.error.code).toBe('api_key_expired');

      // 2. Scoped key (`google/*`) rejects non-google model on /v1/chat/completions, /v1/messages, /v1/responses, and /v1/embeddings -> 403 model_not_allowed_for_key!
      for (const reqCase of [
        {
          path: '/v1/chat/completions',
          body: { model: 'z-ai/glm-5.3:free', messages: [{ role: 'user', content: 'hi' }] },
        },
        {
          path: '/v1/messages',
          body: { model: 'z-ai/glm-5.3:free', max_tokens: 64, messages: [{ role: 'user', content: 'hi' }] },
        },
        {
          path: '/v1/responses',
          body: { model: 'z-ai/glm-5.3:free', input: 'hi' },
        },
        {
          path: '/v1/embeddings',
          body: { model: 'nvidia/nemotron-3.5-embed-8b:free', input: 'hello' },
        },
      ]) {
        const res = await app.request(
          `http://api.wireseal.dev${reqCase.path}`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${scopedKey}`,
              'Content-Type': 'application/json',
              [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-scope',
            },
            body: JSON.stringify(reqCase.body),
          },
          env,
        );
        expect(res.status, `expected 403 on ${reqCase.path}`).toBe(403);
        const errJson = (await res.json()) as { error: { code: string } };
        expect(errJson.error.code).toBe('model_not_allowed_for_key');
      }

      // Allowed `google/*` model succeeds 200!
      const okRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${scopedKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-scope',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            messages: [{ role: 'user', content: 'hi' }],
          }),
        },
        env,
      );
      expect(okRes.status).toBe(200);

      // 3. Key defaults (`redactSecrets`, `compactContext`, `cacheEnabled`) activate automatically with zero headers/modifiers!
      const defRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${defaultFlagsKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-defaults',
          },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            messages: [
              { role: 'user', content: 'Clean prompt\n\n\n\nno secrets' },
              { role: 'assistant', content: 'Understood.' },
              { role: 'user', content: 'Continue.' },
              { role: 'assistant', content: 'Ready.' },
              { role: 'user', content: 'Summarize.' },
            ],
          }),
        },
        env,
      );
      expect(defRes.status).toBe(200);
      expect(defRes.headers.get(WIRESEAL_HEADERS.REDACTED_COUNT)).toBe('0');
      expect(Number(defRes.headers.get(WIRESEAL_HEADERS.COMPACTED_CHARS))).toBeGreaterThan(0);
      expect(defRes.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('BYPASS');

      // 4. scopePreset: 'fast' blocks non-fast flagship models with 403 model_not_allowed_for_key!
      const fastKey = 'wsl_live_v50_fast_preset_key';
      await seedApiKeyInKv(kv, fastKey, {
        id: 'key_fast_preset',
        userId: 'user_scope',
        scopePreset: 'fast',
      });
      const blockedByFast = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${fastKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-scope',
          },
          body: JSON.stringify({
            model: 'z-ai/glm-5.3:free',
            messages: [{ role: 'user', content: 'hi' }],
          }),
        },
        env,
      );
      expect(blockedByFast.status).toBe(403);
      const fastErr = (await blockedByFast.json()) as { error: { code: string } };
      expect(fastErr.error.code).toBe('model_not_allowed_for_key');
    });
  });

  // ===========================================================================
  // Feature 9: Multi-Day (7d / 30d) Usage & Per-Key/Per-Model Telemetry
  // ===========================================================================
  describe('9. Multi-Day (7d / 30d) Usage, Per-Key/Per-Model Breakdowns & Recent Non-PII Logs', () => {
    it('tracks 7d/30d series, per-key and per-model breakdowns, caps recentLogs at 50, persists across cold DO restart, and prunes >35d rows', async () => {
      const { state } = createSqliteDoState();
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v50_telemetry_key';
      await seedApiKeyInKv(kv, rawKey, { id: 'key_primary', userId: 'user_metrics' });

      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_INTERNAL_SECRET: 'internal_v50_secret',
      });
      const coordinator = new QuotaCoordinatorDO(state, env);

      const todayMs = Date.parse('2026-12-23T12:00:00.000Z');
      const DAY = 24 * 60 * 60 * 1000;

      // Record an ancient call 40 days ago (should be pruned beyond 35 days!)
      await coordinator.recordCompletedCall({
        userId: 'user_metrics',
        apiKeyId: 'key_ancient',
        modelId: 'z-ai/glm-5.3:free',
        provider: 'openrouter',
        promptTokens: 500,
        completionTokens: 100,
        latencyMs: 300,
        nowMs: todayMs - 40 * DAY,
      });

      // Record a call 15 days ago (included in 30d window, excluded from 7d window!)
      await coordinator.recordCompletedCall({
        userId: 'user_metrics',
        apiKeyId: 'key_ci',
        modelId: 'qwen/qwen3.8-27b',
        provider: 'groq',
        promptTokens: 2000,
        completionTokens: 400,
        cachedTokens: 500,
        latencyMs: 120,
        nowMs: todayMs - 15 * DAY,
      });

      // Record 55 calls over the last 2 days to test 50-row cap on recentLogs + per-key/per-model aggregation!
      for (let i = 0; i < 55; i++) {
        await coordinator.recordCompletedCall({
          userId: 'user_metrics',
          apiKeyId: i % 3 === 0 ? 'key_ci' : 'key_primary',
          modelId: i % 2 === 0 ? 'z-ai/glm-5.3:free' : 'google/gemma-4-31b-it:free',
          modelRequested: i % 2 === 0 ? 'z-ai/glm-5.3:free:redact' : 'google/gemma-4-31b-it:free',
          provider: i % 2 === 0 ? 'openrouter' : 'vaaya',
          promptTokens: 100,
          completionTokens: 50,
          cachedTokens: i % 5 === 0 ? 40 : 0,
          cacheHit: i % 10 === 0,
          status: 200,
          latencyMs: 200,
          failoversDodged: i === 0 ? 2 : 0,
          redactedCount: i % 2 === 0 ? 1 : 0,
          webSearchSources: i === 1 ? 3 : 0,
          receiptId: `rcpt_test_metric_${String(i).padStart(4, '0')}`,
          nowMs: todayMs - (i < 10 ? DAY : 0) + i * 1000,
        });
      }

      // Flush to SQLite via alarm() and verify cold restart durability + 35-day pruning!
      await coordinator.alarm();
      const restarted = new QuotaCoordinatorDO(state, env);

      const quotaNamespace: DurableObjectNamespaceLike = {
        idFromName: (name) => name,
        get: () => restarted,
      };
      const appEnv = { ...env, QUOTA_DO: quotaNamespace };
      const app = createGatewayApp({ now: () => todayMs + 60_000 });

      // 1. Query 7-day window via internal secret
      const res7 = await app.request(
        'http://api.wireseal.dev/v1/account/telemetry?userId=user_metrics&days=7',
        { headers: { 'X-Wireseal-Internal-Secret': 'internal_v50_secret' } },
        appEnv,
      );
      expect(res7.status).toBe(200);
      const tel7 = (await res7.json()) as UserDailyTelemetry;
      expect(tel7.daysRequested).toBe(7);
      expect(tel7.dailySeries).toHaveLength(7);
      expect(tel7.requestsToday).toBe(45);
      expect(tel7.totalsInWindow.requests).toBe(55);
      expect(tel7.totalsInWindow.cacheHits).toBe(6);
      expect(tel7.totalsInWindow.cachedTokens).toBe(440);
      expect(tel7.totalsInWindow.failovers).toBe(2);
      expect(tel7.recentLogs).toHaveLength(50);
      expect(tel7.recentLogs[0]?.timestampMs).toBeGreaterThan(tel7.recentLogs[49]!.timestampMs);
      expect(tel7.byApiKey.map((k) => k.apiKeyId).sort()).toEqual(['key_ci', 'key_primary']);
      expect(tel7.byModel.map((m) => m.modelId).sort()).toEqual([
        'google/gemma-4-31b-it:free',
        'z-ai/glm-5.3:free',
      ]);

      // 2. Query 30-day window -> includes the call from 15 days ago (`qwen/qwen3.8-27b`) and pruned the 40-day-old call!
      const res30 = await app.request(
        'http://api.wireseal.dev/v1/account/telemetry?userId=user_metrics&days=30',
        { headers: { Authorization: `Bearer ${rawKey}` } },
        appEnv,
      );
      expect(res30.status).toBe(200);
      const tel30 = (await res30.json()) as UserDailyTelemetry;
      expect(tel30.daysRequested).toBe(30);
      expect(tel30.dailySeries).toHaveLength(30);
      expect(tel30.hourlySeries).toBeUndefined();
      expect(tel30.totalsInWindow.requests).toBe(56); // 55 recent + 1 from 15d ago
      expect(tel30.totalsInWindow.cachedTokens).toBe(940); // 440 + 500
      expect(tel30.byModel.some((m) => m.modelId === 'qwen/qwen3.8-27b')).toBe(true);
      // 40-day-old `key_ancient` was pruned!
      expect(tel30.byApiKey.some((k) => k.apiKeyId === 'key_ancient')).toBe(false);
    });

    it('tracks 24h hourlySeries (days=1 & window=24h), returns 24 contiguous UTC buckets, blends RAM+SQLite, backfills legacy recent_request_logs, and prunes >48h rows', async () => {
      expect(clampTelemetryDays(1)).toBe(1);

      const { state, sqlite } = createSqliteDoState();
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v51_hourly_24h_key';
      await seedApiKeyInKv(kv, rawKey, { id: 'key_day', userId: 'user_hourly' });

      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_INTERNAL_SECRET: 'internal_v51_hourly',
      });
      const coordinator = new QuotaCoordinatorDO(state, env);

      const HOUR = 60 * 60 * 1000;
      // Anchor at 06:30 UTC so the 24h rolling window spans yesterday (07..23) and today (00..06)!
      const nowMs = Date.parse('2026-12-23T06:30:00.000Z');

      // 1. Stale calls >48h ago (50h ago & 49h ago -> must be pruned from hourly_usage_metrics!)
      await coordinator.recordCompletedCall({
        userId: 'user_hourly',
        apiKeyId: 'key_stale_50h',
        modelId: 'qwen/qwen3.8-27b',
        provider: 'groq',
        promptTokens: 300,
        completionTokens: 100,
        latencyMs: 150,
        nowMs: nowMs - 50 * HOUR, // 2026-12-21T04
      });
      await coordinator.recordCompletedCall({
        userId: 'user_hourly',
        apiKeyId: 'key_stale_49h',
        modelId: 'qwen/qwen3.8-27b',
        provider: 'groq',
        promptTokens: 200,
        completionTokens: 50,
        latencyMs: 110,
        nowMs: nowMs - 49 * HOUR, // 2026-12-21T05
      });

      // 2. Call 47h ago (retained in hourly_usage_metrics <=48h, but outside 24h rolling window!)
      await coordinator.recordCompletedCall({
        userId: 'user_hourly',
        apiKeyId: 'key_47h',
        modelId: 'qwen/qwen3.8-27b',
        provider: 'groq',
        promptTokens: 400,
        completionTokens: 80,
        latencyMs: 180,
        nowMs: nowMs - 47 * HOUR, // 2026-12-21T07
      });

      // 3. Call 28h ago (outside 24h window -> must be excluded from 24h recentLogs, hourlySeries, totalsInWindow, byApiKey, byModel)
      await coordinator.recordCompletedCall({
        userId: 'user_hourly',
        apiKeyId: 'key_28h',
        modelId: 'qwen/qwen3.8-27b',
        provider: 'groq',
        promptTokens: 500,
        completionTokens: 100,
        latencyMs: 200,
        nowMs: nowMs - 28 * HOUR, // 2026-12-22T02
      });

      // 4. Yesterday UTC call INSIDE 24h rolling window (8h ago -> 2026-12-22T22)
      await coordinator.recordCompletedCall({
        userId: 'user_hourly',
        apiKeyId: 'key_night',
        modelId: 'google/gemma-4-31b-it:free',
        provider: 'vaaya',
        promptTokens: 1000,
        completionTokens: 250,
        cachedTokens: 300,
        cacheHit: true,
        status: 200,
        latencyMs: 180,
        failoversDodged: 1,
        nowMs: nowMs - 8 * HOUR, // 2026-12-22T22:30:00Z
      });

      // 5. Today UTC calls in current hour (2026-12-23T06) & 2h ago (2026-12-23T04, error)
      await coordinator.recordCompletedCall({
        userId: 'user_hourly',
        apiKeyId: 'key_day',
        modelId: 'z-ai/glm-5.3:free',
        provider: 'openrouter',
        promptTokens: 600,
        completionTokens: 200,
        status: 502,
        isError: true,
        latencyMs: 420,
        nowMs: nowMs - 2 * HOUR, // 2026-12-23T04:30:00Z
      });
      await coordinator.recordCompletedCall({
        userId: 'user_hourly',
        apiKeyId: 'key_day',
        modelId: 'z-ai/glm-5.3:free',
        provider: 'openrouter',
        promptTokens: 800,
        completionTokens: 300,
        cachedTokens: 200,
        cacheHit: false,
        status: 200,
        latencyMs: 200,
        nowMs: nowMs - 10 * 60_000, // 2026-12-23T06:20:00Z
      });

      // Verify RAM-buffered 24h telemetry BEFORE flushing to SQLite
      const preFlush = await coordinator.getDailyTelemetry({
        userId: 'user_hourly',
        days: 1,
        nowMs,
      });
      expect(preFlush.hourlySeries).toHaveLength(24);
      expect(preFlush.hourlySeries?.[0]?.hour).toBe('2026-12-22T07');
      expect(preFlush.hourlySeries?.[23]?.hour).toBe('2026-12-23T06');
      expect(preFlush.totalsInWindow.requests).toBe(3);

      // Flush via alarm() and verify 48h pruning in SQLite directly!
      await coordinator.alarm();
      const persistedHours = (
        sqlite
          .prepare(
            'SELECT hour_bucket FROM hourly_usage_metrics WHERE user_id = ? ORDER BY hour_bucket ASC',
          )
          .all('user_hourly') as Array<{ hour_bucket: string }>
      ).map((r) => r.hour_bucket);
      expect(persistedHours).not.toContain('2026-12-21T04'); // 50h old -> pruned!
      expect(persistedHours).not.toContain('2026-12-21T05'); // 49h old -> pruned!
      expect(persistedHours).toContain('2026-12-21T07'); // 47h old -> retained!
      expect(persistedHours).toContain('2026-12-22T22');
      expect(persistedHours).toContain('2026-12-23T04');
      expect(persistedHours).toContain('2026-12-23T06');

      // Insert a legacy call directly into recent_request_logs for an hour (2026-12-23T01) with 0 rows in hourly_usage_metrics!
      sqlite
        .prepare(
          `INSERT INTO recent_request_logs (
             timestamp_ms, user_id, api_key_id, model_requested, model_served, provider,
             status, latency_ms, prompt_tokens, completion_tokens, cached_tokens,
             cache_hit, failovers, redacted_count, web_search_sources, receipt_id
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          Date.parse('2026-12-23T01:15:00.000Z'),
          'user_hourly',
          'key_legacy_backfill',
          'google/gemma-4-31b-it:free',
          'google/gemma-4-31b-it:free',
          'openrouter',
          200,
          300,
          500,
          150,
          100,
          1,
          0,
          0,
          0,
          'rcpt_legacy_backfill_1',
        );

      // Simulate cold DO restart + add 1 more RAM-buffered call in the SAME current hour (2026-12-23T06) to test persisted+RAM blending!
      const restarted = new QuotaCoordinatorDO(state, env);
      await restarted.recordCompletedCall({
        userId: 'user_hourly',
        apiKeyId: 'key_day',
        modelId: 'z-ai/glm-5.3:free',
        provider: 'openrouter',
        promptTokens: 400,
        completionTokens: 100,
        status: 200,
        latencyMs: 100,
        nowMs: nowMs - 2 * 60_000, // 2026-12-23T06:28:00Z
      });

      const quotaNamespace: DurableObjectNamespaceLike = {
        idFromName: (name) => name,
        get: () => restarted,
      };
      const appEnv = { ...env, QUOTA_DO: quotaNamespace };
      const app = createGatewayApp({ now: () => nowMs });

      // Query via ?days=1 AND ?window=24h (plus verify window takes precedence over days!)
      const [resDays1, resWindow24h, resWindowPrecedence, resWindow7d, resWindow30d] =
        await Promise.all([
          app.request(
            'http://api.wireseal.dev/v1/account/telemetry?userId=user_hourly&days=1',
            { headers: { 'X-Wireseal-Internal-Secret': 'internal_v51_hourly' } },
            appEnv,
          ),
          app.request(
            'http://api.wireseal.dev/v1/account/telemetry?userId=user_hourly&window=24h',
            { headers: { Authorization: `Bearer ${rawKey}` } },
            appEnv,
          ),
          app.request(
            'http://api.wireseal.dev/v1/account/telemetry?userId=user_hourly&window=24h&days=30',
            { headers: { 'X-Wireseal-Internal-Secret': 'internal_v51_hourly' } },
            appEnv,
          ),
          app.request(
            'http://api.wireseal.dev/v1/account/telemetry?userId=user_hourly&window=7d&days=1',
            { headers: { 'X-Wireseal-Internal-Secret': 'internal_v51_hourly' } },
            appEnv,
          ),
          app.request(
            'http://api.wireseal.dev/v1/account/telemetry?userId=user_hourly&window=30d',
            { headers: { 'X-Wireseal-Internal-Secret': 'internal_v51_hourly' } },
            appEnv,
          ),
        ]);

      expect(resDays1.status).toBe(200);
      expect(resWindow24h.status).toBe(200);
      expect(resWindowPrecedence.status).toBe(200);
      expect(resWindow7d.status).toBe(200);
      expect(resWindow30d.status).toBe(200);

      const telDays1 = (await resDays1.json()) as UserDailyTelemetry;
      const telWindow24h = (await resWindow24h.json()) as UserDailyTelemetry;
      const telPrecedence = (await resWindowPrecedence.json()) as UserDailyTelemetry;
      const telWindow7d = (await resWindow7d.json()) as UserDailyTelemetry;
      const telWindow30d = (await resWindow30d.json()) as UserDailyTelemetry;

      expect(telWindow7d.daysRequested).toBe(7);
      expect(telWindow7d.dailySeries).toHaveLength(7);
      expect(telWindow7d.hourlySeries).toBeUndefined();
      expect(telWindow30d.daysRequested).toBe(30);
      expect(telWindow30d.dailySeries).toHaveLength(30);
      expect(telWindow30d.hourlySeries).toBeUndefined();

      expect(telWindow24h).toEqual(telDays1);
      expect(telPrecedence).toEqual(telDays1);
      expect(telDays1.daysRequested).toBe(1);

      const series = telDays1.hourlySeries as readonly HourlyUsagePoint[];
      expect(series).toHaveLength(24);
      // Verify all 24 buckets are strictly contiguous UTC hours ascending ending at current UTC hour
      for (let i = 1; i < series.length; i++) {
        const prevMs = Date.parse(`${series[i - 1]!.hour}:00:00.000Z`);
        const curMs = Date.parse(`${series[i]!.hour}:00:00.000Z`);
        expect(curMs - prevMs).toBe(HOUR);
      }
      expect(series[0]!.hour).toBe('2026-12-22T07');
      expect(series[23]!.hour).toBe('2026-12-23T06');

      const byHour = new Map(series.map((p) => [p.hour, p]));
      // Yesterday within 24h (persisted)
      expect(byHour.get('2026-12-22T22')).toMatchObject({
        requests: 1,
        promptTokens: 1000,
        completionTokens: 250,
        cachedTokens: 300,
        cacheHits: 1,
        errors: 0,
        failovers: 1,
        avgLatencyMs: 180,
      });
      // Legacy backfilled hour (from recent_request_logs, 0 rows in hourly_usage_metrics)
      expect(byHour.get('2026-12-23T01')).toMatchObject({
        requests: 1,
        promptTokens: 500,
        completionTokens: 150,
        cachedTokens: 100,
        cacheHits: 1,
        errors: 0,
        failovers: 0,
        avgLatencyMs: 300,
      });
      // Error hour (persisted)
      expect(byHour.get('2026-12-23T04')).toMatchObject({
        requests: 1,
        errors: 1,
        avgLatencyMs: 420,
      });
      // Current hour blended persisted (800p/300c, 200ms) + RAM delta (400p/100c, 100ms) -> 2 reqs, 150ms avg!
      expect(byHour.get('2026-12-23T06')).toMatchObject({
        requests: 2,
        promptTokens: 1200,
        completionTokens: 400,
        cachedTokens: 200,
        avgLatencyMs: 150,
      });

      // Rolling 24h totalsInWindow accurately sums all 5 calls in the 24h window!
      expect(telDays1.totalsInWindow).toMatchObject({
        requests: 5,
        promptTokens: 3300,
        completionTokens: 1000,
        cachedTokens: 600,
        cacheHits: 2,
        errors: 1,
        failovers: 1,
        avgLatencyMs: 240, // (180 + 300 + 420 + 200 + 100) / 5
      });

      // recentLogs strictly filtered to last 24h (5 calls; 28h/47h/49h/50h calls excluded!)
      expect(telDays1.recentLogs).toHaveLength(5);
      expect(telDays1.recentLogs.every((l) => l.timestampMs >= nowMs - 24 * HOUR)).toBe(true);
      // Cross-midnight yesterday call (key_night) included in byApiKey & byModel, while >24h key_28h excluded!
      expect(telDays1.byApiKey.map((k) => k.apiKeyId).sort()).toEqual(['key_day', 'key_night']);
      expect(telDays1.byModel.map((m) => m.modelId).sort()).toEqual([
        'google/gemma-4-31b-it:free',
        'z-ai/glm-5.3:free',
      ]);

      // Verify fallback of totalsInWindow to dailySeries today when hourlySeries is empty while requestsToday > 0
      const { state: legacyState, sqlite: legacySqlite } = createSqliteDoState();
      const legacyDo = new QuotaCoordinatorDO(legacyState, env);
      await legacyDo.getDailyTelemetry({ userId: 'user_legacy_daily', days: 1, nowMs }); // initializes schema
      legacySqlite
        .prepare(
          `INSERT INTO user_daily_telemetry (
             user_id, day_bucket, requests_today, prompt_tokens_today,
             completion_tokens_today, failovers_dodged_today, estimated_usd_saved_today
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('user_legacy_daily', '2026-12-23', 4, 1200, 300, 1, 0.05);
      legacySqlite
        .prepare(
          `INSERT INTO daily_usage_metrics (
             day, user_id, requests, prompt_tokens, completion_tokens, cached_tokens,
             cache_hits, errors, failovers, latency_sum_ms, estimated_usd_saved
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('2026-12-23', 'user_legacy_daily', 4, 1200, 300, 150, 2, 0, 1, 800, 0.05);
      const restartedLegacy = new QuotaCoordinatorDO(legacyState, env);
      const legacy24h = await restartedLegacy.getDailyTelemetry({
        userId: 'user_legacy_daily',
        days: 1,
        nowMs,
      });
      expect(legacy24h.hourlySeries).toHaveLength(24);
      expect(legacy24h.hourlySeries?.every((p) => p.requests === 0)).toBe(true);
      expect(legacy24h.totalsInWindow).toMatchObject({
        requests: 4,
        promptTokens: 1200,
        completionTokens: 300,
        cachedTokens: 150,
        cacheHits: 2,
        failovers: 1,
        avgLatencyMs: 200,
      });

      // Verify FallbackInMemoryQuotaLimiter parity when QUOTA_DO binding is absent
      const fallbackEnv = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_INTERNAL_SECRET: 'internal_v51_hourly',
      });
      await recordUserCompletedCall(fallbackEnv, {
        userId: 'user_fallback_24h',
        apiKeyId: 'key_fb',
        modelId: 'google/gemma-4-31b-it:free',
        provider: 'openrouter',
        promptTokens: 250,
        completionTokens: 75,
        latencyMs: 140,
        nowMs: nowMs - 3 * HOUR,
      });
      const fbApp = createGatewayApp({ now: () => nowMs });
      const fbRes = await fbApp.request(
        'http://api.wireseal.dev/v1/account/telemetry?userId=user_fallback_24h&window=24h',
        { headers: { 'X-Wireseal-Internal-Secret': 'internal_v51_hourly' } },
        fallbackEnv,
      );
      expect(fbRes.status).toBe(200);
      const fbTel = (await fbRes.json()) as UserDailyTelemetry;
      expect(fbTel.daysRequested).toBe(1);
      expect(fbTel.hourlySeries).toHaveLength(24);
      expect(fbTel.totalsInWindow.requests).toBe(1);
      expect(fbTel.hourlySeries?.find((p) => p.hour === '2026-12-23T03')?.requests).toBe(1);
    });
  });
});
