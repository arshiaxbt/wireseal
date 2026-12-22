// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  ELITE_MODELS,
  MEDIA_MODELS,
  MEDIA_SEMANTIC_ALIASES,
  OPTIONAL_BYOK_MODELS,
  POLLINATIONS_BYOP_MODELS,
  PROVIDER_LIST,
  SEMANTIC_ALIASES,
  STARTER_COMBO_TEMPLATES,
} from '@wireseal/shared';
import { getPublicApiBaseUrl, getPublicAppUrl } from '@/lib/utils';

export async function GET() {
  const apiBase = getPublicApiBaseUrl();
  const appUrl = getPublicAppUrl();

  const lines = [
    `# Wireseal V3.5 — ${ALL_MODELS.length + MEDIA_MODELS.length} Strictly-2026 Verified Free AI Models (${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} Image/Audio/3D/RAG) Across ${PROVIDER_LIST.length} Zero-Card Providers`,
    '',
    '> Unified OpenAI, Anthropic, MCP & Multimodal (`/v1/images/generations`, `/v1/audio/speech`, `/v1/audio/transcriptions`, `/v1/embeddings`, `/v1/rerank`, `/v1/ocr`, `/v1/3d/generations`, `/v1/videos/generations`) Zero-KYC, Zero-Operator-AI-Spend gateway with Ed25519 cryptographic receipts, C2SP Merkle transparency logs, Anti-StealC tool-call safety, and HTTP 402/429 failover.',
    '',
    '## Base Endpoints',
    `- Portal: ${appUrl}`,
    `- Live Model Arena (Direct Browser SSE · Zero Operator Spend): ${appUrl}/playground`,
    `- Live Free LLM Registry & 24h Sparklines: ${appUrl}/status`,
    `- API Keys, Custom Combos, Pool Reset Clock & Quota Calculator: ${appUrl}/keys`,
    `- Connect Guide (Clients + MCP + cURL + npx --package=wireseal-verify wireseal init): ${appUrl}/connect`,
    `- Live Authenticity Proof, Failover Simulator, Merkle Tile Verifier & Drift Radar: ${appUrl}/verify`,
    `- Live Status JSON: ${appUrl}/api/status`,
    `- Drift & Tool-Hijack Incidents (JSON / RSS): ${appUrl}/api/incidents (?format=rss)`,
    `- OpenAI-compatible Base URL: ${apiBase}/v1`,
    `- Chat Completions (OpenAI): POST ${apiBase}/v1/chat/completions`,
    `- Messages API (Anthropic / Claude Code): POST ${apiBase}/v1/messages`,
    `- Image Generation & Editing: POST ${apiBase}/v1/images/generations`,
    `- Text-to-Speech & Voice Cloning: POST ${apiBase}/v1/audio/speech`,
    `- Speech-to-Text Transcription: POST ${apiBase}/v1/audio/transcriptions`,
    `- Multimodal & Text Embeddings: POST ${apiBase}/v1/embeddings`,
    `- Cross-Encoder RAG Reranking: POST ${apiBase}/v1/rerank`,
    `- Document & Layout OCR: POST ${apiBase}/v1/ocr`,
    `- 3D .glb Mesh Generation: POST ${apiBase}/v1/3d/generations`,
    `- World Video Generation: POST ${apiBase}/v1/videos/generations`,
    `- Streamable HTTP MCP Server: POST ${apiBase}/mcp`,
    `- Model Directory: GET ${apiBase}/v1/models (?include_media=true)`,
    `- Signed Receipt Lookup: GET ${apiBase}/v1/receipts/{receipt_id}`,
    `- Public Ed25519 JWKS: GET ${apiBase}/.well-known/wireseal-jwks.json`,
    `- C2SP Merkle Checkpoint: GET ${apiBase}/v1/transparency/checkpoint`,
    `- OpenAPI 3.1 Spec (v3.4.0): ${appUrl}/openapi.json`,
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
    '  - `X-Wireseal-Route-Tier` (`trivial` | `standard` | `frontier`), `X-Wireseal-Route-Reason`, `X-Wireseal-Queued-Ms`',
    '  - `X-Wireseal-Failover-Count`, `X-Wireseal-Attempted-Providers`, `X-Wireseal-Failover-Reason`',
    '- Inline Slug Modifiers & Custom Combos:',
    '  - Append `:zdr` (ZDR-only), `:fast` (lowest-latency provider), or `:fallback` (opt-in multi-model failover) to any model or alias',
    '  - Route through your own ordered fallback chain via `wireseal/combo/<slug>` (configured in `/keys`)',
    `  - 1-Click Starter Combos: ${STARTER_COMBO_TEMPLATES.map((c) => `\`wireseal/combo/${c.slug}\``).join(', ')}`,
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
    `## Multimodal, Audio, 3D, Video & RAG/OCR Models — Strictly 2026 (${MEDIA_MODELS.length})`,
    ...MEDIA_MODELS.map(
      (m) =>
        `- \`${m.id}\` (${m.name}) | modality=${m.modality} | endpoint=POST ${m.endpoint} | score=${m.powerScore}/100 | providers=${m.routes.map((r) => r.provider).join(',')} | released=${m.releasedAt}`,
    ),
    '',
    '## Media Semantic Aliases',
    ...MEDIA_SEMANTIC_ALIASES.map(
      (a) => `- \`${a.id}\` -> \`${a.targetModelId}\` (POST ${a.endpoint})`,
    ),
    '',
    `## Total Live-Verified 2026 Models: ${ALL_MODELS.length + MEDIA_MODELS.length} (${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} Multimodal)`,
    '',
    '## 10-Second Auto Setup, Local MCP & Independent Verification CLI',
    '- Auto-configure Cursor / Claude Code / Cline / .env: `npx --package=wireseal-verify wireseal init`',
    '- Run local stdio MCP server: `npx --package=wireseal-verify wireseal mcp`',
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
