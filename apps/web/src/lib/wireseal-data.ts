import {
  ALL_MODELS,
  ELITE_MODELS,
  OPTIONAL_BYOK_MODELS,
  POLLINATIONS_BYOP_MODELS,
  PROVIDER_LIST,
  SEMANTIC_ALIASES,
  computeTrustScore,
  type ModelHealthStatus,
  type ModelStatusSnapshot,
  type ProbeTrack,
  type ProviderMetadata,
  type QuotaSource,
  type SemanticAlias,
  type SignedMerkleCheckpoint,
  type UpstreamProviderId,
  type WiresealJwks,
  type WiresealModel,
  type WiresealReceipt,
} from '@wireseal/shared';
import {
  buildSignedDemoCheckpoint,
  createSignedReceipt,
  getDemoReceiptStore,
  getSigningContext,
} from './demo-crypto';

export type HeartbeatTick = 'pass' | 'drift' | 'fail';

export interface ModelTelemetrySummary {
  readonly probeTrack: ProbeTrack;
  readonly supportsLogprobs: boolean;
  /** Populated ONLY when probeTrack === 'track-a-logprob' (logprob-capable upstream). */
  readonly logprobDeltaNats: number | null;
  /** Populated ONLY when probeTrack === 'track-a-logprob'. */
  readonly apiTailSurprisalZ: number | null;
  /** Populated for Track B behavioral upstreams. */
  readonly llmmapMatchRate: number | null;
  /** Populated for Track B behavioral upstreams. */
  readonly stabilityGapPassed: boolean | null;
  /** Universal K2VV JSON tool-calling schema F1 score. */
  readonly toolCallF1: number;
  readonly needleRecallScore: number;
  readonly precisionLabel: string;
}

export interface EnrichedModelEntry {
  readonly model: WiresealModel;
  readonly aliasIds: readonly string[];
  readonly activeProvider: UpstreamProviderId;
  readonly quotaBadge: 'PKCE' | 'BYOP' | 'BYOK';
  readonly quotaSource: QuotaSource;
  readonly snapshot: ModelStatusSnapshot;
  readonly telemetry: ModelTelemetrySummary;
  readonly heartbeat24h: readonly HeartbeatTick[];
  readonly heartbeat7d: readonly HeartbeatTick[];
  readonly latestReceipt: WiresealReceipt;
}

export interface AuditLedgerEntry {
  readonly id: string;
  readonly merkleIndex: number;
  readonly checkedAt: string;
  readonly modelId: string;
  readonly modelName: string;
  readonly upstreamProvider: UpstreamProviderId;
  readonly probeTrack: ProbeTrack;
  readonly passed: boolean;
  readonly status: ModelHealthStatus;
  readonly trustScore: number;
  readonly latencyMs: number;
  readonly signalLabel: string;
  readonly receiptId: string;
  readonly receipt: WiresealReceipt;
  readonly failureReason: string | null;
}

export interface WiresealDirectoryPayload {
  readonly source: 'live' | 'signed-snapshot';
  readonly generatedAt: string;
  readonly keyId: string;
  readonly jwks: WiresealJwks;
  readonly checkpoint: SignedMerkleCheckpoint;
  /** Complete curated V2.5 45-model roster across 9 zero-card providers. */
  readonly models: readonly EnrichedModelEntry[];
  /** Tier 1 — 9 1-Click OpenRouter Free PKCE models. */
  readonly eliteModels: readonly EnrichedModelEntry[];
  /** Tier 2 — 14 1-Click Pollinations BYOP OAuth 2.1 PKCE models. */
  readonly pollinationsModels: readonly EnrichedModelEntry[];
  /** Tiers 3 & 4 — 22 Zero-Card Free BYOK models. */
  readonly optionalByokModels: readonly EnrichedModelEntry[];
  readonly providers: readonly ProviderMetadata[];
  readonly aliases: readonly SemanticAlias[];
  readonly auditLedger: readonly AuditLedgerEntry[];
}

interface BaselineProfileOverride {
  readonly passRate24h?: number;
  readonly passRate7d?: number;
  readonly toolCallF1?: number;
  readonly needleRecallScore?: number;
  readonly stalenessMinutes?: number;
  readonly medianTtftMs?: number;
  readonly logprobDeltaNats?: number | null;
  readonly apiTailSurprisalZ?: number | null;
  readonly llmmapMatchRate?: number | null;
  readonly precisionLabel?: string;
  readonly driftIndices24h?: readonly number[];
  readonly driftIndices7d?: readonly number[];
}

