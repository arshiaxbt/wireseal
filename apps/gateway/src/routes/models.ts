// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  COMBO_MODEL_PREFIX,
  ELITE_MODELS,
  getMediaModelById,
  getModelById,
  MEDIA_MODELS,
  MEDIA_SEMANTIC_ALIASES,
  PROVIDER_METADATA,
  SEMANTIC_ALIASES,
  UPSTREAM_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type MediaModality,
  type MediaTabGroup,
  type MediaUpstreamRoute,
  type ModelAccessMode,
  type ModelCategory,
  type ModelHealthEntry,
  type ModelHealthSnapshotV1,
  type QuantizationSummary,
  type UpstreamProviderId,
  type UpstreamRoute,
  type UserRoutingPreset,
  type WiresealMediaModel,
  type WiresealModel,
} from '@wireseal/shared';
import { Hono, type Context } from 'hono';
import { cloneMutableResponse, getEdgeCache, safeWaitUntil, type AppEnv } from '../env.js';
import {
  authenticateRequest,
  hasAuthHeader,
  isModelAllowedForPrincipal,
  resolveAllUserProviderCredentials,
  type AuthenticatedPrincipal,
} from '../lib/auth.js';
import {
  fetchLiveMultiProviderCatalogSync,
  isModelLiveAvailable,
  isProviderOfflineInCatalogOrOutages,
  isRouteLiveAvailable,
  readActiveProviderOutages,
  readModelHealthSnapshot,
  type MultiProviderCatalogSyncResult,
  type ProviderOutageEntry,
} from '../lib/catalog-sync.js';
import { loadUserRoutingPresets } from '../lib/combos.js';
import { getRequestFlags } from '../lib/feature-flags.js';
import { maybeTriggerPiggybackCompaction } from '../lib/piggyback-compactor.js';
import {
  isWiresealModelAllowedByPrincipal,
  loadUnifiedModelStatusSnapshot,
  type NormalizedModelStatusEntry,
} from '../lib/router.js';

const MODELS_CACHE_CONTROL = 'public, s-maxage=30, stale-while-revalidate=60';
const MODELS_VARY_HEADER =
  'Authorization, X-API-Key, X-Wireseal-Playground-Token, X-Turnstile-Token, CF-Turnstile-Response, X-Provider-Key';
const CATALOG_CREATED_EPOCH = 1766275200; // 2026-12-21T00:00:00Z
const VALID_PROVIDER_SET = new Set<string>(UPSTREAM_PROVIDER_IDS);

function buildVerificationBlock(
  model: WiresealModel,
  entry: NormalizedModelStatusEntry | undefined,
) {
  if (entry?.legacySnapshot) {
    const snapshot = entry.legacySnapshot;
    return {
      proof_tier: snapshot.proofTier,
      status: snapshot.status,
      trust_score: snapshot.trustScore.total,
      score_breakdown: snapshot.trustScore,
      last_probed_at: snapshot.lastProbedAt,
      pass_rate_24h: snapshot.passRate24h,
      pass_rate_7d: snapshot.passRate7d,
      probe_track: model.probeTrack,
      quarantined_providers: snapshot.quarantinedProviders,
      median_ttft_ms: snapshot.medianTtftMs,
      median_tokens_per_sec: snapshot.medianTokensPerSec,
      latest_receipt_id: snapshot.latestReceiptId ?? null,
      latest_merkle_index: snapshot.latestMerkleIndex ?? null,
    };
  }

  if (entry?.v3Record) {
    const rec = entry.v3Record;
    const honestStatus =
      rec.trustScore?.status ??
      (rec.verificationState === 'traffic-observed'
        ? ('observed' as const)
        : rec.liveAvailable
          ? ('catalog-live' as const)
          : ('stale' as const));
    return {
      proof_tier: rec.trustScore?.proofTier ?? ('T1-Audited' as const),
      status: honestStatus,
      verification_state: rec.verificationState,
      trust_score: rec.trustScore?.total ?? null,
      score_breakdown: rec.trustScore,
      last_probed_at: rec.latestReceiptAt,
      pass_rate_24h:
        rec.passive.observedCalls24h > 0
          ? Number((rec.passive.successCount24h / rec.passive.observedCalls24h).toFixed(3))
          : null,
      pass_rate_7d: null,
      probe_track: model.probeTrack,
      quarantined_providers: [] as string[],
      median_ttft_ms: rec.passive.p50TtftMs,
      median_tokens_per_sec: rec.passive.p50TokPerSec,
      latest_receipt_id: rec.latestReceiptId,
      latest_merkle_index: null,
    };
  }

  return {
    proof_tier: 'T1-Audited' as const,
    status: 'stale' as const,
    trust_score: null,
    score_breakdown: null,
    last_probed_at: null,
    pass_rate_24h: null,
    pass_rate_7d: null,
    probe_track: model.probeTrack,
    quarantined_providers: [] as string[],
    median_ttft_ms: null,
    median_tokens_per_sec: null,
    latest_receipt_id: null,
    latest_merkle_index: null,
  };
}

