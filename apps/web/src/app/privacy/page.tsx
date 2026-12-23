// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';

const PRIVACY_TITLE = 'Privacy Policy — Zero Prompt Logging';
const PRIVACY_DESCRIPTION =
  'Zero prompt logging, AES-256-GCM encrypted BYOK vault, 7-day digest-only Ed25519 receipts, and fail-closed :zdr upstream routing guarantees on Wireseal.';

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    {
      '@type': 'ListItem',
      position: 2,
      name: 'Privacy Policy',
      item: 'https://wireseal.dev/privacy',
    },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: PRIVACY_TITLE,
  description: PRIVACY_DESCRIPTION,
  alternates: {
    canonical: '/privacy',
  },
  openGraph: {
    type: 'website',
    url: '/privacy',
    siteName: 'Wireseal',
    title: `${PRIVACY_TITLE} · Wireseal`,
    description: PRIVACY_DESCRIPTION,
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Wireseal Privacy Policy',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${PRIVACY_TITLE} · Wireseal`,
    description: PRIVACY_DESCRIPTION,
    images: ['/og-image.png'],
  },
};

export default function PrivacyPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 p-5 sm:p-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Privacy Policy
        </h1>
        <p className="text-xs text-muted-foreground">
          Zero prompt logging, ciphertext-only credential storage, and digest-only verification
          receipts.
        </p>
      </header>

      <article className="divide-y divide-border rounded-2xl border border-border bg-surface backdrop-blur-xl">
        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            1. Zero Prompt &amp; Completion Logging
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            Wireseal does not store, inspect, or log your prompt text, tool arguments, or model
            completions. Inference requests stream directly through the Cloudflare Worker gateway
            to your chosen upstream provider using your own credentials, and plaintext payloads are
            discarded immediately after streaming finishes.
          </p>
        </section>

        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            2. Encrypted BYOK Vault &amp; Instant Revocation
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            Provider OAuth tokens and free BYOK API keys saved in{' '}
            <Link href="/keys" className="text-foreground underline underline-offset-4">
              /keys
            </Link>{' '}
            are encrypted with AES-256-GCM before storage in Neon Postgres. Edge lookups cache
            ciphertext only in Cloudflare KV — plaintext keys are decrypted exclusively in Worker
            memory for the duration of a request. Revoking a Wireseal API key or deleting a
            provider slot removes the record and purges the corresponding Edge KV entry
            immediately. You may also skip vault storage entirely by sending{' '}
            <code className="font-mono text-foreground">X-Provider-Key</code> per request.
          </p>
        </section>

        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            3. Digest-Only Receipts (7-Day Retention)
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            When receipt persistence is requested, Wireseal writes a cryptographic attestation to
            Cloudflare D1 containing SHA-256 digests of the request and response, the model
            requested and served, upstream origin, latency metrics, and an Ed25519 signature.
            Receipts contain zero prompt or completion text and expire automatically after 7 days.
          </p>
        </section>

        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            4. Upstream Provider ZDR vs. Training Policies
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            Upstream free providers enforce three transparent retention tiers across our 41 zero-card
            pools: providers marked <span className="font-mono text-verified">ZDR</span> publish
            zero-training and zero-retention terms; providers marked{' '}
            <span className="font-mono text-foreground">Logs · No Train</span> (such as Kado
            ad-funded, AI Horde volunteer GPUs, Kitani, Gonka, Malibu, and Fish Audio) may log or
            route through third-party workers without training; and providers marked{' '}
            <span className="font-mono text-degraded">Non-ZDR / Trains</span> (such as Google AI
            Studio, NVIDIA NIM, CoArena dataset-licensing opt-in, TokenHarbor, Zro, and OpenTyphoon)
            may archive or train on prompts under their free-tier terms. Enable{' '}
            <code className="font-mono text-foreground">ZDR-Only</code> on your key, pass{' '}
            <code className="font-mono text-foreground">X-Wireseal-Zdr-Only: true</code>, or
            append <code className="font-mono text-foreground">:zdr</code> to a model slug to fail
            closed (<code className="font-mono text-foreground">HTTP 422</code>) before any
            non-ZDR (<code className="font-mono text-foreground">upstream-logs-no-train</code> or{' '}
            <code className="font-mono text-foreground">upstream-trains</code>) route is contacted.
          </p>
        </section>

        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            5. Account &amp; Error Telemetry
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            Sign-in stores only your email or OAuth subject identifier and hashed Wireseal API key
            digests (SHA-256). Uncaught UI crashes may send sanitized stack metadata (never API
            keys, cookies, or prompts) to our self-hosted error endpoint so regressions can be
            fixed.
          </p>
        </section>
      </article>
    </div>
  );
}
