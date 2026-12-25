// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import * as React from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  Search,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import { PROVIDER_METADATA, type UpstreamProviderId } from '@wireseal/shared/models';
import type { KeysUiStrings } from '../keys-console-locales/types';
import { BrandIcon, getModelBrandKey } from '../brand-icon';
import { CoArenaDataLicensingNotice, PrivacyPolicyPill, ProviderMark } from './provider-badges';
import { EASE_DRAWER, EASE_OUT } from '@/lib/motion';
import { formatMessage } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export interface UnlockedModelItem {
  readonly id: string;
  readonly name: string;
  readonly kind: 'llm' | 'media';
  readonly tagLabel: string;
  readonly isFlagship: boolean;
  readonly popularityRank: number;
  readonly matchedProviders: readonly UpstreamProviderId[];
}

export interface ConnectedSourceSummary {
  readonly providerId: UpstreamProviderId;
  readonly shortName: string;
  readonly count: number;
}

export interface UnlockedModelsInspectorProps {
  readonly panelRef: React.RefObject<HTMLElement | null>;
  readonly hasLoaded: boolean;
  readonly unlockedModels: readonly UnlockedModelItem[];
  readonly unlockedLlmCount: number;
  readonly unlockedMediaCount: number;
  readonly totalCatalogModels: number;
  readonly connectedSourceSummaries: readonly ConnectedSourceSummary[];
  readonly ui: KeysUiStrings;
  readonly reduceMotion: boolean | null;
  readonly onConnectOAuth: () => void;
  readonly onOpenSources: () => void;
}

