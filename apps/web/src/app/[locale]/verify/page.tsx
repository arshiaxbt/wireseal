// SPDX-License-Identifier: AGPL-3.0-only
import { VerifySkeleton } from '@/components/workspace-skeletons';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DirectoryProvider } from '@/components/directory-provider';
import { VerifyLedger } from '@/components/verify-ledger';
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
  return buildLocalizedRouteMetadata('/verify', locale);
}

export default async function LocalizedVerifyPage({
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
  const verifyUrl = `https://wireseal.dev${localizePath('/verify', locale)}`;
  const breadcrumbJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Wireseal', item: homeUrl },
      { '@type': 'ListItem', position: 2, name: t.verify.title, item: verifyUrl },
    ],
  }).replace(/</g, '\\u003c');

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: breadcrumbJsonLd }} />
      <Suspense fallback={<VerifySkeleton copy={t.verify} loading={t.common.loading} locale={locale} />}>
        <DirectoryProvider>
          <VerifyLedger />
        </DirectoryProvider>
      </Suspense>
    </>
  );
}
