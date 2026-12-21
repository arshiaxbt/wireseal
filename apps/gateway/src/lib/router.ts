import {
  ELITE_MODELS,
  getModelById,
  ModelStatusSnapshotSchema,
  resolveModelOrAlias,
  type ModelStatusSnapshot,
  type ProofTier,
  type QuotaSource,
  type UpstreamProviderId,
  type UpstreamRoute,
  type WiresealModel,
} from '@wireseal/shared';
import type { GatewayBindings, ProviderCredentialResolver } from '../env.js';
import { resolveUserProviderCredential, type AuthenticatedPrincipal } from './auth.js';
import {
  dispatchToUpstream,
  UpstreamHttpError,
  type NormalizedChatRequest,
  type UpstreamInvocationResult,
} from './upstreams/index.js';

export const KV_MODELS_STATUS_KEY = 'models:status:latest';
const RETRYABLE_UPSTREAM_STATUSES = new Set([429, 502, 503]);

export class RouteResolutionError extends Error {
  readonly status: 401 | 403 | 404 | 429 | 503;
  readonly code: string;
  readonly retryAfterSeconds: number | null;

  constructor(options: {
    status: 401 | 403 | 404 | 429 | 503;
    code: string;
    message: string;
    retryAfterSeconds?: number | null;
  }) {
    super(options.message);
    this.name = 'RouteResolutionError';
    this.status = options.status;
    this.code = options.code;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
  }
}

export interface RouteCandidate {
  readonly model: WiresealModel;
  readonly route: UpstreamRoute;
  readonly quotaSource: QuotaSource;
  readonly apiKey: string;
  readonly proofTier: ProofTier;
  readonly isFallbackModel: boolean;
}

export interface RoutedExecutionResult {
  readonly requestedModelId: string;
  readonly servedModelId: string;
  readonly candidate: RouteCandidate;
  readonly upstream: UpstreamInvocationResult;
}

/**
 * Loads `models:status:latest` from `GATEWAY_KV` defensively.
 * Accepts map (`Record<string, ModelStatusSnapshot>`), envelope (`{ models: ... }`), or array.
 */
export async function loadModelStatusMap(
  env: GatewayBindings,
): Promise<Map<string, ModelStatusSnapshot>> {
  const result = new Map<string, ModelStatusSnapshot>();
  if (!env.GATEWAY_KV) {
    return result;
  }

  let raw: unknown;
  try {
    raw = await env.GATEWAY_KV.get(KV_MODELS_STATUS_KEY, 'json');
  } catch {
    return result;
  }

  if (!raw || typeof raw !== 'object') {
    return result;
  }

  const candidates: unknown[] = [];
  if (Array.isArray(raw)) {
    candidates.push(...raw);
  } else {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.snapshots)) {
      candidates.push(...obj.snapshots);
    } else if (obj.models && typeof obj.models === 'object' && !Array.isArray(obj.models)) {
      candidates.push(...Object.values(obj.models as Record<string, unknown>));
    } else {
      candidates.push(...Object.values(obj));
    }
  }

  for (const item of candidates) {
    const parsed = ModelStatusSnapshotSchema.safeParse(item);
    if (parsed.success) {
      result.set(parsed.data.modelId, parsed.data);
    }
  }

  return result;
}

function isRouteQuarantined(
  snapshot: ModelStatusSnapshot | undefined,
  provider: UpstreamProviderId,
): boolean {
  if (!snapshot) return false;
  if (snapshot.status === 'quarantined') return true;
  return snapshot.quarantinedProviders.includes(provider);
}

/**
 * Infers the target provider for a stateless `X-Provider-Key` when `X-Wireseal-Provider`
 * was omitted, matching only unambiguous vendor prefixes against routes available on the model.
 */
