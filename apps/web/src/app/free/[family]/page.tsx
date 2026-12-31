// SPDX-License-Identifier: AGPL-3.0-only
import { directoryLayout, pageTitle, pageSubtitle } from '@/lib/page-layout';
import { MinimalDisclosure } from '@/components/minimal-disclosure';
import * as React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronRight,
  ExternalLink,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';
import {
  getModelById,
  getNeverStopChainForModel,
  PROVIDER_METADATA,
  type ProviderMetadata,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared/models';
import { getModelPageHref } from '@/lib/model-slugs';
import { summarizeRoutePrivacy } from '@/lib/model-availability';
import {
  getLiveModelRoutes,
  evaluateMediaModelAvailability,
  getOfferAvailabilitySchemaUrl,
} from '@/lib/live-availability';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { WIRESEAL_GITHUB_URL } from '@/lib/social-links';
import {
  buildSeoMetadata,
  getProviderAccessLabel,
  SEO_API_URL,
  SEO_APP_URL,
  SEO_PUBLISHED_ISO,
  SEO_UPDATED_ISO,
  SEO_UPDATED_LABEL,
  serializeJsonLd,
} from '@/lib/seo-guides-data';
import { formatContextLength } from '@/lib/utils';
import { formatProviderShort } from '@/lib/catalog-utils';
import { getWiresealDirectoryData } from '@/lib/wireseal-data';
import { BrandIcon, getModelBrandKey } from '@/components/brand-icon';
import { CodeSnippetTabs } from '@/components/code-snippet-tabs';
import {
  getFamilyMediaModels,
  getFamilyModels,
  getModelFamilyHub,
  MODEL_FAMILY_HUBS,
} from '../family-catalog';

export const revalidate = 300;

interface ModelFamilyPageProps {
  readonly params: Promise<{ readonly family: string }>;
}

export function generateStaticParams(): Array<{ family: string }> {
  return MODEL_FAMILY_HUBS.map((hub) => ({ family: hub.family }));
}

export async function generateMetadata({ params }: ModelFamilyPageProps): Promise<Metadata> {
  const { family } = await params;
  const hub = getModelFamilyHub(family);

  if (!hub) {
    return {
      title: 'Model Family Not Found',
      robots: { index: false, follow: false },
    };
  }

  const baseMeta = buildSeoMetadata({
    title: hub.title,
    description: hub.metaDescription,
    canonicalPath: `/free/${hub.family}`,
    ogImageAlt: `${hub.shortTitle}: Verified Zero-Card Routes on Wireseal`,
    keywords: hub.keywords,
  });

  return {
    ...baseMeta,
    openGraph: {
      ...baseMeta.openGraph,
      images: [
        {
          url: OG_IMAGE_URL,
          width: 1200,
          height: 630,
          alt: `${hub.shortTitle}: Verified Zero-Card Routes on Wireseal`,
        },
      ],
    },
    twitter: {
      ...baseMeta.twitter,
      images: [OG_IMAGE_URL],
    },
  };
}

function collectFamilyProviders(
  llms: readonly WiresealModel[],
): ReadonlyArray<{ readonly provider: ProviderMetadata; readonly modelCount: number }> {
  const counts = new Map<UpstreamProviderId, number>();
  for (const model of llms) {
    const seen = new Set<UpstreamProviderId>();
    for (const route of model.routes) {
      if (!seen.has(route.provider)) {
        seen.add(route.provider);
        counts.set(route.provider, (counts.get(route.provider) ?? 0) + 1);
      }
    }
  }
  const rows: Array<{ readonly provider: ProviderMetadata; readonly modelCount: number }> = [];
  for (const [id, modelCount] of counts.entries()) {
    const provider = PROVIDER_METADATA[id];
    if (provider) {
      rows.push({ provider, modelCount });
    }
  }
  return rows.sort((a, b) => b.modelCount - a.modelCount || a.provider.name.localeCompare(b.provider.name));
}

export default async function ModelFamilyHubPage({ params }: ModelFamilyPageProps) {
  const { family } = await params;
  const hub = getModelFamilyHub(family);

  if (!hub) {
    notFound();
  }

  const staticFamilyModels = getFamilyModels(hub);
  const staticFamilyMedia = getFamilyMediaModels(hub);
  const directory = await getWiresealDirectoryData().catch(() => null);
  const directoryById = new Map((directory?.models ?? []).map((entry) => [entry.model.id, entry]));
  const offlineProviders = new Set(directory?.offlineProviders ?? []);
  const liveRoutes = (model: WiresealModel, zdrOnly = false) =>
    getLiveModelRoutes(directoryById.get(model.id) ?? { model }, offlineProviders, zdrOnly);

  const familyModels: WiresealModel[] = [];
  const offlineFamilyModels: WiresealModel[] = [];
  for (const model of staticFamilyModels) {
    const routes = liveRoutes(model);
    if (routes.length) familyModels.push({ ...model, routes });
    else offlineFamilyModels.push(model);
  }
  const familyMedia = staticFamilyMedia.filter((media) =>
    evaluateMediaModelAvailability(media, { offlineProviders }).liveAvailable,
  );
  const hasAnyLiveModels = familyModels.length > 0 || familyMedia.length > 0;
  const offerAvailability = getOfferAvailabilitySchemaUrl(hasAnyLiveModels);

  const providers = collectFamilyProviders(familyModels);
  const maxContext = familyModels.reduce((max, m) => Math.max(max, m.contextLength), 0);
  const strictModels = familyModels.filter(m => m.routes.some(r => r.privacyPolicy === 'zdr'));
  const zdrCount = strictModels.length;
  const hasAnyZdr = zdrCount > 0;
  const sampleModel = strictModels[0] ?? familyModels[0];
  const sampleModelId = sampleModel?.id ?? '';
  const modelQuery = sampleModel ? `?model=${encodeURIComponent(sampleModelId)}` : '';

  const neverStopIds = sampleModel ? getNeverStopChainForModel(sampleModel.id, { zdrOnly: hasAnyZdr }) : [];
  const neverStopModels = neverStopIds
    .map((id) => getModelById(id))
    .filter((m): m is WiresealModel => Boolean(m && liveRoutes(m, hasAnyZdr).length));

  const sampleModifier = hasAnyZdr ? ':zdr:never-stop:redact' : ':never-stop:redact';

  const curlSnippet = `curl ${SEO_API_URL}/v1/chat/completions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${sampleModelId}${sampleModifier}",
    "messages": [{"role": "user", "content": "Summarize this architecture diff."}]
  }'`;

  const tsSdkSnippet = `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { ${hasAnyZdr ? 'zdr: true, ' : ''}neverStop: true, redact: true },
});

const { data, meta } = await client.chat.completions.create({
  model: "${sampleModelId}",
  messages: [{ role: "user", content: "Summarize this architecture diff." }],
});
console.log(data.choices[0]?.message.content, meta.receiptId);`;

  const aiSdkSnippet = `import { generateText } from "ai";
import { createWiresealProvider } from "@wireseal/ai-sdk-provider";

const wireseal = createWiresealProvider({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { ${hasAnyZdr ? 'zdr: true, ' : ''}neverStop: true, redact: true },
});

const { text } = await generateText({
  model: wireseal("${sampleModelId}"),
  prompt: "Summarize this architecture diff.",
});`;

  const pythonSnippet = `import os
from wireseal import Wireseal

client = Wireseal(api_key=os.environ["WIRESEAL_API_KEY"])
res = client.chat_completions(
    model="${sampleModelId}",
    messages=[{"role": "user", "content": "Summarize this architecture diff."}],
    never_stop=True,${hasAnyZdr ? '\n    zdr=True,' : ''}
    redact=True,
)
print(res.data["choices"][0]["message"]["content"], res.meta.receipt_id)`;

  const siblingHubs = MODEL_FAMILY_HUBS.filter((item) => item.family !== hub.family);
  const pageUrl = `${SEO_APP_URL}/free/${hub.family}`;

  const jsonLd = serializeJsonLd({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        '@id': `${pageUrl}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${SEO_APP_URL}/` },
          { '@type': 'ListItem', position: 2, name: 'Free AI APIs', item: `${SEO_APP_URL}/free-ai-api` },
          { '@type': 'ListItem', position: 3, name: hub.shortTitle, item: pageUrl },
        ],
      },
      {
        '@type': 'TechArticle',
        '@id': `${pageUrl}#article`,
        headline: hub.headline,
        description: hub.metaDescription,
        url: pageUrl,
        image: `${SEO_APP_URL}${OG_IMAGE_URL}`,
        datePublished: SEO_PUBLISHED_ISO,
        dateModified: SEO_UPDATED_ISO,
        inLanguage: 'en-US',
        author: { '@id': `${SEO_APP_URL}/#organization` },
        publisher: { '@id': `${SEO_APP_URL}/#organization` },
        mainEntityOfPage: { '@type': 'WebPage', '@id': pageUrl },
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${pageUrl}#software`,
        name: `${hub.shortTitle} via Wireseal`,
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
        publisher: { '@id': `${SEO_APP_URL}/#organization` },
      },
      {
        '@type': 'FAQPage',
        '@id': `${pageUrl}#faq`,
        mainEntity: hub.faqs.map((faq) => ({
          '@type': 'Question',
          name: faq.question,
          acceptedAnswer: { '@type': 'Answer', text: faq.answer },
        })),
      },
    ],
  });

  return (
    <div className={directoryLayout}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 text-xs">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          <Link prefetch={false} href="/" className="hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="size-3.5 opacity-50 rtl:rotate-180" aria-hidden="true" />
          <Link prefetch={false} href="/free-ai-api" className="hover:text-foreground">
            Free APIs
          </Link>
          <ChevronRight className="size-3.5 opacity-50 rtl:rotate-180" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            {hub.shortTitle}
          </span>
        </nav>

        <span className="font-mono text-[11px] text-muted-foreground">
          Updated {SEO_UPDATED_LABEL}
        </span>
      </div>

      {/* Calm Header + 4-Cell Spec Strip */}
      <header className="space-y-1.5 border-b border-border pb-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <h1 className={pageTitle}>{hub.headline}</h1>
            <p className={pageSubtitle}>{hub.metaDescription}</p>
          </div>

          <div className="flex shrink-0 flex-col gap-2.5 sm:items-end">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                prefetch={false}
                href={`/keys${modelQuery}`}
                className="cta-glint instrument-press inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-95"
              >
                <KeyRound className="size-3.5" aria-hidden="true" />
                <span>Get Free Key</span>
              </Link>
              <Link
                prefetch={false}
                href={`/connect${modelQuery}`}
                className="instrument-press inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border-strong px-3.5 text-xs font-medium text-foreground hover:bg-surface"
              >
                <span>Connect</span>
              </Link>
            </div>

            <nav
              aria-label="Additional actions"
              className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground sm:justify-end"
            >
              <Link
                prefetch={false}
                href={`/chat${modelQuery}`}
                className="transition-colors hover:text-foreground hover:underline underline-offset-4"
              >
                Try Chat
              </Link>
              <span aria-hidden="true" className="opacity-35">
                ·
              </span>
              <Link
                prefetch={false}
                href="/models"
                className="inline-flex items-center gap-0.5 transition-colors hover:text-foreground hover:underline underline-offset-4"
              >
                <span>All Models</span>
                <ArrowUpRight className="size-3" aria-hidden="true" />
              </Link>
              {hub.family === 'deepseek-api' && (
                <>
                  <span aria-hidden="true" className="opacity-35">
                    ·
                  </span>
                  <a
                    href={WIRESEAL_GITHUB_URL}
                    target="_blank"
                    rel="noopener"
                    className="inline-flex items-center gap-0.5 transition-colors hover:text-foreground hover:underline underline-offset-4"
                  >
                    <span>Star on GitHub</span>
                    <ArrowUpRight className="size-3" aria-hidden="true" />
                  </a>
                </>
              )}
            </nav>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-4">
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">{hub.familyLabel} Models</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-foreground tabular-nums">
              {familyModels.length} LLMs{familyMedia.length > 0 ? ` + ${familyMedia.length}` : ''}
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">Max Context</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-foreground tabular-nums">
              {maxContext > 0 ? formatContextLength(maxContext) : '—'}
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">Zero-Card Pools</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-verified tabular-nums">
              {providers.length} {providers.length === 1 ? 'Provider' : 'Providers'}
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">ZDR Support</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-verified tabular-nums">
              {hasAnyZdr ? `${zdrCount}/${familyModels.length} eligible` : 'None available'}
            </dd>
          </div>
        </dl>
      </header>

      {sampleModel && (
        <section aria-labelledby="family-snippets-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 id="family-snippets-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Quickstart
            </h2>
            <Link prefetch={false} href="/connect" className="text-xs text-muted-foreground hover:text-foreground">
              All IDE configs →
            </Link>
          </div>

          <CodeSnippetTabs
            ariaLabel={`${hub.familyLabel} quickstart examples`}
            tabs={[
              { id: 'curl', label: 'cURL', code: curlSnippet, caption: 'POST /v1/chat/completions' },
              { id: 'ts', label: 'TypeScript', code: tsSdkSnippet, caption: '@wireseal/sdk' },
              { id: 'ai-sdk', label: 'Vercel AI SDK', code: aiSdkSnippet, caption: '@wireseal/ai-sdk-provider' },
              { id: 'python', label: 'Python', code: pythonSnippet, caption: 'pip install wireseal' },
            ]}
          />
        </section>
      )}

      {/* Live Family Models Table */}
      <section aria-labelledby="family-models-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="family-models-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {familyModels.length > 0
              ? `Live ${hub.familyLabel} Models (${familyModels.length})`
              : `${hub.familyLabel} Models: Currently Offline (0/${staticFamilyModels.length} live)`}
          </h2>
          <Link prefetch={false} href="/models" className="text-xs text-verified hover:underline">
            Open catalog →
          </Link>
        </div>

        {familyModels.length === 0 ? (
          <div
            role="status"
            className="space-y-2.5 rounded-xl border border-failed-border bg-failed-bg/40 p-4 text-xs"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-failed" aria-hidden="true" />
              <div className="space-y-1.5">
                <p className="font-semibold text-foreground">
                  All {staticFamilyModels.length} {hub.familyLabel} free routes are currently offline.
                </p>
                <p className="leading-relaxed text-secondary-foreground">
                  Affected models:{' '}
                  <span dir="ltr" className="font-mono text-[11px] text-foreground">
                    {offlineFamilyModels.map((m) => m.id).join(', ')}
                  </span>
                  .
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Link prefetch={false} href="/status" className="font-medium text-foreground underline underline-offset-2">
                    Live Status
                  </Link>
                  <Link prefetch={false} href="/free/deepseek-api" className="font-medium text-verified hover:underline">
                    Free DeepSeek API →
                  </Link>
                  <Link prefetch={false} href="/free/qwen-api" className="font-medium text-verified hover:underline">
                    Free Qwen API →
                  </Link>
                  <Link prefetch={false} href="/free/glm-api" className="font-medium text-verified hover:underline">
                    Free GLM API →
                  </Link>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div
            className="overflow-x-auto border-y border-border"
            tabIndex={0}
            role="region"
            aria-label={`Live ${hub.familyLabel} models table`}
          >
            <table className="w-full min-w-[680px] border-collapse text-start text-xs">
              <thead>
                <tr className="border-b border-border text-[11px] text-muted-foreground">
                  <th className="py-2.5 pe-3 text-start font-medium">Model</th>
                  <th className="px-3 py-2.5 text-end font-medium">Context</th>
                  <th className="px-3 py-2.5 text-end font-medium">Speed</th>
                  <th className="px-3 py-2.5 text-start font-medium">Routes</th>
                  <th className="py-2.5 ps-3 text-end font-medium">Privacy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/80">
                {familyModels.map((model) => {
                  const uniqueProviders = Array.from(new Set(model.routes.map((r) => r.provider)));
                  const privacy = summarizeRoutePrivacy(getModelById(model.id)?.routes ?? model.routes, model.routes);
                  const brandKey = getModelBrandKey(model.id);

                  return (
                    <tr key={model.id} className="transition-colors hover:bg-surface">
                      <td className="py-2.5 pe-3">
                        <Link
                          href={getModelPageHref(model.id)}
                          prefetch={false}
                          className="group inline-flex items-start gap-2"
                        >
                          <BrandIcon
                            brandKey={brandKey}
                            size={14}
                            className="mt-0.5 shrink-0 text-muted-foreground group-hover:text-foreground"
                          />
                          <span className="min-w-0">
                            <span className="block font-medium text-foreground group-hover:text-verified">
                              {model.name}
                            </span>
                            <code dir="ltr" className="block font-mono text-[10px] text-muted-foreground">
                              {model.id}
                            </code>
                          </span>
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-end font-mono text-[11px] text-foreground tabular-nums">
                        {formatContextLength(model.contextLength)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-end font-mono text-[11px] text-secondary-foreground tabular-nums">
                        ~{model.typicalTokPerSec} tok/s
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-secondary-foreground">
                        {uniqueProviders.slice(0, 3).map((provId, idx) => (
                          <React.Fragment key={provId}>
                            {idx > 0 && <span className="text-muted-foreground">, </span>}
                            <Link
                              href={`/providers/${provId}`}
                              prefetch={false}
                              className="hover:text-foreground hover:underline"
                            >
                              {formatProviderShort(provId)}
                            </Link>
                          </React.Fragment>
                        ))}
                        {uniqueProviders.length > 3 && (
                          <span className="text-muted-foreground"> +{uniqueProviders.length - 3}</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap py-2.5 ps-3 text-end font-mono text-[10.5px]">
                        {privacy === 'zdr' || privacy === 'zdr-optional' ? (
                          <span className="inline-flex items-center gap-1 text-verified">
                            <ShieldCheck className="size-3" aria-hidden="true" />
                            <span dir="ltr">{privacy === 'zdr' ? 'ZDR' : 'Use :zdr'}</span>
                          </span>
                        ) : privacy === 'upstream-logs-no-train' ? (
                          <span className="text-secondary-foreground">No Train</span>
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
        )}
      </section>

      {/* Optional Related Multimodal Models */}
      {familyMedia.length > 0 && (
        <section aria-labelledby="family-media-heading" className="space-y-2.5">
          <h2 id="family-media-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Related Multimodal &amp; Decision Models ({familyMedia.length})
          </h2>
          <div className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
            {familyMedia.map((media) => (
              <Link
                key={media.id}
                href={getModelPageHref(media.id)}
                prefetch={false}
                className="group flex items-center justify-between gap-2 bg-background px-3.5 py-3 text-xs transition-colors hover:bg-surface"
              >
                <span className="truncate font-medium text-foreground group-hover:text-verified">
                  {media.name}
                </span>
                <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                  {media.modality}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Never-Stop Chain + Provider Quotas + FAQ (collapsed neatly to avoid scroll fatigue) */}
      <section aria-labelledby="details-heading" className="space-y-2.5">
        <h2 id="details-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Failover, Provider Limits &amp; FAQ
        </h2>

        <div className="divide-y divide-border border-y border-border">
          {neverStopModels.length > 1 && sampleModel && (
            <MinimalDisclosure
              compact
              className="group py-3"
              summaryClassName="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-foreground"
              title={
                <>
                  <span>
                    Never-Stop failover chain for{' '}
                    <code dir="ltr" className="font-mono text-verified">
                      {sampleModel.id}{sampleModifier}
                    </code>{' '}
                    ({neverStopModels.length} steps)
                  </span>
                </>
              }
            >
              <ol className="mt-3 grid grid-cols-1 gap-px border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
                {neverStopModels.map((peer, idx) => (
                  <li key={peer.id} className="bg-background p-3">
                    <span className="font-mono text-[10px] text-verified">
                      {idx === 0 ? 'Primary' : `Failover #${idx}`}
                    </span>
                    <Link
                      href={getModelPageHref(peer.id)}
                      prefetch={false}
                      className="mt-1 block text-xs font-medium text-foreground hover:text-verified"
                    >
                      {peer.name}
                    </Link>
                  </li>
                ))}
              </ol>
            </MinimalDisclosure>
          )}

          {providers.length > 0 && (
            <MinimalDisclosure
              compact
              className="group py-3"
              summaryClassName="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-foreground"
              title={
                <>
                  <span>Zero-card provider limits &amp; reset schedules ({providers.length})</span>
                </>
              }
            >
              <div
                className="mt-3 overflow-x-auto border-t border-border"
                tabIndex={0}
                role="region"
                aria-label={`Zero-card providers serving ${hub.familyLabel}`}
              >
                <table className="w-full min-w-[640px] border-collapse text-start text-xs">
                  <thead>
                    <tr className="border-b border-border text-[11px] text-muted-foreground">
                      <th className="py-2 pe-3 text-start font-medium">Provider</th>
                      <th className="px-3 py-2 text-start font-medium">Access</th>
                      <th className="px-3 py-2 text-start font-medium">Limits</th>
                      <th className="py-2 ps-3 text-end font-medium">Reset</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/80">
                    {providers.map(({ provider }) => (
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
                              aria-label={`Get free key from ${provider.name}`}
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
                        <td className="whitespace-nowrap py-2.5 ps-3 text-end font-mono text-[10.5px] text-muted-foreground">
                          {provider.resetSchedule}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </MinimalDisclosure>
          )}

          {hub.faqs.map((faq) => (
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

      {/* Sibling Families Strip */}
      <section aria-labelledby="sibling-families-heading" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 id="sibling-families-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Other Free Model APIs
          </h2>
          <Link prefetch={false} href="/guides" className="text-xs text-muted-foreground hover:text-foreground">
            Setup Guides →
          </Link>
        </div>

        <div className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-4">
          {siblingHubs.map((sib) => (
            <Link
              prefetch={false}
              key={sib.family}
              href={`/free/${sib.family}`}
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
