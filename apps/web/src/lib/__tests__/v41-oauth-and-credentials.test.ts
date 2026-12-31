// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  extractUsableSecretFromDecrypted,
  getDemoCredsStore,
  getDemoKeysStore,
  parseStoredOAuthEnvelope,
  serializeStoredOAuthEnvelope,
} from '../credentials-store';
import { formatModelMaker, formatPrivacyPolicyBadge } from '../utils';
import { getModelDirectOAuthStart } from '../catalog-utils';
import { getModelById } from '@wireseal/shared/models';
import { GET as getKiloCimd } from '@/app/oauth/kilo-client.json/route';
import { GET as bazaarlinkStart } from '@/app/api/oauth/bazaarlink/start/route';
import { GET as bazaarlinkCallback } from '@/app/api/oauth/bazaarlink/callback/route';
import { GET as orcarouterStart } from '@/app/api/oauth/orcarouter/start/route';
import { GET as orcarouterCallback } from '@/app/api/oauth/orcarouter/callback/route';
import { GET as kiloStart } from '@/app/api/oauth/kilo/start/route';
import { GET as kiloCallback } from '@/app/api/oauth/kilo/callback/route';
import { GET as cloudflareStart } from '@/app/api/oauth/cloudflare/start/route';
import { GET as cloudflareCallback } from '@/app/api/oauth/cloudflare/callback/route';
import { GET as kadoStart } from '@/app/api/oauth/kado/start/route';
import { GET as kadoCallback } from '@/app/api/oauth/kado/callback/route';

let mockNextHeaders = new Headers();

vi.mock('next/headers', () => ({
  headers: async () => mockNextHeaders,
}));

import { GET as getCredentials, POST as postCredentials } from '@/app/api/credentials/route';
import { POST as postCredentialsTest } from '@/app/api/credentials/test/route';

function extractCookiePair(response: Response, cookieName: string): string {
  const setCookie = response.headers.get('set-cookie') ?? '';
  const match = new RegExp(`${cookieName}_[A-Za-z0-9_-]{32}=([^;]+)`).exec(setCookie);
  if (!match?.[1]) {
    throw new Error(`Expected cookie ${cookieName} in Set-Cookie: ${setCookie}`);
  }
  return match[0];
}

