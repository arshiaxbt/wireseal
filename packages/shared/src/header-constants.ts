// SPDX-License-Identifier: Apache-2.0
import type { UpstreamProviderId } from './models.js';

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
  RECEIPT_PERSISTED: 'X-Wireseal-Receipt-Persisted',
  RECEIPT_PERSISTENCE: 'X-Wireseal-Receipt-Persistence',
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
  HEDGED: 'X-Wireseal-Hedged',
  HEDGE_DELAY_MS: 'X-Wireseal-Hedge-Delay-Ms',
  FAILOVER_REASON: 'X-Wireseal-Failover-Reason',
  NEVER_STOP: 'X-Wireseal-Never-Stop',
  NEVER_STOP_ACTIVE: 'X-Wireseal-Never-Stop-Active',
  CACHE: 'X-Wireseal-Cache',
  CACHE_READ_TOKENS: 'X-Wireseal-Cache-Read-Tokens',
  SESSION_ID: 'X-Wireseal-Session-Id',
  REDACT: 'X-Wireseal-Redact',
  REDACT_MODE: 'X-Wireseal-Redact-Mode',
  REDACTED_COUNT: 'X-Wireseal-Redacted-Count',
  COMPACT: 'X-Wireseal-Compact',
  COMPACTED_CHARS: 'X-Wireseal-Compacted-Chars',
  COMPACTED_RATIO: 'X-Wireseal-Compacted-Ratio',
  ONLINE: 'X-Wireseal-Online',
  WEB_SEARCH: 'X-Wireseal-Web-Search',
  WEB_SOURCES: 'X-Wireseal-Web-Sources',
  WEB_CITATIONS: 'X-Wireseal-Web-Citations',
  STRUCTURED_OUTPUT: 'X-Wireseal-Structured-Output',
  PROVIDER_ORDER: 'X-Wireseal-Provider-Order',
  PROVIDER_IGNORE: 'X-Wireseal-Provider-Ignore',
  PROVIDER_ONLY: 'X-Wireseal-Provider-Only',
  SORT: 'X-Wireseal-Sort',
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
export const HEADER_WIRESEAL_RECEIPT_PERSISTED = WIRESEAL_HEADERS.RECEIPT_PERSISTED;
export const HEADER_WIRESEAL_RECEIPT_PERSISTENCE = WIRESEAL_HEADERS.RECEIPT_PERSISTENCE;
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
export const HEADER_WIRESEAL_HEDGED = WIRESEAL_HEADERS.HEDGED;
export const HEADER_WIRESEAL_HEDGE_DELAY_MS = WIRESEAL_HEADERS.HEDGE_DELAY_MS;
export const HEADER_WIRESEAL_FAILOVER_REASON = WIRESEAL_HEADERS.FAILOVER_REASON;
export const HEADER_WIRESEAL_NEVER_STOP = WIRESEAL_HEADERS.NEVER_STOP;
export const HEADER_WIRESEAL_NEVER_STOP_ACTIVE = WIRESEAL_HEADERS.NEVER_STOP_ACTIVE;
export const HEADER_WIRESEAL_CACHE = WIRESEAL_HEADERS.CACHE;
export const HEADER_WIRESEAL_CACHE_READ_TOKENS = WIRESEAL_HEADERS.CACHE_READ_TOKENS;
export const HEADER_WIRESEAL_SESSION_ID = WIRESEAL_HEADERS.SESSION_ID;
export const HEADER_WIRESEAL_REDACT = WIRESEAL_HEADERS.REDACT;
export const HEADER_WIRESEAL_REDACT_MODE = WIRESEAL_HEADERS.REDACT_MODE;
export const HEADER_WIRESEAL_REDACTED_COUNT = WIRESEAL_HEADERS.REDACTED_COUNT;
export const HEADER_WIRESEAL_COMPACT = WIRESEAL_HEADERS.COMPACT;
export const HEADER_WIRESEAL_COMPACTED_CHARS = WIRESEAL_HEADERS.COMPACTED_CHARS;
export const HEADER_WIRESEAL_COMPACTED_RATIO = WIRESEAL_HEADERS.COMPACTED_RATIO;
export const HEADER_WIRESEAL_ONLINE = WIRESEAL_HEADERS.ONLINE;
export const HEADER_WIRESEAL_WEB_SEARCH = WIRESEAL_HEADERS.WEB_SEARCH;
export const HEADER_WIRESEAL_WEB_SOURCES = WIRESEAL_HEADERS.WEB_SOURCES;
export const HEADER_WIRESEAL_WEB_CITATIONS = WIRESEAL_HEADERS.WEB_CITATIONS;
export const HEADER_WIRESEAL_STRUCTURED_OUTPUT = WIRESEAL_HEADERS.STRUCTURED_OUTPUT;
export const HEADER_WIRESEAL_PROVIDER_ORDER = WIRESEAL_HEADERS.PROVIDER_ORDER;
export const HEADER_WIRESEAL_PROVIDER_IGNORE = WIRESEAL_HEADERS.PROVIDER_IGNORE;
export const HEADER_WIRESEAL_PROVIDER_ONLY = WIRESEAL_HEADERS.PROVIDER_ONLY;
export const HEADER_WIRESEAL_SORT = WIRESEAL_HEADERS.SORT;

export type WiresealErrorCode =
  | 'user_credential_required'
  | 'provider_cooldown_exhausted'
  | 'upstream_rate_limited'
  | 'upstream_balance_exhausted'
  | 'model_offline'
  | 'zdr_route_unavailable'
  | 'provider_routing_no_match'
  | 'user_rpm_exceeded'
  | 'user_rpd_exceeded'
  | 'user_tpd_exceeded'
  | 'global_rpd_exceeded'
  | 'global_tpd_exceeded';

export type WiresealErrorLimitType =
  | 'rpm'
  | 'rpd'
  | 'tpd'
  | 'balance_exhausted'
  | 'cooldown'
  | 'credential_required'
  | 'model_offline';

export const EXHAUSTED_PROVIDER_KINDS = [
  'rate_limited',
  'quota_exhausted',
  'timeout',
  'upstream_error',
] as const;
export type WiresealExhaustedProviderKind = (typeof EXHAUSTED_PROVIDER_KINDS)[number];

export interface WiresealExhaustedProviderInfo {
  readonly provider: UpstreamProviderId;
  readonly reason: string;
  readonly retryAfterSeconds: number;
  readonly cooldownUntilMs: number;
  readonly status?: number;
  readonly kind?: WiresealExhaustedProviderKind;
}

export interface WiresealErrorContext {
  readonly code: WiresealErrorCode;
  readonly limitType?: WiresealErrorLimitType;
  readonly requiredProviders?: readonly UpstreamProviderId[];
  readonly connectedProviders?: readonly UpstreamProviderId[];
  readonly exhaustedProviders?: readonly WiresealExhaustedProviderInfo[];
  readonly supportsOAuth?: boolean;
  readonly suggestedModifiers?: readonly string[];
}
