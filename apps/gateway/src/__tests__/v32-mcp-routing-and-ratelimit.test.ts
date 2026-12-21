import { D1ReceiptStore } from '@wireseal/db';
import {
  buildTileBytes,
  bytesToBase64,
  bytesToHex,
  canonicalReceiptPayload,
  computeMerkleRoot,
  hashLeaf,
  signCheckpoint,
  tilePathFor,
  WIRESEAL_HEADERS,
  type UserRoutingPreset,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DurableObjectNamespaceLike } from '../env.js';
import { createGatewayApp } from '../index.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import { resetUserCombosCacheForTests } from '../lib/combos.js';
import { classifyPromptComplexity } from '../lib/complexity-classifier.js';
import {
  QuotaCoordinatorDO,
  resetFallbackQuotaLimiterForTests,
  setProviderCooldown,
} from '../lib/quota-do.js';
import {
  parseDurationOrTimestampSeconds,
  parseRateLimitHeaders,
} from '../lib/rate-limit-headers.js';
import { resetModelStatusCacheForTests } from '../lib/router.js';
import { getSigningKeyMaterial, resetSigningKeyCacheForTests } from '../lib/signing.js';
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

function makeOpenAiCompletion(model: string, content: string, extraHeaders?: Record<string, string>) {
  return new Response(
    JSON.stringify({
      id: `chatcmpl_${Date.now()}`,
      object: 'chat.completion',
      created: 1766275200,
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        ...(extraHeaders ?? {}),
      },
    },
  );
}

