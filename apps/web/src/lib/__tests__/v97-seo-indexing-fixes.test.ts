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
});
