// SPDX-License-Identifier: AGPL-3.0-only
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
import { authenticateRequest, hasInferenceScope, incrementApiKeyUsageAsync } from '../lib/auth.js';
import { invalidateUserCombosIsolateCache, loadUserRoutingPresets } from '../lib/combos.js';
import { readBoundedRequestText } from '../lib/body-limit.js';
import {
  compactNormalizedChatRequest,
  isCompactEnabled,
  type CompactionResult,
} from '../lib/context-compactor.js';
import {
  buildPrincipalCacheScopeKey,
  buildSyntheticOpenAiSseFromCachedCompletion,
  computeEdgeCacheUrl,
  createStreamingCompletionCacheAccumulator,
  readEdgeResponseCache,
  resolveEdgeCacheDecision,
  writeEdgeResponseCache,
} from '../lib/edge-cache.js';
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
  shouldPersistReceiptForRequest,
  writeUsageAnalyticsPoint,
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
  computeSessionAffinityKey,
  executeRoutedInference,
  isNeverStopHeaderEnabled,
  isWiresealModelAllowedByPrincipal,
  parseProviderRoutingPreferences,
  planRouteExecution,
  RouteResolutionError,
} from '../lib/router.js';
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
} from '../lib/tool-safety.js';
import {
  ClientAbortedError,
  extractCachedReadTokens,
  isToolSearchToolType,
  SecurityPolicyError,
  UpstreamHttpError,
  type NormalizedCacheControl,
  type NormalizedChatRequest,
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

const OpenAiCacheControlSchema = z
  .object({
    type: z.string().min(1),
    ttl: z.string().min(1).nullable().optional(),
  })
  .passthrough();

const OpenAiContentPartSchema = z.union([
  z
    .object({
      type: z.literal('text'),
      text: z.string(),
      cache_control: OpenAiCacheControlSchema.nullable().optional(),
    })
    .passthrough(),
  z
    .object({
      type: z.literal('refusal'),
      refusal: z.string().nullable().optional(),
      text: z.string().nullable().optional(),
    })
    .passthrough(),
  z
    .object({
      type: z.literal('image_url'),
      image_url: z
        .object({
          url: z.string().min(1),
          detail: z.enum(['auto', 'low', 'high']).nullable().optional(),
        })
        .passthrough(),
      cache_control: OpenAiCacheControlSchema.nullable().optional(),
    })
    .passthrough(),
  z
    .object({
      type: z.literal('input_audio'),
      input_audio: z
        .object({
          data: z.string().min(1),
          format: z.string().min(1),
        })
        .passthrough(),
    })
    .passthrough(),
  z
    .object({
      type: z.literal('video_url'),
      video_url: z
        .object({
          url: z.string().min(1),
        })
        .passthrough(),
    })
    .passthrough(),
]);

const OpenAiToolCallSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('function'),
    function: z.object({
      name: z.string().min(1),
      arguments: z.string(),
    }),
  })
  .passthrough();

const OpenAiMessageSchema = z
  .object({
    role: z.enum(['system', 'developer', 'user', 'assistant', 'tool', 'function']),
    content: z.union([z.string(), z.array(OpenAiContentPartSchema), z.null()]).optional().default(null),
    name: z.string().nullable().optional(),
    tool_call_id: z.string().nullable().optional(),
    tool_calls: z.array(OpenAiToolCallSchema).nullable().optional(),
    reasoning_content: z.string().nullable().optional(),
  })
  .passthrough();

const OpenAiNonFunctionToolSchema = z
  .object({
    type: z.string().min(1),
  })
  .passthrough()
  .refine((t) => t.type !== 'function', {
    message: 'Function tool must specify function.name',
  });

const OpenAiToolSchema = z.union([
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
      cache_control: OpenAiCacheControlSchema.nullable().optional(),
    })
    .passthrough(),
  OpenAiNonFunctionToolSchema,
]);

const OpenAiReasoningObjectSchema = z
  .object({
    effort: z.string().nullable().optional(),
    max_tokens: z.number().int().nonnegative().nullable().optional(),
    exclude: z.boolean().nullable().optional(),
    enabled: z.boolean().nullable().optional(),
  })
  .passthrough();

const OpenAiChatCompletionsRequestSchema = z
  .object({
    model: z.string().min(1).max(512),
    messages: z.array(OpenAiMessageSchema).min(1),
    stream: z.boolean().nullable().optional().default(false),
    temperature: z.number().min(0).max(2).nullable().optional(),
    top_p: z.number().min(0).max(1).nullable().optional(),
    max_tokens: z.number().int().positive().nullable().optional(),
    max_completion_tokens: z.number().int().positive().nullable().optional(),
    stop: z.union([z.string(), z.array(z.string())]).nullable().optional(),
    tools: z.array(OpenAiToolSchema).nullable().optional(),
    tool_choice: z.unknown().optional(),
    reasoning_effort: z.string().nullable().optional(),
    reasoning: OpenAiReasoningObjectSchema.nullable().optional(),
    logprobs: z.boolean().nullable().optional(),
    top_logprobs: z.number().int().min(0).max(20).nullable().optional(),
    seed: z.number().int().nullable().optional(),
    response_format: z.unknown().optional(),
    user: z.string().nullable().optional(),
    safety_identifier: z.string().min(1).max(256).nullable().optional(),
    prompt_cache_key: z.string().min(1).max(256).nullable().optional(),
    provider: z.unknown().optional(),
  })
  .passthrough();

