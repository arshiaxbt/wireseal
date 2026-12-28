// SPDX-License-Identifier: AGPL-3.0-only
import { formatChatSubtitle } from '@/lib/i18n';
import { ALL_MODELS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { ChatSkeleton } from '@/components/workspace-skeletons';
import { Suspense } from 'react';
import type { Metadata } from 'next';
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
  const subtitle = formatChatSubtitle(
    t.chat.subtitle,
    ALL_MODELS.length + MEDIA_MODELS.length,
    locale,
  );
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
        description: subtitle,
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
      <Suspense fallback={<ChatSkeleton copy={t.chat} subtitle={subtitle} />}>
        <ServerDirectoryProvider>
          <ChatWorkspace />
        </ServerDirectoryProvider>
      </Suspense>
    </>
  );
}
