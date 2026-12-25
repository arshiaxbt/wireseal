'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Loader2,
  X,
  XCircle,
} from 'lucide-react';
import {
  UPSTREAM_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_IDS,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import type { AccountTelemetryPayload } from '@/app/api/keys/telemetry/route';
import { invalidateAccountQuotas, useAccountQuotas } from '@/hooks/use-account-quotas';
import {
  computeProviderQuotaStatus,
  formatCompactCount,
  type AccountQuotaSnapshot,
  type ProviderQuotaStatus,
  type StoredCredentialMode,
} from '@/lib/model-quota';
import type { Locale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { cn, isRetiredProvider } from '@/lib/utils';
import { formatProviderShort } from '@/lib/catalog-utils';

export interface PoolHudCredentialItem {
  readonly id: string;
  readonly provider: string;
  readonly keyLabel: string;
  readonly credentialType?: string;
  readonly keyHint: string;
  readonly expiresAt: string | null;
}

const REFRESHABLE_OAUTH_PROVIDERS = new Set<string>([
  'kilo-gateway',
  'cloudflare-workers-ai',
  'kado',
]);

export function buildPoolHudProviderQuotas(options: {
  readonly credentials: readonly PoolHudCredentialItem[];
  readonly quotaSnapshot: AccountQuotaSnapshot;
  readonly telemetry: Pick<
    AccountTelemetryPayload,
    'byProvider' | 'activeCooldowns' | 'upstreamRateLimits'
  > | null;
  readonly telemetryAvailable: boolean;
  readonly evalNowMs: number;
}): readonly ProviderQuotaStatus[] {
  const { credentials, quotaSnapshot, telemetry, telemetryAvailable, evalNowMs } = options;
  const seen = new Set<UpstreamProviderId>();
  const validIds = new Set<string>(UPSTREAM_PROVIDER_IDS);

  const localCounts: Record<string, number> = {};
  const localModes: Record<string, StoredCredentialMode> = {};
  const seenCredProviders = new Set<string>();

  for (const cred of credentials) {
    if (!validIds.has(cred.provider) || isRetiredProvider(cred.provider)) continue;
    seenCredProviders.add(cred.provider);

    const isOAuth =
      typeof cred.credentialType === 'string'
        ? cred.credentialType === 'oauth' || cred.credentialType.startsWith('oauth-')
        : cred.keyHint.startsWith('oauth:');
    const isZeroSignupCloud = cred.credentialType === 'zero-signup-cloud';
    const isRefreshableOAuth = isOAuth && REFRESHABLE_OAUTH_PROVIDERS.has(cred.provider);

    if (cred.expiresAt && !isRefreshableOAuth) {
      const expMs = Date.parse(cred.expiresAt);
      if (Number.isFinite(expMs) && expMs <= evalNowMs) {
        continue;
      }
    }

    seen.add(cred.provider as UpstreamProviderId);
    localCounts[cred.provider] = (localCounts[cred.provider] ?? 0) + 1;
    const nextMode: StoredCredentialMode = isOAuth
      ? 'oauth'
      : isZeroSignupCloud
        ? 'zero-signup-cloud'
        : 'byok';
    const prevMode = localModes[cred.provider];
    if (
      !prevMode ||
      nextMode === 'oauth' ||
      (nextMode === 'byok' && prevMode === 'zero-signup-cloud')
    ) {
      localModes[cred.provider] = nextMode;
    }
  }

  const disabledSet = new Set<string>(quotaSnapshot.disabledZeroSignupProviders);
  for (const cloudId of ZERO_SIGNUP_CLOUD_PROVIDER_IDS) {
    if (!disabledSet.has(cloudId)) {
      seen.add(cloudId);
    }
  }

  const mergedCredentialCounts: Record<string, number> = {
    ...quotaSnapshot.credentialCounts,
  };
  const mergedCredentialModes: Record<string, StoredCredentialMode> = {
    ...quotaSnapshot.credentialModes,
  };

  for (const pid of seenCredProviders) {
    const validCount = localCounts[pid] ?? 0;
    if (validCount === 0) {
      mergedCredentialCounts[pid] = 0;
      delete mergedCredentialModes[pid];
    } else {
      mergedCredentialCounts[pid] = Math.max(mergedCredentialCounts[pid] ?? 0, validCount);
      if (localModes[pid]) {
        mergedCredentialModes[pid] = localModes[pid]!;
      }
    }
  }

  const mergedSnap: AccountQuotaSnapshot = {
    ...quotaSnapshot,
    credentialCounts: mergedCredentialCounts,
    credentialModes: mergedCredentialModes,
    ...(telemetry
      ? {
          byProvider: {
            ...quotaSnapshot.byProvider,
            ...telemetry.byProvider,
          },
          activeCooldowns: telemetryAvailable
            ? telemetry.activeCooldowns
            : telemetry.activeCooldowns.length > 0
              ? telemetry.activeCooldowns
              : quotaSnapshot.activeCooldowns,
          upstreamRateLimits:
            telemetryAvailable && telemetry.upstreamRateLimits !== undefined
              ? telemetry.upstreamRateLimits
              : telemetry.upstreamRateLimits && telemetry.upstreamRateLimits.length > 0
                ? telemetry.upstreamRateLimits
                : quotaSnapshot.upstreamRateLimits,
        }
      : {}),
  };

  return Array.from(seen).map((pid) => computeProviderQuotaStatus(pid, mergedSnap, evalNowMs));
}

export interface PoolResetHudProps {
  readonly connectedProviderCount: number;
  readonly totalProviders: number;
  readonly credentials: readonly PoolHudCredentialItem[];
  readonly telemetry: AccountTelemetryPayload | null;
  readonly telemetryAvailable: boolean;
  readonly authHeaders: () => HeadersInit;
  readonly onCooldownsCleared?: () => Promise<void> | void;
}

interface KeyProbeOutcome {
  readonly status: 'testing' | 'valid' | 'warning' | 'error';
  readonly latencyMs?: number;
  readonly message: string;
}

interface PoolHudStrings {
  readonly connected: string;
  readonly today: string;
  readonly reqUnit: string;
  readonly failovers: string;
  readonly resets: string;
  readonly cooldowns: string;
  readonly activeCooldowns: string;
  readonly clearAll: string;
  readonly clearing: string;
  readonly clearOne: string;
  readonly cooldownTooltip: string;
  readonly clearCooldownError: string;
  readonly testKeys: string;
  readonly probing: string;
  readonly authenticated: string;
  readonly networkError: string;
  readonly clearResults: string;
}

const POOL_HUD_STRINGS: Readonly<Record<Locale, PoolHudStrings>> = {
  en: {
    connected: 'Sources',
    today: 'Today',
    reqUnit: 'req',
    failovers: 'Failovers',
    resets: 'Resets',
    cooldowns: 'Cooldowns',
    activeCooldowns: 'Active Cooldowns',
    clearAll: 'Clear all',
    clearing: 'Clearing...',
    clearOne: 'Clear',
    cooldownTooltip: 'Click to inspect or clear active cooldowns',
    clearCooldownError: 'Failed to clear cooldown.',
    testKeys: 'Test keys',
    probing: 'Probing...',
    authenticated: 'Authenticated',
    networkError: 'Network error',
    clearResults: 'Clear',
  },
  fa: {
    connected: 'منابع متصل',
    today: 'امروز',
    reqUnit: 'درخواست',
    failovers: 'جایگزینی‌ها',
    resets: 'ریست',
    cooldowns: 'توقف موقت',
    activeCooldowns: 'توقف‌های موقت فعال',
    clearAll: 'پاک کردن همه',
    clearing: 'در حال پاک‌سازی...',
    clearOne: 'پاک کردن',
    cooldownTooltip: 'برای مشاهده یا پاک کردن توقف‌های فعال کلیک کنید',
    clearCooldownError: 'پاک‌سازی توقف موقت ناموفق بود.',
    testKeys: 'تست کلیدها',
    probing: 'در حال بررسی...',
    authenticated: 'تأیید شد',
    networkError: 'خطای شبکه',
    clearResults: 'پاک کردن',
  },
  zh: {
    connected: '已连来源',
    today: '今日',
    reqUnit: '次',
    failovers: '故障切换',
    resets: '重置',
    cooldowns: '冷却中',
    activeCooldowns: '当前冷却',
    clearAll: '全部清除',
    clearing: '清除中...',
    clearOne: '清除',
    cooldownTooltip: '点击查看或清除当前冷却',
    clearCooldownError: '清除冷却失败。',
    testKeys: '检测密钥',
    probing: '正在检测...',
    authenticated: '已通过认证',
    networkError: '网络错误',
    clearResults: '清除',
  },
  es: {
    connected: 'Fuentes',
    today: 'Hoy',
    reqUnit: 'pet.',
    failovers: 'Failovers',
    resets: 'Reinicio',
    cooldowns: 'Enfriamientos',
    activeCooldowns: 'Enfriamientos activos',
    clearAll: 'Limpiar todo',
    clearing: 'Limpiando...',
    clearOne: 'Limpiar',
    cooldownTooltip: 'Haz clic para revisar o limpiar los enfriamientos activos',
    clearCooldownError: 'No se pudo limpiar el enfriamiento.',
    testKeys: 'Probar claves',
    probing: 'Probando...',
    authenticated: 'Autenticado',
    networkError: 'Error de red',
    clearResults: 'Limpiar',
  },
};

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
  onCooldownsCleared,
}: PoolResetHudProps) {
  const { t, locale } = useI18n();
  const s = POOL_HUD_STRINGS[locale];
  const { snapshot: quotaSnapshot, nowMs: quotaNowMs } = useAccountQuotas({
    authHeaders: React.useMemo(() => authHeaders(), [authHeaders]),
  });
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
  const [testingAll, setTestingAll] = React.useState(false);
  const [probeResults, setProbeResults] = React.useState<Record<string, KeyProbeOutcome>>({});

  const activeProviderQuotas = React.useMemo(
    () =>
      buildPoolHudProviderQuotas({
        credentials,
        quotaSnapshot,
        telemetry,
        telemetryAvailable,
        evalNowMs: Math.max(nowMs, quotaNowMs),
      }),
    [credentials, nowMs, quotaNowMs, quotaSnapshot, telemetry, telemetryAvailable],
  );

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

  const testableCredentials = React.useMemo(
    () => credentials.filter((c) => !isRetiredProvider(c.provider)),
    [credentials],
  );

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
    if (testingAll || testableCredentials.length === 0) return;
    setTestingAll(true);

    const initial: Record<string, KeyProbeOutcome> = {};
    for (const cred of testableCredentials) {
      initial[cred.id] = { status: 'testing', message: s.probing };
    }
    setProbeResults(initial);

    await Promise.all(
      testableCredentials.map(async (cred) => {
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
                message: data.detail ?? s.authenticated,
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
              message: s.networkError,
            },
          }));
        }
      }),
    );

    setTestingAll(false);
  }

  const probeEntries = Object.keys(probeResults);
  const [cooldownMenuOpen, setCooldownMenuOpen] = React.useState(false);
  const [clearingCooldown, setClearingCooldown] = React.useState(false);
  const [cooldownError, setCooldownError] = React.useState<string | null>(null);
  const cooldownMenuRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!cooldownMenuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (cooldownMenuRef.current && !cooldownMenuRef.current.contains(e.target as Node)) {
        setCooldownMenuOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        setCooldownMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [cooldownMenuOpen]);

  const handleClearCooldown = async (provider?: string, keyLabel?: string) => {
    setClearingCooldown(true);
    setCooldownError(null);
    try {
      const res = await fetch('/api/account/cooldowns/clear', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify(
          provider ? { provider, ...(keyLabel ? { keyLabel } : {}) } : { clearAll: true },
        ),
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        setCooldownError(errJson.error ?? `${s.clearCooldownError} (HTTP ${res.status})`);
        return;
      }
      setCooldownMenuOpen(false);
      invalidateAccountQuotas();
      await onCooldownsCleared?.();
    } catch {
      setCooldownError(s.networkError);
    } finally {
      setClearingCooldown(false);
    }
  };

  return (
    <section aria-label={t.keys.poolResetHud} className="border-b border-border pb-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-5 gap-y-1.5 text-xs">
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span
              className={cn(
                'size-1.5 rounded-full',
                connectedProviderCount > 0 ? 'bg-verified' : 'bg-border-strong',
              )}
              aria-hidden="true"
            />
            <span className="text-muted-foreground">{s.connected}</span>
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

          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="text-muted-foreground">{s.today}</span>
            <span dir="ltr" className="font-mono font-semibold text-foreground tabular-nums">
              {telemetry?.requestsToday ?? 0}
            </span>
            <span className="text-muted-foreground">{s.reqUnit}</span>
          </div>

          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="text-muted-foreground">{s.failovers}</span>
            <span
              dir="ltr"
              className={cn(
                'font-mono font-semibold tabular-nums',
                (telemetry?.failoversDodgedToday ?? 0) > 0 ? 'text-verified' : 'text-foreground',
              )}
            >
              {telemetry?.failoversDodgedToday ?? 0}
            </span>
          </div>

          <div
            className="flex items-center gap-1.5 whitespace-nowrap"
            title={`00:00 UTC in ${formatHms(utcSec)} · Midnight PT in ${formatHms(ptSec)}`}
          >
            <span className="text-muted-foreground">{s.resets}</span>
            <span
              dir="ltr"
              suppressHydrationWarning
              className="font-mono font-medium text-secondary-foreground tabular-nums"
            >
              UTC {formatHm(utcSec)} · PT {formatHm(ptSec)}
            </span>
          </div>

          {telemetryAvailable && activeCooldowns.length > 0 && (
            <div ref={cooldownMenuRef} className="relative">
              <button
                type="button"
                aria-expanded={cooldownMenuOpen}
                onClick={() => {
                  setCooldownError(null);
                  setCooldownMenuOpen((v) => !v);
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-degraded/40 bg-degraded/10 px-1.5 py-0.5 text-[11px] font-semibold text-degraded hover:bg-degraded/20"
                title={s.cooldownTooltip}
              >
                <span>{s.cooldowns}:</span>
                <span dir="ltr" className="font-mono tabular-nums">
                  {activeCooldowns.length} ({activeCooldowns[0]!.liveRemainingSec}s)
                </span>
              </button>
              {cooldownMenuOpen && (
                <div className="absolute start-0 top-full z-40 mt-1.5 w-64 max-w-[calc(100vw-2rem)] rounded-lg border border-border-strong bg-surface-solid p-2.5 shadow-xl">
                  <div className="flex items-center justify-between border-b border-border pb-1.5 text-[11px] font-semibold text-foreground">
                    <span>{s.activeCooldowns}</span>
                    <button
                      type="button"
                      disabled={clearingCooldown}
                      onClick={() => void handleClearCooldown()}
                      className="cursor-pointer font-mono text-[10px] text-verified hover:underline disabled:opacity-40"
                    >
                      {clearingCooldown ? s.clearing : s.clearAll}
                    </button>
                  </div>
                  <div className="mt-1.5 space-y-1.5">
                    {activeCooldowns.map((cd) => (
                      <div
                        key={`${cd.provider}:${cd.keyLabel}`}
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-medium text-foreground">
                            {formatProviderShort(cd.provider)}
                          </span>{' '}
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {cd.keyLabel} · {cd.reason || '429'} · {cd.liveRemainingSec}s
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={clearingCooldown}
                          onClick={() => void handleClearCooldown(cd.provider, cd.keyLabel)}
                          className="shrink-0 cursor-pointer rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-foreground hover:bg-surface-hover disabled:opacity-40"
                        >
                          {s.clearOne}
                        </button>
                      </div>
                    ))}
                  </div>
                  {cooldownError && (
                    <p className="mt-2 border-t border-border/70 pt-1.5 text-[11px] text-failed">
                      {cooldownError}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3">
          {probeEntries.length > 0 && !testingAll && (
            <button
              type="button"
              onClick={() => setProbeResults({})}
              aria-label={s.clearResults}
              className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground instrument-press"
            >
              <X className="size-3" />
              <span>{s.clearResults}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleTestAllKeys()}
            disabled={testingAll || testableCredentials.length === 0}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-xs font-medium text-secondary-foreground hover:text-foreground hover:underline underline-offset-4 disabled:cursor-not-allowed disabled:opacity-40 instrument-press"
          >
            {testingAll ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <FlaskConical className="size-3 text-verified" />
            )}
            <span>
              {testingAll ? t.keys.testingAllKeys : `${s.testKeys} (${testableCredentials.length})`}
            </span>
          </button>
        </div>
      </div>

      {/* Compact Active Pool Remaining-Quota Chips */}
      {activeProviderQuotas.length > 0 && (
        <div
          data-pool-quota-chips="true"
          className="mt-2.5 flex flex-wrap items-center gap-1.5"
        >
          {activeProviderQuotas.map((pq) => {
            const isNeedsSetup = pq.state === 'needs-setup' || pq.accessMethod === 'unconnected';
            const label =
              pq.state === 'cooldown'
                ? `429 · ${pq.cooldownSeconds ?? 1}s`
                : pq.state === 'exhausted'
                  ? t.chat.quotaExhausted
                  : isNeedsSetup
                    ? t.chat.notConnected
                    : pq.source === 'free-cloud'
                      ? t.chat.freeCloud
                      : pq.remaining === null
                        ? pq.balanceLabel ?? t.chat.quotaReady
                        : pq.unit === 'req' && pq.limit !== null
                          ? `${pq.remaining}/${pq.limit}`
                          : `${formatCompactCount(pq.remaining)} ${pq.unit}`;
            return (
              <Link
                key={pq.provider}
                href={`/keys?provider=${encodeURIComponent(pq.provider)}`}
                data-pool-chip-state={isNeedsSetup ? 'needs-setup' : pq.state}
                title={`${formatProviderShort(pq.provider)} · ${pq.resetSchedule}`}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10.5px] transition-colors hover:border-border-strong',
                  pq.state === 'exhausted'
                    ? 'border-failed/40 bg-failed/10 text-failed'
                    : pq.state === 'cooldown' || pq.state === 'low'
                      ? 'border-degraded/40 bg-degraded/10 text-degraded'
                      : isNeedsSetup
                        ? 'border-degraded/35 bg-surface text-muted-foreground hover:text-foreground'
                        : 'border-border bg-surface text-secondary-foreground hover:text-foreground',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    pq.state === 'exhausted'
                      ? 'bg-failed'
                      : pq.state === 'cooldown' || pq.state === 'low'
                        ? 'bg-degraded'
                        : isNeedsSetup
                          ? 'bg-border-strong'
                          : 'bg-verified',
                  )}
                />
                <span dir="ltr" className="font-medium text-foreground">
                  {formatProviderShort(pq.provider)}
                </span>
                <span dir="auto" className="tabular-nums opacity-85">
                  {label}
                </span>
              </Link>
            );
          })}
        </div>
      )}

      {/* Hairline Per-Key Probe Results */}
      {probeEntries.length > 0 && (
        <div className="mt-3 divide-y divide-border/60 border-t border-border/70">
          {testableCredentials.map((cred) => {
            const outcome = probeResults[cred.id];
            if (!outcome) return null;
            return (
              <div
                key={cred.id}
                className="flex items-center justify-between gap-3 py-2 text-xs"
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
                  <span dir="ltr" className="shrink-0 font-medium text-foreground">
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
                    className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums"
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
