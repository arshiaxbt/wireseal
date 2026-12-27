// SPDX-License-Identifier: AGPL-3.0-only

export const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com';

export const WIRESEAL_FUNNEL_EVENTS = [
  '$pageview',
  'wireseal_oauth_started',
  'wireseal_key_minted',
  'wireseal_connect_copied',
  'wireseal_receipt_verified',
] as const;

export type WiresealFunnelEvent = (typeof WIRESEAL_FUNNEL_EVENTS)[number];

export interface PostHogConfig {
  readonly apiKey: string;
  readonly host: string;
}

export interface TrackFunnelEventOptions {
  readonly apiKey?: string;
  readonly host?: string;
  readonly fetchFn?: typeof fetch;
}

const SENSITIVE_PROP_KEY_RE =
  /^(?:email|e_mail|mail|phone|name|full_name|first_name|last_name|username|user_name|api_?key|token|access_?token|refresh_?token|id_?token|secret|password|passwd|authorization|cookie|set_cookie|prompt|messages|content|ip|ip_address)$/i;

const URL_LIKE_PROP_KEYS = new Set([
  '$current_url',
  '$referrer',
  'url',
  'href',
  '$pathname',
  'path',
]);

let ephemeralDistinctId: string | null = null;

function generateEphemeralDistinctId(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return `anon_${globalThis.crypto.randomUUID()}`;
  }
  const randomPart = Math.random().toString(36).slice(2, 12);
  const timePart = Date.now().toString(36);
  return `anon_${timePart}_${randomPart}`;
}

/**
 * Returns the strictly in-memory (`persistence: 'memory'`) anonymous session ID.
 * Never reads or writes cookies, `localStorage`, or `sessionStorage`.
 */
export function getEphemeralDistinctId(): string {
  if (!ephemeralDistinctId) {
    ephemeralDistinctId = generateEphemeralDistinctId();
  }
  return ephemeralDistinctId;
}

/**
 * Test-only helper to clear the in-memory session identifier between test cases.
 */
export function resetAnalyticsStateForTests(): void {
  ephemeralDistinctId = null;
}

/**
 * Strips query parameters and URL fragments so OAuth codes, tokens, or emails
 * in URL query strings never reach analytics ingestion.
 */
export function stripUrlQueryAndHash(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) {
    const cleanPath = trimmed.split(/[?#]/, 1)[0] ?? '/';
    return cleanPath || '/';
  }
  try {
    const parsed = new URL(trimmed);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return trimmed.split(/[?#]/, 1)[0] ?? '';
  }
}

export function resolvePostHogConfig(overrides?: {
  readonly apiKey?: string;
  readonly host?: string;
}): PostHogConfig | null {
  const rawKey = (overrides?.apiKey ?? process.env.NEXT_PUBLIC_POSTHOG_KEY ?? '').trim();
  if (!rawKey) return null;

  const rawHost = (
    overrides?.host ??
    process.env.NEXT_PUBLIC_POSTHOG_HOST ??
    DEFAULT_POSTHOG_HOST
  ).trim();

  if (!rawHost) {
    return { apiKey: rawKey, host: DEFAULT_POSTHOG_HOST };
  }

  try {
    const parsed = new URL(rawHost);
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (!isHttps && !isLocalHttp) {
      return null;
    }
    return {
      apiKey: rawKey,
      host: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, ''),
    };
  } catch {
    return null;
  }
}

export function isAnalyticsEnabled(overrides?: {
  readonly apiKey?: string;
  readonly host?: string;
}): boolean {
  return resolvePostHogConfig(overrides) !== null;
}

function sanitizeEventProperties(
  props: Readonly<Record<string, unknown>> | undefined,
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!props) return out;

  for (const [key, value] of Object.entries(props)) {
    if (!key || SENSITIVE_PROP_KEY_RE.test(key)) continue;
    if (value === null || value === undefined) continue;

    if (typeof value === 'string') {
      const normalized = URL_LIKE_PROP_KEYS.has(key) ? stripUrlQueryAndHash(value) : value;
      out[key] = normalized.slice(0, 512);
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value;
    } else if (typeof value === 'boolean') {
      out[key] = value;
    }
  }

  return out;
}

/**
 * Dispatches a zero-cookie, zero-PII PostHog event directly to `/capture/`.
 *
 * - No-ops cleanly when `NEXT_PUBLIC_POSTHOG_KEY` is unset.
 * - Uses `persistence: 'memory'` (ephemeral RAM-only `distinct_id`), `credentials: 'omit'`,
 *   `redirect: 'manual'`, `$process_person_profile: false`, and `$ip: null`.
 * - Never throws on network or HTTP failures.
 */
export async function trackFunnelEvent(
  eventName: WiresealFunnelEvent,
  props?: Readonly<Record<string, unknown>>,
  options?: TrackFunnelEventOptions,
): Promise<boolean> {
  const config = resolvePostHogConfig({
    apiKey: options?.apiKey,
    host: options?.host,
  });
  if (!config) return false;

  const fetchImpl =
    options?.fetchFn ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
  if (!fetchImpl) return false;

  // Avoid firing outbound analytics during SSR unless a test explicitly injects fetchFn.
  if (typeof window === 'undefined' && !options?.fetchFn) {
    return false;
  }

  const sanitizedProps = sanitizeEventProperties(props);
  const payload = {
    api_key: config.apiKey,
    event: eventName,
    distinct_id: getEphemeralDistinctId(),
    properties: {
      $lib: 'wireseal-cookieless',
      $process_person_profile: false,
      $ip: null,
      persistence: 'memory',
      ...sanitizedProps,
    },
    timestamp: new Date().toISOString(),
  };

  try {
    const response = await fetchImpl(`${config.host}/capture/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      credentials: 'omit',
      redirect: 'manual',
      keepalive: true,
    });
    if (response.status >= 300 && response.status < 400) {
      return false;
    }
    return response.ok;
  } catch {
    return false;
  }
}
