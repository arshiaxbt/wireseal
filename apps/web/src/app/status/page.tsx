// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { StatusRegistry } from '@/components/status-registry';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const PROVIDER_COUNT = UPSTREAM_PROVIDER_IDS.length;

const STATUS_TITLE = 'Live Model Registry & Status';
const STATUS_DESCRIPTION = `Live status registry for ${TOTAL_MODELS} verified free AI models across ${PROVIDER_COUNT} zero-card providers: 24h uptime, p50 TTFT, quantization, ZDR & quota reset clocks.`;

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

export const metadata: Metadata = {
  title: STATUS_TITLE,
  description: STATUS_DESCRIPTION,
  alternates: {
    canonical: '/status',
  },
  openGraph: {
    type: 'website',
    url: '/status',
    siteName: 'Wireseal',
    title: `${STATUS_TITLE} · Wireseal`,
    description: STATUS_DESCRIPTION,
    images: [
      {
        url: OG_IMAGE_URL,
        width: 1200,
        height: 630,
        alt: 'Wireseal Live Model Registry & Status',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${STATUS_TITLE} · Wireseal`,
    description: STATUS_DESCRIPTION,
    images: [OG_IMAGE_URL],
  },
};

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
