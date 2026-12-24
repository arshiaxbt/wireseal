// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight, BookOpen, CheckCircle2, ChevronRight, KeyRound, Terminal } from 'lucide-react';
import {
  buildArticleGraphJsonLd,
  buildSeoMetadata,
  getLiveCatalogStats,
  GUIDE_PAGES,
  SEO_API_URL,
  SEO_UPDATED_LABEL,
  type SeoFaqItem,
} from '@/lib/seo-guides-data';

const STATS = getLiveCatalogStats();

const GUIDES_INDEX_TITLE = 'Free AI API Setup Guides (2026) — Claude Code, Cursor, Cline, OpenCode & ZDR';
const GUIDES_INDEX_DESCRIPTION =
  'Step-by-step 2026 setup guides for free AI APIs in Claude Code, Cursor, Cline, OpenCode, Aider & fail-closed Zero Data Retention (ZDR) workflows.';

export const metadata: Metadata = buildSeoMetadata({
  title: GUIDES_INDEX_TITLE,
  description: GUIDES_INDEX_DESCRIPTION,
  canonicalPath: '/guides',
  ogImageAlt: 'Wireseal Developer Setup Guides — Claude Code, Cursor, Cline, OpenCode & ZDR',
  keywords: [
    'free Claude Code API 2026',
    'free API for Cursor IDE 2026',
    'free AI API for Cline OpenCode Roo Code Aider',
    'Zero Data Retention free LLM API 2026',
  ],
});

const GUIDES_INDEX_FAQS: readonly SeoFaqItem[] = [
  {
    question: 'Do these coding IDE and agent guides require a credit card?',
    answer: `No. Every guide uses Wireseal's $0.00 recurring gateway (0% BYOK markup) backed by ${STATS.providerCount} zero-credit-card providers (${STATS.totalModels} verified 2026 models), including ${STATS.oauthProviders.length} 1-Click OAuth providers that work without registering a card.`,
  },
  {
    question: 'Which modifiers should I append to model slugs in coding tools?',
    answer:
      'Use :never-stop for cross-provider HTTP 402/429 failover, :redact for RAM-only secret & PII scrubbing, :compact to shrink repetitive stack traces and stale tool outputs, and :zdr for fail-closed Zero Data Retention (HTTP 422 if zero ZDR routes exist).',
  },
  {
    question: 'Can I configure Claude Code, Cursor, and Cline automatically via CLI?',
    answer:
      'Yes. Run npx --package=wireseal-verify wireseal init (or pass --client claude-code) to detect local tools, write clean gateway configuration, and verify live connectivity with Ed25519 receipt inspection.',
  },
];

