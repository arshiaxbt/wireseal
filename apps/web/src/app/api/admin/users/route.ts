// SPDX-License-Identifier: AGPL-3.0-only
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { createNeonHttpDb } from '@wireseal/db';
import { MAX_ACTIVE_KEYS_PER_USER } from '@wireseal/shared/models';
import {
  adminJson,
  rejectUnsupportedAdminMethod,
  requireAdminApiRequest,
} from '@/lib/admin-auth';
import {
  appendAdminAuditLog,
  readAdminPausedUsersStrict,
  readAdminRuntimeControlsWithStatus,
  writeAdminPausedUsers,
} from '@/lib/admin-controls';
import {
  DISPOSABLE_DOMAIN_PATTERN_SOURCE,
  DISPOSABLE_EMAIL_DOMAINS,
  isDisposableEmailDomain,
  MAJOR_EMAIL_PROVIDERS,
} from '@/lib/email-guard';
import { invalidateGatewayApiKey } from '@/lib/credentials-store';
import { getCloudflareEnv, readRuntimeEnvVar } from '@/lib/runtime-env';
import { lockUser, readCommitted } from '@/lib/user-mutation';

export const dynamic = 'force-dynamic';

const AdminUsersPostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('list'),
    q: z.string().max(100).optional(),
    filter: z.enum(['all', 'real', 'recent', 'disposable', 'paused']).optional(),
    limit: z.number().int().min(1).max(100).optional(),
    offset: z.number().int().min(0).max(50_000).optional(),
  }),
  z.object({
    action: z.enum(['disable_keys', 'enable_keys', 'revoke_sessions']),
    userId: z.string().trim().min(1).max(128),
  }),
]);

function extractRows<T extends Record<string, unknown>>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (
    result &&
    typeof result === 'object' &&
    'rows' in result &&
    Array.isArray((result as { rows?: unknown }).rows)
  ) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}

async function invalidateChangedKeys(result: unknown, enabled: boolean) {
  const kv = (await getCloudflareEnv())?.GATEWAY_KV;
  await Promise.all(extractRows<{ key_hash: string }>(result).map(({ key_hash }) =>
    invalidateGatewayApiKey(kv, key_hash, enabled)));
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
  }
  return [];
}

function toIsoString(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  return null;
}

