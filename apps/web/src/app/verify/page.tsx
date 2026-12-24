// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ALL_MODELS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { getWiresealDirectoryData, toSlimDirectoryPayload } from '@/lib/wireseal-data';
import { DirectoryProvider } from '@/components/directory-provider';
import { VerifyLedger } from '@/components/verify-ledger';

export const dynamic = 'force-dynamic';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;

const VERIFY_TITLE = 'Authenticity Center & Receipt Verifier';
const VERIFY_DESCRIPTION = `Verify Ed25519 receipts & RFC 6962 C2SP Merkle proofs offline in your browser, inspect live silent-swap drift telemetry & JWKS across ${TOTAL_MODELS} models.`;

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    {
      '@type': 'ListItem',
      position: 2,
      name: 'Authenticity & Receipt Verifier',
      item: 'https://wireseal.dev/verify',
    },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: VERIFY_TITLE,
  description: VERIFY_DESCRIPTION,
  alternates: {
    canonical: '/verify',
  },
  openGraph: {
    type: 'website',
    url: '/verify',
    siteName: 'Wireseal',
    title: `${VERIFY_TITLE} · Wireseal`,
    description: VERIFY_DESCRIPTION,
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
    title: `${VERIFY_TITLE} · Wireseal`,
    description: VERIFY_DESCRIPTION,
    images: ['/og-image.png'],
  },
};

export default async function VerifyPage() {
  const directory = await getWiresealDirectoryData();
  const slimDirectory = toSlimDirectoryPayload(directory);

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />
      <DirectoryProvider slimDirectory={slimDirectory}>
        <Suspense
          fallback={
            <div className="p-8 text-xs text-muted-foreground">Loading Authenticity Center...</div>
          }
        >
          <VerifyLedger initialRecentReceipts={directory.recentReceipts} />
        </Suspense>
      </DirectoryProvider>
    </>
  );
}
