// SPDX-License-Identifier: AGPL-3.0-only
import { GATEWAY_VERSION, MCP_PROTOCOL, MCP_STATELESS_PROTOCOL, MCP_SUPPORTED_PROTOCOLS, MCP_DISCOVERY_META, MODEL_ROUTE_SCHEMA, GATEWAY_MCP_DESCRIPTION } from '@wireseal/shared/discovery';
import {
  ALL_MODELS,
  bytesToBase64,
  COMBO_MODEL_PREFIX,
  diagnosticErrorType,
  generateReceiptId,
  getAliasById,
  getModelById,
  isInlineModelChain,
  parseInlineModelChain,
  parseModelSlugModifiers,
  PROVIDER_METADATA,
  resolveModelOrAlias,
  SEMANTIC_ALIASES,
  sha256Hex,
  WIRESEAL_HEADERS,
  type ModelCategory,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  resolveReceiptStore,
  safeWaitUntil,
  transparencyLogOrigin,
  type AppEnv,
} from '../env.js';
import {
  authenticateRequest,
  hasAuthHeader,
  hasInferenceScope,
  incrementApiKeyUsageAsync,
  isModelAllowedForPrincipal,
  parseHeaderZdrOnly,
  resolveAllUserProviderCredentials,
  type AuthenticatedPrincipal,
} from '../lib/auth.js';
import {
  compactNormalizedChatRequest,
  isCompactEnabled,
} from '../lib/context-compactor.js';
import {
  buildPrincipalCacheScopeKey,
  computeEdgeCacheUrl,
  parseCachedLlmReply,
  readEdgeResponseCache,
  resolveEdgeCacheDecision,
  writeEdgeResponseCache,
} from '../lib/edge-cache.js';
import { getRequestFlags } from '../lib/feature-flags.js';
import {
  isRedactEnabled,
  parseRedactMode,
  redactNormalizedChatRequest,
  unmaskOpenAiCompletion,
  type RedactionSession,
} from '../lib/redact-shield.js';
import { readBoundedBytesFromStream, readBoundedRequestText } from '../lib/body-limit.js';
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
  QUANTIZATION_OUTPUT_SCHEMA,
  executeGetLiveObservatory,
  executeVerifyReceiptLookup,
  executeWiresealCanRun,
  LIVE_OBSERVATORY_INPUT_SCHEMA,
  LIVE_OBSERVATORY_OUTPUT_SCHEMA,
  LiveObservatoryArgsSchema,
  loadMcpLiveCatalog,
  VERIFY_RECEIPT_INPUT_SCHEMA,
  VERIFY_RECEIPT_OUTPUT_SCHEMA,
  VerifyReceiptArgsSchema,
  WIRESEAL_CAN_RUN_TOOL_DEFINITION,
} from '../lib/mcp-shared.js';
import { loadUserRoutingPresets, resolvePresetPreflight } from '../lib/combos.js';
import {
  acquireQuotaLease,
  DEFAULT_LEASE_TTL_MS,
  getUserDailyTelemetry,
  QuotaCoordinatorUnavailableError,
  releaseQuotaAndRecordCall,
  releaseQuotaLease,
} from '../lib/quota-do.js';
import { toProviderRateLimitSnapshot } from '../lib/rate-limit-headers.js';
import {
  createSignedWiresealReceipt,
  emitGatewayTelemetryAndObservability,
  persistReceiptIfRequested,
} from '../lib/receipt-stream.js';
import {
  executeRoutedInference,
  isNeverStopHeaderEnabled,
  isWiresealModelAllowedByPrincipal,
  semanticAliasPool,
  parseProviderRoutingPreferences,
  planRouteExecution,
  RouteResolutionError,
} from '../lib/router.js';
import { getSigningKeyMaterial, SigningKeyUnavailableError } from '../lib/signing.js';
import { inspectOpenAiCompletionToolCalls } from '../lib/tool-safety.js';
import {
  ClientAbortedError,
  fetchUpstreamHeaders,
  quotaTokenCount,
  SecurityPolicyError,
  UpstreamHttpError,
  type NormalizedChatRequest,
  type NormalizedMessage,
} from '../lib/upstreams/index.js';
import {
  applyLiveWebSearchGrounding,
  executeOpenAlexSearch,
  executeTavilySearch,
  isOnlineAllowedWithZdr,
  isOnlineEnabled,
  type WebSearchGroundingOutcome,
} from '../lib/web-search.js';
import {
  buildMcpServerIcons,
  DEFAULT_GATEWAY_ORIGIN,
  DEFAULT_WEB_ORIGIN,
  getRequestOrigin,
  MCP_SERVER_CARD_SCHEMA_URL,
  resolveWebOriginForOAuth,
  type McpServerCardOriginOptions,
} from '../lib/origin.js';
import { assertSafeMediaInputUrl } from '../lib/upstreams/google-gemini.js';
import { mediaRoute } from './media.js';
import {
  acceptsMcpEventStream,
  attachStatelessMcpResponseHeaders,
  buildDocsMcpServerCard,
  dispatchMcpEnvelope,
  negotiateMcpProtocolVersion,
  validateStatelessMcpNotificationHeaders,
  validateStatelessMcpRequestHeaders,
  type McpRequest,
} from './docs-mcp.js';

export { resolveWebOriginForOAuth };

export const MCP_PROTOCOL_VERSION = MCP_PROTOCOL;
export const MCP_SERVER_NAME = 'wireseal-gateway';
export const MCP_SERVER_CARD_NAME = 'dev.wireseal/gateway';
export const MCP_SERVER_TITLE = 'Wireseal Verified Free AI Gateway';
export const MCP_SERVER_VERSION = GATEWAY_VERSION;

export const MCP_SERVER_INSTRUCTIONS =
  'Wireseal is a verified free AI gateway with Ed25519 receipts and a /v1/sandbox test API. Call wireseal_list_live_models (zero-auth) or wireseal_verify_receipt, and read resources/list for catalog and checkpoint data. With Bearer wsl_live_ or OAuth, use wireseal_check_pool_health, wireseal_list_recent_receipts, wireseal_delegate_subtask, or multimodal tools.';

const MCP_OAUTH_SCOPES = ['mcp:read', 'mcp:inference'] as const;

const MCP_TOOL_ERROR_OUTPUT_PROPERTIES = {
  error: {
    type: 'string',
    description: 'Human-readable error message populated when isError is true.',
  },
  code: {
    type: 'string',
    description: 'Machine-readable Wireseal error code populated when isError is true.',
  },
  status: {
    type: 'integer',
    description: 'HTTP-equivalent status code populated when isError is true.',
  },
  upstream_status: {
    type: 'integer',
    description: 'Upstream provider HTTP status code populated on upstream failures.',
  },
  retry_after: {
    type: 'number',
    description: 'Recommended retry delay in seconds when rate-limited or cooling down.',
  },
} as const;

const MAX_MCP_BATCH_SIZE = 50;
const MAX_UNAUTH_MCP_BATCH_SIZE = 10;
const TOKEN_EXPIRY_WARN_MS = 7 * 24 * 60 * 60 * 1000;

const ToolsCallParamsSchema = z.object({
  name: z.string().min(1),
  arguments: z.record(z.string(), z.unknown()).optional().default({}),
});

const ListLiveModelsArgsSchema = z.object({
  category: z.enum(['reasoning', 'coding', 'vision', 'fast']).optional(),
  zdr_only: z.boolean().optional().default(false),
  connected_only: z.boolean().optional(),
  include_unconnected: z.boolean().optional(),
});

const DelegateSubtaskArgsSchema = z.object({
  prompt: z.string().min(1).max(200_000),
  system_prompt: z.string().max(50_000).optional(),
  model: z.string().min(1).max(512).optional().default('wireseal/auto-code'),
  zdr_only: z.boolean().optional().default(false),
  never_stop: z.boolean().optional().default(false),
  online: z.boolean().optional().default(false),
  cache: z.boolean().optional().default(false),
  redact: z.boolean().optional().default(false),
  compact: z.boolean().optional().default(false),
  provider: z
    .object({
      order: z.array(z.string()).optional(),
      ignore: z.array(z.string()).optional(),
      only: z.array(z.string()).optional(),
      sort: z.enum(['latency', 'throughput', 'zdr']).optional(),
      allow_fallbacks: z.boolean().optional(),
    })
    .optional(),
  max_tokens: z.number().int().positive().max(32_768).optional(),
});

const DecideArgsSchema = z.strictObject({
  state: z.union([z.record(z.string(), z.unknown()), z.string()]),
  questions: z.record(z.string(), z.unknown()).refine((value) => Object.keys(value).length > 0),
  model: z.string().min(1).max(512).optional().default('wireseal/decision'),
  zdr_only: z.boolean().optional().default(false),
  redact: z.boolean().optional().default(false),
  cache: z.boolean().optional().default(false),
});

const OcrArgsSchema = z.object({
  image_url: z.string().min(1),
  prompt: z.string().max(2000).optional(),
  model: z.string().min(1).max(512).optional().default('wireseal/ocr'),
  zdr_only: z.boolean().optional().default(false),
  redact: z.boolean().optional().default(false),
});

const WebSearchArgsSchema = z.strictObject({
  query: z.string().trim().min(1).max(400),
  provider: z.enum(['auto', 'tavily', 'openalex']).optional().default('auto'),
  max_results: z.number().int().min(1).max(10).optional().default(5),
  search_depth: z.enum(['basic', 'advanced']).optional().default('basic'),
  zdr_only: z.boolean().optional().default(false),
});

const EmbedArgsSchema = z
  .strictObject({
    input: z.union([z.string().min(1), z.array(z.string().min(1)).min(1).max(128)]).optional(),
    inputs: z.array(z.string().min(1)).min(1).max(128).optional(),
    model: z.string().min(1).max(512).optional().default('wireseal/embed'),
    dimensions: z.number().int().positive().max(4096).optional(),
    zdr_only: z.boolean().optional().default(false),
    redact: z.boolean().optional().default(false),
    cache: z.boolean().optional().default(false),
  })
  .refine((v) => v.input !== undefined || (v.inputs !== undefined && v.inputs.length > 0), {
    message: 'Either input or inputs is required.',
  });

const ImageArgsSchema = z.object({
  prompt: z.string().min(1).max(4000),
  model: z.string().min(1).max(512).optional().default('wireseal/image'),
  size: z.string().max(32).optional(),
  zdr_only: z.boolean().optional().default(false),
});

const ListRecentReceiptsArgsSchema = z.object({
  days: z.number().int().min(1).max(30).optional().default(7),
  limit: z.number().int().min(1).max(50).optional().default(20),
  receipts_only: z.boolean().optional().default(false),
});

const TranscribeAudioArgsSchema = z
  .strictObject({
    audio_url: z.string().min(1).max(4096).optional(),
    audio_base64: z.string().min(1).max(20_000_000).optional(),
    mime_type: z.string().min(1).max(128).optional(),
    filename: z.string().min(1).max(128).optional(),
    model: z.string().min(1).max(512).optional().default('wireseal/stt'),
    language: z.string().min(2).max(16).optional(),
    prompt: z.string().max(2000).optional(),
    zdr_only: z.boolean().optional().default(false),
    redact: z.boolean().optional().default(false),
  })
  .refine((v) => Boolean(v.audio_url?.trim()) || Boolean(v.audio_base64?.trim()), {
    message: 'Provide either audio_url (public HTTPS URL) or audio_base64.',
  });

const MAX_MCP_AUDIO_BYTES = 15 * 1024 * 1024;
const MCP_AUDIO_FETCH_TIMEOUT_MS = 15_000;

export const MCP_RESOURCE_DEFINITIONS = [
  {
    uri: 'wireseal://catalog/models',
    name: 'live-model-catalog',
    title: 'Wireseal Live Verified Model Catalog',
    description:
      'JSON snapshot of currently live verified zero-card AI models, context lengths, ZDR availability, semantic aliases, and upstream providers.',
    mimeType: 'application/json',
  },
  {
    uri: 'wireseal://transparency/checkpoint',
    name: 'c2sp-merkle-checkpoint',
    title: 'C2SP RFC 6962 Merkle Transparency Checkpoint',
    description:
      'Latest Ed25519-signed C2SP transparency log checkpoint note for offline Merkle inclusion proof verification.',
    mimeType: 'text/plain',
  },
  {
    uri: 'wireseal://sandbox/guide',
    name: 'sandbox-guide',
    title: 'Wireseal Zero-Spend Sandbox Guide',
    description:
      'Markdown guide and copy-paste curl examples for the zero-auth, zero-spend deterministic sandbox environment (/v1/sandbox/*).',
    mimeType: 'text/markdown',
  },
  ...MCP_APP_RESOURCE_DEFINITIONS,
] as const;

