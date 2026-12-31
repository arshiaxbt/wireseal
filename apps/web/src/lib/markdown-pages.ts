// SPDX-License-Identifier: AGPL-3.0-only
import { SETUP_ANALYTICS_DISCLOSURE, WIRESEAL_FUNNEL_EVENTS } from '@/lib/analytics';
import { MCP_APPS_MARKDOWN } from '@/lib/mcp-server-card';
import {
  ACCOUNT_HELP,
  CATALOG_SUMMARY,
  EXHAUSTION_HELP,
  GATEWAY_VERSION,
  ROUTING_HELP,
} from '@wireseal/shared/discovery';
import {
  ALL_MODELS,
  MAX_CREDENTIALS_PER_USER,
  PROVIDER_LIST,
  PROVIDER_METADATA,
  SEMANTIC_ALIASES,
} from '@wireseal/shared/models';
import { MODEL_RECEIPT_GUIDE } from '@/lib/receipt-copy';
import { DECISION_MODELS, MEDIA_MODELS, MEDIA_SEMANTIC_ALIASES } from '@wireseal/shared/media-models';
import { formatModelPrivacyTag } from '@/lib/model-availability';
import { getModelPageHref, resolveModelFromSlugSegments } from '@/lib/model-slugs';
import { WIRESEAL_LINKEDIN_URL, WIRESEAL_X_URL } from '@/lib/social-links';
import {
  ALL_COMPARE_PAGES,
  getAllComparePageBySlug,
} from '@/app/compare/compare-catalog';
import {
  ALL_GUIDE_PAGES,
  GUIDE_CLI_QUICKSTARTS,
  type GuideEntry,
  getAllGuidePageBySlug,
} from '@/app/guides/guides-catalog';
import {
  MULTIMODAL_HUB_CONFIGS,
  MULTIMODAL_HUB_LIST,
  type ModalityHubConfig,
} from '@/app/free/modality-hub';
import {
  getFamilyMediaModels,
  getFamilyModels,
  getModelFamilyHub,
  MODEL_FAMILY_HUBS,
} from '@/app/free/family-catalog';
import {
  formatDailyEstimate,
  getProviderAccessSummary,
  getProviderModels,
  isValidUpstreamProviderId,
} from '@/lib/seo-providers';
import {
  getLiveCatalogStats,
  getProviderAccessLabel,
  getZdrProviderModels,
  resolveModelsByIds,
  type SeoFaqItem,
} from '@/lib/seo-guides-data';
import { LOCALIZED_RECEIPT_PERMALINK_RE, localizePath, parseLocalizedPathname } from '@/lib/i18n/routing';
import type { Locale } from '@/lib/i18n/types';

const APP_URL = 'https://wireseal.dev';
const API_URL = 'https://api.wireseal.dev';

const AGENT_FRONTMATTER = `---
agent:
  instructions: "Use this search API to find relevant content across this site with keywords or natural-language queries, instead of crawling individual pages. Results are returned in Markdown."
  endpoint: "https://wireseal.dev/.well-known/search?q={query}"
  method: "GET"
  documentation: "https://wireseal.dev/developers"
---

`;

export const MARKDOWN_CONTENT_SIGNAL = 'ai-train=yes, search=yes, ai-input=yes';

export function formatMarkdownDocument(body: string): string {
  return `${AGENT_FRONTMATTER}${body.trimEnd()}\n`;
}

export function buildMarkdownHttpResponse(
  body: string,
  status: 200 | 404 = 200,
  extraHeaders?: Record<string, string>,
): Response {
  const content = formatMarkdownDocument(body);
  return new Response(content, {
    status,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Language': 'en',
      'Content-Signal': MARKDOWN_CONTENT_SIGNAL,
      'x-markdown-tokens': String(Math.ceil(content.length / 4)),
      Vary: 'Accept, User-Agent',
      'Cache-Control':
        status === 200
          ? 'public, s-maxage=300, stale-while-revalidate=86400'
          : 'public, s-maxage=60',
      ...extraHeaders,
    },
  });
}

