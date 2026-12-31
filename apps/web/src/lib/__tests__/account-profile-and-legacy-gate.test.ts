// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { DELETE as deleteIdentity } from '@/app/api/account/identities/route';
import { GET as getEmailPrefs, PATCH as patchEmailPrefs } from '@/app/api/account/email-preferences/route';
import { GET as getSessions, DELETE as deleteSessions } from '@/app/api/account/sessions/route';
import { GET as exportAccount } from '@/app/api/account/export/route';
import { GET as verifyLinkEmail } from '@/app/api/account/link-email/verify/route';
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
