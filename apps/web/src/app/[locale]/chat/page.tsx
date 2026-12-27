// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChatWorkspace } from '@/components/chat-workspace';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';
import { SEO_APP_URL, serializeJsonLd } from '@/lib/seo-guides-data';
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
  return buildLocalizedRouteMetadata('/chat', locale);
}

export default async function LocalizedChatPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isNonDefaultLocale(locale)) {
    notFound();
  }

  const t = getServerMessages(locale);
  const homeUrl = `${SEO_APP_URL}${localizePath('/', locale)}`;
  const chatUrl = `${SEO_APP_URL}${localizePath('/chat', locale)}`;
  const jsonLd = serializeJsonLd({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        '@id': `${chatUrl}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Wireseal', item: homeUrl },
          { '@type': 'ListItem', position: 2, name: t.nav.chat, item: chatUrl },
        ],
      },
      {
        '@type': 'WebApplication',
        '@id': `${chatUrl}#webapp`,
        name: 'Wireseal Chat',
        url: chatUrl,
        inLanguage: locale,
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Any',
        description: t.chat.subtitle,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
        isPartOf: { '@id': `${SEO_APP_URL}/#website` },
      },
    ],
  });

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <ServerDirectoryProvider>
        <Suspense
          fallback={
            <section className="mx-auto flex h-full w-full max-w-4xl flex-col justify-center gap-4 p-6">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">{t.chat.title}</h1>
              <p className="text-xs leading-relaxed text-muted-foreground">{t.chat.subtitle}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">{t.chat.localOnlyNote}</p>
              <div className="grid gap-3 sm:grid-cols-2 text-xs text-muted-foreground">
                <div className="rounded-xl border border-border bg-surface p-3">
                  <div dir="ltr" className="font-mono text-foreground">wireseal/never-stop</div>
                  <p className="mt-1">{t.chat.routerNeverStopDesc}</p>
                </div>
                <div className="rounded-xl border border-border bg-surface p-3">
                  <div dir="ltr" className="font-mono text-foreground">wireseal/auto-code</div>
                  <p className="mt-1">{t.chat.routerAutoCodeDesc}</p>
                </div>
                <div className="rounded-xl border border-border bg-surface p-3">
                  <div dir="ltr" className="font-mono text-foreground">wireseal/reasoning</div>
                  <p className="mt-1">{t.chat.routerReasoningDesc}</p>
                </div>
                <div className="rounded-xl border border-border bg-surface p-3">
                  <div dir="ltr" className="font-mono text-foreground">wireseal/vision</div>
                  <p className="mt-1">{t.chat.routerVisionDesc}</p>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {t.chat.emptyKeyPrompt} {t.chat.connectProvidersHint}
              </p>
              <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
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
                <Link
                  href={localizePath('/verify', locale)}
                  prefetch={false}
                  className="underline hover:text-foreground"
                >
                  {t.nav.verify}
                </Link>
              </div>
            </section>
          }
        >
          <ChatWorkspace />
        </Suspense>
      </ServerDirectoryProvider>
    </>
  );
}
