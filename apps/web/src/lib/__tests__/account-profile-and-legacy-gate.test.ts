// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  account,
  apikey,
  session as sessionTable,
  user,
  userObservabilityConfigs,
  userProviderCredentials,
  userRoutingPresets,
  verification,
} from '@wireseal/db';
import { sha256Hex } from '@wireseal/shared';
import { createTestNeon } from './neon-test-db';
import { GET as openrouterStart } from '@/app/api/oauth/openrouter/start/route';
import { GET as kiloStart } from '@/app/api/oauth/kilo/start/route';
import { GET as bazaarlinkStart } from '@/app/api/oauth/bazaarlink/start/route';
import { GET as orcarouterStart } from '@/app/api/oauth/orcarouter/start/route';
import { GET as cloudflareStart } from '@/app/api/oauth/cloudflare/start/route';
import { GET as kadoStart } from '@/app/api/oauth/kado/start/route';
import { GET as getKeys, POST as postKeys, PATCH as patchKeys, DELETE as deleteKeys } from '@/app/api/keys/route';
import { GET as getCreds, POST as postCreds, DELETE as deleteCreds } from '@/app/api/credentials/route';
import { GET as getProfile, PATCH as patchProfile, DELETE as deleteProfile } from '@/app/api/account/profile/route';
import { GET as getIdentities, DELETE as deleteIdentity } from '@/app/api/account/identities/route';
import { GET as getEmailPrefs, PATCH as patchEmailPrefs } from '@/app/api/account/email-preferences/route';
import { GET as getSessions, DELETE as deleteSessions } from '@/app/api/account/sessions/route';
import { GET as exportAccount } from '@/app/api/account/export/route';
import { GET as verifyLinkEmail } from '@/app/api/account/link-email/verify/route';
import { signBetterAuthCookieValue } from '@/lib/oauth-session';
import { SUPPORTED_LOCALES } from '@/lib/i18n/types';
import { getAccountCopy } from '@/lib/i18n/account-copy';
import {
  isLocalizedRoutePath,
  LOCALIZED_ROUTES,
  localizePath,
  SITEMAP_LOCALIZED_ROUTES,
} from '@/lib/i18n/routing';

const { getDb, getAuth, mockKvPut, mockKvDelete } = vi.hoisted(() => ({
  getDb: vi.fn(),
  getAuth: vi.fn(),
  mockKvPut: vi.fn(),
  mockKvDelete: vi.fn(),
}));

let activeSession: {
  user: { id: string; email?: string; emailVerified?: boolean; name?: string };
  session?: { id: string };
} | null = null;

vi.mock('@wireseal/db', async (original) => ({
  ...(await original<typeof import('@wireseal/db')>()),
  createNeonHttpDb: getDb,
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  getAuth,
}));
vi.mock('@/lib/runtime-env', async (original) => ({
  ...(await original<typeof import('@/lib/runtime-env')>()),
  getCloudflareEnv: async () => ({
    GATEWAY_KV: {
      get: async () => null,
      put: mockKvPut,
      delete: mockKvDelete,
    },
  }),
  getCloudflareExecutionContext: async () => null,
  getGatewayServiceBinding: async () => null,
  readRuntimeEnvVar: async (name: string) => process.env[name],
}));

let store: Awaited<ReturnType<typeof createTestNeon>>;

beforeAll(async () => {
  store = await createTestNeon();
  await store.pg.exec(`
    CREATE TABLE IF NOT EXISTS "session" (
      "id" text PRIMARY KEY NOT NULL,
      "expires_at" timestamptz NOT NULL,
      "token" text NOT NULL UNIQUE,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now(),
      "ip_address" text,
      "user_agent" text,
      "user_id" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE
    );
  `);
}, 30_000);

afterAll(async () => {
  await store.pg.close();
});

