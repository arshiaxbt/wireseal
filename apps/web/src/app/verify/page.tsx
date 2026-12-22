// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ALL_MODELS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { getWiresealDirectoryData } from '@/lib/wireseal-data';
import { VerifyLedger } from '@/components/verify-ledger';

export const dynamic = 'force-dynamic';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;

export const metadata: Metadata = {
  title: 'Authenticity Center & Receipt Verifier',
  description: `True browser WebCrypto Ed25519 + RFC 6962 C2SP Merkle tile inclusion verification, live silent-swap & tool-hijack drift radar, and public JWKS across ${TOTAL_MODELS} verified free models.`,
  alternates: {
    canonical: '/verify',
  },
  openGraph: {
    type: 'website',
    url: '/verify',
    siteName: 'Wireseal',
    title: 'Authenticity Center & Receipt Verifier · Wireseal',
    description: `Verify Ed25519 receipts and RFC 6962 C2SP Merkle inclusion proofs offline in your browser across ${TOTAL_MODELS} verified free AI models.`,
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Wireseal Authenticity Center & Ed25519 Receipt Verifier',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: 'Authenticity Center & Receipt Verifier · Wireseal',
    description: `Verify Ed25519 receipts and RFC 6962 C2SP Merkle proofs offline in your browser across ${TOTAL_MODELS} verified free AI models.`,
    images: ['/og-image.png'],
  },
};

export default async function VerifyPage() {
  const directory = await getWiresealDirectoryData();

  return (
    <Suspense
      fallback={
        <div className="p-8 text-xs text-muted-foreground">Loading Authenticity Center...</div>
      }
    >
      <VerifyLedger initialRecentReceipts={directory.recentReceipts} />
    </Suspense>
  );
}