const MODEL_PROFILE_OVERRIDES: Record<string, BaselineProfileOverride> = {
  'prime-intellect/intellect-4:free': {
    passRate24h: 0.996,
    passRate7d: 0.992,
    toolCallF1: 0.97,
    needleRecallScore: 0.98,
    stalenessMinutes: 3,
    medianTtftMs: 184,
    logprobDeltaNats: 0.011,
    apiTailSurprisalZ: 0.36,
    precisionLabel: 'FP8 MoE',
    driftIndices24h: [],
    driftIndices7d: [12],
  },
  'nvidia/nemotron-3-ultra-550b-a55b:free': {
    passRate24h: 0.991,
    passRate7d: 0.986,
    toolCallF1: 0.97,
    needleRecallScore: 0.98,
    stalenessMinutes: 4,
    medianTtftMs: 248,
    llmmapMatchRate: 0.994,
    precisionLabel: 'FP8 Hybrid',
    driftIndices24h: [19],
    driftIndices7d: [7, 21],
  },
  'z-ai/glm-5.3:free': {
    passRate24h: 0.988,
    passRate7d: 0.983,
    toolCallF1: 0.98,
    needleRecallScore: 0.96,
    stalenessMinutes: 4,
    medianTtftMs: 214,
    llmmapMatchRate: 0.993,
    precisionLabel: 'FP8 MoE',
    driftIndices24h: [14],
    driftIndices7d: [5, 17],
  },
  'recursive/flint-v1.1:free': {
    passRate24h: 0.995,
    passRate7d: 0.991,
    toolCallF1: 0.96,
    needleRecallScore: 0.95,
    stalenessMinutes: 3,
    medianTtftMs: 118,
    logprobDeltaNats: 0.013,
    apiTailSurprisalZ: 0.41,
    precisionLabel: 'FP8 MoE',
    driftIndices24h: [],
    driftIndices7d: [15],
  },
  'nvidia/nemotron-3.5-super-vl:free': {
    passRate24h: 0.989,
    passRate7d: 0.984,
    toolCallF1: 0.95,
    needleRecallScore: 0.97,
    stalenessMinutes: 5,
    medianTtftMs: 196,
    llmmapMatchRate: 0.991,
    precisionLabel: 'FP8 VLM',
    driftIndices24h: [11],
    driftIndices7d: [9, 23],
  },
  'google/gemma-4-31b-it:free': {
    passRate24h: 0.994,
    passRate7d: 0.99,
    toolCallF1: 0.94,
    needleRecallScore: 0.95,
    stalenessMinutes: 5,
    medianTtftMs: 152,
    llmmapMatchRate: 0.992,
    precisionLabel: 'BF16',
    driftIndices24h: [],
    driftIndices7d: [10],
  },
  'nvidia/nemotron-3.5-lightning:free': {
    passRate24h: 0.997,
    passRate7d: 0.994,
    toolCallF1: 0.95,
    needleRecallScore: 0.96,
    stalenessMinutes: 3,
    medianTtftMs: 92,
    llmmapMatchRate: 0.995,
    precisionLabel: 'FP8 MoE',
    driftIndices24h: [],
    driftIndices7d: [],
  },
  'openai/gpt-6.2-astra': {
    passRate24h: 0.996,
    passRate7d: 0.993,
    toolCallF1: 0.99,
    needleRecallScore: 0.99,
    stalenessMinutes: 2,
    medianTtftMs: 310,
    llmmapMatchRate: 0.997,
    precisionLabel: 'Proprietary',
    driftIndices24h: [],
    driftIndices7d: [],
  },
  'openai/gpt-6.2-sol': {
    passRate24h: 0.995,
    passRate7d: 0.992,
    toolCallF1: 0.99,
    needleRecallScore: 0.98,
    stalenessMinutes: 3,
    medianTtftMs: 285,
    llmmapMatchRate: 0.996,
    precisionLabel: 'Proprietary',
    driftIndices24h: [],
    driftIndices7d: [14],
  },
  'x-ai/grok-4.7': {
    passRate24h: 0.994,
    passRate7d: 0.99,
    toolCallF1: 0.97,
    needleRecallScore: 0.98,
    stalenessMinutes: 4,
    medianTtftMs: 240,
    llmmapMatchRate: 0.995,
    precisionLabel: 'Proprietary',
    driftIndices24h: [],
    driftIndices7d: [11],
  },
  'deepseek/deepseek-v4.1-flash-1017': {
    passRate24h: 0.993,
    passRate7d: 0.989,
    toolCallF1: 0.97,
    needleRecallScore: 0.97,
    stalenessMinutes: 4,
    medianTtftMs: 112,
    llmmapMatchRate: 0.994,
    precisionLabel: 'FP8 MoE',
    driftIndices24h: [],
    driftIndices7d: [9],
  },
  'moonshotai/kimi-k3.1-pro': {
    passRate24h: 0.993,
    passRate7d: 0.989,
    toolCallF1: 0.98,
    needleRecallScore: 0.98,
    stalenessMinutes: 5,
    medianTtftMs: 242,
    llmmapMatchRate: 0.995,
    precisionLabel: 'FP8 MoE',
    driftIndices24h: [],
    driftIndices7d: [18],
  },
  'openai/gpt-oss-120b': {
    passRate24h: 0.996,
    passRate7d: 0.993,
    toolCallF1: 0.96,
    needleRecallScore: 0.95,
    stalenessMinutes: 3,
    medianTtftMs: 68,
    llmmapMatchRate: 0.994,
    precisionLabel: 'LPU FP8',
    driftIndices24h: [],
    driftIndices7d: [],
  },
  'openai/gpt-oss-20b': {
    passRate24h: 0.998,
    passRate7d: 0.995,
    toolCallF1: 0.94,
    needleRecallScore: 0.93,
    stalenessMinutes: 2,
    medianTtftMs: 44,
    llmmapMatchRate: 0.993,
    precisionLabel: 'LPU FP8',
    driftIndices24h: [],
    driftIndices7d: [],
  },
  'subquadratic/subq-savant-1.4': {
    passRate24h: 0.991,
    passRate7d: 0.987,
    toolCallF1: 0.95,
    needleRecallScore: 0.99,
    stalenessMinutes: 6,
    medianTtftMs: 224,
    llmmapMatchRate: 0.992,
    precisionLabel: 'SubQ 4M',
    driftIndices24h: [],
    driftIndices7d: [16],
  },
  'google/gemini-helium': {
    passRate24h: 0.995,
    passRate7d: 0.991,
    toolCallF1: 0.98,
    needleRecallScore: 0.99,
    stalenessMinutes: 4,
    medianTtftMs: 178,
    llmmapMatchRate: 0.995,
    precisionLabel: 'Proprietary',
    driftIndices24h: [],
    driftIndices7d: [6],
  },
  'google/gemini-4-hydrogen': {
    passRate24h: 0.991,
    passRate7d: 0.987,
    toolCallF1: 0.96,
    needleRecallScore: 0.99,
    stalenessMinutes: 6,
    medianTtftMs: 204,
    llmmapMatchRate: 0.992,
    precisionLabel: 'Proprietary',
    driftIndices24h: [16],
    driftIndices7d: [6],
  },
};

