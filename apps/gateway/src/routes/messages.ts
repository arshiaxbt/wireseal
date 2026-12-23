// SPDX-License-Identifier: AGPL-3.0-only
import {
  generateReceiptId,
  sha256Hex,
  WIRESEAL_HEADERS,
} from '@wireseal/shared';
import { Hono } from 'hono';
import { resolveReceiptStore, safeWaitUntil, type AppEnv } from '../env.js';
import {
  AnthropicCountTokensRequestSchema,
  AnthropicMessagesRequestSchema,
  anthropicToOpenAiRequest,
  createOpenAiToAnthropicSseStream,
  estimateAnthropicInputTokens,
  mapAnthropicRequestedModel,
  openAiToAnthropicResponse,
} from '../lib/anthropic-translator.js';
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
  extractDeclaredToolNamesFromAnthropic,
  inspectOpenAiCompletionToolCalls,
} from '../lib/tool-safety.js';
import { SecurityPolicyError, UpstreamHttpError } from '../lib/upstreams/index.js';

function anthropicErrorResponse(
  status: number,
  errorType: string,
  message: string,
  retryAfterSeconds?: number | null,
  code?: string,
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
      type: 'error',
      error: {
        type: errorType,
        ...(code ? { code } : {}),
        message,
        ...(retryAfter !== undefined ? { retry_after: retryAfter } : {}),
        ...(extraErrorFields ?? {}),
      },
    }),
    { status, headers },
  );
}

export function mapStatusToAnthropicErrorType(status: number): string {
  switch (status) {
    case 400:
    case 413:
    case 422:
      return 'invalid_request_error';
    case 401:
      return 'authentication_error';
    case 402:
    case 429:
      return 'rate_limit_error';
    case 403:
      return 'permission_error';
    case 404:
      return 'not_found_error';
    case 500:
    case 502:
    case 504:
      return 'api_error';
    case 503:
    case 529:
      return 'overloaded_error';
    default:
      return status >= 500 ? 'api_error' : 'invalid_request_error';
  }
}

function estimateTokens(rawBody: string, maxTokens: number): number {
  const promptEst = Math.ceil(rawBody.length / 4);
  const completionEst = Math.min(maxTokens, 8192);
  return Math.max(64, promptEst + completionEst);
}

