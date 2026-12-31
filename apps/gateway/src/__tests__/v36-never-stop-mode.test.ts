// SPDX-License-Identifier: AGPL-3.0-only
import {
  importPublicKeyFromJwk,
  isValidReceiptModelMatch,
  verifyReceipt,
  WIRESEAL_HEADERS,
  type WiresealJwks,
  type WiresealReceipt,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import { resetCatalogSyncCacheForTests } from '../lib/catalog-sync.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { resetModelStatusCacheForTests } from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
  SqliteD1Database,
} from './helpers.js';

function makeOpenAiOk(model: string, content: string): Response {
  return new Response(
    JSON.stringify({
      id: `chatcmpl_${Date.now()}`,
      object: 'chat.completion',
      created: 1798000000,
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 18, completion_tokens: 10, total_tokens: 28 },
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'x-request-id': `req_${model}` },
    },
  );
}

function makeGeminiOk(modelVersion: string, text: string): Response {
  return new Response(
    JSON.stringify({
      modelVersion,
      candidates: [
        {
          content: { role: 'model', parts: [{ text }] },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: {
        promptTokenCount: 16,
        candidatesTokenCount: 12,
        totalTokenCount: 28,
      },
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'x-goog-request-id': 'goog_req_ns_1' },
    },
  );
}

describe('V3.6 Never-Stop Mode, Trivial Single-Pool Offloading & Prefix-Cache Preservation', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetModelStatusCacheForTests();
    resetSigningKeyCacheForTests();
  });

  it('routes wireseal/never-stop end-to-end: offloads trivial turns to fast multi-pool Groq and uses flagship cascade + 402 failover on frontier turns', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const apiKey = 'wsl_live_v36_never_stop_alias_1';
    await seedApiKeyInKv(kv, apiKey, { userId: 'user_v36_ns_1' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let openRouterHits = 0;
    let openRouterShould402 = false;
    const seenCalls: Array<{ url: string; model?: string }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const body = init?.body ? (JSON.parse(String(init.body)) as { model?: string }) : {};
      seenCalls.push({ url, model: body.model });

      if (url.includes('openrouter.ai')) {
        openRouterHits++;
        if (openRouterShould402) {
          return new Response(
            JSON.stringify({ error: { message: 'Account credits balance exhausted' } }),
            { status: 402, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return makeOpenAiOk(body.model ?? 'z-ai/glm-5.3:free', 'Frontier answer from OpenRouter');
      }

      if (url.includes('integrate.api.nvidia.com')) {
        return makeOpenAiOk(body.model ?? 'thinkingmachines/inkling-2-small', 'Frontier failover answer from NVIDIA NIM');
      }

      return makeOpenAiOk(body.model ?? 'qwen/qwen3.8-27b', 'Fast trivial reply');
    };

    const app = createGatewayApp({
      now: () => 1_798_000_000_000,
      fetchImpl: mockFetch,
      sleepImpl: async () => {},
      resolveUserCredentials: async () => [
        {
          provider: 'openrouter',
          apiKey: 'sk-or-v1-flagship-1',
          keyLabel: 'default',
          quotaSource: 'oauth-openrouter',
        },
        {
          provider: 'groq',
          apiKey: 'gsk_groq_fast_1',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
        {
          provider: 'nvidia-nim',
          apiKey: 'nvapi-nim-backup-1',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
      ],
    });

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. Trivial boilerplate turn on wireseal/never-stop MUST offload to fast Groq route (0 flagship quota burned!)
    const trivialRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'wireseal/never-stop',
          messages: [{ role: 'user', content: 'Say hi in two words.' }],
        }),
      },
      env,
    );
    expect(trivialRes.status).toBe(200);
    expect(trivialRes.headers.get(WIRESEAL_HEADERS.ROUTE_TIER)).toBe('trivial');
    expect(trivialRes.headers.get(WIRESEAL_HEADERS.NEVER_STOP_ACTIVE)).toBe('true');
    expect(trivialRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('qwen/qwen3.8-27b');
    expect(trivialRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('groq');
    expect(openRouterHits).toBe(0);

    // 2. Also verify trivial offloading on wireseal/auto-code avoids flagship OpenRouter quota
    const autoCodeTrivialRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'wireseal/auto-code',
          messages: [{ role: 'user', content: 'Write a 1-line commit message.' }],
        }),
      },
      env,
    );
    expect(autoCodeTrivialRes.status).toBe(200);
    expect(autoCodeTrivialRes.headers.get(WIRESEAL_HEADERS.ROUTE_TIER)).toBe('trivial');
    expect(autoCodeTrivialRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('groq');
    expect(openRouterHits).toBe(0);

    // 3. Frontier turn on wireseal/never-stop hits flagship OpenRouter first, and seamlessly fails over on 402 to NVIDIA NIM!
    openRouterShould402 = true;
    const { executionCtx, flushWaitUntil } = createMockExecutionContext();
    const frontierRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: JSON.stringify({
          model: 'wireseal/never-stop',
          messages: [
            {
              role: 'user',
              content:
                'Review this race condition across src/router.ts and src/quota.ts:\ndiff --git a/src/router.ts b/src/router.ts\n--- a/src/router.ts\n+++ b/src/router.ts',
            },
          ],
        }),
      },
      env,
      executionCtx,
    );
    expect(frontierRes.status).toBe(200);
    expect(openRouterHits).toBe(1);
    expect(frontierRes.headers.get(WIRESEAL_HEADERS.ROUTE_TIER)).toBe('frontier');
    expect(frontierRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(frontierRes.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(frontierRes.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe(
      'upstream_402_balance_exhausted',
    );
    expect(frontierRes.headers.get(WIRESEAL_HEADERS.NEVER_STOP_ACTIVE)).toBe('true');

    await flushWaitUntil();
    const receiptId = frontierRes.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    const receiptRes = await app.request(`http://api.wireseal.dev/v1/receipts/${receiptId}`, {}, env);
    const receipt = (await receiptRes.json()) as WiresealReceipt;
    const jwksRes = await app.request('http://api.wireseal.dev/.well-known/wireseal-jwks.json', {}, env);
    const jwks = (await jwksRes.json()) as WiresealJwks;
    const publicKey = await importPublicKeyFromJwk(jwks.keys[0]!);

    expect(receipt.modelRequested).toBe('wireseal/never-stop');
    expect(receipt.upstreamProvider).toBe('nvidia-nim');
    expect(receipt.failoverCount).toBe(1);
    expect(receipt.neverStopActive).toBe(true);
    expect(await verifyReceipt(receipt, publicKey)).toBe(true);
    expect(isValidReceiptModelMatch(receipt)).toEqual({ ok: true });
  });

  it('fails over z-ai/glm-5.3:free:never-stop (402 -> google/gemini-4-hydrogen) AND X-Wireseal-Never-Stop: true (429 -> nvidia-nim) with exact Ed25519 receipt attestation', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const apiKeyA = 'wsl_live_v36_suffix_key_1';
    const apiKeyB = 'wsl_live_v36_header_key_2';
    await seedApiKeyInKv(kv, apiKeyA, { id: 'key_a', userId: 'user_v36_suffix' });
    await seedApiKeyInKv(kv, apiKeyB, { id: 'key_b', userId: 'user_v36_header' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // === Case A: z-ai/glm-5.3:free:never-stop (402 on OpenRouter -> Google Gemini 4 Hydrogen coding flagship) ===
    const callsA: string[] = [];
    const appA = createGatewayApp({
      now: () => 1_798_000_000_000,
      sleepImpl: async () => {},
      fetchImpl: async (input) => {
        const url = String(input);
        callsA.push(url);
        if (url.includes('openrouter.ai')) {
          return new Response(JSON.stringify({ error: { message: 'Balance exhausted' } }), {
            status: 402,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const gemModel = url.split('/models/')[1]?.split(':')[0] ?? 'gemini-4-hydrogen';
        return makeGeminiOk(gemModel, 'Served via Never-Stop suffix failover');
      },
      resolveUserCredentials: async () => [
        {
          provider: 'openrouter',
          apiKey: 'sk-or-v1-empty-a',
          keyLabel: 'default',
          quotaSource: 'oauth-openrouter',
        },
        {
          provider: 'google-ai-studio',
          apiKey: 'AIza_google_a',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
      ],
    });

    const ctxA = createMockExecutionContext();
    const resA = await appA.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKeyA}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: JSON.stringify({
          model: 'z-ai/glm-5.3:free:never-stop',
          messages: [{ role: 'user', content: 'Design a lock-free ring buffer.' }],
        }),
      },
      env,
      ctxA.executionCtx,
    );

    expect(resA.status).toBe(200);
    expect(resA.headers.get(WIRESEAL_HEADERS.MODEL_REQUESTED)).toBe(
      'z-ai/glm-5.3:free:never-stop',
    );
    expect(resA.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('google/gemini-4-hydrogen');
    expect(resA.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('google-ai-studio');
    expect(resA.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(resA.headers.get(WIRESEAL_HEADERS.NEVER_STOP_ACTIVE)).toBe('true');
    expect(callsA).toHaveLength(2);

    await ctxA.flushWaitUntil();
    const receiptAId = resA.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    const receiptA = (await (
      await appA.request(`http://api.wireseal.dev/v1/receipts/${receiptAId}`, {}, env)
    ).json()) as WiresealReceipt;
    const jwksA = (await (
      await appA.request('http://api.wireseal.dev/.well-known/wireseal-jwks.json', {}, env)
    ).json()) as WiresealJwks;
    const pubKeyA = await importPublicKeyFromJwk(jwksA.keys[0]!);
    expect(receiptA.modelServed).toBe('google/gemini-4-hydrogen');
    expect(receiptA.failoverCount).toBe(1);
    expect(receiptA.neverStopActive).toBe(true);
    expect(await verifyReceipt(receiptA, pubKeyA)).toBe(true);
    expect(isValidReceiptModelMatch(receiptA)).toEqual({ ok: true });

    // === Case B: X-Wireseal-Never-Stop: true header (429 on OpenRouter -> NVIDIA NIM with failoverCount=1!) ===
    const callsB: Array<{ url: string; model: string }> = [];
    const appB = createGatewayApp({
      now: () => 1_798_000_000_000,
      sleepImpl: async () => {},
      fetchImpl: async (input, init) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
        callsB.push({ url, model: body.model ?? '' });
        if (url.includes('openrouter.ai')) {
          return new Response(JSON.stringify({ error: { message: 'OpenRouter 429' } }), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '30' },
          });
        }
        return makeOpenAiOk(body.model ?? 'thinkingmachines/inkling-2-small', 'Served via NIM Never-Stop failover');
      },
      resolveUserCredentials: async () => [
        {
          provider: 'openrouter',
          apiKey: 'sk-or-v1-busy-b',
          keyLabel: 'default',
          quotaSource: 'oauth-openrouter',
        },
        {
          provider: 'nvidia-nim',
          apiKey: 'nvapi_nim_healthy_b',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
      ],
    });

    const ctxB = createMockExecutionContext();
    const resB = await appB.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKeyB}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.NEVER_STOP]: 'true',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: JSON.stringify({
          model: 'z-ai/glm-5.3:free',
          messages: [{ role: 'user', content: 'Analyze Paxos vs Raft safety.' }],
        }),
      },
      env,
      ctxB.executionCtx,
    );

    expect(resB.status).toBe(200);
    const servedModelB = resB.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)!;
    expect(resB.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(resB.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(resB.headers.get(WIRESEAL_HEADERS.NEVER_STOP_ACTIVE)).toBe('true');
    // Distinct-provider prioritization ensures zero wasted second call to rate-limited OpenRouter!
    expect(callsB).toHaveLength(2);
    expect(callsB[0]).toEqual({
      url: 'https://openrouter.ai/api/v1/chat/completions',
      model: 'z-ai/glm-5.3:free',
    });
    expect(callsB[1]?.url).toBe('https://integrate.api.nvidia.com/v1/chat/completions');

    await ctxB.flushWaitUntil();
    const receiptBId = resB.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    const receiptB = (await (
      await appB.request(`http://api.wireseal.dev/v1/receipts/${receiptBId}`, {}, env)
    ).json()) as WiresealReceipt;
    expect(receiptB.modelRequested).toBe('z-ai/glm-5.3:free');
    expect(receiptB.modelServed).toBe(servedModelB);
    expect(receiptB.failoverCount).toBe(1);
    expect(receiptB.neverStopActive).toBe(true);
    expect(await verifyReceipt(receiptB, pubKeyA)).toBe(true);
    expect(isValidReceiptModelMatch(receiptB)).toEqual({ ok: true });

    // === Case C: Subsequent call while OpenRouter is in cooldown skips straight to NIM (failoverCount=0) with X-Wireseal-Never-Stop: 1 on /v1/messages ===
    callsB.length = 0;
    const ctxC = createMockExecutionContext();
    const resC = await appB.request(
      'http://api.wireseal.dev/v1/messages',
      {
        method: 'POST',
        headers: {
          'x-api-key': apiKeyB,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.NEVER_STOP]: '1',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: JSON.stringify({
          model: 'z-ai/glm-5.3:free',
          max_tokens: 128,
          messages: [{ role: 'user', content: 'Continue refactor.' }],
        }),
      },
      env,
      ctxC.executionCtx,
    );
    expect(resC.status).toBe(200);
    expect(resC.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe(servedModelB);
    expect(resC.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(resC.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('0');
    expect(resC.headers.get(WIRESEAL_HEADERS.NEVER_STOP_ACTIVE)).toBe('true');
    expect(callsB).toHaveLength(1);

    await ctxC.flushWaitUntil();
    const receiptCId = resC.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    const receiptC = (await (
      await appB.request(`http://api.wireseal.dev/v1/receipts/${receiptCId}`, {}, env)
    ).json()) as WiresealReceipt;
    expect(receiptC.neverStopActive).toBe(true);
    expect(await verifyReceipt(receiptC, pubKeyA)).toBe(true);
    expect(isValidReceiptModelMatch(receiptC)).toEqual({ ok: true });
  });

  it('CRITICAL INVARIANT: bare pinned z-ai/glm-5.3:free WITHOUT Never-Stop strictly refuses silent swaps and returns 429', async () => {
    const kv = new MockKVNamespace();
    const apiKey = 'wsl_live_v36_strict_zero_swap';
    await seedApiKeyInKv(kv, apiKey, { userId: 'user_v36_strict' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const calledUrls: string[] = [];
    const app = createGatewayApp({
      now: () => 1_798_000_000_000,
      sleepImpl: async () => {},
      fetchImpl: async (input) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes('openrouter.ai')) {
          return new Response(JSON.stringify({ error: { message: 'OpenRouter rate limited' } }), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '45' },
          });
        }
        return makeOpenAiOk('unexpected-swap', 'SHOULD NEVER BE CALLED');
      },
      resolveUserCredentials: async () => [
        {
          provider: 'openrouter',
          apiKey: 'sk-or-v1-strict-1',
          keyLabel: 'default',
          quotaSource: 'oauth-openrouter',
        },
        {
          provider: 'google-ai-studio',
          apiKey: 'AIza_unused_strict',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
        {
          provider: 'nvidia-nim',
          apiKey: 'nvapi_unused_strict',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
        {
          provider: 'vaaya',
          apiKey: 'vaaya_sk_unused_strict',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
      ],
    });

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'z-ai/glm-5.3:free',
          messages: [{ role: 'user', content: 'Strict audit request.' }],
        }),
      },
      env,
    );

    expect(res.status).toBe(429);
    expect(res.headers.get(WIRESEAL_HEADERS.NEVER_STOP_ACTIVE)).toBeNull();
    expect(calledUrls).toEqual(['https://openrouter.ai/api/v1/chat/completions']);
  });

  it('enforces fail-closed ZDR with :zdr + :never-stop — NEVER fails over to non-ZDR pools', async () => {
    const kv = new MockKVNamespace();
    const apiKeyZdr1 = 'wsl_live_v36_zdr_ns_1';
    const apiKeyZdr2 = 'wsl_live_v36_zdr_ns_2';
    await seedApiKeyInKv(kv, apiKeyZdr1, { id: 'key_zdr_1', userId: 'user_v36_zdr_1' });
    await seedApiKeyInKv(kv, apiKeyZdr2, { id: 'key_zdr_2', userId: 'user_v36_zdr_2' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. User has Cloudflare Workers AI (primary key 402 + backup key 200, ZDR) + Google AI Studio (NON-ZDR!):
    //    qwen/qwen3.8-27b:never-stop:zdr MUST skip Google AI Studio and fail over ONLY to ZDR Cloudflare Workers AI!
    const urls1: string[] = [];
    let cfCalls = 0;
    const app1 = createGatewayApp({
      now: () => 1_798_000_000_000,
      sleepImpl: async () => {},
      fetchImpl: async (input, init) => {
        const url = String(input);
        urls1.push(url);
        const host = new URL(url).hostname;
        if (host === 'generativelanguage.googleapis.com') {
          throw new Error('SECURITY VIOLATION: non-ZDR Google AI Studio was called under :zdr!');
        }
        if (host === 'api.cloudflare.com' && ++cfCalls === 1) {
          return new Response(JSON.stringify({ error: { message: 'Primary slot exhausted' } }), {
            status: 402,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
        return makeOpenAiOk(body.model ?? '@cf/qwen/qwen3.8-27b', 'ZDR failover ok');
      },
      resolveUserCredentials: async () => [
        {
          provider: 'cloudflare-workers-ai',
          apiKey: 'a1b2c3d4e5f60718293a4b5c6d7e8f90:cf_zdr_primary_1',
          keyLabel: 'primary',
          quotaSource: 'byok',
        },
        {
          provider: 'google-ai-studio',
          apiKey: 'AIza_non_zdr_trap',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
        {
          provider: 'cloudflare-workers-ai',
          apiKey: 'b1b2c3d4e5f60718293a4b5c6d7e8f90:cf_zdr_backup_2',
          keyLabel: 'backup',
          quotaSource: 'byok',
        },
      ],
    });

    const res1 = await app1.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKeyZdr1}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'qwen/qwen3.8-27b:never-stop:zdr',
          messages: [{ role: 'user', content: 'Confidential repo refactor.' }],
        }),
      },
      env,
    );

    expect(res1.status).toBe(200);
    expect(res1.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('true');
    expect(res1.headers.get(WIRESEAL_HEADERS.NEVER_STOP_ACTIVE)).toBe('true');
    expect(res1.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(res1.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(
      urls1.some((u) => {
        const host = new URL(u).hostname;
        return host === 'googleapis.com' || host.endsWith('.googleapis.com');
      }),
    ).toBe(false);

    // 2. User has ONLY Cloudflare Workers AI (402, ZDR) + Google AI Studio (NON-ZDR):
    //    MUST fail closed without EVER touching Google AI Studio!
    const urls2: string[] = [];
    const app2 = createGatewayApp({
      now: () => 1_798_000_000_000,
      sleepImpl: async () => {},
      fetchImpl: async (input) => {
        const url = String(input);
        urls2.push(url);
        if (new URL(url).hostname === 'api.cloudflare.com') {
          return new Response(JSON.stringify({ error: { message: 'Cloudflare quota exhausted' } }), {
            status: 402,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        throw new Error('SECURITY VIOLATION: non-ZDR Google AI Studio was called!');
      },
      resolveUserCredentials: async () => [
        {
          provider: 'cloudflare-workers-ai',
          apiKey: 'a1b2c3d4e5f60718293a4b5c6d7e8f90:cf_zdr_only_2',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
        {
          provider: 'google-ai-studio',
          apiKey: 'AIza_non_zdr_trap_2',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
      ],
    });

    const res2 = await app2.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKeyZdr2}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'qwen/qwen3.8-27b:zdr:never-stop',
          messages: [{ role: 'user', content: 'Strict ZDR private code.' }],
        }),
      },
      env,
    );
    expect(res2.status).toBe(402);
    expect(urls2).toEqual([
      'https://api.cloudflare.com/client/v4/accounts/a1b2c3d4e5f60718293a4b5c6d7e8f90/ai/v1/chat/completions',
    ]);

    // 3. The only connected ZDR fallback is cooling down. Never call Google.
    const res3 = await app2.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKeyZdr2}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.NEVER_STOP]: 'true',
          [WIRESEAL_HEADERS.ZDR_ONLY]: 'true',
        },
        body: JSON.stringify({
          model: 'google/gemini-helium',
          messages: [{ role: 'user', content: 'Must fail closed on ZDR.' }],
        }),
      },
      env,
    );
    expect(res3.status).toBe(429);
    expect(Number(res3.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(urls2.some((u) => u.includes('googleapis.com'))).toBe(false);
  });

  it('exposes X-Wireseal-Never-Stop in CORS Allow-Headers and X-Wireseal-Never-Stop-Active in Expose-Headers', async () => {
    const app = createGatewayApp();
    const env = createBaseTestEnv();

    const preflightDefault = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://wireseal.dev',
          'Access-Control-Request-Method': 'POST',
        },
      },
      env,
    );
    expect(preflightDefault.status).toBe(204);
    expect(preflightDefault.headers.get('access-control-allow-headers')).toContain(
      WIRESEAL_HEADERS.NEVER_STOP,
    );
    expect(preflightDefault.headers.get('access-control-expose-headers')).toContain(
      WIRESEAL_HEADERS.NEVER_STOP_ACTIVE,
    );

    const preflightReflected = await app.request(
      'http://api.wireseal.dev/v1/messages',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://cursor.sh',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization, content-type, x-stainless-lang',
        },
      },
      env,
    );
    expect(preflightReflected.status).toBe(204);
    const allow = preflightReflected.headers.get('access-control-allow-headers') ?? '';
    expect(allow.toLowerCase()).toContain('x-stainless-lang');
    expect(allow).toContain(WIRESEAL_HEADERS.NEVER_STOP);
    expect(preflightReflected.headers.get('access-control-expose-headers')).toContain(
      WIRESEAL_HEADERS.NEVER_STOP_ACTIVE,
    );
  });

  it('preserves Anthropic cache_control breakpoints when forwarding to OpenRouter and strips/flattens cleanly for strict upstreams (Vaaya/Groq)', async () => {
    const kv = new MockKVNamespace();
    const apiKey = 'wsl_live_v36_cache_control';
    await seedApiKeyInKv(kv, apiKey, { userId: 'user_v36_cc' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const capturedBodies: Array<{ url: string; body: Record<string, unknown> }> = [];
    const app = createGatewayApp({
      now: () => 1_798_000_000_000,
      fetchImpl: async (input, init) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        capturedBodies.push({ url, body });
        return makeOpenAiOk(String(body.model ?? 'z-ai/glm-5.3:free'), 'Cache preserved!');
      },
    });

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const anthropicPayload = {
      model: 'z-ai/glm-5.3:free',
      max_tokens: 256,
      system: [
        {
          type: 'text',
          text: 'Large shared codebase instructions for Claude Code.',
          cache_control: { type: 'ephemeral' },
        },
      ],
      tools: [
        {
          name: 'read_file',
          description: 'Reads a workspace file',
          input_schema: { type: 'object', properties: { path: { type: 'string' } } },
          cache_control: { type: 'ephemeral' },
        },
      ],
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'Analyze src/router.ts carefully.',
              cache_control: { type: 'ephemeral', ttl: '1h' },
            },
          ],
        },
      ],
    };

    // 1. OpenRouter preserves cache_control on system block, user block, AND tool definition!
    const orRes = await app.request(
      'http://api.wireseal.dev/v1/messages',
      {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk-or-v1-cache-test',
          'X-Wireseal-Provider-Auth': 'oauth-openrouter',
        },
        body: JSON.stringify(anthropicPayload),
      },
      env,
    );
    expect(orRes.status).toBe(200);
    const orBody = capturedBodies[0]!.body as {
      messages: Array<{ role: string; content: unknown }>;
      tools: Array<{ cache_control?: unknown }>;
    };
    expect(orBody.messages[0]).toEqual({
      role: 'system',
      content: [
        {
          type: 'text',
          text: 'Large shared codebase instructions for Claude Code.',
          cache_control: { type: 'ephemeral' },
        },
      ],
    });
    expect(orBody.messages[1]).toEqual({
      role: 'user',
      content: [
        {
          type: 'text',
          text: 'Analyze src/router.ts carefully.',
          cache_control: { type: 'ephemeral', ttl: '1h' },
        },
      ],
    });
    expect(orBody.tools[0]?.cache_control).toEqual({ type: 'ephemeral' });

    // 2. Strict OpenAI-compat provider (Vaaya) gets clean plain-string system/user & stripped cache_control!
    const vaayaRes = await app.request(
      'http://api.wireseal.dev/v1/messages',
      {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'vaaya_sk_strict_cc_test',
          'X-Wireseal-Provider-Auth': 'byok',
        },
        body: JSON.stringify({ ...anthropicPayload, model: 'deepseek/deepseek-v4.1-flash-1017' }),
      },
      env,
    );
    expect(vaayaRes.status).toBe(200);
    const vaayaBody = capturedBodies[1]!.body as {
      messages: Array<{ role: string; content: unknown }>;
      tools: Array<{ cache_control?: unknown }>;
    };
    expect(vaayaBody.messages[0]).toEqual({
      role: 'system',
      content: 'Large shared codebase instructions for Claude Code.',
    });
    expect(vaayaBody.messages[1]).toEqual({
      role: 'user',
      content: 'Analyze src/router.ts carefully.',
    });
    expect(vaayaBody.tools[0]?.cache_control).toBeUndefined();
  });
});
