// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  KeyRound,
  ShieldCheck,
  Terminal,
  Zap,
} from 'lucide-react';
import { getModelPageHref } from '@/lib/model-slugs';
import {
  buildArticleGraphJsonLd,
  buildSeoMetadata,
  getGuidePageBySlug,
  getLiveCatalogStats,
  getProviderAccessLabel,
  getZdrProviderModels,
  GUIDE_PAGES,
  resolveModelsByIds,
  SEO_UPDATED_LABEL,
} from '@/lib/seo-guides-data';
import {
  formatContextLength,
  formatModalitiesLabel,
  formatProviderShort,
} from '@/lib/utils';
import { BrandIcon, getModelBrandKey } from '@/components/brand-icon';
import { CopyButton } from '@/components/copy-button';

interface GuideDetailPageProps {
  readonly params: Promise<{ readonly slug: string }>;
}

export function generateStaticParams(): Array<{ slug: string }> {
  return GUIDE_PAGES.map((guide) => ({ slug: guide.slug }));
}

export async function generateMetadata({ params }: GuideDetailPageProps): Promise<Metadata> {
  const { slug } = await params;
  const guide = getGuidePageBySlug(slug);

  if (!guide) {
    return {
      title: 'Guide Not Found',
      robots: { index: false, follow: false },
    };
  }

  return buildSeoMetadata({
    title: guide.title,
    description: guide.metaDescription,
    canonicalPath: `/guides/${guide.slug}`,
    ogImageAlt: `${guide.shortTitle} — Wireseal 2026 Developer Setup Guide`,
    keywords: guide.targetKeywords,
  });
}

