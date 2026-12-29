// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { buildStandaloneBindings } from '../standalone.js';

describe('Standalone & Railway self-hosted WIRESEAL_SELFHOST_API_KEY auth', () => {
  const SELFHOST_KEY = 'wsl_selfhost_railway_test_key_0123456789';

  it('forwards WIRESEAL_SELFHOST_API_KEY via buildStandaloneBindings', () => {
    const bindings = buildStandaloneBindings({
      WIRESEAL_SELFHOST_API_KEY: SELFHOST_KEY,
    });
    expect(bindings.WIRESEAL_SELFHOST_API_KEY).toBe(SELFHOST_KEY);
    expect(bindings.ENVIRONMENT).toBe('production');
    expect(bindings.RECEIPT_STORE_DRIVER).toBe('memory');
  });

  it('passes through supported environment bindings without importing operator keys', () => {
    const settings = {
      CF_ACCOUNT_ID: 'test-account', CF_AE_API_TOKEN: 'test-token', KADO_OAUTH_CLIENT_SECRET: 'test',
      USER_DEFAULT_RPD: '25', USER_DEFAULT_TPD: '1024', TLOG_ORIGIN: 'custom/log',
      WIRESEAL_ED25519_PREVIOUS_PUBLIC_KEYS_JSON: '[]', NVIDIA_NIM_BASE_URL: 'https://proxy.test/v1',
      OPENROUTER_BASE_URL: 'https://other.test/v1',
    };
    const env = buildStandaloneBindings({ ...settings, OPENROUTER_API_KEY: 'forbidden' });
    expect(env).toMatchObject(settings);
    expect(env).not.toHaveProperty('OPENROUTER_API_KEY');
  });

  it('authenticates Bearer and x-api-key requests against WIRESEAL_SELFHOST_API_KEY without KV or Postgres', async () => {
    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          id: 'chatcmpl-selfhost',
          object: 'chat.completion',
          created: 1798200000,
          model: 'google/gemma-4-31b-it:free',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'hello from railway selfhost' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 5, completion_tokens: 4, total_tokens: 9 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const app = createGatewayApp({ fetchImpl: mockFetch });
    const env = buildStandaloneBindings({
      WIRESEAL_SELFHOST_API_KEY: SELFHOST_KEY,
      WIRESEAL_ORIGIN: 'wireseal.up.railway.app/transparency/v1',
    });

    // 1. Wrong key -> 401
    const badRes = await app.request(
      'http://wireseal.up.railway.app/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer wrong_key_that_should_fail_0000',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-31b-it:free',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
    );
    expect(badRes.status).toBe(401);

    // 2. Valid self-host Bearer key + stateless X-Provider-Key -> 200 + Ed25519 signature
    const okRes = await app.request(
      'http://wireseal.up.railway.app/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${SELFHOST_KEY}`,
          'X-Provider-Key': 'sk-or-v1-test-byok-key-123456',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-31b-it:free',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('X-Wireseal-Signature')).toBeTruthy();
    expect(okRes.headers.get('X-Wireseal-Receipt-Id')).toMatch(/^rcpt_/);
  });

  it('ignores short (<16 char) WIRESEAL_SELFHOST_API_KEY values to prevent weak secrets', async () => {
    const app = createGatewayApp();
    const env = buildStandaloneBindings({
      WIRESEAL_SELFHOST_API_KEY: 'too-short',
    });
    const res = await app.request(
      'http://wireseal.up.railway.app/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer too-short',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-31b-it:free',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
    );
    expect(res.status).toBe(401);
  });
});
