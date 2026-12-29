// SPDX-License-Identifier: AGPL-3.0-only
import { sql } from 'drizzle-orm';
import { createNeonHttpDb } from '@wireseal/db';
import { PROVIDER_LIST } from '@wireseal/shared/models';
import { QuotaSourceSchema } from '@wireseal/shared/headers';
import {
  adminJson,
  rejectUnsupportedAdminMethod,
  requireAdminApiRequest,
} from '@/lib/admin-auth';
import {
  KV_PROVIDER_MANUAL_PAUSES_KEY,
  readAdminAuditLogWithStatus,
  readAdminRuntimeControlsWithStatus,
} from '@/lib/admin-controls';
import {
  extractEmailDomain,
  isDisposableEmailDomain,
  MAJOR_EMAIL_PROVIDERS,
} from '@/lib/email-guard';
import { getCloudflareEnv, getGatewayServiceBinding, readRuntimeEnvVar } from '@/lib/runtime-env';
import { getPublicApiBaseUrl } from '@/lib/utils';
import { KV_PROVIDER_OUTAGES_KEY } from '@/lib/wireseal-data';

export const dynamic = 'force-dynamic';

const OAUTH_POOL_TYPES = ['oauth', ...QuotaSourceSchema.options.filter(type => type.startsWith('oauth-'))];
const VALID_PROVIDER_IDS = new Set<string>(PROVIDER_LIST.map((p) => p.id));

interface OutageDetail {
  readonly provider: string;
  readonly source: 'manual' | 'auto';
  readonly reason: string;
  readonly detectedAtMs: number;
  readonly expiresAtMs: number;
}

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

function parseStrictOutageList(
  rawJson: string | null,
  source: 'manual' | 'auto',
  nowMs = Date.now(),
): OutageDetail[] {
  if (!rawJson) return [];
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    const root = parsed as Record<string, unknown>;
    const map =
      root.providers && typeof root.providers === 'object' && !Array.isArray(root.providers)
        ? (root.providers as Record<string, unknown>)
        : root;
    const list: OutageDetail[] = [];
    for (const [provider, val] of Object.entries(map)) {
      if (!VALID_PROVIDER_IDS.has(provider)) continue;
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      const entry = val as Partial<OutageDetail>;
      if (
        typeof entry.reason === 'string' &&
        entry.reason.trim().length > 0 &&
        typeof entry.detectedAtMs === 'number' &&
        Number.isFinite(entry.detectedAtMs) &&
        typeof entry.expiresAtMs === 'number' &&
        Number.isFinite(entry.expiresAtMs) &&
        entry.expiresAtMs > nowMs
      ) {
        list.push({
          provider,
          source,
          reason: entry.reason.trim(),
          detectedAtMs: entry.detectedAtMs,
          expiresAtMs: entry.expiresAtMs,
        });
      }
    }
    return list.sort((a, b) => b.expiresAtMs - a.expiresAtMs);
  } catch {
    return [];
  }
}

