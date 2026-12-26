// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  Clock,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { formatMessage } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { getModelPageHref } from '@/lib/model-slugs';
import { cn } from '@/lib/utils';
import { formatObservatoryExport } from './observatory-export';

const MIN_GLOBAL_OBSERVATORY_SAMPLES = 10;
const MIN_ROW_OBSERVATORY_SAMPLES = 5;

export interface ObservatoryProviderRow {
  readonly provider: string;
  readonly name: string;
  readonly authMode: 'oauth' | 'zero-signup' | 'byok';
  readonly zdr: boolean;
  readonly activeModelsCount: number;
  readonly observedCalls24h: number;
  readonly successRatePct: number | null;
  readonly rateLimit429Pct: number | null;
  readonly p50TtftMs: number | null;
  readonly p95TtftMs: number | null;
  readonly p50TokPerSec: number | null;
  readonly avgLatencyMs: number | null;
  readonly lastObservedAt: string | null;
}

export interface ObservatoryModelRouteRow {
  readonly modelId: string;
  readonly provider: string;
  readonly providerName: string;
  readonly zdr: boolean;
  readonly observedCalls24h: number;
  readonly successRatePct: number | null;
  readonly p50TtftMs: number | null;
  readonly p50TokPerSec: number | null;
  readonly lastObservedAt: string | null;
}

export interface ObservatorySnapshot {
  readonly generated_at: string;
  readonly window: '24h';
  readonly data_source: 'analytics-engine' | 'live-rolling-kv' | 'catalog-baseline';
  readonly summary: {
    readonly total_providers: number;
    readonly zdr_providers: number;
    readonly oauth_providers: number;
    readonly observed_providers_24h: number;
    readonly total_observed_calls_24h: number;
    readonly global_success_rate_pct: number | null;
    readonly global_429_rate_pct: number | null;
    readonly median_ttft_ms: number | null;
  };
  readonly providers: readonly ObservatoryProviderRow[];
  readonly fastest_routes: readonly ObservatoryModelRouteRow[];
}

type FilterMode = 'all' | 'oauth' | 'zdr' | 'observed';
type SortKey = 'ttft' | 'success' | 'calls' | 'models' | 'rl429';

