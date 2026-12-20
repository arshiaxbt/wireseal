import {
  computeTrustScore,
  ELITE_MODELS,
  importPublicKeyFromJwk,
  SEMANTIC_ALIASES,
  sha256Hex,
  verifyReceipt,
  WIRESEAL_HEADERS,
  type ModelStatusSnapshot,
  type WiresealJwks,
  type WiresealReceipt,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { KV_MODELS_STATUS_KEY } from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import { assertCardFreeCloudflareSlug, SecurityPolicyError } from '../lib/upstreams/index.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createMockWorkersAi,
  createSseStream,
  createTestSigningEnv,
  MockAnalyticsEngine,
  MockKVNamespace,
  seedApiKeyInKv,
  SqliteD1Database,
} from './helpers.js';

describe('OpenAI /v1/chat/completions, /v1/models & /health', () => {
  beforeEach(() => {
    resetFallbackQuotaLimiterForTests();
    resetSigningKeyCacheForTests();
  });

  it('serves GET /health and GET /v1/models merged with KV status & edge cache headers', async () => {
    const kv = new MockKVNamespace();
    const trustScore = computeTrustScore({
      proofTier: 'T1-Audited',
      passRate7d: 0.99,
      toolCallF1: 0.95,
      needleRecallScore: 1,
      zeroSilentFallbackClean: true,
      stalenessMinutes: 5,
      merkleLogConsistent: true,
      latestProbeFailed: false,
    });

    const snapshot: ModelStatusSnapshot = {
      modelId: 'openai/gpt-oss-120b',
      proofTier: 'T1-Audited',
      status: 'verified',
      trustScore,
      lastProbedAt: '2026-12-20T22:00:00.000Z',
      passRate24h: 1,
      passRate7d: 0.99,
      consecutiveFailures: 0,
      quarantinedProviders: [],
      medianTtftMs: 145,
      medianTokensPerSec: 480,
      latestReceiptId: 'rcpt_abcdefghijklmnopqrstuvwx',
      latestMerkleIndex: 42,
    };
    kv.seed(KV_MODELS_STATUS_KEY, { [snapshot.modelId]: snapshot });

    const app = createGatewayApp({ now: () => Date.parse('2026-12-20T22:30:00.000Z') });
    const env = createBaseTestEnv({ GATEWAY_KV: kv });

    const healthRes = await app.request('http://api.wireseal.dev/health', {}, env);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; service: string };
    expect(health.ok).toBe(true);
    expect(health.service).toBe('wireseal-gateway');

    const modelsRes = await app.request('http://api.wireseal.dev/v1/models', {}, env);
    expect(modelsRes.status).toBe(200);
    expect(modelsRes.headers.get('cache-control')).toBe(
      'public, s-maxage=30, stale-while-revalidate=60',
    );

    const payload = (await modelsRes.json()) as {
      object: string;
      data: Array<{
        id: string;
        is_alias: boolean;
        x_verification: { trust_score: number | null; status: string };
        x_privacy: { policy: string; zdr: boolean };
      }>;
    };
    expect(payload.object).toBe('list');
    expect(payload.data.length).toBe(ELITE_MODELS.length + SEMANTIC_ALIASES.length);

    const gptOss = payload.data.find((m) => m.id === 'openai/gpt-oss-120b');
    expect(gptOss?.x_verification.trust_score).toBe(trustScore.total);
    expect(gptOss?.x_verification.status).toBe('verified');
    expect(gptOss?.x_privacy).toEqual({ policy: 'zdr', zdr: true, compliance_gate: null });

    const codingAlias = payload.data.find((m) => m.id === 'wireseal/coding');
    expect(codingAlias?.is_alias).toBe(true);
    expect(codingAlias?.x_verification.trust_score).toBe(trustScore.total);
  });

  it('handles non-streaming OpenAI chat completion with X-Wireseal-Signature, verifiable Ed25519 receipt, zero KV writes on hit, and reasoning_effort normalization', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const ae = new MockAnalyticsEngine();
    const rawKey = 'wsl_live_test_openai_non_stream_123456';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let capturedAiInputs: Record<string, unknown> | null = null;
    const ai = createMockWorkersAi(async (model, inputs) => {
      expect(model).toBe('@cf/openai/gpt-oss-120b');
      capturedAiInputs = inputs;
      return {
        id: 'chatcmpl_cf_test_1',
        object: 'chat.completion',
        created: 1766269200,
        model: '@cf/openai/gpt-oss-120b',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: 'Hello from Wireseal verified gpt-oss-120b!',
            },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 18, completion_tokens: 9, total_tokens: 27 },
      };
    });

    const app = createGatewayApp({ now: () => 1766269200_000 });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      USAGE_AE: ae,
      AI: ai,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const { executionCtx, flushWaitUntil } = createMockExecutionContext();
    const requestBody = JSON.stringify({
      model: 'wireseal/coding',
      messages: [{ role: 'user', content: 'Say hi cleanly.' }],
      reasoning_effort: 'minimal',
      tools: [
        {
          type: 'function',
          function: {
            name: 'get_time',
            parameters: { type: 'object', properties: {} },
          },
        },
      ],
      stream: false,
    });

    const res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: requestBody,
      },
      env,
      executionCtx,
    );

    expect(res.status).toBe(200);
    // Zero per-request KV writes on auth cache hit!
    expect(kv.putCount).toBe(0);
    expect(capturedAiInputs).not.toBeNull();
    expect((capturedAiInputs as unknown as { reasoning_effort: string }).reasoning_effort).toBe('low');

    const receiptId = res.headers.get(WIRESEAL_HEADERS.RECEIPT_ID);
    const sigHeader = res.headers.get(WIRESEAL_HEADERS.SIGNATURE);
    expect(receiptId).toMatch(/^rcpt_/);
    expect(sigHeader).toBeTruthy();
    expect(res.headers.get(WIRESEAL_HEADERS.MODEL_REQUESTED)).toBe('wireseal/coding');
    expect(res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('openai/gpt-oss-120b');
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(res.headers.get(WIRESEAL_HEADERS.PROOF_TIER)).toBe('T1-Audited');
    expect(res.headers.get(WIRESEAL_HEADERS.QUOTA_SOURCE)).toBe('sandbox');

    const responseText = await res.text();
    await flushWaitUntil();

    // Fetch JWKS + persisted receipt and offline-verify Ed25519 signature + digests
    const jwksRes = await app.request(
      'http://api.wireseal.dev/.well-known/wireseal-jwks.json',
      {},
      env,
    );
    expect(jwksRes.status).toBe(200);
    const jwks = (await jwksRes.json()) as WiresealJwks;
    const publicKey = await importPublicKeyFromJwk(jwks.keys[0]!);

    const receiptRes = await app.request(
      `http://api.wireseal.dev/v1/receipts/${receiptId}`,
      {},
      env,
    );
    expect(receiptRes.status).toBe(200);
    const receipt = (await receiptRes.json()) as WiresealReceipt;

    expect(receipt.signature).toBe(sigHeader);
    expect(receipt.stream).toBe(false);
    expect(receipt.requestSha256).toBe(await sha256Hex(requestBody));
    expect(receipt.responseSha256).toBe(await sha256Hex(responseText));
    expect(receipt.promptTokens).toBe(18);
    expect(receipt.completionTokens).toBe(9);
    // Must NEVER store plaintext prompts or responses
    const receiptRaw = JSON.stringify(receipt);
    expect(receiptRaw).not.toContain('Say hi cleanly.');
    expect(receiptRaw).not.toContain('Hello from Wireseal');

    expect(await verifyReceipt(receipt, publicKey)).toBe(true);
    expect(ae.points.length).toBe(1);
  });

  it('omits X-Wireseal-Signature upfront on stream: true and persists verifiable Ed25519 receipt inside ctx.waitUntil()', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const rawKey = 'wsl_live_test_openai_stream_654321';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let clockMs = 1766269500_000;
    const sseChunks = [
      'data: {"id":"chatcmpl_1","object":"chat.completion.chunk","created":1766269500,"model":"openai/gpt-oss-120b","choices":[{"index":0,"delta":{"content":"Wire"},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl_1","object":"chat.completion.chunk","created":1766269500,"model":"openai/gpt-oss-120b","choices":[{"index":0,"delta":{"content":"seal"},"finish_reason":"stop"}],"usage":{"prompt_tokens":11,"completion_tokens":2,"total_tokens":13}}\n\n',
      'data: [DONE]\n\n',
    ];

    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(createSseStream(sseChunks), {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'x-groq-id': 'groq_req_stream_99',
        },
      });

    const app = createGatewayApp({
      fetchImpl: mockFetch,
      now: () => {
        clockMs += 25;
        return clockMs;
      },
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      GROQ_API_KEY: 'gsk_test_groq_key',
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const { executionCtx, flushWaitUntil } = createMockExecutionContext();
    const requestBody = JSON.stringify({
      model: 'openai/gpt-oss-120b',
      messages: [{ role: 'user', content: 'Stream two chunks' }],
      stream: true,
    });

    const res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'x-api-key': rawKey,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: requestBody,
      },
      env,
      executionCtx,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    // CRITICAL: X-Wireseal-Signature MUST be omitted upfront on stream: true
    expect(res.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeNull();
    const receiptId = res.headers.get(WIRESEAL_HEADERS.RECEIPT_ID);
    expect(receiptId).toMatch(/^rcpt_/);
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_REQUEST_ID)).toBe('groq_req_stream_99');

    const streamedText = await res.text();
    expect(streamedText).toContain('"content":"Wire"');
    expect(streamedText).toContain('"content":"seal"');
    expect(streamedText).toContain('data: [DONE]');

    await flushWaitUntil();

    const jwksRes = await app.request(
      'http://api.wireseal.dev/.well-known/wireseal-jwks.json',
      {},
      env,
    );
    const jwks = (await jwksRes.json()) as WiresealJwks;
    const publicKey = await importPublicKeyFromJwk(jwks.keys[0]!);

    const receiptRes = await app.request(
      `http://api.wireseal.dev/v1/receipts/${receiptId}`,
      {},
      env,
    );
    expect(receiptRes.status).toBe(200);
    const receipt = (await receiptRes.json()) as WiresealReceipt;

    expect(receipt.stream).toBe(true);
    expect(receipt.requestSha256).toBe(await sha256Hex(requestBody));
    expect(receipt.responseSha256).toBe(await sha256Hex(streamedText));
    expect(receipt.promptTokens).toBe(11);
    expect(receipt.completionTokens).toBe(2);
    expect(receipt.ttftMs).toBeGreaterThanOrEqual(0);
    expect(receipt.latencyMs).toBeGreaterThanOrEqual(0);
    expect(await verifyReceipt(receipt, publicKey)).toBe(true);
  });

  it('does NOT persist receipt to D1 when X-Wireseal-Persist-Receipt is omitted on standard API key calls, but DOES persist for Turnstile Playground', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const rawKey = 'wsl_live_test_no_persist_999';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const ai = createMockWorkersAi(async () => ({
      response: 'ok',
      usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
    }));

    const app = createGatewayApp();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      AI: ai,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. Standard API key call WITHOUT X-Wireseal-Persist-Receipt
    const ctx1 = createMockExecutionContext();
    const res1 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai/gpt-oss-20b',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
      ctx1.executionCtx,
    );
    expect(res1.status).toBe(200);
    const id1 = res1.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    await ctx1.flushWaitUntil();

    const lookup1 = await app.request(`http://api.wireseal.dev/v1/receipts/${id1}`, {}, env);
    expect(lookup1.status).toBe(404);

    // 2. Anonymous Turnstile playground token -> persists receipt automatically!
    const ctx2 = createMockExecutionContext();
    const res2 = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'X-Turnstile-Token': '1x00000000000000000000AA',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'openai/gpt-oss-20b',
          messages: [{ role: 'user', content: 'playground hi' }],
        }),
      },
      env,
      ctx2.executionCtx,
    );
    expect(res2.status).toBe(200);
    const id2 = res2.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    await ctx2.flushWaitUntil();

    const lookup2 = await app.request(`http://api.wireseal.dev/v1/receipts/${id2}`, {}, env);
    expect(lookup2.status).toBe(200);
  });

  it('blocks paid-gated Cloudflare Workers AI slugs (deepseek-v4*, glm-5.3*) fail-closed', () => {
    expect(() => assertCardFreeCloudflareSlug('@cf/deepseek/deepseek-v4.1-flash')).toThrow(
      SecurityPolicyError,
    );
    expect(() => assertCardFreeCloudflareSlug('@cf/zai/glm-5.3')).toThrow(SecurityPolicyError);
    expect(() => assertCardFreeCloudflareSlug('@cf/openai/gpt-oss-120b')).not.toThrow();
  });

  it('normalizes legacy Cloudflare Workers AI SSE chunks cleanly into Anthropic SSE on /v1/messages', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_cf_sse_to_anth';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const ai = createMockWorkersAi(async () =>
      createSseStream([
        'data: {"response":"Hello "}\n\n',
        'data: {"response":"Claude Code!"}\n\n',
        'data: [DONE]\n\n',
      ]),
    );

    const app = createGatewayApp();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      AI: ai,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const res = await app.request(
      'http://api.wireseal.dev/v1/messages',
      {
        method: 'POST',
        headers: {
          'x-api-key': rawKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'wireseal/fast',
          max_tokens: 128,
          stream: true,
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeNull();
    expect(res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('openai/gpt-oss-20b');

    const text = await res.text();
    expect(text).toContain('event: message_start');
    expect(text).toContain('"text":"Hello "');
    expect(text).toContain('"text":"Claude Code!"');
    expect(text).toContain('event: message_stop');
  });
});
