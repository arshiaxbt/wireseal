// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  ExternalLink,
  KeyRound,
  ShieldCheck,
  Terminal,
  Zap,
} from 'lucide-react';
import type { ModelHealthEntry } from '@wireseal/shared';
import {
  PROVIDER_METADATA,
  UPSTREAM_PROVIDER_IDS,
  type ProviderMetadata,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import { getModelPageHref } from '@/lib/model-slugs';
import {
  evaluateProviderLiveStatus,
  type OfferAvailabilitySchemaUrl,
} from '@/lib/live-availability';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { getCloudflareEnv } from '@/lib/runtime-env';
import {
  KV_CATALOG_LIVE_KEY,
  KV_MODELS_HEALTH_KEY,
  KV_PROVIDER_OUTAGES_KEY,
  parseActiveProviderOutages,
  parseCatalogLiveFallback,
  parseModelsHealthSnapshot,
} from '@/lib/wireseal-data';
import { formatContextLength, getPublicApiBaseUrl, getPublicAppUrl } from '@/lib/utils';
import { formatProviderShort } from '@/lib/catalog-utils';
import {
  buildProviderCodeSnippets,
  buildProviderMetaDescription,
  formatDailyEstimate,
  getProviderAccessSummary,
  getProviderBrandKey,
  getProviderGroup,
  getProviderModels,
  getProviderPageHref,
  getRelatedProviders,
  isValidUpstreamProviderId,
  MEDIA_MODALITY_LABELS,
  PROVIDER_GROUP_META,
  SEO_LAST_UPDATED_ISO,
  type ProviderAccessSummary,
  type ProviderModelsSummary,
} from '@/lib/seo-providers';
import { BrandIcon, getModelBrandKey } from '@/components/brand-icon';

export const revalidate = 300;

const PRODUCTION_APP_URL = 'https://wireseal.dev';
const PRODUCTION_API_URL = 'https://api.wireseal.dev';

function formatProviderBaseName(name: string): string {
  return name.replace(/\s+Free$/i, '');
}

interface ProviderPageProps {
  readonly params: Promise<{ readonly provider: string }>;
}

interface ProviderFaqItem {
  readonly question: string;
  readonly answer: string;
}

function buildProviderFaqs(
  provider: ProviderMetadata,
  access: ProviderAccessSummary,
  models: ProviderModelsSummary,
): readonly ProviderFaqItem[] {
  const modelBreakdown =
    models.llms.length > 0 && models.media.length > 0
      ? `${models.total} models (${models.llms.length} LLMs and ${models.media.length} multimodal/media models)`
      : models.llms.length > 0
        ? `${models.llms.length} ${models.llms.length === 1 ? 'LLM' : 'LLMs'}`
        : `${models.media.length} ${models.media.length === 1 ? 'media/OCR model' : 'media/OCR models'}`;

  const connectSentence = provider.oauthSupported
    ? `You can connect ${provider.name} via 1-Click OAuth directly in Wireseal or store a free BYOK key in /keys.`
    : access.isZeroSignup
      ? `${provider.name} runs as a zero-signup remote cloud pool inside Wireseal (no upstream account required), with optional personal key support.`
      : `Sign up for a free key at ${provider.signupUrl} and save it in Wireseal's AES-256-GCM vault at /keys or pass it statelessly via X-Provider-Key.`;

  const complianceClause = access.complianceNote ? ` Disclosure: ${access.complianceNote}` : '';

  const tokenExpiryClause = provider.tokenExpiryDays
    ? ` OAuth tokens expire after ${provider.tokenExpiryDays} days and can be reconnected in one click.`
    : '';

  const zdrAnswer = access.isZdr
    ? `Yes. ${provider.name} enforces Zero Data Retention (ZDR) on its recurring free tier (zero prompt retention and zero model training). Requests routed to ${provider.name} pass Wireseal's fail-closed :zdr check and emit per-response Ed25519 receipts compacted into an RFC 6962 C2SP Merkle log.${complianceClause}`
    : `No. ${provider.name}'s free tier is ${access.privacyShortLabel} (${access.privacyPosture}). Wireseal automatically blocks ${provider.name} with fail-closed HTTP 422 whenever :zdr or X-Wireseal-Zdr-Only: true is set. For non-sensitive development workloads on ${provider.name}, append :redact to strip API keys, emails, and PII in RAM before upstream egress.${complianceClause}`;

  return [
    {
      question: `Is ${provider.name} free without a credit card?`,
      answer: `Yes. ${provider.name} (${provider.badgeLabel}) provides a recurring $0.00 hard-stop free tier with no credit card required and zero finite starter-credit traps, routing ${modelBreakdown} via Wireseal with 0% BYOK markup. ${connectSentence}`,
    },
    {
      question: `What are ${provider.name}'s free rate limits and reset schedule?`,
      answer: `${provider.name}'s verified free allowance is: ${provider.freeLimits}. Quota resets on a ${provider.resetSchedule} schedule (pool estimate: ${formatDailyEstimate(provider)}).${tokenExpiryClause} Wireseal supports multi-key rotation and automatic cross-provider failover on HTTP 429.`,
    },
    {
      question: `Does ${provider.name} offer Zero Data Retention (ZDR) on the free tier?`,
      answer: zdrAnswer,
    },
  ];
}

function buildProviderJsonLd(
  provider: ProviderMetadata,
  appUrl: string,
  apiBaseUrl: string,
  canonicalPath: string,
  description: string,
  faqs: readonly ProviderFaqItem[],
  offerAvailability: OfferAvailabilitySchemaUrl,
): string {
  const pageUrl = `${appUrl}${canonicalPath}`;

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
            name: 'Providers',
            item: `${appUrl}/providers`,
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: provider.name,
            item: pageUrl,
          },
        ],
      },
      {
        '@type': 'TechArticle',
        '@id': `${pageUrl}#article`,
        headline: `${formatProviderBaseName(provider.name)} Free API — Limits & Models`,
        description,
        url: pageUrl,
        image: `${appUrl}${OG_IMAGE_URL}`,
        datePublished: '2026-01-01',
        dateModified: SEO_LAST_UPDATED_ISO,
        inLanguage: 'en',
        author: {
          '@id': `${appUrl}/#organization`,
        },
        publisher: {
          '@id': `${appUrl}/#organization`,
        },
        mainEntityOfPage: {
          '@type': 'WebPage',
          '@id': pageUrl,
        },
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${pageUrl}#software`,
        name: `${provider.name} via Wireseal`,
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Web, Linux, macOS, Windows',
        url: pageUrl,
        isAccessibleForFree: true,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
          availability: offerAvailability,
        },
        publisher: {
          '@id': `${appUrl}/#organization`,
        },
      },
      {
        '@type': 'WebAPI',
        '@id': `${pageUrl}#webapi`,
        name: `${provider.name} Free API`,
        description,
        url: `${apiBaseUrl}/v1`,
        documentation: `${appUrl}/openapi.json`,
        provider: {
          '@id': `${appUrl}/#organization`,
        },
      },
      {
        '@type': 'FAQPage',
        '@id': `${pageUrl}#faq`,
        mainEntity: faqs.map((faq) => ({
          '@type': 'Question',
          name: faq.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: faq.answer,
          },
        })),
      },
    ],
  };

  return JSON.stringify(graph).replace(/</g, '\\u003c');
}

