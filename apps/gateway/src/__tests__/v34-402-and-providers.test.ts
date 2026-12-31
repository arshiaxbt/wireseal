// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  importPublicKeyFromJwk,
  STARTER_COMBO_TEMPLATES,
  verifyReceipt,
  WIRESEAL_HEADERS,
  type UserRoutingPreset,
  type WiresealJwks,
  type WiresealReceipt,
  extractLiveModelScopeIds,
  extractLiveOpenAiCompatFreeIds,
  extractLiveRequestyFreeIds,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DurableObjectNamespaceLike, DurableObjectStubLike } from '../env.js';
import { createGatewayApp } from '../index.js';
import { inferProviderFromKeyPrefix, resetAuthCachesForTests } from '../lib/auth.js';
import {
  fetchLiveMultiProviderCatalogSync,
  KV_CATALOG_LIVE_KEY,
  resetCatalogSyncCacheForTests,
  type ConsolidatedCatalogCacheV2,
} from '../lib/catalog-sync.js';
import {
  CLOD_MODELS_API_URL,
  MODELSCOPE_MODELS_API_URL,
  ORCAROUTER_MODELS_API_URL,
  REQUESTY_MODELS_API_URL,
  VAAYA_MODELS_API_URL,
} from './catalog-fixtures.js';
import { resetUserCombosCacheForTests } from '../lib/combos.js';
import {
  BALANCE_EXHAUSTED_COOLDOWN_REASON,
  BALANCE_EXHAUSTED_COOLDOWN_SECONDS,
  clampCooldownSeconds,
  clearProviderCooldown,
  getActiveProviderCooldowns,
  MAX_BALANCE_EXHAUSTED_COOLDOWN_SECONDS,
  QuotaCoordinatorDO,
  resetFallbackQuotaLimiterForTests,
  setProviderCooldown,
} from '../lib/quota-do.js';
import { resetModelStatusCacheForTests } from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import { invokeOpenAiCompat } from '../lib/upstreams/openai-compat.js';
import { resetStatusRouteCacheForTests } from '../routes/status.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createSqliteDoState,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
  SqliteD1Database,
} from './helpers.js';

function createSqliteQuotaNamespace(): {
  readonly ns: DurableObjectNamespaceLike;
  readonly shards: Map<string, QuotaCoordinatorDO>;
} {
  const shards = new Map<string, QuotaCoordinatorDO>();
  const ns: DurableObjectNamespaceLike = {
    idFromName(name: string) {
      return name;
    },
    get(id: unknown): DurableObjectStubLike {
      const shardName = String(id);
      let instance = shards.get(shardName);
      if (!instance) {
        const { state } = createSqliteDoState();
        instance = new QuotaCoordinatorDO(state, createBaseTestEnv());
        shards.set(shardName, instance);
      }
      return instance as unknown as DurableObjectStubLike;
    },
  };
  return { ns, shards };
}

function makeChatCompletionResponse(model: string, content: string, reqId = 'req_ok') {
  return new Response(
    JSON.stringify({
      id: `chatcmpl_${reqId}`,
      object: 'chat.completion',
      created: 1766325600,
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'x-request-id': reqId,
      },
    },
  );
}

