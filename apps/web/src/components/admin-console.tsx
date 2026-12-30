// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { SPRING_CONTROL, fadeMotion } from '@/lib/motion';
import { workspaceLayout, pageHeader, pageTitle, pageSubtitle } from '@/lib/page-layout';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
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
  readonly source?: 'manual' | 'auto';
  readonly reason: string;
  readonly detectedAtMs: number;
  readonly expiresAtMs: number;
}

interface AdminControlsState {
  readonly version: number;
  readonly magicLinkDisabled: boolean;
  readonly extraBlockedEmailDomains: string[];
  readonly maxActiveKeysPerUserOverride: number | null;
  readonly updatedAt: string | null;
  readonly updatedByUserId: string | null;
}

interface AuditEntry {
  readonly id: string;
  readonly at: string;
  readonly actorUserId: string;
  readonly action: string;
  readonly targetType: 'user' | 'provider' | 'controls' | 'cache' | 'ops';
  readonly targetId: string;
  readonly count?: number;
  readonly outcome?: 'ok' | 'error';
  readonly status?: number;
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
    readonly usersWithPoolsReal: number;
    readonly totalConnectedPools: number;
    readonly oauthPoolUsers: number;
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
  readonly controlsStatus: 'ok' | 'missing' | 'unconfigured' | 'invalid' | 'error';
  readonly recentAudit: AuditEntry[];
  readonly auditLog?: AuditEntry[];
  readonly auditError?: boolean;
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
  readonly adminPausedKeys: number;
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
  readonly manualPause: OutageDetail | null;
  readonly autoOutage: OutageDetail | null;
  readonly outage: OutageDetail | null;
}

type AdminTab = 'overview' | 'users' | 'providers' | 'controls';
type UserFilter = 'all' | 'real' | 'recent' | 'disposable' | 'paused';

const ADMIN_TABS: ReadonlyArray<{
  readonly id: AdminTab;
  readonly label: string;
  readonly icon: typeof Activity;
}> = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'users', label: 'Users & Abuse', icon: Users },
  { id: 'providers', label: 'Providers & Health', icon: Server },
  { id: 'controls', label: 'Controls & Ops', icon: Sliders },
];

const USERS_PAGE_SIZE = 50;

function formatNumber(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '0';
  return n.toLocaleString('en-US');
}

