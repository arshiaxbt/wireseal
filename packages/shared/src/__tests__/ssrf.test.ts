// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HEADER_WIRESEAL_WEB_CITATIONS,
  isBlockedSsrfHostname,
  isPrivateOrReservedIpv4Octets,
  isPrivateOrReservedIpv6Hextets,
  parseCanonicalIpv4Octets,
  parseCanonicalIpv6Hextets,
  validateSsrfHostname,
  WIRESEAL_HEADERS,
  WiresealReceiptPayloadSchema,
} from '../index.js';

describe('Canonical SSRF Validator (F-08) & Receipt ModelRequested 512 Limit (F-14)', () => {
  it('remains pure zero-Zod in ssrf.ts and exports X-Wireseal-Web-Citations', () => {
    const ssrfSrc = readFileSync(resolve(import.meta.dirname, '../ssrf.ts'), 'utf8');
    expect(ssrfSrc).not.toMatch(/from\s+['"]zod['"]/);
    expect(WIRESEAL_HEADERS.WEB_CITATIONS).toBe('X-Wireseal-Web-Citations');
    expect(HEADER_WIRESEAL_WEB_CITATIONS).toBe('X-Wireseal-Web-Citations');
  });

  it('canonicalizes IPv6 to 8 hextets and blocks loopback, link-local, ULA, site-local fec0::/10, IPv4-mapped, SIIT, and NAT64', () => {
    expect(parseCanonicalIpv6Hextets('::1')).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(parseCanonicalIpv6Hextets('[0:0:0:0:0:ffff:127.0.0.1]')).toEqual([
      0,
      0,
      0,
      0,
      0,
      0xffff,
      0x7f00,
      0x0001,
    ]);
    expect(parseCanonicalIpv6Hextets('::ffff:0:10.0.0.1')).toEqual([
      0,
      0,
      0,
      0,
      0xffff,
      0,
      0x0a00,
      0x0001,
    ]);
    expect(parseCanonicalIpv6Hextets('0064:ff9b::169.254.169.254')).toEqual([
      0x0064,
      0xff9b,
      0,
      0,
      0,
      0,
      0xa9fe,
      0xa9fe,
    ]);

    const blockedIpv6 = [
      '::',
      '::1',
      '0:0:0:0:0:0:0:1',
      '::127.0.0.1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:0001',
      '0:0:0:0:0:ffff:8.8.8.8', // entire ::ffff:0:0/96 IPv4-mapped prefix blocked
      '::ffff:0:127.0.0.1', // SIIT ::ffff:0:0/96
      '::ffff:0:0a00:0001', // SIIT hex form
      '64:ff9b::127.0.0.1', // NAT64 well-known 64:ff9b::/96
      '0064:ff9b:0000:0000:0000:0000:0808:0808',
      '64:ff9b:1::1', // NAT64 local-use 64:ff9b:1::/48
      'fe80::1', // link-local fe80::/10
      'febf::1', // link-local upper bound
      'fec0::1', // deprecated site-local fec0::/10
      'feff::ffff', // deprecated site-local upper bound
      'fc00::1', // ULA fc00::/7
      'fd12:3456:789a::1', // ULA
      'ff02::1', // multicast
      '100::1', // discard-only 100::/64
      '2001::1', // Teredo 2001:0000::/32
      '2001:db8::1', // Documentation
      '2002:7f00:0001::1', // 6to4
      'fe80::1%eth0', // zone index rejected
      '1::2::3', // malformed double :: rejected fail-closed
    ];
    for (const addr of blockedIpv6) {
      expect(isBlockedSsrfHostname(addr)).toBe(true);
      expect(isBlockedSsrfHostname(`[${addr}]`)).toBe(true);
    }

    // Public global unicast IPv6 is allowed
    const cfDns = parseCanonicalIpv6Hextets('2606:4700:4700::1111');
    expect(cfDns).not.toBeNull();
    expect(isPrivateOrReservedIpv6Hextets(cfDns!)).toBe(false);
    expect(validateSsrfHostname('[2606:4700:4700::1111]').safe).toBe(true);
  });

  it('blocks private/reserved IPv4 (including 192.0.0.0/24), shorthand/octal/hex IPv4, single-label hosts, and wildcard DNS rebinding domains', () => {
    expect(parseCanonicalIpv4Octets('192.0.0.1')).toEqual([192, 0, 0, 1]);
    expect(isPrivateOrReservedIpv4Octets([192, 0, 0, 1])).toBe(true);
    expect(isPrivateOrReservedIpv4Octets([192, 0, 1, 1])).toBe(false);

    const blockedHosts = [
      '0.0.0.0',
      '10.0.0.1',
      '100.64.0.1',
      '127.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.255',
      '192.0.0.0',
      '192.0.0.1',
      '192.0.0.255',
      '192.0.2.1',
      '192.88.99.1',
      '192.168.1.1',
      '198.18.0.1',
      '198.19.255.255',
      '198.51.100.1',
      '203.0.113.1',
      '224.0.0.1',
      '240.0.0.1',
      '255.255.255.255',
      '2130706433', // single-integer 127.0.0.1
      '0x7f000001', // hex IPv4
      '127.1', // 2-part shorthand IPv4
      '0177.0.0.1', // octal leading-zero IPv4
      'localhost',
      'localhost.',
      'api.localhost',
      'redis', // single-label internal service
      'internal-metadata-svc', // single-label
      'printer.local',
      'service.internal',
      'metadata.google.internal.',
      '127.0.0.1.nip.io',
      'nip.io',
      '169-254-169-254.sslip.io',
      'sslip.io',
      '10.0.0.1.xip.io',
    ];
    for (const h of blockedHosts) {
      expect(isBlockedSsrfHostname(h)).toBe(true);
    }

    // Legitimate public IPv4 & multi-label domains are allowed
    expect(isBlockedSsrfHostname('8.8.8.8')).toBe(false);
    expect(isBlockedSsrfHostname('192.0.1.1')).toBe(false);
    expect(isBlockedSsrfHostname('hooks.slack.com')).toBe(false);
    expect(isBlockedSsrfHostname('cdn.wireseal.dev')).toBe(false);
  });

  it('allows up to 512-char inline failover chains in WiresealReceiptPayloadSchema.modelRequested (F-14)', () => {
    const longChain = [
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'nvidia/nemotron-3.5-super-vl:free',
      'nvidia/nemotron-3.5-lightning:free',
      'thinkingmachines/inkling-2-small',
      'deepseek/deepseek-v4.1-flash-1214',
      'cohere/command-a-plus-05-2026',
      'google/gemma-4-26b-a4b-it:free:zdr:redact:compact:never-stop',
    ].join(',');
    expect(longChain.length).toBeGreaterThan(200);
    expect(longChain.length).toBeLessThanOrEqual(512);

    const basePayload = {
      version: '1' as const,
      receiptId: 'rcpt_1234567890abcdef1234',
      issuedAt: '2026-12-25T00:00:00.000Z',
      keyId: 'wireseal-test-v1',
      modelRequested: longChain,
      modelServed: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      upstreamProvider: 'openrouter' as const,
      upstreamRequestId: 'req_123',
      proofTier: 'T1-Audited' as const,
      quotaSource: 'oauth-openrouter' as const,
      stream: false,
      requestSha256: 'a'.repeat(64),
      responseSha256: 'b'.repeat(64),
      promptTokens: 10,
      completionTokens: 5,
      ttftMs: 50,
      latencyMs: 100,
    };
    expect(WiresealReceiptPayloadSchema.safeParse(basePayload).success).toBe(true);
    expect(
      WiresealReceiptPayloadSchema.safeParse({
        ...basePayload,
        modelRequested: 'x'.repeat(513),
      }).success,
    ).toBe(false);
  });
});
