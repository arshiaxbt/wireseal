'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { readAccountJson } from '@/lib/account-json';
import {
  BALANCE_PROVIDERS, balanceTargetsChanged, hasPersonalBalance, parseBalances,
} from '@/lib/credential-balances';
import type { CredentialBalancesPayload, ProviderBalanceSummary } from '@/app/api/credentials/balances/route';
import {
  createEmptyAccountQuotaSnapshot,
  type AccountQuotaSnapshot,
  type ActiveCooldownEntry,
} from '@/lib/model-quota';

const BALANCES_TTL_MS = 120_000;

export interface LocalCooldownOverlay {
  readonly provider: string;
  readonly keyLabel?: string | null;
  readonly reason: string;
  readonly cooldownUntilMs: number;
}

interface QuotaStoreState {
  snapshot: AccountQuotaSnapshot;
  loading: boolean;
  hydrated: boolean;
  cachedBalancesAt: number;
  cachedBalances: Readonly<Record<string, ProviderBalanceSummary>> | null;
  customAuthHeaders: Record<string, string> | undefined;
}

const INITIAL_QUOTA_STORE: QuotaStoreState = {
  snapshot: createEmptyAccountQuotaSnapshot(0),
  loading: false,
  hydrated: false,
  cachedBalancesAt: 0,
  cachedBalances: null,
  customAuthHeaders: undefined,
};

let store = INITIAL_QUOTA_STORE;
let quotaEpoch = 0;
let balanceEpoch = 0;
let quotaRequest: AbortController | null = null;
let balanceRequest: AbortController | null = null;
let inFlightQuotaFetch: Promise<void> | null = null;
let inFlightQuotaEpoch = -1;
let inFlightBalanceFetch: Promise<void> | null = null;
let inFlightBalanceEpoch = -1;
let lastObservedSessionUserId: string | null | undefined = undefined;

