// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';
import { bytesToBase64Url } from '@wireseal/shared';
import { MAJOR_EMAIL_PROVIDERS } from '@/lib/email-guard';
import { getCloudflareEnv } from '@/lib/runtime-env';

export const KV_ADMIN_CONTROLS_KEY = 'admin:controls:v1';
export const KV_ADMIN_AUDIT_KEY = 'admin:audit:v1';
export const ADMIN_MAX_BLOCKED_DOMAINS = 200;
export const ADMIN_AUDIT_MAX_ENTRIES = 100;
const ADMIN_AUDIT_TTL_SECONDS = 30 * 24 * 60 * 60;
const ADMIN_CONTROLS_CACHE_TTL_MS = 30_000;

export const ADMIN_DOMAIN_HOSTNAME_RE =
  /^(?!.*\.\.)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export const AdminRuntimeControlsSchema = z.object({
  magicLinkDisabled: z.boolean().default(false),
  extraBlockedEmailDomains: z.array(z.string()).max(ADMIN_MAX_BLOCKED_DOMAINS).default([]),
  maxActiveKeysPerUserOverride: z.number().int().min(1).max(100).nullable().default(null),
  updatedAt: z.string().nullable().default(null),
  updatedBy: z.string().nullable().default(null),
});

export type AdminRuntimeControls = z.infer<typeof AdminRuntimeControlsSchema>;

export const DEFAULT_ADMIN_CONTROLS: AdminRuntimeControls = {
  magicLinkDisabled: false,
  extraBlockedEmailDomains: [],
  maxActiveKeysPerUserOverride: null,
  updatedAt: null,
  updatedBy: null,
};

export const AdminAuditEntrySchema = z.object({
  id: z.string(),
  at: z.string(),
  actorUserId: z.string(),
  actorEmail: z.string(),
  action: z.string(),
  target: z.string(),
  detail: z.string(),
});

export type AdminAuditEntry = z.infer<typeof AdminAuditEntrySchema>;

let cachedControls: { readonly value: AdminRuntimeControls; readonly expiresAt: number } | null = null;

export function resetAdminControlsCacheForTests(): void {
  cachedControls = null;
}

export function normalizeAndValidateBlockedDomains(
  domains: readonly string[],
): { readonly ok: true; readonly domains: string[] } | { readonly ok: false; readonly error: string } {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const raw of domains) {
    const candidate = raw.trim().toLowerCase().replace(/\.+$/, '');
    if (!candidate) continue;
    if (!ADMIN_DOMAIN_HOSTNAME_RE.test(candidate)) {
      return {
        ok: false,
        error: `Invalid domain hostname: "${candidate}". Use a bare domain such as example.com.`,
      };
    }
    if (MAJOR_EMAIL_PROVIDERS.has(candidate)) {
      return {
        ok: false,
        error: `Cannot block major email provider "${candidate}".`,
      };
    }
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    normalized.push(candidate);
  }

  if (normalized.length > ADMIN_MAX_BLOCKED_DOMAINS) {
    return {
      ok: false,
      error: `At most ${ADMIN_MAX_BLOCKED_DOMAINS} dynamic blocked domains are supported.`,
    };
  }

  return { ok: true, domains: normalized };
}

/**
 * Reads `admin:controls:v1` from `GATEWAY_KV` with a 30s in-isolate cache of the plain object
 * (never caching an in-flight Promise across Cloudflare IoContexts).
 */
export async function readAdminRuntimeControls(): Promise<AdminRuntimeControls> {
  const now = Date.now();
  if (cachedControls && cachedControls.expiresAt > now) {
    return cachedControls.value;
  }

  try {
    const cfEnv = await getCloudflareEnv();
    const kv = cfEnv?.GATEWAY_KV;
    if (!kv) {
      return DEFAULT_ADMIN_CONTROLS;
    }
    const raw = await kv.get(KV_ADMIN_CONTROLS_KEY, 'text').catch(() => null);
    if (!raw) {
      cachedControls = { value: DEFAULT_ADMIN_CONTROLS, expiresAt: now + ADMIN_CONTROLS_CACHE_TTL_MS };
      return DEFAULT_ADMIN_CONTROLS;
    }
    const parsed = AdminRuntimeControlsSchema.safeParse(JSON.parse(raw));
    const value = parsed.success ? parsed.data : DEFAULT_ADMIN_CONTROLS;
    cachedControls = { value, expiresAt: now + ADMIN_CONTROLS_CACHE_TTL_MS };
    return value;
  } catch {
    return DEFAULT_ADMIN_CONTROLS;
  }
}

/**
 * Persists `admin:controls:v1` (no expiration so safety blocks never silently vanish)
 * and updates the in-isolate cache immediately.
 */
export async function writeAdminRuntimeControls(
  controls: AdminRuntimeControls,
): Promise<AdminRuntimeControls> {
  const validated = AdminRuntimeControlsSchema.parse(controls);
  const cfEnv = await getCloudflareEnv();
  const kv = cfEnv?.GATEWAY_KV;
  if (!kv) {
    throw new Error('GATEWAY_KV binding is unavailable.');
  }
  await kv.put(KV_ADMIN_CONTROLS_KEY, JSON.stringify(validated));
  cachedControls = { value: validated, expiresAt: Date.now() + ADMIN_CONTROLS_CACHE_TTL_MS };
  return validated;
}

export async function readAdminAuditLog(): Promise<AdminAuditEntry[]> {
  try {
    const cfEnv = await getCloudflareEnv();
    const kv = cfEnv?.GATEWAY_KV;
    if (!kv) return [];
    const raw = await kv.get(KV_ADMIN_AUDIT_KEY, 'text').catch(() => null);
    if (!raw) return [];
    const parsed = z.array(AdminAuditEntrySchema).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.slice(0, ADMIN_AUDIT_MAX_ENTRIES) : [];
  } catch {
    return [];
  }
}

export async function appendAdminAuditLog(entry: {
  readonly actorUserId: string;
  readonly actorEmail: string;
  readonly action: string;
  readonly target: string;
  readonly detail: string;
}): Promise<boolean> {
  try {
    const cfEnv = await getCloudflareEnv();
    const kv = cfEnv?.GATEWAY_KV;
    if (!kv) return false;
    const idBytes = new Uint8Array(new ArrayBuffer(8));
    globalThis.crypto.getRandomValues(idBytes);
    const nextEntry: AdminAuditEntry = {
      id: `aud_${bytesToBase64Url(idBytes)}`,
      at: new Date().toISOString(),
      actorUserId: entry.actorUserId,
      actorEmail: entry.actorEmail,
      action: entry.action,
      target: entry.target.slice(0, 160),
      detail: entry.detail.slice(0, 300),
    };
    const existing = await readAdminAuditLog();
    const updated = [nextEntry, ...existing].slice(0, ADMIN_AUDIT_MAX_ENTRIES);
    await kv.put(KV_ADMIN_AUDIT_KEY, JSON.stringify(updated), {
      expirationTtl: ADMIN_AUDIT_TTL_SECONDS,
    });
    return true;
  } catch {
    return false;
  }
}
