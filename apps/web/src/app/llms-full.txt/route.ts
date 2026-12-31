// SPDX-License-Identifier: AGPL-3.0-only
import { RECEIPT_STORAGE_GUIDE } from '@/lib/receipt-copy';
import { MCP_APPS_MARKDOWN } from '@/lib/mcp-server-card';
import { ACCOUNT_HELP, EXHAUSTION_HELP, GATEWAY_VERSION, ROUTING_HELP } from '@wireseal/shared/discovery';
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
import { formatModelPrivacyTag } from '@/lib/model-availability';
import { getModelPageHref } from '@/lib/model-slugs';
import { resolvePublicPortalUrls } from '@/lib/ard-catalog';
import { WIRESEAL_LINKEDIN_URL, WIRESEAL_X_URL } from '@/lib/social-links';
import { ALL_COMPARE_PAGES } from '../compare/compare-catalog';
import { ALL_GUIDE_PAGES } from '../guides/guides-catalog';
import { MULTIMODAL_HUB_LIST } from '../free/modality-hub';
import { MODEL_FAMILY_HUBS } from '../free/family-catalog';

export const dynamic = 'force-dynamic';

function formatModalityCounts(appUrl: string): string[] {
  const grouped = new Map<string, (typeof MEDIA_MODELS)[number][]>();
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
        `- [${m.name}](${appUrl}${getModelPageHref(m.id)}) \`${m.id}\` | endpoint=POST ${m.endpoint} | score=${m.powerScore}/100 | providers=${m.routes.map((r) => r.provider).join(',')} | privacy=${formatModelPrivacyTag(m, 'machine')} | released=${m.releasedAt}`,
      );
    }
    lines.push('');
  }
  return lines;
}

