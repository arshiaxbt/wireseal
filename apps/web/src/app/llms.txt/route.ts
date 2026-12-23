// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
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
import { getModelPageHref } from '@/lib/model-slugs';
import { readRuntimeEnvVar } from '@/lib/runtime-env';
import { getPublicApiBaseUrl, getPublicAppUrl } from '@/lib/utils';

export const dynamic = 'force-dynamic';

const PRODUCTION_APP_URL = 'https://wireseal.dev';
const PRODUCTION_API_URL = 'https://api.wireseal.dev';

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

  const flagshipLlms = ALL_MODELS.filter((m) => m.isFlagship).slice(0, 12);
  const flagshipDecisions = DECISION_MODELS.filter((m) => m.isFlagship).slice(0, 6);
  const flagshipMedia = MEDIA_MODELS.filter((m) => m.modality !== 'decision' && m.isFlagship).slice(0, 8);

  const lines = [
    '# Wireseal (v5.0.0)',
    '',
    `> Open-source OpenAI, Anthropic, MCP & multimodal 100% truly $0.00 recurring free AI API gateway across ${providerCount} zero-card providers (${totalModels} verified 2026 models: ${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} multimodal & decision) with 1-Click OAuth, Ed25519 receipts, C2SP Merkle logs, reversible secret redaction (:redact), prompt compaction (:compact), $0 edge caching (:cache), live web search (:online), Scoped Virtual Keys, 7d/30d Usage Analytics, zero-dependency TypeScript/Python SDKs, and 0% BYOK markup.`,
    '',
    '## Core Portal & Documentation',
    `- [Wireseal Home](${appUrl}/): Public overview of the Wireseal V5.0 L5 Harness, Never-Stop failover, and 100% truly $0.00 recurring zero-card free AI gateway.`,
    `- [Wireseal Model Catalog](${appUrl}/models): Browse, filter, compare, and inspect ${totalModels} live-verified $0.00 recurring AI models (${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} multimodal/decision) across ${providerCount} zero-card providers with trust scores, My Access tracking, and failover pools.`,
    `- [Scoped Virtual Keys, Usage Analytics & BYOK Vault](${appUrl}/keys): Mint Scoped Virtual Keys (expiry, 1..120 RPM caps, model presets/allowlists, per-key auto-:redact/:compact/:cache), explore the 7d/30d Usage Analytics Dashboard, connect 1-Click OAuth & up to ${MAX_CREDENTIALS_PER_USER} AES-256-GCM BYOK slots across ${providerCount} truly $0.00 recurring providers, and configure custom failover combos.`,
    `- [Connect Guide & Official SDK Setup](${appUrl}/connect): Drop-in configuration for Official TypeScript SDK (@wireseal/sdk), Vercel AI SDK (@wireseal/sdk/ai-sdk), Official Python SDK (wireseal), OpenAI/Anthropic SDKs, Claude Code, Cursor, Cline, OpenWebUI, n8n, Streamable HTTP MCP, and the wireseal CLI.`,
    `- [Authenticity & Merkle Verifier](${appUrl}/verify): Verify Ed25519 cryptographic receipts and RFC 6962 C2SP Merkle tile proofs offline in-browser via WebCrypto and inspect silent-swap drift telemetry.`,
    `- [Live Model Registry & Status](${appUrl}/status): Real-time availability, 24-hour uptime sparklines, p50 TTFT, quantization state, Zero-Data-Retention status, and daily quota reset clocks.`,
    `- [Live Model Arena](${appUrl}/playground): Stream two or three verified free models side by side from your browser using your own wsl_live_ key with live TTFT, tok/s, and signed receipts.`,
    `- [Full AI & Developer Reference (llms-full.txt)](${appUrl}/llms-full.txt): Exhaustive V5.0 catalog of every verified model slug, zero-card provider limit, composable modifier, provider routing header, SDK API, and CLI audit command.`,
    `- [OpenAPI 3.1 Specification](${appUrl}/openapi.json): Machine-readable OpenAPI 3.1 (v5.0.0) schema for all Wireseal gateway, multimodal, MCP, Scoped Keys, Telemetry, receipt, and transparency endpoints.`,
    `- [MCP Registry Server Manifest (server.json)](${appUrl}/server.json): Official Model Context Protocol registry metadata (v5.0.0) for Streamable HTTP (${apiBase}/mcp) and local stdio MCP bridge.`,
    `- [OAuth 2.1 Discovery Metadata](${appUrl}/.well-known/oauth-authorization-server): RFC 8414 OAuth 2.1 authorization server metadata for MCP clients (Claude, ChatGPT, Cursor, VS Code).`,
    `- [Kilo Gateway OAuth 2.1 CIMD](${appUrl}/oauth/kilo-client.json): Zero-registration OAuth 2.1 Client ID Metadata Document powering 1-Click Kilo Gateway connect with automatic rotating token refresh.`,
    `- [Security Architecture](${appUrl}/security): Technical overview of Ed25519 receipt signing, 15-minute C2SP tlog-tiles compaction, :redact RAM-only secret shield, Anti-StealC tool-call firewall, and SSRF controls.`,
    `- [Privacy Policy](${appUrl}/privacy): Zero prompt logging, ciphertext-only credential storage, 7-day digest-only receipts, and fail-closed :zdr upstream routing guarantees.`,
    `- [Terms of Service](${appUrl}/terms): Zero-Operator-AI-Spend operating model, user-owned provider credentials, and upstream free-tier terms responsibility.`,
    '',
    '## API Endpoints',
    `- [OpenAI Chat Completions](${apiBase}/v1/chat/completions): POST streaming SSE or JSON chat completions supporting single models, \`wireseal/never-stop\`, composable modifiers (\`:zdr\`, \`:fast\`, \`:fallback\`, \`:never-stop\`, \`:redact\`, \`:compact\`, \`:online\`, \`:cache\`), granular \`provider: { order, ignore, only, sort, allow_fallbacks }\`, strict \`json_schema\` auto-repair, inline chains, and custom combos.`,
    `- [Anthropic Messages API](${apiBase}/v1/messages): POST Anthropic-compatible messages endpoint for Claude Code and Anthropic SDKs with automatic model mapping, prompt caching passthrough, and tool-call safety.`,
    `- [OpenAI Responses API](${apiBase}/v1/responses): POST OpenAI Responses-compatible structured input, tool calling, and SSE streaming with Ed25519 receipt headers.`,
    `- [Streamable HTTP MCP Server](${apiBase}/mcp): POST JSON-RPC 2.0 Model Context Protocol endpoint exposing live catalog lookup, receipt verification, and BYOK inference tools.`,
    `- [Calibrated Decisions API](${apiBase}/v1/decisions): POST System One calibrated decision endpoint across ${DECISION_MODELS.length} zero-card models with \`wireseal/decision\` auto-failover, optional \`:cache\`, and Ed25519 receipts.`,
    `- [Multimodal Endpoints](${apiBase}/v1/images/generations): Unified POST endpoints for Decisions (/v1/decisions), Images (/v1/images/generations), TTS (/v1/audio/speech), STT (/v1/audio/transcriptions), Embeddings (/v1/embeddings), Rerank (/v1/rerank), OCR (/v1/ocr), 3D (/v1/3d/generations), and Video (/v1/videos/generations).`,
    `- [Scoped Keys & Multi-Day Telemetry](${appUrl}/api/keys): Authenticated portal APIs for Scoped Virtual Key CRUD (/api/keys) and 7d/30d Usage Analytics (/api/keys/telemetry?days=7|30).`,
    `- [Model Directory](${apiBase}/v1/models): GET OpenAI-compatible model listing (?include_media=true, ?modality=decision, ?tab_group=decision) enriched with verification status, routes, and ZDR metadata.`,
    `- [Public Ed25519 JWKS](${apiBase}/.well-known/wireseal-jwks.json): GET RFC 7517 Ed25519 public verification keys for offline client and CLI receipt validation.`,
    `- [C2SP Merkle Checkpoint](${apiBase}/v1/transparency/checkpoint): GET signed RFC 6962 tlog-tiles checkpoint for split-view equivocation and inclusion proof checks.`,
    `- [Signed Receipt Lookup](${apiBase}/v1/receipts): GET /v1/receipts/{receipt_id} returning digest-only signed Ed25519 attestations with zero prompt text.`,
    '',
    '## V5.0 Standout Capabilities',
    '- Reversible Secret & PII Redaction Shield (`:redact` / `X-Wireseal-Redact: true`): Zero-storage RAM-only scrubber detecting API keys, JWTs, PEM private keys, DB URLs, emails, and bearer tokens before upstream egress (`__WSL_SECRET_n__`), unmasking seamlessly across JSON and SSE streams (or preserving masks via `X-Wireseal-Redact-Mode: one-way`) and reporting `X-Wireseal-Redacted-Count`.',
    '- Smart Prompt Context Compactor (`:compact` / `X-Wireseal-Compact: true`): Lossless-semantics compactor collapsing repeated stack-trace frames, excessive blank lines, giant inline dumps, and oversized stale tool outputs while preserving system prompts, code indentation, and recent turns (`X-Wireseal-Compacted-Chars`, `X-Wireseal-Compacted-Ratio`).',
    '- Zero-Cost Edge Exact-Match Cache (`:cache` / `X-Wireseal-Cache: true|auto`): Serves repeated deterministic completions, embeddings, rerank, OCR, and decisions from Cloudflare Edge Cache at `$0` upstream quota (`X-Wireseal-Cache: HIT|MISS|BYPASS`) while strictly bypassing `:zdr`, `:online`, streaming, and redacted prompts — and still signing valid Ed25519 receipts.',
    '- Live Web Search Grounding (`:online` / `X-Wireseal-Online: true`): Zero-key web search grounding across all 46 LLMs (plus native `x-kado-web-search` on Kado) with dated citations (`X-Wireseal-Web-Search: active`, `X-Wireseal-Web-Sources`), failing closed with `422 zdr_online_conflict` when `:zdr` is active.',
    '- Session-Sticky Provider Affinity, Prompt Caching & Strict `json_schema` Auto-Repair: Pins multi-turn coding sessions (`X-Wireseal-Session-Id`) to a healthy provider for 10m to maximize upstream prompt cache hits (`X-Wireseal-Cache-Read-Tokens`), and routes strict `json_schema` requests to native providers with automatic schema validation and 1-pass repair (`X-Wireseal-Structured-Output: native|validated|repaired`).',
    '- Granular `provider` Routing, Scoped Virtual Keys & 7d/30d Usage Dashboard: Pass `provider: { order, ignore, only, sort, allow_fallbacks }` (or `X-Wireseal-Provider-*` / `X-Wireseal-Sort`), mint Scoped Virtual Keys with expiry (`1..365d`), custom RPM (`1..120`), model presets/allowlists, and per-key auto-modifiers, and inspect 7d/30d charts, per-key/per-model stats, and zero-PII activity logs in `/keys`.',
    '- Never-Stop Mode (`wireseal/never-stop` & `:never-stop`), Inline Chains & Saved Combos: Automatic cross-provider `402`/`429` peer failover, inline comma-separated chains, and up to ' +
      `${MAX_USER_ROUTING_PRESETS} reusable \`wireseal/combo/<slug>\` presets (${MAX_COMBO_STEPS} steps each).`,
    '- Official Zero-Dependency Apache-2.0 SDKs: TypeScript/JS SDK (`npm i @wireseal/sdk`) with Vercel AI SDK helper (`@wireseal/sdk/ai-sdk`) and Python 3.10+ SDK (`pip install wireseal`, including optional `create_openai_client()`).',
    '- Per-Response Ed25519 Receipts, C2SP Merkle Log & Anti-StealC Firewall: Cryptographic attestation on every reply compacted every 15m into RFC 6962 `tlog-tiles`, offline verification via `npx wireseal-verify`, Anti-StealC tool schema validation, and fail-closed `:zdr`.',
    '',
    '## Supported Modalities & Models',
    `- Live Catalog Total: ${totalModels} verified free models (${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} multimodal & decision models, including ${DECISION_MODELS.length} calibrated Decision models) across ${providerCount} zero-card providers.`,
    `- LLM Categories: ${formatCategorySummary()}.`,
    `- Multimodal & Specialist Modalities: ${formatModalitySummary()}.`,
    `- Virtual Semantic Aliases (${SEMANTIC_ALIASES.length + MEDIA_SEMANTIC_ALIASES.length}): ${[...SEMANTIC_ALIASES, ...MEDIA_SEMANTIC_ALIASES].map((a) => `\`${a.id}\``).join(', ')}.`,
    `- Starter Failover Combos (${STARTER_COMBO_TEMPLATES.length}): ${STARTER_COMBO_TEMPLATES.map((c) => `\`wireseal/combo/${c.slug}\``).join(', ')}.`,
    `- Composable Modifiers (all 8, any order): \`:zdr\`, \`:fast\`, \`:fallback\`, \`:never-stop\`, \`:redact\`, \`:compact\`, \`:online\`, \`:cache\`.`,
    `- [Complete Model & Provider Directory](${appUrl}/llms-full.txt): Full per-model slugs, context windows, speeds, endpoints, and free-tier quotas.`,
    '',
    '## Flagship Verified Model Pages (Canonical URLs)',
    '### Flagship LLMs',
    ...flagshipLlms.map(
      (m) =>
        `- [${m.name} (\`${m.id}\`)](${appUrl}${getModelPageHref(m.id)}): ${m.bestFor} · ${Math.round(m.contextLength / 1000)}K ctx · ~${m.typicalTokPerSec} tok/s · ${m.privacyPolicy.toUpperCase()}.`,
    ),
    '',
    '### Flagship Calibrated Decision Models (/v1/decisions)',
    ...flagshipDecisions.map(
      (m) =>
        `- [${m.name} (\`${m.id}\`)](${appUrl}${getModelPageHref(m.id)}): ${m.specLabel} · ${m.speedLabel} · score ${m.powerScore}/100 · ${m.privacyPolicy.toUpperCase()}.`,
    ),
    '',
    '### Flagship Multimodal Models (Image, Audio, 3D, Video, RAG & OCR)',
    ...flagshipMedia.map(
      (m) =>
        `- [${m.name} (\`${m.id}\`)](${appUrl}${getModelPageHref(m.id)}): ${m.modality} via POST ${m.endpoint} · ${m.specLabel} · ${m.speedLabel}.`,
    ),
    '',
    '## Key Facts',
    '- Pricing & Economics: 100% truly $0.00 recurring free tiers only (zero finite starter-credit traps, zero credit card), $0 platform fee, 0% BYOK markup forever, and 100% Zero-Operator-AI-Spend (every request runs on your own free-tier OAuth PKCE or BYOK keys).',
    '- Licensing: Hybrid Open-Core — AGPL-3.0-only for gateway, verifier, db, and web portal; Apache-2.0 for `@wireseal/shared`, `@wireseal/sdk`, Python `wireseal`, and zero-dependency `wireseal-verify` CLI.',
    '- Single-Model Integrity: Strict Zero-Silent-Fallback on bare pinned models (returns honest HTTP 429/503 instead of silently substituting a weaker model unless `:never-stop`, `:fallback`, `X-Wireseal-Never-Stop: true`, or a chain is explicitly requested).',
    '- Self-Hosting Footprint: Runs on Cloudflare Workers Free + Neon Postgres Free ($0/mo up to ~48K req/day).',
    '- SDK & CLI Quickstart: `npm i @wireseal/sdk`, `pip install wireseal`, `npx --package=wireseal-verify wireseal init --client claude-code`, `npx wireseal-verify log-verify`.',
    '',
    '## Links',
    `- Website: ${appUrl}`,
    `- Model Catalog: ${appUrl}/models`,
    `- API Base URL: ${apiBase}/v1`,
    `- Extended AI Reference: ${appUrl}/llms-full.txt`,
    `- OpenAPI 3.1 Spec: ${appUrl}/openapi.json`,
    `- MCP Registry Manifest: ${appUrl}/server.json`,
    `- OAuth 2.1 Discovery: ${appUrl}/.well-known/oauth-authorization-server`,
    '- GitHub: https://github.com/arshiaxbt/wireseal',
    '- X (Twitter): https://x.com/Wireseal',
    `- Security Disclosure: ${appUrl}/security`,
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
