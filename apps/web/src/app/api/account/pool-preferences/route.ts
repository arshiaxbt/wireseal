// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  UPSTREAM_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import { readRuntimeEnvVar, resolveCredentialActor } from '@/lib/credentials-store';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import { getCloudflareEnv, getGatewayServiceBinding } from '@/lib/runtime-env';
import { getPublicApiBaseUrl } from '@/lib/utils';

const POOL_PREFS_KV_PREFIX = 'prefs:pools:v1:';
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

const UpdatePoolPreferencesSchema = z.object({
  disabledZeroSignupPools: z.array(z.enum(UPSTREAM_PROVIDER_IDS)).max(20),
});

export interface PoolPreferencesPayload {
  readonly disabledZeroSignupPools: readonly UpstreamProviderId[];
  readonly enabledZeroSignupPools: readonly UpstreamProviderId[];
  readonly defaultEnabledPools: readonly UpstreamProviderId[];
}

declare global {
  var __wiresealDemoPoolPrefs: Map<string, readonly UpstreamProviderId[]> | undefined;
}

function getDemoPoolPrefsStore(): Map<string, readonly UpstreamProviderId[]> {
  if (!globalThis.__wiresealDemoPoolPrefs) {
    globalThis.__wiresealDemoPoolPrefs = new Map();
  }
  return globalThis.__wiresealDemoPoolPrefs;
}

function normalizeDisabledPools(
  raw: readonly string[] | undefined | null,
): UpstreamProviderId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<UpstreamProviderId>();
  for (const item of raw) {
    if (ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(item as UpstreamProviderId)) {
      seen.add(item as UpstreamProviderId);
    }
  }
  return Array.from(seen).sort();
}

function buildPayload(disabled: readonly UpstreamProviderId[]): PoolPreferencesPayload {
  const disabledSet = new Set<UpstreamProviderId>(disabled);
  const enabled = ZERO_SIGNUP_CLOUD_PROVIDER_IDS.filter((id) => !disabledSet.has(id));
  return {
    disabledZeroSignupPools: disabled,
    enabledZeroSignupPools: enabled,
    defaultEnabledPools: enabled,
  };
}

async function readInternalGatewayConfig() {
  const [internalSecret, verifierSecret, configuredBase, cfEnv, gatewayService] = await Promise.all([
    readRuntimeEnvVar('WIRESEAL_INTERNAL_SECRET'),
    readRuntimeEnvVar('INTERNAL_VERIFIER_SECRET'),
    readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL'),
    getCloudflareEnv(),
    getGatewayServiceBinding(),
  ]);
  const secret = internalSecret || verifierSecret;
  const apiBase = (configuredBase || getPublicApiBaseUrl()).replace(/\/+$/, '');
  return { secret, apiBase, cfEnv, gatewayService };
}

export function HEAD() {
  return withPrivateCacheHeaders(new NextResponse(null, { status: 200 }));
}

export async function GET(request: Request) {
  try {
    return withPrivateCacheHeaders(await handleGet(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to load pool preferences.' }, { status: 500 }),
    );
  }
}

async function handleGet(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });

  if (!actor) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  if (actor.isDemo) {
    const disabled = normalizeDisabledPools(getDemoPoolPrefsStore().get(actor.userId));
    return NextResponse.json(buildPayload(disabled), {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }

  const { secret, apiBase, cfEnv, gatewayService } = await readInternalGatewayConfig();

  if (secret) {
    try {
      const targetUrl = `${apiBase}/v1/account/pool-preferences?userId=${encodeURIComponent(actor.userId)}`;
      const init: RequestInit = {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'X-Wireseal-Internal-Secret': secret,
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(4_000),
      };
      const res = gatewayService
        ? await gatewayService.fetch(targetUrl, init)
        : await fetch(targetUrl, init);
      if (res.status >= 300 && res.status < 400) {
        void res.body?.cancel().catch(() => {});
      } else if (res.ok) {
        const json = (await res.json().catch(() => ({}))) as {
          disabledZeroSignupPools?: readonly string[];
        };
        const disabled = normalizeDisabledPools(json.disabledZeroSignupPools);
        return NextResponse.json(buildPayload(disabled), {
          status: 200,
          headers: { 'Cache-Control': 'private, no-store' },
        });
      }
    } catch {
      // Fall through to KV read if Gateway HTTP/binding is unavailable
    }
  }

  if (cfEnv?.GATEWAY_KV) {
    try {
      const raw = await cfEnv.GATEWAY_KV.get(`${POOL_PREFS_KV_PREFIX}${actor.userId}`, 'text');
      if (raw) {
        const parsed = JSON.parse(raw) as { disabledZeroSignupPools?: readonly string[] };
        return NextResponse.json(buildPayload(normalizeDisabledPools(parsed.disabledZeroSignupPools)), {
          status: 200,
          headers: { 'Cache-Control': 'private, no-store' },
        });
      }
    } catch {
      // Fall through cleanly to default empty opt-out list
    }
  }

  return NextResponse.json(buildPayload([]), {
    status: 200,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

export async function PUT(request: Request) {
  try {
    return withPrivateCacheHeaders(await handlePut(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to update pool preferences.' }, { status: 500 }),
    );
  }
}

async function handlePut(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const csrfError = await checkCookieMutationCsrf(request, reqHeaders, requestUrl);
  if (csrfError) return csrfError;

  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });

  if (!actor) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = UpdatePoolPreferencesSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid pool preferences payload.' },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const disabled = normalizeDisabledPools(parsed.data.disabledZeroSignupPools);

  if (actor.isDemo) {
    getDemoPoolPrefsStore().set(actor.userId, disabled);
    return NextResponse.json(buildPayload(disabled), {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }

  const { secret, apiBase, cfEnv, gatewayService } = await readInternalGatewayConfig();

  if (secret) {
    try {
      const targetUrl = `${apiBase}/v1/account/pool-preferences`;
      const init: RequestInit = {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Wireseal-Internal-Secret': secret,
        },
        body: JSON.stringify({
          userId: actor.userId,
          disabledZeroSignupPools: disabled,
        }),
        redirect: 'manual',
        signal: AbortSignal.timeout(4_000),
      };
      const res = gatewayService
        ? await gatewayService.fetch(targetUrl, init)
        : await fetch(targetUrl, init);
      if (res.status >= 300 && res.status < 400) {
        void res.body?.cancel().catch(() => {});
      } else if (res.ok) {
        const json = (await res.json().catch(() => ({}))) as {
          disabledZeroSignupPools?: readonly string[];
        };
        const persisted = normalizeDisabledPools(json.disabledZeroSignupPools ?? disabled);
        return NextResponse.json(buildPayload(persisted), {
          status: 200,
          headers: { 'Cache-Control': 'private, no-store' },
        });
      }
    } catch {
      // Fall through to KV fallback below
    }
  }

  if (cfEnv?.GATEWAY_KV) {
    try {
      // Zero expirationTtl so user opt-out preferences persist durably
      await cfEnv.GATEWAY_KV.put(
        `${POOL_PREFS_KV_PREFIX}${actor.userId}`,
        JSON.stringify({
          disabledZeroSignupPools: disabled,
          updatedAt: new Date().toISOString(),
        }),
      );
      return NextResponse.json(buildPayload(disabled), {
        status: 200,
        headers: { 'Cache-Control': 'private, no-store' },
      });
    } catch {
      // Return 503 below if both Gateway and KV write fail
    }
  }

  return NextResponse.json(
    { error: 'Unable to persist pool preferences right now.' },
    { status: 503, headers: { 'Cache-Control': 'private, no-store' } },
  );
}
