// SPDX-License-Identifier: AGPL-3.0-only
import {
  COMPARE_PAGES,
  getLiveCatalogStats,
  type ComparePageData,
  type ComparisonRow,
  type ComparisonStat,
  type SeoFaqItem,
} from '@/lib/seo-guides-data';

export interface CompareEntry extends Omit<ComparePageData, 'slug'> {
  readonly slug: string;
  readonly primarySource?: {
    readonly label: string;
    readonly url: string;
  };
}

const LIVE_STATS = getLiveCatalogStats();

export const COMPARE_SOURCE_URLS: Readonly<
  Record<string, { readonly label: string; readonly url: string }>
> = {
  'openrouter-vs-wireseal': {
    label: 'OpenRouter Official Fees & BYOK Documentation',
    url: 'https://openrouter.ai/docs/faq#credits-and-fees',
  },
  'litellm-vs-wireseal': {
    label: 'LiteLLM Official Proxy & Enterprise Documentation',
    url: 'https://docs.litellm.ai/docs/proxy/quick_start',
  },
  'requesty-vs-wireseal': {
    label: 'Requesty Official Platform Documentation',
    url: 'https://docs.requesty.ai/',
  },
  'portkey-vs-wireseal': {
    label: 'Portkey Official Pricing & Enterprise Plans',
    url: 'https://portkey.ai/docs',
  },
  'cloudflare-ai-gateway-vs-wireseal': {
    label: 'Cloudflare AI Gateway Official Documentation',
    url: 'https://developers.cloudflare.com/ai-gateway/',
  },
  'vercel-ai-gateway-vs-wireseal': {
    label: 'Vercel AI Gateway Official Documentation',
    url: 'https://vercel.com/docs/ai-gateway',
  },
  'helicone-vs-wireseal': {
    label: 'Helicone Official AI Gateway & Observability Docs',
    url: 'https://docs.helicone.ai/',
  },
  'kilo-gateway-vs-wireseal': {
    label: 'Kilo Gateway Official Documentation',
    url: 'https://kilo.ai/docs',
  },
  'one-api-vs-wireseal': {
    label: 'One API Open-Source Repository',
    url: 'https://github.com/songquanpeng/one-api',
  },
  'bifrost-vs-wireseal': {
    label: 'Bifrost (Maxim AI) Open-Source Gateway Repository',
    url: 'https://github.com/maximhq/bifrost',
  },
};

const EXTENDED_COMPARE_PAGES: readonly CompareEntry[] = [
  {
    slug: 'cloudflare-ai-gateway-vs-wireseal',
    competitor: 'Cloudflare AI Gateway',
    competitorCategory: 'Cloudflare Edge Proxy & Observability Layer',
    title: 'Wireseal vs Cloudflare AI Gateway — Verified Free Routing',
    metaDescription:
      'Compare Wireseal vs Cloudflare AI Gateway across zero-card free pool stacking, 1-Click OAuth, Ed25519 Merkle receipts, :redact secret scrubbing & ZDR.',
    headline: 'Wireseal vs Cloudflare AI Gateway',
    targetKeywords: [
      'Cloudflare AI Gateway alternative',
      'Cloudflare AI Gateway vs Wireseal',
      'free Cloudflare AI gateway',
      'verified AI gateway Cloudflare Workers',
    ],
    verdictSummary:
      'Cloudflare AI Gateway is an edge proxy on your Cloudflare account focused on request logging, caching, rate limiting, and DLP across your existing paid or free keys. Wireseal runs on Cloudflare Workers too, but adds pre-audited zero-card recurring free pools with 1-Click OAuth (including Cloudflare Workers AI itself), automatic cross-provider :never-stop failover, Ed25519 receipts compacted into an RFC 6962 C2SP Merkle log, fail-closed :zdr (HTTP 422), and RAM-only :redact secret scrubbing.',
    tldrStats: [
      {
        label: 'Curated Free Pools',
        wiresealValue: `${LIVE_STATS.providerCount} zero-card pools + OAuth`,
        competitorValue: 'Bring your own configured keys',
      },
      {
        label: 'Cryptographic Receipts',
        wiresealValue: 'Ed25519 + 15 min C2SP Merkle',
        competitorValue: 'Dashboard request logs only',
      },
      {
        label: 'Privacy & Redaction',
        wiresealValue: 'Fail-closed :zdr (422) + :redact',
        competitorValue: 'Cloudflare DLP / Guardrails',
      },
      {
        label: 'BYOK Markup & Cost',
        wiresealValue: '$0.00 · 0% markup (Dec 2026 policy)',
        competitorValue: 'Free core · paid logs/DLP tiers',
      },
    ] satisfies readonly ComparisonStat[],
    masterSummary: {
      pricingModel: 'Free core proxy + paid log/DLP tiers',
      byokFee: '0% proxy (Cloudflare account required)',
      freeTierCeiling: 'BYOK only (Workers AI 10K Neurons/day)',
      cryptoReceipts: 'No',
      privacyModifiers: 'Cloudflare DLP / Guardrails',
      bestFor: 'Cloudflare-native analytics, logging & DLP for paid keys',
    },
    comparisonRows: [
      {
        feature: 'Zero-Card Free Pool Stacking',
        wireseal: `${LIVE_STATS.providerCount} pre-verified zero-card providers (${LIVE_STATS.oauthProviders.length} 1-Click OAuth, incl. Cloudflare Workers AI 10K Neurons/day ZDR)`,
        competitor: 'Generic proxy; you provision, rotate, and wire every upstream account manually',
        note: 'Connect Cloudflare Workers AI via 1-Click OAuth inside Wireseal /keys to combine it with every other free pool.',
      },
      {
        feature: 'Cross-Provider Failover',
        wireseal: 'Deterministic :never-stop cascade on HTTP 402/429 + live telemetry routing (/observatory)',
        competitor: 'Universal Endpoint fallback arrays configured per-request in JSON headers',
      },
      {
        feature: 'Cryptographic Model Verification',
        wireseal: 'Per-response Ed25519 receipts + 15 min RFC 6962 C2SP Merkle log + offline npx wireseal-verify',
        competitor: 'Standard analytics & stored payload logs; no cryptographic proof of served model',
      },
      {
        feature: 'Prompt Logging & Privacy Posture',
        wireseal: 'Zero prompt logging by default; fail-closed :zdr (HTTP 422) + RAM-only reversible :redact',
        competitor: 'Optional persistent request/response logging in Cloudflare dashboard (configurable retention)',
      },
      {
        feature: 'Protocol & Agent Surface',
        wireseal: 'OpenAI Chat/Responses, Anthropic /v1/messages, Streamable HTTP MCP (/mcp), /v1/decisions, Multimodal',
        competitor: 'Universal OpenAI-compatible proxy + provider-specific passthrough endpoints',
      },
      {
        feature: 'Open Source & Self-Hosting',
        wireseal: 'AGPL-3.0 gateway/web + Apache-2.0 SDKs & CLI; self-hostable on Cloudflare Workers Free + Neon Free',
        competitor: 'Closed-source Cloudflare managed service',
      },
    ] satisfies readonly ComparisonRow[],
    whenChooseWireseal: [
      'You want instant access to audited recurring zero-card free pools with 1-Click OAuth and zero manual fallback YAML.',
      'You want zero prompt storage plus fail-closed :zdr (HTTP 422), RAM-only :redact secret scrubbing, and :compact context trimming.',
      'You need cryptographic proof against silent model swaps via Ed25519 signatures and RFC 6962 C2SP Merkle logs.',
      'You want native Anthropic /v1/messages for Claude Code and Streamable HTTP MCP out of the box.',
    ],
    whenChooseCompetitor: [
      'Your entire infrastructure is standardized on Cloudflare Enterprise and you want centralized prompt log retention, cost analytics, and Cloudflare Guardrails inside the Cloudflare dashboard.',
      'You primarily route paid OpenAI, Anthropic, or AWS Bedrock contracts and want a closed-source managed proxy inside your Cloudflare account.',
      'Note: Wireseal integrates Cloudflare Workers AI directly via 1-Click OAuth so its 10,000 Neurons/day ZDR tier becomes one pool in your Wireseal failover chain.',
    ],
    migrationTitle: 'Switching from Cloudflare AI Gateway Universal URL to Wireseal',
    migrationNote:
      'Keep using Cloudflare Workers AI free ZDR Neurons while unlocking cross-provider :never-stop failover and Ed25519 receipts.',
    migrationBeforeLabel: 'Before (Cloudflare AI Gateway single-account proxy)',
    migrationBeforeCode: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "https://gateway.ai.cloudflare.com/v1/ACCOUNT_ID/GATEWAY_ID/compat",
  apiKey: process.env.CF_AIG_TOKEN,
});

