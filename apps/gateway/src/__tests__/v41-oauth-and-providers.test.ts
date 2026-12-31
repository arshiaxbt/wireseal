// SPDX-License-Identifier: AGPL-3.0-only
import {
  decryptSecret,
  encryptSecret,
  WIRESEAL_HEADERS,
  type QuotaSource,
} from '@wireseal/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGatewayApp } from '../index.js';
import {
  CLOUDFLARE_OAUTH_TOKEN_URL,
  KADO_OAUTH_TOKEN_URL,
  KILO_OAUTH_TOKEN_URL,
  KV_ENCRYPTED_CREDS_PREFIX,
  mapCredentialTypeToQuotaSource,
  resolveStatelessQuotaSource,
  resetAuthCachesForTests,
  resolveAllUserProviderCredentials,
  type StoredOAuthEnvelope,
} from '../lib/auth.js';
import {
  fetchLiveMultiProviderCatalogSync,
  resetCatalogSyncCacheForTests,
  SYNCED_CATALOG_PROVIDERS,
} from '../lib/catalog-sync.js';
import { QuotaCoordinatorDO, resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { resetModelStatusCacheForTests } from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import {
  AIHORDE_CLIENT_AGENT,
  invokeOpenAiCompat,
  type OpenAiCompatProviderId,
} from '../lib/upstreams/openai-compat.js';
import {
  createBaseTestEnv,
  createSqliteDoState,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

interface RecordedSqlUpdate {
  id: string;
  provider: string;
  kind: string;
  ciphertext: string;
  iv: string;
  tag: string;
  original_iv: string;
}

const recordedSqlUpdates: RecordedSqlUpdate[] = [];
const leases = new Set<string>();

vi.mock('@wireseal/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wireseal/db')>();
  const fakeSqlClient = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join('?');
    if (query.trimStart().startsWith('INSERT INTO verification')) {
      const requested = JSON.parse(String(values[1])) as { id: string }[];
      return requested.flatMap(({ id }) => {
        if (leases.has(id) || recordedSqlUpdates.some((row) => row.id === id)) return [];
        leases.add(id);
        return [{ id: `oauth-refresh-lease:${id}` }];
      });
    }
    if (query.includes('UPDATE user_provider_credentials')) {
      const updates = JSON.parse(String(values[0])) as RecordedSqlUpdate[];
      for (const update of updates) leases.delete(update.id);
      recordedSqlUpdates.push(...updates);
      return updates.map((update) => ({ ...update, generation: String(recordedSqlUpdates.length) }));
    }
    return [...leases].map((id) => ({ id }));
  };
  const db = () => ({
    $client: fakeSqlClient,
    query: { userProviderCredentials: { findMany: async () => recordedSqlUpdates.map((row) => ({
      ...row, credentialType: row.kind, authTag: row.tag, keyLabel: 'primary', createdAt: new Date(),
    })) } },
  });
  return { ...actual, createNeonHttpDb: db, createHyperdriveDb: db };
});

