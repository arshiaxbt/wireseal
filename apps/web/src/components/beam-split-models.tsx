'use client';

import * as React from 'react';
import type { ModelCategory } from '@wireseal/shared';
import { useWireseal } from './app-providers';
import { TrustRing } from './trust-ring';
import { SealVisualizer, type LiveSealResult } from './seal-visualizer';
import {
  cn,
  formatContextLength,
  formatModalitiesCompact,
  formatModelMaker,
  getPublicApiHostDisplay,
} from '@/lib/utils';

type CategoryFilter = 'all' | ModelCategory;

const CATEGORIES: readonly { readonly id: CategoryFilter; readonly label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'reasoning', label: 'Reasoning' },
  { id: 'coding', label: 'Coding' },
  { id: 'vision', label: 'Vision' },
  { id: 'fast', label: 'Fast' },
];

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
  const [verifiedResults, setVerifiedResults] = React.useState<Record<string, LiveSealResult>>({});

  // Real measured width/offset spring pill refs
  const catWrapRef = React.useRef<HTMLDivElement | null>(null);
  const catButtonRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  const [pillStyle, setPillStyle] = React.useState<{ left: number; width: number; ready: boolean }>({
    left: 4,
    width: 40,
    ready: false,
  });

  const allModels = directory.models;
  const filteredModels = React.useMemo(() => {
    if (category === 'all') return allModels;
    return allModels.filter((entry) => entry.model.category === category);
  }, [allModels, category]);

  const activeIndex = React.useMemo(() => {
    const idx = filteredModels.findIndex((e) => e.model.id === activeModelId);
    return idx >= 0 ? idx : 0;
  }, [filteredModels, activeModelId]);

  const selectedEntry = filteredModels[activeIndex] ?? filteredModels[0] ?? allModels[0];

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

  // Keyboard shortcuts on `/`: ArrowUp / ArrowDown navigate models, Enter opens Get Key modal
  React.useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (paletteOpen || keyModalModel || proofTarget) return;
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
      if (filteredModels.length === 0) return;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const nextIdx = (activeIndex + 1) % filteredModels.length;
        const next = filteredModels[nextIdx];
        if (next) setActiveModelId(next.model.id);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        const prevIdx = (activeIndex - 1 + filteredModels.length) % filteredModels.length;
        const prev = filteredModels[prevIdx];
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
    activeIndex,
    filteredModels,
    keyModalModel,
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

  if (!selectedEntry) return null;

  const dark = theme === 'dark';
  const activeLiveResult = verifiedResults[selectedEntry.model.id] ?? null;
  const apiHostDisplay = `${getPublicApiHostDisplay()}/v1`;

  return (
    <div className="grid min-h-full grid-cols-1 lg:grid-cols-12">
      {/* LEFT SPLIT (~58%): Ultra-Clean Scannable Model Comparison */}
      <section className="flex flex-col justify-between gap-5 border-b border-border p-5 sm:p-7 lg:col-span-7 lg:border-b-0 lg:border-r">
        <div className="space-y-5">
          {/* Header + Spring-Sliding Category Filter */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                Curated Free Models
              </h1>
              <p className="mt-0.5 text-xs text-muted-foreground">
                All verified genuine · zero silent swaps.
              </p>
            </div>

            <div
              ref={catWrapRef}
              role="tablist"
              aria-label="Filter models by category"
              className="relative inline-flex items-center rounded-xl border border-border bg-surface p-1 backdrop-blur-md"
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
                      'relative z-10 cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-150',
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

          {/* Scannable Magnetic Cursor-Spotlight Model Rows (All 12 Dec-2026 Models) */}
          <div role="listbox" aria-label="Verified free models" className="space-y-2">
            {filteredModels.map((entry) => {
              const isSelected = entry.model.id === selectedEntry.model.id;
              const capabilityPct = Math.round(
                (entry.model.scores.reasoning + entry.model.scores.coding) / 2,
              );
              const ctxLabel = formatContextLength(entry.model.contextLength);
              const speedTps = entry.model.typicalTokPerSec;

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
                    'spot-row flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-4 py-3',
                    isSelected
                      ? dark
                        ? 'border-white bg-white text-[#08090C] shadow-[0_8px_28px_rgba(255,255,255,0.08)]'
                        : 'border-[#111216] bg-[#111216] text-white shadow-md'
                      : 'border-border bg-surface text-foreground backdrop-blur-xl hover:border-border-strong',
                  )}
                >
                  {/* Left: Emerald dot + Name + subtle BYOK micro-tag + bestFor */}
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-verified"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-semibold">{entry.model.name}</span>
                        {entry.model.accessMode === 'free-byok' && (
                          <span
                            className={cn(
                              'shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-medium uppercase leading-none tracking-wide',
                              isSelected
                                ? dark
                                  ? 'bg-black/10 text-black/75'
                                  : 'bg-white/15 text-white/80'
                                : 'border border-border bg-inset text-muted-foreground',
                            )}
                          >
                            BYOK
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[11px] opacity-60">{entry.model.bestFor}</div>
                    </div>
                  </div>

                  {/* Inline Visual Capability Spark-Bar (xl+) */}
                  <div className="hidden shrink-0 items-center gap-2 xl:flex" aria-hidden="true">
                    <div
                      className={cn(
                        'h-1 w-14 overflow-hidden rounded-full',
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
                          isSelected
                            ? 'bg-emerald-500'
                            : dark
                              ? 'bg-white/60'
                              : 'bg-black/60',
                        )}
                        style={{ width: `${capabilityPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Right: Context, Speed, 1-click Get Key */}
                  <div className="flex shrink-0 items-center gap-3.5 font-mono text-xs tabular-nums sm:gap-4">
                    <span className="opacity-70">{ctxLabel}</span>
                    <span className="hidden w-14 text-right opacity-70 sm:inline">
                      {speedTps} t/s
                    </span>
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
            })}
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

      {/* RIGHT SPLIT (~42%): Live Animated Seal Visualizer + Short Specs + Get Key */}
      <section className="flex flex-col justify-between gap-5 p-5 sm:p-7 lg:sticky lg:top-0 lg:col-span-5 lg:h-dvh lg:overflow-y-auto">
        <div className="space-y-5">
          {/* Selected Model Header + Animated SVG Radial Trust Ring */}
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="truncate text-xs text-muted-foreground">
                {formatModelMaker(selectedEntry.model)} · {selectedEntry.model.bestFor}
                {selectedEntry.model.accessMode === 'free-byok' ? ' · Free BYOK' : ''}
              </div>
              <h2 className="mt-0.5 truncate text-2xl font-semibold tracking-tight text-foreground">
                {selectedEntry.model.name}
              </h2>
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

        {/* Prominent Get Free API Key CTA */}
        <button
          type="button"
          onClick={() => openKeyModal(selectedEntry.model.id)}
          className="w-full cursor-pointer rounded-xl bg-primary py-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
        >
          Get Free API Key for {selectedEntry.model.name} →
        </button>
      </section>
    </div>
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
