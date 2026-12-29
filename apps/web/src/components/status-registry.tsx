'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { workspaceLayout, pageSubtitle } from '@/lib/page-layout';
import { WorkspaceHeaderStrip } from './workspace-header-strip';
import * as React from 'react';
import Link from 'next/link';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import {
  ArrowRight,
  ChevronDown,
  ExternalLink,
  KeyRound,
  Radar,
  Rss,
  Search,
  Shield,
  X,
} from 'lucide-react';
import {
  ALL_MODELS,
  PROVIDER_METADATA,
  type ProviderMetadata,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import {
  countLiveCatalogModels,
  evaluateRouteHealth,
  toOfflineProviderSet,
} from '@/lib/live-availability';
import { useWireseal } from './app-providers';
import { useDirectory } from './directory-provider';
import { BrandIcon, getModelBrandKey } from './brand-icon';
import { Sparkline24h } from './sparkline-24h';
import { EASE_DRAWER, EASE_OUT, SPRING_CONTROL, fadeMotion, getWaveDelay } from '@/lib/motion';
import { formatMessage } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import { cn, formatContextLength, formatModelMaker } from '@/lib/utils';
import { formatProviderShort, isModelOAuthAccessible } from '@/lib/catalog-utils';

type StatusFilter = 'all' | 'online' | 'zdr' | 'oauth';

const FILTER_TABS: readonly { readonly id: StatusFilter; readonly label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'online', label: 'Online' },
  { id: 'zdr', label: 'ZDR-Only' },
  { id: 'oauth', label: '1-Click OAuth' },
];

function entryHasLiveZdrRoute(
  entry: EnrichedModelEntry,
  offlineProviderSet: ReadonlySet<UpstreamProviderId>,
): boolean {
  if (!entry.liveAvailable || entry.healthState === 'pruned') return false;
  const activeRoute = entry.model.routes.find((r) => r.provider === entry.activeProvider);
  if (
    activeRoute &&
    activeRoute.privacyPolicy === 'zdr' &&
    evaluateRouteHealth(activeRoute, { offlineProviders: offlineProviderSet }).live
  ) {
    return true;
  }
  return entry.model.routes.some(
    (r) =>
      r.privacyPolicy === 'zdr' &&
      evaluateRouteHealth(r, { offlineProviders: offlineProviderSet }).live,
  );
}

function getStatusSortRank(entry: EnrichedModelEntry): number {
  if (!entry.liveAvailable || entry.healthState === 'pruned') return 2;
  if (entry.healthState === 'degraded') return 1;
  return 0;
}

