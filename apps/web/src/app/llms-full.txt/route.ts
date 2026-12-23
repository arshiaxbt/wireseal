// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  DECISION_MODELS,
  ELITE_MODELS,
  MAX_COMBO_STEPS,
  MAX_CREDENTIALS_PER_USER,
  MAX_USER_ROUTING_PRESETS,
  MEDIA_MODELS,
  MEDIA_SEMANTIC_ALIASES,
  OPTIONAL_BYOK_MODELS,
  PROVIDER_LIST,
  SEMANTIC_ALIASES,
  STARTER_COMBO_TEMPLATES,
} from '@wireseal/shared';
import { getModelPageHref } from '@/lib/model-slugs';
import { readRuntimeEnvVar } from '@/lib/runtime-env';
import { getPublicApiBaseUrl, getPublicAppUrl } from '@/lib/utils';

export const dynamic = 'force-dynamic';

const PRODUCTION_APP_URL = 'https://wireseal.dev';
const PRODUCTION_API_URL = 'https://api.wireseal.dev';

function formatModalityCounts(appUrl: string): string[] {
  const grouped = new Map<string, typeof MEDIA_MODELS[number][]>();
  for (const model of MEDIA_MODELS) {
    const existing = grouped.get(model.modality);
    if (existing) {
      existing.push(model);
    } else {
      grouped.set(model.modality, [model]);
    }
  }
  const lines: string[] = [];
  for (const [modality, models] of grouped.entries()) {
    lines.push(`### Modality: ${modality} (${models.length})`);
    for (const m of models) {
      lines.push(
        `- [${m.name}](${appUrl}${getModelPageHref(m.id)}) \`${m.id}\` | endpoint=POST ${m.endpoint} | score=${m.powerScore}/100 | providers=${m.routes.map((r) => r.provider).join(',')} | privacy=${m.privacyPolicy} | released=${m.releasedAt}`,
      );
    }
    lines.push('');
  }
  return lines;
}

