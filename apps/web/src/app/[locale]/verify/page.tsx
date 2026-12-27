// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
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
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: breadcrumbJsonLd }}
      />
      <DirectoryProvider>
        <Suspense
          fallback={
            <section className="mx-auto w-full max-w-[1360px] space-y-6 px-5 py-8 sm:px-8 lg:px-10">
              <header className="space-y-2 border-b border-border pb-5">
                <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">
                  {t.verify.title}
                </h1>
                <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
                  {t.verify.lookupSubtitle}
                </p>
              </header>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-border bg-surface p-4 text-xs">
                  <h2 className="font-medium text-foreground">{t.verify.pillarReceiptsTitle}</h2>
                  <p className="mt-1 text-muted-foreground">{t.verify.pillarReceiptsBody}</p>
                </div>
                <div className="rounded-xl border border-border bg-surface p-4 text-xs">
                  <h2 className="font-medium text-foreground">{t.verify.pillarTilesTitle}</h2>
                  <p className="mt-1 text-muted-foreground">{t.verify.pillarTilesBody}</p>
                </div>
                <div className="rounded-xl border border-border bg-surface p-4 text-xs">
                  <h2 className="font-medium text-foreground">{t.verify.pillarZeroSwapsTitle}</h2>
                  <p className="mt-1 text-muted-foreground">{t.verify.pillarZeroSwapsBody}</p>
                </div>
              </div>
              <div className="rounded-xl border border-border bg-surface p-4 text-xs text-muted-foreground space-y-1.5">
                <h2 className="font-medium text-foreground">{t.verify.independentCliTitle}</h2>
                <p>{t.verify.independentCliSub}</p>
                <p>{t.verify.radarSubtitle}</p>
              </div>
              <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                <Link
                  href={localizePath('/status', locale)}
                  prefetch={false}
                  className="underline hover:text-foreground"
                >
                  {t.nav.status}
                </Link>
                <Link
                  href={localizePath('/models', locale)}
                  prefetch={false}
                  className="underline hover:text-foreground"
                >
                  {t.nav.models}
                </Link>
              </div>
            </section>
          }
        >
          <VerifyLedger />
        </Suspense>
      </DirectoryProvider>
    </>
  );
}
