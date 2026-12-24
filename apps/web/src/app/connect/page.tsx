// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ALL_MODELS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { ConnectGuide } from '@/components/connect-guide';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;

const CONNECT_TITLE = 'Connect Guide — SDKs, Claude Code & MCP';
const CONNECT_DESCRIPTION = `Drop-in Wireseal setup for OpenAI & Anthropic SDKs, Claude Code, Cursor, Cline, OpenWebUI, n8n, MCP & cURL across ${TOTAL_MODELS} verified free AI models.`;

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
        url: '/og-image.png',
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
    images: ['/og-image.png'],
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
            <div className="p-8 text-xs text-muted-foreground">Loading Connect Guide...</div>
          }
        >
          <ConnectGuide />
        </Suspense>
      </ServerDirectoryProvider>
    </>
  );
}
