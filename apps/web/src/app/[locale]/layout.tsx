// SPDX-License-Identifier: AGPL-3.0-only
import { notFound } from 'next/navigation';
import { getLocaleDirection } from '@/lib/i18n/types';
import { getServerMessages } from '@/lib/i18n/server';
import { isNonDefaultLocale, NON_DEFAULT_LOCALES } from '@/lib/i18n/routing';
import { LocaleRouteProvider } from '@/lib/i18n/context';
import { AppShell } from '@/components/app-shell';

export const dynamicParams = false;

export function generateStaticParams() {
  return NON_DEFAULT_LOCALES.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: Readonly<{
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}>) {
  const { locale } = await params;
  if (!isNonDefaultLocale(locale)) {
    notFound();
  }

  const messages = getServerMessages(locale);
  const dir = getLocaleDirection(locale);

  return (
    <LocaleRouteProvider locale={locale} initialMessages={messages}>
      <div lang={locale} dir={dir} className="contents">
        <AppShell localized>{children}</AppShell>
      </div>
    </LocaleRouteProvider>
  );
}
