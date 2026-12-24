// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { LandingLusionFlow } from '@/components/landing-lusion-flow';

const HOME_TITLE = 'Wireseal — Open-Source Verified Free AI Gateway';
const HOME_DESCRIPTION =
  'Open-source OpenAI, Anthropic, and MCP gateway unifying zero-card free AI providers with 1-Click OAuth, Ed25519 receipts, and 0% BYOK markup.';

export const metadata: Metadata = {
  title: {
    absolute: HOME_TITLE,
  },
  description: HOME_DESCRIPTION,
  alternates: {
    canonical: '/',
  },
  openGraph: {
    type: 'website',
    url: '/',
    siteName: 'Wireseal',
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Wireseal — Cryptographically verified free AI API gateway with Ed25519 receipts and 0% BYOK markup',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    images: ['/og-image.png'],
  },
};

export default function HomePage() {
  return <LandingLusionFlow />;
}
