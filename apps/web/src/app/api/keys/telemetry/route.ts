// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import type { ProviderRateLimitSnapshot } from '@wireseal/shared/provider-quotas';
import { readRuntimeEnvVar, resolveCredentialActor } from '@/lib/credentials-store';
import { getGatewayServiceBinding } from '@/lib/runtime-env';
import { resolvePublicPortalUrls } from '@/lib/ard-catalog';
import { getPublicApiBaseUrl } from '@/lib/utils';

export interface DailyUsagePoint {
  readonly day: string;
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheHits: number;
  readonly errors: number;
  readonly failovers: number;
  readonly avgLatencyMs: number;
  readonly estimatedUsdSaved: number;
}

export interface HourlyUsagePoint {
  readonly hour: string;
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheHits: number;
  readonly errors: number;
  readonly failovers: number;
  readonly avgLatencyMs: number;
  readonly estimatedUsdSaved: number;
}

export interface ApiKeyUsageRow {
  readonly apiKeyId: string;
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly errors: number;
  readonly failovers: number;
  readonly lastUsedAtMs: number;
}

export interface ModelUsageRow {
  readonly modelId: string;
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheHits: number;
  readonly errors: number;
  readonly failovers: number;
  readonly avgLatencyMs: number;
}

export interface RecentRequestLogRow {
  readonly timestampMs: number;
  readonly apiKeyId: string | null;
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly provider: string;
  readonly status: number;
  readonly latencyMs: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheHit: boolean;
  readonly failovers: number;
  readonly redactedCount: number;
  readonly webSearchSources: number;
  readonly receiptId: string | null;
}

export interface TelemetryWindowTotals {
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheHits: number;
  readonly errors: number;
  readonly failovers: number;
  readonly avgLatencyMs: number;
  readonly estimatedUsdSaved: number;
}

export interface AccountTelemetryPayload {
  readonly available: boolean;
  readonly userId: string;
  readonly day: string;
  readonly daysRequested: number;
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
  readonly upstreamRateLimits?: readonly ProviderRateLimitSnapshot[];
  readonly dailySeries: readonly DailyUsagePoint[];
  readonly hourlySeries?: readonly HourlyUsagePoint[];
  readonly byApiKey: readonly ApiKeyUsageRow[];
  readonly byModel: readonly ModelUsageRow[];
  readonly recentLogs: readonly RecentRequestLogRow[];
  readonly totalsInWindow: TelemetryWindowTotals;
}

// Accept older daily aggregates but project only documented fields into the portal.
const count = z.int().nonnegative();
const amount = z.number().nonnegative();
const usageCounts = {
  requests: count,
  promptTokens: count,
  completionTokens: count.default(0),
  errors: count,
  failovers: count,
};
const metered = { ...usageCounts, cachedTokens: count, cacheHits: count, avgLatencyMs: amount };
const totals = { ...metered, estimatedUsdSaved: amount };
const gatewayTelemetry = z.object({
  userId: z.string().optional(),
  day: z.iso.date().optional(),
  daysRequested: count.optional(),
  requestsToday: count,
  promptTokensToday: count.default(0),
  completionTokensToday: count.default(0),
  failoversDodgedToday: count.default(0),
  estimatedUsdSavedToday: amount.default(0),
  byProvider: z.record(z.string(), count).default({}),
  activeCooldowns: z.array(z.object({
    provider: z.string(), keyLabel: z.string(), reason: z.string(),
    cooldownUntilMs: count, remainingSeconds: count,
  })).default([]),
  upstreamRateLimits: z.array(z.object({
    provider: z.string(), limitRequests: amount.nullable(), remainingRequests: amount.nullable(),
    limitTokens: amount.nullable(), remainingTokens: amount.nullable(),
    resetAtMs: amount.nullable(), observedAtMs: amount,
  })).default([]),
  dailySeries: z.array(z.object({ ...totals, day: z.iso.date() })).default([]),
  hourlySeries: z.array(z.object({
    ...totals, hour: z.string().regex(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3])$/),
  })).optional(),
  byApiKey: z.array(z.object({
    ...usageCounts, apiKeyId: z.string(), lastUsedAtMs: count,
  })).default([]),
  byModel: z.array(z.object({ ...metered, modelId: z.string() })).default([]),
  recentLogs: z.array(z.object({
    timestampMs: count, apiKeyId: z.string().nullable(), modelRequested: z.string(),
    modelServed: z.string(), provider: z.string(), status: count, latencyMs: amount,
    promptTokens: count, completionTokens: count, cachedTokens: count, cacheHit: z.boolean(),
    failovers: count, redactedCount: count, webSearchSources: count, receiptId: z.string().nullable(),
  })).default([]),
  totalsInWindow: z.object(totals).optional(),
});

const DEFAULT_TELEMETRY_DAYS = 7;
const MIN_TELEMETRY_DAYS = 1;
const MAX_TELEMETRY_DAYS = 30;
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

function parseWindowParam(raw: string | null): number | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === '24h' || normalized === '1d') return 1;
  if (normalized === '7d') return 7;
  if (normalized === '30d') return 30;
  return null;
}

function parseDaysParam(raw: string | null): number {
  if (!raw) return DEFAULT_TELEMETRY_DAYS;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return DEFAULT_TELEMETRY_DAYS;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_TELEMETRY_DAYS;
  return Math.max(MIN_TELEMETRY_DAYS, Math.min(MAX_TELEMETRY_DAYS, parsed));
}

