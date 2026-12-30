// SPDX-License-Identifier: AGPL-3.0-only
import { decisionRequestSchema, decisionResponseSchema } from '../lib/decision-contract.js';
import { GATEWAY_VERSION, MCP_PROTOCOL, MCP_STATELESS_PROTOCOL, MCP_SUPPORTED_PROTOCOLS, MCP_DISCOVERY_META, DOCS_MCP_DESCRIPTION, ACCOUNT_HELP, ROUTING_HELP, EXHAUSTION_HELP, GUIDE_SLUGS, MODEL_ROUTE_SCHEMA, PUBLICATION_RESPONSE_SCHEMA } from '@wireseal/shared/discovery';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env.js';
import { readBoundedRequestText } from '../lib/body-limit.js';
import {
  buildMcpAppToolMeta,
  MCP_APP_DISCOVERY_DESCRIPTOR,
  MCP_APP_EXTENSION_CAPABILITY,
  MCP_APP_RESOURCE_DEFINITIONS,
  MCP_APP_URIS,
  readMcpAppResource,
} from '../lib/mcp-apps.js';
import {
  CanRunArgsSchema,
  executeGetLiveObservatory,
  executeListPublicFreeModels,
  executeVerifyReceiptLookup,
  executeWiresealCanRun,
  LIVE_OBSERVATORY_INPUT_SCHEMA,
  LIVE_OBSERVATORY_OUTPUT_SCHEMA,
  LiveObservatoryArgsSchema,
  PUBLIC_LIST_MODELS_INPUT_SCHEMA,
  PUBLIC_LIST_MODELS_OUTPUT_SCHEMA,
  PublicListModelsArgsSchema,
  VERIFY_RECEIPT_INPUT_SCHEMA,
  VERIFY_RECEIPT_OUTPUT_SCHEMA,
  VerifyReceiptArgsSchema,
  WIRESEAL_CAN_RUN_TOOL_DEFINITION,
} from '../lib/mcp-shared.js';
import {
  buildMcpServerIcons,
  DEFAULT_GATEWAY_ORIGIN,
  DEFAULT_WEB_ORIGIN,
  getRequestOrigin,
  MCP_SERVER_CARD_SCHEMA_URL,
  resolveWebOriginForOAuth,
  type McpServerCardOriginOptions,
} from '../lib/origin.js';

export const DOCS_MCP_PROTOCOL_VERSION = MCP_STATELESS_PROTOCOL;
export const DOCS_MCP_SERVER_NAME = 'dev.wireseal/docs';
export const DOCS_MCP_SERVER_TITLE = 'Wireseal Documentation MCP';
export const DOCS_MCP_SERVER_VERSION = GATEWAY_VERSION;

export const DOCS_MCP_INSTRUCTIONS =
  'Read-only zero-auth Wireseal documentation MCP server. Start with search_docs to query guides, modifiers (:zdr, :redact, :cache, :online, :never-stop), zero-spend sandbox (/v1/sandbox), auth, and CLI verification. Call get_docs_page or read resources/list (wireseal://docs/<topic>) for full guides, or get_endpoint for exact REST/MCP schemas and curl examples.';

const MAX_DOCS_MCP_BATCH_SIZE = 50;

export const DOCS_TOPICS = [
  'overview',
  'authentication',
  'models',
  'modifiers',
  'sandbox',
  'mcp',
  'verification',
  'self-hosting',
  'rate-limits',
  'ide-setup',
] as const;

export type DocsTopicSlug = (typeof DOCS_TOPICS)[number];

export const DOCUMENTED_ENDPOINTS = [
  '/v1/models',
  '/v1/chat/completions',
  '/v1/messages',
  '/v1/responses',
  '/v1/decisions',
  '/v1/sandbox',
  '/v1/sandbox/chat/completions',
  '/v1/account/quotas',
  '/v1/transparency/checkpoint',
  '/v1/transparency/publication',
  '/mcp',
] as const;

export type DocumentedEndpointPath = (typeof DOCUMENTED_ENDPOINTS)[number];

interface DocsPageRecord {
  readonly slug: DocsTopicSlug;
  readonly title: string;
  readonly category: 'core' | 'routing' | 'security' | 'integration' | 'operations';
  readonly url: string;
  readonly summary: string;
  readonly keywords: readonly string[];
  readonly related_endpoints: readonly string[];
  readonly markdown: string;
}

interface EndpointDocRecord {
  readonly endpoint: DocumentedEndpointPath;
  readonly method: string;
  readonly url: string;
  readonly summary: string;
  readonly keywords: readonly string[];
  readonly auth: {
    readonly required: boolean;
    readonly schemes: readonly string[];
    readonly notes: string;
  };
  readonly request_headers: readonly {
    readonly name: string;
    readonly required: boolean;
    readonly description: string;
  }[];
  readonly response_headers: readonly {
    readonly name: string;
    readonly description: string;
  }[];
  readonly request_schema: Record<string, unknown>;
  readonly response_schema: Record<string, unknown>;
  readonly curl_example: string;
}