export async function GET() {
  const [runtimeAppUrl, runtimeApiBase] = await Promise.all([
    readRuntimeEnvVar('NEXT_PUBLIC_APP_URL'),
    readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL'),
  ]);

  const rawAppUrl = (runtimeAppUrl || getPublicAppUrl()).replace(/\/+$/, '');
  const rawApiBase = (runtimeApiBase || getPublicApiBaseUrl()).replace(/\/+$/, '');
  const appUrl = rawAppUrl.includes('.workers.dev') ? PRODUCTION_APP_URL : rawAppUrl;
  const apiBase = rawApiBase.includes('.workers.dev') ? PRODUCTION_API_URL : rawApiBase;

  const totalModels = ALL_MODELS.length + MEDIA_MODELS.length;
  const providerCount = PROVIDER_LIST.length;

  const lines = [
    '# Wireseal',
    '',
    `> Open-source OpenAI, Anthropic, MCP & multimodal 100% truly $0.00 recurring free AI API gateway across ${providerCount} zero-card providers (${totalModels} verified 2026 models: ${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} multimodal & decision) with 1-Click OAuth (OpenRouter, BazaarLink, OrcaRouter, Kilo Gateway), Ed25519 receipts, C2SP Merkle logs, and 0% BYOK markup.`,
    '',
    '## Core Portal & Documentation',
    `- [Wireseal Home](${appUrl}/): Public overview of the Wireseal L5 Harness, Never-Stop cross-provider failover, and 100% truly $0.00 recurring zero-card free AI gateway.`,
    `- [Wireseal Model Catalog](${appUrl}/models): Interactive ledger of all ${totalModels} live-verified $0.00 recurring AI models (${ALL_MODELS.length} LLMs and ${MEDIA_MODELS.length} multimodal & decision models, including ${DECISION_MODELS.length} calibrated Decision models) across ${providerCount} zero-card providers, with inline side-by-side comparison, ZDR filtering, multi-column sorting, and live Trust Score verification.`,
    `- [API Keys, Custom Combos & BYOK Vault](${appUrl}/keys): Issue wsl_live_ keys in 1 click via OpenRouter, Kilo Gateway (OAuth 2.1 CIMD auto-refresh), BazaarLink PKCE, or OrcaRouter PKCE, enable zero-signup remote cloud pools (AI Horde, BlockRun), connect up to ${MAX_CREDENTIALS_PER_USER} AES-256-GCM encrypted free-tier BYOK keys across ${providerCount} truly $0.00 recurring providers with automatic multi-key rotation, configure up to ${MAX_USER_ROUTING_PRESETS} reusable failover combos (${MAX_COMBO_STEPS} steps each), and monitor pool reset schedules.`,
    `- [Connect Guide & Client Integrations](${appUrl}/connect): Ready-to-paste setup snippets for OpenAI Python/TypeScript SDKs, Anthropic SDKs, Claude Code, Cursor, Cline, Kilo Code, OpenWebUI, n8n, Streamable HTTP MCP, cURL, and the wireseal init CLI.`,
    `- [Authenticity Center & Browser Verifier](${appUrl}/verify): Client-side WebCrypto Ed25519 signature verifier and RFC 6962 C2SP Merkle inclusion proof checker, live silent-swap and tool-hijack drift radar, failover simulator, and public JWKS inspector.`,
    `- [Live Free LLM Registry & Status](${appUrl}/status): Continuous availability telemetry, 24-hour uptime sparklines, p50 time-to-first-token (TTFT), active quantization audit status, provider ZDR posture, and per-provider free-tier limits.`,
    `- [Live Model Arena](${appUrl}/playground): Direct browser-to-gateway SSE playground streaming 2 or 3 verified free models in parallel on your own wsl_live_ key with live TTFT, tok/s, blind A/B comparison, and per-response Ed25519 receipts.`,
    `- [Concise AI Summary (llms.txt)](${appUrl}/llms.txt): Compact high-level overview of Wireseal designed for rapid single-pass ingestion by AI assistants and search crawlers.`,
    `- [OpenAPI 3.1 Specification](${appUrl}/openapi.json): Complete OpenAPI 3.1 JSON schema covering chat completions, Anthropic messages, OpenAI responses, MCP, Calibrated Decisions (/v1/decisions), all 8 media/RAG routes, receipts, status, incidents, and C2SP checkpoints.`,
    `- [MCP Registry Server Manifest (server.json)](${appUrl}/server.json): Official MCP registry descriptor for Streamable HTTP (${apiBase}/mcp) and the zero-dependency wireseal-verify stdio bridge.`,
    `- [OAuth 2.1 Discovery Metadata](${appUrl}/.well-known/oauth-authorization-server): RFC 8414 OAuth 2.1 Authorization Server metadata supporting PKCE & Dynamic Client Registration for MCP clients.`,
    `- [Kilo Gateway OAuth 2.1 CIMD](${appUrl}/oauth/kilo-client.json): Zero-registration OAuth 2.1 Client ID Metadata Document for 1-Click Kilo Gateway authentication with automatic rotating token refresh.`,
    `- [Security Architecture](${appUrl}/security): Deep dive into canonical Ed25519 receipt signing, 15-minute C2SP tlog-tiles Merkle compaction, Anti-StealC tool-call schema validation, AES-256-GCM credential encryption, and SSRF egress filtering.`,
    `- [Privacy Policy](${appUrl}/privacy): Zero prompt or completion logging, RAM-only credential decryption, 7-day digest-only receipt expiry, stateless X-Provider-Key bypass, and fail-closed :zdr routing semantics.`,
    `- [Terms of Service](${appUrl}/terms): Zero-Operator-AI-Spend operating boundaries, user-owned provider credentials, and upstream provider fair-use compliance.`,
    '',
    '## API Endpoints',
    `- OpenAI-Compatible Base URL: ${apiBase}/v1`,
    `- Chat Completions (OpenAI): POST ${apiBase}/v1/chat/completions (Bearer wsl_live_...; streaming SSE & JSON; supports \`wireseal/never-stop\`, inline comma-separated auto-switch chains, semantic aliases, :never-stop/:zdr/:fast/:fallback modifiers, \`X-Wireseal-Never-Stop: true\`, and wireseal/combo/<slug>)`,
    `- OpenAI Responses API: POST ${apiBase}/v1/responses (Bearer wsl_live_...; structured input, tools, SSE streaming)`,
    `- Anthropic Messages API (Claude Code): POST ${apiBase}/v1/messages (x-api-key: wsl_live_... + anthropic-version: 2023-06-01; automatic claude-* alias mapping and tool-call firewall)`,
    `- Anthropic Token Counter: POST ${apiBase}/v1/messages/count_tokens`,
    `- Streamable HTTP MCP Server: POST ${apiBase}/mcp (JSON-RPC 2.0 MCP tools for catalog inspection, live status, receipt verification, and BYOK inference)`,
    `- Calibrated Decisions API (System One): POST ${apiBase}/v1/decisions (Bearer wsl_live_...; ${DECISION_MODELS.length} zero-card Decision models across Google AI Studio, OpenRouter, Cloudflare Clef & NVIDIA NIM; automatic state/input and noul criteria translation, ZDR enforcement, and wireseal/decision alias)`,
    `- Image Generation & Editing: POST ${apiBase}/v1/images/generations`,
    `- Text-to-Speech & Voice Cloning: POST ${apiBase}/v1/audio/speech`,
    `- Speech-to-Text Transcription: POST ${apiBase}/v1/audio/transcriptions`,
    `- Text & Multimodal Embeddings: POST ${apiBase}/v1/embeddings`,
    `- Cross-Encoder RAG Reranking: POST ${apiBase}/v1/rerank`,
    `- Structured Document & Layout OCR: POST ${apiBase}/v1/ocr`,
    `- Text/Image-to-3D .glb Mesh Generation: POST ${apiBase}/v1/3d/generations`,
    `- World & Physics Video Generation: POST ${apiBase}/v1/videos/generations`,
    `- Model Directory: GET ${apiBase}/v1/models (?include_media=true, ?modality=decision, ?tab_group=decision)`,
    `- Signed Receipt Lookup: GET ${apiBase}/v1/receipts/{receipt_id}`,
    `- Public Ed25519 JWKS: GET ${apiBase}/.well-known/wireseal-jwks.json`,
    `- C2SP Merkle Transparency Checkpoint: GET ${apiBase}/v1/transparency/checkpoint`,
    `- Live Status JSON (Portal): GET ${appUrl}/api/status`,
    `- Drift & Tool-Hijack Incidents (JSON / RSS): GET ${appUrl}/api/incidents (?format=rss)`,
    '',
    '## Standout Capabilities',
    '- Never-Stop Mode (`wireseal/never-stop`, `:never-stop`, `X-Wireseal-Never-Stop`): Use `model: "wireseal/never-stop"` for an 8-model cross-provider flagship cascade (with trivial-turn offloading to preserve single-pool starter quotas), or append `:never-stop` / send `X-Wireseal-Never-Stop: true` on any canonical model to expand automatically into a deterministic 4-model distinct-provider peer chain on HTTP 402/429 (combinable with fail-closed `:zdr`). Active failover is attested via `X-Wireseal-Never-Stop-Active: true` and the signed `neverStopActive: true` field inside the Ed25519 receipt.',
    `- Inline Auto-Switch Model Chains: Specify an ordered fallback sequence directly inside the \`model\` field (for example \`google/gemini-helium,z-ai/glm-5.3:free,thinkingmachines/inkling-2-small\`). When an upstream returns HTTP 402 (quota/credits) or HTTP 429 (rate limit), Wireseal cools down that route and switches transparently to the next healthy model in the chain.`,
    `- Saved Failover Combos: Persist up to ${MAX_USER_ROUTING_PRESETS} reusable routing chains (\`wireseal/combo/<slug>\`, up to ${MAX_COMBO_STEPS} steps each) via \`/keys\` or \`/api/combos\` with immediate Edge KV invalidation.`,
    '- Per-Response Ed25519 Cryptographic Receipts: Every completion binds `modelRequested`, `modelServed`, `upstreamProvider`, `upstreamRequestId`, token counts, latency, and SHA-256 request/response digests under a canonical Ed25519 signature (`X-Wireseal-Signature` on non-streaming responses; signed trailer / receipt lookup on streams) with zero plaintext prompt storage.',
    '- Append-Only RFC 6962 C2SP Merkle Log: Persisted receipt digests compact every 15 minutes into C2SP `tlog-tiles` Merkle trees with signed checkpoints, enabling offline inclusion proofs and split-view equivocation detection.',
    '- Anti-StealC Tool-Call Schema Firewall: Inspects agent tool calls in real time against caller-declared JSON schemas to block undeclared or prompt-injected tool executions before they reach developer machines, paired with strict SSRF egress validation.',
    '- Fail-Closed Zero-Data-Retention (:zdr): Append `:zdr` to any model or alias, set `X-Wireseal-Zdr-Only: true`, or toggle ZDR-Only per API key to fail closed with HTTP 422 before contacting any `upstream-logs-no-train` or `upstream-trains` route.',
    `- Multi-Key BYOK Vault Rotation & 0% Markup: Store up to ${MAX_CREDENTIALS_PER_USER} AES-256-GCM encrypted credentials across ${providerCount} zero-card providers with round-robin cooldown rotation, 0% BYOK markup forever, or skip storage completely via the RAM-only \`X-Provider-Key\` header.`,
    '- Strict Zero-Silent-Fallback on Single Models: Requesting a bare pinned model without `:never-stop`, `:fallback`, `X-Wireseal-Never-Stop: true`, or a chain returns honest HTTP 429/503 errors rather than secretly routing to a cheaper or quantized substitute.',
    '',
    '## Authentication & Wireseal Headers',
    '- OpenAI-compatible authentication: `Authorization: Bearer wsl_live_...`',
    '- Anthropic-compatible authentication: `x-api-key: wsl_live_...` and `anthropic-version: 2023-06-01`',
    '- Optional Request Headers:',
    '  - `X-Wireseal-Never-Stop: true` — opt in to Never-Stop 4-model distinct-provider peer failover on HTTP 402/429 (also triggered by `:never-stop` or `wireseal/never-stop`)',
    '  - `X-Wireseal-Allow-Fallback: true` — opt in to cross-model failover on single-model requests',
    '  - `X-Wireseal-Zdr-Only: true` — fail closed (HTTP 422) if no Zero-Data-Retention route is available',
    '  - `X-Wireseal-Persist-Receipt: true` — persist digest-only Ed25519 receipt for GET `/v1/receipts/{id}` (7-day TTL)',
    '  - `X-Provider-Key: <upstream-key>` — stateless RAM-only BYOK passthrough (never stored)',
    '- Canonical Response Headers:',
    '  - `X-Wireseal-Receipt-Id`, `X-Wireseal-Model-Requested`, `X-Wireseal-Model-Served`',
    '  - `X-Wireseal-Upstream-Provider`, `X-Wireseal-Upstream-Request-Id`, `X-Wireseal-Proof-Tier` (`T1-Audited` | `T2-Proven` | `T3-Attested`)',
    '  - `X-Wireseal-Quota-Source` (`oauth-openrouter` | `oauth-bazaarlink` | `oauth-orcarouter` | `oauth-kilo` | `oauth-cloudflare` | `oauth-kado` | `zero-signup-cloud` | `byok`), `X-Wireseal-Signature` (non-streaming responses)',
    '  - `X-Wireseal-Failover-Count`, `X-Wireseal-Attempted-Providers`, `X-Wireseal-Failover-Reason`, `X-Wireseal-Never-Stop-Active`',
    '  - `X-Wireseal-Zdr-Enforced`, `X-Wireseal-Tool-Safety`, `X-Wireseal-Silent-Swap`, `X-Wireseal-Mapped-From`',
    '  - `X-Wireseal-Route-Tier` (`trivial` | `standard` | `frontier`), `X-Wireseal-Route-Reason`, `X-Wireseal-Queued-Ms`',
    '',
    `## Approved Zero-Card Providers (${providerCount})`,
    ...PROVIDER_LIST.map(
      (p) =>
        `- \`${p.id}\` (${p.name}) | accessMode=${p.accessMode} | privacy=${p.privacyPolicy} | freeLimits=${p.freeLimits}`,
    ),
    '',
    '## Semantic Aliases & Starter Combos',
    ...SEMANTIC_ALIASES.map(
      (a) => `- \`${a.id}\` -> \`${a.targetModelId}\` — ${a.description}`,
    ),
    ...MEDIA_SEMANTIC_ALIASES.map(
      (a) => `- \`${a.id}\` -> \`${a.targetModelId}\` (POST ${a.endpoint})`,
    ),
    ...STARTER_COMBO_TEMPLATES.map(
      (c) =>
        `- \`wireseal/combo/${c.slug}\` (${c.name}) — ${c.description} | steps=${c.steps.map((s) => s.modelId).join(' -> ')}`,
    ),
    '',
    `## Supported Modalities & Models (${totalModels} Total: ${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} Multimodal & Decision, incl. ${DECISION_MODELS.length} Decision)`,
    '',
    `### Tier 1 — 1-Click OpenRouter Free OAuth PKCE (${ELITE_MODELS.length})`,
    ...ELITE_MODELS.map(
      (m) =>
        `- [${m.name}](${appUrl}${getModelPageHref(m.id)}) \`${m.id}\` | category=${m.category} | bestFor=${m.bestFor} | context=${m.contextLength} | speed=${m.typicalTokPerSec}tok/s | routes=${m.routes.map((r) => r.provider).join(',')} | privacy=${m.privacyPolicy} | track=${m.probeTrack}`,
    ),
    '',
    `### Tier 2 — Zero-Card Free Recurring BYOK LLMs (${OPTIONAL_BYOK_MODELS.length})`,
    ...OPTIONAL_BYOK_MODELS.map(
      (m) =>
        `- [${m.name}](${appUrl}${getModelPageHref(m.id)}) \`${m.id}\` | category=${m.category} | bestFor=${m.bestFor} | context=${m.contextLength} | speed=${m.typicalTokPerSec}tok/s | routes=${m.routes.map((r) => r.provider).join(',')} | privacy=${m.privacyPolicy} | track=${m.probeTrack}`,
    ),
    '',
    ...formatModalityCounts(appUrl),
    '## CLI & Local MCP Commands (Zero Runtime Dependencies, Apache-2.0)',
    '- Auto-configure Claude Code, Cursor, Cline, OpenCode, or `.env` (Never-Stop `wireseal/never-stop` ON by default; pass `--no-never-stop` for strict pinning): `npx --package=wireseal-verify wireseal init --client claude-code`',
    '- Start local stdio MCP bridge for coding agents: `npx --package=wireseal-verify wireseal mcp`',
    `- Verify the C2SP Merkle transparency log & detect equivocation: \`npx wireseal-verify log-verify --api ${apiBase}\``,
    `- Verify a signed Ed25519 receipt offline against published JWKS: \`npx wireseal-verify receipt <receipt_id> --api ${apiBase}\``,
    `- Run a blind authenticity probe from your own IP: \`npx wireseal-verify probe prime-intellect/intellect-4:free --api ${apiBase}\``,
    `- Run a blind A/B differential audit against a local official key (--byok stays local): \`npx wireseal-verify diff qwen/qwen3.8-27b --provider groq --byok "$GROQ_API_KEY" --api ${apiBase}\``,
    '',
    '## Key Facts',
    `- Catalog Size: ${totalModels} verified free models (${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} multimodal & decision models, including ${DECISION_MODELS.length} calibrated Decision models) across ${providerCount} zero-card providers.`,
    '- Cost & Business Model: 100% truly $0.00 recurring free tiers only (zero finite starter-credit traps, zero credit card), $0 to use, 0% BYOK markup forever, 100% Zero-Operator-AI-Spend — Wireseal does not sell tokens or pool operator-funded keys.',
    '- Open-Source Licensing: Hybrid Open-Core — AGPL-3.0-only for `apps/gateway`, `apps/verifier`, `apps/web`, and `packages/db`; Apache-2.0 for `@wireseal/shared` and standalone `wireseal-verify` CLI.',
    '- Edge Runtime: Cloudflare Workers (Hono gateway, Durable Object quota coordinator, D1 receipts, KV ciphertext cache, Next.js 16 OpenNext portal) + Neon Postgres Free ($0/mo up to ~48K req/day).',
    '- Internationalization: Portal localized in English (EN), Persian/Farsi (FA), Chinese (ZH), and Spanish (ES).',
    '',
    '## Links',
    `- Portal: ${appUrl}`,
    `- Model Catalog: ${appUrl}/models`,
    `- Gateway API: ${apiBase}/v1`,
    `- Concise AI Guide: ${appUrl}/llms.txt`,
    `- OpenAPI 3.1 Schema: ${appUrl}/openapi.json`,
    `- MCP Registry Manifest: ${appUrl}/server.json`,
    `- OAuth 2.1 Discovery: ${appUrl}/.well-known/oauth-authorization-server`,
    '- GitHub Repository: https://github.com/arshiaxbt/wireseal',
    '- X (Twitter): https://x.com/Wireseal',
    `- Security Policy: ${appUrl}/security`,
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