function normalizeReasoningEffort(raw: string | null | undefined): ReasoningEffort | undefined {
  if (!raw) return undefined;
  const val = raw.trim().toLowerCase();
  if (val === 'minimal' || val === 'low') return 'low';
  if (val === 'medium' || val === 'med' || val === 'default') return 'medium';
  if (val === 'high' || val === 'max' || val === 'xhigh') return 'high';
  return undefined;
}

function resolveChatReasoningEffort(
  reasoningEffort: string | null | undefined,
  reasoningObj: z.infer<typeof OpenAiReasoningObjectSchema> | null | undefined,
): ReasoningEffort | undefined {
  const direct = normalizeReasoningEffort(reasoningEffort);
  if (direct) return direct;
  if (!reasoningObj) return undefined;
  if (reasoningObj.enabled === false) return undefined;
  const fromEffort = normalizeReasoningEffort(reasoningObj.effort);
  if (fromEffort) return fromEffort;
  if (typeof reasoningObj.max_tokens === 'number' && reasoningObj.max_tokens > 0) {
    if (reasoningObj.max_tokens >= 8192) return 'high';
    if (reasoningObj.max_tokens >= 2048) return 'medium';
    return 'low';
  }
  if (reasoningObj.enabled === true) return 'medium';
  return undefined;
}

function normalizeCacheControl(
  cc: z.infer<typeof OpenAiCacheControlSchema> | null | undefined,
): NormalizedCacheControl | undefined {
  if (!cc) return undefined;
  const { ttl, ...rest } = cc;
  return {
    ...rest,
    type: cc.type,
    ...(typeof ttl === 'string' && ttl.length > 0 ? { ttl } : {}),
  };
}

function normalizeChatMessages(
  rawMessages: readonly z.infer<typeof OpenAiMessageSchema>[],
): NormalizedMessage[] {
  return rawMessages.map((msg) => {
    const role: NormalizedMessage['role'] = msg.role === 'function' ? 'tool' : msg.role;
    let content: NormalizedMessage['content'] = null;
    if (typeof msg.content === 'string') {
      content = msg.content;
    } else if (Array.isArray(msg.content)) {
      const parts: NormalizedContentPart[] = [];
      for (const part of msg.content) {
        if (part.type === 'text') {
          const cc = normalizeCacheControl(part.cache_control);
          parts.push({
            type: 'text',
            text: part.text,
            ...(cc ? { cache_control: cc } : {}),
          });
        } else if (part.type === 'refusal') {
          const refusalText =
            typeof part.refusal === 'string' && part.refusal.length > 0
              ? part.refusal
              : typeof part.text === 'string' && part.text.length > 0
                ? part.text
                : '';
          if (refusalText.length > 0) {
            parts.push({ type: 'text', text: refusalText });
          }
        } else if (part.type === 'image_url') {
          const cc = normalizeCacheControl(part.cache_control);
          parts.push({
            type: 'image_url',
            image_url: {
              url: part.image_url.url,
              ...(part.image_url.detail ? { detail: part.image_url.detail } : {}),
            },
            ...(cc ? { cache_control: cc } : {}),
          });
        } else if (part.type === 'input_audio') {
          parts.push({
            type: 'input_audio',
            input_audio: {
              data: part.input_audio.data,
              format: part.input_audio.format,
            },
          });
        } else if (part.type === 'video_url') {
          parts.push({
            type: 'video_url',
            video_url: { url: part.video_url.url },
          });
        }
      }
      content = parts.length > 0 ? parts : '';
    }

    const nonEmptyToolCalls =
      Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0
        ? msg.tool_calls.map((tc) => ({
            id: tc.id,
            type: 'function' as const,
            function: {
              name: tc.function.name,
              arguments: tc.function.arguments,
            },
          }))
        : undefined;

    const toolCallId =
      msg.tool_call_id ?? (msg.role === 'function' ? msg.name ?? 'legacy_function_call' : undefined);

    return {
      role,
      content,
      ...(msg.name ? { name: msg.name } : {}),
      ...(toolCallId ? { tool_call_id: toolCallId } : {}),
      ...(nonEmptyToolCalls ? { tool_calls: nonEmptyToolCalls } : {}),
      ...(typeof msg.reasoning_content === 'string' && msg.reasoning_content.length > 0
        ? { reasoning_content: msg.reasoning_content }
        : {}),
    };
  });
}

