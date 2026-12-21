import {
  generateReceiptId,
  sha256Hex,
  WIRESEAL_HEADERS,
} from '@wireseal/shared';
import { Hono } from 'hono';
import { resolveReceiptStore, safeWaitUntil, type AppEnv } from '../env.js';
import {
  AnthropicMessagesRequestSchema,
  anthropicToOpenAiRequest,
  createOpenAiToAnthropicSseStream,
  openAiToAnthropicResponse,
} from '../lib/anthropic-translator.js';
import { authenticateRequest } from '../lib/auth.js';
import { acquireQuotaLease, DEFAULT_LEASE_TTL_MS, releaseQuotaLease } from '../lib/quota-do.js';
import {
  buildWiresealHeaders,
  createReceiptHashingStream,
  createSignedWiresealReceipt,
  persistReceiptIfRequested,
  shouldPersistReceiptForRequest,
  writeUsageAnalyticsPoint,
} from '../lib/receipt-stream.js';
import {
  executeRoutedInference,
  planRouteExecution,
  RouteResolutionError,
} from '../lib/router.js';
import { SigningKeyUnavailableError } from '../lib/signing.js';
import { SecurityPolicyError, UpstreamHttpError } from '../lib/upstreams/index.js';

function anthropicErrorResponse(
  status: number,
  errorType: string,
  message: string,
  retryAfterSeconds?: number | null,
): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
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
        message,
        ...(retryAfter !== undefined ? { retry_after: retryAfter } : {}),
      },
    }),
    { status, headers },
  );
}

function estimateTokens(rawBody: string, maxTokens: number): number {
  const promptEst = Math.ceil(rawBody.length / 4);
  const completionEst = Math.min(maxTokens, 8192);
  return Math.max(64, promptEst + completionEst);
}

