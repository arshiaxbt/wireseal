import {
  ELITE_MODELS,
  getModelById,
  isCardFreeCloudflareSlug,
  ModelStatusSnapshotSchema,
  resolveModelOrAlias,
  type ModelStatusSnapshot,
  type ProofTier,
  type QuotaSource,
  type UpstreamProviderId,
  type UpstreamRoute,
  type WiresealModel,
} from '@wireseal/shared';
import type { GatewayBindings } from '../env.js';
import { resolveUserProviderCredential, type AuthenticatedPrincipal } from './auth.js';
import {
  dispatchToUpstream,
  UpstreamHttpError,
  type NormalizedChatRequest,
  type UpstreamInvocationResult,
} from './upstreams/index.js';

export const KV_MODELS_STATUS_KEY = 'models:status:latest';

export class RouteResolutionError extends Error {
  readonly status: 403 | 404 | 429 | 503;
  readonly code: string;
  readonly retryAfterSeconds: number | null;

  constructor(options: {
    status: 403 | 404 | 429 | 503;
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
  readonly apiKey?: string;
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

async function resolveRouteCandidatesForModel(options: {
  readonly model: WiresealModel;
  readonly snapshot: ModelStatusSnapshot | undefined;
  readonly principal: AuthenticatedPrincipal;
  readonly env: GatewayBindings;
  readonly zdrOnly: boolean;
  readonly isFallbackModel: boolean;
}): Promise<{
  readonly candidates: RouteCandidate[];
  readonly skippedQuarantined: boolean;
  readonly skippedZdr: boolean;
}> {
  const { model, snapshot, principal, env, zdrOnly, isFallbackModel } = options;
  const candidates: RouteCandidate[] = [];
  let skippedQuarantined = false;
  let skippedZdr = false;

  const sortedRoutes = [...model.routes].sort((a, b) => {
    if (principal.preferredProvider) {
      if (a.provider === principal.preferredProvider && b.provider !== principal.preferredProvider) {
        return -1;
      }
      if (b.provider === principal.preferredProvider && a.provider !== principal.preferredProvider) {
        return 1;
      }
    }
    if (principal.statelessProviderKey) {
      const aUsesKey = a.provider !== 'cloudflare-workers-ai';
      const bUsesKey = b.provider !== 'cloudflare-workers-ai';
      if (aUsesKey && !bUsesKey) return -1;
      if (!aUsesKey && bUsesKey) return 1;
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

    if (route.provider === 'cloudflare-workers-ai') {
      if (!env.AI || !isCardFreeCloudflareSlug(route.upstreamModelId)) {
        continue;
      }
      candidates.push({
        model,
        route,
        quotaSource: 'sandbox',
        proofTier,
        isFallbackModel,
      });
      continue;
    }

    const userCred = await resolveUserProviderCredential({
      principal,
      provider: route.provider,
      env,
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
      continue;
    }

    if (route.provider === 'groq' && env.GROQ_API_KEY?.trim()) {
      candidates.push({
        model,
        route,
        quotaSource: 'sandbox',
        apiKey: env.GROQ_API_KEY.trim(),
        proofTier,
        isFallbackModel,
      });
      continue;
    }

    if (route.provider === 'openrouter' && env.OPENROUTER_API_KEY?.trim()) {
      candidates.push({
        model,
        route,
        quotaSource: 'sandbox',
        apiKey: env.OPENROUTER_API_KEY.trim(),
        proofTier,
        isFallbackModel,
      });
      continue;
    }

    if (route.provider === 'pollinations') {
      // Pollinations is a legal Zero-KYC instant pool endpoint when configured or enabled.
      const hasExplicitConfig =
        Boolean(env.POLLINATIONS_API_KEY?.trim()) || Boolean(env.POLLINATIONS_BASE_URL?.trim());
      if (hasExplicitConfig || !route.requiresUserCredential) {
        // Only auto-select unconfigured Pollinations if explicitly configured or running in live mode
        // with no higher-priority credentials, avoiding surprise external calls in isolated tests.
        if (hasExplicitConfig) {
          candidates.push({
            model,
            route,
            quotaSource: 'sandbox',
            apiKey: env.POLLINATIONS_API_KEY?.trim() || undefined,
            proofTier,
            isFallbackModel,
          });
        }
      }
      continue;
    }

    if (route.provider === 'nvidia-nim' && env.NVIDIA_NIM_API_KEY?.trim()) {
      candidates.push({
        model,
        route,
        quotaSource: 'sandbox',
        apiKey: env.NVIDIA_NIM_API_KEY.trim(),
        proofTier,
        isFallbackModel,
      });
    }
  }

  return { candidates, skippedQuarantined, skippedZdr };
}

export interface RoutePlan {
  readonly requestedModelId: string;
  readonly targetModel: WiresealModel;
  readonly allowFallback: boolean;
  readonly candidates: readonly RouteCandidate[];
}

/**
 * Resolves model or semantic alias, filters quarantined and non-ZDR routes,
 * and enforces strict Zero-Silent-Fallback unless `allowFallback === true`.
 */
export async function planRouteExecution(options: {
  readonly requestedModel: string;
  readonly allowFallback: boolean;
  readonly principal: AuthenticatedPrincipal;
  readonly env: GatewayBindings;
}): Promise<RoutePlan> {
  const resolved = resolveModelOrAlias(options.requestedModel);
  if (!resolved) {
    throw new RouteResolutionError({
      status: 404,
      code: 'model_not_found',
      message: `Unknown model "${options.requestedModel}". Query GET /v1/models for available Elite-8 models and semantic aliases.`,
    });
  }

  const zdrOnly = options.principal.zdrOnly;
  if (zdrOnly && resolved.model.privacyPolicy !== 'zdr' && !options.allowFallback) {
    throw new RouteResolutionError({
      status: 403,
      code: 'zdr_policy_violation',
      message: `Model "${resolved.model.id}" does not satisfy the No-Training Only (ZDR) policy.`,
    });
  }

  const statusMap = await loadModelStatusMap(options.env);
  const primarySnapshot = statusMap.get(resolved.model.id);

  const primary = await resolveRouteCandidatesForModel({
    model: resolved.model,
    snapshot: primarySnapshot,
    principal: options.principal,
    env: options.env,
    zdrOnly,
    isFallbackModel: false,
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
      if (zdrOnly && fallbackModel.privacyPolicy !== 'zdr') continue;
      const fb = await resolveRouteCandidatesForModel({
        model: fallbackModel,
        snapshot: statusMap.get(fallbackModel.id),
        principal: options.principal,
        env: options.env,
        zdrOnly,
        isFallbackModel: true,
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
    if (primary.skippedQuarantined) {
      throw new RouteResolutionError({
        status: 503,
        code: 'route_quarantined',
        message: `All upstream routes for "${resolved.model.id}" are currently quarantined by authenticity verification. Pass X-Wireseal-Allow-Fallback: true to allow explicit fallback.`,
        retryAfterSeconds: 60,
      });
    }
    throw new RouteResolutionError({
      status: 503,
      code: 'no_available_route',
      message: `No configured Zero-KYC or user-authenticated upstream route is currently available for "${resolved.model.id}". Connect OpenRouter OAuth PKCE / BYOK or pass X-Wireseal-Allow-Fallback: true.`,
      retryAfterSeconds: 30,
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
 * Executes an inference request against the planned route candidates while enforcing
 * strict Zero-Silent-Fallback: on upstream 429/503, returns honest 429/503 with Retry-After
 * unless the caller explicitly opted in via `X-Wireseal-Allow-Fallback: true`.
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

  for (let i = 0; i < plan.candidates.length; i++) {
    const candidate = plan.candidates[i]!;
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

      // Strict Zero-Silent-Fallback: do NOT silently retry on another upstream/model unless opted in!
      if (!plan.allowFallback) {
        throw err;
      }
      // On 4xx client errors (other than 429), do not mask caller errors with fallback
      if (err.status >= 400 && err.status < 500 && err.status !== 429) {
        throw err;
      }
    }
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
