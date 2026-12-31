'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { useReducedMotion } from '@/hooks/use-reduced-motion';
import * as React from 'react';
import Link from 'next/link';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Clock,
  Cpu,
  KeyRound,
  Loader2,
  Radio,
  RefreshCw,
  Sparkles,
  Zap,
} from 'lucide-react';
import { ALL_MODELS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { AnimatedNumber } from './animated-number';
import { BrandIcon, getModelBrandKey } from './brand-icon';
import type { KeysUiStrings } from './keys-console-locales/types';
import { EASE_OUT, SPRING_CONTROL, accordionMotion, fadeMotion } from '@/lib/motion';
import { formatMessage, type Locale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import { cn, formatRelativeTime, truncateMiddle } from '@/lib/utils';
import { formatProviderShort } from '@/lib/catalog-utils';

export interface DailyTelemetryPoint {
  readonly day: string;
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheHits: number;
  readonly errors: number;
  readonly failovers: number;
  readonly avgLatencyMs: number;
  readonly estimatedUsdSaved: number;
}

export interface HourlyTelemetryPoint {
  readonly hour: string;
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheHits: number;
  readonly errors: number;
  readonly failovers: number;
  readonly avgLatencyMs: number;
  readonly estimatedUsdSaved: number;
}

export interface ApiKeyTelemetryRow {
  readonly apiKeyId: string;
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens?: number;
  readonly errors: number;
  readonly failovers: number;
  readonly lastUsedAtMs: number;
}

export interface ModelTelemetryRow {
  readonly modelId: string;
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens?: number;
  readonly cachedTokens: number;
  readonly cacheHits: number;
  readonly errors: number;
  readonly failovers: number;
  readonly avgLatencyMs: number;
}

export interface RecentActivityLogEntry {
  readonly timestampMs: number;
  readonly apiKeyId: string | null;
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly provider: string;
  readonly status: number;
  readonly latencyMs: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheHit: boolean;
  readonly failovers: number;
  readonly redactedCount: number;
  readonly webSearchSources: number;
  readonly receiptId: string | null;
}

export interface WindowTelemetryTotals {
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheHits: number;
  readonly errors: number;
  readonly failovers: number;
  readonly avgLatencyMs: number;
  readonly estimatedUsdSaved: number;
}

export interface UsageTelemetryPayload {
  readonly available: boolean;
  readonly daysRequested?: number;
  readonly requestsToday: number;
  readonly promptTokensToday: number;
  readonly completionTokensToday: number;
  readonly failoversDodgedToday: number;
  readonly estimatedUsdSavedToday: number;
  readonly byProvider: Record<string, number>;
  readonly dailySeries?: readonly DailyTelemetryPoint[];
  readonly hourlySeries?: readonly HourlyTelemetryPoint[];
  readonly byApiKey?: readonly ApiKeyTelemetryRow[];
  readonly byModel?: readonly ModelTelemetryRow[];
  readonly recentLogs?: readonly RecentActivityLogEntry[];
  readonly totalsInWindow?: WindowTelemetryTotals;
}

export interface UsageDashboardKeyRef {
  readonly id: string;
  readonly name: string;
  readonly start: string;
  readonly zdrOnly: boolean;
}

export interface UsageDashboardProps {
  readonly keys: readonly UsageDashboardKeyRef[];
  readonly initialTelemetry: UsageTelemetryPayload | null;
  readonly authHeaders: () => HeadersInit;
  readonly ui: KeysUiStrings;
  readonly locale: Locale;
  readonly connectedProviderCount: number;
  readonly connectGuideHref: string;
  /** Feedback for the user-initiated test, independent of telemetry availability. */
  readonly children?: React.ReactNode;
  readonly pinging: boolean;
  readonly pingDisabled?: boolean;
  readonly pingLabel?: string;
  readonly refreshSignal?: number;
  readonly onRunTestPing: () => void;
  readonly onOpenSources: () => void;
}

type WindowDays = 1 | 7 | 30;
type ChartMetric = 'requests' | 'tokens' | 'failovers_cache';

interface ChartBucketPoint {
  readonly key: string;
  readonly axisLabel: string;
  readonly tooltipLabel: string;
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheHits: number;
  readonly errors: number;
  readonly failovers: number;
  readonly avgLatencyMs: number;
  readonly estimatedUsdSaved: number;
}

const MODEL_NAME_MAP: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const m of ALL_MODELS) {
    map.set(m.id, m.name);
  }
  for (const m of MEDIA_MODELS) {
    if (!map.has(m.id)) {
      map.set(m.id, m.name);
    }
  }
  return map;
})();

function formatCompactCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`;
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
  }
  if (value >= 10_000) {
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(2).replace(/\.?0+$/, '')}K`;
  }
  return Math.round(value).toLocaleString('en-US');
}

