// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ConnectGuide } from '@/components/connect-guide';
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
  return buildLocalizedRouteMetadata('/connect', locale);
}

export default async function LocalizedConnectPage({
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
  const connectUrl = `https://wireseal.dev${localizePath('/connect', locale)}`;
  const breadcrumbJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Wireseal', item: homeUrl },
      { '@type': 'ListItem', position: 2, name: t.connect.title, item: connectUrl },
    ],
  }).replace(/</g, '\\u003c');

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: breadcrumbJsonLd }}
      />
      <ServerDirectoryProvider>
        <Suspense
          fallback={
            <section className="mx-auto w-full max-w-[1360px] space-y-5 px-5 py-8 sm:px-8 lg:px-10">
              <header className="space-y-2 border-b border-border pb-5">
                <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">
                  {t.connect.title}
                </h1>
                <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
                  {t.connect.subtitlePrefix}
                </p>
              </header>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-border bg-surface p-4 text-xs">
                  <h2 className="font-medium text-foreground">{t.connect.autoSetupTitle}</h2>
                  <p className="mt-1 text-muted-foreground">{t.connect.autoSetupDesc}</p>
                </div>
                <div className="rounded-xl border border-border bg-surface p-4 text-xs">
                  <h2 className="font-medium text-foreground">{t.connect.slugModifiersTitle}</h2>
                  <p className="mt-1 text-muted-foreground">{t.connect.slugModifiersDesc}</p>
                </div>
                <div className="rounded-xl border border-border bg-surface p-4 text-xs">
                  <h2 className="font-medium text-foreground">{t.connect.testOwnKey}</h2>
                  <p className="mt-1 text-muted-foreground">{t.connect.testOwnKeyDesc}</p>
                </div>
              </div>
              <div className="rounded-xl border border-border bg-surface p-4 text-xs text-muted-foreground space-y-2">
                <p>{t.connect.zeroSilentSwaps}</p>
                <p dir="ltr" className="font-mono text-foreground">
                  https://api.wireseal.dev/v1 · https://api.wireseal.dev/v1/messages · https://api.wireseal.dev/mcp
                </p>
                <div className="flex flex-wrap gap-3">
                  <Link
                    href={localizePath('/keys', locale)}
                    prefetch={false}
                    className="underline hover:text-foreground"
                  >
                    {t.nav.keys}
                  </Link>
                  <Link
                    href={localizePath('/models', locale)}
                    prefetch={false}
                    className="underline hover:text-foreground"
                  >
                    {t.nav.models}
                  </Link>
                </div>
              </div>
            </section>
          }
        >
          <ConnectGuide />
        </Suspense>
      </ServerDirectoryProvider>
    </>
  );
}
