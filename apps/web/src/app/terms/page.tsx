// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';

const TERMS_TITLE = 'Terms of Service — Zero-Card Gateway';
const TERMS_DESCRIPTION =
  'Terms of service for the Wireseal Zero-Operator-AI-Spend gateway, user-owned zero-card OAuth & BYOK credentials, fair-use rules & upstream provider ToS.';

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    {
      '@type': 'ListItem',
      position: 2,
      name: 'Terms of Service',
      item: 'https://wireseal.dev/terms',
    },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: TERMS_TITLE,
  description: TERMS_DESCRIPTION,
  alternates: {
    canonical: '/terms',
  },
  openGraph: {
    type: 'website',
    url: '/terms',
    siteName: 'Wireseal',
    title: `${TERMS_TITLE} · Wireseal`,
    description: TERMS_DESCRIPTION,
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Wireseal Terms of Service',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${TERMS_TITLE} · Wireseal`,
    description: TERMS_DESCRIPTION,
    images: ['/og-image.png'],
  },
};

export default function TermsPage() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-5 py-8 pb-16 sm:px-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />
      <header className="space-y-1.5 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
          Terms of Service
        </h1>
        <p className="text-xs text-muted-foreground">
          User-owned free gateway access, upstream compliance, and fair-use rules.
        </p>
      </header>

      <article className="divide-y divide-border">
        <section className="space-y-1.5 py-5 first:pt-0">
          <h2 className="text-sm font-semibold text-foreground">Zero-Card User-Owned Gateway</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Wireseal is a routing and verification proxy with zero operator-funded inference spend. Every call runs on your own OAuth sessions or personal free-tier API keys — Wireseal never resells tokens or bills a card.
          </p>
        </section>

        <section className="space-y-2 py-5">
          <h2 className="text-sm font-semibold text-foreground">Upstream Provider Compliance</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            You are responsible for following the terms, regional rules, and quotas of each upstream provider you connect:
          </p>
          <ul className="max-w-[68ch] list-disc space-y-1.5 ps-5 text-xs leading-relaxed text-secondary-foreground">
            <li><strong className="font-medium text-foreground">1-Click OAuth</strong> (OpenRouter, Kilo, BazaarLink, OrcaRouter, Cloudflare, Kado): subject to each provider&apos;s recurring free-tier quotas.</li>
            <li><strong className="font-medium text-foreground">Zero-Signup Remote Pools</strong> (AI Horde, BlockRun, Kilo Gateway): non-ZDR volunteer/community GPUs; do not send private PII (auto-blocked under <code className="font-mono text-foreground">:zdr</code>).</li>
            <li><strong className="font-medium text-foreground">Non-ZDR &amp; Ad/Data-Funded Pools</strong> (CoArena, Kado, TokenHarbor, Zro, Kitani, etc.): require explicit opt-in and are strictly excluded under <code className="font-mono text-foreground">:zdr</code>.</li>
            <li><strong className="font-medium text-foreground">Non-Commercial &amp; Regional Tiers</strong> (NVIDIA NIM, Cohere, ElevenLabs, Cartesia, Fish Audio, AMD ROCm, ModelScope, Google AI Studio, Harvard): subject to non-commercial or regional eligibility rules.</li>
            <li><strong className="font-medium text-foreground">ZDR Cloud Pools</strong> (Groq, Cloudflare, Vaaya, CLōD, Nous, Munito, TokenRouter, Merkium, Synap402, Moondream): zero-training free tiers under published hard-stop limits.</li>
          </ul>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Honest Errors &amp; No Warranty</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Wireseal returns transparent upstream errors (<code className="font-mono text-foreground">429</code>, <code className="font-mono text-foreground">503</code>, <code className="font-mono text-foreground">422</code>) with zero silent model swaps unless you opt into failover. Provided as-is without third-party uptime guarantees.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Fair Use &amp; Abuse</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Automated account farming, Turnstile/rate-limit evasion, or SSRF attempts result in immediate key revocation. See <Link href="/security" className="text-foreground underline underline-offset-4">/security</Link>.
          </p>
        </section>
      </article>
    </div>
  );
}
