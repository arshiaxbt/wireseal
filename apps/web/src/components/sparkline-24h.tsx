'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import type { HourlyMetricBucket } from '@wireseal/shared/header-constants';
import { formatMessage } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';

export interface Sparkline24hProps {
  readonly buckets: readonly HourlyMetricBucket[];
  readonly modelName: string;
  readonly observedAt: string;
  readonly liveAvailable?: boolean;
}

const SLOTS = 24;

// End on the directory snapshot's UTC hour, including trailing hours with no calls.
function build24HourGrid(buckets: readonly HourlyMetricBucket[], observedAt: string) {
  const end = Math.floor(Date.parse(observedAt) / 3_600_000);
  if (!Number.isFinite(end) || buckets.length === 0) return [];
  const grid: (HourlyMetricBucket | null)[] = Array.from({ length: SLOTS }, () => null);
  for (const bucket of buckets) {
    if (!bucket || typeof bucket.hourUtc !== 'string' ||
      !Number.isSafeInteger(bucket.calls) || !Number.isSafeInteger(bucket.okCalls) ||
      bucket.calls < 1 || bucket.okCalls < 0 || bucket.okCalls > bucket.calls) continue;
    const hour = Math.floor(Date.parse(bucket.hourUtc) / 3_600_000);
    const index = SLOTS - 1 - (end - hour);
    if (index >= 0 && index < SLOTS) grid[index] = bucket;
  }
  return grid;
}

function measuredTtft(slot: HourlyMetricBucket | null): number | null {
  const ms = slot?.p50TtftMs;
  return slot && slot.calls > 0 && ms != null && Number.isFinite(ms) && ms > 0 ? ms : null;
}

export function Sparkline24h({
  buckets,
  modelName,
  observedAt,
  liveAvailable = true,
}: Sparkline24hProps) {
  const { t } = useI18n();
  const grid = React.useMemo(() => build24HourGrid(buckets, observedAt), [buckets, observedAt]);

  const stats = React.useMemo(() => {
    let totalCalls = 0;
    let totalOk = 0;
    const ttfts: number[] = [];
    for (const slot of grid) {
      if (!slot || slot.calls <= 0) continue;
      totalCalls += slot.calls;
      totalOk += slot.okCalls;
      const ms = measuredTtft(slot);
      if (ms !== null) ttfts.push(ms);
    }
    const avgOkPct = totalCalls > 0 ? Number(((totalOk / totalCalls) * 100).toFixed(1)) : null;
    ttfts.sort((a, b) => a - b);
    const mid = (ttfts.length - 1) / 2;
    const medianTtft = ttfts.length === 0 ? null
      : Math.round((ttfts[Math.floor(mid)]! + ttfts[Math.ceil(mid)]!) / 2);
    return {
      totalCalls, avgOkPct, ttftCount: ttfts.length, medianTtft,
      minTtft: ttfts[0] ?? 0, maxTtft: ttfts.at(-1) ?? 0,
    };
  }, [grid]);

  const svgW = 104;
  const svgH = 24;
  const barGap = 1.2;
  const barW = (svgW - barGap * (SLOTS - 1)) / SLOTS;

  // Do not interpolate missing hours. Round caps show isolated observations.
  const ttftPath = React.useMemo(() => {
    if (!stats.ttftCount) return '';
    const span = Math.max(50, stats.maxTtft - stats.minTtft);
    const padTop = 3;
    const padBot = 5;
    const usableH = svgH - padTop - padBot;
    const pts: string[] = [];
    let previous = -2;

    for (let i = 0; i < grid.length; i++) {
      const ms = measuredTtft(grid[i] ?? null);
      if (ms === null) continue;
      const cx = i * (barW + barGap) + barW / 2;
      // Lower latency = higher on sparkline
      const norm = (ms - stats.minTtft) / span;
      const cy = padTop + norm * usableH;
      const point = `${cx.toFixed(1)},${cy.toFixed(1)}`;
      pts.push(i === previous + 1 ? `L${point}` : `M${point}h0`);
      previous = i;
    }
    return pts.join(' ');
  }, [grid, stats.ttftCount, stats.minTtft, stats.maxTtft, svgH, barW, barGap]);

  const calls = stats.totalCalls === 1
    ? t.proofDrawer.oneCall
    : formatMessage(t.proofDrawer.calls, { count: stats.totalCalls });
  const idle = liveAvailable ? t.status.catalogLive : t.common.offline;
  const ariaLabel = [
    modelName,
    calls,
    stats.totalCalls ? `${t.workspace.success} ${stats.avgOkPct}%` : idle,
    stats.medianTtft === null ? null : formatMessage(t.observatory.kpiMedianTtftTemplate, { ms: stats.medianTtft }),
  ].filter(Boolean).join(' · ');

  if (stats.totalCalls === 0) {
    return (
      <div role="img" aria-label={ariaLabel} className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className={liveAvailable ? 'text-verified/60' : 'text-failed/60'}
        >
          ···
        </span>
        <span className="font-mono text-[10px] text-muted-foreground">{idle}</span>
      </div>
    );
  }

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      width={svgW}
      height={svgH}
      role="img"
      aria-label={ariaLabel}
      className="block shrink-0 overflow-visible"
      preserveAspectRatio="none"
    >
      {grid.map((slot, idx) => {
        const x = idx * (barW + barGap);
        if (!slot || slot.calls === 0) {
          const idleH = 5;
          return (
            <rect
              key={idx}
              x={x}
              y={svgH - idleH}
              width={barW}
              height={idleH}
              rx={1}
              fill={liveAvailable ? 'currentColor' : 'var(--status-failed)'}
              fillOpacity={liveAvailable ? 0.14 : 0.25}
            />
          );
        }

        const pct = slot.okCalls / slot.calls;
        const fill =
          pct >= 0.98
            ? 'var(--status-verified)'
            : pct >= 0.85
              ? 'var(--status-degraded)'
              : 'var(--status-failed)';
        const barH = Math.max(8, Math.round((svgH - 4) * Math.max(0.35, pct)));
        return (
          <rect
            key={idx}
            x={x}
            y={svgH - barH}
            width={barW}
            height={barH}
            rx={1.25}
            fill={fill}
            fillOpacity={0.78}
          />
        );
      })}

      {ttftPath && (
        <path
          d={ttftPath}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.85}
          strokeWidth={1.25}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}
