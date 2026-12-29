// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';
import {
  adminJson,
  rejectUnsupportedAdminMethod,
  requireAdminApiRequest,
} from '@/lib/admin-auth';
import {
  ADMIN_MAX_BLOCKED_DOMAINS,
  appendAdminAuditLog,
  normalizeAndValidateBlockedDomains,
  normalizeDomainHostname,
  readAdminRuntimeControlsWithStatus,
  writeAdminRuntimeControls,
} from '@/lib/admin-controls';
import { getCloudflareEnv, readRuntimeEnvVar } from '@/lib/runtime-env';

export const dynamic = 'force-dynamic';

const INDEXNOW_HOST = 'wireseal.dev';
const INDEXNOW_SITEMAP_URL = `https://${INDEXNOW_HOST}/sitemap.xml`;
// Public IndexNow domain verification key served at apps/web/public/896207be313aed937143c5d1ecf8a6a8.txt (not a secret).
const INDEXNOW_KEY = '896207be313aed937143c5d1ecf8a6a8'; // gitleaks:allow
const INDEXNOW_KEY_LOCATION = `https://${INDEXNOW_HOST}/${INDEXNOW_KEY}.txt`;
const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';

const ControlsActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_controls'),
    expectedVersion: z.number().int().nonnegative().optional(),
    magicLinkDisabled: z.boolean().optional(),
    extraBlockedEmailDomains: z.array(z.string()).max(ADMIN_MAX_BLOCKED_DOMAINS).optional(),
    maxActiveKeysPerUserOverride: z.number().int().min(1).max(100).nullable().optional(),
  }),
  z.object({
    action: z.literal('add_domain'),
    domain: z.string().trim().min(1).max(253),
    expectedVersion: z.number().int().nonnegative().optional(),
  }),
  z.object({
    action: z.literal('remove_domain'),
    domain: z.string().trim().min(1).max(253),
    expectedVersion: z.number().int().nonnegative().optional(),
  }),
  z.object({
    action: z.literal('ping_indexnow'),
  }),
  z.object({
    action: z.literal('trigger_compactor'),
  }),
]);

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

  const parsed = ControlsActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return adminJson({ error: 'Invalid controls request payload.', issues: parsed.error.issues }, 400);
  }

  const data = parsed.data;

  if (
    data.action === 'update_controls' ||
    data.action === 'add_domain' ||
    data.action === 'remove_domain'
  ) {
    // Always bypass cache and fail closed on KV read errors or corruption (never erase controls).
    const readResult = await readAdminRuntimeControlsWithStatus({ bypassCache: true });
    if (
      readResult.status === 'error' ||
      readResult.status === 'invalid' ||
      readResult.status === 'unconfigured'
    ) {
      return adminJson(
        {
          error:
            readResult.status === 'unconfigured'
              ? 'GATEWAY_KV binding unavailable; controls cannot be modified.'
              : 'Unable to safely read current controls from KV; mutation aborted to prevent overwriting settings.',
        },
        503,
      );
    }

    const current = readResult.controls;
    if (data.expectedVersion !== undefined && data.expectedVersion !== current.version) {
      return adminJson(
        {
          error: 'Controls were updated concurrently. Refresh and retry your change.',
          code: 'controls_version_conflict',
          currentVersion: current.version,
        },
        409,
      );
    }

    let nextDomains = current.extraBlockedEmailDomains;
    let nextMagicLinkDisabled = current.magicLinkDisabled;
    let nextMaxKeys = current.maxActiveKeysPerUserOverride;
    let auditAction = 'controls.update';
    let auditTargetId = 'admin:controls:v1';

    if (data.action === 'update_controls') {
      if (data.extraBlockedEmailDomains !== undefined) {
        const checked = normalizeAndValidateBlockedDomains(data.extraBlockedEmailDomains);
        if (!checked.ok) {
          return adminJson({ error: checked.error }, 400);
        }
        nextDomains = checked.domains;
      }
      if (data.magicLinkDisabled !== undefined) {
        nextMagicLinkDisabled = data.magicLinkDisabled;
      }
      if (data.maxActiveKeysPerUserOverride !== undefined) {
        nextMaxKeys = data.maxActiveKeysPerUserOverride;
      }
    } else if (data.action === 'add_domain') {
      const checked = normalizeDomainHostname(data.domain);
      if (!checked.ok) {
        return adminJson({ error: checked.error }, 400);
      }
      const existingSet = new Set(current.extraBlockedEmailDomains);
      if (!existingSet.has(checked.domain)) {
        if (existingSet.size >= ADMIN_MAX_BLOCKED_DOMAINS) {
          return adminJson(
            { error: `At most ${ADMIN_MAX_BLOCKED_DOMAINS} dynamic blocked domains are supported.` },
            400,
          );
        }
        nextDomains = [...current.extraBlockedEmailDomains, checked.domain];
      }
      auditAction = 'controls.add_domain';
      auditTargetId = checked.domain;
    } else {
      const trimmed = data.domain.trim().toLowerCase();
      let end = trimmed.length;
      while (end > 0 && trimmed.charCodeAt(end - 1) === 46) {
        end -= 1;
      }
      const normalized = end === trimmed.length ? trimmed : trimmed.slice(0, end);
      nextDomains = current.extraBlockedEmailDomains.filter((d) => d !== normalized);
      auditAction = 'controls.remove_domain';
      auditTargetId = normalized;
    }

    const updated = {
      version: current.version + 1,
      magicLinkDisabled: nextMagicLinkDisabled,
      extraBlockedEmailDomains: nextDomains,
      maxActiveKeysPerUserOverride: nextMaxKeys,
      updatedAt: new Date().toISOString(),
      updatedByUserId: admin.userId,
    };

    try {
      const persisted = await writeAdminRuntimeControls(updated);
      const auditRecorded = await appendAdminAuditLog({
        actorUserId: admin.userId,
        action: auditAction,
        targetType: 'controls',
        targetId: auditTargetId,
        count: persisted.extraBlockedEmailDomains.length,
        outcome: 'ok',
        status: 200,
      });
      return adminJson({
        ok: true,
        controls: persisted,
        ...(auditRecorded ? {} : { auditWarning: true }),
      });
    } catch {
      await appendAdminAuditLog({
        actorUserId: admin.userId,
        action: auditAction,
        targetType: 'controls',
        targetId: auditTargetId,
        outcome: 'error',
        status: 503,
      });
      return adminJson({ error: 'GATEWAY_KV write failed; controls not saved.' }, 503);
    }
  }

  if (data.action === 'ping_indexnow') {
    try {
      const sitemapRes = await fetch(INDEXNOW_SITEMAP_URL, {
        headers: { 'User-Agent': 'Wireseal-Admin-IndexNow/1.0' },
        redirect: 'manual',
        signal: AbortSignal.timeout(8_000),
      });
      if (sitemapRes.status >= 300 || !sitemapRes.ok) {
        return adminJson(
          { ok: false, error: `Sitemap fetch returned HTTP ${sitemapRes.status}.` },
          502,
        );
      }

      const xml = await sitemapRes.text();
      const urls = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g), (match) =>
        match[1]!.trim(),
      ).filter((rawUrl) => {
        try {
          const parsedUrl = new URL(rawUrl);
          return parsedUrl.protocol === 'https:' && parsedUrl.hostname === INDEXNOW_HOST;
        } catch {
          return false;
        }
      });

      if (urls.length === 0) {
        return adminJson({ ok: false, error: 'No wireseal.dev URLs found in sitemap.' }, 502);
      }

      const indexNowRes = await fetch(INDEXNOW_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        redirect: 'manual',
        signal: AbortSignal.timeout(8_000),
        body: JSON.stringify({
          host: INDEXNOW_HOST,
          key: INDEXNOW_KEY,
          keyLocation: INDEXNOW_KEY_LOCATION,
          urlList: urls,
        }),
      });

      const ok = indexNowRes.status === 200 || indexNowRes.status === 202;
      const auditRecorded = await appendAdminAuditLog({
        actorUserId: admin.userId,
        action: 'ops.ping_indexnow',
        targetType: 'ops',
        targetId: INDEXNOW_HOST,
        count: urls.length,
        outcome: ok ? 'ok' : 'error',
        status: ok ? 200 : 502,
      });

      return adminJson(
        {
          ok,
          status: indexNowRes.status,
          urlCount: urls.length,
          ...(auditRecorded ? {} : { auditWarning: true }),
        },
        ok ? 200 : 502,
      );
    } catch {
      await appendAdminAuditLog({
        actorUserId: admin.userId,
        action: 'ops.ping_indexnow',
        targetType: 'ops',
        targetId: INDEXNOW_HOST,
        outcome: 'error',
        status: 502,
      });
      return adminJson({ ok: false, error: 'IndexNow submission failed.' }, 502);
    }
  }

  // trigger_compactor
  const [cfEnv, internalSecret] = await Promise.all([
    getCloudflareEnv(),
    readRuntimeEnvVar('INTERNAL_VERIFIER_SECRET'),
  ]);
  const verifier = cfEnv?.VERIFIER;
  if (!verifier?.fetch || !internalSecret) {
    return adminJson(
      { ok: false, error: 'Verifier binding or INTERNAL_VERIFIER_SECRET is unavailable.' },
      503,
    );
  }

  try {
    const res = await verifier.fetch(
      new Request('https://verifier.internal/internal/compact', {
        method: 'POST',
        headers: {
          'X-Wireseal-Internal-Secret': internalSecret,
          'Content-Type': 'application/json',
        },
        body: '{}',
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      }),
    );

    if (res.status >= 300 && res.status < 400) {
      return adminJson(
        { ok: false, error: `Verifier returned unexpected redirect (HTTP ${res.status}).` },
        502,
      );
    }

    const payload = (await res.json().catch(() => null)) as {
      readonly ok?: boolean;
      readonly summary?: Record<string, unknown>;
      readonly error?: string;
    } | null;

    const ok = res.ok && payload?.ok === true;
    const summary = payload?.summary ?? null;
    const compactedCount = Number(summary?.receiptsCompacted ?? summary?.compactedCount ?? 0);
    const auditRecorded = await appendAdminAuditLog({
      actorUserId: admin.userId,
      action: 'ops.trigger_compactor',
      targetType: 'ops',
      targetId: 'wireseal-verifier',
      ...(Number.isInteger(compactedCount) && compactedCount >= 0 ? { count: compactedCount } : {}),
      outcome: ok ? 'ok' : 'error',
      status: ok ? 200 : 502,
    });

    return adminJson(
      {
        ok,
        status: res.status,
        summary,
        ...(payload?.error ? { error: payload.error } : {}),
        ...(auditRecorded ? {} : { auditWarning: true }),
      },
      ok ? 200 : 502,
    );
  } catch {
    await appendAdminAuditLog({
      actorUserId: admin.userId,
      action: 'ops.trigger_compactor',
      targetType: 'ops',
      targetId: 'wireseal-verifier',
      outcome: 'error',
      status: 502,
    });
    return adminJson({ ok: false, error: 'Merkle compactor request failed.' }, 502);
  }
}

export const GET = rejectUnsupportedAdminMethod;
export const HEAD = rejectUnsupportedAdminMethod;
export const PUT = rejectUnsupportedAdminMethod;
export const PATCH = rejectUnsupportedAdminMethod;
export const DELETE = rejectUnsupportedAdminMethod;
export const OPTIONS = rejectUnsupportedAdminMethod;
