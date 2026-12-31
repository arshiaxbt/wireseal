// SPDX-License-Identifier: AGPL-3.0-only
import {
  isBlockedSsrfHostname,
  isPrivateOrReservedIpv4Octets,
  parseCanonicalIpv4Octets,
  parseCanonicalIpv6Hextets,
  validateSsrfHostname,
  type SsrfHostValidationResult,
} from '@wireseal/shared';

const EXTRA_BLOCKED_HOSTNAME_SUFFIXES = [
  '.localdomain',
  '.localtest.me',
  '.home.arpa',
] as const;

const EXTRA_BLOCKED_EXACT_HOSTNAMES = new Set([
  'localdomain',
  'localtest.me',
  'home.arpa',
]);

const NUMERIC_OR_SHORTHAND_IPV4_RE =
  /^(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+))*$/i;

function parseIpv4Octets(host: string): readonly [number, number, number, number] | null {
  return parseCanonicalIpv4Octets(host);
}

function isBlockedIpv4Octets(octets: readonly [number, number, number, number]): boolean {
  return isPrivateOrReservedIpv4Octets(octets);
}

/** @internal IPv4 classification helper for conformance tests. */
export function isBlockedIpv4(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/\.+$/, '');
  if (!NUMERIC_OR_SHORTHAND_IPV4_RE.test(normalized)) return false;
  return isBlockedSsrfHostname(normalized);
}

/**
 * Parses an IPv6 literal (with optional surrounding `[...]` and embedded dotted-quad IPv4 suffix)
 * into exactly 8 16-bit integer hextets (`0x0000..0xffff`). Returns `null` on invalid syntax or
 * `%zone` identifiers.
 * @internal Parser exposed for address conformance tests.
 */
export function parseIpv6Hextets(rawHost: string): readonly number[] | null {
  return parseCanonicalIpv6Hextets(rawHost);
}

/**
 * Canonical 8-hextet IPv6 SSRF guard delegating to `@wireseal/shared`'s `isBlockedSsrfHostname`
 * (blocking loopback, unspecified, IPv4-compatible, IPv4-mapped, SIIT `::ffff:0:0:0/96`,
 * NAT64 `64:ff9b::/96` & `64:ff9b:1::/48`, discard `100::/64`, Teredo `2001::/32`,
 * benchmarking `2001:2::/48`, documentation `2001:db8::/32`, 6to4 `2002::/16`,
 * ULA `fc00::/7`, link-local `fe80::/10`, deprecated site-local `fec0::/10`,
 * multicast `ff00::/8`, and failing closed on malformed literals or `%zone` identifiers).
 * @internal IPv6 classification helper for conformance tests.
 */
export function isBlockedIpv6(host: string): boolean {
  if (!host.includes(':')) return false;
  return isBlockedSsrfHostname(host);
}

/**
 * Validates a hostname against Wireseal's canonical `@wireseal/shared` SSRF policy plus
 * web-specific local/rebinding suffixes (`.localdomain`, `.localtest.me`, `.home.arpa`).
 */
export function validateWebSsrfHostname(rawHostname: string): SsrfHostValidationResult {
  const canonical = validateSsrfHostname(rawHostname);
  if (!canonical.safe) {
    return canonical;
  }
  const host = canonical.normalizedHost;
  if (
    EXTRA_BLOCKED_EXACT_HOSTNAMES.has(host) ||
    EXTRA_BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    return { safe: false, normalizedHost: host, reason: 'hostname' };
  }
  return canonical;
}

export function isBlockedWebSsrfHostname(rawHostname: string): boolean {
  return !validateWebSsrfHostname(rawHostname).safe;
}

export function assertSafeHttpsWebhookUrl(
  rawUrl: string,
  options?: { readonly allowUsername?: boolean },
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Endpoint must be a valid HTTPS URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Endpoint must use https://.');
  }
  if (parsed.password) {
    throw new Error('Endpoint URL must not embed credentials.');
  }
  if (parsed.username && !options?.allowUsername) {
    throw new Error('Endpoint URL must not embed credentials.');
  }

  const verdict = validateWebSsrfHostname(parsed.hostname);
  if (!verdict.safe) {
    if (verdict.reason === 'ipv6') {
      throw new Error('Private, reserved, or link-local IPv6 addresses are blocked by SSRF policy.');
    }
    if (verdict.reason === 'ipv4') {
      throw new Error('Private, reserved, or loopback IPv4 addresses are blocked by SSRF policy.');
    }
    throw new Error('Endpoint host is blocked by SSRF policy.');
  }

  return parsed;
}