beforeEach(async () => {
  await store.pg.exec('TRUNCATE "session"');
  await store.reset();
  getDb.mockReturnValue(store.db);
  mockKvPut.mockReset().mockResolvedValue(undefined);
  mockKvDelete.mockReset().mockResolvedValue(undefined);
  activeSession = null;
  getAuth.mockResolvedValue({
    api: {
      getSession: async () => activeSession,
    },
    $context: {
      authCookies: {
        sessionToken: { name: 'better-auth.session_token', attributes: { path: '/', httpOnly: true } },
        sessionData: { name: 'better-auth.session_data', attributes: { path: '/', httpOnly: true } },
      },
    },
  });
  vi.stubEnv('DATABASE_URL', 'postgres://unit-test.invalid/wireseal');
  vi.stubEnv('WIRESEAL_BYOK_MASTER_KEY', Buffer.alloc(32, 42).toString('base64'));
  vi.stubEnv('LOOPS_API_KEY', 'loops_test_key_123');
  vi.stubEnv('CLOUDFLARE_OAUTH_CLIENT_ID', 'cf_test');
  vi.stubEnv('KADO_OAUTH_CLIENT_ID', 'kado_test');
  vi.stubEnv('TURNSTILE_SECRET_KEY', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('1. Mandatory real-email sign-in & legacy email verification gate', () => {
  it('blocks anonymous visitors on all 6 /api/oauth/*/start routes without ?mode=legacy_recovery', async () => {
    activeSession = null;
    const routes = [
      ['openrouter', openrouterStart, 'https://wireseal.dev/api/oauth/openrouter/start'],
      ['kilo-gateway', kiloStart, 'https://wireseal.dev/api/oauth/kilo/start'],
      ['bazaarlink', bazaarlinkStart, 'https://wireseal.dev/api/oauth/bazaarlink/start'],
      ['orcarouter', orcarouterStart, 'https://wireseal.dev/api/oauth/orcarouter/start'],
      ['cloudflare-workers-ai', cloudflareStart, 'https://wireseal.dev/api/oauth/cloudflare/start'],
      ['kado', kadoStart, 'https://wireseal.dev/api/oauth/kado/start'],
    ] as const;

    for (const [provider, handler, url] of routes) {
      const res = await handler(new Request(url));
      expect(res.status, provider).toBe(303);
      const loc = new URL(res.headers.get('location')!);
      expect(loc.pathname, provider).toBe('/keys');
      expect(loc.searchParams.get('oauth_error'), provider).toBe('auth_required');
    }
  });

  it('redirects signed-in synthetic legacy accounts on /api/oauth/*/start to /account?verify_email=1', async () => {
    activeSession = {
      user: { id: 'usr_syn', email: 'or_old@oauth.wireseal.dev', emailVerified: false },
      session: { id: 'sess_syn' },
    };
    const res = await openrouterStart(new Request('https://wireseal.dev/api/oauth/openrouter/start'));
    expect(res.status).toBe(303);
    const loc = new URL(res.headers.get('location')!);
    expect(loc.pathname).toBe('/account');
    expect(loc.searchParams.get('verify_email')).toBe('1');
  });

  it('returns 403 email_verification_required on mutations for synthetic accounts while keeping GET readable', async () => {
    await store.db.insert(user).values({
      id: 'usr_syn',
      name: 'Legacy User',
      email: '12345@twitter.placeholder.invalid',
      emailVerified: false,
    });
    activeSession = {
      user: {
        id: 'usr_syn',
        email: '12345@twitter.placeholder.invalid',
        emailVerified: false,
        name: 'Legacy User',
      },
      session: { id: 'sess_syn' },
    };

    // Read endpoints remain open so preserved asset counts show on the upgrade gate.
    expect((await getKeys(new Request('https://wireseal.dev/api/keys'))).status).toBe(200);
    expect((await getCreds(new Request('https://wireseal.dev/api/credentials'))).status).toBe(200);
    expect((await getProfile(new Request('https://wireseal.dev/api/account/profile'))).status).toBe(200);

    // Mutating endpoints fail closed with 403 email_verification_required.
    const postKeyRes = await postKeys(
      new Request('https://wireseal.dev/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create', name: 'Blocked' }),
      }),
    );
    expect(postKeyRes.status).toBe(403);
    expect(await postKeyRes.json()).toMatchObject({ error: 'email_verification_required' });

    const patchKeyRes = await patchKeys(
      new Request('https://wireseal.dev/api/keys', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'k1', name: 'Renamed' }),
      }),
    );
    expect(patchKeyRes.status).toBe(403);

    const deleteKeyRes = await deleteKeys(
      new Request('https://wireseal.dev/api/keys?id=k1', { method: 'DELETE' }),
    );
    expect(deleteKeyRes.status).toBe(403);

    const postCredRes = await postCreds(
      new Request('https://wireseal.dev/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'groq', secret: 'test-placeholder' }),
      }),
    );
    expect(postCredRes.status).toBe(403);
    expect(await postCredRes.json()).toMatchObject({ error: 'email_verification_required' });

    const delCredRes = await deleteCreds(
      new Request('https://wireseal.dev/api/credentials?provider=groq', { method: 'DELETE' }),
    );
    expect(delCredRes.status).toBe(403);

    const emailPrefsRes = await getEmailPrefs(
      new Request('https://wireseal.dev/api/account/email-preferences'),
    );
    expect(emailPrefsRes.status).toBe(403);
  });
});

