// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { SEO_APP_URL, serializeJsonLd } from '@/lib/seo-guides-data';
import { ChatWorkspace } from '@/components/chat-workspace';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';
import { localizePath } from '@/lib/i18n/routing';
import type { Locale } from '@/lib/i18n/types';

const CHAT_TITLE = 'AI Chat — Direct Ed25519-Verified Streaming';
const CHAT_DESCRIPTION =
  'Stream free verified AI models in your browser across zero-card providers with local IndexedDB history, Vision, OCR, /imagine, and Ed25519 receipts.';

function buildChatJsonLd(locale: Locale): string {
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
}

export const metadata: Metadata = buildLocalizedRouteMetadata('/chat', 'en');

export default function ChatPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: buildChatJsonLd('en') }}
      />
      <ServerDirectoryProvider>
        <Suspense
          fallback={
            <section className="mx-auto flex h-full w-full max-w-4xl flex-col justify-center gap-4 p-6">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">{CHAT_TITLE}</h1>
              <p className="text-xs leading-relaxed text-muted-foreground">{CHAT_DESCRIPTION}</p>
              <div className="grid gap-3 sm:grid-cols-2 text-xs text-muted-foreground">
                <div className="rounded-xl border border-border bg-surface p-3">
                  <div className="font-mono text-foreground">wireseal/never-stop</div>
                  <p className="mt-1">
                    Automatically rotates across your connected free OAuth and BYOK pools whenever an upstream hits HTTP 429 or enters cooldown.
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-surface p-3">
                  <div className="font-mono text-foreground">wireseal/auto-code</div>
                  <p className="mt-1">
                    Selects healthy free coding models with support for :zdr zero data retention, :redact secret scrubbing, and :online web citations.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                <span>
                  Threads and attachments stay locally in your browser IndexedDB with zero server-side chat logs. Paste or mint a free{' '}
                  <code className="font-mono text-foreground">wsl_live_...</code> key in{' '}
                  <Link href="/keys" prefetch={false} className="underline hover:text-foreground">
                    API Keys
                  </Link>
                  , browse{' '}
                  <Link href="/models" prefetch={false} className="underline hover:text-foreground">
                    live models
                  </Link>
                  , or inspect Ed25519 proofs in{' '}
                  <Link href="/verify" prefetch={false} className="underline hover:text-foreground">
                    Receipt Verifier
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
