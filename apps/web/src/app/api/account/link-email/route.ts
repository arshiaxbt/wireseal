// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import { createNeonHttpDb, user, verification } from '@wireseal/db';
import { bytesToBase64Url, sha256Hex } from '@wireseal/shared';
import { eq, or, sql } from 'drizzle-orm';
import { mutateForUser } from '@/lib/user-mutation';
import { pendingEmailLinks } from '@/lib/link-email';
import { resolveBaseUrl } from '@/lib/auth';
import { readRuntimeEnvVar, resolveCredentialActor } from '@/lib/credentials-store';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import {
  deliverTransactionalEmail,
  hasConfiguredEmailTransport,
  readTransactionalEmailConfig,
} from '@/lib/email-delivery';
import { readAdminRuntimeControlsWithStatus } from '@/lib/admin-controls';
import { isDisposableEmailDomain } from '@/lib/email-guard';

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
  response.headers.set('Cache-Control', PRIVATE_CACHE_CONTROL);
  response.headers.set('Vary', tokens.join(', '));
  return response;
}

const NO_STORE_HEADERS = {
  'Cache-Control': PRIVATE_CACHE_CONTROL,
  Vary: 'Cookie, Authorization',
} as const;
const VERIFICATION_TTL_MS = 15 * 60 * 1000;
const LINK_EMAIL_WINDOW_MS = 15 * 60 * 1000;
const MAX_LINK_EMAIL_PER_USER = 5;
const MAX_LINK_EMAIL_PER_TARGET = 3;
const linkEmailUserHits = new Map<string, number[]>();
const linkEmailTargetHits = new Map<string, number[]>();

function recordAndCheckRateLimit(
  bucket: Map<string, number[]>,
  key: string,
  maxHits: number,
  nowMs: number,
): boolean {
  const cutoff = nowMs - LINK_EMAIL_WINDOW_MS;
  const recent = (bucket.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= maxHits) {
    bucket.set(key, recent);
    return true;
  }
  recent.push(nowMs);
  if (bucket.size > 1024) {
    const oldest = bucket.keys().next().value;
    if (oldest !== undefined) bucket.delete(oldest);
  }
  bucket.set(key, recent);
  return false;
}

const BLOCKED_LINK_EMAIL_DOMAINS = [
  'oauth.wireseal.dev',
  'oauth.wireseal.invalid',
  'placeholder.invalid',
  'wireseal.local',
] as const;

function isDisallowedLinkEmail(email: string): boolean {
  const atIndex = email.lastIndexOf('@');
  if (atIndex < 0) return true;
  const domain = email.slice(atIndex + 1).toLowerCase();
  if (
    BLOCKED_LINK_EMAIL_DOMAINS.some(
      (blocked) => domain === blocked || domain.endsWith(`.${blocked}`),
    )
  ) {
    return true;
  }
  return isDisposableEmailDomain(email);
}

const LinkEmailSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(5, 'Enter a valid email address.')
    .max(254, 'Email address is too long.')
    .email('Enter a valid email address.')
    .refine((value) => !isDisallowedLinkEmail(value), {
      message:
        'Disposable, synthetic, or local placeholder email domains cannot be linked. Use a permanent email address.',
    }),
  returnTo: z.enum(['/keys', '/account']).optional(),
});

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function generateRandomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(new ArrayBuffer(byteLength));
  globalThis.crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export function HEAD() {
  return withPrivateCacheHeaders(new NextResponse(null, { status: 200 }));
}

