// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';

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
        url: '/og-image.png',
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
    images: ['/og-image.png'],
  },
};

export default function SecurityPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 p-5 sm:p-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Security Architecture
        </h1>
        <p className="text-xs text-muted-foreground">
          Independent cryptographic verification, strict isolation of user keys, and fail-closed
          gateway defenses.
        </p>
      </header>

      <article className="divide-y divide-border rounded-2xl border border-border bg-surface backdrop-blur-xl">
        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            1. Ed25519 Signed Receipts &amp; RFC 6962 C2SP Merkle Tiles
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            Every gateway response can emit a signed Ed25519 receipt binding the request/response
            SHA-256 digests, pinned upstream origin, and exact served model slug. Public keys are
            published at{' '}
            <a
              dir="ltr"
              href="/api/jwks"
              className="font-mono text-foreground underline underline-offset-4"
            >
              /api/jwks
            </a>{' '}
            and{' '}
            <a
              dir="ltr"
              href="/.well-known/wireseal-jwks.json"
              className="font-mono text-foreground underline underline-offset-4"
            >
              /.well-known/wireseal-jwks.json
            </a>
            . Persisted receipts compact every 15 minutes into append-only RFC 6962 C2SP
            tlog-tiles, verifiable directly in your browser on{' '}
            <Link href="/verify" className="text-foreground underline underline-offset-4">
              /verify
            </Link>{' '}
            or offline via <code className="font-mono text-foreground">npx wireseal-verify</code>.
          </p>
        </section>

        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            2. Anti-StealC Tool-Call Firewall
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            The gateway inspects tool calls emitted by upstream models against the exact tool
            definitions declared in your request. Undeclared or injected tool invocations are
            blocked before reaching your IDE or agent, and malformed tool JSON is flagged in both
            response headers and signed receipts.
          </p>
        </section>

        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            3. SSRF Protection &amp; Pinned Upstream Origins
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            All upstream egress is strictly allowlisted to audited HTTPS provider origins with
            redirect-following disabled on sensitive credential exchanges and private/link-local
            IP ranges rejected. User-supplied inputs cannot redirect gateway traffic to arbitrary
            hosts.
          </p>
        </section>

        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            4. Key Hashing, AES-256-GCM Vault &amp; Build Scrubbing
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            Wireseal API keys (<code className="font-mono text-foreground">wsl_live_...</code>) are
            shown once at creation and stored strictly as SHA-256 hashes. Stored provider
            credentials use authenticated AES-256-GCM encryption with per-record IVs, and our
            Cloudflare OpenNext build pipeline enforces an automated environment scrubber so server
            secrets are never bundled into static or Worker build artifacts.
          </p>
        </section>

        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            5. Vulnerability Reporting
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            If you discover a cryptographic flaw, authentication bypass, or credential-handling
            issue, please report it responsibly with minimal reproduction steps to{' '}
            <a
              dir="ltr"
              href="mailto:security@wireseal.dev"
              className="font-mono text-foreground underline underline-offset-4"
            >
              security@wireseal.dev
            </a>{' '}
            before public disclosure. Never include live production keys or personal secrets in
            reports.
          </p>
        </section>
      </article>
    </div>
  );
}