describe('V4.1 Universal 1-Click OAuth, StoredOAuthEnvelope & Credentials API', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.DATABASE_URL;
    delete process.env.ENVIRONMENT;
    delete process.env.VERCEL_ENV;
    delete process.env.CLOUDFLARE_OAUTH_CLIENT_ID;
    delete process.env.CLOUDFLARE_OAUTH_CLIENT_SECRET;
    delete process.env.KADO_OAUTH_CLIENT_ID;
    delete process.env.KADO_OAUTH_CLIENT_SECRET;
    getDemoCredsStore().clear();
    getDemoKeysStore().clear();
    globalThis.__wiresealCredTestRateLimit?.clear();
    mockNextHeaders = new Headers({
      host: 'localhost:3000',
      'x-wireseal-demo-session': '1',
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('serializes StoredOAuthEnvelope with __wiresealOAuth:1 first and unwraps Cloudflare accountId:token', () => {
    const kiloRaw = serializeStoredOAuthEnvelope({
      __wiresealOAuth: 1,
      provider: 'kilo-gateway',
      accessToken: 'kilo_jwt_token_123',
      refreshToken: 'kilo_rt_456',
      expiresAtMs: 1_900_000_000_000,
      clientId: 'https://wireseal.dev/oauth/kilo-client.json',
      resource: 'https://ai-gateway.kilo.ai',
      scope: 'kilo-gateway:inference',
    });
    expect(kiloRaw.startsWith('{"__wiresealOAuth":1,')).toBe(true);
    const parsedKilo = parseStoredOAuthEnvelope(kiloRaw);
    expect(parsedKilo?.provider).toBe('kilo-gateway');
    expect(parsedKilo?.refreshToken).toBe('kilo_rt_456');
    expect(extractUsableSecretFromDecrypted(kiloRaw)).toBe('kilo_jwt_token_123');

    const cfRaw = serializeStoredOAuthEnvelope({
      __wiresealOAuth: 1,
      provider: 'cloudflare-workers-ai',
      accessToken: 'cf_access_token_xyz',
      refreshToken: 'cf_refresh_xyz',
      expiresAtMs: 1_900_000_000_000,
      accountId: '0123456789abcdef0123456789abcdef',
    });
    expect(cfRaw.startsWith('{"__wiresealOAuth":1,')).toBe(true);
    expect(extractUsableSecretFromDecrypted(cfRaw)).toBe(
      '0123456789abcdef0123456789abcdef:cf_access_token_xyz',
    );
  });

  it('serves dynamic Kilo OAuth 2.1 CIMD metadata at /oauth/kilo-client.json', async () => {
    const res = await getKiloCimd(new Request('https://wireseal.dev/oauth/kilo-client.json'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=3600');
    const json = (await res.json()) as Record<string, unknown>;
    expect(json).toEqual({
      client_id: 'https://wireseal.dev/oauth/kilo-client.json',
      client_name: 'Wireseal',
      client_uri: 'https://wireseal.dev',
      redirect_uris: ['https://wireseal.dev/api/oauth/kilo/callback'],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    });
  });

  it('completes BazaarLink PKCE start & callback end-to-end', async () => {
    const startRes = await bazaarlinkStart(
      new Request('http://localhost:3000/api/oauth/bazaarlink/start', {
        headers: { host: 'localhost:3000', 'x-wireseal-demo-session': '1' },
      }),
    );
    expect(startRes.status).toBe(303);
    const authUrl = new URL(startRes.headers.get('location')!);
    expect(authUrl.origin).toBe('https://bazaarlink.ai');
    expect(authUrl.pathname).toBe('/auth');
    expect(authUrl.searchParams.get('key_label')).toBe('Wireseal');
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
    const state = authUrl.searchParams.get('state')!;
    const pkceCookie = extractCookiePair(startRes, 'wireseal_oauth_pkce');

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://bazaarlink.ai/api/v1/auth/keys');
      const body = JSON.parse(String(init?.body)) as Record<string, string>;
      expect(body.code).toBe('bl_code_123');
      expect(body.code_challenge_method).toBe('S256');
      expect(body.code_verifier?.length ?? 0).toBeGreaterThan(20);
      return new Response(JSON.stringify({ key: 'sk-bl-testkey123456', user_id: 'usr_bl_1' }), {
        status: 200,
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const cbRes = await bazaarlinkCallback(
      new Request(
        `http://localhost:3000/api/oauth/bazaarlink/callback?code=bl_code_123&state=${encodeURIComponent(state)}`,
        { headers: { host: 'localhost:3000', cookie: pkceCookie, 'x-wireseal-demo-session': '1' } },
      ),
    );
    expect(cbRes.status).toBe(303);
    const redirectUrl = new URL(cbRes.headers.get('location')!);
    expect(redirectUrl.pathname).toBe('/keys');
    expect(redirectUrl.searchParams.get('connected')).toBe('bazaarlink');

    const creds = getDemoCredsStore().get('demo-user-local') ?? [];
    expect(creds[0]?.provider).toBe('bazaarlink');
    expect(creds[0]?.credentialType).toBe('oauth-bazaarlink');
    expect(creds[0]?.expiresAt).toBeNull();
  });

  it('completes OrcaRouter PKCE start & callback with scope=api and 90-day expiresAt', async () => {
    const startRes = await orcarouterStart(
      new Request('http://localhost:3000/api/oauth/orcarouter/start', {
        headers: { host: 'localhost:3000', 'x-wireseal-demo-session': '1' },
      }),
    );
    expect(startRes.status).toBe(303);
    const authUrl = new URL(startRes.headers.get('location')!);
    expect(authUrl.origin).toBe('https://www.orcarouter.ai');
    expect(authUrl.pathname).toBe('/auth');
    expect(authUrl.searchParams.get('scope')).toBe('api');
    expect(authUrl.searchParams.get('app_name')).toBe('Wireseal');
    expect(authUrl.searchParams.get('callback_url')).toContain('/api/oauth/orcarouter/callback');
    const state = authUrl.searchParams.get('state')!;
    const pkceCookie = extractCookiePair(startRes, 'wireseal_oauth_pkce');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        expect(String(input)).toBe('https://www.orcarouter.ai/api/v1/auth/keys');
        return new Response(JSON.stringify({ key: 'sk-orca-testkey123456' }), { status: 200 });
      }),
    );

    const beforeMs = Date.now();
    const cbRes = await orcarouterCallback(
      new Request(
        `http://localhost:3000/api/oauth/orcarouter/callback?code=orca_code_1&state=${encodeURIComponent(state)}`,
        { headers: { host: 'localhost:3000', cookie: pkceCookie, 'x-wireseal-demo-session': '1' } },
      ),
    );
    expect(cbRes.status).toBe(303);
    const redirectUrl = new URL(cbRes.headers.get('location')!);
    expect(redirectUrl.searchParams.get('connected')).toBe('orcarouter');

    const creds = getDemoCredsStore().get('demo-user-local') ?? [];
    expect(creds[0]?.provider).toBe('orcarouter');
    expect(creds[0]?.credentialType).toBe('oauth-orcarouter');
    expect(creds[0]?.expiresAt).not.toBeNull();
    const expMs = Date.parse(creds[0]!.expiresAt!);
    const daysDelta = (expMs - beforeMs) / (24 * 60 * 60 * 1000);
    expect(daysDelta).toBeGreaterThan(89.9);
    expect(daysDelta).toBeLessThan(90.1);
  });

  it('completes Kilo OAuth 2.1 CIMD flow, validates iss, and extracts issued_tokens inference JWT', async () => {
    const startRes = await kiloStart(
      new Request('http://localhost:3000/api/oauth/kilo/start', {
        headers: { host: 'localhost:3000', 'x-wireseal-demo-session': '1' },
      }),
    );
    expect(startRes.status).toBe(303);
    const authUrl = new URL(startRes.headers.get('location')!);
    expect(authUrl.origin).toBe('https://uts.kiloapps.io');
    expect(authUrl.pathname).toBe('/authorize');
    expect(authUrl.searchParams.get('client_id')).toBe('http://localhost:3000/oauth/kilo-client.json');
    expect(authUrl.searchParams.get('scope')).toBe('kilo-gateway:inference');
    expect(authUrl.searchParams.get('resource')).toBe('https://ai-gateway.kilo.ai');
    const state = authUrl.searchParams.get('state')!;
    const pkceCookie = extractCookiePair(startRes, 'wireseal_oauth_pkce');

    // Mismatched `iss` MUST be rejected
    const badIssRes = await kiloCallback(
      new Request(
        `http://localhost:3000/api/oauth/kilo/callback?code=k1&state=${encodeURIComponent(state)}&iss=https://evil.example`,
        { headers: { host: 'localhost:3000', cookie: pkceCookie } },
      ),
    );
    expect(badIssRes.status).toBe(303);
    expect(new URL(badIssRes.headers.get('location')!).searchParams.get('oauth_error')).toBe(
      'state_mismatch',
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        expect(String(input)).toBe('https://uts.kiloapps.io/token');
        const headers = new Headers(init?.headers);
        expect(headers.get('authorization')).toBeNull();
        expect(headers.get('content-type')).toBe('application/x-www-form-urlencoded');
        const params = new URLSearchParams(String(init?.body));
        expect(params.get('grant_type')).toBe('authorization_code');
        expect(params.get('client_id')).toBe('http://localhost:3000/oauth/kilo-client.json');
        expect(params.get('resource')).toBe('https://ai-gateway.kilo.ai');
        expect(params.get('scope')).toBe('kilo-gateway:inference');
        return new Response(
          JSON.stringify({
            access_token: 'top_level_unused',
            refresh_token: 'kilo_refresh_rot_1',
            expires_in: 900,
            issued_tokens: [
              {
                scope: 'kilo-gateway:inference',
                access_token: 'kilo_inference_jwt_exact',
                expires_in: 1800,
              },
            ],
          }),
          { status: 200 },
        );
      }),
    );

    const cbRes = await kiloCallback(
      new Request(
        `http://localhost:3000/api/oauth/kilo/callback?code=k1&state=${encodeURIComponent(state)}&iss=${encodeURIComponent('https://uts.kiloapps.io')}`,
        { headers: { host: 'localhost:3000', cookie: pkceCookie, 'x-wireseal-demo-session': '1' } },
      ),
    );
    expect(cbRes.status).toBe(303);
    expect(new URL(cbRes.headers.get('location')!).searchParams.get('connected')).toBe('kilo-gateway');

    const creds = getDemoCredsStore().get('demo-user-local') ?? [];
    expect(creds[0]?.provider).toBe('kilo-gateway');
    expect(creds[0]?.credentialType).toBe('oauth-kilo');
    expect(creds[0]?.keyHint).toContain('oauth:kilo');
    expect(creds[0]?.expiresAt).toBeNull();
  });

  it('redirects cleanly on env-gated Cloudflare & Kado OAuth when client IDs are unset, and works when set', async () => {
    const cfUnset = await cloudflareStart(
      new Request('http://localhost:3000/api/oauth/cloudflare/start', {
        headers: { host: 'localhost:3000', 'x-wireseal-demo-session': '1' },
      }),
    );
    expect(cfUnset.status).toBe(303);
    const cfUnsetUrl = new URL(cfUnset.headers.get('location')!);
    expect(cfUnsetUrl.searchParams.get('oauth_error')).toBe('oauth_not_configured');
    expect(cfUnsetUrl.searchParams.get('provider')).toBe('cloudflare-workers-ai');

    const kadoUnset = await kadoStart(
      new Request('http://localhost:3000/api/oauth/kado/start', {
        headers: { host: 'localhost:3000', 'x-wireseal-demo-session': '1' },
      }),
    );
    expect(kadoUnset.status).toBe(303);
    const kadoUnsetUrl = new URL(kadoUnset.headers.get('location')!);
    expect(kadoUnsetUrl.searchParams.get('oauth_error')).toBe('oauth_not_configured');
    expect(kadoUnsetUrl.searchParams.get('provider')).toBe('kado');

    // Now configure both client IDs
    process.env.CLOUDFLARE_OAUTH_CLIENT_ID = 'cf_client_demo';
    process.env.KADO_OAUTH_CLIENT_ID = 'kado_client_demo';

    const cfStartRes = await cloudflareStart(
      new Request('http://localhost:3000/api/oauth/cloudflare/start', {
        headers: { host: 'localhost:3000', 'x-wireseal-demo-session': '1' },
      }),
    );
    expect(cfStartRes.status).toBe(303);
    const cfAuthUrl = new URL(cfStartRes.headers.get('location')!);
    expect(cfAuthUrl.origin).toBe('https://dash.cloudflare.com');
    expect(cfAuthUrl.pathname).toBe('/oauth2/auth');
    expect(cfAuthUrl.searchParams.get('scope')).toBe(
      'ai.read ai.write account-settings.read offline_access',
    );
    expect(cfAuthUrl.searchParams.get('scope')).not.toContain('account.read');
    const cfState = cfAuthUrl.searchParams.get('state')!;
    const cfCookie = extractCookiePair(cfStartRes, 'wireseal_oauth_pkce');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url === 'https://dash.cloudflare.com/oauth2/token') {
          return new Response(
            JSON.stringify({
              access_token: 'cf_oauth_tok_123456',
              refresh_token: 'cf_oauth_rt_999',
              expires_in: 3600,
            }),
            { status: 200 },
          );
        }
        if (url.startsWith('https://api.cloudflare.com/client/v4/accounts')) {
          return new Response(
            JSON.stringify({
              result: [{ id: 'abcdef0123456789abcdef0123456789', name: 'Wireseal Acct' }],
            }),
            { status: 200 },
          );
        }
        return new Response('not found', { status: 404 });
      }),
    );

    const cfCbRes = await cloudflareCallback(
      new Request(
        `http://localhost:3000/api/oauth/cloudflare/callback?code=cf_code_1&state=${encodeURIComponent(cfState)}`,
        { headers: { host: 'localhost:3000', cookie: cfCookie, 'x-wireseal-demo-session': '1' } },
      ),
    );
    expect(cfCbRes.status).toBe(303);
    expect(new URL(cfCbRes.headers.get('location')!).searchParams.get('connected')).toBe(
      'cloudflare-workers-ai',
    );

    const kadoStartRes = await kadoStart(
      new Request('http://localhost:3000/api/oauth/kado/start', {
        headers: { host: 'localhost:3000', 'x-wireseal-demo-session': '1' },
      }),
    );
    expect(kadoStartRes.status).toBe(303);
    const kadoAuthUrl = new URL(kadoStartRes.headers.get('location')!);
    expect(kadoAuthUrl.origin).toBe('https://kado.so');
    expect(kadoAuthUrl.pathname).toBe('/oauth/authorize');
    expect(kadoAuthUrl.searchParams.get('scope')).toBe('llm:inference');
    const kadoState = kadoAuthUrl.searchParams.get('state')!;
    const kadoCookie = extractCookiePair(kadoStartRes, 'wireseal_oauth_pkce');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        expect(String(input)).toBe('https://api.kado.so/oauth/token');
        return new Response(
          JSON.stringify({
            access_token: 'kado_oauth_tok_123456',
            refresh_token: 'kado_rt_999',
            expires_in: 3600,
          }),
          { status: 200 },
        );
      }),
    );

    const kadoCbRes = await kadoCallback(
      new Request(
        `http://localhost:3000/api/oauth/kado/callback?code=kado_code_1&state=${encodeURIComponent(kadoState)}`,
        { headers: { host: 'localhost:3000', cookie: kadoCookie, 'x-wireseal-demo-session': '1' } },
      ),
    );
    expect(kadoCbRes.status).toBe(303);
    expect(new URL(kadoCbRes.headers.get('location')!).searchParams.get('connected')).toBe('kado');
  });

  it('returns oauthAvailability on GET /api/credentials and supports Cloudflare auto-discovery, zero-signup cloud, and V4.1 compliance gates on POST', async () => {
    process.env.CLOUDFLARE_OAUTH_CLIENT_ID = 'cf_live_id';

    const getRes = await getCredentials(new Request('http://localhost:3000/api/credentials'));
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as {
      oauthAvailability: Record<string, boolean>;
    };
    expect(getJson.oauthAvailability).toEqual({
      openrouter: true,
      bazaarlink: true,
      orcarouter: true,
      kilo: true,
      cloudflare: true,
      kado: false,
    });

    // Zero-signup AI Horde without complianceAccepted MUST fail 400
    const hordeFail = await postCredentials(
      new Request('http://localhost:3000/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'aihorde', secret: '0000000000' }),
      }),
    );
    expect(hordeFail.status).toBe(400);

    // Zero-signup AI Horde with complianceAccepted: true saves as zero-signup-cloud
    const hordeOk = await postCredentials(
      new Request('http://localhost:3000/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'aihorde',
          secret: '0000000000',
          complianceAccepted: true,
        }),
      }),
    );
    expect(hordeOk.status).toBe(200);
    const hordeJson = (await hordeOk.json()) as {
      credential: { credentialType: string; complianceGate: string };
    };
    expect(hordeJson.credential.credentialType).toBe('zero-signup-cloud');
    expect(hordeJson.credential.complianceGate).toBe('volunteer-gpu-non-zdr');

    // Zero-signup BlockRun with secret: 'keyless' saves as zero-signup-cloud
    const blockrunOk = await postCredentials(
      new Request('http://localhost:3000/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'blockrun',
          secret: 'keyless',
          complianceAccepted: true,
        }),
      }),
    );
    expect(blockrunOk.status).toBe(200);
    const blockrunJson = (await blockrunOk.json()) as {
      credential: { credentialType: string; complianceGate: string };
    };
    expect(blockrunJson.credential.credentialType).toBe('zero-signup-cloud');
    expect(blockrunJson.credential.complianceGate).toBe('upstream-free-non-zdr');

    // CoArena requires data-sale-optin compliance gate
    const coarenaFail = await postCredentials(
      new Request('http://localhost:3000/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'coarena', apiKey: 'coarena_key_123456' }),
      }),
    );
    expect(coarenaFail.status).toBe(400);

    // Cloudflare manual bare API Token (no `:`) auto-discovers accountId
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        expect(String(input)).toContain('https://api.cloudflare.com/client/v4/accounts');
        return new Response(
          JSON.stringify({
            result: [{ id: '11223344556677889900aabbccddeeff', name: 'My CF Account' }],
          }),
          { status: 200 },
        );
      }),
    );

    const cfBareOk = await postCredentials(
      new Request('http://localhost:3000/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'cloudflare-workers-ai',
          apiKey: 'cf_bare_token_without_colon_123456',
        }),
      }),
    );
    expect(cfBareOk.status).toBe(200);
    const cfBareJson = (await cfBareOk.json()) as { credential: { keyHint: string } };
    expect(cfBareJson.credential.keyHint).toContain('112233');
  });

  it('probes AI Horde (Client-Agent), BlockRun (keyless omits Authorization), and Cloudflare bare token on /api/credentials/test', async () => {
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (url === 'https://oai.aihorde.net/v1/models') {
        expect(headers.get('client-agent')).toBe('wireseal:1.0:https://wireseal.dev');
        expect(headers.get('authorization')).toBe('Bearer 0000000000');
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      if (url === 'https://blockrun.ai/api/v1/models') {
        expect(headers.get('authorization')).toBeNull();
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      if (url.startsWith('https://api.cloudflare.com/client/v4/accounts?')) {
        return new Response(
          JSON.stringify({ result: [{ id: 'aabbccddeeff00112233445566778899' }] }),
          { status: 200 },
        );
      }
      if (
        url ===
        'https://api.cloudflare.com/client/v4/accounts/aabbccddeeff00112233445566778899/ai/models/search?per_page=1'
      ) {
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const hordeTest = await postCredentialsTest(
      new Request('http://localhost:3000/api/credentials/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'aihorde', apiKey: '0000000000' }),
      }),
    );
    expect((await hordeTest.json()).valid).toBe(true);

    const blockrunTest = await postCredentialsTest(
      new Request('http://localhost:3000/api/credentials/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'blockrun', apiKey: 'keyless' }),
      }),
    );
    expect((await blockrunTest.json()).valid).toBe(true);

    const cfTest = await postCredentialsTest(
      new Request('http://localhost:3000/api/credentials/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'cloudflare-workers-ai',
          apiKey: 'cf_bare_token_for_test_123456',
        }),
      }),
    );
    const cfTestJson = (await cfTest.json()) as { valid: boolean; detail?: string };
    expect(cfTestJson.valid).toBe(true);
    expect(cfTestJson.detail).toContain('auto-discovered');
  });

  it('fails closed on multi-account Cloudflare OAuth, bare-token POST, and test unless explicit account_id is provided', async () => {
    process.env.CLOUDFLARE_OAUTH_CLIENT_ID = 'cf_client_multi';
    const acctFree = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const acctPaid = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

    // 1) Cloudflare OAuth without ?account_id MUST fail closed on 2 accounts (never auto-pick accounts[0])
    const startNoAcct = await cloudflareStart(
      new Request('http://localhost:3000/api/oauth/cloudflare/start', {
        headers: { host: 'localhost:3000', 'x-wireseal-demo-session': '1' },
      }),
    );
    const stateNoAcct = new URL(startNoAcct.headers.get('location')!).searchParams.get('state')!;
    const cookieNoAcct = extractCookiePair(startNoAcct, 'wireseal_oauth_pkce');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url === 'https://dash.cloudflare.com/oauth2/token') {
          return new Response(
            JSON.stringify({
              access_token: 'cf_multi_oauth_tok',
              refresh_token: 'cf_multi_rt',
              expires_in: 3600,
            }),
            { status: 200 },
          );
        }
        if (url.startsWith('https://api.cloudflare.com/client/v4/accounts')) {
          return new Response(
            JSON.stringify({
              result: [
                { id: acctPaid, name: 'Paid Production' },
                { id: acctFree, name: 'Free Personal' },
              ],
              result_info: { total_count: 2 },
            }),
            { status: 200 },
          );
        }
        return new Response('not found', { status: 404 });
      }),
    );

    const cbBlocked = await cloudflareCallback(
      new Request(
        `http://localhost:3000/api/oauth/cloudflare/callback?code=cf_code_multi&state=${encodeURIComponent(stateNoAcct)}`,
        { headers: { host: 'localhost:3000', cookie: cookieNoAcct, 'x-wireseal-demo-session': '1' } },
      ),
    );
    expect(cbBlocked.status).toBe(303);
    const cbBlockedUrl = new URL(cbBlocked.headers.get('location')!);
    expect(cbBlockedUrl.searchParams.get('oauth_error')).toBe('cloudflare_multiple_accounts');
    expect(getDemoCredsStore().get('demo-user-local') ?? []).toHaveLength(0);

    // 2) Cloudflare OAuth WITH explicit ?account_id=<freeAccountId> succeeds and binds ONLY the chosen account
    const startWithAcct = await cloudflareStart(
      new Request(`http://localhost:3000/api/oauth/cloudflare/start?account_id=${acctFree}`, {
        headers: { host: 'localhost:3000', 'x-wireseal-demo-session': '1' },
      }),
    );
    const stateWithAcct = new URL(startWithAcct.headers.get('location')!).searchParams.get('state')!;
    const cookieWithAcct = extractCookiePair(startWithAcct, 'wireseal_oauth_pkce');

    const cbAllowed = await cloudflareCallback(
      new Request(
        `http://localhost:3000/api/oauth/cloudflare/callback?code=cf_code_ok&state=${encodeURIComponent(stateWithAcct)}`,
        { headers: { host: 'localhost:3000', cookie: cookieWithAcct, 'x-wireseal-demo-session': '1' } },
      ),
    );
    expect(cbAllowed.status).toBe(303);
    expect(new URL(cbAllowed.headers.get('location')!).searchParams.get('connected')).toBe(
      'cloudflare-workers-ai',
    );
    const savedCf = (getDemoCredsStore().get('demo-user-local') ?? []).find(
      (c) => c.provider === 'cloudflare-workers-ai',
    );
    expect(savedCf?.keyHint).toContain('aaaaaa');

    // 3) Bare-token POST /api/credentials on multi-account token returns 409 multiple_accounts
    const postBlocked = await postCredentials(
      new Request('http://localhost:3000/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'cloudflare-workers-ai',
          apiKey: 'cf_multi_bare_token_123456',
        }),
      }),
    );
    expect(postBlocked.status).toBe(409);
    const postBlockedJson = (await postBlocked.json()) as { code?: string; error?: string };
    expect(postBlockedJson.code).toBe('multiple_accounts');
    expect(postBlockedJson.error).toContain('10,000 Neurons/day');

    // 4) Bare-token /api/credentials/test on multi-account token fails closed
    const testBlocked = await postCredentialsTest(
      new Request('http://localhost:3000/api/credentials/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'cloudflare-workers-ai',
          apiKey: 'cf_multi_bare_token_123456',
        }),
      }),
    );
    const testBlockedJson = (await testBlocked.json()) as { valid: boolean; error?: string };
    expect(testBlockedJson.valid).toBe(false);
    expect(testBlockedJson.error).toContain('Multiple Cloudflare accounts');
  });

  it('validates ocr-space (header apikey only), openalex (Bearer + X-RateLimit-Remaining-USD), and tavily (Bearer + basic depth) in /api/credentials/test', async () => {
    const calls: Array<{ url: string; headers: Headers; method: string; body?: unknown }> = [];
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({
        url,
        headers: new Headers(init?.headers),
        method: init?.method ?? 'GET',
        body: init?.body,
      });
      if (url === 'https://api.ocr.space/parse/image') {
        return Response.json({ OCRExitCode: 1, IsErroredOnProcessing: false, ParsedResults: [{ ParsedText: '' }] });
      }
      if (url.startsWith('https://api.openalex.org/works')) {
        return Response.json({ results: [] }, { headers: { 'X-RateLimit-Remaining-USD': '0.97' } });
      }
      if (url === 'https://api.tavily.com/search') {
        return Response.json({ results: [] });
      }
      return new Response('unexpected', { status: 500 });
    });

    const ocrRes = await postCredentialsTest(
      new Request('http://localhost:3000/api/credentials/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'ocr-space', apiKey: 'ocr-test-0001' }),
      }),
    );
    expect(await ocrRes.json()).toMatchObject({ valid: true });
    const ocrCall = calls.find((c) => c.url === 'https://api.ocr.space/parse/image')!;
    expect(ocrCall.url).not.toContain('apikey');
    expect(ocrCall.headers.get('apikey')).toBe('ocr-test-0001');
    expect((ocrCall.body as FormData).get('isCreateSearchablePdf')).toBe('false');

    const oaRes = await postCredentialsTest(
      new Request('http://localhost:3000/api/credentials/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'openalex', apiKey: 'oa-test-0001' }),
      }),
    );
    const oaJson = (await oaRes.json()) as { valid: boolean; detail?: string };
    expect(oaJson.valid).toBe(true);
    expect(oaJson.detail).toContain('$0.97');
    const oaCall = calls.find((c) => c.url.startsWith('https://api.openalex.org/works'))!;
    expect(oaCall.url).not.toContain('api_key');
    expect(oaCall.headers.get('authorization')).toBe('Bearer oa-test-0001');

    const tvRes = await postCredentialsTest(
      new Request('http://localhost:3000/api/credentials/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'tavily', apiKey: 'tvly-test-0001' }),
      }),
    );
    expect(await tvRes.json()).toMatchObject({ valid: true });
    const tvCall = calls.find((c) => c.url === 'https://api.tavily.com/search')!;
    expect(tvCall.headers.get('authorization')).toBe('Bearer tvly-test-0001');
    expect(JSON.parse(String(tvCall.body))).toMatchObject({ search_depth: 'basic', max_results: 1 });
  });

  it('formats new V4.1 makers, privacy badges, and zero-reg OAuth start routes cleanly', () => {
    expect(formatModelMaker({ id: 'openai/gpt-6.2-sol' })).toBe('OpenAI');
    expect(formatModelMaker({ id: 'xiaomi/mimo-v2.6-flash:free' })).toBe('Xiaomi');
    expect(formatModelMaker({ id: 'merkium/charon-1.2' })).toBe('Merkium');
    expect(formatModelMaker({ id: 'opentyphoon/typhoon-v2.5-30b-a3b' })).toBe('OpenTyphoon');
    expect(formatModelMaker({ id: 'fish-audio/s3-pro-free' })).toBe('Fish Audio');
    expect(formatModelMaker({ id: 'vaaya/kokoro-82m' })).toBe('Vaaya AI');

    expect(formatPrivacyPolicyBadge('upstream-logs-no-train').shortLabel).toBe('Logs · No Train');
    expect(formatPrivacyPolicyBadge('zdr').shortLabel).toBe('ZDR');

    const intellect = getModelById('prime-intellect/intellect-4:free')!;
    const oauthInfo = getModelDirectOAuthStart(intellect);
    expect(oauthInfo).not.toBeNull();
    expect(oauthInfo?.startPath).toContain('/api/oauth/');
  });
});
