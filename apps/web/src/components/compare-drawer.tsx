'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { MinimalDisclosure } from '@/components/minimal-disclosure';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowUpRight, Check, KeyRound, Link2, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { getLiveModelRoutes, toOfflineProviderSet } from '@/lib/live-availability';
import { useWireseal } from './app-providers';
import { WiresealLogo } from './wireseal-logo';
import { BrandIcon, getModelBrandKey } from './brand-icon';

const BADGE_BASE =
  'inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-medium leading-none whitespace-nowrap';
const BADGE_VARIANTS = {
  neutral: 'border-border bg-surface text-secondary-foreground',
  outline: 'border-border bg-transparent text-muted-foreground',
  verified: 'border-verified-border bg-verified-bg text-verified',
  degraded: 'border-degraded-border bg-degraded-bg text-degraded',
  failed: 'border-failed-border bg-failed-bg text-failed',
} as const;
import { EASE_OUT, drawerMotion, fadeMotion } from '@/lib/motion';
import { useClipboardFeedback } from '@/hooks/use-clipboard-feedback';
import { formatMessage } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';
import { cn, formatContextLength, formatModalitiesLabel, formatModelMaker } from '@/lib/utils';
import { formatProviderShort } from '@/lib/catalog-utils';

export interface CompareDrawerProps {
  readonly open: boolean;
  readonly pinnedEntries: readonly EnrichedModelEntry[];
  readonly onClose: () => void;
  readonly onRemovePin: (modelId: string) => void;
  readonly onClearPins: () => void;
  readonly onAddPin: (modelId: string) => void;
}

const MAX_PINNED = 3;

function resolveModelSpeed(entry: EnrichedModelEntry): {
  readonly tokPerSec: number;
  readonly measured: boolean;
} {
  const measured = entry.passive.p50TokPerSec !== null;
  const tokPerSec = Math.round(entry.passive.p50TokPerSec ?? entry.model.typicalTokPerSec);
  return { tokPerSec, measured };
}

export function CompareDrawer(props: CompareDrawerProps) {
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => {
    setMounted(true);
  }, []);

  return mounted ? createPortal(<CompareDrawerContent {...props} />, document.body) : null;
}