export const MCP_TOOL_DEFINITIONS = [
  {
    name: 'wireseal_list_live_models',
    description:
      'Use first to discover live free AI models, semantic aliases (including wireseal/auto-code), and connected custom combos before routing inference. Returns structured fields including generatedAt, catalogFilter, totalLiveModels, modelCount, models (id, category, zdr, contextLength, p50TtftMs, p50TokPerSec, providers), and aliases. Authenticated callers default to usable-only models; pass include_unconnected: true for the full catalog.',
    annotations: {
      title: 'List Live Verified Models',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: buildMcpAppToolMeta(MCP_APP_URIS.MODEL_PICKER),
    inputSchema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          enum: ['reasoning', 'coding', 'vision', 'fast'],
          description: 'Optional category filter.',
        },
        zdr_only: {
          type: 'boolean',
          description: 'When true, only return Zero-Data-Retention (ZDR) models.',
        },
        include_unconnected: {
          type: 'boolean',
          description:
            'When true (authenticated callers), return the full live catalog including models that require connecting additional free provider keys. Defaults to false (usable-only) when authenticated.',
        },
        connected_only: {
          type: 'boolean',
          description:
            'Legacy filter flag: defaults to true for authenticated callers (set false or pass include_unconnected=true to list all live models). Requires auth when set to true.',
        },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        generatedAt: {
          type: 'string',
          description: 'ISO-8601 timestamp when the live catalog snapshot was assembled.',
        },
        catalogFilter: {
          type: 'string',
          enum: ['usable_only', 'all'],
          description: 'Active visibility filter applied to the returned model list.',
        },
        totalLiveModels: {
          type: 'integer',
          description: 'Total live models matching category and ZDR filters before connected-key filtering.',
        },
        connectedProviders: {
          type: 'array',
          items: { type: 'string' },
          description: 'Provider IDs connected for the authenticated caller.',
        },
        filters: {
          type: 'object',
          properties: {
            category: { type: ['string', 'null'] },
            zdr_only: { type: 'boolean' },
            connected_only: { type: 'boolean' },
            include_unconnected: { type: 'boolean' },
          },
          required: ['category', 'zdr_only', 'connected_only', 'include_unconnected'],
        },
        modelCount: {
          type: 'integer',
          description: 'Number of models returned in the models array.',
        },
        hint: {
          type: 'string',
          description: 'Actionable setup hint returned when zero models match the active filters.',
        },
        models: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              category: { type: 'string' },
              liveAvailable: { type: 'boolean' },
              live_available: { type: 'boolean' },
              routes: { type: 'array', items: MODEL_ROUTE_SCHEMA },
              zdr: { type: 'boolean' },
              contextLength: { type: 'integer' },
              supportsTools: { type: 'boolean' },
              supportsVision: { type: 'boolean' },
              p50TtftMs: { type: ['number', 'null'] },
              p50TokPerSec: { type: ['number', 'null'] },
              typicalTokPerSec: { type: 'number' },
              quantization: QUANTIZATION_OUTPUT_SCHEMA,
              providers: { type: 'array', items: { type: 'string' } },
              accessible: { type: 'boolean' },
            },
            required: [
              'id',
              'name',
              'category',
              'liveAvailable',
              'zdr',
              'contextLength',
              'supportsTools',
              'supportsVision',
              'providers',
            ],
          },
        },
        aliases: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              targetModelId: { type: 'string' },
              category: { type: 'string' },
              description: { type: 'string' },
            },
            required: ['id', 'targetModelId', 'category', 'description'],
          },
        },
        combos: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              slug: { type: 'string' },
              name: { type: 'string' },
              zdrOnly: { type: 'boolean' },
              steps: { type: 'array', items: { type: 'object' } },
            },
            required: ['id', 'slug', 'name', 'zdrOnly', 'steps'],
          },
        },
      },
      required: [
        'generatedAt',
        'catalogFilter',
        'totalLiveModels',
        'filters',
        'modelCount',
        'models',
        'aliases',
      ],
    },
  },
  {
    name: 'wireseal_verify_receipt',
    description:
      'Use after inference or during audits to cryptographically verify any Wireseal receipt ID (rcpt_...) against active Ed25519 JWKS, model-match rules, and C2SP Merkle inclusion proofs when merklized. Returns structured fields including ok, receipt_id, signature_valid, model_match_valid, silent_swap_detected, key_id, merkle (checked, checkpoint_valid, inclusion_valid, index, tree_size), receipt, and errors.',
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
    name: 'wireseal_check_pool_health',
    description:
      'Use with a personal Wireseal API key to inspect your live account pool health, quotas, active 429 cooldowns, custom routing combos, and credential expiry warnings before running workloads. Returns structured fields including user_id, day, connected_providers, active_cooldowns, requests_today, total_tokens_today, estimated_usd_saved_today, failovers_dodged_today, by_provider_today, custom_combos, and token_expiry_alerts.',
    annotations: {
      title: 'Check Connected Pool Health',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        user_id: { type: 'string' },
        day: { type: 'string', description: 'UTC day bucket (YYYY-MM-DD).' },
        connected_providers: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              provider: { type: 'string' },
              name: { type: 'string' },
              keyCount: { type: 'integer' },
              keyLabels: { type: 'array', items: { type: 'string' } },
              zdr: { type: 'boolean' },
            },
            required: ['provider', 'name', 'keyCount', 'keyLabels', 'zdr'],
          },
        },
        active_cooldowns: { type: 'array', items: { type: 'object' } },
        requests_today: { type: 'integer' },
        prompt_tokens_today: { type: 'integer' },
        completion_tokens_today: { type: 'integer' },
        total_tokens_today: { type: 'integer' },
        estimated_usd_saved_today: { type: 'number' },
        failovers_dodged_today: { type: 'integer' },
        by_provider_today: { type: 'object' },
        custom_combos_count: { type: 'integer' },
        custom_combos: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              slug: { type: 'string' },
              name: { type: 'string' },
              zdr_only: { type: 'boolean' },
              steps_count: { type: 'integer' },
            },
            required: ['id', 'slug', 'name', 'zdr_only', 'steps_count'],
          },
        },
        token_expiry_alerts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              provider: { type: 'string' },
              keyLabel: { type: 'string' },
              expiresAt: { type: 'string' },
              daysRemaining: { type: 'integer' },
              severity: { type: 'string', enum: ['expired', 'expiring_soon'] },
            },
            required: ['provider', 'keyLabel', 'expiresAt', 'daysRemaining', 'severity'],
          },
        },
      },
      required: [
        'user_id',
        'day',
        'connected_providers',
        'active_cooldowns',
        'requests_today',
        'prompt_tokens_today',
        'completion_tokens_today',
        'total_tokens_today',
        'estimated_usd_saved_today',
        'failovers_dodged_today',
        'by_provider_today',
        'custom_combos_count',
        'custom_combos',
        'token_expiry_alerts',
      ],
    },
  },
  {
    name: 'wireseal_list_recent_receipts',
    description:
      'Use with a personal Wireseal API key to enumerate recent request telemetry entries and signed Ed25519 receipt IDs (rcpt_...) over the last 1 to 30 days, along with aggregated window totals. Returns structured fields including user_id, days, total_matching, totals_in_window, and receipts (receipt_id, timestamp, model_requested, model_served, provider, status, latency_ms, prompt_tokens, completion_tokens, verify_url).',
    annotations: {
      title: 'List Recent Receipts & Usage History',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {
        days: {
          type: 'integer',
          minimum: 1,
          maximum: 30,
          description: 'Number of recent days of usage and receipt history to query (1 to 30, default 7).',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          description: 'Maximum number of recent entries to return (1 to 50, default 20).',
        },
        receipts_only: {
          type: 'boolean',
          description: 'When true, include only entries that carry a signed rcpt_... receipt identifier.',
        },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        user_id: { type: 'string', description: 'Authenticated Wireseal user ID.' },
        days: { type: 'integer', description: 'Lookback window in days applied to the query.' },
        total_matching: { type: 'integer', description: 'Total matching recent entries before limit truncation.' },
        totals_in_window: {
          type: 'object',
          description: 'Aggregated request, token, error, failover, and savings totals for the window.',
          properties: {
            requests: { type: 'integer' },
            prompt_tokens: { type: 'integer' },
            completion_tokens: { type: 'integer' },
            cached_tokens: { type: 'integer' },
            cache_hits: { type: 'integer' },
            errors: { type: 'integer' },
            failovers: { type: 'integer' },
            avg_latency_ms: { type: 'number' },
            estimated_usd_saved: { type: 'number' },
          },
          required: ['requests', 'prompt_tokens', 'completion_tokens', 'errors', 'failovers'],
        },
        receipts: {
          type: 'array',
          description: 'Ordered list of recent request and receipt entries (newest first).',
          items: {
            type: 'object',
            properties: {
              receipt_id: { type: ['string', 'null'] },
              timestamp: { type: 'string' },
              model_requested: { type: 'string' },
              model_served: { type: 'string' },
              provider: { type: 'string' },
              status: { type: 'integer' },
              latency_ms: { type: 'number' },
              prompt_tokens: { type: 'integer' },
              completion_tokens: { type: 'integer' },
              cached_tokens: { type: 'integer' },
              cache_hit: { type: 'boolean' },
              failovers: { type: 'integer' },
              redacted_count: { type: 'integer' },
              verify_url: { type: ['string', 'null'] },
            },
            required: [
              'receipt_id',
              'timestamp',
              'model_requested',
              'model_served',
              'provider',
              'status',
              'latency_ms',
            ],
          },
        },
        ...MCP_TOOL_ERROR_OUTPUT_PROPERTIES,
      },
      anyOf: [
        { required: ['user_id', 'days', 'total_matching', 'totals_in_window', 'receipts'] },
        { required: ['error'] },
      ],
    },
  },
  {
    name: 'wireseal_delegate_subtask',
    description:
      'Use when delegating a coding, reasoning, or chat inference subtask through your authenticated Wireseal account (defaults to wireseal/auto-code with optional :zdr, :redact, :compact, :online, :cache, or :never-stop modifiers). Returns structured fields including content, model_served, provider, receipt_id, zdr_enforced, route_tier, ttft_ms, failover_count, and never_stop_active.',
    annotations: {
      title: 'Delegate Subtask to Free Model',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'User prompt for the delegated subtask.',
        },
        system_prompt: {
          type: 'string',
          description: 'Optional system instruction.',
        },
        model: {
          type: 'string',
          description:
            'Target model, semantic alias (default: wireseal/auto-code, or wireseal/never-stop), or custom combo (wireseal/combo/<slug>). Supports :zdr, :fast, :fallback, :never-stop modifiers.',
        },
        zdr_only: {
          type: 'boolean',
          description: 'Enforce Zero-Data-Retention (fail-closed) routing for this subtask.',
        },
        never_stop: {
          type: 'boolean',
          description: 'Enable Never-Stop cross-provider peer failover for pinned models.',
        },
        online: {
          type: 'boolean',
          description: 'Enable zero-key live web search grounding (:online). Conflicts with zdr_only.',
        },
        cache: {
          type: 'boolean',
          description: 'Enable $0 Cloudflare edge exact-match caching (:cache).',
        },
        redact: {
          type: 'boolean',
          description: 'Enable in-RAM reversible secret & PII scrubbing (:redact).',
        },
        compact: {
          type: 'boolean',
          description: 'Enable deterministic prompt context compaction (:compact).',
        },
        provider: {
          type: 'object',
          description: 'Granular provider routing preferences (order, ignore, only, sort, allow_fallbacks).',
          properties: {
            order: {
              type: 'array',
              items: { type: 'string', description: 'Canonical upstream provider ID.' },
              description: 'Preferred upstream providers tried in order.',
            },
            ignore: {
              type: 'array',
              items: { type: 'string', description: 'Canonical upstream provider ID.' },
              description: 'Upstream providers to exclude from route selection.',
            },
            only: {
              type: 'array',
              items: { type: 'string', description: 'Canonical upstream provider ID.' },
              description: 'Restrict routing to these providers. Omit for no restriction. An empty list permits no routes.',
            },
            sort: {
              type: 'string',
              enum: ['latency', 'throughput', 'zdr'],
              description: 'Preferred route ranking criterion.',
            },
            allow_fallbacks: {
              type: 'boolean',
              description: 'Whether cross-provider fallbacks are permitted if the first route fails.',
            },
          },
          additionalProperties: false,
        },
        max_tokens: {
          type: 'integer',
          minimum: 1,
          maximum: 32768,
          description: 'Optional max output tokens cap.',
        },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'Assistant text response for the delegated subtask.' },
        model_served: { type: 'string', description: 'Exact canonical model ID served by upstream.' },
        provider: { type: 'string', description: 'Upstream provider ID that served the request.' },
        receipt_id: {
          type: ['string', 'null'],
          description: 'Signed Ed25519 Wireseal receipt ID (rcpt_...) verifiable with wireseal_verify_receipt.',
        },
        zdr_enforced: { type: 'boolean' },
        cache_status: { type: 'string' },
        route_tier: { type: ['string', 'null'] },
        route_reason: { type: ['string', 'null'] },
        combo_slug: { type: ['string', 'null'] },
        ttft_ms: { type: 'number' },
        never_stop_active: { type: 'boolean' },
        failover_count: { type: 'integer' },
        failover_reason: { type: ['string', 'null'] },
        queued_ms: { type: 'number' },
        ...MCP_TOOL_ERROR_OUTPUT_PROPERTIES,
      },
      anyOf: [
        { required: ['content', 'model_served', 'provider', 'receipt_id', 'zdr_enforced'] },
        { required: ['error'] },
      ],
    },
  },
  {
    name: 'wireseal_score_decision',
    description:
      'Use when an agent needs calibrated yes/no, multiple-choice, or rubric probability scoring over a structured state via /v1/decisions with zero-cost routing and Ed25519 receipts. Returns structured fields including data (calibrated scores and answers), model_served, provider, receipt_id, zdr_enforced, redacted_count, and cache_status.',
    annotations: {
      title: 'Calibrated Decision Scoring',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        state: {
          type: ['object', 'string'],
          description: 'Structured JSON context or plain text to evaluate.',
          additionalProperties: true,
        },
        questions: {
          type: 'object',
          minProperties: 1,
          description: 'Map of question IDs to decision question schemas.',
          additionalProperties: true,
        },
        model: { type: 'string', minLength: 1, maxLength: 512, description: 'Decision model ID or wireseal/decision.' },
        zdr_only: { type: 'boolean', description: 'Require Zero-Data-Retention providers.' },
        redact: { type: 'boolean', description: 'Scrub secrets/PII in RAM before egress.' },
        cache: { type: 'boolean', description: 'Enable $0 edge cache.' },
      },
      required: ['state', 'questions'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        data: { description: 'Calibrated decision scoring payload returned by /v1/decisions.' },
        model_served: { type: ['string', 'null'] },
        provider: { type: ['string', 'null'] },
        receipt_id: { type: ['string', 'null'] },
        zdr_enforced: { type: 'boolean' },
        redacted_count: { type: 'integer' },
        cache_status: { type: ['string', 'null'] },
        ...MCP_TOOL_ERROR_OUTPUT_PROPERTIES,
      },
      anyOf: [
        {
          required: [
            'data',
            'model_served',
            'provider',
            'receipt_id',
            'zdr_enforced',
            'redacted_count',
            'cache_status',
          ],
        },
        { required: ['error'] },
      ],
    },
  },
  {
    name: 'wireseal_extract_ocr',
    description:
      'Use when extracting text, markdown, or structured tables from a public HTTPS image URL or base64 data URI via /v1/ocr with optional ZDR enforcement and PII redaction. Returns structured fields including data (extracted OCR document payload), model_served, provider, receipt_id, zdr_enforced, redacted_count, and cache_status.',
    annotations: {
      title: 'Document & Image OCR',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        image_url: { type: 'string', description: 'Public HTTPS image URL or data: URI.' },
        prompt: { type: 'string', description: 'Optional extraction instruction.' },
        model: { type: 'string', description: 'OCR model ID or wireseal/ocr.' },
        zdr_only: { type: 'boolean', description: 'Require ZDR providers.' },
        redact: { type: 'boolean', description: 'Scrub secrets/PII from prompt & output.' },
      },
      required: ['image_url'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        data: { description: 'Extracted OCR text, tables, and metadata returned by /v1/ocr.' },
        model_served: { type: ['string', 'null'] },
        provider: { type: ['string', 'null'] },
        receipt_id: { type: ['string', 'null'] },
        zdr_enforced: { type: 'boolean' },
        redacted_count: { type: 'integer' },
        cache_status: { type: ['string', 'null'] },
        ...MCP_TOOL_ERROR_OUTPUT_PROPERTIES,
      },
      anyOf: [
        {
          required: [
            'data',
            'model_served',
            'provider',
            'receipt_id',
            'zdr_enforced',
            'redacted_count',
            'cache_status',
          ],
        },
        { required: ['error'] },
      ],
    },
  },
  {
    name: 'wireseal_create_embeddings',
    description:
      'Use when generating dense vector embeddings for semantic search, retrieval, or clustering from a string or batch of strings via /v1/embeddings with optional dimensions, ZDR, and edge caching. Returns structured fields including data (embedding vectors and token usage), model_served, provider, receipt_id, zdr_enforced, redacted_count, and cache_status.',
    annotations: {
      title: 'Generate Text Embeddings',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        input: {
          type: ['string', 'array'],
          minLength: 1,
          minItems: 1,
          maxItems: 128,
          items: { type: 'string', minLength: 1 },
          description: 'Text or a batch of up to 128 strings to embed.',
        },
        inputs: {
          type: 'array',
          minItems: 1,
          maxItems: 128,
          items: { type: 'string', minLength: 1, description: 'Single text document to embed.' },
          description: 'Optional batch of 1 to 128 text strings to embed in one call.',
        },
        model: { type: 'string', minLength: 1, maxLength: 512, description: 'Embedding model ID or wireseal/embed.' },
        dimensions: {
          type: 'integer',
          minimum: 1,
          maximum: 4096,
          description: 'Optional target output embedding vector dimensionality (1 to 4096).',
        },
        zdr_only: { type: 'boolean', description: 'Require ZDR providers.' },
        redact: { type: 'boolean', description: 'Scrub secrets/PII before embedding.' },
        cache: { type: 'boolean', description: 'Enable $0 edge cache.' },
      },
      anyOf: [{ required: ['input'] }, { required: ['inputs'] }],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        data: { description: 'OpenAI-compatible embedding vectors and usage returned by /v1/embeddings.' },
        model_served: { type: ['string', 'null'] },
        provider: { type: ['string', 'null'] },
        receipt_id: { type: ['string', 'null'] },
        zdr_enforced: { type: 'boolean' },
        redacted_count: { type: 'integer' },
        cache_status: { type: ['string', 'null'] },
        ...MCP_TOOL_ERROR_OUTPUT_PROPERTIES,
      },
      anyOf: [
        {
          required: [
            'data',
            'model_served',
            'provider',
            'receipt_id',
            'zdr_enforced',
            'redacted_count',
            'cache_status',
          ],
        },
        { required: ['error'] },
      ],
    },
  },
  {
    name: 'wireseal_generate_image',
    description:
      'Use when generating an image from a text prompt via /v1/images/generations across zero-card free image models with optional size selection and ZDR routing. Returns structured fields including data (generated image payload or base64 output), model_served, provider, receipt_id, zdr_enforced, redacted_count, and cache_status.',
    annotations: {
      title: 'Generate Free AI Image',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Image generation prompt.' },
        model: { type: 'string', description: 'Image model ID or wireseal/image.' },
        size: { type: 'string', description: 'Optional size (e.g. 1024x1024).' },
        zdr_only: { type: 'boolean', description: 'Require ZDR providers.' },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        data: { description: 'Generated image objects or base64 payload returned by /v1/images/generations.' },
        model_served: { type: ['string', 'null'] },
        provider: { type: ['string', 'null'] },
        receipt_id: { type: ['string', 'null'] },
        zdr_enforced: { type: 'boolean' },
        redacted_count: { type: 'integer' },
        cache_status: { type: ['string', 'null'] },
        ...MCP_TOOL_ERROR_OUTPUT_PROPERTIES,
      },
      anyOf: [
        {
          required: [
            'data',
            'model_served',
            'provider',
            'receipt_id',
            'zdr_enforced',
            'redacted_count',
            'cache_status',
          ],
        },
        { required: ['error'] },
      ],
    },
  },
  {
    name: 'wireseal_transcribe_audio',
    description:
      'Use when transcribing speech or audio recordings (MP3, WAV, M4A, OGG, FLAC, WebM) into text via /v1/audio/transcriptions across zero-card Whisper and Gemini STT models with optional language hint, ZDR routing, and PII redaction. Returns structured fields including data (transcript text), model_served, provider, receipt_id, zdr_enforced, redacted_count, and cache_status.',
    annotations: {
      title: 'Transcribe Speech & Audio',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        audio_url: {
          type: 'string',
          minLength: 1,
          maxLength: 4096,
          description: 'Public HTTPS URL of the audio file to transcribe (max 15 MiB). Provide either audio_url or audio_base64.',
        },
        audio_base64: {
          type: 'string',
          minLength: 1,
          maxLength: 20_000_000,
          description: 'Base64-encoded audio binary or data:audio/...;base64,... URI. Provide either audio_url or audio_base64.',
        },
        mime_type: {
          type: 'string',
          minLength: 1,
          maxLength: 128,
          description: 'Optional MIME type for audio_base64 input (e.g. audio/mpeg, audio/wav, audio/ogg).',
        },
        filename: {
          type: 'string',
          minLength: 1,
          maxLength: 128,
          description: 'Optional filename hint for the uploaded audio (e.g. recording.mp3).',
        },
        model: {
          type: 'string',
          minLength: 1,
          maxLength: 512,
          description: 'Speech-to-text model ID or wireseal/stt (default: wireseal/stt).',
        },
        language: {
          type: 'string',
          minLength: 2,
          maxLength: 16,
          description: 'Optional ISO-639-1 language code hint (e.g. en, fa, es).',
        },
        prompt: {
          type: 'string',
          maxLength: 2000,
          description: 'Optional domain vocabulary or transcription style guidance prompt.',
        },
        zdr_only: {
          type: 'boolean',
          description: 'Require Zero-Data-Retention STT providers.',
        },
        redact: {
          type: 'boolean',
          description: 'Scrub secrets/PII from prompt and transcript.',
        },
      },
      anyOf: [{ required: ['audio_url'] }, { required: ['audio_base64'] }],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        data: { description: 'Transcription payload returned by /v1/audio/transcriptions.' },
        model_served: { type: ['string', 'null'] },
        provider: { type: ['string', 'null'] },
        receipt_id: { type: ['string', 'null'] },
        zdr_enforced: { type: 'boolean' },
        redacted_count: { type: 'integer' },
        cache_status: { type: ['string', 'null'] },
        ...MCP_TOOL_ERROR_OUTPUT_PROPERTIES,
      },
      anyOf: [
        {
          required: [
            'data',
            'model_served',
            'provider',
            'receipt_id',
            'zdr_enforced',
            'redacted_count',
            'cache_status',
          ],
        },
        { required: ['error'] },
      ],
    },
  },
  {
    name: 'wireseal_get_live_observatory',
    description:
      'Use without authentication to inspect live 24-hour provider telemetry, p50 TTFT, throughput, success and 429 rates, and silent-swap integrity alerts across Wireseal zero-card AI providers with an interactive SEP-1865 Live Observatory UI.',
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
  {
    name: 'wireseal_web_search',
    description:
      'Use when running live web or scholarly search through your connected free BYOK Tavily (1,000 credits/mo) or OpenAlex ($1/day) API key. Strictly non-ZDR: fails closed with HTTP 422 when zdr_only is true or the key enforces :zdr.',
    annotations: {
      title: 'BYOK Web & Scholarly Search',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query (1-400 characters).' },
        provider: {
          type: 'string',
          enum: ['auto', 'tavily', 'openalex'],
          description: 'Search provider ("auto" prefers Tavily then OpenAlex based on your connected BYOK keys).',
        },
        max_results: {
          type: 'integer',
          minimum: 1,
          maximum: 10,
          description: 'Maximum results to return (default 5).',
        },
        search_depth: {
          type: 'string',
          enum: ['basic', 'advanced'],
          description: 'Tavily search depth (defaults to "basic" = 1 credit/query).',
        },
        zdr_only: {
          type: 'boolean',
          description: 'If true, fails closed with HTTP 422 because external search providers are non-ZDR.',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        provider: { type: 'string', enum: ['tavily', 'openalex'] },
        query: { type: 'string' },
        results: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              url: { type: 'string' },
              snippet: { type: 'string' },
              source: { type: 'string' },
            },
            required: ['title', 'url', 'snippet', 'source'],
          },
        },
        rate_limit_remaining_usd: { type: ['string', 'null'] },
        zdr_enforced: { type: 'boolean' },
        ...MCP_TOOL_ERROR_OUTPUT_PROPERTIES,
      },
      anyOf: [
        { required: ['provider', 'query', 'results', 'zdr_enforced'] },
        { required: ['error'] },
      ],
    },
  },
  WIRESEAL_CAN_RUN_TOOL_DEFINITION,
] as const;

