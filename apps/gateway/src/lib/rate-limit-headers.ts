// SPDX-License-Identifier: AGPL-3.0-only
export const PROACTIVE_MIN_COOLDOWN_SECONDS = 5;
export const PROACTIVE_MAX_COOLDOWN_SECONDS = 90;
export const PROACTIVE_DEFAULT_COOLDOWN_SECONDS = 30;
export const PROACTIVE_MIN_REMAINING_TOKENS = 256;

export interface RateLimitHints {
  readonly remainingRequests: number | null;
  readonly remainingTokens: number | null;
  readonly resetRequestsSeconds: number | null;
  readonly resetTokensSeconds: number | null;
  readonly retryAfterSeconds: number | null;
  readonly shouldProactivelyCooldown: boolean;
  readonly proactiveCooldownSeconds: number | null;
}

const NUMERIC_VALUE_REGEX = /^\d+(?:\.\d+)?$/;
const GO_DURATION_TOKEN_REGEX = /(\d+(?:\.\d+)?)(ns|us|µs|μs|ms|s|m|h)/gi;

function parseNonNegativeInt(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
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
 * Inspects upstream HTTP response headers (`x-ratelimit-*` and `retry-after`) to detect
 * proactive rate-limit exhaustion (`remainingRequests === 0` or `remainingTokens < 256`)
 * and exact reset/retry-after durations for cooldown steering and bounded micro-queuing.
 */
export function parseRateLimitHeaders(headers: Headers, nowMs = Date.now()): RateLimitHints {
  const remainingRequests =
    parseNonNegativeInt(headers.get('x-ratelimit-remaining-requests')) ??
    parseNonNegativeInt(headers.get('x-ratelimit-remaining'));
  const remainingTokens = parseNonNegativeInt(
    headers.get('x-ratelimit-remaining-tokens'),
  );
  const resetRequestsSeconds =
    parseDurationOrTimestampSeconds(headers.get('x-ratelimit-reset-requests'), nowMs) ??
    parseDurationOrTimestampSeconds(headers.get('x-ratelimit-reset'), nowMs);
  const resetTokensSeconds = parseDurationOrTimestampSeconds(
    headers.get('x-ratelimit-reset-tokens'),
    nowMs,
  );
  const retryAfterSeconds = parseDurationOrTimestampSeconds(
    headers.get('retry-after'),
    nowMs,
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
    remainingRequests,
    remainingTokens,
    resetRequestsSeconds,
    resetTokensSeconds,
    retryAfterSeconds,
    shouldProactivelyCooldown,
    proactiveCooldownSeconds,
  };
}
