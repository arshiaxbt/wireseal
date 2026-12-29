// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { resolveCredentialActor } from '@/lib/credentials-store';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import {
  buildNewKeyClearCookieHeader,
  verifyNewKeyRevealCookie,
} from '@/lib/oauth-session';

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

/**
 * Single-use reveal endpoint for a freshly auto-minted `wsl_live_...` key sealed during
 * 1-Click OAuth Login. Requires a valid authenticated session matching the encrypted cookie's
 * `userId` (AAD `new-key:<userId>`), and ALWAYS expires the cookie on exit.
 */
export async function POST(request: Request) {
  const requestUrl = new URL(request.url);
  const clearHeader = buildNewKeyClearCookieHeader(requestUrl);
  try {
    const reqHeaders = await headers();
    const csrfError = await checkCookieMutationCsrf(request, reqHeaders, requestUrl);
    if (csrfError) {
      return withPrivateCacheHeaders(csrfError);
    }

    const actor = await resolveCredentialActor(reqHeaders, {
      requestUrl,
      disableCookieCache: true,
    });

    if (!actor) {
      const response = withPrivateCacheHeaders(
        NextResponse.json({ error: 'Authentication required.' }, { status: 401 }),
      );
      response.headers.append('Set-Cookie', clearHeader);
      return response;
    }

    const revealed = await verifyNewKeyRevealCookie({
      requestUrl,
      cookieHeader: request.headers.get('cookie') ?? reqHeaders.get('cookie'),
      userId: actor.userId,
      isDemo: actor.isDemo,
    });

    const response = withPrivateCacheHeaders(
      NextResponse.json(
        revealed
          ? { key: revealed.key, model: revealed.model, provider: revealed.provider }
          : { key: null, model: null, provider: null },
        { status: 200 },
      ),
    );
    response.headers.append('Set-Cookie', clearHeader);
    return response;
  } catch {
    const response = withPrivateCacheHeaders(
      NextResponse.json({ error: 'Failed to reveal newly minted key.' }, { status: 500 }),
    );
    response.headers.append('Set-Cookie', clearHeader);
    return response;
  }
}

export function HEAD() {
  return withPrivateCacheHeaders(new NextResponse(null, { status: 200 }));
}
