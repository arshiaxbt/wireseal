// SPDX-License-Identifier: AGPL-3.0-only
import { RECEIPT_STORAGE_GUIDE } from '@/lib/receipt-copy';
import { MCP_APPS_MARKDOWN } from '@/lib/mcp-server-card';
import { ACCOUNT_HELP, EXHAUSTION_HELP, GATEWAY_VERSION, ROUTING_HELP } from '@wireseal/shared/discovery';
import {
  ALL_MODELS,
  ARENA_BENCHMARK_META,
  DECISION_MODELS,
  MAX_COMBO_STEPS,
  MAX_CREDENTIALS_PER_USER,
  MAX_USER_ROUTING_PRESETS,
  MEDIA_MODELS,
  MEDIA_SEMANTIC_ALIASES,
  PROVIDER_LIST,
  SEMANTIC_ALIASES,
  STARTER_COMBO_TEMPLATES,
} from '@wireseal/shared';
import { formatModelPrivacyTag } from '@/lib/model-availability';
import { getModelPageHref } from '@/lib/model-slugs';
import { resolvePublicPortalUrls } from '@/lib/ard-catalog';
import { BUILD_UPDATED_ISO } from '@/lib/seo-constants';
import { WIRESEAL_LINKEDIN_URL, WIRESEAL_X_URL } from '@/lib/social-links';
import { ALL_COMPARE_PAGES } from '../compare/compare-catalog';
import { ALL_GUIDE_PAGES } from '../guides/guides-catalog';
import { MULTIMODAL_HUB_LIST } from '../free/modality-hub';
import { MODEL_FAMILY_HUBS } from '../free/family-catalog';

export const dynamic = 'force-dynamic';

