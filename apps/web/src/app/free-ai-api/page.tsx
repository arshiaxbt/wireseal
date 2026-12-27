// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ArrowUpRight,
  ChevronRight,
  ExternalLink,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';
import { PROVIDER_LIST } from '@wireseal/shared/models';
import { getModelPageHref } from '@/lib/model-slugs';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { MODEL_FAMILY_HUBS } from '@/app/free/family-catalog';
import { MULTIMODAL_HUB_LIST } from '@/app/free/modality-hub';
import {
  buildArticleGraphJsonLd,
  buildSeoMetadata,
  COMPARE_PAGES,
  getLiveCatalogStats,
  getProviderAccessLabel,
  getProviderModelCounts,
  getTopFlagshipModels,
  GUIDE_PAGES,
  SEO_API_URL,
  SEO_UPDATED_LABEL,
  type SeoFaqItem,
} from '@/lib/seo-guides-data';
import { formatContextLength } from '@/lib/utils';
import { formatProviderShort } from '@/lib/catalog-utils';
import { BrandIcon, getModelBrandKey } from '@/components/brand-icon';
import { CodeSnippetTabs } from '@/components/code-snippet-tabs';

const STATS = getLiveCatalogStats();

const PILLAR_TITLE = 'Free AI APIs — Zero-Card Recurring Providers';
const PILLAR_DESCRIPTION =
  'Compare recurring $0.00 free AI APIs across zero-card providers — 0% BYOK markup, fail-closed ZDR routing, auto-failover, and Ed25519 receipts.';

const BASE_PILLAR_METADATA = buildSeoMetadata({
  title: PILLAR_TITLE,
  description: PILLAR_DESCRIPTION,
  canonicalPath: '/free-ai-api',
  ogImageAlt: 'Free AI APIs — Zero-Card Recurring Providers & Verified Models on Wireseal',
  keywords: [
    'best free AI APIs',
    'free LLM API no credit card',
    'zero-card AI API providers',
    'free OpenAI compatible API',
    'free Anthropic API gateway',
    'Zero Data Retention free LLM API',
  ],
});

export const metadata: Metadata = {
  ...BASE_PILLAR_METADATA,
  openGraph: {
    ...BASE_PILLAR_METADATA.openGraph,
    images: [
      {
        url: OG_IMAGE_URL,
        width: 1200,
        height: 630,
        alt: 'Free AI APIs — Zero-Card Recurring Providers & Verified Models on Wireseal',
      },
    ],
  },
  twitter: {
    ...BASE_PILLAR_METADATA.twitter,
    images: [OG_IMAGE_URL],
  },
};

const CLI_QUICKSTART = `npx @wireseal/cli init`;

const CURL_QUICKSTART = `curl ${SEO_API_URL}/v1/chat/completions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"wireseal/never-stop:redact","messages":[{"role":"user","content":"Hello"}]}'`;

const SDK_QUICKSTART = `import { createWiresealClient } from "@wireseal/sdk";
const client = createWiresealClient({ apiKey: process.env.WIRESEAL_API_KEY! });
const { data, meta } = await client.chat.completions.create({
  model: "deepseek/deepseek-v4.1-flash-1214:never-stop:redact",
  messages: [{ role: "user", content: "Summarize this PR diff." }],
});
console.log(data.choices[0]?.message.content, meta.receiptId);`;

function buildPillarFaqs(): readonly SeoFaqItem[] {
  const oauthNames = STATS.oauthProviders.map((p) => p.name).join(', ');
  const zdrNames = STATS.zdrProviders.map((p) => p.name).join(', ');
  return [
    {
      question: 'Which AI APIs are free without a credit card?',
      answer: `Wireseal tracks recurring $0.00 zero-card AI providers with no finite starter-credit traps. Highlights include 1-Click OAuth pools (${oauthNames}), zero-signup remote cloud pools (AI Horde, BlockRun, Kilo Gateway), and recurring free BYOK tiers such as Google AI Studio, Groq Free, NVIDIA NIM, Munito EU ZDR, Vaaya AI, CLōD, and Cohere Trial.`,
    },
    {
      question: 'How do you avoid hitting free AI API rate limits?',
      answer: `Stack multiple zero-card pools behind one Wireseal wsl_live_ key at 0% BYOK markup (up to ${STATS.maxCredentialsPerUser} AES-256-GCM encrypted slots in /keys) and append :never-stop or call wireseal/never-stop. When one upstream returns HTTP 402 or 429, Wireseal fails over to another healthy provider, while :compact shrinks repetitive stack traces and :cache serves deterministic repeat prompts from Cloudflare Edge Cache at $0 upstream quota.`,
    },
    {
      question: 'Which free LLM APIs support Zero Data Retention (ZDR)?',
      answer: `Wireseal routes fail-closed Zero Data Retention (no training, no prompt retention) across eligible ZDR free providers including ${zdrNames}. Appending :zdr (or toggling ZDR-Only on a Scoped Virtual Key) returns HTTP 422 (zdr_route_unavailable) if no ZDR route exists, and pairs with RAM-only :redact secret scrubbing and Ed25519 receipts compacted every 15 min into a C2SP Merkle log.`,
    },
    {
      question: 'Can I use free AI APIs with OpenAI SDK, Anthropic Claude Code, Cursor, and MCP?',
      answer: `Yes. Wireseal exposes OpenAI Chat Completions (${SEO_API_URL}/v1/chat/completions), OpenAI Responses (${SEO_API_URL}/v1/responses), native Anthropic Messages (${SEO_API_URL}/v1/messages for Claude Code), Streamable HTTP MCP (${SEO_API_URL}/mcp), Calibrated Decisions (/v1/decisions), and multimodal endpoints behind a single $0.00 wsl_live_ key with 0% BYOK markup and Anti-StealC tool-call safety.`,
    },
  ];
}

