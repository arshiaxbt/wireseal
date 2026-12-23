// SPDX-License-Identifier: AGPL-3.0-only
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { magicLink } from 'better-auth/plugins/magic-link';
import { createNeonHttpDb, schema } from '@wireseal/db';
import { Resend } from 'resend';
import { bytesToBase64Url } from '@wireseal/shared';
import { readRuntimeEnvVar } from './runtime-env';
import { getPublicAppUrl } from './utils';

interface RuntimeAuthConfig {
  readonly databaseUrl: string | undefined;
  readonly secret: string;
  readonly baseURL: string;
  readonly resendApiKey: string | undefined;
  readonly resendFromEmail: string;
  readonly githubClientId: string | undefined;
  readonly githubClientSecret: string | undefined;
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

async function resolveAuthSecret(databaseUrl: string | undefined): Promise<string> {
  const configured = await readRuntimeEnvVar('BETTER_AUTH_SECRET');
  if (configured && configured.length >= 32) {
    return configured;
  }

  const [runtimeEnv, vercelEnv] = await Promise.all([
    readRuntimeEnvVar('ENVIRONMENT'),
    readRuntimeEnvVar('VERCEL_ENV'),
  ]);
  const normalizedRuntimeEnv = runtimeEnv?.toLowerCase();
  const normalizedVercelEnv = vercelEnv?.toLowerCase();
  const isProdOrStaging =
    normalizedRuntimeEnv === 'production' ||
    normalizedRuntimeEnv === 'staging' ||
    normalizedVercelEnv === 'production' ||
    normalizedVercelEnv === 'preview' ||
    process.env.NODE_ENV === 'production';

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
 * Resolves the Better Auth `baseURL` at runtime:
 * 1. Explicit `BETTER_AUTH_URL` env/Worker binding
 * 2. Request origin (`requestUrl.origin`) so `http://localhost:3196` uses HTTP cookies cleanly
 * 3. `NEXT_PUBLIC_APP_URL` env/Worker binding
 * 4. Local dev fallback (`http://localhost:3000`) or canonical `getPublicAppUrl()`
 */
export async function resolveBaseUrl(requestUrl?: URL): Promise<string> {
  const explicitAuthUrl = await readRuntimeEnvVar('BETTER_AUTH_URL');
  if (explicitAuthUrl && explicitAuthUrl.length > 0) {
    return explicitAuthUrl.replace(/\/+$/, '');
  }

  if (
    requestUrl &&
    (requestUrl.protocol === 'http:' || requestUrl.protocol === 'https:') &&
    requestUrl.origin &&
    requestUrl.origin !== 'null'
  ) {
    return requestUrl.origin.replace(/\/+$/, '');
  }

  const explicitAppUrl = await readRuntimeEnvVar('NEXT_PUBLIC_APP_URL');
  if (explicitAppUrl && explicitAppUrl.length > 0) {
    return explicitAppUrl.replace(/\/+$/, '');
  }

  if (process.env.NODE_ENV !== 'production') {
    return 'http://localhost:3000';
  }
  return getPublicAppUrl();
}

/**
 * Returns `true` when an email is empty or belongs to a synthetic OAuth placeholder domain
 * (`@oauth.wireseal.dev` or `@oauth.wireseal.invalid`) created by 1-Click OAuth sign-in.
 */
export function isSyntheticOAuthEmail(email: string | null | undefined): boolean {
  if (!email) return true;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return true;
  return (
    normalized.endsWith('@oauth.wireseal.dev') ||
    normalized.endsWith('@oauth.wireseal.invalid')
  );
}

function buildAuthInstance(config: RuntimeAuthConfig) {
  const db = config.databaseUrl ? createNeonHttpDb(config.databaseUrl) : null;
  const trustedOrigins = new Set<string>(['https://wireseal.dev']);
  try {
    trustedOrigins.add(new URL(config.baseURL).origin);
  } catch {
    // Ignore malformed baseURL fallback
  }

  return betterAuth({
    appName: 'Wireseal',
    baseURL: config.baseURL,
    trustedOrigins: Array.from(trustedOrigins),
    secret: config.secret,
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
        trustedProviders: ['github'],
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
    ...(config.githubClientId && config.githubClientSecret
      ? {
          socialProviders: {
            github: {
              clientId: config.githubClientId,
              clientSecret: config.githubClientSecret,
            },
          },
        }
      : {}),
    plugins: [
      magicLink({
        expiresIn: 60 * 10, // 10 minutes
        sendMagicLink: async ({ email, url }) => {
          if (!config.resendApiKey) {
            console.info(`[Wireseal Magic Link — Dev Preview] ${email} -> ${url}`);
            return;
          }
          const resend = new Resend(config.resendApiKey);
          await resend.emails.send({
            from: config.resendFromEmail,
            to: email,
            subject: 'Sign in to Wireseal',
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
  const [databaseUrl, resendApiKey, resendFromEmail, githubClientId, githubClientSecret, baseURL] =
    await Promise.all([
      readRuntimeEnvVar('DATABASE_URL'),
      readRuntimeEnvVar('RESEND_API_KEY'),
      readRuntimeEnvVar('RESEND_FROM_EMAIL'),
      readRuntimeEnvVar('GITHUB_CLIENT_ID'),
      readRuntimeEnvVar('GITHUB_CLIENT_SECRET'),
      resolveBaseUrl(requestUrl),
    ]);

  const secret = await resolveAuthSecret(databaseUrl);
  const resolvedFromEmail = resendFromEmail || 'Wireseal Auth <auth@wireseal.dev>';

  const cacheKey = [
    databaseUrl ?? '',
    secret,
    baseURL,
    githubClientId ?? '',
    githubClientSecret ?? '',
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
    resendApiKey,
    resendFromEmail: resolvedFromEmail,
    githubClientId,
    githubClientSecret,
  });

  if (cache.size >= MAX_AUTH_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(cacheKey, instance);
  return instance;
}