function formatRelativeDate(iso: string | null, nowMs: number): string {
  if (!iso) return '—';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return '—';
  const diffMin = Math.round((nowMs - parsed) / 60_000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  return new Date(parsed).toISOString().slice(0, 10);
}

function formatRemainingMs(expiresAtMs: number, nowMs: number): string | null {
  const diffMs = expiresAtMs - nowMs;
  if (diffMs <= 0) return null;
  const remainingMin = Math.ceil(diffMs / 60_000);
  if (remainingMin < 60) return `${remainingMin}m left`;
  return `${Math.ceil(remainingMin / 60)}h left`;
}

function formatActionConsequence(
  action: 'disable_keys' | 'enable_keys' | 'revoke_sessions',
): string {
  if (action === 'disable_keys') {
    return 'pauses active keys & revokes active sessions';
  }
  if (action === 'enable_keys') {
    return 'restores admin-paused keys up to active cap';
  }
  return 'revokes all active sessions';
}

export function AdminConsole({ admin }: { readonly admin: AdminActorProp }) {
  const reduced = useReducedMotion();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [controlsLoaded, setControlsLoaded] = useState(false);
  const [controlsWritable, setControlsWritable] = useState(false);
  const overviewSeqRef = useRef(0);

  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [usersMatched, setUsersMatched] = useState(0);
  const [usersOffset, setUsersOffset] = useState(0);
  const [usersHasMore, setUsersHasMore] = useState(false);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState(false);
  const [userQuery, setUserQuery] = useState('');
  const [userFilter, setUserFilter] = useState<UserFilter>('all');
  const [pendingUserConfirm, setPendingUserConfirm] = useState<{
    userId: string;
    email: string;
    action: 'disable_keys' | 'enable_keys' | 'revoke_sessions';
  } | null>(null);
  const usersSeqRef = useRef(0);
  const usersAbortRef = useRef<AbortController | null>(null);

  const [providers, setProviders] = useState<AdminProviderRow[]>([]);
  const [providersLoading, setProvidersLoading] = useState(false);
  const [providerQuery, setProviderQuery] = useState('');
  const [healthUpdatedAt, setHealthUpdatedAt] = useState<string | null>(null);

  const [controlsDraft, setControlsDraft] = useState<AdminControlsState>({
    version: 0,
    magicLinkDisabled: false,
    extraBlockedEmailDomains: [],
    maxActiveKeysPerUserOverride: null,
    updatedAt: null,
    updatedByUserId: null,
  });
  const [domainInput, setDomainInput] = useState('');
  const [maxKeysInput, setMaxKeysInput] = useState('');
  const maxKeysDirtyRef = useRef(false);
  const [confirmKillSwitch, setConfirmKillSwitch] = useState(false);
  const [opsFeedback, setOpsFeedback] = useState<{ indexnow?: string; compactor?: string }>({});

  const tabButtonRefs = useRef<Record<AdminTab, HTMLButtonElement | null>>({
    overview: null,
    users: null,
    providers: null,
    controls: null,
  });

  // Periodic tick so expired manual/auto pauses flip immediately to inactive instead of clamping at 1m left.
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const flashNotice = useCallback((tone: 'ok' | 'error', text: string) => {
    setNotice({ tone, text });
  }, []);

  const applyServerControls = useCallback((next: AdminControlsState, forceResetDirty = false) => {
    setControlsDraft(next);
    if (forceResetDirty || !maxKeysDirtyRef.current) {
      setMaxKeysInput(
        next.maxActiveKeysPerUserOverride !== null ? String(next.maxActiveKeysPerUserOverride) : '',
      );
      if (forceResetDirty) {
        maxKeysDirtyRef.current = false;
      }
    }
  }, []);

  const loadOverview = useCallback(async () => {
    const seq = ++overviewSeqRef.current;
    setOverviewLoading(true);
    try {
      const res = await fetch('/api/admin/overview', { cache: 'no-store' });
      const data = (await res.json().catch(() => null)) as OverviewPayload & { error?: string };
      if (seq !== overviewSeqRef.current) return;
      if (!res.ok) {
        setControlsWritable(false);
        flashNotice('error', data?.error || `Overview failed (${res.status}).`);
        return;
      }
      setOverview(data);
      const canWrite = data.controlsStatus === 'ok' || data.controlsStatus === 'missing';
      setControlsLoaded(true);
      setControlsWritable(canWrite);
      applyServerControls(data.controls, false);
    } catch {
      if (seq !== overviewSeqRef.current) return;
      setControlsWritable(false);
      flashNotice('error', 'Failed to reach /api/admin/overview.');
    } finally {
      if (seq === overviewSeqRef.current) {
        setOverviewLoading(false);
      }
    }
  }, [applyServerControls, flashNotice]);

  // M6: send search query in authenticated JSON POST body so email/name PII never enters URLs/logs.
  const loadUsers = useCallback(
    async (q: string, filter: UserFilter, offset = 0) => {
      usersAbortRef.current?.abort();
      const controller = new AbortController();
      usersAbortRef.current = controller;
      const seq = ++usersSeqRef.current;
      setUsersLoading(true);
      setPendingUserConfirm(null);
      try {
        const res = await fetch('/api/admin/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          signal: controller.signal,
          body: JSON.stringify({
            action: 'list',
            q: q.trim() || undefined,
            filter,
            limit: USERS_PAGE_SIZE,
            offset,
          }),
        });
        const data = (await res.json().catch(() => null)) as {
          users?: AdminUserRow[];
          totalMatched?: number;
          offset?: number;
          hasMore?: boolean;
          error?: string;
        };
        if (seq !== usersSeqRef.current) return;
        if (!res.ok) {
          setUsersError(true);
          flashNotice('error', data?.error || `Users query failed (${res.status}).`);
          return;
        }
        setUsersError(false);
        setUsers(data.users ?? []);
        setUsersMatched(data.totalMatched ?? 0);
        setUsersOffset(data.offset ?? offset);
        setUsersHasMore(Boolean(data.hasMore));
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (seq !== usersSeqRef.current) return;
        setUsersError(true);
        flashNotice('error', 'Failed to reach /api/admin/users.');
      } finally {
        if (seq === usersSeqRef.current) {
          setUsersLoading(false);
        }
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

  const adminTabFilterKey = `${tab}|${userFilter}`;
  const [prevAdminTabFilterKey, setPrevAdminTabFilterKey] = useState(adminTabFilterKey);
  if (prevAdminTabFilterKey !== adminTabFilterKey) {
    setPrevAdminTabFilterKey(adminTabFilterKey);
    setPendingUserConfirm(null);
    setConfirmKillSwitch(false);
  }

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void loadOverview();
    });
    return () => {
      cancelled = true;
    };
  }, [loadOverview]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (tab === 'users') {
        void loadUsers(userQuery, userFilter, 0);
      } else if (tab === 'providers') {
        void loadProviders();
      }
    });
    return () => {
      cancelled = true;
    };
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

  // Both counts use the same domain filter, independent of requests or key activity.
  const poolSharePct = useMemo(() => {
    if (!overview || overview.stats.realUsers <= 0) return 0;
    const raw = (overview.stats.usersWithPoolsReal / overview.stats.realUsers) * 100;
    return Math.min(100, Math.max(0, Math.round(raw * 10) / 10));
  }, [overview]);

  const activeOutagesNow = useMemo(
    () => (overview?.activeOutages ?? []).filter((o) => o.expiresAtMs > nowMs),
    [overview?.activeOutages, nowMs],
  );

  function selectTabWithFocus(next: AdminTab) {
    setTab(next);
    tabButtonRefs.current[next]?.focus();
  }

  function handleTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) {
    const len = ADMIN_TABS.length;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      selectTabWithFocus(ADMIN_TABS[(currentIdx + 1) % len]!.id);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      selectTabWithFocus(ADMIN_TABS[(currentIdx - 1 + len) % len]!.id);
    } else if (e.key === 'Home') {
      e.preventDefault();
      selectTabWithFocus(ADMIN_TABS[0]!.id);
    } else if (e.key === 'End') {
      e.preventDefault();
      selectTabWithFocus(ADMIN_TABS[len - 1]!.id);
    }
  }

  async function mutateControlsPayload(
    payload: Record<string, unknown>,
    label: string,
    resetDirtyMaxKeys = false,
  ) {
    if (!controlsLoaded || !controlsWritable) {
      flashNotice('error', 'Controls are unavailable until KV state loads cleanly.');
      return;
    }
    setBusyKey(`controls:${label}`);
    try {
      const res = await fetch('/api/admin/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          expectedVersion: controlsDraft.version,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        controls?: AdminControlsState;
        auditWarning?: boolean;
        error?: string;
      };
      if (!res.ok || !data.controls) {
        flashNotice('error', data?.error || 'Unable to update controls.');
        if (res.status === 409) {
          void loadOverview();
        }
        return;
      }
      applyServerControls(data.controls, resetDirtyMaxKeys);
      flashNotice(
        'ok',
        data.auditWarning
          ? `Saved: ${label} (warning: audit log write failed).`
          : `Saved: ${label} (propagates via KV in ~15–60s).`,
      );
      void loadOverview();
    } catch {
      flashNotice('error', 'Controls update request failed.');
    } finally {
      setBusyKey(null);
      setConfirmKillSwitch(false);
    }
  }

  async function handleBlockDomainQuick(domain: string) {
    if (!controlsWritable || controlsDraft.extraBlockedEmailDomains.includes(domain)) return;
    await mutateControlsPayload({ action: 'add_domain', domain }, `Blocked ${domain}`);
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
        ok?: boolean;
        kvSyncPending?: boolean;
        auditWarning?: boolean;
        affectedKeys?: number;
        revokedSessions?: number;
        error?: string;
      };
      if (!res.ok) {
        flashNotice('error', data?.error || 'User action failed.');
        if (data?.kvSyncPending) {
          void loadUsers(userQuery, userFilter, usersOffset);
        }
        return;
      }
      const detail =
        action === 'disable_keys'
          ? `Paused ${data.affectedKeys ?? 0} key(s) and revoked ${data.revokedSessions ?? 0} session(s).`
          : action === 'enable_keys'
            ? `Restored ${data.affectedKeys ?? 0} admin-paused key(s).`
            : `Revoked ${data.revokedSessions ?? 0} session(s).`;
      flashNotice('ok', data.auditWarning ? `${detail} (audit write warning)` : detail);
      setPendingUserConfirm(null);
      void loadUsers(userQuery, userFilter, usersOffset);
      void loadOverview();
    } catch {
      flashNotice('error', 'User action request failed.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleProviderOutage(provider: string, durationMinutes?: number) {
    setBusyKey(`provider:${provider}:${durationMinutes ?? 'clear'}`);
    try {
      const res = await fetch('/api/admin/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          durationMinutes
            ? {
                action: 'set_outage',
                provider,
                durationMinutes,
                reason: `admin_pause_${durationMinutes}m`,
              }
            : { action: 'clear_outage', provider },
        ),
      });
      const data = (await res.json().catch(() => null)) as {
        auditWarning?: boolean;
        error?: string;
      };
      if (!res.ok) {
        flashNotice('error', data?.error || 'Provider pause update failed.');
        return;
      }
      const msg = durationMinutes
        ? `Manually paused ${provider} for ${durationMinutes / 60}h.`
        : `Cleared manual pause for ${provider}.`;
      flashNotice('ok', data.auditWarning ? `${msg} (audit write warning)` : msg);
      void loadProviders();
      void loadOverview();
    } catch {
      flashNotice('error', 'Provider update request failed.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteCatalogSnapshot() {
    setBusyKey('provider:clear_catalog_cache');
    try {
      const res = await fetch('/api/admin/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear_catalog_cache' }),
      });
      const data = (await res.json().catch(() => null)) as {
        auditWarning?: boolean;
        error?: string;
      };
      if (!res.ok) {
        flashNotice('error', data?.error || 'Failed to delete KV catalog snapshot.');
        return;
      }
      flashNotice(
        'ok',
        data.auditWarning
          ? 'Deleted catalog:live:v2 KV snapshot (audit write warning).'
          : 'Deleted catalog:live:v2 KV snapshot. Gateway isolate memory caches refresh shortly.',
      );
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
        auditWarning?: boolean;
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
      flashNotice('ok', data.auditWarning ? `${msg} (audit write warning)` : msg);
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
    void mutateControlsPayload(
      { action: 'add_domain', domain: cleaned },
      `Added blocked domain ${cleaned}`,
    );
  }

  function handleSaveMaxKeys() {
    const trimmed = maxKeysInput.trim();
    if (!trimmed) {
      void mutateControlsPayload(
        { action: 'update_controls', maxActiveKeysPerUserOverride: null },
        'Reset max active keys override',
        true,
      );
      return;
    }
    if (!/^\d+$/.test(trimmed)) {
      flashNotice('error', 'Enter a whole integer from 1 to 100 (no decimals or exponents).');
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
      flashNotice('error', 'Enter an integer from 1 to 100, or leave blank for default.');
      return;
    }
    void mutateControlsPayload(
      { action: 'update_controls', maxActiveKeysPerUserOverride: parsed },
      `Set max active keys/user to ${parsed}`,
      true,
    );
  }

  return (
    <div data-clarity-mask="true" className={workspaceLayout}>
      <header className={pageHeader}>
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <Shield className="size-3.5 text-verified" aria-hidden="true" />
            <span>Owner Operations · Zero-Knowledge</span>
          </div>
          <h1 className={pageTitle}>Wireseal Admin Console</h1>
          <p className={pageSubtitle}>
            Signed in as{' '}
            <span className="font-mono text-foreground">{admin.email || admin.userId}</span>. No
            private keys, tokens, or plaintext secrets are ever decrypted or queried.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            void loadOverview();
            if (tab === 'users') void loadUsers(userQuery, userFilter, usersOffset);
            if (tab === 'providers') void loadProviders();
          }}
          disabled={overviewLoading || usersLoading || providersLoading}
          className="inline-flex h-9 items-center gap-1.5 self-start rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover disabled:opacity-50 sm:self-auto instrument-press"
        >
          <RefreshCw
            className={`size-3.5 ${overviewLoading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          Refresh
        </button>
      </header>

      <AnimatePresence initial={false}>
        {notice ? (
          <motion.div
            key={notice.text}
            {...fadeMotion(reduced)}
            role="status"
            className={`flex items-center justify-between gap-3 rounded-md border px-3.5 py-2.5 text-xs ${
              notice.tone === 'ok'
                ? 'border-verified-border bg-verified-bg text-verified'
                : 'border-failed-border bg-failed-bg text-failed'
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
              className="opacity-70 hover:opacity-100 instrument-press"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <div
        role="tablist"
        aria-label="Admin sections"
        className="flex flex-wrap gap-1 border-b border-border pb-px"
      >
        {ADMIN_TABS.map(({ id, label, icon: Icon }, idx) => {
          const active = tab === id;
          return (
            <button
              key={id}
              ref={(el) => {
                tabButtonRefs.current[id] = el;
              }}
              id={`admin-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`admin-panel-${id}`}
              tabIndex={active ? 0 : -1}
              onClick={() => setTab(id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={`relative -mb-px inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-transparent text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {active && (
                <motion.span
                  layoutId={reduced ? undefined : 'admin-tab'}
                  transition={reduced ? { duration: 0 } : SPRING_CONTROL}
                  className="absolute inset-x-0 -bottom-0.5 h-0.5 bg-foreground"
                />
              )}
              <Icon className="size-3.5" aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </div>

      {/* OVERVIEW TAB */}
      <section
        id="admin-panel-overview"
        role="tabpanel"
        aria-labelledby="admin-tab-overview"
        hidden={tab !== 'overview'}
        className="space-y-6"
      >
        {activeOutagesNow.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-degraded-border bg-degraded-bg px-4 py-2.5 text-xs text-degraded">
            <PauseCircle className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="font-medium">Active Pauses / Outages:</span>
            {activeOutagesNow.map((o) => {
              const rem = formatRemainingMs(o.expiresAtMs, nowMs);
              if (!rem) return null;
              return (
                <span
                  key={`${o.source ?? 'outage'}:${o.provider}`}
                  className="rounded border border-degraded-border px-1.5 py-0.5 font-mono text-[11px]"
                >
                  {o.provider} ({o.source === 'manual' ? 'manual' : 'auto'}) · {rem}
                </span>
              );
            })}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-border bg-surface p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Accounts outside the blocklist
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
              Stored provider connections
            </div>
            <div className="mt-2 text-2xl font-semibold tabular-nums text-foreground">
              {overview ? formatNumber(overview.stats.totalConnectedPools) : '—'}
            </div>
            <div className="mt-1 text-xs tabular-nums text-muted-foreground">
              {overview
                ? `${formatNumber(overview.stats.usersWithPoolsReal)} accounts outside the blocklist (${poolSharePct}% of that group) · ${formatNumber(overview.stats.activeKeys)} active keys`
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
                    ? 'bg-verified'
                    : 'bg-degraded'
                }`}
                aria-hidden="true"
              />
              {overview?.infra.merkleTreeSize !== null &&
              overview?.infra.merkleTreeSize !== undefined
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
            <h2 className="text-sm font-semibold text-foreground">Sign-in methods</h2>
            <div className="mt-3 divide-y divide-border/70 text-xs">
              {(overview?.authBreakdown ?? []).map((row) => (
                <div key={row.method} className="flex items-center justify-between py-2">
                  <span className="font-mono text-foreground">{row.method}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {formatNumber(row.count)}
                  </span>
                </div>
              ))}
              {!overviewLoading && (overview?.authBreakdown.length ?? 0) === 0 ? (
                <div className="py-4 text-muted-foreground">No auth data available.</div>
              ) : null}
            </div>

            <h3 className="mt-5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Top providers by stored connection
            </h3>
            {overview && (
              <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                {formatNumber(overview.stats.oauthPoolUsers)} accounts with a stored OAuth connection
              </p>
            )}
            <div className="mt-2 divide-y divide-border/70 text-xs">
              {(overview?.topProviders ?? []).slice(0, 8).map((row) => (
                <div key={row.provider} className="flex items-center justify-between py-1.5">
                  <span className="font-mono text-foreground">{row.provider}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {formatNumber(row.count)}
                  </span>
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
                          <span className="rounded border border-failed-border bg-failed-bg px-1.5 py-0.5 text-[10px] font-medium text-failed">
                            Blocked
                          </span>
                        ) : row.isMajor ? (
                          <span className="text-[11px] text-muted-foreground">Major</span>
                        ) : (
                          <button
                            type="button"
                            disabled={busyKey !== null || !controlsWritable}
                            onClick={() => void handleBlockDomainQuick(row.domain)}
                            className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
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
              onClick={() => selectTabWithFocus('controls')}
              className="text-xs text-muted-foreground hover:text-foreground instrument-press"
            >
              View full log →
            </button>
          </div>
          {overview?.auditError ? (
            <p className="mt-2 text-xs text-degraded">
              Audit log read failed — existing KV entries were preserved.
            </p>
          ) : null}
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[11px] text-muted-foreground">
                  <th className="pb-2 pr-3 font-medium">When</th>
                  <th className="pb-2 pr-3 font-medium">Action</th>
                  <th className="pb-2 pr-3 font-medium">Target</th>
                  <th className="pb-2 text-right font-medium">Count</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {(overview?.recentAudit ?? []).slice(0, 6).map((entry) => (
                  <tr key={entry.id}>
                    <td className="whitespace-nowrap py-2 pr-3 tabular-nums text-muted-foreground">
                      {formatRelativeDate(entry.at, nowMs)}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3 font-mono text-foreground">
                      {entry.action}
                    </td>
                    <td className="py-2 pr-3 font-mono text-muted-foreground">
                      {entry.targetType}:{entry.targetId}
                    </td>
                    <td className="py-2 text-right tabular-nums text-muted-foreground">
                      {entry.count !== undefined ? formatNumber(entry.count) : '—'}
                    </td>
                  </tr>
                ))}
                {(overview?.recentAudit.length ?? 0) === 0 ? (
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

      {/* USERS & ABUSE TAB */}
      <section
        id="admin-panel-users"
        role="tabpanel"
        aria-labelledby="admin-tab-users"
        hidden={tab !== 'users'}
        className="space-y-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadUsers(userQuery, userFilter, 0);
            }}
            className="flex w-full max-w-md items-center gap-2"
          >
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                value={userQuery}
                onChange={(e) => {
                  setUserQuery(e.target.value);
                  setPendingUserConfirm(null);
                }}
                placeholder="Search email, name, or user ID"
                aria-label="Search users"
                className="h-9 w-full rounded-md border border-border bg-background ps-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="h-9 rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover instrument-press"
            >
              Search
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'real', 'recent', 'disposable', 'paused'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => {
                  setUserFilter(f);
                  setPendingUserConfirm(null);
                }}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                  userFilter === f
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-border bg-surface text-muted-foreground hover:text-foreground'
                }`}
              >
                {f === 'recent' ? '24h' : f}
              </button>
            ))}
            <span className="ms-2 text-xs tabular-nums text-muted-foreground">
              {formatNumber(usersMatched)} matched
            </span>
          </div>
        </div>

        {usersError ? (
          <div className="rounded-md border border-degraded-border bg-degraded-bg px-3 py-2 text-xs text-degraded">
            Last search failed — displayed rows are stale and destructive actions are disabled until
            refresh succeeds.
          </div>
        ) : null}

        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full min-w-[780px] text-left text-xs">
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
                const actionsDisabled = busyKey !== null || usersLoading || usersError;
                return (
                  <tr key={u.id}>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-foreground">{u.name || 'Unnamed'}</span>
                        {u.isDisposableDomain ? (
                          <span className="rounded border border-failed-border bg-failed-bg px-1.5 py-0.5 text-[10px] text-failed">
                            disposable
                          </span>
                        ) : null}
                        {isSelf ? (
                          <span className="rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 text-[10px] text-verified">
                            you
                          </span>
                        ) : null}
                      </div>
                      <div className="font-mono text-[11px] text-muted-foreground">{u.email}</div>
                      <div className="text-[10px] text-muted-foreground">
                        Joined {formatRelativeDate(u.createdAt, nowMs)}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-muted-foreground">
                      {u.authProviders.join(', ')}
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-muted-foreground">
                      {u.connectedProviders.length > 0 ? u.connectedProviders.join(', ') : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      <span className="text-foreground">{u.activeKeys}</span>
                      {u.adminPausedKeys > 0 ? (
                        <span className="ms-1 text-failed">({u.adminPausedKeys} admin-paused)</span>
                      ) : u.disabledKeys > 0 ? (
                        <span className="ms-1 text-degraded">({u.disabledKeys} user-off)</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {formatNumber(u.totalRequests)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {isSelf ? (
                        <span className="text-[11px] text-muted-foreground">Protected</span>
                      ) : confirming ? (
                        <div className="inline-flex flex-col items-end gap-1">
                          <span className="text-[10px] text-failed">
                            Target: {u.email || u.id} — {formatActionConsequence(confirming)}
                          </span>
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={actionsDisabled}
                              onClick={() => void handleUserAction(u.id, confirming)}
                              className="rounded border border-failed-border bg-failed/15 px-2 py-1 text-[11px] font-medium text-failed hover:bg-failed/25 disabled:opacity-50 instrument-press"
                            >
                              Confirm{' '}
                              {confirming === 'disable_keys'
                                ? 'Pause'
                                : confirming === 'enable_keys'
                                  ? 'Restore'
                                  : 'Revoke'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingUserConfirm(null)}
                              className="rounded border border-border px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground instrument-press"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          {u.activeKeys > 0 ? (
                            <button
                              type="button"
                              disabled={actionsDisabled}
                              onClick={() =>
                                setPendingUserConfirm({
                                  userId: u.id,
                                  email: u.email,
                                  action: 'disable_keys',
                                })
                              }
                              className="rounded border border-border px-2 py-1 text-[11px] text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
                            >
                              Pause Keys
                            </button>
                          ) : null}
                          {u.adminPausedKeys > 0 ? (
                            <button
                              type="button"
                              disabled={actionsDisabled}
                              onClick={() =>
                                setPendingUserConfirm({
                                  userId: u.id,
                                  email: u.email,
                                  action: 'enable_keys',
                                })
                              }
                              className="rounded border border-verified-border px-2 py-1 text-[11px] text-verified hover:bg-verified-bg disabled:opacity-50 instrument-press"
                            >
                              Restore Keys
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={actionsDisabled}
                            onClick={() =>
                              setPendingUserConfirm({
                                userId: u.id,
                                email: u.email,
                                action: 'revoke_sessions',
                              })
                            }
                            className="rounded border border-border px-2 py-1 text-[11px] text-muted-foreground hover:bg-surface-hover hover:text-foreground disabled:opacity-50 instrument-press"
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

        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span className="tabular-nums">
            Showing {users.length > 0 ? usersOffset + 1 : 0}–{usersOffset + users.length} of{' '}
            {formatNumber(usersMatched)}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={usersOffset === 0 || usersLoading}
              onClick={() =>
                void loadUsers(userQuery, userFilter, Math.max(0, usersOffset - USERS_PAGE_SIZE))
              }
              className="inline-flex h-8 items-center gap-1 rounded border border-border bg-surface px-2.5 text-xs text-foreground hover:bg-surface-hover disabled:opacity-40 instrument-press"
            >
              <ChevronLeft className="size-3.5" aria-hidden="true" />
              Prev
            </button>
            <button
              type="button"
              disabled={!usersHasMore || usersLoading}
              onClick={() => void loadUsers(userQuery, userFilter, usersOffset + USERS_PAGE_SIZE)}
              className="inline-flex h-8 items-center gap-1 rounded border border-border bg-surface px-2.5 text-xs text-foreground hover:bg-surface-hover disabled:opacity-40 instrument-press"
            >
              Next
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      {/* PROVIDERS & HEALTH TAB */}
      <section
        id="admin-panel-providers"
        role="tabpanel"
        aria-labelledby="admin-tab-providers"
        hidden={tab !== 'providers'}
        className="space-y-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full max-w-sm">
            <Search
              className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              value={providerQuery}
              onChange={(e) => setProviderQuery(e.target.value)}
              placeholder="Filter providers…"
              aria-label="Filter providers"
              className="h-9 w-full rounded-md border border-border bg-background ps-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {healthUpdatedAt ? (
              <span className="text-[11px] text-muted-foreground">
                Health updated {formatRelativeDate(healthUpdatedAt, nowMs)}
              </span>
            ) : null}
            <button
              type="button"
              disabled={busyKey !== null}
              title="Deletes the shared catalog:live:v2 KV snapshot; gateway isolate memory caches refresh shortly thereafter."
              onClick={() => void handleDeleteCatalogSnapshot()}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
              Delete KV Catalog Snapshot
            </button>
          </div>
        </div>

        <p className="text-[11px] text-muted-foreground">
          Manual pauses live in{' '}
          <code className="font-mono text-foreground">provider:manual-pause:v1</code> and are never
          cleared by automatic gateway recovery. Deleting the KV catalog snapshot removes{' '}
          <code className="font-mono text-foreground">catalog:live:v2</code>; isolate memory caches
          refresh shortly thereafter.
        </p>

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
                <th className="px-4 py-2.5 text-right font-medium">Manual Pause</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {filteredProviders.map((p) => {
                const manualRem = p.manualPause
                  ? formatRemainingMs(p.manualPause.expiresAtMs, nowMs)
                  : null;
                const autoRem = p.autoOutage
                  ? formatRemainingMs(p.autoOutage.expiresAtMs, nowMs)
                  : null;
                return (
                  <tr key={p.id}>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground">{p.name}</span>
                        {manualRem ? (
                          <span className="rounded border border-failed-border bg-failed-bg px-1.5 py-0.5 text-[10px] font-medium text-failed">
                            Manual pause · {manualRem}
                          </span>
                        ) : null}
                        {autoRem ? (
                          <span className="rounded border border-degraded-border bg-degraded-bg px-1.5 py-0.5 text-[10px] font-medium text-degraded">
                            Auto outage · {autoRem}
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
                        <span className="text-degraded">{p.prunedRoutes}</span>
                      ) : (
                        '0'
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {manualRem ? (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleProviderOutage(p.id)}
                          className="inline-flex items-center gap-1 rounded border border-verified-border bg-verified-bg px-2 py-1 text-[11px] font-medium text-verified hover:bg-verified/20 instrument-press"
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
                              className="rounded border border-border px-2 py-1 text-[11px] text-muted-foreground hover:bg-surface-hover hover:text-foreground instrument-press"
                            >
                              Pause {mins / 60}h
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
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

      {/* CONTROLS & OPS TAB */}
      <section
        id="admin-panel-controls"
        role="tabpanel"
        aria-labelledby="admin-tab-controls"
        hidden={tab !== 'controls'}
        className="space-y-6"
      >
        {!controlsLoaded || !controlsWritable ? (
          <div className="rounded-md border border-degraded-border bg-degraded-bg px-3.5 py-2.5 text-xs text-degraded">
            Controls are read-only until <code className="font-mono">admin:controls:v1</code> loads
            cleanly from Cloudflare KV.
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="space-y-3 rounded-lg border border-border bg-surface p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Magic Link Kill-Switch</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Pauses both email magic-link issuance and verification (OAuth login stays active).
                  Propagates via KV eventual consistency (~15–60s).
                </p>
              </div>
              <span
                className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                  controlsDraft.magicLinkDisabled
                    ? 'border-failed-border bg-failed-bg text-failed'
                    : 'border-verified-border bg-verified-bg text-verified'
                }`}
              >
                {controlsDraft.magicLinkDisabled ? 'Paused' : 'Active'}
              </span>
            </div>

            {controlsDraft.magicLinkDisabled ? (
              <button
                type="button"
                disabled={busyKey !== null || !controlsWritable}
                onClick={() =>
                  void mutateControlsPayload(
                    { action: 'update_controls', magicLinkDisabled: false },
                    'Re-enabled Magic Link',
                  )
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-verified-border bg-verified-bg px-3 text-xs font-medium text-verified hover:bg-verified/20 disabled:opacity-50 instrument-press"
              >
                <PlayCircle className="size-3.5" aria-hidden="true" />
                Resume Magic Link
              </button>
            ) : confirmKillSwitch ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyKey !== null || !controlsWritable}
                  onClick={() =>
                    void mutateControlsPayload(
                      { action: 'update_controls', magicLinkDisabled: true },
                      'Paused Magic Link',
                    )
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-failed-border bg-failed/15 px-3 text-xs font-medium text-failed hover:bg-failed/25 disabled:opacity-50 instrument-press"
                >
                  Confirm Pause
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmKillSwitch(false)}
                  className="h-8 rounded-md border border-border px-3 text-xs text-muted-foreground hover:text-foreground instrument-press"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={!controlsWritable}
                onClick={() => setConfirmKillSwitch(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
              >
                <PauseCircle className="size-3.5" aria-hidden="true" />
                Pause Magic Link
              </button>
            )}
          </div>

          <div className="space-y-3 rounded-lg border border-border bg-surface p-4">
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Max Active Keys / User Override
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Whole integer (1–100) enforced centrally across manual, MCP OAuth, and admin
                restore. Leave blank for default.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                value={maxKeysInput}
                disabled={!controlsWritable}
                onChange={(e) => {
                  maxKeysDirtyRef.current = true;
                  setMaxKeysInput(e.target.value);
                }}
                placeholder="Default (10)"
                aria-label="Max active keys per user"
                className="h-8 w-36 rounded-md border border-border bg-background px-2.5 text-xs tabular-nums text-foreground focus:border-border-strong focus:outline-none disabled:opacity-50"
              />
              <button
                type="button"
                disabled={busyKey !== null || !controlsWritable}
                onClick={handleSaveMaxKeys}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
              >
                <KeyRound className="size-3.5" aria-hidden="true" />
                Save Override
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-3 rounded-lg border border-border bg-surface p-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Dynamic Blocked Email Domains ({controlsDraft.extraBlockedEmailDomains.length}/200)
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Stored atomically in Cloudflare KV (
              <code className="font-mono">v{controlsDraft.version}</code>); updates propagate across
              edge isolates within ~15–60s without redeploying.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={domainInput}
              disabled={!controlsWritable}
              onChange={(e) => setDomainInput(e.target.value)}
              placeholder="temp-domain.xyz"
              aria-label="Email domain to block"
              className="h-8 w-64 rounded-md border border-border bg-background px-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none disabled:opacity-50"
            />
            <button
              type="button"
              disabled={busyKey !== null || !controlsWritable || !domainInput.trim()}
              onClick={handleAddDomain}
              className="h-8 rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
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
                  disabled={busyKey !== null || !controlsWritable}
                  onClick={() =>
                    void mutateControlsPayload(
                      { action: 'remove_domain', domain },
                      `Removed blocked domain ${domain}`,
                    )
                  }
                  className="text-muted-foreground hover:text-foreground disabled:opacity-40 instrument-press"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </span>
            ))}
            {controlsDraft.extraBlockedEmailDomains.length === 0 ? (
              <span className="text-xs text-muted-foreground">
                No dynamic domain overrides configured.
              </span>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2.5 rounded-lg border border-border bg-surface p-4">
            <h2 className="text-sm font-semibold text-foreground">Submit IndexNow</h2>
            <p className="text-xs text-muted-foreground">
              Re-reads live <code className="font-mono text-foreground">sitemap.xml</code> and
              notifies IndexNow endpoints for{' '}
              <code className="font-mono text-foreground">wireseal.dev</code>.
            </p>
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={() => void handleOpsAction('ping_indexnow')}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
            >
              <Send className="size-3.5" aria-hidden="true" />
              {busyKey === 'ops:ping_indexnow' ? 'Submitting…' : 'Ping IndexNow'}
            </button>
            {opsFeedback.indexnow ? (
              <div className="font-mono text-[11px] text-muted-foreground">
                {opsFeedback.indexnow}
              </div>
            ) : null}
          </div>

          <div className="space-y-2.5 rounded-lg border border-border bg-surface p-4">
            <h2 className="text-sm font-semibold text-foreground">Run Merkle Compactor</h2>
            <p className="text-xs text-muted-foreground">
              Invokes <code className="font-mono text-foreground">wireseal-verifier</code>{' '}
              <code className="font-mono text-foreground">/internal/compact</code> to compact
              pending receipts into the C2SP log.
            </p>
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={() => void handleOpsAction('trigger_compactor')}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
            >
              <Shield className="size-3.5" aria-hidden="true" />
              {busyKey === 'ops:trigger_compactor' ? 'Running…' : 'Run Compactor'}
            </button>
            {opsFeedback.compactor ? (
              <div className="font-mono text-[11px] text-muted-foreground">
                {opsFeedback.compactor}
              </div>
            ) : null}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-surface p-4">
          <h2 className="text-sm font-semibold text-foreground">
            Admin Audit Log (PII-Free · Last 100 events / up to 30 days)
          </h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[11px] text-muted-foreground">
                  <th className="pb-2 pr-3 font-medium">Timestamp</th>
                  <th className="pb-2 pr-3 font-medium">Actor ID</th>
                  <th className="pb-2 pr-3 font-medium">Action</th>
                  <th className="pb-2 pr-3 font-medium">Target</th>
                  <th className="pb-2 pr-3 font-medium">Outcome</th>
                  <th className="pb-2 text-right font-medium">Count</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {(overview?.auditLog ?? overview?.recentAudit ?? []).map((entry) => (
                  <tr key={entry.id}>
                    <td className="whitespace-nowrap py-2 pr-3 font-mono text-[11px] text-muted-foreground">
                      {entry.at}
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] text-foreground">
                      {entry.actorUserId}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3 font-mono text-foreground">
                      {entry.action}
                    </td>
                    <td className="py-2 pr-3 font-mono text-muted-foreground">
                      {entry.targetType}:{entry.targetId}
                    </td>
                    <td
                      className={
                        entry.outcome === 'error'
                          ? 'whitespace-nowrap py-2 pr-3 font-mono text-[11px] text-failed'
                          : entry.outcome === 'ok'
                            ? 'whitespace-nowrap py-2 pr-3 font-mono text-[11px] text-verified'
                            : 'whitespace-nowrap py-2 pr-3 font-mono text-[11px] text-muted-foreground'
                      }
                    >
                      {entry.outcome
                        ? entry.status
                          ? `${entry.outcome} (${entry.status})`
                          : entry.outcome
                        : '—'}
                    </td>
                    <td className="py-2 text-right tabular-nums text-muted-foreground">
                      {entry.count !== undefined ? formatNumber(entry.count) : '—'}
                    </td>
                  </tr>
                ))}
                {(overview?.auditLog ?? overview?.recentAudit ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-4 text-muted-foreground">
                      No admin actions recorded yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
