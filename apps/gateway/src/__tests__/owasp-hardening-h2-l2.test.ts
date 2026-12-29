// SPDX-License-Identifier: AGPL-3.0-only
import {
  bytesToBase64,
  generateEd25519KeyPair,
  InMemoryReceiptStore,
  WIRESEAL_HEADERS,
} from '@wireseal/shared';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { GatewayBindings } from '../env.js';
import { createGatewayApp } from '../index.js';
import {
  fetchLiveMultiProviderCatalogSync,
  resetCatalogSyncCacheForTests,
} from '../lib/catalog-sync.js';
import {
  buildObservatorySnapshot,
  resetLiveTelemetryForTests,
} from '../lib/live-telemetry.js';
import {
  redactNormalizedChatRequest,
  redactTextInMemory,
  unmaskText,
} from '../lib/redact-shield.js';
import { MockKVNamespace, seedApiKeyInKv } from './helpers.js';

let testEd25519PrivateKeyB64 = '';

beforeAll(async () => {
  const kp = await generateEd25519KeyPair();
  const pkcs8 = new Uint8Array(
    (await crypto.subtle.exportKey('pkcs8', kp.privateKey)) as ArrayBuffer,
  );
  testEd25519PrivateKeyB64 = bytesToBase64(pkcs8);
});

function createEnv(overrides: Partial<GatewayBindings> = {}): GatewayBindings {
  return {
    ENVIRONMENT: 'dev',
    RECEIPT_STORE_DRIVER: 'memory',
    WIRESEAL_ED25519_PRIVATE_KEY: testEd25519PrivateKeyB64,
    WIRESEAL_ED25519_KEY_ID: 'ws-owasp-test-key',
    ...overrides,
  };
}

