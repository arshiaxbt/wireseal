// SPDX-License-Identifier: AGPL-3.0-only
import { MCP_APPS_MARKDOWN } from '@/lib/mcp-server-card';
import { ACCOUNT_HELP, CATALOG_SUMMARY, EXHAUSTION_HELP, ROUTING_HELP } from '@wireseal/shared/discovery';
import { resolvePublicPortalUrls } from '@/lib/ard-catalog';

export const dynamic = 'force-dynamic';

export async function GET() {
  const { appUrl, apiBase } = await resolvePublicPortalUrls();

  const lines = [
    '# Wireseal — API, MCP & Cryptographic Verification Reference (llms.txt)',
    '',
    '> Machine-readable developer index covering Wireseal OpenAI, Anthropic, Responses, Calibrated Decisions, Streamable HTTP MCP, Agent Auth, and Ed25519 + C2SP Merkle verification.',
    '',
    `- ${CATALOG_SUMMARY} ${ACCOUNT_HELP}`,
    `- ${ROUTING_HELP} ${EXHAUSTION_HELP}`,
    '',
    '## Core API Endpoints',
    `- [OpenAI Chat Completions](${apiBase}/v1/chat/completions): Streaming SSE & JSON inference supporting \`:zdr\`, \`:fast\`, \`:fallback\`, \`:never-stop\`, \`:redact\`, \`:compact\`, \`:online\`, and \`:cache\`.`,
    `- [OpenAI Responses API](${apiBase}/v1/responses): Drop-in Codex CLI & Responses SDK endpoint.`,
    `- [Anthropic Messages API](${apiBase}/v1/messages): Drop-in Claude Code & Anthropic SDK compatibility (\`x-api-key: wsl_live_...\`).`,
    `- [Calibrated Decisions API](${apiBase}/v1/decisions): Structured System One calibrated decision endpoint.`,
    `- [Zero-Spend Sandbox API](https://sandbox.wireseal.dev): Zero-auth deterministic sandbox (\`https://sandbox.wireseal.dev/v1/chat/completions\`, \`/messages\`, \`/responses\`) with real Ed25519 receipts and optional \`Bearer wsl_test_sandbox\`.`,
    `- [Streamable HTTP Product MCP](${apiBase}/mcp): JSON-RPC 2.0 MCP server with OAuth 2.1 + S256 PKCE & Bearer auth.`,
    `- [Zero-Auth Documentation MCP](${apiBase}/docs/mcp): Read-only MCP server for searching Wireseal guides, providers, and models.`,
    '',
    '## Agent Discovery, Auth & Open Standards',
    `- [Agent Authentication (auth.md)](${appUrl}/auth.md): Autonomous discovery, registration, claim, PKCE exchange, and revocation specification.`,
    `- [OpenAPI 3.1 Specification](${appUrl}/openapi.json): Complete typed schema contract for all gateway operations.`,
    `- [RFC 9727 API Catalog](${appUrl}/.well-known/api-catalog): \`application/linkset+json\` index of API and MCP anchors.`,
    `- [Agentic Resource Discovery (ard.json)](${appUrl}/.well-known/ard.json): ARD manifest with \`urn:air:wireseal.dev:*\` entries and Ed25519/Merkle trust manifests.`,
    `- [MCP Server Card](${appUrl}/.well-known/mcp/server-card.json): \`application/mcp-server-card+json\` metadata for Product & Docs MCP servers.`,
    `- [A2A v1.0 Agent Card](${appUrl}/.well-known/agent-card.json): Wireseal REST and MCP interfaces and skill descriptors.`,
    `- [NLWeb v0.55 Ask Endpoint](${appUrl}/ask): Natural-language Schema.org search (JSON & SSE).`,
    `- [Agent Skills Discovery](${appUrl}/.well-known/agent-skills/index.json): SHA-256-digested \`wireseal-gateway\` skill manifest.`,
    '',
    '## Cryptographic Verification & Open Source',
    `- [Public Ed25519 JWKS](${appUrl}/.well-known/wireseal-jwks.json): Public verification keys for \`X-Wireseal-Signature\`.`,
    `- [Publication status](${apiBase}/v1/transparency/publication): Signed tree size, storage time and oldest pending receipt.`,
    `- [C2SP RFC 6962 Merkle Checkpoint](${apiBase}/v1/transparency/checkpoint): Signed 15-minute transparency log checkpoint.`,
    `- [Browser & CLI Verifier](${appUrl}/verify): Offline receipt and inclusion-proof verifier (\`npx wireseal-verify\`).`,
    `- [The Kyoto Test](${appUrl}/kyoto) replays interleaved SSE tool calls byte by byte with a downloadable Apache-2.0 fixture. No inference or signup required.`,
    `- ${MCP_APPS_MARKDOWN}`,
    '- [GitHub Monorepo](https://github.com/arshiaxbt/wireseal): Open-source AGPL-3.0 gateway/portal + Apache-2.0 SDKs (`@wireseal/sdk`, `@wireseal/ai-sdk-provider`, `@wireseal/cli`, `wireseal` on PyPI).',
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