function makeOkCompletion(model: string, content = 'ok'): Response {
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
      usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

describe('Wireseal V4.1 — 41 Free Providers, OAuth 2.1 Single-Flight Rotating Refresh, Strict ZDR & Media Endpoints', () => {
  afterEach(() => { vi.useRealTimers(); });
  beforeEach(() => {
    leases.clear();
    recordedSqlUpdates.length = 0;
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetModelStatusCacheForTests();
    resetSigningKeyCacheForTests();
  });

  it('attributes only actual anonymous pool requests to zero-signup quota', () => {
    for (const pool of ['aihorde', 'blockrun', 'kilo-gateway'] as const) {
      expect(resolveStatelessQuotaSource(pool, crypto.randomUUID(), 'zero-signup-cloud')).toBe('byok');
    }
    expect(resolveStatelessQuotaSource('kilo-gateway', ' KEYLESS ', 'oauth-kilo')).toBe('zero-signup-cloud');
    expect(resolveStatelessQuotaSource('aihorde', '0000000000', 'byok')).toBe('zero-signup-cloud');
    expect(resolveStatelessQuotaSource('groq', crypto.randomUUID(), 'oauth-kado')).toBe('byok');
    expect(resolveStatelessQuotaSource('kado', crypto.randomUUID(), 'oauth-kado')).toBe('oauth-kado');
  });

  it('dispatches ALL 21 new V4.1 OpenAI-compat providers to exact endpoints with provider-specific guardrails', async () => {
    const nowMs = Date.parse('2026-12-23T12:00:00.000Z');
    const specs: ReadonlyArray<{
      provider: OpenAiCompatProviderId;
      expectedUrl: string;
      model: string;
      apiKey: string;
    }> = [
      { provider: 'coarena', expectedUrl: 'https://coarena.ai/api/v1/chat/completions', model: 'gpt-6-2-sol', apiKey: 'coarena_key_1' },
      { provider: 'kado', expectedUrl: 'https://api.kado.so/v1/chat/completions', model: 'kado', apiKey: 'kado_live_test_1' },
      { provider: 'aihorde', expectedUrl: 'https://oai.aihorde.net/v1/chat/completions', model: 'Qwen/Qwen4-35B-A3B', apiKey: '0000000000' },
      { provider: 'blockrun', expectedUrl: 'https://blockrun.ai/api/v1/chat/completions', model: 'nvidia/nemotron-3-ultra-550b', apiKey: 'keyless' },
      { provider: 'munito', expectedUrl: 'https://api.munito.ai/inference/v1/chat/completions', model: 'deepseek-ai/deepseek-v4.1-flash-1214', apiKey: 'munito_key_1' },
      { provider: 'tokenrouter', expectedUrl: 'https://api.tokenrouter.com/v1/chat/completions', model: 'deepseek/deepseek-v4.1-flash-1214-free', apiKey: 'tr_key_1' },
      { provider: 'dl-new', expectedUrl: 'https://api.dl.new/v1/chat/completions', model: 'deepseek/deepseek-v4.1-flash-1214', apiKey: 'dlnew_key_1' },
      { provider: 'kitani', expectedUrl: 'https://api.kitani.ai/v1/chat/completions', model: 'qwen/qwen4-35b-a3b', apiKey: 'sk_kitani_test_1' },
      { provider: 'tokenharbor', expectedUrl: 'https://tokenharbor.ai/v1/chat/completions', model: 'mimo-v2.6-flash:free', apiKey: 'thk_live_test_1' },
      { provider: 'zro', expectedUrl: 'https://zro.moonmath.ai/v1/chat/completions', model: 'deepseek-v4.1-flash', apiKey: 'zro_key_1' },
      { provider: 'waterfall', expectedUrl: 'https://api.getwaterfall.org/v1/chat/completions', model: 'glm-5.3-free', apiKey: 'wf_key_1' },
      { provider: 'llmtr', expectedUrl: 'https://llmtr.com/v1/chat/completions', model: 'evren/deepseek-v4.1-flash-tr', apiKey: 'llmtr_key_1' },
      { provider: 'gonka', expectedUrl: 'https://proxy.gonkabroker.com/v1/chat/completions', model: 'DeepSeek-V4-Flash-0731', apiKey: 'gonka_key_1' },
      { provider: 'runcrate', expectedUrl: 'https://api.runcrate.ai/v1/chat/completions', model: 'DeepSeek-V4.1-Flash', apiKey: 'rc_live_test_1' },
      { provider: 'routeway', expectedUrl: 'https://api.routeway.ai/v1/chat/completions', model: 'gemma-4-26b-a4b-it-luminous:free', apiKey: 'rw_key_1' },
      { provider: 'merkium', expectedUrl: 'https://chat.merkium.nl/api/v1/chat/completions', model: 'charon-1.2', apiKey: 'merkium_key_1' },
      { provider: 'opentyphoon', expectedUrl: 'https://api.opentyphoon.ai/v1/chat/completions', model: 'typhoon-v2.5-30b-a3b-instruct', apiKey: 'typhoon_key_1' },
      { provider: 'plugsky', expectedUrl: 'https://api.plugsky.com/v1/chat/completions', model: 'plugsky-micro', apiKey: 'plugsky_key_1' },
      { provider: 'malibu', expectedUrl: 'https://api.malibu.tech/v1/chat/completions', model: 'glm-5.3-flash', apiKey: 'malibu_key_1' },
      { provider: 'synap402', expectedUrl: 'https://synap402.com/v1/chat/completions', model: 'qwen3-coder-30b', apiKey: 'synap_key_1' },
      { provider: 'moondream', expectedUrl: 'https://api.moondream.ai/v1/chat/completions', model: 'moondream/moondream3-preview', apiKey: 'md_key_1' },
    ];

    expect(specs).toHaveLength(21);

    for (const spec of specs) {
      let seenUrl = '';
      let seenHeaders = new Headers();
      let sentBody: Record<string, unknown> = {};

      const res = await invokeOpenAiCompat({
        provider: spec.provider,
        upstreamModelId: spec.model,
        servedModelId: spec.model,
        apiKey: spec.apiKey,
        userId: 'user_v41_matrix',
        maxOutputTokens: 16_384,
        request: {
          model: spec.model,
          messages: [
            { role: 'developer', content: 'Be precise.' },
            { role: 'user', content: 'Hello V4.1' },
          ],
          stream: false,
          max_tokens: 1024,
        },
        fetchImpl: async (input, init) => {
          seenUrl = String(input);
          seenHeaders = new Headers(init?.headers);
          sentBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          return makeOkCompletion(spec.model, `ok from ${spec.provider}`);
        },
        nowMs,
      });

      expect(res.stream, spec.provider).toBe(false);
      expect(seenUrl, spec.provider).toBe(spec.expectedUrl);
      if (spec.provider === 'blockrun') {
        expect(seenHeaders.get('authorization'), 'blockrun keyless omits Authorization').toBeNull();
      } else {
        expect(seenHeaders.get('authorization'), spec.provider).toBe(`Bearer ${spec.apiKey}`);
      }
      if (spec.provider === 'aihorde') {
        expect(seenHeaders.get('client-agent')).toBe(AIHORDE_CLIENT_AGENT);
      }
      if (spec.provider === 'kado') {
        expect(seenHeaders.get('x-kado-web-search')).toBe('off');
        expect(typeof sentBody.safety_identifier).toBe('string');
        expect(String(sentBody.safety_identifier)).toMatch(/^ws_[a-f0-9]{32}$/);
        expect(String(sentBody.safety_identifier)).not.toContain('user_v41_matrix');
      }
    }
  });

  it('enforces CoArena GPT-6 routing + strict :zdr 422 rejection, AI Horde max_tokens>=16 & Client-Agent, BlockRun keyless omission, Kado safety_identifier/web-search, and Munito ZDR', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_v41_routing_key_1';
    const userId = 'user_v41_routing_1';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v41_1', userId });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const nowMs = Date.parse('2026-12-23T12:05:00.000Z');

    const capturedCalls: Array<{
      url: string;
      headers: Headers;
      body: Record<string, unknown>;
    }> = [];

    const app = createGatewayApp({
      now: () => nowMs,
      resolveUserCredentials: async () => [
        { provider: 'malibu', keyLabel: 'primary', apiKey: 'malibu_test_0001', quotaSource: 'byok' },
        { provider: 'aihorde', keyLabel: 'primary', apiKey: '0000000000', quotaSource: 'zero-signup-cloud' },
        { provider: 'blockrun', keyLabel: 'primary', apiKey: 'keyless', quotaSource: 'zero-signup-cloud' },
        { provider: 'kado', keyLabel: 'primary', apiKey: 'kado_live_workspace_1', quotaSource: 'byok' },
        { provider: 'munito', keyLabel: 'primary', apiKey: 'munito_eu_zdr_key_1', quotaSource: 'byok' },
      ],
      fetchImpl: async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        capturedCalls.push({ url, headers, body });
        return makeOkCompletion(String(body.model ?? 'ok'), `response from ${url}`);
      },
    });

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. Malibu GPT-6 Luna routing succeeds when ZDR is not enforced
    const malibuRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai/gpt-6-luna',
          messages: [{ role: 'user', content: 'Solve this architecture problem.' }],
        }),
      },
      env,
    );
    expect(malibuRes.status).toBe(200);
    expect(malibuRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('malibu');
    expect(malibuRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('openai/gpt-6-luna');
    expect(malibuRes.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();
    expect(capturedCalls.at(-1)?.url).toBe('https://api.malibu.tech/v1/chat/completions');
    expect(capturedCalls.at(-1)?.body.model).toBe('gpt-6-luna-free');

    // 2. Malibu GPT-6 Luna strictly fails closed (HTTP 422) under :zdr modifier!
    const malibuZdrRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai/gpt-6-luna:zdr',
          messages: [{ role: 'user', content: 'Must never hit Malibu under ZDR.' }],
        }),
      },
      env,
    );
    expect(malibuZdrRes.status).toBe(422);
    const malibuZdrBody = (await malibuZdrRes.json()) as { error: { code: string } };
    expect(malibuZdrBody.error.code).toBe('zdr_route_unavailable');

    // 3. `upstream-logs-no-train` (Kado & Runcrate & AI Horde) MUST ALSO fail closed with HTTP 422 under :zdr!
    const logsNoTrainZdrRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.ZDR_ONLY]: 'true',
          [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'kado',
        },
        body: JSON.stringify({
          model: 'deepseek/deepseek-v4.1-flash-1017',
          messages: [{ role: 'user', content: 'Only Kado (upstream-logs-no-train) is allowed.' }],
        }),
      },
      env,
    );
    expect(logsNoTrainZdrRes.status).toBe(422);
    expect(((await logsNoTrainZdrRes.json()) as { error: { code: string } }).error.code).toBe(
      'zdr_route_unavailable',
    );

    const flashNextZdrRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'qwen/qwen3.8-flash-next:zdr',
          messages: [{ role: 'user', content: 'No ZDR routes exist on this model.' }],
        }),
      },
      env,
    );
    expect(flashNextZdrRes.status).toBe(422);

    // 4. AI Horde: clamps max_tokens < 16 -> 16, defaults omitted max_tokens -> 512, sends Client-Agent!
    const hordeSmallMaxRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'aihorde',
        },
        body: JSON.stringify({
          model: 'qwen/qwen4-35b-a3b',
          max_tokens: 4,
          messages: [{ role: 'user', content: 'Tiny max_tokens check' }],
        }),
      },
      env,
    );
    expect(hordeSmallMaxRes.status).toBe(200);
    expect(hordeSmallMaxRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('aihorde');
    expect(hordeSmallMaxRes.headers.get(WIRESEAL_HEADERS.QUOTA_SOURCE)).toBe('zero-signup-cloud');
    expect(capturedCalls.at(-1)?.url).toBe('https://oai.aihorde.net/v1/chat/completions');
    expect(capturedCalls.at(-1)?.body.max_tokens).toBe(16);
    expect(capturedCalls.at(-1)?.headers.get('client-agent')).toBe(AIHORDE_CLIENT_AGENT);
    expect(capturedCalls.at(-1)?.headers.get('authorization')).toBe('Bearer 0000000000');

    const hordeDefaultMaxRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'aihorde',
        },
        body: JSON.stringify({
          model: 'qwen/qwen4-35b-a3b',
          messages: [{ role: 'user', content: 'Omitted max_tokens check' }],
        }),
      },
      env,
    );
    expect(hordeDefaultMaxRes.status).toBe(200);
    expect(capturedCalls.at(-1)?.body.max_tokens).toBe(512);

    // 5. BlockRun: keyless credential COMPLETELY OMITS Authorization header!
    const blockrunRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'blockrun',
        },
        body: JSON.stringify({
          model: 'thinkingmachines/inkling-2-small',
          messages: [{ role: 'user', content: 'Keyless BlockRun call' }],
        }),
      },
      env,
    );
    expect(blockrunRes.status).toBe(200);
    expect(blockrunRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('blockrun');
    expect(blockrunRes.headers.get(WIRESEAL_HEADERS.QUOTA_SOURCE)).toBe('zero-signup-cloud');
    expect(capturedCalls.at(-1)?.url).toBe('https://blockrun.ai/api/v1/chat/completions');
    expect(capturedCalls.at(-1)?.headers.has('authorization')).toBe(false);

    // BlockRun with empty string apiKey directly in invokeOpenAiCompat also omits Authorization
    let emptyBlockRunAuth: string | null = 'should-be-omitted';
    await invokeOpenAiCompat({
      provider: 'blockrun',
      upstreamModelId: 'thinkingmachines/inkling-2-small',
      servedModelId: 'thinkingmachines/inkling-2-small',
      apiKey: '',
      request: {
        model: 'thinkingmachines/inkling-2-small',
        messages: [{ role: 'user', content: 'empty keyless' }],
        stream: false,
      },
      fetchImpl: async (_url, init) => {
        emptyBlockRunAuth = new Headers(init?.headers).get('authorization');
        return makeOkCompletion('thinkingmachines/inkling-2-small');
      },
      nowMs,
    });
    expect(emptyBlockRunAuth).toBeNull();

    // 6. Kado: deterministic opaque hashed safety_identifier + x-kado-web-search: off by default,
    //    and honors explicit caller safety_identifier + x-kado-web-search: on
    const kadoDefaultRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'kado',
        },
        body: JSON.stringify({
          model: 'deepseek/deepseek-v4.1-flash-1017',
          messages: [{ role: 'user', content: 'Default Kado call' }],
        }),
      },
      env,
    );
    expect(kadoDefaultRes.status).toBe(200);
    expect(kadoDefaultRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('kado');
    const kadoCall1 = capturedCalls.at(-1)!;
    expect(kadoCall1.url).toBe('https://api.kado.so/v1/chat/completions');
    expect(kadoCall1.headers.get('x-kado-web-search')).toBe('off');
    expect(String(kadoCall1.body.safety_identifier)).toMatch(/^ws_[a-f0-9]{32}$/);
    expect(String(kadoCall1.body.safety_identifier)).not.toContain(userId);

    const kadoExplicitRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'kado',
          'x-kado-web-search': 'on',
        },
        body: JSON.stringify({
          model: 'deepseek/deepseek-v4.1-flash-1017',
          safety_identifier: 'caller_opaque_handle_99',
          messages: [{ role: 'user', content: 'Kado with explicit search & safety id' }],
        }),
      },
      env,
    );
    expect(kadoExplicitRes.status).toBe(200);
    expect(capturedCalls.at(-1)?.headers.get('x-kado-web-search')).toBe('on');
    expect(capturedCalls.at(-1)?.body.safety_identifier).toBe('caller_opaque_handle_99');

    // 7. Munito (documented synchronous EU ZDR): routes cleanly under :zdr without ever sending store/background/overflow!
    const munitoZdrRes = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'deepseek/deepseek-v4.1-flash-1214:zdr',
          messages: [{ role: 'user', content: 'Munito default synchronous EU ZDR inference' }],
        }),
      },
      env,
    );
    expect(munitoZdrRes.status).toBe(200);
    expect(munitoZdrRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('munito');
    expect(munitoZdrRes.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('true');
    expect(capturedCalls.at(-1)?.url).toBe('https://api.munito.ai/inference/v1/chat/completions');
    expect(capturedCalls.at(-1)?.body.model).toBe('deepseek-ai/deepseek-v4.1-flash-1214');
    expect(capturedCalls.at(-1)?.body).not.toHaveProperty('store');
    expect(capturedCalls.at(-1)?.body).not.toHaveProperty('background');
    expect(capturedCalls.at(-1)?.body).not.toHaveProperty('overflow');

    // Non-ZDR DeepSeek pool (tokenrouter) MUST still fail closed (HTTP 422) when pinned with :zdr
    const tokenRouterZdrBlocked = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_ONLY]: 'tokenrouter',
        },
        body: JSON.stringify({
          model: 'deepseek/deepseek-v4.1-flash-1214:zdr',
          messages: [{ role: 'user', content: 'TokenRouter is non-ZDR and must fail closed on :zdr' }],
        }),
      },
      env,
    );
    expect(tokenRouterZdrBlocked.status).toBe(422);
  });

  it('decrypts Kilo OAuth 2.1 StoredOAuthEnvelope and performs single-flight atomic rotating refresh (issued_tokens[] extraction + DB persistence + KV invalidation)', async () => {
    const kv = new MockKVNamespace();
    const masterKey = Buffer.alloc(32, 0x4b).toString('base64');
    const userId = 'user_kilo_oauth_1';
    const nowMs = Date.parse('2026-12-23T12:30:00.000Z');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(nowMs);
    const aad = `${userId}:kilo-gateway`;

    // 1. Fresh non-expired envelope returns accessToken directly with 0 token endpoint calls
    const freshEnvelope: StoredOAuthEnvelope = {
      __wiresealOAuth: 1,
      provider: 'kilo-gateway',
      accessToken: 'kilo_jwt_fresh_1',
      refreshToken: 'kilo_rt_1',
      expiresAtMs: nowMs + 600_000, // +10 min (> 60s skew)
      clientId: 'https://wireseal.dev/oauth/kilo-client.json',
      resource: 'https://ai-gateway.kilo.ai',
      scope: 'kilo-gateway:inference',
    };
    const encFresh = await encryptSecret(JSON.stringify(freshEnvelope), masterKey, aad);
    kv.seed(
      `${KV_ENCRYPTED_CREDS_PREFIX}${userId}`,
      JSON.stringify({
        version: 1,
        generation: '0',
        rows: [
          {
            id: 'cred_kilo-gateway',
            provider: 'kilo-gateway',
            keyLabel: 'primary',
            credentialType: 'oauth-kilo',
            ciphertext: encFresh.ciphertext,
            iv: encFresh.iv,
            authTag: encFresh.authTag,
            expiresAt: null,
            createdAtMs: nowMs - 10_000,
          },
        ],
      }),
    );

    let refreshCallCount = 0;
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
      DATABASE_URL: 'postgres://wireseal:test@neon.local/wireseal',
    });
    const principal = {
      userId,
      apiKeyId: 'key_kilo_1',
      isPlayground: false,
      isLiveProof: false,
      zdrOnly: false,
    };

    const freshResolved = await resolveAllUserProviderCredentials({
      principal,
      env,
      nowMs,
      fetchImpl: async () => {
        refreshCallCount++;
        throw new Error('Should not refresh non-expired envelope');
      },
    });
    expect(refreshCallCount).toBe(0);
    expect(freshResolved.get('kilo-gateway')?.[0]?.apiKey).toBe('kilo_jwt_fresh_1');
    expect(freshResolved.get('kilo-gateway')?.[0]?.quotaSource).toBe('oauth-kilo');

    // 2. Expired Kilo envelope + 4 concurrent callers -> SINGLE-FLIGHT refresh (EXACTLY 1 POST to uts.kiloapps.io/token!)
    resetAuthCachesForTests();
    recordedSqlUpdates.length = 0;

    const expiredEnvelope: StoredOAuthEnvelope = {
      __wiresealOAuth: 1,
      provider: 'kilo-gateway',
      accessToken: 'kilo_jwt_stale_0',
      refreshToken: 'kilo_rt_single_use_old',
      expiresAtMs: nowMs + 30_000, // Within 60s skew window -> must refresh!
      clientId: 'https://wireseal.dev/oauth/kilo-client.json',
      resource: 'https://ai-gateway.kilo.ai',
      scope: 'kilo-gateway:inference',
    };
    const encExpired = await encryptSecret(JSON.stringify(expiredEnvelope), masterKey, aad);
    kv.seed(
      `${KV_ENCRYPTED_CREDS_PREFIX}${userId}`,
      JSON.stringify({
        version: 1,
        generation: '0',
        rows: [
          {
            id: 'cred_kilo-gateway',
            provider: 'kilo-gateway',
            keyLabel: 'primary',
            credentialType: 'oauth-kilo',
            ciphertext: encExpired.ciphertext,
            iv: encExpired.iv,
            authTag: encExpired.authTag,
            expiresAt: new Date(nowMs - 5_000).toISOString(), // Even if DB row expiresAt passed, envelope refreshes!
            createdAtMs: nowMs - 3_600_000,
          },
        ],
      }),
    );

    let capturedTokenUrl = '';
    let capturedForm = new URLSearchParams();
    let capturedAuthHeader: string | null = 'unset';

    const mockRefreshFetch: typeof globalThis.fetch = async (input, init) => {
      refreshCallCount++;
      capturedTokenUrl = String(input);
      capturedForm = new URLSearchParams(String(init?.body ?? ''));
      capturedAuthHeader = new Headers(init?.headers).get('authorization');
      // Yield a tick so all 4 concurrent callers contend for the same database lease.
      await new Promise((r) => setTimeout(r, 15));
      return new Response(
        JSON.stringify({
          access_token: 'kilo_top_level_non_inference_token',
          refresh_token: 'kilo_rt_rotated_new_2',
          expires_in: 1800,
          issued_tokens: [
            { scope: 'kilo-gateway:profile', access_token: 'kilo_profile_jwt', expires_in: 1800 },
            { scope: 'kilo-gateway:inference', access_token: 'kilo_inference_jwt_fresh_2', expires_in: 3600 },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const deleteCountBefore = kv.deleteCount;
    const concurrentResults = await Promise.all([
      resolveAllUserProviderCredentials({ principal, env, nowMs, fetchImpl: mockRefreshFetch }),
      resolveAllUserProviderCredentials({ principal, env, nowMs, fetchImpl: mockRefreshFetch }),
      resolveAllUserProviderCredentials({ principal, env, nowMs, fetchImpl: mockRefreshFetch }),
      resolveAllUserProviderCredentials({ principal, env, nowMs, fetchImpl: mockRefreshFetch }),
    ]);

    expect(refreshCallCount).toBe(1);
    expect(capturedTokenUrl).toBe(KILO_OAUTH_TOKEN_URL);
    expect(capturedAuthHeader).toBeNull();
    expect(capturedForm.get('grant_type')).toBe('refresh_token');
    expect(capturedForm.get('client_id')).toBe('https://wireseal.dev/oauth/kilo-client.json');
    expect(capturedForm.get('refresh_token')).toBe('kilo_rt_single_use_old');
    expect(capturedForm.get('scope')).toBe('kilo-gateway:inference');
    expect(capturedForm.get('resource')).toBe('https://ai-gateway.kilo.ai');

    // All 4 concurrent callers received the inference JWT extracted from issued_tokens[]
    for (const resMap of concurrentResults) {
      expect(resMap.get('kilo-gateway')?.[0]?.apiKey).toBe('kilo_inference_jwt_fresh_2');
      expect(resMap.get('kilo-gateway')?.[0]?.quotaSource).toBe('oauth-kilo');
    }

    // Atomically persisted re-encrypted envelope to Neon DB + invalidated KV cache!
    expect(recordedSqlUpdates).toHaveLength(1);
    const { ciphertext: newCiphertext, iv: newIv, tag: newAuthTag } = recordedSqlUpdates[0]!;
    expect(recordedSqlUpdates[0]).toMatchObject({
      id: 'cred_kilo-gateway', provider: 'kilo-gateway', original_iv: encExpired.iv, kind: 'oauth-kilo',
    });

    const persistedPlaintext = await decryptSecret(
      { algorithm: 'AES-256-GCM', ciphertext: newCiphertext, iv: newIv, authTag: newAuthTag },
      masterKey,
      aad,
    );
    const persistedEnvelope = JSON.parse(persistedPlaintext) as StoredOAuthEnvelope;
    expect(persistedEnvelope).toMatchObject({
      __wiresealOAuth: 1,
      provider: 'kilo-gateway',
      accessToken: 'kilo_inference_jwt_fresh_2',
      refreshToken: 'kilo_rt_rotated_new_2',
      expiresAtMs: nowMs + 3_600_000,
    });
    expect(kv.deleteCount).toBe(deleteCountBefore + 1);
  });

  it('refreshes Cloudflare Workers AI (preserving refreshToken + accountId:accessToken format) & Kado OAuth envelopes and maps all 11 QuotaSource values cleanly', async () => {
    const kv = new MockKVNamespace();
    const masterKey = Buffer.alloc(32, 0x3c).toString('base64');
    const userId = 'user_cf_kado_oauth_1';
    const cfAccountId = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const nowMs = Date.parse('2026-12-23T12:40:00.000Z');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(nowMs);

    const cfEnv: StoredOAuthEnvelope = {
      __wiresealOAuth: 1,
      provider: 'cloudflare-workers-ai',
      accessToken: 'cf_old_tok',
      refreshToken: 'cf_sticky_rt_1',
      expiresAtMs: nowMs - 10_000,
      clientId: 'cf_client_id_123',
      accountId: cfAccountId,
    };
    const kadoEnv: StoredOAuthEnvelope = {
      __wiresealOAuth: 1,
      provider: 'kado',
      accessToken: 'kado_old_tok',
      refreshToken: 'kado_rt_1',
      expiresAtMs: nowMs - 5_000,
      clientId: 'kado_client_id_456',
    };

    const [encCf, encKado] = await Promise.all([
      encryptSecret(JSON.stringify(cfEnv), masterKey, `${userId}:cloudflare-workers-ai`),
      encryptSecret(JSON.stringify(kadoEnv), masterKey, `${userId}:kado`),
    ]);

    kv.seed(
      `${KV_ENCRYPTED_CREDS_PREFIX}${userId}`,
      JSON.stringify({
        version: 1,
        generation: '0',
        rows: [
          {
            id: 'cred_cloudflare-workers-ai',
            provider: 'cloudflare-workers-ai',
            keyLabel: 'primary',
            credentialType: 'oauth-cloudflare',
            ciphertext: encCf.ciphertext,
            iv: encCf.iv,
            authTag: encCf.authTag,
            expiresAt: null,
            createdAtMs: nowMs - 10_000,
          },
          {
            id: 'cred_kado',
            provider: 'kado',
            keyLabel: 'primary',
            credentialType: 'oauth-kado',
            ciphertext: encKado.ciphertext,
            iv: encKado.iv,
            authTag: encKado.authTag,
            expiresAt: null,
            createdAtMs: nowMs - 9_000,
          },
        ],
      }),
    );

    const seenRefreshForms = new Map<string, URLSearchParams>();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
      DATABASE_URL: 'postgres://wireseal:test@neon.local/wireseal',
      CLOUDFLARE_OAUTH_CLIENT_SECRET: 'cf_secret_xyz',
    });

    const resolved = await resolveAllUserProviderCredentials({
      principal: {
        userId,
        apiKeyId: 'key_cf_kado_1',
        isPlayground: false,
        isLiveProof: false,
        zdrOnly: false,
      },
      env,
      nowMs,
      fetchImpl: async (input, init) => {
        const url = String(input);
        seenRefreshForms.set(url, new URLSearchParams(String(init?.body ?? '')));
        if (url === CLOUDFLARE_OAUTH_TOKEN_URL) {
          // Omit refresh_token to verify old refreshToken is preserved!
          return new Response(JSON.stringify({ access_token: 'cf_fresh_tok_2', expires_in: 3600 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === KADO_OAUTH_TOKEN_URL) {
          return new Response(
            JSON.stringify({
              access_token: 'kado_fresh_tok_2',
              refresh_token: 'kado_rt_2',
              expires_in: 7200,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('Not found', { status: 404 });
      },
    });

    expect(resolved.get('cloudflare-workers-ai')?.[0]?.apiKey).toBe(`${cfAccountId}:cf_fresh_tok_2`);
    expect(resolved.get('cloudflare-workers-ai')?.[0]?.quotaSource).toBe('oauth-cloudflare');
    expect(seenRefreshForms.get(CLOUDFLARE_OAUTH_TOKEN_URL)?.get('client_secret')).toBe('cf_secret_xyz');

    expect(resolved.get('kado')?.[0]?.apiKey).toBe('kado_fresh_tok_2');
    expect(resolved.get('kado')?.[0]?.quotaSource).toBe('oauth-kado');
    expect(seenRefreshForms.get(KADO_OAUTH_TOKEN_URL)?.get('client_id')).toBe('kado_client_id_456');

    // Verify Cloudflare persisted envelope kept original refreshToken + accountId
    const cfUpdate = recordedSqlUpdates.find((u) => u.provider === 'cloudflare-workers-ai');
    expect(cfUpdate).toBeDefined();
    const cfDecrypted = JSON.parse(
      await decryptSecret(
        {
          algorithm: 'AES-256-GCM',
          ciphertext: cfUpdate!.ciphertext,
          iv: cfUpdate!.iv,
          authTag: cfUpdate!.tag,
        },
        masterKey,
        `${userId}:cloudflare-workers-ai`,
      ),
    ) as StoredOAuthEnvelope;
    expect(cfDecrypted.refreshToken).toBe('cf_sticky_rt_1');
    expect(cfDecrypted.accountId).toBe(cfAccountId);

    // Verify credentialType -> QuotaSource mapping across all V4.1 types + DO user-owned quota recognition
    const quotaMappingCases: ReadonlyArray<[string, QuotaSource]> = [
      ['oauth-openrouter', 'oauth-openrouter'],
      ['oauth-bazaarlink', 'oauth-bazaarlink'],
      ['oauth-orcarouter', 'oauth-orcarouter'],
      ['oauth-kilo', 'oauth-kilo'],
      ['oauth-cloudflare', 'oauth-cloudflare'],
      ['oauth-kado', 'oauth-kado'],
      ['zero-signup-cloud', 'zero-signup-cloud'],
      ['byok', 'byok'],
    ];
    const { state } = createSqliteDoState();
    const quotaDo = new QuotaCoordinatorDO(state, createBaseTestEnv());
    for (const [credType, expectedSource] of quotaMappingCases) {
      expect(mapCredentialTypeToQuotaSource(credType)).toBe(expectedSource);
      // Verify QuotaCoordinatorDO treats all user-owned OAuth & zero-signup-cloud sources without artificial 250K TPD cap!
      const lease = await quotaDo.acquire({
        userId: `user_qs_${expectedSource}`,
        modelId: 'deepseek/deepseek-v4.1-flash-1214',
        estimatedTokens: 1_000_000,
        quotaSource: expectedSource,
        nowMs,
      });
      expect(lease.allowed, expectedSource).toBe(true);
    }
  });

  it('syncs all 27 public /models providers (incl. all 16 new V4.1 providers) safely & non-fatally into catalog:live:v2', async () => {
    const kv = new MockKVNamespace();
    const nowMs = Date.parse('2026-12-23T12:45:00.000Z');
    const seenUrls = new Set<string>();
    let aiHordeAgentHeader: string | null = null;

    expect(SYNCED_CATALOG_PROVIDERS).toHaveLength(27);

    const syncRes = await fetchLiveMultiProviderCatalogSync({
      env: createBaseTestEnv({ GATEWAY_KV: kv }),
      nowMs,
      fetchImpl: async (input, init) => {
        const url = String(input);
        seenUrls.add(url);
        if (url === 'https://oai.aihorde.net/v1/models') {
          aiHordeAgentHeader = new Headers(init?.headers).get('client-agent');
          return new Response(JSON.stringify({ data: [{ id: 'Qwen/Qwen4-35B-A3B' }] }), { status: 200 });
        }
        if (url === 'https://coarena.ai/api/v1/models') {
          return new Response(JSON.stringify({ data: [{ id: 'gpt-6-2-sol' }] }), { status: 200 });
        }
        if (url === 'https://api.munito.ai/inference/v1/models') {
          return new Response(JSON.stringify({ data: [{ id: 'deepseek-ai/deepseek-v4.1-flash-1214' }] }), { status: 200 });
        }
        if (url === 'https://blockrun.ai/api/v1/models') {
          return new Response(
            JSON.stringify({ data: [{ id: 'thinkingmachines/inkling-2-small', billing_mode: 'free' }] }),
            { status: 200 },
          );
        }
        if (url === 'https://api.kado.so/v1/models') {
          // Simulate auth-gated /models (HTTP 401) -> stays fallback-catalog (zero false positives)
          return new Response('Unauthorized', { status: 401 });
        }
        // Simulate explicit upstream maintenance 503 on other providers -> provider-offline
        return new Response('unavailable', { status: 503 });
      },
    });

    expect(seenUrls.size).toBe(27);
    expect(aiHordeAgentHeader).toBe('wireseal:1.0:https://wireseal.dev');
    expect(syncRes.providers.coarena.ids.has('gpt-6-2-sol')).toBe(true);
    expect(syncRes.providers.aihorde.ids.has('Qwen/Qwen4-35B-A3B')).toBe(true);
    expect(syncRes.providers.munito.ids.has('deepseek-ai/deepseek-v4.1-flash-1214')).toBe(true);
    expect(syncRes.providers.blockrun.ids.has('thinkingmachines/inkling-2-small')).toBe(true);
    expect(syncRes.providers.kado.source).toBe('fallback-catalog');
    expect(syncRes.providers.vaaya.source).toBe('provider-offline');
    expect(syncRes.providers.vaaya.reason).toBe('http-503');
    expect(kv.putCount).toBe(1);
  });

  it('routes all new V4.1 media endpoints (Fish Audio TTS, Vaaya TTS/STT, CLoD Image/Video, Moondream OCR, OpenTyphoon OCR, Gonka Embeddings) with Ed25519 receipts & strict ZDR', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_v41_media_key_1';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v41_media', userId: 'user_v41_media' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const capturedMediaCalls: Array<{
      url: string;
      headers: Headers;
      bodyText: string;
      isFormData: boolean;
    }> = [];

    const app = createGatewayApp({
      resolveUserCredentials: async () => [
        { provider: 'fish-audio', keyLabel: 'primary', apiKey: 'sk-fish-test-key-1', quotaSource: 'byok' },
        { provider: 'vaaya', keyLabel: 'primary', apiKey: 'vaaya_sk_media_1', quotaSource: 'byok' },
        { provider: 'clod', keyLabel: 'primary', apiKey: 'clod_media_key_1', quotaSource: 'byok' },
        { provider: 'moondream', keyLabel: 'primary', apiKey: 'moondream_key_1', quotaSource: 'byok' },
        { provider: 'opentyphoon', keyLabel: 'primary', apiKey: 'opentyphoon_key_1', quotaSource: 'byok' },
        { provider: 'gonka', keyLabel: 'primary', apiKey: 'gonka_embed_key_1', quotaSource: 'byok' },
      ],
      fetchImpl: async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        const isFormData = init?.body instanceof FormData;
        const bodyText = isFormData ? '[FormData]' : String(init?.body ?? '');
        capturedMediaCalls.push({ url, headers, bodyText, isFormData });

        if (url === 'https://api.fish.audio/v1/tts') {
          return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x04]), {
            status: 200,
            headers: { 'Content-Type': 'audio/mpeg', 'x-request-id': 'fish-req-1' },
          });
        }
        if (url === 'https://vaaya.ai/api/llm/v1/audio/speech') {
          return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x05]), {
            status: 200,
            headers: { 'Content-Type': 'audio/mpeg', 'x-request-id': 'vaaya-tts-1' },
          });
        }
        if (url === 'https://vaaya.ai/api/llm/v1/audio/transcriptions') {
          return new Response(JSON.stringify({ text: 'Hello from Vaaya Whisper ZDR' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'x-request-id': 'vaaya-stt-1' },
          });
        }
        if (url === 'https://api.clod.io/v1/images/generations') {
          return new Response(
            JSON.stringify({ created: 1798000000, data: [{ b64_json: 'iVBORw0KGgoCLOD==' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json', 'x-request-id': 'clod-img-1' } },
          );
        }
        if (url === 'https://api.clod.io/v1/videos/generations') {
          return new Response(
            JSON.stringify({ status: 'completed', video_url: 'https://clod.invalid/v.mp4' }),
            { status: 200, headers: { 'Content-Type': 'application/json', 'x-request-id': 'clod-vid-1' } },
          );
        }
        if (url === 'https://api.moondream.ai/v1/chat/completions') {
          return new Response(
            JSON.stringify({
              choices: [{ message: { role: 'assistant', content: 'Moondream OCR: Total $0.00' } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json', 'x-request-id': 'md-ocr-1' } },
          );
        }
        if (url === 'https://api.opentyphoon.ai/v1/chat/completions') {
          return new Response(
            JSON.stringify({
              choices: [{ message: { role: 'assistant', content: 'Typhoon OCR: Invoice #4100' } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json', 'x-request-id': 'typhoon-ocr-1' } },
          );
        }
        if (url === 'https://proxy.gonkabroker.com/v1/embeddings') {
          return new Response(
            JSON.stringify({
              object: 'list',
              data: [{ object: 'embedding', index: 0, embedding: [0.12, 0.34, 0.56] }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json', 'x-request-id': 'gonka-emb-1' } },
          );
        }
        return new Response('Not found', { status: 404 });
      },
    });

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1a. Fish Audio S3 Pro Free TTS
    const fishRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'fish-audio/s3-pro-free', input: 'Hello Fish Audio!' }),
      },
      env,
    );
    expect(fishRes.status).toBe(200);
    expect(fishRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('fish-audio');
    expect(fishRes.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();
    const fishCall = capturedMediaCalls.at(-1)!;
    expect(fishCall.url).toBe('https://api.fish.audio/v1/tts');
    expect(fishCall.headers.get('authorization')).toBe('Bearer sk-fish-test-key-1');
    expect(fishCall.headers.get('model')).toBe('s3-pro-free');
    expect(JSON.parse(fishCall.bodyText)).toMatchObject({
      text: 'Hello Fish Audio!',
      format: 'mp3',
      model: 's3-pro-free',
    });

    // 1b. Fish Audio strictly fails closed 422 under ZDR (upstream-logs-no-train != zdr)
    const fishZdrRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.ZDR_ONLY]: 'true',
        },
        body: JSON.stringify({ model: 'fish-audio/s3-pro-free', input: 'Blocked by ZDR' }),
      },
      env,
    );
    expect(fishZdrRes.status).toBe(422);
    expect(((await fishZdrRes.json()) as { error: { code: string } }).error.code).toBe(
      'zdr_route_unavailable',
    );

    // 2. Vaaya Kokoro 82M TTS (maps generic 'alloy' -> 'af_heart')
    const vaayaTtsRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'vaaya/kokoro-82m', input: 'Hello Kokoro', voice: 'alloy' }),
      },
      env,
    );
    expect(vaayaTtsRes.status).toBe(200);
    expect(vaayaTtsRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');
    expect(vaayaTtsRes.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('false');
    expect(capturedMediaCalls.at(-1)?.url).toBe('https://vaaya.ai/api/llm/v1/audio/speech');
    expect(JSON.parse(capturedMediaCalls.at(-1)!.bodyText)).toMatchObject({
      model: 'hexgrad/kokoro-82m:free',
      input: 'Hello Kokoro',
      voice: 'af_heart',
    });

    // 3. Vaaya Whisper Large v3 Turbo STT
    const sttForm = new FormData();
    sttForm.append('file', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/mpeg' }), 'voice.mp3');
    sttForm.append('model', 'openai/whisper-large-v3-turbo');
    const vaayaSttRes = await app.request(
      'http://api.wireseal.dev/v1/audio/transcriptions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}` },
        body: sttForm,
      },
      env,
    );
    expect(vaayaSttRes.status).toBe(200);
    expect(vaayaSttRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');
    expect(capturedMediaCalls.at(-1)?.url).toBe('https://vaaya.ai/api/llm/v1/audio/transcriptions');
    expect(((await vaayaSttRes.json()) as { text: string }).text).toBe('Hello from Vaaya Whisper ZDR');

    // 4. CLoD Image Generation (FLUX.2 [dev])
    const clodImgRes = await app.request(
      'http://api.wireseal.dev/v1/images/generations',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'black-forest-labs/flux-2-dev', prompt: 'brutalist glass prism' }),
      },
      env,
    );
    expect(clodImgRes.status).toBe(200);
    expect(clodImgRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('clod');
    expect(capturedMediaCalls.at(-1)?.url).toBe('https://api.clod.io/v1/images/generations');
    expect(((await clodImgRes.json()) as { data: Array<{ b64_json: string }> }).data[0]?.b64_json).toBe(
      'iVBORw0KGgoCLOD==',
    );

    // 5. CLoD Video Generation (NVIDIA Cosmos 3 -> CLoD route)
    const clodVidRes = await app.request(
      'http://api.wireseal.dev/v1/videos/generations',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'nvidia/cosmos-3', prompt: 'ocean waves at sunset' }),
      },
      env,
    );
    expect(clodVidRes.status).toBe(200);
    expect(clodVidRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('clod');
    expect(capturedMediaCalls.at(-1)?.url).toBe('https://api.clod.io/v1/videos/generations');
    expect(((await clodVidRes.json()) as { status: string }).status).toBe('completed');

    // 6. Moondream OCR (documented direct ZDR)
    const mdOcrRes = await app.request(
      'http://api.wireseal.dev/v1/ocr',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'moondream/moondream3.1-9b-a2b:zdr',
          image_url: 'data:image/png;base64,AAAA',
        }),
      },
      env,
    );
    expect(mdOcrRes.status).toBe(200);
    expect(mdOcrRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('moondream');
    expect(mdOcrRes.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('true');
    expect(capturedMediaCalls.at(-1)?.url).toBe('https://api.moondream.ai/v1/chat/completions');
    expect(((await mdOcrRes.json()) as { text: string }).text).toBe('Moondream OCR: Total $0.00');

    // 7. OpenTyphoon OCR
    const typhoonOcrRes = await app.request(
      'http://api.wireseal.dev/v1/ocr',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'opentyphoon/typhoon-ocr-v1.5',
          image_url: 'data:image/png;base64,BBBB',
        }),
      },
      env,
    );
    expect(typhoonOcrRes.status).toBe(200);
    expect(typhoonOcrRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('opentyphoon');
    expect(capturedMediaCalls.at(-1)?.url).toBe('https://api.opentyphoon.ai/v1/chat/completions');
    expect(((await typhoonOcrRes.json()) as { text: string }).text).toBe('Typhoon OCR: Invoice #4100');

    // 8. Gonka mismatched BAAI/bge-m3 route on qwen/qwen3-embedding-8b:free is strictly removed (400!)
    const gonkaEmbRes = await app.request(
      'http://api.wireseal.dev/v1/embeddings',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'gonka',
        },
        body: JSON.stringify({
          model: 'qwen/qwen3-embedding-8b:free',
          input: 'decentralized vector search',
        }),
      },
      env,
    );
    expect(gonkaEmbRes.status).toBe(400);
  });
});
