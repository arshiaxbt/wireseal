// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { BeamSplitModels } from '@/components/beam-split-models';

export const dynamic = 'force-dynamic';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const PROVIDER_COUNT = UPSTREAM_PROVIDER_IDS.length;

const MODELS_TITLE = `${TOTAL_MODELS} Verified Free AI Models — LLMs & Media`;
const MODELS_DESCRIPTION = `Browse and compare ${TOTAL_MODELS} live-verified free AI models across ${PROVIDER_COUNT} zero-card providers: LLMs, Decision, Image, Audio, 3D & RAG with Ed25519 receipts.`;

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    { '@type': 'ListItem', position: 2, name: 'Models', item: 'https://wireseal.dev/models' },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: MODELS_TITLE,
  description: MODELS_DESCRIPTION,
  alternates: {
    canonical: '/models',
  },
  openGraph: {
    type: 'website',
    url: '/models',
    siteName: 'Wireseal',
    title: `${MODELS_TITLE} · Wireseal`,
    description: MODELS_DESCRIPTION,
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: `Wireseal — ${TOTAL_MODELS} Verified Free AI Models`,
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${MODELS_TITLE} · Wireseal`,
    description: MODELS_DESCRIPTION,
    images: ['/og-image.png'],
  },
};

export default function ModelsPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />
      <BeamSplitModels />
    </>
  );
}
