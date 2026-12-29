// SPDX-License-Identifier: AGPL-3.0-only
import { MODEL_ROUTE_SCHEMA } from '@wireseal/shared/discovery';
import {
  ALL_MODELS,
  buildInclusionProofFromTiles,
  bytesToBase64,
  canonicalReceiptPayload,
  getAliasById,
  getModelById,
  getNeverStopChainForModel,
  hashLeaf,
  importPublicKeyFromJwk,
  isInlineModelChain,
  isValidReceiptModelMatch,
  JSON_SCHEMA_NATIVE_PROVIDERS,
  parseInlineModelChain,
  parseModelSlugModifiers,
  PROVIDER_METADATA,
  resolveModelOrAlias,
  SEMANTIC_ALIASES,
  verifyCheckpoint,
  verifyInclusionProof,
  verifyReceipt,
  type IncidentRecord,
  type ModelCategory,
  type ModelHealthEntry,
  type UpstreamProviderId,
  type UpstreamRoute,
  type WiresealModel,
} from '@wireseal/shared';
import type { Context } from 'hono';
import { z } from 'zod';
import { resolveReceiptStore, safeWaitUntil, type AppEnv } from '../env.js';
import {
  fetchLiveMultiProviderCatalogSync,
  isModelLiveAvailable,
  isRouteLiveAvailable,
  readActiveProviderOutages,
  readModelHealthSnapshot,
} from './catalog-sync.js';
import { getRequestFlags } from './feature-flags.js';
import { buildObservatorySnapshot } from './live-telemetry.js';
import type { AuthenticatedPrincipal } from './auth.js';
import { isRouteQuarantined, isWiresealModelAllowedByPrincipal, loadUnifiedModelStatusMap } from './router.js';
import { getGatewayJwks } from './signing.js';

const DEFAULT_TLOG_ORIGIN = 'wireseal.dev/transparency/v1';
export const RECEIPT_ID_REGEX = /^rcpt_[A-Za-z0-9_-]{16,64}$/;

export const VerifyReceiptArgsSchema = z.strictObject({
  receipt_id: z.string().min(1),
});

export const PublicListModelsArgsSchema = z.strictObject({
  category: z.enum(['reasoning', 'coding', 'vision', 'fast']).optional(),
  zdr_only: z.boolean().optional().default(false),
});

export const LiveObservatoryArgsSchema = z.strictObject({
  filter: z.enum(['all', 'oauth', 'zdr']).optional().default('all'),
  sort: z.enum(['speed', 'success', 'rate_limit_429']).optional().default('speed'),
});

export const CanRunArgsSchema = z.strictObject({
  model: z.string().trim().min(1).max(512).optional(),
  require_zdr: z.boolean().optional().default(false),
  min_context: z.number().int().positive().max(10_000_000).optional(),
  need_tools: z.boolean().optional().default(false),
  need_json_schema: z.boolean().optional().default(false),
});

export const QUANTIZATION_OUTPUT_SCHEMA = {
  type: ['object', 'null'],
  properties: {
    unknownPct: { type: 'number', minimum: 0, maximum: 100 },
    fourBitPct: { type: 'number', minimum: 0, maximum: 100 },
    fp8PlusPct: { type: 'number', minimum: 0, maximum: 100 },
    endpointCount: { type: 'integer', minimum: 0 },
    uptime30mPct: { type: ['number', 'null'], minimum: 0, maximum: 100 },
    updatedAt: { type: ['string', 'null'], format: 'date-time' },
  },
  required: ['unknownPct', 'fourBitPct', 'fp8PlusPct', 'endpointCount', 'uptime30mPct', 'updatedAt'],
  additionalProperties: false,
} as const;

export const VERIFY_RECEIPT_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    receipt_id: {
      type: 'string',
      description: 'Wireseal receipt ID starting with rcpt_.',
    },
  },
  required: ['receipt_id'],
  additionalProperties: false,
} as const;

export const VERIFY_RECEIPT_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    ok: {
      type: 'boolean',
      description: 'True when all cryptographic and model-match checks succeeded.',
    },
    receipt_id: { type: 'string' },
    signature_valid: { type: 'boolean' },
    model_match_valid: { type: 'boolean' },
    silent_swap_detected: { type: 'boolean' },
    key_id: { type: 'string' },
    merkle: {
      type: 'object',
      properties: {
        checked: { type: 'boolean' },
        checkpoint_valid: { type: ['boolean', 'null'] },
        inclusion_valid: { type: ['boolean', 'null'] },
        index: { type: ['integer', 'null'] },
        tree_size: { type: ['integer', 'null'] },
        root_hash_base64: { type: ['string', 'null'] },
      },
      required: ['checked', 'checkpoint_valid', 'inclusion_valid'],
    },
    receipt: { type: 'object' },
    errors: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'ok',
    'receipt_id',
    'signature_valid',
    'model_match_valid',
    'silent_swap_detected',
    'merkle',
    'errors',
  ],
} as const;

