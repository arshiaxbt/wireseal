// SPDX-License-Identifier: AGPL-3.0-only
import { ALL_MODELS, PROVIDER_LIST } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const PROVIDER_COUNT = PROVIDER_LIST.length;

const SKILL_MARKDOWN = `---
name: wireseal-gateway
description: Configure, query, and cryptographically verify free AI inference through the Wireseal open-source OpenAI, Anthropic, Responses, and MCP gateway (${TOTAL_MODELS} verified 2026 models across ${PROVIDER_COUNT} zero-card $0.00 recurring providers with 0% BYOK markup).
version: 5.0.0
homepage: https://wireseal.dev
---

# Wireseal Gateway — Agent Setup & Usage Skill

Use this skill when a user asks to connect an IDE, coding agent, application, or script to **Wireseal** (\`https://api.wireseal.dev\`), browse verified \`$0.00\` recurring free AI models without a credit card, or verify Ed25519 receipts and RFC 6962 C2SP Merkle proofs.

## Key Endpoints
- **OpenAI Base URL:** \`https://api.wireseal.dev/v1\`
- **Anthropic Messages Base URL:** \`https://api.wireseal.dev\` (\`POST /v1/messages\`)
- **Streamable HTTP MCP Server:** \`https://api.wireseal.dev/mcp\` (OAuth 2.1 PKCE + Bearer \`wsl_live_...\`)
- **Public Model Directory (no auth required):** \`GET https://api.wireseal.dev/v1/models?include_media=true\`
- **Public Ed25519 JWKS:** \`GET https://api.wireseal.dev/.well-known/wireseal-jwks.json\`
- **C2SP Merkle Checkpoint:** \`GET https://api.wireseal.dev/v1/transparency/checkpoint\`
- **OpenAPI 3.1 Spec:** \`https://wireseal.dev/openapi.json\`
- **Pricing & Limits:** \`https://wireseal.dev/pricing.md\`

## Quickstart Setup

### 1. Get a Free Key
Direct the user to create a free Scoped Virtual Key (\`wsl_live_...\`) at \`https://wireseal.dev/keys\` and connect any of the ${PROVIDER_COUNT} zero-card free providers via 1-Click OAuth or BYOK (0% markup, no credit card).

### 2. Configure Coding Agents (1 Command)
\`\`\`bash
# Claude Code (Anthropic Messages API)
export ANTHROPIC_BASE_URL="https://api.wireseal.dev"
export ANTHROPIC_AUTH_TOKEN="wsl_live_YOUR_KEY"
export ANTHROPIC_MODEL="wireseal/never-stop"

# OpenAI-compatible SDKs, Cursor, Cline, OpenCode
export OPENAI_BASE_URL="https://api.wireseal.dev/v1"
export OPENAI_API_KEY="wsl_live_YOUR_KEY"
\`\`\`

### 3. Composable Modifiers (Append in Any Order)
- \`:never-stop\` — automatic cross-provider HTTP 402/429 failover across peer free models
- \`:zdr\` — fail-closed (\`HTTP 422\`) Zero Data Retention routing
- \`:redact\` — reversible RAM-only secret & PII scrubbing before upstream egress
- \`:compact\` — deterministic heuristic context compaction (collapses stack frames & trims >4K older tool outputs)
- \`:cache\` — \`$0\` edge exact-match caching for deterministic calls
- \`:online\` — zero-key live web search grounding with dated citations
- \`:fast\` — prioritize lowest time-to-first-token routes

Example model ID: \`deepseek/deepseek-v4.1-flash-1214:never-stop:redact:compact\` or \`wireseal/never-stop\`.

### 4. Verify Cryptographic Authenticity
Every gateway response includes \`X-Wireseal-Receipt-Id\`, \`X-Wireseal-Model-Served\`, \`X-Wireseal-Upstream-Provider\`, and \`X-Wireseal-Signature\` (or a signed \`: wireseal-receipt\` SSE trailer). Verify receipts at \`https://wireseal.dev/verify\` or via \`GET https://api.wireseal.dev/v1/receipts/<receipt_id>\`.

## Pricing & Constraints
- Wireseal is 100% \`$0.00\` recurring with 0% BYOK markup (Zero-Operator-AI-Spend).
- Bare pinned model IDs enforce strict Zero-Silent-Fallback (honest HTTP 429/503 instead of silent downgrades unless \`:never-stop\` / \`:fallback\` / chains are requested).
- Do not bypass user consent or hardcode API keys in committed source files.
`;

export async function GET() {
  return new Response(SKILL_MARKDOWN, {
    status: 200,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
