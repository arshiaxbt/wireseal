// SPDX-License-Identifier: AGPL-3.0-only
import { directoryLayout, pageTitle, pageSubtitle } from '@/lib/page-layout';
import { MinimalDisclosure } from '@/components/minimal-disclosure';
import Link from 'next/link';
import { ArrowUpRight, ChevronRight, ExternalLink, KeyRound, ShieldCheck } from 'lucide-react';
import { PROVIDER_LIST } from '@wireseal/shared/models';
import { getModelPageHref } from '@/lib/model-slugs';
import { summarizeRoutePrivacy } from '@/lib/model-availability';
import { MODEL_FAMILY_HUBS } from '@/app/free/family-catalog';
import { MULTIMODAL_HUB_LIST } from '@/app/free/modality-hub';
import {
  buildArticleGraphJsonLd,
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
import { formatMessage } from '@/lib/i18n';
import { localizePath } from '@/lib/i18n/routing';
import { getServerPagesCopy } from '@/lib/i18n/pages';
import type { Locale } from '@/lib/i18n/types';

const STATS = getLiveCatalogStats();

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

export function FreeAiApiPageContent({ locale = 'en' }: { readonly locale?: Locale }) {
  const pagesCopy = getServerPagesCopy(locale);
  const c = pagesCopy.freeAiApi;
  const [beforeZdr, afterZdr] = c.useZdr.split(':zdr');
  const meta = pagesCopy.meta['/free-ai-api'];
  const topModels = getTopFlagshipModels(10);
  const providerCounts = getProviderModelCounts();

  const oauthNames = STATS.oauthProviders.map((p) => p.name).join(', ');
  const zdrNames = STATS.zdrProviders.map((p) => p.name).join(', ');

  const faqs: readonly SeoFaqItem[] = [
    {
      question: c.faq1Q,
      answer: formatMessage(c.faq1ATemplate, { oauthNames }),
    },
    {
      question: c.faq2Q,
      answer: formatMessage(c.faq2ATemplate, { maxCreds: STATS.maxCredentialsPerUser }),
    },
    {
      question: c.faq3Q,
      answer: formatMessage(c.faq3ATemplate, { zdrNames }),
    },
    {
      question: c.faq4Q,
      answer: formatMessage(c.faq4ATemplate, { apiUrl: SEO_API_URL }),
    },
  ];

  const canonicalPath = localizePath('/free-ai-api', locale);
  const homePath = localizePath('/', locale);
  const jsonLd = buildArticleGraphJsonLd({
    canonicalPath,
    breadcrumbs: [
      { name: c.breadcrumbHome, path: homePath },
      { name: c.breadcrumbCurrent, path: canonicalPath },
    ],
    headline: meta.title,
    description: meta.description,
    faqs,
  });

  return (
    <div className={directoryLayout}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 text-xs">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-muted-foreground">
          <Link href={homePath} className="hover:text-foreground">
            {c.breadcrumbHome}
          </Link>
          <ChevronRight className="size-3.5 opacity-50 rtl:rotate-180" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            {c.breadcrumbCurrent}
          </span>
        </nav>

        <span className="font-mono text-[11px] text-muted-foreground">
          {c.updatedPrefix} {SEO_UPDATED_LABEL}
        </span>
      </div>

      {/* Header + 4-Cell Spec Strip */}
      <header className="space-y-1.5 border-b border-border pb-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <h1 className={pageTitle}>{c.h1}</h1>
            <p className={pageSubtitle}>
              {formatMessage(c.subtitleTemplate, { providers: STATS.providerCount })}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href={localizePath('/keys', locale)}
              className="cta-glint instrument-press inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-95"
            >
              <KeyRound className="size-3.5" aria-hidden="true" />
              <span>{c.ctaGetKey}</span>
            </Link>
            <Link
              href={localizePath('/chat', locale)}
              className="instrument-press inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border px-3.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface"
            >
              <span>Try Chat</span>
            </Link>
            <Link
              href={localizePath('/connect', locale)}
              className="instrument-press inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border px-3.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface"
            >
              <span>Connect</span>
            </Link>
            <Link
              href={localizePath('/models', locale)}
              className="instrument-press inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border px-3.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface"
            >
              <span>{c.ctaAllModels}</span>
              <ArrowUpRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-4">
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">{c.kpiCostLabel}</dt>
            <dd dir="ltr" className="mt-1 font-mono text-base font-semibold text-verified tabular-nums">
              $0.00 · 0%
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">{c.kpiPoolsLabel}</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-foreground tabular-nums">
              {formatMessage(c.kpiPoolsValueTemplate, { providers: STATS.providerCount })}
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">{c.kpiZdrLabel}</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-verified tabular-nums">
              {formatMessage(c.kpiZdrValueTemplate, { zdr: STATS.zdrProviders.length })}
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">{c.kpiProtocolsLabel}</dt>
            <dd dir="ltr" className="mt-1 font-mono text-base font-semibold text-foreground">
              OpenAI · Claude · MCP
            </dd>
          </div>
        </dl>
      </header>

      {/* Single Tabbed Quickstart */}
      <section aria-labelledby="quickstart-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="quickstart-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {c.quickstartHeading}
          </h2>
          <Link href={localizePath('/connect', locale)} className="text-xs text-muted-foreground hover:text-foreground">
            {c.quickstartAllConfigs}
          </Link>
        </div>

        <CodeSnippetTabs
          ariaLabel="Wireseal quickstart examples"
          tabs={[
            { id: 'cli', label: 'CLI', code: CLI_QUICKSTART, caption: c.quickstartCliCaption },
            { id: 'curl', label: 'cURL', code: CURL_QUICKSTART, caption: 'POST /v1/chat/completions' },
            { id: 'ts', label: 'TypeScript', code: SDK_QUICKSTART, caption: '@wireseal/sdk' },
          ]}
        />
      </section>

      {/* Model-Family & Modality Hubs */}
      <section aria-labelledby="dedicated-hubs-heading" className="space-y-3">
        <h2 id="dedicated-hubs-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {c.hubsHeading}
        </h2>

        <div className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-5">
          {MODEL_FAMILY_HUBS.map((hub) => (
            <Link
              key={hub.family}
              href={`/free/${hub.family}`}
              className="group flex items-center justify-between gap-2 bg-background px-3.5 py-3 text-xs font-medium text-foreground transition-colors hover:bg-surface hover:text-verified"
            >
              <span dir="ltr" className="truncate">{hub.shortTitle}</span>
              <ArrowUpRight className="size-3 shrink-0 text-muted-foreground group-hover:text-verified rtl:-scale-x-100" aria-hidden="true" />
            </Link>
          ))}
          {MULTIMODAL_HUB_LIST.map((hub) => (
            <Link
              key={hub.slug}
              href={`/${hub.slug}`}
              className="group flex items-center justify-between gap-2 bg-background px-3.5 py-3 text-xs font-medium text-foreground transition-colors hover:bg-surface hover:text-verified"
            >
              <span dir="ltr" className="truncate">{hub.shortTitle}</span>
              <ArrowUpRight className="size-3 shrink-0 text-muted-foreground group-hover:text-verified rtl:-scale-x-100" aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>

      {/* Flagship Free Models Table */}
      <section aria-labelledby="top-models-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="top-models-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {c.topModelsHeading}
          </h2>
          <Link href={localizePath('/models', locale)} className="text-xs text-verified hover:underline">
            {formatMessage(c.browseAllModelsTemplate, { total: STATS.totalModels })}
          </Link>
        </div>

        <div
          className="overflow-x-auto border-y border-border"
          tabIndex={0}
          role="region"
          aria-label={c.topModelsHeading}
        >
          <table className="w-full min-w-[640px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-3 text-start font-medium">{c.colModel}</th>
                <th className="px-3 py-2.5 text-end font-medium">{c.colContext}</th>
                <th className="px-3 py-2.5 text-end font-medium">{c.colSpeed}</th>
                <th className="px-3 py-2.5 text-start font-medium">{c.colPools}</th>
                <th className="py-2.5 ps-3 text-end font-medium">{c.colPrivacy}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {topModels.map((model) => {
                const uniqueProviders = Array.from(new Set(model.routes.map((r) => r.provider)));
                const primaryProvider = uniqueProviders[0];
                const privacy = summarizeRoutePrivacy(model.routes, model.routes);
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
                        <span dir="ltr" className="font-medium text-foreground group-hover:text-verified">
                          {model.name}
                        </span>
                      </Link>
                    </td>
                    <td dir="ltr" className="whitespace-nowrap px-3 py-2.5 text-end font-mono text-[11px] text-foreground tabular-nums">
                      {formatContextLength(model.contextLength)}
                    </td>
                    <td dir="ltr" className="whitespace-nowrap px-3 py-2.5 text-end font-mono text-[11px] text-secondary-foreground tabular-nums">
                      ~{model.typicalTokPerSec} tok/s
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-[11px] text-secondary-foreground">
                      <span dir="ltr" className="font-mono text-foreground tabular-nums">{uniqueProviders.length}</span>
                      {primaryProvider && (
                        <span dir="ltr" className="ms-1 text-muted-foreground">
                          ({formatProviderShort(primaryProvider)}
                          {uniqueProviders.length > 1 ? '+' : ''})
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-2.5 ps-3 text-end font-mono text-[10.5px]">
                      {privacy === 'zdr' || privacy === 'zdr-optional' ? (
                        <span className="inline-flex items-center gap-1 text-verified">
                          <ShieldCheck className="size-3" aria-hidden="true" />
                          {privacy === 'zdr' ? <span dir="ltr">ZDR</span> : (
                            <span>{beforeZdr}<bdi dir="ltr">:zdr</bdi>{afterZdr}</span>
                          )}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">{c.nonZdr}</span>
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
            {c.guidesCompareHeading}
          </h2>
          <div className="flex items-center gap-4 text-xs">
            <Link href="/guides" className="text-verified hover:underline">
              {c.allGuidesLink}
            </Link>
            <Link href="/compare" className="text-muted-foreground hover:text-foreground">
              {c.allCompareLink}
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
              <span dir="ltr" className="truncate">{guide.shortTitle}</span>
              <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground group-hover:text-verified rtl:-scale-x-100" aria-hidden="true" />
            </Link>
          ))}
          {COMPARE_PAGES.map((comp) => (
            <Link
              key={comp.slug}
              href={`/compare/${comp.slug}`}
              className="group flex items-center justify-between gap-2 bg-background px-3.5 py-3 text-xs font-medium text-foreground transition-colors hover:bg-surface hover:text-verified"
            >
              <span dir="ltr" className="truncate">vs {comp.competitor}</span>
              <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground group-hover:text-verified rtl:-scale-x-100" aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>

      {/* Collapsible Full Provider List + FAQ */}
      <section aria-labelledby="faq-heading" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 id="faq-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {c.faqSectionHeading}
          </h2>
          <Link href="/providers" className="text-xs text-verified hover:underline">
            {c.openProvidersLink}
          </Link>
        </div>

        <div className="divide-y divide-border border-y border-border">
          <MinimalDisclosure
            compact
            className="group py-3"
            summaryClassName="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-foreground"
            title={
              <>
                <span>
                  {formatMessage(c.allProvidersSummaryTemplate, {
                    providers: PROVIDER_LIST.length,
                  })}
                </span>
              </>
            }
          >
            <div
              className="mt-3 overflow-x-auto border-t border-border"
              tabIndex={0}
              role="region"
              aria-label={c.faqSectionHeading}
            >
              <table className="w-full min-w-[660px] border-collapse text-start text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground">
                    <th className="py-2 pe-3 text-start font-medium">{c.colProvider}</th>
                    <th className="px-3 py-2 text-start font-medium">{c.colAccess}</th>
                    <th className="px-3 py-2 text-start font-medium">{c.colFreeLimits}</th>
                    <th className="py-2 ps-3 text-end font-medium">{c.colModels}</th>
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
                              aria-label={provider.name}
                              className="text-muted-foreground hover:text-foreground"
                            >
                              <ExternalLink className="size-3" aria-hidden="true" />
                            </a>
                          </div>
                        </td>
                        <td dir="ltr" className="whitespace-nowrap px-3 py-2.5 font-mono text-[10.5px] text-secondary-foreground">
                          {getProviderAccessLabel(provider)}
                        </td>
                        <td dir="ltr" className="max-w-[320px] px-3 py-2.5 text-[11px] text-secondary-foreground">
                          {provider.freeLimits}
                        </td>
                        <td dir="ltr" className="whitespace-nowrap py-2.5 ps-3 text-end font-mono text-[11px] text-foreground tabular-nums">
                          {count?.total ?? 0}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </MinimalDisclosure>

          {faqs.map((faq) => (
            <MinimalDisclosure
              compact
              key={faq.question}
              className="group py-3"
              summaryClassName="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-foreground"
              title={
                <>
                  <span>{faq.question}</span>
                </>
              }
            >
              <p className="mt-2 max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
                {faq.answer}
              </p>
            </MinimalDisclosure>
          ))}
        </div>
      </section>
    </div>
  );
}
