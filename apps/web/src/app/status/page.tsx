// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { StatusRegistry } from '@/components/status-registry';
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
      name: 'Live Model Registry & Status',
      item: 'https://wireseal.dev/status',
    },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = buildLocalizedRouteMetadata('/status', 'en');

export default function StatusPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />
      <ServerDirectoryProvider>
        <StatusRegistry />
      </ServerDirectoryProvider>
    </>
  );
}
