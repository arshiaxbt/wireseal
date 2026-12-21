'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Loader2,
  XCircle,
} from 'lucide-react';
import type { AccountTelemetryPayload } from '@/app/api/keys/telemetry/route';
import { useI18n } from '@/lib/i18n/context';
import { cn, formatProviderShort } from '@/lib/utils';

export interface PoolHudCredentialItem {
  readonly id: string;
  readonly provider: string;
  readonly keyLabel: string;
  readonly keyHint: string;
  readonly expiresAt: string | null;
}

export interface PoolResetHudProps {
  readonly connectedProviderCount: number;
  readonly totalProviders: number;
  readonly credentials: readonly PoolHudCredentialItem[];
  readonly telemetry: AccountTelemetryPayload | null;
  readonly telemetryAvailable: boolean;
  readonly authHeaders: () => HeadersInit;
}

interface KeyProbeOutcome {
  readonly status: 'testing' | 'valid' | 'warning' | 'error';
  readonly latencyMs?: number;
  readonly message: string;
}

function formatHm(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatHms(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function secondsUntilUtcMidnight(nowMs: number): number {
  const d = new Date(nowMs);
  const nextMidnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.max(0, Math.floor((nextMidnight - nowMs) / 1000));
}

function secondsUntilPacificMidnight(nowMs: number): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(nowMs));
    const hRaw = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const h = hRaw === 24 ? 0 : hRaw;
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const s = Number(parts.find((p) => p.type === 'second')?.value ?? '0');
    const elapsedToday = h * 3600 + m * 60 + s;
    return Math.max(0, 86_400 - elapsedToday);
  } catch {
    const pstMs = nowMs - 8 * 3_600_000;
    return secondsUntilUtcMidnight(pstMs);
  }
}

