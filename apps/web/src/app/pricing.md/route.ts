// SPDX-License-Identifier: AGPL-3.0-only
import { MCP_APPS_MARKDOWN } from '@/lib/mcp-server-card';
import { ACCOUNT_HELP, CATALOG, EXHAUSTION_HELP, GATEWAY_VERSION, ROUTING_HELP } from '@wireseal/shared/discovery';
import {
  ALL_MODELS,
  MAX_COMBO_STEPS,
  MAX_CREDENTIALS_PER_USER,
  MAX_USER_ROUTING_PRESETS,
  PROVIDER_LIST,
} from '@wireseal/shared/models';
import { DECISION_MODELS, MEDIA_MODELS } from '@wireseal/shared/media-models';
import { WIRESEAL_LINKEDIN_URL, WIRESEAL_X_URL } from '@/lib/social-links';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const PROVIDER_COUNT = PROVIDER_LIST.length;

const PRICING_MARKDOWN = `# Pricing — Wireseal (v${GATEWAY_VERSION})

> Wireseal is $0.00/month with 0% BYOK markup and zero credit card required; advance notice provided before any fee policy change.

## Hosted Public Gateway (https://wireseal.dev)
- **Price:** $0.00 / month (advance notice provided before any fee policy change)
- **BYOK Markup:** 0% (Wireseal never charges a platform fee, token surcharge, or credit-card deposit)
- **Credit Card Required:** No
- **Model Catalog:** ${TOTAL_MODELS} verified free models (${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} Multimodal & Decision models, including ${DECISION_MODELS.length} calibrated Decision models)
- **Upstream Providers:** ${PROVIDER_COUNT} strictly recurring $0.00 zero-card providers (zero finite starter-credit traps)
- **Connect Modes:**
  - Upstream OAuth (${PROVIDER_LIST.filter((p) => p.oauthSupported).map((p) => p.name).join(', ')})
  - Zero-signup remote cloud pools (AI Horde, BlockRun, Kilo Gateway)
  - Encrypted AES-256-GCM BYOK vault (up to ${MAX_CREDENTIALS_PER_USER} credential slots per account)
  - Stateless per-request passthrough via \`X-Provider-Key\` header (zero storage)
- **Scoped Virtual Keys:** ${ACCOUNT_HELP} Keys support configurable expiry (\`1..365\` days or never), custom rate limits (\`1..120\` RPM + optional daily RPD/TPD budgets per key), pause/resume, in-place secret rotation, scope presets (\`all\`, \`zdr\`, \`fast\`, \`flagship\`, \`custom\`), and up to 50 allowed model IDs per key
- [Setup and troubleshooting](https://wireseal.dev/guides) includes ${CATALOG.guides} guides. ${ROUTING_HELP} ${EXHAUSTION_HELP}
- **Custom Failover Combos:** Up to ${MAX_USER_ROUTING_PRESETS} saved \`wireseal/combo/<slug>\` chains (${MAX_COMBO_STEPS} steps each)
- **Included Features ($0.00):**
  - OpenAI Chat Completions (\`/v1/chat/completions\`), Responses (\`/v1/responses\`), Anthropic Messages (\`/v1/messages\`), Calibrated Decisions (\`/v1/decisions\`), Multimodal routes, Streamable HTTP MCP (\`/mcp\`, including \`wireseal_can_run\` route preflight), and Zero-Auth Docs MCP (\`/docs/mcp\`)
  - ${MCP_APPS_MARKDOWN}
  - [The Kyoto Test](https://wireseal.dev/kyoto) includes an Apache-2.0 fixture for offline SSE replay.
  - Per-response Ed25519 cryptographic receipts (100% signed via \`X-Wireseal-Signature\` on non-streaming JSON or \`: wireseal-receipt\` SSE trailer on streams; persisted to D1 on incidents, 1% default sampling, or \`X-Wireseal-Persist-Receipt: true\`) + RFC 6962 C2SP Merkle compactor (15-minute cadence, up to 500 persisted receipts per batch)
  - All 8 composable modifiers: \`:zdr\`, \`:fast\`, \`:fallback\`, \`:never-stop\`, \`:redact\`, \`:compact\`, \`:online\` (live web search included at $0.00 vs $4 per 1,000 search results on OpenRouter), \`:cache\` ($0 edge exact-match caching, strictly bypassed on \`:zdr\`, \`:redact\`, \`:online\`, and streaming)
  - 24h / 7d / 30d Usage Analytics Dashboard (zero prompt logging)
  - Broadcast Observability & Smart Alerts (zero-PII OTLP, Langfuse, Helicone, PostHog, Sentry, Discord, signed Webhooks) + Live Free AI Observatory (\`/observatory\`) with model identity match rates and silent-swap alerts
  - Official Apache-2.0 TypeScript (\`@wireseal/sdk\`), native Vercel AI SDK v6 (\`@wireseal/ai-sdk-provider\`, \`ProviderV3\`), Python (\`wireseal\` + \`AsyncWireseal\`), and CLI (\`@wireseal/cli\` / \`wireseal-verify\`)

## Self-Hosted Open-Core Deployment
- **Server License:** AGPL-3.0-only (Gateway, Verifier, Web Portal, DB schema)
- **SDK & CLI License:** Apache-2.0 (\`@wireseal/shared\`, \`@wireseal/sdk\`, \`@wireseal/ai-sdk-provider\`, \`@wireseal/cli\`, \`wireseal\`, \`wireseal-verify\`)
- **Infrastructure Cost:** $0.00 / month up to ~48,000 requests/day on Cloudflare Workers Free + Neon Serverless Postgres Free
- **Source Code:** https://github.com/arshiaxbt/wireseal

## Comparison Summary
| Capability | Wireseal | OpenRouter | LiteLLM |
| :--- | :--- | :--- | :--- |
| Platform / BYOK Markup | 0% ($0.00) | 5% BYOK fee above $25,000/mo inference (Standard/Business; custom Enterprise) | Self-hosted / paid enterprise |
| Live Web Search (\`:online\`) | $0.00 included | $4 per 1,000 search results | External tool setup |
| Cryptographic Receipts | Ed25519 + C2SP Merkle log | None | None |
| Credit Card Required | Never | For paid / high-tier usage | Depends on upstream |

## Commercial License & Hosting Support
- **Commercial AGPL-3.0 Dual License:** Need to embed the \`AGPL-3.0-only\` gateway, verifier, web portal, or DB schema inside closed-source software, or need custom commercial terms / SLA? See https://github.com/arshiaxbt/wireseal/blob/main/COMMERCIAL-LICENSE.md or email \`support@wireseal.dev\` (settled directly in USDC via \`0xarshia.eth\` or a Request Finance USDC invoice; 0% BYOK markup).
- **Optional Crypto Support (Hosting):** Help cover Cloudflare Workers & Postgres hosting (ETH / USDC on Ethereum, Base, Arbitrum, or Optimism): \`0xarshia.eth\` (\`0xcd0b67a61e5e8f4616c19e421e929813b6d947df\`).

## Support & Contact
- Website: https://wireseal.dev
- Pricing & Support: https://wireseal.dev/pricing#support
- Developer Portal: https://wireseal.dev/developers
- Email: support@wireseal.dev
- GitHub Issues: https://github.com/arshiaxbt/wireseal/issues
- X (Twitter): ${WIRESEAL_X_URL}
- LinkedIn: ${WIRESEAL_LINKEDIN_URL}
`;

const PRICING_MD_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Content-Language': 'en',
  'Content-Type': 'text/markdown; charset=utf-8',
  'Content-Signal': 'ai-train=yes, search=yes, ai-input=yes',
  'x-markdown-tokens': String(Math.ceil(PRICING_MARKDOWN.length / 4)),
  'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
  'X-Robots-Tag': 'noindex, follow',
} as const;

export async function GET() {
  return new Response(PRICING_MARKDOWN, {
    status: 200,
    headers: PRICING_MD_HEADERS,
  });
}

export async function HEAD() {
  return new Response(null, {
    status: 200,
    headers: PRICING_MD_HEADERS,
  });
}