const res = await client.chat.completions.create({
  model: "workers-ai/@cf/qwen/qwen3.8-27b",
  messages: [{ role: "user", content: "Summarize this diff." }],
});`,
    migrationAfterLabel: 'After (Wireseal — Cloudflare Workers AI OAuth + stacked free pools)',
    migrationAfterCode: `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { zdr: true, neverStop: true, redact: true },
  defaultProviderRouting: { order: ["cloudflare-workers-ai", "groq", "openrouter"] },
});

const { data, meta } = await client.chat.completions.create({
  model: "qwen/qwen3.8-27b",
  messages: [{ role: "user", content: "Summarize this diff." }],
});
console.log(meta.receiptId, meta.servedProvider);`,
    faqs: [
      {
        question: 'Can I still use Cloudflare Workers AI free tier through Wireseal?',
        answer:
          'Yes. Wireseal supports 1-Click Cloudflare OAuth (and BYOK accountId:apiToken) on your own Cloudflare account, giving you 10,000 ZDR Neurons/day stacked alongside other zero-card providers with 0% markup. When stacking Groq Free in ZDR chains, confirm data logging is disabled in Groq Data Controls (https://console.groq.com/settings/data-controls).',
      },
      {
        question: 'Does Wireseal run on Cloudflare Workers too?',
        answer:
          'Yes. Wireseal is an open-source Hono gateway running on Cloudflare Workers with Durable Object quota coordination and Cloudflare Edge Cache (:cache), so you get global edge latency without prompt-log retention.',
      },
      {
        question: 'When should I choose Cloudflare AI Gateway instead of Wireseal?',
        answer:
          'Choose Cloudflare AI Gateway when you want Cloudflare-hosted prompt logging, enterprise DLP policies, and unified dashboards for paid OpenAI/Anthropic/Bedrock spend inside an existing Cloudflare Enterprise org.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'vercel-ai-gateway-vs-wireseal',
    competitor: 'Vercel AI Gateway',
    competitorCategory: 'Managed Vercel Platform AI Router',
    title: 'Wireseal vs Vercel AI Gateway — 0% Free AI SDK Router',
    metaDescription:
      'Compare Wireseal vs Vercel AI Gateway for Next.js & Vercel AI SDK apps: zero-card recurring free tiers, @wireseal/ai-sdk-provider, Ed25519 receipts & ZDR.',
    headline: 'Wireseal vs Vercel AI Gateway',
    targetKeywords: [
      'Vercel AI Gateway alternative',
      'Vercel AI Gateway vs Wireseal',
      'free Vercel AI SDK provider',
      'zero card Next.js AI gateway',
    ],
    verdictSummary:
      'Vercel AI Gateway gives Vercel-hosted projects OIDC authentication and unified paid credit billing across commercial labs with zero markup on list token rates. Wireseal focuses on verified $0.00 recurring zero-card free pools (As of Dec 2026, $0.00 with 0% BYOK markup; advance notice provided before any fee policy change), ships a first-class @wireseal/ai-sdk-provider for Vercel AI SDK, and adds Ed25519 receipts compacted every 15 min into a C2SP Merkle log, fail-closed :zdr (HTTP 422), RAM-only :redact, and :compact.',
    tldrStats: [
      {
        label: 'Recurring $0 Free Pools',
        wiresealValue: `${LIVE_STATS.providerCount} zero-card pools + failover`,
        competitorValue: 'Paid credits / BYOK (card/billing)',
      },
      {
        label: 'Vercel AI SDK Support',
        wiresealValue: '@wireseal/ai-sdk-provider',
        competitorValue: 'Native Vercel AI SDK gateway',
      },
      {
        label: 'Cryptographic Receipts',
        wiresealValue: 'Ed25519 + 15 min C2SP Merkle',
        competitorValue: 'Observability traces only',
      },
      {
        label: 'Platform Lock-In',
        wiresealValue: 'Open-source · any runtime/edge',
        competitorValue: 'Best inside Vercel projects',
      },
    ] satisfies readonly ComparisonStat[],
    masterSummary: {
      pricingModel: 'Unified paid token billing + Vercel OIDC',
      byokFee: '0% pass-through (Vercel account)',
      freeTierCeiling: 'Limited promo credit / BYOK only',
      cryptoReceipts: 'No',
      privacyModifiers: 'Provider ZDR routing config',
      bestFor: 'Vercel-hosted apps paying for commercial models via one bill',
    },
    comparisonRows: [
      {
        feature: 'Truly $0.00 Zero-Card Inference',
        wireseal: `${LIVE_STATS.providerCount} recurring zero-card providers (${LIVE_STATS.totalModels} verified models) with automatic :never-stop failover`,
        competitor: 'Designed primarily for prepaid commercial model usage on Vercel billing or your own paid keys',
      },
      {
        feature: 'Vercel AI SDK Integration',
        wireseal: 'Native @wireseal/ai-sdk-provider + @wireseal/sdk/ai-sdk returning per-call receipt metadata',
        competitor: 'First-party gateway built directly into Vercel AI SDK (`gateway("provider/model")`)',
      },
      {
        feature: 'Cryptographic Verification',
        wireseal: 'Per-response Ed25519 signatures + RFC 6962 C2SP Merkle log + offline npx wireseal-verify',
        competitor: 'Vercel dashboard telemetry and spend tracking; no cryptographic receipts',
      },
      {
        feature: 'Inline Privacy & Context Modifiers',
        wireseal: 'Fail-closed :zdr (HTTP 422), RAM-only reversible :redact, :compact, :cache ($0 edge), :online',
        competitor: 'Provider routing preferences and Vercel Firewall / OIDC project controls',
      },
      {
        feature: 'Multi-Protocol Support',
        wireseal: 'OpenAI Chat/Responses, Anthropic /v1/messages (Claude Code), Streamable HTTP MCP, /v1/decisions, Multimodal',
        competitor: 'OpenAI-compatible & Vercel AI SDK model routing',
      },
      {
        feature: 'Open Source & Portability',
        wireseal: 'AGPL-3.0 server + Apache-2.0 SDKs; works from Cloudflare Workers, Vercel, Node, Python, or IDEs',
        competitor: 'Closed-source managed Vercel platform feature',
      },
    ] satisfies readonly ComparisonRow[],
    whenChooseWireseal: [
      'You are building Next.js or AI SDK apps and want recurring $0.00 zero-card inference instead of paying token bills or risking trial expiration.',
      'You want cryptographic Ed25519 receipts, fail-closed :zdr (HTTP 422), and RAM-only :redact secret scrubbing inside Vercel AI SDK calls.',
      'You want one gateway key that works identically across Next.js, Python, Claude Code, Cursor, and MCP hosts.',
      'You want an open-source, self-hostable gateway with zero vendor lock-in.',
    ],
    whenChooseCompetitor: [
      'Your app is deployed on Vercel and you want zero-API-key OIDC authentication with consolidated commercial billing for paid OpenAI, Anthropic, and Google Vertex tiers.',
      'You prefer turnkey spend tracking directly inside the Vercel team dashboard alongside Fluid Compute and deployment previews.',
    ],
    migrationTitle: 'Using Wireseal Directly Inside Vercel AI SDK',
    migrationNote:
      'Swap the gateway model provider to @wireseal/ai-sdk-provider to get zero-card failover, :redact secret scrubbing, and per-call Ed25519 receipt metadata.',
    migrationBeforeLabel: 'Before (Vercel AI Gateway — paid credit balance)',
    migrationBeforeCode: `import { generateText } from "ai";

