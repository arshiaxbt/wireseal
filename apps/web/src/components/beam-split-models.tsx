'use client';

import * as React from 'react';
import { ArrowUpDown, Check, ChevronDown, Columns3, Plus, Search, X } from 'lucide-react';
import type { ModelCategory } from '@wireseal/shared';
import { useWireseal } from './app-providers';
import { TrustRing } from './trust-ring';
import { SealVisualizer, type LiveSealResult } from './seal-visualizer';
import { CompareDrawer } from './compare-drawer';
import { BRAND_META, BrandIcon, getModelBrandKey, type BrandKey, type BrandMeta } from './brand-icon';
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

export function BeamSplitModels() {
  const {
    directory,
    theme,
    activeModelId,
    setActiveModelId,
    openKeyModal,
    keyModalModel,
    proofTarget,
    paletteOpen,
  } = useWireseal();

  const [category, setCategory] = React.useState<CategoryFilter>('all');
  const [accessFilter, setAccessFilter] = React.useState<AccessFilter>('all');
  const [sortMode, setSortMode] = React.useState<SortMode>('top');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [showAllModels, setShowAllModels] = React.useState(false);
  const [collapsedBrands, setCollapsedBrands] = React.useState<Record<string, boolean>>({});
  const [pinnedIds, setPinnedIds] = React.useState<string[]>([]);
  const [compareOpen, setCompareOpen] = React.useState(false);
  const [verifiedResults, setVerifiedResults] = React.useState<Record<string, LiveSealResult>>({});

  // Real measured width/offset spring pill refs
  const catWrapRef = React.useRef<HTMLDivElement | null>(null);
  const catButtonRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const [pillStyle, setPillStyle] = React.useState<{ left: number; width: number; ready: boolean }>({
    left: 4,
    width: 40,
    ready: false,
  });

  const allModels = directory.models;
  const isBrandGroupedMode =
    category === 'all' && sortMode === 'top' && searchQuery.trim() === '';
  const isDefaultUnfilteredView = isBrandGroupedMode && accessFilter === 'all';

  const filteredModels = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allModels.filter((entry) => {
      if (category === 'flagship') {
        if (!entry.model.isFlagship) return false;
      } else if (category !== 'all' && entry.model.category !== category) {
        return false;
      }

      if (accessFilter === 'oauth') {
        if (
          entry.model.accessMode !== 'openrouter-free' &&
          entry.model.accessMode !== 'pollinations-byop'
        ) {
          return false;
        }
      } else if (accessFilter === 'byok') {
        if (entry.model.accessMode !== 'free-byok') {
          return false;
        }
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
  }, [allModels, category, accessFilter, searchQuery, sortMode]);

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
    return showAllModels ? filteredModels : featuredModels;
  }, [isDefaultUnfilteredView, filteredModels, showAllModels, featuredModels]);

  const brandGroups = React.useMemo(() => {
    if (!isBrandGroupedMode) {
      return [] as readonly {
        readonly brandKey: BrandKey;
        readonly meta: BrandMeta;
        readonly models: readonly (typeof allModels)[number][];
        readonly minRank: number;
      }[];
    }

    const grouped = new Map<BrandKey, (typeof allModels)[number][]>();
    for (const entry of visibleModels) {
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
  }, [isBrandGroupedMode, visibleModels]);

  const navigableModels = React.useMemo(() => {
    if (!isBrandGroupedMode) return visibleModels;
    return brandGroups.flatMap((group) => (collapsedBrands[group.brandKey] ? [] : group.models));
  }, [isBrandGroupedMode, visibleModels, brandGroups, collapsedBrands]);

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

  // Measure active category button for spring-sliding pill
  const measurePill = React.useCallback(() => {
    const btn = catButtonRefs.current[category];
    if (!btn) return;
    setPillStyle({
      left: btn.offsetLeft,
      width: btn.offsetWidth,
      ready: true,
    });
  }, [category]);

  React.useLayoutEffect(() => {
    measurePill();
  }, [measurePill]);

  React.useEffect(() => {
    const wrap = catWrapRef.current;
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measurePill());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [measurePill]);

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

    return (
      <div
        key={entry.model.id}
        role="option"
        tabIndex={0}
        aria-selected={isSelected}
        onPointerMove={handleRowPointerMove}
        onClick={() => setActiveModelId(entry.model.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            setActiveModelId(entry.model.id);
            openKeyModal(entry.model.id);
          } else if (e.key === ' ') {
            e.preventDefault();
            setActiveModelId(entry.model.id);
          }
        }}
        className={cn(
          'spot-row flex cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 transition-opacity',
          isSelected
            ? dark
              ? 'border-white bg-white text-[#08090C] shadow-[0_8px_28px_rgba(255,255,255,0.08)]'
              : 'border-[#111216] bg-[#111216] text-white shadow-md'
            : 'border-border bg-surface text-foreground backdrop-blur-xl hover:border-border-strong',
          isExtraRow && !isSelected && 'opacity-90 hover:opacity-100',
        )}
      >
        {/* Left: Compact Brand Icon (Flat Mode only) or Emerald Dot (Grouped Mode) + Name + bestFor */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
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
            <span className="size-1.5 shrink-0 rounded-full bg-verified" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-semibold">{entry.model.name}</span>
              {showInlineBrandIcon && (
                <span className="size-1.5 shrink-0 rounded-full bg-verified" aria-hidden="true" />
              )}
            </div>
            <div className="truncate text-[11px] opacity-60">
              {entry.model.bestFor}
              {entry.model.routes.length > 1 ? ` · ${entry.model.routes.length} routes` : ''}
            </div>
          </div>
        </div>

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
          <span className="w-9 text-right opacity-70">{ctxLabel}</span>
          <span className="hidden w-14 text-right opacity-70 sm:inline">{speedTps} t/s</span>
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
            onClick={(e) => {
              e.stopPropagation();
              togglePin(entry.model.id);
            }}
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
            {isPinned ? <Check className="size-3.5" /> : <Plus className="size-3.5" />}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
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
            Get Key
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      <div className="grid min-h-full grid-cols-1 lg:grid-cols-12">
        {/* LEFT SPLIT (~58%): Ultra-Clean Scannable Top-15 + Expandable 36-Model Comparison */}
        <section className="flex flex-col justify-between gap-5 border-b border-border p-5 sm:p-7 lg:col-span-7 lg:border-b-0 lg:border-r">
          <div className="space-y-4">
            {/* Header + Spring-Sliding Category Pill */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                  Curated Free Models
                </h1>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {allModels.length} verified free models · {directory.providers.length} zero-card
                  providers · 0% silent swaps.
                </p>
              </div>

              <div
                ref={catWrapRef}
                role="tablist"
                aria-label="Filter models by category"
                className="relative inline-flex max-w-full items-center overflow-x-auto rounded-xl border border-border bg-surface p-1 backdrop-blur-md"
              >
                <div
                  aria-hidden="true"
                  className={cn(
                    'slide-pill pointer-events-none absolute bottom-1 top-1 left-0 rounded-lg bg-primary',
                    !pillStyle.ready && 'opacity-0',
                  )}
                  style={{
                    width: `${pillStyle.width}px`,
                    transform: `translateX(${pillStyle.left}px)`,
                  }}
                />
                {CATEGORIES.map((cat) => {
                  const isSelected = category === cat.id;
                  return (
                    <button
                      key={cat.id}
                      ref={(el) => {
                        catButtonRefs.current[cat.id] = el;
                      }}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      onClick={() => setCategory(cat.id)}
                      className={cn(
                        'relative z-10 shrink-0 cursor-pointer rounded-lg px-2 py-1.5 text-xs font-medium transition-colors duration-150 sm:px-2.5',
                        isSelected
                          ? 'font-semibold text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Compact Inline Search + Subtle Secondary Bar (Access · Sort · Compare) */}
            <div className="space-y-2">
              <div className="flex h-9 items-center gap-2 rounded-xl border border-border bg-surface px-3 backdrop-blur-xl focus-within:border-border-strong">
                <Search className="size-3.5 shrink-0 text-muted-foreground" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={`Search ${allModels.length} verified free models...`}
                  aria-label={`Search ${allModels.length} verified free models`}
                  className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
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
                {/* Access Filter Chips */}
                <div className="flex flex-wrap items-center gap-1">
                  {ACCESS_CHIPS.map((chip) => {
                    const active = accessFilter === chip.id;
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => setAccessFilter(chip.id)}
                        className={cn(
                          'cursor-pointer rounded-lg border px-2.5 py-1 font-medium transition-colors instrument-press',
                          active
                            ? 'border-border-strong bg-surface-hover text-foreground'
                            : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
                        )}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                  <span className="ms-1.5 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                    {visibleModels.length}/{allModels.length}
                  </span>
                </div>

                {/* Sort + Compact Compare(N) */}
                <div className="flex items-center gap-2">
                  <div className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-surface p-0.5">
                    <ArrowUpDown className="mx-1.5 size-3 text-muted-foreground" aria-hidden="true" />
                    {SORT_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSortMode(opt.id)}
                        className={cn(
                          'cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors',
                          sortMode === opt.id
                            ? 'bg-surface-hover text-foreground'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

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
                    Compare ({pinnedIds.length})
                  </button>
                </div>
              </div>
            </div>

            {/* Layout A Sticky Ribbon Brand Groups (Default/Top) or Flat Mode (Category/Sort/Search) */}
            <div className="space-y-3">
              {isBrandGroupedMode ? (
                <div className="space-y-4">
                  {brandGroups.map((group) => {
                    const hasActive = group.brandKey === selectedBrandKey;
                    const isCollapsed = Boolean(collapsedBrands[group.brandKey]);

                    return (
                      <div key={group.brandKey} className="space-y-1.5">
                        <button
                          type="button"
                          aria-expanded={!isCollapsed}
                          aria-label={`${group.meta.name}, ${group.models.length} verified ${group.models.length === 1 ? 'model' : 'models'}`}
                          onClick={() => toggleBrandCollapse(group.brandKey)}
                          className={cn(
                            'group relative flex w-full cursor-pointer items-center justify-between gap-2 overflow-hidden rounded-lg px-2.5 py-2 text-left transition-colors',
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
                            <BrandIcon
                              brandKey={group.brandKey}
                              size={15}
                              className={cn(
                                hasActive ? 'text-foreground' : 'opacity-80 group-hover:opacity-100',
                              )}
                            />
                            <span className="truncate">{group.meta.name}</span>
                            <span className="hidden truncate text-[11px] font-normal opacity-55 sm:inline">
                              · {group.meta.tagline}
                            </span>
                          </span>

                          <span className="flex shrink-0 items-center gap-2 font-mono text-[10.5px] tabular-nums opacity-65">
                            <span>{group.models.length}</span>
                            <span className="inline-flex w-3 justify-center font-sans text-xs leading-none">
                              {isCollapsed ? '+' : '−'}
                            </span>
                          </span>
                        </button>

                        {!isCollapsed && (
                          <div
                            role="listbox"
                            aria-label={`${group.meta.name} verified models`}
                            className="space-y-1.5"
                          >
                            {group.models.map((entry) =>
                              renderModelRow(
                                entry,
                                false,
                                !entry.model.isFeaturedTop && showAllModels,
                              ),
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div role="listbox" aria-label="Verified free models" className="space-y-1.5">
                  {filteredModels.map((entry) => renderModelRow(entry, true, false))}
                </div>
              )}

              {/* Restrained Design B Collapsible Specialist & Fast Models Bar */}
              {isDefaultUnfilteredView && extraModels.length > 0 && (
                <div>
                  {!showAllModels ? (
                    <button
                      type="button"
                      aria-expanded={false}
                      onClick={() => setShowAllModels(true)}
                      className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-surface/60 px-3.5 py-2.5 text-left transition-colors hover:border-border-strong hover:bg-surface instrument-press"
                    >
                      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-xs font-medium text-foreground">
                          Show {extraModels.length} more specialist &amp; fast models
                        </span>
                        <span className="font-mono text-[10.5px] text-muted-foreground">
                          (4M Context · Audio/Video · 1000 t/s)
                        </span>
                      </span>
                      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-200" />
                    </button>
                  ) : (
                    <div className="pt-1 text-center">
                      <button
                        type="button"
                        aria-expanded={true}
                        onClick={() => setShowAllModels(false)}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground instrument-press"
                      >
                        Show fewer models ↑
                      </button>
                    </div>
                  )}
                </div>
              )}

              {visibleModels.length === 0 && (
                <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border bg-surface px-4 py-10 text-center">
                  <p className="text-xs font-medium text-foreground">
                    No verified models match your filters.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setCategory('all');
                      setAccessFilter('all');
                      setSearchQuery('');
                    }}
                    className="cursor-pointer rounded-lg border border-border-strong bg-inset px-3 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press"
                  >
                    Reset filters
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Slim 1-Line Bottom Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 font-mono text-[11px] text-muted-foreground">
            <span>{apiHostDisplay}</span>
            <div className="flex flex-wrap items-center gap-3">
              <span>OpenAI &amp; Anthropic · $0</span>
              <span aria-hidden="true" className="opacity-35">
                ·
              </span>
              <a href="/llms.txt" className="hover:text-foreground">
                /llms.txt
              </a>
              <a href="/openapi.json" className="hover:text-foreground">
                /openapi.json
              </a>
              <a href="/api/jwks" className="hover:text-foreground">
                /api/jwks
              </a>
            </div>
          </div>
        </section>

        {/* RIGHT SPLIT (~42%): Live Animated Seal Visualizer + Short Specs + Provider Badges + Get Key */}
        <section className="flex flex-col justify-between gap-5 p-5 sm:p-7 lg:sticky lg:top-0 lg:col-span-5 lg:h-dvh lg:overflow-y-auto">
          <div className="space-y-4">
            {/* Selected Model Header + Official Brand Tile + Animated SVG Radial Trust Ring */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <div className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-foreground backdrop-blur-xl">
                  <BrandIcon brandKey={selectedBrandKey} size={20} />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <div className="truncate text-xs text-muted-foreground">
                    {formatModelMaker(selectedEntry.model)} · {selectedEntry.model.bestFor}
                  </div>
                  <h2 className="truncate text-2xl font-semibold tracking-tight text-foreground">
                    {selectedEntry.model.name}
                  </h2>

                  {/* Exact Free Provider Badge(s) */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span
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
              </div>

              <TrustRing
                score={selectedEntry.snapshot.trustScore.total}
                subLabel={
                  activeLiveResult
                    ? `${activeLiveResult.durationMs}ms`
                    : `${selectedEntry.snapshot.trustScore.total}/100`
                }
              />
            </div>

            {/* 1px Restrained Platinum Border-Beam + Interactive Clickable SEAL Hub + Dual-Trace Waveform */}
            <SealVisualizer
              entry={selectedEntry}
              liveResult={activeLiveResult}
              onLiveVerified={handleLiveVerified}
            />

            {/* Clean 3-Stat Grid */}
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="rounded-xl border border-border bg-surface p-2.5 backdrop-blur-xl">
                <div className="text-[10px] text-muted-foreground">Context</div>
                <div className="mt-0.5 font-mono font-semibold text-foreground tabular-nums">
                  {formatContextLength(selectedEntry.model.contextLength)}
                </div>
              </div>
              <div className="rounded-xl border border-border bg-surface p-2.5 backdrop-blur-xl">
                <div className="text-[10px] text-muted-foreground">Speed</div>
                <div className="mt-0.5 font-mono font-semibold text-foreground tabular-nums">
                  {selectedEntry.model.typicalTokPerSec} t/s
                </div>
              </div>
              <div className="rounded-xl border border-border bg-surface p-2.5 backdrop-blur-xl">
                <div className="text-[10px] text-muted-foreground">Modes</div>
                <div className="mt-0.5 truncate font-semibold text-foreground">
                  {formatModalitiesCompact(selectedEntry.model)}
                </div>
              </div>
            </div>

            {/* Animated GPU-Composited Capability Bars */}
            <div className="space-y-3">
              <CapabilityMeter label="Reasoning" value={selectedEntry.model.scores.reasoning} />
              <CapabilityMeter label="Coding" value={selectedEntry.model.scores.coding} />
              <CapabilityMeter label="Speed" value={selectedEntry.model.scores.speed} />
            </div>
          </div>

          {/* Prominent Get Free API Key CTA + Clean Pin to Compare Toggle */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openKeyModal(selectedEntry.model.id)}
              className="flex-1 cursor-pointer rounded-xl bg-primary px-4 py-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
            >
              Get Free API Key for {selectedEntry.model.name} →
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
              {isSelectedPinned ? (
                <>
                  <Check className="size-3.5" />
                  Pinned
                </>
              ) : (
                <>
                  <Plus className="size-3.5" />
                  Compare
                </>
              )}
            </button>
          </div>
        </section>
      </div>

      {/* Zero-Clutter Side-by-Side Quick Compare Drawer */}
      <CompareDrawer
        open={compareOpen}
        pinnedEntries={pinnedEntries}
        onClose={() => setCompareOpen(false)}
        onRemovePin={removePin}
        onClearPins={() => setPinnedIds([])}
        onAddPin={addPin}
      />
    </>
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
          <span className="opacity-40">/100</span>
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
