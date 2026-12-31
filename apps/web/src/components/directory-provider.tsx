'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import {
  ALL_MODELS,
  ELITE_MODELS,
  OPTIONAL_BYOK_MODELS,
  PROVIDER_LIST,
  SEMANTIC_ALIASES,
  parseModelSlugModifiers,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared/models';
import {
  MEDIA_MODELS,
  resolveMediaModelOrAlias,
  type WiresealMediaModel,
} from '@wireseal/shared/media-models';
import { getLiveModelRoutes } from '@/lib/model-availability';
import { feedModelId, readLiveModelFeed } from '@/lib/live-model-feed';
import type { PassiveModelMetrics } from '@wireseal/shared';
import { deriveQuotaInfo } from '@/lib/directory-quota';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import type {
  EnrichedModelEntry,
  SlimWiresealDirectoryPayload,
  WiresealDirectoryPayload,
} from '@/lib/wireseal-data';
import {
  DirectorySliceContext,
  useWiresealCore,
  type KeyModalTarget,
  type ProofDrawerTarget,
  type ResolvedDirectorySlice,
} from './app-providers';

export interface DirectoryContextValue extends ResolvedDirectorySlice {
  readonly liveFetchedAt: string | null;
  readonly liveError: string | null;
  readonly isLiveLoading: boolean;
  readonly incidentsLoaded: boolean;
  readonly incidentFeedFailed: boolean;
  readonly retryLiveFeed: () => void;
}

const DirectoryContext = React.createContext<DirectoryContextValue | null>(null);

