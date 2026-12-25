// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight, ChevronRight, KeyRound, Terminal } from 'lucide-react';
import {
  buildArticleGraphJsonLd,
  buildSeoMetadata,
  SEO_UPDATED_LABEL,
  type SeoFaqItem,
} from '@/lib/seo-guides-data';
import { ALL_GUIDE_PAGES } from './guides-catalog';
import { MODEL_FAMILY_HUBS } from '@/app/free/family-catalog';
import { MULTIMODAL_HUB_LIST } from '@/app/free/modality-hub';

const GUIDES_INDEX_TITLE = 'Free AI API Setup Guides — IDEs, SDKs & ZDR';
const GUIDES_INDEX_DESCRIPTION =
  'Copy-paste free AI API setup and 429 rescue guides for Claude Code, Cursor, Codex CLI, Windsurf, Cline, Aider, Open WebUI, Vercel AI SDK, and ZDR.';

export const metadata: Metadata = buildSeoMetadata({
  title: GUIDES_INDEX_TITLE,
  description: GUIDES_INDEX_DESCRIPTION,
  canonicalPath: '/guides',
  ogImageAlt: 'Wireseal Developer Setup & Error-Rescue Guides',
  keywords: [
    'free Claude Code API',
    'free API for Cursor IDE',
    'free Codex CLI API',
    'free Aider API',
    'free Windsurf API',
    'free Continue.dev API',
    'free Open WebUI API',
    'free LibreChat API',
    'free Vercel AI SDK provider',
    'free LangChain API',
    'fix OpenAI 429 insufficient_quota free',
    'OpenRouter 50 requests per day limit',
    'Zero Data Retention free LLM API',
  ],
});

const GUIDES_INDEX_FAQS: readonly SeoFaqItem[] = [
  {
    question: 'Do these coding IDE and agent guides require a credit card?',
    answer:
      "No. Every guide uses Wireseal's $0.00 recurring gateway (0% BYOK markup) backed by zero-credit-card providers, including 1-Click OAuth providers that work without registering a card.",
  },
  {
    question: 'Which modifiers should I append to model slugs in coding tools?',
    answer:
      'Use wireseal/never-stop for the 8-model flagship cross-provider cascade, :never-stop on any specific model ID for a 4-model distinct-provider peer chain (or wireseal/combo/<slug> for saved up to 8-step custom chains), :redact for RAM-only secret & PII scrubbing, :compact to shrink repetitive stack traces and stale tool outputs, and :zdr for fail-closed Zero Data Retention (HTTP 422 if zero ZDR routes exist).',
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
            Developer Guides
          </span>
        </nav>

        <span className="font-mono text-[11px] text-muted-foreground">
          Updated {SEO_UPDATED_LABEL}
        </span>
      </div>

      {/* Header (clean Wireseal 3C Ledger — zero Answer-First box or kicker) */}
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
            Developer Setup &amp; Error-Rescue Guides
          </h1>
          <p className="max-w-2xl text-xs text-muted-foreground sm:text-sm">
            {ALL_GUIDE_PAGES.length} drop-in guides for coding IDEs, self-hosted chat UIs, TypeScript &amp; Python frameworks, ZDR compliance, and 429 quota rescue.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Link
            href="/connect"
            className="cta-glint instrument-press inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-95"
          >
            <Terminal className="size-3.5" aria-hidden="true" />
            <span>Interactive Connect</span>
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
              {ALL_GUIDE_PAGES.map((guide) => (
                <tr key={guide.slug} className="transition-colors hover:bg-surface">
                  <td className="py-3 pe-3">
                    <Link
                      href={`/guides/${guide.slug}`}
                      className="font-semibold text-foreground underline decoration-border underline-offset-4 hover:text-verified"
                    >
                      {guide.shortTitle}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-secondary-foreground">
                    {guide.matrixEndpoint}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-verified">
                    {guide.matrixSlug}
                  </td>
                  <td className="py-3 ps-3 text-muted-foreground">{guide.matrixAdvantage}</td>
                </tr>
              ))}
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
          {ALL_GUIDE_PAGES.map((guide) => (
            <Link
              key={guide.slug}
              href={`/guides/${guide.slug}`}
              className="group flex flex-col justify-between gap-4 bg-background p-5 transition-colors hover:bg-surface"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded border border-border bg-surface px-2 py-0.5 font-mono text-[10px] text-verified">
                    {guide.categoryBadge}
                  </span>
                  <ArrowUpRight
                    className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-verified"
                    aria-hidden="true"
                  />
                </div>
                <h3 className="text-base font-semibold text-foreground group-hover:text-verified">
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

      {/* Free Model-Family & Multimodal API Hubs (links all 10 /free/* & /free-* hubs) */}
      <section aria-labelledby="free-hubs-heading" className="space-y-4">
        <div className="space-y-1">
          <h2 id="free-hubs-heading" className="text-base font-semibold text-foreground">
            Free Model-Family &amp; Multimodal API Hubs
          </h2>
          <p className="text-xs text-muted-foreground">
            Dedicated zero-card endpoint guides for flagship LLM families and multimodal pipelines.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-5">
          {MODEL_FAMILY_HUBS.map((hub) => (
            <Link
              key={hub.family}
              href={`/free/${hub.family}`}
              className="group flex flex-col justify-between gap-2 bg-background p-4 transition-colors hover:bg-surface"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] text-verified">{hub.familyLabel}</span>
                <ArrowUpRight className="size-3.5 text-muted-foreground group-hover:text-verified" aria-hidden="true" />
              </div>
              <span className="text-xs font-semibold text-foreground group-hover:text-verified">
                {hub.shortTitle}
              </span>
            </Link>
          ))}
          {MULTIMODAL_HUB_LIST.map((hub) => (
            <Link
              key={hub.slug}
              href={`/${hub.slug}`}
              className="group flex flex-col justify-between gap-2 bg-background p-4 transition-colors hover:bg-surface"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] text-verified">{hub.endpointLabel}</span>
                <ArrowUpRight className="size-3.5 text-muted-foreground group-hover:text-verified" aria-hidden="true" />
              </div>
              <span className="text-xs font-semibold text-foreground group-hover:text-verified">
                {hub.shortTitle}
              </span>
            </Link>
          ))}
        </div>
      </section>

      {/* Collapsible FAQ Section */}
      <section aria-labelledby="guides-faq-heading" className="space-y-3">
        <h2 id="guides-faq-heading" className="text-sm font-semibold text-foreground">
          FAQ
        </h2>
        <div className="divide-y divide-border border-y border-border">
          {GUIDES_INDEX_FAQS.map((faq) => (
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

      {/* Hub Footer */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-6 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-4">
          <Link href="/connect" className="hover:text-foreground">
            Interactive Connect Guide
          </Link>
          <Link href="/free-ai-api" className="hover:text-foreground">
            Free AI APIs
          </Link>
          <Link href="/compare" className="hover:text-foreground">
            Gateway Comparisons
          </Link>
          <Link href="/providers" className="hover:text-foreground">
            All Providers
          </Link>
          <Link href="/observatory" className="hover:text-foreground">
            Live Observatory
          </Link>
        </div>
        <Link
          href="/keys"
          className="inline-flex items-center gap-1.5 font-medium text-verified hover:underline"
        >
          <KeyRound className="size-3.5" aria-hidden="true" />
          <span>Get your $0.00 key</span>
        </Link>
      </footer>
    </div>
  );
}
