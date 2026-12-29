'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  GitBranch,
  KeyRound,
  ShieldCheck,
  X,
} from 'lucide-react';
import { getNeverStopChainForModel, MAX_COMBO_STEPS } from '@wireseal/shared/models';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { useAccountQuotas } from '@/hooks/use-account-quotas';
import { foldChainPools, liveChainRoutes } from '@/lib/chain-pools';
import { toOfflineProviderSet } from '@/lib/live-availability';
import { useWireseal } from './app-providers';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import { BrandIcon, getModelBrandKey } from './brand-icon';
import { EASE_DRAWER, EASE_OUT, SPRING_CONTROL, drawerMotion, fadeMotion } from '@/lib/motion';
import { useClipboardFeedback } from '@/hooks/use-clipboard-feedback';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';
import { cn } from '@/lib/utils';
import { formatProviderShort } from '@/lib/catalog-utils';

const NEVER_STOP_ALIAS_ID = 'wireseal/never-stop';

interface DynamicChainPreset {
  readonly id: string;
  readonly label: string;
  readonly slug: string;
  readonly aliasId?: string;
  readonly models: readonly string[];
}

function encodeComboLinkPayload(
  slug: string,
  name: string,
  modelIds: readonly string[],
  zdrOnly: boolean,
): string {
  const payload = JSON.stringify({
    slug,
    name,
    zdrOnly,
    steps: modelIds.map((modelId) => ({ modelId })),
  });
  const bytes = new TextEncoder().encode(payload);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface ChainDrawerProps {
  readonly open: boolean;
  readonly initialModelIds: readonly string[];
  readonly onClose: () => void;
}

export function ChainDrawer({ open, initialModelIds, onClose }: ChainDrawerProps) {
  const { directory, openKeyModal, paletteOpen, keyModalOpen, proofTargetOpen, calculatorOpen } =
    useWireseal();
  const { isRtl, locale, t } = useI18n();
  const reduceMotion = useReducedMotion();
  const drawerRef = React.useRef<HTMLElement | null>(null);
  const [mounted, setMounted] = React.useState(false);
  const [chainIds, setChainIds] = React.useState<string[]>([]);
  const [activeAliasId, setActiveAliasId] = React.useState<string | null>(null);
  const [zdrOnly, setZdrOnly] = React.useState(false);
  const [zdrFilteredNotice, setZdrFilteredNotice] = React.useState<number>(0);
  const { copiedKey: copiedTarget, copy: copyValue } = useClipboardFeedback(
    `${chainIds.join(',')}:${zdrOnly}`,
  );
  const [quickChainsOpen, setQuickChainsOpen] = React.useState(false);
  const titleRef = React.useRef<HTMLHeadingElement>(null);
  const [foldPinned, setFoldPinned] = React.useState(false);
  const [foldHeld, setFoldHeld] = React.useState(false);
  const folded = foldPinned || foldHeld;
  const wasOpenRef = React.useRef(false);

  useDialogFocusTrap(drawerRef, open && mounted, { initialFocusRef: titleRef });

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const offlineProviderSet = React.useMemo(
    () => toOfflineProviderSet(directory.offlineProviders),
    [directory.offlineProviders],
  );

  const liveModels = React.useMemo(
    () => directory.models.filter((e) => e.liveAvailable !== false && e.healthState !== 'pruned'),
    [directory.models],
  );

  const entryHasLiveZdr = React.useCallback(
    (entry: EnrichedModelEntry) => liveChainRoutes(entry, offlineProviderSet, true).length > 0,
    [offlineProviderSet],
  );

  const modelById = React.useMemo(
    () => new Map<string, EnrichedModelEntry>(liveModels.map((e) => [e.model.id, e])),
    [liveModels],
  );

  const quickChainPresets = React.useMemo<readonly DynamicChainPreset[]>(() => {
    const eligible = zdrOnly ? liveModels.filter((m) => entryHasLiveZdr(m)) : liveModels;
    const shortName = (entry: EnrichedModelEntry) =>
      entry.model.name
        .replace(/\s*\([^)]*\)/g, '')
        .split(/\s+/)
        .slice(0, 2)
        .join(' ');

    const neverStopIds = getNeverStopChainForModel(NEVER_STOP_ALIAS_ID, { zdrOnly }).filter(
      (id) => modelById.has(id) && (!zdrOnly || entryHasLiveZdr(modelById.get(id)!)),
    );

    const presets: DynamicChainPreset[] = [
      {
        id: 'never-stop',
        label: `${t.home.neverStop} · ${NEVER_STOP_ALIAS_ID}`,
        slug: 'never-stop',
        aliasId: NEVER_STOP_ALIAS_ID,
        models: neverStopIds,
      },
    ];

    const byQuality = [...eligible].sort(
      (a, b) =>
        b.model.scores.reasoning +
        b.model.scores.coding -
        (a.model.scores.reasoning + a.model.scores.coding),
    );
    const flagshipTrio = byQuality.filter((e) => e.model.isFlagship).slice(0, 3);
    const topTrio = flagshipTrio.length >= 2 ? flagshipTrio : byQuality.slice(0, 3);
    if (topTrio.length >= 2) {
      presets.push({
        id: 'flagship-trio',
        label: topTrio.map(shortName).join(' → '),
        slug: 'flagship-chain',
        models: topTrio.map((e) => e.model.id),
      });
    }

    const codingTop = [...eligible]
      .sort((a, b) => b.model.scores.coding - a.model.scores.coding)
      .slice(0, 3);
    if (
      codingTop.length >= 2 &&
      codingTop.map((e) => e.model.id).join(',') !== topTrio.map((e) => e.model.id).join(',')
    ) {
      presets.push({
        id: 'coding-trio',
        label: codingTop.map(shortName).join(' → '),
        slug: 'coding-chain',
        models: codingTop.map((e) => e.model.id),
      });
    }

    const zdrTop = liveModels
      .filter((e) => entryHasLiveZdr(e))
      .sort((a, b) => b.model.typicalTokPerSec - a.model.typicalTokPerSec)
      .slice(0, 3);
    if (zdrTop.length >= 2) {
      presets.push({
        id: 'fast-zdr',
        label: `ZDR · ${zdrTop.map(shortName).join(' → ')}`,
        slug: 'fast-zdr',
        models: zdrTop.map((e) => e.model.id),
      });
    }

    return presets;
  }, [entryHasLiveZdr, liveModels, modelById, t.home.neverStop, zdrOnly]);

  // Seed chain only on closed → open transition so ZDR toggling never wipes edits or notice
  React.useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    setFoldPinned(false);
    setFoldHeld(false);
    setZdrFilteredNotice(0);
    setQuickChainsOpen(false);
    const validInitial = initialModelIds.filter((id) => {
      const m = modelById.get(id);
      return Boolean(m && (!zdrOnly || entryHasLiveZdr(m)));
    });
    if (validInitial.length >= 2) {
      setChainIds(validInitial.slice(0, MAX_COMBO_STEPS));
      setActiveAliasId(null);
    } else if (validInitial.length === 1) {
      const first = validInitial[0]!;
      const peers = getNeverStopChainForModel(first, { zdrOnly }).filter((id) => {
        const m = modelById.get(id);
        return Boolean(m && (!zdrOnly || entryHasLiveZdr(m)));
      });
      if (peers.length >= 2) {
        setChainIds(peers.slice(0, MAX_COMBO_STEPS));
      } else {
        const backups = liveModels
          .filter((entry) => entry.model.id !== first && (!zdrOnly || entryHasLiveZdr(entry)))
          .sort(
            (a, b) =>
              b.model.scores.reasoning +
              b.model.scores.coding -
              (a.model.scores.reasoning + a.model.scores.coding),
          )
          .slice(0, 2)
          .map((entry) => entry.model.id);
        setChainIds([first, ...backups]);
      }
      setActiveAliasId(null);
    } else {
      const cascadeSource = getNeverStopChainForModel(NEVER_STOP_ALIAS_ID, { zdrOnly });
      const liveCascade = cascadeSource.filter((id) => {
        const m = modelById.get(id);
        return Boolean(m && (!zdrOnly || entryHasLiveZdr(m)));
      });
      setChainIds(liveCascade.slice(0, MAX_COMBO_STEPS));
      setActiveAliasId(NEVER_STOP_ALIAS_ID);
    }
  }, [open, initialModelIds, liveModels, modelById, zdrOnly, entryHasLiveZdr]);

  React.useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (paletteOpen || keyModalOpen || proofTargetOpen || calculatorOpen) return;
      if (
        (e.key === ' ' || e.code === 'Space') &&
        !e.defaultPrevented &&
        !e.isComposing &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey
      ) {
        if (
          e.target instanceof Element &&
          e.target.closest(
            'input,textarea,button,select,summary,a[href],[contenteditable],[role="button"],[role="textbox"]',
          )
        )
          return;
        e.preventDefault();
        if (!e.repeat) setFoldHeld(true);
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    }
    const release = () => setFoldHeld(false);
    function onKeyUp(e: KeyboardEvent) {
      if (e.key === ' ' || e.code === 'Space') release();
    }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', release);
    };
  }, [open, onClose, paletteOpen, keyModalOpen, proofTargetOpen, calculatorOpen]);

  const chainEntries = React.useMemo(
    () =>
      chainIds
        .map((id) => modelById.get(id))
        .filter((e): e is EnrichedModelEntry => Boolean(e && (!zdrOnly || entryHasLiveZdr(e)))),
    [chainIds, modelById, zdrOnly, entryHasLiveZdr],
  );

  const availableToAdd = React.useMemo(
    () =>
      liveModels.filter((e) => !chainIds.includes(e.model.id) && (!zdrOnly || entryHasLiveZdr(e))),
    [liveModels, chainIds, zdrOnly, entryHasLiveZdr],
  );

  const chainModelString = React.useMemo(() => {
    if (chainEntries.length === 0) return '';
    if (activeAliasId) {
      return zdrOnly ? `${activeAliasId}:zdr` : activeAliasId;
    }
    const base = chainEntries.map((e) => e.model.id).join(',');
    return zdrOnly ? `${base}:zdr` : base;
  }, [activeAliasId, chainEntries, zdrOnly]);

  const uniqueProvidersInChain = React.useMemo(() => {
    const set = new Set<string>();
    for (const entry of chainEntries) {
      for (const route of liveChainRoutes(entry, offlineProviderSet, zdrOnly)) {
        set.add(formatProviderShort(route.provider));
      }
    }
    return Array.from(set);
  }, [chainEntries, offlineProviderSet, zdrOnly]);

  const saveComboHref = React.useMemo(() => {
    if (chainEntries.length < 2) return localizePath('/keys?tab=combos', locale);
    const firstPart = (chainEntries[0]?.model.id.split('/')[1] ?? 'chain')
      .replace(/[^a-z0-9-]+/gi, '-')
      .toLowerCase()
      .slice(0, 18);
    const slug = `${firstPart}-chain`.replace(/-{2,}/g, '-').replace(/^-|-$/g, '');
    const encoded = encodeComboLinkPayload(
      slug.length >= 2 ? slug : 'auto-chain',
      'Custom Auto-Switch Chain',
      chainEntries.map((e) => e.model.id),
      zdrOnly,
    );
    return localizePath(`/keys?combo=${encodeURIComponent(encoded)}`, locale);
  }, [chainEntries, zdrOnly, locale]);

  const connectHref = React.useMemo(() => {
    if (!chainModelString) return localizePath(zdrOnly ? '/connect?zdr=1' : '/connect', locale);
    return localizePath(
      `/connect?model=${encodeURIComponent(chainModelString)}${zdrOnly ? '&zdr=1' : ''}`,
      locale,
    );
  }, [chainModelString, zdrOnly, locale]);

  const moveStep = (index: number, delta: -1 | 1) => {
    const visibleIds = chainEntries.map((e) => e.model.id);
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= visibleIds.length) return;
    setActiveAliasId(null);
    const copy = [...visibleIds];
    const item = copy[index]!;
    copy[index] = copy[nextIdx]!;
    copy[nextIdx] = item;
    setChainIds(copy);
  };

  const removeStep = (id: string) => {
    setActiveAliasId(null);
    setChainIds((prev) => prev.filter((item) => item !== id));
  };

  const handleAddStep = (modelId: string) => {
    if (!modelId || chainIds.includes(modelId) || chainIds.length >= MAX_COMBO_STEPS) return;
    const target = modelById.get(modelId);
    if (!target || (zdrOnly && !entryHasLiveZdr(target))) return;
    setActiveAliasId(null);
    setZdrFilteredNotice(0);
    setChainIds((prev) => [...prev, modelId]);
  };

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          key="chain-drawer-dialog"
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-labelledby="chain-drawer-title"
          data-chain-drawer="true"
        >
          <motion.div
            {...fadeMotion(reduceMotion, 0.16, 0.11)}
            onClick={onClose}
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
          />

          <motion.aside
            ref={drawerRef}
            {...drawerMotion(reduceMotion, isRtl)}
            className="relative z-10 flex h-full w-full max-w-2xl flex-col overflow-x-hidden border-s border-border-strong bg-surface-solid text-foreground shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <GitBranch className="size-4 text-verified" aria-hidden="true" />
                  <h2
                    ref={titleRef}
                    tabIndex={-1}
                    id="chain-drawer-title"
                    className="text-sm font-semibold tracking-tight outline-none"
                  >
                    {t.home.autoSwitchChain} ({chainEntries.length}/{MAX_COMBO_STEPS})
                  </h2>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t.extras.chainDrawer.subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close auto-switch chain drawer"
                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-border text-muted-foreground hover:border-border-strong hover:bg-surface-hover hover:text-foreground instrument-press"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 space-y-5 overflow-y-auto p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
              {/* Ordered Step Ladder (Execution Order First) */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="me-auto text-[11px] font-medium text-muted-foreground">
                    {folded ? 'Upstream providers' : t.extras.chainDrawer.executionOrder}
                  </span>
                  <button
                    type="button"
                    title="Fold by Pool (Hold Space)"
                    aria-label="Fold pools"
                    aria-pressed={folded}
                    aria-controls="chain-steps"
                    onClick={() => setFoldPinned((prev) => !prev)}
                    className="instrument-press inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 text-[11px] text-secondary-foreground hover:text-foreground aria-pressed:border-verified-border aria-pressed:bg-verified-bg aria-pressed:text-verified"
                  >
                    Fold pools
                    <kbd className="hidden border-s border-current/20 ps-1.5 font-mono text-[10px] sm:inline">
                      Hold Space
                    </kbd>
                  </button>
                  <button
                    type="button"
                    aria-pressed={zdrOnly}
                    onClick={() => {
                      const nextZdr = !zdrOnly;
                      setZdrOnly(nextZdr);
                      if (!nextZdr) {
                        setZdrFilteredNotice(0);
                        if (activeAliasId === NEVER_STOP_ALIAS_ID) {
                          setChainIds(
                            [
                              ...getNeverStopChainForModel(NEVER_STOP_ALIAS_ID, {
                                zdrOnly: false,
                              }),
                            ]
                              .filter((id) => modelById.has(id))
                              .slice(0, MAX_COMBO_STEPS),
                          );
                        }
                        return;
                      }
                      if (activeAliasId === NEVER_STOP_ALIAS_ID) {
                        setZdrFilteredNotice(0);
                        setChainIds(
                          [
                            ...getNeverStopChainForModel(NEVER_STOP_ALIAS_ID, {
                              zdrOnly: true,
                            }),
                          ]
                            .filter((id) => {
                              const m = modelById.get(id);
                              return Boolean(m && entryHasLiveZdr(m));
                            })
                            .slice(0, MAX_COMBO_STEPS),
                        );
                      } else {
                        setChainIds((prev) => {
                          const kept = prev.filter((id) => {
                            const m = modelById.get(id);
                            return Boolean(m && entryHasLiveZdr(m));
                          });
                          setZdrFilteredNotice(Math.max(0, prev.length - kept.length));
                          return kept;
                        });
                      }
                    }}
                    className={cn(
                      'inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border px-2 font-mono text-[10.5px] font-medium transition-colors instrument-press',
                      zdrOnly
                        ? 'border-verified/60 bg-verified/12 text-verified'
                        : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                    )}
                  >
                    <ShieldCheck className="size-3" aria-hidden="true" />
                    <span>{t.extras.chainDrawer.zdrOnly}</span>
                  </button>
                </div>

                {zdrOnly && zdrFilteredNotice > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-degraded-border bg-degraded-bg px-2.5 py-1.5 text-[11px] text-degraded">
                    <div className="flex items-center gap-1.5">
                      <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        Excluded {zdrFilteredNotice} {zdrFilteredNotice === 1 ? 'model' : 'models'}{' '}
                        without live ZDR routes.
                      </span>
                    </div>
                    {chainEntries.length < 2 && (
                      <button
                        type="button"
                        onClick={() => {
                          const topZdr = liveModels
                            .filter((m) => entryHasLiveZdr(m))
                            .slice(0, 3)
                            .map((m) => m.model.id);
                          setChainIds(topZdr);
                          setZdrFilteredNotice(0);
                          setActiveAliasId(null);
                        }}
                        className="cursor-pointer font-medium text-foreground underline underline-offset-4 hover:text-verified instrument-press"
                      >
                        {t.extras.chainDrawer.loadTopZdr}
                      </button>
                    )}
                  </div>
                )}

                <div
                  id="chain-steps"
                  className="relative divide-y divide-border/70 border-y border-border"
                >
                  <AnimatePresence mode="popLayout" initial={false}>
                    {folded ? (
                      <motion.div
                        key="folded-pools"
                        initial={
                          reduceMotion ? false : { opacity: 0, transform: 'translateY(6px)' }
                        }
                        animate={{ opacity: 1, transform: 'translateY(0px)' }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: reduceMotion ? 0 : 0.16, ease: EASE_OUT }}
                      >
                        <FoldedPools
                          entries={chainEntries}
                          offlineProviders={offlineProviderSet}
                          zdrOnly={zdrOnly}
                        />
                      </motion.div>
                    ) : chainEntries.map((entry, idx) => {
                      const hasZdr = entryHasLiveZdr(entry);
                      const roleLabel = idx === 0 ? 'Primary' : 'Fallback';
                      const stepNumber = String(idx + 1).padStart(2, '0');
                      const pools = Array.from(
                        new Set(
                          liveChainRoutes(entry, offlineProviderSet, zdrOnly)
                            .map((r) => formatProviderShort(r.provider)),
                        ),
                      );
                      return (
                        <motion.div
                          key={entry.model.id}
                          layout={reduceMotion ? false : 'position'}
                          transition={SPRING_CONTROL}
                          initial={
                            reduceMotion
                              ? { opacity: 0 }
                              : { opacity: 0, transform: 'translateY(-6px)' }
                          }
                          animate={
                            reduceMotion
                              ? { opacity: 1, transition: { duration: 0.08, ease: EASE_OUT } }
                              : {
                                  opacity: 1,
                                  transform: 'translateY(0px)',
                                  transition: { duration: 0.18, ease: EASE_OUT },
                                }
                          }
                          exit={
                            reduceMotion
                              ? { opacity: 0, transition: { duration: 0.06, ease: EASE_OUT } }
                              : {
                                  opacity: 0,
                                  transform: 'translateY(-4px)',
                                  transition: { duration: 0.13, ease: EASE_OUT },
                                }
                          }
                          className="py-2.5"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span
                                dir="ltr"
                                className={cn(
                                  'inline-flex h-5 shrink-0 items-center justify-center rounded-full px-1.5 font-mono text-[10px] font-semibold tabular-nums',
                                  idx === 0
                                    ? 'bg-verified/15 text-verified'
                                    : 'border border-border text-muted-foreground',
                                )}
                              >
                                {stepNumber}
                              </span>
                              <BrandIcon
                                brandKey={getModelBrandKey(entry.model)}
                                size={14}
                                className="shrink-0 text-foreground"
                              />
                              <div className="min-w-0">
                                <div className="flex min-w-0 items-baseline gap-2">
                                  <span
                                    dir="ltr"
                                    className="max-w-[56%] shrink-0 truncate text-xs font-semibold text-foreground"
                                  >
                                    {entry.model.name}
                                  </span>
                                  <span
                                    className={cn(
                                      'shrink-0 font-mono text-[9.5px] font-medium uppercase tracking-wide',
                                      idx === 0 ? 'text-verified' : 'text-muted-foreground',
                                    )}
                                  >
                                    {roleLabel}
                                  </span>
                                  {hasZdr && (
                                    <span
                                      dir="ltr"
                                      className="shrink-0 font-mono text-[9.5px] font-medium text-verified"
                                    >
                                      ZDR
                                    </span>
                                  )}
                                  <span
                                    dir="ltr"
                                    className="hidden min-w-0 flex-1 truncate font-mono text-[10.5px] text-muted-foreground sm:inline"
                                  >
                                    {pools.join(' · ')}
                                  </span>
                                </div>
                                <div
                                  dir="ltr"
                                  className="truncate font-mono text-[10.5px] text-muted-foreground"
                                >
                                  {entry.model.id}
                                </div>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => moveStep(idx, -1)}
                                aria-label={`Move ${entry.model.name} up`}
                                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground disabled:opacity-25 instrument-press"
                              >
                                <ArrowUp className="size-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === chainEntries.length - 1}
                                onClick={() => moveStep(idx, 1)}
                                aria-label={`Move ${entry.model.name} down`}
                                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground disabled:opacity-25 instrument-press"
                              >
                                <ArrowDown className="size-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeStep(entry.model.id)}
                                aria-label={`Remove ${entry.model.name} from chain`}
                                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-failed instrument-press"
                              >
                                <X className="size-3.5" />
                              </button>
                            </div>
                          </div>

                          {idx < chainEntries.length - 1 && (
                            <div
                              aria-hidden="true"
                              className="ms-[13px] mt-1.5 h-3 w-px bg-verified/55"
                            />
                          )}
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>

                {/* Add Fallback Step */}
                {chainEntries.length < MAX_COMBO_STEPS && availableToAdd.length > 0 && (
                  <div className="flex items-center gap-2 pt-2">
                    <select
                      aria-label="Add fallback model to chain"
                      value=""
                      onChange={(e) => handleAddStep(e.target.value)}
                      className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-inset px-2.5 text-xs text-foreground focus:border-border-strong focus:outline-none"
                    >
                      <option value="">
                        + Add backup model ({chainEntries.length}/{MAX_COMBO_STEPS})...
                      </option>
                      {availableToAdd.map((entry) => (
                        <option key={entry.model.id} value={entry.model.id}>
                          {entry.model.name} ({entry.model.id})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Collapsible Quick Presets */}
              <div className="border-t border-border/70 pt-3">
                <button
                  type="button"
                  aria-expanded={quickChainsOpen}
                  onClick={() => setQuickChainsOpen((prev) => !prev)}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 text-start text-[11px] font-medium text-muted-foreground hover:text-foreground"
                >
                  <span>{t.extras.chainDrawer.quickChains}</span>
                  <ChevronDown
                    aria-hidden="true"
                    className={cn(
                      'size-3.5 transition-transform duration-150',
                      quickChainsOpen && 'rotate-180',
                    )}
                  />
                </button>
                <AnimatePresence initial={false}>
                  {quickChainsOpen && (
                    <motion.div
                      key="quick-chains-panel"
                      initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                      animate={
                        reduceMotion
                          ? { opacity: 1, transition: { duration: 0.08 } }
                          : {
                              height: 'auto',
                              opacity: 1,
                              transition: { duration: 0.2, ease: EASE_DRAWER },
                            }
                      }
                      exit={
                        reduceMotion
                          ? { opacity: 0, transition: { duration: 0.06 } }
                          : {
                              height: 0,
                              opacity: 0,
                              transition: { duration: 0.14, ease: EASE_OUT },
                            }
                      }
                      className="overflow-hidden"
                    >
                      <div className="flex flex-wrap gap-1.5 pt-2.5">
                        {quickChainPresets
                          .filter(
                            (preset) =>
                              preset.aliasId === NEVER_STOP_ALIAS_ID || preset.models.length >= 2,
                          )
                          .map((preset) => {
                            const isNeverStop = preset.aliasId === NEVER_STOP_ALIAS_ID;
                            const isSelected = isNeverStop && activeAliasId === NEVER_STOP_ALIAS_ID;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                data-chain-preset={preset.id}
                                aria-pressed={isNeverStop ? isSelected : undefined}
                                title={isNeverStop ? t.home.neverStopHint : undefined}
                                onClick={() => {
                                  setZdrFilteredNotice(0);
                                  setChainIds(preset.models.slice(0, MAX_COMBO_STEPS));
                                  setActiveAliasId(isNeverStop ? NEVER_STOP_ALIAS_ID : null);
                                }}
                                className={cn(
                                  'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors instrument-press',
                                  isSelected
                                    ? 'border-verified/55 bg-verified/12 text-verified'
                                    : 'border-border text-secondary-foreground hover:border-border-strong hover:text-foreground',
                                )}
                              >
                                {isNeverStop && (
                                  <span
                                    aria-hidden="true"
                                    className={cn(
                                      'size-1.5 rounded-full',
                                      isSelected ? 'bg-verified' : 'bg-muted-foreground/50',
                                    )}
                                  />
                                )}
                                <span dir="ltr">{preset.label}</span>
                              </button>
                            );
                          })}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Instant Model String + Open in /connect */}
              {chainEntries.length >= 2 ? (
                <div className="space-y-3 border-t border-dashed border-border pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-foreground">
                        {t.extras.chainDrawer.instantModelId}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Providers:{' '}
                        <span className="text-foreground">
                          {uniqueProvidersInChain.length > 0
                            ? uniqueProvidersInChain.join(' · ')
                            : 'None matching ZDR'}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      data-chain-copy-id="true"
                      onClick={() => copyValue(chainModelString, 'chain-id')}
                      className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-verified/50 bg-verified/12 px-3 font-mono text-[11px] font-medium text-verified hover:bg-verified/20 instrument-press"
                    >
                      {copiedTarget === 'chain-id' ? (
                        <>
                          <Check className="size-3" />
                          <span>{t.common.copied}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="size-3" />
                          <span>{t.extras.chainDrawer.copyChainId}</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div
                    dir="ltr"
                    data-chain-model-id="true"
                    className="overflow-x-auto rounded-lg border border-border bg-inset px-3.5 py-2.5 font-mono text-[11.5px] text-foreground select-all"
                  >
                    {chainModelString}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-3 pt-1 text-xs">
                    <Link
                      href={saveComboHref}
                      onClick={onClose}
                      className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                    >
                      <span>{t.extras.chainDrawer.saveComboSlug}</span>
                      <ArrowUpRight className="size-3.5" />
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                  {zdrOnly
                    ? 'Add at least 2 ZDR-capable models to build a ZDR failover chain.'
                    : 'Add at least 2 models to create an auto-switch failover chain.'}
                </div>
              )}
            </div>

            {/* Footer Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3.5">
              <Link
                href={connectHref}
                onClick={onClose}
                className="text-xs font-medium text-secondary-foreground hover:text-foreground hover:underline underline-offset-4"
              >
                Open in /connect →
              </Link>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  openKeyModal(chainEntries[0]?.model.id);
                }}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
              >
                <KeyRound className="size-3.5" />
                <span>{t.extras.chainDrawer.getApiKey}</span>
              </button>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function FoldedPools({
  entries,
  offlineProviders,
  zdrOnly,
}: {
  readonly entries: readonly EnrichedModelEntry[];
  readonly offlineProviders: ReturnType<typeof toOfflineProviderSet>;
  readonly zdrOnly: boolean;
}) {
  const { snapshot, nowMs, hydrated } = useAccountQuotas();
  const { modelCount, providers, poolCount, zdrPools, singleProvider } = foldChainPools(
    entries,
    offlineProviders,
    zdrOnly,
    snapshot,
    nowMs,
  );

  if (!hydrated)
    return (
      <p role="status" className="py-4 text-xs text-muted-foreground">
        Checking quota pools…
      </p>
    );
  return (
    <div className="space-y-2 py-3 text-xs">
      <p dir="ltr" role="status" className="font-mono leading-relaxed tabular-nums">
        {modelCount} model{modelCount === 1 ? '' : 's'} → {providers.length} provider
        {providers.length === 1 ? '' : 's'} → {poolCount} independent pool
        {poolCount === 1 ? '' : 's'} · {zdrPools} ZDR-capable
      </p>
      {singleProvider && (
        <p className="flex items-center gap-1.5 text-degraded">
          <AlertTriangle className="size-3.5 shrink-0" />
          Single point of failure · {formatProviderShort(singleProvider)} is the only{' '}
          {providers.length > 1 ? 'ready' : 'live'} provider.
        </p>
      )}
      <ul className="divide-y divide-border">
        {providers.map((provider) => (
          <li key={provider.id} className="flex items-baseline justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <strong className="font-medium">{formatProviderShort(provider.id)}</strong>
              {provider.zdr && (
                <span className="ms-2 font-mono text-[10px] text-verified">ZDR</span>
              )}
              <p className="mt-1 wrap-anywhere text-[11px] text-secondary-foreground">
                {provider.models.join(' · ')}
              </p>
            </div>
            <span className="shrink-0 font-mono text-[11px] tabular-nums">
              {provider.pools
                ? `${provider.pools} pool${provider.pools === 1 ? '' : 's'}`
                : provider.state === 'needs-setup'
                  ? 'Needs setup'
                  : provider.state}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-muted-foreground">
        {poolCount === 0 && 'No ready pools. '}Each ready key slot or enabled free cloud pool counts
        once per provider. Upstream accounts may share limits.
      </p>
    </div>
  );
}
