// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const WEB_ROOT = path.resolve(import.meta.dirname, '../../..');

describe('V97 GSC & Bing Webmaster SEO indexing fixes', () => {
  it('stamps <html lang>, dir, and <meta http-equiv="content-language"> for Bing & Google i18n and caches robots/sitemap', async () => {
    const wrapperScriptPath = path.join(WEB_ROOT, 'scripts', 'wrap-open-next-edge-cache.mjs');
    const source = await fs.readFile(wrapperScriptPath, 'utf8');
    expect(source).toContain('http-equiv="content-language"');
    expect(source).toContain('"/robots.txt"');
    expect(source).toContain('"/sitemap.xml"');
    expect(source).toContain('https://us.i.posthog.com');
    expect(source).toContain('https://eu.i.posthog.com');

    const mod = (await import(pathToFileURL(wrapperScriptPath).href)) as {
      buildWrapperSource: (v: string, paths: string[]) => string;
    };
    const built = mod.buildWrapperSource('test-v97', ['/fa']);
    expect(built).toContain('el.setAttribute("lang", routeLocale)');
    expect(built).toContain('el.setAttribute("dir", routeDir)');
    expect(built).toContain('http-equiv="content-language"');
  });

  it('redirects /playground, /providers/inferaft, and retired /models/openai/gpt-6.2-astra permanently (301) and avoids global /api/ links in layout.tsx', async () => {
    const nextConfigSrc = await fs.readFile(path.join(WEB_ROOT, 'next.config.ts'), 'utf8');
    expect(nextConfigSrc).toContain("source: '/playground'");
    expect(nextConfigSrc).toContain("destination: '/chat'");
    expect(nextConfigSrc).toContain("source: '/models/openai/gpt-6.2-astra'");
    expect(nextConfigSrc).toContain("destination: '/models'");
    expect(nextConfigSrc).toContain("source: '/providers/inferaft'");
    expect(nextConfigSrc).toContain("destination: '/providers'");

    const layoutSrc = await fs.readFile(path.join(WEB_ROOT, 'src/app/layout.tsx'), 'utf8');
    expect(layoutSrc).not.toContain('href="/api/incidents?format=rss"');
  });

  it('adds X-Robots-Tag: noindex, nofollow on /api/* (excluding /api/og/*) and /oauth/*, allows linked read-only subpaths in robots.txt, and serves valid funding.json', async () => {
    const nextConfigMod = (await import(pathToFileURL(path.join(WEB_ROOT, 'next.config.ts')).href)) as {
      default: { headers?: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>> };
    };
    const headerRules = await nextConfigMod.default.headers!();
    const apiNoIndex = headerRules.find((r) => r.source === '/api/:path((?!og(?:/|$)).*)');
    expect(apiNoIndex?.headers).toContainEqual({ key: 'X-Robots-Tag', value: 'noindex, nofollow' });
    const oauthWildcard = headerRules.find((r) => r.source === '/oauth/:path*');
    expect(oauthWildcard?.headers).toContainEqual({ key: 'X-Robots-Tag', value: 'noindex, nofollow' });
    const oauthAuthorize = headerRules.find((r) => r.source === '/oauth/authorize');
    expect(oauthAuthorize?.headers).toContainEqual({ key: 'X-Robots-Tag', value: 'noindex, nofollow' });
    const staticFileRule = headerRules.find((r) => r.source.includes('funding\\.json'));
    expect(staticFileRule?.headers).toContainEqual({
      key: 'Cross-Origin-Resource-Policy',
      value: 'cross-origin',
    });

    const robotsSrc = await fs.readFile(path.join(WEB_ROOT, 'src/app/robots.txt/route.ts'), 'utf8');
    for (const allowPath of [
      '/api/og/',
      '/api/status',
      '/api/incidents',
      '/api/jwks',
      '/api/badge/',
      '/oauth/kilo-client.json',
      '/oauth/authorize',
    ]) {
      expect(robotsSrc).toContain(`'${allowPath}'`);
    }

    const wrapperScriptPath = path.join(WEB_ROOT, 'scripts', 'wrap-open-next-edge-cache.mjs');
    const mod = (await import(pathToFileURL(wrapperScriptPath).href)) as {
      ensureHtmlAgentAndSecurityHeaders: (headers: Headers, pathname: string, status?: number) => void;
    };
    const oauthHeaders = new Headers({ 'Content-Type': 'text/html; charset=utf-8' });
    mod.ensureHtmlAgentAndSecurityHeaders(oauthHeaders, '/oauth/authorize', 200);
    expect(oauthHeaders.get('link') ?? '').not.toContain('/oauth/authorize.md');

    const keysHeaders = new Headers({ 'Content-Type': 'text/html; charset=utf-8' });
    mod.ensureHtmlAgentAndSecurityHeaders(keysHeaders, '/keys', 200);
    expect(keysHeaders.get('link') ?? '').not.toContain('/keys.md');

    const errHeaders = new Headers({ 'Content-Type': 'text/html; charset=utf-8' });
    mod.ensureHtmlAgentAndSecurityHeaders(errHeaders, '/models', 404);
    expect(errHeaders.get('link')).toBeNull();

    const okHeaders = new Headers({ 'Content-Type': 'text/html; charset=utf-8' });
    mod.ensureHtmlAgentAndSecurityHeaders(okHeaders, '/models', 200);
    expect(okHeaders.get('link') ?? '').toContain('</models.md>; rel="alternate"; type="text/markdown"');

    const fundingRaw = await fs.readFile(path.join(WEB_ROOT, 'public/funding.json'), 'utf8');
    const funding = JSON.parse(fundingRaw) as {
      version: string;
      entity: { type: string; role: string; email: string; webpageUrl: { url: string } };
      projects: Array<{ guid: string; licenses: string[]; repositoryUrl: { url: string; wellKnown: string } }>;
      funding: { channels: Array<{ guid: string }>; plans: Array<{ guid: string; channels: string[] }> };
    };
    expect(funding.version).toBe('v1.0.0');
    expect(funding.entity).toMatchObject({
      type: 'individual',
      role: 'maintainer',
      email: 'support@wireseal.dev',
      webpageUrl: { url: 'https://wireseal.dev' },
    });
    expect(funding.projects[0]?.guid).toBe('wireseal');
    expect(funding.projects[0]?.licenses).toEqual(['spdx:AGPL-3.0-only', 'spdx:Apache-2.0']);
    expect(funding.projects[0]?.repositoryUrl.wellKnown).toMatch(/\/\.well-known\/funding-manifest-urls$/);
    const channelIds = new Set(funding.funding.channels.map((c) => c.guid));
    expect(channelIds.size).toBeGreaterThanOrEqual(2);
    for (const plan of funding.funding.plans) {
      for (const ch of plan.channels) {
        expect(channelIds.has(ch)).toBe(true);
      }
    }

    const publicHeaders = await fs.readFile(path.join(WEB_ROOT, 'public/_headers'), 'utf8');
    const fundingBlock = publicHeaders.split('/funding.json')[1]?.split('\n\n')[0] ?? '';
    expect(fundingBlock).toContain('X-Robots-Tag: noindex, follow');
    expect(fundingBlock).toContain('Access-Control-Allow-Origin: *');
  });
});