function formatUsdSaved(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0.00';
  if (value < 0.01) return `$${value.toFixed(3)}`;
  if (value >= 1000) {
    return `$${value.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return `$${value.toFixed(2)}`;
}

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function formatShortIsoDay(isoDay: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDay);
  if (!match) return isoDay;
  const monthIdx = Number(match[2]) - 1;
  const dayNum = Number(match[3]);
  const monthLabel = SHORT_MONTHS[monthIdx];
  if (!monthLabel || !Number.isFinite(dayNum)) return isoDay;
  return `${monthLabel} ${dayNum}`;
}

function formatHourTick(isoHour: string): string {
  const match = /T(\d{2})$/.exec(isoHour.slice(0, 13));
  if (!match) return isoHour;
  return `${match[1]}:00`;
}

function formatHourTooltip(isoHour: string): string {
  return `${formatHourTick(isoHour)} UTC`;
}

function formatUtcTooltipTime(timestampMs: number): string {
  const date = new Date(timestampMs);
  if (!Number.isFinite(date.getTime()) || timestampMs <= 0) return '';
  return `${date.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

function sumChartBuckets(series: readonly ChartBucketPoint[]): WindowTelemetryTotals {
  let requests = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let cachedTokens = 0;
  let cacheHits = 0;
  let errors = 0;
  let failovers = 0;
  let weightedLatency = 0;
  let estimatedUsdSaved = 0;

  for (const pt of series) {
    requests += pt.requests;
    promptTokens += pt.promptTokens;
    completionTokens += pt.completionTokens;
    cachedTokens += pt.cachedTokens;
    cacheHits += pt.cacheHits;
    errors += pt.errors;
    failovers += pt.failovers;
    weightedLatency += pt.avgLatencyMs * pt.requests;
    estimatedUsdSaved += pt.estimatedUsdSaved;
  }

  return {
    requests,
    promptTokens,
    completionTokens,
    cachedTokens,
    cacheHits,
    errors,
    failovers,
    avgLatencyMs: requests > 0 ? Math.round(weightedLatency / requests) : 0,
    estimatedUsdSaved,
  };
}

function deriveTotals(
  payload: UsageTelemetryPayload | null,
  series: readonly ChartBucketPoint[],
  days: WindowDays,
): WindowTelemetryTotals {
  if (!payload) {
    return {
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      cachedTokens: 0,
      cacheHits: 0,
      errors: 0,
      failovers: 0,
      avgLatencyMs: 0,
      estimatedUsdSaved: 0,
    };
  }

  const windowMatches = payload.daysRequested === undefined || payload.daysRequested === days;
  if (windowMatches && payload.totalsInWindow && payload.totalsInWindow.requests > 0) {
    return payload.totalsInWindow;
  }

  const seriesTotals = sumChartBuckets(series);
  if (seriesTotals.requests > 0) {
    return seriesTotals;
  }

  if (windowMatches && payload.totalsInWindow) {
    return payload.totalsInWindow;
  }

  return {
    requests: payload.requestsToday ?? 0,
    promptTokens: payload.promptTokensToday ?? 0,
    completionTokens: payload.completionTokensToday ?? 0,
    cachedTokens: 0,
    cacheHits: 0,
    errors: 0,
    failovers: payload.failoversDodgedToday ?? 0,
    avgLatencyMs: 0,
    estimatedUsdSaved: payload.estimatedUsdSavedToday ?? 0,
  };
}

function normalizeHourlySeries(payload: UsageTelemetryPayload | null): readonly ChartBucketPoint[] {
  const byHour = new Map<string, Omit<ChartBucketPoint, 'key' | 'axisLabel' | 'tooltipLabel'>>();
  const rawSeries = payload?.hourlySeries ?? [];
  let hourlyRequestsSum = 0;

  for (const pt of rawSeries) {
    const key = pt.hour.slice(0, 13);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}$/.test(key)) continue;
    const reqs = Math.max(0, pt.requests || 0);
    hourlyRequestsSum += reqs;
    byHour.set(key, {
      requests: reqs,
      promptTokens: Math.max(0, pt.promptTokens || 0),
      completionTokens: Math.max(0, pt.completionTokens || 0),
      cachedTokens: Math.max(0, pt.cachedTokens || 0),
      cacheHits: Math.max(0, pt.cacheHits || 0),
      errors: Math.max(0, pt.errors || 0),
      failovers: Math.max(0, pt.failovers || 0),
      avgLatencyMs: Math.max(0, pt.avgLatencyMs || 0),
      estimatedUsdSaved: Math.max(0, pt.estimatedUsdSaved || 0),
    });
  }

  const nowHourMs = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  let anchorMs = nowHourMs;
  for (const key of byHour.keys()) {
    const parsed = Date.parse(`${key}:00:00Z`);
    if (Number.isFinite(parsed) && parsed > anchorMs) {
      anchorMs = parsed;
    }
  }

  // Fallback: synthesize 24 hourly buckets from recentLogs within the last 24h when hourlySeries is absent/empty
  if (hourlyRequestsSum === 0 && payload?.recentLogs && payload.recentLogs.length > 0) {
    const windowStartMs = anchorMs - 23 * 3_600_000;
    const windowEndMs = anchorMs + 3_599_999;
    const synth = new Map<
      string,
      {
        requests: number;
        promptTokens: number;
        completionTokens: number;
        cachedTokens: number;
        cacheHits: number;
        errors: number;
        failovers: number;
        latencySumMs: number;
      }
    >();

    for (const log of payload.recentLogs) {
      if (
        !Number.isFinite(log.timestampMs) ||
        log.timestampMs < windowStartMs ||
        log.timestampMs > windowEndMs
      ) {
        continue;
      }
      const key = new Date(log.timestampMs).toISOString().slice(0, 13);
      const cur = synth.get(key) ?? {
        requests: 0,
        promptTokens: 0,
        completionTokens: 0,
        cachedTokens: 0,
        cacheHits: 0,
        errors: 0,
        failovers: 0,
        latencySumMs: 0,
      };
      cur.requests += 1;
      cur.promptTokens += Math.max(0, log.promptTokens || 0);
      cur.completionTokens += Math.max(0, log.completionTokens || 0);
      cur.cachedTokens += Math.max(0, log.cachedTokens || 0);
      if (log.cacheHit) cur.cacheHits += 1;
      if (log.status >= 400) cur.errors += 1;
      cur.failovers += Math.max(0, log.failovers || 0);
      cur.latencySumMs += Math.max(0, log.latencyMs || 0);
      synth.set(key, cur);
    }

    for (const [key, acc] of synth.entries()) {
      hourlyRequestsSum += acc.requests;
      byHour.set(key, {
        requests: acc.requests,
        promptTokens: acc.promptTokens,
        completionTokens: acc.completionTokens,
        cachedTokens: acc.cachedTokens,
        cacheHits: acc.cacheHits,
        errors: acc.errors,
        failovers: acc.failovers,
        avgLatencyMs: acc.requests > 0 ? Math.round(acc.latencySumMs / acc.requests) : 0,
        estimatedUsdSaved: 0,
      });
    }
  }

  // Final fallback when hourlySeries and recentLogs are both empty while requestsToday > 0
  if (hourlyRequestsSum === 0 && payload && (payload.requestsToday ?? 0) > 0) {
    const anchorKey = new Date(anchorMs).toISOString().slice(0, 13);
    byHour.set(anchorKey, {
      requests: payload.requestsToday,
      promptTokens: payload.promptTokensToday ?? 0,
      completionTokens: payload.completionTokensToday ?? 0,
      cachedTokens: 0,
      cacheHits: 0,
      errors: 0,
      failovers: payload.failoversDodgedToday ?? 0,
      avgLatencyMs: 0,
      estimatedUsdSaved: payload.estimatedUsdSavedToday ?? 0,
    });
  }

  const out: ChartBucketPoint[] = [];
  for (let i = 23; i >= 0; i--) {
    const key = new Date(anchorMs - i * 3_600_000).toISOString().slice(0, 13);
    const data = byHour.get(key);
    out.push({
      key,
      axisLabel: formatHourTick(key),
      tooltipLabel: formatHourTooltip(key),
      requests: data?.requests ?? 0,
      promptTokens: data?.promptTokens ?? 0,
      completionTokens: data?.completionTokens ?? 0,
      cachedTokens: data?.cachedTokens ?? 0,
      cacheHits: data?.cacheHits ?? 0,
      errors: data?.errors ?? 0,
      failovers: data?.failovers ?? 0,
      avgLatencyMs: data?.avgLatencyMs ?? 0,
      estimatedUsdSaved: data?.estimatedUsdSaved ?? 0,
    });
  }
  return out;
}

function normalizeDailySeries(
  payload: UsageTelemetryPayload | null,
  days: 7 | 30,
): readonly ChartBucketPoint[] {
  const byDay = new Map<string, DailyTelemetryPoint>();
  const rawSeries = payload?.dailySeries ?? [];

  for (const pt of rawSeries) {
    const key = pt.day.slice(0, 10);
    byDay.set(key, {
      day: key,
      requests: Math.max(0, pt.requests || 0),
      promptTokens: Math.max(0, pt.promptTokens || 0),
      completionTokens: Math.max(0, pt.completionTokens || 0),
      cachedTokens: Math.max(0, pt.cachedTokens || 0),
      cacheHits: Math.max(0, pt.cacheHits || 0),
      errors: Math.max(0, pt.errors || 0),
      failovers: Math.max(0, pt.failovers || 0),
      avgLatencyMs: Math.max(0, pt.avgLatencyMs || 0),
      estimatedUsdSaved: Math.max(0, pt.estimatedUsdSaved || 0),
    });
  }

  const todayIso = new Date().toISOString().slice(0, 10);

  if (byDay.size === 0 && payload && (payload.requestsToday ?? 0) > 0) {
    byDay.set(todayIso, {
      day: todayIso,
      requests: payload.requestsToday,
      promptTokens: payload.promptTokensToday ?? 0,
      completionTokens: payload.completionTokensToday ?? 0,
      cachedTokens: 0,
      cacheHits: 0,
      errors: 0,
      failovers: payload.failoversDodgedToday ?? 0,
      avgLatencyMs: 0,
      estimatedUsdSaved: payload.estimatedUsdSavedToday ?? 0,
    });
  }

  // Anchor to the newest day present (or today UTC) so we always render contiguous `days` slots
  let endDayIso = todayIso;
  for (const key of byDay.keys()) {
    if (key > endDayIso) endDayIso = key;
  }

  const anchorMs = Date.parse(`${endDayIso}T00:00:00Z`);
  const safeAnchorMs = Number.isFinite(anchorMs) ? anchorMs : Date.now();
  const out: ChartBucketPoint[] = [];

  for (let i = days - 1; i >= 0; i--) {
    const iso = new Date(safeAnchorMs - i * 86_400_000).toISOString().slice(0, 10);
    const data = byDay.get(iso);
    out.push({
      key: iso,
      axisLabel: formatShortIsoDay(iso),
      tooltipLabel: iso,
      requests: data?.requests ?? 0,
      promptTokens: data?.promptTokens ?? 0,
      completionTokens: data?.completionTokens ?? 0,
      cachedTokens: data?.cachedTokens ?? 0,
      cacheHits: data?.cacheHits ?? 0,
      errors: data?.errors ?? 0,
      failovers: data?.failovers ?? 0,
      avgLatencyMs: data?.avgLatencyMs ?? 0,
      estimatedUsdSaved: data?.estimatedUsdSaved ?? 0,
    });
  }
  return out;
}

function niceChartMax(rawMax: number): number {
  if (!Number.isFinite(rawMax) || rawMax <= 0) return 4;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const normalized = rawMax / magnitude;
  if (normalized <= 1.2) return Math.ceil(1.2 * magnitude);
  if (normalized <= 2) return 2 * magnitude;
  if (normalized <= 5) return 5 * magnitude;
  return 10 * magnitude;
}

function getHttpStatusClasses(status: number): string {
  if (status >= 200 && status < 300) {
    return 'border-verified-border bg-verified-bg text-verified';
  }
  if (status >= 400 && status < 500) {
    return 'border-degraded-border bg-degraded-bg text-degraded';
  }
  return 'border-failed-border bg-failed-bg text-failed';
}

function matchesWindow(
  data: UsageTelemetryPayload | null,
  days: WindowDays,
): data is UsageTelemetryPayload {
  return typeof data?.available === 'boolean' &&
    Number.isSafeInteger(data.requestsToday) && data.requestsToday >= 0 &&
    (data.daysRequested ?? 7) === days;
}

export function UsageDashboard({
  keys,
  initialTelemetry,
  authHeaders,
  ui,
  locale,
  connectedProviderCount,
  connectGuideHref,
  children,
  pinging,
  pingDisabled = false,
  pingLabel = ui.usageEmptyRunPingBtn,
  refreshSignal = 0,
  onRunTestPing,
  onOpenSources,
}: UsageDashboardProps) {
  const reduceMotion = useReducedMotion();
  const { t } = useI18n();
  const [days, setDays] = React.useState<WindowDays>(7);
  const [metric, setMetric] = React.useState<ChartMetric>('requests');
  const [revision, refresh] = React.useReducer((n: number) => n + 1, 0);
  const [snapshot, setSnapshot] = React.useState(initialTelemetry);
  const telemetry = matchesWindow(snapshot, days) ? snapshot : null;
  const hydrated = revision === 0 && refreshSignal === 0 && matchesWindow(initialTelemetry, days)
    ? initialTelemetry : null;
  const [loading, setLoading] = React.useState(() => !hydrated);
  const [loadError, setLoadError] = React.useState(false);
  const [hoveredIdx, setHoveredIdx] = React.useState<number | null>(null);
  const [focusedIdx, setFocusedIdx] = React.useState<number | null>(null);
  const [expandedModels, setExpandedModels] = React.useState(false);
  const chartWrapRef = React.useRef<HTMLDivElement | null>(null);
  const [chartPlotWidth, setChartPlotWidth] = React.useState(640);
  const authHeadersRef = React.useRef(authHeaders);
  React.useEffect(() => {
    authHeadersRef.current = authHeaders;
  }, [authHeaders]);

  const selectionKey = `${days}:${metric}`;
  const [prevSelectionKey, setPrevSelectionKey] = React.useState(selectionKey);
  if (prevSelectionKey !== selectionKey) {
    setPrevSelectionKey(selectionKey);
    setHoveredIdx(null);
    setFocusedIdx(null);
  }

  const fetchKey = `${days}:${revision}:${refreshSignal}`;
  const [prevFetchKey, setPrevFetchKey] = React.useState(fetchKey);
  const [prevHydrated, setPrevHydrated] = React.useState(hydrated);
  if (prevFetchKey !== fetchKey || prevHydrated !== hydrated) {
    setPrevFetchKey(fetchKey);
    setPrevHydrated(hydrated);
    setLoadError(false);
    if (hydrated) {
      setSnapshot(hydrated);
      setLoading(false);
    } else if (prevFetchKey !== fetchKey) {
      setLoading(true);
    }
  }

  // Window changes, automatic refreshes and manual retries share one lifetime.
  React.useEffect(() => {
    if (hydrated) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = setTimeout(() => {
      controller.abort();
      setLoading(false);
      setLoadError(true);
    }, 10_000);
    void (async () => {
      try {
        const res = await fetch(`/api/keys/telemetry?days=${days}`, {
          headers: authHeadersRef.current(),
          redirect: 'manual',
          signal,
        });
        if ((res.status >= 300 && res.status < 400) || !res.ok || signal.aborted) {
          void res.body?.cancel().catch(() => {});
          if (!signal.aborted) setLoadError(true);
          return;
        }
        const data = (await res.json()) as UsageTelemetryPayload;
        if (signal.aborted) return;
        if (matchesWindow(data, days)) setSnapshot(data);
        else setLoadError(true);
      } catch {
        if (!signal.aborted) setLoadError(true);
      } finally {
        clearTimeout(timeout);
        if (!signal.aborted) setLoading(false);
      }
    })();
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [days, hydrated, refreshSignal, revision]);

  const keyLookup = React.useMemo(() => {
    const map = new Map<string, UsageDashboardKeyRef>();
    for (const k of keys) {
      map.set(k.id, k);
    }
    return map;
  }, [keys]);

  const chartSeries = React.useMemo(
    () => (days === 1 ? normalizeHourlySeries(telemetry) : normalizeDailySeries(telemetry, days)),
    [telemetry, days],
  );

  const totals = React.useMemo(
    () => deriveTotals(telemetry, chartSeries, days),
    [telemetry, chartSeries, days],
  );
  const totalTokens = totals.promptTokens + totals.completionTokens;
  const cacheHitRatePct =
    totals.requests > 0 ? Math.min(100, Math.round((totals.cacheHits / totals.requests) * 100)) : 0;

  const chartTitle = days === 1 ? ui.usageChartTitle24h : ui.usageChartTitle;
  const windowLabelShort = days === 1 ? '24h' : `${days}d`;

  const byApiKeyRows = React.useMemo(
    () => [...(telemetry?.byApiKey ?? [])].sort((a, b) => b.requests - a.requests),
    [telemetry?.byApiKey],
  );

  const byModelRows = React.useMemo(
    () => [...(telemetry?.byModel ?? [])].sort((a, b) => b.requests - a.requests),
    [telemetry?.byModel],
  );

  const recentLogs = React.useMemo(
    () => (telemetry?.recentLogs ?? []).slice(0, 25),
    [telemetry?.recentLogs],
  );

  const providerMix = React.useMemo(() => {
    const entries = Object.entries(telemetry?.byProvider ?? {}).filter(([, count]) => count > 0);
    return entries.sort((a, b) => b[1] - a[1]);
  }, [telemetry?.byProvider]);

  const hasActivity =
    totals.requests > 0 ||
    recentLogs.length > 0 ||
    byApiKeyRows.length > 0 ||
    byModelRows.length > 0;

  React.useEffect(() => {
    if (!hasActivity) return;
    const el = chartWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 120) setChartPlotWidth(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [days, metric, hasActivity]);

  const visibleModelRows = expandedModels ? byModelRows : byModelRows.slice(0, 8);
  const topModelMaxRequests = byModelRows[0]?.requests ?? 1;

  // Chart calculations
  const chartMax = React.useMemo(() => {
    let peak = 0;
    for (const pt of chartSeries) {
      if (metric === 'requests') {
        peak = Math.max(peak, pt.requests);
      } else if (metric === 'tokens') {
        peak = Math.max(peak, pt.promptTokens + pt.completionTokens);
      } else {
        peak = Math.max(peak, pt.cacheHits + pt.failovers);
      }
    }
    return niceChartMax(peak);
  }, [chartSeries, metric]);

  const activePoint =
    hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < chartSeries.length
      ? chartSeries[hoveredIdx]
      : null;

  const svgW = Math.max(240, chartPlotWidth);
  const svgH = 204;
  const padLeft = 4;
  const padRight = 6;
  const padTop = 12;
  const padBottom = 10;
  const plotW = svgW - padLeft - padRight;
  const plotH = svgH - padTop - padBottom;
  const slotW = plotW / Math.max(1, chartSeries.length);
  const barW =
    days === 7
      ? Math.max(14, Math.min(40, slotW * 0.62))
      : days === 1
        ? Math.max(5, Math.min(18, slotW * 0.62))
        : Math.max(4, Math.min(14, slotW * 0.62));

  const xAxisLabelIndices = React.useMemo(() => {
    if (chartSeries.length <= 7) {
      return chartSeries.map((_, idx) => idx);
    }
    if (days === 1 && chartSeries.length === 24) {
      return [0, 6, 12, 18, 23];
    }
    const step = 5;
    const indices: number[] = [0];
    for (let i = step; i < chartSeries.length - 2; i += step) {
      indices.push(i);
    }
    indices.push(chartSeries.length - 1);
    return indices;
  }, [chartSeries, days]);

  function resolveKeyLabel(apiKeyId: string | null): {
    readonly name: string;
    readonly prefix: string | null;
    readonly isKnown: boolean;
  } {
    if (!apiKeyId) {
      return { name: ui.usagePerKeyEphemeral, prefix: null, isKnown: false };
    }
    if (apiKeyId.startsWith('ping_')) {
      return { name: ui.usagePerKeyEphemeral, prefix: null, isKnown: false };
    }
    const match = keyLookup.get(apiKeyId);
    if (match) {
      return { name: match.name, prefix: match.start, isKnown: true };
    }
    return {
      name: ui.usagePerKeyRevoked,
      prefix: truncateMiddle(apiKeyId, 8, 4),
      isKnown: false,
    };
  }

  const header = (
    <>
      {/* Header Row: Title + 24h/7d/30d Switcher + Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold tracking-[-0.015em] text-foreground">
          {ui.usageTitle}
        </h2>

        <div className="flex shrink-0 items-center gap-2">
          <LayoutGroup id="usage-window-days">
            <div
              role="group"
              aria-label={ui.usageTitle}
              className="inline-flex items-center rounded-full border border-border bg-surface p-0.5 text-[11px]"
            >
              {(
                [
                  { value: 1 as const, label: ui.usageWindow24h },
                  { value: 7 as const, label: ui.usageWindow7d },
                  { value: 30 as const, label: ui.usageWindow30d },
                ] as const
              ).map((option) => {
                const active = days === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      if (!active) {
                        setDays(option.value);
                        refresh();
                      }
                    }}
                    className={cn(
                      'relative cursor-pointer rounded-full px-3 py-1 font-medium transition-colors duration-150 instrument-press',
                      active
                        ? 'text-primary-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="usage-window-days-pill"
                        aria-hidden="true"
                        transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                        className="pointer-events-none absolute inset-0 z-0 rounded-full bg-primary"
                      />
                    )}
                    <span className="relative z-10 whitespace-nowrap">{option.label}</span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>

          <button
            type="button"
            onClick={refresh}
            disabled={loading}
            aria-label={ui.usageRefresh}
            title={ui.usageRefresh}
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-surface text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground disabled:opacity-50 instrument-press"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Inline error or preview notice */}
      {loadError && (
        <div role="alert" className="flex items-center gap-2 border-s-2 border-degraded ps-3 text-xs text-degraded">
          <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{ui.usageLoadError}</span>
        </div>
      )}
    </>
  );

  if (!telemetry) {
    return (
      <div className="space-y-6" aria-busy={loading}>
        {header}
        {children}
        {!loadError && <p role="status" className="text-sm text-muted-foreground">{t.common.loading}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-6" aria-busy={loading}>
      {header}
      {!telemetry.available && !hasActivity && (
        <div className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-xs text-muted-foreground">
          <Activity className="size-3.5 shrink-0 text-verified" aria-hidden="true" />
          <span>{ui.usagePreviewNotice}</span>
        </div>
      )}

      {/* 6-Cell Hairline KPI Strip (3C Inline Ledger — zero muddy boxes, crisp 1px grid seams) */}
      <section
        aria-label={ui.usageTitle}
        className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-3 lg:grid-cols-6"
      >
        {/* 1. Total Requests */}
        <div className="min-w-0 bg-background px-3.5 py-3.5">
          <div className="truncate text-[11px] font-medium text-muted-foreground">
            {ui.usageKpiRequests}
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <AnimatedNumber
              value={totals.requests}
              format={formatCompactCount}
              className="font-mono text-xl font-semibold tracking-[-0.02em] text-foreground tabular-nums"
            />
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[10.5px] text-muted-foreground">
            <span>
              {formatMessage(ui.usageKpiTodaySub, {
                count: formatCompactCount(telemetry?.requestsToday ?? 0),
              })}
            </span>
            {totals.errors > 0 && (
              <span className="font-mono text-failed">
                {formatMessage(ui.usageKpiErrorsSub, {
                  count: formatCompactCount(totals.errors),
                })}
              </span>
            )}
          </div>
        </div>

        {/* 2. Total Tokens (+ Prompt Cache Saved badge) */}
        <div className="min-w-0 bg-background px-3.5 py-3.5">
          <div className="truncate text-[11px] font-medium text-muted-foreground">
            {ui.usageKpiTokens}
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span
              dir="ltr"
              className="font-mono text-xl font-semibold tracking-[-0.02em] text-foreground tabular-nums"
            >
              {formatCompactCount(totalTokens)}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px]">
            {totals.cachedTokens > 0 ? (
              <span className="inline-flex items-center gap-1 font-mono text-[10px] font-medium text-verified">
                <Sparkles className="size-2.5 shrink-0" aria-hidden="true" />
                <span>
                  {formatMessage(ui.usageKpiPromptCacheBadge, {
                    count: formatCompactCount(totals.cachedTokens),
                  })}
                </span>
              </span>
            ) : (
              <span dir="ltr" className="font-mono text-muted-foreground tabular-nums">
                {formatCompactCount(totals.promptTokens)} in ·{' '}
                {formatCompactCount(totals.completionTokens)} out
              </span>
            )}
          </div>
        </div>

        {/* 3. Edge Cache Hits */}
        <div className="min-w-0 bg-background px-3.5 py-3.5">
          <div className="truncate text-[11px] font-medium text-muted-foreground">
            {ui.usageKpiCacheHits}
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <AnimatedNumber
              value={totals.cacheHits}
              format={formatCompactCount}
              className={cn(
                'font-mono text-xl font-semibold tracking-[-0.02em] tabular-nums',
                totals.cacheHits > 0 ? 'text-verified' : 'text-foreground',
              )}
            />
          </div>
          <div className="mt-1 text-[10.5px] text-muted-foreground">
            {formatMessage(ui.usageKpiHitRateSub, { pct: cacheHitRatePct })}
          </div>
        </div>

        {/* 4. Failovers Dodged */}
        <div className="min-w-0 bg-background px-3.5 py-3.5">
          <div className="truncate text-[11px] font-medium text-muted-foreground">
            {ui.usageKpiFailovers}
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <AnimatedNumber
              value={totals.failovers}
              format={formatCompactCount}
              className={cn(
                'font-mono text-xl font-semibold tracking-[-0.02em] tabular-nums',
                totals.failovers > 0 ? 'text-verified' : 'text-foreground',
              )}
            />
          </div>
          <div className="mt-1 truncate text-[10.5px] text-muted-foreground">
            {ui.usageKpiZeroDowntime}
          </div>
        </div>

        {/* 5. Avg Latency */}
        <div className="min-w-0 bg-background px-3.5 py-3.5">
          <div className="truncate text-[11px] font-medium text-muted-foreground">
            {ui.usageKpiAvgLatency}
          </div>
          <div className="mt-1.5 flex items-baseline gap-1">
            {totals.requests > 0 && totals.avgLatencyMs > 0 ? (
              <>
                <AnimatedNumber
                  value={Math.round(totals.avgLatencyMs)}
                  className="font-mono text-xl font-semibold tracking-[-0.02em] text-foreground tabular-nums"
                />
                <span dir="ltr" className="font-mono text-xs text-muted-foreground">
                  ms
                </span>
              </>
            ) : (
              <span dir="ltr" className="font-mono text-xl font-semibold text-muted-foreground">
                —
              </span>
            )}
          </div>
          <div className="mt-1 flex items-center gap-1 text-[10.5px] text-muted-foreground">
            <Clock className="size-2.5 shrink-0" aria-hidden="true" />
            <span dir="ltr" className="font-mono">
              {windowLabelShort}
            </span>
          </div>
        </div>

        {/* 6. Est. USD Saved */}
        <div className="min-w-0 bg-background px-3.5 py-3.5">
          <div className="truncate text-[11px] font-medium text-muted-foreground">
            {ui.usageKpiUsdSaved}
          </div>
          <div className="mt-1.5 flex items-baseline gap-1">
            <span
              dir="ltr"
              className={cn(
                'font-mono text-xl font-semibold tracking-[-0.02em] tabular-nums',
                totals.estimatedUsdSaved > 0 ? 'text-verified' : 'text-foreground',
              )}
            >
              {formatUsdSaved(totals.estimatedUsdSaved)}
            </span>
          </div>
          <div className="mt-1 truncate text-[10.5px] text-muted-foreground">
            {ui.usageKpiVsPaidApi}
          </div>
        </div>
      </section>

      {hasActivity && children}
      {/* Clean Empty State when 0 requests in window */}
      {!hasActivity ? (
        <motion.section
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(6px)' }}
          animate={{
            opacity: 1,
            transform: 'translateY(0px)',
            transition: { duration: reduceMotion ? 0.01 : 0.2, ease: EASE_OUT },
          }}
          className="px-6 py-10 text-center"
        >
          <div className="mx-auto flex max-w-md flex-col items-center space-y-4">
            <span className="inline-flex size-11 items-center justify-center rounded-xl border border-border-strong bg-background/60 text-verified">
              <BarChart3 className="size-5" aria-hidden="true" />
            </span>

            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-foreground">
                {days === 1 ? ui.usageEmptyTitle24h : formatMessage(ui.usageEmptyTitle, { days })}
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {connectedProviderCount > 0 ? ui.usageEmptyBody : ui.usageEmptyNoSourcesBody}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              {connectedProviderCount > 0 ? (
                <button
                  type="button"
                  onClick={onRunTestPing}
                  disabled={pinging || pingDisabled}
                  className="cta-glint inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50 instrument-press"
                >
                  {pinging ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Radio className="size-3.5" aria-hidden="true" />
                  )}
                  <span>{pinging ? ui.testingBtn : pingLabel}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenSources}
                  className="cta-glint inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                >
                  <Zap className="size-3.5" aria-hidden="true" />
                  <span>{ui.usageEmptyConnectSourceBtn}</span>
                </button>
              )}

              <Link
                href={connectGuideHref}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover instrument-press"
              >
                <span>{ui.usageEmptyOpenConnectBtn}</span>
                <ArrowRight className="size-3.5 rtl:rotate-180" aria-hidden="true" />
              </Link>
            </div>
            {children}
          </div>
        </motion.section>
      ) : (
        <>
          {/* Pure Lightweight SVG Activity Chart (Hourly 24h or Daily 7d/30d) */}
          <section aria-label={chartTitle} className="space-y-4 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <h3
                  className={cn(
                    'text-xs font-semibold text-foreground',
                    locale === 'en' && 'uppercase tracking-[0.06em]',
                  )}
                >
                  {chartTitle}
                </h3>
                {/* Chart Legend */}
                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] text-muted-foreground">
                  {metric === 'requests' && (
                    <>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="size-2 rounded-xs bg-verified" aria-hidden="true" />
                        <span>{ui.usageChartMetricRequests}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="size-2 rounded-xs bg-failed" aria-hidden="true" />
                        <span>{ui.usageChartLegendErrors}</span>
                      </span>
                    </>
                  )}
                  {metric === 'tokens' && (
                    <>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="size-2 rounded-xs bg-foreground/75" aria-hidden="true" />
                        <span>{ui.usageChartLegendPromptOut}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="size-2 rounded-xs bg-verified" aria-hidden="true" />
                        <span>{ui.usageChartLegendCached}</span>
                      </span>
                    </>
                  )}
                  {metric === 'failovers_cache' && (
                    <>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="size-2 rounded-xs bg-verified" aria-hidden="true" />
                        <span>{ui.usageChartLegendCacheHits}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="size-2 rounded-xs bg-degraded" aria-hidden="true" />
                        <span>{ui.usageChartLegendFailovers}</span>
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Metric Switcher */}
              <LayoutGroup id="usage-chart-metric">
                <div
                  role="group"
                  aria-label={chartTitle}
                  className="no-scrollbar inline-flex max-w-full items-center overflow-x-auto rounded-full border border-border bg-background/55 p-0.5 text-[11px]"
                >
                  {(
                    [
                      { id: 'requests' as const, label: ui.usageChartMetricRequests },
                      { id: 'tokens' as const, label: ui.usageChartMetricTokens },
                      {
                        id: 'failovers_cache' as const,
                        label: ui.usageChartMetricFailoversCache,
                      },
                    ] as const
                  ).map((item) => {
                    const active = metric === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setMetric(item.id)}
                        className={cn(
                          'relative shrink-0 cursor-pointer whitespace-nowrap rounded-full px-2.5 py-1 font-medium transition-colors duration-150 instrument-press',
                          active
                            ? 'text-primary-foreground'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {active && (
                          <motion.span
                            layoutId="usage-chart-metric-pill"
                            aria-hidden="true"
                            transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                            className="pointer-events-none absolute inset-0 z-0 rounded-full bg-primary"
                          />
                        )}
                        <span className="relative z-10">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </LayoutGroup>
            </div>

            {/* Interactive SVG Canvas + Crisp HTML Y-Axis + Clamped Tooltip (1:1 aspect ratio, zero text squash) */}
            <div
              className="relative mt-4 flex w-full select-none items-start gap-2"
              onPointerLeave={() => {
                if (focusedIdx === null) setHoveredIdx(null);
              }}
            >
              {/* HTML Y-Axis labels (crisp at every viewport width) */}
              <div
                dir="ltr"
                aria-hidden="true"
                className="flex h-[204px] w-9 shrink-0 flex-col justify-between py-2 text-right font-mono text-[10px] text-muted-foreground tabular-nums"
              >
                <span>{formatCompactCount(Math.round(chartMax))}</span>
                <span>{formatCompactCount(Math.round(chartMax * 0.5))}</span>
                <span>0</span>
              </div>

              <div ref={chartWrapRef} className="relative min-w-0 flex-1">
                <svg
                  viewBox={`0 0 ${svgW} ${svgH}`}
                  width="100%"
                  height={svgH}
                  role="group"
                  aria-label={`${chartTitle} (${windowLabelShort})`}
                  className="block h-[204px] w-full overflow-visible"
                >
                  {/* Horizontal gridlines: 100%, 50%, 0% */}
                  {[0, 0.5, 1].map((ratio) => {
                    const y = padTop + plotH * (1 - ratio);
                    return (
                      <line
                        key={ratio}
                        x1={padLeft}
                        y1={y}
                        x2={svgW - padRight}
                        y2={y}
                        stroke="currentColor"
                        strokeOpacity={ratio === 0 ? 0.18 : 0.08}
                        strokeDasharray={ratio === 0 ? undefined : '3 4'}
                        strokeWidth={1}
                      />
                    );
                  })}

                  {/* Activity Columns */}
                  {chartSeries.map((pt, idx) => {
                    const slotX = padLeft + idx * slotW;
                    const barX = slotX + (slotW - barW) / 2;
                    const baselineY = padTop + plotH;
                    const isHovered = hoveredIdx === idx;
                    const isFocused = focusedIdx === idx;
                    const dimOther = hoveredIdx !== null && !isHovered;

                    let primaryHeight = 0;
                    let secondaryHeight = 0;

                    if (metric === 'requests') {
                      const totalH = (pt.requests / chartMax) * plotH;
                      const errCount = Math.min(pt.errors, pt.requests);
                      const okCount = Math.max(0, pt.requests - errCount);
                      primaryHeight =
                        pt.requests > 0 ? Math.max(2, (okCount / chartMax) * plotH) : 0;
                      secondaryHeight =
                        errCount > 0 ? Math.max(2, (errCount / chartMax) * plotH) : 0;
                      if (okCount === 0 && errCount > 0) {
                        primaryHeight = 0;
                        secondaryHeight = Math.max(3, totalH);
                      }
                    } else if (metric === 'tokens') {
                      const cached = Math.min(pt.cachedTokens, pt.promptTokens);
                      const uncached = pt.promptTokens - cached + pt.completionTokens;
                      primaryHeight = uncached > 0 ? Math.max(2, (uncached / chartMax) * plotH) : 0;
                      secondaryHeight =
                        cached > 0 ? Math.max(2, (cached / chartMax) * plotH) : 0;
                    } else {
                      primaryHeight =
                        pt.cacheHits > 0 ? Math.max(2, (pt.cacheHits / chartMax) * plotH) : 0;
                      secondaryHeight =
                        pt.failovers > 0 ? Math.max(2, (pt.failovers / chartMax) * plotH) : 0;
                    }

                    const totalStack = primaryHeight + secondaryHeight;
                    const clampedPrimary =
                      totalStack > plotH ? (primaryHeight / totalStack) * plotH : primaryHeight;
                    const clampedSecondary =
                      totalStack > plotH ? (secondaryHeight / totalStack) * plotH : secondaryHeight;

                    return (
                      <g key={pt.key}>
                        {/* Subtle hover / keyboard-focus column guide */}
                        {(isHovered || isFocused) && (
                          <rect
                            x={slotX + 1}
                            y={padTop}
                            width={Math.max(2, slotW - 2)}
                            height={plotH}
                            rx={4}
                            fill="currentColor"
                            fillOpacity={isFocused ? 0.08 : 0.05}
                            stroke={isFocused ? 'var(--foreground)' : 'none'}
                            strokeOpacity={isFocused ? 0.45 : 0}
                            strokeWidth={1.25}
                          />
                        )}

                        {/* Idle dot when day has 0 for active metric */}
                        {clampedPrimary === 0 && clampedSecondary === 0 && (
                          <rect
                            x={barX}
                            y={baselineY - 2}
                            width={barW}
                            height={2}
                            rx={1}
                            fill="currentColor"
                            fillOpacity={isHovered ? 0.35 : 0.14}
                          />
                        )}

                        {/* Primary Bar */}
                        {clampedPrimary > 0 && (
                          <rect
                            x={barX}
                            y={baselineY - clampedPrimary}
                            width={barW}
                            height={clampedPrimary}
                            rx={clampedSecondary > 0 ? 1 : 2.5}
                            fill={metric === 'tokens' ? 'currentColor' : 'var(--status-verified)'}
                            fillOpacity={
                              dimOther
                                ? metric === 'tokens'
                                  ? 0.28
                                  : 0.36
                                : isHovered
                                  ? metric === 'tokens'
                                    ? 0.92
                                    : 0.96
                                  : metric === 'tokens'
                                    ? 0.65
                                    : 0.8
                            }
                          />
                        )}

                        {/* Secondary Stacked Segment */}
                        {clampedSecondary > 0 && (
                          <rect
                            x={barX}
                            y={baselineY - clampedPrimary - clampedSecondary}
                            width={barW}
                            height={clampedSecondary}
                            rx={2}
                            fill={
                              metric === 'requests'
                                ? 'var(--status-failed)'
                                : metric === 'tokens'
                                  ? 'var(--status-verified)'
                                  : 'var(--status-degraded)'
                            }
                            fillOpacity={dimOther ? 0.36 : isHovered ? 1 : 0.88}
                          />
                        )}

                        {/* Interactive Hit Area (Pointer + Keyboard Arrow Navigation) */}
                        <rect
                          x={slotX}
                          y={padTop}
                          width={slotW}
                          height={plotH + padBottom}
                          fill="transparent"
                          data-chart-bar={idx}
                          className="cursor-pointer focus:outline-none"
                          tabIndex={(focusedIdx ?? 0) === idx ? 0 : -1}
                          role="button"
                          aria-label={
                            metric === 'requests'
                              ? `${pt.tooltipLabel}: ${pt.requests} ${ui.usageChartMetricRequests}`
                              : metric === 'tokens'
                                ? `${pt.tooltipLabel}: ${formatCompactCount(pt.promptTokens + pt.completionTokens)} ${ui.usageChartMetricTokens}`
                                : `${pt.tooltipLabel}: ${pt.cacheHits} ${ui.usageChartLegendCacheHits}, ${pt.failovers} ${ui.usageChartLegendFailovers}`
                          }
                          onPointerEnter={() => setHoveredIdx(idx)}
                          onClick={() => setHoveredIdx((prev) => (prev === idx ? null : idx))}
                          onFocus={() => {
                            setFocusedIdx(idx);
                            setHoveredIdx(idx);
                          }}
                          onBlur={() => {
                            setFocusedIdx((prev) => (prev === idx ? null : prev));
                            setHoveredIdx((prev) => (prev === idx ? null : prev));
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                              e.preventDefault();
                              const delta = e.key === 'ArrowRight' ? 1 : -1;
                              const nextIdx =
                                (idx + delta + chartSeries.length) % chartSeries.length;
                              setFocusedIdx(nextIdx);
                              setHoveredIdx(nextIdx);
                              const nextEl = chartWrapRef.current?.querySelector<SVGRectElement>(
                                `[data-chart-bar="${nextIdx}"]`,
                              );
                              nextEl?.focus();
                            } else if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setHoveredIdx((prev) => (prev === idx ? null : idx));
                            } else if (e.key === 'Escape') {
                              setHoveredIdx(null);
                            }
                          }}
                        />
                      </g>
                    );
                  })}
                </svg>

                {/* Interactive Floating Tooltip (clamped cleanly inside chart container) */}
                <AnimatePresence initial={false}>
                  {activePoint && hoveredIdx !== null && (
                    <motion.div
                      {...fadeMotion(reduceMotion)}
                      role="status"
                      className="pointer-events-none absolute top-2 z-20 w-[min(212px,calc(100%-16px))] rounded-xl border border-border-strong bg-tooltip px-3 py-2.5 text-[11px] shadow-xl"
                      style={
                        hoveredIdx < chartSeries.length / 2
                          ? {
                              left: `clamp(8px, ${(((hoveredIdx + 0.5) / chartSeries.length) * 100 + 4).toFixed(1)}%, max(8px, calc(100% - 220px)))`,
                            }
                          : {
                              right: `clamp(8px, ${(((chartSeries.length - hoveredIdx - 0.5) / chartSeries.length) * 100 + 4).toFixed(1)}%, max(8px, calc(100% - 220px)))`,
                            }
                      }
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-border pb-1.5">
                        <span dir="ltr" className="font-mono font-semibold text-foreground">
                          {activePoint.tooltipLabel}
                        </span>
                        {activePoint.estimatedUsdSaved > 0 && (
                          <span
                            dir="ltr"
                            className="font-mono text-[10px] font-medium text-verified"
                          >
                            {formatUsdSaved(activePoint.estimatedUsdSaved)}
                          </span>
                        )}
                      </div>

                      <div className="mt-1.5 space-y-1 text-[11px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">
                            {ui.usageChartMetricRequests}
                          </span>
                          <span
                            dir="ltr"
                            className="font-mono font-medium text-foreground tabular-nums"
                          >
                            {activePoint.requests.toLocaleString('en-US')}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">{ui.usageChartMetricTokens}</span>
                          <span
                            dir="ltr"
                            className="font-mono font-medium text-foreground tabular-nums"
                          >
                            {formatCompactCount(
                              activePoint.promptTokens + activePoint.completionTokens,
                            )}
                          </span>
                        </div>
                        {activePoint.cachedTokens > 0 && (
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-muted-foreground">
                              {ui.usageChartLegendCached}
                            </span>
                            <span
                              dir="ltr"
                              className="font-mono font-medium text-verified tabular-nums"
                            >
                              {formatCompactCount(activePoint.cachedTokens)}
                            </span>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">
                            {ui.usageChartLegendCacheHits}
                          </span>
                          <span
                            dir="ltr"
                            className={cn(
                              'font-mono font-medium tabular-nums',
                              activePoint.cacheHits > 0
                                ? 'text-verified'
                                : 'text-secondary-foreground',
                            )}
                          >
                            {activePoint.cacheHits.toLocaleString('en-US')}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">
                            {ui.usageChartLegendFailovers}
                          </span>
                          <span
                            dir="ltr"
                            className={cn(
                              'font-mono font-medium tabular-nums',
                              activePoint.failovers > 0
                                ? 'text-degraded'
                                : 'text-secondary-foreground',
                            )}
                          >
                            {activePoint.failovers.toLocaleString('en-US')}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">{ui.usageChartLegendErrors}</span>
                          <span
                            dir="ltr"
                            className={cn(
                              'font-mono font-medium tabular-nums',
                              activePoint.errors > 0 ? 'text-failed' : 'text-secondary-foreground',
                            )}
                          >
                            {activePoint.errors.toLocaleString('en-US')}
                          </span>
                        </div>
                        {activePoint.avgLatencyMs > 0 && (
                          <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-1">
                            <span className="text-muted-foreground">{ui.usageKpiAvgLatency}</span>
                            <span
                              dir="ltr"
                              className="font-mono text-secondary-foreground tabular-nums"
                            >
                              {Math.round(activePoint.avgLatencyMs)}ms
                            </span>
                          </div>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* X-Axis Labels (HH:00 for 24h, Mon D for 7d/30d) */}
                <div
                  dir="ltr"
                  className="mt-1 flex items-center justify-between gap-1 overflow-hidden px-1 font-mono text-[9.5px] text-muted-foreground tabular-nums sm:text-[10px]"
                >
                  {xAxisLabelIndices.map((idx) => (
                    <span key={chartSeries[idx]!.key} className="truncate">
                      {chartSeries[idx]!.axisLabel}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Two-Column Breakdown: Per-API-Key Usage & Top Models (3C Hairline Ledger) */}
          <div className="grid gap-8 border-t border-border pt-6 lg:grid-cols-12">
            {/* Per-API-Key Usage Table */}
            <section aria-label={ui.usagePerKeyTitle} className="min-w-0 lg:col-span-6">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="size-3.5 text-verified" aria-hidden="true" />
                  <h3
                    className={cn(
                      'text-xs font-semibold text-foreground',
                      locale === 'en' && 'uppercase tracking-[0.06em]',
                    )}
                  >
                    {ui.usagePerKeyTitle}
                  </h3>
                </div>
                <span
                  dir="ltr"
                  className="font-mono text-[11px] text-muted-foreground tabular-nums"
                >
                  {byApiKeyRows.length}
                </span>
              </div>

              {byApiKeyRows.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                  {ui.usagePerKeyEmpty}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[420px] border-collapse text-start text-xs">
                    <thead>
                      <tr className="border-b border-border text-[10.5px] text-muted-foreground">
                        <th className="py-2 pe-3 text-start font-medium">{ui.usagePerKeyColKey}</th>
                        <th className="px-2 py-2 text-end font-medium">{ui.usagePerKeyColReqs}</th>
                        <th className="px-2 py-2 text-end font-medium">
                          {ui.usagePerKeyColTokens}
                        </th>
                        <th className="px-2 py-2 text-end font-medium">
                          {ui.usagePerKeyColErrors}
                        </th>
                        <th className="px-2 py-2 text-end font-medium">
                          {ui.usagePerKeyColFailovers}
                        </th>
                        <th className="py-2 ps-2 text-end font-medium">
                          {ui.usagePerKeyColLastActive}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {byApiKeyRows.map((row) => {
                        const resolved = resolveKeyLabel(row.apiKeyId);
                        const rowTokens = row.promptTokens + (row.completionTokens ?? 0);
                        return (
                          <tr
                            key={row.apiKeyId}
                            className="transition-colors hover:bg-surface-hover"
                          >
                            <td className="py-2.5 pe-3">
                              <div className="min-w-0">
                                <div className="truncate font-medium text-foreground">
                                  {resolved.name}
                                </div>
                                {resolved.prefix && (
                                  <code
                                    dir="ltr"
                                    className="block truncate font-mono text-[10.5px] text-muted-foreground"
                                  >
                                    {resolved.prefix}••••
                                  </code>
                                )}
                              </div>
                            </td>
                            <td className="px-2 py-2.5 text-end font-mono font-medium text-foreground tabular-nums">
                              <span dir="ltr">{formatCompactCount(row.requests)}</span>
                            </td>
                            <td className="px-2 py-2.5 text-end font-mono text-secondary-foreground tabular-nums">
                              <span dir="ltr">{formatCompactCount(rowTokens)}</span>
                            </td>
                            <td className="px-2 py-2.5 text-end font-mono tabular-nums">
                              <span
                                dir="ltr"
                                className={
                                  row.errors > 0
                                    ? 'font-medium text-failed'
                                    : 'text-muted-foreground'
                                }
                              >
                                {row.errors}
                              </span>
                            </td>
                            <td className="px-2 py-2.5 text-end font-mono tabular-nums">
                              <span
                                dir="ltr"
                                className={
                                  row.failovers > 0
                                    ? 'font-medium text-verified'
                                    : 'text-muted-foreground'
                                }
                              >
                                {row.failovers}
                              </span>
                            </td>
                            <td
                              className="py-2.5 ps-2 text-end font-mono text-[10.5px] text-muted-foreground tabular-nums"
                              title={formatUtcTooltipTime(row.lastUsedAtMs)}
                            >
                              <span suppressHydrationWarning>
                                {row.lastUsedAtMs > 0
                                  ? formatRelativeTime(row.lastUsedAtMs, locale)
                                  : '—'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Top Models Breakdown */}
            <section
              aria-label={ui.usageTopModelsTitle}
              className="flex min-w-0 flex-col justify-between gap-4 border-t border-border pt-6 lg:col-span-6 lg:border-s lg:border-t-0 lg:ps-8 lg:pt-0"
            >
              <div>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Cpu className="size-3.5 text-verified" aria-hidden="true" />
                    <h3
                      className={cn(
                        'text-xs font-semibold text-foreground',
                        locale === 'en' && 'uppercase tracking-[0.06em]',
                      )}
                    >
                      {ui.usageTopModelsTitle}
                    </h3>
                  </div>
                  <span
                    dir="ltr"
                    className="font-mono text-[11px] text-muted-foreground tabular-nums"
                  >
                    {byModelRows.length}
                  </span>
                </div>

                {byModelRows.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                    {ui.usageTopModelsEmpty}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <AnimatePresence initial={false}>
                      {visibleModelRows.map((row, idx) => {
                        const sharePct = Math.min(
                          100,
                          Math.max(
                            4,
                            Math.round((row.requests / Math.max(1, topModelMaxRequests)) * 100),
                          ),
                        );
                        const displayName = MODEL_NAME_MAP.get(row.modelId) ?? row.modelId;
                        const rowTokens = row.promptTokens + (row.completionTokens ?? 0);

                        return (
                          <motion.div
                            key={row.modelId}
                            {...accordionMotion(reduceMotion)}
                            className="space-y-1.5 overflow-hidden"
                          >
                            <div className="flex items-start justify-between gap-3 text-xs">
                              <div className="flex min-w-0 flex-1 items-center gap-2">
                                <span
                                  dir="ltr"
                                  className="w-4 shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums"
                                >
                                  {idx + 1}.
                                </span>
                                <BrandIcon
                                  brandKey={getModelBrandKey(row.modelId)}
                                  size={14}
                                  className="shrink-0 text-foreground"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="truncate font-medium text-foreground">
                                    {displayName}
                                  </div>
                                  {displayName !== row.modelId && (
                                    <code
                                      dir="ltr"
                                      className="block truncate font-mono text-[10px] text-muted-foreground"
                                    >
                                      {row.modelId}
                                    </code>
                                  )}
                                </div>
                              </div>

                              <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-2.5 gap-y-0.5 font-mono text-[11px] tabular-nums">
                                <span dir="ltr" className="font-semibold text-foreground">
                                  {formatCompactCount(row.requests)}
                                </span>
                                <span dir="ltr" className="text-muted-foreground">
                                  {formatCompactCount(rowTokens)} tok
                                </span>
                                {row.cacheHits > 0 && (
                                  <span
                                    dir="ltr"
                                    className="rounded-full border border-verified-border bg-verified-bg px-1.5 py-px text-[9.5px] font-medium text-verified"
                                  >
                                    {row.cacheHits} cache
                                  </span>
                                )}
                                {row.avgLatencyMs > 0 && (
                                  <span dir="ltr" className="text-secondary-foreground">
                                    {Math.round(row.avgLatencyMs)}ms
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Visual Share Bar */}
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-border/65">
                              <motion.div
                                className="h-full origin-left rounded-full bg-verified rtl:origin-right"
                                initial={reduceMotion ? false : { transform: 'scaleX(0)' }}
                                animate={{ transform: `scaleX(${sharePct / 100})` }}
                                transition={{ duration: reduceMotion ? 0 : 0.26 }}
                              />
                            </div>
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>

                    {byModelRows.length > 8 && (
                      <button
                        type="button"
                        aria-expanded={expandedModels}
                        onClick={() => setExpandedModels((prev) => !prev)}
                        className="cursor-pointer text-[11px] font-medium text-muted-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
                      >
                        {expandedModels
                          ? ui.unlockedHideAllBtn
                          : formatMessage(ui.unlockedShowAllBtn, { count: byModelRows.length })}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Compact Providers Served Mix Strip */}
              {providerMix.length > 0 && (
                <div className="border-t border-border/70 pt-3">
                  <div className="mb-2 text-[10.5px] font-medium text-muted-foreground">
                    {ui.usageProviderMixLabel}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {providerMix.slice(0, 8).map(([providerId, count]) => (
                      <span
                        key={providerId}
                        dir="ltr"
                        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background/50 px-2.5 py-0.5 font-mono text-[10.5px] text-secondary-foreground"
                      >
                        <span>{formatProviderShort(providerId)}</span>
                        <span className="font-semibold text-foreground tabular-nums">
                          {formatCompactCount(count)}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* Recent Activity Log (Last 25 Calls, 3C Hairline Ledger) */}
          <section aria-label={ui.usageLogsTitle} className="border-t border-border pt-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3
                className={cn(
                  'text-xs font-semibold text-foreground',
                  locale === 'en' && 'uppercase tracking-[0.06em]',
                )}
              >
                {ui.usageLogsTitle}
              </h3>
              <span dir="ltr" className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {recentLogs.length} / 25
              </span>
            </div>

            {recentLogs.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                {ui.usageLogsEmpty}
              </div>
            ) : (
              <div
                tabIndex={0}
                role="region"
                aria-label={ui.usageLogsTitle}
                className="overflow-x-auto"
              >
                <table className="w-full min-w-[760px] border-collapse text-start text-xs">
                  <thead>
                    <tr className="border-b border-border text-[10.5px] text-muted-foreground">
                      <th className="py-2 pe-3 text-start font-medium">{ui.usageLogsColTime}</th>
                      <th className="px-2.5 py-2 text-start font-medium">{ui.usageLogsColKey}</th>
                      <th className="px-2.5 py-2 text-start font-medium">{ui.usageLogsColModel}</th>
                      <th className="px-2.5 py-2 text-start font-medium">
                        {ui.usageLogsColProvider}
                      </th>
                      <th className="px-2.5 py-2 text-start font-medium">
                        {ui.usageLogsColStatus}
                      </th>
                      <th className="px-2.5 py-2 text-end font-medium">{ui.usageLogsColLatency}</th>
                      <th className="px-2.5 py-2 text-start font-medium">
                        {ui.usageLogsColFeatures}
                      </th>
                      <th className="py-2 ps-2.5 text-end font-medium">{ui.usageLogsColReceipt}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {recentLogs.map((log, idx) => {
                      const resolvedKey = resolveKeyLabel(log.apiKeyId);
                      const showRequestedHint =
                        Boolean(log.modelRequested) && log.modelRequested !== log.modelServed;
                      const logTokens = log.promptTokens + log.completionTokens;
                      const hasFeatures =
                        log.cacheHit ||
                        log.redactedCount > 0 ||
                        log.webSearchSources > 0 ||
                        log.failovers > 0;

                      return (
                        <tr
                          key={`${log.timestampMs}-${log.receiptId ?? idx}`}
                          className="transition-colors hover:bg-surface-hover"
                        >
                          <td
                            className="whitespace-nowrap py-2.5 pe-3 font-mono text-[11px] text-muted-foreground tabular-nums"
                            title={formatUtcTooltipTime(log.timestampMs)}
                          >
                            <span suppressHydrationWarning>
                              {log.timestampMs > 0
                                ? formatRelativeTime(log.timestampMs, locale)
                                : '—'}
                            </span>
                          </td>

                          <td className="max-w-[140px] px-2.5 py-2.5">
                            <span
                              className="block truncate font-medium text-foreground"
                              title={
                                resolvedKey.prefix
                                  ? `${resolvedKey.name} (${resolvedKey.prefix}••••)`
                                  : resolvedKey.name
                              }
                            >
                              {resolvedKey.name}
                            </span>
                          </td>

                          <td className="max-w-[230px] px-2.5 py-2.5">
                            <div className="flex min-w-0 items-center gap-2">
                              <BrandIcon
                                brandKey={getModelBrandKey(log.modelServed || log.modelRequested)}
                                size={13}
                                className="shrink-0 text-foreground"
                              />
                              <div className="min-w-0">
                                <code
                                  dir="ltr"
                                  className="block truncate font-mono text-[11px] text-foreground"
                                >
                                  {log.modelServed || log.modelRequested}
                                </code>
                                {showRequestedHint && (
                                  <span
                                    dir="ltr"
                                    className="block truncate font-mono text-[9.5px] text-muted-foreground"
                                  >
                                    via {log.modelRequested}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          <td className="whitespace-nowrap px-2.5 py-2.5 text-secondary-foreground">
                            <span dir="ltr" className="font-mono text-[11px]">
                              {formatProviderShort(log.provider)}
                            </span>
                          </td>

                          <td className="whitespace-nowrap px-2.5 py-2.5">
                            <span
                              dir="ltr"
                              className={cn(
                                'inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums',
                                getHttpStatusClasses(log.status),
                              )}
                            >
                              {log.status}
                            </span>
                          </td>

                          <td className="whitespace-nowrap px-2.5 py-2.5 text-end font-mono tabular-nums">
                            <div dir="ltr" className="text-[11px] text-foreground">
                              {Math.round(log.latencyMs)}ms
                            </div>
                            {logTokens > 0 && (
                              <div dir="ltr" className="text-[9.5px] text-muted-foreground">
                                {formatCompactCount(logTokens)} tok
                              </div>
                            )}
                          </td>

                          <td className="px-2.5 py-2.5">
                            {hasFeatures ? (
                              <div className="flex flex-wrap items-center gap-1">
                                {log.cacheHit && (
                                  <span
                                    dir="ltr"
                                    className="inline-flex items-center rounded-full border border-verified-border bg-verified-bg px-1.5 py-px font-mono text-[9.5px] font-semibold text-verified"
                                  >
                                    {t.extras.misc.cacheHit}
                                  </span>
                                )}
                                {log.redactedCount > 0 && (
                                  <span
                                    dir="ltr"
                                    title={`${log.redactedCount} secret(s) auto-redacted`}
                                    className="inline-flex items-center rounded-full border border-verified-border/80 bg-verified-bg/60 px-1.5 py-px font-mono text-[9.5px] font-semibold text-verified"
                                  >
                                    {log.redactedCount > 1
                                      ? `REDACTED ×${log.redactedCount}`
                                      : 'REDACTED'}
                                  </span>
                                )}
                                {log.webSearchSources > 0 && (
                                  <span
                                    dir="ltr"
                                    title={`${log.webSearchSources} web search source(s)`}
                                    className="inline-flex items-center rounded-full border border-border-strong bg-background/60 px-1.5 py-px font-mono text-[9.5px] font-semibold text-foreground"
                                  >
                                    {log.webSearchSources > 1
                                      ? `ONLINE · ${log.webSearchSources}`
                                      : 'ONLINE'}
                                  </span>
                                )}
                                {log.failovers > 0 && (
                                  <span
                                    dir="ltr"
                                    title={`${log.failovers} automatic failover(s)`}
                                    className="inline-flex items-center rounded-full border border-degraded-border bg-degraded-bg px-1.5 py-px font-mono text-[9.5px] font-semibold text-degraded"
                                  >
                                    {log.failovers > 1 ? `FAILOVER ×${log.failovers}` : 'FAILOVER'}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span
                                dir="ltr"
                                className="font-mono text-[11px] text-muted-foreground"
                              >
                                —
                              </span>
                            )}
                          </td>

                          <td className="whitespace-nowrap py-2.5 ps-2.5 text-end">
                            {log.receiptId ? (
                              <Link
                                href={localizePath(`/verify?receipt=${encodeURIComponent(log.receiptId)}`, locale)}
                                rel="nofollow"
                                className="inline-flex items-center gap-1 font-medium text-verified hover:underline underline-offset-4 instrument-press"
                              >
                                <span>{ui.usageLogsVerifyBtn}</span>
                                <ArrowRight
                                  className="size-3 shrink-0 rtl:rotate-180"
                                  aria-hidden="true"
                                />
                              </Link>
                            ) : (
                              <span
                                dir="ltr"
                                className="font-mono text-[11px] text-muted-foreground"
                              >
                                —
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
