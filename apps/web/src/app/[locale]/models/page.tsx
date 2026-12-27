// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ModelsCatalogView } from '@/app/models/models-page-content';
import { getWiresealDirectoryData, toSlimDirectoryPayload } from '@/lib/wireseal-data';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';
import { isNonDefaultLocale, localizePath } from '@/lib/i18n/routing';
import { getServerMessages } from '@/lib/i18n/server';

export const revalidate = 60;

export async function generateMetadata({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isNonDefaultLocale(locale)) {
    notFound();
  }
  return buildLocalizedRouteMetadata('/models', locale);
}

export default async function LocalizedModelsPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isNonDefaultLocale(locale)) {
    notFound();
  }

  const t = getServerMessages(locale);
  const initialSlimDirectory = toSlimDirectoryPayload(await getWiresealDirectoryData());
  const homeUrl = `https://wireseal.dev${localizePath('/', locale)}`;
  const modelsUrl = `https://wireseal.dev${localizePath('/models', locale)}`;
  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Wireseal', item: homeUrl },
      { '@type': 'ListItem', position: 2, name: t.nav.models, item: modelsUrl },
    ],
  }).replace(/</g, '\\u003c');

  return (
    <ModelsCatalogView
      initialSlimDirectory={initialSlimDirectory}
      jsonLd={jsonLd}
      locale={locale}
    />
  );
}