function buildPrivacyBlock(model: WiresealModel) {
  const hasZdrRoute = model.routes.some((r) => r.privacyPolicy === 'zdr');
  const allRoutesZdr =
    model.routes.length > 0 && model.routes.every((r) => r.privacyPolicy === 'zdr');
  return {
    policy: allRoutesZdr ? 'zdr' : hasZdrRoute ? 'zdr-capable' : model.privacyPolicy,
    zdr: allRoutesZdr,
    zdr_capable: hasZdrRoute,
    all_routes_zdr: allRoutesZdr,
    requires_zdr_modifier: hasZdrRoute && !allRoutesZdr,
    compliance_gate: model.complianceGate ?? null,
  };
}

function resolveLiveTtftMs(entry: NormalizedModelStatusEntry | undefined): number | null {
  if (entry?.v3Record) {
    return entry.v3Record.passive.p50TtftMs;
  }
  if (entry?.legacySnapshot) {
    return entry.legacySnapshot.medianTtftMs;
  }
  return null;
}

function resolveQuantization(
  modelId: string,
  entry: NormalizedModelStatusEntry | undefined,
  catalogQuantization: Readonly<Record<string, QuantizationSummary>>,
): QuantizationSummary | null {
  return entry?.v3Record?.quantization ?? catalogQuantization[modelId] ?? null;
}

function resolveAliasCategory(aliasId: string, targetCategory: ModelCategory): ModelCategory {
  switch (aliasId) {
    case 'wireseal/fast':
      return 'fast';
    case 'wireseal/coding':
    case 'wireseal/auto-code':
      return 'coding';
    case 'wireseal/reasoning':
      return 'reasoning';
    case 'wireseal/vision':
      return 'vision';
    default:
      return targetCategory;
  }
}

function isModelHealthPruned(healthEntry: ModelHealthEntry | undefined): boolean {
  return (
    healthEntry !== undefined &&
    (healthEntry.state === 'pruned' ||
      (healthEntry.totalRoutes > 0 && healthEntry.healthyRoutes === 0))
  );
}

interface LiveRouteCheckContext {
  readonly killedProviders: ReadonlySet<UpstreamProviderId>;
  readonly statusMap: ReadonlyMap<string, NormalizedModelStatusEntry>;
  readonly healthSnapshot: ModelHealthSnapshotV1 | null;
  readonly catalogSync: MultiProviderCatalogSyncResult;
  readonly activeOutages: ReadonlyMap<string, ProviderOutageEntry>;
  readonly nowMs: number;
  readonly includeOffline: boolean;
}

function isLlmRouteLive(
  route: UpstreamRoute,
  healthEntry: ModelHealthEntry | undefined,
  ctx: LiveRouteCheckContext,
): boolean {
  if (ctx.killedProviders.has(route.provider)) return false;
  const routeKey = `${route.provider}:${route.upstreamModelId}`;
  const routeHealth = healthEntry?.routes?.[routeKey];
  if (routeHealth?.state === 'pruned') return false;
  return isRouteLiveAvailable(route, ctx.catalogSync, ctx.activeOutages, ctx.nowMs);
}

function isLlmModelLive(
  model: WiresealModel,
  ctx: LiveRouteCheckContext,
  opts?: { readonly zdrOnly?: boolean; readonly restrictProvider?: UpstreamProviderId },
): boolean {
  const statusEntry = ctx.statusMap.get(model.id);
  const healthEntry = ctx.healthSnapshot?.models[model.id];
  if (isModelHealthPruned(healthEntry)) return false;
  if (statusEntry?.liveAvailable === false) return false;
  if (!isModelLiveAvailable(model, ctx.catalogSync, ctx.activeOutages, ctx.nowMs)) {
    return false;
  }
  const zdrOnly = opts?.zdrOnly === true;
  const restrictProvider = opts?.restrictProvider;
  return model.routes.some(
    (r) =>
      (!zdrOnly || r.privacyPolicy === 'zdr') &&
      (!restrictProvider || r.provider === restrictProvider) &&
      isLlmRouteLive(r, healthEntry, ctx),
  );
}

function isModelAccessibleForUser(
  model: WiresealModel,
  principal: AuthenticatedPrincipal,
  connectedProviders: ReadonlySet<UpstreamProviderId>,
  zdrOnly: boolean,
  ctx: LiveRouteCheckContext,
  restrictProvider?: UpstreamProviderId,
): boolean {
  if (!isWiresealModelAllowedByPrincipal(principal, model)) {
    return false;
  }
  if (!ctx.includeOffline && !isLlmModelLive(model, ctx, { zdrOnly, restrictProvider })) {
    return false;
  }
  const healthEntry = ctx.healthSnapshot?.models[model.id];
  return model.routes.some((r) => {
    if (restrictProvider && r.provider !== restrictProvider) return false;
    if (zdrOnly && r.privacyPolicy !== 'zdr') return false;
    if (!connectedProviders.has(r.provider)) return false;
    if (!ctx.includeOffline && !isLlmRouteLive(r, healthEntry, ctx)) {
      return false;
    }
    return true;
  });
}