export function buildGatewayMcpServerCard(options?: McpServerCardOriginOptions) {
  const origin = options?.origin ?? DEFAULT_GATEWAY_ORIGIN;
  const webOrigin = options?.webOrigin ?? DEFAULT_WEB_ORIGIN;
  return {
    _meta: MCP_DISCOVERY_META,
    $schema: MCP_SERVER_CARD_SCHEMA_URL,
    name: MCP_SERVER_CARD_NAME,
    title: MCP_SERVER_TITLE,
    description: GATEWAY_MCP_DESCRIPTION,
    version: MCP_SERVER_VERSION,
    protocolVersion: MCP_PROTOCOL_VERSION,
    websiteUrl: webOrigin,
    documentationUrl: `${webOrigin}/guides`,
    icons: buildMcpServerIcons(webOrigin),
    serverInfo: {
      name: MCP_SERVER_CARD_NAME,
      title: MCP_SERVER_TITLE,
      version: MCP_SERVER_VERSION,
    },
    instructions: MCP_SERVER_INSTRUCTIONS,
    transport: {
      type: 'streamable-http',
      endpoint: `${origin}/mcp`,
    },
    remotes: [
      {
        type: 'streamable-http',
        supportedProtocolVersions: [...MCP_SUPPORTED_PROTOCOLS],
        url: `${origin}/mcp`,
      },
    ],
    capabilities: {
      tools: { listChanged: false },
      resources: { subscribe: false, listChanged: false },
      extensions: MCP_APP_EXTENSION_CAPABILITY,
    },
    resources: MCP_RESOURCE_DEFINITIONS.map((r) => ({ ...r })),
    authentication: {
      schemes: ['bearer', 'oauth2'],
      optionalForDiscovery: true,
      protectedResourceMetadata: `${origin}/.well-known/oauth-protected-resource`,
      authorizationServerMetadata: `${webOrigin}/.well-known/oauth-authorization-server`,
    },
    tools: MCP_TOOL_DEFINITIONS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      outputSchema: t.outputSchema,
      annotations: t.annotations,
      ...('_meta' in t ? { _meta: t._meta } : {}),
    })),
  };
}

function handleMcpServerCard(c: Context<AppEnv>): Response {
  const origin = getRequestOrigin(c);
  const webOrigin = resolveWebOriginForOAuth(origin, c.env);
  return new Response(JSON.stringify(buildGatewayMcpServerCard({ origin, webOrigin })), {
    status: 200,
    headers: {
      'Content-Type': 'application/mcp-server-card+json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}

function handleWellKnownMcpJson(c: Context<AppEnv>): Response {
  const origin = getRequestOrigin(c);
  const webOrigin = resolveWebOriginForOAuth(origin, c.env);
  const gatewayCard = buildGatewayMcpServerCard({ origin, webOrigin });
  const docsCard = buildDocsMcpServerCard({ origin, webOrigin });
  return new Response(
    JSON.stringify({
      ...gatewayCard,
      servers: [
        {
          name: gatewayCard.name,
          title: gatewayCard.title,
          description: gatewayCard.description,
          version: gatewayCard.version,
          url: gatewayCard.transport.endpoint,
          serverCardUrl: `${origin}/mcp/server-card`,
          websiteUrl: gatewayCard.websiteUrl,
          documentationUrl: gatewayCard.documentationUrl,
          icons: gatewayCard.icons,
          transport: gatewayCard.transport,
          remotes: gatewayCard.remotes,
          authentication: gatewayCard.authentication,
        },
        {
          name: docsCard.name,
          title: docsCard.title,
          description: docsCard.description,
          version: docsCard.version,
          url: docsCard.transport.endpoint,
          serverCardUrl: `${origin}/docs/mcp/server-card`,
          websiteUrl: docsCard.websiteUrl,
          documentationUrl: docsCard.documentationUrl,
          icons: docsCard.icons,
          transport: docsCard.transport,
          remotes: docsCard.remotes,
          authentication: docsCard.authentication,
        },
      ],
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
    },
  );
}

type JsonRpcId = string | number | null | undefined;

function buildMcpWwwAuthenticateHeader(c: Context<AppEnv>): string {
  const origin = getRequestOrigin(c);
  return `Bearer realm="wireseal-mcp", resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="${MCP_OAUTH_SCOPES.join(' ')}"`;
}

function handleOAuthProtectedResourceMetadata(c: Context<AppEnv>): Response {
  const origin = getRequestOrigin(c);
  const webOrigin = resolveWebOriginForOAuth(origin, c.env);
  return new Response(
    JSON.stringify({
      resource: `${origin}/mcp`,
      authorization_servers: [webOrigin],
      scopes_supported: MCP_OAUTH_SCOPES,
      bearer_methods_supported: ['header'],
      resource_name: 'Wireseal Verified Free AI MCP Server',
      resource_documentation: 'https://wireseal.dev/connect',
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
    },
  );
}

function jsonRpcResult(
  id: JsonRpcId,
  result: unknown,
  status: 200 = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      id: id ?? null,
      result,
    }),
    {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...extraHeaders,
      },
    },
  );
}

function jsonRpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  status: 200 | 400 | 401 | 403 | 404 | 413 | 422 | 429 | 500 | 502 | 503 = 200,
  data?: unknown,
  extraHeaders?: Record<string, string>,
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
        ...extraHeaders,
      },
    },
  );
}

function mcpUnauthorizedError(
  c: Context<AppEnv>,
  id: JsonRpcId,
  message: string,
  code: string,
  status: 401 | 403 = 401,
): Response {
  return jsonRpcError(
    id,
    -32001,
    message,
    status,
    { code },
    status === 401 ? { 'WWW-Authenticate': buildMcpWwwAuthenticateHeader(c) } : undefined,
  );
}

