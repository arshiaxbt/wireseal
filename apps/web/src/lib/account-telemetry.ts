// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';
import { fetchBoundedText } from '@wireseal/shared/bounded-fetch';
import type { GatewayServiceBinding } from './runtime-env';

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
  available: z.literal(true).optional(),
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

export async function fetchAccountTelemetry(options: {
  apiBase: string;
  gatewayService: GatewayServiceBinding | null;
  secret: string;
  userId: string;
  days: number;
  day?: string;
  timeoutMs: number;
}) {
  const { apiBase, gatewayService, secret, userId, days, day, timeoutMs } = options;
  const query = new URLSearchParams({ userId, days: String(days) });
  if (day) query.set('day', day);
  try {
    const { response, rawResponseBody } = await fetchBoundedText(
      gatewayService ? (url, init) => gatewayService.fetch(url, init) : fetch,
      `${apiBase}/v1/account/telemetry?${query}`,
      { method: 'GET', headers: { Accept: 'application/json', 'X-Wireseal-Internal-Secret': secret } },
      { timeoutMs, maxBytes: 2 * 1024 * 1024 },
    );
    if (!response.ok) return null;
    const result = gatewayTelemetry.safeParse(JSON.parse(rawResponseBody));
    if (!result.success) return null;
    const data = result.data;
    if ((data.userId !== undefined && data.userId !== userId) ||
        (data.daysRequested !== undefined && data.daysRequested !== days) ||
        (day && data.day !== day)) return null;
    return data;
  } catch {
    return null;
  }
}
