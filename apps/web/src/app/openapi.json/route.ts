import { NextResponse } from 'next/server';
import {
  ALL_MODELS,
  PROVIDER_LIST,
  SEMANTIC_ALIASES,
  WIRESEAL_HEADERS,
} from '@wireseal/shared';
import { getPublicApiBaseUrl, getPublicAppUrl } from '@/lib/utils';

export async function GET() {
  const apiBase = getPublicApiBaseUrl();
  const appUrl = getPublicAppUrl();

  const spec = {
    openapi: '3.1.0',
    info: {
      title: 'Wireseal V2.5 Verified AI API Gateway',
      version: '2.5.0',
      description: `Zero-KYC, Zero-Operator-AI-Spend dual-protocol (OpenAI & Anthropic Messages) free AI API gateway serving ${ALL_MODELS.length} live-verified frontier models across ${PROVIDER_LIST.length} zero-card providers with continuous T1 Audited verification, Ed25519 signed receipts, and C2SP Merkle transparency logs.`,
      contact: { url: appUrl },
    },
    servers: [{ url: apiBase, description: 'Wireseal Global Edge Gateway' }],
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
      headers: {
        [WIRESEAL_HEADERS.RECEIPT_ID]: {
          description: 'Unique Wireseal cryptographic receipt identifier (rcpt_...).',
          schema: { type: 'string' },
        },
        [WIRESEAL_HEADERS.MODEL_REQUESTED]: {
          description: 'Exact model or alias requested by the caller.',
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
        [WIRESEAL_HEADERS.PROOF_TIER]: {
          description: 'Authenticity proof tier.',
          schema: { type: 'string', enum: ['T1-Audited', 'T2-Proven', 'T3-Attested'] },
        },
        [WIRESEAL_HEADERS.QUOTA_SOURCE]: {
          description: 'User-owned credential pool that fulfilled the request.',
          schema: {
            type: 'string',
            enum: ['oauth-openrouter', 'oauth-pollinations', 'byok'],
          },
        },
        [WIRESEAL_HEADERS.SIGNATURE]: {
          description:
            'Base64url Ed25519 signature over canonical receipt JSON (emitted on stream: false only).',
          schema: { type: 'string' },
        },
      },
    },
    paths: {
      '/v1/models': {
        get: {
          summary: `List all ${ALL_MODELS.length} live-verified free frontier models across ${PROVIDER_LIST.length} zero-card providers and ${SEMANTIC_ALIASES.length} semantic aliases`,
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
                      enum: [
                        ...ALL_MODELS.map((m) => m.id),
                        ...SEMANTIC_ALIASES.map((a) => a.id),
                      ],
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
      '/v1/messages': {
        post: {
          summary:
            'Anthropic Messages API compatible endpoint (drop-in for Claude Code & Anthropic SDKs)',
          security: [{ AnthropicApiKey: [] }],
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
                      enum: [
                        ...ALL_MODELS.map((m) => m.id),
                        ...SEMANTIC_ALIASES.map((a) => a.id),
                      ],
                    },
                    max_tokens: { type: 'integer' },
                    system: { type: 'string' },
                    messages: { type: 'array', items: { type: 'object' } },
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
      '/v1/transparency/checkpoint': {
        get: {
          summary: 'Latest C2SP signed-note Merkle transparency log checkpoint',
          responses: {
            '200': { description: 'C2SP tlog-checkpoint signed note.' },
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
