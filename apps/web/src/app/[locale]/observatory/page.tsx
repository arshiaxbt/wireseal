// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ObservatoryPageContent } from '@/app/observatory/observatory-page-content';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';
import { isNonDefaultLocale } from '@/lib/i18n/routing';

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
  return buildLocalizedRouteMetadata('/observatory', locale);
}

export default async function LocalizedObservatoryPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isNonDefaultLocale(locale)) {
    notFound();
  }
  return <ObservatoryPageContent locale={locale} />;
}
