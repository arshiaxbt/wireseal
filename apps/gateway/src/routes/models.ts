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
  type ModelAccessMode,
  type ModelCategory,
  type QuantizationSummary,
  type UpstreamProviderId,
  type UserRoutingPreset,
  type WiresealModel,
} from '@wireseal/shared';
import { Hono, type Context } from 'hono';
import { cloneMutableResponse, getEdgeCache, safeWaitUntil, type AppEnv } from '../env.js';
import {
  authenticateRequest,
  hasAuthHeader,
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
} from '../lib/catalog-sync.js';
import { loadUserRoutingPresets } from '../lib/combos.js';
import { maybeTriggerPiggybackCompaction } from '../lib/piggyback-compactor.js';
import {
  loadUnifiedModelStatusSnapshot,
  type NormalizedModelStatusEntry,
} from '../lib/router.js';

const MODELS_CACHE_CONTROL = 'public, s-maxage=30, stale-while-revalidate=60';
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

function isModelAccessibleForUser(
  model: WiresealModel,
  connectedProviders: ReadonlySet<UpstreamProviderId>,
  zdrOnly: boolean,
): boolean {
  return model.routes.some((r) => {
    if (zdrOnly && r.privacyPolicy !== 'zdr') return false;
    return connectedProviders.has(r.provider);
  });
}