export default function GuidesIndexPage() {
  const jsonLd = buildArticleGraphJsonLd({
    canonicalPath: '/guides',
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'Developer Guides', path: '/guides' },
    ],
    headline: GUIDES_INDEX_TITLE,
    description: GUIDES_INDEX_DESCRIPTION,
    faqs: GUIDES_INDEX_FAQS,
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
            Developer Guides
          </span>
        </nav>

        <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
          <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
          <span>Updated: {SEO_UPDATED_LABEL}</span>
        </span>
      </div>

      {/* Hero + Answer-First Summary */}
      <header className="space-y-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded border border-verified-border bg-verified-bg px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-500">
              <BookOpen className="size-3" aria-hidden="true" />
              <span>Copy-Paste Setup Playbooks</span>
            </span>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              Free AI API Developer Guides (2026)
            </h1>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href="/connect"
              className="cta-glint instrument-press inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground hover:opacity-95"
            >
              <Terminal className="size-3.5" aria-hidden="true" />
              <span>Interactive Connect Guide</span>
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
          aria-label="Answer-first summary"
          className="space-y-3 rounded-xl border border-border bg-surface p-5"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <CheckCircle2 className="size-4 text-emerald-500" aria-hidden="true" />
            <span>Answer-First Summary</span>
          </div>
          <p className="text-sm leading-relaxed text-secondary-foreground">
            Wire a single <strong className="font-semibold text-foreground">$0.00</strong> Wireseal
            key (<strong className="font-semibold text-foreground">0% BYOK markup</strong>) into
            Claude Code, Cursor IDE, Cline, OpenCode, Roo Code, Aider, or private Zero Data
            Retention pipelines across{' '}
            <strong className="font-semibold text-foreground">
              {STATS.providerCount} zero-card providers
            </strong>{' '}
            and{' '}
            <strong className="font-semibold text-foreground">
              {STATS.totalModels} verified 2026 models
            </strong>
            . Every guide below uses exact copy-paste configs, fail-closed{' '}
            <code dir="ltr" className="font-mono text-foreground">
              :zdr
            </code>{' '}
            (<strong className="font-semibold text-foreground">HTTP 422</strong>), RAM-only{' '}
            <code dir="ltr" className="font-mono text-foreground">
              :redact
            </code>{' '}
            secret scrubbing, and Ed25519 receipts compacted every{' '}
            <strong className="font-semibold text-foreground">15 min</strong> into an RFC 6962 C2SP
            Merkle log.
          </p>
        </section>
      </header>

      {/* Quick Reference Matrix */}
      <section aria-labelledby="matrix-heading" className="space-y-4">
        <h2 id="matrix-heading" className="text-base font-semibold text-foreground">
          Quick Reference — Endpoints &amp; Recommended Slugs
        </h2>

        <div className="overflow-x-auto border-y border-border">
          <table className="w-full min-w-[740px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-3 text-start font-medium">Guide</th>
                <th className="px-3 py-2.5 text-start font-medium">Protocol / Endpoint</th>
                <th className="px-3 py-2.5 text-start font-medium">Recommended Model Slug</th>
                <th className="py-2.5 ps-3 text-start font-medium">Key Safety Advantage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              <tr className="transition-colors hover:bg-surface">
                <td className="py-3 pe-3">
                  <Link
                    href="/guides/free-claude-code-api"
                    className="font-semibold text-foreground underline decoration-border underline-offset-4 hover:text-emerald-500"
                  >
                    Free Claude Code API
                  </Link>
                </td>
                <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-secondary-foreground">
                  {SEO_API_URL}/v1/messages
                </td>
                <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-emerald-500">
                  wireseal/never-stop:redact:compact
                </td>
                <td className="py-3 ps-3 text-muted-foreground">
                  Anti-StealC tool firewall + 1-command wireseal init
                </td>
              </tr>
              <tr className="transition-colors hover:bg-surface">
                <td className="py-3 pe-3">
                  <Link
                    href="/guides/free-cursor-api"
                    className="font-semibold text-foreground underline decoration-border underline-offset-4 hover:text-emerald-500"
                  >
                    Free Cursor IDE API
                  </Link>
                </td>
                <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-secondary-foreground">
                  {SEO_API_URL}/v1
                </td>
                <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-emerald-500">
                  wireseal/never-stop:redact
                </td>
                <td className="py-3 ps-3 text-muted-foreground">
                  Scoped Virtual Key auto-modifiers + MCP
                </td>
              </tr>
              <tr className="transition-colors hover:bg-surface">
                <td className="py-3 pe-3">
                  <Link
                    href="/guides/free-cline-opencode-api"
                    className="font-semibold text-foreground underline decoration-border underline-offset-4 hover:text-emerald-500"
                  >
                    Cline, OpenCode, Roo &amp; Aider
                  </Link>
                </td>
                <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-secondary-foreground">
                  {SEO_API_URL}/v1 + /mcp
                </td>
                <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-emerald-500">
                  wireseal/never-stop:compact:redact
                </td>
                <td className="py-3 ps-3 text-muted-foreground">
                  :compact stretches free TPM/TPD quotas
                </td>
              </tr>
              <tr className="transition-colors hover:bg-surface">
                <td className="py-3 pe-3">
                  <Link
                    href="/guides/zero-data-retention-free-llm-api"
                    className="font-semibold text-foreground underline decoration-border underline-offset-4 hover:text-emerald-500"
                  >
                    Zero Data Retention (ZDR) LLMs
                  </Link>
                </td>
                <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-secondary-foreground">
                  {SEO_API_URL}/v1 (:zdr)
                </td>
                <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-emerald-500">
                  deepseek/deepseek-v4.1-flash-1214:zdr:redact
                </td>
                <td className="py-3 ps-3 text-muted-foreground">
                  {STATS.zdrProviders.length} ZDR pools · Fail-closed HTTP 422
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Guide Cards Grid */}
      <section aria-labelledby="all-guides-heading" className="space-y-4">
        <h2 id="all-guides-heading" className="text-base font-semibold text-foreground">
          All Step-by-Step Developer Guides
        </h2>

        <div className="grid grid-cols-1 gap-px border-y border-border bg-border md:grid-cols-2">
          {GUIDE_PAGES.map((guide) => (
            <Link
              key={guide.slug}
              href={`/guides/${guide.slug}`}
              className="group flex flex-col justify-between gap-4 bg-background p-5 transition-colors hover:bg-surface"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded border border-border bg-surface px-2 py-0.5 font-mono text-[10px] text-emerald-500">
                    {guide.categoryBadge}
                  </span>
                  <ArrowUpRight
                    className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-emerald-500"
                    aria-hidden="true"
                  />
                </div>
                <h3 className="text-base font-semibold text-foreground group-hover:text-emerald-500">
                  {guide.shortTitle}
                </h3>
                <p className="text-xs leading-relaxed text-secondary-foreground">
                  {guide.metaDescription}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span>{guide.steps.length} copy-paste steps</span>
                <span className="font-mono text-foreground">Read guide →</span>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* FAQ Section */}
      <section aria-labelledby="guides-faq-heading" className="space-y-4">
        <h2 id="guides-faq-heading" className="text-base font-semibold text-foreground">
          Frequently Asked Questions
        </h2>
        <div className="divide-y divide-border border-y border-border">
          {GUIDES_INDEX_FAQS.map((faq) => (
            <div key={faq.question} className="space-y-1.5 py-4">
              <h3 className="text-sm font-semibold text-foreground">{faq.question}</h3>
              <p className="max-w-[78ch] text-xs leading-relaxed text-secondary-foreground">
                {faq.answer}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Hub Footer */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-6 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-4">
          <Link href="/connect" className="hover:text-foreground">
            Interactive Connect Guide
          </Link>
          <Link href="/free-ai-api" className="hover:text-foreground">
            Best Free AI APIs (2026)
          </Link>
          <Link href="/compare" className="hover:text-foreground">
            Gateway Comparisons
          </Link>
          <Link href="/providers" className="hover:text-foreground">
            All {STATS.providerCount} Providers
          </Link>
        </div>
        <Link
          href="/keys"
          className="inline-flex items-center gap-1.5 font-medium text-emerald-500 hover:underline"
        >
          <KeyRound className="size-3.5" aria-hidden="true" />
          <span>Get your $0.00 key</span>
        </Link>
      </footer>
    </div>
  );
}