export async function POST(request: Request) {
  try {
    return withPrivateCacheHeaders(await handlePost(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json(
        { error: 'link_email_failed', message: 'Unable to process email link request.' },
        { status: 500 },
      ),
    );
  }
}

async function handlePost(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const csrfErr = await checkCookieMutationCsrf(request, reqHeaders, requestUrl);
  if (csrfErr) {
    return csrfErr;
  }
  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });

  if (!actor) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'invalid_json', message: 'Malformed JSON body.' },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const parsed = LinkEmailSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'invalid_email',
        message: parsed.error.issues[0]?.message ?? 'Enter a valid email address.',
      },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const normalizedEmail = parsed.data.email;

  const controlsResult = await readAdminRuntimeControlsWithStatus();
  if (controlsResult.status === 'error' || controlsResult.status === 'invalid') {
    return NextResponse.json(
      {
        error: 'email_controls_unavailable',
        message: 'Email linking is temporarily unavailable. Please try again shortly.',
      },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }
  if (
    isDisposableEmailDomain(
      normalizedEmail,
      controlsResult.controls.extraBlockedEmailDomains,
    )
  ) {
    return NextResponse.json(
      {
        error: 'disposable_email_blocked',
        message:
          'Disposable, synthetic, or blocked email domains cannot be linked. Use a permanent email address.',
      },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  if (actor.isDemo) {
    return NextResponse.json(
      { ok: true, demo: true, email: normalizedEmail },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  }

  const nowRateMs = Date.now();
  if (
    recordAndCheckRateLimit(linkEmailUserHits, actor.userId, MAX_LINK_EMAIL_PER_USER, nowRateMs) ||
    recordAndCheckRateLimit(linkEmailTargetHits, normalizedEmail, MAX_LINK_EMAIL_PER_TARGET, nowRateMs)
  ) {
    return NextResponse.json(
      {
        error: 'rate_limit_exceeded',
        message: 'Too many email link requests. Please wait a few minutes and try again.',
      },
      { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': '900' } },
    );
  }

  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!databaseUrl) {
    return NextResponse.json(
      { error: 'database_unavailable', message: 'Database unavailable.' },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const db = createNeonHttpDb(databaseUrl);
  const existingUsers = await db
    .select({
      id: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
    })
    .from(user)
    .where(or(eq(user.id, actor.userId), eq(user.email, normalizedEmail)))
    .limit(2);

  const matchedUser = existingUsers.find((row) => row.email === normalizedEmail);
  if (matchedUser) {
    if (matchedUser.id !== actor.userId) {
      return NextResponse.json(
        {
          error: 'email_already_in_use',
          message: 'This email is already linked to another Wireseal account.',
        },
        { status: 409, headers: NO_STORE_HEADERS },
      );
    }
    if (matchedUser.emailVerified === true) {
      return NextResponse.json(
        { ok: true, alreadyLinked: true, email: normalizedEmail },
        { status: 200, headers: NO_STORE_HEADERS },
      );
    }
  }

  const originalEmail = existingUsers.find((row) => row.id === actor.userId)?.email;
  if (!originalEmail) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const rawToken = generateRandomBase64Url(32);
  const tokenHash = await sha256Hex(rawToken);
  // A fresh row ID also scopes delayed delivery-failure cleanup to this request.
  const verificationId = `vrf_${generateRandomBase64Url(12)}`;
  const returnTo = parsed.data.returnTo;
  const value = JSON.stringify({
    userId: actor.userId,
    email: normalizedEmail,
    originalEmail,
    ...(returnTo ? { returnTo } : {}),
  });
  const issued = await mutateForUser(db, actor.userId, sql`
    WITH owner AS (
      SELECT id FROM ${user} WHERE id = ${actor.userId} AND email = ${originalEmail}
    ), superseded AS (
      DELETE FROM ${verification}
      WHERE ${pendingEmailLinks(actor.userId)} AND EXISTS (SELECT 1 FROM owner)
    )
    INSERT INTO ${verification} (id, identifier, value, expires_at, created_at, updated_at)
    SELECT ${verificationId}, ${`link-email:${tokenHash}`}, ${value},
           statement_timestamp() + ${VERIFICATION_TTL_MS} * interval '1 millisecond',
           statement_timestamp(), statement_timestamp()
    FROM owner RETURNING id
  `);
  if (issued.length !== 1) {
    return NextResponse.json({ error: 'email_changed', message: 'Reload and try again.' }, { status: 409 });
  }

  const [emailConfig, runtimeEnv, vercelEnv] = await Promise.all([
    readTransactionalEmailConfig('link_email'),
    readRuntimeEnvVar('ENVIRONMENT'),
    readRuntimeEnvVar('VERCEL_ENV'),
  ]);

  const normalizedRuntimeEnv = runtimeEnv?.toLowerCase();
  const normalizedVercelEnv = vercelEnv?.toLowerCase();
  const isProdOrStaging =
    normalizedRuntimeEnv === 'production' ||
    normalizedRuntimeEnv === 'staging' ||
    normalizedVercelEnv === 'production' ||
    normalizedVercelEnv === 'preview' ||
    process.env.NODE_ENV === 'production';

  // Always resolve canonical app origin (only allow loopback requestUrl in non-prod dev/tests).
  const baseUrl = await resolveBaseUrl(isProdOrStaging ? undefined : requestUrl);
  const previewUrl = `${baseUrl}/api/account/link-email/verify?token=${encodeURIComponent(rawToken)}`;

  if (!hasConfiguredEmailTransport(emailConfig)) {
    if (isProdOrStaging) {
      await db.delete(verification).where(eq(verification.id, verificationId)).catch(() => undefined);
      return NextResponse.json(
        {
          error: 'email_service_unavailable',
          message: 'Email verification is temporarily unavailable. Please try again later.',
        },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }
    return NextResponse.json(
      {
        ok: true,
        sent: true,
        email: normalizedEmail,
        previewUrl,
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  }

  const safeUrl = escapeHtml(previewUrl);
  const safeEmail = escapeHtml(normalizedEmail);

  const delivery = await deliverTransactionalEmail(emailConfig, {
    to: normalizedEmail,
    subject: 'Link this email to your Wireseal account',
    dataVariables: {
      url: previewUrl,
      email: normalizedEmail,
      expiresMinutes: 15,
    },
    html: `
      <div style="font-family: ui-sans-serif, system-ui, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; color: #111;">
        <h2 style="font-size: 18px; font-weight: 600; margin-bottom: 12px;">Link this email to your Wireseal account</h2>
        <p style="font-size: 14px; line-height: 1.5; color: #444; margin-bottom: 20px;">
          Confirm <strong>${safeEmail}</strong> as a verified sign-in &amp; recovery email for your existing Wireseal account so your API keys, connected providers, and combos stay accessible across sessions.
        </p>
        <a href="${safeUrl}" style="display: inline-block; background: #111; color: #fff; text-decoration: none; padding: 10px 18px; border-radius: 6px; font-size: 14px; font-weight: 500;">
          Confirm &amp; Link Email
        </a>
        <p style="font-size: 12px; color: #777; margin-top: 20px;">
          This single-use verification link expires in 15 minutes. If you didn&rsquo;t request this, you can safely ignore this email.
        </p>
      </div>
    `,
  });

  if (!delivery.ok) {
    await db.delete(verification).where(eq(verification.id, verificationId)).catch(() => undefined);
    const isQuota = delivery.reason === 'quota_exceeded';
    return NextResponse.json(
      {
        error: isQuota ? 'email_quota_exceeded' : 'email_send_failed',
        message: isQuota
          ? 'Email verification is temporarily at daily capacity. Please retry tomorrow or continue using GitHub or Google sign-in.'
          : 'Could not send verification email. Please try again.',
      },
      { status: isQuota ? 429 : 502, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { ok: true, sent: true, email: normalizedEmail },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}
