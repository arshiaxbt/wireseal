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

  it('routes wireseal/never-stop end-to-end: offloads trivial turns away from single-pool Pollinations Pollen and uses flagship cascade + 402 failover on frontier turns', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const apiKey = 'wsl_live_v36_never_stop_alias_1';
    await seedApiKeyInKv(kv, apiKey, { userId: 'user_v36_ns_1' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let pollinationsHits = 0;
    let pollinationsShould402 = false;
    const seenCalls: Array<{ url: string; model?: string }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const body = init?.body ? (JSON.parse(String(init.body)) as { model?: string }) : {};
      seenCalls.push({ url, model: body.model });

      if (url.includes('pollinations.ai')) {
        pollinationsHits++;
        if (pollinationsShould402) {
          return new Response(
            JSON.stringify({ error: { message: 'Starter Pollen balance exhausted' } }),
            { status: 402, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return makeOpenAiOk(body.model ?? 'openai/gpt-6.2-astra', 'Frontier answer from Astra');
      }

      if (url.includes('generativelanguage.googleapis.com')) {
        return makeGeminiOk('gemini-helium', 'Frontier failover answer from Gemini Helium');
      }

      return makeOpenAiOk(body.model ?? 'qwen/qwen3.8-27b', 'Fast trivial reply');
    };

    const app = createGatewayApp({
      now: () => 1_798_000_000_000,
      fetchImpl: mockFetch,
      sleepImpl: async () => {},
      resolveUserCredentials: async () => [
        {
          provider: 'pollinations-byop',
          apiKey: 'sk_poll_starter_1',
          keyLabel: 'default',
          quotaSource: 'oauth-pollinations',
        },
        {
          provider: 'groq',
          apiKey: 'gsk_groq_fast_1',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
        {
          provider: 'google-ai-studio',
          apiKey: 'AIza_google_free_1',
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

    // 1. Trivial boilerplate turn on wireseal/never-stop MUST offload to fast multi-pool route (0 Pollen burned!)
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
    expect(pollinationsHits).toBe(0);

    // 2. Also verify trivial offloading on wireseal/auto-code avoids single-pool Pollinations Pollen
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
    expect(pollinationsHits).toBe(0);

    // 3. Frontier turn on wireseal/never-stop uses flagship GPT-6.2 Astra first, and seamlessly fails over on 402 to Gemini Helium!
    pollinationsShould402 = true;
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
    expect(pollinationsHits).toBe(1);
    expect(frontierRes.headers.get(WIRESEAL_HEADERS.ROUTE_TIER)).toBe('frontier');
    expect(frontierRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('google/gemini-helium');
    expect(frontierRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('google-ai-studio');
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
    expect(receipt.modelServed).toBe('google/gemini-helium');
    expect(receipt.failoverCount).toBe(1);
    expect(receipt.neverStopActive).toBe(true);
    expect(await verifyReceipt(receipt, publicKey)).toBe(true);
    expect(isValidReceiptModelMatch(receipt)).toEqual({ ok: true });
  });

  it('fails over openai/gpt-6.2-astra:never-stop (402 -> google/gemini-helium) AND X-Wireseal-Never-Stop: true (429 -> moonshotai/kimi-k3.1-pro) with exact Ed25519 receipt attestation', async () => {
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

    // === Case A: openai/gpt-6.2-astra:never-stop (402 on Pollinations -> Google Gemini Helium) ===
    const callsA: string[] = [];
    const appA = createGatewayApp({
      now: () => 1_798_000_000_000,
      sleepImpl: async () => {},
      fetchImpl: async (input) => {
        const url = String(input);
        callsA.push(url);
        if (url.includes('pollinations.ai')) {
          return new Response(JSON.stringify({ error: { message: 'Pollen exhausted' } }), {
            status: 402,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return makeGeminiOk('gemini-helium', 'Served via Never-Stop suffix failover');
      },
      resolveUserCredentials: async () => [
        {
          provider: 'pollinations-byop',
          apiKey: 'sk_poll_empty_a',
          keyLabel: 'default',
          quotaSource: 'oauth-pollinations',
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
          model: 'openai/gpt-6.2-astra:never-stop',
          messages: [{ role: 'user', content: 'Design a lock-free ring buffer.' }],
        }),
      },
      env,
      ctxA.executionCtx,
    );

    expect(resA.status).toBe(200);
    expect(resA.headers.get(WIRESEAL_HEADERS.MODEL_REQUESTED)).toBe(
      'openai/gpt-6.2-astra:never-stop',
    );
    expect(resA.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('google/gemini-helium');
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
    expect(receiptA.modelServed).toBe('google/gemini-helium');
    expect(receiptA.failoverCount).toBe(1);
    expect(receiptA.neverStopActive).toBe(true);
    expect(await verifyReceipt(receiptA, pubKeyA)).toBe(true);
    expect(isValidReceiptModelMatch(receiptA)).toEqual({ ok: true });

    // === Case B: X-Wireseal-Never-Stop: true header (429 on Pollinations -> Kimi K3.1 Pro on NVIDIA NIM with failoverCount=1!) ===
    const callsB: Array<{ url: string; model: string }> = [];
    const appB = createGatewayApp({
      now: () => 1_798_000_000_000,
      sleepImpl: async () => {},
      fetchImpl: async (input, init) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
        callsB.push({ url, model: body.model ?? '' });
        if (url.includes('pollinations.ai')) {
          return new Response(JSON.stringify({ error: { message: 'Pollinations 5-concurrent 429' } }), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '30' },
          });
        }
        return makeOpenAiOk('moonshotai/kimi-k3.1-pro', 'Served via NIM Never-Stop failover');
      },
      resolveUserCredentials: async () => [
        {
          provider: 'pollinations-byop',
          apiKey: 'sk_poll_busy_b',
          keyLabel: 'default',
          quotaSource: 'oauth-pollinations',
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
          model: 'openai/gpt-6.2-astra',
          messages: [{ role: 'user', content: 'Analyze Paxos vs Raft safety.' }],
        }),
      },
      env,
      ctxB.executionCtx,
    );

    expect(resB.status).toBe(200);
    expect(resB.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('moonshotai/kimi-k3.1-pro');
    expect(resB.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(resB.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(resB.headers.get(WIRESEAL_HEADERS.NEVER_STOP_ACTIVE)).toBe('true');
    // Distinct-provider prioritization ensures zero wasted second call to rate-limited Pollinations!
    expect(callsB).toEqual([
      { url: 'https://gen.pollinations.ai/v1/chat/completions', model: 'openai/gpt-6.2-astra' },
      { url: 'https://integrate.api.nvidia.com/v1/chat/completions', model: 'moonshotai/kimi-k3.1-pro' },
    ]);

    await ctxB.flushWaitUntil();
    const receiptBId = resB.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    const receiptB = (await (
      await appB.request(`http://api.wireseal.dev/v1/receipts/${receiptBId}`, {}, env)
    ).json()) as WiresealReceipt;
    expect(receiptB.modelRequested).toBe('openai/gpt-6.2-astra');
    expect(receiptB.modelServed).toBe('moonshotai/kimi-k3.1-pro');
    expect(receiptB.failoverCount).toBe(1);
    expect(receiptB.neverStopActive).toBe(true);
    expect(await verifyReceipt(receiptB, pubKeyA)).toBe(true);
    expect(isValidReceiptModelMatch(receiptB)).toEqual({ ok: true });

    // === Case C: Subsequent call while Pollinations is in cooldown skips straight to NIM (failoverCount=0) with X-Wireseal-Never-Stop: 1 on /v1/messages ===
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
          model: 'openai/gpt-6.2-astra',
          max_tokens: 128,
          messages: [{ role: 'user', content: 'Continue refactor.' }],
        }),
      },
      env,
      ctxC.executionCtx,
    );
    expect(resC.status).toBe(200);
    expect(resC.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('moonshotai/kimi-k3.1-pro');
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

  it('CRITICAL INVARIANT: bare pinned openai/gpt-6.2-astra WITHOUT Never-Stop strictly refuses silent swaps and returns 429', async () => {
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
        if (url.includes('pollinations.ai')) {
          return new Response(JSON.stringify({ error: { message: 'Pollinations rate limited' } }), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '45' },
          });
        }
        return makeOpenAiOk('unexpected-swap', 'SHOULD NEVER BE CALLED');
      },
      resolveUserCredentials: async () => [
        {
          provider: 'pollinations-byop',
          apiKey: 'sk_poll_strict_1',
          keyLabel: 'default',
          quotaSource: 'oauth-pollinations',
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
          provider: 'openrouter',
          apiKey: 'sk-or-v1-unused-strict',
          keyLabel: 'default',
          quotaSource: 'oauth-openrouter',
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
          model: 'openai/gpt-6.2-astra',
          messages: [{ role: 'user', content: 'Strict audit request.' }],
        }),
      },
      env,
    );

    expect(res.status).toBe(429);
    expect(res.headers.get(WIRESEAL_HEADERS.NEVER_STOP_ACTIVE)).toBeNull();
    expect(calledUrls).toEqual(['https://gen.pollinations.ai/v1/chat/completions']);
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

    // 1. User has Pollinations (402, ZDR) + Google AI Studio (NON-ZDR!) + OpenRouter (ZDR):
    //    openai/gpt-6.2-astra:never-stop:zdr MUST skip Google AI Studio and fail over ONLY to ZDR OpenRouter!
    const urls1: string[] = [];
    const app1 = createGatewayApp({
      now: () => 1_798_000_000_000,
      sleepImpl: async () => {},
      fetchImpl: async (input, init) => {
        const url = String(input);
        urls1.push(url);
        if (url.includes('pollinations.ai')) {
          return new Response(JSON.stringify({ error: { message: 'Pollen exhausted' } }), {
            status: 402,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('generativelanguage.googleapis.com')) {
          throw new Error('SECURITY VIOLATION: non-ZDR Google AI Studio was called under :zdr!');
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
        return makeOpenAiOk(body.model ?? 'nvidia/nemotron-3-ultra-550b-a55b:free', 'ZDR failover ok');
      },
      resolveUserCredentials: async () => [
        {
          provider: 'pollinations-byop',
          apiKey: 'sk_poll_zdr_1',
          keyLabel: 'default',
          quotaSource: 'oauth-pollinations',
        },
        {
          provider: 'google-ai-studio',
          apiKey: 'AIza_non_zdr_trap',
          keyLabel: 'default',
          quotaSource: 'byok',
        },
        {
          provider: 'openrouter',
          apiKey: 'sk-or-v1-zdr-safe',
          keyLabel: 'default',
          quotaSource: 'oauth-openrouter',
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
          model: 'openai/gpt-6.2-astra:never-stop:zdr',
          messages: [{ role: 'user', content: 'Confidential repo refactor.' }],
        }),
      },
      env,
    );

    expect(res1.status).toBe(200);
    expect(res1.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('true');
    expect(res1.headers.get(WIRESEAL_HEADERS.NEVER_STOP_ACTIVE)).toBe('true');
    expect(res1.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('openrouter');
    expect(res1.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe(
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    );
    expect(res1.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(urls1.some((u) => u.includes('googleapis.com'))).toBe(false);

    // 2. User has ONLY Pollinations (402, ZDR) + Google AI Studio (NON-ZDR):
    //    MUST fail closed without EVER touching Google AI Studio!
    const urls2: string[] = [];
    const app2 = createGatewayApp({
      now: () => 1_798_000_000_000,
      sleepImpl: async () => {},
      fetchImpl: async (input) => {
        const url = String(input);
        urls2.push(url);
        if (url.includes('pollinations.ai')) {
          return new Response(JSON.stringify({ error: { message: 'Pollen exhausted' } }), {
            status: 402,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        throw new Error('SECURITY VIOLATION: non-ZDR Google AI Studio was called!');
      },
      resolveUserCredentials: async () => [
        {
          provider: 'pollinations-byop',
          apiKey: 'sk_poll_zdr_2',
          keyLabel: 'default',
          quotaSource: 'oauth-pollinations',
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
          model: 'openai/gpt-6.2-astra:zdr:never-stop',
          messages: [{ role: 'user', content: 'Strict ZDR private code.' }],
        }),
      },
      env,
    );
    expect(res2.status).toBe(402);
    expect(urls2).toEqual(['https://gen.pollinations.ai/v1/chat/completions']);

    // 3. Target itself has zero ZDR routes and user only connected non-ZDR Google AI Studio -> 422 zdr_route_unavailable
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
    // Note: Pollinations was just cooled by 402 above, so zero uncooled ZDR routes exist (Pollinations is cooled 900s) -> 422 or 429, NEVER calling Google!
    expect([422, 429]).toContain(res3.status);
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

  it('preserves Anthropic cache_control breakpoints when forwarding to OpenRouter and strips/flattens cleanly for strict upstreams (Pollinations/Groq)', async () => {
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

    // 2. Strict OpenAI-compat provider (Pollinations) gets clean plain-string system/user & stripped cache_control!
    const pollRes = await app.request(
      'http://api.wireseal.dev/v1/messages',
      {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk_poll_strict_cc_test',
          'X-Wireseal-Provider-Auth': 'oauth-pollinations',
        },
        body: JSON.stringify({ ...anthropicPayload, model: 'openai/gpt-6.2-astra' }),
      },
      env,
    );
    expect(pollRes.status).toBe(200);
    const pollBody = capturedBodies[1]!.body as {
      messages: Array<{ role: string; content: unknown }>;
      tools: Array<{ cache_control?: unknown }>;
    };
    expect(pollBody.messages[0]).toEqual({
      role: 'system',
      content: 'Large shared codebase instructions for Claude Code.',
    });
    expect(pollBody.messages[1]).toEqual({
      role: 'user',
      content: 'Analyze src/router.ts carefully.',
    });
    expect(pollBody.tools[0]?.cache_control).toBeUndefined();
  });
});
