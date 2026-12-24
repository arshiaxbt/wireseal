// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { MAX_CREDENTIALS_PER_USER, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import {
  DEMO_SESSION_COOKIE_NAME,
  isLocalDemoAllowed,
  readRuntimeEnvVar,
} from '@/lib/credentials-store';
import { KeysConsole } from '@/components/keys-console';

export const dynamic = 'force-dynamic';

const KEYS_TITLE = 'API Keys & Encrypted BYOK Vault';
const KEYS_DESCRIPTION = `Issue a free wsl_live_ key via 1-Click OAuth (OpenRouter, Kilo Gateway, BazaarLink, OrcaRouter), manage ${MAX_CREDENTIALS_PER_USER} AES-256-GCM BYOK slots, and build failover combos across ${UPSTREAM_PROVIDER_IDS.length} truly $0.00 recurring zero-card providers.`;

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
    title: `${KEYS_TITLE} · Wireseal`,
    description: KEYS_DESCRIPTION,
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
                Cloudflare Workers AI, Kado), zero-signup pools (AI Horde, BlockRun), and up to{' '}
                {MAX_CREDENTIALS_PER_USER} AES-256-GCM encrypted BYOK slots at 0% markup forever.
              </p>
            </div>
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
      </div>
      <section
        aria-label="Self-serve key onboarding summary"
        className="mx-auto mt-10 max-w-5xl border-t border-border/70 px-4 py-6 text-xs text-muted-foreground sm:px-6"
      >
        <h2 className="text-xs font-semibold text-foreground">
          How Wireseal Keys &amp; Zero-Markup BYOK Work
        </h2>
        <p className="mt-1.5 max-w-[78ch] leading-relaxed">
          Sign in with GitHub, Email Magic Link, or 1-Click OpenRouter OAuth to issue scoped{' '}
          <code className="font-mono text-foreground">wsl_live_...</code> virtual keys (expiry
          1–365d, 1–120 RPM, model allowlists, and default <code className="font-mono">:zdr</code>,{' '}
          <code className="font-mono">:redact</code>, <code className="font-mono">:compact</code>,
          or <code className="font-mono">:cache</code> policies). Connect zero-signup remote cloud
          pools (AI Horde, BlockRun), 1-Click OAuth providers, or up to {MAX_CREDENTIALS_PER_USER}{' '}
          AES-256-GCM encrypted BYOK free-tier keys — or skip storage completely with stateless{' '}
          <code className="font-mono text-foreground">X-Provider-Key</code> headers.
        </p>
      </section>
    </>
  );
}
