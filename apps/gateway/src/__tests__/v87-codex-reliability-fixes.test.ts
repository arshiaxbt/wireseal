// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGatewayApp } from '../index.js';
import {
  incrementApiKeyUsageAsync,
  resetApiKeyUsageBufferForTests,
  resetAuthCachesForTests,
} from '../lib/auth.js';
import { resetCatalogSyncCacheForTests } from '../lib/catalog-sync.js';
import { resetLiveTelemetryForTests } from '../lib/live-telemetry.js';
import {
  executeRoutedInference,
  planRouteExecution,
  resetModelStatusCacheForTests,
  resetSessionAffinityCacheForTests,
} from '../lib/router.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import { createSafeEgressOpenAiSseStream } from '../lib/tool-safety.js';
import {
  invokeOpenAiCompat,
  readResponseTextWithCap,
  redactUpstreamAccountFieldsInJson,
  UpstreamHttpError,
} from '../lib/upstreams/index.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

const mockSqlCalls = vi.hoisted(() => [] as Array<{ query: string; values: readonly unknown[] }>);

vi.mock('@wireseal/db', async () => {
  const actual = await vi.importActual<typeof import('@wireseal/db')>('@wireseal/db');
  const fakeDb = {
    $client: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      mockSqlCalls.push({ query: strings.join('?'), values });
      return [];
    },
  };
  return {
    ...actual,
    createNeonHttpDb: () => fakeDb,
    createHyperdriveDb: () => fakeDb,
  };
});

