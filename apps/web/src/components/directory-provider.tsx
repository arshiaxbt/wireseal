'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import {
  ALL_MODELS,
  ELITE_MODELS,
  OPTIONAL_BYOK_MODELS,
  PROVIDER_LIST,
  SEMANTIC_ALIASES,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared/models';
import {
  MEDIA_MODELS,
  resolveMediaModelOrAlias,
  type WiresealMediaModel,
} from '@wireseal/shared/media-models';
import type { PassiveModelMetrics } from '@wireseal/shared';
import type { QuotaSource, WiresealReceipt } from '@wireseal/shared/headers';
import type {
  EnrichedModelEntry,
  SlimWiresealDirectoryPayload,
  WiresealDirectoryPayload,
} from '@/lib/wireseal-data';
import {
  DirectorySliceContext,
  useWiresealCore,
  type ProofDrawerTarget,
  type ResolvedDirectorySlice,
} from './app-providers';

const ELITE_MODEL_ID_SET = new Set(ELITE_MODELS.map((m) => m.id));
const OPTIONAL_BYOK_MODEL_ID_SET = new Set(OPTIONAL_BYOK_MODELS.map((m) => m.id));
const ALIASES_BY_MODEL_ID = new Map<string, readonly string[]>();
for (const alias of SEMANTIC_ALIASES) {
  const existing = ALIASES_BY_MODEL_ID.get(alias.targetModelId);
  ALIASES_BY_MODEL_ID.set(
    alias.targetModelId,
    existing ? [...existing, alias.id] : [alias.id],
  );
}

const EMPTY_PASSIVE_METRICS: PassiveModelMetrics = {
  observedCalls24h: 0,
  successCount24h: 0,
  rateLimit429Count24h: 0,
  p50TtftMs: null,
  p50TokPerSec: null,
  modelMatchPct: null,
  toolSafetyPct: null,
  silentSwapCount24h: 0,
  toolBlockCount24h: 0,
  lastObservedAt: null,
};

function deriveClientQuotaInfo(
  model: WiresealModel,
  activeProviderOverride?: UpstreamProviderId,
): {
  readonly activeProvider: UpstreamProviderId;
  readonly quotaBadge: 'PKCE' | 'BYOK';
  readonly quotaSource: QuotaSource;
} {
  const activeProvider: UpstreamProviderId =
    activeProviderOverride ?? model.routes[0]?.provider ?? 'openrouter';
  if (model.accessMode === 'openrouter-free' || activeProvider === 'openrouter') {
    return { activeProvider, quotaBadge: 'PKCE', quotaSource: 'oauth-openrouter' };
  }
  if (activeProvider === 'bazaarlink') {
    return { activeProvider, quotaBadge: 'PKCE', quotaSource: 'oauth-bazaarlink' };
  }
  if (activeProvider === 'orcarouter') {
    return { activeProvider, quotaBadge: 'PKCE', quotaSource: 'oauth-orcarouter' };
  }
  if (activeProvider === 'cloudflare-workers-ai') {
    return { activeProvider, quotaBadge: 'BYOK', quotaSource: 'oauth-cloudflare' };
  }
  if (activeProvider === 'kado') {
    return { activeProvider, quotaBadge: 'BYOK', quotaSource: 'oauth-kado' };
  }
  if (ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(activeProvider)) {
    return { activeProvider, quotaBadge: 'BYOK', quotaSource: 'zero-signup-cloud' };
  }
  return { activeProvider, quotaBadge: 'BYOK', quotaSource: 'byok' };
}