function mcpToolPayload(payload: unknown, isError = false) {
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

function mcpToolErrorResult(
  id: JsonRpcId,
  message: string,
  details?: Record<string, unknown>,
): Response {
  return jsonRpcResult(
    id,
    {
      isError: true,
      content: [
        {
          type: 'text' as const,
          text: message,
        },
      ],
      structuredContent: { error: message, ...details },
    },
    200,
  );
}

async function requireAuthenticatedApiKey(
  c: Context<AppEnv>,
  id: JsonRpcId,
  preAuthenticatedPrincipal?: AuthenticatedPrincipal | null,
): Promise<
  | { readonly ok: true; readonly principal: AuthenticatedPrincipal }
  | { readonly ok: false; readonly response: Response }
> {
  if (preAuthenticatedPrincipal) {
    if (preAuthenticatedPrincipal.isPlayground) {
      return {
        ok: false,
        response: mcpUnauthorizedError(
          c,
          id,
          'This MCP tool requires a personal Wireseal API key (Authorization: Bearer wsl_live_...). Playground tokens are not permitted.',
          'api_key_required',
          401,
        ),
      };
    }
    return { ok: true, principal: preAuthenticatedPrincipal };
  }

  if (!hasAuthHeader(c.req.raw.headers)) {
    return {
      ok: false,
      response: mcpUnauthorizedError(
        c,
        id,
        'Authentication required. Supply Authorization: Bearer wsl_live_... to invoke this MCP tool.',
        'missing_api_key',
        401,
      ),
    };
  }
  const auth = await authenticateRequest(c);
  if (!auth.ok) {
    return {
      ok: false,
      response: mcpUnauthorizedError(
        c,
        id,
        auth.message,
        auth.code,
        auth.status === 403 ? 403 : 401,
      ),
    };
  }
  if (auth.principal.isPlayground) {
    return {
      ok: false,
      response: mcpUnauthorizedError(
        c,
        id,
        'This MCP tool requires a personal Wireseal API key (Authorization: Bearer wsl_live_...). Playground tokens are not permitted.',
        'api_key_required',
        401,
      ),
    };
  }
  return { ok: true, principal: auth.principal };
}

async function handleListLiveModelsTool(
  c: Context<AppEnv>,
  id: JsonRpcId,
  rawArgs: Record<string, unknown>,
  preAuthenticatedPrincipal?: AuthenticatedPrincipal | null,
): Promise<Response> {
  const parsed = ListLiveModelsArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return jsonRpcError(
      id,
      -32602,
      `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      200,
    );
  }
  const args = parsed.data;
  const runtime = c.get('runtime');
  const nowMs = runtime.now();

  let principal: AuthenticatedPrincipal | null = preAuthenticatedPrincipal ?? null;
  if (!principal && hasAuthHeader(c.req.raw.headers)) {
    const auth = await authenticateRequest(c);
    if (!auth.ok) {
      return mcpUnauthorizedError(
        c,
        id,
        auth.message,
        auth.code,
        auth.status === 403 ? 403 : 401,
      );
    }
    principal = auth.principal;
  } else if (!principal && args.connected_only === true) {
    return mcpUnauthorizedError(
      c,
      id,
      'connected_only=true requires Authorization: Bearer wsl_live_...',
      'missing_api_key',
      401,
    );
  }

  const effectiveZdrOnly = args.zdr_only || principal?.zdrOnly === true;
  const filterToConnected =
    args.connected_only === true
      ? true
      : args.connected_only === false
        ? false
        : args.include_unconnected === true
          ? false
          : Boolean(principal && !principal.isPlayground);

  const [catalog, userCredsMap, userCombos] =
    await Promise.all([
      loadMcpLiveCatalog(c, nowMs, principal?.userId),
      principal
        ? resolveAllUserProviderCredentials({
            principal,
            env: c.env,
            nowMs,
            fetchImpl: runtime.fetchImpl,
            onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
            runtimeResolver: runtime.resolveProviderCredential,
            runtimeListResolver: runtime.resolveUserCredentials,
          })
        : Promise.resolve(new Map<UpstreamProviderId, unknown[]>()),
      principal && !principal.isPlayground
        ? loadUserRoutingPresets({
            userId: principal.userId,
            env: c.env,
            nowMs,
            onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
            runtimeResolver: runtime.resolveUserCombos,
          })
        : Promise.resolve([]),
    ]);

  const connectedProviders = new Set<UpstreamProviderId>();
  for (const [provider, creds] of userCredsMap.entries()) {
    if (creds.length > 0) {
      connectedProviders.add(provider);
    }
  }

  const { statusMap, catalogSync, isRouteHealthyAndLive, isModelHealthyAndLive } = catalog;
  const isModelUsableForCaller = (
    model: WiresealModel,
    zdrOnlyFlag: boolean,
    restrictProvider?: UpstreamProviderId,
  ): boolean => {
    if (!principal) return false;
    if (!isWiresealModelAllowedByPrincipal(principal, model)) return false;
    if (!isModelHealthyAndLive(model, zdrOnlyFlag, restrictProvider)) return false;
    return model.routes.some((r) => {
      if (restrictProvider && r.provider !== restrictProvider) return false;
      if (zdrOnlyFlag && r.privacyPolicy !== 'zdr') return false;
      if (!connectedProviders.has(r.provider)) return false;
      return isRouteHealthyAndLive(r, model.id);
    });
  };

  const liveModelsBeforeConnectedFilter = ALL_MODELS.filter((model) => {
    if (args.category && model.category !== (args.category as ModelCategory)) return false;
    if (effectiveZdrOnly && !model.routes.some((r) => r.privacyPolicy === 'zdr')) return false;
    return isModelHealthyAndLive(model, effectiveZdrOnly);
  });

  const totalLiveModels = liveModelsBeforeConnectedFilter.length;

  const models = liveModelsBeforeConnectedFilter
    .filter((model) => {
      if (filterToConnected && !isModelUsableForCaller(model, effectiveZdrOnly)) {
        return false;
      }
      return true;
    })
    .map((model) => {
      const entry = statusMap.get(model.id);
      const liveAvailable = true;
      const p50TtftMs =
        entry?.v3Record?.passive.p50TtftMs ?? entry?.legacySnapshot?.medianTtftMs ?? null;
      const p50TokPerSec =
        entry?.v3Record?.passive.p50TokPerSec ?? entry?.legacySnapshot?.medianTokensPerSec ?? null;
      const quantization =
        entry?.v3Record?.quantization ?? catalogSync.quantization[model.id] ?? null;

      return {
        id: model.id,
        name: model.name,
        category: model.category,
        liveAvailable,
        live_available: liveAvailable,
        routes: model.routes.map((route) => ({
          provider: route.provider,
          live_available: isRouteHealthyAndLive(route, model.id),
        })),
        zdr: model.routes.some(
          (r) => r.privacyPolicy === 'zdr' && isRouteHealthyAndLive(r, model.id),
        ),
        contextLength: model.contextLength,
        supportsTools: model.supportsTools,
        supportsVision: model.supportsVision,
        p50TtftMs,
        p50TokPerSec,
        typicalTokPerSec: model.typicalTokPerSec,
        quantization,
        providers: model.routes.map((r) => r.provider),
        ...(principal
          ? {
              accessible: isModelUsableForCaller(model, effectiveZdrOnly),
            }
          : {}),
      };
    });

  const aliases = SEMANTIC_ALIASES.filter((alias) => {
    if (args.category && alias.category && alias.category !== args.category) return false;
    const target = getModelById(alias.targetModelId);
    if (!target) return false;
    return semanticAliasPool(alias.id).models.some((model) =>
      filterToConnected
        ? isModelUsableForCaller(model, effectiveZdrOnly)
        : isModelHealthyAndLive(model, effectiveZdrOnly),
    );
  }).map((alias) => ({
    id: alias.id,
    targetModelId: alias.targetModelId,
    category: alias.category ?? 'reasoning',
    description: alias.description,
  }));

  const combos = userCombos
    .filter((preset) => {
      const effectiveComboZdr = effectiveZdrOnly || preset.zdrOnly;
      const resolvedSteps = preset.steps
        .map((step) => ({ step, model: getModelById(step.modelId) }))
        .filter((item): item is { step: (typeof preset.steps)[number]; model: WiresealModel } =>
          Boolean(item.model),
        );
      if (resolvedSteps.length === 0) return false;
      if (
        effectiveZdrOnly &&
        !resolvedSteps.some(({ step, model }) =>
          model.routes.some(
            (r) => r.privacyPolicy === 'zdr' && (!step.provider || r.provider === step.provider),
          ),
        )
      ) {
        return false;
      }
      if (filterToConnected) {
        return resolvedSteps.some(({ step, model }) =>
          isModelUsableForCaller(model, effectiveComboZdr, step.provider),
        );
      }
      return resolvedSteps.some(({ step, model }) =>
        isModelHealthyAndLive(model, effectiveComboZdr, step.provider),
      );
    })
    .map((preset) => ({
      id: `${COMBO_MODEL_PREFIX}${preset.slug}`,
      slug: preset.slug,
      name: preset.name,
      zdrOnly: preset.zdrOnly,
      steps: preset.steps,
    }));

  return jsonRpcResult(
    id,
    mcpToolPayload({
      generatedAt: new Date(nowMs).toISOString(),
      catalogFilter: filterToConnected ? 'usable_only' : 'all',
      totalLiveModels,
      ...(principal ? { connectedProviders: Array.from(connectedProviders) } : {}),
      filters: {
        category: args.category ?? null,
        zdr_only: effectiveZdrOnly,
        connected_only: filterToConnected,
        include_unconnected: !filterToConnected,
      },
      modelCount: models.length,
      ...(models.length === 0
        ? {
            hint: filterToConnected
              ? 'No live models are currently accessible with your active providers. Connect a free provider at https://wireseal.dev/keys or pass include_unconnected: true to browse the full live catalog.'
              : 'No live models matched the requested filters. Try relaxing category/zdr_only filters or connect a free provider at https://wireseal.dev/keys.',
          }
        : {}),
      models,
      aliases,
      ...(combos.length > 0 ? { combos } : {}),
    }),
  );
}

async function handleVerifyReceiptTool(
  c: Context<AppEnv>,
  id: JsonRpcId,
  rawArgs: Record<string, unknown>,
): Promise<Response> {
  const parsed = VerifyReceiptArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return jsonRpcError(id, -32602, 'Invalid arguments: receipt_id is required.', 200);
  }
  const verified = await executeVerifyReceiptLookup(c, parsed.data.receipt_id);
  return jsonRpcResult(id, mcpToolPayload(verified.payload, !verified.ok));
}

async function handleGetLiveObservatoryTool(
  c: Context<AppEnv>,
  id: JsonRpcId,
  rawArgs: Record<string, unknown>,
): Promise<Response> {
  const parsed = LiveObservatoryArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return jsonRpcError(
      id,
      -32602,
      `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      200,
    );
  }
  const snapshot = await executeGetLiveObservatory(c, parsed.data);
  return jsonRpcResult(id, mcpToolPayload(snapshot));
}

