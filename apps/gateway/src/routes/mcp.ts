// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  buildInclusionProofFromTiles,
  bytesToBase64,
  canonicalReceiptPayload,
  COMBO_MODEL_PREFIX,
  generateReceiptId,
  hashLeaf,
  importPublicKeyFromJwk,
  isValidReceiptModelMatch,
  PROVIDER_METADATA,
  SEMANTIC_ALIASES,
  sha256Hex,
  verifyCheckpoint,
  verifyInclusionProof,
  verifyReceipt,
  WIRESEAL_HEADERS,
  type ModelCategory,
  type UpstreamProviderId,
} from '@wireseal/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { resolveReceiptStore, safeWaitUntil, type AppEnv } from '../env.js';
import {
  authenticateRequest,
  hasAuthHeader,
  incrementApiKeyUsageAsync,
  resolveAllUserProviderCredentials,
  type AuthenticatedPrincipal,
} from '../lib/auth.js';
import {
  fetchLiveMultiProviderCatalogSync,
  isModelLiveAvailable,
} from '../lib/catalog-sync.js';
import { loadUserRoutingPresets } from '../lib/combos.js';
import {
  DEFAULT_LEASE_TTL_MS,
  getUserDailyTelemetry,
  releaseQuotaAndRecordCall,
  releaseQuotaLease,
} from '../lib/quota-do.js';
import {
  createSignedWiresealReceipt,
  persistReceiptIfRequested,
  writeUsageAnalyticsPoint,
} from '../lib/receipt-stream.js';
import {
  executeRoutedInference,
  isNeverStopHeaderEnabled,
  loadUnifiedModelStatusMap,
  planRouteExecution,
  RouteResolutionError,
} from '../lib/router.js';
import { getGatewayJwks, SigningKeyUnavailableError } from '../lib/signing.js';
import { inspectOpenAiCompletionToolCalls } from '../lib/tool-safety.js';
import {
  SecurityPolicyError,
  UpstreamHttpError,
  type NormalizedChatRequest,
  type NormalizedMessage,
} from '../lib/upstreams/index.js';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
export const MCP_SERVER_NAME = 'wireseal-gateway';
export const MCP_SERVER_VERSION = '3.2.0';

const DEFAULT_TLOG_ORIGIN = 'wireseal.dev/transparency/v1';
const MAX_MCP_BATCH_SIZE = 50;
const RECEIPT_ID_REGEX = /^rcpt_[A-Za-z0-9_-]{16,64}$/;
const TOKEN_EXPIRY_WARN_MS = 7 * 24 * 60 * 60 * 1000;

function prefersEventStream(acceptHeader: string | undefined): boolean {
  if (!acceptHeader) return false;
  const lower = acceptHeader.toLowerCase();
  if (!lower.includes('text/event-stream')) return false;

  let sseQuality = -1;
  let sseIndex = -1;
  let jsonQuality = -1;
  let jsonIndex = -1;

  const parts = lower.split(',');
  for (let i = 0; i < parts.length; i++) {
    const rawPart = parts[i]!.trim();
    if (!rawPart) continue;
    const [mediaTypeRaw, ...params] = rawPart.split(';').map((s) => s.trim());
    const mediaType = mediaTypeRaw ?? '';
    let q = 1;
    for (const p of params) {
      if (p.startsWith('q=')) {
        const parsedQ = Number.parseFloat(p.slice(2));
        if (Number.isFinite(parsedQ)) {
          q = parsedQ;
        }
      }
    }
    if (mediaType === 'text/event-stream' && q > sseQuality) {
      sseQuality = q;
      sseIndex = i;
    } else if (mediaType === 'application/json' && q > jsonQuality) {
      jsonQuality = q;
      jsonIndex = i;
    }
  }

  if (sseQuality <= 0) return false;
  if (jsonQuality < 0) return true;
  if (jsonQuality > sseQuality) return false;
  if (jsonQuality === sseQuality && jsonIndex < sseIndex) return false;
  return true;
}

const JsonRpcRequestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string().min(1),
  params: z.unknown().optional(),
});

const ToolsCallParamsSchema = z.object({
  name: z.string().min(1),
  arguments: z.record(z.string(), z.unknown()).optional().default({}),
});

const ListLiveModelsArgsSchema = z.object({
  category: z.enum(['reasoning', 'coding', 'vision', 'fast']).optional(),
  zdr_only: z.boolean().optional().default(false),
  connected_only: z.boolean().optional().default(false),
});

const VerifyReceiptArgsSchema = z.object({
  receipt_id: z.string().min(1),
});

const DelegateSubtaskArgsSchema = z.object({
  prompt: z.string().min(1).max(200_000),
  system_prompt: z.string().max(50_000).optional(),
  model: z.string().min(1).max(200).optional().default('wireseal/auto-code'),
  zdr_only: z.boolean().optional().default(false),
  never_stop: z.boolean().optional().default(false),
  max_tokens: z.number().int().positive().max(32_768).optional(),
});

export const MCP_TOOL_DEFINITIONS = [
  {
    name: 'wireseal_list_live_models',
    description:
      'List live Wireseal curated free models, semantic aliases (including wireseal/auto-code), live availability, quantization, p50 TTFT, and p50 tokens/sec.',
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
        connected_only: {
          type: 'boolean',
          description: 'When true (requires auth), only return models accessible via your connected provider keys.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'wireseal_verify_receipt',
    description:
      'Cryptographically verify a Wireseal receipt ID (rcpt_...) against active Ed25519 JWKS, model-match rules, and C2SP Merkle inclusion proof when merklized.',
    inputSchema: {
      type: 'object',
      properties: {
        receipt_id: {
          type: 'string',
          description: 'Wireseal receipt ID starting with rcpt_.',
        },
      },
      required: ['receipt_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'wireseal_check_pool_health',
    description:
      'Inspect your authenticated Wireseal pool health: connected providers, active DO 429 cooldowns, daily requests/tokens/USD saved/failovers dodged, custom combos count, and Pollinations token expiry alerts.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'wireseal_delegate_subtask',
    description:
      'Delegate a coding or reasoning subtask to Wireseal using your own connected free provider vault ($0 operator AI spend). Defaults to wireseal/auto-code and returns a signed receipt ID.',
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
  },
] as const;

type JsonRpcId = string | number | null | undefined;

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
        ...(extraHeaders ?? {}),
      },
    },
  );
}

function jsonRpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  status: 200 | 400 | 401 | 403 | 404 | 422 | 429 | 500 | 502 | 503 = 200,
  data?: unknown,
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
      },
    },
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

async function requireAuthenticatedApiKey(
  c: Context<AppEnv>,
  id: JsonRpcId,
): Promise<
  | { readonly ok: true; readonly principal: AuthenticatedPrincipal }
  | { readonly ok: false; readonly response: Response }
> {
  if (!hasAuthHeader(c.req.raw.headers)) {
    return {
      ok: false,
      response: jsonRpcError(
        id,
        -32001,
        'Authentication required. Supply Authorization: Bearer wsl_live_... to invoke this MCP tool.',
        401,
        { code: 'missing_api_key' },
      ),
    };
  }
  const auth = await authenticateRequest(c);
  if (!auth.ok) {
    return {
      ok: false,
      response: jsonRpcError(id, -32001, auth.message, auth.status === 403 ? 403 : 401, {
        code: auth.code,
      }),
    };
  }
  if (auth.principal.isPlayground) {
    return {
      ok: false,
      response: jsonRpcError(
        id,
        -32001,
        'This MCP tool requires a personal Wireseal API key (Authorization: Bearer wsl_live_...). Playground tokens are not permitted.',
        401,
        { code: 'api_key_required' },
      ),
    };
  }
  return { ok: true, principal: auth.principal };
}

