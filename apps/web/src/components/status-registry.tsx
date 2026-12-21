'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  ExternalLink,
  KeyRound,
  Rss,
  Search,
  Shield,
  X,
} from 'lucide-react';
import { PROVIDER_METADATA, type ProviderMetadata } from '@wireseal/shared/models';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { useWireseal } from './app-providers';
import { BrandIcon, getModelBrandKey } from './brand-icon';
import { Sparkline24h } from './sparkline-24h';
import { Badge } from './ui/badge';
import { SPRING_CONTROL } from '@/lib/motion';
import { formatMessage } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import {
  cn,
  formatContextLength,
  formatModelMaker,
  formatProviderShort,
  isModelOAuthAccessible,
} from '@/lib/utils';

type StatusFilter = 'all' | 'online' | 'zdr' | 'oauth';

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
    case 'pollinations-byop':
      return `${provider} · Starter Pollen (30d)`;
    case 'openrouter':
      return `${provider} · 50 req/d (${reset})`;
    case 'google-ai-studio':
      return `${provider} · 1,000 req/d (${reset})`;
    case 'nvidia-nim':
      return `${provider} · 40 rpm trial`;
    case 'groq':
      return `${provider} · 1,000 req/d (${reset})`;
    case 'kilo-gateway':
      return `${provider} · Free tier (${reset})`;
    case 'sambanova':
      return `${provider} · Free daily (${reset})`;
    case 'cloudflare-workers-ai':
      return 'Cloudflare · 10K Neurons/d (ZDR)';
    case 'requesty':
      return 'Requesty · 200 req/d (00:00 UTC)';
    case 'z-ai':
      return 'Z.ai · $0 Flash (Concurrency)';
    case 'cohere':
      return 'Cohere · 1,000 req/mo (Trial)';
    case 'modelscope':
      return 'ModelScope · 2,000 req/d (CN KYC)';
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

  const summary = React.useMemo(() => {
    let online = 0;
    let offline = 0;
    let zdr = 0;
    let oauth = 0;
    let observedCalls = 0;
    for (const entry of directory.models) {
      if (entry.liveAvailable) online++;
      else offline++;
      if (entry.model.routes.some((r) => r.privacyPolicy === 'zdr')) zdr++;
      if (isModelOAuthAccessible(entry.model)) oauth++;
      observedCalls += entry.passive.observedCalls24h;
    }
    return { online, offline, zdr, oauth, observedCalls };
  }, [directory.models]);

  const filteredModels = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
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
  }, [directory.models, filter, searchQuery]);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 p-5 sm:p-8">
      {/* Header (Clean direct h1, zero eyebrow kicker) */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            {t.status.title}
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {formatMessage(t.status.subtitleTemplate, {
              models: directory.models.length,
              providers: directory.providers.length,
            })}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          <a
            href="/api/status"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
          >
            JSON /api/status
            <ExternalLink className="size-3" />
          </a>
          <a
            href="/api/incidents?format=rss"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
          >
            <Rss className="size-3 text-verified" />
            Incidents RSS
          </a>
        </div>
      </header>

      {/* Single Divided Summary Strip */}
      <section className="grid grid-cols-2 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface backdrop-blur-xl sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-3">
          <div className="text-[11px] text-muted-foreground">{t.status.liveModels}</div>
          <div className="mt-0.5 flex items-baseline gap-2 font-mono text-base font-semibold tabular-nums">
            <span dir="ltr" className="text-verified">
              {summary.online}/{directory.models.length}
            </span>
            {summary.offline > 0 && (
              <span className="text-xs font-normal text-failed">
                {summary.offline} {t.common.offline}
              </span>
            )}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] text-muted-foreground">{t.status.zdrCapable}</div>
          <div className="mt-0.5 inline-flex items-baseline gap-1.5 font-mono text-base font-semibold text-foreground tabular-nums">
            <span dir="ltr">{summary.zdr}</span>
            <span className="text-xs font-normal text-muted-foreground">{t.status.noTraining}</span>
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] text-muted-foreground">{t.status.oauthModels}</div>
          <div className="mt-0.5 inline-flex items-baseline gap-1.5 font-mono text-base font-semibold text-foreground tabular-nums">
            <span dir="ltr">{summary.oauth}</span>
            <span className="text-xs font-normal text-muted-foreground">{t.status.zeroCard}</span>
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] text-muted-foreground">{t.status.observedCalls}</div>
          <div className="mt-0.5 inline-flex items-baseline gap-2 font-mono text-base font-semibold tabular-nums">
            <span dir="ltr" className="text-foreground">
              {summary.observedCalls}
            </span>
            <span className="text-xs font-normal text-verified">
              {directory.incidents.length} {t.status.swaps}
            </span>
          </div>
        </div>
      </section>

      {/* Filter Tabs + Inline Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <LayoutGroup id="status-filter-tabs">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-border bg-surface p-1 text-xs backdrop-blur-xl">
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
                    'relative min-h-7 cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors duration-150',
                    active
                      ? 'font-semibold text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="status-filter-pill"
                      aria-hidden="true"
                      transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                      className="pointer-events-none absolute inset-0 rounded-lg bg-primary"
                    />
                  )}
                  <span className="relative z-10">{tabLabel}</span>
                </button>
              );
            })}
          </div>
        </LayoutGroup>

        <div className="flex h-9 w-full items-center gap-2 rounded-xl border border-border bg-surface px-3 backdrop-blur-xl focus-within:border-border-strong focus-within:ring-2 focus-within:ring-foreground/50 sm:w-72">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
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

      {/* Crisp ~45px Curated Live Registry Table */}
      <section className="overflow-hidden rounded-2xl border border-border bg-surface backdrop-blur-xl">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[10.5px] uppercase tracking-wider text-muted-foreground">
                <th className="sticky start-0 z-10 border-e border-border/60 bg-surface-solid px-4 py-2.5 text-start font-medium xl:border-e-0">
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
                <th className="whitespace-nowrap px-4 py-2.5 text-end font-medium">
                  {t.status.colAction}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredModels.map((entry) => {
                const primaryMeta = PROVIDER_METADATA[entry.activeProvider];
                const hasZdrRoute = entry.model.routes.some((r) => r.privacyPolicy === 'zdr');
                const brandKey = getModelBrandKey(entry.model);
                const limitLine = formatCompactLimitSummary(entry, primaryMeta);
                const routeCountExtra =
                  entry.model.routes.length > 1 ? ` +${entry.model.routes.length - 1}` : '';

                return (
                  <tr key={entry.model.id} className="group transition-colors hover:bg-surface-hover">
                    {/* Model + BrandIcon + Optional Inline Quantization Tag */}
                    <td className="sticky start-0 z-10 border-e border-border/60 bg-surface-solid px-4 py-2 after:pointer-events-none after:absolute after:inset-0 after:transition-colors group-hover:after:bg-surface-hover xl:border-e-0">
                      <div className="relative z-10 flex items-center gap-2.5">
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-inset text-foreground">
                          <BrandIcon brandKey={brandKey} size={13} />
                        </span>
                        <div className="min-w-0 leading-tight">
                          <div className="flex items-center gap-1.5">
                            <span dir="ltr" className="truncate text-xs font-semibold text-foreground">
                              {entry.model.name}
                            </span>
                            <span dir="ltr" className="font-mono text-[10px] text-muted-foreground">
                              {formatContextLength(entry.model.contextLength)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span
                              dir="ltr"
                              className="truncate font-mono text-[10px] text-muted-foreground"
                            >
                              {entry.model.id}
                            </span>
                            {entry.quantization && (
                              <span
                                dir="ltr"
                                className="shrink-0 font-mono text-[9.5px] text-verified"
                                title={`FP8+ ${Math.round(entry.quantization.fp8PlusPct)}% · 4-bit ${Math.round(entry.quantization.fourBitPct)}%`}
                              >
                                FP8+
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Merged Status + Verification Column */}
                    <td className="whitespace-nowrap px-3 py-2">
                      <button
                        type="button"
                        onClick={() => openProofForModel(entry.model.id)}
                        className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11px] hover:underline underline-offset-4"
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'size-1.5 shrink-0 rounded-full',
                            entry.liveAvailable ? 'bg-verified' : 'border border-failed bg-transparent',
                          )}
                        />
                        {!entry.liveAvailable ? (
                          <span className="text-failed">{t.common.offline}</span>
                        ) : entry.verificationState === 'challenge-verified' ? (
                          <span className="text-verified">
                            Verified{entry.trustScore ? ` (${entry.trustScore.total})` : ''}
                          </span>
                        ) : entry.verificationState === 'traffic-observed' ? (
                          <span className="text-verified">
                            Observed ({entry.passive.observedCalls24h})
                          </span>
                        ) : (
                          <span className="text-foreground">
                            {t.common.online}{' '}
                            <span className="text-muted-foreground">· Catalog</span>
                          </span>
                        )}
                      </button>
                    </td>

                    {/* 24h Sparkline (Idle hairline when 0 calls, 24-bar SVG when active) */}
                    <td className="whitespace-nowrap px-3 py-2">
                      <Sparkline24h
                        buckets={entry.hourly24h}
                        modelName={entry.model.name}
                        liveAvailable={entry.liveAvailable}
                        variant="compact"
                      />
                    </td>

                    {/* Real p50 TTFT & tok/s (single clean line) */}
                    <td className="whitespace-nowrap px-3 py-2 text-end font-mono text-[11px] tabular-nums">
                      <span dir="ltr" className="text-foreground">
                        {entry.passive.p50TtftMs !== null
                          ? `${Math.round(entry.passive.p50TtftMs)}ms`
                          : '—'}
                      </span>
                      <span dir="ltr" className="ms-1.5 text-[10px] text-muted-foreground">
                        {entry.passive.p50TokPerSec !== null
                          ? `${Math.round(entry.passive.p50TokPerSec)} t/s`
                          : `${entry.model.typicalTokPerSec} t/s`}
                      </span>
                    </td>

                    {/* Privacy: ZDR vs Logs/Trains */}
                    <td className="whitespace-nowrap px-3 py-2">
                      {hasZdrRoute ? (
                        <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-medium text-verified">
                          <Shield className="size-3 shrink-0" />
                          {t.common.zdr}
                        </span>
                      ) : (
                        <span className="font-mono text-[10.5px] text-degraded">
                          {t.status.logsTrains}
                        </span>
                      )}
                    </td>

                    {/* Concise Un-Truncated Single Limit Line (Full detail in title tooltip) */}
                    <td
                      className="whitespace-nowrap px-3 py-2 font-mono text-[10.5px] text-secondary-foreground"
                      title={primaryMeta?.freeLimits}
                    >
                      <span dir="ltr">
                        {limitLine}
                        {routeCountExtra && (
                          <span className="text-muted-foreground">{routeCountExtra}</span>
                        )}
                      </span>
                    </td>

                    {/* 1-Click Get Key CTA */}
                    <td className="whitespace-nowrap px-4 py-2 text-end">
                      <button
                        type="button"
                        onClick={() => openKeyModal(entry.model.id)}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-primary px-2.5 text-[11px] font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                      >
                        <KeyRound className="size-3 shrink-0" />
                        {t.common.getKey}
                      </button>
                    </td>
                  </tr>
                );
              })}

              {filteredModels.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-xs text-muted-foreground">
                    {t.status.noMatchingModels}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Approved Zero-Card Providers Reference Grid */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {formatMessage(t.status.zeroCardProvidersTitle, { count: directory.providers.length })}
          </h2>
          <Link
            href="/keys"
            className="inline-flex items-center gap-1 text-xs font-medium text-foreground underline underline-offset-4 hover:opacity-85"
          >
            <span>{t.status.connectInKeys}</span>
            <ArrowRight className="size-3 shrink-0 rtl:rotate-180" />
          </Link>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {directory.providers.map((provider) => {
            const count = directory.models.filter((e) =>
              e.model.routes.some((r) => r.provider === provider.id),
            ).length;
            return (
              <div
                key={provider.id}
                className="flex flex-col justify-between gap-2.5 rounded-2xl border border-border bg-surface p-4 backdrop-blur-xl"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span dir="ltr" className="text-xs font-semibold text-foreground">
                      {provider.name}
                    </span>
                    <div className="flex items-center gap-1">
                      <Badge variant="neutral" className="font-mono text-[9.5px]">
                        {count} {t.status.modelsSuffix}
                      </Badge>
                      <Badge
                        variant={provider.privacyPolicy === 'zdr' ? 'verified' : 'degraded'}
                        className="text-[9.5px]"
                      >
                        {provider.privacyPolicy === 'zdr' ? t.common.zdr : t.status.logsTrains}
                      </Badge>
                    </div>
                  </div>
                  <p dir="ltr" className="text-[11px] leading-snug text-muted-foreground">
                    {provider.freeLimits}
                  </p>
                </div>

                <div className="flex items-center justify-between border-t border-border pt-2 font-mono text-[10px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <span>{t.status.resetLabel}</span>
                    <span dir="ltr">{provider.resetSchedule}</span>
                  </span>
                  <Link
                    href={`/keys?provider=${encodeURIComponent(provider.id)}`}
                    className="inline-flex items-center gap-1 font-sans text-[11px] font-medium text-foreground hover:underline underline-offset-4"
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
      </section>
    </div>
  );
}
