// SPDX-License-Identifier: AGPL-3.0-only
import {
  generateReceiptId,
  sha256Hex,
  WIRESEAL_HEADERS,
} from '@wireseal/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { resolveReceiptStore, safeWaitUntil, type AppEnv } from '../env.js';
import { authenticateRequest, incrementApiKeyUsageAsync } from '../lib/auth.js';
import { readBoundedRequestText } from '../lib/body-limit.js';
import {
  DEFAULT_LEASE_TTL_MS,
  releaseQuotaAndRecordCall,
  releaseQuotaLease,
} from '../lib/quota-do.js';
import {
  buildWiresealHeaders,
  createReceiptHashingStream,
  createSignedWiresealReceipt,
  parseReceiptPersistSampleRate,
  persistReceiptIfRequested,
  shouldPersistReceiptForRequest,
  writeUsageAnalyticsPoint,
} from '../lib/receipt-stream.js';
import {
  executeRoutedInference,
  isNeverStopHeaderEnabled,
  planRouteExecution,
  RouteResolutionError,
} from '../lib/router.js';
import { getSigningKeyMaterial, SigningKeyUnavailableError } from '../lib/signing.js';
import {
  createSafeEgressOpenAiSseStream,
  extractDeclaredToolNamesFromOpenAi,
  inspectOpenAiCompletionToolCalls,
} from '../lib/tool-safety.js';
import {
  SecurityPolicyError,
  UpstreamHttpError,
  type NormalizedChatRequest,
  type NormalizedMessage,
  type NormalizedToolDefinition,
  type ReasoningEffort,
} from '../lib/upstreams/index.js';

const OpenAiCacheControlSchema = z
  .object({
    type: z.string().min(1),
    ttl: z.string().min(1).optional(),
  })
  .passthrough();

const OpenAiContentPartSchema = z.union([
  z.object({
    type: z.literal('text'),
    text: z.string(),
    cache_control: OpenAiCacheControlSchema.optional(),
  }),
  z.object({
    type: z.literal('image_url'),
    image_url: z.object({
      url: z.string().min(1),
      detail: z.enum(['auto', 'low', 'high']).optional(),
    }),
    cache_control: OpenAiCacheControlSchema.optional(),
  }),
  z.object({
    type: z.literal('input_audio'),
    input_audio: z.object({
      data: z.string().min(1),
      format: z.string().min(1),
    }),
  }),
  z.object({
    type: z.literal('video_url'),
    video_url: z.object({
      url: z.string().min(1),
    }),
  }),
]);

const OpenAiToolCallSchema = z.object({
  id: z.string().min(1),
  type: z.literal('function'),
  function: z.object({
    name: z.string().min(1),
    arguments: z.string(),
  }),
});

const OpenAiMessageSchema = z.object({
  role: z.enum(['system', 'developer', 'user', 'assistant', 'tool']),
  content: z.union([z.string(), z.array(OpenAiContentPartSchema), z.null()]).optional().default(null),
  name: z.string().optional(),
  tool_call_id: z.string().optional(),
  tool_calls: z.array(OpenAiToolCallSchema).optional(),
  reasoning_content: z.string().optional(),
});

const OpenAiToolSchema = z.object({
  type: z.literal('function'),
  function: z.object({
    name: z.string().min(1),
    description: z.string().optional(),
    parameters: z.record(z.string(), z.unknown()).optional(),
    strict: z.boolean().optional(),
  }),
  cache_control: OpenAiCacheControlSchema.optional(),
});

const OpenAiChatCompletionsRequestSchema = z
  .object({
    model: z.string().min(1),
    messages: z.array(OpenAiMessageSchema).min(1),
    stream: z.boolean().optional().default(false),
    temperature: z.number().min(0).max(2).optional(),
    top_p: z.number().min(0).max(1).optional(),
    max_tokens: z.number().int().positive().optional(),
    max_completion_tokens: z.number().int().positive().optional(),
    stop: z.union([z.string(), z.array(z.string())]).optional(),
    tools: z.array(OpenAiToolSchema).optional(),
    tool_choice: z.unknown().optional(),
    reasoning_effort: z.string().optional(),
    logprobs: z.boolean().optional(),
    top_logprobs: z.number().int().min(0).max(20).optional(),
    seed: z.number().int().optional(),
    response_format: z.unknown().optional(),
    user: z.string().optional(),
  })
  .passthrough();

