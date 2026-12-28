// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildReceiptBadgeMarkdown,
  buildReceiptPermalinkMetadata,
  buildReceiptPermalinkUrl,
  buildTrustBadgeMarkdown,
  escapeSvgXml,
  isAllowedBadgeSlug,
  isValidReceiptPermalinkId,
  renderTrustBadgeSvg,
  TRUST_BADGE_CSP,
} from '@/lib/trust-badges';
import { GET as getBadge, HEAD as headBadge, OPTIONS as optionsBadge } from '@/app/api/badge/[slug]/route';

const WEB_ROOT = resolve(import.meta.dirname, '../../..');

describe('v99 public receipt permalinks & embeddable SVG trust badges', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('SVG badge allowlist, headers & XML safety', () => {
    it('serves zdr.svg and verified.svg with mandatory security headers and valid XML', async () => {
      const zdrRes = await getBadge(new Request('https://wireseal.dev/api/badge/zdr.svg'), {
        params: Promise.resolve({ slug: 'zdr.svg' }),
      });
      expect(zdrRes.status).toBe(200);
      expect(zdrRes.headers.get('content-type')).toBe('image/svg+xml; charset=utf-8');
      expect(zdrRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(zdrRes.headers.get('content-security-policy')).toBe(TRUST_BADGE_CSP);
      expect(zdrRes.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300');
      expect(zdrRes.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
      const zdrSvg = await zdrRes.text();
      expect(zdrSvg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
      expect(zdrSvg).toContain('</svg>');
      expect(zdrSvg).toContain(':zdr fail-closed · Ed25519');
      expect(zdrSvg).not.toContain('<script');

      const verifiedRes = await getBadge(
        new Request('https://wireseal.dev/api/badge/verified.svg'),
        { params: Promise.resolve({ slug: 'verified.svg' }) },
      );
      expect(verifiedRes.status).toBe(200);
      const verifiedSvg = await verifiedRes.text();
      expect(verifiedSvg).toContain('Ed25519 · C2SP Merkle');
    });

    it('returns live status.svg with redirect: manual and graceful degraded/unavailable fallbacks', async () => {
      const fetchOk = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
      vi.stubGlobal('fetch', fetchOk);

      const okRes = await getBadge(new Request('https://wireseal.dev/api/badge/status.svg'), {
        params: Promise.resolve({ slug: 'status.svg' }),
      });
      expect(okRes.status).toBe(200);
      expect(await okRes.text()).toContain('operational · Ed25519');
      expect(fetchOk).toHaveBeenCalledWith(
        expect.stringMatching(/\/health$/),
        expect.objectContaining({ redirect: 'manual' }),
      );

      const fetchRedirect = vi.fn().mockResolvedValue(new Response(null, { status: 302 }));
      vi.stubGlobal('fetch', fetchRedirect);
      const redirRes = await getBadge(new Request('https://wireseal.dev/api/badge/status.svg'), {
        params: Promise.resolve({ slug: 'status.svg' }),
      });
      expect(redirRes.status).toBe(200);
      expect(await redirRes.text()).toContain('degraded');

      const fetchFail = vi.fn().mockRejectedValue(new Error('timeout'));
      vi.stubGlobal('fetch', fetchFail);
      const downRes = await getBadge(new Request('https://wireseal.dev/api/badge/status.svg'), {
        params: Promise.resolve({ slug: 'status.svg' }),
      });
      expect(downRes.status).toBe(200);
      expect(await downRes.text()).toContain('status unavailable');
    });

    it('rejects unknown or hostile slugs with 404 without echoing input', async () => {
      const hostile = '<script>alert(1)</script>.svg';
      expect(isAllowedBadgeSlug(hostile)).toBe(false);
      expect(isAllowedBadgeSlug('unknown.svg')).toBe(false);

      const res = await getBadge(new Request('https://wireseal.dev/api/badge/unknown.svg'), {
        params: Promise.resolve({ slug: hostile }),
      });
      expect(res.status).toBe(404);
      const body = await res.text();
      expect(body).not.toContain('<script');
      expect(body).not.toContain('alert(1)');

      const headOk = await headBadge(new Request('https://wireseal.dev/api/badge/zdr.svg'), {
        params: Promise.resolve({ slug: 'zdr.svg' }),
      });
      expect(headOk.status).toBe(200);
      expect(headOk.headers.get('content-type')).toBe('image/svg+xml; charset=utf-8');

      const headMiss = await headBadge(new Request('https://wireseal.dev/api/badge/bad.svg'), {
        params: Promise.resolve({ slug: 'bad.svg' }),
      });
      expect(headMiss.status).toBe(404);
      expect(optionsBadge().status).toBe(204);
    });

    it('escapes XML metacharacters and sanitizes color in renderTrustBadgeSvg', () => {
      expect(escapeSvgXml(`<a & "b" 'c'>`)).toBe('&lt;a &amp; &quot;b&quot; &#39;c&#39;&gt;');
      const svg = renderTrustBadgeSvg({
        label: 'A<B>',
        message: 'x"y',
        color: 'url(#evil)',
      });
      expect(svg).toContain('A&lt;B&gt;');
      expect(svg).toContain('x&quot;y');
      expect(svg).toContain('fill="#52525b"');
      expect(svg).not.toContain('url(#evil)');
    });

    it('configures /api/badge/:path* CSP override in next.config.ts after /api/:path*', () => {
      const cfg = readFileSync(resolve(WEB_ROOT, 'next.config.ts'), 'utf8');
      const apiIdx = cfg.indexOf("source: '/api/:path*'");
      const badgeIdx = cfg.indexOf("source: '/api/badge/:path*'");
      expect(apiIdx).toBeGreaterThan(-1);
      expect(badgeIdx).toBeGreaterThan(apiIdx);
      expect(cfg).toContain("default-src 'none'; style-src 'unsafe-inline'");
    });
  });

  describe('receipt permalink metadata & helpers', () => {
    it('validates receipt IDs and emits noindex metadata on English and localized permalinks', () => {
      expect(isValidReceiptPermalinkId('rcpt_01JWG8K4Q9abcdef')).toBe(true);
      expect(isValidReceiptPermalinkId('rcpt_test')).toBe(false);
      expect(isValidReceiptPermalinkId('rcpt_test_1234')).toBe(true);
      expect(isValidReceiptPermalinkId('../etc/passwd')).toBe(false);
      expect(isValidReceiptPermalinkId('rcpt_<script>')).toBe(false);

      const enMeta = buildReceiptPermalinkMetadata('rcpt_01JWG8K4Q9abcdef', 'en');
      expect(enMeta.robots).toEqual({ index: false, follow: true });
      expect(enMeta.alternates?.canonical).toBe('/verify/rcpt_01JWG8K4Q9abcdef');

      const faMeta = buildReceiptPermalinkMetadata('rcpt_01JWG8K4Q9abcdef', 'fa');
      expect(faMeta.robots).toEqual({ index: false, follow: true });
      expect(faMeta.alternates?.canonical).toBe('/fa/verify/rcpt_01JWG8K4Q9abcdef');

      const invalidMeta = buildReceiptPermalinkMetadata('bad-id', 'en');
      expect(invalidMeta.robots).toEqual({ index: false, follow: true });
      expect(invalidMeta.alternates?.canonical).toBe('/verify');
    });

    it('builds shareable permalinks and Markdown badges', () => {
      expect(buildReceiptPermalinkUrl('rcpt_01JWG8K4Q9abcdef', 'en', 'https://wireseal.dev')).toBe(
        'https://wireseal.dev/verify/rcpt_01JWG8K4Q9abcdef',
      );
      expect(buildReceiptPermalinkUrl('rcpt_01JWG8K4Q9abcdef', 'fa', 'https://wireseal.dev')).toBe(
        'https://wireseal.dev/fa/verify/rcpt_01JWG8K4Q9abcdef',
      );
      expect(buildReceiptBadgeMarkdown('rcpt_01JWG8K4Q9abcdef', 'https://wireseal.dev')).toBe(
        '[![Wireseal Verified](https://wireseal.dev/api/badge/verified.svg)](https://wireseal.dev/verify/rcpt_01JWG8K4Q9abcdef)',
      );
      expect(buildTrustBadgeMarkdown('zdr.svg', 'https://wireseal.dev')).toBe(
        '[![Wireseal :zdr fail-closed Ed25519](https://wireseal.dev/api/badge/zdr.svg)](https://wireseal.dev/verify)',
      );
    });
  });
});
