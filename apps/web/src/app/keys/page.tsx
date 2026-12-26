// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { MAX_CREDENTIALS_PER_USER } from '@wireseal/shared/models';
import { getSocialAuthAvailability } from '@/lib/auth';
import {
  DEMO_SESSION_COOKIE_NAME,
  isLocalDemoAllowed,
  readRuntimeEnvVar,
} from '@/lib/credentials-store';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { KeysConsole } from '@/components/keys-console';
import { DirectoryProvider } from '@/components/directory-provider';

export const dynamic = 'force-dynamic';

const KEYS_TITLE = 'API Keys & Encrypted BYOK Vault';
const KEYS_DESCRIPTION =
  'Mint free scoped wsl_live_ keys with 1-Click OAuth, encrypted AES-256-GCM BYOK vault, failover combos, and 0% markup across zero-card AI providers.';

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    {
      '@type': 'ListItem',
      position: 2,
      name: 'API Keys & BYOK Vault',
      item: 'https://wireseal.dev/keys',
    },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: KEYS_TITLE,
  description: KEYS_DESCRIPTION,
  alternates: {
    canonical: '/keys',
  },
  openGraph: {
    type: 'website',
    url: '/keys',
    siteName: 'Wireseal',
    title: `${KEYS_TITLE} · Wireseal`,
    description: KEYS_DESCRIPTION,
    images: [
      {
        url: OG_IMAGE_URL,
        width: 1200,
        height: 630,
        alt: 'Wireseal API Keys & Encrypted BYOK Vault',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${KEYS_TITLE} · Wireseal`,
    description: KEYS_DESCRIPTION,
    images: [OG_IMAGE_URL],
  },
};

export default async function KeysPage() {
  const [databaseUrl, socialAuth, resendApiKey, cookieStore, reqHeaders] =
    await Promise.all([
      readRuntimeEnvVar('DATABASE_URL'),
      getSocialAuthAvailability(),
      readRuntimeEnvVar('RESEND_API_KEY'),
      cookies(),
      headers(),
    ]);

  const isDatabaseConfigured = Boolean(databaseUrl);
  const isGithubOAuthConfigured = socialAuth.github;
  const isGoogleOAuthConfigured = socialAuth.google;
  const isTwitterOAuthConfigured = socialAuth.twitter;
  const isMagicLinkEmailConfigured = Boolean(resendApiKey);
  const localDemoAllowed = await isLocalDemoAllowed(reqHeaders);
  const initialDemoSignedIn =
    localDemoAllowed && cookieStore.get(DEMO_SESSION_COOKIE_NAME)?.value === '1';
  const hasInitialSessionCookie = Boolean(
    cookieStore.get('better-auth.session_token')?.value ||
      cookieStore.get('__Secure-better-auth.session_token')?.value,
  );

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />
      <div data-clarity-mask="true">
        <Suspense
          fallback={
            <div className="mx-auto max-w-4xl space-y-3 p-6 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">Wireseal API Keys &amp; BYOK Vault</p>
              <p>
                Mint free scoped <code className="font-mono">wsl_live_...</code> keys with custom
                expiry, 1–120 RPM limits, 1-Click OAuth (OpenRouter, Kilo, BazaarLink, OrcaRouter,
                Cloudflare Workers AI, Kado), zero-signup pools (AI Horde, BlockRun, Kilo Gateway), and up to{' '}
                {MAX_CREDENTIALS_PER_USER} AES-256-GCM encrypted BYOK slots with 0% BYOK markup (as
                of Dec 2026; advance notice provided before any policy change).
              </p>
            </div>
          }
        >
          <DirectoryProvider>
            <KeysConsole
              isDatabaseConfigured={isDatabaseConfigured}
              isGithubOAuthConfigured={isGithubOAuthConfigured}
              isGoogleOAuthConfigured={isGoogleOAuthConfigured}
              isTwitterOAuthConfigured={isTwitterOAuthConfigured}
              isMagicLinkEmailConfigured={isMagicLinkEmailConfigured}
              localDemoAllowed={localDemoAllowed}
              initialDemoSignedIn={initialDemoSignedIn}
              hasInitialSessionCookie={hasInitialSessionCookie}
            />
          </DirectoryProvider>
        </Suspense>
      </div>
    </>
  );
}
