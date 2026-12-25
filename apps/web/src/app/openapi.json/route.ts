// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import {
  ALL_MODELS,
  PROVIDER_LIST,
  SEMANTIC_ALIASES,
} from '@wireseal/shared/models';
import { DECISION_MODELS, MEDIA_MODELS } from '@wireseal/shared/media-models';
import { WIRESEAL_HEADERS } from '@wireseal/shared/header-constants';
import { getPublicApiBaseUrl, getPublicAppUrl } from '@/lib/utils';

export async function GET() {
  const apiBase = getPublicApiBaseUrl();
  const appUrl = getPublicAppUrl();

  const modelEnum = [
    ...ALL_MODELS.map((m) => m.id),
    ...SEMANTIC_ALIASES.map((a) => a.id),
  ];

  const flexibleModelSchema = (description: string) => ({
    description,
    anyOf: [
      { type: 'string', enum: modelEnum },
      {
        type: 'string',
        minLength: 1,
        description:
          'Canonical model ID, semantic alias, comma-separated failover chain, or wireseal/combo/<slug> with optional trailing modifiers (:zdr, :fast, :fallback, :never-stop, :redact, :compact, :online, :cache).',
      },
    ],
  });

  const providerRoutingSchema = {
    type: 'object',
    description:
      'Granular V5.0 upstream provider routing preferences (also configurable via X-Wireseal-Provider-Order / Ignore / Only and X-Wireseal-Sort headers).',
    properties: {
      order: {
        type: 'array',
        items: { type: 'string', enum: PROVIDER_LIST.map((p) => p.id) },
        description: 'Preferred upstream providers tried in order.',
      },
      ignore: {
        type: 'array',
        items: { type: 'string', enum: PROVIDER_LIST.map((p) => p.id) },
        description: 'Upstream providers to exclude from route selection.',
      },
      only: {
        type: 'array',
        items: { type: 'string', enum: PROVIDER_LIST.map((p) => p.id) },
        description: 'Restrict route selection exclusively to these upstream providers.',
      },
      sort: {
        type: 'string',
        enum: ['latency', 'throughput', 'zdr'],
        description: 'Sort eligible routes by lowest latency, highest throughput, or ZDR first.',
      },
      allow_fallbacks: {
        type: 'boolean',
        default: true,
        description: 'When false, restrict dispatch strictly to the top matching route.',
      },
    },
  };

  const v50RequestParameters = [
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

  const spec = {
    openapi: '3.1.0',
    info: {
      title: 'Wireseal V5.1 Public Multimodal Gateway, MCP & Authenticity API',
      version: '5.1.0',
      description:
        'Open-source Zero-Card, Zero-Operator-AI-Spend unified gateway (OpenAI Chat Completions, Responses, Anthropic Messages, Streamable HTTP MCP, Calibrated Decisions /v1/decisions, Images, TTS, STT, Embeddings, Rerank, OCR, 3D & Video) routing recurring free providers with 1-Click OAuth, Ed25519 receipts, C2SP Merkle transparency logs, Anti-StealC tool safety, Never-Stop Mode, V5.0 composable modifiers (:redact reversible secret scrubbing, :compact context compaction, :cache $0 edge cache, :online live web search), session-sticky prompt caching, strict json_schema auto-repair, granular provider routing, Scoped Virtual Keys, Usage Analytics, and zero-dependency TypeScript (@wireseal/sdk) & Python (wireseal) SDKs. Versioning & Deprecation Policy (RFC 8594): all endpoints are URL-versioned under /v1/ and emit Deprecation and Sunset headers at least 90 calendar days prior to any breaking change or retirement. Rate Limits: responses include standard RateLimit-Policy, RateLimit-Limit, RateLimit-Remaining, and RateLimit-Reset headers (plus Retry-After on HTTP 429).',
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
      { url: apiBase, description: 'Wireseal Global Edge Gateway (/v1/*)' },
      { url: appUrl, description: 'Wireseal Web Portal API (/api/*)' },
    ],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'wsl_live_...',
          description: 'Wireseal Scoped Virtual API key for OpenAI-compatible and MCP endpoints.',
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
            authorizationCode: {
              authorizationUrl: `${appUrl}/oauth/authorize`,
              tokenUrl: `${appUrl}/api/oauth/mcp/token`,
              scopes: {
                'models:read': 'Read public model catalog, live status, and provider metadata.',
                'inference:write': 'Execute LLM, Decision, and Multimodal inference through user-owned pools.',
                'receipts:read': 'Retrieve and verify Ed25519 receipts and C2SP Merkle transparency proofs.',
                'keys:manage': 'List, mint, and revoke Scoped Virtual Keys and read usage telemetry.',
                'mcp:read': 'Call read-only MCP tools (list models, check pool health, verify receipts).',
                'mcp:inference': 'Invoke MCP subtask delegation tools using connected free provider pools.',
              },
            },
          },
        },
      },
      schemas: {
        ErrorDetail: {
          type: 'object',
          required: ['message', 'type'],
          properties: {
            message: { type: 'string', description: 'Human-readable error explanation.' },
            type: {
              type: 'string',
              description: 'Machine-readable error category (e.g. invalid_request_error, authentication_error, rate_limit_error, policy_error, server_error).',
            },
            code: {
              type: 'string',
              description: 'Stable machine-readable error code (e.g. model_not_allowed_for_key, zdr_route_unavailable, zdr_online_conflict, api_key_expired, rate_limited).',
            },
            param: { type: ['string', 'null'], description: 'Optional offending request field.' },
          },
        },
        ErrorResponse: {
          type: 'object',
          required: ['error'],
          properties: {
            type: { type: 'string', enum: ['error'] },
            error: { $ref: '#/components/schemas/ErrorDetail' },
          },
        },
        ModelEntry: {
          type: 'object',
          required: ['id', 'object', 'owned_by'],
          properties: {
            id: { type: 'string' },
            object: { type: 'string', enum: ['model'] },
            created: { type: 'integer' },
            owned_by: { type: 'string' },
            x_verification: { type: 'object', additionalProperties: true },
            x_privacy: { type: 'object', additionalProperties: true },
          },
        },
        ModelListResponse: {
          type: 'object',
          required: ['object', 'data'],
          properties: {
            object: { type: 'string', enum: ['list'] },
            data: { type: 'array', items: { $ref: '#/components/schemas/ModelEntry' } },
          },
        },
        ChatCompletionResponse: {
          type: 'object',
          required: ['id', 'object', 'created', 'model', 'choices'],
          properties: {
            id: { type: 'string' },
            object: { type: 'string', enum: ['chat.completion'] },
            created: { type: 'integer' },
            model: { type: 'string' },
            choices: { type: 'array', items: { type: 'object', additionalProperties: true } },
            usage: { type: 'object', additionalProperties: true },
          },
        },
        OpenAiResponsesPayload: {
          type: 'object',
          required: ['id', 'object', 'model', 'output'],
          properties: {
            id: { type: 'string' },
            object: { type: 'string', enum: ['response'] },
            model: { type: 'string' },
            status: { type: 'string' },
            output: { type: 'array', items: { type: 'object', additionalProperties: true } },
            usage: { type: 'object', additionalProperties: true },
          },
        },
        AnthropicMessageResponse: {
          type: 'object',
          required: ['id', 'type', 'role', 'model', 'content'],
          properties: {
            id: { type: 'string' },
            type: { type: 'string', enum: ['message'] },
            role: { type: 'string', enum: ['assistant'] },
            model: { type: 'string' },
            content: { type: 'array', items: { type: 'object', additionalProperties: true } },
            stop_reason: { type: ['string', 'null'] },
            usage: { type: 'object', additionalProperties: true },
          },
        },
        TokenCountResponse: {
          type: 'object',
          required: ['input_tokens'],
          properties: {
            input_tokens: { type: 'integer', minimum: 0 },
          },
        },
        McpJsonRpcResponse: {
          type: 'object',
          required: ['jsonrpc', 'id'],
          properties: {
            jsonrpc: { type: 'string', enum: ['2.0'] },
            id: { type: ['string', 'number', 'null'] },
            result: { type: 'object', additionalProperties: true },
            error: {
              type: 'object',
              properties: {
                code: { type: 'integer' },
                message: { type: 'string' },
              },
            },
          },
        },
        ReceiptPayload: {
          type: 'object',
          required: ['receiptId', 'modelRequested', 'modelServed', 'upstreamProvider', 'signature'],
          properties: {
            receiptId: { type: 'string' },
            modelRequested: { type: 'string' },
            modelServed: { type: 'string' },
            upstreamProvider: { type: 'string' },
            proofTier: { type: 'string', enum: ['T1-Audited', 'T2-Proven', 'T3-Attested'] },
            requestSha256: { type: 'string' },
            responseSha256: { type: 'string' },
            signature: { type: 'string' },
            keyId: { type: 'string' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        GenericJsonObject: {
          type: 'object',
          additionalProperties: true,
        },
      },
      parameters: {
        ZdrHeader: {
          name: WIRESEAL_HEADERS.ZDR_ONLY,
          in: 'header',
          required: false,
          description:
            'Enforce fail-closed Zero Data Retention (no-training) routing (`true` or `1`, equivalent to `:zdr` modifier). Returns HTTP 422 `zdr_route_unavailable` if no ZDR route is eligible.',
          schema: { type: 'string', enum: ['true', '1'] },
        },
        NeverStopHeader: {
          name: WIRESEAL_HEADERS.NEVER_STOP,
          in: 'header',
          required: false,
          description:
            'Opt in to Never-Stop Mode (`true` or `1`) so single-model requests expand into a deterministic 4-model distinct-provider peer chain on HTTP 402/429 (combinable with fail-closed :zdr).',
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
          schema: { type: 'string', enum: PROVIDER_LIST.map((p) => p.id) },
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
          description: 'Whether Zero Data Retention (no-training) route enforcement was active.',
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
        [WIRESEAL_HEADERS.STRUCTURED_OUTPUT]: {
          description:
            'Strict `json_schema` enforcement status (`native`, `validated`, or `repaired`).',
          schema: { type: 'string', enum: ['native', 'validated', 'repaired'] },
        },
        [WIRESEAL_HEADERS.RECEIPT_PERSISTED]: {
          description:
            'Indicates whether this signed Ed25519 receipt was persisted to D1 for lookup via GET /v1/receipts/{id} (`true` on incidents, 1% default sampling, or when X-Wireseal-Persist-Receipt: true is sent).',
          schema: { type: 'string', enum: ['true', 'false'] },
        },
      },
    },
    paths: {
      '/v1/models': {
        get: {
          summary: `List all ${ALL_MODELS.length + MEDIA_MODELS.length} live-verified free models (${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} Multimodal & Decision) across ${PROVIDER_LIST.length} zero-card providers`,
          description: `Returns the OpenAI-compatible live model list enriched with x_verification and x_privacy. Unauthenticated requests return the full live catalog across ${PROVIDER_LIST.length} zero-card providers. Authenticated requests (Authorization: Bearer wsl_live_...) automatically return only models immediately usable on the caller's enabled Free Cloud pools and connected OAuth/BYOK credentials (respecting scoped key allowlists and ZDR-only key policies); pass include_unconnected=true (or connected_only=false) to retrieve the full live catalog.`,
          parameters: [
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
                enum: [
                  'decision',
                  'image',
                  'audio-tts',
                  'audio-s2s',
                  'audio-stt',
                  'music-midi',
                  '3d',
                  'video',
                  'embeddings',
                  'rerank',
                  'ocr',
                ],
              },
              description: 'Filter by specific media or decision modality (e.g. modality=decision).',
            },
            {
              name: 'tab_group',
              in: 'query',
              required: false,
              schema: {
                type: 'string',
                enum: ['decision', 'image', 'audio', '3d-video', 'rag-ocr'],
              },
              description: `Filter by portal tab group (e.g. tab_group=decision returns all ${DECISION_MODELS.length} Decision models and wireseal/decision).`,
            },
          ],
          responses: {
            '200': {
              description:
                'OpenAI-compatible model list enriched with x_verification and x_privacy.',
            },
          },
        },
      },
      '/v1/chat/completions': {
        post: {
          summary: 'OpenAI-compatible chat completions (streaming SSE & non-streaming)',
          security: [{ BearerAuth: [] }],
          parameters: v50RequestParameters,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['model', 'messages'],
                  properties: {
                    model: flexibleModelSchema(
                      'Canonical model ID, semantic alias (including wireseal/never-stop), comma-separated inline failover chain, or wireseal/combo/<slug>. Compose trailing modifiers in any order: :zdr, :fast, :fallback, :never-stop, :redact, :compact, :online, :cache.',
                    ),
                    messages: { type: 'array', items: { type: 'object' } },
                    stream: { type: 'boolean', default: false },
                    temperature: { type: 'number' },
                    max_tokens: { type: 'integer' },
                    tools: { type: 'array', items: { type: 'object' } },
                    response_format: {
                      type: 'object',
                      description:
                        'Supports strict `json_schema` routing to native providers plus deterministic validation and 1-pass auto-repair (`X-Wireseal-Structured-Output`).',
                    },
                    provider: providerRoutingSchema,
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'JSON completion or text/event-stream SSE with X-Wireseal-* headers.',
            },
            '403': {
              description:
                'Model blocked by Scoped Virtual Key policy (`model_not_allowed_for_key`).',
            },
            '422': {
              description:
                'Fail-closed ZDR rejection (`zdr_route_unavailable` or `zdr_online_conflict`).',
            },
            '429': {
              description: 'Honest rate limit / quota exhaustion (Zero-Silent-Fallback).',
            },
          },
        },
      },
      '/v1/responses': {
        post: {
          summary: 'OpenAI Responses API compatible endpoint (streaming SSE & non-streaming)',
          security: [{ BearerAuth: [] }],
          parameters: v50RequestParameters,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['model', 'input'],
                  properties: {
                    model: flexibleModelSchema(
                      'Canonical model ID, semantic alias (including wireseal/never-stop), comma-separated chain, or wireseal/combo/<slug> with composable :zdr/:fast/:fallback/:never-stop/:redact/:compact/:online/:cache modifiers.',
                    ),
                    input: { description: 'Prompt string or structured Responses input items.' },
                    instructions: { type: 'string' },
                    tools: { type: 'array', items: { type: 'object' } },
                    max_output_tokens: { type: 'integer' },
                    stream: { type: 'boolean', default: false },
                    provider: providerRoutingSchema,
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'OpenAI Responses payload or SSE stream with X-Wireseal-* headers.',
            },
          },
        },
      },
      '/v1/messages': {
        post: {
          summary:
            'Anthropic Messages API compatible endpoint (drop-in for Claude Code & Anthropic SDKs)',
          security: [{ AnthropicApiKey: [] }],
          parameters: v50RequestParameters,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['model', 'max_tokens', 'messages'],
                  properties: {
                    model: flexibleModelSchema(
                      'Canonical model ID, semantic alias (including wireseal/never-stop), Claude alias, comma-separated chain, or wireseal/combo/<slug> with composable :zdr/:fast/:fallback/:never-stop/:redact/:compact/:online/:cache modifiers.',
                    ),
                    max_tokens: { type: 'integer' },
                    system: { type: 'string' },
                    messages: { type: 'array', items: { type: 'object' } },
                    tools: { type: 'array', items: { type: 'object' } },
                    stream: { type: 'boolean', default: false },
                    provider: providerRoutingSchema,
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Anthropic message response or SSE stream with X-Wireseal-* headers.',
            },
          },
        },
      },
      '/v1/messages/count_tokens': {
        post: {
          summary: 'Anthropic Messages API token counter compatible endpoint',
          security: [{ AnthropicApiKey: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['model', 'messages'],
                  properties: {
                    model: flexibleModelSchema(
                      'Canonical model ID, semantic alias, or Claude alias to estimate input tokens for.',
                    ),
                    system: { type: 'string' },
                    messages: { type: 'array', items: { type: 'object' } },
                    tools: { type: 'array', items: { type: 'object' } },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Estimated input token count (`{ input_tokens }`).',
            },
          },
        },
      },
      '/mcp': {
        post: {
          summary:
            'Streamable HTTP Model Context Protocol (MCP) JSON-RPC 2.0 endpoint for Claude Code, Cursor & agents',
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['jsonrpc', 'method'],
                  properties: {
                    jsonrpc: { type: 'string', enum: ['2.0'] },
                    id: { description: 'JSON-RPC request identifier.' },
                    method: {
                      type: 'string',
                      description: 'MCP method (initialize, tools/list, tools/call, resources/list).',
                    },
                    params: { type: 'object' },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description:
                'JSON-RPC 2.0 MCP response exposing Wireseal catalog, status, receipt verification, and BYOK ask_model tools.',
            },
          },
        },
      },
      '/api/keys': {
        get: {
          summary:
            'List authenticated user Scoped Virtual Keys with parsed expiry, RPM cap, scope preset, model allowlist, and auto-modifier flags',
          security: [{ SessionCookieAuth: [] }],
          responses: {
            '200': { description: 'Masked Scoped Virtual Key records.' },
            '401': { description: 'Authentication required.' },
          },
        },
        post: {
          summary:
            'Mint a new Scoped Virtual Key (`wsl_live_...`, plaintext returned once) or run a live Gateway test ping',
          security: [{ SessionCookieAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    action: { type: 'string', enum: ['create', 'ping', 'demo_signout'], default: 'create' },
                    name: { type: 'string', minLength: 1, maxLength: 64, default: 'Default Key' },
                    zdrOnly: { type: 'boolean' },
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
                    scopePreset: {
                      type: 'string',
                      enum: ['all', 'zdr', 'fast', 'flagship', 'custom'],
                    },
                    allowedModels: {
                      type: 'array',
                      maxItems: 50,
                      items: { type: 'string' },
                      description: 'Up to 50 canonical model IDs / slugs (trimmed & deduplicated).',
                    },
                    redactSecrets: { type: 'boolean' },
                    compactContext: { type: 'boolean' },
                    cacheEnabled: { type: 'boolean' },
                  },
                },
              },
            },
          },
          responses: {
            '201': { description: 'Newly minted Scoped Virtual Key (plaintextKey returned once).' },
            '400': { description: 'Validation failed or max active key limit reached.' },
            '401': { description: 'Authentication required.' },
          },
        },
        patch: {
          summary:
            'Update a Scoped Virtual Key in place (name, enabled/paused, RPM, daily RPD/TPD budgets, ZDR-only, scope preset, model allowlist, auto-modifiers) or rotate its secret while purging Edge KV',
          security: [{ SessionCookieAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['id'],
                  properties: {
                    id: { type: 'string', minLength: 1 },
                    action: { type: 'string', enum: ['update', 'rotate'], default: 'update' },
                    name: { type: 'string', minLength: 1, maxLength: 64 },
                    enabled: { type: 'boolean' },
                    rateLimitMax: { type: 'integer', minimum: 1, maximum: 120 },
                    rateLimitRpd: { type: ['integer', 'null'], minimum: 1, maximum: 1_000_000 },
                    rateLimitTpd: { type: ['integer', 'null'], minimum: 1000, maximum: 1_000_000_000 },
                    zdrOnly: { type: 'boolean' },
                    scopePreset: {
                      type: 'string',
                      enum: ['all', 'zdr', 'fast', 'flagship', 'custom'],
                    },
                    allowedModels: {
                      type: 'array',
                      maxItems: 50,
                      items: { type: 'string' },
                    },
                    redactSecrets: { type: 'boolean' },
                    compactContext: { type: 'boolean' },
                    cacheEnabled: { type: 'boolean' },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Updated key metadata or rotated plaintext secret (returned once).',
            },
            '401': { description: 'Authentication required.' },
            '404': { description: 'API key not found.' },
          },
        },
        delete: {
          summary: 'Revoke a Scoped Virtual Key and purge its SHA-256 cache entry from Edge KV',
          security: [{ SessionCookieAuth: [] }],
          responses: {
            '200': { description: 'Key revoked and KV purged.' },
          },
        },
      },
      '/api/keys/telemetry': {
        get: {
          summary:
            'Authenticated multi-day (7d/30d) usage analytics proxy returning daily series, per-key & per-model breakdowns, zero-PII recent logs, and window totals',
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
            },
            '401': { description: 'Authentication required.' },
          },
        },
      },
      '/api/combos': {
        get: {
          summary: 'List authenticated user custom failover combos (wireseal/combo/<slug>)',
          security: [{ SessionCookieAuth: [] }],
          responses: {
            '200': { description: 'User custom routing presets.' },
            '401': { description: 'Authentication required.' },
          },
        },
        post: {
          summary: 'Create a custom ordered failover combo (up to 8 steps, max 10 combos) and purge Edge KV',
          security: [{ SessionCookieAuth: [] }],
          responses: {
            '201': { description: 'Created combo preset.' },
          },
        },
        put: {
          summary: 'Update an existing custom failover combo and purge Edge KV',
          security: [{ SessionCookieAuth: [] }],
          responses: {
            '200': { description: 'Updated combo preset.' },
          },
        },
        delete: {
          summary: 'Delete a custom failover combo and purge Edge KV',
          security: [{ SessionCookieAuth: [] }],
          responses: {
            '200': { description: 'Deleted combo preset.' },
          },
        },
      },
      '/api/credentials/balances': {
        get: {
          summary:
            'Fetch live OpenRouter free-tier quota status for the authenticated user (RAM-only decrypt, Cache-Control: no-store)',
          security: [{ SessionCookieAuth: [] }],
          responses: {
            '200': { description: 'Live free-tier quota status keyed by provider ID (openrouter).' },
            '401': { description: 'Authentication required.' },
          },
        },
      },
      '/v1/status': {
        get: {
          summary: 'Live Gateway multi-provider model availability, passive telemetry & quantization status',
          responses: {
            '200': {
              description: 'Consolidated live model status dictionary and array.',
            },
          },
        },
      },
      '/v1/observatory': {
        get: {
          summary:
            'Live 24-hour Free AI Observatory telemetry (p50/p95 TTFT, tokens/sec, success rate, 429 rate, and fastest observed model routes across zero-card providers)',
          responses: {
            '200': {
              description: 'ObservatorySnapshot JSON with summary, providers, and fastest_routes.',
            },
          },
        },
      },
      '/v1/account/cooldowns/clear': {
        post: {
          summary:
            'Clear active HTTP 402/429 provider cooldowns for the authenticated account (either a specific provider/keyLabel or clearAll: true)',
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    provider: {
                      type: 'string',
                      enum: PROVIDER_LIST.map((p) => p.id),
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
              },
            },
          },
          responses: {
            '200': { description: 'Cooldown reset confirmation payload.' },
            '401': { description: 'Personal Wireseal API key (wsl_live_...) required.' },
            '403': { description: 'Insufficient scope or mismatched userId.' },
          },
        },
      },
      '/v1/incidents': {
        get: {
          summary: 'Recent Gateway cryptographic drift, silent-swap, tool-block & quarantine incidents',
          parameters: [
            {
              name: 'limit',
              in: 'query',
              required: false,
              schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
            },
          ],
          responses: {
            '200': {
              description: 'Chronological list of real persisted incidents.',
            },
          },
        },
      },
      '/v1/receipts/{id}': {
        get: {
          summary: 'Retrieve a persisted signed Ed25519 Wireseal receipt and Merkle coordinates',
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string', pattern: '^rcpt_[A-Za-z0-9_-]{16,64}$' },
            },
          ],
          responses: {
            '200': { description: 'Signed WiresealReceipt JSON (digests only, zero plaintext).' },
            '404': { description: 'Receipt not found or expired.' },
          },
        },
      },
      '/.well-known/wireseal-jwks.json': {
        get: {
          summary: 'Public Ed25519 JWK Set for offline browser & CLI receipt verification',
          responses: {
            '200': { description: 'RFC 7517 JWK Set containing Ed25519 verification keys.' },
          },
        },
      },
      '/v1/decisions': {
        post: {
          summary: 'Unified Calibrated Decision / System One API across zero-card recurring models (Google AI Studio, OpenRouter, Cloudflare Clef, NVIDIA NIM)',
          security: [{ BearerAuth: [] }],
          parameters: [
            { $ref: '#/components/parameters/ZdrHeader' },
            { $ref: '#/components/parameters/CacheHeader' },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['questions'],
                  properties: {
                    model: {
                      default: 'wireseal/decision',
                      anyOf: [
                        {
                          type: 'string',
                          enum: [...DECISION_MODELS.map((m) => m.id), 'wireseal/decision'],
                        },
                        { type: 'string', minLength: 1 },
                      ],
                    },
                    input: {
                      description: 'Text, JSON, or multimodal state to evaluate (alias of "state").',
                    },
                    state: {
                      description: 'Text, JSON, or multimodal state to evaluate (alias of "input").',
                    },
                    questions: {
                      type: 'object',
                      description:
                        'Non-empty map of question IDs to calibrated schemas (noul/predicate, choice, score, locate). Wireseal translates criteria fields automatically per upstream provider.',
                    },
                    provider: providerRoutingSchema,
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description:
                'Calibrated decision verdict JSON sealed with Ed25519 X-Wireseal-* receipt headers.',
            },
            '422': {
              description: 'Fail-closed ZDR rejection when no Zero-Data-Retention route exists.',
            },
            '429': {
              description: 'Honest upstream rate limit after automatic 402/429 failover attempts.',
            },
          },
        },
      },
      '/v1/images/generations': {
        post: {
          summary: 'OpenAI-compatible image generation & editing with Ed25519 receipt',
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['prompt'],
                  properties: {
                    model: {
                      anyOf: [
                        {
                          type: 'string',
                          enum: [
                            ...MEDIA_MODELS.filter((m) => m.modality === 'image').map((m) => m.id),
                            'wireseal/image',
                          ],
                        },
                        { type: 'string', minLength: 1 },
                      ],
                    },
                    prompt: { type: 'string' },
                    size: { type: 'string', default: '1024x1024' },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'OpenAI image response sealed with Ed25519 headers.' } },
        },
      },
      '/v1/audio/speech': {
        post: {
          summary:
            'OpenAI-compatible TTS (ElevenLabs v3, Cartesia Sonic 3.6, Gemini 3.8 Flash TTS, Fish Audio S3 Pro Free, Inworld TTS-2, Vaaya Kokoro 82M, Aura-2, Orpheus) with Ed25519 receipt',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'Binary audio/mpeg or audio/wav sealed with Ed25519 headers.' } },
        },
      },
      '/v1/audio/transcriptions': {
        post: {
          summary:
            'OpenAI Whisper-compatible STT (Google Gemini Transcribe 1, ElevenLabs Scribe v3, Cartesia Ink-2, Deepgram Nova-3, Whisper Large v3 Turbo)',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'JSON transcription sealed with Ed25519 headers.' } },
        },
      },
      '/v1/embeddings': {
        post: {
          summary: 'OpenAI-compatible text & multimodal embeddings with Ed25519 receipt and optional :cache edge caching',
          security: [{ BearerAuth: [] }],
          parameters: [
            { $ref: '#/components/parameters/ZdrHeader' },
            { $ref: '#/components/parameters/CacheHeader' },
          ],
          responses: { '200': { description: 'OpenAI embeddings list sealed with Ed25519 headers.' } },
        },
      },
      '/v1/rerank': {
        post: {
          summary:
            'Cross-encoder RAG reranking (Cohere Rerank v5.0 Pro/Fast, Nemotron 3.5 Rerank 8B, BAAI BGE Reranker Base v2) with optional :cache edge caching',
          security: [{ BearerAuth: [] }],
          parameters: [
            { $ref: '#/components/parameters/ZdrHeader' },
            { $ref: '#/components/parameters/CacheHeader' },
          ],
          responses: { '200': { description: 'Ranked document scores sealed with Ed25519 headers.' } },
        },
      },
      '/v1/ocr': {
        post: {
          summary: 'Structured document & table OCR (Nemotron OCR v2, Moondream 3.1, Typhoon OCR v1.5) with optional :cache edge caching',
          security: [{ BearerAuth: [] }],
          parameters: [
            { $ref: '#/components/parameters/ZdrHeader' },
            { $ref: '#/components/parameters/CacheHeader' },
          ],
          responses: { '200': { description: 'OCR text/layout JSON sealed with Ed25519 headers.' } },
        },
      },
      '/v1/3d/generations': {
        post: {
          summary: 'Text/image-to-3D .glb mesh generation (Microsoft TRELLIS)',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'Binary .glb or task JSON sealed with Ed25519 headers.' } },
        },
      },
      '/v1/videos/generations': {
        post: {
          summary: 'World/physics video generation (NVIDIA Cosmos 3)',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'Video response sealed with Ed25519 headers.' } },
        },
      },
      '/v1/transparency/checkpoint': {
        get: {
          summary: 'Latest C2SP signed-note Merkle transparency log checkpoint',
          responses: {
            '200': { description: 'C2SP tlog-checkpoint signed note.' },
          },
        },
      },
      '/oauth/kilo-client.json': {
        get: {
          summary: 'OAuth 2.1 Client ID Metadata Document (CIMD) for zero-registration Kilo Gateway connect',
          responses: {
            '200': { description: 'OAuth 2.1 public client metadata JSON.' },
          },
        },
      },
      '/api/status': {
        get: {
          summary: 'Web Portal enriched live model registry, provider metadata, and checkpoint summary',
          responses: {
            '200': { description: 'Enriched model status JSON with top-level id/modelId parity.' },
          },
        },
      },
      '/api/incidents': {
        get: {
          summary: 'Web Portal cryptographic drift & quarantine incident feed (JSON or RSS 2.0 via ?format=rss)',
          parameters: [
            {
              name: 'format',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['json', 'rss'] },
            },
            {
              name: 'limit',
              in: 'query',
              required: false,
              schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
            },
          ],
          responses: {
            '200': { description: 'JSON incident & quantization payload or RSS 2.0 XML feed.' },
          },
        },
      },
    },
  };

  const OPERATION_META: Record<
    string,
    {
      operationId: string;
      successSchemaRef: string;
      oauthScopes?: readonly string[];
      binaryMediaTypes?: readonly string[];
      supportsSse?: boolean;
    }
  > = {
    'get /v1/models': {
      operationId: 'listModels',
      successSchemaRef: '#/components/schemas/ModelListResponse',
      oauthScopes: ['models:read'],
    },
    'post /v1/chat/completions': {
      operationId: 'createChatCompletion',
      successSchemaRef: '#/components/schemas/ChatCompletionResponse',
      oauthScopes: ['inference:write'],
      supportsSse: true,
    },
    'post /v1/responses': {
      operationId: 'createResponse',
      successSchemaRef: '#/components/schemas/OpenAiResponsesPayload',
      oauthScopes: ['inference:write'],
      supportsSse: true,
    },
    'post /v1/messages': {
      operationId: 'createAnthropicMessage',
      successSchemaRef: '#/components/schemas/AnthropicMessageResponse',
      oauthScopes: ['inference:write'],
      supportsSse: true,
    },
    'post /v1/messages/count_tokens': {
      operationId: 'countAnthropicMessageTokens',
      successSchemaRef: '#/components/schemas/TokenCountResponse',
      oauthScopes: ['inference:write'],
    },
    'post /mcp': {
      operationId: 'invokeMcpJsonRpc',
      successSchemaRef: '#/components/schemas/McpJsonRpcResponse',
      oauthScopes: ['mcp:read', 'mcp:inference'],
    },
    'get /api/keys': {
      operationId: 'listScopedKeys',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['keys:manage'],
    },
    'post /api/keys': {
      operationId: 'createOrTestScopedKey',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['keys:manage'],
    },
    'patch /api/keys': {
      operationId: 'updateOrRotateScopedKey',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['keys:manage'],
    },
    'delete /api/keys': {
      operationId: 'revokeScopedKey',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['keys:manage'],
    },
    'get /api/keys/telemetry': {
      operationId: 'getUsageTelemetry',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['keys:manage'],
    },
    'get /api/combos': {
      operationId: 'listFailoverCombos',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['keys:manage'],
    },
    'post /api/combos': {
      operationId: 'createFailoverCombo',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['keys:manage'],
    },
    'put /api/combos': {
      operationId: 'updateFailoverCombo',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['keys:manage'],
    },
    'delete /api/combos': {
      operationId: 'deleteFailoverCombo',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['keys:manage'],
    },
    'get /api/credentials/balances': {
      operationId: 'getCredentialBalances',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['keys:manage'],
    },
    'get /v1/status': {
      operationId: 'getGatewayStatus',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['models:read'],
    },
    'get /v1/observatory': {
      operationId: 'getObservatoryTelemetry',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['models:read'],
    },
    'post /v1/account/cooldowns/clear': {
      operationId: 'clearAccountCooldowns',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['inference:write'],
    },
    'get /v1/incidents': {
      operationId: 'listGatewayIncidents',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['models:read'],
    },
    'get /v1/receipts/{id}': {
      operationId: 'getSignedReceipt',
      successSchemaRef: '#/components/schemas/ReceiptPayload',
      oauthScopes: ['receipts:read'],
    },
    'get /.well-known/wireseal-jwks.json': {
      operationId: 'getPublicJwks',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
    },
    'post /v1/decisions': {
      operationId: 'createCalibratedDecision',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['inference:write'],
    },
    'post /v1/images/generations': {
      operationId: 'createImageGeneration',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['inference:write'],
    },
    'post /v1/audio/speech': {
      operationId: 'createSpeechAudio',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['inference:write'],
      binaryMediaTypes: ['audio/mpeg', 'audio/wav'],
    },
    'post /v1/audio/transcriptions': {
      operationId: 'createAudioTranscription',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['inference:write'],
    },
    'post /v1/embeddings': {
      operationId: 'createEmbeddings',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['inference:write'],
    },
    'post /v1/rerank': {
      operationId: 'rerankDocuments',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['inference:write'],
    },
    'post /v1/ocr': {
      operationId: 'extractDocumentOcr',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['inference:write'],
    },
    'post /v1/3d/generations': {
      operationId: 'create3dGeneration',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['inference:write'],
    },
    'post /v1/videos/generations': {
      operationId: 'createVideoGeneration',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['inference:write'],
    },
    'get /v1/transparency/checkpoint': {
      operationId: 'getTransparencyCheckpoint',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
      oauthScopes: ['receipts:read'],
    },
    'get /oauth/kilo-client.json': {
      operationId: 'getKiloCimdMetadata',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
    },
    'get /api/status': {
      operationId: 'getPortalStatus',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
    },
    'get /api/incidents': {
      operationId: 'listPortalIncidents',
      successSchemaRef: '#/components/schemas/GenericJsonObject',
    },
  };

  const errorContent = {
    'application/json': {
      schema: { $ref: '#/components/schemas/ErrorResponse' },
    },
  };

  for (const [pathKey, pathItem] of Object.entries(spec.paths)) {
    for (const [methodKey, rawOp] of Object.entries(pathItem as Record<string, Record<string, unknown>>)) {
      const lookup = `${methodKey.toLowerCase()} ${pathKey}`;
      const meta = OPERATION_META[lookup];
      const fallbackOpId = `${methodKey.toLowerCase()}_${pathKey.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '')}`;
      rawOp.operationId = meta?.operationId ?? fallbackOpId;
      if (!rawOp.description && typeof rawOp.summary === 'string') {
        rawOp.description = rawOp.summary;
      }
      if (meta?.oauthScopes && Array.isArray(rawOp.security)) {
        rawOp.security = [...rawOp.security, { OAuth2: [...meta.oauthScopes] }];
      }
      const responses = (rawOp.responses ?? {}) as Record<string, Record<string, unknown>>;
      for (const [statusCode, resp] of Object.entries(responses)) {
        if (!resp.content) {
          if (statusCode.startsWith('2')) {
            const mediaContent: Record<string, unknown> = {};
            if (meta?.binaryMediaTypes) {
              for (const mt of meta.binaryMediaTypes) {
                mediaContent[mt] = { schema: { type: 'string', format: 'binary' } };
              }
            }
            mediaContent['application/json'] = {
              schema: { $ref: meta?.successSchemaRef ?? '#/components/schemas/GenericJsonObject' },
            };
            if (meta?.supportsSse) {
              mediaContent['text/event-stream'] = {
                schema: {
                  type: 'string',
                  description:
                    'Server-Sent Events stream terminating with a signed `: wireseal-receipt {...}` comment trailer.',
                },
              };
            }
            resp.content = mediaContent;
          } else {
            resp.content = errorContent;
          }
        }
      }
      if (!responses['400']) {
        responses['400'] = { description: 'Invalid request parameters or payload.', content: errorContent };
      }
      if (!responses['429']) {
        responses['429'] = {
          description: 'Rate limit exceeded (see RateLimit-* and Retry-After headers).',
          content: errorContent,
        };
      }
      if (!responses['500']) {
        responses['500'] = { description: 'Internal gateway error.', content: errorContent };
      }
      rawOp.responses = responses;
    }
  }

  return NextResponse.json(spec, {
    headers: {
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      'X-Robots-Tag': 'noindex, follow',
    },
  });
}