export function CompareDrawerContent({
  open,
  pinnedEntries,
  onClose,
  onRemovePin,
  onClearPins,
  onAddPin,
}: CompareDrawerProps) {
  const {
    directory,
    theme,
    openKeyModal,
    openProofForModel,
    paletteOpen,
    keyModalOpen,
    proofTargetOpen,
    calculatorOpen,
  } = useWireseal();
  const { t, dir, isRtl, locale } = useI18n();
  const copy = t.compareDrawer;
  const categories = {
    reasoning: t.home.categoryReasoning,
    coding: t.home.categoryCoding,
    vision: t.home.categoryVision,
    fast: t.home.categoryFast,
  };
  const privacyHints = {
    zdr: copy.zdrHint,
    'upstream-logs-no-train': copy.logsHint,
    'upstream-trains': copy.trainsHint,
  };
  const slots = MAX_PINNED - pinnedEntries.length;
  const reduceMotion = useReducedMotion();
  const drawerRef = React.useRef<HTMLElement | null>(null);
  const { status: copyStatus, copy: copyLink } = useClipboardFeedback(
    pinnedEntries.map((e) => e.model.id).join(','),
  );
  const linkCopied = copyStatus === 'copied';

  useDialogFocusTrap(drawerRef, open);

  React.useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (paletteOpen || keyModalOpen || proofTargetOpen || calculatorOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, paletteOpen, keyModalOpen, proofTargetOpen, calculatorOpen]);

  const maxContext = React.useMemo(
    () => Math.max(0, ...pinnedEntries.map((e) => e.model.contextLength)),
    [pinnedEntries],
  );
  const maxSpeed = React.useMemo(
    () => Math.max(0, ...pinnedEntries.map((e) => resolveModelSpeed(e).tokPerSec)),
    [pinnedEntries],
  );

  const offlineProviderSet = React.useMemo(
    () => toOfflineProviderSet(directory.offlineProviders),
    [directory.offlineProviders],
  );

  const liveCompareModels = React.useMemo(
    () => directory.models.filter((e) => e.liveAvailable !== false && e.healthState !== 'pruned'),
    [directory.models],
  );

  // Quick-add flagship suggestions when fewer than 3 models are pinned
  const quickAddCandidates = React.useMemo(() => {
    const pinnedSet = new Set(pinnedEntries.map((e) => e.model.id));
    return liveCompareModels
      .filter((e) => e.model.isFlagship && !pinnedSet.has(e.model.id))
      .slice(0, 4);
  }, [liveCompareModels, pinnedEntries]);

  async function handleCopyCompareLink() {
    if (typeof window === 'undefined' || pinnedEntries.length === 0) return;
    const ids = pinnedEntries.map((e) => encodeURIComponent(e.model.id)).join(',');
    const path = localizePath(`/models?compare=${ids}`, locale);
    await copyLink(window.location.origin + path);
  }

  return (
    <AnimatePresence>
      {open && (
        <div
          key="compare-drawer-dialog"
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          dir={dir}
          aria-modal="true"
          aria-labelledby="compare-drawer-title"
        >
          <motion.div
            {...fadeMotion(reduceMotion, 0.16, 0.11)}
            onClick={onClose}
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
          />

          <motion.aside
            ref={drawerRef}
            {...drawerMotion(reduceMotion, isRtl)}
            className="relative z-10 flex h-full w-full max-w-4xl flex-col border-s border-border-strong bg-surface-solid text-foreground shadow-2xl"
          >
            {/* Header */}
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4 sm:items-center">
              <div className="min-w-0 flex-1 basis-64">
                <h2 id="compare-drawer-title" className="text-sm font-semibold tracking-tight">
                  {copy.title}{' '}
                  <bdi dir="ltr">
                    ({pinnedEntries.length}/{MAX_PINNED})
                  </bdi>
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">{copy.description}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {pinnedEntries.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleCopyCompareLink()}
                      className={cn(
                        'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[11px] font-medium instrument-press',
                        linkCopied
                          ? 'border-verified-border bg-verified-bg text-verified'
                          : 'border-border-strong bg-inset text-foreground hover:bg-surface-hover',
                      )}
                    >
                      {linkCopied ? (
                        <>
                          <Check className="size-3 shrink-0" />
                          <span>{t.common.copied}</span>
                        </>
                      ) : (
                        <>
                          <Link2 className="size-3 shrink-0" />
                          <span className="sm:hidden">{copy.copyLink}</span>
                          <span className="hidden sm:inline">{copy.copyCompareLink}</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={onClearPins}
                      className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-border px-2.5 text-[11px] font-medium text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
                    >
                      <Trash2 className="size-3 shrink-0" />
                      {copy.clear}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={copy.close}
                  className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-border text-muted-foreground hover:border-border-strong hover:bg-surface-hover hover:text-foreground instrument-press"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 space-y-5 overflow-y-auto p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
              <AnimatePresence mode="wait" initial={false}>
                {pinnedEntries.length === 0 ? (
                  <motion.div
                    key="compare-empty"
                    initial={
                      reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(6px)' }
                    }
                    animate={{
                      opacity: 1,
                      transform: 'translateY(0px)',
                      transition: { duration: reduceMotion ? 0.08 : 0.18, ease: EASE_OUT },
                    }}
                    exit={
                      reduceMotion
                        ? { opacity: 0, transition: { duration: 0.06 } }
                        : {
                            opacity: 0,
                            transform: 'translateY(-4px)',
                            transition: { duration: 0.12, ease: EASE_OUT },
                          }
                    }
                    className="flex flex-col items-center justify-center gap-4 rounded-2xl border border-border bg-surface px-6 py-10 text-center"
                  >
                    <p className="text-sm font-medium text-foreground">
                      {formatMessage(copy.empty, { max: MAX_PINNED })}
                    </p>
                    <p className="max-w-sm text-xs text-muted-foreground">{copy.instructions}</p>
                    <div className="flex flex-wrap justify-center gap-2">
                      {quickAddCandidates.map((cand) => (
                        <button
                          key={cand.model.id}
                          type="button"
                          onClick={() => onAddPin(cand.model.id)}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-border-strong bg-inset px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-hover instrument-press"
                        >
                          <Plus className="size-3 text-verified" />
                          <bdi dir="ltr">{cand.model.name}</bdi>
                        </button>
                      ))}
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key="compare-grid"
                    initial={
                      reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(6px)' }
                    }
                    animate={{
                      opacity: 1,
                      transform: 'translateY(0px)',
                      transition: { duration: reduceMotion ? 0.08 : 0.18, ease: EASE_OUT },
                    }}
                    exit={
                      reduceMotion
                        ? { opacity: 0, transition: { duration: 0.06 } }
                        : {
                            opacity: 0,
                            transform: 'translateY(-4px)',
                            transition: { duration: 0.12, ease: EASE_OUT },
                          }
                    }
                    className="space-y-4"
                  >
                    <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
                      <table className="w-full min-w-[540px] border-collapse text-xs">
                        <thead className="sticky top-0 z-10 border-b border-border bg-surface-solid/95 backdrop-blur-sm">
                          <tr>
                            <th
                              scope="col"
                              className="sticky start-0 z-20 w-32 bg-surface-solid px-3.5 py-3 text-start text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground"
                            >
                              Spec
                            </th>
                            {pinnedEntries.map((entry) => (
                              <motion.th
                                {...fadeMotion(reduceMotion)}
                                key={entry.model.id}
                                scope="col"
                                className="min-w-[180px] border-s border-border/70 px-3.5 py-3 text-start align-top font-normal"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex min-w-0 items-start gap-2">
                                    <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-border bg-inset text-foreground">
                                      <BrandIcon
                                        brandKey={getModelBrandKey(entry.model)}
                                        size={14}
                                      />
                                    </div>
                                    <div className="min-w-0">
                                      <div className="truncate text-[10.5px] text-muted-foreground">
                                        <bdi dir="ltr">{formatModelMaker(entry.model)}</bdi> ·{' '}
                                        {locale === 'en'
                                          ? entry.model.bestFor
                                          : categories[entry.model.category]}
                                      </div>
                                      <h3
                                        dir="ltr"
                                        className="mt-0.5 truncate text-[13px] font-semibold text-foreground rtl:text-right"
                                      >
                                        {entry.model.name}
                                      </h3>
                                      <div
                                        dir="ltr"
                                        className="truncate font-mono text-[10px] text-muted-foreground rtl:text-right"
                                      >
                                        {entry.model.id}
                                      </div>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => onRemovePin(entry.model.id)}
                                    aria-label={formatMessage(copy.remove, {
                                      model: entry.model.name,
                                    })}
                                    className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground instrument-press"
                                  >
                                    <X className="size-3.5" />
                                  </button>
                                </div>
                              </motion.th>
                            ))}
                          </tr>
                        </thead>

                        <tbody className="divide-y divide-border/75">
                          <tr>
                            <th
                              scope="row"
                              className="sticky start-0 z-10 bg-surface px-3.5 py-3 text-start text-[11px] font-medium text-muted-foreground"
                            >
                              {t.home.context}
                            </th>
                            {pinnedEntries.map((entry) => {
                              const isTopContext =
                                pinnedEntries.length > 1 &&
                                entry.model.contextLength === maxContext;
                              return (
                                <motion.td
                                  {...fadeMotion(reduceMotion)}
                                  key={entry.model.id}
                                  className="border-s border-border/70 px-3.5 py-3 align-top"
                                >
                                  <div
                                    className={cn(
                                      'font-mono text-sm font-semibold tabular-nums',
                                      isTopContext ? 'text-verified' : 'text-foreground',
                                    )}
                                  >
                                    <bdi dir="ltr">
                                      {formatContextLength(entry.model.contextLength)}
                                    </bdi>
                                  </div>
                                  <div className="mt-0.5 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                                    {copy.output}{' '}
                                    <bdi dir="ltr">
                                      {formatContextLength(entry.model.maxOutputTokens)}
                                    </bdi>
                                  </div>
                                </motion.td>
                              );
                            })}
                          </tr>

                          <tr>
                            <th
                              scope="row"
                              className="sticky start-0 z-10 bg-surface px-3.5 py-3 text-start text-[11px] font-medium text-muted-foreground"
                            >
                              {t.home.speed}
                            </th>
                            {pinnedEntries.map((entry) => {
                              const speed = resolveModelSpeed(entry);
                              const isTopSpeed =
                                pinnedEntries.length > 1 && speed.tokPerSec === maxSpeed;
                              return (
                                <motion.td
                                  {...fadeMotion(reduceMotion)}
                                  key={entry.model.id}
                                  className="border-s border-border/70 px-3.5 py-3 align-top"
                                >
                                  <div
                                    className={cn(
                                      'font-mono text-sm font-semibold tabular-nums',
                                      isTopSpeed ? 'text-verified' : 'text-foreground',
                                    )}
                                  >
                                    <bdi dir="ltr">{speed.tokPerSec}</bdi>{' '}
                                    {t.common.tokensPerSecond}{' '}
                                    <span className="font-sans text-[10px] font-normal text-muted-foreground">
                                      {speed.measured ? 'measured' : 'est.'}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                                    {entry.passive.p50TtftMs !== null ? (
                                      <bdi dir="ltr">
                                        {Math.round(entry.passive.p50TtftMs)}ms p50 TTFT
                                      </bdi>
                                    ) : (
                                      copy.awaitingCalls
                                    )}
                                  </div>
                                </motion.td>
                              );
                            })}
                          </tr>

                          <tr>
                            <th
                              scope="row"
                              className="sticky start-0 z-10 bg-surface px-3.5 py-3 text-start text-[11px] font-medium text-muted-foreground"
                            >
                              {copy.modalities}
                            </th>
                            {pinnedEntries.map((entry) => (
                              <motion.td
                                {...fadeMotion(reduceMotion)}
                                key={entry.model.id}
                                className="border-s border-border/70 px-3.5 py-3 align-top"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className={cn(BADGE_BASE, 'text-[11px] whitespace-normal', BADGE_VARIANTS.neutral)}>
                                    {formatModalitiesLabel(entry.model, copy)}
                                  </span>
                                  {entry.model.supportsTools && (
                                    <span className={cn(BADGE_BASE, 'text-[11px]', BADGE_VARIANTS.outline)}>
                                      {copy.toolCalls}
                                    </span>
                                  )}
                                </div>
                              </motion.td>
                            ))}
                          </tr>

                          <tr>
                            <th
                              scope="row"
                              className="sticky start-0 z-10 bg-surface px-3.5 py-3 text-start text-[11px] font-medium text-muted-foreground"
                            >
                              {copy.providers}
                            </th>
                            {pinnedEntries.map((entry) => {
                              const liveRoutes = getLiveModelRoutes(entry, offlineProviderSet);
                              return (
                                <motion.td
                                  {...fadeMotion(reduceMotion)}
                                  key={entry.model.id}
                                  className="border-s border-border/70 px-3.5 py-3 align-top"
                                >
                                  <div className="flex flex-wrap gap-1">
                                    {liveRoutes.length === 0 ? (
                                      <span className={cn(BADGE_BASE, 'font-mono text-[10px]', BADGE_VARIANTS.failed)}>
                                        {copy.noRoutes}
                                      </span>
                                    ) : (
                                      liveRoutes.map((route) => {
                                        const tone =
                                          route.privacyPolicy === 'zdr'
                                            ? BADGE_VARIANTS.verified
                                            : route.privacyPolicy === 'upstream-logs-no-train'
                                              ? BADGE_VARIANTS.neutral
                                              : BADGE_VARIANTS.degraded;
                                        return (
                                          <span
                                            key={`${entry.model.id}-${route.provider}-${route.upstreamModelId}`}
                                            title={privacyHints[route.privacyPolicy]}
                                            className={cn(BADGE_BASE, 'font-mono text-[10px]', tone)}
                                          >
                                            <bdi dir="ltr">{formatProviderShort(route.provider)}</bdi>
                                          </span>
                                        );
                                      })
                                    )}
                                  </div>
                                </motion.td>
                              );
                            })}
                          </tr>

                          <tr>
                            <th
                              scope="row"
                              className="sticky start-0 z-10 bg-surface px-3.5 py-3 text-start text-[11px] font-medium text-muted-foreground"
                            >
                              {copy.proof}
                            </th>
                            {pinnedEntries.map((entry) => (
                              <motion.td
                                {...fadeMotion(reduceMotion)}
                                key={entry.model.id}
                                className="border-s border-border/70 px-3.5 py-3 align-top"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div
                                    className={cn(
                                      'flex items-center gap-1.5 text-[11px] font-medium',
                                      !entry.liveAvailable || entry.healthState === 'pruned'
                                        ? 'text-failed'
                                        : entry.verificationState === 'challenge-verified' ||
                                            entry.verificationState === 'traffic-observed'
                                          ? 'text-verified'
                                          : 'text-foreground',
                                    )}
                                  >
                                    <ShieldCheck className="size-3 shrink-0" />
                                    <span>
                                      {!entry.liveAvailable || entry.healthState === 'pruned'
                                        ? t.home.upstreamOffline
                                        : entry.verificationState === 'challenge-verified'
                                          ? t.status.challengeVerified
                                          : entry.verificationState === 'traffic-observed'
                                            ? t.status.trafficObserved
                                            : t.status.catalogLive}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      openProofForModel(entry.model.id);
                                    }}
                                    className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 text-[11px] font-medium text-muted-foreground hover:text-foreground instrument-press"
                                  >
                                    {copy.proof}
                                    <ArrowUpRight className="size-3 rtl:-scale-x-100" />
                                  </button>
                                </div>
                              </motion.td>
                            ))}
                          </tr>

                          <tr>
                            <th
                              scope="row"
                              className="sticky start-0 z-10 bg-surface px-3.5 py-3 text-start text-[11px] font-medium text-muted-foreground"
                            >
                              <WiresealLogo size={16} />
                            </th>
                            {pinnedEntries.map((entry) => (
                              <motion.td
                                {...fadeMotion(reduceMotion)}
                                key={entry.model.id}
                                className="border-s border-border/70 px-3.5 py-3"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    openKeyModal(entry.model.id);
                                  }}
                                  className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                                >
                                  <KeyRound className="size-3.5" />
                                  {t.home.getApiKey}
                                </button>
                              </motion.td>
                            ))}
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    {/* Quick-Add bar if < 3 models pinned */}
                    {pinnedEntries.length < MAX_PINNED && quickAddCandidates.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-inset px-3.5 py-2.5 text-xs">
                        <span className="text-[11px] text-muted-foreground">
                          {slots === 1 ? copy.oneSlot : formatMessage(copy.slots, { count: slots })}
                        </span>
                        {quickAddCandidates.slice(0, 3).map((cand) => (
                          <button
                            key={cand.model.id}
                            type="button"
                            onClick={() => onAddPin(cand.model.id)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border bg-surface px-2 py-1 text-[11px] font-medium text-foreground hover:border-border-strong instrument-press"
                          >
                            <Plus className="size-3 text-verified" />
                            <bdi dir="ltr">{cand.model.name}</bdi>
                          </button>
                        ))}
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Collapsible Speed vs. Quality Scatter Plot */}
              <MinimalDisclosure
                compact
                open={pinnedEntries.length === 0}
                className="group/plot rounded-2xl border border-border bg-inset"
                summaryClassName="flex cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 text-[11px] font-semibold text-foreground select-none [&::-webkit-details-marker]:hidden"
                title={
                  <>
                    <span>{copy.chartTitle}</span>
                  </>
                }
              >
                <div className="border-t border-border/70 p-3.5 pt-2.5">
                  <ParetoScatterPlot
                    allModels={liveCompareModels}
                    pinnedEntries={pinnedEntries}
                    dark={theme === 'dark'}
                    onTogglePin={(modelId) => {
                      if (pinnedEntries.some((e) => e.model.id === modelId)) {
                        onRemovePin(modelId);
                      } else if (pinnedEntries.length < MAX_PINNED) {
                        onAddPin(modelId);
                      }
                    }}
                  />
                </div>
              </MinimalDisclosure>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}

interface ScatterPoint {
  readonly entry: EnrichedModelEntry;
  readonly speed: number;
  readonly speedMeasured: boolean;
  readonly intelligence: number;
  readonly x: number;
  readonly y: number;
  readonly isPinned: boolean;
}

function ParetoScatterPlot({
  allModels,
  pinnedEntries,
  dark,
  onTogglePin,
}: {
  readonly allModels: readonly EnrichedModelEntry[];
  readonly pinnedEntries: readonly EnrichedModelEntry[];
  readonly dark: boolean;
  readonly onTogglePin: (modelId: string) => void;
}) {
  const { t, dir } = useI18n();
  const copy = t.compareDrawer;
  const [hoveredId, setHoveredId] = React.useState<string | null>(null);
  const [isMobileChart, setIsMobileChart] = React.useState(false);

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const sync = () => setIsMobileChart(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const pinnedSet = React.useMemo(
    () => new Set(pinnedEntries.map((e) => e.model.id)),
    [pinnedEntries],
  );

  // Responsive SVG coordinate box (crisp 12px font on <640px phones instead of tiny scaled text)
  const width = isMobileChart ? 420 : 760;
  const height = isMobileChart ? 190 : 210;
  const padL = isMobileChart ? 44 : 46;
  const padR = isMobileChart ? 18 : 24;
  const padT = 18;
  const padB = isMobileChart ? 38 : 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const axisFontSize = isMobileChart ? 12 : 10;
  const dotLabelFontSize = isMobileChart ? 11.5 : 10;

  const liveModels = React.useMemo(
    () => allModels.filter((m) => m.liveAvailable !== false && m.healthState !== 'pruned'),
    [allModels],
  );

  const { points, paretoPath, xTicks, yTicks } = React.useMemo(() => {
    if (liveModels.length === 0) {
      return { points: [] as ScatterPoint[], paretoPath: '', xTicks: [], yTicks: [] };
    }
    const resolveSpeed = (entry: EnrichedModelEntry) => {
      const info = resolveModelSpeed(entry);
      return { speed: Math.max(20, info.tokPerSec), measured: info.measured };
    };
    const speeds = liveModels.map((entry) => resolveSpeed(entry).speed);
    const minSpeed = Math.min(30, ...speeds);
    const maxSpeed = Math.max(550, ...speeds);
    const logMin = Math.log10(minSpeed);
    const logMax = Math.log10(maxSpeed);

    const intelValues = liveModels.map(
      (m) => (m.model.scores.reasoning + m.model.scores.coding) / 2,
    );
    const minIntel = Math.max(60, Math.floor(Math.min(...intelValues) / 5) * 5 - 3);
    const maxIntel = 100;

    const toX = (spd: number) =>
      padL + ((Math.log10(Math.max(minSpeed, spd)) - logMin) / (logMax - logMin)) * plotW;
    const toY = (intel: number) => padT + (1 - (intel - minIntel) / (maxIntel - minIntel)) * plotH;

    const pts: ScatterPoint[] = liveModels.map((entry) => {
      const { speed, measured } = resolveSpeed(entry);
      const intelligence = Number(
        ((entry.model.scores.reasoning + entry.model.scores.coding) / 2).toFixed(1),
      );
      return {
        entry,
        speed,
        speedMeasured: measured,
        intelligence,
        x: toX(speed),
        y: toY(intelligence),
        isPinned: pinnedSet.has(entry.model.id),
      };
    });

    // Compute Pareto-optimal frontier (maximize speed AND quality)
    const sortedBySpeedDesc = [...pts].sort(
      (a, b) => b.speed - a.speed || b.intelligence - a.intelligence,
    );
    const frontier: ScatterPoint[] = [];
    let bestIntel = Number.NEGATIVE_INFINITY;
    for (const pt of sortedBySpeedDesc) {
      if (pt.intelligence > bestIntel) {
        frontier.push(pt);
        bestIntel = pt.intelligence;
      }
    }
    frontier.sort((a, b) => a.x - b.x);
    const pathD =
      frontier.length >= 2
        ? frontier
            .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
            .join(' ')
        : '';

    const xTickValues = [40, 100, 200, 400, 800, 1500].filter(
      (v) => v >= minSpeed && v <= maxSpeed * 1.05,
    );
    const yTickValues = [75, 85, 95, 100].filter((v) => v >= minIntel && v <= maxIntel);

    return {
      points: pts,
      paretoPath: pathD,
      xTicks: xTickValues.map((v) => ({ value: v, x: toX(v) })),
      yTicks: yTickValues.map((v) => ({ value: v, y: toY(v) })),
    };
  }, [liveModels, pinnedSet, plotW, plotH, padL, padT]);

  const hoveredPoint = hoveredId
    ? (points.find((p) => p.entry.model.id === hoveredId) ?? null)
    : null;
  const gridStroke = dark ? 'rgba(255,255,255,0.08)' : 'rgba(17,18,22,0.08)';
  const labelFill = dark ? 'rgba(244,244,246,0.72)' : 'rgba(17,18,22,0.72)';
  const mutedDotFill = dark ? 'rgba(244,244,246,0.34)' : 'rgba(17,18,22,0.32)';

  return (
    <section>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[10px] text-muted-foreground">
            {liveModels.length === 1
              ? copy.oneLiveModel
              : formatMessage(copy.liveModels, { count: liveModels.length })}
          </span>
        </div>

        <div className="min-h-[16px] font-mono text-[10.5px] text-muted-foreground tabular-nums">
          <AnimatePresence initial={false} mode="wait">
            {hoveredPoint ? (
              <motion.span
                key={hoveredPoint.entry.model.id}
                {...fadeMotion(false)}
                className="text-foreground"
              >
                <bdi dir="ltr">{hoveredPoint.entry.model.name}</bdi> · {copy.score}{' '}
                <bdi dir="ltr">{hoveredPoint.intelligence}</bdi> ·{' '}
                <bdi dir="ltr">{hoveredPoint.speed}</bdi> {t.common.tokensPerSecond} (
                {hoveredPoint.speedMeasured ? 'measured' : 'est.'}) ·{' '}
                {hoveredPoint.isPinned ? t.home.pinned : copy.pin}
              </motion.span>
            ) : (
              <motion.span key="pinned" {...fadeMotion(false)}>
                <span className="inline-block size-2 rounded-full bg-verified align-middle" />{' '}
                {t.home.pinned}{' '}
                <bdi dir="ltr">
                  ({pinnedEntries.length}/{MAX_PINNED})
                </bdi>
              </motion.span>
            )}
          </AnimatePresence>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full select-none"
        role="group"
        direction="ltr"
        aria-label={formatMessage(copy.chartAria, { count: liveModels.length })}
      >
        {/* Subtle horizontal & vertical grid lines */}
        {yTicks.map((tick) => (
          <g key={`y-${tick.value}`}>
            <line
              x1={padL}
              y1={tick.y}
              x2={width - padR}
              y2={tick.y}
              stroke={gridStroke}
              strokeWidth="1"
            />
            <text
              x={padL - 8}
              y={tick.y + 4}
              textAnchor="end"
              fill={labelFill}
              fontSize={axisFontSize}
              fontFamily="ui-monospace, monospace"
            >
              {tick.value}
            </text>
          </g>
        ))}

        {xTicks.map((tick) => (
          <g key={`x-${tick.value}`}>
            <line
              x1={tick.x}
              y1={padT}
              x2={tick.x}
              y2={height - padB}
              stroke={gridStroke}
              strokeWidth="1"
            />
            <text
              x={tick.x}
              y={height - padB + 15}
              textAnchor="middle"
              fill={labelFill}
              fontSize={axisFontSize}
              fontFamily="ui-monospace, monospace"
            >
              {tick.value}
            </text>
          </g>
        ))}

        {/* Axis labels */}
        <text
          x={width / 2}
          y={height - 4}
          direction={dir}
          textAnchor="middle"
          fill={labelFill}
          fontSize={axisFontSize}
        >
          {t.home.speed} ({t.common.tokensPerSecond})
        </text>
        <text
          x={13}
          y={padT + plotH / 2}
          textAnchor="middle"
          fill={labelFill}
          fontSize={axisFontSize}
          transform={`rotate(-90 13 ${padT + plotH / 2})`}
        >
          {copy.score}
        </text>

        {/* Subtle Speed vs. Quality Curve */}
        {paretoPath && (
          <path
            d={paretoPath}
            fill="none"
            stroke="var(--status-verified)"
            strokeOpacity="0.4"
            strokeWidth="1.35"
            strokeDasharray="4 4"
          />
        )}

        {/* All curated model dots in a single stable DOM order so toggling pin never unmounts focus */}
        {points.map((pt) => {
          const isHovered = hoveredId === pt.entry.model.id;
          return (
            <g
              key={pt.entry.model.id}
              data-scatter-model={pt.entry.model.id}
              role="button"
              tabIndex={0}
              aria-pressed={pt.isPinned}
              aria-label={formatMessage(pt.isPinned ? copy.unpinAria : copy.pinAria, {
                model: pt.entry.model.name,
                speed: pt.speed,
                score: pt.intelligence,
              })}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredId(pt.entry.model.id)}
              onMouseLeave={() => setHoveredId(null)}
              onFocus={() => setHoveredId(pt.entry.model.id)}
              onBlur={() => setHoveredId(null)}
              onClick={() => onTogglePin(pt.entry.model.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onTogglePin(pt.entry.model.id);
                }
              }}
            >
              {pt.isPinned ? (
                <>
                  <circle cx={pt.x} cy={pt.y} r="11" fill="rgba(16,185,129,0.16)" />
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r="5.2"
                    fill="var(--status-verified)"
                    stroke={dark ? '#08090C' : '#FFFFFF'}
                    strokeWidth="1.5"
                  />
                </>
              ) : (
                <>
                  <circle cx={pt.x} cy={pt.y} r="9" fill="transparent" />
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={isHovered ? 5 : 3.5}
                    fill={
                      isHovered
                        ? dark
                          ? '#F4F4F6'
                          : '#111216'
                        : !pt.entry.liveAvailable
                          ? 'rgba(239,68,68,0.45)'
                          : mutedDotFill
                    }
                  />
                </>
              )}
            </g>
          );
        })}

        {/* Pinned labels painted on top in a non-interactive layer so they never occlude hits */}
        <g pointerEvents="none" aria-hidden="true">
          {points
            .filter((p) => p.isPinned)
            .map((pt) => {
              const nearRight = pt.x > width - (isMobileChart ? 110 : 145);
              const labelX = nearRight ? pt.x - 9 : pt.x + 9;
              const anchor = nearRight ? 'end' : 'start';
              const shortName = pt.entry.model.name.replace(/\s*\([^)]*\)/g, '');
              return (
                <text
                  key={`label-${pt.entry.model.id}`}
                  x={labelX}
                  y={pt.y + 3.5}
                  textAnchor={anchor}
                  fill={dark ? '#F4F4F6' : '#111216'}
                  fontSize={dotLabelFontSize}
                  fontWeight="600"
                >
                  {shortName}
                </text>
              );
            })}
        </g>
      </svg>
    </section>
  );
}
