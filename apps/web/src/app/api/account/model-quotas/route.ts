// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import type { ProviderRateLimitSnapshot } from '@wireseal/shared/provider-quotas';
import {
  DEMO_SESSION_COOKIE_NAME,
  listUserCredentials,
  readRuntimeEnvVar,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import {
  createEmptyAccountQuotaSnapshot,
  type AccountQuotaSnapshot,
  type ActiveCooldownEntry,
} from '@/lib/model-quota';
import { getCloudflareEnv, getGatewayServiceBinding } from '@/lib/runtime-env';
import { getPublicApiBaseUrl, isRetiredProvider } from '@/lib/utils';

const POOL_PREFS_KV_PREFIX = 'prefs:pools:v1:';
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

function normalizeDisabledZeroSignup(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (
      typeof item === 'string' &&
      ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(item as UpstreamProviderId)
    ) {
      seen.add(item);
    }
  }
  return Array.from(seen).sort();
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

  const [internalSecret, verifierSecret, configuredBase, cfEnv, gatewayService] = await Promise.all([
    readRuntimeEnvVar('WIRESEAL_INTERNAL_SECRET'),
    readRuntimeEnvVar('INTERNAL_VERIFIER_SECRET'),
    readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL'),
    getCloudflareEnv(),
    getGatewayServiceBinding(),
  ]);
  const secret = internalSecret || verifierSecret;
  const apiBase = (configuredBase || getPublicApiBaseUrl()).replace(/\/+$/, '');

  const fetchPoolPreferences = async (): Promise<readonly string[]> => {
    if (actor.isDemo) {
      return normalizeDisabledZeroSignup(globalThis.__wiresealDemoPoolPrefs?.get(actor.userId));
    }
    if (secret) {
      try {
        const targetUrl = `${apiBase}/v1/account/pool-preferences?userId=${encodeURIComponent(actor.userId)}`;
        const init: RequestInit = {
          method: 'GET',
          redirect: 'manual',
          headers: {
            Accept: 'application/json',
            'X-Wireseal-Internal-Secret': secret,
          },
          signal: AbortSignal.timeout(QUOTA_GATEWAY_TIMEOUT_MS),
        };
        const res = gatewayService
          ? await gatewayService.fetch(targetUrl, init)
          : await fetch(targetUrl, init);
        if (res.status >= 300 && res.status < 400) {
          await res.body?.cancel().catch(() => {});
        } else if (res.ok) {
          const json = (await res.json().catch(() => ({}))) as {
            disabledZeroSignupPools?: unknown;
          };
          return normalizeDisabledZeroSignup(json.disabledZeroSignupPools);
        }
      } catch {
        // Fall back to KV read below
      }
    }
    if (cfEnv?.GATEWAY_KV) {
      try {
        const raw = await cfEnv.GATEWAY_KV.get(`${POOL_PREFS_KV_PREFIX}${actor.userId}`, 'text');
        if (raw) {
          const parsed = JSON.parse(raw) as { disabledZeroSignupPools?: unknown };
          return normalizeDisabledZeroSignup(parsed.disabledZeroSignupPools);
        }
      } catch {
        // Default to empty opt-out list
      }
    }
    return [];
  };

  const fetchTelemetryToday = async (): Promise<{
    readonly byProvider: Readonly<Record<string, number>>;
    readonly activeCooldowns: readonly ActiveCooldownEntry[];
    readonly upstreamRateLimits: readonly ProviderRateLimitSnapshot[];
  }> => {
    if (actor.isDemo || !secret) {
      return { byProvider: {}, activeCooldowns: [], upstreamRateLimits: [] };
    }
    try {
      const qs = new URLSearchParams({
        userId: actor.userId,
        days: '1',
      });
      const targetUrl = `${apiBase}/v1/account/telemetry?${qs.toString()}`;
      const init: RequestInit = {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'application/json',
          'X-Wireseal-Internal-Secret': secret,
        },
        signal: AbortSignal.timeout(QUOTA_GATEWAY_TIMEOUT_MS),
      };
      const res = gatewayService
        ? await gatewayService.fetch(targetUrl, init)
        : await fetch(targetUrl, init);
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => {});
        return { byProvider: {}, activeCooldowns: [], upstreamRateLimits: [] };
      }
      if (!res.ok) {
        return { byProvider: {}, activeCooldowns: [], upstreamRateLimits: [] };
      }
      const data = (await res.json().catch(() => ({}))) as {
        byProvider?: unknown;
        activeCooldowns?: unknown;
        upstreamRateLimits?: unknown;
      };
      const byProvider: Record<string, number> = {};
      if (data.byProvider && typeof data.byProvider === 'object' && !Array.isArray(data.byProvider)) {
        for (const [k, v] of Object.entries(data.byProvider as Record<string, unknown>)) {
          if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
            byProvider[k] = v;
          }
        }
      }
      const activeCooldowns = Array.isArray(data.activeCooldowns)
        ? (data.activeCooldowns as ActiveCooldownEntry[])
        : [];
      const upstreamRateLimits = Array.isArray(data.upstreamRateLimits)
        ? (data.upstreamRateLimits as ProviderRateLimitSnapshot[])
        : [];
      return { byProvider, activeCooldowns, upstreamRateLimits };
    } catch {
      return { byProvider: {}, activeCooldowns: [], upstreamRateLimits: [] };
    }
  };

  const [credentials, disabledZeroSignupProviders, telemetry] = await Promise.all([
    listUserCredentials(actor).catch(() => []),
    fetchPoolPreferences(),
    fetchTelemetryToday(),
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
    disabledZeroSignupProviders,
    balances: {},
    byProvider: telemetry.byProvider,
    activeCooldowns: telemetry.activeCooldowns,
    upstreamRateLimits: telemetry.upstreamRateLimits,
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