const { text } = await generateText({
  model: "deepseek/deepseek-v4.1-flash",
  prompt: "Generate release notes from this commit log.",
});`,
    migrationAfterLabel: 'After (Wireseal — @wireseal/ai-sdk-provider, $0 recurring + Ed25519)',
    migrationAfterCode: `import { generateText } from "ai";
import { createWiresealProvider } from "@wireseal/ai-sdk-provider";

const wireseal = createWiresealProvider({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { neverStop: true, redact: true },
});

const { text, providerMetadata } = await generateText({
  model: wireseal("deepseek/deepseek-v4.1-flash-1214"),
  prompt: "Generate release notes from this commit log.",
});
console.log(text, providerMetadata?.wireseal);`,
    faqs: [
      {
        question: 'Does Wireseal work cleanly with Next.js and Vercel AI SDK?',
        answer:
          'Yes. Wireseal provides @wireseal/ai-sdk-provider (and @wireseal/sdk/ai-sdk) so generateText, streamText, and generateObject work out of the box with per-call Ed25519 receipt metadata, strict json_schema auto-repair, and :never-stop failover.',
      },
      {
        question: 'Does Wireseal require deploying on Cloudflare Workers to use it from Vercel?',
        answer:
          'No. Your Vercel Functions or Next.js Route Handlers simply call https://api.wireseal.dev/v1 over HTTPS with your wsl_live_ key.',
      },
      {
        question: 'When is Vercel AI Gateway a better fit than Wireseal?',
        answer:
          'Choose Vercel AI Gateway when you want OIDC-authenticated access to paid proprietary models consolidated onto your existing Vercel invoice.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'helicone-vs-wireseal',
    competitor: 'Helicone',
    competitorCategory: 'Open-Source LLM Observability & Proxy Platform',
    title: 'Wireseal vs Helicone — Zero-Logging Free AI Gateway',
    metaDescription:
      'Compare Wireseal vs Helicone: zero-prompt-logging privacy, curated zero-card free pools, Ed25519 Merkle receipts vs full LLM observability & prompt tracing.',
    headline: 'Wireseal vs Helicone',
    targetKeywords: [
      'Helicone alternative',
      'Helicone vs Wireseal',
      'zero prompt logging AI gateway',
      'free LLM gateway vs observability proxy',
    ],
    verdictSummary:
      'Helicone excels at LLM observability, prompt/completion logging, cost analytics, sessions, and evaluations across paid API keys. Wireseal solves the opposite problem: zero-prompt-logging edge routing across recurring zero-card free providers at $0.00 and 0% BYOK markup, with fail-closed :zdr (HTTP 422), RAM-only :redact secret scrubbing, and Ed25519 + C2SP Merkle authenticity receipts. You can even pair them via Wireseal’s opt-in non-PII Helicone broadcast hook.',
    tldrStats: [
      {
        label: 'Prompt Storage Model',
        wiresealValue: 'Zero prompt logging (digest-only)',
        competitorValue: 'Full prompt/completion trace store',
      },
      {
        label: 'Curated Free Pools',
        wiresealValue: `${LIVE_STATS.providerCount} zero-card pools + OAuth`,
        competitorValue: 'BYOK proxy for your paid/free keys',
      },
      {
        label: 'Authenticity Proofs',
        wiresealValue: 'Ed25519 + 15 min C2SP Merkle',
        competitorValue: 'Trace logs & eval scores',
      },
      {
        label: 'Observability & Evals',
        wiresealValue: '30d non-PII usage + OTLP/Helicone push',
        competitorValue: 'Rich prompt traces, evals & sessions',
      },
    ] satisfies readonly ComparisonStat[],
    masterSummary: {
      pricingModel: 'OSS core + request-tiered SaaS plans',
      byokFee: '0% proxy (tiered log volume pricing)',
      freeTierCeiling: 'BYOK only (free log tier)',
      cryptoReceipts: 'No',
      privacyModifiers: 'Prompt redaction / masking add-ons',
      bestFor: 'Full prompt/completion tracing, evaluations & team cost analytics',
    },
    comparisonRows: [
      {
        feature: 'Core Architectural Focus',
        wireseal: 'Zero-card free-tier stacking, failover, fail-closed ZDR, and cryptographic response verification',
        competitor: 'End-to-end LLM observability, request replay, prompt versioning, and evaluation datasets',
      },
      {
        feature: 'Prompt & Completion Logging',
        wireseal: 'Strictly zero prompt/completion storage; 7-day receipts store SHA-256 digests only',
        competitor: 'Stores full request/response payloads in ClickHouse/Postgres for debugging & replay',
        note: 'Choose Helicone when debugging requires inspecting raw prompt/completion transcripts.',
      },
      {
        feature: 'Zero-Card Recurring Free Catalog',
        wireseal: `${LIVE_STATS.providerCount} audited zero-card providers (${LIVE_STATS.totalModels} verified models) with 1-Click OAuth & :never-stop`,
        competitor: 'AI Gateway & proxy layer over your own configured provider keys',
      },
      {
        feature: 'Cryptographic Verification',
        wireseal: 'Ed25519 per-response signature + 15 min RFC 6962 C2SP Merkle log + offline CLI audit',
        competitor: 'Standard request telemetry; no cryptographic non-substitution proofs',
      },
      {
        feature: 'Edge Modifiers & Safety',
        wireseal: ':zdr (HTTP 422), :redact (RAM-only reversible), :compact, :cache ($0 edge), Anti-StealC tool firewall',
        competitor: 'Response caching, rate limiting, prompt security, and gateway fallbacks',
      },
      {
        feature: 'Can They Work Together?',
        wireseal: 'Yes — Wireseal supports opt-in non-PII metadata export to Helicone / OTLP via ctx.waitUntil()',
        competitor: 'Accepts async trace/telemetry ingestion via Helicone API',
      },
    ] satisfies readonly ComparisonRow[],
    whenChooseWireseal: [
      'Your security policy forbids storing raw prompts or completions on a third-party observability SaaS.',
      'You want recurring $0.00 zero-card free models stacked automatically behind one wsl_live_ key with :never-stop failover.',
      'You need cryptographic proof (Ed25519 + C2SP Merkle log) that an upstream provider served the exact requested model.',
      'You want built-in RAM-only :redact secret scrubbing and :compact token trimming on coding agents.',
    ],
    whenChooseCompetitor: [
      'You need full prompt/completion trace storage, session replay, prompt experiments, and human/LLM evaluation workflows.',
      'You are managing large paid OpenAI/Anthropic budgets and want Helicone’s ClickHouse-backed cost attribution dashboards.',
    ],
    migrationTitle: 'Moving from Helicone Proxy Headers to Zero-Logging Wireseal',
    migrationNote:
      'Replace Helicone proxy headers with a single Wireseal wsl_live_ key, and optionally enable non-PII Helicone telemetry export in /keys.',
    migrationBeforeLabel: 'Before (Helicone logging proxy)',
    migrationBeforeCode: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "https://oai.helicone.ai/v1",
  apiKey: process.env.OPENAI_API_KEY,
  defaultHeaders: {
    "Helicone-Auth": \`Bearer \${process.env.HELICONE_API_KEY}\`,
  },
});`,
    migrationAfterLabel: 'After (Wireseal — zero prompt storage, free pools, Ed25519 receipts)',
    migrationAfterCode: `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { neverStop: true, zdr: true, redact: true },
});

const { data, meta } = await client.chat.completions.create({
  model: "deepseek/deepseek-v4.1-flash-1214",
  messages: [{ role: "user", content: "Explain SHA-256 digest receipts." }],
});
console.log(meta.receiptId, meta.zdrEnforced);`,
    faqs: [
      {
        question: 'Does Wireseal log prompts like Helicone?',
        answer:
          'No. Wireseal enforces zero prompt and completion logging. Even persisted Ed25519 receipts store cryptographic SHA-256 digests, token counts, provider IDs, and latency only.',
      },
      {
        question: 'Can I send Wireseal telemetry to Helicone without losing zero-card failover?',
        answer:
          'Yes. Wireseal supports opt-in non-PII trace broadcast via background ctx.waitUntil() hooks (including OTLP, Helicone, Langfuse, PostHog, and webhooks) so you get zero added latency.',
      },
      {
        question: 'When is Helicone the better standalone tool?',
        answer:
          'Helicone is better when your team needs persistent prompt/response transcript storage, prompt diffing, and dataset evaluation pipelines across commercial LLM spend.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'kilo-gateway-vs-wireseal',
    competitor: 'Kilo Gateway',
    competitorCategory: 'IDE-Integrated AI Gateway & Model Router',
    title: 'Wireseal vs Kilo Gateway — Multi-Pool Free Stacking',
    metaDescription:
      'Compare Wireseal vs Kilo Gateway: connect Kilo Gateway via 1-Click OAuth inside Wireseal to stack all zero-card free pools with Ed25519 receipts & :zdr.',
    headline: 'Wireseal vs Kilo Gateway',
    targetKeywords: [
      'Kilo Gateway vs Wireseal',
      'Kilo Gateway alternative',
      'Kilo Code free API gateway',
      'stack Kilo Gateway free models',
    ],
    verdictSummary:
      'Kilo Gateway offers fast OAuth 2.1 CIMD onboarding and convenient paid-plus-free routing built for Kilo Code users. Wireseal actually integrates Kilo Gateway as one of its 1-Click OAuth 2.1 CIMD pools, letting you stack Kilo’s free allowance alongside OpenRouter, Cloudflare Workers AI, Kado, Groq, Google AI Studio, and Munito under :never-stop failover, while adding Ed25519 + C2SP Merkle verification, fail-closed :zdr (HTTP 422), and RAM-only :redact.',
    tldrStats: [
      {
        label: 'Free Pool Redundancy',
        wiresealValue: `${LIVE_STATS.providerCount} stacked pools (incl. Kilo)`,
        competitorValue: 'Single Kilo Gateway free allowance',
      },
      {
        label: 'OAuth Onboarding',
        wiresealValue: `${LIVE_STATS.oauthProviders.length} 1-Click OAuth (incl. Kilo CIMD)`,
        competitorValue: 'Kilo OAuth 2.1 CIMD / PAT',
      },
      {
        label: 'Zero Data Retention',
        wiresealValue: 'Fail-closed :zdr (HTTP 422)',
        competitorValue: 'Free tier trains / upstream policies',
      },
      {
        label: 'Cryptographic Proofs',
        wiresealValue: 'Ed25519 + 15 min C2SP Merkle',
        competitorValue: 'Standard API responses',
      },
    ] satisfies readonly ComparisonStat[],
    masterSummary: {
      pricingModel: 'Prepaid credits + free model allowance',
      byokFee: '0% free tier / credit wallet for paid',
      freeTierCeiling: 'Per-account free allowance (trains)',
      cryptoReceipts: 'No',
      privacyModifiers: 'Standard provider policies',
      bestFor: 'Turnkey Kilo Code extension integration with paid credit top-ups',
    },
    comparisonRows: [
      {
        feature: 'Zero-Card Multi-Pool Failover',
        wireseal: `Connects Kilo Gateway via 1-Click OAuth 2.1 CIMD and fails over across ${LIVE_STATS.providerCount} zero-card pools via :never-stop`,
        competitor: 'Single gateway pool; rate limits stop execution until reset or credit top-up',
      },
      {
        feature: 'Privacy & Zero Data Retention',
        wireseal: `Audits Kilo’s free tier transparently as upstream-trains and provides ${LIVE_STATS.zdrProviders.length} strict ZDR pools enforced via :zdr (HTTP 422)`,
        competitor: 'Free models follow upstream non-ZDR data policies without fail-closed :zdr enforcement',
      },
      {
        feature: 'Cryptographic Authenticity',
        wireseal: 'Ed25519 receipt on every reply + 15 min RFC 6962 C2SP Merkle log + offline npx wireseal-verify',
        competitor: 'No cryptographic model attestation or transparency log',
      },
      {
        feature: 'Paid Commercial Model Wallet',
        wireseal: 'Strictly $0.00 recurring zero-card tiers (zero prepaid billing)',
        competitor: 'Built-in credit balance for commercial frontier models inside Kilo Code',
        note: 'Kilo Gateway wins when you want prepaid credits bundled natively inside Kilo Code.',
      },
      {
        feature: 'Edge Coding Safety & Quota Stretching',
        wireseal: 'Anti-StealC tool-call firewall + RAM-only :redact + :compact context compactor + :cache',
        competitor: 'Standard OpenAI-compatible gateway passthrough',
      },
      {
        feature: 'Protocol & Client Reach',
        wireseal: 'Anthropic /v1/messages (Claude Code), OpenAI /v1 (Kilo Code, Cursor, Cline, Codex, Windsurf, Aider), MCP (/mcp)',
        competitor: 'OpenAI-compatible endpoint optimized for Kilo Code',
      },
    ] satisfies readonly ComparisonRow[],
    whenChooseWireseal: [
      'You use Kilo Code (or Cursor, Claude Code, Cline, Codex CLI) and want Kilo’s free tier stacked with dozens of other zero-card pools so 429 limits never stall your session.',
      'You work on private repositories and need fail-closed :zdr (HTTP 422) plus RAM-only :redact secret scrubbing.',
      'You want Ed25519 cryptographic receipts and open-source AGPL/Apache auditability.',
    ],
    whenChooseCompetitor: [
      'You want a single prepaid Kilo credit wallet for paid Anthropic/OpenAI models inside the Kilo Code IDE extension.',
      'Note: You can connect Kilo Gateway in 1 click inside Wireseal /keys and use Kilo Code pointed at https://api.wireseal.dev/v1.',
    ],
    migrationTitle: 'Using Kilo Gateway Inside Wireseal (Best of Both)',
    migrationNote:
      'Click "Connect Kilo Gateway" (1-Click OAuth 2.1 CIMD) in Wireseal /keys, then point Kilo Code to Wireseal with :never-stop:compact:redact.',
    migrationBeforeLabel: 'Before (Kilo Gateway directly — single free pool)',
    migrationBeforeCode: `# Kilo Code → Settings → Providers
API Provider:  Kilo Gateway
Model:         nvidia/nemotron-3-ultra-550b-a55b:free`,
    migrationAfterLabel: 'After (Wireseal — Kilo OAuth + all other zero-card pools + :compact)',
    migrationAfterCode: `# Kilo Code → Settings → Providers
API Provider:  OpenAI Compatible
Base URL:      https://api.wireseal.dev/v1
API Key:       wsl_live_YOUR_KEY
Model ID:      wireseal/never-stop:compact:redact
# Prefer Kilo first, then fail over automatically across OpenRouter/Groq/Cloudflare:
# X-Wireseal-Provider-Order: kilo-gateway,openrouter,groq,cloudflare-workers-ai`,
    faqs: [
      {
        question: 'Does Wireseal integrate with Kilo Gateway via OAuth?',
        answer:
          'Yes. Wireseal publishes an official OAuth 2.1 Client ID Metadata Document (CIMD) at /oauth/kilo-client.json so you can link your Kilo Gateway free tier in one click with automatic rotating token refresh.',
      },
      {
        question: 'Why route Kilo Code through Wireseal instead of Kilo Gateway directly?',
        answer:
          'Routing through Wireseal keeps Kilo Gateway in your pool while adding cross-provider :never-stop failover, :compact prompt compaction, RAM-only :redact secret scrubbing, fail-closed :zdr, and Ed25519 receipts at 0% markup.',
      },
      {
        question: 'Are Kilo Gateway free models Zero Data Retention?',
        answer:
          'Wireseal classifies Kilo Gateway’s free tier as upstream-trains. If you append :zdr or toggle ZDR-Only on your Scoped Virtual Key, Wireseal automatically excludes non-ZDR routes and fails closed with HTTP 422 if no ZDR pool is connected.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'one-api-vs-wireseal',
    competitor: 'One API / New API',
    competitorCategory: 'Self-Hosted Go Multi-Channel Token Distribution Proxy',
    title: 'Wireseal vs One API (New API) — Zero-Ops Edge Gateway',
    metaDescription:
      'Compare Wireseal vs One API / New API: serverless Cloudflare Workers ($0/mo) vs Go/MySQL VPS, curated zero-card free pools, Ed25519 receipts & fail-closed ZDR.',
    headline: 'Wireseal vs One API / New API',
    targetKeywords: [
      'One API alternative',
      'New API vs Wireseal',
      'One API vs Wireseal',
      'serverless AI API aggregator',
    ],
    verdictSummary:
      'One API (and its fork New API) is a self-hosted Go + React distribution server designed for operating multi-user quota portals, top-up redemption codes, and pooled channel reselling on a VPS with MySQL/Postgres and Redis. Wireseal is a zero-ops edge gateway (Cloudflare Workers Free + Neon Free at $0/mo) built around Zero-Operator-AI-Spend, curated zero-card recurring pools, 1-Click OAuth, Ed25519 + C2SP Merkle verification, fail-closed :zdr, and RAM-only :redact.',
    tldrStats: [
      {
        label: 'Infra & Ops Footprint',
        wiresealValue: 'Cloudflare Workers Free ($0/mo)',
        competitorValue: 'Self-hosted Go server + DB + Redis',
      },
      {
        label: 'Key Ownership Model',
        wiresealValue: 'User-owned AES-256-GCM BYOK/OAuth',
        competitorValue: 'Admin-pooled channels & user billing',
      },
      {
        label: 'Authenticity & Anti-Swap',
        wiresealValue: 'Ed25519 + C2SP Merkle + Anti-StealC',
        competitorValue: 'Channel logs (no crypto receipts)',
      },
      {
        label: 'Curated Free Directory',
        wiresealValue: `${LIVE_STATS.providerCount} audited zero-card pools`,
        competitorValue: 'Manual channel setup per provider',
      },
    ] satisfies readonly ComparisonStat[],
    masterSummary: {
      pricingModel: 'OSS self-hosted (VPS + DB cost)',
      byokFee: '0% (operator funds channels/VPS)',
      freeTierCeiling: 'Manual channel aggregation',
      cryptoReceipts: 'No',
      privacyModifiers: 'Channel routing & group ACLs',
      bestFor: 'Self-hosted token reselling portals & pooled team quota billing',
    },
    comparisonRows: [
      {
        feature: 'Deployment & Maintenance',
        wireseal: 'Use api.wireseal.dev at $0 or self-host on Cloudflare Workers Free + Neon Free (~48K req/day at $0/mo)',
        competitor: 'Requires Docker/VPS hosting, SQL database backups, Redis tuning, and manual security patching',
      },
      {
        feature: 'Economics & Compliance Model',
        wireseal: 'Strict Zero-Operator-AI-Spend: every user brings their own 1-Click OAuth or zero-card BYOK vault',
        competitor: 'Designed for operators pooling shared upstream keys and billing/quotating end users',
        note: 'One API / New API is the right tool if you are building a paid internal/external token resale portal.',
      },
      {
        feature: 'Anti-Silent-Swap & Cryptographic Proof',
        wireseal: 'Strict Zero-Silent-Fallback + Ed25519 signed receipts + 15 min RFC 6962 C2SP Merkle log',
        competitor: 'Channel-level model mapping can silently remap slugs without cryptographic disclosure',
      },
      {
        feature: 'Zero-Card Free Ecosystem',
        wireseal: `${LIVE_STATS.providerCount} pre-verified zero-card providers with live reset clocks, OAuth flows, and observatory latency ranking`,
        competitor: 'Empty channel table on install; you manually track endpoints, limits, and broken free tiers',
      },
      {
        feature: 'Edge Privacy & Agent Tooling',
        wireseal: 'Fail-closed :zdr (HTTP 422), RAM-only :redact, :compact, :cache, :online, Streamable HTTP MCP (/mcp)',
        competitor: 'OpenAI/Anthropic/Gemini channel translation, group rate limits, and token recharge UI',
      },
      {
        feature: 'License Transparency',
        wireseal: 'AGPL-3.0-only server/web + Apache-2.0 SDKs, shared types & verify-cli',
        competitor: 'MIT (One API) / AGPL-3.0 (New API)',
      },
    ] satisfies readonly ComparisonRow[],
    whenChooseWireseal: [
      'You want instant $0 edge routing without paying for or securing a Go + MySQL + Redis VPS.',
      'You want curated, audited zero-card free pools with 1-Click OAuth and zero-operator-spend compliance.',
      'You need cryptographic proof (Ed25519 + C2SP Merkle log) that a relay never silently swapped your model for a weaker quant.',
      'You want built-in :redact secret scrubbing, :compact compaction, fail-closed :zdr, and Streamable HTTP MCP.',
    ],
    whenChooseCompetitor: [
      'You need a self-hosted multi-tenant admin panel with user top-ups, redemption codes, channel pricing multipliers, and Alipay/Stripe billing.',
      'You operate inside a private intranet where a single Go binary plus local MySQL/SQLite fits your existing deployment standard.',
    ],
    migrationTitle: 'Moving Client Apps from a Self-Hosted One API Instance to Wireseal',
    migrationNote:
      'Both expose standard OpenAI /v1 and Anthropic /v1/messages endpoints — swap baseURL and replace static channel keys with a Scoped Virtual Key.',
    migrationBeforeLabel: 'Before (Self-hosted One API / New API VPS)',
    migrationBeforeCode: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "http://localhost:3000/v1",
  apiKey: process.env.ONE_API_TOKEN,
});`,
    migrationAfterLabel: 'After (Wireseal — zero-ops edge, verified receipts & :never-stop)',
    migrationAfterCode: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "https://api.wireseal.dev/v1",
  apiKey: process.env.WIRESEAL_API_KEY, // Scoped Virtual Key (RPM + daily budget)
});

const res = await client.chat.completions.create({
  model: "deepseek/deepseek-v4.1-flash-1214:never-stop:redact",
  messages: [{ role: "user", content: "Generate SQL migration." }],
});`,
    faqs: [
      {
        question: 'Does Wireseal support multi-key pooling like One API channels?',
        answer:
          'Yes. Wireseal /keys supports up to 100 AES-256-GCM encrypted credential slots per account (including multiple keys per provider and bulk .env import), rotating cleanly across healthy slots without maintaining a VPS.',
      },
      {
        question: 'Can Wireseal enforce per-key daily request or token caps like One API tokens?',
        answer:
          'Yes. Wireseal Scoped Virtual Keys support custom RPM limits (1..120), daily RPD and TPD budgets enforced in QuotaCoordinatorDO, expiry dates, model allowlists, and in-place pause/rotate.',
      },
      {
        question: 'When should I pick One API or New API instead of Wireseal?',
        answer:
          'Pick One API / New API when you specifically want to pool paid upstream channels and resell or allocate commercial credit balances with redemption codes and billing UI.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'bifrost-vs-wireseal',
    competitor: 'Bifrost (Maxim AI)',
    competitorCategory: 'High-Throughput Open-Source Go AI Gateway',
    title: 'Wireseal vs Bifrost — Edge Free Pools vs Go Gateway',
    metaDescription:
      'Compare Wireseal vs Bifrost (Maxim AI): serverless Cloudflare Workers with zero-card free pools & Ed25519 receipts vs self-hosted Go VPC gateway.',
    headline: 'Wireseal vs Bifrost (Maxim AI)',
    targetKeywords: [
      'Bifrost AI gateway alternative',
      'Bifrost vs Wireseal',
      'Maxim Bifrost vs Wireseal',
      'open source AI gateway comparison',
    ],
    verdictSummary:
      'Bifrost (by Maxim AI) is a fast open-source Go AI gateway built for ultra-low-overhead self-hosted VPC routing, multi-provider fallbacks, MCP tool aggregation, and Maxim observability. Wireseal is a zero-ops edge gateway on Cloudflare Workers designed around recurring $0.00 zero-card free pools, 1-Click OAuth, live observatory routing, Ed25519 + RFC 6962 C2SP Merkle authenticity proofs, fail-closed :zdr (HTTP 422), and RAM-only :redact.',
    tldrStats: [
      {
        label: 'Runtime & Deployment',
        wiresealValue: 'Serverless Edge ($0 managed / CF Free)',
        competitorValue: 'Self-hosted Go binary / Docker / K8s',
      },
      {
        label: 'Curated Zero-Card Pools',
        wiresealValue: `${LIVE_STATS.providerCount} audited pools + OAuth`,
        competitorValue: 'Manual BYOK provider config',
      },
      {
        label: 'Cryptographic Receipts',
        wiresealValue: 'Ed25519 + 15 min C2SP Merkle',
        competitorValue: 'OTel / Maxim observability only',
      },
      {
        label: 'License',
        wiresealValue: 'AGPL-3.0 server + Apache-2.0 SDKs',
        competitorValue: 'Apache-2.0 Go gateway',
      },
    ] satisfies readonly ComparisonStat[],
    masterSummary: {
      pricingModel: 'Apache-2.0 Go binary + Maxim SaaS',
      byokFee: '0% (self-hosted infra cost)',
      freeTierCeiling: 'Manual BYOK provider config',
      cryptoReceipts: 'No',
      privacyModifiers: 'Governance plugins & VPC isolation',
      bestFor: 'Ultra-low-overhead Apache-2.0 Go gateway inside private VPCs',
    },
    comparisonRows: [
      {
        feature: 'Architecture & Hosting',
        wireseal: 'Cloudflare Workers global edge (managed at $0 or self-hosted on CF Workers Free + Neon Free)',
        competitor: 'High-throughput Go binary / Go SDK deployed inside your own Docker, Kubernetes, or bare-metal VPC',
        note: 'Bifrost shines for sub-millisecond in-VPC Go routing across paid enterprise clouds.',
      },
      {
        feature: 'Zero-Card Free Tier Ecosystem',
        wireseal: `${LIVE_STATS.providerCount} pre-verified recurring $0 providers (${LIVE_STATS.totalModels} models), 1-Click OAuth, reset clocks & live /observatory metrics`,
        competitor: 'Provider-agnostic router; no built-in zero-card free catalog or 1-Click OAuth onboarding',
      },
      {
        feature: 'Cryptographic Authenticity',
        wireseal: 'Per-response Ed25519 receipts + 15 min RFC 6962 C2SP Merkle log + offline npx wireseal-verify CLI',
        competitor: 'OpenTelemetry & Maxim AI logging plugins; no signed model-identity proofs',
      },
      {
        feature: 'Inline Privacy & Token Modifiers',
        wireseal: 'Fail-closed :zdr (HTTP 422), RAM-only reversible :redact, :compact, :cache ($0 edge), :online',
        competitor: 'Plugin middleware, semantic caching, and governance policies configured in Go/JSON',
      },
      {
        feature: 'MCP & Multi-Protocol Support',
        wireseal: 'OpenAI Chat/Responses, Anthropic /v1/messages, Streamable HTTP MCP (/mcp), /v1/decisions, Multimodal',
        competitor: 'OpenAI/Anthropic/Bedrock/Vertex/GenAI unified API + MCP gateway',
      },
      {
        feature: 'Open-Source License',
        wireseal: 'AGPL-3.0-only gateway/web + Apache-2.0 SDKs, shared types & verify-cli',
        competitor: 'Apache-2.0 core gateway (permissive for proprietary embedding)',
      },
    ] satisfies readonly ComparisonRow[],
    whenChooseWireseal: [
      'You want instant $0.00 recurring free AI capacity without hosting containers or hunting down working free-tier endpoints.',
      'You need cryptographic Ed25519 receipts and RFC 6962 C2SP Merkle inclusion proofs to detect silent quantization or model swaps.',
      'You want zero-config :redact secret scrubbing, :compact log trimming, and fail-closed :zdr (HTTP 422) via model slug modifiers.',
    ],
    whenChooseCompetitor: [
      'You run high-QPS paid enterprise workloads inside a private VPC and want a single Apache-2.0 Go binary with minimal memory overhead.',
      'You want permissive Apache-2.0 gateway server code to embed directly inside a closed-source commercial platform, or deep Maxim AI eval integration.',
    ],
    migrationTitle: 'Moving from Self-Hosted Bifrost to Zero-Ops Wireseal Edge',
    migrationNote:
      'Point any OpenAI or Anthropic SDK from localhost:8080/v1 to https://api.wireseal.dev/v1 to gain curated zero-card pools and signed receipts.',
    migrationBeforeLabel: 'Before (Self-hosted Bifrost Go proxy)',
    migrationBeforeCode: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "http://localhost:8080/v1",
  apiKey: "unused",
});

const res = await client.chat.completions.create({
  model: "groq/qwen3.8-27b",
  messages: [{ role: "user", content: "Check latency." }],
});`,
    migrationAfterLabel: 'After (Wireseal — zero containers, stacked free pools, Ed25519)',
    migrationAfterCode: `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { neverStop: true, zdr: true },
  defaultProviderRouting: { sort: "latency" },
});