function formatCategorySummary(): string {
  const counts = new Map<string, number>();
  for (const model of ALL_MODELS) {
    counts.set(model.category, (counts.get(model.category) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([category, count]) => `${category} (${count})`)
    .join(', ');
}

function formatModalitySummary(): string {
  const counts = new Map<string, number>();
  for (const model of MEDIA_MODELS) {
    counts.set(model.modality, (counts.get(model.modality) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([modality, count]) => `${modality} (${count})`)
    .join(', ');
}

export async function GET() {
  const { appUrl, apiBase } = await resolvePublicPortalUrls();
  const totalModels = ALL_MODELS.length + MEDIA_MODELS.length;
  const providerCount = PROVIDER_LIST.length;

  const flagshipLlms = ALL_MODELS.filter((m) => m.isFlagship).slice(0, 8);
  const flagshipDecisions = DECISION_MODELS.filter((m) => m.isFlagship).slice(0, 4);

  const lines = [
    `# Wireseal (v${GATEWAY_VERSION})`,
    '',
    `> Open-source OpenAI, Anthropic, and MCP gateway unifying zero-card $0.00 AI providers with Ed25519 receipts, C2SP Merkle logs, and 0% BYOK markup.`,
    `> Last verified: ${BUILD_UPDATED_ISO}`,
    '',
    '## When to Use Wireseal',
    '- **Free coding-agent & IDE inference:** Use `https://api.wireseal.dev/v1` (OpenAI) or `https://api.wireseal.dev/v1/messages` (Anthropic / Claude Code) with `wireseal/never-stop` when you need zero-card recurring free models with automatic HTTP 402/429 failover.',
    '- **Zero-markup BYOK routing:** Route your own free-tier OAuth or BYOK keys across zero-card providers with 0% BYOK markup.',
    '- **Privacy-sensitive prompts:** Append `:zdr` for fail-closed Zero Data Retention routing (`HTTP 422` if unavailable) and `:redact` for reversible RAM-only secret & PII scrubbing.',
    '- **Cryptographic model verification** — Check the Ed25519 signature from `X-Wireseal-Signature` on JSON replies or the `: wireseal-receipt` SSE trailer. ' +
      RECEIPT_STORAGE_GUIDE +
      ' The RFC 6962 C2SP Merkle compactor runs every 15 minutes (up to 500 persisted receipts per batch).',
    '- **MCP tool delegation:** Connect AI hosts (Claude, ChatGPT, Grok Build, VS Code) to `https://api.wireseal.dev/mcp` (Streamable HTTP + OAuth 2.1 PKCE) or zero-auth Docs MCP (`https://api.wireseal.dev/docs/mcp`) to preflight routes (`wireseal_can_run`), delegate subtasks, check live free pools, or verify receipts.',
    '',
    '## Docs',
    `- [Wireseal API & Developer Portal](${appUrl}/developers): Base URLs, authentication, Scoped Virtual Keys, rate-limit headers, RFC 8594 deprecation policy, and machine-readable specs.`,
    `- [Free AI APIs](${appUrl}/free-ai-api): Directory of recurring $0.00 zero-card AI providers and verified free models.`,
    `- [Verified Model Catalog](${appUrl}/models): Filter, sort, and compare live-verified LLMs, Decision, Image, Audio, 3D, Video, and RAG models.`,
    `- [Zero-Card Providers Directory](${appUrl}/providers): Free limits, reset clocks, ZDR privacy posture, and setup snippets for every supported provider.`,
    `- [Connect Guide, SDKs & MCP](${appUrl}/connect): Drop-in configuration for @wireseal/sdk, Python wireseal, Claude Code, Grok Build, Cline, OpenCode, and Streamable HTTP MCP.`,
    `- [Scoped Virtual Keys & Usage Analytics](${appUrl}/keys): Self-serve key minting (expiry, 1..120 RPM, allowlists, auto-modifiers), 24h/7d/30d analytics, and ${MAX_CREDENTIALS_PER_USER}-slot AES-256-GCM BYOK vault.`,
    `- [Ed25519 & C2SP Merkle Verifier](${appUrl}/verify): Offline browser WebCrypto receipt verifier, Merkle inclusion proof checker, and silent-swap drift telemetry.`,
    `- [The Kyoto Test](${appUrl}/kyoto) replays interleaved SSE tool calls byte by byte with a downloadable Apache-2.0 fixture. No inference or signup required.`,
    `- ${MCP_APPS_MARKDOWN}`,
    `- [Live Telemetry Observatory](${appUrl}/observatory) compares speed, TTFT, uptime and 429 rates alongside model identity matches and silent swaps from saved receipts.`,
    `- [Live Model Status & Uptime](${appUrl}/status): Real-time availability, 24h uptime sparklines, p50 TTFT, and quantization status.`,
    `- [External Status Page (status.wireseal.dev)](https://status.wireseal.dev): Independent 12happy uptime monitoring for the hosted gateway, portal, and verifier.`,
    '',
    '## Multimodal & Model-Family Hubs',
    ...MULTIMODAL_HUB_LIST.map(
      (hub) => `- [${hub.shortTitle}](${appUrl}/${hub.slug}): ${hub.metaDescription}`,
    ),
    ...MODEL_FAMILY_HUBS.map(
      (hub) => `- [${hub.shortTitle}](${appUrl}/free/${hub.family}): ${hub.metaDescription}`,
    ),
    '',
    '## Comparisons & Setup Guides',
    ...ALL_COMPARE_PAGES.map(
      (p) => `- [${p.title}](${appUrl}/compare/${p.slug}): ${p.verdictSummary}`,
    ),
    ...ALL_GUIDE_PAGES.map(
      (g) => `- [${g.title}](${appUrl}/guides/${g.slug}): ${g.metaDescription}`,
    ),
    '',
    '## Modular Section Indexes (llms.txt)',
    `- [Models Section Index](${appUrl}/models/llms.txt): Focused catalog of all verified zero-card LLMs, Calibrated Decision models, Multimodal endpoints, and semantic aliases.`,
    `- [Guides Section Index](${appUrl}/guides/llms.txt): Step-by-step IDE, CLI, SDK, fail-closed ZDR, and HTTP 429 rescue guides plus head-to-head gateway comparisons.`,
    `- [Developers Section Index](${appUrl}/developers/llms.txt): Focused API, MCP, Agent Auth, ARD, and Ed25519 + C2SP Merkle verification specification index.`,
    '',
    '## Machine-Readable Specs & API',
    `- [Full AI & Developer Reference (llms-full.txt)](${appUrl}/llms-full.txt): Exhaustive catalog of all ${totalModels} models, ${providerCount} providers, modifiers, headers, SDKs, and CLI commands.`,
    `- [Agentic Resource Discovery (ard.json)](${appUrl}/.well-known/ard.json): Canonical ARD manifest indexing Wireseal MCP servers, OpenAPI, agent card, NLWeb ask, and Ed25519/Merkle trust manifests.`,
    `- [RFC 9727 API Catalog](${appUrl}/.well-known/api-catalog): \`application/linkset+json\` service discovery for \`${apiBase}/v1\` and \`${apiBase}/mcp\`.`,
    `- [MCP Server Card](${appUrl}/.well-known/mcp/server-card.json): \`application/mcp-server-card+json\` metadata for Product (\`${apiBase}/mcp\`) and Docs (\`${apiBase}/docs/mcp\`) servers.`,
    `- [Agent Authentication (auth.md)](${appUrl}/auth.md): Autonomous discovery, registration, claim, PKCE exchange, and revocation guide.`,
    `- [NLWeb v0.55 Ask Endpoint](${appUrl}/ask): Natural-language Schema.org search across models, providers, and guides (JSON & SSE).`,
    `- [OpenAPI 3.1 Specification](${appUrl}/openapi.json): Typed schemas, operationIds, named OAuth2 scopes, and error models for all gateway endpoints.`,
    `- [Structured Pricing (pricing.md)](${appUrl}/pricing.md): Plain-text $0.00 pricing, 0% BYOK markup, rate limits, and $0/mo self-hosting footprint.`,
    `- [Agent Setup Skill (SKILL.md)](${appUrl}/SKILL.md): Installable agent skill with verified base URLs, composable modifiers, and receipt checks.`,
    `- [AI Catalog Manifest](${appUrl}/.well-known/ai-catalog.json): Machine-readable index of Wireseal MCP, OpenAPI, JWKS, and transparency log surfaces.`,
    `- [MCP Registry Manifest (server.json)](${appUrl}/server.json): Official Model Context Protocol metadata for Streamable HTTP (${apiBase}/mcp).`,
    '- [Glama MCP Connector](https://glama.ai/mcp/connectors/dev.wireseal/gateway): Verified Glama directory connector listing and installation instructions for the Wireseal MCP server.',
    '- [Open-Source Monorepo (GitHub)](https://github.com/arshiaxbt/wireseal): Full AGPL-3.0 gateway/portal and Apache-2.0 SDKs (`@wireseal/sdk`, `@wireseal/ai-sdk-provider`, `@wireseal/cli`, `wireseal`).',
    '- [Commercial AGPL-3.0 Dual License (COMMERCIAL-LICENSE.md)](https://github.com/arshiaxbt/wireseal/blob/main/COMMERCIAL-LICENSE.md): Commercial dual-licensing terms for closed-source embedding of AGPL-3.0-only workspaces.',
    `- [FLOSS Funding Manifest (funding.json)](${appUrl}/funding.json): Open-source grant, sponsorship, and hosting support manifest (well-known index at ${appUrl}/.well-known/funding-manifest-urls).`,
    `- [OpenAI Chat Completions](${apiBase}/v1/chat/completions): Streaming SSE & JSON completions supporting all 8 composable modifiers (\`:zdr\`, \`:fast\`, \`:fallback\`, \`:never-stop\`, \`:redact\`, \`:compact\`, \`:online\`, \`:cache\`), granular \`provider\` routing, and \`json_schema\` auto-repair.`,
    `- [Anthropic Messages API](${apiBase}/v1/messages): Drop-in Claude Code & Anthropic SDK compatibility with prompt caching passthrough.`,
    `- [Streamable HTTP MCP Server](${apiBase}/mcp): JSON-RPC 2.0 MCP endpoint with OAuth 2.1 PKCE discovery (${appUrl}/.well-known/oauth-authorization-server).`,
    `- [Calibrated Decisions API](${apiBase}/v1/decisions): System One calibrated decision endpoint across ${DECISION_MODELS.length} zero-card models.`,
    `- [Public Model Directory](${apiBase}/v1/models): Zero-auth GET endpoint listing live models (?include_media=true).`,
    `- [Zero-Spend Sandbox Environment](${appUrl}/sandbox): Deterministic zero-auth sandbox (\`https://sandbox.wireseal.dev/v1/chat/completions\`, \`/messages\`, \`/responses\`, optional \`Bearer wsl_test_sandbox\`) with real Ed25519 receipts and zero production side effects.`,
    `- [Transparency publication](${apiBase}/v1/transparency/publication): Latest signed tree size and oldest pending receipt.`,
    `- [Public Ed25519 JWKS & C2SP Checkpoint](${apiBase}/.well-known/wireseal-jwks.json): Cryptographic verification keys and RFC 6962 checkpoint (${apiBase}/v1/transparency/checkpoint).`,
    '',
    '## Flagship Verified Models',
    ...flagshipLlms.map(
      (m) =>
        `- [${m.name} (\`${m.id}\`)](${appUrl}${getModelPageHref(m.id)}): ${m.bestFor} · ${Math.round(m.contextLength / 1000)}K ctx · ~${m.typicalTokPerSec} tok/s · ${formatModelPrivacyTag(m)}.`,
    ),
    ...flagshipDecisions.map(
      (m) =>
        `- [${m.name} (\`${m.id}\`)](${appUrl}${getModelPageHref(m.id)}): Calibrated Decision via POST ${m.endpoint} · ${m.specLabel} · score ${m.powerScore}/100.`,
    ),
    '',
    '## Optional',
    `- [About Wireseal](${appUrl}/about): Mission, Zero-Operator-AI-Spend economics, cryptographic integrity, and hybrid open-core governance.`,
    `- [Security Architecture](${appUrl}/security): Ed25519 signing, C2SP Merkle compaction, :redact RAM shield, Anti-StealC firewall, and SSRF controls.`,
    `- [Privacy Policy](${appUrl}/privacy): Zero prompt logging, AES-256-GCM credential vault, 7-day digest-only receipts, and fail-closed :zdr. Includes Loops and Resend email processing, PostHog setup events and Sentry diagnostics.`,
    `- [Terms of Service](${appUrl}/terms): User-owned credential terms and zero-markup platform boundaries.`,
    '',
    '## Key Facts',
    `- [Account access](${appUrl}/keys) — ${ACCOUNT_HELP}`,
    `- [Live catalog](${apiBase}/v1/models?include_media=true) — ${ROUTING_HELP}`,
    `- [Routing errors](${appUrl}/openapi.json) — ${EXHAUSTION_HELP} Respect Retry-After.`,
    `- [Setup and troubleshooting](${appUrl}/guides) — ${ALL_GUIDE_PAGES.length} guides. [Docs MCP](${apiBase}/docs/mcp) is read-only and requires no token.`,
    `- [Agent card](${appUrl}/.well-known/agent-card.json) and [public skills](${appUrl}/.well-known/agent-skills/index.json). Install with \`npx skills add arshiaxbt/wireseal\`.`,
    `- Catalog: ${totalModels} verified models (${ALL_MODELS.length} LLMs: ${formatCategorySummary()}; ${MEDIA_MODELS.length} Multimodal/Decision: ${formatModalitySummary()}) across ${providerCount} zero-card providers.`,
    `- Benchmarks: LLM and image capability rankings are calibrated from official Arena (${ARENA_BENCHMARK_META.attributionUrl}, dataset ${ARENA_BENCHMARK_META.dataset}, ${ARENA_BENCHMARK_META.license}, snapshot ${ARENA_BENCHMARK_META.publishedAt}); models not yet listed on Arena are marked Unranked.`,
    `- Semantic Aliases (${SEMANTIC_ALIASES.length + MEDIA_SEMANTIC_ALIASES.length}) & Starter Combos (${STARTER_COMBO_TEMPLATES.length}): \`wireseal/never-stop\`, \`wireseal/auto-code\`, \`wireseal/decision\`, plus up to ${MAX_USER_ROUTING_PRESETS} custom combos (${MAX_COMBO_STEPS} steps each).`,
    '- Strict routing excludes Groq and OpenRouter. Check the model’s eligible routes before using `:zdr`.',
    '- Pricing: $0.00/mo with 0% BYOK markup (advance notice provided before any fee policy change), Zero-Operator-AI-Spend, zero credit card required.',
    '- Licensing: AGPL-3.0-only server/portal (commercial license available via support@wireseal.dev); Apache-2.0 for @wireseal/sdk, @wireseal/ai-sdk-provider (ProviderV3), @wireseal/cli, Python wireseal, @wireseal/shared, and wireseal-verify CLI.',
    `- Self-Hosting: Multi-arch Docker (\`ghcr.io/arshiaxbt/wireseal:latest\` with optional \`WIRESEAL_SELFHOST_API_KEY\` & dual-stack IPv6 \`HOST=::\`) or Cloudflare Workers + Neon Postgres (${appUrl}/pricing#support).`,
    '- SDK, CLI & Telemetry: `npm i @wireseal/sdk`, `npm i @wireseal/ai-sdk-provider`, `npx @wireseal/cli init`, `pip install wireseal`, `npx wireseal-verify log-verify`, Scoped Virtual Keys (`/api/keys`), and multi-day Usage Analytics (`/api/keys/telemetry`).',
    '- Versioning & Content Negotiation: URL-versioned /v1/ API with RFC 8594 90-day Deprecation/Sunset guarantee, RFC RateLimit-* headers, and Accept: text/markdown on all public pages.',
    '- Internationalization: 12-language subfolder portal (English unprefixed + /fa, /zh, /es, /ja, /ko, /de, /fr, /pt, /ru, /ar, /tr across 14 core routes; RTL on Persian & Arabic; 13-way hreflang).',
    '',
    '## Contact',
    `- Website: ${appUrl}`,
    `- Contact Page: ${appUrl}/contact`,
    '- Email: support@wireseal.dev',
    '- GitHub: https://github.com/arshiaxbt/wireseal',
    `- X (Twitter): ${WIRESEAL_X_URL}`,
    `- LinkedIn: ${WIRESEAL_LINKEDIN_URL}`,
    '',
  ];

  return new Response(lines.join('\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Robots-Tag': 'noindex, follow',
    },
  });
}
