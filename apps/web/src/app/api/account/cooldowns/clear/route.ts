// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { UPSTREAM_PROVIDER_IDS } from '@wireseal/shared';
import { readRuntimeEnvVar, resolveCredentialActor } from '@/lib/credentials-store';
import { getGatewayServiceBinding } from '@/lib/runtime-env';
import { getPublicApiBaseUrl } from '@/lib/utils';

const ClearCooldownSchema = z.object({
  provider: z.enum(UPSTREAM_PROVIDER_IDS).optional(),
  keyLabel: z.string().trim().min(1).max(64).optional(),
  clearAll: z.boolean().optional(),
});

export async function POST(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders, { requestUrl });
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let rawBody: unknown = {};
  try {
    rawBody = await request.json();
  } catch {
    rawBody = {};
  }

  const parsed = ClearCooldownSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid cooldown reset payload.' }, { status: 400 });
  }

  if (actor.isDemo) {
    return NextResponse.json(
      { ok: true, cleared: true, mode: 'demo' },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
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
      signal: AbortSignal.timeout(8_000),
    };
    const res = gatewayService
      ? await gatewayService.fetch(targetUrl, init)
      : await fetch(targetUrl, init);

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return NextResponse.json(data, {
      status: res.status,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to clear cooldowns.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