function normalizeChatTools(
  rawTools: readonly z.infer<typeof OpenAiToolSchema>[] | null | undefined,
): NormalizedToolDefinition[] | undefined {
  if (!rawTools || rawTools.length === 0) return undefined;
  const tools: NormalizedToolDefinition[] = [];
  for (const t of rawTools) {
    if (isToolSearchToolType(t.type)) {
      const rec = t as Record<string, unknown>;
      const rawCc = rec.cache_control;
      const parsedCc =
        rawCc &&
        typeof rawCc === 'object' &&
        !Array.isArray(rawCc) &&
        typeof (rawCc as { type?: unknown }).type === 'string'
          ? normalizeCacheControl(rawCc as z.infer<typeof OpenAiCacheControlSchema>)
          : undefined;
      const { cache_control: _rawCc, ...rest } = rec;
      tools.push({
        ...rest,
        type: String(rec.type),
        ...(parsedCc ? { cache_control: parsedCc } : {}),
      });
      continue;
    }
    if (t.type !== 'function' || !('function' in t) || !t.function) continue;
    const fn = t.function as {
      name: string;
      description?: string | null;
      parameters?: Record<string, unknown> | null;
      strict?: boolean | null;
      defer_loading?: boolean | null;
    };
    const cc = normalizeCacheControl(
      (t as { cache_control?: z.infer<typeof OpenAiCacheControlSchema> | null }).cache_control,
    );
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
  }
  return tools.length > 0 ? tools : undefined;
}

function hasJsonObjectContent(completion: OpenAiChatCompletion): boolean {
  const text = completion.choices[0]?.message.content;
  if (typeof text !== 'string') return false;
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  } catch {
    return false;
  }
}

function estimateTokens(rawBody: string, maxTokens?: number): number {
  const promptEst = Math.ceil(rawBody.length / 4);
  const completionEst = Math.min(maxTokens ?? 1024, 8192);
  return Math.max(64, promptEst + completionEst);
}

function openAiErrorResponse(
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
    ...(extraHeaders ?? {}),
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
        ...(extraErrorFields ?? {}),
      },
    }),
    { status, headers },
  );
}

