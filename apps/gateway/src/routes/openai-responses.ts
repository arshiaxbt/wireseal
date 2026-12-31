// SPDX-License-Identifier: AGPL-3.0-only
import { resolvePresetPreflight } from '../lib/combos.js';
import {
  generateReceiptId,
  getAliasById,
  getModelById,
  isInlineModelChain,
  parseInlineModelChain,
  parseModelSlugModifiers,
  resolveModelOrAlias,
  sha256Hex,
  WIRESEAL_HEADERS,
  type WiresealErrorCode,
  type WiresealErrorContext,
} from '@wireseal/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { resolveReceiptStore, safeWaitUntil, type AppEnv } from '../env.js';
import {
  authenticateRequest,
  hasInferenceScope,
  incrementApiKeyUsageAsync,
  resolveAllUserProviderCredentials,
} from '../lib/auth.js';
import { readBoundedRequestText } from '../lib/body-limit.js';
import {
  compactNormalizedChatRequest,
  isCompactEnabled,
  type CompactionResult,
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
import { recordLiveTelemetryFailure } from '../lib/live-telemetry.js';
import {
  acquireQuotaLease,
  buildRateLimitHeadersFromInfo,
  DEFAULT_LEASE_TTL_MS,
  recordUserCompletedCall,
  releaseQuotaAndRecordCall,
  releaseQuotaLease,
} from '../lib/quota-do.js';
import { toProviderRateLimitSnapshot } from '../lib/rate-limit-headers.js';
import {
  buildCompatFallbackHeaders,
  buildWiresealHeaders,
  createReceiptHashingStream,
  createSignedWiresealReceipt,
  emitGatewayTelemetryAndObservability,
  parseReceiptPersistSampleRate,
  persistReceiptIfRequested,
  reportReceiptPersistence,
  shouldPersistReceiptForRequest,
  settleCancelledInference,
} from '../lib/receipt-stream.js';
import {
  createUnmaskingOpenAiSseStream,
  isRedactEnabled,
  parseRedactMode,
  redactNormalizedChatRequest,
  unmaskOpenAiCompletion,
  type RedactionSession,
} from '../lib/redact-shield.js';
import {
  applyMidStreamFailureCooldown,
  computeSessionAffinityKey,
  executeRoutedInference,
  isNeverStopHeaderEnabled,
  isWiresealModelAllowedByPrincipal,
  parseProviderRoutingPreferences,
  planRouteExecution,
  RouteResolutionError,
} from '../lib/router.js';
import { translateOpenAiSse } from '../lib/openai-sse.js';
import { getSigningKeyMaterial, SigningKeyUnavailableError } from '../lib/signing.js';
import {
  enforceStructuredOutput,
  extractJsonSchemaSpec,
  type StructuredOutputHeaderStatus,
} from '../lib/structured-output.js';
import {
  createSafeEgressOpenAiSseStream,
  extractDeclaredToolNamesFromOpenAi,
  extractDeclaredToolSchemasFromOpenAi,
  inspectOpenAiCompletionToolCalls,
  toolPolicyError,
  type ToolChatRequest,
} from '../lib/tool-safety.js';
import {
  ClientAbortedError,
  extractCachedReadTokens,
  isTokenCount,
  quotaTokenCount,
  isToolSearchToolType,
  SecurityPolicyError,
  UpstreamHttpError,
  type NormalizedCacheControl,
  type NormalizedContentPart,
  type NormalizedMessage,
  type NormalizedToolDefinition,
  type OpenAiChatCompletion,
  type ReasoningEffort,
} from '../lib/upstreams/index.js';
import {
  applyLiveWebSearchGrounding,
  encodeWebCitationsHeader,
  isOnlineAllowedWithZdr,
  isOnlineEnabled,
  type WebSearchGroundingOutcome,
} from '../lib/web-search.js';

const ResponsesContentPartSchema = z
  .object({
    type: z.string().min(1),
    text: z.string().nullable().optional(),
    image_url: z
      .union([
        z.string(),
        z
          .object({
            url: z.string(),
            detail: z.enum(['auto', 'low', 'high']).nullable().optional(),
          })
          .passthrough(),
      ])
      .nullable()
      .optional(),
    input_audio: z
      .object({ data: z.string().min(1), format: z.string().min(1) })
      .passthrough()
      .nullable()
      .optional(),
    video_url: z
      .union([z.string(), z.object({ url: z.string().min(1) }).passthrough()])
      .nullable()
      .optional(),
    cache_control: z.unknown().optional(),
  })
  .passthrough();

const ResponsesInputItemSchema = z
  .object({
    type: z.string().nullable().optional(),
    role: z.enum(['system', 'developer', 'user', 'assistant', 'tool']).nullable().optional(),
    content: z.union([z.string(), z.array(ResponsesContentPartSchema), z.null()]).optional(),
    call_id: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
    arguments: z.string().nullable().optional(),
    output: z
      .union([
        z.string(),
        z.array(
          z.union([
            z.string(),
            ResponsesContentPartSchema,
            z.record(z.string(), z.unknown()),
          ]),
        ),
        z.record(z.string(), z.unknown()),
        z.null(),
      ])
      .optional(),
  })
  .passthrough();

const ResponsesNonFunctionToolSchema = z
  .object({
    type: z.string().min(1),
  })
  .passthrough()
  .refine((t) => t.type !== 'function', {
    message: 'Function tool must specify name or function.name',
  });

const ResponsesToolSchema = z.union([
  // Responses API flat function tool format
  z
    .object({
      type: z.literal('function'),
      name: z.string().min(1),
      description: z.string().nullable().optional(),
      parameters: z.record(z.string(), z.unknown()).nullable().optional(),
      strict: z.boolean().nullable().optional(),
      defer_loading: z.boolean().nullable().optional(),
      cache_control: z.unknown().optional(),
    })
    .passthrough(),
  // Chat Completions nested function tool format (accepted seamlessly)
  z
    .object({
      type: z.literal('function'),
      function: z
        .object({
          name: z.string().min(1),
          description: z.string().nullable().optional(),
          parameters: z.record(z.string(), z.unknown()).nullable().optional(),
          strict: z.boolean().nullable().optional(),
          defer_loading: z.boolean().nullable().optional(),
        })
        .passthrough(),
      defer_loading: z.boolean().nullable().optional(),
      cache_control: z.unknown().optional(),
    })
    .passthrough(),
  // Built-in / server non-function Responses API tools (`tool_search`, `web_search`, `mcp`, `local_shell`, `apply_patch`, `custom`, etc.)
  ResponsesNonFunctionToolSchema,
]);

const OpenAiResponsesRequestSchema = z
  .object({
    model: z.string().min(1).max(512),
    input: z.union([z.string(), z.array(ResponsesInputItemSchema).min(1)]),
    instructions: z.string().nullable().optional(),
    previous_response_id: z.string().nullable().optional(),
    tools: z.array(ResponsesToolSchema).nullable().optional(),
    tool_choice: z.unknown().optional(),
    max_output_tokens: z.number().int().positive().nullable().optional(),
    max_tokens: z.number().int().positive().nullable().optional(),
    temperature: z.number().min(0).max(2).nullable().optional(),
    top_p: z.number().min(0).max(1).nullable().optional(),
    reasoning: z
      .object({
        effort: z.string().nullable().optional(),
        summary: z.string().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    text: z
      .object({
        format: z.record(z.string(), z.unknown()).nullable().optional(),
        verbosity: z.string().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    stream: z.boolean().nullable().optional().default(false),
    user: z.string().nullable().optional(),
    safety_identifier: z.string().min(1).max(256).nullable().optional(),
    prompt_cache_key: z.string().min(1).max(256).nullable().optional(),
    provider: z.unknown().optional(),
    metadata: z.record(z.string(), z.unknown()).nullable().optional(),
    parallel_tool_calls: z.boolean().nullable().optional(),
    store: z.boolean().nullable().optional(),
    truncation: z.string().nullable().optional(),
    include: z.array(z.string()).nullable().optional(),
  })
  .passthrough();

type OpenAiResponsesRequest = z.infer<typeof OpenAiResponsesRequestSchema>;

function normalizeReasoningEffort(raw: string | null | undefined): ReasoningEffort | undefined {
  if (!raw) return undefined;
  const val = raw.trim().toLowerCase();
  if (val === 'minimal' || val === 'low') return 'low';
  if (val === 'medium' || val === 'med' || val === 'default') return 'medium';
  if (val === 'high' || val === 'max' || val === 'xhigh') return 'high';
  return undefined;
}

function extractReasoningDetails(details: unknown): string {
  if (!Array.isArray(details) || details.length === 0) return '';
  const parts: string[] = [];
  for (const item of details) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (obj.type === 'reasoning.encrypted') continue;
    if (typeof obj.text === 'string' && obj.text.length > 0) {
      parts.push(obj.text);
    } else if (typeof obj.summary === 'string' && obj.summary.length > 0) {
      parts.push(obj.summary);
    } else if (typeof obj.content === 'string' && obj.content.length > 0) {
      parts.push(obj.content);
    }
  }
  return parts.join('');
}

function mapResponsesToolChoice(raw: unknown, hasTools: boolean): unknown {
  if (raw === undefined || raw === null) return undefined;
  if (!hasTools) return undefined;
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (lower === 'auto' || lower === 'none' || lower === 'required') {
      return lower;
    }
    return undefined;
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if (obj.type === 'function') {
      if (typeof obj.name === 'string' && obj.name.trim().length > 0) {
        return {
          type: 'function',
          function: { name: obj.name.trim() },
        };
      }
      if (
        obj.function &&
        typeof obj.function === 'object' &&
        !Array.isArray(obj.function) &&
        typeof (obj.function as { name?: unknown }).name === 'string'
      ) {
        const fnName = (obj.function as { name: string }).name.trim();
        if (fnName.length > 0) {
          return {
            type: 'function',
            function: { name: fnName },
          };
        }
      }
    }
    // Non-function Responses API tool_choice (e.g. web_search, mcp, allowed_tools) -> skip cleanly
    return undefined;
  }
  return undefined;
}

function mapResponsesTextFormatToResponseFormat(
  text: OpenAiResponsesRequest['text'],
): Record<string, unknown> | undefined {
  const fmt = text?.format;
  if (!fmt || typeof fmt !== 'object' || Array.isArray(fmt)) return undefined;
  const type = typeof fmt.type === 'string' ? fmt.type.trim().toLowerCase() : '';
  if (type === 'json_object') {
    return { type: 'json_object' };
  }
  if (type === 'json_schema') {
    if (
      fmt.json_schema &&
      typeof fmt.json_schema === 'object' &&
      !Array.isArray(fmt.json_schema)
    ) {
      return {
        type: 'json_schema',
        json_schema: fmt.json_schema,
      };
    }
    const schema =
      fmt.schema && typeof fmt.schema === 'object' && !Array.isArray(fmt.schema)
        ? fmt.schema
        : undefined;
    if (!schema) return undefined;
    const name =
      typeof fmt.name === 'string' && fmt.name.trim().length > 0
        ? fmt.name.trim()
        : 'response_schema';
    return {
      type: 'json_schema',
      json_schema: {
        name,
        schema,
        ...(typeof fmt.description === 'string' && fmt.description.length > 0
          ? { description: fmt.description }
          : {}),
        ...(typeof fmt.strict === 'boolean' ? { strict: fmt.strict } : {}),
      },
    };
  }
  return undefined;
}

function serializeFunctionCallOutput(
  output: z.infer<typeof ResponsesInputItemSchema>['output'],
): { readonly text: string; readonly trailingImages: readonly NormalizedContentPart[] } {
  if (output === undefined || output === null) {
    return { text: '', trailingImages: [] };
  }
  if (typeof output === 'string') {
    return { text: output, trailingImages: [] };
  }
  if (Array.isArray(output)) {
    const textParts: string[] = [];
    const trailingImages: NormalizedContentPart[] = [];
    for (const part of output) {
      if (typeof part === 'string') {
        textParts.push(part);
      } else if (part && typeof part === 'object') {
        const obj = part as Record<string, unknown>;
        if (
          (obj.type === 'input_text' || obj.type === 'text' || obj.type === 'output_text') &&
          typeof obj.text === 'string'
        ) {
          textParts.push(obj.text);
        } else if ((obj.type === 'input_image' || obj.type === 'image_url') && obj.image_url) {
          if (typeof obj.image_url === 'string') {
            trailingImages.push({ type: 'image_url', image_url: { url: obj.image_url } });
          } else if (
            typeof obj.image_url === 'object' &&
            obj.image_url !== null &&
            typeof (obj.image_url as { url?: unknown }).url === 'string'
          ) {
            const img = obj.image_url as { url: string; detail?: 'auto' | 'low' | 'high' | null };
            trailingImages.push({
              type: 'image_url',
              image_url: {
                url: img.url,
                ...(img.detail ? { detail: img.detail } : {}),
              },
            });
          }
        } else if (typeof obj.text === 'string') {
          textParts.push(obj.text);
        } else {
          textParts.push(JSON.stringify(obj));
        }
      }
    }
    const text =
      textParts.length > 0
        ? textParts.join('\n')
        : trailingImages.length > 0
          ? '[Image attached in follow-up user message]'
          : '';
    return { text, trailingImages };
  }
  return { text: JSON.stringify(output), trailingImages: [] };
}

function extractResponsesCacheControl(raw: unknown): NormalizedCacheControl | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.type !== 'string' || obj.type.trim().length === 0) {
    return undefined;
  }
  const normalized: Record<string, unknown> = {
    type: obj.type.trim(),
  };
  if (typeof obj.ttl === 'string' && obj.ttl.trim().length > 0) {
    normalized.ttl = obj.ttl.trim();
  }
  return normalized as NormalizedCacheControl;
}

function responsesToNormalizedChatRequest(req: OpenAiResponsesRequest): ToolChatRequest {
  const messages: NormalizedMessage[] = [];

  if (req.instructions && req.instructions.trim().length > 0) {
    messages.push({ role: 'system', content: req.instructions });
  }

  if (typeof req.input === 'string') {
    messages.push({ role: 'user', content: req.input });
  } else {
    let calls: Array<NonNullable<NormalizedMessage['tool_calls']>[number]> = [];
    const pendingToolImages: NormalizedContentPart[] = [];
    const flushPendingToolImages = (): void => {
      if (pendingToolImages.length === 0) return;
      messages.push({ role: 'user', content: [...pendingToolImages] });
      pendingToolImages.length = 0;
    };

    for (const item of req.input) {
      if (item.type === 'reasoning' || item.type === 'item_reference') {
        continue;
      }

      if (item.type === 'function_call_output') {
        const serialized = serializeFunctionCallOutput(item.output);
        messages.push({
          role: 'tool',
          ...(item.call_id ? { tool_call_id: item.call_id } : {}),
          content: serialized.text,
        });
        if (serialized.trailingImages.length > 0) {
          pendingToolImages.push(...serialized.trailingImages);
        }
        continue;
      }

      flushPendingToolImages();

      if (item.type === 'function_call' && item.name) {
        const prev = messages[messages.length - 1];
        // Coalesce function_call onto ANY immediately preceding assistant message (whether text+tool_calls or consecutive function_calls)
        const canCoalesce = Boolean(prev && prev.role === 'assistant');
        if (!canCoalesce || prev?.tool_calls !== calls) {
          calls = canCoalesce && prev?.tool_calls ? [...prev.tool_calls] : [];
          if (canCoalesce && prev) messages[messages.length - 1] = { ...prev, tool_calls: calls };
          else messages.push({ role: 'assistant', content: null, tool_calls: calls });
        }
        const toolCall = {
          id: item.call_id || `call_${messages.length}_${calls.length}`,
          type: 'function' as const,
          function: {
            name: item.name,
            arguments: item.arguments ?? '{}',
          },
        };
        calls.push(toolCall);
        continue;
      }

      const role = item.role ?? 'user';
      if (typeof item.content === 'string') {
        messages.push({ role, content: item.content });
      } else if (Array.isArray(item.content)) {
        const parts: NormalizedContentPart[] = [];
        for (const p of item.content) {
          const cc = extractResponsesCacheControl(p.cache_control);
          if (
            (p.type === 'input_text' || p.type === 'text' || p.type === 'output_text') &&
            typeof p.text === 'string'
          ) {
            parts.push({ type: 'text', text: p.text, ...(cc ? { cache_control: cc } : {}) });
          } else if ((p.type === 'input_image' || p.type === 'image_url') && p.image_url) {
            if (typeof p.image_url === 'string') {
              parts.push({
                type: 'image_url',
                image_url: { url: p.image_url },
                ...(cc ? { cache_control: cc } : {}),
              });
            } else {
              parts.push({
                type: 'image_url',
                image_url: {
                  url: p.image_url.url,
                  ...(p.image_url.detail ? { detail: p.image_url.detail } : {}),
                },
                ...(cc ? { cache_control: cc } : {}),
              });
            }
          } else if (p.type === 'input_audio' && p.input_audio) {
            parts.push({ type: 'input_audio', input_audio: p.input_audio });
          } else if (p.type === 'video_url' && p.video_url) {
            const url = typeof p.video_url === 'string' ? p.video_url : p.video_url.url;
            parts.push({ type: 'video_url', video_url: { url } });
          }
        }
        if (parts.length === 1 && parts[0]!.type === 'text' && parts[0]!.cache_control === undefined) {
          messages.push({ role, content: parts[0]!.text });
        } else if (parts.length > 0) {
          messages.push({ role, content: parts });
        }
      }
    }
    flushPendingToolImages();
  }

  if (messages.length === 0) {
    messages.push({ role: 'user', content: '' });
  }

  const tools: NormalizedToolDefinition[] = [];
  for (const t of req.tools ?? []) {
    if (isToolSearchToolType(t.type)) {
      const rec = t as Record<string, unknown>;
      const cc = extractResponsesCacheControl(rec.cache_control);
      const { cache_control: _rawCc, ...rest } = rec;
      tools.push({
        ...rest,
        type: String(rec.type),
        ...(cc ? { cache_control: cc } : {}),
      });
      continue;
    }
    if (t.type !== 'function') {
      // Safely skip other built-in/server Responses tools (web_search, mcp, local_shell, apply_patch, custom, etc.)
      continue;
    }
    const cc = extractResponsesCacheControl((t as { cache_control?: unknown }).cache_control);
    if ('function' in t && t.function && typeof t.function === 'object') {
      const fn = t.function as {
        name: string;
        description?: string | null;
        parameters?: Record<string, unknown> | null;
        strict?: boolean | null;
        defer_loading?: boolean | null;
      };
      const deferLoading =
        typeof (t as { defer_loading?: unknown }).defer_loading === 'boolean'
          ? (t as { defer_loading: boolean }).defer_loading
          : typeof fn.defer_loading === 'boolean'
            ? fn.defer_loading
            : undefined;
      tools.push({
        type: 'function',
        function: {
          name: fn.name,
          ...(fn.description ? { description: fn.description } : {}),
          ...(fn.parameters ? { parameters: fn.parameters } : {}),
          ...(typeof fn.strict === 'boolean' ? { strict: fn.strict } : {}),
        },
        ...(deferLoading !== undefined ? { defer_loading: deferLoading } : {}),
        ...(cc ? { cache_control: cc } : {}),
      });
    } else if ('name' in t && typeof t.name === 'string' && t.name.length > 0) {
      const flat = t as {
        name: string;
        description?: string | null;
        parameters?: Record<string, unknown> | null;
        strict?: boolean | null;
        defer_loading?: boolean | null;
      };
      tools.push({
        type: 'function',
        function: {
          name: flat.name,
          ...(flat.description ? { description: flat.description } : {}),
          ...(flat.parameters ? { parameters: flat.parameters } : {}),
          ...(typeof flat.strict === 'boolean' ? { strict: flat.strict } : {}),
        },
        ...(typeof flat.defer_loading === 'boolean' ? { defer_loading: flat.defer_loading } : {}),
        ...(cc ? { cache_control: cc } : {}),
      });
    }
  }

  const maxTokens = req.max_output_tokens ?? req.max_tokens ?? undefined;
  const reasoningEffort = normalizeReasoningEffort(req.reasoning?.effort);
  const mappedToolChoice = mapResponsesToolChoice(req.tool_choice, tools.length > 0);
  const responseFormat = mapResponsesTextFormatToResponseFormat(req.text);

  return {
    model: req.model,
    messages,
    stream: req.stream ?? false,
    ...(req.temperature != null ? { temperature: req.temperature } : {}),
    ...(req.top_p != null ? { top_p: req.top_p } : {}),
    ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
    ...(tools.length > 0 ? { tools } : {}),
    ...(req.parallel_tool_calls != null ? { parallel_tool_calls: req.parallel_tool_calls } : {}),
    ...(mappedToolChoice !== undefined ? { tool_choice: mappedToolChoice } : {}),
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
    ...(responseFormat ? { response_format: responseFormat } : {}),
    ...(req.user ? { user: req.user } : {}),
    ...(req.safety_identifier ? { safety_identifier: req.safety_identifier } : {}),
    ...(req.prompt_cache_key ? { prompt_cache_key: req.prompt_cache_key } : {}),
  };
}

function mapFinishReasonToResponseStatus(finishReason: string | null | undefined): {
  readonly status: 'completed' | 'incomplete';
  readonly incomplete_details: {
    readonly reason: 'max_output_tokens' | 'content_filter' | 'upstream_eof';
  } | null;
} {
  if (finishReason === 'length') {
    return { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } };
  }
  if (finishReason === 'content_filter') {
    return { status: 'incomplete', incomplete_details: { reason: 'content_filter' } };
  }
  if (!finishReason) {
    return { status: 'incomplete', incomplete_details: { reason: 'upstream_eof' } };
  }
  return { status: 'completed', incomplete_details: null };
}

