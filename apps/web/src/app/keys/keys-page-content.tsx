// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import { cookies, headers } from 'next/headers';
import { getServerMessages } from '@/lib/i18n/server';
import { loadKeysUiStrings } from '@/components/keys-console-locales/server';
import { WorkspaceHeaderStrip, ConsoleSkeleton } from '@/components/workspace-header-strip';
import { workspaceLayout } from '@/lib/page-layout';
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
    ui,
  ] = await Promise.all([
    readRuntimeEnvVar('DATABASE_URL'),
    getSocialAuthAvailability(),
    readRuntimeEnvVar('LOOPS_API_KEY'),
    readRuntimeEnvVar('LOOPS_MAGIC_LINK_TEMPLATE_ID'),
    readRuntimeEnvVar('RESEND_API_KEY'),
    cookies(),
    headers(),
    loadKeysUiStrings(locale),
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
  const consoleContent = (
    <DirectoryProvider>
      <KeysConsole
        ui={ui}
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
  );

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: breadcrumbJsonLd }} />
      <div data-clarity-mask="true">
        {/* The signed-out view is ready on the server and needs no interim console. */}
        {hasInitialSessionCookie || initialDemoSignedIn ? (
          <Suspense
            fallback={
              <div className={workspaceLayout}>
                <WorkspaceHeaderStrip title={getServerMessages(locale).keys.title} seed={2.4} />
                <ConsoleSkeleton />
              </div>
            }
          >
            {consoleContent}
          </Suspense>
        ) : (
          consoleContent
        )}
      </div>
    </>
  );
}
