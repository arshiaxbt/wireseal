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
    <div className="mx-auto w-full max-w-3xl space-y-6 p-5 sm:p-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Terms of Service
        </h1>
        <p className="text-xs text-muted-foreground">
          User-owned free gateway access, upstream provider compliance, and fair-use boundaries.
        </p>
      </header>

      <article className="divide-y divide-border rounded-2xl border border-border bg-surface backdrop-blur-xl">
        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            1. Zero-Card Gateway &amp; User-Owned Credentials
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            Wireseal is a cryptographic routing and verification proxy that operates with zero
            operator-funded inference spend. Every API call executes strictly against your own
            connected OAuth sessions or personal free-tier API keys. Wireseal does not sell model
            tokens or bill a credit card.
          </p>
        </section>

        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            2. Upstream Provider Terms Responsibility
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            You remain solely responsible for complying with the terms of service, regional
            eligibility rules, and rate limits of each upstream provider you connect, including:
          </p>
          <ul className="max-w-[70ch] list-disc space-y-1 ps-5 text-xs leading-relaxed text-secondary-foreground">
            <li>
              <strong className="font-medium text-foreground">Google AI Studio:</strong> Free
              tier regional availability and prompt review policies.
            </li>
            <li>
              <strong className="font-medium text-foreground">NVIDIA NIM:</strong> Trial credits
              are restricted to non-commercial development, research, and prototyping.
            </li>
            <li>
              <strong className="font-medium text-foreground">Harvard FreeInference:</strong>{' '}
              Academic research logging terms (do not submit confidential or PII data).
            </li>
            <li>
              <strong className="font-medium text-foreground">AMD Token Factory &amp; ModelScope:</strong>{' '}
              Opt-in regional/SSO developer terms and KYC eligibility where applicable.
            </li>
            <li>
              <strong className="font-medium text-foreground">OpenRouter, Groq, Cloudflare, Kilo, Vaaya, CLōD &amp; others:</strong>{' '}
              Recurring free-tier quotas, acceptable-use policies, and non-commercial limits (Cohere Trial, ElevenLabs, Cartesia) where applicable.
            </li>
          </ul>
        </section>

        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            3. Honest Errors &amp; No Warranty
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            Wireseal pins requested models strictly and returns transparent upstream errors
            (<code className="font-mono text-foreground">429</code>,{' '}
            <code className="font-mono text-foreground">503</code>, or{' '}
            <code className="font-mono text-foreground">422</code>) rather than silently
            substituting another model unless you explicitly opt into a failover alias or custom
            combo. The service is provided as-is without uptime guarantees for third-party free
            tiers.
          </p>
        </section>

        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            4. Anti-Abuse &amp; Platform Protection
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            Automated account farming, circumventing Cloudflare Turnstile or rate limits,
            attempting SSRF against internal networks, or abusing shared edge infrastructure is
            prohibited and may result in immediate key revocation. See our{' '}
            <Link href="/security" className="text-foreground underline underline-offset-4">
              Security Architecture
            </Link>{' '}
            page for details on platform safeguards.
          </p>
        </section>
      </article>
    </div>
  );
}
