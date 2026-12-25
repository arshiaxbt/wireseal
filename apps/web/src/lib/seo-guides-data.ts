// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import {
  ALL_MODELS,
  getModelById,
  MAX_CREDENTIALS_PER_USER,
  PROVIDER_LIST,
  PROVIDER_METADATA,
  type ProviderMetadata,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared/models';
import {
  DECISION_MODELS,
  MEDIA_MODELS,
  type WiresealMediaModel,
} from '@wireseal/shared/media-models';

export const SEO_APP_URL = 'https://wireseal.dev';
export const SEO_API_URL = 'https://api.wireseal.dev';
export const SEO_UPDATED_ISO = '2026-12-25';
export const SEO_PUBLISHED_ISO = '2026-12-21';
export const SEO_UPDATED_LABEL = 'December 25, 2026';

export interface SeoFaqItem {
  readonly question: string;
  readonly answer: string;
}

export interface ComparisonRow {
  readonly feature: string;
  readonly wireseal: string;
  readonly competitor: string;
  readonly note?: string;
}

export interface ComparisonStat {
  readonly label: string;
  readonly wiresealValue: string;
  readonly competitorValue: string;
}

export interface ComparePageData {
  readonly slug:
    | 'openrouter-vs-wireseal'
    | 'litellm-vs-wireseal'
    | 'requesty-vs-wireseal'
    | 'portkey-vs-wireseal';
  readonly competitor: string;
  readonly competitorCategory: string;
  readonly title: string;
  readonly metaDescription: string;
  readonly headline: string;
  readonly targetKeywords: readonly string[];
  readonly verdictSummary: string;
  readonly tldrStats: readonly ComparisonStat[];
  readonly masterSummary: {
    readonly pricingModel: string;
    readonly byokFee: string;
    readonly freeTierCeiling: string;
    readonly cryptoReceipts: string;
    readonly privacyModifiers: string;
    readonly bestFor: string;
  };
  readonly comparisonRows: readonly ComparisonRow[];
  readonly whenChooseWireseal: readonly string[];
  readonly whenChooseCompetitor: readonly string[];
  readonly migrationTitle: string;
  readonly migrationNote: string;
  readonly migrationBeforeLabel: string;
  readonly migrationBeforeCode: string;
  readonly migrationAfterLabel: string;
  readonly migrationAfterCode: string;
  readonly faqs: readonly SeoFaqItem[];
}

export interface GuideStep {
  readonly stepNumber: number;
  readonly title: string;
  readonly description: string;
  readonly codeTitle?: string;
  readonly code?: string;
  readonly codeBlocks?: ReadonlyArray<{
    readonly title: string;
    readonly code: string;
  }>;
}

export interface GuideSafetyTip {
  readonly modifier: string;
  readonly title: string;
  readonly detail: string;
}

export interface GuidePageData {
  readonly slug:
    | 'free-claude-code-api'
    | 'free-cursor-api'
    | 'free-cline-opencode-api'
    | 'zero-data-retention-free-llm-api';
  readonly shortTitle: string;
  readonly categoryBadge: string;
  readonly title: string;
  readonly metaDescription: string;
  readonly headline: string;
  readonly targetKeywords: readonly string[];
  readonly tldr: string;
  readonly quickSpecs: ReadonlyArray<{
    readonly label: string;
    readonly value: string;
    readonly detail: string;
    readonly mono?: boolean;
  }>;
  readonly steps: readonly GuideStep[];
  readonly recommendedModelIds: readonly string[];
  readonly showZdrProvidersTable?: boolean;
  readonly safetyTips: readonly GuideSafetyTip[];
  readonly faqs: readonly SeoFaqItem[];
}

export interface LiveCatalogStats {
  readonly providerCount: number;
  readonly llmCount: number;
  readonly mediaCount: number;
  readonly decisionCount: number;
  readonly totalModels: number;
  readonly oauthProviders: readonly ProviderMetadata[];
  readonly zdrProviders: readonly ProviderMetadata[];
  readonly zeroSignupProviders: readonly ProviderMetadata[];
  readonly maxCredentialsPerUser: number;
}

export function getLiveCatalogStats(): LiveCatalogStats {
  const oauthProviders = PROVIDER_LIST.filter((p) => p.oauthSupported);
  const zdrProviders = PROVIDER_LIST.filter((p) => p.privacyPolicy === 'zdr');
  const zeroSignupProviders = PROVIDER_LIST.filter(
    (p) => p.id === 'aihorde' || p.id === 'blockrun',
  );

  return {
    providerCount: PROVIDER_LIST.length,
    llmCount: ALL_MODELS.length,
    mediaCount: MEDIA_MODELS.length,
    decisionCount: DECISION_MODELS.length,
    totalModels: ALL_MODELS.length + MEDIA_MODELS.length,
    oauthProviders,
    zdrProviders,
    zeroSignupProviders,
    maxCredentialsPerUser: MAX_CREDENTIALS_PER_USER,
  };
}

export function getTopFlagshipModels(limit = 12): readonly WiresealModel[] {
  return [...ALL_MODELS]
    .sort((a, b) => {
      const flagDiff = Number(Boolean(b.isFlagship)) - Number(Boolean(a.isFlagship));
      return flagDiff !== 0 ? flagDiff : a.popularityRank - b.popularityRank;
    })
    .slice(0, limit);
}

export function getProviderModelCounts(): Readonly<
  Record<UpstreamProviderId, { readonly llms: number; readonly media: number; readonly total: number }>
> {
  const counts: Record<string, { llms: number; media: number; total: number }> = {};

  for (const p of PROVIDER_LIST) {
    counts[p.id] = { llms: 0, media: 0, total: 0 };
  }

  for (const model of ALL_MODELS) {
    const seen = new Set<UpstreamProviderId>();
    for (const route of model.routes) {
      if (!seen.has(route.provider)) {
        seen.add(route.provider);
        const bucket = counts[route.provider];
        if (bucket) {
          bucket.llms += 1;
          bucket.total += 1;
        }
      }
    }
  }

  for (const model of MEDIA_MODELS) {
    const seen = new Set<UpstreamProviderId>();
    for (const route of model.routes) {
      if (!seen.has(route.provider)) {
        seen.add(route.provider);
        const bucket = counts[route.provider];
        if (bucket) {
          bucket.media += 1;
          bucket.total += 1;
        }
      }
    }
  }

  return counts as Record<
    UpstreamProviderId,
    { readonly llms: number; readonly media: number; readonly total: number }
  >;
}

export function getProviderAccessLabel(provider: ProviderMetadata): string {
  if (provider.oauthSupported) {
    return '1-Click OAuth';
  }
  if (provider.id === 'aihorde' || provider.id === 'blockrun') {
    return 'Zero-Signup Cloud';
  }
  return 'Free BYOK (No Card)';
}

export function resolveModelsByIds(ids: readonly string[]): readonly WiresealModel[] {
  const resolved: WiresealModel[] = [];
  for (const id of ids) {
    const model = getModelById(id);
    if (model) {
      resolved.push(model);
    }
  }
  return resolved;
}

export function getZdrProviderModels(providerId: UpstreamProviderId): {
  readonly llms: readonly WiresealModel[];
  readonly media: readonly WiresealMediaModel[];
} {
  const llms = ALL_MODELS.filter((m) =>
    m.routes.some((r) => r.provider === providerId && r.privacyPolicy === 'zdr'),
  );
  const media = MEDIA_MODELS.filter((m) =>
    m.routes.some((r) => r.provider === providerId && r.privacyPolicy === 'zdr'),
  );
  return { llms, media };
}

export function serializeJsonLd(graph: Record<string, unknown>): string {
  return JSON.stringify(graph).replace(/</g, '\\u003c');
}

export function buildSeoMetadata(options: {
  readonly title: string;
  readonly description: string;
  readonly canonicalPath: string;
  readonly ogImageAlt: string;
  readonly keywords?: readonly string[];
}): Metadata {
  const fullTitle = `${options.title} · Wireseal`;
  return {
    title: options.title,
    description: options.description,
    keywords: options.keywords ? [...options.keywords] : undefined,
    alternates: {
      canonical: options.canonicalPath,
    },
    openGraph: {
      type: 'article',
      url: options.canonicalPath,
      siteName: 'Wireseal',
      title: fullTitle,
      description: options.description,
      publishedTime: `${SEO_PUBLISHED_ISO}T00:00:00Z`,
      modifiedTime: `${SEO_UPDATED_ISO}T00:00:00Z`,
      images: [
        {
          url: OG_IMAGE_URL,
          width: 1200,
          height: 630,
          alt: options.ogImageAlt,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      site: '@Wireseal',
      creator: '@Wireseal',
      title: fullTitle,
      description: options.description,
      images: [OG_IMAGE_URL],
    },
  };
}

export function buildArticleGraphJsonLd(options: {
  readonly canonicalPath: string;
  readonly breadcrumbs: ReadonlyArray<{ readonly name: string; readonly path: string }>;
  readonly headline: string;
  readonly description: string;
  readonly faqs: readonly SeoFaqItem[];
}): string {
  const pageUrl = `${SEO_APP_URL}${options.canonicalPath}`;
  return serializeJsonLd({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        '@id': `${pageUrl}#breadcrumb`,
        itemListElement: options.breadcrumbs.map((crumb, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: crumb.name,
          item: `${SEO_APP_URL}${crumb.path}`,
        })),
      },
      {
        '@type': 'TechArticle',
        '@id': `${pageUrl}#article`,
        headline: options.headline,
        description: options.description,
        url: pageUrl,
        image: `${SEO_APP_URL}${OG_IMAGE_URL}`,
        datePublished: SEO_PUBLISHED_ISO,
        dateModified: SEO_UPDATED_ISO,
        inLanguage: 'en-US',
        author: {
          '@id': `${SEO_APP_URL}/#organization`,
        },
        publisher: {
          '@id': `${SEO_APP_URL}/#organization`,
        },
        mainEntityOfPage: {
          '@type': 'WebPage',
          '@id': pageUrl,
        },
      },
      {
        '@type': 'FAQPage',
        '@id': `${pageUrl}#faq`,
        mainEntity: options.faqs.map((faq) => ({
          '@type': 'Question',
          name: faq.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: faq.answer,
          },
        })),
      },
    ],
  });
}

