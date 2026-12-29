// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  ZERO_SIGNUP_CLOUD_PROVIDER_IDS,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import { resolveCredentialActor } from '@/lib/credentials-store';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import { readPoolPreferences, writePoolPreferences } from '@/lib/pool-preferences';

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
  disabledZeroSignupPools: z.array(z.enum(ZERO_SIGNUP_CLOUD_PROVIDER_IDS)).max(20),
});

export interface PoolPreferencesPayload {
  readonly disabledZeroSignupPools: readonly UpstreamProviderId[];
  readonly enabledZeroSignupPools: readonly UpstreamProviderId[];
  readonly defaultEnabledPools: readonly UpstreamProviderId[];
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

function preferencesResult(disabled: readonly UpstreamProviderId[] | null) {
  return disabled
    ? NextResponse.json(buildPayload(disabled))
    : NextResponse.json({ error: 'Pool preferences unavailable.' }, { status: 503 });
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

  return preferencesResult(await readPoolPreferences(actor));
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

  return preferencesResult(await writePoolPreferences(actor, parsed.data.disabledZeroSignupPools));
}
