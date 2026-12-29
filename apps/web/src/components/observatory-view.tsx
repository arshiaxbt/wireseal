// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import { isObservatorySnapshot, type ObservatorySnapshot } from '@/lib/observatory-snapshot';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { AnimatePresence, motion } from 'motion/react';
import { SPRING_CONTROL, fadeMotion } from '@/lib/motion';
import { workspaceLayout, workspaceAction, pageSubtitle } from '@/lib/page-layout';
import * as React from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpDown,
  ArrowUp,
  ArrowUpRight,
  Clock,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { formatMessage } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import { getModelPageHref } from '@/lib/model-slugs';
import { cn } from '@/lib/utils';
import { CopyButton } from './copy-button';
import { WorkspaceHeaderStrip } from './workspace-header-strip';
import { ViewModeTabs } from './view-mode-tabs';
import { formatObservatoryExport } from './observatory-export';
import { summarizeObservatoryIntegrity, type IntegrityRoute } from './observatory-integrity';

const MIN_GLOBAL_OBSERVATORY_SAMPLES = 10;
const MIN_ROW_OBSERVATORY_SAMPLES = 5;
const VERIFY_LOG_COMMAND = 'npx wireseal-verify log-verify --api https://api.wireseal.dev';
const INTEGRITY_PREVIEW_SIZE = 4;

export type {
  ObservatoryProviderRow,
  ObservatoryModelRouteRow,
  ObservatorySnapshot,
} from '@/lib/observatory-snapshot';