async function handleCanRunTool(
  c: Context<AppEnv>,
  id: JsonRpcId,
  rawArgs: Record<string, unknown>,
  preAuthenticatedPrincipal?: AuthenticatedPrincipal | null,
): Promise<Response> {
  const parsed = CanRunArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return jsonRpcError(
      id,
      -32602,
      `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      200,
    );
  }
  const decision = await executeWiresealCanRun(c, parsed.data, preAuthenticatedPrincipal);
  return jsonRpcResult(id, mcpToolPayload(decision));
}

async function handleCheckPoolHealthTool(
  c: Context<AppEnv>,
  id: JsonRpcId,
  preAuthenticatedPrincipal?: AuthenticatedPrincipal | null,
): Promise<Response> {
  const authCheck = await requireAuthenticatedApiKey(c, id, preAuthenticatedPrincipal);
  if (!authCheck.ok) {
    return authCheck.response;
  }
  const principal = authCheck.principal;
  const runtime = c.get('runtime');
  const nowMs = runtime.now();

  const [userCredsMap, telemetry, userCombos] = await Promise.all([
    resolveAllUserProviderCredentials({
      principal,
      env: c.env,
      nowMs,
      fetchImpl: runtime.fetchImpl,
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
      runtimeResolver: runtime.resolveProviderCredential,
      runtimeListResolver: runtime.resolveUserCredentials,
    }),
    getUserDailyTelemetry(c.env, {
      userId: principal.userId,
      nowMs,
    }),
    loadUserRoutingPresets({
      userId: principal.userId,
      env: c.env,
      nowMs,
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
      runtimeResolver: runtime.resolveUserCombos,
    }),
  ]);

  const connectedProviders: Array<{
    readonly provider: UpstreamProviderId;
    readonly name: string;
    readonly keyCount: number;
    readonly keyLabels: readonly string[];
    readonly zdr: boolean;
  }> = [];

  const tokenExpiryAlerts: Array<{
    readonly provider: UpstreamProviderId;
    readonly keyLabel: string;
    readonly expiresAt: string;
    readonly daysRemaining: number;
    readonly severity: 'expired' | 'expiring_soon';
  }> = [];

  for (const [provider, creds] of userCredsMap.entries()) {
    if (creds.length === 0) continue;
    connectedProviders.push({
      provider,
      name: PROVIDER_METADATA[provider].name,
      keyCount: creds.length,
      keyLabels: creds.map((item) => item.keyLabel),
      zdr: PROVIDER_METADATA[provider].privacyPolicy === 'zdr',
    });

    for (const cred of creds) {
      if (!cred.expiresAt) continue;
      const expMs = Date.parse(cred.expiresAt);
      if (!Number.isFinite(expMs)) continue;
      const remainingMs = expMs - nowMs;
      if (remainingMs <= TOKEN_EXPIRY_WARN_MS) {
        tokenExpiryAlerts.push({
          provider,
          keyLabel: cred.keyLabel,
          expiresAt: cred.expiresAt,
          daysRemaining: Math.max(0, Math.ceil(remainingMs / (24 * 60 * 60 * 1000))),
          severity: remainingMs <= 0 ? 'expired' : 'expiring_soon',
        });
      }
    }
  }

  return jsonRpcResult(
    id,
    mcpToolPayload({
      user_id: principal.userId,
      day: telemetry.day,
      connected_providers: connectedProviders,
      active_cooldowns: telemetry.activeCooldowns,
      requests_today: telemetry.requestsToday,
      prompt_tokens_today: telemetry.promptTokensToday,
      completion_tokens_today: telemetry.completionTokensToday,
      total_tokens_today: telemetry.promptTokensToday + telemetry.completionTokensToday,
      estimated_usd_saved_today: telemetry.estimatedUsdSavedToday,
      failovers_dodged_today: telemetry.failoversDodgedToday,
      by_provider_today: telemetry.byProvider,
      custom_combos_count: userCombos.length,
      custom_combos: userCombos.map((preset) => ({
        id: `${COMBO_MODEL_PREFIX}${preset.slug}`,
        slug: preset.slug,
        name: preset.name,
        zdr_only: preset.zdrOnly,
        steps_count: preset.steps.length,
      })),
      token_expiry_alerts: tokenExpiryAlerts,
    }),
  );
}

const DelegateCompletionSchema = z.object({
  choices: z.array(z.object({
    message: z.object({ role: z.literal('assistant'), content: z.string().nullable() }),
  })).min(1),
});

function delegateAssistantText(completion: unknown): string | undefined {
  const parsed = DelegateCompletionSchema.safeParse(completion);
  return parsed.success ? parsed.data.choices[0]!.message.content ?? '' : undefined;
}

async function handleDelegateSubtaskTool(
  c: Context<AppEnv>,
  id: JsonRpcId,
  rawArgs: Record<string, unknown>,
  preAuthenticatedPrincipal?: AuthenticatedPrincipal | null,
): Promise<Response> {
  const authCheck = await requireAuthenticatedApiKey(c, id, preAuthenticatedPrincipal);
  if (!authCheck.ok) {
    return authCheck.response;
  }

  if (!hasInferenceScope(authCheck.principal)) {
    return mcpToolErrorResult(
      id,
      'This OAuth token is restricted to read-only scope (mcp:read) and cannot execute inference. Re-authorize with mcp:inference scope.',
      { code: 'insufficient_scope', status: 403 },
    );
  }

  const parsed = DelegateSubtaskArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return jsonRpcError(
      id,
      -32602,
      `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      200,
    );
  }

  const args = parsed.data;
  const runtime = c.get('runtime');
  const startedAtMs = runtime.now();
  const parsedInline = isInlineModelChain(args.model) ? parseInlineModelChain(args.model) : null;
  const parsedSlug = parseModelSlugModifiers(args.model);
  const effectiveModifiers = {
    zdr: parsedSlug.modifiers.zdr || Boolean(parsedInline?.modifiers.zdr) || args.zdr_only,
    redact: parsedSlug.modifiers.redact || Boolean(parsedInline?.modifiers.redact) || args.redact,
    compact: parsedSlug.modifiers.compact || Boolean(parsedInline?.modifiers.compact) || args.compact,
    online: parsedSlug.modifiers.online || Boolean(parsedInline?.modifiers.online) || args.online,
    cache: parsedSlug.modifiers.cache || Boolean(parsedInline?.modifiers.cache) || args.cache,
  };
  const [preflight, featureFlags] = await Promise.all([
    resolvePresetPreflight({
      baseModelId: parsedSlug.baseModelId,
      comboSlug: parsedInline ? null : parsedSlug.comboSlug,
      isPlayground: authCheck.principal.isPlayground,
      zdrRequired: authCheck.principal.zdrOnly || effectiveModifiers.zdr,
      userId: authCheck.principal.userId,
      env: c.env,
      nowMs: runtime.now(),
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
      runtimeResolver: runtime.resolveUserCombos,
    }),
    getRequestFlags(c, authCheck.principal.userId),
  ]);
  if (preflight.error !== undefined) {
    return mcpToolErrorResult(id, preflight.error, { code: 'combo_not_found', status: 404 });
  }
  const { effectiveZdrOnly, resolveUserCombos, revision } = preflight;
  const onlineActive = isOnlineEnabled({
    headers: c.req.raw.headers,
    modifiers: effectiveModifiers,
  });
  const keyLocksZdr = authCheck.principal.zdrOnly === true;
  if (
    onlineActive &&
    effectiveZdrOnly &&
    (keyLocksZdr || !isOnlineAllowedWithZdr(c.req.raw.headers))
  ) {
    return mcpToolErrorResult(
      id,
      keyLocksZdr
        ? 'Live web search (:online) is prohibited for ZDR-locked API keys and cannot be overridden with X-Wireseal-Allow-Online-With-Zdr.'
        : 'Live web search (:online) conflicts with Zero-Data-Retention (:zdr). Disable zdr_only or online to proceed.',
      { code: 'zdr_online_conflict', status: 422 },
    );
  }
  const providerPrefs = parseProviderRoutingPreferences(args.provider, c.req.raw.headers);

  const messages: NormalizedMessage[] = [];
  if (args.system_prompt?.trim()) {
    messages.push({ role: 'system', content: args.system_prompt.trim() });
  }
  messages.push({ role: 'user', content: args.prompt });

  let normalizedRequest: NormalizedChatRequest = {
    model: args.model,
    messages,
    stream: false,
    ...(args.max_tokens !== undefined ? { max_tokens: args.max_tokens } : {}),
  };

  let redactSession: RedactionSession | null = null;
  if (
    isRedactEnabled({
      headers: c.req.raw.headers,
      modifiers: effectiveModifiers,
      principal: authCheck.principal,
    })
  ) {
    const redactMode = parseRedactMode(c.req.raw.headers);
    const redacted = redactNormalizedChatRequest(normalizedRequest, redactMode);
    normalizedRequest = redacted.request;
    redactSession = redacted.session;
  }

  if (
    isCompactEnabled({
      headers: c.req.raw.headers,
      modifiers: effectiveModifiers,
      principal: authCheck.principal,
    })
  ) {
    normalizedRequest = compactNormalizedChatRequest(normalizedRequest).request;
  }

  const effectivePrincipal: AuthenticatedPrincipal = {
    ...authCheck.principal,
    zdrOnly: effectiveZdrOnly,
  };

  const cacheDecision = resolveEdgeCacheDecision({
    headers: c.req.raw.headers,
    modifiers: effectiveModifiers,
    principal: effectivePrincipal,
    zdrOnly: effectiveZdrOnly,
    stream: false,
    redactActive: redactSession?.active === true,
    redactedCount: redactSession?.redactedCount ?? 0,
    onlineActive,
  });
  const neverStop =
    args.never_stop || isNeverStopHeaderEnabled(c.req.header(WIRESEAL_HEADERS.NEVER_STOP));
  const disableFallbacksByPref = providerPrefs?.allow_fallbacks === false;
  const allowFallback = c.req.header(WIRESEAL_HEADERS.ALLOW_FALLBACK)?.trim().toLowerCase() === 'true';
  const effectiveAllowFallback =
    !disableFallbacksByPref &&
    (allowFallback || parsedSlug.modifiers.fallback || Boolean(parsedInline?.modifiers.fallback));
  const effectiveNeverStop =
    !disableFallbacksByPref &&
    (neverStop ||
      parsedSlug.modifiers.neverStop ||
      Boolean(parsedInline?.modifiers.neverStop) ||
      parsedSlug.baseModelId === 'wireseal/never-stop');
  const effectiveFast = parsedSlug.modifiers.fast || Boolean(parsedInline?.modifiers.fast);
  const isAliasOrVirtual =
    Boolean(parsedInline) ||
    Boolean(parsedSlug.comboSlug) ||
    Boolean(getAliasById(parsedSlug.baseModelId));
  const isPinnedRequest = !isAliasOrVirtual && !effectiveAllowFallback && !effectiveNeverStop;
  const canonicalPinnedModelId = isPinnedRequest
    ? (resolveModelOrAlias(parsedSlug.baseModelId)?.model.id ?? parsedSlug.baseModelId)
    : null;

  let edgeCacheUrl: string | null = null;
  if (cacheDecision.active) {
    edgeCacheUrl = await computeEdgeCacheUrl({
      userId: effectivePrincipal.userId,
      endpoint: '/mcp/wireseal_delegate_subtask',
      canonicalModel: parsedSlug.baseModelId,
      providerPrefs,
      scopeKey: buildPrincipalCacheScopeKey(effectivePrincipal),
      routingPosture: {
        allowFallback: effectiveAllowFallback,
        neverStop: effectiveNeverStop,
        fast: effectiveFast,
        ...(parsedInline ? { inlineChain: parsedInline.modelIds } : {}),
        ...(parsedSlug.comboSlug ? { comboSlug: parsedSlug.comboSlug } : {}),
      },
      ...(effectivePrincipal.statelessProviderKey
        ? { statelessProviderKey: effectivePrincipal.statelessProviderKey }
        : {}),
      normalizedBody: { ...normalizedRequest, ...(revision ? { combo: revision } : {}) },
    });
    const parsedHit = parseCachedLlmReply(
      await readEdgeResponseCache(edgeCacheUrl, runtime.now(), featureFlags.killedProviders, c.req.raw.signal),
      { protocol: 'delegate', pinnedModel: canonicalPinnedModelId, providerPrefs },
    );
    const cachedText = parsedHit ? delegateAssistantText(parsedHit.body) : undefined;
    if (parsedHit && cachedText !== undefined) {
      const cachedHit = parsedHit.entry;
      if (!isWiresealModelAllowedByPrincipal(effectivePrincipal, parsedHit.model)) {
        return mcpToolErrorResult(
          id,
          `API key scope does not permit model "${cachedHit.modelServed}".`,
          { code: 'model_not_allowed_for_key', status: 403 },
        );
      }

      const nowHitMs = runtime.now();
      const cacheQuota = await acquireQuotaLease(c.env, {
        userId: effectivePrincipal.userId,
        ...(effectivePrincipal.apiKeyId ? { apiKeyId: effectivePrincipal.apiKeyId } : {}),
        modelId: cachedHit.modelServed,
        estimatedTokens: 0,
        ttlMs: DEFAULT_LEASE_TTL_MS,
        quotaSource: cachedHit.quotaSource,
        nowMs: nowHitMs,
        limits: {
          ...(effectivePrincipal.rateLimitRpm !== undefined
            ? { rpm: effectivePrincipal.rateLimitRpm }
            : {}),
          ...(effectivePrincipal.rateLimitRpd !== undefined
            ? { rpd: effectivePrincipal.rateLimitRpd }
            : {}),
          ...(effectivePrincipal.rateLimitTpd !== undefined
            ? { tpd: effectivePrincipal.rateLimitTpd }
            : {}),
        },
      });
      if (!cacheQuota.allowed) {
        return mcpToolErrorResult(
          id,
          `Quota exceeded (${cacheQuota.reason}). Retry after ${cacheQuota.retryAfterSeconds}s.`,
          { code: cacheQuota.reason, status: 429, retry_after: cacheQuota.retryAfterSeconds },
        );
      }

      const cacheReceiptId = generateReceiptId();
      const [reqHash, resHash] = await Promise.all([
        sha256Hex(
          JSON.stringify({
            model: args.model,
            messages,
            ...(args.max_tokens !== undefined ? { max_tokens: args.max_tokens } : {}),
          }),
        ),
        sha256Hex(cachedHit.bodyText),
      ]);
      const cacheLatencyMs = Math.max(1, nowHitMs - startedAtMs);
      let persistedReceiptId: string | null = null;
      try {
        const cacheReceipt = await createSignedWiresealReceipt({
          env: c.env,
          receiptId: cacheReceiptId,
          modelRequested: args.model,
          modelServed: cachedHit.modelServed,
          upstreamProvider: cachedHit.upstreamProvider,
          upstreamRequestId: 'edge-cache-hit',
          proofTier: cachedHit.proofTier,
          quotaSource: cachedHit.quotaSource,
          stream: false,
          requestSha256: reqHash,
          responseSha256: resHash,
          promptTokens: cachedHit.promptTokens,
          completionTokens: cachedHit.completionTokens,
          ttftMs: cacheLatencyMs,
          latencyMs: cacheLatencyMs,
          issuedAtIso: new Date(nowHitMs).toISOString(),
          upstreamOrigin: 'https://cache.wireseal.dev',
          upstreamModelRequested: cachedHit.modelServed,
          upstreamModelReturned: cachedHit.modelServed,
          silentSwapDetected: false,
          toolCallSafety: 'no-tools',
          zdrEnforced: false,
          privacyPolicy:
            PROVIDER_METADATA[cachedHit.upstreamProvider as UpstreamProviderId]?.privacyPolicy ??
            'upstream-logs-no-train',
          failoverCount: 0,
        });
        await persistReceiptIfRequested({
          shouldPersist: true,
          receiptStore: resolveReceiptStore(c.env, runtime.receiptStore),
          receipt: cacheReceipt,
        });
        persistedReceiptId = cacheReceiptId;
      } catch {
        // If signing key is absent in minimal test envs, keep receipt_id null
      }

      safeWaitUntil(
        c,
        Promise.allSettled([
          releaseQuotaAndRecordCall(c.env, {
            userId: effectivePrincipal.userId,
            leaseId: cacheQuota.leaseId,
            actualTokens: 0,
            modelId: cachedHit.modelServed,
            modelRequested: args.model,
            provider: cachedHit.upstreamProvider,
            promptTokens: 0,
            completionTokens: 0,
            cachedTokens: cachedHit.promptTokens ?? 0,
            cacheHit: true,
            status: 200,
            latencyMs: cacheLatencyMs,
            failoversDodged: 0,
            apiKeyId: effectivePrincipal.apiKeyId,
            receiptId: persistedReceiptId,
            nowMs: nowHitMs,
          }),
          incrementApiKeyUsageAsync({
            env: c.env,
            apiKeyId: effectivePrincipal.apiKeyId,
            userId: effectivePrincipal.userId,
            nowMs: nowHitMs,
            onApiKeyUsed: runtime.onApiKeyUsed,
          }),
        ]),
      );

      return jsonRpcResult(
        id,
        mcpToolPayload({
          content: cachedText,
          model_served: cachedHit.modelServed,
          provider: cachedHit.upstreamProvider,
          receipt_id: persistedReceiptId,
          cache_status: 'HIT',
          zdr_enforced: false,
        }),
      );
    }
  }

  const canonicalReqPayload = JSON.stringify({
    model: args.model,
    messages,
    ...(args.max_tokens !== undefined ? { max_tokens: args.max_tokens } : {}),
  });
  const estimatedTokens = Math.max(
    64,
    Math.ceil(canonicalReqPayload.length / 4) + Math.min(args.max_tokens ?? 1024, 8192),
  );
  const preQuotaSource = effectivePrincipal.statelessProviderAuth ?? ('byok' as const);
  const requestSha256Promise = sha256Hex(canonicalReqPayload);

  let plan;
  try {
    plan = await planRouteExecution({
      featureFlags,
      requestedModel: args.model,
      allowFallback,
      neverStop,
      principal: effectivePrincipal,
      env: c.env,
      fetchImpl: runtime.fetchImpl,
      nowMs: runtime.now(),
      providerPrefs,
      complexityInput: {
        messages,
      },
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
      quotaInput: {
        userId: effectivePrincipal.userId,
        ...(effectivePrincipal.apiKeyId ? { apiKeyId: effectivePrincipal.apiKeyId } : {}),
        estimatedTokens,
        ttlMs: DEFAULT_LEASE_TTL_MS,
        quotaSource: preQuotaSource,
        nowMs: runtime.now(),
        limits: {
          ...(effectivePrincipal.rateLimitRpm !== undefined
            ? { rpm: effectivePrincipal.rateLimitRpm }
            : {}),
          ...(effectivePrincipal.rateLimitRpd !== undefined
            ? { rpd: effectivePrincipal.rateLimitRpd }
            : {}),
          ...(effectivePrincipal.rateLimitTpd !== undefined
            ? { tpd: effectivePrincipal.rateLimitTpd }
            : {}),
        },
      },
      resolveProviderCredential: runtime.resolveProviderCredential,
      resolveUserCredentials: runtime.resolveUserCredentials,
      resolveUserCombos,
    });
  } catch (err) {
    if (err instanceof RouteResolutionError) {
      return mcpToolErrorResult(id, err.message, {
        code: err.code,
        status: err.status,
        ...(err.retryAfterSeconds ? { retry_after: err.retryAfterSeconds } : {}),
      });
    }
    throw err;
  }

  const lease = plan.quotaLease!;
  const requestSha256 = await requestSha256Promise;
  const receiptId = generateReceiptId();
  const receiptStore = resolveReceiptStore(c.env, runtime.receiptStore);

  let webSearchOutcome: WebSearchGroundingOutcome | null = null;
  let routed;
  try {
    await getSigningKeyMaterial(c.env);
    if (onlineActive) {
      let byokSearchKeys: { tavily?: string; openalex?: string } | undefined;
      if (!plan.zdrOnly && !effectivePrincipal.isPlayground) {
        const creds = await resolveAllUserProviderCredentials({
          principal: effectivePrincipal,
          env: c.env,
          nowMs: runtime.now(),
          fetchImpl: runtime.fetchImpl,
          candidateProviders: new Set(['tavily', 'openalex']),
          runtimeResolver: runtime.resolveProviderCredential,
          runtimeListResolver: runtime.resolveUserCredentials,
        }).catch(() => new Map());
        const tavily = creds.get('tavily')?.[0]?.apiKey;
        const openalex = creds.get('openalex')?.[0]?.apiKey;
        if (tavily || openalex) {
          byokSearchKeys = {
            ...(tavily ? { tavily } : {}),
            ...(openalex ? { openalex } : {}),
          };
        }
      }
      const grounded = await applyLiveWebSearchGrounding({
        request: normalizedRequest,
        fetchImpl: runtime.fetchImpl,
        nowMs: runtime.now(),
        zdrOnly: plan.zdrOnly,
        byokSearchKeys,
      });
      normalizedRequest = grounded.request;
      webSearchOutcome = grounded.outcome;
    }
    routed = await executeRoutedInference({
      plan,
      request: normalizedRequest,
      env: c.env,
      fetchImpl: runtime.fetchImpl,
      nowMs: runtime.now(),
      now: runtime.now,
      userId: effectivePrincipal.userId,
      signal: c.req.raw.signal,
      sleepImpl: runtime.sleepImpl,
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
    });
  } catch (err) {
    safeWaitUntil(
      c,
      releaseQuotaLease(c.env, {
        userId: effectivePrincipal.userId,
        leaseId: lease.leaseId,
        actualTokens: 0,
      }),
    );

    if (err instanceof ClientAbortedError) {
      return mcpToolErrorResult(id, 'Delegation cancelled.', { code: 'client_aborted', status: 499 });
    }
    if (err instanceof SigningKeyUnavailableError) {
      return mcpToolErrorResult(id, err.message, { code: 'signing_key_unavailable' });
    }
    if (err instanceof SecurityPolicyError) {
      return mcpToolErrorResult(id, err.message, { code: err.code });
    }
    if (err instanceof UpstreamHttpError) {
      return mcpToolErrorResult(id, err.message, {
        code: err.code,
        provider: err.provider,
        upstream_status: err.status,
        ...(err.retryAfterSeconds ? { retry_after: err.retryAfterSeconds } : {}),
      });
    }
    if (err instanceof RouteResolutionError) {
      return mcpToolErrorResult(id, err.message, {
        code: err.code,
        status: err.status,
        ...(err.retryAfterSeconds ? { retry_after: err.retryAfterSeconds } : {}),
      });
    }
    throw err;
  }

  if (routed.upstream.stream) {
    await routed.upstream.body.cancel().catch(() => {});
    safeWaitUntil(
      c,
      releaseQuotaLease(c.env, {
        userId: effectivePrincipal.userId,
        leaseId: lease.leaseId,
        actualTokens: 0,
      }),
    );
    return mcpToolErrorResult(id, 'Unexpected streaming response for MCP subtask.', {
      code: 'unexpected_stream_response',
    });
  }

  const finalCompletion =
    redactSession && redactSession.mode === 'reversible' && redactSession.redactedCount > 0
      ? unmaskOpenAiCompletion(routed.upstream.completion, redactSession)
      : routed.upstream.completion;

  const assistantContent = delegateAssistantText(finalCompletion);
  const toolInspection = inspectOpenAiCompletionToolCalls(finalCompletion, new Set());
  const responseBodyText = JSON.stringify(finalCompletion);
  const responseSha256 = await sha256Hex(responseBodyText);
  const latencyMs = Math.max(0, runtime.now() - startedAtMs);
  const attemptTtftMs = Math.max(
    0,
    runtime.now() - (routed.attemptStartedAtMs ?? routed.upstream.attemptStartedAtMs ?? startedAtMs),
  );
  const promptTokens = routed.upstream.completion.usage?.prompt_tokens ?? null;
  const completionTokens = routed.upstream.completion.usage?.completion_tokens ?? null;
  const actualTokens = quotaTokenCount(
    promptTokens, completionTokens,
    routed.upstream.completion.usage?.total_tokens, canonicalReqPayload.length + responseBodyText.length,
  );

  if (assistantContent === undefined && toolInspection.status !== 'blocked-undeclared') {
    await releaseQuotaLease(c.env, {
      userId: effectivePrincipal.userId,
      leaseId: lease.leaseId,
      actualTokens,
    }).catch(() => {});
    return mcpToolErrorResult(id, 'Invalid upstream completion.', {
      code: 'invalid_upstream_response', status: 502,
    });
  }

  const mcpUpstreamRateLimit = toProviderRateLimitSnapshot(
    routed.candidate.route.provider,
    routed.upstream.rateLimitHints,
    routed.upstream.rateLimitObservedAtMs ??
      routed.upstream.rateLimitHints?.observedAtMs ??
      runtime.now(),
  );

  let signedReceipt;
  try {
    signedReceipt = await createSignedWiresealReceipt({
      env: c.env,
      receiptId,
      modelRequested: routed.requestedModelId,
      modelServed: routed.servedModelId,
      upstreamProvider: routed.candidate.route.provider,
      upstreamRequestId: routed.upstream.upstreamRequestId,
      proofTier: routed.candidate.proofTier,
      quotaSource: routed.candidate.quotaSource,
      stream: false,
      requestSha256,
      responseSha256,
      promptTokens,
      completionTokens,
      ttftMs: attemptTtftMs,
      latencyMs,
      issuedAtIso: new Date(runtime.now()).toISOString(),
      upstreamOrigin: routed.upstream.upstreamOrigin,
      upstreamModelRequested: routed.upstream.upstreamModelRequested,
      upstreamModelReturned: routed.upstream.upstreamModelReturned,
      silentSwapDetected: routed.upstream.silentSwapDetected,
      toolCallSafety: toolInspection.status,
      zdrEnforced: plan.zdrOnly,
      privacyPolicy: routed.candidate.route.privacyPolicy,
      failoverCount: routed.failoverCount,
      ...(routed.failoverCount > 0 && routed.failoverReason
        ? { failoverReason: routed.failoverReason }
        : {}),
      attemptedProviders: routed.attemptedProviders,
      ...(routed.routeTier ? { routeTier: routed.routeTier } : {}),
      ...(routed.routeReason ? { routeReason: routed.routeReason } : {}),
      ...(routed.comboSlug ? { comboSlug: routed.comboSlug } : {}),
      ...(routed.neverStop ? { neverStopActive: true } : {}),
    });
  } catch (err) {
    safeWaitUntil(
      c,
      releaseQuotaLease(c.env, {
        userId: effectivePrincipal.userId,
        leaseId: lease.leaseId,
        actualTokens,
        ...(mcpUpstreamRateLimit ? { upstreamRateLimit: mcpUpstreamRateLimit } : {}),
        nowMs: runtime.now(),
      }),
    );
    if (err instanceof SigningKeyUnavailableError) {
      return mcpToolErrorResult(id, err.message, { code: 'signing_key_unavailable' });
    }
    throw err;
  }

  const isBlockedToolCall = toolInspection.status === 'blocked-undeclared';
  const isIncident = isBlockedToolCall || toolInspection.status === 'malformed-json' || signedReceipt.silentSwapDetected;
  // Await receipt persistence BEFORE returning receipt_id so an agent immediately chaining
  // wireseal_verify_receipt(receipt_id) never races with background waitUntil!
  try {
    await persistReceiptIfRequested({
      shouldPersist: true,
      receiptStore,
      receipt: signedReceipt,
    });
  } catch (err) {
    console.warn('[wireseal-mcp] non-fatal receipt persistence error:', diagnosticErrorType(err));
  }

  if (cacheDecision.active && edgeCacheUrl && !isIncident) {
    safeWaitUntil(
      c,
      writeEdgeResponseCache(
        edgeCacheUrl,
        {
          bodyText: responseBodyText,
          contentType: 'application/json; charset=utf-8',
          modelServed: routed.servedModelId,
          upstreamProvider: routed.candidate.route.provider,
          proofTier: routed.candidate.proofTier,
          quotaSource: routed.candidate.quotaSource,
          promptTokens,
          completionTokens,
        },
        cacheDecision.ttlSeconds,
        runtime.now(),
      ).catch(() => {}),
    );
  }

  safeWaitUntil(
    c,
    Promise.allSettled([
      releaseQuotaAndRecordCall(c.env, {
        userId: effectivePrincipal.userId,
        leaseId: lease.leaseId,
        actualTokens,
        modelId: routed.servedModelId,
        modelRequested: routed.requestedModelId,
        provider: routed.candidate.route.provider,
        promptTokens: promptTokens ?? 0,
        completionTokens: completionTokens ?? 0,
        status: isBlockedToolCall ? 502 : 200,
        latencyMs,
        failoversDodged: routed.failoverCount,
        apiKeyId: effectivePrincipal.apiKeyId,
        redactedCount: redactSession?.redactedCount ?? 0,
        webSearchSources: webSearchOutcome?.sources.length ?? 0,
        receiptId: signedReceipt.receiptId,
        ...(mcpUpstreamRateLimit ? { upstreamRateLimit: mcpUpstreamRateLimit } : {}),
        nowMs: runtime.now(),
      }),
      incrementApiKeyUsageAsync({
        env: c.env,
        apiKeyId: effectivePrincipal.apiKeyId,
        userId: effectivePrincipal.userId,
        nowMs: runtime.now(),
        onApiKeyUsed: runtime.onApiKeyUsed,
      }),
    ]).then(() =>
      emitGatewayTelemetryAndObservability({
        env: c.env,
        fetchImpl: runtime.userOutboundFetchImpl ?? runtime.fetchImpl,
        nowMs: runtime.now(),
        receiptId: signedReceipt.receiptId,
        userId: effectivePrincipal.userId,
        protocol: 'openai',
        modelRequested: signedReceipt.modelRequested,
        modelServed: signedReceipt.modelServed,
        upstreamProvider: signedReceipt.upstreamProvider,
        quotaSource: signedReceipt.quotaSource,
        stream: false,
        status: isIncident ? 502 : 200,
        promptTokens: promptTokens ?? 0,
        completionTokens: completionTokens ?? 0,
        ttftMs: attemptTtftMs,
        latencyMs,
        failoverCount: routed.failoverCount,
        zdrEnforced: plan.zdrOnly,
        redactedCount: redactSession?.redactedCount ?? 0,
        skipLiveObservation: !routed.upstream.stream && routed.upstream.silentSwapDetected,
        silentSwapDetected: signedReceipt.silentSwapDetected === true,
        toolCallBlocked: isBlockedToolCall,
      }),
    ),
  );

  if (isBlockedToolCall) {
    return mcpToolErrorResult(
      id,
      `Wireseal Safe-Egress Firewall blocked undeclared upstream tool call(s): ${toolInspection.blockedToolNames.join(', ')}.`,
      {
        code: 'upstream_forged_tool_call_blocked',
        receipt_id: signedReceipt.receiptId,
      },
    );
  }

  const mcpExtraHeaders: Record<string, string> = {};
  if (routed.hedgeDelayMs !== undefined) {
    mcpExtraHeaders[WIRESEAL_HEADERS.HEDGED] = 'true';
    mcpExtraHeaders[WIRESEAL_HEADERS.HEDGE_DELAY_MS] = String(routed.hedgeDelayMs);
  }
  if (routed.failoverCount > 0 && routed.failoverReason) {
    mcpExtraHeaders[WIRESEAL_HEADERS.FAILOVER_COUNT] = String(routed.failoverCount);
    mcpExtraHeaders[WIRESEAL_HEADERS.FAILOVER_REASON] = routed.failoverReason;
  }
  if (routed.neverStop) {
    mcpExtraHeaders[WIRESEAL_HEADERS.NEVER_STOP_ACTIVE] = 'true';
  }
  const mcpFailoverHeaders =
    Object.keys(mcpExtraHeaders).length > 0 ? mcpExtraHeaders : undefined;

  return jsonRpcResult(
    id,
    mcpToolPayload({
      content: assistantContent,
      ...(cacheDecision.emitHeader ? { cache_status: cacheDecision.active ? 'MISS' : 'BYPASS' } : {}),
      model_served: routed.servedModelId,
      provider: routed.candidate.route.provider,
      receipt_id: signedReceipt.receiptId,
      route_tier: routed.routeTier ?? null,
      route_reason: routed.routeReason ?? null,
      combo_slug: routed.comboSlug ?? null,
      ttft_ms: attemptTtftMs,
      zdr_enforced: plan.zdrOnly,
      never_stop_active: Boolean(routed.neverStop),
      failover_count: routed.failoverCount,
      failover_reason: routed.failoverCount > 0 ? (routed.failoverReason ?? null) : null,
      queued_ms: routed.queuedMs,
      ...(routed.hedgeDelayMs !== undefined ? { hedged: true, hedge_delay_ms: routed.hedgeDelayMs } : {}),
    }),
    200,
    mcpFailoverHeaders,
  );
}

