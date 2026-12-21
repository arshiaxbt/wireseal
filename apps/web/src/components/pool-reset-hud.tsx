'use client';

import * as React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FlaskConical,
  Loader2,
  Timer,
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

/**
 * Computes exact DST-aware seconds until Midnight Pacific Time (`America/Los_Angeles`).
 */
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
    // Fallback to PST (UTC-8) if Intl timeZone is unavailable
    const pstMs = nowMs - 8 * 3_600_000;
    return secondsUntilUtcMidnight(pstMs);
  }
}

export function PoolResetHud({
  credentials,
  telemetry,
  telemetryAvailable,
  authHeaders,
}: PoolResetHudProps) {
  const { t } = useI18n();
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
  const [testingAll, setTestingAll] = React.useState(false);
  const [probeResults, setProbeResults] = React.useState<Record<string, KeyProbeOutcome>>({});

  // Single lightweight 1-second timer, automatically paused when tab is hidden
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
    const totalWindowMs = 30 * 24 * 60 * 60 * 1000;
    const daysLeft = remainingMs / (24 * 60 * 60 * 1000);
    const pct = Math.max(0, Math.min(100, (remainingMs / totalWindowMs) * 100));
    const tone: 'verified' | 'degraded' | 'failed' =
      daysLeft <= 2 ? 'failed' : daysLeft <= 5 ? 'degraded' : 'verified';
    return {
      keyLabel: found.keyLabel,
      daysLeft: Math.max(0, Math.floor(daysLeft)),
      hoursLeft: Math.max(0, Math.floor((remainingMs % (24 * 60 * 60 * 1000)) / 3_600_000)),
      expired: remainingMs <= 0,
      pct,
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

  return (
    <section
      aria-label={t.keys.poolResetHud}
      className="space-y-3 rounded-2xl border border-border bg-surface p-4 backdrop-blur-xl sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock className="size-3.5 text-verified" />
          <h2 className="text-xs font-semibold text-foreground">{t.keys.poolResetHud}</h2>
        </div>

        <button
          type="button"
          onClick={() => void handleTestAllKeys()}
          disabled={testingAll || credentials.length === 0}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-strong bg-inset px-3 text-[11px] font-medium text-foreground hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
        >
          {testingAll ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <FlaskConical className="size-3 text-verified" />
          )}
          <span>
            {testingAll
              ? t.keys.testingAllKeys
              : `${t.keys.testAllKeys} (${credentials.length})`}
          </span>
        </button>
      </div>

      {/* Live 1-Second Reset Clocks + Pollinations 30-Day Progress Bar */}
      <div className="grid gap-2.5 sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-inset px-3.5 py-2.5">
          <div className="flex items-center justify-between text-[10.5px] text-muted-foreground">
            <span>{t.keys.utcReset}</span>
            <span dir="ltr" className="font-mono text-[9.5px]">OpenRouter · Groq · SN</span>
          </div>
          <div
            dir="ltr"
            suppressHydrationWarning
            className="mt-1 font-mono text-base font-semibold text-foreground tabular-nums"
          >
            {formatHms(utcSec)}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-inset px-3.5 py-2.5">
          <div className="flex items-center justify-between text-[10.5px] text-muted-foreground">
            <span>{t.keys.pacificReset}</span>
            <span dir="ltr" className="font-mono text-[9.5px]">Google AI Studio</span>
          </div>
          <div
            dir="ltr"
            suppressHydrationWarning
            className="mt-1 font-mono text-base font-semibold text-foreground tabular-nums"
          >
            {formatHms(ptSec)}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-inset px-3.5 py-2.5">
          <div className="flex items-center justify-between text-[10.5px] text-muted-foreground">
            <span>{t.keys.pollinationsExpiry}</span>
            {pollinationsExpiry && (
              <span
                dir="ltr"
                className={cn(
                  'font-mono text-[10px] font-semibold tabular-nums',
                  pollinationsExpiry.tone === 'verified'
                    ? 'text-verified'
                    : pollinationsExpiry.tone === 'degraded'
                      ? 'text-degraded'
                      : 'text-failed',
                )}
              >
                {pollinationsExpiry.expired
                  ? t.keys.expired
                  : pollinationsExpiry.daysLeft >= 1
                    ? `${pollinationsExpiry.daysLeft}d ${pollinationsExpiry.hoursLeft}h`
                    : `${pollinationsExpiry.hoursLeft}h`}
              </span>
            )}
          </div>
          {pollinationsExpiry ? (
            <div className="mt-2 space-y-1">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-solid">
                <div
                  className={cn(
                    'h-full rounded-full transition-[width] duration-300',
                    pollinationsExpiry.tone === 'verified'
                      ? 'bg-verified'
                      : pollinationsExpiry.tone === 'degraded'
                        ? 'bg-degraded'
                        : 'bg-failed',
                  )}
                  style={{ width: `${pollinationsExpiry.pct.toFixed(1)}%` }}
                />
              </div>
              <div className="flex items-center justify-between font-mono text-[9.5px] text-muted-foreground">
                <span dir="ltr">slot:{pollinationsExpiry.keyLabel}</span>
                {pollinationsExpiry.tone !== 'verified' && (
                  <a
                    href="/api/oauth/pollinations/start"
                    className="font-sans text-[10px] font-medium text-foreground underline underline-offset-4"
                  >
                    {t.keys.renewOneClick}
                  </a>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-1.5 font-mono text-[11px] text-muted-foreground">
              {t.keys.notConnectedPkce}
            </div>
          )}
        </div>
      </div>

      {/* Live Ticking Active Cooldown Pills */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-inset px-3 py-2 text-[11px]">
        <span className="inline-flex items-center gap-1 font-medium text-muted-foreground">
          <Timer className="size-3 shrink-0" />
          {t.keys.activeCooldowns}:
        </span>
        {!telemetryAvailable ? (
          <span className="font-mono text-[10.5px] text-muted-foreground">
            {t.keys.telemetryUnavailable}
          </span>
        ) : activeCooldowns.length === 0 ? (
          <span className="font-mono text-[10.5px] text-verified">{t.keys.noCooldowns}</span>
        ) : (
          activeCooldowns.map((cd) => (
            <span
              key={`${cd.provider}:${cd.keyLabel}`}
              dir="ltr"
              className="inline-flex items-center gap-1 rounded-md border border-degraded-border bg-degraded-bg px-2 py-0.5 font-mono text-[10.5px] text-degraded tabular-nums"
            >
              <span>
                {cd.provider}:{cd.keyLabel}
              </span>
              <span>· {cd.liveRemainingSec}s</span>
            </span>
          ))
        )}
      </div>

      {/* Live Per-Key Probe Badges (after clicking Test All Connected Keys) */}
      {Object.keys(probeResults).length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {credentials.map((cred) => {
            const outcome = probeResults[cred.id];
            if (!outcome) return null;
            return (
              <div
                key={cred.id}
                className={cn(
                  'flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[11px]',
                  outcome.status === 'valid'
                    ? 'border-verified-border bg-verified-bg text-verified'
                    : outcome.status === 'warning'
                      ? 'border-degraded-border bg-degraded-bg text-degraded'
                      : outcome.status === 'error'
                        ? 'border-failed-border bg-failed-bg text-failed'
                        : 'border-border bg-inset text-muted-foreground',
                )}
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  {outcome.status === 'testing' ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin" />
                  ) : outcome.status === 'valid' ? (
                    <CheckCircle2 className="size-3.5 shrink-0" />
                  ) : outcome.status === 'warning' ? (
                    <AlertTriangle className="size-3.5 shrink-0" />
                  ) : (
                    <XCircle className="size-3.5 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="truncate font-semibold">
                      {formatProviderShort(cred.provider)} · {cred.keyLabel}
                    </div>
                    <div className="truncate text-[10px] opacity-85" title={outcome.message}>
                      {outcome.message}
                    </div>
                  </div>
                </div>
                {outcome.latencyMs !== undefined && (
                  <span dir="ltr" className="shrink-0 font-mono text-[10.5px] tabular-nums">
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
