// SPDX-License-Identifier: Apache-2.0
/**
 * Pure zero-Zod canonical SSRF validator for outbound HTTPS URLs (webhooks, media URLs, etc.).
 *
 * Canonicalizes IPv6 literals to 8 16-bit hextets (blocking unspecified `::`, loopback `::1`,
 * link-local `fe80::/10`, ULA `fc00::/7`, deprecated site-local `fec0::/10`, multicast `ff00::/8`,
 * discard-only `100::/64`, IPv4-compatible `::/96`, IPv4-mapped `::ffff:0:0/96`,
 * SIIT IPv4-translated `::ffff:0:0:0/96`, NAT64 `64:ff9b::/96` & `64:ff9b:1::/48`,
 * 6to4 `2002::/16`, Teredo `2001:0000::/32`, and documentation `2001:db8::/32`),
 * validates canonical IPv4 octets (including `192.0.0.0/24` IETF protocol assignments,
 * RFC1918, loopback, link-local/IMDS, CGNAT, TEST-NETs, benchmark, multicast/reserved,
 * plus non-canonical integer/hex/octal IPv4 forms), and blocks single-label hostnames
 * (`!host.includes('.')`) as well as `.local`, `.internal`, `.localhost`, `.nip.io`, and `.sslip.io`.
 */

const HEXTET_HEX_REGEX = /^[0-9a-f]{1,4}$/i;
const CANONICAL_DECIMAL_OCTET_REGEX = /^(?:0|[1-9]\d{0,2})$/;
const NUMERIC_OR_SHORTHAND_IPV4_HOST_REGEX =
  /^(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+))*$/i;

export type Ipv4Octets = readonly [number, number, number, number];
export type Ipv6Hextets = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

/**
 * Parses a strict canonical dotted-decimal IPv4 address (`a.b.c.d` with no leading zeros).
 * Returns `null` if `raw` is not a canonical 4-octet decimal IPv4 literal.
 */
export function parseCanonicalIpv4Octets(raw: string): Ipv4Octets | null {
  const parts = raw.split('.');
  if (parts.length !== 4) return null;

  const octets: number[] = [];
  for (const part of parts) {
    if (!CANONICAL_DECIMAL_OCTET_REGEX.test(part)) {
      return null;
    }
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) {
      return null;
    }
    octets.push(n);
  }

  return [octets[0]!, octets[1]!, octets[2]!, octets[3]!];
}

/**
 * Returns `true` when an IPv4 4-octet tuple falls in any private, loopback, link-local,
 * cloud metadata, CGNAT, IETF protocol assignment (`192.0.0.0/24`), documentation,
 * benchmark, 6to4 relay, multicast, or reserved address block.
 */
export function isPrivateOrReservedIpv4Octets(octets: Ipv4Octets): boolean {
  const [a, b, c] = octets;

  if (a === 0) return true; // 0.0.0.0/8 ("this" network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT RFC6598)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud IMDS)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol assignments RFC6890)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 (deprecated 6to4 relay anycast)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking RFC2544)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved & 255.255.255.255

  return false;
}

/**
 * Canonicalizes any valid RFC 4291 / RFC 5952 IPv6 literal (with or without `[...]` brackets,
 * `::` zero compression, leading zeros, or embedded dotted-quad IPv4 suffix) into 8 16-bit hextets.
 * Returns `null` if `rawHost` is not a valid IPv6 literal (including any `%zone` index).
 */
export function parseCanonicalIpv6Hextets(rawHost: string): Ipv6Hextets | null {
  const unbracketed = rawHost.trim().replace(/^\[|\]$/g, '');
  if (!unbracketed || !unbracketed.includes(':') || unbracketed.includes('%')) {
    return null;
  }

  let normalized = unbracketed.toLowerCase();

  // Handle trailing dotted-quad IPv4 (e.g. ::ffff:127.0.0.1, ::ffff:0:127.0.0.1, 64:ff9b::10.0.0.1)
  const lastColonIdx = normalized.lastIndexOf(':');
  const trailingSegment = normalized.slice(lastColonIdx + 1);
  if (trailingSegment.includes('.')) {
    const v4 = parseCanonicalIpv4Octets(trailingSegment);
    if (!v4) return null;
    const hiHex = (((v4[0] << 8) | v4[1]) >>> 0).toString(16);
    const loHex = (((v4[2] << 8) | v4[3]) >>> 0).toString(16);
    normalized = `${normalized.slice(0, lastColonIdx + 1)}${hiHex}:${loHex}`;
  }

  const doubleColonParts = normalized.split('::');
  if (doubleColonParts.length > 2) {
    return null;
  }

  let groups: string[];
  if (doubleColonParts.length === 2) {
    const leftRaw = doubleColonParts[0]!;
    const rightRaw = doubleColonParts[1]!;
    const leftGroups = leftRaw === '' ? [] : leftRaw.split(':');
    const rightGroups = rightRaw === '' ? [] : rightRaw.split(':');
    const missingGroups = 8 - (leftGroups.length + rightGroups.length);
    if (missingGroups < 1) {
      return null;
    }
    groups = [
      ...leftGroups,
      ...Array.from({ length: missingGroups }, () => '0'),
      ...rightGroups,
    ];
  } else {
    groups = normalized.split(':');
    if (groups.length !== 8) {
      return null;
    }
  }

  if (groups.length !== 8) {
    return null;
  }

  const hextets: number[] = [];
  for (const group of groups) {
    if (!HEXTET_HEX_REGEX.test(group)) {
      return null;
    }
    const val = Number.parseInt(group, 16);
    if (!Number.isInteger(val) || val < 0 || val > 0xffff) {
      return null;
    }
    hextets.push(val);
  }

  return [
    hextets[0]!,
    hextets[1]!,
    hextets[2]!,
    hextets[3]!,
    hextets[4]!,
    hextets[5]!,
    hextets[6]!,
    hextets[7]!,
  ];
}