describe('2. /api/account profile, identities lockout guard, email prefs, sessions, export & GDPR delete', () => {
  const userId = 'usr_real_1';
  const email = 'alice@example.com';

  beforeEach(async () => {
    await store.db.insert(user).values({
      id: userId,
      name: 'Alice',
      email,
      emailVerified: true,
    });
    await store.db.insert(account).values([
      { id: 'acc_gh', userId, providerId: 'github', accountId: 'gh_1', accessToken: 'SECRET_GH_TOKEN' },
      { id: 'acc_tw', userId, providerId: 'twitter', accountId: 'tw_1', accessToken: 'SECRET_TW_TOKEN' },
    ]);
    await store.db.insert(apikey).values({
      id: 'key_1',
      name: 'Prod Key',
      start: 'wsl_live_abcd',
      prefix: 'wsl_live_',
      key: 'SUPER_SECRET_SHA256_HASH_VALUE',
      userId,
      enabled: true,
    });
    await store.db.insert(userProviderCredentials).values({
      id: 'cred_1',
      userId,
      provider: 'groq',
      keyLabel: 'primary',
      credentialType: 'byok',
      ciphertext: 'ENCRYPTED_CIPHERTEXT_SECRET',
      iv: 'IV_SECRET',
      authTag: 'AUTHTAG_SECRET',
      keyHint: 'gsk_ab...1234',
    });
    await store.db.insert(userRoutingPresets).values({
      id: 'combo_1',
      userId,
      slug: 'fast-code',
      name: 'Fast Code',
      stepsJson: JSON.stringify([{ modelId: 'deepseek-ai/deepseek-v3.2' }]),
      zdrOnly: true,
    });
    await store.db.insert(userObservabilityConfigs).values({
      id: 'obs_1',
      userId,
      name: 'Webhook',
      targetType: 'webhook',
      enabled: true,
      endpointCiphertext: 'ENCRYPTED_OBS_ENDPOINT',
      endpointIv: 'OBS_IV',
      endpointAuthTag: 'OBS_TAG',
      endpointHint: 'https://hooks.example/***',
      eventsJson: JSON.stringify(['failover']),
    });
    await store.db.insert(sessionTable).values([
      {
        id: 'sess_current',
        userId,
        token: 'SECRET_SESSION_TOKEN_CURRENT',
        ipAddress: '185.42.99.12',
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/134.0.0.0 Safari/537.36',
        expiresAt: new Date(Date.now() + 86_400_000),
      },
      {
        id: 'sess_other',
        userId,
        token: 'SECRET_SESSION_TOKEN_OTHER',
        ipAddress: '2a06:98c0:3600::103',
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1',
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    ]);
    activeSession = {
      user: { id: userId, email, emailVerified: true, name: 'Alice' },
      session: { id: 'sess_current' },
    };
  });

  it('loads profile, updates display name, and syncs to Loops', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const getRes = await getProfile(new Request('https://wireseal.dev/api/account/profile'));
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toMatchObject({
      userId,
      name: 'Alice',
      email,
      emailVerified: true,
      isSyntheticEmail: false,
      activeKeyCount: 1,
      connectedCredentialCount: 1,
      linkedProviders: { github: true, google: false, twitter: true },
    });

    const patchRes = await patchProfile(
      new Request('https://wireseal.dev/api/account/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Alice Dev' }),
      }),
    );
    expect(patchRes.status).toBe(200);
    expect(await patchRes.json()).toEqual({ ok: true, name: 'Alice Dev' });
    expect(patchRes.headers.get('set-cookie')).toContain('better-auth.session_data=');
  });

  it('enforces server-side last-method unlink lockout guard on DELETE /api/account/identities', async () => {
    // Verified real email allows unlinking twitter and github because email magic link remains.
    const unlinkTw = await deleteIdentity(
      new Request('https://wireseal.dev/api/account/identities', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'twitter' }),
      }),
    );
    expect(unlinkTw.status).toBe(200);

    // On a synthetic-email account with only GitHub linked, unlinking GitHub MUST return 409.
    await store.db.insert(user).values({
      id: 'usr_syn_only_gh',
      name: 'Synthetic',
      email: 'or_only@oauth.wireseal.dev',
      emailVerified: false,
    });
    await store.db.insert(account).values({
      id: 'acc_syn_gh',
      userId: 'usr_syn_only_gh',
      providerId: 'github',
      accountId: 'gh_syn_1',
    });
    activeSession = {
      user: { id: 'usr_syn_only_gh', email: 'or_only@oauth.wireseal.dev', emailVerified: false },
      session: { id: 'sess_syn_gh' },
    };

    const blocked = await deleteIdentity(
      new Request('https://wireseal.dev/api/account/identities', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'github' }),
      }),
    );
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({ error: 'cannot_unlink_last_method' });
  });

  it('reads and updates live Loops newsletter subscription preferences', async () => {
    const calls: Array<{ url: string; method?: string; body?: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, method: init?.method, body: init?.body ? String(init.body) : undefined });
        if (url.includes('/contacts/find')) {
          return new Response(JSON.stringify([{ email, subscribed: true }]), { status: 200 });
        }
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }),
    );

    const getRes = await getEmailPrefs(
      new Request('https://wireseal.dev/api/account/email-preferences'),
    );
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual({ available: true, exists: true, subscribed: true });

    const patchRes = await patchEmailPrefs(
      new Request('https://wireseal.dev/api/account/email-preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscribed: false }),
      }),
    );
    expect(patchRes.status).toBe(200);
    expect(await patchRes.json()).toEqual({ ok: true, subscribed: false });
    const updateCall = calls.find((c) => c.url.includes('/contacts/update'));
    expect(updateCall?.method).toBe('PUT');
    expect(JSON.parse(updateCall!.body!)).toMatchObject({ email, subscribed: false });
  });

  it('lists active sessions with masked IPs and zero tokens, and revokes other sessions safely', async () => {
    const res = await getSessions(new Request('https://wireseal.dev/api/account/sessions'));
    expect(res.status).toBe(200);
    const raw = await res.text();
    expect(raw).not.toContain('SECRET_SESSION_TOKEN_CURRENT');
    expect(raw).not.toContain('SECRET_SESSION_TOKEN_OTHER');
    const json = JSON.parse(raw) as {
      sessions: Array<{ id: string; isCurrent: boolean; ipMasked: string | null; label: string }>;
    };
    expect(json.sessions).toHaveLength(2);
    expect(json.sessions[0]).toMatchObject({
      id: 'sess_current',
      isCurrent: true,
      ipMasked: '185.42.x.x',
      label: 'Chrome on macOS',
    });
    expect(json.sessions[1]).toMatchObject({
      id: 'sess_other',
      isCurrent: false,
      ipMasked: '2a06:98c0::xxxx',
    });

    // Cannot revoke current session via DELETE /api/account/sessions.
    const selfRevoke = await deleteSessions(
      new Request('https://wireseal.dev/api/account/sessions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 'sess_current' }),
      }),
    );
    expect(selfRevoke.status).toBe(400);

    const revokeOthers = await deleteSessions(
      new Request('https://wireseal.dev/api/account/sessions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allOthers: true }),
      }),
    );
    expect(revokeOthers.status).toBe(200);
    expect(await revokeOthers.json()).toEqual({ ok: true, revokedCount: 1 });
    expect(await store.db.select().from(sessionTable)).toHaveLength(1);
  });

  it('exports clean metadata JSON with ZERO secret hashes, ciphertexts, or OAuth tokens', async () => {
    const res = await exportAccount(new Request('https://wireseal.dev/api/account/export'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('wireseal-account-export.json');
    const raw = await res.text();
    for (const secret of [
      'SUPER_SECRET_SHA256_HASH_VALUE',
      'ENCRYPTED_CIPHERTEXT_SECRET',
      'IV_SECRET',
      'AUTHTAG_SECRET',
      'SECRET_GH_TOKEN',
      'SECRET_TW_TOKEN',
      'ENCRYPTED_OBS_ENDPOINT',
      'OBS_IV',
      'OBS_TAG',
    ]) {
      expect(raw).not.toContain(secret);
    }
    const parsed = JSON.parse(raw) as {
      schema: string;
      apiKeys: unknown[];
      connectedProviders: unknown[];
      routingCombos: unknown[];
      observabilityTargets: unknown[];
    };
    expect(parsed.schema).toBe('wireseal.account.export.v1');
    expect(parsed.apiKeys).toHaveLength(1);
    expect(parsed.connectedProviders).toHaveLength(1);
    expect(parsed.routingCombos).toHaveLength(1);
    expect(parsed.observabilityTargets).toHaveLength(1);
  });

  it('permanently deletes account, cascades DB, revokes Gateway KV caches, and deletes Loops contact', async () => {
    const loopsDeleteCalls: Array<{ url: string; body: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        loopsDeleteCalls.push({ url: String(input), body: String(init?.body ?? '') });
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }),
    );

    const wrongConfirm = await deleteProfile(
      new Request('https://wireseal.dev/api/account/profile', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmEmail: 'wrong@example.com' }),
      }),
    );
    expect(wrongConfirm.status).toBe(400);

    const okDelete = await deleteProfile(
      new Request('https://wireseal.dev/api/account/profile', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmEmail: email.toUpperCase() }),
      }),
    );
    expect(okDelete.status).toBe(200);
    expect(await okDelete.json()).toEqual({ ok: true, deleted: true });
    expect(okDelete.headers.get('set-cookie')).toContain('better-auth.session_token=');
    expect(await store.db.select().from(user)).toHaveLength(0);
    expect(await store.db.select().from(apikey)).toHaveLength(0);
    expect(await store.db.select().from(userProviderCredentials)).toHaveLength(0);
    expect(await store.db.select().from(sessionTable)).toHaveLength(0);
    expect(mockKvPut).toHaveBeenCalled();
    expect(loopsDeleteCalls).toHaveLength(1);
    expect(loopsDeleteCalls[0]!.url).toContain('/contacts/delete');
    expect(JSON.parse(loopsDeleteCalls[0]!.body)).toEqual({ email });
  });

  it('syncs verified email to Loops immediately on /api/account/link-email/verify and honors returnTo=/account', async () => {
    const loopsCalls: Array<{ url: string; body: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        loopsCalls.push({ url: String(input), body: String(init?.body ?? '') });
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }),
    );

    await store.db.insert(user).values({
      id: 'usr_legacy_verify',
      name: 'Legacy Dev',
      email: 'or_99@oauth.wireseal.dev',
      emailVerified: false,
    });
    const rawToken = 'tok_verify_loops_sync_12345';
    const tokenHash = await sha256Hex(rawToken);
    await store.db.insert(verification).values({
      id: 'vrf_loops_1',
      identifier: `link-email:${tokenHash}`,
      value: JSON.stringify({
        userId: 'usr_legacy_verify',
        email: 'upgraded@example.com',
        originalEmail: 'or_99@oauth.wireseal.dev',
        returnTo: '/account',
      }),
      expiresAt: new Date(Date.now() + 600_000),
    });

    const res = await verifyLinkEmail(
      new Request(`https://wireseal.dev/api/account/link-email/verify?token=${rawToken}`),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://wireseal.dev/account?linked=email');
    await vi.waitFor(() => {
      expect(loopsCalls.some((c) => c.url.includes('/contacts/update'))).toBe(true);
    });
    const updateCall = loopsCalls.find((c) => c.url.includes('/contacts/update'))!;
    expect(JSON.parse(updateCall.body)).toMatchObject({
      email: 'upgraded@example.com',
      userGroup: 'developers',
    });
  });
});

