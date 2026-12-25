// SPDX-License-Identifier: AGPL-3.0-only
import type { ProviderRateLimitSnapshot } from '@wireseal/shared';

export const PROACTIVE_MIN_COOLDOWN_SECONDS = 5;
export const PROACTIVE_MAX_COOLDOWN_SECONDS = 90;
export const PROACTIVE_DEFAULT_COOLDOWN_SECONDS = 30;
export const PROACTIVE_MIN_REMAINING_TOKENS = 256;

export interface RateLimitHints {
  readonly limitRequests: number | null;
  readonly limitTokens: number | null;
  readonly remainingRequests: number | null;
  readonly remainingTokens: number | null;
  readonly resetRequestsSeconds: number | null;
  readonly resetTokensSeconds: number | null;
  readonly retryAfterSeconds: number | null;
  readonly shouldProactivelyCooldown: boolean;
  readonly proactiveCooldownSeconds: number | null;
  /** Epoch timestamp (ms) at which the upstream response headers were parsed. */
  readonly observedAtMs?: number;
}

const NUMERIC_VALUE_REGEX = /^\d+(?:\.\d+)?$/;
const GO_DURATION_TOKEN_REGEX = /(\d+(?:\.\d+)?)(ns|us|µs|μs|ms|s|m|h)/gi;

/**
 * Parses an integer remaining-quota header, clamping negative values (e.g. `-1` from
 * Redis `DECR` sliding-window limiters) to `0` so exhaustion is recognized accurately.
 */
function parseClampedNonNegativeInt(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed)) {
    return trimmed.startsWith('-') ? 0 : null;
  }
  return parsed < 0 ? 0 : parsed;
}

/**
 * Parses a leading non-negative integer from rate-limit limit headers, safely handling
 * RFC `RateLimit-Limit` policy suffixes such as `"50, 50;w=86400"` or `"100;w=60"`.
 */
function parseLeadingNonNegativeInt(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = /^(\d+)(?:\s*[,;].*)?$/.exec(trimmed);
  if (!match) return null;
  const parsed = Number.parseInt(match[1]!, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Parses upstream rate-limit reset / retry-after header values supporting:
 * - Integer seconds (`"30"`, `"2"`, `"0"`)
 * - Float seconds (`"1.5"`, `"0.45"`)
 * - Go duration strings (`"2s"`, `"1m30s"`, `"450ms"`, `"1h2m3.5s"`)
 * - Unix epoch timestamps (10-digit seconds or 13-digit milliseconds)
 * - HTTP-date strings (`"Wed, 21 Oct 2026 07:28:00 GMT"`)
 */
export function parseDurationOrTimestampSeconds(
  raw: string | null,
  nowMs = Date.now(),
): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 1. Plain integer or float seconds (or Unix epoch timestamp)
  if (NUMERIC_VALUE_REGEX.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) return null;

    // 13-digit Unix epoch in milliseconds
    if (num >= 1_000_000_000_000) {
      return Math.max(0, (num - nowMs) / 1000);
    }
    // 10-digit Unix epoch in seconds (year ~2001+)
    if (num >= 1_000_000_000) {
      return Math.max(0, num - nowMs / 1000);
    }
    return num;
  }

  // 2. Go duration string (e.g. "2s", "1m30s", "450ms", "1h2m3.5s")
  let totalSeconds = 0;
  let matchedChars = 0;
  GO_DURATION_TOKEN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = GO_DURATION_TOKEN_REGEX.exec(trimmed)) !== null) {
    const val = Number(match[1]);
    const unit = match[2]!.toLowerCase();
    if (!Number.isFinite(val) || val < 0) return null;
    matchedChars += match[0].length;
    if (unit === 'h') totalSeconds += val * 3600;
    else if (unit === 'm') totalSeconds += val * 60;
    else if (unit === 's') totalSeconds += val;
    else if (unit === 'ms') totalSeconds += val / 1000;
    else if (unit === 'us' || unit === 'µs' || unit === 'μs') totalSeconds += val / 1_000_000;
    else if (unit === 'ns') totalSeconds += val / 1_000_000_000;
  }
  if (matchedChars > 0 && matchedChars === trimmed.replace(/\s+/g, '').length) {
    return totalSeconds;
  }

  // 3. HTTP-date fallback
  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs)) {
    return Math.max(0, (parsedDateMs - nowMs) / 1000);
  }

  return null;
}

export function clampProactiveCooldownSeconds(rawSeconds: number | null): number {
  if (rawSeconds === null || !Number.isFinite(rawSeconds)) {
    return PROACTIVE_DEFAULT_COOLDOWN_SECONDS;
  }
  return Math.max(
    PROACTIVE_MIN_COOLDOWN_SECONDS,
    Math.min(PROACTIVE_MAX_COOLDOWN_SECONDS, Math.ceil(rawSeconds)),
  );
}