function formatCompactLimitSummary(
  entry: EnrichedModelEntry,
  _primaryMeta: ProviderMetadata | undefined,
): string {
  const provider = formatProviderShort(entry.activeProvider);
  switch (entry.activeProvider) {
    case 'openrouter':
      return `${provider} · 50–1,000 req/d`;
    case 'google-ai-studio':
      return `${provider} · 250–1,500 req/d`;
    case 'nvidia-nim':
      return `${provider} · ~40 RPM`;
    case 'groq':
      return `${provider} · 100 req/d · 200K tok/d`;
    case 'kilo-gateway':
      return `${provider} · Free tier`;
    case 'cloudflare-workers-ai':
      return 'Cloudflare · 10K Neurons/d';
    case 'requesty':
      return 'Requesty · 200 req/d';
    case 'cohere':
      return 'Cohere · 1,000 req/mo';
    case 'vaaya':
      return 'Vaaya · 200K tok/d';
    case 'clod':
      return 'CLōD · 50 req/d';
    case 'freeinference':
      return 'Harvard · 1M-ctx daily';
    case 'orcarouter':
      return 'OrcaRouter · 50 req/d';
    case 'bazaarlink':
      return 'BazaarLink · 60 units/d';
    case 'nous-portal':
      return 'Nous Portal · 500K tok/m';
    case 'amd-token-factory':
      return 'AMD ROCm · 20–30 RPM';
    case 'modelscope':
      return 'ModelScope · 2,000 req/d';
    case 'elevenlabs':
      return 'ElevenLabs · 10K cr/mo';
    case 'cartesia':
      return 'Cartesia · 20K cr/mo';
    case 'inworld':
      return 'Inworld · 70m TTS / 400m STT';
    case 'fish-audio':
      return 'Fish Audio · 8K cr/mo';
    case 'coarena':
      return 'CoArena · 30 RPM';
    case 'kado':
      return 'Kado · 1,000 req/d';
    case 'aihorde':
      return 'AI Horde · 90 RPM';
    case 'blockrun':
      return 'BlockRun · 100 req/hr';
    case 'munito':
      return 'Munito · 1M tok/d';
    case 'tokenrouter':
      return 'TokenRouter · Free tier';
    case 'dl-new':
      return 'DL.new · 10M tok/wk';
    case 'kitani':
      return 'Kitani · 200 req/d';
    case 'tokenharbor':
      return 'TokenHarbor · 60 RPM';
    case 'zro':
      return 'Zro · Free tier';
    case 'waterfall':
      return 'Waterfall · Free tier';
    case 'llmtr':
      return 'LLMTR · Free tier';
    case 'gonka':
      return 'Gonka · 1.2M tok/mo';
    case 'runcrate':
      return 'Runcrate · Weekly tier';
    case 'routeway':
      return 'Routeway · 200 req/d';
    case 'merkium':
      return 'Merkium · 30 RPM';
    case 'opentyphoon':
      return 'OpenTyphoon · 200 RPM';
    case 'plugsky':
      return 'Plugsky · 100–500 req/d';
    case 'malibu':
      return 'Malibu · 1M tok/d';
    case 'synap402':
      return 'Synap402 · 25–50 req/d';
    case 'moondream':
      return 'Moondream · $5/mo cr';
    case 'inpherio':
      return 'Inpherio · 25 req/d';
    case 'llm-kiwi':
      return 'LLM.kiwi · Fair use';
    case 'z-ai':
      return 'Z AI · Free tier';
    case 'siliconflow':
      return 'SiliconFlow · Free tier';
    default:
      return `${provider} · Free tier`;
  }
}

