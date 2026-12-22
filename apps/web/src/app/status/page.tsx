// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { StatusRegistry } from '@/components/status-registry';

export const dynamic = 'force-dynamic';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;

export const metadata: Metadata = {
  title: 'Live Model Registry & Status',
  description: `Live executable registry of ${TOTAL_MODELS} curated free AI models across ${UPSTREAM_PROVIDER_IDS.length} zero-card providers: real-time uptime, verification state, p50 TTFT, quantization, ZDR policy, and quota reset clocks.`,
  alternates: {
    canonical: '/status',
  },
  openGraph: {
    type: 'website',
    url: '/status',
    siteName: 'Wireseal',
    title: 'Live Model Registry & Status · Wireseal',
    description: `Real-time uptime, 24h sparklines, p50 TTFT, quantization verification, and ZDR posture across ${TOTAL_MODELS} free models and ${UPSTREAM_PROVIDER_IDS.length} zero-card providers.`,
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Wireseal Live Model Registry & Status',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: 'Live Model Registry & Status · Wireseal',
    description: `Live uptime, p50 TTFT, quantization checks, and ZDR status for ${TOTAL_MODELS} verified free AI models across ${UPSTREAM_PROVIDER_IDS.length} zero-card providers.`,
    images: ['/og-image.png'],
  },
};

export default function StatusPage() {
  return <StatusRegistry />;
}
