// SPDX-License-Identifier: AGPL-3.0-only
import { DurableObject } from 'cloudflare:workers';
import {
  estimateListPriceSavingsUsd,
  type LlmUpstreamProviderId,
  type QuotaSource,
} from '@wireseal/shared';
import { parsePositiveInt, type GatewayBindings } from '../env.js';

export interface ProviderRateWindowDefault {
  readonly rpm: number;
  readonly rpd: number;
  readonly defaultCooldownSeconds: number;
}

/**
 * Per-provider conservative rate/window defaults across all 37 recurring `$0.00` LLM/Multi providers
 * (derived from live-verified V4.1 zero-card free tiers).
 */
export const PROVIDER_RATE_WINDOW_DEFAULTS: Readonly<
  Record<LlmUpstreamProviderId, ProviderRateWindowDefault>
> = {
  openrouter: { rpm: 20, rpd: 50, defaultCooldownSeconds: 45 },
  'google-ai-studio': { rpm: 15, rpd: 1000, defaultCooldownSeconds: 45 },
  'nvidia-nim': { rpm: 40, rpd: 400, defaultCooldownSeconds: 45 },
  groq: { rpm: 10, rpd: 400, defaultCooldownSeconds: 30 },
  'cloudflare-workers-ai': { rpm: 30, rpd: 500, defaultCooldownSeconds: 30 },
  'kilo-gateway': { rpm: 20, rpd: 150, defaultCooldownSeconds: 45 },
  requesty: { rpm: 20, rpd: 200, defaultCooldownSeconds: 45 },
  cohere: { rpm: 20, rpd: 33, defaultCooldownSeconds: 60 },
  vaaya: { rpm: 30, rpd: 200, defaultCooldownSeconds: 45 },
  clod: { rpm: 10, rpd: 50, defaultCooldownSeconds: 45 },
  freeinference: { rpm: 15, rpd: 100, defaultCooldownSeconds: 45 },
  orcarouter: { rpm: 10, rpd: 50, defaultCooldownSeconds: 45 },
  bazaarlink: { rpm: 10, rpd: 60, defaultCooldownSeconds: 45 },
  'nous-portal': { rpm: 50, rpd: 200, defaultCooldownSeconds: 30 },
  'amd-token-factory': { rpm: 25, rpd: 300, defaultCooldownSeconds: 45 },
  modelscope: { rpm: 30, rpd: 2000, defaultCooldownSeconds: 45 },
  coarena: { rpm: 30, rpd: 150, defaultCooldownSeconds: 45 },
  kado: { rpm: 60, rpd: 1000, defaultCooldownSeconds: 30 },
  aihorde: { rpm: 90, rpd: 400, defaultCooldownSeconds: 30 },
  blockrun: { rpm: 10, rpd: 240, defaultCooldownSeconds: 45 },
  munito: { rpm: 3, rpd: 200, defaultCooldownSeconds: 60 },
  tokenrouter: { rpm: 20, rpd: 150, defaultCooldownSeconds: 45 },
  'dl-new': { rpm: 20, rpd: 250, defaultCooldownSeconds: 45 },
  kitani: { rpm: 20, rpd: 200, defaultCooldownSeconds: 45 },
  tokenharbor: { rpm: 60, rpd: 300, defaultCooldownSeconds: 30 },
  zro: { rpm: 15, rpd: 100, defaultCooldownSeconds: 45 },
  waterfall: { rpm: 15, rpd: 150, defaultCooldownSeconds: 45 },
  llmtr: { rpm: 15, rpd: 150, defaultCooldownSeconds: 45 },
  gonka: { rpm: 10, rpd: 60, defaultCooldownSeconds: 45 },
  runcrate: { rpm: 20, rpd: 120, defaultCooldownSeconds: 45 },
  routeway: { rpm: 10, rpd: 200, defaultCooldownSeconds: 45 },
  merkium: { rpm: 30, rpd: 250, defaultCooldownSeconds: 30 },
  opentyphoon: { rpm: 200, rpd: 500, defaultCooldownSeconds: 30 },
  plugsky: { rpm: 30, rpd: 200, defaultCooldownSeconds: 45 },
  malibu: { rpm: 20, rpd: 250, defaultCooldownSeconds: 45 },
  synap402: { rpm: 10, rpd: 30, defaultCooldownSeconds: 45 },
  moondream: { rpm: 60, rpd: 150, defaultCooldownSeconds: 30 },
};

export const DEFAULT_LEASE_TTL_MS = 60_000;
export const DO_FLUSH_ALARM_INTERVAL_MS = 30_000;
const DEFAULT_SANDBOX_USER_RPM = 20;
export const DEFAULT_BYOK_USER_RPM = 120;
const DEFAULT_USER_RPD = 200;
const DEFAULT_USER_TPD = 250_000;
const DEFAULT_GLOBAL_DAILY_REQUEST_BUDGET = 50_000;
const DEFAULT_GLOBAL_DAILY_TOKEN_BUDGET = 50_000_000;

export const MIN_COOLDOWN_SECONDS = 30;
export const MIN_PROACTIVE_COOLDOWN_SECONDS = 5;
export const MAX_COOLDOWN_SECONDS = 90;
export const DEFAULT_COOLDOWN_SECONDS = 45;
export const BALANCE_EXHAUSTED_COOLDOWN_SECONDS = 900;
export const MAX_BALANCE_EXHAUSTED_COOLDOWN_SECONDS = 1800;
export const BALANCE_EXHAUSTED_COOLDOWN_REASON = 'upstream_402_balance_exhausted';
export const PARTIAL_BALANCE_COOLDOWN_SECONDS = 120;
export const MIN_PARTIAL_BALANCE_COOLDOWN_SECONDS = 60;
export const MAX_PARTIAL_BALANCE_COOLDOWN_SECONDS = 300;
export const PARTIAL_BALANCE_COOLDOWN_REASON = 'upstream_402_high_cost_budget';

export interface QuotaLimitsOverride {
  readonly rpm?: number;
  readonly rpd?: number;
  readonly tpd?: number;
  readonly globalDailyRequests?: number;
  readonly globalDailyTokens?: number;
}

export interface AcquireQuotaInput {
  readonly userId: string;
  readonly modelId: string;
  readonly estimatedTokens: number;
  readonly ttlMs?: number;
  readonly quotaSource?: QuotaSource;
  readonly nowMs?: number;
  readonly limits?: QuotaLimitsOverride;
}

export interface QuotaRemainingSnapshot {
  readonly rpm: number;
  readonly rpd: number;
  readonly tpd: number;
  readonly globalRpd: number;
  readonly globalTpd: number;
}

export type AcquireQuotaResult =
  | {
      readonly allowed: true;
      readonly leaseId: string;
      readonly expiresAtMs: number;
      readonly remaining: QuotaRemainingSnapshot;
    }
  | {
      readonly allowed: false;
      readonly reason:
        | 'user_rpm_exceeded'
        | 'user_rpd_exceeded'
        | 'user_tpd_exceeded'
        | 'global_rpd_exceeded'
        | 'global_tpd_exceeded';
      readonly retryAfterSeconds: number;
      readonly remaining: QuotaRemainingSnapshot;
    };

export interface ReleaseQuotaInput {
  readonly userId?: string;
  readonly leaseId: string;
  readonly actualTokens: number;
  readonly nowMs?: number;
}

export interface ReleaseQuotaResult {
  readonly released: boolean;
  readonly reconciledTokens: number;
  readonly userDayTokens: number;
  readonly globalDayTokens: number;
}

export interface AcquireWithCooldownsResult {
  readonly lease: AcquireQuotaResult;
  readonly activeCooldowns: readonly CooldownRecord[];
}

export interface ReleaseAndRecordCallInput {
  readonly userId: string;
  readonly leaseId: string;
  readonly actualTokens: number;
  readonly modelId: string;
  readonly provider: string;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly failoversDodged?: number;
  readonly nowMs?: number;
}

export interface ReleaseAndRecordCallResult {
  readonly release: ReleaseQuotaResult;
  readonly telemetry: UserDailyTelemetry;
}

export interface SetCooldownInput {
  readonly userId: string;
  readonly provider: string;
  readonly keyLabel?: string;
  readonly durationSeconds?: number;
  readonly reason?: string;
  readonly nowMs?: number;
}

export interface CooldownRecord {
  readonly provider: string;
  readonly keyLabel: string;
  readonly reason: string;
  readonly cooldownUntilMs: number;
  readonly remainingSeconds: number;
}

export interface ClearCooldownInput {
  readonly userId: string;
  readonly provider: string;
  readonly keyLabel?: string;
}

export interface ClearCooldownResult {
  readonly cleared: boolean;
  readonly provider: string;
  readonly keyLabel: string | null;
  readonly clearedCount: number;
}

export interface GetCooldownsInput {
  readonly userId: string;
  readonly nowMs?: number;
}

export interface RecordCompletedCallInput {
  readonly userId: string;
  readonly modelId: string;
  readonly provider: string;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly failoversDodged?: number;
  readonly nowMs?: number;
}

export interface RecordFailoverInput {
  readonly userId: string;
  readonly provider?: string;
  readonly count?: number;
  readonly nowMs?: number;
}

export interface GetDailyTelemetryInput {
  readonly userId: string;
  readonly day?: string;
  readonly nowMs?: number;
}

