// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { sha256Hex } from '@wireseal/shared';
import { getAuth, isSyntheticOAuthEmail } from '@/lib/auth';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import { readRuntimeEnvVar } from '@/lib/runtime-env';

export interface AdminActor {
  readonly userId: string;
  readonly email: string;
  readonly name: string;
}

export const ADMIN_NO_STORE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Robots-Tag': 'noindex, nofollow',
  Vary: 'Cookie, Authorization',
};

const ADMIN_MUTATION_RATE_WINDOW_MS = 60_000;
const ADMIN_MUTATION_RATE_MAX = 60;
const ADMIN_MUTATION_MAX_ACTORS = 256;
const adminMutationHits = new Map<string, number[]>();

/** @internal */
export function resetAdminMutationRateLimitForTests(): void {
  adminMutationHits.clear();
}

function checkAdminMutationRateLimit(actorUserId: string, nowMs = Date.now()): {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
} {
  const cutoff = nowMs - ADMIN_MUTATION_RATE_WINDOW_MS;
  const recent = (adminMutationHits.get(actorUserId) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= ADMIN_MUTATION_RATE_MAX) {
    adminMutationHits.set(actorUserId, recent);
    const oldest = recent[0] ?? nowMs;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + ADMIN_MUTATION_RATE_WINDOW_MS - nowMs) / 1000),
    );
    return { allowed: false, retryAfterSeconds };
  }
  recent.push(nowMs);
  if (adminMutationHits.size >= ADMIN_MUTATION_MAX_ACTORS && !adminMutationHits.has(actorUserId)) {
    const oldestKey = adminMutationHits.keys().next().value;
    if (oldestKey !== undefined) adminMutationHits.delete(oldestKey);
  }
  adminMutationHits.set(actorUserId, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

function parseAllowlist(raw: string | undefined, lowercase: boolean): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) => (lowercase ? entry.trim().toLowerCase() : entry.trim()))
    .filter((entry) => entry.length > 0);
}

/**
 * Constant-time equality via SHA-256 digests so neither length nor prefix timing leaks.
 */
async function constantTimeEqualString(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  let diff = hashA.length ^ hashB.length;
  const maxLen = Math.max(hashA.length, hashB.length);
  for (let i = 0; i < maxLen; i++) {
    diff |= (hashA.charCodeAt(i) || 0) ^ (hashB.charCodeAt(i) || 0);
  }
  return diff === 0;
}

async function constantTimeInList(value: string, allowlist: readonly string[]): Promise<boolean> {
  let matched = false;
  for (const candidate of allowlist) {
    if (await constantTimeEqualString(value, candidate)) {
      matched = true;
    }
  }
  return matched;
}

function withAdminHeaders<T extends Response>(response: T): T {
  for (const [key, value] of Object.entries(ADMIN_NO_STORE_HEADERS)) {
    response.headers.set(key, value);
  }
  return response;
}

export function adminJson(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: ADMIN_NO_STORE_HEADERS,
  });
}

/**
 * Strictly fail-closed owner admin authorization:
 * - Returns `null` if BOTH `ADMIN_USER_IDS` and `ADMIN_EMAILS` are empty/unset.
 * - Always disables Better Auth cookie cache to reject revoked sessions immediately.
 * - Matches `user.id` in `ADMIN_USER_IDS` OR (`user.emailVerified === true` AND non-synthetic email in `ADMIN_EMAILS`).
 */
export async function resolveAdminSession(
  reqHeaders: Headers,
  requestUrl?: URL,
): Promise<AdminActor | null> {
  const [rawIds, rawEmails] = await Promise.all([
    readRuntimeEnvVar('ADMIN_USER_IDS'),
    readRuntimeEnvVar('ADMIN_EMAILS'),
  ]);

  const allowedIds = parseAllowlist(rawIds, false);
  const allowedEmails = parseAllowlist(rawEmails, true);
  if (allowedIds.length === 0 && allowedEmails.length === 0) {
    return null;
  }

  try {
    const authInstance = await getAuth(requestUrl);
    const session = await authInstance.api.getSession({
      headers: reqHeaders,
      query: { disableCookieCache: true },
    });

    const user = session?.user;
    if (!user?.id) return null;

    const idMatched =
      allowedIds.length > 0 && (await constantTimeInList(user.id.trim(), allowedIds));

    const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
    const emailEligible =
      allowedEmails.length > 0 &&
      user.emailVerified === true &&
      email.length > 0 &&
      !isSyntheticOAuthEmail(email);
    const emailMatched = emailEligible && (await constantTimeInList(email, allowedEmails));

    if (!idMatched && !emailMatched) {
      return null;
    }

    return {
      userId: user.id,
      email: typeof user.email === 'string' ? user.email : '',
      name: typeof user.name === 'string' ? user.name : 'Owner',
    };
  } catch {
    return null;
  }
}

export async function requireAdminPageSession(): Promise<AdminActor | null> {
  const reqHeaders = await headers();
  return resolveAdminSession(reqHeaders);
}

/**
 * Guards `/api/admin/*` routes.
 * - Resolves authoritative admin session FIRST and returns stealth `404` for unauthorized callers
 *   BEFORE running CSRF/Content-Type checks so route existence is never disclosed.
 * - When `mutate: true`, validates same-origin CSRF (and JSON Content-Type for cookies) for admins.
 */
export async function requireAdminApiRequest(
  request: Request,
  options?: { readonly mutate?: boolean },
): Promise<
  { readonly ok: true; readonly admin: AdminActor } | { readonly ok: false; readonly response: NextResponse }
> {
  const requestUrl = new URL(request.url);
  const admin = await resolveAdminSession(request.headers, requestUrl);
  if (!admin) {
    return {
      ok: false,
      response: adminJson({ error: 'Not found' }, 404),
    };
  }

  if (options?.mutate) {
    const csrfError = await checkCookieMutationCsrf(request, request.headers, requestUrl);
    if (csrfError) {
      return { ok: false, response: withAdminHeaders(csrfError) };
    }
    const rate = checkAdminMutationRateLimit(admin.userId);
    if (!rate.allowed) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: 'Admin mutation rate limit exceeded. Please wait before retrying.' },
          {
            status: 429,
            headers: {
              ...ADMIN_NO_STORE_HEADERS,
              'Retry-After': String(rate.retryAfterSeconds),
            },
          },
        ),
      };
    }
  }

  return { ok: true, admin };
}

/**
 * Eliminates HTTP 405 stealth enumeration on `/api/admin/**`:
 * - Unauthenticated / non-admin callers receive stealth `404` with `ADMIN_NO_STORE_HEADERS`.
 * - Authenticated owner admins receive `405` with `ADMIN_NO_STORE_HEADERS`.
 */
export async function rejectUnsupportedAdminMethod(request: Request): Promise<NextResponse> {
  const authResult = await requireAdminApiRequest(request);
  if (!authResult.ok) return authResult.response;
  return adminJson({ error: 'Method not allowed.' }, 405);
}
