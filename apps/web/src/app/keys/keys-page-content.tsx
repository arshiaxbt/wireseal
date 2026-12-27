// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import { cookies, headers } from 'next/headers';
import { MAX_CREDENTIALS_PER_USER } from '@wireseal/shared/models';
import { getSocialAuthAvailability } from '@/lib/auth';
import {
  DEMO_SESSION_COOKIE_NAME,
  isLocalDemoAllowed,
  readRuntimeEnvVar,
} from '@/lib/credentials-store';
import { KeysConsole } from '@/components/keys-console';
import { DirectoryProvider } from '@/components/directory-provider';
import { localizePath } from '@/lib/i18n/routing';
import type { Locale } from '@/lib/i18n/types';

function buildKeysBreadcrumbJsonLd(locale: Locale): string {
  const homePath = localizePath('/', locale);
  const keysPath = localizePath('/keys', locale);
  const homeUrl = homePath === '/' ? 'https://wireseal.dev/' : `https://wireseal.dev${homePath}`;
  const keysUrl = `https://wireseal.dev${keysPath}`;

  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: homeUrl },
      {
        '@type': 'ListItem',
        position: 2,
        name: 'API Keys & BYOK Vault',
        item: keysUrl,
      },
    ],
  }).replace(/</g, '\\u003c');
}

export async function KeysPageContent({ locale = 'en' }: { readonly locale?: Locale }) {
  const [
    databaseUrl,
    socialAuth,
    loopsApiKey,
    loopsMagicLinkTemplateId,
    resendApiKey,
    cookieStore,
    reqHeaders,
  ] = await Promise.all([
    readRuntimeEnvVar('DATABASE_URL'),
    getSocialAuthAvailability(),
    readRuntimeEnvVar('LOOPS_API_KEY'),
    readRuntimeEnvVar('LOOPS_MAGIC_LINK_TEMPLATE_ID'),
    readRuntimeEnvVar('RESEND_API_KEY'),
    cookies(),
    headers(),
  ]);

  const isDatabaseConfigured = Boolean(databaseUrl);
  const isGithubOAuthConfigured = socialAuth.github;
  const isGoogleOAuthConfigured = socialAuth.google;
  const isTwitterOAuthConfigured = socialAuth.twitter;
  const isMagicLinkEmailConfigured = Boolean(
    (loopsApiKey && loopsMagicLinkTemplateId) || resendApiKey,
  );
  const localDemoAllowed = await isLocalDemoAllowed(reqHeaders);
  const initialDemoSignedIn =
    localDemoAllowed && cookieStore.get(DEMO_SESSION_COOKIE_NAME)?.value === '1';
  const hasInitialSessionCookie = Boolean(
    cookieStore.get('better-auth.session_token')?.value ||
      cookieStore.get('__Secure-better-auth.session_token')?.value,
  );
  const breadcrumbJsonLd = buildKeysBreadcrumbJsonLd(locale);

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: breadcrumbJsonLd }}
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
