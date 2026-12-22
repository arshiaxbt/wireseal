// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { BeamSplitModels } from '@/components/beam-split-models';

export const dynamic = 'force-dynamic';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const PROVIDER_COUNT = UPSTREAM_PROVIDER_IDS.length;

export const metadata: Metadata = {
  title: `${TOTAL_MODELS} Verified Free AI Models — LLMs, Decision, Image, Audio, 3D & RAG`,
  description: `Browse, filter, compare, and inspect ${TOTAL_MODELS} live-verified free AI models across ${PROVIDER_COUNT} zero-card providers — frontier LLMs, calibrated Decision models, Image, Audio, 3D, Video, and RAG/OCR with Ed25519 cryptographic receipts and 0% BYOK markup.`,
  alternates: {
    canonical: '/models',
  },
  openGraph: {
    type: 'website',
    url: '/models',
    siteName: 'Wireseal',
    title: `${TOTAL_MODELS} Verified Free AI Models — LLMs, Decision, Image, Audio, 3D & RAG · Wireseal`,
    description: `Compare ${TOTAL_MODELS} live-verified free AI models across ${PROVIDER_COUNT} zero-card providers with Ed25519 receipts, Never-Stop failover, and ZDR filtering.`,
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
    title: `${TOTAL_MODELS} Verified Free AI Models — LLMs, Decision, Image, Audio, 3D & RAG · Wireseal`,
    description: `Browse and compare ${TOTAL_MODELS} verified free AI models across ${PROVIDER_COUNT} zero-card providers — LLMs, Decision, Image, Audio, 3D & RAG.`,
    images: ['/og-image.png'],
  },
};

export default function ModelsPage() {
  return <BeamSplitModels />;
}
