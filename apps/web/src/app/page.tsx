// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { LandingLusionFlow } from '@/components/landing-lusion-flow';

const HOME_TITLE = 'Wireseal — Open-Source Verified Free AI Gateway';
const HOME_DESCRIPTION =
  'Auto-recover from OpenAI/Anthropic/Gemini 429s across zero-card free AI providers with Ed25519 receipts, RFC 6962 transparency, and 0% BYOK markup.';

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
        url: OG_IMAGE_URL,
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
    images: [OG_IMAGE_URL],
  },
};

export default function HomePage() {
  return <LandingLusionFlow />;
}