const DOCS_PAGES: Readonly<Record<DocsTopicSlug, DocsPageRecord>> = {
  overview: {
    slug: 'overview',
    title: 'Wireseal Overview & Architecture',
    category: 'core',
    url: 'https://wireseal.dev/guides',
    summary:
      'Open-source zero-cost AI gateway uniting OpenAI, Anthropic, Responses, Decisions, Multimodal, and MCP APIs with Ed25519 cryptographic receipts and C2SP Merkle transparency logs.',
    keywords: [
      'overview',
      'architecture',
      'wireseal',
      'gateway',
      'free',
      'byok',
      'ed25519',
      'receipts',
      'merkle',
      'openai',
      'anthropic',
      'mcp',
    ],
    related_endpoints: [
      '/v1/models',
      '/v1/chat/completions',
      '/v1/messages',
      '/v1/responses',
      '/mcp',
    ],
    markdown: [
      '# Wireseal Verified Free AI Gateway',
      '',
      'Wireseal (`https://api.wireseal.dev`) is an AGPL-3.0-only open-source AI gateway that unifies recurring zero-card free-tier AI providers behind OpenAI (`/v1/chat/completions`, `/v1/responses`), Anthropic (`/v1/messages`), Calibrated Decisions (`/v1/decisions`), Multimodal (`/v1/embeddings`, `/v1/ocr`, `/v1/images/generations`), and Streamable HTTP MCP (`/mcp`) interfaces.',
      '',
      ...GUIDE_SLUGS.map((slug) => `- https://wireseal.dev/guides/${slug}`),
      '',
      '## Core Guarantees',
      '- **Zero-Operator-AI-Spend & 0% BYOK Markup**: Requests execute strictly with your connected free-tier provider credentials or verified zero-signup community pools.',
      '- **Ed25519 Cryptographic Receipts**: Every completion emits signed headers (`X-Wireseal-Receipt-Id`, `X-Wireseal-Signature`, `X-Wireseal-Key-Id`, `X-Wireseal-Model-Served`) verifiable offline against `/.well-known/wireseal-jwks.json`.',
      '- **C2SP Merkle Transparency Log**: Persisted receipts are compacted into append-only C2SP tlog-tiles with signed checkpoints at `/v1/transparency/checkpoint`. Check the publication backlog at `/v1/transparency/publication`.',
      '- **Fail-Closed Privacy & Safety**: Opt into `:zdr` for Zero-Data-Retention-only routing, `:redact` for in-RAM secret/PII scrubbing, and automatic undeclared tool-call firewalling.',
    ].join('\n'),
  },
  authentication: {
    slug: 'authentication',
    title: 'Authentication: API Keys, OAuth 2.1 & Stateless BYOK',
    category: 'security',
    url: 'https://wireseal.dev/connect',
    summary:
      'Authenticate with personal wsl_live_ Bearer keys, RFC 9728 OAuth 2.1 tokens for MCP clients, or stateless X-Provider-Key headers. Discovery endpoints work with zero authentication.',
    keywords: [
      'auth',
      'authentication',
      'api key',
      'wsl_live_',
      'bearer',
      'oauth',
      'oauth2',
      'rfc 9728',
      'www-authenticate',
      'x-api-key',
      'x-provider-key',
      'byok',
      'scopes',
    ],
    related_endpoints: ['/v1/models', '/v1/chat/completions', '/v1/account/quotas', '/mcp'],
    markdown: [
      '# Authentication Flows',
      '',
      '## 1. Personal Wireseal API Keys (`wsl_live_...`)',
      '- Pass `Authorization: Bearer wsl_live_...` (OpenAI, Responses, Decisions, MCP) or `x-api-key: wsl_live_...` (Anthropic `/v1/messages`).',
      ACCOUNT_HELP,
      '- Keys support optional per-key model allowlists, ZDR-only enforcement, and RPM/RPD/TPD rate limits.',
      '',
      '## 2. OAuth 2.1 + RFC 9728 Discovery (MCP Clients)',
      '- Protected `401` responses include `WWW-Authenticate: Bearer realm="wireseal", resource_metadata="https://api.wireseal.dev/.well-known/oauth-protected-resource"`.',
      '- Authorization server metadata is published at `https://wireseal.dev/.well-known/oauth-authorization-server` with `mcp:read` and `mcp:inference` scopes.',
      '',
      '## 3. Zero-Auth Discovery Endpoints',
      '- `GET /v1/models`, `GET /v1/observatory`, `GET /.well-known/wireseal-jwks.json`, `GET /v1/transparency/checkpoint`, `GET /v1/transparency/publication`, `GET /mcp/server-card`, `POST /docs/mcp`, and anonymous `POST /mcp` (`initialize`, `tools/list`, `wireseal_list_live_models`, `wireseal_verify_receipt`, `wireseal_get_live_observatory`, `wireseal_can_run`) require no credentials.',
      '',
      '## 4. Stateless BYOK Header',
      '- Supply `X-Provider-Key` (and optional `X-Wireseal-Provider`) to route directly with an ephemeral provider credential without storing keys in your account vault.',
    ].join('\n'),
  },
  models: {
    slug: 'models',
    title: 'Live Model Catalog, Semantic Aliases & Custom Combos',
    category: 'routing',
    url: 'https://wireseal.dev/models',
    summary:
      'Discover live available models via GET /v1/models or wireseal_list_live_models, route with semantic aliases like wireseal/auto-code and wireseal/fast, or chain models inline.',
    keywords: [
      'models',
      'catalog',
      'aliases',
      'wireseal/auto-code',
      'wireseal/fast',
      'wireseal/reasoning',
      'wireseal/vision',
      'wireseal/never-stop',
      'wireseal/decision',
      'usable-only',
      'include_unconnected',
      'combos',
      'inline chain',
    ],
    related_endpoints: ['/v1/models', '/v1/chat/completions', '/v1/messages', '/v1/responses'],
    markdown: [
      '# Live Model Catalog & Routing Aliases',
      '',
      '## Usable-Only Default for Authenticated Callers',
      ROUTING_HELP,
      '- Unauthenticated `GET /v1/models` returns the full live-available catalog across healthy providers.',
      '- Authenticated `GET /v1/models` and `wireseal_list_live_models` default to **usable-only** models ready immediately with your connected provider keys and active Free Cloud pools.',
      '- Pass `?include_unconnected=true` (REST) or `include_unconnected: true` (MCP) to inspect the entire live catalog.',
      '',
      '## Semantic Aliases',
      '- `wireseal/auto-code`: Complexity-aware coding router with automatic cross-provider failover.',
      '- `wireseal/reasoning`: High-capability reasoning tier.',
      '- `wireseal/fast`: Low-TTFT interactive tier.',
      '- `wireseal/vision`: Multimodal vision-capable tier.',
      '- `wireseal/never-stop`: Maximum continuity cross-provider failover pool.',
      '- `wireseal/decision`, `wireseal/ocr`, `wireseal/embed`, `wireseal/image`: Specialized task aliases.',
      '',
      '## Inline Chains & Custom Combos',
      '- Separate multiple model IDs with commas (`modelA,modelB`) for ordered inline failover, or reference saved dashboard presets via `wireseal/combo/<slug>`.',
    ].join('\n'),
  },
  modifiers: {
    slug: 'modifiers',
    title: 'Model Routing Modifiers (:zdr, :redact, :cache, :online, :never-stop)',
    category: 'routing',
    url: 'https://wireseal.dev/guides#modifiers',
    summary:
      'Append colon modifiers to any model slug or send equivalent X-Wireseal-* headers to enforce Zero-Data-Retention, PII redaction, edge caching, web grounding, compaction, or failover.',
    keywords: [
      'modifiers',
      ':zdr',
      ':redact',
      ':cache',
      ':online',
      ':never-stop',
      ':compact',
      ':fast',
      ':fallback',
      'zero data retention',
      'pii',
      'scrubbing',
      'edge cache',
      'web search',
      'failover',
    ],
    related_endpoints: ['/v1/chat/completions', '/v1/messages', '/v1/responses', '/v1/decisions'],
    markdown: [
      '# Model Routing Modifiers',
      '',
      'Append one or more modifiers directly to the `model` string (for example `wireseal/auto-code:zdr:redact`) or set the corresponding `X-Wireseal-*` request header:',
      '',
      '- **`:zdr`** (`X-Wireseal-Zdr-Only: true`): Fail-closed Zero-Data-Retention routing. Rejects non-ZDR providers instead of silently downgrading privacy.',
      '- **`:redact`** (`X-Wireseal-Redact: true`): Reversible in-RAM scrubbing of API keys, tokens, emails, and PII prior to upstream egress; unmasked cleanly in the response.',
      '- **`:cache`** (`X-Wireseal-Cache: true`): Exact-match edge caching scoped per principal and routing posture for deterministic low-latency repeat queries.',
      '- **`:online`** (`X-Wireseal-Online: true`): Live zero-key web search grounding injected into prompt context. Fail-closed conflict with `:zdr` unless explicitly overridden.',
      '- **`:never-stop`** (`X-Wireseal-Never-Stop: true`): Cross-provider peer failover for pinned models when primary routes hit `429` rate limits or transient `5xx` outages.',
      '- **`:compact`** (`X-Wireseal-Compact: true`): Deterministic prompt context compaction for long conversation threads.',
      '- **`:fast`** prioritizes low latency and may start a second eligible route before the first valid response. Both requests can consume upstream quota. The gateway cancels the loser.',
      '- **`:fallback`** allows fallback to another model.',
      '- Preview eligible chat routes with authenticated `GET /v1/route/explain?model=wireseal/never-stop:fast` or `POST /v1/route/explain` without running inference.',
    ].join('\n'),
  },
  sandbox: {
    slug: 'sandbox',
    title: 'Zero-Spend Sandbox & Test Environment (/v1/sandbox)',
    category: 'integration',
    url: 'https://wireseal.dev/developers#sandbox',
    summary:
      'Test OpenAI, Anthropic, and Responses integrations, SSE streaming trailers, :redact secret scrubbing, and Ed25519 receipt verification deterministically with zero auth, zero upstream quotas, and zero production side effects.',
    keywords: [
      'sandbox',
      'test',
      'testing',
      'wsl_test_sandbox',
      'dry-run',
      'deterministic',
      'zero-spend',
      'staging',
      'mock',
      'ed25519',
    ],
    related_endpoints: ['/v1/sandbox', '/v1/sandbox/chat/completions', '/v1/chat/completions', '/v1/messages'],
    markdown: [
      '# Wireseal Zero-Spend Sandbox Environment',
      '',
      'Wireseal provides a dedicated, deterministic sandbox environment at `https://api.wireseal.dev/v1/sandbox` so agents and CI pipelines can exercise the API safely without credentials, credit cards, upstream quota consumption, or production state changes.',
      '',
      '## Sandbox Endpoints',
      '- `GET /v1/sandbox` — Sandbox environment descriptor and `wsl_test_sandbox` test key.',
      '- `GET /v1/sandbox/models` — Deterministic sandbox model catalog (`wireseal/sandbox-echo`, `wireseal/never-stop`, `wireseal/auto-code`).',
      '- `POST /v1/sandbox/chat/completions` — OpenAI Chat Completions sandbox (JSON + SSE streaming + `:redact` preview + real Ed25519 signed receipts).',
      '- `POST /v1/sandbox/messages` — Anthropic Messages API sandbox.',
      '- `POST /v1/sandbox/responses` — OpenAI Responses API sandbox.',
      '',
      '## Headers & Isolation',
      '- Every sandbox response emits `X-Wireseal-Sandbox: true` and real Ed25519 signature headers (`X-Wireseal-Receipt-Id`, `X-Wireseal-Signature`) verifiable offline against `/.well-known/wireseal-jwks.json`.',
      '- No production accounts, virtual keys, or upstream free-tier provider limits are touched.',
    ].join('\n'),
  },
  mcp: {
    slug: 'mcp',
    title: 'Model Context Protocol (MCP) Gateway & Docs Server',
    category: 'integration',
    url: 'https://wireseal.dev/connect#mcp',
    summary:
      'Connect AI coding assistants via Streamable HTTP MCP at https://api.wireseal.dev/mcp (product tools with OAuth 2.1 / Bearer auth) and https://api.wireseal.dev/docs/mcp (zero-auth docs).',
    keywords: [
      'mcp',
      'model context protocol',
      'streamable-http',
      'server-card',
      'tools',
      'resources',
      'initialize',
      'structuredContent',
      'outputSchema',
      'docs/mcp',
      'wireseal_list_live_models',
      'wireseal_get_live_observatory',
      'wireseal_can_run',
      'ui://wireseal/',
      'MCP Apps',
      'wireseal_delegate_subtask',
      'wireseal_verify_receipt',
      'wireseal_check_pool_health',
      'wireseal_list_recent_receipts',
      'wireseal_transcribe_audio',
    ],
    related_endpoints: ['/mcp', '/v1/models', '/v1/chat/completions', '/v1/sandbox/chat/completions'],
    markdown: [
      '# Wireseal MCP Servers (Streamable HTTP)',
      '',
      '## 1. Product Gateway MCP (`https://api.wireseal.dev/mcp`)',
      `- Streamable HTTP supports stateless protocol ${MCP_STATELESS_PROTOCOL} and negotiated versions ${MCP_SUPPORTED_PROTOCOLS.slice(1).join(', ')}.`,
      '- Discovery metadata: `GET /mcp/server-card`, `GET /.well-known/mcp/server-card.json`, `GET /.well-known/mcp.json`, and `GET /.well-known/oauth-protected-resource`.',
      '- Zero-auth tools & resources: `wireseal_list_live_models`, `wireseal_verify_receipt`, `wireseal_get_live_observatory`, `wireseal_can_run`, and `resources/list` (`wireseal://catalog/models`, `wireseal://transparency/checkpoint`, `wireseal://sandbox/guide`).',
      '- Use `wireseal_can_run` to check model capabilities and key scope before sending a prompt. Read provider performance and recent silent swaps with `wireseal_get_live_observatory`.',
      '- MCP Apps clients can call `resources/read` for `ui://wireseal/model-picker`, `ui://wireseal/receipt-verifier`, and `ui://wireseal/live-observatory`.',
      '- Authenticated tools (Bearer `wsl_live_...` or OAuth 2.1): `wireseal_check_pool_health`, `wireseal_list_recent_receipts`, `wireseal_delegate_subtask`, `wireseal_score_decision`, `wireseal_extract_ocr`, `wireseal_create_embeddings`, `wireseal_generate_image`, `wireseal_transcribe_audio`.',
      '- Every tool declares JSON Schema `inputSchema`, `outputSchema`, official MCP annotations, and returns both text `content` and machine-typed `structuredContent`.',
      '',
      '## 2. Read-Only Documentation MCP (`https://api.wireseal.dev/docs/mcp`)',
      '- Zero-auth Streamable HTTP server card at `GET /docs/mcp/server-card`.',
      '- Search with `search_docs`, `get_docs_page`, or `get_endpoint` and read topics at `wireseal://docs/<topic>`.',
      '- Public tools include `list_free_models`, `verify_receipt`, `get_live_observatory`, and `wireseal_can_run`. The same `ui://wireseal/*` MCP Apps are available here.',
    ].join('\n'),
  },
  verification: {
    slug: 'verification',
    title: 'Cryptographic Receipt Verification & wireseal-verify CLI',
    category: 'security',
    url: 'https://wireseal.dev/verify',
    summary:
      'Verify Ed25519 receipt signatures, detect silent upstream model swaps, and audit C2SP Merkle inclusion proofs via wireseal-verify CLI or the wireseal_verify_receipt MCP tool.',
    keywords: [
      'verification',
      'verify',
      'wireseal-verify',
      'cli',
      'receipt',
      'rcpt_',
      'ed25519',
      'jwks',
      'merkle',
      'c2sp',
      'tlog',
      'checkpoint',
      'silent swap',
      'audit',
    ],
    related_endpoints: ['/v1/transparency/checkpoint', '/mcp'],
    markdown: [
      '# Cryptographic Receipt Verification',
      '',
      '## Persist & Inspect Receipts',
      '- Wireseal signs every inference response statelessly by default (`X-Wireseal-Receipt-Id`, `X-Wireseal-Signature`, `X-Wireseal-Key-Id`).',
      '- Send `X-Wireseal-Persist-Receipt: true` on inference calls to store the receipt for retrieval at `GET /v1/receipts/<rcpt_id>` and compaction into the C2SP Merkle transparency log.',
      '',
      '## CLI Verification (`wireseal-verify`)',
      '```bash',
      'npx wireseal-verify receipt rcpt_01JXYZ... --gateway https://api.wireseal.dev',
      '```',
      '',
      '## What Gets Verified',
      '1. **Ed25519 Signature**: Checked against active public keys at `GET /.well-known/wireseal-jwks.json`.',
      '2. **Model-Match Integrity**: Compares `modelRequested`, `modelServed`, `upstreamModelRequested`, and `upstreamModelReturned` to flag silent upstream model substitutions.',
      '3. **C2SP Merkle Inclusion Proof**: When compacted (`merkleIndex` present), fetches `GET /v1/transparency/checkpoint` and `GET /v1/transparency/tile/...` to verify inclusion against the signed tree root.',
    ].join('\n'),
  },
  'self-hosting': {
    slug: 'self-hosting',
    title: 'Self-Hosting Wireseal Gateway (Cloudflare Workers, Node & Bun)',
    category: 'operations',
    url: 'https://wireseal.dev/guides#self-hosting',
    summary:
      'Deploy your own AGPL-3.0-only Wireseal gateway on Cloudflare Workers or run the standalone Node.js / Bun server with pinned or ephemeral Ed25519 signing keys.',
    keywords: [
      'self-hosting',
      'selfhost',
      'docker',
      'cloudflare workers',
      'wrangler',
      'node',
      'bun',
      'standalone',
      'agpl',
      'ed25519',
      'environment variables',
    ],
    related_endpoints: ['/v1/models', '/v1/transparency/checkpoint', '/v1/transparency/publication'],
    markdown: [
      '# Self-Hosting Wireseal Gateway',
      '',
      '## Standalone Node.js / Bun Runtime',
      '```bash',
      'pnpm --filter @wireseal/gateway build:standalone',
      'PORT=8787 RECEIPT_STORE_DRIVER=memory pnpm --filter @wireseal/gateway start:standalone',
      '```',
      '',
      '## Production Signing & Storage',
      '- Set `WIRESEAL_ED25519_PRIVATE_KEY` (base64 PKCS#8) and `WIRESEAL_ED25519_KEY_ID` to pin a persistent signing identity across restarts.',
      '- On Cloudflare Workers, configure `GATEWAY_KV`, `QUOTA_DO`, `RECEIPTS_D1` / `RECEIPTS_R2`, and `WIRESEAL_BYOK_MASTER_KEY` in `wrangler.jsonc`.',
      '- Verify health via `GET /health` and public JWKS via `GET /.well-known/wireseal-jwks.json`.',
    ].join('\n'),
  },
  'rate-limits': {
    slug: 'rate-limits',
    title: 'Rate Limits, Cooldowns, Quotas & Idempotency',
    category: 'operations',
    url: 'https://wireseal.dev/guides#rate-limits',
    summary:
      'Understand IETF RateLimit-* headers, per-provider 429 cooldown isolation, live account quota visibility via /v1/account/quotas, and Idempotency-Key support on POST routes.',
    keywords: [
      'rate-limits',
      'rate limit',
      'quotas',
      '429',
      'cooldown',
      'retry-after',
      'ratelimit-policy',
      'ratelimit-remaining',
      'idempotency',
      'idempotency-key',
      'rpm',
      'rpd',
      'tpd',
    ],
    related_endpoints: ['/v1/account/quotas', '/v1/chat/completions', '/mcp'],
    markdown: [
      '# Rate Limits, Cooldowns & Idempotency',
      '',
      '## Standard Rate Limit Headers',
      '- API endpoints emit `RateLimit-Policy`, `RateLimit-Limit`, `RateLimit-Remaining`, and `RateLimit-Reset` (plus `Retry-After` on HTTP `429`).',
      '',
      '## Upstream 429 Cooldown Isolation',
      '- When an upstream provider returns `429`, Wireseal tracks per-key cooldowns in the Durable Object coordinator and automatically routes subsequent requests to healthy sibling providers.',
      '- Inspect your live daily request/token usage, cooldowns, and provider-reported rate limits at `GET /v1/account/quotas` or via `wireseal_check_pool_health`.',
      '',
      EXHAUSTION_HELP,
      '## Idempotency-Key Header',
      '- Send `Idempotency-Key: <up to 128 printable ASCII chars>` on `POST` routes; Wireseal validates and echoes the sanitized `Idempotency-Key` response header for client retry correlation.',
    ].join('\n'),
  },
  'ide-setup': {
    slug: 'ide-setup',
    title: 'IDE & Agent Setup (Cursor, Claude Code, Codex, Cline, OpenCode)',
    category: 'integration',
    url: 'https://wireseal.dev/connect',
    summary:
      'Configure OpenAI-compatible, Anthropic-compatible, and MCP clients including Cursor, Claude Code, Codex CLI, Windsurf, Cline, and Vercel AI SDK with Wireseal.',
    keywords: [
      'ide-setup',
      'ide',
      'cursor',
      'claude code',
      'codex',
      'cline',
      'windsurf',
      'opencode',
      'ai sdk',
      'openai sdk',
      'anthropic sdk',
      'base url',
    ],
    related_endpoints: ['/v1/chat/completions', '/v1/messages', '/v1/responses', '/mcp'],
    markdown: [
      '# IDE & Coding Agent Setup',
      '',
      '## OpenAI-Compatible Clients (Cursor, Cline, Codex, OpenCode)',
      '- Base URL: `https://api.wireseal.dev/v1`',
      '- API Key: `wsl_live_...`',
      '- Default coding model: `wireseal/auto-code` (or append `:zdr` / `:never-stop`).',
      '',
      '## Claude Code (Anthropic Messages Protocol)',
      '```bash',
      'export ANTHROPIC_BASE_URL="https://api.wireseal.dev"',
      'export ANTHROPIC_API_KEY="wsl_live_..."',
      '```',
      '',
      '## MCP-Native Clients (Claude Desktop, Cursor, Windsurf, VS Code)',
      '- Product Gateway MCP URL: `https://api.wireseal.dev/mcp` (Streamable HTTP, OAuth 2.1 or `Authorization: Bearer wsl_live_...`).',
      '- Zero-Auth Docs MCP URL: `https://api.wireseal.dev/docs/mcp` (Streamable HTTP, no credentials required).',
    ].join('\n'),
  },
};

