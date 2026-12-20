import { ELITE_MODELS, SEMANTIC_ALIASES } from '@wireseal/shared';
import { getPublicApiBaseUrl, getPublicAppUrl } from '@/lib/utils';

export async function GET() {
  const apiBase = getPublicApiBaseUrl();
  const appUrl = getPublicAppUrl();

  const lines = [
    '# Wireseal — Verified Curated Free AI API Gateway',
    '',
    '> Dual-protocol (OpenAI `/v1/chat/completions` + Anthropic `/v1/messages`) Zero-KYC AI API gateway with continuous `T1 Audited` verification, Ed25519 cryptographic receipts, C2SP Merkle transparency logs, and strict Zero-Silent-Fallback.',
    '',
    '## Base Endpoints',
    `- Portal: ${appUrl}`,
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
    '- Optional Request Headers:',
    '  - `X-Wireseal-Allow-Fallback: true` (default is strict Zero-Silent-Fallback returning honest 429/503)',
    '  - `X-Wireseal-Persist-Receipt: true` (persist signed Ed25519 receipt for GET /v1/receipts/:id)',
    '  - `X-Provider-Key: <key>` (optional stateless RAM-only BYOK passthrough; never stored)',
    '- Canonical Response Headers:',
    '  - `X-Wireseal-Receipt-Id`, `X-Wireseal-Model-Requested`, `X-Wireseal-Model-Served`',
    '  - `X-Wireseal-Upstream-Provider`, `X-Wireseal-Upstream-Request-Id`',
    '  - `X-Wireseal-Proof-Tier` (`T1-Audited` | `T2-Proven` | `T3-Attested`)',
    '  - `X-Wireseal-Quota-Source` (`sandbox` | `byok` | `oauth-openrouter`)',
    '  - `X-Wireseal-Signature` (emitted in HTTP header only on `stream: false`)',
    '',
    '## Semantic Aliases',
    ...SEMANTIC_ALIASES.map(
      (a) => `- \`${a.id}\` -> \`${a.targetModelId}\` (${a.description})`,
    ),
    '',
    '## Curated Elite 8 Models (One-In / One-Out Policy)',
    ...ELITE_MODELS.map(
      (m) =>
        `- \`${m.id}\` (${m.name}) | category=${m.category} | context=${m.contextLength} | privacy=${m.privacyPolicy} | track=${m.probeTrack}`,
    ),
    '',
    '## Independent Verification CLI',
    '- Verify a receipt offline: `npx wireseal-verify receipt <receipt_id>`',
    '- Verify append-only Merkle log: `npx wireseal-verify log-verify`',
    '- Run blind probe from your own IP: `npx wireseal-verify probe openai/gpt-oss-120b`',
    '- Blind A/B diff against official BYOK key: `npx wireseal-verify diff openai/gpt-oss-120b --byok $OFFICIAL_KEY`',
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
