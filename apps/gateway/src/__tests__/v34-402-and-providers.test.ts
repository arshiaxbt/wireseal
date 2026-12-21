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
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DurableObjectNamespaceLike, DurableObjectStubLike } from '../env.js';
import { createGatewayApp } from '../index.js';
import { inferProviderFromKeyPrefix, resetAuthCachesForTests } from '../lib/auth.js';
import {
  extractLiveModelScopeIds,
  extractLiveRequestyFreeIds,
  extractPollinationsWatchlist,
  fetchLiveMultiProviderCatalogSync,
  KV_CATALOG_LIVE_KEY,
  MODELSCOPE_MODELS_API_URL,
  POLLINATIONS_MODELS_API_URL,
  REQUESTY_MODELS_API_URL,
  resetCatalogSyncCacheForTests,
  type ConsolidatedCatalogCacheV2,
} from '../lib/catalog-sync.js';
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

describe('Wireseal V3.4 — HTTP 402 Failover, 15m Cooldowns, 5 New Zero-Card Adapters & Expanded Catalog Sync', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetModelStatusCacheForTests();
    resetSigningKeyCacheForTests();
    resetStatusRouteCacheForTests();
    resetUserCombosCacheForTests();
  });

  it('1. Pollinations HTTP 402 on moonshotai/kimi-k3.1-pro fails over to nvidia-nim (200), emits X-Wireseal-Failover-Reason & records 900s DO cooldown + signed receipt', async () => {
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
          provider: 'pollinations-byop',
          keyLabel: 'primary',
          apiKey: 'sk_pollinations_empty_pollen',
          quotaSource: 'oauth-pollinations',
        },
        {
          provider: 'nvidia-nim',
          keyLabel: 'primary',
          apiKey: 'nvapi-nim-backup-key',
          quotaSource: 'byok',
        },
      ],
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        upstreamUrls.push(url);
        if (url.startsWith('https://gen.pollinations.ai/')) {
          return new Response(
            JSON.stringify({
              error: { message: 'Insufficient pollen balance', code: 'insufficient_balance' },
            }),
            { status: 402, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.startsWith('https://integrate.api.nvidia.com/')) {
          return makeChatCompletionResponse('moonshotai/kimi-k3.1-pro', 'Served cleanly via NIM', 'nim_402_ok');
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
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(res.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(res.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe(
      BALANCE_EXHAUSTED_COOLDOWN_REASON,
    );
    expect(res.headers.get(WIRESEAL_HEADERS.ATTEMPTED_PROVIDERS)).toBe(
      'pollinations-byop,nvidia-nim',
    );
    expect(upstreamUrls).toEqual([
      'https://gen.pollinations.ai/v1/chat/completions',
      'https://integrate.api.nvidia.com/v1/chat/completions',
    ]);

    // Verify 900s DO cooldown was recorded for pollinations-byop
    const cooldowns = await getActiveProviderCooldowns(env, {
      userId: 'user_v34_kimi',
      nowMs,
    });
    expect(cooldowns).toHaveLength(1);
    expect(cooldowns[0]).toMatchObject({
      provider: 'pollinations-byop',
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

    // Verify subsequent request skips cooled Pollinations immediately and goes straight to NIM
    upstreamUrls.length = 0;
    const secondRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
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
    expect(upstreamUrls).toEqual(['https://integrate.api.nvidia.com/v1/chat/completions']);
  });

  it('2. Pollinations HTTP 402 cascades across :fallback, wireseal/flagship, wireseal/combo/endless-flagship, /v1/messages, /v1/responses & MCP without 4s micro-queue', async () => {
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

    const makeApp = () =>
      createGatewayApp({
        now: () => nowMs,
        sleepImpl: async () => {
          sleepCalls++;
        },
        resolveUserCombos: async () => [comboPreset],
        resolveUserCredentials: async () => [
          {
            provider: 'pollinations-byop',
            keyLabel: 'primary',
            apiKey: 'sk_pollinations_depleted',
            quotaSource: 'oauth-pollinations',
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
          if (url.startsWith('https://gen.pollinations.ai/')) {
            return new Response(
              JSON.stringify({ error: { message: 'Quest pollen exhausted' } }),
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

    // (a) openai/gpt-6.2-astra:fallback -> Pollinations 402 -> cascades to connected OpenRouter frontier model
    const { executionCtx: ctxA, flushWaitUntil: flushA } = createMockExecutionContext();
    const fallbackRes = await app.fetch(
      new Request('http://api.wireseal.dev/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: JSON.stringify({
          model: 'openai/gpt-6.2-astra:fallback',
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
    expect(servedFallbackModel).not.toBe('openai/gpt-6.2-astra');

    const fbReceiptId = fallbackRes.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    const fbReceipt = (await (
      await app.request(`http://api.wireseal.dev/v1/receipts/${fbReceiptId}`, {}, env)
    ).json()) as WiresealReceipt;
    expect(await verifyReceipt(fbReceipt, pubKey)).toBe(true);
    expect(fbReceipt.modelServed).toBe(servedFallbackModel);
    expect(fbReceipt.failoverReason).toBe(BALANCE_EXHAUSTED_COOLDOWN_REASON);

    // Clear cooldown before testing wireseal/flagship
    await clearProviderCooldown(env, { userId: 'user_v34_cascade', provider: 'pollinations-byop' });

    // (b) wireseal/flagship -> Pollinations 402 on top flagship -> cascades to OpenRouter flagship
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
    expect(flagshipRes.status).toBe(200);
    expect(Number(flagshipRes.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT))).toBeGreaterThanOrEqual(1);
    expect(flagshipRes.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe(
      BALANCE_EXHAUSTED_COOLDOWN_REASON,
    );
    expect(flagshipRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('openrouter');

    // Clear cooldown before testing wireseal/combo/endless-flagship on /v1/responses
    await clearProviderCooldown(env, { userId: 'user_v34_cascade', provider: 'pollinations-byop' });

    // (c) wireseal/combo/endless-flagship via /v1/responses -> Step 1 (gpt-6.2-astra) 402 -> cascades to OpenRouter step!
    const { executionCtx: ctxC, flushWaitUntil: flushC } = createMockExecutionContext();
    const comboRes = await app.fetch(
      new Request('http://api.wireseal.dev/v1/responses', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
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
    await clearProviderCooldown(env, { userId: 'user_v34_cascade', provider: 'pollinations-byop' });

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
      provider: 'pollinations-byop',
      keyLabel: 'primary',
      durationSeconds: BALANCE_EXHAUSTED_COOLDOWN_SECONDS,
      reason: BALANCE_EXHAUSTED_COOLDOWN_REASON,
      nowMs,
    });
    expect(setRes.remainingSeconds).toBe(900);
    expect(await getActiveProviderCooldowns(env, { userId: 'user_v34_clear', nowMs })).toHaveLength(1);

    let pollinationsHits = 0;
    const app = createGatewayApp({
      now: () => nowMs,
      resolveUserCredentials: async () => [
        {
          provider: 'pollinations-byop',
          keyLabel: 'primary',
          apiKey: 'sk_pollinations_refreshed',
          quotaSource: 'oauth-pollinations',
        },
      ],
      fetchImpl: async () => {
        pollinationsHits++;
        return makeChatCompletionResponse('openai/gpt-6.2-astra', 'Refreshed key works!');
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
          provider: 'pollinations-byop',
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
          provider: 'pollinations-byop',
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
          provider: 'pollinations-byop',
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

    // Subsequent inference immediately uses the refreshed Pollinations key!
    const okRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'openai/gpt-6.2-astra',
          messages: [{ role: 'user', content: 'After clear' }],
        }),
      },
      env,
    );
    expect(okRes.status).toBe(200);
    expect(pollinationsHits).toBe(1);

    // Also test internal secret clearing all labels for a provider
    await setProviderCooldown(env, {
      userId: 'user_v34_clear',
      provider: 'pollinations-byop',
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
          provider: 'pollinations-byop',
        }),
      },
      env,
    );
    expect(clearByInternalRes.status).toBe(200);
    expect(await getActiveProviderCooldowns(env, { userId: 'user_v34_clear', nowMs })).toHaveLength(0);
  });

  it('4. Routes all 5 new zero-card adapters (cloudflare-workers-ai + SSRF guard, requesty, z-ai + 1302/1305 -> 429 failover, cohere, modelscope)', async () => {
    const kv = new MockKVNamespace();
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v34-adapters');
    const rawKey = 'wsl_live_v34_adapters';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v34_4', userId: 'user_v34_adapters' });

    const validCfAccount = '0123456789abcdef0123456789abcdef';
    const validCfToken = 'cf_user_byok_token_987654321';
    const validZaiKey = `${validCfAccount}.ZaiSecretToken123456`;

    // Verify inferProviderFromKeyPrefix delegates to shared detectProviderFromKeyPrefix
    expect(inferProviderFromKeyPrefix(`${validCfAccount}:${validCfToken}`)).toBe(
      'cloudflare-workers-ai',
    );
    expect(inferProviderFromKeyPrefix('rqsty-free-user-key-123')).toBe('requesty');
    expect(inferProviderFromKeyPrefix('ms-modelscope-key-123')).toBe('modelscope');
    expect(inferProviderFromKeyPrefix(validZaiKey)).toBe('z-ai');

    const seenCalls: Array<{
      readonly url: string;
      readonly auth: string | null;
      readonly model: string;
      readonly logprobs: unknown;
    }> = [];
    let zaiCallNum = 0;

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

        // Z.ai concurrency error codes 1302 (HTTP 429/400) and 1305 (HTTP 200 JSON error)
        if (url === 'https://api.z.ai/api/paas/v4/chat/completions') {
          zaiCallNum++;
          if (zaiCallNum === 1) {
            return new Response(
              JSON.stringify({
                error: { code: '1302', message: 'High concurrency usage on this account' },
              }),
              { status: 400, headers: { 'Content-Type': 'application/json' } },
            );
          }
          if (zaiCallNum === 2) {
            return new Response(
              JSON.stringify({
                error: { code: 1305, message: 'Temporary concurrency limit' },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
        }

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
          model: 'openai/gpt-oss-120b',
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
      model: '@cf/openai/gpt-oss-120b',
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
          model: 'openai/gpt-oss-120b',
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

    // (d) Cohere -> https://api.cohere.com/compatibility/v1/chat/completions
    const cohereRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'cohere',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'cohere-trial-user-key-99',
        },
        body: JSON.stringify({
          model: 'cohere/command-a',
          messages: [{ role: 'user', content: 'hi cohere' }],
        }),
      },
      env,
    );
    expect(cohereRes.status).toBe(200);
    expect(cohereRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cohere');
    expect(seenCalls[2]).toEqual({
      url: 'https://api.cohere.com/compatibility/v1/chat/completions',
      auth: 'Bearer cohere-trial-user-key-99',
      model: 'command-a-03-2025',
      logprobs: undefined,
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
    expect(seenCalls[3]).toEqual({
      url: 'https://api-inference.modelscope.cn/v1/chat/completions',
      auth: 'Bearer ms-user-token-xyz123',
      model: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
      logprobs: true,
    });

    // (f) Z.ai concurrency error codes 1302 (non-2xx) and 1305 (200 JSON) mapped cleanly to 429 failover -> cloudflare-workers-ai!
    const zaiFailoverApp = createGatewayApp({
      resolveUserCredentials: async () => [
        {
          provider: 'z-ai',
          keyLabel: 'primary',
          apiKey: validZaiKey,
          quotaSource: 'byok',
        },
        {
          provider: 'cloudflare-workers-ai',
          keyLabel: 'primary',
          apiKey: `${validCfAccount}:${validCfToken}`,
          quotaSource: 'byok',
        },
      ],
      fetchImpl: async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const body = JSON.parse(String(init?.body)) as { model: string };
        if (url === 'https://api.z.ai/api/paas/v4/chat/completions') {
          zaiCallNum++;
          if (zaiCallNum === 1) {
            return new Response(
              JSON.stringify({ error: { code: '1302', message: 'Concurrency limit 1302' } }),
              { status: 400, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({ error: { code: 1305, message: 'Concurrency limit 1305' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return makeChatCompletionResponse(body.model, 'CF fallback after Z.ai concurrency');
      },
    });

    // Call 1: Z.ai returns HTTP 400 with code "1302" -> mapped to 429 -> fails over to cloudflare-workers-ai!
    const { executionCtx: ctxZ1, flushWaitUntil: flushZ1 } = createMockExecutionContext();
    const zaiRes1 = await zaiFailoverApp.fetch(
      new Request('http://api.wireseal.dev/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'z-ai/glm-4.7-flash',
          messages: [{ role: 'user', content: 'test 1302' }],
        }),
      }),
      env,
      ctxZ1,
    );
    await flushZ1();
    expect(zaiRes1.status).toBe(200);
    expect(zaiRes1.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(zaiRes1.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(zaiRes1.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe('upstream_429_rate_limited');

    // Clear z-ai cooldown and verify HTTP 200 JSON with code 1305 ALSO maps to 429 failover!
    await clearProviderCooldown(env, { userId: 'user_v34_adapters', provider: 'z-ai' });
    const { executionCtx: ctxZ2, flushWaitUntil: flushZ2 } = createMockExecutionContext();
    const zaiRes2 = await zaiFailoverApp.fetch(
      new Request('http://api.wireseal.dev/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'z-ai/glm-4.7-flash',
          messages: [{ role: 'user', content: 'test 1305' }],
        }),
      }),
      env,
      ctxZ2,
    );
    await flushZ2();
    expect(zaiRes2.status).toBe(200);
    expect(zaiRes2.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(zaiRes2.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(zaiRes2.headers.get(WIRESEAL_HEADERS.FAILOVER_REASON)).toBe('upstream_429_rate_limited');
  });

  it('5. catalog-sync.ts enforces Requesty $0/$0 filter, ModelScope live IDs, and Pollinations watchlist paid_only tracking in catalog:live:v2', async () => {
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

    const watchPaid = extractPollinationsWatchlist([
      { id: 'openai/gpt-6.2-astra', community: false, paid_only: false, output_modalities: ['text'] },
      { id: 'openai/gpt-6.3-astra', community: false, paid_only: true, output_modalities: ['text'] },
      { id: 'deepseek/deepseek-v4.1-flash-1214', community: false, paid_only: true, output_modalities: ['text'] },
    ]);
    expect(watchPaid).toEqual({
      'deepseek/deepseek-v4.1-flash-1214': { live: true, paidOnly: true },
      'openai/gpt-6.3-astra': { live: true, paidOnly: true },
    });

    const watchFlipped = extractPollinationsWatchlist([
      { id: 'openai/gpt-6.3-astra', community: false, paid_only: false, output_modalities: ['text'] },
    ]);
    expect(watchFlipped).toEqual({
      'deepseek/deepseek-v4.1-flash-1214': { live: false, paidOnly: false },
      'openai/gpt-6.3-astra': { live: true, paidOnly: false },
    });

    // Full consolidated multi-provider sync into catalog:live:v2
    const kv = new MockKVNamespace();
    const env = createBaseTestEnv({ GATEWAY_KV: kv });
    const nowMs = Date.parse('2026-12-21T20:30:00.000Z');

    const syncRes = await fetchLiveMultiProviderCatalogSync({
      env,
      nowMs,
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === POLLINATIONS_MODELS_API_URL) {
          return new Response(
            JSON.stringify([
              { id: 'openai/gpt-6.2-astra', community: false, paid_only: false, output_modalities: ['text'] },
              { id: 'openai/gpt-6.3-astra', community: false, paid_only: true, output_modalities: ['text'] },
              { id: 'deepseek/deepseek-v4.1-flash-1214', community: false, paid_only: false, output_modalities: ['text'] },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === REQUESTY_MODELS_API_URL) {
          return new Response(
            JSON.stringify({
              data: [
                { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', input_price: 0, output_price: 0 },
                { id: 'openai/gpt-6-paid', input_price: 5, output_price: 15 },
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
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    expect(syncRes.providers.requesty.source).toBe('live-fetch');
    expect(syncRes.providers.requesty.ids.has('nvidia/nemotron-3-ultra-550b-a55b:free')).toBe(true);
    expect(syncRes.providers.requesty.ids.has('openai/gpt-6-paid')).toBe(false);

    expect(syncRes.providers.modelscope.source).toBe('live-fetch');
    expect(syncRes.providers.modelscope.ids.has('deepseek-ai/DeepSeek-V4.1-Flash-1214')).toBe(true);

    expect(syncRes.pollinationsWatch).toEqual({
      'deepseek/deepseek-v4.1-flash-1214': { live: true, paidOnly: false },
      'openai/gpt-6.3-astra': { live: true, paidOnly: true },
    });

    // Verify persisted inside consolidated catalog:live:v2 KV key (1 write!)
    expect(kv.putCount).toBe(1);
    const stored = await kv.get<ConsolidatedCatalogCacheV2>(KV_CATALOG_LIVE_KEY, 'json');
    expect(stored?.pollinationsWatch).toEqual({
      'deepseek/deepseek-v4.1-flash-1214': { live: true, paidOnly: false },
      'openai/gpt-6.3-astra': { live: true, paidOnly: true },
    });
    expect(ALL_MODELS.length).toBe(33);
  });
});