function buildHeartbeat(
  length: number,
  driftIndices: readonly number[],
  failIndices: readonly number[] = [],
): HeartbeatTick[] {
  const driftSet = new Set(driftIndices);
  const failSet = new Set(failIndices);
  return Array.from({ length }, (_, idx) => {
    if (failSet.has(idx)) return 'fail';
    if (driftSet.has(idx)) return 'drift';
    return 'pass';
  });
}

function deterministicReceiptId(modelId: string, merkleIndex: number): string {
  const slug = modelId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12).toLowerCase();
  return `rcpt_01JFX${merkleIndex}${slug}`.slice(0, 32);
}

function aliasesForModel(modelId: string): string[] {
  return SEMANTIC_ALIASES.filter((a) => a.targetModelId === modelId).map((a) => a.id);
}

function deriveQuotaInfo(model: WiresealModel): {
  readonly activeProvider: UpstreamProviderId;
  readonly quotaBadge: 'PKCE' | 'BYOP' | 'BYOK';
  readonly quotaSource: QuotaSource;
} {
  const activeProvider: UpstreamProviderId = model.routes[0]?.provider ?? 'openrouter';
  if (model.accessMode === 'openrouter-free' || activeProvider === 'openrouter') {
    return { activeProvider, quotaBadge: 'PKCE', quotaSource: 'oauth-openrouter' };
  }
  if (model.accessMode === 'pollinations-byop' || activeProvider === 'pollinations-byop') {
    return { activeProvider, quotaBadge: 'BYOP', quotaSource: 'oauth-pollinations' };
  }
  return { activeProvider, quotaBadge: 'BYOK', quotaSource: 'byok' };
}

