'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import dynamic from 'next/dynamic';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { Check, ChevronDown, Copy, Loader2, Search, X } from 'lucide-react';
import type { ModelCategory } from '@wireseal/shared/models';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { verifyReceiptInBrowser } from '@/lib/verify-client';
import { useWireseal } from './app-providers';
import { WiresealLogo } from './wireseal-logo';
import { OpticalSilkCanvas } from './optical-silk-canvas';
import { HighlightedCode } from './code-highlight';
import { AnimatedNumber } from './animated-number';
import { BRAND_META, BrandIcon, getModelBrandKey, type BrandKey, type BrandMeta } from './brand-icon';
import { formatMessage } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { EASE_OUT, getWaveDelay, SPRING_CATEGORY } from '@/lib/motion';
import {
  cn,
  formatContextLength,
  formatModelMaker,
  formatProviderShort,
} from '@/lib/utils';

const LazyCompareDrawer = dynamic(
  () => import('./compare-drawer').then((mod) => ({ default: mod.CompareDrawer })),
  { ssr: false },
);

type CategoryFilter = 'all' | 'flagship' | ModelCategory;
type CodeLang = 'any' | 'python' | 'js' | 'curl';

const CATEGORIES: readonly { readonly id: CategoryFilter }[] = [
  { id: 'all' },
  { id: 'flagship' },
  { id: 'reasoning' },
  { id: 'coding' },
  { id: 'vision' },
  { id: 'fast' },
];

const CODE_LANGS: readonly { readonly id: CodeLang; readonly label: string }[] = [
  { id: 'any', label: 'Any App' },
  { id: 'python', label: 'Python' },
  { id: 'js', label: 'JavaScript' },
  { id: 'curl', label: 'cURL' },
];

const MAX_PINNED = 3;

const REDUNDANT_BRAND_PREFIX_RE =
  /^(OpenAI|Google|Meta|xAI|NVIDIA|DeepSeek|Mistral|Qwen|MiniMax|Upstage|Cohere)\s+/i;

function splitBrandPrefix(name: string): { readonly prefix: string | null; readonly rest: string } {
  const match = REDUNDANT_BRAND_PREFIX_RE.exec(name);
  if (!match || match[0].length >= name.length) {
    return { prefix: null, rest: name };
  }
  return { prefix: match[0], rest: name.slice(match[0].length) };
}

function hashSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 100;
}

function buildUniversalSnippet(
  modelId: string,
  lang: CodeLang,
  baseUrl: string,
  apiKey: string,
): string {
  if (lang === 'python') {
    return `from openai import OpenAI\n\nclient = OpenAI(\n    base_url="${baseUrl}",\n    api_key="${apiKey}",\n)\n\nres = client.chat.completions.create(\n    model="${modelId}",\n    messages=[{"role": "user", "content": "Hello"}],\n)\nprint(res.choices[0].message.content)`;
  }
  if (lang === 'js') {
    return `import OpenAI from "openai";\n\nconst client = new OpenAI({\n  baseURL: "${baseUrl}",\n  apiKey: "${apiKey}",\n});\n\nconst res = await client.chat.completions.create({\n  model: "${modelId}",\n  messages: [{ role: "user", content: "Hello" }],\n});`;
  }
  if (lang === 'curl') {
    return `curl ${baseUrl}/chat/completions \\\n  -H "Authorization: Bearer ${apiKey}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${modelId}","messages":[{"role":"user","content":"Hello"}]}'`;
  }
  return `Base URL   ${baseUrl}\nAPI Key    ${apiKey}\nModel ID   ${modelId}`;
}

interface BrandGroup {
  readonly brandKey: BrandKey;
  readonly meta: BrandMeta;
  readonly models: readonly EnrichedModelEntry[];
  readonly minRank: number;
}

