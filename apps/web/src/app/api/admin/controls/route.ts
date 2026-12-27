// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';
import { adminJson, requireAdminApiRequest } from '@/lib/admin-auth';
import {
  appendAdminAuditLog,
  normalizeAndValidateBlockedDomains,
  readAdminRuntimeControls,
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
    magicLinkDisabled: z.boolean().optional(),
    extraBlockedEmailDomains: z.array(z.string()).max(200).optional(),
    maxActiveKeysPerUserOverride: z.number().int().min(1).max(100).nullable().optional(),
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

  if (data.action === 'update_controls') {
    const current = await readAdminRuntimeControls();
    let nextDomains = current.extraBlockedEmailDomains;
    if (data.extraBlockedEmailDomains !== undefined) {
      const checked = normalizeAndValidateBlockedDomains(data.extraBlockedEmailDomains);
      if (!checked.ok) {
        return adminJson({ error: checked.error }, 400);
      }
      nextDomains = checked.domains;
    }

    const updated = {
      magicLinkDisabled: data.magicLinkDisabled ?? current.magicLinkDisabled,
      extraBlockedEmailDomains: nextDomains,
      maxActiveKeysPerUserOverride:
        data.maxActiveKeysPerUserOverride !== undefined
          ? data.maxActiveKeysPerUserOverride
          : current.maxActiveKeysPerUserOverride,
      updatedAt: new Date().toISOString(),
      updatedBy: admin.email || admin.userId,
    };

    try {
      const persisted = await writeAdminRuntimeControls(updated);
      await appendAdminAuditLog({
        actorUserId: admin.userId,
        actorEmail: admin.email,
        action: 'controls.update',
        target: 'admin:controls:v1',
        detail: `magicLinkDisabled=${persisted.magicLinkDisabled}, blockedDomains=${persisted.extraBlockedEmailDomains.length}, maxKeysOverride=${persisted.maxActiveKeysPerUserOverride ?? 'default'}`,
      });
      return adminJson({ ok: true, controls: persisted });
    } catch {
      return adminJson({ error: 'GATEWAY_KV binding unavailable; controls not saved.' }, 503);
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
      await appendAdminAuditLog({
        actorUserId: admin.userId,
        actorEmail: admin.email,
        action: 'ops.ping_indexnow',
        target: INDEXNOW_HOST,
        detail: `HTTP ${indexNowRes.status} (${urls.length} URLs)`,
      });

      return adminJson(
        { ok, status: indexNowRes.status, urlCount: urls.length },
        ok ? 200 : 502,
      );
    } catch {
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
        signal: AbortSignal.timeout(15_000),
      }),
    );

    const payload = (await res.json().catch(() => null)) as {
      readonly ok?: boolean;
      readonly summary?: Record<string, unknown>;
      readonly error?: string;
    } | null;

    const ok = res.ok && payload?.ok === true;
    const summary = payload?.summary ?? null;
    await appendAdminAuditLog({
      actorUserId: admin.userId,
      actorEmail: admin.email,
      action: 'ops.trigger_compactor',
      target: 'wireseal-verifier',
      detail: ok
        ? `Compacted=${String(summary?.receiptsCompacted ?? summary?.compactedCount ?? 0)}, treeSize=${String(summary?.treeSize ?? 'n/a')}`
        : `HTTP ${res.status}`,
    });

    return adminJson(
      { ok, status: res.status, summary, ...(payload?.error ? { error: payload.error } : {}) },
      ok ? 200 : 502,
    );
  } catch {
    return adminJson({ ok: false, error: 'Merkle compactor request failed.' }, 502);
  }
}