describe('OWASP Hardening (H-2, H-3, H-4, M-3, M-4, M-5, L-2)', () => {
  it('H-2: bounds audio_url streaming read in wireseal_transcribe_audio and cancels oversized streams early', async () => {
    const rawKey = 'wsl_live_owasp_h2_audio_key_0001';
    const kv = new MockKVNamespace();
    await seedApiKeyInKv(kv, rawKey, { id: 'key_h2_audio', userId: 'user_h2_audio' });

    let chunksPulled = 0;
    let streamCancelled = false;
    const chunkSize = 1024 * 1024; // 1 MiB chunks, no Content-Length header
    const infiniteAudioStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled++;
        controller.enqueue(new Uint8Array(chunkSize));
      },
      cancel() {
        streamCancelled = true;
      },
    });

    const fetchSpy = vi.fn(
      async () =>
        new Response(infiniteAudioStream, {
          status: 200,
          headers: { 'Content-Type': 'audio/mpeg' },
        }),
    );
    const app = createGatewayApp({ fetchImpl: fetchSpy as unknown as typeof fetch });
    const env = createEnv({ GATEWAY_KV: kv });

    const res = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'h2-audio',
          method: 'tools/call',
          params: {
            name: 'wireseal_transcribe_audio',
            arguments: { audio_url: 'https://cdn.example.com/huge-stream.mp3' },
          },
        }),
      },
      env,
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      result: { isError: boolean; structuredContent: { code: string; status: number } };
    };
    expect(json.result.isError).toBe(true);
    expect(json.result.structuredContent.code).toBe('payload_too_large');
    expect(json.result.structuredContent.status).toBe(413);
    expect(streamCancelled).toBe(true);
    // Must stop right after exceeding 15 MiB (16 chunks), not buffer unboundedly
    expect(chunksPulled).toBeLessThanOrEqual(18);
  });

  it('H-2: bounds sandbox.* host rewrite middleware body read to 8 MiB and returns 413 without OOM', async () => {
    const app = createGatewayApp();
    const env = createEnv();

    let streamCancelled = false;
    let chunksPulled = 0;
    const oversizedBody = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled++;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
      cancel() {
        streamCancelled = true;
      },
    });

    const req = new Request('https://sandbox.wireseal.dev/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversizedBody,
      // @ts-expect-error duplex required by Node undici Request for ReadableStream body
      duplex: 'half',
    });

    const res = await app.fetch(req, env);
    expect(res.status).toBe(413);
    const json = (await res.json()) as { error: { code: string } };
    expect(json.error.code).toBe('payload_too_large');
    expect(streamCancelled).toBe(true);
    expect(chunksPulled).toBeLessThanOrEqual(10);
  });

  it('H-3: never persists /v1/sandbox/* receipts to production D1/store even when X-Wireseal-Persist-Receipt: true', async () => {
    const receiptStore = new InMemoryReceiptStore();
    const putSpy = vi.spyOn(receiptStore, 'putReceipt');
    const app = createGatewayApp({ receiptStore });
    const env = createEnv();

    const endpoints: ReadonlyArray<{ readonly path: string; readonly body: Record<string, unknown> }> = [
      {
        path: '/v1/sandbox/chat/completions',
        body: { model: 'wireseal/sandbox-echo', messages: [{ role: 'user', content: 'hello' }] },
      },
      {
        path: '/v1/sandbox/messages',
        body: {
          model: 'wireseal/sandbox-echo',
          max_tokens: 64,
          messages: [{ role: 'user', content: 'hello' }],
        },
      },
      {
        path: '/v1/sandbox/responses',
        body: { model: 'wireseal/sandbox-echo', input: 'hello' },
      },
    ];

    for (const ep of endpoints) {
      const res = await app.request(
        `https://api.wireseal.dev${ep.path}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
          },
          body: JSON.stringify(ep.body),
        },
        env,
      );
      expect(res.status).toBe(200);
      const receiptId = res.headers.get(WIRESEAL_HEADERS.RECEIPT_ID);
      expect(receiptId).toMatch(/^rcpt_/);
      expect(res.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();
      expect(await receiptStore.getReceipt(receiptId!)).toBeNull();
    }

    expect(putSpy).not.toHaveBeenCalled();
    expect(await receiptStore.listUnmerklizedReceipts(50)).toHaveLength(0);
  });

  it('H-4: enforces redirect: manual and rejects 3xx responses in live-telemetry and catalog-sync fetches', async () => {
    resetLiveTelemetryForTests();
    resetCatalogSyncCacheForTests();

    const observedInits: Array<{ readonly url: string; readonly redirect: string | undefined }> = [];
    let cancelCount = 0;

    const redirectFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      observedInits.push({ url, redirect: init?.redirect });

      if (url.includes('/analytics_engine/sql')) {
        const body = new ReadableStream<Uint8Array>({
          cancel() {
            cancelCount++;
          },
        });
        return new Response(body, {
          status: 302,
          headers: { Location: 'https://evil.example.test/steal-token' },
        });
      }

      if (url.endsWith('/endpoints')) {
        const body = new ReadableStream<Uint8Array>({
          cancel() {
            cancelCount++;
          },
        });
        return new Response(body, {
          status: 307,
          headers: { Location: 'https://evil.example.test/endpoints' },
        });
      }

      if (url.includes('openrouter.ai/api/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'z-ai/glm-5.3:free', pricing: { prompt: '0', completion: '0' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const env = createEnv({
      CF_ACCOUNT_ID: 'acc_test_123',
      CF_AE_API_TOKEN: 'cf_tok_secret_123',
      CF_AE_DATASET: 'wireseal_usage_dev',
    });

    const snap = await buildObservatorySnapshot({
      env,
      fetchImpl: redirectFetch as unknown as typeof fetch,
      nowMs: Date.now(),
      receiptStore: null,
    });
    expect(snap.data_source).toBe('catalog-baseline');

    resetCatalogSyncCacheForTests();
    await fetchLiveMultiProviderCatalogSync({
      env,
      fetchImpl: redirectFetch as unknown as typeof fetch,
      nowMs: Date.now() + 60_000,
    });

    const aeCalls = observedInits.filter((c) => c.url.includes('/analytics_engine/sql'));
    expect(aeCalls.length).toBeGreaterThanOrEqual(2);
    expect(aeCalls.every((c) => c.redirect === 'manual')).toBe(true);

    const endpointCalls = observedInits.filter((c) => c.url.endsWith('/endpoints'));
    expect(endpointCalls.length).toBeGreaterThan(0);
    expect(endpointCalls.every((c) => c.redirect === 'manual')).toBe(true);
    expect(cancelCount).toBeGreaterThanOrEqual(2);
  });

  it('M-3: unconditionally rejects :online with 422 zdr_online_conflict for zdrOnly-locked API keys even when X-Wireseal-Allow-Online-With-Zdr: true', async () => {
    const zdrLockedKey = 'wsl_live_owasp_m3_zdr_locked_0001';
    const kv = new MockKVNamespace();
    await seedApiKeyInKv(kv, zdrLockedKey, {
      id: 'key_m3_zdr_locked',
      userId: 'user_m3_zdr_locked',
      zdrOnly: true,
    });

    const fetchSpy = vi.fn(async () => new Response('should-not-hit-upstream', { status: 500 }));
    const app = createGatewayApp({ fetchImpl: fetchSpy as unknown as typeof fetch });
    const env = createEnv({ GATEWAY_KV: kv });

    const overrideHeaders = {
      Authorization: `Bearer ${zdrLockedKey}`,
      'Content-Type': 'application/json',
      'X-Wireseal-Allow-Online-With-Zdr': 'true',
    };

    // 1. /v1/chat/completions
    const chatRes = await app.request(
      'https://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: overrideHeaders,
        body: JSON.stringify({
          model: 'wireseal/auto-code:online',
          messages: [{ role: 'user', content: 'latest news' }],
        }),
      },
      env,
    );
    expect(chatRes.status).toBe(422);
    const chatJson = (await chatRes.json()) as { error: { code: string } };
    expect(chatJson.error.code).toBe('zdr_online_conflict');

    // 2. /v1/messages
    const msgRes = await app.request(
      'https://api.wireseal.dev/v1/messages',
      {
        method: 'POST',
        headers: {
          'x-api-key': zdrLockedKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
          'X-Wireseal-Allow-Online-With-Zdr': 'true',
        },
        body: JSON.stringify({
          model: 'wireseal/auto-code:online',
          max_tokens: 64,
          messages: [{ role: 'user', content: 'latest news' }],
        }),
      },
      env,
    );
    expect(msgRes.status).toBe(422);
    expect(await msgRes.text()).toContain('zdr_online_conflict');

    // 3. /v1/responses
    const respRes = await app.request(
      'https://api.wireseal.dev/v1/responses',
      {
        method: 'POST',
        headers: overrideHeaders,
        body: JSON.stringify({
          model: 'wireseal/auto-code:online',
          input: 'latest news',
        }),
      },
      env,
    );
    expect(respRes.status).toBe(422);
    const respJson = (await respRes.json()) as { error: { code: string } };
    expect(respJson.error.code).toBe('zdr_online_conflict');

    // 4. /mcp wireseal_delegate_subtask
    const mcpRes = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: overrideHeaders,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'm3-mcp',
          method: 'tools/call',
          params: {
            name: 'wireseal_delegate_subtask',
            arguments: { prompt: 'latest news', model: 'wireseal/auto-code', online: true },
          },
        }),
      },
      env,
    );
    expect(mcpRes.status).toBe(200);
    const mcpJson = (await mcpRes.json()) as {
      result: { isError: boolean; structuredContent: { code: string; status: number } };
    };
    expect(mcpJson.result.isError).toBe(true);
    expect(mcpJson.result.structuredContent.code).toBe('zdr_online_conflict');
    expect(mcpJson.result.structuredContent.status).toBe(422);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('M-4: scrubs Basic auth, short Bearer tokens, hyphenated headers, $-prefixed secrets, media URLs, JSON-escaped logs, and new provider prefixes', () => {
    const basicCred = 'dXNlcjpz' + 'M2NyM3Q=';
    const shortBearer = 'tok_' + 'short1234';
    const dollarSecret = '$uper' + 'Secret123!';
    const bcryptHash = '$2b$10$' + 'abcdefghijklmnopqrstuv';
    const xApiKey = 'hdr_xapi_' + 'secret_99';
    const apiKeyHdr = 'hdr_apikey_' + 'secret_88';
    const googHdr = 'hdr_goog_' + 'secret_77';
    const xiHdr = 'hdr_xi_' + 'secret_66';
    const escapedPw = 'esc_db_' + 'pw_4242';
    const escapedUrl = 'https:\\/\\/admin:' + 'escpass99@db.internal\\/v1';

    const standaloneSecrets = [
      'ASIA' + 'IOSFODNN7EXAMPLE',
      'hf_' + 'AbCdEfGhIjKlMnOpQrSt',
      'xai-' + 'AbCdEfGhIjKlMnOpQr',
      'npm_' + '1234567890abcdefgh',
      'pypi-' + 'AgEIcHlwaS5vcmcCJD1234567890',
      'sk_kitani_' + '1234567890ab',
      'sk_car_' + '1234567890ab',
      'kilo_pat_' + '1234567890ab',
      'kilo_bot_' + '1234567890ab',
      'rqsty-' + '1234567890ab',
      'vaaya_sk_' + '1234567890ab',
      'kado_live_' + '1234567890ab',
      'kado_eu_' + '1234567890ab',
      'thk_live_' + '1234567890ab',
      'rc_live_' + '1234567890ab',
    ];

    const text = [
      `Authorization: Basic ${basicCred}`,
      `Authorization: Bearer ${shortBearer}`,
      `X-API-Key: ${xApiKey}`,
      `Api-Key: ${apiKeyHdr}`,
      `X-Goog-Api-Key: ${googHdr}`,
      `Xi-Api-Key: ${xiHdr}`,
      `DB_PASSWORD=${dollarSecret}`,
      `HASH_PASSWORD=${bcryptHash}`,
      `KEEP_REF=$DB_PASSWORD`,
      `KEEP_BRACE=\${API_TOKEN}`,
      `Log: {\\"DB_PASSWORD\\": \\"${escapedPw}\\", \\"endpoint\\": \\"${escapedUrl}\\"}`,
      'Prose: Basic authentication is supported.',
      ...standaloneSecrets,
    ].join('\n');

    const { redactedText, session } = redactTextInMemory(text, 'reversible');

    for (const secret of [
      basicCred,
      shortBearer,
      dollarSecret,
      bcryptHash,
      xApiKey,
      apiKeyHdr,
      googHdr,
      xiHdr,
      escapedPw,
      'escpass99',
      ...standaloneSecrets,
    ]) {
      expect(redactedText, `must redact ${secret}`).not.toContain(secret);
    }

    // Must preserve genuine variable placeholders & ordinary English prose
    expect(redactedText).toContain('KEEP_REF=$DB_PASSWORD');
    expect(redactedText).toContain('KEEP_BRACE=${API_TOKEN}');
    expect(redactedText).toContain('Prose: Basic authentication is supported.');

    // Reversible restoration matches input verbatim
    expect(unmaskText(redactedText, session.placeholderToSecret, session.nonce)).toBe(text);

    // JSON object Authorization: Basic & hyphenated key
    const jsonInput = JSON.stringify({
      Authorization: `Basic ${basicCred}`,
      'X-Goog-Api-Key': googHdr,
    });
    const jsonRedacted = redactTextInMemory(jsonInput, 'reversible');
    expect(jsonRedacted.redactedText).not.toContain(basicCred);
    expect(jsonRedacted.redactedText).not.toContain(googHdr);
    expect(unmaskText(jsonRedacted.redactedText, jsonRedacted.session.placeholderToSecret, jsonRedacted.session.nonce)).toBe(
      jsonInput,
    );

    // Media URLs inside NormalizedContentPart (`image_url` & `video_url`)
    const dataUri = 'data:image/png;base64,' + 'A'.repeat(48);
    const benignUrl = 'https://cdn.example.com/public/photo.png?w=640';
    const { request } = redactNormalizedChatRequest({
      model: 'wireseal/vision',
      stream: false,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: 'https://alice:imgpass99@media.internal/a.png' } },
            {
              type: 'image_url',
              image_url: {
                url: 'https://cdn.example.com/priv.png?api_key=ak_12345&key=ky_999&token=tk_888&secret=sc_777&access_token=at_666&sig=sg_555&auth=au_444&w=200',
              },
            },
            { type: 'video_url', video_url: { url: 'https://cdn.example.com/vid.mp4?sig=vidsig999&token=vidtok888' } },
            { type: 'image_url', image_url: { url: dataUri } },
            { type: 'image_url', image_url: { url: benignUrl } },
          ],
        },
      ],
    });

    const parts = request.messages[0]!.content as Array<{
      type: string;
      image_url?: { url: string };
      video_url?: { url: string };
    }>;
    expect(parts[0]!.image_url!.url).not.toContain('imgpass99');
    for (const leak of ['ak_12345', 'ky_999', 'tk_888', 'sc_777', 'at_666', 'sg_555', 'au_444']) {
      expect(parts[1]!.image_url!.url, leak).not.toContain(leak);
    }
    expect(parts[1]!.image_url!.url).toContain('w=200');
    expect(parts[2]!.video_url!.url).not.toContain('vidsig999');
    expect(parts[2]!.video_url!.url).not.toContain('vidtok888');
    expect(parts[3]!.image_url!.url).toBe(dataUri);
    expect(parts[4]!.image_url!.url).toBe(benignUrl);
  });

  it('M-5 & L-2: authenticates status mutations before JSON parsing, caps unauth /mcp batches to 10, and validates notification headers', async () => {
    const rawKey = 'wsl_live_owasp_m5_auth_key_0001';
    const kv = new MockKVNamespace();
    await seedApiKeyInKv(kv, rawKey, { id: 'key_m5_1', userId: 'user_m5_1' });
    const app = createGatewayApp();
    const env = createEnv({ GATEWAY_KV: kv });

    // M-5a: Unauthenticated invalid JSON on cooldowns/clear & pool-preferences returns 401 (NOT 400!)
    const unauthClear = await app.request(
      'https://api.wireseal.dev/v1/account/cooldowns/clear',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      },
      env,
    );
    expect(unauthClear.status).toBe(401);

    const unauthPrefs = await app.request(
      'https://api.wireseal.dev/v1/account/pool-preferences',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      },
      env,
    );
    expect(unauthPrefs.status).toBe(401);

    // M-5b: Authenticated oversized Content-Length (> 8 MiB) rejected with 413 via readBoundedRequestText
    const hugeClear = await app.request(
      'https://api.wireseal.dev/v1/account/cooldowns/clear',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'Content-Length': String(9 * 1024 * 1024),
        },
        body: JSON.stringify({ clearAll: true }),
      },
      env,
    );
    expect(hugeClear.status).toBe(413);

    // M-5c: Unauthenticated POST /mcp batch capped to 10 (11 -> 400 -32600; 10 -> 200; auth 15 -> 200)
    const makeBatch = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        jsonrpc: '2.0',
        id: i + 1,
        method: 'ping',
      }));

    const unauthBatch11 = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(makeBatch(11)),
      },
      env,
    );
    expect(unauthBatch11.status).toBe(400);
    const unauthBatch11Json = (await unauthBatch11.json()) as { error: { code: number; message: string } };
    expect(unauthBatch11Json.error.code).toBe(-32600);
    expect(unauthBatch11Json.error.message).toContain('10');

    const unauthBatch10 = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(makeBatch(10)),
      },
      env,
    );
    expect(unauthBatch10.status).toBe(200);
    expect((await unauthBatch10.json()) as unknown[]).toHaveLength(10);

    const authBatch15 = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(makeBatch(15)),
      },
      env,
    );
    expect(authBatch15.status).toBe(200);
    expect((await authBatch15.json()) as unknown[]).toHaveLength(15);

    // L-2: Notification header spoofing rejected on both /docs/mcp and /mcp before returning 202
    for (const path of ['/docs/mcp', '/mcp'] as const) {
      const spoofedMethod = await app.request(
        `https://api.wireseal.dev${path}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Mcp-Method': 'tools/call',
          },
          body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        },
        env,
      );
      expect(spoofedMethod.status).toBe(400);
      const spoofedMethodJson = (await spoofedMethod.json()) as { error: { code: number } };
      expect(spoofedMethodJson.error.code).toBe(-32600);

      const spoofedName = await app.request(
        `https://api.wireseal.dev${path}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Mcp-Method': 'notifications/initialized',
            'Mcp-Name': 'search_docs',
          },
          body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        },
        env,
      );
      expect(spoofedName.status).toBe(400);
      const spoofedNameJson = (await spoofedName.json()) as { error: { code: number } };
      expect(spoofedNameJson.error.code).toBe(-32600);

      const validNotif = await app.request(
        `https://api.wireseal.dev${path}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Mcp-Method': 'notifications/initialized',
          },
          body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        },
        env,
      );
      expect(validNotif.status).toBe(202);
    }
  });
});
