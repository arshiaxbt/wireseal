'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import type { HourlyMetricBucket } from '@wireseal/shared/header-constants';
import { cn } from '@/lib/utils';

export interface Sparkline24hProps {
  readonly buckets: readonly HourlyMetricBucket[];
  readonly modelName: string;
  readonly liveAvailable?: boolean;
  readonly variant?: 'compact' | 'inspector';
  readonly className?: string;
}

const SLOTS = 24;

function build24HourGrid(buckets: readonly HourlyMetricBucket[]): readonly (HourlyMetricBucket | null)[] {
  if (buckets.length === 0) {
    return Array.from({ length: SLOTS }, () => null);
  }

  // Anchor 24h window to the latest bucket hour so SSR & client hydration remain 100% deterministic
  const sorted = [...buckets].sort((a, b) => a.hourUtc.localeCompare(b.hourUtc));
  const latestMs = Date.parse(sorted[sorted.length - 1]!.hourUtc);
  if (!Number.isFinite(latestMs)) {
    const pad = Math.max(0, SLOTS - sorted.length);
    return [
      ...Array.from({ length: pad }, () => null),
      ...sorted.slice(Math.max(0, sorted.length - SLOTS)),
    ];
  }

  const byHour = new Map<string, HourlyMetricBucket>();
  for (const b of sorted) {
    byHour.set(b.hourUtc.slice(0, 13), b);
  }

  const endHourMs = Math.floor(latestMs / 3_600_000) * 3_600_000;
  const grid: (HourlyMetricBucket | null)[] = [];
  for (let i = SLOTS - 1; i >= 0; i--) {
    const key = new Date(endHourMs - i * 3_600_000).toISOString().slice(0, 13);
    grid.push(byHour.get(key) ?? null);
  }
  return grid;
}

/**
 * Lightweight pure inline SVG 24h uptime bar + TTFT trendline sparkline (<2 KB, zero deps,
 * zero SVG CSS transforms so LayoutCount stays minimal).
 */
export function Sparkline24h({
  buckets,
  modelName,
  liveAvailable = true,
  variant = 'compact',
  className,
}: Sparkline24hProps) {
  const grid = React.useMemo(() => build24HourGrid(buckets), [buckets]);

  const stats = React.useMemo(() => {
    let totalCalls = 0;
    let totalOk = 0;
    const ttfts: number[] = [];
    for (const slot of grid) {
      if (!slot || slot.calls <= 0) continue;
      totalCalls += slot.calls;
      totalOk += slot.okCalls;
      if (slot.p50TtftMs !== null && Number.isFinite(slot.p50TtftMs)) {
        ttfts.push(slot.p50TtftMs);
      }
    }
    const avgOkPct = totalCalls > 0 ? Number(((totalOk / totalCalls) * 100).toFixed(1)) : null;
    const minTtft = ttfts.length > 0 ? Math.min(...ttfts) : 0;
    const maxTtft = ttfts.length > 0 ? Math.max(...ttfts) : 0;
    const medianTtft =
      ttfts.length > 0
        ? Math.round([...ttfts].sort((a, b) => a - b)[Math.floor(ttfts.length / 2)]!)
        : null;
    return { totalCalls, avgOkPct, ttftCount: ttfts.length, minTtft, maxTtft, medianTtft };
  }, [grid]);

  const isCompact = variant === 'compact';
  const svgW = isCompact ? 104 : 264;
  const svgH = isCompact ? 24 : 38;
  const barGap = isCompact ? 1.2 : 2.2;
  const barW = (svgW - barGap * (SLOTS - 1)) / SLOTS;

  // Build subtle TTFT polyline across observed hours when >= 2 points exist
  const ttftPoints = React.useMemo(() => {
    if (stats.ttftCount < 2) return '';
    const span = Math.max(50, stats.maxTtft - stats.minTtft);
    const padTop = 3;
    const padBot = 5;
    const usableH = svgH - padTop - padBot;
    const pts: string[] = [];

    for (let i = 0; i < grid.length; i++) {
      const slot = grid[i];
      if (!slot || slot.p50TtftMs === null) continue;
      const cx = i * (barW + barGap) + barW / 2;
      // Lower latency = higher on sparkline
      const norm = (slot.p50TtftMs - stats.minTtft) / span;
      const cy = padTop + norm * usableH;
      pts.push(`${cx.toFixed(1)},${cy.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [grid, stats.ttftCount, stats.minTtft, stats.maxTtft, svgH, barW, barGap]);

  const ariaLabel =
    stats.totalCalls > 0
      ? `24-hour telemetry for ${modelName}: ${stats.totalCalls} observed calls, ${stats.avgOkPct}% healthy${
          stats.medianTtft !== null ? `, median ${stats.medianTtft}ms TTFT` : ''
        }.`
      : `24-hour telemetry for ${modelName}: ${
          liveAvailable ? 'catalog live, awaiting observed calls' : 'upstream currently offline'
        }.`;

  if (isCompact && stats.totalCalls === 0) {
    return (
      <div
        role="img"
        aria-label={ariaLabel}
        className={cn('inline-flex items-center gap-1.5', className)}
      >
        <span aria-hidden="true" className="inline-flex items-center gap-0.5">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <span
              key={i}
              className={cn(
                'block size-1 rounded-full',
                liveAvailable ? 'bg-verified/40' : 'bg-failed/40',
              )}
            />
          ))}
        </span>
        <span className="font-mono text-[10px] text-muted-foreground">
          {liveAvailable ? 'Ready' : 'Offline'}
        </span>
      </div>
    );
  }

  return (
    <div className={cn('inline-flex items-center gap-2', !isCompact && 'w-full flex-col items-stretch gap-1.5', className)}>
      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        width={isCompact ? svgW : undefined}
        height={svgH}
        role="img"
        aria-label={ariaLabel}
        className={cn('block shrink-0 overflow-visible', !isCompact && 'h-[38px] w-full')}
        preserveAspectRatio="none"
      >
        {grid.map((slot, idx) => {
          const x = idx * (barW + barGap);
          if (!slot || slot.calls === 0) {
            const idleH = isCompact ? 5 : 8;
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

          const pct = slot.okRate;
          const fill =
            pct >= 0.98
              ? 'var(--status-verified)'
              : pct >= 0.85
                ? 'var(--status-degraded)'
                : 'var(--status-failed)';
          const barH = Math.max(isCompact ? 8 : 12, Math.round((svgH - 4) * Math.max(0.35, pct)));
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

        {ttftPoints && (
          <polyline
            points={ttftPoints}
            fill="none"
            stroke="currentColor"
            strokeOpacity={0.85}
            strokeWidth={isCompact ? 1.25 : 1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>

      {!isCompact && (
        <div
          dir="ltr"
          className="flex items-center justify-between font-mono text-[10px] text-muted-foreground tabular-nums"
        >
          <span>-24h</span>
          <span>
            {stats.totalCalls > 0
              ? `${stats.totalCalls} calls · ${stats.avgOkPct}% ok${
                  stats.medianTtft !== null ? ` · ${stats.medianTtft}ms p50` : ''
                }`
              : liveAvailable
                ? '0 calls (24h) · Catalog live'
                : 'Upstream offline'}
          </span>
          <span>now</span>
        </div>
      )}
    </div>
  );
}
