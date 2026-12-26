// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  decryptSecret,
  encryptSecret,
  UPSTREAM_PROVIDER_IDS,
  type WiresealReceipt,
} from '@wireseal/shared';
import { serializeApiKeyMetadata } from '@wireseal/db';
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

import {
  getDemoKeysStore,
  serializeStoredOAuthEnvelope,
  type MaskedApiKeyRecord,
} from '../credentials-store';
import { POST as postClearCooldowns } from '@/app/api/account/cooldowns/clear/route';
import {
  GET as getObs,
  POST as postObs,
} from '@/app/api/observability/route';
import { POST as postBatchVerify } from '@/app/api/verify/live/batch/route';
import { GET as getBalances } from '@/app/api/credentials/balances/route';
import { PATCH as patchKeys, POST as postKeys } from '@/app/api/keys/route';
import { GET as getMarkdown } from '@/app/api/markdown/[[...slug]]/route';
import { GET as getSkillMd } from '@/app/SKILL.md/route';
import { GET as getSearch } from '@/app/.well-known/search/route';
import sitemap from '@/app/sitemap';
import { ALL_GUIDE_PAGES } from '@/app/guides/guides-catalog';
import { parseEnvKeysText } from '@/components/keys-console/env-import-modal';

const TEST_MASTER_KEY = Buffer.alloc(32, 0x42).toString('base64');