/**
 * Inspects upstream HTTP response headers (`x-ratelimit-*`, RFC `ratelimit-*`, and `retry-after`)
 * to capture live quota visibility (`limitRequests`, `remainingRequests`, `limitTokens`, `remainingTokens`),
 * detect proactive rate-limit exhaustion (`remainingRequests === 0` or `remainingTokens < 256`),
 * and extract exact reset/retry-after durations for cooldown steering and bounded micro-queuing.
 */
export function parseRateLimitHeaders(headers: Headers, nowMs = Date.now()): RateLimitHints {
  const observedAtMs = Math.round(nowMs);
  const limitRequests =
    parseLeadingNonNegativeInt(headers.get('x-ratelimit-limit-requests')) ??
    parseLeadingNonNegativeInt(headers.get('x-ratelimit-limit')) ??
    parseLeadingNonNegativeInt(headers.get('ratelimit-limit'));
  const limitTokens = parseLeadingNonNegativeInt(headers.get('x-ratelimit-limit-tokens'));
  const remainingRequests =
    parseClampedNonNegativeInt(headers.get('x-ratelimit-remaining-requests')) ??
    parseClampedNonNegativeInt(headers.get('x-ratelimit-remaining')) ??
    parseClampedNonNegativeInt(headers.get('ratelimit-remaining'));
  const remainingTokens = parseClampedNonNegativeInt(
    headers.get('x-ratelimit-remaining-tokens'),
  );
  const resetRequestsSeconds =
    parseDurationOrTimestampSeconds(headers.get('x-ratelimit-reset-requests'), observedAtMs) ??
    parseDurationOrTimestampSeconds(headers.get('x-ratelimit-reset'), observedAtMs) ??
    parseDurationOrTimestampSeconds(headers.get('ratelimit-reset'), observedAtMs);
  const resetTokensSeconds = parseDurationOrTimestampSeconds(
    headers.get('x-ratelimit-reset-tokens'),
    observedAtMs,
  );
  const retryAfterSeconds = parseDurationOrTimestampSeconds(
    headers.get('retry-after'),
    observedAtMs,
  );

  const requestsExhausted = remainingRequests !== null && remainingRequests === 0;
  const tokensExhausted =
    remainingTokens !== null && remainingTokens < PROACTIVE_MIN_REMAINING_TOKENS;
  const shouldProactivelyCooldown = requestsExhausted || tokensExhausted;

  let proactiveCooldownSeconds: number | null = null;
  if (shouldProactivelyCooldown) {
    const candidates: number[] = [];
    if (requestsExhausted && resetRequestsSeconds !== null && resetRequestsSeconds > 0) {
      candidates.push(resetRequestsSeconds);
    }
    if (tokensExhausted && resetTokensSeconds !== null && resetTokensSeconds > 0) {
      candidates.push(resetTokensSeconds);
    }
    if (candidates.length === 0 && retryAfterSeconds !== null && retryAfterSeconds > 0) {
      candidates.push(retryAfterSeconds);
    }
    const rawDuration = candidates.length > 0 ? Math.max(...candidates) : null;
    proactiveCooldownSeconds = clampProactiveCooldownSeconds(rawDuration);
  }

  return {
    limitRequests,
    limitTokens,
    remainingRequests,
    remainingTokens,
    resetRequestsSeconds,
    resetTokensSeconds,
    retryAfterSeconds,
    shouldProactivelyCooldown,
    proactiveCooldownSeconds,
    observedAtMs,
  };
}

/**
 * Converts parsed upstream `RateLimitHints` into a compact `ProviderRateLimitSnapshot`
 * suitable for lazy DO caching and UI quota visibility.
 * Returns `null` when no limit/remaining counters were present on the upstream response.
 */
export function toProviderRateLimitSnapshot(
  provider: string,
  hints: RateLimitHints | undefined,
  nowMs?: number,
): ProviderRateLimitSnapshot | null {
  if (!hints) return null;
  const hasRequestCounters =
    hints.limitRequests !== null || hints.remainingRequests !== null;
  const hasTokenCounters =
    hints.limitTokens !== null || hints.remainingTokens !== null;
  if (!hasRequestCounters && !hasTokenCounters) {
    return null;
  }

  const effectiveObservedAtMs =
    hints.observedAtMs !== undefined && Number.isFinite(hints.observedAtMs)
      ? Math.round(hints.observedAtMs)
      : nowMs !== undefined && Number.isFinite(nowMs)
        ? Math.round(nowMs)
        : Math.round(Date.now());

  // Preserve 0-second / already-elapsed resets (resetSeconds === 0 -> resetAtMs = observedAtMs)
  // so expired headers immediately age out instead of pinning exhaustion for 24h,
  // and never mix token-window resets into request-level quota snapshots.
  let resetSeconds: number | null = null;
  if (
    hints.resetRequestsSeconds !== null &&
    Number.isFinite(hints.resetRequestsSeconds) &&
    hints.resetRequestsSeconds >= 0
  ) {
    resetSeconds = hints.resetRequestsSeconds;
  } else if (
    hints.retryAfterSeconds !== null &&
    Number.isFinite(hints.retryAfterSeconds) &&
    hints.retryAfterSeconds >= 0
  ) {
    resetSeconds = hints.retryAfterSeconds;
  } else if (
    !hasRequestCounters &&
    hasTokenCounters &&
    hints.resetTokensSeconds !== null &&
    Number.isFinite(hints.resetTokensSeconds) &&
    hints.resetTokensSeconds >= 0
  ) {
    resetSeconds = hints.resetTokensSeconds;
  }

  return {
    provider,
    limitRequests: hints.limitRequests,
    remainingRequests: hints.remainingRequests,
    limitTokens: hints.limitTokens,
    remainingTokens: hints.remainingTokens,
    resetAtMs:
      resetSeconds !== null ? Math.round(effectiveObservedAtMs + resetSeconds * 1000) : null,
    observedAtMs: effectiveObservedAtMs,
  };
}

