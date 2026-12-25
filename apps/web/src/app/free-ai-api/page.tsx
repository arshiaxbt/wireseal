// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ArrowUpRight,
  ChevronRight,
  ExternalLink,
  KeyRound,
  Terminal,
  Zap,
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
import { formatContextLength, formatModalitiesLabel } from '@/lib/utils';
import { formatProviderShort } from '@/lib/catalog-utils';
import { BrandIcon, getModelBrandKey } from '@/components/brand-icon';
import { CopyButton } from '@/components/copy-button';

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

const CURL_QUICKSTART = `curl ${SEO_API_URL}/v1/chat/completions \\
  -H "Authorization: Bearer wsl_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"wireseal/never-stop:redact","messages":[{"role":"user","content":"Hello"}]}'
# Verified headers: X-Wireseal-Receipt-Id, X-Wireseal-Model-Served, X-Wireseal-Signature`;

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
  const topModels = getTopFlagshipModels(12);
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
    <div className="mx-auto w-full max-w-[1360px] space-y-9 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* Breadcrumb & Freshness */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5 text-xs">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          <Link href="/" className="transition-colors hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            Free AI APIs
          </span>
        </nav>

        <span className="font-mono text-[11px] text-muted-foreground">
          Updated {SEO_UPDATED_LABEL}
        </span>
      </div>

      {/* Clean Wireseal 3C Ledger Header — ZERO kicker chips, ZERO nested summary boxes */}
      <header className="space-y-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
              Free AI APIs — Zero-Card Providers
            </h1>
            <p className="max-w-2xl text-xs text-muted-foreground sm:text-sm">
              Verified free models across OpenAI, Anthropic, and MCP endpoints — 0% BYOK markup, fail-closed{' '}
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
              <span>Explore Models</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-4">
          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">Cost &amp; Markup</dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-verified tabular-nums">
              $0.00 · 0%
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">Zero-Card Pools</dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-foreground tabular-nums">
              {STATS.providerCount} Providers
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">ZDR Free Pools</dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-verified tabular-nums">
              {STATS.zdrProviders.length} ZDR
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">Protocols</dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-foreground">
              OpenAI · Claude · MCP
            </dd>
          </div>
        </dl>
      </header>

      {/* 6-Line Quickstart (cURL & @wireseal/sdk) */}
      <section aria-labelledby="quickstart-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2
            id="quickstart-heading"
            className="flex items-center gap-2 text-sm font-semibold text-foreground"
          >
            <Terminal className="size-4 text-verified" aria-hidden="true" />
            <span>Quickstart</span>
          </h2>
          <Link
            href="/connect"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>All SDK &amp; IDE snippets</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-inset">
            <div className="flex items-center justify-between border-b border-border bg-surface px-3.5 py-2">
              <span className="font-mono text-[11px] font-medium text-foreground">cURL</span>
              <CopyButton value={CURL_QUICKSTART} label="Copy" copiedLabel="Copied" />
            </div>
            <pre
              tabIndex={0}
              aria-label="Quickstart code snippet"
              className="overflow-x-auto p-3.5 text-[11px] leading-relaxed text-secondary-foreground"
            >
              <code dir="ltr">{CURL_QUICKSTART}</code>
            </pre>
          </div>

          <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-inset">
            <div className="flex items-center justify-between border-b border-border bg-surface px-3.5 py-2">
              <span className="font-mono text-[11px] font-medium text-foreground">
                @wireseal/sdk (TypeScript)
              </span>
              <CopyButton value={SDK_QUICKSTART} label="Copy" copiedLabel="Copied" />
            </div>
            <pre
              tabIndex={0}
              aria-label="Quickstart code snippet"
              className="overflow-x-auto p-3.5 text-[11px] leading-relaxed text-secondary-foreground"
            >
              <code dir="ltr">{SDK_QUICKSTART}</code>
            </pre>
          </div>
        </div>
      </section>

      {/* Flagship Free Models Table */}
      <section aria-labelledby="top-models-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2
            id="top-models-heading"
            className="flex items-center gap-2 text-sm font-semibold text-foreground"
          >
            <Zap className="size-4 text-verified" aria-hidden="true" />
            <span>Flagship Free Models</span>
          </h2>
          <Link
            href="/models"
            className="inline-flex items-center gap-1 text-xs font-medium text-verified hover:underline"
          >
            <span>Browse all models</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div
          className="overflow-x-auto border-y border-border"
          tabIndex={0}
          role="region"
          aria-label="Flagship free models table"
        >
          <table className="w-full min-w-[760px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-3 text-start font-medium">Model</th>
                <th className="px-3 py-2.5 text-start font-medium">Context</th>
                <th className="px-3 py-2.5 text-start font-medium">Speed</th>
                <th className="px-3 py-2.5 text-start font-medium">Free Pools</th>
                <th className="px-3 py-2.5 text-start font-medium">ZDR Status</th>
                <th className="py-2.5 ps-3 text-start font-medium">Modalities</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {topModels.map((model) => {
                const uniqueProviders = Array.from(new Set(model.routes.map((r) => r.provider)));
                const primaryProvider = uniqueProviders[0];
                const hasZdr = model.routes.some((r) => r.privacyPolicy === 'zdr');
                const brandKey = getModelBrandKey(model.id);

                return (
                  <tr key={model.id} className="transition-colors duration-150 hover:bg-surface">
                    <td className="py-3 pe-3">
                      <Link
                        href={getModelPageHref(model.id)}
                        prefetch={false}
                        className="group inline-flex items-start gap-2"
                      >
                        <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded border border-border bg-surface text-muted-foreground group-hover:text-foreground">
                          <BrandIcon brandKey={brandKey} size={12} />
                        </span>
                        <span className="min-w-0">
                          <span className="block font-semibold text-foreground group-hover:text-verified">
                            {model.name}
                          </span>
                          <code
                            dir="ltr"
                            className="block font-mono text-[10px] text-muted-foreground"
                          >
                            {model.id}
                          </code>
                        </span>
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-foreground tabular-nums">
                      {formatContextLength(model.contextLength)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-secondary-foreground tabular-nums">
                      ~{model.typicalTokPerSec} tok/s
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span className="font-mono text-[11px] font-medium text-foreground tabular-nums">
                        {uniqueProviders.length}{' '}
                        {uniqueProviders.length === 1 ? 'pool' : 'pools'}
                      </span>
                      {primaryProvider && (
                        <Link
                          href={`/providers/${primaryProvider}`}
                          prefetch={false}
                          className="ms-1.5 text-[10px] text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground"
                        >
                          ({formatProviderShort(primaryProvider)}
                          {uniqueProviders.length > 1 ? '+' : ''})
                        </Link>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      {hasZdr ? (
                        <span className="inline-flex items-center gap-1 rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-verified">
                          ZDR (:zdr)
                        </span>
                      ) : model.privacyPolicy === 'upstream-logs-no-train' ? (
                        <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground">
                          Logs · No Train
                        </span>
                      ) : (
                        <span className="rounded border border-degraded-border bg-degraded-bg px-1.5 py-0.5 font-mono text-[10px] text-degraded">
                          Non-ZDR
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-3 ps-3 text-[11px] text-muted-foreground">
                      {formatModalitiesLabel(model)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Complete Directory of Zero-Card Providers */}
      <section aria-labelledby="providers-directory-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="providers-directory-heading" className="text-sm font-semibold text-foreground">
            Zero-Card Providers Directory
          </h2>
          <Link
            href="/providers"
            className="inline-flex items-center gap-1 text-xs font-medium text-verified hover:underline"
          >
            <span>Providers Hub</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div
          className="overflow-x-auto border-y border-border"
          tabIndex={0}
          role="region"
          aria-label="Zero-card providers directory table"
        >
          <table className="w-full min-w-[820px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-3 text-start font-medium">#</th>
                <th className="px-3 py-2.5 text-start font-medium">Provider</th>
                <th className="px-3 py-2.5 text-start font-medium">Access Mode</th>
                <th className="px-3 py-2.5 text-start font-medium">Recurring Free Limits</th>
                <th className="px-3 py-2.5 text-start font-medium">Reset</th>
                <th className="px-3 py-2.5 text-start font-medium">ZDR</th>
                <th className="py-2.5 ps-3 text-end font-medium">Models</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {PROVIDER_LIST.map((provider, index) => {
                const count = providerCounts[provider.id];
                const accessLabel = getProviderAccessLabel(provider);

                return (
                  <tr
                    key={provider.id}
                    className="transition-colors duration-150 hover:bg-surface"
                  >
                    <td className="whitespace-nowrap py-3 pe-3 font-mono text-[11px] text-muted-foreground tabular-nums">
                      {String(index + 1).padStart(2, '0')}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/providers/${provider.id}`}
                          prefetch={false}
                          className="font-semibold text-foreground transition-colors hover:text-verified"
                        >
                          {provider.name}
                        </Link>
                        <a
                          href={provider.signupUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Official signup for ${provider.name}`}
                          className="text-muted-foreground transition-colors hover:text-foreground"
                        >
                          <ExternalLink className="size-3" aria-hidden="true" />
                        </a>
                      </div>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {provider.id}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span
                        className={
                          provider.oauthSupported
                            ? 'inline-flex rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-verified'
                            : 'inline-flex rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground'
                        }
                      >
                        {accessLabel}
                      </span>
                    </td>
                    <td className="max-w-[330px] px-3 py-3 text-[11px] leading-snug text-secondary-foreground">
                      {provider.freeLimits}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-muted-foreground">
                      {provider.resetSchedule}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      {provider.privacyPolicy === 'zdr' ? (
                        <span className="inline-flex rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-verified">
                          ZDR
                        </span>
                      ) : provider.privacyPolicy === 'upstream-logs-no-train' ? (
                        <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground">
                          Logs · No Train
                        </span>
                      ) : (
                        <span className="rounded border border-degraded-border bg-degraded-bg px-1.5 py-0.5 font-mono text-[10px] text-degraded">
                          Non-ZDR
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-3 ps-3 text-end font-mono text-[11px] font-medium text-foreground tabular-nums">
                      {count?.total ?? 0}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Dedicated Free Model-Family & Modality API Hubs (all 10 /free* hubs) */}
      <section aria-labelledby="dedicated-hubs-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="dedicated-hubs-heading" className="text-sm font-semibold text-foreground">
            Free Model-Family &amp; Modality API Hubs
          </h2>
          <Link href="/models" className="text-xs font-medium text-verified hover:underline">
            Interactive Catalog →
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-5">
          {MODEL_FAMILY_HUBS.map((hub) => (
            <Link
              key={hub.family}
              href={`/free/${hub.family}`}
              className="group flex flex-col justify-between gap-2 bg-background p-4 transition-colors hover:bg-surface"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground group-hover:text-verified">
                  {hub.shortTitle}
                </span>
                <ArrowUpRight className="size-3.5 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
              </div>
              <p className="text-[11px] leading-snug text-muted-foreground">
                {hub.familyLabel} zero-card routes
              </p>
            </Link>
          ))}
          {MULTIMODAL_HUB_LIST.map((hub) => (
            <Link
              key={hub.slug}
              href={`/${hub.slug}`}
              className="group flex flex-col justify-between gap-2 bg-background p-4 transition-colors hover:bg-surface"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground group-hover:text-verified">
                  {hub.shortTitle}
                </span>
                <ArrowUpRight className="size-3.5 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
              </div>
              <code dir="ltr" className="font-mono text-[10.5px] text-muted-foreground">
                {hub.endpointLabel}
              </code>
            </Link>
          ))}
        </div>
      </section>

      {/* Quick Links to Comparisons & Developer Guides */}
      <section aria-labelledby="hub-links-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="hub-links-heading" className="text-sm font-semibold text-foreground">
            Comparisons &amp; Setup Guides
          </h2>
          <div className="flex items-center gap-4 text-xs">
            <Link href="/compare" className="font-medium text-verified hover:underline">
              Compare
            </Link>
            <Link href="/guides" className="font-medium text-verified hover:underline">
              Guides
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-px border-y border-border bg-border md:grid-cols-2">
          {COMPARE_PAGES.map((comp) => (
            <Link
              key={comp.slug}
              href={`/compare/${comp.slug}`}
              className="group flex flex-col justify-between gap-2.5 bg-background p-4 transition-colors hover:bg-surface"
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-verified">
                    Gateway Comparison
                  </span>
                  <ArrowUpRight
                    className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
                    aria-hidden="true"
                  />
                </div>
                <h3 className="text-sm font-semibold text-foreground group-hover:text-verified">
                  Wireseal vs {comp.competitor}
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {comp.metaDescription}
                </p>
              </div>
            </Link>
          ))}

          {GUIDE_PAGES.map((guide) => (
            <Link
              key={guide.slug}
              href={`/guides/${guide.slug}`}
              className="group flex flex-col justify-between gap-2.5 bg-background p-4 transition-colors hover:bg-surface"
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Setup Guide · {guide.categoryBadge}
                  </span>
                  <ArrowUpRight
                    className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
                    aria-hidden="true"
                  />
                </div>
                <h3 className="text-sm font-semibold text-foreground group-hover:text-verified">
                  {guide.shortTitle}
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {guide.metaDescription}
                </p>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* Collapsible FAQ (matches FAQPage JSON-LD 1-to-1) */}
      <section aria-labelledby="faq-heading" className="space-y-3">
        <h2 id="faq-heading" className="text-sm font-semibold text-foreground">
          FAQ
        </h2>
        <div className="divide-y divide-border border-y border-border">
          {faqs.map((faq) => (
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
    </div>
  );
}
