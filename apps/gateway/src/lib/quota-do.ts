import { DurableObject } from 'cloudflare:workers';
import type { QuotaSource } from '@wireseal/shared';
import { parsePositiveInt, type GatewayBindings } from '../env.js';

export const DEFAULT_LEASE_TTL_MS = 60_000;
const DEFAULT_USER_RPM = 20;
const DEFAULT_USER_RPD = 200;
const DEFAULT_USER_TPD = 250_000;
const DEFAULT_GLOBAL_DAILY_REQUEST_BUDGET = 50_000;
const DEFAULT_GLOBAL_DAILY_TOKEN_BUDGET = 50_000_000;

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

interface ResolvedLimits {
  readonly rpm: number;
  readonly rpd: number;
  readonly tpd: number;
  readonly globalDailyRequests: number;
  readonly globalDailyTokens: number;
}

function resolveLimits(env: GatewayBindings, overrides?: QuotaLimitsOverride): ResolvedLimits {
  return {
    rpm: overrides?.rpm ?? parsePositiveInt(env.USER_DEFAULT_RPM, DEFAULT_USER_RPM),
    rpd: overrides?.rpd ?? parsePositiveInt(env.USER_DEFAULT_RPD, DEFAULT_USER_RPD),
    tpd: overrides?.tpd ?? parsePositiveInt(env.USER_DEFAULT_TPD, DEFAULT_USER_TPD),
    globalDailyRequests:
      overrides?.globalDailyRequests ??
      parsePositiveInt(env.GLOBAL_DAILY_REQUEST_BUDGET, DEFAULT_GLOBAL_DAILY_REQUEST_BUDGET),
    globalDailyTokens:
      overrides?.globalDailyTokens ??
      parsePositiveInt(env.GLOBAL_DAILY_TOKEN_BUDGET, DEFAULT_GLOBAL_DAILY_TOKEN_BUDGET),
  };
}

