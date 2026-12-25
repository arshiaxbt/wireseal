// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronRight,
  ExternalLink,
  GitBranch,
  KeyRound,
  ShieldCheck,
  Terminal,
  Zap,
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
import {
  evaluateLlmModelAvailability,
  evaluateMediaModelAvailability,
  getOfferAvailabilitySchemaUrl,
} from '@/lib/live-availability';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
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
import { formatContextLength, formatModalitiesLabel } from '@/lib/utils';
import { formatProviderShort } from '@/lib/catalog-utils';
import { getWiresealDirectoryData } from '@/lib/wireseal-data';
import { BrandIcon, getModelBrandKey } from '@/components/brand-icon';
import { CopyButton } from '@/components/copy-button';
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
    ogImageAlt: `${hub.shortTitle} — Verified Zero-Card Routes on Wireseal`,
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
          alt: `${hub.shortTitle} — Verified Zero-Card Routes on Wireseal`,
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
  const offlineProviders = directory?.offlineProviders ?? [];

  const familyModels = staticFamilyModels.filter((model) =>
    evaluateLlmModelAvailability(model, {
      entry: directoryById.get(model.id) ?? null,
      offlineProviders,
    }).liveAvailable,
  );
  const offlineFamilyModels = staticFamilyModels.filter(
    (model) => !familyModels.some((liveModel) => liveModel.id === model.id),
  );
  const familyMedia = staticFamilyMedia.filter((media) =>
    evaluateMediaModelAvailability(media, { offlineProviders }).liveAvailable,
  );
  const hasAnyLiveModels = familyModels.length > 0 || familyMedia.length > 0;
  const offerAvailability = getOfferAvailabilitySchemaUrl(hasAnyLiveModels);

  const providers = collectFamilyProviders(familyModels);
  const flagshipModel = familyModels[0];
  const maxContext = familyModels.reduce((max, m) => Math.max(max, m.contextLength), 0);
  const zdrCount = familyModels.filter((m) =>
    evaluateLlmModelAvailability(m, {
      entry: directoryById.get(m.id) ?? null,
      offlineProviders,
    }).hasLiveZdrRoute,
  ).length;
  const hasAnyZdr = zdrCount > 0;

  const neverStopIds = flagshipModel ? getNeverStopChainForModel(flagshipModel.id) : [];
  const neverStopModels = neverStopIds
    .map((id) => getModelById(id))
    .filter((m): m is WiresealModel => Boolean(m));

  const sampleModelId = flagshipModel?.id ?? 'wireseal/never-stop';
  const sampleModifier = hasAnyZdr ? ':zdr:never-stop:redact' : ':never-stop:redact';

  const tsSdkSnippet = `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { ${hasAnyZdr ? 'zdr: true, ' : ''}neverStop: true, redact: true },
});

const { data, meta } = await client.chat.completions.create({
  model: "${sampleModelId}",
  messages: [{ role: "user", content: "Summarize this architecture diff." }],
});
console.log(data.choices[0]?.message.content, meta.receiptId, meta.servedProvider);`;

  const aiSdkSnippet = `import { generateText } from "ai";
import { createWiresealProvider } from "@wireseal/ai-sdk-provider";

const wireseal = createWiresealProvider({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { ${hasAnyZdr ? 'zdr: true, ' : ''}neverStop: true, redact: true },
});

const { text, providerMetadata } = await generateText({
  model: wireseal("${sampleModelId}"),
  prompt: "Summarize this architecture diff.",
});
console.log(text, providerMetadata?.wireseal);`;

  const pythonSnippet = `from wireseal import Wireseal

client = Wireseal(api_key="wsl_live_YOUR_KEY")
res = client.chat_completions(
    model="${sampleModelId}",
    messages=[{"role": "user", "content": "Summarize this architecture diff."}],
    never_stop=True,${hasAnyZdr ? '\n    zdr=True,' : ''}
    redact=True,
)
print(res.data["choices"][0]["message"]["content"], res.meta.receipt_id)`;

  const curlSnippet = `curl ${SEO_API_URL}/v1/chat/completions \\
  -H "Authorization: Bearer wsl_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${sampleModelId}${sampleModifier}",
    "messages": [{"role": "user", "content": "Summarize this architecture diff."}]
  }'`;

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
    <div className="mx-auto w-full max-w-[1360px] space-y-9 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* Breadcrumb & Updated Stamp */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5 text-xs">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          <Link prefetch={false} href="/" className="transition-colors hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <Link prefetch={false} href="/free-ai-api" className="transition-colors hover:text-foreground">
            Free AI APIs
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            {hub.shortTitle}
          </span>
        </nav>

        <span className="font-mono text-[11px] text-muted-foreground">
          Updated {SEO_UPDATED_LABEL}
        </span>
      </div>

      {/* Header + 4-Cell Spec Strip */}
      <header className="space-y-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
              {hub.headline}
            </h1>
            <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
              {hub.metaDescription}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link prefetch={false}
              href="/keys"
              className="cta-glint instrument-press inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-95"
            >
              <KeyRound className="size-3.5" aria-hidden="true" />
              <span>Get Free Key</span>
            </Link>
            <Link prefetch={false}
              href="/observatory"
              className="instrument-press inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border px-3.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface"
            >
              <span>Observatory</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Link>
            <Link prefetch={false}
              href="/models"
              className="instrument-press inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border px-3.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface"
            >
              <span>All Models</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-4">
          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">{hub.familyLabel} Models</dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-foreground tabular-nums">
              {familyModels.length} LLMs{familyMedia.length > 0 ? ` + ${familyMedia.length} Media` : ''}
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">Max Context Window</dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-foreground tabular-nums">
              {maxContext > 0 ? formatContextLength(maxContext) : '—'}
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">Zero-Card Pools</dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-verified tabular-nums">
              {providers.length} {providers.length === 1 ? 'Provider' : 'Providers'}
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">ZDR Availability</dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-verified tabular-nums">
              {hasAnyZdr ? `${zdrCount} of ${familyModels.length} ZDR` : 'Non-ZDR (use :redact)'}
            </dd>
          </div>
        </dl>
      </header>

      {/* Live Family Models Table (or Honest Offline Notice when 0 live routes exist) */}
      <section aria-labelledby="family-models-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2
            id="family-models-heading"
            className="flex items-center gap-2 text-base font-semibold text-foreground"
          >
            <Zap
              className={hasAnyLiveModels ? 'size-4 text-verified' : 'size-4 text-failed'}
              aria-hidden="true"
            />
            <span>
              {familyModels.length > 0
                ? `Live ${hub.familyLabel} Models (${familyModels.length})`
                : `${hub.familyLabel} Models — Currently Offline (0/${staticFamilyModels.length} live)`}
            </span>
          </h2>
          <Link prefetch={false}
            href="/models"
            className="inline-flex items-center gap-1 text-xs font-medium text-verified hover:underline"
          >
            <span>Compare in catalog</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        {familyModels.length === 0 ? (
          <div
            role="status"
            className="space-y-3 rounded-xl border border-failed-border bg-failed-bg/40 p-4 text-xs"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-failed" aria-hidden="true" />
              <div className="space-y-1.5">
                <p className="font-semibold text-foreground">
                  All {staticFamilyModels.length} {hub.familyLabel} free routes are currently offline
                  or pruned.
                </p>
                <p className="leading-relaxed text-secondary-foreground">
                  Wireseal hides offline routes automatically instead of serving stale availability.
                  Affected models:{' '}
                  <span dir="ltr" className="font-mono text-[11px] text-foreground">
                    {offlineFamilyModels.map((m) => m.id).join(', ')}
                  </span>
                  .
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Link prefetch={false} href="/status" className="font-medium text-foreground underline underline-offset-2">
                    Check Live Status
                  </Link>
                  <Link prefetch={false} href="/free/deepseek-api" className="font-medium text-verified hover:underline">
                    Switch to Free DeepSeek API →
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
            <table className="w-full min-w-[780px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-3 text-start font-medium">Model</th>
                <th className="px-3 py-2.5 text-start font-medium">Context</th>
                <th className="px-3 py-2.5 text-start font-medium">Speed</th>
                <th className="px-3 py-2.5 text-start font-medium">Live Routes</th>
                <th className="px-3 py-2.5 text-start font-medium">ZDR</th>
                <th className="py-2.5 ps-3 text-start font-medium">Modalities</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {familyModels.map((model) => {
                const uniqueProviders = Array.from(new Set(model.routes.map((r) => r.provider)));
                const hasZdr = model.routes.some((r) => r.privacyPolicy === 'zdr');
                const brandKey = getModelBrandKey(model.id);

                return (
                  <tr key={model.id} className="transition-colors hover:bg-surface">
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
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {uniqueProviders.slice(0, 4).map((provId) => (
                          <Link
                            key={provId}
                            href={`/providers/${provId}`}
                            prefetch={false}
                            className="rounded border border-border bg-inset px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground hover:border-border-strong hover:text-foreground"
                          >
                            {formatProviderShort(provId)}
                          </Link>
                        ))}
                        {uniqueProviders.length > 4 && (
                          <span className="font-mono text-[10px] text-muted-foreground">
                            +{uniqueProviders.length - 4} more
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      {hasZdr ? (
                        <span className="inline-flex items-center gap-1 rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-verified">
                          <ShieldCheck className="size-3" aria-hidden="true" />
                          <span>ZDR (:zdr)</span>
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
        )}
      </section>

      {/* Optional Related Multimodal Models in the Same Family */}
      {familyMedia.length > 0 && (
        <section aria-labelledby="family-media-heading" className="space-y-3">
          <h2 id="family-media-heading" className="text-sm font-semibold text-foreground">
            Related {hub.familyLabel} Multimodal &amp; Decision Models ({familyMedia.length})
          </h2>
          <div className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
            {familyMedia.map((media) => (
              <Link
                key={media.id}
                href={getModelPageHref(media.id)}
                prefetch={false}
                className="group flex flex-col justify-between gap-2 bg-background p-4 transition-colors hover:bg-surface"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground group-hover:text-verified">
                    {media.name}
                  </span>
                  <span className="rounded border border-border bg-inset px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                    {media.modality}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-muted-foreground">
                  <span dir="ltr">{media.endpoint}</span>
                  <span>{media.specLabel}</span>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Never-Stop Failover Chain */}
      {neverStopModels.length > 1 && flagshipModel && (
        <section aria-labelledby="failover-chain-heading" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2
                id="failover-chain-heading"
                className="flex items-center gap-2 text-base font-semibold text-foreground"
              >
                <GitBranch className="size-4 text-verified" aria-hidden="true" />
                <span>Never-Stop Cross-Provider Failover Chain</span>
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Appending{' '}
                <code dir="ltr" className="font-mono text-verified">
                  :never-stop
                </code>{' '}
                to{' '}
                <code dir="ltr" className="font-mono text-foreground">
                  {flagshipModel.id}
                </code>{' '}
                cascades cleanly across distinct zero-card peer providers on HTTP 402/429 without
                silent model substitution.
              </p>
            </div>
            <Link prefetch={false}
              href="/observatory"
              className="inline-flex items-center gap-1 text-xs font-medium text-verified hover:underline"
            >
              <span>Check live 429 rates</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>

          <ol className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
            {neverStopModels.map((peer, idx) => (
              <li key={peer.id} className="bg-background p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10.5px] font-semibold text-verified">
                    {idx === 0 ? 'Primary' : `Failover #${idx}`}
                  </span>
                  <span className="font-mono text-[10.5px] text-muted-foreground">
                    ~{peer.typicalTokPerSec} tok/s
                  </span>
                </div>
                <Link
                  href={getModelPageHref(peer.id)}
                  prefetch={false}
                  className="mt-1.5 block text-xs font-semibold text-foreground hover:text-verified"
                >
                  {peer.name}
                </Link>
                <code dir="ltr" className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground">
                  {peer.id}
                </code>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Zero-Card Provider Free Limits */}
      {providers.length > 0 && (
        <section aria-labelledby="family-providers-heading" className="space-y-4">
          <h2 id="family-providers-heading" className="text-base font-semibold text-foreground">
            Zero-Card Providers Serving {hub.familyLabel}
          </h2>

          <div
            className="overflow-x-auto border-y border-border"
            tabIndex={0}
            role="region"
            aria-label={`Zero-card providers serving ${hub.familyLabel}`}
          >
            <table className="w-full min-w-[760px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-3 text-start font-medium">Provider</th>
                <th className="px-3 py-2.5 text-start font-medium">Access</th>
                <th className="px-3 py-2.5 text-start font-medium">Recurring Free Limits</th>
                <th className="px-3 py-2.5 text-start font-medium">Reset</th>
                <th className="py-2.5 ps-3 text-start font-medium">Privacy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {providers.map(({ provider }) => (
                <tr key={provider.id} className="transition-colors hover:bg-surface">
                  <td className="whitespace-nowrap py-3 pe-3">
                    <div className="flex items-center gap-2">
                      <Link
                        href={`/providers/${provider.id}`}
                        prefetch={false}
                        className="font-semibold text-foreground hover:text-verified"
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
                  <td className="whitespace-nowrap px-3 py-3">
                    <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground">
                      {getProviderAccessLabel(provider)}
                    </span>
                  </td>
                  <td className="max-w-[380px] px-3 py-3 text-[11px] leading-snug text-secondary-foreground">
                    {provider.freeLimits}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-muted-foreground">
                    {provider.resetSchedule}
                  </td>
                  <td className="whitespace-nowrap py-3 ps-3">
                    {provider.privacyPolicy === 'zdr' ? (
                      <span className="rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-verified">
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
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      )}

      {/* SDK & cURL Quickstart */}
      <section aria-labelledby="family-snippets-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2
            id="family-snippets-heading"
            className="flex items-center gap-2 text-base font-semibold text-foreground"
          >
            <Terminal className="size-4 text-verified" aria-hidden="true" />
            <span>SDK &amp; cURL Quickstart</span>
          </h2>
          <Link prefetch={false}
            href="/connect"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <span>All IDE &amp; SDK configs</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[
            { title: '@wireseal/sdk (TypeScript)', code: tsSdkSnippet },
            { title: '@wireseal/ai-sdk-provider (Vercel AI SDK)', code: aiSdkSnippet },
            { title: 'wireseal (Python SDK)', code: pythonSnippet },
            { title: 'cURL (POST /v1/chat/completions)', code: curlSnippet },
          ].map((block) => (
            <div
              key={block.title}
              className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-inset"
            >
              <div className="flex items-center justify-between border-b border-border bg-surface px-3.5 py-2">
                <span className="truncate font-mono text-[11px] font-medium text-foreground">
                  {block.title}
                </span>
                <CopyButton value={block.code} label="Copy" copiedLabel="Copied" />
              </div>
              <pre
                tabIndex={0}
                aria-label={`${block.title} code snippet`}
                className="flex-1 overflow-x-auto p-3.5 text-[11px] leading-relaxed text-secondary-foreground"
              >
                <code dir="ltr">{block.code}</code>
              </pre>
            </div>
          ))}
        </div>
      </section>

      {/* Collapsible FAQ */}
      <section aria-labelledby="family-faq-heading" className="space-y-3">
        <h2 id="family-faq-heading" className="text-sm font-semibold text-foreground">
          FAQ
        </h2>
        <div className="divide-y divide-border border-y border-border">
          {hub.faqs.map((faq) => (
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

      {/* Sibling Model-Family Hubs */}
      <section aria-labelledby="sibling-families-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="sibling-families-heading" className="text-sm font-semibold text-foreground">
            More Free Model-Family Hubs
          </h2>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <Link prefetch={false} href="/keys" className="font-medium text-verified hover:underline">
              Mint Free Key (/keys)
            </Link>
            <Link prefetch={false} href="/compare" className="text-muted-foreground hover:text-foreground">
              Compare Gateways
            </Link>
            <Link prefetch={false} href="/guides" className="text-muted-foreground hover:text-foreground">
              Setup Guides
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {siblingHubs.map((sib) => (
            <Link prefetch={false}
              key={sib.family}
              href={`/free/${sib.family}`}
              className="group flex flex-col justify-between gap-2 bg-background p-4 transition-colors hover:bg-surface"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground group-hover:text-verified">
                  {sib.shortTitle}
                </span>
                <ArrowUpRight
                  className="size-3.5 text-muted-foreground group-hover:text-foreground"
                  aria-hidden="true"
                />
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {sib.familyLabel} zero-card routes &amp; failover
              </p>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