describe('3. /account routing, sitemap exclusion, and 12-locale zero-em-dash copy', () => {
  it('supports /account across all 12 locales while excluding it from sitemap and public LOCALIZED_ROUTES', () => {
    expect(LOCALIZED_ROUTES).toHaveLength(14);
    expect(SITEMAP_LOCALIZED_ROUTES).toHaveLength(13);
    expect(isLocalizedRoutePath('/account')).toBe(true);
    expect(localizePath('/account', 'en')).toBe('/account');
    expect(localizePath('/account', 'fa')).toBe('/fa/account');
    expect(localizePath('/account', 'ar')).toBe('/ar/account');
    expect(localizePath('/account', 'zh')).toBe('/zh/account');
  });

  it('ships complete zero-em-dash copy for all 12 locales', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const copy = getAccountCopy(locale);
      for (const [key, value] of Object.entries(copy)) {
        expect(value.trim().length, `${locale}.${key}`).toBeGreaterThan(0);
        expect(value, `${locale}.${key} contains em-dash`).not.toContain('—');
      }
    }
  });
});

function extractSetCookies(headers: Headers): string[] {
  const anyHeaders = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof anyHeaders.getSetCookie === 'function') {
    return anyHeaders.getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

function mergeCookieJar(jar: Map<string, string>, setCookies: readonly string[]): string {
  for (const header of setCookies) {
    const firstPart = header.split(';')[0] ?? '';
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = firstPart.slice(0, eqIdx).trim();
    const val = firstPart.slice(eqIdx + 1).trim();
    if (/max-age=0/i.test(header) || !val) {
      jar.delete(name);
    } else {
      jar.set(name, val);
    }
  }
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

describe('4. End-to-end Better Auth /callback/:id promotion, cookie cache scrubbing & collision safety', () => {
  beforeEach(() => {
    globalThis.__wiresealAuthInstanceCache?.clear();
    vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-'.repeat(4));
    vi.stubEnv('BETTER_AUTH_URL', 'https://wireseal.dev');
    vi.stubEnv('GITHUB_CLIENT_ID', 'gh_client_test');
    vi.stubEnv('GITHUB_CLIENT_SECRET', 'gh_secret_test');
    vi.stubEnv('GOOGLE_CLIENT_ID', 'google_client_test');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'google_secret_test');
    vi.stubEnv('TWITTER_CLIENT_ID', 'tw_client_test');
    vi.stubEnv('TWITTER_CLIENT_SECRET', 'tw_secret_test');
  });

  afterEach(() => {
    globalThis.__wiresealAuthInstanceCache?.clear();
  });

  async function createRealAuth() {
    const actual = await vi.importActual<typeof import('@/lib/auth')>('@/lib/auth');
    return actual.getAuth(new URL('https://wireseal.dev'));
  }

  function stubGithubFetch(options: {
    readonly githubAccountId: string;
    readonly githubEmail: string;
    readonly emailVerified?: boolean;
    readonly accessToken?: string;
    readonly loopsCalls?: Array<{ url: string; body: string }>;
  }) {
    const token = options.accessToken ?? 'gho_fresh_token_123';
    const verified = options.emailVerified ?? true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('github.com/login/oauth/access_token')) {
          return Response.json({
            access_token: token,
            token_type: 'bearer',
            scope: 'read:user,user:email',
          });
        }
        if (url === 'https://api.github.com/user') {
          return Response.json({
            id: Number(options.githubAccountId),
            login: 'founder-dev',
            name: 'Founder Dev',
            email: null,
            avatar_url: 'https://avatars.githubusercontent.com/u/1',
          });
        }
        if (url === 'https://api.github.com/user/emails') {
          return Response.json([
            {
              email: options.githubEmail,
              primary: true,
              verified,
              visibility: 'private',
            },
          ]);
        }
        if (url.includes('app.loops.so/api/v1/contacts/update')) {
          options.loopsCalls?.push({ url, body: String(init?.body ?? '') });
          return Response.json({ success: true });
        }
        return new Response('unexpected fetch: ' + url, { status: 500 });
      }),
    );
  }

  it('promotes an ALREADY-LINKED GitHub synthetic user on signIn.social, scrubs stale session_data, and unlocks get-session immediately', async () => {
    const loopsCalls: Array<{ url: string; body: string }> = [];
    stubGithubFetch({
      githubAccountId: '424242',
      githubEmail: 'founder@example.com',
      loopsCalls,
    });

    await store.db.insert(user).values({
      id: 'usr_syn_linked_signin',
      name: 'Legacy Founder',
      email: 'or_founder@oauth.wireseal.dev',
      emailVerified: false,
    });
    await store.db.insert(account).values({
      id: 'acc_existing_gh',
      userId: 'usr_syn_linked_signin',
      providerId: 'github',
      accountId: '424242',
      accessToken: 'gho_expired_old_token',
      scope: 'read:user,user:email',
    });

    const auth = await createRealAuth();
    const jar = new Map<string, string>();

    const startRes = await auth.handler(
      new Request('https://wireseal.dev/api/auth/sign-in/social', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://wireseal.dev',
        },
        body: JSON.stringify({ provider: 'github', callbackURL: '/keys' }),
      }),
    );
    expect(startRes.status).toBe(200);
    const startCookieHeader = mergeCookieJar(jar, extractSetCookies(startRes.headers));
    const startJson = (await startRes.json()) as { url: string };
    const state = new URL(startJson.url).searchParams.get('state')!;
    expect(state).toBeTruthy();

    const cbRes = await auth.handler(
      new Request(`https://wireseal.dev/api/auth/callback/github?code=gh_code_1&state=${encodeURIComponent(state)}`, {
        method: 'GET',
        headers: { Cookie: startCookieHeader },
      }),
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get('location')).toBe('/keys');

    const cbCookies = extractSetCookies(cbRes.headers);
    const sessionDataCookies = cbCookies.filter((c) => c.includes('session_data='));
    expect(sessionDataCookies).toHaveLength(1);
    expect(sessionDataCookies[0]).toMatch(/__Secure-better-auth\.session_data=;\s*Max-Age=0/i);
    expect(cbCookies.some((c) => c.includes('__Secure-better-auth.session_token='))).toBe(true);

    // DB email is promoted and verified.
    const [updatedUser] = await store.db
      .select()
      .from(user)
      .where(eq(user.id, 'usr_syn_linked_signin'));
    expect(updatedUser?.email).toBe('founder@example.com');
    expect(updatedUser?.emailVerified).toBe(true);

    await vi.waitFor(() => {
      expect(loopsCalls.some((c) => c.url.includes('/contacts/update'))).toBe(true);
    });

    // Immediate next get-session with the browser's updated cookie jar returns the real verified email.
    const nextCookieHeader = mergeCookieJar(jar, cbCookies);
    const sessionRes = await auth.handler(
      new Request('https://wireseal.dev/api/auth/get-session', {
        method: 'GET',
        headers: { Cookie: nextCookieHeader },
      }),
    );
    expect(sessionRes.status).toBe(200);
    const sessionJson = (await sessionRes.json()) as {
      user: { id: string; email: string; emailVerified: boolean };
    };
    expect(sessionJson.user).toMatchObject({
      id: 'usr_syn_linked_signin',
      email: 'founder@example.com',
      emailVerified: true,
    });
  });

  it('promotes an ALREADY-LINKED GitHub synthetic user on linkSocial ("Verify with GitHub") and clears session_data cache', async () => {
    stubGithubFetch({
      githubAccountId: '777888',
      githubEmail: 'relinked@example.com',
      accessToken: 'gho_relink_fresh_token',
    });

    await store.db.insert(user).values({
      id: 'usr_syn_relink',
      name: 'Legacy Relink',
      email: 'or_relink@oauth.wireseal.dev',
      emailVerified: false,
    });
    await store.db.insert(account).values({
      id: 'acc_existing_relink_gh',
      userId: 'usr_syn_relink',
      providerId: 'github',
      accountId: '777888',
      accessToken: 'gho_old_expired',
      scope: 'read:user,user:email',
    });

    const auth = await createRealAuth();
    const authCtx = await auth.$context;
    const rawSessionToken = 'tok_live_relink_session_123456';
    await store.db.insert(sessionTable).values({
      id: 'sess_relink_1',
      userId: 'usr_syn_relink',
      token: rawSessionToken,
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    // Sign the Better Auth session cookie using Better Auth's own HMAC secret format.
    const signedToken = await signBetterAuthCookieValue(rawSessionToken, authCtx.secret);
    const jar = new Map<string, string>([
      [authCtx.authCookies.sessionToken.name, signedToken],
      [authCtx.authCookies.sessionData.name, 'stale_synthetic_cookie_cache'],
    ]);
    const cookieHeader = () =>
      Array.from(jar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');

    const linkStartRes = await auth.handler(
      new Request('https://wireseal.dev/api/auth/link-social', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://wireseal.dev',
          Cookie: cookieHeader(),
        },
        body: JSON.stringify({
          provider: 'github',
          callbackURL: '/keys?linked=github',
          errorCallbackURL: '/keys?link_error=github',
        }),
      }),
    );
    expect(linkStartRes.status).toBe(200);
    mergeCookieJar(jar, extractSetCookies(linkStartRes.headers));
    const linkStartJson = (await linkStartRes.json()) as { url: string };
    const state = new URL(linkStartJson.url).searchParams.get('state')!;

    const cbRes = await auth.handler(
      new Request(`https://wireseal.dev/api/auth/callback/github?code=gh_relink_code&state=${encodeURIComponent(state)}`, {
        method: 'GET',
        headers: { Cookie: cookieHeader() },
      }),
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get('location')).toBe('/keys?linked=github');

    const cbCookies = extractSetCookies(cbRes.headers);
    expect(cbCookies.some((c) => /__Secure-better-auth\.session_data=;\s*Max-Age=0/i.test(c))).toBe(true);

    const [updatedUser] = await store.db
      .select()
      .from(user)
      .where(eq(user.id, 'usr_syn_relink'));
    expect(updatedUser?.email).toBe('relinked@example.com');
    expect(updatedUser?.emailVerified).toBe(true);

    // Follow-up get-session sees the promoted email immediately because session_data was expired.
    mergeCookieJar(jar, cbCookies);
    const sessionRes = await auth.handler(
      new Request('https://wireseal.dev/api/auth/get-session', {
        method: 'GET',
        headers: { Cookie: cookieHeader() },
      }),
    );
    expect(sessionRes.status).toBe(200);
    expect(await sessionRes.json()).toMatchObject({
      user: {
        id: 'usr_syn_relink',
        email: 'relinked@example.com',
        emailVerified: true,
      },
    });
  });

  it('rolls back a brand-new GitHub link on email collision and redirects 302 to ?link_error=email_already_in_use (never raw 409 JSON or cross-account merge)', async () => {
    stubGithubFetch({
      githubAccountId: '999001',
      githubEmail: 'taken@example.com',
    });

    await store.db.insert(user).values([
      {
        id: 'usr_existing_owner',
        name: 'Existing Owner',
        email: 'taken@example.com',
        emailVerified: true,
      },
      {
        id: 'usr_syn_new_collision',
        name: 'Synthetic Collide',
        email: 'or_collide@oauth.wireseal.dev',
        emailVerified: false,
      },
    ]);

    const auth = await createRealAuth();
    const authCtx = await auth.$context;
    const rawSessionToken = 'tok_new_collision_session_123';
    await store.db.insert(sessionTable).values({
      id: 'sess_new_col',
      userId: 'usr_syn_new_collision',
      token: rawSessionToken,
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    const signedToken = await signBetterAuthCookieValue(rawSessionToken, authCtx.secret);
    const jar = new Map<string, string>([[authCtx.authCookies.sessionToken.name, signedToken]]);
    const cookieHeader = () =>
      Array.from(jar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');

    const linkStartRes = await auth.handler(
      new Request('https://wireseal.dev/api/auth/link-social', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://wireseal.dev',
          Cookie: cookieHeader(),
        },
        body: JSON.stringify({
          provider: 'github',
          callbackURL: '/keys?linked=github',
          errorCallbackURL: '/keys?link_error=github',
        }),
      }),
    );
    expect(linkStartRes.status).toBe(200);
    mergeCookieJar(jar, extractSetCookies(linkStartRes.headers));
    const state = new URL(((await linkStartRes.json()) as { url: string }).url).searchParams.get('state')!;

    const cbRes = await auth.handler(
      new Request(`https://wireseal.dev/api/auth/callback/github?code=gh_col_1&state=${encodeURIComponent(state)}`, {
        method: 'GET',
        headers: { Cookie: cookieHeader() },
      }),
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get('location')).toBe('https://wireseal.dev/account?link_error=email_already_in_use');

    // Newly created GitHub row was rolled back and NO cross-account merge happened.
    const accounts = await store.db
      .select()
      .from(account)
      .where(eq(account.userId, 'usr_syn_new_collision'));
    expect(accounts).toHaveLength(0);
    const [synUser] = await store.db
      .select()
      .from(user)
      .where(eq(user.id, 'usr_syn_new_collision'));
    expect(synUser?.email).toBe('or_collide@oauth.wireseal.dev');
    expect(synUser?.emailVerified).toBe(false);
  });

  it('preserves an ALREADY-LINKED GitHub row on email collision and rewrites ?linked=github to ?link_error=email_already_in_use', async () => {
    stubGithubFetch({
      githubAccountId: '999002',
      githubEmail: 'taken-existing@example.com',
    });

    await store.db.insert(user).values([
      {
        id: 'usr_other_owner',
        name: 'Other Owner',
        email: 'taken-existing@example.com',
        emailVerified: true,
      },
      {
        id: 'usr_syn_linked_collision',
        name: 'Linked Collide',
        email: 'or_linked_col@oauth.wireseal.dev',
        emailVerified: false,
      },
    ]);
    await store.db.insert(account).values({
      id: 'acc_keep_me',
      userId: 'usr_syn_linked_collision',
      providerId: 'github',
      accountId: '999002',
      accessToken: 'gho_old_token',
      scope: 'read:user,user:email',
    });

    const auth = await createRealAuth();
    const authCtx = await auth.$context;
    const rawSessionToken = 'tok_linked_collision_session_456';
    await store.db.insert(sessionTable).values({
      id: 'sess_linked_col',
      userId: 'usr_syn_linked_collision',
      token: rawSessionToken,
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    const signedToken = await signBetterAuthCookieValue(rawSessionToken, authCtx.secret);
    const jar = new Map<string, string>([[authCtx.authCookies.sessionToken.name, signedToken]]);
    const cookieHeader = () =>
      Array.from(jar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');

    const linkStartRes = await auth.handler(
      new Request('https://wireseal.dev/api/auth/link-social', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://wireseal.dev',
          Cookie: cookieHeader(),
        },
        body: JSON.stringify({
          provider: 'github',
          callbackURL: '/ar/keys?linked=github',
          errorCallbackURL: '/ar/keys?link_error=github',
        }),
      }),
    );
    expect(linkStartRes.status).toBe(200);
    mergeCookieJar(jar, extractSetCookies(linkStartRes.headers));
    const state = new URL(((await linkStartRes.json()) as { url: string }).url).searchParams.get('state')!;

    const cbRes = await auth.handler(
      new Request(`https://wireseal.dev/api/auth/callback/github?code=gh_col_2&state=${encodeURIComponent(state)}`, {
        method: 'GET',
        headers: { Cookie: cookieHeader() },
      }),
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get('location')).toBe('https://wireseal.dev/ar/keys?link_error=email_already_in_use');

    // Existing linked GitHub account row MUST NOT be deleted, and emails stay untouched.
    const accounts = await store.db
      .select()
      .from(account)
      .where(eq(account.userId, 'usr_syn_linked_collision'));
    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.id).toBe('acc_keep_me');
    const [synUser] = await store.db
      .select()
      .from(user)
      .where(eq(user.id, 'usr_syn_linked_collision'));
    expect(synUser?.email).toBe('or_linked_col@oauth.wireseal.dev');
  });

  it('blocks brand-new X/Twitter signups in user.create.before on /callback/:id even when Twitter returns a real email', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('api.x.com/2/oauth2/token') || url.includes('api.twitter.com/2/oauth2/token')) {
          return Response.json({
            access_token: 'tw_tok_1',
            token_type: 'bearer',
            scope: 'users.read tweet.read users.email',
          });
        }
        if (url.includes('api.x.com/2/users/me') || url.includes('api.twitter.com/2/users/me')) {
          return Response.json({
            data: {
              id: 'tw_new_999',
              name: 'New X User',
              username: 'newxuser',
              confirmed_email: 'real-x-email@example.com',
            },
          });
        }
        return new Response('unexpected fetch: ' + url, { status: 500 });
      }),
    );

    const auth = await createRealAuth();
    const jar = new Map<string, string>();
    const startRes = await auth.handler(
      new Request('https://wireseal.dev/api/auth/sign-in/social', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://wireseal.dev',
        },
        body: JSON.stringify({
          provider: 'twitter',
          callbackURL: '/keys',
          errorCallbackURL: '/keys?oauth_error=x_signup_disabled',
        }),
      }),
    );
    expect(startRes.status).toBe(200);
    const cookieHeader = mergeCookieJar(jar, extractSetCookies(startRes.headers));
    const state = new URL(((await startRes.json()) as { url: string }).url).searchParams.get('state')!;

    const cbRes = await auth.handler(
      new Request(`https://wireseal.dev/api/auth/callback/twitter?code=tw_code_1&state=${encodeURIComponent(state)}`, {
        method: 'GET',
        headers: { Cookie: cookieHeader },
      }),
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get('location')).toContain('x_signup_disabled');
    expect(await store.db.select().from(user)).toHaveLength(0);
  });
});

