import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { magicLink } from 'better-auth/plugins/magic-link';
import { apiKey } from '@better-auth/api-key';
import { createNeonHttpDb, schema } from '@wireseal/db';
import { Resend } from 'resend';
import { bytesToBase64Url } from '@wireseal/shared';
import { getPublicAppUrl } from './utils';

const databaseUrl = process.env.DATABASE_URL?.trim();
const resendApiKey = process.env.RESEND_API_KEY?.trim();
const githubClientId = process.env.GITHUB_CLIENT_ID?.trim();
const githubClientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();

function resolveAuthSecret(): string {
  const configured = process.env.BETTER_AUTH_SECRET?.trim();
  if (configured && configured.length >= 32) {
    return configured;
  }
  if (databaseUrl && process.env.NODE_ENV === 'production') {
    throw new Error('BETTER_AUTH_SECRET (>=32 chars) must be set when DATABASE_URL is configured in production.');
  }
  const randomBytes = new Uint8Array(new ArrayBuffer(32));
  globalThis.crypto.getRandomValues(randomBytes);
  return bytesToBase64Url(randomBytes);
}

const authSecret = resolveAuthSecret();

export const isDatabaseConfigured = Boolean(databaseUrl);
export const isGithubOAuthConfigured = Boolean(githubClientId && githubClientSecret);
export const isMagicLinkEmailConfigured = Boolean(resendApiKey);

function buildAuthInstance() {
  const db = databaseUrl ? createNeonHttpDb(databaseUrl) : null;

  return betterAuth({
    appName: 'Wireseal',
    baseURL: process.env.BETTER_AUTH_URL?.trim() || getPublicAppUrl(),
    secret: authSecret,
    ...(db
      ? {
          database: drizzleAdapter(db, {
            provider: 'pg',
            schema,
          }),
        }
      : {}),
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
    ...(githubClientId && githubClientSecret
      ? {
          socialProviders: {
            github: {
              clientId: githubClientId,
              clientSecret: githubClientSecret,
            },
          },
        }
      : {}),
    plugins: [
      magicLink({
        expiresIn: 60 * 10, // 10 minutes
        sendMagicLink: async ({ email, url }) => {
          if (!resendApiKey) {
            console.info(`[Wireseal Magic Link — Dev Preview] ${email} -> ${url}`);
            return;
          }
          const resend = new Resend(resendApiKey);
          await resend.emails.send({
            from: process.env.RESEND_FROM_EMAIL?.trim() || 'Wireseal Auth <auth@wireseal.dev>',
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
      apiKey({
        defaultPrefix: 'wsl_live_',
        enableSessionForAPIKeys: false,
        rateLimit: {
          enabled: true,
          timeWindow: 60_000,
          maxRequests: 60,
        },
      }),
    ],
  });
}

export const auth = buildAuthInstance();
export type WiresealAuth = typeof auth;
