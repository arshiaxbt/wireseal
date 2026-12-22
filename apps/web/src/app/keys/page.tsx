// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import {
  DEMO_SESSION_COOKIE_NAME,
  isLocalDemoAllowed,
  readRuntimeEnvVar,
} from '@/lib/credentials-store';
import { KeysConsole } from '@/components/keys-console';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'API Keys & Encrypted BYOK Vault',
  description: `Get a live wsl_live_ API key in 1 click via Pollinations or OpenRouter OAuth 2.1 PKCE (zero card), manage up to 54 AES-256-GCM BYOK slots with rotation, and build custom failover combos across ${UPSTREAM_PROVIDER_IDS.length} zero-card free providers.`,
  alternates: {
    canonical: '/keys',
  },
  openGraph: {
    type: 'website',
    url: '/keys',
    siteName: 'Wireseal',
    title: 'API Keys & Encrypted BYOK Vault · Wireseal',
    description: `Issue a free wsl_live_ key via 1-click OAuth PKCE or connect up to 54 zero-card BYOK slots across ${UPSTREAM_PROVIDER_IDS.length} providers with 0% markup forever.`,
    images: [
      {
        url: '/og-image.png',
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
    title: 'API Keys & Encrypted BYOK Vault · Wireseal',
    description: `Issue a free wsl_live_ key via 1-click OAuth PKCE or connect up to 54 zero-card BYOK slots across ${UPSTREAM_PROVIDER_IDS.length} providers with 0% markup forever.`,
    images: ['/og-image.png'],
  },
};

export default async function KeysPage() {
  const [databaseUrl, githubClientId, githubClientSecret, resendApiKey, cookieStore, reqHeaders] =
    await Promise.all([
      readRuntimeEnvVar('DATABASE_URL'),
      readRuntimeEnvVar('GITHUB_CLIENT_ID'),
      readRuntimeEnvVar('GITHUB_CLIENT_SECRET'),
      readRuntimeEnvVar('RESEND_API_KEY'),
      cookies(),
      headers(),
    ]);

  const isDatabaseConfigured = Boolean(databaseUrl);
  const isGithubOAuthConfigured = Boolean(githubClientId && githubClientSecret);
  const isMagicLinkEmailConfigured = Boolean(resendApiKey);
  const localDemoAllowed = await isLocalDemoAllowed(reqHeaders);
  const initialDemoSignedIn =
    localDemoAllowed && cookieStore.get(DEMO_SESSION_COOKIE_NAME)?.value === '1';

  return (
    <Suspense
      fallback={
        <div className="py-12 text-xs text-muted-foreground">Loading API Keys Console...</div>
      }
    >
      <KeysConsole
        isDatabaseConfigured={isDatabaseConfigured}
        isGithubOAuthConfigured={isGithubOAuthConfigured}
        isMagicLinkEmailConfigured={isMagicLinkEmailConfigured}
        localDemoAllowed={localDemoAllowed}
        initialDemoSignedIn={initialDemoSignedIn}
      />
    </Suspense>
  );
}