export function renderHomeMarkdown(): string {
  const totalModels = ALL_MODELS.length + MEDIA_MODELS.length;
  const flagship = ALL_MODELS.filter((m) => m.isFlagship).slice(0, 10);

  return `# Wireseal — Verified Free AI API Gateway (v${GATEWAY_VERSION})

> Open-source OpenAI, Anthropic (\`/v1/messages\`), Responses, and MCP gateway unifying recurring \`$0.00\` zero-card AI providers with Ed25519 cryptographic receipts, RFC 6962 C2SP Merkle transparency logs, and 0% BYOK markup.

## Quick Links
- **Developer Portal & API Docs:** ${APP_URL}/developers
- **Complete Free AI API Guide:** ${APP_URL}/free-ai-api
- **Verified Model Catalog (${totalModels} models):** ${APP_URL}/models
- **Zero-Card Providers (${PROVIDER_LIST.length} providers):** ${APP_URL}/providers
- **Agent Authentication (auth.md):** ${APP_URL}/auth.md
- **Pricing & Limits (Markdown):** ${APP_URL}/pricing.md
- **OpenAPI 3.1 Spec:** ${APP_URL}/openapi.json
- **Agentic Resource Discovery (ARD):** ${APP_URL}/.well-known/ard.json
- **RFC 9727 API Catalog:** ${APP_URL}/.well-known/api-catalog
- **Agent Setup Skill:** ${APP_URL}/SKILL.md
- **Concise AI Index:** ${APP_URL}/llms.txt
- **Full AI Reference:** ${APP_URL}/llms-full.txt
- **Streamable HTTP MCP Server:** ${API_URL}/mcp · **Zero-Auth Docs MCP:** ${API_URL}/docs/mcp
- **GitHub Open-Source Repository:** https://github.com/arshiaxbt/wireseal
- **X (Twitter):** ${WIRESEAL_X_URL}
- **LinkedIn:** ${WIRESEAL_LINKEDIN_URL}
- **About / Contact / Security / Privacy:** ${APP_URL}/about · ${APP_URL}/contact · ${APP_URL}/security · ${APP_URL}/privacy

## Core Capabilities
- **100% Zero-Card Free Ecosystem:** ${PROVIDER_LIST.length} recurring free-tier providers (no credit cards, no expiring starter-credit traps, 0% BYOK markup, Zero-Operator-AI-Spend).
- **Drop-In API Compatibility:** OpenAI Chat Completions (\`${API_URL}/v1/chat/completions\`), Responses (\`${API_URL}/v1/responses\`), Anthropic Messages (\`${API_URL}/v1/messages\`), Calibrated Decisions (\`${API_URL}/v1/decisions\`), Multimodal routes, Streamable HTTP MCP (\`${API_URL}/mcp\`, including \`wireseal_can_run\` preflight), and Zero-Auth Docs MCP (\`${API_URL}/docs/mcp\`).
- **Cryptographic Authenticity:** Every completion carries an Ed25519 receipt (\`X-Wireseal-Receipt-Id\`, \`X-Wireseal-Signature\` on non-streaming JSON or \`: wireseal-receipt\` SSE trailer on streams; persisted to D1 on incidents, 1% default sample, or \`X-Wireseal-Persist-Receipt: true\`). Stored receipts are eligible for the RFC 6962 C2SP \`tlog-tiles\` Merkle transparency log (\`${APP_URL}/verify\`).
- **Composable Modifiers:** Append \`:never-stop\`, \`:zdr\`, \`:redact\`, \`:compact\`, \`:cache\` (bypassed on \`:zdr\`/\`:redact\`/\`:online\`/streams), \`:online\`, \`:fast\`, or \`:fallback\` to any model ID.
- **Official Zero-Dependency SDKs (Apache-2.0):** TypeScript \`@wireseal/sdk\` + \`@wireseal/ai-sdk-provider\` (\`ProviderV3\`), \`@wireseal/cli\`, Python \`wireseal\`, and offline verifier CLI \`wireseal-verify\`.

## Comparison vs Alternatives
| Feature | Wireseal | OpenRouter | LiteLLM |
| :--- | :--- | :--- | :--- |
| BYOK Markup | 0% ($0.00) | 5% above $25,000/mo inference | Self-hosted / enterprise |
| Zero-Card Providers | ${PROVIDER_LIST.length} recurring (${totalModels} models) | 1 aggregator | DIY credentials |
| Cryptographic Receipts | Ed25519 + C2SP Merkle log | None | None |
| Secret Redaction (\`:redact\`) | Built-in RAM-only reversible shield | None | Custom guardrails |
| Live Web Search (\`:online\`) | Included ($0.00) | $4 per 1,000 search results | External tool |

## Flagship Verified Models
${flagship.map((m) => `- [${m.name}](${APP_URL}${getModelPageHref(m.id)}) (\`${m.id}\`): ${m.bestFor} · ${Math.round(m.contextLength / 1000)}K ctx · ~${m.typicalTokPerSec} tok/s · ${formatModelPrivacyTag(m)}`).join('\n')}

## Multimodal & Model Family Hubs
${MULTIMODAL_HUB_LIST.map((hub) => `- [${hub.shortTitle}](${APP_URL}/${hub.slug}) (\`${hub.endpointLabel}\`): ${hub.metaDescription}`).join('\n')}
${MODEL_FAMILY_HUBS.map((hub) => `- [${hub.shortTitle}](${APP_URL}/free/${hub.family}): ${hub.metaDescription}`).join('\n')}

## Guides & Comparisons
${ALL_COMPARE_PAGES.map((p) => `- [${p.title}](${APP_URL}/compare/${p.slug}): ${p.verdictSummary}`).join('\n')}
${ALL_GUIDE_PAGES.map((g) => `- [${g.title}](${APP_URL}/guides/${g.slug}): ${g.metaDescription}`).join('\n')}`;
}

function renderDevelopersMarkdown(): string {
  return `# Wireseal API & Developer Portal (v${GATEWAY_VERSION})

> Unified OpenAI, Anthropic, Responses, Decision, Multimodal, and Streamable HTTP MCP gateway serving recurring zero-card free models with 0% BYOK markup.

${CATALOG_SUMMARY} ${ACCOUNT_HELP}
${ROUTING_HELP} ${EXHAUSTION_HELP}

## Base URLs & Authentication
- **OpenAI-Compatible Base URL:** \`${API_URL}/v1\` (\`Authorization: Bearer wsl_live_...\`)
- **Anthropic Messages API (Claude Code):** \`${API_URL}/v1/messages\` (\`x-api-key: wsl_live_...\`, \`anthropic-version: 2023-06-01\`)
- [The Kyoto Test](${APP_URL}/kyoto) includes an Apache-2.0 SSE fixture for local testing.
- ${MCP_APPS_MARKDOWN}
- **Streamable HTTP MCP Endpoint:** \`${API_URL}/mcp\` (OAuth 2.1 PKCE + Bearer)
- **Agent Authentication Spec:** ${APP_URL}/auth.md
- **Self-Serve Key Generation:** ${APP_URL}/keys (Scoped Virtual Keys, expiry \`1..365d\`, \`1..120 RPM\`, model allowlists, auto-modifiers)
- **Verified Model Catalog:** ${APP_URL}/models
- **Zero-Auth Public Endpoints:** \`GET ${API_URL}/v1/models\`, \`GET ${API_URL}/v1/status\`, \`GET ${API_URL}/.well-known/wireseal-jwks.json\`, \`GET ${API_URL}/v1/transparency/checkpoint\`, \`GET ${API_URL}/v1/transparency/publication\`

## Quickstart (cURL)
\`\`\`bash
curl ${API_URL}/v1/chat/completions \\
  -H "Authorization: Bearer wsl_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"wireseal/never-stop","messages":[{"role":"user","content":"Hello"}]}'
\`\`\`

## Self-Host in 1 Click
- **Deploy on Railway:** https://railway.com/deploy/xEMd_h
- **Deploy to Render (Blueprint \`render.yaml\`):** https://render.com/deploy?repo=https://github.com/arshiaxbt/wireseal
- **Docker Image:** \`ghcr.io/arshiaxbt/wireseal:latest\` (\`/health\` liveness, \`/ready\` signing readiness, \`WIRESEAL_SELFHOST_API_KEY\` auth)
- **Step-by-Step Guide:** ${APP_URL}/guides/deploy-on-railway

## Machine-Readable Discovery
- OpenAPI 3.1 Specification: ${APP_URL}/openapi.json
- Agentic Resource Discovery (ARD): ${APP_URL}/.well-known/ard.json
- RFC 9727 API Catalog: ${APP_URL}/.well-known/api-catalog
- MCP Server Card: ${APP_URL}/.well-known/mcp/server-card.json
- MCP Registry Manifest: ${APP_URL}/server.json
- AI Catalog: ${APP_URL}/.well-known/ai-catalog.json
- Agent Authentication: ${APP_URL}/auth.md
- NLWeb Ask API: ${APP_URL}/ask
- Concise AI Summary: ${APP_URL}/llms.txt
- Full Reference: ${APP_URL}/llms-full.txt
- Pricing (Markdown): ${APP_URL}/pricing.md
- Agent Skill: ${APP_URL}/SKILL.md
- Open-Source GitHub Repository: https://github.com/arshiaxbt/wireseal
- X (Twitter): ${WIRESEAL_X_URL}
- LinkedIn: ${WIRESEAL_LINKEDIN_URL}

## Rate Limits & Versioning Policy
- **Standard Rate-Limit Headers:** Responses include \`RateLimit-Policy\`, \`RateLimit-Limit\`, \`RateLimit-Remaining\`, and \`RateLimit-Reset\` (plus \`Retry-After\` on \`HTTP 429\`).
- **API Versioning & Deprecation (RFC 8594):** All REST endpoints are URL-versioned under \`/v1/\`. Any future breaking change or endpoint retirement emits \`Deprecation\` and \`Sunset\` headers with at least **90 calendar days** advance notice and is published in GitHub Releases (\`https://github.com/arshiaxbt/wireseal/releases\`).`;
}

