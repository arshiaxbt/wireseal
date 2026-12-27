// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Ban,
  CheckCircle2,
  KeyRound,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Search,
  Send,
  Server,
  Shield,
  ShieldAlert,
  Sliders,
  Trash2,
  Users,
  X,
} from 'lucide-react';

interface AdminActorProp {
  readonly userId: string;
  readonly email: string;
  readonly name: string;
}

interface OutageDetail {
  readonly provider?: string;
  readonly reason: string;
  readonly detectedAtMs: number;
  readonly expiresAtMs: number;
}

interface AdminControlsState {
  readonly magicLinkDisabled: boolean;
  readonly extraBlockedEmailDomains: string[];
  readonly maxActiveKeysPerUserOverride: number | null;
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
}

interface AuditEntry {
  readonly id: string;
  readonly at: string;
  readonly actorUserId: string;
  readonly actorEmail: string;
  readonly action: string;
  readonly target: string;
  readonly detail: string;
}

interface OverviewPayload {
  readonly stats: {
    readonly totalUsers: number;
    readonly realUsers: number;
    readonly disposableUsers: number;
    readonly signups24hTotal: number;
    readonly signups24hReal: number;
    readonly signups7dTotal: number;
    readonly signups7dReal: number;
    readonly activeKeys: number;
    readonly disabledKeys: number;
    readonly totalKeyRequests: number;
    readonly usersWithKeys: number;
    readonly usersWithPools: number;
    readonly totalConnectedPools: number;
  };
  readonly authBreakdown: Array<{ method: string; count: number }>;
  readonly topProviders: Array<{ provider: string; count: number }>;
  readonly topDomains: Array<{
    domain: string;
    total: number;
    last24h: number;
    isBlocked: boolean;
    isMajor: boolean;
  }>;
  readonly infra: {
    readonly gatewayOk: boolean;
    readonly gatewayStatus: number;
    readonly observatoryCalls24h: number;
    readonly observatorySuccessRatePct: number | null;
    readonly observatorySource: string | null;
    readonly merkleOk: boolean;
    readonly merkleTreeSize: number | null;
    readonly merkleOrigin: string | null;
  };
  readonly activeOutages: OutageDetail[];
  readonly controls: AdminControlsState;
  readonly recentAudit: AuditEntry[];
  readonly auditLog?: AuditEntry[];
  readonly generatedAt: string;
}

interface AdminUserRow {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly createdAt: string | null;
  readonly authProviders: string[];
  readonly connectedProviders: string[];
  readonly activeKeys: number;
  readonly disabledKeys: number;
  readonly totalRequests: number;
  readonly lastRequestAt: string | null;
  readonly isDisposableDomain: boolean;
}

interface AdminProviderRow {
  readonly id: string;
  readonly name: string;
  readonly shortName: string;
  readonly privacyPolicy: string;
  readonly oauthSupported: boolean;
  readonly calls24h: number;
  readonly successRatePct: number | null;
  readonly rateLimit429Pct: number | null;
  readonly p50TtftMs: number | null;
  readonly prunedRoutes: number;
  readonly outage: OutageDetail | null;
}

type AdminTab = 'overview' | 'users' | 'providers' | 'controls';
type UserFilter = 'all' | 'real' | 'recent' | 'disposable' | 'paused';

function formatNumber(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '0';
  return n.toLocaleString('en-US');
}

