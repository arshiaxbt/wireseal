// SPDX-License-Identifier: AGPL-3.0-only
import { WIRESEAL_HEADERS, type WiresealReceipt } from '@wireseal/shared';
import { describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import {
  assertNoGoogleKeyInUrl,
  assertSafeHttpsMediaUrl,
  buildGoogleGeminiUrl,
  invokeGoogleGemini,
  isPrivateOrLocalHostname,
  SecurityPolicyError,
  UpstreamHttpError,
} from '../lib/upstreams/index.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createSseStream,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
  SqliteD1Database,
} from './helpers.js';

describe('Google Gemini adapter fail-closed x-goog-api-key security', () => {
  it('throws fail-closed SecurityPolicyError if ?key= or &key= appears anywhere in URL before calling fetch', async () => {
    expect(() =>
      assertNoGoogleKeyInUrl(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=AIzaSecret',
      ),
    ).toThrow(SecurityPolicyError);

    expect(() =>
      assertNoGoogleKeyInUrl(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse&KEY=AIzaSecret',
      ),
    ).toThrow(SecurityPolicyError);

    expect(() =>
      buildGoogleGeminiUrl({
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta?key=leaked',
        upstreamModelId: 'gemini-4-hydrogen',
        stream: false,
      }),
    ).toThrow(SecurityPolicyError);

    let fetchCalled = false;
    await expect(
      invokeGoogleGemini({
        upstreamModelId: 'gemini-4-hydrogen',
        servedModelId: 'gemini-4-hydrogen',
        request: {
          model: 'gemini-4-hydrogen',
          messages: [{ role: 'user', content: 'hi' }],
          stream: false,
        },
        apiKey: 'AIza_header_only_secret',
        baseUrlOverride: 'https://generativelanguage.googleapis.com/v1beta?key=bad',
        fetchImpl: async () => {
          fetchCalled = true;
          return new Response('{}', { status: 200 });
        },
        nowMs: Date.now(),
      }),
    ).rejects.toThrow(SecurityPolicyError);

    expect(fetchCalled).toBe(false);
  });

  it('sends API key EXCLUSIVELY via x-goog-api-key header on both non-streaming and streaming calls', async () => {
    let seenUrl = '';
    let seenHeaders: Headers | null = null;

    const nonStreamResult = await invokeGoogleGemini({
      upstreamModelId: 'gemini-4-hydrogen',
      servedModelId: 'gemini-4-hydrogen',
      request: {
        model: 'gemini-4-hydrogen',
        messages: [
          { role: 'system', content: 'Be terse.' },
          { role: 'user', content: 'Hello Gemini' },
        ],
        reasoning_effort: 'medium',
        stream: false,
      },
      apiKey: 'AIza_real_header_only_key',
      fetchImpl: async (input, init) => {
        seenUrl = String(input);
        seenHeaders = new Headers(init?.headers);
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { thought: true, text: 'Thinking concisely.' },
                    { text: 'Hello from Gemini!' },
                  ],
                },
                finishReason: 'STOP',
              },
            ],
            usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 4, totalTokenCount: 13 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json', 'x-goog-request-id': 'gem_1' } },
        );
      },
      nowMs: 1766270100_000,
    });

    expect(seenUrl).not.toContain('key=');
    expect(seenUrl).not.toContain('AIza_real_header_only_key');
    expect(seenHeaders!.get('x-goog-api-key')).toBe('AIza_real_header_only_key');
    expect(nonStreamResult.stream).toBe(false);
    if (!nonStreamResult.stream) {
      expect(nonStreamResult.completion.choices[0]?.message.content).toBe('Hello from Gemini!');
      expect(nonStreamResult.completion.choices[0]?.message.reasoning_content).toBe(
        'Thinking concisely.',
      );
      expect(nonStreamResult.upstreamRequestId).toBe('gem_1');
    }

    // Streaming call also uses x-goog-api-key header exclusively and converts Gemini SSE -> OpenAI SSE
    let streamUrl = '';
    let streamApiKeyHeader = '';
    const streamResult = await invokeGoogleGemini({
      upstreamModelId: 'gemini-4-hydrogen',
      servedModelId: 'gemini-4-hydrogen',
      request: {
        model: 'gemini-4-hydrogen',
        messages: [{ role: 'user', content: 'Stream' }],
        stream: true,
      },
      apiKey: 'AIza_stream_header_key',
      fetchImpl: async (input, init) => {
        streamUrl = String(input);
        streamApiKeyHeader = new Headers(init?.headers).get('x-goog-api-key') ?? '';
        return new Response(
          createSseStream([
            'data: {"candidates":[{"content":{"parts":[{"text":"Part 1 "}]},"finishReason":null}]}\n\n',
            'data: {"candidates":[{"content":{"parts":[{"text":"Part 2"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":4}}\n\n',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        );
      },
      nowMs: 1766270200_000,
    });

    expect(streamUrl).toContain('streamGenerateContent?alt=sse');
    expect(streamUrl).not.toContain('key=');
    expect(streamApiKeyHeader).toBe('AIza_stream_header_key');
    expect(streamResult.stream).toBe(true);
    if (streamResult.stream) {
      const sseText = await new Response(streamResult.body).text();
      expect(sseText).toContain('"content":"Part 1 "');
      expect(sseText).toContain('"content":"Part 2"');
      expect(sseText).toContain('data: [DONE]');
    }
  });

  it('routes BYOK gemini-4-hydrogen end-to-end via x-goog-api-key header without persisting secret in receipt', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const rawKey = 'wsl_live_gemini_byok_e2e';
    await seedApiKeyInKv(kv, rawKey);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let fetchedUrl = '';
    let sentHeaderKey = '';
    const byokSecret = 'AIza_super_secret_byok_never_persist';

    const app = createGatewayApp({
      fetchImpl: async (input, init) => {
        fetchedUrl = String(input);
        sentHeaderKey = new Headers(init?.headers).get('x-goog-api-key') ?? '';
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: 'Gemini BYOK ok' }] }, finishReason: 'STOP' },
            ],
            usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 3, totalTokenCount: 7 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json', 'x-goog-request-id': 'gem_e2e' } },
        );
      },
    });

    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const { executionCtx, flushWaitUntil } = createMockExecutionContext();
    const res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: byokSecret,
          [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
        },
        body: JSON.stringify({
          model: 'google/gemini-4-hydrogen',
          messages: [{ role: 'user', content: 'ping' }],
        }),
      },
      env,
      executionCtx,
    );

    expect(res.status).toBe(200);
    expect(fetchedUrl).not.toContain('key=');
    expect(sentHeaderKey).toBe(byokSecret);
    expect(res.headers.get(WIRESEAL_HEADERS.QUOTA_SOURCE)).toBe('byok');
    expect(res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('google-ai-studio');

    await flushWaitUntil();
    const receiptId = res.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)!;
    const rcptRes = await app.request(`http://api.wireseal.dev/v1/receipts/${receiptId}`, {}, env);
    const receipt = (await rcptRes.json()) as WiresealReceipt;
    expect(JSON.stringify(receipt)).not.toContain(byokSecret);
  });

  it('blocks IPv4-mapped IPv6 (dotted & hex), IPv6 bogons, trailing-dot localhost, and RFC1918/CGNAT while allowing public domains like fcc.gov and fdic.gov', async () => {
    const blockedUrls = [
      'https://[::ffff:169.254.169.254]/latest/meta-data/',
      'https://[::ffff:127.0.0.1]/secret.png',
      'https://[::ffff:10.0.0.1]/internal.png',
      'https://[::ffff:0.0.0.0]/unspecified.png',
      'https://[::ffff:100.64.0.1]/cgnat.png',
      'https://[::ffff:172.16.0.1]/rfc1918.png',
      'https://[::ffff:192.168.1.1]/lan.png',
      'https://[::ffff:198.18.0.1]/bench.png',
      'https://[::ffff:224.0.0.1]/multicast.png',
      'https://[::ffff:240.0.0.1]/reserved.png',
      'https://[::]/img.png',
      'https://[::1]/img.png',
      'https://[fc00::1]/ula.png',
      'https://[fd12:3456:789a::1]/ula.png',
      'https://[fe80::1]/link-local.png',
      'https://[ff02::1]/multicast.png',
      'https://localhost./img.png',
      'https://sub.localhost./img.png',
      'https://service.local./img.png',
      'https://metadata.google.internal./img.png',
      'https://0.0.0.0/img.png',
      'https://100.64.0.1/img.png',
      'https://198.18.0.1/img.png',
      'https://224.0.0.1/img.png',
      'https://240.0.0.1/img.png',
    ];

    for (const url of blockedUrls) {
      expect(() => assertSafeHttpsMediaUrl(url), `expected BLOCKED for ${url}`).toThrow(
        SecurityPolicyError,
      );
    }

    // Verify both dotted and hex-canonicalized IPv4-mapped IPv6 forms directly
    expect(isPrivateOrLocalHostname('::ffff:169.254.169.254')).toBe(true);
    expect(isPrivateOrLocalHostname('[::ffff:a9fe:a9fe]')).toBe(true);
    expect(isPrivateOrLocalHostname('[::ffff:7f00:1]')).toBe(true);
    expect(isPrivateOrLocalHostname('[::ffff:a00:1]')).toBe(true);
    expect(isPrivateOrLocalHostname('[::ffff:0:0]')).toBe(true);
    expect(isPrivateOrLocalHostname('[::]')).toBe(true);
    expect(isPrivateOrLocalHostname('localhost.')).toBe(true);

    // Public domains starting with `fc`, `fd`, `fe80` and public IPv6 MUST NEVER be false-positive blocked!
    const allowedUrls = [
      'https://fcc.gov/logo.png',
      'https://fdic.gov/logo.png',
      'https://fe80.example.com/banner.png',
      'https://[2606:4700:4700::1111]/img.png',
      'https://cdn.example.com/chart.png',
    ];

    for (const url of allowedUrls) {
      expect(() => assertSafeHttpsMediaUrl(url), `expected ALLOWED for ${url}`).not.toThrow();
    }

    // Gemini upstream 401 echoing API key MUST be scrubbed to [REDACTED]
    const echoedGeminiKey = 'AIzaSySecretEchoKey1234567890';
    let caughtErr: unknown = null;
    try {
      await invokeGoogleGemini({
        upstreamModelId: 'gemini-4-hydrogen',
        servedModelId: 'google/gemini-4-hydrogen',
        request: {
          model: 'google/gemini-4-hydrogen',
          messages: [{ role: 'user', content: 'hi' }],
          stream: false,
        },
        apiKey: echoedGeminiKey,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: { message: `API key not valid: ${echoedGeminiKey}` },
            }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          ),
        nowMs: Date.now(),
      });
    } catch (err) {
      caughtErr = err;
    }
    expect(caughtErr).toBeInstanceOf(UpstreamHttpError);
    expect((caughtErr as UpstreamHttpError).message).not.toContain(echoedGeminiKey);
    expect((caughtErr as UpstreamHttpError).message).toContain('[REDACTED]');
  });
});