const ENDPOINT_DOCS: Readonly<Record<DocumentedEndpointPath, EndpointDocRecord>> = {
  '/v1/models': {
    endpoint: '/v1/models',
    method: 'GET',
    url: 'https://api.wireseal.dev/v1/models',
    summary:
      'List live available Wireseal models and semantic aliases. Unauthenticated calls return the public live catalog; authenticated calls default to usable-only models unless include_unconnected=true is passed.',
    keywords: ['models', 'list', 'catalog', 'usable-only', 'category', 'zdr_only', 'aliases'],
    auth: {
      required: false,
      schemes: ['none', 'bearer', 'x-api-key'],
      notes:
        'Optional. Supply Authorization: Bearer wsl_live_... to filter to models usable with your connected provider keys (or pass connected_only=true, which requires auth).',
    },
    request_headers: [
      {
        name: 'Authorization',
        required: false,
        description: 'Optional Bearer wsl_live_... key for personalized usable-only catalog filtering.',
      },
    ],
    response_headers: [
      { name: 'Content-Type', description: 'application/json; charset=utf-8' },
      { name: 'Vary', description: 'Authorization, x-api-key, X-Provider-Key' },
      { name: 'RateLimit-Limit', description: 'Effective RPM limit for the caller.' },
    ],
    request_schema: {
      type: 'object',
      properties: {
        category: { type: 'string', enum: ['reasoning', 'coding', 'vision', 'fast'] },
        zdr_only: { type: 'boolean' },
        include_media: { type: 'boolean' },
        include_offline: { type: 'boolean' },
        include_unconnected: { type: 'boolean' },
        connected_only: { type: 'boolean' },
      },
    },
    response_schema: {
      type: 'object',
      properties: {
        object: { type: 'string', const: 'list' },
        data: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              object: { type: 'string' },
              owned_by: { type: 'string' },
              category: { type: 'string' },
              x_zdr: { type: 'boolean' },
              live_available: { type: 'boolean' },
              routes: { type: 'array', items: MODEL_ROUTE_SCHEMA },
              context_length: { type: 'integer' },
            },
          },
        },
      },
      required: ['object', 'data'],
    },
    curl_example: 'curl -sS "https://api.wireseal.dev/v1/models?category=coding"',
  },
  '/v1/chat/completions': {
    endpoint: '/v1/chat/completions',
    method: 'POST',
    url: 'https://api.wireseal.dev/v1/chat/completions',
    summary:
      'OpenAI-compatible Chat Completions endpoint with streaming SSE, tool calling, structured outputs, model modifiers (:zdr, :redact, :cache, :online, :never-stop), and Ed25519 cryptographic receipts.',
    keywords: ['chat', 'completions', 'openai', 'streaming', 'sse', 'tools', 'modifiers', 'receipt'],
    auth: {
      required: true,
      schemes: ['bearer'],
      notes: 'Requires Authorization: Bearer wsl_live_... (or optional stateless X-Provider-Key).',
    },
    request_headers: [
      { name: 'Authorization', required: true, description: 'Bearer wsl_live_... API key.' },
      { name: 'Content-Type', required: true, description: 'application/json' },
      {
        name: 'X-Wireseal-Zdr-Only',
        required: false,
        description: 'Set to true to enforce fail-closed Zero-Data-Retention routing.',
      },
      {
        name: 'X-Wireseal-Persist-Receipt',
        required: false,
        description: 'Set to true to persist the Ed25519 receipt for /v1/receipts/:id and Merkle compaction.',
      },
      {
        name: 'Idempotency-Key',
        required: false,
        description: 'Optional client correlation key (max 128 printable ASCII chars), echoed on response.',
      },
    ],
    response_headers: [
      { name: 'X-Wireseal-Receipt-Id', description: 'Unique rcpt_... receipt identifier.' },
      { name: 'X-Wireseal-Signature', description: 'Base64url Ed25519 signature over canonical receipt payload.' },
      { name: 'X-Wireseal-Key-Id', description: 'JWKS key ID used to sign the receipt.' },
      { name: 'X-Wireseal-Model-Served', description: 'Exact canonical model ID that executed inference.' },
      { name: 'X-Wireseal-Upstream-Provider', description: 'Upstream provider that served the request.' },
    ],
    request_schema: {
      type: 'object',
      properties: {
        model: { type: 'string', description: 'Model ID, alias (e.g. wireseal/auto-code), or modifier slug.' },
        messages: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              role: { type: 'string', enum: ['system', 'user', 'assistant', 'tool'] },
              content: { type: 'string' },
            },
            required: ['role', 'content'],
          },
        },
        stream: { type: 'boolean' },
        max_tokens: { type: 'integer' },
        temperature: { type: 'number' },
      },
      required: ['model', 'messages'],
    },
    response_schema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        object: { type: 'string', const: 'chat.completion' },
        model: { type: 'string' },
        choices: { type: 'array', items: { type: 'object' } },
        usage: { type: 'object' },
      },
      required: ['id', 'object', 'model', 'choices'],
    },
    curl_example:
      'curl -sS https://api.wireseal.dev/v1/chat/completions -H "Authorization: Bearer $WIRESEAL_API_KEY" -H "Content-Type: application/json" -H "X-Wireseal-Persist-Receipt: true" -d \'{"model":"wireseal/auto-code:zdr","messages":[{"role":"user","content":"Write a TypeScript binary search."}]}\'',
  },
  '/v1/messages': {
    endpoint: '/v1/messages',
    method: 'POST',
    url: 'https://api.wireseal.dev/v1/messages',
    summary:
      'Anthropic Messages API compatible endpoint (supporting Claude Code and Anthropic SDKs) with streaming SSE translation, tool_use/tool_result blocks, thinking blocks, and Ed25519 receipts.',
    keywords: ['messages', 'anthropic', 'claude', 'claude code', 'x-api-key', 'anthropic-version'],
    auth: {
      required: true,
      schemes: ['x-api-key', 'bearer'],
      notes: 'Requires x-api-key: wsl_live_... or Authorization: Bearer wsl_live_...',
    },
    request_headers: [
      { name: 'x-api-key', required: true, description: 'Wireseal API key (wsl_live_...).' },
      { name: 'anthropic-version', required: true, description: 'Anthropic API version (e.g. 2023-06-01).' },
      { name: 'Content-Type', required: true, description: 'application/json' },
      { name: 'Idempotency-Key', required: false, description: 'Optional client correlation key (<= 128 printable ASCII).' },
    ],
    response_headers: [
      { name: 'X-Wireseal-Receipt-Id', description: 'Unique rcpt_... receipt identifier.' },
      { name: 'X-Wireseal-Signature', description: 'Ed25519 receipt signature.' },
      { name: 'X-Wireseal-Model-Served', description: 'Exact canonical model ID served.' },
    ],
    request_schema: {
      type: 'object',
      properties: {
        model: { type: 'string' },
        max_tokens: { type: 'integer' },
        system: { type: 'string' },
        messages: { type: 'array', items: { type: 'object' } },
        stream: { type: 'boolean' },
      },
      required: ['model', 'max_tokens', 'messages'],
    },
    response_schema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        type: { type: 'string', const: 'message' },
        role: { type: 'string', const: 'assistant' },
        model: { type: 'string' },
        content: { type: 'array', items: { type: 'object' } },
        stop_reason: { type: ['string', 'null'] },
        usage: { type: 'object' },
      },
      required: ['id', 'type', 'role', 'content'],
    },
    curl_example:
      'curl -sS https://api.wireseal.dev/v1/messages -H "x-api-key: $WIRESEAL_API_KEY" -H "anthropic-version: 2023-06-01" -H "Content-Type: application/json" -d \'{"model":"wireseal/auto-code","max_tokens":512,"messages":[{"role":"user","content":"Explain Ed25519 signatures briefly."}]}\'',
  },
  '/v1/responses': {
    endpoint: '/v1/responses',
    method: 'POST',
    url: 'https://api.wireseal.dev/v1/responses',
    summary:
      'OpenAI Responses API endpoint supporting string or structured item input, reasoning effort, function tools, streaming SSE events, and signed Ed25519 receipts.',
    keywords: ['responses', 'openai responses', 'codex', 'input', 'reasoning', 'function_call'],
    auth: {
      required: true,
      schemes: ['bearer'],
      notes: 'Requires Authorization: Bearer wsl_live_...',
    },
    request_headers: [
      { name: 'Authorization', required: true, description: 'Bearer wsl_live_... API key.' },
      { name: 'Content-Type', required: true, description: 'application/json' },
      { name: 'Idempotency-Key', required: false, description: 'Optional client correlation key (<= 128 printable ASCII).' },
    ],
    response_headers: [
      { name: 'X-Wireseal-Receipt-Id', description: 'Unique rcpt_... receipt identifier.' },
      { name: 'X-Wireseal-Signature', description: 'Ed25519 receipt signature.' },
      { name: 'X-Wireseal-Model-Served', description: 'Exact canonical model ID served.' },
    ],
    request_schema: {
      type: 'object',
      properties: {
        model: { type: 'string' },
        input: { description: 'Prompt string or array of structured input items.' },
        instructions: { type: 'string' },
        stream: { type: 'boolean' },
        max_output_tokens: { type: 'integer' },
      },
      required: ['model', 'input'],
    },
    response_schema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        object: { type: 'string', const: 'response' },
        status: { type: 'string' },
        model: { type: 'string' },
        output: { type: 'array', items: { type: 'object' } },
        output_text: { type: 'string' },
      },
      required: ['id', 'object', 'status', 'output'],
    },
    curl_example:
      'curl -sS https://api.wireseal.dev/v1/responses -H "Authorization: Bearer $WIRESEAL_API_KEY" -H "Content-Type: application/json" -d \'{"model":"wireseal/reasoning","input":"Summarize C2SP tlog-tiles in 3 bullets."}\'',
  },
  '/v1/decisions': {
    endpoint: '/v1/decisions',
    method: 'POST',
    url: 'https://api.wireseal.dev/v1/decisions',
    summary:
      'Supply state or input and a nonempty questions map. The answers map contains one validated result per question ID. Supports :zdr, :redact and :cache with Ed25519 receipts.',
    keywords: ['decisions', 'calibrated', 'rubric', 'classification', 'probability', 'scoring', 'system one'],
    auth: {
      required: true,
      schemes: ['bearer'],
      notes: 'Requires Authorization: Bearer wsl_live_... (authenticated before body validation).',
    },
    request_headers: [
      { name: 'Authorization', required: true, description: 'Bearer wsl_live_... API key.' },
      { name: 'Content-Type', required: true, description: 'application/json' },
      { name: 'X-Wireseal-Zdr-Only', required: false, description: 'Require Zero-Data-Retention decision routes.' },
    ],
    response_headers: [
      { name: 'X-Wireseal-Receipt-Id', description: 'Unique rcpt_... receipt identifier.' },
      { name: 'X-Wireseal-Model-Served', description: 'Canonical decision model ID served.' },
      { name: 'X-Wireseal-Cache', description: 'HIT or MISS when :cache is enabled.' },
    ],
    request_schema: decisionRequestSchema,
    response_schema: decisionResponseSchema,
    curl_example:
      'curl -sS https://api.wireseal.dev/v1/decisions -H "Authorization: Bearer $WIRESEAL_API_KEY" -H "Content-Type: application/json" -d \'{"model":"wireseal/decision","state":"PR modifies auth middleware without tests","questions":{"needs_review":{"type":"boolean","question":"Does this PR require security review?"}}}\'',
  },
  '/v1/sandbox': {
    endpoint: '/v1/sandbox',
    method: 'GET',
    url: 'https://api.wireseal.dev/v1/sandbox',
    summary: 'Discover the isolated sandbox, its test API key and deterministic endpoints without using provider quota.',
    keywords: ['sandbox', 'test', 'zero-spend', 'wsl_test_sandbox'],
    auth: { required: false, schemes: [], notes: 'Public sandbox descriptor.' },
    request_headers: [],
    response_headers: [{ name: 'X-Wireseal-Sandbox', description: 'Always true.' }],
    request_schema: { type: 'object', properties: {} },
    response_schema: {
      type: 'object',
      properties: {
        mode: { const: 'sandbox' }, zero_spend: { const: true }, auth_required: { const: false },
        base_url: { type: 'string' }, test_api_key: { type: 'string' }, endpoints: { type: 'object' },
      },
      required: ['mode', 'zero_spend', 'base_url', 'test_api_key', 'endpoints'],
    },
    curl_example: 'curl -sS https://api.wireseal.dev/v1/sandbox',
  },
  '/v1/sandbox/chat/completions': {
    endpoint: '/v1/sandbox/chat/completions',
    method: 'POST',
    url: 'https://api.wireseal.dev/v1/sandbox/chat/completions',
    summary:
      'Deterministic zero-spend OpenAI-compatible sandbox chat completion endpoint requiring no credentials or upstream quota, supporting JSON, SSE streaming, :redact testing, and real Ed25519 receipt signing.',
    keywords: ['sandbox', 'test', 'chat', 'completions', 'zero-spend', 'wsl_test_sandbox', 'ed25519'],
    auth: {
      required: false,
      schemes: ['none', 'bearer'],
      notes: 'Zero auth required. Optionally pass Authorization: Bearer wsl_test_sandbox.',
    },
    request_headers: [
      { name: 'Content-Type', required: true, description: 'application/json' },
      {
        name: 'Authorization',
        required: false,
        description: 'Optional Bearer wsl_test_sandbox test key.',
      },
      {
        name: 'X-Wireseal-Zdr-Only',
        required: false,
        description: 'Optional boolean flag echoed in X-Wireseal-Zdr-Enforced.',
      },
    ],
    response_headers: [
      { name: 'X-Wireseal-Sandbox', description: 'Always true on sandbox responses.' },
      { name: 'X-Wireseal-Receipt-Id', description: 'Signed rcpt_... receipt identifier.' },
      { name: 'X-Wireseal-Signature', description: 'Ed25519 receipt signature over canonical payload.' },
    ],
    request_schema: {
      type: 'object',
      properties: {
        model: { type: 'string', default: 'wireseal/sandbox-echo' },
        messages: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              role: { type: 'string', enum: ['system', 'user', 'assistant', 'tool'] },
              content: { type: 'string' },
            },
            required: ['role', 'content'],
          },
        },
        stream: { type: 'boolean', default: false },
      },
      required: ['messages'],
    },
    response_schema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        object: { type: 'string', const: 'chat.completion' },
        sandbox: { type: 'boolean', const: true },
        model: { type: 'string' },
        choices: { type: 'array', items: { type: 'object' } },
      },
      required: ['id', 'object', 'model', 'choices'],
    },
    curl_example:
      'curl -sS https://api.wireseal.dev/v1/sandbox/chat/completions -H "Authorization: Bearer wsl_test_sandbox" -H "Content-Type: application/json" -d \'{"model":"wireseal/sandbox-echo:zdr","messages":[{"role":"user","content":"Verify Wireseal sandbox"}]}\'',
  },
  '/v1/account/quotas': {
    endpoint: '/v1/account/quotas',
    method: 'GET',
    url: 'https://api.wireseal.dev/v1/account/quotas',
    summary:
      'Inspect today\'s authenticated provider usage, upstream rate limits, cooldowns, offline providers, and pool preferences.',
    keywords: ['account', 'quotas', 'usage', 'cooldowns', 'rate limits', 'telemetry', 'providers'],
    auth: {
      required: true,
      schemes: ['bearer'],
      notes: 'Requires personal Wireseal API key (Authorization: Bearer wsl_live_...). Playground tokens are rejected with 401.',
    },
    request_headers: [
      { name: 'Authorization', required: true, description: 'Bearer wsl_live_... personal API key.' },
    ],
    response_headers: [
      { name: 'Content-Type', description: 'application/json; charset=utf-8' },
      { name: 'Cache-Control', description: 'private, no-store' },
    ],
    request_schema: {
      type: 'object',
      properties: {
        day: { type: 'string', description: 'Optional today UTC date (YYYY-MM-DD).' },
      },
    },
    response_schema: {
      type: 'object',
      properties: {
        day: { type: 'string' },
        available: { type: 'boolean' },
        userId: { type: 'string' },
        activeCooldowns: { type: 'array', items: { type: 'object' } },
        byProvider: { type: 'object', additionalProperties: { type: 'integer' } },
        upstreamRateLimits: { type: 'array', items: { type: 'object' } },
        disabledZeroSignupProviders: { type: 'array', items: { type: 'string' } },
        offlineProviders: { type: 'array', items: { type: 'string' } },
        providerDefaults: { type: 'object', additionalProperties: { type: 'object' } },
      },
    },
    curl_example:
      'curl -sS https://api.wireseal.dev/v1/account/quotas -H "Authorization: Bearer $WIRESEAL_API_KEY"',
  },
  '/v1/transparency/publication': {
    endpoint: '/v1/transparency/publication',
    method: 'GET',
    url: 'https://api.wireseal.dev/v1/transparency/publication',
    summary: 'Check the latest signed tree size and oldest pending receipt. Storage observations do not prove individual inclusion.',
    keywords: ['transparency', 'checkpoint', 'publication', 'pending', 'freshness', 'merkle'],
    auth: { required: false, schemes: ['none'], notes: 'Public log metadata only.' },
    request_headers: [],
    response_headers: [{ name: 'Content-Type', description: 'application/json' }],
    request_schema: { type: 'object', properties: {} },
    response_schema: PUBLICATION_RESPONSE_SCHEMA,
    curl_example: 'curl -sS "https://api.wireseal.dev/v1/transparency/publication"',
  },
  '/v1/transparency/checkpoint': {
    endpoint: '/v1/transparency/checkpoint',
    method: 'GET',
    url: 'https://api.wireseal.dev/v1/transparency/checkpoint',
    summary:
      'Fetch the latest Ed25519-signed C2SP Merkle transparency log checkpoint in canonical text/plain note format (default) or JSON (?format=json) for offline inclusion proof verification.',
    keywords: ['transparency', 'checkpoint', 'merkle', 'c2sp', 'tlog', 'tiles', 'verify', 'audit'],
    auth: {
      required: false,
      schemes: ['none'],
      notes: 'Public zero-auth transparency endpoint.',
    },
    request_headers: [
      {
        name: 'Accept',
        required: false,
        description: 'Defaults to text/plain signed note; send application/json or ?format=json for JSON metadata.',
      },
    ],
    response_headers: [
      { name: 'Content-Type', description: 'text/plain; charset=utf-8 or application/json; charset=utf-8' },
      { name: 'Cache-Control', description: 'public, max-age=30, s-maxage=30' },
      { name: 'Vary', description: 'Accept' },
    ],
    request_schema: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['text', 'json'] },
        origin: { type: 'string', description: 'Optional transparency log origin string.' },
      },
    },
    response_schema: {
      type: 'object',
      properties: {
        origin: { type: 'string' },
        treeSize: { type: 'integer' },
        rootHashBase64: { type: 'string' },
        updatedAt: { type: 'string', format: 'date-time' },
        note: { type: 'string' },
      },
    },
    curl_example: 'curl -sS "https://api.wireseal.dev/v1/transparency/checkpoint?format=json"',
  },
  '/mcp': {
    endpoint: '/mcp',
    method: 'POST',
    url: 'https://api.wireseal.dev/mcp',
    summary:
      `Streamable HTTP MCP supports ${MCP_SUPPORTED_PROTOCOLS.join(', ')}. Discover models, check eligibility with wireseal_can_run, verify receipts, and inspect wireseal_get_live_observatory. Read MCP Apps at ui://wireseal/* and discover the sandbox via GET /v1/sandbox.`,
    keywords: ['mcp', 'json-rpc', 'streamable-http', 'tools/list', 'tools/call', 'initialize', 'oauth'],
    auth: {
      required: false,
      schemes: ['bearer', 'oauth2'],
      notes:
        'Optional for initialize, ping, tools/list, wireseal_list_live_models, wireseal_verify_receipt, wireseal_can_run, and wireseal_get_live_observatory. Required (Bearer wsl_live_... or OAuth 2.1) for account/inference tools; 401 returns RFC 9728 WWW-Authenticate discovery.',
    },
    request_headers: [
      { name: 'Content-Type', required: true, description: 'application/json' },
      {
        name: 'Authorization',
        required: false,
        description: 'Optional Bearer wsl_live_... key or OAuth 2.1 access token.',
      },
    ],
    response_headers: [
      { name: 'Content-Type', description: 'application/json; charset=utf-8' },
      {
        name: 'WWW-Authenticate',
        description: 'Emitted on HTTP 401 with RFC 9728 resource_metadata URL.',
      },
    ],
    request_schema: {
      type: 'object',
      properties: {
        jsonrpc: { type: 'string', const: '2.0' },
        id: { type: ['string', 'number', 'null'] },
        method: { type: 'string', enum: ['initialize', 'ping', 'tools/list', 'tools/call', 'resources/list', 'resources/read'] },
        params: { type: 'object' },
      },
      required: ['jsonrpc', 'method'],
    },
    response_schema: {
      type: 'object',
      properties: {
        jsonrpc: { type: 'string', const: '2.0' },
        id: { type: ['string', 'number', 'null'] },
        result: { type: 'object' },
      },
      required: ['jsonrpc', 'id', 'result'],
    },
    curl_example:
      'curl -sS https://api.wireseal.dev/mcp -H "Content-Type: application/json" -d \'{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\'',
  },
};

