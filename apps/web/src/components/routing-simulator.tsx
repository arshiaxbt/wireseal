'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { AlertTriangle, RotateCcw, Shield, ShieldCheck, Zap } from 'lucide-react';
import type { UpstreamRoute } from '@wireseal/shared/models';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { useWireseal } from './app-providers';
import { useI18n } from '@/lib/i18n/context';
import { cn } from '@/lib/utils';
import { formatProviderShort } from '@/lib/catalog-utils';

export interface RoutingSimulatorProps {
  readonly entry: EnrichedModelEntry;
  readonly compact?: boolean;
  readonly className?: string;
}

interface SimRouteNode {
  readonly id: string;
  readonly providerLabel: string;
  readonly isZdr: boolean;
  readonly privacyPolicy: UpstreamRoute['privacyPolicy'];
  readonly priority: number;
}

function deriveRouteNodes(entry: EnrichedModelEntry): readonly SimRouteNode[] {
  const sorted: readonly UpstreamRoute[] = [...entry.model.routes].sort(
    (a, b) => a.priority - b.priority,
  );
  return sorted.slice(0, 3).map((route) => ({
    id: route.provider,
    providerLabel: formatProviderShort(route.provider),
    isZdr: route.privacyPolicy === 'zdr',
    privacyPolicy: route.privacyPolicy,
    priority: route.priority,
  }));
}

/**
 * Interactive Routing Topology & Failover Simulator (`B4`):
 * - Pure `stroke-dashoffset` optical packet routing (zero SVG CSS `transform` layout thrash!)
 * - Respects `prefers-reduced-motion` via globals.css `.packet-fast`/`.packet-surge`
 * - Demonstrates real OmniRoute 429 failover AND fail-closed `422 ZDR Guard`!
 */
