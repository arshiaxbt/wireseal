// SPDX-License-Identifier: AGPL-3.0-only
import { DurableObject } from 'cloudflare:workers';
import {
  diagnosticErrorType,
  estimateListPriceSavingsUsd,
  PROVIDER_RATE_WINDOW_DEFAULTS,
  type ProviderRateLimitSnapshot,
  type ProviderRateWindowDefault,
  type QuotaSource,
} from '@wireseal/shared';
import { flushDurableApiKeyUsage } from './auth.js';
import { parsePositiveInt, type GatewayBindings } from '../env.js';

export {
  PROVIDER_RATE_WINDOW_DEFAULTS,
  type ProviderRateLimitSnapshot,
};

export const DEFAULT_LEASE_TTL_MS = 60_000;
export const DO_FLUSH_ALARM_INTERVAL_MS = 30_000;
export const TELEMETRY_RETENTION_DAYS = 35;
export const TELEMETRY_HOURLY_RETENTION_HOURS = 48;
export const RECENT_REQUEST_LOGS_LIMIT = 50;
export const TELEMETRY_CACHE_MAX_ENTRIES = 64;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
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
  readonly apiKeyId?: string;
  readonly modelId: string;
  readonly estimatedTokens: number;
  readonly ttlMs?: number;
  readonly quotaSource?: QuotaSource;
  readonly nowMs?: number;
  readonly limits?: QuotaLimitsOverride;
}

// Created at the gateway RPC boundary. Only retries of that invocation share this ID.
interface AcquireQuotaAttempt extends AcquireQuotaInput {
  readonly attemptId?: string;
}

export interface QuotaRemainingSnapshot {
  readonly rpm: number;
  readonly rpd: number;
  readonly tpd: number;
  readonly globalRpd: number;
  readonly globalTpd: number;
}

export interface QuotaRateLimitInfo {
  readonly limit: number;
  readonly remaining: number;
  readonly resetSeconds: number;
  readonly policy: string;
}

export function buildRateLimitHeadersFromInfo(
  info?: QuotaRateLimitInfo | null,
): Record<string, string> {
  if (!info) return {};
  return {
    'RateLimit-Policy': info.policy,
    'RateLimit-Limit': String(Math.max(0, Math.floor(info.limit))),
    'RateLimit-Remaining': String(Math.max(0, Math.floor(info.remaining))),
    'RateLimit-Reset': String(Math.max(1, Math.ceil(info.resetSeconds))),
  };
}

export type AcquireQuotaResult =
  | {
      readonly allowed: true;
      readonly leaseId: string;
      readonly expiresAtMs: number;
      readonly remaining: QuotaRemainingSnapshot;
      readonly rateLimit: QuotaRateLimitInfo;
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
      readonly rateLimit: QuotaRateLimitInfo;
    };

export interface ReleaseQuotaInput {
  readonly userId?: string;
  readonly apiKeyId?: string | null;
  readonly leaseId: string;
  readonly actualTokens: number;
  readonly upstreamRateLimit?: ProviderRateLimitSnapshot | null;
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

export interface ReleaseAndRecordCallInput extends RecordCompletedCallInput {
  readonly leaseId: string;
  readonly actualTokens: number;
}

export interface ReleaseAndRecordCallResult {
  readonly release: ReleaseQuotaResult;
  readonly telemetry?: UserDailyTelemetry;
}

export interface SetCooldownInput {
  readonly userId: string;
  readonly provider: string;
  readonly keyLabel?: string;
  readonly durationSeconds?: number;
  readonly reason?: string;
  readonly upstreamRateLimit?: ProviderRateLimitSnapshot | null;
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
  readonly provider?: string;
  readonly clearAll?: boolean;
  readonly keyLabel?: string;
}

export interface ClearCooldownResult {
  readonly cleared: boolean;
  readonly provider: string | null;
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
  /** V5.0 rich non-PII telemetry metadata */
  readonly apiKeyId?: string | null;
  readonly modelRequested?: string;
  readonly cachedTokens?: number;
  readonly cacheHit?: boolean;
  readonly status?: number;
  readonly isError?: boolean;
  readonly latencyMs?: number;
  readonly redactedCount?: number;
  readonly webSearchSources?: number;
  readonly receiptId?: string | null;
  readonly upstreamRateLimit?: ProviderRateLimitSnapshot | null;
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
  readonly days?: number;
  readonly nowMs?: number;
}

export interface DailyUsageSeriesPoint {
  readonly day: string;
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheHits: number;
  readonly errors: number;
  readonly failovers: number;
  readonly latencySumMs: number;
  readonly avgLatencyMs: number;
  readonly estimatedUsdSaved: number;
}

export interface HourlyUsagePoint {
  readonly hour: string;
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheHits: number;
  readonly errors: number;
  readonly failovers: number;
  readonly avgLatencyMs: number;
  readonly estimatedUsdSaved: number;
}

export interface ApiKeyUsageBreakdown {
  readonly apiKeyId: string;
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly errors: number;
  readonly failovers: number;
  readonly lastUsedAtMs: number;
}

export interface ModelUsageBreakdown {
  readonly modelId: string;
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheHits: number;
  readonly errors: number;
  readonly failovers: number;
  readonly latencySumMs: number;
  readonly avgLatencyMs: number;
}

export interface RecentRequestLogEntry {
  readonly timestampMs: number;
  readonly apiKeyId: string | null;
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly provider: string;
  readonly status: number;
  readonly latencyMs: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheHit: boolean;
  readonly failovers: number;
  readonly redactedCount: number;
  readonly webSearchSources: number;
  readonly receiptId: string | null;
}

export interface UsageWindowTotals {
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheHits: number;
  readonly errors: number;
  readonly failovers: number;
  readonly avgLatencyMs: number;
  readonly estimatedUsdSaved: number;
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
  readonly upstreamRateLimits: readonly ProviderRateLimitSnapshot[];
  /** V5.0 multi-day (7d / 30d) and V5.1 24h hourly usage, per-key/per-model breakdowns, and non-PII recent logs */
  readonly daysRequested: number;
  readonly dailySeries: readonly DailyUsageSeriesPoint[];
  readonly hourlySeries?: readonly HourlyUsagePoint[];
  readonly byApiKey: readonly ApiKeyUsageBreakdown[];
  readonly byModel: readonly ModelUsageBreakdown[];
  readonly recentLogs: readonly RecentRequestLogEntry[];
  readonly totalsInWindow: UsageWindowTotals;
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

function utcHourBucket(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 13);
}

function subtractHoursFromHourBucket(anchorHour: string, hoursBack: number): string {
  const anchorMs = Date.parse(`${anchorHour}:00:00.000Z`);
  if (!Number.isFinite(anchorMs)) {
    return anchorHour;
  }
  return new Date(anchorMs - hoursBack * HOUR_MS).toISOString().slice(0, 13);
}

function buildHourWindowAscending(anchorHour: string, hours: number): string[] {
  const out: string[] = [];
  for (let offset = hours - 1; offset >= 0; offset--) {
    out.push(subtractHoursFromHourBucket(anchorHour, offset));
  }
  return out;
}

/**
 * Validates a `YYYY-MM-DD` string as a genuine Gregorian UTC calendar date
 * (rejecting invalid dates such as `9999-99-99`, `2026-02-31`, and `0000-00-00`).
 */
export function parseStrictUtcDayBucket(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number.parseInt(match[1]!, 10);
  const month = Number.parseInt(match[2]!, 10);
  const date = Number.parseInt(match[3]!, 10);
  if (year < 1970 || month < 1 || month > 12 || date < 1 || date > 31) {
    return null;
  }
  const utcMs = Date.UTC(year, month - 1, date);
  if (!Number.isFinite(utcMs)) return null;
  const roundTripped = new Date(utcMs).toISOString().slice(0, 10);
  return roundTripped === trimmed ? trimmed : null;
}

export function normalizeDayBucket(day: string | undefined, nowMs: number): string {
  const today = utcDayBucket(nowMs);
  const parsed = parseStrictUtcDayBucket(day);
  if (!parsed) {
    return today;
  }
  const oldestAllowed = subtractDaysFromDayBucket(today, TELEMETRY_RETENTION_DAYS);
  if (parsed < oldestAllowed || parsed > today) {
    return today;
  }
  return parsed;
}

export function clampTelemetryDays(days?: number): number {
  if (days === undefined || !Number.isFinite(days)) {
    return 7;
  }
  return Math.max(1, Math.min(TELEMETRY_RETENTION_DAYS, Math.floor(days)));
}

function subtractDaysFromDayBucket(anchorDay: string, daysBack: number): string {
  const anchorMs = Date.parse(`${anchorDay}T00:00:00.000Z`);
  if (!Number.isFinite(anchorMs)) {
    return anchorDay;
  }
  return new Date(anchorMs - daysBack * DAY_MS).toISOString().slice(0, 10);
}

function buildDayWindowAscending(anchorDay: string, days: number): string[] {
  const out: string[] = [];
  for (let offset = days - 1; offset >= 0; offset--) {
    out.push(subtractDaysFromDayBucket(anchorDay, offset));
  }
  return out;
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

const CAPPED_LEASE_PREFIX = 'lease_cap_';

function generateLeaseId(capped = false): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return (capped ? CAPPED_LEASE_PREFIX : 'lease_') + hex;
}

// Handle a lost acknowledgement while this limiter is resident. This is a bounded
// replay window, with no extra SQLite write on the normal request path.
const RECENT_LEASE_LIMIT = 1024;
type LeaseStage = 'released' | 'recorded' | {
  // Counters have advanced in memory. A retry only needs to finish the key write.
  readonly userId: string;
  readonly apiKeyId: string;
  readonly day: string;
};

function rememberLease<T>(recent: Map<string, T>, id: string, value: T): void {
  recent.set(id, value);
  if (recent.size > RECENT_LEASE_LIMIT) recent.delete(recent.keys().next().value!);
}

interface CoordinatorLease extends InMemoryLease {
  retry?: { readonly id: string; readonly grant: Extract<AcquireQuotaResult, { allowed: true }> };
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

interface DirtyKeyDayDelta {
  readonly userId: string;
  readonly apiKeyId: string;
  readonly day: string;
  requestsDelta: number;
  tokensDelta: number;
  settled?: string[];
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

interface DirtyDailyUsageDelta {
  readonly day: string;
  readonly userId: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  cacheHits: number;
  errors: number;
  failovers: number;
  latencySumMs: number;
  estimatedUsdSaved: number;
}

interface DirtyHourlyUsageDelta {
  readonly hour: string;
  readonly userId: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  cacheHits: number;
  errors: number;
  failovers: number;
  latencySumMs: number;
  estimatedUsdSaved: number;
}

interface DirtyKeyUsageDelta {
  readonly day: string;
  readonly userId: string;
  readonly apiKeyId: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
  errors: number;
  failovers: number;
  lastUsedAtMs: number;
}

interface DirtyModelUsageDelta {
  readonly day: string;
  readonly userId: string;
  readonly modelId: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  cacheHits: number;
  errors: number;
  failovers: number;
  latencySumMs: number;
}

interface BufferedRecentRequestLog extends RecentRequestLogEntry {
  readonly userId: string;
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

interface DirtyRateLimitEntry {
  readonly userId: string;
  readonly snapshot: ProviderRateLimitSnapshot;
}

function normalizeRateLimitSnapshot(
  snapshot: ProviderRateLimitSnapshot | null | undefined,
  fallbackProvider: string,
  nowMs: number,
): ProviderRateLimitSnapshot | null {
  if (!snapshot) return null;
  const limitRequests =
    snapshot.limitRequests !== null && Number.isFinite(snapshot.limitRequests)
      ? Math.max(0, Math.round(snapshot.limitRequests))
      : null;
  const remainingRequests =
    snapshot.remainingRequests !== null && Number.isFinite(snapshot.remainingRequests)
      ? Math.max(0, Math.round(snapshot.remainingRequests))
      : null;
  const limitTokens =
    snapshot.limitTokens !== null && Number.isFinite(snapshot.limitTokens)
      ? Math.max(0, Math.round(snapshot.limitTokens))
      : null;
  const remainingTokens =
    snapshot.remainingTokens !== null && Number.isFinite(snapshot.remainingTokens)
      ? Math.max(0, Math.round(snapshot.remainingTokens))
      : null;
  if (
    limitRequests === null &&
    remainingRequests === null &&
    limitTokens === null &&
    remainingTokens === null
  ) {
    return null;
  }
  const provider = snapshot.provider?.trim() || fallbackProvider.trim();
  if (!provider) return null;
  const resetAtMs =
    snapshot.resetAtMs !== null && Number.isFinite(snapshot.resetAtMs)
      ? Math.round(snapshot.resetAtMs)
      : null;
  const observedAtMs = Math.round(
    Number.isFinite(snapshot.observedAtMs) ? snapshot.observedAtMs : nowMs,
  );
  return {
    provider,
    limitRequests,
    remainingRequests,
    limitTokens,
    remainingTokens,
    resetAtMs,
    observedAtMs,
  };
}

function isActiveRateLimitSnapshot(
  snapshot: ProviderRateLimitSnapshot,
  nowMs: number,
): boolean {
  if (nowMs - snapshot.observedAtMs > DAY_MS) {
    return false;
  }
  if (snapshot.resetAtMs !== null && snapshot.resetAtMs <= nowMs) {
    return false;
  }
  return true;
}

/**
 * Per-User Sharded SQLite-backed Durable Object implementing:
 * - RAM-only RPM and ordinary leases. Explicit key-day limits persist reservations and settlements.
 * - Lazily hydrated RAM daily counters + telemetry flushed in a single batched `alarm()` pass every 30s
 * - Cached `(provider, keyLabel)` `429`/`402` cooldown windows persisted immediately on rare error events
 */
export class QuotaCoordinatorDO extends DurableObject<GatewayBindings> {
  private schemaReady = false;
  private alarmScheduled = false;
  private lastPrunedMinute = -1;
  private lastPrunedRetentionDay: string | null = null;
  private lastPrunedHourlyRetentionHour: string | null = null;
  private latestEventTimestampMs = 0;

  private readonly inMemLeases = new Map<string, CoordinatorLease>();
  private readonly expiredLeases = new Map<string, InMemoryLease>();
  private readonly settlements = new Map<string, LeaseStage>();
  private readonly inMemMinuteReq = new Map<string, MinuteCounterEntry>();

  private readonly userDayCache = new Map<string, CachedUserDayCounter>();
  private readonly keyDayCache = new Map<string, CachedUserDayCounter>();
  private readonly dirtyUserDays = new Map<string, DirtyUserDayDelta>();
  private readonly dirtyKeyDays = new Map<string, DirtyKeyDayDelta>();

  private readonly globalDayCache = new Map<string, CachedGlobalDayCounter>();
  private readonly dirtyGlobalDays = new Map<string, DirtyGlobalDayDelta>();

  private readonly telemetryCache = new Map<string, InMemoryDailyTelemetry>();
  private readonly dirtyTelemetryDays = new Map<string, DirtyTelemetryDelta>();
  private readonly dirtyProviderKeys = new Map<string, DirtyProviderDelta>();

  private readonly dirtyDailyUsage = new Map<string, DirtyDailyUsageDelta>();
  private readonly dirtyHourlyUsage = new Map<string, DirtyHourlyUsageDelta>();
  private readonly dirtyKeyUsage = new Map<string, DirtyKeyUsageDelta>();
  private readonly dirtyModelUsage = new Map<string, DirtyModelUsageDelta>();
  private readonly pendingRecentLogs = new Map<string, BufferedRecentRequestLog[]>();

  private readonly providerRateLimits = new Map<string, ProviderRateLimitSnapshot>();
  private readonly hydratedRateLimitUsers = new Set<string>();
  private readonly dirtyRateLimits = new Map<string, DirtyRateLimitEntry>();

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
      this.dirtyKeyDays.size > 0 ||
      this.dirtyGlobalDays.size > 0 ||
      this.dirtyTelemetryDays.size > 0 ||
      this.dirtyProviderKeys.size > 0 ||
      this.dirtyDailyUsage.size > 0 ||
      this.dirtyHourlyUsage.size > 0 ||
      this.dirtyKeyUsage.size > 0 ||
      this.dirtyModelUsage.size > 0 ||
      this.pendingRecentLogs.size > 0 ||
      this.dirtyRateLimits.size > 0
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