export const DOCS_MCP_TOOL_DEFINITIONS = [
  {
    name: 'search_docs',
    description:
      'Use to search Wireseal API documentation, setup guides, model routing modifiers (:zdr, :redact, :cache, :online, :never-stop), OAuth/API-key authentication flows, and wireseal-verify CLI commands by keyword. Returns structured fields including query, total_matches, and ranked results (slug, title, category, url, score, snippet, matched_terms).',
    annotations: {
      title: 'Search Wireseal Docs',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          minLength: 1,
          maxLength: 256,
          pattern: '\\S',
          description:
            'Keyword or phrase to search across Wireseal guides and endpoints (e.g. ":zdr", "wireseal-verify", "cursor setup", "rate limits").',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 10,
          description: 'Maximum number of ranked documentation matches to return (default: 5).',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Normalized search query string.' },
        total_matches: { type: 'integer', description: 'Total matching guides/endpoints found.' },
        results: {
          type: 'array',
          description: 'Ranked list of matching documentation entries.',
          items: {
            type: 'object',
            properties: {
              slug: { type: 'string' },
              title: { type: 'string' },
              category: { type: 'string' },
              url: { type: 'string' },
              score: { type: 'number' },
              snippet: { type: 'string' },
              matched_terms: { type: 'array', items: { type: 'string' } },
            },
            required: ['slug', 'title', 'category', 'url', 'score', 'snippet', 'matched_terms'],
          },
        },
      },
      required: ['query', 'total_matches', 'results'],
    },
  },
  {
    name: 'get_docs_page',
    description:
      'Use to fetch the full, authoritative Wireseal documentation guide for a specific topic slug (overview, authentication, models, modifiers, mcp, verification, self-hosting, rate-limits, or ide-setup). Returns structured fields including slug, title, category, url, summary, markdown, related_endpoints, and available_topics.',
    annotations: {
      title: 'Get Wireseal Documentation Page',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {
        topic: {
          type: 'string',
          enum: [...DOCS_TOPICS],
          description: 'Documentation topic slug to retrieve.',
        },
      },
      required: ['topic'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string' },
        title: { type: 'string' },
        category: { type: 'string' },
        url: { type: 'string' },
        summary: { type: 'string' },
        markdown: { type: 'string' },
        related_endpoints: { type: 'array', items: { type: 'string' } },
        available_topics: { type: 'array', items: { type: 'string' } },
      },
      required: [
        'slug',
        'title',
        'category',
        'url',
        'summary',
        'markdown',
        'related_endpoints',
        'available_topics',
      ],
    },
  },
  {
    name: 'get_endpoint',
    description:
      'Use when integrating with or debugging a Wireseal REST or MCP endpoint to inspect its HTTP method, authentication schemes, required and optional headers, request/response JSON schemas, and a copy-paste curl example. Supports /v1/models, /v1/chat/completions, /v1/messages, /v1/responses, /v1/decisions, /v1/account/quotas, /v1/transparency/checkpoint, /v1/transparency/publication, and /mcp.',
    annotations: {
      title: 'Get Wireseal Endpoint Spec',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {
        endpoint: {
          type: 'string',
          enum: [...DOCUMENTED_ENDPOINTS],
          description: 'Exact Wireseal REST or MCP endpoint path.',
        },
      },
      required: ['endpoint'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        endpoint: { type: 'string' },
        method: { type: 'string' },
        url: { type: 'string' },
        summary: { type: 'string' },
        auth: {
          type: 'object',
          properties: {
            required: { type: 'boolean' },
            schemes: { type: 'array', items: { type: 'string' } },
            notes: { type: 'string' },
          },
          required: ['required', 'schemes', 'notes'],
        },
        request_headers: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              required: { type: 'boolean' },
              description: { type: 'string' },
            },
            required: ['name', 'required', 'description'],
          },
        },
        response_headers: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              description: { type: 'string' },
            },
            required: ['name', 'description'],
          },
        },
        request_schema: { type: 'object' },
        response_schema: { type: 'object' },
        curl_example: { type: 'string' },
        supported_endpoints: { type: 'array', items: { type: 'string' } },
      },
      required: [
        'endpoint',
        'method',
        'url',
        'summary',
        'auth',
        'request_headers',
        'response_headers',
        'request_schema',
        'response_schema',
        'curl_example',
        'supported_endpoints',
      ],
    },
  },
  {
    name: 'list_free_models',
    description:
      'Use without authentication to inspect the live zero-card recurring $0.00 Wireseal model catalog and semantic aliases filtered by category or Zero-Data-Retention (:zdr), backed by live KV provider health snapshots and interactive SEP-1865 Model Picker UI.',
    annotations: {
      title: 'List Live Free Models',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: buildMcpAppToolMeta(MCP_APP_URIS.MODEL_PICKER),
    inputSchema: PUBLIC_LIST_MODELS_INPUT_SCHEMA,
    outputSchema: PUBLIC_LIST_MODELS_OUTPUT_SCHEMA,
  },
  {
    name: 'verify_receipt',
    description:
      'Use without authentication to cryptographically verify any Wireseal receipt ID (rcpt_...) against active Ed25519 JWKS, model-match silent-swap detection, and RFC 6962 C2SP Merkle inclusion proofs with an interactive SEP-1865 Receipt Verifier card.',
    annotations: {
      title: 'Verify Ed25519 Receipt',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: buildMcpAppToolMeta(MCP_APP_URIS.RECEIPT_VERIFIER),
    inputSchema: VERIFY_RECEIPT_INPUT_SCHEMA,
    outputSchema: VERIFY_RECEIPT_OUTPUT_SCHEMA,
  },
  {
    name: 'get_live_observatory',
    description:
      'Use without authentication to inspect live 24-hour provider health, p50 TTFT, throughput, success and 429 rates, and silent-swap integrity alerts across Wireseal zero-card AI providers with an interactive SEP-1865 Live Observatory UI.',
    annotations: {
      title: 'Get Live Provider Observatory',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: buildMcpAppToolMeta(MCP_APP_URIS.LIVE_OBSERVATORY),
    inputSchema: LIVE_OBSERVATORY_INPUT_SCHEMA,
    outputSchema: LIVE_OBSERVATORY_OUTPUT_SCHEMA,
  },
  WIRESEAL_CAN_RUN_TOOL_DEFINITION,
] as const;

export const DOCS_MCP_RESOURCE_DEFINITIONS = [
  ...DOCS_TOPICS.map((slug) => ({
    uri: `wireseal://docs/${slug}`,
    name: `docs-${slug}`,
    title: DOCS_PAGES[slug].title,
    description: DOCS_PAGES[slug].summary,
    mimeType: 'text/markdown',
  })),
  ...MCP_APP_RESOURCE_DEFINITIONS,
];

export function buildDocsMcpServerCard(options?: McpServerCardOriginOptions) {
  const origin = options?.origin ?? DEFAULT_GATEWAY_ORIGIN;
  const webOrigin = options?.webOrigin ?? DEFAULT_WEB_ORIGIN;
  return {
    _meta: MCP_DISCOVERY_META,
    $schema: MCP_SERVER_CARD_SCHEMA_URL,
    name: DOCS_MCP_SERVER_NAME,
    title: DOCS_MCP_SERVER_TITLE,
    description: DOCS_MCP_DESCRIPTION,
    version: DOCS_MCP_SERVER_VERSION,
    protocolVersion: DOCS_MCP_PROTOCOL_VERSION,
    websiteUrl: webOrigin,
    documentationUrl: `${webOrigin}/guides`,
    icons: buildMcpServerIcons(webOrigin),
    serverInfo: {
      name: DOCS_MCP_SERVER_NAME,
      title: DOCS_MCP_SERVER_TITLE,
      version: DOCS_MCP_SERVER_VERSION,
    },
    instructions: DOCS_MCP_INSTRUCTIONS,
    transport: {
      type: 'streamable-http',
      endpoint: `${origin}/docs/mcp`,
    },
    remotes: [
      {
        type: 'streamable-http',
        supportedProtocolVersions: [...MCP_SUPPORTED_PROTOCOLS],
        url: `${origin}/docs/mcp`,
      },
    ],
    capabilities: {
      tools: { listChanged: false },
      resources: { subscribe: false, listChanged: false },
      extensions: MCP_APP_EXTENSION_CAPABILITY,
    },
    resources: DOCS_MCP_RESOURCE_DEFINITIONS,
    authentication: {
      schemes: ['none'],
      optionalForDiscovery: true,
    },
    tools: DOCS_MCP_TOOL_DEFINITIONS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      outputSchema: t.outputSchema,
      annotations: t.annotations,
      ...('_meta' in t ? { _meta: t._meta } : {}),
    })),
  };
}

