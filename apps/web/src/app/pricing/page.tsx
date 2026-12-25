// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ALL_MODELS,
  MAX_COMBO_STEPS,
  MAX_CREDENTIALS_PER_USER,
  MAX_USER_ROUTING_PRESETS,
  PROVIDER_LIST,
} from '@wireseal/shared/models';
import { DECISION_MODELS, MEDIA_MODELS } from '@wireseal/shared/media-models';
import { OG_IMAGE_URL } from '@/lib/seo-constants';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const PROVIDER_COUNT = PROVIDER_LIST.length;

const PRICING_TITLE = 'Pricing — $0.00 Gateway & 0% BYOK Markup (Dec 2026 Policy)';
const PRICING_DESCRIPTION = `Wireseal is $0.00/month with 0% BYOK markup as of Dec 2026 across ${TOTAL_MODELS} verified free models and ${PROVIDER_COUNT} zero-card providers. Advance notice before any fee change.`;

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
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
            Pricing &amp; Zero-Fee Policy
          </h1>
          <span className="font-mono text-[11px] text-muted-foreground">
            Policy verified: Dec 25, 2026
          </span>
        </div>
        <p className="max-w-[68ch] text-xs leading-relaxed text-muted-foreground sm:text-sm">
          As of Dec 2026, Wireseal is <strong className="text-foreground">$0.00/month</strong> with{' '}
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
            Browse {TOTAL_MODELS} Models
          </Link>
          <a
            href="/pricing.md"
            className="inline-flex min-h-9 items-center font-mono text-[11px] text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            /pricing.md (Markdown)
          </a>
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
            Run on your own 1-Click OAuth sessions, AES-256-GCM BYOK keys (up to{' '}
            {MAX_CREDENTIALS_PER_USER} slots), zero-signup remote cloud pools, or stateless{' '}
            <code className="font-mono text-foreground">X-Provider-Key</code> headers.
          </p>
          <ul className="space-y-1.5 text-xs text-secondary-foreground">
            <li>• <strong className="text-foreground">0% BYOK markup</strong> (as of Dec 2026)</li>
            <li>• <strong className="text-foreground">{TOTAL_MODELS}</strong> models ({ALL_MODELS.length} LLMs + {MEDIA_MODELS.length - DECISION_MODELS.length} Multimodal + {DECISION_MODELS.length} Decision)</li>
            <li>• <strong className="text-foreground">{PROVIDER_COUNT}</strong> recurring zero-card providers</li>
            <li>• Up to <strong className="text-foreground">25</strong> scoped <code className="font-mono">wsl_live_</code> keys (1–120 RPM)</li>
            <li>• Up to <strong className="text-foreground">{MAX_USER_ROUTING_PRESETS}</strong> custom combos ({MAX_COMBO_STEPS} steps each)</li>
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
            Deploy the complete gateway, verifier, and portal on your own Cloudflare Workers &amp;
            Neon Postgres account (~48,000 req/day on free infrastructure tiers).
          </p>
          <ul className="space-y-1.5 text-xs text-secondary-foreground">
            <li>• Server &amp; web portal: <strong className="text-foreground">AGPL-3.0-only</strong></li>
            <li>• SDKs (<code className="font-mono">@wireseal/sdk</code>, Python <code className="font-mono">wireseal</code>) &amp; CLI: <strong className="text-foreground">Apache-2.0</strong></li>
            <li>• Zero vendor lock-in or enterprise paywall modules</li>
            <li>• Offline receipt verification via <code className="font-mono">npx wireseal-verify</code></li>
          </ul>
        </article>
      </section>

      <section className="space-y-3 border-t border-border pt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            Gateway Comparison (Dec 2026)
          </h2>
          <Link
            href="/compare"
            prefetch={false}
            className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            All 10 comparisons →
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
                  0% (Dec 2026 policy; $0.00)
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  5% fee above 1M req/mo (Dec 2026)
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
        <h2 className="text-sm font-semibold text-foreground">Policy &amp; Related Links</h2>
        <p className="max-w-[68ch] leading-relaxed">
          Wireseal operates under a Zero-Operator-AI-Spend model: inference runs strictly on your own
          connected free-tier quotas or explicit zero-signup pools. Review our{' '}
          <Link href="/terms" prefetch={false} className="text-foreground underline underline-offset-4">
            Terms of Service
          </Link>{' '}
          and{' '}
          <Link href="/privacy" prefetch={false} className="text-foreground underline underline-offset-4">
            Privacy Policy
          </Link>{' '}
          before production deployment.
        </p>
        <div className="flex flex-wrap gap-4 pt-2">
          <Link href="/models" prefetch={false} className="text-verified hover:underline">
            Explore {TOTAL_MODELS} Models →
          </Link>
          <Link href="/providers" prefetch={false} className="text-secondary-foreground hover:text-foreground hover:underline">
            {PROVIDER_COUNT} Zero-Card Providers →
          </Link>
          <Link href="/connect" prefetch={false} className="text-secondary-foreground hover:text-foreground hover:underline">
            Connect SDK &amp; MCP →
          </Link>
          <Link href="/keys" prefetch={false} className="text-secondary-foreground hover:text-foreground hover:underline">
            Manage API Keys →
          </Link>
          <a href="/pricing.md" className="font-mono text-muted-foreground hover:text-foreground hover:underline">
            /pricing.md →
          </a>
        </div>
      </section>
    </div>
  );
}
