// SPDX-License-Identifier: AGPL-3.0-only
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { createNeonHttpDb } from '@wireseal/db';
import { adminJson, requireAdminApiRequest } from '@/lib/admin-auth';
import { appendAdminAuditLog, readAdminRuntimeControls } from '@/lib/admin-controls';
import { isDisposableEmailDomain } from '@/lib/email-guard';
import { getCloudflareEnv, readRuntimeEnvVar } from '@/lib/runtime-env';

export const dynamic = 'force-dynamic';

const MAX_FETCH_USERS = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

const AdminUserActionSchema = z.object({
  action: z.enum(['disable_keys', 'enable_keys', 'revoke_sessions']),
  userId: z.string().trim().min(1).max(128),
  reason: z.string().trim().max(240).optional(),
});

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

export async function GET(request: Request) {
  const authResult = await requireAdminApiRequest(request);
  if (!authResult.ok) return authResult.response;

  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!databaseUrl) {
    return adminJson({ error: 'Database unavailable.' }, 503);
  }

  const url = new URL(request.url);
  const query = (url.searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 100);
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

  try {
    const controls = await readAdminRuntimeControls();
    const db = createNeonHttpDb(databaseUrl);

    // STRICT ZERO-KNOWLEDGE: never select apikey.key, ciphertext, iv, auth_tag, or OAuth tokens.
    const result = query
      ? await db.execute(sql`
          SELECT
            u.id,
            u.name,
            u.email,
            u.email_verified,
            u.created_at,
            COALESCE(
              (SELECT array_agg(DISTINCT a.provider_id) FROM public.account a WHERE a.user_id = u.id),
              ARRAY[]::text[]
            ) AS auth_providers,
            COALESCE(
              (SELECT array_agg(DISTINCT c.provider) FROM public.user_provider_credentials c WHERE c.user_id = u.id),
              ARRAY[]::text[]
            ) AS connected_providers,
            COALESCE(
              (SELECT count(*)::int FROM public.apikey k
               WHERE k.user_id = u.id AND k.revoked_at IS NULL AND k.enabled = true
                 AND (k.expires_at IS NULL OR k.expires_at > now())),
              0
            ) AS active_keys,
            COALESCE(
              (SELECT count(*)::int FROM public.apikey k
               WHERE k.user_id = u.id AND k.revoked_at IS NULL AND k.enabled = false),
              0
            ) AS disabled_keys,
            COALESCE(
              (SELECT sum(k.request_count)::bigint FROM public.apikey k WHERE k.user_id = u.id),
              0
            ) AS total_requests,
            (SELECT max(k.last_request) FROM public.apikey k WHERE k.user_id = u.id) AS last_request_at
          FROM public."user" u
          WHERE lower(u.email) LIKE ${`%${query}%`}
             OR lower(u.name) LIKE ${`%${query}%`}
             OR lower(u.id) LIKE ${`%${query}%`}
          ORDER BY u.created_at DESC
          LIMIT ${MAX_FETCH_USERS}
        `)
      : await db.execute(sql`
          SELECT
            u.id,
            u.name,
            u.email,
            u.email_verified,
            u.created_at,
            COALESCE(
              (SELECT array_agg(DISTINCT a.provider_id) FROM public.account a WHERE a.user_id = u.id),
              ARRAY[]::text[]
            ) AS auth_providers,
            COALESCE(
              (SELECT array_agg(DISTINCT c.provider) FROM public.user_provider_credentials c WHERE c.user_id = u.id),
              ARRAY[]::text[]
            ) AS connected_providers,
            COALESCE(
              (SELECT count(*)::int FROM public.apikey k
               WHERE k.user_id = u.id AND k.revoked_at IS NULL AND k.enabled = true
                 AND (k.expires_at IS NULL OR k.expires_at > now())),
              0
            ) AS active_keys,
            COALESCE(
              (SELECT count(*)::int FROM public.apikey k
               WHERE k.user_id = u.id AND k.revoked_at IS NULL AND k.enabled = false),
              0
            ) AS disabled_keys,
            COALESCE(
              (SELECT sum(k.request_count)::bigint FROM public.apikey k WHERE k.user_id = u.id),
              0
            ) AS total_requests,
            (SELECT max(k.last_request) FROM public.apikey k WHERE k.user_id = u.id) AS last_request_at
          FROM public."user" u
          ORDER BY u.created_at DESC
          LIMIT ${MAX_FETCH_USERS}
        `);

    const cutoff24h = Date.now() - DAY_MS;
    const rows = extractRows(result);
    const mapped = rows.map((row) => {
      const email = typeof row.email === 'string' ? row.email : '';
      const createdAt = toIsoString(row.created_at);
      const isDisposableDomain = isDisposableEmailDomain(email, controls.extraBlockedEmailDomains);
      const activeKeys = Number(row.active_keys ?? 0);
      const disabledKeys = Number(row.disabled_keys ?? 0);
      const authProviders = toStringArray(row.auth_providers);
      return {
        id: typeof row.id === 'string' ? row.id : '',
        name: typeof row.name === 'string' ? row.name : '',
        email,
        emailVerified: Boolean(row.email_verified),
        createdAt,
        authProviders: authProviders.length > 0 ? authProviders : ['magic-link'],
        connectedProviders: toStringArray(row.connected_providers),
        activeKeys,
        disabledKeys,
        totalRequests: Number(row.total_requests ?? 0),
        lastRequestAt: toIsoString(row.last_request_at),
        isDisposableDomain,
      };
    });

    const filtered = mapped.filter((user) => {
      if (filter === 'real') return !user.isDisposableDomain;
      if (filter === 'disposable') return user.isDisposableDomain;
      if (filter === 'paused') return user.disabledKeys > 0 && user.activeKeys === 0;
      if (filter === 'recent') {
        return user.createdAt ? Date.parse(user.createdAt) >= cutoff24h : false;
      }
      return true;
    });

    return adminJson({
      users: filtered.slice(0, limit),
      totalMatched: filtered.length,
      filter,
      limit,
    });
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

  const parsed = AdminUserActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return adminJson({ error: 'Invalid user action payload.', issues: parsed.error.issues }, 400);
  }

  const { action, userId, reason } = parsed.data;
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
    const existingResult = await db.execute(sql`
      SELECT id, email FROM public."user" WHERE id = ${userId} LIMIT 1
    `);
    const targetRow = extractRows<{ id: string; email: string }>(existingResult)[0];
    if (!targetRow) {
      return adminJson({ error: 'User not found.' }, 404);
    }

    if (action === 'disable_keys') {
      const updatedKeys = await db.execute(sql`
        UPDATE public.apikey
        SET enabled = false, updated_at = NOW()
        WHERE user_id = ${userId} AND revoked_at IS NULL
        RETURNING key
      `);
      const keyRows = extractRows<{ key?: string }>(updatedKeys);

      // Purge cached hashes inside Gateway KV server-side only (never log or return hashes).
      const cfEnv = await getCloudflareEnv();
      const kv = cfEnv?.GATEWAY_KV;
      if (kv && typeof kv.delete === 'function' && keyRows.length > 0) {
        const deletes: Promise<void>[] = [];
        for (const row of keyRows) {
          if (typeof row.key === 'string' && row.key.length > 0) {
            deletes.push(kv.delete(`apikey:sha256:${row.key}`).catch(() => undefined));
            deletes.push(kv.delete(`apikey:${row.key}`).catch(() => undefined));
          }
        }
        await Promise.all(deletes);
      }

      const deletedSessions = await db.execute(sql`
        DELETE FROM public.session WHERE user_id = ${userId} RETURNING id
      `);
      const sessionRows = extractRows(deletedSessions);

      await appendAdminAuditLog({
        actorUserId: admin.userId,
        actorEmail: admin.email,
        action: 'user.disable_keys',
        target: targetRow.email || userId,
        detail: `Paused ${keyRows.length} key(s), revoked ${sessionRows.length} session(s)${reason ? ` — ${reason}` : ''}`,
      });

      return adminJson({
        ok: true,
        action,
        userId,
        affectedKeys: keyRows.length,
        revokedSessions: sessionRows.length,
      });
    }

    if (action === 'enable_keys') {
      const updatedKeys = await db.execute(sql`
        UPDATE public.apikey
        SET enabled = true, updated_at = NOW()
        WHERE user_id = ${userId} AND revoked_at IS NULL
        RETURNING id
      `);
      const keyRows = extractRows(updatedKeys);

      await appendAdminAuditLog({
        actorUserId: admin.userId,
        actorEmail: admin.email,
        action: 'user.enable_keys',
        target: targetRow.email || userId,
        detail: `Restored ${keyRows.length} key(s)${reason ? ` — ${reason}` : ''}`,
      });

      return adminJson({
        ok: true,
        action,
        userId,
        affectedKeys: keyRows.length,
      });
    }

    const deletedSessions = await db.execute(sql`
      DELETE FROM public.session WHERE user_id = ${userId} RETURNING id
    `);
    const sessionRows = extractRows(deletedSessions);

    await appendAdminAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'user.revoke_sessions',
      target: targetRow.email || userId,
      detail: `Revoked ${sessionRows.length} session(s)${reason ? ` — ${reason}` : ''}`,
    });

    return adminJson({
      ok: true,
      action,
      userId,
      revokedSessions: sessionRows.length,
    });
  } catch {
    return adminJson({ error: 'Unable to apply user action.' }, 500);
  }
}