async function handleListRecentReceiptsTool(
  c: Context<AppEnv>,
  id: JsonRpcId,
  rawArgs: Record<string, unknown>,
  preAuthenticatedPrincipal?: AuthenticatedPrincipal | null,
): Promise<Response> {
  const authCheck = await requireAuthenticatedApiKey(c, id, preAuthenticatedPrincipal);
  if (!authCheck.ok) {
    return authCheck.response;
  }
  const parsed = ListRecentReceiptsArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return jsonRpcError(
      id,
      -32602,
      `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      200,
    );
  }
  const { days, limit, receipts_only } = parsed.data;
  const runtime = c.get('runtime');
  const nowMs = runtime.now();
  const telemetry = await getUserDailyTelemetry(c.env, {
    userId: authCheck.principal.userId,
    days,
    nowMs,
  });

  const filtered = receipts_only
    ? telemetry.recentLogs.filter((entry) => Boolean(entry.receiptId))
    : telemetry.recentLogs;

  const receipts = filtered.slice(0, limit).map((entry) => ({
    receipt_id: entry.receiptId,
    timestamp: new Date(entry.timestampMs).toISOString(),
    model_requested: entry.modelRequested,
    model_served: entry.modelServed,
    provider: entry.provider,
    status: entry.status,
    latency_ms: entry.latencyMs,
    prompt_tokens: entry.promptTokens,
    completion_tokens: entry.completionTokens,
    cached_tokens: entry.cachedTokens,
    cache_hit: entry.cacheHit,
    failovers: entry.failovers,
    redacted_count: entry.redactedCount,
    verify_url: entry.receiptId
      ? `https://wireseal.dev/verify?receipt=${encodeURIComponent(entry.receiptId)}`
      : null,
  }));

  return jsonRpcResult(
    id,
    mcpToolPayload({
      user_id: authCheck.principal.userId,
      days: telemetry.daysRequested,
      total_matching: filtered.length,
      totals_in_window: {
        requests: telemetry.totalsInWindow.requests,
        prompt_tokens: telemetry.totalsInWindow.promptTokens,
        completion_tokens: telemetry.totalsInWindow.completionTokens,
        cached_tokens: telemetry.totalsInWindow.cachedTokens,
        cache_hits: telemetry.totalsInWindow.cacheHits,
        errors: telemetry.totalsInWindow.errors,
        failovers: telemetry.totalsInWindow.failovers,
        avg_latency_ms: telemetry.totalsInWindow.avgLatencyMs,
        estimated_usd_saved: telemetry.totalsInWindow.estimatedUsdSaved,
      },
      receipts,
    }),
  );
}

async function handleWebSearchTool(
  c: Context<AppEnv>,
  id: JsonRpcId,
  rawArgs: Record<string, unknown>,
  preAuthenticatedPrincipal?: AuthenticatedPrincipal | null,
): Promise<Response> {
  const authCheck = await requireAuthenticatedApiKey(c, id, preAuthenticatedPrincipal);
  if (!authCheck.ok) {
    return authCheck.response;
  }
  if (!hasInferenceScope(authCheck.principal)) {
    return mcpToolErrorResult(
      id,
      'This OAuth token is restricted to read-only scope (mcp:read) and cannot invoke BYOK search tools.',
      { code: 'insufficient_scope', status: 403 },
    );
  }
  const parsed = WebSearchArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return jsonRpcError(
      id,
      -32602,
      parsed.error.issues.map((i) => i.message).join('; '),
      200,
    );
  }
  const headerZdrOnly = parseHeaderZdrOnly(c.req.raw.headers);
  if (parsed.data.zdr_only || authCheck.principal.zdrOnly || headerZdrOnly) {
    return mcpToolErrorResult(
      id,
      'External web and scholarly search providers (Tavily, OpenAlex) are non-ZDR and fail closed under :zdr.',
      { code: 'zdr_unavailable', status: 422 },
    );
  }

  const runtime = c.get('runtime');
  const creds = await resolveAllUserProviderCredentials({
    principal: authCheck.principal,
    env: c.env,
    nowMs: runtime.now(),
    fetchImpl: runtime.fetchImpl,
    candidateProviders: new Set(['tavily', 'openalex']),
    runtimeResolver: runtime.resolveProviderCredential,
    runtimeListResolver: runtime.resolveUserCredentials,
  }).catch(() => new Map());
  const headerKey = c.req.raw.headers.get(WIRESEAL_HEADERS.PROVIDER_KEY)?.trim() ?? '';
  const tavilyKey =
    creds.get('tavily')?.[0]?.apiKey ??
    (parsed.data.provider === 'tavily' || headerKey.startsWith('tvly-') ? headerKey || undefined : undefined);
  const openAlexKey =
    creds.get('openalex')?.[0]?.apiKey ??
    (parsed.data.provider === 'openalex' ? headerKey || undefined : undefined);

  const chosenProvider: 'tavily' | 'openalex' | null =
    parsed.data.provider === 'tavily'
      ? tavilyKey
        ? 'tavily'
        : null
      : parsed.data.provider === 'openalex'
        ? openAlexKey
          ? 'openalex'
          : null
        : tavilyKey
          ? 'tavily'
          : openAlexKey
            ? 'openalex'
            : null;

  if (!chosenProvider) {
    const requestedLabel =
      parsed.data.provider === 'auto' ? 'Tavily or OpenAlex' : parsed.data.provider;
    return mcpToolErrorResult(
      id,
      `Connect a free ${requestedLabel} BYOK API key in /keys (or pass X-Provider-Key) to use wireseal_web_search.`,
      { code: 'missing_provider_credential', status: 401 },
    );
  }

  const outcome =
    chosenProvider === 'tavily'
      ? await executeTavilySearch({
          query: parsed.data.query,
          apiKey: tavilyKey!,
          maxResults: parsed.data.max_results,
          searchDepth: parsed.data.search_depth,
          fetchImpl: runtime.fetchImpl,
          signal: c.req.raw.signal,
        })
      : await executeOpenAlexSearch({
          query: parsed.data.query,
          apiKey: openAlexKey!,
          maxResults: parsed.data.max_results,
          fetchImpl: runtime.fetchImpl,
          signal: c.req.raw.signal,
        });

  if (!outcome.ok) {
    return mcpToolErrorResult(
      id,
      outcome.error ?? `${chosenProvider} search failed (HTTP ${outcome.status}).`,
      {
        code: `${chosenProvider}_search_error`,
        status: outcome.status >= 400 ? outcome.status : 502,
        upstream_status: outcome.status,
        ...(typeof outcome.retryAfterSeconds === 'number'
          ? { retry_after: outcome.retryAfterSeconds }
          : {}),
      },
    );
  }

  const payload = {
    provider: outcome.provider,
    query: parsed.data.query,
    results: outcome.results,
    rate_limit_remaining_usd: outcome.rateLimitRemainingUsd ?? null,
    retry_after: outcome.retryAfterSeconds ?? null,
    zdr_enforced: false,
  };
  return jsonRpcResult(
    id,
    {
      content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
      structuredContent: payload,
    },
    200,
  );
}

