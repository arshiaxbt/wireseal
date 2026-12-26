// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { ObservatoryView, type ObservatorySnapshot } from '@/components/observatory-view';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { getGatewayServiceBinding } from '@/lib/runtime-env';
import {
  buildSeoMetadata,
  SEO_APP_URL,
  serializeJsonLd,
} from '@/lib/seo-guides-data';
import { getPublicApiBaseUrl } from '@/lib/utils';
import { getObservatoryIntegrityRoutes } from '@/lib/wireseal-data';

export const revalidate = 60;

const OBSERVATORY_TITLE = 'Free AI Observatory — Live Speed, TTFT & Reliability';
const OBSERVATORY_DESCRIPTION =
  'Compare model identity match rates and silent swaps from saved receipts alongside live 24-hour TTFT, throughput, success rates and 429s across zero-card AI providers.';

const BASE_OBSERVATORY_METADATA = buildSeoMetadata({
  title: OBSERVATORY_TITLE,
  description: OBSERVATORY_DESCRIPTION,
  canonicalPath: '/observatory',
  ogImageAlt: 'Wireseal Free AI Observatory — Live Speed, TTFT & 429 Reliability Leaderboard',
  keywords: [
    'free AI speed benchmark',
    'free LLM TTFT leaderboard',
    'zero-card AI provider reliability',
    'free AI API latency observatory',
    'Wireseal observatory',
  ],
});

export const metadata: Metadata = {
  ...BASE_OBSERVATORY_METADATA,
  openGraph: {
    ...BASE_OBSERVATORY_METADATA.openGraph,
    images: [
      {
        url: OG_IMAGE_URL,
        width: 1200,
        height: 630,
        alt: 'Wireseal Free AI Observatory — Live Speed, TTFT & 429 Reliability Leaderboard',
      },
    ],
  },
  twitter: {
    ...BASE_OBSERVATORY_METADATA.twitter,
    images: [OG_IMAGE_URL],
  },
};

const OBSERVATORY_JSON_LD = serializeJsonLd({
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'BreadcrumbList',
      '@id': `${SEO_APP_URL}/observatory#breadcrumb`,
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Wireseal', item: SEO_APP_URL },
        {
          '@type': 'ListItem',
          position: 2,
          name: 'Free AI Observatory',
          item: `${SEO_APP_URL}/observatory`,
        },
      ],
    },
    {
      '@type': 'WebPage',
      '@id': `${SEO_APP_URL}/observatory#webpage`,
      url: `${SEO_APP_URL}/observatory`,
      name: `${OBSERVATORY_TITLE} · Wireseal`,
      description: OBSERVATORY_DESCRIPTION,
      isPartOf: { '@id': `${SEO_APP_URL}/#website` },
      breadcrumb: { '@id': `${SEO_APP_URL}/observatory#breadcrumb` },
    },
    {
      '@type': 'Dataset',
      '@id': `${SEO_APP_URL}/observatory#dataset`,
      name: 'Wireseal 24h Free AI Provider Latency & Reliability Telemetry',
      description: OBSERVATORY_DESCRIPTION,
      url: `${SEO_APP_URL}/observatory`,
      creator: { '@type': 'Organization', name: 'Wireseal', url: SEO_APP_URL },
      license: 'https://www.gnu.org/licenses/agpl-3.0.en.html',
      distribution: [
        {
          '@type': 'DataDownload',
          encodingFormat: 'application/json',
          contentUrl: 'https://api.wireseal.dev/v1/observatory',
        },
      ],
    },
  ],
});

async function fetchInitialObservatory(): Promise<ObservatorySnapshot | null> {
  const apiBase = getPublicApiBaseUrl().replace(/\/+$/, '');
  const targetUrl = `${apiBase}/v1/observatory`;
  try {
    const gw = await getGatewayServiceBinding();
    const res = gw
      ? await gw.fetch(targetUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(4_500),
        })
      : await fetch(targetUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          next: { revalidate: 60 },
          signal: AbortSignal.timeout(4_500),
        });
    if (!res.ok) return null;
    return (await res.json()) as ObservatorySnapshot;
  } catch {
    return null;
  }
}

export default async function ObservatoryPage() {
  const [snapshot, integrity_routes] = await Promise.all([
    fetchInitialObservatory(),
    getObservatoryIntegrityRoutes().catch(() => []),
  ]);
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: OBSERVATORY_JSON_LD }}
      />
      <ObservatoryView initialData={snapshot && { ...snapshot, integrity_routes }} />
    </>
  );
}