function groupModelsByBrand(entries: readonly EnrichedModelEntry[]): readonly BrandGroup[] {
  const grouped = new Map<BrandKey, EnrichedModelEntry[]>();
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

interface LiveCheckState {
  readonly status: 'checking' | 'verified' | 'error';
  readonly durationMs?: number;
  readonly receipt?: WiresealReceipt;
  readonly error?: string;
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
  } = useWireseal();
  const { t } = useI18n();
  const reduceMotion = useReducedMotion();

  const allModels = directory.models;
  const defaultModelId = allModels[0]?.model.id ?? '';

  const [category, setCategory] = React.useState<CategoryFilter>('all');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [showAllModels, setShowAllModels] = React.useState(false);
  const [expandedId, setExpandedId] = React.useState<string | null>(defaultModelId);
  const [collapsedBrands, setCollapsedBrands] = React.useState<Record<string, boolean>>({});
  const [codeOpenFor, setCodeOpenFor] = React.useState<string | null>(null);
  const [codeLang, setCodeLang] = React.useState<CodeLang>('any');
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
  const [sweepingId, setSweepingId] = React.useState<string | null>(null);
  const [liveChecks, setLiveChecks] = React.useState<Record<string, LiveCheckState>>({});
  const [pinnedIds, setPinnedIds] = React.useState<string[]>([]);
  const [compareOpen, setCompareOpen] = React.useState(false);
  const [compareEverOpened, setCompareEverOpened] = React.useState(false);

  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const urlHydratedRef = React.useRef(false);
  const hasUrlSyncIntentRef = React.useRef(false);
  const defaultModelIdRef = React.useRef<string>(defaultModelId);
  const copyTimerRef = React.useRef<number | null>(null);
  const sweepTimerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (compareOpen) setCompareEverOpened(true);
  }, [compareOpen]);

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (sweepTimerRef.current !== null) window.clearTimeout(sweepTimerRef.current);
    };
  }, []);

  // Hydrate `?model=...&compare=a,b,c` safely on mount (zero SSR hydration mismatch)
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
        setExpandedId(matched.model.id);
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

  // Sync active model & pinned compare models cleanly to URL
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
    return allModels
      .filter((entry) => {
        if (category === 'flagship') {
          if (!entry.model.isFlagship) return false;
        } else if (category === 'vision') {
          if (entry.model.category !== 'vision' && !entry.model.supportsVision) return false;
        } else if (category !== 'all' && entry.model.category !== category) {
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
      })
      .sort((a, b) => a.model.popularityRank - b.model.popularityRank);
  }, [allModels, category, searchQuery]);

  const isDefaultUnfilteredView = category === 'all' && searchQuery.trim() === '';

  const featuredModels = React.useMemo(
    () => filteredModels.filter((e) => e.model.isFeaturedTop),
    [filteredModels],
  );
  const extraModels = React.useMemo(
    () => filteredModels.filter((e) => !e.model.isFeaturedTop),
    [filteredModels],
  );

  const visibleModels = React.useMemo(() => {
    if (!isDefaultUnfilteredView) return filteredModels;
    return showAllModels ? [...featuredModels, ...extraModels] : featuredModels;
  }, [isDefaultUnfilteredView, filteredModels, showAllModels, featuredModels, extraModels]);

  const brandGroups = React.useMemo(() => groupModelsByBrand(visibleModels), [visibleModels]);

  const navigableModels = React.useMemo(
    () =>
      brandGroups.flatMap((group) =>
        collapsedBrands[group.brandKey] ? [] : group.models,
      ),
    [brandGroups, collapsedBrands],
  );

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
      if (paletteOpen || keyModalModel || proofTarget || compareOpen) return;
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
    activeModelId,
    compareOpen,
    expandedId,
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

  const toggleBrand = React.useCallback((brandKey: BrandKey) => {
    setCollapsedBrands((prev) => ({ ...prev, [brandKey]: !prev[brandKey] }));
  }, []);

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
        case 'flagship':
          return t.home.categoryFlagship;
        case 'reasoning':
          return t.home.categoryReasoning;
        case 'coding':
          return t.home.categoryCoding;
        case 'vision':
          return t.home.categoryVision;
        case 'fast':
          return t.home.categoryFast;
      }
    },
    [t.home],
  );

  const baseUrl = `${apiBaseUrl}/v1`;
  const displayKey = lastMintedKey ?? 'wsl_live_YOUR_API_KEY';
  const heroModelId = expandedId ?? selectedEntry?.model.id ?? defaultModelId;
  const heroSeed = React.useMemo(() => hashSeed(heroModelId), [heroModelId]);

  return (
    <>
      <div className="mx-auto w-full max-w-[1360px] px-5 py-6 pb-16 sm:px-8 lg:px-10">
        {/* A3 Precision Strip Hero — Pure Obsidian/Porcelain GPU WebGL Silk Ribbon */}
        <section
          aria-label="Wireseal catalog overview"
          className="relative mb-7 overflow-hidden rounded-2xl border border-border shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
        >
          <OpticalSilkCanvas seed={heroSeed} className="absolute inset-0 block h-full w-full" />
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-5 px-6 py-5">
            <div>
              <h1 className="text-2xl font-semibold leading-tight tracking-[-0.025em] text-foreground sm:text-[28px]">
                {t.home.title}
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
                <span className="flex items-baseline gap-1.5">
                  <AnimatedNumber
                    value={filteredModels.length}
                    className="font-mono font-semibold text-foreground tabular-nums"
                  />
                  <span className="text-muted-foreground">{t.nav.models}</span>
                </span>
                <span className="flex items-baseline gap-1.5">
                  <span className="font-mono font-semibold text-foreground tabular-nums">
                    {directory.providers.length}
                  </span>
                  <span className="text-muted-foreground">Free Sources</span>
                </span>
                <span className="flex items-baseline gap-1.5">
                  <span className="font-mono font-semibold text-verified">Signed</span>
                  <span className="text-muted-foreground">Verified replies</span>
                </span>
              </div>
            </div>

            <div className="flex items-center">
              <button
                type="button"
                onClick={() => openKeyModal(heroModelId)}
                className="cta-glint inline-flex h-9 cursor-pointer items-center rounded-full bg-primary px-5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
              >
                {t.common.getFreeKey}
              </button>
            </div>
          </div>
        </section>

        {/* Borderless Flush Filter & Search Baseline (ZERO Gray Container Boxes, ZERO Phantom Scrollbar) */}
        <div className="mb-7 flex flex-wrap items-center justify-between gap-4 border-b border-border">
          <LayoutGroup id="catalog-filter-underline">
            <div
              role="tablist"
              aria-label="Filter models by category"
              className="no-scrollbar flex max-w-full items-center gap-6 overflow-x-auto overflow-y-hidden"
            >
              {CATEGORIES.map((cat) => {
                const active = category === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setCategory(cat.id)}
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

              {pinnedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCompareOpen(true)}
                  className="shrink-0 cursor-pointer whitespace-nowrap pb-3 text-xs font-medium text-verified hover:underline underline-offset-4"
                >
                  {t.home.compare} ({pinnedIds.length})
                </button>
              )}
            </div>
          </LayoutGroup>

          <div className="flex w-full items-center gap-2 pb-2.5 sm:w-64">
            <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label={formatMessage(t.home.searchPlaceholder, {
                count: directory.models.length,
              })}
              placeholder={formatMessage(t.home.searchPlaceholder, {
                count: directory.models.length,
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

        {/* Brand-Grouped Borderless Precision Rows + 3C Inline Ledger */}
        {brandGroups.length === 0 ? (
          <div className="py-16 text-center text-xs text-muted-foreground">
            <p>{t.home.noModels}</p>
            <button
              type="button"
              onClick={() => {
                setCategory('all');
                setSearchQuery('');
              }}
              className="mt-3 cursor-pointer font-medium text-foreground underline underline-offset-4"
            >
              {t.home.resetFilters}
            </button>
          </div>
        ) : (
          <div key={category} className="space-y-9">
            {brandGroups.map((group, groupIdx) => {
              const collapsed = Boolean(collapsedBrands[group.brandKey]);
              const waveDelay = getWaveDelay(groupIdx, reduceMotion);
              return (
                <motion.section
                  key={group.brandKey}
                  aria-label={group.meta.name}
                  initial={
                    reduceMotion
                      ? false
                      : { opacity: 0, transform: 'translateY(8px)' }
                  }
                  animate={{
                    opacity: 1,
                    transform: 'translateY(0px)',
                    transition: {
                      duration: reduceMotion ? 0 : 0.24,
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
                      className="size-3.5 text-muted-foreground transition-transform duration-200"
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
                        animate={{
                          height: 'auto',
                          opacity: 1,
                          transition: { duration: reduceMotion ? 0.08 : 0.24, ease: EASE_OUT },
                        }}
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.06 } }
                            : {
                                height: 0,
                                opacity: 0,
                                transition: { duration: 0.18, ease: EASE_OUT },
                              }
                        }
                        className="overflow-hidden"
                      >
                        <div role="list">
                          {group.models.map((entry) => {
                            const { model } = entry;
                            const isOpen = expandedId === model.id;
                            const isPinned = pinnedIds.includes(model.id);
                            const nameParts = splitBrandPrefix(model.name);
                            const ctxLabel = formatContextLength(model.contextLength);
                            const uniquePools = Array.from(
                              new Set(model.routes.map((r) => formatProviderShort(r.provider))),
                            );
                            const checkState = liveChecks[model.id];
                            const isSweeping = sweepingId === model.id;
                            const isCodeOpen = codeOpenFor === model.id;
                            const slugCopied = copiedKey === `slug:${model.id}`;
                            const codeCopied = copiedKey === `code:${model.id}`;
                            const snippet = isCodeOpen
                              ? buildUniversalSnippet(model.id, codeLang, baseUrl, displayKey)
                              : '';

                            return (
                              <div
                                key={model.id}
                                role="listitem"
                                data-open={isOpen ? 'true' : 'false'}
                                className={cn(
                                  'precision-row border-b transition-colors duration-150',
                                  isOpen ? 'border-border-strong' : 'border-border/80',
                                )}
                              >
                                {/* Precision Row Header (Optical Pointer Spotlight + Left Emerald Tick + Zero React Re-renders) */}
                                <div
                                  onPointerMove={(e) => {
                                    if (reduceMotion) return;
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
                                    e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
                                  }}
                                  className={cn(
                                    'precision-row-header flex items-center justify-between gap-4 px-2.5 py-3.5 transition-colors duration-150',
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
                                    className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-4 text-start"
                                  >
                                    <div className="flex min-w-0 items-baseline gap-3.5">
                                      <span
                                        dir="ltr"
                                        className={cn(
                                          'truncate text-[14px] tracking-[-0.01em] text-foreground',
                                          isOpen ? 'font-semibold' : 'font-medium',
                                        )}
                                      >
                                        {nameParts.rest}
                                      </span>
                                      <span
                                        dir="ltr"
                                        className="hidden truncate text-xs text-muted-foreground sm:inline"
                                      >
                                        {model.bestFor}
                                      </span>
                                      {!entry.liveAvailable && (
                                        <span className="shrink-0 font-mono text-[10px] text-failed">
                                          {t.common.offline}
                                        </span>
                                      )}
                                    </div>

                                    <div
                                      dir="ltr"
                                      className="flex shrink-0 items-center gap-5 font-mono text-xs tabular-nums"
                                    >
                                      <span className="hidden w-16 text-right text-muted-foreground md:inline">
                                        {uniquePools.length}{' '}
                                        {uniquePools.length === 1 ? 'pool' : 'pools'}
                                      </span>
                                      <span className="w-10 text-right text-secondary-foreground">
                                        {ctxLabel}
                                      </span>
                                      <span className="w-14 text-right text-muted-foreground">
                                        {model.typicalTokPerSec} t/s
                                      </span>
                                    </div>
                                  </button>

                                  {/* Fixed-width hover-only Get Key slot (empty when open -> zero duplicate buttons & straight columns!) */}
                                  <div className="flex shrink-0 items-center gap-3">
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
                                    <button
                                      type="button"
                                      aria-label={
                                        isOpen
                                          ? `Collapse ${model.name}`
                                          : `Expand ${model.name}`
                                      }
                                      onClick={() => {
                                        setActiveModelId(model.id);
                                        setExpandedId((prev) =>
                                          prev === model.id ? null : model.id,
                                        );
                                        setCodeOpenFor(null);
                                      }}
                                      className="inline-flex size-5 cursor-pointer items-center justify-center"
                                    >
                                      <ChevronDown
                                        aria-hidden="true"
                                        className={cn(
                                          'size-3.5 transition-transform duration-200',
                                          isOpen ? 'text-verified' : 'text-muted-foreground',
                                        )}
                                        style={{
                                          transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                                        }}
                                      />
                                    </button>
                                  </div>
                                </div>

                                {/* 3C · Inline Ledger Expansion (ZERO Gray Card Box — Direct on Pure Canvas) */}
                                <AnimatePresence initial={false}>
                                  {isOpen && (
                                    <motion.div
                                      key={`${model.id}-ledger`}
                                      initial={
                                        reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                                      }
                                      animate={{
                                        height: 'auto',
                                        opacity: 1,
                                        transition: {
                                          duration: reduceMotion ? 0.08 : 0.24,
                                          ease: EASE_OUT,
                                        },
                                      }}
                                      exit={
                                        reduceMotion
                                          ? { opacity: 0, transition: { duration: 0.06 } }
                                          : {
                                              height: 0,
                                              opacity: 0,
                                              transition: { duration: 0.17, ease: EASE_OUT },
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
                                            <div className="text-muted-foreground">Authenticity</div>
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
                                                    : checkState?.status === 'error' ||
                                                        !entry.liveAvailable
                                                      ? 'text-failed'
                                                      : 'text-foreground',
                                                )}
                                              >
                                                {checkState?.status === 'checking'
                                                  ? 'Checking Ed25519...'
                                                  : checkState?.status === 'verified'
                                                    ? `Matched · ${checkState.durationMs} ms`
                                                    : checkState?.status === 'error'
                                                      ? checkState.error
                                                      : !entry.liveAvailable
                                                        ? 'Upstream offline'
                                                        : 'Exact original weights'}
                                              </span>
                                            </div>
                                            <div className="flex items-center gap-3.5 pt-0.5">
                                              <button
                                                type="button"
                                                onClick={() => void handleRunLiveCheck(entry)}
                                                className="cursor-pointer text-secondary-foreground underline underline-offset-4 hover:text-foreground instrument-press"
                                              >
                                                {checkState?.status === 'verified'
                                                  ? 'Run again'
                                                  : 'Check live'}
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  openProofForModel(
                                                    model.id,
                                                    checkState?.receipt,
                                                  )
                                                }
                                                className="cursor-pointer text-muted-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
                                              >
                                                Signed receipt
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
                                            className="space-y-1.5 md:col-span-4 md:border-s md:border-border md:ps-5"
                                          >
                                            <div className="text-muted-foreground">
                                              Auto-failover pools
                                            </div>
                                            <div className="font-medium text-foreground">
                                              {uniquePools.join('  →  ')}
                                            </div>
                                            <button
                                              type="button"
                                              dir="ltr"
                                              onClick={() => copyText(model.id, `slug:${model.id}`)}
                                              className={cn(
                                                'inline-flex max-w-full cursor-pointer items-center gap-1.5 pt-0.5 font-mono hover:underline underline-offset-4 instrument-press',
                                                slugCopied
                                                  ? 'text-verified'
                                                  : 'text-secondary-foreground hover:text-foreground',
                                              )}
                                            >
                                              <span className="truncate">
                                                {slugCopied ? 'Copied model ID' : model.id}
                                              </span>
                                              {slugCopied ? (
                                                <Check className="size-3 shrink-0" />
                                              ) : (
                                                <Copy className="size-3 shrink-0 opacity-70" />
                                              )}
                                            </button>
                                          </motion.div>

                                          {/* Col 3: Clean Actions (Beat 2: 65ms) */}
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
                                            className="flex flex-wrap items-center gap-4 md:col-span-4 md:justify-end"
                                          >
                                            <button
                                              type="button"
                                              disabled={!isPinned && pinnedIds.length >= MAX_PINNED}
                                              onClick={() => {
                                                if (isPinned) {
                                                  setCompareOpen(true);
                                                } else {
                                                  togglePin(model.id);
                                                }
                                              }}
                                              className={cn(
                                                'cursor-pointer font-medium hover:underline underline-offset-4 disabled:cursor-not-allowed disabled:opacity-40 instrument-press',
                                                isPinned
                                                  ? 'text-verified'
                                                  : 'text-muted-foreground hover:text-foreground',
                                              )}
                                            >
                                              {isPinned ? `${t.home.compare} ✓` : t.home.compare}
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setCodeOpenFor((prev) =>
                                                  prev === model.id ? null : model.id,
                                                )
                                              }
                                              className={cn(
                                                'cursor-pointer font-medium hover:underline underline-offset-4 instrument-press',
                                                isCodeOpen
                                                  ? 'text-foreground'
                                                  : 'text-secondary-foreground hover:text-foreground',
                                              )}
                                            >
                                              {isCodeOpen ? 'Hide code' : 'View code'}
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => openKeyModal(model.id)}
                                              className="cta-glint inline-flex h-9 cursor-pointer items-center rounded-full bg-primary px-4 font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                                            >
                                              Get API Key
                                            </button>
                                          </motion.div>
                                        </div>

                                        {/* Optional Universal Code Drawer (Any App / Python / JS / cURL) */}
                                        <AnimatePresence initial={false}>
                                          {isCodeOpen && (
                                            <motion.div
                                              key={`${model.id}-code`}
                                              initial={
                                                reduceMotion
                                                  ? { opacity: 0 }
                                                  : { height: 0, opacity: 0 }
                                              }
                                              animate={{
                                                height: 'auto',
                                                opacity: 1,
                                                transition: {
                                                  duration: reduceMotion ? 0.08 : 0.2,
                                                  ease: EASE_OUT,
                                                },
                                              }}
                                              exit={
                                                reduceMotion
                                                  ? { opacity: 0, transition: { duration: 0.06 } }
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
                                                <div className="mb-2.5 flex items-center justify-between gap-2">
                                                  <div className="flex items-center gap-4">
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
                                                  </div>
                                                  <button
                                                    type="button"
                                                    onClick={() =>
                                                      copyText(snippet, `code:${model.id}`)
                                                    }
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

                                                <pre
                                                  dir="ltr"
                                                  className="overflow-x-auto rounded-lg border border-border bg-inset px-4 py-3 font-mono text-xs leading-relaxed text-secondary-foreground"
                                                >
                                                  <HighlightedCode code={snippet} />
                                                </pre>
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
                          })}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.section>
              );
            })}

            {/* Clean Specialist Models Hairline Toggle (keeps initial list focused while exposing all 33 models) */}
            {isDefaultUnfilteredView && extraModels.length > 0 && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={() => setShowAllModels((prev) => !prev)}
                  className="inline-flex cursor-pointer items-center gap-2 border-b border-transparent pb-1 text-xs font-medium text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
                >
                  <span>
                    {showAllModels
                      ? t.home.hideSpecialist
                      : `${t.home.showSpecialist} (${extraModels.length})`}
                  </span>
                  <ChevronDown
                    aria-hidden="true"
                    className="size-3.5 transition-transform duration-200"
                    style={{ transform: showAllModels ? 'rotate(180deg)' : 'rotate(0deg)' }}
                  />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* On-Demand Compare Drawer (Lazy-loaded ONLY when user opens compare) */}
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
