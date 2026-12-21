'use client';

import * as React from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  ArrowDown,
  ArrowUpDown,
  Calculator,
  Check,
  ChevronDown,
  Columns3,
  Plus,
  Search,
  Shield,
  X,
} from 'lucide-react';
import type { ModelCategory } from '@wireseal/shared/models';
import { useWireseal } from './app-providers';
import { TrustRing } from './trust-ring';
import { SealVisualizer, type LiveSealResult } from './seal-visualizer';
import { Sparkline24h } from './sparkline-24h';
import { BRAND_META, BrandIcon, getModelBrandKey, type BrandKey, type BrandMeta } from './brand-icon';
import { formatMessage } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';

const LazyCompareDrawer = dynamic(
  () => import('./compare-drawer').then((mod) => ({ default: mod.CompareDrawer })),
  { ssr: false },
);
import { EASE_OUT, SPRING_CATEGORY, SPRING_CONTROL, getWaveDelay } from '@/lib/motion';
import {
  cn,
  formatContextLength,
  formatModalitiesCompact,
  formatModelMaker,
  formatModelPrimaryAccessBadge,
  formatProviderShort,
  getPublicApiHostDisplay,
  isModelOAuthAccessible,
} from '@/lib/utils';

type CategoryFilter = 'all' | 'flagship' | ModelCategory;
type AccessFilter = 'all' | 'oauth' | 'byok';
type SortMode = 'top' | 'speed' | 'context';

const CATEGORIES: readonly { readonly id: CategoryFilter; readonly label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'flagship', label: 'Flagship' },
  { id: 'reasoning', label: 'Reasoning' },
  { id: 'coding', label: 'Coding' },
  { id: 'vision', label: 'Vision' },
  { id: 'fast', label: 'Fast' },
];

const ACCESS_CHIPS: readonly { readonly id: AccessFilter; readonly label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'oauth', label: '1-Click OAuth' },
  { id: 'byok', label: 'Free Key' },
];

const SORT_OPTIONS: readonly { readonly id: SortMode; readonly label: string }[] = [
  { id: 'top', label: 'Top' },
  { id: 'speed', label: 'Speed' },
  { id: 'context', label: 'Context' },
];

const MAX_PINNED = 3;

const REDUNDANT_BRAND_PREFIX_RE =
  /^(OpenAI|Google|Meta|xAI|NVIDIA|DeepSeek|Mistral|Qwen|MiniMax|Upstage)\s+/i;

function splitBrandPrefix(name: string): { readonly prefix: string | null; readonly rest: string } {
  const match = REDUNDANT_BRAND_PREFIX_RE.exec(name);
  if (!match || match[0].length >= name.length) {
    return { prefix: null, rest: name };
  }
  return { prefix: match[0], rest: name.slice(match[0].length) };
}

interface BrandGroup<T> {
  readonly brandKey: BrandKey;
  readonly meta: BrandMeta;
  readonly models: readonly T[];
  readonly minRank: number;
}

function groupModelsByBrand<
  T extends { readonly model: { readonly id: string; readonly popularityRank: number } },
>(entries: readonly T[]): readonly BrandGroup<T>[] {
  const grouped = new Map<BrandKey, T[]>();
  for (const entry of entries) {
    const key = getModelBrandKey(entry.model);
    const list = grouped.get(key);
    if (list) {
      list.push(entry);
    } else {
      grouped.set(key, [entry]);
    }
  }

  return Array.from(grouped.entries())
    .map(([brandKey, models]) => {
      const sorted = [...models].sort((a, b) => a.model.popularityRank - b.model.popularityRank);
      return {
        brandKey,
        meta: BRAND_META[brandKey],
        models: sorted,
        minRank: sorted[0]?.model.popularityRank ?? Number.MAX_SAFE_INTEGER,
      };
    })
    .sort((a, b) => a.minRank - b.minRank);
}

