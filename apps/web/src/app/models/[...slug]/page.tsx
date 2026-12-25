// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  GitBranch,
  KeyRound,
  ShieldCheck,
  Terminal,
  Zap,
} from 'lucide-react';
import type { ModelHealthEntry } from '@wireseal/shared';
import {
  ALL_MODELS,
  getModelById,
  getNeverStopChainForModel,
  PROVIDER_METADATA,
  SEMANTIC_ALIASES,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared/models';
import {
  getMediaModelById,
  MEDIA_MODELS,
  MEDIA_SEMANTIC_ALIASES,
  type MediaModality,
  type WiresealMediaModel,
} from '@wireseal/shared/media-models';
import {
  getModelPageHref,
  isCanonicalSlugSegments,
  resolveModelFromSlugSegments,
  type ResolvedCatalogModel,
} from '@/lib/model-slugs';
import {
  evaluateLlmModelAvailability,
  evaluateMediaModelAvailability,
  type LiveModelAvailability,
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
import { formatContextLength, formatModalitiesLabel, formatPrivacyPolicyBadge, getPublicApiBaseUrl, getPublicAppUrl } from '@/lib/utils';
import { formatProviderShort, getModelDirectOAuthStart } from '@/lib/catalog-utils';
import { BRAND_META, BrandIcon, getModelBrandKey } from '@/components/brand-icon';
import { CopyButton } from '@/components/copy-button';
import { ModelDetailSnippets } from '@/components/model-detail-snippets';
import { ModelLiveAvailability } from '@/components/model-live-availability';

export const revalidate = 300;

const PRODUCTION_APP_URL = 'https://wireseal.dev';
const PRODUCTION_API_URL = 'https://api.wireseal.dev';

interface ModelPageProps {
  readonly params: Promise<{ readonly slug: string[] }>;
}

const MODALITY_DISPLAY: Readonly<Record<MediaModality, { readonly label: string; readonly titleTag: string }>> = {
  decision: { label: 'Calibrated Decision (System One)', titleTag: 'Free Decision API' },
  image: { label: 'Image Generation & Editing', titleTag: 'Free Image API' },
  'audio-tts': { label: 'Text-to-Speech (TTS)', titleTag: 'Free TTS API' },
  'audio-s2s': { label: 'Speech-to-Speech Audio', titleTag: 'Free Speech Audio API' },
  'audio-stt': { label: 'Speech-to-Text (STT)', titleTag: 'Free Speech-to-Text API' },
  'music-midi': { label: 'Music & MIDI Generation', titleTag: 'Free Music AI API' },
  '3d': { label: '3D Mesh (.glb) Generation', titleTag: 'Free 3D Mesh API' },
  video: { label: 'Video & World Generation', titleTag: 'Free Video AI API' },
  embeddings: { label: 'Text & Multimodal Embeddings', titleTag: 'Free Embeddings API' },
  rerank: { label: 'Cross-Encoder RAG Reranking', titleTag: 'Free Rerank API' },
  ocr: { label: 'Structured Document OCR', titleTag: 'Free OCR API' },
};

const CATEGORY_DISPLAY: Readonly<Record<WiresealModel['category'], string>> = {
  reasoning: 'Frontier Reasoning LLM',
  coding: 'Coding & Agentic SWE LLM',
  vision: 'Multimodal Vision LLM',
  fast: 'High-Speed Subagent LLM',
};

function trimToMaxChars(input: string, maxChars: number): string {
  if (input.length <= maxChars) return input;
  const sliced = input.slice(0, maxChars - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  const base = lastSpace > maxChars - 28 ? sliced.slice(0, lastSpace) : sliced;
  return `${base.replace(/[.,;:\s-]+$/, '')}.`;
}

function buildMetaTitle(resolved: ResolvedCatalogModel): string {
  const maxInnerChars = 53; // leaves room for " · Wireseal" (+11 = 64 chars <= 65)
  if (resolved.kind === 'llm') {
    const rich = `${resolved.model.name} Free API — Verified Access`;
    if (rich.length <= maxInnerChars) return rich;
    const compact = `${resolved.model.name} Free API`;
    return compact.length <= maxInnerChars ? compact : compact.slice(0, maxInnerChars).trimEnd();
  }
  const mod = MODALITY_DISPLAY[resolved.model.modality];
  const rich = `${resolved.model.name} ${mod.titleTag}`;
  if (rich.length <= maxInnerChars) return rich;
  const compact = `${resolved.model.name} Free API`;
  return compact.length <= maxInnerChars ? compact : compact.slice(0, maxInnerChars).trimEnd();
}

function buildMetaDescription(resolved: ResolvedCatalogModel): string {
  if (resolved.kind === 'llm') {
    const { model } = resolved;
    const ctx = formatContextLength(model.contextLength);
    const providerCount = new Set(model.routes.map((r) => r.provider)).size;
    const providerWord = providerCount === 1 ? 'provider' : 'providers';
    const hasZdr = model.routes.some((r) => r.privacyPolicy === 'zdr');

    const candidates = [
      hasZdr
        ? `Use ${model.name} (${ctx} ctx, ~${model.typicalTokPerSec} tok/s) free across ${providerCount} zero-card ${providerWord}. ZDR, Never-Stop failover, Ed25519 receipts & 0% markup.`
        : `Use ${model.name} (${ctx} ctx, ~${model.typicalTokPerSec} tok/s) free across ${providerCount} zero-card ${providerWord}. Never-Stop failover, Ed25519 receipts & 0% markup.`,
      `Use ${model.name} (${ctx} ctx, ~${model.typicalTokPerSec} tok/s) free across ${providerCount} zero-card ${providerWord} via Wireseal. Ed25519 receipts, Never-Stop & 0% BYOK markup.`,
      hasZdr
        ? `Use ${model.name} (${ctx} ctx, ~${model.typicalTokPerSec} tok/s) free across ${providerCount} zero-card ${providerWord} on Wireseal. ZDR, Ed25519 receipts, Never-Stop & 0% markup.`
        : `Use ${model.name} (${ctx} ctx, ~${model.typicalTokPerSec} tok/s) free across ${providerCount} zero-card ${providerWord} on Wireseal. Ed25519 receipts, Never-Stop & 0% BYOK markup.`,
      `Use ${model.name} (${ctx} ctx, ~${model.typicalTokPerSec} tok/s) free via Wireseal across ${providerCount} zero-card ${providerWord} with Ed25519 receipts, Never-Stop & 0% BYOK markup.`,
      `Use ${model.name} (${ctx} ctx, ~${model.typicalTokPerSec} tok/s) free via Wireseal across ${providerCount} zero-card ${providerWord}. OpenAI & MCP ready, Ed25519 receipts & 0% markup.`,
      `Use ${model.name} (${ctx} ctx, ~${model.typicalTokPerSec} tok/s) free via ${providerCount} zero-card ${providerWord}. Ed25519 receipts, Never-Stop & 0% markup.`,
      `Free ${model.name} API (${ctx} ctx, ${model.typicalTokPerSec} tok/s) on ${providerCount} zero-card ${providerWord} with Ed25519 receipts & 0% markup.`,
    ];

    const ideal = candidates.find((c) => c.length >= 135 && c.length <= 158);
    if (ideal) return ideal;
    const withinMax = candidates.find((c) => c.length <= 158);
    return withinMax ?? trimToMaxChars(candidates[candidates.length - 1]!, 158);
  }

  const { model } = resolved;
  const providerCount = new Set(model.routes.map((r) => r.provider)).size;
  const routeWord = providerCount === 1 ? 'route' : 'routes';
  const hasZdr = model.routes.some((r) => r.privacyPolicy === 'zdr');

  const candidates = [
    hasZdr
      ? `Use ${model.name} (${model.specLabel}, ${model.speedLabel}) free via ${model.endpoint} on ${providerCount} zero-card ${routeWord}. ZDR, Ed25519 receipts & 0% BYOK markup.`
      : `Use ${model.name} (${model.specLabel}, ${model.speedLabel}) free via ${model.endpoint} on ${providerCount} zero-card ${routeWord}. Ed25519 receipts & 0% BYOK markup.`,
    `Use ${model.name} (${model.specLabel}, ${model.speedLabel}) free via ${model.endpoint} across ${providerCount} zero-card ${routeWord}. Verified Ed25519 receipts & 0% BYOK markup.`,
    `Use ${model.name} (${model.specLabel}, ${model.speedLabel}) free via Wireseal ${model.endpoint} on ${providerCount} zero-card ${routeWord} with Ed25519 receipts & 0% BYOK markup.`,
    `Use ${model.name} (${model.specLabel}, ${model.speedLabel}) free via Wireseal POST ${model.endpoint} on ${providerCount} zero-card ${routeWord}. Ed25519 receipts, C2SP log & 0% markup.`,
    `Use ${model.name} (${model.specLabel}, ${model.speedLabel}) free via Wireseal POST ${model.endpoint} on ${providerCount} zero-card ${routeWord} with Ed25519 receipts, C2SP log & 0% BYOK markup.`,
    `Use ${model.name} (${model.specLabel}) free via ${model.endpoint} on ${providerCount} zero-card ${routeWord}. Ed25519 receipts & 0% BYOK markup.`,
    `Free ${model.name} API (${model.specLabel}) via ${model.endpoint} with Ed25519 receipts & 0% BYOK markup.`,
  ];

  const ideal = candidates.find((c) => c.length >= 135 && c.length <= 158);
  if (ideal) return ideal;
  const withinMax = candidates.find((c) => c.length <= 158);
  return withinMax ?? trimToMaxChars(candidates[candidates.length - 1]!, 158);
}

export async function generateMetadata({ params }: ModelPageProps): Promise<Metadata> {
  const { slug } = await params;
  const resolved = resolveModelFromSlugSegments(slug);

  if (!resolved) {
    return {
      title: 'Model Not Found',
      robots: { index: false, follow: false },
    };
  }

  const canonicalPath = getModelPageHref(resolved.model.id);
  const title = buildMetaTitle(resolved);
  const description = buildMetaDescription(resolved);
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
          alt: `${resolved.model.name} on Wireseal — Verified Free AI API Access`,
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

interface FaqItem {
  readonly question: string;
  readonly answer: string;
}

function buildModelFaqs(
  resolved: ResolvedCatalogModel,
  apiBaseUrl: string,
  neverStopChainIds: readonly string[],
): readonly FaqItem[] {
  const uniqueProviders = Array.from(new Set(resolved.model.routes.map((r) => r.provider)));
  const providerDetails = uniqueProviders.map((id) => PROVIDER_METADATA[id]).filter(Boolean);
  const providerNames = providerDetails.map((p) => p.name).join(', ');
  const hasZdr = resolved.model.routes.some((r) => r.privacyPolicy === 'zdr');

  if (resolved.kind === 'llm') {
    const { model } = resolved;
    const ctx = formatContextLength(model.contextLength);
    const maxOut = formatContextLength(model.maxOutputTokens);
    const directOAuth = getModelDirectOAuthStart(model);
    const hasZeroSignup = model.routes.some((r) =>
      ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider),
    );
    const accessSummary = directOAuth
      ? `1-click ${directOAuth.providerName} OAuth (zero credit card, $0.00 recurring)`
      : hasZeroSignup
        ? `1-click zero-signup remote cloud (${providerNames}) or your own zero-card BYOK key in /keys`
        : `your own zero-card free recurring BYOK API key (${providerNames}) encrypted in the Wireseal AES-256-GCM vault or passed statelessly via X-Provider-Key`;

    const limitsSummary = providerDetails
      .map((p) => `${p.name}: ${p.freeLimits}`)
      .join('; ');

    const peerSummary =
      neverStopChainIds.length > 1
        ? `Appending :never-stop (${model.id}:never-stop) or sending X-Wireseal-Never-Stop: true activates deterministic 4-model distinct-provider failover on HTTP 402/429 through ${neverStopChainIds.slice(1).join(', ')}.`
        : 'You can pass wireseal/never-stop for an 8-model cross-provider flagship cascade on HTTP 402/429.';

    return [
      {
        question: `How do I use ${model.name} (${model.id}) free without a credit card via Wireseal?`,
        answer: `Create a wsl_live_ key at /keys using ${accessSummary}. Then point any OpenAI SDK, Anthropic SDK, Claude Code, Cursor, or cURL client to ${apiBaseUrl}/v1 with model "${model.id}". As of Dec 2026, Wireseal enforces 100% Zero-Operator-AI-Spend and 0% BYOK markup (with advance notice before any policy change).`,
      },
      {
        question: `What are ${model.name}'s specifications, context window, and upstream provider limits?`,
        answer: `${model.name} (${model.releasedAt ?? '2026'}, ${model.license}) offers a ${ctx} context window (${model.contextLength.toLocaleString('en-US')} tokens), ${maxOut} max output, ~${model.typicalTokPerSec} tok/s throughput, ${formatModalitiesLabel(model)} support, and ${hasZdr ? 'Zero-Data-Retention (ZDR) routing available' : 'upstream free-tier retention policies'}. Configured zero-card routes: ${limitsSummary}.`,
      },
      {
        question: `How does Wireseal verify ${model.name} responses with Ed25519 receipts and Never-Stop failover?`,
        answer: `Every gateway response seals requested model, served model, upstream provider, token counts, and SHA-256 request/response digests under a canonical Ed25519 signature compacted every 15 minutes into an RFC 6962 C2SP tlog-tiles Merkle log verifiable offline via npx wireseal-verify. Bare requests enforce strict Zero-Silent-Fallback; ${peerSummary}`,
      },
    ];
  }

  const { model } = resolved;
  const modLabel = MODALITY_DISPLAY[model.modality].label;
  const accessSummary =
    model.accessMode === 'openrouter-free'
      ? '1-click OpenRouter Free OAuth 2.1 PKCE (zero credit card, $0.00 recurring)'
      : `your own zero-card free recurring BYOK API key on ${providerNames} stored with AES-256-GCM encryption in /keys or sent statelessly via X-Provider-Key`;

  const limitsSummary = providerDetails.map((p) => `${p.name}: ${p.freeLimits}`).join('; ');
  const matchingAlias = MEDIA_SEMANTIC_ALIASES.find(
    (a) =>
      a.modality === model.modality &&
      (a.targetModelId === model.id || a.fallbackModelIds.includes(model.id)),
  );
  const aliasNote = matchingAlias
    ? `For automatic cross-provider failover across ${modLabel}, you can also call semantic alias "${matchingAlias.id}".`
    : 'Multi-provider failover and fail-closed :zdr routing are enforced transparently at the edge.';

  return [
    {
      question: `How do I use ${model.name} (${model.id}) free without a credit card via Wireseal?`,
      answer: `Issue a free wsl_live_ key at /keys with ${accessSummary}, then send authenticated POST requests to ${apiBaseUrl}${model.endpoint} with model "${model.id}". As of Dec 2026, Wireseal charges $0 platform fees and 0% BYOK markup (with advance notice before any policy change).`,
    },
    {
      question: `What are ${model.name}'s specifications, capabilities, and free provider limits?`,
      answer: `${model.name} (${model.releasedAt}, ${model.license}) is a ${modLabel} model rated ${model.powerScore}/100 with spec "${model.specLabel}", latency/allowance "${model.speedLabel}", and ${hasZdr ? 'Zero-Data-Retention (ZDR) routing' : 'upstream free-tier retention terms'}. Configured zero-card routes: ${limitsSummary}.`,
    },
    {
      question: `How does Wireseal verify ${model.name} responses with Ed25519 receipts and failover?`,
      answer: `Every ${model.endpoint} call returns canonical X-Wireseal-* verification headers and an Ed25519 signed receipt binding the exact requested and served model slug plus SHA-256 digests, compacted into an RFC 6962 C2SP Merkle transparency log verifiable offline via npx wireseal-verify or at /verify. ${aliasNote}`,
    },
  ];
}

function buildModelJsonLd(
  resolved: ResolvedCatalogModel,
  appUrl: string,
  apiBaseUrl: string,
  canonicalPath: string,
  faqs: readonly FaqItem[],
  offerAvailability: OfferAvailabilitySchemaUrl,
): string {
  const pageUrl = `${appUrl}${canonicalPath}`;
  const endpoint = resolved.kind === 'llm' ? '/v1/chat/completions' : resolved.model.endpoint;
  const uniqueProviders = Array.from(new Set(resolved.model.routes.map((r) => r.provider)));
  const providerNames = uniqueProviders.map((id) => PROVIDER_METADATA[id]?.name ?? id);

  const capabilities: string[] =
    resolved.kind === 'llm'
      ? [
          `Context window: ${formatContextLength(resolved.model.contextLength)} (${resolved.model.contextLength.toLocaleString('en-US')} tokens)`,
          `Max output: ${formatContextLength(resolved.model.maxOutputTokens)} tokens`,
          `Throughput: ~${resolved.model.typicalTokPerSec} tok/s`,
          `Input modalities: ${resolved.model.inputModalities.join(', ')}`,
          resolved.model.supportsTools
            ? 'Function / tool calling with Anti-StealC firewall'
            : 'Text completion',
          `Zero-card upstream providers: ${providerNames.join(', ')}`,
          'Per-response Ed25519 cryptographic receipts & RFC 6962 C2SP Merkle log',
          'Deterministic :never-stop 4-model cross-provider failover',
        ]
      : [
          `Modality: ${MODALITY_DISPLAY[resolved.model.modality].label}`,
          `API Endpoint: POST ${apiBaseUrl}${resolved.model.endpoint}`,
          `Spec: ${resolved.model.specLabel} (${resolved.model.speedLabel})`,
          `Power Score: ${resolved.model.powerScore}/100`,
          `Zero-card upstream providers: ${providerNames.join(', ')}`,
          'Per-response Ed25519 cryptographic receipts & RFC 6962 C2SP Merkle log',
        ];

  const applicationSubCategory =
    resolved.kind === 'llm'
      ? CATEGORY_DISPLAY[resolved.model.category]
      : MODALITY_DISPLAY[resolved.model.modality].label;

  const { model } = resolved;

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
            name: 'Models',
            item: `${appUrl}/models`,
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: model.name,
            item: pageUrl,
          },
        ],
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${pageUrl}#software`,
        name: `${model.name} via Wireseal`,
        alternateName: model.id,
        identifier: model.id,
        applicationCategory: 'DeveloperApplication',
        applicationSubCategory,
        operatingSystem: 'Web, Linux, macOS, Windows',
        url: pageUrl,
        datePublished: model.releasedAt ?? '2026-01-01',
        license: model.license,
        isAccessibleForFree: true,
        description: model.description,
        featureList: capabilities,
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
        name: `${model.name} Free API (${model.id})`,
        description: `Authenticated free ${endpoint} endpoint for ${model.name} (${model.id}) across ${providerNames.join(', ')} with Ed25519 verification receipts and 0% BYOK markup.`,
        url: `${apiBaseUrl}${endpoint}`,
        documentation: `${appUrl}/openapi.json`,
        termsOfService: `${appUrl}/terms`,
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

function getRelatedLlmModels(current: WiresealModel): readonly WiresealModel[] {
  const currentBrand = getModelBrandKey(current.id);
  const picked: WiresealModel[] = [];
  const seen = new Set<string>([current.id]);

  const sameBrand = ALL_MODELS.filter(
    (m) => !seen.has(m.id) && getModelBrandKey(m.id) === currentBrand,
  ).sort((a, b) => a.popularityRank - b.popularityRank);

  for (const m of sameBrand.slice(0, 3)) {
    picked.push(m);
    seen.add(m.id);
  }

  const sameCategory = ALL_MODELS.filter(
    (m) => !seen.has(m.id) && m.category === current.category,
  ).sort((a, b) => {
    const flagDiff = Number(Boolean(b.isFlagship)) - Number(Boolean(a.isFlagship));
    return flagDiff !== 0 ? flagDiff : a.popularityRank - b.popularityRank;
  });

  for (const m of sameCategory) {
    if (picked.length >= 6) break;
    picked.push(m);
    seen.add(m.id);
  }

  if (picked.length < 6) {
    const fallbacks = ALL_MODELS.filter((m) => !seen.has(m.id)).sort(
      (a, b) => a.popularityRank - b.popularityRank,
    );
    for (const m of fallbacks) {
      if (picked.length >= 6) break;
      picked.push(m);
      seen.add(m.id);
    }
  }

  return picked;
}

function getRelatedMediaModels(current: WiresealMediaModel): readonly WiresealMediaModel[] {
  const currentBrand = getModelBrandKey(current.id);
  const picked: WiresealMediaModel[] = [];
  const seen = new Set<string>([current.id]);

  const sameModality = MEDIA_MODELS.filter(
    (m) => !seen.has(m.id) && m.modality === current.modality,
  ).sort((a, b) => a.popularityRank - b.popularityRank);

  for (const m of sameModality.slice(0, 4)) {
    picked.push(m);
    seen.add(m.id);
  }

  const sameBrandOrGroup = MEDIA_MODELS.filter(
    (m) =>
      !seen.has(m.id) &&
      (getModelBrandKey(m.id) === currentBrand || m.tabGroup === current.tabGroup),
  ).sort((a, b) => a.popularityRank - b.popularityRank);

  for (const m of sameBrandOrGroup) {
    if (picked.length >= 6) break;
    picked.push(m);
    seen.add(m.id);
  }

  if (picked.length < 6) {
    const fallbacks = MEDIA_MODELS.filter((m) => !seen.has(m.id)).sort(
      (a, b) => a.popularityRank - b.popularityRank,
    );
    for (const m of fallbacks) {
      if (picked.length >= 6) break;
      picked.push(m);
      seen.add(m.id);
    }
  }

  return picked;
}

function formatVerificationBadge(availability: LiveModelAvailability): {
  readonly label: string;
  readonly isLive: boolean;
} {
  if (!availability.liveAvailable) {
    return { label: 'Pruned / Offline', isLive: false };
  }
  switch (availability.verificationState) {
    case 'challenge-verified':
      return { label: 'Challenge Verified', isLive: true };
    case 'traffic-observed':
      return { label: 'Live Verified', isLive: true };
    case 'catalog-live':
      return { label: 'Catalog Live', isLive: true };
    default:
      return { label: 'Monitoring', isLive: availability.liveAvailable };
  }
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

async function readSafeKvLiveSnapshot(modelId: string): Promise<{
  readonly hasSnapshot: boolean;
  readonly offlineProviders: ReadonlySet<UpstreamProviderId>;
  readonly modelHealth: ModelHealthEntry | null;
}> {
  try {
    const cfEnv = await resolveWithTimeout(getCloudflareEnv(), 250, null);
    const kv = cfEnv?.GATEWAY_KV;
    if (!kv) {
      return { hasSnapshot: false, offlineProviders: new Set(), modelHealth: null };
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
    const offlineProviders = new Set<UpstreamProviderId>([
      ...(catalog?.offlineProviders ?? []),
      ...outages,
    ]);
    return {
      hasSnapshot: Boolean(catalog || outages.size > 0 || health),
      offlineProviders,
      modelHealth: health?.models?.[modelId] ?? null,
    };
  } catch {
    return { hasSnapshot: false, offlineProviders: new Set(), modelHealth: null };
  }
}

export default async function ModelDetailPage({ params }: ModelPageProps) {
  const { slug } = await params;
  const resolved = resolveModelFromSlugSegments(slug);

  if (!resolved) {
    notFound();
  }

  const canonicalPath = getModelPageHref(resolved.model.id);
  if (!isCanonicalSlugSegments(slug, resolved.model.id)) {
    permanentRedirect(canonicalPath);
  }

  const snapshot = await readSafeKvLiveSnapshot(resolved.model.id);

  const rawAppUrl = getPublicAppUrl().replace(/\/+$/, '');
  const rawApiBase = getPublicApiBaseUrl().replace(/\/+$/, '');
  const jsonLdAppUrl = rawAppUrl.includes('.workers.dev') ? PRODUCTION_APP_URL : rawAppUrl;
  const jsonLdApiUrl = rawApiBase.includes('.workers.dev') ? PRODUCTION_API_URL : rawApiBase;

  const { model } = resolved;
  const brandKey = getModelBrandKey(model.id);
  const brandMeta = BRAND_META[brandKey] ?? BRAND_META.openrouter;
  const liveAvailability =
    resolved.kind === 'llm'
      ? evaluateLlmModelAvailability(resolved.model, {
          offlineProviders: snapshot.offlineProviders,
          modelHealth: snapshot.modelHealth,
        })
      : evaluateMediaModelAvailability(resolved.model, {
          offlineProviders: snapshot.offlineProviders,
          modelHealth: snapshot.modelHealth,
        });
  const hasZdrRoute = model.routes.some((r) => r.privacyPolicy === 'zdr');
  const modelPrivacyInfo = formatPrivacyPolicyBadge(model.privacyPolicy);
  const uniqueProviderCount = new Set(model.routes.map((r) => r.provider)).size;
  const sortedRoutes = [...model.routes].sort((a, b) => a.priority - b.priority);

  const statusInfo = formatVerificationBadge(liveAvailability);

  const neverStopChainIds =
    resolved.kind === 'llm' ? getNeverStopChainForModel(model.id) : [];
  const neverStopPeers = neverStopChainIds
    .map((id) => getModelById(id))
    .filter((m): m is WiresealModel => Boolean(m));

  const llmSemanticAliases =
    resolved.kind === 'llm'
      ? SEMANTIC_ALIASES.filter((a) => a.targetModelId === model.id)
      : [];

  const mediaAlias =
    resolved.kind === 'media'
      ? MEDIA_SEMANTIC_ALIASES.find(
          (a) =>
            a.modality === resolved.model.modality &&
            (a.targetModelId === resolved.model.id ||
              a.fallbackModelIds.includes(resolved.model.id)),
        ) ?? null
      : null;

  const mediaAliasChainModels = mediaAlias
    ? [mediaAlias.targetModelId, ...mediaAlias.fallbackModelIds]
        .map((id) => getMediaModelById(id))
        .filter((m): m is WiresealMediaModel => Boolean(m))
    : [];

  const faqs = buildModelFaqs(resolved, jsonLdApiUrl, neverStopChainIds);
  const jsonLd = buildModelJsonLd(
    resolved,
    jsonLdAppUrl,
    jsonLdApiUrl,
    canonicalPath,
    faqs,
    liveAvailability.offerAvailability,
  );

  const relatedLlms = resolved.kind === 'llm' ? getRelatedLlmModels(resolved.model) : [];
  const relatedMedia = resolved.kind === 'media' ? getRelatedMediaModels(resolved.model) : [];

  const endpoint = resolved.kind === 'llm' ? '/v1/chat/completions' : resolved.model.endpoint;
  const encodedModelId = encodeURIComponent(model.id);

  const specs: ReadonlyArray<{
    readonly label: string;
    readonly value: string;
    readonly detail?: string;
    readonly accent?: 'verified' | 'muted';
    readonly mono?: boolean;
  }> =
    resolved.kind === 'llm'
      ? [
          {
            label: 'Context Window',
            value: formatContextLength(resolved.model.contextLength),
            detail: `${resolved.model.contextLength.toLocaleString('en-US')} tokens`,
          },
          {
            label: 'Max Output',
            value: formatContextLength(resolved.model.maxOutputTokens),
            detail: `${resolved.model.maxOutputTokens.toLocaleString('en-US')} tokens`,
          },
          {
            label: 'Throughput',
            value: `~${resolved.model.typicalTokPerSec} tok/s`,
            detail: `Reasoning ${resolved.model.scores.reasoning} · Code ${resolved.model.scores.coding}`,
          },
          {
            label: 'Verification & Receipt',
            value: liveAvailability.liveAvailable ? 'Ed25519 Sealed' : 'Offline / Pruned',
            detail: `${statusInfo.label} · C2SP Merkle`,
            accent: statusInfo.isLive ? 'verified' : 'muted',
          },
          {
            label: 'Input Modalities',
            value: formatModalitiesLabel(resolved.model),
            detail: resolved.model.supportsVision ? 'Vision enabled' : 'Text & code',
          },
          {
            label: 'Tool Calling',
            value: resolved.model.supportsTools ? 'Supported' : 'Text Only',
            detail: resolved.model.supportsTools ? 'Anti-StealC firewall active' : 'No tool schema',
          },
          {
            label: 'Zero-Card Providers',
            value: `${uniqueProviderCount} ${uniqueProviderCount === 1 ? 'Provider' : 'Providers'}`,
            detail: `Reset: ${resolved.model.resetSchedule}`,
          },
          {
            label: 'Privacy Posture',
            value:
              resolved.model.privacyPolicy === 'zdr'
                ? 'Zero Data Retention'
                : hasZdrRoute
                  ? 'ZDR Route Available'
                  : modelPrivacyInfo.label,
            detail: hasZdrRoute ? 'Supports fail-closed :zdr' : modelPrivacyInfo.detail,
            accent: hasZdrRoute ? 'verified' : 'muted',
          },
        ]
      : [
          {
            label: 'Modality',
            value: MODALITY_DISPLAY[resolved.model.modality].label.split(' (')[0] ?? resolved.model.modality,
            detail: resolved.model.bestFor,
          },
          {
            label: 'API Endpoint',
            value: resolved.model.endpoint,
            detail: 'Authenticated POST · Ed25519',
            mono: true,
          },
          {
            label: 'Specification',
            value: resolved.model.specLabel,
            detail: resolved.model.defaultVoice
              ? `Default voice: ${resolved.model.defaultVoice}`
              : resolved.model.tabGroup,
          },
          {
            label: 'Speed / Allowance',
            value: resolved.model.speedLabel,
            detail: `Reset: ${resolved.model.resetSchedule}`,
          },
          {
            label: 'Power Score',
            value: `${resolved.model.powerScore}/100`,
            detail: `Rank #${resolved.model.popularityRank} in catalog`,
          },
          {
            label: 'Zero-Card Providers',
            value: `${uniqueProviderCount} ${uniqueProviderCount === 1 ? 'Provider' : 'Providers'}`,
            detail: sortedRoutes.map((r) => formatProviderShort(r.provider)).join(' · '),
          },
          {
            label: 'Privacy Posture',
            value:
              resolved.model.privacyPolicy === 'zdr'
                ? 'Zero Data Retention'
                : hasZdrRoute
                  ? 'ZDR Route Available'
                  : modelPrivacyInfo.label,
            detail: hasZdrRoute ? 'Supports fail-closed :zdr' : modelPrivacyInfo.detail,
            accent: hasZdrRoute ? 'verified' : 'muted',
          },
          {
            label: 'Release & License',
            value: resolved.model.releasedAt,
            detail: resolved.model.license,
          },
        ];

  return (
    <div className="mx-auto w-full max-w-[1360px] space-y-10 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd }}
      />

      {/* Breadcrumb Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4 text-xs">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          <Link
            href="/models"
            className="transition-colors duration-150 hover:text-foreground"
          >
            Models
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="text-secondary-foreground">{brandMeta.name}</span>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            {model.name}
          </span>
        </nav>

        <Link
          href="/models"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors duration-150 hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          <span>All {ALL_MODELS.length + MEDIA_MODELS.length} Models</span>
        </Link>
      </div>

      {/* Hero Header */}
      <header className="space-y-6">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-foreground">
                <BrandIcon brandKey={brandKey} size={18} />
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">{brandMeta.name}</span>
                <span className="text-border-strong">·</span>
                <span className="text-muted-foreground">
                  {resolved.kind === 'llm'
                    ? CATEGORY_DISPLAY[resolved.model.category]
                    : MODALITY_DISPLAY[resolved.model.modality].label}
                </span>
                {model.isFlagship && (
                  <span className="rounded border border-border-strong bg-surface px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-foreground">
                    Flagship
                  </span>
                )}
                {model.isSubagent && (
                  <span className="rounded border border-border bg-surface px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-secondary-foreground">
                    Subagent
                  </span>
                )}
                {hasZdrRoute ? (
                  <span className="inline-flex items-center gap-1 rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 text-[10px] font-medium text-verified">
                    <ShieldCheck className="size-3" aria-hidden="true" />
                    <span>ZDR</span>
                  </span>
                ) : model.privacyPolicy === 'upstream-logs-no-train' ? (
                  <span className="rounded border border-border bg-surface px-1.5 py-0.5 text-[10px] font-medium text-secondary-foreground">
                    Logs · No Train
                  </span>
                ) : (
                  <span className="rounded border border-degraded-border bg-degraded-bg px-1.5 py-0.5 text-[10px] font-medium text-degraded">
                    Non-ZDR / Trains
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                {model.name}
              </h1>

              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs">
                <code dir="ltr" className="font-mono text-foreground">
                  {model.id}
                </code>
                <CopyButton value={model.id} label="Copy" copiedLabel="Copied" />
                {snapshot.hasSnapshot && (
                  <>
                    <span className="text-border-strong">·</span>
                    <span
                      className={
                        statusInfo.isLive
                          ? 'inline-flex items-center gap-1.5 font-medium text-verified'
                          : 'inline-flex items-center gap-1.5 font-medium text-failed'
                      }
                    >
                      <span
                        aria-hidden="true"
                        className={
                          statusInfo.isLive
                            ? 'size-1.5 rounded-full bg-verified'
                            : 'size-1.5 rounded-full bg-failed'
                        }
                      />
                      {statusInfo.label}
                    </span>
                  </>
                )}
                <span className="text-border-strong">·</span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {model.releasedAt ?? '2026'}
                </span>
                <span className="text-border-strong">·</span>
                <span className="text-[11px] text-muted-foreground">{model.license}</span>
              </div>

              <p className="max-w-[66ch] text-xs leading-relaxed text-secondary-foreground sm:text-sm">
                {model.description}
              </p>

              {llmSemanticAliases.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                  <span>Aliases:</span>
                  {llmSemanticAliases.map((a, idx) => (
                    <span key={a.id}>
                      {idx > 0 ? ', ' : ''}
                      <code dir="ltr" className="font-mono text-foreground">
                        {a.id}
                      </code>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Primary CTAs — clean single-line alignment (zero button text wrapping) */}
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href={`/keys?model=${encodedModelId}`}
              className="cta-glint instrument-press inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-95"
            >
              <KeyRound className="size-3.5" aria-hidden="true" />
              <span>Get Free Key</span>
            </Link>
            <Link
              href={`/connect?model=${encodedModelId}`}
              className="instrument-press inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-transparent px-3.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface"
            >
              <Terminal className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Connect</span>
            </Link>
            <Link
              href="/verify"
              className="instrument-press inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-transparent px-3.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface"
            >
              <CheckCircle2 className="size-3.5 text-verified" aria-hidden="true" />
              <span>Verify</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Live Availability Panel (Client-fetched with UTC timestamp, Retry & error fallback) */}
      <ModelLiveAvailability
        modelId={model.id}
        kind={resolved.kind}
        initialAvailability={snapshot.hasSnapshot ? liveAvailability : null}
      />

      {/* Key Specs Strip — Hairline Architectural Ledger (Zero Gray Cards) */}
      <section aria-label="Model specifications">
        <dl className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-4">
          {specs.map((spec) => (
            <div key={spec.label} className="bg-background px-4 py-4">
              <dt className="text-[11px] font-medium text-muted-foreground">{spec.label}</dt>
              <dd
                dir={spec.mono ? 'ltr' : undefined}
                className={
                  spec.mono
                    ? 'mt-1.5 truncate font-mono text-sm font-semibold text-foreground tabular-nums'
                    : spec.accent === 'verified'
                      ? 'mt-1.5 text-sm font-semibold text-verified tabular-nums'
                      : 'mt-1.5 text-sm font-semibold text-foreground tabular-nums'
                }
              >
                {spec.value}
                {spec.detail && (
                  <span className="mt-0.5 block line-clamp-2 font-sans text-[11px] font-normal leading-snug text-muted-foreground">
                    {spec.detail}
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Interactive Ready-to-Use API Snippets */}
      <ModelDetailSnippets
        kind={resolved.kind}
        modelId={model.id}
        endpoint={endpoint}
        defaultVoice={resolved.kind === 'media' ? resolved.model.defaultVoice : undefined}
        hasZdrRoute={hasZdrRoute}
        neverStopPeers={neverStopChainIds.slice(1)}
        initialApiBaseUrl={rawApiBase}
      />

      {/* Zero-Card Upstream Routes & Failover Pool Table */}
      <section aria-labelledby="routes-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="routes-heading" className="text-sm font-semibold text-foreground">
              Zero-Card Upstream Routes &amp; Failover Pool
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Every route executes strictly on your own free-tier OAuth PKCE or BYOK credential
              (100% Zero-Operator-AI-Spend, hard-stop free tiers).
            </p>
          </div>
          <span className="font-mono text-[11px] text-muted-foreground">
            {sortedRoutes.length} configured {sortedRoutes.length === 1 ? 'route' : 'routes'}
          </span>
        </div>

        <div
          className="overflow-x-auto border-y border-border"
          tabIndex={0}
          role="region"
          aria-label="Zero-card upstream routes table"
        >
          <table className="w-full min-w-[760px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-3 text-start font-medium">Priority</th>
                <th className="px-3 py-2.5 text-start font-medium">Provider</th>
                <th className="px-3 py-2.5 text-start font-medium">Upstream Model ID</th>
                <th className="px-3 py-2.5 text-start font-medium">Access / KYC</th>
                <th className="px-3 py-2.5 text-start font-medium">Privacy</th>
                <th className="px-3 py-2.5 text-start font-medium">Reset Schedule</th>
                <th className="py-2.5 ps-3 text-start font-medium">Free Limits</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {sortedRoutes.map((route, idx) => {
                const meta = PROVIDER_METADATA[route.provider];
                return (
                  <tr
                    key={`${route.provider}:${route.upstreamModelId}:${idx}`}
                    className="transition-colors duration-150 hover:bg-surface"
                  >
                    <td className="whitespace-nowrap py-3 pe-3 font-mono text-[11px] text-muted-foreground tabular-nums">
                      #{route.priority}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-foreground">
                          {meta?.name ?? route.provider}
                        </span>
                        {meta?.signupUrl && (
                          <a
                            href={meta.signupUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Get free key from ${meta.name}`}
                            className="text-muted-foreground transition-colors hover:text-foreground"
                          >
                            <ExternalLink className="size-3" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                      <span className="text-[10px] text-muted-foreground">
                        {meta?.badgeLabel ?? 'Free BYOK'}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <code
                        dir="ltr"
                        className="rounded border border-border bg-inset px-1.5 py-0.5 font-mono text-[11px] text-secondary-foreground"
                      >
                        {route.upstreamModelId}
                      </code>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      {route.zeroKyc ? (
                        <span className="text-verified">Zero KYC</span>
                      ) : (
                        <span className="text-secondary-foreground">Account / SMS</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      {route.privacyPolicy === 'zdr' ? (
                        <span className="inline-flex items-center gap-1 rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-verified">
                          ZDR
                        </span>
                      ) : route.privacyPolicy === 'upstream-logs-no-train' ? (
                        <span className="inline-flex items-center gap-1 rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground">
                          Logs · No Train
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded border border-degraded-border bg-degraded-bg px-1.5 py-0.5 font-mono text-[10px] text-degraded">
                          Non-ZDR / Trains
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-secondary-foreground">
                      {meta?.resetSchedule ?? model.resetSchedule}
                    </td>
                    <td className="max-w-[260px] py-3 ps-3 text-[11px] leading-snug text-muted-foreground">
                      {meta?.freeLimits ?? 'Zero-card free developer tier'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Deterministic Never-Stop Peer Chain (LLMs) OR Semantic Alias Failover Cascade (Media/Decision) */}
      {resolved.kind === 'llm' && neverStopPeers.length > 1 && (
        <section aria-labelledby="never-stop-heading" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2
                id="never-stop-heading"
                className="flex items-center gap-2 text-sm font-semibold text-foreground"
              >
                <Zap className="size-3.5 text-verified" aria-hidden="true" />
                <span>Deterministic Never-Stop Peer Chain</span>
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Pass{' '}
                <code dir="ltr" className="font-mono text-foreground">
                  {model.id}:never-stop
                </code>{' '}
                or header{' '}
                <code dir="ltr" className="font-mono text-foreground">
                  X-Wireseal-Never-Stop: true
                </code>{' '}
                to fail over across distinct upstream providers on HTTP 402/429 without silent swaps.
              </p>
            </div>
            <CopyButton
              value={`${model.id}:never-stop`}
              label="Copy :never-stop"
              copiedLabel="Copied"
            />
          </div>

          <ol className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
            {neverStopPeers.map((peer, idx) => {
              const peerBrand = getModelBrandKey(peer.id);
              const peerPrimary = peer.routes[0]?.provider;
              const isCurrent = peer.id === model.id;
              return (
                <li key={peer.id} className="bg-background">
                  <Link
                    href={getModelPageHref(peer.id)}
                    prefetch={false}
                    className="group flex h-full flex-col justify-between gap-3 p-4 transition-colors duration-150 hover:bg-surface"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span
                        className={
                          isCurrent
                            ? 'font-mono font-semibold text-verified'
                            : 'font-mono text-muted-foreground'
                        }
                      >
                        0{idx + 1} · {idx === 0 ? 'Primary' : `Failover #${idx}`}
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {peerPrimary ? formatProviderShort(peerPrimary) : 'Pool'}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <BrandIcon
                          brandKey={peerBrand}
                          size={14}
                          className="text-muted-foreground group-hover:text-foreground"
                        />
                        <span className="truncate text-xs font-semibold text-foreground group-hover:text-verified">
                          {peer.name}
                        </span>
                      </div>
                      <p dir="ltr" className="truncate font-mono text-[10px] text-muted-foreground">
                        {peer.id}
                      </p>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                      <span>{formatContextLength(peer.contextLength)} ctx</span>
                      <span>~{peer.typicalTokPerSec} tok/s</span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {resolved.kind === 'media' && mediaAlias && mediaAliasChainModels.length > 1 && (
        <section aria-labelledby="media-alias-heading" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2
                id="media-alias-heading"
                className="flex items-center gap-2 text-sm font-semibold text-foreground"
              >
                <GitBranch className="size-3.5 text-verified" aria-hidden="true" />
                <span>Semantic Alias Failover Cascade ({mediaAlias.id})</span>
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {mediaAlias.description} Pass{' '}
                <code dir="ltr" className="font-mono text-foreground">
                  {mediaAlias.id}
                </code>{' '}
                to{' '}
                <code dir="ltr" className="font-mono text-foreground">
                  POST {mediaAlias.endpoint}
                </code>{' '}
                for automatic zero-card failover.
              </p>
            </div>
            <CopyButton value={mediaAlias.id} label="Copy Alias" copiedLabel="Copied" />
          </div>

          <ol className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
            {mediaAliasChainModels.slice(0, 6).map((peer, idx) => {
              const peerBrand = getModelBrandKey(peer.id);
              const peerPrimary = peer.routes[0]?.provider;
              const isCurrent = peer.id === model.id;
              return (
                <li key={peer.id} className="bg-background">
                  <Link
                    href={getModelPageHref(peer.id)}
                    prefetch={false}
                    className="group flex h-full flex-col justify-between gap-2.5 p-4 transition-colors duration-150 hover:bg-surface"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span
                        className={
                          isCurrent
                            ? 'font-mono font-semibold text-verified'
                            : 'font-mono text-muted-foreground'
                        }
                      >
                        0{idx + 1} · {isCurrent ? 'Current Model' : idx === 0 ? 'Alias Primary' : 'Fallback'}
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {peerPrimary ? formatProviderShort(peerPrimary) : 'Pool'}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <BrandIcon
                          brandKey={peerBrand}
                          size={14}
                          className="text-muted-foreground group-hover:text-foreground"
                        />
                        <span className="truncate text-xs font-semibold text-foreground group-hover:text-verified">
                          {peer.name}
                        </span>
                      </div>
                      <p dir="ltr" className="truncate font-mono text-[10px] text-muted-foreground">
                        {peer.id}
                      </p>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                      <span>{peer.specLabel}</span>
                      <span>{peer.speedLabel}</span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {/* Collapsible FAQ (matches embedded FAQPage JSON-LD 1-to-1, zero visual text wall) */}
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

      {/* Related Models Internal Link Graph */}
      <section aria-labelledby="related-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="related-heading" className="text-sm font-semibold text-foreground">
              Related Verified Free Models
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Explore comparable models from {brandMeta.name} and the same{' '}
              {resolved.kind === 'llm' ? resolved.model.category : resolved.model.modality} tier.
            </p>
          </div>
          <Link
            href="/models"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>Browse full directory</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {resolved.kind === 'llm'
            ? relatedLlms.map((rel) => {
                const relBrand = getModelBrandKey(rel.id);
                const relZdr = rel.routes.some((r) => r.privacyPolicy === 'zdr');
                return (
                  <Link
                    key={rel.id}
                    href={getModelPageHref(rel.id)}
                    prefetch={false}
                    className="group flex flex-col justify-between gap-3 bg-background p-4 transition-colors duration-150 hover:bg-surface"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <BrandIcon
                            brandKey={relBrand}
                            size={15}
                            className="text-muted-foreground group-hover:text-foreground"
                          />
                          <span className="truncate text-xs font-semibold text-foreground group-hover:text-verified">
                            {rel.name}
                          </span>
                        </div>
                        {relZdr && (
                          <span className="shrink-0 font-mono text-[10px] text-verified">ZDR</span>
                        )}
                      </div>
                      <p dir="ltr" className="truncate font-mono text-[10px] text-muted-foreground">
                        {rel.id}
                      </p>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                      <span>{rel.bestFor}</span>
                      <span>
                        {formatContextLength(rel.contextLength)} · ~{rel.typicalTokPerSec} tok/s
                      </span>
                    </div>
                  </Link>
                );
              })
            : relatedMedia.map((rel) => {
                const relBrand = getModelBrandKey(rel.id);
                const relZdr = rel.routes.some((r) => r.privacyPolicy === 'zdr');
                return (
                  <Link
                    key={rel.id}
                    href={getModelPageHref(rel.id)}
                    prefetch={false}
                    className="group flex flex-col justify-between gap-3 bg-background p-4 transition-colors duration-150 hover:bg-surface"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <BrandIcon
                            brandKey={relBrand}
                            size={15}
                            className="text-muted-foreground group-hover:text-foreground"
                          />
                          <span className="truncate text-xs font-semibold text-foreground group-hover:text-verified">
                            {rel.name}
                          </span>
                        </div>
                        {relZdr && (
                          <span className="shrink-0 font-mono text-[10px] text-verified">ZDR</span>
                        )}
                      </div>
                      <p dir="ltr" className="truncate font-mono text-[10px] text-muted-foreground">
                        {rel.id}
                      </p>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                      <span>{rel.specLabel}</span>
                      <span>
                        {rel.speedLabel} · {rel.powerScore}/100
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