function resolveTelemetryDays(searchParams: URLSearchParams): number {
  const fromWindow = parseWindowParam(searchParams.get('window'));
  if (fromWindow !== null) return fromWindow;
  return parseDaysParam(searchParams.get('days'));
}

function emptyWindowTotals(): TelemetryWindowTotals {
  return {
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    cachedTokens: 0,
    cacheHits: 0,
    errors: 0,
    failovers: 0,
    avgLatencyMs: 0,
    estimatedUsdSaved: 0,
  };
}

function emptyTelemetry(userId: string, daysRequested: number): AccountTelemetryPayload {
  return {
    available: false,
    userId,
    day: new Date().toISOString().slice(0, 10),
    daysRequested,
    requestsToday: 0,
    promptTokensToday: 0,
    completionTokensToday: 0,
    failoversDodgedToday: 0,
    estimatedUsdSavedToday: 0,
    byProvider: {},
    activeCooldowns: [],
    upstreamRateLimits: [],
    dailySeries: [],
    ...(daysRequested === 1 ? { hourlySeries: [] } : {}),
    byApiKey: [],
    byModel: [],
    recentLogs: [],
    totalsInWindow: emptyWindowTotals(),
  };
}

/**
 * Authenticated server-side proxy to Gateway `GET /v1/account/telemetry?userId=...&days=...`
 * using `X-Wireseal-Internal-Secret` so the internal secret never leaves the server.
 */
async function handleGet(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });

  if (!actor) {
    let resourceOrigin = 'https://wireseal.dev';
    try {
      const { appUrl } = await resolvePublicPortalUrls();
      if (appUrl) {
        resourceOrigin = appUrl.startsWith('https://') ? appUrl : 'https://wireseal.dev';
      }
    } catch {
      resourceOrigin = 'https://wireseal.dev';
    }
    return NextResponse.json(
      { error: 'Authentication required.' },
      {
        status: 401,
        headers: {
          'WWW-Authenticate': `Bearer realm="wireseal", resource_metadata="${resourceOrigin}/.well-known/oauth-protected-resource"`,
        },
      },
    );
  }

  const daysRequested = resolveTelemetryDays(requestUrl.searchParams);

  if (actor.isDemo) {
    return NextResponse.json(emptyTelemetry(actor.userId, daysRequested), { status: 200 });
  }

  const [internalSecret, verifierSecret, configuredBase] = await Promise.all([
    readRuntimeEnvVar('WIRESEAL_INTERNAL_SECRET'),
    readRuntimeEnvVar('INTERNAL_VERIFIER_SECRET'),
    readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL'),
  ]);
  const secret = internalSecret || verifierSecret;
  if (!secret) {
    return NextResponse.json(emptyTelemetry(actor.userId, daysRequested), { status: 200 });
  }

  const apiBase = (configuredBase || getPublicApiBaseUrl()).replace(/\/+$/, '');
  const dayParam = requestUrl.searchParams.get('day')?.trim();
  const qs = new URLSearchParams({
    userId: actor.userId,
    days: String(daysRequested),
  });
  if (dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam)) {
    qs.set('day', dayParam);
  }

  try {
    const gatewayService = await getGatewayServiceBinding();
    const targetUrl = `${apiBase}/v1/account/telemetry?${qs.toString()}`;
    const init: RequestInit = {
      method: 'GET',
      redirect: 'manual',
      headers: {
        Accept: 'application/json',
        'X-Wireseal-Internal-Secret': secret,
      },
      signal: AbortSignal.timeout(5_000),
    };
    const res = gatewayService
      ? await gatewayService.fetch(targetUrl, init)
      : await fetch(targetUrl, init);

    if ((res.status >= 300 && res.status < 400) || !res.ok) {
      void res.body?.cancel().catch(() => {});
      return NextResponse.json(emptyTelemetry(actor.userId, daysRequested), { status: 200 });
    }

    const result = gatewayTelemetry.safeParse(await res.json());
    if (!result.success ||
      (result.data.userId !== undefined && result.data.userId !== actor.userId) ||
      (result.data.daysRequested !== undefined && result.data.daysRequested !== daysRequested)
    ) {
      return NextResponse.json(emptyTelemetry(actor.userId, daysRequested), { status: 200 });
    }

    const data = result.data;
    const payload: AccountTelemetryPayload = {
      ...data,
      available: true,
      userId: actor.userId,
      day: data.day ?? new Date().toISOString().slice(0, 10),
      daysRequested,
      ...(daysRequested === 1 ? { hourlySeries: data.hourlySeries ?? [] } : {}),
      totalsInWindow: data.totalsInWindow ?? emptyWindowTotals(),
    };
    return NextResponse.json(payload, { status: 200 });
  } catch {
    return NextResponse.json(emptyTelemetry(actor.userId, daysRequested), { status: 200 });
  }
}

export async function GET(request: Request) {
  try {
    return withPrivateCacheHeaders(await handleGet(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Telemetry lookup failed.' }, { status: 500 }),
    );
  }
}

export function HEAD() {
  return withPrivateCacheHeaders(new NextResponse(null, { status: 200 }));
}

export function OPTIONS() {
  return withPrivateCacheHeaders(
    new NextResponse(null, {
      status: 204,
      headers: {
        Allow: 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
      },
    }),
  );
}