const ELITE_MODEL_ID_SET = new Set(ELITE_MODELS.map((m) => m.id));
const OPTIONAL_BYOK_MODEL_ID_SET = new Set(OPTIONAL_BYOK_MODELS.map((m) => m.id));
const ALIASES_BY_MODEL_ID = new Map<string, readonly string[]>();
for (const alias of SEMANTIC_ALIASES) {
  const existing = ALIASES_BY_MODEL_ID.get(alias.targetModelId);
  ALIASES_BY_MODEL_ID.set(alias.targetModelId, existing ? [...existing, alias.id] : [alias.id]);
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

function buildStaticClientDirectory(): WiresealDirectoryPayload {
  const models: EnrichedModelEntry[] = ALL_MODELS.map((model): EnrichedModelEntry => {
    const { activeProvider, quotaBadge, quotaSource } = deriveQuotaInfo(model);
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
    const { activeProvider, quotaBadge, quotaSource } = deriveQuotaInfo(
      model,
      state?.activeProvider,
      state?.latestReceipt,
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
      ...(state?.offlineRouteKeys && state.offlineRouteKeys.length > 0
        ? { offlineRouteKeys: state.offlineRouteKeys }
        : {}),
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
    incidentsLoaded: slim.incidentsLoaded ?? false,
    incidents: slim.incidents,
    recentReceipts: [],
    offlineProviders: slim.offlineProviders ?? [],
  };
}

function isObservedReceipt(receipt: WiresealReceipt): boolean {
  return typeof receipt.receiptId === 'string' && receipt.receiptId.length > 0 &&
    typeof receipt.modelServed === 'string' && receipt.modelServed.length > 0 &&
    typeof receipt.issuedAt === 'string' && Number.isFinite(Date.parse(receipt.issuedAt)) &&
    receipt.quotaSource !== 'sandbox' && receipt.upstreamProvider !== 'wireseal-sandbox';
}

function applyMintedReceiptToEntry(
  entry: EnrichedModelEntry,
  mintedByModel: Readonly<Record<string, WiresealReceipt>>,
): EnrichedModelEntry {
  const minted = mintedByModel[entry.model.id];
  if (!minted || minted.modelServed !== entry.model.id || !isObservedReceipt(minted)) return entry;
  if (entry.latestReceipt?.receiptId === minted.receiptId ||
      (entry.latestReceiptAt && Date.parse(entry.latestReceiptAt) >= Date.parse(minted.issuedAt) &&
        entry.latestReceiptId !== minted.receiptId)) return entry;

  // A local proof is useful evidence, but only the shared health and telemetry feeds
  // can lift a quarantine, increment aggregate counters or publish a percentile.
  const observed = entry.liveAvailable && entry.healthState !== 'pruned' &&
    entry.verificationState === 'catalog-live' && entry.activeProvider === minted.upstreamProvider;
  return {
    ...entry,
    ...deriveQuotaInfo(entry.model, entry.activeProvider, minted),
    verificationState: observed ? 'traffic-observed' : entry.verificationState,
    latestReceiptId: minted.receiptId,
    latestReceiptAt: minted.issuedAt,
    latestReceipt: minted,
  };
}

const KNOWN_PROVIDER_ID_SET = new Set<string>(PROVIDER_LIST.map((p) => p.id));

function buildFallbackUnknownEntry(
  rawModelId: string,
  overrideReceipt?: WiresealReceipt,
): EnrichedModelEntry {
  const rawProvider = overrideReceipt?.upstreamProvider;
  const provider: UpstreamProviderId =
    rawProvider && KNOWN_PROVIDER_ID_SET.has(rawProvider)
      ? (rawProvider as UpstreamProviderId)
      : 'openrouter';
  const privacyPolicy = overrideReceipt?.privacyPolicy ?? 'upstream-logs-no-train';
  const fallbackModel: WiresealModel = {
    id: rawModelId,
    name: rawModelId,
    family: rawModelId.includes('/') ? rawModelId.split('/')[0]! : 'Custom',
    bestFor: 'Direct upstream model',
    category: 'reasoning',
    scores: { reasoning: 80, coding: 80, speed: 80 },
    typicalTokPerSec: 100,
    accessMode: provider === 'openrouter' ? 'openrouter-free' : 'free-byok',
    resetSchedule: 'Rolling 24h',
    contextLength: 131_072,
    maxOutputTokens: 8192,
    license: 'Upstream',
    popularityRank: 999,
    isFeaturedTop: false,
    isElite: false,
    isFlagship: false,
    isSubagent: false,
    supportsLogprobs: false,
    supportsTools: false,
    supportsVision: false,
    inputModalities: ['text'],
    privacyPolicy,
    probeTrack: 'track-b-behavioral',
    routes: [
      {
        provider,
        upstreamModelId: overrideReceipt?.upstreamModelReturned ?? rawModelId,
        privacyPolicy,
        priority: 1,
        zeroKyc: true,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
      },
    ],
    description: `Unindexed model ${rawModelId}`,
  };
  const { activeProvider, quotaBadge, quotaSource } = deriveQuotaInfo(
    fallbackModel,
    provider,
    overrideReceipt,
  );
  return {
    id: rawModelId,
    modelId: rawModelId,
    model: fallbackModel,
    aliasIds: [],
    activeProvider,
    quotaBadge,
    quotaSource,
    liveAvailable: true,
    verificationState: overrideReceipt ? 'traffic-observed' : 'catalog-live',
    trustScore: null,
    passive: EMPTY_PASSIVE_METRICS,
    hourly24h: [],
    quantization: null,
    latestReceiptId: overrideReceipt?.receiptId ?? null,
    latestReceiptAt: overrideReceipt?.issuedAt ?? null,
    latestReceipt: overrideReceipt ?? null,
  };
}

function adaptMediaModelToEntry(
  media: WiresealMediaModel,
  offlineProviderSet?: ReadonlySet<UpstreamProviderId>,
): EnrichedModelEntry {
  const adaptedModel: WiresealModel = {
    id: media.id,
    name: media.name,
    family: media.family,
    bestFor: media.bestFor,
    category: media.modality === 'decision' ? 'reasoning' : media.isSubagent ? 'fast' : 'vision',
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
  const liveAvailable =
    !offlineProviderSet ||
    offlineProviderSet.size === 0 ||
    media.routes.length === 0 ||
    media.routes.some((r) => !offlineProviderSet.has(r.provider));
  const firstLiveProvider = media.routes.find(
    (r) => !offlineProviderSet?.has(r.provider),
  )?.provider;
  const { activeProvider, quotaBadge, quotaSource } = deriveQuotaInfo(
    adaptedModel,
    firstLiveProvider,
  );
  return {
    id: media.id,
    modelId: media.id,
    model: adaptedModel,
    aliasIds: [],
    activeProvider,
    quotaBadge,
    quotaSource,
    liveAvailable,
    verificationState: liveAvailable ? 'catalog-live' : 'offline',
    trustScore: null,
    passive: EMPTY_PASSIVE_METRICS,
    hourly24h: [],
    quantization: null,
    latestReceiptId: null,
    latestReceiptAt: null,
    latestReceipt: null,
  };
}

function hydrateFromApiPayload(raw: unknown): WiresealDirectoryPayload | null {
  const payload = readLiveModelFeed(raw);
  if (!payload) return null;
  const byId = new Map(payload.models.map(item => [feedModelId(item), item]));
  // The unfiltered endpoint includes all models, even when offline. An empty
  // or unrelated page must never resurrect the static catalog as a live feed.
  if (!ALL_MODELS.some(model => byId.has(model.id))) return null;

  const models: EnrichedModelEntry[] = ALL_MODELS.map((model): EnrichedModelEntry => {
    const remote = byId.get(model.id);
    const latestReceipt = remote?.latestReceipt && remote.latestReceipt.modelServed === model.id &&
      remote.latestReceipt.receiptId === remote.latestReceiptId && isObservedReceipt(remote.latestReceipt)
      ? remote.latestReceipt : null;
    const mismatched = remote?.latestReceipt && !latestReceipt;
    const { activeProvider, quotaBadge, quotaSource } = deriveQuotaInfo(
      model,
      remote?.activeProvider,
      latestReceipt,
    );
    return {
      id: model.id,
      modelId: model.id,
      model,
      aliasIds: ALIASES_BY_MODEL_ID.get(model.id) ?? [],
      activeProvider,
      quotaBadge,
      quotaSource,
      liveAvailable: remote?.liveAvailable ?? false,
      verificationState: remote?.verificationState ?? 'offline',
      ...(remote?.healthState !== undefined ? { healthState: remote.healthState } : {}),
      ...(remote?.prunedReason !== undefined ? { prunedReason: remote.prunedReason } : {}),
      ...(remote?.healthyRoutes !== undefined ? { healthyRoutes: remote.healthyRoutes } : {}),
      ...(remote?.offlineRouteKeys?.length ? { offlineRouteKeys: remote.offlineRouteKeys } : {}),
      trustScore: remote?.trustScore ?? null,
      passive: remote?.passive ?? EMPTY_PASSIVE_METRICS,
      hourly24h: Array.isArray(remote?.hourly24h) ? remote.hourly24h : [],
      quantization: remote?.quantization ?? null,
      latestReceiptId: mismatched ? null : remote?.latestReceiptId ?? null,
      latestReceiptAt: mismatched ? null : latestReceipt?.issuedAt ?? remote?.latestReceiptAt ?? null,
      latestReceipt,
    };
  }).sort((a, b) => a.model.popularityRank - b.model.popularityRank);

  const receiptsById = new Map<string, WiresealReceipt>();
  for (const entry of models) {
    if (entry.latestReceipt?.receiptId) {
      receiptsById.set(entry.latestReceipt.receiptId, entry.latestReceipt);
    }
  }
  if (Array.isArray(payload.recentReceipts)) {
    for (const receipt of payload.recentReceipts) {
      if (
        receipt &&
        isObservedReceipt(receipt) &&
        !receiptsById.has(receipt.receiptId)
      ) {
        receiptsById.set(receipt.receiptId, receipt);
      }
    }
  }

  const recentReceipts = Array.from(receiptsById.values()).sort(
    (a, b) => Date.parse(b.issuedAt) - Date.parse(a.issuedAt),
  );

  return {
    source: payload.source,
    generatedAt: payload.generatedAt,
    keyId: payload.keyId ?? null,
    jwks: payload.jwks ?? { keys: [] },
    checkpoint: payload.checkpoint ?? null,
    models,
    eliteModels: models.filter((e) => ELITE_MODEL_ID_SET.has(e.model.id)),
    optionalByokModels: models.filter((e) => OPTIONAL_BYOK_MODEL_ID_SET.has(e.model.id)),
    providers: PROVIDER_LIST,
    aliases: SEMANTIC_ALIASES,
    incidentsLoaded:
      Array.isArray(payload.incidents) &&
      (payload.incidentsLoaded ?? payload.source !== 'static-catalog'),
    incidents: Array.isArray(payload.incidents) ? payload.incidents : [],
    recentReceipts,
    offlineProviders: payload.offlineProviders,
  };
}

const LIVE_CACHE_TTL_MS = 60_000;
let cachedLiveDirectory: WiresealDirectoryPayload | null = null;
let cachedLiveDirectoryAt = 0;

/** @internal */
export function resetLiveDirectoryCacheForTests(): void {
  cachedLiveDirectory = null;
  cachedLiveDirectoryAt = 0;
}

/**
 * Route-scoped directory hydrator that keeps `@wireseal/shared/models` (~177 KB) completely out
 * of `/` and static SEO/docs pages while delivering instant static SSR + non-blocking client
 * `/api/models?include_offline=true` live hydration on interactive routes, plus lazy on-demand
 * hydration for global overlays when triggered from `/` or SEO routes.
 */
export function DirectoryProvider({
  slimDirectory,
  registerGlobally = true,
  children,
}: {
  readonly slimDirectory?: SlimWiresealDirectoryPayload;
  readonly registerGlobally?: boolean;
  readonly children?: React.ReactNode;
}) {
  const core = useWiresealCore();
  const { registerDirectorySlice } = core;

  const initialDirectory = React.useMemo<WiresealDirectoryPayload>(
    () => (slimDirectory ? hydrateSlimDirectory(slimDirectory) : buildStaticClientDirectory()),
    [slimDirectory],
  );

  const [baseDirectory, setBaseDirectory] = React.useState<WiresealDirectoryPayload>(initialDirectory);
  const [liveFetchedAt, setLiveFetchedAt] = React.useState<string | null>(() =>
    initialDirectory.source !== 'static-catalog' ? initialDirectory.generatedAt || null : null,
  );
  const [liveError, setLiveError] = React.useState<string | null>(null);
  const [isLiveLoading, setIsLiveLoading] = React.useState<boolean>(false);
  const [fetchNonce, setFetchNonce] = React.useState<number>(0);
  const manualRetryRef = React.useRef<boolean>(false);
  const lastSnapshot = React.useRef(liveFetchedAt);

  const [prevSlimRef, setPrevSlimRef] = React.useState(slimDirectory);
  if (prevSlimRef !== slimDirectory) {
    setPrevSlimRef(slimDirectory);
    if (slimDirectory) {
      const incoming = slimDirectory.source === 'static-catalog' ? null : slimDirectory.generatedAt;
      if (!liveFetchedAt || !incoming || Date.parse(incoming) >= Date.parse(liveFetchedAt)) {
        setBaseDirectory(initialDirectory);
        setLiveFetchedAt(incoming);
        setLiveError(null);
      }
      setIsLiveLoading(false);
    }
  }

  React.useEffect(() => {
    if (slimDirectory) {
      const incoming = slimDirectory.source === 'static-catalog' ? null : slimDirectory.generatedAt;
      if (!lastSnapshot.current || !incoming || Date.parse(incoming) >= Date.parse(lastSnapshot.current)) {
        lastSnapshot.current = incoming;
      }
    }
  }, [slimDirectory]);

  React.useEffect(() => {
    const now = Date.now();
    const cacheFresh =
      cachedLiveDirectory !== null && now - cachedLiveDirectoryAt < LIVE_CACHE_TTL_MS;
    const slimTime =
      slimDirectory && slimDirectory.source !== 'static-catalog'
        ? Date.parse(slimDirectory.generatedAt)
        : Number.NaN;
    const snapshotAgeMs = Number.isFinite(slimTime) ? now - slimTime : Number.POSITIVE_INFINITY;
    const slimFresh = Number.isFinite(snapshotAgeMs) && snapshotAgeMs <= LIVE_CACHE_TTL_MS;

    let cancelled = false;
    if (fetchNonce === 0 && (cacheFresh || slimFresh)) {
      if (cacheFresh && cachedLiveDirectory) {
        const cachedTime = Date.parse(cachedLiveDirectory.generatedAt);
        const useCached =
          !Number.isFinite(slimTime) || (Number.isFinite(cachedTime) && cachedTime >= slimTime);
        if (useCached && lastSnapshot.current !== cachedLiveDirectory.generatedAt) {
          const picked = cachedLiveDirectory;
          lastSnapshot.current = picked.generatedAt;
          queueMicrotask(() => {
            if (cancelled) return;
            setBaseDirectory(picked);
            setLiveFetchedAt(picked.generatedAt);
            setLiveError(null);
            setIsLiveLoading(false);
          });
          return () => {
            cancelled = true;
          };
        }
      }
      queueMicrotask(() => {
        if (!cancelled) setIsLiveLoading(false);
      });
      return () => {
        cancelled = true;
      };
    }

    if (typeof fetch !== 'function') {
      queueMicrotask(() => {
        if (!cancelled) setIsLiveLoading(false);
      });
      return () => {
        cancelled = true;
      };
    }

    const controller = new AbortController();
    const forceFresh = manualRetryRef.current;
    manualRetryRef.current = false;
    queueMicrotask(() => {
      if (!controller.signal.aborted) {
        setIsLiveLoading(true);
        setLiveError(null);
      }
    });

    const timeout = setTimeout(() => {
      controller.abort();
      setLiveError('Live availability check timed out.');
      setIsLiveLoading(false);
    }, 10_000);

    fetch('/api/models?include_offline=true&view=live', {
      redirect: 'manual',
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: forceFresh ? 'no-store' : 'default',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Live availability check failed (HTTP ${res.status}).`);
        }
        const raw: unknown = await res.json();
        const hydrated = hydrateFromApiPayload(raw);
        if (!hydrated) {
          throw new Error('Live availability feed returned an invalid payload.');
        }
        if (controller.signal.aborted) return;
        if (lastSnapshot.current && Date.parse(hydrated.generatedAt) < Date.parse(lastSnapshot.current)) {
          throw new Error('Older live availability snapshot.');
        }
        lastSnapshot.current = hydrated.generatedAt;
        cachedLiveDirectory = hydrated;
        cachedLiveDirectoryAt = Date.now();
        setBaseDirectory(hydrated);
        setLiveFetchedAt(hydrated.generatedAt);
        setLiveError(null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLiveError('Live availability feed is unavailable.');
      })
      .finally(() => {
        clearTimeout(timeout);
        if (!controller.signal.aborted) {
          setIsLiveLoading(false);
        }
      });

    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [slimDirectory, fetchNonce]);

  const retryLiveFeed = React.useCallback(() => {
    manualRetryRef.current = true;
    setIsLiveLoading(true);
    setLiveError(null);
    setFetchNonce((n) => n + 1);
  }, []);

  const directory = React.useMemo<WiresealDirectoryPayload>(() => {
    const mintedEntries = Object.values(core.mintedReceiptsByModel).filter(isObservedReceipt);
    if (mintedEntries.length === 0) {
      return baseDirectory;
    }

    const models = baseDirectory.models.map((entry) =>
      applyMintedReceiptToEntry(entry, core.mintedReceiptsByModel),
    );
    const byId = new Map(models.map((m) => [m.model.id, m]));
    const mapSubset = (subset: readonly EnrichedModelEntry[]) =>
      subset.map((entry) => byId.get(entry.model.id) ?? entry);

    const byReceipt = new Map(baseDirectory.recentReceipts.map(row => [row.receiptId, row]));
    for (const receipt of mintedEntries) {
      if (!byReceipt.has(receipt.receiptId)) byReceipt.set(receipt.receiptId, receipt);
    }

    return {
      ...baseDirectory,
      models,
      eliteModels: mapSubset(baseDirectory.eliteModels),
      optionalByokModels: mapSubset(baseDirectory.optionalByokModels),
      recentReceipts: [...byReceipt.values()].sort((a, b) => Date.parse(b.issuedAt) - Date.parse(a.issuedAt)),
    };
  }, [baseDirectory, core.mintedReceiptsByModel]);

  const offlineProviderSet = React.useMemo(
    () => new Set<UpstreamProviderId>(directory.offlineProviders ?? []),
    [directory.offlineProviders],
  );

  const resolveEntry = React.useCallback(
    (modelId?: string, overrideReceipt?: WiresealReceipt): EnrichedModelEntry | undefined => {
      const explicitId = modelId?.trim();
      const targetId = explicitId || core.activeModelId;
      const strippedId = parseModelSlugModifiers(targetId).baseModelId;

      const findInCatalog = (candidate: string): EnrichedModelEntry | undefined => {
        const llm =
          directory.models.find((m) => m.model.id === candidate) ??
          directory.models.find((m) => m.aliasIds.includes(candidate));
        if (llm) return llm;
        const mediaMatch = resolveMediaModelOrAlias(candidate);
        if (mediaMatch) return adaptMediaModelToEntry(mediaMatch.model, offlineProviderSet);
        return undefined;
      };

      const matched =
        findInCatalog(targetId) ??
        (strippedId !== targetId ? findInCatalog(strippedId) : undefined);
      if (matched) return matched;

      if (explicitId) {
        return buildFallbackUnknownEntry(explicitId, overrideReceipt);
      }

      return (
        directory.models.find((m) => m.liveAvailable !== false && m.healthState !== 'pruned') ??
        directory.models[0]
      );
    },
    [directory.models, core.activeModelId, offlineProviderSet],
  );

  const keyModalModel = React.useMemo<KeyModalTarget | null>(() => {
    const request = core.keyModalRequest;
    if (!request) return null;
    const requestedModelId = request.requestedModelId?.trim() || request.modelId?.trim();
    const requireZdr = request.requireZdr || requestedModelId?.split(',').some(id => parseModelSlugModifiers(id).modifiers.zdr);
    let entry: EnrichedModelEntry | undefined;
    if (!request.modelId) {
      const strict = requireZdr || core.zdrOnly;
      const eligible = (model: EnrichedModelEntry) => getLiveModelRoutes(model, offlineProviderSet, strict);
      entry = directory.models.find(m => m.model.accessMode === 'openrouter-free' &&
        eligible(m).some(r => r.provider === 'openrouter')) ??
        directory.models.find(m => eligible(m).length > 0);
    }
    entry ??= resolveEntry(request.modelId);
    return entry ? { ...entry, requireZdr, requestedModelId, client: request.client } : null;
  }, [core.keyModalRequest, core.zdrOnly, directory.models, offlineProviderSet, resolveEntry]);

  const proofTarget = React.useMemo<ProofDrawerTarget | null>(() => {
    if (!core.proofTargetRequest) return null;
    const found = resolveEntry(
      core.proofTargetRequest.modelId,
      core.proofTargetRequest.overrideReceipt,
    );
    if (!found) return null;
    return {
      modelEntry: found,
      requireZdr: parseModelSlugModifiers(core.proofTargetRequest.modelId).modifiers.zdr ||
        core.proofTargetRequest.overrideReceipt?.zdrEnforced === true,
      ...(core.proofTargetRequest.overrideReceipt
        ? { overrideReceipt: core.proofTargetRequest.overrideReceipt }
        : {}),
      ...(core.proofTargetRequest.expectedReceiptId
        ? { expectedReceiptId: core.proofTargetRequest.expectedReceiptId }
        : {}),
    };
  }, [core.proofTargetRequest, resolveEntry]);

  const liveModelsCount = React.useMemo<number>(() => {
    const liveLlmCount = directory.models.filter(
      (m) => m.liveAvailable !== false && m.healthState !== 'pruned',
    ).length;
    const liveMediaCount =
      offlineProviderSet.size === 0
        ? MEDIA_MODELS.length
        : MEDIA_MODELS.filter(
            (media) =>
              media.routes.length === 0 ||
              media.routes.some((r) => !offlineProviderSet.has(r.provider)),
          ).length;
    return liveLlmCount + liveMediaCount;
  }, [directory.models, offlineProviderSet]);

  const slice = React.useMemo<ResolvedDirectorySlice>(
    () => ({
      directory,
      keyModalModel,
      proofTarget,
      liveModelsCount,
    }),
    [directory, keyModalModel, proofTarget, liveModelsCount],
  );

  // The model catalog can succeed even when incident telemetry failed.
  const incidentsLoaded = directory.incidentsLoaded === true;
  const incidentFeedFailed =
    !incidentsLoaded &&
    Boolean(liveError || directory.source !== 'static-catalog') &&
    !isLiveLoading;

  const contextValue = React.useMemo<DirectoryContextValue>(
    () => ({
      ...slice,
      liveFetchedAt,
      liveError,
      isLiveLoading,
      incidentsLoaded,
      incidentFeedFailed,
      retryLiveFeed,
    }),
    [
      slice,
      liveFetchedAt,
      liveError,
      isLiveLoading,
      incidentsLoaded,
      incidentFeedFailed,
      retryLiveFeed,
    ],
  );

  React.useEffect(() => {
    if (!registerGlobally) return;
    registerDirectorySlice(slice);
  }, [registerGlobally, slice, registerDirectorySlice]);

  React.useEffect(() => {
    if (!registerGlobally) return;
    return () => {
      registerDirectorySlice(null);
    };
  }, [registerGlobally, registerDirectorySlice]);

  return (
    <DirectoryContext.Provider value={contextValue}>
      <DirectorySliceContext.Provider value={slice}>{children}</DirectorySliceContext.Provider>
    </DirectoryContext.Provider>
  );
}

const NOOP_RETRY = () => {};

export function useDirectory(): DirectoryContextValue {
  const ctx = React.useContext(DirectoryContext);
  const fallbackSlice = React.useContext(DirectorySliceContext);
  const directory = React.useMemo(
    () => (ctx ? ctx.directory : (fallbackSlice?.directory ?? buildStaticClientDirectory())),
    [ctx, fallbackSlice?.directory],
  );
  if (ctx) return ctx;
  return {
    directory,
    keyModalModel: fallbackSlice?.keyModalModel ?? null,
    proofTarget: fallbackSlice?.proofTarget ?? null,
    liveModelsCount:
      fallbackSlice?.liveModelsCount ?? directory.models.length + MEDIA_MODELS.length,
    liveFetchedAt: directory.generatedAt || null,
    liveError: null,
    isLiveLoading: false,
    incidentsLoaded: false,
    incidentFeedFailed: false,
    retryLiveFeed: NOOP_RETRY,
  };
}