describe('Wireseal V3.4/V4.0 — HTTP 402 Failover, 15m Cooldowns, Zero-Card Adapters & Expanded Catalog Sync', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetModelStatusCacheForTests();
    resetSigningKeyCacheForTests();
    resetStatusRouteCacheForTests();
    resetUserCombosCacheForTests();
  });

  it('1. NVIDIA NIM HTTP 402 on moonshotai/kimi-k3.1-pro fails over to modelscope (200), emits X-Wireseal-Failover-Reason & records 900s DO cooldown + signed receipt', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const { ns: quotaNs } = createSqliteQuotaNamespace();
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v34-402');
    const rawKey = 'wsl_live_v34_kimi_402_test';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v34_1', userId: 'user_v34_kimi' });

    const nowMs = Date.parse('2026-12-21T20:00:00.000Z');
    const upstreamUrls: string[] = [];
    let sleepCalls = 0;

    const app = createGatewayApp({
      now: () => nowMs,
      sleepImpl: async () => {
        sleepCalls++;
      },
      resolveUserCredentials: async () => [
        {
          provider: 'nvidia-nim',
          keyLabel: 'primary',
          apiKey: 'nvapi-nim-empty-balance',
          quotaSource: 'byok',
        },
        {
          provider: 'modelscope',
          keyLabel: 'primary',
          apiKey: 'ms-backup-key',
          quotaSource: 'byok',
        },
      ],
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        upstreamUrls.push(url);
        if (url.startsWith('https://integrate.api.nvidia.com/')) {
          return new Response(
            JSON.stringify({
              error: { message: 'Insufficient credits balance', code: 'insufficient_balance' },
            }),
            { status: 402, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.startsWith('https://api-inference.modelscope.cn/')) {
          return makeChatCompletionResponse('moonshotai/Kimi-K3.1-Pro', 'Served cleanly via ModelScope', 'ms_402_ok');
        }
        throw new Error(`Unexpected upstream URL: ${url}`);
      },
    });

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      QUOTA_DO: quotaNs,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const { executionCtx, flushWaitUntil } = createMockExecutionContext();
    const res = await app.fetch(
      new Request('http://api.wireseal.dev/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'nvidia-nim',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: JSON.stringify({
          model: 'moonshotai/kimi-k3.1-pro',
          messages: [{ role: 'user', content: 'Hello Kimi' }],
        }),
      }),
      env,
      executionCtx,
    );
    await flushWaitUntil();

    expect(res.status).toBe(200);
    expect(sleepCalls).toBe(0);
    expect(res.headers.get(WIRESEAL_HEADERS.QUEUED_MS)).toBeNull();
    expect(res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('moonshotai/kimi-k3.1-pro');
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('modelscope');
    expect(res.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(res.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe(
      BALANCE_EXHAUSTED_COOLDOWN_REASON,
    );
    expect(res.headers.get(WIRESEAL_HEADERS.ATTEMPTED_PROVIDERS)).toBe(
      'nvidia-nim,modelscope',
    );
    expect(upstreamUrls).toEqual([
      'https://integrate.api.nvidia.com/v1/chat/completions',
      'https://api-inference.modelscope.cn/v1/chat/completions',
    ]);

    // Verify 900s DO cooldown was recorded for nvidia-nim
    const cooldowns = await getActiveProviderCooldowns(env, {
      userId: 'user_v34_kimi',
      nowMs,
    });
    expect(cooldowns).toHaveLength(1);
    expect(cooldowns[0]).toMatchObject({
      provider: 'nvidia-nim',
      keyLabel: 'primary',
      reason: BALANCE_EXHAUSTED_COOLDOWN_REASON,
      remainingSeconds: BALANCE_EXHAUSTED_COOLDOWN_SECONDS,
    });
    expect(cooldowns[0]!.remainingSeconds).toBe(900);

    // Verify signed Ed25519 receipt persists failoverReason & validates cleanly
    const receiptId = res.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    const [receiptRes, jwksRes] = await Promise.all([
      app.request(`http://api.wireseal.dev/v1/receipts/${receiptId}`, {}, env),
      app.request('http://api.wireseal.dev/.well-known/wireseal-jwks.json', {}, env),
    ]);
    expect(receiptRes.status).toBe(200);
    const receipt = (await receiptRes.json()) as WiresealReceipt;
    const jwks = (await jwksRes.json()) as WiresealJwks;
    const pubKey = await importPublicKeyFromJwk(jwks.keys[0]!);
    expect(await verifyReceipt(receipt, pubKey)).toBe(true);
    expect(receipt.modelServed).toBe('moonshotai/kimi-k3.1-pro');
    expect(receipt.failoverCount).toBe(1);
    expect(receipt.failoverReason).toBe(BALANCE_EXHAUSTED_COOLDOWN_REASON);

    // Verify subsequent request skips cooled NIM immediately and goes straight to ModelScope
    upstreamUrls.length = 0;
    const secondRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'nvidia-nim',
        },
        body: JSON.stringify({
          model: 'moonshotai/kimi-k3.1-pro',
          messages: [{ role: 'user', content: 'Second call' }],
        }),
      },
      env,
    );
    expect(secondRes.status).toBe(200);
    expect(secondRes.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('0');
    expect(secondRes.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBeNull();
    expect(upstreamUrls).toEqual(['https://api-inference.modelscope.cn/v1/chat/completions']);
  });

  it('2. HTTP 402 cascades across :fallback, wireseal/flagship, wireseal/combo/endless-flagship, /v1/messages, /v1/responses & MCP without 4s micro-queue', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v34-cascade');
    const rawKey = 'wsl_live_v34_cascade';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v34_2', userId: 'user_v34_cascade' });

    const endlessFlagshipTemplate = STARTER_COMBO_TEMPLATES.find(
      (t) => t.slug === 'endless-flagship',
    )!;
    const comboPreset: UserRoutingPreset = {
      id: 'preset_endless_flagship',
      slug: endlessFlagshipTemplate.slug,
      name: endlessFlagshipTemplate.name,
      steps: endlessFlagshipTemplate.steps,
      zdrOnly: endlessFlagshipTemplate.zdrOnly,
      createdAt: '2026-12-21T00:00:00.000Z',
      updatedAt: '2026-12-21T00:00:00.000Z',
    };

    const nowMs = Date.parse('2026-12-21T20:10:00.000Z');
    let sleepCalls = 0;
    let includeDepletedGoogle = false;

    const makeApp = () =>
      createGatewayApp({
        now: () => nowMs,
        sleepImpl: async () => {
          sleepCalls++;
        },
        resolveUserCombos: async () => [comboPreset],
        resolveUserCredentials: async () => [
          ...(includeDepletedGoogle
            ? [
                {
                  provider: 'google-ai-studio' as const,
                  keyLabel: 'primary',
                  apiKey: 'AIza-google-depleted',
                  quotaSource: 'byok' as const,
                },
              ]
            : []),
          {
            provider: 'nvidia-nim',
            keyLabel: 'primary',
            apiKey: 'nvapi-nim-depleted',
            quotaSource: 'byok',
          },
          {
            provider: 'openrouter',
            keyLabel: 'primary',
            apiKey: 'sk-or-v1-frontier-backup',
            quotaSource: 'oauth-openrouter',
          },
        ],
        fetchImpl: async (input, init) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (url.startsWith('https://generativelanguage.googleapis.com/')) {
            return new Response(
              JSON.stringify({ error: { message: 'Google AI Studio free quota exhausted' } }),
              { status: 402, headers: { 'Content-Type': 'application/json' } },
            );
          }
          if (url.startsWith('https://integrate.api.nvidia.com/')) {
            return new Response(
              JSON.stringify({ error: { message: 'NVIDIA NIM free credits exhausted' } }),
              { status: 402, headers: { 'Content-Type': 'application/json' } },
            );
          }
          if (url.startsWith('https://openrouter.ai/')) {
            const parsedBody = JSON.parse(String(init?.body)) as { model: string };
            return makeChatCompletionResponse(parsedBody.model, 'Frontier backup ok', 'or_cascade');
          }
          throw new Error(`Unexpected URL: ${url}`);
        },
      });

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });
    const app = makeApp();
    const jwksRes = await app.request('http://api.wireseal.dev/.well-known/wireseal-jwks.json', {}, env);
    const jwks = (await jwksRes.json()) as WiresealJwks;
    const pubKey = await importPublicKeyFromJwk(jwks.keys[0]!);

    // (a) thinkingmachines/inkling-2-small:fallback -> NIM 402 -> cascades to connected OpenRouter frontier model
    const { executionCtx: ctxA, flushWaitUntil: flushA } = createMockExecutionContext();
    const fallbackRes = await app.fetch(
      new Request('http://api.wireseal.dev/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'nvidia-nim',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: JSON.stringify({
          model: 'thinkingmachines/inkling-2-small:fallback',
          messages: [{ role: 'user', content: 'Solve hard math' }],
        }),
      }),
      env,
      ctxA,
    );
    await flushA();
    expect(fallbackRes.status).toBe(200);
    expect(fallbackRes.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(fallbackRes.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe(
      BALANCE_EXHAUSTED_COOLDOWN_REASON,
    );
    expect(fallbackRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('openrouter');
    const servedFallbackModel = fallbackRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)!;
    expect(servedFallbackModel).not.toBe('thinkingmachines/inkling-2-small');

    const fbReceiptId = fallbackRes.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    const fbReceipt = (await (
      await app.request(`http://api.wireseal.dev/v1/receipts/${fbReceiptId}`, {}, env)
    ).json()) as WiresealReceipt;
    expect(await verifyReceipt(fbReceipt, pubKey)).toBe(true);
    expect(fbReceipt.modelServed).toBe(servedFallbackModel);
    expect(fbReceipt.failoverReason).toBe(BALANCE_EXHAUSTED_COOLDOWN_REASON);

    // Clear cooldown before testing wireseal/flagship
    await clearProviderCooldown(env, { userId: 'user_v34_cascade', provider: 'nvidia-nim' });

    // (b) wireseal/flagship -> #1 flagship Google AI Studio (gemini-helium) 402 -> cascades to OpenRouter flagship
    includeDepletedGoogle = true;
    const { executionCtx: ctxB, flushWaitUntil: flushB } = createMockExecutionContext();
    const flagshipRes = await app.fetch(
      new Request('http://api.wireseal.dev/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': rawKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'wireseal/flagship',
          max_tokens: 128,
          messages: [{ role: 'user', content: 'Anthropic protocol flagship' }],
        }),
      }),
      env,
      ctxB,
    );
    await flushB();
    includeDepletedGoogle = false;
    expect(flagshipRes.status).toBe(200);
    expect(Number(flagshipRes.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT))).toBeGreaterThanOrEqual(1);
    expect(flagshipRes.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe(
      BALANCE_EXHAUSTED_COOLDOWN_REASON,
    );
    expect(flagshipRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('openrouter');

    // Clear cooldown before testing wireseal/combo/endless-flagship on /v1/responses
    await clearProviderCooldown(env, { userId: 'user_v34_cascade', provider: 'nvidia-nim' });

    // (c) wireseal/combo/endless-flagship via /v1/responses -> inkling-2-small (NIM 402) -> cascades to OpenRouter step!
    const { executionCtx: ctxC, flushWaitUntil: flushC } = createMockExecutionContext();
    const comboRes = await app.fetch(
      new Request('http://api.wireseal.dev/v1/responses', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'nvidia-nim',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: JSON.stringify({
          model: 'wireseal/combo/endless-flagship',
          input: 'Combo frontier cascade',
        }),
      }),
      env,
      ctxC,
    );
    await flushC();
    expect(comboRes.status).toBe(200);
    expect(Number(comboRes.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT))).toBeGreaterThanOrEqual(1);
    expect(comboRes.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe(
      BALANCE_EXHAUSTED_COOLDOWN_REASON,
    );
    expect(comboRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('openrouter');
    const comboServed = comboRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)!;
    const comboReceiptId = comboRes.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    const comboReceipt = (await (
      await app.request(`http://api.wireseal.dev/v1/receipts/${comboReceiptId}`, {}, env)
    ).json()) as WiresealReceipt;
    expect(await verifyReceipt(comboReceipt, pubKey)).toBe(true);
    expect(comboReceipt.modelServed).toBe(comboServed);
    expect(comboReceipt.comboSlug).toBe('endless-flagship');
    expect(comboReceipt.failoverReason).toBe(BALANCE_EXHAUSTED_COOLDOWN_REASON);

    // Clear cooldown before testing MCP wireseal_delegate_subtask
    await clearProviderCooldown(env, { userId: 'user_v34_cascade', provider: 'nvidia-nim' });

    // (d) MCP wireseal_delegate_subtask emits X-Wireseal-Failover-Reason + failover_reason in payload
    const mcpRes = await app.request(
      'http://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 42,
          method: 'tools/call',
          params: {
            name: 'wireseal_delegate_subtask',
            arguments: {
              model: 'wireseal/combo/endless-flagship',
              prompt: 'Delegate across 402',
            },
          },
        }),
      },
      env,
    );
    expect(mcpRes.status).toBe(200);
    expect(mcpRes.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe(
      BALANCE_EXHAUSTED_COOLDOWN_REASON,
    );
    const mcpJson = (await mcpRes.json()) as {
      result: { structuredContent: { failover_count: number; failover_reason: string | null } };
    };
    expect(mcpJson.result.structuredContent.failover_count).toBeGreaterThanOrEqual(1);
    expect(mcpJson.result.structuredContent.failover_reason).toBe(
      BALANCE_EXHAUSTED_COOLDOWN_REASON,
    );

    // Zero micro-queue sleeps ever triggered across all 402 failovers!
    expect(sleepCalls).toBe(0);
  });

  it('3. clampCooldownSeconds (900..1800s for 402 vs 30..90s for 429), clearProviderCooldown, and POST /v1/account/cooldowns/clear auth & reset', async () => {
    // Clamp invariants
    expect(clampCooldownSeconds(undefined, BALANCE_EXHAUSTED_COOLDOWN_REASON)).toBe(900);
    expect(clampCooldownSeconds(60, BALANCE_EXHAUSTED_COOLDOWN_REASON)).toBe(900);
    expect(clampCooldownSeconds(1200, BALANCE_EXHAUSTED_COOLDOWN_REASON)).toBe(1200);
    expect(clampCooldownSeconds(9999, BALANCE_EXHAUSTED_COOLDOWN_REASON)).toBe(
      MAX_BALANCE_EXHAUSTED_COOLDOWN_SECONDS,
    );
    expect(clampCooldownSeconds(1200, 'upstream_429')).toBe(90);
    expect(clampCooldownSeconds(10, 'upstream_429')).toBe(30);

    const kv = new MockKVNamespace();
    const { ns: quotaNs } = createSqliteQuotaNamespace();
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v34-clear');
    const rawKey = 'wsl_live_v34_clear_key';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v34_3', userId: 'user_v34_clear' });

    const nowMs = Date.parse('2026-12-21T20:20:00.000Z');
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      QUOTA_DO: quotaNs,
      INTERNAL_VERIFIER_SECRET: 'internal-secret-v34',
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // Seed a 900s 402 cooldown in SQLite DO
    const setRes = await setProviderCooldown(env, {
      userId: 'user_v34_clear',
      provider: 'vaaya',
      keyLabel: 'primary',
      durationSeconds: BALANCE_EXHAUSTED_COOLDOWN_SECONDS,
      reason: BALANCE_EXHAUSTED_COOLDOWN_REASON,
      nowMs,
    });
    expect(setRes.remainingSeconds).toBe(900);
    expect(await getActiveProviderCooldowns(env, { userId: 'user_v34_clear', nowMs })).toHaveLength(1);

    let vaayaHits = 0;
    const app = createGatewayApp({
      now: () => nowMs,
      resolveUserCredentials: async () => [
        {
          provider: 'vaaya',
          keyLabel: 'primary',
          apiKey: 'vaaya_sk_refreshed',
          quotaSource: 'byok',
        },
      ],
      fetchImpl: async () => {
        vaayaHits++;
        return makeChatCompletionResponse('deepseek/deepseek-v4.1-flash:free', 'Refreshed key works!');
      },
    });

    // Caller cannot clear another user's cooldown (403)
    const crossUserRes = await app.request(
      'http://api.wireseal.dev/v1/account/cooldowns/clear',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          userId: 'other_user',
          provider: 'vaaya',
        }),
      },
      env,
    );
    expect(crossUserRes.status).toBe(403);

    // Invalid internal secret -> 401
    const badInternalRes = await app.request(
      'http://api.wireseal.dev/v1/account/cooldowns/clear',
      {
        method: 'POST',
        headers: {
          'X-Wireseal-Internal-Secret': 'wrong-secret',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          userId: 'user_v34_clear',
          provider: 'vaaya',
        }),
      },
      env,
    );
    expect(badInternalRes.status).toBe(401);

    // Valid caller clears their own cooldown immediately via POST /v1/account/cooldowns/clear
    const clearByUserRes = await app.request(
      'http://api.wireseal.dev/v1/account/cooldowns/clear',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          provider: 'vaaya',
          keyLabel: 'primary',
        }),
      },
      env,
    );
    expect(clearByUserRes.status).toBe(200);
    const clearJson = (await clearByUserRes.json()) as {
      ok: boolean;
      cleared: boolean;
      clearedCount: number;
    };
    expect(clearJson).toMatchObject({ ok: true, cleared: true, clearedCount: 1 });
    expect(await getActiveProviderCooldowns(env, { userId: 'user_v34_clear', nowMs })).toHaveLength(0);

    // Subsequent inference immediately uses the refreshed Vaaya key!
    const okRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'deepseek/deepseek-v4.1-flash-1017',
          messages: [{ role: 'user', content: 'After clear' }],
        }),
      },
      env,
    );
    expect(okRes.status).toBe(200);
    expect(vaayaHits).toBe(1);

    // Also test internal secret clearing all labels for a provider
    await setProviderCooldown(env, {
      userId: 'user_v34_clear',
      provider: 'vaaya',
      keyLabel: 'backup',
      durationSeconds: 900,
      reason: BALANCE_EXHAUSTED_COOLDOWN_REASON,
      nowMs,
    });
    const clearByInternalRes = await app.request(
      'http://api.wireseal.dev/v1/account/cooldowns/clear',
      {
        method: 'POST',
        headers: {
          'X-Wireseal-Internal-Secret': 'internal-secret-v34',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          userId: 'user_v34_clear',
          provider: 'vaaya',
        }),
      },
      env,
    );
    expect(clearByInternalRes.status).toBe(200);
    expect(await getActiveProviderCooldowns(env, { userId: 'user_v34_clear', nowMs })).toHaveLength(0);
  });

  it('4. Routes zero-card V4.0 adapters (cloudflare-workers-ai + SSRF guard, requesty, cohere, modelscope, vaaya, clod, freeinference, orcarouter, bazaarlink, nous-portal, amd-token-factory)', async () => {
    const kv = new MockKVNamespace();
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v34-adapters');
    const rawKey = 'wsl_live_v34_adapters';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v34_4', userId: 'user_v34_adapters' });

    const validCfAccount = '0123456789abcdef0123456789abcdef';
    const validCfToken = 'cf_user_byok_token_987654321';

    // Verify inferProviderFromKeyPrefix delegates to shared detectProviderFromKeyPrefix
    expect(inferProviderFromKeyPrefix(`${validCfAccount}:${validCfToken}`)).toBe(
      'cloudflare-workers-ai',
    );
    expect(inferProviderFromKeyPrefix('rqsty-free-user-key-123')).toBe('requesty');
    expect(inferProviderFromKeyPrefix('ms-modelscope-key-123')).toBe('modelscope');
    expect(inferProviderFromKeyPrefix('vaaya_sk_live_key_123')).toBe('vaaya');
    expect(inferProviderFromKeyPrefix('sk-bl-bazaarlink-123')).toBe('bazaarlink');
    expect(inferProviderFromKeyPrefix('rc-amd-token-factory-123')).toBe('amd-token-factory');

    const seenCalls: Array<{
      readonly url: string;
      readonly auth: string | null;
      readonly model: string;
      readonly logprobs: unknown;
    }> = [];

    const app = createGatewayApp({
      fetchImpl: async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const headers = new Headers(init?.headers);
        const body = JSON.parse(String(init?.body)) as { model: string; logprobs?: unknown };
        seenCalls.push({
          url,
          auth: headers.get('authorization'),
          model: body.model,
          logprobs: body.logprobs,
        });
        return makeChatCompletionResponse(body.model, `ok from ${url}`);
      },
    });

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // (a) Cloudflare Workers AI valid 32-hex:token -> exact account endpoint
    const cfOkRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: `${validCfAccount}:${validCfToken}`,
        },
        body: JSON.stringify({
          model: 'qwen/qwen3.8-27b',
          messages: [{ role: 'user', content: 'hi cf' }],
        }),
      },
      env,
    );
    expect(cfOkRes.status).toBe(200);
    expect(cfOkRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(seenCalls[0]).toEqual({
      url: `https://api.cloudflare.com/client/v4/accounts/${validCfAccount}/ai/v1/chat/completions`,
      auth: `Bearer ${validCfToken}`,
      model: '@cf/qwen/qwen3.8-27b',
      logprobs: undefined,
    });

    // (b) Cloudflare Workers AI SSRF guard -> ../evil:tok rejected with HTTP 400 and ZERO fetch calls!
    const callsBeforeInvalidCf = seenCalls.length;
    const cfBadRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'cloudflare-workers-ai',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: '../evil:tok_12345678',
        },
        body: JSON.stringify({
          model: 'qwen/qwen3.8-27b',
          messages: [{ role: 'user', content: 'ssrf attempt' }],
        }),
      },
      env,
    );
    expect(cfBadRes.status).toBe(400);
    const cfBadBody = (await cfBadRes.json()) as { error: { code: string } };
    expect(cfBadBody.error.code).toBe('invalid_cloudflare_credential');
    expect(seenCalls.length).toBe(callsBeforeInvalidCf);

    // (c) Requesty -> https://router.requesty.ai/v1/chat/completions
    const reqRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'rqsty-user-free-token-01',
        },
        body: JSON.stringify({
          model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
          messages: [{ role: 'user', content: 'hi requesty' }],
        }),
      },
      env,
    );
    expect(reqRes.status).toBe(200);
    expect(reqRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('requesty');
    expect(seenCalls[1]?.url).toBe('https://router.requesty.ai/v1/chat/completions');
    expect(seenCalls[1]?.auth).toBe('Bearer rqsty-user-free-token-01');

    // (d) Cohere adapter -> https://api.cohere.com/compatibility/v1/chat/completions
    const cohereCalls: Array<{ url: string; auth: string; model: string }> = [];
    const cohereResult = await invokeOpenAiCompat({
      provider: 'cohere',
      upstreamModelId: 'command-a-plus-05-2026',
      servedModelId: 'cohere/command-a-plus-05-2026',
      apiKey: 'cohere-trial-user-key-99',
      request: {
        model: 'cohere/command-a-plus-05-2026',
        messages: [{ role: 'user', content: 'hi cohere' }],
        stream: false,
      },
      fetchImpl: async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const headers = new Headers(init?.headers);
        const body = JSON.parse(String(init?.body)) as { model: string };
        cohereCalls.push({ url, auth: headers.get('Authorization') ?? '', model: body.model });
        return makeChatCompletionResponse(body.model, 'ok cohere');
      },
      nowMs: Date.parse('2026-12-22T12:00:00.000Z'),
    });
    expect(cohereResult.stream).toBe(false);
    expect(cohereCalls[0]).toEqual({
      url: 'https://api.cohere.com/compatibility/v1/chat/completions',
      auth: 'Bearer cohere-trial-user-key-99',
      model: 'command-a-plus-05-2026',
    });

    // (e) ModelScope -> https://api-inference.modelscope.cn/v1/chat/completions (deepseek/deepseek-v4.1-flash-1214 with logprobs!)
    const msRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'ms-user-token-xyz123',
        },
        body: JSON.stringify({
          model: 'deepseek/deepseek-v4.1-flash-1214',
          logprobs: true,
          messages: [{ role: 'user', content: 'hi modelscope' }],
        }),
      },
      env,
    );
    expect(msRes.status).toBe(200);
    expect(msRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('modelscope');
    expect(seenCalls[2]).toEqual({
      url: 'https://api-inference.modelscope.cn/v1/chat/completions',
      auth: 'Bearer ms-user-token-xyz123',
      model: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
      logprobs: true,
    });

    // (f) All 7 new V4.0 $0.00 recurring providers end-to-end through /v1/chat/completions!
    const v4Routes: ReadonlyArray<{
      provider: string;
      apiKey: string;
      canonicalModel: string;
      expectedUrl: string;
      expectedUpstreamModel: string;
      explicitProviderHeader?: boolean;
    }> = [
      {
        provider: 'vaaya',
        apiKey: 'vaaya_sk_e2e_1',
        canonicalModel: 'deepseek/deepseek-v4.1-flash-1017',
        expectedUrl: 'https://vaaya.ai/api/llm/v1/chat/completions',
        expectedUpstreamModel: 'deepseek/deepseek-v4.1-flash:free',
      },
      {
        provider: 'clod',
        apiKey: 'clod_e2e_token_1',
        canonicalModel: 'google/gemma-4-31b-it:free',
        expectedUrl: 'https://api.clod.io/v1/chat/completions',
        expectedUpstreamModel: 'clod/gemma-4-31b-it',
        explicitProviderHeader: true,
      },
      {
        provider: 'freeinference',
        apiKey: 'freeinf_e2e_token_1',
        canonicalModel: 'qwen/qwen4-35b-a3b',
        expectedUrl: 'https://freeinference.org/v1/chat/completions',
        expectedUpstreamModel: 'qwen4-35b-a3b',
        explicitProviderHeader: true,
      },
      {
        provider: 'orcarouter',
        apiKey: 'orca_e2e_token_1',
        canonicalModel: 'deepseek/deepseek-v4.1-flash-1214',
        expectedUrl: 'https://api.orcarouter.ai/v1/chat/completions',
        expectedUpstreamModel: 'deepseek/deepseek-v4.1-flash-1214-free',
        explicitProviderHeader: true,
      },
      {
        provider: 'bazaarlink',
        apiKey: 'sk-bl-e2e-token-1',
        canonicalModel: 'deepseek/deepseek-v4.1-flash-1017',
        expectedUrl: 'https://api.bazaarlink.ai/v1/chat/completions',
        expectedUpstreamModel: 'deepseek/deepseek-flash-free:free',
      },
      {
        provider: 'nous-portal',
        apiKey: 'nous_e2e_token_1',
        canonicalModel: 'upstage/solar-mini-4-5-free',
        expectedUrl: 'https://inference-api.nousresearch.com/v1/chat/completions',
        expectedUpstreamModel: 'upstage/solar-mini-4-5:free',
        explicitProviderHeader: true,
      },
      {
        provider: 'amd-token-factory',
        apiKey: 'rc-amd-e2e-token-1',
        canonicalModel: 'tencent/hy4-flash',
        expectedUrl: 'https://developer.amd.com.cn/radeon/api/v1/chat/completions',
        expectedUpstreamModel: 'Hy4-flash',
      },
    ];

    for (const tc of v4Routes) {
      const idxBefore = seenCalls.length;
      const headers: Record<string, string> = {
        Authorization: `Bearer ${rawKey}`,
        'Content-Type': 'application/json',
        [WIRESEAL_HEADERS.PROVIDER_KEY]: tc.apiKey,
      };
      if (tc.explicitProviderHeader) {
        headers['X-Wireseal-Provider'] = tc.provider;
      }
      const res = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: tc.canonicalModel,
            messages: [{ role: 'user', content: `hi ${tc.provider}` }],
          }),
        },
        env,
      );
      expect(res.status, tc.provider).toBe(200);
      expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER), tc.provider).toBe(tc.provider);
      expect(seenCalls[idxBefore], tc.provider).toEqual({
        url: tc.expectedUrl,
        auth: `Bearer ${tc.apiKey}`,
        model: tc.expectedUpstreamModel,
        logprobs: undefined,
      });
    }
  });

  it('5. catalog-sync.ts enforces Requesty $0/$0 filter, ModelScope live IDs, and best-effort non-fatal /models sync across new V4.0 providers in catalog:live:v2', async () => {
    // Unit-check extractors directly
    const requestyIds = extractLiveRequestyFreeIds({
      data: [
        { id: 'free-pricing-obj', pricing: { prompt: '0', completion: '0' } },
        { id: 'free-input-output-price', input_price: 0, output_price: 0 },
        { id: 'paid-pricing-obj', pricing: { prompt: '0.001', completion: '0.002' } },
        { id: 'paid-input-output-price', input_price: 0.5, output_price: 1.5 },
        { id: 'missing-pricing-untrusted' },
      ],
    });
    expect(requestyIds).toEqual(['free-pricing-obj', 'free-input-output-price']);

    const modelScopeIds = extractLiveModelScopeIds({
      data: [
        { id: 'deepseek-ai/DeepSeek-V4.1-Flash-1214' },
        { id: 'moonshotai/Kimi-K3.1-Pro' },
      ],
    });
    expect(modelScopeIds).toEqual([
      'deepseek-ai/DeepSeek-V4.1-Flash-1214',
      'moonshotai/Kimi-K3.1-Pro',
    ]);

    const openAiCompatIds = extractLiveOpenAiCompatFreeIds({
      data: [
        { id: 'deepseek/deepseek-v4.1-flash:free', pricing: { prompt: '0', completion: '0' } },
        { id: 'clod/gemma-4-31b-it' },
        { id: 'paid/model-x', pricing: { prompt: '0.001', completion: '0.002' } },
      ],
    });
    expect(openAiCompatIds).toEqual(['deepseek/deepseek-v4.1-flash:free', 'clod/gemma-4-31b-it']);

    // Full consolidated multi-provider sync into catalog:live:v2 (with non-fatal 401/500 on auth-gated /models feeds!)
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const nowMs = Date.parse('2026-12-21T20:30:00.000Z');

    const syncRes = await fetchLiveMultiProviderCatalogSync({
      env,
      nowMs,
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === REQUESTY_MODELS_API_URL) {
          return new Response(
            JSON.stringify({
              data: [
                { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', input_price: 0, output_price: 0 },
                { id: 'paid/premium-xl', input_price: 5, output_price: 15 },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === MODELSCOPE_MODELS_API_URL) {
          return new Response(
            JSON.stringify({
              data: [
                { id: 'deepseek-ai/DeepSeek-V4.1-Flash-1214' },
                { id: 'moonshotai/Kimi-K3.1-Pro' },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === VAAYA_MODELS_API_URL) {
          return new Response(
            JSON.stringify({ data: [{ id: 'deepseek/deepseek-v4.1-flash:free' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === CLOD_MODELS_API_URL) {
          return new Response(
            JSON.stringify({ data: [{ id: 'clod/gemma-4-31b-it' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === ORCAROUTER_MODELS_API_URL) {
          return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
        }
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    expect(syncRes.providers.requesty.source).toBe('live-fetch');
    expect(syncRes.providers.requesty.ids.has('nvidia/nemotron-3-ultra-550b-a55b:free')).toBe(true);
    expect(syncRes.providers.requesty.ids.has('paid/premium-xl')).toBe(false);

    expect(syncRes.providers.modelscope.source).toBe('live-fetch');
    expect(syncRes.providers.modelscope.ids.has('deepseek-ai/DeepSeek-V4.1-Flash-1214')).toBe(true);

    expect(syncRes.providers.vaaya.source).toBe('live-fetch');
    expect(syncRes.providers.vaaya.ids.has('deepseek/deepseek-v4.1-flash:free')).toBe(true);

    expect(syncRes.providers.clod.source).toBe('live-fetch');
    expect(syncRes.providers.clod.ids.has('clod/gemma-4-31b-it')).toBe(true);

    // Best-effort non-fatal fallback when a provider's /models requires auth (HTTP 401)
    expect(syncRes.providers.orcarouter.source).toBe('fallback-catalog');

    // Verify persisted inside consolidated catalog:live:v2 KV key (1 write!)
    expect(kv.putCount).toBe(1);
    const stored = await kv.get<ConsolidatedCatalogCacheV2>(KV_CATALOG_LIVE_KEY, 'json');
    expect(stored?.providers.vaaya?.ids).toContain('deepseek/deepseek-v4.1-flash:free');
    expect(stored?.providers.clod?.ids).toContain('clod/gemma-4-31b-it');
    expect(ALL_MODELS.length).toBe(54);
  });

  it('excludes amd-token-factory from fail-closed :zdr routing (returns HTTP 422 with zero upstream calls)', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const { ns: quotaNs } = createSqliteQuotaNamespace();
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-amd-zdr');
    const rawKey = 'wsl_live_' + 'amd_zdr_block_test';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_amd_zdr', userId: 'user_amd_zdr' });

    let upstreamCalls = 0;
    const app = createGatewayApp({
      resolveUserCredentials: async () => [
        {
          provider: 'amd-token-factory',
          keyLabel: 'primary',
          apiKey: 'rc-amd-' + 'test-key-0001',
          quotaSource: 'byok',
        },
      ],
      fetchImpl: async () => {
        upstreamCalls++;
        return new Response('should not be called', { status: 500 });
      },
    });

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      QUOTA_DO: quotaNs,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.ZDR_ONLY]: 'true',
        },
        body: JSON.stringify({
          model: 'tencent/hy4-flash:zdr',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      },
      env,
    );

    expect(res.status).toBe(422);
    expect(upstreamCalls).toBe(0);
  });
});
