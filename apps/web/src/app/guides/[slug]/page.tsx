// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  ExternalLink,
  KeyRound,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { getModelPageHref } from '@/lib/model-slugs';
import {
  buildArticleGraphJsonLd,
  buildSeoMetadata,
  getLiveCatalogStats,
  getProviderAccessLabel,
  getZdrProviderModels,
  resolveModelsByIds,
  SEO_UPDATED_LABEL,
} from '@/lib/seo-guides-data';
import {
  ALL_GUIDE_PAGES,
  getAllGuidePageBySlug,
  GUIDE_CLI_QUICKSTARTS,
} from '../guides-catalog';
import { formatContextLength } from '@/lib/utils';
import { BrandIcon, getModelBrandKey } from '@/components/brand-icon';
import { CopyButton } from '@/components/copy-button';
import { CodeSnippetTabs } from '@/components/code-snippet-tabs';

interface GuideDetailPageProps {
  readonly params: Promise<{ readonly slug: string }>;
}

export function generateStaticParams(): Array<{ slug: string }> {
  return ALL_GUIDE_PAGES.map((guide) => ({ slug: guide.slug }));
}

export async function generateMetadata({ params }: GuideDetailPageProps): Promise<Metadata> {
  const { slug } = await params;
  const guide = getAllGuidePageBySlug(slug);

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
    ogImageAlt: `${guide.shortTitle} — Wireseal Developer Guide`,
    keywords: guide.targetKeywords,
  });
}

