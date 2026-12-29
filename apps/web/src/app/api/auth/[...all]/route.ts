// SPDX-License-Identifier: AGPL-3.0-only
import { readWebRequest } from '@/lib/read-web-request';
import { NextResponse } from 'next/server';
import { toNextJsHandler } from 'better-auth/next-js';
import { bytesToBase64Url } from '@wireseal/shared';
import { createNeonHttpDb } from '@wireseal/db';
import { sql } from 'drizzle-orm';
import { getAuth } from '@/lib/auth';
import { readAdminRuntimeControlsWithStatus } from '@/lib/admin-controls';
import { checkMagicLinkEmailGuard, isDisposableEmailDomain } from '@/lib/email-guard';
import { readRuntimeEnvVar } from '@/lib/runtime-env';
import { verifyTurnstileToken } from '@/lib/turnstile';

const PRIVATE_CACHE_CONTROL = 'private, no-store, no-cache, must-revalidate';

function withPrivateCacheHeaders(response: Response): Response {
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
  const varyValue = tokens.join(', ');
  try {
    response.headers.set('Cache-Control', PRIVATE_CACHE_CONTROL);
    response.headers.set('Vary', varyValue);
    return response;
  } catch {
    const clonedHeaders = new Headers(response.headers);
    clonedHeaders.set('Cache-Control', PRIVATE_CACHE_CONTROL);
    clonedHeaders.set('Vary', varyValue);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: clonedHeaders,
    });
  }
}

function extractClientIp(request: Request): string | null {
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  const xff = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return xff || null;
}

