// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ALL_MODELS,
  MAX_ACTIVE_KEYS_PER_USER,
  MAX_KEYS_MINTED_PER_HOUR,
  MAX_COMBO_STEPS,
  MAX_CREDENTIALS_PER_USER,
  MAX_USER_ROUTING_PRESETS,
  PROVIDER_LIST,
} from '@wireseal/shared/models';
import { DECISION_MODELS, MEDIA_MODELS } from '@wireseal/shared/media-models';
import { OG_IMAGE_URL } from '@/lib/seo-constants';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const PROVIDER_COUNT = PROVIDER_LIST.length;

const PRICING_TITLE = 'Pricing — $0.00 Gateway & 0% BYOK Markup';
const PRICING_DESCRIPTION = `Wireseal is $0.00/month with 0% BYOK markup across ${TOTAL_MODELS} verified free models and ${PROVIDER_COUNT} zero-card providers. Advance notice before any fee change.`;

const PRICING_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
        { '@type': 'ListItem', position: 2, name: 'Pricing', item: 'https://wireseal.dev/pricing' },
      ],
    },
    {
      '@type': 'SoftwareApplication',
      name: 'Wireseal Free AI API Gateway',
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'Web, Linux, macOS, Windows',
      url: 'https://wireseal.dev/pricing',
      isAccessibleForFree: true,
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock',
      },
    },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: PRICING_TITLE,
  description: PRICING_DESCRIPTION,
  alternates: {
    canonical: '/pricing',
  },
  openGraph: {
    type: 'website',
    url: '/pricing',
    siteName: 'Wireseal',
    title: `${PRICING_TITLE} · Wireseal`,
    description: PRICING_DESCRIPTION,
    images: [
      {
        url: OG_IMAGE_URL,
        width: 1200,
        height: 630,
        alt: 'Wireseal Pricing — $0.00 Gateway & 0% BYOK Markup',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${PRICING_TITLE} · Wireseal`,
    description: PRICING_DESCRIPTION,
    images: [OG_IMAGE_URL],
  },
};

export default function PricingPage() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-5 py-8 pb-16 sm:px-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: PRICING_JSON_LD }}
      />

      <header className="space-y-2 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
          Pricing &amp; Zero-Fee Policy
        </h1>
        <p className="max-w-[68ch] text-xs leading-relaxed text-muted-foreground sm:text-sm">
          Wireseal is <strong className="text-foreground">$0.00/month</strong> with{' '}
          <strong className="text-verified">0% BYOK markup</strong> and zero credit card required.
          Advance notice will be provided before any fee policy change.
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
          <Link
            href="/keys"
            prefetch={false}
            className="inline-flex min-h-9 items-center rounded-full bg-primary px-4 font-semibold text-primary-foreground transition-opacity hover:opacity-90"
          >
            Mint Free Key ($0.00)
          </Link>
          <Link
            href="/models"
            prefetch={false}
            className="inline-flex min-h-9 items-center rounded-full border border-border px-4 font-medium text-foreground transition-colors hover:border-border-strong"
          >
            Browse Models
          </Link>
        </div>
      </header>

      <section className="grid gap-4 sm:grid-cols-2" aria-label="Wireseal plans">
        <article className="space-y-3 rounded-xl border border-border bg-surface p-5">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold text-foreground">Hosted Public Gateway</h2>
            <span dir="ltr" className="font-mono text-sm font-semibold text-verified">
              $0.00 / mo
            </span>
          </div>
          <p className="text-xs leading-relaxed text-secondary-foreground">
            Use 1-Click OAuth, encrypted BYOK keys (up to {MAX_CREDENTIALS_PER_USER} slots),
            zero-signup cloud pools, or stateless <code className="font-mono text-foreground">X-Provider-Key</code> headers.
          </p>
          <ul className="space-y-1.5 text-xs text-secondary-foreground">
            <li>• <strong className="text-foreground">0% BYOK markup</strong> ($0.00 fee)</li>
            <li>• <strong className="text-foreground">{TOTAL_MODELS}</strong> models ({ALL_MODELS.length} LLMs, {MEDIA_MODELS.length - DECISION_MODELS.length} Media, {DECISION_MODELS.length} Decision) across <strong className="text-foreground">{PROVIDER_COUNT}</strong> providers</li>
            <li>• <strong className="text-foreground">{MAX_ACTIVE_KEYS_PER_USER}</strong> active scoped keys ({MAX_KEYS_MINTED_PER_HOUR} new keys per hour, 1–120 RPM) · <strong className="text-foreground">{MAX_USER_ROUTING_PRESETS}</strong> custom combos ({MAX_COMBO_STEPS} steps)</li>
            <li>• Ed25519 receipts, C2SP Merkle log, <code className="font-mono">:zdr</code>, <code className="font-mono">:redact</code>, <code className="font-mono">:online</code>, <code className="font-mono">:cache</code></li>
          </ul>
        </article>

        <article className="space-y-3 rounded-xl border border-border bg-surface p-5">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold text-foreground">Self-Hosted Open Core</h2>
            <span dir="ltr" className="font-mono text-sm font-semibold text-foreground">
              AGPL-3.0 / Apache-2.0
            </span>
          </div>
          <p className="text-xs leading-relaxed text-secondary-foreground">
            Deploy gateway, verifier, and portal on your own Cloudflare Workers &amp; Neon Postgres
            free tiers (~48K req/day).
          </p>
          <ul className="space-y-1.5 text-xs text-secondary-foreground">
            <li>• Gateway &amp; portal: <strong className="text-foreground">AGPL-3.0-only</strong></li>
            <li>• TypeScript &amp; Python SDKs + CLI: <strong className="text-foreground">Apache-2.0</strong></li>
            <li>• No enterprise paywalls or feature gates</li>
            <li>• Offline verification via <code className="font-mono">npx wireseal-verify</code></li>
          </ul>
        </article>
      </section>

      <section className="space-y-3 border-t border-border pt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            Gateway Comparison
          </h2>
          <Link
            href="/compare"
            prefetch={false}
            className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            All comparisons →
          </Link>
        </div>
        <div
          className="overflow-x-auto rounded-lg border border-border"
          tabIndex={0}
          role="region"
          aria-label="Wireseal vs OpenRouter and LiteLLM pricing comparison"
        >
          <table className="w-full min-w-[520px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border bg-surface font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-2.5 text-start font-medium">Capability</th>
                <th className="px-4 py-2.5 text-start font-semibold text-verified">Wireseal</th>
                <th className="px-4 py-2.5 text-start font-medium">OpenRouter</th>
                <th className="px-4 py-2.5 text-start font-medium">LiteLLM</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              <tr>
                <th scope="row" className="px-4 py-2.5 text-start font-medium text-foreground">
                  BYOK Markup
                </th>
                <td className="px-4 py-2.5 font-medium text-verified">
                  0% ($0.00)
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  5% fee above 1M req/mo
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  Self-hosted / paid enterprise
                </td>
              </tr>
              <tr>
                <th scope="row" className="px-4 py-2.5 text-start font-medium text-foreground">
                  Live Web Search (<code className="font-mono">:online</code>)
                </th>
                <td className="px-4 py-2.5 font-medium text-verified">Included ($0.00)</td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  $4 per 1,000 search results
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">External tool integration</td>
              </tr>
              <tr>
                <th scope="row" className="px-4 py-2.5 text-start font-medium text-foreground">
                  Zero-Card Providers
                </th>
                <td className="px-4 py-2.5 font-medium text-verified">
                  {PROVIDER_COUNT} recurring pools + failover
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  1 aggregator (50 RPD at $0)
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">DIY credentials</td>
              </tr>
              <tr>
                <th scope="row" className="px-4 py-2.5 text-start font-medium text-foreground">
                  Cryptographic Proof
                </th>
                <td className="px-4 py-2.5 font-medium text-verified">
                  Ed25519 receipts + C2SP Merkle log
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">None</td>
                <td className="px-4 py-2.5 text-muted-foreground">None</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2 border-t border-border pt-6 text-xs text-secondary-foreground">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">Zero-Fee Policy</h2>
          <a href="/pricing.md" className="font-mono text-[11px] text-muted-foreground hover:text-foreground hover:underline">
            /pricing.md →
          </a>
        </div>
        <p className="max-w-[68ch] leading-relaxed">
          Inference runs on your own connected free-tier quotas or explicit zero-signup pools.
          Review our{' '}
          <Link href="/terms" prefetch={false} className="text-foreground underline underline-offset-4">
            Terms of Service
          </Link>{' '}
          and{' '}
          <Link href="/privacy" prefetch={false} className="text-foreground underline underline-offset-4">
            Privacy Policy
          </Link>{' '}
          before production use.
        </p>
      </section>

      <section
        id="support"
        className="space-y-2 border-t border-border pt-6 text-xs text-secondary-foreground"
      >
        <h2 className="text-sm font-semibold text-foreground">
          Commercial License &amp; Hosting Support
        </h2>
        <p className="max-w-[68ch] leading-relaxed">
          Need to embed the <code className="font-mono text-foreground">AGPL-3.0-only</code>{' '}
          gateway inside closed-source software, or want a commercial SLA? Contact{' '}
          <a
            href="mailto:support@wireseal.dev"
            className="text-foreground underline underline-offset-4"
          >
            support@wireseal.dev
          </a>
          .
        </p>
        <p className="max-w-[68ch] leading-relaxed">
          Optional crypto support to help cover Cloudflare Workers &amp; Postgres hosting (ETH /
          USDC on Ethereum, Base, or Arbitrum):{' '}
          <code dir="ltr" className="font-mono text-foreground">
            0xarshia.eth
          </code>{' '}
          <span dir="ltr" className="font-mono text-[11px] text-muted-foreground break-all">
            (0xcd0b67a61e5e8f4616c19e421e929813b6d947df)
          </span>
        </p>
      </section>
    </div>
  );
}
