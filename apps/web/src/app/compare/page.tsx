// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight, CheckCircle2, ChevronRight, KeyRound, Scale } from 'lucide-react';
import {
  buildArticleGraphJsonLd,
  buildSeoMetadata,
  COMPARE_PAGES,
  getLiveCatalogStats,
  SEO_UPDATED_LABEL,
  type SeoFaqItem,
} from '@/lib/seo-guides-data';

const STATS = getLiveCatalogStats();

const COMPARE_INDEX_TITLE = 'AI Gateway Comparisons (2026) — OpenRouter & More';
const COMPARE_INDEX_DESCRIPTION = `Compare Wireseal vs OpenRouter, LiteLLM, Requesty & Portkey across BYOK fees, ${STATS.providerCount} zero-card free providers, Ed25519 receipts, ZDR & failover.`;

export const metadata: Metadata = buildSeoMetadata({
  title: COMPARE_INDEX_TITLE,
  description: COMPARE_INDEX_DESCRIPTION,
  canonicalPath: '/compare',
  ogImageAlt: 'Wireseal AI Gateway Comparisons — OpenRouter, LiteLLM, Requesty & Portkey',
  keywords: [
    'OpenRouter alternative',
    'LiteLLM alternative',
    'Requesty vs Wireseal',
    'Portkey alternative',
    'free AI API gateway comparison 2026',
  ],
});