async function handleAuthRequest(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    let authRequest = request;

    // Fast-path anonymous get-session: avoid instantiating Better Auth / Drizzle / Neon Postgres
    // when the browser has no session cookie and no Authorization header.
    if (
      request.method === 'GET' &&
      url.pathname.endsWith('/get-session') &&
      !request.headers.has('authorization')
    ) {
      const cookieHeader = request.headers.get('cookie') ?? '';
      if (!cookieHeader.includes('session_token') && !cookieHeader.includes('better-auth')) {
        return withPrivateCacheHeaders(NextResponse.json(null, { status: 200 }));
      }
    }

    // Enforce Magic Link kill-switch and dynamic blocked domains BEFORE token consumption on verify.
    if (url.pathname.includes('magic-link/verify')) {
      const controlsResult = await readAdminRuntimeControlsWithStatus();
      if (controlsResult.status === 'error' || controlsResult.status === 'invalid') {
        const msg =
          'Email sign-in verification is temporarily unavailable. Please sign in with GitHub, Google, or X.';
        return withPrivateCacheHeaders(
          NextResponse.json({ code: 'magic_link_controls_unavailable', error: msg, message: msg }, { status: 503 }),
        );
      }
      if (controlsResult.controls.magicLinkDisabled) {
        const msg =
          'Email sign-in is temporarily paused. Please sign in instantly with GitHub, Google, or X.';
        return withPrivateCacheHeaders(
          NextResponse.json({ code: 'magic_link_disabled', error: msg, message: msg }, { status: 503 }),
        );
      }
      const tokenParam = url.searchParams.get('token')?.trim();
      if (tokenParam && controlsResult.controls.extraBlockedEmailDomains.length > 0) {
        const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
        if (databaseUrl) {
          const digest = await globalThis.crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode(tokenParam),
          );
          const identifier = `magic-link:${bytesToBase64Url(new Uint8Array(digest))}`;
          const db = createNeonHttpDb(databaseUrl);
          const lookup = await db.execute(sql`
            SELECT value FROM public.verification WHERE identifier = ${identifier} LIMIT 1
          `);
          const row = (
            Array.isArray(lookup)
              ? lookup[0]
              : (lookup as { rows?: Array<Record<string, unknown>> }).rows?.[0]
          ) as { value?: unknown } | undefined;
          if (typeof row?.value === 'string') {
            let pendingEmail: string | null = null;
            try {
              const parsedRecord = JSON.parse(row.value) as { email?: unknown };
              if (typeof parsedRecord?.email === 'string') pendingEmail = parsedRecord.email;
            } catch {
              pendingEmail = null;
            }
            if (
              pendingEmail &&
              isDisposableEmailDomain(pendingEmail, controlsResult.controls.extraBlockedEmailDomains)
            ) {
              const msg =
                'Disposable email addresses are not supported. Please use a permanent email or sign in with GitHub, Google, or X.';
              return withPrivateCacheHeaders(
                NextResponse.json(
                  { code: 'disposable_email_blocked', error: msg, message: msg },
                  { status: 403 },
                ),
              );
            }
          }
        }
      }
    }

    // Enforce disposable email blocking, Cloudflare Turnstile, and burst rate limits on Magic Link POST requests
    if (request.method === 'POST' && url.pathname.includes('magic-link')) {
      const mediaType = (request.headers.get('content-type') || '')
        .split(';')[0]
        ?.trim()
        .toLowerCase();
      if (mediaType !== 'application/json') {
        const msg = 'Magic link requests require Content-Type: application/json.';
        return withPrivateCacheHeaders(
          NextResponse.json(
            { code: 'unsupported_media_type', error: msg, message: msg },
            { status: 415 },
          ),
        );
      }

      let token = request.headers.get('x-turnstile-token')?.trim() || undefined;
      const input = await readWebRequest(request, 64 * 1024);
      if (!input.ok) {
        const oversized = input.reason === 'too_large';
        const message = oversized ? 'Magic link request exceeds 64 KiB.' : 'Unreadable magic link request.';
        return withPrivateCacheHeaders(NextResponse.json(
          { code: oversized ? 'payload_too_large' : 'invalid_json', error: message, message },
          { status: oversized ? 413 : 400 },
        ));
      }
      let emailFromBody: string | undefined;
      try {
        const body = JSON.parse(input.text) as
          | { turnstileToken?: unknown; email?: unknown }
          | null;
        if (!token && body && typeof body.turnstileToken === 'string' && body.turnstileToken.trim()) {
          token = body.turnstileToken.trim();
        }
        if (body && typeof body.email === 'string' && body.email.trim()) {
          emailFromBody = body.email.trim().toLowerCase();
        }
      } catch {
        const msg = 'Malformed JSON body.';
        return withPrivateCacheHeaders(
          NextResponse.json(
            { code: 'invalid_json', error: msg, message: msg },
            { status: 400 },
          ),
        );
      }

      if (!emailFromBody) {
        const msg = 'A valid email address is required.';
        return withPrivateCacheHeaders(
          NextResponse.json(
            { code: 'invalid_email', error: msg, message: msg },
            { status: 400 },
          ),
        );
      }

      const controlsResult = await readAdminRuntimeControlsWithStatus();
      if (controlsResult.status === 'error' || controlsResult.status === 'invalid') {
        const msg =
          'Email sign-in is temporarily unavailable. Please sign in instantly with GitHub, Google, or X.';
        return withPrivateCacheHeaders(
          NextResponse.json(
            { code: 'magic_link_controls_unavailable', error: msg, message: msg },
            { status: 503 },
          ),
        );
      }
      const controls = controlsResult.controls;
      if (controls.magicLinkDisabled) {
        const msg =
          'Email sign-in is temporarily paused. Please sign in instantly with GitHub, Google, or X.';
        return withPrivateCacheHeaders(
          NextResponse.json(
            { code: 'magic_link_disabled', error: msg, message: msg },
            { status: 503 },
          ),
        );
      }

      // Fast-reject known disposable/burner email domains BEFORE external Turnstile subrequest
      if (isDisposableEmailDomain(emailFromBody, controls.extraBlockedEmailDomains)) {
        const msg =
          'Disposable email addresses are not supported. Please use a permanent email or sign in with GitHub, Google, or X.';
        return withPrivateCacheHeaders(
          NextResponse.json(
            { code: 'disposable_email_blocked', error: msg, message: msg },
            { status: 403 },
          ),
        );
      }

      const clientIp = extractClientIp(request);
      const verification = await verifyTurnstileToken(token, clientIp, request.signal);
      if (!verification.ok) {
        const msg = verification.error ?? 'Human verification failed. Please retry.';
        return withPrivateCacheHeaders(
          NextResponse.json(
            { code: 'turnstile_failed', error: msg, message: msg },
            { status: 403 },
          ),
        );
      }

      const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
      const guard = await checkMagicLinkEmailGuard({
        email: emailFromBody,
        clientIp,
        databaseUrl,
        extraBlockedDomains: controls.extraBlockedEmailDomains,
      });
      if (!guard.ok) {
        const msg =
          guard.error ??
          'Unable to send sign-in link right now. Please sign in with GitHub, Google, or X.';
        return withPrivateCacheHeaders(
          NextResponse.json(
            { code: guard.code ?? 'magic_link_blocked', error: msg, message: msg },
            { status: guard.status ?? 429 },
          ),
        );
      }

      // Forward the checked body without teeing the original stream.
      const headers = new Headers(request.headers);
      headers.delete('content-length');
      authRequest = new Request(request.url, {
        method: request.method, headers, body: input.text, signal: request.signal,
      });
    }

    const auth = await getAuth(url);
    return withPrivateCacheHeaders(await auth.handler(authRequest));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Authentication service error.' }, { status: 500 }),
    );
  }
}

export const { GET, POST } = toNextJsHandler(handleAuthRequest);

export async function HEAD() {
  return withPrivateCacheHeaders(new NextResponse(null, { status: 200 }));
}
