'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useState } from 'react';
import { ArrowUpRight, CheckCircle2, Pause, Play, RotateCcw, ShieldCheck, StepForward } from 'lucide-react';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { trackFunnelEvent } from '@/lib/analytics';
import { WIRESEAL_GITHUB_URL } from '@/lib/social-links';
import { workspaceAction } from '@/lib/page-layout';

interface ReplayStage {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly status: 'neutral' | 'warn' | 'verified';
  readonly delayMs: number;
}

const STAGES: readonly ReplayStage[] = [
  {
    id: 'request',
    label: 'Request',
    detail: 'POST /v1/chat/completions',
    status: 'neutral',
    delayMs: 520,
  },
  {
    id: 'provider-a',
    label: 'Provider A',
    detail: '429 rate limited · switched',
    status: 'warn',
    delayMs: 560,
  },
  {
    id: 'provider-b',
    label: 'Provider B',
    detail: 'Slow · hedged out',
    status: 'warn',
    delayMs: 580,
  },
  {
    id: 'provider-c',
    label: 'Provider C',
    detail: '✓ 1.4s · HTTP 200',
    status: 'verified',
    delayMs: 560,
  },
  {
    id: 'receipt',
    label: 'Signed Receipt',
    detail: 'Ed25519 sealed',
    status: 'verified',
    delayMs: 0,
  },
] as const;

const control =
  'instrument-press inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border-strong px-3 text-xs font-medium hover:bg-surface-hover disabled:opacity-40';

export function RouteReplay() {
  const reduceMotion = useReducedMotion();
  const [stage, setStage] = useState(STAGES.length - 1);
  const [playing, setPlaying] = useState(false);
  const [hasCompletedReplay, setHasCompletedReplay] = useState(false);

  const isEnd = stage >= STAGES.length - 1;
  const active = STAGES[stage]!;

  useEffect(() => {
    if (!playing || reduceMotion) return;
    if (isEnd) {
      setPlaying(false);
      setHasCompletedReplay(true);
      return;
    }
    const timer = window.setTimeout(() => {
      const next = Math.min(STAGES.length - 1, stage + 1);
      setStage(next);
      if (next === STAGES.length - 1) {
        setPlaying(false);
        setHasCompletedReplay(true);
      }
    }, active.delayMs);
    return () => window.clearTimeout(timer);
  }, [playing, reduceMotion, isEnd, stage, active.delayMs]);

  function startReplay() {
    if (reduceMotion) {
      setStage(STAGES.length - 1);
      setHasCompletedReplay(true);
      return;
    }
    if (isEnd) {
      setStage(0);
      setPlaying(true);
      return;
    }
    setPlaying((prev) => !prev);
  }

  function stepForward() {
    setPlaying(false);
    const next = isEnd ? 0 : stage + 1;
    setStage(next);
    if (next === STAGES.length - 1) {
      setHasCompletedReplay(true);
    }
  }

  const progress = (stage + 1) / STAGES.length;

  return (
    <section
      aria-label="Route Replay"
      data-kyoto-route-replay="true"
      className="overflow-hidden rounded-2xl border border-border bg-surface"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-6">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Route Replay</h2>
          <p className="text-xs text-muted-foreground">
            Deterministic demo replay · No live inference or API key
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className={workspaceAction} onClick={startReplay}>
            {playing && !isEnd ? (
              <>
                <Pause className="size-3.5" aria-hidden="true" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="size-3.5" aria-hidden="true" />
                <span>{isEnd ? 'Replay' : 'Play'}</span>
              </>
            )}
          </button>
          <button type="button" className={control} onClick={stepForward}>
            <StepForward className="size-3.5" aria-hidden="true" />
            <span>Step</span>
          </button>
          <button
            type="button"
            className={control}
            onClick={() => {
              setPlaying(false);
              setStage(0);
            }}
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      <div className="p-4 sm:p-6">
        <ol className="grid grid-cols-1 gap-2.5 sm:grid-cols-5">
          {STAGES.map((item, idx) => {
            const reached = idx <= stage;
            const current = idx === stage;
            const toneClass = !reached
              ? 'border-border bg-inset/60 text-muted-foreground'
              : item.status === 'verified'
                ? 'border-verified-border bg-verified-bg/60 text-foreground'
                : item.status === 'warn'
                  ? 'border-degraded/50 bg-degraded/10 text-foreground'
                  : 'border-border-strong bg-background text-foreground';
            return (
              <li
                key={item.id}
                style={{
                  opacity: reached ? 1 : 0.45,
                  transform: current && !reduceMotion ? 'translateY(-1px)' : 'translateY(0px)',
                  transition: reduceMotion
                    ? 'none'
                    : 'opacity 180ms ease-out, transform 180ms ease-out',
                }}
                className={`rounded-xl border px-3 py-3 text-xs ${toneClass}`}
              >
                <button
                  type="button"
                  aria-current={current ? 'step' : undefined}
                  onClick={() => {
                    setPlaying(false);
                    setStage(idx);
                    if (idx === STAGES.length - 1) setHasCompletedReplay(true);
                  }}
                  className="flex w-full cursor-pointer flex-col items-start gap-1 text-start"
                >
                  <span className="flex w-full items-center justify-between gap-1 font-medium">
                    <span className="truncate">{item.label}</span>
                    {reached && item.id === 'provider-c' && (
                      <CheckCircle2 className="size-3.5 shrink-0 text-verified" aria-hidden="true" />
                    )}
                    {reached && item.id === 'receipt' && (
                      <ShieldCheck className="size-3.5 shrink-0 text-verified" aria-hidden="true" />
                    )}
                  </span>
                  <span
                    dir="ltr"
                    className="font-mono text-[10.5px] leading-snug text-secondary-foreground tabular-nums"
                  >
                    {item.detail}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
          <p role="status" aria-live="polite" className="text-secondary-foreground">
            <strong className="font-medium text-foreground">{active.label}:</strong>{' '}
            {active.detail}
          </p>
          {hasCompletedReplay && (
            <a
              href={WIRESEAL_GITHUB_URL}
              target="_blank"
              rel="noopener"
              onClick={() => {
                void trackFunnelEvent('wireseal_github_outbound', { source: 'kyoto' });
              }}
              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
            >
              <span>Useful? Star Wireseal on GitHub.</span>
              <ArrowUpRight className="size-3 rtl:-scale-x-100" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>

      <div className="h-1 overflow-hidden bg-inset">
        <div
          className="h-full origin-left bg-verified"
          style={{
            transform: `scaleX(${progress})`,
            transition: reduceMotion ? 'none' : 'transform 260ms ease-out',
          }}
        />
      </div>
    </section>
  );
}
