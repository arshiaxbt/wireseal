// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { SEO_APP_URL, serializeJsonLd } from '@/lib/seo-guides-data';
import { ChatWorkspace } from '@/components/chat-workspace';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';

const CHAT_TITLE = 'AI Chat — Direct Ed25519-Verified Streaming';
const CHAT_DESCRIPTION =
  'Stream free verified AI models in your browser across zero-card providers with local IndexedDB history, Vision, OCR, /imagine, and Ed25519 receipts.';

const CHAT_JSON_LD = serializeJsonLd({
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'BreadcrumbList',
      '@id': `${SEO_APP_URL}/chat#breadcrumb`,
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Wireseal', item: SEO_APP_URL },
        { '@type': 'ListItem', position: 2, name: 'AI Chat', item: `${SEO_APP_URL}/chat` },
      ],
    },
    {
      '@type': 'WebApplication',
      '@id': `${SEO_APP_URL}/chat#webapp`,
      name: 'Wireseal Chat',
      url: `${SEO_APP_URL}/chat`,
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'Any',
      description: CHAT_DESCRIPTION,
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
      isPartOf: { '@id': `${SEO_APP_URL}/#website` },
    },
  ],
});

export const metadata: Metadata = {
  title: CHAT_TITLE,
  description: CHAT_DESCRIPTION,
  alternates: {
    canonical: '/chat',
  },
  openGraph: {
    type: 'website',
    url: '/chat',
    siteName: 'Wireseal',
    title: `${CHAT_TITLE} · Wireseal`,
    description: CHAT_DESCRIPTION,
    images: [
      {
        url: OG_IMAGE_URL,
        width: 1200,
        height: 630,
        alt: 'Wireseal AI Chat Workspace',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${CHAT_TITLE} · Wireseal`,
    description: CHAT_DESCRIPTION,
    images: [OG_IMAGE_URL],
  },
};

export default function ChatPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: CHAT_JSON_LD }}
      />
      <ServerDirectoryProvider>
      <Suspense
        fallback={
          <section className="mx-auto flex h-full w-full max-w-4xl flex-col justify-center gap-4 p-6">
            <h1 className="text-xl font-semibold tracking-tight text-foreground">{CHAT_TITLE}</h1>
            <p className="text-xs leading-relaxed text-muted-foreground">{CHAT_DESCRIPTION}</p>
            <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
              <span>
                Threads and attachments stay in your browser IndexedDB. Paste or mint a free{' '}
                <code className="font-mono text-foreground">wsl_live_...</code> key in{' '}
                <Link href="/keys" prefetch={false} className="underline hover:text-foreground">
                  API Keys
                </Link>{' '}
                or browse{' '}
                <Link href="/models" prefetch={false} className="underline hover:text-foreground">
                  live models
                </Link>
                .
              </span>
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
