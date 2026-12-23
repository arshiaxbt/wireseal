// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { ALL_MODELS, PROVIDER_LIST } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { LandingLusionFlow } from '@/components/landing-lusion-flow';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const PROVIDER_COUNT = PROVIDER_LIST.length;

const HOME_TITLE = `Wireseal — Free Verified AI API Gateway · ${TOTAL_MODELS} Models`;
const HOME_DESCRIPTION = `Free OpenAI, Anthropic & MCP gateway: ${TOTAL_MODELS} Ed25519-verified LLMs, Decision, Image, Audio, 3D & RAG models across ${PROVIDER_COUNT} zero-card providers. 0% markup.`;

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
