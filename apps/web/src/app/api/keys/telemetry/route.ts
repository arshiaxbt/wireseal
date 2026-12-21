// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { readRuntimeEnvVar, resolveCredentialActor } from '@/lib/credentials-store';
import { getGatewayServiceBinding } from '@/lib/runtime-env';
import { getPublicApiBaseUrl } from '@/lib/utils';

export interface AccountTelemetryPayload {
  readonly available: boolean;
  readonly userId: string;
  readonly day: string;
  readonly requestsToday: number;
  readonly promptTokensToday: number;
  readonly completionTokensToday: number;
  readonly failoversDodgedToday: number;
  readonly estimatedUsdSavedToday: number;
  readonly byProvider: Record<string, number>;
  readonly activeCooldowns: ReadonlyArray<{
    readonly provider: string;
    readonly keyLabel: string;
    readonly reason: string;
    readonly cooldownUntilMs: number;
    readonly remainingSeconds: number;
  }>;
}

function emptyTelemetry(userId: string): AccountTelemetryPayload {
  return {
    available: false,
    userId,
    day: new Date().toISOString().slice(0, 10),
    requestsToday: 0,
    promptTokensToday: 0,
    completionTokensToday: 0,
    failoversDodgedToday: 0,
    estimatedUsdSavedToday: 0,
    byProvider: {},
    activeCooldowns: [],
  };
}

/**
 * Authenticated server-side proxy to Gateway `GET /v1/account/telemetry?userId=...`
 * using `X-Wireseal-Internal-Secret` so the internal secret never leaves the server.
 */
export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders, { requestUrl });

  if (!actor) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  if (actor.isDemo) {
    return NextResponse.json(emptyTelemetry(actor.userId), {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }

  const [internalSecret, verifierSecret, configuredBase] = await Promise.all([
    readRuntimeEnvVar('WIRESEAL_INTERNAL_SECRET'),
    readRuntimeEnvVar('INTERNAL_VERIFIER_SECRET'),
    readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL'),
  ]);
  const secret = internalSecret || verifierSecret;
  if (!secret) {
    return NextResponse.json(emptyTelemetry(actor.userId), {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }

  const apiBase = (configuredBase || getPublicApiBaseUrl()).replace(/\/+$/, '');
  const dayParam = requestUrl.searchParams.get('day')?.trim();
  const qs = new URLSearchParams({ userId: actor.userId });
  if (dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam)) {
    qs.set('day', dayParam);
  }

  try {
    const gatewayService = await getGatewayServiceBinding();
    const targetUrl = `${apiBase}/v1/account/telemetry?${qs.toString()}`;
    const init: RequestInit = {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Wireseal-Internal-Secret': secret,
      },
      signal: AbortSignal.timeout(3_500),
    };
    const res = gatewayService
      ? await gatewayService.fetch(targetUrl, init)
      : await fetch(targetUrl, init);

    if (!res.ok) {
      return NextResponse.json(emptyTelemetry(actor.userId), {
        status: 200,
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }

    const data = (await res.json()) as Omit<AccountTelemetryPayload, 'available'>;
    return NextResponse.json(
      {
        ...emptyTelemetry(actor.userId),
        ...data,
        available: true,
      },
      {
        status: 200,
        headers: { 'Cache-Control': 'private, no-store' },
      },
    );
  } catch {
    return NextResponse.json(emptyTelemetry(actor.userId), {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
}
