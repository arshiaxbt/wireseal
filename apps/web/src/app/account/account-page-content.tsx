// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import { cookies, headers } from 'next/headers';
import { AccountConsole } from '@/components/account-console';
import { ConsoleSkeleton, WorkspaceHeaderStrip } from '@/components/workspace-header-strip';
import { getSocialAuthAvailability } from '@/lib/auth';
import {
  DEMO_SESSION_COOKIE_NAME,
  isLocalDemoAllowed,
  readRuntimeEnvVar,
} from '@/lib/credentials-store';
import { getAccountCopy } from '@/lib/i18n/account-copy';
import type { Locale } from '@/lib/i18n/types';
import { proseLayout } from '@/lib/page-layout';

export async function AccountPageContent({ locale = 'en' }: { readonly locale?: Locale }) {
  const [
    socialAuth,
    loopsApiKey,
    loopsMagicLinkTemplateId,
    resendApiKey,
    cookieStore,
    reqHeaders,
  ] = await Promise.all([
    getSocialAuthAvailability(),
    readRuntimeEnvVar('LOOPS_API_KEY'),
    readRuntimeEnvVar('LOOPS_MAGIC_LINK_TEMPLATE_ID'),
    readRuntimeEnvVar('RESEND_API_KEY'),
    cookies(),
    headers(),
  ]);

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

  const copy = getAccountCopy(locale);

  return (
    <Suspense
      fallback={
        <div className={proseLayout}>
          <WorkspaceHeaderStrip title={copy.pageTitle} seed={3.8} />
          <ConsoleSkeleton />
        </div>
      }
    >
      <AccountConsole
        isGithubOAuthConfigured={socialAuth.github}
        isGoogleOAuthConfigured={socialAuth.google}
        isTwitterOAuthConfigured={socialAuth.twitter}
        isMagicLinkEmailConfigured={isMagicLinkEmailConfigured}
        localDemoAllowed={localDemoAllowed}
        initialDemoSignedIn={initialDemoSignedIn}
        hasInitialSessionCookie={hasInitialSessionCookie}
      />
    </Suspense>
  );
}
