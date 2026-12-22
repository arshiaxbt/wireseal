// SPDX-License-Identifier: Apache-2.0
/**
 * Pure zero-Zod canonical Wireseal HTTP headers.
 * Safe for client bundles without pulling in Zod schemas.
 *
 * Response headers are emitted on every inference call; X-Wireseal-Signature is emitted
 * directly in the HTTP response header only when stream === false.
 */
export const WIRESEAL_HEADERS = {
  RECEIPT_ID: 'X-Wireseal-Receipt-Id',
  SIGNATURE: 'X-Wireseal-Signature',
  MODEL_REQUESTED: 'X-Wireseal-Model-Requested',
  MODEL_SERVED: 'X-Wireseal-Model-Served',
  UPSTREAM_PROVIDER: 'X-Wireseal-Upstream-Provider',
  UPSTREAM_REQUEST_ID: 'X-Wireseal-Upstream-Request-Id',
  PROOF_TIER: 'X-Wireseal-Proof-Tier',
  QUOTA_SOURCE: 'X-Wireseal-Quota-Source',
  ALLOW_FALLBACK: 'X-Wireseal-Allow-Fallback',
  PERSIST_RECEIPT: 'X-Wireseal-Persist-Receipt',
  ZDR_ONLY: 'X-Wireseal-Zdr-Only',
  PROVIDER_KEY: 'X-Provider-Key',
  FAILOVER_COUNT: 'X-Wireseal-Failover-Count',
  ATTEMPTED_PROVIDERS: 'X-Wireseal-Attempted-Providers',
  ZDR_ENFORCED: 'X-Wireseal-Zdr-Enforced',
  TOOL_SAFETY: 'X-Wireseal-Tool-Safety',
  SILENT_SWAP: 'X-Wireseal-Silent-Swap',
  MAPPED_FROM: 'X-Wireseal-Mapped-From',
  ROUTE_TIER: 'X-Wireseal-Route-Tier',
  ROUTE_REASON: 'X-Wireseal-Route-Reason',
  QUEUED_MS: 'X-Wireseal-Queued-Ms',
  FAILOVER_REASON: 'X-Wireseal-Failover-Reason',
  NEVER_STOP: 'X-Wireseal-Never-Stop',
  NEVER_STOP_ACTIVE: 'X-Wireseal-Never-Stop-Active',
  routeTier: 'X-Wireseal-Route-Tier',
  routeReason: 'X-Wireseal-Route-Reason',
  queuedMs: 'X-Wireseal-Queued-Ms',
  failoverReason: 'X-Wireseal-Failover-Reason',
  neverStop: 'X-Wireseal-Never-Stop',
  neverStopActive: 'X-Wireseal-Never-Stop-Active',
} as const;

export type WiresealHeaderName = (typeof WIRESEAL_HEADERS)[keyof typeof WIRESEAL_HEADERS];

/** V3.2 transparent complexity routing tier emitted via `X-Wireseal-Route-Tier`. */
export type RouteComplexityTier = 'trivial' | 'standard' | 'frontier';

/** Compact hourly telemetry bucket (max 24 buckets) for 24h sparklines & status drilldowns. */
export interface HourlyMetricBucket {
  readonly hourUtc: string;
  readonly calls: number;
  readonly okCalls: number;
  readonly okRate: number;
  readonly p50TtftMs: number | null;
  readonly p50TokPerSec: number | null;
}

export const HEADER_WIRESEAL_RECEIPT_ID = WIRESEAL_HEADERS.RECEIPT_ID;
export const HEADER_WIRESEAL_SIGNATURE = WIRESEAL_HEADERS.SIGNATURE;
export const HEADER_WIRESEAL_MODEL_REQUESTED = WIRESEAL_HEADERS.MODEL_REQUESTED;
export const HEADER_WIRESEAL_MODEL_SERVED = WIRESEAL_HEADERS.MODEL_SERVED;
export const HEADER_WIRESEAL_UPSTREAM_PROVIDER = WIRESEAL_HEADERS.UPSTREAM_PROVIDER;
export const HEADER_WIRESEAL_UPSTREAM_REQUEST_ID = WIRESEAL_HEADERS.UPSTREAM_REQUEST_ID;
export const HEADER_WIRESEAL_PROOF_TIER = WIRESEAL_HEADERS.PROOF_TIER;
export const HEADER_WIRESEAL_QUOTA_SOURCE = WIRESEAL_HEADERS.QUOTA_SOURCE;
export const HEADER_WIRESEAL_ALLOW_FALLBACK = WIRESEAL_HEADERS.ALLOW_FALLBACK;
export const HEADER_WIRESEAL_PERSIST_RECEIPT = WIRESEAL_HEADERS.PERSIST_RECEIPT;
export const HEADER_WIRESEAL_ZDR_ONLY = WIRESEAL_HEADERS.ZDR_ONLY;
export const HEADER_PROVIDER_KEY = WIRESEAL_HEADERS.PROVIDER_KEY;
export const HEADER_WIRESEAL_FAILOVER_COUNT = WIRESEAL_HEADERS.FAILOVER_COUNT;
export const HEADER_WIRESEAL_ATTEMPTED_PROVIDERS = WIRESEAL_HEADERS.ATTEMPTED_PROVIDERS;
export const HEADER_WIRESEAL_ZDR_ENFORCED = WIRESEAL_HEADERS.ZDR_ENFORCED;
export const HEADER_WIRESEAL_TOOL_SAFETY = WIRESEAL_HEADERS.TOOL_SAFETY;
export const HEADER_WIRESEAL_SILENT_SWAP = WIRESEAL_HEADERS.SILENT_SWAP;
export const HEADER_WIRESEAL_MAPPED_FROM = WIRESEAL_HEADERS.MAPPED_FROM;
export const HEADER_WIRESEAL_ROUTE_TIER = WIRESEAL_HEADERS.ROUTE_TIER;
export const HEADER_WIRESEAL_ROUTE_REASON = WIRESEAL_HEADERS.ROUTE_REASON;
export const HEADER_WIRESEAL_QUEUED_MS = WIRESEAL_HEADERS.QUEUED_MS;
export const HEADER_WIRESEAL_FAILOVER_REASON = WIRESEAL_HEADERS.FAILOVER_REASON;
export const HEADER_WIRESEAL_NEVER_STOP = WIRESEAL_HEADERS.NEVER_STOP;
export const HEADER_WIRESEAL_NEVER_STOP_ACTIVE = WIRESEAL_HEADERS.NEVER_STOP_ACTIVE;