function buildStaticClientDirectory(): WiresealDirectoryPayload {
  const models: EnrichedModelEntry[] = ALL_MODELS.map((model): EnrichedModelEntry => {
    const { activeProvider, quotaBadge, quotaSource } = deriveClientQuotaInfo(model);
    return {
      id: model.id,
      modelId: model.id,
      model,
      aliasIds: ALIASES_BY_MODEL_ID.get(model.id) ?? [],
      activeProvider,
      quotaBadge,
      quotaSource,
      liveAvailable: true,
      verificationState: 'catalog-live',
      trustScore: null,
      passive: EMPTY_PASSIVE_METRICS,
      hourly24h: [],
      quantization: null,
      latestReceiptId: null,
      latestReceiptAt: null,
      latestReceipt: null,
    };
  }).sort((a, b) => a.model.popularityRank - b.model.popularityRank);

  return {
    source: 'static-catalog',
    generatedAt: '',
    keyId: null,
    jwks: { keys: [] },
    checkpoint: null,
    models,
    eliteModels: models.filter((e) => ELITE_MODEL_ID_SET.has(e.model.id)),
    optionalByokModels: models.filter((e) => OPTIONAL_BYOK_MODEL_ID_SET.has(e.model.id)),
    providers: PROVIDER_LIST,
    aliases: SEMANTIC_ALIASES,
    incidents: [],
    recentReceipts: [],
    offlineProviders: [],
  };
}

function hydrateSlimDirectory(slim: SlimWiresealDirectoryPayload): WiresealDirectoryPayload {
  const stateById = new Map(slim.modelStates.map((s) => [s.id, s]));
  const models: EnrichedModelEntry[] = ALL_MODELS.map((model): EnrichedModelEntry => {
    const state = stateById.get(model.id);
    const { activeProvider, quotaBadge, quotaSource } = deriveClientQuotaInfo(
      model,
      state?.activeProvider,
    );
    return {
      id: model.id,
      modelId: model.id,
      model,
      aliasIds: ALIASES_BY_MODEL_ID.get(model.id) ?? [],
      activeProvider,
      quotaBadge,
      quotaSource,
      liveAvailable: state?.liveAvailable ?? true,
      verificationState: state?.verificationState ?? 'catalog-live',
      ...(state?.healthState !== undefined ? { healthState: state.healthState } : {}),
      ...(state?.prunedReason !== undefined ? { prunedReason: state.prunedReason } : {}),
      ...(state?.healthyRoutes !== undefined ? { healthyRoutes: state.healthyRoutes } : {}),
      trustScore: state?.trustScore ?? null,
      passive: state?.passive ?? EMPTY_PASSIVE_METRICS,
      hourly24h: state?.hourly24h ?? [],
      quantization: state?.quantization ?? null,
      latestReceiptId: state?.latestReceiptId ?? null,
      latestReceiptAt: state?.latestReceiptAt ?? null,
      latestReceipt: state?.latestReceipt ?? null,
    };
  }).sort((a, b) => a.model.popularityRank - b.model.popularityRank);

  return {
    source: slim.source,
    generatedAt: slim.generatedAt,
    keyId: slim.keyId,
    jwks: slim.jwks,
    checkpoint: slim.checkpoint,
    models,
    eliteModels: models.filter((e) => ELITE_MODEL_ID_SET.has(e.model.id)),
    optionalByokModels: models.filter((e) => OPTIONAL_BYOK_MODEL_ID_SET.has(e.model.id)),
    providers: PROVIDER_LIST,
    aliases: SEMANTIC_ALIASES,
    incidents: slim.incidents,
    recentReceipts: [],
    offlineProviders: slim.offlineProviders ?? [],
  };
}

function applyMintedReceiptToEntry(
  entry: EnrichedModelEntry,
  mintedByModel: Readonly<Record<string, WiresealReceipt>>,
): EnrichedModelEntry {
  const minted = mintedByModel[entry.model.id];
  if (!minted) return entry;

  const nextObservedCalls = Math.max(1, entry.passive.observedCalls24h);
  const nextVerificationState =
    entry.verificationState === 'challenge-verified' ? 'challenge-verified' : 'traffic-observed';

  return {
    ...entry,
    liveAvailable: true,
    verificationState: nextVerificationState,
    passive: {
      ...entry.passive,
      observedCalls24h: nextObservedCalls,
      lastObservedAt: minted.issuedAt,
      p50TtftMs: entry.passive.p50TtftMs ?? minted.ttftMs ?? null,
    },
    latestReceiptId: minted.receiptId,
    latestReceiptAt: minted.issuedAt,
    latestReceipt: minted,
  };
}

