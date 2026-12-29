// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { ZERO_SIGNUP_CLOUD_PROVIDER_IDS } from '@wireseal/shared/models';
import { fetchAccountTelemetry } from '@/lib/account-telemetry';
import {
  DEMO_SESSION_COOKIE_NAME,
  listUserCredentials,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import {
  createEmptyAccountQuotaSnapshot,
  type AccountQuotaSnapshot,
} from '@/lib/model-quota';
import { readAccountGatewayConfig, readPoolPreferences } from '@/lib/pool-preferences';
import { isRetiredProvider } from '@/lib/utils';

const QUOTA_GATEWAY_TIMEOUT_MS = 2_500;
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

const REFRESHABLE_OAUTH_PROVIDERS = new Set<string>([
  'kilo-gateway',
  'cloudflare-workers-ai',
  'kado',
]);

function hasLikelySessionCredentials(reqHeaders: Headers): boolean {
  if (reqHeaders.get('x-wireseal-demo-session') === '1') {
    return true;
  }
  const cookieHeader = reqHeaders.get('cookie') ?? '';
  if (!cookieHeader) return false;
  return (
    cookieHeader.includes('session_token') ||
    cookieHeader.includes('session_data') ||
    cookieHeader.includes('better-auth') ||
    cookieHeader.includes(DEMO_SESSION_COOKIE_NAME)
  );
}

async function resolveEffectiveHeaders(request: Request): Promise<Headers> {
  try {
    const nextHeaders = await headers();
    if (
      nextHeaders.get('cookie') !== null ||
      nextHeaders.get('x-wireseal-demo-session') !== null ||
      nextHeaders.get('host') !== null
    ) {
      return nextHeaders;
    }
  } catch {
    // Outside Next.js request async storage (e.g. direct unit test invocation)
  }
  return request.headers;
}

/**
 * Unified, low-latency (<150ms signed in, <1ms signed out) account quota snapshot endpoint.
 * - Signed-out visitors return immediately without waking Neon Postgres or Better Auth.
 * - Signed-in users fetch connected credential counts/modes, pool opt-out preferences,
 *   and today's Durable Object telemetry (`byProvider`, `activeCooldowns`, `upstreamRateLimits`)
 *   in a single bounded parallel `Promise.all`.
 */
async function handleGet(request: Request) {
  const nowMs = Date.now();
  const reqHeaders = await resolveEffectiveHeaders(request);

  if (!hasLikelySessionCredentials(reqHeaders)) {
    return NextResponse.json<AccountQuotaSnapshot>(
      createEmptyAccountQuotaSnapshot(nowMs),
      { status: 200 },
    );
  }

  const requestUrl = new URL(request.url);
  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor) {
    return NextResponse.json<AccountQuotaSnapshot>(
      createEmptyAccountQuotaSnapshot(nowMs),
      { status: 200 },
    );
  }

  const config = await readAccountGatewayConfig();
  const { secret, apiBase, gatewayService } = config;

  const [credentials, disabledZeroSignupProviders, telemetry] = await Promise.all([
    listUserCredentials(actor).catch(() => []),
    readPoolPreferences(actor, { config }),
    !actor.isDemo && secret ? fetchAccountTelemetry({
      apiBase, secret, userId: actor.userId, days: 1, gatewayService, timeoutMs: QUOTA_GATEWAY_TIMEOUT_MS,
    }) : null,
  ]);

  const credentialCounts: Record<string, number> = {};
  const credentialModes: Record<string, 'oauth' | 'byok' | 'zero-signup-cloud'> = {};
  const evalNowMs = Date.now();

  for (const cred of credentials) {
    if (!cred?.provider || isRetiredProvider(cred.provider)) continue;
    const rawType: string = typeof cred.credentialType === 'string' ? cred.credentialType : '';
    const isOAuth = rawType === 'oauth' || rawType.startsWith('oauth-');
    const isZeroSignupCloud = rawType === 'zero-signup-cloud';
    const isRefreshableOAuth = isOAuth && REFRESHABLE_OAUTH_PROVIDERS.has(cred.provider);
    if (cred.expiresAt && !isRefreshableOAuth) {
      const expMs = Date.parse(cred.expiresAt);
      if (Number.isFinite(expMs) && expMs <= evalNowMs) continue;
    }
    credentialCounts[cred.provider] = (credentialCounts[cred.provider] ?? 0) + 1;
    const nextMode: 'oauth' | 'byok' | 'zero-signup-cloud' = isOAuth
      ? 'oauth'
      : isZeroSignupCloud
        ? 'zero-signup-cloud'
        : 'byok';
    const prevMode = credentialModes[cred.provider];
    if (
      !prevMode ||
      nextMode === 'oauth' ||
      (nextMode === 'byok' && prevMode === 'zero-signup-cloud')
    ) {
      credentialModes[cred.provider] = nextMode;
    }
  }

  const payload: AccountQuotaSnapshot = {
    signedIn: true,
    credentialCounts,
    credentialModes,
    disabledZeroSignupProviders: disabledZeroSignupProviders ?? ZERO_SIGNUP_CLOUD_PROVIDER_IDS,
    balances: {},
    byProvider: telemetry?.byProvider ?? {},
    activeCooldowns: telemetry?.activeCooldowns ?? [],
    upstreamRateLimits: telemetry?.upstreamRateLimits ?? [],
    offlineProviders: [],
    fetchedAtMs: Date.now(),
  };

  return NextResponse.json<AccountQuotaSnapshot>(payload, { status: 200 });
}

export async function GET(request: Request) {
  try {
    return withPrivateCacheHeaders(await handleGet(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to load model quotas.' }, { status: 500 }),
    );
  }
}

export function HEAD() {
  return withPrivateCacheHeaders(new NextResponse(null, { status: 200 }));
}
