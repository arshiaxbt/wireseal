// SPDX-License-Identifier: AGPL-3.0-only
import { formatChatSubtitle } from '@/lib/i18n';
import { ALL_MODELS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { ChatSkeleton } from '@/components/workspace-skeletons';
import { getServerMessages } from '@/lib/i18n/server';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { SEO_APP_URL, serializeJsonLd } from '@/lib/seo-guides-data';
import { ChatWorkspace } from '@/components/chat-workspace';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';
import { localizePath } from '@/lib/i18n/routing';
import type { Locale } from '@/lib/i18n/types';

function buildChatJsonLd(locale: Locale, subtitle: string): string {
  const homePath = localizePath('/', locale);
  const chatPath = localizePath('/chat', locale);
  const homeUrl = homePath === '/' ? SEO_APP_URL : `${SEO_APP_URL}${homePath}`;
  const chatUrl = `${SEO_APP_URL}${chatPath}`;

  return serializeJsonLd({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        '@id': `${chatUrl}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Wireseal', item: homeUrl },
          { '@type': 'ListItem', position: 2, name: 'AI Chat', item: chatUrl },
        ],
      },
      {
        '@type': 'WebApplication',
        '@id': `${chatUrl}#webapp`,
        name: 'Wireseal Chat',
        url: chatUrl,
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
}

export const metadata: Metadata = buildLocalizedRouteMetadata('/chat', 'en');

export default function ChatPage() {
  const locale = 'en';
  const t = getServerMessages(locale);
  const subtitle = formatChatSubtitle(
    t.chat.subtitle,
    ALL_MODELS.length + MEDIA_MODELS.length,
    locale,
  );
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: buildChatJsonLd('en', subtitle) }}
      />
      <Suspense fallback={<ChatSkeleton copy={t.chat} subtitle={subtitle} />}>
        <ServerDirectoryProvider>
          <ChatWorkspace />
        </ServerDirectoryProvider>
      </Suspense>
    </>
  );
}