function inferStatelessProviderFromKey(
  apiKey: string | undefined,
  routes: readonly UpstreamRoute[],
): UpstreamProviderId | undefined {
  if (!apiKey) return undefined;
  const trimmed = apiKey.trim();
  const hasProvider = (provider: UpstreamProviderId) =>
    routes.some((route) => route.provider === provider);

  if (trimmed.startsWith('sk-or-') && hasProvider('openrouter')) return 'openrouter';
  if (trimmed.startsWith('nvapi-') && hasProvider('nvidia-nim')) return 'nvidia-nim';
  if (trimmed.startsWith('AIza') && hasProvider('google-ai-studio')) return 'google-ai-studio';
  if (trimmed.startsWith('gsk_') && hasProvider('groq')) return 'groq';
  if (
    (trimmed.startsWith('kilo_pat_') || trimmed.startsWith('kilo_bot_')) &&
    hasProvider('kilo-gateway')
  ) {
    return 'kilo-gateway';
  }
  if ((trimmed.startsWith('sk_') || trimmed.startsWith('pk_')) && hasProvider('pollinations-byop')) {
    return 'pollinations-byop';
  }
  return undefined;
}

async function resolveRouteCandidatesForModel(options: {
  readonly model: WiresealModel;
  readonly snapshot: ModelStatusSnapshot | undefined;
  readonly principal: AuthenticatedPrincipal;
  readonly env: GatewayBindings;
  readonly zdrOnly: boolean;
  readonly isFallbackModel: boolean;
  readonly defaultStatelessProvider: UpstreamProviderId | undefined;
  readonly runtimeResolver?: ProviderCredentialResolver;
}): Promise<{
  readonly candidates: RouteCandidate[];
  readonly skippedQuarantined: boolean;
  readonly skippedZdr: boolean;
  readonly missingCredential: boolean;
}> {
  const {
    model,
    snapshot,
    principal,
    env,
    zdrOnly,
    isFallbackModel,
    defaultStatelessProvider,
    runtimeResolver,
  } = options;
  const candidates: RouteCandidate[] = [];
  let skippedQuarantined = false;
  let skippedZdr = false;
  let missingCredential = false;

  const sortedRoutes = [...model.routes].sort((a, b) => {
    if (principal.preferredProvider) {
      if (a.provider === principal.preferredProvider && b.provider !== principal.preferredProvider) {
        return -1;
      }
      if (b.provider === principal.preferredProvider && a.provider !== principal.preferredProvider) {
        return 1;
      }
    }
    return a.priority - b.priority;
  });
  const proofTier: ProofTier = snapshot?.proofTier ?? 'T1-Audited';

  for (const route of sortedRoutes) {
    if (zdrOnly && route.privacyPolicy !== 'zdr') {
      skippedZdr = true;
      continue;
    }

    if (isRouteQuarantined(snapshot, route.provider)) {
      skippedQuarantined = true;
      continue;
    }

    // 100% Zero-Operator-AI-Spend: ONLY user-owned OAuth PKCE or BYOK credentials are ever used.
    const userCred = await resolveUserProviderCredential({
      principal,
      provider: route.provider,
      env,
      defaultStatelessProvider,
      runtimeResolver,
    });

    if (userCred) {
      candidates.push({
        model,
        route,
        quotaSource: userCred.quotaSource,
        apiKey: userCred.apiKey,
        proofTier,
        isFallbackModel,
      });
    } else {
      missingCredential = true;
    }
  }

  return { candidates, skippedQuarantined, skippedZdr, missingCredential };
}

export interface RoutePlan {
  readonly requestedModelId: string;
  readonly targetModel: WiresealModel;
  readonly allowFallback: boolean;
  readonly candidates: readonly RouteCandidate[];
}

/**
 * Resolves model or semantic alias, filters quarantined and non-ZDR routes,
 * enforces 100% Zero-Operator-AI-Spend (user OAuth PKCE or BYOK credentials only),
 * enables same-model cross-provider failover across all user-connected routes,
 * and enforces strict Zero-Silent-Fallback to different models unless `allowFallback === true`.
 */