function normalizeReasoningEffort(raw: string | undefined): ReasoningEffort | undefined {
  if (!raw) return undefined;
  const val = raw.trim().toLowerCase();
  if (val === 'minimal' || val === 'low') return 'low';
  if (val === 'medium' || val === 'med' || val === 'default') return 'medium';
  if (val === 'high' || val === 'max' || val === 'xhigh') return 'high';
  return undefined;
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
  const maxTokens = reqData.max_completion_tokens ?? reqData.max_tokens;
  const normalizedReasoning = normalizeReasoningEffort(reqData.reasoning_effort);
  const allowFallback =
    c.req.header(WIRESEAL_HEADERS.ALLOW_FALLBACK)?.trim().toLowerCase() === 'true';
  const neverStop = isNeverStopHeaderEnabled(c.req.header(WIRESEAL_HEADERS.NEVER_STOP));
  const declaredTools = extractDeclaredToolNamesFromOpenAi(reqData.tools);

  const normalizedRequest: NormalizedChatRequest = {
    model: reqData.model,
    messages: reqData.messages as readonly NormalizedMessage[],
    stream: reqData.stream,
    ...(reqData.temperature !== undefined ? { temperature: reqData.temperature } : {}),
    ...(reqData.top_p !== undefined ? { top_p: reqData.top_p } : {}),
    ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
    ...(reqData.stop !== undefined ? { stop: reqData.stop } : {}),
    ...(reqData.tools !== undefined
      ? { tools: reqData.tools as readonly NormalizedToolDefinition[] }
      : {}),
    ...(reqData.tool_choice !== undefined ? { tool_choice: reqData.tool_choice } : {}),
    ...(normalizedReasoning !== undefined ? { reasoning_effort: normalizedReasoning } : {}),
    ...(reqData.logprobs !== undefined ? { logprobs: reqData.logprobs } : {}),
    ...(reqData.top_logprobs !== undefined ? { top_logprobs: reqData.top_logprobs } : {}),
    ...(reqData.seed !== undefined ? { seed: reqData.seed } : {}),
    ...(reqData.response_format !== undefined ? { response_format: reqData.response_format } : {}),
    ...(reqData.user !== undefined ? { user: reqData.user } : {}),
  };

  const estimatedTokens = estimateTokens(rawBodyText, maxTokens);
  const preQuotaSource =
    auth.principal.isPlayground && !auth.principal.statelessProviderKey
      ? ('sandbox' as const)
      : (auth.principal.statelessProviderAuth ?? ('byok' as const));
  const requestSha256Promise = sha256Hex(rawBodyText);

  let plan;
  try {
    plan = await planRouteExecution({
      requestedModel: reqData.model,
      allowFallback,
      neverStop,
      principal: auth.principal,
      env: c.env,
      nowMs: runtime.now(),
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
      resolveUserCombos: runtime.resolveUserCombos,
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
      return openAiErrorResponse(err.status, errType, err.code, err.message, err.retryAfterSeconds);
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
      userId: auth.principal.userId,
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

    if (err instanceof SecurityPolicyError) {
      return openAiErrorResponse(403, 'security_policy_error', err.code, err.message);
    }
    if (err instanceof UpstreamHttpError) {
      return openAiErrorResponse(
        err.status,
        err.status === 429 ? 'rate_limit_error' : 'upstream_error',
        err.code,
        err.message,
        err.retryAfterSeconds,
      );
    }
    if (err instanceof RouteResolutionError) {
      return openAiErrorResponse(
        err.status,
        'service_unavailable_error',
        err.code,
        err.message,
        err.retryAfterSeconds,
      );
    }
    throw err;
  }

  // === Non-Streaming Response ===
  if (!routed.upstream.stream) {
    const toolInspection = inspectOpenAiCompletionToolCalls(
      routed.upstream.completion,
      declaredTools,
    );
    const responseBodyText = JSON.stringify(routed.upstream.completion);
    const responseSha256 = await sha256Hex(responseBodyText);
    const latencyMs = Math.max(0, runtime.now() - startedAtMs);
    const promptTokens = routed.upstream.completion.usage?.prompt_tokens ?? null;
    const completionTokens = routed.upstream.completion.usage?.completion_tokens ?? null;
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
        upstreamRequestId: routed.upstream.upstreamRequestId,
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
          userId: auth.principal.userId,
          leaseId: lease.leaseId,
          actualTokens,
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
      failoverCount: routed.failoverCount,
      ...(routed.failoverCount > 0 && routed.failoverReason
        ? { failoverReason: routed.failoverReason }
        : {}),
      attemptedProviders: routed.attemptedProviders,
      zdrEnforced: plan.zdrOnly,
      toolCallSafety: toolInspection.status,
      silentSwapDetected: routed.upstream.silentSwapDetected,
      ...(routed.routeTier ? { routeTier: routed.routeTier } : {}),
      ...(routed.routeReason ? { routeReason: routed.routeReason } : {}),
      ...(routed.queuedMs > 0 ? { queuedMs: routed.queuedMs } : {}),
      ...(routed.neverStop ? { neverStopActive: true } : {}),
      signature: signedReceipt.signature,
    });

    const isBlockedToolCall = toolInspection.status === 'blocked-undeclared';
    const isIncident =
      isBlockedToolCall ||
      toolInspection.status === 'malformed-json' ||
      routed.upstream.silentSwapDetected;

    safeWaitUntil(
      c,
      Promise.allSettled([
        releaseQuotaAndRecordCall(c.env, {
          userId: auth.principal.userId,
          leaseId: lease.leaseId,
          actualTokens,
          modelId: routed.servedModelId,
          provider: routed.candidate.route.provider,
          promptTokens: promptTokens ?? 0,
          completionTokens: completionTokens ?? 0,
          failoversDodged: routed.failoverCount,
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
      ]).then(() => {
        writeUsageAnalyticsPoint(c.env.USAGE_AE, {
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
          ttftMs: latencyMs,
          latencyMs,
        });
      }),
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
      }),
    );
    if (err instanceof SigningKeyUnavailableError) {
      return openAiErrorResponse(503, 'server_error', 'signing_key_unavailable', err.message);
    }
    throw err;
  }

  const upstreamStream = routed.upstream;
  const safeEgress = createSafeEgressOpenAiSseStream({
    source: upstreamStream.body,
    declaredTools,
    receiptId,
    upstreamModelRequested: upstreamStream.upstreamModelRequested,
    canonicalModelId: routed.servedModelId,
    rawModelOverridePromise: upstreamStream.rawModelPromise,
  });

  const { readable, telemetryPromise } = createReceiptHashingStream({
    source: safeEgress.readable,
    startedAtMs,
    now: runtime.now,
    streamProtocol: 'openai',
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
    ...(routed.routeTier ? { routeTier: routed.routeTier } : {}),
    ...(routed.routeReason ? { routeReason: routed.routeReason } : {}),
    ...(routed.queuedMs > 0 ? { queuedMs: routed.queuedMs } : {}),
    ...(routed.neverStop ? { neverStopActive: true } : {}),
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
          leaseId: lease.leaseId,
          actualTokens,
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
          provider: routed.candidate.route.provider,
          promptTokens: telemetry.promptTokens ?? 0,
          completionTokens: telemetry.completionTokens ?? 0,
          failoversDodged: routed.failoverCount,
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

      writeUsageAnalyticsPoint(c.env.USAGE_AE, {
        userId: auth.principal.userId,
        protocol: 'openai',
        modelRequested: signedReceipt.modelRequested,
        modelServed: signedReceipt.modelServed,
        upstreamProvider: signedReceipt.upstreamProvider,
        quotaSource: signedReceipt.quotaSource,
        stream: true,
        status: egress.toolCallSafety === 'blocked-undeclared' ? 502 : 200,
        promptTokens: telemetry.promptTokens ?? 0,
        completionTokens: telemetry.completionTokens ?? 0,
        ttftMs: telemetry.ttftMs ?? 0,
        latencyMs: telemetry.latencyMs,
      });
    })
    .catch(async () => {
      await releaseQuotaLease(c.env, {
        userId: auth.principal.userId,
        leaseId: lease.leaseId,
        actualTokens: 0,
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
