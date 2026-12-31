// SPDX-License-Identifier: AGPL-3.0-only
import { D1ReceiptStore } from '@wireseal/db';
import {
  ALL_MODELS,
  computeTrustScore,
  encryptSecret,
  generateReceiptId,
  sha256Hex,
  signCheckpoint,
  signReceipt,
  tilePathFor,
  WIRESEAL_HEADERS,
  type ModelStatusRecord,
} from '@wireseal/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  DurableObjectNamespaceLike,
  DurableObjectStubLike,
  EdgeCacheLike,
} from '../env.js';
import { createGatewayApp } from '../index.js';
import {
  API_KEY_ISOLATE_TTL_MS,
  KV_ENCRYPTED_CREDS_PREFIX,
  resetAuthCachesForTests,
  resolveAllUserProviderCredentials,
} from '../lib/auth.js';
import {
  CATALOG_SYNC_KV_TTL_SECONDS,
  fetchLiveMultiProviderCatalogSync,
  KV_CATALOG_LIVE_KEY,
  KV_PROVIDER_MANUAL_PAUSES_KEY,
  resetCatalogSyncCacheForTests,
  SYNCED_CATALOG_PROVIDERS,
} from '../lib/catalog-sync.js';
import {
  QuotaCoordinatorDO,
  type AcquireQuotaInput,
  type GetCooldownsInput,
  type RecordCompletedCallInput,
  type ReleaseAndRecordCallInput,
  type ReleaseQuotaInput,
  type SetCooldownInput,
  type SqlStorageLike,
} from '../lib/quota-do.js';
import { createReceiptHashingStream } from '../lib/receipt-stream.js';
import {
  executeRoutedInference,
  KV_MODELS_STATUS_KEY,
  planRouteExecution,
  resetModelStatusCacheForTests,
} from '../lib/router.js';
import { getSigningKeyMaterial, resetSigningKeyCacheForTests } from '../lib/signing.js';
import { createSafeEgressOpenAiSseStream } from '../lib/tool-safety.js';
import { invokeGoogleGemini, invokeOpenAiCompat } from '../lib/upstreams/index.js';
import { resetStatusRouteCacheForTests } from '../routes/status.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createSseStream,
  createSqliteDoState,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
  SqliteD1Database,
} from './helpers.js';

/**
 * Simulates Cloudflare Workers `caches.default.match()` returning Responses with
 * immutable `Headers` that throw `TypeError("Can't modify immutable headers")` on mutation.
 */
class ImmutableHeadersEdgeCache implements EdgeCacheLike {
  private readonly entries = new Map<string, Response>();
  public matchCalls = 0;
  public putCalls = 0;

  private keyOf(request: RequestInfo | URL): string {
    if (typeof request === 'string') return request;
    if (request instanceof URL) return request.toString();
    return request.url;
  }

  private freezeResponseHeaders(source: Response): Response {
    const cloned = source.clone();
    const immutableHeaders = new Headers(cloned.headers);
    const throwImmutable = () => {
      throw new TypeError("Can't modify immutable headers");
    };
    immutableHeaders.set = throwImmutable;
    immutableHeaders.append = throwImmutable;
    immutableHeaders.delete = throwImmutable;

    return {
      get body() {
        return cloned.body;
      },
      get status() {
        return cloned.status;
      },
      get statusText() {
        return cloned.statusText;
      },
      headers: immutableHeaders,
      clone: () => this.freezeResponseHeaders(source),
      text: () => cloned.text(),
      json: () => cloned.json(),
      arrayBuffer: () => cloned.arrayBuffer(),
    } as unknown as Response;
  }

  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    this.matchCalls++;
    const stored = this.entries.get(this.keyOf(request));
    return stored ? this.freezeResponseHeaders(stored) : undefined;
  }

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    this.putCalls++;
    this.entries.set(this.keyOf(request), response.clone());
  }
}

class TtlTrackingMockKV extends MockKVNamespace {
  public readonly lastPutOptions = new Map<string, { expirationTtl?: number } | undefined>();

  override async put(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<void> {
    this.lastPutOptions.set(key, options);
    await super.put(key, value);
  }
}

function makeV3ModelRecord(
  modelId: string,
  overrides: Partial<ModelStatusRecord> = {},
): ModelStatusRecord {
  return {
    modelId,
    activeProvider: 'openrouter',
    verificationState: 'traffic-observed',
    liveAvailable: true,
    trustScore: null,
    passive: {
      observedCalls24h: 10,
      successCount24h: 10,
      rateLimit429Count24h: 0,
      modelMatchPct: 100,
      toolSafetyPct: 100,
      p50TtftMs: 200,
      p50TokPerSec: 80,
      silentSwapCount24h: 0,
      toolBlockCount24h: 0,
      lastObservedAt: '2026-12-21T12:00:00.000Z',
    },
    quantization: null,
    latestReceiptId: null,
    latestReceiptAt: '2026-12-21T12:00:00.000Z',
    ...overrides,
  };
}

describe('Wireseal V3.1 Gateway Hardening & Performance Regression Suite', () => {
  const originalCaches = (globalThis as { caches?: unknown }).caches;

  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetModelStatusCacheForTests();
    resetSigningKeyCacheForTests();
    resetStatusRouteCacheForTests();
  });

  afterEach(() => {
    if (originalCaches === undefined) {
      delete (globalThis as { caches?: unknown }).caches;
    } else {
      (globalThis as { caches?: unknown }).caches = originalCaches;
    }
  });

