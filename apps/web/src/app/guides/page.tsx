// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight, ChevronRight, Terminal } from 'lucide-react';
import {
  buildArticleGraphJsonLd,
  buildSeoMetadata,
  SEO_UPDATED_LABEL,
  type SeoFaqItem,
} from '@/lib/seo-guides-data';
import { ALL_GUIDE_PAGES, type GuideEntry } from './guides-catalog';
import { MODEL_FAMILY_HUBS } from '@/app/free/family-catalog';
import { MULTIMODAL_HUB_LIST } from '@/app/free/modality-hub';
import { CopyButton } from '@/components/copy-button';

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
      'Yes. Run npx @wireseal/cli init (or pass --client claude-code) to detect local tools, write clean gateway configuration, and verify live connectivity with Ed25519 receipt inspection.',
  },
];

const IDE_SLUGS = new Set([
  'free-claude-code-api',
  'free-cursor-api',
  'free-codex-cli-api',
  'free-cline-opencode-api',
  'free-opencode-api',
  'free-aider-api',
  'free-windsurf-api',
  'free-continue-dev-api',
]);

const SDK_APP_SLUGS = new Set([
  'free-vercel-ai-sdk-api',
  'free-langchain-api',
  'free-open-webui-api',
  'free-librechat-api',
]);

function partitionGuides(guides: readonly GuideEntry[]) {
  const ideCli: GuideEntry[] = [];
  const sdksApps: GuideEntry[] = [];
  const securityAndRescue: GuideEntry[] = [];

  for (const guide of guides) {
    if (IDE_SLUGS.has(guide.slug)) {
      ideCli.push(guide);
    } else if (SDK_APP_SLUGS.has(guide.slug)) {
      sdksApps.push(guide);
    } else {
      securityAndRescue.push(guide);
    }
  }
  return [
    { id: 'coding-tools', title: 'Coding IDEs & CLIs', items: ideCli },
    { id: 'sdks-apps', title: 'SDKs & Chat UIs', items: sdksApps },
    { id: 'privacy-rescue', title: 'Privacy, Verification & 429 Rescue', items: securityAndRescue },
  ] as const;
}

const CLI_INIT_CMD = 'npx @wireseal/cli init';

export default function GuidesIndexPage() {
  const groups = partitionGuides(ALL_GUIDE_PAGES);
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
    <div className="mx-auto w-full max-w-5xl space-y-10 px-5 py-6 pb-16 sm:px-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 text-xs">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-muted-foreground">
          <Link href="/" className="hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            Guides
          </span>
        </nav>
        <span className="font-mono text-[11px] text-muted-foreground">
          Updated {SEO_UPDATED_LABEL}
        </span>
      </div>

      {/* Calm Header + 1-Command CLI Bar */}
      <header className="space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
              Setup Guides
            </h1>
            <p className="max-w-xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
              Connect Claude Code, Cursor, Codex, Cline, Aider, SDKs, or ZDR pools in under a minute.
            </p>
          </div>
          <Link
            href="/connect"
            className="cta-glint instrument-press inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-95"
          >
            <Terminal className="size-3.5" aria-hidden="true" />
            <span>Interactive Connect</span>
          </Link>
        </div>

        {/* One-Command Auto-Setup Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-verified-border/60 bg-surface px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <Terminal className="size-4 shrink-0 text-verified" aria-hidden="true" />
            <code dir="ltr" className="truncate font-mono text-xs font-medium text-foreground">
              {CLI_INIT_CMD}
            </code>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-[11px] text-muted-foreground sm:inline">
              Auto-configures local coding tools
            </span>
            <CopyButton value={CLI_INIT_CMD} label="Copy" copiedLabel="Copied" />
          </div>
        </div>
      </header>

      {/* Single Clean Grouped Directory (no duplicate table + card repetition) */}
      <div className="space-y-8">
        {groups.map((group) => (
          <section key={group.id} aria-labelledby={`group-${group.id}`} className="space-y-2.5">
            <h2 id={`group-${group.id}`} className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {group.title}
            </h2>

            <ul className="divide-y divide-border border-y border-border">
              {group.items.map((guide) => (
                <li key={guide.slug}>
                  <Link
                    href={`/guides/${guide.slug}`}
                    className="group flex flex-col gap-1.5 py-3.5 transition-colors hover:bg-surface/60 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-foreground group-hover:text-verified">
                          {guide.shortTitle}
                        </span>
                      </div>
                      <p className="line-clamp-1 text-xs text-muted-foreground">
                        {guide.metaDescription}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2.5">
                      <code
                        dir="ltr"
                        className="hidden font-mono text-[11px] text-secondary-foreground md:inline"
                      >
                        {guide.matrixEndpoint.replace('https://api.wireseal.dev', '')}
                      </code>
                      <ArrowUpRight
                        className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-verified"
                        aria-hidden="true"
                      />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {/* Compact Free Model-Family & Multimodal Links */}
      <section aria-labelledby="free-hubs-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="free-hubs-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Free Model &amp; Modality APIs
          </h2>
          <Link href="/free-ai-api" className="text-xs text-verified hover:underline">
            All Free APIs →
          </Link>
        </div>

        <div className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-5">
          {MODEL_FAMILY_HUBS.map((hub) => (
            <Link
              key={hub.family}
              href={`/free/${hub.family}`}
              className="group flex items-center justify-between gap-2 bg-background px-3.5 py-3 text-xs font-medium text-foreground transition-colors hover:bg-surface hover:text-verified"
            >
              <span className="truncate">{hub.shortTitle}</span>
              <ArrowUpRight className="size-3 shrink-0 text-muted-foreground group-hover:text-verified" aria-hidden="true" />
            </Link>
          ))}
          {MULTIMODAL_HUB_LIST.map((hub) => (
            <Link
              key={hub.slug}
              href={`/${hub.slug}`}
              className="group flex items-center justify-between gap-2 bg-background px-3.5 py-3 text-xs font-medium text-foreground transition-colors hover:bg-surface hover:text-verified"
            >
              <span className="truncate">{hub.shortTitle}</span>
              <ArrowUpRight className="size-3 shrink-0 text-muted-foreground group-hover:text-verified" aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>

      {/* Collapsible FAQ */}
      <section aria-labelledby="guides-faq-heading" className="space-y-2.5">
        <h2 id="guides-faq-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          FAQ
        </h2>
        <div className="divide-y divide-border border-y border-border">
          {GUIDES_INDEX_FAQS.map((faq) => (
            <details key={faq.question} className="group py-3">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-foreground">
                <span>{faq.question}</span>
                <ChevronRight
                  className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
                  aria-hidden="true"
                />
              </summary>
              <p className="mt-2 max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
                {faq.answer}
              </p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}