const LIVE_STATS = getLiveCatalogStats();
const OPENROUTER_META = PROVIDER_METADATA.openrouter;
const REQUESTY_META = PROVIDER_METADATA.requesty;

export const COMPARE_PAGES: readonly ComparePageData[] = [
  {
    slug: 'openrouter-vs-wireseal',
    competitor: 'OpenRouter',
    competitorCategory: 'Hosted Paid & Free AI Model Marketplace',
    title: 'Wireseal vs OpenRouter — 0% BYOK Fee',
    metaDescription:
      'Wireseal vs OpenRouter: 0% vs 5% BYOK fee above 1M req/mo (Dec 2026), stacking zero-card free providers, Ed25519 Merkle receipts & :redact.',
    headline: 'Wireseal vs OpenRouter',
    targetKeywords: [
      'OpenRouter alternative',
      'OpenRouter 5% BYOK fee',
      'OpenRouter 50 RPD free limit',
      'free OpenRouter alternative',
    ],
    verdictSummary: `Wireseal is an open-source, $0.00 recurring AI gateway (As of Dec 2026, $0.00 with 0% BYOK markup; advance notice provided before any fee policy change) stacking ${LIVE_STATS.providerCount} truly free zero-card providers (${LIVE_STATS.totalModels} verified models), including OpenRouter Free via 1-Click OAuth PKCE. OpenRouter caps $0-balance free usage at 50 RPD and charges a 5% BYOK fee above 1M req/mo as of Dec 2026 (plus $4 per 1,000 search results for :online), whereas Wireseal adds cross-provider :never-stop failover, Ed25519 receipts compacted every 15 min into an RFC 6962 C2SP Merkle log, fail-closed :zdr (HTTP 422), and RAM-only :redact secret scrubbing. Choose OpenRouter if you want prepaid credit billing for hundreds of paid proprietary models under one invoice; choose Wireseal to stack $0.00 recurring pools at 0% markup with cryptographic authenticity.`,
    tldrStats: [
      {
        label: 'BYOK Markup Fee',
        wiresealValue: '0% (Dec 2026 policy)',
        competitorValue: '5% BYOK fee above 1M req/mo (Dec 2026)',
      },
      {
        label: '$0.00 Free Daily Pool',
        wiresealValue: `${LIVE_STATS.providerCount} stacked zero-card pools`,
        competitorValue: '50 RPD ($0 spend) · 1,000 RPD (≥$10)',
      },
      {
        label: 'Cryptographic Verification',
        wiresealValue: 'Ed25519 + 15 min C2SP Merkle',
        competitorValue: 'Standard JSON logs (no receipts)',
      },
      {
        label: 'Privacy & Redaction',
        wiresealValue: 'Fail-closed :zdr (422) + :redact',
        competitorValue: 'ZDR toggle / provider routing',
      },
    ],
    masterSummary: {
      pricingModel: 'Prepaid credits + 50 RPD free tier',
      byokFee: '5% BYOK fee above 1M req/mo (Dec 2026)',
      freeTierCeiling: '50 RPD ($0) / 1,000 RPD (≥$10)',
      cryptoReceipts: 'No',
      privacyModifiers: 'ZDR toggle & :online ($4 / 1,000 search results)',
      bestFor: 'Prepaid paid-model marketplace across 300+ commercial models',
    },
    comparisonRows: [
      {
        feature: 'Platform & BYOK Markup',
        wireseal: 'As of Dec 2026, $0.00 with 0% BYOK markup; advance notice provided before any fee policy change',
        competitor: 'Credit purchase fee + 5% BYOK fee above 1M req/mo as of Dec 2026',
        note: 'Wireseal enforces 100% Zero-Operator-AI-Spend — you never deposit funds.',
      },
      {
        feature: 'Truly $0.00 Free Tier Capacity',
        wireseal: `${LIVE_STATS.providerCount} zero-card recurring providers stacked behind one key (${LIVE_STATS.totalModels} models)`,
        competitor: OPENROUTER_META.freeLimits,
        note: 'Wireseal connects OpenRouter Free via 1-Click OAuth and fails over across your connected pools via wireseal/never-stop (8-model flagship cascade), :never-stop (4-model peer chain, max 8 attempts), or saved 8-step wireseal/combo/<slug> presets.',
      },
      {
        feature: 'Paid Proprietary Model Catalog',
        wireseal: 'Focused strictly on verified $0.00 recurring models (no paid-credit billing)',
        competitor: '300+ commercial & paid frontier models via unified prepaid credits',
        note: 'OpenRouter wins if you want a single prepaid wallet for paid Anthropic/OpenAI tiers.',
      },
      {
        feature: 'Silent Model-Swap Protection',
        wireseal: 'Strict Zero-Silent-Fallback + Ed25519 receipts + 15 min C2SP Merkle log',
        competitor: 'Upstream routing metadata in API response; no cryptographic proof log',
        note: 'Verify any Wireseal response offline with npx wireseal-verify.',
      },
      {
        feature: 'Zero Data Retention (ZDR)',
        wireseal: `Fail-closed :zdr returns HTTP 422 if zero ZDR routes exist (${LIVE_STATS.zdrProviders.length} ZDR providers; verify Groq Data Controls at https://console.groq.com/settings/data-controls)`,
        competitor: 'Account-level & per-request ZDR provider filter across eligible endpoints',
      },
      {
        feature: 'Inline Secret Redaction & Compaction',
        wireseal: 'Built-in :redact (RAM-only reversible shield), :compact, :cache ($0 edge), :online ($0.00)',
        competitor: 'Web search (:online at $4 per 1,000 search results); no reversible secret redaction or prompt compactor',
      },
      {
        feature: 'Protocol Compatibility',
        wireseal: 'OpenAI Chat, OpenAI Responses, Anthropic /v1/messages, Streamable HTTP MCP, /v1/decisions, Multimodal',
        competitor: 'OpenAI Chat Completions, OpenAI Responses, Anthropic-compatible beta',
      },
      {
        feature: 'Open Source & Self-Hosting',
        wireseal: 'AGPL-3.0 gateway/web + Apache-2.0 SDKs & CLI; Cloudflare Workers Free + Neon Free',
        competitor: 'Closed-source managed SaaS',
      },
    ],
    whenChooseWireseal: [
      `You want truly $0.00 recurring AI capacity without a credit card by stacking ${LIVE_STATS.providerCount} providers (OpenRouter, Groq, Google AI Studio, Cloudflare Workers AI, NVIDIA NIM, Kado, Munito, and more) behind a single wsl_live_ key.`,
      'You refuse to pay a 5% BYOK fee above 1M req/mo (as of Dec 2026) on your own upstream provider credentials or hit OpenRouter’s 50 RPD free wall mid-session.',
      'You need cryptographic proof against silent quantization or model swaps via Ed25519 signed receipts and 15-minute RFC 6962 C2SP Merkle compaction.',
      'You want reversible RAM-only secret scrubbing (:redact), prompt compaction (:compact), $0 edge caching (:cache), and fail-closed :zdr (HTTP 422) out of the box.',
      'You want native Anthropic /v1/messages for Claude Code, Streamable HTTP MCP (/mcp), and an open-source Cloudflare Workers deployment.',
    ],
    whenChooseCompetitor: [
      'You want a single prepaid credit balance to call paid commercial models (such as paid Claude, GPT, or Gemini tiers) without creating accounts at each lab.',
      'You already top up ≥$10 on OpenRouter and prefer OpenRouter’s built-in hosted billing, credit sharing, and commercial marketplace.',
      'You rely on OpenRouter-specific commercial model slugs that have no $0.00 recurring free-tier equivalent.',
      'Note: You do not have to pick only one — Wireseal integrates OpenRouter Free via 1-Click OAuth PKCE so OpenRouter becomes one pool inside your Never-Stop failover chain.',
    ],
    migrationTitle: 'Drop-In Migration from OpenRouter to Wireseal (30 Seconds)',
    migrationNote:
      'Keep your existing OpenAI SDK code. Swap baseURL to https://api.wireseal.dev/v1, link OpenRouter Free via 1-Click OAuth plus 2–3 extra zero-card pools in /keys, and append :never-stop:redact.',
    migrationBeforeLabel: 'Before (OpenRouter — 50 RPD $0 cap, 5% BYOK fee above 1M req/mo)',
    migrationBeforeCode: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "https://openrouter.ai/api/v1",
  apiKey: process.env.OPENROUTER_API_KEY,
});

