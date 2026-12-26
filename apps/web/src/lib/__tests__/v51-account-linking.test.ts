// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '@wireseal/shared';
import { account, user, verification } from '@wireseal/db';
import type { CredentialActor } from '../credentials-store';

const {
  mockCreateNeonHttpDb,
  mockNextHeadersState,
  mockResendSend,
  mockResolveCredentialActor,
} = vi.hoisted(() => ({
  mockCreateNeonHttpDb: vi.fn(),
  mockNextHeadersState: { current: new Headers() },
  mockResendSend: vi.fn(),
  mockResolveCredentialActor: vi.fn<
    (
      reqHeaders: Headers,
      options?: { readonly requestUrl?: URL; readonly allowLocalhostOAuthFallback?: boolean },
    ) => Promise<CredentialActor | null>
  >(),
}));

vi.mock('next/headers', () => ({
  headers: async () => mockNextHeadersState.current,
}));

vi.mock('resend', () => ({
  Resend: class MockResend {
    emails = {
      send: (...args: unknown[]) => mockResendSend(...args),
    };
  },
}));

vi.mock('@wireseal/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wireseal/db')>();
  return {
    ...actual,
    createNeonHttpDb: (...args: unknown[]) => mockCreateNeonHttpDb(...args),
  };
});

vi.mock('../credentials-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../credentials-store')>();
  return {
    ...actual,
    resolveCredentialActor: (
      reqHeaders: Headers,
      options?: { readonly requestUrl?: URL; readonly allowLocalhostOAuthFallback?: boolean },
    ) => mockResolveCredentialActor(reqHeaders, options),
  };
});

import { getAuth, getSocialAuthAvailability, isSyntheticOAuthEmail } from '../auth';
import { authClient, linkSocial, signIn, signOut, useSession } from '../auth-client';
import { GET as getIdentities } from '@/app/api/account/identities/route';
import { POST as postLinkEmail } from '@/app/api/account/link-email/route';
import { GET as getVerifyLinkEmail } from '@/app/api/account/link-email/verify/route';

interface MockUserRow {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  updatedAt: Date;
}

interface MockAccountRow {
  id: string;
  userId: string;
  providerId: string;
  accountId: string;
}

