'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  ChevronDown,
  ExternalLink,
  KeyRound,
  Rss,
  Search,
  Shield,
  X,
} from 'lucide-react';
import { ALL_MODELS, PROVIDER_METADATA, type ProviderMetadata } from '@wireseal/shared/models';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { countLiveCatalogModels } from '@/lib/live-availability';
import { useWireseal } from './app-providers';
import { BrandIcon, getModelBrandKey } from './brand-icon';
import { Sparkline24h } from './sparkline-24h';
import { AnimatedNumber } from './animated-number';
import { EASE_DRAWER, EASE_OUT, getWaveDelay, SPRING_CONTROL } from '@/lib/motion';
import { formatMessage } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { cn, formatContextLength, formatModelMaker, formatPrivacyPolicyBadge } from '@/lib/utils';
import { formatProviderShort, isModelOAuthAccessible } from '@/lib/catalog-utils';

type StatusFilter = 'all' | 'online' | 'zdr' | 'oauth';

const MIN_STATUS_SAMPLE_THRESHOLD = 5;

const FILTER_TABS: readonly { readonly id: StatusFilter; readonly label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'online', label: 'Online' },
  { id: 'zdr', label: 'ZDR-Only' },
  { id: 'oauth', label: '1-Click OAuth' },
];

function formatCompactLimitSummary(
  entry: EnrichedModelEntry,
  primaryMeta: ProviderMetadata | undefined,
): string {
  const provider = formatProviderShort(entry.activeProvider);
  const reset = entry.model.resetSchedule;
  switch (entry.activeProvider) {
    case 'openrouter':
      return `${provider} · 50–1,000 req/d (${reset})`;
    case 'google-ai-studio':
      return `${provider} · 250–1,500 req/d (${reset})`;
    case 'nvidia-nim':
      return `${provider} · ~40 rpm eval`;
    case 'groq':
      return `${provider} · 100 req/d/model (${reset})`;
    case 'kilo-gateway':
      return `${provider} · $0 free tier (${reset})`;
    case 'cloudflare-workers-ai':
      return 'Cloudflare · 10K Neurons/d (ZDR)';
    case 'requesty':
      return 'Requesty · 200 req/d (00:00 UTC)';
    case 'cohere':
      return 'Cohere · 1,000 req/mo (Monthly)';
    case 'vaaya':
      return 'Vaaya · 200K tok/d (18:30 UTC)';
    case 'clod':
      return 'CLōD · 50 req/d ZDR (00:00 UTC)';
    case 'freeinference':
      return 'Harvard · 1M-ctx daily (00:00 UTC)';
    case 'orcarouter':
      return 'OrcaRouter · 50 req/d (00:00 UTC)';
    case 'bazaarlink':
      return 'BazaarLink · 60 units/d (00:00 UTC)';
    case 'nous-portal':
      return 'Nous Portal · 500K TPM ZDR';
    case 'amd-token-factory':
      return 'AMD ROCm · Daily points (00:00 CST)';
    case 'modelscope':
      return 'ModelScope · 2,000 req/d (CN KYC)';
    case 'elevenlabs':
      return 'ElevenLabs · 10K cr/mo (Monthly)';
    case 'cartesia':
      return 'Cartesia · 20K cr/mo (Monthly)';
    case 'inworld':
      return 'Inworld · 70m TTS / 400m STT (Monthly)';
    case 'fish-audio':
      return 'Fish Audio · Monthly Free TTS';
    case 'coarena':
      return 'CoArena · 4 Free GPT-6 Models';
    case 'kado':
      return 'Kado · 1,000 req/d (Ad-Funded)';
    case 'aihorde':
      return 'AI Horde · Remote GPUs (Zero Signup)';
    case 'blockrun':
      return 'BlockRun · Remote Pool (Zero Signup)';
    case 'munito':
      return 'Munito · Free BYOK ZDR';
    case 'tokenrouter':
      return 'TokenRouter · Free BYOK ZDR';
    case 'dl-new':
      return 'DL.new · 10M tok/wk';
    case 'kitani':
      return 'Kitani · Bittensor 200 req/d';
    case 'tokenharbor':
      return 'TokenHarbor · 60 RPM (7d Pool)';
    case 'zro':
      return 'Zro · Free Pool';
    case 'waterfall':
      return 'Waterfall · 16 Free Models';
    case 'llmtr':
      return 'LLMTR · 14 Free Models';
    case 'gonka':
      return 'Gonka · 1.2M tok/mo';
    case 'runcrate':
      return 'Runcrate · Weekly Free Pool';
    case 'routeway':
      return 'Routeway · 200 req/d';
    case 'merkium':
      return 'Merkium · Charon & Neptune ZDR';
    case 'opentyphoon':
      return 'OpenTyphoon · 200 RPM Lab';
    case 'plugsky':
      return 'Plugsky · Free Pool';
    case 'malibu':
      return 'Malibu · 1M tok/d';
    case 'synap402':
      return 'Synap402 · Free BYOK ZDR';
    case 'moondream':
      return 'Moondream · 5K req/d Vision/OCR';
    case 'inpherio':
      return 'Inpherio · 25 req/d (00:00 UTC)';
    case 'siliconflow':
      return 'SiliconFlow · Opt-in CN BYOK';
    default:
      return primaryMeta
        ? `${provider} · ${reset}`
        : `${provider} · ${reset}`;
  }
}

