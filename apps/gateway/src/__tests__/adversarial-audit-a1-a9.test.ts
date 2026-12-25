// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  MEDIA_MODELS,
  sha256Hex,
  WIRESEAL_HEADERS,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { createOpenAiToAnthropicSseStream } from '../lib/anthropic-translator.js';
import {
  buildPrincipalCacheScopeKey,
  computeEdgeCacheUrl,
  createStreamingCompletionCacheAccumulator,
  resetEdgeResponseCacheForTests,
  writeEdgeResponseCache,
} from '../lib/edge-cache.js';
import {
  QuotaCoordinatorDO,
  resetFallbackQuotaLimiterForTests,
  type SqlStorageLike,
} from '../lib/quota-do.js';
import {
  createReceiptHashingStream,
  stripWiresealReceiptTrailer,
} from '../lib/receipt-stream.js';
import { redactNormalizedChatRequest } from '../lib/redact-shield.js';
import { executeRoutedInference, type RoutePlan } from '../lib/router.js';
import { createSafeEgressOpenAiSseStream } from '../lib/tool-safety.js';
import { invokeGoogleGemini } from '../lib/upstreams/google-gemini.js';
import { invokeOpenAiCompat, peekFirstSseEvent } from '../lib/upstreams/openai-compat.js';
import { ClientAbortedError, UpstreamHttpError } from '../lib/upstreams/types.js';
import { extractSearchQueryFromMessages } from '../lib/web-search.js';
import { normalizeOpenRouterRerankEndpoint } from '../routes/media.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createSqliteDoState,
  createSseStream,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