  it('BUG-CRITICAL-03: wraps immutable edgeCache.match() hits in mutable Responses across all cached routes through Hono CORS', async () => {
    const edgeCache = new ImmutableHeadersEdgeCache();
    (globalThis as { caches?: unknown }).caches = { default: edgeCache };

    const d1 = new SqliteD1Database();
    const store = new D1ReceiptStore(d1);
    const kv = new MockKVNamespace();
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v31-cache');
    const nowMs = Date.parse('2026-12-21T12:00:00.000Z');
    const nowIso = new Date(nowMs).toISOString();

    const env = createBaseTestEnv({
      RECEIPTS_D1: d1,
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const signing = await getSigningKeyMaterial(env);
    const compactedReceipt = await signReceipt(
      {
        version: '1',
        receiptId: generateReceiptId(),
        issuedAt: nowIso,
        keyId,
        modelRequested: 'google/gemma-4-31b-it:free',
        modelServed: 'google/gemma-4-31b-it:free',
        upstreamProvider: 'openrouter',
        upstreamRequestId: 'req_immutable_cache',
        proofTier: 'T1-Audited',
        quotaSource: 'byok',
        stream: false,
        requestSha256: await sha256Hex('req'),
        responseSha256: await sha256Hex('res'),
        promptTokens: 10,
        completionTokens: 5,
        ttftMs: 40,
        latencyMs: 100,
      },
      signing.privateKey,
    );
    await store.putReceipt(compactedReceipt);
    await store.markReceiptsMerklized([
      {
        receiptId: compactedReceipt.receiptId,
        merkleIndex: 0,
        merkleRoot: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      },
    ]);

    // Seed checkpoint & tile in D1
    const rootHash = new Uint8Array(32).fill(7);
    const signedCheckpoint = await signCheckpoint(
      {
        origin: 'test.wireseal.dev/transparency/v1',
        treeSize: 1,
        rootHash,
      },
      signing.privateKey,
      keyId,
    );
    await store.putCheckpoint({
      origin: 'test.wireseal.dev/transparency/v1',
      treeSize: 1,
      rootHashBase64: Buffer.from(rootHash).toString('base64'),
      note: signedCheckpoint.note,
      updatedAt: nowIso,
    });
    await store.putTile(tilePathFor(0, 0, 1), rootHash);

    // Seed fresh models:status:latest in KV
    kv.seed(KV_MODELS_STATUS_KEY, {
      updatedAt: nowIso,
      'google/gemma-4-31b-it:free': makeV3ModelRecord('google/gemma-4-31b-it:free'),
    });

    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/models')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'google/gemma-4-31b-it:free', pricing: { prompt: '0', completion: '0' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    };

    let currentNowMs = nowMs;
    const app = createGatewayApp({
      fetchImpl: mockFetch,
      now: () => currentNowMs,
    });

    const routes = [
      'http://api.wireseal.dev/v1/models',
      `http://api.wireseal.dev/v1/receipts/${compactedReceipt.receiptId}`,
      'http://api.wireseal.dev/v1/transparency/checkpoint',
      `http://api.wireseal.dev/v1/transparency/${tilePathFor(0, 0, 1)}`,
      'http://api.wireseal.dev/v1/status',
      'http://api.wireseal.dev/v1/incidents',
    ];

    for (const url of routes) {
      const ctx1 = createMockExecutionContext();
      const first = await app.request(
        url,
        { headers: { Origin: 'https://custom-app.example.com' } },
        env,
        ctx1.executionCtx,
      );
      expect(first.status, `first miss for ${url}`).toBe(200);
      await ctx1.flushWaitUntil();

      // Clear isolate caches (for /v1/status and /v1/incidents) so the 2nd request MUST hit ImmutableHeadersEdgeCache!
      resetStatusRouteCacheForTests();
      const second = await app.request(
        url,
        { headers: { Origin: 'https://custom-app.example.com' } },
        env,
      );
      expect(second.status, `second immutable cache hit for ${url}`).toBe(200);
      expect(second.headers.get('access-control-allow-origin')).toBe('*');
      currentNowMs += 10;
    }

    expect(edgeCache.putCalls).toBeGreaterThanOrEqual(routes.length);
    expect(edgeCache.matchCalls).toBeGreaterThanOrEqual(routes.length * 2);
  });

  it('BUG-HIGH-06: client SSE abort cancels the underlying upstream reader cleanly in receipt-stream, tool-safety, and /v1/chat/completions', async () => {
    // 1. Direct unit test: createSafeEgressOpenAiSseStream
    let safeUpstreamCancelled = false;
    let safePulls = 0;
    const safeUpstream = new ReadableStream<Uint8Array>({
      pull(controller) {
        safePulls++;
        controller.enqueue(
          new TextEncoder().encode(
            `data: ${JSON.stringify({
              id: 'chunk',
              model: 'google/gemma-4-31b-it:free',
              choices: [{ index: 0, delta: { content: `tok-${safePulls} ` }, finish_reason: null }],
            })}\n\n`,
          ),
        );
      },
      cancel() {
        safeUpstreamCancelled = true;
      },
    });
    const safeWrapped = createSafeEgressOpenAiSseStream({
      source: safeUpstream,
      declaredTools: new Set(),
      receiptId: 'rcpt_safe_abort',
      upstreamModelRequested: 'google/gemma-4-31b-it:free',
      canonicalModelId: 'google/gemma-4-31b-it:free',
    });
    const safeReader = safeWrapped.readable.getReader();
    const firstSafe = await safeReader.read();
    expect(firstSafe.done).toBe(false);
    await safeReader.cancel('client_aborted_safe');
    const safeReport = await safeWrapped.reportPromise;
    expect(safeUpstreamCancelled).toBe(true);
    expect(safeReport.toolCallSafety).toBe('no-tools');
    const pullsAfterSafeCancel = safePulls;
    await new Promise((r) => setTimeout(r, 15));
    expect(safePulls).toBe(pullsAfterSafeCancel);

    // 2. Direct unit test: createReceiptHashingStream
    let hashUpstreamCancelled = false;
    let hashPulls = 0;
    const hashUpstream = new ReadableStream<Uint8Array>({
      pull(controller) {
        hashPulls++;
        controller.enqueue(
          new TextEncoder().encode(
            `data: ${JSON.stringify({
              choices: [{ index: 0, delta: { content: `h-${hashPulls}` }, finish_reason: null }],
            })}\n\n`,
          ),
        );
      },
      cancel() {
        hashUpstreamCancelled = true;
      },
    });
    const hashed = createReceiptHashingStream({
      source: hashUpstream,
      startedAtMs: Date.now(),
      now: () => Date.now(),
    });
    const hashReader = hashed.readable.getReader();
    const firstHash = await hashReader.read();
    expect(firstHash.done).toBe(false);
    await hashReader.cancel('client_aborted_hash');
    const telemetry = await hashed.telemetryPromise;
    expect(hashUpstreamCancelled).toBe(true);
    expect(telemetry.bytesStreamed).toBeGreaterThan(0);
    const pullsAfterHashCancel = hashPulls;
    await new Promise((r) => setTimeout(r, 15));
    expect(hashPulls).toBe(pullsAfterHashCancel);

    // 3. End-to-end streaming POST /v1/chat/completions abort cancels upstream reader!
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_abort_sse_test';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    let e2eUpstreamCancelled = false;
    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.enqueue(
              new TextEncoder().encode(
                `data: ${JSON.stringify({
                  id: 'e2e_sse',
                  model: 'google/gemma-4-31b-it:free',
                  choices: [{ index: 0, delta: { content: 'chunk ' }, finish_reason: null }],
                })}\n\n`,
              ),
            );
          },
          cancel() {
            e2eUpstreamCancelled = true;
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      );

    const app = createGatewayApp({ fetchImpl: mockFetch });
    const ctx = createMockExecutionContext();
    const res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-abort-test',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-31b-it:free',
          stream: true,
          messages: [{ role: 'user', content: 'stream forever' }],
        }),
      },
      env,
      ctx.executionCtx,
    );
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    await reader.cancel('client_closed_connection');
    await ctx.flushWaitUntil();
    expect(e2eUpstreamCancelled).toBe(true);
  });

  it('BUG-HIGH-07: Anthropic /v1/messages accepts redacted_thinking & document blocks and emits thinking.signature + signature_delta', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_anthropic_v31';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const capturedBodies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof globalThis.fetch = async (_input, init) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      capturedBodies.push(parsed);
      if (parsed.stream) {
        return new Response(
          createSseStream([
            `data: ${JSON.stringify({
              id: 'chatcmpl_think_sse',
              model: 'google/gemma-4-31b-it:free',
              choices: [{ index: 0, delta: { reasoning_content: 'Step 1.' }, finish_reason: null }],
            })}\n\n`,
            `data: ${JSON.stringify({
              id: 'chatcmpl_think_sse',
              model: 'google/gemma-4-31b-it:free',
              choices: [{ index: 0, delta: { content: 'Final answer.' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 15, completion_tokens: 8 },
            })}\n\n`,
            'data: [DONE]\n\n',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        );
      }
      return new Response(
        JSON.stringify({
          id: 'chatcmpl_think_sync',
          object: 'chat.completion',
          created: 1766275200,
          model: 'google/gemma-4-31b-it:free',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                reasoning_content: 'Careful thought.',
                content: 'Concise result.',
              },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const app = createGatewayApp({ fetchImpl: mockFetch });
    const base64Text = Buffer.from('Quarterly report revenue = 42M', 'utf8').toString('base64');

    const payload = {
      model: 'google/gemma-4-31b-it:free',
      max_tokens: 256,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Summarize these documents:' },
            {
              type: 'document',
              title: 'plain.txt',
              source: { type: 'text', media_type: 'text/plain', data: 'Alpha doc content.' },
            },
            {
              type: 'document',
              title: 'encoded.txt',
              source: { type: 'base64', media_type: 'text/plain', data: base64Text },
            },
          ],
        },
        {
          role: 'assistant',
          content: [
            { type: 'redacted_thinking', data: 'opaque-encrypted-blob' },
            { type: 'text', text: 'I read them.' },
          ],
        },
        { role: 'user', content: 'Now give the one-line summary.' },
      ],
    };

    // 1. Sync response
    const syncRes = await app.request(
      'http://api.wireseal.dev/v1/messages',
      {
        method: 'POST',
        headers: {
          'x-api-key': rawKey,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-anthropic-v31',
        },
        body: JSON.stringify(payload),
      },
      env,
    );
    expect(syncRes.status).toBe(200);
    const syncJson = (await syncRes.json()) as { content: Array<Record<string, unknown>> };
    expect(syncJson.content[0]).toEqual({
      type: 'thinking',
      thinking: 'Careful thought.',
      signature: '',
    });
    expect(syncJson.content[1]).toEqual({ type: 'text', text: 'Concise result.' });

    // Confirm document text was extracted & redacted_thinking did not crash or leak
    const upstreamMessages = capturedBodies[0]!.messages as Array<{ role: string; content: unknown }>;
    const firstMsgSerialized = JSON.stringify(upstreamMessages[0]!.content);
    expect(firstMsgSerialized).toContain('Alpha doc content.');
    expect(firstMsgSerialized).toContain('Quarterly report revenue = 42M');
    expect(upstreamMessages[1]!.content).toBe('I read them.');

    // 2. Streaming SSE response emits content_block_start with signature: '' + signature_delta before content_block_stop
    const sseRes = await app.request(
      'http://api.wireseal.dev/v1/messages',
      {
        method: 'POST',
        headers: {
          'x-api-key': rawKey,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-anthropic-v31',
        },
        body: JSON.stringify({ ...payload, stream: true }),
      },
      env,
    );
    expect(sseRes.status).toBe(200);
    const sseText = await sseRes.text();
    expect(sseText).toContain('"type":"thinking","thinking":"","signature":""');
    const sigDeltaPos = sseText.indexOf('"type":"signature_delta","signature":""');
    const blockStopPos = sseText.indexOf('event: content_block_stop');
    expect(sigDeltaPos).toBeGreaterThan(0);
    expect(sigDeltaPos).toBeLessThan(blockStopPos);
  });

  it('BUG-HIGH-08: /v1/responses coalesces consecutive function_call inputs & emits .done SSE events; Gemini coalesces consecutive role=tool turns', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_responses_tools';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    let capturedResponsesUpstreamBody: Record<string, unknown> | null = null;
    const mockFetch: typeof globalThis.fetch = async (_input, init) => {
      capturedResponsesUpstreamBody = JSON.parse(String(init?.body ?? '{}')) as Record<
        string,
        unknown
      >;
      return new Response(
        createSseStream([
          `data: ${JSON.stringify({
            id: 'chatcmpl_resp_sse',
            model: 'google/gemma-4-31b-it:free',
            choices: [{ index: 0, delta: { content: 'Checking weather and time.' }, finish_reason: null }],
          })}\n\n`,
          `data: ${JSON.stringify({
            id: 'chatcmpl_resp_sse',
            model: 'google/gemma-4-31b-it:free',
            choices: [
              {
                index: 0,
                delta: {
                  tool_calls: [
                    { index: 0, id: 'call_a', type: 'function', function: { name: 'get_weather', arguments: '{"city":"NYC"}' } },
                    { index: 1, id: 'call_b', type: 'function', function: { name: 'get_time', arguments: '{"tz":"EST"}' } },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
            usage: { prompt_tokens: 30, completion_tokens: 18 },
          })}\n\n`,
          'data: [DONE]\n\n',
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      );
    };

    const app = createGatewayApp({ fetchImpl: mockFetch });
    const resp = await app.request(
      'http://api.wireseal.dev/v1/responses',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-responses-tools',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-31b-it:free',
          stream: true,
          tools: [
            { type: 'function', name: 'get_weather', parameters: { type: 'object' } },
            { type: 'function', name: 'get_time', parameters: { type: 'object' } },
          ],
          input: [
            { role: 'user', content: 'Check both NYC weather and EST time' },
            { type: 'function_call', call_id: 'call_prev_1', name: 'get_weather', arguments: '{"city":"LA"}' },
            { type: 'function_call', call_id: 'call_prev_2', name: 'get_time', arguments: '{"tz":"PST"}' },
            { type: 'function_call_output', call_id: 'call_prev_1', output: 'Sunny 72F' },
            { type: 'function_call_output', call_id: 'call_prev_2', output: '10:00 AM' },
          ],
        }),
      },
      env,
    );
    expect(resp.status).toBe(200);
    const sseBody = await resp.text();

    // Verify consecutive function_call inputs were coalesced into ONE assistant message with 2 tool_calls!
    const sentMessages = (capturedResponsesUpstreamBody as unknown as {
      messages: Array<{ role: string; tool_calls?: unknown[] }>;
    }).messages;
    const assistantToolMsgs = sentMessages.filter((m) => m.role === 'assistant');
    expect(assistantToolMsgs).toHaveLength(1);
    expect(assistantToolMsgs[0]!.tool_calls).toHaveLength(2);

    // Verify all .done SSE events were emitted BEFORE response.completed
    const completedIdx = sseBody.indexOf('event: response.completed');
    expect(completedIdx).toBeGreaterThan(0);
    for (const eventName of [
      'event: response.output_text.done',
      'event: response.content_part.done',
      'event: response.function_call_arguments.done',
      'event: response.output_item.done',
    ]) {
      const idx = sseBody.indexOf(eventName);
      expect(idx, `missing ${eventName}`).toBeGreaterThan(0);
      expect(idx, `${eventName} must precede response.completed`).toBeLessThan(completedIdx);
    }
    expect(sseBody.match(/event: response\.function_call_arguments\.done/g)).toHaveLength(2);
    expect(sseBody.match(/event: response\.output_item\.done/g)).toHaveLength(3); // 1 message + 2 function_calls

    // Gemini parallel tool-call response coalescing: consecutive role='tool' -> ONE role='user' turn!
    let capturedGeminiPayload: Record<string, unknown> | null = null;
    await invokeGoogleGemini({
      upstreamModelId: 'gemini-2.5-flash',
      servedModelId: 'google/gemini-2.5-flash',
      apiKey: 'AIzaSyTestGeminiCoalesceKey123',
      nowMs: Date.now(),
      request: {
        model: 'gemini-2.5-flash',
        stream: false,
        messages: [
          { role: 'user', content: 'Get weather and time' },
          {
            role: 'assistant',
            content: null,
            tool_calls: [
              { id: 'tc_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"NYC"}' } },
              { id: 'tc_2', type: 'function', function: { name: 'get_time', arguments: '{"tz":"EST"}' } },
            ],
          },
          { role: 'tool', tool_call_id: 'tc_1', content: '{"temp":70}' },
          { role: 'tool', tool_call_id: 'tc_2', content: '{"time":"12:00"}' },
        ],
      },
      fetchImpl: async (_url, init) => {
        capturedGeminiPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: { role: 'model', parts: [{ text: '70F at 12:00' }] },
                finishReason: 'STOP',
              },
            ],
            usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 6, totalTokenCount: 18 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const geminiContents = (capturedGeminiPayload as unknown as {
      contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>;
    }).contents;
    expect(geminiContents).toHaveLength(3); // user -> model -> SINGLE user with 2 functionResponse parts!
    expect(geminiContents[2]!.role).toBe('user');
    expect(geminiContents[2]!.parts).toHaveLength(2);
    expect(geminiContents[2]!.parts[0]).toHaveProperty('functionResponse.name', 'get_weather');
    expect(geminiContents[2]!.parts[1]).toHaveProperty('functionResponse.name', 'get_time');
  });

  it('BUG-HIGH-09, BUG-MED-05, BUG-MED-06: CORS reflects x-stainless-* & anthropic browser headers, ?category=fast includes wireseal/fast, /v1/jwks & /health v3.1.0 work', async () => {
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-jwks-v31');
    const env = createBaseTestEnv({
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });
    const app = createGatewayApp({
      fetchImpl: async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });

    // 1. Browser SDK CORS preflight reflects requested headers & exposes V3.0 headers
    const requestedHeaders =
      'authorization, content-type, x-stainless-lang, x-stainless-package-version, anthropic-dangerous-direct-browser-access';
    const preflight = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://browser-sdk.example.com',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': requestedHeaders,
        },
      },
      env,
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*');
    const allowedHeaders = (preflight.headers.get('access-control-allow-headers') ?? '').toLowerCase();
    expect(allowedHeaders).toContain('x-stainless-lang');
    expect(allowedHeaders).toContain('x-stainless-package-version');
    expect(allowedHeaders).toContain('anthropic-dangerous-direct-browser-access');
    const exposedHeaders = preflight.headers.get('access-control-expose-headers') ?? '';
    expect(exposedHeaders).toContain(WIRESEAL_HEADERS.RECEIPT_ID);
    expect(exposedHeaders).toContain(WIRESEAL_HEADERS.FAILOVER_COUNT);
    expect(exposedHeaders).toContain(WIRESEAL_HEADERS.TOOL_SAFETY);

    // 2. ?category=fast includes wireseal/fast
    const fastModelsRes = await app.request(
      'http://api.wireseal.dev/v1/models?category=fast',
      {},
      env,
    );
    expect(fastModelsRes.status).toBe(200);
    const fastBody = (await fastModelsRes.json()) as {
      data: Array<{ id: string; category?: string; is_alias?: boolean }>;
    };
    const fastAlias = fastBody.data.find((m) => m.id === 'wireseal/fast');
    expect(fastAlias).toBeDefined();
    expect(fastAlias?.category).toBe('fast');
    expect(fastAlias?.is_alias).toBe(true);

    // 3. /v1/jwks matches /.well-known/wireseal-jwks.json
    const [jwksAliasRes, wellKnownRes] = await Promise.all([
      app.request('http://api.wireseal.dev/v1/jwks', {}, env),
      app.request('http://api.wireseal.dev/.well-known/wireseal-jwks.json', {}, env),
    ]);
    expect(jwksAliasRes.status).toBe(200);
    expect(wellKnownRes.status).toBe(200);
    const jwksAliasJson = await jwksAliasRes.json();
    const wellKnownJson = await wellKnownRes.json();
    expect(jwksAliasJson).toEqual(wellKnownJson);
    expect((jwksAliasJson as { keys: Array<{ kid: string }> }).keys[0]?.kid).toBe(keyId);

    // 4. /health reports GATEWAY_VERSION with Cache-Control: no-store
    const healthRes = await app.request('http://api.wireseal.dev/health', {}, env);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('cache-control')).toBe('no-store');
    const healthJson = (await healthRes.json()) as { ok: boolean; version: string };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.version).toBe('8.0.0');
  });

  it('uses the cached catalog for models missing from a fresh proof snapshot', async () => {
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const updatedAt = '2026-12-21T12:00:00.000Z';
    const now = Date.parse(updatedAt);
    kv.seed(KV_CATALOG_LIVE_KEY, {
      version: 2, fetchedAtMs: now, syncedAt: updatedAt, quantization: {},
      providers: { malibu: { source: 'provider-offline', ids: [], syncedAt: updatedAt } },
    });
    const live = 'prime-intellect/intellect-4:free';
    kv.seed(KV_MODELS_STATUS_KEY, { updatedAt, [live]: makeV3ModelRecord(live) });
    const app = createGatewayApp({ now: () => now, fetchImpl: async () => new Response(null, { status: 503 }) });
    const response = await app.request('http://api.wireseal.dev/v1/status', {}, env);
    const body = await response.json() as { models: Record<string, ModelStatusRecord> };
    expect(body.models['openai/gpt-6-luna']).toMatchObject({
      liveAvailable: false, verificationState: 'offline', trustScore: null,
    });
    expect(body.models[live]!.passive.observedCalls24h).toBe(10);
  });

  it('rejects a future-dated status root instead of treating it as fresh for hours', async () => {
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const now = Date.parse('2026-12-21T12:00:00.000Z');
    const live = 'prime-intellect/intellect-4:free';
    kv.seed(KV_MODELS_STATUS_KEY, { updatedAt: new Date(now + 3_600_000).toISOString(),
      [live]: makeV3ModelRecord(live) });
    const app = createGatewayApp({ now: () => now, fetchImpl: async () => new Response(null, { status: 503 }) });
    const ctx = createMockExecutionContext();
    const res = await app.request('http://api.wireseal.dev/v1/status', {}, env, ctx.executionCtx);
    await ctx.flushWaitUntil();
    expect(await res.json()).toMatchObject({ source: 'live-fallback' });
  });

  it.each([true, false])('applies current pauses to a fresh status (model present: %s) and releases them on expiry', async present => {
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    let time = Date.parse('2026-12-21T12:00:00Z');
    const solo = ALL_MODELS.find(m => m.routes.length === 1)!;
    const multi = ALL_MODELS.find(m => new Set(m.routes.map(r => r.provider)).size > 1 &&
      m.routes.every(r => r.provider !== solo.routes[0]!.provider))!;
    const primary = [...multi.routes].sort((a, b) => a.priority - b.priority)[0]!;
    const pause = { expiresAtMs: time + 60_000, detectedAtMs: time, reason: 'maintenance' };
    kv.seed(KV_PROVIDER_MANUAL_PAUSES_KEY, { version: 1, providers: {
      [solo.routes[0]!.provider]: pause, [primary.provider]: pause,
    } });
    kv.seed(KV_MODELS_STATUS_KEY, {
      updatedAt: new Date(time).toISOString(),
      [multi.id]: makeV3ModelRecord(multi.id, {
        activeProvider: primary.provider, verificationState: 'challenge-verified',
        trustScore: computeTrustScore({
          proofTier: 'T1-Audited', passRate7d: 1, toolCallF1: 1, needleRecallScore: 1,
          zeroSilentFallbackClean: true, stalenessMinutes: 0, merkleLogConsistent: true, latestProbeFailed: false,
        }),
      }),
      ...(present ? { [solo.id]: makeV3ModelRecord(solo.id, { activeProvider: solo.routes[0]!.provider }) } : {}),
    });
    let upstreams = 0;
    const app = createGatewayApp({
      now: () => time, fetchImpl: async () => { upstreams++; return new Response(null, { status: 503 }); },
    });
    async function status() {
      const result = await app.request('http://api.wireseal.dev/v1/status', {}, env);
      const body = await result.json() as { source: string; models: Record<string, ModelStatusRecord> };
      expect(body.source).toBe('kv-snapshot');
      return body.models;
    }
    const during = await status();
    expect(during[solo.id]).toMatchObject({ liveAvailable: false, verificationState: 'offline' });
    expect(during[multi.id]!.activeProvider).not.toBe(primary.provider);
    expect(during[multi.id]).toMatchObject({
      liveAvailable: true, verificationState: 'traffic-observed', trustScore: null,
    });
    expect(during[multi.id]!.passive.observedCalls24h).toBe(10);
    time = pause.expiresAtMs;
    const after = await status();
    expect(after[solo.id]!.liveAvailable).toBe(true);
    expect(after[multi.id]).toMatchObject({
      activeProvider: primary.provider, verificationState: 'challenge-verified',
    });
    expect(upstreams).toBe(0);
  });

  it('BUG-HIGH-05 + P0-7 + P0-2: true SWR catalog-sync (24h KV TTL + deduplicated waitUntil refresh), stale >30m /v1/status fallback, and 15s isolate caching on /v1/status & /v1/incidents', async () => {
    const kv = new TtlTrackingMockKV();
    const d1 = new SqliteD1Database();
    const env = createBaseTestEnv({ GATEWAY_KV: kv, RECEIPTS_D1: d1 });

    // 1. Cold fetch stores catalog:live:v2 with 86400s (24h) KV TTL
    let fetchCalls = 0;
    const t0 = Date.parse('2026-12-21T10:00:00.000Z');
    const mockCatalogFetch: typeof globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/endpoints')) {
        return new Response(JSON.stringify({ data: { endpoints: [] } }), { status: 200 });
      }
      fetchCalls++;
      return new Response(
        JSON.stringify({
          data: [{ id: 'google/gemma-4-31b-it:free', pricing: { prompt: '0', completion: '0' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const bg1: Promise<unknown>[] = [];
    const coldResult = await fetchLiveMultiProviderCatalogSync({
      env,
      fetchImpl: mockCatalogFetch,
      nowMs: t0,
      onBackgroundWrite: (p) => bg1.push(p),
    });
    await Promise.all(bg1);
    expect(coldResult.openrouter.ids.has('google/gemma-4-31b-it:free')).toBe(true);
    expect(kv.lastPutOptions.get(KV_CATALOG_LIVE_KEY)?.expirationTtl).toBe(
      CATALOG_SYNC_KV_TTL_SECONDS,
    );
    expect(CATALOG_SYNC_KV_TTL_SECONDS).toBe(86_400);

    // 2. At t0 + 15 minutes (>10m logical TTL, <24h KV TTL): returns stale IMMEDIATELY without blocking
    //    and fires strictly 1 deduplicated background refresh across concurrent callers!
    const fetchCallsBeforeSwr = fetchCalls;
    let releaseSlowRefresh!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlowRefresh = resolve;
    });
    const slowFetch: typeof globalThis.fetch = async (input) => {
      await slowGate;
      return mockCatalogFetch(input);
    };

    const bgSwr: Promise<unknown>[] = [];
    const tStale = t0 + 15 * 60 * 1000;
    const [swrA, swrB] = await Promise.all([
      fetchLiveMultiProviderCatalogSync({
        env,
        fetchImpl: slowFetch,
        nowMs: tStale,
        onBackgroundWrite: (p) => bgSwr.push(p),
      }),
      fetchLiveMultiProviderCatalogSync({
        env,
        fetchImpl: slowFetch,
        nowMs: tStale + 50,
        onBackgroundWrite: (p) => bgSwr.push(p),
      }),
    ]);

    // Both returned immediately while slowFetch is still blocked!
    expect(swrA.openrouter.source).toBe('memory-cache');
    expect(swrB.openrouter.source).toBe('memory-cache');
    // Same prebuilt ReadonlySet reference reused without re-allocation
    expect(swrA.openrouter.ids).toBe(swrB.openrouter.ids);
    expect(fetchCalls).toBe(fetchCallsBeforeSwr);

    // Release the refresh and check that each provider was fetched once.
    releaseSlowRefresh();
    await Promise.all(bgSwr);
    expect(fetchCalls - fetchCallsBeforeSwr).toBe(SYNCED_CATALOG_PROVIDERS.length);

    // 3. /v1/status freshness fallback (>30m stale models:status:latest -> live-fallback)
    const nowMs = Date.parse('2026-12-21T14:00:00.000Z');
    const staleUpdatedAt = new Date(nowMs - 45 * 60 * 1000).toISOString();
    kv.seed(KV_MODELS_STATUS_KEY, {
      updatedAt: staleUpdatedAt,
      'google/gemma-4-31b-it:free': makeV3ModelRecord('google/gemma-4-31b-it:free', {
        latestReceiptAt: staleUpdatedAt,
        passive: {
          observedCalls24h: 5,
          successCount24h: 5,
          rateLimit429Count24h: 0,
          modelMatchPct: 100,
          toolSafetyPct: 100,
          p50TtftMs: 120,
          p50TokPerSec: 90,
          silentSwapCount24h: 0,
          toolBlockCount24h: 0,
          lastObservedAt: staleUpdatedAt,
        },
      }),
    });

    const app = createGatewayApp({
      fetchImpl: mockCatalogFetch,
      now: () => nowMs,
    });
    const staleContext = createMockExecutionContext();
    const staleStatusRes = await app.request(
      'http://api.wireseal.dev/v1/status', {}, env, staleContext.executionCtx,
    );
    expect(staleStatusRes.status).toBe(200);
    const staleStatusJson = (await staleStatusRes.json()) as { source: string };
    expect(staleStatusJson.source).toBe('live-fallback');
    // Keep this request's background catalog recovery reads out of the next cache measurement.
    await staleContext.flushWaitUntil();

    // 4. Fresh /v1/status and /v1/incidents hit 15s isolate cache (0 extra KV/D1 reads on 2nd call!)
    resetStatusRouteCacheForTests();
    resetModelStatusCacheForTests();
    const freshIso = new Date(nowMs - 2 * 60 * 1000).toISOString();
    kv.seed(KV_MODELS_STATUS_KEY, {
      updatedAt: freshIso,
      'google/gemma-4-31b-it:free': makeV3ModelRecord('google/gemma-4-31b-it:free', {
        latestReceiptAt: freshIso,
      }),
    });

    const kvReadsBeforeStatus = kv.getCount;
    const status1 = await app.request('http://api.wireseal.dev/v1/status', {}, env);
    expect(status1.status).toBe(200);
    expect(((await status1.json()) as { source: string }).source).toBe('kv-snapshot');
    const kvReadsAfterStatus1 = kv.getCount;
    expect(kvReadsAfterStatus1).toBeGreaterThan(kvReadsBeforeStatus);
    const status2 = await app.request('http://api.wireseal.dev/v1/status', {}, env);
    expect(status2.status).toBe(200);
    expect(kv.getCount).toBe(kvReadsAfterStatus1); // Isolate cache hit -> 0 KV reads!

    const inc1 = await app.request('http://api.wireseal.dev/v1/incidents', {}, env);
    expect(inc1.status).toBe(200);
    const d1QueriesAfterInc1 = d1.queryCount;
    expect(d1QueriesAfterInc1).toBeGreaterThan(0);
    const inc2 = await app.request('http://api.wireseal.dev/v1/incidents', {}, env);
    expect(inc2.status).toBe(200);
    expect(d1.queryCount).toBe(d1QueriesAfterInc1); // Isolate cache hit -> 0 D1 queries!
  });

  it('P0-8: upstream TTFB stall timeout fails over fast with non-blocking cooldown via waitUntil, without aborting long SSE streams after headers arrive', async () => {
    const { state } = createSqliteDoState();
    const env = createBaseTestEnv();
    const coordinator = new QuotaCoordinatorDO(state, env);
    const envWithDo = createBaseTestEnv({
      QUOTA_DO: {
        idFromName: (name) => name,
        get: () => coordinator,
      },
    });
    const nowMs = Date.parse('2026-12-21T13:00:00.000Z');

    // Plan multi-key route on google/gemma-4-31b-it:free so candidate[0] stalls and candidate[1] succeeds!
    const plan = await planRouteExecution({
      requestedModel: 'google/gemma-4-31b-it:free',
      allowFallback: false,
      principal: {
        userId: 'user_ttfb_test',
        apiKeyId: 'key_ttfb',
        isPlayground: false,
        isLiveProof: false,
        zdrOnly: false,
      },
      env: envWithDo,
      nowMs,
      resolveUserCredentials: async () => [
        { provider: 'openrouter', keyLabel: 'stalling-key', apiKey: 'sk-or-stall', quotaSource: 'byok' },
        { provider: 'openrouter', keyLabel: 'healthy-key', apiKey: 'sk-or-healthy', quotaSource: 'byok' },
      ],
    });
    expect(plan.candidates.length).toBeGreaterThanOrEqual(2);

    let abortedFirst = false;
    const bgWrites: Promise<unknown>[] = [];
    const mockFetch: typeof globalThis.fetch = async (_input, init) => {
      const auth = new Headers(init?.headers).get('authorization') ?? '';
      if (auth.includes('sk-or-stall')) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            abortedFirst = true;
            reject(new DOMException('The operation was aborted', 'AbortError'));
          });
        });
      }
      return new Response(
        JSON.stringify({
          id: 'chatcmpl_fast_backup',
          object: 'chat.completion',
          created: 1766275200,
          model: 'google/gemma-4-31b-it:free',
          choices: [{ index: 0, message: { role: 'assistant', content: 'backup succeeded' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const result = await executeRoutedInference({
      plan,
      request: {
        model: 'google/gemma-4-31b-it:free',
        stream: false,
        messages: [{ role: 'user', content: 'ping' }],
      },
      env: envWithDo,
      fetchImpl: mockFetch,
      nowMs,
      userId: 'user_ttfb_test',
      ttfbTimeoutMs: 40,
      onBackgroundWrite: (p) => bgWrites.push(p),
    });

    expect(abortedFirst).toBe(true);
    expect(result.failoverCount).toBe(1);
    expect(result.candidate.keyLabel).toBe('healthy-key');
    expect(bgWrites.length).toBe(1); // Non-blocking cooldown dispatched via onBackgroundWrite!
    await Promise.all(bgWrites);
    const activeCooldowns = await coordinator.getActiveCooldowns({
      userId: 'user_ttfb_test',
      nowMs: nowMs + 100,
    });
    expect(activeCooldowns.some((c) => c.keyLabel === 'stalling-key' && c.reason === 'upstream_timeout')).toBe(
      true,
    );

    // Verify long SSE stream does NOT abort mid-generation after first token arrives within ttfbTimeoutMs!
    const sseResult = await invokeOpenAiCompat({
      provider: 'openrouter',
      upstreamModelId: 'google/gemma-4-31b-it:free',
      servedModelId: 'google/gemma-4-31b-it:free',
      apiKey: 'sk-or-long-sse',
      ttfbTimeoutMs: 40,
      nowMs,
      request: {
        model: 'google/gemma-4-31b-it:free',
        stream: true,
        messages: [{ role: 'user', content: 'stream slowly after headers' }],
      },
      fetchImpl: async (_url, init) =>
        new Response(
          new ReadableStream<Uint8Array>({
            async start(controller) {
              // Emit first frame promptly within TTFB budget, then pause 85ms (> 40ms TTFB timeout) mid-generation
              controller.enqueue(
                new TextEncoder().encode(
                  'data: {"choices":[{"index":0,"delta":{"content":"first "},"finish_reason":null}]}\n\n',
                ),
              );
              await new Promise((r) => setTimeout(r, 85));
              expect(init?.signal?.aborted).toBe(false);
              controller.enqueue(
                new TextEncoder().encode(
                  'data: {"choices":[{"index":0,"delta":{"content":"still alive"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
                ),
              );
              controller.close();
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
    });
    expect(sseResult.stream).toBe(true);
    if (sseResult.stream) {
      const fullText = await new Response(sseResult.body).text();
      expect(fullText).toContain('still alive');
    }
  });

  it('P0-10: live observed p50TtftMs, p50TokPerSec & 24h reliability guide wireseal/fast and wireseal/auto ONLY when observedCalls24h >= 3', async () => {
    const kv = new MockKVNamespace();
    const nowMs = Date.parse('2026-12-21T13:30:00.000Z');
    const nowIso = new Date(nowMs).toISOString();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });

    const principal = {
      userId: 'user_live_routing',
      apiKeyId: 'key_live_routing',
      isPlayground: false,
      isLiveProof: false,
      zdrOnly: false,
    };

    const userCreds = async () => [
      { provider: 'openrouter' as const, keyLabel: 'p', apiKey: 'sk-or-live-route', quotaSource: 'byok' as const },
      { provider: 'groq' as const, keyLabel: 'p', apiKey: 'gsk_live_route', quotaSource: 'byok' as const },
      { provider: 'nvidia-nim' as const, keyLabel: 'p', apiKey: 'nvapi-live-route', quotaSource: 'byok' as const },
      { provider: 'vaaya' as const, keyLabel: 'p', apiKey: 'vaaya_sk_live_route', quotaSource: 'byok' as const },
    ];

    // Baseline static top model for wireseal/fast (with no KV telemetry)
    const baselineFast = await planRouteExecution({
      requestedModel: 'wireseal/fast',
      allowFallback: true,
      principal,
      env,
      nowMs,
      resolveUserCredentials: userCreds,
    });
    const staticFirstId = baselineFast.candidates[0]!.model.id;
    const distinctOtherCandidate = baselineFast.candidates.find((c) => c.model.id !== staticFirstId);
    expect(distinctOtherCandidate).toBeDefined();
    const challengerId = distinctOtherCandidate!.model.id;

    // 1. With observedCalls24h = 2 (< 3 threshold): live telemetry MUST NOT override static ranking!
    resetModelStatusCacheForTests();
    kv.seed(KV_MODELS_STATUS_KEY, {
      updatedAt: nowIso,
      [staticFirstId]: makeV3ModelRecord(staticFirstId, {
        passive: {
          observedCalls24h: 2,
          successCount24h: 1,
          rateLimit429Count24h: 1,
          modelMatchPct: 50,
          toolSafetyPct: 100,
          p50TtftMs: 4500,
          p50TokPerSec: 12,
          silentSwapCount24h: 1,
          toolBlockCount24h: 0,
          lastObservedAt: nowIso,
        },
      }),
      [challengerId]: makeV3ModelRecord(challengerId, {
        passive: {
          observedCalls24h: 2,
          successCount24h: 2,
          rateLimit429Count24h: 0,
          modelMatchPct: 100,
          toolSafetyPct: 100,
          p50TtftMs: 90,
          p50TokPerSec: 220,
          silentSwapCount24h: 0,
          toolBlockCount24h: 0,
          lastObservedAt: nowIso,
        },
      }),
    });

    const belowThresholdFast = await planRouteExecution({
      requestedModel: 'wireseal/fast',
      allowFallback: true,
      principal,
      env,
      nowMs: nowMs + 100,
      resolveUserCredentials: userCreds,
    });
    expect(belowThresholdFast.candidates[0]!.model.id).toBe(staticFirstId);

    // Neither zero nor a measurement from an expired window is a speed bonus.
    for (const [p50TtftMs, age] of [[0, 0], [90, 86_400_000]] as const) {
      resetModelStatusCacheForTests();
      const record = makeV3ModelRecord(challengerId);
      kv.seed(KV_MODELS_STATUS_KEY, { updatedAt: nowIso, [challengerId]: {
        ...record, passive: { ...record.passive, p50TtftMs, p50TokPerSec: null,
          lastObservedAt: new Date(nowMs - age).toISOString() },
      } });
      const ranked = await planRouteExecution({
        requestedModel: 'wireseal/fast', allowFallback: true, principal, env, nowMs,
        resolveUserCredentials: userCreds,
      });
      expect.soft(ranked.candidates[0]!.model.id).toBe(staticFirstId);
    }

    // 2. With observedCalls24h >= 3: ultra-fast reliable challenger overtakes sluggish primary on wireseal/fast!
    resetModelStatusCacheForTests();
    kv.seed(KV_MODELS_STATUS_KEY, {
      updatedAt: nowIso,
      [staticFirstId]: makeV3ModelRecord(staticFirstId, {
        passive: {
          observedCalls24h: 20,
          successCount24h: 10,
          rateLimit429Count24h: 10,
          modelMatchPct: 75,
          toolSafetyPct: 90,
          p50TtftMs: 3800,
          p50TokPerSec: 18,
          silentSwapCount24h: 5,
          toolBlockCount24h: 2,
          lastObservedAt: nowIso,
        },
      }),
      [challengerId]: makeV3ModelRecord(challengerId, {
        passive: {
          observedCalls24h: 25,
          successCount24h: 25,
          rateLimit429Count24h: 0,
          modelMatchPct: 100,
          toolSafetyPct: 100,
          p50TtftMs: 85,
          p50TokPerSec: 240,
          silentSwapCount24h: 0,
          toolBlockCount24h: 0,
          lastObservedAt: nowIso,
        },
      }),
    });

    const liveFast = await planRouteExecution({
      requestedModel: 'wireseal/fast',
      allowFallback: true,
      principal,
      env,
      nowMs: nowMs + 200,
      resolveUserCredentials: userCreds,
    });
    expect(liveFast.candidates[0]!.model.id).toBe(challengerId);

    // 3. Also verify wireseal/auto demotes a model with degraded 24h reliability & slow TTFT when observedCalls24h >= 3
    resetModelStatusCacheForTests();
    const baselineAuto = await planRouteExecution({
      requestedModel: 'wireseal/auto',
      allowFallback: true,
      principal,
      env: createBaseTestEnv(), // clean empty KV
      nowMs: nowMs + 300,
      resolveUserCredentials: userCreds,
    });
    const autoTopId = baselineAuto.candidates[0]!.model.id;
    const autoSecondId = baselineAuto.candidates.find((c) => c.model.id !== autoTopId)!.model.id;

    resetModelStatusCacheForTests();
    kv.seed(KV_MODELS_STATUS_KEY, {
      updatedAt: nowIso,
      [autoTopId]: makeV3ModelRecord(autoTopId, {
        passive: {
          observedCalls24h: 15,
          successCount24h: 6,
          rateLimit429Count24h: 9,
          modelMatchPct: 60,
          toolSafetyPct: 80,
          p50TtftMs: 4200,
          p50TokPerSec: 10,
          silentSwapCount24h: 6,
          toolBlockCount24h: 3,
          lastObservedAt: nowIso,
        },
      }),
      [autoSecondId]: makeV3ModelRecord(autoSecondId, {
        passive: {
          observedCalls24h: 15,
          successCount24h: 15,
          rateLimit429Count24h: 0,
          modelMatchPct: 100,
          toolSafetyPct: 100,
          p50TtftMs: 110,
          p50TokPerSec: 180,
          silentSwapCount24h: 0,
          toolBlockCount24h: 0,
          lastObservedAt: nowIso,
        },
      }),
    });
    const liveAuto = await planRouteExecution({
      requestedModel: 'wireseal/auto',
      allowFallback: true,
      principal,
      env,
      nowMs: nowMs + 400,
      resolveUserCredentials: userCreds,
    });
    expect(liveAuto.candidates[0]!.model.id).not.toBe(autoTopId);
  });

  it('P0-9 + A-1 + A-2: 15s API key isolate cache respects revocation, ciphertext-only creds:v1 KV cache has ZERO plaintext & skips vault on stateless pinned model, and QuotaCoordinatorDO coalesces 2->1 RPCs while skipping sandbox SQLite queries for BYOK', async () => {
    const kv = new MockKVNamespace();
    const masterKey = Buffer.alloc(32, 0x42).toString('base64');
    const rawApiKey = 'wsl_live_cache_perf_test';
    await seedApiKeyInKv(kv, rawApiKey, { userId: 'user_perf_1', id: 'key_perf_1' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    // 1. Seed strictly AES-256-GCM ciphertext-only creds:v1:${userId} in KV (ZERO plaintext!)
    const secretOr = 'sk-or-v1-super-secret-plaintext-openrouter';
    const secretGroq = 'gsk_super_secret_plaintext_groq';
    const [encOr, encGroq] = await Promise.all([
      encryptSecret(secretOr, masterKey, 'user_perf_1:openrouter'),
      encryptSecret(secretGroq, masterKey, 'user_perf_1:groq:primary'),
    ]);
    const credsKvKey = `${KV_ENCRYPTED_CREDS_PREFIX}user_perf_1`;
    const serializedEnvelope = JSON.stringify({
      version: 1,
      rows: [
        {
          provider: 'openrouter',
          keyLabel: 'primary',
          credentialType: 'byok',
          ciphertext: encOr.ciphertext,
          iv: encOr.iv,
          authTag: encOr.authTag,
          expiresAt: null,
          createdAtMs: 1_700_000_000_000,
        },
        {
          provider: 'groq',
          keyLabel: 'primary',
          credentialType: 'byok',
          ciphertext: encGroq.ciphertext,
          iv: encGroq.iv,
          authTag: encGroq.authTag,
          expiresAt: null,
          createdAtMs: 1_700_000_001_000,
        },
      ],
    });
    expect(serializedEnvelope).not.toContain(secretOr);
    expect(serializedEnvelope).not.toContain(secretGroq);
    kv.seed(credsKvKey, serializedEnvelope);

    const t0 = Date.parse('2026-12-21T15:00:00.000Z');
    const envForCreds = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
    });

    // First call reads the snapshot, its generation and pool preferences.
    const kvGetsBeforeCreds = kv.getCount;
    const creds1 = await resolveAllUserProviderCredentials({
      principal: {
        userId: 'user_perf_1',
        apiKeyId: 'key_perf_1',
        isPlayground: false,
        isLiveProof: false,
        zdrOnly: false,
      },
      env: envForCreds,
      nowMs: t0,
    });
    expect(creds1.get('openrouter')?.[0]?.apiKey).toBe(secretOr);
    expect(creds1.get('groq')?.[0]?.apiKey).toBe(secretGroq);
    expect(kv.getCount - kvGetsBeforeCreds).toBe(3);

    // A RAM hit still checks the credential generation.
    const creds2 = await resolveAllUserProviderCredentials({
      principal: {
        userId: 'user_perf_1',
        apiKeyId: 'key_perf_1',
        isPlayground: false,
        isLiveProof: false,
        zdrOnly: false,
      },
      env: envForCreds,
      nowMs: t0 + 5_000,
    });
    expect(creds2.get('openrouter')?.[0]?.apiKey).toBe(secretOr);
    expect(kv.getCount - kvGetsBeforeCreds).toBe(4);

    // Stateless X-Provider-Key on pinned model skips vault/KV creds lookup completely!
    resetAuthCachesForTests();
    resetModelStatusCacheForTests();
    const kvSpy = new MockKVNamespace();
    const fetchedKeys: string[] = [];
    const origGet = kvSpy.get.bind(kvSpy);
    kvSpy.get = (async (key: string, opts?: unknown) => {
      fetchedKeys.push(key);
      return origGet(key, opts as never);
    }) as MockKVNamespace['get'];

    const statelessPlan = await planRouteExecution({
      requestedModel: 'google/gemma-4-31b-it:free',
      allowFallback: false,
      principal: {
        userId: 'user_perf_1',
        apiKeyId: 'key_perf_1',
        isPlayground: false,
        isLiveProof: false,
        zdrOnly: false,
        statelessProviderKey: 'sk-or-v1-stateless-only',
      },
      env: createBaseTestEnv({ GATEWAY_KV: kvSpy, WIRESEAL_BYOK_MASTER_KEY: masterKey }),
      nowMs: t0 + 100,
    });
    expect(statelessPlan.candidates[0]?.apiKey).toBe('sk-or-v1-stateless-only');
    expect(fetchedKeys).not.toContain(credsKvKey);

    // 2. QuotaCoordinatorDO: verify BYOK acquire skips quota_global_day & sandbox quota_leases SQLite queries,
    //    AND end-to-end /v1/chat/completions uses 1 pre-upstream RPC (acquireWithCooldowns) + 1 post-upstream RPC (releaseAndRecordCall)!
    const executedSql: string[] = [];
    const { state: rawDoState } = createSqliteDoState();
    const rawSql = (rawDoState.storage as unknown as { sql: SqlStorageLike }).sql;
    const instrumentedState = {
      storage: {
        sql: {
          exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]) {
            executedSql.push(query);
            return rawSql.exec<T>(query, ...bindings);
          },
        } satisfies SqlStorageLike,
      },
    } as unknown as DurableObjectState;

    const doEnv = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });
    const coordinator = new QuotaCoordinatorDO(instrumentedState, doEnv);

    // Warm schema initialization
    await coordinator.getActiveCooldowns({ userId: 'warmup', nowMs: t0 });
    executedSql.length = 0;

    // BYOK acquire MUST NOT touch quota_global_day or sandbox lease sum!
    const byokLease = await coordinator.acquire({
      userId: 'user_byok_sql',
      modelId: 'google/gemma-4-31b-it:free',
      estimatedTokens: 100,
      quotaSource: 'byok',
      nowMs: t0,
    });
    expect(byokLease.allowed).toBe(true);
    expect(executedSql.some((q) => q.includes('quota_global_day'))).toBe(false);
    expect(executedSql.some((q) => q.includes("quota_source = 'sandbox'"))).toBe(false);

    // Track DO RPC calls on end-to-end POST /v1/chat/completions
    const doRpcCalls: string[] = [];
    const instrumentedStub: DurableObjectStubLike = {
      fetch: (input, init) => {
        doRpcCalls.push('fetch');
        const req = input instanceof Request ? input : new Request(input.toString(), init);
        return coordinator.fetch(req);
      },
      acquire: (input) => {
        doRpcCalls.push('acquire');
        return coordinator.acquire(input as AcquireQuotaInput);
      },
      release: (input) => {
        doRpcCalls.push('release');
        return coordinator.release(input as ReleaseQuotaInput);
      },
      acquireWithCooldowns: (input) => {
        doRpcCalls.push('acquireWithCooldowns');
        return coordinator.acquireWithCooldowns(input as AcquireQuotaInput);
      },
      releaseAndRecordCall: (input) => {
        doRpcCalls.push('releaseAndRecordCall');
        return coordinator.releaseAndRecordCall(input as ReleaseAndRecordCallInput);
      },
      getActiveCooldowns: (input) => {
        doRpcCalls.push('getActiveCooldowns');
        return coordinator.getActiveCooldowns(input as GetCooldownsInput);
      },
      setCooldown: (input) => {
        doRpcCalls.push('setCooldown');
        return coordinator.setCooldown(input as SetCooldownInput);
      },
      recordCompletedCall: (input) => {
        doRpcCalls.push('recordCompletedCall');
        return coordinator.recordCompletedCall(input as RecordCompletedCallInput);
      },
    };
    const quotaNs: DurableObjectNamespaceLike = {
      idFromName: (name) => name,
      get: () => instrumentedStub,
    };

    const e2eEnv = createBaseTestEnv({
      GATEWAY_KV: kv,
      QUOTA_DO: quotaNs,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    let currentNow = t0;
    const app = createGatewayApp({
      now: () => currentNow,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            id: 'chatcmpl_coalesced_do',
            object: 'chat.completion',
            created: 1766275200,
            model: 'google/gemma-4-31b-it:free',
            choices: [{ index: 0, message: { role: 'assistant', content: 'fast' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });

    // Request 1: populates 15s API key isolate cache & verifies coalesced DO RPCs
    resetAuthCachesForTests();
    const ctx1 = createMockExecutionContext();
    const keyHash = await sha256Hex(rawApiKey);
    const kvGetsBeforeReq1 = kv.getCount;
    const req1 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawApiKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-coalesced',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-31b-it:free',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      },
      e2eEnv,
      ctx1.executionCtx,
    );
    expect(req1.status).toBe(200);
    await ctx1.flushWaitUntil();

    // Strictly 1 pre-upstream DO RPC + 1 post-upstream DO RPC!
    expect(doRpcCalls).toEqual(['acquireWithCooldowns', 'releaseAndRecordCall']);

    // Verify daily telemetry was recorded inside releaseAndRecordCall
    const telemetry = await coordinator.getDailyTelemetry({
      userId: 'user_perf_1',
      nowMs: currentNow,
    });
    expect(telemetry.requestsToday).toBe(1);
    expect(telemetry.promptTokensToday).toBe(10);
    expect(telemetry.completionTokensToday).toBe(5);

    // Request 2 within 15s hits API key isolate cache (no extra apikey KV read!)
    const kvGetsAfterReq1 = kv.getCount;
    expect(kvGetsAfterReq1).toBeGreaterThan(kvGetsBeforeReq1);
    currentNow += 2_000;
    const ctx2 = createMockExecutionContext();
    const req2 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawApiKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-coalesced',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-31b-it:free',
          messages: [{ role: 'user', content: 'hello again' }],
        }),
      },
      e2eEnv,
      ctx2.executionCtx,
    );
    expect(req2.status).toBe(200);
    await ctx2.flushWaitUntil();

    // Revoke key in KV & advance past 15s API key isolate TTL -> MUST return 401!
    await kv.put(`apikey:revoked:sha256:${keyHash}`, 'revoked');
    await kv.delete(`apikey:sha256:${keyHash}`);
    currentNow += API_KEY_ISOLATE_TTL_MS + 1_000;
    const req3 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawApiKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-coalesced',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-31b-it:free',
          messages: [{ role: 'user', content: 'should fail after revocation' }],
        }),
      },
      e2eEnv,
    );
    expect(req3.status).toBe(401);
    expect(ALL_MODELS.length).toBeGreaterThan(0);
  });

  it('V5.2 SEO: serves crawlable Allow-all /robots.txt so Googlebot observes X-Robots-Tag: noindex, nofollow on all gateway responses', async () => {
    // Google Search Central requires crawlable Allow: / so Googlebot can fetch headers,
    // observe X-Robots-Tag: noindex, nofollow, and clear "Indexed, though blocked by robots.txt".
    const env = createBaseTestEnv();
    const app = createGatewayApp({
      fetchImpl: async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });

    const robotsRes = await app.request('http://api.wireseal.dev/robots.txt', {}, env);
    expect(robotsRes.status).toBe(200);
    expect(robotsRes.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(robotsRes.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(robotsRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(await robotsRes.text()).toBe('User-agent: *\nAllow: /\n');

    const healthRes = await app.request('http://api.wireseal.dev/health', {}, env);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const modelsRes = await app.request('http://api.wireseal.dev/v1/models', {}, env);
    expect(modelsRes.status).toBe(200);
    expect(modelsRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const notFoundRes = await app.request('http://api.wireseal.dev/does-not-exist', {}, env);
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });
});