export const messagesRoute = new Hono<AppEnv>()
  .post('/v1/messages/count_tokens', async (c) => {
    const auth = await authenticateRequest(c);
    if (!auth.ok) {
      return anthropicErrorResponse(auth.status, 'authentication_error', auth.message, null, auth.code);
    }

    let parsedJson: unknown;
    try {
      parsedJson = await c.req.json();
    } catch {
      return anthropicErrorResponse(
        400,
        'invalid_request_error',
        'Request body must be valid JSON.',
        null,
        'invalid_json',
      );
    }

    const validated = AnthropicCountTokensRequestSchema.safeParse(parsedJson);
    if (!validated.success) {
      return anthropicErrorResponse(
        400,
        'invalid_request_error',
        validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        null,
        'invalid_request_schema',
      );
    }

    const inputTokens = estimateAnthropicInputTokens(validated.data);
    return c.json({ input_tokens: inputTokens }, 200);
  })
  .post('/v1/messages', async (c) => {
    const runtime = c.get('runtime');
    const startedAtMs = runtime.now();

    const auth = await authenticateRequest(c);
    if (!auth.ok) {
      return anthropicErrorResponse(auth.status, 'authentication_error', auth.message, null, auth.code);
    }

    const rawBodyResult = await readBoundedRequestText(c);
    if (!rawBodyResult.ok && rawBodyResult.reason === 'too_large') {
      return anthropicErrorResponse(
        413,
        'invalid_request_error',
        'Request body exceeds the 8 MB maximum size limit.',
        null,
        'payload_too_large',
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
      return anthropicErrorResponse(
        400,
        'invalid_request_error',
        'Request body must be valid JSON.',
        null,
        'invalid_json',
      );
    }

    const validated = AnthropicMessagesRequestSchema.safeParse(parsedJson);
    if (!validated.success) {
      return anthropicErrorResponse(
        400,
        'invalid_request_error',
        validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        null,
        'invalid_request_schema',
      );
    }

    const anthropicReq = validated.data;
    const { effectiveModel, mappedFrom } = mapAnthropicRequestedModel(anthropicReq.model);
    const kadoWebSearch = c.req.header('x-kado-web-search')?.trim() || undefined;
    const translatedOpenAiReq = anthropicToOpenAiRequest({
      ...anthropicReq,
      model: effectiveModel,
    });
    const openAiReq = kadoWebSearch
      ? { ...translatedOpenAiReq, kado_web_search: kadoWebSearch }
      : translatedOpenAiReq;
    const declaredTools = extractDeclaredToolNamesFromAnthropic(anthropicReq.tools ?? undefined);
    const allowFallback =
      c.req.header(WIRESEAL_HEADERS.ALLOW_FALLBACK)?.trim().toLowerCase() === 'true';
    const neverStop = isNeverStopHeaderEnabled(c.req.header(WIRESEAL_HEADERS.NEVER_STOP));

    const estimatedTokens = estimateTokens(rawBodyText, anthropicReq.max_tokens);
    const preQuotaSource =
      auth.principal.isPlayground && !auth.principal.statelessProviderKey
        ? ('sandbox' as const)
        : (auth.principal.statelessProviderAuth ?? ('byok' as const));
    const requestSha256Promise = sha256Hex(rawBodyText);

    const thinkingBudgetTokens =
      anthropicReq.thinking?.type === 'enabled'
        ? (anthropicReq.thinking.budget_tokens ?? 4096)
        : undefined;

    let plan;
    try {
      plan = await planRouteExecution({
        requestedModel: effectiveModel,
        allowFallback,
        neverStop,
        principal: auth.principal,
        env: c.env,
        fetchImpl: runtime.fetchImpl,
        nowMs: runtime.now(),
        complexityInput: {
          messages: openAiReq.messages,
          ...(openAiReq.tools ? { tools: openAiReq.tools } : {}),
          ...(openAiReq.reasoning_effort ? { reasoningEffort: openAiReq.reasoning_effort } : {}),
          ...(thinkingBudgetTokens !== undefined ? { thinkingBudgetTokens } : {}),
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
        return anthropicErrorResponse(
          err.status,
          mapStatusToAnthropicErrorType(err.status),
          err.message,
          err.retryAfterSeconds,
          err.code,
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
        request: openAiReq,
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
        return anthropicErrorResponse(403, 'permission_error', err.message, null, err.code);
      }
      if (err instanceof UpstreamHttpError) {
        return anthropicErrorResponse(
          err.status,
          mapStatusToAnthropicErrorType(err.status),
          err.message,
          err.retryAfterSeconds,
          err.code,
        );
      }
      if (err instanceof RouteResolutionError) {
        return anthropicErrorResponse(
          err.status,
          mapStatusToAnthropicErrorType(err.status),
          err.message,
          err.retryAfterSeconds,
          err.code,
        );
      }
      throw err;
    }

    const requestedModelForAudit = mappedFrom ?? routed.requestedModelId;

    // === Non-Streaming Response ===
    if (!routed.upstream.stream) {
      const toolInspection = inspectOpenAiCompletionToolCalls(
        routed.upstream.completion,
        declaredTools,
      );
      const anthropicMessage = openAiToAnthropicResponse(
        routed.upstream.completion,
        routed.servedModelId,
      );
      const responseBodyText = JSON.stringify(anthropicMessage);
      const responseSha256 = await sha256Hex(responseBodyText);
      const latencyMs = Math.max(0, runtime.now() - startedAtMs);
      const promptTokens = anthropicMessage.usage.input_tokens;
      const completionTokens = anthropicMessage.usage.output_tokens;
      const actualTokens =
        promptTokens + completionTokens > 0
          ? promptTokens + completionTokens
          : Math.max(1, Math.ceil((rawBodyText.length + responseBodyText.length) / 4));

      let signedReceipt;
      try {
        signedReceipt = await createSignedWiresealReceipt({
          env: c.env,
          receiptId,
          modelRequested: requestedModelForAudit,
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
          return anthropicErrorResponse(503, 'api_error', err.message, null, 'signing_key_unavailable');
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
        ...(mappedFrom ? { mappedFrom } : {}),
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
            promptTokens,
            completionTokens,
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
            protocol: 'anthropic',
            modelRequested: signedReceipt.modelRequested,
            modelServed: signedReceipt.modelServed,
            upstreamProvider: signedReceipt.upstreamProvider,
            quotaSource: signedReceipt.quotaSource,
            stream: false,
            status: isBlockedToolCall ? 502 : 200,
            promptTokens,
            completionTokens,
            ttftMs: latencyMs,
            latencyMs,
          });
        }),
      );

      if (isBlockedToolCall) {
        return anthropicErrorResponse(
          502,
          'api_error',
          `Wireseal Safe-Egress Firewall blocked undeclared upstream tool call(s): ${toolInspection.blockedToolNames.join(', ')}.`,
          null,
          'upstream_forged_tool_call_blocked',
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
        return anthropicErrorResponse(503, 'api_error', err.message, null, 'signing_key_unavailable');
      }
      throw err;
    }

    const upstreamStream = routed.upstream;

    // Zero-copy pipe:
    // Upstream OpenAI SSE -> Safe-Egress Anti-StealC Firewall -> Anthropic SSE -> Receipt Hashing & Trailer
    const safeEgress = createSafeEgressOpenAiSseStream({
      source: upstreamStream.body,
      declaredTools,
      receiptId,
      upstreamModelRequested: upstreamStream.upstreamModelRequested,
      canonicalModelId: routed.servedModelId,
      rawModelOverridePromise: upstreamStream.rawModelPromise,
    });

    const anthropicSseStream = createOpenAiToAnthropicSseStream(
      safeEgress.readable,
      routed.servedModelId,
      `msg_${receiptId.slice(5)}`,
    );

    const { readable, telemetryPromise } = createReceiptHashingStream({
      source: anthropicSseStream,
      startedAtMs,
      now: runtime.now,
      streamProtocol: 'anthropic',
      signFinalReceipt: async (streamTelemetry) => {
        const egress = await safeEgress.reportPromise;
        return createSignedWiresealReceipt({
          env: c.env,
          receiptId,
          modelRequested: requestedModelForAudit,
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
      modelRequested: requestedModelForAudit,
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
      ...(mappedFrom ? { mappedFrom } : {}),
      ...(routed.routeTier ? { routeTier: routed.routeTier } : {}),
      ...(routed.routeReason ? { routeReason: routed.routeReason } : {}),
      ...(routed.queuedMs > 0 ? { queuedMs: routed.queuedMs } : {}),
      ...(routed.neverStop ? { neverStopActive: true } : {}),
      // Omit X-Wireseal-Signature upfront on stream: true
    });

    const finalizePromise = telemetryPromise
      .then(async (telemetry) => {
        const actualTokens =
          telemetry.promptTokens !== null || telemetry.completionTokens !== null
            ? (telemetry.promptTokens ?? 0) + (telemetry.completionTokens ?? 0)
            : Math.max(1, Math.ceil((rawBodyText.length + telemetry.bytesStreamed) / 4));

        // Client disconnected mid-stream: release quota without signing/persisting truncated 200 receipt
        if (telemetry.aborted) {
          await releaseQuotaLease(c.env, {
            userId: auth.principal.userId,
            leaseId: lease.leaseId,
            actualTokens,
          }).catch(() => {});
          writeUsageAnalyticsPoint(c.env.USAGE_AE, {
            userId: auth.principal.userId,
            protocol: 'anthropic',
            modelRequested: requestedModelForAudit,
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
            modelRequested: requestedModelForAudit,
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
          protocol: 'anthropic',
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
