// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  KeyRound,
  Scale,
  Terminal,
} from 'lucide-react';
import {
  buildArticleGraphJsonLd,
  buildSeoMetadata,
  COMPARE_PAGES,
  getComparePageBySlug,
  getLiveCatalogStats,
  SEO_UPDATED_LABEL,
} from '@/lib/seo-guides-data';
import { CopyButton } from '@/components/copy-button';

interface CompareDetailPageProps {
  readonly params: Promise<{ readonly slug: string }>;
}

export function generateStaticParams(): Array<{ slug: string }> {
  return COMPARE_PAGES.map((page) => ({ slug: page.slug }));
}

export async function generateMetadata({ params }: CompareDetailPageProps): Promise<Metadata> {
  const { slug } = await params;
  const page = getComparePageBySlug(slug);

  if (!page) {
    return {
      title: 'Comparison Not Found',
      robots: { index: false, follow: false },
    };
  }

  return buildSeoMetadata({
    title: page.title,
    description: page.metaDescription,
    canonicalPath: `/compare/${page.slug}`,
    ogImageAlt: `Wireseal vs ${page.competitor} (2026) — Verified AI Gateway Comparison`,
    keywords: page.targetKeywords,
  });
}

const COMPETITOR_SOURCE_URLS: Readonly<Record<string, { readonly label: string; readonly url: string }>> = {
  'openrouter-vs-wireseal': {
    label: 'OpenRouter Official Fees & BYOK Documentation',
    url: 'https://openrouter.ai/docs/faq#credits-and-fees',
  },
  'litellm-vs-wireseal': {
    label: 'LiteLLM Official Proxy & Enterprise Documentation',
    url: 'https://docs.litellm.ai/docs/proxy/enterprise',
  },
  'requesty-vs-wireseal': {
    label: 'Requesty Official Platform Documentation',
    url: 'https://docs.requesty.ai/',
  },
  'portkey-vs-wireseal': {
    label: 'Portkey Official Pricing & Enterprise Plans',
    url: 'https://portkey.ai/pricing',
  },
};

