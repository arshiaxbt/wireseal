// SPDX-License-Identifier: AGPL-3.0-only
import { loadObservatorySnapshot } from '@/lib/observatory-server';
import { ObservatoryView } from '@/components/observatory-view';
import { SEO_APP_URL, serializeJsonLd } from '@/lib/seo-guides-data';
import { localizePath } from '@/lib/i18n/routing';
import { getServerPagesCopy } from '@/lib/i18n/pages';
import type { Locale } from '@/lib/i18n/types';

export async function ObservatoryPageContent({ locale = 'en' }: { readonly locale?: Locale }) {
  const { snapshot, offlineDemo } = await loadObservatorySnapshot({ timeoutMs: 4_500, revalidate: 60 });
  const meta = getServerPagesCopy(locale).meta['/observatory'];
  const homePath = localizePath('/', locale);
  const obsPath = localizePath('/observatory', locale);
  const homeUrl = homePath === '/' ? SEO_APP_URL : `${SEO_APP_URL}${homePath}`;
  const obsUrl = `${SEO_APP_URL}${obsPath}`;

  const jsonLd = serializeJsonLd({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        '@id': `${obsUrl}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Wireseal', item: homeUrl },
          { '@type': 'ListItem', position: 2, name: meta.title, item: obsUrl },
        ],
      },
      {
        '@type': 'WebPage',
        '@id': `${obsUrl}#webpage`,
        url: obsUrl,
        inLanguage: locale,
        name: `${meta.title} · Wireseal`,
        description: meta.description,
        isPartOf: { '@id': `${SEO_APP_URL}/#website` },
        breadcrumb: { '@id': `${obsUrl}#breadcrumb` },
      },
      {
        '@type': 'Dataset',
        '@id': `${obsUrl}#dataset`,
        name: 'Wireseal 24h Free AI Provider Latency & Reliability Telemetry',
        description: meta.description,
        url: obsUrl,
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

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <ObservatoryView initialData={snapshot} offlineDemo={offlineDemo} />
    </>
  );
}
