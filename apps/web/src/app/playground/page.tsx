// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { ModelArena } from '@/components/model-arena';

export const metadata: Metadata = {
  title: 'Live Model Arena',
  description:
    'Stream 2 or 3 verified free frontier AI models side by side directly from your browser using your own wsl_live_ key with live TTFT, tok/s, Blind A/B voting, and Ed25519 receipts.',
  alternates: {
    canonical: '/playground',
  },
  openGraph: {
    type: 'website',
    url: '/playground',
    siteName: 'Wireseal',
    title: 'Live Model Arena · Wireseal',
    description:
      'Compare 2 or 3 live-verified free frontier AI models side by side with real-time TTFT, tok/s telemetry, Blind A/B voting, and Ed25519 cryptographic receipts.',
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
    title: 'Live Model Arena · Wireseal',
    description:
      'Stream 2 or 3 verified free frontier AI models side by side directly from your browser with live TTFT, tok/s, and Ed25519 receipts.',
    images: ['/og-image.png'],
  },
};

export default function PlaygroundPage() {
  return <ModelArena />;
}