const activeAuthHeaderOverrides = new Map<symbol, Record<string, string>>();
const listeners = new Set<() => void>();

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function normalizeAuthHeadersRecord(headers?: HeadersInit): Record<string, string> {
  if (!headers) return {};
  const out: Record<string, string> = {};
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    headers.forEach((value, key) => {
      if (key && value) out[key] = value;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    for (const pair of headers) {
      if (Array.isArray(pair) && pair.length >= 2 && pair[0] && pair[1]) {
        out[String(pair[0])] = String(pair[1]);
      }
    }
    return out;
  }
  for (const [k, v] of Object.entries(headers)) {
    if (typeof v === 'string' && v.length > 0) {
      out[k] = v;
    }
  }
  return out;
}

function computeMergedAuthHeaders(): Record<string, string> | undefined {
  if (activeAuthHeaderOverrides.size === 0) return undefined;
  const merged: Record<string, string> = {};
  for (const rec of activeAuthHeaderOverrides.values()) {
    Object.assign(merged, rec);
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

/**
 * Registers custom auth headers (e.g. `x-wireseal-demo-session: 1` from `PoolResetHud`)
 * inside `useEffect` and returns an unmount cleanup callback that removes them immediately.
 * Never mutates singleton state during React render.
 */
export function registerAccountQuotaAuthHeaders(headers?: HeadersInit): () => void {
  const normalized = normalizeAuthHeadersRecord(headers);
  if (Object.keys(normalized).length === 0) {
    return () => {};
  }
  const token = Symbol('quota-auth-headers');
  activeAuthHeaderOverrides.set(token, normalized);
  store = {
    ...store,
    customAuthHeaders: computeMergedAuthHeaders(),
  };
  return () => {
    if (activeAuthHeaderOverrides.delete(token)) {
      store = {
        ...store,
        customAuthHeaders: computeMergedAuthHeaders(),
      };
    }
  };
}

/**
 * Merges local `/chat` telemetry or 429 error cooldown overlays into `activeCooldowns`
 * while preserving exact `keyLabel` slots and never fabricating duplicate `'primary'` slots
 * on multi-key providers when an active cooldown for that provider already exists.
 */
export function mergeActiveCooldownOverlays(
  baseCooldowns: readonly ActiveCooldownEntry[],
  overlays: readonly LocalCooldownOverlay[] | undefined,
  refNowMs: number,
): readonly ActiveCooldownEntry[] {
  if (!overlays || overlays.length === 0) return baseCooldowns;

  const merged: ActiveCooldownEntry[] = [...baseCooldowns];
  for (const ov of overlays) {
    if (!(ov.cooldownUntilMs > refNowMs)) continue;
    const remSec = Math.max(1, Math.ceil((ov.cooldownUntilMs - refNowMs) / 1000));
    const explicitLabel =
      typeof ov.keyLabel === 'string' && ov.keyLabel.trim().length > 0
        ? ov.keyLabel.trim()
        : null;

    if (explicitLabel !== null) {
      const normSlot = explicitLabel.toLowerCase();
      const existingIdx = merged.findIndex(
        (item) =>
          item.provider === ov.provider &&
          ((item.keyLabel || 'primary').trim().toLowerCase() || 'primary') === normSlot,
      );
      if (existingIdx >= 0) {
        if (ov.cooldownUntilMs > merged[existingIdx]!.cooldownUntilMs) {
          merged[existingIdx] = {
            provider: ov.provider,
            keyLabel: explicitLabel,
            reason: ov.reason,
            cooldownUntilMs: ov.cooldownUntilMs,
            remainingSeconds: remSec,
          };
        }
      } else {
        merged.push({
          provider: ov.provider,
          keyLabel: explicitLabel,
          reason: ov.reason,
          cooldownUntilMs: ov.cooldownUntilMs,
          remainingSeconds: remSec,
        });
      }
    } else {
      // Keyless 429 error context: only apply if no active cooldown on this provider already covers it,
      // and never fabricate a second distinct key slot on multi-key providers.
      const activeIndices: number[] = [];
      for (let i = 0; i < merged.length; i++) {
        if (merged[i]!.provider === ov.provider && merged[i]!.cooldownUntilMs > refNowMs) {
          activeIndices.push(i);
        }
      }
      if (activeIndices.length === 0) {
        merged.push({
          provider: ov.provider,
          keyLabel: 'primary',
          reason: ov.reason,
          cooldownUntilMs: ov.cooldownUntilMs,
          remainingSeconds: remSec,
        });
      } else {
        const alreadyCovered = activeIndices.some(
          (idx) => merged[idx]!.cooldownUntilMs >= ov.cooldownUntilMs,
        );
        if (!alreadyCovered) {
          const firstIdx = activeIndices[0]!;
          merged[firstIdx] = {
            ...merged[firstIdx]!,
            reason: ov.reason || merged[firstIdx]!.reason,
            cooldownUntilMs: ov.cooldownUntilMs,
            remainingSeconds: remSec,
          };
        }
      }
    }
  }
  return merged;
}

function cancelBalanceFetch() {
  balanceEpoch++;
  balanceRequest?.abort();
  balanceRequest = null;
  inFlightBalanceFetch = null;
}

function clearBalances() {
  cancelBalanceFetch();
  store = {
    ...store,
    cachedBalances: null,
    cachedBalancesAt: 0,
    snapshot: { ...store.snapshot, balances: {} },
  };
}

export async function fetchBalancesLazily(
  force = false,
  perCallHeaders?: HeadersInit,
): Promise<void> {
  if (typeof window === 'undefined') return;
  if (!BALANCE_PROVIDERS.some((provider) => hasPersonalBalance(store.snapshot, provider))) return;

  const now = Date.now();
  if (
    !force &&
    store.cachedBalances !== null &&
    store.cachedBalancesAt > 0 &&
    now - store.cachedBalancesAt < BALANCES_TTL_MS
  ) {
    return;
  }

  if (!force && inFlightBalanceFetch && inFlightBalanceEpoch === balanceEpoch) {
    return inFlightBalanceFetch;
  }

  if (force && inFlightBalanceFetch) cancelBalanceFetch();
  const controller = new AbortController();
  balanceRequest = controller;
  const myBalanceEpoch = balanceEpoch;
  const effectiveHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...store.customAuthHeaders,
    ...normalizeAuthHeadersRecord(perCallHeaders),
  };

  let currentPromise: Promise<void> | null = null;
  const promise = (async () => {
    try {
      const json = await readAccountJson<CredentialBalancesPayload>(
        '/api/credentials/balances', effectiveHeaders, controller.signal,
      );
      if (myBalanceEpoch !== balanceEpoch || controller.signal.aborted || !store.snapshot.signedIn) return;
      const nextBalances = parseBalances(json?.balances, store.snapshot);
      if (!nextBalances) return;
      store = {
        ...store,
        cachedBalancesAt: Date.now(),
        cachedBalances: nextBalances,
        snapshot: { ...store.snapshot, balances: nextBalances },
      };
    } finally {
      if (inFlightBalanceFetch === currentPromise && myBalanceEpoch === balanceEpoch) {
        inFlightBalanceFetch = null;
        balanceRequest = null;
        emitChange();
      }
    }
  })();

  currentPromise = promise;
  inFlightBalanceFetch = promise;
  inFlightBalanceEpoch = myBalanceEpoch;
  emitChange();
  return promise;
}

async function performQuotaFetch(options?: {
  readonly force?: boolean;
  readonly forceBalances?: boolean;
  readonly authHeaders?: HeadersInit;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  if (!options?.force && inFlightQuotaFetch && inFlightQuotaEpoch === quotaEpoch) {
    await inFlightQuotaFetch;
    if (options?.forceBalances) {
      await fetchBalancesLazily(true, options.authHeaders);
    }
    return;
  }

  const myQuotaEpoch = quotaEpoch;
  const controller = new AbortController();
  quotaRequest = controller;
  const effectiveHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...store.customAuthHeaders,
    ...normalizeAuthHeadersRecord(options?.authHeaders),
  };

  store = { ...store, loading: true };
  emitChange();

  let currentPromise: Promise<void> | null = null;
  const promise = (async () => {
    try {
      const payload = await readAccountJson<AccountQuotaSnapshot>(
        '/api/account/model-quotas', effectiveHeaders, controller.signal,
      );
      if (myQuotaEpoch !== quotaEpoch || controller.signal.aborted) return;
      if (typeof payload?.signedIn === 'boolean' && payload.credentialCounts && payload.credentialModes &&
          Array.isArray(payload.activeCooldowns) && Array.isArray(payload.upstreamRateLimits)) {
        if (balanceTargetsChanged(store.snapshot, payload)) clearBalances();
        store = {
          ...store,
          loading: false,
          hydrated: true,
          snapshot: payload.signedIn ? {
            ...createEmptyAccountQuotaSnapshot(Date.now()),
            ...payload,
            balances: store.cachedBalances ?? parseBalances(payload.balances, payload) ?? {},
          } : createEmptyAccountQuotaSnapshot(Date.now()),
        };
      } else {
        store = {
          ...store,
          loading: false,
          hydrated: true,
        };
      }
    } catch {
      if (myQuotaEpoch === quotaEpoch) {
        store = {
          ...store,
          loading: false,
          hydrated: true,
        };
      }
    } finally {
      if (myQuotaEpoch === quotaEpoch && !controller.signal.aborted) {
        if (inFlightQuotaFetch === currentPromise) {
          quotaRequest = null;
          inFlightQuotaFetch = null;
        }
        emitChange();
      }
    }

    if (myQuotaEpoch === quotaEpoch && !controller.signal.aborted && store.snapshot.signedIn) {
      void fetchBalancesLazily(Boolean(options?.forceBalances), options?.authHeaders);
    }
  })();

  currentPromise = promise;
  inFlightQuotaFetch = promise;
  inFlightQuotaEpoch = myQuotaEpoch;
  return promise;
}

export interface InvalidateAccountQuotasOptions {
  readonly includeBalances?: boolean;
  readonly force?: boolean;
  readonly authHeaders?: HeadersInit;
}

/**
 * Triggers an immediate cross-page refresh of `/api/account/model-quotas` across
 * all mounted `/chat`, `/models`, and `/keys` consumers under a fresh monotonic epoch.
 */
export function invalidateAccountQuotas(options?: InvalidateAccountQuotasOptions): Promise<void> {
  quotaEpoch++;
  quotaRequest?.abort();
  quotaRequest = null;
  inFlightQuotaFetch = null;
  if (options?.includeBalances) clearBalances();
  return performQuotaFetch({
    force: options?.force ?? true,
    forceBalances: Boolean(options?.includeBalances),
    authHeaders: options?.authHeaders,
  });
}

/**
 * Immediately invalidates any in-flight quota/balance requests by bumping both request epochs,
 * clears all cached quota/balance/header state back to the default signed-out snapshot,
 * and notifies all mounted subscribers.
 */
export function resetAccountQuotas(): void {
  quotaEpoch++;
  quotaRequest?.abort();
  quotaRequest = null;
  inFlightQuotaFetch = null;
  cancelBalanceFetch();
  activeAuthHeaderOverrides.clear();
  lastObservedSessionUserId = null;
  store = INITIAL_QUOTA_STORE;
  emitChange();
}

/**
 * Synchronizes Better Auth / demo session identity transitions (`signed-out -> signed-in`,
 * `userId` swap, or `signed-in -> signed-out`) with the singleton quota store.
 */
export function syncAccountQuotaSessionUser(
  userId: string | null | undefined,
  options?: { readonly isPending?: boolean; readonly authHeaders?: HeadersInit },
): void {
  if (options?.isPending) return;
  const normalized = userId && userId.trim().length > 0 ? userId.trim() : null;

  if (lastObservedSessionUserId === undefined) {
    lastObservedSessionUserId = normalized;
    if (normalized !== null && store.hydrated && !store.snapshot.signedIn) {
      void invalidateAccountQuotas({
        includeBalances: true,
        force: true,
        authHeaders: options?.authHeaders,
      });
    }
    return;
  }

  if (lastObservedSessionUserId === normalized) {
    return;
  }

  const prev = lastObservedSessionUserId;
  lastObservedSessionUserId = normalized;

  if (normalized === null) {
    resetAccountQuotas();
    return;
  }

  if (prev !== null && prev !== normalized) {
    // User swap (User A -> User B): wipe User A immediately before fetching User B
    resetAccountQuotas();
    lastObservedSessionUserId = normalized;
  }

  void invalidateAccountQuotas({
    includeBalances: true,
    force: true,
    authHeaders: options?.authHeaders,
  });
}

/** @internal */
export function getAccountQuotasStoreStateForTests(): {
  readonly snapshot: AccountQuotaSnapshot;
  readonly loading: boolean;
  readonly hydrated: boolean;
  readonly cachedBalances: Readonly<Record<string, ProviderBalanceSummary>> | null;
  readonly cachedBalancesAt: number;
  readonly customAuthHeaders: Record<string, string> | undefined;
  readonly quotaEpoch: number;
  readonly balanceEpoch: number;
} {
  return {
    snapshot: store.snapshot,
    loading: store.loading,
    hydrated: store.hydrated,
    cachedBalances: store.cachedBalances,
    cachedBalancesAt: store.cachedBalancesAt,
    customAuthHeaders: store.customAuthHeaders,
    quotaEpoch,
    balanceEpoch,
  };
}

/** @internal */
export function resetAccountQuotasStoreForTests(): void {
  quotaRequest?.abort();
  quotaRequest = null;
  cancelBalanceFetch();
  quotaEpoch = 0;
  balanceEpoch = 0;
  inFlightQuotaFetch = null;
  inFlightQuotaEpoch = -1;
  inFlightBalanceFetch = null;
  inFlightBalanceEpoch = -1;
  lastObservedSessionUserId = undefined;
  activeAuthHeaderOverrides.clear();
  store = INITIAL_QUOTA_STORE;
  listeners.clear();
}

export function nextCooldownExpiryMs(
  snapshot: AccountQuotaSnapshot,
  refNowMs: number,
): number | null {
  let earliest: number | null = null;
  for (const c of snapshot.activeCooldowns) {
    if (c.cooldownUntilMs > refNowMs && (earliest === null || c.cooldownUntilMs < earliest)) {
      earliest = c.cooldownUntilMs;
    }
  }
  for (const r of snapshot.upstreamRateLimits) {
    if (
      r.remainingRequests === 0 &&
      r.resetAtMs !== null &&
      r.resetAtMs > refNowMs &&
      r.resetAtMs - refNowMs <= 120_000 &&
      (earliest === null || r.resetAtMs < earliest)
    ) {
      earliest = r.resetAtMs;
    }
  }
  return earliest;
}

/** @internal Exposes the cooldown timer predicate for tests. */
export function hasActiveTickingCooldown(snapshot: AccountQuotaSnapshot, refNowMs: number): boolean {
  return nextCooldownExpiryMs(snapshot, refNowMs) !== null;
}

function subscribeToQuotas(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// The source cards and quota panel share one account-scoped request. The cards
// only observe balance changes, not the quota panel's once-per-second countdown.
export function useAccountBalances(accountId: string | null) {
  const ownsSnapshot = () => accountId !== null && lastObservedSessionUserId === accountId;
  const balances = React.useSyncExternalStore(
    subscribeToQuotas, () => ownsSnapshot() ? store.cachedBalances : null, () => null,
  );
  const loading = React.useSyncExternalStore(
    subscribeToQuotas, () => ownsSnapshot() && Boolean(inFlightBalanceFetch), () => false,
  );
  React.useEffect(() => {
    if (!accountId || lastObservedSessionUserId !== accountId || inFlightQuotaFetch) return;
    if (!store.hydrated || !store.snapshot.signedIn) void performQuotaFetch();
    else void fetchBalancesLazily();
  }, [accountId]);

  function refresh() {
    if (!ownsSnapshot() || inFlightBalanceFetch) return;
    if (!BALANCE_PROVIDERS.some((provider) => hasPersonalBalance(store.snapshot, provider))) {
      return performQuotaFetch();
    }
    return fetchBalancesLazily(true);
  }

  return { balances, loading, refresh };
}

export interface UseAccountQuotasOptions {
  readonly offlineProviders?: readonly string[];
  readonly authHeaders?: HeadersInit;
  readonly extraActiveCooldowns?: readonly LocalCooldownOverlay[];
  /**
   * `'second'` ticks every 1s for live countdown readouts (default).
   * `'expiry'` fires a single timer when the earliest cooldown clears to avoid 1Hz list re-renders.
   */
  readonly tickMode?: 'second' | 'expiry';
}

export function useAccountQuotas(options?: UseAccountQuotasOptions): {
  readonly snapshot: AccountQuotaSnapshot;
  readonly loading: boolean;
  readonly hydrated: boolean;
  readonly nowMs: number;
  readonly refresh: (opts?: { readonly includeBalances?: boolean }) => Promise<void>;
} {
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());

  const normalizedAuthHeaders = React.useMemo(
    () => normalizeAuthHeadersRecord(options?.authHeaders),
    [options?.authHeaders],
  );
  const authHeadersKey = React.useMemo(
    () =>
      Object.keys(normalizedAuthHeaders)
        .sort()
        .map((k) => `${k}:${normalizedAuthHeaders[k]}`)
        .join('\n'),
    [normalizedAuthHeaders],
  );

  // Register custom auth headers strictly inside useEffect (never mutating during render)
  // so unmounting PoolResetHud immediately cleans up x-wireseal-demo-session: 1.
  React.useEffect(() => {
    if (!authHeadersKey) return;
    return registerAccountQuotaAuthHeaders(normalizedAuthHeaders);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authHeadersKey]);

  // A session change can clear the store between render and subscription.
  // React rechecks that window even while the next account's fetch is pending.
  const subscribeWithClock = React.useCallback((notify: () => void) => subscribeToQuotas(() => {
    setNowMs(Date.now());
    notify();
  }), []);
  const { snapshot, loading, hydrated } = React.useSyncExternalStore(
    subscribeWithClock, () => store, () => INITIAL_QUOTA_STORE,
  );

  React.useEffect(() => {
    if (!store.hydrated && !inFlightQuotaFetch) {
      void performQuotaFetch();
    }
  }, []);

  const offlineProviders = options?.offlineProviders;
  const extraActiveCooldowns = options?.extraActiveCooldowns;
  const mergedSnapshot = React.useMemo<AccountQuotaSnapshot>(() => {
    const hasOffline = Boolean(offlineProviders && offlineProviders.length > 0);
    const hasExtraCooldowns = Boolean(extraActiveCooldowns && extraActiveCooldowns.length > 0);
    if (!hasOffline && !hasExtraCooldowns) {
      return snapshot;
    }
    const mergedCooldowns = hasExtraCooldowns
      ? mergeActiveCooldownOverlays(snapshot.activeCooldowns, extraActiveCooldowns, nowMs)
      : snapshot.activeCooldowns;
    return {
      ...snapshot,
      ...(hasOffline && offlineProviders ? { offlineProviders } : {}),
      ...(hasExtraCooldowns ? { activeCooldowns: mergedCooldowns } : {}),
    };
  }, [extraActiveCooldowns, nowMs, offlineProviders, snapshot]);

  const tickMode = options?.tickMode ?? 'second';
  const earliestExpiryMs = nextCooldownExpiryMs(mergedSnapshot, nowMs);
  const shouldTick = earliestExpiryMs !== null;

  React.useEffect(() => {
    if (!shouldTick || typeof document === 'undefined') return;

    if (tickMode === 'expiry' && earliestExpiryMs !== null) {
      let timerId: ReturnType<typeof setTimeout> | null = null;
      const schedule = () => {
        if (document.hidden || timerId !== null) return;
        const remainingMs = earliestExpiryMs - Date.now();
        if (remainingMs <= 0) {
          setNowMs(Date.now());
          return;
        }
        const delayMs = Math.max(50, Math.min(120_000, remainingMs + 50));
        timerId = setTimeout(() => {
          timerId = null;
          if (document.hidden) return;
          const now = Date.now();
          setNowMs(now);
          if (now < earliestExpiryMs) schedule();
        }, delayMs);
      };
      const cancel = () => {
        if (timerId !== null) {
          clearTimeout(timerId);
          timerId = null;
        }
      };
      const onVisibilityChange = () => {
        if (document.hidden) cancel();
        else {
          const now = Date.now();
          setNowMs(now);
          if (now < earliestExpiryMs) schedule();
        }
      };
      schedule();
      document.addEventListener('visibilitychange', onVisibilityChange);
      return () => {
        cancel();
        document.removeEventListener('visibilitychange', onVisibilityChange);
      };
    }

    let intervalId: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (document.hidden || intervalId !== null) return;
      intervalId = setInterval(() => {
        if (!document.hidden) {
          setNowMs(Date.now());
        }
      }, 1_000);
    };
    const stop = () => {
      if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden) stop();
      else {
        setNowMs(Date.now());
        start();
      }
    };

    start();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [shouldTick, tickMode, earliestExpiryMs]);

  const refresh = React.useCallback(async (opts?: { readonly includeBalances?: boolean }) => {
    await invalidateAccountQuotas({
      includeBalances: Boolean(opts?.includeBalances),
      force: true,
    });
  }, []);

  return {
    snapshot: mergedSnapshot,
    loading,
    hydrated,
    nowMs,
    refresh,
  };
}
