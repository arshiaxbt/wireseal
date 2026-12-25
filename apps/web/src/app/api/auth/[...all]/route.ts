// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { toNextJsHandler } from 'better-auth/next-js';
import { getAuth } from '@/lib/auth';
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

    // Enforce Cloudflare Turnstile on Magic Link POST requests when TURNSTILE_SECRET_KEY is configured
    if (request.method === 'POST' && url.pathname.includes('magic-link')) {
      let token = request.headers.get('x-turnstile-token')?.trim() || undefined;
      if (!token) {
        try {
          const cloned = request.clone();
          const body = (await cloned.json().catch(() => null)) as
            | { turnstileToken?: unknown }
            | null;
          if (body && typeof body.turnstileToken === 'string' && body.turnstileToken.trim()) {
            token = body.turnstileToken.trim();
          }
        } catch {
          // Ignore non-JSON bodies
        }
      }

      const verification = await verifyTurnstileToken(token, extractClientIp(request));
      if (!verification.ok) {
        return withPrivateCacheHeaders(
          NextResponse.json(
            { error: verification.error ?? 'Human verification failed. Please retry.' },
            { status: 403 },
          ),
        );
      }
    }

    const auth = await getAuth(url);
    return withPrivateCacheHeaders(await auth.handler(request));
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