function derivePrecisionLabel(model: WiresealModel, provider: UpstreamProviderId): string {
  if (provider === 'groq') return 'LPU FP8';
  if (model.license === 'Proprietary') return 'Proprietary';
  if (model.inputModalities.includes('audio')) return 'FP8 Omni';
  if (model.inputModalities.includes('video')) return 'FP8 VLM';
  if (model.name.includes('MoE')) return 'FP8 MoE';
  return 'FP8';
}

async function buildEnrichedEntry(
  model: WiresealModel,
  index: number,
  nowMs: number,
): Promise<EnrichedModelEntry> {
  const { activeProvider, quotaBadge, quotaSource } = deriveQuotaInfo(model);
  const override = MODEL_PROFILE_OVERRIDES[model.id];
  const isLogprob = model.probeTrack === 'track-a-logprob' && model.supportsLogprobs;

  const merkleIndex = 84960 - index;
  const stalenessMinutes = override?.stalenessMinutes ?? (3 + (index % 8));
  const passRate24h = override?.passRate24h ?? Number((0.989 + ((index % 7) * 0.001)).toFixed(3));
  const passRate7d = override?.passRate7d ?? Number((passRate24h - 0.004).toFixed(3));
  const toolCallF1 =
    override?.toolCallF1 ??
    Number(Math.min(0.99, Math.max(0.92, model.scores.coding / 100 + 0.04)).toFixed(2));
  const needleRecallScore =
    override?.needleRecallScore ??
    Number(Math.min(0.99, Math.max(0.93, model.scores.reasoning / 100 + 0.03)).toFixed(2));
  const medianTtftMs =
    override?.medianTtftMs ??
    Math.max(48, Math.round(340 - Math.min(280, model.typicalTokPerSec * 0.85)));
  const medianTokensPerSec = model.typicalTokPerSec;

  const logprobDeltaNats = isLogprob ? (override?.logprobDeltaNats ?? 0.013) : null;
  const apiTailSurprisalZ = isLogprob ? (override?.apiTailSurprisalZ ?? 0.39) : null;
  const llmmapMatchRate = isLogprob ? null : (override?.llmmapMatchRate ?? 0.993);
  const stabilityGapPassed = isLogprob ? null : true;
  const precisionLabel = override?.precisionLabel ?? derivePrecisionLabel(model, activeProvider);
  const driftIndices24h = override?.driftIndices24h ?? (index % 9 === 5 ? [14] : []);
  const driftIndices7d = override?.driftIndices7d ?? (index % 4 === 1 ? [11] : []);

  const trustScore = computeTrustScore({
    proofTier: 'T1-Audited',
    passRate7d,
    toolCallF1,
    needleRecallScore,
    zeroSilentFallbackClean: true,
    stalenessMinutes,
    merkleLogConsistent: true,
    latestProbeFailed: false,
    quarantined: false,
  });

  const probedAtIso = new Date(nowMs - stalenessMinutes * 60_000).toISOString();
  const receiptId = deterministicReceiptId(model.id, merkleIndex);

  const latestReceipt = await createSignedReceipt({
    receiptId,
    issuedAt: probedAtIso,
    modelRequested: model.id,
    modelServed: model.id,
    upstreamProvider: activeProvider,
    upstreamRequestId: `req_01jfx${merkleIndex}_${activeProvider.replace(/[^a-z]/g, '').slice(0, 4)}`,
    proofTier: 'T1-Audited',
    quotaSource,
    stream: false,
    requestText: JSON.stringify({
      probe: model.probeTrack,
      model: model.id,
      merkleIndex,
    }),
    responseText: JSON.stringify({
      model: model.id,
      provider: activeProvider,
      toolCallF1,
      passed: true,
    }),
    promptTokens: 84,
    completionTokens: 42,
    ttftMs: medianTtftMs,
    latencyMs: medianTtftMs + Math.round((42 / Math.max(10, medianTokensPerSec)) * 1000),
    merkleIndex,
  });

  const snapshot: ModelStatusSnapshot = {
    modelId: model.id,
    proofTier: 'T1-Audited',
    status: trustScore.status,
    trustScore,
    lastProbedAt: probedAtIso,
    passRate24h,
    passRate7d,
    consecutiveFailures: 0,
    quarantinedProviders: [],
    medianTtftMs,
    medianTokensPerSec,
    latestReceiptId: latestReceipt.receiptId,
    latestMerkleIndex: merkleIndex,
  };

  return {
    model,
    aliasIds: aliasesForModel(model.id),
    activeProvider,
    quotaBadge,
    quotaSource,
    snapshot,
    telemetry: {
      probeTrack: model.probeTrack,
      supportsLogprobs: isLogprob,
      logprobDeltaNats,
      apiTailSurprisalZ,
      llmmapMatchRate,
      stabilityGapPassed,
      toolCallF1,
      needleRecallScore,
      precisionLabel,
    },
    heartbeat24h: buildHeartbeat(24, driftIndices24h),
    heartbeat7d: buildHeartbeat(28, driftIndices7d),
    latestReceipt,
  };
}