export function PoolResetHud({
  connectedProviderCount,
  totalProviders,
  credentials,
  telemetry,
  telemetryAvailable,
  authHeaders,
}: PoolResetHudProps) {
  const { t } = useI18n();
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
  const [testingAll, setTestingAll] = React.useState(false);
  const [probeResults, setProbeResults] = React.useState<Record<string, KeyProbeOutcome>>({});

  // Single lightweight 1-second clock, automatically paused when tab is hidden
  React.useEffect(() => {
    let intervalId: ReturnType<typeof setInterval> | null = null;

    const start = () => {
      if (document.hidden || intervalId !== null) return;
      setNowMs(Date.now());
      intervalId = setInterval(() => {
        if (!document.hidden) {
          setNowMs(Date.now());
        }
      }, 1000);
    };

    const stop = () => {
      if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };

    const onVis = () => {
      if (document.hidden) stop();
      else start();
    };

    start();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const utcSec = secondsUntilUtcMidnight(nowMs);
  const ptSec = secondsUntilPacificMidnight(nowMs);

  const pollinationsExpiry = React.useMemo(() => {
    const found = credentials.find(
      (c) => c.provider === 'pollinations-byop' && Boolean(c.expiresAt),
    );
    if (!found?.expiresAt) return null;
    const expMs = Date.parse(found.expiresAt);
    if (!Number.isFinite(expMs)) return null;
    const remainingMs = expMs - nowMs;
    const daysLeft = remainingMs / (24 * 60 * 60 * 1000);
    const tone: 'verified' | 'degraded' | 'failed' =
      daysLeft <= 2 ? 'failed' : daysLeft <= 5 ? 'degraded' : 'verified';
    return {
      daysLeft: Math.max(0, Math.floor(daysLeft)),
      hoursLeft: Math.max(0, Math.floor((remainingMs % (24 * 60 * 60 * 1000)) / 3_600_000)),
      expired: remainingMs <= 0,
      tone,
    };
  }, [credentials, nowMs]);

  const activeCooldowns = React.useMemo(() => {
    const raw = telemetry?.activeCooldowns ?? [];
    return raw
      .map((item) => {
        const remainingSec = Math.max(0, Math.ceil((item.cooldownUntilMs - nowMs) / 1000));
        return { ...item, liveRemainingSec: remainingSec };
      })
      .filter((item) => item.liveRemainingSec > 0);
  }, [telemetry?.activeCooldowns, nowMs]);

  async function handleTestAllKeys() {
    if (testingAll || credentials.length === 0) return;
    setTestingAll(true);

    const initial: Record<string, KeyProbeOutcome> = {};
    for (const cred of credentials) {
      initial[cred.id] = { status: 'testing', message: 'Probing...' };
    }
    setProbeResults(initial);

    await Promise.all(
      credentials.map(async (cred) => {
        const started = performance.now();
        try {
          const res = await fetch('/api/credentials/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify({ provider: cred.provider, keyLabel: cred.keyLabel }),
          });
          const data = (await res.json().catch(() => ({}))) as {
            valid?: boolean;
            warning?: 'rate_limited';
            detail?: string;
            error?: string;
            latencyMs?: number;
          };
          const ms = data.latencyMs ?? Math.max(1, Math.round(performance.now() - started));
          if (data.valid) {
            setProbeResults((prev) => ({
              ...prev,
              [cred.id]: {
                status: data.warning === 'rate_limited' ? 'warning' : 'valid',
                latencyMs: ms,
                message: data.detail ?? 'Authenticated',
              },
            }));
          } else {
            setProbeResults((prev) => ({
              ...prev,
              [cred.id]: {
                status: 'error',
                latencyMs: ms,
                message: data.error ?? `HTTP ${res.status}`,
              },
            }));
          }
        } catch {
          setProbeResults((prev) => ({
            ...prev,
            [cred.id]: {
              status: 'error',
              latencyMs: Math.max(1, Math.round(performance.now() - started)),
              message: 'Network error',
            },
          }));
        }
      }),
    );

    setTestingAll(false);
  }

  const probeEntries = Object.keys(probeResults);

  return (
    <section
      aria-label={t.keys.poolResetHud}
      className="overflow-hidden rounded-2xl border border-border bg-surface backdrop-blur-xl"
    >
      {/* Single-Row Compact Status Strip (~50px desktop, crisp wrap on mobile) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 md:min-h-[50px] md:flex-nowrap md:px-4">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] md:gap-x-0 md:divide-x md:divide-border/70">
          <div className="flex items-center gap-1.5 whitespace-nowrap md:pe-3">
            <span className="text-muted-foreground">Pool:</span>
            <span
              dir="ltr"
              className={cn(
                'font-mono font-semibold tabular-nums',
                connectedProviderCount > 0 ? 'text-verified' : 'text-foreground',
              )}
            >
              {connectedProviderCount}/{totalProviders}
            </span>
          </div>

          <div className="flex items-center gap-1.5 whitespace-nowrap md:px-3">
            <span className="text-muted-foreground">Today:</span>
            <span dir="ltr" className="font-mono font-semibold text-foreground tabular-nums">
              {telemetry?.requestsToday ?? 0} req
            </span>
          </div>

          <div className="flex items-center gap-1.5 whitespace-nowrap md:px-3">
            <span className="text-muted-foreground">Dodged:</span>
            <span
              dir="ltr"
              className={cn(
                'font-mono font-semibold tabular-nums',
                (telemetry?.failoversDodgedToday ?? 0) > 0 ? 'text-verified' : 'text-foreground',
              )}
            >
              {telemetry?.failoversDodgedToday ?? 0} 429s
            </span>
          </div>

          <div
            className="flex items-center gap-1.5 whitespace-nowrap md:px-3"
            title={`00:00 UTC in ${formatHms(utcSec)} · Midnight PT in ${formatHms(ptSec)}`}
          >
            <span className="text-muted-foreground">Resets:</span>
            <span
              dir="ltr"
              suppressHydrationWarning
              className="font-mono font-medium text-foreground tabular-nums"
            >
              UTC {formatHm(utcSec)} / PT {formatHm(ptSec)}
            </span>
          </div>

          <div className="flex items-center gap-1.5 whitespace-nowrap md:px-3">
            {!telemetryAvailable ? (
              <span className="font-mono text-[10.5px] text-muted-foreground">
                {t.keys.telemetryUnavailable}
              </span>
            ) : activeCooldowns.length === 0 ? (
              <>
                <span className="text-muted-foreground">Cooldowns:</span>
                <span dir="ltr" className="font-mono font-semibold text-verified tabular-nums">
                  0
                </span>
              </>
            ) : (
              <span
                dir="ltr"
                className="font-mono font-semibold text-degraded tabular-nums"
                title={activeCooldowns
                  .map((cd) => `${cd.provider}:${cd.keyLabel} (${cd.liveRemainingSec}s)`)
                  .join(', ')}
              >
                Cooldowns: {activeCooldowns.length} ({activeCooldowns[0]!.liveRemainingSec}s)
              </span>
            )}
          </div>

          {pollinationsExpiry && (
            <div className="flex items-center gap-1.5 whitespace-nowrap md:ps-3">
              <span
                dir="ltr"
                className={cn(
                  'font-mono text-[10.5px] font-semibold tabular-nums',
                  pollinationsExpiry.tone === 'verified'
                    ? 'text-verified'
                    : pollinationsExpiry.tone === 'degraded'
                      ? 'text-degraded'
                      : 'text-failed',
                )}
              >
                Pollinations:{' '}
                {pollinationsExpiry.expired
                  ? t.keys.expired
                  : pollinationsExpiry.daysLeft >= 1
                    ? `${pollinationsExpiry.daysLeft}d`
                    : `${pollinationsExpiry.hoursLeft}h`}
              </span>
              {pollinationsExpiry.tone !== 'verified' && (
                <a
                  href="/api/oauth/pollinations/start"
                  className="text-[10.5px] font-medium text-foreground underline underline-offset-4"
                >
                  {t.keys.renewOneClick}
                </a>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => void handleTestAllKeys()}
          disabled={testingAll || credentials.length === 0}
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-strong bg-inset px-2.5 text-[11px] font-medium text-foreground hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
        >
          {testingAll ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <FlaskConical className="size-3 text-verified" />
          )}
          <span>
            {testingAll ? t.keys.testingAllKeys : `Test Keys (${credentials.length})`}
          </span>
        </button>
      </div>

      {/* Hairline-Separated Per-Key Probe Results (rendered only after clicking Test Keys) */}
      {probeEntries.length > 0 && (
        <div className="divide-y divide-border/60 border-t border-border bg-inset/50">
          {credentials.map((cred) => {
            const outcome = probeResults[cred.id];
            if (!outcome) return null;
            return (
              <div
                key={cred.id}
                className="flex items-center justify-between gap-3 px-4 py-2 text-[11px]"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {outcome.status === 'testing' ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
                  ) : outcome.status === 'valid' ? (
                    <CheckCircle2 className="size-3.5 shrink-0 text-verified" />
                  ) : outcome.status === 'warning' ? (
                    <AlertTriangle className="size-3.5 shrink-0 text-degraded" />
                  ) : (
                    <XCircle className="size-3.5 shrink-0 text-failed" />
                  )}
                  <span className="shrink-0 font-semibold text-foreground">
                    {formatProviderShort(cred.provider)} · {cred.keyLabel}
                  </span>
                  <span
                    className={cn(
                      'truncate',
                      outcome.status === 'valid'
                        ? 'text-verified'
                        : outcome.status === 'warning'
                          ? 'text-degraded'
                          : outcome.status === 'error'
                            ? 'text-failed'
                            : 'text-muted-foreground',
                    )}
                    title={outcome.message}
                  >
                    {outcome.message}
                  </span>
                </div>
                {outcome.latencyMs !== undefined && (
                  <span
                    dir="ltr"
                    className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums"
                  >
                    {outcome.latencyMs}ms
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
