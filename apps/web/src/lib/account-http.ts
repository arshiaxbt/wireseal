// SPDX-License-Identifier: AGPL-3.0-only
import { getAuth } from './auth';
import { DEMO_SESSION_COOKIE_NAME } from './credentials-store';

export const PRIVATE_CACHE_CONTROL = 'private, no-store, no-cache, must-revalidate';

export function withPrivateCacheHeaders<T extends Response>(response: T): T {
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

interface ClearCookieAttributes {
  readonly domain?: string;
  readonly path?: string;
  readonly httpOnly?: boolean;
  readonly secure?: boolean;
  readonly sameSite?: string;
  readonly partitioned?: boolean;
}

export function serializeClearCookie(name: string, attributes: ClearCookieAttributes = {}): string {
  const lower = name.toLowerCase();
  const isHostPrefix = lower.startsWith('__host-');
  const isSecurePrefix = lower.startsWith('__secure-');
  const secure = isHostPrefix || isSecurePrefix ? true : Boolean(attributes.secure);
  const path = isHostPrefix ? '/' : attributes.path || '/';
  const domain = isHostPrefix ? undefined : attributes.domain;

  const parts = [`${name}=`, 'Max-Age=0'];
  if (domain) parts.push(`Domain=${domain}`);
  if (path) parts.push(`Path=${path}`);
  if (attributes.httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  if (attributes.sameSite) {
    const normalized = attributes.sameSite.toLowerCase();
    parts.push(`SameSite=${normalized.charAt(0).toUpperCase() + normalized.slice(1)}`);
  }
  if (attributes.partitioned) parts.push('Partitioned');
  return parts.join('; ');
}

export async function buildClearAuthCookies(
  requestUrl: URL,
  options?: { readonly includeSessionToken?: boolean; readonly includeDemoCookie?: boolean },
): Promise<string[]> {
  const cookies: string[] = [];
  try {
    const authInstance = await getAuth(requestUrl);
    const authCtx = await authInstance.$context;
    const dataCookie = authCtx.authCookies.sessionData;
    cookies.push(serializeClearCookie(dataCookie.name, dataCookie.attributes));
    if (options?.includeSessionToken) {
      const tokenCookie = authCtx.authCookies.sessionToken;
      cookies.push(serializeClearCookie(tokenCookie.name, tokenCookie.attributes));
    }
  } catch {
    // Best-effort cookie invalidation when auth instance isn't initialized in unit tests.
  }

  if (options?.includeDemoCookie) {
    cookies.push(
      serializeClearCookie(DEMO_SESSION_COOKIE_NAME, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: requestUrl.protocol === 'https:',
      }),
    );
  }
  return cookies;
}

export function maskIpAddress(rawIp: string | null | undefined): string | null {
  const ip = rawIp?.trim();
  if (!ip) return null;

  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p))) {
      return `${parts[0]}.${parts[1]}.x.x`;
    }
  }

  if (ip.includes(':')) {
    const segments = ip.split(':').filter(Boolean);
    if (segments.length >= 2) {
      return `${segments[0]}:${segments[1]}::xxxx`;
    }
    return '::xxxx';
  }

  return null;
}

export interface ParsedUserAgent {
  readonly browser: string;
  readonly os: string;
  readonly label: string;
}

export function summarizeUserAgent(rawUa: string | null | undefined): ParsedUserAgent {
  const ua = rawUa?.trim() ?? '';
  if (!ua) {
    return { browser: 'Browser', os: 'Unknown OS', label: 'Browser session' };
  }

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua)) browser = 'Opera';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Chrome\//i.test(ua) && !/Chromium\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';
  else if (/curl\//i.test(ua)) browser = 'curl';

  let os = 'Unknown OS';
  if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Linux/i.test(ua)) os = 'Linux';

  const label = os === 'Unknown OS' ? browser : `${browser} on ${os}`;
  return { browser, os, label };
}