export function ObservatoryView({ initialData }: { readonly initialData: ObservatorySnapshot | null }) {
  const { t } = useI18n();
  const [data, setData] = React.useState<ObservatorySnapshot | null>(initialData);
  const [loading, setLoading] = React.useState(!initialData);
  const [error, setError] = React.useState<string | null>(null);
  const [filter, setFilter] = React.useState<FilterMode>('all');
  const [sortBy, setSortBy] = React.useState<SortKey>('ttft');
  const [query, setQuery] = React.useState('');

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/observatory', { cache: 'no-store' });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        setError(errJson.error ?? `Observatory telemetry unavailable (HTTP ${res.status}).`);
        return;
      }
      const json = (await res.json()) as ObservatorySnapshot;
      setData(json);
    } catch {
      setError('Unable to reach live Observatory telemetry. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!initialData) {
      void refresh();
    }
  }, [initialData, refresh]);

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
  }, [data, filter, sortBy, query]);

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
    <div className="mx-auto w-full min-w-0 max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Activity className="size-4 text-verified" />
            <h1 className="text-xl font-semibold tracking-tight text-foreground">
              Free AI Observatory
            </h1>
          </div>
          <p className="text-xs text-muted-foreground">
            Live 24h speed, TTFT, uptime, and 429 rate across zero-card providers feeding dynamic{' '}
            <code className="font-mono text-foreground">:fast</code> routing.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50"
        >
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          <span>Refresh</span>
        </button>
      </header>

      {/* KPI Strip with Explicit Denominators, Coverage & Neutral Below-Threshold State */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 rtl:text-right">
        <div dir="ltr" className="min-w-0 rounded-lg border border-border bg-surface/60 p-3">
          <div className="text-[11px] text-muted-foreground">Observed Calls (24h)</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
            {totalObservedCalls.toLocaleString()}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-muted-foreground tabular-nums">
            {observedProviders}/{totalProviders} providers observed
          </div>
        </div>
        <div dir="ltr" className="min-w-0 rounded-lg border border-border bg-surface/60 p-3">
          <div className="text-[11px] text-muted-foreground">Provider Coverage</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
            {observedProviders}/{totalProviders}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-muted-foreground tabular-nums">
            {summary?.zdr_providers ?? 0}/{totalProviders} ZDR · {summary?.oauth_providers ?? 0}/
            {totalProviders} OAuth
          </div>
        </div>
        <div dir="ltr" className="min-w-0 rounded-lg border border-border bg-surface/60 p-3">
          <div className="text-[11px] text-muted-foreground">Global Success (24h)</div>
          <div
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
              ? `Below threshold (<${MIN_GLOBAL_OBSERVATORY_SAMPLES} samples)`
              : summary?.median_ttft_ms != null
                ? `Median p50 TTFT: ${summary.median_ttft_ms}ms`
                : `${totalObservedCalls} samples`}
          </div>
        </div>
        <div dir="ltr" className="min-w-0 rounded-lg border border-border bg-surface/60 p-3">
          <div className="text-[11px] text-muted-foreground">Global 429 Rate</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
            {isBelowGlobalThreshold || summary?.global_429_rate_pct == null
              ? '—'
              : `${summary.global_429_rate_pct}%`}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
            {isBelowGlobalThreshold
              ? data?.data_source === 'catalog-baseline'
                ? 'Catalog baseline · awaiting traffic'
                : `${totalObservedCalls}/${MIN_GLOBAL_OBSERVATORY_SAMPLES} min samples`
              : `${totalObservedCalls.toLocaleString()} observed calls`}
          </div>
        </div>
      </section>

      {/* Filters & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', 'All'],
              ['oauth', '1-Click OAuth'],
              ['zdr', 'ZDR Only'],
              ['observed', 'Live 24h Traffic'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={cn(
                'cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                filter === id
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border bg-surface text-muted-foreground hover:text-foreground',
              )}
            >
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
        className="overflow-x-auto rounded-lg border border-border"
        tabIndex={0}
        role="region"
        aria-label="Observatory provider latency and reliability leaderboard"
      >
        <table className="w-full border-collapse text-start text-xs">
          <thead>
            <tr className="border-b border-border bg-surface/70 text-[11px] text-muted-foreground">
              <th className="px-3 py-2.5 text-start font-medium">Provider</th>
              <th className="px-3 py-2.5 text-start font-medium">Access</th>
              <th className="px-3 py-2.5 text-start font-medium">
                <button
                  type="button"
                  onClick={() => setSortBy('ttft')}
                  className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground"
                >
                  <Clock className="size-3" /> p50 / p95 TTFT <ArrowUpDown className="size-2.5" />
                </button>
              </th>
              <th className="px-3 py-2.5 text-start font-medium">tok/s</th>
              <th className="px-3 py-2.5 text-start font-medium">
                <button
                  type="button"
                  onClick={() => setSortBy('success')}
                  className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground"
                >
                  Success <ArrowUpDown className="size-2.5" />
                </button>
              </th>
              <th className="px-3 py-2.5 text-start font-medium">
                <button
                  type="button"
                  onClick={() => setSortBy('rl429')}
                  className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground"
                >
                  429 % <ArrowUpDown className="size-2.5" />
                </button>
              </th>
              <th className="px-3 py-2.5 text-start font-medium">
                <button
                  type="button"
                  onClick={() => setSortBy('calls')}
                  className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground"
                >
                  24h Calls <ArrowUpDown className="size-2.5" />
                </button>
              </th>
              <th className="px-3 py-2.5 text-end font-medium">
                <button
                  type="button"
                  onClick={() => setSortBy('models')}
                  className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground"
                >
                  Routes <ArrowUpDown className="size-2.5" />
                </button>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {loading && !data ? (
              <tr>
                <td colSpan={8} className="px-3 py-10 text-center text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="size-3.5 animate-spin" />
                    <span>Loading live 24h Observatory telemetry...</span>
                  </span>
                </td>
              </tr>
            ) : error && rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-3 py-10 text-center text-xs">
                  <div className="flex flex-col items-center gap-2.5">
                    <span className="inline-flex items-center gap-1.5 text-failed">
                      <AlertTriangle className="size-3.5 shrink-0" />
                      <span>{error}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void refresh()}
                      className="cursor-pointer rounded-md border border-border px-3 py-1 text-xs font-medium text-foreground hover:bg-surface-hover"
                    >
                      Retry
                    </button>
                  </div>
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-3 py-10 text-center text-xs text-muted-foreground">
                  <div className="flex flex-col items-center gap-2">
                    <span>No providers match the current filter.</span>
                    {(filter !== 'all' || query.trim() !== '') && (
                      <button
                        type="button"
                        onClick={() => {
                          setFilter('all');
                          setQuery('');
                        }}
                        className="cursor-pointer rounded-md border border-border px-2.5 py-1 text-xs font-medium text-foreground hover:bg-surface-hover"
                      >
                        Reset filters
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.provider} className="hover:bg-surface/50">
                  <td className="px-3 py-2.5 text-start">
                    <Link
                      href={`/providers/${row.provider}`}
                      className="inline-flex items-center gap-1.5 font-medium text-foreground hover:underline"
                    >
                      <span>{row.name}</span>
                      {row.zdr && (
                        <span
                          title="Zero-Data-Retention"
                          className="inline-flex items-center gap-0.5 rounded border border-verified/40 px-1 py-0.5 font-mono text-[10px] text-verified"
                        >
                          <ShieldCheck className="size-2.5" /> ZDR
                        </span>
                      )}
                    </Link>
                  </td>
                  <td className="px-3 py-2.5 text-start font-mono text-[11px] text-muted-foreground">
                    {row.authMode === 'oauth'
                      ? '1-Click OAuth'
                      : row.authMode === 'zero-signup'
                        ? 'Zero-Signup'
                        : 'Free BYOK'}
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
                        title={`Below ${MIN_ROW_OBSERVATORY_SAMPLES}-sample threshold`}
                        className="text-muted-foreground"
                      >
                        {row.observedCalls24h === 0
                          ? '0 samples'
                          : `${row.observedCalls24h}/${MIN_ROW_OBSERVATORY_SAMPLES} samples`}
                      </span>
                    ) : row.successRatePct != null ? (
                      <span className={row.successRatePct >= 95 ? 'text-verified' : 'text-degraded'}>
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
                    {row.observedCalls24h > 0 ? row.observedCalls24h.toLocaleString() : '0'}
                  </td>
                  <td className="px-3 py-2.5 text-end font-mono tabular-nums text-muted-foreground">
                    {row.activeModelsCount} models
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Fastest Live Model Routes */}
      {data && data.fastest_routes.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Zap className="size-3.5 text-verified" />
            <span>Fastest Observed Model Routes (24h)</span>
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
                    {r.providerName} · {r.observedCalls24h} calls
                  </div>
                </div>
                <div className="shrink-0 text-end font-mono text-[11px] tabular-nums text-verified">
                  {r.p50TtftMs != null ? `${Math.round(r.p50TtftMs)}ms` : 'live'}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
