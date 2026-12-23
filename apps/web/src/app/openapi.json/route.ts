// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import {
  ALL_MODELS,
  PROVIDER_LIST,
  SEMANTIC_ALIASES,
  STARTER_COMBO_TEMPLATES,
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

  const spec = {
    openapi: '3.1.0',
    info: {
      title: 'Wireseal V4.1 Public Multimodal Gateway, MCP & Authenticity API',
      version: '4.1.0',
      description: `100% Truly $0.00 Recurring, Zero-Card, Zero-Operator-AI-Spend unified gateway (OpenAI Chat Completions, Responses, Anthropic Messages, Streamable HTTP MCP, Calibrated Decisions /v1/decisions, Images, TTS, STT, Embeddings, Rerank, OCR, 3D & Video) serving ${ALL_MODELS.length + MEDIA_MODELS.length} verified 2026 free models (${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} Multimodal & Decision, including ${DECISION_MODELS.length} Decision models) across ${PROVIDER_LIST.length} zero-card recurring providers with 1-Click OAuth (OpenRouter, BazaarLink, OrcaRouter, Kilo Gateway), Ed25519 receipts, C2SP Merkle transparency logs, Anti-StealC tool safety, Never-Stop Mode (wireseal/never-stop, :never-stop, X-Wireseal-Never-Stop), and HTTP 402/429 failover.`,
      contact: { url: appUrl },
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
          description: 'Wireseal API key for OpenAI-compatible endpoints.',
        },
        AnthropicApiKey: {
          type: 'apiKey',
          in: 'header',
          name: 'x-api-key',
          description: 'Wireseal API key for Anthropic Messages API / Claude Code compatibility.',
        },
      },
      parameters: {
        NeverStopHeader: {
          name: WIRESEAL_HEADERS.NEVER_STOP,
          in: 'header',
          required: false,
          description:
            'Opt in to Never-Stop Mode (`true` or `1`) so single-model requests expand into a deterministic 4-model distinct-provider peer chain on HTTP 402/429 (combinable with fail-closed :zdr).',
          schema: { type: 'string', enum: ['true', '1'] },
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
            'Base64url Ed25519 signature over canonical receipt JSON (emitted on stream: false only).',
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
      },
    },
    paths: {
      '/v1/models': {
        get: {
          summary: `List all ${ALL_MODELS.length + MEDIA_MODELS.length} live-verified free models (${ALL_MODELS.length} LLMs + ${MEDIA_MODELS.length} Multimodal & Decision) across ${PROVIDER_LIST.length} zero-card providers`,
          parameters: [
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
          parameters: [{ $ref: '#/components/parameters/NeverStopHeader' }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['model', 'messages'],
                  properties: {
                    model: {
                      type: 'string',
                      enum: modelEnum,
                      description:
                        'Canonical model ID, semantic alias (including wireseal/never-stop), comma-separated inline failover chain, or wireseal/combo/<slug>. Append :never-stop, :zdr, :fast, or :fallback modifiers.',
                    },
                    messages: { type: 'array', items: { type: 'object' } },
                    stream: { type: 'boolean', default: false },
                    temperature: { type: 'number' },
                    max_tokens: { type: 'integer' },
                    tools: { type: 'array', items: { type: 'object' } },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'JSON completion or text/event-stream SSE with X-Wireseal-* headers.',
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
          parameters: [{ $ref: '#/components/parameters/NeverStopHeader' }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['model', 'input'],
                  properties: {
                    model: {
                      type: 'string',
                      enum: modelEnum,
                      description:
                        'Canonical model ID, semantic alias (including wireseal/never-stop), comma-separated chain, or wireseal/combo/<slug> with optional :never-stop / :zdr / :fast / :fallback modifiers.',
                    },
                    input: { description: 'Prompt string or structured Responses input items.' },
                    instructions: { type: 'string' },
                    tools: { type: 'array', items: { type: 'object' } },
                    max_output_tokens: { type: 'integer' },
                    stream: { type: 'boolean', default: false },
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
          parameters: [{ $ref: '#/components/parameters/NeverStopHeader' }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['model', 'max_tokens', 'messages'],
                  properties: {
                    model: {
                      type: 'string',
                      enum: modelEnum,
                      description:
                        'Canonical model ID, semantic alias (including wireseal/never-stop), Claude alias, comma-separated chain, or wireseal/combo/<slug> with optional :never-stop / :zdr / :fast / :fallback modifiers.',
                    },
                    max_tokens: { type: 'integer' },
                    system: { type: 'string' },
                    messages: { type: 'array', items: { type: 'object' } },
                    tools: { type: 'array', items: { type: 'object' } },
                    stream: { type: 'boolean', default: false },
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
                    model: { type: 'string', enum: modelEnum },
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
      '/api/combos': {
        get: {
          summary: 'List authenticated user custom failover combos (wireseal/combo/<slug>)',
          responses: {
            '200': { description: 'User custom routing presets.' },
            '401': { description: 'Authentication required.' },
          },
        },
        post: {
          summary: 'Create a custom ordered failover combo (up to 8 steps, max 10 combos) and purge Edge KV',
          responses: {
            '201': { description: 'Created combo preset.' },
          },
        },
        put: {
          summary: 'Update an existing custom failover combo and purge Edge KV',
          responses: {
            '200': { description: 'Updated combo preset.' },
          },
        },
        delete: {
          summary: 'Delete a custom failover combo and purge Edge KV',
          responses: {
            '200': { description: 'Deleted combo preset.' },
          },
        },
      },
      '/api/credentials/balances': {
        get: {
          summary:
            'Fetch live OpenRouter free-tier quota status for the authenticated user (RAM-only decrypt, Cache-Control: no-store)',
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
          summary: `Unified 2026 Calibrated Decision / System One API across ${DECISION_MODELS.length} zero-card recurring models (Google AI Studio, OpenRouter, Cloudflare Clef, NVIDIA NIM)`,
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['questions'],
                  properties: {
                    model: {
                      type: 'string',
                      default: 'wireseal/decision',
                      enum: [...DECISION_MODELS.map((m) => m.id), 'wireseal/decision'],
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
          summary: 'OpenAI-compatible 2026 image generation & editing with Ed25519 receipt',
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
                      type: 'string',
                      enum: [
                        ...MEDIA_MODELS.filter((m) => m.modality === 'image').map((m) => m.id),
                        'wireseal/image',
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
            'OpenAI-compatible 2026 TTS (ElevenLabs v3, Cartesia Sonic 3.6, Gemini 3.8 Flash TTS, Fish Audio S3 Pro Free, Inworld TTS-2, Vaaya Kokoro 82M, Aura-2, Orpheus) with Ed25519 receipt',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'Binary audio/mpeg or audio/wav sealed with Ed25519 headers.' } },
        },
      },
      '/v1/audio/transcriptions': {
        post: {
          summary:
            'OpenAI Whisper-compatible 2026 STT (Google Gemini Transcribe 1, ElevenLabs Scribe v3, Cartesia Ink-2, Deepgram Nova-3, Whisper Large v3 Turbo)',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'JSON transcription sealed with Ed25519 headers.' } },
        },
      },
      '/v1/embeddings': {
        post: {
          summary: 'OpenAI-compatible 2026 text & multimodal embeddings with Ed25519 receipt',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'OpenAI embeddings list sealed with Ed25519 headers.' } },
        },
      },
      '/v1/rerank': {
        post: {
          summary:
            'Cross-encoder RAG reranking (Cohere Rerank v5.0 Pro/Fast, Nemotron 3.5 Rerank 8B, BAAI BGE Reranker Base v2)',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'Ranked document scores sealed with Ed25519 headers.' } },
        },
      },
      '/v1/ocr': {
        post: {
          summary: 'Structured 2026 document & table OCR (Nemotron OCR v2, Moondream 3.1, Typhoon OCR v1.5)',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'OCR text/layout JSON sealed with Ed25519 headers.' } },
        },
      },
      '/v1/3d/generations': {
        post: {
          summary: '2026 text/image-to-3D .glb mesh generation (Microsoft TRELLIS)',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'Binary .glb or task JSON sealed with Ed25519 headers.' } },
        },
      },
      '/v1/videos/generations': {
        post: {
          summary: '2026 world/physics video generation (NVIDIA Cosmos 3)',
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

  return NextResponse.json(spec, {
    headers: {
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
