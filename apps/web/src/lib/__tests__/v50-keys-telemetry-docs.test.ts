// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestNeon } from './neon-test-db';
import { apikey, parseApiKeyMetadata, serializeApiKeyMetadata, user } from '@wireseal/db';
import { WIRESEAL_HEADERS } from '@wireseal/shared';
import type { GatewayServiceBinding, WiresealCloudflareEnv } from '../runtime-env';

const {
  mockCreateNeonHttpDb,
  mockGetAuth,
  mockGetCloudflareEnv,
  mockGetGatewayServiceBinding,
  mockNextHeadersState,
} = vi.hoisted(() => ({
  mockCreateNeonHttpDb: vi.fn(),
  mockGetAuth: vi.fn(),
  mockGetCloudflareEnv: vi.fn<() => Promise<WiresealCloudflareEnv | null>>(async () => null),
  mockGetGatewayServiceBinding: vi.fn<() => Promise<GatewayServiceBinding | null>>(
    async () => null,
  ),
  mockNextHeadersState: { current: new Headers() },
}));

vi.mock('next/headers', () => ({
  headers: async () => mockNextHeadersState.current,
}));

vi.mock('@wireseal/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wireseal/db')>();
  return {
    ...actual,
    createNeonHttpDb: (...args: unknown[]) => mockCreateNeonHttpDb(...args),
  };
});

vi.mock('../auth', () => ({
  getAuth: (...args: unknown[]) => mockGetAuth(...args),
}));

vi.mock('../runtime-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../runtime-env')>();
  return {
    ...actual,
    getCloudflareEnv: () => mockGetCloudflareEnv(),
    getGatewayServiceBinding: () => mockGetGatewayServiceBinding(),
  };
});

import { getDemoKeysStore, type MaskedApiKeyRecord } from '../credentials-store';
import { GET as getKeys, POST as postKeys } from '@/app/api/keys/route';
import {
  GET as getTelemetry,
  type AccountTelemetryPayload,
} from '@/app/api/keys/telemetry/route';
import { GET as getOpenApi } from '@/app/openapi.json/route';
import { GET as getLlmsTxt } from '@/app/llms.txt/route';
import { GET as getLlmsFullTxt } from '@/app/llms-full.txt/route';
import { GET as getGatewaySkill } from '@/app/SKILL.md/route';
import { GET as getMcpSkill } from '@/app/.well-known/agent-skills/wireseal-mcp/SKILL.md/route';

