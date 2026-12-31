// SPDX-License-Identifier: AGPL-3.0-only

import { stripLocalePrefix } from './i18n/routing';

export const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com';

export const WIRESEAL_FUNNEL_EVENTS = [
  '$pageview',
  'wireseal_oauth_started',
  'wireseal_key_minted',
  'wireseal_connect_copied',
  'wireseal_receipt_verified',
  'wireseal_first_test_started',
  'wireseal_first_gateway_completed',
  'wireseal_github_outbound',
] as const;

export const SETUP_ANALYTICS_DISCLOSURE =
  'Wireseal skips page views on /keys. When enabled, PostHog can receive key setup events, including first-call timing and ZDR enforcement. Wireseal sends no PostHog events from /chat or /admin.';

export const GITHUB_OUTBOUND_SOURCES = [
  'landing',
  'developers',
  'guide',
  'free_hub',
  'verified_receipt',
  'keys_console',
  'cli',
  'kyoto',
] as const;

const GITHUB_OUTBOUND_SOURCE_SET: ReadonlySet<string> = new Set(GITHUB_OUTBOUND_SOURCES);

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
  /^(?:email|e_mail|mail|phone|name|full_name|first_name|last_name|username|user_name|user_?id|api_?key|key_?id|plaintext_?key|receipt_?id|token|access_?token|refresh_?token|id_?token|secret|password|passwd|authorization|cookie|set_cookie|prompt|messages|content|ip|ip_address)$/i;

const URL_LIKE_PROP_KEYS = new Set([
  '$current_url',
  '$referrer',
  'url',
  'href',
  '$pathname',
  'path',
]);

const DYNAMIC_RECEIPT_PATH_RE = /^(\/(?:fa|zh|es|ja|ko|de|fr|pt|ru|ar|tr))?\/verify\/rcpt_[A-Za-z0-9_-]{8,64}\/?$/i;

let ephemeralDistinctId: string | null = null;

/**
 * Returns `true` when the browser advertises Do Not Track (DNT) or Global Privacy Control (GPC).
 */
export function isPrivacySignalEnabled(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & {
    readonly globalPrivacyControl?: boolean;
    readonly msDoNotTrack?: string;
  };
  const win =
    typeof window !== 'undefined'
      ? (window as Window & { readonly doNotTrack?: string })
      : null;
  if (nav.globalPrivacyControl === true) return true;
  if (nav.doNotTrack === '1' || nav.doNotTrack === 'yes') return true;
  if (nav.msDoNotTrack === '1') return true;
  if (win?.doNotTrack === '1') return true;
  return false;
}

/**
 * Returns `true` only on canonical public production hostnames (`wireseal.dev`, `www.wireseal.dev`).
 */
export function isProductionPublicHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return normalized === 'wireseal.dev' || normalized === 'www.wireseal.dev';
}

/**
 * Returns `true` on sensitive routes where passive session recording / pageview analytics
 * must be suppressed (`/keys`, `/chat`, `/admin` across all locales).
 */
export function isAnalyticsExcludedPathname(rawPathname: string | null | undefined): boolean {
  if (!rawPathname) return false;
  const clean = stripUrlQueryAndHash(rawPathname);
  const pathname = stripLocalePrefix(clean);
  return (
    pathname === '/keys' ||
    pathname.startsWith('/keys/') ||
    pathname === '/chat' ||
    pathname.startsWith('/chat/') ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/')
  );
}

function isStrictlyBlockedAnalyticsPathname(rawPathname: string | null | undefined): boolean {
  if (!rawPathname) return false;
  const clean = stripUrlQueryAndHash(rawPathname);
  const pathname = stripLocalePrefix(clean);
  return (
    pathname === '/chat' ||
    pathname.startsWith('/chat/') ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/')
  );
}

function extractPathnameFromUrlOrPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) {
    return trimmed.split(/[?#]/, 1)[0] || '/';
  }
  try {
    return new URL(trimmed).pathname || '/';
  } catch {
    return '';
  }
}

/**
 * Normalizes dynamic receipt permalink paths (`/verify/rcpt_...` and `/<locale>/verify/rcpt_...`)
 * into `/verify/[receiptId]` so individual receipt identifiers never enter analytics.
 */
export function normalizeAnalyticsPathname(raw: string): string {
  const clean = stripUrlQueryAndHash(raw);
  if (!clean) return '';
  const match = DYNAMIC_RECEIPT_PATH_RE.exec(clean);
  if (match) {
    return `${match[1] ?? ''}/verify/[receiptId]`;
  }
  return clean;
}

function normalizeAnalyticsUrlOrPath(raw: string): string {
  const stripped = stripUrlQueryAndHash(raw);
  if (!stripped) return '';
  if (stripped.startsWith('/')) {
    return normalizeAnalyticsPathname(stripped);
  }
  try {
    const parsed = new URL(stripped);
    const normalizedPath = normalizeAnalyticsPathname(parsed.pathname);
    return `${parsed.origin}${normalizedPath}`;
  } catch {
    return stripped;
  }
}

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
 * @internal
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
      const normalized = URL_LIKE_PROP_KEYS.has(key) ? normalizeAnalyticsUrlOrPath(value) : value;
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
 * - No-ops cleanly when `NEXT_PUBLIC_POSTHOG_KEY` is unset, DNT/GPC is enabled,
 *   hostname is non-production, or the current route is excluded.
 * - Uses `persistence: 'memory'` (ephemeral RAM-only `distinct_id`), `credentials: 'omit'`,
 *   `redirect: 'manual'`, `$process_person_profile: false`, and `$ip: null`.
 * - Normalizes `/verify/rcpt_...` paths to `/verify/[receiptId]` and strips PII/secrets.
 * - Never throws on network or HTTP failures.
 */
export async function trackFunnelEvent(
  eventName: WiresealFunnelEvent,
  props?: Readonly<Record<string, unknown>>,
  options?: TrackFunnelEventOptions,
): Promise<boolean> {
  if (isPrivacySignalEnabled()) {
    return false;
  }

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

  if (typeof window !== 'undefined' && !options?.fetchFn) {
    if (!isProductionPublicHostname(window.location.hostname)) {
      return false;
    }
    const browserPath = window.location.pathname || '/';
    if (isStrictlyBlockedAnalyticsPathname(browserPath)) {
      return false;
    }
    if (eventName === '$pageview' && isAnalyticsExcludedPathname(browserPath)) {
      return false;
    }
  }

  const propPathname =
    typeof props?.$pathname === 'string'
      ? extractPathnameFromUrlOrPath(props.$pathname)
      : typeof props?.$current_url === 'string'
        ? extractPathnameFromUrlOrPath(props.$current_url)
        : '';

  if (propPathname) {
    if (isStrictlyBlockedAnalyticsPathname(propPathname)) {
      return false;
    }
    if (eventName === '$pageview' && isAnalyticsExcludedPathname(propPathname)) {
      return false;
    }
  }

  const sanitizedProps =
    eventName === 'wireseal_github_outbound'
      ? typeof props?.source === 'string' && GITHUB_OUTBOUND_SOURCE_SET.has(props.source)
        ? { source: props.source }
        : {}
      : sanitizeEventProperties(props);
  if (eventName === 'wireseal_github_outbound' && !sanitizedProps.source) {
    return false;
  }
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