export interface UserDailyTelemetry {
  readonly userId: string;
  readonly day: string;
  readonly requestsToday: number;
  readonly promptTokensToday: number;
  readonly completionTokensToday: number;
  readonly failoversDodgedToday: number;
  readonly estimatedUsdSavedToday: number;
  readonly byProvider: Record<string, number>;
  readonly activeCooldowns: readonly CooldownRecord[];
}

interface ResolvedLimits {
  readonly rpm: number;
  readonly rpd: number;
  readonly tpd: number;
  readonly enforceDailyUserCaps: boolean;
  readonly globalDailyRequests: number;
  readonly globalDailyTokens: number;
}

function isUserOwnedQuotaSource(quotaSource: QuotaSource): boolean {
  return (
    quotaSource === 'byok' ||
    quotaSource === 'oauth-openrouter' ||
    quotaSource === 'oauth-bazaarlink' ||
    quotaSource === 'oauth-orcarouter' ||
    quotaSource === 'oauth-kilo' ||
    quotaSource === 'oauth-cloudflare' ||
    quotaSource === 'oauth-kado' ||
    quotaSource === 'oauth-pollinations' ||
    quotaSource === 'zero-signup-cloud'
  );
}

function resolveLimits(
  env: GatewayBindings,
  quotaSource: QuotaSource,
  overrides?: QuotaLimitsOverride,
): ResolvedLimits {
  const userOwned = isUserOwnedQuotaSource(quotaSource);

  if (userOwned) {
    // Lift artificial 200 RPD / 250K TPD caps on user-owned OAuth & BYOK keys so
    // 1M/4M context prompts never hit user_tpd_exceeded; retain clean 120 RPM anti-abuse burst cap.
    const defaultRpm = env.USER_BYOK_RPM
      ? parsePositiveInt(env.USER_BYOK_RPM, DEFAULT_BYOK_USER_RPM)
      : env.USER_DEFAULT_RPM
        ? parsePositiveInt(env.USER_DEFAULT_RPM, DEFAULT_BYOK_USER_RPM)
        : DEFAULT_BYOK_USER_RPM;
    const hasExplicitDailyOverrides =
      overrides?.rpd !== undefined || overrides?.tpd !== undefined;
    return {
      rpm: overrides?.rpm ?? defaultRpm,
      rpd: overrides?.rpd ?? Number.MAX_SAFE_INTEGER,
      tpd: overrides?.tpd ?? Number.MAX_SAFE_INTEGER,
      enforceDailyUserCaps: hasExplicitDailyOverrides,
      globalDailyRequests:
        overrides?.globalDailyRequests ??
        parsePositiveInt(env.GLOBAL_DAILY_REQUEST_BUDGET, DEFAULT_GLOBAL_DAILY_REQUEST_BUDGET),
      globalDailyTokens:
        overrides?.globalDailyTokens ??
        parsePositiveInt(env.GLOBAL_DAILY_TOKEN_BUDGET, DEFAULT_GLOBAL_DAILY_TOKEN_BUDGET),
    };
  }

  return {
    rpm: overrides?.rpm ?? parsePositiveInt(env.USER_DEFAULT_RPM, DEFAULT_SANDBOX_USER_RPM),
    rpd: overrides?.rpd ?? parsePositiveInt(env.USER_DEFAULT_RPD, DEFAULT_USER_RPD),
    tpd: overrides?.tpd ?? parsePositiveInt(env.USER_DEFAULT_TPD, DEFAULT_USER_TPD),
    enforceDailyUserCaps: true,
    globalDailyRequests:
      overrides?.globalDailyRequests ??
      parsePositiveInt(env.GLOBAL_DAILY_REQUEST_BUDGET, DEFAULT_GLOBAL_DAILY_REQUEST_BUDGET),
    globalDailyTokens:
      overrides?.globalDailyTokens ??
      parsePositiveInt(env.GLOBAL_DAILY_TOKEN_BUDGET, DEFAULT_GLOBAL_DAILY_TOKEN_BUDGET),
  };
}

export function clampCooldownSeconds(durationSeconds?: number, reason?: string): number {
  if (reason === BALANCE_EXHAUSTED_COOLDOWN_REASON) {
    if (durationSeconds === undefined || !Number.isFinite(durationSeconds)) {
      return BALANCE_EXHAUSTED_COOLDOWN_SECONDS;
    }
    return Math.max(
      BALANCE_EXHAUSTED_COOLDOWN_SECONDS,
      Math.min(MAX_BALANCE_EXHAUSTED_COOLDOWN_SECONDS, Math.round(durationSeconds)),
    );
  }
  if (reason === PARTIAL_BALANCE_COOLDOWN_REASON) {
    if (durationSeconds === undefined || !Number.isFinite(durationSeconds)) {
      return PARTIAL_BALANCE_COOLDOWN_SECONDS;
    }
    return Math.max(
      MIN_PARTIAL_BALANCE_COOLDOWN_SECONDS,
      Math.min(MAX_PARTIAL_BALANCE_COOLDOWN_SECONDS, Math.round(durationSeconds)),
    );
  }
  const minSeconds =
    reason === 'proactive_ratelimit_exhausted'
      ? MIN_PROACTIVE_COOLDOWN_SECONDS
      : MIN_COOLDOWN_SECONDS;
  if (durationSeconds === undefined || !Number.isFinite(durationSeconds)) {
    return DEFAULT_COOLDOWN_SECONDS;
  }
  return Math.max(minSeconds, Math.min(MAX_COOLDOWN_SECONDS, Math.round(durationSeconds)));
}

function utcDayBucket(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function normalizeDayBucket(day: string | undefined, nowMs: number): string {
  if (day && /^\d{4}-\d{2}-\d{2}$/.test(day.trim())) {
    return day.trim();
  }
  return utcDayBucket(nowMs);
}

function minuteBucket(nowMs: number): number {
  return Math.floor(nowMs / 60_000);
}

function secondsUntilNextMinute(nowMs: number): number {
  const remainderMs = 60_000 - (nowMs % 60_000);
  return Math.max(1, Math.ceil(remainderMs / 1000));
}

function secondsUntilNextUtcDay(nowMs: number): number {
  const d = new Date(nowMs);
  const nextMidnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.max(1, Math.ceil((nextMidnight - nowMs) / 1000));
}

function generateLeaseId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return `lease_${hex}`;
}

export interface SqlCursorLike<T = Record<string, unknown>> {
  toArray(): T[];
  one?(): T;
}

export interface SqlStorageLike {
  exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): SqlCursorLike<T>;
}

interface CachedUserDayCounter {
  requests: number;
  tokens: number;
}

interface DirtyUserDayDelta {
  readonly userId: string;
  readonly day: string;
  requestsDelta: number;
  tokensDelta: number;
}

interface CachedGlobalDayCounter {
  requests: number;
  tokens: number;
}

interface DirtyGlobalDayDelta {
  readonly day: string;
  requestsDelta: number;
  tokensDelta: number;
}

interface DirtyTelemetryDelta {
  readonly userId: string;
  readonly day: string;
  requestsDelta: number;
  promptTokensDelta: number;
  completionTokensDelta: number;
  failoversDodgedDelta: number;
  usdSavedDelta: number;
}

interface DirtyProviderDelta {
  readonly userId: string;
  readonly day: string;
  readonly provider: string;
  requestsDelta: number;
}

interface CachedCooldownEntry {
  readonly provider: string;
  readonly keyLabel: string;
  readonly reason: string;
  readonly cooldownUntilMs: number;
  readonly updatedAtMs: number;
}

interface MinuteCounterEntry {
  readonly minute: number;
  count: number;
}

/**
 * Per-User Sharded SQLite-backed Durable Object implementing:
 * - Zero-write hot-path RAM TTL-lease & RPM limiter (60s leases + 1m RPM strictly in DO heap)
 * - Lazily hydrated RAM daily counters + telemetry flushed in a single batched `alarm()` pass every 30s
 * - Cached `(provider, keyLabel)` `429`/`402` cooldown windows persisted immediately on rare error events
 */
export class QuotaCoordinatorDO extends DurableObject<GatewayBindings> {
  private schemaReady = false;
  private alarmScheduled = false;
  private lastPrunedMinute = -1;

  private readonly inMemLeases = new Map<string, InMemoryLease>();
  private readonly inMemMinuteReq = new Map<string, MinuteCounterEntry>();

  private readonly userDayCache = new Map<string, CachedUserDayCounter>();
  private readonly dirtyUserDays = new Map<string, DirtyUserDayDelta>();

  private readonly globalDayCache = new Map<string, CachedGlobalDayCounter>();
  private readonly dirtyGlobalDays = new Map<string, DirtyGlobalDayDelta>();

  private readonly telemetryCache = new Map<string, InMemoryDailyTelemetry>();
  private readonly dirtyTelemetryDays = new Map<string, DirtyTelemetryDelta>();
  private readonly dirtyProviderKeys = new Map<string, DirtyProviderDelta>();

  private readonly cooldownCache = new Map<string, Map<string, CachedCooldownEntry>>();

  constructor(ctx: DurableObjectState, env: GatewayBindings) {
    super(ctx, env);
  }

  private get sql(): SqlStorageLike {
    return this.ctx.storage.sql as unknown as SqlStorageLike;
  }

  private hasDirtyState(): boolean {
    return (
      this.dirtyUserDays.size > 0 ||
      this.dirtyGlobalDays.size > 0 ||
      this.dirtyTelemetryDays.size > 0 ||
      this.dirtyProviderKeys.size > 0
    );
  }

