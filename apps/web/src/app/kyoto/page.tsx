// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { KyotoLab } from '@/components/kyoto-lab';
import { buildSeoMetadata, serializeJsonLd } from '@/lib/seo-guides-data';

const KYOTO_DESCRIPTION =
  'Replay parallel SSE tool calls one UTF-8 byte at a time. Download the Apache-2.0 fixture and test your decoder offline.';

export const metadata: Metadata = buildSeoMetadata({
  title: 'The Kyoto Test',
  description: KYOTO_DESCRIPTION,
  canonicalPath: '/kyoto',
  ogImageAlt: 'The Kyoto Test — Interactive UTF-8 & SSE tool-call decoder replay by Wireseal',
  keywords: [
    'The Kyoto Test',
    'SSE decoder test',
    'UTF-8 streaming tool calls',
    'Server-Sent Events fixture',
    'AI streaming parser',
    'Wireseal',
  ],
});

const KYOTO_BREADCRUMB_JSON_LD = serializeJsonLd({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    { '@type': 'ListItem', position: 2, name: 'The Kyoto Test', item: 'https://wireseal.dev/kyoto' },
  ],
});

export default function KyotoPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: KYOTO_BREADCRUMB_JSON_LD }}
      />
      <KyotoLab />
    </>
  );
}