const { data, meta } = await client.chat.completions.create({
  model: "qwen/qwen3.8-27b",
  messages: [{ role: "user", content: "Check latency." }],
});
console.log(meta.servedProvider, meta.receiptId);`,
    faqs: [
      {
        question: 'How does Wireseal performance compare to a self-hosted Go gateway like Bifrost?',
        answer:
          'Bifrost has sub-millisecond localhost overhead inside a private VPC. Wireseal runs at Cloudflare’s global edge with Durable Object coordination and live latency-sorted routing (/observatory), eliminating container ops while keeping gateway overhead minimal.',
      },
      {
        question: 'Does Wireseal also support OpenTelemetry observability like Bifrost?',
        answer:
          'Yes. Wireseal supports opt-in zero-latency OTLP, Langfuse, Helicone, PostHog, Sentry, and signed webhook broadcast via ctx.waitUntil() without storing raw prompts.',
      },
      {
        question: 'Why does Wireseal use AGPL-3.0 for the server and Apache-2.0 for SDKs?',
        answer:
          'Apache-2.0 on @wireseal/sdk, @wireseal/ai-sdk-provider, Python wireseal, @wireseal/shared, and wireseal-verify lets any commercial or open-source app integrate freely, while AGPL-3.0 keeps the gateway and verifier open.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
];

export const ALL_COMPARE_PAGES: readonly CompareEntry[] = [
  ...COMPARE_PAGES,
  ...EXTENDED_COMPARE_PAGES,
];

export function getAllComparePageBySlug(slug: string): CompareEntry | undefined {
  return ALL_COMPARE_PAGES.find((page) => page.slug === slug);
}