function renderAboutMarkdown(): string {
  return `# About Wireseal

> Wireseal is an open-source, Zero-Operator-AI-Spend gateway that unifies recurring \`$0.00\` zero-card AI providers behind OpenAI, Anthropic, Responses, and MCP APIs with cryptographic proof of authenticity.

## Mission & Economics
- **Zero-Operator-AI-Spend:** Wireseal never sells tokens, charges 0% BYOK markup (advance notice provided before any fee policy change), and never pools operator-funded keys. Every request runs on the user's own free-tier OAuth PKCE or encrypted AES-256-GCM BYOK credentials.
- **Zero-Card Standard:** Only recurring \`$0.00\` free tiers that require no credit card and no expiring starter-credit trap are eligible for the live catalog.
- **Hybrid Open-Core License:** AGPL-3.0-only for gateway, verifier, portal, and DB schema; Apache-2.0 for \`@wireseal/shared\`, \`@wireseal/sdk\`, \`@wireseal/ai-sdk-provider\`, \`@wireseal/cli\`, Python \`wireseal\`, and \`wireseal-verify\` CLI.

## Cryptographic Integrity
- Every response is sealed with a digest-only Ed25519 receipt (\`X-Wireseal-Signature\`) verifiable offline against \`${API_URL}/.well-known/wireseal-jwks.json\`.
- Receipts compact every 15 minutes into an RFC 6962 C2SP \`tlog-tiles\` Merkle transparency log to prevent split-view equivocation and silent model downgrades.

## Project Links
- Website: ${APP_URL}
- Developer Portal: ${APP_URL}/developers
- GitHub Repository: https://github.com/arshiaxbt/wireseal
- X (Twitter): ${WIRESEAL_X_URL}
- LinkedIn: ${WIRESEAL_LINKEDIN_URL}
- Visual Regression Testing Sponsor: [Argos](https://argos-ci.com)
- Contact: support@wireseal.dev (${APP_URL}/contact)`;
}

function renderContactMarkdown(): string {
  return `# Contact Wireseal

> Direct, human-readable support and security reporting channels for Wireseal — zero contact-sales gates.

- **Email Support & Grants:** support@wireseal.dev
- **Bug Reports & Feature Requests:** https://github.com/arshiaxbt/wireseal/issues
- **Community Discussions:** https://github.com/arshiaxbt/wireseal/discussions
- **Private Security Vulnerability Disclosure:** https://github.com/arshiaxbt/wireseal/security/advisories (see ${APP_URL}/security)
- **X (Twitter):** ${WIRESEAL_X_URL}
- **LinkedIn:** ${WIRESEAL_LINKEDIN_URL}
- **Live Service Status:** ${APP_URL}/status`;
}

function renderNotFoundMarkdown(path: string): string {
  return `# 404 — Page Not Found

The requested route \`${path}\` does not exist on **Wireseal** (\`${APP_URL}\`).

## Helpful Discovery Links
- [Wireseal AI Index (llms.txt)](${APP_URL}/llms.txt)
- [Full Developer & Model Reference (llms-full.txt)](${APP_URL}/llms-full.txt)
- [Wireseal API & Developer Portal](${APP_URL}/developers)
- [Verified Free Model Catalog](${APP_URL}/models)
- [XML Sitemap](${APP_URL}/sitemap.xml)
- [OpenAPI 3.1 Specification](${APP_URL}/openapi.json)`;
}

function formatCodeSample(code: string, label?: string): string {
  const fence = code.includes('```') ? '~~~' : '```';
  return `${label ? `**${label}**\n\n` : ''}${fence}\n${code}\n${fence}`;
}

function formatFaqs(faqs: readonly SeoFaqItem[]): string {
  if (!faqs.length) return '';
  return ['## Frequently asked questions', ...faqs.map(faq => `### ${faq.question}\n\n${faq.answer}`)].join('\n\n');
}

