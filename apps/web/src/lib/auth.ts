// SPDX-License-Identifier: AGPL-3.0-only
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { magicLink } from 'better-auth/plugins/magic-link';
import { account as accountTable, createNeonHttpDb, schema, user as userTable } from '@wireseal/db';
import { bytesToBase64Url, fetchBoundedText } from '@wireseal/shared';
import { eq, sql } from 'drizzle-orm';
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

function buildAuthInstance(config: RuntimeAuthConfig) {
  const db = config.databaseUrl ? createNeonHttpDb(config.databaseUrl) : null;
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
        // Clear Better Auth's 5-min sessionData cookie cache after OAuth link callbacks so
        // promoted verified emails appear immediately on the next getSession() read.
        if (ctx.path === '/callback/google' || ctx.path === '/callback/github') {
          const dataCookie = ctx.context.authCookies.sessionData;
          ctx.setCookie(dataCookie.name, '', {
            ...dataCookie.attributes,
            maxAge: 0,
          });
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (newUser, ctx) => {
            const path = typeof ctx?.path === 'string' ? ctx.path : '';
            if (path === '/callback/twitter' || isSyntheticOAuthEmail(newUser.email)) {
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
          after: async (createdAccount) => {
            if (!db) return;
            if (createdAccount.providerId !== 'google' && createdAccount.providerId !== 'github') {
              return;
            }
            const existingRows = await db
              .select({
                id: userTable.id,
                email: userTable.email,
                name: userTable.name,
              })
              .from(userTable)
              .where(eq(userTable.id, createdAccount.userId))
              .limit(1);
            const existingUser = existingRows[0];
            if (!existingUser || !isSyntheticOAuthEmail(existingUser.email)) {
              return;
            }
            const accessToken =
              typeof createdAccount.accessToken === 'string' ? createdAccount.accessToken : '';
            const verifiedEmail = await fetchVerifiedProviderEmail(
              createdAccount.providerId,
              accessToken,
            );
            if (
              !verifiedEmail ||
              isSyntheticOAuthEmail(verifiedEmail) ||
              isDisposableEmailDomain(verifiedEmail)
            ) {
              await db
                .delete(accountTable)
                .where(eq(accountTable.id, createdAccount.id))
                .catch(() => undefined);
              throw new APIError('BAD_REQUEST', {
                code: 'verified_email_required',
                message:
                  'This social account does not expose a verified permanent email. Use a verified Email magic link instead.',
              });
            }

            let promoted = false;
            try {
              const res = await db.execute<{ promoted: boolean }>(sql`
                WITH taken AS (
                  SELECT 1 FROM ${userTable}
                  WHERE email = ${verifiedEmail} AND id <> ${existingUser.id}
                ), updated AS (
                  UPDATE ${userTable}
                  SET email = ${verifiedEmail}, email_verified = true, updated_at = statement_timestamp()
                  WHERE id = ${existingUser.id}
                    AND email = ${existingUser.email}
                    AND NOT EXISTS (SELECT 1 FROM taken)
                  RETURNING id
                )
                SELECT EXISTS (SELECT 1 FROM updated) AS promoted
              `);
              const row = (
                Array.isArray(res) ? res[0] : (res as { rows?: Array<{ promoted?: boolean }> }).rows?.[0]
              ) as { promoted?: boolean } | undefined;
              promoted = Boolean(row?.promoted);
            } catch (err) {
              if ((err as { code?: string })?.code === '23505') {
                promoted = false;
              } else {
                throw err;
              }
            }

            if (!promoted) {
              // Roll back the newly linked OAuth row so the account never stays half-linked on collision.
              await db
                .delete(accountTable)
                .where(eq(accountTable.id, createdAccount.id))
                .catch(() => undefined);
              throw new APIError('CONFLICT', {
                code: 'email_already_in_use',
                message:
                  'This email is already linked to another Wireseal account. Use a different email, or sign out and sign in to your existing account.',
              });
            }

            await syncVerifiedUserToLoops(config.loopsApiKey, {
              email: verifiedEmail,
              emailVerified: true,
              name: existingUser.name,
            });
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