export async function generateMetadata({ params }: ProviderPageProps): Promise<Metadata> {
  const { provider: rawProvider } = await params;
  if (!isValidUpstreamProviderId(rawProvider)) {
    return {
      title: 'Provider Not Found',
      robots: { index: false, follow: false },
    };
  }

  const provider = PROVIDER_METADATA[rawProvider];
  const models = getProviderModels(provider.id);
  const canonicalPath = getProviderPageHref(provider.id);
  const baseProviderName = formatProviderBaseName(provider.name);
  const rawTitle = `${baseProviderName} Free API & Limits`;
  const title = rawTitle.length <= 53 ? rawTitle : `${baseProviderName} Free API`;
  const description = buildProviderMetaDescription(provider, models.total);
  const fullTitle = `${title} · Wireseal`;

  return {
    title,
    description,
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      type: 'website',
      url: canonicalPath,
      siteName: 'Wireseal',
      title: fullTitle,
      description,
      images: [
        {
          url: OG_IMAGE_URL,
          width: 1200,
          height: 630,
          alt: `${formatProviderBaseName(provider.name)} Free API Limits & Models on Wireseal`,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      site: '@Wireseal',
      creator: '@Wireseal',
      title: fullTitle,
      description,
      images: [OG_IMAGE_URL],
    },
  };
}

async function resolveWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallback: T,
): Promise<T> {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.catch(() => fallback),
      new Promise<T>((resolve) => {
        timerId = setTimeout(() => resolve(fallback), timeoutMs);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }
}

async function readSafeProviderKvSnapshot(): Promise<{
  readonly offlineProviders: ReadonlySet<UpstreamProviderId>;
  readonly modelHealthById: Readonly<Record<string, ModelHealthEntry>>;
}> {
  try {
    const cfEnv = await resolveWithTimeout(getCloudflareEnv(), 250, null);
    const kv = cfEnv?.GATEWAY_KV;
    if (!kv) {
      return { offlineProviders: new Set(), modelHealthById: {} };
    }
    const [rawCatalog, rawOutages, rawHealth] = await resolveWithTimeout(
      Promise.all([
        kv.get(KV_CATALOG_LIVE_KEY, 'text').catch(() => null),
        kv.get(KV_PROVIDER_OUTAGES_KEY, 'text').catch(() => null),
        kv.get(KV_MODELS_HEALTH_KEY, 'text').catch(() => null),
      ]),
      300,
      [null, null, null] as [string | null, string | null, string | null],
    );
    const catalog = parseCatalogLiveFallback(rawCatalog);
    const outages = parseActiveProviderOutages(rawOutages);
    const health = parseModelsHealthSnapshot(rawHealth);
    return {
      offlineProviders: new Set<UpstreamProviderId>([
        ...(catalog?.offlineProviders ?? []),
        ...outages,
      ]),
      modelHealthById: health?.models ?? {},
    };
  } catch {
    return { offlineProviders: new Set(), modelHealthById: {} };
  }
}

export default async function ProviderDetailPage({ params }: ProviderPageProps) {
  const { provider: rawProvider } = await params;
  if (!isValidUpstreamProviderId(rawProvider)) {
    notFound();
  }

  const rawAppUrl = getPublicAppUrl().replace(/\/+$/, '');
  const rawApiBase = getPublicApiBaseUrl().replace(/\/+$/, '');
  const jsonLdAppUrl = rawAppUrl.includes('.workers.dev') ? PRODUCTION_APP_URL : rawAppUrl;
  const displayApiBase = rawApiBase.includes('.workers.dev') ? PRODUCTION_API_URL : rawApiBase;

  const snapshot = await readSafeProviderKvSnapshot();
  const provider = PROVIDER_METADATA[rawProvider];
  const models = getProviderModels(provider.id);
  const liveStatus = evaluateProviderLiveStatus(provider.id, {
    offlineProviders: snapshot.offlineProviders,
    modelHealthById: snapshot.modelHealthById,
  });
  const liveLlmSet = new Set(liveStatus.liveLlms.map((m) => m.id));
  const liveMediaSet = new Set(liveStatus.liveMedia.map((m) => m.id));
  const liveTotalCount = liveStatus.liveLlms.length + liveStatus.liveMedia.length;

  const access = getProviderAccessSummary(provider);
  const group = getProviderGroup(provider);
  const groupMeta = PROVIDER_GROUP_META[group];
  const brandKey = getProviderBrandKey(provider.id);
  const relatedProviders = getRelatedProviders(provider.id, 6);
  const snippets = buildProviderCodeSnippets(provider, models, displayApiBase, liveStatus);

  const canonicalPath = getProviderPageHref(provider.id);
  const metaDescription = buildProviderMetaDescription(provider, models.total);
  const faqs = buildProviderFaqs(provider, access, models);
  const jsonLd = buildProviderJsonLd(
    provider,
    jsonLdAppUrl,
    displayApiBase,
    canonicalPath,
    metaDescription,
    faqs,
    liveStatus.offerAvailability,
  );

  const encodedProviderId = encodeURIComponent(provider.id);

  return (
    <div className="mx-auto w-full max-w-[1360px] space-y-9 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd }}
      />

      {/* Breadcrumb Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4 text-xs">
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-1.5 text-muted-foreground"
        >
          <Link href="/" className="transition-colors duration-150 hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <Link href="/providers" className="transition-colors duration-150 hover:text-foreground">
            Providers
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            {provider.name}
          </span>
        </nav>

        <Link
          href="/providers"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors duration-150 hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          <span>All {UPSTREAM_PROVIDER_IDS.length} Free Providers</span>
        </Link>
      </div>

      {/* Hero Header */}
      <header className="space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <BrandIcon brandKey={brandKey} size={18} className="text-foreground" />
              <code dir="ltr" className="font-mono text-[11px] text-secondary-foreground">
                {provider.id}
              </code>
              <span>·</span>
              <span>{groupMeta.shortTitle}</span>
              <span>·</span>
              {access.isZdr ? (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-verified">
                  <ShieldCheck className="size-3" aria-hidden="true" />
                  <span>ZDR</span>
                </span>
              ) : (
                <span className="font-mono text-[11px] font-medium text-degraded">
                  {access.privacyShortLabel}
                </span>
              )}
            </div>

            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
              {formatProviderBaseName(provider.name)} Free API
            </h1>
            <p className="text-xs text-muted-foreground">
              {liveStatus.hasAnyLiveRoute
                ? `${liveTotalCount}/${models.total} live ${models.total === 1 ? 'model' : 'models'}`
                : `0/${models.total} live models (Offline)`}{' '}
              · {access.accessLabel} · $0.00 recurring · 0% BYOK markup.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {access.oauthStartPath ? (
              <a
                href={access.oauthStartPath}
                className="cta-glint instrument-press inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-95"
              >
                <Zap className="size-3.5" aria-hidden="true" />
                <span>1-Click OAuth</span>
              </a>
            ) : (
              <Link
                href={`/keys?provider=${encodedProviderId}`}
                className="cta-glint instrument-press inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-95"
              >
                <KeyRound className="size-3.5" aria-hidden="true" />
                <span>Connect in Wireseal</span>
              </Link>
            )}
            <a
              href={provider.signupUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="instrument-press inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border px-3.5 text-xs font-medium text-secondary-foreground hover:border-border-strong hover:text-foreground"
            >
              <span>Official Signup</span>
              <ExternalLink className="size-3" aria-hidden="true" />
            </a>
          </div>
        </div>

        {/* Hairline 4-Stat Spec Strip (crisp 1px seams) */}
        <dl className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">Cost</dt>
            <dd className="mt-1 font-mono text-sm font-semibold text-verified">
              $0.00 · No Card
            </dd>
          </div>

          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">Limits</dt>
            <dd className="mt-1 text-xs font-medium leading-snug text-foreground">
              {provider.freeLimits}
            </dd>
          </div>

          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">Reset</dt>
            <dd className="mt-1 font-mono text-sm font-semibold text-foreground">
              {provider.resetSchedule}
            </dd>
          </div>

          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">Privacy</dt>
            <dd
              className={
                access.isZdr
                  ? 'mt-1 text-sm font-semibold text-verified'
                  : 'mt-1 text-sm font-semibold text-degraded'
              }
            >
              {access.isZdr ? 'Zero Data Retention' : 'Non-ZDR · Blocked on :zdr'}
            </dd>
          </div>
        </dl>

        {/* Subtle 1-Line Disclosures */}
        {!liveStatus.hasAnyLiveRoute && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-xl border border-failed-border bg-failed-bg/40 px-4 py-3 text-xs text-foreground"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-failed" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold text-failed">
                All routes on {provider.name} are currently offline or pruned.
              </p>
              <p className="text-secondary-foreground">
                Wireseal marks offline providers unavailable instead of serving stale routes. Use{' '}
                <code dir="ltr" className="font-mono text-foreground">
                  wireseal/never-stop
                </code>{' '}
                or inspect{' '}
                <Link href="/status" className="font-medium text-foreground underline underline-offset-2">
                  Live Status
                </Link>{' '}
                for active alternatives.
              </p>
            </div>
          </div>
        )}

        {access.complianceNote && (
          <p className="flex items-start gap-2 text-xs text-degraded">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              <strong className="font-medium">{access.complianceTitle}:</strong>{' '}
              {access.complianceNote}
            </span>
          </p>
        )}
      </header>

      {/* Code Snippets (fixed min-w-0 so code never clips horizontally) */}
      <section aria-labelledby="connect-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <h2 id="connect-heading" className="text-sm font-semibold text-foreground">
            Quickstart Snippets
          </h2>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-muted-foreground">
            <span>
              Origin: <code dir="ltr" className="text-secondary-foreground">{provider.inferenceBaseUrl}</code>
            </span>
            <span>
              Key: <code dir="ltr" className="text-secondary-foreground">{provider.keyPrefixHint}</code>
            </span>
          </div>
        </div>

        {/* Dual Snippets: Pin-Only cURL + Failover SDK */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-inset">
            <div className="flex items-center justify-between border-b border-border bg-surface px-3.5 py-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                <Terminal className="size-3.5 text-verified" aria-hidden="true" />
                <span>Pin {provider.shortName} (cURL)</span>
              </span>
              <code dir="ltr" className="font-mono text-[10px] text-muted-foreground">
                POST {snippets.endpoint}
              </code>
            </div>
            <pre
              dir="ltr"
              className="overflow-x-auto p-3.5 font-mono text-[11px] leading-relaxed text-secondary-foreground"
            >
              <code>{snippets.curlSnippet}</code>
            </pre>
          </div>

          <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-inset">
            <div className="flex items-center justify-between border-b border-border bg-surface px-3.5 py-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                <Zap className="size-3.5 text-verified" aria-hidden="true" />
                <span>{snippets.sdkLabel}</span>
              </span>
              <code dir="ltr" className="font-mono text-[10px] text-muted-foreground">
                allow_fallbacks: true
              </code>
            </div>
            <pre
              dir="ltr"
              className="overflow-x-auto p-3.5 font-mono text-[11px] leading-relaxed text-secondary-foreground"
            >
              <code>{snippets.sdkSnippet}</code>
            </pre>
          </div>
        </div>
      </section>

      {/* Models Available on Provider */}
      <section aria-labelledby="models-heading" className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="models-heading" className="text-base font-semibold text-foreground">
              Models Available on {provider.name} ({models.total})
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Every model routed via {provider.shortName} emits canonical Ed25519 verification
              headers and supports deterministic cross-provider failover.
            </p>
          </div>
          <Link
            href="/models"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>Full model catalog</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        {/* LLM Models Table */}
        {models.llms.length > 0 && (
          <div className="space-y-2">
            {models.media.length > 0 && (
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Language &amp; Reasoning Models ({models.llms.length})
              </h3>
            )}
            <div
              className="overflow-x-auto border-y border-border"
              tabIndex={0}
              role="region"
              aria-label={`Language models on ${provider.name}`}
            >
              <table className="w-full min-w-[740px] border-collapse text-start text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground">
                    <th className="py-2.5 pe-3 text-start font-medium">Model</th>
                    <th className="px-3 py-2.5 text-start font-medium">Upstream ID</th>
                    <th className="px-3 py-2.5 text-end font-medium">Context</th>
                    <th className="px-3 py-2.5 text-end font-medium">Speed</th>
                    <th className="px-3 py-2.5 text-start font-medium">ZDR Status</th>
                    <th className="py-2.5 ps-3 text-end font-medium">Fallback Pool</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/80">
                  {models.llms.map((model) => {
                    const route = model.routes.find((r) => r.provider === provider.id);
                    const uniquePools = new Set(model.routes.map((r) => r.provider)).size;
                    const modelBrand = getModelBrandKey(model.id);
                    const routeIsZdr = route?.privacyPolicy === 'zdr';
                    const isRouteLive = liveLlmSet.has(model.id);

                    return (
                      <tr
                        key={model.id}
                        className="transition-colors duration-150 hover:bg-surface"
                      >
                        <td className="py-3 pe-3">
                          <Link
                            href={getModelPageHref(model.id)}
                            prefetch={false}
                            className="group inline-flex items-center gap-2.5"
                          >
                            <BrandIcon
                              brandKey={modelBrand}
                              size={15}
                              className="text-muted-foreground group-hover:text-foreground"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-foreground transition-colors group-hover:text-verified">
                                  {model.name}
                                </span>
                                {!isRouteLive && (
                                  <span className="rounded border border-failed-border bg-failed-bg px-1 py-0.5 font-mono text-[9px] font-medium uppercase text-failed">
                                    Offline
                                  </span>
                                )}
                                {model.isFlagship && (
                                  <span className="rounded border border-border-strong bg-surface px-1 py-0.5 text-[9px] font-medium uppercase tracking-wider text-foreground">
                                    Flagship
                                  </span>
                                )}
                              </div>
                              <div
                                dir="ltr"
                                className="font-mono text-[10px] text-muted-foreground"
                              >
                                {model.id}
                              </div>
                            </div>
                          </Link>
                        </td>
                        <td className="px-3 py-3">
                          <code
                            dir="ltr"
                            className="rounded border border-border bg-inset px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground"
                          >
                            {route?.upstreamModelId ?? model.id}
                          </code>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-end font-mono text-[11px] text-foreground tabular-nums">
                          {formatContextLength(model.contextLength)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-end font-mono text-[11px] text-secondary-foreground tabular-nums">
                          ~{model.typicalTokPerSec} tok/s
                        </td>
                        <td className="whitespace-nowrap px-3 py-3">
                          {routeIsZdr ? (
                            <span className="inline-flex items-center gap-1 rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-verified">
                              ZDR
                            </span>
                          ) : route?.privacyPolicy === 'upstream-logs-no-train' ? (
                            <span className="inline-flex items-center rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground">
                              Logs · No Train
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded border border-degraded-border bg-degraded-bg px-1.5 py-0.5 font-mono text-[10px] text-degraded">
                              Non-ZDR
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap py-3 ps-3 text-end font-mono text-[11px] text-muted-foreground tabular-nums">
                          {uniquePools} {uniquePools === 1 ? 'pool' : 'pools'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Media / Multimodal / Decision Models Table */}
        {models.media.length > 0 && (
          <div className="space-y-2">
            {models.llms.length > 0 && (
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Multimodal, Audio, OCR &amp; Decision Models ({models.media.length})
              </h3>
            )}
            <div
              className="overflow-x-auto border-y border-border"
              tabIndex={0}
              role="region"
              aria-label={`Multimodal and decision models on ${provider.name}`}
            >
              <table className="w-full min-w-[740px] border-collapse text-start text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground">
                    <th className="py-2.5 pe-3 text-start font-medium">Model</th>
                    <th className="px-3 py-2.5 text-start font-medium">Modality &amp; Endpoint</th>
                    <th className="px-3 py-2.5 text-start font-medium">Spec</th>
                    <th className="px-3 py-2.5 text-end font-medium">Speed</th>
                    <th className="px-3 py-2.5 text-start font-medium">ZDR Status</th>
                    <th className="py-2.5 ps-3 text-end font-medium">Fallback Pool</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/80">
                  {models.media.map((model) => {
                    const route = model.routes.find((r) => r.provider === provider.id);
                    const uniquePools = new Set(model.routes.map((r) => r.provider)).size;
                    const modelBrand = getModelBrandKey(model.id);
                    const routeIsZdr = route?.privacyPolicy === 'zdr';
                    const isRouteLive = liveMediaSet.has(model.id);

                    return (
                      <tr
                        key={model.id}
                        className="transition-colors duration-150 hover:bg-surface"
                      >
                        <td className="py-3 pe-3">
                          <Link
                            href={getModelPageHref(model.id)}
                            prefetch={false}
                            className="group inline-flex items-center gap-2.5"
                          >
                            <BrandIcon
                              brandKey={modelBrand}
                              size={15}
                              className="text-muted-foreground group-hover:text-foreground"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-foreground transition-colors group-hover:text-verified">
                                  {model.name}
                                </span>
                                {!isRouteLive && (
                                  <span className="rounded border border-failed-border bg-failed-bg px-1 py-0.5 font-mono text-[9px] font-medium uppercase text-failed">
                                    Offline
                                  </span>
                                )}
                              </div>
                              <div
                                dir="ltr"
                                className="font-mono text-[10px] text-muted-foreground"
                              >
                                {model.id}
                              </div>
                            </div>
                          </Link>
                        </td>
                        <td className="px-3 py-3">
                          <div className="text-[11px] font-medium text-foreground">
                            {MEDIA_MODALITY_LABELS[model.modality]}
                          </div>
                          <code
                            dir="ltr"
                            className="font-mono text-[10px] text-muted-foreground"
                          >
                            {model.endpoint}
                          </code>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-[11px] text-secondary-foreground">
                          {model.specLabel}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-end font-mono text-[11px] text-secondary-foreground tabular-nums">
                          {model.speedLabel}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3">
                          {routeIsZdr ? (
                            <span className="inline-flex items-center gap-1 rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-verified">
                              ZDR
                            </span>
                          ) : route?.privacyPolicy === 'upstream-logs-no-train' ? (
                            <span className="inline-flex items-center rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground">
                              Logs · No Train
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded border border-degraded-border bg-degraded-bg px-1.5 py-0.5 font-mono text-[10px] text-degraded">
                              Non-ZDR
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap py-3 ps-3 text-end font-mono text-[11px] text-muted-foreground tabular-nums">
                          {uniquePools} {uniquePools === 1 ? 'pool' : 'pools'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Collapsible Provider FAQ (matches FAQPage JSON-LD 1-to-1) */}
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

      {/* Related Free Providers (6 cards) */}
      <section aria-labelledby="related-providers-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="related-providers-heading" className="text-base font-semibold text-foreground">
              Related Free AI Providers
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Stack additional zero-card pools in the same tier or failover graph to multiply your
              daily free quota.
            </p>
          </div>
          <Link
            href="/providers"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>Compare all {UPSTREAM_PROVIDER_IDS.length} providers</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {relatedProviders.map((other) => {
            const otherAccess = getProviderAccessSummary(other);
            const otherModels = getProviderModels(other.id);
            const otherBrand = getProviderBrandKey(other.id);

            return (
              <Link
                key={other.id}
                href={getProviderPageHref(other.id)}
                prefetch={false}
                className="group flex flex-col justify-between gap-3 bg-background p-4 transition-colors duration-150 hover:bg-surface"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <BrandIcon
                        brandKey={otherBrand}
                        size={15}
                        className="text-muted-foreground group-hover:text-foreground"
                      />
                      <span className="truncate text-xs font-semibold text-foreground group-hover:text-verified">
                        {other.name}
                      </span>
                    </div>
                    {otherAccess.isZdr ? (
                      <span className="shrink-0 font-mono text-[10px] text-verified">ZDR</span>
                    ) : (
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                        {formatProviderShort(other.id)}
                      </span>
                    )}
                  </div>
                  <p className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                    {other.freeLimits}
                  </p>
                </div>

                <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                  <span>{other.badgeLabel}</span>
                  <span className="font-mono">
                    {otherModels.total} {otherModels.total === 1 ? 'model' : 'models'} ·{' '}
                    {other.resetSchedule}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}