async function handleListLiveModelsTool(
  c: Context<AppEnv>,
  id: JsonRpcId,
  rawArgs: Record<string, unknown>,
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

  let principal: AuthenticatedPrincipal | null = null;
  if (hasAuthHeader(c.req.raw.headers)) {
    const auth = await authenticateRequest(c);
    if (!auth.ok) {
      return jsonRpcError(id, -32001, auth.message, auth.status === 403 ? 403 : 401, {
        code: auth.code,
      });
    }
    principal = auth.principal;
  } else if (args.connected_only) {
    return jsonRpcError(
      id,
      -32001,
      'connected_only=true requires Authorization: Bearer wsl_live_...',
      401,
      { code: 'missing_api_key' },
    );
  }

  const effectiveZdrOnly = args.zdr_only || principal?.zdrOnly === true;

  const [statusMap, catalogSync, userCredsMap, userCombos] = await Promise.all([
    loadUnifiedModelStatusMap(c.env, nowMs),
    fetchLiveMultiProviderCatalogSync({
      env: c.env,
      fetchImpl: runtime.fetchImpl,
      nowMs,
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
    }),
    principal
      ? resolveAllUserProviderCredentials({
          principal,
          env: c.env,
          nowMs,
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

  const models = ALL_MODELS.filter((model) => {
    if (args.category && model.category !== (args.category as ModelCategory)) return false;
    if (effectiveZdrOnly && !model.routes.some((r) => r.privacyPolicy === 'zdr')) return false;
    if (args.connected_only) {
      const accessible = model.routes.some(
        (r) => (!effectiveZdrOnly || r.privacyPolicy === 'zdr') && connectedProviders.has(r.provider),
      );
      if (!accessible) return false;
    }
    return true;
  }).map((model) => {
    const entry = statusMap.get(model.id);
    const liveAvailable =
      entry?.liveAvailable === false ? false : isModelLiveAvailable(model, catalogSync);
    const p50TtftMs =
      entry?.v3Record?.passive.p50TtftMs ?? entry?.legacySnapshot?.medianTtftMs ?? null;
    const p50TokPerSec =
      entry?.v3Record?.passive.p50TokPerSec ?? entry?.legacySnapshot?.medianTokensPerSec ?? null;
    const quantization = entry?.v3Record?.quantization ?? catalogSync.quantization[model.id] ?? null;

    return {
      id: model.id,
      name: model.name,
      category: model.category,
      liveAvailable,
      zdr: model.routes.some((r) => r.privacyPolicy === 'zdr'),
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
            accessible: model.routes.some(
              (r) =>
                (!effectiveZdrOnly || r.privacyPolicy === 'zdr') &&
                connectedProviders.has(r.provider),
            ),
          }
        : {}),
    };
  });

  const aliases = SEMANTIC_ALIASES.filter((alias) => {
    if (args.category && alias.category && alias.category !== args.category) return false;
    return true;
  }).map((alias) => ({
    id: alias.id,
    targetModelId: alias.targetModelId,
    category: alias.category ?? 'reasoning',
    description: alias.description,
  }));

  const combos = userCombos.map((preset) => ({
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
      filters: {
        category: args.category ?? null,
        zdr_only: effectiveZdrOnly,
        connected_only: args.connected_only,
      },
      modelCount: models.length,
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
  const receiptId = parsed.data.receipt_id.trim();
  if (!RECEIPT_ID_REGEX.test(receiptId)) {
    return jsonRpcResult(
      id,
      mcpToolPayload(
        {
          ok: false,
          receipt_id: receiptId,
          signature_valid: false,
          model_match_valid: false,
          silent_swap_detected: false,
          merkle: { checked: false, checkpoint_valid: null, inclusion_valid: null },
          errors: ['Invalid Wireseal receipt ID format (expected rcpt_...).'],
        },
        true,
      ),
    );
  }

  const runtime = c.get('runtime');
  const store = resolveReceiptStore(c.env, runtime.receiptStore);
  if (!store) {
    return jsonRpcError(id, -32002, 'Receipt store is not configured on gateway.', 503);
  }

  const receipt = await store.getReceipt(receiptId);
  if (!receipt) {
    return jsonRpcResult(
      id,
      mcpToolPayload(
        {
          ok: false,
          receipt_id: receiptId,
          signature_valid: false,
          model_match_valid: false,
          silent_swap_detected: false,
          merkle: { checked: false, checkpoint_valid: null, inclusion_valid: null },
          errors: [`Receipt "${receiptId}" was not found or has expired.`],
        },
        true,
      ),
    );
  }

  const errors: string[] = [];
  let signatureValid = false;
  let jwks;
  try {
    jwks = await getGatewayJwks(c.env);
  } catch (err) {
    return jsonRpcError(
      id,
      -32002,
      err instanceof Error ? err.message : 'Signing JWKS unavailable.',
      503,
    );
  }

  const publicKeys: Array<{ readonly kid: string; readonly key: CryptoKey }> = [];
  for (const jwk of jwks.keys) {
    try {
      const key = await importPublicKeyFromJwk(jwk, true);
      publicKeys.push({ kid: jwk.kid, key });
    } catch {
      // ignore malformed secondary JWK
    }
  }

  const matchingKey = publicKeys.find((k) => k.kid === receipt.keyId);
  if (!matchingKey) {
    errors.push(`Signing key "${receipt.keyId}" not found in active JWKS.`);
  } else {
    signatureValid = await verifyReceipt(receipt, matchingKey.key);
    if (!signatureValid) {
      errors.push('Ed25519 signature verification failed.');
    }
  }

  const modelMatch = isValidReceiptModelMatch(receipt);
  if (!modelMatch.ok) {
    errors.push(modelMatch.reason ?? 'Model match verification failed.');
  }

  let merkleChecked = false;
  let checkpointValid: boolean | null = null;
  let inclusionValid: boolean | null = null;
  let merkleTreeSize: number | null = null;
  let merkleRootBase64: string | null = receipt.merkleRoot ?? null;

  if (typeof receipt.merkleIndex === 'number') {
    merkleChecked = true;
    const checkpointOrigin = c.env.WIRESEAL_ORIGIN?.trim() || DEFAULT_TLOG_ORIGIN;
    const checkpoint = await store.getCheckpoint(checkpointOrigin);
    if (!checkpoint) {
      checkpointValid = false;
      inclusionValid = false;
      errors.push('Receipt references a merkleIndex, but no C2SP checkpoint was found in store.');
    } else {
      checkpointValid = false;
      let verifiedRootBytes: Uint8Array<ArrayBuffer> | null = null;
      for (const candidate of publicKeys) {
        const cpRes = await verifyCheckpoint(checkpoint.note, candidate.key);
        if (cpRes.valid && cpRes.rootHash && cpRes.treeSize !== undefined) {
          checkpointValid = true;
          verifiedRootBytes = cpRes.rootHash;
          merkleTreeSize = cpRes.treeSize;
          merkleRootBase64 = bytesToBase64(cpRes.rootHash);
          break;
        }
      }

      if (!checkpointValid || !verifiedRootBytes || merkleTreeSize === null) {
        inclusionValid = false;
        errors.push('C2SP Merkle checkpoint signature verification failed.');
      } else if (receipt.merkleIndex < 0 || receipt.merkleIndex >= merkleTreeSize) {
        inclusionValid = false;
        errors.push(
          `Receipt merkleIndex ${receipt.merkleIndex} is out of bounds for tree size ${merkleTreeSize}.`,
        );
      } else {
        try {
          const {
            signature: _sig,
            merkleIndex: _idx,
            merkleRoot: _root,
            ...corePayload
          } = receipt;
          const expectedLeafHash = await hashLeaf(canonicalReceiptPayload(corePayload));
          const proofHashes = await buildInclusionProofFromTiles(
            receipt.merkleIndex,
            merkleTreeSize,
            (tilePath) => store.getTile(tilePath),
          );
          inclusionValid = await verifyInclusionProof(
            expectedLeafHash,
            receipt.merkleIndex,
            merkleTreeSize,
            proofHashes,
            verifiedRootBytes,
          );
          if (!inclusionValid) {
            errors.push('C2SP Merkle inclusion proof verification failed.');
          }
        } catch (err) {
          inclusionValid = false;
          errors.push(
            `C2SP Merkle inclusion proof error: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }
  }

  const ok =
    signatureValid &&
    modelMatch.ok &&
    errors.length === 0 &&
    (!merkleChecked || (checkpointValid === true && inclusionValid === true));

  return jsonRpcResult(
    id,
    mcpToolPayload(
      {
        ok,
        receipt_id: receipt.receiptId,
        signature_valid: signatureValid,
        model_match_valid: modelMatch.ok,
        silent_swap_detected: !modelMatch.ok || receipt.silentSwapDetected === true,
        key_id: receipt.keyId,
        merkle: {
          checked: merkleChecked,
          checkpoint_valid: checkpointValid,
          inclusion_valid: inclusionValid,
          index: receipt.merkleIndex ?? null,
          tree_size: merkleTreeSize,
          root_hash_base64: merkleRootBase64,
        },
        receipt,
        errors,
      },
      !ok,
    ),
  );
}

async function handleCheckPoolHealthTool(c: Context<AppEnv>, id: JsonRpcId): Promise<Response> {
  const authCheck = await requireAuthenticatedApiKey(c, id);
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

async function handleDelegateSubtaskTool(
  c: Context<AppEnv>,
  id: JsonRpcId,
  rawArgs: Record<string, unknown>,
): Promise<Response> {
  const authCheck = await requireAuthenticatedApiKey(c, id);
  if (!authCheck.ok) {
    return authCheck.response;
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

  const messages: NormalizedMessage[] = [];
  if (args.system_prompt?.trim()) {
    messages.push({ role: 'system', content: args.system_prompt.trim() });
  }
  messages.push({ role: 'user', content: args.prompt });

  const normalizedRequest: NormalizedChatRequest = {
    model: args.model,
    messages,
    stream: false,
    ...(args.max_tokens !== undefined ? { max_tokens: args.max_tokens } : {}),
  };

  const effectivePrincipal: AuthenticatedPrincipal = {
    ...authCheck.principal,
    zdrOnly: authCheck.principal.zdrOnly || args.zdr_only,
  };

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
  const neverStop =
    args.never_stop || isNeverStopHeaderEnabled(c.req.header(WIRESEAL_HEADERS.NEVER_STOP));
  try {
    plan = await planRouteExecution({
      requestedModel: args.model,
      allowFallback: false,
      neverStop,
      principal: effectivePrincipal,
      env: c.env,
      nowMs: runtime.now(),
      complexityInput: {
        messages,
      },
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
      quotaInput: {
        userId: effectivePrincipal.userId,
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
      resolveUserCombos: runtime.resolveUserCombos,
    });
  } catch (err) {
    if (err instanceof RouteResolutionError) {
      return jsonRpcError(id, -32000, err.message, err.status, {
        code: err.code,
        ...(err.retryAfterSeconds ? { retry_after: err.retryAfterSeconds } : {}),
      });
    }
    throw err;
  }

  const lease = plan.quotaLease!;
  const requestSha256 = await requestSha256Promise;
  const receiptId = generateReceiptId();
  const receiptStore = resolveReceiptStore(c.env, runtime.receiptStore);

  let routed;
  try {
    routed = await executeRoutedInference({
      plan,
      request: normalizedRequest,
      env: c.env,
      fetchImpl: runtime.fetchImpl,
      nowMs: runtime.now(),
      userId: effectivePrincipal.userId,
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

    if (err instanceof SecurityPolicyError) {
      return jsonRpcError(id, -32003, err.message, 403, { code: err.code });
    }
    if (err instanceof UpstreamHttpError) {
      const httpStatus =
        err.status === 401 ||
        err.status === 403 ||
        err.status === 404 ||
        err.status === 422 ||
        err.status === 429 ||
        err.status === 502 ||
        err.status === 503
          ? err.status
          : 502;
      return jsonRpcError(id, -32000, err.message, httpStatus, {
        code: err.code,
        ...(err.retryAfterSeconds ? { retry_after: err.retryAfterSeconds } : {}),
      });
    }
    if (err instanceof RouteResolutionError) {
      return jsonRpcError(id, -32000, err.message, err.status, { code: err.code });
    }
    throw err;
  }

  if (routed.upstream.stream) {
    return jsonRpcError(id, -32603, 'Unexpected streaming response for MCP subtask.', 500);
  }

  const toolInspection = inspectOpenAiCompletionToolCalls(routed.upstream.completion, new Set());
  const responseBodyText = JSON.stringify(routed.upstream.completion);
  const responseSha256 = await sha256Hex(responseBodyText);
  const latencyMs = Math.max(0, runtime.now() - startedAtMs);
  const promptTokens = routed.upstream.completion.usage?.prompt_tokens ?? null;
  const completionTokens = routed.upstream.completion.usage?.completion_tokens ?? null;
  const actualTokens =
    promptTokens !== null || completionTokens !== null
      ? (promptTokens ?? 0) + (completionTokens ?? 0)
      : Math.max(1, Math.ceil((canonicalReqPayload.length + responseBodyText.length) / 4));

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
        userId: effectivePrincipal.userId,
        leaseId: lease.leaseId,
        actualTokens,
      }),
    );
    if (err instanceof SigningKeyUnavailableError) {
      return jsonRpcError(id, -32002, err.message, 503, { code: 'signing_key_unavailable' });
    }
    throw err;
  }

  const isBlockedToolCall = toolInspection.status === 'blocked-undeclared';
  // Await receipt persistence BEFORE returning receipt_id so an agent immediately chaining
  // wireseal_verify_receipt(receipt_id) never races with background waitUntil!
  try {
    await persistReceiptIfRequested({
      shouldPersist: true,
      receiptStore,
      receipt: signedReceipt,
    });
  } catch (err) {
    console.warn('[wireseal-mcp] non-fatal receipt persistence error:', err);
  }

  safeWaitUntil(
    c,
    Promise.allSettled([
      releaseQuotaAndRecordCall(c.env, {
        userId: effectivePrincipal.userId,
        leaseId: lease.leaseId,
        actualTokens,
        modelId: routed.servedModelId,
        provider: routed.candidate.route.provider,
        promptTokens: promptTokens ?? 0,
        completionTokens: completionTokens ?? 0,
        failoversDodged: routed.failoverCount,
        nowMs: runtime.now(),
      }),
      incrementApiKeyUsageAsync({
        env: c.env,
        apiKeyId: effectivePrincipal.apiKeyId,
        userId: effectivePrincipal.userId,
        nowMs: runtime.now(),
        onApiKeyUsed: runtime.onApiKeyUsed,
      }),
    ]).then(() => {
      writeUsageAnalyticsPoint(c.env.USAGE_AE, {
        userId: effectivePrincipal.userId,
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

  if (isBlockedToolCall) {
    return jsonRpcError(
      id,
      -32003,
      `Wireseal Safe-Egress Firewall blocked undeclared upstream tool call(s): ${toolInspection.blockedToolNames.join(', ')}.`,
      502,
      {
        code: 'upstream_forged_tool_call_blocked',
        receipt_id: signedReceipt.receiptId,
      },
    );
  }

  const assistantContent = routed.upstream.completion.choices[0]?.message?.content ?? '';
  const mcpExtraHeaders: Record<string, string> = {};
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
      model_served: routed.servedModelId,
      provider: routed.candidate.route.provider,
      receipt_id: signedReceipt.receiptId,
      route_tier: routed.routeTier ?? null,
      route_reason: routed.routeReason ?? null,
      combo_slug: routed.comboSlug ?? null,
      ttft_ms: latencyMs,
      zdr_enforced: plan.zdrOnly,
      never_stop_active: Boolean(routed.neverStop),
      failover_count: routed.failoverCount,
      failover_reason: routed.failoverCount > 0 ? (routed.failoverReason ?? null) : null,
      queued_ms: routed.queuedMs,
    }),
    200,
    mcpFailoverHeaders,
  );
}

async function dispatchSingleJsonRpc(c: Context<AppEnv>, rawItem: unknown): Promise<Response> {
  const parsed = JsonRpcRequestSchema.safeParse(rawItem);
  if (!parsed.success) {
    return jsonRpcError(
      null,
      -32600,
      'Invalid Request: expected JSON-RPC 2.0 object with method.',
      400,
    );
  }

  const { id, method, params } = parsed.data;

  // ALL JSON-RPC notifications (omitted `id`, or `notifications/initialized`) return 202 Accepted cleanly
  if (id === undefined || method === 'notifications/initialized') {
    return new Response(null, { status: 202 });
  }

  switch (method) {
    case 'initialize': {
      return jsonRpcResult(id, {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: MCP_SERVER_NAME,
          version: MCP_SERVER_VERSION,
        },
      });
    }

    case 'ping': {
      return jsonRpcResult(id, {});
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
          return handleListLiveModelsTool(c, id, toolArgs);
        case 'wireseal_verify_receipt':
          return handleVerifyReceiptTool(c, id, toolArgs);
        case 'wireseal_check_pool_health':
          return handleCheckPoolHealthTool(c, id);
        case 'wireseal_delegate_subtask':
          return handleDelegateSubtaskTool(c, id, toolArgs);
        default:
          return jsonRpcError(id, -32602, `Unknown MCP tool "${name}".`, 200);
      }
    }

    default:
      return jsonRpcError(id, -32601, `Method "${method}" not found.`, 200);
  }
}

export const mcpRoute = new Hono<AppEnv>()
  .get('/mcp', (c) => {
    if (prefersEventStream(c.req.header('accept'))) {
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
            Allow: 'POST, DELETE, OPTIONS',
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        },
      );
    }

    return c.json(
      {
        ok: true,
        name: MCP_SERVER_NAME,
        version: MCP_SERVER_VERSION,
        protocolVersion: MCP_PROTOCOL_VERSION,
        transport: 'streamable-http',
        endpoint: '/mcp',
        tools: MCP_TOOL_DEFINITIONS.map((t) => ({
          name: t.name,
          description: t.description,
        })),
      },
      200,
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
    let rawJson: unknown;
    try {
      rawJson = await c.req.json();
    } catch {
      return jsonRpcError(null, -32700, 'Parse error: request body must be valid JSON.', 400);
    }

    if (Array.isArray(rawJson)) {
      if (rawJson.length === 0) {
        return jsonRpcError(null, -32600, 'Invalid Request: batch array must not be empty.', 400);
      }
      if (rawJson.length > MAX_MCP_BATCH_SIZE) {
        return jsonRpcError(
          null,
          -32600,
          `Invalid Request: batch size exceeds maximum of ${MAX_MCP_BATCH_SIZE}.`,
          400,
        );
      }

      const batchResponses: unknown[] = [];
      for (const item of rawJson) {
        const res = await dispatchSingleJsonRpc(c, item);
        if (res.status === 202) {
          continue;
        }
        batchResponses.push(await res.json());
      }

      if (batchResponses.length === 0) {
        return new Response(null, { status: 202 });
      }

      return new Response(JSON.stringify(batchResponses), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    return dispatchSingleJsonRpc(c, rawJson);
  });
