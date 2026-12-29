// SPDX-License-Identifier: AGPL-3.0-only
import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { magicLink } from 'better-auth/plugins/magic-link';
import { createNeonHttpDb, schema } from '@wireseal/db';
import { bytesToBase64Url, fetchBoundedText } from '@wireseal/shared';
import { readAdminRuntimeControlsWithStatus } from './admin-controls';
import {
  deliverTransactionalEmail,
  hasConfiguredEmailTransport,
} from './email-delivery';
import { isDisposableEmailDomain } from './email-guard';
import { getCloudflareExecutionContext, readRuntimeEnvVar } from './runtime-env';
import { getPublicAppUrl } from './utils';

const LOOPS_CONTACTS_UPDATE_ENDPOINT = 'https://app.loops.so/api/v1/contacts/update';
const LOOPS_CONTACT_SYNC_TIMEOUT_MS = 4_000;

async function syncVerifiedUserToLoops(
  loopsApiKey: string | undefined,
  user: { readonly email?: string | null; readonly emailVerified?: boolean | null; readonly name?: string | null },
): Promise<void> {
  const apiKey = loopsApiKey?.trim();
  const email = user.email?.trim().toLowerCase();
  if (!apiKey || !email || !user.emailVerified) return;
  if (isSyntheticOAuthEmail(email) || isDisposableEmailDomain(email)) return;

  const task = (async () => {
    try {
      const payload: Record<string, unknown> = {
        email,
        userGroup: 'developers',
        source: 'wireseal_signup',
        // Omit subscribed so profile updates respect an existing opt-out.
      };
      if (user.name?.trim()) {
        payload.firstName = user.name.trim().split(/\s+/)[0]?.slice(0, 80);
      }
      await fetchBoundedText(fetch, LOOPS_CONTACTS_UPDATE_ENDPOINT, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }, { timeoutMs: LOOPS_CONTACT_SYNC_TIMEOUT_MS, maxBytes: 0 });
    } catch {
      // Never block or fail auth on optional CRM/audience sync.
    }
  })();

  const execCtx = await getCloudflareExecutionContext().catch(() => null);
  try {
    execCtx?.waitUntil(task);
  } catch {
    // The request may already have ended. The task handles its own errors.
  }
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
    databaseHooks: {
      user: {
        create: {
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
                'Email sign-in is temporarily unavailable. Please sign in instantly with GitHub, Google, or X.',
            });
          }
          const controls = controlsResult.controls;
          if (controls.magicLinkDisabled) {
            throw new APIError('SERVICE_UNAVAILABLE', {
              message:
                'Email sign-in is temporarily paused. Please sign in instantly with GitHub, Google, or X.',
            });
          }
          if (isDisposableEmailDomain(email, controls.extraBlockedEmailDomains)) {
            throw new APIError('FORBIDDEN', {
              message:
                'Disposable email addresses are not supported. Please use a permanent email or sign in with GitHub, Google, or X.',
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
                  'Email sign-in is temporarily unavailable. Please sign in with GitHub, Google, or X.',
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
                  'Email sign-in is temporarily at daily capacity. Please sign in instantly with GitHub, Google, or X instead.',
              });
            }
            throw new APIError('SERVICE_UNAVAILABLE', {
              message:
                'Could not deliver the sign-in email right now. Please sign in with GitHub, Google, or X or retry shortly.',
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