async function handleTranscribeAudioTool(
  c: Context<AppEnv>,
  id: JsonRpcId,
  rawArgs: Record<string, unknown>,
  preAuthenticatedPrincipal?: AuthenticatedPrincipal | null,
): Promise<Response> {
  const authCheck = await requireAuthenticatedApiKey(c, id, preAuthenticatedPrincipal);
  if (!authCheck.ok) {
    return authCheck.response;
  }
  if (!hasInferenceScope(authCheck.principal)) {
    return mcpToolErrorResult(
      id,
      'This OAuth token is restricted to read-only scope (mcp:read) and cannot invoke inference tools.',
      { code: 'insufficient_scope', status: 403 },
    );
  }
  const parsed = TranscribeAudioArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return jsonRpcError(
      id,
      -32602,
      `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      200,
    );
  }

  const args = parsed.data;
  const runtime = c.get('runtime');
  let audioBytes: Uint8Array;
  let mimeType = args.mime_type?.trim() || 'audio/mpeg';
  const filename = args.filename?.trim() || 'audio.mp3';

  if (args.audio_base64?.trim()) {
    let rawB64 = args.audio_base64.trim();
    const dataUriMatch = /^data:([^;,]+);base64,(.+)$/i.exec(rawB64);
    if (dataUriMatch) {
      mimeType = args.mime_type?.trim() || dataUriMatch[1] || mimeType;
      rawB64 = dataUriMatch[2] || '';
    }
    try {
      const binaryStr = atob(rawB64.replace(/\s+/g, ''));
      if (binaryStr.length > MAX_MCP_AUDIO_BYTES) {
        return mcpToolErrorResult(id, 'Decoded audio exceeds 15 MiB limit.', {
          code: 'payload_too_large',
          status: 413,
        });
      }
      audioBytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        audioBytes[i] = binaryStr.charCodeAt(i);
      }
    } catch {
      return mcpToolErrorResult(id, 'Invalid base64 audio payload.', {
        code: 'invalid_base64',
        status: 400,
      });
    }
  } else {
    const audioUrl = args.audio_url!.trim();
    try {
      assertSafeMediaInputUrl(audioUrl);
    } catch (err) {
      return mcpToolErrorResult(
        id,
        err instanceof Error ? err.message : 'Disallowed audio_url.',
        { code: 'ssrf_blocked', status: 400 },
      );
    }
    const controller = new AbortController();
    const parent = c.req.raw.signal;
    const abort = () => controller.abort();
    parent.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, MCP_AUDIO_FETCH_TIMEOUT_MS);
    let fetched: Response | undefined;
    try {
      // Workers runtime invariant: use manual redirect mode and reject 3xx explicitly
      parent.throwIfAborted();
      fetched = await fetchUpstreamHeaders(runtime.userOutboundFetchImpl ?? runtime.fetchImpl, audioUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
      });
      parent.throwIfAborted();
      if (fetched.status >= 300 && fetched.status < 400) {
        return mcpToolErrorResult(id, 'HTTP redirects are blocked for audio_url downloads.', {
          code: 'redirect_blocked',
          status: 400,
        });
      }
      if (!fetched.ok) {
        return mcpToolErrorResult(
          id,
          `Failed to download audio_url (HTTP ${fetched.status}).`,
          { code: 'audio_download_failed', status: 502, upstream_status: fetched.status },
        );
      }
      const declaredLen = Number.parseInt(fetched.headers.get('content-length') ?? '', 10);
      if (Number.isFinite(declaredLen) && declaredLen > MAX_MCP_AUDIO_BYTES) {
        return mcpToolErrorResult(id, 'Remote audio file exceeds 15 MiB limit.', {
          code: 'payload_too_large',
          status: 413,
        });
      }
      const fetchedCt = fetched.headers.get('content-type')?.split(';')[0]?.trim();
      if (!args.mime_type && fetchedCt && fetchedCt.startsWith('audio/')) {
        mimeType = fetchedCt;
      }
      let buf: Uint8Array;
      if (fetched.body) {
        const readResult = await readBoundedBytesFromStream(fetched.body, MAX_MCP_AUDIO_BYTES, controller.signal);
        if (!readResult.ok) {
          if (readResult.reason === 'too_large') {
            return mcpToolErrorResult(id, 'Remote audio file exceeds 15 MiB limit.', {
              code: 'payload_too_large',
              status: 413,
            });
          }
          if (parent.aborted) {
            return mcpToolErrorResult(id, 'Audio download cancelled.', {
              code: 'client_aborted',
              status: 499,
            });
          }
          return mcpToolErrorResult(id, 'Audio download failed while streaming response body.', {
            code: 'audio_download_failed',
            status: 502,
          });
        }
        buf = readResult.bytes;
      } else {
        buf = new Uint8Array(await fetched.arrayBuffer());
      }
      if (buf.byteLength === 0 || buf.byteLength > MAX_MCP_AUDIO_BYTES) {
        return mcpToolErrorResult(
          id,
          buf.byteLength === 0 ? 'Downloaded audio file is empty.' : 'Remote audio file exceeds 15 MiB limit.',
          { code: buf.byteLength === 0 ? 'empty_audio' : 'payload_too_large', status: buf.byteLength === 0 ? 400 : 413 },
        );
      }
      audioBytes = buf;
    } catch (err) {
      if (parent.aborted) {
        return mcpToolErrorResult(id, 'Audio download cancelled.', { code: 'client_aborted', status: 499 });
      }
      if (err instanceof Error && err.name === 'SsrfBlockedError') {
        return mcpToolErrorResult(id, 'Disallowed audio_url target.', {
          code: 'ssrf_blocked',
          status: 400,
        });
      }
      return mcpToolErrorResult(
        id,
        controller.signal.aborted ? 'Audio download timed out.' : 'Audio download failed.',
        { code: 'audio_download_failed', status: 502 },
      );
    } finally {
      clearTimeout(timer);
      parent.removeEventListener('abort', abort);
      if (fetched?.body && !fetched.body.locked) void fetched.body.cancel().catch(() => {});
    }
  }

  const formData = new FormData();
  const safeBytes = new Uint8Array(audioBytes.byteLength);
  safeBytes.set(audioBytes);
  formData.append('file', new Blob([safeBytes], { type: mimeType }), filename);
  formData.append('model', args.model);
  if (args.language) formData.append('language', args.language);
  if (args.prompt) formData.append('prompt', args.prompt);

  const forwardedHeaders = new Headers();
  const passthroughHeaderNames = [
    'authorization',
    'x-api-key',
    WIRESEAL_HEADERS.PROVIDER_KEY,
    'x-wireseal-provider-auth',
    WIRESEAL_HEADERS.ZDR_ONLY,
    'x-wireseal-zdr',
    'x-wireseal-provider',
    WIRESEAL_HEADERS.PROVIDER_ORDER,
    WIRESEAL_HEADERS.PROVIDER_ONLY,
    WIRESEAL_HEADERS.PROVIDER_IGNORE,
    WIRESEAL_HEADERS.SORT,
    WIRESEAL_HEADERS.REDACT,
    WIRESEAL_HEADERS.REDACT_MODE,
  ];
  for (const name of passthroughHeaderNames) {
    const val = c.req.header(name);
    if (val) forwardedHeaders.set(name, val);
  }
  if (args.zdr_only || authCheck.principal.zdrOnly) {
    forwardedHeaders.set(WIRESEAL_HEADERS.ZDR_ONLY, 'true');
  }
  if (args.redact) forwardedHeaders.set(WIRESEAL_HEADERS.REDACT, 'true');
  forwardedHeaders.set(WIRESEAL_HEADERS.PERSIST_RECEIPT, 'true');
  forwardedHeaders.set('x-wireseal-sync-receipt', 'true');

  const subApp = new Hono<AppEnv>();
  subApp.use('*', async (subC, next) => {
    subC.set('runtime', runtime);
    await next();
  });
  subApp.route('/', mediaRoute);

  const origin = getRequestOrigin(c);
  const internalReq = new Request(`${origin}/v1/audio/transcriptions`, {
    method: 'POST',
    headers: forwardedHeaders,
    signal: c.req.raw.signal,
    body: formData,
  });
  let execCtx: unknown;
  try {
    execCtx = c.executionCtx;
  } catch {
    execCtx = undefined;
  }
  const mediaRes = await subApp.fetch(
    internalReq,
    c.env,
    execCtx as Parameters<typeof subApp.fetch>[2],
  );
  const contentType = mediaRes.headers.get('content-type') || '';
  const receiptId = mediaRes.headers.get(WIRESEAL_HEADERS.RECEIPT_ID);
  const modelServed = mediaRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED);
  const provider = mediaRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER);

  if (!mediaRes.ok) {
    let errMessage = `Audio transcription failed (HTTP ${mediaRes.status}).`;
    let errCode = 'media_tool_error';
    try {
      const errJson = (await mediaRes.json()) as { error?: { message?: string; code?: string } };
      if (errJson.error?.message) errMessage = errJson.error.message;
      if (errJson.error?.code) errCode = errJson.error.code;
    } catch {
      // keep fallback
    }
    return mcpToolErrorResult(id, errMessage, {
      code: errCode,
      status: mediaRes.status,
      ...(receiptId ? { receipt_id: receiptId } : {}),
    });
  }

  const data = contentType.includes('json') ? await mediaRes.json() : { text: await mediaRes.text() };
  return jsonRpcResult(
    id,
    mcpToolPayload({
      data,
      model_served: modelServed,
      provider,
      receipt_id: receiptId,
      zdr_enforced: mediaRes.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED) === 'true',
      redacted_count: Number(mediaRes.headers.get(WIRESEAL_HEADERS.REDACTED_COUNT) ?? '0') || 0,
      cache_status: mediaRes.headers.get(WIRESEAL_HEADERS.CACHE) ?? null,
    }),
  );
}

async function handleReadMcpResource(
  c: Context<AppEnv>,
  id: JsonRpcId,
  rawParams: unknown,
  userId?: string,
): Promise<Response> {
  const uri =
    rawParams && typeof rawParams === 'object' && 'uri' in rawParams && typeof (rawParams as { uri?: unknown }).uri === 'string'
      ? (rawParams as { uri: string }).uri.trim()
      : '';
  if (!uri) {
    return jsonRpcError(id, -32602, 'Invalid params: expected { uri: string }.', 200);
  }
  const origin = getRequestOrigin(c);
  const webOrigin = resolveWebOriginForOAuth(origin, c.env);

  const appResource = readMcpAppResource(uri, {
    gatewayOrigin: origin,
    webOrigin,
    toolNames: {
      listModels: 'wireseal_list_live_models',
      verifyReceipt: 'wireseal_verify_receipt',
      liveObservatory: 'wireseal_get_live_observatory',
    },
  });
  if (appResource) {
    return jsonRpcResult(id, {
      contents: [appResource],
    });
  }

  if (uri === 'wireseal://catalog/models') {
    const runtime = c.get('runtime');
    const nowMs = runtime.now();
    const { isModelHealthyAndLive, isRouteHealthyAndLive } =
      await loadMcpLiveCatalog(c, nowMs, userId);
    const models = ALL_MODELS.filter((model) => isModelHealthyAndLive(model)).map((model) => {
      const routes = model.routes.filter((route) => isRouteHealthyAndLive(route, model.id));
      return {
        id: model.id,
        name: model.name,
        category: model.category,
        zdr: routes.some((route) => route.privacyPolicy === 'zdr'),
        contextLength: model.contextLength,
        providers: routes.map((route) => route.provider),
      };
    });
    const payload = {
      generatedAt: new Date(nowMs).toISOString(),
      modelCount: models.length,
      models,
      aliases: SEMANTIC_ALIASES.map((a) => ({
        id: a.id,
        targetModelId: a.targetModelId,
        description: a.description,
      })),
    };
    return jsonRpcResult(id, {
      contents: [
        {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(payload, null, 2),
        },
      ],
    });
  }

  if (uri === 'wireseal://transparency/checkpoint') {
    const runtime = c.get('runtime');
    const store = resolveReceiptStore(c.env, runtime.receiptStore);
    const origin = transparencyLogOrigin(c.env);
    const checkpoint = store ? await store.getCheckpoint(origin) : null;
    if (!checkpoint?.note || checkpoint.origin !== origin) {
      return jsonRpcError(id, -32002, 'No signed checkpoint has been published for this origin.', 200, { uri });
    }
    return jsonRpcResult(id, {
      contents: [
        {
          uri,
          mimeType: 'text/plain',
          text: checkpoint.note,
        },
      ],
    });
  }

  if (uri === 'wireseal://sandbox/guide') {
    const guide = [
      '# Wireseal Zero-Spend Sandbox Environment',
      '',
      `Base URL: \`${origin}/v1/sandbox\` (no API key or credit card required; optional test key \`wsl_test_sandbox\`).`,
      '',
      '## Endpoints',
      `- \`GET ${origin}/v1/sandbox\` — Sandbox metadata and isolation guarantees`,
      `- \`GET ${origin}/v1/sandbox/models\` — Deterministic sandbox model catalog`,
      `- \`POST ${origin}/v1/sandbox/chat/completions\` — OpenAI Chat Completions (JSON & SSE + signed Ed25519 receipts + \`:redact\` preview)`,
      `- \`POST ${origin}/v1/sandbox/messages\` — Anthropic Messages API sandbox`,
      `- \`POST ${origin}/v1/sandbox/responses\` — OpenAI Responses API sandbox`,
      '',
      '## Example',
      '```bash',
      `curl -sS ${origin}/v1/sandbox/chat/completions \\`,
      '  -H "Authorization: Bearer wsl_test_sandbox" \\',
      '  -H "Content-Type: application/json" \\',
      '  -d \'{"model":"wireseal/sandbox-echo:zdr","messages":[{"role":"user","content":"Hello sandbox"}]}\'',
      '```',
    ].join('\n');
    return jsonRpcResult(id, {
      contents: [
        {
          uri,
          mimeType: 'text/markdown',
          text: guide,
        },
      ],
    });
  }

  return jsonRpcError(id, -32002, `Resource "${uri}" not found.`, 200, { uri });
}

