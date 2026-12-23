// SPDX-License-Identifier: AGPL-3.0-only
import { WIRESEAL_HEADERS } from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import { resetCatalogSyncCacheForTests } from '../lib/catalog-sync.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { resetModelStatusCacheForTests } from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import {
  createBaseTestEnv,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

describe('V3.5 Inline Ordered Auto-Switch Model Chains (model1,model2,model3)', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetModelStatusCacheForTests();
    resetSigningKeyCacheForTests();
  });

  it('switches sequentially GLM-5.3 (429) -> Intellect 4 (429) -> Kimi K3.1 Pro (200) and issues a valid Ed25519 receipt', async () => {
    const kv = new MockKVNamespace();
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const apiKey = 'wsl_live_test_chain_429_1234567890';
    await seedApiKeyInKv(kv, apiKey, { userId: 'user_chain_429' });

    const seenModels: string[] = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as { model?: string }) : {};
      const model = body.model ?? '';
      seenModels.push(model);

      if (model === 'z-ai/glm-5.3:free' || model === 'prime-intellect/intellect-4:free') {
        return new Response(
          JSON.stringify({ error: { message: 'Per-model rate limit reached' } }),
          { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '30' } },
        );
      }

      if (model === 'moonshotai/kimi-k3.1-pro') {
        return new Response(
          JSON.stringify({
            id: 'chatcmpl-chain-429-ok',
            object: 'chat.completion',
            created: Math.floor(Date.now() / 1000),
            model: 'moonshotai/kimi-k3.1-pro',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'Switched cleanly to Kimi K3.1 Pro.' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('Unexpected model', { status: 500 });
    };

    const app = createGatewayApp({
      now: () => 1_798_000_000_000,
      fetchImpl: mockFetch,
      sleepImpl: async () => {},
      resolveUserCredentials: async () => [
        {
          provider: 'openrouter',
          apiKey: 'sk-or-v1-chain-test-1',
          keyLabel: 'default',
          quotaSource: 'oauth-openrouter',
        },
        {
          provider: 'nvidia-nim',
          apiKey: 'nvapi-test-chain-1',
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
          model: 'z-ai/glm-5.3:free,prime-intellect/intellect-4:free,moonshotai/kimi-k3.1-pro',
          messages: [{ role: 'user', content: 'Hello chain!' }],
        }),
      },
      env,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('moonshotai/kimi-k3.1-pro');
    expect(res.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('2');
    expect(res.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)).toMatch(/^rcpt_/);
    expect(seenModels).toEqual([
      'z-ai/glm-5.3:free',
      'prime-intellect/intellect-4:free',
      'moonshotai/kimi-k3.1-pro',
    ]);
  });

  it('on account-wide 402 balance exhaustion, skips exhausted provider key and jumps straight to next healthy provider in chain', async () => {
    const kv = new MockKVNamespace();
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const apiKey = 'wsl_live_test_chain_402_1234567890';
    await seedApiKeyInKv(kv, apiKey, { userId: 'user_chain_402' });

    const seenCalls: Array<{ url: string; model: string }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const body = init?.body ? (JSON.parse(String(init.body)) as { model?: string }) : {};
      const model = body.model ?? '';
      seenCalls.push({ url, model });

      if (url.includes('openrouter.ai')) {
        return new Response(
          JSON.stringify({ error: { message: 'Account balance exhausted' } }),
          { status: 402, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(
        JSON.stringify({
          id: 'chatcmpl-chain-402-ok',
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: 'moonshotai/kimi-k3.1-pro',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'Jumped directly to NVIDIA NIM.' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 6, total_tokens: 16 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const app = createGatewayApp({
      now: () => 1_798_000_000_000,
      fetchImpl: mockFetch,
      sleepImpl: async () => {},
      resolveUserCredentials: async () => [
        {
          provider: 'openrouter',
          apiKey: 'sk-or-v1-empty',
          keyLabel: 'default',
          quotaSource: 'oauth-openrouter',
        },
        {
          provider: 'nvidia-nim',
          apiKey: 'nvapi-healthy-1',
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
          model: 'z-ai/glm-5.3:free,prime-intellect/intellect-4:free,moonshotai/kimi-k3.1-pro',
          messages: [{ role: 'user', content: 'Bypass 402 key!' }],
        }),
      },
      env,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('moonshotai/kimi-k3.1-pro');
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(res.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    // Zero wasted call to OpenRouter for Intellect 4 after OpenRouter returned 402!
    expect(seenCalls.map((c) => c.model)).toEqual([
      'z-ai/glm-5.3:free',
      'moonshotai/kimi-k3.1-pro',
    ]);
  });

  it('rejects unknown models inside an inline chain cleanly with HTTP 404', async () => {
    const kv = new MockKVNamespace();
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const apiKey = 'wsl_live_test_chain_404_1234567890';
    await seedApiKeyInKv(kv, apiKey, { userId: 'user_chain_404' });

    const app = createGatewayApp({
      now: () => 1_798_000_000_000,
      fetchImpl: async () => new Response('Should not fetch', { status: 500 }),
      sleepImpl: async () => {},
      resolveUserCredentials: async () => [
        {
          provider: 'openrouter',
          apiKey: 'sk-or-v1-test-1',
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
          model: 'z-ai/glm-5.3:free,fake/nonexistent-model',
          messages: [{ role: 'user', content: 'Hi' }],
        }),
      },
      env,
    );

    expect(res.status).toBe(404);
    const json = (await res.json()) as { error?: { code?: string; message?: string } };
    expect(json.error?.code).toBe('model_not_found');
    expect(json.error?.message).toContain('fake/nonexistent-model');
  });
});