type JsonRpcId = string | number | null | undefined;

const JsonRpcErrorSchema = z.object({ code: z.number().int(), message: z.string() });

export interface McpRequest {
  readonly id: string | number;
  readonly method: string;
  readonly params?: unknown;
}

const SUPPORTED_MCP_PROTOCOL_SET = new Set<string>(MCP_SUPPORTED_PROTOCOLS);

export function negotiateMcpProtocolVersion(
  requestedVersion?: unknown,
  headerVersion?: string | null,
): string {
  const candidate =
    typeof requestedVersion === 'string' && requestedVersion.trim().length > 0
      ? requestedVersion.trim()
      : typeof headerVersion === 'string' && headerVersion.trim().length > 0
        ? headerVersion.trim()
        : '';
  if (candidate && SUPPORTED_MCP_PROTOCOL_SET.has(candidate)) {
    return candidate;
  }
  return MCP_PROTOCOL;
}

export function extractMcpTargetName(request: McpRequest): string | null {
  if (!request.params || typeof request.params !== 'object' || Array.isArray(request.params)) {
    return null;
  }
  const params = request.params as Record<string, unknown>;
  if (request.method === 'tools/call' && typeof params.name === 'string' && params.name.trim()) {
    return params.name.trim();
  }
  if (request.method === 'resources/read' && typeof params.uri === 'string' && params.uri.trim()) {
    return params.uri.trim();
  }
  return null;
}

