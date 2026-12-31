// SPDX-License-Identifier: AGPL-3.0-only
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { expireCookie } from 'better-auth/cookies';
import { magicLink } from 'better-auth/plugins/magic-link';
import {
  account as accountTable,
  createNeonHttpDb,
  schema,
  user as userTable,
  type NeonHttpDb,
} from '@wireseal/db';
import { bytesToBase64Url, fetchBoundedText } from '@wireseal/shared';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { readAdminRuntimeControlsWithStatus } from './admin-controls';
import {
  deliverTransactionalEmail,
  hasConfiguredEmailTransport,
} from './email-delivery';
import { isDisposableEmailDomain } from './email-guard';
import { syncVerifiedUserToLoops } from './loops-contacts';
import { readRuntimeEnvVar } from './runtime-env';
import { getPublicAppUrl } from './utils';

const OAUTH_EMAIL_LOOKUP_TIMEOUT_MS = 5_000;

async function fetchVerifiedProviderEmail(
  providerId: string,
  accessToken: string,
): Promise<string | null> {
  if (!accessToken.trim()) return null;
  try {
    if (providerId === 'google') {
      const { response, rawResponseBody } = await fetchBoundedText(
        fetch,
        'https://www.googleapis.com/oauth2/v3/userinfo',
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${accessToken}` },
        },
        { timeoutMs: OAUTH_EMAIL_LOOKUP_TIMEOUT_MS, maxBytes: 16_384 },
      );
      if (!response.ok) return null;
      const data = JSON.parse(rawResponseBody) as { email?: unknown; email_verified?: unknown };
      if (data.email_verified !== true || typeof data.email !== 'string') return null;
      return data.email.trim().toLowerCase() || null;
    }

    if (providerId === 'github') {
      const { response, rawResponseBody } = await fetchBoundedText(
        fetch,
        'https://api.github.com/user/emails',
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'Wireseal-Auth',
          },
        },
        { timeoutMs: OAUTH_EMAIL_LOOKUP_TIMEOUT_MS, maxBytes: 32_768 },
      );
      if (!response.ok) return null;
      const list = JSON.parse(rawResponseBody) as Array<{
        email?: unknown;
        primary?: unknown;
        verified?: unknown;
      }>;
      if (!Array.isArray(list)) return null;
      const preferred =
        list.find((e) => e.primary === true && e.verified === true && typeof e.email === 'string') ??
        list.find((e) => e.verified === true && typeof e.email === 'string');
      if (!preferred || typeof preferred.email !== 'string') return null;
      return preferred.email.trim().toLowerCase() || null;
    }
  } catch {
    return null;
  }
  return null;
}

interface RuntimeAuthConfig {
  readonly databaseUrl: string | undefined;
  readonly secret: string;
  readonly baseURL: string;
  readonly trustedOrigins: readonly string[];
  readonly loopsApiKey: string | undefined;
  readonly loopsMagicLinkTemplateId: string | undefined;
  readonly resendApiKey: string | undefined;
  readonly resendFromEmail: string;
  readonly githubClientId: string | undefined;
  readonly githubClientSecret: string | undefined;
  readonly googleClientId: string | undefined;
  readonly googleClientSecret: string | undefined;
  readonly twitterClientId: string | undefined;
  readonly twitterClientSecret: string | undefined;
}

export interface SocialAuthAvailability {
  readonly github: boolean;
  readonly google: boolean;
  readonly twitter: boolean;
}

export async function getSocialAuthAvailability(): Promise<SocialAuthAvailability> {
  const [
    githubClientId,
    githubClientSecret,
    googleClientId,
    googleClientSecret,
    twitterClientId,
    twitterClientSecret,
  ] = await Promise.all([
    readRuntimeEnvVar('GITHUB_CLIENT_ID'),
    readRuntimeEnvVar('GITHUB_CLIENT_SECRET'),
    readRuntimeEnvVar('GOOGLE_CLIENT_ID'),
    readRuntimeEnvVar('GOOGLE_CLIENT_SECRET'),
    readRuntimeEnvVar('TWITTER_CLIENT_ID'),
    readRuntimeEnvVar('TWITTER_CLIENT_SECRET'),
  ]);

  return {
    github: Boolean(githubClientId && githubClientSecret),
    google: Boolean(googleClientId && googleClientSecret),
    twitter: Boolean(twitterClientId && twitterClientSecret),
  };
}

const MAX_AUTH_CACHE_ENTRIES = 16;

declare global {
  var __wiresealFallbackAuthSecret: string | undefined;
  var __wiresealAuthInstanceCache: Map<string, WiresealAuth> | undefined;
}

function getAuthInstanceCache(): Map<string, WiresealAuth> {
  if (!globalThis.__wiresealAuthInstanceCache) {
    globalThis.__wiresealAuthInstanceCache = new Map();
  }
  return globalThis.__wiresealAuthInstanceCache;
}

async function isProdOrStagingRuntime(): Promise<boolean> {
  const [runtimeEnv, vercelEnv] = await Promise.all([
    readRuntimeEnvVar('ENVIRONMENT'),
    readRuntimeEnvVar('VERCEL_ENV'),
  ]);
  const normalizedRuntimeEnv = runtimeEnv?.toLowerCase();
  const normalizedVercelEnv = vercelEnv?.toLowerCase();
  return (
    normalizedRuntimeEnv === 'production' ||
    normalizedRuntimeEnv === 'staging' ||
    normalizedVercelEnv === 'production' ||
    normalizedVercelEnv === 'preview' ||
    process.env.NODE_ENV === 'production'
  );
}

export function isLocalLoopbackHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  return (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '[::1]'
  );
}

function parseOriginSafe(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.origin !== 'null') {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveAuthSecret(databaseUrl: string | undefined): Promise<string> {
  const configured = await readRuntimeEnvVar('BETTER_AUTH_SECRET');
  if (configured && configured.length >= 32) {
    return configured;
  }

  const isProdOrStaging = await isProdOrStagingRuntime();

  if (databaseUrl && isProdOrStaging) {
    throw new Error(
      'BETTER_AUTH_SECRET (>=32 chars) must be set when DATABASE_URL is configured in production or staging.',
    );
  }

  if (!globalThis.__wiresealFallbackAuthSecret) {
    const randomBytes = new Uint8Array(new ArrayBuffer(32));
    globalThis.crypto.getRandomValues(randomBytes);
    globalThis.__wiresealFallbackAuthSecret = bytesToBase64Url(randomBytes);
  }
  return globalThis.__wiresealFallbackAuthSecret;
}

/**
 * Resolves the Better Auth `baseURL` at runtime with strict anti-spoofing priority:
 * 1. Non-production local loopback (`localhost`, `127.0.0.1`, `::1`, `[::1]`) `requestUrl.origin`
 *    (so `wrangler dev` on `:8787` and IPv6 `[::1]:3000` work cleanly even when `wrangler.jsonc` sets `BETTER_AUTH_URL`)
 * 2. Explicit `BETTER_AUTH_URL` env/Worker binding
 * 3. Explicit `NEXT_PUBLIC_APP_URL` env/Worker binding
 * 4. Canonical `getPublicAppUrl()` (`https://wireseal.dev`)
 *
 * Never trusts arbitrary client-controlled `requestUrl.origin` or `Host` headers.
 */
export async function resolveBaseUrl(requestUrl?: URL): Promise<string> {
  const [explicitAuthUrl, explicitAppUrl, isProdOrStaging] = await Promise.all([
    readRuntimeEnvVar('BETTER_AUTH_URL'),
    readRuntimeEnvVar('NEXT_PUBLIC_APP_URL'),
    isProdOrStagingRuntime(),
  ]);

  if (
    !isProdOrStaging &&
    requestUrl &&
    (requestUrl.protocol === 'http:' || requestUrl.protocol === 'https:') &&
    requestUrl.origin &&
    requestUrl.origin !== 'null' &&
    isLocalLoopbackHostname(requestUrl.hostname)
  ) {
    return requestUrl.origin.replace(/\/+$/, '');
  }

  if (explicitAuthUrl && explicitAuthUrl.length > 0) {
    return explicitAuthUrl.replace(/\/+$/, '');
  }

  if (explicitAppUrl && explicitAppUrl.length > 0) {
    return explicitAppUrl.replace(/\/+$/, '');
  }

  return getPublicAppUrl();
}

/**
 * Returns `true` when an email is empty or belongs to a synthetic OAuth placeholder domain
 * (`@oauth.wireseal.dev`, `@oauth.wireseal.invalid`, or Better Auth `*.placeholder.invalid`
 * such as X/Twitter fallback emails when `confirmed_email` is unavailable).
 */
export function isSyntheticOAuthEmail(email: string | null | undefined): boolean {
  if (!email) return true;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return true;
  return (
    normalized.endsWith('@oauth.wireseal.dev') ||
    normalized.endsWith('@oauth.wireseal.invalid') ||
    normalized.endsWith('.placeholder.invalid') ||
    normalized.endsWith('@placeholder.invalid')
  );
}

/**
 * Resolves the OAuth provider id (`github`, `google`, `twitter`, ...) from Better Auth
 * endpoint contexts where `ctx.path` is `/callback/:id` (with `ctx.params.id`) or a literal
 * `/callback/<provider>` path.
 */
function getOAuthCallbackProvider(
  ctx: { readonly path?: unknown; readonly params?: Record<string, unknown> } | null | undefined,
): string | null {
  const path = typeof ctx?.path === 'string' ? ctx.path : '';
  if (path === '/callback/:id') {
    const id = ctx?.params?.id;
    return typeof id === 'string' && id.trim() ? id.trim() : null;
  }
  if (path.startsWith('/callback/')) {
    const segment = path.slice('/callback/'.length).split('/')[0]?.trim();
    return segment || null;
  }
  return null;
}

type SyntheticEmailPromotionOutcome =
  | { readonly status: 'not_applicable' }
  | { readonly status: 'promoted'; readonly email: string }
  | { readonly status: 'already_promoted'; readonly email: string }
  | { readonly status: 'verified_email_required' }
  | { readonly status: 'email_already_in_use' };

type SyntheticEmailPromotionErrorCode = 'verified_email_required' | 'email_already_in_use';

/**
 * Promotes a legacy synthetic-email user (`@oauth.wireseal.*` / `*.placeholder.invalid`)
 * to the verified real email returned by GitHub or Google without ever merging accounts.
 *
 * `rollbackAccountId` MUST only be passed for brand-new `account.create.after` links so
 * pre-existing linked GitHub/Google rows are never deleted on collision or transient errors.
 */
export async function promoteSyntheticUserEmailFromProvider(input: {
  readonly db: NeonHttpDb;
  readonly loopsApiKey?: string;
  readonly userId: string;
  readonly providerId: string;
  readonly accessToken: string | null | undefined;
  readonly rollbackAccountId?: string;
}): Promise<SyntheticEmailPromotionOutcome> {
  const { db, loopsApiKey, userId, providerId, accessToken, rollbackAccountId } = input;
  if (providerId !== 'google' && providerId !== 'github') {
    return { status: 'not_applicable' };
  }

  const existingRows = await db
    .select({
      id: userTable.id,
      email: userTable.email,
      name: userTable.name,
    })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  const existingUser = existingRows[0];
  if (!existingUser || !isSyntheticOAuthEmail(existingUser.email)) {
    return { status: 'not_applicable' };
  }

  const verifiedEmail = await fetchVerifiedProviderEmail(
    providerId,
    typeof accessToken === 'string' ? accessToken : '',
  );
  if (
    !verifiedEmail ||
    isSyntheticOAuthEmail(verifiedEmail) ||
    isDisposableEmailDomain(verifiedEmail)
  ) {
    if (rollbackAccountId) {
      await db
        .delete(accountTable)
        .where(eq(accountTable.id, rollbackAccountId))
        .catch(() => undefined);
    }
    return { status: 'verified_email_required' };
  }

  let promoted = false;
  let taken = false;
  try {
    const res = await db.execute<{ promoted: boolean; taken: boolean }>(sql`
      WITH taken AS (
        SELECT 1 FROM ${userTable}
        WHERE lower(email) = ${verifiedEmail} AND id <> ${existingUser.id}
      ), updated AS (
        UPDATE ${userTable}
        SET email = ${verifiedEmail}, email_verified = true, updated_at = statement_timestamp()
        WHERE id = ${existingUser.id}
          AND email = ${existingUser.email}
          AND NOT EXISTS (SELECT 1 FROM taken)
        RETURNING id
      )
      SELECT
        EXISTS (SELECT 1 FROM updated) AS promoted,
        EXISTS (SELECT 1 FROM taken) AS taken
    `);
    const row = (
      Array.isArray(res)
        ? res[0]
        : (res as { rows?: Array<{ promoted?: boolean; taken?: boolean }> }).rows?.[0]
    ) as { promoted?: boolean; taken?: boolean } | undefined;
    promoted = Boolean(row?.promoted);
    taken = Boolean(row?.taken);
  } catch (err) {
    if ((err as { code?: string })?.code === '23505') {
      promoted = false;
      taken = true;
    } else {
      throw err;
    }
  }

  if (!promoted) {
    // Distinguish a concurrent promotion of this same user from a real cross-account collision.
    if (!taken) {
      const latestRows = await db
        .select({ email: userTable.email })
        .from(userTable)
        .where(eq(userTable.id, existingUser.id))
        .limit(1);
      const latestEmail = latestRows[0]?.email;
      if (latestEmail && !isSyntheticOAuthEmail(latestEmail)) {
        return { status: 'already_promoted', email: latestEmail.trim().toLowerCase() };
      }
    }

    if (rollbackAccountId) {
      await db
        .delete(accountTable)
        .where(eq(accountTable.id, rollbackAccountId))
        .catch(() => undefined);
    }
    return { status: 'email_already_in_use' };
  }

  await syncVerifiedUserToLoops(loopsApiKey, {
    email: verifiedEmail,
    emailVerified: true,
    name: existingUser.name,
  });

  return { status: 'promoted', email: verifiedEmail };
}

/**
 * Best-effort, non-destructive auto-heal for already-linked synthetic-email users whose
 * stored GitHub or Google OAuth access token is still unexpired. Never deletes linked
 * account rows and never performs cross-account merges on email collision.
 */
export async function autoHealSyntheticUserEmailFromLinkedAccounts(input: {
  readonly db: NeonHttpDb;
  readonly loopsApiKey?: string;
  readonly userId: string;
  readonly currentEmail: string | null | undefined;
}): Promise<{ readonly promoted: true; readonly email: string } | { readonly promoted: false }> {
  if (!isSyntheticOAuthEmail(input.currentEmail)) {
    return { promoted: false };
  }

  const linkedRows = await input.db
    .select({
      providerId: accountTable.providerId,
      accessToken: accountTable.accessToken,
      accessTokenExpiresAt: accountTable.accessTokenExpiresAt,
    })
    .from(accountTable)
    .where(
      and(
        eq(accountTable.userId, input.userId),
        inArray(accountTable.providerId, ['github', 'google']),
      ),
    )
    .orderBy(desc(accountTable.updatedAt));

  const nowMs = Date.now();
  for (const row of linkedRows) {
    const token = typeof row.accessToken === 'string' ? row.accessToken.trim() : '';
    if (!token) continue;
    if (row.accessTokenExpiresAt) {
      const expiresAtMs =
        row.accessTokenExpiresAt instanceof Date
          ? row.accessTokenExpiresAt.getTime()
          : Date.parse(String(row.accessTokenExpiresAt));
      if (Number.isFinite(expiresAtMs) && expiresAtMs <= nowMs) {
        continue;
      }
    }

    try {
      const outcome = await promoteSyntheticUserEmailFromProvider({
        db: input.db,
        loopsApiKey: input.loopsApiKey,
        userId: input.userId,
        providerId: row.providerId,
        accessToken: token,
      });
      if (outcome.status === 'promoted' || outcome.status === 'already_promoted') {
        return { promoted: true, email: outcome.email };
      }
    } catch {
      // Non-fatal auto-heal: keep the user signed in and fall back to LegacyEmailGate.
    }
  }

  return { promoted: false };
}

function resolveSafeLinkErrorRedirectUrl(
  baseURL: string,
  existingLocation: string | null | undefined,
  errorCode: SyntheticEmailPromotionErrorCode,
): string {
  const canonicalOrigin = new URL(baseURL).origin;
  if (existingLocation) {
    try {
      const parsed = new URL(existingLocation, canonicalOrigin);
      if (parsed.origin === canonicalOrigin) {
        parsed.searchParams.delete('linked');
        parsed.searchParams.set('link_error', errorCode);
        return parsed.toString();
      }
    } catch {
      // Fall back to canonical /account redirect below.
    }
  }
  const fallback = new URL('/account', canonicalOrigin);
  fallback.searchParams.set('link_error', errorCode);
  return fallback.toString();
}

function extractPromotionErrorCode(returned: unknown): SyntheticEmailPromotionErrorCode | null {
  if (!returned || typeof returned !== 'object') return null;
  const body = (returned as { body?: { code?: unknown } }).body;
  const code = body?.code;
  if (code === 'email_already_in_use' || code === 'verified_email_required') {
    return code;
  }
  return null;
}

function buildAuthInstance(config: RuntimeAuthConfig) {
  const db = config.databaseUrl ? createNeonHttpDb(config.databaseUrl) : null;
  const requestPromotionErrors = new WeakMap<object, SyntheticEmailPromotionErrorCode>();
  const requestPromotionAttempted = new WeakSet<object>();
  const socialProviders: {
    github?: { clientId: string; clientSecret: string };
    google?: { clientId: string; clientSecret: string };
    twitter?: { clientId: string; clientSecret: string };
  } = {};

  if (config.githubClientId && config.githubClientSecret) {
    socialProviders.github = {
      clientId: config.githubClientId,
      clientSecret: config.githubClientSecret,
    };
  }
  if (config.googleClientId && config.googleClientSecret) {
    socialProviders.google = {
      clientId: config.googleClientId,
      clientSecret: config.googleClientSecret,
    };
  }
  if (config.twitterClientId && config.twitterClientSecret) {
    socialProviders.twitter = {
      clientId: config.twitterClientId,
      clientSecret: config.twitterClientSecret,
    };
  }

  return betterAuth({
    appName: 'Wireseal',
    baseURL: config.baseURL,
    trustedOrigins: [...config.trustedOrigins],
    secret: config.secret,
    advanced: {
      ipAddress: {
        ipAddressHeaders: ['cf-connecting-ip', 'x-forwarded-for'],
      },
    },
    ...(db
      ? {
          database: drizzleAdapter(db, {
            provider: 'pg',
            schema,
          }),
        }
      : {}),
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ['github', 'google', 'twitter'],
        allowDifferentEmails: true,
        requireLocalEmailVerified: true,
        updateUserInfoOnLink: true,
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // 24 hours
      // Critical Neon cost optimization: validate sessions in-Worker for 5m without waking Neon Postgres
      cookieCache: {
        enabled: true,
        maxAge: 5 * 60,
        strategy: 'compact',
      },
    },
    hooks: {
      after: createAuthMiddleware(async (ctx) => {
        const provider = getOAuthCallbackProvider(ctx);
        if (provider !== 'google' && provider !== 'github') {
          return;
        }

        // Defense-in-depth: if an OAuth callback signed in a synthetic-email user without
        // firing account.create/update hooks, still attempt non-destructive promotion.
        const newSessionUser = ctx.context.newSession?.user;
        if (
          db &&
          newSessionUser?.id &&
          isSyntheticOAuthEmail(newSessionUser.email) &&
          !requestPromotionAttempted.has(ctx.context)
        ) {
          requestPromotionAttempted.add(ctx.context);
          await autoHealSyntheticUserEmailFromLinkedAccounts({
            db,
            loopsApiKey: config.loopsApiKey,
            userId: newSessionUser.id,
            currentEmail: newSessionUser.email,
          });
        }

        // Scrub any stale session_data cookie written by setSessionCookie (which holds the
        // pre-promotion synthetic email) AND expire the browser's 5-min cookie cache so the
        // very next getSession() read loads the freshly promoted verified email from Neon.
        expireCookie(ctx, ctx.context.authCookies.sessionData);

        const promotionError =
          extractPromotionErrorCode(ctx.context.returned) ??
          requestPromotionErrors.get(ctx.context) ??
          null;
        if (promotionError) {
          const existingLocation = ctx.context.responseHeaders?.get('location');
          const redirectUrl = resolveSafeLinkErrorRedirectUrl(
            config.baseURL,
            existingLocation,
            promotionError,
          );
          ctx.context.responseHeaders?.delete('content-type');
          ctx.context.responseHeaders?.set('location', redirectUrl);
          ctx.setHeader('location', redirectUrl);
          return new Response(null, {
            status: 302,
            headers: { Location: redirectUrl },
          });
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (newUser, ctx) => {
            const callbackProvider = getOAuthCallbackProvider(
              ctx as { readonly path?: unknown; readonly params?: Record<string, unknown> } | null,
            );
            if (callbackProvider === 'twitter' || isSyntheticOAuthEmail(newUser.email)) {
              throw new APIError('FORBIDDEN', {
                code: 'x_signup_disabled',
                message:
                  'Sign in with GitHub, Google, or Email to create a new account. X can be linked afterward inside /account.',
              });
            }
            if (isDisposableEmailDomain(newUser.email)) {
              throw new APIError('FORBIDDEN', {
                code: 'disposable_email_blocked',
                message:
                  'Disposable email addresses are not supported. Use a permanent email, GitHub, or Google account.',
              });
            }
            return { data: newUser };
          },
          after: async (user) => {
            await syncVerifiedUserToLoops(config.loopsApiKey, user);
          },
        },
        update: {
          after: async (user) => {
            await syncVerifiedUserToLoops(config.loopsApiKey, user);
          },
        },
      },
      account: {
        create: {
          after: async (createdAccount, ctx) => {
            if (!db) return;
            if (createdAccount.providerId !== 'google' && createdAccount.providerId !== 'github') {
              return;
            }
            if (ctx?.context) {
              requestPromotionAttempted.add(ctx.context);
            }
            const outcome = await promoteSyntheticUserEmailFromProvider({
              db,
              loopsApiKey: config.loopsApiKey,
              userId: createdAccount.userId,
              providerId: createdAccount.providerId,
              accessToken:
                typeof createdAccount.accessToken === 'string' ? createdAccount.accessToken : '',
              rollbackAccountId: createdAccount.id,
            });
            if (outcome.status === 'verified_email_required') {
              throw new APIError('BAD_REQUEST', {
                code: 'verified_email_required',
                message:
                  'This social account does not expose a verified permanent email. Use a verified Email magic link instead.',
              });
            }
            if (outcome.status === 'email_already_in_use') {
              throw new APIError('CONFLICT', {
                code: 'email_already_in_use',
                message:
                  'This email is already linked to another Wireseal account. Use a different email, or sign out and sign in to your existing account.',
              });
            }
          },
        },
        update: {
          after: async (updatedAccount, ctx) => {
            if (!db) return;
            let userId = typeof updatedAccount.userId === 'string' ? updatedAccount.userId : '';
            let providerId =
              typeof updatedAccount.providerId === 'string' ? updatedAccount.providerId : '';
            let accessToken =
              typeof updatedAccount.accessToken === 'string' ? updatedAccount.accessToken : '';

            if ((!userId || !providerId) && typeof updatedAccount.id === 'string' && updatedAccount.id) {
              const fallbackRows = await db
                .select({
                  userId: accountTable.userId,
                  providerId: accountTable.providerId,
                  accessToken: accountTable.accessToken,
                })
                .from(accountTable)
                .where(eq(accountTable.id, updatedAccount.id))
                .limit(1);
              const fallback = fallbackRows[0];
              if (fallback) {
                userId = userId || fallback.userId;
                providerId = providerId || fallback.providerId;
                accessToken = accessToken || (fallback.accessToken ?? '');
              }
            }

            if (!userId || (providerId !== 'google' && providerId !== 'github')) {
              return;
            }
            if (ctx?.context) {
              requestPromotionAttempted.add(ctx.context);
            }

            const outcome = await promoteSyntheticUserEmailFromProvider({
              db,
              loopsApiKey: config.loopsApiKey,
              userId,
              providerId,
              accessToken,
              // NEVER roll back or delete pre-existing linked GitHub/Google account rows.
            });
            if (
              (outcome.status === 'email_already_in_use' ||
                outcome.status === 'verified_email_required') &&
              ctx?.context
            ) {
              requestPromotionErrors.set(ctx.context, outcome.status);
            }
          },
        },
      },
    },
    ...(Object.keys(socialProviders).length > 0 ? { socialProviders } : {}),
    plugins: [
      magicLink({
        expiresIn: 60 * 10, // 10 minutes
        storeToken: 'hashed',
        sendMagicLink: async ({ email, url }) => {
          const controlsResult = await readAdminRuntimeControlsWithStatus();
          if (controlsResult.status === 'error' || controlsResult.status === 'invalid') {
            throw new APIError('SERVICE_UNAVAILABLE', {
              message:
                'Email sign-in is temporarily unavailable. Please sign in instantly with GitHub or Google.',
            });
          }
          const controls = controlsResult.controls;
          if (controls.magicLinkDisabled) {
            throw new APIError('SERVICE_UNAVAILABLE', {
              message:
                'Email sign-in is temporarily paused. Please sign in instantly with GitHub or Google.',
            });
          }
          if (isDisposableEmailDomain(email, controls.extraBlockedEmailDomains)) {
            throw new APIError('FORBIDDEN', {
              message:
                'Disposable email addresses are not supported. Please use a permanent email or sign in with GitHub or Google.',
            });
          }
          const emailConfig = {
            loopsApiKey: config.loopsApiKey,
            loopsTemplateId: config.loopsMagicLinkTemplateId,
            resendApiKey: config.resendApiKey,
            resendFromEmail: config.resendFromEmail,
          };
          if (!hasConfiguredEmailTransport(emailConfig)) {
            if (await isProdOrStagingRuntime()) {
              throw new APIError('SERVICE_UNAVAILABLE', {
                message:
                  'Email sign-in is temporarily unavailable. Please sign in with GitHub or Google.',
              });
            }
            throw new APIError('SERVICE_UNAVAILABLE', {
              message: 'Configure Loops or Resend to receive sign-in links in local development.',
            });
          }
          const delivery = await deliverTransactionalEmail(emailConfig, {
            to: email,
            subject: 'Sign in to Wireseal',
            dataVariables: {
              url,
              email,
              expiresMinutes: 10,
            },
            html: `
              <div style="font-family: ui-sans-serif, system-ui, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; color: #111;">
                <h2 style="font-size: 18px; font-weight: 600; margin-bottom: 12px;">Sign in to Wireseal</h2>
                <p style="font-size: 14px; line-height: 1.5; color: #444; margin-bottom: 20px;">
                  Click the link below to open your Wireseal API Keys console. Zero credit card, zero phone, zero KYC.
                </p>
                <a href="${url}" style="display: inline-block; background: #111; color: #fff; text-decoration: none; padding: 10px 18px; border-radius: 6px; font-size: 14px; font-weight: 500;">
                  Open Wireseal Console
                </a>
                <p style="font-size: 12px; color: #777; margin-top: 20px;">
                  This single-use link expires in 10 minutes.
                </p>
              </div>
            `,
          });

          if (!delivery.ok) {
            if (delivery.reason === 'quota_exceeded') {
              throw new APIError('TOO_MANY_REQUESTS', {
                message:
                  'Email sign-in is temporarily at daily capacity. Please sign in instantly with GitHub or Google instead.',
              });
            }
            throw new APIError('SERVICE_UNAVAILABLE', {
              message:
                'Could not deliver the sign-in email right now. Please sign in with GitHub or Google or retry shortly.',
            });
          }
        },
      }),
    ],
  });
}

export type WiresealAuth = ReturnType<typeof buildAuthInstance>;

/**
 * Lazily resolves and caches the Better Auth instance using runtime env bindings
 * (`process.env` -> Cloudflare Workers `getCloudflareContext().env`).
 * Cached per `(databaseUrl, secret, baseURL, oauth/email config)` key with bounded eviction.
 */
export async function getAuth(requestUrl?: URL): Promise<WiresealAuth> {
  const [
    databaseUrl,
    loopsApiKey,
    loopsMagicLinkTemplateId,
    resendApiKey,
    resendFromEmail,
    githubClientId,
    githubClientSecret,
    googleClientId,
    googleClientSecret,
    twitterClientId,
    twitterClientSecret,
    explicitAuthUrl,
    explicitAppUrl,
    isProdOrStaging,
    baseURL,
  ] = await Promise.all([
    readRuntimeEnvVar('DATABASE_URL'),
    readRuntimeEnvVar('LOOPS_API_KEY'),
    readRuntimeEnvVar('LOOPS_MAGIC_LINK_TEMPLATE_ID'),
    readRuntimeEnvVar('RESEND_API_KEY'),
    readRuntimeEnvVar('RESEND_FROM_EMAIL'),
    readRuntimeEnvVar('GITHUB_CLIENT_ID'),
    readRuntimeEnvVar('GITHUB_CLIENT_SECRET'),
    readRuntimeEnvVar('GOOGLE_CLIENT_ID'),
    readRuntimeEnvVar('GOOGLE_CLIENT_SECRET'),
    readRuntimeEnvVar('TWITTER_CLIENT_ID'),
    readRuntimeEnvVar('TWITTER_CLIENT_SECRET'),
    readRuntimeEnvVar('BETTER_AUTH_URL'),
    readRuntimeEnvVar('NEXT_PUBLIC_APP_URL'),
    isProdOrStagingRuntime(),
    resolveBaseUrl(requestUrl),
  ]);

  const secret = await resolveAuthSecret(databaseUrl);
  const resolvedFromEmail = resendFromEmail || 'Wireseal Auth <auth@wireseal.dev>';

  // Strictly build trustedOrigins from canonical configured origins only (never arbitrary requestUrl.origin)
  const trustedOriginSet = new Set<string>(['https://wireseal.dev']);
  for (const candidate of [explicitAuthUrl, explicitAppUrl, getPublicAppUrl()]) {
    const origin = parseOriginSafe(candidate);
    if (origin) trustedOriginSet.add(origin);
  }
  if (!isProdOrStaging) {
    try {
      const parsedBase = new URL(baseURL);
      if (
        (parsedBase.protocol === 'http:' || parsedBase.protocol === 'https:') &&
        isLocalLoopbackHostname(parsedBase.hostname)
      ) {
        trustedOriginSet.add(parsedBase.origin);
      }
    } catch {
      // Ignore malformed baseURL
    }
    if (
      requestUrl &&
      (requestUrl.protocol === 'http:' || requestUrl.protocol === 'https:') &&
      requestUrl.origin &&
      requestUrl.origin !== 'null' &&
      isLocalLoopbackHostname(requestUrl.hostname)
    ) {
      trustedOriginSet.add(requestUrl.origin);
    }
  }
  const trustedOrigins = Array.from(trustedOriginSet).sort();

  const cacheKey = [
    databaseUrl ?? '',
    secret,
    baseURL,
    trustedOrigins.join(','),
    githubClientId ?? '',
    githubClientSecret ?? '',
    googleClientId ?? '',
    googleClientSecret ?? '',
    twitterClientId ?? '',
    twitterClientSecret ?? '',
    loopsApiKey ?? '',
    loopsMagicLinkTemplateId ?? '',
    resendApiKey ?? '',
    resolvedFromEmail,
  ].join('\0');

  const cache = getAuthInstanceCache();
  const cached = cache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const instance = buildAuthInstance({
    databaseUrl,
    secret,
    baseURL,
    trustedOrigins,
    loopsApiKey,
    loopsMagicLinkTemplateId,
    resendApiKey,
    resendFromEmail: resolvedFromEmail,
    githubClientId,
    githubClientSecret,
    googleClientId,
    googleClientSecret,
    twitterClientId,
    twitterClientSecret,
  });

  // Resolve Better Auth's internal $context Promise before caching at module scope so no
  // unresolved Promise crosses Cloudflare Worker requests, and failed init stays uncached.
  await instance.$context;

  if (cache.size >= MAX_AUTH_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(cacheKey, instance);
  return instance;
}