export async function GET() {
  const { appUrl, apiBase } = await resolvePublicPortalUrls();
  const majorMinor = GATEWAY_VERSION.split('.').slice(0, 2).join('.');
  const totalModels = ALL_MODELS.length + MEDIA_MODELS.length;
  const providerCount = PROVIDER_LIST.length;

  const lines = [
    `# Wireseal (v${GATEWAY_VERSION})`,
    '',
    `> Open-source OpenAI, Anthropic, and MCP gateway unifying zero-card $0.00 AI providers with Ed25519 receipts, C2SP Merkle logs, and 0% BYOK markup.`,
    '',
    '## When to Use Wireseal',
    '- Use `https://api.wireseal.dev/v1` (OpenAI) or `https://api.wireseal.dev/v1/messages` (Anthropic / Claude Code) with `wireseal/never-stop` for zero-card recurring free models with automatic cross-provider HTTP 402/429 failover.',
    '- Use Wireseal as a 0%-markup BYOK router across zero-card providers with composable `:zdr`, `:redact`, `:compact`, `:cache`, and `:online` modifiers.',
    '- Use `https://api.wireseal.dev/mcp` (Streamable HTTP + OAuth 2.1 PKCE) to delegate coding/reasoning subtasks or verify Ed25519 receipts directly from Claude, ChatGPT, Grok Build, or VS Code.',
    '',
    '## Core Portal & Documentation',
    `- [Agent authentication](${appUrl}/auth.md) — Portal sign-in, API keys and OAuth for MCP hosts.`,
    `- [Privacy Policy](${appUrl}/privacy) covers prompt handling, receipt retention, Loops and Resend email processing, PostHog setup events and Sentry diagnostics.`,
    `- [Agentic Resource Discovery](${appUrl}/.well-known/ard.json), [API catalog](${appUrl}/.well-known/api-catalog) and [MCP card](${appUrl}/.well-known/mcp/server-card.json).`,
    `- [Wireseal Home](${appUrl}/): Public overview of the Wireseal Free AI Gateway, Never-Stop cross-provider failover, and 100% truly $0.00 recurring zero-card free AI routing.`,
    `- [Wireseal API & Developer Portal](${appUrl}/developers): Canonical API reference hub covering base URLs, Scoped Virtual Keys, rate-limit headers, RFC 8594 deprecation policy, and machine-readable specs.`,
    `- [Free AI APIs](${appUrl}/free-ai-api): Directory of recurring $0.00 zero-card providers and verified free models.`,
    `- [Zero-Card Providers Directory](${appUrl}/providers): Provider-by-provider free quotas, reset schedules, ZDR privacy policies, and code snippets.`,
    `- [Gateway Comparisons Hub](${appUrl}/compare): Detailed comparisons — ${ALL_COMPARE_PAGES.map((p) => `[${p.competitor} vs Wireseal](${appUrl}/compare/${p.slug})`).join(', ')}.`,
    `- [Setup & Error-Rescue Guides](${appUrl}/guides): Step-by-step guides — ${ALL_GUIDE_PAGES.map((g) => `[${g.shortTitle}](${appUrl}/guides/${g.slug})`).join(', ')}.`,
    `- [Dedicated Multimodal Free API Hubs](${appUrl}/free-ai-api): ${MULTIMODAL_HUB_LIST.map((h) => `[${h.shortTitle}](${appUrl}/${h.slug})`).join(', ')}.`,
    `- [Model-Family Free API Hubs](${appUrl}/free/deepseek-api): ${MODEL_FAMILY_HUBS.map((h) => `[${h.shortTitle}](${appUrl}/free/${h.family})`).join(', ')}.`,
    `- [Live Telemetry Observatory](${appUrl}/observatory) combines speed, uptime, p50 TTFT and 429 rates (\`${apiBase}/v1/observatory\`) with 24h model identity checks from saved receipts. The tracker flags routes with a silent swap or a match rate below 99%.`,
    `- [Structured Pricing (pricing.md)](${appUrl}/pricing.md): Machine-readable $0.00 pricing, 0% BYOK markup, rate limits, and self-hosting footprint.`,
    `- [Agent Setup Skill (SKILL.md)](${appUrl}/SKILL.md): Installable agent instruction file for configuring Wireseal in Claude Code, Grok Build, Codex, and OpenCode.`,
    `- [AI Catalog Manifest](${appUrl}/.well-known/ai-catalog.json): Machine-readable discovery manifest listing MCP, OpenAPI, JWKS, and transparency endpoints.`,
    `- [About Wireseal](${appUrl}/about): Mission, Zero-Operator-AI-Spend economics, cryptographic verification, and hybrid AGPL-3.0 / Apache-2.0 open-core governance.`,
    `- [Contact & Support](${appUrl}/contact): Direct email (support@wireseal.dev), GitHub Issues, Discussions, Security Advisories, and X (@Wireseal).`,
    `- [Wireseal Model Catalog](${appUrl}/models): Interactive ledger of all ${totalModels} live-verified $0.00 recurring AI models (${ALL_MODELS.length} LLMs and ${MEDIA_MODELS.length} multimodal & decision models, including ${DECISION_MODELS.length} calibrated Decision models) across ${providerCount} zero-card providers, with My Access view, inline side-by-side comparison, ZDR filtering, multi-column sorting, and live Trust Score verification.`,
    `- [Scoped Virtual Keys, Usage Analytics & BYOK Vault](${appUrl}/keys): Mint Scoped Virtual Keys (\`expiresInDays\`, \`rateLimitMax\` 1..120 RPM, \`scopePreset\` \`all|zdr|fast|flagship|custom\`, \`allowedModels\` allowlist, per-key auto-\`:redact\`/\`:compact\`/\`:cache\`), inspect 7d/30d Usage Analytics (daily charts, per-key & per-model breakdown, zero-PII recent logs), connect 1-Click OAuth (${PROVIDER_LIST.filter((p) => p.oauthSupported).map((p) => p.name).join(', ')}), enable zero-signup cloud pools (AI Horde, BlockRun, Kilo Gateway), store up to ${MAX_CREDENTIALS_PER_USER} AES-256-GCM BYOK slots across ${providerCount} zero-card providers, and save up to ${MAX_USER_ROUTING_PRESETS} reusable failover combos (${MAX_COMBO_STEPS} steps each).`,
    `- [Connect Guide & Official SDKs](${appUrl}/connect): Ready-to-paste setup snippets for Official TypeScript SDK (\`@wireseal/sdk\`), Native Vercel AI SDK Provider (\`@wireseal/ai-sdk-provider\` & \`@wireseal/sdk/ai-sdk\`), Official Python SDK (\`wireseal\` + \`AsyncWireseal\`), OpenAI Python/JS SDKs, Anthropic SDKs, Claude Code, Codex CLI, Grok Build, Windsurf, Zed, Continue, Aider, Cline, Roo Code, Kilo Code, OpenWebUI, n8n, Streamable HTTP MCP, composable modifiers reference, granular \`provider\` routing, cURL, and the \`wireseal init\` CLI.`,
    `- [Authenticity Center & Browser Verifier](${appUrl}/verify): Client-side WebCrypto Ed25519 signature verifier and RFC 6962 C2SP Merkle inclusion proof checker, live silent-swap and tool-hijack drift radar, failover simulator, and public JWKS inspector.`,
    `- [The Kyoto Test](${appUrl}/kyoto) replays interleaved SSE tool calls byte by byte with a downloadable Apache-2.0 fixture. No inference or signup required.`,
    `- ${MCP_APPS_MARKDOWN}`,
    `- [Live Free LLM Registry & Status](${appUrl}/status): Continuous availability telemetry, 24-hour uptime sparklines, p50 time-to-first-token (TTFT), active quantization audit status, provider ZDR posture, and per-provider free-tier limits.`,
    `- [External Status Page (status.wireseal.dev)](https://status.wireseal.dev): Independent 12happy uptime monitoring for the hosted gateway, portal, and verifier.`,
    `- [Concise AI Summary (llms.txt)](${appUrl}/llms.txt): Compact high-level overview of Wireseal V${majorMinor} designed for rapid single-pass ingestion by AI assistants and search crawlers.`,
    `- [OpenAPI 3.1 Specification](${appUrl}/openapi.json): Complete OpenAPI 3.1 (v${GATEWAY_VERSION}) JSON schema covering chat completions, Anthropic messages, OpenAI responses, MCP, Calibrated Decisions (/v1/decisions), all 8 media/RAG routes, Scoped Keys, Multi-Day Telemetry, receipts, status, incidents, and C2SP checkpoints.`,
    `- [MCP Registry Server Manifest (server.json)](${appUrl}/server.json): Official MCP registry descriptor (v${GATEWAY_VERSION}) for Streamable HTTP (${apiBase}/mcp) and the zero-dependency wireseal-verify stdio bridge.`,
    `- [OAuth 2.1 Discovery Metadata](${appUrl}/.well-known/oauth-authorization-server): RFC 8414 OAuth 2.1 Authorization Server metadata supporting PKCE & Dynamic Client Registration for MCP clients.`,
    `- [Kilo Gateway OAuth 2.1 CIMD](${appUrl}/oauth/kilo-client.json): Zero-registration OAuth 2.1 Client ID Metadata Document for 1-Click Kilo Gateway authentication with automatic rotating token refresh.`,
    `- [Security Architecture](${appUrl}/security): Deep dive into canonical Ed25519 receipt signing, 15-minute C2SP tlog-tiles Merkle compaction, :redact RAM-only secret shield, Anti-StealC tool-call schema validation, AES-256-GCM credential encryption, and SSRF egress filtering.`,
    `- [Privacy Policy](${appUrl}/privacy): Zero prompt or completion logging, RAM-only credential decryption and secret redaction, 7-day digest-only receipt expiry, stateless X-Provider-Key bypass, and fail-closed :zdr routing semantics.`,
    `- [Terms of Service](${appUrl}/terms): Zero-Operator-AI-Spend operating boundaries, user-owned provider credentials, and upstream provider fair-use compliance.`,
    '',
    '## API Endpoints',
    `- OpenAI-Compatible Base URL: ${apiBase}/v1`,
    `- Preview chat routing with authenticated GET ${apiBase}/v1/route/explain?model=wireseal/never-stop:fast or POST ${apiBase}/v1/route/explain with a chat body. Only \`model\` is required. Inspect \`eligibleCandidates\`, \`skippedCandidates\` and any \`hedgeDelayMs\` without running inference.`,
    `- Chat Completions (OpenAI): POST ${apiBase}/v1/chat/completions (Bearer wsl_live_...; streaming SSE & JSON; supports \`wireseal/never-stop\`, inline comma-separated auto-switch chains, semantic aliases, all 8 composable modifiers \`:zdr\`, \`:fast\`, \`:fallback\`, \`:never-stop\`, \`:redact\`, \`:compact\`, \`:online\`, \`:cache\`, granular \`provider: { order, ignore, only, sort, allow_fallbacks }\`, strict \`json_schema\` auto-repair, and \`wireseal/combo/<slug>\`)`,
    `- OpenAI Responses API: POST ${apiBase}/v1/responses (Bearer wsl_live_...; structured input, tools, SSE streaming, modifiers & provider routing)`,
    `- Anthropic Messages API (Claude Code): POST ${apiBase}/v1/messages (x-api-key: wsl_live_... + anthropic-version: 2023-06-01; automatic claude-* alias mapping, prompt caching passthrough, modifiers & tool-call firewall)`,
    `- Anthropic Token Counter: POST ${apiBase}/v1/messages/count_tokens`,
    `- Streamable HTTP MCP Server: POST ${apiBase}/mcp (JSON-RPC 2.0 MCP tools for catalog inspection, route preflight via \`wireseal_can_run\`, live observatory, receipt verification, and BYOK inference) · Zero-Auth Docs MCP: POST ${apiBase}/docs/mcp`,
    `- Calibrated Decisions API (System One): POST ${apiBase}/v1/decisions (Bearer wsl_live_...; ${DECISION_MODELS.length} zero-card Decision models across Google AI Studio, OpenRouter, Cloudflare Clef & NVIDIA NIM; automatic state/input and noul criteria translation, ZDR enforcement, optional \`:cache\`, and \`wireseal/decision\` alias)`,
    `- Image Generation & Editing: POST ${apiBase}/v1/images/generations`,
    `- Text-to-Speech & Voice Cloning: POST ${apiBase}/v1/audio/speech`,
    `- Speech-to-Text Transcription: POST ${apiBase}/v1/audio/transcriptions`,
    `- Text & Multimodal Embeddings: POST ${apiBase}/v1/embeddings (supports optional \`:cache\`)`,
    `- Cross-Encoder RAG Reranking: POST ${apiBase}/v1/rerank (supports optional \`:cache\`)`,
    `- Structured Document & Layout OCR: POST ${apiBase}/v1/ocr (supports optional \`:cache\`)`,
    `- Text/Image-to-3D .glb Mesh Generation: POST ${apiBase}/v1/3d/generations`,
    `- World & Physics Video Generation: POST ${apiBase}/v1/videos/generations`,
    `- Model Directory: GET ${apiBase}/v1/models (?include_media=true, ?modality=decision, ?tab_group=decision)`,
    `- Zero-Spend Sandbox Environment: GET ${apiBase}/v1/sandbox · GET ${apiBase}/v1/sandbox/models · POST ${apiBase}/v1/sandbox/chat/completions · POST ${apiBase}/v1/sandbox/messages · POST ${apiBase}/v1/sandbox/responses (zero-auth or Bearer wsl_test_sandbox; deterministic Ed25519-signed responses with zero production side effects)`,
    `- Public Observatory Snapshot: GET ${apiBase}/v1/observatory`,
    `- Signed Receipt Lookup: GET ${apiBase}/v1/receipts/{receipt_id}`,
    `- Public Ed25519 JWKS: GET ${apiBase}/.well-known/wireseal-jwks.json`,
    `- Transparency publication: GET ${apiBase}/v1/transparency/publication reports signed tree size, storage time and oldest pending receipt. Discard observations after two minutes.`,
    `- C2SP Merkle Transparency Checkpoint: GET ${apiBase}/v1/transparency/checkpoint`,
    `- Scoped Virtual Keys API (Portal): GET / POST / PATCH / DELETE ${appUrl}/api/keys`,
    `- Multi-Day Usage Analytics Proxy (Portal): GET ${appUrl}/api/keys/telemetry?days=7|30 (clamped 1..30)`,
    `- Live Status JSON (Portal): GET ${appUrl}/api/status`,
    `- Drift & Tool-Hijack Incidents (JSON / RSS): GET ${appUrl}/api/incidents (?format=rss)`,
    '',
    `## V${majorMinor} Standout Capabilities`,
    '- With `:fast` pre-first-byte hedging, a second eligible attempt can start if the first is still pending after the hedge delay. The first valid JSON response or usable SSE event wins. Both attempts may consume upstream quota.',
    '- Reversible Pre-Egress Secret & PII Redaction Shield (`:redact` / `X-Wireseal-Redact: true`): Zero-storage in-RAM scrubber detecting API keys (`sk-`, `wsl_live_`, `ghp_`, `github_pat_`, `AIza`, `nvapi-`, `gsk_`, `xox*`, `AKIA`), JWTs, PEM private keys, DB connection URLs, emails, and bearer tokens. Replaces unique secrets deterministically with `__WSL_SECRET_1__`, `__WSL_SECRET_2__`, ... before contacting non-ZDR or ZDR upstreams, then restores originals across JSON and streaming SSE responses (using cross-chunk prefix lookahead) unless `X-Wireseal-Redact-Mode: one-way` is set. Emits `X-Wireseal-Redacted-Count`.',
    '- Smart Prompt Context Compactor (`:compact` / `X-Wireseal-Compact: true`): Deterministic heuristic prompt compactor collapsing repeated stack-trace frames, normalizing excessive blank lines, shrinking oversized inline base64/hex dumps in text/tool outputs, and trimming stale middle tool outputs (>4,000 chars) older than the last 4 turns while always preserving system prompts, latest user turn, recent 4 messages, and code indentation. Emits `X-Wireseal-Compacted-Chars` and `X-Wireseal-Compacted-Ratio`.',
    '- Zero-Cost Edge Exact-Match Response Caching (`:cache` / `X-Wireseal-Cache: true|auto`): Caches deterministic responses (`temperature: 0` on `auto`, or any non-streaming call on `:cache`/`true`) across `/v1/chat/completions`, `/v1/embeddings`, `/v1/rerank`, `/v1/ocr`, and `/v1/decisions` using Cloudflare Cache API (`300s` default TTL, configurable `30..3600s` via `X-Wireseal-Cache-Ttl`) scoped per user, skipping upstream inference on HIT while still signing valid Ed25519 receipts. Strictly emits `X-Wireseal-Cache: BYPASS` whenever `:zdr`, `:online`, `stream: true`, `no-store`, or active redactions are present.',
    '- Live Web Search Grounding (`:online` / `X-Wireseal-Online: true`): Grounds chat requests via parallel zero-key search injection (`[Live Web Search Results — YYYY-MM-DD UTC]`) plus native `x-kado-web-search: on` on Kado. Emits `X-Wireseal-Web-Search: active`, `X-Wireseal-Web-Sources: <count>`, and `X-Wireseal-Web-Citations`. Fails closed with `HTTP 422 zdr_online_conflict` when `:zdr` is active unless explicitly overridden.',
    '- Session-Sticky Provider Affinity & Prompt Caching Analytics: Maintains a 10-minute isolate RAM affinity map keyed by `userId + (X-Wireseal-Session-Id || sha256(systemPrompt + firstUserTurn))` so multi-turn coding sessions stay pinned to a warm upstream provider when healthy. Forwards `cache_control` / `prompt_cache_key`, surfaces `X-Wireseal-Cache-Read-Tokens`, and aggregates prompt-cache savings in the 7d/30d Usage Dashboard.',
    '- Strict Structured Output (`json_schema`) Routing & Auto-Repair: Routes `response_format.type === "json_schema"` preferentially to native `json_schema` providers (`X-Wireseal-Structured-Output: native`); for non-native providers or malformed outputs, strips markdown fences, fixes trailing commas, validates against JSON Schema, and performs up to 1 automatic repair pass (`validated` | `repaired`).',
    '- Granular Request-Level `provider` Routing: Specify `provider: { order, ignore, only, sort: "latency" | "throughput" | "zdr", allow_fallbacks }` in the request JSON body (or via `X-Wireseal-Provider-Order`, `X-Wireseal-Provider-Ignore`, `X-Wireseal-Provider-Only`, `X-Wireseal-Sort`).',
    '- Scoped Virtual Keys (`POST/GET /api/keys`): Enforce per-key `expiresInDays` (`1..365` or never -> `401 api_key_expired`), custom `rateLimitMax` (`1..120` RPM), `scopePreset` (`all`, `zdr`, `fast`, `flagship`, `custom`), `allowedModels` allowlist (up to 50 canonical slugs -> `403 model_not_allowed_for_key`), and per-key auto-`:redact`, auto-`:compact`, and auto-`:cache` defaults.',
    '- Multi-Day (7d / 30d) Usage Analytics Dashboard (`/keys` Usage tab & `/api/keys/telemetry?days=7|30`): Durable Object SQLite multi-day rollups (35-day retention) providing daily time series, per-API-key usage, per-model latency & cache breakdown, window totals, and last 50 zero-PII request logs with 1-click receipt verification links.',
    '- Never-Stop Mode (`wireseal/never-stop`, `:never-stop`, `X-Wireseal-Never-Stop`), Inline Chains & Saved Combos: Drop-in cross-provider flagship cascade or peer chain on HTTP 402/429, inline comma-separated chains, and up to ' +
      `${MAX_USER_ROUTING_PRESETS} saved \`wireseal/combo/<slug>\` presets (${MAX_COMBO_STEPS} steps each), while bare pinned models enforce strict Zero-Silent-Fallback.`,
    '- For Ed25519 receipt verification, read `X-Wireseal-Signature` on JSON replies or the `: wireseal-receipt` SSE trailer. ' +
      RECEIPT_STORAGE_GUIDE +
      ' Read `X-Wireseal-Receipt-Persisted` as a boolean hint. The RFC 6962 C2SP `tlog-tiles` Merkle compactor runs every 15 minutes (up to 500 persisted receipts per batch). The gateway validates tool calls with the Anti-StealC firewall, blocks unsafe egress and fails closed on `:zdr`.',
    '',
    '## Official Zero-Dependency SDKs (Apache-2.0)',
    '- TypeScript / JavaScript SDK (`@wireseal/sdk` v2): `npm install @wireseal/sdk` — zero runtime dependencies (Node >= 20, Cloudflare Workers, Vercel Edge, Deno, Bun, browsers). Exports `createWiresealClient`, `Wireseal`, `buildWiresealModelId`, `parseWiresealHeaders`, and typed methods across the gateway endpoints (`chat.completions`, `responses`, `messages`, `decisions`, `embeddings`, `images.generate`, `audio.speech`, `audio.transcriptions`, `rerank`, `ocr`, `threeD.generate`, `videos.generate`, `models.list`, `receipts.get`, `receipts.verify`, `status`, `observatory`, `incidents`, `account`).',
    '- Native Vercel AI SDK Provider (`@wireseal/ai-sdk-provider`): `npm install @wireseal/ai-sdk-provider` — `ProviderV3` / `LanguageModelV3` (Vercel AI SDK v6) native provider (`createWiresealProvider`, `wireseal`) attaching isolated per-call Ed25519 receipt metadata to `providerMetadata.wireseal`.',
    '- Interactive Developer CLI (`@wireseal/cli` & `wireseal-verify`): `npx @wireseal/cli init` (auto-configures IDEs & agents), `npx @wireseal/cli doctor`, `npx wireseal-verify log-verify`, and `npx @wireseal/cli mcp`.',
    '- Python SDK (`wireseal` v2): `pip install wireseal` (Python 3.10+, zero mandatory dependencies, `py.typed`, sync `Wireseal` + async `AsyncWireseal`; optional `pip install "wireseal[crypto]"` for Ed25519 signature verification via `cryptography`) — covers the gateway endpoints including `chat_completions`, `messages`, `responses`, `decisions`, `embeddings`, `images_generate`, `audio_speech`, `audio_transcriptions`, `rerank`, `ocr`, `generate_3d`, `generate_video`, `verify_receipt`, `observatory`, and optional `create_openai_client()`.',
    '',
    '## Authentication & Wireseal Headers',
    '- OpenAI-compatible authentication: `Authorization: Bearer wsl_live_...`',
    '- Anthropic-compatible authentication: `x-api-key: wsl_live_...` and `anthropic-version: 2023-06-01`',
    '- Optional Request Headers:',
    '  - `X-Wireseal-Never-Stop: true` — opt in to Never-Stop distinct-provider peer failover on HTTP 402/429 (also `:never-stop` or `wireseal/never-stop`)',
    '  - `X-Wireseal-Allow-Fallback: true|false` — true permits cross-model fallback. A false header or `provider.allow_fallbacks: false` restricts dispatch to one eligible route even with `:never-stop`.',
    '  - `X-Wireseal-Zdr-Only: true` — fail closed (HTTP 422) if no Zero-Data-Retention route is available (also `:zdr`)',
    '  - `X-Wireseal-Redact: true` & `X-Wireseal-Redact-Mode: reversible|one-way` — reversible RAM-only secret & PII redaction shield (also `:redact`)',
    '  - `X-Wireseal-Compact: true` — deterministic context & stack-trace compactor (also `:compact`)',
    '  - `X-Wireseal-Online: true` — live zero-key web search grounding (also `:online`)',
    '  - `X-Wireseal-Cache: true|auto|no-store` & `X-Wireseal-Cache-Ttl: 30..3600` — `$0` edge exact-match cache control (also `:cache`)',
    '  - `X-Wireseal-Session-Id: <id>` — 10-minute sticky provider affinity for prompt-cache reuse',
    '  - `X-Wireseal-Provider-Order`, `X-Wireseal-Provider-Ignore`, `X-Wireseal-Provider-Only`, `X-Wireseal-Sort: latency|throughput|zdr` — `provider.only` and the Only header intersect. Omit both for no allowlist. An empty allowlist permits no routes.',
    '  - `X-Wireseal-Persist-Receipt: true` — persist digest-only Ed25519 receipt for GET `/v1/receipts/{id}` (7-day TTL)',
    '  - `X-Provider-Key: <upstream-key>` — stateless RAM-only BYOK passthrough (never stored)',
    '- Canonical Response Headers:',
    '  - `X-Wireseal-Receipt-Id`, `X-Wireseal-Model-Requested`, `X-Wireseal-Model-Served`',
    '  - `X-Wireseal-Upstream-Provider`, `X-Wireseal-Upstream-Request-Id`, `X-Wireseal-Proof-Tier` (`T1-Audited` | `T2-Proven` | `T3-Attested`)',
    '  - `X-Wireseal-Quota-Source` (`oauth-openrouter` | `oauth-bazaarlink` | `oauth-orcarouter` | `oauth-kilo` | `oauth-cloudflare` | `oauth-kado` | `zero-signup-cloud` | `byok`), `X-Wireseal-Signature` (non-streaming responses)',
    '  - `X-Wireseal-Failover-Count`, `X-Wireseal-Attempted-Providers`, `X-Wireseal-Failover-Reason`, `X-Wireseal-Never-Stop-Active`',
    '  - `X-Wireseal-Hedged: true` confirms a second attempt started. `X-Wireseal-Hedge-Delay-Ms` reports the delay before it started.',
    '  - `X-Wireseal-Zdr-Enforced`, `X-Wireseal-Tool-Safety`, `X-Wireseal-Silent-Swap`, `X-Wireseal-Mapped-From`',
    '  - `X-Wireseal-Route-Tier` (`trivial` | `standard` | `frontier`), `X-Wireseal-Route-Reason`, `X-Wireseal-Queued-Ms`',
    '  - `X-Wireseal-Cache` (`HIT` | `MISS` | `BYPASS`), `X-Wireseal-Cache-Read-Tokens`',
    '  - `X-Wireseal-Redacted-Count`, `X-Wireseal-Compacted-Chars`, `X-Wireseal-Compacted-Ratio`',
    '  - `X-Wireseal-Web-Search`, `X-Wireseal-Web-Sources`, `X-Wireseal-Web-Citations`, `X-Wireseal-Structured-Output` (`native` | `validated` | `repaired`), `X-Wireseal-Compat-Fallback`, `X-Wireseal-Receipt-Persisted`, `X-Wireseal-Receipt-Persistence`',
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
    ...ELITE_MODELS.map((m) => {
      const pLabel = formatModelPrivacyTag(m, 'machine');
      return `- [${m.name}](${appUrl}${getModelPageHref(m.id)}) \`${m.id}\` | category=${m.category} | bestFor=${m.bestFor} | context=${m.contextLength} | speed=${m.typicalTokPerSec}tok/s | routes=${m.routes.map((r) => r.provider).join(',')} | privacy=${pLabel} | track=${m.probeTrack}`;
    }),
    '',
    `### Tier 2 — Zero-Card Free Recurring BYOK LLMs (${OPTIONAL_BYOK_MODELS.length})`,
    ...OPTIONAL_BYOK_MODELS.map((m) => {
      const pLabel = formatModelPrivacyTag(m, 'machine');
      return `- [${m.name}](${appUrl}${getModelPageHref(m.id)}) \`${m.id}\` | category=${m.category} | bestFor=${m.bestFor} | context=${m.contextLength} | speed=${m.typicalTokPerSec}tok/s | routes=${m.routes.map((r) => r.provider).join(',')} | privacy=${pLabel} | track=${m.probeTrack}`;
    }),
    '',
    ...formatModalityCounts(appUrl),
    '## CLI & Local MCP Commands (Zero Runtime Dependencies, Apache-2.0)',
    '- Auto-configure Claude Code, Grok Build, Cline, OpenCode, or `.env` (Never-Stop `wireseal/never-stop` ON by default; pass `--no-never-stop` for strict pinning): `npx --package=wireseal-verify wireseal init --client claude-code`',
    '- Start local stdio MCP bridge for coding agents: `npx --package=wireseal-verify wireseal mcp`',
    `- Verify the C2SP Merkle transparency log & detect equivocation: \`npx wireseal-verify log-verify --api ${apiBase}\``,
    `- Fetch and verify a signed Ed25519 receipt against published JWKS: \`npx wireseal-verify receipt "$RECEIPT_ID" --api ${apiBase}\``,
    `- Run a blind authenticity probe from your own IP: \`npx wireseal-verify probe "$MODEL_ID" --api ${apiBase}\``,
    `- Run a blind A/B differential audit against a local official key (--byok stays local): \`npx wireseal-verify diff "$MODEL_ID" --provider groq --byok "$GROQ_API_KEY" --api ${apiBase}\``,
    '',
    '## Key Facts',
    `- [Account access](${appUrl}/keys) — ${ACCOUNT_HELP}`,
    `- [Live catalog](${apiBase}/v1/models?include_media=true) — ${ROUTING_HELP}`,
    `- [Routing errors](${appUrl}/openapi.json) — ${EXHAUSTION_HELP} Respect Retry-After.`,
    `- [Setup and troubleshooting](${appUrl}/guides) — ${ALL_GUIDE_PAGES.length} guides. [Docs MCP](${apiBase}/docs/mcp) is read-only and requires no token.`,
    `- [Agent card](${appUrl}/.well-known/agent-card.json) and [public skills](${appUrl}/.well-known/agent-skills/index.json). Install with \`npx skills add arshiaxbt/wireseal\`.`,
    `- Catalog Size: ${totalModels} verified free models (${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} multimodal & decision models, including ${DECISION_MODELS.length} calibrated Decision models) across ${providerCount} zero-card providers.`,
    '- Cost & Business Model: 100% truly $0.00 recurring free tiers only (zero finite starter-credit traps, zero credit card), with 0% BYOK markup (advance notice provided before any fee policy change), 100% Zero-Operator-AI-Spend — Wireseal does not sell tokens or pool operator-funded keys.',
    '- Strict routing excludes Groq and OpenRouter. Use `:zdr` and check for an eligible route in /models before connecting a provider.',
    '- Open-Source Licensing: Hybrid Open-Core — AGPL-3.0-only for `apps/gateway`, `apps/verifier`, `apps/web`, and `packages/db` (commercial license & SLA via `support@wireseal.dev`); Apache-2.0 for `@wireseal/shared`, `@wireseal/sdk`, `@wireseal/ai-sdk-provider`, `@wireseal/cli`, Python `wireseal`, and standalone `wireseal-verify` CLI.',
    '- Self-Hosting & Support: Prebuilt multi-arch OCI image (`ghcr.io/arshiaxbt/wireseal:latest`) with optional constant-time `WIRESEAL_SELFHOST_API_KEY` and IPv6 dual-stack (`HOST=::`), or Cloudflare Workers + Neon Postgres. Optional hosting support: `0xarshia.eth` (`https://wireseal.dev/pricing#support`).',
    '- Edge Runtime: Cloudflare Workers (Hono gateway, Durable Object quota & 30d analytics coordinator, Edge Cache API, D1 receipts, KV ciphertext cache, Next.js 16 OpenNext portal) + Neon Postgres Free ($0/mo up to ~48K req/day).',
    '- Internationalization: Portal localized across 12 languages with subfolder URLs — English (EN, unprefixed), Persian/Farsi (FA, /fa, RTL), Chinese (ZH, /zh), Spanish (ES, /es), Japanese (JA, /ja), Korean (KO, /ko), German (DE, /de), French (FR, /fr), Brazilian Portuguese (PT, /pt), Russian (RU, /ru), Arabic (AR, /ar, RTL), and Turkish (TR, /tr) across 14 core routes with 13-way bidirectional hreflang.',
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
    '- External Status Page: https://status.wireseal.dev',
    '- Commercial AGPL-3.0 Dual License: https://github.com/arshiaxbt/wireseal/blob/main/COMMERCIAL-LICENSE.md',
    `- Funding Manifest: ${appUrl}/funding.json`,
    `- X (Twitter): ${WIRESEAL_X_URL}`,
    `- LinkedIn: ${WIRESEAL_LINKEDIN_URL}`,
    `- Security Policy: ${appUrl}/security`,
    '',
  ];

  return new Response(lines.join('\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      'X-Robots-Tag': 'noindex, follow',
    },
  });
}
