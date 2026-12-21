'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowUpRight, KeyRound, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { useWireseal } from './app-providers';
import { TrustRing } from './trust-ring';
import { Badge } from './ui/badge';
import { BrandIcon, getModelBrandKey } from './brand-icon';
import { EASE_OUT } from '@/lib/motion';
import {
  cn,
  formatContextLength,
  formatModalitiesLabel,
  formatModelMaker,
  formatModelPrimaryAccessBadge,
  formatProviderShort,
} from '@/lib/utils';

export interface CompareDrawerProps {
  readonly open: boolean;
  readonly pinnedEntries: readonly EnrichedModelEntry[];
  readonly onClose: () => void;
  readonly onRemovePin: (modelId: string) => void;
  readonly onClearPins: () => void;
  readonly onAddPin: (modelId: string) => void;
}

export function CompareDrawer({
  open,
  pinnedEntries,
  onClose,
  onRemovePin,
  onClearPins,
  onAddPin,
}: CompareDrawerProps) {
  const { directory, openKeyModal, openProofForModel } = useWireseal();
  const reduceMotion = useReducedMotion();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  React.useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const maxContext = React.useMemo(
    () => Math.max(0, ...pinnedEntries.map((e) => e.model.contextLength)),
    [pinnedEntries],
  );
  const maxSpeed = React.useMemo(
    () => Math.max(0, ...pinnedEntries.map((e) => e.model.typicalTokPerSec)),
    [pinnedEntries],
  );

  // Quick-add flagship suggestions when fewer than 3 models are pinned
  const quickAddCandidates = React.useMemo(() => {
    const pinnedSet = new Set(pinnedEntries.map((e) => e.model.id));
    return directory.models
      .filter((e) => e.model.isFlagship && !pinnedSet.has(e.model.id))
      .slice(0, 4);
  }, [directory.models, pinnedEntries]);

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          key="compare-drawer-dialog"
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-labelledby="compare-drawer-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{
              opacity: 1,
              transition: { duration: reduceMotion ? 0.08 : 0.16, ease: EASE_OUT },
            }}
            exit={{
              opacity: 0,
              transition: { duration: reduceMotion ? 0.06 : 0.13, ease: EASE_OUT },
            }}
            onClick={onClose}
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
          />

          <motion.aside
            initial={reduceMotion ? { opacity: 0 } : { transform: 'translateX(100%)' }}
            animate={
              reduceMotion
                ? { opacity: 1, transition: { duration: 0.1, ease: EASE_OUT } }
                : {
                    transform: 'translateX(0%)',
                    transition: { duration: 0.22, ease: EASE_OUT },
                  }
            }
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.08, ease: EASE_OUT } }
                : {
                    transform: 'translateX(100%)',
                    transition: { duration: 0.17, ease: EASE_OUT },
                  }
            }
            className="relative z-10 flex h-full w-full max-w-4xl flex-col border-s border-border-strong bg-surface-solid text-foreground shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
              <div>
                <h2 id="compare-drawer-title" className="text-sm font-semibold tracking-tight">
                  Side-by-Side Model Compare ({pinnedEntries.length}/3)
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Compare context, throughput, scores, modalities, free routes, and Ed25519 proof.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {pinnedEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearPins}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 text-[11px] font-medium text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
                  >
                    <Trash2 className="size-3" />
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close compare drawer"
                  className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-border text-muted-foreground hover:border-border-strong hover:bg-surface-hover hover:text-foreground instrument-press"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5">
              {pinnedEntries.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-4 rounded-2xl border border-border bg-surface px-6 py-12 text-center">
                  <p className="text-sm font-medium text-foreground">
                    Pin up to 3 models to compare side by side.
                  </p>
                  <p className="max-w-sm text-xs text-muted-foreground">
                    Click the <span className="font-mono text-foreground">+</span> icon on any row,
                    or add a frontier flagship below.
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {quickAddCandidates.map((cand) => (
                      <button
                        key={cand.model.id}
                        type="button"
                        onClick={() => onAddPin(cand.model.id)}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-border-strong bg-inset px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-hover instrument-press"
                      >
                        <Plus className="size-3 text-verified" />
                        {cand.model.name}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-5">
                  <div
                    className={cn(
                      'grid gap-4',
                      pinnedEntries.length === 1
                        ? 'grid-cols-1 max-w-md'
                        : pinnedEntries.length === 2
                          ? 'grid-cols-1 md:grid-cols-2'
                          : 'grid-cols-1 md:grid-cols-3',
                    )}
                  >
                    {pinnedEntries.map((entry) => {
                      const isTopContext =
                        pinnedEntries.length > 1 && entry.model.contextLength === maxContext;
                      const isTopSpeed =
                        pinnedEntries.length > 1 && entry.model.typicalTokPerSec === maxSpeed;

                      return (
                        <div
                          key={entry.model.id}
                          className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-surface p-4 backdrop-blur-xl"
                        >
                          <div className="space-y-4">
                            {/* Column Header */}
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex min-w-0 items-start gap-2.5">
                                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-inset text-foreground">
                                  <BrandIcon
                                    brandKey={getModelBrandKey(entry.model)}
                                    size={15}
                                  />
                                </div>
                                <div className="min-w-0">
                                  <div className="truncate text-[11px] text-muted-foreground">
                                    {formatModelMaker(entry.model)} · {entry.model.bestFor}
                                  </div>
                                  <h3 className="mt-0.5 truncate text-sm font-semibold text-foreground">
                                    {entry.model.name}
                                  </h3>
                                  <div
                                    dir="ltr"
                                    className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground"
                                  >
                                    {entry.model.id}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => onRemovePin(entry.model.id)}
                                aria-label={`Remove ${entry.model.name} from compare`}
                                className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                              >
                                <X className="size-3.5" />
                              </button>
                            </div>

                            {/* Context & Speed Key Metrics */}
                            <div className="grid grid-cols-2 gap-2">
                              <div className="rounded-xl border border-border bg-inset p-2.5">
                                <div className="text-[10px] text-muted-foreground">Context</div>
                                <div
                                  className={cn(
                                    'mt-0.5 font-mono text-sm font-semibold tabular-nums',
                                    isTopContext ? 'text-verified' : 'text-foreground',
                                  )}
                                >
                                  {formatContextLength(entry.model.contextLength)}
                                </div>
                                <div className="font-mono text-[10px] text-muted-foreground tabular-nums">
                                  Out {formatContextLength(entry.model.maxOutputTokens)}
                                </div>
                              </div>

                              <div className="rounded-xl border border-border bg-inset p-2.5">
                                <div className="text-[10px] text-muted-foreground">Speed</div>
                                <div
                                  className={cn(
                                    'mt-0.5 font-mono text-sm font-semibold tabular-nums',
                                    isTopSpeed ? 'text-verified' : 'text-foreground',
                                  )}
                                >
                                  {entry.model.typicalTokPerSec} t/s
                                </div>
                                <div className="font-mono text-[10px] text-muted-foreground tabular-nums">
                                  {entry.snapshot.medianTtftMs ?? 160}ms TTFT
                                </div>
                              </div>
                            </div>

                            {/* Score Bars */}
                            <div className="space-y-2.5">
                              <CompareBar label="Reasoning" value={entry.model.scores.reasoning} />
                              <CompareBar label="Coding" value={entry.model.scores.coding} />
                              <CompareBar label="Speed" value={entry.model.scores.speed} />
                            </div>

                            {/* Modalities */}
                            <div className="space-y-1">
                              <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                                Modalities
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge variant="neutral">
                                  {formatModalitiesLabel(entry.model)}
                                </Badge>
                                {entry.model.supportsTools && (
                                  <Badge variant="outline">Tool Calls</Badge>
                                )}
                              </div>
                            </div>

                            {/* Free Access Providers */}
                            <div className="space-y-1.5">
                              <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                                Free Access Providers
                              </div>
                              <div className="text-[11px] font-medium text-foreground">
                                {formatModelPrimaryAccessBadge(entry.model)}
                              </div>
                              <div className="flex flex-wrap gap-1">
                                {entry.model.routes.map((route) => (
                                  <Badge
                                    key={`${entry.model.id}-${route.provider}`}
                                    variant={route.privacyPolicy === 'zdr' ? 'verified' : 'neutral'}
                                    className="font-mono text-[10px]"
                                  >
                                    {formatProviderShort(route.provider)}
                                  </Badge>
                                ))}
                              </div>
                            </div>

                            {/* Ed25519 Proof Summary */}
                            <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-inset px-3 py-2">
                              <div className="flex items-center gap-2">
                                <TrustRing
                                  score={entry.snapshot.trustScore.total}
                                  subLabel={`${entry.snapshot.trustScore.total}`}
                                  className="size-9"
                                />
                                <div>
                                  <div className="flex items-center gap-1 text-[11px] font-medium text-verified">
                                    <ShieldCheck className="size-3" />
                                    Ed25519 Sealed
                                  </div>
                                  <div className="font-mono text-[10px] text-muted-foreground">
                                    {entry.telemetry.probeTrack === 'track-a-logprob'
                                      ? 'Track A · Logprob'
                                      : 'Track B · Behavioral'}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  openProofForModel(entry.model.id);
                                }}
                                className="inline-flex cursor-pointer items-center gap-0.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                              >
                                Proof
                                <ArrowUpRight className="size-3" />
                              </button>
                            </div>
                          </div>

                          {/* 1-Click Get API Key */}
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              openKeyModal(entry.model.id);
                            }}
                            className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                          >
                            <KeyRound className="size-3.5" />
                            Get API Key
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* Quick-Add bar if < 3 models pinned */}
                  {pinnedEntries.length < 3 && quickAddCandidates.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-inset px-3.5 py-2.5 text-xs">
                      <span className="text-[11px] text-muted-foreground">
                        Add to compare ({3 - pinnedEntries.length} slot
                        {3 - pinnedEntries.length === 1 ? '' : 's'} left):
                      </span>
                      {quickAddCandidates.slice(0, 3).map((cand) => (
                        <button
                          key={cand.model.id}
                          type="button"
                          onClick={() => onAddPin(cand.model.id)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border bg-surface px-2 py-1 text-[11px] font-medium text-foreground hover:border-border-strong instrument-press"
                        >
                          <Plus className="size-3 text-verified" />
                          {cand.model.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function CompareBar({
  label,
  value,
}: {
  readonly label: string;
  readonly value: number;
}) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[11px]">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono font-medium text-foreground tabular-nums">{clamped}/100</span>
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