function adaptMediaModelToEntry(media: WiresealMediaModel): EnrichedModelEntry {
  const adaptedModel: WiresealModel = {
    id: media.id,
    name: media.name,
    family: media.family,
    bestFor: media.bestFor,
    category:
      media.modality === 'decision' ? 'reasoning' : media.isSubagent ? 'fast' : 'vision',
    scores: { reasoning: media.powerScore, coding: media.powerScore, speed: media.powerScore },
    typicalTokPerSec: 100,
    accessMode: media.accessMode,
    resetSchedule: media.resetSchedule,
    contextLength: 131_072,
    maxOutputTokens: 8192,
    license: media.license,
    releasedAt: media.releasedAt,
    popularityRank: 100 + media.popularityRank,
    isFeaturedTop: Boolean(media.isFlagship),
    isElite: media.accessMode === 'openrouter-free',
    isFlagship: Boolean(media.isFlagship),
    isSubagent: Boolean(media.isSubagent),
    supportsLogprobs: false,
    supportsTools: false,
    supportsVision: media.modality === 'image' || media.modality === 'ocr',
    inputModalities:
      media.modality === 'image' || media.modality === 'ocr'
        ? ['text', 'image']
        : media.modality.startsWith('audio')
          ? ['text', 'audio']
          : ['text'],
    privacyPolicy: media.privacyPolicy,
    ...(media.complianceGate ? { complianceGate: media.complianceGate } : {}),
    probeTrack: 'track-b-behavioral',
    routes: media.routes.map((r) => ({
      ...r,
      supportsLogprobs: false,
      probeTrack: 'track-b-behavioral' as const,
    })),
    description: media.description,
  };
  const { activeProvider, quotaBadge, quotaSource } = deriveClientQuotaInfo(adaptedModel);
  return {
    id: media.id,
    modelId: media.id,
    model: adaptedModel,
    aliasIds: [],
    activeProvider,
    quotaBadge,
    quotaSource,
    liveAvailable: true,
    verificationState: 'catalog-live',
    trustScore: null,
    passive: EMPTY_PASSIVE_METRICS,
    hourly24h: [],
    quantization: null,
    latestReceiptId: null,
    latestReceiptAt: null,
    latestReceipt: null,
  };
}

/**
 * Route-scoped directory hydrator that keeps `@wireseal/shared/models` (~177 KB) completely out
 * of `/` and static SEO/docs pages while delivering synchronous SSR + hydration on the 6
 * interactive app routes (`/models`, `/keys`, `/playground`, `/verify`, `/status`, `/connect`),
 * and lazy on-demand hydration for global overlays when triggered from `/` or SEO routes.
 */