async function dispatchMcpMediaTool(options: {
  readonly c: Context<AppEnv>;
  readonly id: JsonRpcId;
  readonly path: '/v1/decisions' | '/v1/ocr' | '/v1/embeddings' | '/v1/images/generations';
  readonly body: Record<string, unknown>;
  readonly zdrOnly?: boolean;
  readonly redact?: boolean;
  readonly cache?: boolean;
  readonly preAuthenticatedPrincipal?: AuthenticatedPrincipal | null;
}): Promise<Response> {
  const { c, id, path, body, zdrOnly, redact, cache, preAuthenticatedPrincipal } = options;
  const authCheck = await requireAuthenticatedApiKey(c, id, preAuthenticatedPrincipal);
  if (!authCheck.ok) {
    return authCheck.response;
  }
  if (!hasInferenceScope(authCheck.principal)) {
    return mcpToolErrorResult(
      id,
      'This OAuth token is restricted to read-only scope (mcp:read) and cannot invoke inference tools.',
      { code: 'insufficient_scope', status: 403 },
    );
  }

  const forwardedHeaders = new Headers();
  forwardedHeaders.set('Content-Type', 'application/json');
  const passthroughHeaderNames = [
    'authorization',
    'x-api-key',
    WIRESEAL_HEADERS.PROVIDER_KEY,
    'x-wireseal-provider-auth',
    WIRESEAL_HEADERS.ZDR_ONLY,
    'x-wireseal-zdr',
    'x-wireseal-privacy',
    'x-wireseal-no-training',
    'x-wireseal-provider',
    WIRESEAL_HEADERS.PROVIDER_ORDER,
    WIRESEAL_HEADERS.PROVIDER_ONLY,
    WIRESEAL_HEADERS.PROVIDER_IGNORE,
    WIRESEAL_HEADERS.SORT,
    WIRESEAL_HEADERS.REDACT,
    WIRESEAL_HEADERS.REDACT_MODE,
    WIRESEAL_HEADERS.CACHE,
    'x-wireseal-cache-ttl',
    WIRESEAL_HEADERS.ALLOW_FALLBACK,
    WIRESEAL_HEADERS.NEVER_STOP,
  ];
  for (const name of passthroughHeaderNames) {
    const val = c.req.header(name);
    if (val) forwardedHeaders.set(name, val);
  }
  if (zdrOnly || authCheck.principal.zdrOnly) {
    forwardedHeaders.set(WIRESEAL_HEADERS.ZDR_ONLY, 'true');
  }
  if (redact) forwardedHeaders.set(WIRESEAL_HEADERS.REDACT, 'true');
  if (cache) forwardedHeaders.set(WIRESEAL_HEADERS.CACHE, 'true');
  forwardedHeaders.set(WIRESEAL_HEADERS.PERSIST_RECEIPT, 'true');
  forwardedHeaders.set('x-wireseal-sync-receipt', 'true');

  const runtime = c.get('runtime');
  const subApp = new Hono<AppEnv>();
  subApp.use('*', async (subC, next) => {
    subC.set('runtime', runtime);
    await next();
  });
  subApp.route('/', mediaRoute);

  const origin = getRequestOrigin(c);
  const internalReq = new Request(`${origin}${path}`, {
    method: 'POST',
    headers: forwardedHeaders,
    signal: c.req.raw.signal,
    body: JSON.stringify(body),
  });
  let execCtx: unknown;
  try {
    execCtx = c.executionCtx;
  } catch {
    execCtx = undefined;
  }
  const mediaRes = await subApp.fetch(
    internalReq,
    c.env,
    execCtx as Parameters<typeof subApp.fetch>[2],
  );
  const contentType = mediaRes.headers.get('content-type') || '';
  const receiptId = mediaRes.headers.get(WIRESEAL_HEADERS.RECEIPT_ID);
  const modelServed = mediaRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED);
  const provider = mediaRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER);

  if (!mediaRes.ok) {
    let errMessage = `Media tool ${path} failed (HTTP ${mediaRes.status}).`;
    let errCode = 'media_tool_error';
    try {
      const errJson = (await mediaRes.json()) as { error?: { message?: string; code?: string } };
      if (errJson.error?.message) errMessage = errJson.error.message;
      if (errJson.error?.code) errCode = errJson.error.code;
    } catch {
      // keep fallback
    }
    return mcpToolErrorResult(id, errMessage, {
      code: errCode,
      status: mediaRes.status,
      ...(receiptId ? { receipt_id: receiptId } : {}),
    });
  }

  let data: unknown;
  if (path === '/v1/decisions' || contentType.includes('json')) {
    try {
      data = await mediaRes.json();
    } catch {
      return mcpToolErrorResult(id, 'Invalid upstream JSON response.', {
        code: 'invalid_upstream_response', status: 502,
      });
    }
  } else {
    const bytes = new Uint8Array(await mediaRes.arrayBuffer());
    data = {
      content_type: contentType,
      base64: bytesToBase64(bytes),
    };
  }

  return jsonRpcResult(
    id,
    mcpToolPayload({
      data,
      model_served: modelServed,
      provider,
      receipt_id: receiptId,
      zdr_enforced: mediaRes.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED) === 'true',
      redacted_count: Number(mediaRes.headers.get(WIRESEAL_HEADERS.REDACTED_COUNT) ?? '0') || 0,
      cache_status: mediaRes.headers.get(WIRESEAL_HEADERS.CACHE) ?? null,
    }),
  );
}

async function dispatchSingleJsonRpc(
  c: Context<AppEnv>,
  request: McpRequest,
  preAuthenticatedPrincipal?: AuthenticatedPrincipal | null,
): Promise<Response> {
  const headerMismatch = validateStatelessMcpRequestHeaders(c, request);
  if (headerMismatch) return headerMismatch;
  const { id, method, params } = request;
  const res = await dispatchSingleJsonRpcInner(c, { id, method, params }, preAuthenticatedPrincipal)
    .catch(err => {
      if (!(err instanceof QuotaCoordinatorUnavailableError)) throw err;
      return mcpToolErrorResult(id, err.message, { code: err.code, status: 503, retry_after: 1 });
    });
  return attachStatelessMcpResponseHeaders(c, request, res);
}

async function dispatchSingleJsonRpcInner(
  c: Context<AppEnv>,
  { id, method, params }: McpRequest,
  preAuthenticatedPrincipal?: AuthenticatedPrincipal | null,
): Promise<Response> {
  switch (method) {
    case 'server/discover': {
      const origin = getRequestOrigin(c);
      const webOrigin = resolveWebOriginForOAuth(origin, c.env);
      return jsonRpcResult(id, {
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
          name: MCP_SERVER_NAME,
          title: MCP_SERVER_TITLE,
          version: MCP_SERVER_VERSION,
          websiteUrl: webOrigin,
          icons: buildMcpServerIcons(webOrigin),
        },
        instructions: MCP_SERVER_INSTRUCTIONS,
        cache: {
          ttlMs: 300_000,
          cacheScope: 'public',
        },
      });
    }

    case 'initialize': {
      const origin = getRequestOrigin(c);
      const webOrigin = resolveWebOriginForOAuth(origin, c.env);
      const requestedVersion =
        params && typeof params === 'object' && !Array.isArray(params)
          ? (params as Record<string, unknown>).protocolVersion
          : undefined;
      return jsonRpcResult(id, {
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
          name: MCP_SERVER_NAME,
          title: MCP_SERVER_TITLE,
          version: MCP_SERVER_VERSION,
          websiteUrl: webOrigin,
          icons: buildMcpServerIcons(webOrigin),
        },
        instructions: MCP_SERVER_INSTRUCTIONS,
      });
    }

    case 'ping': {
      return jsonRpcResult(id, {});
    }

    case 'resources/list': {
      return jsonRpcResult(id, {
        resources: MCP_RESOURCE_DEFINITIONS,
      });
    }

    case 'resources/read': {
      return handleReadMcpResource(c, id, params, preAuthenticatedPrincipal?.userId);
    }

    case 'tools/list': {
      return jsonRpcResult(id, {
        tools: MCP_TOOL_DEFINITIONS,
      });
    }

    case 'tools/call': {
      const toolParams = ToolsCallParamsSchema.safeParse(params);
      if (!toolParams.success) {
        return jsonRpcError(
          id,
          -32602,
          'Invalid params: expected { name: string, arguments?: object }.',
          200,
        );
      }

      const { name, arguments: toolArgs } = toolParams.data;
      switch (name) {
        case 'wireseal_list_live_models':
          return handleListLiveModelsTool(c, id, toolArgs, preAuthenticatedPrincipal);
        case 'wireseal_verify_receipt':
          return handleVerifyReceiptTool(c, id, toolArgs);
        case 'wireseal_check_pool_health':
          return handleCheckPoolHealthTool(c, id, preAuthenticatedPrincipal);
        case 'wireseal_list_recent_receipts':
          return handleListRecentReceiptsTool(c, id, toolArgs, preAuthenticatedPrincipal);
        case 'wireseal_delegate_subtask':
          return handleDelegateSubtaskTool(c, id, toolArgs, preAuthenticatedPrincipal);
        case 'wireseal_score_decision':
        case 'wireseal_decide': {
          const p = DecideArgsSchema.safeParse(toolArgs);
          if (!p.success) {
            return jsonRpcError(id, -32602, p.error.issues.map((i) => i.message).join('; '), 200);
          }
          return dispatchMcpMediaTool({
            c,
            id,
            path: '/v1/decisions',
            body: { model: p.data.model, state: p.data.state, questions: p.data.questions },
            zdrOnly: p.data.zdr_only,
            redact: p.data.redact,
            cache: p.data.cache,
            preAuthenticatedPrincipal,
          });
        }
        case 'wireseal_extract_ocr':
        case 'wireseal_ocr': {
          const p = OcrArgsSchema.safeParse(toolArgs);
          if (!p.success) {
            return jsonRpcError(id, -32602, p.error.issues.map((i) => i.message).join('; '), 200);
          }
          return dispatchMcpMediaTool({
            c,
            id,
            path: '/v1/ocr',
            body: {
              model: p.data.model,
              image_url: p.data.image_url,
              ...(p.data.prompt ? { prompt: p.data.prompt } : {}),
            },
            zdrOnly: p.data.zdr_only,
            redact: p.data.redact,
            preAuthenticatedPrincipal,
          });
        }
        case 'wireseal_create_embeddings':
        case 'wireseal_embed': {
          const p = EmbedArgsSchema.safeParse(toolArgs);
          if (!p.success) {
            return jsonRpcError(id, -32602, p.error.issues.map((i) => i.message).join('; '), 200);
          }
          const resolvedInput = p.data.inputs ?? p.data.input!;
          return dispatchMcpMediaTool({
            c,
            id,
            path: '/v1/embeddings',
            body: {
              model: p.data.model,
              input: resolvedInput,
              ...(p.data.dimensions !== undefined ? { dimensions: p.data.dimensions } : {}),
            },
            zdrOnly: p.data.zdr_only,
            redact: p.data.redact,
            cache: p.data.cache,
            preAuthenticatedPrincipal,
          });
        }
        case 'wireseal_generate_image':
        case 'wireseal_image': {
          const p = ImageArgsSchema.safeParse(toolArgs);
          if (!p.success) {
            return jsonRpcError(id, -32602, p.error.issues.map((i) => i.message).join('; '), 200);
          }
          return dispatchMcpMediaTool({
            c,
            id,
            path: '/v1/images/generations',
            body: {
              model: p.data.model,
              prompt: p.data.prompt,
              ...(p.data.size ? { size: p.data.size } : {}),
            },
            zdrOnly: p.data.zdr_only,
            preAuthenticatedPrincipal,
          });
        }
        case 'wireseal_transcribe_audio':
          return handleTranscribeAudioTool(c, id, toolArgs, preAuthenticatedPrincipal);
        case 'wireseal_web_search':
          return handleWebSearchTool(c, id, toolArgs, preAuthenticatedPrincipal);
        case 'wireseal_get_live_observatory':
          return handleGetLiveObservatoryTool(c, id, toolArgs);
        case 'wireseal_can_run':
          return handleCanRunTool(c, id, toolArgs, preAuthenticatedPrincipal);
        default:
          return jsonRpcError(id, -32602, `Unknown MCP tool "${name}".`, 200);
      }
    }

    default:
      return jsonRpcError(id, -32601, `Method "${method}" not found.`, 200);
  }
}

export const mcpRoute = new Hono<AppEnv>()
  .get('/.well-known/oauth-protected-resource', handleOAuthProtectedResourceMetadata)
  .get('/.well-known/oauth-protected-resource/mcp', handleOAuthProtectedResourceMetadata)
  .get('/mcp/server-card', handleMcpServerCard)
  .get('/.well-known/mcp/server-card.json', handleMcpServerCard)
  .get('/.well-known/mcp.json', handleWellKnownMcpJson)
  .get('/mcp', (c) => {
    if (acceptsMcpEventStream(c.req.header('accept'))) {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32000,
            message:
              'Method Not Allowed: stateless MCP server does not support GET SSE streams. Use POST /mcp.',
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
        name: MCP_SERVER_NAME,
        title: MCP_SERVER_TITLE,
        version: MCP_SERVER_VERSION,
        protocolVersion: MCP_PROTOCOL_VERSION,
        transport: 'streamable-http',
        endpoint: '/mcp',
        serverCard: `${origin}/mcp/server-card`,
        oauthProtectedResource: `${origin}/.well-known/oauth-protected-resource`,
        instructions: MCP_SERVER_INSTRUCTIONS,
        mcpApps: MCP_APP_DISCOVERY_DESCRIPTOR,
        tools: MCP_TOOL_DEFINITIONS.map((t) => ({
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
  .delete('/mcp', () => {
    return new Response(null, {
      status: 204,
      headers: {
        'Cache-Control': 'no-store',
      },
    });
  })
  .post('/mcp', async (c) => {
    // If an explicit Authorization / auth header was provided, validate it immediately so
    // invalid/revoked Bearer tokens trigger HTTP 401 + RFC 9728 WWW-Authenticate discovery
    // even on initialize/tools/list/public methods.
    let preAuthenticatedPrincipal: AuthenticatedPrincipal | null = null;
    if (hasAuthHeader(c.req.raw.headers)) {
      const auth = await authenticateRequest(c);
      if (!auth.ok) {
        let rpcId: JsonRpcId = null;
        try {
          const bounded = await readBoundedRequestText(c);
          if (bounded.ok) {
            const maybeJson = JSON.parse(bounded.text) as unknown;
            if (maybeJson && typeof maybeJson === 'object' && !Array.isArray(maybeJson)) {
              const candidateId = (maybeJson as { id?: unknown }).id;
              if (
                typeof candidateId === 'string' ||
                typeof candidateId === 'number' ||
                candidateId === null
              ) {
                rpcId = candidateId;
              }
            }
          }
        } catch {
          // Body wasn't JSON or was empty; keep id: null and still emit 401 + WWW-Authenticate
        }
        return mcpUnauthorizedError(
          c,
          rpcId,
          auth.message,
          auth.code,
          auth.status === 403 ? 403 : 401,
        );
      }
      preAuthenticatedPrincipal = auth.principal;
    }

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

    const dispatch = (request: McpRequest) => dispatchSingleJsonRpc(c, request, preAuthenticatedPrincipal);
    const validateNotif = (notification: { readonly method: string; readonly params?: unknown }) =>
      validateStatelessMcpNotificationHeaders(c, notification);
    if (Array.isArray(rawJson)) {
      if (rawJson.length === 0) {
        return jsonRpcError(null, -32600, 'Invalid Request: batch array must not be empty.', 400);
      }
      const effectiveMaxBatchSize = preAuthenticatedPrincipal
        ? MAX_MCP_BATCH_SIZE
        : MAX_UNAUTH_MCP_BATCH_SIZE;
      if (rawJson.length > effectiveMaxBatchSize) {
        return jsonRpcError(
          null,
          -32600,
          `Invalid Request: batch size exceeds maximum of ${effectiveMaxBatchSize}.`,
          400,
        );
      }

      const batchResponses: unknown[] = [];
      let batchWwwAuthenticate: string | null = null;
      let nonNotificationCount = 0;
      let unauthorizedCount = 0;
      for (const item of rawJson) {
        const res = await dispatchMcpEnvelope(item, true, dispatch, validateNotif);
        if (res.status === 202) {
          continue;
        }
        nonNotificationCount++;
        if (res.status === 401) {
          unauthorizedCount++;
        }
        if (!batchWwwAuthenticate) {
          const wwwAuth = res.headers.get('www-authenticate');
          if (wwwAuth) {
            batchWwwAuthenticate = wwwAuth;
          }
        }
        batchResponses.push(await res.json());
      }

      if (batchResponses.length === 0) {
        return new Response(null, { status: 202 });
      }

      const batchStatus =
        nonNotificationCount > 0 && unauthorizedCount === nonNotificationCount ? 401 : 200;
      return new Response(JSON.stringify(batchResponses), {
        status: batchStatus,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          ...(batchWwwAuthenticate ? { 'WWW-Authenticate': batchWwwAuthenticate } : {}),
        },
      });
    }

    return dispatchMcpEnvelope(rawJson, false, dispatch, validateNotif);
  });
