// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import {
  ALL_MODELS,
  MAX_ACTIVE_KEYS_PER_USER,
  MAX_KEYS_MINTED_PER_HOUR,
  MAX_COMBO_STEPS,
  SEMANTIC_ALIASES,
} from '@wireseal/shared/models';
import { ARENA_BENCHMARK_META } from '@wireseal/shared/arena-benchmarks';
import { MEDIA_MODELS, MEDIA_SEMANTIC_ALIASES, type MediaModality } from '@wireseal/shared/media-models';
import {
  ACCOUNT_HELP, CATALOG, CATALOG_SUMMARY, EXHAUSTION_HELP, GATEWAY_VERSION,
  KEY_LIMITS, MCP_PROTOCOL, MODEL_ROUTE_SCHEMA, PUBLICATION_RESPONSE_SCHEMA, ROUTING_HELP,
} from '@wireseal/shared/discovery';
import { EXHAUSTED_PROVIDER_KINDS, WIRESEAL_HEADERS } from '@wireseal/shared/header-constants';
import { mcpAuthorizationCode, resolvePublicPortalUrls } from '@/lib/ard-catalog';

const ALL_WIRESEAL_RESPONSE_HEADER_NAMES = [
  WIRESEAL_HEADERS.RECEIPT_ID,
  WIRESEAL_HEADERS.MODEL_REQUESTED,
  WIRESEAL_HEADERS.MODEL_SERVED,
  WIRESEAL_HEADERS.UPSTREAM_PROVIDER,
  WIRESEAL_HEADERS.UPSTREAM_REQUEST_ID,
  WIRESEAL_HEADERS.PROOF_TIER,
  WIRESEAL_HEADERS.QUOTA_SOURCE,
  WIRESEAL_HEADERS.SIGNATURE,
  WIRESEAL_HEADERS.FAILOVER_COUNT,
  WIRESEAL_HEADERS.ATTEMPTED_PROVIDERS,
  WIRESEAL_HEADERS.ZDR_ENFORCED,
  WIRESEAL_HEADERS.TOOL_SAFETY,
  WIRESEAL_HEADERS.SILENT_SWAP,
  WIRESEAL_HEADERS.MAPPED_FROM,
  WIRESEAL_HEADERS.ROUTE_TIER,
  WIRESEAL_HEADERS.ROUTE_REASON,
  WIRESEAL_HEADERS.QUEUED_MS,
  WIRESEAL_HEADERS.HEDGED,
  WIRESEAL_HEADERS.HEDGE_DELAY_MS,
  WIRESEAL_HEADERS.FAILOVER_REASON,
  WIRESEAL_HEADERS.NEVER_STOP_ACTIVE,
  WIRESEAL_HEADERS.CACHE,
  WIRESEAL_HEADERS.CACHE_READ_TOKENS,
  WIRESEAL_HEADERS.REDACTED_COUNT,
  WIRESEAL_HEADERS.COMPACTED_CHARS,
  WIRESEAL_HEADERS.COMPACTED_RATIO,
  WIRESEAL_HEADERS.WEB_SEARCH,
  WIRESEAL_HEADERS.WEB_SOURCES,
  WIRESEAL_HEADERS.WEB_CITATIONS,
  WIRESEAL_HEADERS.STRUCTURED_OUTPUT,
  'X-Wireseal-Compat-Fallback',
  WIRESEAL_HEADERS.RECEIPT_PERSISTED,
  WIRESEAL_HEADERS.RECEIPT_PERSISTENCE,
] as const;

const MEDIA_WIRESEAL_RESPONSE_HEADER_NAMES = [
  WIRESEAL_HEADERS.RECEIPT_ID,
  WIRESEAL_HEADERS.MODEL_REQUESTED,
  WIRESEAL_HEADERS.MODEL_SERVED,
  WIRESEAL_HEADERS.UPSTREAM_PROVIDER,
  WIRESEAL_HEADERS.UPSTREAM_REQUEST_ID,
  WIRESEAL_HEADERS.PROOF_TIER,
  WIRESEAL_HEADERS.QUOTA_SOURCE,
  WIRESEAL_HEADERS.SIGNATURE,
  WIRESEAL_HEADERS.FAILOVER_COUNT,
  WIRESEAL_HEADERS.ATTEMPTED_PROVIDERS,
  WIRESEAL_HEADERS.ZDR_ENFORCED,
  WIRESEAL_HEADERS.SILENT_SWAP,
  WIRESEAL_HEADERS.FAILOVER_REASON,
  WIRESEAL_HEADERS.CACHE,
  WIRESEAL_HEADERS.REDACTED_COUNT,
  WIRESEAL_HEADERS.RECEIPT_PERSISTED,
  WIRESEAL_HEADERS.RECEIPT_PERSISTENCE,
] as const;

const OPENAPI_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
  'Cross-Origin-Resource-Policy': 'cross-origin',
} as const;

const OPENAPI_HTTP_METHODS = new Set([
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace',
]);

function buildHeaderRefs(names: readonly string[]): Record<string, { readonly $ref: string }> {
  const out: Record<string, { readonly $ref: string }> = {};
  for (const name of names) {
    out[name] = { $ref: `#/components/headers/${name}` };
  }
  return out;
}

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: OPENAPI_CORS_HEADERS,
  });
}