export function StatusRegistry() {
  const { directory, openKeyModal, openProofForModel } = useWireseal();
  const { t } = useI18n();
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

  const summary = React.useMemo(() => {
    let online = 0;
    let offline = 0;
    let pruned = 0;
    let zdr = 0;
    let oauth = 0;
    let observedCalls = 0;
    for (const entry of directory.models) {
      if (entry.healthState === 'pruned') {
        pruned++;
        offline++;
      } else if (entry.liveAvailable) {
        online++;
      } else {
        offline++;
      }
      if (entry.model.routes.some((r) => r.privacyPolicy === 'zdr')) zdr++;
      if (isModelOAuthAccessible(entry.model)) oauth++;
      observedCalls += entry.passive.observedCalls24h;
    }
    return { online, offline, pruned, zdr, oauth, observedCalls };
  }, [directory.models]);

  const catalogCounts = React.useMemo(
    () => countLiveCatalogModels(directory.models, directory.offlineProviders),
    [directory.models, directory.offlineProviders],
  );
  const totalLlmDenominator = Math.max(directory.models.length, ALL_MODELS.length);
  const belowSampleThreshold = summary.observedCalls < MIN_STATUS_SAMPLE_THRESHOLD;

  const filteredModels = React.useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return directory.models.filter((entry) => {
      if (filter === 'online' && !entry.liveAvailable) return false;
      if (filter === 'zdr' && !entry.model.routes.some((r) => r.privacyPolicy === 'zdr')) {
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
    });
  }, [directory.models, filter, deferredSearchQuery]);

  return (
    <div className="mx-auto w-full max-w-[1360px] space-y-7 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div>
          <h1 className="text-2xl font-semibold leading-tight tracking-[-0.025em] text-foreground sm:text-[28px]">
            {t.status.title}
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {formatMessage(t.status.subtitleTemplate, {
              models: catalogCounts.totalCatalog,
              llms: totalLlmDenominator,
              providers: directory.providers.length,
            })}{' '}
            <span dir="ltr" className="font-mono text-[11px] text-secondary-foreground">
              ({totalLlmDenominator} LLMs + {MEDIA_MODELS.length} Multimodal/Decision ={' '}
              {catalogCounts.totalCatalog} total)
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 font-mono text-xs">
          <a
            href="/api/status"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
          >
            JSON
            <ExternalLink className="size-3" />
          </a>
          <a
            href="/api/incidents?format=rss"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
          >
            <Rss className="size-3 text-verified" />
            RSS
          </a>
        </div>
      </header>

      {/* Borderless Summary Strip (Direct on Canvas — Zero Gray Box) */}
      <section className="grid grid-cols-2 gap-6 border-b border-border pb-5 sm:grid-cols-4">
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
          <div className="text-xs text-muted-foreground">{t.status.liveModels}</div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2 font-mono text-lg font-semibold tabular-nums">
            <span dir="ltr" className="text-verified">
              {summary.online}/{totalLlmDenominator} LLMs
            </span>
            <span dir="ltr" className="text-[11px] font-normal text-muted-foreground">
              ({catalogCounts.liveTotal}/{catalogCounts.totalCatalog} total)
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
          <div className="text-xs text-muted-foreground">{t.status.zdrCapable}</div>
          <div className="mt-1 inline-flex items-baseline gap-1.5 font-mono text-lg font-semibold text-foreground tabular-nums">
            <span dir="ltr">
              <AnimatedNumber value={summary.zdr} />/{totalLlmDenominator}
            </span>
            <span className="text-xs font-normal text-muted-foreground">{t.status.noTraining}</span>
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
          <div className="text-xs text-muted-foreground">{t.status.oauthModels}</div>
          <div className="mt-1 inline-flex items-baseline gap-1.5 font-mono text-lg font-semibold text-foreground tabular-nums">
            <span dir="ltr">
              <AnimatedNumber value={summary.oauth} />/{totalLlmDenominator}
            </span>
            <span className="text-xs font-normal text-muted-foreground">{t.status.zeroCard}</span>
          </div>
        </motion.div>

        <motion.div
          initial={reduceMotion ? false : { opacity: 0, transform: 'translateY(6px)' }}
          animate={{
            opacity: 1,
            transform: 'translateY(0px)',
            transition: {
              duration: reduceMotion ? 0.01 : 0.2,
              delay: getWaveDelay(3, reduceMotion),
              ease: EASE_OUT,
            },
          }}
        >
          <div className="text-xs text-muted-foreground">{t.status.observedCalls}</div>
          <div className="mt-1 inline-flex flex-wrap items-baseline gap-2 font-mono text-lg font-semibold tabular-nums">
            <AnimatedNumber value={summary.observedCalls} className="text-foreground" />
            {belowSampleThreshold ? (
              <span className="text-[11px] font-normal text-muted-foreground">
                Below threshold (&lt;{MIN_STATUS_SAMPLE_THRESHOLD} samples)
              </span>
            ) : (
              <span className="text-xs font-normal text-verified">
                {directory.incidents.length} {t.status.swaps}
              </span>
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
            aria-label="Status filter tabs"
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
                  onClick={() => setFilter(tab.id)}
                  className={cn(
                    'relative shrink-0 cursor-pointer whitespace-nowrap pb-3 text-xs font-medium transition-colors duration-150',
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
            aria-label="Filter status registry"
            className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear filter"
              className="cursor-pointer text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Mobile Stacked Layout (<768px — zero horizontal overflow on 390px) */}
      <section aria-label="Live status cards" className="divide-y divide-border border-y border-border md:hidden">
        {filteredModels.map((entry) => {
          const primaryMeta = PROVIDER_METADATA[entry.activeProvider];
          const hasZdrRoute = entry.model.routes.some((r) => r.privacyPolicy === 'zdr');
          const hasLogsNoTrainRoute =
            !hasZdrRoute &&
            entry.model.routes.some((r) => r.privacyPolicy === 'upstream-logs-no-train');
          const brandKey = getModelBrandKey(entry.model);
          const limitLine = formatCompactLimitSummary(entry, primaryMeta);
          const routeCountExtra =
            entry.model.routes.length > 1 ? ` +${entry.model.routes.length - 1}` : '';
          const rowLowSample = entry.passive.observedCalls24h < MIN_STATUS_SAMPLE_THRESHOLD;

          return (
            <article key={entry.model.id} className="space-y-2.5 py-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <BrandIcon brandKey={brandKey} size={15} className="shrink-0 text-foreground" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span dir="ltr" className="truncate text-[13px] font-semibold text-foreground">
                        {entry.model.name}
                      </span>
                      <span dir="ltr" className="font-mono text-[10.5px] text-muted-foreground">
                        {formatContextLength(entry.model.contextLength)}
                      </span>
                    </div>
                    <div dir="ltr" className="truncate font-mono text-[10px] text-muted-foreground">
                      {entry.model.id}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => openKeyModal(entry.model.id)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover"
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
                  className="inline-flex cursor-pointer items-center gap-1.5 font-mono hover:underline underline-offset-4"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      entry.liveAvailable && entry.healthState !== 'pruned'
                        ? entry.healthState === 'degraded'
                          ? 'bg-degraded'
                          : rowLowSample && entry.verificationState !== 'challenge-verified'
                            ? 'bg-muted-foreground'
                            : 'bg-verified'
                        : 'border border-failed bg-transparent',
                    )}
                  />
                  {entry.healthState === 'pruned' ? (
                    <span className="text-failed">Pruned / Offline</span>
                  ) : !entry.liveAvailable ? (
                    <span className="text-failed">{t.common.offline}</span>
                  ) : entry.healthState === 'degraded' ? (
                    <span className="text-degraded">Degraded</span>
                  ) : entry.verificationState === 'challenge-verified' ? (
                    <span className="text-verified">Verified</span>
                  ) : entry.verificationState === 'traffic-observed' && !rowLowSample ? (
                    <span className="text-verified">
                      Online ({entry.passive.observedCalls24h})
                    </span>
                  ) : (
                    <span className="text-secondary-foreground">
                      {t.common.online} · {entry.passive.observedCalls24h} samples
                    </span>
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
                  {hasZdrRoute ? (
                    <span className="inline-flex items-center gap-1 font-medium text-verified">
                      <Shield className="size-3 shrink-0" />
                      {t.common.zdr}
                    </span>
                  ) : hasLogsNoTrainRoute ? (
                    <span className="text-secondary-foreground">Logs · No Train</span>
                  ) : (
                    <span className="text-degraded">Non-ZDR</span>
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

              {entry.prunedReason && (entry.healthState === 'pruned' || !entry.liveAvailable) && (
                <div dir="ltr" className="font-mono text-[10px] text-failed">
                  {entry.prunedReason}
                </div>
              )}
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
            aria-label="Live model status and limits table"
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
              const hasZdrRoute = entry.model.routes.some((r) => r.privacyPolicy === 'zdr');
              const hasLogsNoTrainRoute =
                !hasZdrRoute &&
                entry.model.routes.some((r) => r.privacyPolicy === 'upstream-logs-no-train');
              const brandKey = getModelBrandKey(entry.model);
              const limitLine = formatCompactLimitSummary(entry, primaryMeta);
              const routeCountExtra =
                entry.model.routes.length > 1 ? ` +${entry.model.routes.length - 1}` : '';

              return (
                <tr key={entry.model.id} className="group transition-colors hover:bg-surface-hover">
                  {/* Model + BrandIcon */}
                  <td className="sticky start-0 z-10 bg-background py-3 pe-4 after:pointer-events-none after:absolute after:inset-0 after:transition-colors group-hover:after:bg-surface-hover">
                    <div className="relative z-10 flex items-center gap-2.5">
                      <BrandIcon brandKey={brandKey} size={14} className="shrink-0 text-foreground" />
                      <div className="min-w-0 leading-tight">
                        <div className="flex items-center gap-2">
                          <span dir="ltr" className="truncate text-[13.5px] font-medium text-foreground">
                            {entry.model.name}
                          </span>
                          <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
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
                        className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-xs hover:underline underline-offset-4"
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'size-1.5 shrink-0 rounded-full',
                            entry.liveAvailable && entry.healthState !== 'pruned'
                              ? entry.healthState === 'degraded'
                                ? 'bg-degraded'
                                : entry.verificationState === 'challenge-verified' ||
                                    entry.passive.observedCalls24h >= MIN_STATUS_SAMPLE_THRESHOLD
                                  ? 'bg-verified'
                                  : 'bg-muted-foreground'
                              : 'border border-failed bg-transparent',
                          )}
                        />
                        {entry.healthState === 'pruned' ? (
                          <span className="text-failed">Pruned / Offline</span>
                        ) : !entry.liveAvailable ? (
                          <span className="text-failed">{t.common.offline}</span>
                        ) : entry.healthState === 'degraded' ? (
                          <span className="text-degraded">Degraded</span>
                        ) : entry.verificationState === 'challenge-verified' ? (
                          <span className="text-verified">Verified</span>
                        ) : entry.verificationState === 'traffic-observed' &&
                          entry.passive.observedCalls24h >= MIN_STATUS_SAMPLE_THRESHOLD ? (
                          <span className="text-verified">
                            Online ({entry.passive.observedCalls24h})
                          </span>
                        ) : (
                          <span className="text-secondary-foreground">
                            {t.common.online} · {entry.passive.observedCalls24h} samples
                          </span>
                        )}
                      </button>
                      {entry.prunedReason && (entry.healthState === 'pruned' || !entry.liveAvailable) && (
                        <div
                          dir="ltr"
                          className="max-w-[200px] truncate font-mono text-[10px] text-muted-foreground"
                          title={entry.prunedReason}
                        >
                          {entry.prunedReason}
                        </div>
                      )}
                    </div>
                  </td>

                  {/* 24h Sparkline */}
                  <td className="whitespace-nowrap px-3 py-3">
                    <Sparkline24h
                      buckets={entry.hourly24h}
                      modelName={entry.model.name}
                      liveAvailable={entry.liveAvailable}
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
                    {hasZdrRoute ? (
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-verified">
                        <Shield className="size-3 shrink-0" />
                        {t.common.zdr}
                      </span>
                    ) : hasLogsNoTrainRoute ? (
                      <span className="font-mono text-[11px] text-secondary-foreground">
                        Logs · No Train
                      </span>
                    ) : (
                      <span className="font-mono text-[11px] text-degraded">
                        Non-ZDR / Trains
                      </span>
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
                    href="/keys"
                    className="inline-flex items-center gap-1 text-xs font-medium text-foreground hover:underline underline-offset-4"
                  >
                    <span>{t.status.connectInKeys}</span>
                    <ArrowRight className="size-3 shrink-0" />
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
                              {(() => {
                                const badge = formatPrivacyPolicyBadge(provider.privacyPolicy);
                                return (
                                  <span
                                    title={badge.detail}
                                    className={cn(
                                      badge.tone === 'verified'
                                        ? 'text-verified'
                                        : badge.tone === 'neutral'
                                          ? 'text-secondary-foreground'
                                          : 'text-degraded',
                                    )}
                                  >
                                    {badge.policy === 'zdr' ? t.common.zdr : badge.label}
                                  </span>
                                );
                              })()}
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
                            <ArrowRight className="size-3 shrink-0" />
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