function openAiCompletionToResponsesPayload(
  completion: OpenAiChatCompletion,
  servedModelId: string,
  responseId: string,
): Record<string, unknown> {
  const choice = completion.choices?.find((c, i) => (c.index ?? i) === 0);
  const { status, incomplete_details } = mapFinishReasonToResponseStatus(choice?.finish_reason);
  const message = choice?.message;
  const output: Array<Record<string, unknown>> = [];

  const msgWithDetails = message as
    | (typeof message & { readonly reasoning_details?: unknown })
    | undefined;
  const reasoningText =
    message?.reasoning_content ||
    message?.reasoning ||
    extractReasoningDetails(msgWithDetails?.reasoning_details);
  if (typeof reasoningText === 'string' && reasoningText.length > 0) {
    output.push({
      id: `rs_${responseId.slice(5)}`,
      type: 'reasoning',
      status,
      summary: [{ type: 'summary_text', text: reasoningText }],
    });
  }

  const normalizedToolCalls =
    Array.isArray(message?.tool_calls) && message.tool_calls.length > 0
      ? message.tool_calls
      : message?.function_call && typeof message.function_call.name === 'string'
        ? [
            {
              id: `call_${responseId.slice(5)}_0`,
              type: 'function' as const,
              function: {
                name: message.function_call.name,
                arguments:
                  typeof message.function_call.arguments === 'string'
                    ? message.function_call.arguments
                    : '{}',
              },
            },
          ]
        : [];

  const outputText = typeof message?.content === 'string' ? message.content : '';
  if (outputText.length > 0 || normalizedToolCalls.length === 0) {
    output.push({
      id: `msg_${responseId.slice(5)}`,
      type: 'message',
      status,
      role: 'assistant',
      content: [
        {
          type: 'output_text',
          text: outputText,
          annotations: [],
        },
      ],
    });
  }

  for (const tc of normalizedToolCalls) {
    output.push({
      id: `fc_${tc.id}`,
      type: 'function_call',
      status,
      call_id: tc.id,
      name: tc.function.name,
      arguments: status === 'completed' ? tc.function.arguments || '{}' : tc.function.arguments,
    });
  }

  const inputTokens = completion.usage?.prompt_tokens ?? 0;
  const outputTokens = completion.usage?.completion_tokens ?? 0;
  const cachedTokens = extractCachedReadTokens(completion.usage);

  return {
    id: responseId,
    object: 'response',
    created_at: completion.created,
    status,
    incomplete_details,
    model: servedModelId,
    output,
    output_text: outputText,
    usage: {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      total_tokens: Math.max(completion.usage?.total_tokens ?? 0, inputTokens + outputTokens),
      ...(cachedTokens > 0 ? { input_tokens_details: { cached_tokens: cachedTokens } } : {}),
    },
  };
}

