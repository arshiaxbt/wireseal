// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { createNeonHttpDb, user, verification } from '@wireseal/db';
import { sha256Hex } from '@wireseal/shared';
import { eq } from 'drizzle-orm';
import { getAuth, resolveBaseUrl } from '@/lib/auth';
import { readRuntimeEnvVar } from '@/lib/credentials-store';

interface ClearCookieAttributes {
  readonly domain?: string;
  readonly path?: string;
  readonly httpOnly?: boolean;
  readonly secure?: boolean;
  readonly sameSite?: string;
  readonly partitioned?: boolean;
}

function serializeClearCookie(name: string, attributes: ClearCookieAttributes): string {
  const lower = name.toLowerCase();
  const isHostPrefix = lower.startsWith('__host-');
  const isSecurePrefix = lower.startsWith('__secure-');
  const secure = isHostPrefix || isSecurePrefix ? true : Boolean(attributes.secure);
  const path = isHostPrefix ? '/' : attributes.path || '/';
  const domain = isHostPrefix ? undefined : attributes.domain;

  const parts = [`${name}=`, 'Max-Age=0'];
  if (domain) {
    parts.push(`Domain=${domain}`);
  }
  if (path) {
    parts.push(`Path=${path}`);
  }
  if (attributes.httpOnly) {
    parts.push('HttpOnly');
  }
  if (secure) {
    parts.push('Secure');
  }
  if (attributes.sameSite) {
    const normalized = attributes.sameSite.toLowerCase();
    parts.push(`SameSite=${normalized.charAt(0).toUpperCase() + normalized.slice(1)}`);
  }
  if (attributes.partitioned) {
    parts.push('Partitioned');
  }
  return parts.join('; ');
}

const PRIVATE_CACHE_CONTROL = 'private, no-store, no-cache, must-revalidate';

function withPrivateCacheHeaders<T extends Response>(response: T): T {
  const existingVary = response.headers.get('vary');
  const tokens = existingVary
    ? existingVary
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    : [];
  for (const req of ['Cookie', 'Authorization']) {
    if (!tokens.some((t) => t.toLowerCase() === req.toLowerCase())) {
      tokens.push(req);
    }
  }
  try {
    response.headers.set('Cache-Control', PRIVATE_CACHE_CONTROL);
    response.headers.set('Vary', tokens.join(', '));
    return response;
  } catch {
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', PRIVATE_CACHE_CONTROL);
    headers.set('Vary', tokens.join(', '));
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    }) as T;
  }
}

function redirect303(location: string, clearCookieHeader?: string): NextResponse {
  const response = NextResponse.redirect(location, 303);
  withPrivateCacheHeaders(response);
  if (clearCookieHeader) {
    response.headers.append('Set-Cookie', clearCookieHeader);
  }
  return response;
}

function isAutomatedPrefetchRequest(headers: Headers): boolean {
  const secPurpose = (headers.get('sec-purpose') ?? '').toLowerCase();
  const purpose = (headers.get('purpose') ?? headers.get('x-purpose') ?? '').toLowerCase();
  const xMoz = (headers.get('x-moz') ?? '').toLowerCase();
  return (
    secPurpose.includes('prefetch') ||
    secPurpose.includes('preview') ||
    purpose.includes('prefetch') ||
    purpose.includes('preview') ||
    xMoz === 'prefetch'
  );
}

export async function HEAD() {
  // Never consume single-use verification tokens on email-scanner HEAD probes!
  return withPrivateCacheHeaders(new NextResponse(null, { status: 200 }));
}

export async function GET(request: Request) {
  try {
    return withPrivateCacheHeaders(await handleGet(request));
  } catch {
    const fallbackUrl = new URL(request.url);
    return redirect303(`${fallbackUrl.origin}/keys?link_error=invalid_or_expired`);
  }
}

async function handleGet(request: Request) {
  if (isAutomatedPrefetchRequest(request.headers)) {
    // Protect single-use tokens against email-scanner SafeLinks / browser prefetch consumption
    return new NextResponse(null, { status: 204 });
  }
  const requestUrl = new URL(request.url);
  const [baseUrl, databaseUrl] = await Promise.all([
    resolveBaseUrl(requestUrl),
    readRuntimeEnvVar('DATABASE_URL'),
  ]);

  const rawToken = requestUrl.searchParams.get('token')?.trim() ?? '';
  if (!rawToken || rawToken.length > 512 || !databaseUrl) {
    return redirect303(`${baseUrl}/keys?link_error=invalid_or_expired`);
  }

  const tokenHash = await sha256Hex(rawToken);
  const identifier = `link-email:${tokenHash}`;
  const db = createNeonHttpDb(databaseUrl);

  const rows = await db
    .select({
      id: verification.id,
      value: verification.value,
      expiresAt: verification.expiresAt,
    })
    .from(verification)
    .where(eq(verification.identifier, identifier))
    .limit(1);

  const row = rows[0] ?? null;
  if (!row) {
    return redirect303(`${baseUrl}/keys?link_error=invalid_or_expired`);
  }

  const expiresAtMs =
    row.expiresAt instanceof Date ? row.expiresAt.getTime() : Date.parse(String(row.expiresAt));
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
    await db.delete(verification).where(eq(verification.id, row.id)).catch(() => undefined);
    return redirect303(`${baseUrl}/keys?link_error=invalid_or_expired`);
  }

  // ATOMIC SINGLE-USE: delete token row BEFORE updating user so concurrent replays cannot both win.
  const deletedRows = await db
    .delete(verification)
    .where(eq(verification.id, row.id))
    .returning({ id: verification.id });
  if (!Array.isArray(deletedRows) || deletedRows.length === 0) {
    return redirect303(`${baseUrl}/keys?link_error=invalid_or_expired`);
  }

  let parsedPayload: { userId?: unknown; email?: unknown };
  try {
    parsedPayload = JSON.parse(row.value) as { userId?: unknown; email?: unknown };
  } catch {
    return redirect303(`${baseUrl}/keys?link_error=invalid_or_expired`);
  }

  const targetUserId = typeof parsedPayload.userId === 'string' ? parsedPayload.userId.trim() : '';
  const targetEmail =
    typeof parsedPayload.email === 'string' ? parsedPayload.email.trim().toLowerCase() : '';
  if (!targetUserId || !targetEmail) {
    return redirect303(`${baseUrl}/keys?link_error=invalid_or_expired`);
  }

  // Re-check email uniqueness against OTHER users before mutating user row.
  const existingByEmail = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, targetEmail))
    .limit(1);

  if (existingByEmail[0] && existingByEmail[0].id !== targetUserId) {
    return redirect303(`${baseUrl}/keys?link_error=email_already_in_use`);
  }

  try {
    await db
      .update(user)
      .set({
        email: targetEmail,
        emailVerified: true,
        updatedAt: new Date(),
      })
      .where(eq(user.id, targetUserId));
  } catch {
    return redirect303(`${baseUrl}/keys?link_error=email_already_in_use`);
  }

  // Clear Better Auth's 5-min cookie cache so the next request reads the updated verified email immediately.
  let clearSessionDataCookie: string | undefined;
  try {
    const authInstance = await getAuth(requestUrl);
    const authCtx = await authInstance.$context;
    const dataCookie = authCtx.authCookies.sessionData;
    clearSessionDataCookie = serializeClearCookie(dataCookie.name, dataCookie.attributes);
  } catch (err) {
    console.warn('[wireseal-link-email] Failed to construct sessionData clear cookie:', err);
  }

  return redirect303(`${baseUrl}/keys?linked=email`, clearSessionDataCookie);
}