describe('Wireseal V3.2 — A1 MCP, A2 Complexity Router, A3 Combos/Modifiers, A9 Rate-Limit Steering', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetModelStatusCacheForTests();
    resetStatusRouteCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetSigningKeyCacheForTests();
    resetUserCombosCacheForTests();
  });

  // =========================================================================
  // A2: Prompt-Aware Micro-Router (`wireseal/auto` v2 + `wireseal/auto-code`)
  // =========================================================================
  describe('A2: Prompt-Aware Micro-Router', () => {
    it('classifies trivial, standard, frontier, multimodal vision, and explicit thinking prompts deterministically', () => {
      const trivial = classifyPromptComplexity({
        messages: [{ role: 'user', content: 'Say hi in 3 words.' }],
      });
      expect(trivial.tier).toBe('trivial');
      expect(trivial.requiresVision).toBe(false);

      const standardCode = classifyPromptComplexity({
        messages: [{ role: 'user', content: 'Fix this bug:\n```ts\nconst x = 1 + "2";\n```' }],
      });
      expect(standardCode.tier).toBe('standard');
      expect(standardCode.reason).toBe('code_block_prompt');

      const standardVision = classifyPromptComplexity({
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'What is in this screenshot?' },
              { type: 'image_url', image_url: { url: 'https://example.com/screen.png' } },
            ],
          },
        ],
      });
      expect(standardVision.tier).toBe('standard');
      expect(standardVision.requiresVision).toBe(true);

      const frontierReasoning = classifyPromptComplexity({
        messages: [
          {
            role: 'user',
            content: 'Analyze this race condition and propose a safe architecture refactor.',
          },
        ],
      });
      expect(frontierReasoning.tier).toBe('frontier');
      expect(frontierReasoning.reason).toBe('reasoning_trigger_detected');

      const frontierDiff = classifyPromptComplexity({
        messages: [
          {
            role: 'user',
            content: 'diff --git a/src/router.ts b/src/router.ts\n--- a/src/router.ts\n+++ b/src/router.ts',
          },
        ],
      });
      expect(frontierDiff.tier).toBe('frontier');
      expect(frontierDiff.reason).toBe('git_diff_review');

      const frontierThinking = classifyPromptComplexity({
        messages: [{ role: 'user', content: 'Hi' }],
        thinkingBudgetTokens: 8192,
      });
      expect(frontierThinking.tier).toBe('frontier');
      expect(frontierThinking.reason).toBe('explicit_high_reasoning');

      const frontierTools = classifyPromptComplexity({
        messages: [{ role: 'user', content: 'Run tools' }],
        tools: [
          { type: 'function', function: { name: 'a' } },
          { type: 'function', function: { name: 'b' } },
          { type: 'function', function: { name: 'c' } },
          { type: 'function', function: { name: 'd' } },
        ],
      });
      expect(frontierTools.tier).toBe('frontier');
      expect(frontierTools.reason).toBe('agentic_multi_tool_loop');
    });

    it('routes wireseal/auto & wireseal/auto-code by tier across /v1/chat/completions, /v1/messages, and /v1/responses without EVER overriding pinned models', async () => {
      const kv = new MockKVNamespace();
      const d1 = new SqliteD1Database();
      const rawKey = 'wsl_live_v32_a2_key';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_a2' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        RECEIPTS_D1: d1,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      const app = createGatewayApp({
        resolveUserCredentials: async () => [
          { provider: 'openrouter', apiKey: 'sk-or-v1-a2-key', quotaSource: 'oauth-openrouter' },
          { provider: 'groq', apiKey: 'gsk_a2_groq_key', quotaSource: 'byok' },
          { provider: 'pollinations-byop', apiKey: 'sk_a2_poll_key', quotaSource: 'oauth-pollinations' },
        ],
        fetchImpl: async (_url, init) => {
          const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
          return makeOpenAiCompletion(body.model ?? 'unknown', 'ok');
        },
        now: () => Date.parse('2026-12-21T12:00:00.000Z'),
      });

      // 1. Trivial prompt on wireseal/auto -> fast high-headroom model + X-Wireseal-Route-Tier: trivial
      const ctx1 = createMockExecutionContext();
      const trivialRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'wireseal/auto',
            messages: [{ role: 'user', content: 'Hello!' }],
          }),
        },
        env,
        ctx1.executionCtx,
      );
      expect(trivialRes.status).toBe(200);
      expect(trivialRes.headers.get(WIRESEAL_HEADERS.ROUTE_TIER)).toBe('trivial');
      expect(trivialRes.headers.get(WIRESEAL_HEADERS.ROUTE_REASON)).toBe('short_simple_prompt');
      const trivialServed = trivialRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED);
      expect([
        'openai/gpt-oss-120b',
        'qwen/qwen4-35b-a3b',
        'google/gemma-4-31b-it:free',
        'google/gemini-3.8-flash',
      ]).toContain(trivialServed);
      await ctx1.flushWaitUntil();

      // Verify signed receipt persisted routeTier & routeReason!
      const trivialReceiptId = trivialRes.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
      const store = new D1ReceiptStore(d1);
      const savedTrivialReceipt = await store.getReceipt(trivialReceiptId);
      expect(savedTrivialReceipt?.routeTier).toBe('trivial');
      expect(savedTrivialReceipt?.routeReason).toBe('short_simple_prompt');

      // 2. Frontier prompt on wireseal/auto-code via /v1/messages (Anthropic thinking budget)
      const ctx2 = createMockExecutionContext();
      const frontierAnthropicRes = await app.request(
        'http://api.wireseal.dev/v1/messages',
        {
          method: 'POST',
          headers: { 'x-api-key': rawKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'wireseal/auto-code',
            max_tokens: 512,
            thinking: { type: 'enabled', budget_tokens: 8192 },
            messages: [{ role: 'user', content: 'Refactor the distributed lock.' }],
          }),
        },
        env,
        ctx2.executionCtx,
      );
      expect(frontierAnthropicRes.status).toBe(200);
      expect(frontierAnthropicRes.headers.get(WIRESEAL_HEADERS.ROUTE_TIER)).toBe('frontier');
      expect(frontierAnthropicRes.headers.get(WIRESEAL_HEADERS.ROUTE_REASON)).toBe(
        'explicit_high_reasoning',
      );
      expect([
        'openai/gpt-6.2-astra',
        'openai/gpt-6.2-sol',
        'nvidia/nemotron-3-ultra-550b-a55b:free',
        'z-ai/glm-5.3:free',
        'google/gemini-helium',
      ]).toContain(frontierAnthropicRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED));
      await ctx2.flushWaitUntil();

      // 3. Standard code prompt on wireseal/auto-code via /v1/responses
      const ctx3 = createMockExecutionContext();
      const responsesRes = await app.request(
        'http://api.wireseal.dev/v1/responses',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'wireseal/auto-code',
            input: 'Fix this TypeScript helper:\n```ts\nexport const sum = (a: number, b: number) => a - b;\n```',
          }),
        },
        env,
        ctx3.executionCtx,
      );
      expect(responsesRes.status).toBe(200);
      expect(responsesRes.headers.get(WIRESEAL_HEADERS.ROUTE_TIER)).toBe('standard');
      expect(responsesRes.headers.get(WIRESEAL_HEADERS.ROUTE_REASON)).toBe('code_block_prompt');
      await ctx3.flushWaitUntil();

      // 4. Pinned canonical model NEVER gets overridden by complexity classifier (Zero-Silent-Swap!)
      const pinnedRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'google/gemma-4-31b-it:free',
            messages: [
              {
                role: 'user',
                content: 'Prove formally that this architecture refactor eliminates the race condition.',
              },
            ],
          }),
        },
        env,
      );
      expect(pinnedRes.status).toBe(200);
      expect(pinnedRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('google/gemma-4-31b-it:free');
      expect(pinnedRes.headers.get(WIRESEAL_HEADERS.ROUTE_TIER)).toBeNull();
      expect(pinnedRes.headers.get(WIRESEAL_HEADERS.ROUTE_REASON)).toBeNull();
    });
  });

  // =========================================================================
  // A3: Slug Modifiers (`:zdr`, `:fast`, `:fallback`) & Custom Failover Combos
  // =========================================================================
  describe('A3: Slug Modifiers & Custom Failover Combos', () => {
    it('enforces :zdr fail-closed, :fast live latency sorting, :fallback sibling rotation, wireseal/combo/<slug>, and GET /v1/models combos', async () => {
      const kv = new MockKVNamespace();
      const d1 = new SqliteD1Database();
      const rawKey = 'wsl_live_v32_a3_key';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_a3' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

      // Seed live status with faster observed p50TtftMs on z-ai/glm-5.3:free vs prime-intellect/intellect-4:free
      const nowIso = '2026-12-21T12:00:00.000Z';
      kv.seed('models:status:latest', {
        updatedAt: nowIso,
        'prime-intellect/intellect-4:free': {
          modelId: 'prime-intellect/intellect-4:free',
          liveAvailable: true,
          verificationState: 'traffic-observed',
          trustScore: null,
          passive: {
            observedCalls24h: 12,
            successCount24h: 12,
            rateLimit429Count24h: 0,
            p50TtftMs: 1850,
            p50TokPerSec: 45,
            modelMatchPct: 100,
            toolSafetyPct: 100,
            silentSwapCount24h: 0,
            toolBlockCount24h: 0,
            lastObservedAt: nowIso,
          },
          quantization: null,
          latestReceiptId: null,
          latestReceiptAt: nowIso,
          activeProvider: 'openrouter',
          hourly24h: [
            {
              hourUtc: '2026-12-21T11:00:00Z',
              calls: 12,
              okCalls: 12,
              okRate: 1,
              p50TtftMs: 1850,
              p50TokPerSec: 45,
            },
          ],
        },
        'z-ai/glm-5.3:free': {
          modelId: 'z-ai/glm-5.3:free',
          liveAvailable: true,
          verificationState: 'traffic-observed',
          trustScore: null,
          passive: {
            observedCalls24h: 12,
            successCount24h: 12,
            rateLimit429Count24h: 0,
            p50TtftMs: 210,
            p50TokPerSec: 140,
            modelMatchPct: 100,
            toolSafetyPct: 100,
            silentSwapCount24h: 0,
            toolBlockCount24h: 0,
            lastObservedAt: nowIso,
          },
          quantization: null,
          latestReceiptId: null,
          latestReceiptAt: nowIso,
          activeProvider: 'openrouter',
          hourly24h: [],
        },
      });

      const userCombos: UserRoutingPreset[] = [
        {
          id: 'preset_1',
          slug: 'coding-stack',
          name: 'My Coding Stack',
          steps: [
            { modelId: 'prime-intellect/intellect-4:free', provider: 'openrouter' },
            { modelId: 'z-ai/glm-5.3:free', provider: 'openrouter' },
          ],
          zdrOnly: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: 'preset_2',
          slug: 'non-zdr-only',
          name: 'Google Only',
          steps: [{ modelId: 'google/gemini-3.8-flash', provider: 'google-ai-studio' }],
          zdrOnly: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ];

      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        RECEIPTS_D1: d1,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      let failFirstIntellectCall = false;
      const app = createGatewayApp({
        resolveUserCredentials: async () => [
          { provider: 'openrouter', apiKey: 'sk-or-v1-a3-key', quotaSource: 'oauth-openrouter' },
          { provider: 'google-ai-studio', apiKey: 'AIzaSyA3TestKey1234567890', quotaSource: 'byok' },
        ],
        resolveUserCombos: async () => userCombos,
        sleepImpl: async () => {},
        fetchImpl: async (_url, init) => {
          const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
          if (failFirstIntellectCall && body.model === 'prime-intellect/intellect-4:free') {
            failFirstIntellectCall = false;
            return new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
              status: 429,
              headers: { 'Content-Type': 'application/json', 'Retry-After': '45' },
            });
          }
          return makeOpenAiCompletion(body.model ?? 'unknown', 'combo ok');
        },
        now: () => Date.parse(nowIso),
      });

      // 1. `:zdr` modifier fails closed (422) on non-ZDR model google/gemini-3.8-flash
      const zdrFailRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'google/gemini-3.8-flash:zdr',
            messages: [{ role: 'user', content: 'hi' }],
          }),
        },
        env,
      );
      expect(zdrFailRes.status).toBe(422);
      const zdrErr = (await zdrFailRes.json()) as { error: { code: string } };
      expect(zdrErr.error.code).toBe('zdr_route_unavailable');

      // 2. `:fallback` modifier enables sibling fallback on pinned model when primary hits 429
      failFirstIntellectCall = true;
      const fbRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'prime-intellect/intellect-4:free:fallback',
            messages: [{ role: 'user', content: 'hi' }],
          }),
        },
        env,
      );
      expect(fbRes.status).toBe(200);
      expect(fbRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).not.toBe(
        'prime-intellect/intellect-4:free',
      );
      expect(fbRes.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');

      // Clear cooldowns before testing combo ordering
      resetFallbackQuotaLimiterForTests();

      // 3. `wireseal/combo/coding-stack` strictly follows step 1 -> step 2 on 429 & attaches comboSlug to signed receipt
      failFirstIntellectCall = true;
      const ctxCombo = createMockExecutionContext();
      const comboRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'wireseal/combo/coding-stack',
            messages: [{ role: 'user', content: 'Write code' }],
          }),
        },
        env,
        ctxCombo.executionCtx,
      );
      expect(comboRes.status).toBe(200);
      expect(comboRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('z-ai/glm-5.3:free');
      expect(comboRes.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('true');
      await ctxCombo.flushWaitUntil();

      const comboReceiptId = comboRes.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
      const savedComboReceipt = await new D1ReceiptStore(d1).getReceipt(comboReceiptId);
      expect(savedComboReceipt?.comboSlug).toBe('coding-stack');

      // 4. `:fast` modifier on combo sorts by live observed p50TtftMs (210ms glm-5.3 beats 1850ms intellect-4!)
      resetFallbackQuotaLimiterForTests();
      const fastComboRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'wireseal/combo/coding-stack:fast',
            messages: [{ role: 'user', content: 'Fast test' }],
          }),
        },
        env,
      );
      expect(fastComboRes.status).toBe(200);
      expect(fastComboRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('z-ai/glm-5.3:free');

      // 5. Unknown combo returns crisp 404 combo_not_found
      const missingComboRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'wireseal/combo/does-not-exist',
            messages: [{ role: 'user', content: 'hello' }],
          }),
        },
        env,
      );
      expect(missingComboRes.status).toBe(404);
      const missingErr = (await missingComboRes.json()) as { error: { code: string } };
      expect(missingErr.error.code).toBe('combo_not_found');

      // 6. GET /v1/models appends authenticated user's combos and respects ?zdr=true & ?connected_only=true
      const modelsAllRes = await app.request(
        'http://api.wireseal.dev/v1/models?connected_only=true',
        { headers: { Authorization: `Bearer ${rawKey}` } },
        env,
      );
      expect(modelsAllRes.status).toBe(200);
      const modelsAll = (await modelsAllRes.json()) as { data: Array<{ id: string }> };
      expect(modelsAll.data.some((m) => m.id === 'wireseal/combo/coding-stack')).toBe(true);
      expect(modelsAll.data.some((m) => m.id === 'wireseal/combo/non-zdr-only')).toBe(true);

      const modelsZdrRes = await app.request(
        'http://api.wireseal.dev/v1/models?zdr=true&connected_only=true',
        { headers: { Authorization: `Bearer ${rawKey}` } },
        env,
      );
      expect(modelsZdrRes.status).toBe(200);
      const modelsZdr = (await modelsZdrRes.json()) as { data: Array<{ id: string }> };
      expect(modelsZdr.data.some((m) => m.id === 'wireseal/combo/coding-stack')).toBe(true);
      expect(modelsZdr.data.some((m) => m.id === 'wireseal/combo/non-zdr-only')).toBe(false);

      // 7. B3: GET /v1/status exposes hourly24h cleanly
      const statusRes = await app.request('http://api.wireseal.dev/v1/status', {}, env);
      expect(statusRes.status).toBe(200);
      const statusJson = (await statusRes.json()) as {
        models: Record<string, { hourly24h?: unknown[] }>;
      };
      expect(statusJson.models['prime-intellect/intellect-4:free']?.hourly24h).toHaveLength(1);
    });
  });

  // =========================================================================
  // A9: Proactive Rate-Limit Header Steering & Smart Micro-Queuing (<=4s)
  // =========================================================================
  describe('A9: Proactive Rate-Limit Header Steering & Smart Micro-Queue (<=4s)', () => {
    it('parses integer, float, Go duration strings, and Unix epoch timestamps accurately', () => {
      const nowMs = Date.parse('2026-12-21T12:00:00.000Z');
      expect(parseDurationOrTimestampSeconds('15', nowMs)).toBe(15);
      expect(parseDurationOrTimestampSeconds('1.5', nowMs)).toBe(1.5);
      expect(parseDurationOrTimestampSeconds('2s', nowMs)).toBe(2);
      expect(parseDurationOrTimestampSeconds('1m30s', nowMs)).toBe(90);
      expect(parseDurationOrTimestampSeconds('450ms', nowMs)).toBeCloseTo(0.45, 5);
      expect(parseDurationOrTimestampSeconds(String(Math.floor(nowMs / 1000) + 12), nowMs)).toBeCloseTo(
        12,
        1,
      );

      const hints = parseRateLimitHeaders(
        new Headers({
          'x-ratelimit-remaining-requests': '0',
          'x-ratelimit-remaining-tokens': '5000',
          'x-ratelimit-reset-requests': '12s',
        }),
        nowMs,
      );
      expect(hints.remainingRequests).toBe(0);
      expect(hints.shouldProactivelyCooldown).toBe(true);
      expect(hints.proactiveCooldownSeconds).toBe(12);

      const lowTokensHints = parseRateLimitHeaders(
        new Headers({
          'x-ratelimit-remaining-requests': '5',
          'x-ratelimit-remaining-tokens': '128',
          'x-ratelimit-reset-tokens': '2s',
        }),
        nowMs,
      );
      expect(lowTokensHints.shouldProactivelyCooldown).toBe(true);
      // Clamped to 5..90s!
      expect(lowTokensHints.proactiveCooldownSeconds).toBe(5);
    });

    it('triggers proactive DO cooldown on remainingRequests===0 and performs 1-shot <=4s micro-queue retry emitting X-Wireseal-Queued-Ms', async () => {
      const { state } = createSqliteDoState();
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v32_a9_key';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_a9' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

      let coordinator!: QuotaCoordinatorDO;
      const quotaNamespace: DurableObjectNamespaceLike = {
        idFromName: (name) => name,
        get: () => coordinator,
      };
      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        QUOTA_DO: quotaNamespace,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });
      coordinator = new QuotaCoordinatorDO(state, env);

      const nowMs = Date.parse('2026-12-21T12:00:00.000Z');
      const recordedSleeps: number[] = [];
      let callCount = 0;

      const app = createGatewayApp({
        resolveUserCredentials: async () => [
          {
            provider: 'groq',
            apiKey: 'gsk_a9_key',
            quotaSource: 'byok',
            keyLabel: 'primary',
          },
        ],
        sleepImpl: async (ms) => {
          recordedSleeps.push(ms);
        },
        fetchImpl: async () => {
          callCount++;
          // Call 1: succeeds but reports remaining-requests: 0, reset: 12s -> proactive cooldown!
          if (callCount === 1) {
            return makeOpenAiCompletion('openai/gpt-oss-120b', 'proactive ok', {
              'x-ratelimit-remaining-requests': '0',
              'x-ratelimit-reset-requests': '12s',
            });
          }
          // Call 2: hits 429 with Retry-After: 2 -> micro-queue retries once!
          if (callCount === 2) {
            return new Response(JSON.stringify({ error: { message: 'short burst limit' } }), {
              status: 429,
              headers: { 'Content-Type': 'application/json', 'Retry-After': '2' },
            });
          }
          return makeOpenAiCompletion('openai/gpt-oss-120b', 'micro-queue succeeded');
        },
        now: () => nowMs,
      });

      // 1. Trigger proactive cooldown on 200 OK
      const ctx1 = createMockExecutionContext();
      const res1 = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'openai/gpt-oss-120b',
            messages: [{ role: 'user', content: 'first' }],
          }),
        },
        env,
        ctx1.executionCtx,
      );
      expect(res1.status).toBe(200);
      await ctx1.flushWaitUntil();

      // Verify B6 telemetry endpoint returns fresh activeCooldown with reason proactive_ratelimit_exhausted!
      const telRes = await app.request(
        'http://api.wireseal.dev/v1/account/telemetry',
        { headers: { Authorization: `Bearer ${rawKey}` } },
        env,
      );
      expect(telRes.status).toBe(200);
      const telJson = (await telRes.json()) as {
        activeCooldowns: Array<{ provider: string; reason: string; remainingSeconds: number }>;
      };
      expect(telJson.activeCooldowns).toHaveLength(1);
      expect(telJson.activeCooldowns[0]?.provider).toBe('groq');
      expect(telJson.activeCooldowns[0]?.reason).toBe('proactive_ratelimit_exhausted');
      expect(telJson.activeCooldowns[0]?.remainingSeconds).toBe(12);

      // 2. Clear cooldown and test pinned 429 with Retry-After: 2s -> bounded micro-queue wait & retry!
      await setProviderCooldown(env, {
        userId: 'user_a9',
        provider: 'groq',
        keyLabel: 'primary',
        durationSeconds: 5,
        reason: 'proactive_ratelimit_exhausted',
        nowMs: nowMs - 60_000, // expired immediately
      });

      const ctx2 = createMockExecutionContext();
      const res2 = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'openai/gpt-oss-120b',
            messages: [{ role: 'user', content: 'second' }],
          }),
        },
        env,
        ctx2.executionCtx,
      );
      expect(res2.status).toBe(200);
      expect(recordedSleeps).toHaveLength(1);
      expect(recordedSleeps[0]).toBeGreaterThanOrEqual(2000);
      expect(recordedSleeps[0]).toBeLessThanOrEqual(4000);
      expect(res2.headers.get(WIRESEAL_HEADERS.QUEUED_MS)).toBe(String(recordedSleeps[0]));
      expect(res2.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('0');
      await ctx2.flushWaitUntil();

      // 3. Pre-existing DO cooldown with remainingSeconds <= 4 -> pre-queue wait & succeed!
      const appAtT10 = createGatewayApp({
        resolveUserCredentials: async () => [
          {
            provider: 'groq',
            apiKey: 'gsk_a9_key',
            quotaSource: 'byok',
            keyLabel: 'primary',
          },
        ],
        sleepImpl: async (ms) => {
          recordedSleeps.push(ms);
        },
        fetchImpl: async () => makeOpenAiCompletion('openai/gpt-oss-120b', 'pre-queued ok'),
        now: () => nowMs + 9_000, // 3s left on a 12s cooldown!
      });

      await setProviderCooldown(env, {
        userId: 'user_a9',
        provider: 'groq',
        keyLabel: 'primary',
        durationSeconds: 12,
        reason: 'proactive_ratelimit_exhausted',
        nowMs,
      });

      const res3 = await appAtT10.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'openai/gpt-oss-120b',
            messages: [{ role: 'user', content: 'third' }],
          }),
        },
        env,
      );
      expect(res3.status).toBe(200);
      expect(recordedSleeps).toHaveLength(2);
      expect(recordedSleeps[1]).toBeGreaterThanOrEqual(3000);
      expect(recordedSleeps[1]).toBeLessThanOrEqual(4000);
      expect(res3.headers.get(WIRESEAL_HEADERS.QUEUED_MS)).toBe(String(recordedSleeps[1]));
    });
  });

  // =========================================================================
  // A1: Wireseal MCP Server (`GET /mcp` + `POST /mcp`)
  // =========================================================================
  describe('A1: Wireseal MCP Server (POST /mcp)', () => {
    it('supports initialize, tools/list, all 4 tools, fail-closed auth on private tools, C2SP receipt verification, and zero operator spend', async () => {
      const { state } = createSqliteDoState();
      const kv = new MockKVNamespace();
      const d1 = new SqliteD1Database();
      const rawKey = 'wsl_live_v32_mcp_key';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_mcp' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

      let coordinator!: QuotaCoordinatorDO;
      const quotaNamespace: DurableObjectNamespaceLike = {
        idFromName: (name) => name,
        get: () => coordinator,
      };

      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        RECEIPTS_D1: d1,
        QUOTA_DO: quotaNamespace,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });
      coordinator = new QuotaCoordinatorDO(state, env);

      const nowMs = Date.parse('2026-12-21T12:00:00.000Z');
      let capturedUpstreamAuth = '';

      const app = createGatewayApp({
        resolveUserCredentials: async () => [
          {
            provider: 'openrouter',
            apiKey: 'sk-or-v1-mcp-user-vault-key',
            quotaSource: 'oauth-openrouter',
            keyLabel: 'primary',
          },
          {
            provider: 'pollinations-byop',
            apiKey: 'sk_poll_expiring_soon',
            quotaSource: 'oauth-pollinations',
            keyLabel: 'primary',
            expiresAt: new Date(nowMs + 3 * 24 * 60 * 60 * 1000).toISOString(),
          },
        ],
        resolveUserCombos: async () => [
          {
            id: 'preset_mcp',
            slug: 'mcp-combo',
            name: 'MCP Combo',
            steps: [{ modelId: 'z-ai/glm-5.3:free' }],
            zdrOnly: true,
            createdAt: new Date(nowMs).toISOString(),
            updatedAt: new Date(nowMs).toISOString(),
          },
        ],
        fetchImpl: async (_url, init) => {
          const headers = new Headers(init?.headers);
          capturedUpstreamAuth = headers.get('authorization') ?? '';
          const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
          return makeOpenAiCompletion(body.model ?? 'z-ai/glm-5.3:free', 'Refactored cleanly!');
        },
        now: () => nowMs,
      });

      // 1. GET /mcp discovery
      const getRes = await app.request('http://api.wireseal.dev/mcp', {}, env);
      expect(getRes.status).toBe(200);
      const getJson = (await getRes.json()) as { protocolVersion: string; tools: unknown[] };
      expect(getJson.protocolVersion).toBe('2025-03-26');
      expect(getJson.tools).toHaveLength(4);

      // 2. initialize + notifications/initialized + ping + tools/list
      const initRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
        },
        env,
      );
      expect(initRes.status).toBe(200);
      const initJson = (await initRes.json()) as {
        result: { protocolVersion: string; serverInfo: { version: string } };
      };
      expect(initJson.result.protocolVersion).toBe('2025-03-26');
      expect(initJson.result.serverInfo.version).toBe('3.2.0');

      const notifRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        },
        env,
      );
      expect(notifRes.status).toBe(202);

      const listToolsRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
        },
        env,
      );
      const listToolsJson = (await listToolsRes.json()) as {
        result: { tools: Array<{ name: string }> };
      };
      expect(listToolsJson.result.tools.map((t) => t.name)).toEqual([
        'wireseal_list_live_models',
        'wireseal_verify_receipt',
        'wireseal_check_pool_health',
        'wireseal_delegate_subtask',
      ]);

      // 3. Public tool: wireseal_list_live_models
      const modelsToolRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: {
              name: 'wireseal_list_live_models',
              arguments: { category: 'coding', zdr_only: true },
            },
          }),
        },
        env,
      );
      expect(modelsToolRes.status).toBe(200);
      const modelsToolJson = (await modelsToolRes.json()) as {
        result: { content: Array<{ text: string }> };
      };
      const modelsPayload = JSON.parse(modelsToolJson.result.content[0]!.text) as {
        models: Array<{ id: string; zdr: boolean }>;
        aliases: Array<{ id: string }>;
      };
      expect(modelsPayload.models.length).toBeGreaterThan(0);
      expect(modelsPayload.models.every((m) => m.zdr)).toBe(true);
      expect(modelsPayload.aliases.some((a) => a.id === 'wireseal/auto-code')).toBe(true);

      // 4. Fail-closed 401 on private tools without Authorization: Bearer wsl_live_...
      const unauthHealthRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 4,
            method: 'tools/call',
            params: { name: 'wireseal_check_pool_health', arguments: {} },
          }),
        },
        env,
      );
      expect(unauthHealthRes.status).toBe(401);
      const unauthHealthJson = (await unauthHealthRes.json()) as { error: { code: number } };
      expect(unauthHealthJson.error.code).toBe(-32001);

      const unauthDelegateRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 5,
            method: 'tools/call',
            params: { name: 'wireseal_delegate_subtask', arguments: { prompt: 'hello' } },
          }),
        },
        env,
      );
      expect(unauthDelegateRes.status).toBe(401);

      // 5. Authenticated wireseal_delegate_subtask executes via user's own vault & persists signed receipt
      const ctxDelegate = createMockExecutionContext();
      const delegateRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 6,
            method: 'tools/call',
            params: {
              name: 'wireseal_delegate_subtask',
              arguments: {
                prompt: 'Fix this bug:\n```ts\nconst x = 1;\n```',
                zdr_only: true,
              },
            },
          }),
        },
        env,
        ctxDelegate.executionCtx,
      );
      expect(delegateRes.status).toBe(200);
      expect(['Bearer sk-or-v1-mcp-user-vault-key', 'Bearer sk_poll_expiring_soon']).toContain(
        capturedUpstreamAuth,
      );
      const delegateJson = (await delegateRes.json()) as {
        result: { content: Array<{ text: string }> };
      };
      const delegatePayload = JSON.parse(delegateJson.result.content[0]!.text) as {
        content: string;
        model_served: string;
        provider: string;
        receipt_id: string;
        route_tier: string;
        zdr_enforced: boolean;
      };
      expect(delegatePayload.content).toBe('Refactored cleanly!');
      expect(delegatePayload.receipt_id).toMatch(/^rcpt_/);
      expect(delegatePayload.route_tier).toBe('standard');
      expect(delegatePayload.zdr_enforced).toBe(true);
      await ctxDelegate.flushWaitUntil();

      // 6. Authenticated wireseal_check_pool_health returns connected providers, cooldowns, daily stats, combos, & Pollinations expiry alert!
      await setProviderCooldown(env, {
        userId: 'user_mcp',
        provider: 'openrouter',
        keyLabel: 'primary',
        durationSeconds: 30,
        reason: 'upstream_429',
        nowMs,
      });

      const healthRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 7,
            method: 'tools/call',
            params: { name: 'wireseal_check_pool_health', arguments: {} },
          }),
        },
        env,
      );
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as {
        result: { content: Array<{ text: string }> };
      };
      const healthPayload = JSON.parse(healthJson.result.content[0]!.text) as {
        connected_providers: Array<{ provider: string }>;
        active_cooldowns: Array<{ provider: string }>;
        requests_today: number;
        custom_combos_count: number;
        token_expiry_alerts: Array<{ provider: string; severity: string }>;
      };
      expect(healthPayload.connected_providers.map((p) => p.provider)).toContain('openrouter');
      expect(healthPayload.active_cooldowns).toHaveLength(1);
      expect(healthPayload.requests_today).toBe(1);
      expect(healthPayload.custom_combos_count).toBe(1);
      expect(healthPayload.token_expiry_alerts).toHaveLength(1);
      expect(healthPayload.token_expiry_alerts[0]?.provider).toBe('pollinations-byop');
      expect(healthPayload.token_expiry_alerts[0]?.severity).toBe('expiring_soon');

      // 7. Public tool: wireseal_verify_receipt verifies Ed25519 signature + C2SP Merkle inclusion proof!
      const store = new D1ReceiptStore(d1);
      const storedReceipt = (await store.getReceipt(delegatePayload.receipt_id))!;
      const { signature: _sig, merkleIndex: _idx, merkleRoot: _root, ...corePayload } =
        storedReceipt;
      const leafHash = await hashLeaf(canonicalReceiptPayload(corePayload));
      const rootHash = await computeMerkleRoot([leafHash]);
      await store.putTile(tilePathFor(0, 0, 1), buildTileBytes([leafHash]));
      const signingMaterial = await getSigningKeyMaterial(env);
      const signedCp = await signCheckpoint(
        { origin: 'test.wireseal.dev/transparency/v1', treeSize: 1, rootHash },
        signingMaterial.privateKey,
        signingMaterial.keyId,
      );
      await store.putCheckpoint({
        origin: 'test.wireseal.dev/transparency/v1',
        treeSize: 1,
        rootHashBase64: bytesToBase64(rootHash),
        note: signedCp.note,
        updatedAt: new Date(nowMs).toISOString(),
      });
      await store.appendLogEntry({
        receiptId: storedReceipt.receiptId,
        leafHashHex: bytesToHex(leafHash),
        payloadJson: canonicalReceiptPayload(corePayload),
      });
      await store.markReceiptsMerklized([
        {
          receiptId: storedReceipt.receiptId,
          merkleIndex: 0,
          merkleRoot: bytesToBase64(rootHash),
        },
      ]);

      const verifyRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 8,
            method: 'tools/call',
            params: {
              name: 'wireseal_verify_receipt',
              arguments: { receipt_id: storedReceipt.receiptId },
            },
          }),
        },
        env,
      );
      expect(verifyRes.status).toBe(200);
      const verifyJson = (await verifyRes.json()) as {
        result: { isError: boolean; content: Array<{ text: string }> };
      };
      expect(verifyJson.result.isError).toBe(false);
      const verdict = JSON.parse(verifyJson.result.content[0]!.text) as {
        ok: boolean;
        signature_valid: boolean;
        model_match_valid: boolean;
        merkle: { checked: boolean; checkpoint_valid: boolean; inclusion_valid: boolean };
      };
      expect(verdict.ok).toBe(true);
      expect(verdict.signature_valid).toBe(true);
      expect(verdict.model_match_valid).toBe(true);
      expect(verdict.merkle.checked).toBe(true);
      expect(verdict.merkle.checkpoint_valid).toBe(true);
      expect(verdict.merkle.inclusion_valid).toBe(true);
    });
  });
});
