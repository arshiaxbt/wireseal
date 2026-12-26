// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { UPSTREAM_PROVIDER_IDS } from '@wireseal/shared';
import { readRuntimeEnvVar, resolveCredentialActor } from '@/lib/credentials-store';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import { getGatewayServiceBinding } from '@/lib/runtime-env';
import { getPublicApiBaseUrl } from '@/lib/utils';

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

const ClearCooldownSchema = z
  .object({
    provider: z.enum(UPSTREAM_PROVIDER_IDS).optional(),
    keyLabel: z.string().trim().min(1).max(64).optional(),
    clearAll: z.boolean().optional(),
  })
  .refine((data) => Boolean(data.provider) !== Boolean(data.clearAll), {
    message: 'Specify either provider or clearAll: true.',
  });

export function HEAD() {
  return withPrivateCacheHeaders(new NextResponse(null, { status: 200 }));
}

export async function POST(request: Request) {
  try {
    return withPrivateCacheHeaders(await handlePost(request));
  } catch (err) {
    return withPrivateCacheHeaders(
      NextResponse.json(
        { error: err instanceof Error ? err.message : 'Failed to clear cooldowns.' },
        { status: 500 },
      ),
    );
  }
}

async function handlePost(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const csrfError = await checkCookieMutationCsrf(request, reqHeaders, requestUrl);
  if (csrfError) return csrfError;

  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = ClearCooldownSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid cooldown reset payload.' }, { status: 400 });
  }

  if (actor.isDemo) {
    return NextResponse.json({ ok: true, cleared: true, mode: 'demo' }, { status: 200 });
  }

  const internalSecret =
    (await readRuntimeEnvVar('WIRESEAL_INTERNAL_SECRET')) ??
    (await readRuntimeEnvVar('INTERNAL_VERIFIER_SECRET'));
  if (!internalSecret) {
    return NextResponse.json(
      { error: 'Internal gateway secret is not configured.' },
      { status: 503 },
    );
  }

  const apiBase = getPublicApiBaseUrl().replace(/\/+$/, '');
  const gatewayService = await getGatewayServiceBinding();
  const payload =
    parsed.data.provider && !parsed.data.clearAll
      ? {
          userId: actor.userId,
          provider: parsed.data.provider,
          ...(parsed.data.keyLabel ? { keyLabel: parsed.data.keyLabel } : {}),
        }
      : {
          userId: actor.userId,
          clearAll: true,
        };

  try {
    const targetUrl = `${apiBase}/v1/account/cooldowns/clear`;
    const init: RequestInit = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Wireseal-Internal-Secret': internalSecret,
      },
      body: JSON.stringify(payload),
      redirect: 'manual',
      signal: AbortSignal.timeout(8_000),
    };
    const res = gatewayService
      ? await gatewayService.fetch(targetUrl, init)
      : await fetch(targetUrl, init);

    if (res.status >= 300 && res.status < 400) {
      void res.body?.cancel().catch(() => {});
      return NextResponse.json(
        { error: 'Upstream redirect blocked for internal request safety.' },
        { status: 502 },
      );
    }

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return NextResponse.json(data, { status: res.status });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to clear cooldowns.' },
      { status: 502 },
    );
  }
}
