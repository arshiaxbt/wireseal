// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { OG_IMAGE_URL } from '@/lib/seo-constants';

const TERMS_TITLE = 'Terms of Service — Zero-Card Gateway';
const TERMS_DESCRIPTION =
  'Terms of service for the Wireseal Zero-Operator-AI-Spend gateway, virtual-key vs public access, regional/non-commercial upstream rules & dated pricing.';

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
        url: OG_IMAGE_URL,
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
    images: [OG_IMAGE_URL],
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
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
            Terms of Service
          </h1>
          <span className="font-mono text-[11px] text-muted-foreground">
            Effective Date: December 25, 2026
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          User-owned free gateway access, virtual-key vs public catalog boundaries, upstream compliance, and fair-use rules.
        </p>
      </header>

      <article className="divide-y divide-border">
        <section className="space-y-1.5 py-5 first:pt-0">
          <h2 className="text-sm font-semibold text-foreground">Zero-Card User-Owned Gateway &amp; Dated Fee Policy</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Wireseal is a routing and verification proxy with zero operator-funded inference spend. Every inference call runs on your own OAuth sessions, personal free-tier API keys, or explicitly enabled zero-signup community pools — Wireseal never resells tokens or bills a card. As of Dec 2026, Wireseal is $0.00 with 0% BYOK markup; advance notice will be provided before any fee policy change.
          </p>
        </section>

        <section className="space-y-2 py-5">
          <h2 className="text-sm font-semibold text-foreground">Account, Virtual-Key &amp; Zero-Signup Pool Paths</h2>
          <ul className="max-w-[68ch] list-disc space-y-1.5 ps-5 text-xs leading-relaxed text-secondary-foreground">
            <li>
              <strong className="font-medium text-foreground">Zero-Auth Public Endpoints:</strong> Discovery, live catalog, status, observatory, JWKS, C2SP Merkle checkpoints, and documentation MCP (<code className="font-mono text-foreground">/docs/mcp</code>) require no account or API key.
            </li>
            <li>
              <strong className="font-medium text-foreground">Virtual Keys &amp; Gateway Inference:</strong> Executing inference through <code className="font-mono text-foreground">/v1/*</code> or <code className="font-mono text-foreground">/mcp</code> requires signing in at <Link href="/keys" className="text-foreground underline underline-offset-4">/keys</Link> to mint a Scoped Virtual Key (<code className="font-mono text-foreground">wsl_live_...</code>) for rate-limit and abuse isolation. Zero-signup remote pools (AI Horde, BlockRun, Kilo Gateway) require no upstream provider registration, though routing them through Wireseal&apos;s gateway still uses your <code className="font-mono text-foreground">wsl_live_</code> virtual key (or you may call those upstreams directly).
            </li>
          </ul>
        </section>

        <section className="space-y-2 py-5">
          <h2 className="text-sm font-semibold text-foreground">Upstream Provider Compliance, Regional &amp; Non-Commercial Rules</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            You are responsible for complying with the terms of service, regional eligibility, and non-commercial evaluation restrictions of each upstream provider you connect:
          </p>
          <ul className="max-w-[68ch] list-disc space-y-1.5 ps-5 text-xs leading-relaxed text-secondary-foreground">
            <li><strong className="font-medium text-foreground">1-Click OAuth</strong> (OpenRouter, Kilo, BazaarLink, OrcaRouter, Cloudflare, Kado): subject to each provider&apos;s recurring free-tier quotas (for example, OpenRouter&apos;s $0 tier caps free models at 50 RPD and charges a 5% BYOK fee above $25,000/mo in list-price inference for Standard/Business — custom Enterprise — as of Dec 2026).</li>
            <li><strong className="font-medium text-foreground">Zero-Signup Remote Pools</strong> (AI Horde, BlockRun, Kilo Gateway): non-ZDR volunteer/community GPUs; do not send private PII (auto-blocked under <code className="font-mono text-foreground">:zdr</code>).</li>
            <li><strong className="font-medium text-foreground">Non-ZDR &amp; Ad/Data-Funded Pools</strong> (CoArena, Kado, TokenHarbor, Zro, Kitani, etc.): require explicit opt-in and are strictly excluded under <code className="font-mono text-foreground">:zdr</code>.</li>
            <li><strong className="font-medium text-foreground">Non-Commercial &amp; Regional Restrictions</strong> (NVIDIA NIM, Cohere Trial, ElevenLabs, Cartesia, Fish Audio, AMD Token Factory, ModelScope, SiliconFlow, Google AI Studio, Harvard FreeInference): many free tiers restrict usage to non-commercial evaluation, personal projects, or specific supported regions/countries and export-control jurisdictions. Verify eligibility on the upstream console before production or commercial deployment.</li>
            <li>
              <strong className="font-medium text-foreground">ZDR Cloud Pools</strong> (Groq, Cloudflare, Vaaya, CLōD, Nous, Munito, TokenRouter, Merkium, Synap402, Moondream): zero-training free tiers under published hard-stop limits. On Groq Free, verify data-logging settings in{' '}
              <a
                href="https://console.groq.com/settings/data-controls"
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground underline underline-offset-4"
              >
                Groq Data Controls
              </a>.
            </li>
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
            Automated account farming, Turnstile/rate-limit evasion, or SSRF attempts result in immediate key revocation. See <Link href="/security" className="text-foreground underline underline-offset-4">/security</Link> and <Link href="/privacy" className="text-foreground underline underline-offset-4">/privacy</Link>.
          </p>
        </section>
      </article>
    </div>
  );
}
