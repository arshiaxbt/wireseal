import {
  ALL_MODELS,
  ELITE_MODELS,
  getModelById,
  POLLINATIONS_BYOP_MODELS,
  PROVIDER_METADATA,
  SEMANTIC_ALIASES,
  UPSTREAM_PROVIDER_IDS,
  type ModelAccessMode,
  type ModelCategory,
  type ModelStatusSnapshot,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared';
import { Hono, type Context } from 'hono';
import { getEdgeCache, safeWaitUntil, type AppEnv } from '../env.js';
import {
  fetchLiveMultiProviderCatalogSync,
  isModelLiveAvailable,
  isRouteLiveAvailable,
} from '../lib/catalog-sync.js';
import { loadModelStatusMap } from '../lib/router.js';

const MODELS_CACHE_CONTROL = 'public, s-maxage=30, stale-while-revalidate=60';
const CATALOG_CREATED_EPOCH = 1766275200; // 2026-12-21T00:00:00Z
const VALID_PROVIDER_SET = new Set<string>(UPSTREAM_PROVIDER_IDS);

function buildVerificationBlock(model: WiresealModel, snapshot: ModelStatusSnapshot | undefined) {
  if (!snapshot) {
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

function buildPrivacyBlock(model: WiresealModel) {
  return {
    policy: model.privacyPolicy,
    zdr: model.privacyPolicy === 'zdr',
    compliance_gate: model.complianceGate ?? null,
  };
}

async function handleListModels(c: Context<AppEnv>): Promise<Response> {
  const edgeCache = getEdgeCache();
  const cacheKey = new Request(c.req.url, { method: 'GET' });

  if (edgeCache) {
    const cached = await edgeCache.match(cacheKey);
    if (cached) {
      return cached;
    }
  }

  const runtime = c.get('runtime');
  const includeByok = c.req.query('include_byok')?.toLowerCase() !== 'false';
  const flagshipOnly = c.req.query('flagship_only')?.toLowerCase() === 'true';
  const featuredOnly = c.req.query('featured_only')?.toLowerCase() === 'true';
  const zdrOnly =
    c.req.query('zdr_only')?.toLowerCase() === 'true' ||
    c.req.query('no_training')?.toLowerCase() === 'true';
  const category = c.req.query('category')?.trim().toLowerCase() as ModelCategory | undefined;
  const accessMode = c.req.query('access_mode')?.trim().toLowerCase() as
    | ModelAccessMode
    | undefined;
  const rawProvider = c.req.query('provider')?.trim().toLowerCase();
  const providerFilter =
    rawProvider && VALID_PROVIDER_SET.has(rawProvider)
      ? (rawProvider as UpstreamProviderId)
      : undefined;

  const [statusMap, catalogSync] = await Promise.all([
    loadModelStatusMap(c.env),
    fetchLiveMultiProviderCatalogSync({
      env: c.env,
      fetchImpl: runtime.fetchImpl,
      nowMs: runtime.now(),
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
    }),
  ]);

  const sourceModels =
    accessMode === 'free-byok'
      ? ALL_MODELS.filter((m) => m.accessMode === 'free-byok')
      : accessMode === 'pollinations-byop'
        ? POLLINATIONS_BYOP_MODELS
        : accessMode === 'openrouter-free'
          ? ELITE_MODELS
          : includeByok || flagshipOnly || featuredOnly || providerFilter
            ? ALL_MODELS
            : ELITE_MODELS;

  const modelEntries = sourceModels
    .filter((model) => {
      if (zdrOnly && model.privacyPolicy !== 'zdr') return false;
      if (category && model.category !== category) return false;
      if (flagshipOnly && !model.isFlagship) return false;
      if (featuredOnly && !model.isFeaturedTop) return false;
      if (providerFilter && !model.routes.some((r) => r.provider === providerFilter)) return false;
      return true;
    })
    .map((model) => {
      const liveAvailable = isModelLiveAvailable(model, catalogSync);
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
        is_alias: false,
        liveAvailable,
        live_available: liveAvailable,
        description: model.description,
        capabilities: {
          supports_logprobs: model.supportsLogprobs,
          supports_tools: model.supportsTools,
          supports_vision: model.supportsVision,
        },
        routes: model.routes.map((r) => ({
          provider: r.provider,
          zero_kyc: r.zeroKyc,
          requires_user_credential: r.requiresUserCredential,
          privacy_policy: r.privacyPolicy,
          compliance_gate: r.complianceGate ?? null,
          priority: r.priority,
          live_available: isRouteLiveAvailable(r, catalogSync),
        })),
        x_verification: buildVerificationBlock(model, statusMap.get(model.id)),
        x_privacy: buildPrivacyBlock(model),
      };
    });

  const aliasEntries = SEMANTIC_ALIASES.map((alias) => {
    const target = getModelById(alias.targetModelId);
    if (!target) return null;
    if (zdrOnly && target.privacyPolicy !== 'zdr') return null;
    if (category && target.category !== category) return null;
    if (accessMode && target.accessMode !== accessMode) return null;
    if (flagshipOnly && !target.isFlagship) return null;
    if (featuredOnly && !target.isFeaturedTop) return null;
    if (providerFilter && !target.routes.some((r) => r.provider === providerFilter)) return null;

    const liveAvailable = isModelLiveAvailable(target, catalogSync);
    return {
      id: alias.id,
      object: 'model' as const,
      created: CATALOG_CREATED_EPOCH,
      owned_by: 'wireseal',
      name: alias.id,
      best_for: target.bestFor,
      category: target.category,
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
      x_verification: buildVerificationBlock(target, statusMap.get(target.id)),
      x_privacy: buildPrivacyBlock(target),
    };
  }).filter((item): item is NonNullable<typeof item> => item !== null);

  const response = new Response(
    JSON.stringify({
      object: 'list',
      openrouter_sync: {
        source: catalogSync.openrouter.source,
        synced_at: catalogSync.openrouter.syncedAt,
        live_free_count: catalogSync.openrouter.ids.size,
      },
      catalog_sync: catalogSync.summary,
      providers: PROVIDER_METADATA,
      data: [...modelEntries, ...aliasEntries],
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': MODELS_CACHE_CONTROL,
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
