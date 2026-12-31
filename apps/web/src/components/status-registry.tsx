'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { workspaceLayout, pageSubtitle } from '@/lib/page-layout';
import { WorkspaceHeaderStrip } from './workspace-header-strip';
import { ViewModeTabs } from './view-mode-tabs';
import * as React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  ChevronDown,
  ExternalLink,
  KeyRound,
  Rss,
  RefreshCw,
  Search,
  Shield,
  X,
} from 'lucide-react';
import {
  ALL_MODELS,
  PROVIDER_METADATA,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import {
  countLiveCatalogModels,
  getLiveModelRoutes,
  toOfflineProviderSet,
} from '@/lib/live-availability';
import { useWireseal } from './app-providers';
import { useDirectory } from './directory-provider';
import { BrandIcon, getModelBrandKey } from './brand-icon';
import { Sparkline24h } from './sparkline-24h';
import { formatMessage } from '@/lib/i18n';
import { LogPublication } from './log-publication';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import { cn, formatContextLength, formatModelMaker } from '@/lib/utils';
import { formatProviderShort, isModelOAuthAccessible } from '@/lib/catalog-utils';

const FILTER_TABS = ['all', 'online', 'zdr', 'oauth'] as const;
type StatusFilter = (typeof FILTER_TABS)[number];

function entryHasLiveZdrRoute(
  entry: EnrichedModelEntry,
  offlineProviderSet: ReadonlySet<UpstreamProviderId>,
): boolean {
  return getLiveModelRoutes(entry, offlineProviderSet, true).length > 0;
}

function getStatusSortRank(entry: EnrichedModelEntry): number {
  if (!entry.liveAvailable || entry.healthState === 'pruned') return 2;
  if (entry.healthState === 'degraded') return 1;
  return 0;
}

// Compact units for the table. The full catalog terms remain available for each provider.
const COMPACT_LIMITS: Readonly<Record<UpstreamProviderId, string>> = {
  openrouter: `${PROVIDER_METADATA.openrouter.estimatedDailyRequests} RPD`,
  'google-ai-studio': '250–1,500 req/d',
  'nvidia-nim': '~40 RPM',
  groq: '100 req/d · 200K tok/d',
  'kilo-gateway': '$0',
  'cloudflare-workers-ai': '10K Neurons/d',
  requesty: '200 req/d',
  cohere: '1,000 req/mo',
  vaaya: '200K tok/d',
  clod: '50 req/d',
  freeinference: '1M ctx/d',
  orcarouter: '50 req/d',
  bazaarlink: '60 units/d',
  'nous-portal': '500K tok/m',
  'amd-token-factory': '20–30 RPM',
  modelscope: '2,000 req/d',
  elevenlabs: '10K cr/mo',
  cartesia: '20K cr/mo',
  inworld: '70m TTS / 400m STT',
  'fish-audio': 'Fair use',
  'ocr-space': '25K req/mo',
  openalex: '$1/day',
  tavily: '1K cr/mo',
  coarena: '30 RPM',
  kado: '1,000 req/d',
  aihorde: '90 RPM',
  blockrun: '100 req/hr',
  munito: '1M tok/d',
  tokenrouter: '$0',
  'dl-new': '10M tok/wk',
  kitani: '200 req/d',
  tokenharbor: '60 RPM',
  zro: '$0',
  waterfall: '$0',
  llmtr: '$0',
  gonka: '1.2M tok/mo',
  runcrate: 'Weekly tier',
  routeway: '200 req/d',
  merkium: '30 RPM',
  opentyphoon: '200 RPM',
  plugsky: '100–500 req/d',
  malibu: '1M tok/d',
  synap402: '25–50 req/d',
  moondream: '$5/mo cr',
  inpherio: '25 req/d',
  'llm-kiwi': 'Fair use',
  'z-ai': '$0',
  siliconflow: '$0',
};

function limitSummary(id: UpstreamProviderId) {
  return `${formatProviderShort(id)} · ${COMPACT_LIMITS[id]}`;
}

export function StatusRegistry() {
  const { directory, openKeyModal, openProofForModel } = useWireseal();
  const { incidentsLoaded, incidentFeedFailed, liveError, retryLiveFeed } = useDirectory();
  const availabilityKnown = directory.source !== 'static-catalog' && !liveError;
  const { t, locale } = useI18n();
  const reduceMotion = useReducedMotion();

  const [selectedFilter, setFilter] = React.useState<StatusFilter>('all');
  const filter = !availabilityKnown && selectedFilter === 'online' ? 'all' : selectedFilter;
  const [searchQuery, setSearchQuery] = React.useState('');
  const deferredSearchQuery = React.useDeferredValue(searchQuery);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const [providersOpen, setProvidersOpen] = React.useState(false);

  React.useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const offlineProviderSet = React.useMemo(
    () => toOfflineProviderSet(directory.offlineProviders),
    [directory.offlineProviders],
  );

  const summary = React.useMemo(() => {
    let online = 0;
    for (const entry of directory.models) {
      if (entry.liveAvailable && entry.healthState !== 'pruned') online++;
    }
    return { online, offline: directory.models.length - online };
  }, [directory.models]);

  const catalogCounts = React.useMemo(
    () => countLiveCatalogModels(directory.models, directory.offlineProviders),
    [directory.models, directory.offlineProviders],
  );
  const totalLlmDenominator = Math.max(directory.models.length, ALL_MODELS.length);
  const totalProviders = directory.providers.length;
  const activeProvidersCount = React.useMemo(
    () => directory.providers.filter((p) => !offlineProviderSet.has(p.id)).length,
    [directory.providers, offlineProviderSet],
  );
  const incidentCount = directory.incidents.length;
  const silentSwapCount = React.useMemo(
    () => directory.incidents.filter((i) => i.type === 'silent-swap').length,
    [directory.incidents],
  );
  const hasCriticalIncident = React.useMemo(
    () =>
      directory.incidents.some((i) => i.type === 'silent-swap' || i.type === 'forged-tool-blocked'),
    [directory.incidents],
  );

  const filteredModels = React.useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return directory.models
      .filter((entry) => {
        if (filter === 'online' && !entry.liveAvailable) return false;
        if (filter === 'online' && entry.healthState === 'pruned') return false;
        if (filter === 'zdr' && !entryHasLiveZdrRoute(entry, offlineProviderSet)) {
          return false;
        }
        if (filter === 'oauth' && !isModelOAuthAccessible({
          ...entry.model,
          routes: getLiveModelRoutes(entry, offlineProviderSet),
        })) return false;

        if (q) {
          const maker = formatModelMaker(entry.model).toLowerCase();
          const hit =
            entry.model.name.toLowerCase().includes(q) ||
            entry.model.id.toLowerCase().includes(q) ||
            maker.includes(q) ||
            limitSummary(entry.activeProvider).toLowerCase().includes(q) ||
            PROVIDER_METADATA[entry.activeProvider].freeLimits.toLowerCase().includes(q) ||
            entry.model.resetSchedule.toLowerCase().includes(q) ||
            entry.model.routes.some(
              (r) =>
                r.provider.toLowerCase().includes(q) ||
                formatProviderShort(r.provider).toLowerCase().includes(q),
            );
          if (!hit) return false;
        }
        return true;
      })
      .sort((a, b) => getStatusSortRank(a) - getStatusSortRank(b));
  }, [directory.models, filter, deferredSearchQuery, offlineProviderSet]);

  function renderLimits(entry: EnrichedModelEntry) {
    return (
      <span dir="ltr" title={PROVIDER_METADATA[entry.activeProvider].freeLimits}>
        {limitSummary(entry.activeProvider)}
        {entry.model.routes.length > 1 && (
          <span className="text-muted-foreground">
            {' · '}<bdi>{t.workspace.routes} {entry.model.routes.length}</bdi>
          </span>
        )}
      </span>
    );
  }

  function timing(entry: EnrichedModelEntry) {
    const { p50TtftMs, p50TokPerSec } = entry.passive;
    return {
      ttft: availabilityKnown && p50TtftMs !== null && Number.isFinite(p50TtftMs) && p50TtftMs > 0
        ? `${Math.round(p50TtftMs)}ms` : '—',
      speed: availabilityKnown && p50TokPerSec !== null && Number.isFinite(p50TokPerSec) && p50TokPerSec > 0
        ? `${Math.round(p50TokPerSec)} t/s` : `≈${entry.model.typicalTokPerSec} t/s`,
    };
  }

  function routeStatus(entry: EnrichedModelEntry) {
    const offline = !entry.liveAvailable || entry.healthState === 'pruned';
    const degraded = entry.healthState === 'degraded';
    return (
      <>
        <span aria-hidden="true" className={cn(
          'size-1.5 shrink-0 rounded-full',
          !availabilityKnown ? 'bg-muted-foreground' : offline ? 'bg-failed' : degraded ? 'bg-degraded' : 'bg-verified',
        )} />
        {!availabilityKnown ? (
          <span className="text-muted-foreground">{t.extras.publication.unknown}</span>
        ) : offline ? (
          <span className="text-failed">{t.common.offline}</span>
        ) : degraded ? (
          <span className="text-degraded">{t.extras.status.degraded}</span>
        ) : (
          <span className="text-verified">{t.common.online}</span>
        )}
      </>
    );
  }

  return (
    <div className={workspaceLayout}>
      {/* Header */}
      <WorkspaceHeaderStrip title={t.status.title} seed={3.1}>
        <div className="flex flex-wrap items-center gap-3 font-mono text-xs">
          <a
            href="/api/status"
            target="_blank"
            rel="nofollow noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-background/75 px-3 py-1.5 text-muted-foreground backdrop-blur-md transition-colors hover:text-foreground"
          >
            JSON
            <ExternalLink className="size-3" />
          </a>
          <a
            href="/api/incidents?format=rss"
            target="_blank"
            rel="nofollow noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-background/75 px-3 py-1.5 text-muted-foreground backdrop-blur-md transition-colors hover:text-foreground"
          >
            <Rss className="size-3 text-verified" />
            RSS
          </a>
        </div>
      </WorkspaceHeaderStrip>
      <ViewModeTabs
        ariaLabel={`${t.nav.status} / ${t.nav.observatory}`}
        items={[
          { href: localizePath('/status', locale), label: t.nav.status, active: true },
          { href: localizePath('/observatory', locale), label: t.nav.observatory, active: false },
        ]}
      />
      <p className={pageSubtitle}>
        {(() => {
          const rawSubtitle = formatMessage(t.status.subtitleTemplate, {
            models: catalogCounts.totalCatalog,
            llms: totalLlmDenominator,
            providers: directory.providers.length,
          }).trim();
          const trailingPunctuation = rawSubtitle.endsWith('。')
            ? '。'
            : rawSubtitle.endsWith('.')
              ? '.'
              : '';
          const baseSubtitle = trailingPunctuation ? rawSubtitle.slice(0, -1) : rawSubtitle;
          const scopeBreakdown = formatMessage(t.extras.modelsUi.catalogScopeTemplate, {
            total: catalogCounts.totalCatalog,
            llms: totalLlmDenominator,
            media: MEDIA_MODELS.length,
          });
          return (
            <>
              {baseSubtitle}
              {trailingPunctuation === '。' ? '' : ' '}
              <span className="tabular-nums text-secondary-foreground">{scopeBreakdown}</span>
              {trailingPunctuation}
            </>
          );
        })()}
      </p>

      {/* Keep status figures readable even before hydration. */}
      <section className="grid grid-cols-1 gap-6 border-b border-border pb-5 sm:grid-cols-3">
        <div>
          <div className="text-xs text-muted-foreground">{t.extras.status.onlineModels}</div>
          {availabilityKnown ? (
            <div className="mt-1 flex flex-wrap items-baseline gap-2 font-mono text-lg font-semibold tabular-nums">
              <span dir="ltr" className="text-verified">
                {summary.online}/{totalLlmDenominator} LLMs
              </span>
              <span className="text-[11px] font-normal text-muted-foreground">
                (
                <bdi dir="ltr">
                  {catalogCounts.liveTotal}/{catalogCounts.totalCatalog}
                </bdi>{' '}
                {t.workspace.total})
              </span>
              {summary.offline > 0 && (
                <span className="text-xs font-normal text-failed">
                  {summary.offline} {t.common.offline}
                </span>
              )}
            </div>
          ) : (
            <div className="mt-1 flex min-h-7 items-center text-muted-foreground">
              {liveError ? (
                <button type="button" onClick={retryLiveFeed}
                  className="inline-flex min-h-7 cursor-pointer items-center gap-2 text-xs hover:underline instrument-press">
                  {t.status.liveUnavailable}
                  <span className="sr-only">{t.status.liveRetry}</span>
                  <RefreshCw aria-hidden="true" className="size-3" />
                </button>
              ) : <span className="text-xs leading-7">{t.status.liveChecking}</span>}
            </div>
          )}
        </div>

        <div>
          <div className="text-xs text-muted-foreground">{t.extras.status.activeProviders}</div>
          {availabilityKnown ? (
            <div className="mt-1 flex flex-wrap items-baseline gap-2 font-mono text-lg font-semibold tabular-nums">
              <span
                dir="ltr"
                className={
                  activeProvidersCount === totalProviders ? 'text-verified' : 'text-foreground'
                }
              >
                {activeProvidersCount}/{totalProviders}
              </span>
              {totalProviders - activeProvidersCount > 0 && (
                <span className="text-xs font-normal text-failed">
                  {totalProviders - activeProvidersCount} {t.common.offline}
                </span>
              )}
            </div>
          ) : (
            <div className="mt-1 flex min-h-7 items-center text-muted-foreground">
              <span className="text-xs leading-7">{t.extras.publication.unknown}</span>
            </div>
          )}
        </div>

        <div>
          <div className="text-xs text-muted-foreground">{t.workspace.incidents}</div>
          <div
            role="status"
            data-incident-state={
              incidentsLoaded ? 'ready' : incidentFeedFailed ? 'error' : 'loading'
            }
            className="mt-1 flex min-h-7 flex-wrap items-baseline gap-2 font-mono text-lg font-semibold tabular-nums"
          >
            {!incidentsLoaded ? (
              <span
                key={incidentFeedFailed ? 'error' : 'loading'}
                className="inline-flex flex-wrap items-baseline gap-2"
              >
                <span className="text-muted-foreground">
                  {incidentFeedFailed ? '—' : t.common.loading}
                </span>
                {incidentFeedFailed ? (
                  <span className="text-xs font-normal text-muted-foreground">
                    {t.workspace.feedError}
                  </span>
                ) : (
                  <span
                    aria-hidden="true"
                    className="h-3 w-14 self-center rounded bg-surface-hover motion-safe:animate-pulse"
                  />
                )}
              </span>
            ) : (
              <span key="ready" className="inline-flex flex-wrap items-baseline gap-2">
                <span
                  className={
                    incidentCount === 0
                      ? 'text-verified'
                      : hasCriticalIncident
                        ? 'text-failed'
                        : 'text-degraded'
                  }
                >
                  {formatMessage(t.verify.incidentsCount, { count: incidentCount })}
                </span>
                <span className="text-xs font-normal text-muted-foreground">
                  {silentSwapCount} {t.status.swaps}
                </span>
              </span>
            )}
          </div>
        </div>
      </section>

      <LogPublication />

      {/* Borderless Flush Filter Tabs + Inline Search */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border">
        <div
          tabIndex={0}
          role="region"
          aria-label={t.status.title}
          className="no-scrollbar flex max-w-full items-center gap-6 overflow-x-auto overflow-y-hidden text-xs"
        >
          {FILTER_TABS.map((tab) => {
            const active = filter === tab;
            const tabLabel =
              tab === 'all'
                ? t.status.filterAll
                : tab === 'online'
                  ? t.status.filterOnline
                  : tab === 'zdr'
                    ? t.status.filterZdr
                    : t.status.filterOAuth;
            return (
              <button
                key={tab}
                type="button"
                aria-pressed={active}
                disabled={!availabilityKnown && tab === 'online'}
                onClick={() => setFilter(tab)}
                className={cn(
                  'relative shrink-0 cursor-pointer whitespace-nowrap pb-3 text-xs font-medium transition-[color,transform] duration-150 enabled:active:scale-[0.97] motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-50',
                  active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {tabLabel}
                <span
                  aria-hidden="true"
                  className={cn(
                    'pointer-events-none absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-verified shadow-[0_0_10px_rgba(16,185,129,0.55)] motion-safe:transition-transform',
                    !active && 'scale-x-0',
                  )}
                />
              </button>
            );
          })}
        </div>

        <div className="flex w-full items-center gap-2 pb-2.5 sm:w-64">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                if (searchQuery) setSearchQuery('');
                else e.currentTarget.blur();
              }
            }}
            placeholder={t.status.searchPlaceholder}
            aria-label={t.status.searchPlaceholder}
            className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label={t.common.reset}
              className="cursor-pointer text-muted-foreground hover:text-foreground instrument-press"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Mobile Stacked Layout (<768px — zero horizontal overflow on 390px) */}
      <section
        aria-label={t.status.title}
        className="divide-y divide-border border-y border-border md:hidden"
      >
        {filteredModels.map((entry) => {
          const { ttft, speed } = timing(entry);
          const hasLiveZdr = entryHasLiveZdrRoute(entry, offlineProviderSet);
          const brandKey = getModelBrandKey(entry.model);

          return (
            <article key={entry.model.id} className="space-y-2.5 py-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <BrandIcon
                    brandKey={brandKey}
                    size={15}
                    className="mt-0.5 shrink-0 self-start text-foreground"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        dir="ltr"
                        className="truncate text-[13px] font-semibold text-foreground"
                      >
                        {entry.model.name}
                      </span>
                      <span dir="ltr" className="font-mono text-[10.5px] text-muted-foreground">
                        {formatContextLength(entry.model.contextLength)}
                      </span>
                    </div>
                    <div
                      dir="ltr"
                      className="truncate font-mono text-[10px] text-muted-foreground"
                    >
                      {entry.model.id}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => openKeyModal(entry.model.id)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press"
                >
                  <KeyRound className="size-3 opacity-75" />
                  <span>{t.common.getKey}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => openProofForModel(entry.model.id)}
                  title={entry.prunedReason ?? undefined}
                  className="inline-flex cursor-pointer items-center gap-1.5 font-mono hover:underline underline-offset-4 instrument-press"
                >
                  {routeStatus(entry)}
                </button>

                <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                  <span dir="ltr" className="text-foreground">
                    {ttft}
                  </span>
                  <span dir="ltr" className="text-muted-foreground">
                    {speed}
                  </span>
                  {hasLiveZdr && (
                    <span className="inline-flex items-center gap-1 font-medium text-verified">
                      <Shield className="size-3 shrink-0" />
                      {t.common.zdr}
                    </span>
                  )}
                </div>
              </div>

              <div className="font-mono text-[10.5px] text-secondary-foreground">
                {renderLimits(entry)}
              </div>
            </article>
          );
        })}

        {filteredModels.length === 0 && (
          <div className="py-10 text-center text-xs text-muted-foreground">
            {t.status.noMatchingModels}
          </div>
        )}
      </section>

      {/* Borderless Hairline Live Status Table (>=768px Desktop) */}
      <div className="hidden md:block">
        <section
          className="overflow-x-auto"
          tabIndex={0}
          role="region"
          aria-label={t.status.title}
        >
          <table className="w-full min-w-[880px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="sticky start-0 z-10 bg-background py-2.5 pe-4 text-start font-medium">
                  {t.status.colModel}
                </th>
                <th className="w-28 whitespace-nowrap px-3 py-2.5 text-start font-medium">
                  {t.status.colStatus}
                </th>
                <th className="w-32 whitespace-nowrap px-3 py-2.5 text-start font-medium">
                  {t.status.colSparkline}
                </th>
                <th className="whitespace-nowrap px-3 py-2.5 text-end font-medium">
                  {t.status.colLatency}
                </th>
                <th className="whitespace-nowrap px-3 py-2.5 text-start font-medium">
                  {t.status.colPrivacy}
                </th>
                <th className="whitespace-nowrap px-3 py-2.5 text-start font-medium">
                  {t.status.colLimits}
                </th>
                <th className="whitespace-nowrap py-2.5 ps-4 text-end font-medium">
                  {t.status.colAction}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {filteredModels.map((entry) => {
                const { ttft, speed } = timing(entry);
                const hasLiveZdr = entryHasLiveZdrRoute(entry, offlineProviderSet);
                const brandKey = getModelBrandKey(entry.model);
                const isOffline = !entry.liveAvailable || entry.healthState === 'pruned';

                return (
                  <tr
                    key={entry.model.id}
                    className="group transition-colors hover:bg-surface-hover"
                  >
                    {/* Model + BrandIcon */}
                    <td className="sticky start-0 z-10 bg-background py-3 pe-4 after:pointer-events-none after:absolute after:inset-0 after:transition-colors group-hover:after:bg-surface-hover">
                      <div className="relative z-10 flex items-center gap-2.5">
                        <BrandIcon
                          brandKey={brandKey}
                          size={14}
                          className="shrink-0 text-foreground"
                        />
                        <div className="min-w-0 leading-tight">
                          <div className="flex items-center gap-2">
                            <span
                              dir="ltr"
                              className="truncate text-[13.5px] font-medium text-foreground"
                            >
                              {entry.model.name}
                            </span>
                            <span
                              dir="ltr"
                              className="font-mono text-[11px] text-muted-foreground"
                            >
                              {formatContextLength(entry.model.contextLength)}
                            </span>
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Clean Status */}
                    <td className="whitespace-nowrap px-3 py-3">
                      <div className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => openProofForModel(entry.model.id)}
                          title={entry.prunedReason ?? undefined}
                          className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-xs hover:underline underline-offset-4 instrument-press"
                        >
                          {routeStatus(entry)}
                        </button>
                      </div>
                    </td>

                    {/* 24h Sparkline */}
                    <td className="whitespace-nowrap px-3 py-3">
                      {availabilityKnown ? (
                        <Sparkline24h
                          buckets={entry.hourly24h}
                          observedAt={directory.generatedAt}
                          modelName={entry.model.name}
                          liveAvailable={!isOffline}
                        />
                      ) : '—'}
                    </td>

                    {/* Speed & Latency */}
                    <td className="whitespace-nowrap px-3 py-3 text-end font-mono text-xs tabular-nums">
                      <span dir="ltr" className="text-foreground">
                        {ttft}
                      </span>
                      <span dir="ltr" className="ms-2 text-[11px] text-muted-foreground">
                        {speed}
                      </span>
                    </td>

                    {/* Privacy */}
                    <td className="whitespace-nowrap px-3 py-3">
                      {hasLiveZdr ? (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-verified">
                          <Shield className="size-3 shrink-0" />
                          {t.common.zdr}
                        </span>
                      ) : (
                        <span className="font-mono text-[11px] text-muted-foreground">—</span>
                      )}
                    </td>

                    {/* Limits */}
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-secondary-foreground">
                      {renderLimits(entry)}
                    </td>

                    {/* Quiet Get Key Action */}
                    <td className="whitespace-nowrap py-3 ps-4 text-end">
                      <button
                        type="button"
                        onClick={() => openKeyModal(entry.model.id)}
                        className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap text-xs font-medium text-secondary-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
                      >
                        <KeyRound className="size-3 shrink-0 opacity-75" />
                        {t.common.getKey}
                      </button>
                    </td>
                  </tr>
                );
              })}

              {filteredModels.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-xs text-muted-foreground">
                    {t.status.noMatchingModels}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </div>

      {/* Collapsible Free Providers Index (Zero 12-Box Clutter) */}
      <section className="border-t border-border pt-5">
        <button
          type="button"
          aria-expanded={providersOpen}
          onClick={() => setProvidersOpen((prev) => !prev)}
          className="flex w-full cursor-pointer items-center justify-between gap-3 py-1 text-start"
        >
          <span className="text-sm font-semibold text-foreground">
            {formatMessage(t.status.zeroCardProvidersTitle, { count: directory.providers.length })}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'size-4 shrink-0 text-muted-foreground motion-reduce:transition-none',
              !reduceMotion && 'transition-transform duration-200',
            )}
            style={{
              transform: providersOpen ? 'rotate(180deg)' : 'rotate(0deg)',
            }}
          />
        </button>

        {providersOpen && (
          <div className={cn('overflow-hidden', !reduceMotion && 'panel-enter')}>
            <div className="mt-5 space-y-4 border-t border-dashed border-border pt-5">
              <div className="flex justify-end">
                <Link
                  href={localizePath('/keys', locale)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-foreground hover:underline underline-offset-4"
                >
                  <span>{t.status.connectInKeys}</span>
                  <ArrowRight className="size-3 shrink-0 rtl:rotate-180" />
                </Link>
              </div>

              <div className="grid gap-x-8 gap-y-0 sm:grid-cols-2 lg:grid-cols-3">
                {directory.providers.map((provider) => {
                  const llmCount = directory.models.filter((e) =>
                    e.model.routes.some((r) => r.provider === provider.id),
                  ).length;
                  const mediaCount = MEDIA_MODELS.filter((m) =>
                    m.routes.some((r) => r.provider === provider.id),
                  ).length;
                  const count = llmCount + mediaCount;
                  return (
                    <div
                      key={provider.id}
                      className="flex flex-col justify-between gap-2 border-b border-border/70 py-4"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span dir="ltr" className="text-xs font-semibold text-foreground">
                            {provider.name}
                          </span>
                          <div className="flex items-center gap-2 font-mono text-[10.5px]">
                            <span className="text-muted-foreground">
                              {count} {t.status.modelsSuffix}
                            </span>
                            {provider.privacyPolicy === 'zdr' &&
                              !offlineProviderSet.has(provider.id) && (
                                <span className="text-verified">{t.common.zdr}</span>
                              )}
                          </div>
                        </div>
                        <p dir="ltr" className="text-xs leading-snug text-muted-foreground">
                          {provider.freeLimits}
                        </p>
                      </div>

                      <div className="flex items-center justify-between pt-1 font-mono text-[11px] text-muted-foreground">
                        <span dir="ltr">{provider.resetSchedule}</span>
                        <Link
                          href={localizePath(`/keys?provider=${encodeURIComponent(provider.id)}`, locale)}
                          rel="nofollow"
                          className="inline-flex items-center gap-1 font-sans text-xs font-medium text-foreground hover:underline underline-offset-4"
                        >
                          <span>
                            {provider.oauthSupported ? t.status.oneClickOAuth : t.status.addKey}
                          </span>
                          <ArrowRight className="size-3 shrink-0 rtl:rotate-180" />
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