interface MockVerificationRow {
  id: string;
  identifier: string;
  value: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

interface EqCondition {
  readonly columnName: string;
  readonly value: unknown;
}

function extractEqCondition(whereExpr: unknown): EqCondition | null {
  if (!whereExpr || typeof whereExpr !== 'object') return null;
  const chunks = (whereExpr as { queryChunks?: unknown[] }).queryChunks;
  if (!Array.isArray(chunks)) return null;
  let columnName: string | null = null;
  let value: unknown;
  let hasValue = false;
  for (const chunk of chunks) {
    if (chunk && typeof chunk === 'object') {
      if ('name' in chunk && typeof (chunk as { name?: unknown }).name === 'string') {
        columnName = (chunk as { name: string }).name;
      } else if ('value' in chunk && !Array.isArray((chunk as { value?: unknown }).value)) {
        value = (chunk as { value: unknown }).value;
        hasValue = true;
      }
    }
  }
  if (!columnName || !hasValue) return null;
  return { columnName, value };
}

function matchesCondition(row: Record<string, unknown>, cond: EqCondition | null): boolean {
  if (!cond) return true;
  const columnToField: Record<string, string> = {
    id: 'id',
    email: 'email',
    email_verified: 'emailVerified',
    user_id: 'userId',
    provider_id: 'providerId',
    identifier: 'identifier',
  };
  const field = columnToField[cond.columnName] ?? cond.columnName;
  return row[field] === cond.value;
}

function createInMemoryNeonDb(seed?: {
  users?: MockUserRow[];
  accounts?: MockAccountRow[];
  verifications?: MockVerificationRow[];
  simulateDeleteRace?: boolean;
}) {
  const users: MockUserRow[] = [...(seed?.users ?? [])];
  const accounts: MockAccountRow[] = [...(seed?.accounts ?? [])];
  const verifications: MockVerificationRow[] = [...(seed?.verifications ?? [])];
  const operations: string[] = [];
  let simulateDeleteRace = Boolean(seed?.simulateDeleteRace);

  function getTableStore(table: unknown): Array<Record<string, unknown>> {
    if (table === user) return users as unknown as Array<Record<string, unknown>>;
    if (table === account) return accounts as unknown as Array<Record<string, unknown>>;
    if (table === verification) return verifications as unknown as Array<Record<string, unknown>>;
    throw new Error(`Unsupported mock table: ${String(table)}`);
  }

  const db = {
    select(_selection?: Record<string, unknown>) {
      return {
        from(table: unknown) {
          const rows = getTableStore(table);
          const buildResult = (filtered: Array<Record<string, unknown>>) => {
            const promise = Promise.resolve(filtered.map((r) => ({ ...r })));
            return Object.assign(promise, {
              limit(n: number) {
                return Promise.resolve(filtered.slice(0, n).map((r) => ({ ...r })));
              },
            });
          };
          return {
            where(whereExpr: unknown) {
              const cond = extractEqCondition(whereExpr);
              const filtered = rows.filter((row) => matchesCondition(row, cond));
              return buildResult(filtered);
            },
          };
        },
      };
    },
    insert(table: unknown) {
      return {
        async values(record: Record<string, unknown>) {
          operations.push(table === verification ? 'insert:verification' : 'insert:other');
          getTableStore(table).push({ ...record });
        },
      };
    },
    update(table: unknown) {
      return {
        set(patch: Record<string, unknown>) {
          return {
            async where(whereExpr: unknown) {
              operations.push(table === user ? 'update:user' : 'update:other');
              const cond = extractEqCondition(whereExpr);
              const rows = getTableStore(table);
              for (const row of rows) {
                if (matchesCondition(row, cond)) {
                  Object.assign(row, patch);
                }
              }
            },
          };
        },
      };
    },
    delete(table: unknown) {
      return {
        where(whereExpr: unknown) {
          const cond = extractEqCondition(whereExpr);
          const executeDelete = () => {
            operations.push(table === verification ? 'delete:verification' : 'delete:other');
            if (table === verification && simulateDeleteRace) {
              return [];
            }
            const rows = getTableStore(table);
            const removed: Array<Record<string, unknown>> = [];
            for (let i = rows.length - 1; i >= 0; i--) {
              if (matchesCondition(rows[i]!, cond)) {
                removed.push(...rows.splice(i, 1));
              }
            }
            return removed;
          };

          let executed: Array<Record<string, unknown>> | null = null;
          const runOnce = () => {
            if (executed === null) {
              executed = executeDelete();
            }
            return executed;
          };

          return {
            then<TResult1 = void, TResult2 = never>(
              onfulfilled?: ((value: void) => TResult1 | PromiseLike<TResult1>) | null,
              onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
            ) {
              return Promise.resolve(void runOnce()).then(onfulfilled, onrejected);
            },
            catch<TResult = never>(
              onrejected?: ((reason: unknown) => TResult | PromiseLike<TResult>) | null,
            ) {
              return Promise.resolve(void runOnce()).catch(onrejected);
            },
            async returning(_fields?: Record<string, unknown>) {
              return runOnce().map((row) => ({ id: row.id }));
            },
          };
        },
      };
    },
  };

  return {
    db,
    users,
    accounts,
    verifications,
    operations,
    setSimulateDeleteRace(flag: boolean) {
      simulateDeleteRace = flag;
    },
  };
}

describe('V5.1 Account Linking (Better Auth + Identities + Link Email)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.DATABASE_URL;
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM_EMAIL;
    delete process.env.ENVIRONMENT;
    delete process.env.VERCEL_ENV;
    delete process.env.BETTER_AUTH_URL;
    globalThis.__wiresealAuthInstanceCache?.clear();
    mockCreateNeonHttpDb.mockReset();
    mockResendSend.mockReset();
    mockResolveCredentialActor.mockReset();
    mockNextHeadersState.current = new Headers({ host: 'localhost:3000' });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.__wiresealAuthInstanceCache?.clear();
    vi.restoreAllMocks();
  });

  describe('1. Better Auth accountLinking config & auth-client exports', () => {
    it('enables accountLinking with allowDifferentEmails, requireLocalEmailVerified, and trusted github/google/twitter providers', async () => {
      const auth = await getAuth(new URL('http://localhost:3000'));
      const linking = auth.options.account?.accountLinking;

      expect(linking).toBeDefined();
      expect(linking?.enabled).toBe(true);
      expect(linking?.allowDifferentEmails).toBe(true);
      expect(linking?.requireLocalEmailVerified).toBe(true);
      expect(Array.isArray(linking?.trustedProviders)).toBe(true);
      expect(linking?.trustedProviders).toContain('github');
      expect(linking?.trustedProviders).toContain('google');
      expect(linking?.trustedProviders).toContain('twitter');

      const authCtx = await auth.$context;
      expect(authCtx.trustedProviders).toContain('github');
      expect(authCtx.trustedProviders).toContain('google');
      expect(authCtx.trustedProviders).toContain('twitter');
    });

    it('wires Google & X (Twitter) social providers and availability only when id + secret pairs are set', async () => {
      expect(await getSocialAuthAvailability()).toEqual({
        github: false,
        google: false,
        twitter: false,
      });

      process.env.GOOGLE_CLIENT_ID = 'google-client-id-test';
      expect((await getSocialAuthAvailability()).google).toBe(false);

      process.env.GOOGLE_CLIENT_SECRET = 'google-client-secret-test';
      process.env.TWITTER_CLIENT_ID = 'twitter-client-id-test';
      process.env.TWITTER_CLIENT_SECRET = 'twitter-client-secret-test';

      expect(await getSocialAuthAvailability()).toEqual({
        github: false,
        google: true,
        twitter: true,
      });

      const auth = await getAuth(new URL('https://wireseal.dev'));
      const socialProviders = auth.options.socialProviders as Record<
        string,
        { clientId?: string; clientSecret?: string }
      >;
      expect(socialProviders.github).toBeUndefined();
      expect(socialProviders.google?.clientId).toBe('google-client-id-test');
      expect(socialProviders.twitter?.clientId).toBe('twitter-client-id-test');

      const googleRes = await auth.handler(
        new Request('http://localhost:3000/api/auth/sign-in/social', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://wireseal.dev',
          },
          body: JSON.stringify({ provider: 'google', callbackURL: '/keys' }),
        }),
      );
      expect(googleRes.status).toBe(200);
      const googleJson = (await googleRes.json()) as { url?: string; redirect?: boolean };
      expect(googleJson.redirect).toBe(true);
      expect(googleJson.url).toContain('accounts.google.com');
      expect(googleJson.url).toContain('google-client-id-test');

      const twitterRes = await auth.handler(
        new Request('http://localhost:3000/api/auth/sign-in/social', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://wireseal.dev',
          },
          body: JSON.stringify({ provider: 'twitter', callbackURL: '/keys' }),
        }),
      );
      expect(twitterRes.status).toBe(200);
      const twitterJson = (await twitterRes.json()) as { url?: string; redirect?: boolean };
      expect(twitterJson.redirect).toBe(true);
      expect(twitterJson.url).toMatch(/x\.com|twitter\.com/);
      expect(twitterJson.url).toContain('twitter-client-id-test');
    });

    it('detects synthetic OAuth placeholder emails accurately', () => {
      expect(isSyntheticOAuthEmail(null)).toBe(true);
      expect(isSyntheticOAuthEmail(undefined)).toBe(true);
      expect(isSyntheticOAuthEmail('')).toBe(true);
      expect(isSyntheticOAuthEmail('or_user123@oauth.wireseal.dev')).toBe(true);
      expect(isSyntheticOAuthEmail('KILO_USER@OAUTH.WIRESEAL.INVALID')).toBe(true);
      expect(isSyntheticOAuthEmail('1234567890@twitter.placeholder.invalid')).toBe(true);
      expect(isSyntheticOAuthEmail('abc@placeholder.invalid')).toBe(true);
      expect(isSyntheticOAuthEmail('demo@wireseal.local')).toBe(false);
      expect(isSyntheticOAuthEmail('alice@example.com')).toBe(false);
    });

    it('exports linkSocial alongside useSession, signIn, signOut, and authClient', () => {
      expect(authClient).toBeDefined();
      expect(typeof useSession).toBe('function');
      expect(typeof signIn).toBe('function');
      expect(typeof signOut).toBe('function');
      expect(typeof linkSocial).toBe('function');
      expect(typeof authClient.linkSocial).toBe('function');
    });
  });

  describe('2. GET /api/account/identities', () => {
    it('returns 401 with private no-store Cache-Control when unauthenticated', async () => {
      mockResolveCredentialActor.mockResolvedValue(null);

      const res = await getIdentities(new Request('http://localhost:3000/api/account/identities'));
      expect(res.status).toBe(401);
      expect(res.headers.get('cache-control')).toBe('private, no-store, no-cache, must-revalidate');
      expect(res.headers.get('vary')).toBe('Cookie, Authorization');
      const body = (await res.json()) as { error: string };
      expect(body.error).toBeTruthy();
    });

    it('returns demo identity for local demo session', async () => {
      mockResolveCredentialActor.mockResolvedValue({ userId: 'demo-user-local', isDemo: true });

      const res = await getIdentities(new Request('http://localhost:3000/api/account/identities'));
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, no-store, no-cache, must-revalidate');
      expect(res.headers.get('vary')).toBe('Cookie, Authorization');
      expect(await res.json()).toEqual({
        userId: 'demo-user-local',
        email: 'demo@wireseal.local',
        isSyntheticEmail: false,
        emailVerified: true,
        githubLinked: false,
        googleLinked: false,
        twitterLinked: false,
        oauthProviders: [],
      });
    });

    it('identifies synthetic OAuth email without GitHub linked', async () => {
      process.env.DATABASE_URL = 'postgres://test:test@localhost/wireseal';
      mockResolveCredentialActor.mockResolvedValue({ userId: 'usr_oauth_1', isDemo: false });
      const store = createInMemoryNeonDb({
        users: [
          {
            id: 'usr_oauth_1',
            name: 'OpenRouter User',
            email: 'or_abc123@oauth.wireseal.dev',
            emailVerified: false,
            updatedAt: new Date(),
          },
        ],
        accounts: [
          { id: 'acc_1', userId: 'usr_oauth_1', providerId: 'openrouter', accountId: 'or_1' },
          { id: 'acc_2', userId: 'usr_oauth_1', providerId: 'kilo-gateway', accountId: 'kilo_1' },
        ],
      });
      mockCreateNeonHttpDb.mockReturnValue(store.db);

      const res = await getIdentities(new Request('http://localhost:3000/api/account/identities'));
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, no-store, no-cache, must-revalidate');
      expect(res.headers.get('vary')).toBe('Cookie, Authorization');
      expect(await res.json()).toEqual({
        userId: 'usr_oauth_1',
        email: 'or_abc123@oauth.wireseal.dev',
        isSyntheticEmail: true,
        emailVerified: false,
        githubLinked: false,
        googleLinked: false,
        twitterLinked: false,
        oauthProviders: ['openrouter', 'kilo-gateway'],
      });
    });

    it('identifies real verified email with GitHub, Google, and X linked and excludes social/credential from oauthProviders', async () => {
      process.env.DATABASE_URL = 'postgres://test:test@localhost/wireseal';
      mockResolveCredentialActor.mockResolvedValue({ userId: 'usr_real_1', isDemo: false });
      const store = createInMemoryNeonDb({
        users: [
          {
            id: 'usr_real_1',
            name: 'Alice',
            email: 'alice@example.com',
            emailVerified: true,
            updatedAt: new Date(),
          },
        ],
        accounts: [
          { id: 'acc_gh', userId: 'usr_real_1', providerId: 'github', accountId: 'gh_42' },
          { id: 'acc_gg', userId: 'usr_real_1', providerId: 'google', accountId: 'gg_42' },
          { id: 'acc_tw', userId: 'usr_real_1', providerId: 'twitter', accountId: 'tw_42' },
          { id: 'acc_or', userId: 'usr_real_1', providerId: 'openrouter', accountId: 'or_42' },
          { id: 'acc_cr', userId: 'usr_real_1', providerId: 'credential', accountId: 'cr_42' },
        ],
      });
      mockCreateNeonHttpDb.mockReturnValue(store.db);

      const res = await getIdentities(new Request('http://localhost:3000/api/account/identities'));
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, no-store, no-cache, must-revalidate');
      expect(res.headers.get('vary')).toBe('Cookie, Authorization');
      expect(await res.json()).toEqual({
        userId: 'usr_real_1',
        email: 'alice@example.com',
        isSyntheticEmail: false,
        emailVerified: true,
        githubLinked: true,
        googleLinked: true,
        twitterLinked: true,
        oauthProviders: ['openrouter'],
      });
    });
  });

  describe('3. POST /api/account/link-email', () => {
    it('returns 401 when unauthenticated', async () => {
      mockResolveCredentialActor.mockResolvedValue(null);

      const res = await postLinkEmail(
        new Request('http://localhost:3000/api/account/link-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'alice@example.com' }),
        }),
      );
      expect(res.status).toBe(401);
      expect(res.headers.get('cache-control')).toBe('private, no-store, no-cache, must-revalidate');
      expect(res.headers.get('vary')).toBe('Cookie, Authorization');
    });

    it('rejects invalid and synthetic/local emails with 400', async () => {
      mockResolveCredentialActor.mockResolvedValue({ userId: 'usr_1', isDemo: false });

      const badInputs = [
        'not-an-email',
        'a@b',
        'or_123@oauth.wireseal.dev',
        'kilo_123@oauth.wireseal.invalid',
        '123456@twitter.placeholder.invalid',
        'demo@wireseal.local',
        'foo@sub.oauth.wireseal.dev',
      ];

      for (const email of badInputs) {
        const res = await postLinkEmail(
          new Request('http://localhost:3000/api/account/link-email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email }),
          }),
        );
        expect(res.status, `expected 400 for ${email}`).toBe(400);
      }
    });

    it('returns 200 demo payload cleanly for local demo actor', async () => {
      mockResolveCredentialActor.mockResolvedValue({ userId: 'demo-user-local', isDemo: true });

      const res = await postLinkEmail(
        new Request('http://localhost:3000/api/account/link-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: '  Demo.User@Example.COM ' }),
        }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        ok: true,
        demo: true,
        email: 'demo.user@example.com',
      });
    });

    it('returns 409 email_already_in_use when email belongs to a different user', async () => {
      process.env.DATABASE_URL = 'postgres://test:test@localhost/wireseal';
      mockResolveCredentialActor.mockResolvedValue({ userId: 'usr_oauth_1', isDemo: false });
      const store = createInMemoryNeonDb({
        users: [
          {
            id: 'usr_other_2',
            name: 'Bob',
            email: 'taken@example.com',
            emailVerified: true,
            updatedAt: new Date(),
          },
        ],
      });
      mockCreateNeonHttpDb.mockReturnValue(store.db);

      const res = await postLinkEmail(
        new Request('http://localhost:3000/api/account/link-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'Taken@Example.com' }),
        }),
      );
      expect(res.status).toBe(409);
      const body = (await res.json()) as { error: string; message: string };
      expect(body.error).toBe('email_already_in_use');
      expect(body.message).toBe('This email is already linked to another Wireseal account.');
      expect(store.verifications).toHaveLength(0);
    });

    it('returns 200 alreadyLinked without creating a token when current user already verified this email', async () => {
      process.env.DATABASE_URL = 'postgres://test:test@localhost/wireseal';
      mockResolveCredentialActor.mockResolvedValue({ userId: 'usr_1', isDemo: false });
      const store = createInMemoryNeonDb({
        users: [
          {
            id: 'usr_1',
            name: 'Alice',
            email: 'alice@example.com',
            emailVerified: true,
            updatedAt: new Date(),
          },
        ],
      });
      mockCreateNeonHttpDb.mockReturnValue(store.db);

      const res = await postLinkEmail(
        new Request('http://localhost:3000/api/account/link-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'alice@example.com' }),
        }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        ok: true,
        alreadyLinked: true,
        email: 'alice@example.com',
      });
      expect(store.verifications).toHaveLength(0);
    });

    it('creates hashed verification token in Neon and returns previewUrl in non-prod dev mode', async () => {
      process.env.DATABASE_URL = 'postgres://test:test@localhost/wireseal';
      mockResolveCredentialActor.mockResolvedValue({ userId: 'usr_oauth_1', isDemo: false });
      const store = createInMemoryNeonDb({
        users: [
          {
            id: 'usr_oauth_1',
            name: 'OpenRouter User',
            email: 'or_1@oauth.wireseal.dev',
            emailVerified: false,
            updatedAt: new Date(),
          },
        ],
      });
      mockCreateNeonHttpDb.mockReturnValue(store.db);
      const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});

      const beforeMs = Date.now();
      const res = await postLinkEmail(
        new Request('http://localhost:3000/api/account/link-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: '  Alice.Dev@Example.com  ' }),
        }),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, no-store, no-cache, must-revalidate');
      expect(res.headers.get('vary')).toBe('Cookie, Authorization');

      const body = (await res.json()) as {
        ok: boolean;
        sent: boolean;
        email: string;
        previewUrl?: string;
      };
      expect(body.ok).toBe(true);
      expect(body.sent).toBe(true);
      expect(body.email).toBe('alice.dev@example.com');
      expect(body.previewUrl).toMatch(
        /^http:\/\/localhost:3000\/api\/account\/link-email\/verify\?token=/,
      );

      const token = new URL(body.previewUrl!).searchParams.get('token')!;
      expect(token.length).toBeGreaterThanOrEqual(40);
      const expectedHash = await sha256Hex(token);

      expect(store.verifications).toHaveLength(1);
      const row = store.verifications[0]!;
      expect(row.id.startsWith('vrf_')).toBe(true);
      expect(row.identifier).toBe(`link-email:${expectedHash}`);
      expect(JSON.parse(row.value)).toEqual({
        userId: 'usr_oauth_1',
        email: 'alice.dev@example.com',
      });
      const ttlMinutes = (row.expiresAt.getTime() - beforeMs) / (60 * 1000);
      expect(ttlMinutes).toBeGreaterThan(14.5);
      expect(ttlMinutes).toBeLessThan(15.5);

      expect(infoSpy).toHaveBeenCalledWith(
        expect.stringContaining('[Wireseal Link Email — Dev Preview]'),
      );
    });

    it('returns 503, deletes pending verification row, and does not log URL in production when RESEND_API_KEY is unset', async () => {
      process.env.DATABASE_URL = 'postgres://test:test@localhost/wireseal';
      process.env.ENVIRONMENT = 'production';
      mockResolveCredentialActor.mockResolvedValue({ userId: 'usr_oauth_1', isDemo: false });
      const store = createInMemoryNeonDb({
        users: [
          {
            id: 'usr_oauth_1',
            name: 'OpenRouter User',
            email: 'or_1@oauth.wireseal.dev',
            emailVerified: false,
            updatedAt: new Date(),
          },
        ],
      });
      mockCreateNeonHttpDb.mockReturnValue(store.db);
      const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});

      const res = await postLinkEmail(
        new Request('https://wireseal.dev/api/account/link-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'prod.user@example.com' }),
        }),
      );
      expect(res.status).toBe(503);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe('email_service_unavailable');
      expect(body.previewUrl).toBeUndefined();
      expect(store.verifications).toHaveLength(0);
      expect(infoSpy).not.toHaveBeenCalled();
    });

    it('sends email via Resend when RESEND_API_KEY is configured and omits previewUrl', async () => {
      process.env.DATABASE_URL = 'postgres://test:test@localhost/wireseal';
      process.env.RESEND_API_KEY = 're_test_12345';
      process.env.RESEND_FROM_EMAIL = 'Wireseal <auth@wireseal.dev>';
      mockResolveCredentialActor.mockResolvedValue({ userId: 'usr_oauth_1', isDemo: false });
      mockResendSend.mockResolvedValue({ data: { id: 'msg_1' }, error: null });

      const store = createInMemoryNeonDb({
        users: [
          {
            id: 'usr_oauth_1',
            name: 'OpenRouter User',
            email: 'or_1@oauth.wireseal.dev',
            emailVerified: false,
            updatedAt: new Date(),
          },
        ],
      });
      mockCreateNeonHttpDb.mockReturnValue(store.db);

      const res = await postLinkEmail(
        new Request('https://wireseal.dev/api/account/link-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'founder@example.com' }),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toEqual({ ok: true, sent: true, email: 'founder@example.com' });
      expect(body.previewUrl).toBeUndefined();

      expect(mockResendSend).toHaveBeenCalledTimes(1);
      const sentPayload = mockResendSend.mock.calls[0]?.[0] as {
        from: string;
        to: string;
        subject: string;
        html: string;
      };
      expect(sentPayload.from).toBe('Wireseal <auth@wireseal.dev>');
      expect(sentPayload.to).toBe('founder@example.com');
      expect(sentPayload.subject).toBe('Link this email to your Wireseal account');
      expect(sentPayload.html).toContain('https://wireseal.dev/api/account/link-email/verify?token=');
    });
  });

  describe('4. GET /api/account/link-email/verify', () => {
    it('redirects 303 to link_error=invalid_or_expired when token is missing or unknown', async () => {
      process.env.DATABASE_URL = 'postgres://test:test@localhost/wireseal';
      const store = createInMemoryNeonDb();
      mockCreateNeonHttpDb.mockReturnValue(store.db);

      const missingRes = await getVerifyLinkEmail(
        new Request('http://localhost:3000/api/account/link-email/verify'),
      );
      expect(missingRes.status).toBe(303);
      expect(missingRes.headers.get('location')).toBe(
        'http://localhost:3000/keys?link_error=invalid_or_expired',
      );

      const unknownRes = await getVerifyLinkEmail(
        new Request('http://localhost:3000/api/account/link-email/verify?token=nonexistent-token'),
      );
      expect(unknownRes.status).toBe(303);
      expect(unknownRes.headers.get('location')).toBe(
        'http://localhost:3000/keys?link_error=invalid_or_expired',
      );
    });

    it('deletes expired token row and redirects to link_error=invalid_or_expired without updating user', async () => {
      process.env.DATABASE_URL = 'postgres://test:test@localhost/wireseal';
      const rawToken = 'expired-token-value-123456';
      const tokenHash = await sha256Hex(rawToken);
      const store = createInMemoryNeonDb({
        users: [
          {
            id: 'usr_oauth_1',
            name: 'OpenRouter User',
            email: 'or_1@oauth.wireseal.dev',
            emailVerified: false,
            updatedAt: new Date(1_700_000_000_000),
          },
        ],
        verifications: [
          {
            id: 'vrf_expired_1',
            identifier: `link-email:${tokenHash}`,
            value: JSON.stringify({ userId: 'usr_oauth_1', email: 'alice@example.com' }),
            expiresAt: new Date(Date.now() - 60_000),
            createdAt: new Date(Date.now() - 16 * 60_000),
            updatedAt: new Date(Date.now() - 16 * 60_000),
          },
        ],
      });
      mockCreateNeonHttpDb.mockReturnValue(store.db);

      const res = await getVerifyLinkEmail(
        new Request(
          `http://localhost:3000/api/account/link-email/verify?token=${encodeURIComponent(rawToken)}`,
        ),
      );
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe(
        'http://localhost:3000/keys?link_error=invalid_or_expired',
      );
      expect(store.verifications).toHaveLength(0);
      expect(store.users[0]?.email).toBe('or_1@oauth.wireseal.dev');
      expect(store.users[0]?.emailVerified).toBe(false);
    });

    it('verifies valid token end-to-end: deletes token BEFORE updating user, updates email + emailVerified, clears sessionData cookie, redirects linked=email, and rejects second use', async () => {
      process.env.DATABASE_URL = 'postgres://test:test@localhost/wireseal';
      mockResolveCredentialActor.mockResolvedValue({ userId: 'usr_oauth_1', isDemo: false });
      vi.spyOn(console, 'info').mockImplementation(() => {});

      const store = createInMemoryNeonDb({
        users: [
          {
            id: 'usr_oauth_1',
            name: 'OpenRouter User',
            email: 'or_1@oauth.wireseal.dev',
            emailVerified: false,
            updatedAt: new Date(1_700_000_000_000),
          },
        ],
      });
      mockCreateNeonHttpDb.mockReturnValue(store.db);

      // Step 1: Request verification link via POST /api/account/link-email
      const linkRes = await postLinkEmail(
        new Request('http://localhost:3000/api/account/link-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'verified.owner@example.com' }),
        }),
      );
      expect(linkRes.status).toBe(200);
      const { previewUrl } = (await linkRes.json()) as { previewUrl: string };
      expect(store.verifications).toHaveLength(1);

      // Inspect expected Better Auth sessionData cookie name
      const authInstance = await getAuth(new URL('http://localhost:3000'));
      const authCtx = await authInstance.$context;
      const expectedSessionDataCookieName = authCtx.authCookies.sessionData.name;

      // Step 2: Consume verification link once via GET /api/account/link-email/verify
      const verifyRes = await getVerifyLinkEmail(new Request(previewUrl));
      expect(verifyRes.status).toBe(303);
      expect(verifyRes.headers.get('location')).toBe('http://localhost:3000/keys?linked=email');
      expect(verifyRes.headers.get('cache-control')).toBe(
        'private, no-store, no-cache, must-revalidate',
      );
      expect(verifyRes.headers.get('vary')).toBe('Cookie, Authorization');

      // Token deleted BEFORE user update (atomic single-use ordering)
      const deleteIdx = store.operations.indexOf('delete:verification');
      const updateIdx = store.operations.indexOf('update:user');
      expect(deleteIdx).toBeGreaterThan(-1);
      expect(updateIdx).toBeGreaterThan(deleteIdx);
      expect(store.verifications).toHaveLength(0);

      // User email updated and verified
      expect(store.users[0]?.email).toBe('verified.owner@example.com');
      expect(store.users[0]?.emailVerified).toBe(true);

      // Better Auth session_data cookie cache cleared with Max-Age=0
      const setCookie = verifyRes.headers.get('set-cookie') ?? '';
      expect(setCookie).toContain(`${expectedSessionDataCookieName}=`);
      expect(setCookie).toContain('Max-Age=0');

      // Step 3: Replay of the exact same token MUST fail
      const replayRes = await getVerifyLinkEmail(new Request(previewUrl));
      expect(replayRes.status).toBe(303);
      expect(replayRes.headers.get('location')).toBe(
        'http://localhost:3000/keys?link_error=invalid_or_expired',
      );
    });

    it('clears the __Secure-better-auth.session_data cookie on HTTPS requests', async () => {
      process.env.DATABASE_URL = 'postgres://test:test@localhost/wireseal';
      process.env.BETTER_AUTH_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef';
      const rawToken = 'https-valid-token-value-123456';
      const tokenHash = await sha256Hex(rawToken);
      const store = createInMemoryNeonDb({
        users: [
          {
            id: 'usr_oauth_https',
            name: 'Kilo User',
            email: 'kilo_1@oauth.wireseal.dev',
            emailVerified: false,
            updatedAt: new Date(1_700_000_000_000),
          },
        ],
        verifications: [
          {
            id: 'vrf_https_1',
            identifier: `link-email:${tokenHash}`,
            value: JSON.stringify({ userId: 'usr_oauth_https', email: 'secure@example.com' }),
            expiresAt: new Date(Date.now() + 10 * 60_000),
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      });
      mockCreateNeonHttpDb.mockReturnValue(store.db);

      const res = await getVerifyLinkEmail(
        new Request(
          `https://wireseal.dev/api/account/link-email/verify?token=${encodeURIComponent(rawToken)}`,
        ),
      );
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe('https://wireseal.dev/keys?linked=email');
      const setCookie = res.headers.get('set-cookie') ?? '';
      expect(setCookie).toContain('__Secure-better-auth.session_data=');
      expect(setCookie).toContain('Max-Age=0');
      expect(setCookie).toContain('Secure');
      expect(store.users[0]?.email).toBe('secure@example.com');
      expect(store.users[0]?.emailVerified).toBe(true);
    });

    it('rejects concurrent race when atomic DELETE RETURNING returns 0 rows', async () => {
      process.env.DATABASE_URL = 'postgres://test:test@localhost/wireseal';
      const rawToken = 'race-condition-token-123456';
      const tokenHash = await sha256Hex(rawToken);
      const store = createInMemoryNeonDb({
        users: [
          {
            id: 'usr_oauth_1',
            name: 'OpenRouter User',
            email: 'or_1@oauth.wireseal.dev',
            emailVerified: false,
            updatedAt: new Date(1_700_000_000_000),
          },
        ],
        verifications: [
          {
            id: 'vrf_race_1',
            identifier: `link-email:${tokenHash}`,
            value: JSON.stringify({ userId: 'usr_oauth_1', email: 'raced@example.com' }),
            expiresAt: new Date(Date.now() + 10 * 60_000),
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
        simulateDeleteRace: true,
      });
      mockCreateNeonHttpDb.mockReturnValue(store.db);

      const res = await getVerifyLinkEmail(
        new Request(
          `http://localhost:3000/api/account/link-email/verify?token=${encodeURIComponent(rawToken)}`,
        ),
      );
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe(
        'http://localhost:3000/keys?link_error=invalid_or_expired',
      );
      expect(store.users[0]?.email).toBe('or_1@oauth.wireseal.dev');
      expect(store.users[0]?.emailVerified).toBe(false);
    });

    it('redirects to link_error=email_already_in_use if another user claimed the email before verification', async () => {
      process.env.DATABASE_URL = 'postgres://test:test@localhost/wireseal';
      const rawToken = 'collision-token-value-123456';
      const tokenHash = await sha256Hex(rawToken);
      const store = createInMemoryNeonDb({
        users: [
          {
            id: 'usr_oauth_1',
            name: 'OpenRouter User',
            email: 'or_1@oauth.wireseal.dev',
            emailVerified: false,
            updatedAt: new Date(1_700_000_000_000),
          },
          {
            id: 'usr_other_9',
            name: 'Other User',
            email: 'contested@example.com',
            emailVerified: true,
            updatedAt: new Date(1_700_000_000_000),
          },
        ],
        verifications: [
          {
            id: 'vrf_collision_1',
            identifier: `link-email:${tokenHash}`,
            value: JSON.stringify({ userId: 'usr_oauth_1', email: 'contested@example.com' }),
            expiresAt: new Date(Date.now() + 10 * 60_000),
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      });
      mockCreateNeonHttpDb.mockReturnValue(store.db);

      const res = await getVerifyLinkEmail(
        new Request(
          `http://localhost:3000/api/account/link-email/verify?token=${encodeURIComponent(rawToken)}`,
        ),
      );
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe(
        'http://localhost:3000/keys?link_error=email_already_in_use',
      );
      expect(store.verifications).toHaveLength(0);
      expect(store.users[0]?.email).toBe('or_1@oauth.wireseal.dev');
      expect(store.users[0]?.emailVerified).toBe(false);
    });
  });
});