export default async function CompareDetailPage({ params }: CompareDetailPageProps) {
  const { slug } = await params;
  const page = getComparePageBySlug(slug);

  if (!page) {
    notFound();
  }

  const stats = getLiveCatalogStats();
  const siblingComparisons = COMPARE_PAGES.filter((c) => c.slug !== page.slug);

  const jsonLd = buildArticleGraphJsonLd({
    canonicalPath: `/compare/${page.slug}`,
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'Compare', path: '/compare' },
      { name: `Wireseal vs ${page.competitor}`, path: `/compare/${page.slug}` },
    ],
    headline: page.headline,
    description: page.metaDescription,
    faqs: page.faqs,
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
          <Link href="/compare" className="transition-colors hover:text-foreground">
            Compare
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            Wireseal vs {page.competitor}
          </span>
        </nav>

        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
            <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
            <span>Updated: {SEO_UPDATED_LABEL}</span>
          </span>
          <Link
            href="/compare"
            className="inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>All Comparisons</span>
          </Link>
        </div>
      </div>

      {/* Hero + Answer-First Verdict */}
      <header className="space-y-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 rounded border border-verified-border bg-verified-bg px-2 py-0.5 font-mono font-medium text-emerald-500">
                <Scale className="size-3" aria-hidden="true" />
                <span>Honest 2026 Comparison</span>
              </span>
              <span className="rounded border border-border bg-surface px-2 py-0.5 font-mono text-muted-foreground">
                {page.competitorCategory}
              </span>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              {page.headline}
            </h1>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href="/keys"
              className="cta-glint instrument-press inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground hover:opacity-95"
            >
              <KeyRound className="size-3.5" aria-hidden="true" />
              <span>Try Wireseal Free</span>
            </Link>
            <Link
              href="/free-ai-api"
              className="instrument-press inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-transparent px-3.5 py-2.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface"
            >
              <span>All {stats.providerCount} Free Pools</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        {/* Answer-First Verdict Box */}
        <section
          aria-label="Answer-first verdict"
          className="space-y-4 rounded-xl border border-border bg-surface p-5"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <CheckCircle2 className="size-4 text-emerald-500" aria-hidden="true" />
            <span>Answer-First Verdict — Wireseal vs {page.competitor}</span>
          </div>
          <p className="text-sm leading-relaxed text-secondary-foreground">{page.verdictSummary}</p>

          <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
            {page.tldrStats.map((stat) => (
              <div key={stat.label} className="bg-background px-3.5 py-3">
                <dt className="text-[11px] font-medium text-muted-foreground">{stat.label}</dt>
                <dd className="mt-1.5 space-y-1 text-xs">
                  <div className="font-mono font-semibold text-emerald-500">
                    Wireseal: {stat.wiresealValue}
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    {page.competitor}: {stat.competitorValue}
                  </div>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </header>

      {/* Feature-by-Feature Comparison HTML Table */}
      <section aria-labelledby="feature-table-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="feature-table-heading" className="text-base font-semibold text-foreground">
              Feature-by-Feature Comparison: Wireseal vs {page.competitor}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Audited against live 2026 platform capabilities, pricing schedules, and architectural
              guarantees.
            </p>
          </div>
          <span className="font-mono text-[11px] text-muted-foreground">
            {page.comparisonRows.length} dimensions compared
          </span>
        </div>

        <div className="overflow-x-auto border-y border-border">
          <table className="w-full min-w-[720px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="w-[24%] py-2.5 pe-3 text-start font-medium">Dimension</th>
                <th className="w-[38%] px-3 py-2.5 text-start font-medium text-emerald-500">
                  Wireseal (v5.0)
                </th>
                <th className="w-[38%] py-2.5 ps-3 text-start font-medium">{page.competitor}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {page.comparisonRows.map((row) => (
                <tr key={row.feature} className="transition-colors hover:bg-surface">
                  <th
                    scope="row"
                    className="py-3.5 pe-3 align-top text-start font-semibold text-foreground"
                  >
                    {row.feature}
                  </th>
                  <td className="px-3 py-3.5 align-top leading-relaxed text-foreground">
                    <span>{row.wireseal}</span>
                    {row.note && (
                      <p className="mt-1 text-[11px] text-muted-foreground">{row.note}</p>
                    )}
                  </td>
                  <td className="py-3.5 ps-3 align-top leading-relaxed text-secondary-foreground">
                    {row.competitor}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Primary Sources:{' '}
          {COMPETITOR_SOURCE_URLS[page.slug] && (
            <>
              <a
                href={COMPETITOR_SOURCE_URLS[page.slug]!.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4 hover:text-foreground"
              >
                {COMPETITOR_SOURCE_URLS[page.slug]!.label}
              </a>
              {' · '}
            </>
          )}
          <a
            href="https://github.com/arshiaxbt/wireseal/blob/main/LICENSE"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-4 hover:text-foreground"
          >
            Wireseal License &amp; 0% Markup Guarantee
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
            C2SP Checkpoint Spec
          </a>
        </p>
      </section>

      {/* Fair Trade-Offs: When to Choose Wireseal vs Competitor */}
      <section aria-labelledby="tradeoffs-heading" className="space-y-4">
        <div>
          <h2 id="tradeoffs-heading" className="text-base font-semibold text-foreground">
            When to Choose Wireseal vs {page.competitor} (Fair Trade-Offs)
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            No single gateway fits every workload — pick based on whether you prioritize $0.00
            recurring zero-card pools and cryptographic receipts (see{' '}
            <Link href="/about" className="text-foreground underline underline-offset-4">
              About Wireseal
            </Link>
            ,{' '}
            <Link href="/developers" className="text-foreground underline underline-offset-4">
              Developer Portal
            </Link>
            , and{' '}
            <Link href="/contact" className="text-foreground underline underline-offset-4">
              Support
            </Link>
            ) or commercial paid-model billing.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-verified-border bg-surface p-5">
            <h3 className="text-sm font-semibold text-emerald-500">Choose Wireseal when...</h3>
            <ul className="space-y-2.5 text-xs leading-relaxed text-secondary-foreground">
              {page.whenChooseWireseal.map((point) => (
                <li key={point} className="flex items-start gap-2">
                  <span
                    className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-500"
                    aria-hidden="true"
                  />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-3 rounded-xl border border-border bg-surface p-5">
            <h3 className="text-sm font-semibold text-foreground">
              Choose {page.competitor} when...
            </h3>
            <ul className="space-y-2.5 text-xs leading-relaxed text-secondary-foreground">
              {page.whenChooseCompetitor.map((point) => (
                <li key={point} className="flex items-start gap-2">
                  <span
                    className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground"
                    aria-hidden="true"
                  />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Drop-In Migration Snippet */}
      <section aria-labelledby="migration-heading" className="space-y-4">
        <div>
          <h2
            id="migration-heading"
            className="flex items-center gap-2 text-base font-semibold text-foreground"
          >
            <Terminal className="size-4 text-emerald-500" aria-hidden="true" />
            <span>{page.migrationTitle}</span>
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{page.migrationNote}</p>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="overflow-hidden rounded-xl border border-border bg-inset">
            <div className="flex items-center justify-between border-b border-border bg-surface px-3.5 py-2">
              <span className="font-mono text-[11px] font-medium text-muted-foreground">
                {page.migrationBeforeLabel}
              </span>
              <CopyButton value={page.migrationBeforeCode} label="Copy" copiedLabel="Copied" />
            </div>
            <pre className="overflow-x-auto p-3.5 text-[11px] leading-relaxed text-muted-foreground">
              <code dir="ltr">{page.migrationBeforeCode}</code>
            </pre>
          </div>

          <div className="overflow-hidden rounded-xl border border-verified-border bg-inset">
            <div className="flex items-center justify-between border-b border-border bg-surface px-3.5 py-2">
              <span className="font-mono text-[11px] font-medium text-emerald-500">
                {page.migrationAfterLabel}
              </span>
              <CopyButton value={page.migrationAfterCode} label="Copy" copiedLabel="Copied" />
            </div>
            <pre className="overflow-x-auto p-3.5 text-[11px] leading-relaxed text-foreground">
              <code dir="ltr">{page.migrationAfterCode}</code>
            </pre>
          </div>
        </div>
      </section>

      {/* Visible FAQs matching FAQPage JSON-LD 1-to-1 */}
      <section aria-labelledby="faq-heading" className="space-y-4">
        <h2 id="faq-heading" className="text-base font-semibold text-foreground">
          Frequently Asked Questions — Wireseal vs {page.competitor}
        </h2>
        <div className="divide-y divide-border border-y border-border">
          {page.faqs.map((faq) => (
            <div key={faq.question} className="space-y-1.5 py-4">
              <h3 className="text-sm font-semibold text-foreground">{faq.question}</h3>
              <p className="max-w-[78ch] text-xs leading-relaxed text-secondary-foreground">
                {faq.answer}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Sibling Comparisons & Hub Links */}
      <section aria-labelledby="siblings-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="siblings-heading" className="text-sm font-semibold text-foreground">
            More Gateway Comparisons &amp; Resources
          </h2>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <Link href="/keys" className="font-medium text-emerald-500 hover:underline">
              Mint Free Key (/keys)
            </Link>
            <Link href="/free-ai-api" className="text-muted-foreground hover:text-foreground">
              Best Free AI APIs
            </Link>
            <Link href="/providers" className="text-muted-foreground hover:text-foreground">
              All {stats.providerCount} Providers
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-3">
          {siblingComparisons.map((sib) => (
            <Link
              key={sib.slug}
              href={`/compare/${sib.slug}`}
              className="group flex flex-col justify-between gap-2 bg-background p-4 transition-colors hover:bg-surface"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground group-hover:text-emerald-500">
                  Wireseal vs {sib.competitor}
                </span>
                <ArrowUpRight
                  className="size-3.5 text-muted-foreground group-hover:text-foreground"
                  aria-hidden="true"
                />
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {sib.masterSummary.bestFor}
              </p>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