function IntegrityTracker({ data }: { readonly data: ObservatorySnapshot | null }) {
  const { t, locale } = useI18n();
  const labels = t.observatory;
  const reduced = useReducedMotion();
  const [expanded, setExpanded] = React.useState(false);
  const { providers, verifiedProviders, silentSwapCount24h } = React.useMemo(
    () => summarizeObservatoryIntegrity(data?.integrity_routes ?? []),
    [data?.integrity_routes],
  );
  const visible = providers.slice(0, expanded ? providers.length : INTEGRITY_PREVIEW_SIZE);
  // Keep the strongest verified result visible even when alerts fill the preview.
  if (!expanded && verifiedProviders > 0 && !visible.some((p) => p.verified)) {
    visible[visible.length - 1] = providers.find((p) => p.verified)!;
  }
  const hasData = providers.length > 0;
  const hasAlerts = providers.some((p) => p.flaggedRoutes.length > 0);
  const canExpand =
    providers.length > INTEGRITY_PREVIEW_SIZE || providers.some((p) => p.flaggedRoutes.length > 1);
  const names = React.useMemo(
    () => new Map(data?.providers.map((p) => [p.provider, p.name])),
    [data?.providers],
  );

  function renderRow(row: (typeof providers)[number] | IntegrityRoute, providerName?: string) {
    const flagged = 'flaggedRoutes' in row ? row.flaggedRoutes.length > 0 : true;
    const verified = 'verified' in row && row.verified;
    const rate = row.modelMatchPct;
    const match =
      rate == null
        ? '—'
        : rate > 99.99 && (rate < 100 || row.silentSwapCount24h > 0)
          ? '<100%'
          : `${rate.toLocaleString(locale, { maximumFractionDigits: 2 })}%`;
    const model = row.modelId && (
      <bdi
        dir="ltr"
        title={row.modelId}
        className="block min-w-0 truncate font-mono font-normal text-muted-foreground rtl:text-right"
      >
        {row.modelId}
      </bdi>
    );
    const swapProvider = row.swapProviders?.[0];
    const swapOn =
      !row.provider && swapProvider
        ? formatMessage(labels.swapOnTemplate, {
            provider: names.get(swapProvider) ?? swapProvider,
          })
        : null;
    const proof = row.receiptId && (
      <Link
        href={localizePath(`/verify?receipt=${encodeURIComponent(row.receiptId)}`, locale)}
        prefetch={false}
        title={labels.verifyReceipt}
        aria-label={[swapOn ?? providerName, row.modelId, labels.verifyReceipt]
          .filter(Boolean)
          .join(' · ')}
        className="inline-flex min-w-0 max-w-full items-center gap-1 align-middle hover:underline"
      >
        <span className="truncate">{swapOn ?? providerName ?? model}</span>
        <ArrowUpRight aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      </Link>
    );
    return (
      <React.Fragment key={providerName ? 'provider' : row.modelId}>
        <tr className={cn('border-t border-border/60', providerName && model && '[&>td]:pt-2')}>
          <th
            scope="row"
            className={cn(
              'min-w-0 truncate py-2 ps-3 pe-1 text-start font-medium rtl:text-right',
              !providerName && 'ps-5',
              providerName && model && 'pb-0',
            )}
          >
            {swapOn ? providerName : proof || providerName || model}
          </th>
          <td className="text-muted-foreground">
            <bdi dir="ltr">{row.observedCalls24h.toLocaleString(locale)}</bdi>
          </td>
          <td className={cn(verified && 'text-verified', flagged && 'text-degraded')}>
            {verified && <span className="sr-only">{t.common.verified} </span>}
            {flagged && (
              <span className="sr-only">
                {row.silentSwapCount24h > 0
                  ? t.proofDrawer.silentSwap
                  : t.proofDrawer.mismatch}{' '}
              </span>
            )}
            <bdi dir="ltr">{match}</bdi>
          </td>
          <td className={cn('pe-3', row.silentSwapCount24h > 0 && 'text-degraded')}>
            <bdi dir="ltr">{row.silentSwapCount24h.toLocaleString(locale)}</bdi>
          </td>
        </tr>
        {providerName && model && (
          <tr>
            <td colSpan={4} className="min-w-0 px-3 pb-2 text-start">
              <div className="flex min-w-0 items-center justify-between gap-3">
                <div className="min-w-0 flex-1">{model}</div>
                {swapOn && <span className="max-w-[48%] min-w-0 shrink-0">{proof}</span>}
              </div>
            </td>
          </tr>
        )}
      </React.Fragment>
    );
  }

  return (
    <section aria-labelledby="integrity-title" className="min-w-0 space-y-2.5 text-xs">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id="integrity-title" className="flex min-w-0 items-center gap-1.5 font-semibold">
          <ShieldCheck aria-hidden className="size-3.5 shrink-0 text-verified" />
          {labels.integrityTitle}
        </h2>
        <span className="text-[11px] text-muted-foreground">{labels.integritySource}</span>
      </div>
      <div className="min-w-0 rounded-2xl border border-border">
        <dl className="grid min-w-0 grid-cols-2 gap-y-3 rounded-t-2xl bg-surface py-3 text-[11px] text-muted-foreground lg:grid-cols-[1fr_1.2fr_2.4fr]">
          <div className="flex min-w-0 flex-col justify-between px-3">
            <dt>{labels.verifiedProviders}</dt>
            <dd
              className={cn(
                'mt-1 font-mono text-lg font-semibold tabular-nums',
                verifiedProviders > 0 && 'text-verified',
              )}
            >
              <bdi dir="ltr">{hasData ? verifiedProviders.toLocaleString(locale) : '—'}</bdi>
            </dd>
          </div>
          <div className="flex min-w-0 flex-col justify-between border-s border-border px-3">
            <dt>{labels.swapAlerts}</dt>
            <dd
              className={cn(
                'mt-1 font-mono text-lg font-semibold tabular-nums',
                silentSwapCount24h > 0 && 'text-degraded',
              )}
            >
              <bdi dir="ltr">{hasData ? silentSwapCount24h.toLocaleString(locale) : '—'}</bdi>
            </dd>
          </div>
          <div className="col-span-2 min-w-0 border-border px-3 lg:col-span-1 lg:border-s">
            <dt>{labels.verifyLog}</dt>
            <dd className="mt-1 flex min-w-0 items-center justify-between gap-2">
              <code
                dir="ltr"
                className="min-w-0 select-all font-mono text-foreground [overflow-wrap:anywhere]"
              >
                {VERIFY_LOG_COMMAND}
              </code>
              <CopyButton
                iconOnly
                value={VERIFY_LOG_COMMAND}
                label={labels.copyLogCommand}
                copiedLabel={t.common.copied}
                className="size-9"
              />
            </dd>
          </div>
        </dl>
        {!hasAlerts && (
          <p className="border-t border-border px-3 py-2 text-muted-foreground">
            {hasData ? labels.noSwaps : labels.awaitingChecks}
          </p>
        )}
        {hasData && (
          <table className="w-full min-w-0 table-fixed border-t border-border text-end text-[11px] [overflow-wrap:anywhere]">
            <thead className="text-muted-foreground">
              <tr className="[&>th]:px-2 [&>th]:py-2 [&>th]:font-medium">
                <th scope="col" className="ps-3 text-start">
                  {labels.providerModel}
                </th>
                <th scope="col" className="w-[18%] text-end sm:w-28">
                  {labels.checks}
                </th>
                <th scope="col" className="w-[22%] text-end sm:w-28">
                  {labels.match}
                </th>
                <th scope="col" className="w-[22%] pe-3 text-end sm:w-28">
                  {labels.swaps}
                </th>
              </tr>
            </thead>
            <AnimatePresence initial={false}>
              {visible.map((row) => {
                const name = row.provider
                  ? (names.get(row.provider) ?? row.provider)
                  : labels.modelOnly;
                return (
                  <motion.tbody
                    {...fadeMotion(reduced, 0.18, 0.13)}
                    key={row.provider ?? row.modelId}
                    className="tabular-nums"
                  >
                    {renderRow(row, name)}
                    {!row.modelId &&
                      (expanded ? row.flaggedRoutes : row.flaggedRoutes.slice(0, 1)).map((route) =>
                        renderRow(route),
                      )}
                  </motion.tbody>
                );
              })}
            </AnimatePresence>
          </table>
        )}
        {canExpand && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
            className="w-full cursor-pointer border-t border-border py-2 text-[11px] text-muted-foreground hover:text-foreground"
          >
            {expanded ? labels.showLess : labels.showAll}
          </button>
        )}
      </div>
    </section>
  );
}