export function UnlockedModelsInspector({
  panelRef,
  hasLoaded,
  unlockedModels,
  unlockedLlmCount,
  unlockedMediaCount,
  totalCatalogModels,
  connectedSourceSummaries,
  ui,
  reduceMotion,
  onConnectOAuth,
  onOpenSources,
}: UnlockedModelsInspectorProps) {
  const [selectedSource, setSelectedSource] = React.useState<UpstreamProviderId | null>(null);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [kindFilter, setKindFilter] = React.useState<'all' | 'llm' | 'media'>('all');
  const [copiedModelId, setCopiedModelId] = React.useState<string | null>(null);
  const copyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const effectiveSource =
    selectedSource && connectedSourceSummaries.some((s) => s.providerId === selectedSource)
      ? selectedSource
      : null;

  const filteredBySource = React.useMemo(() => {
    if (!effectiveSource) return unlockedModels;
    return unlockedModels.filter((m) => m.matchedProviders.includes(effectiveSource));
  }, [effectiveSource, unlockedModels]);

  const previewFlagshipModels = React.useMemo(() => {
    const sorted = [...filteredBySource].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'llm' ? -1 : 1;
      if (a.isFlagship !== b.isFlagship) return a.isFlagship ? -1 : 1;
      return a.popularityRank - b.popularityRank;
    });
    return sorted.slice(0, 6);
  }, [filteredBySource]);

  const hasBothKindsInScope = React.useMemo(() => {
    let hasLlm = false;
    let hasMedia = false;
    for (const m of filteredBySource) {
      if (m.kind === 'llm') hasLlm = true;
      else hasMedia = true;
      if (hasLlm && hasMedia) return true;
    }
    return false;
  }, [filteredBySource]);

  const effectiveKindFilter = hasBothKindsInScope ? kindFilter : 'all';

  const drawerModels = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return filteredBySource.filter((m) => {
      if (effectiveKindFilter !== 'all' && m.kind !== effectiveKindFilter) return false;
      if (!q) return true;
      if (m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)) return true;
      if (m.tagLabel.toLowerCase().includes(q)) return true;
      return m.matchedProviders.some((p) => {
        const meta = PROVIDER_METADATA[p];
        return (
          p.toLowerCase().includes(q) ||
          meta.shortName.toLowerCase().includes(q) ||
          meta.name.toLowerCase().includes(q)
        );
      });
    });
  }, [effectiveKindFilter, filteredBySource, searchQuery]);

  async function handleCopyModelSlug(modelId: string) {
    try {
      await navigator.clipboard.writeText(modelId);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = modelId;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopiedModelId(modelId);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedModelId(null), 1500);
  }

  const unlockedTotal = unlockedModels.length;
  const remainingModels = Math.max(0, totalCatalogModels - unlockedTotal);

  return (
    <section
      ref={panelRef}
      id="unlocked-models-inspector"
      aria-label={formatMessage(ui.unlockedReadyTitle, {
        count: unlockedTotal,
        total: totalCatalogModels,
      })}
      className="scroll-mt-6"
    >
      {!hasLoaded ? (
        <div className="flex items-center gap-2.5 rounded-xl border border-border bg-surface px-5 py-4 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
          <span>{ui.unlockedLoadingLabel}</span>
        </div>
      ) : unlockedTotal === 0 ? (
        <div className="space-y-4 rounded-xl border border-degraded-border/80 bg-surface px-5 py-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-degraded-border bg-degraded-bg text-degraded">
                <Lock className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 space-y-1">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {ui.unlockedCardEyebrowPrefix}{' '}
                  <code dir="ltr" className="font-mono text-foreground">
                    wsl_live_
                  </code>
                  {ui.unlockedCardEyebrowSuffix ? ` ${ui.unlockedCardEyebrowSuffix}` : ''}
                </p>
                <h2 className="text-sm font-semibold tracking-[-0.015em] text-foreground">
                  {formatMessage(ui.unlockedEmptyTitle, { total: totalCatalogModels })}
                </h2>
                <p className="text-xs text-secondary-foreground">{ui.unlockedEmptyBody}</p>
              </div>
            </div>

            <span
              dir="ltr"
              className="inline-flex shrink-0 items-center rounded-full border border-degraded-border bg-degraded-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-degraded tabular-nums"
            >
              0 / {totalCatalogModels}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
            <button
              type="button"
              onClick={onConnectOAuth}
              className="cta-glint inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
            >
              <Zap className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{ui.unlockedConnectOAuthBtn}</span>
              <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
            </button>
            <Link
              href="/models"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover instrument-press"
            >
              <span>{ui.unlockedBrowseCatalogBtn}</span>
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-4 rounded-xl border border-border bg-surface px-5 py-5">
          {/* Header Row */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <p className="text-[11px] font-medium text-muted-foreground">
                {ui.unlockedCardEyebrowPrefix}{' '}
                <code dir="ltr" className="font-mono text-foreground">
                  wsl_live_
                </code>
                {ui.unlockedCardEyebrowSuffix ? ` ${ui.unlockedCardEyebrowSuffix}` : ''}
              </p>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-sm font-semibold tracking-[-0.015em] text-foreground">
                  {formatMessage(ui.unlockedReadyTitle, {
                    count: unlockedTotal,
                    total: totalCatalogModels,
                  })}
                </h2>
                <span
                  dir="ltr"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 font-mono text-[10.5px] font-semibold text-verified tabular-nums"
                >
                  <span className="size-1.5 rounded-full bg-verified" aria-hidden="true" />
                  <span>
                    {unlockedTotal}/{totalCatalogModels}
                  </span>
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                {formatMessage(ui.unlockedBreakdown, {
                  llms: unlockedLlmCount,
                  media: unlockedMediaCount,
                })}
              </p>
            </div>

            <Link
              href="/models?tab=my-access"
              className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-verified hover:underline underline-offset-4 instrument-press"
            >
              <span>{ui.unlockedOpenCatalogLink}</span>
              <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
            </Link>
          </div>

          {/* Per-Connected-Source Filter Chips */}
          {connectedSourceSummaries.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" role="group">
              {connectedSourceSummaries.length > 1 && (
                <button
                  type="button"
                  aria-pressed={effectiveSource === null}
                  onClick={() => setSelectedSource(null)}
                  className={cn(
                    'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors instrument-press',
                    effectiveSource === null
                      ? 'border-verified-border bg-verified-bg text-verified'
                      : 'border-border bg-background/40 text-secondary-foreground hover:border-border-strong hover:text-foreground',
                  )}
                >
                  <span>{ui.unlockedAllSourcesChip}</span>
                  <span dir="ltr" className="font-mono text-[10.5px] tabular-nums opacity-85">
                    {unlockedTotal}
                  </span>
                </button>
              )}

              {connectedSourceSummaries.map((source) => {
                const active = effectiveSource === source.providerId;
                return (
                  <button
                    key={source.providerId}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setSelectedSource((prev) =>
                        prev === source.providerId ? null : source.providerId,
                      )
                    }
                    className={cn(
                      'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors instrument-press',
                      active
                        ? 'border-verified-border bg-verified-bg text-verified'
                        : 'border-border bg-background/40 text-secondary-foreground hover:border-border-strong hover:text-foreground',
                    )}
                  >
                    <ProviderMark providerId={source.providerId} size={12} />
                    <span dir="ltr">{source.shortName}</span>
                    {source.providerId === 'coarena' && (
                      <PrivacyPolicyPill policy={PROVIDER_METADATA[source.providerId].privacyPolicy} />
                    )}
                    <span aria-hidden="true" className="opacity-45">
                      ·
                    </span>
                    <span dir="ltr" className="font-mono text-[10.5px] tabular-nums">
                      {source.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {connectedSourceSummaries.some((s) => s.providerId === 'coarena') && (
            <CoArenaDataLicensingNotice message={ui.coarenaPreSelectWarning} compact />
          )}

          {/* Top Unlocked Flagship Copy-on-Click Chips */}
          {previewFlagshipModels.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span className="font-medium">{ui.unlockedFlagshipLabel}</span>
                <span>{ui.unlockedTapToCopyHint}</span>
              </div>

              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {previewFlagshipModels.map((model) => {
                  const isCopied = copiedModelId === model.id;
                  return (
                    <button
                      key={model.id}
                      type="button"
                      onClick={() => void handleCopyModelSlug(model.id)}
                      title={model.id}
                      className={cn(
                        'group flex w-full min-w-0 cursor-pointer items-center justify-between gap-2.5 rounded-lg border px-3 py-2 text-start transition-colors instrument-press',
                        isCopied
                          ? 'border-verified-border bg-verified-bg/60'
                          : 'border-border bg-background/45 hover:border-border-strong hover:bg-surface-hover',
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <BrandIcon
                          brandKey={getModelBrandKey(model.id)}
                          size={14}
                          className="shrink-0 text-foreground"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-medium text-foreground">
                              {model.name}
                            </span>
                            {model.kind === 'media' && (
                              <span
                                dir="ltr"
                                className="shrink-0 rounded border border-border px-1 py-px font-mono text-[9.5px] text-muted-foreground"
                              >
                                {model.tagLabel}
                              </span>
                            )}
                          </div>
                          <code
                            dir="ltr"
                            className="block truncate font-mono text-[11px] text-muted-foreground group-hover:text-secondary-foreground"
                          >
                            {model.id}
                          </code>
                        </div>
                      </div>

                      <span className="shrink-0">
                        {isCopied ? (
                          <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold text-verified">
                            <Check className="size-3 shrink-0" aria-hidden="true" />
                            <span>{ui.unlockedCopiedToast}</span>
                          </span>
                        ) : (
                          <Copy
                            className="size-3.5 text-muted-foreground/70 transition-colors group-hover:text-foreground"
                            aria-hidden="true"
                          />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Expandable Full Unlocked Model Drawer + Instant Search Filter */}
          <div className="space-y-3 border-t border-border/70 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                aria-expanded={drawerOpen}
                onClick={() => setDrawerOpen((prev) => !prev)}
                className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-foreground transition-colors hover:text-verified instrument-press"
              >
                <span>
                  {drawerOpen
                    ? ui.unlockedHideAllBtn
                    : formatMessage(ui.unlockedShowAllBtn, { count: filteredBySource.length })}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={cn(
                    'size-3.5 shrink-0 text-muted-foreground motion-reduce:transition-none',
                    !reduceMotion && 'transition-transform duration-200',
                  )}
                  style={{ transform: drawerOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}
                />
              </button>

              {effectiveSource && filteredBySource.length < unlockedTotal && (
                <button
                  type="button"
                  onClick={() => setSelectedSource(null)}
                  className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                >
                  {ui.unlockedAllSourcesChip} ({unlockedTotal})
                </button>
              )}
            </div>

            <AnimatePresence initial={false}>
              {drawerOpen && (
                <motion.div
                  key="unlocked-models-drawer"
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
                  <div className="space-y-3 pt-1">
                    {/* Instant Search + Optional LLM / Media Type Toggle */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="relative min-w-0 flex-1 sm:max-w-sm">
                        <Search
                          className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              if (searchQuery) setSearchQuery('');
                              else e.currentTarget.blur();
                            }
                          }}
                          aria-label={ui.unlockedSearchAria}
                          placeholder={ui.unlockedSearchPlaceholder}
                          className="h-8 w-full rounded-lg border border-border bg-background/60 pe-7 ps-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                        />
                        {searchQuery && (
                          <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            aria-label={ui.unlockedClearFilter}
                            className="absolute end-2 top-1/2 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
                          >
                            <X className="size-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>

                      {hasBothKindsInScope && (
                        <div className="inline-flex items-center rounded-full border border-border bg-background/50 p-0.5 text-[11px]">
                          {(
                            [
                              { id: 'all' as const, label: ui.unlockedTypeAll },
                              { id: 'llm' as const, label: ui.unlockedTypeLlm },
                              { id: 'media' as const, label: ui.unlockedTypeMedia },
                            ]
                          ).map((tab) => {
                            const active = effectiveKindFilter === tab.id;
                            return (
                              <button
                                key={tab.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setKindFilter(tab.id)}
                                className={cn(
                                  'cursor-pointer rounded-full px-2.5 py-0.5 font-medium transition-colors',
                                  active
                                    ? 'bg-primary text-primary-foreground'
                                    : 'text-muted-foreground hover:text-foreground',
                                )}
                              >
                                {tab.label}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Full Searchable Unlocked Model Ledger */}
                    {drawerModels.length === 0 ? (
                      <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-border/80 bg-background/35 py-7 text-center text-xs text-muted-foreground">
                        <span>{ui.unlockedNoSearchMatch}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            setKindFilter('all');
                          }}
                          className="cursor-pointer font-medium text-foreground underline underline-offset-4"
                        >
                          {ui.unlockedClearFilter}
                        </button>
                      </div>
                    ) : (
                      <div className="max-h-[340px] divide-y divide-border/70 overflow-y-auto rounded-lg border border-border/80 bg-background/35">
                        {drawerModels.map((model) => {
                          const isCopied = copiedModelId === model.id;
                          const primaryProvider =
                            effectiveSource && model.matchedProviders.includes(effectiveSource)
                              ? effectiveSource
                              : model.matchedProviders[0];
                          const primaryProviderName = primaryProvider
                            ? PROVIDER_METADATA[primaryProvider].shortName
                            : '';
                          const extraProviderCount = Math.max(0, model.matchedProviders.length - 1);

                          return (
                            <button
                              key={model.id}
                              type="button"
                              onClick={() => void handleCopyModelSlug(model.id)}
                              className={cn(
                                'group flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 px-3 py-2 text-start transition-colors',
                                isCopied ? 'bg-verified-bg/45' : 'hover:bg-surface-hover',
                              )}
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                <BrandIcon
                                  brandKey={getModelBrandKey(model.id)}
                                  size={14}
                                  className="shrink-0 text-foreground"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate text-xs font-medium text-foreground">
                                      {model.name}
                                    </span>
                                    <span
                                      dir="ltr"
                                      className="shrink-0 rounded border border-border px-1.5 py-px font-mono text-[9.5px] text-muted-foreground"
                                    >
                                      {model.tagLabel}
                                    </span>
                                  </div>
                                  <code
                                    dir="ltr"
                                    className="block truncate font-mono text-[11px] text-muted-foreground group-hover:text-secondary-foreground"
                                  >
                                    {model.id}
                                  </code>
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-2">
                                <span
                                  dir="ltr"
                                  className="hidden rounded-full border border-border bg-surface px-2 py-0.5 font-mono text-[10px] text-secondary-foreground sm:inline-flex"
                                >
                                  {primaryProviderName}
                                  {extraProviderCount > 0 ? ` +${extraProviderCount}` : ''}
                                </span>

                                {isCopied ? (
                                  <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold text-verified">
                                    <Check className="size-3 shrink-0" aria-hidden="true" />
                                    <span>{ui.unlockedCopiedToast}</span>
                                  </span>
                                ) : (
                                  <Copy
                                    className="size-3.5 text-muted-foreground/70 transition-colors group-hover:text-foreground"
                                    aria-hidden="true"
                                  />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Subtle Footnote */}
          <div className="border-t border-border/70 pt-3 text-[11.5px] text-muted-foreground">
            {remainingModels > 0 ? (
              <p className="leading-relaxed">
                {ui.unlockedFootnoteRemainingPrefix}{' '}
                <button
                  type="button"
                  onClick={onOpenSources}
                  className="cursor-pointer font-medium text-foreground underline decoration-border-strong underline-offset-4 transition-colors hover:text-verified hover:decoration-verified"
                >
                  {ui.unlockedFootnoteSourcesLink}
                </button>{' '}
                {formatMessage(ui.unlockedFootnoteRemainingSuffix, {
                  remaining: remainingModels,
                })}
              </p>
            ) : (
              <p className="leading-relaxed text-verified">
                {formatMessage(ui.unlockedFootnoteComplete, {
                  total: totalCatalogModels,
                })}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

