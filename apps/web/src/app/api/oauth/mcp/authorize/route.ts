// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import { resolveCredentialActor } from '@/lib/credentials-store';
import {
  buildVerifiedOAuthRedirectUrl,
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

export async function POST(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const { webOrigin, mcpResource } = await resolveMcpOAuthOrigins(requestUrl);

  // Strict same-origin CSRF check (Origin / Referer)
  if (!isSameOriginRequest(reqHeaders, [webOrigin, requestUrl.origin])) {
    return NextResponse.json(
      {
        error: 'invalid_request',
        error_description: 'Cross-origin authorization submission rejected.',
      },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const actor = await resolveCredentialActor(reqHeaders, { requestUrl });
  if (!actor) {
    return NextResponse.json(
      {
        error: 'login_required',
        error_description: 'Sign in to Wireseal before authorizing an MCP client.',
      },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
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
