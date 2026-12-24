// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { ModelArena } from '@/components/model-arena';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';

const PLAYGROUND_TITLE = 'Live Model Arena — Compare Free LLMs';
const PLAYGROUND_DESCRIPTION =
  'Stream 2 or 3 verified free frontier AI models side by side from your browser on your wsl_live_ key with live TTFT, tok/s, Blind A/B & Ed25519 receipts.';

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    {
      '@type': 'ListItem',
      position: 2,
      name: 'Live Model Arena',
      item: 'https://wireseal.dev/playground',
    },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: PLAYGROUND_TITLE,
  description: PLAYGROUND_DESCRIPTION,
  alternates: {
    canonical: '/playground',
  },
  openGraph: {
    type: 'website',
    url: '/playground',
    siteName: 'Wireseal',
    title: `${PLAYGROUND_TITLE} · Wireseal`,
    description: PLAYGROUND_DESCRIPTION,
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Wireseal Live Model Arena',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${PLAYGROUND_TITLE} · Wireseal`,
    description: PLAYGROUND_DESCRIPTION,
    images: ['/og-image.png'],
  },
};

export default function PlaygroundPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />
      <ServerDirectoryProvider>
        <ModelArena />
      </ServerDirectoryProvider>
    </>
  );
}