interface OpenAiDeltaChunk {
  readonly id?: string;
  readonly error?: {
    readonly type?: string;
    readonly code?: string;
    readonly message?: string;
    readonly blocked_tools?: readonly string[];
    readonly receipt_id?: string;
  };
  readonly choices?: ReadonlyArray<{
    readonly index?: number;
    readonly delta?: {
      readonly content?: string | null;
      readonly reasoning_content?: string | null;
      readonly reasoning?: string | null;
      readonly reasoning_details?: unknown;
      readonly function_call?: {
        readonly name?: string;
        readonly arguments?: string;
      };
      readonly tool_calls?: ReadonlyArray<{
        readonly index?: number;
        readonly id?: string;
        readonly function?: {
          readonly name?: string;
          readonly arguments?: string;
        };
      }>;
    };
    readonly finish_reason?: string | null;
  }>;
  readonly usage?: {
    readonly prompt_tokens?: number;
    readonly completion_tokens?: number;
    readonly total_tokens?: number;
  };
}

/**
 * Translates an OpenAI Chat Completions SSE stream into OpenAI Responses API SSE events:
 * `response.created`, `response.in_progress`, reasoning events (`response.reasoning_summary_*`),
 * `response.output_item.added`, `response.content_part.added`, `response.output_text.delta`,
 * `response.function_call_arguments.delta`, `.done` lifecycle events, and `response.completed` /
 * `response.incomplete`, followed by `data: [DONE]`.
 */