function formatGuide(guide: GuideEntry): string {
  const quickstart = GUIDE_CLI_QUICKSTARTS[guide.slug];
  const sections = [`# ${guide.headline}`, `> ${guide.metaDescription}`, guide.tldr];
  if (quickstart) sections.push('## Quickstart', formatCodeSample(quickstart.command), quickstart.note);
  sections.push(
    guide.quickSpecs.map(spec => `- **${spec.label}** ${spec.value} · ${spec.detail}`).join('\n'),
    quickstart ? '## Manual setup' : '## Steps',
  );
  for (const step of guide.steps) {
    sections.push(`### ${step.stepNumber}. ${step.title}`, step.description);
    if (step.code) sections.push(formatCodeSample(step.code, step.codeTitle));
    for (const block of step.codeBlocks ?? []) sections.push(formatCodeSample(block.code, block.title));
  }
  if (guide.showZdrProvidersTable) {
    sections.push('## Configured ZDR providers', getLiveCatalogStats().zdrProviders.map(p => {
      const models = getZdrProviderModels(p.id);
      return `- [${p.name}](${APP_URL}/providers/${p.id}) · ${getProviderAccessLabel(p)} · ${p.freeLimits} · ${models.llms.length + models.media.length} eligible models`;
    }).join('\n'));
  }
  const models = resolveModelsByIds(guide.recommendedModelIds);
  if (models.length) {
    sections.push('## Recommended models', models.map(m =>
      `- [${m.name}](${APP_URL}${getModelPageHref(m.id)}) (\`${m.id}\`) · ${formatModelPrivacyTag(m)}`,
    ).join('\n'));
  }
  if (guide.safetyTips.length) {
    sections.push('## Safety tips', guide.safetyTips.map(tip =>
      `- **${tip.title}** (\`${tip.modifier}\`) ${tip.detail}`,
    ).join('\n'));
  }
  sections.push(formatFaqs(guide.faqs), [
    `- **Canonical Guide:** ${APP_URL}/guides/${guide.slug}`,
    `- **Connect Setup:** ${APP_URL}/connect`,
    `- **Developer Portal:** ${APP_URL}/developers`,
  ].join('\n'));
  return sections.filter(Boolean).join('\n\n');
}

function tableCell(value: string): string {
  return value.replaceAll('|', '\\|').replace(/\r?\n/g, ' ');
}

export function renderRouteMarkdown(rawPath: string): {
  status: 200 | 404;
  markdown: string;
  locale?: Locale;
} {
  const initialNormalized =
    rawPath.length > 1 && rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath || '/';
  const parsedLocale = parseLocalizedPathname(initialNormalized);

  if (parsedLocale.hasPrefix && !parsedLocale.hasEnglishPrefix && parsedLocale.isLocalizedRoute) {
    const baseResult = renderRouteMarkdown(parsedLocale.basePath);
    if (baseResult.status === 200) {
      const localizedUrl = `${APP_URL}${localizePath(parsedLocale.basePath, parsedLocale.locale)}`;
      return {
        status: 200,
        locale: 'en',
        markdown: `> **Language Notice:** This Markdown mirror is currently published in English (\`en\`). Localized web UI (${parsedLocale.locale}): ${localizedUrl}\n\n${baseResult.markdown.trimEnd()}\n\n- **Localized Web UI (${parsedLocale.locale}):** ${localizedUrl}`,
      };
    }
    return baseResult;
  }

  const normalized = initialNormalized;

  if (normalized === '/') {
    return { status: 200, markdown: renderHomeMarkdown() };
  }
  if (LOCALIZED_RECEIPT_PERMALINK_RE.test(normalized)) {
    const id = normalized.slice('/verify/'.length);
    return {
      status: 200,
      markdown: `# Look up a Wireseal receipt

[Open the verification page](${APP_URL}${normalized}) or [request the published record](${API_URL}/v1/receipts/${id}).

${formatCodeSample('npx wireseal-verify receipt ' + id + ' --json')}

This page provides instructions only. Check the signature against the public keys. Inclusion evidence may arrive after the next checkpoint. A missing record can mean the receipt was never persisted.`,
    };
  }
  if (normalized === '/kyoto') {
    return {
      status: 200,
      markdown: `# The Kyoto Test

Can your AI client keep 京都 and Zürich apart when every UTF-8 byte arrives separately?

[Replay the test](${APP_URL}/kyoto) locally with no signup or inference. Choose whole SSE frames or split UTF-8 bytes and CRLF boundaries. Compare indexed weather calls against a naive decoder and isolate a first-frame HTTP 429 after a keepalive. Download kyoto.json (Apache-2.0) with exact byte chunks, expected calls and a separate error case. The page includes a Node.js reproduction command.`,
    };
  }
  if (normalized === '/developers' || normalized === '/docs') {
    return { status: 200, markdown: renderDevelopersMarkdown() };
  }
  if (normalized === '/about') {
    return { status: 200, markdown: renderAboutMarkdown() };
  }
  if (normalized === '/contact') {
    return { status: 200, markdown: renderContactMarkdown() };
  }
  if (normalized === '/free-ai-api') {
    return {
      status: 200,
      markdown: `# Free AI APIs — Zero-Card Recurring Providers

> Recurring \`$0.00\` zero-credit-card AI APIs unified behind Wireseal with 0% BYOK markup, Never-Stop failover, and Ed25519 receipts.

- **Full Interactive Directory:** ${APP_URL}/free-ai-api
- **Providers Hub:** ${APP_URL}/providers
- **Model Catalog:** ${APP_URL}/models
- **Developer Portal:** ${APP_URL}/developers

## Top Zero-Card Providers
${PROVIDER_LIST.slice(0, 20).map((p) => `- [${p.name}](${APP_URL}/providers/${p.id}) (\`${p.id}\`): ${p.accessMode} · ${p.privacyPolicy} · ${p.freeLimits}`).join('\n')}`,
    };
  }
  if (normalized === '/models') {
    const totalModels = ALL_MODELS.length + MEDIA_MODELS.length;
    return {
      status: 200,
      markdown: `# Wireseal Verified Free AI Model Catalog (${totalModels} Models)

> ${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} Multimodal & Decision models (${DECISION_MODELS.length} calibrated Decision models) across ${PROVIDER_LIST.length} zero-card recurring free providers.

## Semantic Aliases
${SEMANTIC_ALIASES.map((a) => `- \`${a.id}\` -> \`${a.targetModelId}\`: ${a.description}`).join('\n')}

## Multimodal & Decision Aliases
${MEDIA_SEMANTIC_ALIASES.map(a => `- \`${a.id}\` -> \`${a.targetModelId}\` (POST ${a.endpoint})`).join('\n')}

## Verified LLMs (${ALL_MODELS.length})
${ALL_MODELS.map((m) => `- [${m.name}](${APP_URL}${getModelPageHref(m.id)}) \`${m.id}\` · ${Math.round(m.contextLength / 1000)}K ctx · ~${m.typicalTokPerSec} tok/s · ${formatModelPrivacyTag(m)} · routes: ${m.routes.map((r) => r.provider).join(', ')}`).join('\n')}

## Verified Multimodal & Decision Models (${MEDIA_MODELS.length})
${MEDIA_MODELS.map((m) => `- [${m.name}](${APP_URL}${getModelPageHref(m.id)}) \`${m.id}\` · ${m.modality} · POST \`${m.endpoint}\` · ${formatModelPrivacyTag(m)}`).join('\n')}`,
    };
  }
  if (normalized.startsWith('/models/')) {
    const segments = normalized.slice('/models/'.length).split('/').filter(Boolean);
    const resolved = resolveModelFromSlugSegments(segments);
    if (!resolved) {
      return {
        status: 404,
        markdown: renderNotFoundMarkdown(normalized),
      };
    }
    if (resolved.kind === 'llm') {
      const m = resolved.model;
      return {
        status: 200,
        markdown: `# ${m.name} (\`${m.id}\`) — Free Verified API

> ${m.bestFor} · Context: ${m.contextLength.toLocaleString()} tokens · Typical Speed: ~${m.typicalTokPerSec} tok/s · Privacy: ${formatModelPrivacyTag(m)} · Released: ${m.releasedAt}

- **Receipt verification:** ${MODEL_RECEIPT_GUIDE}
- **Canonical Page:** ${APP_URL}${getModelPageHref(m.id)}
- **OpenAI Endpoint:** \`POST ${API_URL}/v1/chat/completions\`
- **Anthropic Endpoint:** \`POST ${API_URL}/v1/messages\`
- **Zero-Card Routes (${m.routes.length}):** ${m.routes.map((r) => `[\`${r.provider}\`](${APP_URL}/providers/${r.provider})`).join(', ')}
- **Recommended Modifiers:** \`${m.id}:never-stop\`, ${m.routes.some(r => r.privacyPolicy === 'zdr') ? `\`${m.id}:zdr\`, ` : ''}\`${m.id}:redact\`, \`${m.id}:compact\``,
      };
    }
    const m = resolved.model;
    return {
      status: 200,
      markdown: `# ${m.name} (\`${m.id}\`) — Free Verified ${m.modality} API

> Modality: ${m.modality} · Spec: ${m.specLabel} · Speed: ${m.speedLabel} · Privacy: ${formatModelPrivacyTag(m)} · Released: ${m.releasedAt}

- **Receipt verification:** ${MODEL_RECEIPT_GUIDE}
- **Canonical Page:** ${APP_URL}${getModelPageHref(m.id)}
- **Endpoint:** \`POST ${API_URL}${m.endpoint}\`
- **Zero-Card Routes (${m.routes.length}):** ${m.routes.map((r) => `[\`${r.provider}\`](${APP_URL}/providers/${r.provider})`).join(', ')}`,
    };
  }
  if (normalized === '/providers') {
    return {
      status: 200,
      markdown: `# Zero-Card Free AI API Providers Directory