const COMPARE_INDEX_FAQS: readonly SeoFaqItem[] = [
  {
    question: 'What makes Wireseal different from OpenRouter, LiteLLM, Requesty, and Portkey?',
    answer: `Wireseal is the only open-source edge gateway built strictly for $0.00 recurring zero-card free-tier stacking (${STATS.providerCount} providers, ${STATS.totalModels} verified 2026 models) at 0% BYOK markup forever, sealing every response with Ed25519 signatures compacted every 15 min into an RFC 6962 C2SP Merkle log plus fail-closed :zdr (HTTP 422) and RAM-only :redact secret scrubbing.`,
  },
  {
    question: 'When should I choose a competitor instead of Wireseal?',
    answer:
      'Choose OpenRouter or Requesty when you want one prepaid wallet for commercial paid models; choose LiteLLM for self-hosted enterprise Python/Kubernetes VPCs with AWS Bedrock/Vertex chargebacks and SSO; choose Portkey for commercial SOC 2/HIPAA managed SaaS contracts and a hosted Prompt Hub.',
  },
  {
    question: 'Can I use OpenRouter Free or Requesty Free inside Wireseal?',
    answer:
      'Yes. Wireseal integrates OpenRouter Free via 1-Click OAuth PKCE and Requesty Free via AES-256-GCM BYOK in /keys, allowing both free pools to stack seamlessly alongside 39 other zero-card providers under :never-stop failover.',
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
    <div className="mx-auto w-full max-w-5xl space-y-10 px-4 py-8 sm:px-6">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* Breadcrumb & Updated Stamp */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4 text-xs">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          <Link href="/" className="transition-colors hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            Compare Gateways
          </span>
        </nav>

        <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
          <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
          <span>Updated: {SEO_UPDATED_LABEL}</span>
        </span>
      </div>

      {/* Header & Answer-First Summary */}
      <header className="space-y-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded border border-verified-border bg-verified-bg px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-500">
              <Scale className="size-3" aria-hidden="true" />
              <span>2026 Feature &amp; Pricing Comparison</span>
            </span>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              Wireseal vs OpenRouter, LiteLLM, Requesty &amp; Portkey
            </h1>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href="/keys"
              className="cta-glint instrument-press inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground hover:opacity-95"
            >
              <KeyRound className="size-3.5" aria-hidden="true" />
              <span>Get Free Key</span>
            </Link>
            <Link
              href="/free-ai-api"
              className="instrument-press inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-transparent px-3.5 py-2.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface"
            >
              <span>All {STATS.providerCount} Free APIs</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <section
          aria-label="Answer-first comparison summary"
          className="space-y-3 rounded-xl border border-border bg-surface p-5"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <CheckCircle2 className="size-4 text-emerald-500" aria-hidden="true" />
            <span>Answer-First Summary</span>
          </div>
          <p className="text-sm leading-relaxed text-secondary-foreground">
            Every gateway below solves a distinct job.{' '}
            <strong className="font-semibold text-foreground">Wireseal</strong> wins on{' '}
            <strong className="font-semibold text-foreground">$0.00</strong> recurring multi-pool
            stacking across{' '}
            <strong className="font-semibold text-foreground">
              {STATS.providerCount} zero-card providers
            </strong>{' '}
            ({STATS.totalModels} verified 2026 models),{' '}
            <strong className="font-semibold text-foreground">0% BYOK markup forever</strong>,
            Ed25519 receipts compacted every{' '}
            <strong className="font-semibold text-foreground">15 min</strong> into an RFC 6962 C2SP
            Merkle log, fail-closed{' '}
            <code dir="ltr" className="font-mono text-foreground">
              :zdr
            </code>{' '}
            (<strong className="font-semibold text-foreground">HTTP 422</strong>), built-in{' '}
            <code dir="ltr" className="font-mono text-foreground">
              :redact
            </code>
            /
            <code dir="ltr" className="font-mono text-foreground">
              :compact
            </code>
            /
            <code dir="ltr" className="font-mono text-foreground">
              :cache
            </code>
            /
            <code dir="ltr" className="font-mono text-foreground">
              :online
            </code>
            , and a zero-ops Cloudflare Workers edge runtime (see{' '}
            <Link href="/about" className="text-foreground underline underline-offset-4">
              Wireseal architecture &amp; licensing
            </Link>
            ,{' '}
            <Link href="/developers" className="text-foreground underline underline-offset-4">
              API &amp; MCP docs
            </Link>
            , or{' '}
            <Link href="/contact" className="text-foreground underline underline-offset-4">
              open-source support
            </Link>
            ). OpenRouter &amp; Requesty excel at prepaid paid-model billing; LiteLLM excels at
            enterprise Python self-hosting with RBAC &amp; budgets; Portkey excels at commercial
            SOC 2/HIPAA SaaS compliance.
          </p>
        </section>
      </header>

      {/* Master Summary Comparison Table */}
      <section aria-labelledby="master-table-heading" className="space-y-4">
        <h2 id="master-table-heading" className="text-base font-semibold text-foreground">
          2026 Master Gateway Comparison Matrix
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
                  <span className="font-semibold text-foreground">Wireseal (v5.0)</span>
                  <span className="ms-1.5 rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] text-emerald-500">
                    AGPL / Apache
                  </span>
                </td>
                <td className="whitespace-nowrap px-3 py-3.5 font-mono font-semibold text-emerald-500">
                  0% forever
                </td>
                <td className="px-3 py-3.5 text-foreground">
                  {STATS.providerCount} zero-card pools ({STATS.totalModels} models)
                </td>
                <td className="whitespace-nowrap px-3 py-3.5 font-mono text-emerald-500">
                  Ed25519 + 15m C2SP
                </td>
                <td className="px-3 py-3.5 font-mono text-[11px] text-foreground">
                  :zdr (422), :redact, :compact, :cache, :online
                </td>
                <td className="py-3.5 ps-3 text-secondary-foreground">
                  Zero-card free stacking, 0% BYOK, verified receipts &amp; zero-ops edge
                </td>
              </tr>

              {COMPARE_PAGES.map((comp) => (
                <tr key={comp.slug} className="transition-colors hover:bg-surface">
                  <td className="whitespace-nowrap py-3.5 pe-3">
                    <Link
                      href={`/compare/${comp.slug}`}
                      className="font-semibold text-foreground underline decoration-border underline-offset-4 hover:text-emerald-500"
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
          Verified Pricing &amp; Specification Sources:{' '}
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
          {COMPARE_PAGES.map((comp) => (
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
                    className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-emerald-500"
                    aria-hidden="true"
                  />
                </div>
                <h3 className="text-base font-semibold text-foreground group-hover:text-emerald-500">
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

      {/* FAQ Section */}
      <section aria-labelledby="compare-faq-heading" className="space-y-4">
        <h2 id="compare-faq-heading" className="text-base font-semibold text-foreground">
          Frequently Asked Questions
        </h2>
        <div className="divide-y divide-border border-y border-border">
          {COMPARE_INDEX_FAQS.map((faq) => (
            <div key={faq.question} className="space-y-1.5 py-4">
              <h3 className="text-sm font-semibold text-foreground">{faq.question}</h3>
              <p className="max-w-[78ch] text-xs leading-relaxed text-secondary-foreground">
                {faq.answer}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Related Hub Links */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-6 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-4">
          <Link href="/free-ai-api" className="hover:text-foreground">
            Best Free AI APIs (2026)
          </Link>
          <Link href="/providers" className="hover:text-foreground">
            All {STATS.providerCount} Providers
          </Link>
          <Link href="/guides" className="hover:text-foreground">
            Developer Setup Guides
          </Link>
          <Link href="/verify" className="hover:text-foreground">
            Verify Ed25519 Receipts
          </Link>
        </div>
        <Link href="/keys" className="font-medium text-emerald-500 hover:underline">
          Start free at /keys →
        </Link>
      </footer>
    </div>
  );
}