export function DirectoryProvider({
  slimDirectory,
  registerGlobally = true,
  children,
}: {
  readonly slimDirectory?: SlimWiresealDirectoryPayload;
  readonly registerGlobally?: boolean;
  readonly children: React.ReactNode;
}) {
  const core = useWiresealCore();

  const initialDirectory = React.useMemo<WiresealDirectoryPayload>(
    () => (slimDirectory ? hydrateSlimDirectory(slimDirectory) : buildStaticClientDirectory()),
    [slimDirectory],
  );

  const directory = React.useMemo<WiresealDirectoryPayload>(() => {
    const mintedEntries = Object.values(core.mintedReceiptsByModel);
    if (mintedEntries.length === 0) {
      return initialDirectory;
    }

    const models = initialDirectory.models.map((entry) =>
      applyMintedReceiptToEntry(entry, core.mintedReceiptsByModel),
    );
    const byId = new Map(models.map((m) => [m.model.id, m]));
    const mapSubset = (subset: readonly EnrichedModelEntry[]) =>
      subset.map((entry) => byId.get(entry.model.id) ?? entry);

    const existingIds = new Set(initialDirectory.recentReceipts.map((r) => r.receiptId));
    const newlyMinted = mintedEntries
      .filter((r) => !existingIds.has(r.receiptId))
      .sort((a, b) => Date.parse(b.issuedAt) - Date.parse(a.issuedAt));

    return {
      ...initialDirectory,
      models,
      eliteModels: mapSubset(initialDirectory.eliteModels),
      optionalByokModels: mapSubset(initialDirectory.optionalByokModels),
      recentReceipts: [...newlyMinted, ...initialDirectory.recentReceipts],
    };
  }, [initialDirectory, core.mintedReceiptsByModel]);

  const resolveEntry = React.useCallback(
    (modelId?: string): EnrichedModelEntry | undefined => {
      const targetId = modelId ?? core.activeModelId;
      const llm =
        directory.models.find((m) => m.model.id === targetId) ??
        directory.models.find((m) => m.aliasIds.includes(targetId));
      if (llm) return llm;
      const mediaMatch = resolveMediaModelOrAlias(targetId);
      if (mediaMatch) return adaptMediaModelToEntry(mediaMatch.model);
      return directory.models.find((m) => m.liveAvailable !== false) ?? directory.models[0];
    },
    [directory.models, core.activeModelId],
  );

  const keyModalModel = React.useMemo<EnrichedModelEntry | null>(() => {
    if (!core.keyModalRequest) return null;
    if (!core.keyModalRequest.modelId) {
      const oauthFlagship =
        directory.models.find(
          (m) => m.liveAvailable !== false && m.model.accessMode === 'openrouter-free',
        ) ?? directory.models.find((m) => m.liveAvailable !== false);
      if (oauthFlagship) return oauthFlagship;
    }
    return resolveEntry(core.keyModalRequest.modelId) ?? null;
  }, [core.keyModalRequest, directory.models, resolveEntry]);

  const proofTarget = React.useMemo<ProofDrawerTarget | null>(() => {
    if (!core.proofTargetRequest) return null;
    const found = resolveEntry(core.proofTargetRequest.modelId);
    if (!found) return null;
    return {
      modelEntry: found,
      ...(core.proofTargetRequest.overrideReceipt
        ? { overrideReceipt: core.proofTargetRequest.overrideReceipt }
        : {}),
    };
  }, [core.proofTargetRequest, resolveEntry]);

  const liveModelsCount = React.useMemo<number>(() => {
    const offlineSet = new Set<UpstreamProviderId>(directory.offlineProviders ?? []);
    const liveLlmCount = directory.models.filter((m) => m.liveAvailable !== false).length;
    const liveMediaCount =
      offlineSet.size === 0
        ? MEDIA_MODELS.length
        : MEDIA_MODELS.filter(
            (media) =>
              media.routes.length === 0 ||
              media.routes.some((r) => !offlineSet.has(r.provider)),
          ).length;
    return liveLlmCount + liveMediaCount;
  }, [directory.models, directory.offlineProviders]);

  const slice = React.useMemo<ResolvedDirectorySlice>(
    () => ({
      directory,
      keyModalModel,
      proofTarget,
      liveModelsCount,
    }),
    [directory, keyModalModel, proofTarget, liveModelsCount],
  );

  React.useEffect(() => {
    if (!registerGlobally) return;
    core.registerDirectorySlice(slice);
  }, [registerGlobally, slice, core.registerDirectorySlice]);

  React.useEffect(() => {
    if (!registerGlobally) return;
    return () => {
      core.registerDirectorySlice(null);
    };
  }, [registerGlobally, core.registerDirectorySlice]);

  return (
    <DirectorySliceContext.Provider value={slice}>{children}</DirectorySliceContext.Provider>
  );
}
