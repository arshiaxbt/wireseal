// SPDX-License-Identifier: AGPL-3.0-only
import { VerifySkeleton } from '@/components/workspace-skeletons';
import { getServerMessages } from '@/lib/i18n/server';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { DirectoryProvider } from '@/components/directory-provider';
import { VerifyLedger } from '@/components/verify-ledger';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    {
      '@type': 'ListItem',
      position: 2,
      name: 'Authenticity & Receipt Verifier',
      item: 'https://wireseal.dev/verify',
    },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = buildLocalizedRouteMetadata('/verify', 'en');

export default function VerifyPage() {
  const t = getServerMessages('en');
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }} />
      <Suspense fallback={<VerifySkeleton copy={t.verify} loading={t.common.loading} locale="en" />}>
        <DirectoryProvider>
          <VerifyLedger />
        </DirectoryProvider>
      </Suspense>
    </>
  );
}