export function RoutingSimulator({ entry, compact = false, className }: RoutingSimulatorProps) {
  const { theme } = useWireseal();
  const { t } = useI18n();
  const dark = theme === 'dark';

  const [primaryTripped, setPrimaryTripped] = React.useState(false);
  const [simZdrOnly, setSimZdrOnly] = React.useState(false);

  // Reset simulation cleanly when inspected model changes
  React.useEffect(() => {
    setPrimaryTripped(false);
  }, [entry.model.id]);

  const nodes = React.useMemo(() => deriveRouteNodes(entry), [entry]);

  // Determine active route index & outcome cleanly using real model route policies
  const simState = React.useMemo(() => {
    const eligibleIndices: number[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      if (primaryTripped && i === 0) continue;
      if (simZdrOnly && !node.isZdr) continue;
      eligibleIndices.push(i);
    }

    if (eligibleIndices.length === 0) {
      if (simZdrOnly) {
        return {
          outcome: 'zdr-blocked' as const,
          activeIndex: -1,
          latencyBadge: 'HTTP 422 · 0ms leaked',
          statusText: t.simulator.statusZdrBlocked,
        };
      }
      return {
        outcome: 'strict-429' as const,
        activeIndex: -1,
        latencyBadge: 'HTTP 429 · 0 silent swaps',
        statusText: t.simulator.statusSingleStrict,
      };
    }

    const activeIndex = eligibleIndices[0]!;
    if (activeIndex > 0 || (primaryTripped && activeIndex >= 0)) {
      return {
        outcome: 'rerouted' as const,
        activeIndex,
        latencyBadge: `Failover #${activeIndex} · +38ms`,
        statusText: t.simulator.statusRerouted,
      };
    }

    return {
      outcome: 'healthy' as const,
      activeIndex: 0,
      latencyBadge: 'Ed25519 · 0 failovers',
      statusText: t.simulator.statusHealthy,
    };
  }, [nodes, primaryTripped, simZdrOnly, t.simulator]);

  const svgH = nodes.length === 1 ? 78 : nodes.length === 2 ? 104 : 132;
  const centerY = svgH / 2;
  const nodeYs =
    nodes.length === 1
      ? [centerY]
      : nodes.length === 2
        ? [28, 76]
        : [24, 66, 108];

  const boxFill = dark ? '#18181E' : '#F4F4F5';
  const edgeFill = dark ? '#101116' : '#FFFFFF';
  const strokeMuted = dark ? 'rgba(244,244,246,0.16)' : 'rgba(17,18,22,0.16)';
  const emerald = 'var(--status-verified)';
  const red = 'var(--status-failed)';
  const amber = 'var(--status-degraded)';
  const edgeAccent =
    simState.outcome === 'zdr-blocked' || simState.outcome === 'strict-429' ? red : emerald;

  return (
    <div
      className={cn(
        'space-y-3',
        !compact && 'border-y border-border py-4',
        className,
      )}
    >
      {/* Controls & Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={primaryTripped}
            onClick={() => setPrimaryTripped((prev) => !prev)}
            className={cn(
              'inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2 text-[11px] font-medium instrument-press',
              primaryTripped
                ? 'border-failed-border bg-failed-bg text-failed'
                : 'border-border-strong bg-inset text-foreground hover:bg-surface-hover',
            )}
          >
            <Zap className="size-3 shrink-0" />
            <span>{t.simulator.simulate429}</span>
          </button>

          <button
            type="button"
            aria-pressed={simZdrOnly}
            onClick={() => setSimZdrOnly((prev) => !prev)}
            className={cn(
              'inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2 text-[11px] font-medium instrument-press',
              simZdrOnly
                ? 'border-verified-border bg-verified-bg text-verified'
                : 'border-border bg-inset text-muted-foreground hover:border-border-strong hover:text-foreground',
            )}
          >
            <Shield className="size-3 shrink-0" />
            <span>{t.simulator.toggleZdr}</span>
          </button>

          {(primaryTripped || simZdrOnly) && (
            <button
              type="button"
              onClick={() => {
                setPrimaryTripped(false);
                setSimZdrOnly(false);
              }}
              aria-label={t.simulator.reset}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-border px-2 text-[11px] text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
            >
              <RotateCcw className="size-3" />
              <span className="hidden sm:inline">{t.simulator.reset}</span>
            </button>
          )}
        </div>

        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums',
            simState.outcome === 'zdr-blocked' || simState.outcome === 'strict-429'
              ? 'border-failed-border bg-failed-bg text-failed'
              : simState.outcome === 'rerouted'
                ? 'border-degraded-border bg-degraded-bg text-degraded'
                : 'border-verified-border bg-verified-bg text-verified',
          )}
        >
          {simState.outcome === 'zdr-blocked' || simState.outcome === 'strict-429' ? (
            <AlertTriangle className="size-3 shrink-0" />
          ) : (
            <ShieldCheck className="size-3 shrink-0" />
          )}
          <span dir="ltr">{simState.latencyBadge}</span>
        </span>
      </div>

      {/* Pure Composite / Stroke-Dashoffset SVG Topology (Always LTR flow for diagrams, constrained width/height) */}
      <div
        dir="ltr"
        className={cn(
          'rounded-xl px-3 py-2.5',
          dark ? 'bg-black/30' : 'bg-zinc-100/80',
        )}
      >
        <svg
          viewBox={`0 0 380 ${svgH}`}
          className="mx-auto h-auto max-h-[190px] w-full max-w-2xl select-none"
          fill="none"
          role="img"
          aria-label={`${t.simulator.title}: ${simState.statusText}`}
        >
          {/* Client -> Wireseal Edge rail */}
          <path
            d={`M 68 ${centerY} L 122 ${centerY}`}
            stroke={strokeMuted}
            strokeWidth="1.5"
          />
          <path
            className={primaryTripped ? 'packet-surge' : 'packet-fast'}
            d={`M 68 ${centerY} L 122 ${centerY}`}
            stroke={edgeAccent}
            strokeWidth="2.2"
          />

          {/* Wireseal Edge -> Provider Route rails */}
          {nodes.map((node, idx) => {
            const ty = nodeYs[idx] ?? centerY;
            const d = `M 218 ${centerY} C 244 ${centerY}, 248 ${ty}, 272 ${ty}`;
            const isActive = simState.activeIndex === idx;
            const isTripped = primaryTripped && idx === 0;
            const isZdrRejected = simZdrOnly && !node.isZdr;

            return (
              <g key={node.id}>
                <path
                  d={d}
                  stroke={isTripped || isZdrRejected ? red : strokeMuted}
                  strokeOpacity={isTripped || isZdrRejected ? 0.45 : 0.9}
                  strokeDasharray={isTripped || isZdrRejected ? '4 4' : undefined}
                  strokeWidth="1.4"
                />
                {isActive && (
                  <path
                    className={simState.outcome === 'rerouted' ? 'packet-surge' : 'packet-fast'}
                    d={d}
                    stroke={simState.outcome === 'rerouted' ? amber : emerald}
                    strokeWidth="2.4"
                  />
                )}
              </g>
            );
          })}

          {/* Client Node */}
          <rect
            x="4"
            y={centerY - 17}
            width="64"
            height="34"
            rx="9"
            fill={boxFill}
            stroke={strokeMuted}
          />
          <text
            x="36"
            y={centerY + 4}
            textAnchor="middle"
            fill="currentColor"
            fontSize="10"
            fontWeight="600"
          >
            {t.extras.misc.client}
          </text>

          {/* Wireseal Edge Node */}
          <rect
            x="122"
            y={centerY - 22}
            width="96"
            height="44"
            rx="11"
            fill={edgeFill}
            stroke={edgeAccent}
            strokeWidth="1.6"
          />
          <text
            x="170"
            y={centerY - 3}
            textAnchor="middle"
            fill="currentColor"
            fontSize="9.5"
            fontWeight="700"
          >
            {t.extras.misc.wiresealEdge}
          </text>
          <text
            x="170"
            y={centerY + 10}
            textAnchor="middle"
            fill={edgeAccent}
            fontSize="7.4"
            fontWeight="600"
            fontFamily="ui-monospace, monospace"
          >
            {simState.outcome === 'zdr-blocked'
              ? '422 ZDR GUARD'
              : simState.outcome === 'strict-429'
                ? '429 HONEST'
                : 'Anti-StealC · Ed25519'}
          </text>

          {/* Provider Route Nodes */}
          {nodes.map((node, idx) => {
            const ty = nodeYs[idx] ?? centerY;
            const isActive = simState.activeIndex === idx;
            const isTripped = primaryTripped && idx === 0;
            const isZdrRejected = simZdrOnly && !node.isZdr;
            const nodeStroke = isActive
              ? simState.outcome === 'rerouted'
                ? amber
                : emerald
              : isTripped || isZdrRejected
                ? red
                : strokeMuted;
            const subLabel = isTripped
              ? '429 TRIPPED'
              : isZdrRejected
                ? node.privacyPolicy === 'upstream-logs-no-train'
                  ? 'BLOCKED (LOGS)'
                  : 'BLOCKED (TRAINS)'
                : isActive
                  ? node.isZdr
                    ? 'ACTIVE · ZDR'
                    : 'ACTIVE'
                  : node.isZdr
                    ? 'STANDBY · ZDR'
                    : 'STANDBY';
            const subFill = isTripped || isZdrRejected
              ? red
              : isActive
                ? emerald
                : dark
                  ? '#A1A1AA'
                  : '#52525B';

            return (
              <g key={`node-${node.id}`}>
                <rect
                  x="272"
                  y={ty - 16}
                  width="104"
                  height="32"
                  rx="8"
                  fill={boxFill}
                  stroke={nodeStroke}
                  strokeWidth={isActive ? '1.6' : '1.1'}
                />
                <text
                  x="324"
                  y={ty - 2}
                  textAnchor="middle"
                  fill="currentColor"
                  fontSize="9.2"
                  fontWeight="600"
                >
                  {node.providerLabel}
                </text>
                <text
                  x="324"
                  y={ty + 9}
                  textAnchor="middle"
                  fill={subFill}
                  fontSize="7"
                  fontWeight="600"
                  fontFamily="ui-monospace, monospace"
                >
                  {subLabel}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Live Status Caption */}
      <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-muted-foreground">
        <span className="truncate">{simState.statusText}</span>
        <span dir="ltr" className="shrink-0">
          {nodes.length} {nodes.length === 1 ? 'route' : 'routes'}
        </span>
      </div>
    </div>
  );
}