export function StatusRegistry() {
  const { directory, openKeyModal, openProofForModel } = useWireseal();
  const { incidentsLoaded, incidentFeedFailed } = useDirectory();
  const { t, locale } = useI18n();
  const reduceMotion = useReducedMotion();

  const [filter, setFilter] = React.useState<StatusFilter>('all');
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
    let offline = 0;
    let pruned = 0;
    for (const entry of directory.models) {
      if (entry.healthState === 'pruned') {
        pruned++;
        offline++;
      } else if (entry.liveAvailable) {
        online++;
      } else {
        offline++;
      }
    }
    return { online, offline, pruned };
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
        if (filter === 'oauth' && !isModelOAuthAccessible(entry.model)) return false;

        if (q) {
          const maker = formatModelMaker(entry.model).toLowerCase();
          const hit =
            entry.model.name.toLowerCase().includes(q) ||
            entry.model.id.toLowerCase().includes(q) ||
            maker.includes(q) ||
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
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <p className={pageSubtitle}>
          {formatMessage(t.status.subtitleTemplate, {
            models: catalogCounts.totalCatalog,
            llms: totalLlmDenominator,
            providers: directory.providers.length,
          })}{' '}
          <span dir="ltr" className="font-mono text-[11px] text-secondary-foreground">
            {formatMessage(t.extras.modelsUi.catalogScopeTemplate, {
              total: catalogCounts.totalCatalog,
              llms: totalLlmDenominator,
              media: MEDIA_MODELS.length,
            })}
          </span>
        </p>
        <Link
          href={localizePath('/observatory', locale)}
          prefetch={false}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-[11.5px] font-medium text-foreground transition-colors hover:border-verified/55 hover:text-verified instrument-press"
        >
          <Radar className="size-3.5 text-verified" aria-hidden="true" />
          <span>{t.nav.observatory}</span>
          <span aria-hidden="true" className="inline-block rtl:-scale-x-100">
            →
          </span>
        </Link>
      </div>

      {/* Borderless 3-KPI Live Telemetry Strip (Direct on Canvas — Zero Gray Box) */}
      <section className="grid grid-cols-1 gap-6 border-b border-border pb-5 sm:grid-cols-3">
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, transform: 'translateY(6px)' }}
          animate={{
            opacity: 1,
            transform: 'translateY(0px)',
            transition: {
              duration: reduceMotion ? 0.01 : 0.2,
              delay: getWaveDelay(0, reduceMotion),
              ease: EASE_OUT,
            },
          }}
        >
          <div className="text-xs text-muted-foreground">{t.extras.status.onlineModels}</div>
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
        </motion.div>

        <motion.div
          initial={reduceMotion ? false : { opacity: 0, transform: 'translateY(6px)' }}
          animate={{
            opacity: 1,
            transform: 'translateY(0px)',
            transition: {
              duration: reduceMotion ? 0.01 : 0.2,
              delay: getWaveDelay(1, reduceMotion),
              ease: EASE_OUT,
            },
          }}
        >
          <div className="text-xs text-muted-foreground">{t.extras.status.activeProviders}</div>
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
        </motion.div>

        <motion.div
          initial={reduceMotion ? false : { opacity: 0, transform: 'translateY(6px)' }}
          animate={{
            opacity: 1,
            transform: 'translateY(0px)',
            transition: {
              duration: reduceMotion ? 0.01 : 0.2,
              delay: getWaveDelay(2, reduceMotion),
              ease: EASE_OUT,
            },
          }}
        >
          <div className="text-xs text-muted-foreground">{t.workspace.incidents}</div>
          <div
            role="status"
            data-incident-state={
              incidentsLoaded ? 'ready' : incidentFeedFailed ? 'error' : 'loading'
            }
            className="mt-1 flex flex-wrap items-baseline gap-2 font-mono text-lg font-semibold tabular-nums"
          >
            {!incidentsLoaded ? (
              <>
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
              </>
            ) : (
              <>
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
              </>
            )}
          </div>
        </motion.div>
      </section>

      {/* Borderless Flush Filter Tabs + Inline Search */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border">
        <LayoutGroup id="status-filter-tabs">
          <div
            tabIndex={0}
            role="region"
            aria-label={t.status.title}
            className="no-scrollbar flex max-w-full items-center gap-6 overflow-x-auto overflow-y-hidden text-xs"
          >
            {FILTER_TABS.map((tab) => {
              const active = filter === tab.id;
              const tabLabel =
                tab.id === 'all'
                  ? t.status.filterAll
                  : tab.id === 'online'
                    ? t.status.filterOnline
                    : tab.id === 'zdr'
                      ? t.status.filterZdr
                      : t.status.filterOAuth;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(tab.id)}
                  className={cn(
                    'relative shrink-0 cursor-pointer whitespace-nowrap pb-3 text-xs font-medium transition-colors duration-150 instrument-press',
                    active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {tabLabel}
                  {active && (
                    <motion.span
                      layoutId="status-filter-pill"
                      aria-hidden="true"
                      transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-verified shadow-[0_0_10px_rgba(16,185,129,0.55)]"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </LayoutGroup>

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
      <AnimatePresence initial={false} mode="wait">
        <motion.section
          key={filter}
          {...fadeMotion(reduceMotion, 0.17, 0.1)}
          aria-label={t.status.title}
          className="divide-y divide-border border-y border-border md:hidden"
        >
          {filteredModels.map((entry) => {
            const primaryMeta = PROVIDER_METADATA[entry.activeProvider];
            const hasLiveZdr = entryHasLiveZdrRoute(entry, offlineProviderSet);
            const brandKey = getModelBrandKey(entry.model);
            const limitLine = formatCompactLimitSummary(entry, primaryMeta);
            const routeCountExtra =
              entry.model.routes.length > 1 ? ` · ${entry.model.routes.length} routes` : '';
            const isOffline = !entry.liveAvailable || entry.healthState === 'pruned';
            const isDegraded = !isOffline && entry.healthState === 'degraded';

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
                    <span
                      aria-hidden="true"
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        isOffline ? 'bg-failed' : isDegraded ? 'bg-degraded' : 'bg-verified',
                      )}
                    />
                    {isOffline ? (
                      <span className="text-failed">{t.common.offline}</span>
                    ) : isDegraded ? (
                      <span className="text-degraded">{t.extras.status.degraded}</span>
                    ) : (
                      <span className="text-verified">{t.common.online}</span>
                    )}
                  </button>

                  <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                    <span dir="ltr" className="text-foreground">
                      {entry.passive.p50TtftMs !== null
                        ? `${Math.round(entry.passive.p50TtftMs)}ms`
                        : '—'}
                    </span>
                    <span dir="ltr" className="text-muted-foreground">
                      {entry.passive.p50TokPerSec !== null
                        ? `${Math.round(entry.passive.p50TokPerSec)} t/s`
                        : `${entry.model.typicalTokPerSec} t/s`}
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
                  <span dir="ltr">
                    {limitLine}
                    {routeCountExtra && (
                      <span className="text-muted-foreground">{routeCountExtra}</span>
                    )}
                  </span>
                </div>
              </article>
            );
          })}

          {filteredModels.length === 0 && (
            <div className="py-10 text-center text-xs text-muted-foreground">
              {t.status.noMatchingModels}
            </div>
          )}
        </motion.section>
      </AnimatePresence>

      {/* Borderless Hairline Live Status Table (>=768px Desktop) */}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={filter}
          className="hidden md:block"
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(5px)' }}
          animate={{
            opacity: 1,
            transform: 'translateY(0px)',
            transition: { duration: reduceMotion ? 0.01 : 0.17, ease: EASE_OUT },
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
                  <th className="whitespace-nowrap px-3 py-2.5 text-start font-medium">
                    {t.status.colStatus}
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-start font-medium">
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
                  const primaryMeta = PROVIDER_METADATA[entry.activeProvider];
                  const hasLiveZdr = entryHasLiveZdrRoute(entry, offlineProviderSet);
                  const brandKey = getModelBrandKey(entry.model);
                  const limitLine = formatCompactLimitSummary(entry, primaryMeta);
                  const routeCountExtra =
                    entry.model.routes.length > 1 ? ` · ${entry.model.routes.length} routes` : '';
                  const isOffline = !entry.liveAvailable || entry.healthState === 'pruned';
                  const isDegraded = !isOffline && entry.healthState === 'degraded';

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
                            <span
                              aria-hidden="true"
                              className={cn(
                                'size-1.5 shrink-0 rounded-full',
                                isOffline
                                  ? 'bg-failed'
                                  : isDegraded
                                    ? 'bg-degraded'
                                    : 'bg-verified',
                              )}
                            />
                            {isOffline ? (
                              <span className="text-failed">{t.common.offline}</span>
                            ) : isDegraded ? (
                              <span className="text-degraded">{t.extras.status.degraded}</span>
                            ) : (
                              <span className="text-verified">{t.common.online}</span>
                            )}
                          </button>
                        </div>
                      </td>

                      {/* 24h Sparkline */}
                      <td className="whitespace-nowrap px-3 py-3">
                        <Sparkline24h
                          buckets={entry.hourly24h}
                          modelName={entry.model.name}
                          liveAvailable={!isOffline}
                          variant="compact"
                        />
                      </td>

                      {/* Speed & Latency */}
                      <td className="whitespace-nowrap px-3 py-3 text-end font-mono text-xs tabular-nums">
                        <span dir="ltr" className="text-foreground">
                          {entry.passive.p50TtftMs !== null
                            ? `${Math.round(entry.passive.p50TtftMs)}ms`
                            : '—'}
                        </span>
                        <span dir="ltr" className="ms-2 text-[11px] text-muted-foreground">
                          {entry.passive.p50TokPerSec !== null
                            ? `${Math.round(entry.passive.p50TokPerSec)} t/s`
                            : `${entry.model.typicalTokPerSec} t/s`}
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
                      <td
                        className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-secondary-foreground"
                        title={primaryMeta?.freeLimits}
                      >
                        <span dir="ltr">
                          {limitLine}
                          {routeCountExtra && (
                            <span className="text-muted-foreground">{routeCountExtra}</span>
                          )}
                        </span>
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
        </motion.div>
      </AnimatePresence>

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

        <AnimatePresence initial={false}>
          {providersOpen && (
            <motion.div
              key="status-providers-accordion"
              initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
              animate={
                reduceMotion
                  ? { opacity: 1, transition: { duration: 0.01 } }
                  : {
                      height: 'auto',
                      opacity: 1,
                      transition: { duration: 0.24, ease: EASE_DRAWER },
                    }
              }
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.01 } }
                  : { height: 0, opacity: 0, transition: { duration: 0.16, ease: EASE_OUT } }
              }
              className="overflow-hidden"
            >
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
                            href={`/keys?provider=${encodeURIComponent(provider.id)}`}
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
            </motion.div>
          )}
        </AnimatePresence>
      </section>
    </div>
  );
}