export function validateStatelessMcpNotificationHeaders(
  c: Context<AppEnv>,
  notification: { readonly method: string; readonly params?: unknown },
): Response | null {
  const headerMethod = c.req.header('mcp-method')?.trim();
  if (headerMethod && headerMethod !== notification.method) {
    return jsonRpcError(
      null,
      -32600,
      `Mcp-Method header "${headerMethod}" does not match JSON-RPC notification method "${notification.method}".`,
      400,
    );
  }
  const headerName = c.req.header('mcp-name')?.trim();
  if (headerName) {
    const targetName = extractMcpTargetName({
      id: 0,
      method: notification.method,
      params: notification.params,
    });
    if (!targetName || headerName !== targetName) {
      return jsonRpcError(
        null,
        -32600,
        `Mcp-Name header "${headerName}" does not match JSON-RPC notification target name.`,
        400,
      );
    }
  }
  return null;
}

export function validateStatelessMcpRequestHeaders(
  c: Context<AppEnv>,
  request: McpRequest,
): Response | null {
  const headerMethod = c.req.header('mcp-method')?.trim();
  if (headerMethod && headerMethod !== request.method) {
    return jsonRpcError(
      request.id,
      -32600,
      `Mcp-Method header "${headerMethod}" does not match JSON-RPC method "${request.method}".`,
      400,
    );
  }
  const headerName = c.req.header('mcp-name')?.trim();
  if (headerName) {
    const targetName = extractMcpTargetName(request);
    if (!targetName || headerName !== targetName) {
      return jsonRpcError(
        request.id,
        -32600,
        `Mcp-Name header "${headerName}" does not match JSON-RPC target name.`,
        400,
      );
    }
  }
  return null;
}