/**
 * Returns `true` when an 8-hextet IPv6 address falls in any blocked non-global or
 * IPv4-transition prefix:
 * - Unspecified `::/128`, Loopback `::1/128`, IPv4-compatible `::/96`
 * - IPv4-mapped `::ffff:0:0/96`
 * - SIIT IPv4-translated `::ffff:0:0:0/96`
 * - NAT64 well-known `64:ff9b::/96` and local-use `64:ff9b:1::/48`
 * - Discard-only `100::/64`
 * - Teredo `2001:0000::/32`, Benchmarking `2001:2::/48`, Documentation `2001:db8::/32`
 * - 6to4 `2002::/16`
 * - Unique Local (ULA) `fc00::/7`
 * - Link-Local `fe80::/10`
 * - Deprecated Site-Local `fec0::/10`
 * - Multicast `ff00::/8`
 */
export function isPrivateOrReservedIpv6Hextets(h: Ipv6Hextets): boolean {
  const [h0, h1, h2, h3, h4, h5] = h;

  // ::/96 covers unspecified (::), loopback (::1), and deprecated IPv4-compatible (::w.x.y.z)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    return true;
  }
  // IPv4-mapped ::ffff:0:0/96
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) {
    return true;
  }
  // SIIT IPv4-translated ::ffff:0:0:0/96
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) {
    return true;
  }
  // NAT64 well-known 64:ff9b::/96
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    return true;
  }
  // NAT64 local-use 64:ff9b:1::/48 (RFC 8215)
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0x0001) {
    return true;
  }
  // Discard-only 100::/64 (RFC 6666)
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) {
    return true;
  }
  // Teredo 2001:0000::/32, Benchmarking 2001:2::/48, Documentation 2001:db8::/32
  if (h0 === 0x2001 && (h1 === 0x0000 || (h1 === 0x0002 && h2 === 0x0000) || h1 === 0x0db8)) {
    return true;
  }
  // 6to4 2002::/16
  if (h0 === 0x2002) {
    return true;
  }
  // Unique Local (ULA) fc00::/7
  if ((h0 & 0xfe00) === 0xfc00) {
    return true;
  }
  // Link-Local fe80::/10
  if ((h0 & 0xffc0) === 0xfe80) {
    return true;
  }
  // Deprecated Site-Local fec0::/10
  if ((h0 & 0xffc0) === 0xfec0) {
    return true;
  }
  // Multicast ff00::/8
  if ((h0 & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

export interface SsrfHostValidationResult {
  readonly safe: boolean;
  readonly normalizedHost: string;
  readonly reason?: 'empty' | 'ipv6' | 'ipv4' | 'hostname';
}

/**
 * Validates a URL `hostname` (with or without brackets / trailing dots) against
 * Wireseal's canonical IPv6, IPv4, single-label, and wildcard-DNS SSRF policy.
 */
export function validateSsrfHostname(rawHostname: string): SsrfHostValidationResult {
  const unbracketed = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const host = unbracketed.replace(/\.+$/, '');

  if (!host || host.includes('%')) {
    return { safe: false, normalizedHost: host, reason: 'empty' };
  }

  // 1. IPv6 literal (any hostname containing ':')
  if (host.includes(':')) {
    const hextets = parseCanonicalIpv6Hextets(host);
    if (!hextets || isPrivateOrReservedIpv6Hextets(hextets)) {
      return { safe: false, normalizedHost: host, reason: 'ipv6' };
    }
    return { safe: true, normalizedHost: host };
  }

  // 2. Canonical or non-canonical numeric IPv4 literal
  const canonicalV4 = parseCanonicalIpv4Octets(host);
  if (canonicalV4) {
    if (isPrivateOrReservedIpv4Octets(canonicalV4)) {
      return { safe: false, normalizedHost: host, reason: 'ipv4' };
    }
    return { safe: true, normalizedHost: host };
  }
  if (NUMERIC_OR_SHORTHAND_IPV4_HOST_REGEX.test(host)) {
    // Non-canonical octal / hex / integer / <4-part IPv4 forms (e.g. 2130706433, 127.1, 0177.0.0.1)
    return { safe: false, normalizedHost: host, reason: 'ipv4' };
  }

  // 3. Single-label hostnames & internal / wildcard-rebinding domains
  if (
    !host.includes('.') ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa') ||
    host === 'nip.io' ||
    host.endsWith('.nip.io') ||
    host === 'sslip.io' ||
    host.endsWith('.sslip.io') ||
    host === 'xip.io' ||
    host.endsWith('.xip.io')
  ) {
    return { safe: false, normalizedHost: host, reason: 'hostname' };
  }

  return { safe: true, normalizedHost: host };
}

/**
 * Convenience predicate returning `true` when `rawHostname` is blocked by SSRF policy.
 */
export function isBlockedSsrfHostname(rawHostname: string): boolean {
  return !validateSsrfHostname(rawHostname).safe;
}
