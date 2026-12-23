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
    '# Wireseal',
    '',
    `> Open-source OpenAI, Anthropic, MCP & multimodal 100% truly $0.00 recurring free AI API gateway across ${providerCount} zero-card providers (${totalModels} verified 2026 models: ${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} multimodal & decision) with 1-Click OAuth (OpenRouter, BazaarLink, OrcaRouter, Kilo Gateway), Ed25519 receipts, C2SP Merkle logs, and 0% BYOK markup.`,
    '',
    '## Core Portal & Documentation',
    `- [Wireseal Home](${appUrl}/): Public overview of the Wireseal L5 Harness, Never-Stop failover, and 100% truly $0.00 recurring zero-card free AI gateway.`,
    `- [Wireseal Model Catalog](${appUrl}/models): Browse, filter, compare, and inspect ${totalModels} live-verified $0.00 recurring AI models (${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} multimodal/decision) across ${providerCount} zero-card providers with trust scores and failover pools.`,
    `- [API Keys & Encrypted BYOK Vault](${appUrl}/keys): Create wsl_live_ keys via 1-Click OAuth (OpenRouter, Kilo Gateway OAuth 2.1 CIMD, BazaarLink PKCE, OrcaRouter PKCE), connect zero-signup remote cloud pools (AI Horde, BlockRun), manage up to ${MAX_CREDENTIALS_PER_USER} AES-256-GCM BYOK slots across ${providerCount} truly $0.00 recurring providers, and configure custom failover combos.`,
    `- [Connect Guide & SDK Setup](${appUrl}/connect): Drop-in configuration for OpenAI SDKs, Anthropic SDKs, Claude Code, Cursor, Cline, OpenWebUI, n8n, Streamable HTTP MCP, and the wireseal CLI.`,
    `- [Authenticity & Merkle Verifier](${appUrl}/verify): Verify Ed25519 cryptographic receipts and RFC 6962 C2SP Merkle tile proofs offline in-browser via WebCrypto and inspect silent-swap drift telemetry.`,
    `- [Live Model Registry & Status](${appUrl}/status): Real-time availability, 24-hour uptime sparklines, p50 TTFT, quantization state, Zero-Data-Retention status, and daily quota reset clocks.`,
    `- [Live Model Arena](${appUrl}/playground): Stream two or three verified free models side by side from your browser using your own wsl_live_ key with live TTFT, tok/s, and signed receipts.`,
    `- [Full AI & Developer Reference (llms-full.txt)](${appUrl}/llms-full.txt): Exhaustive catalog of every verified model slug, zero-card provider limit, semantic alias, API header, and CLI audit command.`,
    `- [OpenAPI 3.1 Specification](${appUrl}/openapi.json): Machine-readable OpenAPI 3.1 schema for all Wireseal gateway, multimodal, MCP, receipt, and transparency endpoints.`,
    `- [MCP Registry Server Manifest (server.json)](${appUrl}/server.json): Official Model Context Protocol registry metadata for Streamable HTTP (${apiBase}/mcp) and local stdio MCP bridge.`,
    `- [OAuth 2.1 Discovery Metadata](${appUrl}/.well-known/oauth-authorization-server): RFC 8414 OAuth 2.1 authorization server metadata for MCP clients (Claude, ChatGPT, Cursor, VS Code).`,
    `- [Kilo Gateway OAuth 2.1 CIMD](${appUrl}/oauth/kilo-client.json): Zero-registration OAuth 2.1 Client ID Metadata Document powering 1-Click Kilo Gateway connect with automatic rotating token refresh.`,
    `- [Security Architecture](${appUrl}/security): Technical overview of Ed25519 receipt signing, 15-minute C2SP tlog-tiles compaction, Anti-StealC tool-call firewall, and SSRF controls.`,
    `- [Privacy Policy](${appUrl}/privacy): Zero prompt logging, ciphertext-only credential storage, 7-day digest-only receipts, and fail-closed :zdr upstream routing guarantees.`,
    `- [Terms of Service](${appUrl}/terms): Zero-Operator-AI-Spend operating model, user-owned provider credentials, and upstream free-tier terms responsibility.`,
    '',
    '## API Endpoints',
    `- [OpenAI Chat Completions](${apiBase}/v1/chat/completions): POST streaming SSE or JSON chat completions supporting single models, \`wireseal/never-stop\`, \`:never-stop\` peer failover, semantic aliases, inline auto-switch chains, and custom combos.`,
    `- [Anthropic Messages API](${apiBase}/v1/messages): POST Anthropic-compatible messages endpoint for Claude Code and Anthropic SDKs with automatic model mapping and tool-call safety.`,
    `- [OpenAI Responses API](${apiBase}/v1/responses): POST OpenAI Responses-compatible structured input, tool calling, and SSE streaming with Ed25519 receipt headers.`,
    `- [Streamable HTTP MCP Server](${apiBase}/mcp): POST JSON-RPC 2.0 Model Context Protocol endpoint exposing live catalog lookup, receipt verification, and BYOK inference tools.`,
    `- [Calibrated Decisions API](${apiBase}/v1/decisions): POST System One calibrated decision endpoint across ${DECISION_MODELS.length} zero-card models (Google AI Studio, OpenRouter, Cloudflare Clef, NVIDIA NIM) with wireseal/decision auto-failover and Ed25519 receipts.`,
    `- [Multimodal Endpoints](${apiBase}/v1/images/generations): Unified POST endpoints for Decisions (/v1/decisions), Images (/v1/images/generations), TTS (/v1/audio/speech), STT (/v1/audio/transcriptions), Embeddings (/v1/embeddings), Rerank (/v1/rerank), OCR (/v1/ocr), 3D (/v1/3d/generations), and Video (/v1/videos/generations).`,
    `- [Model Directory](${apiBase}/v1/models): GET OpenAI-compatible model listing (?include_media=true, ?modality=decision, ?tab_group=decision) enriched with verification status, routes, and ZDR metadata.`,
    `- [Public Ed25519 JWKS](${apiBase}/.well-known/wireseal-jwks.json): GET RFC 7517 Ed25519 public verification keys for offline client and CLI receipt validation.`,
    `- [C2SP Merkle Checkpoint](${apiBase}/v1/transparency/checkpoint): GET signed RFC 6962 tlog-tiles checkpoint for split-view equivocation and inclusion proof checks.`,
    `- [Signed Receipt Lookup](${apiBase}/v1/receipts): GET /v1/receipts/{receipt_id} returning digest-only signed Ed25519 attestations with zero prompt text.`,
    '',
    '## Standout Capabilities',
    '- Never-Stop Mode (`wireseal/never-stop` & `:never-stop`): Drop in `model: "wireseal/never-stop"` for an 8-model cross-provider flagship cascade (with trivial-turn offloading off single-pool quotas), or append `:never-stop` / send `X-Wireseal-Never-Stop: true` on any model for deterministic 4-model distinct-provider `402`/`429` peer failover, attested via `X-Wireseal-Never-Stop-Active: true` and signed Ed25519 receipts.',
    `- Inline Auto-Switch Model Chains & Combos: Pass comma-separated models in the model field (e.g. \`google/gemini-helium,z-ai/glm-5.3:free,thinkingmachines/inkling-2-small\`) or save up to ${MAX_USER_ROUTING_PRESETS} reusable \`wireseal/combo/<slug>\` presets (up to ${MAX_COMBO_STEPS} steps) with instant HTTP 402/429 failover and proactive cooldown steering.`,
    '- Per-Response Ed25519 Receipts & C2SP Merkle Log: Every reply emits a signed attestation binding requested/served model, upstream provider, and SHA-256 digests, compacted every 15 minutes into an RFC 6962 tlog-tiles log verifiable offline via `npx wireseal-verify` (0 runtime deps, Apache-2.0).',
    '- Anti-StealC Tool-Call Firewall & Fail-Closed :zdr: Validates emitted agent tool calls against declared JSON schemas to block injected invocations, blocks SSRF egress, and enforces fail-closed Zero-Data-Retention routing (`HTTP 422`) via `:zdr` or `X-Wireseal-Zdr-Only: true` (blocking both `upstream-logs-no-train` and `upstream-trains` pools).',
    `- Multi-Key BYOK Vault Rotation & 1-Click OAuth: Connect OpenRouter, Kilo Gateway, BazaarLink, and OrcaRouter in 1 click (plus env-enabled Cloudflare & Kado OAuth), store up to ${MAX_CREDENTIALS_PER_USER} AES-256-GCM encrypted free-tier credentials across ${providerCount} zero-card providers with automatic rotation, 0% BYOK markup forever, and stateless \`X-Provider-Key\` passthrough.`,
    '',
    '## Supported Modalities & Models',
    `- Live Catalog Total: ${totalModels} verified free models (${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} multimodal & decision models, including ${DECISION_MODELS.length} calibrated Decision models) across ${providerCount} zero-card providers.`,
    `- LLM Categories: ${formatCategorySummary()}.`,
    `- Multimodal & Specialist Modalities: ${formatModalitySummary()}.`,
    `- Virtual Semantic Aliases (${SEMANTIC_ALIASES.length + MEDIA_SEMANTIC_ALIASES.length}): ${[...SEMANTIC_ALIASES, ...MEDIA_SEMANTIC_ALIASES].map((a) => `\`${a.id}\``).join(', ')}.`,
    `- Starter Failover Combos (${STARTER_COMBO_TEMPLATES.length}): ${STARTER_COMBO_TEMPLATES.map((c) => `\`wireseal/combo/${c.slug}\``).join(', ')}.`,
    `- Modifiers: Append \`:never-stop\` (deterministic 4-model distinct-provider peer failover on 402/429), \`:zdr\` (fail-closed zero data retention), \`:fast\` (lowest latency provider), or \`:fallback\` (explicit multi-model failover) to any model or alias.`,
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
    '- Licensing: Hybrid Open-Core — AGPL-3.0-only for gateway, verifier, db, and web portal; Apache-2.0 for `@wireseal/shared` SDK and zero-dependency `wireseal-verify` CLI.',
    '- Single-Model Integrity: Strict Zero-Silent-Fallback on bare pinned models (returns honest HTTP 429/503 instead of silently substituting a weaker model unless `:never-stop`, `:fallback`, `X-Wireseal-Never-Stop: true`, or a chain is explicitly requested).',
    '- Self-Hosting Footprint: Runs on Cloudflare Workers Free + Neon Postgres Free ($0/mo up to ~48K req/day).',
    '- CLI Quickstart: `npx --package=wireseal-verify wireseal init --client claude-code` (defaults to `--never-stop` / `wireseal/never-stop`), `npx wireseal-verify log-verify`, `npx wireseal-verify receipt <id>`.',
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
