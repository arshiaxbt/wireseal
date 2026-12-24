// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  KeyRound,
  ShieldCheck,
  Terminal,
  Zap,
} from 'lucide-react';
import { PROVIDER_LIST } from '@wireseal/shared/models';
import { getModelPageHref } from '@/lib/model-slugs';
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
import {
  formatContextLength,
  formatModalitiesLabel,
  formatProviderShort,
} from '@/lib/utils';
import { BrandIcon, getModelBrandKey } from '@/components/brand-icon';
import { CopyButton } from '@/components/copy-button';

const STATS = getLiveCatalogStats();

const PILLAR_TITLE = `Best Free AI APIs (2026) — ${STATS.providerCount} Zero-Card Providers`;
const PILLAR_DESCRIPTION = `All ${STATS.providerCount} truly $0.00 recurring free AI APIs & ${STATS.totalModels} verified 2026 models — zero credit card, 0% BYOK markup, ZDR failover & Ed25519 receipts.`;

export const metadata: Metadata = buildSeoMetadata({
  title: PILLAR_TITLE,
  description: PILLAR_DESCRIPTION,
  canonicalPath: '/free-ai-api',
  ogImageAlt: `Best Free AI APIs in 2026 — ${STATS.providerCount} Zero-Card Providers & ${STATS.totalModels} Verified Models on Wireseal`,
  keywords: [
    'best free AI APIs 2026',
    'free LLM API no credit card',
    'zero-card AI API providers',
    'free OpenAI compatible API',
    'free Anthropic API gateway',
    'Zero Data Retention free LLM API',
  ],
});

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
      question: 'Which AI APIs are truly free without a credit card in 2026?',
      answer: `Wireseal audits ${STATS.providerCount} truly $0.00 recurring zero-card AI providers (${STATS.totalModels} live-verified 2026 models: ${STATS.llmCount} LLMs + ${STATS.mediaCount} multimodal and calibrated decision models) with zero finite starter-credit traps. Highlights include ${STATS.oauthProviders.length} 1-Click OAuth pools (${oauthNames}), ${STATS.zeroSignupProviders.length} zero-signup remote cloud pools (AI Horde, BlockRun), and major free BYOK tiers such as Google AI Studio, Groq Free, NVIDIA NIM, Munito EU ZDR, Vaaya AI, CLōD, and Cohere Trial.`,
    },
    {
      question: 'How do you avoid hitting free AI API rate limits?',
      answer: `Stack multiple zero-card pools behind one Wireseal wsl_live_ key at 0% BYOK markup (up to ${STATS.maxCredentialsPerUser} AES-256-GCM encrypted slots in /keys) and append :never-stop or call wireseal/never-stop. When one upstream returns HTTP 402 or 429, Wireseal deterministically fails over to another healthy provider, while :compact shrinks repetitive stack traces and :cache serves deterministic repeat prompts from Cloudflare Edge Cache at $0 upstream quota.`,
    },
    {
      question: 'Which free LLM APIs support Zero Data Retention (ZDR)?',
      answer: `${STATS.zdrProviders.length} of Wireseal's ${STATS.providerCount} zero-card providers enforce Zero Data Retention (no training, no prompt retention): ${zdrNames}. Appending :zdr (or toggling ZDR-Only on a Scoped Virtual Key) fails closed with HTTP 422 (zdr_route_unavailable) if zero ZDR routes exist, and combines with RAM-only :redact secret scrubbing and Ed25519 receipts compacted every 15 min into a C2SP Merkle log.`,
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
      { name: 'Best Free AI APIs (2026)', path: '/free-ai-api' },
    ],
    headline: PILLAR_TITLE,
    description: PILLAR_DESCRIPTION,
    faqs,
  });

  return (
    <div className="mx-auto w-full max-w-5xl space-y-10 px-4 py-8 sm:px-6">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* Breadcrumb & Freshness */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4 text-xs">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          <Link href="/" className="transition-colors hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            Best Free AI APIs (2026)
          </span>
        </nav>

        <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
          <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
          <span>Updated: {SEO_UPDATED_LABEL}</span>
        </span>
      </div>

      {/* Hero + Answer-First GEO Summary Box (Top 25%) */}
      <header className="space-y-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 rounded border border-verified-border bg-verified-bg px-2 py-0.5 font-mono font-medium text-emerald-500">
                <ShieldCheck className="size-3" aria-hidden="true" />
                <span>100% Zero-Card · $0.00 Recurring</span>
              </span>
              <span className="rounded border border-border bg-surface px-2 py-0.5 font-mono text-muted-foreground">
                0% BYOK Markup Forever
              </span>
              <span className="rounded border border-border bg-surface px-2 py-0.5 font-mono text-muted-foreground">
                Ed25519 + 15 min C2SP Merkle
              </span>
            </div>

            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              Best Free AI APIs in 2026 — {STATS.providerCount} Zero-Card Providers &amp;{' '}
              {STATS.totalModels} Verified Models
            </h1>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href="/keys"
              className="cta-glint instrument-press inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground hover:opacity-95"
            >
              <KeyRound className="size-3.5" aria-hidden="true" />
              <span>Get Free Gateway Key</span>
            </Link>
            <Link
              href="/models"
              className="instrument-press inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-transparent px-3.5 py-2.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface"
            >
              <span>Explore {STATS.totalModels} Models</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        {/* Answer-First Summary Box */}
        <section
          aria-label="Answer-first summary"
          className="space-y-4 rounded-xl border border-border bg-surface p-5"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <CheckCircle2 className="size-4 text-emerald-500" aria-hidden="true" />
            <span>Answer-First Summary (2026 Verified Catalog)</span>
          </div>
          <p className="text-sm leading-relaxed text-secondary-foreground">
            <strong className="font-semibold text-foreground">Wireseal</strong> is an{' '}
            <Link href="/about" className="text-foreground underline underline-offset-4">
              open-source, $0.00 recurring AI API gateway
            </Link>{' '}
            (
            <a
              href="https://github.com/arshiaxbt/wireseal/blob/main/LICENSE"
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline underline-offset-4"
            >
              AGPL-3.0 server, Apache-2.0 SDKs &amp; CLI
            </a>
            ) unifying{' '}
            <strong className="font-semibold text-foreground">
              {STATS.providerCount} truly zero-credit-card providers
            </strong>{' '}
            and{' '}
            <strong className="font-semibold text-foreground">
              {STATS.totalModels} live-verified 2026 models
            </strong>{' '}
            ({STATS.llmCount} frontier LLMs + {STATS.mediaCount} multimodal &amp; calibrated
            decision models) behind{' '}
            <Link href="/developers" className="text-foreground underline underline-offset-4">
              OpenAI, Anthropic (
              <code dir="ltr" className="font-mono text-foreground">
                /v1/messages
              </code>
              ), Responses, and MCP endpoints
            </Link>{' '}
            with{' '}
            <a href="/pricing.md" className="font-semibold text-foreground underline underline-offset-4">
              0% BYOK markup forever
            </a>
            . Every response is sealed with an Ed25519 receipt compacted every{' '}
            <strong className="font-semibold text-foreground">15 min</strong> into an{' '}
            <a
              href="https://datatracker.ietf.org/doc/html/rfc6962"
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline underline-offset-4"
            >
              RFC 6962
            </a>{' '}
            <a
              href="https://c2sp.org/tlog-checkpoint"
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline underline-offset-4"
            >
              C2SP Merkle log
            </a>
            , while fail-closed{' '}
            <code dir="ltr" className="font-mono text-foreground">
              :zdr
            </code>{' '}
            returns <strong className="font-semibold text-foreground">HTTP 422</strong> instead of
            leaking prompts to training tiers. See{' '}
            <Link href="/compare" className="text-foreground underline underline-offset-4">
              gateway comparisons
            </Link>{' '}
            or propose a new zero-card provider via{' '}
            <Link href="/contact" className="text-foreground underline underline-offset-4">
              direct support
            </Link>
            .
          </p>

          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3 lg:grid-cols-6">
            <div className="bg-background px-3.5 py-3">
              <dt className="text-[11px] text-muted-foreground">Recurring Cost</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-emerald-500 tabular-nums">
                $0.00 · 0%
              </dd>
              <p className="mt-0.5 text-[10px] text-muted-foreground">No card · 0% BYOK fee</p>
            </div>
            <div className="bg-background px-3.5 py-3">
              <dt className="text-[11px] text-muted-foreground">Zero-Card Pools</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                {STATS.providerCount} Providers
              </dd>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {STATS.oauthProviders.length} 1-Click OAuth · {STATS.zeroSignupProviders.length}{' '}
                Keyless
              </p>
            </div>
            <div className="bg-background px-3.5 py-3">
              <dt className="text-[11px] text-muted-foreground">Verified Models</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                {STATS.totalModels} Models
              </dd>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {STATS.llmCount} LLMs + {STATS.mediaCount} Media
              </p>
            </div>
            <div className="bg-background px-3.5 py-3">
              <dt className="text-[11px] text-muted-foreground">ZDR Free Pools</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-emerald-500 tabular-nums">
                {STATS.zdrProviders.length} ZDR
              </dd>
              <p className="mt-0.5 text-[10px] text-muted-foreground">Fail-closed HTTP 422</p>
            </div>
            <div className="bg-background px-3.5 py-3">
              <dt className="text-[11px] text-muted-foreground">Proof Ledger</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                15 min C2SP
              </dd>
              <p className="mt-0.5 text-[10px] text-muted-foreground">Ed25519 + RFC 6962</p>
            </div>
            <div className="bg-background px-3.5 py-3">
              <dt className="text-[11px] text-muted-foreground">Protocols</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-foreground">
                OAI · Anth · MCP
              </dd>
              <p className="mt-0.5 text-[10px] text-muted-foreground">OpenAI, Claude, MCP</p>
            </div>
          </dl>
        </section>
      </header>

      {/* 6-Line Quickstart (cURL & @wireseal/sdk) */}
      <section aria-labelledby="quickstart-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2
              id="quickstart-heading"
              className="flex items-center gap-2 text-base font-semibold text-foreground"
            >
              <Terminal className="size-4 text-emerald-500" aria-hidden="true" />
              <span>60-Second Quickstart (cURL &amp; @wireseal/sdk)</span>
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Connect any 1-Click OAuth or zero-card BYOK pool in{' '}
              <Link href="/keys" className="text-foreground underline underline-offset-4">
                /keys
              </Link>{' '}
              and call one unified endpoint with Never-Stop failover and RAM-only{' '}
              <code dir="ltr" className="font-mono text-foreground">
                :redact
              </code>{' '}
              secret scrubbing.
            </p>
          </div>
          <Link
            href="/connect"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>All SDK &amp; IDE snippets</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="overflow-hidden rounded-xl border border-border bg-inset">
            <div className="flex items-center justify-between border-b border-border bg-surface px-3.5 py-2">
              <span className="font-mono text-[11px] font-medium text-foreground">
                cURL — OpenAI-Compatible + Ed25519 Receipts
              </span>
              <CopyButton value={CURL_QUICKSTART} label="Copy" copiedLabel="Copied" />
            </div>
            <pre className="overflow-x-auto p-3.5 text-[11px] leading-relaxed text-secondary-foreground">
              <code dir="ltr">{CURL_QUICKSTART}</code>
            </pre>
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-inset">
            <div className="flex items-center justify-between border-b border-border bg-surface px-3.5 py-2">
              <span className="font-mono text-[11px] font-medium text-foreground">
                TypeScript — npm i @wireseal/sdk (Apache-2.0)
              </span>
              <CopyButton value={SDK_QUICKSTART} label="Copy" copiedLabel="Copied" />
            </div>
            <pre className="overflow-x-auto p-3.5 text-[11px] leading-relaxed text-secondary-foreground">
              <code dir="ltr">{SDK_QUICKSTART}</code>
            </pre>
          </div>
        </div>
      </section>

      {/* Top 12 Flagship Free 2026 Models Table */}
      <section aria-labelledby="top-models-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2
              id="top-models-heading"
              className="flex items-center gap-2 text-base font-semibold text-foreground"
            >
              <Zap className="size-4 text-emerald-500" aria-hidden="true" />
              <span>Top 12 Flagship Free 2026 AI Models</span>
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Live-generated from Wireseal&apos;s verified catalog ({STATS.llmCount} LLMs +{' '}
              {STATS.mediaCount} image, audio, 3D, RAG &amp; decision models). Every model slug
              links to full route limits, Never-Stop failover chains, and SDK snippets.
            </p>
          </div>
          <Link
            href="/models"
            className="inline-flex items-center gap-1 text-xs font-medium text-emerald-500 hover:underline"
          >
            <span>Browse all {STATS.totalModels} models</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="overflow-x-auto border-y border-border">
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
                        className="group inline-flex items-start gap-2"
                      >
                        <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded border border-border bg-surface text-muted-foreground group-hover:text-foreground">
                          <BrandIcon brandKey={brandKey} size={12} />
                        </span>
                        <span className="min-w-0">
                          <span className="block font-semibold text-foreground group-hover:text-emerald-500">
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
                          className="ms-1.5 text-[10px] text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground"
                        >
                          ({formatProviderShort(primaryProvider)}
                          {uniqueProviders.length > 1 ? '+' : ''})
                        </Link>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      {hasZdr ? (
                        <span className="inline-flex items-center gap-1 rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-500">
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

      {/* Complete 2026 Directory of All 41 Truly $0.00 Zero-Card Providers */}
      <section aria-labelledby="providers-directory-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="providers-directory-heading" className="text-base font-semibold text-foreground">
              Complete 2026 Directory of All {STATS.providerCount} Truly $0.00 Zero-Card Providers
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Every provider below enforces a recurring $0.00 hard-stop free tier with zero credit
              card and zero finite starter-credit traps. Click any provider for exact limits,
              models, and failover snippets.
            </p>
          </div>
          <Link
            href="/providers"
            className="inline-flex items-center gap-1 text-xs font-medium text-emerald-500 hover:underline"
          >
            <span>Open Providers Hub</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="overflow-x-auto border-y border-border">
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
                          className="font-semibold text-foreground transition-colors hover:text-emerald-500"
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
                            ? 'inline-flex rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-500'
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
                        <span className="inline-flex rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-500">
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

      {/* Quick Links to Comparisons & Developer Guides */}
      <section aria-labelledby="hub-links-heading" className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="hub-links-heading" className="text-base font-semibold text-foreground">
              2026 Gateway Comparisons &amp; Developer Setup Guides
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Honest side-by-side gateway benchmarks and drop-in setup instructions for coding
              agents, IDEs, and fail-closed Zero Data Retention workflows.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <Link href="/compare" className="font-medium text-emerald-500 hover:underline">
              All Comparisons
            </Link>
            <Link href="/guides" className="font-medium text-emerald-500 hover:underline">
              All Setup Guides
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
                  <span className="font-mono text-[10px] uppercase tracking-wider text-emerald-500">
                    Gateway Comparison
                  </span>
                  <ArrowUpRight
                    className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
                    aria-hidden="true"
                  />
                </div>
                <h3 className="text-sm font-semibold text-foreground group-hover:text-emerald-500">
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
                <h3 className="text-sm font-semibold text-foreground group-hover:text-emerald-500">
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

      {/* Technical FAQ (matches FAQPage JSON-LD 1-to-1) */}
      <section aria-labelledby="faq-heading" className="space-y-4">
        <h2 id="faq-heading" className="text-base font-semibold text-foreground">
          Frequently Asked Questions — Free AI APIs in 2026
        </h2>
        <div className="divide-y divide-border border-y border-border">
          {faqs.map((faq) => (
            <div key={faq.question} className="space-y-1.5 py-4">
              <h3 className="text-sm font-semibold text-foreground">{faq.question}</h3>
              <p className="max-w-[78ch] text-xs leading-relaxed text-secondary-foreground">
                {faq.answer}
              </p>
            </div>
          ))}
        </div>

        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Methodology &amp; Verification Sources:{' '}
          <a
            href="https://github.com/arshiaxbt/wireseal/blob/main/LICENSE"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-4 hover:text-foreground"
          >
            Wireseal Open-Core License
          </a>
          {' · '}
          <a
            href="https://openrouter.ai/docs/faq#credits-and-fees"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-4 hover:text-foreground"
          >
            OpenRouter Fee Schedule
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
        </p>
      </section>
    </div>
  );
}