  private getOrHydrateKeyDay(userId: string, apiKeyId: string, day: string): CachedUserDayCounter {
    const cacheKey = `${userId}:${apiKeyId}:${day}`;
    const cached = this.keyDayCache.get(cacheKey);
    if (cached) return cached;

    const quotaRows = this.sql
      .exec<{ requests: number; tokens: number }>(
        `SELECT requests, tokens
         FROM quota_key_day
         WHERE user_id = ? AND api_key_id = ? AND day_bucket = ?`,
        userId,
        apiKeyId,
        day,
      )
      .toArray();

    let baseRequests = 0;
    let baseTokens = 0;
    if (quotaRows.length > 0) {
      baseRequests = Number(quotaRows[0]?.requests ?? 0);
      baseTokens = Number(quotaRows[0]?.tokens ?? 0);
    } else {
      // Legacy upgrade fallback when migrating existing DOs before quota_key_day existed
      const legacyRows = this.sql
        .exec<{ requests: number; tokens: number }>(
          `SELECT requests, (prompt_tokens + completion_tokens) AS tokens
           FROM key_usage_metrics
           WHERE day = ? AND user_id = ? AND api_key_id = ?`,
          day,
          userId,
          apiKeyId,
        )
        .toArray();
      const dirtyKey = this.dirtyKeyUsage.get(`${userId}:${day}:${apiKeyId}`);
      baseRequests = Number(legacyRows[0]?.requests ?? 0) + (dirtyKey?.requests ?? 0);
      baseTokens =
        Number(legacyRows[0]?.tokens ?? 0) +
        (dirtyKey ? dirtyKey.promptTokens + dirtyKey.completionTokens : 0);
      if (baseRequests > 0 || baseTokens > 0) {
        // Seed quota_key_day immediately so subsequent delta upserts & hibernate/wake cycles preserve legacy counts
        this.sql.exec(
          `INSERT OR IGNORE INTO quota_key_day (user_id, api_key_id, day_bucket, requests, tokens)
           VALUES (?, ?, ?, ?, ?)`,
          userId,
          apiKeyId,
          day,
          baseRequests,
          baseTokens,
        );
      }
    }

    const dirtyKeyDay = this.dirtyKeyDays.get(cacheKey);
    const state: CachedUserDayCounter = {
      requests: baseRequests + (dirtyKeyDay?.requestsDelta ?? 0),
      tokens: baseTokens + (dirtyKeyDay?.tokensDelta ?? 0),
    };
    this.keyDayCache.set(cacheKey, state);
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
    if (cached) {
      // Refresh LRU ordering on hit
      this.telemetryCache.delete(key);
      this.telemetryCache.set(key, cached);
      return cached;
    }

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
    const dirtyTel = this.dirtyTelemetryDays.get(key);
    for (const dirtyProv of this.dirtyProviderKeys.values()) {
      if (dirtyProv.userId === userId && dirtyProv.day === day && dirtyProv.requestsDelta !== 0) {
        byProvider[dirtyProv.provider] =
          (byProvider[dirtyProv.provider] ?? 0) + dirtyProv.requestsDelta;
      }
    }

    const state: InMemoryDailyTelemetry = {
      requestsToday: Number(row?.requests_today ?? 0) + (dirtyTel?.requestsDelta ?? 0),
      promptTokensToday:
        Number(row?.prompt_tokens_today ?? 0) + (dirtyTel?.promptTokensDelta ?? 0),
      completionTokensToday:
        Number(row?.completion_tokens_today ?? 0) + (dirtyTel?.completionTokensDelta ?? 0),
      failoversDodgedToday:
        Number(row?.failovers_dodged_today ?? 0) + (dirtyTel?.failoversDodgedDelta ?? 0),
      estimatedUsdSavedToday:
        Number(row?.estimated_usd_saved_today ?? 0) + (dirtyTel?.usdSavedDelta ?? 0),
      byProvider,
    };

    while (this.telemetryCache.size >= TELEMETRY_CACHE_MAX_ENTRIES) {
      let evictedKey: string | undefined;
      for (const candidateKey of this.telemetryCache.keys()) {
        if (!this.dirtyTelemetryDays.has(candidateKey)) {
          evictedKey = candidateKey;
          break;
        }
      }
      if (evictedKey === undefined) {
        evictedKey = this.telemetryCache.keys().next().value;
      }
      if (evictedKey === undefined) break;
      this.telemetryCache.delete(evictedKey);
    }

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

  private hydrateUserRateLimitsIfNeeded(userId: string): void {
    if (this.hydratedRateLimitUsers.has(userId)) return;

    const rows = this.sql
      .exec<{
        provider: string;
        limit_requests: number | null;
        remaining_requests: number | null;
        limit_tokens: number | null;
        remaining_tokens: number | null;
        reset_at_ms: number | null;
        observed_at_ms: number;
      }>(
        `SELECT provider, limit_requests, remaining_requests,
                limit_tokens, remaining_tokens, reset_at_ms, observed_at_ms
         FROM provider_rate_limits
         WHERE user_id = ?`,
        userId,
      )
      .toArray();

    for (const row of rows) {
      const cacheKey = `${userId}::${row.provider}`;
      const hydrated: ProviderRateLimitSnapshot = {
        provider: row.provider,
        limitRequests:
          row.limit_requests === null || row.limit_requests === undefined
            ? null
            : Number(row.limit_requests),
        remainingRequests:
          row.remaining_requests === null || row.remaining_requests === undefined
            ? null
            : Number(row.remaining_requests),
        limitTokens:
          row.limit_tokens === null || row.limit_tokens === undefined
            ? null
            : Number(row.limit_tokens),
        remainingTokens:
          row.remaining_tokens === null || row.remaining_tokens === undefined
            ? null
            : Number(row.remaining_tokens),
        resetAtMs:
          row.reset_at_ms === null || row.reset_at_ms === undefined
            ? null
            : Number(row.reset_at_ms),
        observedAtMs: Number(row.observed_at_ms),
      };
      const existing = this.providerRateLimits.get(cacheKey);
      if (!existing || hydrated.observedAtMs > existing.observedAtMs) {
        this.providerRateLimits.set(cacheKey, hydrated);
      }
    }
    this.hydratedRateLimitUsers.add(userId);
  }

  private recordUpstreamRateLimitInRam(
    userId: string,
    snapshot: ProviderRateLimitSnapshot,
  ): void {
    const cacheKey = `${userId}::${snapshot.provider}`;
    const existing = this.providerRateLimits.get(cacheKey);
    if (existing && snapshot.observedAtMs < existing.observedAtMs) {
      return;
    }
    this.providerRateLimits.set(cacheKey, snapshot);
    this.dirtyRateLimits.set(cacheKey, { userId, snapshot });
  }

  private getActiveUserRateLimits(userId: string, nowMs: number): ProviderRateLimitSnapshot[] {
    this.hydrateUserRateLimitsIfNeeded(userId);
    const prefix = `${userId}::`;
    const active: ProviderRateLimitSnapshot[] = [];
    for (const [key, snapshot] of this.providerRateLimits.entries()) {
      if (!key.startsWith(prefix)) continue;
      if (key !== `${prefix}${snapshot.provider}`) continue;
      if (!isActiveRateLimitSnapshot(snapshot, nowMs)) continue;
      active.push(snapshot);
    }
    active.sort((a, b) => a.provider.localeCompare(b.provider));
    return active;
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

  private addDirtyKeyDay(
    userId: string,
    apiKeyId: string,
    day: string,
    requestsDelta: number,
    tokensDelta: number,
    settled?: string,
  ): void {
    const key = `${userId}:${apiKeyId}:${day}`;
    let delta = this.dirtyKeyDays.get(key);
    if (!delta) {
      delta = { userId, apiKeyId, day, requestsDelta: 0, tokensDelta: 0 };
      this.dirtyKeyDays.set(key, delta);
    }
    delta.requestsDelta += requestsDelta;
    delta.tokensDelta += tokensDelta;
    if (settled) (delta.settled ??= []).push(settled);
  }

  private cappedLeaseDay?: string;

  // Only keys with an explicit daily budget need durable reservations. Keep
  // expired rows briefly for streams that finish after the reservation TTL.
  private loadCappedLeases(nowMs: number, day: string): void {
    if (this.cappedLeaseDay === day) return;
    if (!this.cappedLeaseDay) {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS capped_key_leases (
        lease_id TEXT PRIMARY KEY, expires_ms INTEGER NOT NULL, payload TEXT NOT NULL
      )`);
      this.sql.exec('CREATE INDEX IF NOT EXISTS capped_expiry ON capped_key_leases (expires_ms)');
      const active = this.sql.exec<{ payload: string }>(
        'SELECT payload FROM capped_key_leases WHERE expires_ms > ?', nowMs,
      ).toArray();
      for (const { payload } of active) {
        const lease = JSON.parse(payload) as CoordinatorLease;
        this.inMemLeases.set(lease.leaseId, lease);
      }
    }
    this.sql.exec('DELETE FROM capped_key_leases WHERE expires_ms <= ?', nowMs - DAY_MS);
    this.cappedLeaseDay = day;
  }

  // Both the immediate write and alarm retry must remove the reservation
  // in the same transaction that commits the actual token count.
  private writeKeyDelta(delta: DirtyKeyDayDelta): number {
    const { userId, apiKeyId, day, requestsDelta: requests, tokensDelta: tokens } = delta;
    if (delta.settled) {
      for (const id of delta.settled) this.sql.exec('DELETE FROM capped_key_leases WHERE lease_id = ?', id);
    }
    const deletes = delta.settled?.length ?? 0;
    if (requests !== 0 || tokens !== 0) {
      this.sql.exec(
        `INSERT INTO quota_key_day (user_id, api_key_id, day_bucket, requests, tokens)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, api_key_id, day_bucket) DO UPDATE SET
           requests = requests + excluded.requests,
           tokens = tokens + excluded.tokens`,
        userId, apiKeyId, day, requests, tokens,
      );
      return deletes + 1;
    }
    return deletes;
  }

  private flushDirtyKeyDay(userId: string, apiKeyId: string, day: string, reservation?: CoordinatorLease): void {
    const key = `${userId}:${apiKeyId}:${day}`;
    const delta = this.dirtyKeyDays.get(key);
    this.runAtomicSqlBatch(() => {
      if (reservation) {
        this.sql.exec('INSERT INTO capped_key_leases (lease_id, expires_ms, payload) VALUES (?, ?, ?)',
          reservation.leaseId, reservation.expiresAtMs, JSON.stringify(reservation));
        this.writeKeyDelta({
          userId, apiKeyId, day, tokensDelta: 0, ...delta,
          requestsDelta: (delta?.requestsDelta ?? 0) + 1,
        });
      } else if (delta) {
        this.writeKeyDelta(delta);
      }
    });
    // A failed upsert must leave prior usage available to the next alarm.
    this.dirtyKeyDays.delete(key);
  }

  private flushSettledKey(leaseId: string, userId: string, apiKeyId: string, day: string): void {
    try {
      this.flushDirtyKeyDay(userId, apiKeyId, day);
    } catch (error) {
      rememberLease(this.settlements, leaseId, { userId, apiKeyId, day });
      throw error;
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

  private addDirtyV50Metrics(entry: {
    readonly userId: string;
    readonly day: string;
    readonly apiKeyId: string | null;
    readonly modelId: string;
    readonly requests: number;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly cachedTokens: number;
    readonly cacheHits: number;
    readonly errors: number;
    readonly failovers: number;
    readonly latencySumMs: number;
    readonly estimatedUsdSaved: number;
    readonly timestampMs: number;
    readonly recentLog?: BufferedRecentRequestLog;
  }): void {
    const dailyKey = `${entry.userId}:${entry.day}`;
    const curDaily = this.dirtyDailyUsage.get(dailyKey);
    if (curDaily) {
      curDaily.requests += entry.requests;
      curDaily.promptTokens += entry.promptTokens;
      curDaily.completionTokens += entry.completionTokens;
      curDaily.cachedTokens += entry.cachedTokens;
      curDaily.cacheHits += entry.cacheHits;
      curDaily.errors += entry.errors;
      curDaily.failovers += entry.failovers;
      curDaily.latencySumMs += entry.latencySumMs;
      curDaily.estimatedUsdSaved += entry.estimatedUsdSaved;
    } else {
      this.dirtyDailyUsage.set(dailyKey, {
        day: entry.day,
        userId: entry.userId,
        requests: entry.requests,
        promptTokens: entry.promptTokens,
        completionTokens: entry.completionTokens,
        cachedTokens: entry.cachedTokens,
        cacheHits: entry.cacheHits,
        errors: entry.errors,
        failovers: entry.failovers,
        latencySumMs: entry.latencySumMs,
        estimatedUsdSaved: entry.estimatedUsdSaved,
      });
    }

    const hour = utcHourBucket(entry.timestampMs);
    const hourlyKey = `${entry.userId}:${hour}`;
    const curHourly = this.dirtyHourlyUsage.get(hourlyKey);
    if (curHourly) {
      curHourly.requests += entry.requests;
      curHourly.promptTokens += entry.promptTokens;
      curHourly.completionTokens += entry.completionTokens;
      curHourly.cachedTokens += entry.cachedTokens;
      curHourly.cacheHits += entry.cacheHits;
      curHourly.errors += entry.errors;
      curHourly.failovers += entry.failovers;
      curHourly.latencySumMs += entry.latencySumMs;
      curHourly.estimatedUsdSaved += entry.estimatedUsdSaved;
    } else {
      this.dirtyHourlyUsage.set(hourlyKey, {
        hour,
        userId: entry.userId,
        requests: entry.requests,
        promptTokens: entry.promptTokens,
        completionTokens: entry.completionTokens,
        cachedTokens: entry.cachedTokens,
        cacheHits: entry.cacheHits,
        errors: entry.errors,
        failovers: entry.failovers,
        latencySumMs: entry.latencySumMs,
        estimatedUsdSaved: entry.estimatedUsdSaved,
      });
    }

    if (entry.apiKeyId) {
      const kKey = `${entry.userId}:${entry.day}:${entry.apiKeyId}`;
      const curKey = this.dirtyKeyUsage.get(kKey);
      if (curKey) {
        curKey.requests += entry.requests;
        curKey.promptTokens += entry.promptTokens;
        curKey.completionTokens += entry.completionTokens;
        curKey.errors += entry.errors;
        curKey.failovers += entry.failovers;
        if (entry.timestampMs > curKey.lastUsedAtMs) {
          curKey.lastUsedAtMs = entry.timestampMs;
        }
      } else {
        this.dirtyKeyUsage.set(kKey, {
          day: entry.day,
          userId: entry.userId,
          apiKeyId: entry.apiKeyId,
          requests: entry.requests,
          promptTokens: entry.promptTokens,
          completionTokens: entry.completionTokens,
          errors: entry.errors,
          failovers: entry.failovers,
          lastUsedAtMs: entry.timestampMs,
        });
      }
    }

    if (entry.modelId) {
      const mKey = `${entry.userId}:${entry.day}:${entry.modelId}`;
      const curModel = this.dirtyModelUsage.get(mKey);
      if (curModel) {
        curModel.requests += entry.requests;
        curModel.promptTokens += entry.promptTokens;
        curModel.completionTokens += entry.completionTokens;
        curModel.cachedTokens += entry.cachedTokens;
        curModel.cacheHits += entry.cacheHits;
        curModel.errors += entry.errors;
        curModel.failovers += entry.failovers;
        curModel.latencySumMs += entry.latencySumMs;
      } else {
        this.dirtyModelUsage.set(mKey, {
          day: entry.day,
          userId: entry.userId,
          modelId: entry.modelId,
          requests: entry.requests,
          promptTokens: entry.promptTokens,
          completionTokens: entry.completionTokens,
          cachedTokens: entry.cachedTokens,
          cacheHits: entry.cacheHits,
          errors: entry.errors,
          failovers: entry.failovers,
          latencySumMs: entry.latencySumMs,
        });
      }
    }

    if (entry.recentLog) {
      const list = this.pendingRecentLogs.get(entry.userId) ?? [];
      list.push(entry.recentLog);
      if (list.length > RECENT_REQUEST_LOGS_LIMIT) {
        list.splice(0, list.length - RECENT_REQUEST_LOGS_LIMIT);
      }
      this.pendingRecentLogs.set(entry.userId, list);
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

    try {
      const { writeCount, prunedRateLimitCutoffMs, prunedRetentionCutoffDay } =
        this.runAtomicSqlBatch(() => {
          let count = 0;
          let batchRateLimitCutoffMs: number | null = null;
          let batchRetentionCutoffDay: string | null = null;
          let latestDayFlushed: string | null = null;
        const trackDay = (day: string): void => {
          if (latestDayFlushed === null || day > latestDayFlushed) {
            latestDayFlushed = day;
          }
        };

        for (const delta of this.dirtyUserDays.values()) {
          if (delta.requestsDelta === 0 && delta.tokensDelta === 0) continue;
          trackDay(delta.day);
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

        for (const delta of this.dirtyKeyDays.values()) {
          trackDay(delta.day);
          count += this.writeKeyDelta(delta);
        }

        for (const delta of this.dirtyGlobalDays.values()) {
          if (delta.requestsDelta === 0 && delta.tokensDelta === 0) continue;
          trackDay(delta.day);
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

        for (const delta of this.dirtyDailyUsage.values()) {
          trackDay(delta.day);
          this.sql.exec(
            `INSERT INTO daily_usage_metrics (
               day, user_id, requests, prompt_tokens, completion_tokens, cached_tokens,
               cache_hits, errors, failovers, latency_sum_ms, estimated_usd_saved
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(day, user_id) DO UPDATE SET
               requests = requests + excluded.requests,
               prompt_tokens = prompt_tokens + excluded.prompt_tokens,
               completion_tokens = completion_tokens + excluded.completion_tokens,
               cached_tokens = cached_tokens + excluded.cached_tokens,
               cache_hits = cache_hits + excluded.cache_hits,
               errors = errors + excluded.errors,
               failovers = failovers + excluded.failovers,
               latency_sum_ms = latency_sum_ms + excluded.latency_sum_ms,
               estimated_usd_saved = estimated_usd_saved + excluded.estimated_usd_saved`,
            delta.day,
            delta.userId,
            delta.requests,
            delta.promptTokens,
            delta.completionTokens,
            delta.cachedTokens,
            delta.cacheHits,
            delta.errors,
            delta.failovers,
            delta.latencySumMs,
            delta.estimatedUsdSaved,
          );
          count++;
        }

        let latestHourFlushed: string | null = null;
        for (const delta of this.dirtyHourlyUsage.values()) {
          if (latestHourFlushed === null || delta.hour > latestHourFlushed) {
            latestHourFlushed = delta.hour;
          }
          this.sql.exec(
            `INSERT INTO hourly_usage_metrics (
               hour_bucket, user_id, requests, prompt_tokens, completion_tokens, cached_tokens,
               cache_hits, errors, failovers, latency_sum_ms, estimated_usd_saved
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(hour_bucket, user_id) DO UPDATE SET
               requests = requests + excluded.requests,
               prompt_tokens = prompt_tokens + excluded.prompt_tokens,
               completion_tokens = completion_tokens + excluded.completion_tokens,
               cached_tokens = cached_tokens + excluded.cached_tokens,
               cache_hits = cache_hits + excluded.cache_hits,
               errors = errors + excluded.errors,
               failovers = failovers + excluded.failovers,
               latency_sum_ms = latency_sum_ms + excluded.latency_sum_ms,
               estimated_usd_saved = estimated_usd_saved + excluded.estimated_usd_saved`,
            delta.hour,
            delta.userId,
            delta.requests,
            delta.promptTokens,
            delta.completionTokens,
            delta.cachedTokens,
            delta.cacheHits,
            delta.errors,
            delta.failovers,
            Math.round(delta.latencySumMs),
            delta.estimatedUsdSaved,
          );
          count++;
        }

        for (const delta of this.dirtyKeyUsage.values()) {
          this.sql.exec(
            `INSERT INTO key_usage_metrics (
               day, user_id, api_key_id, requests, prompt_tokens, completion_tokens,
               errors, failovers, last_used_at_ms
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(day, user_id, api_key_id) DO UPDATE SET
               requests = requests + excluded.requests,
               prompt_tokens = prompt_tokens + excluded.prompt_tokens,
               completion_tokens = completion_tokens + excluded.completion_tokens,
               errors = errors + excluded.errors,
               failovers = failovers + excluded.failovers,
               last_used_at_ms = MAX(last_used_at_ms, excluded.last_used_at_ms)`,
            delta.day,
            delta.userId,
            delta.apiKeyId,
            delta.requests,
            delta.promptTokens,
            delta.completionTokens,
            delta.errors,
            delta.failovers,
            delta.lastUsedAtMs,
          );
          count++;
        }

        for (const delta of this.dirtyModelUsage.values()) {
          this.sql.exec(
            `INSERT INTO model_usage_metrics (
               day, user_id, model_id, requests, prompt_tokens, completion_tokens,
               cached_tokens, cache_hits, errors, failovers, latency_sum_ms
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(day, user_id, model_id) DO UPDATE SET
               requests = requests + excluded.requests,
               prompt_tokens = prompt_tokens + excluded.prompt_tokens,
               completion_tokens = completion_tokens + excluded.completion_tokens,
               cached_tokens = cached_tokens + excluded.cached_tokens,
               cache_hits = cache_hits + excluded.cache_hits,
               errors = errors + excluded.errors,
               failovers = failovers + excluded.failovers,
               latency_sum_ms = latency_sum_ms + excluded.latency_sum_ms`,
            delta.day,
            delta.userId,
            delta.modelId,
            delta.requests,
            delta.promptTokens,
            delta.completionTokens,
            delta.cachedTokens,
            delta.cacheHits,
            delta.errors,
            delta.failovers,
            delta.latencySumMs,
          );
          count++;
        }

        // Batch-insert buffered recent non-PII request logs in <=6-row sub-batches
        // (6 * 16 = 96 bound vars <= Cloudflare DO SQLite's hard 100-parameter limit!)
        // and enforce strict 50-row cap per user.
        const MAX_LOG_ROWS_PER_INSERT = 6;
        for (const [logUserId, entries] of this.pendingRecentLogs.entries()) {
          if (entries.length === 0) continue;
          for (let i = 0; i < entries.length; i += MAX_LOG_ROWS_PER_INSERT) {
            const batch = entries.slice(i, i + MAX_LOG_ROWS_PER_INSERT);
            const placeholders: string[] = [];
            const bindings: unknown[] = [];
            for (const entry of batch) {
              placeholders.push('(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
              bindings.push(
                entry.timestampMs,
                entry.userId,
                entry.apiKeyId,
                entry.modelRequested,
                entry.modelServed,
                entry.provider,
                entry.status,
                entry.latencyMs,
                entry.promptTokens,
                entry.completionTokens,
                entry.cachedTokens,
                entry.cacheHit ? 1 : 0,
                entry.failovers,
                entry.redactedCount,
                entry.webSearchSources,
                entry.receiptId,
              );
            }
            this.sql.exec(
              `INSERT INTO recent_request_logs (
                 timestamp_ms, user_id, api_key_id, model_requested, model_served, provider,
                 status, latency_ms, prompt_tokens, completion_tokens, cached_tokens,
                 cache_hit, failovers, redacted_count, web_search_sources, receipt_id
               ) VALUES ${placeholders.join(', ')}`,
              ...bindings,
            );
            count++;
          }

          this.sql.exec(
            `DELETE FROM recent_request_logs
             WHERE user_id = ?
               AND id NOT IN (
                 SELECT id FROM recent_request_logs
                 WHERE user_id = ?
                 ORDER BY timestamp_ms DESC, id DESC
                 LIMIT ?
               )`,
            logUserId,
            logUserId,
            RECENT_REQUEST_LOGS_LIMIT,
          );
          count++;
        }

        for (const { userId, snapshot } of this.dirtyRateLimits.values()) {
          trackDay(utcDayBucket(snapshot.observedAtMs));
          if (snapshot.observedAtMs > this.latestEventTimestampMs) {
            this.latestEventTimestampMs = snapshot.observedAtMs;
          }
          this.sql.exec(
            `INSERT INTO provider_rate_limits (
               user_id, provider, limit_requests, remaining_requests,
               limit_tokens, remaining_tokens, reset_at_ms, observed_at_ms
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id, provider) DO UPDATE SET
               limit_requests = excluded.limit_requests,
               remaining_requests = excluded.remaining_requests,
               limit_tokens = excluded.limit_tokens,
               remaining_tokens = excluded.remaining_tokens,
               reset_at_ms = excluded.reset_at_ms,
               observed_at_ms = excluded.observed_at_ms
             WHERE excluded.observed_at_ms >= provider_rate_limits.observed_at_ms`,
            userId,
            snapshot.provider,
            snapshot.limitRequests,
            snapshot.remainingRequests,
            snapshot.limitTokens,
            snapshot.remainingTokens,
            snapshot.resetAtMs,
            snapshot.observedAtMs,
          );
          count++;
        }

        // Prune multi-day telemetry & daily quota rows older than 35 days (runs at most once per UTC day)
        if (latestDayFlushed && this.lastPrunedRetentionDay !== latestDayFlushed) {
          const cutoffDay = subtractDaysFromDayBucket(latestDayFlushed, TELEMETRY_RETENTION_DAYS);
          const cutoffMs = Date.parse(`${cutoffDay}T00:00:00.000Z`);
          const rateLimitAnchorMs =
            this.latestEventTimestampMs > 0
              ? this.latestEventTimestampMs
              : Date.parse(`${latestDayFlushed}T23:59:59.999Z`);
          const rateLimitCutoffMs = Number.isFinite(rateLimitAnchorMs)
            ? rateLimitAnchorMs - DAY_MS
            : Date.now() - DAY_MS;
          this.sql.exec('DELETE FROM daily_usage_metrics WHERE day < ?', cutoffDay);
          this.sql.exec('DELETE FROM key_usage_metrics WHERE day < ?', cutoffDay);
          this.sql.exec('DELETE FROM model_usage_metrics WHERE day < ?', cutoffDay);
          this.sql.exec('DELETE FROM quota_user_day WHERE day_bucket < ?', cutoffDay);
          this.sql.exec('DELETE FROM quota_key_day WHERE day_bucket < ?', cutoffDay);
          this.sql.exec('DELETE FROM quota_global_day WHERE day_bucket < ?', cutoffDay);
          if (Number.isFinite(cutoffMs)) {
            this.sql.exec('DELETE FROM recent_request_logs WHERE timestamp_ms < ?', cutoffMs);
          }
          this.sql.exec(
            'DELETE FROM provider_rate_limits WHERE observed_at_ms < ?',
            rateLimitCutoffMs,
          );
          batchRateLimitCutoffMs = rateLimitCutoffMs;
          batchRetentionCutoffDay = cutoffDay;
          count += 8;
          this.lastPrunedRetentionDay = latestDayFlushed;
        }

        // Prune hourly telemetry rows older than 48 hours (runs at most once per UTC hour)
        if (latestHourFlushed && this.lastPrunedHourlyRetentionHour !== latestHourFlushed) {
          const cutoffHour = subtractHoursFromHourBucket(
            latestHourFlushed,
            TELEMETRY_HOURLY_RETENTION_HOURS,
          );
          this.sql.exec('DELETE FROM hourly_usage_metrics WHERE hour_bucket < ?', cutoffHour);
          count++;
          this.lastPrunedHourlyRetentionHour = latestHourFlushed;
        }

        return {
          writeCount: count,
          prunedRateLimitCutoffMs: batchRateLimitCutoffMs,
          prunedRetentionCutoffDay: batchRetentionCutoffDay,
        };
      });

      // Clear dirty trackers ONLY after the atomic SQLite batch commits cleanly
      this.dirtyUserDays.clear();
      this.dirtyKeyDays.clear();
      this.dirtyGlobalDays.clear();
      this.dirtyTelemetryDays.clear();
      this.dirtyProviderKeys.clear();
      this.dirtyDailyUsage.clear();
      this.dirtyHourlyUsage.clear();
      this.dirtyKeyUsage.clear();
      this.dirtyModelUsage.clear();
      this.pendingRecentLogs.clear();
      this.dirtyRateLimits.clear();
      if (prunedRateLimitCutoffMs !== null) {
        for (const [key, snap] of this.providerRateLimits.entries()) {
          if (snap.observedAtMs < prunedRateLimitCutoffMs) {
            this.providerRateLimits.delete(key);
          }
        }
      }
      if (prunedRetentionCutoffDay !== null) {
        for (const cache of [this.telemetryCache, this.userDayCache, this.keyDayCache]) {
          for (const cacheKey of cache.keys()) {
            const entryDay = cacheKey.slice(cacheKey.lastIndexOf(':') + 1);
            if (entryDay && entryDay < prunedRetentionCutoffDay) cache.delete(cacheKey);
          }
        }
        for (const entryDay of this.globalDayCache.keys()) {
          if (entryDay < prunedRetentionCutoffDay) {
            this.globalDayCache.delete(entryDay);
          }
        }
      }
      while (this.telemetryCache.size > TELEMETRY_CACHE_MAX_ENTRIES) {
        const oldestKey = this.telemetryCache.keys().next().value;
        if (oldestKey === undefined) break;
        this.telemetryCache.delete(oldestKey);
      }
      return writeCount;
    } finally {
      this.alarmScheduled = false;
      if (this.hasDirtyState()) {
        this.scheduleFlushAlarmIfNeeded(true);
      }
    }
  }

  flushPendingNow(): number {
    return this.flushDirtyState();
  }

  private usageTableReady = false;

  private ensureApiKeyUsageTable(): void {
    if (this.usageTableReady) return;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS pending_api_key_usage (
      batch_id TEXT PRIMARY KEY, key_id TEXT NOT NULL, user_id TEXT NOT NULL,
      delta INTEGER NOT NULL, last_ms INTEGER NOT NULL, sealed INTEGER NOT NULL DEFAULT 0
    )`);
    this.sql.exec(`CREATE UNIQUE INDEX IF NOT EXISTS open_api_key_usage
      ON pending_api_key_usage (key_id, user_id) WHERE sealed = 0`);
    this.usageTableReady = true;
  }

  private async enqueueApiKeyUsage(apiKeyId: string, userId: string, nowMs: number) {
    this.ensureApiKeyUsageTable();
    if (!this.alarmScheduled) {
      // Preserve an alarm that was scheduled by a previous instance.
      if (!(await this.ctx.storage.getAlarm?.())) {
        await this.ctx.storage.setAlarm(Date.now() + DO_FLUSH_ALARM_INTERVAL_MS);
      }
      this.alarmScheduled = true;
    }
    this.sql.exec(`INSERT INTO pending_api_key_usage (batch_id, key_id, user_id, delta, last_ms)
      VALUES (?, ?, ?, 1, ?)
      ON CONFLICT (key_id, user_id) WHERE sealed = 0 DO UPDATE SET
        delta = delta + 1, last_ms = MAX(last_ms, excluded.last_ms)`,
      crypto.randomUUID(), apiKeyId, userId, nowMs);
  }

  override async alarm(): Promise<void> {
    this.flushDirtyState();
    if (!this.env.DATABASE_URL && !this.env.NEON_HD?.connectionString) return;
    this.ensureApiKeyUsageTable();
    // Seal before yielding. Concurrent increments go into a fresh open batch.
    this.sql.exec('UPDATE pending_api_key_usage SET sealed = 1 WHERE sealed = 0');
    const batches = this.sql.exec<{
      batchId: string; apiKeyId: string; userId: string; delta: number; lastRequestMs: number;
    }>(`SELECT batch_id AS batchId, key_id AS apiKeyId, user_id AS userId,
        delta, last_ms AS lastRequestMs FROM pending_api_key_usage WHERE sealed = 1 LIMIT 32`).toArray();
    try {
      for (const batch of batches) {
        await flushDurableApiKeyUsage(this.env, batch);
        this.sql.exec('DELETE FROM pending_api_key_usage WHERE batch_id = ?', batch.batchId);
      }
    } finally {
      if (this.sql.exec('SELECT 1 FROM pending_api_key_usage LIMIT 1').toArray().length) {
        await this.ctx.storage.setAlarm(Date.now() + DO_FLUSH_ALARM_INTERVAL_MS);
        this.alarmScheduled = true;
      }
    }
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
      CREATE TABLE IF NOT EXISTS quota_key_day (
        user_id TEXT NOT NULL,
        api_key_id TEXT NOT NULL,
        day_bucket TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        tokens INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, api_key_id, day_bucket)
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
    // V5.0 multi-day (7d / 30d) usage, per-key/per-model metrics & non-PII recent logs (zero breaking changes)
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS daily_usage_metrics (
        day TEXT NOT NULL,
        user_id TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        cached_tokens INTEGER NOT NULL DEFAULT 0,
        cache_hits INTEGER NOT NULL DEFAULT 0,
        errors INTEGER NOT NULL DEFAULT 0,
        failovers INTEGER NOT NULL DEFAULT 0,
        latency_sum_ms REAL NOT NULL DEFAULT 0,
        estimated_usd_saved REAL NOT NULL DEFAULT 0,
        PRIMARY KEY (day, user_id)
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS hourly_usage_metrics (
        hour_bucket TEXT NOT NULL,
        user_id TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        cached_tokens INTEGER NOT NULL DEFAULT 0,
        cache_hits INTEGER NOT NULL DEFAULT 0,
        errors INTEGER NOT NULL DEFAULT 0,
        failovers INTEGER NOT NULL DEFAULT 0,
        latency_sum_ms INTEGER NOT NULL DEFAULT 0,
        estimated_usd_saved REAL NOT NULL DEFAULT 0,
        PRIMARY KEY (hour_bucket, user_id)
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS key_usage_metrics (
        day TEXT NOT NULL,
        user_id TEXT NOT NULL,
        api_key_id TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        errors INTEGER NOT NULL DEFAULT 0,
        failovers INTEGER NOT NULL DEFAULT 0,
        last_used_at_ms INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, user_id, api_key_id)
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS model_usage_metrics (
        day TEXT NOT NULL,
        user_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        cached_tokens INTEGER NOT NULL DEFAULT 0,
        cache_hits INTEGER NOT NULL DEFAULT 0,
        errors INTEGER NOT NULL DEFAULT 0,
        failovers INTEGER NOT NULL DEFAULT 0,
        latency_sum_ms REAL NOT NULL DEFAULT 0,
        PRIMARY KEY (day, user_id, model_id)
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS recent_request_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp_ms INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        api_key_id TEXT,
        model_requested TEXT NOT NULL,
        model_served TEXT NOT NULL,
        provider TEXT NOT NULL,
        status INTEGER NOT NULL,
        latency_ms INTEGER NOT NULL,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        cached_tokens INTEGER NOT NULL DEFAULT 0,
        cache_hit INTEGER NOT NULL DEFAULT 0,
        failovers INTEGER NOT NULL DEFAULT 0,
        redacted_count INTEGER NOT NULL DEFAULT 0,
        web_search_sources INTEGER NOT NULL DEFAULT 0,
        receipt_id TEXT
      )
    `);
    this.sql.exec(`
      CREATE INDEX IF NOT EXISTS idx_recent_request_logs_user_ts
      ON recent_request_logs (user_id, timestamp_ms DESC)
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS provider_rate_limits (
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        limit_requests INTEGER,
        remaining_requests INTEGER,
        limit_tokens INTEGER,
        remaining_tokens INTEGER,
        reset_at_ms INTEGER,
        observed_at_ms INTEGER NOT NULL,
        PRIMARY KEY (user_id, provider)
      )
    `);
    this.schemaReady = true;
  }

  async acquire(input: AcquireQuotaAttempt): Promise<AcquireQuotaResult> {
    this.ensureSchema();

    const nowMs = input.nowMs ?? Date.now();
    if (nowMs > this.latestEventTimestampMs) {
      this.latestEventTimestampMs = nowMs;
    }
    const ttlMs = Math.max(1_000, Math.min(300_000, Math.round(input.ttlMs ?? DEFAULT_LEASE_TTL_MS)));
    const estimatedTokens = Math.max(0, Math.round(input.estimatedTokens));
    const quotaSource: QuotaSource = input.quotaSource ?? 'sandbox';
    const day = utcDayBucket(nowMs);
    const minute = minuteBucket(nowMs);
    const limits = resolveLimits(this.env, quotaSource, input.limits);

    const usePerKeyDailyBudget =
      Boolean(input.apiKeyId) &&
      isUserOwnedQuotaSource(quotaSource) &&
      (input.limits?.rpd !== undefined || input.limits?.tpd !== undefined);

    if (usePerKeyDailyBudget) this.loadCappedLeases(nowMs, day);

    // 1. Prune expired short-lived leases & stale 1-minute buckets strictly in DO RAM (0 SQLite ops!)
    for (const [id, lease] of this.inMemLeases.entries()) {
      if (lease.expiresAtMs <= nowMs) {
        this.inMemLeases.delete(id);
        // Release the reservation but retain attribution for long-running streams.
        if (lease.expiresAtMs + DAY_MS > nowMs) {
          delete lease.retry;
          rememberLease(this.expiredLeases, id, lease);
        }
      } else if (
        input.attemptId && lease.retry?.id === input.attemptId &&
        lease.userId === input.userId && lease.apiKeyId === (input.apiKeyId ?? null)
      ) {
        return lease.retry.grant;
      }
    }
    if (minute !== this.lastPrunedMinute) {
      this.lastPrunedMinute = minute;
      for (const [id, lease] of this.expiredLeases) {
        if (lease.expiresAtMs + DAY_MS <= nowMs) this.expiredLeases.delete(id);
      }
      for (const [minKey, entry] of this.inMemMinuteReq.entries()) {
        if (entry.minute < minute - 5) {
          this.inMemMinuteReq.delete(minKey);
        }
      }
    }

    // 2. Read RPM from RAM: separate account-wide ceiling and independent per-key RPM counter (M1)
    const minKey = `${input.userId}:${minute}`;
    const userRpmUsed = this.inMemMinuteReq.get(minKey)?.count ?? 0;
    const keyMinKey = input.apiKeyId ? `key:${input.apiKeyId}:${minute}` : null;
    const keyRpmUsed = keyMinKey ? (this.inMemMinuteReq.get(keyMinKey)?.count ?? 0) : 0;
    const accountRpmCap = Math.max(
      limits.rpm,
      resolveLimits(this.env, quotaSource).rpm,
    );

    let userReservedTokens = 0;
    let globalReservedTokens = 0;
    if (limits.enforceDailyUserCaps || quotaSource === 'sandbox') {
      for (const lease of this.inMemLeases.values()) {
        if (lease.dayBucket !== day) continue;
        if (usePerKeyDailyBudget) {
          if (lease.userId === input.userId && lease.apiKeyId === input.apiKeyId) {
            userReservedTokens += lease.estimatedTokens;
          }
        } else if (lease.userId === input.userId) {
          userReservedTokens += lease.estimatedTokens;
        }
        if (lease.quotaSource === 'sandbox') globalReservedTokens += lease.estimatedTokens;
      }
    }

    const userDayState = this.getOrHydrateUserDay(input.userId, day);
    const keyDayState = input.apiKeyId
      ? this.getOrHydrateKeyDay(input.userId, input.apiKeyId, day)
      : null;
    const effectiveDayState = usePerKeyDailyBudget && keyDayState ? keyDayState : userDayState;
    const userRpdUsed = limits.enforceDailyUserCaps ? effectiveDayState.requests : 0;
    const userDayTokensCommitted = limits.enforceDailyUserCaps ? effectiveDayState.tokens : 0;

    let globalDayState: CachedGlobalDayCounter | null = null;
    let globalRpdUsed = 0;
    let globalTokensCommitted = 0;
    if (quotaSource === 'sandbox') {
      globalDayState = this.getOrHydrateGlobalDay(day);
      globalRpdUsed = globalDayState.requests;
      globalTokensCommitted = globalDayState.tokens;
    }

    const effectiveRpmLimit = keyMinKey ? Math.min(limits.rpm, accountRpmCap) : limits.rpm;
    const minResetSeconds = secondsUntilNextMinute(nowMs);
    const dayResetSeconds = secondsUntilNextUtcDay(nowMs);
    const effectiveRpmRemainingBefore = keyMinKey
      ? Math.min(Math.max(0, limits.rpm - keyRpmUsed), Math.max(0, accountRpmCap - userRpmUsed))
      : Math.max(0, limits.rpm - userRpmUsed);

    const remainingBefore: QuotaRemainingSnapshot = {
      rpm: effectiveRpmRemainingBefore,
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

    // 3. Enforce independent per-key RPM ceiling + account-wide anti-abuse burst cap
    if (keyMinKey) {
      if (keyRpmUsed + 1 > limits.rpm || userRpmUsed + 1 > accountRpmCap) {
        return {
          allowed: false,
          reason: 'user_rpm_exceeded',
          retryAfterSeconds: minResetSeconds,
          remaining: remainingBefore,
          rateLimit: {
            limit: effectiveRpmLimit,
            remaining: 0,
            resetSeconds: minResetSeconds,
            policy: `${effectiveRpmLimit};w=60`,
          },
        };
      }
    } else if (userRpmUsed + 1 > limits.rpm) {
      return {
        allowed: false,
        reason: 'user_rpm_exceeded',
        retryAfterSeconds: minResetSeconds,
        remaining: remainingBefore,
        rateLimit: {
          limit: effectiveRpmLimit,
          remaining: 0,
          resetSeconds: minResetSeconds,
          policy: `${effectiveRpmLimit};w=60`,
        },
      };
    }

    // 4. Enforce per-user RPD / TPD ONLY when daily caps apply (sandbox / explicit overrides)
    if (limits.enforceDailyUserCaps) {
      if (userRpdUsed + 1 > limits.rpd) {
        return {
          allowed: false,
          reason: 'user_rpd_exceeded',
          retryAfterSeconds: dayResetSeconds,
          remaining: remainingBefore,
          rateLimit: {
            limit: limits.rpd,
            remaining: 0,
            resetSeconds: dayResetSeconds,
            policy: `${limits.rpd};w=86400`,
          },
        };
      }

      if (userDayTokensCommitted + userReservedTokens + estimatedTokens > limits.tpd) {
        return {
          allowed: false,
          reason: 'user_tpd_exceeded',
          retryAfterSeconds: dayResetSeconds,
          remaining: remainingBefore,
          rateLimit: {
            limit: limits.tpd,
            remaining: 0,
            resetSeconds: dayResetSeconds,
            policy: `${limits.tpd};w=86400`,
          },
        };
      }
    }

    // 5. Enforce global hard-capped sandbox pool budget
    if (quotaSource === 'sandbox') {
      if (globalRpdUsed + 1 > limits.globalDailyRequests) {
        return {
          allowed: false,
          reason: 'global_rpd_exceeded',
          retryAfterSeconds: dayResetSeconds,
          remaining: remainingBefore,
          rateLimit: {
            limit: limits.globalDailyRequests,
            remaining: 0,
            resetSeconds: dayResetSeconds,
            policy: `${limits.globalDailyRequests};w=86400`,
          },
        };
      }
      if (globalTokensCommitted + globalReservedTokens + estimatedTokens > limits.globalDailyTokens) {
        return {
          allowed: false,
          reason: 'global_tpd_exceeded',
          retryAfterSeconds: dayResetSeconds,
          remaining: remainingBefore,
          rateLimit: {
            limit: limits.globalDailyTokens,
            remaining: 0,
            resetSeconds: dayResetSeconds,
            policy: `${limits.globalDailyTokens};w=86400`,
          },
        };
      }
    }

    // 6. Commit lease & increment counters in DO RAM (and flush quota_key_day for per-key RPD/TPD durability across hibernation/aborts)
    const leaseId = generateLeaseId(usePerKeyDailyBudget);
    const expiresAtMs = nowMs + ttlMs;

    const lease: CoordinatorLease = {
      leaseId,
      userId: input.userId,
      apiKeyId: input.apiKeyId ?? null,
      quotaSource,
      estimatedTokens,
      dayBucket: day,
      expiresAtMs,
    };
    const effectiveRpmRemainingAfter = keyMinKey
      ? Math.min(Math.max(0, limits.rpm - (keyRpmUsed + 1)), Math.max(0, accountRpmCap - (userRpmUsed + 1)))
      : Math.max(0, limits.rpm - (userRpmUsed + 1));

    const grant: Extract<AcquireQuotaResult, { allowed: true }> = {
      allowed: true,
      leaseId,
      expiresAtMs,
      remaining: {
        rpm: effectiveRpmRemainingAfter,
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
      rateLimit: {
        limit: effectiveRpmLimit,
        remaining: effectiveRpmRemainingAfter,
        resetSeconds: minResetSeconds,
        policy: `${effectiveRpmLimit};w=60`,
      },
    };
    if (input.attemptId) lease.retry = { id: input.attemptId, grant };
    // Persist capped admissions before changing reservations, RPM or in-memory totals.
    // If SQLite rejects the write, the failed request has consumed no quota.
    if (usePerKeyDailyBudget && input.apiKeyId) {
      this.flushDirtyKeyDay(input.userId, input.apiKeyId, day, lease);
    }
    this.inMemLeases.set(leaseId, lease);

    const existingMin = this.inMemMinuteReq.get(minKey);
    if (existingMin) {
      existingMin.count += 1;
    } else {
      this.inMemMinuteReq.set(minKey, { minute, count: 1 });
    }
    if (keyMinKey) {
      const existingKeyMin = this.inMemMinuteReq.get(keyMinKey);
      if (existingKeyMin) {
        existingKeyMin.count += 1;
      } else {
        this.inMemMinuteReq.set(keyMinKey, { minute, count: 1 });
      }
    }

    const wasClean = !this.hasDirtyState();
    try {
      userDayState.requests += 1;
      this.addDirtyUserDay(input.userId, day, 1, 0);
      if (keyDayState && input.apiKeyId) {
        keyDayState.requests += 1;
        if (!usePerKeyDailyBudget) this.addDirtyKeyDay(input.userId, input.apiKeyId, day, 1, 0);
      }

      if (quotaSource === 'sandbox' && globalDayState) {
        globalDayState.requests += 1;
        this.addDirtyGlobalDay(day, 1, 0);
      }
    } finally {
      if (this.hasDirtyState()) {
        this.scheduleFlushAlarmIfNeeded(wasClean);
      }
    }

    return grant;
  }

  async release(input: ReleaseQuotaInput): Promise<ReleaseQuotaResult> {
    const previous = this.settlements.get(input.leaseId);
    if (previous) {
      if (typeof previous === 'object') {
        this.flushDirtyKeyDay(previous.userId, previous.apiKeyId, previous.day);
        this.settlements.set(input.leaseId, 'released');
      }
      return { released: false, reconciledTokens: 0, userDayTokens: 0, globalDayTokens: 0 };
    }
    const result = this.applyRelease(input);
    if (result.released || result.reconciledTokens > 0) {
      rememberLease(this.settlements, input.leaseId, 'released');
    }
    return result;
  }

  private applyRelease(input: ReleaseQuotaInput): ReleaseQuotaResult {
    this.ensureSchema();

    const nowMs = input.nowMs ?? Date.now();
    const actualTokens = Math.max(0, Math.round(input.actualTokens));
    const capped = input.leaseId.startsWith(CAPPED_LEASE_PREFIX);
    if (capped) this.loadCappedLeases(nowMs, utcDayBucket(nowMs));
    const active = this.inMemLeases.get(input.leaseId);
    let lease = active ?? this.expiredLeases.get(input.leaseId);
    if (capped && !lease) {
      const row = this.sql.exec<{ payload: string }>(
        'SELECT payload FROM capped_key_leases WHERE lease_id = ?', input.leaseId,
      ).toArray()[0];
      if (!row) {
        // A capped ID without a reservation has already been consumed.
        rememberLease(this.settlements, input.leaseId, 'recorded');
        return { released: false, reconciledTokens: 0, userDayTokens: 0, globalDayTokens: 0 };
      }
      lease = JSON.parse(row.payload) as CoordinatorLease;
    }
    const effectiveUserId = lease?.userId ?? input.userId;
    const normalizedRateLimit = effectiveUserId
      ? normalizeRateLimitSnapshot(
          input.upstreamRateLimit,
          input.upstreamRateLimit?.provider ?? '',
          nowMs,
        )
      : null;

    if (!lease) {
      // Reconcile tokens and/or upstream rate-limit snapshots even when long-running (>60s)
      // streams outlive their in-memory lease TTL or abort mid-stream
      if (effectiveUserId && (actualTokens > 0 || normalizedRateLimit !== null)) {
        const dayBucket = utcDayBucket(nowMs);
        let userDayTokens = 0;
        const wasClean = !this.hasDirtyState();
        try {
          if (actualTokens > 0) {
            const userDayState = this.getOrHydrateUserDay(effectiveUserId, dayBucket);
            userDayState.tokens += actualTokens;
            userDayTokens = userDayState.tokens;
            this.addDirtyUserDay(effectiveUserId, dayBucket, 0, actualTokens);
            if (input.apiKeyId) {
              const keyDayState = this.getOrHydrateKeyDay(
                effectiveUserId,
                input.apiKeyId,
                dayBucket,
              );
              keyDayState.tokens += actualTokens;
              this.addDirtyKeyDay(effectiveUserId, input.apiKeyId, dayBucket, 0, actualTokens);
              this.flushSettledKey(input.leaseId, effectiveUserId, input.apiKeyId, dayBucket);
            }
          }
          if (normalizedRateLimit) {
            if (normalizedRateLimit.observedAtMs > this.latestEventTimestampMs) {
              this.latestEventTimestampMs = normalizedRateLimit.observedAtMs;
            }
            if (nowMs > this.latestEventTimestampMs) {
              this.latestEventTimestampMs = nowMs;
            }
            this.recordUpstreamRateLimitInRam(effectiveUserId, normalizedRateLimit);
          }
        } finally {
          if (this.hasDirtyState()) {
            this.scheduleFlushAlarmIfNeeded(wasClean);
          }
        }
        return {
          released: false,
          reconciledTokens: actualTokens,
          userDayTokens,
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
    this.expiredLeases.delete(input.leaseId);

    const userDayState = this.getOrHydrateUserDay(lease.userId, lease.dayBucket);
    const keyIdForRelease = lease.apiKeyId ?? input.apiKeyId ?? null;
    const wasClean = !this.hasDirtyState();
    let globalDayTokens = 0;

    try {
      if (actualTokens > 0) {
        userDayState.tokens += actualTokens;
        this.addDirtyUserDay(lease.userId, lease.dayBucket, 0, actualTokens);
        if (keyIdForRelease) {
          const keyDayState = this.getOrHydrateKeyDay(lease.userId, keyIdForRelease, lease.dayBucket);
          keyDayState.tokens += actualTokens;
          if (!capped) this.addDirtyKeyDay(lease.userId, keyIdForRelease, lease.dayBucket, 0, actualTokens);
        }
      }

      if (lease.quotaSource === 'sandbox') {
        const globalDayState = this.getOrHydrateGlobalDay(lease.dayBucket);
        if (actualTokens > 0) {
          globalDayState.tokens += actualTokens;
          this.addDirtyGlobalDay(lease.dayBucket, 0, actualTokens);
        }
        globalDayTokens = globalDayState.tokens;
      }

      if (normalizedRateLimit) {
        if (normalizedRateLimit.observedAtMs > this.latestEventTimestampMs) {
          this.latestEventTimestampMs = normalizedRateLimit.observedAtMs;
        }
        if (nowMs > this.latestEventTimestampMs) {
          this.latestEventTimestampMs = nowMs;
        }
        this.recordUpstreamRateLimitInRam(lease.userId, normalizedRateLimit);
      }

      if (capped && keyIdForRelease) {
        this.addDirtyKeyDay(lease.userId, keyIdForRelease, lease.dayBucket, 0, actualTokens, input.leaseId);
        this.flushSettledKey(input.leaseId, lease.userId, keyIdForRelease, lease.dayBucket);
      }
    } finally {
      if ((capped || actualTokens > 0 || normalizedRateLimit !== null) && this.hasDirtyState()) {
        this.scheduleFlushAlarmIfNeeded(wasClean);
      }
    }

    return {
      released: active !== undefined,
      reconciledTokens: actualTokens,
      userDayTokens: userDayState.tokens,
      globalDayTokens,
    };
  }

  /**
   * Coalesced pre-upstream RPC: acquires a TTL quota lease AND fetches active provider
   * 429 cooldowns in a single Durable Object invocation (2 -> 1 DO RPC).
   */
  async acquireWithCooldowns(input: AcquireQuotaAttempt): Promise<AcquireWithCooldownsResult> {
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
      apiKeyId: input.apiKeyId ?? null,
      leaseId: input.leaseId,
      actualTokens: input.actualTokens,
      nowMs: input.nowMs,
    });
    // Recheck after the await. Another invocation may have completed the same call.
    if (this.settlements.get(input.leaseId) !== 'recorded') {
      this.recordCompletedCallInternal(input);
      rememberLease(this.settlements, input.leaseId, 'recorded');
    }
    return { release };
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

    const normalizedRateLimit = normalizeRateLimitSnapshot(
      input.upstreamRateLimit,
      input.provider,
      nowMs,
    );
    if (normalizedRateLimit) {
      const wasClean = !this.hasDirtyState();
      if (normalizedRateLimit.observedAtMs > this.latestEventTimestampMs) {
        this.latestEventTimestampMs = normalizedRateLimit.observedAtMs;
      }
      if (nowMs > this.latestEventTimestampMs) {
        this.latestEventTimestampMs = nowMs;
      }
      this.recordUpstreamRateLimitInRam(input.userId, normalizedRateLimit);
      this.scheduleFlushAlarmIfNeeded(wasClean);
    }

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
    const clearAll = input.clearAll === true || !input.provider;
    const trimmedProvider = input.provider?.trim() || null;
    const trimmedLabel = clearAll ? null : input.keyLabel?.trim() || null;
    const userMap = this.getOrHydrateUserCooldowns(input.userId);

    let clearedCount = 0;
    if (clearAll || !trimmedProvider) {
      clearedCount = userMap.size;
      userMap.clear();
      this.sql.exec(
        `DELETE FROM provider_key_cooldowns
         WHERE user_id = ?`,
        input.userId,
      );
      return {
        cleared: clearedCount > 0,
        provider: null,
        keyLabel: null,
        clearedCount,
      };
    }

    if (trimmedLabel) {
      const cacheKey = `${trimmedProvider}:${trimmedLabel}`;
      if (userMap.delete(cacheKey)) {
        clearedCount = 1;
        this.sql.exec(
          `DELETE FROM provider_key_cooldowns
           WHERE user_id = ? AND provider = ? AND key_label = ?`,
          input.userId,
          trimmedProvider,
          trimmedLabel,
        );
      }
    } else {
      for (const [k, item] of userMap.entries()) {
        if (item.provider === trimmedProvider) {
          userMap.delete(k);
          clearedCount++;
        }
      }
      if (clearedCount > 0) {
        this.sql.exec(
          `DELETE FROM provider_key_cooldowns
           WHERE user_id = ? AND provider = ?`,
          input.userId,
          trimmedProvider,
        );
      }
    }

    return {
      cleared: clearedCount > 0,
      provider: trimmedProvider,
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

  private recordCompletedCallInternal(
    input: RecordCompletedCallInput,
  ): { readonly day: string; readonly nowMs: number } {
    this.ensureSchema();
    const nowMs = input.nowMs ?? Date.now();
    if (nowMs > this.latestEventTimestampMs) {
      this.latestEventTimestampMs = nowMs;
    }
    const day = utcDayBucket(nowMs);
    const promptTokens = Math.max(0, Math.round(input.promptTokens));
    const completionTokens = Math.max(0, Math.round(input.completionTokens));
    const cachedTokens = Math.max(0, Math.round(input.cachedTokens ?? 0));
    const cacheHit = input.cacheHit === true;
    const status =
      typeof input.status === 'number' && Number.isFinite(input.status)
        ? Math.round(input.status)
        : input.isError
          ? 500
          : 200;
    const isError = input.isError === true || status >= 400;
    const latencyMs = Math.max(0, Math.round(input.latencyMs ?? 0));
    const failoversDodged = Math.max(0, Math.round(input.failoversDodged ?? 0));
    const redactedCount = Math.max(0, Math.round(input.redactedCount ?? 0));
    const webSearchSources = Math.max(0, Math.round(input.webSearchSources ?? 0));
    const usdSaved = estimateListPriceSavingsUsd(input.modelId, promptTokens, completionTokens);
    const apiKeyId = input.apiKeyId?.trim() || null;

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
    this.addDirtyV50Metrics({
      userId: input.userId,
      day,
      apiKeyId,
      modelId: input.modelId,
      requests: 1,
      promptTokens,
      completionTokens,
      cachedTokens,
      cacheHits: cacheHit ? 1 : 0,
      errors: isError ? 1 : 0,
      failovers: failoversDodged,
      latencySumMs: latencyMs,
      estimatedUsdSaved: usdSaved,
      timestampMs: nowMs,
      recentLog: {
        userId: input.userId,
        timestampMs: nowMs,
        apiKeyId,
        modelRequested: input.modelRequested?.trim() || input.modelId,
        modelServed: input.modelId,
        provider: input.provider,
        status,
        latencyMs,
        promptTokens,
        completionTokens,
        cachedTokens,
        cacheHit,
        failovers: failoversDodged,
        redactedCount,
        webSearchSources,
        receiptId: input.receiptId?.trim() || null,
      },
    });
    const normalizedRateLimit = normalizeRateLimitSnapshot(
      input.upstreamRateLimit,
      input.provider,
      nowMs,
    );
    if (normalizedRateLimit) {
      this.recordUpstreamRateLimitInRam(input.userId, normalizedRateLimit);
    }
    this.scheduleFlushAlarmIfNeeded(wasClean);

    return { day, nowMs };
  }

  async recordCompletedCall(input: RecordCompletedCallInput): Promise<UserDailyTelemetry> {
    const { day, nowMs } = this.recordCompletedCallInternal(input);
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
    this.addDirtyV50Metrics({
      userId: input.userId,
      day,
      apiKeyId: null,
      modelId: '',
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      cachedTokens: 0,
      cacheHits: 0,
      errors: 0,
      failovers: count,
      latencySumMs: 0,
      estimatedUsdSaved: 0,
      timestampMs: nowMs,
    });
    this.scheduleFlushAlarmIfNeeded(wasClean);

    return this.getDailyTelemetry({ userId: input.userId, day, nowMs });
  }

  async getDailyTelemetry(input: GetDailyTelemetryInput): Promise<UserDailyTelemetry> {
    this.ensureSchema();
    const nowMs = input.nowMs ?? Date.now();
    const day = normalizeDayBucket(input.day, nowMs);
    const daysRequested = clampTelemetryDays(input.days);
    const windowDays = buildDayWindowAscending(day, daysRequested);
    const startDay = windowDays[0]!;
    const endDay = windowDays[windowDays.length - 1]!;

    const state = this.getOrHydrateTelemetry(input.userId, day);
    const activeCooldowns = await this.getActiveCooldowns({ userId: input.userId, nowMs });
    const upstreamRateLimits = this.getActiveUserRateLimits(input.userId, nowMs);

    // 1. Multi-day daily series (merging persisted SQLite + unflushed RAM deltas)
    const dailyMap = new Map<
      string,
      {
        requests: number;
        promptTokens: number;
        completionTokens: number;
        cachedTokens: number;
        cacheHits: number;
        errors: number;
        failovers: number;
        latencySumMs: number;
        estimatedUsdSaved: number;
      }
    >();
    for (const d of windowDays) {
      dailyMap.set(d, {
        requests: 0,
        promptTokens: 0,
        completionTokens: 0,
        cachedTokens: 0,
        cacheHits: 0,
        errors: 0,
        failovers: 0,
        latencySumMs: 0,
        estimatedUsdSaved: 0,
      });
    }

    const dbDailyRows = this.sql
      .exec<{
        day: string;
        requests: number;
        prompt_tokens: number;
        completion_tokens: number;
        cached_tokens: number;
        cache_hits: number;
        errors: number;
        failovers: number;
        latency_sum_ms: number;
        estimated_usd_saved: number;
      }>(
        `SELECT day, requests, prompt_tokens, completion_tokens, cached_tokens,
                cache_hits, errors, failovers, latency_sum_ms, estimated_usd_saved
         FROM daily_usage_metrics
         WHERE user_id = ? AND day >= ? AND day <= ?`,
        input.userId,
        startDay,
        endDay,
      )
      .toArray();

    for (const row of dbDailyRows) {
      const bucket = dailyMap.get(row.day);
      if (!bucket) continue;
      bucket.requests += Number(row.requests ?? 0);
      bucket.promptTokens += Number(row.prompt_tokens ?? 0);
      bucket.completionTokens += Number(row.completion_tokens ?? 0);
      bucket.cachedTokens += Number(row.cached_tokens ?? 0);
      bucket.cacheHits += Number(row.cache_hits ?? 0);
      bucket.errors += Number(row.errors ?? 0);
      bucket.failovers += Number(row.failovers ?? 0);
      bucket.latencySumMs += Number(row.latency_sum_ms ?? 0);
      bucket.estimatedUsdSaved += Number(row.estimated_usd_saved ?? 0);
    }

    for (const delta of this.dirtyDailyUsage.values()) {
      if (delta.userId !== input.userId || delta.day < startDay || delta.day > endDay) continue;
      const bucket = dailyMap.get(delta.day);
      if (!bucket) continue;
      bucket.requests += delta.requests;
      bucket.promptTokens += delta.promptTokens;
      bucket.completionTokens += delta.completionTokens;
      bucket.cachedTokens += delta.cachedTokens;
      bucket.cacheHits += delta.cacheHits;
      bucket.errors += delta.errors;
      bucket.failovers += delta.failovers;
      bucket.latencySumMs += delta.latencySumMs;
      bucket.estimatedUsdSaved += delta.estimatedUsdSaved;
    }

    let totRequests = 0;
    let totPromptTokens = 0;
    let totCompletionTokens = 0;
    let totCachedTokens = 0;
    let totCacheHits = 0;
    let totErrors = 0;
    let totFailovers = 0;
    let totLatencySumMs = 0;
    let totUsdSaved = 0;

    const dailySeries: DailyUsageSeriesPoint[] = windowDays.map((d) => {
      const b = dailyMap.get(d)!;
      totRequests += b.requests;
      totPromptTokens += b.promptTokens;
      totCompletionTokens += b.completionTokens;
      totCachedTokens += b.cachedTokens;
      totCacheHits += b.cacheHits;
      totErrors += b.errors;
      totFailovers += b.failovers;
      totLatencySumMs += b.latencySumMs;
      totUsdSaved += b.estimatedUsdSaved;
      return {
        day: d,
        requests: b.requests,
        promptTokens: b.promptTokens,
        completionTokens: b.completionTokens,
        cachedTokens: b.cachedTokens,
        cacheHits: b.cacheHits,
        errors: b.errors,
        failovers: b.failovers,
        latencySumMs: Math.round(b.latencySumMs),
        avgLatencyMs: b.requests > 0 ? Math.round(b.latencySumMs / b.requests) : 0,
        estimatedUsdSaved: Number(b.estimatedUsdSaved.toFixed(6)),
      };
    });

    // 2. Per-API-key breakdown across window
    const keyMap = new Map<
      string,
      {
        requests: number;
        promptTokens: number;
        completionTokens: number;
        errors: number;
        failovers: number;
        lastUsedAtMs: number;
      }
    >();

    const dbKeyRows = this.sql
      .exec<{
        api_key_id: string;
        requests: number;
        prompt_tokens: number;
        completion_tokens: number;
        errors: number;
        failovers: number;
        last_used_at_ms: number;
      }>(
        `SELECT api_key_id,
                SUM(requests) AS requests,
                SUM(prompt_tokens) AS prompt_tokens,
                SUM(completion_tokens) AS completion_tokens,
                SUM(errors) AS errors,
                SUM(failovers) AS failovers,
                MAX(last_used_at_ms) AS last_used_at_ms
         FROM key_usage_metrics
         WHERE user_id = ? AND day >= ? AND day <= ?
         GROUP BY api_key_id`,
        input.userId,
        startDay,
        endDay,
      )
      .toArray();

    for (const row of dbKeyRows) {
      keyMap.set(row.api_key_id, {
        requests: Number(row.requests ?? 0),
        promptTokens: Number(row.prompt_tokens ?? 0),
        completionTokens: Number(row.completion_tokens ?? 0),
        errors: Number(row.errors ?? 0),
        failovers: Number(row.failovers ?? 0),
        lastUsedAtMs: Number(row.last_used_at_ms ?? 0),
      });
    }

    for (const delta of this.dirtyKeyUsage.values()) {
      if (delta.userId !== input.userId || delta.day < startDay || delta.day > endDay) continue;
      const cur = keyMap.get(delta.apiKeyId) ?? {
        requests: 0,
        promptTokens: 0,
        completionTokens: 0,
        errors: 0,
        failovers: 0,
        lastUsedAtMs: 0,
      };
      cur.requests += delta.requests;
      cur.promptTokens += delta.promptTokens;
      cur.completionTokens += delta.completionTokens;
      cur.errors += delta.errors;
      cur.failovers += delta.failovers;
      if (delta.lastUsedAtMs > cur.lastUsedAtMs) {
        cur.lastUsedAtMs = delta.lastUsedAtMs;
      }
      keyMap.set(delta.apiKeyId, cur);
    }

    const byApiKey: ApiKeyUsageBreakdown[] = Array.from(keyMap.entries())
      .map(([apiKeyId, v]) => ({
        apiKeyId,
        requests: v.requests,
        promptTokens: v.promptTokens,
        completionTokens: v.completionTokens,
        errors: v.errors,
        failovers: v.failovers,
        lastUsedAtMs: v.lastUsedAtMs > 0 ? v.lastUsedAtMs : 0,
      }))
      .sort((a, b) => b.requests - a.requests || a.apiKeyId.localeCompare(b.apiKeyId));

    // 3. Per-model breakdown across window
    const modelMap = new Map<
      string,
      {
        requests: number;
        promptTokens: number;
        completionTokens: number;
        cachedTokens: number;
        cacheHits: number;
        errors: number;
        failovers: number;
        latencySumMs: number;
      }
    >();

    const dbModelRows = this.sql
      .exec<{
        model_id: string;
        requests: number;
        prompt_tokens: number;
        completion_tokens: number;
        cached_tokens: number;
        cache_hits: number;
        errors: number;
        failovers: number;
        latency_sum_ms: number;
      }>(
        `SELECT model_id,
                SUM(requests) AS requests,
                SUM(prompt_tokens) AS prompt_tokens,
                SUM(completion_tokens) AS completion_tokens,
                SUM(cached_tokens) AS cached_tokens,
                SUM(cache_hits) AS cache_hits,
                SUM(errors) AS errors,
                SUM(failovers) AS failovers,
                SUM(latency_sum_ms) AS latency_sum_ms
         FROM model_usage_metrics
         WHERE user_id = ? AND day >= ? AND day <= ?
         GROUP BY model_id`,
        input.userId,
        startDay,
        endDay,
      )
      .toArray();

    for (const row of dbModelRows) {
      modelMap.set(row.model_id, {
        requests: Number(row.requests ?? 0),
        promptTokens: Number(row.prompt_tokens ?? 0),
        completionTokens: Number(row.completion_tokens ?? 0),
        cachedTokens: Number(row.cached_tokens ?? 0),
        cacheHits: Number(row.cache_hits ?? 0),
        errors: Number(row.errors ?? 0),
        failovers: Number(row.failovers ?? 0),
        latencySumMs: Number(row.latency_sum_ms ?? 0),
      });
    }

    for (const delta of this.dirtyModelUsage.values()) {
      if (delta.userId !== input.userId || delta.day < startDay || delta.day > endDay) continue;
      const cur = modelMap.get(delta.modelId) ?? {
        requests: 0,
        promptTokens: 0,
        completionTokens: 0,
        cachedTokens: 0,
        cacheHits: 0,
        errors: 0,
        failovers: 0,
        latencySumMs: 0,
      };
      cur.requests += delta.requests;
      cur.promptTokens += delta.promptTokens;
      cur.completionTokens += delta.completionTokens;
      cur.cachedTokens += delta.cachedTokens;
      cur.cacheHits += delta.cacheHits;
      cur.errors += delta.errors;
      cur.failovers += delta.failovers;
      cur.latencySumMs += delta.latencySumMs;
      modelMap.set(delta.modelId, cur);
    }

    const byModel: ModelUsageBreakdown[] = Array.from(modelMap.entries())
      .map(([modelId, v]) => ({
        modelId,
        requests: v.requests,
        promptTokens: v.promptTokens,
        completionTokens: v.completionTokens,
        cachedTokens: v.cachedTokens,
        cacheHits: v.cacheHits,
        errors: v.errors,
        failovers: v.failovers,
        latencySumMs: Math.round(v.latencySumMs),
        avgLatencyMs: v.requests > 0 ? Math.round(v.latencySumMs / v.requests) : 0,
      }))
      .sort((a, b) => b.requests - a.requests || a.modelId.localeCompare(b.modelId));

    // 4. Recent non-PII request logs (newest first, capped at 50; filtered to 24h window when days === 1)
    const currentUtcDay = utcDayBucket(nowMs);
    const isRolling24h = daysRequested === 1;
    const parsedDayStartMs = Date.parse(`${day}T00:00:00.000Z`);
    const window24hStartMs =
      day === currentUtcDay
        ? Math.round(nowMs - DAY_MS)
        : Number.isFinite(parsedDayStartMs)
          ? Math.round(parsedDayStartMs)
          : Math.round(nowMs - DAY_MS);
    const window24hEndMs =
      day === currentUtcDay ? null : Math.round(window24hStartMs + DAY_MS - 1);

    const dbLogRows = isRolling24h
      ? window24hEndMs !== null
        ? this.sql
            .exec<{
              timestamp_ms: number;
              api_key_id: string | null;
              model_requested: string;
              model_served: string;
              provider: string;
              status: number;
              latency_ms: number;
              prompt_tokens: number;
              completion_tokens: number;
              cached_tokens: number;
              cache_hit: number;
              failovers: number;
              redacted_count: number;
              web_search_sources: number;
              receipt_id: string | null;
            }>(
              `SELECT timestamp_ms, api_key_id, model_requested, model_served, provider,
                      status, latency_ms, prompt_tokens, completion_tokens, cached_tokens,
                      cache_hit, failovers, redacted_count, web_search_sources, receipt_id
               FROM recent_request_logs
               WHERE user_id = ? AND timestamp_ms >= ? AND timestamp_ms <= ?
               ORDER BY timestamp_ms DESC, id DESC
               LIMIT ?`,
              input.userId,
              window24hStartMs,
              window24hEndMs,
              RECENT_REQUEST_LOGS_LIMIT,
            )
            .toArray()
        : this.sql
            .exec<{
              timestamp_ms: number;
              api_key_id: string | null;
              model_requested: string;
              model_served: string;
              provider: string;
              status: number;
              latency_ms: number;
              prompt_tokens: number;
              completion_tokens: number;
              cached_tokens: number;
              cache_hit: number;
              failovers: number;
              redacted_count: number;
              web_search_sources: number;
              receipt_id: string | null;
            }>(
              `SELECT timestamp_ms, api_key_id, model_requested, model_served, provider,
                      status, latency_ms, prompt_tokens, completion_tokens, cached_tokens,
                      cache_hit, failovers, redacted_count, web_search_sources, receipt_id
               FROM recent_request_logs
               WHERE user_id = ? AND timestamp_ms >= ?
               ORDER BY timestamp_ms DESC, id DESC
               LIMIT ?`,
              input.userId,
              window24hStartMs,
              RECENT_REQUEST_LOGS_LIMIT,
            )
            .toArray()
      : this.sql
          .exec<{
            timestamp_ms: number;
            api_key_id: string | null;
            model_requested: string;
            model_served: string;
            provider: string;
            status: number;
            latency_ms: number;
            prompt_tokens: number;
            completion_tokens: number;
            cached_tokens: number;
            cache_hit: number;
            failovers: number;
            redacted_count: number;
            web_search_sources: number;
            receipt_id: string | null;
          }>(
            `SELECT timestamp_ms, api_key_id, model_requested, model_served, provider,
                    status, latency_ms, prompt_tokens, completion_tokens, cached_tokens,
                    cache_hit, failovers, redacted_count, web_search_sources, receipt_id
             FROM recent_request_logs
             WHERE user_id = ?
             ORDER BY timestamp_ms DESC, id DESC
             LIMIT ?`,
            input.userId,
            RECENT_REQUEST_LOGS_LIMIT,
          )
          .toArray();

    const persistedLogs: RecentRequestLogEntry[] = dbLogRows.map((row) => ({
      timestampMs: Number(row.timestamp_ms),
      apiKeyId: row.api_key_id ?? null,
      modelRequested: row.model_requested,
      modelServed: row.model_served,
      provider: row.provider,
      status: Number(row.status),
      latencyMs: Number(row.latency_ms),
      promptTokens: Number(row.prompt_tokens),
      completionTokens: Number(row.completion_tokens),
      cachedTokens: Number(row.cached_tokens),
      cacheHit: Number(row.cache_hit) === 1,
      failovers: Number(row.failovers),
      redactedCount: Number(row.redacted_count),
      webSearchSources: Number(row.web_search_sources),
      receiptId: row.receipt_id ?? null,
    }));

    const bufferedLogs: RecentRequestLogEntry[] = (this.pendingRecentLogs.get(input.userId) ?? [])
      .filter((entry) => {
        if (!isRolling24h) return true;
        if (entry.timestampMs < window24hStartMs) return false;
        if (window24hEndMs !== null && entry.timestampMs > window24hEndMs) return false;
        return true;
      })
      .map(({ userId: _u, ...rest }) => rest);

    const recentLogs = [...bufferedLogs, ...persistedLogs]
      .sort((a, b) => b.timestampMs - a.timestampMs)
      .slice(0, RECENT_REQUEST_LOGS_LIMIT);

    // 5. Rolling 24h hourly series + cross-midnight 24h breakdown augmentation when days === 1
    let hourlySeries: HourlyUsagePoint[] | undefined;
    let totalsInWindow: UsageWindowTotals = {
      requests: totRequests,
      promptTokens: totPromptTokens,
      completionTokens: totCompletionTokens,
      cachedTokens: totCachedTokens,
      cacheHits: totCacheHits,
      errors: totErrors,
      failovers: totFailovers,
      avgLatencyMs: totRequests > 0 ? Math.round(totLatencySumMs / totRequests) : 0,
      estimatedUsdSaved: Number(totUsdSaved.toFixed(6)),
    };

    if (isRolling24h) {
      const anchorHour = day === currentUtcDay ? utcHourBucket(nowMs) : `${day}T23`;
      const windowHours = buildHourWindowAscending(anchorHour, 24);
      const startHour = windowHours[0]!;
      const endHour = windowHours[windowHours.length - 1]!;

      const hourlyMap = new Map<
        string,
        {
          requests: number;
          promptTokens: number;
          completionTokens: number;
          cachedTokens: number;
          cacheHits: number;
          errors: number;
          failovers: number;
          latencySumMs: number;
          estimatedUsdSaved: number;
        }
      >();
      for (const h of windowHours) {
        hourlyMap.set(h, {
          requests: 0,
          promptTokens: 0,
          completionTokens: 0,
          cachedTokens: 0,
          cacheHits: 0,
          errors: 0,
          failovers: 0,
          latencySumMs: 0,
          estimatedUsdSaved: 0,
        });
      }

      const populatedHours = new Set<string>();
      const dbHourlyRows = this.sql
        .exec<{
          hour_bucket: string;
          requests: number;
          prompt_tokens: number;
          completion_tokens: number;
          cached_tokens: number;
          cache_hits: number;
          errors: number;
          failovers: number;
          latency_sum_ms: number;
          estimated_usd_saved: number;
        }>(
          `SELECT hour_bucket, requests, prompt_tokens, completion_tokens, cached_tokens,
                  cache_hits, errors, failovers, latency_sum_ms, estimated_usd_saved
           FROM hourly_usage_metrics
           WHERE user_id = ? AND hour_bucket >= ? AND hour_bucket <= ?`,
          input.userId,
          startHour,
          endHour,
        )
        .toArray();

      for (const row of dbHourlyRows) {
        const bucket = hourlyMap.get(row.hour_bucket);
        if (!bucket) continue;
        populatedHours.add(row.hour_bucket);
        bucket.requests += Number(row.requests ?? 0);
        bucket.promptTokens += Number(row.prompt_tokens ?? 0);
        bucket.completionTokens += Number(row.completion_tokens ?? 0);
        bucket.cachedTokens += Number(row.cached_tokens ?? 0);
        bucket.cacheHits += Number(row.cache_hits ?? 0);
        bucket.errors += Number(row.errors ?? 0);
        bucket.failovers += Number(row.failovers ?? 0);
        bucket.latencySumMs += Number(row.latency_sum_ms ?? 0);
        bucket.estimatedUsdSaved += Number(row.estimated_usd_saved ?? 0);
      }

      for (const delta of this.dirtyHourlyUsage.values()) {
        if (delta.userId !== input.userId || delta.hour < startHour || delta.hour > endHour) {
          continue;
        }
        const bucket = hourlyMap.get(delta.hour);
        if (!bucket) continue;
        populatedHours.add(delta.hour);
        bucket.requests += delta.requests;
        bucket.promptTokens += delta.promptTokens;
        bucket.completionTokens += delta.completionTokens;
        bucket.cachedTokens += delta.cachedTokens;
        bucket.cacheHits += delta.cacheHits;
        bucket.errors += delta.errors;
        bucket.failovers += delta.failovers;
        bucket.latencySumMs += delta.latencySumMs;
        bucket.estimatedUsdSaved += delta.estimatedUsdSaved;
      }

      // Gracefully backfill hours with 0 hourly_usage_metrics rows from recent_request_logs in last 24h
      for (const log of recentLogs) {
        const logHour = utcHourBucket(log.timestampMs);
        if (populatedHours.has(logHour)) continue;
        const bucket = hourlyMap.get(logHour);
        if (!bucket) continue;
        bucket.requests += 1;
        bucket.promptTokens += log.promptTokens;
        bucket.completionTokens += log.completionTokens;
        bucket.cachedTokens += log.cachedTokens;
        bucket.cacheHits += log.cacheHit ? 1 : 0;
        bucket.errors += log.status >= 400 ? 1 : 0;
        bucket.failovers += log.failovers;
        bucket.latencySumMs += log.latencyMs;
        bucket.estimatedUsdSaved += estimateListPriceSavingsUsd(
          log.modelServed,
          log.promptTokens,
          log.completionTokens,
        );
      }

      let hRequests = 0;
      let hPromptTokens = 0;
      let hCompletionTokens = 0;
      let hCachedTokens = 0;
      let hCacheHits = 0;
      let hErrors = 0;
      let hFailovers = 0;
      let hLatencySumMs = 0;
      let hUsdSaved = 0;

      hourlySeries = windowHours.map((h) => {
        const b = hourlyMap.get(h)!;
        hRequests += b.requests;
        hPromptTokens += b.promptTokens;
        hCompletionTokens += b.completionTokens;
        hCachedTokens += b.cachedTokens;
        hCacheHits += b.cacheHits;
        hErrors += b.errors;
        hFailovers += b.failovers;
        hLatencySumMs += b.latencySumMs;
        hUsdSaved += b.estimatedUsdSaved;
        return {
          hour: h,
          requests: b.requests,
          promptTokens: b.promptTokens,
          completionTokens: b.completionTokens,
          cachedTokens: b.cachedTokens,
          cacheHits: b.cacheHits,
          errors: b.errors,
          failovers: b.failovers,
          avgLatencyMs: b.requests > 0 ? Math.round(b.latencySumMs / b.requests) : 0,
          estimatedUsdSaved: Number(b.estimatedUsdSaved.toFixed(6)),
        };
      });

      if (hRequests > 0 || hFailovers > 0) {
        totalsInWindow = {
          requests: hRequests,
          promptTokens: hPromptTokens,
          completionTokens: hCompletionTokens,
          cachedTokens: hCachedTokens,
          cacheHits: hCacheHits,
          errors: hErrors,
          failovers: hFailovers,
          avgLatencyMs: hRequests > 0 ? Math.round(hLatencySumMs / hRequests) : 0,
          estimatedUsdSaved: Number(hUsdSaved.toFixed(6)),
        };
      } else if (totRequests === 0 && totFailovers === 0 && (state.requestsToday > 0 || state.failoversDodgedToday > 0)) {
        totalsInWindow = {
          requests: state.requestsToday,
          promptTokens: state.promptTokensToday,
          completionTokens: state.completionTokensToday,
          cachedTokens: 0,
          cacheHits: 0,
          errors: 0,
          failovers: state.failoversDodgedToday,
          avgLatencyMs: 0,
          estimatedUsdSaved: Number(state.estimatedUsdSavedToday.toFixed(6)),
        };
      }

      // Include yesterday's portion of the rolling 24h window in byApiKey / byModel without leaking >24h rows
      let augmentedKeys = false;
      let augmentedModels = false;
      for (const log of recentLogs) {
        if (utcDayBucket(log.timestampMs) >= day) continue;
        if (log.apiKeyId) {
          const cur = keyMap.get(log.apiKeyId) ?? {
            requests: 0,
            promptTokens: 0,
            completionTokens: 0,
            errors: 0,
            failovers: 0,
            lastUsedAtMs: 0,
          };
          cur.requests += 1;
          cur.promptTokens += log.promptTokens;
          cur.completionTokens += log.completionTokens;
          cur.errors += log.status >= 400 ? 1 : 0;
          cur.failovers += log.failovers;
          if (log.timestampMs > cur.lastUsedAtMs) {
            cur.lastUsedAtMs = log.timestampMs;
          }
          keyMap.set(log.apiKeyId, cur);
          augmentedKeys = true;
        }
        if (log.modelServed) {
          const cur = modelMap.get(log.modelServed) ?? {
            requests: 0,
            promptTokens: 0,
            completionTokens: 0,
            cachedTokens: 0,
            cacheHits: 0,
            errors: 0,
            failovers: 0,
            latencySumMs: 0,
          };
          cur.requests += 1;
          cur.promptTokens += log.promptTokens;
          cur.completionTokens += log.completionTokens;
          cur.cachedTokens += log.cachedTokens;
          cur.cacheHits += log.cacheHit ? 1 : 0;
          cur.errors += log.status >= 400 ? 1 : 0;
          cur.failovers += log.failovers;
          cur.latencySumMs += log.latencyMs;
          modelMap.set(log.modelServed, cur);
          augmentedModels = true;
        }
      }
      if (augmentedKeys) {
        byApiKey.splice(
          0,
          byApiKey.length,
          ...Array.from(keyMap.entries())
            .map(([apiKeyId, v]) => ({
              apiKeyId,
              requests: v.requests,
              promptTokens: v.promptTokens,
              completionTokens: v.completionTokens,
              errors: v.errors,
              failovers: v.failovers,
              lastUsedAtMs: v.lastUsedAtMs > 0 ? v.lastUsedAtMs : 0,
            }))
            .sort((a, b) => b.requests - a.requests || a.apiKeyId.localeCompare(b.apiKeyId)),
        );
      }
      if (augmentedModels) {
        byModel.splice(
          0,
          byModel.length,
          ...Array.from(modelMap.entries())
            .map(([modelId, v]) => ({
              modelId,
              requests: v.requests,
              promptTokens: v.promptTokens,
              completionTokens: v.completionTokens,
              cachedTokens: v.cachedTokens,
              cacheHits: v.cacheHits,
              errors: v.errors,
              failovers: v.failovers,
              latencySumMs: Math.round(v.latencySumMs),
              avgLatencyMs: v.requests > 0 ? Math.round(v.latencySumMs / v.requests) : 0,
            }))
            .sort((a, b) => b.requests - a.requests || a.modelId.localeCompare(b.modelId)),
        );
      }
    }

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
      upstreamRateLimits,
      daysRequested,
      dailySeries,
      ...(hourlySeries !== undefined ? { hourlySeries } : {}),
      byApiKey,
      byModel,
      recentLogs,
      totalsInWindow,
    };
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/api-key-usage') {
      const { apiKeyId, userId, nowMs } = await request.json() as {
        apiKeyId: string; userId: string; nowMs: number;
      };
      if (!apiKeyId || !userId || !Number.isSafeInteger(nowMs)) return new Response(null, { status: 400 });
      await this.enqueueApiKeyUsage(apiKeyId, userId, nowMs);
      return new Response(null, { status: 204 });
    }
    if (request.method === 'POST' && url.pathname === '/acquire') {
      const payload = (await request.json()) as AcquireQuotaAttempt;
      return Response.json(await this.acquire(payload));
    }
    if (request.method === 'POST' && url.pathname === '/acquire-with-cooldowns') {
      const payload = (await request.json()) as AcquireQuotaAttempt;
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
  readonly apiKeyId?: string | null;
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
  private lastMinute = -1;
  private lastDay = '';
  private readonly expired = new Map<string, InMemoryLease>();
  private readonly recorded = new Map<string, true>();
  private readonly leases = new Map<string, InMemoryLease>();
  private readonly userMinuteReq = new Map<string, number>();
  private readonly userDayReq = new Map<string, number>();
  private readonly userDayTokens = new Map<string, number>();
  private readonly keyDayReq = new Map<string, number>();
  private readonly keyDayTokens = new Map<string, number>();
  private readonly globalDayReq = new Map<string, number>();
  private readonly globalDayTokens = new Map<string, number>();
  private readonly dailyTelemetry = new Map<string, InMemoryDailyTelemetry>();
  private readonly dailyUsage = new Map<string, DirtyDailyUsageDelta>();
  private readonly hourlyUsage = new Map<string, DirtyHourlyUsageDelta>();
  private readonly keyUsage = new Map<string, DirtyKeyUsageDelta>();
  private readonly modelUsage = new Map<string, DirtyModelUsageDelta>();
  private readonly recentLogsByUser = new Map<string, RecentRequestLogEntry[]>();
  private readonly cooldowns = new Map<string, InMemoryCooldown>();
  private readonly fallbackRateLimits = new Map<string, ProviderRateLimitSnapshot>();

  acquire(env: GatewayBindings, input: AcquireQuotaInput): AcquireQuotaResult {
    const nowMs = input.nowMs ?? Date.now();
    const ttlMs = Math.max(1_000, Math.min(300_000, Math.round(input.ttlMs ?? DEFAULT_LEASE_TTL_MS)));
    const estimatedTokens = Math.max(0, Math.round(input.estimatedTokens));
    const quotaSource: QuotaSource = input.quotaSource ?? 'sandbox';
    const day = utcDayBucket(nowMs);
    const minute = minuteBucket(nowMs);
    const limits = resolveLimits(env, quotaSource, input.limits);

    if (minute !== this.lastMinute) {
      this.userMinuteReq.clear();
      this.lastMinute = minute;
      for (const [id, lease] of this.expired) {
        if (lease.expiresAtMs + DAY_MS <= nowMs) this.expired.delete(id);
      }
    }
    if (day !== this.lastDay) {
      this.lastDay = day;
      for (const counters of [this.userDayReq, this.userDayTokens, this.keyDayReq,
        this.keyDayTokens, this.globalDayReq, this.globalDayTokens]) {
        for (const key of counters.keys()) {
          if (!key.endsWith(day)) counters.delete(key);
        }
      }
      const cutoffDay = subtractDaysFromDayBucket(day, TELEMETRY_RETENTION_DAYS);
      for (const key of this.dailyTelemetry.keys()) {
        const sep = key.lastIndexOf(':');
        if (sep !== -1 && key.slice(sep + 1) < cutoffDay) this.dailyTelemetry.delete(key);
      }
      for (const [k, v] of this.dailyUsage) {
        if (v.day < cutoffDay) this.dailyUsage.delete(k);
      }
      for (const [k, v] of this.keyUsage) {
        if (v.day < cutoffDay) this.keyUsage.delete(k);
      }
      for (const [k, v] of this.modelUsage) {
        if (v.day < cutoffDay) this.modelUsage.delete(k);
      }
      const cutoffHour = subtractHoursFromHourBucket(utcHourBucket(nowMs), TELEMETRY_HOURLY_RETENTION_HOURS);
      for (const [k, v] of this.hourlyUsage) {
        if (v.hour < cutoffHour) this.hourlyUsage.delete(k);
      }
      for (const [k, cd] of this.cooldowns) {
        if (cd.cooldownUntilMs <= nowMs) this.cooldowns.delete(k);
      }
      for (const [k, snap] of this.fallbackRateLimits) {
        if (nowMs - snap.observedAtMs > DAY_MS) this.fallbackRateLimits.delete(k);
      }
    }
    for (const [id, lease] of this.leases.entries()) {
      if (lease.expiresAtMs <= nowMs) {
        this.leases.delete(id);
        if (lease.expiresAtMs + DAY_MS > nowMs) rememberLease(this.expired, id, lease);
      }
    }

    const minKey = `${input.userId}:${minute}`;
    const keyMinKey = input.apiKeyId ? `key:${input.apiKeyId}:${minute}` : null;
    const userDayKey = `${input.userId}:${day}`;
    const keyDayKey = input.apiKeyId ? `${input.userId}:${input.apiKeyId}:${day}` : null;
    const usePerKeyDailyBudget =
      Boolean(keyDayKey) &&
      isUserOwnedQuotaSource(quotaSource) &&
      (input.limits?.rpd !== undefined || input.limits?.tpd !== undefined);
    const userRpmUsed = this.userMinuteReq.get(minKey) ?? 0;
    const keyRpmUsed = keyMinKey ? (this.userMinuteReq.get(keyMinKey) ?? 0) : 0;
    const accountRpmCap = Math.max(limits.rpm, resolveLimits(env, quotaSource).rpm);
    const userRpdUsed =
      usePerKeyDailyBudget && keyDayKey
        ? (this.keyDayReq.get(keyDayKey) ?? 0)
        : (this.userDayReq.get(userDayKey) ?? 0);
    const userCommitted =
      usePerKeyDailyBudget && keyDayKey
        ? (this.keyDayTokens.get(keyDayKey) ?? 0)
        : (this.userDayTokens.get(userDayKey) ?? 0);
    const globalRpdUsed = this.globalDayReq.get(day) ?? 0;
    const globalCommitted = this.globalDayTokens.get(day) ?? 0;

    let userReserved = 0;
    let globalReserved = 0;
    for (const lease of this.leases.values()) {
      if (lease.dayBucket !== day) continue;
      if (usePerKeyDailyBudget) {
        if (lease.userId === input.userId && lease.apiKeyId === input.apiKeyId) {
          userReserved += lease.estimatedTokens;
        }
      } else if (lease.userId === input.userId) {
        userReserved += lease.estimatedTokens;
      }
      if (lease.quotaSource === 'sandbox') globalReserved += lease.estimatedTokens;
    }

    const effectiveRpmLimit = keyMinKey ? Math.min(limits.rpm, accountRpmCap) : limits.rpm;
    const minResetSeconds = secondsUntilNextMinute(nowMs);
    const dayResetSeconds = secondsUntilNextUtcDay(nowMs);
    const effectiveRpmRemainingBefore = keyMinKey
      ? Math.min(Math.max(0, limits.rpm - keyRpmUsed), Math.max(0, accountRpmCap - userRpmUsed))
      : Math.max(0, limits.rpm - userRpmUsed);

    const remainingBefore: QuotaRemainingSnapshot = {
      rpm: effectiveRpmRemainingBefore,
      rpd: limits.enforceDailyUserCaps
        ? Math.max(0, limits.rpd - userRpdUsed)
        : Number.MAX_SAFE_INTEGER,
      tpd: limits.enforceDailyUserCaps
        ? Math.max(0, limits.tpd - (userCommitted + userReserved))
        : Number.MAX_SAFE_INTEGER,
      globalRpd: Math.max(0, limits.globalDailyRequests - globalRpdUsed),
      globalTpd: Math.max(0, limits.globalDailyTokens - (globalCommitted + globalReserved)),
    };

    if (keyMinKey) {
      if (keyRpmUsed + 1 > limits.rpm || userRpmUsed + 1 > accountRpmCap) {
        return {
          allowed: false,
          reason: 'user_rpm_exceeded',
          retryAfterSeconds: minResetSeconds,
          remaining: remainingBefore,
          rateLimit: {
            limit: effectiveRpmLimit,
            remaining: 0,
            resetSeconds: minResetSeconds,
            policy: `${effectiveRpmLimit};w=60`,
          },
        };
      }
    } else if (userRpmUsed + 1 > limits.rpm) {
      return {
        allowed: false,
        reason: 'user_rpm_exceeded',
        retryAfterSeconds: minResetSeconds,
        remaining: remainingBefore,
        rateLimit: {
          limit: effectiveRpmLimit,
          remaining: 0,
          resetSeconds: minResetSeconds,
          policy: `${effectiveRpmLimit};w=60`,
        },
      };
    }

    if (limits.enforceDailyUserCaps) {
      if (userRpdUsed + 1 > limits.rpd) {
        return {
          allowed: false,
          reason: 'user_rpd_exceeded',
          retryAfterSeconds: dayResetSeconds,
          remaining: remainingBefore,
          rateLimit: {
            limit: limits.rpd,
            remaining: 0,
            resetSeconds: dayResetSeconds,
            policy: `${limits.rpd};w=86400`,
          },
        };
      }
      if (userCommitted + userReserved + estimatedTokens > limits.tpd) {
        return {
          allowed: false,
          reason: 'user_tpd_exceeded',
          retryAfterSeconds: dayResetSeconds,
          remaining: remainingBefore,
          rateLimit: {
            limit: limits.tpd,
            remaining: 0,
            resetSeconds: dayResetSeconds,
            policy: `${limits.tpd};w=86400`,
          },
        };
      }
    }

    if (quotaSource === 'sandbox') {
      if (globalRpdUsed + 1 > limits.globalDailyRequests) {
        return {
          allowed: false,
          reason: 'global_rpd_exceeded',
          retryAfterSeconds: dayResetSeconds,
          remaining: remainingBefore,
          rateLimit: {
            limit: limits.globalDailyRequests,
            remaining: 0,
            resetSeconds: dayResetSeconds,
            policy: `${limits.globalDailyRequests};w=86400`,
          },
        };
      }
      if (globalCommitted + globalReserved + estimatedTokens > limits.globalDailyTokens) {
        return {
          allowed: false,
          reason: 'global_tpd_exceeded',
          retryAfterSeconds: dayResetSeconds,
          remaining: remainingBefore,
          rateLimit: {
            limit: limits.globalDailyTokens,
            remaining: 0,
            resetSeconds: dayResetSeconds,
            policy: `${limits.globalDailyTokens};w=86400`,
          },
        };
      }
    }

    const leaseId = generateLeaseId();
    const expiresAtMs = nowMs + ttlMs;
    this.leases.set(leaseId, {
      leaseId,
      userId: input.userId,
      apiKeyId: input.apiKeyId ?? null,
      quotaSource,
      estimatedTokens,
      dayBucket: day,
      expiresAtMs,
    });
    this.userMinuteReq.set(minKey, userRpmUsed + 1);
    if (keyMinKey) {
      this.userMinuteReq.set(keyMinKey, keyRpmUsed + 1);
    }
    this.userDayReq.set(userDayKey, (this.userDayReq.get(userDayKey) ?? 0) + 1);
    if (keyDayKey) {
      this.keyDayReq.set(keyDayKey, (this.keyDayReq.get(keyDayKey) ?? 0) + 1);
    }
    if (quotaSource === 'sandbox') {
      this.globalDayReq.set(day, globalRpdUsed + 1);
    }

    const effectiveRpmRemainingAfter = keyMinKey
      ? Math.min(Math.max(0, limits.rpm - (keyRpmUsed + 1)), Math.max(0, accountRpmCap - (userRpmUsed + 1)))
      : Math.max(0, limits.rpm - (userRpmUsed + 1));

    return {
      allowed: true,
      leaseId,
      expiresAtMs,
      remaining: {
        rpm: effectiveRpmRemainingAfter,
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
      rateLimit: {
        limit: effectiveRpmLimit,
        remaining: effectiveRpmRemainingAfter,
        resetSeconds: minResetSeconds,
        policy: `${effectiveRpmLimit};w=60`,
      },
    };
  }

  release(input: ReleaseQuotaInput): ReleaseQuotaResult {
    const nowMs = input.nowMs ?? Date.now();
    const active = this.leases.get(input.leaseId);
    // Expiry releases the reservation, but a delayed stream settlement still owns its usage.
    const lease = active ?? this.expired.get(input.leaseId);
    const effectiveUserId = lease?.userId ?? input.userId;
    const normalizedRateLimit = effectiveUserId
      ? normalizeRateLimitSnapshot(
          input.upstreamRateLimit,
          input.upstreamRateLimit?.provider ?? '',
          nowMs,
        )
      : null;
    if (normalizedRateLimit && effectiveUserId) {
      const rlKey = `${effectiveUserId}::${normalizedRateLimit.provider}`;
      const existingRl = this.fallbackRateLimits.get(rlKey);
      if (!existingRl || normalizedRateLimit.observedAtMs >= existingRl.observedAtMs) {
        this.fallbackRateLimits.set(rlKey, normalizedRateLimit);
      }
    }
    if (!lease) {
      return { released: false, reconciledTokens: 0, userDayTokens: 0, globalDayTokens: 0 };
    }
    this.leases.delete(input.leaseId);
    this.expired.delete(input.leaseId);
    const actualTokens = Math.max(0, Math.round(input.actualTokens));
    const userDayKey = `${lease.userId}:${lease.dayBucket}`;
    const nextUser = (this.userDayTokens.get(userDayKey) ?? 0) + actualTokens;
    this.userDayTokens.set(userDayKey, nextUser);
    const keyIdForRelease = lease.apiKeyId ?? input.apiKeyId ?? null;
    if (keyIdForRelease && actualTokens > 0) {
      const keyDayKey = `${lease.userId}:${keyIdForRelease}:${lease.dayBucket}`;
      this.keyDayTokens.set(keyDayKey, (this.keyDayTokens.get(keyDayKey) ?? 0) + actualTokens);
    }

    let nextGlobal = this.globalDayTokens.get(lease.dayBucket) ?? 0;
    if (lease.quotaSource === 'sandbox') {
      nextGlobal += actualTokens;
      this.globalDayTokens.set(lease.dayBucket, nextGlobal);
    }
    return {
      released: Boolean(active),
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
      apiKeyId: input.apiKeyId ?? null,
      leaseId: input.leaseId,
      actualTokens: input.actualTokens,
      nowMs: input.nowMs,
    });
    if (!this.recorded.has(input.leaseId)) {
      this.recordCompletedCall(input);
      rememberLease(this.recorded, input.leaseId, true);
    }
    return { release };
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
    const normalizedRateLimit = normalizeRateLimitSnapshot(
      input.upstreamRateLimit,
      input.provider,
      nowMs,
    );
    if (normalizedRateLimit) {
      const rlKey = `${input.userId}::${normalizedRateLimit.provider}`;
      const existingRl = this.fallbackRateLimits.get(rlKey);
      if (!existingRl || normalizedRateLimit.observedAtMs >= existingRl.observedAtMs) {
        this.fallbackRateLimits.set(rlKey, normalizedRateLimit);
      }
    }
    return {
      provider: input.provider,
      keyLabel,
      reason: effectiveReason,
      cooldownUntilMs: effectiveUntilMs,
      remainingSeconds: Math.max(1, Math.ceil((effectiveUntilMs - nowMs) / 1000)),
    };
  }

  clearCooldown(input: ClearCooldownInput): ClearCooldownResult {
    const clearAll = input.clearAll === true || !input.provider;
    const trimmedProvider = input.provider?.trim() || null;
    const trimmedLabel = clearAll ? null : input.keyLabel?.trim() || null;
    let clearedCount = 0;
    if (clearAll || !trimmedProvider) {
      for (const [key, item] of this.cooldowns.entries()) {
        if (item.userId === input.userId) {
          this.cooldowns.delete(key);
          clearedCount++;
        }
      }
      return {
        cleared: clearedCount > 0,
        provider: null,
        keyLabel: null,
        clearedCount,
      };
    }
    if (trimmedLabel) {
      const key = `${input.userId}:${trimmedProvider}:${trimmedLabel}`;
      if (this.cooldowns.delete(key)) {
        clearedCount = 1;
      }
    } else {
      for (const [key, item] of this.cooldowns.entries()) {
        if (item.userId === input.userId && item.provider === trimmedProvider) {
          this.cooldowns.delete(key);
          clearedCount++;
        }
      }
    }
    return {
      cleared: clearedCount > 0,
      provider: trimmedProvider,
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
    const cachedTokens = Math.max(0, Math.round(input.cachedTokens ?? 0));
    const cacheHit = input.cacheHit === true;
    const status =
      typeof input.status === 'number' && Number.isFinite(input.status)
        ? Math.round(input.status)
        : input.isError
          ? 500
          : 200;
    const isError = input.isError === true || status >= 400;
    const latencyMs = Math.max(0, Math.round(input.latencyMs ?? 0));
    const failoversDodged = Math.max(0, Math.round(input.failoversDodged ?? 0));
    const redactedCount = Math.max(0, Math.round(input.redactedCount ?? 0));
    const webSearchSources = Math.max(0, Math.round(input.webSearchSources ?? 0));
    const usdSaved = estimateListPriceSavingsUsd(input.modelId, promptTokens, completionTokens);
    const apiKeyId = input.apiKeyId?.trim() || null;

    existing.requestsToday += 1;
    existing.promptTokensToday += promptTokens;
    existing.completionTokensToday += completionTokens;
    existing.failoversDodgedToday += failoversDodged;
    existing.estimatedUsdSavedToday = Number((existing.estimatedUsdSavedToday + usdSaved).toFixed(6));
    existing.byProvider[input.provider] = (existing.byProvider[input.provider] ?? 0) + 1;
    this.dailyTelemetry.set(key, existing);

    const du = this.dailyUsage.get(key) ?? {
      day,
      userId: input.userId,
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      cachedTokens: 0,
      cacheHits: 0,
      errors: 0,
      failovers: 0,
      latencySumMs: 0,
      estimatedUsdSaved: 0,
    };
    du.requests += 1;
    du.promptTokens += promptTokens;
    du.completionTokens += completionTokens;
    du.cachedTokens += cachedTokens;
    du.cacheHits += cacheHit ? 1 : 0;
    du.errors += isError ? 1 : 0;
    du.failovers += failoversDodged;
    du.latencySumMs += latencyMs;
    du.estimatedUsdSaved += usdSaved;
    this.dailyUsage.set(key, du);

    const hour = utcHourBucket(nowMs);
    const hKey = `${input.userId}:${hour}`;
    const hu = this.hourlyUsage.get(hKey) ?? {
      hour,
      userId: input.userId,
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      cachedTokens: 0,
      cacheHits: 0,
      errors: 0,
      failovers: 0,
      latencySumMs: 0,
      estimatedUsdSaved: 0,
    };
    hu.requests += 1;
    hu.promptTokens += promptTokens;
    hu.completionTokens += completionTokens;
    hu.cachedTokens += cachedTokens;
    hu.cacheHits += cacheHit ? 1 : 0;
    hu.errors += isError ? 1 : 0;
    hu.failovers += failoversDodged;
    hu.latencySumMs += latencyMs;
    hu.estimatedUsdSaved += usdSaved;
    this.hourlyUsage.set(hKey, hu);

    if (apiKeyId) {
      const kKey = `${input.userId}:${day}:${apiKeyId}`;
      const ku = this.keyUsage.get(kKey) ?? {
        day,
        userId: input.userId,
        apiKeyId,
        requests: 0,
        promptTokens: 0,
        completionTokens: 0,
        errors: 0,
        failovers: 0,
        lastUsedAtMs: 0,
      };
      ku.requests += 1;
      ku.promptTokens += promptTokens;
      ku.completionTokens += completionTokens;
      ku.errors += isError ? 1 : 0;
      ku.failovers += failoversDodged;
      if (nowMs > ku.lastUsedAtMs) ku.lastUsedAtMs = nowMs;
      this.keyUsage.set(kKey, ku);
    }

    const mKey = `${input.userId}:${day}:${input.modelId}`;
    const mu = this.modelUsage.get(mKey) ?? {
      day,
      userId: input.userId,
      modelId: input.modelId,
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      cachedTokens: 0,
      cacheHits: 0,
      errors: 0,
      failovers: 0,
      latencySumMs: 0,
    };
    mu.requests += 1;
    mu.promptTokens += promptTokens;
    mu.completionTokens += completionTokens;
    mu.cachedTokens += cachedTokens;
    mu.cacheHits += cacheHit ? 1 : 0;
    mu.errors += isError ? 1 : 0;
    mu.failovers += failoversDodged;
    mu.latencySumMs += latencyMs;
    this.modelUsage.set(mKey, mu);

    const logs = this.recentLogsByUser.get(input.userId) ?? [];
    logs.unshift({
      timestampMs: nowMs,
      apiKeyId,
      modelRequested: input.modelRequested?.trim() || input.modelId,
      modelServed: input.modelId,
      provider: input.provider,
      status,
      latencyMs,
      promptTokens,
      completionTokens,
      cachedTokens,
      cacheHit,
      failovers: failoversDodged,
      redactedCount,
      webSearchSources,
      receiptId: input.receiptId?.trim() || null,
    });
    if (logs.length > RECENT_REQUEST_LOGS_LIMIT) {
      logs.length = RECENT_REQUEST_LOGS_LIMIT;
    }
    this.recentLogsByUser.set(input.userId, logs);

    // Prune older than 35 days / 48 hours
    const cutoffDay = subtractDaysFromDayBucket(day, TELEMETRY_RETENTION_DAYS);
    for (const [k, v] of this.dailyUsage.entries()) {
      if (v.day < cutoffDay) this.dailyUsage.delete(k);
    }
    const cutoffHour = subtractHoursFromHourBucket(hour, TELEMETRY_HOURLY_RETENTION_HOURS);
    for (const [k, v] of this.hourlyUsage.entries()) {
      if (v.hour < cutoffHour) this.hourlyUsage.delete(k);
    }
    for (const [k, v] of this.keyUsage.entries()) {
      if (v.day < cutoffDay) this.keyUsage.delete(k);
    }
    for (const [k, v] of this.modelUsage.entries()) {
      if (v.day < cutoffDay) this.modelUsage.delete(k);
    }

    const normalizedRateLimit = normalizeRateLimitSnapshot(
      input.upstreamRateLimit,
      input.provider,
      nowMs,
    );
    if (normalizedRateLimit) {
      const rlKey = `${input.userId}::${normalizedRateLimit.provider}`;
      const existingRl = this.fallbackRateLimits.get(rlKey);
      if (!existingRl || normalizedRateLimit.observedAtMs >= existingRl.observedAtMs) {
        this.fallbackRateLimits.set(rlKey, normalizedRateLimit);
      }
    }
    for (const [k, snap] of this.fallbackRateLimits.entries()) {
      if (nowMs - snap.observedAtMs > DAY_MS) {
        this.fallbackRateLimits.delete(k);
      }
    }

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
    const count = Math.max(1, Math.round(input.count ?? 1));
    existing.failoversDodgedToday += count;
    this.dailyTelemetry.set(key, existing);

    const du = this.dailyUsage.get(key) ?? {
      day,
      userId: input.userId,
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      cachedTokens: 0,
      cacheHits: 0,
      errors: 0,
      failovers: 0,
      latencySumMs: 0,
      estimatedUsdSaved: 0,
    };
    du.failovers += count;
    this.dailyUsage.set(key, du);

    const hour = utcHourBucket(nowMs);
    const hKey = `${input.userId}:${hour}`;
    const hu = this.hourlyUsage.get(hKey) ?? {
      hour,
      userId: input.userId,
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      cachedTokens: 0,
      cacheHits: 0,
      errors: 0,
      failovers: 0,
      latencySumMs: 0,
      estimatedUsdSaved: 0,
    };
    hu.failovers += count;
    this.hourlyUsage.set(hKey, hu);
    return this.getDailyTelemetry({ userId: input.userId, day, nowMs });
  }

  getDailyTelemetry(input: GetDailyTelemetryInput): UserDailyTelemetry {
    const nowMs = input.nowMs ?? Date.now();
    const day = normalizeDayBucket(input.day, nowMs);
    const daysRequested = clampTelemetryDays(input.days);
    const windowDays = buildDayWindowAscending(day, daysRequested);
    const startDay = windowDays[0]!;
    const endDay = windowDays[windowDays.length - 1]!;
    const existing = this.dailyTelemetry.get(`${input.userId}:${day}`);

    let totRequests = 0;
    let totPromptTokens = 0;
    let totCompletionTokens = 0;
    let totCachedTokens = 0;
    let totCacheHits = 0;
    let totErrors = 0;
    let totFailovers = 0;
    let totLatencySumMs = 0;
    let totUsdSaved = 0;

    const dailySeries: DailyUsageSeriesPoint[] = windowDays.map((d) => {
      const b = this.dailyUsage.get(`${input.userId}:${d}`);
      const requests = b?.requests ?? 0;
      const promptTokens = b?.promptTokens ?? 0;
      const completionTokens = b?.completionTokens ?? 0;
      const cachedTokens = b?.cachedTokens ?? 0;
      const cacheHits = b?.cacheHits ?? 0;
      const errors = b?.errors ?? 0;
      const failovers = b?.failovers ?? 0;
      const latencySumMs = b?.latencySumMs ?? 0;
      const estimatedUsdSaved = b?.estimatedUsdSaved ?? 0;

      totRequests += requests;
      totPromptTokens += promptTokens;
      totCompletionTokens += completionTokens;
      totCachedTokens += cachedTokens;
      totCacheHits += cacheHits;
      totErrors += errors;
      totFailovers += failovers;
      totLatencySumMs += latencySumMs;
      totUsdSaved += estimatedUsdSaved;

      return {
        day: d,
        requests,
        promptTokens,
        completionTokens,
        cachedTokens,
        cacheHits,
        errors,
        failovers,
        latencySumMs: Math.round(latencySumMs),
        avgLatencyMs: requests > 0 ? Math.round(latencySumMs / requests) : 0,
        estimatedUsdSaved: Number(estimatedUsdSaved.toFixed(6)),
      };
    });

    const keyAgg = new Map<
      string,
      { requests: number; promptTokens: number; completionTokens: number; errors: number; failovers: number; lastUsedAtMs: number }
    >();
    for (const v of this.keyUsage.values()) {
      if (v.userId !== input.userId || v.day < startDay || v.day > endDay) continue;
      const cur = keyAgg.get(v.apiKeyId) ?? {
        requests: 0,
        promptTokens: 0,
        completionTokens: 0,
        errors: 0,
        failovers: 0,
        lastUsedAtMs: 0,
      };
      cur.requests += v.requests;
      cur.promptTokens += v.promptTokens;
      cur.completionTokens += v.completionTokens;
      cur.errors += v.errors;
      cur.failovers += v.failovers;
      if (v.lastUsedAtMs > cur.lastUsedAtMs) cur.lastUsedAtMs = v.lastUsedAtMs;
      keyAgg.set(v.apiKeyId, cur);
    }

    const byApiKey: ApiKeyUsageBreakdown[] = Array.from(keyAgg.entries())
      .map(([apiKeyId, v]) => ({
        apiKeyId,
        requests: v.requests,
        promptTokens: v.promptTokens,
        completionTokens: v.completionTokens,
        errors: v.errors,
        failovers: v.failovers,
        lastUsedAtMs: v.lastUsedAtMs > 0 ? v.lastUsedAtMs : 0,
      }))
      .sort((a, b) => b.requests - a.requests || a.apiKeyId.localeCompare(b.apiKeyId));

    const modelAgg = new Map<
      string,
      {
        requests: number;
        promptTokens: number;
        completionTokens: number;
        cachedTokens: number;
        cacheHits: number;
        errors: number;
        failovers: number;
        latencySumMs: number;
      }
    >();
    for (const v of this.modelUsage.values()) {
      if (v.userId !== input.userId || v.day < startDay || v.day > endDay) continue;
      const cur = modelAgg.get(v.modelId) ?? {
        requests: 0,
        promptTokens: 0,
        completionTokens: 0,
        cachedTokens: 0,
        cacheHits: 0,
        errors: 0,
        failovers: 0,
        latencySumMs: 0,
      };
      cur.requests += v.requests;
      cur.promptTokens += v.promptTokens;
      cur.completionTokens += v.completionTokens;
      cur.cachedTokens += v.cachedTokens;
      cur.cacheHits += v.cacheHits;
      cur.errors += v.errors;
      cur.failovers += v.failovers;
      cur.latencySumMs += v.latencySumMs;
      modelAgg.set(v.modelId, cur);
    }

    const byModel: ModelUsageBreakdown[] = Array.from(modelAgg.entries())
      .map(([modelId, v]) => ({
        modelId,
        requests: v.requests,
        promptTokens: v.promptTokens,
        completionTokens: v.completionTokens,
        cachedTokens: v.cachedTokens,
        cacheHits: v.cacheHits,
        errors: v.errors,
        failovers: v.failovers,
        latencySumMs: Math.round(v.latencySumMs),
        avgLatencyMs: v.requests > 0 ? Math.round(v.latencySumMs / v.requests) : 0,
      }))
      .sort((a, b) => b.requests - a.requests || a.modelId.localeCompare(b.modelId));

    const currentUtcDay = utcDayBucket(nowMs);
    const isRolling24h = daysRequested === 1;
    const parsedDayStartMs = Date.parse(`${day}T00:00:00.000Z`);
    const window24hStartMs =
      day === currentUtcDay
        ? Math.round(nowMs - DAY_MS)
        : Number.isFinite(parsedDayStartMs)
          ? Math.round(parsedDayStartMs)
          : Math.round(nowMs - DAY_MS);
    const window24hEndMs =
      day === currentUtcDay ? null : Math.round(window24hStartMs + DAY_MS - 1);

    const recentLogs = [...(this.recentLogsByUser.get(input.userId) ?? [])]
      .filter((entry) => {
        if (!isRolling24h) return true;
        if (entry.timestampMs < window24hStartMs) return false;
        if (window24hEndMs !== null && entry.timestampMs > window24hEndMs) return false;
        return true;
      })
      .slice(0, RECENT_REQUEST_LOGS_LIMIT);

    let hourlySeries: HourlyUsagePoint[] | undefined;
    let totalsInWindow: UsageWindowTotals = {
      requests: totRequests,
      promptTokens: totPromptTokens,
      completionTokens: totCompletionTokens,
      cachedTokens: totCachedTokens,
      cacheHits: totCacheHits,
      errors: totErrors,
      failovers: totFailovers,
      avgLatencyMs: totRequests > 0 ? Math.round(totLatencySumMs / totRequests) : 0,
      estimatedUsdSaved: Number(totUsdSaved.toFixed(6)),
    };

    if (isRolling24h) {
      const anchorHour = day === currentUtcDay ? utcHourBucket(nowMs) : `${day}T23`;
      const windowHours = buildHourWindowAscending(anchorHour, 24);
      const hourlyMap = new Map<
        string,
        {
          requests: number;
          promptTokens: number;
          completionTokens: number;
          cachedTokens: number;
          cacheHits: number;
          errors: number;
          failovers: number;
          latencySumMs: number;
          estimatedUsdSaved: number;
        }
      >();
      const populatedHours = new Set<string>();
      for (const h of windowHours) {
        const stored = this.hourlyUsage.get(`${input.userId}:${h}`);
        if (stored) {
          populatedHours.add(h);
        }
        hourlyMap.set(h, {
          requests: stored?.requests ?? 0,
          promptTokens: stored?.promptTokens ?? 0,
          completionTokens: stored?.completionTokens ?? 0,
          cachedTokens: stored?.cachedTokens ?? 0,
          cacheHits: stored?.cacheHits ?? 0,
          errors: stored?.errors ?? 0,
          failovers: stored?.failovers ?? 0,
          latencySumMs: stored?.latencySumMs ?? 0,
          estimatedUsdSaved: stored?.estimatedUsdSaved ?? 0,
        });
      }

      for (const log of recentLogs) {
        const logHour = utcHourBucket(log.timestampMs);
        if (populatedHours.has(logHour)) continue;
        const bucket = hourlyMap.get(logHour);
        if (!bucket) continue;
        bucket.requests += 1;
        bucket.promptTokens += log.promptTokens;
        bucket.completionTokens += log.completionTokens;
        bucket.cachedTokens += log.cachedTokens;
        bucket.cacheHits += log.cacheHit ? 1 : 0;
        bucket.errors += log.status >= 400 ? 1 : 0;
        bucket.failovers += log.failovers;
        bucket.latencySumMs += log.latencyMs;
        bucket.estimatedUsdSaved += estimateListPriceSavingsUsd(
          log.modelServed,
          log.promptTokens,
          log.completionTokens,
        );
      }

      let hRequests = 0;
      let hPromptTokens = 0;
      let hCompletionTokens = 0;
      let hCachedTokens = 0;
      let hCacheHits = 0;
      let hErrors = 0;
      let hFailovers = 0;
      let hLatencySumMs = 0;
      let hUsdSaved = 0;

      hourlySeries = windowHours.map((h) => {
        const b = hourlyMap.get(h)!;
        hRequests += b.requests;
        hPromptTokens += b.promptTokens;
        hCompletionTokens += b.completionTokens;
        hCachedTokens += b.cachedTokens;
        hCacheHits += b.cacheHits;
        hErrors += b.errors;
        hFailovers += b.failovers;
        hLatencySumMs += b.latencySumMs;
        hUsdSaved += b.estimatedUsdSaved;
        return {
          hour: h,
          requests: b.requests,
          promptTokens: b.promptTokens,
          completionTokens: b.completionTokens,
          cachedTokens: b.cachedTokens,
          cacheHits: b.cacheHits,
          errors: b.errors,
          failovers: b.failovers,
          avgLatencyMs: b.requests > 0 ? Math.round(b.latencySumMs / b.requests) : 0,
          estimatedUsdSaved: Number(b.estimatedUsdSaved.toFixed(6)),
        };
      });

      if (hRequests > 0 || hFailovers > 0) {
        totalsInWindow = {
          requests: hRequests,
          promptTokens: hPromptTokens,
          completionTokens: hCompletionTokens,
          cachedTokens: hCachedTokens,
          cacheHits: hCacheHits,
          errors: hErrors,
          failovers: hFailovers,
          avgLatencyMs: hRequests > 0 ? Math.round(hLatencySumMs / hRequests) : 0,
          estimatedUsdSaved: Number(hUsdSaved.toFixed(6)),
        };
      } else if (
        totRequests === 0 &&
        totFailovers === 0 &&
        existing &&
        (existing.requestsToday > 0 || existing.failoversDodgedToday > 0)
      ) {
        totalsInWindow = {
          requests: existing.requestsToday,
          promptTokens: existing.promptTokensToday,
          completionTokens: existing.completionTokensToday,
          cachedTokens: 0,
          cacheHits: 0,
          errors: 0,
          failovers: existing.failoversDodgedToday,
          avgLatencyMs: 0,
          estimatedUsdSaved: Number(existing.estimatedUsdSavedToday.toFixed(6)),
        };
      }

      let augmentedKeys = false;
      let augmentedModels = false;
      for (const log of recentLogs) {
        if (utcDayBucket(log.timestampMs) >= day) continue;
        if (log.apiKeyId) {
          const cur = keyAgg.get(log.apiKeyId) ?? {
            requests: 0,
            promptTokens: 0,
            completionTokens: 0,
            errors: 0,
            failovers: 0,
            lastUsedAtMs: 0,
          };
          cur.requests += 1;
          cur.promptTokens += log.promptTokens;
          cur.completionTokens += log.completionTokens;
          cur.errors += log.status >= 400 ? 1 : 0;
          cur.failovers += log.failovers;
          if (log.timestampMs > cur.lastUsedAtMs) cur.lastUsedAtMs = log.timestampMs;
          keyAgg.set(log.apiKeyId, cur);
          augmentedKeys = true;
        }
        if (log.modelServed) {
          const cur = modelAgg.get(log.modelServed) ?? {
            requests: 0,
            promptTokens: 0,
            completionTokens: 0,
            cachedTokens: 0,
            cacheHits: 0,
            errors: 0,
            failovers: 0,
            latencySumMs: 0,
          };
          cur.requests += 1;
          cur.promptTokens += log.promptTokens;
          cur.completionTokens += log.completionTokens;
          cur.cachedTokens += log.cachedTokens;
          cur.cacheHits += log.cacheHit ? 1 : 0;
          cur.errors += log.status >= 400 ? 1 : 0;
          cur.failovers += log.failovers;
          cur.latencySumMs += log.latencyMs;
          modelAgg.set(log.modelServed, cur);
          augmentedModels = true;
        }
      }
      if (augmentedKeys) {
        byApiKey.splice(
          0,
          byApiKey.length,
          ...Array.from(keyAgg.entries())
            .map(([apiKeyId, v]) => ({
              apiKeyId,
              requests: v.requests,
              promptTokens: v.promptTokens,
              completionTokens: v.completionTokens,
              errors: v.errors,
              failovers: v.failovers,
              lastUsedAtMs: v.lastUsedAtMs > 0 ? v.lastUsedAtMs : 0,
            }))
            .sort((a, b) => b.requests - a.requests || a.apiKeyId.localeCompare(b.apiKeyId)),
        );
      }
      if (augmentedModels) {
        byModel.splice(
          0,
          byModel.length,
          ...Array.from(modelAgg.entries())
            .map(([modelId, v]) => ({
              modelId,
              requests: v.requests,
              promptTokens: v.promptTokens,
              completionTokens: v.completionTokens,
              cachedTokens: v.cachedTokens,
              cacheHits: v.cacheHits,
              errors: v.errors,
              failovers: v.failovers,
              latencySumMs: Math.round(v.latencySumMs),
              avgLatencyMs: v.requests > 0 ? Math.round(v.latencySumMs / v.requests) : 0,
            }))
            .sort((a, b) => b.requests - a.requests || a.modelId.localeCompare(b.modelId)),
        );
      }
    }

    const rlPrefix = `${input.userId}::`;
    const upstreamRateLimits: ProviderRateLimitSnapshot[] = [];
    for (const [key, snapshot] of this.fallbackRateLimits.entries()) {
      if (!key.startsWith(rlPrefix)) continue;
      if (key !== `${rlPrefix}${snapshot.provider}`) continue;
      if (!isActiveRateLimitSnapshot(snapshot, nowMs)) continue;
      upstreamRateLimits.push(snapshot);
    }
    upstreamRateLimits.sort((a, b) => a.provider.localeCompare(b.provider));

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
      upstreamRateLimits,
      daysRequested,
      dailySeries,
      ...(hourlySeries !== undefined ? { hourlySeries } : {}),
      byApiKey,
      byModel,
      recentLogs,
      totalsInWindow,
    };
  }

  reset(): void {
    this.leases.clear();
    this.expired.clear();
    this.recorded.clear();
    this.userMinuteReq.clear();
    this.userDayReq.clear();
    this.userDayTokens.clear();
    this.keyDayReq.clear();
    this.keyDayTokens.clear();
    this.globalDayReq.clear();
    this.globalDayTokens.clear();
    this.dailyTelemetry.clear();
    this.dailyUsage.clear();
    this.hourlyUsage.clear();
    this.keyUsage.clear();
    this.modelUsage.clear();
    this.recentLogsByUser.clear();
    this.cooldowns.clear();
    this.fallbackRateLimits.clear();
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

export function isTransientDurableObjectError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const rec = err as {
    readonly message?: unknown;
    readonly code?: unknown;
    readonly retryable?: unknown;
    readonly overloaded?: unknown;
  };
  if (rec.retryable === true || rec.overloaded === true) return true;
  if (rec.code === 1006 || rec.code === '1006') return true;
  const msg = typeof rec.message === 'string' ? rec.message : '';
  return /network connection lost|durable object reset|overloaded|internal error; reference|the script will never generate a response|connection reset|hung up|cannot resolve durable object/i.test(
    msg,
  );
}

function isCoordinatorOverloaded(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const { overloaded, message } = err as { overloaded?: unknown; message?: unknown };
  return overloaded === true || (typeof message === 'string' && /\boverloaded\b/i.test(message));
}

async function runWithQuotaDoRetry<T>(
  env: GatewayBindings,
  userId: string,
  operation: string,
  invoke: (stub: NonNullable<ReturnType<typeof getShardedUserStub>>) => Promise<T>,
  fallback: () => T,
): Promise<T> {
  const firstStub = getShardedUserStub(env, userId);
  if (!firstStub) {
    return fallback();
  }
  try {
    return await invoke(firstStub);
  } catch (firstErr) {
    if (!isTransientDurableObjectError(firstErr)) throw firstErr;
    // Retrying an overloaded Durable Object immediately adds load to the same shard.
    let lastError = firstErr;
    if (!isCoordinatorOverloaded(firstErr)) {
      const retryStub = getShardedUserStub(env, userId);
      if (!retryStub) return fallback();
      try {
        return await invoke(retryStub);
      } catch (retryErr) {
        if (!isTransientDurableObjectError(retryErr)) throw retryErr;
        lastError = retryErr;
      }
    }
    console.warn(
      JSON.stringify({
        event: 'quota_do_transient_fallback',
        operation,
        errorName: diagnosticErrorType(lastError),
        retryable: !isCoordinatorOverloaded(lastError),
      }),
    );
    return fallback();
  }
}

export async function acquireQuotaLease(
  env: GatewayBindings,
  input: AcquireQuotaInput,
): Promise<AcquireQuotaResult> {
  const attempt = env.QUOTA_DO ? { ...input, attemptId: crypto.randomUUID() } : input;
  return runWithQuotaDoRetry(
    env,
    input.userId,
    'acquireQuotaLease',
    async (stub) => {
      if (typeof stub.acquire === 'function') {
        return (await stub.acquire(attempt)) as AcquireQuotaResult;
      }
      const response = await stub.fetch('https://quota-do/acquire', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(attempt),
      });
      return (await response.json()) as AcquireQuotaResult;
    },
    () => defaultFallbackLimiter.acquire(env, input),
  );
}

export async function acquireQuotaWithCooldowns(
  env: GatewayBindings,
  input: AcquireQuotaInput,
): Promise<AcquireWithCooldownsResult> {
  const attempt = env.QUOTA_DO ? { ...input, attemptId: crypto.randomUUID() } : input;
  return runWithQuotaDoRetry(
    env,
    input.userId,
    'acquireQuotaWithCooldowns',
    async (stub) => {
      if (typeof stub.acquireWithCooldowns === 'function') {
        return (await stub.acquireWithCooldowns(attempt)) as AcquireWithCooldownsResult;
      }
      const response = await stub.fetch('https://quota-do/acquire-with-cooldowns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(attempt),
      });
      if (response.status === 404) {
        void response.body?.cancel().catch(() => {});
        // Graceful backward compatibility for custom test stubs without /acquire-with-cooldowns
        const lease = await acquireQuotaLease(env, input);
        const activeCooldowns = lease.allowed
          ? await getActiveProviderCooldowns(env, { userId: input.userId, nowMs: input.nowMs })
          : [];
        return { lease, activeCooldowns };
      }
      return (await response.json()) as AcquireWithCooldownsResult;
    },
    () => defaultFallbackLimiter.acquireWithCooldowns(env, input),
  );
}

export async function releaseQuotaAndRecordCall(
  env: GatewayBindings,
  input: ReleaseAndRecordCallInput,
): Promise<ReleaseAndRecordCallResult> {
  return runWithQuotaDoRetry(
    env,
    input.userId,
    'releaseQuotaAndRecordCall',
    async (stub) => {
      if (typeof stub.releaseAndRecordCall === 'function') {
        return (await stub.releaseAndRecordCall(input)) as ReleaseAndRecordCallResult;
      }
      const response = await stub.fetch('https://quota-do/release-and-record', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (response.status === 404) {
        void response.body?.cancel().catch(() => {});
        const { leaseId, actualTokens, ...usage } = input;
        const [release, telemetry] = await Promise.all([
          releaseQuotaLease(env, {
            userId: input.userId,
            apiKeyId: input.apiKeyId,
            leaseId,
            actualTokens,
            nowMs: input.nowMs,
          }),
          recordUserCompletedCall(env, usage),
        ]);
        return { release, telemetry };
      }
      return (await response.json()) as ReleaseAndRecordCallResult;
    },
    () => defaultFallbackLimiter.releaseAndRecordCall(input),
  );
}

export async function releaseQuotaLease(
  env: GatewayBindings,
  input: ReleaseQuotaInput,
): Promise<ReleaseQuotaResult> {
  return runWithQuotaDoRetry(
    env,
    input.userId ?? 'global-quota-coordinator',
    'releaseQuotaLease',
    async (stub) => {
      if (typeof stub.release === 'function') {
        return (await stub.release(input)) as ReleaseQuotaResult;
      }
      const response = await stub.fetch('https://quota-do/release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      return (await response.json()) as ReleaseQuotaResult;
    },
    () => defaultFallbackLimiter.release(input),
  );
}

export async function setProviderCooldown(
  env: GatewayBindings,
  input: SetCooldownInput,
): Promise<CooldownRecord> {
  return runWithQuotaDoRetry(
    env,
    input.userId,
    'setProviderCooldown',
    async (stub) => {
      if (typeof stub.setCooldown === 'function') {
        return (await stub.setCooldown(input)) as CooldownRecord;
      }
      const response = await stub.fetch('https://quota-do/cooldown/set', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      return (await response.json()) as CooldownRecord;
    },
    () => defaultFallbackLimiter.setCooldown(input),
  );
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
  return runWithQuotaDoRetry(
    env,
    input.userId,
    'getActiveProviderCooldowns',
    async (stub) => {
      if (typeof stub.getActiveCooldowns === 'function') {
        return (await stub.getActiveCooldowns(input)) as CooldownRecord[];
      }
      const response = await stub.fetch('https://quota-do/cooldown/list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      return (await response.json()) as CooldownRecord[];
    },
    () => defaultFallbackLimiter.getActiveCooldowns(input),
  );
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

export async function getUserDailyTelemetry(
  env: GatewayBindings,
  input: GetDailyTelemetryInput,
): Promise<UserDailyTelemetry> {
  return runWithQuotaDoRetry(
    env,
    input.userId,
    'getUserDailyTelemetry',
    async (stub) => {
      if (typeof stub.getDailyTelemetry === 'function') {
        return (await stub.getDailyTelemetry(input)) as UserDailyTelemetry;
      }
      const response = await stub.fetch('https://quota-do/telemetry/get', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      return (await response.json()) as UserDailyTelemetry;
    },
    () => defaultFallbackLimiter.getDailyTelemetry(input),
  );
}
