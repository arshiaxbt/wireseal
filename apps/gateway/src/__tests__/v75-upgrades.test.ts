// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, beforeEach } from 'vitest';
import { getApiKeyRpdLimit, getApiKeyTpdLimit } from '@wireseal/db';
import { createGatewayApp } from '../index.js';
import { resolveEdgeCacheDecision } from '../lib/edge-cache.js';
import {
  buildObservatorySnapshot,
  computePercentile,
  getLiveProviderSpeedMap,
  OBSERVATORY_FLUSH_INTERVAL_MS,
  recordLiveProviderObservation,
  resetLiveTelemetryForTests,
} from '../lib/live-telemetry.js';
import { assertSafeOutboundWebhookUrl } from '../lib/observability-broadcast.js';
import {
  FallbackInMemoryQuotaLimiter,
  resetFallbackQuotaLimiterForTests,
} from '../lib/quota-do.js';
import { redactUnknownJsonValue, unmaskUnknownJsonValue } from '../lib/redact-shield.js';
import { MCP_TOOL_DEFINITIONS } from '../routes/mcp.js';

describe('v7.5 Gateway Upgrades', () => {
  beforeEach(() => {
    resetLiveTelemetryForTests();
    resetFallbackQuotaLimiterForTests();
  });

  it('parses per-key daily RPD and TPD limits safely from apikey.metadata', () => {
    const meta = JSON.stringify({ rateLimitRpd: 250, rateLimitTpd: 500000 });
    expect(getApiKeyRpdLimit(meta)).toBe(250);
    expect(getApiKeyTpdLimit(meta)).toBe(500000);
    expect(getApiKeyRpdLimit({ rateLimitRpd: -5 })).toBeNull();
    expect(getApiKeyTpdLimit(null)).toBeNull();
  });

  it('isolates per-key daily RPD/TPD budgets from unlimited account-wide calls', () => {
    const limiter = new FallbackInMemoryQuotaLimiter();
    const nowMs = Date.UTC(2026, 11, 24, 12, 0, 0);

    // 5 calls on unlimited personal key
    for (let i = 0; i < 5; i++) {
      const res = limiter.acquire(
        {},
        {
          userId: 'user_perkey_1',
          apiKeyId: 'key_unlimited',
          modelId: 'qwen/qwen3.8-27b',
          estimatedTokens: 2000,
          quotaSource: 'byok',
          nowMs,
        },
      );
      expect(res.allowed).toBe(true);
    }

    // Scoped subagent key with RPD=2 must still get its own 2 requests!
    const sub1 = limiter.acquire(
      {},
      {
        userId: 'user_perkey_1',
        apiKeyId: 'key_subagent',
        modelId: 'qwen/qwen3.8-27b',
        estimatedTokens: 100,
        quotaSource: 'byok',
        nowMs,
        limits: { rpd: 2, tpd: 5000 },
      },
    );
    expect(sub1.allowed).toBe(true);

    const sub2 = limiter.acquire(
      {},
      {
        userId: 'user_perkey_1',
        apiKeyId: 'key_subagent',
        modelId: 'qwen/qwen3.8-27b',
        estimatedTokens: 100,
        quotaSource: 'byok',
        nowMs,
        limits: { rpd: 2, tpd: 5000 },
      },
    );
    expect(sub2.allowed).toBe(true);

    const sub3 = limiter.acquire(
      {},
      {
        userId: 'user_perkey_1',
        apiKeyId: 'key_subagent',
        modelId: 'qwen/qwen3.8-27b',
        estimatedTokens: 100,
        quotaSource: 'byok',
        nowMs,
        limits: { rpd: 2, tpd: 5000 },
      },
    );
    expect(sub3.allowed).toBe(false);
    if (!sub3.allowed) {
      expect(sub3.reason).toBe('user_rpd_exceeded');
    }
  });

  it('supports clearAll: true on cooldown clear both in limiter and HTTP route', async () => {
    const app = createGatewayApp();
    const res = await app.request(
      '/v1/account/cooldowns/clear',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Wireseal-Internal-Secret': 'test-internal-secret-123456',
        },
        body: JSON.stringify({ userId: 'usr_cd_all', clearAll: true }),
      },
      { INTERNAL_VERIFIER_SECRET: 'test-internal-secret-123456' },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; provider: string | null };
    expect(body.ok).toBe(true);
    expect(body.provider).toBeNull();
  });

  it('records live rolling provider telemetry with time-gated 15-minute KV flushes', async () => {
    const startMs = Date.UTC(2026, 11, 24, 10, 0, 0);
    let kvPuts = 0;
    const store = new Map<string, string>();
    const fakeKv = {
      get: async (k: string, type?: string) => {
        const val = store.get(k);
        if (!val) return null;
        return type === 'json' ? JSON.parse(val) : val;
      },
      put: async (k: string, v: string) => {
        kvPuts++;
        store.set(k, v);
      },
    } as unknown as KVNamespace;

    // 20 rapid calls inside 1 minute must perform 0 KV puts (respects CF Free 1K puts/day cap!)
    for (let i = 0; i < 20; i++) {
      await recordLiveProviderObservation(
        { GATEWAY_KV: fakeKv },
        {
          provider: 'groq',
          modelId: 'qwen/qwen3.8-27b',
          status: 200,
          ttftMs: 120 + i * 10,
          latencyMs: 320 + i * 10,
          completionTokens: 100,
          nowMs: startMs + i * 1000,
        },
      );
    }
    expect(kvPuts).toBe(0);

    // Advancing past OBSERVATORY_FLUSH_INTERVAL_MS triggers exactly 1 batched KV flush
    await recordLiveProviderObservation(
      { GATEWAY_KV: fakeKv },
      {
        provider: 'groq',
        modelId: 'qwen/qwen3.8-27b',
        status: 200,
        ttftMs: 180,
        latencyMs: 380,
        completionTokens: 100,
        nowMs: startMs + OBSERVATORY_FLUSH_INTERVAL_MS + 1000,
      },
    );
    expect(kvPuts).toBe(1);

    expect(computePercentile([120, 180, 240, 450], 50)).toBe(180);
    const speedMap = await getLiveProviderSpeedMap({ GATEWAY_KV: fakeKv }, startMs + OBSERVATORY_FLUSH_INTERVAL_MS + 2000);
    expect(speedMap).not.toBeNull();
    expect(speedMap!.get('groq')?.observedCalls).toBe(21);

    const stubFetch = (async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200 })) as unknown as typeof fetch;
    const snapshot = await buildObservatorySnapshot({
      env: { GATEWAY_KV: fakeKv },
      fetchImpl: stubFetch,
      nowMs: startMs + OBSERVATORY_FLUSH_INTERVAL_MS + 2000,
      receiptStore: null,
    });
    expect(snapshot.object).toBe('observatory_snapshot');
    expect(snapshot.summary.total_observed_calls_24h).toBe(21);
    const groqRow = snapshot.providers.find((p) => p.provider === 'groq');
    expect(groqRow?.observedCalls24h).toBe(21);
    expect(groqRow?.successRatePct).toBe(100);
  });

  it('serves GET /v1/observatory cleanly on gateway app', async () => {
    const app = createGatewayApp({ fetchImpl: async () => new Response(null, { status: 401 }) });
    const res = await app.request('/v1/observatory', {}, {});
    expect(res.status).toBe(200);
    const body = (await res.json()) as { object: string; providers: unknown[] };
    expect(body.object).toBe('observatory_snapshot');
    expect(body.providers.length).toBeGreaterThan(30);
  });

  it('enforces strict SSRF guard including trailing-dot FQDNs, IPv6 ranges & Sentry DSNs', () => {
    expect(() => assertSafeOutboundWebhookUrl('https://cloud.langfuse.com/api/public/ingestion')).not.toThrow();
    expect(() =>
      assertSafeOutboundWebhookUrl('https://abc123@o12345.ingest.sentry.io/67890', 'sentry'),
    ).not.toThrow();
    expect(() => assertSafeOutboundWebhookUrl('https://abc123@cloud.langfuse.com/api', 'langfuse')).toThrow();
    expect(() => assertSafeOutboundWebhookUrl('http://cloud.langfuse.com/api')).toThrow();
    expect(() => assertSafeOutboundWebhookUrl('https://127.0.0.1/hook')).toThrow();
    expect(() => assertSafeOutboundWebhookUrl('https://169.254.169.254/latest/meta-data')).toThrow();
    expect(() => assertSafeOutboundWebhookUrl('https://10.0.0.1/hook')).toThrow();
    expect(() => assertSafeOutboundWebhookUrl('https://localhost:8080/hook')).toThrow();
    expect(() => assertSafeOutboundWebhookUrl('https://localhost./hook')).toThrow();
    expect(() => assertSafeOutboundWebhookUrl('https://metadata.google.internal./')).toThrow();
    expect(() => assertSafeOutboundWebhookUrl('https://[::]/hook')).toThrow();
    expect(() => assertSafeOutboundWebhookUrl('https://[fe90::1]/hook')).toThrow();
    expect(() => assertSafeOutboundWebhookUrl('https://[ff02::1]/hook')).toThrow();
    expect(() => assertSafeOutboundWebhookUrl('https://224.0.0.1/hook')).toThrow();
    expect(() => assertSafeOutboundWebhookUrl('https://198.18.0.1/hook')).toThrow();
  });

  it('unconditionally bypasses edge cache on opaque OCR payloads when :redact is active even with 0 request redactions', () => {
    const decision = resolveEdgeCacheDecision({
      headers: new Headers({ 'X-Wireseal-Cache': 'true' }),
      zdrOnly: false,
      stream: false,
      redactActive: true,
      redactedCount: 0,
      opaquePayload: true,
      onlineActive: false,
    });
    expect(decision.active).toBe(false);
    expect(decision.bypass).toBe(true);
  });

  it('reversibly redacts and restores nested JSON payloads while preserving base64 data URIs and raw base64 fields', () => {
    const input = {
      model: 'wireseal/decision',
      image_url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
      b64_json: 'AKIAIOSFODNN7EXAMPLErawbase64blob',
      state: {
        userEmail: 'founder@wireseal.dev',
        secretKey: 'sk-proj-1234567890abcdefghij',
      },
      questions: {
        q1: { prompt: 'Check postgres://admin:supersecret@db.example.com/prod' },
      },
    };
    const { value, session } = redactUnknownJsonValue(input, 'reversible');
    expect(session.redactedCount).toBe(3);
    expect(value.image_url).toBe(input.image_url);
    expect(value.b64_json).toBe(input.b64_json);
    expect(value.state.userEmail).toMatch(/__WSL_SECRET_[0-9a-f]{32}_\d+__/);
    expect(value.state.secretKey).toMatch(/__WSL_SECRET_[0-9a-f]{32}_\d+__/);
    expect(value.questions.q1.prompt).toMatch(/__WSL_SECRET_[0-9a-f]{32}_\d+__/);

    const restored = unmaskUnknownJsonValue(value, session);
    expect(restored).toEqual(input);
  });

  it('registers all 10 verb_noun MCP tools including decision, ocr, embeddings, image, audio transcription, and receipt history', () => {
    const names = MCP_TOOL_DEFINITIONS.map((t) => t.name);
    expect(names).toContain('wireseal_list_live_models');
    expect(names).toContain('wireseal_verify_receipt');
    expect(names).toContain('wireseal_check_pool_health');
    expect(names).toContain('wireseal_list_recent_receipts');
    expect(names).toContain('wireseal_delegate_subtask');
    expect(names).toContain('wireseal_score_decision');
    expect(names).toContain('wireseal_extract_ocr');
    expect(names).toContain('wireseal_create_embeddings');
    expect(names).toContain('wireseal_generate_image');
    expect(names).toContain('wireseal_transcribe_audio');
  });
});