export function BeamSplitModels() {
  const {
    directory,
    theme,
    zdrOnly,
    setZdrOnly,
    activeModelId,
    setActiveModelId,
    openKeyModal,
    openCalculator,
    keyModalModel,
    proofTarget,
    paletteOpen,
  } = useWireseal();
  const { t, isRtl } = useI18n();
  const reduceMotion = useReducedMotion();

  const [category, setCategory] = React.useState<CategoryFilter>('all');
  const [accessFilter, setAccessFilter] = React.useState<AccessFilter>('all');
  const [sortMode, setSortMode] = React.useState<SortMode>('top');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [showAllModels, setShowAllModels] = React.useState(false);
  const [collapsedBrands, setCollapsedBrands] = React.useState<Record<string, boolean>>({});
  const [pinnedIds, setPinnedIds] = React.useState<string[]>([]);
  const [compareOpen, setCompareOpen] = React.useState(false);
  const [compareEverOpened, setCompareEverOpened] = React.useState(false);
  const [verifiedResults, setVerifiedResults] = React.useState<Record<string, LiveSealResult>>({});
  const [listDirection, setListDirection] = React.useState<1 | -1>(1);

  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const inspectorRef = React.useRef<HTMLElement | null>(null);
  const lastTriggerRef = React.useRef<'filter' | 'search'>('filter');
  const urlHydratedRef = React.useRef(false);
  const hasUrlSyncIntentRef = React.useRef(false);
  const defaultModelIdRef = React.useRef<string>(directory.models[0]?.model.id ?? '');

  React.useEffect(() => {
    if (compareOpen) setCompareEverOpened(true);
  }, [compareOpen]);

  const handleCategoryChange = React.useCallback(
    (next: CategoryFilter) => {
      if (next === category) return;
      const prevIdx = CATEGORIES.findIndex((c) => c.id === category);
      const nextIdx = CATEGORIES.findIndex((c) => c.id === next);
      setListDirection(nextIdx >= prevIdx ? 1 : -1);
      lastTriggerRef.current = 'filter';
      setCategory(next);
    },
    [category],
  );

  const handleAccessChange = React.useCallback(
    (next: AccessFilter) => {
      if (next === accessFilter) return;
      const prevIdx = ACCESS_CHIPS.findIndex((c) => c.id === accessFilter);
      const nextIdx = ACCESS_CHIPS.findIndex((c) => c.id === next);
      setListDirection(nextIdx >= prevIdx ? 1 : -1);
      lastTriggerRef.current = 'filter';
      setAccessFilter(next);
    },
    [accessFilter],
  );

  const handleSortChange = React.useCallback(
    (next: SortMode) => {
      if (next === sortMode) return;
      const prevIdx = SORT_OPTIONS.findIndex((o) => o.id === sortMode);
      const nextIdx = SORT_OPTIONS.findIndex((o) => o.id === next);
      setListDirection(nextIdx >= prevIdx ? 1 : -1);
      lastTriggerRef.current = 'filter';
      setSortMode(next);
    },
    [sortMode],
  );

  const allModels = directory.models;
  const isBrandGroupedMode =
    category === 'all' && sortMode === 'top' && searchQuery.trim() === '';
  const isDefaultUnfilteredView = isBrandGroupedMode && accessFilter === 'all' && !zdrOnly;

  // Hydrate `?model=...&compare=a,b,c` safely on client mount (zero React #418 SSR mismatch)
  React.useEffect(() => {
    if (typeof window === 'undefined' || urlHydratedRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const modelParam = params.get('model')?.trim();
    const compareParam = params.get('compare')?.trim();

    if (modelParam) {
      const matched = allModels.find((m) => m.model.id === modelParam);
      if (matched) {
        hasUrlSyncIntentRef.current = true;
        setActiveModelId(matched.model.id);
        if (!matched.model.isFeaturedTop) {
          setShowAllModels(true);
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
  }, [allModels, setActiveModelId]);

  // Sync active model & pinned compare models cleanly to URL via window.history.replaceState
  React.useEffect(() => {
    if (typeof window === 'undefined' || !urlHydratedRef.current) return;
    if (
      !hasUrlSyncIntentRef.current &&
      pinnedIds.length === 0 &&
      activeModelId === defaultModelIdRef.current
    ) {
      return;
    }

    hasUrlSyncIntentRef.current = true;
    const url = new URL(window.location.href);
    if (activeModelId) {
      url.searchParams.set('model', activeModelId);
    } else {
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
  }, [activeModelId, pinnedIds]);

  const filteredModels = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allModels.filter((entry) => {
      if (category === 'flagship') {
        if (!entry.model.isFlagship) return false;
      } else if (category !== 'all' && entry.model.category !== category) {
        return false;
      }

      if (accessFilter === 'oauth') {
        if (!isModelOAuthAccessible(entry.model)) {
          return false;
        }
      } else if (accessFilter === 'byok') {
        if (entry.model.accessMode !== 'free-byok') {
          return false;
        }
      }

      if (zdrOnly && !entry.model.routes.some((r) => r.privacyPolicy === 'zdr')) {
        return false;
      }

      if (q) {
        const maker = formatModelMaker(entry.model).toLowerCase();
        const ctxLabel = formatContextLength(entry.model.contextLength).toLowerCase();
        const hit =
          entry.model.name.toLowerCase().includes(q) ||
          entry.model.id.toLowerCase().includes(q) ||
          entry.model.bestFor.toLowerCase().includes(q) ||
          maker.includes(q) ||
          ctxLabel.includes(q) ||
          entry.model.routes.some(
            (r) =>
              r.provider.toLowerCase().includes(q) ||
              formatProviderShort(r.provider).toLowerCase().includes(q),
          );
        if (!hit) return false;
      }

      return true;
    });

    if (sortMode === 'speed') {
      return [...list].sort(
        (a, b) =>
          b.model.typicalTokPerSec - a.model.typicalTokPerSec ||
          a.model.popularityRank - b.model.popularityRank,
      );
    }
    if (sortMode === 'context') {
      return [...list].sort(
        (a, b) =>
          b.model.contextLength - a.model.contextLength ||
          a.model.popularityRank - b.model.popularityRank,
      );
    }
    return [...list].sort((a, b) => a.model.popularityRank - b.model.popularityRank);
  }, [allModels, category, accessFilter, zdrOnly, searchQuery, sortMode]);

  const featuredModels = React.useMemo(
    () => filteredModels.filter((entry) => entry.model.isFeaturedTop),
    [filteredModels],
  );

  const extraModels = React.useMemo(
    () => filteredModels.filter((entry) => !entry.model.isFeaturedTop),
    [filteredModels],
  );

  const visibleModels = React.useMemo(() => {
    if (!isDefaultUnfilteredView) return filteredModels;
    return showAllModels ? [...featuredModels, ...extraModels] : featuredModels;
  }, [isDefaultUnfilteredView, filteredModels, showAllModels, featuredModels, extraModels]);

  const primaryBrandGroups = React.useMemo(() => {
    if (!isBrandGroupedMode) return [] as readonly BrandGroup<(typeof allModels)[number]>[];
    return groupModelsByBrand(featuredModels);
  }, [isBrandGroupedMode, featuredModels]);

  const specialistBrandGroups = React.useMemo(() => {
    if (!isBrandGroupedMode) return [] as readonly BrandGroup<(typeof allModels)[number]>[];
    return groupModelsByBrand(extraModels);
  }, [isBrandGroupedMode, extraModels]);

  const navigableModels = React.useMemo(() => {
    if (!isBrandGroupedMode) return visibleModels;
    const primaryNav = primaryBrandGroups.flatMap((group) =>
      collapsedBrands[group.brandKey] ? [] : group.models,
    );
    if (isDefaultUnfilteredView && !showAllModels) return primaryNav;
    const specialistNav = specialistBrandGroups.flatMap((group) =>
      collapsedBrands[group.brandKey] ? [] : group.models,
    );
    return [...primaryNav, ...specialistNav];
  }, [
    isBrandGroupedMode,
    isDefaultUnfilteredView,
    showAllModels,
    visibleModels,
    primaryBrandGroups,
    specialistBrandGroups,
    collapsedBrands,
  ]);

  const selectedEntry = React.useMemo(() => {
    const exactVisible = visibleModels.find((e) => e.model.id === activeModelId);
    if (exactVisible) return exactVisible;
    return navigableModels[0] ?? visibleModels[0] ?? allModels[0];
  }, [visibleModels, activeModelId, navigableModels, allModels]);

  const pinnedEntries = React.useMemo(
    () =>
      pinnedIds
        .map((id) => allModels.find((m) => m.model.id === id))
        .filter((e): e is NonNullable<typeof e> => Boolean(e)),
    [allModels, pinnedIds],
  );

  // Keep activeModelId synchronized when filter switches
  React.useEffect(() => {
    if (selectedEntry && selectedEntry.model.id !== activeModelId) {
      setActiveModelId(selectedEntry.model.id);
    }
  }, [selectedEntry, activeModelId, setActiveModelId]);

  // Keyboard shortcuts on `/`: ArrowUp / ArrowDown navigate models, `/` focuses search, Enter opens Get Key
  React.useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (paletteOpen || keyModalModel || proofTarget || compareOpen) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key === '/') {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (navigableModels.length === 0) return;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const currentIdx = navigableModels.findIndex((e) => e.model.id === activeModelId);
        const nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % navigableModels.length;
        const next = navigableModels[nextIdx];
        if (next) setActiveModelId(next.model.id);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        const currentIdx = navigableModels.findIndex((e) => e.model.id === activeModelId);
        const prevIdx =
          currentIdx < 0
            ? navigableModels.length - 1
            : (currentIdx - 1 + navigableModels.length) % navigableModels.length;
        const prev = navigableModels[prevIdx];
        if (prev) setActiveModelId(prev.model.id);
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
    activeModelId,
    compareOpen,
    keyModalModel,
    navigableModels,
    openKeyModal,
    paletteOpen,
    proofTarget,
    selectedEntry,
    setActiveModelId,
  ]);

  const handleRowPointerMove = React.useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--rx', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--ry', `${e.clientY - rect.top}px`);
  }, []);

  const handleLiveVerified = React.useCallback((modelId: string, result: LiveSealResult) => {
    setVerifiedResults((prev) => ({ ...prev, [modelId]: result }));
  }, []);

  const togglePin = React.useCallback((modelId: string) => {
    setPinnedIds((prev) => {
      if (prev.includes(modelId)) {
        return prev.filter((id) => id !== modelId);
      }
      if (prev.length >= MAX_PINNED) {
        return prev;
      }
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

  const toggleBrandCollapse = React.useCallback((brandKey: BrandKey) => {
    setCollapsedBrands((prev) => ({
      ...prev,
      [brandKey]: !prev[brandKey],
    }));
  }, []);

  if (!selectedEntry) return null;

  const dark = theme === 'dark';
  const activeLiveResult = verifiedResults[selectedEntry.model.id] ?? null;
  const apiHostDisplay = `${getPublicApiHostDisplay()}/v1`;
  const isSelectedPinned = pinnedIds.includes(selectedEntry.model.id);
  const selectedAccessBadge = formatModelPrimaryAccessBadge(selectedEntry.model);
  const selectedHasOAuth = isModelOAuthAccessible(selectedEntry.model);
  const selectedBrandKey = getModelBrandKey(selectedEntry.model);

  const renderModelRow = (
    entry: (typeof allModels)[number],
    showInlineBrandIcon: boolean,
    isExtraRow = false,
  ) => {
    const isSelected = entry.model.id === selectedEntry.model.id;
    const isPinned = pinnedIds.includes(entry.model.id);
    const pinLimitReached = pinnedIds.length >= MAX_PINNED && !isPinned;
    const capabilityPct = Math.round(
      (entry.model.scores.reasoning + entry.model.scores.coding) / 2,
    );
    const ctxLabel = formatContextLength(entry.model.contextLength);
    const speedTps = entry.model.typicalTokPerSec;
    const rowBrandKey = getModelBrandKey(entry.model);
    const nameParts = !showInlineBrandIcon
      ? splitBrandPrefix(entry.model.name)
      : { prefix: null, rest: entry.model.name };
    const subtleTextClass = isSelected
      ? dark
        ? 'text-[#08090C]/75'
        : 'text-white/80'
      : 'text-muted-foreground';

    return (
      <div
        key={entry.model.id}
        role="listitem"
        data-selected={isSelected ? 'true' : undefined}
        onPointerMove={handleRowPointerMove}
        className={cn(
          'spot-row flex items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 transition-opacity',
          isSelected
            ? dark
              ? 'border-white bg-white text-[#08090C] shadow-[0_8px_28px_rgba(255,255,255,0.08)]'
              : 'border-[#111216] bg-[#111216] text-white shadow-md'
            : 'border-border bg-surface-solid/95 text-foreground hover:border-border-strong',
          isExtraRow && !isSelected && 'opacity-95 hover:opacity-100',
        )}
      >
        {/* Left: Primary model-select <button> sibling to Pin & Get Key (zero nested-interactive!) */}
        <button
          type="button"
          aria-pressed={isSelected}
          onClick={() => setActiveModelId(entry.model.id)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg text-start"
        >
          {showInlineBrandIcon ? (
            <span
              className={cn(
                'flex size-7 shrink-0 items-center justify-center rounded-lg',
                isSelected
                  ? dark
                    ? 'bg-black/10 text-black'
                    : 'bg-white/15 text-white'
                  : dark
                    ? 'bg-white/[0.06] text-foreground'
                    : 'bg-black/[0.05] text-foreground',
              )}
            >
              <BrandIcon brandKey={rowBrandKey} size={15} />
            </span>
          ) : (
            <span
              title={entry.liveAvailable ? 'Live upstream' : 'Upstream offline'}
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                entry.liveAvailable ? 'bg-verified' : 'bg-failed/80',
              )}
              aria-hidden="true"
            />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-semibold">
                {nameParts.prefix && <span className="hidden sm:inline">{nameParts.prefix}</span>}
                {nameParts.rest}
              </span>
              {showInlineBrandIcon && (
                <span
                  title={entry.liveAvailable ? 'Live upstream' : 'Upstream offline'}
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    entry.liveAvailable ? 'bg-verified' : 'bg-failed/80',
                  )}
                  aria-hidden="true"
                />
              )}
              {!entry.liveAvailable && (
                <span
                  className={cn(
                    'shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-medium uppercase leading-none',
                    isSelected
                      ? dark
                        ? 'bg-red-500/15 text-red-700'
                        : 'bg-red-500/20 text-red-300'
                      : 'border border-failed-border bg-failed-bg text-failed',
                  )}
                >
                  Offline
                </span>
              )}
            </div>
            <div dir="ltr" className={cn('truncate text-[11px]', subtleTextClass)}>
              {entry.model.bestFor}
              {entry.model.routes.length > 1 ? ` · ${entry.model.routes.length} routes` : ''}
            </div>
          </div>
        </button>

        {/* Inline Visual Capability Spark-Bar (xl+) */}
        <div className="hidden shrink-0 items-center gap-2 xl:flex" aria-hidden="true">
          <div
            className={cn(
              'h-1 w-12 overflow-hidden rounded-full',
              isSelected
                ? dark
                  ? 'bg-black/15'
                  : 'bg-white/20'
                : dark
                  ? 'bg-white/[0.09]'
                  : 'bg-black/[0.09]',
            )}
          >
            <div
              className={cn(
                'h-full rounded-full',
                isSelected ? 'bg-emerald-500' : dark ? 'bg-white/60' : 'bg-black/60',
              )}
              style={{ width: `${capabilityPct}%` }}
            />
          </div>
        </div>

        {/* Right: Context, Speed, Pin (+/✓), Get Key */}
        <div className="flex shrink-0 items-center gap-2.5 font-mono text-xs tabular-nums sm:gap-3">
          <span dir="ltr" className={cn('w-9 text-end', subtleTextClass)}>
            {ctxLabel}
          </span>
          <span dir="ltr" className={cn('hidden w-14 text-end sm:inline', subtleTextClass)}>
            {speedTps} t/s
          </span>
          <button
            type="button"
            disabled={pinLimitReached}
            aria-pressed={isPinned}
            aria-label={
              isPinned
                ? `Remove ${entry.model.name} from compare`
                : pinLimitReached
                  ? `Compare full (3/3 pinned)`
                  : `Pin ${entry.model.name} to compare`
            }
            title={
              isPinned
                ? 'Pinned to compare'
                : pinLimitReached
                  ? 'Max 3 models pinned'
                  : 'Pin to compare'
            }
            onClick={() => togglePin(entry.model.id)}
            className={cn(
              'inline-flex size-7 cursor-pointer items-center justify-center rounded-lg border instrument-press disabled:cursor-not-allowed disabled:opacity-35',
              isPinned
                ? 'border-verified-border bg-verified-bg text-verified'
                : isSelected
                  ? dark
                    ? 'border-black/15 bg-black/5 text-black/75 hover:bg-black/15'
                    : 'border-white/20 bg-white/10 text-white/85 hover:bg-white/20'
                  : 'border-border bg-inset text-muted-foreground hover:border-border-strong hover:text-foreground',
            )}
          >
            <PinMorphIcon isPinned={isPinned} reduceMotion={reduceMotion} />
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveModelId(entry.model.id);
              openKeyModal(entry.model.id);
            }}
            className={cn(
              'cursor-pointer rounded-lg px-2.5 py-1.5 font-sans text-[11px] font-semibold instrument-press',
              isSelected
                ? dark
                  ? 'bg-black/10 text-black hover:bg-black/20'
                  : 'bg-white/15 text-white hover:bg-white/25'
                : dark
                  ? 'bg-white/[0.07] text-foreground hover:bg-white/[0.14]'
                  : 'bg-black/[0.06] text-foreground hover:bg-black/[0.12]',
            )}
          >
            {t.common.getKey}
          </button>
        </div>
      </div>
    );
  };

  const isSearching = searchQuery.trim().length > 0;
  const shouldPlayWave = !reduceMotion && !isSearching && lastTriggerRef.current === 'filter';
  const listViewKey = `${category}:${accessFilter}:${zdrOnly ? 'zdr' : 'any'}:${sortMode}`;

  const listViewVariants = {
    initial: (dir: number) =>
      reduceMotion
        ? { opacity: 0 }
        : {
            opacity: 0,
            transform: `translateX(${dir * 12}px)`,
            filter: 'blur(2px)',
          },
    animate: {
      opacity: 1,
      transform: 'translateX(0px)',
      filter: 'blur(0px)',
      transition: {
        duration: reduceMotion ? 0.1 : 0.21,
        ease: EASE_OUT,
      },
    },
    exit: (dir: number) =>
      reduceMotion
        ? { opacity: 0, transition: { duration: 0.08, ease: EASE_OUT } }
        : {
            opacity: 0,
            transform: `translateX(${dir * -12}px)`,
            filter: 'blur(2px)',
            transition: {
              duration: 0.13,
              ease: EASE_OUT,
            },
          },
  };

  const renderBrandGroup = (
    group: BrandGroup<(typeof allModels)[number]>,
    isSpecialist: boolean,
    waveIndex?: number,
  ) => {
    const hasActive = group.brandKey === selectedBrandKey;
    const isCollapsed = Boolean(collapsedBrands[group.brandKey]);
    const useWave = shouldPlayWave && typeof waveIndex === 'number';
    const waveDelay = useWave ? getWaveDelay(waveIndex, reduceMotion) : 0;

    return (
      <motion.div
        key={group.brandKey}
        initial={useWave ? { opacity: 0, transform: 'translateY(6px)' } : false}
        animate={{
          opacity: 1,
          transform: 'translateY(0px)',
          transition: {
            duration: useWave ? 0.2 : 0,
            delay: waveDelay,
            ease: EASE_OUT,
          },
        }}
      >
        <button
          type="button"
          aria-expanded={!isCollapsed}
          onClick={() => toggleBrandCollapse(group.brandKey)}
          className={cn(
            'group relative flex w-full cursor-pointer items-center justify-between gap-2 overflow-hidden rounded-lg px-2.5 py-2 text-start instrument-press',
            hasActive
              ? dark
                ? 'bg-white/[0.06] text-foreground'
                : 'bg-black/[0.045] text-foreground'
              : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
          )}
        >
          {/* Crisp 1.5px top hairline track: emerald kinetic beam on active, silver hover shimmer on inactive */}
          <span
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute inset-x-0 top-0 h-[1.5px] overflow-hidden',
              hasActive
                ? 'bg-emerald-500/20'
                : dark
                  ? 'bg-white/[0.09]'
                  : 'bg-black/[0.09]',
            )}
          >
            {hasActive ? (
              <span
                className={cn(
                  'ribbon-trace block h-full w-28 bg-gradient-to-r from-transparent to-transparent',
                  dark ? 'via-emerald-400' : 'via-emerald-500',
                )}
              />
            ) : (
              <span
                className={cn(
                  'block h-full w-full bg-gradient-to-r from-transparent to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100',
                  dark ? 'via-white/50' : 'via-black/30',
                )}
              />
            )}
          </span>

          <span className="flex min-w-0 items-center gap-2 text-xs font-semibold">
            <span
              className="inline-flex shrink-0 items-center justify-center"
              style={{
                transform: !reduceMotion && hasActive ? 'scale(1.08)' : 'scale(1)',
                transition: reduceMotion
                  ? 'none'
                  : 'transform 200ms var(--ease-out), opacity 160ms ease',
              }}
            >
              <BrandIcon
                brandKey={group.brandKey}
                size={15}
                className={cn(
                  hasActive ? 'text-foreground' : 'opacity-80 group-hover:opacity-100',
                )}
              />
            </span>
            <span className="truncate">{group.meta.name}</span>
            <span className="hidden truncate text-[11px] font-normal text-muted-foreground sm:inline">
              · {group.meta.tagline}
            </span>
          </span>

          <span className="flex shrink-0 items-center gap-2 font-mono text-[10.5px] text-muted-foreground tabular-nums">
            <span>{group.models.length}</span>
            <ChevronDown
              aria-hidden="true"
              className="size-3.5 shrink-0"
              style={{
                transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
                transition: reduceMotion ? 'none' : 'transform 200ms var(--ease-out)',
              }}
            />
          </span>
        </button>

        <AnimatePresence initial={false}>
          {!isCollapsed && (
            <motion.div
              key={`${group.brandKey}-accordion`}
              initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
              animate={
                reduceMotion
                  ? { opacity: 1, transition: { duration: 0.1, ease: EASE_OUT } }
                  : {
                      height: 'auto',
                      opacity: 1,
                      transition: { duration: 0.24, ease: EASE_OUT },
                    }
              }
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.08, ease: EASE_OUT } }
                  : {
                      height: 0,
                      opacity: 0,
                      transition: { duration: 0.18, ease: EASE_OUT },
                    }
              }
              className="overflow-hidden"
            >
              <motion.div
                role="list"
                aria-label={`${group.meta.name} verified models`}
                initial={reduceMotion ? false : { transform: 'translateY(-6px)' }}
                animate={{
                  transform: 'translateY(0px)',
                  transition: { duration: reduceMotion ? 0 : 0.24, ease: EASE_OUT },
                }}
                exit={
                  reduceMotion
                    ? undefined
                    : {
                        transform: 'translateY(-6px)',
                        transition: { duration: 0.18, ease: EASE_OUT },
                      }
                }
                className="space-y-1.5 pt-1.5"
              >
                {group.models.map((entry) => renderModelRow(entry, false, isSpecialist))}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    );
  };

  return (
    <>
      <div className="grid min-h-full grid-cols-1 lg:grid-cols-12">
        {/* LEFT SPLIT (~58%): Ultra-Clean Scannable Featured 22 + Expandable Specialist AI Labs */}
        <section className="flex flex-col justify-between gap-5 border-b border-border p-5 sm:p-7 lg:col-span-7 lg:border-b-0 lg:border-e">
          <div className="space-y-4">
            <LayoutGroup id="beam-split-controls">
              {/* Header + Spring-Sliding Category Pill */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                    {t.home.title}
                  </h1>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {formatMessage(t.home.subtitleTemplate, {
                      models: allModels.length,
                      providers: directory.providers.length,
                    })}
                  </p>
                </div>

                <motion.div
                  layoutScroll
                  role="tablist"
                  aria-label="Filter models by category"
                  className="relative inline-flex max-w-full items-center overflow-x-auto rounded-xl border border-border bg-surface p-1 backdrop-blur-md"
                >
                  {CATEGORIES.map((cat) => {
                    const isSelected = category === cat.id;
                    const catLabel =
                      cat.id === 'all'
                        ? t.home.categoryAll
                        : cat.id === 'flagship'
                          ? t.home.categoryFlagship
                          : cat.id === 'reasoning'
                            ? t.home.categoryReasoning
                            : cat.id === 'coding'
                              ? t.home.categoryCoding
                              : cat.id === 'vision'
                                ? t.home.categoryVision
                                : t.home.categoryFast;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        onClick={() => handleCategoryChange(cat.id)}
                        className={cn(
                          'relative shrink-0 cursor-pointer rounded-lg px-2 py-1.5 text-xs font-medium transition-colors duration-150 sm:px-2.5',
                          isSelected
                            ? 'font-semibold text-primary-foreground'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {isSelected && (
                          <motion.span
                            layoutId="models-category-pill"
                            aria-hidden="true"
                            transition={reduceMotion ? { duration: 0.01 } : SPRING_CATEGORY}
                            className="pointer-events-none absolute inset-0 rounded-lg bg-primary"
                          />
                        )}
                        <span className="relative z-10">{catLabel}</span>
                      </button>
                    );
                  })}
                </motion.div>
              </div>

              {/* Compact Inline Search + Subtle Secondary Bar (Access · Sort · Compare · Quota Calc) */}
              <div className="space-y-2">
                <div className="flex h-9 items-center gap-2 rounded-xl border border-border bg-surface-solid/95 px-3 focus-within:border-border-strong focus-within:ring-2 focus-within:ring-foreground/50">
                  <Search className="size-3.5 shrink-0 text-muted-foreground" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      lastTriggerRef.current = 'search';
                      setSearchQuery(e.target.value);
                    }}
                    placeholder={formatMessage(t.home.searchPlaceholder, {
                      count: allModels.length,
                    })}
                    aria-label={formatMessage(t.home.searchPlaceholder, {
                      count: allModels.length,
                    })}
                    className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
                  />
                  <span
                    dir="ltr"
                    className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums"
                  >
                    {isDefaultUnfilteredView
                      ? `${allModels.length} models`
                      : `${filteredModels.length}/${allModels.length}`}
                  </span>
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => {
                        lastTriggerRef.current = 'search';
                        setSearchQuery('');
                      }}
                      aria-label="Clear search"
                      className="cursor-pointer rounded p-0.5 text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  ) : (
                    <kbd className="hidden rounded border border-border bg-inset px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">
                      /
                    </kbd>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  {/* Access Filter Chips with spring-sliding pill */}
                  <div className="flex flex-wrap items-center gap-1">
                    {ACCESS_CHIPS.map((chip) => {
                      const active = accessFilter === chip.id;
                      const chipLabel =
                        chip.id === 'all'
                          ? t.home.accessAll
                          : chip.id === 'oauth'
                            ? t.home.accessOAuth
                            : t.home.accessByok;
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => handleAccessChange(chip.id)}
                          className={cn(
                            'relative min-h-7 cursor-pointer rounded-lg border px-2.5 py-1 font-medium transition-colors instrument-press',
                            active
                              ? 'border-transparent text-foreground'
                              : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
                          )}
                        >
                          {active && (
                            <motion.span
                              layoutId="models-access-pill"
                              aria-hidden="true"
                              transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                              className="pointer-events-none absolute inset-0 rounded-lg border border-border-strong bg-surface-hover"
                            />
                          )}
                          <span className="relative z-10">{chipLabel}</span>
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      aria-pressed={zdrOnly}
                      onClick={() => {
                        lastTriggerRef.current = 'filter';
                        setZdrOnly((prev) => !prev);
                      }}
                      title="Filter to models with at least one Zero Data Retention (no-training) route"
                      className={cn(
                        'inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 font-medium transition-colors instrument-press',
                        zdrOnly
                          ? 'border-verified-border bg-verified-bg text-verified'
                          : 'border-border bg-surface text-muted-foreground hover:border-border-strong hover:text-foreground',
                      )}
                    >
                      <Shield className="size-2.5 shrink-0" />
                      <span>{t.common.zdrOnly}</span>
                    </button>
                  </div>

                  {/* Sort Pills with spring-sliding pill + Quota Calc + Compact Compare(N) */}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-surface p-0.5">
                      <ArrowUpDown
                        className="mx-1.5 size-3 text-muted-foreground"
                        aria-hidden="true"
                      />
                      {SORT_OPTIONS.map((opt) => {
                        const active = sortMode === opt.id;
                        const optLabel =
                          opt.id === 'top'
                            ? t.home.sortTop
                            : opt.id === 'speed'
                              ? t.home.sortSpeed
                              : t.home.sortContext;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => handleSortChange(opt.id)}
                            className={cn(
                              'relative min-h-7 cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
                              active
                                ? 'text-foreground'
                                : 'text-muted-foreground hover:text-foreground',
                            )}
                          >
                            {active && (
                              <motion.span
                                layoutId="models-sort-pill"
                                aria-hidden="true"
                                transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                                className="pointer-events-none absolute inset-0 rounded-md bg-surface-hover"
                              />
                            )}
                            <span className="relative z-10">{optLabel}</span>
                          </button>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={openCalculator}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
                    >
                      <Calculator className="size-3 text-verified" />
                      <span>{t.home.quotaCalculator}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCompareOpen(true)}
                      className={cn(
                        'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium tabular-nums instrument-press',
                        pinnedIds.length > 0
                          ? 'border-verified-border bg-verified-bg text-verified'
                          : 'border-border bg-surface text-muted-foreground hover:border-border-strong hover:text-foreground',
                      )}
                    >
                      <Columns3 className="size-3" />
                      <span>
                        {t.home.compare} (
                        <span className="relative inline-flex min-w-[1ch] justify-center">
                          <AnimatePresence mode="popLayout" initial={false}>
                            <motion.span
                              key={pinnedIds.length}
                              initial={
                                reduceMotion
                                  ? { opacity: 0 }
                                  : { opacity: 0, transform: 'scale(0.75) translateY(-3px)' }
                              }
                              animate={{
                                opacity: 1,
                                transform: 'scale(1) translateY(0px)',
                                transition: {
                                  duration: reduceMotion ? 0.08 : 0.16,
                                  ease: EASE_OUT,
                                },
                              }}
                              exit={
                                reduceMotion
                                  ? { opacity: 0, transition: { duration: 0.06 } }
                                  : {
                                      opacity: 0,
                                      transform: 'scale(0.75) translateY(3px)',
                                      transition: { duration: 0.11, ease: EASE_OUT },
                                    }
                              }
                              className="inline-block"
                            >
                              {pinnedIds.length}
                            </motion.span>
                          </AnimatePresence>
                        </span>
                        )
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </LayoutGroup>

            {/* Layout A Sticky Ribbon Brand Groups (Default/Top) or Flat Mode (Category/Sort/Search) */}
            <div className="relative overflow-x-clip">
              <AnimatePresence mode="popLayout" initial={false} custom={listDirection}>
                <motion.div
                  key={listViewKey}
                  custom={listDirection}
                  variants={listViewVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="space-y-3"
                >
                  {isBrandGroupedMode ? (
                    <div className="space-y-4">
                      {primaryBrandGroups.map((group, idx) =>
                        renderBrandGroup(group, false, idx),
                      )}
                    </div>
                  ) : (
                    <div role="list" aria-label="Verified free models" className="space-y-1.5">
                      {filteredModels.map((entry, idx) => {
                        const rowWaveDelay = getWaveDelay(idx, reduceMotion);
                        return (
                          <motion.div
                            key={entry.model.id}
                            initial={
                              shouldPlayWave
                                ? { opacity: 0, transform: 'translateY(6px)' }
                                : false
                            }
                            animate={{
                              opacity: 1,
                              transform: 'translateY(0px)',
                              transition: {
                                duration: shouldPlayWave ? 0.2 : 0,
                                delay: shouldPlayWave ? rowWaveDelay : 0,
                                ease: EASE_OUT,
                              },
                            }}
                          >
                            {renderModelRow(entry, true, false)}
                          </motion.div>
                        );
                      })}
                    </div>
                  )}

                  {/* Filtered Brand-Grouped Mode: clear section divider for matching Specialist AI Labs */}
                  {isBrandGroupedMode &&
                    !isDefaultUnfilteredView &&
                    specialistBrandGroups.length > 0 && (
                      <div className="space-y-3 pt-2">
                        <div className="flex items-center gap-2 text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                          <span>Specialist AI Labs ({extraModels.length})</span>
                          <span className="h-px flex-1 bg-border" aria-hidden="true" />
                        </div>
                        <div className="space-y-4">
                          {specialistBrandGroups.map((group) => renderBrandGroup(group, true))}
                        </div>
                      </div>
                    )}

                  {/* Option 3: Architectural Specialist AI Labs Toggle & Zero-Jump Accordion Underneath */}
                  {isDefaultUnfilteredView && specialistBrandGroups.length > 0 && (
                    <div className="pt-1">
                      <button
                        type="button"
                        aria-expanded={showAllModels}
                        onClick={() => setShowAllModels((prev) => !prev)}
                        className={cn(
                          'flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl border border-dashed px-3.5 py-2.5 text-start instrument-press',
                          showAllModels
                            ? 'border-border-strong bg-surface text-foreground'
                            : 'border-border bg-surface/60 text-foreground hover:border-border-strong hover:bg-surface',
                        )}
                      >
                        <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
                          <span className="text-xs font-medium text-foreground">
                            {showAllModels
                              ? formatMessage(t.home.hideSpecialist, {
                                  count: specialistBrandGroups.length,
                                })
                              : formatMessage(t.home.showSpecialist, {
                                  count: specialistBrandGroups.length,
                                })}
                          </span>
                          <span className="inline-flex items-center gap-1" aria-hidden="true">
                            {specialistBrandGroups.map((specGroup) => (
                              <span
                                key={specGroup.brandKey}
                                title={specGroup.meta.name}
                                className={cn(
                                  'inline-flex size-[22px] items-center justify-center rounded-md border border-border',
                                  dark
                                    ? 'bg-white/[0.04] text-foreground/85'
                                    : 'bg-black/[0.035] text-foreground/85',
                                )}
                              >
                                <BrandIcon brandKey={specGroup.brandKey} size={13} />
                              </span>
                            ))}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          <span
                            dir="ltr"
                            className="hidden font-mono text-[10.5px] text-muted-foreground tabular-nums sm:inline"
                          >
                            {extraModels.length} models
                          </span>
                          <ChevronDown
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-muted-foreground"
                            style={{
                              transform: showAllModels ? 'rotate(180deg)' : 'rotate(0deg)',
                              transition: reduceMotion
                                ? 'none'
                                : 'transform 200ms var(--ease-out)',
                            }}
                          />
                        </span>
                      </button>

                      <AnimatePresence initial={false}>
                        {showAllModels && (
                          <motion.div
                            key="specialist-labs-accordion"
                            initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                            animate={
                              reduceMotion
                                ? { opacity: 1, transition: { duration: 0.12, ease: EASE_OUT } }
                                : {
                                    height: 'auto',
                                    opacity: 1,
                                    transition: { duration: 0.25, ease: EASE_OUT },
                                  }
                            }
                            exit={
                              reduceMotion
                                ? { opacity: 0, transition: { duration: 0.1, ease: EASE_OUT } }
                                : {
                                    height: 0,
                                    opacity: 0,
                                    transition: { duration: 0.19, ease: EASE_OUT },
                                  }
                            }
                            className="overflow-hidden"
                          >
                            <motion.div
                              initial={reduceMotion ? false : { transform: 'translateY(-8px)' }}
                              animate={{
                                transform: 'translateY(0px)',
                                transition: { duration: reduceMotion ? 0 : 0.25, ease: EASE_OUT },
                              }}
                              exit={
                                reduceMotion
                                  ? undefined
                                  : {
                                      transform: 'translateY(-6px)',
                                      transition: { duration: 0.19, ease: EASE_OUT },
                                    }
                              }
                              className="space-y-4 pt-3"
                            >
                              {specialistBrandGroups.map((group) => renderBrandGroup(group, true))}
                            </motion.div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {visibleModels.length === 0 && (
                    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border bg-surface px-4 py-10 text-center">
                      <p className="text-xs font-medium text-foreground">{t.home.noModels}</p>
                      <button
                        type="button"
                        onClick={() => {
                          lastTriggerRef.current = 'filter';
                          setCategory('all');
                          setAccessFilter('all');
                          setZdrOnly(false);
                          setSearchQuery('');
                        }}
                        className="cursor-pointer rounded-lg border border-border-strong bg-inset px-3 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press"
                      >
                        {t.home.resetFilters}
                      </button>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>

          {/* Slim Sticky <lg Selected-Model Jump Bar (gives instant inspector feedback on phones & tablets) */}
          <div className="sticky bottom-3 z-20 lg:hidden">
            <button
              type="button"
              onClick={() =>
                inspectorRef.current?.scrollIntoView({
                  behavior: reduceMotion ? 'auto' : 'smooth',
                  block: 'start',
                })
              }
              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-border-strong bg-surface-solid/95 px-3.5 py-2.5 text-start text-xs shadow-lg backdrop-blur-md instrument-press"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="size-1.5 shrink-0 rounded-full bg-verified" aria-hidden="true" />
                <span className="shrink-0 text-muted-foreground">{t.home.selected}</span>
                <strong dir="ltr" className="min-w-0 truncate font-semibold text-foreground">
                  {selectedEntry.model.name}
                </strong>
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 font-medium text-verified">
                {t.home.viewSealSpecs}
                <ArrowDown className="size-3.5" aria-hidden="true" />
              </span>
            </button>
          </div>

          {/* Slim 1-Line Bottom Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 font-mono text-[11px] text-muted-foreground">
            <span dir="ltr">{apiHostDisplay}</span>
            <div className="flex flex-wrap items-center gap-3">
              <span dir="ltr">OpenAI &amp; Anthropic · $0</span>
              <span aria-hidden="true" className="opacity-35">
                ·
              </span>
              <Link href="/status" className="text-foreground/80 hover:text-foreground">
                {t.home.liveStatus}
              </Link>
              <a dir="ltr" href="/llms.txt" className="hover:text-foreground">
                /llms.txt
              </a>
              <a dir="ltr" href="/openapi.json" className="hover:text-foreground">
                /openapi.json
              </a>
              <a dir="ltr" href="/api/jwks" className="hover:text-foreground">
                /api/jwks
              </a>
            </div>
          </div>
        </section>

        {/* RIGHT SPLIT (~42%): Live Animated Seal Visualizer + Short Specs + Provider Badges + Get Key */}
        <section
          ref={inspectorRef}
          className="flex flex-col justify-between gap-5 p-5 sm:p-7 lg:sticky lg:top-0 lg:col-span-5 lg:h-dvh lg:overflow-y-auto"
        >
          <div className="space-y-4">
            {/* Selected Model Header + Official Brand Tile + Animated SVG Radial Trust Ring */}
            <div className="flex items-start justify-between gap-3">
              <div className="relative min-w-0 flex-1 overflow-x-clip">
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.div
                    key={selectedEntry.model.id}
                    initial={
                      reduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, transform: 'translateY(5px)', filter: 'blur(2px)' }
                    }
                    animate={{
                      opacity: 1,
                      transform: 'translateY(0px)',
                      filter: 'blur(0px)',
                      transition: { duration: reduceMotion ? 0.1 : 0.19, ease: EASE_OUT },
                    }}
                    exit={
                      reduceMotion
                        ? { opacity: 0, transition: { duration: 0.08, ease: EASE_OUT } }
                        : {
                            opacity: 0,
                            transform: 'translateY(-4px)',
                            filter: 'blur(2px)',
                            transition: { duration: 0.13, ease: EASE_OUT },
                          }
                    }
                    className="flex min-w-0 items-start gap-3"
                  >
                    <div className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-foreground backdrop-blur-xl">
                      <BrandIcon brandKey={selectedBrandKey} size={20} />
                    </div>
                    <div className="min-w-0 space-y-1.5">
                      <div dir="ltr" className="truncate text-xs text-muted-foreground">
                        {formatModelMaker(selectedEntry.model)} · {selectedEntry.model.bestFor}
                      </div>
                      <h2 dir="ltr" className="truncate text-2xl font-semibold tracking-tight text-foreground">
                        {selectedEntry.model.name}
                      </h2>

                      {/* Exact Free Provider Badge(s) */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span
                          dir="ltr"
                          className={cn(
                            'inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-medium leading-none',
                            selectedHasOAuth
                              ? 'border-verified-border bg-verified-bg text-verified'
                              : 'border-border-strong bg-inset text-secondary-foreground',
                          )}
                        >
                          {selectedAccessBadge}
                        </span>
                        {selectedEntry.model.routes.length > 1 &&
                          selectedEntry.model.routes.map((route) => (
                            <span
                              key={`${selectedEntry.model.id}-${route.provider}`}
                              className="inline-flex items-center rounded-md border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                            >
                              {formatProviderShort(route.provider)}
                            </span>
                          ))}
                      </div>
                    </div>
                  </motion.div>
                </AnimatePresence>
              </div>

              <TrustRing
                score={selectedEntry.trustScore?.total ?? null}
                verificationState={selectedEntry.verificationState}
                liveAvailable={selectedEntry.liveAvailable}
                subLabel={
                  activeLiveResult
                    ? `${activeLiveResult.durationMs}ms`
                    : !selectedEntry.liveAvailable
                      ? 'offline'
                      : selectedEntry.trustScore
                        ? `${selectedEntry.trustScore.total}/100`
                        : selectedEntry.passive.p50TtftMs !== null
                          ? `${Math.round(selectedEntry.passive.p50TtftMs)}ms`
                          : `${selectedEntry.passive.observedCalls24h} calls`
                }
              />
            </div>

            {/* 1px Restrained Platinum Border-Beam + Interactive Clickable SEAL Hub + Dual-Trace Waveform */}
            <SealVisualizer
              entry={selectedEntry}
              liveResult={activeLiveResult}
              onLiveVerified={handleLiveVerified}
            />

            {/* Clean 3-Stat Grid with Choreographed Value Crossfade */}
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="overflow-hidden rounded-xl border border-border bg-surface p-2.5 backdrop-blur-xl">
                <div className="text-[10px] text-muted-foreground">{t.home.context}</div>
                <div className="relative mt-0.5">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.div
                      key={`${selectedEntry.model.id}-ctx`}
                      initial={
                        reduceMotion
                          ? { opacity: 0 }
                          : { opacity: 0, transform: 'translateY(5px)', filter: 'blur(2px)' }
                      }
                      animate={{
                        opacity: 1,
                        transform: 'translateY(0px)',
                        filter: 'blur(0px)',
                        transition: { duration: reduceMotion ? 0.1 : 0.19, ease: EASE_OUT },
                      }}
                      exit={
                        reduceMotion
                          ? { opacity: 0, transition: { duration: 0.08 } }
                          : {
                              opacity: 0,
                              transform: 'translateY(-4px)',
                              filter: 'blur(2px)',
                              transition: { duration: 0.12, ease: EASE_OUT },
                            }
                      }
                      className="font-mono font-semibold text-foreground tabular-nums"
                    >
                      {formatContextLength(selectedEntry.model.contextLength)}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>
              <div className="overflow-hidden rounded-xl border border-border bg-surface p-2.5 backdrop-blur-xl">
                <div className="text-[10px] text-muted-foreground">{t.home.speed}</div>
                <div className="relative mt-0.5">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.div
                      key={`${selectedEntry.model.id}-speed`}
                      initial={
                        reduceMotion
                          ? { opacity: 0 }
                          : { opacity: 0, transform: 'translateY(5px)', filter: 'blur(2px)' }
                      }
                      animate={{
                        opacity: 1,
                        transform: 'translateY(0px)',
                        filter: 'blur(0px)',
                        transition: { duration: reduceMotion ? 0.1 : 0.19, ease: EASE_OUT },
                      }}
                      exit={
                        reduceMotion
                          ? { opacity: 0, transition: { duration: 0.08 } }
                          : {
                              opacity: 0,
                              transform: 'translateY(-4px)',
                              filter: 'blur(2px)',
                              transition: { duration: 0.12, ease: EASE_OUT },
                            }
                      }
                      dir="ltr"
                      className="font-mono font-semibold text-foreground tabular-nums"
                    >
                      {selectedEntry.model.typicalTokPerSec} t/s
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>
              <div className="overflow-hidden rounded-xl border border-border bg-surface p-2.5 backdrop-blur-xl">
                <div className="text-[10px] text-muted-foreground">{t.home.modes}</div>
                <div className="relative mt-0.5">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.div
                      key={`${selectedEntry.model.id}-modes`}
                      initial={
                        reduceMotion
                          ? { opacity: 0 }
                          : { opacity: 0, transform: 'translateY(5px)', filter: 'blur(2px)' }
                      }
                      animate={{
                        opacity: 1,
                        transform: 'translateY(0px)',
                        filter: 'blur(0px)',
                        transition: { duration: reduceMotion ? 0.1 : 0.19, ease: EASE_OUT },
                      }}
                      exit={
                        reduceMotion
                          ? { opacity: 0, transition: { duration: 0.08 } }
                          : {
                              opacity: 0,
                              transform: 'translateY(-4px)',
                              filter: 'blur(2px)',
                              transition: { duration: 0.12, ease: EASE_OUT },
                            }
                      }
                      className="truncate font-semibold text-foreground"
                    >
                      {formatModalitiesCompact(selectedEntry.model)}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>
            </div>

            {/* Animated GPU-Composited Capability Bars */}
            <div className="space-y-3">
              <CapabilityMeter label={t.home.reasoning} value={selectedEntry.model.scores.reasoning} />
              <CapabilityMeter label={t.home.coding} value={selectedEntry.model.scores.coding} />
              <CapabilityMeter label={t.home.speed} value={selectedEntry.model.scores.speed} />
            </div>

            {/* Live 24h Uptime & TTFT SVG Sparkline (B3) */}
            <div className="rounded-xl border border-border bg-surface p-3 backdrop-blur-xl">
              <div className="mb-1.5 flex items-center justify-between text-[10.5px]">
                <span className="font-medium text-muted-foreground">{t.home.live24h}</span>
                <Link
                  href="/status"
                  className="inline-flex items-center gap-1 font-mono text-[10px] text-verified hover:underline underline-offset-4"
                >
                  <span>{t.home.liveStatus}</span>
                  <span aria-hidden="true">{isRtl ? '←' : '→'}</span>
                </Link>
              </div>
              <Sparkline24h
                buckets={selectedEntry.hourly24h}
                modelName={selectedEntry.model.name}
                liveAvailable={selectedEntry.liveAvailable}
                variant="inspector"
              />
            </div>
          </div>

          {/* Prominent Get Free API Key CTA + Clean Pin to Compare Toggle */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openKeyModal(selectedEntry.model.id)}
              className="flex-1 cursor-pointer rounded-xl bg-primary px-4 py-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
            >
              {formatMessage(t.home.getKeyFor, { model: selectedEntry.model.name })}
            </button>
            <button
              type="button"
              disabled={!isSelectedPinned && pinnedIds.length >= MAX_PINNED}
              aria-pressed={isSelectedPinned}
              onClick={() => togglePin(selectedEntry.model.id)}
              className={cn(
                'inline-flex h-[46px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 text-xs font-medium instrument-press disabled:cursor-not-allowed disabled:opacity-40',
                isSelectedPinned
                  ? 'border-verified-border bg-verified-bg text-verified'
                  : 'border-border-strong bg-surface text-foreground hover:bg-surface-hover',
              )}
            >
              <PinMorphIcon isPinned={isSelectedPinned} reduceMotion={reduceMotion} />
              <span>{isSelectedPinned ? t.home.pinned : t.home.compare}</span>
            </button>
          </div>
        </section>
      </div>

      {/* Zero-Clutter Side-by-Side Quick Compare Drawer (Lazy-loaded ONLY on first open) */}
      {(compareOpen || compareEverOpened) && (
        <LazyCompareDrawer
          open={compareOpen}
          pinnedEntries={pinnedEntries}
          onClose={() => setCompareOpen(false)}
          onRemovePin={removePin}
          onClearPins={() => setPinnedIds([])}
          onAddPin={addPin}
        />
      )}
    </>
  );
}

function PinMorphIcon({
  isPinned,
  reduceMotion,
}: {
  readonly isPinned: boolean;
  readonly reduceMotion: boolean | null;
}) {
  return (
    <span className="relative inline-flex size-3.5 items-center justify-center">
      <AnimatePresence mode="popLayout" initial={false}>
        {isPinned ? (
          <motion.span
            key="pinned"
            initial={
              reduceMotion
                ? { opacity: 0 }
                : { opacity: 0, transform: 'rotate(-45deg) scale(0.75)' }
            }
            animate={{
              opacity: 1,
              transform: 'rotate(0deg) scale(1)',
              transition: { duration: reduceMotion ? 0.08 : 0.16, ease: EASE_OUT },
            }}
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.06 } }
                : {
                    opacity: 0,
                    transform: 'rotate(45deg) scale(0.75)',
                    transition: { duration: 0.12, ease: EASE_OUT },
                  }
            }
            className="inline-flex items-center justify-center"
          >
            <Check className="size-3.5" />
          </motion.span>
        ) : (
          <motion.span
            key="unpinned"
            initial={
              reduceMotion
                ? { opacity: 0 }
                : { opacity: 0, transform: 'rotate(-45deg) scale(0.75)' }
            }
            animate={{
              opacity: 1,
              transform: 'rotate(0deg) scale(1)',
              transition: { duration: reduceMotion ? 0.08 : 0.16, ease: EASE_OUT },
            }}
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.06 } }
                : {
                    opacity: 0,
                    transform: 'rotate(45deg) scale(0.75)',
                    transition: { duration: 0.12, ease: EASE_OUT },
                  }
            }
            className="inline-flex items-center justify-center"
          >
            <Plus className="size-3.5" />
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

function CapabilityMeter({
  label,
  value,
}: {
  readonly label: string;
  readonly value: number;
}) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-[11px]">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono font-medium text-foreground tabular-nums">
          {clamped}
          <span className="text-muted-foreground">/100</span>
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.08]">
        <div
          className="bar-fill-scale h-full w-full rounded-full bg-foreground"
          style={{ transform: `scaleX(${clamped / 100})` }}
        />
      </div>
    </div>
  );
}
