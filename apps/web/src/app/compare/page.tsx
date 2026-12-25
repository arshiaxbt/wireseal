// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight, ChevronRight, KeyRound } from 'lucide-react';
import {
  buildArticleGraphJsonLd,
  buildSeoMetadata,
  SEO_UPDATED_LABEL,
  type SeoFaqItem,
} from '@/lib/seo-guides-data';
import { ALL_COMPARE_PAGES } from './compare-catalog';

const COMPARE_INDEX_TITLE = 'AI Gateway Comparisons — OpenRouter, LiteLLM & More';
const COMPARE_INDEX_DESCRIPTION =
  'Compare Wireseal against 10 AI gateways — OpenRouter, LiteLLM, Cloudflare AI Gateway, Vercel AI Gateway, Helicone, Kilo, Requesty, Portkey, One API & Bifrost.';

export const metadata: Metadata = buildSeoMetadata({
  title: COMPARE_INDEX_TITLE,
  description: COMPARE_INDEX_DESCRIPTION,
  canonicalPath: '/compare',
  ogImageAlt: 'Wireseal AI Gateway Comparisons — 10 Gateways Compared',
  keywords: [
    'OpenRouter alternative',
    'LiteLLM alternative',
    'Cloudflare AI Gateway vs Wireseal',
    'Vercel AI Gateway alternative',
    'Helicone vs Wireseal',
    'Kilo Gateway vs Wireseal',
    'One API alternative',
    'Bifrost vs Wireseal',
    'Requesty vs Wireseal',
    'Portkey alternative',
    'free AI API gateway comparison',
  ],
});

const COMPARE_INDEX_FAQS: readonly SeoFaqItem[] = [
  {
    question: 'What makes Wireseal different from other AI gateways?',
    answer:
      'Wireseal is an open-source edge gateway built specifically for recurring zero-card free-tier stacking at 0% BYOK markup, signing every response with Ed25519 receipts compacted every 15 min into an RFC 6962 C2SP Merkle log, plus fail-closed :zdr (HTTP 422) and RAM-only :redact secret scrubbing.',
  },
  {
    question: 'When should I choose a competitor instead of Wireseal?',
    answer:
      'Choose OpenRouter, Vercel AI Gateway, Kilo, or Requesty for prepaid wallets across commercial paid models; choose LiteLLM, One API, or Bifrost for self-hosted VPC/Kubernetes proxies with custom billing; choose Helicone, Portkey, or Cloudflare AI Gateway for persistent prompt logging and enterprise compliance contracts.',
  },
  {
    question: 'Can I use OpenRouter, Cloudflare Workers AI, Kilo Gateway, or Requesty inside Wireseal?',
    answer:
      'Yes. Wireseal integrates OpenRouter, Cloudflare Workers AI, and Kilo Gateway via 1-Click OAuth and Requesty Free via AES-256-GCM BYOK in /keys, allowing all of them to stack alongside other zero-card providers under :never-stop failover.',
  },
];