const res = await client.chat.completions.create({
  model: "z-ai/glm-5.3:free",
  messages: [{ role: "user", content: "Review this TypeScript diff." }],
});`,
    migrationAfterLabel: 'After (Wireseal — 0% markup, stacked free pools, Ed25519 + :redact)',
    migrationAfterCode: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "https://api.wireseal.dev/v1",
  apiKey: process.env.WIRESEAL_API_KEY, // wsl_live_... (0% BYOK markup)
});

const res = await client.chat.completions.create({
  model: "z-ai/glm-5.3:free:never-stop:redact",
  messages: [{ role: "user", content: "Review this TypeScript diff." }],
});`,
    faqs: [
      {
        question: 'Does Wireseal charge a 5% BYOK fee like OpenRouter?',
        answer:
          'No. As of Dec 2026, Wireseal is $0.00 with 0% BYOK markup (advance notice provided before any fee policy change), whereas OpenRouter charges a 5% BYOK fee above 1M req/mo as of Dec 2026. Every Wireseal request executes directly on your own 1-Click OAuth or zero-card BYOK credentials encrypted with AES-256-GCM in your vault (up to 100 slots) or passed statelessly via X-Provider-Key.',
      },
      {
        question: 'Can I keep using my OpenRouter Free account inside Wireseal?',
        answer:
          'Yes. Wireseal supports 1-Click OpenRouter OAuth 2.1 PKCE with zero registration. Connecting OpenRouter alongside Groq, Google AI Studio, Cloudflare Workers AI, and other zero-card pools lets :never-stop automatically fail over when OpenRouter hits its 50 RPD free ceiling.',
      },
      {
        question: 'When is OpenRouter still a better choice than Wireseal?',
        answer:
          'OpenRouter is better when you want prepaid credit billing across hundreds of paid commercial models under one invoice. Wireseal focuses strictly on verified $0.00 recurring free tiers (zero credit card, zero operator spend) with cryptographic Ed25519 receipts and privacy modifiers.',
      },
    ],
  },
  {
    slug: 'litellm-vs-wireseal',
    competitor: 'LiteLLM',
    competitorCategory: 'Open-Source Python Self-Hosted AI Proxy',
    title: 'Wireseal vs LiteLLM — Edge vs Proxy',
    metaDescription:
      'Wireseal vs LiteLLM: zero-ops Cloudflare Workers edge gateway vs Python proxy, zero-card free pools, Ed25519 receipts & honest trade-offs.',
    headline: 'Wireseal vs LiteLLM',
    targetKeywords: [
      'LiteLLM alternative',
      'serverless AI gateway Cloudflare Workers',
      'LiteLLM vs Wireseal',
      'zero-ops free AI gateway',
    ],
    verdictSummary: `LiteLLM is a mature Python proxy and SDK built for enterprise self-hosting with custom RBAC, budgets, and 100+ paid enterprise connectors (Bedrock, Vertex, Azure). Wireseal is a zero-ops TypeScript edge gateway on Cloudflare Workers + Neon Postgres engineered specifically to unify ${LIVE_STATS.providerCount} truly $0.00 recurring zero-card providers (${LIVE_STATS.totalModels} verified models) with 0% BYOK markup, deterministic :never-stop failover, Ed25519 + 15 min RFC 6962 C2SP Merkle receipts, fail-closed :zdr (HTTP 422), and RAM-only :redact secret scrubbing. Choose LiteLLM for enterprise Python/Docker self-hosting with paid cloud billing; choose Wireseal for instant $0 edge routing, zero container ops, and verifiable free-tier stacking.`,
    tldrStats: [
      {
        label: 'Runtime & Infra',
        wiresealValue: 'Cloudflare Workers Edge ($0/mo)',
        competitorValue: 'Python server / Docker / K8s',
      },
      {
        label: 'Curated $0 Free Pools',
        wiresealValue: `${LIVE_STATS.providerCount} audited zero-card pools`,
        competitorValue: 'Manual YAML config per key',
      },
      {
        label: 'Cryptographic Receipts',
        wiresealValue: 'Ed25519 + 15 min C2SP Merkle',
        competitorValue: 'No signed receipt ledger',
      },
      {
        label: 'Enterprise RBAC / Chargebacks',
        wiresealValue: 'Scoped Virtual Keys (RPM/expiry)',
        competitorValue: 'Full SSO, teams, budgets & DB',
      },
    ],
    masterSummary: {
      pricingModel: 'OSS Python proxy + paid Enterprise tier',
      byokFee: '0% (self-hosted infra cost)',
      freeTierCeiling: 'BYOK manual config only',
      cryptoReceipts: 'No',
      privacyModifiers: 'External guardrail hooks',
      bestFor: 'Enterprise Python self-hosting with RBAC, budgets & paid clouds',
    },
    comparisonRows: [
      {
        feature: 'Deployment & Runtime',
        wireseal: 'Managed at api.wireseal.dev ($0) or self-host on Cloudflare Workers Free + Neon Free (~48K req/day at $0/mo)',
        competitor: 'Self-hosted Python FastAPI proxy (Docker, Kubernetes, Postgres, Redis) requiring server hosting & maintenance',
      },
      {
        feature: 'Zero-Card Free Tier Discovery',
        wireseal: `${LIVE_STATS.providerCount} pre-verified zero-card recurring providers & ${LIVE_STATS.totalModels} models with live probing & reset clocks`,
        competitor: 'Provider-agnostic router; you manually research, configure, and maintain every model YAML entry',
      },
      {
        feature: '1-Click OAuth Onboarding',
        wireseal: `${LIVE_STATS.oauthProviders.length} 1-Click OAuth providers (OpenRouter, Cloudflare AI, Kilo, Kado, OrcaRouter, BazaarLink)`,
        competitor: 'Manual API key provisioning via environment variables or Admin UI',
      },
      {
        feature: 'Enterprise Team RBAC & Paid Budgets',
        wireseal: 'Scoped Virtual Keys (1..120 RPM, 1..365d expiry, model allowlists, auto-modifiers) — no paid spend tracking',
        competitor: 'Full enterprise orgs, teams, virtual spend budgets, SSO/OIDC, AWS Bedrock/Vertex/Azure billing',
        note: 'LiteLLM is the stronger fit for enterprise cost allocation across paid cloud contracts.',
      },
      {
        feature: 'Cryptographic Authenticity',
        wireseal: 'Per-response Ed25519 signatures + 15 min RFC 6962 C2SP Merkle log + offline npx wireseal-verify',
        competitor: 'Standard observability callbacks (Langfuse, Helicone, Datadog); no cryptographic attestation',
      },
      {
        feature: 'Composable Edge Modifiers',
        wireseal: ':zdr (HTTP 422 fail-closed), :redact (RAM-only reversible), :compact, :cache ($0 edge), :online, :never-stop',
        competitor: 'Redis caching, custom Python callbacks, and external guardrail integrations (Presidio, Lakera)',
      },
      {
        feature: 'Protocols & Tooling',
        wireseal: 'OpenAI Chat/Responses, Anthropic /v1/messages, Streamable HTTP MCP, /v1/decisions, Multimodal',
        competitor: 'OpenAI Chat/Responses, Anthropic passthrough, Embeddings, Audio, Image, MCP gateway',
      },
      {
        feature: 'License Model',
        wireseal: 'AGPL-3.0-only (gateway/web) + Apache-2.0 (SDKs, shared types, verify-cli)',
        competitor: 'MIT core + commercial Enterprise license for SSO/RBAC/advanced governance',
      },
    ],
    whenChooseWireseal: [
      'You want an instant, zero-ops edge gateway at api.wireseal.dev (or $0/mo self-hosted on Cloudflare Workers Free) with zero Python containers or Redis clusters to babysit.',
      `You want pre-audited $0.00 recurring free-tier catalogs (${LIVE_STATS.providerCount} zero-card providers, ${LIVE_STATS.totalModels} models) with automatic quota reset awareness and :never-stop failover.`,
      'You need built-in cryptographic verification (Ed25519 receipts + 15-minute C2SP Merkle tiles) and strict Zero-Silent-Fallback.',
      'You want lightweight built-in :redact secret scrubbing, :compact context compaction, and fail-closed :zdr (HTTP 422) without deploying separate guardrail microservices.',
    ],
    whenChooseCompetitor: [
      'You operate an enterprise Python stack on Kubernetes/VPC and need strict internal network residency with AWS Bedrock, Google Vertex AI, or Azure OpenAI.',
      'You require multi-team dollar budget enforcement, internal chargebacks, SSO/SCIM RBAC, and deep Python callback customization.',
      'You need MIT-licensed proxy code to embed inside a proprietary commercial product without AGPL network copyleft obligations.',
      'You already manage paid provider spend across hundreds of enterprise deployments and want LiteLLM’s mature observability ecosystem.',
    ],
    migrationTitle: 'Replacing a Local LiteLLM YAML Proxy with Zero-Ops Wireseal',
    migrationNote:
      'Skip maintaining config.yaml, Docker containers, and Redis for free-tier failover. Point your SDK or CLI straight to Wireseal’s edge gateway.',
    migrationBeforeLabel: 'Before (LiteLLM self-hosted proxy YAML + container)',
    migrationBeforeCode: `# config.yaml (requires running Docker + Postgres + Redis)
model_list:
  - model_name: coding-free
    litellm_params:
      model: groq/qwen3.8-27b
      api_key: os.environ/GROQ_API_KEY
  - model_name: coding-free
    litellm_params:
      model: openrouter/z-ai/glm-5.3:free
      api_key: os.environ/OPENROUTER_API_KEY
# litellm --config config.yaml --port 4000`,
    migrationAfterLabel: 'After (Wireseal — zero servers, audited free pools, Ed25519)',
    migrationAfterCode: `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!, // wsl_live_...
  defaultModifiers: { neverStop: true, redact: true, compact: true },
  defaultProviderRouting: { order: ["groq", "openrouter", "cloudflare-workers-ai"] },
});

const { data, meta } = await client.chat.completions.create({
  model: "deepseek/deepseek-v4.1-flash-1214",
  messages: [{ role: "user", content: "Refactor this worker handler." }],
});
console.log(meta.receiptId, meta.servedProvider);`,
    faqs: [
      {
        question: 'Can I self-host Wireseal like LiteLLM without paying for servers?',
        answer:
          'Yes. Wireseal’s gateway, verifier, and web portal are open source (AGPL-3.0-only) and engineered to run on Cloudflare Workers Free + Neon Postgres Free at $0/mo up to ~48,000 requests/day — no always-on VPS or Kubernetes cluster needed.',
      },
      {
        question: 'Does Wireseal replace LiteLLM for paid AWS Bedrock or Azure OpenAI enterprise billing?',
        answer:
          'No — LiteLLM is better suited for enterprise VPC deployments managing paid Bedrock, Vertex, or Azure contracts with team dollar budgets and SSO chargebacks. Wireseal specializes in verified $0.00 recurring free-tier stacking, 0% BYOK markup, edge latency, and Ed25519 authenticity proofs.',
      },
      {
        question: 'How does Wireseal handle multi-provider failover without a YAML config file?',
        answer:
          'Wireseal automatically maintains live failover pools across zero-card free providers. Append :never-stop to any model slug, call wireseal/never-stop, pass inline provider: { order, ignore, only, sort }, or save reusable wireseal/combo/<slug> presets in /keys.',
      },
    ],
  },
  {
    slug: 'requesty-vs-wireseal',
    competitor: 'Requesty',
    competitorCategory: 'Commercial AI Router & Coding Gateway',
    title: 'Wireseal vs Requesty — 0% Markup Router',
    metaDescription:
      'Wireseal vs Requesty: AGPL/Apache open-source gateway with 0% BYOK markup, zero-card free pools, Ed25519 proofs, :redact & fair trade-offs.',
    headline: 'Wireseal vs Requesty',
    targetKeywords: [
      'Requesty vs Wireseal',
      'open-source AI router 0% markup',
      'Requesty alternative',
      'free coding AI router',
    ],
    verdictSummary: `Requesty is a commercial AI router popular with coding agents (Cline, Roo Code, Cursor) offering paid-credit billing plus a 200 RPD free tier. Wireseal is a 100% open-source AI gateway (AGPL-3.0 server, Apache-2.0 SDKs/CLI) — as of Dec 2026, $0.00 with 0% BYOK markup (advance notice provided before any fee policy change) — that actually integrates Requesty Free as one of ${LIVE_STATS.providerCount} stacked zero-card providers (${LIVE_STATS.totalModels} verified models), while adding Ed25519 + 15 min RFC 6962 C2SP Merkle receipts, fail-closed :zdr (HTTP 422), and RAM-only :redact secret scrubbing. Choose Requesty for managed commercial coding budgets across paid Claude/OpenAI models; choose Wireseal for open-source transparency, 0% markup, and multi-pool $0 failover.`,
    tldrStats: [
      {
        label: 'Open Source & Verifiable',
        wiresealValue: 'AGPL-3.0 + Apache-2.0 + Merkle',
        competitorValue: 'Closed-source managed router',
      },
      {
        label: 'BYOK Markup',
        wiresealValue: '0% (Dec 2026 policy)',
        competitorValue: 'Commercial plan / credit billing',
      },
      {
        label: 'Free Recurring Pools',
        wiresealValue: `${LIVE_STATS.providerCount} providers (incl. Requesty)`,
        competitorValue: '20 RPM / 200 RPD free tier',
      },
      {
        label: 'Secret Shield & ZDR',
        wiresealValue: ':redact (RAM) + :zdr (HTTP 422)',
        competitorValue: 'Guardrails & policy controls',
      },
    ],
    masterSummary: {
      pricingModel: 'Commercial credits + 200 RPD free tier',
      byokFee: 'Managed paid tier / credit plans',
      freeTierCeiling: '20 RPM / 200 RPD (00:00 UTC)',
      cryptoReceipts: 'No',
      privacyModifiers: 'Policy guardrails & caching',
      bestFor: 'Managed paid coding-agent budgets & commercial analytics',
    },
    comparisonRows: [
      {
        feature: 'Open Source Transparency',
        wireseal: '100% open source (AGPL-3.0 gateway/web, Apache-2.0 SDKs & CLI) — auditable routing & privacy',
        competitor: 'Proprietary closed-source SaaS router',
      },
      {
        feature: 'Free-Tier Pool Stacking',
        wireseal: `Stacks ${LIVE_STATS.providerCount} zero-card recurring providers — including Requesty Free (${REQUESTY_META.freeLimits})`,
        competitor: REQUESTY_META.freeLimits,
        note: 'Connect your free Requesty key inside Wireseal /keys to combine its 200 RPD with other zero-card free pools.',
      },
      {
        feature: 'Pricing & BYOK Markup',
        wireseal: 'As of Dec 2026, $0.00 with 0% BYOK markup (advance notice provided before any fee policy change) · Zero-Operator-AI-Spend',
        competitor: 'Prepaid credits & commercial router plans for paid models',
      },
      {
        feature: 'Cryptographic Receipt Proofs',
        wireseal: 'Ed25519 signatures on every reply + 15 min RFC 6962 C2SP Merkle log',
        competitor: 'Request logs & spend dashboards; no cryptographic Merkle attestation',
      },
      {
        feature: 'Coding IDE & Agent Support',
        wireseal: 'Anthropic /v1/messages (Claude Code), OpenAI /v1 (Cursor, Cline, Roo Code, Aider, OpenCode), Streamable HTTP MCP',
        competitor: 'Strong native presets for Cline, Roo Code, Cursor, and OpenAI-compatible coding tools',
      },
      {
        feature: 'Quota-Stretching Edge Features',
        wireseal: ':compact (stack-trace/tool-output compactor), :cache ($0 Cloudflare edge cache), session-sticky prompt cache affinity',
        competitor: 'Prompt caching & automated routing optimizations on commercial tiers',
      },
      {
        feature: 'Zero Data Retention & Redaction',
        wireseal: 'Fail-closed :zdr (HTTP 422) + reversible RAM-only :redact secret shield',
        competitor: 'Routing policies & enterprise security controls',
      },
    ],
    whenChooseWireseal: [
      'You want an open-source, self-hostable AI router with 0% BYOK markup (as of Dec 2026; advance notice before any fee change) and zero vendor lock-in.',
      `You want to stack Requesty’s 200 RPD free pool alongside ${LIVE_STATS.providerCount - 1} other zero-card providers so coding sessions never stall on HTTP 429.`,
      'You need provable non-substitution (Ed25519 receipts + 15 min C2SP Merkle log) and Anti-StealC tool-call schema validation for coding agents.',
      'You want RAM-only :redact secret scrubbing and :compact prompt compaction at $0 cost.',
    ],
    whenChooseCompetitor: [
      'You want managed prepaid billing to purchase paid Anthropic Claude or OpenAI tokens with built-in spend caps and invoicing for your team.',
      'You prefer a turnkey commercial SaaS dashboard for coding-agent spend tracking and commercial support.',
      'Note: You can add your Requesty Free key (rqsty-...) directly into Wireseal /keys and use Requesty as part of a multi-provider :never-stop pool.',
    ],
    migrationTitle: 'Switching Coding Agents from Requesty to Wireseal (Keep Requesty as a Pool)',
    migrationNote:
      'Add your free rqsty-... key in Wireseal /keys alongside OpenRouter, Groq, and Google AI Studio, then update your agent Base URL once.',
    migrationBeforeLabel: 'Before (Requesty single-gateway endpoint)',
    migrationBeforeCode: `# Cline / Roo Code / OpenAI Compatible settings
Base URL: https://router.requesty.ai/v1
API Key:  rqsty_YOUR_KEY
Model:    nvidia/nemotron-3-ultra-550b-a55b:free`,
    migrationAfterLabel: 'After (Wireseal — Requesty + every other zero-card pool + :compact)',
    migrationAfterCode: `# Cline / Roo Code / OpenAI Compatible settings
Base URL: https://api.wireseal.dev/v1
API Key:  wsl_live_YOUR_KEY
Model:    wireseal/never-stop:compact:redact
# Optional header to prefer Requesty first, then fail over automatically:
# X-Wireseal-Provider-Order: requesty,openrouter,groq,google-ai-studio`,
    faqs: [
      {
        question: 'Can I use my free Requesty API key inside Wireseal?',
        answer:
          'Yes. Requesty Free (20 RPM / 200 RPD, resetting 00:00 UTC, zero credit card) is supported inside Wireseal. Store your rqsty-... key encrypted with AES-256-GCM in /keys so Wireseal can route through Requesty and fail over cleanly to other zero-card pools.',
      },
      {
        question: 'How does Wireseal compare to Requesty for Cline, Roo Code, and Cursor?',
        answer:
          'Both work cleanly via OpenAI-compatible endpoints. Requesty is great for managed paid-credit budgets; Wireseal wins on $0.00 recurring multi-pool stacking, 0% BYOK markup, open-source auditability, :compact prompt compaction, :redact secret scrubbing, and Ed25519 receipts.',
      },
      {
        question: 'Does Wireseal charge any fee when routing through my own keys?',
        answer:
          'No. As of Dec 2026, Wireseal is $0.00 with 0% BYOK markup across all zero-card providers and verified models; advance notice will be provided before any fee policy change.',
      },
    ],
  },
  {
    slug: 'portkey-vs-wireseal',
    competitor: 'Portkey',
    competitorCategory: 'Enterprise AI Gateway & Observability Suite',
    title: 'Wireseal vs Portkey — Verified Gateway',
    metaDescription:
      'Wireseal vs Portkey: open-source verified gateway with Ed25519 C2SP Merkle receipts, zero-card free pools, 0% BYOK markup & trade-offs.',
    headline: 'Wireseal vs Portkey',
    targetKeywords: [
      'Portkey alternative',
      'open-source verified AI gateway',
      'Portkey vs Wireseal',
      'cryptographically verified AI gateway',
    ],
    verdictSummary: `Portkey is an enterprise AI gateway and observability platform known for its lightweight open-source core plus commercial SOC 2/HIPAA SaaS offering, prompt management UI, and guardrails marketplace. Wireseal is a cryptographically verified open-source AI gateway built on Cloudflare Workers that unites ${LIVE_STATS.providerCount} truly $0.00 recurring zero-card providers (${LIVE_STATS.totalModels} verified models) — as of Dec 2026, $0.00 with 0% BYOK markup (advance notice provided before any fee policy change) — sealing every response with Ed25519 receipts compacted every 15 min into an RFC 6962 C2SP Merkle log, fail-closed :zdr (HTTP 422), Anti-StealC tool validation, and RAM-only :redact secret scrubbing. Choose Portkey for commercial enterprise SaaS compliance contracts and prompt-ops governance; choose Wireseal for cryptographic authenticity, zero-card free-tier stacking, and $0 edge self-hosting.`,
    tldrStats: [
      {
        label: 'Authenticity Proofs',
        wiresealValue: 'Ed25519 + 15 min C2SP Merkle',
        competitorValue: 'Trace logs (no signed proofs)',
      },
      {
        label: 'Curated Zero-Card Pools',
        wiresealValue: `${LIVE_STATS.providerCount} providers · ${LIVE_STATS.totalModels} models`,
        competitorValue: 'Bring your own paid/free keys',
      },
      {
        label: 'Pricing & BYOK Markup',
        wiresealValue: '$0.00 · 0% markup (Dec 2026 policy)',
        competitorValue: 'OSS core + tiered SaaS plans',
      },
      {
        label: 'Enterprise Compliance UI',
        wiresealValue: 'Fail-closed :zdr + :redact + Audit CLI',
        competitorValue: 'SOC 2/HIPAA SaaS + Prompt Hub',
      },
    ],
    masterSummary: {
      pricingModel: 'OSS gateway + tiered Enterprise SaaS',
      byokFee: '0% OSS / request-tiered SaaS plans',
      freeTierCeiling: 'BYOK only (no curated free pools)',
      cryptoReceipts: 'No',
      privacyModifiers: 'Guardrail plugins (SaaS/OSS)',
      bestFor: 'Enterprise SaaS compliance, prompt registry & commercial SLAs',
    },
    comparisonRows: [
      {
        feature: 'Cryptographic Verification',
        wireseal: 'Per-response Ed25519 receipts + 15 min RFC 6962 C2SP tlog-tiles + offline npx wireseal-verify CLI',
        competitor: 'Request observability logs and analytics dashboards; no cryptographic transparency log',
      },
      {
        feature: 'Zero-Card Free Tier Ecosystem',
        wireseal: `${LIVE_STATS.providerCount} audited zero-card recurring providers (${LIVE_STATS.oauthProviders.length} 1-Click OAuth, ${LIVE_STATS.zdrProviders.length} ZDR) with automated quota failover`,
        competitor: 'Generic multi-provider gateway; does not curate, probe, or OAuth-connect $0 free-tier pools',
      },
      {
        feature: 'Enterprise SaaS Governance & SLAs',
        wireseal: 'Scoped Virtual Keys (RPM/expiry/allowlists), 7d/30d telemetry, zero-PII activity logs',
        competitor: 'Commercial SOC 2 Type II / HIPAA BAAs, managed Prompt Library, enterprise support SLAs',
        note: 'Portkey is the better choice when procurement requires a vendor BAA and managed prompt-ops UI.',
      },
      {
        feature: 'Fail-Closed Privacy & Secret Shield',
        wireseal: 'Built-in :zdr (returns HTTP 422 if no ZDR route exists) + RAM-only reversible :redact + Anti-StealC tool firewall',
        competitor: 'Configurable guardrails integrations (PII regex, external compliance checks)',
      },
      {
        feature: 'Zero-Cost Edge Caching & Compaction',
        wireseal: ':cache ($0 Cloudflare Edge Cache with signed receipts) + :compact prompt compactor + :online web search',
        competitor: 'Simple & semantic caching (managed/self-hosted store); no built-in stack-trace prompt compactor',
      },
      {
        feature: 'Protocol & Client Ecosystem',
        wireseal: 'OpenAI Chat/Responses, Anthropic /v1/messages, Streamable HTTP MCP (/mcp), /v1/decisions, Multimodal',
        competitor: 'OpenAI-compatible universal API across 200+ paid/OSS providers with Virtual Keys',
      },
      {
        feature: 'Self-Hosting & Licensing',
        wireseal: 'Cloudflare Workers Free + Neon Free ($0/mo); AGPL-3.0 server + Apache-2.0 SDKs/CLI',
        competitor: 'MIT open-source gateway core (Node/Cloudflare Workers) + closed-source commercial control plane',
      },
    ],
    whenChooseWireseal: [
      'You need independently verifiable proof that an upstream provider served the exact unquantized model requested (Ed25519 receipts + 15 min RFC 6962 C2SP Merkle log).',
      `You want turnkey access to ${LIVE_STATS.providerCount} audited $0.00 recurring zero-card providers with 1-Click OAuth and deterministic :never-stop failover.`,
      'You want zero-cost built-in :redact secret scrubbing, :compact context compaction, :cache edge caching, and fail-closed :zdr (HTTP 422) without SaaS seat/request tiers.',
      'You want native Anthropic /v1/messages for Claude Code and Streamable HTTP MCP out of the box.',
    ],
    whenChooseCompetitor: [
      'Your enterprise requires a commercial vendor contract with SOC 2 Type II / HIPAA BAAs, dedicated customer success, and contractual SLAs.',
      'You rely on Portkey’s hosted Prompt Library, A/B prompt versioning UI, and commercial observability suite across paid OpenAI/Anthropic/Bedrock spend.',
      'You specifically need an MIT-licensed gateway binary to embed inside proprietary commercial software.',
    ],
    migrationTitle: 'Moving from Portkey Config Headers to Wireseal Composable Routing',
    migrationNote:
      'Replace verbose x-portkey-config JSON headers with clean model modifiers (:never-stop:zdr:redact) and standard provider routing objects.',
    migrationBeforeLabel: 'Before (Portkey custom gateway headers)',
    migrationBeforeCode: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "https://api.portkey.ai/v1",
  apiKey: "ignored",
  defaultHeaders: {
    "x-portkey-api-key": process.env.PORTKEY_API_KEY!,
    "x-portkey-virtual-key": process.env.PORTKEY_VIRTUAL_KEY!,
  },
});`,
    migrationAfterLabel: 'After (Wireseal — single Scoped Virtual Key + Ed25519 receipts)',
    migrationAfterCode: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "https://api.wireseal.dev/v1",
  apiKey: process.env.WIRESEAL_API_KEY!, // Scoped Virtual Key (auto :zdr :redact)
});

const res = await client.chat.completions.create({
  model: "deepseek/deepseek-v4.1-flash-1214:zdr:never-stop:redact",
  messages: [{ role: "user", content: "Audit these firewall rules." }],
});`,
    faqs: [
      {
        question: 'What does Wireseal verify that Portkey does not?',
        answer:
          'Wireseal signs every response with an Ed25519 receipt binding requested model, served model, upstream provider, and SHA-256 request/response digests, then compacts receipts every 15 minutes into an append-only RFC 6962 C2SP Merkle transparency log verifiable offline via npx wireseal-verify.',
      },
      {
        question: 'Does Wireseal support Scoped Virtual Keys like Portkey?',
        answer:
          'Yes. Wireseal /keys lets you mint Scoped Virtual Keys (wsl_live_...) with expiration dates (1..365 days), custom RPM caps (1..120 RPM), model allowlists/presets, and automatic key-level modifiers (:zdr, :redact, :compact, :cache, :never-stop) at $0 cost.',
      },
      {
        question: 'When should a team choose Portkey over Wireseal?',
        answer:
          'Choose Portkey if you need a commercial SaaS vendor with signed HIPAA/SOC 2 enterprise contracts, a hosted prompt-versioning UI, and managed observability across large paid LLM budgets. Choose Wireseal for $0.00 recurring free-tier stacking, 0% BYOK markup, and cryptographic verification.',
      },
    ],
  },
];