export function attachStatelessMcpResponseHeaders(
  c: Context<AppEnv>,
  request: McpRequest,
  response: Response,
): Response {
  const headers = new Headers(response.headers);
  headers.set('Mcp-Method', request.method);
  const targetName = extractMcpTargetName(request);
  if (targetName) {
    headers.set('Mcp-Name', targetName);
  }
  const negotiatedVersion =
    request.method === 'server/discover'
      ? MCP_STATELESS_PROTOCOL
      : negotiateMcpProtocolVersion(
          request.params && typeof request.params === 'object' && !Array.isArray(request.params)
            ? (request.params as Record<string, unknown>).protocolVersion
            : undefined,
          c.req.header('mcp-protocol-version'),
        );
  headers.set('MCP-Protocol-Version', negotiatedVersion);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// Both stateless servers accept responses and notifications without replying.
// Keep the dispatch boundary per item so an exception cannot discard a batch.
export async function dispatchMcpEnvelope(
  item: unknown,
  inBatch: boolean,
  dispatch: (request: McpRequest) => Response | Promise<Response>,
  validateNotification?: (notification: {
    readonly method: string;
    readonly params?: unknown;
  }) => Response | null,
): Promise<Response> {
  const invalid = (id: JsonRpcId = null) => jsonRpcError(id, -32600, 'Invalid JSON-RPC request.', 400);
  if (!item || typeof item !== 'object' || Array.isArray(item)) return invalid();
  const rpc = item as Record<string, unknown>;
  if (rpc.jsonrpc !== '2.0') return invalid();
  const id = typeof rpc.id === 'string' || (typeof rpc.id === 'number' && Number.isFinite(rpc.id))
    ? rpc.id : null;

  if (!('method' in rpc)) {
    const hasResponseId = id !== null || rpc.id === null;
    const hasOneOutcome = ('result' in rpc) !== ('error' in rpc);
    if (!hasResponseId || 'params' in rpc || !hasOneOutcome) {
      return invalid(id);
    }
    if ('error' in rpc && !JsonRpcErrorSchema.safeParse(rpc.error).success) {
      return invalid(id);
    }
    return new Response(null, { status: 202 });
  }

  const { method, params } = rpc;
  if (
    typeof method !== 'string' || !method || 'result' in rpc || 'error' in rpc ||
    ('params' in rpc && (params === null || typeof params !== 'object')) ||
    (inBatch && method === 'initialize')
  ) {
    return invalid(id);
  }
  if (!('id' in rpc)) {
    if (validateNotification) {
      const mismatch = validateNotification({ method, params });
      if (mismatch) return mismatch;
    }
    return new Response(null, { status: 202 });
  }
  if (id === null) return invalid();
  try {
    return await dispatch({ id, method, params });
  } catch {
    return jsonRpcError(id, -32603, 'Internal error.');
  }
}

const ToolsCallParamsSchema = z.object({
  name: z.string().min(1),
  arguments: z.record(z.string(), z.unknown()).optional().default({}),
});

const SearchDocsArgsSchema = z.strictObject({
  query: z.string().max(256).trim().min(1),
  limit: z.number().int().min(1).max(10).optional().default(5),
});

const GetDocsPageArgsSchema = z.strictObject({
  topic: z.enum(DOCS_TOPICS),
});

const GetEndpointArgsSchema = z.strictObject({
  endpoint: z.enum(DOCUMENTED_ENDPOINTS),
});

export function acceptsMcpEventStream(accept: string | undefined): boolean {
  return (accept ?? '').toLowerCase().split(',').some((range) => {
    const [type, ...params] = range.split(';').map((part) => part.trim());
    if (type !== 'text/event-stream') return false;
    const quality = params.find((part) => /^q\s*=/.test(part));
    return quality === undefined || Number(quality.split('=')[1]) > 0;
  });
}

function jsonRpcResult(id: JsonRpcId, result: unknown): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      id: id ?? null,
      result,
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    },
  );
}

function jsonRpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  status: 200 | 400 | 413 = 200,
  data?: unknown,
): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      id: id ?? null,
      error: {
        code,
        message,
        ...(data !== undefined ? { data } : {}),
      },
    }),
    {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    },
  );
}

function docsToolPayload(payload: Record<string, unknown>, isError = false) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
    structuredContent: payload,
    isError,
  };
}