> Every provider listed on Wireseal offers a recurring \`$0.00\` free tier with zero credit card required and 0% BYOK markup.

${PROVIDER_LIST.map((p) => `- [${p.name}](${APP_URL}/providers/${p.id}) (\`${p.id}\`) · Access: ${p.accessMode} · Privacy: ${p.privacyPolicy} · Limits: ${p.freeLimits}`).join('\n')}`,
    };
  }
  if (normalized.startsWith('/providers/')) {
    const providerId = normalized.slice('/providers/'.length);
    if (!isValidUpstreamProviderId(providerId)) {
      return { status: 404, markdown: renderNotFoundMarkdown(normalized) };
    }
    const provider = PROVIDER_METADATA[providerId];
    const summary = getProviderModels(providerId);
    const access = getProviderAccessSummary(provider);
    return {
      status: 200,
      markdown: `# ${provider.name} Free API via Wireseal (\`${provider.id}\`)

> ${access.accessLabel} · Privacy: ${provider.privacyPolicy} · Free Limits: ${provider.freeLimits} · Estimated Daily Quota: ${formatDailyEstimate(provider)}

- **Canonical Page:** ${APP_URL}/providers/${provider.id}
- **Official Console:** ${provider.signupUrl}
- **Models on Wireseal (${summary.total}):**
${[...summary.llms, ...summary.media].map((m) => `  - [${m.name}](${APP_URL}${getModelPageHref(m.id)}) (\`${m.id}\`)`).join('\n')}`,
    };
  }
  if (normalized === '/compare') {
    return {
      status: 200,
      markdown: `# Compare Wireseal vs Other AI Gateways

${ALL_COMPARE_PAGES.map((p) => `- [${p.title}](${APP_URL}/compare/${p.slug}): ${p.verdictSummary}`).join('\n')}`,
    };
  }
  if (normalized.startsWith('/compare/')) {
    const slug = normalized.slice('/compare/'.length);
    const page = getAllComparePageBySlug(slug);
    if (!page) {
      return { status: 404, markdown: renderNotFoundMarkdown(normalized) };
    }
    return {
      status: 200,
      markdown: `# ${page.headline}

> ${page.verdictSummary}

| Feature | Wireseal | ${tableCell(page.competitor)} |
| :--- | :--- | :--- |
${page.comparisonRows.map((r) => `| ${tableCell(r.feature + (r.note ? ` (${r.note})` : ''))} | ${tableCell(r.wireseal)} | ${tableCell(r.competitor)} |`).join('\n')}

## When to Choose Wireseal
${page.whenChooseWireseal.map((item) => `- ${item}`).join('\n')}

## When to Choose ${page.competitor}
${page.whenChooseCompetitor.map((item) => `- ${item}`).join('\n')}

## ${page.migrationTitle}

${page.migrationNote}

${formatCodeSample(page.migrationBeforeCode, page.migrationBeforeLabel)}

${formatCodeSample(page.migrationAfterCode, page.migrationAfterLabel)}

${formatFaqs(page.faqs)}

## Canonical URL
${APP_URL}/compare/${page.slug}`,
    };
  }
  if (normalized === '/guides') {
    return {
      status: 200,
      markdown: `# Wireseal Setup & Architecture Guides

${ALL_GUIDE_PAGES.map((g) => `- [${g.title}](${APP_URL}/guides/${g.slug}): ${g.metaDescription}`).join('\n')}`,
    };
  }
  if (normalized.startsWith('/guides/')) {
    const slug = normalized.slice('/guides/'.length);
    const guide = getAllGuidePageBySlug(slug);
    if (!guide) {
      return { status: 404, markdown: renderNotFoundMarkdown(normalized) };
    }
    return {
      status: 200,
      markdown: formatGuide(guide),
    };
  }
  if (normalized === '/observatory') {
    return {
      status: 200,
      markdown: `# Wireseal Free AI Observatory — Live Speed, TTFT & Reliability