function createOpenAiToResponsesSseStream(
  source: ReadableStream<Uint8Array>,
  servedModelId: string,
  responseId: string,
  createdAtSec: number,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();

  let createdEmitted = false;
  let reasoningItemAdded = false;
  let reasoningItemClosed = false;
  let messageItemAdded = false;
  let fullReasoning = '';
  let fullText = '';
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let cachedTokens = 0;
  let lastFinishReason: string | null = null;
  const reasoningItemId = `rs_${responseId.slice(5)}`;
  const msgItemId = `msg_${responseId.slice(5)}`;
  const toolCalls = new Map<
    number,
    {
      id: string;
      callId: string;
      name: string;
      arguments: string;
      outputIndex: number;
      addedEmitted: boolean;
    }
  >();
  let nextOutputIndex = 0;
  let reasoningOutputIndex = 0;
  let messageOutputIndex = 0;
  let completedReasoningItemRef: Record<string, unknown> | null = null;

  let sequence = 0;
  function emitSse(
    controller: TransformStreamDefaultController<Uint8Array>,
    event: string,
    payload: Record<string, unknown>,
  ): void {
    controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify({ ...payload, sequence_number: sequence++ })}\n\n`));
  }

  function ensureCreated(controller: TransformStreamDefaultController<Uint8Array>): void {
    if (createdEmitted) return;
    createdEmitted = true;
    const baseResponse = {
      id: responseId,
      object: 'response',
      created_at: createdAtSec,
      status: 'in_progress',
      model: servedModelId,
      output: [],
    };
    emitSse(controller, 'response.created', {
      type: 'response.created',
      response: baseResponse,
    });
    emitSse(controller, 'response.in_progress', {
      type: 'response.in_progress',
      response: baseResponse,
    });
  }

  function ensureReasoningItem(controller: TransformStreamDefaultController<Uint8Array>): void {
    ensureCreated(controller);
    if (reasoningItemAdded) return;
    reasoningItemAdded = true;
    reasoningOutputIndex = nextOutputIndex++;
    emitSse(controller, 'response.output_item.added', {
      type: 'response.output_item.added',
      output_index: reasoningOutputIndex,
      item: {
        id: reasoningItemId,
        type: 'reasoning',
        status: 'in_progress',
        summary: [],
      },
    });
    emitSse(controller, 'response.reasoning_summary_part.added', {
      type: 'response.reasoning_summary_part.added',
      item_id: reasoningItemId,
      output_index: reasoningOutputIndex,
      summary_index: 0,
      part: {
        type: 'summary_text',
        text: '',
      },
    });
  }

  function closeReasoningItemIfOpen(
    controller: TransformStreamDefaultController<Uint8Array>,
    status = 'completed',
  ): void {
    if (!reasoningItemAdded || reasoningItemClosed) return;
    reasoningItemClosed = true;
    const summaryPart = { type: 'summary_text', text: fullReasoning };
    const completedReasoningItem = {
      id: reasoningItemId,
      type: 'reasoning',
      status,
      summary: [summaryPart],
    };
    emitSse(controller, 'response.reasoning_summary_text.done', {
      type: 'response.reasoning_summary_text.done',
      item_id: reasoningItemId,
      output_index: reasoningOutputIndex,
      summary_index: 0,
      text: fullReasoning,
    });
    emitSse(controller, 'response.reasoning_summary_part.done', {
      type: 'response.reasoning_summary_part.done',
      item_id: reasoningItemId,
      output_index: reasoningOutputIndex,
      summary_index: 0,
      part: summaryPart,
    });
    emitSse(controller, 'response.output_item.done', {
      type: 'response.output_item.done',
      output_index: reasoningOutputIndex,
      item: completedReasoningItem,
    });
    completedReasoningItemRef = completedReasoningItem;
  }

  function ensureMessageItem(controller: TransformStreamDefaultController<Uint8Array>): void {
    ensureCreated(controller);
    closeReasoningItemIfOpen(controller);
    if (messageItemAdded) return;
    messageItemAdded = true;
    messageOutputIndex = nextOutputIndex++;
    emitSse(controller, 'response.output_item.added', {
      type: 'response.output_item.added',
      output_index: messageOutputIndex,
      item: {
        id: msgItemId,
        type: 'message',
        status: 'in_progress',
        role: 'assistant',
        content: [],
      },
    });
    emitSse(controller, 'response.content_part.added', {
      type: 'response.content_part.added',
      item_id: msgItemId,
      output_index: messageOutputIndex,
      content_index: 0,
      part: { type: 'output_text', text: '', annotations: [] },
    });
  }

  function finalize(controller: TransformStreamDefaultController<Uint8Array>, sawDone: boolean): void {
    const { status, incomplete_details } = mapFinishReasonToResponseStatus(
      lastFinishReason ?? (sawDone ? 'stop' : null),
    );
    ensureCreated(controller);
    closeReasoningItemIfOpen(controller, status);

    const indexedOutputItems: Array<{ readonly outputIndex: number; readonly item: Record<string, unknown> }> = [];
    if (completedReasoningItemRef) {
      indexedOutputItems.push({
        outputIndex: reasoningOutputIndex,
        item: { ...completedReasoningItemRef, status },
      });
    }

    if (messageItemAdded) {
      const completedPart = { type: 'output_text', text: fullText, annotations: [] };
      const completedMessageItem = {
        id: msgItemId,
        type: 'message',
        status,
        role: 'assistant',
        content: [completedPart],
      };
      emitSse(controller, 'response.output_text.done', {
        type: 'response.output_text.done',
        item_id: msgItemId,
        output_index: messageOutputIndex,
        content_index: 0,
        text: fullText,
      });
      emitSse(controller, 'response.content_part.done', {
        type: 'response.content_part.done',
        item_id: msgItemId,
        output_index: messageOutputIndex,
        content_index: 0,
        part: completedPart,
      });
      emitSse(controller, 'response.output_item.done', {
        type: 'response.output_item.done',
        output_index: messageOutputIndex,
        item: completedMessageItem,
      });
      indexedOutputItems.push({
        outputIndex: messageOutputIndex,
        item: completedMessageItem,
      });
    }

    const orderedTools = Array.from(toolCalls.values()).sort(
      (a, b) => a.outputIndex - b.outputIndex,
    );
    for (const tc of orderedTools) {
      const resolvedName = tc.name || 'tool';
      if (status === 'completed' && !tc.arguments) tc.arguments = '{}';
      if (!tc.addedEmitted) {
        tc.addedEmitted = true;
        emitSse(controller, 'response.output_item.added', {
          type: 'response.output_item.added',
          output_index: tc.outputIndex,
          item: {
            id: tc.id,
            type: 'function_call',
            status: 'in_progress',
            call_id: tc.callId,
            name: resolvedName,
            arguments: '',
          },
        });
      }
      const completedToolItem = {
        id: tc.id,
        type: 'function_call',
        status,
        call_id: tc.callId,
        name: resolvedName,
        arguments: tc.arguments,
      };
      emitSse(controller, 'response.function_call_arguments.done', {
        type: 'response.function_call_arguments.done',
        item_id: tc.id,
        output_index: tc.outputIndex,
        name: resolvedName,
        arguments: tc.arguments,
      });
      emitSse(controller, 'response.output_item.done', {
        type: 'response.output_item.done',
        output_index: tc.outputIndex,
        item: completedToolItem,
      });
      indexedOutputItems.push({
        outputIndex: tc.outputIndex,
        item: completedToolItem,
      });
    }

    const outputItems = indexedOutputItems
      .sort((a, b) => a.outputIndex - b.outputIndex)
      .map((entry) => entry.item);

    const terminalEvent = status === 'incomplete' ? 'response.incomplete' : 'response.completed';

    emitSse(controller, terminalEvent, {
      type: terminalEvent,
      response: {
        id: responseId,
        object: 'response',
        created_at: createdAtSec,
        status,
        incomplete_details,
        model: servedModelId,
        output: outputItems,
        output_text: fullText,
        usage: {
          input_tokens: inputTokens,
          output_tokens: outputTokens,
          total_tokens: Math.max(totalTokens, inputTokens + outputTokens),
          input_tokens_details: { cached_tokens: cachedTokens },
        },
      },
    });
    controller.enqueue(encoder.encode('data: [DONE]\n\n'));
  }

  function processChunk(
    controller: TransformStreamDefaultController<Uint8Array>,
    chunk: OpenAiDeltaChunk,
  ): void {
    if (chunk.error) {
      ensureCreated(controller);
      emitSse(controller, 'error', {
        type: 'error',
        error: chunk.error,
      });
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      return;
    }

    if (chunk.usage) {
      cachedTokens = Math.max(cachedTokens, extractCachedReadTokens(chunk.usage));
      const { prompt_tokens, completion_tokens, total_tokens } = chunk.usage;
      if (isTokenCount(prompt_tokens) && prompt_tokens) inputTokens = prompt_tokens;
      if (isTokenCount(completion_tokens) && completion_tokens) outputTokens = completion_tokens;
      if (isTokenCount(total_tokens) && total_tokens) totalTokens = total_tokens;
    }

    ensureCreated(controller);
    const choice = chunk.choices?.find((c, i) => (c.index ?? i) === 0);
    if (choice?.finish_reason) {
      lastFinishReason = choice.finish_reason;
    }
    const delta = choice?.delta;
    if (!delta) return;

    const reasoningDelta =
      delta.reasoning_content ||
      delta.reasoning ||
      extractReasoningDetails(delta.reasoning_details);
    if (typeof reasoningDelta === 'string' && reasoningDelta.length > 0 && !reasoningItemClosed) {
      ensureReasoningItem(controller);
      fullReasoning += reasoningDelta;
      emitSse(controller, 'response.reasoning_summary_text.delta', {
        type: 'response.reasoning_summary_text.delta',
        item_id: reasoningItemId,
        output_index: reasoningOutputIndex,
        summary_index: 0,
        delta: reasoningDelta,
      });
    }

    if (typeof delta.content === 'string' && delta.content.length > 0) {
      ensureMessageItem(controller);
      fullText += delta.content;
      emitSse(controller, 'response.output_text.delta', {
        type: 'response.output_text.delta',
        item_id: msgItemId,
        output_index: messageOutputIndex,
        content_index: 0,
        delta: delta.content,
      });
    }

    const effectiveDeltaToolCalls =
      Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0
        ? delta.tool_calls
        : delta.function_call
          ? [
              {
                index: 0,
                function: {
                  ...(typeof delta.function_call.name === 'string'
                    ? { name: delta.function_call.name }
                    : {}),
                  ...(typeof delta.function_call.arguments === 'string'
                    ? { arguments: delta.function_call.arguments }
                    : {}),
                },
              },
            ]
          : undefined;

    if (effectiveDeltaToolCalls && effectiveDeltaToolCalls.length > 0) {
      closeReasoningItemIfOpen(controller);
      for (const tc of effectiveDeltaToolCalls) {
        const idx = tc.index ?? 0;
        let existing = toolCalls.get(idx);
        if (!existing) {
          const callId = tc.id || `call_${idx}`;
          const itemId = `fc_${callId}`;
          const outIdx = nextOutputIndex++;
          existing = {
            id: itemId,
            callId,
            name: tc.function?.name ?? '',
            arguments: '',
            outputIndex: outIdx,
            addedEmitted: false,
          };
          toolCalls.set(idx, existing);
        } else {
          if (!existing.addedEmitted && tc.id && existing.callId === `call_${idx}`) {
            existing.callId = tc.id;
            existing.id = `fc_${tc.id}`;
          }
          if (typeof tc.function?.name === 'string' && tc.function.name.length > 0) {
            // Concatenate chunked tool names cleanly before item opens / args arrive;
            // duplicate full declared names are already stripped upstream by safe-egress
            if (!existing.addedEmitted && existing.arguments.length === 0) {
              existing.name += tc.function.name;
            }
          }
        }

        if (typeof tc.function?.arguments === 'string' && tc.function.arguments.length > 0) {
          if (!existing.addedEmitted) {
            existing.addedEmitted = true;
            emitSse(controller, 'response.output_item.added', {
              type: 'response.output_item.added',
              output_index: existing.outputIndex,
              item: {
                id: existing.id,
                type: 'function_call',
                status: 'in_progress',
                call_id: existing.callId,
                name: existing.name || 'tool',
                arguments: '',
              },
            });
          }
          existing.arguments += tc.function.arguments;
          emitSse(controller, 'response.function_call_arguments.delta', {
            type: 'response.function_call_arguments.delta',
            item_id: existing.id,
            output_index: existing.outputIndex,
            delta: tc.function.arguments,
          });
        }
      }
    }
  }

  return translateOpenAiSse(source, processChunk, finalize);
}

function estimateTokens(rawBody: string, maxTokens?: number): number {
  const promptEst = Math.ceil(rawBody.length / 4);
  const completionEst = Math.min(maxTokens ?? 1024, 8192);
  return Math.max(64, promptEst + completionEst);
}

function responsesError(
  status: number,
  type: string,
  code: string,
  message: string,
  retryAfterSeconds?: number | null,
  extraHeaders?: Record<string, string>,
  extraErrorFields?: Record<string, unknown>,
): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  };
  const retryAfter =
    retryAfterSeconds !== undefined && retryAfterSeconds !== null
      ? Math.max(1, Math.ceil(retryAfterSeconds))
      : undefined;
  if (retryAfter !== undefined) {
    headers['Retry-After'] = String(retryAfter);
  }
  return new Response(
    JSON.stringify({
      error: {
        message,
        type,
        code,
        ...(retryAfter !== undefined ? { retry_after: retryAfter } : {}),
        ...extraErrorFields,
      },
    }),
    { status, headers },
  );
}

export const openaiResponsesRoute = new Hono<AppEnv>().post('/v1/responses', async (c) => {
  const runtime = c.get('runtime');
  const startedAtMs = runtime.now();

  const auth = await authenticateRequest(c);
  if (!auth.ok) {
    return responsesError(auth.status, 'authentication_error', auth.code, auth.message);
  }
  if (!hasInferenceScope(auth.principal)) {
    return responsesError(
      403,
      'permission_error',
      'insufficient_scope',
      'This OAuth token is restricted to read-only scope (mcp:read) and cannot invoke inference endpoints.',
    );
  }

  const rawBodyResult = await readBoundedRequestText(c);
  if (!rawBodyResult.ok && rawBodyResult.reason === 'too_large') {
    return responsesError(
      413,
      'invalid_request_error',
      'payload_too_large',
      'Request body exceeds the 8 MB maximum size limit.',
    );
  }

  let rawBodyText: string;
  let parsedJson: unknown;
  try {
    if (!rawBodyResult.ok) {
      throw new Error('Failed to read request body');
    }
    rawBodyText = rawBodyResult.text;
    parsedJson = JSON.parse(rawBodyText) as unknown;
  } catch {
    return responsesError(400, 'invalid_request_error', 'invalid_json', 'Request body must be valid JSON.');
  }

  const validated = OpenAiResponsesRequestSchema.safeParse(parsedJson);
  if (!validated.success) {
    return responsesError(
      400,
      'invalid_request_error',
      'invalid_request_schema',
      validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  }

  const reqData = validated.data;
  if (
    typeof reqData.previous_response_id === 'string' &&
    reqData.previous_response_id.trim().length > 0
  ) {
    return responsesError(
      400,
      'invalid_request_error',
      'previous_response_id_unsupported',
      'Wireseal Gateway is stateless and does not persist prior response state for previous_response_id. Pass the full conversation history in the `input` array instead.',
    );
  }
  const kadoWebSearch = c.req.header('x-kado-web-search')?.trim() || undefined;
  const baseNormalizedRequest = responsesToNormalizedChatRequest(reqData);
  let normalizedRequest = kadoWebSearch
    ? { ...baseNormalizedRequest, kado_web_search: kadoWebSearch }
    : baseNormalizedRequest;
  const declaredTools = extractDeclaredToolNamesFromOpenAi(normalizedRequest.tools);
  const declaredToolSchemas = extractDeclaredToolSchemasFromOpenAi(normalizedRequest.tools);
  const allowFallback =
    c.req.header(WIRESEAL_HEADERS.ALLOW_FALLBACK)?.trim().toLowerCase() === 'true';
  const neverStop = isNeverStopHeaderEnabled(c.req.header(WIRESEAL_HEADERS.NEVER_STOP));

  const parsedSlug = parseModelSlugModifiers(reqData.model);
  const parsedInline = isInlineModelChain(reqData.model)
    ? parseInlineModelChain(reqData.model)
    : null;
  const effectiveModifiers = {
    zdr: parsedSlug.modifiers.zdr || Boolean(parsedInline?.modifiers.zdr),
    redact: parsedSlug.modifiers.redact || Boolean(parsedInline?.modifiers.redact),
    compact: parsedSlug.modifiers.compact || Boolean(parsedInline?.modifiers.compact),
    online: parsedSlug.modifiers.online || Boolean(parsedInline?.modifiers.online),
    cache: parsedSlug.modifiers.cache || Boolean(parsedInline?.modifiers.cache),
  };
  const [preflight, featureFlags] = await Promise.all([
    resolvePresetPreflight({
      baseModelId: parsedSlug.baseModelId,
      comboSlug: parsedInline ? null : parsedSlug.comboSlug,
      isPlayground: auth.principal.isPlayground,
      zdrRequired: auth.principal.zdrOnly || effectiveModifiers.zdr,
      userId: auth.principal.userId,
      env: c.env,
      nowMs: runtime.now(),
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
      runtimeResolver: runtime.resolveUserCombos,
    }),
    getRequestFlags(c, auth.principal.userId),
  ]);
  if (preflight.error !== undefined) {
    return responsesError(404, 'invalid_request_error', 'combo_not_found', preflight.error);
  }
  const { effectiveZdrOnly, resolveUserCombos, revision } = preflight;
  const providerPrefs = parseProviderRoutingPreferences(reqData.provider, c.req.raw.headers);
  const preferNativeJsonSchema = extractJsonSchemaSpec(normalizedRequest.response_format) !== null;

  if (!parsedInline && !parsedSlug.comboSlug && !getAliasById(parsedSlug.baseModelId)) {
    const directModel = getModelById(parsedSlug.baseModelId);
    if (directModel && !isWiresealModelAllowedByPrincipal(auth.principal, directModel)) {
      return responsesError(
        403,
        'permission_error',
        'model_not_allowed_for_key',
        `API key scope does not permit model "${directModel.id}".`,
      );
    }
  }

  const onlineActive = isOnlineEnabled({
    headers: c.req.raw.headers,
    modifiers: effectiveModifiers,
  });
  const keyLocksZdr = auth.principal.zdrOnly === true;
  if (
    onlineActive &&
    effectiveZdrOnly &&
    (keyLocksZdr || !isOnlineAllowedWithZdr(c.req.raw.headers))
  ) {
    return responsesError(
      422,
      'invalid_request_error',
      'zdr_online_conflict',
      keyLocksZdr
        ? 'Live web search (:online / X-Wireseal-Online) is prohibited for ZDR-locked API keys and cannot be overridden with X-Wireseal-Allow-Online-With-Zdr.'
        : 'Live web search (:online / X-Wireseal-Online) conflicts with Zero-Data-Retention (:zdr). Pass X-Wireseal-Allow-Online-With-Zdr: true to explicitly override.',
    );
  }

  let redactSession: RedactionSession | null = null;
  if (
    isRedactEnabled({
      headers: c.req.raw.headers,
      modifiers: effectiveModifiers,
      principal: auth.principal,
    })
  ) {
    const redactMode = parseRedactMode(c.req.raw.headers);
    const redacted = redactNormalizedChatRequest(normalizedRequest, redactMode);
    normalizedRequest = redacted.request;
    redactSession = redacted.session;
  }

  let compactionStats: CompactionResult | null = null;
  if (
    isCompactEnabled({
      headers: c.req.raw.headers,
      modifiers: effectiveModifiers,
      principal: auth.principal,
    })
  ) {
    const compacted = compactNormalizedChatRequest(normalizedRequest);
    normalizedRequest = compacted.request;
    compactionStats = compacted.stats;
  }

  const requestSha256Promise = sha256Hex(rawBodyText);

  const cacheDecision = resolveEdgeCacheDecision({
    headers: c.req.raw.headers,
    modifiers: effectiveModifiers,
    principal: auth.principal,
    temperature: normalizedRequest.temperature,
    zdrOnly: effectiveZdrOnly,
    stream: normalizedRequest.stream,
    redactActive: redactSession?.active === true,
    redactedCount: redactSession?.redactedCount ?? 0,
    onlineActive,
  });
  const disableFallbacksByPref = providerPrefs?.allow_fallbacks === false;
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
      userId: auth.principal.userId,
      endpoint: '/v1/responses',
      canonicalModel: parsedSlug.baseModelId,
      providerPrefs,
      scopeKey: buildPrincipalCacheScopeKey(auth.principal),
      routingPosture: {
        allowFallback: effectiveAllowFallback,
        neverStop: effectiveNeverStop,
        fast: effectiveFast,
        ...(parsedInline ? { inlineChain: parsedInline.modelIds } : {}),
        ...(parsedSlug.comboSlug ? { comboSlug: parsedSlug.comboSlug } : {}),
      },
      ...(auth.principal.statelessProviderKey
        ? { statelessProviderKey: auth.principal.statelessProviderKey }
        : {}),
      normalizedBody: {
        ...normalizedRequest,
        model: parsedSlug.baseModelId,
        ...(revision ? { combo: revision } : {}),
      },
    });
    const parsedHit = parseCachedLlmReply(
      await readEdgeResponseCache(edgeCacheUrl, runtime.now(), featureFlags.killedProviders, c.req.raw.signal),
      {
        protocol: 'responses', pinnedModel: canonicalPinnedModelId, providerPrefs,
        requireStructured: preferNativeJsonSchema,
        declaredTools, declaredToolSchemas, parallelToolCalls: baseNormalizedRequest.parallel_tool_calls,
      },
    );
    if (parsedHit && isWiresealModelAllowedByPrincipal(auth.principal, parsedHit.model)) {
      const cachedHit = parsedHit.entry;
      const hitQuota = await acquireQuotaLease(c.env, {
        userId: auth.principal.userId,
        ...(auth.principal.apiKeyId ? { apiKeyId: auth.principal.apiKeyId } : {}),
        modelId: cachedHit.modelServed,
        estimatedTokens: 0,
        ttlMs: 10_000,
        quotaSource: cachedHit.quotaSource,
        nowMs: runtime.now(),
        limits: {
          ...(auth.principal.rateLimitRpm !== undefined ? { rpm: auth.principal.rateLimitRpm } : {}),
          ...(auth.principal.rateLimitRpd !== undefined ? { rpd: auth.principal.rateLimitRpd } : {}),
          ...(auth.principal.rateLimitTpd !== undefined ? { tpd: auth.principal.rateLimitTpd } : {}),
        },
      });
      if (!hitQuota.allowed) {
        const hitQuotaCtx: WiresealErrorContext = {
          code: hitQuota.reason as WiresealErrorCode,
          limitType:
            hitQuota.reason === 'user_rpm_exceeded'
              ? 'rpm'
              : hitQuota.reason === 'user_rpd_exceeded' || hitQuota.reason === 'global_rpd_exceeded'
                ? 'rpd'
                : 'tpd',
          suggestedModifiers: [':never-stop'],
        };
        return responsesError(
          429,
          'rate_limit_error',
          hitQuota.reason,
          `Quota exceeded (${hitQuota.reason}). Retry after ${hitQuota.retryAfterSeconds}s.`,
          hitQuota.retryAfterSeconds,
          buildRateLimitHeadersFromInfo(hitQuota.rateLimit),
          { wireseal: hitQuotaCtx },
        );
      }

      const receiptId = generateReceiptId();
      const [requestSha256, responseSha256] = await Promise.all([
        requestSha256Promise,
        sha256Hex(cachedHit.bodyText),
      ]);
      const latencyMs = Math.max(0, runtime.now() - startedAtMs);
      const cachedToolSafety = cachedHit.toolCallSafety ?? 'no-tools';
      let signedReceipt;
      try {
        signedReceipt = await createSignedWiresealReceipt({
          env: c.env,
          receiptId,
          modelRequested: reqData.model,
          modelServed: cachedHit.modelServed,
          upstreamProvider: cachedHit.upstreamProvider,
          upstreamRequestId: 'edge-cache-hit',
          proofTier: cachedHit.proofTier,
          quotaSource: cachedHit.quotaSource,
          stream: false,
          requestSha256,
          responseSha256,
          promptTokens: cachedHit.promptTokens,
          completionTokens: cachedHit.completionTokens,
          ttftMs: latencyMs,
          latencyMs,
          issuedAtIso: new Date(runtime.now()).toISOString(),
          toolCallSafety: cachedToolSafety,
          zdrEnforced: false,
          failoverCount: 0,
          attemptedProviders: [cachedHit.upstreamProvider],
        });
      } catch (err) {
        safeWaitUntil(
          c,
          releaseQuotaLease(c.env, {
            userId: auth.principal.userId,
            leaseId: hitQuota.leaseId,
            actualTokens: 0,
          }),
        );
        if (err instanceof SigningKeyUnavailableError) {
          return responsesError(503, 'server_error', 'signing_key_unavailable', err.message);
        }
        throw err;
      }

      const hitShouldPersist = shouldPersistReceiptForRequest({
        headers: c.req.raw.headers,
        isPlayground: auth.principal.isPlayground,
        isLiveProof: auth.principal.isLiveProof,
        receiptId: signedReceipt.receiptId,
        sampleRate: parseReceiptPersistSampleRate(c.env.RECEIPT_PERSIST_SAMPLE_RATE),
      });
      const hitReceiptStore = resolveReceiptStore(c.env, runtime.receiptStore);

      const wiresealHeaders = buildWiresealHeaders({
        receiptId: signedReceipt.receiptId,
        modelRequested: signedReceipt.modelRequested,
        modelServed: signedReceipt.modelServed,
        upstreamProvider: signedReceipt.upstreamProvider,
        upstreamRequestId: signedReceipt.upstreamRequestId,
        proofTier: signedReceipt.proofTier,
        quotaSource: signedReceipt.quotaSource,
        failoverCount: 0,
        attemptedProviders: [cachedHit.upstreamProvider],
        zdrEnforced: false,
        toolCallSafety: cachedToolSafety,
        cacheStatus: 'HIT',
        compatFallbacks: cachedHit.compatFallbacks,
        ...(cachedHit.structuredOutput ? { structuredOutput: cachedHit.structuredOutput } : {}),
        rateLimit: hitQuota.rateLimit,
        ...(redactSession ? { redactedCount: redactSession.redactedCount } : {}),
        ...(compactionStats
          ? {
              compactedChars: compactionStats.compactedChars,
              compactedRatio: compactionStats.compactedRatio,
            }
          : {}),
        persistence: await reportReceiptPersistence({
          headers: c.req.raw.headers,
          shouldPersist: hitShouldPersist,
          receiptStore: hitReceiptStore,
          receipt: signedReceipt,
          onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
        }),
        signature: signedReceipt.signature,
      });

      safeWaitUntil(
        c,
        Promise.allSettled([
          releaseQuotaAndRecordCall(c.env, {
            userId: auth.principal.userId,
            leaseId: hitQuota.leaseId,
            actualTokens: 0,
            modelId: cachedHit.modelServed,
            modelRequested: reqData.model,
            provider: cachedHit.upstreamProvider,
            promptTokens: cachedHit.promptTokens ?? 0,
            completionTokens: cachedHit.completionTokens ?? 0,
            cacheHit: true,
            status: 200,
            latencyMs,
            apiKeyId: auth.principal.apiKeyId,
            redactedCount: redactSession?.redactedCount ?? 0,
            receiptId: signedReceipt.receiptId,
            nowMs: runtime.now(),
          }),
          incrementApiKeyUsageAsync({
            env: c.env,
            apiKeyId: auth.principal.apiKeyId,
            userId: auth.principal.userId,
            nowMs: runtime.now(),
            onApiKeyUsed: runtime.onApiKeyUsed,
          }),
        ]),
      );

      return new Response(cachedHit.bodyText, {
        status: 200,
        headers: {
          'Content-Type': cachedHit.contentType,
          'Cache-Control': 'no-store',
          ...wiresealHeaders,
        },
      });
    }
  }

  const sessionKey = await computeSessionAffinityKey({
    userId: auth.principal.userId,
    sessionIdHeader: c.req.header(WIRESEAL_HEADERS.SESSION_ID),
    messages: normalizedRequest.messages,
  });

  const estimatedTokens = estimateTokens(rawBodyText, normalizedRequest.max_tokens);
  const preQuotaSource =
    auth.principal.isPlayground && !auth.principal.statelessProviderKey
      ? ('sandbox' as const)
      : (auth.principal.statelessProviderAuth ?? ('byok' as const));

  let plan;
  try {
    plan = await planRouteExecution({
      featureFlags,
      requestedModel: reqData.model,
      allowFallback,
      neverStop,
      principal: auth.principal,
      env: c.env,
      fetchImpl: runtime.fetchImpl,
      nowMs: runtime.now(),
      providerPrefs,
      sessionKey,
      preferNativeJsonSchema,
      complexityInput: {
        messages: normalizedRequest.messages,
        ...(normalizedRequest.tools ? { tools: normalizedRequest.tools } : {}),
        ...(normalizedRequest.reasoning_effort
          ? { reasoningEffort: normalizedRequest.reasoning_effort }
          : {}),
      },
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
      quotaInput: {
        userId: auth.principal.userId,
        ...(auth.principal.apiKeyId ? { apiKeyId: auth.principal.apiKeyId } : {}),
        estimatedTokens,
        ttlMs: DEFAULT_LEASE_TTL_MS,
        quotaSource: preQuotaSource,
        nowMs: runtime.now(),
        limits: {
          ...(auth.principal.rateLimitRpm !== undefined ? { rpm: auth.principal.rateLimitRpm } : {}),
          ...(auth.principal.rateLimitRpd !== undefined ? { rpd: auth.principal.rateLimitRpd } : {}),
          ...(auth.principal.rateLimitTpd !== undefined ? { tpd: auth.principal.rateLimitTpd } : {}),
        },
      },
      resolveProviderCredential: runtime.resolveProviderCredential,
      resolveUserCredentials: runtime.resolveUserCredentials,
      resolveUserCombos,
    });
  } catch (err) {
    if (err instanceof RouteResolutionError) {
      const errType =
        err.status === 404 || err.status === 422
          ? 'invalid_request_error'
          : err.status === 401
            ? 'authentication_error'
            : err.status === 403
              ? 'permission_error'
              : err.status === 429
                ? 'rate_limit_error'
                : 'service_unavailable_error';
      return responsesError(
        err.status,
        errType,
        err.code,
        err.message,
        err.retryAfterSeconds,
        err.rateLimit
          ? {
              ...buildRateLimitHeadersFromInfo(err.rateLimit),
              ...(err.status === 429 ? { 'RateLimit-Remaining': '0' } : {}),
            }
          : undefined,
        err.wireseal ? { wireseal: err.wireseal } : undefined,
      );
    }
    throw err;
  }

  const lease = plan.quotaLease!;
  const requestSha256 = await requestSha256Promise;
  const receiptId = generateReceiptId();
  const responseId = `resp_${receiptId.slice(5)}`;
  const shouldPersist = shouldPersistReceiptForRequest({
    headers: c.req.raw.headers,
    isPlayground: auth.principal.isPlayground,
    isLiveProof: auth.principal.isLiveProof,
    receiptId,
    sampleRate: parseReceiptPersistSampleRate(c.env.RECEIPT_PERSIST_SAMPLE_RATE),
  });
  const receiptStore = resolveReceiptStore(c.env, runtime.receiptStore);

  let webSearchOutcome: WebSearchGroundingOutcome | null = null;
  let routed;
  try {
    await getSigningKeyMaterial(c.env);
    if (onlineActive) {
      let byokSearchKeys: { tavily?: string; openalex?: string } | undefined;
      if (!plan.zdrOnly && !auth.principal.isPlayground) {
        const creds = await resolveAllUserProviderCredentials({
          principal: auth.principal,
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
      userId: auth.principal.userId,
      sessionKey,
      signal: c.req.raw.signal,
      sleepImpl: runtime.sleepImpl,
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
    });
  } catch (err) {
    safeWaitUntil(
      c,
      releaseQuotaLease(c.env, {
        userId: auth.principal.userId,
        leaseId: lease.leaseId,
        actualTokens: 0,
      }),
    );

    if (err instanceof SigningKeyUnavailableError) {
      return responsesError(503, 'server_error', 'signing_key_unavailable', err.message);
    }
    if (err instanceof ClientAbortedError) {
      return new Response(null, { status: 499 });
    }
    if (err instanceof SecurityPolicyError) {
      return responsesError(403, 'security_policy_error', err.code, err.message);
    }
    if (err instanceof UpstreamHttpError) {
      const rlHeaders = plan.quotaLease?.rateLimit
        ? {
            ...buildRateLimitHeadersFromInfo(plan.quotaLease.rateLimit),
            ...(err.status === 429 ? { 'RateLimit-Remaining': '0' } : {}),
            ...(err.retryAfterSeconds
              ? { 'RateLimit-Reset': String(Math.max(1, Math.ceil(err.retryAfterSeconds))) }
              : {}),
          }
        : undefined;
      return responsesError(
        err.status,
        err.status === 429 ? 'rate_limit_error' : 'upstream_error',
        err.code,
        err.message,
        err.retryAfterSeconds,
        { ...rlHeaders, ...buildCompatFallbackHeaders(err.compatFallbacks) },
        err.wireseal ? { wireseal: err.wireseal } : undefined,
      );
    }
    if (err instanceof RouteResolutionError) {
      const effectiveRateLimit = err.rateLimit ?? plan.quotaLease?.rateLimit;
      const rlHeaders = effectiveRateLimit
        ? {
            ...buildRateLimitHeadersFromInfo(effectiveRateLimit),
            ...(err.status === 429 ? { 'RateLimit-Remaining': '0' } : {}),
            ...(err.retryAfterSeconds
              ? { 'RateLimit-Reset': String(Math.max(1, Math.ceil(err.retryAfterSeconds))) }
              : {}),
          }
        : undefined;
      return responsesError(
        err.status,
        err.status === 429 ? 'rate_limit_error' : 'service_unavailable_error',
        err.code,
        err.message,
        err.retryAfterSeconds,
        rlHeaders,
        err.wireseal ? { wireseal: err.wireseal } : undefined,
      );
    }
    throw err;
  }

  const webCitationsHeader = webSearchOutcome?.active
    ? encodeWebCitationsHeader(webSearchOutcome.sources)
    : undefined;

  // === Non-Streaming Response ===
  if (!routed.upstream.stream) {
    let structuredOutputStatus: StructuredOutputHeaderStatus | null = null;
    let processedCompletion = routed.upstream.completion;
    let compatFallbacks = routed.upstream.compatFallbacks;
    let finalUpstreamModelReturned = routed.upstream.upstreamModelReturned;
    let finalUpstreamRequestId = routed.upstream.upstreamRequestId;
    let finalSilentSwapDetected = routed.upstream.silentSwapDetected;
    let finalRateLimitHints = routed.upstream.rateLimitHints;
    let finalRateLimitObservedAtMs = routed.upstream.rateLimitObservedAtMs;
    if (preferNativeJsonSchema) {
      const enforced = await enforceStructuredOutput({
        completion: processedCompletion,
        compatFallbacks,
        schemaRetrySpent: routed.upstream.schemaRetrySpent,
        deadlineAtMs: routed.deadlineAtMs,
        responseFormat: normalizedRequest.response_format,
        provider: routed.candidate.route.provider,
        request: { ...normalizedRequest, zdrRequired: plan.zdrOnly },
        candidate: routed.candidate,
        env: c.env,
        fetchImpl: runtime.fetchImpl,
        nowMs: runtime.now(),
        now: runtime.now,
        userId: auth.principal.userId,
        signal: c.req.raw.signal,
        onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
        upstreamModelReturned: finalUpstreamModelReturned,
        upstreamRequestId: finalUpstreamRequestId,
        silentSwapDetected: finalSilentSwapDetected,
        ...(finalRateLimitHints ? { rateLimitHints: finalRateLimitHints } : {}),
        ...(finalRateLimitObservedAtMs !== undefined
          ? { rateLimitObservedAtMs: finalRateLimitObservedAtMs }
          : {}),
      });
      processedCompletion = enforced.completion;
      compatFallbacks = enforced.compatFallbacks;
      structuredOutputStatus = enforced.status;
      finalUpstreamModelReturned = enforced.upstreamModelReturned;
      finalUpstreamRequestId = enforced.upstreamRequestId;
      finalSilentSwapDetected = enforced.silentSwapDetected;
      finalRateLimitHints = enforced.rateLimitHints;
      finalRateLimitObservedAtMs = enforced.rateLimitObservedAtMs;
    }

    processedCompletion = unmaskOpenAiCompletion(processedCompletion, redactSession);

    const upstreamRateLimit = toProviderRateLimitSnapshot(
      routed.candidate.route.provider,
      finalRateLimitHints,
      finalRateLimitObservedAtMs ?? finalRateLimitHints?.observedAtMs ?? runtime.now(),
    );

    const toolInspection = inspectOpenAiCompletionToolCalls(
      processedCompletion,
      declaredTools,
      declaredToolSchemas,
    );
    const policyError = toolPolicyError(toolInspection, baseNormalizedRequest.parallel_tool_calls, receiptId);
    const isBlockedToolCall = policyError !== null;
    const responseBodyText = JSON.stringify(
      policyError
        ? { error: { type: 'security_policy_error', ...policyError } }
        : openAiCompletionToResponsesPayload(processedCompletion, routed.servedModelId, responseId),
    );
    const responseSha256 = await sha256Hex(responseBodyText);
    const latencyMs = Math.max(0, runtime.now() - startedAtMs);
    const attemptTtftMs = Math.max(
      0,
      runtime.now() - (routed.attemptStartedAtMs ?? routed.upstream.attemptStartedAtMs ?? startedAtMs),
    );
    const promptTokens = processedCompletion.usage?.prompt_tokens ?? null;
    const completionTokens = processedCompletion.usage?.completion_tokens ?? null;
    const cacheReadTokens = extractCachedReadTokens(processedCompletion.usage);
    const actualTokens = quotaTokenCount(
      promptTokens, completionTokens,
      processedCompletion.usage?.total_tokens, rawBodyText.length + responseBodyText.length,
    );

    if (c.req.raw.signal.aborted) {
      safeWaitUntil(c, settleCancelledInference(c.env, auth.principal, routed, {
        protocol: 'openai-responses',
        leaseId: lease.leaseId, actualTokens, upstreamRateLimit, nowMs: runtime.now(),
        promptTokens, completionTokens, ttftMs: attemptTtftMs, latencyMs,
      }));
      return new Response(null, { status: 499 });
    }

    let signedReceipt;
    try {
      signedReceipt = await createSignedWiresealReceipt({
        env: c.env,
        receiptId,
        modelRequested: routed.requestedModelId,
        modelServed: routed.servedModelId,
        upstreamProvider: routed.candidate.route.provider,
        upstreamRequestId: finalUpstreamRequestId,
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
        upstreamModelReturned: finalUpstreamModelReturned,
        silentSwapDetected: finalSilentSwapDetected,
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
          userId: auth.principal.userId,
          leaseId: lease.leaseId,
          actualTokens,
          ...(upstreamRateLimit ? { upstreamRateLimit } : {}),
          nowMs: runtime.now(),
        }),
      );
      if (err instanceof SigningKeyUnavailableError) {
        return responsesError(503, 'server_error', 'signing_key_unavailable', err.message);
      }
      throw err;
    }

    const cacheHeaderStatus = cacheDecision.active
      ? ('MISS' as const)
      : cacheDecision.emitHeader
        ? ('BYPASS' as const)
        : undefined;

    const isIncident =
      isBlockedToolCall ||
      toolInspection.status === 'malformed-json' ||
      finalSilentSwapDetected;

    const wiresealHeaders = buildWiresealHeaders({
      receiptId: signedReceipt.receiptId,
      modelRequested: signedReceipt.modelRequested,
      modelServed: signedReceipt.modelServed,
      upstreamProvider: signedReceipt.upstreamProvider,
      upstreamRequestId: signedReceipt.upstreamRequestId,
      proofTier: signedReceipt.proofTier,
      quotaSource: signedReceipt.quotaSource,
      failoverCount: routed.failoverCount,
      ...(routed.failoverCount > 0 && routed.failoverReason
        ? { failoverReason: routed.failoverReason }
        : {}),
      attemptedProviders: routed.attemptedProviders,
      zdrEnforced: plan.zdrOnly,
      toolCallSafety: toolInspection.status,
      silentSwapDetected: finalSilentSwapDetected,
      rateLimit: lease.rateLimit,
      ...(routed.routeTier ? { routeTier: routed.routeTier } : {}),
      ...(routed.routeReason ? { routeReason: routed.routeReason } : {}),
      ...(routed.queuedMs > 0 ? { queuedMs: routed.queuedMs } : {}),
      hedgeDelayMs: routed.hedgeDelayMs,
      ...(routed.neverStop ? { neverStopActive: true } : {}),
      ...(cacheHeaderStatus ? { cacheStatus: cacheHeaderStatus } : {}),
      ...(cacheReadTokens > 0 ? { cacheReadTokens } : {}),
      ...(redactSession ? { redactedCount: redactSession.redactedCount } : {}),
      ...(compactionStats
        ? {
            compactedChars: compactionStats.compactedChars,
            compactedRatio: compactionStats.compactedRatio,
          }
        : {}),
      ...(webSearchOutcome?.active
        ? {
            webSearchActive: true,
            webSearchSources: webSearchOutcome.sources.length,
            ...(webCitationsHeader ? { webSearchCitations: webCitationsHeader } : {}),
          }
        : {}),
      ...(structuredOutputStatus ? { structuredOutput: structuredOutputStatus } : {}),
      compatFallbacks,
      persistence: await reportReceiptPersistence({
        headers: c.req.raw.headers,
        shouldPersist: shouldPersist || isIncident,
        receiptStore: receiptStore,
        receipt: signedReceipt,
        onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
      }),
      signature: signedReceipt.signature,
    });

    if (cacheDecision.active && edgeCacheUrl && !isIncident && structuredOutputStatus !== 'failed' &&
          (!preferNativeJsonSchema || structuredOutputStatus)) {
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
            toolCallSafety: toolInspection.status,
            ...(structuredOutputStatus ? { structuredOutput: structuredOutputStatus } : {}),
            compatFallbacks,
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
          userId: auth.principal.userId,
          leaseId: lease.leaseId,
          actualTokens,
          modelId: routed.servedModelId,
          modelRequested: routed.requestedModelId,
          provider: routed.candidate.route.provider,
          promptTokens: promptTokens ?? 0,
          completionTokens: completionTokens ?? 0,
          cachedTokens: cacheReadTokens,
          cacheHit: false,
          status: isBlockedToolCall ? 502 : 200,
          latencyMs,
          failoversDodged: routed.failoverCount,
          apiKeyId: auth.principal.apiKeyId,
          redactedCount: redactSession?.redactedCount ?? 0,
          webSearchSources: webSearchOutcome?.sources.length ?? 0,
          receiptId: signedReceipt.receiptId,
          ...(upstreamRateLimit ? { upstreamRateLimit } : {}),
          nowMs: runtime.now(),
        }),
        incrementApiKeyUsageAsync({
          env: c.env,
          apiKeyId: auth.principal.apiKeyId,
          userId: auth.principal.userId,
          nowMs: runtime.now(),
          onApiKeyUsed: runtime.onApiKeyUsed,
        }),
      ]).then(() =>
        emitGatewayTelemetryAndObservability({
          env: c.env,
          fetchImpl: runtime.userOutboundFetchImpl ?? runtime.fetchImpl,
          nowMs: runtime.now(),
          receiptId: signedReceipt.receiptId,
          userId: auth.principal.userId,
          protocol: 'openai-responses',
          modelRequested: signedReceipt.modelRequested,
          modelServed: signedReceipt.modelServed,
          upstreamProvider: signedReceipt.upstreamProvider,
          quotaSource: signedReceipt.quotaSource,
          stream: false,
          status: isIncident ? 502 : 200,
          promptTokens: promptTokens ?? 0,
          completionTokens: completionTokens ?? 0,
          ...(cacheReadTokens > 0 ? { cacheReadInputTokens: cacheReadTokens } : {}),
          ...(processedCompletion.choices[0]?.finish_reason
            ? { finishReason: processedCompletion.choices[0].finish_reason }
            : {}),
          ttftMs: attemptTtftMs,
          latencyMs,
          failoverCount: routed.failoverCount,
          zdrEnforced: plan.zdrOnly,
          redactedCount: redactSession?.redactedCount ?? 0,
          cacheStatus: cacheHeaderStatus,
          skipLiveObservation: !routed.upstream.stream && routed.upstream.silentSwapDetected,
          silentSwapDetected: signedReceipt.silentSwapDetected === true,
          toolCallBlocked: isBlockedToolCall,
        }),
      ),
    );

    return new Response(responseBodyText, {
      status: isBlockedToolCall ? 502 : 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...wiresealHeaders,
      },
    });
  }

  // === Streaming SSE Response ===
  const upstreamStream = routed.upstream;
  const streamUpstreamRateLimit = toProviderRateLimitSnapshot(
    routed.candidate.route.provider,
    upstreamStream.rateLimitHints,
    upstreamStream.rateLimitObservedAtMs ??
      upstreamStream.rateLimitHints?.observedAtMs ??
      runtime.now(),
  );
  try {
    await getSigningKeyMaterial(c.env);
  } catch (err) {
    void upstreamStream.body.cancel(err).catch(() => {});
    safeWaitUntil(
      c,
      releaseQuotaLease(c.env, {
        userId: auth.principal.userId,
        leaseId: lease.leaseId,
        actualTokens: 0,
        ...(streamUpstreamRateLimit ? { upstreamRateLimit: streamUpstreamRateLimit } : {}),
        nowMs: runtime.now(),
      }),
    );
    if (err instanceof SigningKeyUnavailableError) {
      return responsesError(503, 'server_error', 'signing_key_unavailable', err.message);
    }
    throw err;
  }

  const safeEgress = createSafeEgressOpenAiSseStream({
    protocol: 'openai-responses',
    source: upstreamStream.body,
    parallelToolCalls: baseNormalizedRequest.parallel_tool_calls,
    declaredTools,
    declaredToolSchemas,
    receiptId,
    upstreamModelRequested: upstreamStream.upstreamModelRequested,
    canonicalModelId: routed.servedModelId,
    rawModelOverridePromise: upstreamStream.rawModelPromise,
    errorContext: {
      provider: routed.candidate.route.provider,
      ...(plan.requiredProviders ? { requiredProviders: plan.requiredProviders } : {}),
      ...(plan.connectedProviders ? { connectedProviders: plan.connectedProviders } : {}),
      nowMs: runtime.now,
    },
  });

  const unmaskedOpenAiStream = createUnmaskingOpenAiSseStream(
    safeEgress.readable,
    redactSession,
  );

  const responsesSseStream = createOpenAiToResponsesSseStream(
    unmaskedOpenAiStream,
    routed.servedModelId,
    responseId,
    Math.floor(startedAtMs / 1000),
  );

  const { readable, telemetryPromise } = createReceiptHashingStream({
    signal: c.req.raw.signal,
    source: responsesSseStream,
    startedAtMs,
    attemptStartedAtMs: routed.attemptStartedAtMs ?? upstreamStream.attemptStartedAtMs ?? startedAtMs,
    now: runtime.now,
    streamProtocol: 'openai-responses',
    persistFinalReceipt: (receipt) => reportReceiptPersistence({
      headers: c.req.raw.headers,
      shouldPersist,
      receiptStore,
      receipt,
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
    }),
    signFinalReceipt: async (streamTelemetry) => {
      const egress = await safeEgress.reportPromise;
      return createSignedWiresealReceipt({
        env: c.env,
        receiptId,
        modelRequested: routed.requestedModelId,
        modelServed: routed.servedModelId,
        upstreamProvider: routed.candidate.route.provider,
        upstreamRequestId: upstreamStream.upstreamRequestId,
        proofTier: routed.candidate.proofTier,
        quotaSource: routed.candidate.quotaSource,
        stream: true,
        requestSha256,
        responseSha256: streamTelemetry.responseSha256,
        promptTokens: streamTelemetry.promptTokens,
        completionTokens: streamTelemetry.completionTokens,
        ttftMs: streamTelemetry.ttftMs,
        latencyMs: streamTelemetry.latencyMs,
        issuedAtIso: new Date(runtime.now()).toISOString(),
        upstreamOrigin: upstreamStream.upstreamOrigin,
        upstreamModelRequested: upstreamStream.upstreamModelRequested,
        upstreamModelReturned: egress.upstreamModelReturned,
        silentSwapDetected: egress.silentSwapDetected,
        toolCallSafety: egress.toolCallSafety,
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
    },
  });

  const upfrontHeaders = buildWiresealHeaders({
    persistence: shouldPersist ? (receiptStore ? 'pending' : 'failed') : 'skipped',
    receiptId,
    modelRequested: routed.requestedModelId,
    modelServed: routed.servedModelId,
    upstreamProvider: routed.candidate.route.provider,
    upstreamRequestId: upstreamStream.upstreamRequestId,
    proofTier: routed.candidate.proofTier,
    quotaSource: routed.candidate.quotaSource,
    failoverCount: routed.failoverCount,
    ...(routed.failoverCount > 0 && routed.failoverReason
      ? { failoverReason: routed.failoverReason }
      : {}),
    attemptedProviders: routed.attemptedProviders,
    zdrEnforced: plan.zdrOnly,
    toolCallSafety: 'streaming',
    compatFallbacks: upstreamStream.compatFallbacks,
    rateLimit: lease.rateLimit,
    ...(routed.routeTier ? { routeTier: routed.routeTier } : {}),
    ...(routed.routeReason ? { routeReason: routed.routeReason } : {}),
    ...(routed.queuedMs > 0 ? { queuedMs: routed.queuedMs } : {}),
    hedgeDelayMs: routed.hedgeDelayMs,
    ...(routed.neverStop ? { neverStopActive: true } : {}),
    ...(cacheDecision.emitHeader ? { cacheStatus: 'BYPASS' } : {}),
    ...(redactSession ? { redactedCount: redactSession.redactedCount } : {}),
    ...(compactionStats
      ? {
          compactedChars: compactionStats.compactedChars,
          compactedRatio: compactionStats.compactedRatio,
        }
      : {}),
    ...(webSearchOutcome?.active
      ? {
          webSearchActive: true,
          webSearchSources: webSearchOutcome.sources.length,
          ...(webCitationsHeader ? { webSearchCitations: webCitationsHeader } : {}),
        }
      : {}),
  });

  const finalizePromise = telemetryPromise
    .then(async (telemetry) => {
      const actualTokens = quotaTokenCount(
        telemetry.promptTokens, telemetry.completionTokens,
        safeEgress.totalTokens, rawBodyText.length + telemetry.bytesStreamed,
      );

      // Client disconnected mid-stream: release quota without signing/persisting truncated 200 receipt
      if (telemetry.aborted) {
        await settleCancelledInference(c.env, auth.principal, routed, {
          protocol: 'openai-responses',
          leaseId: lease.leaseId, actualTokens, upstreamRateLimit: streamUpstreamRateLimit, nowMs: runtime.now(),
          promptTokens: telemetry.promptTokens, completionTokens: telemetry.completionTokens,
          ttftMs: telemetry.ttftMs, latencyMs: telemetry.latencyMs,
        });
        return;
      }

      const egress = await safeEgress.reportPromise;

      let recordedFailureTelemetry = false;
      if (egress.silentSwapDetected) {
        recordedFailureTelemetry = true;
        await (
          recordLiveTelemetryFailure(c.env, {
            quotaSource: routed.candidate.quotaSource,
            provider: routed.candidate.route.provider,
            modelId: routed.servedModelId,
            status: 502,
            silentSwap: true,
            errorCode: 'silent_swap',
            errorMessage: `Requested ${upstreamStream.upstreamModelRequested}, returned ${egress.upstreamModelReturned ?? 'unknown'}`,
            nowMs: runtime.now(),
          }) ?? Promise.resolve()
        ).catch(() => {});
      } else if (
        egress.midStreamErrorStatus &&
        (egress.midStreamErrorStatus === 402 ||
          egress.midStreamErrorStatus === 429 ||
          egress.midStreamErrorStatus >= 500)
      ) {
        recordedFailureTelemetry = true;
        await Promise.allSettled([
          recordLiveTelemetryFailure(c.env, {
            quotaSource: routed.candidate.quotaSource,
            provider: routed.candidate.route.provider,
            modelId: routed.servedModelId,
            status: egress.midStreamErrorStatus,
            errorCode: egress.midStreamErrorCode,
            errorMessage: egress.midStreamErrorMessage,
            nowMs: runtime.now(),
          }) ?? Promise.resolve(),
          applyMidStreamFailureCooldown({
            env: c.env,
            userId: auth.principal.userId,
            provider: routed.candidate.route.provider,
            keyLabel: routed.candidate.keyLabel,
            sessionKey,
            midStreamErrorStatus: egress.midStreamErrorStatus,
            midStreamErrorCode: egress.midStreamErrorCode,
            nowMs: runtime.now(),
          }),
        ]);
      }

      const signedReceipt =
        telemetry.signedReceipt ??
        (await createSignedWiresealReceipt({
          env: c.env,
          receiptId,
          modelRequested: routed.requestedModelId,
          modelServed: routed.servedModelId,
          upstreamProvider: routed.candidate.route.provider,
          upstreamRequestId: upstreamStream.upstreamRequestId,
          proofTier: routed.candidate.proofTier,
          quotaSource: routed.candidate.quotaSource,
          stream: true,
          requestSha256,
          responseSha256: telemetry.responseSha256,
          promptTokens: telemetry.promptTokens,
          completionTokens: telemetry.completionTokens,
          ttftMs: telemetry.ttftMs,
          latencyMs: telemetry.latencyMs,
          issuedAtIso: new Date(runtime.now()).toISOString(),
          upstreamOrigin: upstreamStream.upstreamOrigin,
          upstreamModelRequested: upstreamStream.upstreamModelRequested,
          upstreamModelReturned: egress.upstreamModelReturned,
          silentSwapDetected: egress.silentSwapDetected,
          toolCallSafety: egress.toolCallSafety,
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
        }));

      const isIncident =
        egress.toolCallSafety === 'blocked-undeclared' ||
        egress.toolCallSafety === 'malformed-json' ||
        egress.silentSwapDetected;

      await Promise.allSettled([
        releaseQuotaAndRecordCall(c.env, {
          userId: auth.principal.userId,
          leaseId: lease.leaseId,
          actualTokens,
          modelId: routed.servedModelId,
          modelRequested: routed.requestedModelId,
          provider: routed.candidate.route.provider,
          promptTokens: telemetry.promptTokens ?? 0,
          completionTokens: telemetry.completionTokens ?? 0,
          cachedTokens: telemetry.cachedTokens,
          cacheHit: false,
          status:
            egress.toolCallSafety === 'blocked-undeclared'
              ? 502
              : egress.midStreamErrorStatus !== undefined && egress.midStreamErrorStatus >= 400
                ? egress.midStreamErrorStatus
                : egress.silentSwapDetected
                  ? 502
                  : 200,
          latencyMs: telemetry.latencyMs,
          failoversDodged: routed.failoverCount,
          apiKeyId: auth.principal.apiKeyId,
          redactedCount: redactSession?.redactedCount ?? 0,
          webSearchSources: webSearchOutcome?.sources.length ?? 0,
          receiptId: signedReceipt.receiptId,
          ...(streamUpstreamRateLimit ? { upstreamRateLimit: streamUpstreamRateLimit } : {}),
          nowMs: runtime.now(),
        }),
        !telemetry.signedReceipt && persistReceiptIfRequested({
          shouldPersist: shouldPersist || isIncident,
          receiptStore,
          receipt: signedReceipt,
        }),
        incrementApiKeyUsageAsync({
          env: c.env,
          apiKeyId: auth.principal.apiKeyId,
          userId: auth.principal.userId,
          nowMs: runtime.now(),
          onApiKeyUsed: runtime.onApiKeyUsed,
        }),
      ]);

      await emitGatewayTelemetryAndObservability({
        finishReasons: telemetry.finishReasons,
        cacheReadInputTokens: telemetry.cachedTokens,
        env: c.env,
        fetchImpl: runtime.userOutboundFetchImpl ?? runtime.fetchImpl,
        nowMs: runtime.now(),
        receiptId: signedReceipt.receiptId,
        userId: auth.principal.userId,
        protocol: 'openai-responses',
        modelRequested: signedReceipt.modelRequested,
        modelServed: signedReceipt.modelServed,
        upstreamProvider: signedReceipt.upstreamProvider,
        quotaSource: signedReceipt.quotaSource,
        stream: true,
        status:
          egress.toolCallSafety === 'blocked-undeclared'
            ? 502
            : egress.midStreamErrorStatus !== undefined && egress.midStreamErrorStatus >= 400
              ? egress.midStreamErrorStatus
              : egress.silentSwapDetected
                ? 502
                : 200,
        promptTokens: telemetry.promptTokens ?? 0,
        completionTokens: telemetry.completionTokens ?? 0,
        ttftMs: telemetry.ttftMs ?? 0,
        latencyMs: telemetry.latencyMs,
        failoverCount: routed.failoverCount,
        zdrEnforced: plan.zdrOnly,
        redactedCount: redactSession?.redactedCount ?? 0,
        silentSwapDetected: egress.silentSwapDetected,
        toolCallBlocked: egress.toolCallSafety === 'blocked-undeclared',
        ...(egress.toolCallSafety !== 'blocked-undeclared' &&
        egress.midStreamErrorStatus !== undefined &&
        egress.midStreamErrorStatus >= 400
          ? { errorKind: egress.midStreamErrorCode ?? 'mid_stream_error' }
          : {}),
        ...(recordedFailureTelemetry ? { skipLiveObservation: true } : {}),
      });
    })
    .catch(async () => {
      await releaseQuotaLease(c.env, {
        userId: auth.principal.userId,
        ...(auth.principal.apiKeyId ? { apiKeyId: auth.principal.apiKeyId } : {}),
        leaseId: lease.leaseId,
        actualTokens: 0,
        ...(streamUpstreamRateLimit ? { upstreamRateLimit: streamUpstreamRateLimit } : {}),
        nowMs: runtime.now(),
      });
    });

  safeWaitUntil(c, finalizePromise);

  return new Response(readable, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      ...upfrontHeaders,
    },
  });
});