  private scheduleFlushAlarmIfNeeded(wasClean: boolean): void {
    if (!wasClean && this.alarmScheduled) {
      return;
    }
    this.alarmScheduled = true;
    const storage = this.ctx?.storage as
      | { setAlarm?: (scheduledTime: number | Date) => Promise<void> | void }
      | undefined;
    if (typeof storage?.setAlarm !== 'function') {
      return;
    }
    try {
      const result = storage.setAlarm(Date.now() + DO_FLUSH_ALARM_INTERVAL_MS);
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        void (result as Promise<unknown>).catch(() => {
          this.alarmScheduled = false;
        });
      }
    } catch {
      this.alarmScheduled = false;
    }
  }

  private getOrHydrateUserDay(userId: string, day: string): CachedUserDayCounter {
    const key = `${userId}:${day}`;
    const cached = this.userDayCache.get(key);
    if (cached) return cached;

    const rows = this.sql
      .exec<{ requests: number; tokens: number }>(
        'SELECT requests, tokens FROM quota_user_day WHERE user_id = ? AND day_bucket = ?',
        userId,
        day,
      )
      .toArray();
    const state: CachedUserDayCounter = {
      requests: Number(rows[0]?.requests ?? 0),
      tokens: Number(rows[0]?.tokens ?? 0),
    };
    this.userDayCache.set(key, state);
    return state;
  }

  private getOrHydrateGlobalDay(day: string): CachedGlobalDayCounter {
    const cached = this.globalDayCache.get(day);
    if (cached) return cached;

    const rows = this.sql
      .exec<{ requests: number; tokens: number }>(
        'SELECT requests, tokens FROM quota_global_day WHERE day_bucket = ?',
        day,
      )
      .toArray();
    const state: CachedGlobalDayCounter = {
      requests: Number(rows[0]?.requests ?? 0),
      tokens: Number(rows[0]?.tokens ?? 0),
    };
    this.globalDayCache.set(day, state);
    return state;
  }

  private getOrHydrateTelemetry(userId: string, day: string): InMemoryDailyTelemetry {
    const key = `${userId}:${day}`;
    const cached = this.telemetryCache.get(key);
    if (cached) return cached;

    const rows = this.sql
      .exec<{
        requests_today: number;
        prompt_tokens_today: number;
        completion_tokens_today: number;
        failovers_dodged_today: number;
        estimated_usd_saved_today: number;
      }>(
        `SELECT requests_today, prompt_tokens_today, completion_tokens_today,
                failovers_dodged_today, estimated_usd_saved_today
         FROM user_daily_telemetry
         WHERE user_id = ? AND day_bucket = ?`,
        userId,
        day,
      )
      .toArray();

    const providerRows = this.sql
      .exec<{ provider: string; requests: number }>(
        `SELECT provider, requests
         FROM user_daily_provider_counts
         WHERE user_id = ? AND day_bucket = ?`,
        userId,
        day,
      )
      .toArray();

    const byProvider: Record<string, number> = {};
    for (const row of providerRows) {
      byProvider[row.provider] = Number(row.requests);
    }

    const row = rows[0];
    const state: InMemoryDailyTelemetry = {
      requestsToday: Number(row?.requests_today ?? 0),
      promptTokensToday: Number(row?.prompt_tokens_today ?? 0),
      completionTokensToday: Number(row?.completion_tokens_today ?? 0),
      failoversDodgedToday: Number(row?.failovers_dodged_today ?? 0),
      estimatedUsdSavedToday: Number(row?.estimated_usd_saved_today ?? 0),
      byProvider,
    };
    this.telemetryCache.set(key, state);
    return state;
  }

  private getOrHydrateUserCooldowns(userId: string): Map<string, CachedCooldownEntry> {
    const cached = this.cooldownCache.get(userId);
    if (cached) return cached;

    const rows = this.sql
      .exec<{
        provider: string;
        key_label: string;
        reason: string;
        cooldown_until_ms: number;
        updated_at_ms: number;
      }>(
        `SELECT provider, key_label, reason, cooldown_until_ms, updated_at_ms
         FROM provider_key_cooldowns
         WHERE user_id = ?`,
        userId,
      )
      .toArray();

    const map = new Map<string, CachedCooldownEntry>();
    for (const row of rows) {
      const k = `${row.provider}:${row.key_label}`;
      map.set(k, {
        provider: row.provider,
        keyLabel: row.key_label,
        reason: row.reason,
        cooldownUntilMs: Number(row.cooldown_until_ms),
        updatedAtMs: Number(row.updated_at_ms),
      });
    }
    this.cooldownCache.set(userId, map);
    return map;
  }

  private addDirtyUserDay(userId: string, day: string, requestsDelta: number, tokensDelta: number): void {
    const key = `${userId}:${day}`;
    const existing = this.dirtyUserDays.get(key);
    if (existing) {
      existing.requestsDelta += requestsDelta;
      existing.tokensDelta += tokensDelta;
    } else {
      this.dirtyUserDays.set(key, { userId, day, requestsDelta, tokensDelta });
    }
  }

  private addDirtyGlobalDay(day: string, requestsDelta: number, tokensDelta: number): void {
    const existing = this.dirtyGlobalDays.get(day);
    if (existing) {
      existing.requestsDelta += requestsDelta;
      existing.tokensDelta += tokensDelta;
    } else {
      this.dirtyGlobalDays.set(day, { day, requestsDelta, tokensDelta });
    }
  }

  private addDirtyTelemetry(
    userId: string,
    day: string,
    delta: {
      readonly requestsDelta: number;
      readonly promptTokensDelta: number;
      readonly completionTokensDelta: number;
      readonly failoversDodgedDelta: number;
      readonly usdSavedDelta: number;
    },
  ): void {
    const key = `${userId}:${day}`;
    const existing = this.dirtyTelemetryDays.get(key);
    if (existing) {
      existing.requestsDelta += delta.requestsDelta;
      existing.promptTokensDelta += delta.promptTokensDelta;
      existing.completionTokensDelta += delta.completionTokensDelta;
      existing.failoversDodgedDelta += delta.failoversDodgedDelta;
      existing.usdSavedDelta += delta.usdSavedDelta;
    } else {
      this.dirtyTelemetryDays.set(key, {
        userId,
        day,
        requestsDelta: delta.requestsDelta,
        promptTokensDelta: delta.promptTokensDelta,
        completionTokensDelta: delta.completionTokensDelta,
        failoversDodgedDelta: delta.failoversDodgedDelta,
        usdSavedDelta: delta.usdSavedDelta,
      });
    }
  }

  private addDirtyProviderCount(userId: string, day: string, provider: string, requestsDelta: number): void {
    const key = `${userId}:${day}:${provider}`;
    const existing = this.dirtyProviderKeys.get(key);
    if (existing) {
      existing.requestsDelta += requestsDelta;
    } else {
      this.dirtyProviderKeys.set(key, { userId, day, provider, requestsDelta });
    }
  }

  /**
   * Executes a synchronous SQLite batch atomically using Cloudflare DO `transactionSync`
   * when available, falling back to an explicit SQLite `SAVEPOINT` for local/test drivers.
   */
  private runAtomicSqlBatch<T>(fn: () => T): T {
    const storage = this.ctx?.storage as
      | { transactionSync?: <R>(callback: () => R) => R }
      | undefined;
    if (typeof storage?.transactionSync === 'function') {
      return storage.transactionSync(fn);
    }

    this.sql.exec('SAVEPOINT wireseal_quota_flush');
    try {
      const result = fn();
      this.sql.exec('RELEASE SAVEPOINT wireseal_quota_flush');
      return result;
    } catch (err) {
      try {
        this.sql.exec('ROLLBACK TO SAVEPOINT wireseal_quota_flush');
        this.sql.exec('RELEASE SAVEPOINT wireseal_quota_flush');
      } catch {
        // Ignore rollback errors if connection already aborted
      }
      throw err;
    }
  }

  /**
   * Flushes all RAM-buffered daily quota counters and telemetry deltas to SQLite atomically
   * in one batched transaction. Dirty maps are cleared ONLY after commit succeeds so mid-batch
   * failures never lose or double-count deltas, and `alarmScheduled` is safely reset in `finally`.
   * Returns the total number of SQLite upsert statements executed.
   */
  flushDirtyState(): number {
    if (!this.hasDirtyState()) {
      this.alarmScheduled = false;
      return 0;
    }

    this.ensureSchema();
    let writeCount = 0;

    try {
      writeCount = this.runAtomicSqlBatch(() => {
        let count = 0;

        for (const delta of this.dirtyUserDays.values()) {
          if (delta.requestsDelta === 0 && delta.tokensDelta === 0) continue;
          this.sql.exec(
            `INSERT INTO quota_user_day (user_id, day_bucket, requests, tokens)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(user_id, day_bucket) DO UPDATE SET
               requests = requests + excluded.requests,
               tokens = tokens + excluded.tokens`,
            delta.userId,
            delta.day,
            delta.requestsDelta,
            delta.tokensDelta,
          );
          count++;
        }

        for (const delta of this.dirtyGlobalDays.values()) {
          if (delta.requestsDelta === 0 && delta.tokensDelta === 0) continue;
          this.sql.exec(
            `INSERT INTO quota_global_day (day_bucket, requests, tokens)
             VALUES (?, ?, ?)
             ON CONFLICT(day_bucket) DO UPDATE SET
               requests = requests + excluded.requests,
               tokens = tokens + excluded.tokens`,
            delta.day,
            delta.requestsDelta,
            delta.tokensDelta,
          );
          count++;
        }

        for (const delta of this.dirtyTelemetryDays.values()) {
          if (
            delta.requestsDelta === 0 &&
            delta.promptTokensDelta === 0 &&
            delta.completionTokensDelta === 0 &&
            delta.failoversDodgedDelta === 0 &&
            delta.usdSavedDelta === 0
          ) {
            continue;
          }
          this.sql.exec(
            `INSERT INTO user_daily_telemetry (
               user_id, day_bucket, requests_today, prompt_tokens_today,
               completion_tokens_today, failovers_dodged_today, estimated_usd_saved_today
             ) VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id, day_bucket) DO UPDATE SET
               requests_today = requests_today + excluded.requests_today,
               prompt_tokens_today = prompt_tokens_today + excluded.prompt_tokens_today,
               completion_tokens_today = completion_tokens_today + excluded.completion_tokens_today,
               failovers_dodged_today = failovers_dodged_today + excluded.failovers_dodged_today,
               estimated_usd_saved_today = estimated_usd_saved_today + excluded.estimated_usd_saved_today`,
            delta.userId,
            delta.day,
            delta.requestsDelta,
            delta.promptTokensDelta,
            delta.completionTokensDelta,
            delta.failoversDodgedDelta,
            delta.usdSavedDelta,
          );
          count++;
        }

        for (const delta of this.dirtyProviderKeys.values()) {
          if (delta.requestsDelta === 0) continue;
          this.sql.exec(
            `INSERT INTO user_daily_provider_counts (user_id, day_bucket, provider, requests)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(user_id, day_bucket, provider) DO UPDATE SET
               requests = requests + excluded.requests`,
            delta.userId,
            delta.day,
            delta.provider,
            delta.requestsDelta,
          );
          count++;
        }

        return count;
      });

      // Clear dirty trackers ONLY after the atomic SQLite batch commits cleanly
      this.dirtyUserDays.clear();
      this.dirtyGlobalDays.clear();
      this.dirtyTelemetryDays.clear();
      this.dirtyProviderKeys.clear();
      return writeCount;
    } finally {
      this.alarmScheduled = false;
      if (this.hasDirtyState()) {
        this.scheduleFlushAlarmIfNeeded(true);
      }
    }
  }

  override async alarm(): Promise<void> {
    this.flushDirtyState();
  }

  private ensureSchema(): void {
    if (this.schemaReady) return;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS quota_leases (
        lease_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        quota_source TEXT NOT NULL,
        estimated_tokens INTEGER NOT NULL,
        day_bucket TEXT NOT NULL,
        minute_bucket INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL,
        expires_at_ms INTEGER NOT NULL
      )
    `);
    this.sql.exec(`
      CREATE INDEX IF NOT EXISTS idx_quota_leases_expires ON quota_leases (expires_at_ms)
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS quota_user_minute (
        user_id TEXT NOT NULL,
        minute_bucket INTEGER NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, minute_bucket)
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS quota_user_day (
        user_id TEXT NOT NULL,
        day_bucket TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        tokens INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, day_bucket)
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS quota_global_day (
        day_bucket TEXT PRIMARY KEY,
        requests INTEGER NOT NULL DEFAULT 0,
        tokens INTEGER NOT NULL DEFAULT 0
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS user_daily_telemetry (
        user_id TEXT NOT NULL,
        day_bucket TEXT NOT NULL,
        requests_today INTEGER NOT NULL DEFAULT 0,
        prompt_tokens_today INTEGER NOT NULL DEFAULT 0,
        completion_tokens_today INTEGER NOT NULL DEFAULT 0,
        failovers_dodged_today INTEGER NOT NULL DEFAULT 0,
        estimated_usd_saved_today REAL NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, day_bucket)
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS user_daily_provider_counts (
        user_id TEXT NOT NULL,
        day_bucket TEXT NOT NULL,
        provider TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, day_bucket, provider)
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS provider_key_cooldowns (
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        key_label TEXT NOT NULL,
        reason TEXT NOT NULL,
        cooldown_until_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        PRIMARY KEY (user_id, provider, key_label)
      )
    `);
    this.schemaReady = true;
  }

  async acquire(input: AcquireQuotaInput): Promise<AcquireQuotaResult> {
    this.ensureSchema();

    const nowMs = input.nowMs ?? Date.now();
    const ttlMs = Math.max(1_000, Math.min(300_000, Math.round(input.ttlMs ?? DEFAULT_LEASE_TTL_MS)));
    const estimatedTokens = Math.max(0, Math.round(input.estimatedTokens));
    const quotaSource: QuotaSource = input.quotaSource ?? 'sandbox';
    const day = utcDayBucket(nowMs);
    const minute = minuteBucket(nowMs);
    const limits = resolveLimits(this.env, quotaSource, input.limits);

    // 1. Prune expired short-lived leases & stale 1-minute buckets strictly in DO RAM (0 SQLite ops!)
    for (const [id, lease] of this.inMemLeases.entries()) {
      if (lease.expiresAtMs <= nowMs) {
        this.inMemLeases.delete(id);
      }
    }
    if (minute !== this.lastPrunedMinute) {
      this.lastPrunedMinute = minute;
      for (const [minKey, entry] of this.inMemMinuteReq.entries()) {
        if (entry.minute < minute - 5) {
          this.inMemMinuteReq.delete(minKey);
        }
      }
    }

    // 2. Read RPM from RAM + lazily hydrate daily counters once per (userId, day) / day
    const minKey = `${input.userId}:${minute}`;
    const userRpmUsed = this.inMemMinuteReq.get(minKey)?.count ?? 0;

    let userReservedTokens = 0;
    let globalReservedTokens = 0;
    if (limits.enforceDailyUserCaps || quotaSource === 'sandbox') {
      for (const lease of this.inMemLeases.values()) {
        if (lease.dayBucket !== day) continue;
        if (lease.userId === input.userId) userReservedTokens += lease.estimatedTokens;
        if (lease.quotaSource === 'sandbox') globalReservedTokens += lease.estimatedTokens;
      }
    }

    const userDayState = this.getOrHydrateUserDay(input.userId, day);
    const userRpdUsed = limits.enforceDailyUserCaps ? userDayState.requests : 0;
    const userDayTokensCommitted = limits.enforceDailyUserCaps ? userDayState.tokens : 0;

    let globalDayState: CachedGlobalDayCounter | null = null;
    let globalRpdUsed = 0;
    let globalTokensCommitted = 0;
    if (quotaSource === 'sandbox') {
      globalDayState = this.getOrHydrateGlobalDay(day);
      globalRpdUsed = globalDayState.requests;
      globalTokensCommitted = globalDayState.tokens;
    }

    const remainingBefore: QuotaRemainingSnapshot = {
      rpm: Math.max(0, limits.rpm - userRpmUsed),
      rpd: limits.enforceDailyUserCaps
        ? Math.max(0, limits.rpd - userRpdUsed)
        : Number.MAX_SAFE_INTEGER,
      tpd: limits.enforceDailyUserCaps
        ? Math.max(0, limits.tpd - (userDayTokensCommitted + userReservedTokens))
        : Number.MAX_SAFE_INTEGER,
      globalRpd: Math.max(0, limits.globalDailyRequests - globalRpdUsed),
      globalTpd: Math.max(
        0,
        limits.globalDailyTokens - (globalTokensCommitted + globalReservedTokens),
      ),
    };

    // 3. Enforce per-user RPM (anti-abuse burst cap)
    if (userRpmUsed + 1 > limits.rpm) {
      return {
        allowed: false,
        reason: 'user_rpm_exceeded',
        retryAfterSeconds: secondsUntilNextMinute(nowMs),
        remaining: remainingBefore,
      };
    }

    // 4. Enforce per-user RPD / TPD ONLY when daily caps apply (sandbox / explicit overrides)
    if (limits.enforceDailyUserCaps) {
      if (userRpdUsed + 1 > limits.rpd) {
        return {
          allowed: false,
          reason: 'user_rpd_exceeded',
          retryAfterSeconds: secondsUntilNextUtcDay(nowMs),
          remaining: remainingBefore,
        };
      }

      if (userDayTokensCommitted + userReservedTokens + estimatedTokens > limits.tpd) {
        return {
          allowed: false,
          reason: 'user_tpd_exceeded',
          retryAfterSeconds: secondsUntilNextUtcDay(nowMs),
          remaining: remainingBefore,
        };
      }
    }

    // 5. Enforce global hard-capped sandbox pool budget
    if (quotaSource === 'sandbox') {
      if (globalRpdUsed + 1 > limits.globalDailyRequests) {
        return {
          allowed: false,
          reason: 'global_rpd_exceeded',
          retryAfterSeconds: secondsUntilNextUtcDay(nowMs),
          remaining: remainingBefore,
        };
      }
      if (globalTokensCommitted + globalReservedTokens + estimatedTokens > limits.globalDailyTokens) {
        return {
          allowed: false,
          reason: 'global_tpd_exceeded',
          retryAfterSeconds: secondsUntilNextUtcDay(nowMs),
          remaining: remainingBefore,
        };
      }
    }

    // 6. Commit lease & increment counters in DO RAM (0 SQLite writes; flushed by 30s alarm)
    const leaseId = generateLeaseId();
    const expiresAtMs = nowMs + ttlMs;

    this.inMemLeases.set(leaseId, {
      leaseId,
      userId: input.userId,
      quotaSource,
      estimatedTokens,
      dayBucket: day,
      expiresAtMs,
    });

    const existingMin = this.inMemMinuteReq.get(minKey);
    if (existingMin) {
      existingMin.count += 1;
    } else {
      this.inMemMinuteReq.set(minKey, { minute, count: 1 });
    }

    const wasClean = !this.hasDirtyState();
    userDayState.requests += 1;
    this.addDirtyUserDay(input.userId, day, 1, 0);

    if (quotaSource === 'sandbox' && globalDayState) {
      globalDayState.requests += 1;
      this.addDirtyGlobalDay(day, 1, 0);
    }

    this.scheduleFlushAlarmIfNeeded(wasClean);

    return {
      allowed: true,
      leaseId,
      expiresAtMs,
      remaining: {
        rpm: Math.max(0, limits.rpm - (userRpmUsed + 1)),
        rpd: limits.enforceDailyUserCaps
          ? Math.max(0, limits.rpd - (userRpdUsed + 1))
          : Number.MAX_SAFE_INTEGER,
        tpd: limits.enforceDailyUserCaps
          ? Math.max(0, limits.tpd - (userDayTokensCommitted + userReservedTokens + estimatedTokens))
          : Number.MAX_SAFE_INTEGER,
        globalRpd:
          quotaSource === 'sandbox'
            ? Math.max(0, limits.globalDailyRequests - (globalRpdUsed + 1))
            : remainingBefore.globalRpd,
        globalTpd:
          quotaSource === 'sandbox'
            ? Math.max(
                0,
                limits.globalDailyTokens -
                  (globalTokensCommitted + globalReservedTokens + estimatedTokens),
              )
            : remainingBefore.globalTpd,
      },
    };
  }

  async release(input: ReleaseQuotaInput): Promise<ReleaseQuotaResult> {
    this.ensureSchema();

    const actualTokens = Math.max(0, Math.round(input.actualTokens));
    const lease = this.inMemLeases.get(input.leaseId);
    if (!lease) {
      // Reconcile tokens even when long-running (>60s) streams outlive their in-memory lease TTL
      if (input.userId && actualTokens > 0) {
        const dayBucket = utcDayBucket(input.nowMs ?? Date.now());
        const userDayState = this.getOrHydrateUserDay(input.userId, dayBucket);
        const wasClean = !this.hasDirtyState();
        userDayState.tokens += actualTokens;
        this.addDirtyUserDay(input.userId, dayBucket, 0, actualTokens);
        this.scheduleFlushAlarmIfNeeded(wasClean);
        return {
          released: false,
          reconciledTokens: actualTokens,
          userDayTokens: userDayState.tokens,
          globalDayTokens: 0,
        };
      }
      return {
        released: false,
        reconciledTokens: 0,
        userDayTokens: 0,
        globalDayTokens: 0,
      };
    }

    this.inMemLeases.delete(input.leaseId);

    const userDayState = this.getOrHydrateUserDay(lease.userId, lease.dayBucket);
    const wasClean = !this.hasDirtyState();

    if (actualTokens > 0) {
      userDayState.tokens += actualTokens;
      this.addDirtyUserDay(lease.userId, lease.dayBucket, 0, actualTokens);
    }

    let globalDayTokens = 0;
    if (lease.quotaSource === 'sandbox') {
      const globalDayState = this.getOrHydrateGlobalDay(lease.dayBucket);
      if (actualTokens > 0) {
        globalDayState.tokens += actualTokens;
        this.addDirtyGlobalDay(lease.dayBucket, 0, actualTokens);
      }
      globalDayTokens = globalDayState.tokens;
    }

    if (actualTokens > 0) {
      this.scheduleFlushAlarmIfNeeded(wasClean);
    }

    return {
      released: true,
      reconciledTokens: actualTokens,
      userDayTokens: userDayState.tokens,
      globalDayTokens,
    };
  }

  /**
   * Coalesced pre-upstream RPC: acquires a TTL quota lease AND fetches active provider
   * 429 cooldowns in a single Durable Object invocation (2 -> 1 DO RPC).
   */
  async acquireWithCooldowns(input: AcquireQuotaInput): Promise<AcquireWithCooldownsResult> {
    const lease = await this.acquire(input);
    if (!lease.allowed) {
      return { lease, activeCooldowns: [] };
    }
    const activeCooldowns = await this.getActiveCooldowns({
      userId: input.userId,
      nowMs: input.nowMs,
    });
    return { lease, activeCooldowns };
  }

  /**
   * Coalesced post-upstream RPC: releases the quota lease AND records completed-call daily
   * telemetry in a single Durable Object invocation (2 -> 1 DO RPC).
   */
  async releaseAndRecordCall(
    input: ReleaseAndRecordCallInput,
  ): Promise<ReleaseAndRecordCallResult> {
    const release = await this.release({
      userId: input.userId,
      leaseId: input.leaseId,
      actualTokens: input.actualTokens,
      nowMs: input.nowMs,
    });
    const telemetry = await this.recordCompletedCall({
      userId: input.userId,
      modelId: input.modelId,
      provider: input.provider,
      promptTokens: input.promptTokens,
      completionTokens: input.completionTokens,
      failoversDodged: input.failoversDodged,
      nowMs: input.nowMs,
    });
    return { release, telemetry };
  }

  async setCooldown(input: SetCooldownInput): Promise<CooldownRecord> {
    this.ensureSchema();
    const nowMs = input.nowMs ?? Date.now();
    const keyLabel = input.keyLabel?.trim() || 'primary';
    const reason = input.reason?.trim() || 'upstream_429';
    const clampedSeconds = clampCooldownSeconds(input.durationSeconds, reason);
    const cooldownUntilMs = nowMs + clampedSeconds * 1000;

    const userMap = this.getOrHydrateUserCooldowns(input.userId);
    let hadExpired = false;
    for (const [k, item] of userMap.entries()) {
      if (item.cooldownUntilMs <= nowMs) {
        userMap.delete(k);
        hadExpired = true;
      }
    }
    if (hadExpired) {
      this.sql.exec(
        'DELETE FROM provider_key_cooldowns WHERE user_id = ? AND cooldown_until_ms <= ?',
        input.userId,
        nowMs,
      );
    }

    const cacheKey = `${input.provider}:${keyLabel}`;
    const existing = userMap.get(cacheKey);
    const keepExisting =
      existing !== undefined &&
      existing.cooldownUntilMs > nowMs &&
      existing.cooldownUntilMs > cooldownUntilMs;

    const effectiveUntilMs = keepExisting ? existing.cooldownUntilMs : cooldownUntilMs;
    const effectiveReason = keepExisting ? existing.reason : reason;
    const effectiveUpdatedAtMs = keepExisting ? existing.updatedAtMs : nowMs;

    this.sql.exec(
      `INSERT INTO provider_key_cooldowns (
         user_id, provider, key_label, reason, cooldown_until_ms, updated_at_ms
       ) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, provider, key_label) DO UPDATE SET
         reason = CASE
           WHEN provider_key_cooldowns.cooldown_until_ms > excluded.cooldown_until_ms
             THEN provider_key_cooldowns.reason
           ELSE excluded.reason
         END,
         cooldown_until_ms = MAX(provider_key_cooldowns.cooldown_until_ms, excluded.cooldown_until_ms),
         updated_at_ms = CASE
           WHEN provider_key_cooldowns.cooldown_until_ms > excluded.cooldown_until_ms
             THEN provider_key_cooldowns.updated_at_ms
           ELSE excluded.updated_at_ms
         END`,
      input.userId,
      input.provider,
      keyLabel,
      reason,
      cooldownUntilMs,
      nowMs,
    );

    userMap.set(cacheKey, {
      provider: input.provider,
      keyLabel,
      reason: effectiveReason,
      cooldownUntilMs: effectiveUntilMs,
      updatedAtMs: effectiveUpdatedAtMs,
    });

    return {
      provider: input.provider,
      keyLabel,
      reason: effectiveReason,
      cooldownUntilMs: effectiveUntilMs,
      remainingSeconds: Math.max(1, Math.ceil((effectiveUntilMs - nowMs) / 1000)),
    };
  }

  async clearCooldown(input: ClearCooldownInput): Promise<ClearCooldownResult> {
    this.ensureSchema();
    const trimmedLabel = input.keyLabel?.trim() || null;
    const userMap = this.getOrHydrateUserCooldowns(input.userId);

    let clearedCount = 0;
    if (trimmedLabel) {
      const cacheKey = `${input.provider}:${trimmedLabel}`;
      if (userMap.delete(cacheKey)) {
        clearedCount = 1;
        this.sql.exec(
          `DELETE FROM provider_key_cooldowns
           WHERE user_id = ? AND provider = ? AND key_label = ?`,
          input.userId,
          input.provider,
          trimmedLabel,
        );
      }
    } else {
      for (const [k, item] of userMap.entries()) {
        if (item.provider === input.provider) {
          userMap.delete(k);
          clearedCount++;
        }
      }
      if (clearedCount > 0) {
        this.sql.exec(
          `DELETE FROM provider_key_cooldowns
           WHERE user_id = ? AND provider = ?`,
          input.userId,
          input.provider,
        );
      }
    }

    return {
      cleared: clearedCount > 0,
      provider: input.provider,
      keyLabel: trimmedLabel,
      clearedCount,
    };
  }

  async getActiveCooldowns(input: GetCooldownsInput): Promise<CooldownRecord[]> {
    this.ensureSchema();
    const nowMs = input.nowMs ?? Date.now();
    const userMap = this.getOrHydrateUserCooldowns(input.userId);

    const expiredKeys: string[] = [];
    const active: CooldownRecord[] = [];
    for (const [k, item] of userMap.entries()) {
      if (item.cooldownUntilMs <= nowMs) {
        expiredKeys.push(k);
      } else {
        active.push({
          provider: item.provider,
          keyLabel: item.keyLabel,
          reason: item.reason,
          cooldownUntilMs: item.cooldownUntilMs,
          remainingSeconds: Math.max(1, Math.ceil((item.cooldownUntilMs - nowMs) / 1000)),
        });
      }
    }

    // ONLY write SQLite DELETE when an expired cooldown row actually exists in the cached map!
    if (expiredKeys.length > 0) {
      for (const k of expiredKeys) {
        userMap.delete(k);
      }
      this.sql.exec(
        'DELETE FROM provider_key_cooldowns WHERE user_id = ? AND cooldown_until_ms <= ?',
        input.userId,
        nowMs,
      );
    }

    active.sort((a, b) => a.cooldownUntilMs - b.cooldownUntilMs);
    return active;
  }

  async recordCompletedCall(input: RecordCompletedCallInput): Promise<UserDailyTelemetry> {
    this.ensureSchema();
    const nowMs = input.nowMs ?? Date.now();
    const day = utcDayBucket(nowMs);
    const promptTokens = Math.max(0, Math.round(input.promptTokens));
    const completionTokens = Math.max(0, Math.round(input.completionTokens));
    const failoversDodged = Math.max(0, Math.round(input.failoversDodged ?? 0));
    const usdSaved = estimateListPriceSavingsUsd(input.modelId, promptTokens, completionTokens);

    const state = this.getOrHydrateTelemetry(input.userId, day);
    const wasClean = !this.hasDirtyState();

    state.requestsToday += 1;
    state.promptTokensToday += promptTokens;
    state.completionTokensToday += completionTokens;
    state.failoversDodgedToday += failoversDodged;
    state.estimatedUsdSavedToday += usdSaved;
    state.byProvider[input.provider] = (state.byProvider[input.provider] ?? 0) + 1;

    this.addDirtyTelemetry(input.userId, day, {
      requestsDelta: 1,
      promptTokensDelta: promptTokens,
      completionTokensDelta: completionTokens,
      failoversDodgedDelta: failoversDodged,
      usdSavedDelta: usdSaved,
    });
    this.addDirtyProviderCount(input.userId, day, input.provider, 1);
    this.scheduleFlushAlarmIfNeeded(wasClean);

    return this.getDailyTelemetry({ userId: input.userId, day, nowMs });
  }

  async recordFailover(input: RecordFailoverInput): Promise<UserDailyTelemetry> {
    this.ensureSchema();
    const nowMs = input.nowMs ?? Date.now();
    const day = utcDayBucket(nowMs);
    const count = Math.max(1, Math.round(input.count ?? 1));

    const state = this.getOrHydrateTelemetry(input.userId, day);
    const wasClean = !this.hasDirtyState();

    state.failoversDodgedToday += count;
    this.addDirtyTelemetry(input.userId, day, {
      requestsDelta: 0,
      promptTokensDelta: 0,
      completionTokensDelta: 0,
      failoversDodgedDelta: count,
      usdSavedDelta: 0,
    });
    this.scheduleFlushAlarmIfNeeded(wasClean);

    return this.getDailyTelemetry({ userId: input.userId, day, nowMs });
  }

  async getDailyTelemetry(input: GetDailyTelemetryInput): Promise<UserDailyTelemetry> {
    this.ensureSchema();
    const nowMs = input.nowMs ?? Date.now();
    const day = normalizeDayBucket(input.day, nowMs);

    const state = this.getOrHydrateTelemetry(input.userId, day);
    const activeCooldowns = await this.getActiveCooldowns({ userId: input.userId, nowMs });

    return {
      userId: input.userId,
      day,
      requestsToday: state.requestsToday,
      promptTokensToday: state.promptTokensToday,
      completionTokensToday: state.completionTokensToday,
      failoversDodgedToday: state.failoversDodgedToday,
      estimatedUsdSavedToday: Number(state.estimatedUsdSavedToday.toFixed(6)),
      byProvider: { ...state.byProvider },
      activeCooldowns,
    };
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/acquire') {
      const payload = (await request.json()) as AcquireQuotaInput;
      return Response.json(await this.acquire(payload));
    }
    if (request.method === 'POST' && url.pathname === '/acquire-with-cooldowns') {
      const payload = (await request.json()) as AcquireQuotaInput;
      return Response.json(await this.acquireWithCooldowns(payload));
    }
    if (request.method === 'POST' && url.pathname === '/release') {
      const payload = (await request.json()) as ReleaseQuotaInput;
      return Response.json(await this.release(payload));
    }
    if (request.method === 'POST' && url.pathname === '/release-and-record') {
      const payload = (await request.json()) as ReleaseAndRecordCallInput;
      return Response.json(await this.releaseAndRecordCall(payload));
    }
    if (request.method === 'POST' && url.pathname === '/cooldown/set') {
      const payload = (await request.json()) as SetCooldownInput;
      return Response.json(await this.setCooldown(payload));
    }
    if (request.method === 'POST' && url.pathname === '/cooldown/clear') {
      const payload = (await request.json()) as ClearCooldownInput;
      return Response.json(await this.clearCooldown(payload));
    }
    if (request.method === 'POST' && url.pathname === '/cooldown/list') {
      const payload = (await request.json()) as GetCooldownsInput;
      return Response.json(await this.getActiveCooldowns(payload));
    }
    if (request.method === 'POST' && url.pathname === '/telemetry/record') {
      const payload = (await request.json()) as RecordCompletedCallInput;
      return Response.json(await this.recordCompletedCall(payload));
    }
    if (request.method === 'POST' && url.pathname === '/telemetry/failover') {
      const payload = (await request.json()) as RecordFailoverInput;
      return Response.json(await this.recordFailover(payload));
    }
    if (request.method === 'POST' && url.pathname === '/telemetry/get') {
      const payload = (await request.json()) as GetDailyTelemetryInput;
      return Response.json(await this.getDailyTelemetry(payload));
    }
    if (request.method === 'POST' && url.pathname === '/flush') {
      const flushedRows = this.flushDirtyState();
      return Response.json({ ok: true, flushedRows });
    }
    if (request.method === 'GET' && url.pathname === '/health') {
      return Response.json({ ok: true, coordinator: 'QuotaCoordinatorDO' });
    }
    return Response.json({ error: 'Not Found' }, { status: 404 });
  }
}

interface InMemoryLease {
  readonly leaseId: string;
  readonly userId: string;
  readonly quotaSource: QuotaSource;
  readonly estimatedTokens: number;
  readonly dayBucket: string;
  readonly expiresAtMs: number;
}

interface InMemoryDailyTelemetry {
  requestsToday: number;
  promptTokensToday: number;
  completionTokensToday: number;
  failoversDodgedToday: number;
  estimatedUsdSavedToday: number;
  byProvider: Record<string, number>;
}

interface InMemoryCooldown {
  readonly userId: string;
  readonly provider: string;
  readonly keyLabel: string;
  readonly reason: string;
  readonly cooldownUntilMs: number;
}

/**
 * Graceful fallback TTL-lease limiter + telemetry + cooldown store used when `QUOTA_DO` binding is absent.
 */
export class FallbackInMemoryQuotaLimiter {
  private readonly leases = new Map<string, InMemoryLease>();
  private readonly userMinuteReq = new Map<string, number>();
  private readonly userDayReq = new Map<string, number>();
  private readonly userDayTokens = new Map<string, number>();
  private readonly globalDayReq = new Map<string, number>();
  private readonly globalDayTokens = new Map<string, number>();
  private readonly dailyTelemetry = new Map<string, InMemoryDailyTelemetry>();
  private readonly cooldowns = new Map<string, InMemoryCooldown>();

  acquire(env: GatewayBindings, input: AcquireQuotaInput): AcquireQuotaResult {
    const nowMs = input.nowMs ?? Date.now();
    const ttlMs = Math.max(1_000, Math.min(300_000, Math.round(input.ttlMs ?? DEFAULT_LEASE_TTL_MS)));
    const estimatedTokens = Math.max(0, Math.round(input.estimatedTokens));
    const quotaSource: QuotaSource = input.quotaSource ?? 'sandbox';
    const day = utcDayBucket(nowMs);
    const minute = minuteBucket(nowMs);
    const limits = resolveLimits(env, quotaSource, input.limits);

    for (const [id, lease] of this.leases.entries()) {
      if (lease.expiresAtMs <= nowMs) {
        this.leases.delete(id);
      }
    }

    const minKey = `${input.userId}:${minute}`;
    const userDayKey = `${input.userId}:${day}`;
    const userRpmUsed = this.userMinuteReq.get(minKey) ?? 0;
    const userRpdUsed = this.userDayReq.get(userDayKey) ?? 0;
    const userCommitted = this.userDayTokens.get(userDayKey) ?? 0;
    const globalRpdUsed = this.globalDayReq.get(day) ?? 0;
    const globalCommitted = this.globalDayTokens.get(day) ?? 0;

    let userReserved = 0;
    let globalReserved = 0;
    for (const lease of this.leases.values()) {
      if (lease.dayBucket !== day) continue;
      if (lease.userId === input.userId) userReserved += lease.estimatedTokens;
      if (lease.quotaSource === 'sandbox') globalReserved += lease.estimatedTokens;
    }

    const remainingBefore: QuotaRemainingSnapshot = {
      rpm: Math.max(0, limits.rpm - userRpmUsed),
      rpd: limits.enforceDailyUserCaps
        ? Math.max(0, limits.rpd - userRpdUsed)
        : Number.MAX_SAFE_INTEGER,
      tpd: limits.enforceDailyUserCaps
        ? Math.max(0, limits.tpd - (userCommitted + userReserved))
        : Number.MAX_SAFE_INTEGER,
      globalRpd: Math.max(0, limits.globalDailyRequests - globalRpdUsed),
      globalTpd: Math.max(0, limits.globalDailyTokens - (globalCommitted + globalReserved)),
    };

    if (userRpmUsed + 1 > limits.rpm) {
      return {
        allowed: false,
        reason: 'user_rpm_exceeded',
        retryAfterSeconds: secondsUntilNextMinute(nowMs),
        remaining: remainingBefore,
      };
    }

    if (limits.enforceDailyUserCaps) {
      if (userRpdUsed + 1 > limits.rpd) {
        return {
          allowed: false,
          reason: 'user_rpd_exceeded',
          retryAfterSeconds: secondsUntilNextUtcDay(nowMs),
          remaining: remainingBefore,
        };
      }
      if (userCommitted + userReserved + estimatedTokens > limits.tpd) {
        return {
          allowed: false,
          reason: 'user_tpd_exceeded',
          retryAfterSeconds: secondsUntilNextUtcDay(nowMs),
          remaining: remainingBefore,
        };
      }
    }

    if (quotaSource === 'sandbox') {
      if (globalRpdUsed + 1 > limits.globalDailyRequests) {
        return {
          allowed: false,
          reason: 'global_rpd_exceeded',
          retryAfterSeconds: secondsUntilNextUtcDay(nowMs),
          remaining: remainingBefore,
        };
      }
      if (globalCommitted + globalReserved + estimatedTokens > limits.globalDailyTokens) {
        return {
          allowed: false,
          reason: 'global_tpd_exceeded',
          retryAfterSeconds: secondsUntilNextUtcDay(nowMs),
          remaining: remainingBefore,
        };
      }
    }

    const leaseId = generateLeaseId();
    const expiresAtMs = nowMs + ttlMs;
    this.leases.set(leaseId, {
      leaseId,
      userId: input.userId,
      quotaSource,
      estimatedTokens,
      dayBucket: day,
      expiresAtMs,
    });
    this.userMinuteReq.set(minKey, userRpmUsed + 1);
    this.userDayReq.set(userDayKey, userRpdUsed + 1);
    if (quotaSource === 'sandbox') {
      this.globalDayReq.set(day, globalRpdUsed + 1);
    }

    return {
      allowed: true,
      leaseId,
      expiresAtMs,
      remaining: {
        rpm: Math.max(0, limits.rpm - (userRpmUsed + 1)),
        rpd: limits.enforceDailyUserCaps
          ? Math.max(0, limits.rpd - (userRpdUsed + 1))
          : Number.MAX_SAFE_INTEGER,
        tpd: limits.enforceDailyUserCaps
          ? Math.max(0, limits.tpd - (userCommitted + userReserved + estimatedTokens))
          : Number.MAX_SAFE_INTEGER,
        globalRpd:
          quotaSource === 'sandbox'
            ? Math.max(0, limits.globalDailyRequests - (globalRpdUsed + 1))
            : remainingBefore.globalRpd,
        globalTpd:
          quotaSource === 'sandbox'
            ? Math.max(
                0,
                limits.globalDailyTokens - (globalCommitted + globalReserved + estimatedTokens),
              )
            : remainingBefore.globalTpd,
      },
    };
  }

  release(input: ReleaseQuotaInput): ReleaseQuotaResult {
    const lease = this.leases.get(input.leaseId);
    if (!lease) {
      return { released: false, reconciledTokens: 0, userDayTokens: 0, globalDayTokens: 0 };
    }
    this.leases.delete(input.leaseId);
    const actualTokens = Math.max(0, Math.round(input.actualTokens));
    const userDayKey = `${lease.userId}:${lease.dayBucket}`;
    const nextUser = (this.userDayTokens.get(userDayKey) ?? 0) + actualTokens;
    this.userDayTokens.set(userDayKey, nextUser);

    let nextGlobal = this.globalDayTokens.get(lease.dayBucket) ?? 0;
    if (lease.quotaSource === 'sandbox') {
      nextGlobal += actualTokens;
      this.globalDayTokens.set(lease.dayBucket, nextGlobal);
    }
    return {
      released: true,
      reconciledTokens: actualTokens,
      userDayTokens: nextUser,
      globalDayTokens: nextGlobal,
    };
  }

  acquireWithCooldowns(env: GatewayBindings, input: AcquireQuotaInput): AcquireWithCooldownsResult {
    const lease = this.acquire(env, input);
    if (!lease.allowed) {
      return { lease, activeCooldowns: [] };
    }
    return {
      lease,
      activeCooldowns: this.getActiveCooldowns({ userId: input.userId, nowMs: input.nowMs }),
    };
  }

  releaseAndRecordCall(input: ReleaseAndRecordCallInput): ReleaseAndRecordCallResult {
    const release = this.release({
      userId: input.userId,
      leaseId: input.leaseId,
      actualTokens: input.actualTokens,
      nowMs: input.nowMs,
    });
    const telemetry = this.recordCompletedCall({
      userId: input.userId,
      modelId: input.modelId,
      provider: input.provider,
      promptTokens: input.promptTokens,
      completionTokens: input.completionTokens,
      failoversDodged: input.failoversDodged,
      nowMs: input.nowMs,
    });
    return { release, telemetry };
  }

  setCooldown(input: SetCooldownInput): CooldownRecord {
    const nowMs = input.nowMs ?? Date.now();
    const keyLabel = input.keyLabel?.trim() || 'primary';
    const reason = input.reason?.trim() || 'upstream_429';
    const clampedSeconds = clampCooldownSeconds(input.durationSeconds, reason);
    const cooldownUntilMs = nowMs + clampedSeconds * 1000;
    const key = `${input.userId}:${input.provider}:${keyLabel}`;
    const existing = this.cooldowns.get(key);
    const keepExisting =
      existing !== undefined &&
      existing.cooldownUntilMs > nowMs &&
      existing.cooldownUntilMs > cooldownUntilMs;
    const effectiveUntilMs = keepExisting ? existing.cooldownUntilMs : cooldownUntilMs;
    const effectiveReason = keepExisting ? existing.reason : reason;
    this.cooldowns.set(key, {
      userId: input.userId,
      provider: input.provider,
      keyLabel,
      reason: effectiveReason,
      cooldownUntilMs: effectiveUntilMs,
    });
    return {
      provider: input.provider,
      keyLabel,
      reason: effectiveReason,
      cooldownUntilMs: effectiveUntilMs,
      remainingSeconds: Math.max(1, Math.ceil((effectiveUntilMs - nowMs) / 1000)),
    };
  }

  clearCooldown(input: ClearCooldownInput): ClearCooldownResult {
    const trimmedLabel = input.keyLabel?.trim() || null;
    let clearedCount = 0;
    if (trimmedLabel) {
      const key = `${input.userId}:${input.provider}:${trimmedLabel}`;
      if (this.cooldowns.delete(key)) {
        clearedCount = 1;
      }
    } else {
      for (const [key, item] of this.cooldowns.entries()) {
        if (item.userId === input.userId && item.provider === input.provider) {
          this.cooldowns.delete(key);
          clearedCount++;
        }
      }
    }
    return {
      cleared: clearedCount > 0,
      provider: input.provider,
      keyLabel: trimmedLabel,
      clearedCount,
    };
  }

  getActiveCooldowns(input: GetCooldownsInput): CooldownRecord[] {
    const nowMs = input.nowMs ?? Date.now();
    const active: CooldownRecord[] = [];
    for (const [key, item] of this.cooldowns.entries()) {
      if (item.cooldownUntilMs <= nowMs) {
        this.cooldowns.delete(key);
        continue;
      }
      if (item.userId === input.userId) {
        active.push({
          provider: item.provider,
          keyLabel: item.keyLabel,
          reason: item.reason,
          cooldownUntilMs: item.cooldownUntilMs,
          remainingSeconds: Math.max(1, Math.ceil((item.cooldownUntilMs - nowMs) / 1000)),
        });
      }
    }
    active.sort((a, b) => a.cooldownUntilMs - b.cooldownUntilMs);
    return active;
  }

  recordCompletedCall(input: RecordCompletedCallInput): UserDailyTelemetry {
    const nowMs = input.nowMs ?? Date.now();
    const day = utcDayBucket(nowMs);
    const key = `${input.userId}:${day}`;
    const existing = this.dailyTelemetry.get(key) ?? {
      requestsToday: 0,
      promptTokensToday: 0,
      completionTokensToday: 0,
      failoversDodgedToday: 0,
      estimatedUsdSavedToday: 0,
      byProvider: {},
    };
    const promptTokens = Math.max(0, Math.round(input.promptTokens));
    const completionTokens = Math.max(0, Math.round(input.completionTokens));
    const failoversDodged = Math.max(0, Math.round(input.failoversDodged ?? 0));
    const usdSaved = estimateListPriceSavingsUsd(input.modelId, promptTokens, completionTokens);

    existing.requestsToday += 1;
    existing.promptTokensToday += promptTokens;
    existing.completionTokensToday += completionTokens;
    existing.failoversDodgedToday += failoversDodged;
    existing.estimatedUsdSavedToday = Number((existing.estimatedUsdSavedToday + usdSaved).toFixed(6));
    existing.byProvider[input.provider] = (existing.byProvider[input.provider] ?? 0) + 1;
    this.dailyTelemetry.set(key, existing);

    return this.getDailyTelemetry({ userId: input.userId, day, nowMs });
  }

  recordFailover(input: RecordFailoverInput): UserDailyTelemetry {
    const nowMs = input.nowMs ?? Date.now();
    const day = utcDayBucket(nowMs);
    const key = `${input.userId}:${day}`;
    const existing = this.dailyTelemetry.get(key) ?? {
      requestsToday: 0,
      promptTokensToday: 0,
      completionTokensToday: 0,
      failoversDodgedToday: 0,
      estimatedUsdSavedToday: 0,
      byProvider: {},
    };
    existing.failoversDodgedToday += Math.max(1, Math.round(input.count ?? 1));
    this.dailyTelemetry.set(key, existing);
    return this.getDailyTelemetry({ userId: input.userId, day, nowMs });
  }

  getDailyTelemetry(input: GetDailyTelemetryInput): UserDailyTelemetry {
    const nowMs = input.nowMs ?? Date.now();
    const day = normalizeDayBucket(input.day, nowMs);
    const existing = this.dailyTelemetry.get(`${input.userId}:${day}`);
    return {
      userId: input.userId,
      day,
      requestsToday: existing?.requestsToday ?? 0,
      promptTokensToday: existing?.promptTokensToday ?? 0,
      completionTokensToday: existing?.completionTokensToday ?? 0,
      failoversDodgedToday: existing?.failoversDodgedToday ?? 0,
      estimatedUsdSavedToday: Number((existing?.estimatedUsdSavedToday ?? 0).toFixed(6)),
      byProvider: existing ? { ...existing.byProvider } : {},
      activeCooldowns: this.getActiveCooldowns({ userId: input.userId, nowMs }),
    };
  }

  reset(): void {
    this.leases.clear();
    this.userMinuteReq.clear();
    this.userDayReq.clear();
    this.userDayTokens.clear();
    this.globalDayReq.clear();
    this.globalDayTokens.clear();
    this.dailyTelemetry.clear();
    this.cooldowns.clear();
  }
}

const defaultFallbackLimiter = new FallbackInMemoryQuotaLimiter();

export function resetFallbackQuotaLimiterForTests(): void {
  defaultFallbackLimiter.reset();
}

function getShardedUserStub(env: GatewayBindings, userId: string) {
  if (!env.QUOTA_DO) return null;
  const shardKey = userId.trim() || 'anonymous';
  return env.QUOTA_DO.get(env.QUOTA_DO.idFromName(shardKey));
}

export async function acquireQuotaLease(
  env: GatewayBindings,
  input: AcquireQuotaInput,
): Promise<AcquireQuotaResult> {
  const stub = getShardedUserStub(env, input.userId);
  if (!stub) {
    return defaultFallbackLimiter.acquire(env, input);
  }
  if (typeof stub.acquire === 'function') {
    return (await stub.acquire(input)) as AcquireQuotaResult;
  }
  const response = await stub.fetch('https://quota-do/acquire', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return (await response.json()) as AcquireQuotaResult;
}

export async function acquireQuotaWithCooldowns(
  env: GatewayBindings,
  input: AcquireQuotaInput,
): Promise<AcquireWithCooldownsResult> {
  const stub = getShardedUserStub(env, input.userId);
  if (!stub) {
    return defaultFallbackLimiter.acquireWithCooldowns(env, input);
  }
  if (typeof stub.acquireWithCooldowns === 'function') {
    return (await stub.acquireWithCooldowns(input)) as AcquireWithCooldownsResult;
  }
  const response = await stub.fetch('https://quota-do/acquire-with-cooldowns', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (response.status === 404) {
    // Graceful backward compatibility for custom test stubs without /acquire-with-cooldowns
    const lease = await acquireQuotaLease(env, input);
    const activeCooldowns = lease.allowed
      ? await getActiveProviderCooldowns(env, { userId: input.userId, nowMs: input.nowMs })
      : [];
    return { lease, activeCooldowns };
  }
  return (await response.json()) as AcquireWithCooldownsResult;
}

export async function releaseQuotaAndRecordCall(
  env: GatewayBindings,
  input: ReleaseAndRecordCallInput,
): Promise<ReleaseAndRecordCallResult> {
  const stub = getShardedUserStub(env, input.userId);
  if (!stub) {
    return defaultFallbackLimiter.releaseAndRecordCall(input);
  }
  if (typeof stub.releaseAndRecordCall === 'function') {
    return (await stub.releaseAndRecordCall(input)) as ReleaseAndRecordCallResult;
  }
  const response = await stub.fetch('https://quota-do/release-and-record', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (response.status === 404) {
    const [release, telemetry] = await Promise.all([
      releaseQuotaLease(env, {
        userId: input.userId,
        leaseId: input.leaseId,
        actualTokens: input.actualTokens,
        nowMs: input.nowMs,
      }),
      recordUserCompletedCall(env, {
        userId: input.userId,
        modelId: input.modelId,
        provider: input.provider,
        promptTokens: input.promptTokens,
        completionTokens: input.completionTokens,
        failoversDodged: input.failoversDodged,
        nowMs: input.nowMs,
      }),
    ]);
    return { release, telemetry };
  }
  return (await response.json()) as ReleaseAndRecordCallResult;
}

export async function releaseQuotaLease(
  env: GatewayBindings,
  input: ReleaseQuotaInput,
): Promise<ReleaseQuotaResult> {
  const stub = getShardedUserStub(env, input.userId ?? 'global-quota-coordinator');
  if (!stub) {
    return defaultFallbackLimiter.release(input);
  }
  if (typeof stub.release === 'function') {
    return (await stub.release(input)) as ReleaseQuotaResult;
  }
  const response = await stub.fetch('https://quota-do/release', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return (await response.json()) as ReleaseQuotaResult;
}

export async function setProviderCooldown(
  env: GatewayBindings,
  input: SetCooldownInput,
): Promise<CooldownRecord> {
  const stub = getShardedUserStub(env, input.userId);
  if (!stub) {
    return defaultFallbackLimiter.setCooldown(input);
  }
  if (typeof stub.setCooldown === 'function') {
    return (await stub.setCooldown(input)) as CooldownRecord;
  }
  const response = await stub.fetch('https://quota-do/cooldown/set', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return (await response.json()) as CooldownRecord;
}

export async function clearProviderCooldown(
  env: GatewayBindings,
  input: ClearCooldownInput,
): Promise<ClearCooldownResult> {
  const stub = getShardedUserStub(env, input.userId);
  if (!stub) {
    return defaultFallbackLimiter.clearCooldown(input);
  }
  if (typeof stub.clearCooldown === 'function') {
    return (await stub.clearCooldown(input)) as ClearCooldownResult;
  }
  const response = await stub.fetch('https://quota-do/cooldown/clear', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return (await response.json()) as ClearCooldownResult;
}

export async function getActiveProviderCooldowns(
  env: GatewayBindings,
  input: GetCooldownsInput,
): Promise<CooldownRecord[]> {
  const stub = getShardedUserStub(env, input.userId);
  if (!stub) {
    return defaultFallbackLimiter.getActiveCooldowns(input);
  }
  if (typeof stub.getActiveCooldowns === 'function') {
    return (await stub.getActiveCooldowns(input)) as CooldownRecord[];
  }
  const response = await stub.fetch('https://quota-do/cooldown/list', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return (await response.json()) as CooldownRecord[];
}

export async function recordUserCompletedCall(
  env: GatewayBindings,
  input: RecordCompletedCallInput,
): Promise<UserDailyTelemetry> {
  const stub = getShardedUserStub(env, input.userId);
  if (!stub) {
    return defaultFallbackLimiter.recordCompletedCall(input);
  }
  if (typeof stub.recordCompletedCall === 'function') {
    return (await stub.recordCompletedCall(input)) as UserDailyTelemetry;
  }
  const response = await stub.fetch('https://quota-do/telemetry/record', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return (await response.json()) as UserDailyTelemetry;
}

export async function recordUserFailover(
  env: GatewayBindings,
  input: RecordFailoverInput,
): Promise<UserDailyTelemetry> {
  const stub = getShardedUserStub(env, input.userId);
  if (!stub) {
    return defaultFallbackLimiter.recordFailover(input);
  }
  if (typeof stub.recordFailover === 'function') {
    return (await stub.recordFailover(input)) as UserDailyTelemetry;
  }
  const response = await stub.fetch('https://quota-do/telemetry/failover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return (await response.json()) as UserDailyTelemetry;
}

export async function getUserDailyTelemetry(
  env: GatewayBindings,
  input: GetDailyTelemetryInput,
): Promise<UserDailyTelemetry> {
  const stub = getShardedUserStub(env, input.userId);
  if (!stub) {
    return defaultFallbackLimiter.getDailyTelemetry(input);
  }
  if (typeof stub.getDailyTelemetry === 'function') {
    return (await stub.getDailyTelemetry(input)) as UserDailyTelemetry;
  }
  const response = await stub.fetch('https://quota-do/telemetry/get', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return (await response.json()) as UserDailyTelemetry;
}