describe('Carbon High Audit Fixes (apps/web)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.DATABASE_URL;
    delete process.env.ENVIRONMENT;
    delete process.env.WIRESEAL_BYOK_MASTER_KEY;
    delete process.env.WIRESEAL_INTERNAL_SECRET;
    delete process.env.INTERNAL_VERIFIER_SECRET;
    delete process.env.VERIFIER_INTERNAL_URL;
    delete process.env.VERIFIER_URL;
    getDemoKeysStore().clear();
    mockCreateNeonHttpDb.mockReset();
    mockGetAuth.mockReset();
    mockGetAuth.mockResolvedValue({
      api: { getSession: vi.fn(async () => null) },
    });
    mockGetCloudflareEnv.mockReset();
    mockGetCloudflareEnv.mockResolvedValue(null);
    mockGetGatewayServiceBinding.mockReset();
    mockGetGatewayServiceBinding.mockResolvedValue(null);
    mockNextHeadersState.current = new Headers({ host: 'wireseal.dev' });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('P0-1: POST /api/account/cooldowns/clear mutually exclusive payload', () => {
    it('sends only { userId, provider } or { userId, clearAll: true } and never both', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      process.env.WIRESEAL_INTERNAL_SECRET = 'internal_secret_test';
      mockGetAuth.mockResolvedValue({
        api: { getSession: vi.fn(async () => ({ user: { id: 'usr_cd_1' } })) },
      });

      const sentBodies: Array<Record<string, unknown>> = [];
      mockGetGatewayServiceBinding.mockResolvedValue({
        fetch: vi.fn(async (_url, init) => {
          sentBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }),
      });

      const r1 = await postClearCooldowns(
        new Request('https://wireseal.dev/api/account/cooldowns/clear', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: 'groq', keyLabel: 'primary' }),
        }),
      );
      expect(r1.status).toBe(200);
      expect(sentBodies[0]).toEqual({
        userId: 'usr_cd_1',
        provider: 'groq',
        keyLabel: 'primary',
      });
      expect(sentBodies[0]?.clearAll).toBeUndefined();

      const r2 = await postClearCooldowns(
        new Request('https://wireseal.dev/api/account/cooldowns/clear', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: 'groq', clearAll: true }),
        }),
      );
      expect(r2.status).toBe(400);

      const r3 = await postClearCooldowns(
        new Request('https://wireseal.dev/api/account/cooldowns/clear', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clearAll: true }),
        }),
      );
      expect(r3.status).toBe(200);
      expect(sentBodies[1]).toEqual({
        userId: 'usr_cd_1',
        clearAll: true,
      });
      expect(sentBodies[1]?.provider).toBeUndefined();
    });
  });

  describe('P0-2: WebMcpBridge has zero static catalog imports', () => {
    it('does not statically import @wireseal/shared or model-slugs', () => {
      const src = readFileSync(
        resolve(import.meta.dirname, '../../components/webmcp-bridge.tsx'),
        'utf8',
      );
      expect(src).not.toMatch(/^import\s+.*from\s+['"]@wireseal\/shared/m);
      expect(src).not.toMatch(/^import\s+.*from\s+['"]@\/lib\/model-slugs/m);
      expect(src).toContain("import('@wireseal/shared/models')");
      expect(src).toContain("import('@wireseal/shared/media-models')");
      expect(src).toContain("import('@/lib/model-slugs')");
    });
  });

  describe('P0-3: Observability SSRF, Sentry DSN, Redirects, PostHog, Langfuse, AAD, Rate Limit & Try/Catch', () => {
    it('blocks trailing-dot, multicast/benchmark IPv4, IPv6 special ranges, and non-sentry credentials', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      process.env.WIRESEAL_BYOK_MASTER_KEY = TEST_MASTER_KEY;
      mockGetAuth.mockResolvedValue({
        api: { getSession: vi.fn(async () => ({ user: { id: 'usr_obs_ssrf' } })) },
      });

      const blockedUrls = [
        { targetType: 'webhook', url: 'https://localhost./hook' },
        { targetType: 'webhook', url: 'https://[::]/hook' },
        { targetType: 'webhook', url: 'https://[::1]/hook' },
        { targetType: 'webhook', url: 'https://[fe90::1]/hook' },
        { targetType: 'webhook', url: 'https://[ff02::1]/hook' },
        { targetType: 'webhook', url: 'https://[64:ff9b::127.0.0.1]/hook' },
        { targetType: 'webhook', url: 'https://[2002:7f00:1::1]/hook' },
        { targetType: 'webhook', url: 'https://[100::1]/hook' },
        { targetType: 'webhook', url: 'https://[::127.0.0.1]/hook' },
        { targetType: 'webhook', url: 'https://198.18.0.1/hook' },
        { targetType: 'webhook', url: 'https://224.0.0.1/hook' },
        { targetType: 'webhook', url: 'https://user@hooks.example.com/hook' },
        { targetType: 'sentry', url: 'https://key:password@o123.ingest.sentry.io/456' },
      ];

      for (const item of blockedUrls) {
        const res = await postObs(
          new Request('https://wireseal.dev/api/observability', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'create',
              targetType: item.targetType,
              endpointUrl: item.url,
            }),
          }),
        );
        expect(res.status, `Expected 400 for ${item.url}`).toBe(400);
      }
    });

    it('formats Sentry DSN envelope, PostHog, Langfuse Basic auth, blocks 3xx redirects, and enforces 6/min test rate limit', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      process.env.WIRESEAL_BYOK_MASTER_KEY = TEST_MASTER_KEY;
      mockGetAuth.mockResolvedValue({
        api: { getSession: vi.fn(async () => ({ user: { id: 'usr_obs_pings' } })) },
      });

      const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
      const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, init });
        if (new URL(url).hostname === 'redirect.example.com') {
          return new Response(null, { status: 302, headers: { Location: 'https://169.254.169.254/' } });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      });
      vi.stubGlobal('fetch', fetchMock);

      // 1. Sentry DSN test ping -> envelope URL with X-Sentry-Auth & redirect: manual
      const sentryRes = await postObs(
        new Request('https://wireseal.dev/api/observability', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'test',
            targetType: 'sentry',
            endpointUrl: 'https://abc123key@o999.ingest.sentry.io/42',
          }),
        }),
      );
      expect(sentryRes.status).toBe(200);
      expect(await sentryRes.json()).toEqual({ ok: true, status: 200 });
      expect(calls[0]?.url).toBe('https://o999.ingest.sentry.io/api/42/envelope/');
      expect(calls[0]?.init?.redirect).toBe('manual');
      expect((calls[0]?.init?.headers as Record<string, string>)['X-Sentry-Auth']).toContain(
        'sentry_key=abc123key',
      );

      // 2. PostHog test ping body
      const phRes = await postObs(
        new Request('https://wireseal.dev/api/observability', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'test',
            targetType: 'posthog',
            endpointUrl: 'https://us.i.posthog.com/capture/',
            secret: 'phc_secret_key',
          }),
        }),
      );
      expect(phRes.status).toBe(200);
      expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({
        api_key: 'phc_secret_key',
        event: 'wireseal_test_ping',
        distinct_id: 'wireseal_test',
        properties: { source: 'wireseal', test: true },
      });

      // 3. Langfuse Basic auth + batch event-create
      const lfRes = await postObs(
        new Request('https://wireseal.dev/api/observability', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'test',
            targetType: 'langfuse',
            endpointUrl: 'https://cloud.langfuse.com/api/public/ingestion',
            secret: 'pk-lf-123:sk-lf-456',
          }),
        }),
      );
      expect(lfRes.status).toBe(200);
      expect((calls[2]?.init?.headers as Record<string, string>).Authorization).toBe(
        `Basic ${Buffer.from('pk-lf-123:sk-lf-456', 'utf8').toString('base64')}`,
      );
      const lfBody = JSON.parse(String(calls[2]?.init?.body)) as {
        batch: Array<{ type: string; body: { name: string; metadata: { test: boolean } } }>;
      };
      expect(lfBody.batch[0]?.type).toBe('event-create');
      expect(lfBody.batch[0]?.body.name).toBe('wireseal_test_ping');
      expect(lfBody.batch[0]?.body.metadata.test).toBe(true);

      // 4. 3xx Redirect rejected
      const redirRes = await postObs(
        new Request('https://wireseal.dev/api/observability', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'test',
            targetType: 'webhook',
            endpointUrl: 'https://redirect.example.com/hook',
          }),
        }),
      );
      expect(redirRes.status).toBe(200);
      expect(await redirRes.json()).toEqual({
        ok: false,
        status: 302,
        error: 'Redirects are blocked for webhook safety.',
      });

      // 5 & 6 succeed, 7th hits 429 rate limit
      for (let i = 0; i < 2; i++) {
        const okRes = await postObs(
          new Request('https://wireseal.dev/api/observability', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'test',
              targetType: 'webhook',
              endpointUrl: 'https://hooks.example.com/wireseal',
            }),
          }),
        );
        expect(okRes.status).toBe(200);
      }

      const limitedRes = await postObs(
        new Request('https://wireseal.dev/api/observability', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'test',
            targetType: 'webhook',
            endpointUrl: 'https://hooks.example.com/wireseal',
          }),
        }),
      );
      expect(limitedRes.status).toBe(429);
    });

    it('encrypts with per-config AAD on create and returns clean 500 JSON on Drizzle error', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      process.env.WIRESEAL_BYOK_MASTER_KEY = TEST_MASTER_KEY;
      mockGetAuth.mockResolvedValue({
        api: { getSession: vi.fn(async () => ({ user: { id: 'usr_obs_aad' } })) },
      });

      let insertedRow: Record<string, unknown> | null = null;
      mockCreateNeonHttpDb.mockReturnValue({
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(async () => []),
          })),
        })),
        insert: vi.fn(() => ({
          values: vi.fn(async (vals: Record<string, unknown>) => {
            insertedRow = vals;
            return [];
          }),
        })),
      });

      const createRes = await postObs(
        new Request('https://wireseal.dev/api/observability', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'create',
            name: 'My Hook',
            targetType: 'webhook',
            endpointUrl: 'https://hooks.example.com/wireseal',
            secret: 'whsec_test_123',
          }),
        }),
      );
      expect(createRes.status).toBe(201);
      expect(insertedRow).not.toBeNull();
      const rowId = String(insertedRow!.id);

      // Must decrypt with AAD `${userId}:obs:${id}:endpoint` / `:secret`
      const decryptedUrl = await decryptSecret(
        {
          algorithm: 'AES-256-GCM',
          ciphertext: String(insertedRow!.endpointCiphertext),
          iv: String(insertedRow!.endpointIv),
          authTag: String(insertedRow!.endpointAuthTag),
        },
        TEST_MASTER_KEY,
        `usr_obs_aad:obs:${rowId}:endpoint`,
      );
      expect(decryptedUrl).toBe('https://hooks.example.com/wireseal');

      const decryptedSec = await decryptSecret(
        {
          algorithm: 'AES-256-GCM',
          ciphertext: String(insertedRow!.secretCiphertext),
          iv: String(insertedRow!.secretIv),
          authTag: String(insertedRow!.secretAuthTag),
        },
        TEST_MASTER_KEY,
        `usr_obs_aad:obs:${rowId}:secret`,
      );
      expect(decryptedSec).toBe('whsec_test_123');

      // Legacy row encrypted without AAD (undefined) still decrypts cleanly on action === 'test' by id
      const legacyEp = await encryptSecret('https://hooks.example.com/legacy', TEST_MASTER_KEY);
      const legacySec = await encryptSecret('legacy_secret_value', TEST_MASTER_KEY);
      mockCreateNeonHttpDb.mockReturnValue({
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => ({
              limit: vi.fn(async () => [
                {
                  id: 'obs_legacy_row_1',
                  userId: 'usr_obs_aad',
                  targetType: 'posthog',
                  endpointCiphertext: legacyEp.ciphertext,
                  endpointIv: legacyEp.iv,
                  endpointAuthTag: legacyEp.authTag,
                  secretCiphertext: legacySec.ciphertext,
                  secretIv: legacySec.iv,
                  secretAuthTag: legacySec.authTag,
                },
              ]),
            })),
          })),
        })),
      });
      const legacyFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
      vi.stubGlobal('fetch', legacyFetch);
      const legacyTestRes = await postObs(
        new Request('https://wireseal.dev/api/observability', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'test', id: 'obs_legacy_row_1' }),
        }),
      );
      expect(legacyTestRes.status).toBe(200);
      expect(legacyFetch).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String((legacyFetch.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toMatchObject({
        api_key: 'legacy_secret_value',
        event: 'wireseal_test_ping',
      });

      // Drizzle failure returns clean 500 JSON
      mockCreateNeonHttpDb.mockReturnValue({
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => ({
              orderBy: vi.fn(async () => {
                throw new Error('db connection reset');
              }),
            })),
          })),
        })),
      });
      const errRes = await getObs(new Request('https://wireseal.dev/api/observability'));
      expect(errRes.status).toBe(500);
      expect((await errRes.json()) as { error?: string }).toHaveProperty('error');
    });
  });

  describe('P0-4 & P1-11: POST /api/verify/live/batch sequential execution, trustScore, secret scrubbing & rate-limit order', () => {
    it('does not lock rate limit on invalid payload, runs probes sequentially, reads real trustScore, and scrubs secrets', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      process.env.WIRESEAL_BYOK_MASTER_KEY = TEST_MASTER_KEY;
      process.env.INTERNAL_VERIFIER_SECRET = 'internal_super_secret_token_999';
      mockGetAuth.mockResolvedValue({
        api: { getSession: vi.fn(async () => ({ user: { id: 'usr_batch_1' } })) },
      });

      const userOrSecret = 'sk-or-v1-user_secret_value_abc123456';
      const encryptedOr = await encryptSecret(
        userOrSecret,
        TEST_MASTER_KEY,
        'usr_batch_1:openrouter',
      );

      const orRow = {
        id: 'cred_or_1',
        provider: 'openrouter',
        keyLabel: 'primary',
        credentialType: 'byok',
        keyHint: 'sk-or-•••456',
        ciphertext: encryptedOr.ciphertext,
        iv: encryptedOr.iv,
        authTag: encryptedOr.authTag,
        complianceGate: null,
        complianceAttestedAt: null,
        expiresAt: null,
        createdAt: new Date('2026-12-20T00:00:00Z'),
        updatedAt: new Date('2026-12-20T00:00:00Z'),
      };

      mockCreateNeonHttpDb.mockReturnValue({
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(async () => [orRow]),
          })),
        })),
        query: {
          userProviderCredentials: {
            findMany: vi.fn(async () => [orRow]),
          },
        },
      });

      // Invalid payload must return 400 and NOT consume rate-limit slot
      const badRes = await postBatchVerify(
        new Request('https://wireseal.dev/api/verify/live/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ maxModels: 99 }),
        }),
      );
      expect(badRes.status).toBe(400);

      // Track peak concurrency during sequential batch probe
      let inFlight = 0;
      let maxInFlight = 0;
      let callCount = 0;
      mockGetCloudflareEnv.mockResolvedValue({
        VERIFIER: {
          runLiveProof: vi.fn(async (req) => {
            inFlight++;
            maxInFlight = Math.max(maxInFlight, inFlight);
            await new Promise((r) => setTimeout(r, 15));
            callCount++;
            inFlight--;
            if (callCount === 2) {
              throw new Error(
                `Upstream failed with key ${userOrSecret} and secret internal_super_secret_token_999 and xai-leakedtoken999999`,
              );
            }
            return {
              ok: true as const,
              passed: false,
              nonce: req.nonce,
              durationMs: 120,
              receipt: {
                receiptId: 'rcpt_batch_test_123456',
                upstreamProvider: 'openrouter',
                latencyMs: 120,
              } as WiresealReceipt,
              telemetry: {
                trustScore: 62,
              },
            };
          }),
        },
      });

      const okRes = await postBatchVerify(
        new Request('https://wireseal.dev/api/verify/live/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ maxModels: 2 }),
        }),
      );
      expect(okRes.status).toBe(200);
      expect(maxInFlight).toBe(1);

      const json = (await okRes.json()) as {
        results: Array<{
          ok: boolean;
          passed?: boolean;
          trustScore?: number;
          error?: string;
        }>;
      };
      expect(json.results).toHaveLength(2);
      expect(json.results[0]?.trustScore).toBe(62);
      expect(json.results[1]?.ok).toBe(false);
      expect(json.results[1]?.error).not.toContain(userOrSecret);
      expect(json.results[1]?.error).not.toContain('internal_super_secret_token_999');
      expect(json.results[1]?.error).not.toContain('xai-leakedtoken999999');
      expect(json.results[1]?.error).toContain('[REDACTED]');
    });
  });

  describe('P0-5 & P2-20: EnvImportModal recognizes all Wireseal providers', () => {
    it('detects all UPSTREAM_PROVIDER_IDS from env var names', () => {
      const envLines = UPSTREAM_PROVIDER_IDS.map((pid, idx) => {
        const envKey = `${pid.toUpperCase().replace(/-/g, '_')}_API_KEY`;
        return `${envKey}=generic_provider_token_${String(idx).padStart(4, '0')}_abcdef`;
      }).join('\n');

      const parsed = parseEnvKeysText(envLines);
      const detected = new Set(parsed.map((p) => p.provider));
      for (const pid of UPSTREAM_PROVIDER_IDS) {
        expect(detected.has(pid), `Missing env hint for provider: ${pid}`).toBe(true);
      }
      expect(detected.size).toBe(UPSTREAM_PROVIDER_IDS.length);
    });
  });

  describe('P1-8: Markdown route returns HTTP 200 for all 185 sitemap URLs', () => {
    it('serves 200 text/markdown for every single URL in sitemap()', async () => {
      const entries = await sitemap();
      expect(entries.length).toBeGreaterThanOrEqual(185);

      for (const entry of entries) {
        const url = new URL(entry.url);
        const segments = url.pathname.split('/').filter(Boolean);
        const res = await getMarkdown(
          new NextRequest(`https://wireseal.dev/api/markdown${url.pathname}`),
          { params: Promise.resolve(segments.length > 0 ? { slug: segments } : {}) },
        );
        expect(res.status, `Expected markdown 200 for ${url.pathname}`).toBe(200);
        expect(res.headers.get('content-type')).toContain('text/markdown');
      }
    });
  });

  describe('P1-9: Balances route URLs, Cartesia header, and expired OAuth refresh', () => {
    it('uses updated Kilo/BazaarLink URLs, Cartesia-Version header, and refreshes expired OAuth envelopes', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      process.env.WIRESEAL_BYOK_MASTER_KEY = TEST_MASTER_KEY;
      mockGetAuth.mockResolvedValue({
        api: { getSession: vi.fn(async () => ({ user: { id: 'usr_bal_1' } })) },
      });

      const expiredKiloEnvelope = serializeStoredOAuthEnvelope({
        __wiresealOAuth: 1,
        provider: 'kilo-gateway',
        accessToken: 'kilo_expired_access',
        refreshToken: 'kilo_refresh_token_1',
        expiresAtMs: Date.now() - 60_000,
        clientId: 'https://wireseal.dev/oauth/kilo-client.json',
      });
      const encKilo = await encryptSecret(
        expiredKiloEnvelope,
        TEST_MASTER_KEY,
        'usr_bal_1:kilo-gateway',
      );
      const encBazaar = await encryptSecret(
        'sk-bl-bazaarlink-token',
        TEST_MASTER_KEY,
        'usr_bal_1:bazaarlink',
      );
      const encCartesia = await encryptSecret(
        'sk_car_cartesia_token',
        TEST_MASTER_KEY,
        'usr_bal_1:cartesia',
      );

      mockCreateNeonHttpDb.mockReturnValue({
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(async () => [
              {
                provider: 'kilo-gateway',
                keyLabel: 'primary',
                ciphertext: encKilo.ciphertext,
                iv: encKilo.iv,
                authTag: encKilo.authTag,
                expiresAt: new Date(Date.now() - 60_000),
                createdAt: new Date('2026-12-20T00:00:00Z'),
              },
              {
                provider: 'bazaarlink',
                keyLabel: 'primary',
                ciphertext: encBazaar.ciphertext,
                iv: encBazaar.iv,
                authTag: encBazaar.authTag,
                expiresAt: null,
                createdAt: new Date('2026-12-20T00:00:00Z'),
              },
              {
                provider: 'cartesia',
                keyLabel: 'primary',
                ciphertext: encCartesia.ciphertext,
                iv: encCartesia.iv,
                authTag: encCartesia.authTag,
                expiresAt: null,
                createdAt: new Date('2026-12-20T00:00:00Z'),
              },
            ]),
          })),
        })),
        update: vi.fn(() => ({
          set: vi.fn(() => ({
            where: vi.fn(async () => []),
          })),
        })),
      });

      const seenRequests: Array<{ url: string; headers: Record<string, string> }> = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
          const url = String(input);
          seenRequests.push({
            url,
            headers: (init?.headers as Record<string, string>) ?? {},
          });
          if (url.includes('uts.kiloapps.io/token')) {
            return new Response(
              JSON.stringify({
                access_token: 'kilo_refreshed_access_token',
                refresh_token: 'kilo_rotated_refresh_token',
                expires_in: 3600,
              }),
              { status: 200 },
            );
          }
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }),
      );

      const res = await getBalances(new Request('https://wireseal.dev/api/credentials/balances'));
      expect(res.status).toBe(200);
      const json = (await res.json()) as { balances: Record<string, { ok: boolean }> };

      expect(json.balances['kilo-gateway']?.ok).toBe(true);
      expect(json.balances.bazaarlink?.ok).toBe(true);
      expect(json.balances.cartesia?.ok).toBe(true);

      const kiloReq = seenRequests.find((r) => r.url === 'https://ai-gateway.kilo.ai/api/v1/models');
      expect(kiloReq).toBeDefined();
      expect(kiloReq?.headers.Authorization).toBe('Bearer kilo_refreshed_access_token');

      expect(
        seenRequests.some((r) => r.url === 'https://api.bazaarlink.ai/v1/models'),
      ).toBe(true);

      const cartesiaReq = seenRequests.find((r) => r.url === 'https://api.cartesia.ai/voices');
      expect(cartesiaReq?.headers['Cartesia-Version']).toBe('2026-08-14');
    });
  });

  describe('P1-10: PATCH /api/keys downgrades scopePreset=zdr when unchecking zdrOnly', () => {
    it('downgrades scopePreset from zdr to all in demo mode', async () => {
      mockNextHeadersState.current = new Headers({
        host: 'localhost:3000',
        'x-wireseal-demo-session': '1',
      });

      const createRes = await postKeys(
        new Request('http://localhost:3000/api/keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'ZDR Key', zdrOnly: true }),
        }),
      );
      const created = (await createRes.json()) as MaskedApiKeyRecord;
      expect(created.zdrOnly).toBe(true);
      expect(created.scopePreset).toBe('zdr');

      const patchRes = await patchKeys(
        new Request('http://localhost:3000/api/keys', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: created.id, action: 'update', zdrOnly: false }),
        }),
      );
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as { key: MaskedApiKeyRecord };
      expect(patched.key.zdrOnly).toBe(false);
      expect(patched.key.scopePreset).toBe('all');
    });

    it('downgrades scopePreset from zdr to all in Neon mode', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      mockGetAuth.mockResolvedValue({
        api: { getSession: vi.fn(async () => ({ user: { id: 'usr_zdr_patch' } })) },
      });

      mockCreateNeonHttpDb.mockReturnValue({
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => ({
              limit: vi.fn(async () => [
                {
                  id: 'key_zdr_1',
                  name: 'ZDR Neon Key',
                  start: 'wsl_live_123456',
                  prefix: 'wsl_live_',
                  key: 'sha256_hash',
                  userId: 'usr_zdr_patch',
                  enabled: true,
                  rateLimitMax: 120,
                  metadata: serializeApiKeyMetadata({ zdrOnly: true, scopePreset: 'zdr' }),
                  createdAt: new Date('2026-12-20T00:00:00Z'),
                  lastRequest: null,
                  requestCount: 0,
                  expiresAt: null,
                },
              ]),
            })),
          })),
        })),
        update: vi.fn(() => ({
          set: vi.fn(() => ({
            where: vi.fn(() => ({
              returning: vi.fn(async () => [{ id: 'key_zdr_1' }]),
            })),
          })),
        })),
      });

      const patchRes = await patchKeys(
        new Request('https://wireseal.dev/api/keys', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: 'key_zdr_1', action: 'update', zdrOnly: false }),
        }),
      );
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as { key: MaskedApiKeyRecord };
      expect(patched.key.zdrOnly).toBe(false);
      expect(patched.key.scopePreset).toBe('all');
    });
  });

  describe('P1-16 & P2: Machine docs sync and guide title length', () => {
    it('syncs SKILL.md with v5.1.0 tools, SDKs, CLI, and X-Wireseal-Persist-Receipt without hardcoded counts', async () => {
      const res = await getSkillMd();
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toContain('version: "5.1.0"');
      expect(text).toContain('wireseal_decide');
      expect(text).toContain('wireseal_ocr');
      expect(text).toContain('wireseal_embed');
      expect(text).toContain('wireseal_image');
      expect(text).toContain('@wireseal/sdk@2.0.0');
      expect(text).toContain('@wireseal/ai-sdk-provider');
      expect(text).toContain('@wireseal/cli');
      expect(text).toContain('X-Wireseal-Persist-Receipt: true');
      expect(text).not.toMatch(/\b94\s+verified/i);
      expect(text).not.toMatch(/\b41\s+zero-card/i);
    });

    it('includes /guides index and expanded /compare summary in /.well-known/search', async () => {
      const res = getSearch(
        new NextRequest('https://wireseal.dev/.well-known/search?q=guides+compare&limit=20', {
          headers: { Accept: 'application/json' },
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        results: Array<{ url: string; summary: string }>;
      };
      expect(json.results.some((r) => r.url === 'https://wireseal.dev/guides')).toBe(true);
      const compareEntry = json.results.find((r) => r.url === 'https://wireseal.dev/compare');
      expect(compareEntry?.summary).toContain('Cloudflare AI Gateway');
      expect(compareEntry?.summary).toContain('Bifrost');
    });

    it('keeps openrouter-50-requests-per-day-limit title <= 53 characters', () => {
      const guide = ALL_GUIDE_PAGES.find(
        (g) => g.slug === 'openrouter-50-requests-per-day-limit',
      );
      expect(guide).toBeDefined();
      expect(guide!.title).toBe('OpenRouter 50 Requests/Day Limit — Free Stacking Fix');
      expect(guide!.title.length).toBeLessThanOrEqual(53);
    });
  });
});
