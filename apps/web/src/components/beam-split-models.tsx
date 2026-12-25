'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Check,
  ChevronDown,
  Columns2,
  Copy,
  Flame,
  GitBranch,
  KeyRound,
  Link2,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import {
  getNeverStopChainForModel,
  PROVIDER_METADATA,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared/models';
import {
  MEDIA_MODELS,
  type MediaTabGroup,
  type WiresealMediaModel,
} from '@wireseal/shared/media-models';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import {
  evaluateMediaModelAvailability,
  formatCheckedUtcTimestamp,
  toOfflineProviderSet,
} from '@/lib/live-availability';
import { getModelPageHref } from '@/lib/model-slugs';
import { verifyReceiptInBrowser } from '@/lib/verify-client';
import { useWireseal } from './app-providers';
import { useDirectory } from './directory-provider';
import { WiresealLogo } from './wireseal-logo';
import { OpticalSilkCanvas } from './optical-silk-canvas';
import { HighlightedCode } from './code-highlight';
import { AnimatedNumber } from './animated-number';
import { BRAND_META, BrandIcon, getModelBrandKey, type BrandKey, type BrandMeta } from './brand-icon';
import { formatMessage, type Locale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { EASE_DRAWER, EASE_OUT, getWaveDelay, SPRING_CATEGORY } from '@/lib/motion';
import { cn, formatContextLength, formatModelMaker } from '@/lib/utils';
import { formatProviderShort } from '@/lib/catalog-utils';
import { useSession } from '@/lib/auth-client';
import {
  syncAccountQuotaSessionUser,
  useAccountQuotas,
} from '@/hooks/use-account-quotas';
import {
  computeMediaModelQuotaStatus,
  computeModelQuotaStatus,
  formatCompactCount,
  formatModelQuotaBadge,
  isQuotaStatusUsable,
  type AccountQuotaSnapshot,
  type ModelQuotaStatus,
  type QuotaCopyLabels,
  type RouteQuotaDetail,
} from '@/lib/model-quota';

const LazyCompareDrawer = dynamic(
  () => import('./compare-drawer').then((mod) => ({ default: mod.CompareDrawer })),
  { ssr: false },
);

const LazyChainDrawer = dynamic(
  () => import('./chain-drawer').then((mod) => ({ default: mod.ChainDrawer })),
  { ssr: false },
);

import {
  type AccessFilter,
  type BrandGroup,
  type CategoryFilter,
  type CodeLang,
  type MediaBrandGroup,
  type SortDir,
  type SortKey,
  CODE_LANGS,
  LLM_CATEGORIES,
  MAX_COMPARE_COLUMNS,
  MAX_PINNED,
  MEDIA_CATEGORIES,
  MODELS_UI_COPY,
  ONE_CLICK_OAUTH_PROVIDERS,
  SECONDARY_MEDIA_MODEL_IDS,
  SECONDARY_MODEL_IDS,
  VALID_TAB_PARAMS,
  ZERO_SIGNUP_PROVIDERS,
  applyZdrSlug,
  buildMediaSnippet,
  buildUniversalSnippet,
  countUniquePools,
  getTrendingRank,
  groupMediaByBrand,
  groupModelsByBrand,
  hashSeed,
  isMediaTab,
  isNicheLlmEntry,
  isTrendingModelId,
  matchesAccessFilter,
  modelMatchesSingleRouteFilters,
  splitBrandPrefix,
} from './beam-split-models/catalog-helpers';

interface LiveCheckState {
  readonly status: 'checking' | 'verified' | 'error';
  readonly durationMs?: number;
  readonly receipt?: WiresealReceipt;
  readonly error?: string;
}

export interface ModelsAccountAccessState<
  TModelEntry extends { readonly model: WiresealModel } = EnrichedModelEntry,
> {
  readonly llmQuotaById: ReadonlyMap<string, ModelQuotaStatus>;
  readonly mediaQuotaById: ReadonlyMap<string, ModelQuotaStatus>;
  readonly readyNowModelIdSet: ReadonlySet<string>;
  readonly unlockedLlmModels: readonly TModelEntry[];
  readonly unlockedMediaModels: readonly WiresealMediaModel[];
  readonly unlockedModelIdSet: ReadonlySet<string>;
  readonly connectedSourceCount: number;
}

export function computeModelsAccountAccess<
  TModelEntry extends { readonly model: WiresealModel } = EnrichedModelEntry,
>(params: {
  readonly allModels: readonly TModelEntry[];
  readonly liveMediaModels: readonly WiresealMediaModel[];
  readonly quotaSnapshot: AccountQuotaSnapshot;
  readonly quotaHydrated: boolean;
  readonly zdrOnly: boolean;
  readonly quotaNowMs: number;
}): ModelsAccountAccessState<TModelEntry> {
  const {
    allModels,
    liveMediaModels,
    quotaSnapshot,
    quotaHydrated,
    zdrOnly,
    quotaNowMs,
  } = params;
  const llmMap = new Map<string, ModelQuotaStatus>();
  const mediaMap = new Map<string, ModelQuotaStatus>();
  const readyNowIds = new Set<string>();
  const usableLlms: TModelEntry[] = [];
  const usableMedia: WiresealMediaModel[] = [];
  const usableIds = new Set<string>();
  const activeProviders = new Set<UpstreamProviderId>();
  const isSignedInVaultReady = quotaHydrated && quotaSnapshot.signedIn;

  for (const entry of allModels) {
    const status = computeModelQuotaStatus(entry.model, quotaSnapshot, {
      zdrOnly,
      nowMs: quotaNowMs,
    });
    llmMap.set(entry.model.id, status);
    if (isQuotaStatusUsable(status)) {
      readyNowIds.add(entry.model.id);
    }

    if (isSignedInVaultReady) {
      const vaultStatus = zdrOnly
        ? computeModelQuotaStatus(entry.model, quotaSnapshot, {
            zdrOnly: false,
            nowMs: quotaNowMs,
          })
        : status;
      if (isQuotaStatusUsable(vaultStatus)) {
        usableLlms.push(entry);
        usableIds.add(entry.model.id);
        for (const r of vaultStatus.routes) {
          if (r.accessMethod !== 'unconnected') {
            activeProviders.add(r.provider);
          }
        }
      }
    }
  }

  for (const media of liveMediaModels) {
    const status = computeMediaModelQuotaStatus(media, quotaSnapshot, {
      zdrOnly,
      nowMs: quotaNowMs,
    });
    mediaMap.set(media.id, status);
    if (isQuotaStatusUsable(status)) {
      readyNowIds.add(media.id);
    }

    if (isSignedInVaultReady) {
      const vaultStatus = zdrOnly
        ? computeMediaModelQuotaStatus(media, quotaSnapshot, {
            zdrOnly: false,
            nowMs: quotaNowMs,
          })
        : status;
      if (isQuotaStatusUsable(vaultStatus)) {
        usableMedia.push(media);
        usableIds.add(media.id);
        for (const r of vaultStatus.routes) {
          if (r.accessMethod !== 'unconnected') {
            activeProviders.add(r.provider);
          }
        }
      }
    }
  }

  return {
    llmQuotaById: llmMap,
    mediaQuotaById: mediaMap,
    readyNowModelIdSet: readyNowIds,
    unlockedLlmModels: usableLlms,
    unlockedMediaModels: usableMedia,
    unlockedModelIdSet: usableIds,
    connectedSourceCount: activeProviders.size,
  };
}

export function BeamSplitModels() {
  const {
    directory,
    apiBaseUrl,
    activeModelId,
    setActiveModelId,
    openKeyModal,
    openProofForModel,
    keyModalModel,
    proofTarget,
    paletteOpen,
    lastMintedKey,
    zdrOnly,
    setZdrOnly,
  } = useWireseal();
  const { liveFetchedAt, liveError, isLiveLoading, retryLiveFeed } = useDirectory();
  const { locale, t } = useI18n();
  const ui = MODELS_UI_COPY[locale] ?? MODELS_UI_COPY.en;
  const reduceMotion = useReducedMotion();
  const { data: session, isPending: sessionPending } = useSession();

  React.useEffect(() => {
    if (!sessionPending) {
      syncAccountQuotaSessionUser(session?.user?.id ?? null);
    }
  }, [sessionPending, session?.user?.id]);

  const {
    snapshot: quotaSnapshot,
    loading: quotaLoading,
    hydrated: quotaHydrated,
    nowMs: quotaNowMs,
  } = useAccountQuotas({
    offlineProviders: directory.offlineProviders,
  });

  const quotaLabels = React.useMemo<QuotaCopyLabels>(
    () => ({
      freeCloud: t.chat.freeCloud,
      quotaReady: t.chat.quotaReady,
      quotaExhausted: t.chat.quotaExhausted,
      quotaNeedsSetup: t.chat.quotaNeedsSetup,
      quotaNoZdr: t.chat.quotaNoZdr,
    }),
    [
      t.chat.freeCloud,
      t.chat.quotaExhausted,
      t.chat.quotaNeedsSetup,
      t.chat.quotaNoZdr,
      t.chat.quotaReady,
    ],
  );

  const renderRouteQuotaLine = (route: RouteQuotaDetail) => {
    const methodLabel =
      route.accessMethod === 'zero-signup-cloud'
        ? t.chat.freeCloud
        : route.accessMethod === 'oauth'
          ? 'OAuth'
          : route.accessMethod === 'byok'
            ? 'BYOK'
            : null;
    const quotaText =
      route.state === 'cooldown'
        ? `429 · ${route.cooldownSeconds ?? 1}s`
        : route.state === 'exhausted'
          ? `0/${route.limit ?? 0}`
          : route.source === 'free-cloud'
            ? t.chat.freeCloud
            : route.remaining === null
              ? route.balanceLabel ?? t.chat.quotaReady
              : route.unit === 'req' && route.limit !== null
                ? `${route.remaining}/${route.limit}`
                : `${formatCompactCount(route.remaining)} ${route.unit}`;
    return (
      <div
        key={`${route.provider}:${route.upstreamModelId}`}
        className="flex items-center justify-between gap-2 text-[11px]"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              route.state === 'ready'
                ? 'bg-verified'
                : route.state === 'low' || route.state === 'cooldown'
                  ? 'bg-degraded'
                  : route.state === 'exhausted'
                    ? 'bg-failed'
                    : 'bg-border-strong',
            )}
          />
          <span dir="ltr" className="truncate font-medium text-foreground">
            {formatProviderShort(route.provider)}
          </span>
          {methodLabel && (
            <span className="shrink-0 rounded border border-border px-1 py-px font-mono text-[9.5px] text-muted-foreground">
              {methodLabel}
            </span>
          )}
        </div>
        {route.accessMethod === 'unconnected' ? (
          <Link
            href={`/keys?provider=${encodeURIComponent(route.provider)}`}
            className="shrink-0 font-mono text-[10.5px] text-muted-foreground underline-offset-4 hover:text-verified hover:underline"
          >
            {t.common.getKey}
          </Link>
        ) : (
          <span
            dir="auto"
            className={cn(
              'shrink-0 font-mono text-[10.5px] tabular-nums',
              route.state === 'exhausted'
                ? 'text-failed'
                : route.state === 'cooldown' || route.state === 'low'
                  ? 'text-degraded'
                  : 'text-verified',
            )}
          >
            {quotaText}
          </span>
        )}
      </div>
    );
  };

  const allModels = React.useMemo(
    () => directory.models.filter((entry) => entry.liveAvailable !== false),
    [directory.models],
  );
  const offlineLlmModels = React.useMemo(
    () => directory.models.filter((entry) => entry.liveAvailable === false),
    [directory.models],
  );
  const offlineProviderSet = React.useMemo(
    () => new Set<UpstreamProviderId>(directory.offlineProviders ?? []),
    [directory.offlineProviders],
  );
  const liveMediaModels = React.useMemo(
    () =>
      MEDIA_MODELS.filter(
        (media) =>
          evaluateMediaModelAvailability(media, { offlineProviders: offlineProviderSet })
            .liveAvailable,
      ),
    [offlineProviderSet],
  );
  const offlineMediaModels = React.useMemo(
    () =>
      MEDIA_MODELS.filter(
        (media) =>
          !evaluateMediaModelAvailability(media, { offlineProviders: offlineProviderSet })
            .liveAvailable,
      ),
    [offlineProviderSet],
  );
  const defaultModelId = React.useMemo(() => {
    const initialPrimary = allModels.filter((e) => !isNicheLlmEntry(e));
    const firstGroup = groupModelsByBrand(initialPrimary)[0];
    return firstGroup?.models[0]?.model.id ?? allModels[0]?.model.id ?? '';
  }, [allModels]);

  const [category, setCategory] = React.useState<CategoryFilter>('all');
  const [readyNowOnly, setReadyNowOnly] = React.useState(false);
  const [showOffline, setShowOffline] = React.useState(false);
  const [accessFilter, setAccessFilter] = React.useState<AccessFilter | null>(null);
  const [searchQuery, setSearchQuery] = React.useState('');
  const deferredSearchQuery = React.useDeferredValue(searchQuery);
  const [sortKey, setSortKey] = React.useState<SortKey | null>(null);
  const [sortDir, setSortDir] = React.useState<SortDir>('desc');
  const [showAllModels, setShowAllModels] = React.useState(false);
  const [expandedId, setExpandedId] = React.useState<string | null>(defaultModelId);

  // If live availability removes the initially expanded offline model, shift cleanly to the live flagship
  React.useEffect(() => {
    if (showOffline || !expandedId) return;
    if (isMediaTab(category)) return;
    const isStillLive =
      allModels.some((e) => e.model.id === expandedId) ||
      liveMediaModels.some((m) => m.id === expandedId);
    if (!isStillLive && defaultModelId) {
      setExpandedId(defaultModelId);
    }
  }, [allModels, category, defaultModelId, expandedId, liveMediaModels, showOffline]);
  const [collapsedBrands, setCollapsedBrands] = React.useState<Record<string, boolean>>({});
  const [expandedBrandMore, setExpandedBrandMore] = React.useState<Record<string, boolean>>({});
  const [codeOpenFor, setCodeOpenFor] = React.useState<string | null>(null);
  const [codeLang, setCodeLang] = React.useState<CodeLang>('any');
  const [neverStopOverrides, setNeverStopOverrides] = React.useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
  const [sweepingId, setSweepingId] = React.useState<string | null>(null);
  const [liveChecks, setLiveChecks] = React.useState<Record<string, LiveCheckState>>({});
  const [pinnedIds, setPinnedIds] = React.useState<string[]>([]);
  const [compareOpen, setCompareOpen] = React.useState(false);
  const [compareEverOpened, setCompareEverOpened] = React.useState(false);
  const [chainOpen, setChainOpen] = React.useState(false);
  const [chainEverOpened, setChainEverOpened] = React.useState(false);
  const [chainSeedIds, setChainSeedIds] = React.useState<string[]>([]);

  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const urlHydratedRef = React.useRef(false);
  const hasUrlSyncIntentRef = React.useRef(false);
  const initialActiveModelIdRef = React.useRef<string>(activeModelId);
  const copyTimerRef = React.useRef<number | null>(null);
  const sweepTimerRef = React.useRef<number | null>(null);
  const rowRectCacheRef = React.useRef<WeakMap<HTMLElement, DOMRect>>(new WeakMap());

  React.useEffect(() => {
    rowRectCacheRef.current = new WeakMap();
  }, [expandedId]);

  React.useEffect(() => {
    const invalidate = () => {
      rowRectCacheRef.current = new WeakMap();
    };
    window.addEventListener('scroll', invalidate, { passive: true });
    window.addEventListener('resize', invalidate, { passive: true });
    return () => {
      window.removeEventListener('scroll', invalidate);
      window.removeEventListener('resize', invalidate);
    };
  }, []);

  const handleRowPointerEnter = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (reduceMotion) return;
      rowRectCacheRef.current.set(e.currentTarget, e.currentTarget.getBoundingClientRect());
    },
    [reduceMotion],
  );

  const handleRowPointerMove = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (reduceMotion) return;
      const el = e.currentTarget;
      let rect = rowRectCacheRef.current.get(el);
      if (!rect) {
        rect = el.getBoundingClientRect();
        rowRectCacheRef.current.set(el, rect);
      }
      el.style.setProperty('--mx', `${e.clientX - rect.left}px`);
      el.style.setProperty('--my', `${e.clientY - rect.top}px`);
    },
    [reduceMotion],
  );

  const handleTabListKeyDown = React.useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      e.key !== 'ArrowRight' &&
      e.key !== 'ArrowLeft' &&
      e.key !== 'Home' &&
      e.key !== 'End'
    ) {
      return;
    }
    const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    if (tabs.length === 0) return;
    const currentIndex = tabs.findIndex((tab) => tab === document.activeElement);
    if (currentIndex < 0) return;
    e.preventDefault();
    let nextIndex = currentIndex;
    if (e.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = tabs.length - 1;
    const targetTab = tabs[nextIndex];
    targetTab?.focus();
    targetTab?.click();
  }, []);

  React.useEffect(() => {
    if (compareOpen) setCompareEverOpened(true);
  }, [compareOpen]);

  React.useEffect(() => {
    if (chainOpen) setChainEverOpened(true);
  }, [chainOpen]);

  const openChainBuilder = React.useCallback((seedIds: readonly string[]) => {
    setChainSeedIds([...seedIds]);
    setChainOpen(true);
  }, []);

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (sweepTimerRef.current !== null) window.clearTimeout(sweepTimerRef.current);
    };
  }, []);

  // Hydrate `?tab=...&q=...&zdr=1&access=...&ready=1&sort=...&offline=1&model=...&compare=a,b,c` safely on mount
  React.useEffect(() => {
    if (typeof window === 'undefined' || urlHydratedRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab')?.trim() as CategoryFilter | null;
    const qParam = params.get('q');
    const zdrParam = params.get('zdr')?.trim().toLowerCase();
    const accessParam = params.get('access')?.trim();
    const readyParam = params.get('ready')?.trim().toLowerCase();
    const sortParam = params.get('sort')?.trim();
    const dirParam = params.get('dir')?.trim();
    const offlineParam = params.get('offline')?.trim().toLowerCase();
    const modelParam = params.get('model')?.trim();
    const compareParam = params.get('compare')?.trim();

    if (tabParam && VALID_TAB_PARAMS.has(tabParam)) {
      hasUrlSyncIntentRef.current = true;
      setCategory(tabParam as CategoryFilter);
      setSortKey(null);
      if (isMediaTab(tabParam as CategoryFilter)) {
        const firstInTab = groupMediaByBrand(
          liveMediaModels.filter((m) => m.tabGroup === tabParam),
        )[0]?.models[0];
        if (firstInTab) setExpandedId(firstInTab.id);
      }
    }

    if (qParam !== null && qParam.length > 0) {
      hasUrlSyncIntentRef.current = true;
      setSearchQuery(qParam);
    }

    if (zdrParam === '1' || zdrParam === 'true') {
      hasUrlSyncIntentRef.current = true;
      setZdrOnly(true);
    }

    if (accessParam === 'no-signup' || accessParam === 'oauth' || accessParam === 'api-key') {
      hasUrlSyncIntentRef.current = true;
      setAccessFilter(accessParam);
    }

    if (readyParam === '1' || readyParam === 'true') {
      hasUrlSyncIntentRef.current = true;
      setReadyNowOnly(true);
    }

    if (
      sortParam === 'name' ||
      sortParam === 'pools' ||
      sortParam === 'context' ||
      sortParam === 'speed'
    ) {
      hasUrlSyncIntentRef.current = true;
      setSortKey(sortParam);
      if (dirParam === 'asc' || dirParam === 'desc') {
        setSortDir(dirParam);
      } else {
        setSortDir(sortParam === 'name' ? 'asc' : 'desc');
      }
    }

    if (offlineParam === '1' || offlineParam === 'true') {
      hasUrlSyncIntentRef.current = true;
      setShowOffline(true);
    }

    if (modelParam) {
      const matched = directory.models.find((m) => m.model.id === modelParam);
      if (matched) {
        hasUrlSyncIntentRef.current = true;
        setActiveModelId(matched.model.id);
        setExpandedId(matched.model.id);
        if (matched.liveAvailable === false) {
          setShowOffline(true);
        }
        if (isNicheLlmEntry(matched)) {
          setShowAllModels(true);
        }
        if (SECONDARY_MODEL_IDS.has(matched.model.id)) {
          const bk = getModelBrandKey(matched.model);
          setExpandedBrandMore((prev) => ({ ...prev, [bk]: true }));
        }
      } else {
        const matchedMedia = MEDIA_MODELS.find((m) => m.id === modelParam);
        if (matchedMedia) {
          hasUrlSyncIntentRef.current = true;
          setCategory(matchedMedia.tabGroup);
          setSortKey(null);
          setExpandedId(matchedMedia.id);
          setCodeOpenFor(null);
          if (SECONDARY_MEDIA_MODEL_IDS.has(matchedMedia.id)) {
            const mediaBrand = getModelBrandKey(matchedMedia.id);
            setExpandedBrandMore((prev) => ({
              ...prev,
              [`media:${matchedMedia.tabGroup}:${mediaBrand}`]: true,
            }));
          }
          if (
            !evaluateMediaModelAvailability(matchedMedia, {
              offlineProviders: offlineProviderSet,
            }).liveAvailable
          ) {
            setShowOffline(true);
          }
          window.requestAnimationFrame(() => {
            document
              .querySelector<HTMLElement>(`[data-media-row="${CSS.escape(matchedMedia.id)}"]`)
              ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          });
        }
      }
    }

    if (compareParam) {
      const validIds: string[] = [];
      for (const rawId of compareParam.split(',')) {
        const clean = rawId.trim();
        if (!clean || validIds.includes(clean)) continue;
        if (allModels.some((m) => m.model.id === clean)) {
          validIds.push(clean);
          if (validIds.length >= MAX_PINNED) break;
        }
      }
      if (validIds.length > 0) {
        hasUrlSyncIntentRef.current = true;
        setPinnedIds(validIds);
        setCompareOpen(true);
      }
    }

    urlHydratedRef.current = true;
  }, [
    allModels,
    directory.models,
    liveMediaModels,
    offlineProviderSet,
    setActiveModelId,
    setZdrOnly,
  ]);

  // Instant cross-component selection when picking a Decision/Multimodal model from Ctrl+K
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    function handleSelectModel(event: Event) {
      const detail = (event as CustomEvent<{ modelId?: string; tabGroup?: MediaTabGroup }>).detail;
      if (!detail?.modelId) return;
      if (detail.tabGroup && isMediaTab(detail.tabGroup)) {
        setCategory(detail.tabGroup);
        setSortKey(null);
        setSearchQuery('');
        setExpandedId(detail.modelId);
        setCodeOpenFor(null);
        window.requestAnimationFrame(() => {
          document
            .querySelector<HTMLElement>(`[data-media-row="${CSS.escape(detail.modelId!)}"]`)
            ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
      }
    }
    window.addEventListener('wireseal:select-model', handleSelectModel);
    return () => window.removeEventListener('wireseal:select-model', handleSelectModel);
  }, []);

  // Bidirectionally sync `?q=`, `?tab=`, `?zdr=1`, `?access=`, `?ready=1`, `?sort=`, `?offline=1`, `?model=`, `?compare=`
  React.useEffect(() => {
    if (typeof window === 'undefined' || !urlHydratedRef.current) return;
    const hasFilterOrSearchIntent =
      searchQuery.trim().length > 0 ||
      category !== 'all' ||
      zdrOnly ||
      accessFilter !== null ||
      readyNowOnly ||
      sortKey !== null ||
      showOffline ||
      pinnedIds.length > 0;

    if (
      !hasUrlSyncIntentRef.current &&
      !hasFilterOrSearchIntent &&
      activeModelId === initialActiveModelIdRef.current
    ) {
      return;
    }

    hasUrlSyncIntentRef.current = true;
    const url = new URL(window.location.href);

    if (category === 'all') {
      url.searchParams.delete('tab');
    } else {
      url.searchParams.set('tab', category);
    }

    const trimmedQuery = searchQuery.trim();
    if (trimmedQuery.length > 0) {
      url.searchParams.set('q', trimmedQuery);
    } else {
      url.searchParams.delete('q');
    }

    if (zdrOnly) {
      url.searchParams.set('zdr', '1');
    } else {
      url.searchParams.delete('zdr');
    }

    if (accessFilter) {
      url.searchParams.set('access', accessFilter);
    } else {
      url.searchParams.delete('access');
    }

    if (readyNowOnly) {
      url.searchParams.set('ready', '1');
    } else {
      url.searchParams.delete('ready');
    }

    if (sortKey) {
      url.searchParams.set('sort', sortKey);
      url.searchParams.set('dir', sortDir);
    } else {
      url.searchParams.delete('sort');
      url.searchParams.delete('dir');
    }

    if (showOffline) {
      url.searchParams.set('offline', '1');
    } else {
      url.searchParams.delete('offline');
    }

    if (activeModelId && category !== 'my-access' && activeModelId !== initialActiveModelIdRef.current) {
      url.searchParams.set('model', activeModelId);
    } else if (category === 'my-access') {
      url.searchParams.delete('model');
    }

    if (pinnedIds.length > 0) {
      url.searchParams.set('compare', pinnedIds.join(','));
    } else {
      url.searchParams.delete('compare');
    }

    const nextRelative = `${url.pathname}${url.search}${url.hash}`;
    const currRelative = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextRelative !== currRelative) {
      window.history.replaceState(null, '', nextRelative);
    }
  }, [
    accessFilter,
    activeModelId,
    category,
    pinnedIds,
    readyNowOnly,
    searchQuery,
    showOffline,
    sortDir,
    sortKey,
    zdrOnly,
  ]);

  const {
    llmQuotaById,
    mediaQuotaById,
    readyNowModelIdSet,
    unlockedLlmModels,
    unlockedMediaModels,
    unlockedModelIdSet,
    connectedSourceCount,
  } = React.useMemo(
    () =>
      computeModelsAccountAccess({
        allModels,
        liveMediaModels,
        quotaSnapshot,
        quotaHydrated,
        zdrOnly,
        quotaNowMs,
      }),
    [allModels, liveMediaModels, quotaHydrated, quotaNowMs, quotaSnapshot, zdrOnly],
  );

  const unlockedTotalCount = unlockedLlmModels.length + unlockedMediaModels.length;
  const isMyAccessView = category === 'my-access';

  const getReadyProvidersForQuota = React.useCallback(
    (status: ModelQuotaStatus | undefined): ReadonlySet<UpstreamProviderId> | null => {
      if (!readyNowOnly) return null;
      if (!status || status.zdrBlocked || status.allOffline) return new Set<UpstreamProviderId>();
      const set = new Set<UpstreamProviderId>();
      for (const r of status.routes) {
        if (r.accessMethod !== 'unconnected' && !r.isOffline) {
          set.add(r.provider);
        }
      }
      return set;
    },
    [readyNowOnly],
  );

  const sourceLlmModels = showOffline ? directory.models : allModels;
  const sourceMediaModels = showOffline ? MEDIA_MODELS : liveMediaModels;

  const matchesLlmQuery = React.useCallback((entry: EnrichedModelEntry, q: string): boolean => {
    if (!q) return true;
    const maker = formatModelMaker(entry.model).toLowerCase();
    const ctxLabel = formatContextLength(entry.model.contextLength).toLowerCase();
    return (
      entry.model.name.toLowerCase().includes(q) ||
      entry.model.id.toLowerCase().includes(q) ||
      entry.model.bestFor.toLowerCase().includes(q) ||
      maker.includes(q) ||
      ctxLabel.includes(q) ||
      entry.model.routes.some(
        (r) =>
          r.provider.toLowerCase().includes(q) ||
          formatProviderShort(r.provider).toLowerCase().includes(q),
      )
    );
  }, []);

  const matchesMediaQuery = React.useCallback((m: WiresealMediaModel, q: string): boolean => {
    if (!q) return true;
    return (
      m.name.toLowerCase().includes(q) ||
      m.id.toLowerCase().includes(q) ||
      m.family.toLowerCase().includes(q) ||
      m.bestFor.toLowerCase().includes(q) ||
      m.specLabel.toLowerCase().includes(q) ||
      m.modality.toLowerCase().includes(q) ||
      m.tabGroup.toLowerCase().includes(q) ||
      m.endpoint.toLowerCase().includes(q) ||
      m.routes.some(
        (r) =>
          r.provider.toLowerCase().includes(q) ||
          formatProviderShort(r.provider).toLowerCase().includes(q),
      )
    );
  }, []);

  const filteredMediaModels = React.useMemo(() => {
    if (!isMediaTab(category)) return [];
    const q = deferredSearchQuery.trim().toLowerCase();
    return sourceMediaModels
      .filter((m) => {
        if (m.tabGroup !== category) return false;
        const mediaQuota =
          mediaQuotaById.get(m.id) ??
          computeMediaModelQuotaStatus(m, quotaSnapshot, { zdrOnly, nowMs: quotaNowMs });
        if (readyNowOnly && !readyNowModelIdSet.has(m.id)) {
          return false;
        }
        if (
          !modelMatchesSingleRouteFilters(m.routes, {
            accessFilter,
            zdrOnly,
            requireLiveRoute: !showOffline,
            offlineProviders: showOffline ? null : offlineProviderSet,
            readyProviders: getReadyProvidersForQuota(mediaQuota),
          })
        ) {
          return false;
        }
        return matchesMediaQuery(m, q);
      })
      .sort((a, b) => a.popularityRank - b.popularityRank);
  }, [
    accessFilter,
    category,
    deferredSearchQuery,
    getReadyProvidersForQuota,
    matchesMediaQuery,
    mediaQuotaById,
    offlineProviderSet,
    quotaNowMs,
    quotaSnapshot,
    readyNowModelIdSet,
    readyNowOnly,
    showOffline,
    sourceMediaModels,
    zdrOnly,
  ]);

  // Inline cross-tab search across ALL Decision & Multimodal models when searching on LLM/All tabs
  const inlineMediaMatches = React.useMemo(() => {
    if (isMediaTab(category) || category === 'my-access') return [];
    const q = deferredSearchQuery.trim().toLowerCase();
    if (!q) return [];
    return sourceMediaModels
      .filter((m) => {
        const mediaQuota =
          mediaQuotaById.get(m.id) ??
          computeMediaModelQuotaStatus(m, quotaSnapshot, { zdrOnly, nowMs: quotaNowMs });
        if (readyNowOnly && !readyNowModelIdSet.has(m.id)) {
          return false;
        }
        if (
          !modelMatchesSingleRouteFilters(m.routes, {
            accessFilter,
            zdrOnly,
            requireLiveRoute: !showOffline,
            offlineProviders: showOffline ? null : offlineProviderSet,
            readyProviders: getReadyProvidersForQuota(mediaQuota),
          })
        ) {
          return false;
        }
        return matchesMediaQuery(m, q);
      })
      .sort((a, b) => a.popularityRank - b.popularityRank);
  }, [
    accessFilter,
    category,
    deferredSearchQuery,
    getReadyProvidersForQuota,
    matchesMediaQuery,
    mediaQuotaById,
    offlineProviderSet,
    quotaNowMs,
    quotaSnapshot,
    readyNowModelIdSet,
    readyNowOnly,
    showOffline,
    sourceMediaModels,
    zdrOnly,
  ]);

  const filteredUnlockedLlms = React.useMemo(() => {
    if (!isMyAccessView || unlockedLlmModels.length === 0) return [];
    const q = deferredSearchQuery.trim().toLowerCase();
    return unlockedLlmModels
      .filter((entry) => {
        const zdrStatus =
          llmQuotaById.get(entry.model.id) ??
          computeModelQuotaStatus(entry.model, quotaSnapshot, {
            zdrOnly,
            nowMs: quotaNowMs,
          });
        if (zdrOnly && !isQuotaStatusUsable(zdrStatus)) {
          return false;
        }
        const readyProviders = new Set<UpstreamProviderId>(
          zdrStatus.routes
            .filter((r) => r.accessMethod !== 'unconnected' && !r.isOffline)
            .map((r) => r.provider),
        );
        if (
          !modelMatchesSingleRouteFilters(entry.model.routes, {
            accessFilter,
            zdrOnly,
            requireLiveRoute: true,
            offlineProviders: offlineProviderSet,
            readyProviders,
          })
        ) {
          return false;
        }
        return matchesLlmQuery(entry, q);
      })
      .sort((a, b) => a.model.popularityRank - b.model.popularityRank);
  }, [
    accessFilter,
    deferredSearchQuery,
    isMyAccessView,
    llmQuotaById,
    matchesLlmQuery,
    offlineProviderSet,
    quotaNowMs,
    quotaSnapshot,
    unlockedLlmModels,
    zdrOnly,
  ]);

  const filteredUnlockedMedia = React.useMemo(() => {
    if (!isMyAccessView || unlockedMediaModels.length === 0) return [];
    const q = deferredSearchQuery.trim().toLowerCase();
    return unlockedMediaModels
      .filter((m) => {
        const zdrStatus =
          mediaQuotaById.get(m.id) ??
          computeMediaModelQuotaStatus(m, quotaSnapshot, {
            zdrOnly,
            nowMs: quotaNowMs,
          });
        if (zdrOnly && !isQuotaStatusUsable(zdrStatus)) {
          return false;
        }
        const readyProviders = new Set<UpstreamProviderId>(
          zdrStatus.routes
            .filter((r) => r.accessMethod !== 'unconnected' && !r.isOffline)
            .map((r) => r.provider),
        );
        if (
          !modelMatchesSingleRouteFilters(m.routes, {
            accessFilter,
            zdrOnly,
            requireLiveRoute: true,
            offlineProviders: offlineProviderSet,
            readyProviders,
          })
        ) {
          return false;
        }
        return matchesMediaQuery(m, q);
      })
      .sort((a, b) => a.popularityRank - b.popularityRank);
  }, [
    accessFilter,
    deferredSearchQuery,
    isMyAccessView,
    matchesMediaQuery,
    mediaQuotaById,
    offlineProviderSet,
    quotaNowMs,
    quotaSnapshot,
    unlockedMediaModels,
    zdrOnly,
  ]);

  const myAccessLlmGroups = React.useMemo(
    () => groupModelsByBrand(filteredUnlockedLlms),
    [filteredUnlockedLlms],
  );

  const myAccessMediaGroups = React.useMemo(
    () => groupMediaByBrand(filteredUnlockedMedia),
    [filteredUnlockedMedia],
  );

  const mediaBrandGroups = React.useMemo(
    () => groupMediaByBrand(filteredMediaModels),
    [filteredMediaModels],
  );

  const activeMediaView = isMediaTab(category);

  const filteredModels = React.useMemo(() => {
    if (isMediaTab(category) || category === 'my-access') return [];
    const q = deferredSearchQuery.trim().toLowerCase();
    return sourceLlmModels
      .filter((entry) => {
        if (category === 'trending') {
          if (!isTrendingModelId(entry.model.id)) return false;
        } else if (category === 'flagship') {
          if (!entry.model.isFlagship) return false;
        } else if (category === 'subagent') {
          if (!entry.model.isSubagent) return false;
        } else if (category === 'vision') {
          if (entry.model.category !== 'vision' && !entry.model.supportsVision) return false;
        } else if (category !== 'all' && entry.model.category !== category) {
          return false;
        }

        const llmQuota =
          llmQuotaById.get(entry.model.id) ??
          computeModelQuotaStatus(entry.model, quotaSnapshot, { zdrOnly, nowMs: quotaNowMs });
        if (readyNowOnly && !readyNowModelIdSet.has(entry.model.id)) {
          return false;
        }

        if (
          !modelMatchesSingleRouteFilters(entry.model.routes, {
            accessFilter,
            zdrOnly,
            requireLiveRoute: !showOffline,
            offlineProviders: showOffline ? null : offlineProviderSet,
            readyProviders: getReadyProvidersForQuota(llmQuota),
          })
        ) {
          return false;
        }

        return matchesLlmQuery(entry, q);
      })
      .sort((a, b) => {
        if (category === 'trending') {
          const tDiff = getTrendingRank(a.model.id) - getTrendingRank(b.model.id);
          if (tDiff !== 0) return tDiff;
        }
        return a.model.popularityRank - b.model.popularityRank;
      });
  }, [
    accessFilter,
    category,
    deferredSearchQuery,
    getReadyProvidersForQuota,
    llmQuotaById,
    matchesLlmQuery,
    offlineProviderSet,
    quotaNowMs,
    quotaSnapshot,
    readyNowModelIdSet,
    readyNowOnly,
    showOffline,
    sourceLlmModels,
    zdrOnly,
  ]);

  const hiddenOfflineSearchCount = React.useMemo(() => {
    if (showOffline || isMyAccessView) return 0;
    const q = deferredSearchQuery.trim().toLowerCase();
    if (!q) return 0;

    let hidden = 0;
    if (!isMediaTab(category)) {
      for (const entry of offlineLlmModels) {
        if (category === 'trending' && !isTrendingModelId(entry.model.id)) continue;
        if (category === 'flagship' && !entry.model.isFlagship) continue;
        if (category === 'subagent' && !entry.model.isSubagent) continue;
        if (category === 'vision' && entry.model.category !== 'vision' && !entry.model.supportsVision) {
          continue;
        }
        if (
          category !== 'all' &&
          category !== 'trending' &&
          category !== 'flagship' &&
          category !== 'subagent' &&
          category !== 'vision' &&
          entry.model.category !== category
        ) {
          continue;
        }
        if (
          !modelMatchesSingleRouteFilters(entry.model.routes, {
            accessFilter,
            zdrOnly,
            requireLiveRoute: false,
          })
        ) {
          continue;
        }
        if (matchesLlmQuery(entry, q)) hidden += 1;
      }
    }

    for (const media of offlineMediaModels) {
      if (isMediaTab(category) && media.tabGroup !== category) continue;
      if (
        !modelMatchesSingleRouteFilters(media.routes, {
          accessFilter,
          zdrOnly,
          requireLiveRoute: false,
        })
      ) {
        continue;
      }
      if (matchesMediaQuery(media, q)) hidden += 1;
    }

    return hidden;
  }, [
    accessFilter,
    category,
    deferredSearchQuery,
    isMyAccessView,
    matchesLlmQuery,
    matchesMediaQuery,
    offlineLlmModels,
    offlineMediaModels,
    showOffline,
    zdrOnly,
  ]);

  const isNoSignupZdrZeroMatch =
    accessFilter === 'no-signup' &&
    zdrOnly &&
    (isMyAccessView
      ? filteredUnlockedLlms.length === 0 && filteredUnlockedMedia.length === 0
      : activeMediaView
        ? filteredMediaModels.length === 0
        : filteredModels.length === 0 && inlineMediaMatches.length === 0);

  const isDefaultUnfilteredView =
    category === 'all' &&
    !readyNowOnly &&
    !zdrOnly &&
    !showOffline &&
    accessFilter === null &&
    deferredSearchQuery.trim() === '';
  const isDefaultUnfilteredMedia =
    activeMediaView &&
    !readyNowOnly &&
    !zdrOnly &&
    !showOffline &&
    accessFilter === null &&
    deferredSearchQuery.trim() === '';
  const isTrendingView = category === 'trending';
  const isSortedFlatView = sortKey !== null;

  const trendingQuickPicks = React.useMemo(
    () =>
      allModels
        .filter((entry) => isTrendingModelId(entry.model.id))
        .sort((a, b) => getTrendingRank(a.model.id) - getTrendingRank(b.model.id))
        .slice(0, 6),
    [allModels],
  );

  const featuredModels = React.useMemo(
    () => filteredModels.filter((e) => !isNicheLlmEntry(e)),
    [filteredModels],
  );
  const extraModels = React.useMemo(
    () => filteredModels.filter((e) => isNicheLlmEntry(e)),
    [filteredModels],
  );

  const visibleModels = React.useMemo(() => {
    if (!isDefaultUnfilteredView || isSortedFlatView) return filteredModels;
    return showAllModels ? [...featuredModels, ...extraModels] : featuredModels;
  }, [isDefaultUnfilteredView, isSortedFlatView, filteredModels, showAllModels, featuredModels, extraModels]);

  const sortedFlatModels = React.useMemo(() => {
    if (!sortKey) return visibleModels;
    const mult = sortDir === 'asc' ? 1 : -1;
    return [...visibleModels].sort((a, b) => {
      let diff = 0;
      if (sortKey === 'name') {
        diff = a.model.name.localeCompare(b.model.name);
      } else if (sortKey === 'pools') {
        diff = countUniquePools(a) - countUniquePools(b);
      } else if (sortKey === 'context') {
        diff = a.model.contextLength - b.model.contextLength;
      } else if (sortKey === 'speed') {
        diff = a.model.typicalTokPerSec - b.model.typicalTokPerSec;
      }
      if (diff !== 0) return diff * mult;
      return a.model.popularityRank - b.model.popularityRank;
    });
  }, [visibleModels, sortKey, sortDir]);

  const brandGroups = React.useMemo(() => groupModelsByBrand(visibleModels), [visibleModels]);

  const navigableModels = React.useMemo(() => {
    if (isMyAccessView) {
      return myAccessLlmGroups.flatMap((group) =>
        collapsedBrands[group.brandKey] ? [] : group.models,
      );
    }
    if (isSortedFlatView) return sortedFlatModels;
    if (isTrendingView) return visibleModels;
    return brandGroups.flatMap((group) => {
      if (collapsedBrands[group.brandKey]) return [];
      const primary = group.models.filter((e) => !SECONDARY_MODEL_IDS.has(e.model.id));
      const secondary = group.models.filter((e) => SECONDARY_MODEL_IDS.has(e.model.id));
      const canTuck = isDefaultUnfilteredView && primary.length >= 2 && secondary.length >= 1;
      if (canTuck && !expandedBrandMore[group.brandKey]) {
        return primary;
      }
      return group.models;
    });
  }, [
    isMyAccessView,
    myAccessLlmGroups,
    isSortedFlatView,
    sortedFlatModels,
    isTrendingView,
    visibleModels,
    brandGroups,
    collapsedBrands,
    isDefaultUnfilteredView,
    expandedBrandMore,
  ]);

  const selectedEntry = React.useMemo(() => {
    const exact = visibleModels.find((e) => e.model.id === activeModelId);
    if (exact) return exact;
    return navigableModels[0] ?? visibleModels[0] ?? allModels[0];
  }, [visibleModels, activeModelId, navigableModels, allModels]);

  const pinnedEntries = React.useMemo(
    () =>
      pinnedIds
        .map((id) => allModels.find((m) => m.model.id === id))
        .filter((e): e is EnrichedModelEntry => Boolean(e)),
    [allModels, pinnedIds],
  );

  React.useEffect(() => {
    if (selectedEntry && selectedEntry.model.id !== activeModelId) {
      setActiveModelId(selectedEntry.model.id);
    }
  }, [selectedEntry, activeModelId, setActiveModelId]);

  // Keyboard ergonomics: / focuses search, ↑/↓ steps models, Enter opens Get Key modal
  React.useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (paletteOpen || keyModalModel || proofTarget || compareOpen || chainOpen) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        if (event.key === 'Escape') {
          target.blur();
        }
        return;
      }

      if (event.key === '/') {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (activeMediaView) {
        if (filteredMediaModels.length === 0) return;
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          const curIdx = filteredMediaModels.findIndex((m) => m.id === expandedId);
          const next =
            filteredMediaModels[curIdx < 0 ? 0 : (curIdx + 1) % filteredMediaModels.length];
          if (next) {
            setExpandedId(next.id);
            setCodeOpenFor(null);
          }
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          const curIdx = filteredMediaModels.findIndex((m) => m.id === expandedId);
          const prev =
            filteredMediaModels[
              curIdx < 0
                ? filteredMediaModels.length - 1
                : (curIdx - 1 + filteredMediaModels.length) % filteredMediaModels.length
            ];
          if (prev) {
            setExpandedId(prev.id);
            setCodeOpenFor(null);
          }
        }
        return;
      }

      if (navigableModels.length === 0) return;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const curIdx = navigableModels.findIndex((e) => e.model.id === (expandedId ?? activeModelId));
        const next = navigableModels[curIdx < 0 ? 0 : (curIdx + 1) % navigableModels.length];
        if (next) {
          setActiveModelId(next.model.id);
          setExpandedId(next.model.id);
          setCodeOpenFor(null);
        }
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        const curIdx = navigableModels.findIndex((e) => e.model.id === (expandedId ?? activeModelId));
        const prev =
          navigableModels[
            curIdx < 0
              ? navigableModels.length - 1
              : (curIdx - 1 + navigableModels.length) % navigableModels.length
          ];
        if (prev) {
          setActiveModelId(prev.model.id);
          setExpandedId(prev.model.id);
          setCodeOpenFor(null);
        }
      } else if (
        event.key === 'Enter' &&
        target?.tagName !== 'BUTTON' &&
        target?.tagName !== 'A' &&
        target?.getAttribute('role') !== 'button'
      ) {
        event.preventDefault();
        if (selectedEntry) {
          openKeyModal(selectedEntry.model.id);
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeMediaView,
    activeModelId,
    chainOpen,
    compareOpen,
    expandedId,
    filteredMediaModels,
    keyModalModel,
    navigableModels,
    openKeyModal,
    paletteOpen,
    proofTarget,
    selectedEntry,
    setActiveModelId,
  ]);

  const copyText = React.useCallback((value: string, key: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value).catch(() => {});
    }
    setCopiedKey(key);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1400);
  }, []);

  const handleRunLiveCheck = React.useCallback(
    async (entry: EnrichedModelEntry) => {
      const modelId = entry.model.id;
      if (!entry.latestReceipt) {
        openProofForModel(modelId);
        return;
      }

      setSweepingId(modelId);
      setLiveChecks((prev) => ({ ...prev, [modelId]: { status: 'checking' } }));
      if (sweepTimerRef.current !== null) window.clearTimeout(sweepTimerRef.current);
      sweepTimerRef.current = window.setTimeout(() => {
        setSweepingId((prev) => (prev === modelId ? null : prev));
      }, 860);

      try {
        const result = await verifyReceiptInBrowser(entry.latestReceipt, directory.jwks);
        if (result.ok) {
          setLiveChecks((prev) => ({
            ...prev,
            [modelId]: {
              status: 'verified',
              durationMs: result.durationMs,
              receipt: entry.latestReceipt ?? undefined,
            },
          }));
        } else {
          setLiveChecks((prev) => ({
            ...prev,
            [modelId]: {
              status: 'error',
              error: result.reason || 'Signature mismatch',
            },
          }));
        }
      } catch {
        setLiveChecks((prev) => ({
          ...prev,
          [modelId]: {
            status: 'error',
            error: 'Verification unavailable',
          },
        }));
      }
    },
    [directory.jwks, openProofForModel],
  );

  const toggleBrand = React.useCallback((sectionKey: string) => {
    setCollapsedBrands((prev) => ({ ...prev, [sectionKey]: !prev[sectionKey] }));
  }, []);

  const toggleBrandMore = React.useCallback((brandKey: string) => {
    setExpandedBrandMore((prev) => ({ ...prev, [brandKey]: !prev[brandKey] }));
  }, []);

  const handleSortClick = React.useCallback(
    (col: SortKey) => {
      const initialDir: SortDir = col === 'name' ? 'asc' : 'desc';
      const secondDir: SortDir = col === 'name' ? 'desc' : 'asc';
      if (sortKey !== col) {
        setSortKey(col);
        setSortDir(initialDir);
      } else if (sortDir === initialDir) {
        setSortDir(secondDir);
      } else {
        setSortKey(null);
        setSortDir('desc');
      }
    },
    [sortKey, sortDir],
  );

  const togglePin = React.useCallback((modelId: string) => {
    setPinnedIds((prev) => {
      if (prev.includes(modelId)) {
        return prev.filter((id) => id !== modelId);
      }
      if (prev.length >= MAX_PINNED) return prev;
      return [...prev, modelId];
    });
  }, []);

  const addPin = React.useCallback((modelId: string) => {
    setPinnedIds((prev) => {
      if (prev.includes(modelId) || prev.length >= MAX_PINNED) return prev;
      return [...prev, modelId];
    });
  }, []);

  const removePin = React.useCallback((modelId: string) => {
    setPinnedIds((prev) => prev.filter((id) => id !== modelId));
  }, []);

  const getCategoryLabel = React.useCallback(
    (id: CategoryFilter): string => {
      switch (id) {
        case 'all':
          return t.home.categoryAll;
        case 'trending':
          return t.home.categoryTrending;
        case 'my-access':
          return ui.myAccessTab;
        case 'flagship':
          return t.home.categoryFlagship;
        case 'subagent':
          return t.home.categorySubagent;
        case 'reasoning':
          return t.home.categoryReasoning;
        case 'coding':
          return t.home.categoryCoding;
        case 'vision':
          return t.home.categoryVision;
        case 'fast':
          return t.home.categoryFast;
        case 'decision':
          return t.home.categoryDecision;
        case 'image':
          return t.home.categoryImage;
        case 'audio':
          return t.home.categoryAudio;
        case '3d-video':
          return t.home.category3dVideo;
        case 'rag-ocr':
          return t.home.categoryRagOcr;
      }
    },
    [t.home, ui.myAccessTab],
  );

  const baseUrl = `${apiBaseUrl}/v1`;
  const displayKey = lastMintedKey ?? 'wsl_live_YOUR_API_KEY';
  const heroModelId = expandedId ?? selectedEntry?.model.id ?? defaultModelId;
  const heroSeed = React.useMemo(() => hashSeed(heroModelId), [heroModelId]);

  const renderSortIcon = (col: SortKey) => {
    if (sortKey !== col) {
      return (
        <ArrowUpDown
          aria-hidden="true"
          className="size-3 opacity-35 transition-opacity group-hover:opacity-80"
        />
      );
    }
    return sortDir === 'asc' ? (
      <ArrowUp aria-hidden="true" className="size-3 text-verified" />
    ) : (
      <ArrowDown aria-hidden="true" className="size-3 text-verified" />
    );
  };

  const renderModelRow = (entry: EnrichedModelEntry, showBrandIcon: boolean) => {
    const { model } = entry;
    const isOpen = expandedId === model.id;
    const modelQuota =
      llmQuotaById.get(model.id) ??
      computeModelQuotaStatus(model, quotaSnapshot, {
        zdrOnly,
        nowMs: quotaNowMs,
      });
    const isUnlocked = unlockedModelIdSet.has(model.id) && isQuotaStatusUsable(modelQuota);
    const isPinned = pinnedIds.includes(model.id);
    const pinDisabled = !isPinned && pinnedIds.length >= MAX_PINNED;
    const nameParts = splitBrandPrefix(model.name);
    const displayName = showBrandIcon ? model.name : nameParts.rest;
    const brandKey = getModelBrandKey(model);
    const ctxLabel = formatContextLength(model.contextLength);
    const liveRoutes =
      offlineProviderSet.size > 0
        ? model.routes.filter((r) => !offlineProviderSet.has(r.provider))
        : model.routes;
    const effectiveRoutes = liveRoutes.length > 0 ? liveRoutes : model.routes;
    const uniquePools = Array.from(
      new Set(effectiveRoutes.map((r) => formatProviderShort(r.provider))),
    );
    const modelQuotaLabel = formatModelQuotaBadge(modelQuota, quotaLabels, { compact: true });
    const checkState = liveChecks[model.id];
    const isSweeping = sweepingId === model.id;
    const isCodeOpen = codeOpenFor === model.id;
    const isSinglePool = uniquePools.length <= 1;
    const neverStopEnabled = neverStopOverrides[model.id] ?? isSinglePool;
    const neverStopPeers =
      isCodeOpen && neverStopEnabled
        ? getNeverStopChainForModel(model.id, { zdrOnly }).slice(1)
        : [];
    const baseSnippetSlug = neverStopEnabled ? `${model.id}:never-stop` : model.id;
    const snippetModelId = applyZdrSlug(baseSnippetSlug, zdrOnly);
    const copiedSlug = applyZdrSlug(model.id, zdrOnly);
    const slugCopied = copiedKey === `slug:${model.id}`;
    const codeCopied = copiedKey === `code:${model.id}`;
    const snippet = isCodeOpen
      ? buildUniversalSnippet(baseSnippetSlug, codeLang, baseUrl, displayKey, neverStopPeers, zdrOnly)
      : '';

    return (
      <div
        key={model.id}
        role="listitem"
        data-model-row={model.id}
        data-open={isOpen ? 'true' : 'false'}
        className={cn(
          'precision-row border-b transition-colors duration-150',
          isOpen ? 'border-border-strong' : 'border-border/80',
        )}
      >
        {/* Precision Row Header (Optical Pointer Spotlight + Left Emerald Tick + Zero Layout Thrash) */}
        <div
          onPointerEnter={handleRowPointerEnter}
          onPointerMove={handleRowPointerMove}
          className={cn(
            'precision-row-header flex items-center justify-between gap-2 px-2 py-3.5 transition-colors duration-150 sm:gap-4 sm:px-2.5',
            isOpen ? 'bg-surface' : 'hover:bg-surface-hover',
          )}
        >
          <button
            type="button"
            aria-expanded={isOpen}
            onClick={() => {
              setActiveModelId(model.id);
              setExpandedId((prev) => (prev === model.id ? null : model.id));
              setCodeOpenFor(null);
            }}
            className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 text-start sm:gap-4"
          >
            <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
              {showBrandIcon && (
                <BrandIcon
                  brandKey={brandKey}
                  size={13}
                  className="shrink-0 text-muted-foreground"
                />
              )}
              <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2.5 md:gap-3.5">
                <div className="flex min-w-0 items-baseline gap-2">
                  <span
                    dir="ltr"
                    className={cn(
                      'truncate text-[13.5px] tracking-[-0.01em] text-foreground sm:text-[14px]',
                      isOpen ? 'font-semibold' : 'font-medium',
                    )}
                  >
                    {displayName}
                  </span>
                  {isUnlocked && (
                    <span
                      data-unlocked-indicator="true"
                      title={ui.unlockedBadge}
                      className="inline-flex shrink-0 self-center items-center gap-1 font-mono text-[10px] font-medium text-verified"
                    >
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-verified" />
                      <span className="hidden sm:inline">{ui.unlockedBadge}</span>
                      <span className="sr-only sm:hidden">{ui.unlockedBadge}</span>
                    </span>
                  )}
                </div>
                {model.complianceGate === 'data-sale-optin' && (
                  <span
                    data-compliance-gate="data-sale-optin"
                    title={ui.dataSaleWarning}
                    className="inline-flex w-fit shrink-0 items-center rounded border border-degraded/50 bg-degraded/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide text-degraded sm:self-center sm:text-[9.5px]"
                  >
                    {ui.dataSaleBadge}
                  </span>
                )}
                <span
                  dir="ltr"
                  className="hidden truncate text-xs text-muted-foreground sm:inline"
                >
                  {model.bestFor}
                </span>
                {!entry.liveAvailable && (
                  <span className="w-fit shrink-0 font-mono text-[10px] text-failed">
                    {t.common.offline}
                  </span>
                )}
              </div>
            </div>

            <div
              dir="ltr"
              className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums sm:gap-5 sm:text-xs"
            >
              <span
                dir="auto"
                data-model-quota-state={modelQuota.state}
                className={cn(
                  'hidden items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] font-medium sm:inline-flex',
                  modelQuota.state === 'ready'
                    ? 'border-verified-border/65 bg-verified-bg/40 text-verified'
                    : modelQuota.state === 'low' || modelQuota.state === 'cooldown'
                      ? 'border-degraded/45 bg-degraded/10 text-degraded'
                      : modelQuota.state === 'exhausted'
                        ? 'border-failed/40 bg-failed/10 text-failed'
                        : 'border-border bg-transparent text-muted-foreground',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    modelQuota.state === 'ready'
                      ? 'bg-verified'
                      : modelQuota.state === 'low' || modelQuota.state === 'cooldown'
                        ? 'bg-degraded'
                        : modelQuota.state === 'exhausted'
                          ? 'bg-failed'
                          : 'bg-border-strong',
                  )}
                />
                <span>{modelQuotaLabel}</span>
              </span>
              <span className="hidden w-16 text-right text-muted-foreground lg:inline">
                {uniquePools.length}{' '}
                {uniquePools.length === 1 ? t.home.poolSingular : t.home.poolPlural}
              </span>
              <span className="w-11 text-right text-secondary-foreground sm:w-16">{ctxLabel}</span>
              <span className="w-12 text-right text-muted-foreground sm:w-16">
                {model.typicalTokPerSec} t/s
              </span>
            </div>
          </button>

          {/* Direct Inline Compare Icon + Fixed-width hover-only Get Key + Chevron */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              disabled={pinDisabled}
              aria-pressed={isPinned}
              data-pinned={isPinned ? 'true' : 'false'}
              data-compare-toggle={model.id}
              aria-label={
                isPinned
                  ? `Remove ${model.name} from compare`
                  : pinDisabled
                    ? `Max ${MAX_PINNED} models selected for compare`
                    : `Compare ${model.name}`
              }
              title={
                isPinned
                  ? `${t.home.compare} ✓`
                  : pinDisabled
                    ? `Max ${MAX_PINNED}`
                    : t.home.compare
              }
              onClick={() => togglePin(model.id)}
              className={cn(
                'row-compare-action inline-flex size-6 cursor-pointer items-center justify-center rounded-md border instrument-press disabled:cursor-not-allowed disabled:opacity-25',
                isPinned
                  ? 'border-verified/45 bg-verified/12 text-verified'
                  : 'border-transparent text-muted-foreground hover:border-border hover:bg-surface-hover hover:text-foreground',
              )}
            >
              {isPinned ? (
                <Check className="size-3.5" aria-hidden="true" />
              ) : (
                <Columns2 className="size-3.5" aria-hidden="true" />
              )}
            </button>

            <span className="hidden w-14 justify-end sm:inline-flex">
              {!isOpen && (
                <button
                  type="button"
                  onClick={() => openKeyModal(model.id)}
                  className="row-hover-action cursor-pointer whitespace-nowrap text-xs font-medium text-foreground hover:underline underline-offset-4 instrument-press"
                >
                  {t.common.getKey}
                </button>
              )}
            </span>

            <span
              aria-hidden="true"
              onClick={() => {
                setActiveModelId(model.id);
                setExpandedId((prev) => (prev === model.id ? null : model.id));
                setCodeOpenFor(null);
              }}
              className="inline-flex size-5 cursor-pointer items-center justify-center"
            >
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  'size-3.5 motion-reduce:transition-none',
                  !reduceMotion && 'transition-transform duration-200',
                  isOpen ? 'text-verified' : 'text-muted-foreground',
                )}
                style={{
                  transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                }}
              />
            </span>
          </div>
        </div>

        {/* 3C · Inline Ledger Expansion (ZERO Gray Card Box — Direct on Pure Canvas) */}
        <AnimatePresence initial={false}>
          {isOpen && (
            <motion.div
              key={`${model.id}-ledger`}
              initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
              animate={
                reduceMotion
                  ? { opacity: 1, transition: { duration: 0.01 } }
                  : {
                      height: 'auto',
                      opacity: 1,
                      transition: {
                        duration: 0.22,
                        ease: EASE_DRAWER,
                      },
                    }
              }
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.01 } }
                  : {
                      height: 0,
                      opacity: 0,
                      transition: { duration: 0.16, ease: EASE_OUT },
                    }
              }
              className="overflow-hidden"
            >
              <div className="relative px-2 pb-6 pt-3">
                {isSweeping && (
                  <div
                    aria-hidden="true"
                    className="verify-sweep pointer-events-none absolute inset-y-0 z-20 w-1/2 bg-gradient-to-r from-transparent via-emerald-500/15 to-transparent"
                  />
                )}

                <div className="relative z-10 grid grid-cols-1 gap-5 border-t border-dashed border-border pt-4 text-xs md:grid-cols-12">
                  {/* Col 1: Authenticity (Reading-order micro-wave beat 0) */}
                  <motion.div
                    initial={
                      reduceMotion
                        ? false
                        : { opacity: 0, transform: 'translateY(5px)' }
                    }
                    animate={{
                      opacity: 1,
                      transform: 'translateY(0px)',
                      transition: {
                        duration: reduceMotion ? 0 : 0.2,
                        delay: 0,
                        ease: EASE_OUT,
                      },
                    }}
                    className="space-y-1.5 md:col-span-4"
                  >
                    <div className="text-muted-foreground">{t.home.authenticity}</div>
                    <div className="flex items-center gap-2">
                      {checkState?.status === 'checking' ? (
                        <Loader2 className="size-3.5 shrink-0 animate-spin text-verified" />
                      ) : checkState?.status === 'verified' ? (
                        <svg
                          viewBox="0 0 16 16"
                          className="size-4 shrink-0 text-verified"
                          fill="none"
                          aria-hidden="true"
                        >
                          <circle
                            cx="8"
                            cy="8"
                            r="6.5"
                            stroke="currentColor"
                            strokeWidth="1.25"
                            strokeOpacity="0.35"
                          />
                          <path
                            d="M5 8.2L7.1 10.3L11.2 6"
                            stroke="currentColor"
                            strokeWidth="1.6"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="check-draw"
                          />
                        </svg>
                      ) : (
                        <WiresealLogo size={15} />
                      )}
                      <span
                        className={cn(
                          'font-medium',
                          checkState?.status === 'verified'
                            ? 'text-verified'
                            : checkState?.status === 'error' || !entry.liveAvailable
                              ? 'text-failed'
                              : 'text-foreground',
                        )}
                      >
                        {checkState?.status === 'checking'
                          ? t.home.checkingEd25519
                          : checkState?.status === 'verified'
                            ? `Matched · ${checkState.durationMs} ms`
                            : checkState?.status === 'error'
                              ? checkState.error
                              : !entry.liveAvailable
                                ? t.home.upstreamOffline
                                : entry.verificationState === 'challenge-verified'
                                  ? ui.challengeVerifiedSigned
                                  : entry.verificationState === 'traffic-observed'
                                    ? ui.trafficObservedSigned
                                    : ui.catalogLiveSigned}
                      </span>
                    </div>
                    {model.complianceGate === 'data-sale-optin' && (
                      <p className="flex items-center gap-1.5 text-[11px] text-degraded">
                        <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                        <span>{ui.dataSaleWarning}</span>
                      </p>
                    )}
                    <div className="flex items-center gap-3.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => void handleRunLiveCheck(entry)}
                        className="cursor-pointer text-secondary-foreground underline underline-offset-4 hover:text-foreground instrument-press"
                      >
                        {checkState?.status === 'verified' ? t.home.runAgain : t.home.checkLive}
                      </button>
                      <button
                        type="button"
                        onClick={() => openProofForModel(model.id, checkState?.receipt)}
                        className="cursor-pointer text-muted-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
                      >
                        {t.home.signedReceipt}
                      </button>
                    </div>
                  </motion.div>

                  {/* Col 2: Auto-Failover Pools & Model Slug (Beat 1: 35ms) */}
                  <motion.div
                    initial={
                      reduceMotion
                        ? false
                        : { opacity: 0, transform: 'translateY(5px)' }
                    }
                    animate={{
                      opacity: 1,
                      transform: 'translateY(0px)',
                      transition: {
                        duration: reduceMotion ? 0 : 0.2,
                        delay: reduceMotion ? 0 : 0.035,
                        ease: EASE_OUT,
                      },
                    }}
                    className="space-y-1.5 md:col-span-3 md:border-s md:border-border md:ps-5"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-muted-foreground">{t.home.autoFailoverPools}</span>
                      {(() => {
                        const allZdr =
                          model.routes.length > 0 &&
                          model.routes.every((r) => r.privacyPolicy === 'zdr');
                        const hasZdr = model.routes.some((r) => r.privacyPolicy === 'zdr');
                        const hasLogsNoTrain =
                          !hasZdr &&
                          model.routes.some((r) => r.privacyPolicy === 'upstream-logs-no-train');
                        return (
                          <span
                            dir="ltr"
                            className={cn(
                              'rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-medium',
                              allZdr
                                ? 'border-verified-border bg-verified-bg text-verified'
                                : hasZdr
                                  ? 'border-verified-border/60 bg-verified-bg/40 text-verified'
                                  : hasLogsNoTrain
                                    ? 'border-border bg-surface text-secondary-foreground'
                                    : 'border-degraded/45 bg-degraded/10 text-degraded',
                            )}
                          >
                            {allZdr
                              ? 'ZDR (All Routes)'
                              : hasZdr
                                ? 'ZDR-Capable (:zdr)'
                                : hasLogsNoTrain
                                  ? 'Logs · No Train'
                                  : 'Non-ZDR / Trains'}
                          </span>
                        );
                      })()}
                    </div>
                    {modelQuota.routes.length > 0 ? (
                      <div
                        data-model-route-quotas={model.id}
                        className="space-y-1 pt-0.5"
                      >
                        {modelQuota.routes.map(renderRouteQuotaLine)}
                      </div>
                    ) : (
                      <div className="font-medium text-foreground">
                        {uniquePools.join('  →  ')}
                      </div>
                    )}
                    <button
                      type="button"
                      dir="ltr"
                      onClick={() => copyText(copiedSlug, `slug:${model.id}`)}
                      className={cn(
                        'inline-flex max-w-full cursor-pointer items-center gap-1.5 pt-0.5 font-mono hover:underline underline-offset-4 instrument-press',
                        slugCopied
                          ? 'text-verified'
                          : 'text-secondary-foreground hover:text-foreground',
                      )}
                    >
                      <span className="truncate">
                        {slugCopied ? t.home.copiedModelId : copiedSlug}
                      </span>
                      {slugCopied ? (
                        <Check className="size-3 shrink-0" />
                      ) : (
                        <Copy className="size-3 shrink-0 opacity-70" />
                      )}
                    </button>
                  </motion.div>

                  {/* Col 3: Clean Actions (Beat 2: 65ms — zero duplicate Compare button!) */}
                  <motion.div
                    initial={
                      reduceMotion
                        ? false
                        : { opacity: 0, transform: 'translateY(5px)' }
                    }
                    animate={{
                      opacity: 1,
                      transform: 'translateY(0px)',
                      transition: {
                        duration: reduceMotion ? 0 : 0.2,
                        delay: reduceMotion ? 0 : 0.065,
                        ease: EASE_OUT,
                      },
                    }}
                    className="flex flex-wrap items-center gap-x-3.5 gap-y-2 md:col-span-5 md:flex-nowrap md:justify-end"
                  >
                    <button
                      type="button"
                      data-row-chain={model.id}
                      onClick={() => openChainBuilder([model.id])}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap font-medium text-secondary-foreground hover:text-verified hover:underline underline-offset-4 instrument-press"
                    >
                      <GitBranch className="size-3" aria-hidden="true" />
                      <span>{t.home.autoSwitch}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCodeOpenFor((prev) => (prev === model.id ? null : model.id))
                      }
                      className={cn(
                        'shrink-0 cursor-pointer whitespace-nowrap font-medium hover:underline underline-offset-4 instrument-press',
                        isCodeOpen
                          ? 'text-foreground'
                          : 'text-secondary-foreground hover:text-foreground',
                      )}
                    >
                      {isCodeOpen ? t.home.hideCode : t.home.viewCode}
                    </button>
                    <Link
                      href={getModelPageHref(model.id)}
                      prefetch={false}
                      data-model-specs-link={model.id}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-medium text-muted-foreground transition-colors hover:text-foreground hover:underline underline-offset-4 instrument-press"
                    >
                      <span>Specs</span>
                      <ArrowUpRight className="size-3" aria-hidden="true" />
                    </Link>
                    <button
                      type="button"
                      onClick={() => openKeyModal(model.id)}
                      className="cta-glint inline-flex h-8 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-full bg-primary px-3.5 font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                    >
                      {t.home.getApiKey}
                    </button>
                  </motion.div>
                </div>

                {/* Optional Universal Code Drawer (Any App / Python / JS / cURL) */}
                <AnimatePresence initial={false}>
                  {isCodeOpen && (
                    <motion.div
                      key={`${model.id}-code`}
                      initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                      animate={
                        reduceMotion
                          ? { opacity: 1, transition: { duration: 0.01 } }
                          : {
                              height: 'auto',
                              opacity: 1,
                              transition: {
                                duration: 0.2,
                                ease: EASE_DRAWER,
                              },
                            }
                      }
                      exit={
                        reduceMotion
                          ? { opacity: 0, transition: { duration: 0.01 } }
                          : {
                              height: 0,
                              opacity: 0,
                              transition: {
                                duration: 0.14,
                                ease: EASE_OUT,
                              },
                            }
                      }
                      className="overflow-hidden"
                    >
                      <div className="mt-4 border-t border-border pt-3.5 text-xs">
                        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-3 sm:gap-4">
                            {CODE_LANGS.map((lang) => (
                              <button
                                key={lang.id}
                                type="button"
                                onClick={() => setCodeLang(lang.id)}
                                className={cn(
                                  'cursor-pointer font-medium transition-colors',
                                  codeLang === lang.id
                                    ? 'text-foreground'
                                    : 'text-muted-foreground hover:text-foreground',
                                )}
                              >
                                {lang.label}
                              </button>
                            ))}
                            <span
                              aria-hidden="true"
                              className="hidden h-3 w-px bg-border sm:inline-block"
                            />
                            <button
                              type="button"
                              data-never-stop-toggle={model.id}
                              aria-pressed={neverStopEnabled}
                              title={t.home.neverStopHint}
                              onClick={() =>
                                setNeverStopOverrides((prev) => ({
                                  ...prev,
                                  [model.id]: !neverStopEnabled,
                                }))
                              }
                              className={cn(
                                'inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-full border px-2 font-mono text-[10.5px] font-medium transition-colors instrument-press',
                                neverStopEnabled
                                  ? 'border-verified/55 bg-verified/12 text-verified'
                                  : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                              )}
                            >
                              <span
                                aria-hidden="true"
                                className={cn(
                                  'size-1.5 rounded-full transition-colors',
                                  neverStopEnabled ? 'bg-verified' : 'bg-muted-foreground/50',
                                )}
                              />
                              <span>{t.home.neverStop}</span>
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText(snippet, `code:${model.id}`)}
                            className="inline-flex cursor-pointer items-center gap-1 font-mono text-verified hover:underline underline-offset-4 instrument-press"
                          >
                            {codeCopied ? (
                              <>
                                <Check className="size-3" />
                                <span>{t.common.copied}</span>
                              </>
                            ) : (
                              <>
                                <Copy className="size-3" />
                                <span>{t.common.copy}</span>
                              </>
                            )}
                          </button>
                        </div>

                        <AnimatePresence mode="wait" initial={false}>
                          <motion.pre
                            key={`${codeLang}:${snippetModelId}`}
                            initial={
                              reduceMotion
                                ? { opacity: 0 }
                                : { opacity: 0, transform: 'translateY(3px)' }
                            }
                            animate={{
                              opacity: 1,
                              transform: 'translateY(0px)',
                              transition: {
                                duration: reduceMotion ? 0.01 : 0.14,
                                ease: EASE_OUT,
                              },
                            }}
                            exit={
                              reduceMotion
                                ? { opacity: 0, transition: { duration: 0.01 } }
                                : {
                                    opacity: 0,
                                    transform: 'translateY(2px)',
                                    transition: { duration: 0.08, ease: EASE_OUT },
                                  }
                            }
                            dir="ltr"
                            tabIndex={0}
                            role="region"
                            aria-label={`${model.name} integration code snippet`}
                            data-code-snippet={model.id}
                            className="overflow-x-auto rounded-lg border border-border bg-inset px-4 py-3 font-mono text-xs leading-relaxed text-secondary-foreground"
                          >
                            <HighlightedCode code={snippet} />
                          </motion.pre>
                        </AnimatePresence>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  };

  const totalCatalogCount = allModels.length + liveMediaModels.length;
  const fullCatalogTotalCount = directory.models.length + MEDIA_MODELS.length;
  const heroModelCount = isMyAccessView
    ? filteredUnlockedLlms.length + filteredUnlockedMedia.length
    : activeMediaView
      ? filteredMediaModels.length
      : isDefaultUnfilteredView
        ? totalCatalogCount
        : searchQuery.trim()
          ? filteredModels.length + inlineMediaMatches.length
          : filteredModels.length;

  const renderMediaRow = (
    media: WiresealMediaModel,
    showBrandIcon: boolean,
    showCategoryTag = showBrandIcon,
  ) => {
    const isOpen = expandedId === media.id;
    const mediaQuota =
      mediaQuotaById.get(media.id) ??
      computeMediaModelQuotaStatus(media, quotaSnapshot, {
        zdrOnly,
        nowMs: quotaNowMs,
      });
    const isUnlocked = unlockedModelIdSet.has(media.id) && isQuotaStatusUsable(mediaQuota);
    const showCode = codeOpenFor === media.id;
    const { rest } = splitBrandPrefix(media.name);
    const displayName = showBrandIcon ? media.name : rest;
    const brandKey = getModelBrandKey(media.id);
    const mediaAvailability = evaluateMediaModelAvailability(media, {
      offlineProviders: offlineProviderSet,
    });
    const liveMediaRoutes =
      offlineProviderSet.size > 0
        ? media.routes.filter((r) => !offlineProviderSet.has(r.provider))
        : media.routes;
    const effectiveMediaRoutes = liveMediaRoutes.length > 0 ? liveMediaRoutes : media.routes;
    const uniqueProviders = [
      ...new Set(effectiveMediaRoutes.map((r) => formatProviderShort(r.provider))),
    ];
    const mediaQuotaLabel = formatModelQuotaBadge(mediaQuota, quotaLabels, { compact: true });
    const copiedMediaSlug = applyZdrSlug(media.id, zdrOnly);
    const snippet = showCode ? buildMediaSnippet(media, codeLang, baseUrl, displayKey, zdrOnly) : '';

    return (
      <div
        key={media.id}
        role="listitem"
        data-media-row={media.id}
        data-open={isOpen ? 'true' : 'false'}
        className={cn(
          'precision-row border-b transition-colors duration-150',
          isOpen ? 'border-border-strong' : 'border-border/80',
        )}
      >
        {/* Precision Row Header (Matches LLM Row Pointer Spotlight + Left Emerald Tick) */}
        <div
          onPointerEnter={handleRowPointerEnter}
          onPointerMove={handleRowPointerMove}
          className={cn(
            'precision-row-header group flex items-center justify-between gap-2 px-2 py-3.5 transition-colors duration-150 sm:gap-4 sm:px-2.5',
            isOpen ? 'bg-surface' : 'hover:bg-surface-hover',
          )}
        >
          <button
            type="button"
            aria-expanded={isOpen}
            onClick={() => {
              setExpandedId(isOpen ? null : media.id);
              setCodeOpenFor(null);
            }}
            className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 text-start sm:gap-4"
          >
            <span className="flex min-w-0 items-center gap-2 sm:gap-2.5">
              {showBrandIcon && (
                <BrandIcon
                  brandKey={brandKey}
                  size={13}
                  className="shrink-0 text-muted-foreground"
                />
              )}
              <span className="flex min-w-0 items-baseline gap-2.5">
                <span
                  dir="ltr"
                  className={cn(
                    'truncate text-[13.5px] tracking-[-0.01em] text-foreground sm:text-[14px]',
                    isOpen ? 'font-semibold' : 'font-medium',
                  )}
                >
                  {displayName}
                </span>
                {isUnlocked && (
                  <span
                    data-unlocked-indicator="true"
                    title={ui.unlockedBadge}
                    className="inline-flex shrink-0 self-center items-center gap-1 font-mono text-[10px] font-medium text-verified"
                  >
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-verified" />
                    <span className="hidden sm:inline">{ui.unlockedBadge}</span>
                    <span className="sr-only sm:hidden">{ui.unlockedBadge}</span>
                  </span>
                )}
                {showCategoryTag && (
                  <span className="hidden shrink-0 rounded-full border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">
                    {getCategoryLabel(media.tabGroup)}
                  </span>
                )}
                <span
                  dir="ltr"
                  className="hidden truncate text-xs text-muted-foreground sm:inline"
                >
                  {media.bestFor}
                </span>
                {!mediaAvailability.liveAvailable && (
                  <span className="w-fit shrink-0 font-mono text-[10px] text-failed">
                    {t.common.offline}
                  </span>
                )}
              </span>
            </span>

            <span
              dir="ltr"
              className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-muted-foreground tabular-nums sm:gap-5 sm:text-xs"
            >
              <span
                dir="auto"
                data-model-quota-state={mediaQuota.state}
                className={cn(
                  'hidden items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] font-medium sm:inline-flex',
                  mediaQuota.state === 'ready'
                    ? 'border-verified-border/65 bg-verified-bg/40 text-verified'
                    : mediaQuota.state === 'low' || mediaQuota.state === 'cooldown'
                      ? 'border-degraded/45 bg-degraded/10 text-degraded'
                      : mediaQuota.state === 'exhausted'
                        ? 'border-failed/40 bg-failed/10 text-failed'
                        : 'border-border bg-transparent text-muted-foreground',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    mediaQuota.state === 'ready'
                      ? 'bg-verified'
                      : mediaQuota.state === 'low' || mediaQuota.state === 'cooldown'
                        ? 'bg-degraded'
                        : mediaQuota.state === 'exhausted'
                          ? 'bg-failed'
                          : 'bg-border-strong',
                  )}
                />
                <span>{mediaQuotaLabel}</span>
              </span>
              <span className="hidden w-16 text-right lg:inline">
                {uniqueProviders.length}{' '}
                {uniqueProviders.length === 1 ? t.home.poolSingular : t.home.poolPlural}
              </span>
              <span className="w-24 whitespace-nowrap text-right text-foreground/85 sm:w-32">
                {media.specLabel}
              </span>
              <span className="hidden w-16 whitespace-nowrap text-right min-[420px]:inline">
                {media.speedLabel}
              </span>
            </span>
          </button>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <span className="hidden w-14 justify-end sm:inline-flex">
              {!isOpen && (
                <button
                  type="button"
                  onClick={() => openKeyModal(media.id)}
                  className="row-hover-action cursor-pointer whitespace-nowrap text-xs font-medium text-foreground hover:underline underline-offset-4 instrument-press"
                >
                  {t.common.getKey}
                </button>
              )}
            </span>
            <span
              aria-hidden="true"
              onClick={() => {
                setExpandedId(isOpen ? null : media.id);
                setCodeOpenFor(null);
              }}
              className="inline-flex size-5 cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground"
            >
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  'size-3.5 motion-reduce:transition-none',
                  !reduceMotion && 'transition-transform duration-200',
                  isOpen && 'text-verified',
                )}
                style={{
                  transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                }}
              />
            </span>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {isOpen && (
            <motion.div
              key={`${media.id}-media-ledger`}
              initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
              animate={
                reduceMotion
                  ? { opacity: 1, transition: { duration: 0.01 } }
                  : {
                      height: 'auto',
                      opacity: 1,
                      transition: { duration: 0.22, ease: EASE_DRAWER },
                    }
              }
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.01 } }
                  : { height: 0, opacity: 0, transition: { duration: 0.16, ease: EASE_OUT } }
              }
              className="overflow-hidden"
            >
              <div className="border-t border-dashed border-border/75 px-3 py-5 sm:px-5">
                <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
                  {/* Col 1: Endpoint & Receipt (Micro-wave beat 0) */}
                  <motion.div
                    initial={
                      reduceMotion ? false : { opacity: 0, transform: 'translateY(5px)' }
                    }
                    animate={{
                      opacity: 1,
                      transform: 'translateY(0px)',
                      transition: {
                        duration: reduceMotion ? 0.01 : 0.2,
                        delay: 0,
                        ease: EASE_OUT,
                      },
                    }}
                    className="min-w-0 space-y-1.5"
                  >
                    <div className="text-[11px] font-medium text-muted-foreground">
                      {t.home.endpointAndReceipt}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <WiresealLogo size={14} />
                      <span dir="ltr" className="font-mono font-medium text-foreground">
                        POST {media.endpoint}
                      </span>
                      <span dir="ltr" className="font-mono text-[11px] text-verified">
                        Ed25519 · {media.powerScore}/100
                      </span>
                    </div>
                    <p className="max-w-lg text-[11.5px] text-muted-foreground">
                      {media.description}
                    </p>
                  </motion.div>

                  {/* Col 2: Pools & Model Slug (Micro-wave beat 1: 35ms) */}
                  <motion.div
                    initial={
                      reduceMotion ? false : { opacity: 0, transform: 'translateY(5px)' }
                    }
                    animate={{
                      opacity: 1,
                      transform: 'translateY(0px)',
                      transition: {
                        duration: reduceMotion ? 0.01 : 0.2,
                        delay: reduceMotion ? 0 : 0.035,
                        ease: EASE_OUT,
                      },
                    }}
                    className="min-w-0 space-y-1.5 lg:border-l lg:border-border/70 lg:pl-6"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-muted-foreground">
                      <span>
                        {t.home.zeroCardPools} · {media.releasedAt}
                      </span>
                      {(() => {
                        const hasZdr = media.routes.some(
                          (r) => PROVIDER_METADATA[r.provider]?.privacyPolicy === 'zdr',
                        );
                        const hasLogsNoTrain =
                          !hasZdr &&
                          media.routes.some(
                            (r) =>
                              PROVIDER_METADATA[r.provider]?.privacyPolicy ===
                              'upstream-logs-no-train',
                          );
                        return (
                          <span
                            dir="ltr"
                            className={cn(
                              'rounded-full border px-1.5 py-0.5 font-mono text-[9.5px] font-medium',
                              hasZdr
                                ? 'border-verified-border bg-verified-bg text-verified'
                                : hasLogsNoTrain
                                  ? 'border-border bg-surface text-secondary-foreground'
                                  : 'border-degraded/45 bg-degraded/10 text-degraded',
                            )}
                          >
                            {hasZdr
                              ? 'ZDR'
                              : hasLogsNoTrain
                                ? 'Logs · No Train'
                                : 'Non-ZDR / Trains'}
                          </span>
                        );
                      })()}
                    </div>
                    <div className="text-xs font-medium text-foreground">
                      {uniqueProviders.join(' → ')}
                    </div>
                    {mediaQuota.routes.length > 0 && (
                      <div
                        data-model-route-quotas={media.id}
                        className="space-y-1 border-t border-border/50 pt-1.5"
                      >
                        {mediaQuota.routes.map(renderRouteQuotaLine)}
                      </div>
                    )}
                    <button
                      type="button"
                      dir="ltr"
                      onClick={() => copyText(copiedMediaSlug, `id:${media.id}`)}
                      className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-muted-foreground hover:text-foreground instrument-press"
                    >
                      <span>{copiedKey === `id:${media.id}` ? t.home.copiedModelId : copiedMediaSlug}</span>
                      {copiedKey === `id:${media.id}` ? (
                        <Check className="size-3 text-verified" />
                      ) : (
                        <Copy className="size-3" />
                      )}
                    </button>
                  </motion.div>

                  {/* Col 3: Actions (Micro-wave beat 2: 65ms) */}
                  <motion.div
                    initial={
                      reduceMotion ? false : { opacity: 0, transform: 'translateY(5px)' }
                    }
                    animate={{
                      opacity: 1,
                      transform: 'translateY(0px)',
                      transition: {
                        duration: reduceMotion ? 0.01 : 0.2,
                        delay: reduceMotion ? 0 : 0.065,
                        ease: EASE_OUT,
                      },
                    }}
                    className="flex shrink-0 flex-wrap items-center gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => setCodeOpenFor(showCode ? null : media.id)}
                      className={cn(
                        'cursor-pointer text-xs font-medium transition-colors instrument-press',
                        showCode
                          ? 'text-foreground underline underline-offset-4'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {showCode ? t.home.hideCode : t.home.viewCode}
                    </button>

                    <Link
                      href={getModelPageHref(media.id)}
                      prefetch={false}
                      data-model-specs-link={media.id}
                      className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground hover:underline underline-offset-4 instrument-press"
                    >
                      <span>Specs</span>
                      <ArrowUpRight className="size-3" aria-hidden="true" />
                    </Link>

                    <button
                      type="button"
                      onClick={() => openKeyModal(media.id)}
                      className="cta-glint inline-flex h-8 cursor-pointer items-center rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                    >
                      {t.home.getApiKey}
                    </button>
                  </motion.div>
                </div>

                <AnimatePresence initial={false}>
                  {showCode && (
                    <motion.div
                      key={`${media.id}-media-code`}
                      initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                      animate={
                        reduceMotion
                          ? { opacity: 1, transition: { duration: 0.01 } }
                          : {
                              height: 'auto',
                              opacity: 1,
                              transition: { duration: 0.2, ease: EASE_DRAWER },
                            }
                      }
                      exit={
                        reduceMotion
                          ? { opacity: 0, transition: { duration: 0.01 } }
                          : { height: 0, opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } }
                      }
                      className="overflow-hidden"
                    >
                      <div className="mt-5 border-t border-border/70 pt-4">
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-4">
                            {CODE_LANGS.map((lang) => {
                              const active = codeLang === lang.id;
                              return (
                                <button
                                  key={lang.id}
                                  type="button"
                                  onClick={() => setCodeLang(lang.id)}
                                  className={cn(
                                    'cursor-pointer text-xs font-medium transition-colors',
                                    active
                                      ? 'text-foreground underline decoration-verified decoration-2 underline-offset-4'
                                      : 'text-muted-foreground hover:text-foreground',
                                  )}
                                >
                                  {lang.label}
                                </button>
                              );
                            })}
                          </div>

                          <button
                            type="button"
                            onClick={() => copyText(snippet, `code:${media.id}`)}
                            className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                          >
                            {copiedKey === `code:${media.id}` ? (
                              <>
                                <Check className="size-3.5 text-verified" />
                                <span className="text-verified">{t.common.copied}</span>
                              </>
                            ) : (
                              <>
                                <Copy className="size-3.5" />
                                <span>{t.common.copy}</span>
                              </>
                            )}
                          </button>
                        </div>

                        <AnimatePresence mode="wait" initial={false}>
                          <motion.pre
                            key={`${codeLang}:${copiedMediaSlug}`}
                            initial={
                              reduceMotion
                                ? { opacity: 0 }
                                : { opacity: 0, transform: 'translateY(3px)' }
                            }
                            animate={{
                              opacity: 1,
                              transform: 'translateY(0px)',
                              transition: {
                                duration: reduceMotion ? 0.01 : 0.14,
                                ease: EASE_OUT,
                              },
                            }}
                            exit={
                              reduceMotion
                                ? { opacity: 0, transition: { duration: 0.01 } }
                                : {
                                    opacity: 0,
                                    transform: 'translateY(2px)',
                                    transition: { duration: 0.08, ease: EASE_OUT },
                                  }
                            }
                            dir="ltr"
                            tabIndex={0}
                            role="region"
                            aria-label={`${media.name} integration code snippet`}
                            className="overflow-x-auto border-l-2 border-border-strong pl-4 font-mono text-xs leading-relaxed text-foreground/90"
                          >
                            <HighlightedCode code={snippet} />
                          </motion.pre>
                        </AnimatePresence>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  };

  return (
    <>
      <div className="mx-auto w-full max-w-[1360px] px-4 py-6 pb-16 sm:px-8 lg:px-10">
        {/* A3 Precision Strip Hero — Pure Obsidian/Porcelain GPU WebGL Silk Ribbon */}
        <section
          aria-label="Wireseal catalog overview"
          className="relative mb-5 overflow-hidden rounded-2xl border border-border shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
        >
          <OpticalSilkCanvas seed={heroSeed} className="absolute inset-0 block h-full w-full" />
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4 px-4 py-4 sm:gap-5 sm:px-6 sm:py-5">
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold leading-tight tracking-[-0.025em] text-foreground sm:text-[28px]">
                {t.home.title}
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:gap-x-5">
                <span className="flex items-baseline gap-1.5" data-hero-model-count="true">
                  <AnimatedNumber
                    value={heroModelCount}
                    className="font-mono font-semibold text-foreground tabular-nums"
                  />
                  <span className="text-muted-foreground">
                    {heroModelCount === 1 ? ui.modelSingular : ui.modelPlural}
                  </span>
                </span>
                <span className="flex items-baseline gap-1.5">
                  <span className="font-mono font-semibold text-foreground tabular-nums">
                    {directory.providers.length}
                  </span>
                  <span className="text-muted-foreground">{t.home.freeSources}</span>
                </span>
                <span className="flex items-baseline gap-1.5">
                  <span className="font-mono font-semibold text-verified">{t.home.signedBadge}</span>
                  <span className="text-muted-foreground">{t.home.verifiedReplies}</span>
                </span>
                {liveFetchedAt && (
                  <span
                    dir="ltr"
                    data-catalog-scope-summary="true"
                    title={ui.catalogScopeLabel(
                      fullCatalogTotalCount,
                      directory.models.length,
                      MEDIA_MODELS.length,
                    )}
                    className="hidden font-mono text-[10.5px] text-muted-foreground tabular-nums sm:inline"
                  >
                    {ui.lastCheckedPrefix} {formatCheckedUtcTimestamp(liveFetchedAt)}
                  </span>
                )}
                {liveError && (
                  <button
                    type="button"
                    onClick={retryLiveFeed}
                    disabled={isLiveLoading}
                    className="inline-flex cursor-pointer items-center gap-1 font-medium text-degraded underline underline-offset-4 hover:text-foreground"
                  >
                    <RefreshCw className={cn('size-3', isLiveLoading && 'animate-spin')} />
                    <span>{ui.retryFeedBtn}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
              <button
                type="button"
                data-hero-chain="true"
                onClick={() => openChainBuilder(pinnedIds.length > 0 ? pinnedIds : [])}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-background/45 px-3.5 text-xs font-medium text-foreground backdrop-blur-md transition-colors hover:border-verified/60 hover:text-verified instrument-press"
              >
                <GitBranch className="size-3.5" aria-hidden="true" />
                <span>{t.home.autoSwitchChain}</span>
              </button>
              <button
                type="button"
                onClick={() => openKeyModal()}
                className="cta-glint inline-flex h-9 cursor-pointer items-center rounded-full bg-primary px-5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
              >
                {t.common.getFreeKey}
              </button>
            </div>
          </div>
        </section>

        {/* Borderless Flush Category Baseline + Access-Method & ZDR Filter Bar */}
        <div className="mb-5 space-y-2.5">
          <div className="min-w-0 max-w-full overflow-hidden border-b border-border">
            <LayoutGroup id="catalog-filter-underline">
              <div className="relative min-w-0 max-w-full overflow-hidden">
                <div
                  role="tablist"
                  tabIndex={0}
                  aria-label="Filter models by category"
                  onKeyDown={handleTabListKeyDown}
                  className="no-scrollbar flex max-w-full items-center gap-4 overflow-x-auto overflow-y-hidden pr-8 sm:gap-5 md:pr-0"
                >
                  {LLM_CATEGORIES.map((cat) => {
                    const active = category === cat.id;
                    const isMyAccess = cat.id === 'my-access';
                    const isTrendingTab = cat.id === 'trending';
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        role="tab"
                        tabIndex={active ? 0 : -1}
                        aria-selected={active}
                        data-my-access-tab={isMyAccess ? 'true' : undefined}
                        data-trending-tab={isTrendingTab ? 'true' : undefined}
                        onClick={() => {
                          setCategory(cat.id);
                          setSortKey(null);
                        }}
                        className={cn(
                          'relative shrink-0 cursor-pointer whitespace-nowrap pb-3 text-xs font-medium transition-colors duration-150',
                          active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          {isTrendingTab && (
                            <Flame
                              aria-hidden="true"
                              className={cn(
                                'size-3 shrink-0',
                                active ? 'text-verified' : 'text-muted-foreground',
                              )}
                            />
                          )}
                          {isMyAccess && unlockedTotalCount > 0 && (
                            <span
                              aria-hidden="true"
                              className="size-1.5 rounded-full bg-verified"
                            />
                          )}
                          <span>{getCategoryLabel(cat.id)}</span>
                          {isMyAccess && unlockedTotalCount > 0 && (
                            <span className="font-mono text-[10.5px] font-medium text-verified tabular-nums">
                              · {unlockedTotalCount}
                            </span>
                          )}
                        </span>
                        {active && (
                          <motion.span
                            layoutId="category-underline"
                            aria-hidden="true"
                            transition={reduceMotion ? { duration: 0.01 } : SPRING_CATEGORY}
                            className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-verified shadow-[0_0_10px_rgba(16,185,129,0.55)]"
                          />
                        )}
                      </button>
                    );
                  })}

                  <span
                    aria-hidden="true"
                    className="mb-3 h-3.5 w-px shrink-0 bg-border-strong/80"
                  />

                  {MEDIA_CATEGORIES.map((cat) => {
                    const active = category === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        role="tab"
                        tabIndex={active ? 0 : -1}
                        aria-selected={active}
                        data-media-tab={cat.id}
                        onClick={() => {
                          setCategory(cat.id);
                          setSortKey(null);
                          const firstMedia = groupMediaByBrand(
                            liveMediaModels.filter((m) => m.tabGroup === cat.id),
                          )[0]?.models[0];
                          if (firstMedia) {
                            setExpandedId(firstMedia.id);
                            setCodeOpenFor(null);
                          }
                        }}
                        className={cn(
                          'relative shrink-0 cursor-pointer whitespace-nowrap pb-3 text-xs font-medium transition-colors duration-150',
                          active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {getCategoryLabel(cat.id)}
                        {active && (
                          <motion.span
                            layoutId="category-underline"
                            aria-hidden="true"
                            transition={reduceMotion ? { duration: 0.01 } : SPRING_CATEGORY}
                            className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-verified shadow-[0_0_10px_rgba(16,185,129,0.55)]"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-background via-background/85 to-transparent md:hidden"
                />
              </div>
            </LayoutGroup>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div
              role="group"
              aria-label={ui.filterAccessGroupLabel}
              className="flex flex-wrap items-center gap-1.5"
            >
              {!isMyAccessView && (
                <>
                  <button
                    type="button"
                    data-filter-ready-now="true"
                    aria-pressed={readyNowOnly}
                    onClick={() => setReadyNowOnly((prev) => !prev)}
                    className={cn(
                      'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 font-mono text-[11px] font-medium transition-colors duration-150 instrument-press',
                      readyNowOnly
                        ? 'border-verified/60 bg-verified/12 text-verified'
                        : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        readyNowOnly ? 'bg-verified' : 'bg-verified/70',
                      )}
                    />
                    <span>{t.home.filterReadyNow}</span>
                  </button>

                  <span
                    aria-hidden="true"
                    className="mx-0.5 hidden h-3.5 w-px shrink-0 bg-border sm:inline-block"
                  />
                </>
              )}

              {(
                [
                  {
                    id: 'no-signup' as const,
                    label: ui.filterNoSignup,
                    title: ui.filterNoSignupTitle,
                    Icon: Zap,
                  },
                  {
                    id: 'oauth' as const,
                    label: ui.filterOAuth,
                    title: ui.filterOAuthTitle,
                    Icon: Link2,
                  },
                  {
                    id: 'api-key' as const,
                    label: ui.filterApiKey,
                    title: ui.filterApiKeyTitle,
                    Icon: KeyRound,
                  },
                ] as const
              ).map(({ id, label, title, Icon }) => {
                const active = accessFilter === id;
                return (
                  <button
                    key={id}
                    type="button"
                    data-filter-access={id}
                    aria-pressed={active}
                    title={title}
                    onClick={() => setAccessFilter((prev) => (prev === id ? null : id))}
                    className={cn(
                      'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 font-mono text-[11px] font-medium transition-colors duration-150 instrument-press',
                      active
                        ? 'border-verified/60 bg-verified/12 text-verified'
                        : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                    )}
                  >
                    <Icon className="size-3 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}

              <span
                aria-hidden="true"
                className="mx-0.5 hidden h-3.5 w-px shrink-0 bg-border sm:inline-block"
              />

              <button
                type="button"
                data-filter-zdr="true"
                aria-pressed={zdrOnly}
                title={t.common.zdr}
                onClick={() => setZdrOnly((prev) => !prev)}
                className={cn(
                  'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 font-mono text-[11px] font-medium transition-colors duration-150 instrument-press',
                  zdrOnly
                    ? 'border-verified/60 bg-verified/12 text-verified'
                    : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                )}
              >
                <ShieldCheck className="size-3 shrink-0" aria-hidden="true" />
                <span>ZDR</span>
              </button>
            </div>

            <div className="flex min-w-0 items-center gap-2 border-b border-border/70 pb-1 transition-colors focus-within:border-border-strong sm:w-64 sm:shrink-0">
              <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label={formatMessage(t.home.searchPlaceholder, {
                  count: totalCatalogCount,
                })}
                placeholder={formatMessage(t.home.searchPlaceholder, {
                  count: totalCatalogCount,
                })}
                className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="cursor-pointer text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              ) : (
                <span aria-hidden="true" className="font-mono text-xs text-muted-foreground/65">
                  /
                </span>
              )}
            </div>
          </div>

          {hiddenOfflineSearchCount > 0 && (
            <div
              data-hidden-offline-banner="true"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-degraded-border bg-degraded-bg/40 px-3.5 py-2 text-xs text-secondary-foreground"
            >
              <span className="flex items-center gap-2">
                <AlertTriangle className="size-3.5 shrink-0 text-degraded" aria-hidden="true" />
                <span>{ui.hiddenOfflineSearchBanner(hiddenOfflineSearchCount)}</span>
              </span>
              <button
                type="button"
                data-show-offline-btn="true"
                onClick={() => setShowOffline(true)}
                className="cursor-pointer font-medium text-foreground underline underline-offset-4 hover:text-verified"
              >
                {ui.showOfflineModelsBtn}
              </button>
            </div>
          )}

          {showOffline && !isMyAccessView && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3.5 py-2 text-xs text-muted-foreground">
              <span>{ui.showingOfflineNotice}</span>
              <button
                type="button"
                data-hide-offline-btn="true"
                onClick={() => setShowOffline(false)}
                className="cursor-pointer font-medium text-foreground underline underline-offset-4 hover:text-verified"
              >
                {ui.hideOfflineModelsBtn}
              </button>
            </div>
          )}
        </div>

        {/* Main Catalog View Swap (My Access vs Media tabs vs LLM tabs) */}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={category}
            initial={
              reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(5px)' }
            }
            animate={{
              opacity: 1,
              transform: 'translateY(0px)',
              transition: { duration: reduceMotion ? 0.01 : 0.16, ease: EASE_OUT },
            }}
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.01 } }
                : {
                    opacity: 0,
                    transform: 'translateY(4px)',
                    transition: { duration: 0.1, ease: EASE_OUT },
                  }
            }
          >
        {isMyAccessView ? (
          (!quotaHydrated && quotaLoading) || (unlockedTotalCount === 0 && quotaLoading) ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin text-verified" aria-hidden="true" />
              <span>{t.common.loading}</span>
            </div>
          ) : unlockedTotalCount === 0 ? (
            <div
              data-my-access-empty="true"
              className="mx-auto max-w-xl border-y border-border/80 py-14 text-center"
            >
              <div className="mx-auto mb-4 inline-flex size-9 items-center justify-center rounded-full border border-border bg-surface text-muted-foreground">
                <KeyRound className="size-4" aria-hidden="true" />
              </div>
              <h2 className="text-sm font-semibold tracking-[-0.01em] text-foreground">
                {ui.myAccessEmptyTitle}
              </h2>
              <p className="mx-auto mt-2 max-w-lg text-xs leading-relaxed text-muted-foreground">
                {ui.myAccessEmptyBeforeKey}
                <code
                  dir="ltr"
                  className="rounded border border-border bg-surface px-1 py-0.5 font-mono text-[11px] text-foreground"
                >
                  wsl_live_
                </code>
                {ui.myAccessEmptyAfterKey}
              </p>
              <div className="mt-5">
                <Link
                  href="/keys"
                  data-connect-free-sources="true"
                  className="cta-glint inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                >
                  <span>{ui.connectFreeSources}</span>
                  <span aria-hidden="true">→</span>
                </Link>
              </div>
            </div>
          ) : (
            <div>
              {/* Slim Unlocked Access Summary Strip */}
              <div
                data-my-access-strip="true"
                className="mb-7 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2 text-secondary-foreground">
                  <span
                    aria-hidden="true"
                    className="size-1.5 shrink-0 rounded-full bg-verified"
                  />
                  <span>
                    {ui.stripBeforeKey}
                    <code
                      dir="ltr"
                      className="font-mono font-medium text-foreground"
                    >
                      wsl_live_
                    </code>
                    {ui.stripBetweenKeyAndCount}
                    <span className="font-mono font-semibold text-verified tabular-nums">
                      {unlockedTotalCount}
                    </span>
                    {ui.stripOf}
                    <span className="font-mono font-semibold text-foreground tabular-nums">
                      {totalCatalogCount}
                    </span>
                    {ui.stripAcross}
                    <span className="font-mono font-semibold text-foreground tabular-nums">
                      {connectedSourceCount}
                    </span>
                    {connectedSourceCount === 1
                      ? ui.stripSourceSingular
                      : ui.stripSourcePlural}
                  </span>
                </div>
                <Link
                  href="/keys"
                  data-unlock-more-sources="true"
                  className="inline-flex shrink-0 items-center gap-1 font-medium text-verified hover:underline underline-offset-4 instrument-press"
                >
                  <span>{ui.unlockMoreSources}</span>
                  <span aria-hidden="true">→</span>
                </Link>
              </div>

              {filteredUnlockedLlms.length === 0 && filteredUnlockedMedia.length === 0 ? (
                isNoSignupZdrZeroMatch ? (
                  <div
                    data-no-signup-zdr-empty="true"
                    className="mx-auto max-w-xl rounded-2xl border border-border bg-surface px-5 py-10 text-center text-xs"
                  >
                    <ShieldCheck className="mx-auto mb-3 size-5 text-verified" aria-hidden="true" />
                    <h2 className="text-sm font-semibold text-foreground">
                      {ui.noSignupZdrEmptyTitle}
                    </h2>
                    <p className="mt-2 leading-relaxed text-muted-foreground">
                      {ui.noSignupZdrEmptyBody}
                    </p>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        data-relax-no-signup="true"
                        onClick={() => setAccessFilter(null)}
                        className="cursor-pointer rounded-full bg-primary px-4 py-1.5 font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                      >
                        {ui.relaxNoSignupBtn}
                      </button>
                      <button
                        type="button"
                        data-turn-off-zdr="true"
                        onClick={() => setZdrOnly(false)}
                        className="cursor-pointer rounded-full border border-border-strong px-4 py-1.5 font-medium text-foreground hover:bg-surface-hover instrument-press"
                      >
                        {ui.turnOffZdrBtn}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="py-16 text-center text-xs text-muted-foreground">
                    <p>{t.home.noModels}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setReadyNowOnly(false);
                        setZdrOnly(false);
                        setAccessFilter(null);
                        setSearchQuery('');
                      }}
                      className="mt-3 cursor-pointer font-medium text-foreground underline underline-offset-4"
                    >
                      {t.home.resetFilters}
                    </button>
                  </div>
                )
              ) : (
                <div className="space-y-10">
                  {myAccessLlmGroups.length > 0 && (
                    <div className="space-y-9">
                      {myAccessMediaGroups.length > 0 && (
                        <div className="flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                          <span>{ui.sectionLlms}</span>
                          <span className="tabular-nums">· {filteredUnlockedLlms.length}</span>
                        </div>
                      )}
                      {myAccessLlmGroups.map((group, groupIdx) => {
                        const collapsed = Boolean(collapsedBrands[group.brandKey]);
                        const waveDelay = getWaveDelay(groupIdx, reduceMotion);
                        return (
                          <motion.section
                            key={group.brandKey}
                            aria-label={group.meta.name}
                            initial={
                              reduceMotion
                                ? false
                                : { opacity: 0, transform: 'translateY(4px)' }
                            }
                            animate={{
                              opacity: 1,
                              transform: 'translateY(0px)',
                              transition: {
                                duration: reduceMotion ? 0.01 : 0.2,
                                delay: waveDelay,
                                ease: EASE_OUT,
                              },
                            }}
                          >
                            <button
                              type="button"
                              aria-expanded={!collapsed}
                              onClick={() => toggleBrand(group.brandKey)}
                              className="flex w-full cursor-pointer items-center justify-between border-b border-border pb-2.5 text-start"
                            >
                              <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
                                <BrandIcon
                                  brandKey={group.brandKey}
                                  size={14}
                                  className="text-foreground"
                                />
                                <span>{group.meta.name}</span>
                                <span className="font-mono font-normal text-muted-foreground tabular-nums">
                                  {group.models.length}
                                </span>
                              </span>
                              <ChevronDown
                                aria-hidden="true"
                                className={cn(
                                  'size-3.5 text-muted-foreground motion-reduce:transition-none',
                                  !reduceMotion && 'transition-transform duration-200',
                                )}
                                style={{
                                  transform: collapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
                                }}
                              />
                            </button>

                            <AnimatePresence initial={false}>
                              {!collapsed && (
                                <motion.div
                                  key={`${group.brandKey}-my-access-llm-rows`}
                                  initial={
                                    reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                                  }
                                  animate={
                                    reduceMotion
                                      ? { opacity: 1, transition: { duration: 0.01 } }
                                      : {
                                          height: 'auto',
                                          opacity: 1,
                                          transition: { duration: 0.22, ease: EASE_DRAWER },
                                        }
                                  }
                                  exit={
                                    reduceMotion
                                      ? { opacity: 0, transition: { duration: 0.01 } }
                                      : {
                                          height: 0,
                                          opacity: 0,
                                          transition: { duration: 0.16, ease: EASE_OUT },
                                        }
                                  }
                                  className="overflow-hidden"
                                >
                                  <div role="list">
                                    {group.models.map((entry) => renderModelRow(entry, false))}
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </motion.section>
                        );
                      })}
                    </div>
                  )}

                  {myAccessMediaGroups.length > 0 && (
                    <div className="space-y-9">
                      {myAccessLlmGroups.length > 0 && (
                        <div className="flex items-center gap-2 border-t border-dashed border-border pt-6 font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                          <span>{ui.sectionMedia}</span>
                          <span className="tabular-nums">· {filteredUnlockedMedia.length}</span>
                        </div>
                      )}
                      {myAccessMediaGroups.map((group, groupIdx) => {
                        const sectionKey = `my-access-media:${group.brandKey}`;
                        const collapsed = Boolean(collapsedBrands[sectionKey]);
                        const waveDelay = getWaveDelay(groupIdx, reduceMotion);
                        return (
                          <motion.section
                            key={sectionKey}
                            aria-label={`${group.meta.name} (${ui.sectionMedia})`}
                            initial={
                              reduceMotion
                                ? false
                                : { opacity: 0, transform: 'translateY(4px)' }
                            }
                            animate={{
                              opacity: 1,
                              transform: 'translateY(0px)',
                              transition: {
                                duration: reduceMotion ? 0.01 : 0.2,
                                delay: waveDelay,
                                ease: EASE_OUT,
                              },
                            }}
                          >
                            <button
                              type="button"
                              aria-expanded={!collapsed}
                              onClick={() => toggleBrand(sectionKey)}
                              className="flex w-full cursor-pointer items-center justify-between border-b border-border pb-2.5 text-start"
                            >
                              <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
                                <BrandIcon
                                  brandKey={group.brandKey}
                                  size={14}
                                  className="text-foreground"
                                />
                                <span>{group.meta.name}</span>
                                <span className="font-mono font-normal text-muted-foreground tabular-nums">
                                  {group.models.length}
                                </span>
                              </span>
                              <ChevronDown
                                aria-hidden="true"
                                className={cn(
                                  'size-3.5 text-muted-foreground motion-reduce:transition-none',
                                  !reduceMotion && 'transition-transform duration-200',
                                )}
                                style={{
                                  transform: collapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
                                }}
                              />
                            </button>

                            <AnimatePresence initial={false}>
                              {!collapsed && (
                                <motion.div
                                  key={`${sectionKey}-rows`}
                                  initial={
                                    reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                                  }
                                  animate={
                                    reduceMotion
                                      ? { opacity: 1, transition: { duration: 0.01 } }
                                      : {
                                          height: 'auto',
                                          opacity: 1,
                                          transition: { duration: 0.22, ease: EASE_DRAWER },
                                        }
                                  }
                                  exit={
                                    reduceMotion
                                      ? { opacity: 0, transition: { duration: 0.01 } }
                                      : {
                                          height: 0,
                                          opacity: 0,
                                          transition: { duration: 0.16, ease: EASE_OUT },
                                        }
                                  }
                                  className="overflow-hidden"
                                >
                                  <div role="list">
                                    {group.models.map((media) =>
                                      renderMediaRow(media, false, true),
                                    )}
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </motion.section>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        ) : activeMediaView ? (
          filteredMediaModels.length === 0 ? (
            isNoSignupZdrZeroMatch ? (
              <div
                data-no-signup-zdr-empty="true"
                className="mx-auto max-w-xl rounded-2xl border border-border bg-surface px-5 py-10 text-center text-xs"
              >
                <ShieldCheck className="mx-auto mb-3 size-5 text-verified" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-foreground">
                  {ui.noSignupZdrEmptyTitle}
                </h2>
                <p className="mt-2 leading-relaxed text-muted-foreground">
                  {ui.noSignupZdrEmptyBody}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    data-relax-no-signup="true"
                    onClick={() => setAccessFilter(null)}
                    className="cursor-pointer rounded-full bg-primary px-4 py-1.5 font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                  >
                    {ui.relaxNoSignupBtn}
                  </button>
                  <button
                    type="button"
                    data-turn-off-zdr="true"
                    onClick={() => setZdrOnly(false)}
                    className="cursor-pointer rounded-full border border-border-strong px-4 py-1.5 font-medium text-foreground hover:bg-surface-hover instrument-press"
                  >
                    {ui.turnOffZdrBtn}
                  </button>
                </div>
              </div>
            ) : (
              <div className="py-16 text-center text-xs text-muted-foreground">
                <p>{t.home.noModels}</p>
                <button
                  type="button"
                  onClick={() => {
                    setCategory('all');
                    setReadyNowOnly(false);
                    setZdrOnly(false);
                    setAccessFilter(null);
                    setSearchQuery('');
                    setShowOffline(false);
                  }}
                  className="mt-3 cursor-pointer font-medium text-foreground underline underline-offset-4"
                >
                  {t.home.resetFilters}
                </button>
              </div>
            )
          ) : (
            <div className="space-y-9">
              {mediaBrandGroups.map((group, groupIdx) => {
                const collapsed = Boolean(collapsedBrands[group.brandKey]);
                const waveDelay = getWaveDelay(groupIdx, reduceMotion);
                const primaryMedia = group.models.filter((m) => !SECONDARY_MEDIA_MODEL_IDS.has(m.id));
                const secondaryMedia = group.models.filter((m) => SECONDARY_MEDIA_MODEL_IDS.has(m.id));
                const canTuckMedia =
                  isDefaultUnfilteredMedia &&
                  primaryMedia.length >= 1 &&
                  secondaryMedia.length >= 1;
                const mediaMoreKey = `media:${category}:${group.brandKey}`;
                const isMediaMoreExpanded = Boolean(expandedBrandMore[mediaMoreKey]);
                const baseMediaModels = canTuckMedia ? primaryMedia : group.models;
                return (
                  <motion.section
                    key={group.brandKey}
                    aria-label={group.meta.name}
                    initial={
                      reduceMotion ? false : { opacity: 0, transform: 'translateY(4px)' }
                    }
                    animate={{
                      opacity: 1,
                      transform: 'translateY(0px)',
                      transition: {
                        duration: reduceMotion ? 0.01 : 0.2,
                        delay: waveDelay,
                        ease: EASE_OUT,
                      },
                    }}
                  >
                    <button
                      type="button"
                      aria-expanded={!collapsed}
                      onClick={() => toggleBrand(group.brandKey)}
                      className="flex w-full cursor-pointer items-center justify-between border-b border-border pb-2.5 text-start"
                    >
                      <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
                        <BrandIcon brandKey={group.brandKey} size={14} className="text-foreground" />
                        <span>{group.meta.name}</span>
                        <span className="font-mono font-normal text-muted-foreground tabular-nums">
                          {group.models.length}
                        </span>
                      </span>
                      <ChevronDown
                        aria-hidden="true"
                        className={cn(
                          'size-3.5 text-muted-foreground motion-reduce:transition-none',
                          !reduceMotion && 'transition-transform duration-200',
                        )}
                        style={{
                          transform: collapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
                        }}
                      />
                    </button>

                    <AnimatePresence initial={false}>
                      {!collapsed && (
                        <motion.div
                          key={`${group.brandKey}-media-rows`}
                          initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                          animate={
                            reduceMotion
                              ? { opacity: 1, transition: { duration: 0.01 } }
                              : {
                                  height: 'auto',
                                  opacity: 1,
                                  transition: { duration: 0.22, ease: EASE_DRAWER },
                                }
                          }
                          exit={
                            reduceMotion
                              ? { opacity: 0, transition: { duration: 0.01 } }
                              : { height: 0, opacity: 0, transition: { duration: 0.16, ease: EASE_OUT } }
                          }
                          className="overflow-hidden"
                        >
                          <div role="list">
                            {baseMediaModels.map((media) => renderMediaRow(media, false))}
                            {canTuckMedia && isMediaMoreExpanded && (
                              <div>
                                {secondaryMedia.map((media) => renderMediaRow(media, false))}
                              </div>
                            )}
                          </div>
                          {canTuckMedia && (
                            <div className="pt-2">
                              <button
                                type="button"
                                data-media-brand-more={group.brandKey}
                                aria-expanded={isMediaMoreExpanded}
                                onClick={() => toggleBrandMore(mediaMoreKey)}
                                className="inline-flex cursor-pointer items-center gap-1.5 px-2.5 py-1 text-[11.5px] font-medium text-muted-foreground transition-colors hover:text-foreground instrument-press"
                              >
                                <span>
                                  {isMediaMoreExpanded
                                    ? t.home.showLessBrand
                                    : formatMessage(t.home.showMoreBrand, {
                                        count: secondaryMedia.length,
                                      })}
                                </span>
                                <ChevronDown
                                  aria-hidden="true"
                                  className={cn(
                                    'size-3 motion-reduce:transition-none',
                                    !reduceMotion && 'transition-transform duration-200',
                                  )}
                                  style={{
                                    transform: isMediaMoreExpanded ? 'rotate(180deg)' : 'rotate(0deg)',
                                  }}
                                />
                              </button>
                            </div>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.section>
                );
              })}
            </div>
          )
        ) : (
          <>
        {/* Ultra-slim Trending Now quick-jump strip on default All view (zero duplicate table rows) */}
        {isDefaultUnfilteredView && !isSortedFlatView && trendingQuickPicks.length > 0 && (
          <div
            data-trending-strip="true"
            tabIndex={0}
            aria-label={t.home.trendingNow}
            className="no-scrollbar mb-5 flex items-center gap-2 overflow-x-auto pb-1"
          >
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-secondary-foreground">
              <Flame aria-hidden="true" className="size-3 text-verified" />
              <span>{t.home.trendingNow}</span>
            </span>
            {trendingQuickPicks.map((entry) => {
              const bk = getModelBrandKey(entry.model);
              const shortName = splitBrandPrefix(entry.model.name).rest;
              const isSelected = expandedId === entry.model.id;
              return (
                <button
                  key={entry.model.id}
                  type="button"
                  onClick={() => {
                    if (isNicheLlmEntry(entry)) {
                      setShowAllModels(true);
                    }
                    if (SECONDARY_MODEL_IDS.has(entry.model.id)) {
                      setExpandedBrandMore((prev) => ({ ...prev, [bk]: true }));
                    }
                    setCollapsedBrands((prev) => ({ ...prev, [bk]: false }));
                    setActiveModelId(entry.model.id);
                    setExpandedId(entry.model.id);
                    setCodeOpenFor(null);
                    window.requestAnimationFrame(() => {
                      document
                        .querySelector<HTMLElement>(`[data-model-row="${CSS.escape(entry.model.id)}"]`)
                        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    });
                  }}
                  className={cn(
                    'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-[11.5px] font-medium transition-colors duration-150 instrument-press',
                    isSelected
                      ? 'border-verified/60 bg-verified/10 text-foreground'
                      : 'border-border bg-surface text-secondary-foreground hover:border-border-strong hover:text-foreground',
                  )}
                >
                  <BrandIcon brandKey={bk} size={12} className="shrink-0 text-foreground" />
                  <span dir="ltr">{shortName}</span>
                </button>
              );
            })}
            <button
              type="button"
              data-trending-view-all="true"
              onClick={() => {
                setCategory('trending');
                setSortKey(null);
              }}
              className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full px-2 text-[11.5px] font-medium text-verified hover:underline underline-offset-4"
            >
              <span>{t.home.categoryTrending}</span>
              <ArrowUpRight aria-hidden="true" className="size-3 rtl:-scale-x-100" />
            </button>
          </div>
        )}

        {/* Clickable Sortable Column Header Bar (pixel-aligned with precision rows) */}
        {visibleModels.length > 0 && (
          <div
            role="group"
            aria-label="Sort models"
            className="mb-4 flex items-center justify-between gap-2 border-b border-border/60 px-2 pb-2.5 text-[11px] font-medium text-muted-foreground sm:gap-4 sm:px-2.5"
          >
            <div className="flex min-w-0 flex-1 items-center justify-between gap-2 sm:gap-4">
              <button
                type="button"
                data-sort-col="name"
                aria-pressed={sortKey === 'name'}
                onClick={() => handleSortClick('name')}
                className={cn(
                  'group inline-flex cursor-pointer items-center gap-1 transition-colors',
                  sortKey === 'name' ? 'text-foreground' : 'hover:text-foreground',
                )}
              >
                <span>{t.home.colModel}</span>
                {renderSortIcon('name')}
              </button>

              <div dir="ltr" className="flex shrink-0 items-center gap-2 sm:gap-5">
                <button
                  type="button"
                  data-sort-col="pools"
                  aria-pressed={sortKey === 'pools'}
                  onClick={() => handleSortClick('pools')}
                  className={cn(
                    'group hidden w-16 cursor-pointer items-center justify-end gap-1 transition-colors md:inline-flex',
                    sortKey === 'pools' ? 'text-foreground' : 'hover:text-foreground',
                  )}
                >
                  <span>{t.home.colPools}</span>
                  {renderSortIcon('pools')}
                </button>

                <button
                  type="button"
                  data-sort-col="context"
                  aria-pressed={sortKey === 'context'}
                  onClick={() => handleSortClick('context')}
                  className={cn(
                    'group inline-flex min-w-11 cursor-pointer items-center justify-end gap-0.5 transition-colors sm:w-16 sm:gap-1',
                    sortKey === 'context' ? 'text-foreground' : 'hover:text-foreground',
                  )}
                >
                  <span className="sm:hidden" aria-hidden="true">
                    {locale === 'en' ? 'Ctx' : t.home.sortContext}
                  </span>
                  <span className="sr-only sm:not-sr-only">{t.home.sortContext}</span>
                  {renderSortIcon('context')}
                </button>

                <button
                  type="button"
                  data-sort-col="speed"
                  aria-pressed={sortKey === 'speed'}
                  onClick={() => handleSortClick('speed')}
                  className={cn(
                    'group inline-flex w-12 cursor-pointer items-center justify-end gap-0.5 transition-colors sm:w-16 sm:gap-1',
                    sortKey === 'speed' ? 'text-foreground' : 'hover:text-foreground',
                  )}
                >
                  <span>{t.home.sortSpeed}</span>
                  {renderSortIcon('speed')}
                </button>
              </div>
            </div>

            {/* Mirrors right row action slot width (size-6 + gap-1.5/2.5 + w-14 + size-5) */}
            <div className="flex shrink-0 items-center justify-end gap-1.5 sm:gap-2.5">
              {sortKey !== null ? (
                <button
                  type="button"
                  data-sort-reset="true"
                  onClick={() => {
                    setSortKey(null);
                    setSortDir('desc');
                  }}
                  className="inline-flex h-5 w-[50px] cursor-pointer items-center justify-end text-[11px] font-medium text-verified hover:underline underline-offset-4 sm:w-[120px]"
                >
                  {t.common.reset}
                </button>
              ) : (
                <>
                  <span aria-hidden="true" className="inline-block size-6" />
                  <span aria-hidden="true" className="hidden w-14 sm:inline-block" />
                  <span aria-hidden="true" className="inline-block size-5" />
                </>
              )}
            </div>
          </div>
        )}

        {/* Sorted Flat Leaderboard OR Brand-Grouped Precision Rows + 3C Inline Ledger */}
        {visibleModels.length === 0 && inlineMediaMatches.length === 0 ? (
          isNoSignupZdrZeroMatch ? (
            <div
              data-no-signup-zdr-empty="true"
              className="mx-auto max-w-xl rounded-2xl border border-border bg-surface px-5 py-10 text-center text-xs"
            >
              <ShieldCheck className="mx-auto mb-3 size-5 text-verified" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-foreground">
                {ui.noSignupZdrEmptyTitle}
              </h2>
              <p className="mt-2 leading-relaxed text-muted-foreground">
                {ui.noSignupZdrEmptyBody}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  data-relax-no-signup="true"
                  onClick={() => setAccessFilter(null)}
                  className="cursor-pointer rounded-full bg-primary px-4 py-1.5 font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                >
                  {ui.relaxNoSignupBtn}
                </button>
                <button
                  type="button"
                  data-turn-off-zdr="true"
                  onClick={() => setZdrOnly(false)}
                  className="cursor-pointer rounded-full border border-border-strong px-4 py-1.5 font-medium text-foreground hover:bg-surface-hover instrument-press"
                >
                  {ui.turnOffZdrBtn}
                </button>
              </div>
            </div>
          ) : (
            <div className="py-16 text-center text-xs text-muted-foreground">
              <p>{t.home.noModels}</p>
              <button
                type="button"
                onClick={() => {
                  setCategory('all');
                  setReadyNowOnly(false);
                  setZdrOnly(false);
                  setAccessFilter(null);
                  setSearchQuery('');
                  setSortKey(null);
                  setShowOffline(false);
                }}
                className="mt-3 cursor-pointer font-medium text-foreground underline underline-offset-4"
              >
                {t.home.resetFilters}
              </button>
            </div>
          )
        ) : isSortedFlatView ? (
          <div key={`sorted-${sortKey}-${sortDir}`} role="list" className="border-t border-border/60">
            {sortedFlatModels.map((entry) => renderModelRow(entry, true))}
          </div>
        ) : isTrendingView ? (
          <div
            key="trending-leaderboard"
            data-trending-leaderboard="true"
            role="list"
            className="border-t border-border/60"
          >
            {visibleModels.map((entry) => renderModelRow(entry, true))}
          </div>
        ) : (
          <div className="space-y-9">
            {brandGroups.map((group, groupIdx) => {
              const collapsed = Boolean(collapsedBrands[group.brandKey]);
              const waveDelay = getWaveDelay(groupIdx, reduceMotion);
              const primaryModels = group.models.filter((e) => !SECONDARY_MODEL_IDS.has(e.model.id));
              const secondaryModels = group.models.filter((e) => SECONDARY_MODEL_IDS.has(e.model.id));
              const canTuckSecondary =
                isDefaultUnfilteredView && primaryModels.length >= 2 && secondaryModels.length >= 1;
              const isMoreExpanded = Boolean(expandedBrandMore[group.brandKey]);
              const baseModels = canTuckSecondary ? primaryModels : group.models;

              return (
                <motion.section
                  key={group.brandKey}
                  aria-label={group.meta.name}
                  initial={
                    reduceMotion
                      ? false
                      : { opacity: 0, transform: 'translateY(4px)' }
                  }
                  animate={{
                    opacity: 1,
                    transform: 'translateY(0px)',
                    transition: {
                      duration: reduceMotion ? 0.01 : 0.2,
                      delay: waveDelay,
                      ease: EASE_OUT,
                    },
                  }}
                >
                  <button
                    type="button"
                    aria-expanded={!collapsed}
                    onClick={() => toggleBrand(group.brandKey)}
                    className="flex w-full cursor-pointer items-center justify-between border-b border-border pb-2.5 text-start"
                  >
                    <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
                      <BrandIcon brandKey={group.brandKey} size={14} className="text-foreground" />
                      <span>{group.meta.name}</span>
                      <span className="font-mono font-normal text-muted-foreground tabular-nums">
                        {group.models.length}
                      </span>
                    </span>
                    <ChevronDown
                      aria-hidden="true"
                      className={cn(
                        'size-3.5 text-muted-foreground',
                        !reduceMotion && 'transition-transform duration-200',
                      )}
                      style={{
                        transform: collapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
                      }}
                    />
                  </button>

                  <AnimatePresence initial={false}>
                    {!collapsed && (
                      <motion.div
                        key={`${group.brandKey}-rows`}
                        initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        animate={
                          reduceMotion
                            ? { opacity: 1, transition: { duration: 0.01 } }
                            : {
                                height: 'auto',
                                opacity: 1,
                                transition: { duration: 0.22, ease: EASE_DRAWER },
                              }
                        }
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.01 } }
                            : {
                                height: 0,
                                opacity: 0,
                                transition: { duration: 0.16, ease: EASE_OUT },
                              }
                        }
                        className="overflow-hidden"
                      >
                        <div role="list">
                          {baseModels.map((entry) => renderModelRow(entry, false))}
                          {canTuckSecondary && (
                            <AnimatePresence initial={false}>
                              {isMoreExpanded && (
                                <motion.div
                                  key={`${group.brandKey}-secondary`}
                                  initial={
                                    reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                                  }
                                  animate={
                                    reduceMotion
                                      ? { opacity: 1, transition: { duration: 0.01 } }
                                      : {
                                          height: 'auto',
                                          opacity: 1,
                                          transition: { duration: 0.2, ease: EASE_DRAWER },
                                        }
                                  }
                                  exit={
                                    reduceMotion
                                      ? { opacity: 0, transition: { duration: 0.01 } }
                                      : {
                                          height: 0,
                                          opacity: 0,
                                          transition: { duration: 0.14, ease: EASE_OUT },
                                        }
                                  }
                                  className="overflow-hidden"
                                >
                                  {secondaryModels.map((entry) => renderModelRow(entry, false))}
                                </motion.div>
                              )}
                            </AnimatePresence>
                          )}
                        </div>

                        {canTuckSecondary && (
                          <div className="pt-2">
                            <button
                              type="button"
                              data-brand-more={group.brandKey}
                              aria-expanded={isMoreExpanded}
                              onClick={() => toggleBrandMore(group.brandKey)}
                              className="inline-flex cursor-pointer items-center gap-1.5 px-2.5 py-1 text-[11.5px] font-medium text-muted-foreground transition-colors hover:text-foreground instrument-press"
                            >
                              <span>
                                {isMoreExpanded
                                  ? t.home.showLessBrand
                                  : formatMessage(t.home.showMoreBrand, {
                                      count: secondaryModels.length,
                                    })}
                              </span>
                              <ChevronDown
                                aria-hidden="true"
                                className={cn(
                                  'size-3 motion-reduce:transition-none',
                                  !reduceMotion && 'transition-transform duration-200',
                                )}
                                style={{
                                  transform: isMoreExpanded ? 'rotate(180deg)' : 'rotate(0deg)',
                                }}
                              />
                            </button>
                          </div>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.section>
              );
            })}

            {/* Clean Specialist Models Hairline Toggle (keeps initial list focused while exposing all 46 LLM models) */}
            {isDefaultUnfilteredView && extraModels.length > 0 && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  data-show-more-brands="true"
                  onClick={() => setShowAllModels((prev) => !prev)}
                  className="inline-flex cursor-pointer items-center gap-2 border-b border-transparent pb-1 text-xs font-medium text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
                >
                  <span>
                    {showAllModels
                      ? formatMessage(t.home.hideSpecialist, { count: extraModels.length })
                      : formatMessage(t.home.showSpecialist, { count: extraModels.length })}
                  </span>
                  <ChevronDown
                    aria-hidden="true"
                    className={cn(
                      'size-3.5 motion-reduce:transition-none',
                      !reduceMotion && 'transition-transform duration-200',
                    )}
                    style={{ transform: showAllModels ? 'rotate(180deg)' : 'rotate(0deg)' }}
                  />
                </button>
              </div>
            )}
          </div>
        )}
            {inlineMediaMatches.length > 0 && (
              <section
                aria-label="Decision and multimodal search matches"
                data-inline-media-matches="true"
                className={visibleModels.length > 0 ? 'mt-9' : ''}
              >
                <div className="flex items-center justify-between border-b border-border pb-2.5 text-xs font-semibold text-foreground">
                  <span>
                    {formatMessage(t.home.decisionAndMultimodalMatches, {
                      count: inlineMediaMatches.length,
                    })}
                  </span>
                </div>
                <div role="list">
                  {inlineMediaMatches.map((media) => renderMediaRow(media, true))}
                </div>
              </section>
            )}
          </>
        )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Floating Bottom Compare & Auto-Switch Chain Dock */}
      <AnimatePresence>
        {pinnedEntries.length > 0 && !compareOpen && !chainOpen && (
          <motion.div
            key="compare-dock"
            role="region"
            aria-label="Compare or chain selected models"
            data-compare-dock="true"
            initial={
              reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(14px)' }
            }
            animate={{
              opacity: 1,
              transform: 'translateY(0px)',
              transition: { duration: reduceMotion ? 0.01 : 0.22, ease: EASE_OUT },
            }}
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.01 } }
                : {
                    opacity: 0,
                    transform: 'translateY(10px)',
                    transition: { duration: 0.15, ease: EASE_OUT },
                  }
            }
            className="fixed bottom-16 left-1/2 z-30 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-full border border-border-strong bg-surface-solid/95 px-3 py-2 shadow-2xl backdrop-blur-xl md:bottom-6"
          >
            <div className="hidden items-center gap-1.5 sm:flex">
              {pinnedEntries.slice(0, 3).map((entry) => (
                <span
                  key={entry.model.id}
                  dir="ltr"
                  className="inline-flex max-w-[132px] items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-foreground"
                >
                  <span className="truncate">{splitBrandPrefix(entry.model.name).rest}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${entry.model.name}`}
                    onClick={() => removePin(entry.model.id)}
                    className="cursor-pointer text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
              {pinnedEntries.length > 3 && (
                <span className="font-mono text-[11px] text-muted-foreground">
                  +{pinnedEntries.length - 3}
                </span>
              )}
            </div>

            <button
              type="button"
              data-chain-launch="true"
              onClick={() => openChainBuilder(pinnedIds)}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border border-verified/55 bg-verified/12 px-3.5 text-xs font-semibold text-verified hover:bg-verified/20 instrument-press"
            >
              <GitBranch className="size-3.5" aria-hidden="true" />
              <span>{t.home.autoSwitchChain}</span>
            </button>

            <button
              type="button"
              data-compare-launch="true"
              onClick={() => setCompareOpen(true)}
              className="cta-glint inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
            >
              <Columns2 className="size-3.5" aria-hidden="true" />
              <span>
                {formatMessage(t.home.compareSelected, {
                  count: Math.min(pinnedEntries.length, MAX_COMPARE_COLUMNS),
                })}
              </span>
            </button>

            <button
              type="button"
              aria-label="Clear compare selection"
              onClick={() => setPinnedIds([])}
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground instrument-press"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* On-Demand Compare Drawer (Lazy-loaded ONLY when user opens compare) */}
      {(compareOpen || compareEverOpened) && (
        <LazyCompareDrawer
          open={compareOpen}
          pinnedEntries={pinnedEntries.slice(0, MAX_COMPARE_COLUMNS)}
          onClose={() => setCompareOpen(false)}
          onRemovePin={removePin}
          onClearPins={() => setPinnedIds([])}
          onAddPin={addPin}
        />
      )}

      {/* On-Demand Auto-Switch Failover Chain Drawer */}
      {(chainOpen || chainEverOpened) && (
        <LazyChainDrawer
          open={chainOpen}
          initialModelIds={chainSeedIds}
          onClose={() => setChainOpen(false)}
        />
      )}
    </>
  );
}