export const PUBLIC_LIST_MODELS_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    category: {
      type: 'string',
      enum: ['reasoning', 'coding', 'vision', 'fast'],
      description: 'Optional category filter for live zero-card free models.',
    },
    zdr_only: {
      type: 'boolean',
      description: 'When true, return only Zero-Data-Retention (ZDR) eligible models.',
    },
  },
  additionalProperties: false,
} as const;

export const PUBLIC_LIST_MODELS_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    generatedAt: { type: 'string' },
    catalogFilter: { type: 'string', enum: ['all'] },
    totalLiveModels: { type: 'integer' },
    filters: {
      type: 'object',
      properties: {
        category: { type: ['string', 'null'] },
        zdr_only: { type: 'boolean' },
      },
      required: ['category', 'zdr_only'],
    },
    modelCount: { type: 'integer' },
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
          oauthAvailable: { type: 'boolean' },
          contextLength: { type: 'integer' },
          supportsTools: { type: 'boolean' },
          supportsVision: { type: 'boolean' },
          p50TtftMs: { type: ['number', 'null'] },
          p50TokPerSec: { type: ['number', 'null'] },
          typicalTokPerSec: { type: 'number' },
          quantization: QUANTIZATION_OUTPUT_SCHEMA,
          providers: { type: 'array', items: { type: 'string' } },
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
} as const;

export const LIVE_OBSERVATORY_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    filter: {
      type: 'string',
      enum: ['all', 'oauth', 'zdr'],
      description: 'Optional provider subset filter (all, oauth for 1-Click OAuth, or zdr for Zero-Data-Retention).',
    },
    sort: {
      type: 'string',
      enum: ['speed', 'success', 'rate_limit_429'],
      description: 'Optional provider ranking sort key (speed, success, or rate_limit_429).',
    },
  },
  additionalProperties: false,
} as const;

export const LIVE_OBSERVATORY_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    object: { type: 'string', const: 'observatory_snapshot' },
    generated_at: { type: 'string' },
    window: { type: 'string', const: '24h' },
    data_source: { type: 'string' },
    filter: { type: 'string', enum: ['all', 'oauth', 'zdr'] },
    sort: { type: 'string', enum: ['speed', 'success', 'rate_limit_429'] },
    summary: {
      type: 'object',
      properties: {
        total_providers: { type: 'integer' },
        zdr_providers: { type: 'integer' },
        oauth_providers: { type: 'integer' },
        observed_providers_24h: { type: 'integer' },
        total_observed_calls_24h: { type: 'integer' },
        global_success_rate_pct: { type: ['number', 'null'] },
        global_429_rate_pct: { type: ['number', 'null'] },
        median_ttft_ms: { type: ['number', 'null'] },
        silent_swaps_24h: { type: 'integer' },
      },
      required: [
        'total_providers',
        'zdr_providers',
        'oauth_providers',
        'observed_providers_24h',
        'total_observed_calls_24h',
        'silent_swaps_24h',
      ],
    },
    silent_swap_alerts: {
      type: 'object',
      properties: {
        total_24h: { type: 'integer' },
        incidents: { type: 'array', items: { type: 'object' } },
      },
      required: ['total_24h', 'incidents'],
    },
    providers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          provider: { type: 'string' },
          name: { type: 'string' },
          authMode: { type: 'string' },
          zdr: { type: 'boolean' },
          activeModelsCount: { type: 'integer' },
          observedCalls24h: { type: 'integer' },
          successRatePct: { type: ['number', 'null'] },
          rateLimit429Pct: { type: ['number', 'null'] },
          p50TtftMs: { type: ['number', 'null'] },
          p95TtftMs: { type: ['number', 'null'] },
          p50TokPerSec: { type: ['number', 'null'] },
          avgLatencyMs: { type: ['number', 'null'] },
          silentSwapCount24h: { type: 'integer' },
          lastObservedAt: { type: ['string', 'null'] },
        },
        required: ['provider', 'name', 'authMode', 'zdr', 'activeModelsCount', 'observedCalls24h'],
      },
    },
    fastest_routes: {
      type: 'array',
      items: { type: 'object' },
    },
  },
  required: [
    'object',
    'generated_at',
    'window',
    'data_source',
    'summary',
    'silent_swap_alerts',
    'providers',
    'fastest_routes',
  ],
} as const;