export default function CompareIndexPage() {
  const jsonLd = buildArticleGraphJsonLd({
    canonicalPath: '/compare',
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'Compare', path: '/compare' },
    ],
    headline: COMPARE_INDEX_TITLE,
    description: COMPARE_INDEX_DESCRIPTION,
    faqs: COMPARE_INDEX_FAQS,
  });

  return (
    <div className="mx-auto w-full max-w-[1360px] space-y-9 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* Breadcrumb & Updated Stamp */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5 text-xs">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          <Link href="/" className="transition-colors hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            Compare Gateways
          </span>
        </nav>

        <span className="font-mono text-[11px] text-muted-foreground">
          Updated {SEO_UPDATED_LABEL}
        </span>
      </div>

      {/* Header (clean Wireseal 3C Ledger — zero Answer-First box or kicker chips) */}
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
            AI Gateway Comparisons
          </h1>
          <p className="max-w-2xl text-xs text-muted-foreground sm:text-sm">
            Side-by-side audits of Wireseal against {ALL_COMPARE_PAGES.length} gateways across BYOK markup, recurring zero-card free pools, cryptographic receipts, and privacy modifiers.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Link
            href="/keys"
            className="cta-glint instrument-press inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-95"
          >
            <KeyRound className="size-3.5" aria-hidden="true" />
            <span>Get Free Key</span>
          </Link>
          <Link
            href="/free-ai-api"
            className="instrument-press inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border px-3.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface"
          >
            <span>All Free APIs</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>
      </header>

      {/* Master Summary Comparison Table */}
      <section aria-labelledby="master-table-heading" className="space-y-4">
        <h2 id="master-table-heading" className="text-base font-semibold text-foreground">
          Gateway Comparison Matrix
        </h2>

        <div className="overflow-x-auto border-y border-border">
          <table className="w-full min-w-[820px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-3 text-start font-medium">Gateway</th>
                <th className="px-3 py-2.5 text-start font-medium">BYOK Fee</th>
                <th className="px-3 py-2.5 text-start font-medium">$0 Free Tier</th>
                <th className="px-3 py-2.5 text-start font-medium">Crypto Receipts</th>
                <th className="px-3 py-2.5 text-start font-medium">Privacy &amp; Modifiers</th>
                <th className="py-2.5 ps-3 text-start font-medium">Best Fit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              <tr className="bg-verified-bg/30">
                <td className="whitespace-nowrap py-3.5 pe-3">
                  <span className="font-semibold text-foreground">Wireseal (v5.1)</span>
                  <span className="ms-1.5 rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] text-verified">
                    AGPL / Apache
                  </span>
                </td>
                <td className="whitespace-nowrap px-3 py-3.5 font-mono font-semibold text-verified">
                  0% (Dec 2026 policy)
                </td>
                <td className="px-3 py-3.5 text-foreground">
                  Zero-card recurring pools + auto-failover
                </td>
                <td className="whitespace-nowrap px-3 py-3.5 font-mono text-verified">
                  Ed25519 + 15m C2SP
                </td>
                <td className="px-3 py-3.5 font-mono text-[11px] text-foreground">
                  :zdr (422), :redact, :compact, :cache, :online
                </td>
                <td className="py-3.5 ps-3 text-secondary-foreground">
                  Zero-card free stacking, 0% BYOK, verified receipts &amp; zero-ops edge
                </td>
              </tr>

              {ALL_COMPARE_PAGES.map((comp) => (
                <tr key={comp.slug} className="transition-colors hover:bg-surface">
                  <td className="whitespace-nowrap py-3.5 pe-3">
                    <Link
                      href={`/compare/${comp.slug}`}
                      className="font-semibold text-foreground underline decoration-border underline-offset-4 hover:text-verified"
                    >
                      {comp.competitor}
                    </Link>
                  </td>
                  <td className="px-3 py-3.5 text-secondary-foreground">
                    {comp.masterSummary.byokFee}
                  </td>
                  <td className="px-3 py-3.5 text-secondary-foreground">
                    {comp.masterSummary.freeTierCeiling}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3.5 font-mono text-muted-foreground">
                    {comp.masterSummary.cryptoReceipts}
                  </td>
                  <td className="px-3 py-3.5 text-secondary-foreground">
                    {comp.masterSummary.privacyModifiers}
                  </td>
                  <td className="py-3.5 ps-3 text-muted-foreground">
                    {comp.masterSummary.bestFor}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="text-[11px] leading-relaxed text-muted-foreground">
          As of Dec 2026, Wireseal is $0.00 with 0% BYOK markup; advance notice provided before any fee policy change. Verified Pricing &amp; Specification Sources:{' '}
          <a
            href="https://openrouter.ai/docs/faq#credits-and-fees"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-4 hover:text-foreground"
          >
            OpenRouter Fees &amp; BYOK FAQ
          </a>
          {' · '}
          <a
            href="https://docs.litellm.ai/docs/proxy/quick_start"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-4 hover:text-foreground"
          >
            LiteLLM Enterprise Docs
          </a>
          {' · '}
          <a
            href="https://docs.requesty.ai/"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-4 hover:text-foreground"
          >
            Requesty Documentation
          </a>
          {' · '}
          <a
            href="https://portkey.ai/docs"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-4 hover:text-foreground"
          >
            Portkey Pricing
          </a>
          {' · '}
          <a
            href="https://github.com/arshiaxbt/wireseal/blob/main/LICENSE"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-4 hover:text-foreground"
          >
            Wireseal License (0% Markup)
          </a>
          {' · '}
          <a
            href="https://datatracker.ietf.org/doc/html/rfc6962"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-4 hover:text-foreground"
          >
            IETF RFC 6962
          </a>
          {' · '}
          <a
            href="https://c2sp.org/tlog-checkpoint"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-4 hover:text-foreground"
          >
            C2SP tlog-checkpoint
          </a>
        </p>
      </section>

      {/* Individual Deep-Dive Comparison Cards */}
      <section aria-labelledby="deep-dives-heading" className="space-y-4">
        <h2 id="deep-dives-heading" className="text-base font-semibold text-foreground">
          Side-by-Side Deep-Dive Comparisons
        </h2>

        <div className="grid grid-cols-1 gap-px border-y border-border bg-border md:grid-cols-2">
          {ALL_COMPARE_PAGES.map((comp) => (
            <Link
              key={comp.slug}
              href={`/compare/${comp.slug}`}
              className="group flex flex-col justify-between gap-4 bg-background p-5 transition-colors hover:bg-surface"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    {comp.competitorCategory}
                  </span>
                  <ArrowUpRight
                    className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-verified"
                    aria-hidden="true"
                  />
                </div>
                <h3 className="text-base font-semibold text-foreground group-hover:text-verified">
                  Wireseal vs {comp.competitor}
                </h3>
                <p className="text-xs leading-relaxed text-secondary-foreground">
                  {comp.metaDescription}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {comp.targetKeywords.slice(0, 3).map((kw) => (
                  <span
                    key={kw}
                    className="rounded border border-border bg-inset px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
                  >
                    {kw}
                  </span>
                ))}
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* Collapsible FAQ Section */}
      <section aria-labelledby="compare-faq-heading" className="space-y-3">
        <h2 id="compare-faq-heading" className="text-sm font-semibold text-foreground">
          FAQ
        </h2>
        <div className="divide-y divide-border border-y border-border">
          {COMPARE_INDEX_FAQS.map((faq) => (
            <details key={faq.question} className="group py-3.5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-foreground">
                <span>{faq.question}</span>
                <ChevronRight
                  className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
                  aria-hidden="true"
                />
              </summary>
              <p className="mt-2 max-w-[74ch] text-xs leading-relaxed text-secondary-foreground">
                {faq.answer}
              </p>
            </details>
          ))}
        </div>
      </section>

      {/* Related Hub Links */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-6 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-4">
          <Link href="/free-ai-api" className="hover:text-foreground">
            Free AI APIs
          </Link>
          <Link href="/providers" className="hover:text-foreground">
            All Providers
          </Link>
          <Link href="/observatory" className="hover:text-foreground">
            Live Observatory
          </Link>
          <Link href="/guides" className="hover:text-foreground">
            Developer Setup Guides
          </Link>
          <Link href="/verify" className="hover:text-foreground">
            Verify Ed25519 Receipts
          </Link>
        </div>
        <Link href="/keys" className="font-medium text-verified hover:underline">
          Start free at /keys →
        </Link>
      </footer>
    </div>
  );
}
