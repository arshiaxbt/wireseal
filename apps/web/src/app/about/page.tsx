// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { ALL_MODELS, PROVIDER_LIST } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const PROVIDER_COUNT = PROVIDER_LIST.length;

const ABOUT_TITLE = 'About Wireseal — Open-Core Verified AI Gateway';
const ABOUT_DESCRIPTION = `Open-source AGPL-3.0/Apache-2.0 AI gateway unifying ${PROVIDER_COUNT} zero-card $0.00 providers (${TOTAL_MODELS} models) with 0% BYOK markup, Ed25519 receipts & C2SP Merkle logs.`;

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    { '@type': 'ListItem', position: 2, name: 'About', item: 'https://wireseal.dev/about' },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: ABOUT_TITLE,
  description: ABOUT_DESCRIPTION,
  alternates: { canonical: '/about' },
  openGraph: {
    type: 'website',
    url: '/about',
    siteName: 'Wireseal',
    title: `${ABOUT_TITLE} · Wireseal`,
    description: ABOUT_DESCRIPTION,
    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: 'About Wireseal' }],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${ABOUT_TITLE} · Wireseal`,
    description: ABOUT_DESCRIPTION,
    images: ['/og-image.png'],
  },
};

export default function AboutPage() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-5 py-8 pb-16 sm:px-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />

      <header className="space-y-1.5 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
          About Wireseal
        </h1>
        <p className="text-xs text-muted-foreground">
          Open-source verified AI gateway unifying {PROVIDER_COUNT} recurring zero-card providers ({TOTAL_MODELS} models) at 0% markup.
        </p>
      </header>

      <article className="divide-y divide-border">
        <section className="space-y-1.5 py-5 first:pt-0">
          <h2 className="text-sm font-semibold text-foreground">Why Wireseal</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Free AI tiers are scattered, rate-limited, and prone to silent downgrades. Wireseal routes OpenAI, Anthropic, Responses, and MCP calls across {PROVIDER_COUNT} zero-card pools with strict model pinning and opt-in Never-Stop failover.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">User-Owned Quotas &amp; 0% Fee</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Wireseal never resells tokens or adds a BYOK surcharge. Every request runs on your own 1-Click OAuth sessions, AES-256-GCM encrypted BYOK keys, or zero-signup community pools (AI Horde, BlockRun).
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Cryptographic Verification</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Responses emit digest-only Ed25519 receipts (zero prompt plaintext) compacted every 15 min into an RFC 6962 C2SP Merkle log verifiable in{' '}
            <Link href="/verify" className="text-foreground underline underline-offset-4">/verify</Link>{' '}
            or offline via <code className="font-mono text-foreground">wireseal-verify</code>.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Open-Core Licensing</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Gateway, verifier, and web portal are <strong className="text-foreground">AGPL-3.0-only</strong>; SDKs (<code className="font-mono text-foreground">@wireseal/sdk</code>, Python <code className="font-mono text-foreground">wireseal</code>) and CLI are <strong className="text-foreground">Apache-2.0</strong>. Source:{' '}
            <a
              href="https://github.com/arshiaxbt/wireseal"
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline underline-offset-4"
            >
              github.com/arshiaxbt/wireseal
            </a>.
          </p>
        </section>
      </article>

      <div className="flex flex-wrap gap-4 border-t border-border pt-5 text-xs">
        <Link href="/developers" className="text-verified hover:underline">Developer Portal →</Link>
        <Link href="/security" className="text-secondary-foreground hover:text-foreground hover:underline">Security →</Link>
        <Link href="/contact" className="text-secondary-foreground hover:text-foreground hover:underline">Contact →</Link>
      </div>
    </div>
  );
}
