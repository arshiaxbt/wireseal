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
    <div className="mx-auto w-full max-w-3xl space-y-6 p-5 sm:p-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />

      <header className="space-y-1.5">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-verified">
          Open-Core Infrastructure · V5.0
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          About Wireseal
        </h1>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Cryptographically verifiable, truly $0.00 recurring AI routing built for developers,
          researchers, and autonomous coding agents.
        </p>
      </header>

      <article className="divide-y divide-border rounded-2xl border border-border bg-surface backdrop-blur-xl">
        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">1. Why Wireseal Exists</h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            Free AI tiers are fragmented across dozens of developer consoles, frequently rate-limited,
            and vulnerable to silent model downgrades or unannounced quantization swaps. Wireseal
            unifies {PROVIDER_COUNT} recurring zero-credit-card providers and {TOTAL_MODELS} verified
            2026 models behind a single OpenAI, Anthropic, Responses, and MCP gateway — with strict
            Zero-Silent-Fallback on bare model IDs and opt-in cross-provider Never-Stop failover.
          </p>
        </section>

        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            2. User-Owned Free Quotas &amp; 0% BYOK Markup
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            Wireseal never resells tokens, never charges a BYOK surcharge (0% markup forever), and
            never pools operator-funded API keys. Every inference request executes using your own
            1-Click OAuth PKCE sessions, AES-256-GCM encrypted BYOK free-tier keys, or optional
            zero-signup community cloud pools (AI Horde and BlockRun). The entire
            stack self-hosts on Cloudflare Workers Free and Neon Serverless Postgres Free for $0/month
            up to ~48,000 requests/day.
          </p>
        </section>

        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            3. Independent Cryptographic Verification
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            Every gateway response is sealed with a digest-only Ed25519 receipt containing zero prompt
            plaintext. Persisted receipts (1% default sample, 100% of incidents, or 100% when passing{' '}
            <code className="font-mono text-foreground">X-Wireseal-Persist-Receipt: true</code>)
            compact on a 15-minute cadence (up to 500 receipts per batch) into an RFC 6962 C2SP{' '}
            <code className="font-mono text-foreground">tlog-tiles</code> Merkle transparency log that
            anyone can audit offline in the browser at{' '}
            <Link href="/verify" className="text-foreground underline underline-offset-4">
              /verify
            </Link>{' '}
            or with the Apache-2.0 <code className="font-mono text-foreground">wireseal-verify</code>{' '}
            CLI.
          </p>
        </section>

        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            4. Hybrid Open-Core Licensing &amp; Governance
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            The Wireseal gateway, verifier, web portal, and database schema are open-source under{' '}
            <strong className="text-foreground">AGPL-3.0-only</strong>. All client SDKs (
            <code className="font-mono text-foreground">@wireseal/sdk</code>, Python{' '}
            <code className="font-mono text-foreground">wireseal</code>), shared protocol definitions,
            and the offline verifier CLI are permissively licensed under{' '}
            <strong className="text-foreground">Apache-2.0</strong>. Full source code is publicly
            inspectable at{' '}
            <a
              href="https://github.com/arshiaxbt/wireseal"
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline underline-offset-4"
            >
              github.com/arshiaxbt/wireseal
            </a>
            .
          </p>
        </section>
      </article>

      <div className="flex flex-wrap gap-3 text-xs">
        <Link href="/developers" className="text-verified hover:underline">
          Developer Portal →
        </Link>
        <Link href="/security" className="text-secondary-foreground hover:text-foreground hover:underline">
          Security Architecture →
        </Link>
        <Link href="/contact" className="text-secondary-foreground hover:text-foreground hover:underline">
          Contact &amp; Support →
        </Link>
      </div>
    </div>
  );
}
