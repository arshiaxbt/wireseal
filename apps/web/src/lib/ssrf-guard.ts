// SPDX-License-Identifier: AGPL-3.0-only

const BLOCKED_HOSTNAME_SUFFIXES = [
  '.local',
  '.internal',
  '.localhost',
  '.localdomain',
  '.nip.io',
  '.sslip.io',
  '.xip.io',
  '.localtest.me',
] as const;

const BLOCKED_EXACT_HOSTNAMES = new Set([
  'localhost',
  '0.0.0.0',
  '::1',
  '::',
  'metadata.google.internal',
  '169.254.169.254',
  'nip.io',
  'sslip.io',
  'xip.io',
  'localtest.me',
]);

export function parseIpv4Octets(host: string): readonly [number, number, number, number] | null {
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4) return null;
  const octets = [Number(ipv4[1]), Number(ipv4[2]), Number(ipv4[3]), Number(ipv4[4])] as const;
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
    return null;
  }
  return octets;
}

export function isBlockedIpv4Octets(octets: readonly [number, number, number, number]): boolean {
  const [a, b, c] = octets;
  return (
    a === 0 || // 0.0.0.0/8 ("this network")
    a === 10 || // 10.0.0.0/8 (RFC 1918 private)
    a === 127 || // 127.0.0.0/8 (loopback)
    (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 (CGNAT RFC 6598)
    (a === 169 && b === 254) || // 169.254.0.0/16 (link-local / cloud metadata)
    (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12 (RFC 1918 private)
    (a === 192 && b === 0 && c === 0) || // 192.0.0.0/24 (IETF protocol assignments)
    (a === 192 && b === 0 && c === 2) || // 192.0.2.0/24 (TEST-NET-1)
    (a === 192 && b === 168) || // 192.168.0.0/16 (RFC 1918 private)
    (a === 198 && (b === 18 || b === 19)) || // 198.18.0.0/15 (benchmarking)
    (a === 198 && b === 51 && c === 100) || // 198.51.100.0/24 (TEST-NET-2)
    (a === 203 && b === 0 && c === 113) || // 203.0.113.0/24 (TEST-NET-3)
    a >= 224 // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved/broadcast
  );
}

export function isBlockedIpv4(host: string): boolean {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false;
  const octets = parseIpv4Octets(host);
  if (!octets) return true; // Malformed dotted-quad fails closed
  return isBlockedIpv4Octets(octets);
}

/**
 * Parses an IPv6 literal (with optional surrounding `[...]` and embedded dotted-quad IPv4 suffix)
 * into exactly 8 16-bit integer hextets (`0x0000..0xffff`). Returns `null` on invalid syntax.
 */
export function parseIpv6Hextets(rawHost: string): readonly number[] | null {
  let host = rawHost.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  if (!host.includes(':') || host.includes('%')) {
    return null;
  }

  // Handle embedded IPv4 dotted-quad suffix (e.g. ::ffff:127.0.0.1, ::ffff:0:127.0.0.1, 64:ff9b::169.254.169.254)
  let embeddedHextets: number[] = [];
  const lastColon = host.lastIndexOf(':');
  const tail = host.slice(lastColon + 1);
  if (tail.includes('.')) {
    const octets = parseIpv4Octets(tail);
    if (!octets) return null;
    embeddedHextets = [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
    host = host.slice(0, lastColon);
    if (host.endsWith(':')) {
      // Preserve trailing `::` (e.g., `::127.0.0.1` -> host was `:` after slicing lastColon)
      host = `${host}:`;
    }
  }

  const doubleColonParts = host.split('::');
  if (doubleColonParts.length > 2) {
    return null;
  }

  const parseSegmentList = (seg: string): number[] | null => {
    if (seg === '') return [];
    const parts = seg.split(':');
    const out: number[] = [];
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      out.push(Number.parseInt(part, 16));
    }
    return out;
  };

  if (doubleColonParts.length === 2) {
    const left = parseSegmentList(doubleColonParts[0]!);
    const right = parseSegmentList(doubleColonParts[1]!);
    if (!left || !right) return null;
    const totalPresent = left.length + right.length + embeddedHextets.length;
    if (totalPresent > 8) return null;
    // Per RFC 4291, `::` must compress at least one 16-bit group unless malformed; allowing >=0 zeros when <=8
    const zerosCount = 8 - totalPresent;
    return [...left, ...new Array<number>(zerosCount).fill(0), ...right, ...embeddedHextets];
  }

  const full = parseSegmentList(doubleColonParts[0]!);
  if (!full) return null;
  const combined = [...full, ...embeddedHextets];
  if (combined.length !== 8) return null;
  return combined;
}

/**
 * Full 8-hextet IPv6 SSRF guard blocking loopback, unspecified, IPv4-compatible, IPv4-mapped,
 * SIIT (`::ffff:0:0:0/96`), NAT64 (`64:ff9b::/96` & `64:ff9b:1::/48`), discard (`100::/64`),
 * Teredo (`2001::/32`), benchmarking (`2001:2::/48`), documentation (`2001:db8::/32`),
 * 6to4 (`2002::/16`), ULA (`fc00::/7`), link-local (`fe80::/10`), deprecated site-local
 * (`fec0::/10`), and multicast (`ff00::/8`). Malformed IPv6 literals fail closed.
 */
export function isBlockedIpv6(host: string): boolean {
  if (!host.includes(':')) return false;
  const hextets = parseIpv6Hextets(host);
  if (!hextets) return true; // Fail closed on malformed IPv6 or zone IDs

  const [h0, h1, h2, h3, h4, h5, h6, h7] = hextets as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];

  // ::/96 (covers :: unspecified, ::1 loopback, and deprecated IPv4-compatible ::a.b.c.d)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    return true;
  }
  // ::ffff:0:0/96 (IPv4-mapped IPv6 — block unconditionally to eliminate IPv4 SSRF bypasses)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) {
    return true;
  }
  // ::ffff:0:0:0/96 (RFC 2765 SIIT IPv4-translated addresses)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) {
    return true;
  }
  // 64:ff9b::/96 (RFC 6052 NAT64 well-known prefix)
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    return true;
  }
  // 64:ff9b:1::/48 (RFC 8215 NAT64 local-use prefix)
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0x0001) {
    return true;
  }
  // 100::/64 (RFC 6666 discard-only)
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) {
    return true;
  }
  // 2001::/32 (Teredo tunneling — embeds arbitrary IPv4 destinations)
  if (h0 === 0x2001 && h1 === 0x0000) {
    return true;
  }
  // 2001:2::/48 (RFC 5180 benchmarking)
  if (h0 === 0x2001 && h1 === 0x0002 && h2 === 0x0000) {
    return true;
  }
  // 2001:db8::/32 (RFC 3849 documentation)
  if (h0 === 0x2001 && h1 === 0x0db8) {
    return true;
  }
  // 2002::/16 (RFC 3056 6to4 — embeds IPv4 address in h1/h2)
  if (h0 === 0x2002) {
    return true;
  }
  // fc00::/7 (RFC 4193 Unique Local Addresses fc00:: - fdff::)
  if ((h0 & 0xfe00) === 0xfc00) {
    return true;
  }
  // fe80::/10 (RFC 4291 Link-Local Unicast fe80:: - febf::)
  if ((h0 & 0xffc0) === 0xfe80) {
    return true;
  }
  // fec0::/10 (RFC 3879 deprecated Site-Local Unicast fec0:: - feff::)
  if ((h0 & 0xffc0) === 0xfec0) {
    return true;
  }
  // ff00::/8 (Multicast)
  if ((h0 & 0xff00) === 0xff00) {
    return true;
  }

  // Silence unused var warnings while keeping explicit destructuring readable
  void h6;
  void h7;
  return false;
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

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (
    !host ||
    BLOCKED_EXACT_HOSTNAMES.has(host) ||
    BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    throw new Error('Endpoint host is blocked by SSRF policy.');
  }

  if (host.includes(':')) {
    if (isBlockedIpv6(host)) {
      throw new Error('Private, reserved, or link-local IPv6 addresses are blocked by SSRF policy.');
    }
    return parsed;
  }

  if (!host.includes('.')) {
    throw new Error('Single-label internal hostnames are blocked by SSRF policy.');
  }

  if (isBlockedIpv4(host)) {
    throw new Error('Private, reserved, or loopback IPv4 addresses are blocked by SSRF policy.');
  }

  return parsed;
}
