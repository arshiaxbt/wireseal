import {
  ALL_MODELS,
  ELITE_MODELS,
  OPTIONAL_BYOK_MODELS,
  POLLINATIONS_BYOP_MODELS,
  PROVIDER_LIST,
  SEMANTIC_ALIASES,
} from '@wireseal/shared';
import { getPublicApiBaseUrl, getPublicAppUrl } from '@/lib/utils';

export async function GET() {
  const apiBase = getPublicApiBaseUrl();
  const appUrl = getPublicAppUrl();

  const lines = [
    `# Wireseal V3.0 — ${ALL_MODELS.length} Live-Verified Free Frontier AI Models Across ${PROVIDER_LIST.length} Zero-Card Providers`,
    '',
    '> Dual-protocol (OpenAI `/v1/chat/completions`, `/v1/responses` + Anthropic `/v1/messages`) Zero-KYC, Zero-Operator-AI-Spend gateway with OmniRoute failover, Anti-StealC tool-call safety, Ed25519 cryptographic receipts, C2SP Merkle transparency logs, and strict Zero-Silent-Fallback.',
    '',
    '## Base Endpoints',
    `- Portal: ${appUrl}`,
    `- Live Free LLM Registry: ${appUrl}/status`,
    `- API Keys & Provider Hub: ${appUrl}/keys`,
    `- Connect Guide (8 Clients + cURL + npx --package=wireseal-verify wireseal init): ${appUrl}/connect`,
    `- Live Authenticity Proof, Merkle Tile Verifier & Drift Radar: ${appUrl}/verify`,
    `- Live Status JSON: ${appUrl}/api/status`,
    `- Drift & Tool-Hijack Incidents (JSON / RSS): ${appUrl}/api/incidents (?format=rss)`,
    `- OpenAI-compatible Base URL: ${apiBase}/v1`,
    `- Chat Completions (OpenAI): POST ${apiBase}/v1/chat/completions`,
    `- Messages API (Anthropic / Claude Code): POST ${apiBase}/v1/messages`,
    `- Model Directory: GET ${apiBase}/v1/models`,
    `- Signed Receipt Lookup: GET ${apiBase}/v1/receipts/{receipt_id}`,
    `- Public Ed25519 JWKS: GET ${apiBase}/.well-known/wireseal-jwks.json`,
    `- C2SP Merkle Checkpoint: GET ${apiBase}/v1/transparency/checkpoint`,
    `- OpenAPI 3.1 Spec: ${appUrl}/openapi.json`,
    '',
    '## Authentication & Headers',
    '- OpenAI SDKs: `Authorization: Bearer wsl_live_...`',
    '- Anthropic SDKs / Claude Code: `x-api-key: wsl_live_...` + `anthropic-version: 2023-06-01`',
    `- Zero-Operator-AI-Spend: Every request runs on your own 1-Click OAuth 2.1 PKCE token (OpenRouter Free / Pollinations BYOP) or zero-card Free BYOK key (${PROVIDER_LIST.map((p) => `\`${p.id}\``).join(', ')}).`,
    '- Optional Request Headers:',
    '  - `X-Wireseal-Allow-Fallback: true` (default is strict Zero-Silent-Fallback returning honest 429/503)',
    '  - `X-Wireseal-Persist-Receipt: true` (persist signed Ed25519 receipt for GET /v1/receipts/:id)',
    '  - `X-Provider-Key: <key>` (optional stateless RAM-only BYOK passthrough; never stored)',
    '- Canonical Response Headers:',
    '  - `X-Wireseal-Receipt-Id`, `X-Wireseal-Model-Requested`, `X-Wireseal-Model-Served`',
    '  - `X-Wireseal-Upstream-Provider`, `X-Wireseal-Upstream-Request-Id`',
    '  - `X-Wireseal-Proof-Tier` (`T1-Audited` | `T2-Proven` | `T3-Attested`)',
    '  - `X-Wireseal-Quota-Source` (`oauth-openrouter` | `oauth-pollinations` | `byok`)',
    '  - `X-Wireseal-Signature` (emitted in HTTP header only on `stream: false`)',
    '',
    `## Approved Zero-Card Providers (${PROVIDER_LIST.length})`,
    ...PROVIDER_LIST.map(
      (p) =>
        `- \`${p.id}\` (${p.name}) | mode=${p.accessMode} | privacy=${p.privacyPolicy} | limits=${p.freeLimits}`,
    ),
    '',
    '## Semantic Aliases',
    ...SEMANTIC_ALIASES.map(
      (a) => `- \`${a.id}\` -> \`${a.targetModelId}\` (${a.description})`,
    ),
    '',
    `## Tier 1 — 1-Click OpenRouter Free PKCE (${ELITE_MODELS.length})`,
    ...ELITE_MODELS.map(
      (m) =>
        `- \`${m.id}\` (${m.name}) | bestFor=${m.bestFor} | category=${m.category} | context=${m.contextLength} | speed=${m.typicalTokPerSec}tok/s | routes=${m.routes.map((r) => r.provider).join(',')} | track=${m.probeTrack}`,
    ),
    '',
    `## Tier 2 — 1-Click Pollinations BYOP OAuth 2.1 PKCE (${POLLINATIONS_BYOP_MODELS.length})`,
    ...POLLINATIONS_BYOP_MODELS.map(
      (m) =>
        `- \`${m.id}\` (${m.name}) | bestFor=${m.bestFor} | category=${m.category} | context=${m.contextLength} | speed=${m.typicalTokPerSec}tok/s | provider=pollinations-byop | privacy=${m.privacyPolicy}`,
    ),
    '',
    `## Tiers 3 & 4 — Zero-Card Free BYOK Superchargers & Enterprise RAG (${OPTIONAL_BYOK_MODELS.length})`,
    ...OPTIONAL_BYOK_MODELS.map(
      (m) =>
        `- \`${m.id}\` (${m.name}) | bestFor=${m.bestFor} | category=${m.category} | providers=${m.routes.map((r) => r.provider).join(',')} | context=${m.contextLength} | speed=${m.typicalTokPerSec}tok/s | privacy=${m.privacyPolicy}`,
    ),
    '',
    `## Total Live-Verified Models: ${ALL_MODELS.length}`,
    '',
    '## 10-Second Auto Setup & Independent Verification CLI',
    '- Auto-configure Cursor / Claude Code / Cline / .env: `npx --package=wireseal-verify wireseal init`',
    '- Verify a receipt offline: `npx wireseal-verify receipt <receipt_id>`',
    '- Verify append-only Merkle log: `npx wireseal-verify log-verify`',
    '- Run blind probe from your own IP: `npx wireseal-verify probe prime-intellect/intellect-4:free`',
    '- Blind A/B diff against official BYOK key: `npx wireseal-verify diff prime-intellect/intellect-4:free --provider openrouter --byok $OFFICIAL_KEY`',
    '',
  ];

  return new Response(lines.join('\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
