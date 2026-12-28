// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ConnectGuide, ConnectSkeleton } from '@/components/connect-guide';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    {
      '@type': 'ListItem',
      position: 2,
      name: 'Connect Guide',
      item: 'https://wireseal.dev/connect',
    },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = buildLocalizedRouteMetadata('/connect', 'en');

export default function ConnectPage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }} />
      <ServerDirectoryProvider>
        <Suspense
          fallback={
            <ConnectSkeleton>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">
                Connect
              </h1>
            </ConnectSkeleton>
          }
        >
          <ConnectGuide />
        </Suspense>
      </ServerDirectoryProvider>
    </>
  );
}