export const messagesRoute = new Hono<AppEnv>().post('/v1/messages', async (c) => {
  const runtime = c.get('runtime');
  const startedAtMs = runtime.now();

  const auth = await authenticateRequest(c);
  if (!auth.ok) {
    return anthropicErrorResponse(auth.status, 'authentication_error', auth.message);
  }

  let rawBodyText: string;
  let parsedJson: unknown;
  try {
    rawBodyText = await c.req.text();
    parsedJson = JSON.parse(rawBodyText) as unknown;
  } catch {
    return anthropicErrorResponse(400, 'invalid_request_error', 'Request body must be valid JSON.');
  }

  const validated = AnthropicMessagesRequestSchema.safeParse(parsedJson);
  if (!validated.success) {
    return anthropicErrorResponse(
      400,
      'invalid_request_error',
      validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  }

  const anthropicReq = validated.data;
  const openAiReq = anthropicToOpenAiRequest(anthropicReq);
  const allowFallback =
    c.req.header(WIRESEAL_HEADERS.ALLOW_FALLBACK)?.trim().toLowerCase() === 'true';

  let plan;
  try {
    plan = await planRouteExecution({
      requestedModel: anthropicReq.model,
      allowFallback,
      principal: auth.principal,
      env: c.env,
      resolveProviderCredential: runtime.resolveProviderCredential,
    });
  } catch (err) {
    if (err instanceof RouteResolutionError) {
      const errType =
        err.status === 404
          ? 'not_found_error'
          : err.status === 401
            ? 'authentication_error'
            : err.status === 403
              ? 'permission_error'
              : 'overloaded_error';
      return anthropicErrorResponse(err.status, errType, err.message, err.retryAfterSeconds);
    }
    throw err;
  }

  const primaryQuotaSource = plan.candidates[0]!.quotaSource;
  const estimatedTokens = estimateTokens(rawBodyText, anthropicReq.max_tokens);

  const lease = await acquireQuotaLease(c.env, {
    userId: auth.principal.userId,
    modelId: plan.targetModel.id,
    estimatedTokens,
    ttlMs: DEFAULT_LEASE_TTL_MS,
    quotaSource: primaryQuotaSource,
    nowMs: runtime.now(),
    limits: {
      ...(auth.principal.rateLimitRpm !== undefined ? { rpm: auth.principal.rateLimitRpm } : {}),
      ...(auth.principal.rateLimitRpd !== undefined ? { rpd: auth.principal.rateLimitRpd } : {}),
      ...(auth.principal.rateLimitTpd !== undefined ? { tpd: auth.principal.rateLimitTpd } : {}),
    },
  });

  if (!lease.allowed) {
    return anthropicErrorResponse(
      429,
      'rate_limit_error',
      `Quota exceeded (${lease.reason}). Retry after ${lease.retryAfterSeconds}s.`,
      lease.retryAfterSeconds,
    );
  }

  const requestSha256 = await sha256Hex(rawBodyText);
  const receiptId = generateReceiptId();
  const shouldPersist = shouldPersistReceiptForRequest({
    headers: c.req.raw.headers,
    isPlayground: auth.principal.isPlayground,
    isLiveProof: auth.principal.isLiveProof,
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
    });
  } catch (err) {
    safeWaitUntil(c, releaseQuotaLease(c.env, { leaseId: lease.leaseId, actualTokens: 0 }));

    if (err instanceof SecurityPolicyError) {
      return anthropicErrorResponse(403, 'permission_error', err.message);
    }
    if (err instanceof UpstreamHttpError) {
      const errType = err.status === 429 ? 'rate_limit_error' : 'overloaded_error';
      return anthropicErrorResponse(err.status, errType, err.message, err.retryAfterSeconds);
    }
    if (err instanceof RouteResolutionError) {
      return anthropicErrorResponse(
        err.status,
        'overloaded_error',
        err.message,
        err.retryAfterSeconds,
      );
    }
    throw err;
  }

  if (!routed.upstream.stream) {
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
      });
    } catch (err) {
      safeWaitUntil(c, releaseQuotaLease(c.env, { leaseId: lease.leaseId, actualTokens }));
      if (err instanceof SigningKeyUnavailableError) {
        return anthropicErrorResponse(503, 'api_error', err.message);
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
      signature: signedReceipt.signature,
    });

    safeWaitUntil(
      c,
      Promise.all([
        releaseQuotaLease(c.env, { leaseId: lease.leaseId, actualTokens }),
        persistReceiptIfRequested({
          shouldPersist,
          receiptStore,
          receipt: signedReceipt,
        }),
      ]).then(() => {
        writeUsageAnalyticsPoint(c.env.USAGE_AE, {
          protocol: 'anthropic',
          modelRequested: signedReceipt.modelRequested,
          modelServed: signedReceipt.modelServed,
          upstreamProvider: signedReceipt.upstreamProvider,
          quotaSource: signedReceipt.quotaSource,
          stream: false,
          status: 200,
          promptTokens,
          completionTokens,
          ttftMs: latencyMs,
          latencyMs,
        });
      }),
    );

    return new Response(responseBodyText, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...wiresealHeaders,
      },
    });
  }

  // Zero-copy pipe: Upstream OpenAI SSE -> Anthropic SSE TransformStream -> Receipt SHA-256 TransformStream
  const anthropicSseStream = createOpenAiToAnthropicSseStream(
    routed.upstream.body,
    routed.servedModelId,
    `msg_${receiptId.slice(5)}`,
  );

  const { readable, telemetryPromise } = createReceiptHashingStream({
    source: anthropicSseStream,
    startedAtMs,
    now: runtime.now,
  });

  const upfrontHeaders = buildWiresealHeaders({
    receiptId,
    modelRequested: routed.requestedModelId,
    modelServed: routed.servedModelId,
    upstreamProvider: routed.candidate.route.provider,
    upstreamRequestId: routed.upstream.upstreamRequestId,
    proofTier: routed.candidate.proofTier,
    quotaSource: routed.candidate.quotaSource,
    // Omit X-Wireseal-Signature upfront on stream: true
  });

  const finalizePromise = telemetryPromise
    .then(async (telemetry) => {
      const actualTokens =
        telemetry.promptTokens !== null || telemetry.completionTokens !== null
          ? (telemetry.promptTokens ?? 0) + (telemetry.completionTokens ?? 0)
          : Math.max(1, Math.ceil((rawBodyText.length + telemetry.bytesStreamed) / 4));

      await releaseQuotaLease(c.env, { leaseId: lease.leaseId, actualTokens });

      const signedReceipt = await createSignedWiresealReceipt({
        env: c.env,
        receiptId,
        modelRequested: routed.requestedModelId,
        modelServed: routed.servedModelId,
        upstreamProvider: routed.candidate.route.provider,
        upstreamRequestId: routed.upstream.upstreamRequestId,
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
      });

      await persistReceiptIfRequested({
        shouldPersist,
        receiptStore,
        receipt: signedReceipt,
      });

      writeUsageAnalyticsPoint(c.env.USAGE_AE, {
        protocol: 'anthropic',
        modelRequested: signedReceipt.modelRequested,
        modelServed: signedReceipt.modelServed,
        upstreamProvider: signedReceipt.upstreamProvider,
        quotaSource: signedReceipt.quotaSource,
        stream: true,
        status: 200,
        promptTokens: telemetry.promptTokens ?? 0,
        completionTokens: telemetry.completionTokens ?? 0,
        ttftMs: telemetry.ttftMs ?? 0,
        latencyMs: telemetry.latencyMs,
      });
    })
    .catch(async () => {
      await releaseQuotaLease(c.env, { leaseId: lease.leaseId, actualTokens: 0 });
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
