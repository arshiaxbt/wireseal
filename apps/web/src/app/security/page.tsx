// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { OG_IMAGE_URL } from '@/lib/seo-constants';

const SECURITY_TITLE = 'Security Architecture & Ed25519 Proofs';
const SECURITY_DESCRIPTION =
  'Wireseal security architecture: Ed25519 signed receipts, RFC 6962 C2SP Merkle tlog-tiles, Anti-StealC tool firewall, AES-256-GCM vault & SSRF controls.';

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    {
      '@type': 'ListItem',
      position: 2,
      name: 'Security Architecture',
      item: 'https://wireseal.dev/security',
    },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: SECURITY_TITLE,
  description: SECURITY_DESCRIPTION,
  alternates: {
    canonical: '/security',
  },
  openGraph: {
    type: 'website',
    url: '/security',
    siteName: 'Wireseal',
    title: `${SECURITY_TITLE} · Wireseal`,
    description: SECURITY_DESCRIPTION,
    images: [
      {
        url: OG_IMAGE_URL,
        width: 1200,
        height: 630,
        alt: 'Wireseal Security Architecture',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${SECURITY_TITLE} · Wireseal`,
    description: SECURITY_DESCRIPTION,
    images: [OG_IMAGE_URL],
  },
};

export default function SecurityPage() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-5 py-8 pb-16 sm:px-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />
      <header className="space-y-1.5 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
          Security Architecture
        </h1>
        <p className="text-xs text-muted-foreground">
          Cryptographic response verification, encrypted user keys, and fail-closed gateway defenses.
        </p>
      </header>

      <article className="divide-y divide-border">
        <section className="space-y-1.5 py-5 first:pt-0">
          <h2 className="text-sm font-semibold text-foreground">
            Ed25519 Receipts &amp; C2SP Merkle Tiles
          </h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Responses sign request/response SHA-256 digests, pinned origin, and served model slug. Public keys:{' '}
            <a dir="ltr" href="/api/jwks" className="font-mono text-foreground underline underline-offset-4">/api/jwks</a>{' '}
            and{' '}
            <a dir="ltr" href="/.well-known/wireseal-jwks.json" className="font-mono text-foreground underline underline-offset-4">/.well-known/wireseal-jwks.json</a>.
            Persisted receipts compact every 15 min into RFC 6962 tiles verifiable at{' '}
            <Link href="/verify" className="text-foreground underline underline-offset-4">/verify</Link>{' '}
            or <code className="font-mono text-foreground">npx wireseal-verify</code>.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Anti-StealC Tool Firewall</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Every upstream tool call is checked against the exact tools declared in your request. Undeclared invocations are blocked before reaching your IDE or agent, and malformed JSON is flagged in headers and receipts.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">SSRF &amp; Pinned Origins</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Upstream egress is strictly allowlisted to audited HTTPS provider origins with redirects disabled on credential exchanges and private IP ranges rejected.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Key Hashing &amp; AES-256-GCM Vault</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Wireseal keys (<code className="font-mono text-foreground">wsl_live_...</code>) are stored as SHA-256 hashes only. Provider keys use AES-256-GCM with per-record IVs, and build pipelines scrub server secrets before deployment.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Vulnerability Reporting</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Report security issues responsibly to{' '}
            <a dir="ltr" href="mailto:security@wireseal.dev" className="font-mono text-verified underline underline-offset-4">security@wireseal.dev</a>{' '}
            with reproduction steps. Never attach live keys or private secrets.
          </p>
        </section>
      </article>
    </div>
  );
}
