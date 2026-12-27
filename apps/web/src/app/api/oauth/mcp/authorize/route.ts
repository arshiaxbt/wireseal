// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import { resolveCredentialActor } from '@/lib/credentials-store';
import {
  buildVerifiedOAuthRedirectUrl,
  consumeMcpAuthorizeRequest,
  isMcpOAuthDemoFallbackAllowed,
  isSameOriginRequest,
  issueMcpAuthorizationCode,
  resolveMcpOAuthOrigins,
  validateMcpAuthorizeRequest,
} from '@/lib/mcp-oauth';

const AuthorizeDecisionSchema = z.object({
  decision: z.enum(['approve', 'deny']),
  response_type: z.string().min(1).max(64),
  client_id: z.string().min(1).max(4096),
  redirect_uri: z.string().min(1).max(2048),
  code_challenge: z.string().min(1).max(256),
  code_challenge_method: z.string().min(1).max(32),
  scope: z.string().max(512).nullable().optional(),
  state: z.string().max(512).nullable().optional(),
  resource: z.string().max(2048).nullable().optional(),
  zdrOnly: z.boolean().optional(),
});

// Resume only the consent page. It revalidates the client and the signed-in actor.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
  try {
    const path = await consumeMcpAuthorizeRequest(url.searchParams.get('req') ?? '');
    const { webOrigin } = await resolveMcpOAuthOrigins(url);
    const target = path && new URL(path, webOrigin);
    if (!target || target.origin !== webOrigin || target.pathname !== '/oauth/authorize') {
      return NextResponse.json({ error: 'invalid_request' }, { status: 400, headers });
    }
    return NextResponse.redirect(target, { status: 303, headers });
  } catch {
    return NextResponse.json({ error: 'temporarily_unavailable' }, { status: 503, headers });
  }
}

export async function POST(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const { webOrigin, mcpResource } = await resolveMcpOAuthOrigins(requestUrl);

  // Strict same-origin CSRF check against canonical resolved webOrigin
  if (!isSameOriginRequest(reqHeaders, [webOrigin])) {
    return NextResponse.json(
      {
        error: 'invalid_request',
        error_description: 'Cross-origin authorization submission rejected.',
      },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor) {
    return NextResponse.json(
      {
        error: 'login_required',
        error_description: 'Sign in to Wireseal before authorizing an MCP client.',
      },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const MAX_AUTHORIZE_BODY_BYTES = 16 * 1024;
  const declaredLen = Number.parseInt(request.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(declaredLen) && declaredLen > MAX_AUTHORIZE_BODY_BYTES) {
    return NextResponse.json(
      {
        error: 'invalid_request',
        error_description: 'Authorization request payload exceeds 16 KiB limit.',
      },
      { status: 413, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let body: unknown;
  try {
    const reader = request.body?.getReader();
    let rawText: string;
    if (!reader) {
      rawText = await request.text();
      if (new TextEncoder().encode(rawText).byteLength > MAX_AUTHORIZE_BODY_BYTES) {
        return NextResponse.json(
          {
            error: 'invalid_request',
            error_description: 'Authorization request payload exceeds 16 KiB limit.',
          },
          { status: 413, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    } else {
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > MAX_AUTHORIZE_BODY_BYTES) {
          await reader.cancel().catch(() => {});
          return NextResponse.json(
            {
              error: 'invalid_request',
              error_description: 'Authorization request payload exceeds 16 KiB limit.',
            },
            { status: 413, headers: { 'Cache-Control': 'no-store' } },
          );
        }
        chunks.push(value);
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      rawText = new TextDecoder().decode(merged);
    }
    body = JSON.parse(rawText);
  } catch {
    return NextResponse.json(
      {
        error: 'invalid_request',
        error_description: 'Malformed JSON body.',
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const parsed = AuthorizeDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'invalid_request',
        error_description: 'Missing or invalid authorization request parameters.',
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const allowDemoFallback = await isMcpOAuthDemoFallbackAllowed(reqHeaders, requestUrl);

  // Always re-validate client, redirect_uri, PKCE S256, and resource BEFORE approving or denying
  const validated = await validateMcpAuthorizeRequest(
    {
      response_type: parsed.data.response_type,
      client_id: parsed.data.client_id,
      redirect_uri: parsed.data.redirect_uri,
      code_challenge: parsed.data.code_challenge,
      code_challenge_method: parsed.data.code_challenge_method,
      scope: parsed.data.scope ?? null,
      state: parsed.data.state ?? null,
      resource: parsed.data.resource ?? null,
    },
    mcpResource,
    { allowDemoFallback },
  );

  if (!validated.ok) {
    return NextResponse.json(
      {
        error: validated.error,
        error_description: validated.error_description,
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (parsed.data.decision === 'deny') {
    const redirectTo = buildVerifiedOAuthRedirectUrl(validated.request.client.redirectUri, {
      error: 'access_denied',
      error_description: 'The user denied the authorization request.',
      state: validated.request.state,
    });
    return NextResponse.json(
      { redirectTo },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const issued = await issueMcpAuthorizationCode(
    {
      actor,
      request: validated.request,
      zdrOnly: Boolean(parsed.data.zdrOnly),
    },
    { allowDemoFallback },
  );

  if (!issued.ok) {
    return NextResponse.json(
      {
        error: 'server_error',
        error_description: issued.error,
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const redirectTo = buildVerifiedOAuthRedirectUrl(validated.request.client.redirectUri, {
    code: issued.code,
    state: validated.request.state,
  });

  return NextResponse.json(
    { redirectTo },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );
}