function formatRelativeDate(iso: string | null): string {
  if (!iso) return '—';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return '—';
  const diffMin = Math.round((Date.now() - parsed) / 60_000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  return new Date(parsed).toISOString().slice(0, 10);
}

function formatRemainingMs(expiresAtMs: number): string {
  const remainingMin = Math.max(1, Math.round((expiresAtMs - Date.now()) / 60_000));
  if (remainingMin < 60) return `${remainingMin}m left`;
  return `${Math.round(remainingMin / 60)}h left`;
}

export function AdminConsole({ admin }: { readonly admin: AdminActorProp }) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);

  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [usersMatched, setUsersMatched] = useState(0);
  const [usersLoading, setUsersLoading] = useState(false);
  const [userQuery, setUserQuery] = useState('');
  const [userFilter, setUserFilter] = useState<UserFilter>('all');
  const [pendingUserConfirm, setPendingUserConfirm] = useState<{
    userId: string;
    action: 'disable_keys' | 'enable_keys' | 'revoke_sessions';
  } | null>(null);

  const [providers, setProviders] = useState<AdminProviderRow[]>([]);
  const [providersLoading, setProvidersLoading] = useState(false);
  const [providerQuery, setProviderQuery] = useState('');
  const [healthUpdatedAt, setHealthUpdatedAt] = useState<string | null>(null);

  const [controlsDraft, setControlsDraft] = useState<AdminControlsState>({
    magicLinkDisabled: false,
    extraBlockedEmailDomains: [],
    maxActiveKeysPerUserOverride: null,
    updatedAt: null,
    updatedBy: null,
  });
  const [domainInput, setDomainInput] = useState('');
  const [maxKeysInput, setMaxKeysInput] = useState('');
  const [confirmKillSwitch, setConfirmKillSwitch] = useState(false);
  const [opsFeedback, setOpsFeedback] = useState<{ indexnow?: string; compactor?: string }>({});

  const flashNotice = useCallback((tone: 'ok' | 'error', text: string) => {
    setNotice({ tone, text });
  }, []);

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    try {
      const res = await fetch('/api/admin/overview', { cache: 'no-store' });
      const data = (await res.json().catch(() => null)) as OverviewPayload & { error?: string };
      if (!res.ok) {
        flashNotice('error', data?.error || `Overview failed (${res.status}).`);
        return;
      }
      setOverview(data);
      setControlsDraft(data.controls);
      setMaxKeysInput(
        data.controls.maxActiveKeysPerUserOverride !== null
          ? String(data.controls.maxActiveKeysPerUserOverride)
          : '',
      );
    } catch {
      flashNotice('error', 'Failed to reach /api/admin/overview.');
    } finally {
      setOverviewLoading(false);
    }
  }, [flashNotice]);

  const loadUsers = useCallback(
    async (q: string, filter: UserFilter) => {
      setUsersLoading(true);
      try {
        const params = new URLSearchParams({ filter, limit: '50' });
        if (q.trim()) params.set('q', q.trim());
        const res = await fetch(`/api/admin/users?${params.toString()}`, { cache: 'no-store' });
        const data = (await res.json().catch(() => null)) as {
          users?: AdminUserRow[];
          totalMatched?: number;
          error?: string;
        };
        if (!res.ok) {
          flashNotice('error', data?.error || `Users query failed (${res.status}).`);
          return;
        }
        setUsers(data.users ?? []);
        setUsersMatched(data.totalMatched ?? 0);
      } catch {
        flashNotice('error', 'Failed to reach /api/admin/users.');
      } finally {
        setUsersLoading(false);
      }
    },
    [flashNotice],
  );

  const loadProviders = useCallback(async () => {
    setProvidersLoading(true);
    try {
      const res = await fetch('/api/admin/providers', { cache: 'no-store' });
      const data = (await res.json().catch(() => null)) as {
        providers?: AdminProviderRow[];
        healthUpdatedAt?: string | null;
        error?: string;
      };
      if (!res.ok) {
        flashNotice('error', data?.error || `Providers query failed (${res.status}).`);
        return;
      }
      setProviders(data.providers ?? []);
      setHealthUpdatedAt(data.healthUpdatedAt ?? null);
    } catch {
      flashNotice('error', 'Failed to reach /api/admin/providers.');
    } finally {
      setProvidersLoading(false);
    }
  }, [flashNotice]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (tab === 'users') {
      void loadUsers(userQuery, userFilter);
    } else if (tab === 'providers') {
      void loadProviders();
    }
  }, [tab, userFilter, loadUsers, loadProviders]); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredProviders = useMemo(() => {
    const q = providerQuery.trim().toLowerCase();
    if (!q) return providers;
    return providers.filter(
      (p) =>
        p.id.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.shortName.toLowerCase().includes(q),
    );
  }, [providers, providerQuery]);

  const activationPct = useMemo(() => {
    if (!overview || overview.stats.realUsers === 0) return 0;
    return Math.round((overview.stats.usersWithPools / overview.stats.realUsers) * 1000) / 10;
  }, [overview]);

  async function mutateControls(patch: {
    magicLinkDisabled?: boolean;
    extraBlockedEmailDomains?: string[];
    maxActiveKeysPerUserOverride?: number | null;
  }, label: string) {
    setBusyKey(`controls:${label}`);
    try {
      const res = await fetch('/api/admin/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_controls', ...patch }),
      });
      const data = (await res.json().catch(() => null)) as {
        controls?: AdminControlsState;
        error?: string;
      };
      if (!res.ok || !data.controls) {
        flashNotice('error', data?.error || 'Unable to update controls.');
        return;
      }
      setControlsDraft(data.controls);
      setMaxKeysInput(
        data.controls.maxActiveKeysPerUserOverride !== null
          ? String(data.controls.maxActiveKeysPerUserOverride)
          : '',
      );
      flashNotice('ok', `Saved: ${label}`);
      void loadOverview();
    } catch {
      flashNotice('error', 'Controls update request failed.');
    } finally {
      setBusyKey(null);
      setConfirmKillSwitch(false);
    }
  }

  async function handleBlockDomainQuick(domain: string) {
    if (controlsDraft.extraBlockedEmailDomains.includes(domain)) return;
    await mutateControls(
      { extraBlockedEmailDomains: [...controlsDraft.extraBlockedEmailDomains, domain] },
      `Blocked ${domain}`,
    );
  }

  async function handleUserAction(
    userId: string,
    action: 'disable_keys' | 'enable_keys' | 'revoke_sessions',
  ) {
    setBusyKey(`user:${userId}:${action}`);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, userId }),
      });
      const data = (await res.json().catch(() => null)) as {
        affectedKeys?: number;
        revokedSessions?: number;
        error?: string;
      };
      if (!res.ok) {
        flashNotice('error', data?.error || 'User action failed.');
        return;
      }
      const detail =
        action === 'disable_keys'
          ? `Paused ${data.affectedKeys ?? 0} key(s) and revoked ${data.revokedSessions ?? 0} session(s).`
          : action === 'enable_keys'
            ? `Restored ${data.affectedKeys ?? 0} key(s).`
            : `Revoked ${data.revokedSessions ?? 0} session(s).`;
      flashNotice('ok', detail);
      setPendingUserConfirm(null);
      void loadUsers(userQuery, userFilter);
      void loadOverview();
    } catch {
      flashNotice('error', 'User action request failed.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleProviderOutage(
    provider: string,
    durationMinutes?: number,
  ) {
    setBusyKey(`provider:${provider}:${durationMinutes ?? 'clear'}`);
    try {
      const res = await fetch('/api/admin/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          durationMinutes
            ? { action: 'set_outage', provider, durationMinutes, reason: `admin_pause_${durationMinutes}m` }
            : { action: 'clear_outage', provider },
        ),
      });
      const data = (await res.json().catch(() => null)) as { error?: string };
      if (!res.ok) {
        flashNotice('error', data?.error || 'Provider outage update failed.');
        return;
      }
      flashNotice(
        'ok',
        durationMinutes ? `Paused ${provider} for ${durationMinutes / 60}h.` : `Restored ${provider}.`,
      );
      void loadProviders();
      void loadOverview();
    } catch {
      flashNotice('error', 'Provider update request failed.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleClearCatalogCache() {
    setBusyKey('provider:clear_catalog_cache');
    try {
      const res = await fetch('/api/admin/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear_catalog_cache' }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string };
      if (!res.ok) {
        flashNotice('error', data?.error || 'Failed to clear catalog cache.');
        return;
      }
      flashNotice('ok', 'Cleared catalog:live:v2 cache.');
      void loadOverview();
    } catch {
      flashNotice('error', 'Failed to reach /api/admin/providers.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleOpsAction(action: 'ping_indexnow' | 'trigger_compactor') {
    setBusyKey(`ops:${action}`);
    try {
      const res = await fetch('/api/admin/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        status?: number;
        urlCount?: number;
        summary?: Record<string, unknown>;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        const msg = data?.error || `Failed (HTTP ${data?.status ?? res.status})`;
        setOpsFeedback((prev) => ({
          ...prev,
          [action === 'ping_indexnow' ? 'indexnow' : 'compactor']: msg,
        }));
        flashNotice('error', msg);
        return;
      }
      const msg =
        action === 'ping_indexnow'
          ? `Accepted ${data.urlCount ?? 0} URLs (HTTP ${data.status ?? 200})`
          : `Compacted=${String(data.summary?.receiptsCompacted ?? data.summary?.compactedCount ?? 0)}, treeSize=${String(data.summary?.treeSize ?? 'ok')}`;
      setOpsFeedback((prev) => ({
        ...prev,
        [action === 'ping_indexnow' ? 'indexnow' : 'compactor']: msg,
      }));
      flashNotice('ok', msg);
      void loadOverview();
    } catch {
      flashNotice('error', 'Ops action request failed.');
    } finally {
      setBusyKey(null);
    }
  }

  function handleAddDomain() {
    const cleaned = domainInput.trim().toLowerCase().replace(/\.+$/, '');
    if (!cleaned) return;
    setDomainInput('');
    void mutateControls(
      { extraBlockedEmailDomains: [...controlsDraft.extraBlockedEmailDomains, cleaned] },
      `Added blocked domain ${cleaned}`,
    );
  }

  function handleSaveMaxKeys() {
    const trimmed = maxKeysInput.trim();
    if (!trimmed) {
      void mutateControls({ maxActiveKeysPerUserOverride: null }, 'Reset max active keys override');
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100) {
      flashNotice('error', 'Enter an integer from 1 to 100, or leave blank for default.');
      return;
    }
    void mutateControls(
      { maxActiveKeysPerUserOverride: parsed },
      `Set max active keys/user to ${parsed}`,
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1360px] space-y-6 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      <header className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <Shield className="size-3.5 text-emerald-500" aria-hidden="true" />
            <span>Owner Operations · Zero-Knowledge</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground">
            Wireseal Admin Console
          </h1>
          <p className="text-xs text-muted-foreground">
            Signed in as <span className="font-mono text-foreground">{admin.email || admin.userId}</span>.
            No private keys, tokens, or plaintext secrets are ever decrypted or queried.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            void loadOverview();
            if (tab === 'users') void loadUsers(userQuery, userFilter);
            if (tab === 'providers') void loadProviders();
          }}
          disabled={overviewLoading || usersLoading || providersLoading}
          className="inline-flex h-9 items-center gap-1.5 self-start rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover disabled:opacity-50 sm:self-auto"
        >
          <RefreshCw className={`size-3.5 ${overviewLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </header>

      {notice ? (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-md border px-3.5 py-2.5 text-xs ${
            notice.tone === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.tone === 'ok' ? (
              <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss message"
            className="opacity-70 hover:opacity-100"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      <div
        role="tablist"
        aria-label="Admin sections"
        className="flex flex-wrap gap-1 border-b border-border pb-px"
      >
        {(
          [
            { id: 'overview', label: 'Overview', icon: Activity },
            { id: 'users', label: 'Users & Abuse', icon: Users },
            { id: 'providers', label: 'Providers & Health', icon: Server },
            { id: 'controls', label: 'Controls & Ops', icon: Sliders },
          ] as const
        ).map(({ id, label, icon: Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(id)}
              className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-foreground text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </div>

      {/* OVERVIEW TAB */}
      {tab === 'overview' ? (
        <section className="space-y-6">
          {overview?.activeOutages && overview.activeOutages.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300">
              <PauseCircle className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="font-medium">Active Outages:</span>
              {overview.activeOutages.map((o) => (
                <span
                  key={o.provider}
                  className="rounded border border-amber-500/30 px-1.5 py-0.5 font-mono text-[11px]"
                >
                  {o.provider} · {formatRemainingMs(o.expiresAtMs)}
                </span>
              ))}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-border bg-surface p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Real Users
              </div>
              <div className="mt-2 text-2xl font-semibold tabular-nums text-foreground">
                {overview ? formatNumber(overview.stats.realUsers) : '—'}
              </div>
              <div className="mt-1 text-xs tabular-nums text-muted-foreground">
                {overview
                  ? `+${formatNumber(overview.stats.signups24hReal)} (24h) · +${formatNumber(overview.stats.signups7dReal)} (7d) · ${formatNumber(overview.stats.disposableUsers)} disposable`
                  : 'Loading…'}
              </div>
            </div>

            <div className="rounded-lg border border-border bg-surface p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Connected Pools
              </div>
              <div className="mt-2 text-2xl font-semibold tabular-nums text-foreground">
                {overview ? formatNumber(overview.stats.totalConnectedPools) : '—'}
              </div>
              <div className="mt-1 text-xs tabular-nums text-muted-foreground">
                {overview
                  ? `${formatNumber(overview.stats.usersWithPools)} users (${activationPct}% activation) · ${formatNumber(overview.stats.activeKeys)} active keys`
                  : 'Loading…'}
              </div>
            </div>

            <div className="rounded-lg border border-border bg-surface p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                24h API Requests
              </div>
              <div className="mt-2 text-2xl font-semibold tabular-nums text-foreground">
                {overview ? formatNumber(overview.infra.observatoryCalls24h) : '—'}
              </div>
              <div className="mt-1 text-xs tabular-nums text-muted-foreground">
                {overview
                  ? `${overview.infra.observatorySuccessRatePct !== null ? `${overview.infra.observatorySuccessRatePct}% success` : 'n/a'} · ${formatNumber(overview.stats.totalKeyRequests)} lifetime key reqs`
                  : 'Loading…'}
              </div>
            </div>

            <div className="rounded-lg border border-border bg-surface p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Infra & Merkle Log
              </div>
              <div className="mt-2 flex items-center gap-2 text-2xl font-semibold tabular-nums text-foreground">
                <span
                  className={`inline-block size-2 rounded-full ${
                    overview?.infra.gatewayOk && overview?.infra.merkleOk
                      ? 'bg-emerald-500'
                      : 'bg-amber-500'
                  }`}
                  aria-hidden="true"
                />
                {overview?.infra.merkleTreeSize !== null && overview?.infra.merkleTreeSize !== undefined
                  ? formatNumber(overview.infra.merkleTreeSize)
                  : '—'}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {overview
                  ? `Gateway ${overview.infra.gatewayOk ? 'OK' : `HTTP ${overview.infra.gatewayStatus}`} · Merkle ${overview.infra.merkleOk ? 'OK' : 'Degraded'}`
                  : 'Loading…'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-lg border border-border bg-surface p-4">
              <h2 className="text-sm font-semibold text-foreground">Auth Breakdown</h2>
              <div className="mt-3 divide-y divide-border/70 text-xs">
                {(overview?.authBreakdown ?? []).map((row) => (
                  <div key={row.method} className="flex items-center justify-between py-2">
                    <span className="font-mono text-foreground">{row.method}</span>
                    <span className="tabular-nums text-muted-foreground">{formatNumber(row.count)}</span>
                  </div>
                ))}
                {!overviewLoading && (overview?.authBreakdown.length ?? 0) === 0 ? (
                  <div className="py-4 text-muted-foreground">No auth data available.</div>
                ) : null}
              </div>

              <h3 className="mt-5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Top Connected Providers
              </h3>
              <div className="mt-2 divide-y divide-border/70 text-xs">
                {(overview?.topProviders ?? []).slice(0, 8).map((row) => (
                  <div key={row.provider} className="flex items-center justify-between py-1.5">
                    <span className="font-mono text-foreground">{row.provider}</span>
                    <span className="tabular-nums text-muted-foreground">{formatNumber(row.count)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-border bg-surface p-4">
              <h2 className="text-sm font-semibold text-foreground">Top Signup Domains</h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-[11px] text-muted-foreground">
                      <th className="pb-2 font-medium">Domain</th>
                      <th className="pb-2 text-right font-medium">Total</th>
                      <th className="pb-2 text-right font-medium">24h</th>
                      <th className="pb-2 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {(overview?.topDomains ?? []).map((row) => (
                      <tr key={row.domain}>
                        <td className="py-2 font-mono text-foreground">{row.domain}</td>
                        <td className="py-2 text-right tabular-nums text-muted-foreground">
                          {formatNumber(row.total)}
                        </td>
                        <td className="py-2 text-right tabular-nums text-muted-foreground">
                          {formatNumber(row.last24h)}
                        </td>
                        <td className="py-2 text-right">
                          {row.isBlocked ? (
                            <span className="rounded border border-red-500/30 bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium text-red-600 dark:text-red-400">
                              Blocked
                            </span>
                          ) : row.isMajor ? (
                            <span className="text-[11px] text-muted-foreground">Major</span>
                          ) : (
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => void handleBlockDomainQuick(row.domain)}
                              className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-surface-hover disabled:opacity-50"
                            >
                              <Ban className="size-3" aria-hidden="true" />
                              Block
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-border bg-surface p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">Recent Admin Audit Log</h2>
              <button
                type="button"
                onClick={() => setTab('controls')}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                View full log →
              </button>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground">
                    <th className="pb-2 pr-3 font-medium">When</th>
                    <th className="pb-2 pr-3 font-medium">Action</th>
                    <th className="pb-2 pr-3 font-medium">Target</th>
                    <th className="pb-2 font-medium">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {(overview?.recentAudit ?? []).slice(0, 6).map((entry) => (
                    <tr key={entry.id}>
                      <td className="whitespace-nowrap py-2 pr-3 tabular-nums text-muted-foreground">
                        {formatRelativeDate(entry.at)}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3 font-mono text-foreground">
                        {entry.action}
                      </td>
                      <td className="py-2 pr-3 font-mono text-muted-foreground">{entry.target}</td>
                      <td className="py-2 text-muted-foreground">{entry.detail}</td>
                    </tr>
                  ))}
                  {(overview?.auditLog ?? overview?.recentAudit ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-4 text-muted-foreground">
                        No admin actions recorded yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      ) : null}

      {/* USERS & ABUSE TAB */}
      {tab === 'users' ? (
        <section className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadUsers(userQuery, userFilter);
              }}
              className="flex w-full max-w-md items-center gap-2"
            >
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  placeholder="Search email, name, or user ID"
                  aria-label="Search users"
                  className="h-9 w-full rounded-md border border-border bg-background pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="h-9 rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover"
              >
                Search
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'real', 'recent', 'disposable', 'paused'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setUserFilter(f)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                    userFilter === f
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border bg-surface text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {f === 'recent' ? '24h' : f}
                </button>
              ))}
              <span className="ml-2 text-xs tabular-nums text-muted-foreground">
                {formatNumber(usersMatched)} matched
              </span>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[11px] text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">User</th>
                  <th className="px-3 py-2.5 font-medium">Auth</th>
                  <th className="px-3 py-2.5 font-medium">Pools</th>
                  <th className="px-3 py-2.5 text-right font-medium">Keys</th>
                  <th className="px-3 py-2.5 text-right font-medium">Requests</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {users.map((u) => {
                  const isSelf = u.id === admin.userId;
                  const confirming =
                    pendingUserConfirm?.userId === u.id ? pendingUserConfirm.action : null;
                  return (
                    <tr key={u.id}>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-foreground">{u.name || 'Unnamed'}</span>
                          {u.isDisposableDomain ? (
                            <span className="rounded border border-red-500/30 bg-red-500/10 px-1.5 py-0.5 text-[10px] text-red-600 dark:text-red-400">
                              disposable
                            </span>
                          ) : null}
                          {isSelf ? (
                            <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-400">
                              you
                            </span>
                          ) : null}
                        </div>
                        <div className="font-mono text-[11px] text-muted-foreground">{u.email}</div>
                        <div className="text-[10px] text-muted-foreground">
                          Joined {formatRelativeDate(u.createdAt)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-muted-foreground">
                        {u.authProviders.join(', ')}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-muted-foreground">
                        {u.connectedProviders.length > 0
                          ? u.connectedProviders.join(', ')
                          : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        <span className="text-foreground">{u.activeKeys}</span>
                        {u.disabledKeys > 0 ? (
                          <span className="ml-1 text-amber-600 dark:text-amber-400">
                            ({u.disabledKeys} paused)
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                        {formatNumber(u.totalRequests)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {isSelf ? (
                          <span className="text-[11px] text-muted-foreground">Protected</span>
                        ) : confirming ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => void handleUserAction(u.id, confirming)}
                              className="rounded border border-red-500/40 bg-red-500/15 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-500/25 dark:text-red-300"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingUserConfirm(null)}
                              className="rounded border border-border px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            {u.activeKeys > 0 || u.disabledKeys === 0 ? (
                              <button
                                type="button"
                                disabled={busyKey !== null}
                                onClick={() =>
                                  setPendingUserConfirm({ userId: u.id, action: 'disable_keys' })
                                }
                                className="rounded border border-border px-2 py-1 text-[11px] text-foreground hover:bg-surface-hover"
                              >
                                Pause Keys
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busyKey !== null}
                                onClick={() =>
                                  setPendingUserConfirm({ userId: u.id, action: 'enable_keys' })
                                }
                                className="rounded border border-emerald-500/30 px-2 py-1 text-[11px] text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
                              >
                                Restore Keys
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() =>
                                setPendingUserConfirm({ userId: u.id, action: 'revoke_sessions' })
                              }
                              className="rounded border border-border px-2 py-1 text-[11px] text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                            >
                              Revoke Sessions
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!usersLoading && users.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                      No matching users found.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* PROVIDERS & HEALTH TAB */}
      {tab === 'providers' ? (
        <section className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full max-w-sm">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                value={providerQuery}
                onChange={(e) => setProviderQuery(e.target.value)}
                placeholder="Filter providers…"
                aria-label="Filter providers"
                className="h-9 w-full rounded-md border border-border bg-background pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-3">
              {healthUpdatedAt ? (
                <span className="text-[11px] text-muted-foreground">
                  Health updated {formatRelativeDate(healthUpdatedAt)}
                </span>
              ) : null}
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleClearCatalogCache()}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50"
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                Clear Catalog Cache
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[11px] text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">Provider</th>
                  <th className="px-3 py-2.5 text-right font-medium">24h Calls</th>
                  <th className="px-3 py-2.5 text-right font-medium">Success</th>
                  <th className="px-3 py-2.5 text-right font-medium">429 %</th>
                  <th className="px-3 py-2.5 text-right font-medium">p50 TTFT</th>
                  <th className="px-3 py-2.5 text-right font-medium">Pruned</th>
                  <th className="px-4 py-2.5 text-right font-medium">Circuit Breaker</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {filteredProviders.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-foreground">{p.name}</span>
                        {p.outage ? (
                          <span className="rounded border border-red-500/30 bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium text-red-600 dark:text-red-400">
                            Paused · {formatRemainingMs(p.outage.expiresAtMs)}
                          </span>
                        ) : null}
                      </div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        {p.id} · {p.privacyPolicy === 'zdr' ? 'ZDR' : 'non-ZDR'}
                        {p.oauthSupported ? ' · OAuth' : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-foreground">
                      {formatNumber(p.calls24h)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {p.successRatePct !== null ? `${p.successRatePct}%` : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {p.rateLimit429Pct !== null ? `${p.rateLimit429Pct}%` : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {p.p50TtftMs !== null ? `${formatNumber(p.p50TtftMs)}ms` : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {p.prunedRoutes > 0 ? (
                        <span className="text-amber-600 dark:text-amber-400">{p.prunedRoutes}</span>
                      ) : (
                        '0'
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {p.outage ? (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleProviderOutage(p.id)}
                          className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                        >
                          <PlayCircle className="size-3" aria-hidden="true" />
                          Restore
                        </button>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          {[60, 360, 1440].map((mins) => (
                            <button
                              key={mins}
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => void handleProviderOutage(p.id, mins)}
                              className="rounded border border-border px-2 py-1 text-[11px] text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                            >
                              Pause {mins / 60}h
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                {!providersLoading && filteredProviders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">
                      No matching providers.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* CONTROLS & OPS TAB */}
      {tab === 'controls' ? (
        <section className="space-y-6">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-border bg-surface p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    Magic Link Kill-Switch
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Temporarily pause email magic-link sign-in (OAuth login stays active).
                  </p>
                </div>
                <span
                  className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                    controlsDraft.magicLinkDisabled
                      ? 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {controlsDraft.magicLinkDisabled ? 'Paused' : 'Active'}
                </span>
              </div>

              {controlsDraft.magicLinkDisabled ? (
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void mutateControls({ magicLinkDisabled: false }, 'Re-enabled Magic Link')}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 text-xs font-medium text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                >
                  <PlayCircle className="size-3.5" aria-hidden="true" />
                  Resume Magic Link
                </button>
              ) : confirmKillSwitch ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void mutateControls({ magicLinkDisabled: true }, 'Paused Magic Link')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-red-500/40 bg-red-500/15 px-3 text-xs font-medium text-red-700 hover:bg-red-500/25 dark:text-red-300"
                  >
                    Confirm Pause
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmKillSwitch(false)}
                    className="h-8 rounded-md border border-border px-3 text-xs text-muted-foreground hover:text-foreground"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmKillSwitch(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-surface-hover"
                >
                  <PauseCircle className="size-3.5" aria-hidden="true" />
                  Pause Magic Link
                </button>
              )}
            </div>

            <div className="rounded-lg border border-border bg-surface p-4 space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  Max Active Keys / User Override
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Optional integer override (1–100). Leave blank to use the default limit.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={maxKeysInput}
                  onChange={(e) => setMaxKeysInput(e.target.value)}
                  placeholder="Default (10)"
                  aria-label="Max active keys per user"
                  className="h-8 w-36 rounded-md border border-border bg-background px-2.5 text-xs tabular-nums text-foreground focus:border-border-strong focus:outline-none"
                />
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={handleSaveMaxKeys}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50"
                >
                  <KeyRound className="size-3.5" aria-hidden="true" />
                  Save Override
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-border bg-surface p-4 space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Dynamic Blocked Email Domains ({controlsDraft.extraBlockedEmailDomains.length}/200)
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Enforced immediately across Magic Link pre-send and Better Auth handlers without redeploying.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={domainInput}
                onChange={(e) => setDomainInput(e.target.value)}
                placeholder="temp-domain.xyz"
                aria-label="Email domain to block"
                className="h-8 w-64 rounded-md border border-border bg-background px-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
              />
              <button
                type="button"
                disabled={busyKey !== null || !domainInput.trim()}
                onClick={handleAddDomain}
                className="h-8 rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50"
              >
                Add Domain
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {controlsDraft.extraBlockedEmailDomains.map((domain) => (
                <span
                  key={domain}
                  className="inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-0.5 font-mono text-[11px] text-foreground"
                >
                  {domain}
                  <button
                    type="button"
                    aria-label={`Remove ${domain}`}
                    disabled={busyKey !== null}
                    onClick={() =>
                      void mutateControls(
                        {
                          extraBlockedEmailDomains: controlsDraft.extraBlockedEmailDomains.filter(
                            (d) => d !== domain,
                          ),
                        },
                        `Removed blocked domain ${domain}`,
                      )
                    }
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                </span>
              ))}
              {controlsDraft.extraBlockedEmailDomains.length === 0 ? (
                <span className="text-xs text-muted-foreground">No dynamic domain overrides configured.</span>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-border bg-surface p-4 space-y-2.5">
              <h2 className="text-sm font-semibold text-foreground">Submit IndexNow</h2>
              <p className="text-xs text-muted-foreground">
                Re-reads live <code className="font-mono text-foreground">sitemap.xml</code> and notifies IndexNow endpoints for{' '}
                <code className="font-mono text-foreground">wireseal.dev</code>.
              </p>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleOpsAction('ping_indexnow')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50"
              >
                <Send className="size-3.5" aria-hidden="true" />
                {busyKey === 'ops:ping_indexnow' ? 'Submitting…' : 'Ping IndexNow'}
              </button>
              {opsFeedback.indexnow ? (
                <div className="font-mono text-[11px] text-muted-foreground">{opsFeedback.indexnow}</div>
              ) : null}
            </div>

            <div className="rounded-lg border border-border bg-surface p-4 space-y-2.5">
              <h2 className="text-sm font-semibold text-foreground">Run Merkle Compactor</h2>
              <p className="text-xs text-muted-foreground">
                Invokes <code className="font-mono text-foreground">wireseal-verifier</code>{' '}
                <code className="font-mono text-foreground">/internal/compact</code> to compact pending receipts into the C2SP log.
              </p>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleOpsAction('trigger_compactor')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50"
              >
                <Shield className="size-3.5" aria-hidden="true" />
                {busyKey === 'ops:trigger_compactor' ? 'Running…' : 'Run Compactor'}
              </button>
              {opsFeedback.compactor ? (
                <div className="font-mono text-[11px] text-muted-foreground">{opsFeedback.compactor}</div>
              ) : null}
            </div>
          </div>

          <div className="rounded-lg border border-border bg-surface p-4">
            <h2 className="text-sm font-semibold text-foreground">Full Admin Audit Log</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground">
                    <th className="pb-2 pr-3 font-medium">Timestamp</th>
                    <th className="pb-2 pr-3 font-medium">Actor</th>
                    <th className="pb-2 pr-3 font-medium">Action</th>
                    <th className="pb-2 pr-3 font-medium">Target</th>
                    <th className="pb-2 font-medium">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {(overview?.auditLog ?? overview?.recentAudit ?? []).map((entry) => (
                    <tr key={entry.id}>
                      <td className="whitespace-nowrap py-2 pr-3 font-mono text-[11px] text-muted-foreground">
                        {entry.at}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-foreground">
                        {entry.actorEmail || entry.actorUserId}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3 font-mono text-foreground">
                        {entry.action}
                      </td>
                      <td className="py-2 pr-3 font-mono text-muted-foreground">{entry.target}</td>
                      <td className="py-2 text-muted-foreground">{entry.detail}</td>
                    </tr>
                  ))}
                  {(overview?.auditLog ?? overview?.recentAudit ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-4 text-muted-foreground">
                        No admin actions recorded yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