export async function planRouteExecution(options: {
  readonly requestedModel: string;
  readonly allowFallback: boolean;
  readonly principal: AuthenticatedPrincipal;
  readonly env: GatewayBindings;
  readonly resolveProviderCredential?: ProviderCredentialResolver;
}): Promise<RoutePlan> {
  const resolved = resolveModelOrAlias(options.requestedModel);
  if (!resolved) {
    throw new RouteResolutionError({
      status: 404,
      code: 'model_not_found',
      message: `Unknown model "${options.requestedModel}". Query GET /v1/models?include_byok=true for available curated models and semantic aliases.`,
    });
  }

  const zdrOnly = options.principal.zdrOnly;
  const hasAnyZdrRoute = resolved.model.routes.some((r) => r.privacyPolicy === 'zdr');
  if (zdrOnly && !hasAnyZdrRoute && !options.allowFallback) {
    throw new RouteResolutionError({
      status: 403,
      code: 'zdr_policy_violation',
      message: `Model "${resolved.model.id}" does not satisfy the No-Training Only (ZDR) policy.`,
    });
  }

  const statusMap = await loadModelStatusMap(options.env);
  const primarySnapshot = statusMap.get(resolved.model.id);
  const sortedPrimaryRoutes = [...resolved.model.routes].sort((a, b) => a.priority - b.priority);
  const defaultStatelessProvider =
    options.principal.preferredProvider ??
    inferStatelessProviderFromKey(options.principal.statelessProviderKey, sortedPrimaryRoutes) ??
    sortedPrimaryRoutes[0]?.provider;

  const primary = await resolveRouteCandidatesForModel({
    model: resolved.model,
    snapshot: primarySnapshot,
    principal: options.principal,
    env: options.env,
    zdrOnly,
    isFallbackModel: false,
    defaultStatelessProvider,
    runtimeResolver: options.resolveProviderCredential,
  });

  const allCandidates: RouteCandidate[] = [...primary.candidates];

  if (options.allowFallback) {
    const fallbackModelIds: string[] = [];
    if (resolved.alias) {
      fallbackModelIds.push(...resolved.alias.fallbackModelIds);
    } else {
      for (const candidateModel of ELITE_MODELS) {
        if (candidateModel.id !== resolved.model.id && candidateModel.category === resolved.model.category) {
          fallbackModelIds.push(candidateModel.id);
        }
      }
      for (const candidateModel of ELITE_MODELS) {
        if (candidateModel.id !== resolved.model.id && !fallbackModelIds.includes(candidateModel.id)) {
          fallbackModelIds.push(candidateModel.id);
        }
      }
    }

    for (const fallbackId of fallbackModelIds) {
      const fallbackModel = getModelById(fallbackId);
      if (!fallbackModel) continue;
      if (zdrOnly && !fallbackModel.routes.some((r) => r.privacyPolicy === 'zdr')) continue;
      const fb = await resolveRouteCandidatesForModel({
        model: fallbackModel,
        snapshot: statusMap.get(fallbackModel.id),
        principal: options.principal,
        env: options.env,
        zdrOnly,
        isFallbackModel: true,
        defaultStatelessProvider,
        runtimeResolver: options.resolveProviderCredential,
      });
      allCandidates.push(...fb.candidates);
    }
  }

  if (allCandidates.length === 0) {
    if (primary.skippedZdr) {
      throw new RouteResolutionError({
        status: 403,
        code: 'zdr_policy_violation',
        message: `No Zero-Data-Retention (No-Training) upstream route is currently available for "${resolved.model.id}".`,
      });
    }
    if (primary.skippedQuarantined && !primary.missingCredential) {
      throw new RouteResolutionError({
        status: 503,
        code: 'route_quarantined',
        message: `All upstream routes for "${resolved.model.id}" are currently quarantined by authenticity verification. Pass X-Wireseal-Allow-Fallback: true to allow explicit fallback.`,
        retryAfterSeconds: 60,
      });
    }
    throw new RouteResolutionError({
      status: 401,
      code: 'user_credential_required',
      message: `Model "${resolved.model.id}" requires your own free provider credential (connect 1-Click OpenRouter / Pollinations BYOP OAuth or pass X-Provider-Key). Wireseal never uses operator API keys.`,
    });
  }

  return {
    requestedModelId: resolved.requestedId,
    targetModel: resolved.model,
    allowFallback: options.allowFallback,
    candidates: allCandidates,
  };
}