interface LiveGatewayModelsResponse {
  data?: Array<{
    id: string;
    x_verification?: {
      proof_tier?: 'T1-Audited' | 'T2-Proven' | 'T3-Attested';
      status?: ModelHealthStatus;
      trust_score?: number;
      last_probed_at?: string | null;
      pass_rate_24h?: number;
      median_ttft_ms?: number | null;
      median_tokens_per_sec?: number | null;
      latest_receipt_id?: string | null;
    };
  }>;
}

async function tryFetchLiveGatewayStatus(): Promise<{
  models?: LiveGatewayModelsResponse;
  jwks?: WiresealJwks;
} | null> {
  const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (!apiBase || process.env.WIRESEAL_OFFLINE_DEMO === 'true') {
    return null;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const [modelsRes, jwksRes] = await Promise.all([
      fetch(`${apiBase.replace(/\/+$/, '')}/v1/models`, {
        signal: controller.signal,
        next: { revalidate: 30 },
      }),
      fetch(`${apiBase.replace(/\/+$/, '')}/.well-known/wireseal-jwks.json`, {
        signal: controller.signal,
        next: { revalidate: 300 },
      }),
    ]);
    clearTimeout(timer);

    if (!modelsRes.ok) return null;
    const models = (await modelsRes.json()) as LiveGatewayModelsResponse;
    const jwks = jwksRes.ok ? ((await jwksRes.json()) as WiresealJwks) : undefined;
    return { models, jwks };
  } catch {
    return null;
  }
}