async function fetchGatewayJson(
  path: string,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  const apiBase = getPublicApiBaseUrl().replace(/\/+$/, '');
  const gatewayService = await getGatewayServiceBinding();
  const req = new Request(`${apiBase}${path}`, {
    headers: { Accept: 'application/json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(4_000),
  });
  try {
    const res = gatewayService
      ? await gatewayService.fetch(req)
      : await fetch(req, { cache: 'no-store', redirect: 'manual' });
    if (res.status >= 300 || !res.ok) {
      return { ok: false, status: res.status, data: null };
    }
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

export async function GET(request: Request) {
  const authResult = await requireAdminApiRequest(request);
  if (!authResult.ok) return authResult.response;

  const [databaseUrl, controlsResult, auditResult, cfEnv, healthRes, obsRes, checkpointRes] =
    await Promise.all([
      readRuntimeEnvVar('DATABASE_URL'),
      readAdminRuntimeControlsWithStatus({ bypassCache: true }),
      readAdminAuditLogWithStatus(),
      getCloudflareEnv(),
      fetchGatewayJson('/health'),
      fetchGatewayJson('/v1/observatory'),
      fetchGatewayJson('/v1/transparency/checkpoint'),
    ]);

  const controls = controlsResult.controls;
  const kv = cfEnv?.GATEWAY_KV;
  const nowMs = Date.now();
  const [rawManual, rawAuto] = kv
    ? await Promise.all([
        kv.get(KV_PROVIDER_MANUAL_PAUSES_KEY, 'text').catch(() => null),
        kv.get(KV_PROVIDER_OUTAGES_KEY, 'text').catch(() => null),
      ])
    : [null, null];

  const activeManualPauses = parseStrictOutageList(rawManual, 'manual', nowMs);
  const activeAutoOutages = parseStrictOutageList(rawAuto, 'auto', nowMs);
  const activeOutages = [...activeManualPauses, ...activeAutoOutages].sort(
    (a, b) => b.expiresAtMs - a.expiresAtMs,
  );

  let stats = {
    totalUsers: 0,
    realUsers: 0,
    disposableUsers: 0,
    signups24hTotal: 0,
    signups24hReal: 0,
    signups7dTotal: 0,
    signups7dReal: 0,
    activeKeys: 0,
    disabledKeys: 0,
    totalKeyRequests: 0,
    usersWithKeys: 0,
    usersWithPools: 0,
    usersWithPoolsReal: 0,
    totalConnectedPools: 0,
    oauthPoolUsers: 0,
  };
  let authBreakdown: Array<{ method: string; count: number }> = [];
  let topProviders: Array<{ provider: string; count: number }> = [];
  let topDomains: Array<{
    domain: string;
    total: number;
    last24h: number;
    isBlocked: boolean;
    isMajor: boolean;
  }> = [];

  if (databaseUrl) {
    try {
      const db = createNeonHttpDb(databaseUrl);
      const [domainRes, authRes, keyRes, poolRes, poolTotalsRes, poolDomainRes] = await Promise.all([
        db.execute(sql`
          SELECT
            lower(split_part(email, '@', 2)) AS domain,
            count(*)::int AS total,
            count(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS last_24h,
            count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS last_7d
          FROM public."user"
          GROUP BY 1
          ORDER BY total DESC
        `),
        db.execute(sql`
          SELECT
            COALESCE(a.provider_id, 'magic-link') AS method,
            count(DISTINCT u.id)::int AS user_count
          FROM public."user" u
          LEFT JOIN public.account a ON a.user_id = u.id
          GROUP BY 1
          ORDER BY user_count DESC
        `),
        db.execute(sql`
          SELECT
            count(*) FILTER (
              WHERE revoked_at IS NULL AND enabled = true AND (expires_at IS NULL OR expires_at > now())
            )::int AS active_keys,
            count(*) FILTER (WHERE revoked_at IS NULL AND enabled = false)::int AS disabled_keys,
            COALESCE(sum(request_count), 0)::bigint AS total_requests,
            count(DISTINCT user_id) FILTER (WHERE revoked_at IS NULL)::int AS users_with_keys
          FROM public.apikey
        `),
        db.execute(sql`
          SELECT provider, count(*)::int AS pool_count
          FROM public.user_provider_credentials
          GROUP BY provider
          ORDER BY pool_count DESC
          LIMIT 12
        `),
        db.execute(sql`
          SELECT
            count(DISTINCT user_id)::int AS users_with_pools,
            count(*)::int AS total_pools,
            count(DISTINCT user_id) FILTER (
              WHERE replace(lower(trim(credential_type)), '_', '-') IN ${OAUTH_POOL_TYPES}
            )::int AS oauth_pool_users
          FROM public.user_provider_credentials
        `),
        db.execute(sql`
          SELECT
            lower(split_part(u.email, '@', 2)) AS domain,
            count(DISTINCT c.user_id)::int AS pool_users
          FROM public.user_provider_credentials c
          JOIN public."user" u ON u.id = c.user_id
          GROUP BY 1
        `),
      ]);

      const domainRows = extractRows<{
        domain?: string;
        total?: number | string;
        last_24h?: number | string;
        last_7d?: number | string;
      }>(domainRes);

      let totalUsers = 0;
      let realUsers = 0;
      let disposableUsers = 0;
      let signups24hTotal = 0;
      let signups24hReal = 0;
      let signups7dTotal = 0;
      let signups7dReal = 0;

      const parsedDomains: typeof topDomains = [];
      for (const row of domainRows) {
        const domain = typeof row.domain === 'string' ? row.domain.trim().toLowerCase() : '';
        const total = Number(row.total ?? 0);
        const last24h = Number(row.last_24h ?? 0);
        const last7d = Number(row.last_7d ?? 0);
        totalUsers += total;
        signups24hTotal += last24h;
        signups7dTotal += last7d;

        const isBlocked = domain
          ? isDisposableEmailDomain(`probe@${domain}`, controls.extraBlockedEmailDomains)
          : false;
        const normalizedDomain = domain
          ? (extractEmailDomain(`probe@${domain}`) ?? domain)
          : 'unknown';

        if (isBlocked) {
          disposableUsers += total;
        } else {
          realUsers += total;
          signups24hReal += last24h;
          signups7dReal += last7d;
        }

        parsedDomains.push({
          domain: normalizedDomain,
          total,
          last24h,
          isBlocked,
          isMajor: MAJOR_EMAIL_PROVIDERS.has(normalizedDomain),
        });
      }

      topDomains = parsedDomains.slice(0, 12);

      // The denominator uses the same domain filter. Stored pools do not imply API usage.
      let usersWithPoolsReal = 0;
      for (const row of extractRows<{ domain?: string; pool_users?: number | string }>(poolDomainRes)) {
        const domain = typeof row.domain === 'string' ? row.domain.trim().toLowerCase() : '';
        const isBlocked = domain
          ? isDisposableEmailDomain(`probe@${domain}`, controls.extraBlockedEmailDomains)
          : false;
        if (!isBlocked) {
          usersWithPoolsReal += Number(row.pool_users ?? 0);
        }
      }

      const authRows = extractRows<{ method?: string; user_count?: number | string }>(authRes);
      authBreakdown = authRows.map((row) => ({
        method: typeof row.method === 'string' ? row.method : 'magic-link',
        count: Number(row.user_count ?? 0),
      }));

      const poolTotalRow = extractRows<{
        users_with_pools?: number | string;
        total_pools?: number | string;
        oauth_pool_users?: number | string;
      }>(poolTotalsRes)[0];

      const keyRow = extractRows<{
        active_keys?: number | string;
        disabled_keys?: number | string;
        total_requests?: number | string;
        users_with_keys?: number | string;
      }>(keyRes)[0];

      topProviders = extractRows<{ provider?: string; pool_count?: number | string }>(poolRes).map(
        (row) => ({
          provider: typeof row.provider === 'string' ? row.provider : 'unknown',
          count: Number(row.pool_count ?? 0),
        }),
      );

      stats = {
        totalUsers,
        realUsers,
        disposableUsers,
        signups24hTotal,
        signups24hReal,
        signups7dTotal,
        signups7dReal,
        activeKeys: Number(keyRow?.active_keys ?? 0),
        disabledKeys: Number(keyRow?.disabled_keys ?? 0),
        totalKeyRequests: Number(keyRow?.total_requests ?? 0),
        usersWithKeys: Number(keyRow?.users_with_keys ?? 0),
        usersWithPools: Number(poolTotalRow?.users_with_pools ?? 0),
        usersWithPoolsReal: Math.min(realUsers, usersWithPoolsReal),
        totalConnectedPools: Number(poolTotalRow?.total_pools ?? 0),
        oauthPoolUsers: Number(poolTotalRow?.oauth_pool_users ?? 0),
      };
    } catch {
      return adminJson({ error: 'Unable to aggregate admin overview stats.' }, 500);
    }
  }

  const obsSummary =
    obsRes.data && typeof obsRes.data.summary === 'object' && obsRes.data.summary !== null
      ? (obsRes.data.summary as Record<string, unknown>)
      : null;

  const checkpoint = checkpointRes.data;

  return adminJson({
    stats,
    authBreakdown,
    topProviders,
    topDomains,
    infra: {
      gatewayOk: healthRes.ok,
      gatewayStatus: healthRes.status,
      observatoryCalls24h: Number(obsSummary?.total_observed_calls_24h ?? 0),
      observatorySuccessRatePct:
        typeof obsSummary?.global_success_rate_pct === 'number'
          ? obsSummary.global_success_rate_pct
          : null,
      observatorySource:
        typeof obsRes.data?.data_source === 'string' ? obsRes.data.data_source : null,
      merkleOk: checkpointRes.ok,
      merkleTreeSize:
        typeof checkpoint?.treeSize === 'number'
          ? checkpoint.treeSize
          : typeof checkpoint?.size === 'number'
            ? checkpoint.size
            : null,
      merkleOrigin: typeof checkpoint?.origin === 'string' ? checkpoint.origin : null,
    },
    activeManualPauses,
    activeAutoOutages,
    activeOutages,
    controls,
    controlsStatus: controlsResult.status,
    recentAudit: auditResult.entries.slice(0, 20),
    auditLog: auditResult.entries.slice(0, 50),
    auditError: Boolean(auditResult.error),
    generatedAt: new Date().toISOString(),
  });
}

export const POST = rejectUnsupportedAdminMethod;
export const PUT = rejectUnsupportedAdminMethod;
export const PATCH = rejectUnsupportedAdminMethod;
export const DELETE = rejectUnsupportedAdminMethod;
export const OPTIONS = rejectUnsupportedAdminMethod;