type FilterMode = 'all' | 'oauth' | 'zdr' | 'observed';
type SortKey = 'ttft' | 'success' | 'calls' | 'models' | 'rl429';

export function ObservatoryView({
  initialData,
  offlineDemo = false,
}: {
  readonly initialData: ObservatorySnapshot | null;
  readonly offlineDemo?: boolean;
}) {
  const { locale, t } = useI18n();
  const [data, setData] = React.useState<ObservatorySnapshot | null>(initialData);
  const [loading, setLoading] = React.useState(!initialData && !offlineDemo);
  const [failed, setFailed] = React.useState(false);
  const error = failed ? t.workspace.feedError : null;
  const [filter, setFilter] = React.useState<FilterMode>('all');
  const reduced = useReducedMotion();
  const [sortBy, setSortBy] = React.useState<SortKey>('ttft');
  const [reverse, setReverse] = React.useState(false);
  const defaultTable = filter === 'all' && sortBy === 'ttft' && !reverse;
  function sort(key: SortKey) {
    setReverse(key === sortBy && !reverse);
    setSortBy(key);
  }
  function direction(key: SortKey) {
    if (key !== sortBy) return 'none';
    return (key === 'ttft' || key === 'rl429') !== reverse ? 'ascending' : 'descending';
  }
  const [query, setQuery] = React.useState('');

  const [revision, refresh] = React.useReducer((n: number) => n + 1, 0);
  const lastGenerated = React.useRef(initialData ? Date.parse(initialData.generated_at) : -Infinity);
  React.useEffect(() => {
    // Only the explicit offline build suppresses the initial retry. A transient
    // outage at render time can clear before hydration.
    if ((initialData || offlineDemo) && revision === 0) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setFailed(false);
    const timeout = setTimeout(() => {
      controller.abort();
      setLoading(false);
      setFailed(true);
    }, 12_000);
    void (async () => {
      try {
        const res = await fetch('/api/observatory', { cache: 'no-store', redirect: 'manual', signal });
        if ((res.status >= 300 && res.status < 400) || !res.ok || signal.aborted) {
          void res.body?.cancel().catch(() => {});
          if (!signal.aborted) setFailed(true);
          return;
        }
        const json: unknown = await res.json();
        if (signal.aborted) return;
        if (!isObservatorySnapshot(json) || Date.parse(json.generated_at) < lastGenerated.current) {
          setFailed(true);
          return;
        }
        lastGenerated.current = Date.parse(json.generated_at);
        setData(json);
      } catch {
        if (!signal.aborted) setFailed(true);
      } finally {
        clearTimeout(timeout);
        if (!signal.aborted) setLoading(false);
      }
    })();
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [initialData, offlineDemo, revision]);

  const rows = React.useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.providers
      .filter((p) => {
        if (filter === 'oauth' && p.authMode !== 'oauth') return false;
        if (filter === 'zdr' && !p.zdr) return false;
        if (filter === 'observed' && p.observedCalls24h <= 0) return false;
        if (q && !p.name.toLowerCase().includes(q) && !p.provider.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (reverse) [a, b] = [b, a];
        switch (sortBy) {
          case 'ttft': {
            const av = a.p50TtftMs ?? 999_999;
            const bv = b.p50TtftMs ?? 999_999;
            return av !== bv ? av - bv : b.activeModelsCount - a.activeModelsCount;
          }
          case 'success':
            return (b.successRatePct ?? -1) - (a.successRatePct ?? -1);
          case 'calls':
            return b.observedCalls24h - a.observedCalls24h;
          case 'rl429':
            return (a.rateLimit429Pct ?? 999) - (b.rateLimit429Pct ?? 999);
          case 'models':
          default:
            return b.activeModelsCount - a.activeModelsCount;
        }
      });
  }, [data, filter, sortBy, reverse, query]);

  function downloadProviders(format: 'csv' | 'json') {
    if (!data || !rows.length) return;
    const content = formatObservatoryExport(data, rows, format);
    const type = format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json';
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `wireseal-observatory-24h-${data.generated_at.replaceAll(':', '-')}.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  const summary = data?.summary;
  const totalProviders = summary?.total_providers ?? data?.providers.length ?? 0;
  const observedProviders = summary?.observed_providers_24h ?? 0;
  const totalObservedCalls = summary?.total_observed_calls_24h ?? 0;
  const isBelowGlobalThreshold =
    !data ||
    data.data_source === 'catalog-baseline' ||
    totalObservedCalls < MIN_GLOBAL_OBSERVATORY_SAMPLES;

  return (
    <div className={workspaceLayout}>
      <WorkspaceHeaderStrip
        seed={3.6}
        title={
          <>
            <span className="hidden @2xl/strip:inline">{t.observatory.title}</span>
            <span className="@2xl/strip:hidden">{t.nav.observatory}</span>
          </>
        }
      >
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className={workspaceAction}
        >
          <RefreshCw
            aria-hidden="true"
            className={cn('size-3.5 shrink-0', loading && 'animate-spin')}
          />
          <span>{t.observatory.refresh}</span>
        </button>
      </WorkspaceHeaderStrip>
      <ViewModeTabs
        ariaLabel={`${t.nav.status} / ${t.nav.observatory}`}
        items={[
          { href: localizePath('/status', locale), label: t.nav.status, active: false },
          { href: localizePath('/observatory', locale), label: t.nav.observatory, active: true },
        ]}
      />
      <p className={pageSubtitle}>
        {t.observatory.subtitlePrefix}{' '}
        <code dir="ltr" className="font-mono text-foreground">
          :fast
        </code>{' '}
        {t.observatory.subtitleSuffix}
      </p>

      {error && rows.length > 0 && (
        <p role="alert" className="text-xs text-degraded">{error}</p>
      )}

      {/* KPI Strip with Explicit Denominators, Coverage & Neutral Below-Threshold State */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 rtl:text-right">
        <div className="min-w-0 rounded-2xl border border-border bg-surface p-3 rtl:text-right">
          <div className="text-[11px] text-muted-foreground">{t.observatory.kpiObservedCalls}</div>
          <div
            dir="ltr"
            className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground"
          >
            {data ? totalObservedCalls.toLocaleString(locale) : '—'}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-muted-foreground tabular-nums">
            {formatMessage(t.observatory.kpiProvidersObservedTemplate, {
              observed: observedProviders.toLocaleString(locale),
              total: totalProviders.toLocaleString(locale),
            })}
          </div>
        </div>
        <div className="min-w-0 rounded-2xl border border-border bg-surface p-3 rtl:text-right">
          <div className="text-[11px] text-muted-foreground">
            {t.observatory.kpiProviderCoverage}
          </div>
          <div
            dir="ltr"
            className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground"
          >
            {observedProviders}/{totalProviders}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-muted-foreground tabular-nums">
            {formatMessage(t.observatory.kpiCoverageBreakdownTemplate, {
              zdr: summary?.zdr_providers ?? 0,
              oauth: summary?.oauth_providers ?? 0,
              total: totalProviders,
            })}
          </div>
        </div>
        <div className="min-w-0 rounded-2xl border border-border bg-surface p-3 rtl:text-right">
          <div className="text-[11px] text-muted-foreground">{t.observatory.kpiGlobalSuccess}</div>
          <div
            dir="ltr"
            className={cn(
              'mt-1 font-mono text-lg font-semibold tabular-nums',
              isBelowGlobalThreshold || summary?.global_success_rate_pct == null
                ? 'text-muted-foreground'
                : 'text-verified',
            )}
          >
            {isBelowGlobalThreshold || summary?.global_success_rate_pct == null
              ? '—'
              : `${summary.global_success_rate_pct}%`}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
            {isBelowGlobalThreshold
              ? formatMessage(t.observatory.kpiBelowThresholdTemplate, {
                  min: MIN_GLOBAL_OBSERVATORY_SAMPLES,
                })
              : summary?.median_ttft_ms != null
                ? formatMessage(t.observatory.kpiMedianTtftTemplate, {
                    ms: summary.median_ttft_ms,
                  })
                : formatMessage(t.observatory.kpiSamplesTemplate, {
                    count: totalObservedCalls.toLocaleString(locale),
                  })}
          </div>
        </div>
        <div className="min-w-0 rounded-2xl border border-border bg-surface p-3 rtl:text-right">
          <div className="text-[11px] text-muted-foreground">{t.observatory.kpiGlobal429}</div>
          <div
            dir="ltr"
            className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground"
          >
            {isBelowGlobalThreshold || summary?.global_429_rate_pct == null
              ? '—'
              : `${summary.global_429_rate_pct}%`}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
            {isBelowGlobalThreshold
              ? data?.data_source === 'catalog-baseline'
                ? t.observatory.kpiCatalogBaseline
                : formatMessage(t.observatory.kpiMinSamplesTemplate, {
                    count: totalObservedCalls.toLocaleString(locale),
                    min: MIN_GLOBAL_OBSERVATORY_SAMPLES,
                  })
              : formatMessage(t.observatory.kpiObservedCallsSubTemplate, {
                  count: totalObservedCalls.toLocaleString(locale),
                })}
          </div>
        </div>
      </section>

      <IntegrityTracker data={data} />

      {/* Filters & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', t.workspace.all],
              ['oauth', t.status.filterOAuth],
              ['zdr', t.status.filterZdr],
              ['observed', t.status.observedCalls],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className={cn(
                'instrument-press relative isolate cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                filter === id
                  ? 'border-foreground text-background'
                  : 'border-border bg-surface text-muted-foreground hover:text-foreground',
              )}
            >
              {filter === id && (
                <motion.span
                  className="absolute -inset-px -z-10 rounded-md bg-foreground"
                  layoutId="observatory-filter"
                  transition={SPRING_CONTROL}
                />
              )}
              {label}
            </button>
          ))}
        </div>

        <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={t.observatory.filterProvider}
            placeholder={t.observatory.filterProvider}
            className="h-8 min-w-32 flex-1 rounded-md border border-border bg-surface px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none sm:w-48 sm:flex-none"
          />
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>{t.observatory.export}</span>
            <div className="inline-flex rounded-md border border-border bg-surface">
              {(['csv', 'json'] as const).map((format) => {
                const label = formatMessage(t.observatory.downloadTemplate, {
                  format: format.toUpperCase(),
                });
                return (
                  <button
                    key={format}
                    type="button"
                    title={label}
                    aria-label={label}
                    disabled={loading || rows.length === 0}
                    onClick={() => downloadProviders(format)}
                    className="h-7.5 cursor-pointer border-s border-border px-2.5 font-medium first:rounded-s-md first:border-0 last:rounded-e-md enabled:hover:bg-surface-hover enabled:hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {format.toUpperCase()}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Provider Leaderboard Table */}
      <div
        className="overflow-x-auto rounded-2xl border border-border"
        tabIndex={0}
        role="region"
        aria-label={t.observatory.title}
      >
        <table className="w-full min-w-[54rem] table-fixed border-collapse text-start text-xs wrap-anywhere">
          <colgroup>
            <col className="w-[23%]" />
            <col className="w-[12%]" />
            <col className="w-[15%]" />
            <col className="w-[7%]" />
            <col className="w-[13%]" />
            <col className="w-[8%]" />
            <col className="w-[12%]" />
            <col className="w-[10%]" />
          </colgroup>
          <thead>
            <tr className="border-b border-border bg-surface text-[11px] text-muted-foreground">
              <th className="px-3 py-2.5 text-start font-medium">{t.workspace.provider}</th>
              <th className="px-3 py-2.5 text-start font-medium">{t.workspace.access}</th>
              <th aria-sort={direction('ttft')} className="px-3 py-2.5 text-start font-medium">
                <button
                  type="button"
                  onClick={() => sort('ttft')}
                  className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground instrument-press"
                >
                  <Clock className="size-3" /> p50 / p95 TTFT{' '}
                  <motion.span
                    aria-hidden="true"
                    animate={{
                      transform:
                        direction('ttft') === 'descending' ? 'rotate(180deg)' : 'rotate(0deg)',
                    }}
                    transition={reduced ? { duration: 0 } : SPRING_CONTROL}
                  >
                    {sortBy === 'ttft' ? (
                      <ArrowUp className="size-3 text-foreground" />
                    ) : (
                      <ArrowUpDown className="size-2.5" />
                    )}
                  </motion.span>
                </button>
              </th>
              <th className="px-3 py-2.5 text-start font-medium">{t.common.tokensPerSecond}</th>
              <th aria-sort={direction('success')} className="px-3 py-2.5 text-start font-medium">
                <button
                  type="button"
                  onClick={() => sort('success')}
                  className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground instrument-press"
                >
                  {t.workspace.success}{' '}
                  <motion.span
                    aria-hidden="true"
                    animate={{
                      transform:
                        direction('success') === 'descending' ? 'rotate(180deg)' : 'rotate(0deg)',
                    }}
                    transition={reduced ? { duration: 0 } : SPRING_CONTROL}
                  >
                    {sortBy === 'success' ? (
                      <ArrowUp className="size-3 text-foreground" />
                    ) : (
                      <ArrowUpDown className="size-2.5" />
                    )}
                  </motion.span>
                </button>
              </th>
              <th aria-sort={direction('rl429')} className="px-3 py-2.5 text-start font-medium">
                <button
                  type="button"
                  onClick={() => sort('rl429')}
                  className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground instrument-press"
                >
                  429 %{' '}
                  <motion.span
                    aria-hidden="true"
                    animate={{
                      transform:
                        direction('rl429') === 'descending' ? 'rotate(180deg)' : 'rotate(0deg)',
                    }}
                    transition={reduced ? { duration: 0 } : SPRING_CONTROL}
                  >
                    {sortBy === 'rl429' ? (
                      <ArrowUp className="size-3 text-foreground" />
                    ) : (
                      <ArrowUpDown className="size-2.5" />
                    )}
                  </motion.span>
                </button>
              </th>
              <th aria-sort={direction('calls')} className="px-3 py-2.5 text-start font-medium">
                <button
                  type="button"
                  onClick={() => sort('calls')}
                  className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground instrument-press"
                >
                  {t.status.observedCalls}{' '}
                  <motion.span
                    aria-hidden="true"
                    animate={{
                      transform:
                        direction('calls') === 'descending' ? 'rotate(180deg)' : 'rotate(0deg)',
                    }}
                    transition={reduced ? { duration: 0 } : SPRING_CONTROL}
                  >
                    {sortBy === 'calls' ? (
                      <ArrowUp className="size-3 text-foreground" />
                    ) : (
                      <ArrowUpDown className="size-2.5" />
                    )}
                  </motion.span>
                </button>
              </th>
              <th aria-sort={direction('models')} className="px-3 py-2.5 text-end font-medium">
                <button
                  type="button"
                  onClick={() => sort('models')}
                  className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground instrument-press"
                >
                  {t.workspace.routes}{' '}
                  <motion.span
                    aria-hidden="true"
                    animate={{
                      transform:
                        direction('models') === 'descending' ? 'rotate(180deg)' : 'rotate(0deg)',
                    }}
                    transition={reduced ? { duration: 0 } : SPRING_CONTROL}
                  >
                    {sortBy === 'models' ? (
                      <ArrowUp className="size-3 text-foreground" />
                    ) : (
                      <ArrowUpDown className="size-2.5" />
                    )}
                  </motion.span>
                </button>
              </th>
            </tr>
          </thead>
          <motion.tbody
            key={`${filter}-${sortBy}-${reverse}`}
            {...(defaultTable || reduced ? {} : fadeMotion(false))}
            className="divide-y divide-border/70"
          >
            {/* Reserve space for the retry action while the snapshot is pending. */}
            {offlineDemo && !data && revision === 0 ? (
              <tr>
                <td colSpan={8} className="h-32 px-3 py-5 text-center text-xs text-muted-foreground">
                  <span role="status">{t.common.offline}</span>
                </td>
              </tr>
            ) : loading && !data ? (
              <tr>
                <td colSpan={8} className="h-32 px-3 py-5 text-center text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="size-3.5 animate-spin" />
                    <span>{t.extras.observatory.loadingTelemetry}</span>
                  </span>
                </td>
              </tr>
            ) : error && rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="h-32 px-3 py-5 text-center text-xs">
                  <div className="flex flex-col items-center gap-2.5">
                    <span role="alert" className="inline-flex items-center gap-1.5 text-failed">
                      <AlertTriangle className="size-3.5 shrink-0" />
                      <span>{error}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void refresh()}
                      className="cursor-pointer rounded-md border border-border px-3 py-1 text-xs font-medium text-foreground hover:bg-surface-hover instrument-press"
                    >
                      {t.extras.modelsUi.retryFeedBtn}
                    </button>
                  </div>
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="h-32 px-3 py-5 text-center text-xs text-muted-foreground">
                  <div className="flex flex-col items-center gap-2">
                    <span>{t.extras.observatory.noMatchingProviders}</span>
                    {(filter !== 'all' || query.trim() !== '') && (
                      <button
                        type="button"
                        onClick={() => {
                          setFilter('all');
                          setQuery('');
                        }}
                        className="cursor-pointer rounded-md border border-border px-2.5 py-1 text-xs font-medium text-foreground hover:bg-surface-hover instrument-press"
                      >
                        {t.extras.observatory.resetFilters}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.provider} className="hover:bg-surface-hover">
                  <td className="px-3 py-2.5 text-start">
                    <Link
                      href={`/providers/${row.provider}`}
                      className="inline-flex items-center gap-1.5 font-medium text-foreground hover:underline"
                    >
                      <span>{row.name}</span>
                      {row.zdr && (
                        <span
                          title={t.status.zdrCapable}
                          className="inline-flex items-center gap-0.5 rounded border border-verified/40 px-1 py-0.5 font-mono text-[10px] text-verified"
                        >
                          <ShieldCheck className="size-2.5" /> ZDR
                        </span>
                      )}
                    </Link>
                  </td>
                  <td className="px-3 py-2.5 text-start font-mono text-[11px] text-muted-foreground">
                    {row.authMode === 'oauth'
                      ? t.status.oneClickOAuth
                      : row.authMode === 'zero-signup'
                        ? t.workspace.zeroSignup
                        : t.workspace.freeByok}
                  </td>
                  <td className="px-3 py-2.5 text-start font-mono tabular-nums text-foreground">
                    {row.p50TtftMs != null
                      ? `${Math.round(row.p50TtftMs)}ms${row.p95TtftMs != null ? ` / ${Math.round(row.p95TtftMs)}ms` : ''}`
                      : '—'}
                  </td>
                  <td className="px-3 py-2.5 text-start font-mono tabular-nums text-muted-foreground">
                    {row.p50TokPerSec != null ? `${Math.round(row.p50TokPerSec)}` : '—'}
                  </td>
                  <td className="px-3 py-2.5 text-start font-mono tabular-nums">
                    {row.observedCalls24h < MIN_ROW_OBSERVATORY_SAMPLES ? (
                      <span
                        title={formatMessage(t.observatory.kpiBelowThresholdTemplate, {
                          min: MIN_ROW_OBSERVATORY_SAMPLES,
                        })}
                        className="text-muted-foreground"
                      >
                        {formatMessage(t.observatory.kpiMinSamplesTemplate, {
                          count: row.observedCalls24h.toLocaleString(locale),
                          min: MIN_ROW_OBSERVATORY_SAMPLES,
                        })}
                      </span>
                    ) : row.successRatePct != null ? (
                      <span
                        className={row.successRatePct >= 95 ? 'text-verified' : 'text-degraded'}
                      >
                        {row.successRatePct}%
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-start font-mono tabular-nums text-muted-foreground">
                    {row.observedCalls24h >= MIN_ROW_OBSERVATORY_SAMPLES &&
                    row.rateLimit429Pct != null
                      ? `${row.rateLimit429Pct}%`
                      : '—'}
                  </td>
                  <td className="px-3 py-2.5 text-start font-mono tabular-nums text-muted-foreground">
                    {row.observedCalls24h.toLocaleString(locale)}
                  </td>
                  <td className="px-3 py-2.5 text-end font-mono tabular-nums text-muted-foreground">
                    {row.activeModelsCount.toLocaleString(locale)} {t.status.modelsSuffix}
                  </td>
                </tr>
              ))
            )}
          </motion.tbody>
        </table>
      </div>

      {/* Fastest Live Model Routes */}
      {data && data.fastest_routes.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Zap className="size-3.5 text-verified" />
            <span>{t.extras.observatory.fastestRoutes}</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {data.fastest_routes.slice(0, 9).map((r) => (
              <Link
                key={`${r.modelId}::${r.provider}`}
                href={getModelPageHref(r.modelId)}
                className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-border bg-surface/50 px-3 py-2 text-xs hover:border-foreground/40"
              >
                <div className="min-w-0 flex-1 text-start">
                  <div className="truncate font-mono text-[11px] font-medium text-foreground">
                    {r.modelId}
                  </div>
                  <div className="truncate text-[11px] text-muted-foreground">
                    {r.providerName} ·{' '}
                    {formatMessage(t.observatory.kpiObservedCallsSubTemplate, {
                      count: r.observedCalls24h.toLocaleString(locale),
                    })}
                  </div>
                </div>
                <div className="shrink-0 text-end font-mono text-[11px] tabular-nums text-verified">
                  {r.p50TtftMs != null ? `${Math.round(r.p50TtftMs)}ms` : t.common.online}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
