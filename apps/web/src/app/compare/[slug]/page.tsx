// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  KeyRound,
} from 'lucide-react';
import {
  buildArticleGraphJsonLd,
  buildSeoMetadata,
  SEO_UPDATED_LABEL,
} from '@/lib/seo-guides-data';
import {
  ALL_COMPARE_PAGES,
  COMPARE_SOURCE_URLS,
  getAllComparePageBySlug,
} from '../compare-catalog';
import { CodeSnippetTabs } from '@/components/code-snippet-tabs';

interface CompareDetailPageProps {
  readonly params: Promise<{ readonly slug: string }>;
}

export function generateStaticParams(): Array<{ slug: string }> {
  return ALL_COMPARE_PAGES.map((page) => ({ slug: page.slug }));
}

export async function generateMetadata({ params }: CompareDetailPageProps): Promise<Metadata> {
  const { slug } = await params;
  const page = getAllComparePageBySlug(slug);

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
    ogImageAlt: `Wireseal vs ${page.competitor} — Verified AI Gateway Comparison`,
    keywords: page.targetKeywords,
  });
}

export default async function CompareDetailPage({ params }: CompareDetailPageProps) {
  const { slug } = await params;
  const page = getAllComparePageBySlug(slug);

  if (!page) {
    notFound();
  }

  const siblingComparisons = ALL_COMPARE_PAGES.filter((c) => c.slug !== page.slug).slice(0, 4);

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
    <div className="mx-auto w-full max-w-5xl space-y-9 px-5 py-6 pb-16 sm:px-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 text-xs">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          <Link href="/" className="hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <Link href="/compare" className="hover:text-foreground">
            Compare
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            Wireseal vs {page.competitor}
          </span>
        </nav>

        <div className="flex items-center gap-3">
          <span className="font-mono text-[11px] text-muted-foreground">
            Updated {SEO_UPDATED_LABEL}
          </span>
          <Link
            href="/compare"
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>All</span>
          </Link>
        </div>
      </div>

      {/* Header + 4-Cell Summary Strip */}
      <header className="space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
              {page.headline}
            </h1>
            <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
              {page.metaDescription}
            </p>
          </div>

          <Link
            href="/keys"
            className="cta-glint instrument-press inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-95"
          >
            <KeyRound className="size-3.5" aria-hidden="true" />
            <span>Try Wireseal Free</span>
          </Link>
        </div>

        <dl className="grid grid-cols-2 gap-px border-y border-border bg-border lg:grid-cols-4">
          {page.tldrStats.map((stat) => (
            <div key={stat.label} className="bg-background px-3.5 py-3">
              <dt className="text-[11px] text-muted-foreground">{stat.label}</dt>
              <dd className="mt-1 space-y-0.5 text-xs">
                <div className="font-mono font-semibold text-verified">
                  Wireseal: {stat.wiresealValue}
                </div>
                <div className="font-mono text-[11px] text-muted-foreground">
                  {page.competitor}: {stat.competitorValue}
                </div>
              </dd>
            </div>
          ))}
        </dl>
      </header>

      {/* Feature Comparison Table */}
      <section aria-labelledby="feature-table-heading" className="space-y-3">
        <h2 id="feature-table-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Side-by-Side Breakdown
        </h2>

        <div
          className="overflow-x-auto border-y border-border"
          tabIndex={0}
          role="region"
          aria-label={`Wireseal vs ${page.competitor} feature comparison`}
        >
          <table className="w-full min-w-[660px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="w-[24%] py-2.5 pe-3 text-start font-medium">Dimension</th>
                <th className="w-[38%] px-3 py-2.5 text-start font-medium text-verified">Wireseal</th>
                <th className="w-[38%] py-2.5 ps-3 text-start font-medium">{page.competitor}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {page.comparisonRows.map((row) => (
                <tr key={row.feature} className="transition-colors hover:bg-surface">
                  <th
                    scope="row"
                    className="py-3 pe-3 align-top text-start font-medium text-foreground"
                  >
                    {row.feature}
                  </th>
                  <td className="px-3 py-3 align-top leading-relaxed text-foreground">
                    <span>{row.wireseal}</span>
                    {row.note && (
                      <p className="mt-1 text-[11px] text-muted-foreground">{row.note}</p>
                    )}
                  </td>
                  <td className="py-3 ps-3 align-top leading-relaxed text-secondary-foreground">
                    {row.competitor}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Fair Trade-Offs */}
      <section aria-labelledby="tradeoffs-heading" className="space-y-3">
        <h2 id="tradeoffs-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          When to Choose Which
        </h2>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2.5 rounded-xl border border-verified-border/60 bg-surface p-4">
            <h3 className="text-xs font-semibold text-verified">Choose Wireseal when...</h3>
            <ul className="space-y-2 text-xs leading-relaxed text-secondary-foreground">
              {page.whenChooseWireseal.map((point) => (
                <li key={point} className="flex items-start gap-2">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-verified" aria-hidden="true" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-2.5 rounded-xl border border-border bg-surface p-4">
            <h3 className="text-xs font-semibold text-foreground">Choose {page.competitor} when...</h3>
            <ul className="space-y-2 text-xs leading-relaxed text-secondary-foreground">
              {page.whenChooseCompetitor.map((point) => (
                <li key={point} className="flex items-start gap-2">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground" aria-hidden="true" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Drop-In Migration Snippet (Tabbed) */}
      <section aria-labelledby="migration-heading" className="space-y-3">
        <div>
          <h2 id="migration-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {page.migrationTitle}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">{page.migrationNote}</p>
        </div>

        <CodeSnippetTabs
          ariaLabel="Migration code comparison"
          tabs={[
            { id: 'after', label: page.migrationAfterLabel, code: page.migrationAfterCode },
            { id: 'before', label: page.migrationBeforeLabel, code: page.migrationBeforeCode },
          ]}
        />
      </section>

      {/* Collapsible FAQ & Sources */}
      <section aria-labelledby="faq-heading" className="space-y-2.5">
        <h2 id="faq-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          FAQ &amp; Sources
        </h2>
        <div className="divide-y divide-border border-y border-border">
          {page.faqs.map((faq) => (
            <details key={faq.question} className="group py-3">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-foreground">
                <span>{faq.question}</span>
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
              </summary>
              <p className="mt-2 max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
                {faq.answer}
              </p>
            </details>
          ))}

          <details className="group py-3">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-muted-foreground hover:text-foreground">
              <span>Primary sources</span>
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
            </summary>
            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
              {COMPARE_SOURCE_URLS[page.slug] && (
                <>
                  <a
                    href={COMPARE_SOURCE_URLS[page.slug]!.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-4 hover:text-foreground"
                  >
                    {COMPARE_SOURCE_URLS[page.slug]!.label}
                  </a>
                  {' · '}
                </>
              )}
              <a href="https://github.com/arshiaxbt/wireseal/blob/main/LICENSE" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-foreground">
                Wireseal License
              </a>
              {' · '}
              <a href="https://datatracker.ietf.org/doc/html/rfc6962" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-foreground">
                RFC 6962
              </a>
              {' · '}
              <a href="https://c2sp.org/tlog-checkpoint" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-foreground">
                C2SP Checkpoint
              </a>
            </p>
          </details>
        </div>
      </section>

      {/* Compact Related Comparisons Row */}
      <section aria-labelledby="siblings-heading" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 id="siblings-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Other Comparisons
          </h2>
          <Link href="/compare" className="text-xs text-muted-foreground hover:text-foreground">
            View all →
          </Link>
        </div>

        <div className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-4">
          {siblingComparisons.map((sib) => (
            <Link
              key={sib.slug}
              href={`/compare/${sib.slug}`}
              className="group flex items-center justify-between gap-2 bg-background px-3.5 py-3 text-xs font-medium text-foreground transition-colors hover:bg-surface hover:text-verified"
            >
              <span className="truncate">vs {sib.competitor}</span>
              <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground group-hover:text-verified" aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
