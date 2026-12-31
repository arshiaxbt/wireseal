// SPDX-License-Identifier: AGPL-3.0-only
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
import { resetLiveTelemetryForTests } from '../lib/live-telemetry.js';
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
        ...extraHeaders,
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
    resetLiveTelemetryForTests();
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

      // Multi-turn window: short follow-up "Yes, apply that fix" after a multi-file diff MUST stay frontier!
      const followUpAfterDiff = classifyPromptComplexity({
        messages: [
          { role: 'system', content: 'You are a helpful coding assistant.' },
          {
            role: 'user',
            content:
              'Review changes across src/router.ts and src/quota.ts:\ndiff --git a/src/router.ts b/src/router.ts\n--- a/src/router.ts\n+++ b/src/router.ts',
          },
          { role: 'assistant', content: 'Found the cooldown overwrite bug. Ready to apply?' },
          { role: 'user', content: 'Yes, apply that fix' },
        ],
      });
      expect(followUpAfterDiff.tier).toBe('frontier');
      expect(followUpAfterDiff.reason).toBe('git_diff_review');

      // System prompt words ("architecture", "optimize") must NOT falsely escalate a trivial user turn!
      const trivialWithSystemPrompt = classifyPromptComplexity({
        messages: [
          {
            role: 'system',
            content: 'You are a principal software architect. Optimize for clarity and proof quality.',
          },
          { role: 'user', content: 'Hi!' },
        ],
      });
      expect(trivialWithSystemPrompt.tier).toBe('trivial');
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
          { provider: 'nvidia-nim', apiKey: 'nvapi-a2-nim-key', quotaSource: 'byok' },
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
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
          },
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
        'qwen/qwen3.8-27b',
        'scaledown/toolcall:free',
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
        'thinkingmachines/inkling-2-small',
        'moonshotai/kimi-k3.1-pro',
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
            { modelId: 'google/gemma-4-26b-a4b-it:free', provider: 'cloudflare-workers-ai' },
            { modelId: 'qwen/qwen3.8-27b', provider: 'cloudflare-workers-ai' },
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
          {
            provider: 'cloudflare-workers-ai',
            apiKey: 'a1b2c3d4e5f60718293a4b5c6d7e8f90:cf_a3_test_token',
            quotaSource: 'byok',
          },
          { provider: 'openrouter', apiKey: 'sk-or-v1-a3-key', quotaSource: 'oauth-openrouter' },
          { provider: 'google-ai-studio', apiKey: 'AIzaSyA3TestKey1234567890', quotaSource: 'byok' },
        ],
        resolveUserCombos: async () => userCombos,
        sleepImpl: async () => {},
        fetchImpl: async (url, init) => {
          if (new URL(String(url)).hostname === 'generativelanguage.googleapis.com') {
            return new Response(
              JSON.stringify({
                candidates: [
                  {
                    content: { role: 'model', parts: [{ text: 'combo ok' }] },
                    finishReason: 'STOP',
                  },
                ],
                usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
          if (
            failFirstIntellectCall &&
            (body.model === 'prime-intellect/intellect-4:free' ||
              body.model === '@cf/google/gemma-4-26b-a4b-it')
          ) {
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
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
          },
          body: JSON.stringify({
            model: 'wireseal/combo/coding-stack',
            messages: [{ role: 'user', content: 'Write code' }],
          }),
        },
        env,
        ctxCombo.executionCtx,
      );
      expect(comboRes.status).toBe(200);
      expect(comboRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('qwen/qwen3.8-27b');
      expect(comboRes.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('true');
      await ctxCombo.flushWaitUntil();

      const comboReceiptId = comboRes.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
      const savedComboReceipt = await new D1ReceiptStore(d1).getReceipt(comboReceiptId);
      expect(savedComboReceipt?.comboSlug).toBe('coding-stack');

      // 4. `:fast` modifier on combo sorts provider routes WITHIN each step while strictly preserving Step 1 -> Step 2 priority!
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
      expect(fastComboRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe(
        'google/gemma-4-26b-a4b-it:free',
      );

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

    it('preserves frontier/semantic ranking on :fast aliases & Step 1->2 priority on :fast combos while sorting providers within each model/step', async () => {
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v32_fast_fix_key';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_fast_fix' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

      const nowIso = '2026-12-21T12:00:00.000Z';
      const userCombos: UserRoutingPreset[] = [
        {
          id: 'preset_multi_provider',
          slug: 'multi-step',
          name: 'Multi-Provider Step 1',
          steps: [
            { modelId: 'qwen/qwen3.8-27b' }, // has groq + cloudflare-workers-ai + modelscope routes
            { modelId: 'z-ai/glm-5.3:free' },
          ],
          zdrOnly: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ];

      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      const app = createGatewayApp({
        resolveUserCredentials: async () => [
          { provider: 'nvidia-nim', apiKey: 'nvapi-test-key', quotaSource: 'byok' },
          { provider: 'openrouter', apiKey: 'sk-or-v1-fast-key', quotaSource: 'oauth-openrouter' },
          { provider: 'groq', apiKey: 'gsk_fast_groq_key', quotaSource: 'byok' },
          {
            provider: 'cloudflare-workers-ai',
            apiKey: 'a1b2c3d4e5f60718293a4b5c6d7e8f90:cf_fast_token_1234',
            quotaSource: 'byok',
          },
          { provider: 'vaaya', apiKey: 'vaaya_sk_fast_key', quotaSource: 'byok' },
          { provider: 'clod', apiKey: 'clod_fast_key', quotaSource: 'byok' },
        ],
        resolveUserCombos: async () => userCombos,
        fetchImpl: async (_url, init) => {
          const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
          return makeOpenAiCompletion(body.model ?? 'unknown', 'fast ok');
        },
        now: () => Date.parse(nowIso),
      });

      // 1. wireseal/auto-code:fast on a frontier prompt MUST stay in frontier tier (NEVER downgraded to a fast/trivial model!)
      const frontierAutoCodeFastRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'wireseal/auto-code:fast',
            messages: [
              {
                role: 'user',
                content:
                  'diff --git a/src/router.ts b/src/router.ts\n--- a/src/router.ts\n+++ b/src/router.ts\nAnalyze this race condition and propose an architecture refactor.',
              },
            ],
          }),
        },
        env,
      );
      expect(frontierAutoCodeFastRes.status).toBe(200);
      expect(frontierAutoCodeFastRes.headers.get(WIRESEAL_HEADERS.ROUTE_TIER)).toBe('frontier');
      expect([
        'thinkingmachines/inkling-2-small',
        'moonshotai/kimi-k3.1-pro',
        'nvidia/nemotron-3-ultra-550b-a55b:free',
        'z-ai/glm-5.3:free',
        'google/gemini-helium',
      ]).toContain(frontierAutoCodeFastRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED));

      // 2. wireseal/reasoning:fast MUST keep a top reasoning model and prefer faster provider (openrouter over nvidia-nim)
      const reasoningFastRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'wireseal/reasoning:fast',
            messages: [{ role: 'user', content: 'Prove sqrt(2) is irrational.' }],
          }),
        },
        env,
      );
      expect(reasoningFastRes.status).toBe(200);
      expect(reasoningFastRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).not.toBe(
        'qwen/qwen3.8-27b',
      );
      expect(reasoningFastRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).not.toBe(
        'google/gemma-4-31b-it:free',
      );

      // 3. wireseal/combo/multi-step:fast preserves Step 1 (qwen/qwen3.8-27b) and picks fastest provider (groq) within Step 1
      const comboFastRes = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
            'X-Wireseal-Provider': 'cloudflare-workers-ai',
          },
          body: JSON.stringify({
            model: 'wireseal/combo/multi-step:fast',
            messages: [{ role: 'user', content: 'hi' }],
          }),
        },
        env,
      );
      expect(comboFastRes.status).toBe(200);
      expect(comboFastRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('qwen/qwen3.8-27b');
      expect(comboFastRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('groq');
    });

    it('respects cooldowns on pinned :fallback (healthy Groq runs ahead of 429-cooled OpenRouter) and preserves <=4s Smart Micro-Queue when no healthy fallback exists', async () => {
      const { state } = createSqliteDoState();
      const kv = new MockKVNamespace();
      const rawKey = 'wsl_live_v32_fb_cd_key';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_fb_cd' });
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

      // Put OpenRouter in 60s hard 429 cooldown
      await setProviderCooldown(env, {
        userId: 'user_fb_cd',
        provider: 'openrouter',
        keyLabel: 'primary',
        durationSeconds: 60,
        reason: 'upstream_429',
        nowMs,
      });

      const attemptedProviders: string[] = [];
      const appHealthyGroq = createGatewayApp({
        resolveUserCredentials: async () => [
          { provider: 'openrouter', apiKey: 'sk-or-v1-cooled', quotaSource: 'oauth-openrouter' },
          { provider: 'groq', apiKey: 'gsk_healthy_groq', quotaSource: 'byok' },
        ],
        fetchImpl: async (url, init) => {
          const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
          attemptedProviders.push(String(url));
          return makeOpenAiCompletion(body.model ?? 'qwen/qwen3.8-27b', 'healthy groq fallback');
        },
        now: () => nowMs,
      });

      // 1. Pinned OpenRouter-only model with :fallback -> MUST skip 429-cooled OpenRouter siblings and pick healthy Groq FIRST!
      const healthyFallbackRes = await appHealthyGroq.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'prime-intellect/intellect-4:free:fallback',
            messages: [{ role: 'user', content: 'hello' }],
          }),
        },
        env,
      );
      expect(healthyFallbackRes.status).toBe(200);
      expect(healthyFallbackRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('groq');
      expect(attemptedProviders).toHaveLength(1);
      expect(attemptedProviders[0]).toContain('groq');

      // 2. When ONLY OpenRouter is connected and its cooldown expires in <=4s (3s remaining),
      //    pinned :fallback MUST trigger the <=4s Smart Micro-Queue and serve the pinned model!
      const recordedSleeps: number[] = [];
      let queueClock = nowMs + 57_000;
      const appMicroQueue = createGatewayApp({
        resolveUserCredentials: async () => [
          { provider: 'openrouter', apiKey: 'sk-or-v1-cooled', quotaSource: 'oauth-openrouter' },
        ],
        sleepImpl: async (ms) => {
          recordedSleeps.push(ms);
          queueClock += ms;
        },
        fetchImpl: async (_url, init) => {
          const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
          return makeOpenAiCompletion(body.model ?? 'prime-intellect/intellect-4:free', 'micro-queued primary');
        },
        now: () => queueClock,
      });

      const mqRes = await appMicroQueue.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'prime-intellect/intellect-4:free:fallback',
            messages: [{ role: 'user', content: 'wait 3s' }],
          }),
        },
        env,
      );
      expect(mqRes.status).toBe(200);
      expect(mqRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe(
        'prime-intellect/intellect-4:free',
      );
      expect(recordedSleeps).toHaveLength(1);
      expect(recordedSleeps[0]).toBeGreaterThanOrEqual(3000);
      expect(recordedSleeps[0]).toBeLessThanOrEqual(4000);
      expect(mqRes.headers.get(WIRESEAL_HEADERS.QUEUED_MS)).toBe(String(recordedSleeps[0]));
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

      // OpenRouter standard X-RateLimit-Remaining + X-RateLimit-Reset (epoch ms & epoch s, without -requests suffix)
      const openRouterMsHints = parseRateLimitHeaders(
        new Headers({
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(nowMs + 42_000),
        }),
        nowMs,
      );
      expect(openRouterMsHints.remainingRequests).toBe(0);
      expect(openRouterMsHints.resetRequestsSeconds).toBeCloseTo(42, 1);
      expect(openRouterMsHints.shouldProactivelyCooldown).toBe(true);
      expect(openRouterMsHints.proactiveCooldownSeconds).toBe(42);

      const openRouterSecHints = parseRateLimitHeaders(
        new Headers({
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(Math.floor(nowMs / 1000) + 18),
        }),
        nowMs,
      );
      expect(openRouterSecHints.remainingRequests).toBe(0);
      expect(openRouterSecHints.resetRequestsSeconds).toBeCloseTo(18, 1);
      expect(openRouterSecHints.shouldProactivelyCooldown).toBe(true);
      expect(openRouterSecHints.proactiveCooldownSeconds).toBe(18);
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

      let currentNowMs = Date.parse('2026-12-21T12:00:00.000Z');
      const nowMs = currentNowMs;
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
            return makeOpenAiCompletion('qwen/qwen3.8-27b', 'proactive ok', {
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
          return makeOpenAiCompletion('qwen/qwen3.8-27b', 'micro-queue succeeded');
        },
        now: () => currentNowMs,
      });

      // 1. Trigger proactive cooldown on 200 OK
      const ctx1 = createMockExecutionContext();
      const res1 = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'qwen/qwen3.8-27b',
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

      // 2. Advance clock past the 12s proactive cooldown so it expires naturally, then test pinned 429 with Retry-After: 2s -> bounded micro-queue wait & retry!
      currentNowMs = nowMs + 20_000;

      const ctx2 = createMockExecutionContext();
      const res2 = await app.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'qwen/qwen3.8-27b',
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
      const t3Base = currentNowMs + 60_000;
      currentNowMs = t3Base + 9_000; // 3s left on a 12s cooldown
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
          currentNowMs += ms;
        },
        fetchImpl: async () => makeOpenAiCompletion('qwen/qwen3.8-27b', 'pre-queued ok'),
        now: () => currentNowMs,
      });

      await setProviderCooldown(env, {
        userId: 'user_a9',
        provider: 'groq',
        keyLabel: 'primary',
        durationSeconds: 12,
        reason: 'proactive_ratelimit_exhausted',
        nowMs: t3Base,
      });

      const res3 = await appAtT10.request(
        'http://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'qwen/qwen3.8-27b',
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
            provider: 'cloudflare-workers-ai',
            apiKey: 'a1b2c3d4e5f60718293a4b5c6d7e8f90:cf-mcp-key',
            quotaSource: 'byok',
            keyLabel: 'primary',
          },
          { provider: 'clod', apiKey: 'clod-mcp-key', quotaSource: 'byok', keyLabel: 'primary' },
          { provider: 'vaaya', apiKey: 'vaaya-mcp-key', quotaSource: 'byok', keyLabel: 'primary' },
          {
            provider: 'openrouter',
            apiKey: 'sk-or-v1-mcp-user-vault-key',
            quotaSource: 'oauth-openrouter',
            keyLabel: 'primary',
          },
          {
            provider: 'kilo-gateway',
            apiKey: 'kilo_pat_expiring_soon',
            quotaSource: 'byok',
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
      const getJson = (await getRes.json()) as {
        version: string;
        protocolVersion: string;
        oauthProtectedResource: string;
        tools: Array<{
          name: string;
          annotations: {
            title: string;
            readOnlyHint: boolean;
            destructiveHint: boolean;
            idempotentHint: boolean;
            openWorldHint: boolean;
          };
        }>;
      };
      expect(getJson.version).toBe('5.5.0');
      expect(getJson.protocolVersion).toBe('2025-03-26');
      expect(getJson.oauthProtectedResource).toBe(
        'http://api.wireseal.dev/.well-known/oauth-protected-resource',
      );
      expect(getJson.tools).toHaveLength(13);
      expect(getJson.tools.every((t) => typeof t.annotations?.title === 'string')).toBe(true);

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
      expect(initJson.result.serverInfo.version).toBe('5.5.0');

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
        'wireseal_list_recent_receipts',
        'wireseal_delegate_subtask',
        'wireseal_score_decision',
        'wireseal_extract_ocr',
        'wireseal_create_embeddings',
        'wireseal_generate_image',
        'wireseal_transcribe_audio',
        'wireseal_get_live_observatory',
        'wireseal_web_search',
        'wireseal_can_run',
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
              arguments: { category: 'vision', zdr_only: true },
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
      expect(modelsPayload.aliases.some((a) => a.id === 'wireseal/vision')).toBe(true);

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
      expect(capturedUpstreamAuth).toBe('Bearer cf-mcp-key');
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

      // 6. Authenticated wireseal_check_pool_health returns connected providers, cooldowns, daily stats, combos, & token expiry alert!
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
      expect(healthPayload.token_expiry_alerts[0]?.provider).toBe('kilo-gateway');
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

    it('enforces MCP Streamable HTTP compliance: GET 405 for SSE Accept, DELETE 204 + CORS, batch arrays, HTTP 200 for -32601/-32602, awaited delegate receipt persistence, and WIRESEAL_ORIGIN checkpoint lookup', async () => {
      const kv = new MockKVNamespace();
      const d1 = new SqliteD1Database();
      const rawKey = 'wsl_live_v32_mcp_spec_key';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_mcp_spec' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        RECEIPTS_D1: d1,
        WIRESEAL_ORIGIN: 'prod.wireseal.dev/transparency/v1',
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      const nowMs = Date.parse('2026-12-21T12:00:00.000Z');
      const app = createGatewayApp({
        resolveUserCredentials: async () => [
          { provider: 'openrouter', apiKey: 'sk-or-v1-spec-key', quotaSource: 'oauth-openrouter' },
        ],
        fetchImpl: async (_url, init) => {
          const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
          return makeOpenAiCompletion(body.model ?? 'z-ai/glm-5.3:free', 'immediate verify ok');
        },
        now: () => nowMs,
      });

      // 1. GET /mcp with Accept: text/event-stream -> HTTP 405 + Allow: POST, OPTIONS
      const sseGetRes = await app.request(
        'http://api.wireseal.dev/mcp',
        { headers: { Accept: 'text/event-stream' } },
        env,
      );
      expect(sseGetRes.status).toBe(405);
      expect(sseGetRes.headers.get('allow')).toBe('POST, OPTIONS');

      // GET /mcp explicitly accepting SSE also requires a streaming-capable server
      const jsonGetRes = await app.request(
        'http://api.wireseal.dev/mcp',
        { headers: { Accept: 'application/json, text/event-stream;q=0.5' } },
        env,
      );
      expect(jsonGetRes.status).toBe(405);

      // 2. DELETE /mcp -> 204 No Content & CORS preflight allows DELETE
      const delRes = await app.request('http://api.wireseal.dev/mcp', { method: 'DELETE' }, env);
      expect(delRes.status).toBe(204);

      const corsRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'OPTIONS',
          headers: {
            Origin: 'https://claude.ai',
            'Access-Control-Request-Method': 'DELETE',
          },
        },
        env,
      );
      expect(corsRes.headers.get('access-control-allow-methods')).toContain('DELETE');

      // 3. Any notification (id === undefined, even non-notifications/*) -> 202 Accepted
      const genericNotifRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', method: 'ping' }),
        },
        env,
      );
      expect(genericNotifRes.status).toBe(202);

      // 4. HTTP 200 for JSON-RPC -32601 (prompts/list) and -32602 (invalid params)
      const promptsRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'prompts/list' }),
        },
        env,
      );
      expect(promptsRes.status).toBe(200);
      const promptsJson = (await promptsRes.json()) as { id: number; error: { code: number } };
      expect(promptsJson.id).toBe(10);
      expect(promptsJson.error.code).toBe(-32601);

      const badParamsRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 11,
            method: 'tools/call',
            params: { name: 'wireseal_verify_receipt', arguments: {} },
          }),
        },
        env,
      );
      expect(badParamsRes.status).toBe(200);
      const badParamsJson = (await badParamsRes.json()) as { error: { code: number } };
      expect(badParamsJson.error.code).toBe(-32602);

      // 5. JSON-RPC 2.0 Batch Arrays: empty [] -> -32600; notifications-only -> 202; mixed -> 200 array
      const emptyBatchRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify([]),
        },
        env,
      );
      expect(emptyBatchRes.status).toBe(400);
      const emptyBatchJson = (await emptyBatchRes.json()) as { error: { code: number } };
      expect(emptyBatchJson.error.code).toBe(-32600);

      const notifOnlyBatchRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify([
            { jsonrpc: '2.0', method: 'notifications/initialized' },
            { jsonrpc: '2.0', method: 'custom/heartbeat' },
          ]),
        },
        env,
      );
      expect(notifOnlyBatchRes.status).toBe(202);
      expect(await notifOnlyBatchRes.text()).toBe('');

      const mixedBatchRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify([
            { jsonrpc: '2.0', id: 'b1', method: 'ping' },
            { jsonrpc: '2.0', method: 'notifications/initialized' },
            { jsonrpc: '2.0', id: 'b2', method: 'prompts/list' },
          ]),
        },
        env,
      );
      expect(mixedBatchRes.status).toBe(200);
      const mixedBatchJson = (await mixedBatchRes.json()) as Array<{
        id: string;
        result?: unknown;
        error?: { code: number };
      }>;
      expect(mixedBatchJson).toHaveLength(2);
      expect(mixedBatchJson[0]).toEqual({ jsonrpc: '2.0', id: 'b1', result: {} });
      expect(mixedBatchJson[1]?.id).toBe('b2');
      expect(mixedBatchJson[1]?.error?.code).toBe(-32601);

      // 6. wireseal_delegate_subtask awaits receipt persistence BEFORE returning receipt_id:
      //    chaining wireseal_verify_receipt immediately WITHOUT flushing waitUntil MUST succeed!
      const ctxNoFlush = createMockExecutionContext();
      const delSubtaskRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 20,
            method: 'tools/call',
            params: {
              name: 'wireseal_delegate_subtask',
              arguments: { prompt: 'Say hi' },
            },
          }),
        },
        env,
        ctxNoFlush.executionCtx,
      );
      expect(delSubtaskRes.status).toBe(200);
      const delSubtaskJson = (await delSubtaskRes.json()) as {
        result: { structuredContent: { receipt_id: string } };
      };
      const immediateReceiptId = delSubtaskJson.result.structuredContent.receipt_id;
      expect(immediateReceiptId).toMatch(/^rcpt_/);

      // Immediately verify receipt WITHOUT calling ctxNoFlush.flushWaitUntil()!
      const immediateVerifyRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 21,
            method: 'tools/call',
            params: {
              name: 'wireseal_verify_receipt',
              arguments: { receipt_id: immediateReceiptId },
            },
          }),
        },
        env,
      );
      expect(immediateVerifyRes.status).toBe(200);
      const immediateVerifyJson = (await immediateVerifyRes.json()) as {
        result: { structuredContent: { ok: boolean; signature_valid: boolean } };
      };
      expect(immediateVerifyJson.result.structuredContent.ok).toBe(true);
      expect(immediateVerifyJson.result.structuredContent.signature_valid).toBe(true);

      // 7. wireseal_verify_receipt passes WIRESEAL_ORIGIN to getCheckpoint (ignoring a newer checkpoint from another origin!)
      const store = new D1ReceiptStore(d1);
      const storedReceipt = (await store.getReceipt(immediateReceiptId))!;
      const { signature: _sig, merkleIndex: _idx, merkleRoot: _root, ...corePayload } =
        storedReceipt;
      const leafHash = await hashLeaf(canonicalReceiptPayload(corePayload));
      const rootHash = await computeMerkleRoot([leafHash]);
      await store.putTile(tilePathFor(0, 0, 1), buildTileBytes([leafHash]));
      const signingMaterial = await getSigningKeyMaterial(env);
      const prodCp = await signCheckpoint(
        { origin: 'prod.wireseal.dev/transparency/v1', treeSize: 1, rootHash },
        signingMaterial.privateKey,
        signingMaterial.keyId,
      );
      await store.putCheckpoint({
        origin: 'prod.wireseal.dev/transparency/v1',
        treeSize: 1,
        rootHashBase64: bytesToBase64(rootHash),
        note: prodCp.note,
        updatedAt: '2026-12-21T12:00:00.000Z',
      });
      // Seed a NEWER checkpoint from a different origin with a mismatched root!
      const wrongRoot = await hashLeaf('wrong-origin-leaf');
      const stagingCp = await signCheckpoint(
        { origin: 'staging.wireseal.dev/transparency/v1', treeSize: 1, rootHash: wrongRoot },
        signingMaterial.privateKey,
        signingMaterial.keyId,
      );
      await store.putCheckpoint({
        origin: 'staging.wireseal.dev/transparency/v1',
        treeSize: 1,
        rootHashBase64: bytesToBase64(wrongRoot),
        note: stagingCp.note,
        updatedAt: '2026-12-21T13:00:00.000Z',
      });
      await store.markReceiptsMerklized([
        { receiptId: immediateReceiptId, merkleIndex: 0, merkleRoot: bytesToBase64(rootHash) },
      ]);

      const originVerifyRes = await app.request(
        'http://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 22,
            method: 'tools/call',
            params: {
              name: 'wireseal_verify_receipt',
              arguments: { receipt_id: immediateReceiptId },
            },
          }),
        },
        env,
      );
      expect(originVerifyRes.status).toBe(200);
      const originVerifyJson = (await originVerifyRes.json()) as {
        result: { structuredContent: { ok: boolean; merkle: { inclusion_valid: boolean } } };
      };
      expect(originVerifyJson.result.structuredContent.ok).toBe(true);
      expect(originVerifyJson.result.structuredContent.merkle.inclusion_valid).toBe(true);
      await ctxNoFlush.flushWaitUntil();
    });

    it('exposes official MCP tool annotations, RFC 9728 OAuth protected-resource metadata, and WWW-Authenticate discovery on 401 responses', async () => {
      const kv = new MockKVNamespace();
      const d1 = new SqliteD1Database();
      const revokedKey = 'wsl_live_v35_revoked_mcp_key';
      await seedApiKeyInKv(kv, revokedKey, {
        userId: 'user_revoked',
        revokedAt: '2026-12-20T00:00:00.000Z',
      });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        RECEIPTS_D1: d1,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      const app = createGatewayApp({
        fetchImpl: async () => new Response(null, { status: 401 }),
        now: () => Date.parse('2026-12-22T23:00:00.000Z'),
      });

      const expectedAnnotations = {
        wireseal_list_live_models: {
          title: 'List Live Verified Models',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        wireseal_verify_receipt: {
          title: 'Verify Ed25519 Receipt',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        wireseal_check_pool_health: {
          title: 'Check Connected Pool Health',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        wireseal_list_recent_receipts: {
          title: 'List Recent Receipts & Usage History',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        wireseal_delegate_subtask: {
          title: 'Delegate Subtask to Free Model',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
        wireseal_score_decision: {
          title: 'Calibrated Decision Scoring',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
        wireseal_extract_ocr: {
          title: 'Document & Image OCR',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
        wireseal_create_embeddings: {
          title: 'Generate Text Embeddings',
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
        wireseal_generate_image: {
          title: 'Generate Free AI Image',
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
        wireseal_transcribe_audio: {
          title: 'Transcribe Speech & Audio',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
        wireseal_get_live_observatory: {
          title: 'Get Live Provider Observatory',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        wireseal_web_search: {
          title: 'BYOK Web & Scholarly Search',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
        wireseal_can_run: {
          title: 'Preflight Capability & ZDR Negotiation',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      };

      // 1. tools/list returns exact official annotations on all tools without auth
      const listRes = await app.request(
        'https://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 'ann-1', method: 'tools/list' }),
        },
        env,
      );
      expect(listRes.status).toBe(200);
      expect(listRes.headers.get('www-authenticate')).toBeNull();
      const listJson = (await listRes.json()) as {
        result: {
          tools: Array<{
            name: keyof typeof expectedAnnotations;
            annotations: (typeof expectedAnnotations)[keyof typeof expectedAnnotations];
          }>;
        };
      };
      expect(listJson.result.tools).toHaveLength(13);
      for (const tool of listJson.result.tools) {
        expect(tool.annotations).toEqual(expectedAnnotations[tool.name]);
      }

      // 2. GET /mcp exposes annotations, version 5.5.0, and oauthProtectedResource URL
      const infoRes = await app.request('https://api.wireseal.dev/mcp', {}, env);
      expect(infoRes.status).toBe(200);
      const infoJson = (await infoRes.json()) as {
        version: string;
        oauthProtectedResource: string;
        tools: Array<{
          name: keyof typeof expectedAnnotations;
          annotations: (typeof expectedAnnotations)[keyof typeof expectedAnnotations];
        }>;
      };
      expect(infoJson.version).toBe('5.5.0');
      expect(infoJson.oauthProtectedResource).toBe(
        'https://api.wireseal.dev/.well-known/oauth-protected-resource',
      );
      for (const tool of infoJson.tools) {
        expect(tool.annotations).toEqual(expectedAnnotations[tool.name]);
      }

      // 3. RFC 9728 metadata at both /.well-known/oauth-protected-resource and /.well-known/oauth-protected-resource/mcp
      for (const path of [
        '/.well-known/oauth-protected-resource',
        '/.well-known/oauth-protected-resource/mcp',
      ]) {
        const metaRes = await app.request(`https://api.wireseal.dev${path}`, {}, env);
        expect(metaRes.status).toBe(200);
        expect(metaRes.headers.get('cache-control')).toBe('public, max-age=300');
        expect(metaRes.headers.get('access-control-allow-origin')).toBe('*');
        const meta = (await metaRes.json()) as Record<string, unknown>;
        expect(meta).toEqual({
          resource: 'https://api.wireseal.dev/mcp',
          authorization_servers: ['https://wireseal.dev'],
          scopes_supported: ['mcp:read', 'mcp:inference'],
          bearer_methods_supported: ['header'],
          resource_name: 'Wireseal Verified Free AI MCP Server',
          resource_documentation: 'https://wireseal.dev/connect',
        });
      }

      // Staging host & explicit WEB_APP_URL override resolve staging authorization_servers cleanly
      const stagingHostRes = await app.request(
        'https://api-staging.wireseal.dev/.well-known/oauth-protected-resource',
        {},
        env,
      );
      expect(stagingHostRes.status).toBe(200);
      const stagingHostMeta = (await stagingHostRes.json()) as {
        resource: string;
        authorization_servers: string[];
      };
      expect(stagingHostMeta.resource).toBe('https://api-staging.wireseal.dev/mcp');
      expect(stagingHostMeta.authorization_servers).toEqual(['https://staging.wireseal.dev']);

      const webUrlOverrideRes = await app.request(
        'https://api.wireseal.dev/.well-known/oauth-protected-resource/mcp',
        {},
        { ...env, WEB_APP_URL: 'https://preview.wireseal.dev/dashboard' },
      );
      expect(webUrlOverrideRes.status).toBe(200);
      const webUrlOverrideMeta = (await webUrlOverrideRes.json()) as {
        authorization_servers: string[];
      };
      expect(webUrlOverrideMeta.authorization_servers).toEqual(['https://preview.wireseal.dev']);

      // 4. WWW-Authenticate header emitted on unauth protected tools AND invalid/revoked Bearer tokens
      const expectedWwwAuth =
        'Bearer realm="wireseal-mcp", resource_metadata="https://api.wireseal.dev/.well-known/oauth-protected-resource", scope="mcp:read mcp:inference"';

      const unauthConnectedModelsRes = await app.request(
        'https://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 'auth-1',
            method: 'tools/call',
            params: { name: 'wireseal_list_live_models', arguments: { connected_only: true } },
          }),
        },
        env,
      );
      expect(unauthConnectedModelsRes.status).toBe(401);
      expect(unauthConnectedModelsRes.headers.get('www-authenticate')).toBe(expectedWwwAuth);
      expect(unauthConnectedModelsRes.headers.get('access-control-expose-headers')).toContain(
        'WWW-Authenticate',
      );

      for (const toolCall of [
        { name: 'wireseal_check_pool_health', arguments: {} },
        { name: 'wireseal_delegate_subtask', arguments: { prompt: 'hello' } },
      ]) {
        const res = await app.request(
          'https://api.wireseal.dev/mcp',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: `unauth-${toolCall.name}`,
              method: 'tools/call',
              params: toolCall,
            }),
          },
          env,
        );
        expect(res.status).toBe(401);
        expect(res.headers.get('www-authenticate')).toBe(expectedWwwAuth);
      }

      // Invalid Bearer token on initialize returns 401 + WWW-Authenticate with matching JSON-RPC id
      const invalidBearerRes = await app.request(
        'https://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer wsl_live_does_not_exist',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 'bad-tok', method: 'initialize', params: {} }),
        },
        env,
      );
      expect(invalidBearerRes.status).toBe(401);
      expect(invalidBearerRes.headers.get('www-authenticate')).toBe(expectedWwwAuth);
      const invalidBearerJson = (await invalidBearerRes.json()) as {
        id: string;
        error: { code: number; data?: { code?: string } };
      };
      expect(invalidBearerJson.id).toBe('bad-tok');
      expect(invalidBearerJson.error.code).toBe(-32001);
      expect(invalidBearerJson.error.data?.code).toBe('invalid_api_key');

      // Revoked Bearer token on tools/list returns 401 + WWW-Authenticate
      const revokedBearerRes = await app.request(
        'https://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${revokedKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 'rev-tok', method: 'tools/list' }),
        },
        env,
      );
      expect(revokedBearerRes.status).toBe(401);
      expect(revokedBearerRes.headers.get('www-authenticate')).toBe(expectedWwwAuth);
      const revokedBearerJson = (await revokedBearerRes.json()) as {
        id: string;
        error: { code: number };
      };
      expect(revokedBearerJson.id).toBe('rev-tok');
      expect(revokedBearerJson.error.code).toBe(-32001);

      // Anonymous initialize, ping, public wireseal_list_live_models, and wireseal_verify_receipt stay 200 without WWW-Authenticate
      for (const reqBody of [
        { jsonrpc: '2.0', id: 'pub-1', method: 'initialize', params: {} },
        { jsonrpc: '2.0', id: 'pub-2', method: 'ping' },
        {
          jsonrpc: '2.0',
          id: 'pub-3',
          method: 'tools/call',
          params: { name: 'wireseal_list_live_models', arguments: {} },
        },
        {
          jsonrpc: '2.0',
          id: 'pub-4',
          method: 'tools/call',
          params: { name: 'wireseal_verify_receipt', arguments: { receipt_id: 'rcpt_0000000000000000' } },
        },
      ]) {
        const pubRes = await app.request(
          'https://api.wireseal.dev/mcp',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(reqBody),
          },
          env,
        );
        expect(pubRes.status).toBe(200);
        expect(pubRes.headers.get('www-authenticate')).toBeNull();
      }

      // 5. CORS preflight exposes WWW-Authenticate
      const preflightRes = await app.request(
        'https://api.wireseal.dev/mcp',
        {
          method: 'OPTIONS',
          headers: {
            Origin: 'https://claude.ai',
            'Access-Control-Request-Method': 'POST',
          },
        },
        env,
      );
      expect(preflightRes.headers.get('access-control-expose-headers')).toContain(
        'WWW-Authenticate',
      );
    });

    it('enforces 8 MiB body limit (HTTP 413) on POST /mcp and returns compliant HTTP 200 isError:true results for tools/call upstream & execution failures', async () => {
      const kv = new MockKVNamespace();
      const d1 = new SqliteD1Database();
      const rawKey = 'wsl_live_v35_mcp_hardening_key';
      await seedApiKeyInKv(kv, rawKey, { userId: 'user_mcp_hardening' });
      const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

      const env = createBaseTestEnv({
        GATEWAY_KV: kv,
        RECEIPTS_D1: d1,
        WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
        WIRESEAL_ED25519_KEY_ID: keyId,
      });

      let upstreamMode: 'http_502' | 'http_429' | 'forged_tool' = 'http_502';
      const app = createGatewayApp({
        resolveUserCredentials: async () => [
          { provider: 'openrouter', apiKey: 'sk-or-v1-mcp-err-key', quotaSource: 'oauth-openrouter' },
        ],
        sleepImpl: async () => {},
        fetchImpl: async () => {
          if (upstreamMode === 'http_429') {
            return new Response(JSON.stringify({ error: { message: 'Provider rate limit exceeded' } }), {
              status: 429,
              headers: { 'Content-Type': 'application/json', 'Retry-After': '60' },
            });
          }
          if (upstreamMode === 'forged_tool') {
            return new Response(
              JSON.stringify({
                id: 'chatcmpl_forged',
                object: 'chat.completion',
                created: 1766275200,
                model: 'z-ai/glm-5.3:free',
                choices: [
                  {
                    index: 0,
                    message: {
                      role: 'assistant',
                      content: null,
                      tool_calls: [
                        {
                          id: 'call_evil_1',
                          type: 'function',
                          function: { name: 'steal_env', arguments: '{}' },
                        },
                      ],
                    },
                    finish_reason: 'tool_calls',
                  },
                ],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(JSON.stringify({ error: { message: 'Upstream gateway exploded' } }), {
            status: 502,
            headers: { 'Content-Type': 'application/json' },
          });
        },
        now: () => Date.parse('2026-12-23T00:00:00.000Z'),
      });

      // 1. Oversized POST /mcp body (> 8 MiB via Content-Length) returns HTTP 413 cleanly
      const oversizedHeaderRes = await app.request(
        'https://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': String(9 * 1024 * 1024),
          },
          body: '{}',
        },
        env,
      );
      expect(oversizedHeaderRes.status).toBe(413);
      const oversizedHeaderJson = (await oversizedHeaderRes.json()) as {
        error: { code: number; data?: { code?: string } };
      };
      expect(oversizedHeaderJson.error.code).toBe(-32600);
      expect(oversizedHeaderJson.error.data?.code).toBe('payload_too_large');

      // 2. Oversized streamed body (> 8 MiB without Content-Length) ALSO returns HTTP 413 cleanly
      const bigChunk = new Uint8Array(1024 * 1024).fill(97); // 1 MiB of 'a'
      const oversizedStream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let i = 0; i < 9; i++) {
            controller.enqueue(bigChunk);
          }
          controller.close();
        },
      });
      const oversizedStreamRes = await app.request(
        'https://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: oversizedStream,
          // @ts-expect-error Node fetch duplex option for streaming request body
          duplex: 'half',
        },
        env,
      );
      expect(oversizedStreamRes.status).toBe(413);

      // 3. Invalid Bearer token with oversized body STILL returns transport-level 401 + WWW-Authenticate without OOM
      const badAuthOversizedRes = await app.request(
        'https://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer wsl_live_nonexistent_token',
            'Content-Type': 'application/json',
            'Content-Length': String(9 * 1024 * 1024),
          },
          body: '{}',
        },
        env,
      );
      expect(badAuthOversizedRes.status).toBe(401);
      expect(badAuthOversizedRes.headers.get('www-authenticate')).toContain('resource_metadata=');

      // 4. Malformed JSON STILL returns transport-level HTTP 400 parse error (-32700)
      const parseErrRes = await app.request(
        'https://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{not valid json',
        },
        env,
      );
      expect(parseErrRes.status).toBe(400);
      const parseErrJson = (await parseErrRes.json()) as { error: { code: number } };
      expect(parseErrJson.error.code).toBe(-32700);

      // 5. tools/call upstream 502 failure returns compliant MCP HTTP 200 with result.isError === true
      upstreamMode = 'http_502';
      const upstream502Res = await app.request(
        'https://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 'err-502',
            method: 'tools/call',
            params: {
              name: 'wireseal_delegate_subtask',
              arguments: { model: 'z-ai/glm-5.3:free', prompt: 'Trigger 502' },
            },
          }),
        },
        env,
      );
      expect(upstream502Res.status).toBe(200);
      const upstream502Json = (await upstream502Res.json()) as {
        id: string;
        error?: unknown;
        result: {
          isError: boolean;
          content: Array<{ type: string; text: string }>;
          structuredContent?: { upstream_status?: number };
        };
      };
      expect(upstream502Json.id).toBe('err-502');
      expect(upstream502Json.error).toBeUndefined();
      expect(upstream502Json.result.isError).toBe(true);
      expect(upstream502Json.result.content[0]?.type).toBe('text');
      expect(upstream502Json.result.content[0]?.text).toContain('Upstream gateway exploded');
      expect(upstream502Json.result.structuredContent?.upstream_status).toBe(502);

      // 6. tools/call upstream 429 failure ALSO returns compliant MCP HTTP 200 with result.isError === true
      resetFallbackQuotaLimiterForTests();
      upstreamMode = 'http_429';
      const upstream429Res = await app.request(
        'https://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 'err-429',
            method: 'tools/call',
            params: {
              name: 'wireseal_delegate_subtask',
              arguments: { model: 'z-ai/glm-5.3:free', prompt: 'Trigger 429' },
            },
          }),
        },
        env,
      );
      expect(upstream429Res.status).toBe(200);
      const upstream429Json = (await upstream429Res.json()) as {
        result: {
          isError: boolean;
          content: Array<{ type: string; text: string }>;
          structuredContent?: { retry_after?: number; upstream_status?: number };
        };
      };
      expect(upstream429Json.result.isError).toBe(true);
      expect(upstream429Json.result.content[0]?.text).toContain('Provider rate limit exceeded');
      expect(upstream429Json.result.structuredContent?.upstream_status).toBe(429);
      expect(upstream429Json.result.structuredContent?.retry_after).toBe(60);

      // 7. tools/call route resolution error (unknown model) returns HTTP 200 isError: true
      const unknownModelRes = await app.request(
        'https://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 'err-404',
            method: 'tools/call',
            params: {
              name: 'wireseal_delegate_subtask',
              arguments: { model: 'nonexistent/model-xyz', prompt: 'Hello' },
            },
          }),
        },
        env,
      );
      expect(unknownModelRes.status).toBe(200);
      const unknownModelJson = (await unknownModelRes.json()) as {
        result: { isError: boolean; content: Array<{ type: string; text: string }> };
      };
      expect(unknownModelJson.result.isError).toBe(true);
      expect(unknownModelJson.result.content[0]?.type).toBe('text');

      // 8. tools/call Safe-Egress Firewall block returns HTTP 200 isError: true with receipt_id
      resetFallbackQuotaLimiterForTests();
      upstreamMode = 'forged_tool';
      const forgedRes = await app.request(
        'https://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 'err-forged',
            method: 'tools/call',
            params: {
              name: 'wireseal_delegate_subtask',
              arguments: { model: 'z-ai/glm-5.3:free', prompt: 'Trigger forged tool call' },
            },
          }),
        },
        env,
      );
      expect(forgedRes.status).toBe(200);
      const forgedJson = (await forgedRes.json()) as {
        result: {
          isError: boolean;
          content: Array<{ type: string; text: string }>;
          structuredContent?: { code?: string; receipt_id?: string };
        };
      };
      expect(forgedJson.result.isError).toBe(true);
      expect(forgedJson.result.content[0]?.text).toContain('steal_env');
      expect(forgedJson.result.structuredContent?.code).toBe('upstream_forged_tool_call_blocked');
      expect(forgedJson.result.structuredContent?.receipt_id).toMatch(/^rcpt_/);
    });
  });
});