async function handleListModels(c: Context<AppEnv>): Promise<Response> {
  const isAuthAttempt = hasAuthHeader(c.req.raw.headers);
  const connectedOnly = c.req.query('connected_only')?.toLowerCase() === 'true';

  // Only read public Edge Cache on unauthenticated requests!
  const edgeCache = !isAuthAttempt ? getEdgeCache() : null;
  const cacheKey = new Request(c.req.url, { method: 'GET' });

  if (edgeCache) {
    const cached = await edgeCache.match(cacheKey);
    if (cached) {
      return cloneMutableResponse(cached);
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
      );
    }
    principal = auth.principal;
  }

  const runtime = c.get('runtime');
  const nowMs = runtime.now();
  const includeByok = c.req.query('include_byok')?.toLowerCase() !== 'false';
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

  const [statusSnapshot, catalogSync, activeOutages, healthSnapshot, userCredsMap, userCombos] = await Promise.all([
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
  ]);

  maybeTriggerPiggybackCompaction(c, statusSnapshot);
  const statusMap = statusSnapshot.entries;

  const connectedProviders = new Set<UpstreamProviderId>();
  for (const [provider, creds] of userCredsMap.entries()) {
    if (creds.length > 0) {
      connectedProviders.add(provider);
    }
  }

  const sourceModels =
    accessMode === 'free-byok'
      ? ALL_MODELS.filter((m) => m.accessMode === 'free-byok')
      : accessMode === 'openrouter-free'
        ? ELITE_MODELS
        : includeByok || flagshipOnly || featuredOnly || subagentOnly || providerFilter || connectedOnly
          ? ALL_MODELS
          : ELITE_MODELS;

  const modelEntries = sourceModels
    .filter((model) => {
      if (zdrOnly && !model.routes.some((r) => r.privacyPolicy === 'zdr')) return false;
      if (category && model.category !== category) return false;
      if (flagshipOnly && !model.isFlagship) return false;
      if (featuredOnly && !model.isFeaturedTop) return false;
      if (subagentOnly && !model.isSubagent) return false;
      if (providerFilter && !model.routes.some((r) => r.provider === providerFilter)) return false;
      if (connectedOnly && !isModelAccessibleForUser(model, connectedProviders, zdrOnly)) {
        return false;
      }
      return true;
    })
    .map((model) => {
      const statusEntry = statusMap.get(model.id);
      const healthEntry = healthSnapshot?.models[model.id];
      const healthPruned =
        healthEntry !== undefined &&
        (healthEntry.state === 'pruned' ||
          (healthEntry.totalRoutes > 0 && healthEntry.healthyRoutes === 0));
      const liveAvailable = healthPruned
        ? false
        : statusEntry?.liveAvailable === false
          ? false
          : isModelLiveAvailable(model, catalogSync, activeOutages, nowMs);
      const accessible = principal
        ? isModelAccessibleForUser(model, connectedProviders, zdrOnly)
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
          const routeKey = `${r.provider}:${r.upstreamModelId}`;
          const routeHealth = healthEntry?.routes?.[routeKey];
          const routeLiveAvailable =
            routeHealth?.state === 'pruned'
              ? false
              : isRouteLiveAvailable(r, catalogSync, activeOutages, nowMs);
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
    })
    .filter((entry) => includeOffline || entry.liveAvailable);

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
    if (providerFilter && !chainModels.some((m) => m.routes.some((r) => r.provider === providerFilter))) return null;

    // Under V3.0 OmniRoute, a semantic alias is accessible if ANY compatible model is accessible
    const aliasAccessible = principal
      ? ALL_MODELS.some((m) => {
          if (alias.id === 'wireseal/vision' && !m.supportsVision) return false;
          return isModelAccessibleForUser(m, connectedProviders, zdrOnly);
        })
      : false;

    if (connectedOnly && !aliasAccessible) return null;

    const statusEntry = statusMap.get(target.id);
    const liveAvailable = chainModels.some((m) => {
      const mStatus = statusMap.get(m.id);
      const mHealth = healthSnapshot?.models[m.id];
      const mHealthPruned =
        mHealth !== undefined &&
        (mHealth.state === 'pruned' || (mHealth.totalRoutes > 0 && mHealth.healthyRoutes === 0));
      if (mHealthPruned || mStatus?.liveAvailable === false) return false;
      return isModelLiveAvailable(m, catalogSync, activeOutages, nowMs);
    });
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

      const comboAccessible = resolvedSteps.some(({ step, model }) =>
        model.routes.some((r) => {
          if (effectiveComboZdr && r.privacyPolicy !== 'zdr') return false;
          if (step.provider && r.provider !== step.provider) return false;
          return connectedProviders.has(r.provider);
        }),
      );
      if (connectedOnly && !comboAccessible) return null;

      const comboLiveAvailable = resolvedSteps.some(({ model }) => {
        const entry = statusMap.get(model.id);
        const mHealth = healthSnapshot?.models[model.id];
        const mHealthPruned =
          mHealth !== undefined &&
          (mHealth.state === 'pruned' || (mHealth.totalRoutes > 0 && mHealth.healthyRoutes === 0));
        if (mHealthPruned || entry?.liveAvailable === false) return false;
        return isModelLiveAvailable(model, catalogSync, activeOutages, nowMs);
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

  const mediaEntries =
    includeMedia || modalityFilter || tabGroupFilter
      ? MEDIA_MODELS.filter((m) => {
          if (modalityFilter && m.modality !== modalityFilter) return false;
          if (tabGroupFilter && m.tabGroup !== tabGroupFilter) return false;
          if (zdrOnly && !m.routes.some((r) => r.privacyPolicy === 'zdr')) return false;
          if (flagshipOnly && !m.isFlagship) return false;
          if (providerFilter && !m.routes.some((r) => r.provider === providerFilter)) return false;
          return true;
        })
          .map((m) => {
            const liveAvailable =
              m.routes.length > 0 &&
              m.routes.some(
                (r) =>
                  !isProviderOfflineInCatalogOrOutages(
                    r.provider,
                    catalogSync,
                    activeOutages,
                    nowMs,
                  ),
              );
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
              description: m.description,
              routes: m.routes.map((r) => ({
                provider: r.provider,
                zero_kyc: r.zeroKyc,
                requires_user_credential: r.requiresUserCredential,
                privacy_policy: r.privacyPolicy,
                compliance_gate: r.complianceGate ?? null,
                priority: r.priority,
                live_available: !isProviderOfflineInCatalogOrOutages(
                  r.provider,
                  catalogSync,
                  activeOutages,
                  nowMs,
                ),
              })),
            };
          })
          .filter((entry) => includeOffline || entry.liveAvailable)
      : [];

  const mediaAliasEntries =
    includeMedia || modalityFilter || tabGroupFilter
      ? MEDIA_SEMANTIC_ALIASES.filter((a) => {
          if (modalityFilter && a.modality !== modalityFilter) return false;
          if (tabGroupFilter) {
            const target = getMediaModelById(a.targetModelId);
            if (!target || target.tabGroup !== tabGroupFilter) return false;
          }
          return true;
        }).map((a) => ({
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
          description: a.description,
        }))
      : [];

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
        'Cache-Control': principal ? 'private, no-store' : MODELS_CACHE_CONTROL,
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