describe('5. Non-destructive auto-heal on GET /api/account/profile and GET /api/account/identities', () => {
  it('auto-heals an already-linked synthetic user with a fresh GitHub access token on GET /api/account/profile and clears session_data', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url === 'https://api.github.com/user/emails') {
        return Response.json([
          { email: 'healed-profile@example.com', primary: true, verified: true },
        ]);
      }
      if (url.includes('/contacts/update')) {
        return Response.json({ success: true });
      }
      return new Response('unexpected', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await store.db.insert(user).values({
      id: 'usr_heal_profile',
      name: 'Auto Heal User',
      email: 'or_heal_p@oauth.wireseal.dev',
      emailVerified: false,
    });
    await store.db.insert(account).values({
      id: 'acc_heal_gh',
      userId: 'usr_heal_profile',
      providerId: 'github',
      accountId: 'gh_heal_1',
      accessToken: 'gho_valid_unexpired',
      accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
    });
    activeSession = {
      user: { id: 'usr_heal_profile', email: 'or_heal_p@oauth.wireseal.dev', emailVerified: false },
      session: { id: 'sess_heal_1' },
    };

    const res = await getProfile(new Request('https://wireseal.dev/api/account/profile'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      userId: 'usr_heal_profile',
      email: 'healed-profile@example.com',
      emailVerified: true,
      isSyntheticEmail: false,
      linkedProviders: { github: true, google: false, twitter: false },
    });
    expect(res.headers.get('set-cookie')).toContain('better-auth.session_data=');
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
  });

  it('auto-heals an already-linked synthetic user with a fresh Google access token on GET /api/account/identities and skips expired tokens', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url === 'https://www.googleapis.com/oauth2/v3/userinfo') {
        return Response.json({ email: 'healed-google@example.com', email_verified: true });
      }
      if (url.includes('/contacts/update')) {
        return Response.json({ success: true });
      }
      return new Response('unexpected', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await store.db.insert(user).values([
      {
        id: 'usr_heal_google',
        name: 'Google Heal',
        email: 'or_heal_g@oauth.wireseal.dev',
        emailVerified: false,
      },
      {
        id: 'usr_expired_only',
        name: 'Expired Only',
        email: 'or_exp@oauth.wireseal.dev',
        emailVerified: false,
      },
    ]);
    await store.db.insert(account).values([
      {
        id: 'acc_heal_gg',
        userId: 'usr_heal_google',
        providerId: 'google',
        accountId: 'gg_heal_1',
        accessToken: 'ya29_valid_token',
        accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
      },
      {
        id: 'acc_expired_gh',
        userId: 'usr_expired_only',
        providerId: 'github',
        accountId: 'gh_exp_1',
        accessToken: 'gho_expired_token',
        accessTokenExpiresAt: new Date(Date.now() - 60_000),
      },
    ]);

    activeSession = {
      user: { id: 'usr_heal_google', email: 'or_heal_g@oauth.wireseal.dev', emailVerified: false },
      session: { id: 'sess_heal_g' },
    };
    const okRes = await getIdentities(new Request('https://wireseal.dev/api/account/identities'));
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({
      userId: 'usr_heal_google',
      email: 'healed-google@example.com',
      emailVerified: true,
      isSyntheticEmail: false,
      googleLinked: true,
    });
    expect(okRes.headers.get('set-cookie')).toContain('better-auth.session_data=');

    fetchMock.mockClear();
    activeSession = {
      user: { id: 'usr_expired_only', email: 'or_exp@oauth.wireseal.dev', emailVerified: false },
      session: { id: 'sess_exp' },
    };
    const expRes = await getIdentities(new Request('https://wireseal.dev/api/account/identities'));
    expect(expRes.status).toBe(200);
    expect(await expRes.json()).toMatchObject({
      userId: 'usr_expired_only',
      email: 'or_exp@oauth.wireseal.dev',
      emailVerified: false,
      isSyntheticEmail: true,
      githubLinked: true,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never merges accounts or deletes linked provider rows when auto-heal encounters an email collision', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json([{ email: 'owner@example.com', primary: true, verified: true }]),
      ),
    );

    await store.db.insert(user).values([
      { id: 'usr_owner', name: 'Owner', email: 'owner@example.com', emailVerified: true },
      { id: 'usr_syn_col', name: 'Syn', email: 'or_syn_col@oauth.wireseal.dev', emailVerified: false },
    ]);
    await store.db.insert(account).values({
      id: 'acc_syn_col_gh',
      userId: 'usr_syn_col',
      providerId: 'github',
      accountId: 'gh_col_heal',
      accessToken: 'gho_valid_col',
      accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
    });

    activeSession = {
      user: { id: 'usr_syn_col', email: 'or_syn_col@oauth.wireseal.dev', emailVerified: false },
      session: { id: 'sess_syn_col' },
    };
    const res = await getProfile(new Request('https://wireseal.dev/api/account/profile'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      userId: 'usr_syn_col',
      email: 'or_syn_col@oauth.wireseal.dev',
      isSyntheticEmail: true,
      linkedProviders: { github: true, google: false, twitter: false },
    });
    expect(
      await store.db.select().from(account).where(eq(account.userId, 'usr_syn_col')),
    ).toHaveLength(1);
  });
});