function isMediaModelAllowedByPrincipal(
  principal: AuthenticatedPrincipal,
  model: WiresealMediaModel,
): boolean {
  return isModelAllowedForPrincipal(principal, model.id, {
    isZdr: model.routes.some((r) => r.privacyPolicy === 'zdr'),
    isFlagship: false,
    isSubagent: false,
    category: model.modality,
  });
}

function isMediaRouteLive(
  route: MediaUpstreamRoute,
  healthEntry: ModelHealthEntry | undefined,
  ctx: LiveRouteCheckContext,
): boolean {
  if (ctx.killedProviders.has(route.provider)) return false;
  const routeKey = `${route.provider}:${route.upstreamModelId}`;
  const routeHealth = healthEntry?.routes?.[routeKey];
  if (routeHealth?.state === 'pruned') return false;
  return !isProviderOfflineInCatalogOrOutages(
    route.provider,
    ctx.catalogSync,
    ctx.activeOutages,
    ctx.nowMs,
  );
}

function isMediaModelLive(
  model: WiresealMediaModel,
  ctx: LiveRouteCheckContext,
  opts?: { readonly zdrOnly?: boolean; readonly restrictProvider?: UpstreamProviderId },
): boolean {
  const healthEntry = ctx.healthSnapshot?.models[model.id];
  if (isModelHealthPruned(healthEntry)) return false;
  const zdrOnly = opts?.zdrOnly === true;
  const restrictProvider = opts?.restrictProvider;
  return (
    model.routes.length > 0 &&
    model.routes.some(
      (r) =>
        (!zdrOnly || r.privacyPolicy === 'zdr') &&
        (!restrictProvider || r.provider === restrictProvider) &&
        isMediaRouteLive(r, healthEntry, ctx),
    )
  );
}

function isMediaModelAccessibleForUser(
  model: WiresealMediaModel,
  principal: AuthenticatedPrincipal,
  connectedProviders: ReadonlySet<UpstreamProviderId>,
  zdrOnly: boolean,
  ctx: LiveRouteCheckContext,
  restrictProvider?: UpstreamProviderId,
): boolean {
  if (!isMediaModelAllowedByPrincipal(principal, model)) {
    return false;
  }
  const healthEntry = ctx.healthSnapshot?.models[model.id];
  if (!ctx.includeOffline && isModelHealthPruned(healthEntry)) {
    return false;
  }
  return model.routes.some((r) => {
    if (restrictProvider && r.provider !== restrictProvider) return false;
    if (zdrOnly && r.privacyPolicy !== 'zdr') return false;
    if (!connectedProviders.has(r.provider)) return false;
    if (!ctx.includeOffline && !isMediaRouteLive(r, healthEntry, ctx)) {
      return false;
    }
    return true;
  });
}