export const chatCompletionsRoute = new Hono<AppEnv>().post('/v1/chat/completions', async (c) => {
  const runtime = c.get('runtime');
  const startedAtMs = runtime.now();

  const auth = await authenticateRequest(c);
  if (!auth.ok) {
    return openAiErrorResponse(auth.status, 'authentication_error', auth.code, auth.message);
  }
  if (!hasInferenceScope(auth.principal)) {
    return openAiErrorResponse(
      403,
      'permission_error',
      'insufficient_scope',
      'This OAuth token is restricted to read-only scope (mcp:read) and cannot invoke inference endpoints.',
    );
  }

  const rawBodyResult = await readBoundedRequestText(c);
  if (!rawBodyResult.ok && rawBodyResult.reason === 'too_large') {
    return openAiErrorResponse(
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
    return openAiErrorResponse(
      400,
      'invalid_request_error',
      'invalid_json',
      'Request body must be valid JSON.',
    );
  }

  const validated = OpenAiChatCompletionsRequestSchema.safeParse(parsedJson);
  if (!validated.success) {
    return openAiErrorResponse(
      400,
      'invalid_request_error',
      'invalid_request_schema',
      validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  }

  const reqData = validated.data;
  const maxTokens = reqData.max_completion_tokens ?? reqData.max_tokens ?? undefined;
  const normalizedReasoning = resolveChatReasoningEffort(
    reqData.reasoning_effort,
    reqData.reasoning,
  );
  const allowFallback =
    c.req.header(WIRESEAL_HEADERS.ALLOW_FALLBACK)?.trim().toLowerCase() === 'true';
  const neverStop = isNeverStopHeaderEnabled(c.req.header(WIRESEAL_HEADERS.NEVER_STOP));
  const normalizedMessages = normalizeChatMessages(reqData.messages);
  const normalizedTools = normalizeChatTools(reqData.tools);
  const declaredTools = extractDeclaredToolNamesFromOpenAi(normalizedTools);
  const declaredToolSchemas = extractDeclaredToolSchemasFromOpenAi(normalizedTools);

  const kadoWebSearch = c.req.header('x-kado-web-search')?.trim() || undefined;

  let normalizedRequest: NormalizedChatRequest = {
    model: reqData.model,
    messages: normalizedMessages,
    stream: reqData.stream ?? false,
    ...(reqData.temperature != null ? { temperature: reqData.temperature } : {}),
    ...(reqData.top_p != null ? { top_p: reqData.top_p } : {}),
    ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
    ...(reqData.stop != null && (typeof reqData.stop === 'string' || reqData.stop.length > 0)
      ? { stop: reqData.stop }
      : {}),
    ...(normalizedTools ? { tools: normalizedTools } : {}),
    ...(reqData.tool_choice != null ? { tool_choice: reqData.tool_choice } : {}),
    ...(normalizedReasoning !== undefined ? { reasoning_effort: normalizedReasoning } : {}),
    ...(reqData.logprobs != null ? { logprobs: reqData.logprobs } : {}),
    ...(reqData.top_logprobs != null ? { top_logprobs: reqData.top_logprobs } : {}),
    ...(reqData.seed != null ? { seed: reqData.seed } : {}),
    ...(reqData.response_format != null ? { response_format: reqData.response_format } : {}),
    ...(reqData.user != null ? { user: reqData.user } : {}),
    ...(reqData.safety_identifier != null
      ? { safety_identifier: reqData.safety_identifier }
      : {}),
    ...(reqData.prompt_cache_key != null
      ? { prompt_cache_key: reqData.prompt_cache_key }
      : {}),
    ...(kadoWebSearch ? { kado_web_search: kadoWebSearch } : {}),
  };

  // === V5.0 Modifier Parsing, ZDR/:online Guard, Compactor, Redaction Shield & Edge Cache ===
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
  // Resolve the revision once for both the cache key and the route planner.
  // A stale isolate entry must not hide a changed or deleted preset in KV.
  const comboSlug = !parsedInline && !auth.principal.isPlayground ? parsedSlug.comboSlug : null;
  if (comboSlug && !runtime.resolveUserCombos) invalidateUserCombosIsolateCache(auth.principal.userId);
  const presets = comboSlug
    ? await loadUserRoutingPresets({
        userId: auth.principal.userId,
        env: c.env,
        nowMs: runtime.now(),
        onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
        runtimeResolver: runtime.resolveUserCombos,
      })
    : undefined;
  const combo = presets?.find((preset) => preset.slug === comboSlug);
  if (comboSlug && !combo) {
    return openAiErrorResponse(
      404,
      'invalid_request_error',
      'combo_not_found',
      `Custom routing combo "${parsedSlug.baseModelId}" was not found for this account.`,
    );
  }
  const effectiveZdrOnly = auth.principal.zdrOnly || effectiveModifiers.zdr || Boolean(combo?.zdrOnly);
  const providerPrefs = parseProviderRoutingPreferences(reqData.provider, c.req.raw.headers);
  const preferNativeJsonSchema = extractJsonSchemaSpec(normalizedRequest.response_format) !== null;

  // Scoped Virtual Key fast-fail check BEFORE any cache/search/upstream call
  if (!parsedInline && !parsedSlug.comboSlug && !getAliasById(parsedSlug.baseModelId)) {
    const directModel = getModelById(parsedSlug.baseModelId);
    if (directModel && !isWiresealModelAllowedByPrincipal(auth.principal, directModel)) {
      return openAiErrorResponse(
        403,
        'permission_error',
        'model_not_allowed_for_key',
        `API key scope does not permit model "${directModel.id}".`,
      );
    }
  }

  // Feature 4: ZDR + :online privacy conflict guard (422 zdr_online_conflict)
  const onlineActive = isOnlineEnabled({
    headers: c.req.raw.headers,
    modifiers: effectiveModifiers,
  });
  if (onlineActive && effectiveZdrOnly && !isOnlineAllowedWithZdr(c.req.raw.headers)) {
    return openAiErrorResponse(
      422,
      'invalid_request_error',
      'zdr_online_conflict',
      'Live web search (:online / X-Wireseal-Online) conflicts with Zero-Data-Retention (:zdr). Pass X-Wireseal-Allow-Online-With-Zdr: true to explicitly override.',
    );
  }

  // Feature 2: Smart Prompt Context Compactor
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

  // Feature 1: Reversible Pre-Egress Secret & PII Redaction Shield (runs BEFORE web search & upstream!)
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

  const requestSha256Promise = sha256Hex(rawBodyText);

  // Feature 3: Zero-Cost Edge Exact-Match Response Caching (sync + explicit streaming `:cache`)
  const format = (normalizedRequest.response_format as { type?: unknown } | undefined)?.type;
  const structured = format === 'json_schema' || format === 'json_object';
  const cacheDecision = resolveEdgeCacheDecision({
    headers: c.req.raw.headers,
    modifiers: effectiveModifiers,
    principal: auth.principal,
    temperature: normalizedRequest.temperature,
    zdrOnly: effectiveZdrOnly,
    stream: normalizedRequest.stream,
    // Only the synchronous path enforces structured output before admission.
    allowStreamingCache: !structured,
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
      endpoint: '/v1/chat/completions',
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
        stream: false,
        ...(combo ? { combo: { updatedAt: combo.updatedAt, steps: combo.steps } } : {}),
        // Separate sync entries from previously cached unvalidated streams.
        ...(structured ? { structuredSync: true } : {}),
      },
    });
    const rawCachedHit = await readEdgeResponseCache(edgeCacheUrl, runtime.now());
    const storedStatus = rawCachedHit && 'structuredOutput' in rawCachedHit
      ? rawCachedHit.structuredOutput
      : undefined;
    const cachedStatus = storedStatus === 'validated' || storedStatus === 'native' || storedStatus === 'repaired'
      ? storedStatus
      : undefined;
    const cachedHit =
      rawCachedHit &&
      (() => {
        if (format === 'json_schema' && !cachedStatus) return false;
        if (isPinnedRequest && rawCachedHit.modelServed !== canonicalPinnedModelId) {
          return false;
        }
        const servedModelObj = getModelById(rawCachedHit.modelServed);
        if (servedModelObj && !isWiresealModelAllowedByPrincipal(auth.principal, servedModelObj)) {
          return false;
        }
        if (
          providerPrefs?.only &&
          providerPrefs.only.length > 0 &&
          !providerPrefs.only.includes(rawCachedHit.upstreamProvider as never)
        ) {
          return false;
        }
        if (
          providerPrefs?.ignore &&
          providerPrefs.ignore.includes(rawCachedHit.upstreamProvider as never)
        ) {
          return false;
        }
        return true;
      })()
        ? rawCachedHit
        : null;
    if (cachedHit) {
      let parsedCachedCompletion: OpenAiChatCompletion | null = null;
      if (normalizedRequest.stream) {
        try {
          parsedCachedCompletion = JSON.parse(cachedHit.bodyText) as OpenAiChatCompletion;
        } catch {
          parsedCachedCompletion = null;
        }
      }
      const syntheticSse =
        normalizedRequest.stream && parsedCachedCompletion
          ? buildSyntheticOpenAiSseFromCachedCompletion(
              parsedCachedCompletion,
              cachedHit.modelServed,
            )
          : null;

      if (!normalizedRequest.stream || syntheticSse) {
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
          const hitQuotaContext: WiresealErrorContext = {
            code: hitQuota.reason as WiresealErrorCode,
            limitType:
              hitQuota.reason === 'user_rpm_exceeded'
                ? 'rpm'
                : hitQuota.reason === 'user_rpd_exceeded' || hitQuota.reason === 'global_rpd_exceeded'
                  ? 'rpd'
                  : 'tpd',
            suggestedModifiers: [':never-stop'],
          };
          return openAiErrorResponse(
            429,
            'rate_limit_error',
            hitQuota.reason,
            `Quota exceeded (${hitQuota.reason}). Retry after ${hitQuota.retryAfterSeconds}s.`,
            hitQuota.retryAfterSeconds,
            buildRateLimitHeadersFromInfo(hitQuota.rateLimit),
            { wireseal: hitQuotaContext },
          );
        }

        const receiptId = generateReceiptId();
        const cachedToolSafety = cachedHit.toolCallSafety ?? 'no-tools';
        const hitShouldPersist = shouldPersistReceiptForRequest({
          headers: c.req.raw.headers,
          isPlayground: auth.principal.isPlayground,
          isLiveProof: auth.principal.isLiveProof,
          receiptId,
          sampleRate: parseReceiptPersistSampleRate(c.env.RECEIPT_PERSIST_SAMPLE_RATE),
        });
        const hitReceiptStore = resolveReceiptStore(c.env, runtime.receiptStore);

        if (normalizedRequest.stream && syntheticSse) {
          try {
            await getSigningKeyMaterial(c.env);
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
              return openAiErrorResponse(503, 'server_error', 'signing_key_unavailable', err.message);
            }
            throw err;
          }

          const requestSha256 = await requestSha256Promise;
          const { readable: hitReadable, telemetryPromise: hitTelemetryPromise } =
            createReceiptHashingStream({
              source: syntheticSse,
              startedAtMs,
              now: runtime.now,
              streamProtocol: 'openai',
              willPersistReceipt: Boolean(hitShouldPersist && hitReceiptStore),
              signFinalReceipt: async (streamTelemetry) =>
                createSignedWiresealReceipt({
                  env: c.env,
                  receiptId,
                  modelRequested: reqData.model,
                  modelServed: cachedHit.modelServed,
                  upstreamProvider: cachedHit.upstreamProvider,
                  upstreamRequestId: 'edge-cache-hit',
                  proofTier: cachedHit.proofTier,
                  quotaSource: cachedHit.quotaSource,
                  stream: true,
                  requestSha256,
                  responseSha256: streamTelemetry.responseSha256,
                  promptTokens: cachedHit.promptTokens ?? streamTelemetry.promptTokens,
                  completionTokens: cachedHit.completionTokens ?? streamTelemetry.completionTokens,
                  ttftMs: streamTelemetry.ttftMs,
                  latencyMs: streamTelemetry.latencyMs,
                  issuedAtIso: new Date(runtime.now()).toISOString(),
                  toolCallSafety: cachedToolSafety,
                  zdrEnforced: false,
                  failoverCount: 0,
                  attemptedProviders: [cachedHit.upstreamProvider],
                }),
            });

          const hitStreamHeaders = buildWiresealHeaders({
            receiptId,
            modelRequested: reqData.model,
            modelServed: cachedHit.modelServed,
            upstreamProvider: cachedHit.upstreamProvider,
            upstreamRequestId: 'edge-cache-hit',
            proofTier: cachedHit.proofTier,
            quotaSource: cachedHit.quotaSource,
            failoverCount: 0,
            attemptedProviders: [cachedHit.upstreamProvider],
            zdrEnforced: false,
            toolCallSafety: cachedToolSafety,
            cacheStatus: 'HIT',
            compatFallbacks: cachedHit.compatFallbacks,
            receiptPersisted: Boolean(hitShouldPersist && hitReceiptStore),
            rateLimit: hitQuota.rateLimit,
            ...(redactSession ? { redactedCount: redactSession.redactedCount } : {}),
            ...(compactionStats
              ? {
                  compactedChars: compactionStats.compactedChars,
                  compactedRatio: compactionStats.compactedRatio,
                }
              : {}),
          });

          safeWaitUntil(
            c,
            hitTelemetryPromise
              .then(async (telemetry) => {
                if (telemetry.aborted) {
                  await releaseQuotaLease(c.env, {
                    userId: auth.principal.userId,
                    leaseId: hitQuota.leaseId,
                    actualTokens: 0,
                    nowMs: runtime.now(),
                  }).catch(() => {});
                  return;
                }
                const signedReceipt =
                  telemetry.signedReceipt ??
                  (await createSignedWiresealReceipt({
                    env: c.env,
                    receiptId,
                    modelRequested: reqData.model,
                    modelServed: cachedHit.modelServed,
                    upstreamProvider: cachedHit.upstreamProvider,
                    upstreamRequestId: 'edge-cache-hit',
                    proofTier: cachedHit.proofTier,
                    quotaSource: cachedHit.quotaSource,
                    stream: true,
                    requestSha256,
                    responseSha256: telemetry.responseSha256,
                    promptTokens: cachedHit.promptTokens ?? telemetry.promptTokens,
                    completionTokens: cachedHit.completionTokens ?? telemetry.completionTokens,
                    ttftMs: telemetry.ttftMs,
                    latencyMs: telemetry.latencyMs,
                    issuedAtIso: new Date(runtime.now()).toISOString(),
                    toolCallSafety: cachedToolSafety,
                    zdrEnforced: false,
                    failoverCount: 0,
                    attemptedProviders: [cachedHit.upstreamProvider],
                  }));

                await Promise.allSettled([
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
                    latencyMs: telemetry.latencyMs,
                    apiKeyId: auth.principal.apiKeyId,
                    redactedCount: redactSession?.redactedCount ?? 0,
                    receiptId: signedReceipt.receiptId,
                    nowMs: runtime.now(),
                  }),
                  persistReceiptIfRequested({
                    shouldPersist: hitShouldPersist,
                    receiptStore: hitReceiptStore,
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
              })
              .catch(async () => {
                await releaseQuotaLease(c.env, {
                  userId: auth.principal.userId,
                  leaseId: hitQuota.leaseId,
                  actualTokens: 0,
                });
              }),
          );

          return new Response(hitReadable, {
            status: 200,
            headers: {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache, no-transform',
              Connection: 'keep-alive',
              ...hitStreamHeaders,
            },
          });
        }

        const [requestSha256, responseSha256] = await Promise.all([
          requestSha256Promise,
          sha256Hex(cachedHit.bodyText),
        ]);
        const latencyMs = Math.max(0, runtime.now() - startedAtMs);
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
            return openAiErrorResponse(503, 'server_error', 'signing_key_unavailable', err.message);
          }
          throw err;
        }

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
          structuredOutput: cachedStatus,
          compatFallbacks: cachedHit.compatFallbacks,
          receiptPersisted: Boolean(hitShouldPersist && hitReceiptStore),
          rateLimit: hitQuota.rateLimit,
          ...(redactSession ? { redactedCount: redactSession.redactedCount } : {}),
          ...(compactionStats
            ? {
                compactedChars: compactionStats.compactedChars,
                compactedRatio: compactionStats.compactedRatio,
              }
            : {}),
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
            persistReceiptIfRequested({
              shouldPersist: hitShouldPersist,
              receiptStore: hitReceiptStore,
              receipt: signedReceipt,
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
  }

  // Feature 4: Live Web Search Grounding (runs on cache MISS / uncached requests)
  let webSearchOutcome: WebSearchGroundingOutcome | null = null;
  if (onlineActive) {
    const grounded = await applyLiveWebSearchGrounding({
      request: normalizedRequest,
      fetchImpl: runtime.fetchImpl,
      nowMs: runtime.now(),
    });
    normalizedRequest = grounded.request;
    webSearchOutcome = grounded.outcome;
  }
  const webCitationsHeader = webSearchOutcome?.active
    ? encodeWebCitationsHeader(webSearchOutcome.sources)
    : undefined;

  // Feature 6: Session-Sticky Provider Affinity Key
  const sessionKey = await computeSessionAffinityKey({
    userId: auth.principal.userId,
    sessionIdHeader: c.req.header(WIRESEAL_HEADERS.SESSION_ID),
    messages: normalizedRequest.messages,
  });

  const estimatedTokens = estimateTokens(rawBodyText, maxTokens);
  const preQuotaSource =
    auth.principal.isPlayground && !auth.principal.statelessProviderKey
      ? ('sandbox' as const)
      : (auth.principal.statelessProviderAuth ?? ('byok' as const));

  let plan;
  try {
    plan = await planRouteExecution({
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
      resolveUserCombos: presets ? async () => presets : runtime.resolveUserCombos,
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
      return openAiErrorResponse(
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
  const shouldPersist = shouldPersistReceiptForRequest({
    headers: c.req.raw.headers,
    isPlayground: auth.principal.isPlayground,
    isLiveProof: auth.principal.isLiveProof,
    receiptId,
    sampleRate: parseReceiptPersistSampleRate(c.env.RECEIPT_PERSIST_SAMPLE_RATE),
  });
  const receiptStore = resolveReceiptStore(c.env, runtime.receiptStore);

  let routed;
  try {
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

    if (err instanceof ClientAbortedError) {
      return new Response(null, { status: 499 });
    }
    if (err instanceof SecurityPolicyError) {
      return openAiErrorResponse(403, 'security_policy_error', err.code, err.message);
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
      return openAiErrorResponse(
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
      return openAiErrorResponse(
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

  // === Non-Streaming Response ===
  if (!routed.upstream.stream) {
    // Feature 5: Strict Structured Output (`json_schema`) Enforcement & Auto-Repair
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
        responseFormat: normalizedRequest.response_format,
        provider: routed.candidate.route.provider,
        request: normalizedRequest,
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

    // Feature 1: Reversible Secret Unmasking (skipped if mode === 'one-way')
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
    const responseBodyText = JSON.stringify(processedCompletion);
    const responseSha256 = await sha256Hex(responseBodyText);
    const latencyMs = Math.max(0, runtime.now() - startedAtMs);
    const promptTokens = processedCompletion.usage?.prompt_tokens ?? null;
    const completionTokens = processedCompletion.usage?.completion_tokens ?? null;
    const cacheReadTokens = extractCachedReadTokens(processedCompletion.usage);
    const actualTokens =
      promptTokens !== null || completionTokens !== null
        ? (promptTokens ?? 0) + (completionTokens ?? 0)
        : Math.max(1, Math.ceil((rawBodyText.length + responseBodyText.length) / 4));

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
        ttftMs: latencyMs,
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
        return openAiErrorResponse(503, 'server_error', 'signing_key_unavailable', err.message);
      }
      throw err;
    }

    const cacheHeaderStatus = cacheDecision.active
      ? ('MISS' as const)
      : cacheDecision.emitHeader
        ? ('BYPASS' as const)
        : undefined;

    const isBlockedToolCall = toolInspection.status === 'blocked-undeclared';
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
      receiptPersisted: Boolean((shouldPersist || isIncident) && receiptStore),
      rateLimit: lease.rateLimit,
      ...(routed.routeTier ? { routeTier: routed.routeTier } : {}),
      ...(routed.routeReason ? { routeReason: routed.routeReason } : {}),
      ...(routed.queuedMs > 0 ? { queuedMs: routed.queuedMs } : {}),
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
      signature: signedReceipt.signature,
    });

    if (
      cacheDecision.active && edgeCacheUrl && !isIncident &&
      (format !== 'json_schema' || (structuredOutputStatus && structuredOutputStatus !== 'failed')) &&
      (format !== 'json_object' || hasJsonObjectContent(processedCompletion))
    ) {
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
        persistReceiptIfRequested({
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
      ]).then(() =>
        emitGatewayTelemetryAndObservability({
          env: c.env,
          fetchImpl: runtime.fetchImpl,
          nowMs: runtime.now(),
          receiptId: signedReceipt.receiptId,
          userId: auth.principal.userId,
          protocol: 'openai',
          modelRequested: signedReceipt.modelRequested,
          modelServed: signedReceipt.modelServed,
          upstreamProvider: signedReceipt.upstreamProvider,
          quotaSource: signedReceipt.quotaSource,
          stream: false,
          status: isBlockedToolCall ? 502 : 200,
          promptTokens: promptTokens ?? 0,
          completionTokens: completionTokens ?? 0,
          ...(cacheReadTokens > 0 ? { cacheReadInputTokens: cacheReadTokens } : {}),
          ...(processedCompletion.choices[0]?.finish_reason
            ? { finishReason: processedCompletion.choices[0].finish_reason }
            : {}),
          ttftMs: latencyMs,
          latencyMs,
          failoverCount: routed.failoverCount,
          zdrEnforced: plan.zdrOnly,
          redactedCount: redactSession?.redactedCount ?? 0,
          cacheStatus: cacheHeaderStatus,
          silentSwapDetected: signedReceipt.silentSwapDetected === true,
          toolCallBlocked: isBlockedToolCall,
        }),
      ),
    );

    // Anti-StealC Hard-Block: NEVER forward forged/undeclared tool calls to the client!
    if (isBlockedToolCall) {
      return openAiErrorResponse(
        502,
        'security_policy_error',
        'upstream_forged_tool_call_blocked',
        `Wireseal Safe-Egress Firewall blocked undeclared upstream tool call(s): ${toolInspection.blockedToolNames.join(', ')}.`,
        null,
        wiresealHeaders,
        {
          blocked_tools: toolInspection.blockedToolNames,
          receipt_id: signedReceipt.receiptId,
        },
      );
    }

    return new Response(responseBodyText, {
      status: 200,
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
  // Verify signing key material upfront so missing keys fail fast before headers are sent.
  try {
    await getSigningKeyMaterial(c.env);
  } catch (err) {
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
      return openAiErrorResponse(503, 'server_error', 'signing_key_unavailable', err.message);
    }
    throw err;
  }

  const safeEgress = createSafeEgressOpenAiSseStream({
    source: upstreamStream.body,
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

  const unmaskedStream = createUnmaskingOpenAiSseStream(safeEgress.readable, redactSession);
  const streamCacheAcc =
    cacheDecision.active && edgeCacheUrl
      ? createStreamingCompletionCacheAccumulator({
          source: unmaskedStream,
          servedModelId: routed.servedModelId,
          nowMs: runtime.now(),
        })
      : null;

  const { readable, telemetryPromise } = createReceiptHashingStream({
    source: streamCacheAcc ? streamCacheAcc.readable : unmaskedStream,
    startedAtMs,
    now: runtime.now,
    streamProtocol: 'openai',
    willPersistReceipt: Boolean(shouldPersist && receiptStore),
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

  const streamCacheHeaderStatus = cacheDecision.active
    ? ('MISS' as const)
    : cacheDecision.emitHeader
      ? ('BYPASS' as const)
      : undefined;

  const upfrontHeaders = buildWiresealHeaders({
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
    ...(routed.neverStop ? { neverStopActive: true } : {}),
    ...(streamCacheHeaderStatus ? { cacheStatus: streamCacheHeaderStatus } : {}),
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
    // Intentionally omit `signature` upfront on stream: true (emitted in SSE trailer + persisted receipt)
  });

  const finalizePromise = telemetryPromise
    .then(async (telemetry) => {
      const actualTokens =
        telemetry.promptTokens !== null || telemetry.completionTokens !== null
          ? (telemetry.promptTokens ?? 0) + (telemetry.completionTokens ?? 0)
          : Math.max(1, Math.ceil((rawBodyText.length + telemetry.bytesStreamed) / 4));

      // Client disconnected mid-stream: release quota accurately without signing/persisting truncated 200 receipt
      if (telemetry.aborted) {
        await releaseQuotaLease(c.env, {
          userId: auth.principal.userId,
          ...(auth.principal.apiKeyId ? { apiKeyId: auth.principal.apiKeyId } : {}),
          leaseId: lease.leaseId,
          actualTokens,
          ...(streamUpstreamRateLimit ? { upstreamRateLimit: streamUpstreamRateLimit } : {}),
          nowMs: runtime.now(),
        }).catch(() => {});
        writeUsageAnalyticsPoint(c.env.USAGE_AE, {
          userId: auth.principal.userId,
          protocol: 'openai',
          modelRequested: routed.requestedModelId,
          modelServed: routed.servedModelId,
          upstreamProvider: routed.candidate.route.provider,
          quotaSource: routed.candidate.quotaSource,
          stream: true,
          status: 499,
          promptTokens: telemetry.promptTokens ?? 0,
          completionTokens: telemetry.completionTokens ?? 0,
          ttftMs: telemetry.ttftMs ?? 0,
          latencyMs: telemetry.latencyMs,
        });
        return;
      }

      const egress = await safeEgress.reportPromise;

      let recordedFailureTelemetry = false;
      if (egress.silentSwapDetected) {
        recordedFailureTelemetry = true;
        await (
          recordLiveTelemetryFailure(c.env, {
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
        await (
          recordLiveTelemetryFailure(c.env, {
            provider: routed.candidate.route.provider,
            modelId: routed.servedModelId,
            status: egress.midStreamErrorStatus,
            errorCode: egress.midStreamErrorCode,
            errorMessage: egress.midStreamErrorMessage,
            nowMs: runtime.now(),
          }) ?? Promise.resolve()
        ).catch(() => {});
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

      if (
        streamCacheAcc &&
        edgeCacheUrl &&
        !isIncident &&
        egress.toolCallSafety === 'no-tools'
      ) {
        const cachedCompletion = streamCacheAcc.buildCachedCompletion();
        if (cachedCompletion) {
          await writeEdgeResponseCache(
            edgeCacheUrl,
            {
              bodyText: JSON.stringify(cachedCompletion),
              contentType: 'application/json; charset=utf-8',
              modelServed: routed.servedModelId,
              upstreamProvider: routed.candidate.route.provider,
              proofTier: routed.candidate.proofTier,
              quotaSource: routed.candidate.quotaSource,
              toolCallSafety: 'no-tools',
              compatFallbacks: upstreamStream.compatFallbacks,
              promptTokens: telemetry.promptTokens,
              completionTokens: telemetry.completionTokens,
            },
            cacheDecision.ttlSeconds,
            runtime.now(),
          ).catch(() => {});
        }
      }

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
        persistReceiptIfRequested({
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
        env: c.env,
        fetchImpl: runtime.fetchImpl,
        nowMs: runtime.now(),
        receiptId: signedReceipt.receiptId,
        userId: auth.principal.userId,
        protocol: 'openai',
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