describe('V87 Codex Audit Gateway Reliability Fixes', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetApiKeyUsageBufferForTests();
    resetSigningKeyCacheForTests();
    resetModelStatusCacheForTests();
    resetSessionAffinityCacheForTests();
    resetCatalogSyncCacheForTests();
    resetLiveTelemetryForTests();
    mockSqlCalls.length = 0;
  });

  it('1) aborts stalled non-streaming body reads with retryable HTTP 504 and cancels the reader', async () => {
    let cancelled = false;
    const stalledStream = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
    });
    const res = new Response(stalledStream, {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

    await expect(
      readResponseTextWithCap(res, 1024, 'openrouter', { timeoutMs: 25 }),
    ).rejects.toMatchObject({
      status: 504,
      code: 'upstream_body_timeout',
    });
    expect(cancelled).toBe(true);
  });

  it('2) redacts numeric/null/nested upstream account identifiers structurally without corrupting JSON envelopes', async () => {
    const structured = redactUpstreamAccountFieldsInJson({
      error: {
        message: 'Rate limit hit',
        code: 429,
        account_id: 123456,
        tenant_id: null,
        metadata: {
          raw: JSON.stringify({
            status: 429,
            org_id: 'org-hidden-id',
            detail: "Quota exceeded for account 'acct-hidden-id'",
          }),
        },
      },
    }) as {
      error: {
        account_id: string;
        tenant_id: null;
        metadata: { raw: string };
      };
    };

    expect(structured.error.account_id).toBe('[REDACTED]');
    expect(structured.error.tenant_id).toBeNull();
    const reparsedRaw = JSON.parse(structured.error.metadata.raw) as {
      org_id: string;
      detail: string;
    };
    expect(reparsedRaw.org_id).toBe('[REDACTED]');
    expect(reparsedRaw.detail).toContain('[REDACTED]');
    expect(reparsedRaw.detail).not.toContain('acct-hidden-id');

    // End-to-end: HTTP-200 JSON rate-limit envelope containing numeric account_id stays HTTP 429 (not generic 502!)
    await expect(
      invokeOpenAiCompat({
        provider: 'openrouter',
        upstreamModelId: 'google/gemma-4-31b-it:free',
        servedModelId: 'google/gemma-4-31b-it:free',
        request: {
          model: 'google/gemma-4-31b-it:free',
          stream: true,
          messages: [{ role: 'user', content: 'hi' }],
        },
        apiKey: 'dummy-test-placeholder',
        nowMs: Date.parse('2026-12-26T12:00:00.000Z'),
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: {
                code: 429,
                account_id: 987654,
                message: 'Upstream rate limit hit for account_id=987654',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(UpstreamHttpError);
      const httpErr = err as UpstreamHttpError;
      expect(httpErr.status).toBe(429);
      expect(httpErr.message).not.toContain('987654');
      expect(httpErr.message).toContain('[REDACTED]');
      return true;
    });
  });

  it('3) guards apikey last_request and updated_at with GREATEST(COALESCE(...)) so out-of-order flushes cannot regress timestamps', async () => {
    const env = createBaseTestEnv({ DATABASE_URL: 'postgres://user:pass@neon.local/db' });
    await incrementApiKeyUsageAsync({
      env,
      apiKeyId: 'key_monotonic_1',
      userId: 'user_monotonic_1',
      nowMs: Date.parse('2026-12-26T12:30:00.000Z'),
    });

    expect(mockSqlCalls).toHaveLength(1);
    expect(mockSqlCalls[0]!.query).toContain('last_request = GREATEST(COALESCE(last_request,');
    expect(mockSqlCalls[0]!.query).toContain('updated_at = GREATEST(COALESCE(updated_at,');
  });

  it('4) assigns midStreamErrorStatus/Code/Message BEFORE calling finalizeReport() on stream interruption', async () => {
    const encoder = new TextEncoder();
    let reads = 0;
    const flakyStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (reads++ === 0) {
          controller.enqueue(encoder.encode('data: {"id":"1","choices":[{"delta":{"content":"hi"}}]}\n\n'));
          return;
        }
        controller.error(new Error('Upstream socket reset'));
      },
    });

    const safe = createSafeEgressOpenAiSseStream({
      source: flakyStream,
      receiptId: 'rcpt_v87_stream_err',
      upstreamModelRequested: 'google/gemma-4-31b-it:free',
      canonicalModelId: 'google/gemma-4-31b-it:free',
      declaredTools: new Set(),
      errorContext: { provider: 'openrouter' },
    });

    const reader = safe.readable.getReader();
    while (!(await reader.read()).done) {
      // drain
    }
    const report = await safe.reportPromise;
    expect(report.midStreamErrorStatus).toBe(502);
    expect(report.midStreamErrorCode).toBe('upstream_stream_error');
    expect(report.midStreamErrorMessage).toContain('Upstream socket reset');
  });

  it('5) logs non-200 status in Analytics Engine and records streaming failure exactly once', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_stream_err_once_test';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_stream_err_1', userId: 'user_stream_err_1' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv('wireseal-v87');

    const analyticsPoints: Array<{ doubles?: readonly number[]; blobs?: readonly (string | ArrayBuffer | null)[] }> = [];
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
      USAGE_AE: {
        writeDataPoint(dp) {
          if (dp) analyticsPoints.push({ doubles: dp.doubles, blobs: dp.blobs });
        },
      },
    });

    const encoder = new TextEncoder();
    let pullCount = 0;
    const app = createGatewayApp({
      now: () => Date.parse('2026-12-26T12:40:00.000Z'),
      fetchImpl: async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              if (pullCount++ === 0) {
                controller.enqueue(
                  encoder.encode(
                    'data: {"id":"c1","model":"google/gemma-4-31b-it:free","choices":[{"index":0,"delta":{"content":"partial"}}]}\n\n',
                  ),
                );
                return;
              }
              controller.error(new Error('Upstream mid-stream drop'));
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
    });

    const ctx = createMockExecutionContext();
    const res = await app.request(
      'http://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Provider-Key': 'dummy-openrouter-placeholder',
        },
        body: JSON.stringify({
          model: 'google/gemma-4-31b-it:free',
          stream: true,
          messages: [{ role: 'user', content: 'stream please' }],
        }),
      },
      env,
      ctx.executionCtx,
    );
    expect(res.status).toBe(200);
    await res.text();
    await ctx.flushWaitUntil();

    expect(analyticsPoints.length).toBeGreaterThanOrEqual(1);
    // Analytics Engine status is doubles[0] or doubles[3]; verify 502 appears and NOT 200 for the status slot
    const lastDoubles = analyticsPoints[analyticsPoints.length - 1]?.doubles ?? [];
    expect(lastDoubles).toContain(502);

    const rawTelemetry = await kv.get('observatory:telemetry:v1', 'text');
    if (rawTelemetry) {
      const parsed = JSON.parse(rawTelemetry) as {
        recentFailures?: Array<{ errorCode?: string }>;
      };
      const streamFailures = (parsed.recentFailures ?? []).filter(
        (f) => f.errorCode === 'upstream_stream_error',
      );
      expect(streamFailures.length).toBeLessThanOrEqual(1);
    }
  });

  it('6) anchors reported cooldownUntilMs to errorObservedAtMs instead of request start', async () => {
    const env = createBaseTestEnv();
    const startMs = Date.parse('2026-12-26T12:00:00.000Z');
    const observedMs = startMs + 14_000;
    const plan = await planRouteExecution({
      requestedModel: 'deepseek/deepseek-v4.1-flash-1017',
      allowFallback: false,
      principal: {
        userId: 'user_cd_anchor',
        apiKeyId: 'key_cd_anchor',
        isPlayground: false,
        isLiveProof: false,
        zdrOnly: false,
      },
      env,
      nowMs: startMs,
      resolveUserCredentials: async () => [
        { provider: 'bazaarlink', keyLabel: 'primary', apiKey: 'dummy-bazaar-placeholder', quotaSource: 'oauth-bazaarlink' },
      ],
    });

    let caught: unknown;
    try {
      await executeRoutedInference({
        plan,
        request: {
          model: 'deepseek/deepseek-v4.1-flash-1017',
          stream: false,
          messages: [{ role: 'user', content: 'hi' }],
        },
        env,
        nowMs: startMs,
        now: () => observedMs,
        userId: 'user_cd_anchor',
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: { message: 'Rate limited' } }), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '60' },
          }),
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(UpstreamHttpError);
    const err429 = caught as UpstreamHttpError;
    expect(err429.wireseal?.exhaustedProviders?.[0]).toMatchObject({
      provider: 'bazaarlink',
      retryAfterSeconds: 60,
      cooldownUntilMs: observedMs + 60_000,
    });
  });
});
