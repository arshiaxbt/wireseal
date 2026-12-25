// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ALL_MODELS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { DirectoryProvider } from '@/components/directory-provider';
import { VerifyLedger } from '@/components/verify-ledger';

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
        url: OG_IMAGE_URL,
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
    images: [OG_IMAGE_URL],
  },
};

export default function VerifyPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />
      <DirectoryProvider>
        <Suspense
          fallback={
            <section className="mx-auto w-full max-w-[1360px] space-y-6 px-5 py-8 sm:px-8 lg:px-10">
              <header className="space-y-2 border-b border-border pb-5">
                <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">
                  {VERIFY_TITLE}
                </h1>
                <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
                  {VERIFY_DESCRIPTION}
                </p>
              </header>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-border bg-surface p-4 text-xs">
                  <h2 className="font-medium text-foreground">Ed25519 Signed Responses</h2>
                  <p className="mt-1 text-muted-foreground">
                    100% of responses emit Ed25519 receipt headers verifiable offline via{' '}
                    <code className="font-mono">/.well-known/wireseal-jwks.json</code> or{' '}
                    <code className="font-mono">npx wireseal-verify</code>.
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-surface p-4 text-xs">
                  <h2 className="font-medium text-foreground">RFC 6962 C2SP Merkle Log</h2>
                  <p className="mt-1 text-muted-foreground">
                    Saved receipts are compacted every 15 minutes into immutable{' '}
                    <code className="font-mono">tlog-tiles</code> transparency checkpoints.
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-surface p-4 text-xs">
                  <h2 className="font-medium text-foreground">Drift &amp; Tool-Safety Radar</h2>
                  <p className="mt-1 text-muted-foreground">
                    Inspect quantization telemetry, silent-swap quarantine events, and explore{' '}
                    <Link href="/status" prefetch={false} className="underline hover:text-foreground">
                      live model status
                    </Link>
                    .
                  </p>
                </div>
              </div>
            </section>
          }
        >
          <VerifyLedger />
        </Suspense>
      </DirectoryProvider>
    </>
  );
}