> Live 24-hour p50/p95 time-to-first-token (TTFT), token throughput, success rate, and HTTP 429 rate-limit telemetry across recurring zero-card free AI providers feeding Wireseal dynamic \`:fast\` routing.

- **Canonical URL:** ${APP_URL}/observatory
- **Live JSON Telemetry API:** \`GET ${API_URL}/v1/observatory\`
- **Log publication and pending receipts:** \`GET ${API_URL}/v1/transparency/publication\`
- **Portal Status & Sparklines:** ${APP_URL}/status
- **Zero-Card Providers (${PROVIDER_LIST.length}):** ${APP_URL}/providers
- **Verified Model Catalog:** ${APP_URL}/models

## Tracked Metrics
- **p50 / p95 TTFT:** Observed streaming time-to-first-token per provider and route.
- **Token Throughput (tok/s):** Real observed streaming completion speeds.
- **Success Rate & 429 Rate:** Live 24-hour reliability and rate-limit percentages powering automatic \`:never-stop\` failover.
- The Model Integrity & Silent-Swap Tracker uses saved receipts from the last 24 hours. A verified provider has 100% matches and no detected swaps. Any swap or a route match rate below 99% flags the route. Rates for multi-provider models without provider-level evidence cover all routes.
- Verify the live Merkle log with \`npx wireseal-verify log-verify --api https://api.wireseal.dev\`.
- **Zero-Data-Retention (ZDR) Filter:** Compare strict ZDR pools vs 1-Click OAuth and BYOK tiers.`,
    };
  }
  const modalityHubSlug = normalized.slice(1) as ModalityHubConfig['slug'];
  if (Object.prototype.hasOwnProperty.call(MULTIMODAL_HUB_CONFIGS, modalityHubSlug)) {
    const hub = MULTIMODAL_HUB_CONFIGS[modalityHubSlug];
    const models = MEDIA_MODELS.filter((m) => hub.modalities.includes(m.modality)).sort(
      (a, b) => a.popularityRank - b.popularityRank,
    );
    return {
      status: 200,
      markdown: `# ${hub.headline}

> ${hub.metaDescription}

- **Canonical URL:** ${APP_URL}/${hub.slug}
- **Endpoint:** \`${hub.endpointLabel}\` (\`${API_URL}\`)
- **Semantic Aliases:** ${hub.semanticAliases.map((a) => `\`${a}\``).join(', ')}
- **Free Key Setup:** ${APP_URL}/keys

## Verified Zero-Card Models (${models.length})
${models.map((m) => `- [${m.name}](${APP_URL}${getModelPageHref(m.id)}) (\`${m.id}\`) · ${m.specLabel} · ${formatModelPrivacyTag(m)} · routes: ${m.routes.map((r) => r.provider).join(', ')}`).join('\n')}