function runDocsSearch(query: string, limit: number) {
  const normalizedQuery = query.trim().toLowerCase();
  const terms = Array.from(
    new Set(
      normalizedQuery
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0),
    ),
  );

  interface SearchResultEntry {
    readonly slug: string;
    readonly title: string;
    readonly category: string;
    readonly url: string;
    readonly score: number;
    readonly snippet: string;
    readonly matched_terms: readonly string[];
  }

  const scored: SearchResultEntry[] = [];

  for (const page of Object.values(DOCS_PAGES)) {
    const titleLower = page.title.toLowerCase();
    const summaryLower = page.summary.toLowerCase();
    const markdownLower = page.markdown.toLowerCase();
    const slugLower = page.slug.toLowerCase();
    const keywordSet = page.keywords.map((k) => k.toLowerCase());

    let score = 0;
    const matched = new Set<string>();

    if (slugLower === normalizedQuery || keywordSet.includes(normalizedQuery)) {
      score += 20;
      matched.add(normalizedQuery);
    }
    if (titleLower.includes(normalizedQuery)) {
      score += 12;
      matched.add(normalizedQuery);
    }
    if (markdownLower.includes(normalizedQuery)) {
      score += 6;
      matched.add(normalizedQuery);
    }

    for (const term of terms) {
      let termHit = false;
      if (slugLower.includes(term)) {
        score += 8;
        termHit = true;
      }
      if (keywordSet.some((k) => k === term || k.includes(term))) {
        score += 7;
        termHit = true;
      }
      if (titleLower.includes(term)) {
        score += 5;
        termHit = true;
      }
      if (summaryLower.includes(term)) {
        score += 3;
        termHit = true;
      }
      if (markdownLower.includes(term)) {
        score += 2;
        termHit = true;
      }
      if (termHit) matched.add(term);
    }

    if (score > 0) {
      scored.push({
        slug: page.slug,
        title: page.title,
        category: page.category,
        url: page.url,
        score,
        snippet: page.summary,
        matched_terms: Array.from(matched),
      });
    }
  }

  for (const ep of Object.values(ENDPOINT_DOCS)) {
    const epLower = ep.endpoint.toLowerCase();
    const summaryLower = ep.summary.toLowerCase();
    const keywordSet = ep.keywords.map((k) => k.toLowerCase());
    let score = 0;
    const matched = new Set<string>();

    if (epLower === normalizedQuery || epLower.includes(normalizedQuery)) {
      score += 18;
      matched.add(normalizedQuery);
    }
    for (const term of terms) {
      let termHit = false;
      if (epLower.includes(term)) {
        score += 8;
        termHit = true;
      }
      if (keywordSet.some((k) => k === term || k.includes(term))) {
        score += 5;
        termHit = true;
      }
      if (summaryLower.includes(term)) {
        score += 2;
        termHit = true;
      }
      if (termHit) matched.add(term);
    }

    if (score > 0) {
      scored.push({
        slug: `endpoint:${ep.endpoint}`,
        title: `${ep.method} ${ep.endpoint}`,
        category: 'endpoint',
        url: ep.url,
        score,
        snippet: ep.summary,
        matched_terms: Array.from(matched),
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug));

  return {
    query: query.trim(),
    total_matches: scored.length,
    results: scored.slice(0, limit),
  };
}

async function dispatchSingleDocsJsonRpc(c: Context<AppEnv>, request: McpRequest): Promise<Response> {
  const headerMismatch = validateStatelessMcpRequestHeaders(c, request);
  if (headerMismatch) return headerMismatch;
  const { id, method, params } = request;
  const respond = (res: Response) => attachStatelessMcpResponseHeaders(c, request, res);

  switch (method) {
    case 'server/discover': {
      const origin = getRequestOrigin(c);
      const webOrigin = resolveWebOriginForOAuth(origin, c.env);
      return respond(
        jsonRpcResult(id, {
          protocolVersion: MCP_STATELESS_PROTOCOL,
          supportedProtocolVersions: [...MCP_SUPPORTED_PROTOCOLS],
          stateless: true,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            extensions: MCP_APP_EXTENSION_CAPABILITY,
          },
          mcpApps: MCP_APP_DISCOVERY_DESCRIPTOR,
          serverInfo: {
            name: DOCS_MCP_SERVER_NAME,
            title: DOCS_MCP_SERVER_TITLE,
            version: DOCS_MCP_SERVER_VERSION,
            websiteUrl: webOrigin,
            icons: buildMcpServerIcons(webOrigin),
          },
          instructions: DOCS_MCP_INSTRUCTIONS,
          cache: {
            ttlMs: 300_000,
            cacheScope: 'public',
          },
        }),
      );
    }

    case 'initialize': {
      const origin = getRequestOrigin(c);
      const webOrigin = resolveWebOriginForOAuth(origin, c.env);
      const requestedVersion =
        params && typeof params === 'object' && !Array.isArray(params)
          ? (params as Record<string, unknown>).protocolVersion
          : undefined;
      return respond(
        jsonRpcResult(id, {
          protocolVersion: negotiateMcpProtocolVersion(
            requestedVersion,
            c.req.header('mcp-protocol-version'),
          ),
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            extensions: MCP_APP_EXTENSION_CAPABILITY,
          },
          serverInfo: {
            name: DOCS_MCP_SERVER_NAME,
            title: DOCS_MCP_SERVER_TITLE,
            version: DOCS_MCP_SERVER_VERSION,
            websiteUrl: webOrigin,
            icons: buildMcpServerIcons(webOrigin),
          },
          instructions: DOCS_MCP_INSTRUCTIONS,
        }),
      );
    }

    case 'ping': {
      return respond(jsonRpcResult(id, {}));
    }

    case 'resources/list': {
      return respond(
        jsonRpcResult(id, {
          resources: DOCS_MCP_RESOURCE_DEFINITIONS,
        }),
      );
    }

    case 'resources/read': {
      const uri =
        params && typeof params === 'object' && 'uri' in params && typeof (params as { uri?: unknown }).uri === 'string'
          ? (params as { uri: string }).uri.trim()
          : '';
      const origin = getRequestOrigin(c);
      const webOrigin = resolveWebOriginForOAuth(origin, c.env);
      const appResource = readMcpAppResource(uri, {
        gatewayOrigin: origin,
        webOrigin,
        toolNames: {
          listModels: 'list_free_models',
          verifyReceipt: 'verify_receipt',
          liveObservatory: 'get_live_observatory',
        },
      });
      if (appResource) {
        return respond(
          jsonRpcResult(id, {
            contents: [appResource],
          }),
        );
      }
      if (!uri.startsWith('wireseal://docs/')) {
        return respond(jsonRpcError(id, -32002, `Resource "${uri}" not found.`, 200, { uri }));
      }
      const slug = uri.slice('wireseal://docs/'.length) as DocsTopicSlug;
      const page = Object.prototype.hasOwnProperty.call(DOCS_PAGES, slug) ? DOCS_PAGES[slug] : null;
      if (!page) {
        return respond(jsonRpcError(id, -32002, `Resource "${uri}" not found.`, 200, { uri }));
      }
      return respond(
        jsonRpcResult(id, {
          contents: [
            {
              uri,
              mimeType: 'text/markdown',
              text: page.markdown,
            },
          ],
        }),
      );
    }

    case 'tools/list': {
      return respond(
        jsonRpcResult(id, {
          tools: DOCS_MCP_TOOL_DEFINITIONS,
        }),
      );
    }

    case 'tools/call': {
      const toolParams = ToolsCallParamsSchema.safeParse(params);
      if (!toolParams.success) {
        return respond(
          jsonRpcError(
            id,
            -32602,
            'Invalid params: expected { name: string, arguments?: object }.',
            200,
          ),
        );
      }

      const { name, arguments: toolArgs } = toolParams.data;
      switch (name) {
        case 'search_docs': {
          const args = SearchDocsArgsSchema.safeParse(toolArgs);
          if (!args.success) {
            return respond(
              jsonRpcError(
                id,
                -32602,
                `Invalid arguments: ${args.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
                200,
              ),
            );
          }
          return respond(
            jsonRpcResult(
              id,
              docsToolPayload(runDocsSearch(args.data.query, args.data.limit)),
            ),
          );
        }

        case 'get_docs_page': {
          const args = GetDocsPageArgsSchema.safeParse(toolArgs);
          if (!args.success) {
            return respond(
              jsonRpcError(
                id,
                -32602,
                `Invalid topic. Expected one of: ${DOCS_TOPICS.join(', ')}.`,
                200,
              ),
            );
          }
          const page = DOCS_PAGES[args.data.topic];
          return respond(
            jsonRpcResult(
              id,
              docsToolPayload({
                slug: page.slug,
                title: page.title,
                category: page.category,
                url: page.url,
                summary: page.summary,
                markdown: page.markdown,
                related_endpoints: [...page.related_endpoints],
                available_topics: [...DOCS_TOPICS],
              }),
            ),
          );
        }

        case 'get_endpoint': {
          const args = GetEndpointArgsSchema.safeParse(toolArgs);
          if (!args.success) {
            return respond(
              jsonRpcError(
                id,
                -32602,
                `Invalid endpoint. Expected one of: ${DOCUMENTED_ENDPOINTS.join(', ')}.`,
                200,
              ),
            );
          }
          const ep = ENDPOINT_DOCS[args.data.endpoint];
          return respond(
            jsonRpcResult(
              id,
              docsToolPayload({
                endpoint: ep.endpoint,
                method: ep.method,
                url: ep.url,
                summary: ep.summary,
                auth: {
                  required: ep.auth.required,
                  schemes: [...ep.auth.schemes],
                  notes: ep.auth.notes,
                },
                request_headers: ep.request_headers.map((h) => ({ ...h })),
                response_headers: ep.response_headers.map((h) => ({ ...h })),
                request_schema: ep.request_schema,
                response_schema: ep.response_schema,
                curl_example: ep.curl_example,
                supported_endpoints: [...DOCUMENTED_ENDPOINTS],
              }),
            ),
          );
        }

        case 'list_free_models': {
          const args = PublicListModelsArgsSchema.safeParse(toolArgs);
          if (!args.success) {
            return respond(
              jsonRpcError(
                id,
                -32602,
                `Invalid arguments: ${args.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
                200,
              ),
            );
          }
          const payload = await executeListPublicFreeModels(c, args.data);
          return respond(jsonRpcResult(id, docsToolPayload(payload)));
        }

        case 'verify_receipt': {
          const args = VerifyReceiptArgsSchema.safeParse(toolArgs);
          if (!args.success) {
            return respond(
              jsonRpcError(id, -32602, 'Invalid arguments: receipt_id is required.', 200),
            );
          }
          const verified = await executeVerifyReceiptLookup(c, args.data.receipt_id);
          return respond(jsonRpcResult(id, docsToolPayload(verified.payload, !verified.ok)));
        }

        case 'get_live_observatory': {
          const args = LiveObservatoryArgsSchema.safeParse(toolArgs);
          if (!args.success) {
            return respond(
              jsonRpcError(
                id,
                -32602,
                `Invalid arguments: ${args.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
                200,
              ),
            );
          }
          const snapshot = await executeGetLiveObservatory(c, args.data);
          return respond(jsonRpcResult(id, docsToolPayload(snapshot)));
        }

        case 'wireseal_can_run': {
          const args = CanRunArgsSchema.safeParse(toolArgs);
          if (!args.success) {
            return respond(
              jsonRpcError(
                id,
                -32602,
                `Invalid arguments: ${args.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
                200,
              ),
            );
          }
          const decision = await executeWiresealCanRun(c, args.data);
          return respond(jsonRpcResult(id, docsToolPayload(decision)));
        }

        default:
          return respond(jsonRpcError(id, -32602, `Unknown Docs MCP tool "${name}".`, 200));
      }
    }

    default:
      return respond(jsonRpcError(id, -32601, `Method "${method}" not found.`, 200));
  }
}

function handleDocsMcpServerCard(c: Context<AppEnv>): Response {
  const origin = getRequestOrigin(c);
  const webOrigin = resolveWebOriginForOAuth(origin, c.env);
  return new Response(JSON.stringify(buildDocsMcpServerCard({ origin, webOrigin })), {
    status: 200,
    headers: {
      'Content-Type': 'application/mcp-server-card+json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}

export const docsMcpRoute = new Hono<AppEnv>()
  .get('/docs/mcp/server-card', handleDocsMcpServerCard)
  .get('/docs/mcp', (c) => {
    if (acceptsMcpEventStream(c.req.header('accept'))) {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32000,
            message:
              'Method Not Allowed: stateless Docs MCP server does not support GET SSE streams. Use POST /docs/mcp.',
          },
        }),
        {
          status: 405,
          headers: {
            Allow: 'POST, OPTIONS',
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            Vary: 'Accept',
          },
        },
      );
    }

    const origin = getRequestOrigin(c);
    return c.json(
      {
        ok: true,
        name: DOCS_MCP_SERVER_NAME,
        title: DOCS_MCP_SERVER_TITLE,
        version: DOCS_MCP_SERVER_VERSION,
        protocolVersion: DOCS_MCP_PROTOCOL_VERSION,
        transport: 'streamable-http',
        endpoint: '/docs/mcp',
        serverCard: `${origin}/docs/mcp/server-card`,
        authentication: {
          schemes: ['none'],
          optionalForDiscovery: true,
        },
        instructions: DOCS_MCP_INSTRUCTIONS,
        mcpApps: MCP_APP_DISCOVERY_DESCRIPTOR,
        tools: DOCS_MCP_TOOL_DEFINITIONS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          outputSchema: t.outputSchema,
          annotations: t.annotations,
          ...('_meta' in t ? { _meta: t._meta } : {}),
        })),
      },
      200,
      {
        'Cache-Control': 'public, max-age=300',
        Vary: 'Accept',
      },
    );
  })
  .delete('/docs/mcp', () => {
    return new Response(null, {
      status: 204,
      headers: {
        'Cache-Control': 'no-store',
      },
    });
  })
  .post('/docs/mcp', async (c) => {
    const bodyResult = await readBoundedRequestText(c);
    if (!bodyResult.ok) {
      if (bodyResult.reason === 'too_large') {
        return jsonRpcError(
          null,
          -32600,
          'Request body exceeds maximum 8 MiB limit.',
          413,
          { code: 'payload_too_large' },
        );
      }
      return jsonRpcError(null, -32700, 'Parse error: failed to read request body.', 400);
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(bodyResult.text);
    } catch {
      return jsonRpcError(null, -32700, 'Parse error: request body must be valid JSON.', 400);
    }

    if (Array.isArray(rawJson)) {
      if (rawJson.length === 0) {
        return jsonRpcError(null, -32600, 'Invalid Request: batch array must not be empty.', 400);
      }
      if (rawJson.length > MAX_DOCS_MCP_BATCH_SIZE) {
        return jsonRpcError(
          null,
          -32600,
          `Invalid Request: batch size exceeds maximum of ${MAX_DOCS_MCP_BATCH_SIZE}.`,
          400,
        );
      }
      const batchResponses: unknown[] = [];
      const validateNotif = (notification: { readonly method: string; readonly params?: unknown }) =>
        validateStatelessMcpNotificationHeaders(c, notification);
      for (const item of rawJson) {
        const res = await dispatchMcpEnvelope(
          item,
          true,
          (request) => dispatchSingleDocsJsonRpc(c, request),
          validateNotif,
        );
        if (res.status === 202) continue;
        batchResponses.push(await res.json());
      }
      if (batchResponses.length === 0) {
        return new Response(null, { status: 202 });
      }
      return new Response(JSON.stringify(batchResponses), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    return dispatchMcpEnvelope(
      rawJson,
      false,
      (request) => dispatchSingleDocsJsonRpc(c, request),
      (notification) => validateStatelessMcpNotificationHeaders(c, notification),
    );
  });