/**
 * Synthesizes effective `RateLimitHints` from an upstream HTTP 429 response.
 * When the upstream omitted `remainingRequests` (and is not a pure token-exhaustion 429),
 * synthesizes `remainingRequests: 0` and derives `resetRequestsSeconds` from `retryAfterSeconds`
 * when no request-reset header was present (only when `retryAfterSeconds > 0` or parsed hints exist).
 */
export function buildUpstream429RateLimitHints(
  hints: RateLimitHints | undefined,
  retryAfterSeconds: number | null | undefined,
  nowMs?: number,
): RateLimitHints | undefined {
  const hasParsedHints = Boolean(
    hints &&
      (hints.limitRequests !== null ||
        hints.remainingRequests !== null ||
        hints.limitTokens !== null ||
        hints.remainingTokens !== null ||
        hints.resetRequestsSeconds !== null ||
        hints.resetTokensSeconds !== null ||
        hints.retryAfterSeconds !== null),
  );
  const validRetryAfter =
    retryAfterSeconds !== null &&
    retryAfterSeconds !== undefined &&
    Number.isFinite(retryAfterSeconds) &&
    retryAfterSeconds > 0
      ? retryAfterSeconds
      : null;

  if (!hasParsedHints && validRetryAfter === null) {
    return undefined;
  }

  const effectiveObservedAtMs =
    hints?.observedAtMs !== undefined && Number.isFinite(hints.observedAtMs)
      ? Math.round(hints.observedAtMs)
      : nowMs !== undefined && Number.isFinite(nowMs)
        ? Math.round(nowMs)
        : Math.round(Date.now());

  const hasRequestCounters = Boolean(
    hints && (hints.limitRequests !== null || hints.remainingRequests !== null),
  );
  const isPureTokenExhaustion = Boolean(
    hints &&
      !hasRequestCounters &&
      hints.remainingTokens !== null &&
      hints.remainingTokens < PROACTIVE_MIN_REMAINING_TOKENS &&
      hints.resetRequestsSeconds === null &&
      hints.retryAfterSeconds === null,
  );

  if (isPureTokenExhaustion && hints) {
    return {
      ...hints,
      observedAtMs: effectiveObservedAtMs,
    };
  }

  const remainingRequests =
    hints && hints.remainingRequests !== null ? hints.remainingRequests : 0;

  // Avoid leaking a token-window reset into request-level resetAtMs when the upstream
  // returned request counters + reset-tokens without a request-reset or Retry-After header.
  const allowRetryAfterFallback = !(
    hasRequestCounters &&
    hints &&
    hints.resetTokensSeconds !== null &&
    hints.retryAfterSeconds === null
  );
  const effectiveRetryAfter =
    hints && hints.retryAfterSeconds !== null
      ? hints.retryAfterSeconds
      : allowRetryAfterFallback
        ? validRetryAfter
        : null;
  const resetRequestsSeconds: number | null =
    hints && hints.resetRequestsSeconds !== null
      ? hints.resetRequestsSeconds
      : effectiveRetryAfter;

  return {
    limitRequests: hints?.limitRequests ?? null,
    limitTokens: hints?.limitTokens ?? null,
    remainingRequests,
    remainingTokens: hints?.remainingTokens ?? null,
    resetRequestsSeconds,
    resetTokensSeconds: hints?.resetTokensSeconds ?? null,
    retryAfterSeconds: effectiveRetryAfter,
    shouldProactivelyCooldown: true,
    proactiveCooldownSeconds: hints?.proactiveCooldownSeconds ?? null,
    observedAtMs: effectiveObservedAtMs,
  };
}

/**
 * Builds a `ProviderRateLimitSnapshot` from an upstream HTTP 429 response.
 */
export function toUpstream429RateLimitSnapshot(
  provider: string,
  hints: RateLimitHints | undefined,
  retryAfterSeconds: number | null | undefined,
  nowMs?: number,
): ProviderRateLimitSnapshot | null {
  const effectiveHints = buildUpstream429RateLimitHints(hints, retryAfterSeconds, nowMs);
  if (!effectiveHints) return null;
  return toProviderRateLimitSnapshot(provider, effectiveHints, effectiveHints.observedAtMs);
}
