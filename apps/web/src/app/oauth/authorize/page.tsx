// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import {
  getAuth,
  getSocialAuthAvailability,
  isLocalLoopbackHostname,
  resolveBaseUrl,
} from '@/lib/auth';
import {
  isLocalDemoAllowed,
  listUserCredentials,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import {
  resolveMcpOAuthOrigins,
  validateMcpAuthorizeRequest,
} from '@/lib/mcp-oauth';
import {
  McpOAuthConsent,
  type McpConsentValidatedPayload,
} from '@/components/mcp-oauth-consent';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Authorize MCP Client',
  description: 'Review and authorize an MCP OAuth 2.1 client to connect to your Wireseal vault.',
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

function firstParam(value: string | string[] | undefined): string | null {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return null;
}

async function buildCanonicalAuthorizeUrl(
  reqHeaders: Headers,
  pathname: string,
  searchParams: Record<string, string | string[] | undefined>,
): Promise<URL> {
  // Strictly ignore spoofable X-Forwarded-Host / X-Forwarded-Proto headers.
  const rawHost = reqHeaders.get('host')?.trim() || '';
  const safeHost = /^(?:[a-z0-9.-]+|\[::1\]|::1)(?::\d{1,5})?$/i.test(rawHost) ? rawHost : '';
  let candidateUrl: URL | undefined;
  if (safeHost) {
    const hostOnly =
      safeHost === '::1'
        ? '::1'
        : safeHost.startsWith('[')
          ? safeHost.slice(0, safeHost.indexOf(']') + 1)
          : (safeHost.split(':')[0] ?? '');
    const proto = isLocalLoopbackHostname(hostOnly) ? 'http' : 'https';
    const bracketedHost = safeHost === '::1' ? '[::1]' : safeHost;
    try {
      candidateUrl = new URL(`${proto}://${bracketedHost}${pathname}`);
    } catch {
      candidateUrl = undefined;
    }
  }

  const canonicalOrigin = await resolveBaseUrl(candidateUrl);
  const url = new URL(pathname, canonicalOrigin);
  for (const [key, val] of Object.entries(searchParams)) {
    const first = firstParam(val);
    if (first !== null) {
      url.searchParams.set(key, first);
    }
  }
  return url;
}

export default async function McpOAuthAuthorizePage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [resolvedParams, reqHeaders, socialAuth] = await Promise.all([
    searchParams,
    headers(),
    getSocialAuthAvailability(),
  ]);

  const requestUrl = await buildCanonicalAuthorizeUrl(reqHeaders, '/oauth/authorize', resolvedParams);
  const currentAuthorizePath = `${requestUrl.pathname}${requestUrl.search}`;
  const isGithubOAuthConfigured = socialAuth.github;
  const isGoogleOAuthConfigured = socialAuth.google;
  const isTwitterOAuthConfigured = socialAuth.twitter;

  const [{ mcpResource }, localDemoAllowed] = await Promise.all([
    resolveMcpOAuthOrigins(requestUrl),
    isLocalDemoAllowed(reqHeaders, requestUrl),
  ]);

  const rawParams = {
    response_type: firstParam(resolvedParams.response_type),
    client_id: firstParam(resolvedParams.client_id),
    redirect_uri: firstParam(resolvedParams.redirect_uri),
    code_challenge: firstParam(resolvedParams.code_challenge),
    code_challenge_method: firstParam(resolvedParams.code_challenge_method),
    scope: firstParam(resolvedParams.scope),
    state: firstParam(resolvedParams.state),
    resource: firstParam(resolvedParams.resource),
  };

  const validated = await validateMcpAuthorizeRequest(rawParams, mcpResource, {
    allowDemoFallback: localDemoAllowed,
  });

  if (!validated.ok) {
    return (
      <McpOAuthConsent
        validationError={{
          code: validated.error,
          description: validated.error_description,
        }}
        requestData={null}
        currentAuthorizePath={currentAuthorizePath}
        initialSignedIn={false}
        initialUserEmail={null}
        initialIsDemo={false}
        connectedProviderCount={0}
        isGithubOAuthConfigured={isGithubOAuthConfigured}
        isGoogleOAuthConfigured={isGoogleOAuthConfigured}
        isTwitterOAuthConfigured={isTwitterOAuthConfigured}
        localDemoAllowed={localDemoAllowed}
      />
    );
  }

  let initialUserEmail: string | null = null;
  try {
    const authInstance = await getAuth(requestUrl);
    const session = await authInstance.api.getSession({
      headers: reqHeaders,
      query: { disableCookieCache: true },
    });
    if (session?.user?.email) {
      initialUserEmail = session.user.email;
    }
  } catch {
    // Non-fatal: resolveCredentialActor handles session & local preview fallback cleanly
  }

  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  let connectedProviderCount = 0;
  if (actor) {
    try {
      const creds = await listUserCredentials(actor);
      const nowMs = Date.now();
      connectedProviderCount = new Set(
        creds
          .filter((c) => !c.expiresAt || Date.parse(c.expiresAt) > nowMs)
          .map((c) => c.provider),
      ).size;
    } catch {
      connectedProviderCount = 0;
    }
  }

  const requestData: McpConsentValidatedPayload = {
    clientId: validated.request.client.clientId,
    clientName: validated.request.client.clientName,
    source: validated.request.client.source,
    redirectUri: validated.request.client.redirectUri,
    redirectDisplayHost: validated.request.client.redirectDisplayHost,
    isDesktopScheme: validated.request.client.isDesktopScheme,
    isLoopback: validated.request.client.isLoopback,
    verifiedDomain: validated.request.client.verifiedDomain,
    scopes: validated.request.scopes,
    scopeString: validated.request.scope,
    resource: validated.request.resource,
    canonicalResource: validated.request.canonicalResource,
    rawParams: {
      response_type: rawParams.response_type ?? 'code',
      client_id: validated.request.client.clientId,
      redirect_uri: validated.request.client.redirectUri,
      code_challenge: validated.request.codeChallenge,
      code_challenge_method: validated.request.codeChallengeMethod,
      scope: validated.request.scope,
      state: validated.request.state,
      resource: validated.request.resource,
    },
  };

  return (
    <McpOAuthConsent
      validationError={null}
      requestData={requestData}
      currentAuthorizePath={currentAuthorizePath}
      initialSignedIn={Boolean(actor)}
      initialUserEmail={initialUserEmail}
      initialIsDemo={Boolean(actor?.isDemo)}
      connectedProviderCount={connectedProviderCount}
      isGithubOAuthConfigured={isGithubOAuthConfigured}
      isGoogleOAuthConfigured={isGoogleOAuthConfigured}
      isTwitterOAuthConfigured={isTwitterOAuthConfigured}
      localDemoAllowed={localDemoAllowed}
    />
  );
}