export const WIRESEAL_CAN_RUN_TOOL_DEFINITION = {
  name: 'wireseal_can_run',
  description:
    'Prompt-free read-only agent preflight tool to negotiate whether a Wireseal model slug (with optional :zdr or :never-stop modifiers) or capability requirement (require_zdr, min_context, need_tools, need_json_schema) can dispatch against live healthy zero-card providers without ever silently downgrading fail-closed :zdr.',
  annotations: {
    title: 'Preflight Capability & ZDR Negotiation',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inputSchema: {
    type: 'object',
    properties: {
      model: {
        type: 'string',
        minLength: 1,
        maxLength: 512,
        description:
          'Optional model ID, semantic alias (e.g. wireseal/auto-code), inline chain, or modifier slug such as :zdr or :never-stop.',
      },
      require_zdr: {
        type: 'boolean',
        description:
          'When true, enforce fail-closed Zero-Data-Retention routing and report HTTP 422 if no live ZDR route exists.',
      },
      min_context: {
        type: 'integer',
        minimum: 1,
        maximum: 10_000_000,
        description: 'Minimum required context window length in tokens.',
      },
      need_tools: {
        type: 'boolean',
        description: 'When true, require a model supporting function / tool calling.',
      },
      need_json_schema: {
        type: 'boolean',
        description:
          'When true, require at least one live route on a provider supporting native json_schema structured outputs.',
      },
    },
    additionalProperties: false,
  },
  outputSchema: {
    type: 'object',
    properties: {
      eligible: {
        type: 'boolean',
        description: 'True when dispatch can proceed under all requested routing and privacy constraints.',
      },
      resolvedModel: {
        type: ['string', 'null'],
        description: 'Canonical Wireseal model ID selected for dispatch, or null if unresolved.',
      },
      statusCodeOnDispatch: {
        type: 'integer',
        description:
          'Predicted HTTP status code on dispatch (200 when eligible, 422 on fail-closed :zdr or capability conflict, 403 for a disallowed model, 404 for unknown model, 503 when offline).',
      },
      eligibleProviders: {
        type: 'array',
        items: { type: 'string' },
        description: 'Live healthy upstream provider IDs eligible to serve the request under active constraints.',
      },
      zdrProviders: {
        type: 'array',
        items: { type: 'string' },
        description: 'Live healthy Zero-Data-Retention upstream provider IDs available for the resolved model.',
      },
      contextLength: {
        type: 'integer',
        description: 'Context window size in tokens of the resolved model (0 when unresolved).',
      },
      conflicts: {
        type: 'array',
        items: { type: 'string' },
        description: 'Ordered list of fail-closed privacy, capability, or availability conflicts.',
      },
      recommendedSlug: {
        type: 'string',
        description:
          'Ready-to-use Wireseal model slug with matching modifiers (never downgrades :zdr).',
      },
    },
    required: [
      'eligible',
      'resolvedModel',
      'statusCodeOnDispatch',
      'eligibleProviders',
      'zdrProviders',
      'contextLength',
      'conflicts',
      'recommendedSlug',
    ],
  },
} as const;

export async function loadMcpLiveCatalog(c: Context<AppEnv>, nowMs: number, userId = 'anonymous') {
  const runtime = c.get('runtime');
  const [statusMap, catalogSync, activeOutages, healthSnapshot, flags] = await Promise.all([
    loadUnifiedModelStatusMap(c.env, nowMs),
    fetchLiveMultiProviderCatalogSync({
      env: c.env,
      fetchImpl: runtime.fetchImpl,
      nowMs,
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
    }),
    readActiveProviderOutages(c.env, nowMs),
    readModelHealthSnapshot(c.env, nowMs),
    getRequestFlags(c, userId),
  ]);

  const isHealthPruned = (healthEntry: ModelHealthEntry | undefined): boolean =>
    healthEntry !== undefined &&
    (healthEntry.state === 'pruned' ||
      (healthEntry.totalRoutes > 0 && healthEntry.healthyRoutes === 0));

  const isRouteHealthyAndLive = (
    route: UpstreamRoute,
    modelId: string,
  ): boolean => {
    if (flags.killedProviders.has(route.provider)) return false;
    if (isRouteQuarantined(statusMap.get(modelId), route.provider)) return false;
    const healthEntry = healthSnapshot?.models[modelId];
    const routeKey = `${route.provider}:${route.upstreamModelId}`;
    if (healthEntry?.routes?.[routeKey]?.state === 'pruned') return false;
    return isRouteLiveAvailable(route, catalogSync, activeOutages, nowMs);
  };

  const isModelHealthyAndLive = (
    model: WiresealModel,
    zdrOnlyFlag = false,
    restrictProvider?: UpstreamProviderId,
  ): boolean => {
    const entry = statusMap.get(model.id);
    const healthEntry = healthSnapshot?.models[model.id];
    if (isHealthPruned(healthEntry)) return false;
    if (entry?.liveAvailable === false) return false;
    if (!isModelLiveAvailable(model, catalogSync, activeOutages, nowMs)) return false;
    return model.routes.some(
      (r) =>
        (!zdrOnlyFlag || r.privacyPolicy === 'zdr') &&
        (!restrictProvider || r.provider === restrictProvider) &&
        isRouteHealthyAndLive(r, model.id),
    );
  };

  return {
    statusMap,
    catalogSync,
    activeOutages,
    healthSnapshot,
    isHealthPruned,
    isRouteHealthyAndLive,
    isModelHealthyAndLive,
  };
}

export async function executeListPublicFreeModels(
  c: Context<AppEnv>,
  args: z.infer<typeof PublicListModelsArgsSchema>,
) {
  const runtime = c.get('runtime');
  const nowMs = runtime.now();
  const { statusMap, catalogSync, isRouteHealthyAndLive, isModelHealthyAndLive } =
    await loadMcpLiveCatalog(c, nowMs);

  const liveModels = ALL_MODELS.filter((model) => {
    if (args.category && model.category !== (args.category as ModelCategory)) return false;
    if (args.zdr_only && !model.routes.some((r) => r.privacyPolicy === 'zdr')) return false;
    return isModelHealthyAndLive(model, args.zdr_only);
  });

  const models = liveModels.map((model) => {
    const entry = statusMap.get(model.id);
    const p50TtftMs =
      entry?.v3Record?.passive.p50TtftMs ?? entry?.legacySnapshot?.medianTtftMs ?? null;
    const p50TokPerSec =
      entry?.v3Record?.passive.p50TokPerSec ?? entry?.legacySnapshot?.medianTokensPerSec ?? null;
    const quantization =
      entry?.v3Record?.quantization ?? catalogSync.quantization[model.id] ?? null;
    const liveRoutes = model.routes.filter((route) =>
      isRouteHealthyAndLive(route, model.id),
    );
    return {
      id: model.id,
      name: model.name,
      category: model.category,
      liveAvailable: true,
      live_available: true,
      routes: model.routes.map((route) => ({
        provider: route.provider,
        live_available: isRouteHealthyAndLive(route, model.id),
      })),
      zdr: liveRoutes.some((r) => r.privacyPolicy === 'zdr'),
      oauthAvailable: liveRoutes.some((r) => PROVIDER_METADATA[r.provider]?.oauthSupported === true),
      contextLength: model.contextLength,
      supportsTools: model.supportsTools,
      supportsVision: model.supportsVision,
      p50TtftMs,
      p50TokPerSec,
      typicalTokPerSec: model.typicalTokPerSec,
      quantization,
      providers: model.routes.map((r) => r.provider),
    };
  });

  const aliases = SEMANTIC_ALIASES.filter((alias) => {
    if (args.category && alias.category && alias.category !== args.category) return false;
    const target = getModelById(alias.targetModelId);
    if (!target) return false;
    const chainModels: WiresealModel[] = [
      target,
      ...alias.fallbackModelIds
        .map((mid) => getModelById(mid))
        .filter((m): m is WiresealModel => Boolean(m)),
    ];
    if (args.zdr_only && !chainModels.some((m) => m.routes.some((r) => r.privacyPolicy === 'zdr'))) {
      return false;
    }
    const isCompatible = (m: WiresealModel): boolean =>
      alias.id !== 'wireseal/vision' || m.supportsVision;
    return (
      chainModels.some((m) => isModelHealthyAndLive(m, args.zdr_only)) ||
      ALL_MODELS.some((m) => isCompatible(m) && isModelHealthyAndLive(m, args.zdr_only))
    );
  }).map((alias) => ({
    id: alias.id,
    targetModelId: alias.targetModelId,
    category: alias.category ?? 'reasoning',
    description: alias.description,
  }));

  return {
    generatedAt: new Date(nowMs).toISOString(),
    catalogFilter: 'all' as const,
    totalLiveModels: liveModels.length,
    filters: {
      category: args.category ?? null,
      zdr_only: args.zdr_only,
    },
    modelCount: models.length,
    models,
    aliases,
  };
}

function buildVerifyReceiptFailurePayload(receiptId: string, errorMessage: string) {
  return {
    ok: false,
    receipt_id: receiptId,
    signature_valid: false,
    model_match_valid: false,
    silent_swap_detected: false,
    merkle: { checked: false, checkpoint_valid: null, inclusion_valid: null },
    errors: [errorMessage],
  };
}

export async function executeVerifyReceiptLookup(
  c: Context<AppEnv>,
  rawReceiptId: string,
): Promise<{ readonly ok: boolean; readonly payload: Record<string, unknown> }> {
  const receiptId = rawReceiptId.trim();
  if (!RECEIPT_ID_REGEX.test(receiptId)) {
    return {
      ok: false,
      payload: buildVerifyReceiptFailurePayload(
        receiptId,
        'Invalid Wireseal receipt ID format (expected rcpt_...).',
      ),
    };
  }

  const runtime = c.get('runtime');
  const store = resolveReceiptStore(c.env, runtime.receiptStore);
  if (!store) {
    return {
      ok: false,
      payload: buildVerifyReceiptFailurePayload(
        receiptId,
        'Receipt store is not configured on gateway.',
      ),
    };
  }

  const receipt = await store.getReceipt(receiptId);
  if (!receipt) {
    return {
      ok: false,
      payload: buildVerifyReceiptFailurePayload(
        receiptId,
        `Receipt "${receiptId}" was not found or has expired.`,
      ),
    };
  }

  const errors: string[] = [];
  let signatureValid = false;
  let jwks;
  try {
    jwks = await getGatewayJwks(c.env);
  } catch (err) {
    return {
      ok: false,
      payload: buildVerifyReceiptFailurePayload(
        receiptId,
        err instanceof Error ? err.message : 'Signing JWKS unavailable.',
      ),
    };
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
    const checkpointOrigin =
      c.env.TLOG_ORIGIN?.trim() || c.env.WIRESEAL_ORIGIN?.trim() || DEFAULT_TLOG_ORIGIN;
    const checkpoint = await store.getCheckpoint(checkpointOrigin);
    if (!checkpoint) {
      checkpointValid = false;
      inclusionValid = false;
      errors.push('Receipt references a merkleIndex, but no C2SP checkpoint was found in store.');
    } else {
      checkpointValid = false;
      let verifiedRootBytes: Uint8Array<ArrayBuffer> | null = null;
      for (const candidate of publicKeys) {
        const cpRes = await verifyCheckpoint(checkpoint.note, candidate.key, checkpointOrigin);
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

  return {
    ok,
    payload: {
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
  };
}

export async function executeGetLiveObservatory(
  c: Context<AppEnv>,
  args: z.infer<typeof LiveObservatoryArgsSchema>,
) {
  const runtime = c.get('runtime');
  const nowMs = runtime.now();
  const receiptStore = resolveReceiptStore(c.env, runtime.receiptStore);

  const sinceMs = nowMs - 86_400_000;
  const [snapshot, recentIncidents] = await Promise.all([
    buildObservatorySnapshot({
      env: c.env,
      fetchImpl: runtime.fetchImpl,
      nowMs,
      receiptStore,
    }),
    receiptStore
      ? receiptStore.listIncidents(25, new Date(sinceMs).toISOString(), {
          silentSwapsOnly: true, untilIso: new Date(nowMs).toISOString(),
        }).catch((): IncidentRecord[] => [])
      : Promise.resolve<IncidentRecord[]>([]),
  ]);

  const swapIncidents = recentIncidents.filter((inc) => {
    const time = Date.parse(inc.createdAt);
    return inc.type === 'silent-swap' && time >= sinceMs && time <= nowMs;
  });
  const recentCounts = new Map<string, number>();
  for (const inc of swapIncidents) {
    recentCounts.set(inc.provider, (recentCounts.get(inc.provider) ?? 0) + 1);
  }
  let providers = snapshot.providers.map((row) => ({
    ...row,
    silentSwapCount24h: Math.max(row.silentSwapCount24h, recentCounts.get(row.provider) ?? 0),
  }));
  const totalSilentSwaps24h = providers.reduce((sum, row) => sum + row.silentSwapCount24h, 0);

  if (args.filter === 'oauth') {
    providers = providers.filter((p) => p.authMode === 'oauth');
  } else if (args.filter === 'zdr') {
    providers = providers.filter((p) => p.zdr);
  }

  providers.sort((a, b) => {
    if (args.sort === 'success') {
      const as = a.successRatePct ?? -1;
      const bs = b.successRatePct ?? -1;
      if (bs !== as) return bs - as;
      return b.activeModelsCount - a.activeModelsCount;
    }
    if (args.sort === 'rate_limit_429') {
      const ar = a.rateLimit429Pct ?? 101;
      const br = b.rateLimit429Pct ?? 101;
      if (ar !== br) return ar - br;
      return b.activeModelsCount - a.activeModelsCount;
    }
    const aMs = a.p50TtftMs ?? 999_999;
    const bMs = b.p50TtftMs ?? 999_999;
    if (aMs !== bMs) return aMs - bMs;
    const aTok = a.p50TokPerSec ?? -1;
    const bTok = b.p50TokPerSec ?? -1;
    if (bTok !== aTok) return bTok - aTok;
    return b.activeModelsCount - a.activeModelsCount;
  });

  return {
    object: snapshot.object,
    generated_at: snapshot.generated_at,
    window: snapshot.window,
    data_source: snapshot.data_source,
    filter: args.filter,
    sort: args.sort,
    summary: {
      ...snapshot.summary,
      silent_swaps_24h: totalSilentSwaps24h,
    },
    silent_swap_alerts: {
      total_24h: totalSilentSwaps24h,
      incidents: swapIncidents.slice(0, 10),
    },
    providers,
    fastest_routes: snapshot.fastest_routes,
  };
}

function formatRecommendedSlug(
  modelId: string,
  modifiers: {
    readonly zdr: boolean;
    readonly neverStop: boolean;
    readonly redact: boolean;
    readonly compact: boolean;
    readonly cache: boolean;
    readonly online: boolean;
  },
): string {
  let slug = modelId;
  if (modifiers.neverStop && !slug.includes(':never-stop') && slug !== 'wireseal/never-stop') {
    slug += ':never-stop';
  }
  if (modifiers.zdr && !slug.includes(':zdr')) {
    slug += ':zdr';
  }
  if (modifiers.redact && !slug.includes(':redact')) {
    slug += ':redact';
  }
  if (modifiers.compact && !slug.includes(':compact')) {
    slug += ':compact';
  }
  if (modifiers.cache && !slug.includes(':cache')) {
    slug += ':cache';
  }
  if (modifiers.online && !modifiers.zdr && !slug.includes(':online')) {
    slug += ':online';
  }
  return slug;
}

export async function executeWiresealCanRun(
  c: Context<AppEnv>,
  args: z.infer<typeof CanRunArgsSchema>,
  principal?: AuthenticatedPrincipal | null,
) {
  const rawModel = args.model?.trim() ?? '';
  const parsedInline = isInlineModelChain(rawModel) ? parseInlineModelChain(rawModel) : null;
  const rejected = (statusCodeOnDispatch: number, conflict: string) => ({
    eligible: false, resolvedModel: null, statusCodeOnDispatch, eligibleProviders: [], zdrProviders: [],
    contextLength: 0, conflicts: [conflict], recommendedSlug: '',
  });
  if (parsedInline?.exceedsMaxSteps) return rejected(422, 'Too many models in inline chain.');
  if (parsedInline && (parsedInline.invalidStep || parsedInline.steps.length < 2 ||
      parsedInline.steps.length !== rawModel.split(',').length)) {
    return rejected(404, 'Unknown or duplicate model in inline chain.');
  }
  const inScope = (model: WiresealModel) => !principal || isWiresealModelAllowedByPrincipal(principal, model);
  const scopeDenied = () => rejected(403, 'API key scope does not permit the requested model.');
  const runtime = c.get('runtime');
  const nowMs = runtime.now();
  const {
    statusMap,
    catalogSync,
    activeOutages,
    healthSnapshot,
    isHealthPruned,
    isRouteHealthyAndLive,
  } = await loadMcpLiveCatalog(c, nowMs, principal?.userId);

  const parsedSlug = rawModel ? parseModelSlugModifiers(rawModel) : null;

  const effectiveZdr =
    principal?.zdrOnly === true || principal?.scopePreset === 'zdr' ||
    args.require_zdr === true ||
    Boolean(parsedSlug?.modifiers.zdr) ||
    Boolean(parsedInline?.modifiers.zdr);
  const effectiveNeverStop =
    Boolean(parsedSlug?.modifiers.neverStop) ||
    Boolean(parsedInline?.modifiers.neverStop) ||
    parsedSlug?.baseModelId === 'wireseal/never-stop';
  const effectiveOnline =
    Boolean(parsedSlug?.modifiers.online) || Boolean(parsedInline?.modifiers.online);
  const effectiveRedact =
    Boolean(parsedSlug?.modifiers.redact) || Boolean(parsedInline?.modifiers.redact);
  const effectiveCompact =
    Boolean(parsedSlug?.modifiers.compact) || Boolean(parsedInline?.modifiers.compact);
  const effectiveCache =
    Boolean(parsedSlug?.modifiers.cache) || Boolean(parsedInline?.modifiers.cache);

  const slugMods = {
    zdr: effectiveZdr,
    neverStop: effectiveNeverStop,
    redact: effectiveRedact,
    compact: effectiveCompact,
    cache: effectiveCache,
    online: effectiveOnline,
  };

  interface ModelEval {
    readonly model: WiresealModel;
    readonly liveRoutes: readonly UpstreamRoute[];
    readonly zdrRoutes: readonly UpstreamRoute[];
    readonly eligibleRoutes: readonly UpstreamRoute[];
    readonly conflicts: readonly string[];
    readonly hasZdrViolation: boolean;
    readonly hasCapabilityViolation: boolean;
  }

  const evaluateModel = (model: WiresealModel): ModelEval => {
    const statusEntry = statusMap.get(model.id);
    const healthEntry = healthSnapshot?.models[model.id];
    const modelLive =
      !isHealthPruned(healthEntry) &&
      statusEntry?.liveAvailable !== false &&
      isModelLiveAvailable(model, catalogSync, activeOutages, nowMs);

    const liveRoutes = modelLive
      ? [...model.routes]
          .sort((a, b) => a.priority - b.priority)
          .filter((r) => isRouteHealthyAndLive(r, model.id))
      : [];
    const zdrRoutes = liveRoutes.filter((r) => r.privacyPolicy === 'zdr');

    const conflicts: string[] = [];
    let hasZdrViolation = false;
    let hasCapabilityViolation = false;

    if (effectiveOnline && effectiveZdr) {
      conflicts.push(
        'Modifier :online conflicts with fail-closed :zdr (Zero-Data-Retention); dispatch fails closed with HTTP 422.',
      );
      hasZdrViolation = true;
    }

    let candidateRoutes = effectiveZdr ? zdrRoutes : liveRoutes;

    if (effectiveZdr && zdrRoutes.length === 0) {
      hasZdrViolation = true;
      conflicts.push(
        `Fail-closed :zdr policy cannot be satisfied: "${model.id}" has no live Zero-Data-Retention (ZDR) routes (non-ZDR providers are never silently downgraded).`,
      );
    } else if (!effectiveZdr && liveRoutes.length === 0) {
      conflicts.push(`Model "${model.id}" has no currently healthy live upstream routes.`);
    }

    if (args.min_context !== undefined && model.contextLength < args.min_context) {
      hasCapabilityViolation = true;
      conflicts.push(
        `Model "${model.id}" context length (${model.contextLength}) is below required min_context (${args.min_context}).`,
      );
    }

    if (args.need_tools && !model.supportsTools) {
      hasCapabilityViolation = true;
      conflicts.push(`Model "${model.id}" does not support function/tool calling.`);
    }

    if (args.need_json_schema) {
      const jsonSchemaRoutes = candidateRoutes.filter((r) =>
        JSON_SCHEMA_NATIVE_PROVIDERS.has(r.provider),
      );
      if (jsonSchemaRoutes.length === 0) {
        hasCapabilityViolation = true;
        if (candidateRoutes.length > 0) {
          conflicts.push(
            `No live ${effectiveZdr ? 'ZDR ' : ''}route for "${model.id}" supports native json_schema structured outputs.`,
          );
        }
      }
      candidateRoutes = jsonSchemaRoutes;
    }

    const eligibleRoutes =
      conflicts.length === 0 ? candidateRoutes : [];

    return {
      model,
      liveRoutes,
      zdrRoutes,
      eligibleRoutes,
      conflicts,
      hasZdrViolation,
      hasCapabilityViolation,
    };
  };

  const uniqueProviders = (routes: readonly UpstreamRoute[]): string[] =>
    Array.from(new Set(routes.map((r) => r.provider)));

  const sortedCatalog = ALL_MODELS.filter(inScope).sort((a, b) => a.popularityRank - b.popularityRank);
  const findBestRecommendation = (): WiresealModel | null => {
    for (const candidate of sortedCatalog) {
      const ev = evaluateModel(candidate);
      if (ev.eligibleRoutes.length > 0 && ev.conflicts.length === 0) {
        return candidate;
      }
    }
    return null;
  };

  // Case 1: No explicit model provided — capability-driven auto-negotiation
  if (!rawModel) {
    if (!sortedCatalog.length) return scopeDenied();
    const best = findBestRecommendation();
    if (best) {
      const ev = evaluateModel(best);
      return {
        eligible: true,
        resolvedModel: best.id,
        statusCodeOnDispatch: 200,
        eligibleProviders: uniqueProviders(ev.eligibleRoutes),
        zdrProviders: uniqueProviders(ev.zdrRoutes),
        contextLength: best.contextLength,
        conflicts: [],
        recommendedSlug: formatRecommendedSlug(best.id, slugMods),
      };
    }

    const conflicts: string[] = [];
    if (effectiveZdr) {
      conflicts.push(
        'No live Zero-Data-Retention (ZDR) model satisfies all requested constraints (fail-closed HTTP 422; non-ZDR routes are never silently downgraded).',
      );
    } else {
      conflicts.push('No live catalog model satisfies all requested capability constraints.');
    }
    if (args.min_context !== undefined) {
      conflicts.push(`Required min_context=${args.min_context} exceeds available matching models.`);
    }
    if (args.need_tools) {
      conflicts.push('Tool calling requirement narrowed eligible models.');
    }
    if (args.need_json_schema) {
      conflicts.push('Native json_schema structured output requirement narrowed eligible providers.');
    }

    return {
      eligible: false,
      resolvedModel: null,
      statusCodeOnDispatch: 422,
      eligibleProviders: [],
      zdrProviders: [],
      contextLength: 0,
      conflicts,
      recommendedSlug: '',
    };
  }

  // Case 2: Explicit model, semantic alias, inline chain, or :never-stop slug provided
  const candidateModels: WiresealModel[] = [];
  const seenIds = new Set<string>();
  const pushModel = (m: WiresealModel | undefined | null) => {
    if (m && inScope(m) && !seenIds.has(m.id)) {
      seenIds.add(m.id);
      candidateModels.push(m);
    }
  };

  if (parsedInline) {
    for (const step of parsedInline.steps) pushModel(step.model);
    if (!candidateModels.length) return scopeDenied();
  } else if (parsedSlug) {
    const alias = getAliasById(parsedSlug.baseModelId);
    if (alias) {
      pushModel(getModelById(alias.targetModelId));
      for (const fb of alias.fallbackModelIds) {
        pushModel(getModelById(fb));
      }
      if (principal && !candidateModels.length) {
        for (const model of sortedCatalog) {
          if (alias.id !== 'wireseal/vision' || model.supportsVision) pushModel(model);
        }
        if (!candidateModels.length) return scopeDenied();
      }
    } else {
      const direct = resolveModelOrAlias(parsedSlug.baseModelId);
      if (direct) {
        if (!inScope(direct.model)) return scopeDenied();
        pushModel(direct.model);
        if (effectiveNeverStop) {
          for (const peerId of getNeverStopChainForModel(rawModel, { zdrOnly: effectiveZdr })) {
            pushModel(getModelById(peerId));
          }
        }
      }
    }
  }

  if (candidateModels.length === 0) {
    const fallbackRec = findBestRecommendation();
    return {
      eligible: false,
      resolvedModel: null,
      statusCodeOnDispatch: effectiveZdr && effectiveOnline ? 422 : 404,
      eligibleProviders: [],
      zdrProviders: [],
      contextLength: 0,
      conflicts: [
        `Model "${parsedSlug?.baseModelId ?? rawModel}" was not found in the Wireseal catalog.`,
      ],
      recommendedSlug: fallbackRec ? formatRecommendedSlug(fallbackRec.id, slugMods) : '',
    };
  }

  // Check primary candidate first, then fallback/never-stop chain when allowed
  const allowChainWalk =
    Boolean(parsedInline) ||
    effectiveNeverStop ||
    Boolean(parsedSlug && getAliasById(parsedSlug.baseModelId));

  const evaluations = (allowChainWalk ? candidateModels : [candidateModels[0]!]).map(evaluateModel);
  const winner = evaluations.find((ev) => ev.conflicts.length === 0 && ev.eligibleRoutes.length > 0);

  if (winner) {
    return {
      eligible: true,
      resolvedModel: winner.model.id,
      statusCodeOnDispatch: 200,
      eligibleProviders: uniqueProviders(winner.eligibleRoutes),
      zdrProviders: uniqueProviders(winner.zdrRoutes),
      contextLength: winner.model.contextLength,
      conflicts: [],
      recommendedSlug: formatRecommendedSlug(winner.model.id, slugMods),
    };
  }

  const primaryEval = evaluations[0]!;
  const statusCodeOnDispatch =
    primaryEval.hasZdrViolation || primaryEval.hasCapabilityViolation || effectiveZdr
      ? 422
      : 503;
  const fallbackRec = findBestRecommendation();

  return {
    eligible: false,
    resolvedModel: primaryEval.model.id,
    statusCodeOnDispatch,
    eligibleProviders: [],
    zdrProviders: uniqueProviders(primaryEval.zdrRoutes),
    contextLength: primaryEval.model.contextLength,
    conflicts: [...primaryEval.conflicts],
    recommendedSlug: fallbackRec ? formatRecommendedSlug(fallbackRec.id, slugMods) : '',
  };
}
