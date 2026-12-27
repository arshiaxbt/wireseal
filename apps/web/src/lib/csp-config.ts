// SPDX-License-Identifier: AGPL-3.0-only

export const NON_HTML_CSP_HEADER =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";

export const DEFAULT_CSP_API_ORIGINS = [
  'https://api.wireseal.dev',
  'https://sandbox.wireseal.dev',
] as const;

export const DEFAULT_CSP_ANALYTICS_ORIGINS = [
  'https://challenges.cloudflare.com',
  'https://cloudflareinsights.com',
  'https://static.cloudflareinsights.com',
  'https://*.clarity.ms',
  'https://c.bing.com',
  'https://us.i.posthog.com',
  'https://eu.i.posthog.com',
] as const;

export function normalizeHttpsOrigin(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (
      parsed.protocol === 'https:' ||
      (parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'))
    ) {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

export function buildConnectSrcOrigins(env?: {
  readonly NEXT_PUBLIC_API_BASE_URL?: string;
  readonly NEXT_PUBLIC_POSTHOG_HOST?: string;
}): string[] {
  const customApi = normalizeHttpsOrigin(env?.NEXT_PUBLIC_API_BASE_URL);
  const customPostHog = normalizeHttpsOrigin(env?.NEXT_PUBLIC_POSTHOG_HOST);
  return Array.from(
    new Set([
      ...DEFAULT_CSP_API_ORIGINS,
      ...(customApi ? [customApi] : []),
      ...DEFAULT_CSP_ANALYTICS_ORIGINS,
      ...(customPostHog ? [customPostHog] : []),
    ]),
  );
}

export function buildHtmlCspHeader(options?: {
  readonly nonce?: string;
  readonly env?: {
    readonly NEXT_PUBLIC_API_BASE_URL?: string;
    readonly NEXT_PUBLIC_POSTHOG_HOST?: string;
  };
}): string {
  const scriptSrc = options?.nonce
    ? `'self' 'nonce-${options.nonce}' https://challenges.cloudflare.com https://static.cloudflareinsights.com https://www.clarity.ms https://scripts.clarity.ms`
    : "'self' 'unsafe-inline' https://challenges.cloudflare.com https://static.cloudflareinsights.com https://www.clarity.ms https://scripts.clarity.ms";
  const connectOrigins = buildConnectSrcOrigins(options?.env).join(' ');
  const directives = [
    options?.nonce ? "default-src 'none'" : "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' ${connectOrigins}`,
    "frame-src 'self' https://challenges.cloudflare.com",
    "manifest-src 'self'",
    "worker-src 'self' blob:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ];
  return directives.join('; ');
}