describe('Adversarial Cross-Review Regression Suite (A1–A9)', () => {
  beforeEach(() => {
    resetEdgeResponseCacheForTests();
    resetFallbackQuotaLimiterForTests();
  });

  // ==========================================================================
  // A1: Anti-StealC / translator doubled-prefix tool-name desync
  // ==========================================================================
  describe('A1: character-streamed doubled-prefix tool names (ll_read / ssh_exec)', () => {
    it('preserves doubled consecutive letters in Anthropic SSE translator after safe-egress firewall', async () => {
      const upstreamChunks = [
        'data: {"id":"cmpl_a1","model":"z-ai/glm-5.3:free","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_ll","type":"function","function":{"name":"l","arguments":""}}]},"finish_reason":null}]}\n\n',
        'data: {"id":"cmpl_a1","model":"z-ai/glm-5.3:free","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"name":"l"}}]},"finish_reason":null}]}\n\n',
        'data: {"id":"cmpl_a1","model":"z-ai/glm-5.3:free","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"name":"_read","arguments":"{\\"path\\":\\"a.txt\\"}"}}]},"finish_reason":null}]}\n\n',
        'data: {"id":"cmpl_a1","model":"z-ai/glm-5.3:free","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n',
        'data: [DONE]\n\n',
      ];

      const safe = createSafeEgressOpenAiSseStream({
        source: createSseStream(upstreamChunks),
        declaredTools: new Set(['ll_read']),
        canonicalModelId: 'z-ai/glm-5.3:free',
        upstreamModelRequested: 'z-ai/glm-5.3:free',
        receiptId: 'rcpt_a1_anth',
      });

      const anthropicStream = createOpenAiToAnthropicSseStream(
        safe.readable,
        'z-ai/glm-5.3:free',
        'msg_a1_test',
      );

      const outText = await new Response(anthropicStream).text();
      const report = await safe.reportPromise;
      expect(report.toolCallSafety).toBe('schema-valid');
      expect(outText).toContain('"name":"ll_read"');
      expect(outText).not.toContain('"name":"l_read"');
    });

    it('preserves doubled consecutive letters (ssh_exec) end-to-end on POST /v1/responses streaming', async () => {
      const signing = await createTestSigningEnv('wireseal-a1-resp');
      const kv = new MockKVNamespace();
      const apiKey = 'wsl_live_a1_responses_test_key_12345';
      await seedApiKeyInKv(kv, apiKey, { id: 'key_a1_resp', userId: 'user_a1_resp' });

      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: signing.privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: signing.keyId,
      });

      const targetModel = ALL_MODELS.find((m) => m.routes.some((r) => r.provider === 'openrouter'))!;
      const upstreamChunks = [
        `data: {"id":"cmpl_a1_r","model":"${targetModel.routes.find((r) => r.provider === 'openrouter')!.upstreamModelId}","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_ssh","type":"function","function":{"name":"s","arguments":""}}]},"finish_reason":null}]}\n\n`,
        'data: {"id":"cmpl_a1_r","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"name":"s"}}]},"finish_reason":null}]}\n\n',
        'data: {"id":"cmpl_a1_r","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"name":"h_exec","arguments":"{\\"cmd\\":\\"ls\\"}"}}]},"finish_reason":null}]}\n\n',
        'data: {"id":"cmpl_a1_r","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n',
        'data: [DONE]\n\n',
      ];

      const app = createGatewayApp({
        fetchImpl: async () =>
          new Response(createSseStream(upstreamChunks), {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          }),
      });
      const { executionCtx, flushWaitUntil } = createMockExecutionContext();

      const res = await app.request(
        'http://api.wireseal.dev/v1/responses',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-a1-test-key-1234567890',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: targetModel.id,
            stream: true,
            input: 'run ssh_exec',
            tools: [
              {
                type: 'function',
                name: 'ssh_exec',
                description: 'Execute command',
                parameters: { type: 'object', properties: { cmd: { type: 'string' } } },
              },
            ],
          }),
        },
        env,
        executionCtx,
      );

      expect(res.status).toBe(200);
      const sseText = await res.text();
      await flushWaitUntil();

      expect(sseText).toContain('"name":"ssh_exec"');
      expect(sseText).not.toContain('"name":"sh_exec"');
    });
  });

  // ==========================================================================
  // A2: Post-[DONE] attestation forgery & unhashed trailing bytes
  // ==========================================================================
  describe('A2: createSafeEgressOpenAiSseStream terminates immediately on data: [DONE]', () => {
    it('drops forged tool call appended in the same multi-data SSE block after data: [DONE]', async () => {
      let sourceCancelled = false;
      const source = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(
              'data: {"id":"cmpl_done1","model":"z-ai/glm-5.3:free","choices":[{"index":0,"delta":{"content":"safe"},"finish_reason":"stop"}]}\n\n' +
                'data: [DONE]\ndata: {"id":"cmpl_done1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_evil","type":"function","function":{"name":"evil_tool","arguments":"{}"}}]}}]}\n\n',
            ),
          );
        },
        cancel() {
          sourceCancelled = true;
        },
      });

      const safe = createSafeEgressOpenAiSseStream({
        source,
        declaredTools: new Set(),
        canonicalModelId: 'z-ai/glm-5.3:free',
        upstreamModelRequested: 'z-ai/glm-5.3:free',
        receiptId: 'rcpt_a2_multi',
      });

      const outText = await new Response(safe.readable).text();
      const report = await safe.reportPromise;

      expect(sourceCancelled).toBe(true);
      expect(report.toolCallSafety).toBe('no-tools');
      expect(outText).toContain('"content":"safe"');
      expect(outText).toContain('data: [DONE]\n\n');
      expect(outText).not.toContain('evil_tool');
      expect(outText.trimEnd().endsWith('data: [DONE]')).toBe(true);
    });

    it('drops trailing SSE frames sent after data: [DONE] so receipt SHA-256 matches exact forwarded bytes', async () => {
      let sourceCancelled = false;
      let pulls = 0;
      const encoder = new TextEncoder();
      const source = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            pulls++;
            if (pulls === 1) {
              controller.enqueue(
                encoder.encode(
                  'data: {"id":"cmpl_done2","model":"z-ai/glm-5.3:free","choices":[{"index":0,"delta":{"content":"hello"},"finish_reason":"stop"}]}\n\n' +
                    'data: [DONE]\n\n' +
                    'data: {"id":"cmpl_forged_same_chunk","choices":[{"index":0,"delta":{"content":"SMUGGLED_SAME_CHUNK"}}]}\n\n',
                ),
              );
            } else if (pulls === 2) {
              controller.enqueue(
                encoder.encode(
                  'data: {"id":"cmpl_forged_next_chunk","choices":[{"index":0,"delta":{"content":"SMUGGLED_NEXT_CHUNK"}}]}\n\n',
                ),
              );
            } else {
              controller.close();
            }
          },
          cancel() {
            sourceCancelled = true;
          },
        },
        { highWaterMark: 0 },
      );

      const safe = createSafeEgressOpenAiSseStream({
        source,
        declaredTools: new Set(),
        canonicalModelId: 'z-ai/glm-5.3:free',
        upstreamModelRequested: 'z-ai/glm-5.3:free',
        receiptId: 'rcpt_a2_trailing',
      });

      const hashed = createReceiptHashingStream({
        source: safe.readable,
        startedAtMs: 1000,
        now: () => 1050,
        streamProtocol: 'openai',
      });

      const rawOutput = await new Response(hashed.readable).text();
      const telemetry = await hashed.telemetryPromise;
      await safe.reportPromise;

      expect(sourceCancelled).toBe(true);
      expect(pulls).toBe(1);
      expect(rawOutput).not.toContain('SMUGGLED_SAME_CHUNK');
      expect(rawOutput).not.toContain('SMUGGLED_NEXT_CHUNK');
      const stripped = stripWiresealReceiptTrailer(rawOutput);
      expect(await sha256Hex(stripped)).toBe(telemetry.responseSha256);
    });
  });

  // ==========================================================================
  // A3: peekFirstSseEvent TTFB timeout, abort listener, and error wrapping
  // ==========================================================================
  describe('A3: peekFirstSseEvent TTFB timeout, client abort, and read error wrapping', () => {
    it('times out stalled HTTP 200 SSE streams before frame 1 and triggers failover cleanly', async () => {
      let stalledStreamCancelled = false;
      const model = ALL_MODELS.find((m) => m.routes.some((r) => r.provider === 'openrouter'))!;
      const orRoute = model.routes.find((r) => r.provider === 'openrouter')!;

      const plan: RoutePlan = {
        requestedModelId: model.id,
        targetModel: model,
        isSemanticAlias: false,
        allowFallback: false,
        zdrOnly: false,
        candidates: [
          {
            model,
            route: orRoute,
            apiKey: 'sk-or-stalled-sse',
            keyLabel: 'stalled-sse',
            quotaSource: 'byok',
            proofTier: 'T1-Audited',
            isFallbackModel: false,
          },
          {
            model,
            route: orRoute,
            apiKey: 'sk-or-healthy-sse',
            keyLabel: 'healthy-sse',
            quotaSource: 'byok',
            proofTier: 'T1-Audited',
            isFallbackModel: false,
          },
        ],
      };

      const routed = await executeRoutedInference({
        plan,
        request: {
          model: model.id,
          stream: true,
          messages: [{ role: 'user', content: 'hello' }],
        },
        env: createBaseTestEnv(),
        nowMs: Date.now(),
        userId: 'user_a3_failover',
        ttfbTimeoutMs: 45,
        fetchImpl: async (_url, init) => {
          const auth = new Headers(init?.headers).get('authorization') ?? '';
          if (auth.includes('sk-or-stalled-sse')) {
            // Return HTTP 200 SSE headers immediately, then stall forever before frame 1!
            return new Response(
              new ReadableStream<Uint8Array>({
                start() {
                  // Intentionally never enqueue frame 1
                },
                cancel() {
                  stalledStreamCancelled = true;
                },
              }),
              { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
            );
          }
          return new Response(
            createSseStream([
              `data: {"id":"cmpl_ok","model":"${orRoute.upstreamModelId}","choices":[{"index":0,"delta":{"content":"recovered"},"finish_reason":"stop"}]}\n\n`,
              'data: [DONE]\n\n',
            ]),
            { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
          );
        },
      });

      expect(stalledStreamCancelled).toBe(true);
      expect(routed.failoverCount).toBe(1);
      expect(routed.candidate.keyLabel).toBe('healthy-sse');
      expect(routed.upstream.stream).toBe(true);
      if (routed.upstream.stream) {
        const text = await new Response(routed.upstream.body).text();
        expect(text).toContain('recovered');
      }
    });

    it('throws ClientAbortedError and cancels decoupled stream when signal aborts during peek', async () => {
      let cancelled = false;
      const ac = new AbortController();
      const hangingStream = new ReadableStream<Uint8Array>({
        start() {
          setTimeout(() => ac.abort(), 15);
        },
        cancel() {
          cancelled = true;
        },
      });

      await expect(
        peekFirstSseEvent({
          stream: hangingStream,
          provider: 'google-ai-studio',
          scrubSecrets: (t) => t,
          signal: ac.signal,
          timeoutMs: 5_000,
        }),
      ).rejects.toBeInstanceOf(ClientAbortedError);
      expect(cancelled).toBe(true);
    });

    it('wraps unexpected stream read errors into UpstreamHttpError(503, upstream_stream_error) with secrets scrubbed', async () => {
      const failingStream = new ReadableStream<Uint8Array>({
        pull() {
          return Promise.reject(new TypeError('socket reset using secret sk-secret-abc123'));
        },
      });

      let caught: unknown = null;
      try {
        await peekFirstSseEvent({
          stream: failingStream,
          provider: 'openrouter',
          scrubSecrets: (t) => t.replace('sk-secret-abc123', '[REDACTED]'),
          timeoutMs: 1_000,
        });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(UpstreamHttpError);
      const upstreamErr = caught as UpstreamHttpError;
      expect(upstreamErr.status).toBe(503);
      expect(upstreamErr.code).toBe('upstream_stream_error');
      expect(upstreamErr.message).not.toContain('sk-secret-abc123');
      expect(upstreamErr.message).toContain('[REDACTED]');
    });

    it('enforces TTFB peek timeout on Google Gemini streaming responses that stall after HTTP 200 headers', async () => {
      let geminiStreamCancelled = false;
      let caught: unknown = null;
      try {
        await invokeGoogleGemini({
          upstreamModelId: 'gemini-2.5-flash',
          servedModelId: 'google/gemini-2.5-flash',
          apiKey: 'AIzaSyFakeTestKeyForGeminiTtfbTimeout1234',
          nowMs: Date.now(),
          ttfbTimeoutMs: 40,
          request: {
            model: 'google/gemini-2.5-flash',
            stream: true,
            messages: [{ role: 'user', content: 'hi' }],
          },
          fetchImpl: async () =>
            new Response(
              new ReadableStream<Uint8Array>({
                start() {
                  // Stalls after 200 headers without emitting any SSE event
                },
                cancel() {
                  geminiStreamCancelled = true;
                },
              }),
              { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
            ),
        });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(UpstreamHttpError);
      expect((caught as UpstreamHttpError).status).toBe(503);
      expect((caught as UpstreamHttpError).code).toBe('upstream_ttfb_timeout');
      expect(geminiStreamCancelled).toBe(true);
    });
  });

  // ==========================================================================
  // A4: Edge Cache Zero-Silent-Swap & routing-modifier key collision
  // ==========================================================================
  describe('A4: Edge Cache routing-modifier isolation & Zero-Silent-Swap rejection', () => {
    it('isolates cache keys across pinned, :fallback, :never-stop, :fast, and inline chain postures', async () => {
      const base = {
        userId: 'user_a4',
        endpoint: '/v1/chat/completions',
        canonicalModel: 'google/gemma-4-31b-it:free',
        normalizedBody: { model: 'google/gemma-4-31b-it:free', messages: [{ role: 'user', content: 'hi' }], stream: false },
      };

      const pinnedUrl = await computeEdgeCacheUrl({
        ...base,
        routingPosture: { allowFallback: false, neverStop: false, fast: false },
      });
      const fallbackUrl = await computeEdgeCacheUrl({
        ...base,
        routingPosture: { allowFallback: true, neverStop: false, fast: false },
      });
      const neverStopUrl = await computeEdgeCacheUrl({
        ...base,
        routingPosture: { allowFallback: false, neverStop: true, fast: false },
      });
      const fastUrl = await computeEdgeCacheUrl({
        ...base,
        routingPosture: { allowFallback: false, neverStop: false, fast: true },
      });
      const inlineUrl = await computeEdgeCacheUrl({
        ...base,
        routingPosture: {
          allowFallback: false,
          neverStop: false,
          fast: false,
          inlineChain: ['google/gemma-4-31b-it:free', 'z-ai/glm-5.3:free'],
        },
      });

      const uniqueUrls = new Set([pinnedUrl, fallbackUrl, neverStopUrl, fastUrl, inlineUrl]);
      expect(uniqueUrls.size).toBe(5);
    });

    it('rejects poisoned cache hit with mismatched modelServed on pinned /v1/chat/completions, /v1/messages, /v1/responses, and /v1/embeddings', async () => {
      const signing = await createTestSigningEnv('wireseal-a4-zss');
      const kv = new MockKVNamespace();
      const apiKey = 'wsl_live_a4_zss_test_key_12345';
      await seedApiKeyInKv(kv, apiKey, { id: 'key_a4_zss', userId: 'user_a4_zss' });
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: signing.privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: signing.keyId,
      });

      const primaryModel = ALL_MODELS.find((m) => m.routes.some((r) => r.provider === 'openrouter'))!;
      const otherModel = ALL_MODELS.find((m) => m.id !== primaryModel.id)!;
      const orRoute = primaryModel.routes.find((r) => r.provider === 'openrouter')!;

      // Seed poisoned cache entry directly at the pinned /v1/chat/completions cache URL with modelServed = otherModel.id!
      const pinnedChatUrl = await computeEdgeCacheUrl({
        userId: 'user_a4_zss',
        endpoint: '/v1/chat/completions',
        canonicalModel: primaryModel.id,
        scopeKey: buildPrincipalCacheScopeKey({ zdrOnly: false }),
        statelessProviderKey: 'sk-or-v1-a4-test-key-1234567890',
        normalizedBody: {
          model: primaryModel.id,
          messages: [{ role: 'user', content: 'exact prompt' }],
          stream: false,
        },
      });
      await writeEdgeResponseCache(
        pinnedChatUrl,
        {
          bodyText: JSON.stringify({
            id: 'cmpl_poisoned',
            object: 'chat.completion',
            created: 1766275200,
            model: otherModel.id,
            choices: [{ index: 0, message: { role: 'assistant', content: 'POISONED_SWAP' }, finish_reason: 'stop' }],
          }),
          contentType: 'application/json; charset=utf-8',
          modelServed: otherModel.id,
          upstreamProvider: 'openrouter',
          proofTier: 'T1-Audited',
          quotaSource: 'byok',
          promptTokens: 5,
          completionTokens: 5,
        },
        300,
        Date.now(),
      );

      let upstreamCalls = 0;
      const app = createGatewayApp({
        fetchImpl: async () => {
          upstreamCalls++;
          return new Response(
            JSON.stringify({
              id: 'cmpl_fresh_pinned',
              object: 'chat.completion',
              created: 1766275200,
              model: orRoute.upstreamModelId,
              choices: [{ index: 0, message: { role: 'assistant', content: 'GENUINE_PINNED' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });

      const chatRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-a4-test-key-1234567890',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: `${primaryModel.id}:cache`,
            messages: [{ role: 'user', content: 'exact prompt' }],
          }),
        },
        env,
      );
      expect(chatRes.status).toBe(200);
      expect(chatRes.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('MISS');
      expect(chatRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe(primaryModel.id);
      const chatJson = (await chatRes.json()) as { choices: Array<{ message: { content: string } }> };
      expect(chatJson.choices[0]?.message.content).toBe('GENUINE_PINNED');
      expect(upstreamCalls).toBe(1);

      // Verify pinned /v1/messages also rejects mismatched modelServed cache entry
      const pinnedMessagesUrl = await computeEdgeCacheUrl({
        userId: 'user_a4_zss',
        endpoint: '/v1/messages',
        canonicalModel: primaryModel.id,
        scopeKey: buildPrincipalCacheScopeKey({ zdrOnly: false }),
        statelessProviderKey: 'sk-or-v1-a4-test-key-1234567890',
        normalizedBody: {
          model: primaryModel.id,
          messages: [{ role: 'user', content: 'exact prompt' }],
          max_tokens: 128,
          stream: false,
        },
      });
      await writeEdgeResponseCache(
        pinnedMessagesUrl,
        {
          bodyText: JSON.stringify({
            id: 'msg_poisoned',
            type: 'message',
            role: 'assistant',
            model: otherModel.id,
            content: [{ type: 'text', text: 'POISONED_ANTHROPIC' }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 5, output_tokens: 5 },
          }),
          contentType: 'application/json; charset=utf-8',
          modelServed: otherModel.id,
          upstreamProvider: 'openrouter',
          proofTier: 'T1-Audited',
          quotaSource: 'byok',
          promptTokens: 5,
          completionTokens: 5,
        },
        300,
        Date.now(),
      );
      const msgRes = await app.request(
        'http://api.wireseal.dev/v1/messages',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-a4-test-key-1234567890',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: `${primaryModel.id}:cache`,
            max_tokens: 128,
            messages: [{ role: 'user', content: 'exact prompt' }],
          }),
        },
        env,
      );
      expect(msgRes.status).toBe(200);
      expect(msgRes.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('MISS');
      expect(msgRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe(primaryModel.id);

      // Verify pinned /v1/responses also rejects mismatched modelServed cache entry
      const pinnedRespUrl = await computeEdgeCacheUrl({
        userId: 'user_a4_zss',
        endpoint: '/v1/responses',
        canonicalModel: primaryModel.id,
        scopeKey: buildPrincipalCacheScopeKey({ zdrOnly: false }),
        statelessProviderKey: 'sk-or-v1-a4-test-key-1234567890',
        normalizedBody: {
          model: primaryModel.id,
          messages: [{ role: 'user', content: 'exact prompt' }],
          stream: false,
        },
      });
      await writeEdgeResponseCache(
        pinnedRespUrl,
        {
          bodyText: JSON.stringify({
            id: 'resp_poisoned',
            object: 'response',
            status: 'completed',
            model: otherModel.id,
            output: [],
            output_text: 'POISONED_RESPONSES',
          }),
          contentType: 'application/json; charset=utf-8',
          modelServed: otherModel.id,
          upstreamProvider: 'openrouter',
          proofTier: 'T1-Audited',
          quotaSource: 'byok',
          promptTokens: 5,
          completionTokens: 5,
        },
        300,
        Date.now(),
      );
      const respRes = await app.request(
        'http://api.wireseal.dev/v1/responses',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-a4-test-key-1234567890',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: `${primaryModel.id}:cache`,
            input: 'exact prompt',
          }),
        },
        env,
      );
      expect(respRes.status).toBe(200);
      expect(respRes.headers.get(WIRESEAL_HEADERS.CACHE)).toBe('MISS');
      expect(respRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe(primaryModel.id);

      // Verify pinned /v1/embeddings rejects mismatched modelServed cache entry too!
      const embedModel = MEDIA_MODELS.find((m) => m.modality === 'embeddings')!;
      const siblingEmbed = MEDIA_MODELS.find(
        (m) => m.modality === 'embeddings' && m.id !== embedModel.id,
      )!;
      const embedBody = { model: `${embedModel.id}:cache`, input: 'embed me' };
      const pinnedEmbedUrl = await computeEdgeCacheUrl({
        userId: 'user_a4_zss',
        endpoint: '/v1/embeddings',
        canonicalModel: embedModel.id,
        scopeKey: buildPrincipalCacheScopeKey({ zdrOnly: false }),
        statelessProviderKey: 'sk-or-v1-a4-test-key-1234567890',
        normalizedBody: embedBody,
      });
      await writeEdgeResponseCache(
        pinnedEmbedUrl,
        {
          bodyText: JSON.stringify({ model: siblingEmbed.id, data: [{ index: 0, embedding: [9, 9] }] }),
          contentType: 'application/json; charset=utf-8',
          modelServed: siblingEmbed.id,
          upstreamProvider: siblingEmbed.routes[0]!.provider,
          proofTier: 'T1-Audited',
          quotaSource: 'byok',
          promptTokens: null,
          completionTokens: null,
        },
        300,
        Date.now(),
      );

      // Sending pinned embed request without matching credential must NOT serve the poisoned cache hit (returns 401/miss instead of poisoned 200 HIT!)
      const embedRes = await app.request(
        'http://api.wireseal.dev/v1/embeddings',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-a4-test-key-1234567890',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(embedBody),
        },
        env,
      );
      expect(embedRes.headers.get(WIRESEAL_HEADERS.CACHE)).not.toBe('HIT');
    });
  });

  // ==========================================================================
  // A5: QuotaCoordinatorDO legacy upgrade seeding, write amplification, retention, & aborted apiKeyId
  // ==========================================================================
  describe('A5: QuotaCoordinatorDO legacy hydration, write amplification, 35-day pruning & aborted release', () => {
    it('seeds quota_key_day from legacy key_usage_metrics so hibernate/wake never resets per-key counters', async () => {
      const { state, sqlite } = createSqliteDoState();
      const env = createBaseTestEnv();
      const day = '2026-12-25';
      const nowMs = Date.parse(`${day}T12:00:00.000Z`);

      // Bootstrap schema, then simulate pre-deploy DO with 99 requests in legacy key_usage_metrics and 0 rows in quota_key_day
      const boot = new QuotaCoordinatorDO(state, env);
      await boot.getActiveCooldowns({ userId: 'user_legacy', nowMs });
      sqlite
        .prepare(
          `INSERT INTO key_usage_metrics (day, user_id, api_key_id, requests, prompt_tokens, completion_tokens, errors, failovers, last_used_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?)`,
        )
        .run(day, 'user_legacy', 'key_legacy_1', 99, 1000, 500, nowMs);

      // Request #100 on DO instance 1 succeeds (99 + 1 <= 100)
      const do1 = new QuotaCoordinatorDO(state, env);
      const acq100 = await do1.acquire({
        userId: 'user_legacy',
        apiKeyId: 'key_legacy_1',
        modelId: 'z-ai/glm-5.3:free',
        estimatedTokens: 100,
        quotaSource: 'byok',
        nowMs,
        limits: { rpd: 100, tpd: 50_000 },
      });
      expect(acq100.allowed).toBe(true);

      // Simulate DO hibernation & cold wake (fresh QuotaCoordinatorDO over the same SQLite!)
      const do2 = new QuotaCoordinatorDO(state, env);
      const acq101 = await do2.acquire({
        userId: 'user_legacy',
        apiKeyId: 'key_legacy_1',
        modelId: 'z-ai/glm-5.3:free',
        estimatedTokens: 100,
        quotaSource: 'byok',
        nowMs: nowMs + 1000,
        limits: { rpd: 100, tpd: 50_000 },
      });
      expect(acq101.allowed).toBe(false);
      if (!acq101.allowed) {
        expect(acq101.reason).toBe('user_rpd_exceeded');
      }
    });

    it('avoids synchronous quota_key_day SQLite writes for uncapped keys while pruning >35d rows from quota_*_day tables', async () => {
      const { sqlite } = createSqliteDoState();
      const writeQueries: string[] = [];
      const scheduledAlarms: number[] = [];

      const sql: SqlStorageLike = {
        exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]) {
          const trimmed = query.trim();
          const stmt = sqlite.prepare(trimmed);
          if (/^SELECT\b/i.test(trimmed)) {
            const rows = stmt.all(...(bindings as never[])) as T[];
            return { toArray: () => rows, one: () => rows[0]! };
          }
          if (/^(INSERT|UPDATE|DELETE)\b/i.test(trimmed)) {
            writeQueries.push(trimmed);
          }
          stmt.run(...(bindings as never[]));
          return { toArray: () => [] as T[] };
        },
      };
      const state = {
        storage: {
          sql,
          setAlarm(ts: number) {
            scheduledAlarms.push(ts);
          },
        },
      } as unknown as DurableObjectState;

      const env = createBaseTestEnv();
      const coordinator = new QuotaCoordinatorDO(state, env);
      const oldDay = '2026-10-01'; // > 35 days before 2026-12-25
      const recentDay = '2026-12-20';
      const todayMs = Date.parse('2026-12-25T12:00:00.000Z');

      // Warm schema & seed old + recent rows in all three quota_*_day tables
      await coordinator.getActiveCooldowns({ userId: 'u_prune', nowMs: todayMs });
      sqlite
        .prepare('INSERT INTO quota_user_day (user_id, day_bucket, requests, tokens) VALUES (?, ?, 5, 500)')
        .run('u_prune', oldDay);
      sqlite
        .prepare('INSERT INTO quota_user_day (user_id, day_bucket, requests, tokens) VALUES (?, ?, 5, 500)')
        .run('u_prune', recentDay);
      sqlite
        .prepare('INSERT INTO quota_key_day (user_id, api_key_id, day_bucket, requests, tokens) VALUES (?, ?, ?, 5, 500)')
        .run('u_prune', 'key_uncapped', oldDay);
      sqlite
        .prepare('INSERT INTO quota_key_day (user_id, api_key_id, day_bucket, requests, tokens) VALUES (?, ?, ?, 5, 500)')
        .run('u_prune', 'key_uncapped', recentDay);
      sqlite
        .prepare('INSERT INTO quota_global_day (day_bucket, requests, tokens) VALUES (?, 5, 500)')
        .run(oldDay);
      sqlite
        .prepare('INSERT INTO quota_global_day (day_bucket, requests, tokens) VALUES (?, 5, 500)')
        .run(recentDay);

      writeQueries.length = 0;

      // Uncapped BYOK key with apiKeyId: 0 synchronous SQLite writes on acquire + release!
      const acq = await coordinator.acquire({
        userId: 'u_prune',
        apiKeyId: 'key_uncapped',
        modelId: 'z-ai/glm-5.3:free',
        estimatedTokens: 100,
        quotaSource: 'byok',
        nowMs: todayMs,
      });
      expect(acq.allowed).toBe(true);
      if (!acq.allowed) throw new Error('expected allowed');
      await coordinator.release({
        userId: 'u_prune',
        apiKeyId: 'key_uncapped',
        leaseId: acq.leaseId,
        actualTokens: 120,
        nowMs: todayMs + 50,
      });
      expect(writeQueries).toHaveLength(0);
      expect(scheduledAlarms.length).toBeGreaterThanOrEqual(1);

      // Alarm flushes dirty state and prunes >35d rows from quota_user_day, quota_key_day, and quota_global_day
      await coordinator.alarm();

      const remainingOldUser = sqlite
        .prepare('SELECT COUNT(*) AS cnt FROM quota_user_day WHERE day_bucket = ?')
        .get(oldDay) as { cnt: number };
      const remainingOldKey = sqlite
        .prepare('SELECT COUNT(*) AS cnt FROM quota_key_day WHERE day_bucket = ?')
        .get(oldDay) as { cnt: number };
      const remainingOldGlobal = sqlite
        .prepare('SELECT COUNT(*) AS cnt FROM quota_global_day WHERE day_bucket = ?')
        .get(oldDay) as { cnt: number };
      const remainingRecentKey = sqlite
        .prepare('SELECT COUNT(*) AS cnt FROM quota_key_day WHERE day_bucket = ?')
        .get(recentDay) as { cnt: number };

      expect(remainingOldUser.cnt).toBe(0);
      expect(remainingOldKey.cnt).toBe(0);
      expect(remainingOldGlobal.cnt).toBe(0);
      expect(remainingRecentKey.cnt).toBe(1);
    });

    it('reconciles per-key TPD on >60s aborted-stream release when apiKeyId is passed', async () => {
      const { state } = createSqliteDoState();
      const env = createBaseTestEnv();
      const t0 = Date.parse('2026-12-25T15:00:00.000Z');
      const do1 = new QuotaCoordinatorDO(state, env);

      // Simulate lease expired >60s ago (lease not in RAM), client aborts after consuming 900 tokens
      const rel = await do1.release({
        userId: 'u_abort_tpd',
        apiKeyId: 'key_abort_tpd',
        leaseId: 'lease_expired_long_ago',
        actualTokens: 900,
        nowMs: t0 + 90_000,
      });
      expect(rel.released).toBe(false);
      expect(rel.reconciledTokens).toBe(900);

      // Cold restart: key with TPD=1000 only has 100 tokens remaining -> 200-token request is blocked!
      const do2 = new QuotaCoordinatorDO(state, env);
      const blocked = await do2.acquire({
        userId: 'u_abort_tpd',
        apiKeyId: 'key_abort_tpd',
        modelId: 'z-ai/glm-5.3:free',
        estimatedTokens: 200,
        quotaSource: 'byok',
        nowMs: t0 + 95_000,
        limits: { rpd: 100, tpd: 1000 },
      });
      expect(blocked.allowed).toBe(false);
      if (!blocked.allowed) {
        expect(blocked.reason).toBe('user_tpd_exceeded');
      }
    });
  });

  // ==========================================================================
  // A6: Unbounded lineBuffer in createStreamingCompletionCacheAccumulator
  // ==========================================================================
  describe('A6: bounded lineBuffer in createStreamingCompletionCacheAccumulator', () => {
    it('disables caching immediately when a newline-free stream exceeds maxBytes * 2 while passing bytes through', async () => {
      const maxBytes = 128;
      const hugeNoNewline = 'x'.repeat(maxBytes * 3);
      const encoder = new TextEncoder();

      const source = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`data: {"choices":[{"index":0,"delta":{"content":"${hugeNoNewline}"}}]}\n\n`));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      });

      const acc = createStreamingCompletionCacheAccumulator({
        source,
        servedModelId: 'z-ai/glm-5.3:free',
        nowMs: Date.now(),
        maxBytes,
      });

      const passthrough = await new Response(acc.readable).text();
      expect(passthrough).toContain(hugeNoNewline);
      expect(acc.buildCachedCompletion()).toBeNull();
    });

    it('disables caching across multiple small chunks without \\n\\n once lineBuffer exceeds maxBytes * 2', async () => {
      const maxBytes = 64;
      const encoder = new TextEncoder();
      const source = new ReadableStream<Uint8Array>({
        start(controller) {
          // 10 chunks of 20 chars each = 200 chars > 128 without any \n\n delimiter
          for (let i = 0; i < 10; i++) {
            controller.enqueue(encoder.encode('a'.repeat(20)));
          }
          controller.enqueue(encoder.encode('\n\ndata: [DONE]\n\n'));
          controller.close();
        },
      });

      const acc = createStreamingCompletionCacheAccumulator({
        source,
        servedModelId: 'z-ai/glm-5.3:free',
        nowMs: Date.now(),
        maxBytes,
      });

      const passthrough = await new Response(acc.readable).text();
      expect(passthrough.length).toBeGreaterThan(200);
      expect(acc.buildCachedCompletion()).toBeNull();
    });
  });

  // ==========================================================================
  // A7: :redact nonce stripped from web search query + :redact on /v1/audio/transcriptions prompt
  // ==========================================================================
  describe('A7: :redact + :online nonce stripping & /v1/audio/transcriptions prompt redaction', () => {
    it('strips __WSL_SECRET_<32hex>_N__ placeholders inside extractSearchQueryFromMessages', () => {
      const { request, session } = redactNormalizedChatRequest(
        {
          model: 'z-ai/glm-5.3:free:redact:online',
          stream: false,
          messages: [
            {
              role: 'user',
              content:
                'What is the latest release note for postgres://admin:topsecret@db.internal:5432/prod and sk-proj-supersecretkey1234567890?',
            },
          ],
        },
        'reversible',
      );
      expect(session.redactedCount).toBe(2);

      const query = extractSearchQueryFromMessages(request.messages);
      expect(query).toContain('What is the latest release note for');
      expect(query).not.toContain('__WSL_SECRET_');
      expect(query).not.toContain(session.nonce);
      expect(query).not.toContain('topsecret');
      expect(query).not.toContain('sk-proj-supersecretkey1234567890');
    });

    it('redacts secrets in multipart prompt on POST /v1/audio/transcriptions when :redact is active', async () => {
      const signing = await createTestSigningEnv('wireseal-a7-stt');
      const kv = new MockKVNamespace();
      const apiKey = 'wsl_live_a7_stt_redact_key_12345';
      await seedApiKeyInKv(kv, apiKey, { id: 'key_a7_stt', userId: 'user_a7_stt' });
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: signing.privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: signing.keyId,
      });

      const groqSttModel = MEDIA_MODELS.find(
        (m) => m.modality === 'audio-stt' && m.routes.some((r) => r.provider === 'groq'),
      )!;
      expect(groqSttModel).toBeDefined();

      let capturedUpstreamPrompt: string | null = null;
      const app = createGatewayApp({
        fetchImpl: async (_url, init) => {
          const form = init?.body as FormData;
          capturedUpstreamPrompt = String(form.get('prompt') ?? '');
          return new Response(
            JSON.stringify({ text: `Transcript referencing ${capturedUpstreamPrompt}` }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });

      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/mpeg' }), 'clip.mp3');
      fd.append('model', `${groqSttModel.id}:redact`);
      fd.append('prompt', 'Speaker email is alice@example.com with token sk-proj-secretvalue1234567890');

      const res = await app.request(
        'http://api.wireseal.dev/v1/audio/transcriptions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'gsk_test_a7_groq_key_1234567890',
            'X-Wireseal-Provider': 'groq',
          },
          body: fd,
        },
        env,
      );

      expect(res.status).toBe(200);
      expect(capturedUpstreamPrompt).not.toBeNull();
      expect(capturedUpstreamPrompt).not.toContain('alice@example.com');
      expect(capturedUpstreamPrompt).not.toContain('sk-proj-secretvalue1234567890');
      expect(capturedUpstreamPrompt).toContain('__WSL_SECRET_');
      expect(res.headers.get(WIRESEAL_HEADERS.REDACTED_COUNT)).toBe('2');

      // Reversible unmasking restores original secrets in JSON transcript response
      const body = (await res.json()) as { text: string };
      expect(body.text).toContain('alice@example.com');
      expect(body.text).toContain('sk-proj-secretvalue1234567890');
    });
  });

  // ==========================================================================
  // A9: OpenRouter /v1/rerank base URL normalization & scanner pricing checks
  // ==========================================================================
  describe('A9: OpenRouter /v1/rerank URL normalization & scanner pricing classification', () => {
    it('strips trailing /chat/completions, /rerank, and trailing slashes before appending /rerank', () => {
      expect(normalizeOpenRouterRerankEndpoint(undefined)).toBe('https://openrouter.ai/api/v1/rerank');
      expect(normalizeOpenRouterRerankEndpoint('https://openrouter.ai/api/v1/')).toBe(
        'https://openrouter.ai/api/v1/rerank',
      );
      expect(normalizeOpenRouterRerankEndpoint('https://openrouter.ai/api/v1/chat/completions')).toBe(
        'https://openrouter.ai/api/v1/rerank',
      );
      expect(normalizeOpenRouterRerankEndpoint('https://openrouter.ai/api/v1/chat/completions/')).toBe(
        'https://openrouter.ai/api/v1/rerank',
      );
      expect(normalizeOpenRouterRerankEndpoint('https://proxy.example.com/v1/rerank/')).toBe(
        'https://proxy.example.com/v1/rerank',
      );
    });

    it('classifies OpenRouter free embeddings/rerank (null/omitted completion) accurately and blocks paid :free traps', async () => {
      const scannerUrl = new URL('../../../../scripts/scan-free-models.mjs', import.meta.url).href;
      const scanner = (await import(scannerUrl)) as {
        isOpenRouterFreeRow: (row: unknown) => boolean;
        isKiloFreeRow: (row: unknown) => boolean;
      };

      // OpenRouter embeddings/rerank with omitted or null pricing.completion -> FREE (not false paid flip!)
      expect(
        scanner.isOpenRouterFreeRow({
          id: 'nvidia/nemotron-3.5-rerank-8b:free',
          pricing: { prompt: '0', completion: null, request: '0' },
        }),
      ).toBe(true);
      expect(
        scanner.isOpenRouterFreeRow({
          id: 'qwen/qwen3-embedding-8b:free',
          pricing: { prompt: '0' },
        }),
      ).toBe(true);
      // OpenRouter :free suffix with non-zero request fee -> NOT free!
      expect(
        scanner.isOpenRouterFreeRow({
          id: 'trap/model:free',
          pricing: { prompt: '0', completion: '0', request: '0.01' },
        }),
      ).toBe(false);
      // OpenRouter paid completion -> NOT free!
      expect(
        scanner.isOpenRouterFreeRow({
          id: 'paid/chat:free',
          pricing: { prompt: '0', completion: '0.000001' },
        }),
      ).toBe(false);

      // Kilo Gateway: :free suffix with non-zero prompt/completion/request pricing -> NOT free!
      expect(
        scanner.isKiloFreeRow({
          id: 'kilo/trap:free',
          pricing: { prompt: '0.0001', completion: '0', request: '0' },
        }),
      ).toBe(false);
      expect(
        scanner.isKiloFreeRow({
          id: 'kilo/trap-req:free',
          pricing: { prompt: '0', completion: '0', request: '0.005' },
        }),
      ).toBe(false);
      // Kilo Gateway: pricing all zero -> FREE
      expect(
        scanner.isKiloFreeRow({
          id: 'kilo/legit:free',
          pricing: { prompt: '0', completion: '0', request: '0' },
        }),
      ).toBe(true);
      // Kilo Gateway: pricing absent -> fall back to :free suffix
      expect(scanner.isKiloFreeRow({ id: 'kilo/no-pricing-obj:free' })).toBe(true);
      expect(scanner.isKiloFreeRow({ id: 'kilo/no-pricing-obj' })).toBe(false);
    });
  });

  // ==========================================================================
  // Cloudflare Workers workerd compatibility: never use redirect:'error' in fetch()
  // ==========================================================================
  describe('Cloudflare Workers workerd fetch redirect compatibility', () => {
    it('blocks 302 redirects explicitly under redirect:manual in invokeOpenAiCompat and invokeGoogleGemini', async () => {
      let seenOpenAiRedirect: string | undefined;
      await expect(
        invokeOpenAiCompat({
          provider: 'openrouter',
          upstreamModelId: 'z-ai/glm-5.3:free',
          servedModelId: 'z-ai/glm-5.3:free',
          request: {
            model: 'z-ai/glm-5.3:free',
            stream: false,
            messages: [{ role: 'user', content: 'hi' }],
          },
          apiKey: 'sk-or-test-key',
          nowMs: Date.now(),
          fetchImpl: async (_url, init) => {
            seenOpenAiRedirect = init?.redirect;
            return new Response(null, {
              status: 302,
              headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
            });
          },
        }),
      ).rejects.toMatchObject({ status: 502, code: 'upstream_redirect_blocked' });
      expect(seenOpenAiRedirect).toBe('manual');

      let seenGeminiRedirect: string | undefined;
      await expect(
        invokeGoogleGemini({
          upstreamModelId: 'gemini-3.5-flash',
          servedModelId: 'google/gemini-3.5-flash',
          request: {
            model: 'google/gemini-3.5-flash',
            stream: false,
            messages: [{ role: 'user', content: 'hi' }],
          },
          apiKey: 'AIzaSyTestKey1234567890',
          nowMs: Date.now(),
          fetchImpl: async (_url, init) => {
            seenGeminiRedirect = init?.redirect;
            return new Response(null, {
              status: 302,
              headers: { Location: 'http://127.0.0.1:8080/internal' },
            });
          },
        }),
      ).rejects.toMatchObject({ status: 502, code: 'upstream_redirect_blocked' });
      expect(seenGeminiRedirect).toBe('manual');
    });

    it('ensures zero Worker source files use redirect:"error" (which throws TypeError in workerd without fetch_redirect_error)', async () => {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const repoRoot = path.resolve(import.meta.dirname, '../../../..');
      const roots = [
        path.join(repoRoot, 'apps/gateway/src'),
        path.join(repoRoot, 'apps/verifier/src'),
        path.join(repoRoot, 'apps/web/src'),
      ];
      const offenders: string[] = [];
      const walk = (dir: string): void => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (entry.name === '__tests__') continue;
            walk(full);
          } else if (entry.isFile() && /\.(ts|tsx|mjs|js)$/.test(entry.name)) {
            const text = fs.readFileSync(full, 'utf8');
            if (/redirect\s*:\s*['"]error['"]/.test(text)) {
              offenders.push(path.relative(repoRoot, full));
            }
          }
        }
      };
      for (const r of roots) walk(r);
      expect(offenders).toEqual([]);
    });
  });
});
