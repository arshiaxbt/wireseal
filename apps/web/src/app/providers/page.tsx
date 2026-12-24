// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ArrowUpRight,
  ChevronRight,
  KeyRound,
  Layers,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  ALL_MODELS,
  PROVIDER_METADATA,
  UPSTREAM_PROVIDER_IDS,
  type ProviderMetadata,
} from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { readRuntimeEnvVar } from '@/lib/runtime-env';
import { getPublicAppUrl } from '@/lib/utils';
import {
  getProviderAccessSummary,
  getProviderBrandKey,
  getProviderGroup,
  getProviderModels,
  getProviderPageHref,
  PROVIDER_GROUP_META,
  PROVIDER_GROUP_ORDER,
  SEO_LAST_UPDATED_ISO,
  SEO_LAST_UPDATED_LABEL,
  type ProviderGroup,
} from '@/lib/seo-providers';
import { BrandIcon } from '@/components/brand-icon';

export const dynamic = 'force-dynamic';

const PRODUCTION_APP_URL = 'https://wireseal.dev';
const PAGE_TITLE = '41 Truly $0.00 Free AI API Providers (2026 Directory)';
const PAGE_DESCRIPTION =
  'Compare all 41 recurring $0.00 free AI API providers in 2026: exact RPM/RPD quotas, reset clocks, ZDR status & 1-Click OAuth unified with 0% BYOK markup.';

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  alternates: {
    canonical: '/providers',
  },
  openGraph: {
    type: 'website',
    url: '/providers',
    siteName: 'Wireseal',
    title: `${PAGE_TITLE} · Wireseal`,
    description: PAGE_DESCRIPTION,
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Wireseal 2026 Directory of 41 Truly $0.00 Free AI API Providers',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${PAGE_TITLE} · Wireseal`,
    description: PAGE_DESCRIPTION,
    images: ['/og-image.png'],
  },
};

function buildProvidersDirectoryJsonLd(appUrl: string): string {
  const pageUrl = `${appUrl}/providers`;

  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        '@id': `${pageUrl}#breadcrumb`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Home',
            item: `${appUrl}/`,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Free AI Providers',
            item: pageUrl,
          },
        ],
      },
      {
        '@type': 'CollectionPage',
        '@id': `${pageUrl}#collection`,
        name: PAGE_TITLE,
        description: PAGE_DESCRIPTION,
        url: pageUrl,
        dateModified: SEO_LAST_UPDATED_ISO,
        isPartOf: {
          '@id': `${appUrl}/#website`,
        },
        mainEntity: {
          '@id': `${pageUrl}#itemlist`,
        },
      },
      {
        '@type': 'ItemList',
        '@id': `${pageUrl}#itemlist`,
        name: '41 Truly $0.00 Free AI API Providers (2026)',
        numberOfItems: UPSTREAM_PROVIDER_IDS.length,
        itemListElement: UPSTREAM_PROVIDER_IDS.map((providerId, index) => {
          const provider = PROVIDER_METADATA[providerId];
          const models = getProviderModels(providerId);
          return {
            '@type': 'ListItem',
            position: index + 1,
            name: provider.name,
            url: `${appUrl}${getProviderPageHref(providerId)}`,
            description: `${provider.badgeLabel} · ${models.total} ${models.total === 1 ? 'model' : 'models'} · ${provider.freeLimits}`,
          };
        }),
      },
    ],
  };

  return JSON.stringify(graph).replace(/</g, '\\u003c');
}