async function listUsersFromNeon(params: {
  readonly q: string;
  readonly filter: 'all' | 'real' | 'recent' | 'disposable' | 'paused';
  readonly limit: number;
  readonly offset: number;
}) {
  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!databaseUrl) {
    return adminJson({ error: 'Database unavailable.' }, 503);
  }

  const controlsResult = await readAdminRuntimeControlsWithStatus();
  const controls = controlsResult.controls;
  const blockedDomainsJson = JSON.stringify(
    Array.from(new Set([...DISPOSABLE_EMAIL_DOMAINS, ...controls.extraBlockedEmailDomains])),
  );
  const majorDomainsJson = JSON.stringify(Array.from(MAJOR_EMAIL_PROVIDERS));
  const query = params.q.trim().toLowerCase().slice(0, 100);

  const db = createNeonHttpDb(databaseUrl);

  // Single aggregated key scan per user + SQL-side literal `strpos` search and filters BEFORE LIMIT/OFFSET.
  // STRICT ZERO-KNOWLEDGE: never select apikey.key, ciphertext, iv, auth_tag, or OAuth tokens.
  const isDisposableExpr = sql`
    CASE
      WHEN rtrim(lower(split_part(u.email, '@', 2)), '.') = '' THEN false
      WHEN EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(${majorDomainsJson}::jsonb) AS m(dom)
        WHERE rtrim(lower(split_part(u.email, '@', 2)), '.') = m.dom
      ) THEN false
      WHEN EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(${blockedDomainsJson}::jsonb) AS b(dom)
        WHERE rtrim(lower(split_part(u.email, '@', 2)), '.') = b.dom
           OR right(rtrim(lower(split_part(u.email, '@', 2)), '.'), length(b.dom) + 1) = '.' || b.dom
      ) THEN true
      WHEN rtrim(lower(split_part(u.email, '@', 2)), '.') ~* ${DISPOSABLE_DOMAIN_PATTERN_SOURCE} THEN true
      ELSE false
    END
  `;

  const searchCond = query
    ? sql`AND (strpos(lower(u.email), ${query}) > 0 OR strpos(lower(u.name), ${query}) > 0 OR strpos(lower(u.id), ${query}) > 0)`
    : sql``;

  const filterCond =
    params.filter === 'real'
      ? sql`WHERE f.is_disposable = false`
      : params.filter === 'disposable'
        ? sql`WHERE f.is_disposable = true`
        : params.filter === 'recent'
          ? sql`WHERE f.created_at > now() - interval '24 hours'`
          : params.filter === 'paused'
            ? sql`WHERE f.admin_paused_keys > 0`
            : sql``;

  const result = await db.execute(sql`
    WITH filtered AS (
      SELECT
        u.id,
        u.name,
        u.email,
        u.email_verified,
        u.created_at,
        (${isDisposableExpr}) AS is_disposable,
        COALESCE(k.active_keys, 0) AS active_keys,
        COALESCE(k.disabled_keys, 0) AS disabled_keys,
        COALESCE(k.admin_paused_keys, 0) AS admin_paused_keys,
        COALESCE(k.total_requests, 0) AS total_requests,
        k.last_request_at
      FROM public."user" u
      LEFT JOIN (
        SELECT
          user_id,
          count(*) FILTER (
            WHERE revoked_at IS NULL AND enabled = true AND (expires_at IS NULL OR expires_at > now())
          )::int AS active_keys,
          count(*) FILTER (
            WHERE revoked_at IS NULL AND enabled = false
          )::int AS disabled_keys,
          count(*) FILTER (
            WHERE revoked_at IS NULL AND enabled = false
              AND (expires_at IS NULL OR expires_at > now())
              AND metadata IS NOT NULL
              AND metadata ~ '^\\s*\\{'
              AND (metadata::jsonb->>'adminPaused') = 'true'
          )::int AS admin_paused_keys,
          COALESCE(sum(request_count), 0)::bigint AS total_requests,
          max(last_request) AS last_request_at
        FROM public.apikey
        GROUP BY user_id
      ) k ON k.user_id = u.id
      WHERE 1=1
      ${searchCond}
    ),
    matched AS (
      SELECT f.*, count(*) OVER()::int AS total_filtered
      FROM filtered f
      ${filterCond}
      ORDER BY f.created_at DESC, f.id DESC
      LIMIT ${params.limit}
      OFFSET ${params.offset}
    )
    SELECT
      m.*,
      COALESCE(
        (SELECT array_agg(DISTINCT a.provider_id) FROM public.account a WHERE a.user_id = m.id),
        ARRAY[]::text[]
      ) AS auth_providers,
      COALESCE(
        (SELECT array_agg(DISTINCT c.provider) FROM public.user_provider_credentials c WHERE c.user_id = m.id),
        ARRAY[]::text[]
      ) AS connected_providers
    FROM matched m
    ORDER BY m.created_at DESC, m.id DESC
  `);

  const rows = extractRows(result);
  const totalMatched = rows.length > 0 ? Number(rows[0]!.total_filtered ?? rows.length) : 0;
  const users = rows.map((row) => {
    const email = typeof row.email === 'string' ? row.email : '';
    const authProviders = toStringArray(row.auth_providers);
    return {
      id: typeof row.id === 'string' ? row.id : '',
      name: typeof row.name === 'string' ? row.name : '',
      email,
      emailVerified: Boolean(row.email_verified),
      createdAt: toIsoString(row.created_at),
      authProviders: authProviders.length > 0 ? authProviders : ['magic-link'],
      connectedProviders: toStringArray(row.connected_providers),
      activeKeys: Number(row.active_keys ?? 0),
      disabledKeys: Number(row.disabled_keys ?? 0),
      adminPausedKeys: Number(row.admin_paused_keys ?? 0),
      totalRequests: Number(row.total_requests ?? 0),
      lastRequestAt: toIsoString(row.last_request_at),
      isDisposableDomain:
        typeof row.is_disposable === 'boolean'
          ? row.is_disposable
          : isDisposableEmailDomain(email, controls.extraBlockedEmailDomains),
    };
  });

  return adminJson({
    users,
    totalMatched,
    filter: params.filter,
    limit: params.limit,
    offset: params.offset,
    hasMore: params.offset + users.length < totalMatched,
  });
}

