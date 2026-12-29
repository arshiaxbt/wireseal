// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptSecret, WIRESEAL_HEADERS } from '@wireseal/shared';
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

vi.mock('../auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../auth')>();
  return {
    ...actual,
    getAuth: (...args: unknown[]) => mockGetAuth(...args),
  };
});

vi.mock('../runtime-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../runtime-env')>();
  return {
    ...actual,
    getCloudflareEnv: () => mockGetCloudflareEnv(),
    getGatewayServiceBinding: () => mockGetGatewayServiceBinding(),
  };
});

import {
  assertSafeHttpsWebhookUrl,
  isBlockedIpv4,
  isBlockedIpv6,
  validateWebSsrfHostname,
} from '../ssrf-guard';
import { validateCimdClientIdUrl, validateMcpRedirectUri } from '../mcp-oauth';
import { verifyTurnstileToken } from '../turnstile';
import { serializeStoredOAuthEnvelope } from '../credentials-store';
import { OG_IMAGE_URL } from '../seo-constants';
import { GET as getModelQuotas } from '@/app/api/account/model-quotas/route';
import { GET as getPoolPreferences } from '@/app/api/account/pool-preferences/route';
import { GET as getBalances } from '@/app/api/credentials/balances/route';
import { POST as postCredentialsTest } from '@/app/api/credentials/test/route';
import { POST as postVerifyLive } from '@/app/api/verify/live/route';
import { POST as postVerifyLiveBatch } from '@/app/api/verify/live/batch/route';
import { POST as postConsumeReveal } from '@/app/api/keys/consume-reveal/route';
import { GET as getKeyTelemetry } from '@/app/api/keys/telemetry/route';
import { GET as getObservatory } from '@/app/api/observatory/route';
import { POST as postMcpRegister } from '@/app/api/oauth/mcp/register/route';
import { POST as postTelemetryError } from '@/app/api/telemetry/error/route';
import { GET as getVerifyLinkEmail } from '@/app/api/account/link-email/verify/route';

const TEST_MASTER_KEY = Buffer.alloc(32, 0x37).toString('base64');

function createTrackedRedirectResponse(): {
  readonly response: Response;
  readonly cancelSpy: ReturnType<typeof vi.fn>;
} {
  const cancelSpy = vi.fn(async () => {});
  const response = new Response(null, {
    status: 302,
    headers: { Location: 'https://169.254.169.254/latest/meta-data/' },
  });
  Object.defineProperty(response, 'body', { value: { cancel: cancelSpy } });
  return { response, cancelSpy };
}

function createStreamingOverCapRequest(
  url: string,
  chunkSize: number,
  totalChunks: number,
  extraHeaders?: Record<string, string>,
): {
  readonly request: Request;
  readonly getPulledChunks: () => number;
  readonly wasCancelled: () => boolean;
} {
  let pulledChunks = 0;
  let cancelled = false;
  const payloadChunk = new Uint8Array(chunkSize).fill(0x61); // 'a'
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulledChunks >= totalChunks) {
        controller.close();
        return;
      }
      pulledChunks += 1;
      controller.enqueue(payloadChunk);
    },
    cancel() {
      cancelled = true;
    },
  });

  const request = new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    body: stream,
    duplex: 'half',
  } as RequestInit & { duplex: 'half' });

  return {
    request,
    getPulledChunks: () => pulledChunks,
    wasCancelled: () => cancelled,
  };
}