export default async function ProvidersDirectoryPage() {
  const runtimeAppUrl = await readRuntimeEnvVar('NEXT_PUBLIC_APP_URL');
  const rawAppUrl = (runtimeAppUrl || getPublicAppUrl()).replace(/\/+$/, '');
  const jsonLdAppUrl = rawAppUrl.includes('.workers.dev') ? PRODUCTION_APP_URL : rawAppUrl;
  const jsonLd = buildProvidersDirectoryJsonLd(jsonLdAppUrl);

  const allProviders: ProviderMetadata[] = UPSTREAM_PROVIDER_IDS.map((id) => PROVIDER_METADATA[id]);
  const providersByGroup = new Map<ProviderGroup, ProviderMetadata[]>();
  for (const group of PROVIDER_GROUP_ORDER) {
    providersByGroup.set(group, []);
  }
  for (const provider of allProviders) {
    providersByGroup.get(getProviderGroup(provider))?.push(provider);
  }

  const oauthCount = allProviders.filter((p) => p.oauthSupported).length;
  const zdrCount = allProviders.filter((p) => p.privacyPolicy === 'zdr').length;
  const zeroSignupCount = providersByGroup.get('zero-signup')?.length ?? 0;
  const totalModels = ALL_MODELS.length + MEDIA_MODELS.length;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-10 px-4 py-8 sm:px-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd }}
      />

      {/* Breadcrumb Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4 text-xs">
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-1.5 text-muted-foreground"
        >
          <Link href="/" className="transition-colors duration-150 hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            Providers
          </span>
        </nav>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-500">
          <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
          <span>Updated {SEO_LAST_UPDATED_LABEL}</span>
        </span>
      </div>

      {/* Answer-First Header */}
      <header className="space-y-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-3">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              {allProviders.length} Truly $0.00 Free AI API Providers (2026)
            </h1>
            <p className="max-w-[72ch] text-sm leading-relaxed text-secondary-foreground">
              All {allProviders.length} providers below enforce recurring $0.00 free tiers with zero
              credit card and zero finite starter-credit traps, unified behind one Wireseal key with
              0% BYOK markup.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href="/keys"
              className="cta-glint instrument-press inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-95"
            >
              <KeyRound className="size-3.5" aria-hidden="true" />
              <span>Connect Free Keys</span>
            </Link>
            <Link
              href="/models"
              className="instrument-press inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-3.5 py-2 text-xs font-medium text-foreground hover:border-border-strong"
            >
              <Layers className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>All {totalModels} Models</span>
            </Link>
          </div>
        </div>

        {/* Summary Ledger Strip */}
        <dl className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-4">
          <div className="bg-background px-4 py-3.5">
            <dt className="text-[11px] font-medium text-muted-foreground">Zero-Card Providers</dt>
            <dd className="mt-1 text-base font-semibold text-foreground tabular-nums">
              {allProviders.length} Verified
            </dd>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              100% hard-stop recurring $0
            </p>
          </div>
          <div className="bg-background px-4 py-3.5">
            <dt className="text-[11px] font-medium text-muted-foreground">Instant Connect</dt>
            <dd className="mt-1 text-base font-semibold text-emerald-500 tabular-nums">
              {oauthCount} OAuth · {zeroSignupCount} Zero-Signup
            </dd>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              PKCE OAuth + keyless cloud
            </p>
          </div>
          <div className="bg-background px-4 py-3.5">
            <dt className="text-[11px] font-medium text-muted-foreground">Zero Data Retention</dt>
            <dd className="mt-1 text-base font-semibold text-emerald-500 tabular-nums">
              {zdrCount} ZDR Providers
            </dd>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Fail-closed HTTP 422 on :zdr
            </p>
          </div>
          <div className="bg-background px-4 py-3.5">
            <dt className="text-[11px] font-medium text-muted-foreground">Unified Catalog</dt>
            <dd className="mt-1 text-base font-semibold text-foreground tabular-nums">
              {totalModels} Models
            </dd>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {ALL_MODELS.length} LLMs · {MEDIA_MODELS.length} Media/Decision
            </p>
          </div>
        </dl>

        {/* Tier Jump Navigation */}
        <nav aria-label="Provider tiers" className="flex flex-wrap items-center gap-2 text-xs">
          {PROVIDER_GROUP_ORDER.map((groupId) => {
            const meta = PROVIDER_GROUP_META[groupId];
            const count = providersByGroup.get(groupId)?.length ?? 0;
            return (
              <a
                key={groupId}
                href={`#${meta.anchor}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-secondary-foreground transition-colors hover:border-border-strong hover:text-foreground"
              >
                <span>{meta.shortTitle}</span>
                <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                  {count}
                </span>
              </a>
            );
          })}
        </nav>
      </header>

      {/* Grouped SSR Provider Tables */}
      <div className="space-y-10">
        {PROVIDER_GROUP_ORDER.map((groupId) => {
          const groupMeta = PROVIDER_GROUP_META[groupId];
          const groupProviders = providersByGroup.get(groupId) ?? [];
          if (groupProviders.length === 0) return null;

          return (
            <section
              key={groupId}
              id={groupMeta.anchor}
              aria-labelledby={`${groupMeta.anchor}-heading`}
              className="scroll-mt-20 space-y-3"
            >
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2
                      id={`${groupMeta.anchor}-heading`}
                      className="text-base font-semibold tracking-tight text-foreground"
                    >
                      {groupMeta.title}
                    </h2>
                    <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums">
                      {groupProviders.length}
                    </span>
                  </div>
                  <p className="max-w-[74ch] text-xs leading-relaxed text-muted-foreground">
                    {groupMeta.description}
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto border-y border-border">
                <table className="w-full min-w-[820px] border-collapse text-start text-xs">
                  <thead>
                    <tr className="border-b border-border text-[11px] text-muted-foreground">
                      <th className="py-2.5 pe-3 text-start font-medium">Provider</th>
                      <th className="px-3 py-2.5 text-start font-medium">Access</th>
                      <th className="px-3 py-2.5 text-start font-medium">Free Limits ($0.00)</th>
                      <th className="px-3 py-2.5 text-start font-medium">Reset</th>
                      <th className="px-3 py-2.5 text-start font-medium">Privacy / ZDR</th>
                      <th className="px-3 py-2.5 text-end font-medium">Models</th>
                      <th className="py-2.5 ps-3 text-end font-medium">Connect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/80">
                    {groupProviders.map((provider) => {
                      const access = getProviderAccessSummary(provider);
                      const models = getProviderModels(provider.id);
                      const brandKey = getProviderBrandKey(provider.id);
                      const detailHref = getProviderPageHref(provider.id);

                      return (
                        <tr
                          key={provider.id}
                          className="transition-colors duration-150 hover:bg-surface"
                        >
                          <td className="whitespace-nowrap py-3 pe-3">
                            <Link
                              href={detailHref}
                              className="group inline-flex items-center gap-2.5"
                            >
                              <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-surface text-foreground">
                                <BrandIcon brandKey={brandKey} size={14} />
                              </span>
                              <div className="min-w-0">
                                <div className="font-semibold text-foreground transition-colors group-hover:text-emerald-500">
                                  {provider.name}
                                </div>
                                <div className="font-mono text-[10px] text-muted-foreground">
                                  {provider.badgeLabel}
                                </div>
                              </div>
                            </Link>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-[11px] text-secondary-foreground">
                            {access.accessLabel}
                          </td>
                          <td className="max-w-[300px] px-3 py-3 text-[11px] leading-snug text-secondary-foreground">
                            {provider.freeLimits}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-muted-foreground">
                            {provider.resetSchedule}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            {access.isZdr ? (
                              <span className="inline-flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-500">
                                <ShieldCheck className="size-3" aria-hidden="true" />
                                <span>ZDR</span>
                              </span>
                            ) : provider.privacyPolicy === 'upstream-logs-no-train' ? (
                              <span className="inline-flex items-center rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground">
                                Logs · No Train
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded border border-degraded-border bg-degraded-bg px-1.5 py-0.5 font-mono text-[10px] text-degraded">
                                Non-ZDR
                              </span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-end font-mono text-[11px] text-foreground tabular-nums">
                            <Link
                              href={detailHref}
                              className="hover:text-emerald-500 hover:underline"
                            >
                              {models.total}
                            </Link>
                          </td>
                          <td className="whitespace-nowrap py-3 ps-3 text-end">
                            <Link
                              href={`/keys?provider=${encodeURIComponent(provider.id)}`}
                              className="inline-flex items-center gap-1 rounded-md border border-border bg-transparent px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface"
                            >
                              <span>Connect</span>
                              <ArrowUpRight className="size-3 text-muted-foreground" aria-hidden="true" />
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })}
      </div>

      {/* Compact Cross-Links Footer */}
      <section aria-labelledby="explore-more-heading" className="space-y-3 border-t border-border pt-8">
        <div className="flex items-center gap-2">
          <Sparkles className="size-3.5 text-emerald-500" aria-hidden="true" />
          <h2 id="explore-more-heading" className="text-sm font-semibold text-foreground">
            Continue Exploring Wireseal
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          <Link
            href="/free-ai-api"
            className="group flex flex-col justify-between gap-2 bg-background p-4 transition-colors hover:bg-surface"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground group-hover:text-emerald-500">
                Free AI API Hub (2026)
              </span>
              <ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
            </div>
            <p className="text-[11px] leading-snug text-muted-foreground">
              Flagship free models, quota stacking &amp; unified gateway guide.
            </p>
          </Link>

          <Link
            href="/models"
            className="group flex flex-col justify-between gap-2 bg-background p-4 transition-colors hover:bg-surface"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground group-hover:text-emerald-500">
                All {totalModels} Verified Models
              </span>
              <ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
            </div>
            <p className="text-[11px] leading-snug text-muted-foreground">
              Browse every LLM, image, audio, OCR, RAG &amp; decision endpoint.
            </p>
          </Link>

          <Link
            href="/compare/openrouter-vs-wireseal"
            className="group flex flex-col justify-between gap-2 bg-background p-4 transition-colors hover:bg-surface"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground group-hover:text-emerald-500">
                OpenRouter vs Wireseal
              </span>
              <ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
            </div>
            <p className="text-[11px] leading-snug text-muted-foreground">
              0% BYOK markup, multi-pool failover &amp; Ed25519 receipts compared.
            </p>
          </Link>

          <Link
            href="/guides/free-claude-code-api"
            className="group flex flex-col justify-between gap-2 bg-background p-4 transition-colors hover:bg-surface"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground group-hover:text-emerald-500">
                Free Claude Code API Guide
              </span>
              <ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
            </div>
            <p className="text-[11px] leading-snug text-muted-foreground">
              Connect Anthropic /v1/messages &amp; Claude Code to $0 recurring pools.
            </p>
          </Link>
        </div>
      </section>
    </div>
  );
}