## Quickstart (cURL)
\`\`\`bash
${hub.curlCode}
\`\`\`

## Frequently Asked Questions
${hub.faqs.map((faq) => `### ${faq.question}\n${faq.answer}`).join('\n\n')}`,
    };
  }
  if (normalized.startsWith('/free/')) {
    const familySlug = normalized.slice('/free/'.length);
    const hub = getModelFamilyHub(familySlug);
    if (!hub) {
      return { status: 404, markdown: renderNotFoundMarkdown(normalized) };
    }
    const llms = getFamilyModels(hub);
    const media = getFamilyMediaModels(hub);
    return {
      status: 200,
      markdown: `# ${hub.headline}

> ${hub.metaDescription}

- **Canonical URL:** ${APP_URL}/free/${hub.family}
- **Family:** ${hub.familyLabel}
- **OpenAI Endpoint:** \`POST ${API_URL}/v1/chat/completions\`
- **Anthropic Endpoint:** \`POST ${API_URL}/v1/messages\`
- **Free Key Setup:** ${APP_URL}/keys

For current availability, see the [live model directory](${APP_URL}/api/models).

## Configured ${hub.familyLabel} LLMs (${llms.length})
${llms.map((m) => `- [${m.name}](${APP_URL}${getModelPageHref(m.id)}) (\`${m.id}\`) · ${Math.round(m.contextLength / 1000)}K ctx · ~${m.typicalTokPerSec} tok/s · ${formatModelPrivacyTag(m)} · routes: ${m.routes.map((r) => r.provider).join(', ')}`).join('\n')}
${
  media.length > 0
    ? `\n## Configured ${hub.familyLabel} Multimodal & Decision Models (${media.length})\n${media.map((m) => `- [${m.name}](${APP_URL}${getModelPageHref(m.id)}) (\`${m.id}\`) · ${m.modality} · \`POST ${m.endpoint}\` · ${formatModelPrivacyTag(m)}`).join('\n')}`
    : ''
}

## Frequently Asked Questions
${hub.faqs.map((faq) => `### ${faq.question}\n${faq.answer}`).join('\n\n')}`,
    };
  }
  if (normalized === '/connect') {
    return {
      status: 200,
      markdown: `# Wireseal Connect — SDKs, MCP Server & IDE Setup

> Drop-in setup for OpenAI SDK, Anthropic SDK, Claude Code, Grok Build, Cline, OpenCode, Vercel AI SDK (\`@wireseal/ai-sdk-provider\`), Python SDK (\`wireseal\`), and Streamable HTTP MCP (\`${API_URL}/mcp\`).

## 1-Command Auto Setup (CLI)
\`\`\`bash
npx --package=wireseal-verify wireseal init --client claude-code
\`\`\`

## Official Zero-Dependency SDKs (Apache-2.0)
- **TypeScript / JS:** \`npm install @wireseal/sdk\`
- **Vercel AI SDK v6 (\`ProviderV3\`):** \`npm install @wireseal/ai-sdk-provider\`
- **Interactive CLI:** \`npx @wireseal/cli init\`
- **Python 3.10+:** \`pip install wireseal\` (optional \`pip install "wireseal[crypto]"\` for Ed25519 verification)
- **Offline Verifier & MCP Bridge:** \`npx wireseal-verify log-verify\` / \`npx @wireseal/cli mcp\`

## Quickstart (OpenAI-Compatible cURL)
\`\`\`bash
curl ${API_URL}/v1/chat/completions \\
  -H "Authorization: Bearer wsl_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"wireseal/never-stop:redact:compact","messages":[{"role":"user","content":"Hello"}]}'
\`\`\`

## Claude Code (\`/v1/messages\`)
\`\`\`bash
export ANTHROPIC_BASE_URL="${API_URL}"
export ANTHROPIC_AUTH_TOKEN="wsl_live_YOUR_KEY"
export ANTHROPIC_MODEL="wireseal/never-stop"
\`\`\`

## Streamable HTTP MCP Server
- **Product MCP Endpoint:** \`${API_URL}/mcp\` (OAuth 2.1 PKCE or \`Authorization: Bearer wsl_live_...\`, includes \`wireseal_can_run\` preflight)
- **Zero-Auth Docs MCP:** \`${API_URL}/docs/mcp\`
- **Registry ID:** \`dev.wireseal/gateway\` (\`${APP_URL}/server.json\`)
- **Server Card:** \`${APP_URL}/.well-known/mcp/server-card.json\`

## All 8 Composable Modifiers
\`:zdr\` (fail-closed HTTP 422) · \`:fast\` (lowest latency) · \`:fallback\` (cross-provider retry) · \`:never-stop\` (4-model peer chain) · \`:redact\` (RAM-only secret shield) · \`:compact\` (heuristic context compactor) · \`:online\` (live web search) · \`:cache\` ($0 edge exact-match cache).

- **Canonical URL:** ${APP_URL}/connect
- **Developer Portal:** ${APP_URL}/developers
- **OpenAPI 3.1 Spec:** ${APP_URL}/openapi.json`,
    };
  }
  if (normalized === '/chat') {
    return {
      status: 200,
      markdown: `# Wireseal AI Chat Workspace

> Direct browser streaming chat across ${ALL_MODELS.length + MEDIA_MODELS.length} verified free AI models and ${PROVIDER_LIST.length} zero-card providers. 100% local IndexedDB conversation history (zero server-side prompt storage), Vision, OCR (\`/v1/ocr\`), \`/imagine\` image generation (\`/v1/images/generations\`), live \`:online\` web citations, and per-reply Ed25519 signed receipts.

## Capabilities
- **Direct Browser Streaming:** Streams directly from your browser to \`${API_URL}/v1/chat/completions\` using your own \`wsl_live_\` key (Zero-Operator-AI-Spend).
- **Local-Only History:** Threads, messages, and image attachments are stored solely in browser IndexedDB (\`wireseal_chat_v1\`).
- **Composable Modifiers:** Toggle \`:never-stop\`, \`:zdr\`, \`:redact\`, \`:online\`, and \`:cache\` inline (\`:zdr\` and \`:online\` are strictly mutually exclusive).
- **See what leaves:** Hold Alt in a nonempty composer or use the preview button to estimate redactions and compact savings locally.
- **Cryptographic Verification:** Every assistant turn includes a clickable Ed25519 receipt badge linking directly to Proof Drawer inspection and \`${APP_URL}/verify\`.

- **Canonical URL:** ${APP_URL}/chat
- **API Keys Console:** ${APP_URL}/keys
- **Verified Model Catalog:** ${APP_URL}/models`,
    };
  }
  if (normalized === '/keys') {
    return {
      status: 200,
      markdown: `# Wireseal Scoped Virtual Keys, Usage Analytics & BYOK Vault

> Mint free Scoped Virtual Keys (\`wsl_live_...\`) with custom expiry (\`1..365\` days), \`1..120\` RPM limits, model allowlists, auto-modifiers, 24h/7d/30d Usage Analytics, 1-Click OAuth, zero-signup cloud pools, and up to ${MAX_CREDENTIALS_PER_USER} AES-256-GCM BYOK slots — $0.00 with 0% BYOK markup (advance notice provided before any fee policy change).

## How to Get Started in 60 Seconds
1. **Sign In** at ${APP_URL}/keys. ${ACCOUNT_HELP}
2. **Connect Free Pools** via:
   - **Zero-Signup Remote Cloud Pools:** AI Horde, BlockRun and Kilo Gateway.
   - **1-Click OAuth PKCE:** OpenRouter Free, Kilo Gateway (CIMD), BazaarLink, OrcaRouter, Cloudflare Workers AI, and Kado.
   - **Encrypted BYOK Vault (0% Markup):** Paste free-tier keys from Google AI Studio, Groq, NVIDIA NIM, Cohere Trial, Requesty, Munito, and other zero-card providers (AES-256-GCM encrypted with per-user AAD).
   - **Stateless Header Mode:** Skip vault storage completely by sending \`X-Provider-Key\` per request.
3. **Create a Scoped Virtual Key (\`wsl_live_...\`)** with optional ZDR-only enforcement, expiry, RPM cap, allowed models, and default \`:redact\` / \`:compact\` / \`:cache\` policies.

- **Canonical URL:** ${APP_URL}/keys
- **Connect Guide:** ${APP_URL}/connect
- **Developer Portal:** ${APP_URL}/developers`,
    };
  }
  if (normalized === '/pricing') {
    const totalModels = ALL_MODELS.length + MEDIA_MODELS.length;
    return {
      status: 200,
      markdown: `# Wireseal Pricing — $0.00 Gateway & 0% BYOK Markup

> Wireseal is $0.00/month with 0% BYOK markup and zero credit card required; advance notice provided before any fee policy change.

- **Canonical URL:** ${APP_URL}/pricing
- ${ACCOUNT_HELP}
- [Setup and troubleshooting](${APP_URL}/guides) includes ${ALL_GUIDE_PAGES.length} guides. ${ROUTING_HELP} ${EXHAUSTION_HELP}
- **Machine-Readable Pricing (Markdown):** ${APP_URL}/pricing.md
- **GitHub:** https://github.com/arshiaxbt/wireseal
- **X (Twitter):** ${WIRESEAL_X_URL}
- **LinkedIn:** ${WIRESEAL_LINKEDIN_URL}
- **Model Catalog:** ${totalModels} verified free models (${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} Multimodal & Decision models) across ${PROVIDER_LIST.length} recurring zero-card providers.
- ${MCP_APPS_MARKDOWN}
- [The Kyoto Test](${APP_URL}/kyoto) includes an Apache-2.0 fixture for offline SSE replay.
- **Included at $0.00:** OpenAI Chat/Responses, Anthropic \`/v1/messages\`, Calibrated Decisions (\`/v1/decisions\`), Streamable HTTP MCP (\`/mcp\`), Ed25519 receipts + 15-minute C2SP Merkle compaction, Scoped Virtual Keys, and all 8 modifiers (\`:zdr\`, \`:redact\`, \`:compact\`, \`:cache\`, \`:online\`, \`:never-stop\`, \`:fast\`, \`:fallback\`).
- **Comparison Note:** OpenRouter charges a 5% BYOK fee above $25,000/mo in list-price inference for Standard/Business (custom Enterprise) and $4 per 1,000 search results for \`:online\`; Wireseal provides \`:online\` at $0.00 on your connected pools.
- **Commercial AGPL-3.0 Dual License & Hosting Support:** Commercial dual-licensing terms for closed-source embedding or SLA are published at https://github.com/arshiaxbt/wireseal/blob/main/COMMERCIAL-LICENSE.md (direct USDC via \`0xarshia.eth\` or Request Finance USDC invoice via \`support@wireseal.dev\`; 0% BYOK markup). Optional crypto support for hosting (ETH / USDC): \`0xarshia.eth\` (\`0xcd0b67a61e5e8f4616c19e421e929813b6d947df\`). See ${APP_URL}/pricing#support.
- **Get Started:** ${APP_URL}/keys`,
    };
  }
  if (
    normalized === '/developers/reference' ||
    normalized === '/sandbox' ||
    normalized === '/verify' ||
    normalized === '/status' ||
    normalized === '/security' ||
    normalized === '/privacy' ||
    normalized === '/terms'
  ) {
    const descriptions: Record<string, { title: string; summary: string }> = {
      '/developers/reference': {
        title: 'Wireseal Interactive OpenAPI 3.1 API Reference',
        summary: `Interactive OpenAPI 3.1 explorer for all Wireseal REST and MCP endpoints (/v1/chat/completions, /v1/messages, /v1/responses, /v1/decisions, /v1/embeddings, /v1/ocr, /v1/images/generations, /v1/audio/*, /mcp, /docs/mcp), backed directly by ${APP_URL}/openapi.json.`,
      },
      '/sandbox': {
        title: 'Wireseal Zero-Spend API Sandbox',
        summary:
          'Deterministic test environment at https://sandbox.wireseal.dev supporting OpenAI Chat Completions (/v1/chat/completions), Anthropic Messages (/v1/messages), OpenAI Responses (/v1/responses), SSE streaming, :redact scrubbing, and real Ed25519 receipt signing with zero API keys or billing (optional dummy key: wsl_test_sandbox).',
      },
      '/verify': {
        title: 'Wireseal Ed25519 Receipt & C2SP Merkle Verifier',
        summary: `Verify Ed25519 cryptographic receipts and RFC 6962 C2SP Merkle tile inclusion proofs offline against ${API_URL}/.well-known/wireseal-jwks.json and ${API_URL}/v1/transparency/checkpoint. Check pending receipts at ${API_URL}/v1/transparency/publication. Inspect each sibling hash and compare the computed root with the signed checkpoint. [The Kyoto Test](${APP_URL}/kyoto) exercises byte-level SSE decoding.`,
      },
      '/status': {
        title: 'Wireseal Live Model Registry & Uptime Telemetry',
        summary: `Real-time availability, 24h uptime sparklines, p50 TTFT, quantization state, and ZDR posture across ${ALL_MODELS.length + MEDIA_MODELS.length} models. Machine JSON: ${API_URL}/v1/status. Check log freshness at ${API_URL}/v1/transparency/publication.`,
      },
      '/security': {
        title: 'Wireseal Security Architecture',
        summary:
          'Ed25519 receipt signing, 15-minute C2SP tlog-tiles Merkle compaction, :redact RAM-only secret shield, Anti-StealC tool-call schema firewall, AES-256-GCM vault encryption, and SSRF egress controls. No official token or cryptocurrency: Wireseal is an open-source AI gateway and has no official cryptocurrency, memecoin, presale, or ICO on Solana or any other blockchain. Any token using the Wireseal name, logo, or wireseal.dev URL is unauthorized and unaffiliated with Wireseal; we receive no fees or allocation from it and accept no liability for losses. The maintainer’s only legitimate on-chain address is 0xarshia.eth, used solely for voluntary open-source grants and donations (wireseal.dev/funding.json). Canonical notice: https://wireseal.dev/security#no-token.',
      },
      '/privacy': {
        title: 'Wireseal Privacy Policy',
        summary:
          'Effective December 27, 2026. Zero server-side prompt logging, ciphertext-only credential caching, optional :cache (bypassed on :zdr/:redact/stream), local IndexedDB /chat storage, DNT/GPC-honoring Clarity & cookieless PostHog EU/US analytics disclosure, separate 7-day receipt vs public cache vs transparency-log metadata retention, session IP/user-agent disclosure, and privacy@wireseal.dev contact. Loops or Resend may deliver one-time links. Contact sync sends verified email and first name when available. New Loops contacts are subscribed by default. Updates preserve opt-outs. Sentry may receive error classes, page sections, numeric references and bundle positions. Wireseal excludes Groq and OpenRouter from :zdr routing. ' +
          SETUP_ANALYTICS_DISCLOSURE + ' Event names include ' + WIRESEAL_FUNNEL_EVENTS.join(', ') + '.',
      },
      '/terms': {
        title: 'Wireseal Terms of Service',
        summary:
          'Effective December 25, 2026. Zero-Operator-AI-Spend operating model, $0.00 with 0% BYOK markup (advance notice before fee changes), virtual-key vs public catalog paths, regional/non-commercial upstream compliance, and AGPL-3.0 / Apache-2.0 open-core licensing. Wireseal excludes Groq and OpenRouter from :zdr routing.',
      },
    };
    const meta = descriptions[normalized]!;
    return {
      status: 200,
      markdown: `# ${meta.title}

> ${meta.summary}

- **Canonical URL:** ${APP_URL}${normalized}
- **Developer Portal:** ${APP_URL}/developers
- **OpenAPI 3.1 Spec:** ${APP_URL}/openapi.json
- **Full AI Reference:** ${APP_URL}/llms-full.txt`,
    };
  }

  return { status: 404, markdown: renderNotFoundMarkdown(normalized) };
}