describe('Web OWASP Hardening & OG Cache-Buster', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.DATABASE_URL;
    delete process.env.ENVIRONMENT;
    delete process.env.VERCEL_ENV;
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.WIRESEAL_BYOK_MASTER_KEY;
    delete process.env.WIRESEAL_INTERNAL_SECRET;
    delete process.env.INTERNAL_VERIFIER_SECRET;
    delete process.env.TURNSTILE_SECRET_KEY;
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

  describe('H-1: Canonical SSRF validation in mcp-oauth.ts & ssrf-guard.ts', () => {
    const blockedHosts = [
      '127.0.0.1.nip.io',
      'nip.io',
      '169-254-169-254.sslip.io',
      'sslip.io',
      '10.0.0.1.xip.io',
      'xip.io',
      'app.localtest.me',
      'localtest.me',
      'localhost.localdomain',
      'localdomain',
      'router.home.arpa',
      'home.arpa',
      '192.88.99.1',
      '[::ffff:0:127.0.0.1]',
      '[::ffff:0:1.1.1.1]',
      '[64:ff9b:1::1]',
      '[2001::1]',
      '[2001:2::1]',
    ];

    it.each(blockedHosts)(
      'blocks %s in validateMcpRedirectUri, validateCimdClientIdUrl, and assertSafeHttpsWebhookUrl',
      (host) => {
        const httpsUrl = `https://${host}/callback`;
        expect(validateMcpRedirectUri(httpsUrl).ok).toBe(false);
        expect(validateCimdClientIdUrl(httpsUrl).ok).toBe(false);
        expect(() => assertSafeHttpsWebhookUrl(httpsUrl)).toThrow();
      },
    );

    it('fails closed on IPv6 %zone identifiers and non-canonical IPv4 literals', () => {
      expect(validateWebSsrfHostname('fe80::1%eth0').safe).toBe(false);
      expect(validateWebSsrfHostname('2606:4700:4700::1111%eth0').safe).toBe(false);
      expect(isBlockedIpv6('2606:4700:4700::1111%eth0')).toBe(true);
      expect(isBlockedIpv4('192.88.99.1')).toBe(true);
      expect(isBlockedIpv4('0177.0.0.1')).toBe(true);
      expect(isBlockedIpv4('2130706433')).toBe(true);
      expect(validateCimdClientIdUrl('https://[2606:4700:4700::1111%25eth0]/meta').ok).toBe(false);
    });

    it('still allows public HTTPS hosts and public global IPs', () => {
      expect(validateMcpRedirectUri('https://claude.ai/api/mcp/auth_callback').ok).toBe(true);
      expect(validateMcpRedirectUri('https://1.1.1.1/oauth/callback').ok).toBe(true);
      expect(validateCimdClientIdUrl('https://[2606:4700:4700::1111]/client.json').ok).toBe(true);
      expect(assertSafeHttpsWebhookUrl('https://hooks.example.com/events').hostname).toBe(
        'hooks.example.com',
      );
    });
  });

  describe('H-4: Web redirect: manual & explicit 3xx rejection', () => {
    it('uses redirect: manual and cancels 3xx body on /api/account/model-quotas', async () => {
      process.env.WIRESEAL_INTERNAL_SECRET = 'sec_model_quotas';
      mockNextHeadersState.current = new Headers({
        host: 'wireseal.dev',
        cookie: 'better-auth.session_token=valid_tok',
      });
      mockGetAuth.mockResolvedValue({
        api: { getSession: vi.fn(async () => ({ user: { id: 'usr_mq_1' } })) },
      });

      const redirectCancels: Array<ReturnType<typeof vi.fn>> = [];
      const observedRedirects: Array<RequestRedirect | undefined> = [];
      const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        observedRedirects.push(init?.redirect);
        const { response, cancelSpy } = createTrackedRedirectResponse();
        redirectCancels.push(cancelSpy);
        return response;
      });
      vi.stubGlobal('fetch', fetchMock);

      const res = await getModelQuotas(new Request('https://wireseal.dev/api/account/model-quotas'));
      expect(res.status).toBe(200);
      expect(observedRedirects).toEqual(['manual', 'manual']);
      expect(redirectCancels).toHaveLength(2);
      for (const spy of redirectCancels) {
        expect(spy).toHaveBeenCalledTimes(1);
      }
    });

    it('uses redirect: manual and rejects 3xx on /api/credentials/balances across all provider probes', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      process.env.WIRESEAL_BYOK_MASTER_KEY = TEST_MASTER_KEY;
      mockGetAuth.mockResolvedValue({
        api: { getSession: vi.fn(async () => ({ user: { id: 'usr_bal_redir' } })) },
      });

      const makeRow = async (provider: string, secret: string) => {
        const enc = await encryptSecret(secret, TEST_MASTER_KEY, `usr_bal_redir:${provider}`);
        return {
          id: `cred_${provider}`,
          userId: 'usr_bal_redir',
          provider,
          keyLabel: 'primary',
          credentialType: 'byok',
          keyHint: '•••',
          ciphertext: enc.ciphertext,
          iv: enc.iv,
          authTag: enc.authTag,
          complianceGate: null,
          complianceAttestedAt: null,
          expiresAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
      };

      const rows = await Promise.all([
        makeRow('openrouter', 'sk-or-v1-test123456'),
        makeRow('elevenlabs', 'sk_el_test123456'),
        makeRow('aihorde', crypto.randomUUID()),
        makeRow('kilo-gateway', 'kilo_pat_test123456'),
        makeRow('cloudflare-workers-ai', '0123456789abcdef0123456789abcdef:cf_token_12345'),
      ]);

      mockCreateNeonHttpDb.mockReturnValue({
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(async () => rows),
          })),
        })),
      });

      const cancelSpies: Array<ReturnType<typeof vi.fn>> = [];
      const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        expect(init?.redirect).toBe('manual');
        const { response, cancelSpy } = createTrackedRedirectResponse();
        cancelSpies.push(cancelSpy);
        return response;
      });
      vi.stubGlobal('fetch', fetchMock);

      const res = await getBalances(new Request('https://wireseal.dev/api/credentials/balances'));
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        balances: Record<string, { ok: boolean; label: string }>;
      };
      expect(fetchMock).toHaveBeenCalledTimes(5);
      for (const provider of [
        'openrouter',
        'elevenlabs',
        'aihorde',
        'kilo-gateway',
        'cloudflare-workers-ai',
      ]) {
        expect(body.balances[provider]?.ok).toBe(false);
        expect(body.balances[provider]?.label).toBe('Redirect blocked');
      }
      for (const spy of cancelSpies) {
        expect(spy).toHaveBeenCalledTimes(1);
      }
    });

    it('uses redirect: manual and rejects 3xx in verifyTurnstileToken', async () => {
      process.env.TURNSTILE_SECRET_KEY = 'turnstile_secret_test';
      const { response, cancelSpy } = createTrackedRedirectResponse();
      const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        expect(init?.redirect).toBe('manual');
        return response;
      });
      vi.stubGlobal('fetch', fetchMock);

      const outcome = await verifyTurnstileToken('valid_turnstile_token_12345');
      expect(outcome.ok).toBe(false);
      expect(outcome.error).toContain('redirect');
      expect(cancelSpy).toHaveBeenCalledTimes(1);
    });

    it('uses redirect: manual and returns 502 on 3xx in /api/observatory and guards observatory-page-content', async () => {
      const replies: ReturnType<typeof createTrackedRedirectResponse>[] = [];
      const fetchMock = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => {
        const reply = createTrackedRedirectResponse();
        replies.push(reply);
        return reply.response;
      });
      vi.stubGlobal('fetch', fetchMock);

      const res = await getObservatory();
      expect(res.status).toBe(502);
      // Without D1 the dashboard also requests status and incident evidence.
      expect(replies).toHaveLength(3);
      for (const [input, init] of fetchMock.mock.calls) {
        expect(init?.redirect ?? (input instanceof Request ? input.redirect : undefined)).toBe('manual');
      }
      for (const { cancelSpy } of replies) expect(cancelSpy).toHaveBeenCalledTimes(1);

      const pageContentSrc = readFileSync(
        resolve(import.meta.dirname, '../../app/observatory/observatory-page-content.tsx'),
        'utf8',
      );
      expect(pageContentSrc.match(/redirect:\s*'manual'/g)?.length).toBeGreaterThanOrEqual(2);
      expect(pageContentSrc).toContain('res.status >= 300 && res.status < 400');
    });
  });

  describe('M-1: CSRF enforcement on cookie-authenticated mutations', () => {
    it('rejects cross-origin and non-JSON cookie requests on /api/credentials/test, /api/verify/live/batch, /api/verify/live, and /api/keys/consume-reveal', async () => {
      const crossOriginCookieHeaders = new Headers({
        host: 'wireseal.dev',
        origin: 'https://evil.example',
        cookie: 'better-auth.session_token=victim_tok',
      });
      mockNextHeadersState.current = crossOriginCookieHeaders;

      // 1. /api/credentials/test
      const credTestRes = await postCredentialsTest(
        new Request('https://wireseal.dev/api/credentials/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: 'groq', apiKey: ['gsk', 'dummy', 'fixture'].join('_') }),
        }),
      );
      expect(credTestRes.status).toBe(403);
      expect((await credTestRes.json()).code).toBe('csrf_rejected');

      // 2. /api/verify/live/batch
      const batchRes = await postVerifyLiveBatch(
        new Request('https://wireseal.dev/api/verify/live/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ maxModels: 1 }),
        }),
      );
      expect(batchRes.status).toBe(403);
      expect((await batchRes.json()).code).toBe('csrf_rejected');

      // 3. /api/verify/live (cookie auth without X-Provider-Key / Bearer wsl_)
      const liveCookieRes = await postVerifyLive(
        new Request('https://wireseal.dev/api/verify/live', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            modelId: 'z-ai/glm-5.3:free',
            nonce: 'csrf_test_nonce_12345',
          }),
        }),
      );
      expect(liveCookieRes.status).toBe(403);
      expect((await liveCookieRes.json()).code).toBe('csrf_rejected');

      // 4. /api/keys/consume-reveal (must reject with 403 AND NOT wipe reveal cookie)
      const revealCrossRes = await postConsumeReveal(
        new Request('https://wireseal.dev/api/keys/consume-reveal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        }),
      );
      expect(revealCrossRes.status).toBe(403);
      expect(revealCrossRes.headers.get('set-cookie')).toBeNull();

      // Non-JSON content-type rejected with 415 even from same origin with session cookie
      mockNextHeadersState.current = new Headers({
        host: 'wireseal.dev',
        origin: 'https://wireseal.dev',
        cookie: 'better-auth.session_token=victim_tok',
      });
      const revealNonJsonRes = await postConsumeReveal(
        new Request('https://wireseal.dev/api/keys/consume-reveal', {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: '',
        }),
      );
      expect(revealNonJsonRes.status).toBe(415);
    });

    it('allows /api/verify/live with explicit X-Provider-Key or Authorization: Bearer wsl_ without cookie CSRF rejection', async () => {
      mockNextHeadersState.current = new Headers({
        host: 'wireseal.dev',
        origin: 'https://third-party-client.example',
        cookie: 'better-auth.session_token=some_tok',
      });

      const withProviderKeyRes = await postVerifyLive(
        new Request('https://wireseal.dev/api/verify/live', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            [WIRESEAL_HEADERS.PROVIDER_KEY]: 'generic_key_without_prefix_123456',
          },
          body: JSON.stringify({
            modelId: 'z-ai/glm-5.3:free',
            nonce: 'explicit_key_nonce_12345',
          }),
        }),
      );
      // Proceeds past CSRF check into provider key validation (400), NOT 403 csrf_rejected
      expect(withProviderKeyRes.status).toBe(400);
      expect((await withProviderKeyRes.json()).code).toBe('provider_override_required');

      const withBearerWslRes = await postVerifyLive(
        new Request('https://wireseal.dev/api/verify/live', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer wsl_live_explicit_api_key_token',
          },
          body: JSON.stringify({
            modelId: 'z-ai/glm-5.3:free',
            nonce: 'explicit_bearer_nonce_12345',
          }),
        }),
      );
      expect(withBearerWslRes.status).not.toBe(403);
    });
  });

  describe('M-2: Session revocation via disableCookieCache: true', () => {
    it('passes query: { disableCookieCache: true } to Better Auth getSession across all 7 sensitive routes', async () => {
      const getSession = vi.fn<(arg: unknown) => Promise<null>>(async () => null);
      mockGetAuth.mockResolvedValue({ api: { getSession } });

      mockNextHeadersState.current = new Headers({
        host: 'wireseal.dev',
        origin: 'https://wireseal.dev',
        cookie: 'better-auth.session_token=revoked_tok',
      });

      await postConsumeReveal(
        new Request('https://wireseal.dev/api/keys/consume-reveal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        }),
      );
      await getBalances(new Request('https://wireseal.dev/api/credentials/balances'));
      await postVerifyLive(
        new Request('https://wireseal.dev/api/verify/live', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            modelId: 'z-ai/glm-5.3:free',
            nonce: 'm2_revocation_nonce_12345',
          }),
        }),
      );
      await postVerifyLiveBatch(
        new Request('https://wireseal.dev/api/verify/live/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ maxModels: 1 }),
        }),
      );
      await getKeyTelemetry(new Request('https://wireseal.dev/api/keys/telemetry'));
      await getModelQuotas(new Request('https://wireseal.dev/api/account/model-quotas'));
      await getPoolPreferences(new Request('https://wireseal.dev/api/account/pool-preferences'));

      expect(getSession).toHaveBeenCalledTimes(7);
      for (const call of getSession.mock.calls) {
        expect(call[0]).toEqual(
          expect.objectContaining({
            query: { disableCookieCache: true },
          }),
        );
      }
    });
  });

  describe('M-5: Stream-capped body reads with early cancellation & 413', () => {
    it('cancels oversized chunked streams on POST /api/oauth/mcp/register without buffering full body', async () => {
      const { request, getPulledChunks, wasCancelled } = createStreamingOverCapRequest(
        'https://wireseal.dev/api/oauth/mcp/register',
        4 * 1024,
        100, // 400 KB stream if unbounded
        { 'cf-connecting-ip': '198.51.100.77' },
      );

      const res = await postMcpRegister(request);
      expect(res.status).toBe(413);
      expect(wasCancelled()).toBe(true);
      expect(getPulledChunks()).toBeLessThan(10);
    });

    it('cancels oversized chunked streams on POST /api/telemetry/error without buffering full body', async () => {
      const { request, getPulledChunks, wasCancelled } = createStreamingOverCapRequest(
        'https://wireseal.dev/api/telemetry/error',
        4 * 1024,
        100, // 400 KB stream if unbounded
        { 'cf-connecting-ip': '198.51.100.78' },
      );

      const res = await postTelemetryError(request);
      expect(res.status).toBe(413);
      expect(wasCancelled()).toBe(true);
      expect(getPulledChunks()).toBeLessThan(10);
    });
  });

  describe('L-1 & L-3: Cloudflare accountId path validation & link-email fallback origin', () => {
    it('L-1: rejects non-32-hex Cloudflare accountId in /api/credentials/balances before issuing fetch', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      process.env.WIRESEAL_BYOK_MASTER_KEY = TEST_MASTER_KEY;
      mockGetAuth.mockResolvedValue({
        api: { getSession: vi.fn(async () => ({ user: { id: 'usr_cf_acct' } })) },
      });

      // Raw JSON payload containing __wiresealOAuth in a value + path-traversal accountId that
      // passes inspectVaultRow and reaches unwrapOAuthAccessToken directly.
      const tamperedPayload = JSON.stringify({
        marker: 'cf__wiresealOAuth',
        accessToken: 'cf_oauth_access_token_12345',
        accountId: '../../user/tokens#',
      });
      const enc = await encryptSecret(
        tamperedPayload,
        TEST_MASTER_KEY,
        'usr_cf_acct:cloudflare-workers-ai',
      );

      mockCreateNeonHttpDb.mockReturnValue({
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(async () => [
              {
                id: 'cred_cf_bad',
                userId: 'usr_cf_acct',
                provider: 'cloudflare-workers-ai',
                keyLabel: 'primary',
                credentialType: 'byok',
                keyHint: '•••',
                ciphertext: enc.ciphertext,
                iv: enc.iv,
                authTag: enc.authTag,
                complianceGate: null,
                complianceAttestedAt: null,
                expiresAt: null,
                createdAt: new Date(),
                updatedAt: new Date(),
              },
            ]),
          })),
        })),
      });

      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      const res = await getBalances(new Request('https://wireseal.dev/api/credentials/balances'));
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        balances: Record<string, { ok: boolean; label: string }>;
      };
      expect(fetchMock).not.toHaveBeenCalled();
      expect(body.balances['cloudflare-workers-ai']).toEqual({
        ok: false,
        isFreeTier: true,
        limitRemaining: null,
        usageDaily: null,
        label: 'Invalid Account ID',
      });

      // Also confirm a valid 32-hex accountId proceeds with redirect: 'manual'
      const validEnvelope = serializeStoredOAuthEnvelope({
        __wiresealOAuth: 1,
        provider: 'cloudflare-workers-ai',
        accessToken: 'cf_oauth_access_token_valid',
        refreshToken: null,
        expiresAtMs: Date.now() + 3_600_000,
        accountId: '0123456789abcdef0123456789abcdef',
      });
      const validEnc = await encryptSecret(
        validEnvelope,
        TEST_MASTER_KEY,
        'usr_cf_acct:cloudflare-workers-ai',
      );
      mockCreateNeonHttpDb.mockReturnValue({
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(async () => [
              {
                id: 'cred_cf_ok',
                userId: 'usr_cf_acct',
                provider: 'cloudflare-workers-ai',
                keyLabel: 'primary',
                credentialType: 'oauth-cloudflare',
                keyHint: '•••',
                ciphertext: validEnc.ciphertext,
                iv: validEnc.iv,
                authTag: validEnc.authTag,
                complianceGate: null,
                complianceAttestedAt: null,
                expiresAt: null,
                createdAt: new Date(),
                updatedAt: new Date(),
              },
            ]),
          })),
        })),
      });
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
      const okRes = await getBalances(new Request('https://wireseal.dev/api/credentials/balances'));
      expect(okRes.status).toBe(200);
      const okBody = (await okRes.json()) as {
        balances: Record<string, { ok: boolean; label: string }>;
      };
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0]?.[0]).toBe(
        'https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/models/search?per_page=1',
      );
      expect((fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.redirect).toBe('manual');
      expect(okBody.balances['cloudflare-workers-ai']?.ok).toBe(true);
    });

    it('L-3: uses canonical resolveBaseUrl instead of request.url.origin in link-email/verify catch fallback', async () => {
      process.env.NEXT_PUBLIC_APP_URL = 'https://wireseal.dev';
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      mockCreateNeonHttpDb.mockImplementation(() => {
        throw new Error('simulated neon outage');
      });

      const res = await getVerifyLinkEmail(
        new Request('https://spoofed-origin.example/api/account/link-email/verify?token=tok_err_1'),
      );
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe(
        'https://wireseal.dev/keys?link_error=invalid_or_expired',
      );
    });
  });

  describe('OG Cache-Buster', () => {
    it('sets OG_IMAGE_URL to /og-image.png?v=53', () => {
      expect(OG_IMAGE_URL).toBe('/og-image.png?v=53');
    });
  });
});
