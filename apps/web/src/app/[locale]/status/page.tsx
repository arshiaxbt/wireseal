// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { StatusRegistry } from '@/components/status-registry';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';
import { isNonDefaultLocale, localizePath } from '@/lib/i18n/routing';
import { getServerMessages } from '@/lib/i18n/server';

export async function generateMetadata({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isNonDefaultLocale(locale)) {
    notFound();
  }
  return buildLocalizedRouteMetadata('/status', locale);
}

export default async function LocalizedStatusPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isNonDefaultLocale(locale)) {
    notFound();
  }

  const t = getServerMessages(locale);
  const homeUrl = `https://wireseal.dev${localizePath('/', locale)}`;
  const statusUrl = `https://wireseal.dev${localizePath('/status', locale)}`;
  const breadcrumbJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Wireseal', item: homeUrl },
      { '@type': 'ListItem', position: 2, name: t.status.title, item: statusUrl },
    ],
  }).replace(/</g, '\\u003c');

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: breadcrumbJsonLd }}
      />
      <ServerDirectoryProvider>
        <StatusRegistry />
      </ServerDirectoryProvider>
    </>
  );
}
