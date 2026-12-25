// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ALL_MODELS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { ConnectGuide } from '@/components/connect-guide';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;

const CONNECT_TITLE = 'Wireseal MCP Server, SDK & CLI Connect Guide';
const CONNECT_DESCRIPTION = `Drop-in Wireseal MCP server, TypeScript/Python SDK, CLI, Claude Code, Cursor, Cline, and OpenAI/Anthropic setup across ${TOTAL_MODELS} verified free AI models.`;

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    { '@type': 'ListItem', position: 2, name: 'Connect Guide', item: 'https://wireseal.dev/connect' },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: CONNECT_TITLE,
  description: CONNECT_DESCRIPTION,
  alternates: {
    canonical: '/connect',
  },
  openGraph: {
    type: 'website',
    url: '/connect',
    siteName: 'Wireseal',
    title: `${CONNECT_TITLE} · Wireseal`,
    description: CONNECT_DESCRIPTION,
    images: [
      {
        url: OG_IMAGE_URL,
        width: 1200,
        height: 630,
        alt: 'Wireseal Connect Guide for OpenAI, Anthropic, Claude Code & MCP',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${CONNECT_TITLE} · Wireseal`,
    description: CONNECT_DESCRIPTION,
    images: [OG_IMAGE_URL],
  },
};

export default function ConnectPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />
      <ServerDirectoryProvider>
        <Suspense
          fallback={
            <section className="mx-auto w-full max-w-[1360px] space-y-5 px-5 py-8 sm:px-8 lg:px-10">
              <header className="space-y-2 border-b border-border pb-5">
                <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">
                  {CONNECT_TITLE}
                </h1>
                <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
                  {CONNECT_DESCRIPTION}
                </p>
              </header>
              <div className="rounded-xl border border-border bg-surface p-4 text-xs text-muted-foreground">
                <p>
                  Base URL: <code className="font-mono text-foreground">https://api.wireseal.dev/v1</code>{' '}
                  · Anthropic Messages:{' '}
                  <code className="font-mono text-foreground">https://api.wireseal.dev/v1/messages</code>{' '}
                  · MCP: <code className="font-mono text-foreground">https://api.wireseal.dev/mcp</code>.{' '}
                  Mint a free key in{' '}
                  <Link href="/keys" prefetch={false} className="underline hover:text-foreground">
                    API Keys
                  </Link>
                  .
                </p>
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