export async function GET() {
  const { appUrl, apiBase } = await resolvePublicPortalUrls();
  const portalOnlyServers = [{ url: appUrl, description: 'Wireseal Web Portal API' }];

  const providerIdEnum = CATALOG.providerIds;
  const modelEnum = [
    ...ALL_MODELS.map((m) => m.id),
    ...SEMANTIC_ALIASES.map((a) => a.id),
  ];
  const mediaModels = [...MEDIA_MODELS, ...MEDIA_SEMANTIC_ALIASES];
  const mediaIds = (modality: MediaModality) =>
    mediaModels.filter((model) => model.modality === modality).map((model) => model.id);

  const flexibleModelSchema = (
    description: string,
    knownModels: readonly string[] = modelEnum,
    defaultValue?: string,
  ) => ({
    type: 'string',
    minLength: 1,
    maxLength: 256,
    ...(defaultValue ? { default: defaultValue } : {}),
    description,
    examples: knownModels.slice(0, 4),
    'x-known-models': knownModels,
  });

  const routingParameters = [
    { $ref: '#/components/parameters/ZdrHeader' },
    { $ref: '#/components/parameters/NeverStopHeader' },
    { $ref: '#/components/parameters/RedactHeader' },
    { $ref: '#/components/parameters/RedactModeHeader' },
    { $ref: '#/components/parameters/CompactHeader' },
    { $ref: '#/components/parameters/OnlineHeader' },
    { $ref: '#/components/parameters/CacheHeader' },
    { $ref: '#/components/parameters/SessionIdHeader' },
    { $ref: '#/components/parameters/ProviderOrderHeader' },
    { $ref: '#/components/parameters/ProviderIgnoreHeader' },
    { $ref: '#/components/parameters/ProviderOnlyHeader' },
    { $ref: '#/components/parameters/SortHeader' },
  ];
  const v50RequestParameters = [
    { $ref: '#/components/parameters/IdempotencyKey' },
    { $ref: '#/components/parameters/PersistReceiptHeader' },
    ...routingParameters,
  ];

  const inferenceResponseHeaders = buildHeaderRefs(ALL_WIRESEAL_RESPONSE_HEADER_NAMES);
  const mediaResponseHeaders = buildHeaderRefs(MEDIA_WIRESEAL_RESPONSE_HEADER_NAMES);
  const errorContent = {
    'application/json': {
      schema: { $ref: '#/components/schemas/ErrorResponse' },
    },
  };

  const explainOperation = {
    tags: ['Inference'],
    summary: 'Preview eligible and skipped chat routes without running inference',
    security: [{ BearerAuth: [] }, { OAuth2: ['mcp:inference'] }],
    responses: {
      '200': {
        description: 'Ordered routes for the caller, including flag state and reasons for exclusions.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/RouteExplanation' } } },
      },
      '401': { description: 'Authentication required.', content: errorContent },
      '403': { description: 'Insufficient inference or model scope.', content: errorContent },
      '404': { description: 'Unknown model or combo.', content: errorContent },
      '422': { description: 'No eligible ZDR route or conflicting modifiers.', content: errorContent },
      '429': { description: 'All connected ZDR routes are cooling down.', content: errorContent },
      '503': { description: 'Route explanation disabled or ZDR routes offline.', content: errorContent },
    },
  };

  const spec = {
    openapi: '3.1.0',
    info: {
      title: `Wireseal V${GATEWAY_VERSION.split('.').slice(0, 2).join('.')} Public Multimodal Gateway, MCP & Authenticity API`,
      version: GATEWAY_VERSION,
      description:
        `OpenAI Chat Completions, Responses, Anthropic Messages, Calibrated Decisions, media, Streamable HTTP MCP and Ed25519 receipts with 0% BYOK markup. ${CATALOG_SUMMARY} ${ACCOUNT_HELP} ${ROUTING_HELP} ${EXHAUSTION_HELP} Gateway POST requests echo Idempotency-Key for correlation. Retries may execute again.`,
      'x-wireseal-catalog': CATALOG,
      'x-wireseal-key-limits': {
        maxActiveKeysPerUser: MAX_ACTIVE_KEYS_PER_USER,
        maxKeysMintedPerHour: MAX_KEYS_MINTED_PER_HOUR,
      },
      contact: {
        name: 'Wireseal Support',
        email: 'support@wireseal.dev',
        url: `${appUrl}/contact`,
      },
      license: {
        name: 'AGPL-3.0-only (Server) / Apache-2.0 (SDKs & CLI)',
        url: 'https://github.com/arshiaxbt/wireseal/blob/main/LICENSE',
      },
    },
    'x-api-versioning': {
      strategy: 'url-path',
      currentVersion: 'v1',
      deprecationHeader: 'Deprecation',
      sunsetHeader: 'Sunset',
      minimumNoticeDays: 90,
      policyUrl: `${appUrl}/developers`,
    },
    servers: [
      { url: apiBase, description: 'Wireseal Global Edge Gateway (/v1/*, /mcp, /health)' },
      {
        url: 'https://sandbox.wireseal.dev',
        description:
          'Wireseal Zero-Spend Sandbox Server (no API key or credit card required; deterministic Ed25519-signed responses)',
      },
      { url: appUrl, description: 'Wireseal Web Portal API (/api/*, /ask, /.well-known/*)' },
    ],
    tags: [
      {
        name: 'Inference',
        description:
          'OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, Token Counting, and Calibrated Decision endpoints.',
      },
      {
        name: 'Sandbox',
        description:
          'Zero-auth, zero-spend deterministic sandbox environment (/v1/sandbox/*) for testing OpenAI, Anthropic, Responses, SSE trailers, :redact scrubbing, and Ed25519 receipts without touching production quotas.',
      },
      {
        name: 'Multimodal & RAG',
        description:
          'Image generation, Text-to-Speech, Speech-to-Text, Embeddings, Rerank, OCR, 3D mesh, and Video generation endpoints.',
      },
      {
        name: 'Catalog & Discovery',
        description:
          'Live verified model catalog, gateway health, status, Free AI Observatory telemetry, and NLWeb v0.55 evidence search.',
      },
      {
        name: 'MCP',
        description:
          'Streamable HTTP Model Context Protocol (JSON-RPC 2.0) endpoint for IDEs and autonomous coding agents.',
      },
      {
        name: 'Authenticity & Transparency',
        description:
          'Signed Ed25519 receipt lookup, public JWKS, C2SP Merkle transparency checkpoints, and drift/quarantine incidents.',
      },
      {
        name: 'Account & Keys',
        description:
          'Scoped Virtual Keys, custom failover combos, multi-day usage analytics, provider quotas, credential balances, and cooldown management.',
      },
    ],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'wsl_live_...',
          description: 'Wireseal Scoped Virtual API key for OpenAI-compatible, account quota, and MCP endpoints.',
        },
        AnthropicApiKey: {
          type: 'apiKey',
          in: 'header',
          name: 'x-api-key',
          description: 'Wireseal Scoped Virtual API key for Anthropic Messages API / Claude Code compatibility.',
        },
        SessionCookieAuth: {
          type: 'apiKey',
          in: 'cookie',
          name: 'better-auth.session_token',
          description: 'Authenticated Wireseal web portal session cookie for /api/* account management endpoints.',
        },
        OAuth2: {
          type: 'oauth2',
          description: 'OAuth 2.1 Authorization Code + PKCE (S256) with scoped least-privilege grants.',
          flows: {
            authorizationCode: mcpAuthorizationCode(appUrl),
          },
        },
      },
      parameters: {
        IdempotencyKey: {
          name: 'Idempotency-Key',
          in: 'header',
          required: false,
          description:
            'Optional correlation key echoed on gateway POST responses. Does not deduplicate retries.',
          schema: { type: 'string', minLength: 1, maxLength: 128 },
        },
        LimitParam: {
          name: 'limit',
          in: 'query',
          required: false,
          description: 'Maximum number of incidents to return (1..100).',
          schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
        },
        PersistReceiptHeader: {
          name: WIRESEAL_HEADERS.PERSIST_RECEIPT,
          in: 'header',
          required: false,
          description:
            'Request receipt storage with `true` or `1` for lookup via `GET /v1/receipts/{id}`. Ordinary requests are sampled at 1% by default. Live proofs and qualifying incidents request storage independently. Check the write status and log inclusion separately.',
          schema: { type: 'string', enum: ['true', '1'] },
        },
        ZdrHeader: {
          name: WIRESEAL_HEADERS.ZDR_ONLY,
          in: 'header',
          required: false,
          description:
            'Enforce fail-closed Zero Data Retention (ZDR) routing (`true` or `1`, equivalent to `:zdr` modifier). Returns HTTP 422 `zdr_route_unavailable` if no ZDR route is eligible.',
          schema: { type: 'string', enum: ['true', '1'] },
        },
        NeverStopHeader: {
          name: WIRESEAL_HEADERS.NEVER_STOP,
          in: 'header',
          required: false,
          description:
            'Opt in to Never-Stop Mode (`true` or `1`) so single-model requests expand into a deterministic distinct-provider peer chain on HTTP 402/429 (combinable with fail-closed :zdr).',
          schema: { type: 'string', enum: ['true', '1'] },
        },
        RedactHeader: {
          name: WIRESEAL_HEADERS.REDACT,
          in: 'header',
          required: false,
          description:
            'Enable reversible RAM-only pre-egress secret & PII redaction shield (equivalent to `:redact` modifier). Replaces API keys, JWTs, PEM keys, DB URLs, emails, and bearer tokens with `__WSL_SECRET_n__` before upstream egress and restores them on response.',
          schema: { type: 'string', enum: ['true', '1'] },
        },
        RedactModeHeader: {
          name: WIRESEAL_HEADERS.REDACT_MODE,
          in: 'header',
          required: false,
          description:
            'Set to `one-way` to keep `__WSL_SECRET_n__` placeholders redacted in responses instead of restoring originals.',
          schema: { type: 'string', enum: ['reversible', 'one-way'] },
        },
        CompactHeader: {
          name: WIRESEAL_HEADERS.COMPACT,
          in: 'header',
          required: false,
          description:
            'Enable deterministic heuristic prompt context compaction (equivalent to `:compact` modifier) to collapse repeated stack traces, blank lines, oversized base64/hex payloads, and long older tool outputs (>4,000 chars).',
          schema: { type: 'string', enum: ['true', '1'] },
        },
        OnlineHeader: {
          name: WIRESEAL_HEADERS.ONLINE,
          in: 'header',
          required: false,
          description:
            'Enable live zero-key web search grounding (equivalent to `:online` modifier). Fails closed with HTTP 422 `zdr_online_conflict` when `:zdr` is active unless explicitly overridden.',
          schema: { type: 'string', enum: ['true', '1'] },
        },
        CacheHeader: {
          name: WIRESEAL_HEADERS.CACHE,
          in: 'header',
          required: false,
          description:
            'Control `$0` edge exact-match response caching (`true`, `auto` for `temperature: 0`, or `no-store` to force bypass). Strictly bypassed on `:zdr`, `:online`, streaming, and redacted prompts.',
          schema: { type: 'string', enum: ['true', 'auto', 'no-store'] },
        },
        SessionIdHeader: {
          name: WIRESEAL_HEADERS.SESSION_ID,
          in: 'header',
          required: false,
          description:
            'Optional caller session identifier for 10-minute sticky upstream provider affinity and prompt-cache reuse.',
          schema: { type: 'string', maxLength: 128 },
        },
        ProviderOrderHeader: {
          name: WIRESEAL_HEADERS.PROVIDER_ORDER,
          in: 'header',
          required: false,
          description: 'Comma-separated preferred upstream provider order (e.g. `groq,google-ai-studio`).',
          schema: { type: 'string' },
        },
        ProviderIgnoreHeader: {
          name: WIRESEAL_HEADERS.PROVIDER_IGNORE,
          in: 'header',
          required: false,
          description: 'Comma-separated upstream provider IDs to exclude.',
          schema: { type: 'string' },
        },
        ProviderOnlyHeader: {
          name: WIRESEAL_HEADERS.PROVIDER_ONLY,
          in: 'header',
          required: false,
          description: 'Comma-separated allowlist of upstream provider IDs.',
          schema: { type: 'string' },
        },
        SortHeader: {
          name: WIRESEAL_HEADERS.SORT,
          in: 'header',
          required: false,
          description: 'Upstream route sorting mode (`latency`, `throughput`, or `zdr`).',
          schema: { type: 'string', enum: ['latency', 'throughput', 'zdr'] },
        },
      },
      headers: {
        [WIRESEAL_HEADERS.RECEIPT_ID]: {
          description: 'Unique Wireseal cryptographic receipt identifier (rcpt_...).',
          schema: { type: 'string' },
        },
        [WIRESEAL_HEADERS.MODEL_REQUESTED]: {
          description: 'Exact model or semantic alias requested by the caller.',
          schema: { type: 'string' },
        },
        [WIRESEAL_HEADERS.MODEL_SERVED]: {
          description: 'Exact canonical model served by the upstream.',
          schema: { type: 'string' },
        },
        [WIRESEAL_HEADERS.UPSTREAM_PROVIDER]: {
          description: 'Upstream zero-card provider fulfilling the request.',
          schema: { type: 'string', enum: providerIdEnum },
        },
        [WIRESEAL_HEADERS.UPSTREAM_REQUEST_ID]: {
          description: 'Upstream provider request correlation identifier when emitted.',
          schema: { type: 'string' },
        },
        [WIRESEAL_HEADERS.PROOF_TIER]: {
          description: 'Authenticity proof tier.',
          schema: { type: 'string', enum: ['T1-Audited', 'T2-Proven', 'T3-Attested'] },
        },
        [WIRESEAL_HEADERS.QUOTA_SOURCE]: {
          description: 'User-owned credential pool that fulfilled the request.',
          schema: {
            type: 'string',
            enum: [
              'oauth-openrouter',
              'oauth-bazaarlink',
              'oauth-orcarouter',
              'oauth-kilo',
              'oauth-cloudflare',
              'oauth-kado',
              'zero-signup-cloud',
              'byok',
            ],
          },
        },
        [WIRESEAL_HEADERS.SIGNATURE]: {
          description:
            'Base64url Ed25519 signature over canonical receipt JSON (emitted on stream: false only; streams emit signed `: wireseal-receipt` trailer).',
          schema: { type: 'string' },
        },
        [WIRESEAL_HEADERS.FAILOVER_COUNT]: {
          description: 'Number of OmniRoute upstream failovers attempted before fulfillment.',
          schema: { type: 'integer', minimum: 0 },
        },
        [WIRESEAL_HEADERS.ATTEMPTED_PROVIDERS]: {
          description: 'Comma-separated list of upstream providers attempted in order.',
          schema: { type: 'string' },
        },
        [WIRESEAL_HEADERS.ZDR_ENFORCED]: {
          description: 'Whether Zero Data Retention (ZDR) route enforcement was active.',
          schema: { type: 'string', enum: ['true', 'false'] },
        },
        [WIRESEAL_HEADERS.TOOL_SAFETY]: {
          description: 'Anti-StealC tool-call egress inspection outcome.',
          schema: {
            type: 'string',
            enum: ['no-tools', 'schema-valid', 'malformed-json', 'blocked-undeclared'],
          },
        },
        [WIRESEAL_HEADERS.SILENT_SWAP]: {
          description: 'Indicates whether an upstream silent model swap was detected.',
          schema: { type: 'string', enum: ['true', 'false'] },
        },
        [WIRESEAL_HEADERS.MAPPED_FROM]: {
          description:
            'Original Anthropic or client model slug when auto-mapped (e.g. claude-*haiku* -> wireseal/fast).',
          schema: { type: 'string' },
        },
        [WIRESEAL_HEADERS.ROUTE_TIER]: {
          description:
            'Transparent complexity routing tier selected by wireseal/never-stop, wireseal/auto, or wireseal/auto-code.',
          schema: { type: 'string', enum: ['trivial', 'standard', 'frontier'] },
        },
        [WIRESEAL_HEADERS.ROUTE_REASON]: {
          description: 'Human-readable rationale explaining transparent complexity tier selection.',
          schema: { type: 'string' },
        },
        [WIRESEAL_HEADERS.QUEUED_MS]: {
          description:
            'Optional smooth-queue delay in milliseconds applied before upstream dispatch when avoiding burst 429s.',
          schema: { type: 'integer', minimum: 0 },
        },
        [WIRESEAL_HEADERS.HEDGED]: {
          description: 'A second eligible request started before the first valid response.',
          schema: { type: 'string', enum: ['true', 'false'] },
        },
        [WIRESEAL_HEADERS.HEDGE_DELAY_MS]: {
          description: 'Delay in milliseconds before dispatching the parallel request.',
          schema: { type: 'integer', minimum: 1200, maximum: 4500 },
        },
        [WIRESEAL_HEADERS.FAILOVER_REASON]: {
          description:
            'Structured cause of an OmniRoute failover hop (e.g. rate_limit_429, payment_required_402, concurrency_limit, upstream_5xx, timeout).',
          schema: { type: 'string' },
        },
        [WIRESEAL_HEADERS.NEVER_STOP_ACTIVE]: {
          description:
            'Indicates whether Never-Stop Mode (wireseal/never-stop, :never-stop modifier, or X-Wireseal-Never-Stop: true) was active for automatic cross-provider 402/429 peer failover (also signed inside Ed25519 receipts as neverStopActive).',
          schema: { type: 'string', enum: ['true', 'false'] },
        },
        [WIRESEAL_HEADERS.CACHE]: {
          description: 'Edge exact-match response cache outcome (`HIT`, `MISS`, or `BYPASS`).',
          schema: { type: 'string', enum: ['HIT', 'MISS', 'BYPASS'] },
        },
        [WIRESEAL_HEADERS.CACHE_READ_TOKENS]: {
          description: 'Upstream prompt-cache read tokens reported by the provider.',
          schema: { type: 'integer', minimum: 0 },
        },
        [WIRESEAL_HEADERS.REDACTED_COUNT]: {
          description: 'Number of distinct secrets/PII tokens shielded in RAM before upstream egress.',
          schema: { type: 'integer', minimum: 0 },
        },
        [WIRESEAL_HEADERS.COMPACTED_CHARS]: {
          description: 'Total prompt characters removed by `:compact` deterministic context compaction.',
          schema: { type: 'integer', minimum: 0 },
        },
        [WIRESEAL_HEADERS.COMPACTED_RATIO]: {
          description: 'Fractional reduction ratio achieved by `:compact` context compaction.',
          schema: { type: 'number', minimum: 0, maximum: 1 },
        },
        [WIRESEAL_HEADERS.WEB_SEARCH]: {
          description: 'Indicates whether `:online` live web search grounding was active.',
          schema: { type: 'string', enum: ['active', 'none'] },
        },
        [WIRESEAL_HEADERS.WEB_SOURCES]: {
          description: 'Number of live web sources injected by `:online` grounding.',
          schema: { type: 'integer', minimum: 0 },
        },
        [WIRESEAL_HEADERS.WEB_CITATIONS]: {
          description:
            'Base64url-encoded JSON array of structured web citations (`title`, `url`, `snippet`, `source`) emitted when `:online` grounding is active.',
          schema: { type: 'string' },
        },
        [WIRESEAL_HEADERS.STRUCTURED_OUTPUT]: {
          description:
            'Strict `json_schema` enforcement status (`native`, `validated`, or `repaired`).',
          schema: { type: 'string', enum: ['native', 'validated', 'repaired'] },
        },
        'X-Wireseal-Compat-Fallback': {
          description:
            'Comma-separated list of protocol compatibility fallbacks applied when adapting request features for an upstream provider.',
          schema: { type: 'string' },
        },
        [WIRESEAL_HEADERS.RECEIPT_PERSISTED]: {
          description:
            '`true` only for confirmed storage. A `false` value can mean a pending write. Check X-Wireseal-Receipt-Persistence or the final SSE receipt trailer.',
          schema: { type: 'string', enum: ['true', 'false'] },
        },
        [WIRESEAL_HEADERS.RECEIPT_PERSISTENCE]: {
          description:
            'Storage status at response time. Only `confirmed` indicates a successful write. Log inclusion requires a separate Merkle proof.',
          schema: { type: 'string', enum: ['skipped', 'pending', 'confirmed', 'failed'] },
        },
        'X-Wireseal-Sandbox': {
          description: 'Always `true` on deterministic zero-spend Wireseal Sandbox responses.',
          schema: { type: 'string', enum: ['true'] },
        },
      },
      schemas: {
        WiresealExhaustedProviderInfo: {
          type: 'object',
          description: 'One unsuccessful upstream attempt. Older responses can omit status and kind.',
          required: ['provider', 'reason', 'retryAfterSeconds', 'cooldownUntilMs'],
          properties: {
            provider: { type: 'string', enum: providerIdEnum },
            reason: { type: 'string' },
            retryAfterSeconds: { type: 'number', minimum: 0 },
            cooldownUntilMs: { type: 'integer', minimum: 0, description: 'Unix time in milliseconds.' },
            status: { type: 'integer', minimum: 100, maximum: 599, description: 'Upstream HTTP status.' },
            kind: { type: 'string', enum: EXHAUSTED_PROVIDER_KINDS },
          },
        },
        WiresealErrorContext: {
          type: 'object',
          description: EXHAUSTION_HELP,
          required: ['code'],
          properties: {
            code: { type: 'string' },
            limitType: { type: 'string' },
            requiredProviders: { type: 'array', items: { type: 'string', enum: providerIdEnum } },
            connectedProviders: { type: 'array', items: { type: 'string', enum: providerIdEnum } },
            exhaustedProviders: {
              type: 'array',
              items: { $ref: '#/components/schemas/WiresealExhaustedProviderInfo' },
            },
            supportsOAuth: { type: 'boolean' },
            suggestedModifiers: { type: 'array', items: { type: 'string' } },
          },
        },
        ErrorDetail: {
          type: 'object',
          description: 'Structured machine-readable error payload.',
          required: ['message', 'type'],
          properties: {
            message: { type: 'string', description: 'Human-readable error explanation.' },
            type: {
              type: 'string',
              description:
                'Machine-readable error category (e.g. invalid_request_error, authentication_error, rate_limit_error, policy_error, server_error).',
            },
            code: {
              type: 'string',
              description:
                'Stable machine-readable error code (e.g. model_not_allowed_for_key, zdr_route_unavailable, zdr_online_conflict, api_key_expired, rate_limited).',
            },
            param: { type: ['string', 'null'], description: 'Optional offending request field.' },
            wireseal: { $ref: '#/components/schemas/WiresealErrorContext' },
          },
        },
        ErrorResponse: {
          type: 'object',
          description: 'Canonical Wireseal API error envelope.',
          required: ['error'],
          properties: {
            type: { type: 'string', enum: ['error'], description: 'Error envelope type discriminator.' },
            error: { $ref: '#/components/schemas/ErrorDetail' },
          },
        },
        ProviderRoutingPreferences: {
          type: 'object',
          description:
            'Granular V5.0 upstream provider routing preferences (also configurable via X-Wireseal-Provider-Order / Ignore / Only and X-Wireseal-Sort headers).',
          properties: {
            order: {
              type: 'array',
              items: { type: 'string', enum: providerIdEnum },
              description: 'Preferred upstream providers tried in order.',
            },
            ignore: {
              type: 'array',
              items: { type: 'string', enum: providerIdEnum },
              description: 'Upstream providers to exclude from route selection.',
            },
            only: {
              type: 'array',
              items: { type: 'string', enum: providerIdEnum },
              description: 'Restrict routing to these providers intersected with X-Wireseal-Provider-Only. Empty lists permit no routes. Omit both for no allowlist.',
            },
            sort: {
              type: 'string',
              enum: ['latency', 'throughput', 'zdr'],
              description: 'Sort eligible routes by lowest latency, highest throughput, or ZDR first.',
            },
            allow_fallbacks: {
              type: 'boolean',
              default: true,
              description: 'False here or in X-Wireseal-Allow-Fallback restricts dispatch to one route, even with :never-stop.',
            },
          },
        },
        ChatMessage: {
          type: 'object',
          description: 'Conversational message turn used across Chat Completions and Messages APIs.',
          required: ['role', 'content'],
          properties: {
            role: {
              type: 'string',
              enum: ['system', 'developer', 'user', 'assistant', 'tool'],
              description: 'Message author role.',
            },
            content: {
              type: 'string',
              description: 'Message text content (multimodal content arrays are also accepted by inference endpoints).',
            },
            name: { type: 'string', description: 'Optional participant or tool name.' },
            tool_call_id: { type: 'string', description: 'Correlation ID when role is `tool`.' },
          },
        },
        ToolDefinition: {
          type: 'object',
          description: 'Declared function tool definition checked by Wireseal Anti-StealC tool-call safety.',
          required: ['type'],
          properties: {
            type: {
              type: 'string',
              enum: ['function'],
              description: 'Tool kind discriminator.',
            },
            name: {
              type: 'string',
              description: 'Top-level tool name (used in Anthropic and OpenAI Responses formats).',
            },
            description: {
              type: 'string',
              description: 'Human-readable description of what the tool does.',
            },
            function: {
              type: 'object',
              description: 'OpenAI function tool descriptor.',
              required: ['name'],
              properties: {
                name: { type: 'string', description: 'Function tool identifier.' },
                description: { type: 'string', description: 'Purpose and expected behavior of the function.' },
                parameters: {
                  type: 'object',
                  description: 'JSON Schema object describing accepted tool arguments.',
                  additionalProperties: true,
                },
              },
            },
          },
        },
        TokenUsage: {
          type: 'object',
          description: 'Prompt, completion, and prompt-cache token accounting for a single inference call.',
          properties: {
            prompt_tokens: { type: 'integer', minimum: 0, description: 'Input prompt tokens consumed.' },
            completion_tokens: { type: 'integer', minimum: 0, description: 'Generated completion tokens.' },
            total_tokens: { type: 'integer', minimum: 0, description: 'Combined prompt + completion tokens.' },
            cached_tokens: { type: 'integer', minimum: 0, description: 'Prompt tokens served from upstream cache.' },
          },
        },
        HealthResponse: {
          type: 'object',
          description: 'Edge gateway liveness and runtime metadata.',
          required: ['ok', 'service', 'version', 'timestamp'],
          properties: {
            ok: { type: 'boolean', description: 'Whether the gateway worker is healthy.' },
            service: { type: 'string', description: 'Service identifier (`wireseal-gateway`).' },
            version: { type: 'string', description: 'Deployed gateway build version.' },
            environment: { type: 'string', description: 'Deployment environment name (e.g. prod, dev).' },
            receiptStoreDriver: { type: 'string', description: 'Active receipt storage backend (`d1`, `r2` or `memory`).' },
            timestamp: { type: 'string', format: 'date-time', description: 'Current UTC ISO-8601 server timestamp.' },
          },
        },
        SandboxInfoResponse: {
          type: 'object',
          description: 'Metadata and endpoints for the zero-spend deterministic Wireseal Sandbox environment.',
          required: ['ok', 'mode', 'zero_spend', 'production_data_isolated', 'auth_required', 'test_api_key', 'base_url', 'endpoints'],
          properties: {
            ok: { type: 'boolean', description: 'Whether the sandbox environment is healthy.' },
            mode: { type: 'string', enum: ['sandbox'], description: 'Execution environment discriminator.' },
            zero_spend: { type: 'boolean', description: 'Always true: zero upstream provider quotas or billing.' },
            production_data_isolated: { type: 'boolean', description: 'Always true: never mutates production account state.' },
            auth_required: { type: 'boolean', description: 'Always false: callable anonymously or with wsl_test_sandbox.' },
            test_api_key: { type: 'string', description: 'Optional documented test Bearer token (wsl_test_sandbox).' },
            base_url: { type: 'string', format: 'uri', description: 'Base URL for the Wireseal Sandbox server.' },
            endpoints: {
              type: 'object',
              description: 'Available sandbox endpoint URLs.',
              additionalProperties: { type: 'string', format: 'uri' },
            },
            description: { type: 'string', description: 'Overview of sandbox behavior and verification support.' },
          },
        },
        ModelEntry: {
          type: 'object',
          description: 'Single live-verified Wireseal model entry enriched with authenticity and privacy metadata.',
          required: ['id', 'object', 'owned_by'],
          properties: {
            id: { type: 'string', description: 'Canonical model ID or semantic router alias.' },
            object: { type: 'string', enum: ['model'], description: 'Object discriminator (`model`).' },
            created: { type: 'integer', description: 'Unix timestamp (seconds) when the model was registered.' },
            owned_by: { type: 'string', description: 'Model family creator or organization.' },
            live_available: { type: 'boolean', description: 'Availability of the model as a whole.' },
            x_live_available: { type: 'boolean' },
            liveAvailable: { type: 'boolean' },
            x_accessible: { type: 'boolean', description: 'Usable with the current credentials and scope.' },
            routes: {
              type: 'array',
              description: `${ROUTING_HELP} Aliases and combos may omit routes.`,
              items: MODEL_ROUTE_SCHEMA,
            },
            x_verification: {
              type: 'object',
              description: 'Live cryptographic verification and probe metadata.',
              properties: {
                proof_tier: { type: 'string', enum: ['T1-Audited', 'T2-Proven', 'T3-Attested'] },
                status: { type: 'string' },
                trust_score: { type: ['number', 'null'] },
              },
            },
            x_privacy: {
              type: 'object',
              properties: {
                policy: { type: 'string' },
                zdr: { type: 'boolean' },
                zdr_capable: { type: 'boolean' },
                all_routes_zdr: { type: 'boolean' },
                requires_zdr_modifier: { type: 'boolean' },
                compliance_gate: { type: ['string', 'null'] },
              },
            },
          },
        },
        ModelListResponse: {
          type: 'object',
          description: 'OpenAI-compatible list of live-verified models.',
          required: ['object', 'data'],
          properties: {
            object: { type: 'string', enum: ['list'], description: 'Collection type discriminator (`list`).' },
            data: {
              type: 'array',
              description: 'Verified model entries matching the requested scope and filters.',
              items: { $ref: '#/components/schemas/ModelEntry' },
            },
            catalog_filter: { type: 'string', enum: ['all', 'usable_only'] },
            total_live_models: { type: 'integer', minimum: 0 },
            providers: { type: 'object', additionalProperties: { type: 'object' } },
          },
        },
        RouteExplanation: {
          type: 'object',
          required: ['requestedModel', 'modifiers', 'featureFlagState', 'eligibleCandidates', 'skippedCandidates'],
          properties: {
            requestedModel: { type: 'string' },
            modifiers: { type: 'object', additionalProperties: { type: 'boolean' } },
            featureFlagState: {
              type: 'object',
              properties: {
                hedgingEnabled: { type: 'boolean' },
                killSwitchedProviders: { type: 'array', items: { type: 'string', enum: providerIdEnum } },
                killSwitchedProviderCount: { type: 'integer' },
              },
            },
            hedgeDelayMs: { type: 'integer' },
            error: {
              type: 'object',
              properties: { code: { type: 'string' }, status: { type: 'integer' } },
            },
            eligibleCandidates: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  provider: { type: 'string', enum: providerIdEnum },
                  model: { type: 'string' },
                  upstreamModel: { type: 'string' },
                  tier: { type: 'string', description: 'Wireseal proof tier.' },
                  quotaSource: { type: 'string' },
                  privacyPolicy: { type: 'string' },
                  healthState: { type: 'string' },
                  estimatedTtftMs: { type: ['number', 'null'] },
                  hedgeEligible: { type: 'boolean' },
                },
              },
            },
            skippedCandidates: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  provider: { type: 'string', enum: providerIdEnum },
                  model: { type: 'string', description: 'Canonical model ID for the skipped route.' },
                  upstreamModel: { type: 'string' },
                  reason: { type: 'string', examples: ['zdr_excluded', 'killed_by_flag', 'cooldown'] },
                },
              },
            },
          },
        },
        ChatCompletionRequest: {
          type: 'object',
          description: 'OpenAI-compatible Chat Completions request payload with V5.0 routing and modifiers.',
          required: ['model', 'messages'],
          properties: {
            model: flexibleModelSchema(
              'Canonical model ID, semantic alias (including wireseal/never-stop), comma-separated inline failover chain, or wireseal/combo/<slug>. Compose trailing modifiers in any order: :zdr, :fast, :fallback, :never-stop, :redact, :compact, :online, :cache.',
            ),
            messages: {
              type: 'array',
              minItems: 1,
              description: 'Ordered conversation history messages.',
              items: { $ref: '#/components/schemas/ChatMessage' },
            },
            stream: { type: 'boolean', default: false, description: 'Stream token deltas via Server-Sent Events.' },
            temperature: { type: 'number', minimum: 0, maximum: 2, description: 'Sampling temperature.' },
            max_tokens: { type: 'integer', minimum: 1, description: 'Maximum completion tokens to generate.' },
            tools: {
              type: 'array',
              description: 'Declared function tools inspected by Wireseal Anti-StealC tool safety.',
              items: { $ref: '#/components/schemas/ToolDefinition' },
            },
            response_format: {
              type: 'object',
              description:
                'Structured output constraint supporting strict `json_schema` routing, validation, and 1-pass auto-repair.',
              properties: {
                type: {
                  type: 'string',
                  enum: ['text', 'json_object', 'json_schema'],
                  description: 'Requested response format mode.',
                },
                json_schema: {
                  type: 'object',
                  description: 'Strict JSON Schema envelope when `type` is `json_schema`.',
                  properties: {
                    name: { type: 'string', description: 'Schema identifier name.' },
                    strict: { type: 'boolean', description: 'Enforce strict schema compliance.' },
                    schema: {
                      type: 'object',
                      description: 'Target JSON Schema definition.',
                      additionalProperties: true,
                    },
                  },
                },
              },
            },
            provider: { $ref: '#/components/schemas/ProviderRoutingPreferences' },
          },
        },
        ChatCompletionResponse: {
          type: 'object',
          description: 'OpenAI-compatible chat completion response sealed with Ed25519 headers.',
          required: ['id', 'object', 'created', 'model', 'choices'],
          properties: {
            id: { type: 'string', description: 'Completion identifier.' },
            object: { type: 'string', enum: ['chat.completion'], description: 'Object discriminator.' },
            created: { type: 'integer', description: 'Unix timestamp (seconds) of completion creation.' },
            model: { type: 'string', description: 'Canonical model ID that generated the response.' },
            choices: {
              type: 'array',
              description: 'Generated assistant completion choices.',
              items: {
                type: 'object',
                required: ['index', 'message'],
                properties: {
                  index: { type: 'integer', minimum: 0, description: 'Zero-based choice index.' },
                  message: { $ref: '#/components/schemas/ChatMessage' },
                  finish_reason: {
                    type: ['string', 'null'],
                    description: 'Termination reason (`stop`, `length`, `tool_calls`, `content_filter`).',
                  },
                },
              },
            },
            usage: { $ref: '#/components/schemas/TokenUsage' },
          },
        },
        OpenAiResponsesRequest: {
          type: 'object',
          description: 'OpenAI Responses API compatible request payload.',
          required: ['model', 'input'],
          properties: {
            model: flexibleModelSchema(
              'Canonical model ID, semantic alias (including wireseal/never-stop), comma-separated chain, or wireseal/combo/<slug> with composable :zdr/:fast/:fallback/:never-stop/:redact/:compact/:online/:cache modifiers.',
            ),
            input: {
              type: 'string',
              description:
                'Prompt text string (endpoint also accepts an array of structured OpenAI Responses input items).',
            },
            instructions: { type: 'string', description: 'Optional system-level instruction preamble.' },
            tools: {
              type: 'array',
              description: 'Declared tools available to the model.',
              items: { $ref: '#/components/schemas/ToolDefinition' },
            },
            max_output_tokens: { type: 'integer', minimum: 1, description: 'Maximum output tokens to generate.' },
            stream: { type: 'boolean', default: false, description: 'Stream response events over SSE.' },
            provider: { $ref: '#/components/schemas/ProviderRoutingPreferences' },
          },
        },
        OpenAiResponsesPayload: {
          type: 'object',
          description: 'OpenAI Responses API compatible output payload.',
          required: ['id', 'object', 'model', 'output'],
          properties: {
            id: { type: 'string', description: 'Unique response identifier (`resp_...`).' },
            object: { type: 'string', enum: ['response'], description: 'Object discriminator.' },
            model: { type: 'string', description: 'Canonical model ID that served the request.' },
            status: {
              type: 'string',
              enum: ['completed', 'in_progress', 'incomplete', 'failed'],
              description: 'Response execution status.',
            },
            output: {
              type: 'array',
              description: 'Structured output items emitted by the model.',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string', description: 'Output item identifier.' },
                  type: { type: 'string', description: 'Item type (e.g. `message`, `function_call`).' },
                  role: { type: 'string', description: 'Role for message items (`assistant`).' },
                  content: {
                    type: 'array',
                    description: 'Content blocks inside the output item.',
                    items: {
                      type: 'object',
                      properties: {
                        type: { type: 'string', description: 'Block type (`output_text`).' },
                        text: { type: 'string', description: 'Generated text content.' },
                      },
                    },
                  },
                },
              },
            },
            usage: {
              type: 'object',
              description: 'Token usage summary for the Responses call.',
              properties: {
                input_tokens: { type: 'integer', minimum: 0, description: 'Input token count.' },
                output_tokens: { type: 'integer', minimum: 0, description: 'Output token count.' },
                total_tokens: { type: 'integer', minimum: 0, description: 'Total token count.' },
              },
            },
          },
        },
        AnthropicMessageRequest: {
          type: 'object',
          description: 'Anthropic Messages API compatible request payload (drop-in for Claude Code & Anthropic SDKs).',
          required: ['model', 'max_tokens', 'messages'],
          properties: {
            model: flexibleModelSchema(
              'Canonical model ID, semantic alias (including wireseal/never-stop), Claude alias, comma-separated chain, or wireseal/combo/<slug> with composable :zdr/:fast/:fallback/:never-stop/:redact/:compact/:online/:cache modifiers.',
            ),
            max_tokens: { type: 'integer', minimum: 1, description: 'Maximum output tokens to generate.' },
            system: { type: 'string', description: 'Optional system instruction prompt.' },
            messages: {
              type: 'array',
              minItems: 1,
              description: 'Ordered Anthropic conversation turns.',
              items: { $ref: '#/components/schemas/ChatMessage' },
            },
            tools: {
              type: 'array',
              description: 'Anthropic tool definitions inspected for Anti-StealC safety.',
              items: { $ref: '#/components/schemas/ToolDefinition' },
            },
            stream: { type: 'boolean', default: false, description: 'Stream Anthropic SSE message events.' },
            provider: { $ref: '#/components/schemas/ProviderRoutingPreferences' },
          },
        },
        AnthropicMessageResponse: {
          type: 'object',
          description: 'Anthropic Messages API compatible response payload.',
          required: ['id', 'type', 'role', 'model', 'content'],
          properties: {
            id: { type: 'string', description: 'Unique Anthropic message identifier (`msg_...`).' },
            type: { type: 'string', enum: ['message'], description: 'Response type discriminator.' },
            role: { type: 'string', enum: ['assistant'], description: 'Assistant message role.' },
            model: { type: 'string', description: 'Canonical model ID served.' },
            content: {
              type: 'array',
              description: 'Ordered assistant content blocks (text, thinking, or tool_use).',
              items: {
                type: 'object',
                required: ['type'],
                properties: {
                  type: { type: 'string', description: 'Content block type (`text`, `tool_use`, `thinking`).' },
                  text: { type: 'string', description: 'Text payload when type is `text`.' },
                  id: { type: 'string', description: 'Tool use correlation ID when type is `tool_use`.' },
                  name: { type: 'string', description: 'Tool name when type is `tool_use`.' },
                },
              },
            },
            stop_reason: {
              type: ['string', 'null'],
              description: 'Reason generation stopped (`end_turn`, `max_tokens`, `tool_use`).',
            },
            usage: {
              type: 'object',
              description: 'Anthropic input and output token counts.',
              properties: {
                input_tokens: { type: 'integer', minimum: 0, description: 'Input prompt tokens.' },
                output_tokens: { type: 'integer', minimum: 0, description: 'Generated output tokens.' },
                cache_read_input_tokens: { type: 'integer', minimum: 0, description: 'Prompt-cache hit tokens.' },
              },
            },
          },
        },
        TokenCountRequest: {
          type: 'object',
          description: 'Anthropic Messages API input token estimation request.',
          required: ['model', 'messages'],
          properties: {
            model: flexibleModelSchema(
              'Canonical model ID, semantic alias, or Claude alias to estimate input tokens for.',
            ),
            system: { type: 'string', description: 'Optional system instruction prompt.' },
            messages: {
              type: 'array',
              minItems: 1,
              description: 'Messages to include in the token count estimate.',
              items: { $ref: '#/components/schemas/ChatMessage' },
            },
            tools: {
              type: 'array',
              description: 'Optional tool definitions included in the token count estimate.',
              items: { $ref: '#/components/schemas/ToolDefinition' },
            },
          },
        },
        TokenCountResponse: {
          type: 'object',
          description: 'Estimated input token count for an Anthropic Messages payload.',
          required: ['input_tokens'],
          properties: {
            input_tokens: { type: 'integer', minimum: 0, description: 'Estimated input prompt token count.' },
          },
        },
        McpJsonRpcRequest: {
          type: 'object',
          description: 'Streamable HTTP Model Context Protocol (MCP) JSON-RPC 2.0 request envelope.',
          required: ['jsonrpc', 'method'],
          properties: {
            jsonrpc: { type: 'string', enum: ['2.0'], description: 'JSON-RPC protocol version (`2.0`).' },
            id: {
              type: ['string', 'integer'],
              description: 'JSON-RPC request correlation identifier (string or integer accepted).',
            },
            method: {
              type: 'string',
              description: 'MCP method name (e.g. `initialize`, `tools/list`, `tools/call`, `resources/list`).',
            },
            params: {
              type: 'object',
              description: 'Method-specific MCP parameters (e.g. `{ name, arguments }` for `tools/call`).',
              properties: {
                name: { type: 'string', description: 'Target MCP tool name when calling `tools/call`.' },
                arguments: {
                  type: 'object',
                  description: 'Typed arguments passed to the selected MCP tool.',
                  additionalProperties: true,
                },
              },
              additionalProperties: true,
            },
          },
        },
        McpJsonRpcResponse: {
          type: 'object',
          description: 'Streamable HTTP Model Context Protocol (MCP) JSON-RPC 2.0 response envelope.',
          required: ['jsonrpc', 'id'],
          properties: {
            jsonrpc: { type: 'string', enum: ['2.0'], description: 'JSON-RPC protocol version (`2.0`).' },
            id: { type: ['string', 'integer', 'null'], description: 'Echoed JSON-RPC request correlation identifier.' },
            result: {
              type: 'object',
              description: 'MCP method result payload (server capabilities, tool catalog, or tool execution content).',
              properties: {
                protocolVersion: { type: 'string', const: MCP_PROTOCOL, description: 'Negotiated MCP protocol version.' },
                isError: { type: 'boolean', description: 'Whether a tool invocation returned a tool-level error.' },
                content: {
                  type: 'array',
                  description: 'Structured MCP tool content blocks.',
                  items: {
                    type: 'object',
                    properties: {
                      type: { type: 'string', description: 'Content block type (`text`, `resource`).' },
                      text: { type: 'string', description: 'Serialized tool output.' },
                    },
                  },
                },
              },
              additionalProperties: true,
            },
            error: {
              type: 'object',
              description: 'JSON-RPC 2.0 error object present on protocol failures.',
              required: ['code', 'message'],
              properties: {
                code: { type: 'integer', description: 'JSON-RPC numeric error code.' },
                message: { type: 'string', description: 'Human-readable JSON-RPC error message.' },
              },
            },
          },
        },
        MaskedScopedKey: {
          type: 'object',
          description: 'Masked Wireseal Scoped Virtual Key metadata record (plaintext secret is never returned after creation).',
          required: ['id', 'name', 'start', 'enabled'],
          properties: {
            id: { type: 'string', description: 'Unique virtual key record ID.' },
            name: { type: 'string', description: 'User-assigned label for the key.' },
            start: { type: 'string', description: 'Non-secret key prefix (`wsl_live_...`).' },
            enabled: { type: 'boolean', description: 'Whether the key is active.' },
            zdrOnly: { type: 'boolean', description: 'Enforce fail-closed `:zdr` on every request using this key.' },
            rateLimitMax: { type: 'integer', minimum: 1, maximum: 120, description: 'Per-key requests-per-minute ceiling.' },
            rateLimitRpd: { type: ['integer', 'null'], description: 'Optional daily request budget cap.' },
            rateLimitTpd: { type: ['integer', 'null'], description: 'Optional daily token budget cap.' },
            scopePreset: {
              type: 'string',
              enum: ['all', 'zdr', 'fast', 'flagship', 'custom'],
              description: 'Configured model access preset.',
            },
            allowedModels: {
              type: 'array',
              items: { type: 'string' },
              description: 'Explicit model allowlist when scopePreset is `custom`.',
            },
            redactSecrets: { type: 'boolean', description: 'Auto-apply `:redact` secret scrubbing.' },
            compactContext: { type: 'boolean', description: 'Auto-apply `:compact` context compaction.' },
            cacheEnabled: { type: 'boolean', description: 'Auto-apply `:cache` edge caching.' },
            expiresAt: { type: ['string', 'null'], format: 'date-time', description: 'Optional UTC expiration timestamp.' },
            createdAt: { type: 'string', format: 'date-time', description: 'Key creation timestamp.' },
          },
        },
        ScopedKeyListResponse: {
          type: 'object',
          description: 'List of masked Scoped Virtual Keys owned by the authenticated user.',
          required: ['keys'],
          properties: {
            keys: {
              type: 'array',
              description: 'Masked Scoped Virtual Key records.',
              items: { $ref: '#/components/schemas/MaskedScopedKey' },
            },
            mode: { type: 'string', enum: ['demo', 'neon'] },
          },
        },
        KeyCreationError: {
          type: 'object',
          required: ['error'],
          properties: {
            error: { type: 'string' },
            code: { type: 'string', examples: ['max_active_keys_reached', 'api_key_rate_limit_exceeded'] },
            limit: { type: 'integer', examples: [MAX_ACTIVE_KEYS_PER_USER, MAX_KEYS_MINTED_PER_HOUR] },
            windowSeconds: { type: 'integer' },
            retryAfterSeconds: { type: 'integer' },
          },
        },
        CreateScopedKeyRequest: {
          type: 'object',
          description: 'Mint a new Scoped Virtual Key or execute an authenticated Gateway ping check.',
          properties: {
            action: {
              type: 'string',
              enum: ['create', 'ping', 'demo_signout'],
              default: 'create',
              description: 'Operation mode (`create` mints a key; `ping` runs a live test call).',
            },
            name: {
              type: 'string',
              minLength: 1,
              maxLength: 64,
              default: 'Default Key',
              description: 'Human-readable key name.',
            },
            zdrOnly: { type: 'boolean', description: 'Enforce fail-closed Zero Data Retention for all requests.' },
            expiresInDays: {
              type: ['integer', 'null'],
              minimum: 1,
              maximum: 365,
              description: 'Key lifetime in days (e.g. 1, 7, 30, 90) or null for never expiring.',
            },
            rateLimitMax: {
              type: 'integer',
              minimum: 1,
              maximum: 120,
              default: 120,
              description: 'Per-key requests-per-minute cap.',
            },
            rateLimitRpd: {
              type: ['integer', 'null'],
              minimum: 1,
              maximum: 1_000_000,
              description: 'Optional daily request budget cap.',
            },
            rateLimitTpd: {
              type: ['integer', 'null'],
              minimum: 1000,
              maximum: 1_000_000_000,
              description: 'Optional daily token budget cap.',
            },
            scopePreset: {
              type: 'string',
              enum: ['all', 'zdr', 'fast', 'flagship', 'custom'],
              description: 'Preset restricting allowed model families.',
            },
            allowedModels: {
              type: 'array',
              maxItems: 50,
              items: { type: 'string' },
              description: 'Up to 50 canonical model IDs / slugs (trimmed & deduplicated).',
            },
            redactSecrets: { type: 'boolean', description: 'Enable automatic RAM-only `:redact` scrubbing.' },
            compactContext: { type: 'boolean', description: 'Enable automatic `:compact` context compaction.' },
            cacheEnabled: { type: 'boolean', description: 'Enable automatic `:cache` edge caching.' },
          },
        },
        CreateScopedKeyResponse: {
          type: 'object',
          description: 'Newly minted Scoped Virtual Key metadata with one-time plaintext secret.',
          required: ['key'],
          properties: {
            key: { $ref: '#/components/schemas/MaskedScopedKey' },
            plaintextKey: {
              type: 'string',
              description: 'Full `wsl_live_...` secret returned once upon creation.',
            },
            revealToken: {
              type: 'string',
              description: 'Short-lived one-time token for one-click CLI reveal handoff.',
            },
          },
        },
        UpdateScopedKeyRequest: {
          type: 'object',
          description: 'Update Scoped Virtual Key guardrails in place or rotate its underlying secret.',
          required: ['id'],
          properties: {
            id: { type: 'string', minLength: 1, description: 'Target virtual key ID.' },
            action: {
              type: 'string',
              enum: ['update', 'rotate'],
              default: 'update',
              description: 'Whether to update metadata in place or rotate the secret key.',
            },
            name: { type: 'string', minLength: 1, maxLength: 64, description: 'Updated key display name.' },
            enabled: { type: 'boolean', description: 'Enable or pause key authentication.' },
            rateLimitMax: { type: 'integer', minimum: 1, maximum: 120, description: 'Updated RPM limit.' },
            rateLimitRpd: { type: ['integer', 'null'], minimum: 1, maximum: 1_000_000, description: 'Updated RPD cap.' },
            rateLimitTpd: {
              type: ['integer', 'null'],
              minimum: 1000,
              maximum: 1_000_000_000,
              description: 'Updated TPD cap.',
            },
            zdrOnly: { type: 'boolean', description: 'Toggle fail-closed `:zdr` enforcement.' },
            scopePreset: {
              type: 'string',
              enum: ['all', 'zdr', 'fast', 'flagship', 'custom'],
              description: 'Updated model scope preset.',
            },
            allowedModels: {
              type: 'array',
              maxItems: 50,
              items: { type: 'string' },
              description: 'Updated custom model allowlist.',
            },
            redactSecrets: { type: 'boolean', description: 'Toggle auto-`:redact` modifier.' },
            compactContext: { type: 'boolean', description: 'Toggle auto-`:compact` modifier.' },
            cacheEnabled: { type: 'boolean', description: 'Toggle auto-`:cache` modifier.' },
          },
        },
        UpdateScopedKeyResponse: {
          type: 'object',
          description: 'Updated Scoped Virtual Key record (plus one-time plaintextKey on rotation).',
          required: ['key'],
          properties: {
            key: { $ref: '#/components/schemas/MaskedScopedKey' },
            plaintextKey: {
              type: 'string',
              description: 'New rotated `wsl_live_...` secret returned once when `action` is `rotate`.',
            },
            kvPurged: { type: 'boolean', description: 'Whether the old key hash was evicted from Edge KV.' },
          },
        },
        DeleteScopedKeyRequest: {
          type: 'object',
          description: 'Identifier of the Scoped Virtual Key to revoke permanently.',
          required: ['id'],
          properties: {
            id: { type: 'string', minLength: 1, description: 'Scoped Virtual Key ID to revoke.' },
          },
        },
        RevokeScopedKeyResponse: {
          type: 'object',
          description: 'Confirmation that a Scoped Virtual Key was revoked and purged from Edge KV.',
          required: ['revoked', 'id', 'kvPurged'],
          properties: {
            revoked: { type: 'boolean', description: 'Always true on successful revocation.' },
            id: { type: 'string', description: 'Revoked key identifier.' },
            kvPurged: { type: 'boolean', description: 'Whether Edge KV cache entries were purged immediately.' },
          },
        },
        ProviderCooldownEntry: {
          type: 'object',
          description: 'Active HTTP 402/429 cooldown window for a specific upstream provider credential slot.',
          required: ['provider', 'keyLabel', 'reason', 'cooldownUntilMs', 'remainingSeconds'],
          properties: {
            provider: { type: 'string', enum: providerIdEnum, description: 'Upstream provider ID.' },
            keyLabel: { type: 'string', description: 'Credential slot label (e.g. `primary`, `backup-2`).' },
            reason: { type: 'string', description: 'Structured cooldown trigger reason (e.g. `upstream_429`).' },
            cooldownUntilMs: { type: 'integer', description: 'Epoch milliseconds when cooldown expires.' },
            remainingSeconds: { type: 'integer', minimum: 0, description: 'Remaining seconds until eligible again.' },
          },
        },
        ProviderRateLimitSnapshot: {
          type: 'object',
          description: 'Last observed upstream provider rate-limit headers for the authenticated account.',
          required: ['provider', 'observedAtMs'],
          properties: {
            provider: { type: 'string', enum: providerIdEnum, description: 'Upstream provider ID.' },
            limitRequests: { type: ['integer', 'null'], description: 'Reported request window ceiling.' },
            remainingRequests: { type: ['integer', 'null'], description: 'Reported remaining requests in window.' },
            limitTokens: { type: ['integer', 'null'], description: 'Reported token window ceiling.' },
            remainingTokens: { type: ['integer', 'null'], description: 'Reported remaining tokens in window.' },
            resetAtMs: { type: ['integer', 'null'], description: 'Epoch milliseconds when the upstream window resets.' },
            observedAtMs: { type: 'integer', description: 'Epoch milliseconds when headers were observed.' },
          },
        },
        AccountTelemetryResponse: {
          type: 'object',
          description: 'Authenticated multi-day usage analytics payload (zero-PII aggregates and recent request metadata).',
          required: ['available', 'day', 'daysRequested', 'dailySeries', 'byApiKey', 'byModel', 'recentLogs', 'totalsInWindow'],
          properties: {
            available: { type: 'boolean', description: 'Whether telemetry storage was reachable.' },
            userId: { type: 'string', description: 'Authenticated account identifier.' },
            day: { type: 'string', description: 'Anchor UTC date (YYYY-MM-DD).' },
            daysRequested: { type: 'integer', minimum: 1, maximum: 30, description: 'Lookback window in days.' },
            requestsToday: { type: 'integer', minimum: 0, description: 'Requests completed in the current UTC day.' },
            promptTokensToday: { type: 'integer', minimum: 0, description: 'Prompt tokens consumed today.' },
            completionTokensToday: { type: 'integer', minimum: 0, description: 'Completion tokens generated today.' },
            failoversDodgedToday: { type: 'integer', minimum: 0, description: 'Automatic failovers succeeded today.' },
            estimatedUsdSavedToday: { type: 'number', minimum: 0, description: 'Estimated retail API cost saved today (USD).' },
            byProvider: {
              type: 'object',
              description: 'Request counts keyed by upstream provider ID.',
              additionalProperties: { type: 'integer' },
            },
            activeCooldowns: {
              type: 'array',
              description: 'Currently active provider cooldown windows.',
              items: { $ref: '#/components/schemas/ProviderCooldownEntry' },
            },
            upstreamRateLimits: {
              type: 'array',
              description: 'Most recent upstream provider rate-limit header snapshots.',
              items: { $ref: '#/components/schemas/ProviderRateLimitSnapshot' },
            },
            dailySeries: {
              type: 'array',
              description: 'Per-UTC-day usage and savings series.',
              items: {
                type: 'object',
                required: ['day', 'requests'],
                properties: {
                  day: { type: 'string', description: 'UTC date (YYYY-MM-DD).' },
                  requests: { type: 'integer', minimum: 0, description: 'Total requests on this day.' },
                  promptTokens: { type: 'integer', minimum: 0, description: 'Prompt tokens on this day.' },
                  completionTokens: { type: 'integer', minimum: 0, description: 'Completion tokens on this day.' },
                  cachedTokens: { type: 'integer', minimum: 0, description: 'Cached prompt tokens on this day.' },
                  cacheHits: { type: 'integer', minimum: 0, description: 'Edge cache hits on this day.' },
                  errors: { type: 'integer', minimum: 0, description: 'Error responses on this day.' },
                  failovers: { type: 'integer', minimum: 0, description: 'Failover hops on this day.' },
                  avgLatencyMs: { type: 'number', minimum: 0, description: 'Mean latency in milliseconds.' },
                  estimatedUsdSaved: { type: 'number', minimum: 0, description: 'Estimated retail USD saved.' },
                },
              },
            },
            byApiKey: {
              type: 'array',
              description: 'Usage breakdown per Scoped Virtual Key.',
              items: {
                type: 'object',
                required: ['apiKeyId', 'requests'],
                properties: {
                  apiKeyId: { type: 'string', description: 'Scoped Virtual Key ID.' },
                  requests: { type: 'integer', minimum: 0, description: 'Total requests attributed to this key.' },
                  promptTokens: { type: 'integer', minimum: 0, description: 'Prompt tokens.' },
                  completionTokens: { type: 'integer', minimum: 0, description: 'Completion tokens.' },
                  errors: { type: 'integer', minimum: 0, description: 'Error count.' },
                  failovers: { type: 'integer', minimum: 0, description: 'Failover count.' },
                  lastUsedAtMs: { type: 'integer', description: 'Last request timestamp (epoch ms).' },
                },
              },
            },
            byModel: {
              type: 'array',
              description: 'Usage breakdown per canonical model ID.',
              items: {
                type: 'object',
                required: ['modelId', 'requests'],
                properties: {
                  modelId: { type: 'string', description: 'Canonical model ID.' },
                  requests: { type: 'integer', minimum: 0, description: 'Total requests.' },
                  promptTokens: { type: 'integer', minimum: 0, description: 'Prompt tokens.' },
                  completionTokens: { type: 'integer', minimum: 0, description: 'Completion tokens.' },
                  avgLatencyMs: { type: 'number', minimum: 0, description: 'Mean latency in ms.' },
                },
              },
            },
            recentLogs: {
              type: 'array',
              description: 'Zero-PII recent request telemetry rows (headers & counts only, no prompt/response text).',
              items: {
                type: 'object',
                required: ['timestampMs', 'modelRequested', 'modelServed', 'provider', 'status'],
                properties: {
                  timestampMs: { type: 'integer', description: 'Request timestamp (epoch ms).' },
                  apiKeyId: { type: ['string', 'null'], description: 'Scoped Virtual Key ID.' },
                  modelRequested: { type: 'string', description: 'Requested model or router alias.' },
                  modelServed: { type: 'string', description: 'Canonical model served.' },
                  provider: { type: 'string', description: 'Upstream provider ID.' },
                  status: { type: 'integer', description: 'HTTP status code.' },
                  latencyMs: { type: 'integer', minimum: 0, description: 'Total request latency in ms.' },
                  receiptId: { type: ['string', 'null'], description: 'Ed25519 receipt ID if persisted.' },
                },
              },
            },
            totalsInWindow: {
              type: 'object',
              description: 'Aggregated totals across the requested lookback window.',
              required: ['requests', 'promptTokens', 'completionTokens'],
              properties: {
                requests: { type: 'integer', minimum: 0, description: 'Total requests in window.' },
                promptTokens: { type: 'integer', minimum: 0, description: 'Total prompt tokens.' },
                completionTokens: { type: 'integer', minimum: 0, description: 'Total completion tokens.' },
                cachedTokens: { type: 'integer', minimum: 0, description: 'Total cached prompt tokens.' },
                cacheHits: { type: 'integer', minimum: 0, description: 'Total edge cache hits.' },
                errors: { type: 'integer', minimum: 0, description: 'Total errors.' },
                failovers: { type: 'integer', minimum: 0, description: 'Total failovers.' },
                avgLatencyMs: { type: 'number', minimum: 0, description: 'Average latency in ms.' },
                estimatedUsdSaved: { type: 'number', minimum: 0, description: 'Estimated retail USD saved.' },
              },
            },
          },
        },
        FailoverComboStep: {
          type: 'object',
          description: 'Single ordered hop inside a custom `wireseal/combo/<slug>` failover chain.',
          required: ['modelId'],
          properties: {
            modelId: { type: 'string', minLength: 1, maxLength: 200, description: 'Canonical Wireseal model ID.' },
            provider: {
              type: 'string',
              enum: providerIdEnum,
              description: 'Optional upstream provider pin for this failover step.',
            },
          },
        },
        FailoverCombo: {
          type: 'object',
          description: 'Saved custom ordered failover preset addressable as `wireseal/combo/<slug>`.',
          required: ['id', 'slug', 'name', 'steps', 'zdrOnly'],
          properties: {
            id: { type: 'string', description: 'Unique combo preset ID (`cmb_...`).' },
            slug: { type: 'string', description: 'URL-safe slug referenced in `wireseal/combo/<slug>`.' },
            name: { type: 'string', description: 'Human-readable preset name.' },
            steps: {
              type: 'array',
              minItems: 1,
              maxItems: 8,
              description: 'Ordered fallback model steps tried sequentially on 402/429/5xx.',
              items: { $ref: '#/components/schemas/FailoverComboStep' },
            },
            zdrOnly: { type: 'boolean', description: 'Enforce fail-closed Zero Data Retention across all steps.' },
            createdAt: { type: 'string', format: 'date-time', description: 'Creation timestamp.' },
            updatedAt: { type: 'string', format: 'date-time', description: 'Last update timestamp.' },
          },
        },
        ComboListResponse: {
          type: 'object',
          description: 'List of authenticated user custom failover combos.',
          required: ['combos', 'maxCombos', 'maxSteps'],
          properties: {
            combos: {
              type: 'array',
              description: 'Saved failover combo presets.',
              items: { $ref: '#/components/schemas/FailoverCombo' },
            },
            maxCombos: { type: 'integer', minimum: 1, description: 'Maximum custom combos per account (10).' },
            maxSteps: { type: 'integer', minimum: 1, description: 'Maximum ordered steps per combo (8).' },
          },
        },
        ComboUpsertRequest: {
          type: 'object',
          description: 'Payload to create or update a custom ordered failover combo.',
          required: ['slug', 'name', 'steps'],
          properties: {
            id: { type: 'string', minLength: 1, maxLength: 128, description: 'Existing combo ID (optional on PUT).' },
            slug: {
              type: 'string',
              minLength: 2,
              maxLength: 32,
              pattern: '^[a-z0-9][a-z0-9-]{1,31}$',
              description: 'Lowercase alphanumeric/hyphen slug addressable via `wireseal/combo/<slug>`.',
            },
            name: { type: 'string', minLength: 1, maxLength: 64, description: 'Display name for the combo preset.' },
            steps: {
              type: 'array',
              minItems: 1,
              maxItems: 8,
              description: `Ordered list of 1 to ${MAX_COMBO_STEPS} model failover steps.`,
              items: { $ref: '#/components/schemas/FailoverComboStep' },
            },
            zdrOnly: {
              type: 'boolean',
              default: false,
              description: 'Restrict every step in the combo to fail-closed Zero Data Retention routes.',
            },
          },
        },
        ComboMutationResponse: {
          type: 'object',
          description: 'Result of creating or updating a custom failover combo.',
          required: ['combo', 'kvPurged'],
          properties: {
            combo: { $ref: '#/components/schemas/FailoverCombo' },
            kvPurged: { type: 'boolean', description: 'Whether the user combo cache was purged from Edge KV.' },
          },
        },
        DeleteComboRequest: {
          type: 'object',
          description: 'Target combo identifier (`id` or `slug`) to delete.',
          properties: {
            id: { type: 'string', minLength: 1, maxLength: 128, description: 'Combo preset ID to delete.' },
            slug: { type: 'string', minLength: 2, maxLength: 32, description: 'Combo preset slug to delete.' },
          },
        },
        ComboDeleteResponse: {
          type: 'object',
          description: 'Confirmation that a custom failover combo was deleted.',
          required: ['deleted', 'kvPurged'],
          properties: {
            deleted: { type: 'boolean', description: 'Always true when deleted.' },
            id: { type: 'string', description: 'Deleted combo ID when supplied.' },
            slug: { type: 'string', description: 'Deleted combo slug when supplied.' },
            kvPurged: { type: 'boolean', description: 'Whether the combo Edge KV cache was purged.' },
          },
        },
        ProviderBalanceSummary: {
          type: 'object',
          description: 'Result of a balance or catalog check for a connected provider.',
          required: ['ok', 'isFreeTier', 'label'],
          properties: {
            ok: { type: 'boolean', description: 'Whether the provider check succeeded.' },
            catalogOnly: { type: 'boolean', description: 'True for a successful model or voice listing. No account tier, remaining allowance or inference access was established.' },
            isFreeTier: { type: 'boolean', description: 'Ignore when ok is false or catalogOnly is true. OpenRouter reports payment history separately from its free-model allowance.' },
            limitRemaining: { type: ['number', 'null'], description: 'Remaining provider units. For OpenRouter this is the per-key USD spending cap remaining.' },
            usageDaily: { type: ['number', 'null'], description: 'Daily usage in provider units. OpenRouter reports USD.' },
            freeModelDailyRequests: {
              type: 'object',
              description: 'OpenRouter UTC :free allowance reported for the selected credential. Other keys on the same account share it.',
              required: ['limit', 'used', 'remaining', 'observedAtMs'],
              properties: {
                limit: { type: 'integer', minimum: 1 },
                used: { type: 'integer', minimum: 0 },
                remaining: { type: 'integer', minimum: 0 },
                observedAtMs: { type: 'integer', description: 'Unix time in milliseconds.' },
              },
            },
            label: { type: 'string', description: 'Human-readable quota status label.' },
          },
        },
        CredentialBalancesResponse: {
          type: 'object',
          description: 'Balance or catalog checks keyed by upstream provider ID.',
          required: ['balances'],
          properties: {
            balances: {
              type: 'object',
              description: 'Map of upstream provider ID to balance or catalog check.',
              additionalProperties: { $ref: '#/components/schemas/ProviderBalanceSummary' },
            },
          },
        },
        ModelStatusEntry: {
          type: 'object',
          description: 'Live multi-provider availability and passive telemetry snapshot for a single model.',
          required: ['id', 'status'],
          properties: {
            id: { type: 'string', description: 'Canonical model ID.' },
            status: { type: 'string', description: 'Live availability state (`online`, `degraded`, `offline`).' },
            p50TtftMs: { type: ['number', 'null'], description: 'Observed median time-to-first-token in ms.' },
            p50TokPerSec: { type: ['number', 'null'], description: 'Observed median generation throughput.' },
            uptime24h: { type: ['number', 'null'], description: '24-hour rolling success ratio (0..1).' },
          },
        },
        GatewayStatusResponse: {
          type: 'object',
          description: 'Consolidated live Gateway multi-provider availability, passive telemetry, and quantization status.',
          required: ['updatedAt', 'models'],
          properties: {
            updatedAt: { type: 'string', format: 'date-time', description: 'UTC timestamp of latest status snapshot.' },
            models: {
              type: 'array',
              description: 'Live availability and telemetry status entries per model.',
              items: { $ref: '#/components/schemas/ModelStatusEntry' },
            },
            byId: {
              type: 'object',
              description: 'Dictionary of live model status objects keyed by canonical model ID.',
              additionalProperties: { $ref: '#/components/schemas/ModelStatusEntry' },
            },
          },
        },
        PortalStatusResponse: {
          type: 'object',
          description: 'Web Portal enriched live model registry, provider metadata, and latest Merkle checkpoint summary.',
          required: ['updatedAt', 'models', 'providers'],
          properties: {
            updatedAt: { type: 'string', format: 'date-time', description: 'UTC timestamp of snapshot.' },
            models: {
              type: 'array',
              description: 'Enriched live model status entries with `id` and `modelId` parity.',
              items: {
                type: 'object',
                required: ['id', 'modelId', 'status'],
                properties: {
                  id: { type: 'string', description: 'Canonical model ID.' },
                  modelId: { type: 'string', description: 'Canonical model ID alias for parity.' },
                  status: { type: 'string', description: 'Live availability state.' },
                },
              },
            },
            providers: {
              type: 'array',
              description: 'Zero-card upstream provider metadata entries.',
              items: {
                type: 'object',
                required: ['id', 'name'],
                properties: {
                  id: { type: 'string', description: 'Upstream provider ID.' },
                  name: { type: 'string', description: 'Display name of the provider.' },
                  privacyPolicy: { type: 'string', description: 'Provider ZDR / privacy classification.' },
                },
              },
            },
            checkpoint: {
              type: ['object', 'null'],
              description: 'Latest C2SP Merkle transparency log checkpoint summary if published.',
              properties: {
                origin: { type: 'string', description: 'C2SP log origin string.' },
                treeSize: { type: 'integer', minimum: 0, description: 'Merkle tree leaf count.' },
                rootHash: { type: 'string', description: 'Base64 Merkle root hash.' },
              },
            },
          },
        },
        ObservatoryResponse: {
          type: 'object',
          description: 'Live 24-hour Free AI Observatory benchmark telemetry across zero-card providers.',
          required: ['object', 'generated_at', 'window', 'data_source', 'summary', 'providers', 'fastest_routes'],
          properties: {
            object: {
              type: 'string',
              enum: ['observatory_snapshot'],
              description: 'Snapshot object discriminator.',
            },
            generated_at: {
              type: 'string',
              format: 'date-time',
              description: 'Snapshot generation timestamp (UTC ISO-8601).',
            },
            window: {
              type: 'string',
              enum: ['24h'],
              description: 'Rolling aggregation window.',
            },
            data_source: {
              type: 'string',
              enum: ['analytics-engine', 'live-rolling-kv', 'catalog-baseline'],
              description: 'Live telemetry data backing this snapshot.',
            },
            summary: {
              type: 'object',
              description: '24-hour global telemetry summary.',
              required: [
                'total_providers',
                'zdr_providers',
                'oauth_providers',
                'observed_providers_24h',
                'total_observed_calls_24h',
                'global_success_rate_pct',
                'global_429_rate_pct',
                'median_ttft_ms',
              ],
              properties: {
                total_providers: { type: 'integer', minimum: 0, description: 'Total cataloged zero-card providers.' },
                zdr_providers: { type: 'integer', minimum: 0, description: 'Providers with ZDR privacy posture.' },
                oauth_providers: { type: 'integer', minimum: 0, description: 'Providers supporting 1-Click OAuth.' },
                observed_providers_24h: { type: 'integer', minimum: 0, description: 'Providers with observed live calls in the last 24h.' },
                total_observed_calls_24h: { type: 'integer', minimum: 0, description: 'Observed inference calls over 24 hours.' },
                global_success_rate_pct: { type: ['number', 'null'], minimum: 0, maximum: 100, description: 'Overall 24h success percentage (0..100).' },
                global_429_rate_pct: { type: ['number', 'null'], minimum: 0, maximum: 100, description: 'Overall 24h HTTP 429 rate-limit percentage (0..100).' },
                median_ttft_ms: { type: ['number', 'null'], description: 'Global p50 TTFT in ms.' },
              },
            },
            providers: {
              type: 'array',
              description: 'Per-provider 24-hour latency, throughput, and 429 reliability metrics.',
              items: {
                type: 'object',
                required: ['provider', 'name', 'authMode', 'zdr', 'activeModelsCount', 'observedCalls24h'],
                properties: {
                  provider: { type: 'string', description: 'Upstream provider ID.' },
                  name: { type: 'string', description: 'Human-readable provider name.' },
                  authMode: { type: 'string', enum: ['oauth', 'zero-signup', 'byok'], description: 'Provider credential access mode.' },
                  zdr: { type: 'boolean', description: 'Whether the provider offers Zero Data Retention.' },
                  activeModelsCount: { type: 'integer', minimum: 0, description: 'Number of active catalog models served by this provider.' },
                  observedCalls24h: { type: 'integer', minimum: 0, description: 'Total observed calls over the last 24h.' },
                  successRatePct: { type: ['number', 'null'], minimum: 0, maximum: 100, description: 'Success percentage (0..100).' },
                  rateLimit429Pct: { type: ['number', 'null'], minimum: 0, maximum: 100, description: 'HTTP 429 rate-limit percentage (0..100).' },
                  p50TtftMs: { type: ['number', 'null'], description: 'p50 time-to-first-token (ms).' },
                  p95TtftMs: { type: ['number', 'null'], description: 'p95 time-to-first-token (ms).' },
                  p50TokPerSec: { type: ['number', 'null'], description: 'p50 tokens/second.' },
                  avgLatencyMs: { type: ['number', 'null'], description: 'Average end-to-end latency (ms).' },
                  lastObservedAt: { type: ['string', 'null'], format: 'date-time', description: 'Most recent observation timestamp.' },
                },
              },
            },
            fastest_routes: {
              type: 'array',
              description: 'Fastest live observed model-provider routes ranked by throughput and TTFT.',
              items: {
                type: 'object',
                required: ['modelId', 'provider', 'providerName', 'zdr', 'observedCalls24h'],
                properties: {
                  modelId: { type: 'string', description: 'Canonical model ID.' },
                  provider: { type: 'string', description: 'Upstream provider ID.' },
                  providerName: { type: 'string', description: 'Human-readable provider name.' },
                  zdr: { type: 'boolean', description: 'Whether this route enforces ZDR.' },
                  observedCalls24h: { type: 'integer', minimum: 0, description: 'Observed calls on this route over 24h.' },
                  successRatePct: { type: ['number', 'null'], minimum: 0, maximum: 100, description: 'Route 24h success percentage (0..100).' },
                  p50TtftMs: { type: ['number', 'null'], description: 'Median TTFT in ms.' },
                  p50TokPerSec: { type: ['number', 'null'], description: 'Median tokens/second.' },
                  lastObservedAt: { type: ['string', 'null'], format: 'date-time', description: 'Most recent observation timestamp.' },
                },
              },
            },
          },
        },
        AccountQuotasResponse: {
          type: 'object',
          description:
            'Live per-provider usage counters, active 402/429 cooldowns, upstream rate-limit header snapshots, disabled zero-signup pools, and offline provider telemetry for the authenticated account.',
          required: [
            'available',
            'userId',
            'day',
            'byProvider',
            'activeCooldowns',
            'upstreamRateLimits',
            'disabledZeroSignupProviders',
            'offlineProviders',
            'providerDefaults',
          ],
          properties: {
            available: { type: 'boolean', description: 'Whether live account quota telemetry is available.' },
            userId: { type: 'string', description: 'Authenticated account ID.' },
            day: { type: 'string', description: 'Current UTC day bucket (YYYY-MM-DD).' },
            byProvider: {
              type: 'object',
              description: 'Today’s completed request count keyed by upstream provider ID.',
              additionalProperties: { type: 'integer' },
            },
            activeCooldowns: {
              type: 'array',
              description: 'Active per-provider HTTP 402/429 cooldown timers.',
              items: { $ref: '#/components/schemas/ProviderCooldownEntry' },
            },
            upstreamRateLimits: {
              type: 'array',
              description: 'Latest observed upstream rate-limit header snapshots.',
              items: { $ref: '#/components/schemas/ProviderRateLimitSnapshot' },
            },
            disabledZeroSignupProviders: {
              type: 'array',
              description: 'Zero-signup Free Cloud pools explicitly opted out by the user.',
              items: { type: 'string' },
            },
            offlineProviders: {
              type: 'array',
              description: 'Upstream providers currently detected offline or experiencing active outages.',
              items: { type: 'string' },
            },
            providerDefaults: {
              type: 'object',
              description: 'Published default free-tier rate window baselines keyed by provider ID.',
              additionalProperties: {
                type: 'object',
                description: 'Default free-tier rate limits published for a provider.',
                properties: {
                  rpm: { type: ['integer', 'null'], description: 'Published requests-per-minute baseline.' },
                  rpd: { type: ['integer', 'null'], description: 'Published requests-per-day baseline.' },
                  tpd: { type: ['integer', 'null'], description: 'Published tokens-per-day baseline.' },
                },
              },
            },
          },
        },
        ClearCooldownsRequest: {
          type: 'object',
          description: 'Request payload to clear active HTTP 402/429 cooldowns for one provider slot or all providers.',
          properties: {
            provider: {
              type: 'string',
              enum: providerIdEnum,
              description: 'Target upstream provider to clear (mutually exclusive with clearAll: true).',
            },
            keyLabel: {
              type: 'string',
              minLength: 1,
              maxLength: 64,
              description: 'Optional credential slot label (e.g. primary, backup-2).',
            },
            clearAll: {
              type: 'boolean',
              description: 'Set true to clear all active provider cooldowns for the account.',
            },
          },
        },
        ClearCooldownsResponse: {
          type: 'object',
          description: 'Confirmation payload detailing cleared provider cooldown entries.',
          required: ['cleared', 'clearedCount'],
          properties: {
            cleared: { type: 'boolean', description: 'Whether the reset operation succeeded.' },
            clearedCount: { type: 'integer', minimum: 0, description: 'Number of cooldown entries removed.' },
            provider: { type: ['string', 'null'], description: 'Specific provider cleared, or null when clearAll was used.' },
          },
        },
        IncidentEntry: {
          type: 'object',
          description: 'Persisted cryptographic drift, silent-swap, Anti-StealC tool-block, or quarantine incident record.',
          required: ['id', 'type', 'detectedAt'],
          properties: {
            id: { type: 'string', description: 'Incident record identifier.' },
            type: {
              type: 'string',
              description: 'Incident category (`silent-swap`, `quantization-drift`, `tool-blocked`, `quarantine`).',
            },
            modelId: { type: 'string', description: 'Affected canonical model ID.' },
            provider: { type: 'string', description: 'Affected upstream provider ID.' },
            summary: { type: 'string', description: 'Human-readable summary of the detected anomaly.' },
            receiptId: { type: ['string', 'null'], description: 'Associated signed Ed25519 receipt ID if recorded.' },
            detectedAt: { type: 'string', format: 'date-time', description: 'UTC timestamp when detected.' },
          },
        },
        IncidentListResponse: {
          type: 'object',
          description: 'Cursor-paginated chronological feed of verified Gateway drift, silent-swap, and quarantine incidents.',
          required: ['incidents'],
          properties: {
            incidents: {
              type: 'array',
              description: 'Ordered incident records (newest first).',
              items: { $ref: '#/components/schemas/IncidentEntry' },
            },
            count: { type: 'integer', minimum: 0, description: 'Number of incidents returned.' },
          },
        },
        ReceiptPayload: {
          type: 'object',
          description: 'Signed Ed25519 Wireseal cryptographic receipt (SHA-256 digests only, zero plaintext prompts or completions).',
          required: ['receiptId', 'modelRequested', 'modelServed', 'upstreamProvider', 'signature'],
          properties: {
            receiptId: { type: 'string', description: 'Unique receipt identifier (`rcpt_...`).' },
            modelRequested: { type: 'string', description: 'Exact model or alias requested.' },
            modelServed: { type: 'string', description: 'Canonical model served upstream.' },
            upstreamProvider: { type: 'string', description: 'Upstream zero-card provider ID.' },
            proofTier: {
              type: 'string',
              enum: ['T1-Audited', 'T2-Proven', 'T3-Attested'],
              description: 'Authenticity proof tier.',
            },
            requestSha256: { type: 'string', description: 'Hex SHA-256 digest of the canonical request.' },
            responseSha256: { type: 'string', description: 'Hex SHA-256 digest of the canonical response.' },
            signature: { type: 'string', description: 'Base64url Ed25519 signature over canonical receipt JSON.' },
            keyId: { type: 'string', description: 'Signing JWK `kid` matching `/.well-known/wireseal-jwks.json`.' },
            createdAt: { type: 'string', format: 'date-time', description: 'UTC timestamp when sealed.' },
          },
        },
        JwkEntry: {
          type: 'object',
          description: 'RFC 7517 Ed25519 public JSON Web Key for offline receipt verification.',
          required: ['kty', 'crv', 'kid', 'x'],
          properties: {
            kty: { type: 'string', enum: ['OKP'], description: 'Key type (`OKP`).' },
            crv: { type: 'string', enum: ['Ed25519'], description: 'Elliptic curve (`Ed25519`).' },
            alg: { type: 'string', enum: ['EdDSA'], description: 'Signature algorithm (`EdDSA`).' },
            use: { type: 'string', enum: ['sig'], description: 'Public key use (`sig`).' },
            kid: { type: 'string', description: 'Unique key identifier.' },
            x: { type: 'string', description: 'Base64url-encoded 32-byte Ed25519 public key.' },
          },
        },
        JwksResponse: {
          type: 'object',
          description: 'RFC 7517 JSON Web Key Set containing Wireseal Ed25519 public verification keys.',
          required: ['keys'],
          properties: {
            keys: {
              type: 'array',
              description: 'Active and recently rotated Ed25519 public verification keys.',
              items: { $ref: '#/components/schemas/JwkEntry' },
            },
          },
        },
        DecisionQuestionSpec: {
          type: 'object',
          description: 'Calibrated decision question schema supporting noul/predicate, choice, score, and locate evaluations.',
          required: ['type'],
          properties: {
            type: {
              type: 'string',
              enum: ['noul', 'predicate', 'choice', 'score', 'locate'],
              description: 'Evaluation primitive type.',
            },
            question: { type: 'string', description: 'Evaluation prompt or predicate description.' },
            choices: {
              type: 'array',
              items: { type: 'string' },
              description: 'Enumerated categorical choices for `choice` questions.',
            },
            criteria: {
              type: 'object',
              description: 'True/false criteria automatically translated to provider-native schema fields.',
              properties: {
                true: { type: 'string', description: 'Condition under which predicate evaluates true.' },
                false: { type: 'string', description: 'Condition under which predicate evaluates false.' },
              },
            },
          },
        },
        DecisionRequest: {
          type: 'object',
          description: 'Unified Calibrated Decision / System One evaluation request. Requires `questions` and either `input` or `state`.',
          required: ['questions'],
          anyOf: [{ required: ['input'] }, { required: ['state'] }],
          properties: {
            model: flexibleModelSchema(
              'Calibrated Decision model ID or `wireseal/decision` router alias.',
              mediaIds('decision'),
              'wireseal/decision',
            ),
            input: {
              type: 'string',
              minLength: 1,
              description: 'Text or JSON-serialized state to evaluate (alias of `state`).',
            },
            state: {
              type: 'string',
              minLength: 1,
              description: 'Text or JSON-serialized state to evaluate (alias of `input`).',
            },
            questions: {
              type: 'object',
              minProperties: 1,
              description:
                'Non-empty map of question IDs to calibrated schemas (`noul`/`predicate`, `choice`, `score`, `locate`). Wireseal translates criteria fields automatically per upstream provider.',
              additionalProperties: { $ref: '#/components/schemas/DecisionQuestionSpec' },
            },
            provider: { $ref: '#/components/schemas/ProviderRoutingPreferences' },
          },
        },
        DecisionAnswerEntry: {
          type: 'object',
          description: 'Calibrated verdict and probability score for a single decision question.',
          anyOf: [
            { required: ['verdict'] },
            { required: ['probability'] },
            { required: ['score'] },
          ],
          properties: {
            verdict: { type: 'string', description: 'Selected boolean label, choice value, or rubric verdict.' },
            probability: {
              type: 'number',
              minimum: 0,
              maximum: 1,
              description: 'Calibrated probability score between 0 and 1.',
            },
            score: { type: 'number', description: 'Numeric score for rubric/score question types.' },
            rationale: { type: 'string', description: 'Optional brief justification when emitted.' },
          },
        },
        DecisionResponse: {
          type: 'object',
          description: 'Calibrated decision verdict payload sealed with Ed25519 receipt headers.',
          required: ['model', 'answers'],
          properties: {
            id: { type: 'string', description: 'Decision evaluation identifier.' },
            model: { type: 'string', description: 'Canonical decision model ID served.' },
            answers: {
              type: 'object',
              description: 'Map of question IDs to calibrated verdicts, probabilities, and confidence scores.',
              additionalProperties: { $ref: '#/components/schemas/DecisionAnswerEntry' },
            },
          },
        },
        ImageGenerationRequest: {
          type: 'object',
          description: 'OpenAI-compatible image generation and editing request payload.',
          required: ['prompt'],
          properties: {
            model: flexibleModelSchema(
              'Canonical free image model ID or `wireseal/image` router alias.',
              mediaIds('image'),
              'wireseal/image',
            ),
            prompt: { type: 'string', minLength: 1, description: 'Text description of the image to generate or edit.' },
            size: { type: 'string', default: '1024x1024', description: 'Target output resolution (e.g. `1024x1024`).' },
            n: { type: 'integer', minimum: 1, maximum: 4, default: 1, description: 'Number of images to generate.' },
            steps: { type: 'integer', minimum: 1, maximum: 50, description: 'Optional diffusion inference steps.' },
            seed: { type: 'integer', description: 'Optional deterministic generation seed.' },
            image: { type: 'string', description: 'Optional HTTPS URL or base64 data URI source image for editing.' },
            response_format: {
              type: 'string',
              enum: ['b64_json', 'url'],
              default: 'b64_json',
              description: 'Requested image payload encoding.',
            },
          },
        },
        ImageGenerationResponse: {
          type: 'object',
          description: 'OpenAI-compatible image generation payload sealed with Ed25519 headers.',
          required: ['created', 'data'],
          properties: {
            created: { type: 'integer', description: 'Unix timestamp (seconds) of image creation.' },
            model: { type: 'string', description: 'Canonical image model ID served.' },
            data: {
              type: 'array',
              description: 'Generated image artifact entries.',
              items: {
                type: 'object',
                properties: {
                  b64_json: { type: 'string', description: 'Base64-encoded image bytes.' },
                  url: { type: 'string', format: 'uri', description: 'Temporary image URL when returned.' },
                  revised_prompt: { type: 'string', description: 'Provider-revised prompt if applicable.' },
                },
              },
            },
          },
        },
        SpeechRequest: {
          type: 'object',
          description: 'OpenAI-compatible Text-to-Speech synthesis request payload.',
          required: ['input'],
          properties: {
            model: flexibleModelSchema(
              'Canonical TTS model ID or `wireseal/tts` router alias.',
              mediaIds('audio-tts'),
              'wireseal/tts',
            ),
            input: { type: 'string', minLength: 1, description: 'Plaintext script to synthesize into speech audio.' },
            voice: { type: 'string', default: 'alloy', description: 'Voice name or provider-specific voice ID.' },
            response_format: {
              type: 'string',
              enum: ['mp3', 'wav', 'opus', 'aac', 'flac'],
              default: 'mp3',
              description: 'Desired output audio container format.',
            },
            speed: { type: 'number', minimum: 0.25, maximum: 4, default: 1, description: 'Playback speed multiplier.' },
          },
        },
        SpeechMetadataResponse: {
          type: 'object',
          description: 'JSON metadata envelope returned when speech synthesis yields structured output (binary audio uses `audio/mpeg` or `audio/wav`).',
          required: ['model', 'content_type'],
          properties: {
            model: { type: 'string', description: 'Canonical TTS model ID served.' },
            content_type: { type: 'string', description: 'Synthesized audio MIME type (`audio/mpeg`, `audio/wav`).' },
            audio_b64: { type: 'string', description: 'Optional base64-encoded audio payload.' },
          },
        },
        AudioTranscriptionRequest: {
          type: 'object',
          description: 'OpenAI Whisper-compatible multipart/form-data audio transcription payload.',
          required: ['file'],
          properties: {
            file: {
              type: 'string',
              format: 'binary',
              description: 'Audio file binary to transcribe (up to 25 MiB; mp3, wav, m4a, webm, ogg, flac).',
            },
            model: flexibleModelSchema(
              'Canonical STT model ID or `wireseal/stt` router alias.',
              mediaIds('audio-stt'),
              'wireseal/stt',
            ),
            language: { type: 'string', description: 'Optional ISO-639-1 input language hint (e.g. `en`, `es`, `fa`).' },
            prompt: { type: 'string', description: 'Optional vocabulary or context prompt to guide transcription.' },
            response_format: {
              type: 'string',
              enum: ['json', 'text', 'verbose_json'],
              default: 'json',
              description: 'Desired transcript formatting.',
            },
          },
        },
        AudioTranscriptionResponse: {
          type: 'object',
          description: 'OpenAI Whisper-compatible JSON transcription output.',
          required: ['text'],
          properties: {
            text: { type: 'string', description: 'Transcribed speech text.' },
            language: { type: 'string', description: 'Detected spoken language code if available.' },
            duration: { type: 'number', minimum: 0, description: 'Audio duration in seconds if reported.' },
          },
        },
        EmbeddingRequest: {
          type: 'object',
          description: 'OpenAI-compatible text & multimodal embeddings request payload.',
          required: ['input'],
          properties: {
            model: flexibleModelSchema(
              'Canonical embedding model ID or `wireseal/embed` router alias.',
              mediaIds('embeddings'),
              'wireseal/embed',
            ),
            input: {
              type: 'string',
              description: 'Text string to embed (endpoint also accepts an array of strings or multimodal content parts).',
            },
            dimensions: { type: 'integer', minimum: 1, description: 'Optional output vector dimensionality truncation.' },
            task_type: { type: 'string', description: 'Optional embedding task hint (e.g. `RETRIEVAL_QUERY`, `RETRIEVAL_DOCUMENT`).' },
            encoding_format: {
              type: 'string',
              enum: ['float', 'base64'],
              default: 'float',
              description: 'Vector representation format.',
            },
          },
        },
        EmbeddingResponse: {
          type: 'object',
          description: 'OpenAI-compatible embeddings vector list.',
          required: ['object', 'model', 'data'],
          properties: {
            object: { type: 'string', enum: ['list'], description: 'Collection discriminator (`list`).' },
            model: { type: 'string', description: 'Canonical embedding model ID served.' },
            data: {
              type: 'array',
              description: 'Generated embedding vectors in input order.',
              items: {
                type: 'object',
                required: ['object', 'index', 'embedding'],
                properties: {
                  object: { type: 'string', enum: ['embedding'], description: 'Item discriminator.' },
                  index: { type: 'integer', minimum: 0, description: 'Zero-based input index.' },
                  embedding: {
                    type: 'array',
                    items: { type: 'number' },
                    description: 'Floating-point embedding vector.',
                  },
                },
              },
            },
          },
        },
        RerankRequest: {
          type: 'object',
          description: 'Cross-encoder RAG document reranking request payload.',
          required: ['query', 'documents'],
          properties: {
            model: flexibleModelSchema(
              'Canonical reranker model ID or `wireseal/rerank` router alias.',
              mediaIds('rerank'),
              'wireseal/rerank',
            ),
            query: { type: 'string', minLength: 1, description: 'Search query string to rank documents against.' },
            documents: {
              type: 'array',
              minItems: 1,
              items: { type: 'string' },
              description: 'Candidate document passages to score and rank.',
            },
            top_n: { type: 'integer', minimum: 1, description: 'Optional maximum number of highest-scoring passages to return.' },
          },
        },
        RerankResponse: {
          type: 'object',
          description: 'Cross-encoder relevance scores sorted from highest to lowest.',
          required: ['model', 'results'],
          properties: {
            model: { type: 'string', description: 'Canonical reranker model ID served.' },
            results: {
              type: 'array',
              description: 'Ranked candidate passages with relevance scores.',
              items: {
                type: 'object',
                required: ['index', 'relevance_score'],
                properties: {
                  index: { type: 'integer', minimum: 0, description: 'Original index in input `documents` array.' },
                  relevance_score: { type: 'number', description: 'Calibrated cross-encoder relevance score.' },
                  document: { type: 'string', description: 'Matched document text when included.' },
                },
              },
            },
          },
        },
        OcrRequest: {
          type: 'object',
          description: 'Structured document, receipt, and table OCR extraction request.',
          required: ['image_url'],
          properties: {
            model: flexibleModelSchema(
              'Canonical OCR model ID or `wireseal/ocr` router alias.',
              mediaIds('ocr'),
              'wireseal/ocr',
            ),
            image_url: {
              type: 'string',
              minLength: 1,
              description: 'Public HTTPS image URL or base64 `data:image/...` URI to extract text and tables from.',
            },
            prompt: { type: 'string', description: 'Optional extraction instruction (e.g. extract Markdown tables).' },
          },
        },
        OcrResponse: {
          type: 'object',
          description: 'Structured OCR text and layout extraction payload.',
          required: ['model', 'text'],
          properties: {
            model: { type: 'string', description: 'Canonical OCR model ID served.' },
            text: { type: 'string', description: 'Extracted plaintext or Markdown document content.' },
            blocks: {
              type: 'array',
              description: 'Optional structured bounding-box text regions.',
              items: {
                type: 'object',
                properties: {
                  text: { type: 'string', description: 'Recognized block text.' },
                  confidence: { type: 'number', minimum: 0, maximum: 1, description: 'Recognition confidence.' },
                },
              },
            },
          },
        },
        ThreeDGenerationRequest: {
          type: 'object',
          description: 'Text-to-3D or Image-to-3D `.glb` mesh generation request (Microsoft TRELLIS).',
          properties: {
            model: flexibleModelSchema(
              'Canonical 3D generation model ID or `wireseal/3d` router alias.',
              mediaIds('3d'),
              'wireseal/3d',
            ),
            prompt: { type: 'string', description: 'Text description of the 3D object to synthesize (required if `image` is omitted).' },
            image: { type: 'string', description: 'Optional public HTTPS URL or base64 data URI conditioning image.' },
            seed: { type: 'integer', description: 'Optional deterministic generation seed.' },
            slat_cfg_scale: { type: 'number', description: 'Optional structured latent guidance scale.' },
            ss_cfg_scale: { type: 'number', description: 'Optional sparse structure guidance scale.' },
            samples: { type: 'integer', minimum: 1, maximum: 4, description: 'Number of mesh candidates to generate.' },
          },
        },
        ThreeDGenerationResponse: {
          type: 'object',
          description: 'Completed 3D `.glb` mesh generation payload (binary downloads return `model/gltf-binary`).',
          required: ['model', 'status'],
          properties: {
            model: { type: 'string', description: 'Canonical 3D model ID served.' },
            status: { type: 'string', enum: ['completed'], description: 'Completion state.' },
            artifact_url: { type: 'string', format: 'uri', description: 'Download URL for the `.glb` mesh when returned.' },
            b64_glb: { type: 'string', description: 'Base64-encoded `.glb` binary when returned inline.' },
          },
        },
        VideoGenerationRequest: {
          type: 'object',
          description: 'World and physics video synthesis request payload (e.g. NVIDIA Cosmos 3).',
          required: ['prompt'],
          properties: {
            model: flexibleModelSchema(
              'Canonical video generation model ID.',
              mediaIds('video'),
              mediaIds('video')[0],
            ),
            prompt: { type: 'string', minLength: 1, description: 'Scene and motion prompt for video generation.' },
            image: { type: 'string', description: 'Optional public HTTPS URL or base64 data URI starting frame.' },
            duration: { type: 'number', minimum: 1, maximum: 30, description: 'Requested clip duration in seconds.' },
            size: { type: 'string', description: 'Optional video resolution (e.g. `1280x720`).' },
            aspect_ratio: { type: 'string', description: 'Optional aspect ratio (e.g. `16:9`, `9:16`, `1:1`).' },
          },
        },
        VideoGenerationResponse: {
          type: 'object',
          description: 'Completed video generation response payload.',
          required: ['model', 'status'],
          properties: {
            model: { type: 'string', description: 'Canonical video model ID served.' },
            status: { type: 'string', enum: ['completed'], description: 'Completion state.' },
            video_url: { type: 'string', format: 'uri', description: 'URL to retrieve the synthesized video clip.' },
            b64_video: { type: 'string', description: 'Base64-encoded video payload when returned inline.' },
          },
        },
        TransparencyPublicationResponse: PUBLICATION_RESPONSE_SCHEMA,
        TransparencyCheckpointResponse: {
          type: 'object',
          description: 'Latest C2SP tlog-checkpoint signed Merkle transparency log tree head.',
          required: ['origin', 'treeSize', 'rootHashBase64', 'note', 'updatedAt'],
          properties: {
            origin: { type: 'string', description: 'C2SP transparency log origin string.' },
            treeSize: { type: 'integer', minimum: 0, description: 'Number of sealed receipt leaves in the Merkle tree.' },
            rootHashBase64: { type: 'string', description: 'Base64-encoded RFC 6962 SHA-256 Merkle root hash.' },
            note: { type: 'string', description: 'Full C2SP signed-note checkpoint text.' },
            updatedAt: { type: 'string', format: 'date-time', description: 'Unsigned checkpoint storage timestamp.' },
          },
        },
        OAuthCimdResponse: {
          type: 'object',
          description: 'OAuth 2.1 Client ID Metadata Document (CIMD) for zero-registration Kilo Gateway connect.',
          required: ['client_id', 'client_name', 'redirect_uris', 'grant_types'],
          properties: {
            client_id: { type: 'string', format: 'uri', description: 'Canonical HTTPS client identifier URL.' },
            client_name: { type: 'string', description: 'Public application display name.' },
            client_uri: { type: 'string', format: 'uri', description: 'Application homepage URL.' },
            redirect_uris: {
              type: 'array',
              items: { type: 'string', format: 'uri' },
              description: 'Authorized OAuth 2.1 callback URIs.',
            },
            grant_types: {
              type: 'array',
              items: { type: 'string' },
              description: 'Supported OAuth 2.1 grant types.',
            },
            response_types: {
              type: 'array',
              items: { type: 'string' },
              description: 'Supported OAuth 2.1 response types.',
            },
            token_endpoint_auth_method: { type: 'string', description: 'Public client authentication method (`none`).' },
          },
        },
        NlwebEvidenceItem: {
          type: 'object',
          description: 'Single NLWeb v0.55 structured site evidence result with Schema.org WebPage metadata.',
          required: ['@type', 'url', 'name', 'description', 'score', 'schema_object'],
          properties: {
            '@type': { type: 'string', enum: ['WebPage'], description: 'Schema.org item type (`WebPage`).' },
            url: { type: 'string', format: 'uri', description: 'Canonical wireseal.dev resource URL.' },
            name: { type: 'string', description: 'Resource title or model/provider display name.' },
            description: { type: 'string', description: 'Concise factual evidence summary.' },
            score: { type: 'number', minimum: 0, maximum: 1, description: 'Normalized relevance score (0..1).' },
            schema_object: {
              type: 'object',
              description: 'Schema.org JSON-LD WebPage entity describing the matched evidence item.',
              required: ['@context', '@type', 'url', 'name', 'description', 'about'],
              properties: {
                '@context': {
                  type: 'string',
                  enum: ['https://schema.org'],
                  description: 'JSON-LD vocabulary URL (`https://schema.org`).',
                },
                '@type': { type: 'string', enum: ['WebPage'], description: 'Schema.org entity type (`WebPage`).' },
                url: { type: 'string', format: 'uri', description: 'Entity URL.' },
                name: { type: 'string', description: 'Entity title.' },
                description: { type: 'string', description: 'Entity summary.' },
                about: { type: 'string', description: 'Resource category (e.g. `LLM Model`, `Provider`, `Guide`).' },
              },
            },
          },
        },
        NlwebAskRequest: {
          type: 'object',
          description: 'NLWeb v0.55 natural-language site evidence search request.',
          required: ['query'],
          properties: {
            query: {
              type: 'string',
              minLength: 1,
              maxLength: 500,
              description:
                'Natural-language question or keyword query about Wireseal models, providers, pricing, receipts, or IDE setup (also accepts `{ text }` object form or `q` alias).',
            },
            q: {
              type: 'string',
              maxLength: 500,
              description: 'Optional shorthand query alias for `query`.',
            },
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 20,
              default: 8,
              description: 'Maximum number of structured evidence items to return.',
            },
            streaming: {
              type: 'boolean',
              default: false,
              description: 'When true, stream `start`, `result`, and `complete` events as Server-Sent Events.',
            },
            prefer: {
              type: 'object',
              description: 'NLWeb v0.55 delivery preferences object.',
              properties: {
                streaming: {
                  type: 'boolean',
                  description: 'Preferred SSE streaming mode (`false` for JSON response).',
                },
              },
            },
          },
        },
        NlwebAskResponse: {
          type: 'object',
          description: 'NLWeb v0.55 structured site evidence search response.',
          required: ['_meta', 'query', 'results'],
          properties: {
            _meta: {
              type: 'object',
              description: 'NLWeb v0.55 protocol response envelope metadata.',
              required: ['response_type', 'version'],
              properties: {
                response_type: {
                  type: 'string',
                  enum: ['answer'],
                  description: 'NLWeb response kind (`answer`).',
                },
                version: {
                  type: 'string',
                  enum: ['0.55'],
                  description: 'NLWeb protocol version (`0.55`).',
                },
              },
            },
            query: { type: 'string', description: 'Echoed natural-language search query.' },
            results: {
              type: 'array',
              description: 'Ranked NLWeb v0.55 evidence items with Schema.org objects.',
              items: { $ref: '#/components/schemas/NlwebEvidenceItem' },
            },
          },
        },
      },
    },
    paths: {
      '/health': {
        get: {
          tags: ['Catalog & Discovery'],
          summary: 'Check Wireseal edge gateway health and runtime status',
          description:
            'Unauthenticated liveness probe returning gateway service status, active receipt store driver, deployment environment, and current UTC timestamp.',
          security: [],
          responses: {
            '200': {
              description: 'Gateway worker health status payload.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/HealthResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/models': {
        get: {
          tags: ['Catalog & Discovery'],
          summary: 'List live-verified free LLMs, Multimodal, and Calibrated Decision models across zero-card providers',
          description:
            `Returns the OpenAI-compatible live model list enriched with benchmark (official Arena Elo & rank from ${ARENA_BENCHMARK_META.dataset}, ${ARENA_BENCHMARK_META.license}, snapshot ${ARENA_BENCHMARK_META.publishedAt}), x_verification, x_privacy and routes[].live_available. Unauthenticated requests return the full live catalog across zero-card providers. Authenticated requests (Authorization: Bearer wsl_live_...) automatically return only models immediately usable on the caller's enabled Free Cloud pools and connected OAuth/BYOK credentials (respecting scoped key allowlists and ZDR-only key policies); pass include_unconnected=true (or connected_only=false) to retrieve the full live catalog.`,
          security: [{}, { BearerAuth: [] }, { OAuth2: ['mcp:read'] }],
          parameters: [
            {
              name: 'include_offline',
              in: 'query',
              schema: { type: 'boolean', default: false },
              description: 'Include offline entries for inspection. Authenticated callers also pass connected_only=false to see routes outside the usable set. Check routes[].live_available before routing.',
            },
            {
              name: 'provider',
              in: 'query',
              schema: { type: 'string', enum: providerIdEnum },
              description: 'Restrict results to an upstream provider.',
            },
            {
              name: 'include_unconnected',
              in: 'query',
              required: false,
              schema: { type: 'boolean', default: false },
              description:
                'When authenticated with Bearer wsl_live_..., set include_unconnected=true to return the full live catalog instead of filtering to models usable on your connected pools.',
            },
            {
              name: 'connected_only',
              in: 'query',
              required: false,
              schema: { type: 'boolean' },
              description:
                'Explicitly control connected-pool filtering on authenticated requests (defaults to true when Bearer wsl_live_... is sent; pass connected_only=false to retrieve the full live catalog).',
            },
            {
              name: 'include_media',
              in: 'query',
              required: false,
              schema: { type: 'boolean', default: false },
              description: 'Include Multimodal & Decision models alongside LLMs.',
            },
            {
              name: 'modality',
              in: 'query',
              required: false,
              schema: {
                type: 'string',
                enum: [...new Set(MEDIA_MODELS.map((model) => model.modality))],
              },
              description: 'Filter by specific media or decision modality (e.g. modality=decision).',
            },
            {
              name: 'tab_group',
              in: 'query',
              required: false,
              schema: {
                type: 'string',
                enum: [...new Set(MEDIA_MODELS.map((model) => model.tabGroup))],
              },
              description:
                'Filter by portal tab group (e.g. tab_group=decision returns all Calibrated Decision models and wireseal/decision).',
            },
          ],
          responses: {
            '200': {
              description:
                'OpenAI-compatible model list enriched with x_verification, x_privacy and routes[].live_available.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ModelListResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/route/explain': {
        get: {
          ...explainOperation,
          parameters: [
            {
              name: 'model', in: 'query', required: true,
              description: 'Chat model, alias, chain or saved combo with optional routing modifiers.',
              schema: { type: 'string', example: 'wireseal/never-stop:fast' },
            },
            ...routingParameters,
          ],
        },
        post: {
          ...explainOperation,
          parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }, ...routingParameters],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['model'],
                  properties: {
                    model: { type: 'string', minLength: 1, maxLength: 512 },
                    messages: {
                      type: 'array',
                      minItems: 1,
                      items: { $ref: '#/components/schemas/ChatMessage' },
                    },
                    provider: { $ref: '#/components/schemas/ProviderRoutingPreferences' },
                    tools: {
                      type: ['array', 'null'],
                      description: 'Tool definitions used with messages to estimate prompt complexity.',
                      items: {
                        anyOf: [
                          { $ref: '#/components/schemas/ToolDefinition' },
                          {
                            type: 'object',
                            required: ['type'],
                            properties: {
                              type: { type: 'string', minLength: 1, not: { const: 'function' } },
                            },
                          },
                        ],
                      },
                    },
                    reasoning_effort: {
                      type: ['string', 'null'],
                      examples: ['low', 'medium', 'high'],
                      description: 'Recognized effort values take precedence over reasoning settings.',
                    },
                    reasoning: {
                      type: ['object', 'null'],
                      properties: {
                        effort: { type: ['string', 'null'] },
                        max_tokens: { type: ['integer', 'null'], minimum: 0 },
                        enabled: { type: ['boolean', 'null'] },
                        exclude: { type: ['boolean', 'null'] },
                      },
                    },
                    response_format: {
                      $ref: '#/components/schemas/ChatCompletionRequest/properties/response_format',
                      description: 'A JSON schema gives preference to routes with native structured output.',
                    },
                    stream: {
                      type: ['boolean', 'null'],
                      default: false,
                      description: 'Streaming disables automatic caching. The explanation always returns JSON.',
                    },
                    temperature: {
                      type: ['number', 'null'],
                      minimum: 0,
                      maximum: 2,
                      description: 'Sampling temperature used to determine automatic cache eligibility.',
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/v1/chat/completions': {
        post: {
          tags: ['Inference'],
          summary: 'OpenAI-compatible chat completions (streaming SSE & non-streaming)',
          description:
            'Executes OpenAI-compatible chat completions across user-owned zero-card free pools with automatic OmniRoute failover, Never-Stop Mode, V5.0 composable modifiers (:zdr, :redact, :compact, :online, :cache), Anti-StealC tool safety, and signed Ed25519 receipts.',
          security: [{ BearerAuth: [] }, { OAuth2: ['mcp:inference'] }],
          parameters: v50RequestParameters,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ChatCompletionRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'JSON completion or text/event-stream SSE sealed with Ed25519 X-Wireseal-* headers.',
              headers: inferenceResponseHeaders,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ChatCompletionResponse' },
                },
                'text/event-stream': {
                  schema: {
                    type: 'string',
                    description:
                      'Server-Sent Events stream terminating with a signed `: wireseal-receipt {...}` comment trailer.',
                  },
                },
              },
            },
            '403': {
              description:
                'Model blocked by Scoped Virtual Key policy (`model_not_allowed_for_key`).',
              content: errorContent,
            },
            '422': {
              description:
                'Fail-closed ZDR rejection (`zdr_route_unavailable` or `zdr_online_conflict`).',
              content: errorContent,
            },
            '429': {
              description: 'Honest rate limit / quota exhaustion (Zero-Silent-Fallback).',
              content: errorContent,
            },
          },
        },
      },
      '/v1/responses': {
        post: {
          tags: ['Inference'],
          summary: 'OpenAI Responses API compatible endpoint (streaming SSE & non-streaming)',
          description:
            'Executes OpenAI Responses API calls with composable V5.0 modifiers, sticky prompt caching, Anti-StealC tool validation, and Ed25519 receipt headers.',
          security: [{ BearerAuth: [] }, { OAuth2: ['mcp:inference'] }],
          parameters: v50RequestParameters,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/OpenAiResponsesRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'OpenAI Responses payload or SSE stream with X-Wireseal-* headers.',
              headers: inferenceResponseHeaders,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/OpenAiResponsesPayload' },
                },
                'text/event-stream': {
                  schema: {
                    type: 'string',
                    description:
                      'Server-Sent Events stream terminating with a signed `: wireseal-receipt {...}` comment trailer.',
                  },
                },
              },
            },
          },
        },
      },
      '/v1/messages': {
        post: {
          tags: ['Inference'],
          summary:
            'Anthropic Messages API compatible endpoint (drop-in for Claude Code & Anthropic SDKs)',
          description:
            'Drop-in Anthropic Messages API proxy mapping Claude model aliases and canonical Wireseal models onto user-owned zero-card free pools with Ed25519 receipt sealing.',
          security: [{ AnthropicApiKey: [] }, { BearerAuth: [] }, { OAuth2: ['mcp:inference'] }],
          parameters: v50RequestParameters,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AnthropicMessageRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Anthropic message response or SSE stream with X-Wireseal-* headers.',
              headers: inferenceResponseHeaders,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/AnthropicMessageResponse' },
                },
                'text/event-stream': {
                  schema: {
                    type: 'string',
                    description:
                      'Server-Sent Events stream terminating with a signed `: wireseal-receipt {...}` comment trailer.',
                  },
                },
              },
            },
          },
        },
      },
      '/v1/messages/count_tokens': {
        post: {
          tags: ['Inference'],
          summary: 'Anthropic Messages API token counter compatible endpoint',
          description:
            'Estimates input prompt token count for an Anthropic Messages payload prior to inference.',
          security: [{ AnthropicApiKey: [] }, { BearerAuth: [] }, { OAuth2: ['mcp:inference'] }],
          parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/TokenCountRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Estimated input token count (`{ input_tokens }`).',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/TokenCountResponse' },
                },
              },
            },
          },
        },
      },
      '/docs/mcp': {
        post: {
          tags: ['MCP'],
          summary: 'Search documentation and inspect endpoint schemas over read-only Streamable HTTP MCP',
          security: [],
          parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/McpJsonRpcRequest' } } },
          },
          responses: {
            '200': {
              description: 'Documentation MCP response.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/McpJsonRpcResponse' } } },
            },
            '202': { description: 'Notification accepted without a response body.' },
          },
        },
      },
      '/mcp': {
        post: {
          tags: ['MCP'],
          summary:
            'Streamable HTTP Model Context Protocol (MCP) JSON-RPC 2.0 endpoint for Claude Code, Cursor & agents',
          description:
            'Anonymous catalog discovery and receipt verification, plus authenticated pool health, recent receipts and inference over Streamable HTTP MCP JSON-RPC 2.0.',
          security: [{}, { BearerAuth: [] }, { OAuth2: ['mcp:read'] }, { OAuth2: ['mcp:inference'] }],
          parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/McpJsonRpcRequest' },
              },
            },
          },
          responses: {
            '202': { description: 'Notification accepted without a response body.' },
            '200': {
              description:
                'JSON-RPC 2.0 MCP response exposing Wireseal catalog, status, receipt verification, and inference tools.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/McpJsonRpcResponse' },
                },
              },
            },
          },
        },
      },
      '/api/keys': {
        servers: portalOnlyServers,
        get: {
          tags: ['Account & Keys'],
          summary:
            'List authenticated user Scoped Virtual Keys with parsed expiry, RPM cap, scope preset, model allowlist, and auto-modifier flags',
          description:
            'Returns masked Scoped Virtual Key records owned by the authenticated user.',
          security: [{ SessionCookieAuth: [] }],
          responses: {
            '200': {
              description: 'Masked Scoped Virtual Key records.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ScopedKeyListResponse' },
                },
              },
            },
            '401': { description: 'Authentication required.', content: errorContent },
          },
        },
        post: {
          tags: ['Account & Keys'],
          summary:
            'Mint a new Scoped Virtual Key (`wsl_live_...`, plaintext returned once) or run a live Gateway test ping',
          description:
            `Creates a Scoped Virtual Key with optional budgets, model allowlist, ZDR and default modifiers. The plaintext secret is returned once. Limits are ${KEY_LIMITS}.`,
          security: [{ SessionCookieAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/CreateScopedKeyRequest' },
              },
            },
          },
          responses: {
            '201': {
              description: 'Newly minted Scoped Virtual Key (plaintextKey returned once).',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/CreateScopedKeyResponse' },
                },
              },
            },
            '400': {
              description: `Invalid input or max_active_keys_reached (${MAX_ACTIVE_KEYS_PER_USER} active keys).`,
              content: { 'application/json': { schema: { $ref: '#/components/schemas/KeyCreationError' } } },
            },
            '429': {
              description: `api_key_rate_limit_exceeded (${MAX_KEYS_MINTED_PER_HOUR} new keys per hour).`,
              headers: { 'Retry-After': { schema: { type: 'integer', minimum: 1 } } },
              content: { 'application/json': { schema: { $ref: '#/components/schemas/KeyCreationError' } } },
            },
            '401': { description: 'Authentication required.', content: errorContent },
          },
        },
        patch: {
          tags: ['Account & Keys'],
          summary:
            'Update a Scoped Virtual Key in place or rotate its secret while purging Edge KV',
          description:
            'Updates name, enabled state, RPM/RPD/TPD budgets, ZDR enforcement, scope preset, model allowlist, and auto-modifiers in place, or rotates the underlying secret and purges Edge KV.',
          security: [{ SessionCookieAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/UpdateScopedKeyRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Updated key metadata or rotated plaintext secret (returned once).',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/UpdateScopedKeyResponse' },
                },
              },
            },
            '401': { description: 'Authentication required.', content: errorContent },
            '404': { description: 'API key not found.', content: errorContent },
          },
        },
        delete: {
          tags: ['Account & Keys'],
          summary: 'Revoke a Scoped Virtual Key and purge its SHA-256 cache entry from Edge KV',
          description:
            'Permanently revokes the specified Scoped Virtual Key and evicts its SHA-256 hash entry from Cloudflare Edge KV immediately.',
          security: [{ SessionCookieAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/DeleteScopedKeyRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Key revoked and KV purged.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/RevokeScopedKeyResponse' },
                },
              },
            },
            '401': { description: 'Authentication required.', content: errorContent },
            '404': { description: 'API key not found.', content: errorContent },
          },
        },
      },
      '/api/keys/telemetry': {
        servers: portalOnlyServers,
        get: {
          tags: ['Account & Keys'],
          summary:
            'Authenticated multi-day (7d/30d) usage analytics proxy returning daily series, per-key & per-model breakdowns, zero-PII recent logs, and window totals',
          description:
            'Fetches zero-PII multi-day request, token, cache-hit, failover, latency, and estimated USD savings telemetry for the authenticated account.',
          security: [{ SessionCookieAuth: [] }],
          parameters: [
            {
              name: 'days',
              in: 'query',
              required: false,
              schema: { type: 'integer', minimum: 1, maximum: 30, default: 7 },
              description: 'Rolling lookback window in days (clamped 1..30, e.g. 7 or 30).',
            },
            {
              name: 'day',
              in: 'query',
              required: false,
              schema: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
              description: 'Optional UTC day anchor (YYYY-MM-DD).',
            },
          ],
          responses: {
            '200': {
              description:
                'AccountTelemetryPayload with dailySeries, byApiKey, byModel, recentLogs, and totalsInWindow.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/AccountTelemetryResponse' },
                },
              },
            },
            '401': { description: 'Authentication required.', content: errorContent },
          },
        },
      },
      '/api/combos': {
        servers: portalOnlyServers,
        get: {
          tags: ['Account & Keys'],
          summary: 'List authenticated user custom failover combos (wireseal/combo/<slug>)',
          description:
            'Lists saved custom multi-step failover combos owned by the authenticated account.',
          security: [{ SessionCookieAuth: [] }],
          responses: {
            '200': {
              description: 'User custom routing presets.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ComboListResponse' },
                },
              },
            },
            '401': { description: 'Authentication required.', content: errorContent },
          },
        },
        post: {
          tags: ['Account & Keys'],
          summary: 'Create a custom ordered failover combo (up to 8 steps, max 10 combos) and purge Edge KV',
          description:
            'Creates a named custom routing preset addressable as `wireseal/combo/<slug>` and purges the user combo cache in Edge KV.',
          security: [{ SessionCookieAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ComboUpsertRequest' },
              },
            },
          },
          responses: {
            '201': {
              description: 'Created combo preset.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ComboMutationResponse' },
                },
              },
            },
            '401': { description: 'Authentication required.', content: errorContent },
            '409': { description: 'A combo with the requested slug already exists.', content: errorContent },
          },
        },
        put: {
          tags: ['Account & Keys'],
          summary: 'Update an existing custom failover combo and purge Edge KV',
          description:
            'Replaces the slug, display name, ordered failover steps, or ZDR setting of an existing custom combo and purges Edge KV.',
          security: [{ SessionCookieAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ComboUpsertRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Updated combo preset.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ComboMutationResponse' },
                },
              },
            },
            '401': { description: 'Authentication required.', content: errorContent },
            '404': { description: 'Combo preset not found.', content: errorContent },
          },
        },
        delete: {
          tags: ['Account & Keys'],
          summary: 'Delete a custom failover combo and purge Edge KV',
          description: 'Deletes a saved custom failover combo by `id` or `slug` and purges Edge KV.',
          security: [{ SessionCookieAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/DeleteComboRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Deleted combo preset.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ComboDeleteResponse' },
                },
              },
            },
            '401': { description: 'Authentication required.', content: errorContent },
          },
        },
      },
      '/api/credentials/balances': {
        servers: portalOnlyServers,
        get: {
          tags: ['Account & Keys'],
          summary:
            'Check connected provider balances or catalog reachability',
          description:
            'Uses credentials in memory to query provider balances or listings. Catalog-only checks return no remaining units.',
          security: [{ SessionCookieAuth: [] }],
          responses: {
            '200': {
              description: 'Balance and catalog status keyed by upstream provider ID.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/CredentialBalancesResponse' },
                },
              },
            },
            '401': { description: 'Authentication required.', content: errorContent },
          },
        },
      },
      '/v1/status': {
        get: {
          tags: ['Catalog & Discovery'],
          summary: 'Live Gateway multi-provider model availability, passive telemetry & quantization status',
          description:
            'Public real-time availability, median TTFT, tokens/second, and 24-hour uptime snapshot across all verified models.',
          security: [],
          responses: {
            '200': {
              description: 'Consolidated live model status dictionary and array.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/GatewayStatusResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/observatory': {
        get: {
          tags: ['Catalog & Discovery'],
          summary:
            'Live 24-hour Free AI Observatory telemetry (p50/p95 TTFT, tokens/sec, success rate, 429 rate, and fastest observed model routes)',
          description:
            'Public 24-hour Free AI Observatory benchmark feed computed from real gateway traffic across zero-card providers.',
          security: [],
          responses: {
            '200': {
              description: 'ObservatorySnapshot JSON with summary, providers, and fastest_routes.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ObservatoryResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/account/quotas': {
        get: {
          tags: ['Account & Keys'],
          summary: 'Live per-provider rate-limit, usage, and HTTP 402/429 cooldown telemetry for the authenticated account',
          description:
            'Returns today’s per-provider request counts, active 402/429 cooldown timers, latest observed upstream RateLimit header snapshots, disabled zero-signup pools, and currently offline providers for the authenticated personal API key.',
          security: [{ BearerAuth: [] }, { OAuth2: ['mcp:read'] }],
          parameters: [
            {
              name: 'day',
              in: 'query',
              required: false,
              schema: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
              description: 'Optional UTC day bucket (must match today’s UTC date YYYY-MM-DD when provided).',
            },
          ],
          responses: {
            '200': {
              description: 'Live per-provider quota and cooldown telemetry snapshot.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/AccountQuotasResponse' },
                },
              },
            },
            '401': { description: 'Personal Wireseal API key (wsl_live_...) required.', content: errorContent },
          },
        },
      },
      '/v1/account/cooldowns/clear': {
        post: {
          tags: ['Account & Keys'],
          summary:
            'Clear active HTTP 402/429 provider cooldowns for the authenticated account (either a specific provider/keyLabel or clearAll: true)',
          description:
            'Immediately resets active HTTP 402/429 provider cooldown locks for one provider credential slot or across all providers on the authenticated account.',
          security: [{ BearerAuth: [] }, { OAuth2: ['mcp:inference'] }],
          parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ClearCooldownsRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Cooldown reset confirmation payload.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ClearCooldownsResponse' },
                },
              },
            },
            '401': { description: 'Personal Wireseal API key (wsl_live_...) required.', content: errorContent },
            '403': { description: 'Insufficient scope or mismatched userId.', content: errorContent },
          },
        },
      },
      '/v1/incidents': {
        get: {
          tags: ['Authenticity & Transparency'],
          summary: 'Recent Gateway cryptographic drift, silent-swap, tool-block & quarantine incidents',
          description:
            'Public feed of persisted Gateway cryptographic drift, silent model swap, Anti-StealC tool-block, and quarantine incidents.',
          security: [],
          parameters: [
            { $ref: '#/components/parameters/LimitParam' },
          ],
          responses: {
            '200': {
              description: 'Chronological list of real persisted incidents.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/IncidentListResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/receipts/{id}': {
        get: {
          tags: ['Authenticity & Transparency'],
          summary: 'Retrieve a persisted signed Ed25519 Wireseal receipt and Merkle coordinates',
          description:
            'Publicly retrieves a persisted signed Ed25519 receipt containing SHA-256 request/response digests and C2SP Merkle transparency coordinates (zero plaintext content).',
          security: [],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              description: 'Persisted Wireseal receipt identifier (`rcpt_...`).',
              schema: { type: 'string', pattern: '^rcpt_[A-Za-z0-9_-]{16,64}$' },
            },
          ],
          responses: {
            '200': {
              description: 'Signed WiresealReceipt JSON (digests only, zero plaintext).',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ReceiptPayload' },
                },
              },
            },
            '404': { description: 'Receipt not found or expired.', content: errorContent },
          },
        },
      },
      '/.well-known/wireseal-jwks.json': {
        get: {
          tags: ['Authenticity & Transparency'],
          summary: 'Public Ed25519 JWK Set for offline browser & CLI receipt verification',
          description:
            'Well-known RFC 7517 Ed25519 public key set used by browsers and `wireseal-verify` to validate receipt signatures offline.',
          security: [],
          responses: {
            '200': {
              description: 'RFC 7517 JWK Set containing Ed25519 verification keys.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/JwksResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/jwks': {
        get: {
          tags: ['Authenticity & Transparency'],
          summary: 'Gateway alias for the public Ed25519 JWK Set',
          description:
            'Returns the identical RFC 7517 Ed25519 public verification key set served at `/.well-known/wireseal-jwks.json`.',
          security: [],
          responses: {
            '200': {
              description: 'RFC 7517 JWK Set containing Ed25519 verification keys.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/JwksResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/decisions': {
        post: {
          tags: ['Inference'],
          summary:
            'Unified Calibrated Decision / System One API across zero-card recurring models (Google AI Studio, OpenRouter, Cloudflare Clef, NVIDIA NIM)',
          description:
            'Evaluates calibrated predicate (`noul`), categorical (`choice`), rubric (`score`), and span (`locate`) questions with automatic provider translation, optional `:zdr` and `:cache`, and Ed25519 receipt headers.',
          security: [{ BearerAuth: [] }, { OAuth2: ['mcp:inference'] }],
          parameters: [
            { $ref: '#/components/parameters/IdempotencyKey' },
            { $ref: '#/components/parameters/ZdrHeader' },
            { $ref: '#/components/parameters/CacheHeader' },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/DecisionRequest' },
              },
            },
          },
          responses: {
            '200': {
              description:
                'Calibrated decision verdict JSON sealed with Ed25519 X-Wireseal-* receipt headers.',
              headers: mediaResponseHeaders,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/DecisionResponse' },
                },
              },
            },
            '422': {
              description: 'Fail-closed ZDR rejection when no Zero-Data-Retention route exists.',
              content: errorContent,
            },
            '429': {
              description: 'Honest upstream rate limit after automatic 402/429 failover attempts.',
              content: errorContent,
            },
          },
        },
      },
      '/v1/images/generations': {
        post: {
          tags: ['Multimodal & RAG'],
          summary: 'OpenAI-compatible image generation & editing with Ed25519 receipt',
          description:
            'Generates or edits images through user-owned zero-card free providers and returns OpenAI-compatible image output sealed with Ed25519 headers.',
          security: [{ BearerAuth: [] }, { OAuth2: ['mcp:inference'] }],
          parameters: [
            { $ref: '#/components/parameters/IdempotencyKey' },
            { $ref: '#/components/parameters/ZdrHeader' },
            { $ref: '#/components/parameters/RedactHeader' },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ImageGenerationRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'OpenAI image response sealed with Ed25519 headers.',
              headers: mediaResponseHeaders,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ImageGenerationResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/audio/speech': {
        post: {
          tags: ['Multimodal & RAG'],
          summary:
            'OpenAI-compatible TTS across zero-card speech providers with Ed25519 receipt',
          description:
            'Synthesizes natural speech audio (MP3/WAV) using connected zero-card free TTS providers and seals the response with Ed25519 headers.',
          security: [{ BearerAuth: [] }, { OAuth2: ['mcp:inference'] }],
          parameters: [
            { $ref: '#/components/parameters/IdempotencyKey' },
            { $ref: '#/components/parameters/ZdrHeader' },
            { $ref: '#/components/parameters/RedactHeader' },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/SpeechRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Binary audio/mpeg, audio/wav, or structured JSON metadata sealed with Ed25519 headers.',
              headers: mediaResponseHeaders,
              content: {
                'audio/mpeg': { schema: { type: 'string', format: 'binary' } },
                'audio/wav': { schema: { type: 'string', format: 'binary' } },
                'application/json': {
                  schema: { $ref: '#/components/schemas/SpeechMetadataResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/audio/transcriptions': {
        post: {
          tags: ['Multimodal & RAG'],
          summary: 'OpenAI Whisper-compatible STT audio transcription with Ed25519 receipt',
          description:
            'Transcribes uploaded audio binaries (up to 25 MiB via multipart/form-data) through zero-card free speech-to-text providers with Ed25519 receipt sealing.',
          security: [{ BearerAuth: [] }, { OAuth2: ['mcp:inference'] }],
          parameters: [
            { $ref: '#/components/parameters/IdempotencyKey' },
            { $ref: '#/components/parameters/ZdrHeader' },
            { $ref: '#/components/parameters/RedactHeader' },
          ],
          requestBody: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: { $ref: '#/components/schemas/AudioTranscriptionRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'JSON transcription sealed with Ed25519 headers.',
              headers: mediaResponseHeaders,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/AudioTranscriptionResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/embeddings': {
        post: {
          tags: ['Multimodal & RAG'],
          summary: 'OpenAI-compatible text & multimodal embeddings with Ed25519 receipt and optional :cache edge caching',
          description:
            'Generates dense text or multimodal embedding vectors across zero-card providers with optional fail-closed `:zdr` and `$0` edge response caching.',
          security: [{ BearerAuth: [] }, { OAuth2: ['mcp:inference'] }],
          parameters: [
            { $ref: '#/components/parameters/IdempotencyKey' },
            { $ref: '#/components/parameters/ZdrHeader' },
            { $ref: '#/components/parameters/CacheHeader' },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/EmbeddingRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'OpenAI embeddings list sealed with Ed25519 headers.',
              headers: mediaResponseHeaders,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/EmbeddingResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/rerank': {
        post: {
          tags: ['Multimodal & RAG'],
          summary: 'Cross-encoder RAG document reranking with optional :cache edge caching',
          description:
            'Scores and sorts candidate retrieval passages against a query using zero-card cross-encoder rerankers with optional `:zdr` and `:cache`.',
          security: [{ BearerAuth: [] }, { OAuth2: ['mcp:inference'] }],
          parameters: [
            { $ref: '#/components/parameters/IdempotencyKey' },
            { $ref: '#/components/parameters/ZdrHeader' },
            { $ref: '#/components/parameters/CacheHeader' },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/RerankRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Ranked document scores sealed with Ed25519 headers.',
              headers: mediaResponseHeaders,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/RerankResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/ocr': {
        post: {
          tags: ['Multimodal & RAG'],
          summary: 'Structured document & table OCR with optional :cache edge caching',
          description:
            'Extracts structured text and tables from public HTTPS image URLs or base64 data URIs with SSRF protection, optional `:zdr`, `:cache`, and Ed25519 headers.',
          security: [{ BearerAuth: [] }, { OAuth2: ['mcp:inference'] }],
          parameters: [
            { $ref: '#/components/parameters/IdempotencyKey' },
            { $ref: '#/components/parameters/ZdrHeader' },
            { $ref: '#/components/parameters/CacheHeader' },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/OcrRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'OCR text/layout JSON sealed with Ed25519 headers.',
              headers: mediaResponseHeaders,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/OcrResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/3d/generations': {
        post: {
          tags: ['Multimodal & RAG'],
          summary: 'Text/image-to-3D .glb mesh generation',
          description:
            'Synthesizes `.glb` 3D meshes from text or conditioning images.',
          security: [{ BearerAuth: [] }, { OAuth2: ['mcp:inference'] }],
          parameters: [
            { $ref: '#/components/parameters/IdempotencyKey' },
            { $ref: '#/components/parameters/ZdrHeader' },
            { $ref: '#/components/parameters/RedactHeader' },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ThreeDGenerationRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Completed `.glb` mesh or JSON artifact metadata sealed with Ed25519 headers.',
              headers: mediaResponseHeaders,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ThreeDGenerationResponse' },
                },
                'model/gltf-binary': {
                  schema: { type: 'string', format: 'binary' },
                },
              },
            },
            '202': {
              description: 'Asynchronous 3D generation job accepted (poll status URL / job ID until ready).',
              headers: mediaResponseHeaders,
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['status'],
                    properties: {
                      id: { type: 'string', description: 'Async 3D job identifier.' },
                      status: { type: 'string', description: 'Job lifecycle status (e.g. pending, processing, queued).' },
                      status_url: { type: 'string', format: 'uri', description: 'Optional upstream status URL.' },
                      model: { type: 'string', description: 'Canonical 3D model ID.' },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/v1/videos/generations': {
        post: {
          tags: ['Multimodal & RAG'],
          summary: 'World/physics video generation',
          description:
            'Synthesizes video clips from text or conditioning frames.',
          security: [{ BearerAuth: [] }, { OAuth2: ['mcp:inference'] }],
          parameters: [
            { $ref: '#/components/parameters/IdempotencyKey' },
            { $ref: '#/components/parameters/ZdrHeader' },
            { $ref: '#/components/parameters/RedactHeader' },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/VideoGenerationRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Completed video response sealed with Ed25519 headers.',
              headers: mediaResponseHeaders,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/VideoGenerationResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/transparency/publication': {
        get: {
          tags: ['Authenticity & Transparency'],
          summary: 'Check transparency log publication and pending receipts',
          description: 'The gateway verifies the signed tree size. Storage times and queue observations do not prove individual inclusion.',
          security: [],
          responses: {
            '200': {
              description: 'Public observation, possibly unknown when metadata is incomplete.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/TransparencyPublicationResponse' } } },
            },
            '503': {
              description: 'The store is unavailable or checkpoint verification failed. Status is unknown.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/TransparencyPublicationResponse' } } },
            },
          },
        },
      },
      '/v1/transparency/checkpoint': {
        get: {
          tags: ['Authenticity & Transparency'],
          summary: 'Latest C2SP signed-note Merkle transparency log checkpoint',
          description:
            'Publicly serves the latest 15-minute C2SP tlog-checkpoint signed note (as JSON via `format=json` / `Accept: application/json` or signed-note plain text).',
          security: [],
          parameters: [
            {
              name: 'format',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['json', 'text'] },
              description: 'Explicit output representation (`json` or `text` signed note).',
            },
            {
              name: 'origin',
              in: 'query',
              required: false,
              schema: { type: 'string', maxLength: 128 },
              description: 'Optional C2SP transparency log origin override.',
            },
          ],
          responses: {
            '200': {
              description: 'C2SP tlog-checkpoint JSON object or signed-note text.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/TransparencyCheckpointResponse' },
                },
                'text/plain': {
                  schema: { type: 'string', description: 'Raw C2SP tlog-checkpoint signed note.' },
                },
              },
            },
          },
        },
      },
      '/v1/transparency/{tilePath}': {
        get: {
          tags: ['Authenticity & Transparency'],
          summary: 'Fetch RFC 6962 C2SP tlog-tiles proof shards',
          description:
            'Serves immutable C2SP `tlog-tiles` binary shards (e.g. `tile/0/000` or `tile/0/x000/001.p/12`) for client-side inclusion proof verification.',
          security: [],
          parameters: [
            {
              name: 'tilePath',
              in: 'path',
              required: true,
              schema: { type: 'string', pattern: '^tile/[0-9]+/[A-Za-z0-9/_.-]+$' },
              description: 'C2SP tile shard path beneath `/v1/transparency/`.',
            },
          ],
          responses: {
            '200': {
              description: 'Binary concatenation of 32-byte RFC 6962 SHA-256 hashes.',
              content: {
                'application/octet-stream': {
                  schema: { type: 'string', format: 'binary' },
                },
              },
            },
            '404': {
              description: 'Requested tile shard not found.',
              content: errorContent,
            },
          },
        },
      },
      '/v1/account/telemetry': {
        get: {
          tags: ['Account & Keys'],
          summary: 'Gateway account telemetry and active cooldowns',
          description:
            'Returns real-time provider cooldowns, recent request counts, and quota usage telemetry scoped to the authenticated Scoped Virtual Key.',
          security: [{ BearerAuth: [] }, { OAuth2: ['mcp:read'] }],
          responses: {
            '200': {
              description: 'Account telemetry snapshot JSON.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      activeCooldowns: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            provider: { type: 'string' },
                            keyLabel: { type: 'string' },
                            reason: { type: 'string' },
                            cooldownUntilMs: { type: 'integer' },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/v1/account/pool-preferences': {
        get: {
          tags: ['Account & Keys'],
          summary: 'Read account pool routing preferences',
          description:
            'Returns saved provider ordering, opt-in non-ZDR toggles, and default routing preferences for the authenticated account.',
          security: [{ BearerAuth: [] }, { OAuth2: ['mcp:read'] }],
          responses: {
            '200': {
              description: 'Current account pool preferences JSON.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      preferredProviders: {
                        type: 'array',
                        items: { type: 'string' },
                        description: 'Ordered provider preference list.',
                      },
                      allowNonZdr: {
                        type: 'boolean',
                        description: 'Whether opt-in non-ZDR pools are enabled.',
                      },
                      updatedAt: {
                        type: 'string',
                        format: 'date-time',
                        description: 'Timestamp of the last preference update.',
                      },
                    },
                  },
                },
              },
            },
          },
        },
        put: {
          tags: ['Account & Keys'],
          summary: 'Update account pool routing preferences',
          description:
            'Updates saved provider ordering and routing preferences for the authenticated account.',
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    preferredProviders: {
                      type: 'array',
                      items: { type: 'string' },
                      description: 'Ordered provider preference list.',
                    },
                    allowNonZdr: {
                      type: 'boolean',
                      description: 'Whether opt-in non-ZDR pools are enabled.',
                    },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Updated pool preferences JSON.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      ok: { type: 'boolean' },
                      preferredProviders: {
                        type: 'array',
                        items: { type: 'string' },
                      },
                      allowNonZdr: { type: 'boolean' },
                      updatedAt: { type: 'string', format: 'date-time' },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/oauth/kilo-client.json': {
        servers: portalOnlyServers,
        get: {
          tags: ['Account & Keys'],
          summary: 'OAuth 2.1 Client ID Metadata Document (CIMD) for zero-registration Kilo Gateway connect',
          description:
            'Public OAuth 2.1 Client ID Metadata Document enabling zero-registration 1-Click OAuth connect with Kilo Gateway.',
          security: [],
          responses: {
            '200': {
              description: 'OAuth 2.1 public client metadata JSON.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/OAuthCimdResponse' },
                },
              },
            },
          },
        },
      },
      '/api/status': {
        servers: portalOnlyServers,
        get: {
          tags: ['Catalog & Discovery'],
          summary: 'Web Portal enriched live model registry, provider metadata, and checkpoint summary',
          description:
            'Public web portal snapshot combining live model status (with `id`/`modelId` parity), provider policies, and latest C2SP Merkle checkpoint summary.',
          security: [],
          responses: {
            '200': {
              description: 'Enriched model status JSON with top-level id/modelId parity.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/PortalStatusResponse' },
                },
              },
            },
          },
        },
      },
      '/api/incidents': {
        servers: portalOnlyServers,
        get: {
          tags: ['Authenticity & Transparency'],
          summary: 'Web Portal cryptographic drift & quarantine incident feed (JSON or RSS 2.0 via ?format=rss)',
          description:
            'Public portal incident feed reporting verified model drift, silent swaps, and quarantines in JSON or RSS 2.0 XML.',
          security: [],
          parameters: [
            {
              name: 'format',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['json', 'rss'] },
              description: 'Output format (`json` or `rss`).',
            },
            { $ref: '#/components/parameters/LimitParam' },
          ],
          responses: {
            '200': {
              description: 'JSON incident & quantization payload or RSS 2.0 XML feed.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/IncidentListResponse' },
                },
                'application/rss+xml': {
                  schema: { type: 'string', description: 'RSS 2.0 XML incident feed.' },
                },
              },
            },
          },
        },
      },
      '/ask': {
        servers: portalOnlyServers,
        get: {
          tags: ['Catalog & Discovery'],
          summary: 'NLWeb v0.55 natural-language site evidence search (GET)',
          description:
            'Public NLWeb v0.55 site evidence search endpoint answering natural-language queries across Wireseal verified models, zero-card providers, pricing, Ed25519 verification, and IDE setup guides with Schema.org WebPage results (JSON or SSE via `streaming=true`).',
          security: [],
          parameters: [
            {
              name: 'query',
              in: 'query',
              required: false,
              schema: { type: 'string', minLength: 1, maxLength: 500 },
              description: 'Natural-language question or keyword query (alias: `q`).',
            },
            {
              name: 'q',
              in: 'query',
              required: false,
              schema: { type: 'string', minLength: 1, maxLength: 500 },
              description: 'Shorthand query parameter alias for `query`.',
            },
            {
              name: 'limit',
              in: 'query',
              required: false,
              schema: { type: 'integer', minimum: 1, maximum: 20, default: 8 },
              description: 'Maximum number of structured evidence items to return.',
            },
            {
              name: 'streaming',
              in: 'query',
              required: false,
              schema: { type: 'boolean', default: false },
              description: 'Set `true` (or `Accept: text/event-stream`) to stream results via SSE; `false` returns JSON.',
            },
          ],
          responses: {
            '200': {
              description: 'NLWeb v0.55 structured site evidence search response (JSON or SSE stream).',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/NlwebAskResponse' },
                },
                'text/event-stream': {
                  schema: {
                    type: 'string',
                    description: 'NLWeb v0.55 Server-Sent Events stream (`start`, `result`, `complete`).',
                  },
                },
              },
            },
          },
        },
        post: {
          tags: ['Catalog & Discovery'],
          summary: 'NLWeb v0.55 natural-language site evidence search (POST)',
          description:
            'Public NLWeb v0.55 JSON search endpoint supporting natural-language queries and optional `prefer.streaming` delivery control over Wireseal models, providers, comparisons, and setup guides.',
          security: [],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/NlwebAskRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'NLWeb v0.55 structured site evidence search response (JSON or SSE stream).',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/NlwebAskResponse' },
                },
                'text/event-stream': {
                  schema: {
                    type: 'string',
                    description: 'NLWeb v0.55 Server-Sent Events stream (`start`, `result`, `complete`).',
                  },
                },
              },
            },
            '413': {
              description: 'Request body exceeds 8 KiB maximum payload size.',
              content: errorContent,
            },
          },
        },
      },
      '/v1/sandbox': {
        get: {
          tags: ['Sandbox'],
          summary: 'Inspect zero-spend Wireseal Sandbox environment metadata',
          description:
            'Returns sandbox endpoints, isolation guarantees, and the optional `wsl_test_sandbox` test Bearer token. Requires zero authentication and consumes zero upstream provider quotas.',
          security: [],
          responses: {
            '200': {
              description: 'Sandbox environment descriptor.',
              headers: {
                'X-Wireseal-Sandbox': { $ref: '#/components/headers/X-Wireseal-Sandbox' },
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/SandboxInfoResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/sandbox/models': {
        get: {
          tags: ['Sandbox'],
          summary: 'List deterministic sandbox test models',
          description:
            'Returns OpenAI-compatible sandbox model entries (`wireseal/sandbox-echo`, `wireseal/never-stop`, `wireseal/auto-code`, `wireseal/reasoning`) usable with zero credentials.',
          security: [],
          responses: {
            '200': {
              description: 'OpenAI-compatible sandbox model list.',
              headers: {
                'X-Wireseal-Sandbox': { $ref: '#/components/headers/X-Wireseal-Sandbox' },
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ModelListResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/sandbox/chat/completions': {
        post: {
          tags: ['Sandbox'],
          summary: 'Run deterministic OpenAI Chat Completions in the zero-spend sandbox',
          description:
            'Exercises OpenAI Chat Completions (JSON or SSE streaming), `:zdr` and `:redact` modifiers, and live Ed25519 receipt signing without touching production accounts or upstream quotas. Accepts anonymous requests or `Authorization: Bearer wsl_test_sandbox`.',
          security: [],
          parameters: [
            { $ref: '#/components/parameters/IdempotencyKey' },
            { $ref: '#/components/parameters/ZdrHeader' },
            { $ref: '#/components/parameters/RedactHeader' },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ChatCompletionRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Deterministic sandbox completion sealed with real Ed25519 headers.',
              headers: {
                'X-Wireseal-Sandbox': { $ref: '#/components/headers/X-Wireseal-Sandbox' },
                [WIRESEAL_HEADERS.RECEIPT_ID]: {
                  $ref: `#/components/headers/${WIRESEAL_HEADERS.RECEIPT_ID}`,
                },
                [WIRESEAL_HEADERS.SIGNATURE]: {
                  $ref: `#/components/headers/${WIRESEAL_HEADERS.SIGNATURE}`,
                },
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ChatCompletionResponse' },
                },
                'text/event-stream': {
                  schema: {
                    type: 'string',
                    description: 'OpenAI-compatible SSE chunks ending with `: wireseal-receipt` and `data: [DONE]`.',
                  },
                },
              },
            },
          },
        },
      },
      '/v1/sandbox/messages': {
        post: {
          tags: ['Sandbox'],
          summary: 'Run deterministic Anthropic Messages in the zero-spend sandbox',
          description:
            'Exercises Anthropic Messages API compatibility (`type: "message"`) and Ed25519 receipt headers without credentials or upstream spend.',
          security: [],
          parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AnthropicMessageRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Deterministic Anthropic Messages sandbox response.',
              headers: {
                'X-Wireseal-Sandbox': { $ref: '#/components/headers/X-Wireseal-Sandbox' },
                [WIRESEAL_HEADERS.RECEIPT_ID]: {
                  $ref: `#/components/headers/${WIRESEAL_HEADERS.RECEIPT_ID}`,
                },
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/AnthropicMessageResponse' },
                },
              },
            },
          },
        },
      },
      '/v1/sandbox/responses': {
        post: {
          tags: ['Sandbox'],
          summary: 'Run deterministic OpenAI Responses API in the zero-spend sandbox',
          description:
            'Exercises OpenAI Responses API (`object: "response"`) and Ed25519 receipt headers deterministically with zero spend.',
          security: [],
          parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/OpenAiResponsesRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Deterministic OpenAI Responses sandbox response.',
              headers: {
                'X-Wireseal-Sandbox': { $ref: '#/components/headers/X-Wireseal-Sandbox' },
                [WIRESEAL_HEADERS.RECEIPT_ID]: {
                  $ref: `#/components/headers/${WIRESEAL_HEADERS.RECEIPT_ID}`,
                },
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/OpenAiResponsesPayload' },
                },
              },
            },
          },
        },
      },
    },
  };

  const OPERATION_IDS: Record<string, string> = {
    'get /health': 'getGatewayHealth',
    'post /docs/mcp': 'callDocsMcp',
    'get /v1/models': 'listModels',
    'get /v1/sandbox': 'getSandboxInfo',
    'get /v1/sandbox/models': 'listSandboxModels',
    'post /v1/sandbox/chat/completions': 'createSandboxChatCompletion',
    'post /v1/sandbox/messages': 'createSandboxAnthropicMessage',
    'post /v1/sandbox/responses': 'createSandboxResponse',
    'post /v1/chat/completions': 'createChatCompletion',
    'get /v1/route/explain': 'getRouteExplanation',
    'post /v1/route/explain': 'explainChatRoute',
    'post /v1/responses': 'createResponse',
    'post /v1/messages': 'createAnthropicMessage',
    'post /v1/messages/count_tokens': 'countAnthropicMessageTokens',
    'post /mcp': 'invokeMcpJsonRpc',
    'get /api/keys': 'listScopedKeys',
    'post /api/keys': 'createOrTestScopedKey',
    'patch /api/keys': 'updateOrRotateScopedKey',
    'delete /api/keys': 'revokeScopedKey',
    'get /api/keys/telemetry': 'getUsageTelemetry',
    'get /api/combos': 'listFailoverCombos',
    'post /api/combos': 'createFailoverCombo',
    'put /api/combos': 'updateFailoverCombo',
    'delete /api/combos': 'deleteFailoverCombo',
    'get /api/credentials/balances': 'getCredentialBalances',
    'get /v1/status': 'getGatewayStatus',
    'get /v1/observatory': 'getObservatoryTelemetry',
    'get /v1/account/quotas': 'getAccountQuotas',
    'post /v1/account/cooldowns/clear': 'clearAccountCooldowns',
    'get /v1/incidents': 'listGatewayIncidents',
    'get /v1/receipts/{id}': 'getSignedReceipt',
    'get /.well-known/wireseal-jwks.json': 'getPublicJwks',
    'get /v1/jwks': 'getGatewayJwks',
    'post /v1/decisions': 'createCalibratedDecision',
    'post /v1/images/generations': 'createImageGeneration',
    'post /v1/audio/speech': 'createSpeechAudio',
    'post /v1/audio/transcriptions': 'createAudioTranscription',
    'post /v1/embeddings': 'createEmbeddings',
    'post /v1/rerank': 'rerankDocuments',
    'post /v1/ocr': 'extractDocumentOcr',
    'post /v1/3d/generations': 'create3dGeneration',
    'post /v1/videos/generations': 'createVideoGeneration',
    'get /v1/transparency/publication': 'getTransparencyPublication',
    'get /v1/transparency/checkpoint': 'getTransparencyCheckpoint',
    'get /v1/transparency/{tilePath}': 'getTransparencyTile',
    'get /v1/account/telemetry': 'getGatewayAccountTelemetry',
    'get /v1/account/pool-preferences': 'getGatewayPoolPreferences',
    'put /v1/account/pool-preferences': 'updateGatewayPoolPreferences',
    'get /oauth/kilo-client.json': 'getKiloCimdMetadata',
    'get /api/status': 'getPortalStatus',
    'get /api/incidents': 'listPortalIncidents',
    'get /ask': 'askSiteEvidenceGet',
    'post /ask': 'askSiteEvidencePost',
  };

  for (const [pathKey, pathItem] of Object.entries(spec.paths)) {
    for (const [methodKey, rawOp] of Object.entries(
      pathItem as Record<string, Record<string, unknown>>,
    )) {
      if (!OPENAPI_HTTP_METHODS.has(methodKey.toLowerCase())) {
        continue;
      }
      const lookup = `${methodKey.toLowerCase()} ${pathKey}`;
      const fallbackOpId = `${methodKey.toLowerCase()}_${pathKey.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '')}`;
      rawOp.operationId = OPERATION_IDS[lookup] ?? fallbackOpId;
      if (!rawOp.description && typeof rawOp.summary === 'string') {
        rawOp.description = rawOp.summary;
      }
      if (!Array.isArray(rawOp.security)) {
        rawOp.security = [];
      }

      const responses = (rawOp.responses ?? {}) as Record<string, Record<string, unknown>>;
      if (methodKey === 'post' && (pathKey === '/v1/chat/completions' ||
        pathKey === '/v1/responses' || pathKey === '/v1/messages' ||
        MEDIA_MODELS.some((model) => model.endpoint === pathKey))) {
        responses['402'] ??= { description: 'Upstream balance exhausted.', content: errorContent };
        responses['503'] ??= { description: 'No eligible live route (model_offline).', content: errorContent };
      }
      if (!responses['400']) {
        responses['400'] = {
          description: 'Invalid request parameters or payload.',
          content: errorContent,
        };
      }
      if (!responses['429']) {
        responses['429'] = {
          description: 'Rate limit exceeded (see RateLimit-* and Retry-After headers).',
          content: errorContent,
        };
      }
      if (!responses['500']) {
        responses['500'] = {
          description: 'Internal gateway error.',
          content: errorContent,
        };
      }
      rawOp.responses = responses;
    }
  }

  return NextResponse.json(spec, {
    headers: {
      ...OPENAPI_CORS_HEADERS,
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      'X-Robots-Tag': 'noindex, follow',
    },
  });
}