/**
 * Filterless GET listing only; refuses `?q=` so user email/name PII never enters URLs/logs.
 */
export async function GET(request: Request) {
  const authResult = await requireAdminApiRequest(request);
  if (!authResult.ok) return authResult.response;

  const url = new URL(request.url);
  if (url.searchParams.has('q')) {
    return adminJson(
      { error: 'Use POST /api/admin/users with action:"list" to search users without putting PII in URLs.' },
      400,
    );
  }
  const rawFilter = (url.searchParams.get('filter') ?? 'all').trim().toLowerCase();
  const filter =
    rawFilter === 'real' ||
    rawFilter === 'recent' ||
    rawFilter === 'disposable' ||
    rawFilter === 'paused'
      ? rawFilter
      : 'all';
  const rawLimit = Number.parseInt(url.searchParams.get('limit') ?? '50', 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 50;
  const rawOffset = Number.parseInt(url.searchParams.get('offset') ?? '0', 10);
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.min(50_000, rawOffset)) : 0;

  try {
    return await listUsersFromNeon({ q: '', filter, limit, offset });
  } catch {
    return adminJson({ error: 'Unable to load users.' }, 500);
  }
}

export async function POST(request: Request) {
  const authResult = await requireAdminApiRequest(request, { mutate: true });
  if (!authResult.ok) return authResult.response;
  const { admin } = authResult;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return adminJson({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = AdminUsersPostSchema.safeParse(rawBody);
  if (!parsed.success) {
    return adminJson({ error: 'Invalid user request payload.', issues: parsed.error.issues }, 400);
  }

  if (parsed.data.action === 'list') {
    try {
      return await listUsersFromNeon({
        q: parsed.data.q ?? '',
        filter: parsed.data.filter ?? 'all',
        limit: parsed.data.limit ?? 50,
        offset: parsed.data.offset ?? 0,
      });
    } catch {
      return adminJson({ error: 'Unable to load users.' }, 500);
    }
  }

  const { action, userId } = parsed.data;
  if (userId === admin.userId) {
    return adminJson(
      { error: 'Self-lockout rejected: you cannot pause or revoke your own admin account.' },
      400,
    );
  }

  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!databaseUrl) {
    return adminJson({ error: 'Database unavailable.' }, 503);
  }

  try {
    const db = createNeonHttpDb(databaseUrl);

    if (action === 'disable_keys') {
      // Abort BEFORE DB write if `admin:paused-users:v1` cannot be read cleanly.
      const pausedState = await readAdminPausedUsersStrict();
      if (!pausedState.ok) {
        return adminJson({ error: pausedState.error }, 503);
      }

      // Single atomic READ COMMITTED batch: lock user, pause ONLY active eligible keys with `adminPaused: true`, delete sessions.
      // Hashes returned by the mutation stay server-side and are only used to invalidate the cache.
      const [, owners, updatedKeysRes, deletedSessionsRes] = await db.batch([
        readCommitted(db),
        lockUser(db, userId),
        db.execute(sql`
          UPDATE public.apikey
          SET enabled = false,
              metadata = (
                CASE
                  WHEN metadata IS NOT NULL AND metadata ~ '^\\s*\\{' THEN metadata::jsonb
                  ELSE '{}'::jsonb
                END || '{"adminPaused":true}'::jsonb
              )::text,
              updated_at = NOW()
          WHERE user_id = ${userId}
            AND revoked_at IS NULL
            AND enabled = true
            AND (expires_at IS NULL OR expires_at > statement_timestamp())
          RETURNING id, key AS key_hash
        `),
        db.execute(sql`
          DELETE FROM public.session WHERE user_id = ${userId} RETURNING id
        `),
      ]);

      if (owners.length !== 1) {
        return adminJson({ error: 'User not found.' }, 404);
      }

      const affectedKeys = extractRows(updatedKeysRes).length;
      const revokedSessions = extractRows(deletedSessionsRes).length;

      let kvSyncPending = false;
      try {
        const nextPaused = {
          ...pausedState.users,
          [userId]: { pausedAtMs: Date.now() },
        };
        await Promise.all([writeAdminPausedUsers(nextPaused), invalidateChangedKeys(updatedKeysRes, false)]);
      } catch {
        kvSyncPending = true;
      }

      const auditRecorded = await appendAdminAuditLog({
        actorUserId: admin.userId,
        action: 'user.disable_keys',
        targetType: 'user',
        targetId: userId,
        count: affectedKeys,
        outcome: kvSyncPending ? 'error' : 'ok',
        status: kvSyncPending ? 503 : 200,
      });

      if (kvSyncPending) {
        return adminJson(
          {
            ok: false,
            dbCommitted: true,
            kvSyncPending: true,
            action,
            userId,
            affectedKeys,
            revokedSessions,
            error: 'Database pause committed, but Gateway KV sync failed. Retry Pause to finish cross-isolate enforcement.',
            ...(auditRecorded ? {} : { auditWarning: true }),
          },
          503,
        );
      }

      return adminJson({
        ok: true,
        action,
        userId,
        affectedKeys,
        revokedSessions,
        ...(auditRecorded ? {} : { auditWarning: true }),
      });
    }

    if (action === 'enable_keys') {
      const [pausedState, controlsResult] = await Promise.all([
        readAdminPausedUsersStrict(),
        readAdminRuntimeControlsWithStatus({ bypassCache: true }),
      ]);
      if (!pausedState.ok) {
        return adminJson({ error: pausedState.error }, 503);
      }
      if (controlsResult.status === 'error' || controlsResult.status === 'invalid') {
        return adminJson(
          { error: 'Unable to read active key cap from KV; restore aborted.' },
          503,
        );
      }
      const effectiveCap =
        controlsResult.controls.maxActiveKeysPerUserOverride ?? MAX_ACTIVE_KEYS_PER_USER;

      // Single atomic batch restoring ONLY `adminPaused: true` non-expired non-revoked keys up to effective active cap,
      // and returning any remaining admin-paused key IDs so Gateway blocks them via `pausedKeyIds` without raw hashes.
      const [, owners, restoredKeysRes, remainingPausedRes] = await db.batch([
        readCommitted(db),
        lockUser(db, userId),
        db.execute(sql`
          WITH current_active AS (
            SELECT count(*)::int AS cnt
            FROM public.apikey
            WHERE user_id = ${userId}
              AND revoked_at IS NULL
              AND enabled = true
              AND (expires_at IS NULL OR expires_at > statement_timestamp())
          ),
          to_restore AS (
            SELECT k.id
            FROM public.apikey k
            WHERE k.user_id = ${userId}
              AND k.revoked_at IS NULL
              AND k.enabled = false
              AND (k.expires_at IS NULL OR k.expires_at > statement_timestamp())
              AND k.metadata IS NOT NULL
              AND k.metadata ~ '^\\s*\\{'
              AND (k.metadata::jsonb->>'adminPaused') = 'true'
            ORDER BY k.created_at ASC, k.id ASC
            LIMIT (SELECT GREATEST(0, ${effectiveCap} - cnt) FROM current_active)
          )
          UPDATE public.apikey k
          SET enabled = true,
              metadata = (k.metadata::jsonb - 'adminPaused')::text,
              updated_at = NOW()
          FROM to_restore r
          WHERE k.id = r.id
          RETURNING k.id, k.key AS key_hash
        `),
        db.execute(sql`
          SELECT id
          FROM public.apikey
          WHERE user_id = ${userId}
            AND revoked_at IS NULL
            AND enabled = false
            AND (expires_at IS NULL OR expires_at > statement_timestamp())
            AND metadata IS NOT NULL
            AND metadata ~ '^\\s*\\{'
            AND (metadata::jsonb->>'adminPaused') = 'true'
          ORDER BY created_at ASC, id ASC
        `),
      ]);

      if (owners.length !== 1) {
        return adminJson({ error: 'User not found.' }, 404);
      }

      const affectedKeys = extractRows(restoredKeysRes).length;
      const remainingPausedKeyIds = extractRows<{ id?: unknown }>(remainingPausedRes)
        .map((row) => (typeof row.id === 'string' ? row.id.trim() : ''))
        .filter((id) => id.length > 0);

      let kvSyncPending = false;
      try {
        const nextPaused = { ...pausedState.users };
        if (remainingPausedKeyIds.length === 0) {
          delete nextPaused[userId];
        } else {
          // Keep capped keys blocked across Gateway isolates without marking the whole user paused in the portal.
          nextPaused[userId] = { pausedKeyIds: remainingPausedKeyIds };
        }
        await Promise.all([writeAdminPausedUsers(nextPaused), invalidateChangedKeys(restoredKeysRes, true)]);
      } catch {
        kvSyncPending = true;
      }

      const auditRecorded = await appendAdminAuditLog({
        actorUserId: admin.userId,
        action: 'user.enable_keys',
        targetType: 'user',
        targetId: userId,
        count: affectedKeys,
        outcome: kvSyncPending ? 'error' : 'ok',
        status: kvSyncPending ? 503 : 200,
      });

      if (kvSyncPending) {
        return adminJson(
          {
            ok: false,
            dbCommitted: true,
            kvSyncPending: true,
            action,
            userId,
            affectedKeys,
            remainingPausedKeyCount: remainingPausedKeyIds.length,
            error: 'Database restore committed, but Gateway KV paused-key sync failed. Retry Restore.',
            ...(auditRecorded ? {} : { auditWarning: true }),
          },
          503,
        );
      }

      return adminJson({
        ok: true,
        action,
        userId,
        affectedKeys,
        remainingPausedKeyCount: remainingPausedKeyIds.length,
        ...(auditRecorded ? {} : { auditWarning: true }),
      });
    }

    // revoke_sessions — atomic batch under user lock
    const [, owners, deletedSessionsRes] = await db.batch([
      readCommitted(db),
      lockUser(db, userId),
      db.execute(sql`
        DELETE FROM public.session WHERE user_id = ${userId} RETURNING id
      `),
    ]);

    if (owners.length !== 1) {
      return adminJson({ error: 'User not found.' }, 404);
    }

    const revokedSessions = extractRows(deletedSessionsRes).length;
    const auditRecorded = await appendAdminAuditLog({
      actorUserId: admin.userId,
      action: 'user.revoke_sessions',
      targetType: 'user',
      targetId: userId,
      count: revokedSessions,
      outcome: 'ok',
      status: 200,
    });

    return adminJson({
      ok: true,
      action,
      userId,
      revokedSessions,
      ...(auditRecorded ? {} : { auditWarning: true }),
    });
  } catch {
    await appendAdminAuditLog({
      actorUserId: admin.userId,
      action: `user.${action}`,
      targetType: 'user',
      targetId: userId,
      outcome: 'error',
      status: 500,
    });
    return adminJson({ error: 'Unable to apply user action.' }, 500);
  }
}

export const PUT = rejectUnsupportedAdminMethod;
export const PATCH = rejectUnsupportedAdminMethod;
export const DELETE = rejectUnsupportedAdminMethod;
export const OPTIONS = rejectUnsupportedAdminMethod;