describe('Wireseal V5.0 Scoped Virtual Keys, Multi-Day Telemetry & Machine Docs', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.DATABASE_URL;
    delete process.env.ENVIRONMENT;
    delete process.env.VERCEL_ENV;
    delete process.env.TURNSTILE_SECRET_KEY;
    delete process.env.WIRESEAL_INTERNAL_SECRET;
    delete process.env.INTERNAL_VERIFIER_SECRET;
    getDemoKeysStore().clear();
    mockCreateNeonHttpDb.mockReset();
    mockGetAuth.mockReset();
    mockGetAuth.mockResolvedValue({
      api: {
        getSession: vi.fn(async () => null),
      },
    });
    mockGetCloudflareEnv.mockReset();
    mockGetCloudflareEnv.mockResolvedValue(null);
    mockGetGatewayServiceBinding.mockReset();
    mockGetGatewayServiceBinding.mockResolvedValue(null);
    mockNextHeadersState.current = new Headers({
      host: 'localhost:3000',
      'x-wireseal-demo-session': '1',
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('1. Scoped Virtual Keys API (POST & GET /api/keys)', () => {
    it('mints and lists a fully scoped key in demo mode with trimmed/deduplicated allowedModels, expiresAt, rateLimitMax, and auto-modifiers', async () => {
      const beforeMs = Date.now();
      const postRes = await postKeys(
        new Request('http://localhost:3000/api/keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: '  CI Runner Scoped Key  ',
            expiresInDays: 7,
            rateLimitMax: 30,
            scopePreset: 'custom',
            allowedModels: [
              '  openai/gpt-6.2-sol  ',
              'google/gemini-helium',
              'openai/gpt-6.2-sol',
              '   ',
            ],
            redactSecrets: true,
            compactContext: true,
            cacheEnabled: true,
          }),
        }),
      );
      const afterMs = Date.now();

      expect(postRes.status).toBe(201);
      const created = (await postRes.json()) as MaskedApiKeyRecord & { plaintextKey: string };
      expect(created.name).toBe('CI Runner Scoped Key');
      expect(created.plaintextKey).toMatch(/^wsl_live_/);
      expect(created.enabled).toBe(true);
      expect(created.rateLimitMax).toBe(30);
      expect(created.scopePreset).toBe('custom');
      expect(created.zdrOnly).toBe(false);
      expect(created.allowedModels).toEqual(['openai/gpt-6.2-sol', 'google/gemini-helium']);
      expect(created.redactSecrets).toBe(true);
      expect(created.compactContext).toBe(true);
      expect(created.cacheEnabled).toBe(true);
      expect(created.expiresAt).not.toBeNull();

      const expiresAtMs = Date.parse(created.expiresAt!);
      const sevenDaysMs = 7 * 86_400_000;
      expect(expiresAtMs).toBeGreaterThanOrEqual(beforeMs + sevenDaysMs - 1_000);
      expect(expiresAtMs).toBeLessThanOrEqual(afterMs + sevenDaysMs + 1_000);

      // GET /api/keys returns identical parsed scoped fields
      const getRes = await getKeys(new Request('http://localhost:3000/api/keys'));
      expect(getRes.status).toBe(200);
      const listed = (await getRes.json()) as { keys: MaskedApiKeyRecord[]; mode: string };
      expect(listed.mode).toBe('demo');
      expect(listed.keys).toHaveLength(1);
      expect(listed.keys[0]).toMatchObject({
        id: created.id,
        name: 'CI Runner Scoped Key',
        enabled: true,
        rateLimitMax: 30,
        scopePreset: 'custom',
        zdrOnly: false,
        allowedModels: ['openai/gpt-6.2-sol', 'google/gemini-helium'],
        redactSecrets: true,
        compactContext: true,
        cacheEnabled: true,
        expiresAt: created.expiresAt,
      });
    });

    it('defaults scopePreset to zdr when zdrOnly=true, and sets zdrOnly=true when scopePreset=zdr, and supports expiresInDays=null', async () => {
      const resA = await postKeys(
        new Request('http://localhost:3000/api/keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'ZDR Flag Key',
            zdrOnly: true,
            expiresInDays: null,
          }),
        }),
      );
      expect(resA.status).toBe(201);
      const keyA = (await resA.json()) as MaskedApiKeyRecord;
      expect(keyA.zdrOnly).toBe(true);
      expect(keyA.scopePreset).toBe('zdr');
      expect(keyA.expiresAt).toBeNull();
      expect(keyA.rateLimitMax).toBe(120);

      const resB = await postKeys(
        new Request('http://localhost:3000/api/keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Preset ZDR Key',
            scopePreset: 'zdr',
            rateLimitMax: 60,
          }),
        }),
      );
      expect(resB.status).toBe(201);
      const keyB = (await resB.json()) as MaskedApiKeyRecord;
      expect(keyB.zdrOnly).toBe(true);
      expect(keyB.scopePreset).toBe('zdr');
      expect(keyB.rateLimitMax).toBe(60);
    });

    it('rejects out-of-range expiresInDays, rateLimitMax, invalid scopePreset, and >50 allowedModels with HTTP 400', async () => {
      const invalidPayloads = [
        { name: 'Zero expiry', expiresInDays: 0 },
        { name: 'Negative expiry', expiresInDays: -7 },
        { name: 'Over 365d', expiresInDays: 366 },
        { name: 'Fractional expiry', expiresInDays: 7.5 },
        { name: 'Zero RPM', rateLimitMax: 0 },
        { name: 'Over 120 RPM', rateLimitMax: 121 },
        { name: 'Fractional RPM', rateLimitMax: 30.5 },
        { name: 'Bad preset', scopePreset: 'unlimited' },
        {
          name: 'Too many models',
          scopePreset: 'custom',
          allowedModels: Array.from({ length: 51 }, (_, i) => `provider/model-${i}`),
        },
      ];

      for (const payload of invalidPayloads) {
        const res = await postKeys(
          new Request('http://localhost:3000/api/keys', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }),
        );
        expect(res.status, `Expected 400 for ${payload.name}`).toBe(400);
      }
    });

    it('persists expiresAt, rateLimitMax, and full ApiKeyMetadata in Neon and parses all scoped fields on GET /api/keys', { timeout: 30_000 }, async ({ onTestFinished }) => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      mockGetAuth.mockResolvedValue({
        api: {
          getSession: vi.fn(async () => ({ user: { id: 'usr_neon_v50' } })),
        },
      });
      mockNextHeadersState.current = new Headers({ host: 'wireseal.dev' });

      const { db, pg } = await createTestNeon();
      onTestFinished(() => pg.close());
      await db.insert(user).values({ id: 'usr_neon_v50', name: 'Owner', email: 'owner@example.com' });
      mockCreateNeonHttpDb.mockReturnValue(db);
      const listedRows = [
        {
          id: 'key_neon_scoped_1',
          name: 'Neon Fast Key',
          start: 'wsl_live_abcdef',
          prefix: 'wsl_live_',
          enabled: true,
          expiresAt: new Date('2027-01-22T00:00:00.000Z'),
          rateLimitMax: 45,
          metadata: serializeApiKeyMetadata({
            zdrOnly: false,
            scopePreset: 'fast',
            allowedModels: ['google/gemini-helium'],
            redactSecrets: true,
            compactContext: false,
            cacheEnabled: true,
          }),
          createdAt: new Date('2026-12-23T00:00:00.000Z'),
          lastRequest: new Date('2026-12-23T19:00:00.000Z'),
          requestCount: 42,
        },
        {
          id: 'key_neon_legacy_2',
          name: null,
          start: null,
          prefix: 'wsl_live_',
          enabled: true,
          expiresAt: null,
          rateLimitMax: null,
          metadata: null,
          createdAt: new Date('2026-11-01T00:00:00.000Z'),
          lastRequest: null,
          requestCount: 0,
        },
      ];
      const postRes = await postKeys(
        new Request('https://wireseal.dev/api/keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Neon Scoped Key',
            expiresInDays: 30,
            rateLimitMax: 45,
            scopePreset: 'flagship',
            allowedModels: ['openai/gpt-6.2-sol', 'openai/gpt-6.2-sol'],
            redactSecrets: true,
            compactContext: true,
            cacheEnabled: false,
          }),
        }),
      );
      expect(postRes.status).toBe(201);
      const [insertedValues] = await db.select().from(apikey);
      expect(insertedValues).toBeDefined();
      expect(insertedValues!.rateLimitMax).toBe(45);
      expect(insertedValues!.expiresAt).toBeInstanceOf(Date);
      expect(parseApiKeyMetadata(String(insertedValues!.metadata))).toEqual({
        zdrOnly: false,
        scopePreset: 'flagship',
        allowedModels: ['openai/gpt-6.2-sol'],
        redactSecrets: true,
        compactContext: true,
        cacheEnabled: false,
      });

      await db.delete(apikey);
      await db.insert(apikey).values(listedRows.map((row) => ({
        ...row, key: `hash_${row.id}`, userId: 'usr_neon_v50',
      })));
      const getRes = await getKeys(new Request('https://wireseal.dev/api/keys'));
      expect(getRes.status).toBe(200);
      const data = (await getRes.json()) as { keys: MaskedApiKeyRecord[]; mode: string };
      expect(data.mode).toBe('neon');
      expect(data.keys).toHaveLength(2);
      expect(data.keys[0]).toEqual({
        id: 'key_neon_scoped_1',
        name: 'Neon Fast Key',
        start: 'wsl_live_abcdef',
        prefix: 'wsl_live_',
        enabled: true,
        createdAt: '2026-12-23T00:00:00.000Z',
        lastRequest: '2026-12-23T19:00:00.000Z',
        requestCount: 42,
        expiresAt: '2027-01-22T00:00:00.000Z',
        rateLimitMax: 45,
        rateLimitRpd: null,
        rateLimitTpd: null,
        zdrOnly: false,
        scopePreset: 'fast',
        allowedModels: ['google/gemini-helium'],
        redactSecrets: true,
        compactContext: false,
        cacheEnabled: true,
      });
      // Legacy row with null metadata & rateLimitMax defaults gracefully
      expect(data.keys[1]).toEqual({
        id: 'key_neon_legacy_2',
        name: 'Wireseal Key',
        start: 'wsl_live_',
        prefix: 'wsl_live_',
        enabled: true,
        createdAt: '2026-11-01T00:00:00.000Z',
        lastRequest: null,
        requestCount: 0,
        expiresAt: null,
        rateLimitMax: 120,
        rateLimitRpd: null,
        rateLimitTpd: null,
        zdrOnly: false,
        scopePreset: 'all',
        allowedModels: [],
        redactSecrets: false,
        compactContext: false,
        cacheEnabled: false,
      });
    });
  });

  describe('2. Multi-Day Telemetry Proxy (GET /api/keys/telemetry?days=...)', () => {
    it('returns 401 when unauthenticated', async () => {
      mockNextHeadersState.current = new Headers({ host: 'wireseal.dev' });
      const res = await getTelemetry(
        new Request('https://wireseal.dev/api/keys/telemetry?days=30'),
      );
      expect(res.status).toBe(401);
    });

    it('returns backward-compatible empty V5.0 shape in demo mode and clamps days to 1..30 (default 7)', async () => {
      const cases: Array<[string, number]> = [
        ['http://localhost:3000/api/keys/telemetry', 7],
        ['http://localhost:3000/api/keys/telemetry?days=30', 30],
        ['http://localhost:3000/api/keys/telemetry?days=0', 1],
        ['http://localhost:3000/api/keys/telemetry?days=-12', 1],
        ['http://localhost:3000/api/keys/telemetry?days=999', 30],
        ['http://localhost:3000/api/keys/telemetry?days=not-a-number', 7],
      ];

      for (const [url, expectedDays] of cases) {
        const res = await getTelemetry(new Request(url));
        expect(res.status).toBe(200);
        const json = (await res.json()) as AccountTelemetryPayload;
        expect(json.available).toBe(false);
        expect(json.daysRequested).toBe(expectedDays);
        expect(json.dailySeries).toEqual([]);
        expect(json.byApiKey).toEqual([]);
        expect(json.byModel).toEqual([]);
        expect(json.recentLogs).toEqual([]);
        expect(json.totalsInWindow).toEqual({
          requests: 0,
          promptTokens: 0,
          completionTokens: 0,
          cachedTokens: 0,
          cacheHits: 0,
          errors: 0,
          failovers: 0,
          avgLatencyMs: 0,
          estimatedUsdSaved: 0,
        });
        expect(json.requestsToday).toBe(0);
        expect(json.byProvider).toEqual({});
        expect(json.activeCooldowns).toEqual([]);
      }
    });

    it.each([
      {},
      { error: 'unavailable' },
      { requestsToday: 9, userId: 'different' },
      { requestsToday: 9, daysRequested: 30 },
      { requestsToday: 9, available: false },
      { requestsToday: 9, dailySeries: [null] },
      { requestsToday: 9, byApiKey: [false] },
      { requestsToday: 9, byProvider: { demo: -9 } },
      { requestsToday: 9, recentLogs: [{}] },
      { requestsToday: 9, totalsInWindow: { estimatedUsdSaved: 'unknown' } },
    ])('treats unrelated or incomplete telemetry as unavailable %#', async (body) => {
      process.env.DATABASE_URL = 'postgres://localhost/example';
      process.env.WIRESEAL_INTERNAL_SECRET = crypto.randomUUID();
      mockGetAuth.mockResolvedValue({
        api: { getSession: vi.fn(async () => ({ user: { id: 'current' } })) },
      });
      mockNextHeadersState.current = new Headers({ host: 'wireseal.dev' });
      const fetch = vi.fn(async () => Response.json(body));
      mockGetGatewayServiceBinding.mockResolvedValue({ fetch });
      const res = await getTelemetry(new Request('https://wireseal.dev/api/keys/telemetry?days=7'));
      expect(fetch).toHaveBeenCalledOnce();
      expect(res.headers.get('Cache-Control')).toContain('no-store');
      expect(await res.json()).toMatchObject({
        available: false, requestsToday: 0, daysRequested: 7, userId: 'current',
      });
    });

    it('matches the explicitly requested day and discards a reply for a different day', async () => {
      process.env.DATABASE_URL = 'postgres://localhost/example';
      process.env.WIRESEAL_INTERNAL_SECRET = crypto.randomUUID();
      mockGetAuth.mockResolvedValue({
        api: { getSession: vi.fn(async () => ({ user: { id: 'current' } })) },
      });
      mockNextHeadersState.current = new Headers({ host: 'wireseal.dev' });
      const fetch = vi.fn(async () => Response.json({ day: '2025-01-02', requestsToday: 3 }));
      mockGetGatewayServiceBinding.mockResolvedValue({ fetch });
      for (const day of ['2025-01-01', '2025-01-02']) {
        const response = await getTelemetry(new Request('https://wireseal.dev/api/keys/telemetry?day=' + day));
        expect((await response.json()).available).toBe(day === '2025-01-02');
      }
    });

    it.each(['headers', 'body'])('bounds the complete telemetry read on stalled %s', async (stage) => {
      vi.useFakeTimers();
      try {
        process.env.DATABASE_URL = 'postgres://localhost/example';
        process.env.WIRESEAL_INTERNAL_SECRET = crypto.randomUUID();
        mockGetAuth.mockResolvedValue({
          api: { getSession: vi.fn(async () => ({ user: { id: 'current' } })) },
        });
        mockNextHeadersState.current = new Headers({ host: 'wireseal.dev' });
        let signal: AbortSignal | undefined;
        const fetch = vi.fn(async (_url: string | Request, init?: RequestInit) => {
          signal = init?.signal ?? undefined;
          return stage === 'body' ? new Response(new ReadableStream()) : new Promise<never>(() => {});
        });
        mockGetGatewayServiceBinding.mockResolvedValue({ fetch });
        let done = false;
        const pending = getTelemetry(new Request('https://wireseal.dev/api/keys/telemetry?days=7'))
          .then(async (res) => { done = true; return res.json(); });
        await vi.advanceTimersByTimeAsync(5_001);
        expect(done).toBe(true);
        expect(signal?.aborted).toBe(true);
        expect((await pending).available).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('forwards ?days=30 to Gateway /v1/account/telemetry and returns complete V5.0 payload', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      process.env.WIRESEAL_INTERNAL_SECRET = 'internal_secret_v50';
      process.env.NEXT_PUBLIC_API_BASE_URL = 'https://api.wireseal.dev';
      mockGetAuth.mockResolvedValue({
        api: {
          getSession: vi.fn(async () => ({ user: { id: 'usr_telemetry_30d' } })),
        },
      });
      mockNextHeadersState.current = new Headers({ host: 'wireseal.dev' });

      const gatewayPayload = {
        userId: 'usr_telemetry_30d',
        day: '2026-12-23',
        daysRequested: 30,
        requestsToday: 18,
        promptTokensToday: 12400,
        completionTokensToday: 3200,
        failoversDodgedToday: 2,
        estimatedUsdSavedToday: 0.42,
        byProvider: { groq: 12, openrouter: 6 },
        activeCooldowns: [],
        dailySeries: [
          {
            day: '2026-12-23',
            requests: 18,
            promptTokens: 12400,
            completionTokens: 3200,
            cachedTokens: 4100,
            cacheHits: 5,
            errors: 1,
            failovers: 2,
            avgLatencyMs: 240,
            estimatedUsdSaved: 0.42,
          },
        ],
        byApiKey: [
          {
            apiKeyId: 'key_ci_1',
            requests: 18,
            promptTokens: 12400,
            completionTokens: 3200,
            errors: 1,
            failovers: 2,
            lastUsedAtMs: 1_798_050_000_000,
          },
        ],
        byModel: [
          {
            modelId: 'openai/gpt-6.2-sol',
            requests: 18,
            promptTokens: 12400,
            completionTokens: 3200,
            cachedTokens: 4100,
            cacheHits: 5,
            errors: 1,
            failovers: 2,
            avgLatencyMs: 240,
          },
        ],
        recentLogs: [
          {
            timestampMs: 1_798_050_000_000,
            apiKeyId: 'key_ci_1',
            modelRequested: 'openai/gpt-6.2-sol:redact:cache',
            modelServed: 'openai/gpt-6.2-sol',
            provider: 'groq',
            status: 200,
            latencyMs: 185,
            promptTokens: 800,
            completionTokens: 190,
            cachedTokens: 400,
            cacheHit: true,
            failovers: 0,
            redactedCount: 2,
            webSearchSources: 0,
            receiptId: 'rcpt_01JWG8K4Q9ABCDEF1234',
          },
        ],
        totalsInWindow: {
          requests: 18,
          promptTokens: 12400,
          completionTokens: 3200,
          cachedTokens: 4100,
          cacheHits: 5,
          errors: 1,
          failovers: 2,
          avgLatencyMs: 240,
          estimatedUsdSaved: 0.42,
        },
      };

      const gwFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        expect(url.pathname).toBe('/v1/account/telemetry');
        expect(url.searchParams.get('userId')).toBe('usr_telemetry_30d');
        expect(url.searchParams.get('days')).toBe('30');
        expect(url.searchParams.get('day')).toBe('2026-12-23');
        expect((init?.headers as Record<string, string> | undefined)?.['X-Wireseal-Internal-Secret']).toBe(
          'internal_secret_v50',
        );
        return new Response(JSON.stringify(gatewayPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });
      mockGetGatewayServiceBinding.mockResolvedValue({ fetch: gwFetch });

      const res = await getTelemetry(
        new Request('https://wireseal.dev/api/keys/telemetry?days=30&day=2026-12-23'),
      );
      expect(res.status).toBe(200);
      expect(gwFetch).toHaveBeenCalledTimes(1);

      const json = (await res.json()) as AccountTelemetryPayload;
      expect(json.available).toBe(true);
      expect(json.daysRequested).toBe(30);
      expect(json.dailySeries).toHaveLength(1);
      expect(json.dailySeries[0]?.cacheHits).toBe(5);
      expect(json.byApiKey[0]?.apiKeyId).toBe('key_ci_1');
      expect(json.byModel[0]?.modelId).toBe('openai/gpt-6.2-sol');
      expect(json.recentLogs[0]?.redactedCount).toBe(2);
      expect(json.recentLogs[0]?.cacheHit).toBe(true);
      expect(json.totalsInWindow.cachedTokens).toBe(4100);
    });

    it('gracefully fills V5.0 array and totalsInWindow defaults when Gateway returns a legacy payload', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      process.env.WIRESEAL_INTERNAL_SECRET = 'internal_secret_v50';
      mockGetAuth.mockResolvedValue({
        api: {
          getSession: vi.fn(async () => ({ user: { id: 'usr_legacy_gw' } })),
        },
      });
      mockNextHeadersState.current = new Headers({ host: 'wireseal.dev' });

      mockGetGatewayServiceBinding.mockResolvedValue({
        fetch: vi.fn(
          async () =>
            new Response(
              JSON.stringify({
                userId: 'usr_legacy_gw',
                day: '2026-12-23',
                requestsToday: 5,
                promptTokensToday: 500,
                completionTokensToday: 200,
                failoversDodgedToday: 1,
                estimatedUsdSavedToday: 0.05,
                byProvider: { openrouter: 5 },
                activeCooldowns: [],
              }),
              { status: 200 },
            ),
        ),
      });

      const res = await getTelemetry(
        new Request('https://wireseal.dev/api/keys/telemetry?days=14'),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as AccountTelemetryPayload;
      expect(json.available).toBe(true);
      expect(json.daysRequested).toBe(14);
      expect(json.requestsToday).toBe(5);
      expect(json.dailySeries).toEqual([]);
      expect(json.byApiKey).toEqual([]);
      expect(json.byModel).toEqual([]);
      expect(json.recentLogs).toEqual([]);
      expect(json.totalsInWindow.requests).toBe(0);
    });
  });

  describe('3. Wireseal V5.0 Machine Docs Parity', () => {
    it('serves OpenAPI 3.1 v5.5.0 with V5 headers, provider routing, /api/keys, /v1/observatory, and /v1/account/cooldowns/clear', async () => {
      const res = await getOpenApi();
      expect(res.status).toBe(200);
      const spec = (await res.json()) as {
        info: { version: string; title: string };
        components: {
          headers: Record<string, unknown>;
          parameters: Record<string, unknown>;
          schemas: Record<string, unknown>;
        };
        paths: Record<string, Record<string, unknown>>;
      };

      expect(spec.info.version).toBe('5.5.0');
      expect(spec.info.title).toContain('V5.5');
      expect(spec.paths['/v1/route/explain']?.get).toBeDefined();
      const post = spec.paths['/v1/route/explain']?.post;
      const schema = ['requestBody', 'content', 'application/json', 'schema'];
      expect(post).toHaveProperty([...schema, 'required'], ['model']);
      expect(post).toHaveProperty(
        [...schema, 'properties'],
        expect.objectContaining({
          tools: expect.objectContaining({ type: ['array', 'null'] }),
          reasoning_effort: expect.objectContaining({ type: ['string', 'null'] }),
          reasoning: expect.objectContaining({ type: ['object', 'null'] }),
          response_format: expect.any(Object),
          stream: expect.objectContaining({ default: false }),
          temperature: expect.objectContaining({ minimum: 0, maximum: 2 }),
        }),
      );
      expect(spec.components.schemas.RouteExplanation).toHaveProperty(
        'properties.skippedCandidates.items.properties.model.type',
        'string',
      );
      expect(spec.components.headers[WIRESEAL_HEADERS.HEDGED]).toMatchObject({
        schema: { type: 'string', enum: ['true', 'false'] },
      });
      expect(spec.components.headers[WIRESEAL_HEADERS.HEDGE_DELAY_MS]).toBeDefined();
      expect(spec.components.headers[WIRESEAL_HEADERS.CACHE]).toBeDefined();
      expect(spec.components.headers[WIRESEAL_HEADERS.CACHE_READ_TOKENS]).toBeDefined();
      expect(spec.components.headers[WIRESEAL_HEADERS.REDACTED_COUNT]).toBeDefined();
      expect(spec.components.headers[WIRESEAL_HEADERS.COMPACTED_CHARS]).toBeDefined();
      expect(spec.components.headers[WIRESEAL_HEADERS.WEB_SEARCH]).toBeDefined();
      expect(spec.components.headers[WIRESEAL_HEADERS.STRUCTURED_OUTPUT]).toBeDefined();
      expect(spec.components.parameters.RedactHeader).toBeDefined();
      expect(spec.components.parameters.CompactHeader).toBeDefined();
      expect(spec.components.parameters.OnlineHeader).toBeDefined();
      expect(spec.components.parameters.CacheHeader).toBeDefined();
      expect(spec.components.parameters.SessionIdHeader).toBeDefined();
      expect(spec.paths['/api/keys']).toBeDefined();
      expect(spec.paths['/api/keys']?.patch).toBeDefined();
      expect(spec.paths['/api/keys/telemetry']).toBeDefined();
      expect(spec.paths['/v1/observatory']?.get).toBeDefined();
      expect(spec.paths['/v1/account/cooldowns/clear']?.post).toBeDefined();
    });

    it('explains chat route previews and hedge headers in the full reference and agent skills', async () => {
      for (const response of [await getLlmsFullTxt(), await getGatewaySkill(), getMcpSkill()]) {
        const doc = await response.text();
        expect(doc).toContain('/v1/route/explain');
        expect(doc).toContain(':fast');
        expect(doc).toContain('pre-first-byte hedging');
        expect(doc).toContain(WIRESEAL_HEADERS.HEDGED);
        expect(doc).toContain(WIRESEAL_HEADERS.HEDGE_DELAY_MS);
      }
    });

    it('documents V5.0 capabilities across llms.txt, llms-full.txt, and apps/web/public/server.json', async () => {
      const [llmsRes, llmsFullRes] = await Promise.all([getLlmsTxt(), getLlmsFullTxt()]);
      expect(llmsRes.status).toBe(200);
      expect(llmsFullRes.status).toBe(200);

      const llms = await llmsRes.text();
      const llmsFull = await llmsFullRes.text();

      expect(llms).toContain('5.5.0');
      expect(llmsFull).toContain('5.5.0');

      for (const doc of [llms, llmsFull]) {
        expect(doc).toContain('/v1/route/explain');
        expect(doc).toContain(':redact');
        expect(doc).toContain(':compact');
        expect(doc).toContain(':cache');
        expect(doc).toContain(':online');
        expect(doc).toContain('@wireseal/sdk');
        expect(doc).toContain('pip install wireseal');
        expect(doc).toContain('Scoped Virtual Keys');
        expect(doc).toContain('/api/keys/telemetry');
      }

      const serverJson = JSON.parse(
        readFileSync(resolve(import.meta.dirname, '../../../public/server.json'), 'utf8'),
      ) as { version: string; description: string };
      expect(serverJson.version).toBe('5.5.0');
      expect(serverJson.description.length).toBeLessThanOrEqual(100);
      expect(serverJson.description).toContain('Ed25519');
    });
  });
});