export default async function GuideDetailPage({ params }: GuideDetailPageProps) {
  const { slug } = await params;
  const guide = getAllGuidePageBySlug(slug);

  if (!guide) {
    notFound();
  }

  const stats = getLiveCatalogStats();
  const cliQuickstart = GUIDE_CLI_QUICKSTARTS[guide.slug];
  const recommendedModels = resolveModelsByIds(guide.recommendedModelIds);
  const siblingGuides = ALL_GUIDE_PAGES.filter((g) => g.slug !== guide.slug).slice(0, 4);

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
    <div className="mx-auto w-full max-w-4xl space-y-9 px-5 py-6 pb-16 sm:px-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 text-xs">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          <Link href="/" className="hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <Link href="/guides" className="hover:text-foreground">
            Guides
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            {guide.shortTitle}
          </span>
        </nav>

        <div className="flex items-center gap-3">
          <span className="font-mono text-[11px] text-muted-foreground">
            Updated {SEO_UPDATED_LABEL}
          </span>
          <Link
            href="/guides"
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>All Guides</span>
          </Link>
        </div>
      </div>

      {/* Header + 1-Command CLI Setup Hero + Spec Strip */}
      <header className="space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
              {guide.headline}
            </h1>
            <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
              {guide.metaDescription}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/keys"
              className="cta-glint instrument-press inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-95"
            >
              <KeyRound className="size-3.5" aria-hidden="true" />
              <span>Get Free Key</span>
            </Link>
          </div>
        </div>

        {/* One-Command CLI Quickstart — Front & Center */}
        {cliQuickstart && (
          <div className="overflow-hidden rounded-xl border border-verified-border/70 bg-surface">
            <div className="flex items-center justify-between gap-2 border-b border-border/80 px-4 py-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-verified">
                <Terminal className="size-3.5" aria-hidden="true" />
                <span>Fastest Setup (1 Command)</span>
              </span>
              <CopyButton value={cliQuickstart.command} label="Copy" copiedLabel="Copied" />
            </div>
            <div className="space-y-1.5 px-4 py-3.5">
              <pre dir="ltr" className="overflow-x-auto font-mono text-xs font-medium text-foreground">
                <code>{cliQuickstart.command}</code>
              </pre>
              <p className="text-[11.5px] text-muted-foreground">{cliQuickstart.note}</p>
            </div>
          </div>
        )}

        {/* Valid 4-Cell Spec Strip (<dl> with only <dt>/<dd>) */}
        <dl className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {guide.quickSpecs.map((spec) => (
            <div key={spec.label} className="min-w-0 bg-background px-3.5 py-3">
              <dt className="text-[11px] text-muted-foreground">{spec.label}</dt>
              <dd
                dir={spec.mono ? 'ltr' : undefined}
                title={spec.value}
                className={
                  spec.mono
                    ? 'mt-1 break-all font-mono text-xs font-semibold text-verified'
                    : 'mt-1 text-xs font-semibold text-foreground'
                }
              >
                {spec.value}
              </dd>
              <dd className="mt-0.5 text-[10.5px] text-muted-foreground">{spec.detail}</dd>
            </div>
          ))}
        </dl>
      </header>

      {/* Manual Setup Steps */}
      <section aria-labelledby="steps-heading" className="space-y-3">
        <h2 id="steps-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {cliQuickstart ? 'Manual Setup' : 'Steps'}
        </h2>

        <ol className="divide-y divide-border border-y border-border">
          {guide.steps.map((step) => (
            <li key={step.stepNumber} className="space-y-3 py-5">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-verified-border bg-verified-bg font-mono text-[11px] font-semibold text-verified">
                  {step.stepNumber}
                </span>
                <div className="min-w-0 space-y-1">
                  <h3 className="text-sm font-semibold text-foreground">{step.title}</h3>
                  <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
                    {step.description}
                  </p>
                </div>
              </div>

              {step.code && (
                <div className="ms-8 min-w-0 overflow-hidden rounded-xl border border-border bg-inset">
                  <div className="flex items-center justify-between border-b border-border bg-surface px-3.5 py-1.5">
                    <span className="font-mono text-[11px] font-medium text-muted-foreground">
                      {step.codeTitle ?? `Step ${step.stepNumber}`}
                    </span>
                    <CopyButton value={step.code} label="Copy" copiedLabel="Copied" />
                  </div>
                  <pre
                    tabIndex={0}
                    aria-label={`${step.codeTitle ?? `Step ${step.stepNumber}`} code snippet`}
                    className="overflow-x-auto p-3.5 text-[11.5px] leading-relaxed text-secondary-foreground"
                  >
                    <code dir="ltr">{step.code}</code>
                  </pre>
                </div>
              )}

              {step.codeBlocks && step.codeBlocks.length > 0 && (
                <div className="ms-8 min-w-0">
                  <CodeSnippetTabs
                    ariaLabel={`Step ${step.stepNumber} snippets`}
                    tabs={step.codeBlocks.map((block, idx) => ({
                      id: `step-${step.stepNumber}-${idx}`,
                      label: block.title,
                      code: block.code,
                    }))}
                  />
                </div>
              )}
            </li>
          ))}
        </ol>
      </section>

      {/* Live ZDR Providers Directory (only on ZDR Guide) */}
      {guide.showZdrProvidersTable && (
        <section aria-labelledby="zdr-providers-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2
              id="zdr-providers-heading"
              className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
            >
              <ShieldCheck className="size-3.5 text-verified" aria-hidden="true" />
              <span>Verified Zero Data Retention Providers ({stats.zdrProviders.length})</span>
            </h2>
            <Link href="/providers" className="text-xs text-verified hover:underline">
              All providers →
            </Link>
          </div>

          <div className="overflow-x-auto border-y border-border">
            <table className="w-full min-w-[640px] border-collapse text-start text-xs">
              <thead>
                <tr className="border-b border-border text-[11px] text-muted-foreground">
                  <th className="py-2.5 pe-3 text-start font-medium">Provider</th>
                  <th className="px-3 py-2.5 text-start font-medium">Access</th>
                  <th className="px-3 py-2.5 text-start font-medium">Free Limits</th>
                  <th className="py-2.5 ps-3 text-end font-medium">ZDR Models</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/80">
                {stats.zdrProviders.map((provider) => {
                  const routed = getZdrProviderModels(provider.id);
                  const totalZdr = routed.llms.length + routed.media.length;
                  return (
                    <tr key={provider.id} className="transition-colors hover:bg-surface">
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
                            aria-label={`Get free ZDR key from ${provider.name}`}
                            className="text-muted-foreground hover:text-foreground"
                          >
                            <ExternalLink className="size-3" aria-hidden="true" />
                          </a>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-verified">
                        {getProviderAccessLabel(provider)}
                      </td>
                      <td className="max-w-[300px] px-3 py-2.5 text-[11px] text-secondary-foreground">
                        {provider.freeLimits}
                      </td>
                      <td className="whitespace-nowrap py-2.5 ps-3 text-end font-mono text-[11px] text-foreground tabular-nums">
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

      {/* Streamlined Recommended Models */}
      {recommendedModels.length > 0 && (
        <section aria-labelledby="recommended-models-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 id="recommended-models-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Recommended Free Models
            </h2>
            <Link href="/models" className="text-xs text-verified hover:underline">
              All models →
            </Link>
          </div>

          <div className="overflow-x-auto border-y border-border">
            <table className="w-full min-w-[540px] border-collapse text-start text-xs">
              <thead>
                <tr className="border-b border-border text-[11px] text-muted-foreground">
                  <th className="py-2.5 pe-3 text-start font-medium">Model</th>
                  <th className="px-3 py-2.5 text-end font-medium">Context</th>
                  <th className="px-3 py-2.5 text-end font-medium">Speed</th>
                  <th className="py-2.5 ps-3 text-end font-medium">Privacy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/80">
                {recommendedModels.map((model) => {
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
                          <code dir="ltr" className="hidden font-mono text-[10.5px] text-muted-foreground sm:inline">
                            {model.id}
                          </code>
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-end font-mono text-[11px] text-foreground tabular-nums">
                        {formatContextLength(model.contextLength)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-end font-mono text-[11px] text-secondary-foreground tabular-nums">
                        ~{model.typicalTokPerSec} tok/s
                      </td>
                      <td className="whitespace-nowrap py-2.5 ps-3 text-end font-mono text-[10.5px]">
                        {hasZdr ? (
                          <span className="text-verified">ZDR</span>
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
      )}

      {/* Safety Modifiers & FAQ (collapsed neatly to keep reading calm) */}
      <section aria-labelledby="safety-tips-heading" className="space-y-3">
        <h2 id="safety-tips-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Modifiers &amp; FAQ
        </h2>

        <div className="divide-y divide-border border-y border-border">
          {guide.safetyTips.map((tip) => (
            <details key={tip.title} className="group py-3">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-foreground">
                <span className="flex items-center gap-2">
                  <code dir="ltr" className="font-mono text-[11px] font-semibold text-verified">
                    {tip.modifier}
                  </code>
                  <span>{tip.title}</span>
                </span>
                <ChevronRight
                  className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
                  aria-hidden="true"
                />
              </summary>
              <p className="mt-2 max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
                {tip.detail}
              </p>
            </details>
          ))}

          {guide.faqs.map((faq) => (
            <details key={faq.question} className="group py-3">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-foreground">
                <span>{faq.question}</span>
                <ChevronRight
                  className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
                  aria-hidden="true"
                />
              </summary>
              <p className="mt-2 max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
                {faq.answer}
              </p>
            </details>
          ))}
        </div>
      </section>

      {/* Compact Related Guides Row */}
      <section aria-labelledby="sibling-guides-heading" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 id="sibling-guides-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Related Guides
          </h2>
          <Link href="/connect" className="text-xs text-muted-foreground hover:text-foreground">
            Interactive Connect →
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {siblingGuides.map((sib) => (
            <Link
              key={sib.slug}
              href={`/guides/${sib.slug}`}
              className="group flex items-center justify-between gap-2 bg-background px-3.5 py-3 text-xs font-medium text-foreground transition-colors hover:bg-surface hover:text-verified"
            >
              <span className="truncate">{sib.shortTitle}</span>
              <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground group-hover:text-verified" aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