export const GUIDE_PAGES: readonly GuidePageData[] = [
  {
    slug: 'free-claude-code-api',
    shortTitle: 'Free Claude Code API',
    categoryBadge: 'Anthropic /v1/messages',
    title: 'Free Claude Code API — /v1/messages Gateway',
    metaDescription:
      "Run Claude Code free via Wireseal's Anthropic /v1/messages gateway: ANTHROPIC_BASE_URL setup, zero-card providers, :redact & Ed25519.",
    headline: 'How to Run Claude Code Free (Anthropic /v1/messages Gateway)',
    targetKeywords: [
      'free Claude Code API',
      'Anthropic /v1/messages free gateway',
      'ANTHROPIC_BASE_URL free models',
      'Claude Code zero credit card',
    ],
    tldr: `You can run Claude Code at $0.00 recurring cost with zero credit card by pointing ANTHROPIC_BASE_URL to Wireseal’s native Anthropic Messages gateway (${SEO_API_URL}/v1/messages). Wireseal translates Claude Code tool calls, streaming blocks, and system prompts across ${LIVE_STATS.providerCount} zero-card providers (${LIVE_STATS.totalModels} verified models) at 0% BYOK markup, while protecting your repo with RAM-only :redact secret scrubbing, Anti-StealC tool-call validation, fail-closed :zdr (HTTP 422), and Ed25519 receipts compacted every 15 min into a C2SP Merkle log.`,
    quickSpecs: [
      {
        label: 'Anthropic Base URL',
        value: SEO_API_URL,
        detail: 'Serves POST /v1/messages natively',
        mono: true,
      },
      {
        label: '1-Command CLI Setup',
        value: 'wireseal init --client claude-code',
        detail: 'Writes settings.json & verifies',
        mono: true,
      },
      {
        label: 'Recommended Model',
        value: 'wireseal/never-stop:redact:compact',
        detail: '8-model cross-provider failover',
        mono: true,
      },
      {
        label: 'Cost & Privacy',
        value: '$0.00 · 0% Markup',
        detail: 'Anti-StealC + fail-closed :zdr (422)',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Create a $0.00 Wireseal key and connect 2–4 free pools',
        description:
          'Open /keys and click 1-Click OAuth on OpenRouter Free, Kilo Gateway, Cloudflare Workers AI, or Kado (zero credit card), or paste free recurring BYOK keys from Groq, Google AI Studio, NVIDIA NIM, or Munito EU ZDR. Wireseal encrypts keys with AES-256-GCM and mints a single wsl_live_... gateway key.',
      },
      {
        stepNumber: 2,
        title: 'Auto-configure Claude Code in one command (recommended)',
        description:
          'Run the zero-dependency Wireseal CLI to configure Claude Code automatically. Inside git repositories, wireseal init enables Never-Stop failover and recommends ZDR routing so private source code never hits training tiers.',
        codeTitle: 'Terminal — Automatic Claude Code setup',
        code: `npx --package=wireseal-verify wireseal init --client claude-code`,
      },
      {
        stepNumber: 3,
        title: 'Or export ANTHROPIC_BASE_URL and ANTHROPIC_API_KEY manually',
        description:
          'Wireseal’s /v1/messages endpoint accepts both x-api-key (ANTHROPIC_API_KEY) and Authorization: Bearer (ANTHROPIC_AUTH_TOKEN). Point ANTHROPIC_BASE_URL to https://api.wireseal.dev (without a trailing /v1, because Claude Code appends /v1/messages automatically).',
        codeTitle: 'Shell — Manual Claude Code environment setup',
        code: `export ANTHROPIC_BASE_URL="https://api.wireseal.dev"
export ANTHROPIC_API_KEY="wsl_live_YOUR_KEY"
# Claude Code also supports ANTHROPIC_AUTH_TOKEN:
export ANTHROPIC_AUTH_TOKEN="wsl_live_YOUR_KEY"

# Launch with Never-Stop failover, secret scrubbing, and context compaction
claude --model "deepseek/deepseek-v4.1-flash-1214:never-stop:redact:compact"`,
      },
      {
        stepNumber: 4,
        title: 'Inspect headers and verify Ed25519 receipts offline',
        description:
          'Every /v1/messages response includes X-Wireseal-Receipt-Id, X-Wireseal-Model-Served, X-Wireseal-Redacted-Count, and X-Wireseal-Signature. Confirm cryptographic authenticity and 15-minute C2SP Merkle inclusion offline anytime.',
        codeTitle: 'Terminal — Verify Claude Code response receipts',
        code: `npx wireseal-verify receipt <RECEIPT_ID>
npx wireseal-verify log-verify`,
      },
    ],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'openai/gpt-6.2-sol',
      'moonshotai/kimi-k3.1-pro',
      'deepseek/deepseek-v4.1-flash-1017',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    ],
    safetyTips: [
      {
        modifier: ':redact',
        title: 'Protect .env files & API keys during repo scans',
        detail:
          'Claude Code frequently reads config and environment files. :redact scrubs API keys, JWTs, PEM blocks, and database URLs into __WSL_SECRET_n__ placeholders in RAM before upstream egress and unmasks them cleanly in streaming SSE replies.',
      },
      {
        modifier: ':never-stop',
        title: 'Survive 429 rate limits mid-refactor',
        detail:
          'Appending :never-stop (or using wireseal/never-stop) automatically cascades across distinct upstream providers on HTTP 402/429 so long agentic coding loops keep running.',
      },
      {
        modifier: ':zdr',
        title: 'Fail-closed privacy on proprietary codebases',
        detail:
          'Add :zdr (or toggle ZDR-Only on your Scoped Virtual Key) to restrict routing strictly to verified ZDR providers; Wireseal returns HTTP 422 instead of leaking code to a logging or training free tier.',
      },
      {
        modifier: ':compact',
        title: 'Trim noisy test logs & stack traces',
        detail:
          ':compact collapses duplicate stack-trace frames, excessive blank lines, and oversized stale tool outputs before counting against upstream TPM/TPD limits while preserving code indentation.',
      },
    ],
    faqs: [
      {
        question: 'Does Claude Code work with Wireseal without an Anthropic subscription?',
        answer:
          'Yes. Setting ANTHROPIC_BASE_URL=https://api.wireseal.dev and ANTHROPIC_API_KEY (or ANTHROPIC_AUTH_TOKEN) to your wsl_live_ key routes Claude Code’s /v1/messages calls across Wireseal’s zero-card free providers with full tool-calling translation and 0% BYOK markup.',
      },
      {
        question: 'Why does ANTHROPIC_BASE_URL omit /v1?',
        answer:
          'Anthropic SDKs and Claude Code automatically append /v1/messages to ANTHROPIC_BASE_URL. Setting https://api.wireseal.dev ensures requests hit https://api.wireseal.dev/v1/messages instead of an invalid /v1/v1/messages path.',
      },
      {
        question: 'How does Wireseal keep Claude Code tool calls safe on free models?',
        answer:
          'Wireseal runs an Anti-StealC tool-call firewall that validates every upstream tool call against the exact tool definitions declared by Claude Code, blocking undeclared or injected invocations and signing the served model into an Ed25519 receipt.',
      },
    ],
  },
  {
    slug: 'free-cursor-api',
    shortTitle: 'Free Cursor IDE API',
    categoryBadge: 'IDE Setup',
    title: 'Free Cursor IDE API — Zero-Card BYOK',
    metaDescription:
      'Use free AI models in Cursor IDE with Wireseal: OpenAI Base URL setup, wireseal/never-stop:redact failover, Scoped Virtual Keys & 0% markup.',
    headline: 'How to Use Free AI Models in Cursor IDE (Zero-Card BYOK Guide)',
    targetKeywords: [
      'free API for Cursor IDE',
      'Cursor BYOK free models',
      'Cursor OpenAI Base URL free',
      'wireseal/never-stop:redact Cursor',
    ],
    tldr: `Point Cursor IDE’s OpenAI Base URL to ${SEO_API_URL}/v1 with a $0.00 Wireseal Scoped Virtual Key to unlock ${LIVE_STATS.totalModels} verified models across ${LIVE_STATS.providerCount} zero-card providers at 0% BYOK markup. Using model slug wireseal/never-stop:redact gives Cursor automatic multi-provider failover on HTTP 429, RAM-only secret redaction before code leaves the edge, fail-closed :zdr (HTTP 422) for private repos, and Ed25519 receipts compacted every 15 min into an RFC 6962 C2SP Merkle log.`,
    quickSpecs: [
      {
        label: 'OpenAI Base URL',
        value: `${SEO_API_URL}/v1`,
        detail: 'Paste in Cursor → Models → OpenAI',
        mono: true,
      },
      {
        label: 'Recommended Slug',
        value: 'wireseal/never-stop:redact',
        detail: 'Auto-failover + RAM secret shield',
        mono: true,
      },
      {
        label: 'Key Best Practice',
        value: 'Scoped Virtual Key',
        detail: 'Set RPM cap, expiry & auto-:zdr in /keys',
      },
      {
        label: 'MCP Server URL',
        value: `${SEO_API_URL}/mcp`,
        detail: 'Optional Streamable HTTP MCP',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Connect zero-card providers and mint a Scoped Virtual Key',
        description:
          'In /keys, connect 1-Click OAuth pools (OpenRouter, Cloudflare Workers AI, Kilo Gateway, Kado) plus any zero-card BYOK keys (Groq, Google AI Studio, NVIDIA NIM, Munito). Then create a dedicated Scoped Virtual Key named "cursor-ide" with a custom RPM limit (e.g., 30 RPM), expiration (e.g., 90 days), and auto-modifiers (:redact, :compact, or :zdr) enabled at the key level.',
      },
      {
        stepNumber: 2,
        title: 'Override OpenAI Base URL in Cursor Settings',
        description:
          'Open Cursor Settings → Models → API Keys → OpenAI API Key. Enable "Override OpenAI Base URL", paste https://api.wireseal.dev/v1, and enter your scoped wsl_live_... key. Click Verify to confirm connectivity.',
        codeTitle: 'Cursor Settings → Models → OpenAI API Key',
        code: `Override OpenAI Base URL:  https://api.wireseal.dev/v1
OpenAI API Key:            wsl_live_YOUR_SCOPED_KEY

# Add any of these custom model slugs in Cursor → Models → + Add model:
wireseal/never-stop:redact
deepseek/deepseek-v4.1-flash-1214:never-stop:redact
z-ai/glm-5.3:free:zdr:redact`,
      },
      {
        stepNumber: 3,
        title: 'Optional: Add Wireseal Streamable HTTP MCP to Cursor',
        description:
          'Connect Wireseal’s native Streamable HTTP MCP server so Cursor agents can query live model health, check quota reset clocks, and verify Ed25519 receipts directly inside chat.',
        codeTitle: '.cursor/mcp.json',
        code: `{
  "mcpServers": {
    "wireseal": {
      "url": "https://api.wireseal.dev/mcp",
      "headers": {
        "Authorization": "Bearer wsl_live_YOUR_SCOPED_KEY"
      }
    }
  }
}`,
      },
      {
        stepNumber: 4,
        title: 'Monitor usage and tune session-sticky cache hits',
        description:
          'Track per-key request volume, upstream failover hops, and prompt-cache savings in the 7d/30d Usage Analytics tab inside /keys. Because your Cursor key is scoped, you can rotate or revoke it in one click without touching your stored provider vault.',
      },
    ],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'openai/gpt-6.1-terra',
      'google/gemini-4-hydrogen',
      'deepseek/deepseek-v4.1-flash-1017',
      'qwen/qwen3.8-27b',
    ],
    safetyTips: [
      {
        modifier: ':redact',
        title: 'Mask secrets in open editor buffers automatically',
        detail:
          'Cursor attaches surrounding file context automatically. Enabling :redact (in the model slug or on your Scoped Virtual Key) replaces leaked tokens, AWS/Stripe keys, and DB connection strings in RAM before upstream inference.',
      },
      {
        modifier: ':never-stop',
        title: 'Zero interrupted Composer runs on 429s',
        detail:
          'Single free providers throttle fast during multi-file edits. wireseal/never-stop:redact automatically rotates across your connected pools without forcing you to switch models in Cursor settings.',
      },
      {
        modifier: ':zdr',
        title: 'Lock company repos to ZDR-only providers',
        detail:
          'Because Cursor does not expose custom per-request headers easily, toggle ZDR-Only directly on your Cursor Scoped Virtual Key in /keys — Wireseal enforces fail-closed HTTP 422 on non-ZDR routes automatically.',
      },
      {
        modifier: ':compact',
        title: 'Stretch free token-per-minute ceilings on big files',
        detail:
          'Appending :compact trims redundant terminal logs and repeated stack traces sent by Cursor Agent without altering source code formatting.',
      },
    ],
    faqs: [
      {
        question: 'Why should I use a Scoped Virtual Key for Cursor instead of my master key?',
        answer:
          'A Scoped Virtual Key lets you enforce per-key RPM caps (1..120), expiration dates, model allowlists, and automatic modifiers (:zdr, :redact, :compact) server-side — critical in Cursor where setting custom HTTP headers is limited.',
      },
      {
        question: 'Does Cursor BYOK work with Wireseal on a $0.00 account?',
        answer:
          'Yes. As of Dec 2026, Wireseal is $0.00 with 0% BYOK markup across zero-card free providers (advance notice provided before any fee policy change). Note that Cursor’s own client app determines which features (such as Composer/Tab) allow custom OpenAI Base URL models under your Cursor plan.',
      },
      {
        question: 'What happens if a free provider rate-limits my Cursor request?',
        answer:
          'If you use wireseal/never-stop:redact or append :never-stop to a model slug (for example deepseek/deepseek-v4.1-flash-1214:never-stop:redact), Wireseal automatically fails over to the next healthy zero-card pool on HTTP 402/429 while preserving Ed25519 receipt signing.',
      },
    ],
  },
  {
    slug: 'free-cline-opencode-api',
    shortTitle: 'Cline, OpenCode, Roo & Aider',
    categoryBadge: 'Coding Agents & MCP',
    title: 'Free API for Cline, OpenCode & Aider',
    metaDescription:
      'Free AI API setup for Cline, OpenCode, Roo Code & Aider: stack zero-card free pools, use :compact to stretch quotas & connect Streamable HTTP MCP.',
    headline: 'Free AI API Setup for Cline, OpenCode, Roo Code & Aider',
    targetKeywords: [
      'free AI API for Cline OpenCode Roo Code Aider',
      'free OpenAI compatible coding agent API',
      'Cline free models',
      'OpenCode MCP free API',
    ],
    tldr: `Autonomous coding agents like Cline, OpenCode, Roo Code, and Aider burn through single-provider free limits in minutes. Pointing them at Wireseal (${SEO_API_URL}/v1) stacks ${LIVE_STATS.providerCount} zero-card recurring providers (${LIVE_STATS.totalModels} verified models) at $0.00 and 0% BYOK markup, pairs :compact context compaction with :never-stop failover to stretch daily token budgets, adds Streamable HTTP MCP (${SEO_API_URL}/mcp), and seals every reply with Ed25519 receipts compacted every 15 min into a C2SP Merkle log.`,
    quickSpecs: [
      {
        label: 'OpenAI Compatible URL',
        value: `${SEO_API_URL}/v1`,
        detail: 'Works in Cline, Roo, OpenCode & Aider',
        mono: true,
      },
      {
        label: 'Quota-Stretching Slug',
        value: 'wireseal/never-stop:compact:redact',
        detail: 'Compacts logs + fails over across pools',
        mono: true,
      },
      {
        label: 'Streamable HTTP MCP',
        value: `${SEO_API_URL}/mcp`,
        detail: 'Live catalog, health & receipt tools',
        mono: true,
      },
      {
        label: 'Zero-Silent-Fallback',
        value: 'Anti-StealC + Ed25519',
        detail: 'Strict tool schema firewall + 422 :zdr',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Stack 3–5 zero-card pools in /keys for high daily throughput',
        description:
          'Connect OpenRouter Free (1-Click OAuth), Cloudflare Workers AI (10,000 Neurons/day ZDR), Kado (1,000 RPD / 2M TPD via 1-Click OAuth), Groq Free (fast 200K TPD/model ZDR), and Google AI Studio or Munito EU ZDR (1M TPD on DeepSeek V4.1 Flash). Wireseal pools them behind one wsl_live_... key.',
      },
      {
        stepNumber: 2,
        title: 'Configure Cline & Roo Code (VS Code) with :compact',
        description:
          'Open Cline or Roo Code settings, select API Provider → OpenAI Compatible, set Base URL to https://api.wireseal.dev/v1, and use wireseal/never-stop:compact:redact. The :compact modifier strips repetitive compiler logs, duplicated stack frames, and stale oversized tool outputs so you fit far more agent turns inside free TPM/TPD limits.',
        codeTitle: 'Cline & Roo Code — OpenAI Compatible Settings',
        code: `API Provider:   OpenAI Compatible
Base URL:       https://api.wireseal.dev/v1
API Key:        wsl_live_YOUR_KEY
Model ID:       wireseal/never-stop:compact:redact

# Optional Custom Headers (JSON) for sticky prompt-cache hits:
{
  "X-Wireseal-Session-Id": "cline-workspace-01"
}`,
      },
      {
        stepNumber: 3,
        title: 'Configure OpenCode & Aider in terminal workflows',
        description:
          'OpenCode supports custom OpenAI-compatible providers plus Streamable HTTP MCP directly in opencode.json, while Aider connects via standard OPENAI_API_BASE / OPENAI_API_KEY variables (kept in separate language/config blocks below).',
        codeBlocks: [
          {
            title: 'Aider (Terminal Shell)',
            code: `export OPENAI_API_BASE="https://api.wireseal.dev/v1"
export OPENAI_API_KEY="wsl_live_YOUR_KEY"
aider --model openai/deepseek/deepseek-v4.1-flash-1214:never-stop:compact:redact`,
          },
          {
            title: 'OpenCode (opencode.json)',
            code: `{
  "provider": {
    "wireseal": {
      "npm": "@ai-sdk/openai-compatible",
      "options": {
        "baseURL": "https://api.wireseal.dev/v1",
        "apiKey": "{env:WIRESEAL_API_KEY}"
      },
      "models": {
        "wireseal/never-stop:compact:redact": { "name": "Wireseal Never-Stop" }
      }
    }
  },
  "mcp": {
    "wireseal": {
      "type": "remote",
      "url": "https://api.wireseal.dev/mcp",
      "headers": { "Authorization": "Bearer {env:WIRESEAL_API_KEY}" }
    }
  }
}`,
          },
        ],
      },
      {
        stepNumber: 4,
        title: 'Verify compaction savings and receipt headers',
        description:
          'Every response returns X-Wireseal-Compacted-Chars, X-Wireseal-Compacted-Ratio, X-Wireseal-Cache-Read-Tokens, and X-Wireseal-Receipt-Id so you can verify exact quota savings and model authenticity.',
      },
    ],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'deepseek/deepseek-v4.1-flash-1017',
      'z-ai/glm-5.3:free',
      'google/gemma-4-31b-it:free',
      'qwen/qwen3.8-27b',
      'cohere/north-mini-code-1.0',
    ],
    safetyTips: [
      {
        modifier: ':compact',
        title: 'Stretch free TPM/TPD quotas across long agent sessions',
        detail:
          'Cline and Roo Code pass huge tool-output transcripts on every turn. :compact heuristically collapses repeated stack frames, whitespace floods, oversized inline blobs, and stale tool payloads (>4,000 chars) while keeping system prompts, code blocks, and recent turns intact.',
      },
      {
        modifier: ':never-stop',
        title: 'Automatic 402/429 cross-provider pool rotation',
        detail:
          'If Groq or OpenRouter hits a per-minute limit mid-loop, :never-stop immediately switches to another healthy zero-card provider and reports X-Wireseal-Failover-Count.',
      },
      {
        modifier: ':redact',
        title: 'Zero-storage secret scrubbing before agent egress',
        detail:
          'Autonomous agents frequently grep files containing credentials. :redact masks secrets in RAM before upstream calls and unmasks outputs locally.',
      },
      {
        modifier: ':zdr',
        title: 'Fail-closed HTTP 422 for client & private repos',
        detail:
          'Combine :zdr with :compact and :redact (wireseal/never-stop:zdr:compact:redact) to guarantee zero prompt training or retention across your agent runs.',
      },
    ],
    faqs: [
      {
        question: 'How does :compact stretch free API quotas in Cline, Roo Code, and OpenCode?',
        answer:
          'Coding agents repeatedly resend long terminal outputs, stack traces, and older tool results. Wireseal’s :compact modifier collapses duplicate frames, redundant blank lines, and oversized stale tool payloads at the edge before forwarding upstream, reducing input tokens without breaking code indentation.',
      },
      {
        question: 'What tools does Wireseal’s Streamable HTTP MCP server expose?',
        answer:
          'Connecting https://api.wireseal.dev/mcp (JSON-RPC 2.0 Streamable HTTP with OAuth 2.1 or Bearer wsl_live_ auth) gives coding agents live catalog lookup across the live model catalog, Ed25519 receipt verification, and authenticated BYOK inference tools.',
      },
      {
        question: 'Does Wireseal protect coding agents from tool-call injection?',
        answer:
          'Yes. Wireseal’s Anti-StealC tool-call firewall checks every tool invocation returned by upstream models against the exact tool schema declared by Cline, OpenCode, or Roo Code, rejecting undeclared tool calls before execution.',
      },
    ],
  },
  {
    slug: 'zero-data-retention-free-llm-api',
    shortTitle: 'Zero Data Retention (ZDR) Free LLMs',
    categoryBadge: 'Privacy & Compliance',
    title: 'Zero Data Retention (ZDR) Free LLM APIs',
    metaDescription:
      'Free Zero Data Retention (ZDR) LLM APIs: zero-card ZDR providers, fail-closed :zdr HTTP 422, RAM-only :redact & Ed25519 proof receipts.',
    headline: 'Zero Data Retention (ZDR) Free LLM APIs (Fail-Closed Guide)',
    targetKeywords: [
      'Zero Data Retention free LLM API',
      'ZDR AI API no training',
      'fail-closed ZDR HTTP 422',
      'private free LLM API no logging',
    ],
    tldr: `Most free AI tiers train on or retain user prompts — and many gateways silently fall back to non-ZDR providers when a private pool rate-limits. Wireseal audits ${LIVE_STATS.zdrProviders.length} truly $0.00 zero-card ZDR providers (out of ${LIVE_STATS.providerCount} total) and enforces fail-closed :zdr routing: if zero ZDR routes are available, Wireseal returns HTTP 422 (zdr_route_unavailable) instead of leaking prompts. Pair :zdr with RAM-only :redact secret scrubbing and verify X-Wireseal-Zdr-Enforced: true inside Ed25519 receipts compacted every 15 min into a C2SP Merkle log.`,
    quickSpecs: [
      {
        label: 'Verified ZDR Providers',
        value: `${LIVE_STATS.zdrProviders.length} Zero-Card Pools`,
        detail: `Filtered out of ${LIVE_STATS.providerCount} audited providers`,
      },
      {
        label: 'Fail-Closed Behavior',
        value: 'HTTP 422',
        detail: 'zdr_route_unavailable · never leaks',
        mono: true,
      },
      {
        label: 'Secret Scrubbing',
        value: ':redact (RAM-Only)',
        detail: 'Zero storage · reversible SSE unmask',
        mono: true,
      },
      {
        label: 'Compliance Proof',
        value: 'Ed25519 + 15 min C2SP',
        detail: 'Digest-only receipts (0 prompt text)',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Connect one or more verified Zero Data Retention (ZDR) free providers',
        description: `Wireseal classifies every upstream route as zdr, upstream-logs-no-train, or upstream-trains. Connect any of the ${LIVE_STATS.zdrProviders.length} ZDR providers listed below in /keys — such as OpenRouter Free (1-Click OAuth ZDR routes), Cloudflare Workers AI (10,000 Neurons/day ZDR), Groq Free (ensure data logging is disabled in Groq Data Controls at https://console.groq.com/settings/data-controls), Munito EU ZDR (1M TPD on DeepSeek V4.1 Flash), Vaaya AI, CLōD, TokenRouter, Merkium EU Lab, or Synap402 US ZDR.`,
      },
      {
        stepNumber: 2,
        title: 'Enforce fail-closed :zdr on every request (or Scoped Virtual Key)',
        description:
          'Append :zdr to any model slug, pass header X-Wireseal-Zdr-Only: true, or toggle "ZDR-Only" on a Scoped Virtual Key in /keys. If a requested model has zero connected ZDR routes (or if you accidentally combine :zdr with :online web search), Wireseal fails closed with HTTP 422 and never sends a single byte upstream.',
        codeTitle: 'cURL — Fail-closed :zdr + RAM-only :redact request',
        code: `curl -i https://api.wireseal.dev/v1/chat/completions \\
  -H "Authorization: Bearer wsl_live_YOUR_KEY" \\
  -H "X-Wireseal-Persist-Receipt: true" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "deepseek/deepseek-v4.1-flash-1214:zdr:redact:never-stop",
    "messages": [
      {"role": "user", "content": "Audit token sk_live_demo12345 in auth.ts"}
    ]
  }'
# Response headers confirm zero-retention & scrubbing:
# X-Wireseal-Zdr-Enforced: true
# X-Wireseal-Redacted-Count: 1
# X-Wireseal-Receipt-Id: rcpt_...`,
      },
      {
        stepNumber: 3,
        title: 'Verify zero-retention & digest-only Ed25519 receipts offline',
        description:
          'Wireseal never logs or stores raw prompts or completions — persisted receipts store SHA-256 digests, upstream provider ID, served model slug, and ZDR enforcement status for 7 days and compact every 15 minutes into an RFC 6962 C2SP Merkle transparency log.',
        codeTitle: 'Terminal — Independent cryptographic audit',
        code: `# Verify Ed25519 receipt signature against /.well-known/wireseal-jwks.json
npx wireseal-verify receipt <RECEIPT_ID>

# Verify RFC 6962 C2SP Merkle tree consistency (split-view check)
npx wireseal-verify log-verify`,
      },
    ],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'deepseek/deepseek-v4.1-flash-1017',
      'qwen/qwen3.8-27b',
      'google/gemma-4-31b-it:free',
      'merkium/charon-1.2',
      'google/gemma-4-26b-a4b-it:free',
    ],
    showZdrProvidersTable: true,
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Strict HTTP 422 fail-closed guarantee',
        detail:
          'When :zdr is active, Wireseal excludes every upstream-logs-no-train and upstream-trains provider before routing and returns HTTP 422 (zdr_route_unavailable) if no ZDR candidate remains.',
      },
      {
        modifier: ':redact',
        title: 'Defense-in-depth RAM-only PII & secret shield',
        detail:
          'Even on ZDR providers, :redact strips API keys, JWTs, PEM keys, DB URIs, and emails in edge memory before upstream egress and can run in irreversible mode via X-Wireseal-Redact-Mode: one-way.',
      },
      {
        modifier: ':cache & :online',
        title: 'Automatic privacy isolation on edge modifiers',
        detail:
          'Wireseal strictly bypasses :cache on all :zdr and :redact requests (zero shared edge storage) and rejects :zdr + :online with HTTP 422 (zdr_online_conflict) so prompts cannot leak to web search engines.',
      },
      {
        modifier: ':never-stop',
        title: 'ZDR-filtered cross-provider failover',
        detail:
          'Combining :zdr:never-stop cascades exclusively across your ZDR-eligible pools (for example Munito EU ZDR → TokenRouter → OpenRouter ZDR → Groq → Cloudflare AI) and never drops into non-ZDR fallback tiers.',
      },
    ],
    faqs: [
      {
        question: 'What happens if I pass :zdr on a model with no ZDR free provider?',
        answer:
          'Wireseal fails closed with HTTP 422 (code: zdr_route_unavailable) without transmitting your prompt to any upstream provider. Combining :zdr with :online also fails closed with HTTP 422 (zdr_online_conflict).',
      },
      {
        question: 'Does Wireseal itself log my prompts or store redacted secrets?',
        answer:
          'No. Wireseal enforces zero prompt logging. Reversible :redact masks live strictly in volatile Worker request memory for the duration of the HTTP/SSE request, and optional 7-day Ed25519 receipts store cryptographic SHA-256 digests only.',
      },
      {
        question: 'Which free zero-card providers support Zero Data Retention?',
        answer: `Wireseal verifies ${LIVE_STATS.zdrProviders.length} zero-card ZDR providers: ${LIVE_STATS.zdrProviders.map((p) => p.name).join(', ')}. Every ZDR route is individually audited in packages/shared and enforced at the edge (for Groq Free, confirm data logging is disabled in Groq Data Controls at https://console.groq.com/settings/data-controls).`,
      },
    ],
  },
];

export function getComparePageBySlug(slug: string): ComparePageData | undefined {
  return COMPARE_PAGES.find((page) => page.slug === slug);
}

export function getGuidePageBySlug(slug: string): GuidePageData | undefined {
  return GUIDE_PAGES.find((page) => page.slug === slug);
}
