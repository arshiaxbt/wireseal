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
    <div className="mx-auto w-full max-w-4xl space-y-6 px-5 py-8 pb-16 sm:px-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />
      <header className="space-y-1.5 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
          Privacy Policy
        </h1>
        <p className="text-xs text-muted-foreground">
          Zero prompt logging, ciphertext-only credential storage, and digest-only receipts.
        </p>
      </header>

      <article className="divide-y divide-border">
        <section className="space-y-1.5 py-5 first:pt-0">
          <h2 className="text-sm font-semibold text-foreground">Zero Prompt &amp; Completion Logging</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Wireseal never stores or logs prompts, tool arguments, or completions. Requests stream through Cloudflare Workers directly to your chosen upstream provider and are discarded from memory immediately.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Encrypted BYOK Vault &amp; Instant Revocation</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            OAuth tokens and free keys in <Link href="/keys" className="text-foreground underline underline-offset-4">/keys</Link> are encrypted with AES-256-GCM before storage and cached as ciphertext only. Deleting a slot or revoking a key purges edge cache immediately. You can also skip storage using <code className="font-mono text-foreground">X-Provider-Key</code> per request.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Digest-Only Receipts (7-Day TTL)</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Persisted receipts store only SHA-256 request/response hashes, model/origin metadata, latency, and an Ed25519 signature — zero plaintext — and expire after 7 days.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Upstream ZDR vs. Non-ZDR Tiers</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Providers are labeled <span className="font-mono text-verified">ZDR</span> (no training/retention), <span className="font-mono text-foreground">Logs · No Train</span> (may log or route via remote workers without training), or <span className="font-mono text-degraded">Non-ZDR / Trains</span> (may archive or train on free traffic). Pass <code className="font-mono text-foreground">:zdr</code> or <code className="font-mono text-foreground">X-Wireseal-Zdr-Only: true</code> to fail closed (<code className="font-mono text-foreground">HTTP 422</code>) before touching any non-ZDR route.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Account &amp; Error Telemetry</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Sign-in stores only your email/OAuth subject and SHA-256 key hashes. Uncaught UI crashes send sanitized stack traces only — never keys, cookies, or prompts.
          </p>
        </section>
      </article>
    </div>
  );
}