export default function FreeAiApiPillarPage() {
  const topModels = getTopFlagshipModels(10);
  const providerCounts = getProviderModelCounts();
  const faqs = buildPillarFaqs();

  const jsonLd = buildArticleGraphJsonLd({
    canonicalPath: '/free-ai-api',
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'Free AI APIs', path: '/free-ai-api' },
    ],
    headline: PILLAR_TITLE,
    description: PILLAR_DESCRIPTION,
    faqs,
  });

  return (
    <div className="mx-auto w-full max-w-5xl space-y-9 px-5 py-6 pb-16 sm:px-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 text-xs">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-muted-foreground">
          <Link href="/" className="hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            Free APIs
          </span>
        </nav>

        <span className="font-mono text-[11px] text-muted-foreground">
          Updated {SEO_UPDATED_LABEL}
        </span>
      </div>

      {/* Header + 4-Cell Spec Strip */}
      <header className="space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
              Free AI APIs — Zero-Card Providers
            </h1>
            <p className="max-w-xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
              One open-source key across {STATS.providerCount} zero-card free pools with auto-failover,{' '}
              <code dir="ltr" className="font-mono text-foreground">:zdr</code>, and Ed25519 receipts.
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
              href="/models"
              className="instrument-press inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border px-3.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface"
            >
              <span>All Models</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-4">
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">Cost &amp; Markup</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-verified tabular-nums">
              $0.00 · 0%
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">Zero-Card Pools</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-foreground tabular-nums">
              {STATS.providerCount} Providers
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">ZDR Free Pools</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-verified tabular-nums">
              {STATS.zdrProviders.length} ZDR
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">Protocols</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-foreground">
              OpenAI · Claude · MCP
            </dd>
          </div>
        </dl>
      </header>

      {/* Single Tabbed Quickstart */}
      <section aria-labelledby="quickstart-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="quickstart-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Quickstart
          </h2>
          <Link href="/connect" className="text-xs text-muted-foreground hover:text-foreground">
            All SDK &amp; IDE configs →
          </Link>
        </div>

        <CodeSnippetTabs
          ariaLabel="Wireseal quickstart examples"
          tabs={[
            { id: 'cli', label: 'CLI', code: CLI_QUICKSTART, caption: 'Auto-setup coding tools' },
            { id: 'curl', label: 'cURL', code: CURL_QUICKSTART, caption: 'POST /v1/chat/completions' },
            { id: 'ts', label: 'TypeScript', code: SDK_QUICKSTART, caption: '@wireseal/sdk' },
          ]}
        />
      </section>

      {/* Model-Family & Modality Hubs (all 10 links cleanly scannable) */}
      <section aria-labelledby="dedicated-hubs-heading" className="space-y-3">
        <h2 id="dedicated-hubs-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Browse by Model Family or Modality
        </h2>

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

      {/* Flagship Free Models Table */}
      <section aria-labelledby="top-models-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="top-models-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Top Free Models
          </h2>
          <Link href="/models" className="text-xs text-verified hover:underline">
            Browse all {STATS.totalModels} models →
          </Link>
        </div>

        <div
          className="overflow-x-auto border-y border-border"
          tabIndex={0}
          role="region"
          aria-label="Flagship free models table"
        >
          <table className="w-full min-w-[640px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-3 text-start font-medium">Model</th>
                <th className="px-3 py-2.5 text-end font-medium">Context</th>
                <th className="px-3 py-2.5 text-end font-medium">Speed</th>
                <th className="px-3 py-2.5 text-start font-medium">Pools</th>
                <th className="py-2.5 ps-3 text-end font-medium">Privacy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {topModels.map((model) => {
                const uniqueProviders = Array.from(new Set(model.routes.map((r) => r.provider)));
                const primaryProvider = uniqueProviders[0];
                const hasZdr = model.routes.some((r) => r.privacyPolicy === 'zdr');
                const brandKey = getModelBrandKey(model.id);

                return (
                  <tr key={model.id} className="transition-colors hover:bg-surface">
                    <td className="py-2.5 pe-3">
                      <Link
                        href={getModelPageHref(model.id)}
                        prefetch={false}
                        className="group inline-flex items-center gap-2"
                      >
                        <BrandIcon
                          brandKey={brandKey}
                          size={14}
                          className="shrink-0 text-muted-foreground group-hover:text-foreground"
                        />
                        <span className="font-medium text-foreground group-hover:text-verified">
                          {model.name}
                        </span>
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-end font-mono text-[11px] text-foreground tabular-nums">
                      {formatContextLength(model.contextLength)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-end font-mono text-[11px] text-secondary-foreground tabular-nums">
                      ~{model.typicalTokPerSec} tok/s
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-[11px] text-secondary-foreground">
                      <span className="font-mono text-foreground tabular-nums">{uniqueProviders.length}</span>
                      {primaryProvider && (
                        <span className="ms-1 text-muted-foreground">
                          ({formatProviderShort(primaryProvider)}
                          {uniqueProviders.length > 1 ? '+' : ''})
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-2.5 ps-3 text-end font-mono text-[10.5px]">
                      {hasZdr ? (
                        <span className="inline-flex items-center gap-1 text-verified">
                          <ShieldCheck className="size-3" aria-hidden="true" />
                          <span>ZDR</span>
                        </span>
                      ) : (
                        <span className="text-muted-foreground">Non-ZDR</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Guides & Comparisons Strip */}
      <section aria-labelledby="hub-links-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="hub-links-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Setup Guides &amp; Gateway Comparisons
          </h2>
          <div className="flex items-center gap-4 text-xs">
            <Link href="/guides" className="text-verified hover:underline">
              All Guides →
            </Link>
            <Link href="/compare" className="text-muted-foreground hover:text-foreground">
              All Comparisons →
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {GUIDE_PAGES.map((guide) => (
            <Link
              key={guide.slug}
              href={`/guides/${guide.slug}`}
              className="group flex items-center justify-between gap-2 bg-background px-3.5 py-3 text-xs font-medium text-foreground transition-colors hover:bg-surface hover:text-verified"
            >
              <span className="truncate">{guide.shortTitle}</span>
              <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground group-hover:text-verified" aria-hidden="true" />
            </Link>
          ))}
          {COMPARE_PAGES.map((comp) => (
            <Link
              key={comp.slug}
              href={`/compare/${comp.slug}`}
              className="group flex items-center justify-between gap-2 bg-background px-3.5 py-3 text-xs font-medium text-foreground transition-colors hover:bg-surface hover:text-verified"
            >
              <span className="truncate">vs {comp.competitor}</span>
              <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground group-hover:text-verified" aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>

      {/* Collapsible Full Provider List + FAQ */}
      <section aria-labelledby="faq-heading" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 id="faq-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Providers Directory &amp; FAQ
          </h2>
          <Link href="/providers" className="text-xs text-verified hover:underline">
            Open /providers →
          </Link>
        </div>

        <div className="divide-y divide-border border-y border-border">
          <details className="group py-3">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-foreground">
              <span>All {PROVIDER_LIST.length} zero-card free providers &amp; quotas</span>
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
            </summary>
            <div
              className="mt-3 overflow-x-auto border-t border-border"
              tabIndex={0}
              role="region"
              aria-label="Zero-card providers directory table"
            >
              <table className="w-full min-w-[660px] border-collapse text-start text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground">
                    <th className="py-2 pe-3 text-start font-medium">Provider</th>
                    <th className="px-3 py-2 text-start font-medium">Access</th>
                    <th className="px-3 py-2 text-start font-medium">Free Limits</th>
                    <th className="py-2 ps-3 text-end font-medium">Models</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/80">
                  {PROVIDER_LIST.map((provider) => {
                    const count = providerCounts[provider.id];
                    return (
                      <tr key={provider.id} className="hover:bg-surface">
                        <td className="whitespace-nowrap py-2.5 pe-3">
                          <div className="flex items-center gap-1.5">
                            <Link
                              href={`/providers/${provider.id}`}
                              prefetch={false}
                              className="font-medium text-foreground hover:text-verified"
                            >
                              {provider.name}
                            </Link>
                            <a
                              href={provider.signupUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Official signup for ${provider.name}`}
                              className="text-muted-foreground hover:text-foreground"
                            >
                              <ExternalLink className="size-3" aria-hidden="true" />
                            </a>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[10.5px] text-secondary-foreground">
                          {getProviderAccessLabel(provider)}
                        </td>
                        <td className="max-w-[320px] px-3 py-2.5 text-[11px] text-secondary-foreground">
                          {provider.freeLimits}
                        </td>
                        <td className="whitespace-nowrap py-2.5 ps-3 text-end font-mono text-[11px] text-foreground tabular-nums">
                          {count?.total ?? 0}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>

          {faqs.map((faq) => (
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
        </div>
      </section>
    </div>
  );
}
