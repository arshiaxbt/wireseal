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
  enforceStructuredOutput,
  extractJsonSchemaSpec,
  type StructuredOutputHeaderStatus,
} from '../lib/structured-output.js';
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
import { getSigningKeyMaterial, SigningKeyUnavailableError } from '../lib/signing.js';
import {
  createSafeEgressOpenAiSseStream,
  extractDeclaredToolNamesFromAnthropic,
  extractDeclaredToolSchemasFromAnthropic,
  inspectOpenAiCompletionToolCalls,
  toolPolicyError,
} from '../lib/tool-safety.js';
import {
  ClientAbortedError,
  extractCachedReadTokens,
  quotaTokenCount,
  SecurityPolicyError,
  UpstreamHttpError,
} from '../lib/upstreams/index.js';
import {
  applyLiveWebSearchGrounding,
  encodeWebCitationsHeader,
  isOnlineAllowedWithZdr,
  isOnlineEnabled,
  type WebSearchGroundingOutcome,
} from '../lib/web-search.js';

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
      type: 'error',
      error: {
        type: errorType,
        ...(code ? { code } : {}),
        message,
        ...(retryAfter !== undefined ? { retry_after: retryAfter } : {}),
        ...extraErrorFields,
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
    const runtime = c.get('runtime');
    const auth = await authenticateRequest(c);
    if (!auth.ok) {
      return anthropicErrorResponse(auth.status, 'authentication_error', auth.message, null, auth.code);
    }
    if (!hasInferenceScope(auth.principal)) {
      return anthropicErrorResponse(
        403,
        'permission_error',
        'This OAuth token only has read-only MCP scopes (mcp:read). Re-authorize with mcp:inference to count tokens or run completions.',
        null,
        'insufficient_scope',
      );
    }

    const countQuota = await acquireQuotaLease(c.env, {
      userId: auth.principal.userId,
      ...(auth.principal.apiKeyId ? { apiKeyId: auth.principal.apiKeyId } : {}),
      modelId: 'count_tokens',
      estimatedTokens: 0,
      ttlMs: 10_000,
      quotaSource: auth.principal.statelessProviderAuth ?? 'byok',
      nowMs: runtime.now(),
      limits: {
        ...(auth.principal.rateLimitRpm !== undefined ? { rpm: auth.principal.rateLimitRpm } : {}),
        ...(auth.principal.rateLimitRpd !== undefined ? { rpd: auth.principal.rateLimitRpd } : {}),
        ...(auth.principal.rateLimitTpd !== undefined ? { tpd: auth.principal.rateLimitTpd } : {}),
      },
    });
    if (!countQuota.allowed) {
      const countQuotaCtx: WiresealErrorContext = {
        code: countQuota.reason as WiresealErrorCode,
        limitType:
          countQuota.reason === 'user_rpm_exceeded'
            ? 'rpm'
            : countQuota.reason === 'user_rpd_exceeded' || countQuota.reason === 'global_rpd_exceeded'
              ? 'rpd'
              : 'tpd',
        suggestedModifiers: [':never-stop'],
      };
      return anthropicErrorResponse(
        429,
        'rate_limit_error',
        `Quota exceeded (${countQuota.reason}). Retry after ${countQuota.retryAfterSeconds}s.`,
        countQuota.retryAfterSeconds,
        countQuota.reason,
        buildRateLimitHeadersFromInfo(countQuota.rateLimit),
        { wireseal: countQuotaCtx },
      );
    }
    safeWaitUntil(
      c,
      releaseQuotaLease(c.env, {
        userId: auth.principal.userId,
        leaseId: countQuota.leaseId,
        actualTokens: 0,
      }),
    );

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

    let parsedJson: unknown;
    try {
      if (!rawBodyResult.ok) {
        throw new Error('Failed to read request body');
      }
      parsedJson = JSON.parse(rawBodyResult.text) as unknown;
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
    return c.json(
      { input_tokens: inputTokens },
      200,
      buildRateLimitHeadersFromInfo(countQuota.rateLimit),
    );
  })
  .post('/v1/messages', async (c) => {
    const runtime = c.get('runtime');
    const startedAtMs = runtime.now();

    const auth = await authenticateRequest(c);
    if (!auth.ok) {
      return anthropicErrorResponse(auth.status, 'authentication_error', auth.message, null, auth.code);
    }
    if (!hasInferenceScope(auth.principal)) {
      return anthropicErrorResponse(
        403,
        'permission_error',
        'This OAuth token is restricted to read-only scope (mcp:read) and cannot invoke inference endpoints.',
        null,
        'insufficient_scope',
      );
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
    let openAiReq = kadoWebSearch
      ? { ...translatedOpenAiReq, kado_web_search: kadoWebSearch }
      : translatedOpenAiReq;
    const declaredTools = extractDeclaredToolNamesFromAnthropic(anthropicReq.tools ?? undefined);
    const declaredToolSchemas = extractDeclaredToolSchemasFromAnthropic(
      anthropicReq.tools ?? undefined,
    );
    const allowFallback =
      c.req.header(WIRESEAL_HEADERS.ALLOW_FALLBACK)?.trim().toLowerCase() === 'true';
    const neverStop = isNeverStopHeaderEnabled(c.req.header(WIRESEAL_HEADERS.NEVER_STOP));

    const parsedSlug = parseModelSlugModifiers(effectiveModel);
    const parsedInline = isInlineModelChain(effectiveModel)
      ? parseInlineModelChain(effectiveModel)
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
      return anthropicErrorResponse(404, 'invalid_request_error', preflight.error, null, 'combo_not_found');
    }
    const { effectiveZdrOnly, resolveUserCombos, revision } = preflight;
    const providerPrefs = parseProviderRoutingPreferences(anthropicReq.provider, c.req.raw.headers);

    // Scoped Virtual Key fast-fail check BEFORE any cache/search/upstream call
    if (!parsedInline && !parsedSlug.comboSlug && !getAliasById(parsedSlug.baseModelId)) {
      const directModel = getModelById(parsedSlug.baseModelId);
      if (directModel && !isWiresealModelAllowedByPrincipal(auth.principal, directModel)) {
        return anthropicErrorResponse(
          403,
          'permission_error',
          `API key scope does not permit model "${directModel.id}".`,
          null,
          'model_not_allowed_for_key',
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
      return anthropicErrorResponse(
        422,
        'invalid_request_error',
        keyLocksZdr
          ? 'Live web search (:online / X-Wireseal-Online) is prohibited for ZDR-locked API keys and cannot be overridden with X-Wireseal-Allow-Online-With-Zdr.'
          : 'Live web search (:online / X-Wireseal-Online) conflicts with Zero-Data-Retention (:zdr). Pass X-Wireseal-Allow-Online-With-Zdr: true to explicitly override.',
        null,
        'zdr_online_conflict',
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
      const redacted = redactNormalizedChatRequest(openAiReq, redactMode);
      openAiReq = redacted.request;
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
      const compacted = compactNormalizedChatRequest(openAiReq);
      openAiReq = compacted.request;
      compactionStats = compacted.stats;
    }

    const preferNativeJsonSchema = extractJsonSchemaSpec(openAiReq.response_format) !== null;
    const requestSha256Promise = sha256Hex(rawBodyText);

    const cacheDecision = resolveEdgeCacheDecision({
      headers: c.req.raw.headers,
      modifiers: effectiveModifiers,
      principal: auth.principal,
      temperature: openAiReq.temperature,
      zdrOnly: effectiveZdrOnly,
      stream: openAiReq.stream,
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
        endpoint: '/v1/messages',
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
          ...openAiReq,
          model: parsedSlug.baseModelId,
          ...(revision ? { combo: revision } : {}),
        },
      });
      const parsedHit = parseCachedLlmReply(
        await readEdgeResponseCache(edgeCacheUrl, runtime.now(), featureFlags.killedProviders, c.req.raw.signal),
        {
          protocol: 'messages', pinnedModel: canonicalPinnedModelId, providerPrefs,
          requireStructured: preferNativeJsonSchema,
          declaredTools, declaredToolSchemas, parallelToolCalls: translatedOpenAiReq.parallel_tool_calls,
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
          return anthropicErrorResponse(
            429,
            'rate_limit_error',
            `Quota exceeded (${hitQuota.reason}). Retry after ${hitQuota.retryAfterSeconds}s.`,
            hitQuota.retryAfterSeconds,
            hitQuota.reason,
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
            modelRequested: mappedFrom ?? effectiveModel,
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
            return anthropicErrorResponse(503, 'api_error', err.message, null, 'signing_key_unavailable');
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
          ...(mappedFrom ? { mappedFrom } : {}),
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
              modelRequested: mappedFrom ?? effectiveModel,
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
      messages: openAiReq.messages,
    });

    const estimatedTokens = estimateTokens(rawBodyText, anthropicReq.max_tokens);
    const preQuotaSource =
      auth.principal.isPlayground && !auth.principal.statelessProviderKey
        ? ('sandbox' as const)
        : (auth.principal.statelessProviderAuth ?? ('byok' as const));

    const thinkingBudgetTokens =
      anthropicReq.thinking?.type === 'enabled'
        ? (anthropicReq.thinking.budget_tokens ?? 4096)
        : undefined;

    let plan;
    try {
      plan = await planRouteExecution({
        featureFlags,
        requestedModel: effectiveModel,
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
          messages: openAiReq.messages,
          ...(openAiReq.tools ? { tools: openAiReq.tools } : {}),
          ...(openAiReq.reasoning_effort ? { reasoningEffort: openAiReq.reasoning_effort } : {}),
          ...(thinkingBudgetTokens !== undefined ? { thinkingBudgetTokens } : {}),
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
        return anthropicErrorResponse(
          err.status,
          mapStatusToAnthropicErrorType(err.status),
          err.message,
          err.retryAfterSeconds,
          err.code,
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
          request: openAiReq,
          fetchImpl: runtime.fetchImpl,
          nowMs: runtime.now(),
          zdrOnly: plan.zdrOnly,
          byokSearchKeys,
        });
        openAiReq = grounded.request;
        webSearchOutcome = grounded.outcome;
      }
      routed = await executeRoutedInference({
        plan,
        request: openAiReq,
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
        return anthropicErrorResponse(503, 'api_error', err.message, null, 'signing_key_unavailable');
      }
      if (err instanceof ClientAbortedError) {
        return new Response(null, { status: 499 });
      }
      if (err instanceof SecurityPolicyError) {
        return anthropicErrorResponse(403, 'permission_error', err.message, null, err.code);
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
        return anthropicErrorResponse(
          err.status,
          mapStatusToAnthropicErrorType(err.status),
          err.message,
          err.retryAfterSeconds,
          err.code,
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
        return anthropicErrorResponse(
          err.status,
          mapStatusToAnthropicErrorType(err.status),
          err.message,
          err.retryAfterSeconds,
          err.code,
          rlHeaders,
          err.wireseal ? { wireseal: err.wireseal } : undefined,
        );
      }
      throw err;
    }

    const webCitationsHeader = webSearchOutcome?.active
      ? encodeWebCitationsHeader(webSearchOutcome.sources)
      : undefined;

    const requestedModelForAudit = mappedFrom ?? routed.requestedModelId;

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
          responseFormat: openAiReq.response_format,
          provider: routed.candidate.route.provider,
          request: { ...openAiReq, zdrRequired: plan.zdrOnly },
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

      const unmaskedCompletion = unmaskOpenAiCompletion(processedCompletion, redactSession);
      const upstreamRateLimit = toProviderRateLimitSnapshot(
        routed.candidate.route.provider,
        finalRateLimitHints,
        finalRateLimitObservedAtMs ?? finalRateLimitHints?.observedAtMs ?? runtime.now(),
      );
      const toolInspection = inspectOpenAiCompletionToolCalls(
        unmaskedCompletion,
        declaredTools,
        declaredToolSchemas,
      );
      const policyError = toolPolicyError(toolInspection, translatedOpenAiReq.parallel_tool_calls, receiptId);
      const isBlockedToolCall = policyError !== null;
      const responseBodyText = JSON.stringify(
        policyError
          ? { type: 'error', error: { type: 'api_error', ...policyError } }
          : openAiToAnthropicResponse(unmaskedCompletion, routed.servedModelId),
      );
      const responseSha256 = await sha256Hex(responseBodyText);
      const latencyMs = Math.max(0, runtime.now() - startedAtMs);
      const attemptTtftMs = Math.max(
        0,
        runtime.now() - (routed.attemptStartedAtMs ?? routed.upstream.attemptStartedAtMs ?? startedAtMs),
      );
      const promptTokens = unmaskedCompletion.usage?.prompt_tokens ?? null;
      const completionTokens = unmaskedCompletion.usage?.completion_tokens ?? null;
      const cacheReadTokens = extractCachedReadTokens(unmaskedCompletion.usage);
      const actualTokens = quotaTokenCount(
        promptTokens, completionTokens,
        unmaskedCompletion.usage?.total_tokens, rawBodyText.length + responseBodyText.length,
      );

      if (c.req.raw.signal.aborted) {
        safeWaitUntil(c, settleCancelledInference(c.env, auth.principal, routed, {
          protocol: 'anthropic', modelRequested: requestedModelForAudit,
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
          modelRequested: requestedModelForAudit,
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
          return anthropicErrorResponse(503, 'api_error', err.message, null, 'signing_key_unavailable');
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
        ...(mappedFrom ? { mappedFrom } : {}),
        ...(routed.routeTier ? { routeTier: routed.routeTier } : {}),
        ...(routed.routeReason ? { routeReason: routed.routeReason } : {}),
        ...(routed.queuedMs > 0 ? { queuedMs: routed.queuedMs } : {}),
        hedgeDelayMs: routed.hedgeDelayMs,
        ...(routed.neverStop ? { neverStopActive: true } : {}),
        ...(cacheHeaderStatus ? { cacheStatus: cacheHeaderStatus } : {}),
        ...(cacheReadTokens > 0 ? { cacheReadTokens } : {}),
        ...(structuredOutputStatus ? { structuredOutput: structuredOutputStatus } : {}),
        compatFallbacks,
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
            modelRequested: requestedModelForAudit,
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
            protocol: 'anthropic',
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
        return anthropicErrorResponse(503, 'api_error', err.message, null, 'signing_key_unavailable');
      }
      throw err;
    }

    // Zero-copy pipe:
    // Upstream OpenAI SSE -> Safe-Egress Anti-StealC Firewall -> Anthropic SSE -> Receipt Hashing & Trailer
    const safeEgress = createSafeEgressOpenAiSseStream({
      source: upstreamStream.body,
      parallelToolCalls: translatedOpenAiReq.parallel_tool_calls,
      protocol: 'anthropic',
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

    const anthropicSseStream = createOpenAiToAnthropicSseStream(
      unmaskedOpenAiStream,
      routed.servedModelId,
      `msg_${receiptId.slice(5)}`,
    );

    const { readable, telemetryPromise } = createReceiptHashingStream({
      signal: c.req.raw.signal,
      source: anthropicSseStream,
      startedAtMs,
      attemptStartedAtMs: routed.attemptStartedAtMs ?? upstreamStream.attemptStartedAtMs ?? startedAtMs,
      now: runtime.now,
      streamProtocol: 'anthropic',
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
    persistence: shouldPersist ? (receiptStore ? 'pending' : 'failed') : 'skipped',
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
      compatFallbacks: upstreamStream.compatFallbacks,
      rateLimit: lease.rateLimit,
      ...(mappedFrom ? { mappedFrom } : {}),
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
      // Omit X-Wireseal-Signature upfront on stream: true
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
            protocol: 'anthropic', modelRequested: requestedModelForAudit,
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
            modelRequested: requestedModelForAudit,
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
          protocol: 'anthropic',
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