export default async function GuideDetailPage({ params }: GuideDetailPageProps) {
  const { slug } = await params;
  const guide = getGuidePageBySlug(slug);

  if (!guide) {
    notFound();
  }

  const stats = getLiveCatalogStats();
  const recommendedModels = resolveModelsByIds(guide.recommendedModelIds);
  const siblingGuides = GUIDE_PAGES.filter((g) => g.slug !== guide.slug);

  const jsonLd = buildArticleGraphJsonLd({
    canonicalPath: `/guides/${guide.slug}`,
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'Guides', path: '/guides' },
      { name: guide.shortTitle, path: `/guides/${guide.slug}` },
    ],
    headline: guide.headline,
    description: guide.metaDescription,
    faqs: guide.faqs,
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
          <Link href="/guides" className="transition-colors hover:text-foreground">
            Guides
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            {guide.shortTitle}
          </span>
        </nav>

        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
            <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
            <span>Updated: {SEO_UPDATED_LABEL}</span>
          </span>
          <Link
            href="/guides"
            className="inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>All Guides</span>
          </Link>
        </div>
      </div>

      {/* Hero + Answer-First TL;DR */}
      <header className="space-y-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 rounded border border-verified-border bg-verified-bg px-2 py-0.5 font-mono font-medium text-emerald-500">
                <BookOpen className="size-3" aria-hidden="true" />
                <span>{guide.categoryBadge}</span>
              </span>
              <span className="rounded border border-border bg-surface px-2 py-0.5 font-mono text-muted-foreground">
                $0.00 Recurring · 0% BYOK Markup
              </span>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              {guide.headline}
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
              href="/connect"
              className="instrument-press inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-transparent px-3.5 py-2.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface"
            >
              <Terminal className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Connect Tool</span>
            </Link>
          </div>
        </div>

        {/* Answer-First TL;DR Box */}
        <section
          aria-label="Answer-first summary"
          className="space-y-4 rounded-xl border border-border bg-surface p-5"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <CheckCircle2 className="size-4 text-emerald-500" aria-hidden="true" />
            <span>Answer-First TL;DR</span>
          </div>
          <p className="text-sm leading-relaxed text-secondary-foreground">{guide.tldr}</p>

          <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
            {guide.quickSpecs.map((spec) => (
              <div key={spec.label} className="bg-background px-3.5 py-3">
                <dt className="text-[11px] font-medium text-muted-foreground">{spec.label}</dt>
                <dd
                  dir={spec.mono ? 'ltr' : undefined}
                  className={
                    spec.mono
                      ? 'mt-1 truncate font-mono text-xs font-semibold text-emerald-500'
                      : 'mt-1 text-xs font-semibold text-foreground'
                  }
                >
                  {spec.value}
                </dd>
                <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{spec.detail}</p>
              </div>
            ))}
          </dl>
        </section>
      </header>

      {/* Numbered Step-by-Step Setup */}
      <section aria-labelledby="steps-heading" className="space-y-5">
        <div>
          <h2 id="steps-heading" className="text-base font-semibold text-foreground">
            Step-by-Step Setup
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Exact production endpoints, environment variables, and CLI flags — ready to copy and
            run.
          </p>
        </div>

        <ol className="space-y-4">
          {guide.steps.map((step) => (
            <li
              key={step.stepNumber}
              className="space-y-3 rounded-xl border border-border bg-surface p-5"
            >
              <div className="flex items-start gap-3">
                <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-verified-border bg-verified-bg font-mono text-xs font-semibold text-emerald-500">
                  {step.stepNumber}
                </span>
                <div className="min-w-0 space-y-1">
                  <h3 className="text-sm font-semibold text-foreground">{step.title}</h3>
                  <p className="text-xs leading-relaxed text-secondary-foreground">
                    {step.description}
                  </p>
                </div>
              </div>

              {step.code && (
                <div className="overflow-hidden rounded-lg border border-border bg-inset">
                  <div className="flex items-center justify-between border-b border-border bg-surface px-3.5 py-2">
                    <span className="font-mono text-[11px] font-medium text-foreground">
                      {step.codeTitle ?? `Step ${step.stepNumber} Configuration`}
                    </span>
                    <CopyButton value={step.code} label="Copy" copiedLabel="Copied" />
                  </div>
                  <pre className="overflow-x-auto p-3.5 text-[11px] leading-relaxed text-secondary-foreground">
                    <code dir="ltr">{step.code}</code>
                  </pre>
                </div>
              )}
            </li>
          ))}
        </ol>
      </section>

      {/* Live ZDR Providers Directory (only on Zero Data Retention Guide) */}
      {guide.showZdrProvidersTable && (
        <section aria-labelledby="zdr-providers-heading" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2
                id="zdr-providers-heading"
                className="flex items-center gap-2 text-base font-semibold text-foreground"
              >
                <ShieldCheck className="size-4 text-emerald-500" aria-hidden="true" />
                <span>
                  All {stats.zdrProviders.length} Verified Zero Data Retention (ZDR) Free Providers
                  in 2026
                </span>
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Live-generated from Wireseal&apos;s audited{' '}
                <code dir="ltr" className="font-mono text-foreground">
                  PROVIDER_METADATA
                </code>{' '}
                registry. Every provider below is eligible for fail-closed{' '}
                <code dir="ltr" className="font-mono text-foreground">
                  :zdr
                </code>{' '}
                routing with zero credit card required.
              </p>
            </div>
            <Link
              href="/providers"
              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-500 hover:underline"
            >
              <span>All {stats.providerCount} providers</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>

          <div className="overflow-x-auto border-y border-border">
            <table className="w-full min-w-[760px] border-collapse text-start text-xs">
              <thead>
                <tr className="border-b border-border text-[11px] text-muted-foreground">
                  <th className="py-2.5 pe-3 text-start font-medium">ZDR Provider</th>
                  <th className="px-3 py-2.5 text-start font-medium">Access Mode</th>
                  <th className="px-3 py-2.5 text-start font-medium">Free ZDR Limits</th>
                  <th className="px-3 py-2.5 text-start font-medium">Reset</th>
                  <th className="py-2.5 ps-3 text-end font-medium">ZDR Models</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/80">
                {stats.zdrProviders.map((provider) => {
                  const routed = getZdrProviderModels(provider.id);
                  const totalZdr = routed.llms.length + routed.media.length;
                  return (
                    <tr key={provider.id} className="transition-colors hover:bg-surface">
                      <td className="whitespace-nowrap py-3 pe-3">
                        <div className="flex items-center gap-2">
                          <Link
                            href={`/providers/${provider.id}`}
                            className="font-semibold text-foreground hover:text-emerald-500"
                          >
                            {provider.name}
                          </Link>
                          <a
                            href={provider.signupUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Get free ZDR key from ${provider.name}`}
                            className="text-muted-foreground hover:text-foreground"
                          >
                            <ExternalLink className="size-3" aria-hidden="true" />
                          </a>
                        </div>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {provider.badgeLabel}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <span className="rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-500">
                          {getProviderAccessLabel(provider)}
                        </span>
                      </td>
                      <td className="max-w-[340px] px-3 py-3 text-[11px] leading-snug text-secondary-foreground">
                        {provider.freeLimits}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-muted-foreground">
                        {provider.resetSchedule}
                      </td>
                      <td className="whitespace-nowrap py-3 ps-3 text-end font-mono text-[11px] font-medium text-foreground tabular-nums">
                        {totalZdr}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Recommended Free 2026 Models Table */}
      <section aria-labelledby="recommended-models-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2
              id="recommended-models-heading"
              className="flex items-center gap-2 text-base font-semibold text-foreground"
            >
              <Zap className="size-4 text-emerald-500" aria-hidden="true" />
              <span>Recommended Free 2026 Models for This Workflow</span>
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Click any model for full specs, failover chains, and SDK snippets, or click a
              provider to inspect its recurring free-tier limits.
            </p>
          </div>
          <Link
            href="/models"
            className="inline-flex items-center gap-1 text-xs font-medium text-emerald-500 hover:underline"
          >
            <span>Browse all {stats.totalModels} models</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="overflow-x-auto border-y border-border">
          <table className="w-full min-w-[740px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-3 text-start font-medium">Model</th>
                <th className="px-3 py-2.5 text-start font-medium">Context</th>
                <th className="px-3 py-2.5 text-start font-medium">Speed</th>
                <th className="px-3 py-2.5 text-start font-medium">Zero-Card Providers</th>
                <th className="px-3 py-2.5 text-start font-medium">ZDR</th>
                <th className="py-2.5 ps-3 text-start font-medium">Modalities</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {recommendedModels.map((model) => {
                const providers = Array.from(new Set(model.routes.map((r) => r.provider)));
                const hasZdr = model.routes.some((r) => r.privacyPolicy === 'zdr');
                const brandKey = getModelBrandKey(model.id);

                return (
                  <tr key={model.id} className="transition-colors hover:bg-surface">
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
                    <td className="px-3 py-3 text-[11px] text-secondary-foreground">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {providers.slice(0, 3).map((provId) => (
                          <Link
                            key={provId}
                            href={`/providers/${provId}`}
                            className="rounded border border-border bg-inset px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground hover:border-border-strong hover:text-foreground"
                          >
                            {formatProviderShort(provId)}
                          </Link>
                        ))}
                        {providers.length > 3 && (
                          <span className="font-mono text-[10px] text-muted-foreground">
                            +{providers.length - 3} more
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      {hasZdr ? (
                        <span className="rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-500">
                          ZDR
                        </span>
                      ) : (
                        <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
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

      {/* Troubleshooting & Safety Modifier Tips */}
      <section aria-labelledby="safety-tips-heading" className="space-y-4">
        <div>
          <h2 id="safety-tips-heading" className="text-base font-semibold text-foreground">
            Troubleshooting &amp; Production Safety Tips
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Combine Wireseal&apos;s composable modifiers in any order directly inside your model
            slug or on a Scoped Virtual Key.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-px border-y border-border bg-border md:grid-cols-2">
          {guide.safetyTips.map((tip) => (
            <div key={tip.title} className="space-y-1.5 bg-background p-4">
              <div className="flex items-center gap-2">
                <code
                  dir="ltr"
                  className="rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-500"
                >
                  {tip.modifier}
                </code>
                <h3 className="text-xs font-semibold text-foreground">{tip.title}</h3>
              </div>
              <p className="text-xs leading-relaxed text-secondary-foreground">{tip.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Visible FAQs matching FAQPage JSON-LD 1-to-1 */}
      <section aria-labelledby="faq-heading" className="space-y-4">
        <h2 id="faq-heading" className="text-base font-semibold text-foreground">
          Frequently Asked Questions — {guide.shortTitle}
        </h2>
        <div className="divide-y divide-border border-y border-border">
          {guide.faqs.map((faq) => (
            <div key={faq.question} className="space-y-1.5 py-4">
              <h3 className="text-sm font-semibold text-foreground">{faq.question}</h3>
              <p className="max-w-[78ch] text-xs leading-relaxed text-secondary-foreground">
                {faq.answer}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Sibling Guides & Core Hub Links */}
      <section aria-labelledby="sibling-guides-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="sibling-guides-heading" className="text-sm font-semibold text-foreground">
            More Developer Guides &amp; Tools
          </h2>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <Link href="/connect" className="font-medium text-emerald-500 hover:underline">
              Interactive Connect Guide
            </Link>
            <Link href="/free-ai-api" className="text-muted-foreground hover:text-foreground">
              Best Free AI APIs
            </Link>
            <Link href="/verify" className="text-muted-foreground hover:text-foreground">
              Verify Receipts
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-3">
          {siblingGuides.map((sib) => (
            <Link
              key={sib.slug}
              href={`/guides/${sib.slug}`}
              className="group flex flex-col justify-between gap-2 bg-background p-4 transition-colors hover:bg-surface"
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] text-emerald-500">
                    {sib.categoryBadge}
                  </span>
                  <ArrowUpRight
                    className="size-3.5 text-muted-foreground group-hover:text-foreground"
                    aria-hidden="true"
                  />
                </div>
                <span className="block text-xs font-semibold text-foreground group-hover:text-emerald-500">
                  {sib.shortTitle}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {sib.metaDescription}
              </p>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