/**
 * Executes an inference request against the planned route candidates:
 * - On upstream `429` / `502` / `503`, automatically fails over to the next user-connected
 *   provider serving the **EXACT SAME canonical model** (never silently downgrades models!).
 * - Switching to a different model ONLY occurs when the caller explicitly passed
 *   `X-Wireseal-Allow-Fallback: true`.
 * - If all connected routes are busy, surfaces an honest `429`/`503` with `retry_after`.
 */
export async function executeRoutedInference(options: {
  readonly plan: RoutePlan;
  readonly request: NormalizedChatRequest;
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
}): Promise<RoutedExecutionResult> {
  const { plan, request, env, fetchImpl, nowMs } = options;
  let lastError: UpstreamHttpError | null = null;
  const attemptedErrors: Array<{
    readonly provider: UpstreamProviderId;
    readonly modelId: string;
    readonly status: number;
    readonly retryAfterSeconds: number | null;
    readonly message: string;
  }> = [];

  for (let i = 0; i < plan.candidates.length; i++) {
    const candidate = plan.candidates[i]!;
    // Defense-in-depth Zero-Silent-Fallback: never execute a different model without explicit opt-in
    if (!plan.allowFallback && (candidate.isFallbackModel || candidate.model.id !== plan.targetModel.id)) {
      break;
    }

    try {
      const upstream = await dispatchToUpstream({
        route: candidate.route,
        servedModelId: candidate.model.id,
        request: {
          ...request,
          model: candidate.route.upstreamModelId,
        },
        env,
        apiKey: candidate.apiKey,
        fetchImpl,
        nowMs,
      });

      return {
        requestedModelId: plan.requestedModelId,
        servedModelId: candidate.model.id,
        candidate,
        upstream,
      };
    } catch (err) {
      if (!(err instanceof UpstreamHttpError)) {
        throw err;
      }
      lastError = err;
      attemptedErrors.push({
        provider: candidate.route.provider,
        modelId: candidate.model.id,
        status: err.status,
        retryAfterSeconds: err.retryAfterSeconds,
        message: err.message,
      });

      // On 4xx client errors (other than 429), do not mask caller/key errors with failover/fallback
      if (err.status >= 400 && err.status < 500 && err.status !== 429) {
        throw err;
      }

      const nextCandidate = plan.candidates[i + 1];
      if (!nextCandidate) {
        break;
      }

      const isSameModelCrossProviderFailover =
        RETRYABLE_UPSTREAM_STATUSES.has(err.status) &&
        !nextCandidate.isFallbackModel &&
        nextCandidate.model.id === plan.targetModel.id;

      if (isSameModelCrossProviderFailover) {
        continue;
      }

      // Strict Zero-Silent-Fallback: never silently retry on a different model unless opted in
      if (!plan.allowFallback) {
        break;
      }
    }
  }

  if (attemptedErrors.length > 1) {
    const anyRateLimited = attemptedErrors.some((entry) => entry.status === 429);
    const retryAfterCandidates = attemptedErrors
      .map((entry) => entry.retryAfterSeconds)
      .filter((sec): sec is number => sec !== null && Number.isFinite(sec) && sec > 0);
    const retryAfterSeconds =
      retryAfterCandidates.length > 0 ? Math.min(...retryAfterCandidates) : 30;
    const providersSummary = attemptedErrors
      .map((entry) => `${entry.provider} (${entry.status})`)
      .join(', ');

    throw new UpstreamHttpError({
      status: anyRateLimited ? 429 : (lastError?.status ?? 503),
      code: anyRateLimited ? 'all_provider_routes_rate_limited' : 'all_provider_routes_unavailable',
      provider: lastError?.provider ?? plan.candidates[0]!.route.provider,
      retryAfterSeconds,
      message: `All connected provider routes for "${plan.targetModel.id}" are currently busy (${providersSummary}). Retry after ${retryAfterSeconds}s.`,
    });
  }

  throw (
    lastError ??
    new RouteResolutionError({
      status: 503,
      code: 'all_routes_exhausted',
      message: `All candidate routes for "${plan.requestedModelId}" failed.`,
      retryAfterSeconds: 30,
    })
  );
}
