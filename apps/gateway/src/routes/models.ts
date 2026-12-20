import {
  ALL_MODELS,
  ELITE_MODELS,
  getModelById,
  SEMANTIC_ALIASES,
  type ModelCategory,
  type ModelStatusSnapshot,
  type WiresealModel,
} from '@wireseal/shared';
import { Hono } from 'hono';
import { getEdgeCache, safeWaitUntil, type AppEnv } from '../env.js';
import { loadModelStatusMap } from '../lib/router.js';

const MODELS_CACHE_CONTROL = 'public, s-maxage=30, stale-while-revalidate=60';
const CATALOG_CREATED_EPOCH = 1766188800; // 2025-12-20T00:00:00Z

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

export const modelsRoute = new Hono<AppEnv>().get('/v1/models', async (c) => {
  const edgeCache = getEdgeCache();
  const cacheKey = new Request(c.req.url, { method: 'GET' });

  if (edgeCache) {
    const cached = await edgeCache.match(cacheKey);
    if (cached) {
      return cached;
    }
  }

  const includeByok = c.req.query('include_byok')?.toLowerCase() === 'true';
  const zdrOnly =
    c.req.query('zdr_only')?.toLowerCase() === 'true' ||
    c.req.query('no_training')?.toLowerCase() === 'true';
  const category = c.req.query('category')?.trim().toLowerCase() as ModelCategory | undefined;

  const statusMap = await loadModelStatusMap(c.env);
  const sourceModels = includeByok ? ALL_MODELS : ELITE_MODELS;

  const modelEntries = sourceModels
    .filter((model) => {
      if (zdrOnly && model.privacyPolicy !== 'zdr') return false;
      if (category && model.category !== category) return false;
      return true;
    })
    .map((model) => ({
      id: model.id,
      object: 'model' as const,
      created: CATALOG_CREATED_EPOCH,
      owned_by: model.family,
      name: model.name,
      category: model.category,
      context_length: model.contextLength,
      license: model.license,
      is_elite: model.isElite,
      is_alias: false,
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
        priority: r.priority,
      })),
      x_verification: buildVerificationBlock(model, statusMap.get(model.id)),
      x_privacy: buildPrivacyBlock(model),
    }));

  const aliasEntries = SEMANTIC_ALIASES.map((alias) => {
    const target = getModelById(alias.targetModelId);
    if (!target) return null;
    if (zdrOnly && target.privacyPolicy !== 'zdr') return null;
    if (category && target.category !== category) return null;

    return {
      id: alias.id,
      object: 'model' as const,
      created: CATALOG_CREATED_EPOCH,
      owned_by: 'wireseal',
      name: alias.id,
      category: target.category,
      context_length: target.contextLength,
      license: target.license,
      is_elite: true,
      is_alias: true,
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
});