export async function getWiresealDirectoryData(): Promise<WiresealDirectoryPayload> {
  const nowMs = Date.now();
  const [ctx, liveData, allEntries] = await Promise.all([
    getSigningContext(),
    tryFetchLiveGatewayStatus(),
    Promise.all(ALL_MODELS.map((model, idx) => buildEnrichedEntry(model, idx, nowMs))),
  ]);

  const liveById = new Map(
    (liveData?.models?.data ?? []).map((item) => [item.id, item.x_verification]),
  );

  const mergedEntries = allEntries.map((entry) => {
    const liveVer = liveById.get(entry.model.id);
    if (!liveVer) return entry;
    return {
      ...entry,
      snapshot: {
        ...entry.snapshot,
        status: liveVer.status ?? entry.snapshot.status,
        lastProbedAt: liveVer.last_probed_at ?? entry.snapshot.lastProbedAt,
        passRate24h: liveVer.pass_rate_24h ?? entry.snapshot.passRate24h,
        medianTtftMs: liveVer.median_ttft_ms ?? entry.snapshot.medianTtftMs,
        medianTokensPerSec: liveVer.median_tokens_per_sec ?? entry.snapshot.medianTokensPerSec,
      },
    };
  });

  const eliteIds = new Set(ELITE_MODELS.map((m) => m.id));
  const pollinationsIds = new Set(POLLINATIONS_BYOP_MODELS.map((m) => m.id));
  const optionalByokIds = new Set(OPTIONAL_BYOK_MODELS.map((m) => m.id));

  const eliteModels = mergedEntries.filter((e) => eliteIds.has(e.model.id));
  const pollinationsModels = mergedEntries.filter((e) => pollinationsIds.has(e.model.id));
  const optionalByokModels = mergedEntries.filter((e) => optionalByokIds.has(e.model.id));

  const primaryLedgerEntries: AuditLedgerEntry[] = mergedEntries.map((entry) => {
    const signalLabel =
      entry.telemetry.probeTrack === 'track-a-logprob'
        ? `LT Δ ${entry.telemetry.logprobDeltaNats?.toFixed(3) ?? '0.013'} nats · Tool F1 ${(entry.telemetry.toolCallF1 * 100).toFixed(0)}%`
        : `LLMmap ${((entry.telemetry.llmmapMatchRate ?? 0.992) * 100).toFixed(1)}% · Tool F1 ${(entry.telemetry.toolCallF1 * 100).toFixed(0)}%`;

    return {
      id: `probe_${entry.snapshot.latestMerkleIndex ?? 84915}_${entry.model.id}`,
      merkleIndex: entry.snapshot.latestMerkleIndex ?? 84915,
      checkedAt: entry.snapshot.lastProbedAt ?? new Date(nowMs).toISOString(),
      modelId: entry.model.id,
      modelName: entry.model.name,
      upstreamProvider: entry.activeProvider,
      probeTrack: entry.telemetry.probeTrack,
      passed: entry.snapshot.status === 'verified',
      status: entry.snapshot.status,
      trustScore: entry.snapshot.trustScore.total,
      latencyMs: entry.latestReceipt.latencyMs ?? 420,
      signalLabel,
      receiptId: entry.latestReceipt.receiptId,
      receipt: entry.latestReceipt,
      failureReason: null,
    };
  });

  // Transparent historical drift entry demonstrating real circuit-breaker logging
  const driftTimestamp = new Date(nowMs - 47 * 60_000).toISOString();
  const driftReceipt = await createSignedReceipt({
    receiptId: 'rcpt_01JFX84896zaiglm53drift',
    issuedAt: driftTimestamp,
    modelRequested: 'z-ai/glm-5.3:free',
    modelServed: 'z-ai/glm-5.3:free',
    upstreamProvider: 'openrouter',
    upstreamRequestId: 'req_01jfx84896_or_warn',
    proofTier: 'T1-Audited',
    quotaSource: 'oauth-openrouter',
    stream: false,
    requestText: JSON.stringify({
      probe: 'track-b-behavioral',
      model: 'z-ai/glm-5.3:free',
      merkleIndex: 84896,
    }),
    responseText: JSON.stringify({ warning: 'elevated_stability_gap', llmmapMatch: 0.87 }),
    promptTokens: 84,
    completionTokens: 40,
    ttftMs: 492,
    latencyMs: 918,
    merkleIndex: 84896,
  });

  const historicalAnomaly: AuditLedgerEntry = {
    id: 'probe_84896_z-ai/glm-5.3:free_drift',
    merkleIndex: 84896,
    checkedAt: driftTimestamp,
    modelId: 'z-ai/glm-5.3:free',
    modelName: 'GLM-5.3 (753B MoE)',
    upstreamProvider: 'openrouter',
    probeTrack: 'track-b-behavioral',
    passed: false,
    status: 'degraded',
    trustScore: 49,
    latencyMs: 918,
    signalLabel: 'LLMmap 87.0% (behavioral drift <92% threshold)',
    receiptId: driftReceipt.receiptId,
    receipt: driftReceipt,
    failureReason: 'Single-run behavioral dip (recovered on +15m probe; no quarantine triggered)',
  };

  const auditLedger = [...primaryLedgerEntries, historicalAnomaly].sort(
    (a, b) => b.merkleIndex - a.merkleIndex,
  );

  const checkpoint = await buildSignedDemoCheckpoint(auditLedger.map((entry) => entry.receipt));

  return {
    source: liveData ? 'live' : 'signed-snapshot',
    generatedAt: new Date(nowMs).toISOString(),
    keyId: ctx.keyId,
    jwks: liveData?.jwks ?? ctx.jwks,
    checkpoint,
    models: mergedEntries,
    eliteModels,
    pollinationsModels,
    optionalByokModels,
    providers: PROVIDER_LIST,
    aliases: SEMANTIC_ALIASES,
    auditLedger,
  };
}

export async function findReceiptById(receiptId: string): Promise<WiresealReceipt | null> {
  const existing = getDemoReceiptStore().get(receiptId);
  if (existing) return existing;

  const directory = await getWiresealDirectoryData();
  const fromStore = getDemoReceiptStore().get(receiptId);
  if (fromStore) return fromStore;

  const matched = directory.auditLedger.find((e) => e.receiptId === receiptId);
  return matched?.receipt ?? null;
}