async function handleListModels(c: Context<AppEnv>): Promise<Response> {
  const isAuthAttempt = hasAuthHeader(c.req.raw.headers);
  const rawConnectedOnly = c.req.query('connected_only')?.trim().toLowerCase();
  const rawIncludeUnconnected = (
    c.req.query('include_unconnected')?.trim() || c.req.query('all')?.trim()
  )?.toLowerCase();

  if (!isAuthAttempt && rawConnectedOnly === 'true') {
    return c.json(
      {
        error: {
          message:
            'Missing authentication. Provide Authorization: Bearer wsl_live_... or x-api-key to filter by connected models.',
          type: 'authentication_error',
          code: 'missing_api_key',
        },
      },
      401,
      {
        'Cache-Control': 'private, no-store',
        Vary: MODELS_VARY_HEADER,
      },
    );
  }

  // The public cache can outlive a Featureflip snapshot, even when no switch is active yet.
  const allowPublicCache = !isAuthAttempt && !c.env.FEATUREFLIP_SERVER_KEY?.trim();
  const edgeCache = allowPublicCache ? getEdgeCache() : null;
  const cacheKey = new Request(c.req.url, { method: 'GET' });

  if (edgeCache) {
    const cached = await edgeCache.match(cacheKey);
    if (cached) {
      const mutable = cloneMutableResponse(cached);
      if (!mutable.headers.has('Vary')) {
        mutable.headers.set('Vary', MODELS_VARY_HEADER);
      }
      return mutable;
    }
  }

  let principal: AuthenticatedPrincipal | null = null;
  if (isAuthAttempt) {
    const auth = await authenticateRequest(c);
    if (!auth.ok) {
      return c.json(
        {
          error: {
            message: auth.message,
            type: 'authentication_error',
            code: auth.code,
          },
        },
        auth.status,
        {
          'Cache-Control': 'private, no-store',
          Vary: MODELS_VARY_HEADER,
        },
      );
    }
    principal = auth.principal;
  }

  // Authenticated personal API keys default to usable-only filtering so IDE / agent clients
  // only see models ready right now via active Free Cloud pools + connected OAuth/BYOK keys.
  // Playground anonymous tokens cannot use zero-signup cloud pools or vault keys, so they keep
  // the full catalog unless ?connected_only=true is explicitly requested.
  const filterToConnected =
    rawConnectedOnly === 'true'
      ? true
      : rawConnectedOnly === 'false'
        ? false
        : rawIncludeUnconnected === 'true' || rawIncludeUnconnected === '1'
          ? false
          : Boolean(principal && !principal.isPlayground);

  const runtime = c.get('runtime');
  const nowMs = runtime.now();
  const rawIncludeByok = c.req.query('include_byok')?.trim().toLowerCase();
  const explicitExcludeByok = rawIncludeByok === 'false';
  const includeMedia = c.req.query('include_media')?.toLowerCase() === 'true';
  const includeOffline = c.req.query('include_offline')?.toLowerCase() === 'true';
  const modalityFilter = c.req.query('modality')?.trim().toLowerCase() as MediaModality | undefined;
  const tabGroupFilter = (
    c.req.query('tab_group') ?? c.req.query('tab')
  )?.trim().toLowerCase() as MediaTabGroup | undefined;
  const flagshipOnly = c.req.query('flagship_only')?.toLowerCase() === 'true';
  const featuredOnly = c.req.query('featured_only')?.toLowerCase() === 'true';
  const subagentOnly = c.req.query('subagent_only')?.toLowerCase() === 'true';
  const zdrOnly =
    c.req.query('zdr')?.toLowerCase() === 'true' ||
    c.req.query('zdr_only')?.toLowerCase() === 'true' ||
    c.req.query('no_training')?.toLowerCase() === 'true' ||
    principal?.zdrOnly === true;
  const category = c.req.query('category')?.trim().toLowerCase() as ModelCategory | undefined;
  const accessMode = c.req.query('access_mode')?.trim().toLowerCase() as
    | ModelAccessMode
    | undefined;
  const rawProvider = c.req.query('provider')?.trim().toLowerCase();
  const providerFilter =
    rawProvider && VALID_PROVIDER_SET.has(rawProvider)
      ? (rawProvider as UpstreamProviderId)
      : undefined;

  const [
    statusSnapshot,
    catalogSync,
    activeOutages,
    healthSnapshot,
    userCredsMap,
    userCombos,
    { killedProviders },
  ] = await Promise.all([
    loadUnifiedModelStatusSnapshot(c.env, nowMs),
    fetchLiveMultiProviderCatalogSync({
      env: c.env,
      fetchImpl: runtime.fetchImpl,
      nowMs,
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
      nonBlockingColdFallback:
        c.env?.ENVIRONMENT === 'production' || c.env?.ENVIRONMENT === 'staging',
    }),
    readActiveProviderOutages(c.env, nowMs),
    readModelHealthSnapshot(c.env, nowMs),
    principal
      ? resolveAllUserProviderCredentials({
          principal,
          env: c.env,
          nowMs,
          fetchImpl: runtime.fetchImpl,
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
      : Promise.resolve<readonly UserRoutingPreset[]>([]),
    getRequestFlags(c, principal?.userId ?? 'anonymous'),
  ]);

  maybeTriggerPiggybackCompaction(c, statusSnapshot);
  const statusMap = statusSnapshot.entries;

  const connectedProviders = new Set<UpstreamProviderId>();
  for (const [provider, creds] of userCredsMap.entries()) {
    if (creds.length > 0) {
      connectedProviders.add(provider);
    }
  }

  const liveRouteCtx: LiveRouteCheckContext = {
    killedProviders,
    statusMap,
    healthSnapshot,
    catalogSync,
    activeOutages,
    nowMs,
    includeOffline,
  };

  const sourceModels =
    accessMode === 'free-byok'
      ? ALL_MODELS.filter((m) => m.accessMode === 'free-byok')
      : accessMode === 'openrouter-free' || explicitExcludeByok
        ? ELITE_MODELS
        : ALL_MODELS;

  const liveOpts = { zdrOnly, restrictProvider: providerFilter };
  const matchesProvider = (model: WiresealModel) =>
    model.routes.some(
      (route) => route.provider === providerFilter && (!zdrOnly || route.privacyPolicy === 'zdr'),
    );

  const allMappedModelEntries = sourceModels
    .filter((model) => {
      if (zdrOnly && !model.routes.some((r) => r.privacyPolicy === 'zdr')) return false;
      if (category && model.category !== category) return false;
      if (flagshipOnly && !model.isFlagship) return false;
      if (featuredOnly && !model.isFeaturedTop) return false;
      if (subagentOnly && !model.isSubagent) return false;
      if (providerFilter && !matchesProvider(model)) return false;
      return true;
    })
    .map((model) => {
      const statusEntry = statusMap.get(model.id);
      const healthEntry = healthSnapshot?.models[model.id];
      const liveAvailable = isLlmModelLive(model, liveRouteCtx, liveOpts);
      const accessible = principal
        ? isModelAccessibleForUser(
            model,
            principal,
            connectedProviders,
            zdrOnly,
            liveRouteCtx,
            providerFilter,
          )
        : false;
      const primaryProvider = model.routes[0]!.provider;
      const freeLimits = PROVIDER_METADATA[primaryProvider].freeLimits;
      const liveTtftMs = resolveLiveTtftMs(statusEntry);
      const quantization = resolveQuantization(model.id, statusEntry, catalogSync.quantization);

      return {
        id: model.id,
        object: 'model' as const,
        created: CATALOG_CREATED_EPOCH,
        owned_by: model.family,
        name: model.name,
        best_for: model.bestFor,
        category: model.category,
        scores: model.scores,
        typical_tok_per_sec: model.typicalTokPerSec,
        access_mode: model.accessMode,
        context_length: model.contextLength,
        max_output_tokens: model.maxOutputTokens,
        input_modalities: model.inputModalities,
        license: model.license,
        popularity_rank: model.popularityRank,
        is_featured_top: model.isFeaturedTop,
        is_elite: model.isElite,
        is_flagship: Boolean(model.isFlagship),
        is_subagent: Boolean(model.isSubagent),
        is_alias: false,
        liveAvailable,
        live_available: liveAvailable,
        description: model.description,
        capabilities: {
          supports_logprobs: model.supportsLogprobs,
          supports_tools: model.supportsTools,
          supports_vision: model.supportsVision,
        },
        routes: model.routes.map((r) => {
          const isZeroSignup = ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider);
          const routeLiveAvailable = isLlmRouteLive(r, healthEntry, liveRouteCtx);
          return {
            provider: r.provider,
            zero_kyc: r.zeroKyc,
            requires_user_credential: isZeroSignup ? false : r.requiresUserCredential,
            credential_mode: isZeroSignup
              ? ('zero-signup' as const)
              : PROVIDER_METADATA[r.provider].oauthSupported
                ? ('oauth-or-byok' as const)
                : ('byok' as const),
            privacy_policy: r.privacyPolicy,
            compliance_gate: r.complianceGate ?? null,
            priority: r.priority,
            live_available: routeLiveAvailable,
          };
        }),
        wireseal_meta: {
          available: liveAvailable,
          health_state: healthEntry?.state ?? (liveAvailable ? 'healthy' : 'pruned'),
          ...(healthEntry?.prunedReason
            ? { pruned_reason: healthEntry.prunedReason }
            : !liveAvailable
              ? { pruned_reason: 'offline' }
              : {}),
        },
        x_accessible: accessible,
        x_zdr: model.routes.length > 0 && model.routes.every((r) => r.privacyPolicy === 'zdr'),
        x_zdr_capable: model.routes.some((r) => r.privacyPolicy === 'zdr'),
        x_zdr_requires_modifier:
          model.routes.some((r) => r.privacyPolicy === 'zdr') &&
          !model.routes.every((r) => r.privacyPolicy === 'zdr'),
        x_free_limits: freeLimits,
        x_reset_schedule: model.resetSchedule,
        x_live_available: liveAvailable,
        x_live_ttft_ms: liveTtftMs,
        x_quantization: quantization,
        x_verification: buildVerificationBlock(model, statusEntry),
        x_privacy: buildPrivacyBlock(model),
      };
    });

  const liveLlmCount = allMappedModelEntries.filter((entry) => entry.liveAvailable).length;
  const modelEntries = allMappedModelEntries.filter(
    (entry) => (includeOffline || entry.liveAvailable) && (!filterToConnected || entry.x_accessible),
  );

  const aliasEntries = SEMANTIC_ALIASES.map((alias) => {
    const target = getModelById(alias.targetModelId);
    if (!target) return null;
    const chainModels: WiresealModel[] = [
      target,
      ...alias.fallbackModelIds
        .map((id) => getModelById(id))
        .filter((m): m is WiresealModel => Boolean(m)),
    ];
    const chainHasZdr = chainModels.some((m) => m.routes.some((r) => r.privacyPolicy === 'zdr'));
    const chainAllZdr =
      chainModels.length > 0 &&
      chainModels.every(
        (m) => m.routes.length > 0 && m.routes.every((r) => r.privacyPolicy === 'zdr'),
      );
    const aliasPrivacy = {
      policy: chainAllZdr ? 'zdr' : chainHasZdr ? 'zdr-capable' : target.privacyPolicy,
      zdr: chainAllZdr,
      zdr_capable: chainHasZdr,
      all_routes_zdr: chainAllZdr,
      requires_zdr_modifier: chainHasZdr && !chainAllZdr,
      compliance_gate: target.complianceGate ?? null,
    };

    const aliasCategory = resolveAliasCategory(alias.id, target.category);
    if (zdrOnly && !chainHasZdr) return null;
    if (category && aliasCategory !== category) return null;
    if (accessMode && target.accessMode !== accessMode) return null;
    if (flagshipOnly && !target.isFlagship) return null;
    if (featuredOnly && !target.isFeaturedTop) return null;
    if (subagentOnly && alias.id !== 'wireseal/subagent' && !target.isSubagent) return null;
    if (providerFilter && !chainModels.some(matchesProvider)) return null;

    const isCompatibleForAlias = (m: WiresealModel): boolean =>
      alias.id !== 'wireseal/vision' || m.supportsVision;

    // Under V3.0 OmniRoute, a semantic alias routes across all compatible live models in ALL_MODELS
    const aliasAccessible = principal
      ? ALL_MODELS.some(
          (m) =>
            isCompatibleForAlias(m) &&
            isModelAccessibleForUser(
              m,
              principal,
              connectedProviders,
              zdrOnly,
              liveRouteCtx,
              providerFilter,
            ),
        )
      : false;

    if (filterToConnected && !aliasAccessible) return null;

    const statusEntry = statusMap.get(target.id);
    const chainLiveAvailable = chainModels.some((m) =>
      isLlmModelLive(m, liveRouteCtx, liveOpts),
    );
    const liveAvailable =
      chainLiveAvailable ||
      ALL_MODELS.some((m) => isCompatibleForAlias(m) && isLlmModelLive(m, liveRouteCtx, liveOpts));
    if (!includeOffline && !liveAvailable) return null;
    const primaryProvider = target.routes[0]!.provider;

    return {
      id: alias.id,
      object: 'model' as const,
      created: CATALOG_CREATED_EPOCH,
      owned_by: 'wireseal',
      name: alias.id,
      best_for: target.bestFor,
      category: aliasCategory,
      scores: target.scores,
      typical_tok_per_sec: target.typicalTokPerSec,
      access_mode: target.accessMode,
      context_length: target.contextLength,
      max_output_tokens: target.maxOutputTokens,
      input_modalities: target.inputModalities,
      license: target.license,
      popularity_rank: target.popularityRank,
      is_featured_top: target.isFeaturedTop,
      is_elite: target.isElite,
      is_flagship: Boolean(target.isFlagship),
      is_alias: true,
      liveAvailable,
      live_available: liveAvailable,
      target_model_id: alias.targetModelId,
      fallback_model_ids: alias.fallbackModelIds,
      description: alias.description,
      capabilities: {
        supports_logprobs: target.supportsLogprobs,
        supports_tools: target.supportsTools,
        supports_vision: target.supportsVision,
      },
      x_accessible: aliasAccessible,
      x_zdr: aliasPrivacy.zdr,
      x_zdr_capable: aliasPrivacy.zdr_capable,
      x_zdr_requires_modifier: aliasPrivacy.requires_zdr_modifier,
      x_free_limits: PROVIDER_METADATA[primaryProvider].freeLimits,
      x_reset_schedule: target.resetSchedule,
      x_live_available: liveAvailable,
      x_live_ttft_ms: resolveLiveTtftMs(statusEntry),
      x_quantization: resolveQuantization(target.id, statusEntry, catalogSync.quantization),
      x_verification: buildVerificationBlock(target, statusEntry),
      x_privacy: aliasPrivacy,
    };
  }).filter((item): item is NonNullable<typeof item> => item !== null);

  const comboEntries = userCombos
    .map((preset) => {
      const effectiveComboZdr = zdrOnly || preset.zdrOnly;
      const resolvedSteps = preset.steps
        .map((step) => ({ step, model: getModelById(step.modelId) }))
        .filter((item): item is { step: (typeof preset.steps)[number]; model: WiresealModel } =>
          Boolean(item.model),
        );
      if (resolvedSteps.length === 0) return null;

      const primaryStepModel = resolvedSteps[0]!.model;
      const hasZdrStep = resolvedSteps.some(({ step, model }) =>
        model.routes.some(
          (r) =>
            r.privacyPolicy === 'zdr' && (!step.provider || r.provider === step.provider),
        ),
      );
      if (zdrOnly && !hasZdrStep) return null;

      if (
        providerFilter &&
        !resolvedSteps.some(
          ({ step, model }) =>
            (!step.provider || step.provider === providerFilter) &&
            matchesProvider(model),
        )
      ) {
        return null;
      }

      const comboAccessible = principal
        ? resolvedSteps.some(({ step, model }) => {
            if (providerFilter && step.provider && step.provider !== providerFilter) return false;
            return isModelAccessibleForUser(
              model,
              principal,
              connectedProviders,
              effectiveComboZdr,
              liveRouteCtx,
              step.provider ?? providerFilter,
            );
          })
        : false;
      if (filterToConnected && !comboAccessible) return null;

      const comboLiveAvailable = resolvedSteps.some(({ step, model }) => {
        if (providerFilter && step.provider && step.provider !== providerFilter) return false;
        return isLlmModelLive(model, liveRouteCtx, {
          zdrOnly: effectiveComboZdr,
          restrictProvider: step.provider ?? providerFilter,
        });
      });
      if (!includeOffline && !comboLiveAvailable) return null;

      const primaryProvider = preset.steps[0]?.provider ?? primaryStepModel.routes[0]!.provider;
      const statusEntry = statusMap.get(primaryStepModel.id);

      return {
        id: `${COMBO_MODEL_PREFIX}${preset.slug}`,
        object: 'model' as const,
        created: Math.floor(Date.parse(preset.createdAt) / 1000) || CATALOG_CREATED_EPOCH,
        owned_by: 'wireseal-combo',
        name: preset.name,
        best_for: `Custom Combo (${preset.steps.length} steps)`,
        category: primaryStepModel.category,
        scores: primaryStepModel.scores,
        typical_tok_per_sec: primaryStepModel.typicalTokPerSec,
        access_mode: primaryStepModel.accessMode,
        context_length: primaryStepModel.contextLength,
        max_output_tokens: primaryStepModel.maxOutputTokens,
        input_modalities: primaryStepModel.inputModalities,
        license: 'User Preset',
        popularity_rank: 1000,
        is_featured_top: false,
        is_elite: false,
        is_flagship: false,
        is_alias: true,
        is_combo: true,
        combo_slug: preset.slug,
        combo_steps: preset.steps,
        liveAvailable: comboLiveAvailable,
        live_available: comboLiveAvailable,
        target_model_id: primaryStepModel.id,
        fallback_model_ids: resolvedSteps.slice(1).map((s) => s.model.id),
        description: `Custom failover combo "${preset.name}" (${preset.steps.map((s) => s.modelId).join(' -> ')}).`,
        capabilities: {
          supports_logprobs: primaryStepModel.supportsLogprobs,
          supports_tools: primaryStepModel.supportsTools,
          supports_vision: resolvedSteps.some((s) => s.model.supportsVision),
        },
        x_accessible: comboAccessible,
        x_zdr: preset.zdrOnly || hasZdrStep,
        x_free_limits: PROVIDER_METADATA[primaryProvider].freeLimits,
        x_reset_schedule: primaryStepModel.resetSchedule,
        x_live_available: comboLiveAvailable,
        x_live_ttft_ms: resolveLiveTtftMs(statusEntry),
        x_quantization: resolveQuantization(
          primaryStepModel.id,
          statusEntry,
          catalogSync.quantization,
        ),
        x_verification: buildVerificationBlock(primaryStepModel, statusEntry),
        x_privacy: {
          policy: preset.zdrOnly || hasZdrStep ? ('zdr' as const) : primaryStepModel.privacyPolicy,
          zdr: preset.zdrOnly || hasZdrStep,
          compliance_gate: null,
        },
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const allMappedMediaEntries =
    includeMedia || modalityFilter || tabGroupFilter
      ? MEDIA_MODELS.filter((m) => {
          if (modalityFilter && m.modality !== modalityFilter) return false;
          if (tabGroupFilter && m.tabGroup !== tabGroupFilter) return false;
          if (zdrOnly && !m.routes.some((r) => r.privacyPolicy === 'zdr')) return false;
          if (flagshipOnly && !m.isFlagship) return false;
          if (providerFilter && !m.routes.some((r) => r.provider === providerFilter)) return false;
          return true;
        }).map((m) => {
          const healthEntry = healthSnapshot?.models[m.id];
          const liveAvailable = isMediaModelLive(m, liveRouteCtx, liveOpts);
          const accessible = principal
            ? isMediaModelAccessibleForUser(
                m,
                principal,
                connectedProviders,
                zdrOnly,
                liveRouteCtx,
                providerFilter,
              )
            : false;
          return {
            id: m.id,
            object: 'model' as const,
            created: CATALOG_CREATED_EPOCH,
            owned_by: m.family,
            name: m.name,
            best_for: m.bestFor,
            modality: m.modality,
            tab_group: m.tabGroup,
            endpoint: m.endpoint,
            power_score: m.powerScore,
            spec_label: m.specLabel,
            speed_label: m.speedLabel,
            access_mode: m.accessMode,
            released_at: m.releasedAt,
            license: m.license,
            is_media: true,
            is_alias: false,
            is_flagship: Boolean(m.isFlagship),
            is_subagent: Boolean(m.isSubagent),
            liveAvailable,
            live_available: liveAvailable,
            x_live_available: liveAvailable,
            x_accessible: accessible,
            description: m.description,
            routes: m.routes.map((r) => ({
              provider: r.provider,
              zero_kyc: r.zeroKyc,
              requires_user_credential: r.requiresUserCredential,
              privacy_policy: r.privacyPolicy,
              compliance_gate: r.complianceGate ?? null,
              priority: r.priority,
              live_available: isMediaRouteLive(r, healthEntry, liveRouteCtx),
            })),
          };
        })
      : [];

  const liveMediaCount = allMappedMediaEntries.filter((entry) => entry.liveAvailable).length;
  const mediaEntries = allMappedMediaEntries.filter(
    (entry) => (includeOffline || entry.liveAvailable) && (!filterToConnected || entry.x_accessible),
  );

  const mediaAliasEntries =
    includeMedia || modalityFilter || tabGroupFilter
      ? MEDIA_SEMANTIC_ALIASES.map((a) => {
          if (modalityFilter && a.modality !== modalityFilter) return null;
          const target = getMediaModelById(a.targetModelId);
          if (tabGroupFilter && (!target || target.tabGroup !== tabGroupFilter)) return null;

          const chainModels: WiresealMediaModel[] = [
            a.targetModelId,
            ...a.fallbackModelIds,
          ]
            .map((id) => getMediaModelById(id))
            .filter((m): m is WiresealMediaModel => Boolean(m));

          if (zdrOnly && !chainModels.some((m) => m.routes.some((r) => r.privacyPolicy === 'zdr'))) {
            return null;
          }
          if (
            providerFilter &&
            !chainModels.some((m) => m.routes.some((r) => r.provider === providerFilter))
          ) {
            return null;
          }

          const aliasAccessible = principal
            ? chainModels.some((m) =>
                isMediaModelAccessibleForUser(
                  m,
                  principal,
                  connectedProviders,
                  zdrOnly,
                  liveRouteCtx,
                  providerFilter,
                ),
              )
            : false;
          if (filterToConnected && !aliasAccessible) return null;

          const aliasLiveAvailable = chainModels.some((m) =>
            isMediaModelLive(m, liveRouteCtx, liveOpts),
          );
          if (!includeOffline && !aliasLiveAvailable) return null;

          return {
            id: a.id,
            object: 'model' as const,
            created: CATALOG_CREATED_EPOCH,
            owned_by: 'wireseal',
            name: a.id,
            modality: a.modality,
            endpoint: a.endpoint,
            target_model_id: a.targetModelId,
            fallback_model_ids: a.fallbackModelIds,
            is_media: true,
            is_alias: true,
            liveAvailable: aliasLiveAvailable,
            live_available: aliasLiveAvailable,
            x_live_available: aliasLiveAvailable,
            x_accessible: aliasAccessible,
            description: a.description,
          };
        }).filter((item): item is NonNullable<typeof item> => item !== null)
      : [];

  const totalLiveModels =
    modalityFilter || tabGroupFilter ? liveMediaCount : liveLlmCount + liveMediaCount;

  const responseData =
    modalityFilter || tabGroupFilter
      ? [...mediaEntries, ...mediaAliasEntries]
      : [...modelEntries, ...aliasEntries, ...comboEntries, ...mediaEntries, ...mediaAliasEntries];

  const enrichedProviders = Object.fromEntries(
    UPSTREAM_PROVIDER_IDS.map((pid) => {
      const meta = PROVIDER_METADATA[pid];
      const isZeroSignup = ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(pid);
      return [
        pid,
        {
          ...meta,
          requires_user_credential: !isZeroSignup,
          credential_mode: isZeroSignup
            ? ('zero-signup' as const)
            : meta.oauthSupported
              ? ('oauth-or-byok' as const)
              : ('byok' as const),
        },
      ];
    }),
  );

  const response = new Response(
    JSON.stringify({
      object: 'list',
      catalog_filter: filterToConnected ? 'usable_only' : 'all',
      total_live_models: totalLiveModels,
      ...(principal ? { authenticated_user: principal.userId, connected_providers: Array.from(connectedProviders) } : {}),
      openrouter_sync: {
        source: catalogSync.openrouter.source,
        synced_at: catalogSync.openrouter.syncedAt,
        live_free_count: catalogSync.openrouter.ids.size,
      },
      catalog_sync: catalogSync.summary,
      providers: enrichedProviders,
      data: responseData,
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': allowPublicCache ? MODELS_CACHE_CONTROL : 'private, no-store',
        Vary: MODELS_VARY_HEADER,
      },
    },
  );

  if (edgeCache) {
    safeWaitUntil(c, edgeCache.put(cacheKey, response.clone()));
  }

  return response;
}

export const modelsRoute = new Hono<AppEnv>()
  .get('/v1/models', handleListModels)
  .get('/api/models', handleListModels);
