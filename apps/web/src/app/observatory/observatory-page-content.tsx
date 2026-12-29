// SPDX-License-Identifier: AGPL-3.0-only
import { isObservatorySnapshot } from '@/lib/observatory-snapshot';
import { ObservatoryView } from '@/components/observatory-view';
import { getGatewayServiceBinding } from '@/lib/runtime-env';
import { SEO_APP_URL, serializeJsonLd } from '@/lib/seo-guides-data';
import { getPublicApiBaseUrl } from '@/lib/utils';
import { getObservatoryIntegrityRoutes } from '@/lib/wireseal-data';
import { localizePath } from '@/lib/i18n/routing';
import { getServerPagesCopy } from '@/lib/i18n/pages';
import type { Locale } from '@/lib/i18n/types';

async function fetchInitialObservatory(): Promise<unknown> {
  const apiBase = getPublicApiBaseUrl().replace(/\/+$/, '');
  const targetUrl = `${apiBase}/v1/observatory`;
  try {
    const gw = await getGatewayServiceBinding();
    const res = gw
      ? await gw.fetch(targetUrl, {
          method: 'GET',
          redirect: 'manual',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(4_500),
        })
      : await fetch(targetUrl, {
          method: 'GET',
          redirect: 'manual',
          headers: { Accept: 'application/json' },
          next: { revalidate: 60 },
          signal: AbortSignal.timeout(4_500),
        });
    if ((res.status >= 300 && res.status < 400) || !res.ok) {
      void res.body?.cancel().catch(() => {});
      return null;
    }
    return await res.json();
  } catch {
    return null;
  }
}

export async function ObservatoryPageContent({ locale = 'en' }: { readonly locale?: Locale }) {
  const [snapshot, integrity_routes] = await Promise.all([
    fetchInitialObservatory(),
    getObservatoryIntegrityRoutes().catch(() => []),
  ]);

  const data = snapshot && typeof snapshot === 'object' ? { ...snapshot, integrity_routes } : null;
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
      <ObservatoryView initialData={isObservatorySnapshot(data) ? data : null} />
    </>
  );
}