function utcDayBucket(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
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

/**
 * SQLite-backed Durable Object implementing the Short-RPC TTL-Lease Pattern.
 * - `acquire()` checks per-user RPM/RPD/TPD + global hard-capped pool budget and returns immediately
 *   so the DO hibernates while the stateless SSE stream runs in the gateway isolate.
 * - `release()` reconciles actual tokens inside `ctx.waitUntil()` after stream completion.
 */
export class QuotaCoordinatorDO extends DurableObject<GatewayBindings> {
  private schemaReady = false;

  constructor(ctx: DurableObjectState, env: GatewayBindings) {
    super(ctx, env);
  }

  private get sql(): SqlStorageLike {
    return this.ctx.storage.sql as unknown as SqlStorageLike;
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
    const limits = resolveLimits(this.env, input.limits);

    // 1. Prune expired leases and stale minute buckets
    this.sql.exec('DELETE FROM quota_leases WHERE expires_at_ms <= ?', nowMs);
    this.sql.exec('DELETE FROM quota_user_minute WHERE minute_bucket < ?', minute - 5);

    // 2. Read current user minute + day counters and active reserved tokens
    const userMinRows = this.sql
      .exec<{ requests: number }>(
        'SELECT requests FROM quota_user_minute WHERE user_id = ? AND minute_bucket = ?',
        input.userId,
        minute,
      )
      .toArray();
    const userRpmUsed = Number(userMinRows[0]?.requests ?? 0);

    const userDayRows = this.sql
      .exec<{ requests: number; tokens: number }>(
        'SELECT requests, tokens FROM quota_user_day WHERE user_id = ? AND day_bucket = ?',
        input.userId,
        day,
      )
      .toArray();
    const userRpdUsed = Number(userDayRows[0]?.requests ?? 0);
    const userDayTokensCommitted = Number(userDayRows[0]?.tokens ?? 0);

    const userReservedRows = this.sql
      .exec<{ reserved: number | null }>(
        'SELECT COALESCE(SUM(estimated_tokens), 0) AS reserved FROM quota_leases WHERE user_id = ? AND day_bucket = ?',
        input.userId,
        day,
      )
      .toArray();
    const userReservedTokens = Number(userReservedRows[0]?.reserved ?? 0);

    const globalDayRows = this.sql
      .exec<{ requests: number; tokens: number }>(
        'SELECT requests, tokens FROM quota_global_day WHERE day_bucket = ?',
        day,
      )
      .toArray();
    const globalRpdUsed = Number(globalDayRows[0]?.requests ?? 0);
    const globalTokensCommitted = Number(globalDayRows[0]?.tokens ?? 0);

    const globalReservedRows = this.sql
      .exec<{ reserved: number | null }>(
        `SELECT COALESCE(SUM(estimated_tokens), 0) AS reserved
         FROM quota_leases
         WHERE quota_source = 'sandbox' AND day_bucket = ?`,
        day,
      )
      .toArray();
    const globalReservedTokens = Number(globalReservedRows[0]?.reserved ?? 0);

    const remainingBefore: QuotaRemainingSnapshot = {
      rpm: Math.max(0, limits.rpm - userRpmUsed),
      rpd: Math.max(0, limits.rpd - userRpdUsed),
      tpd: Math.max(0, limits.tpd - (userDayTokensCommitted + userReservedTokens)),
      globalRpd: Math.max(0, limits.globalDailyRequests - globalRpdUsed),
      globalTpd: Math.max(
        0,
        limits.globalDailyTokens - (globalTokensCommitted + globalReservedTokens),
      ),
    };

    // 3. Enforce per-user RPM / RPD / TPD
    if (userRpmUsed + 1 > limits.rpm) {
      return {
        allowed: false,
        reason: 'user_rpm_exceeded',
        retryAfterSeconds: secondsUntilNextMinute(nowMs),
        remaining: remainingBefore,
      };
    }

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

    // 4. Enforce global hard-capped sandbox pool budget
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

    // 5. Commit lease & increment counters
    const leaseId = generateLeaseId();
    const expiresAtMs = nowMs + ttlMs;

    this.sql.exec(
      `INSERT INTO quota_leases (
         lease_id, user_id, model_id, quota_source, estimated_tokens,
         day_bucket, minute_bucket, created_at_ms, expires_at_ms
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      leaseId,
      input.userId,
      input.modelId,
      quotaSource,
      estimatedTokens,
      day,
      minute,
      nowMs,
      expiresAtMs,
    );

    this.sql.exec(
      `INSERT INTO quota_user_minute (user_id, minute_bucket, requests)
       VALUES (?, ?, 1)
       ON CONFLICT(user_id, minute_bucket) DO UPDATE SET requests = requests + 1`,
      input.userId,
      minute,
    );

    this.sql.exec(
      `INSERT INTO quota_user_day (user_id, day_bucket, requests, tokens)
       VALUES (?, ?, 1, 0)
       ON CONFLICT(user_id, day_bucket) DO UPDATE SET requests = requests + 1`,
      input.userId,
      day,
    );

    if (quotaSource === 'sandbox') {
      this.sql.exec(
        `INSERT INTO quota_global_day (day_bucket, requests, tokens)
         VALUES (?, 1, 0)
         ON CONFLICT(day_bucket) DO UPDATE SET requests = requests + 1`,
        day,
      );
    }

    return {
      allowed: true,
      leaseId,
      expiresAtMs,
      remaining: {
        rpm: Math.max(0, limits.rpm - (userRpmUsed + 1)),
        rpd: Math.max(0, limits.rpd - (userRpdUsed + 1)),
        tpd: Math.max(
          0,
          limits.tpd - (userDayTokensCommitted + userReservedTokens + estimatedTokens),
        ),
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
    const leaseRows = this.sql
      .exec<{
        user_id: string;
        quota_source: string;
        day_bucket: string;
      }>('SELECT user_id, quota_source, day_bucket FROM quota_leases WHERE lease_id = ?', input.leaseId)
      .toArray();

    const lease = leaseRows[0];
    if (!lease) {
      return {
        released: false,
        reconciledTokens: 0,
        userDayTokens: 0,
        globalDayTokens: 0,
      };
    }

    this.sql.exec('DELETE FROM quota_leases WHERE lease_id = ?', input.leaseId);

    this.sql.exec(
      `INSERT INTO quota_user_day (user_id, day_bucket, requests, tokens)
       VALUES (?, ?, 0, ?)
       ON CONFLICT(user_id, day_bucket) DO UPDATE SET tokens = tokens + ?`,
      lease.user_id,
      lease.day_bucket,
      actualTokens,
      actualTokens,
    );

    if (lease.quota_source === 'sandbox') {
      this.sql.exec(
        `INSERT INTO quota_global_day (day_bucket, requests, tokens)
         VALUES (?, 0, ?)
         ON CONFLICT(day_bucket) DO UPDATE SET tokens = tokens + ?`,
        lease.day_bucket,
        actualTokens,
        actualTokens,
      );
    }

    const userDayRows = this.sql
      .exec<{ tokens: number }>(
        'SELECT tokens FROM quota_user_day WHERE user_id = ? AND day_bucket = ?',
        lease.user_id,
        lease.day_bucket,
      )
      .toArray();
    const globalDayRows = this.sql
      .exec<{ tokens: number }>(
        'SELECT tokens FROM quota_global_day WHERE day_bucket = ?',
        lease.day_bucket,
      )
      .toArray();

    return {
      released: true,
      reconciledTokens: actualTokens,
      userDayTokens: Number(userDayRows[0]?.tokens ?? actualTokens),
      globalDayTokens: Number(globalDayRows[0]?.tokens ?? 0),
    };
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/acquire') {
      const payload = (await request.json()) as AcquireQuotaInput;
      const result = await this.acquire(payload);
      return Response.json(result);
    }
    if (request.method === 'POST' && url.pathname === '/release') {
      const payload = (await request.json()) as ReleaseQuotaInput;
      const result = await this.release(payload);
      return Response.json(result);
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

/**
 * Graceful fallback TTL-lease limiter used when the `QUOTA_DO` binding is absent.
 */
export class FallbackInMemoryQuotaLimiter {
  private readonly leases = new Map<string, InMemoryLease>();
  private readonly userMinuteReq = new Map<string, number>();
  private readonly userDayReq = new Map<string, number>();
  private readonly userDayTokens = new Map<string, number>();
  private readonly globalDayReq = new Map<string, number>();
  private readonly globalDayTokens = new Map<string, number>();

  acquire(env: GatewayBindings, input: AcquireQuotaInput): AcquireQuotaResult {
    const nowMs = input.nowMs ?? Date.now();
    const ttlMs = Math.max(1_000, Math.min(300_000, Math.round(input.ttlMs ?? DEFAULT_LEASE_TTL_MS)));
    const estimatedTokens = Math.max(0, Math.round(input.estimatedTokens));
    const quotaSource: QuotaSource = input.quotaSource ?? 'sandbox';
    const day = utcDayBucket(nowMs);
    const minute = minuteBucket(nowMs);
    const limits = resolveLimits(env, input.limits);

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
      rpd: Math.max(0, limits.rpd - userRpdUsed),
      tpd: Math.max(0, limits.tpd - (userCommitted + userReserved)),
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
        rpd: Math.max(0, limits.rpd - (userRpdUsed + 1)),
        tpd: Math.max(0, limits.tpd - (userCommitted + userReserved + estimatedTokens)),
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

  reset(): void {
    this.leases.clear();
    this.userMinuteReq.clear();
    this.userDayReq.clear();
    this.userDayTokens.clear();
    this.globalDayReq.clear();
    this.globalDayTokens.clear();
  }
}

const defaultFallbackLimiter = new FallbackInMemoryQuotaLimiter();

export function resetFallbackQuotaLimiterForTests(): void {
  defaultFallbackLimiter.reset();
}

export async function acquireQuotaLease(
  env: GatewayBindings,
  input: AcquireQuotaInput,
): Promise<AcquireQuotaResult> {
  if (!env.QUOTA_DO) {
    return defaultFallbackLimiter.acquire(env, input);
  }
  const stub = env.QUOTA_DO.get(env.QUOTA_DO.idFromName('global-quota-coordinator'));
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

export async function releaseQuotaLease(
  env: GatewayBindings,
  input: ReleaseQuotaInput,
): Promise<ReleaseQuotaResult> {
  if (!env.QUOTA_DO) {
    return defaultFallbackLimiter.release(input);
  }
  const stub = env.QUOTA_DO.get(env.QUOTA_DO.idFromName('global-quota-coordinator'));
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
