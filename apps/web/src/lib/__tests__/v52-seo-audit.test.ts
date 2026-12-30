// SPDX-License-Identifier: AGPL-3.0-only
import HomePage from '@/app/page';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_MODELS, PROVIDER_LIST, PROVIDER_METADATA } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import type { WiresealCloudflareEnv } from '../runtime-env';

const { mockGetCloudflareEnv, mockNextHeadersState } = vi.hoisted(() => ({
  mockGetCloudflareEnv: vi.fn<() => Promise<WiresealCloudflareEnv | null>>(async () => null),
  mockNextHeadersState: { current: new Headers() },
}));

vi.mock('next/headers', () => ({
  headers: async () => mockNextHeadersState.current,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

vi.mock('../runtime-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../runtime-env')>();
  return {
    ...actual,
    getCloudflareEnv: () => mockGetCloudflareEnv(),
  };
});

import sitemap from '@/app/sitemap';
import GuidesIndexPage from '@/app/guides/page';
import { ALL_COMPARE_PAGES } from '@/app/compare/compare-catalog';
import { ALL_GUIDE_PAGES, getAllGuidePageBySlug } from '@/app/guides/guides-catalog';
import { MODEL_FAMILY_HUBS } from '@/app/free/family-catalog';
import { MULTIMODAL_HUB_LIST } from '@/app/free/modality-hub';
import { buildProviderMetaDescription, getProviderModels } from '@/lib/seo-providers';
import { GET as getRobotsTxt } from '@/app/robots.txt/route';
import { GET as getOpenApi } from '@/app/openapi.json/route';
import { GET as getLlmsTxt } from '@/app/llms.txt/route';
import { GET as getLlmsFullTxt } from '@/app/llms-full.txt/route';
import { GET as getPricingMd, HEAD as headPricingMd } from '@/app/pricing.md/route';
import { GET as getSkillMd } from '@/app/SKILL.md/route';
import { GET as getAiCatalog } from '@/app/.well-known/ai-catalog.json/route';
import { GET as getMcpRegistryAuth } from '@/app/.well-known/mcp-registry-auth/route';
import { GET as getOAuthAuthServer } from '@/app/.well-known/oauth-authorization-server/route';
import { GET as getOAuthProtectedResource } from '@/app/.well-known/oauth-protected-resource/route';
import { GET as getWellKnownSearch } from '@/app/.well-known/search/route';
import { GET as getWellKnownJwks } from '@/app/.well-known/wireseal-jwks.json/route';
import ModelDetailPage from '@/app/models/[...slug]/page';
import PricingPage, { metadata as pricingMetadata } from '@/app/pricing/page';
import { proxy } from '@/proxy';
import { AppShellFrame } from '@/components/app-shell-frame';
import { renderRouteMarkdown } from '@/lib/markdown-pages';
import { getLocaleDirection, isRtlLocale, LOCALE_META } from '@/lib/i18n';
import { NON_DEFAULT_LOCALES, SITEMAP_LOCALIZED_ROUTES } from '@/lib/i18n/routing';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { AppProviders } from '@/components/app-providers';
import nextConfig from '../../../next.config';
import {
  getAllCanonicalModelPaths,
  isCanonicalSlugSegments,
  resolveModelFromSlugSegments,
} from '../model-slugs';

const MIN_SITE_LAST_UPDATED_ISO = '2026-12-26T00:00:00.000Z';

const EXPECTED_CORE_PATHS = [
  '/',
  '/free-ai-api',
  '/pricing',
  '/observatory',
  '/models',
  '/chat',
  '/developers',
  '/developers/reference',
  '/sandbox',
  '/providers',
  '/compare',
  '/guides',
  '/connect',
  '/verify',
  '/kyoto',
  '/status',
  '/about',
  '/contact',
  '/security',
  '/privacy',
  '/terms',
  '/free-tts-api',
  '/free-stt-whisper-api',
  '/free-ocr-api',
  '/free-image-api',
  '/free-embeddings-rerank-api',
  '/free/gpt-6-api',
  '/free/deepseek-api',
  '/free/qwen-api',
  '/free/gemini-api',
  '/free/glm-api',
] as const;

const EXPECTED_COMPARISON_PATHS = [
  '/compare/openrouter-vs-wireseal',
  '/compare/litellm-vs-wireseal',
  '/compare/requesty-vs-wireseal',
  '/compare/portkey-vs-wireseal',
  '/compare/cloudflare-ai-gateway-vs-wireseal',
  '/compare/vercel-ai-gateway-vs-wireseal',
  '/compare/helicone-vs-wireseal',
  '/compare/kilo-gateway-vs-wireseal',
  '/compare/one-api-vs-wireseal',
  '/compare/bifrost-vs-wireseal',
] as const;

const ENGINEERING_GUIDE_PATHS = [
  '/guides/free-claude-code-api',
  '/guides/free-cline-roo-code-api',
  '/guides/free-opencode-api',
  '/guides/verify-ai-model-authenticity-ed25519',
  '/guides/cloudflare-workers-ai-gateway-9-bugs-postmortem',
  '/guides/claude-code-gateway',
  '/guides/litellm-to-wireseal',
  '/guides/helicone-to-wireseal',
] as const;

const EXPECTED_GUIDE_PATHS = [
  ...ENGINEERING_GUIDE_PATHS,
  '/guides/free-cursor-api',
  '/guides/free-cline-opencode-api',
  '/guides/zero-data-retention-free-llm-api',
  '/guides/free-aider-api',
  '/guides/free-goose-api',
  '/guides/free-crush-api',
  '/guides/free-cherry-studio-api',
  '/guides/free-codex-cli-api',
  '/guides/free-windsurf-api',
  '/guides/free-continue-dev-api',
  '/guides/free-open-webui-api',
  '/guides/free-librechat-api',
  '/guides/free-vercel-ai-sdk-api',
  '/guides/free-langchain-api',
  '/guides/fix-openai-429-insufficient-quota-free',
  '/guides/openrouter-50-requests-per-day-limit',
  '/guides/openrouter-alternatives-free',
  '/guides/free-openclaw-api',
  '/guides/free-pi-agent-api',
  '/guides/free-qwen-code-api',
  '/guides/free-raycast-ai-api',
  '/guides/free-factory-droid-api',
  '/guides/free-lobechat-api',
  '/guides/free-sillytavern-api',
  '/guides/free-anythingllm-api',
  '/guides/free-mastra-api',
  '/guides/free-openai-claude-agent-sdk-api',
  '/guides/deploy-on-railway',
] as const;

const EXCLUDED_SITEMAP_PATHS = [
  '/llms.txt',
  '/llms-full.txt',
  '/openapi.json',
  '/keys',
  '/playground',
] as const;

const HOMEPAGE_FLAGSHIP_PATHS = [
  '/models/openai/gpt-6-luna',
  '/models/deepseek/deepseek-v4.1-flash-1214',
  '/models/google/gemini-helium',
  '/models/moonshotai/kimi-k3.1-pro',
  '/models/z-ai/glm-5.3-free',
  '/models/qwen/qwen3.8-27b',
  '/models/google/gemma-4-31b-it-free',
  '/models/nvidia/nemotron-3.5-super-vl-free',
] as const;

describe('Wireseal V5.2 Technical SEO & GEO Audit', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    (globalThis as unknown as { React?: typeof React }).React = React;
    process.env = { ...originalEnv };
    delete process.env.ENVIRONMENT;
    delete process.env.NEXT_PUBLIC_APP_URL;
    mockGetCloudflareEnv.mockReset();
    mockGetCloudflareEnv.mockResolvedValue(null);
    mockNextHeadersState.current = new Headers({
      host: 'wireseal.dev',
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('1. Deterministic sitemap.xml coverage & hygiene', () => {
    it('returns identical deterministic lastModified across separate calls (never Date.now())', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-25T10:15:30Z'));
      const first = await sitemap();

      vi.setSystemTime(new Date('2027-01-10T18:45:00Z'));
      const second = await sitemap();

      expect(first.length).toBe(second.length);
      expect(first).toEqual(second);

      const byUrl = new Map(first.map((entry) => [entry.url, entry]));
      const rootLastMod = byUrl.get('https://wireseal.dev')?.lastModified as Date;
      expect(rootLastMod).toBeInstanceOf(Date);
      const rootIso = rootLastMod.toISOString();
      expect(rootIso).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/);
      expect(rootIso >= MIN_SITE_LAST_UPDATED_ISO, `stale sitemap lastmod ${rootIso}`).toBe(true);
      const freeApiLastMod = byUrl.get('https://wireseal.dev/free-ai-api')?.lastModified as Date;
      const providerLastMod = byUrl.get('https://wireseal.dev/providers/openrouter')?.lastModified as Date;
      const freeApiIso = freeApiLastMod.toISOString();
      const providerIso = providerLastMod.toISOString();
      expect(freeApiIso).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/);
      expect(providerIso).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/);
      expect(freeApiIso >= MIN_SITE_LAST_UPDATED_ISO).toBe(true);
      expect(providerIso >= MIN_SITE_LAST_UPDATED_ISO).toBe(true);
    });

    it('keeps catalog SEO titles <= 70 chars (with brand) and meta descriptions <= 155 chars', () => {
      const catalogEntries: ReadonlyArray<{
        readonly path: string;
        readonly title: string;
        readonly description: string;
      }> = [
        ...MODEL_FAMILY_HUBS.map((hub) => ({
          path: `/free/${hub.family}`,
          title: `${hub.title} · Wireseal`,
          description: hub.metaDescription,
        })),
        ...MULTIMODAL_HUB_LIST.map((hub) => ({
          path: `/${hub.slug}`,
          title: `${hub.title} · Wireseal`,
          description: hub.metaDescription,
        })),
        ...ALL_COMPARE_PAGES.map((page) => ({
          path: `/compare/${page.slug}`,
          title: `${page.title} · Wireseal`,
          description: page.metaDescription,
        })),
        ...ALL_GUIDE_PAGES.map((guide) => ({
          path: `/guides/${guide.slug}`,
          title: `${guide.title} · Wireseal`,
          description: guide.metaDescription,
        })),
        ...PROVIDER_LIST.map(({ id }) => {
          const provider = PROVIDER_METADATA[id];
          const models = getProviderModels(id);
          const baseName = provider.name.replace(/\s+Free$/i, '');
          const rawTitle = `${baseName} Free API & Limits`;
          const shortTitle = rawTitle.length <= 53 ? rawTitle : `${baseName} Free API`;
          return {
            path: `/providers/${id}`,
            title: `${shortTitle} · Wireseal`,
            description: buildProviderMetaDescription(provider, models.total),
          };
        }),
      ];

      for (const entry of catalogEntries) {
        expect(entry.title.length, `title too long (${entry.title.length}) on ${entry.path}`).toBeLessThanOrEqual(70);
        expect(
          entry.description.length,
          `description too long (${entry.description.length}) on ${entry.path}`,
        ).toBeLessThanOrEqual(155);
      }
    });

    it('excludes non-HTML and auth-interactive paths while including all core, comparison, guide, provider, and model pages', async () => {
      const entries = await sitemap();
      const urls = entries.map((entry) => entry.url);
      const urlSet = new Set(urls);

      // Zero duplicate URLs
      expect(urlSet.size).toBe(urls.length);

      // Exclusions: non-HTML artifacts & auth/interactive app pages
      for (const excluded of EXCLUDED_SITEMAP_PATHS) {
        expect(urlSet.has(`https://wireseal.dev${excluded}`), `must exclude ${excluded}`).toBe(
          false,
        );
      }

      // Core HTML pages
      for (const path of EXPECTED_CORE_PATHS) {
        const expectedUrl = path === '/' ? 'https://wireseal.dev' : `https://wireseal.dev${path}`;
        expect(urlSet.has(expectedUrl), `missing core ${expectedUrl}`).toBe(true);
      }

      // All comparisons
      for (const path of EXPECTED_COMPARISON_PATHS) {
        expect(urlSet.has(`https://wireseal.dev${path}`), `missing comparison ${path}`).toBe(true);
      }

      // All guides
      for (const path of EXPECTED_GUIDE_PATHS) {
        expect(urlSet.has(`https://wireseal.dev${path}`), `missing guide ${path}`).toBe(true);
      }

      // All active zero-card providers derived dynamically (suspended providers excluded from sitemap)
      const activeProviders = PROVIDER_LIST.filter((p) => !p.suspendedReason);
      const suspendedProviders = PROVIDER_LIST.filter((p) => Boolean(p.suspendedReason));
      for (const { id } of activeProviders) {
        expect(
          urlSet.has(`https://wireseal.dev/providers/${id}`),
          `missing provider /providers/${id}`,
        ).toBe(true);
      }
      for (const { id } of suspendedProviders) {
        expect(
          urlSet.has(`https://wireseal.dev/providers/${id}`),
          `suspended provider must be excluded from sitemap: /providers/${id}`,
        ).toBe(false);
      }

      // All canonical model pages with real releasedAt lastModified dates
      const canonicalModels = getAllCanonicalModelPaths();
      expect(canonicalModels).toHaveLength(ALL_MODELS.length + MEDIA_MODELS.length);
      const entryByUrl = new Map(entries.map((entry) => [entry.url, entry]));

      for (const model of canonicalModels) {
        const expectedUrl = `https://wireseal.dev${model.path}`;
        const entry = entryByUrl.get(expectedUrl);
        expect(entry, `missing model ${expectedUrl}`).toBeDefined();
        expect((entry!.lastModified as Date).toISOString()).toBe(`${model.releasedAt}T00:00:00.000Z`);
      }

      expect(entries).toHaveLength(
        EXPECTED_CORE_PATHS.length +
          SITEMAP_LOCALIZED_ROUTES.length * NON_DEFAULT_LOCALES.length +
          EXPECTED_COMPARISON_PATHS.length +
          EXPECTED_GUIDE_PATHS.length +
          activeProviders.length +
          canonicalModels.length,
      );
    });

    it('lists the engineering guides with concise metadata and credential-safe examples', async () => {
      const html = renderToStaticMarkup(React.createElement(GuidesIndexPage));
      const index = await (await getLlmsTxt()).text();
      const fullIndex = await (await getLlmsFullTxt()).text();

      for (const path of ENGINEERING_GUIDE_PATHS) {
        const guide = getAllGuidePageBySlug(path.slice('/guides/'.length));
        assert.isDefined(guide, path);
        expect(`${guide.title} · Wireseal`.length, path).toBeLessThan(60);
        expect(guide.metaDescription.length, path).toBeGreaterThanOrEqual(120);
        expect(guide.metaDescription.length, path).toBeLessThanOrEqual(155);
        expect(html).toContain(`href="${path}"`);
        expect(index).toContain(
          `[${guide.title}](https://wireseal.dev${path}): ${guide.metaDescription}`,
        );
        expect(fullIndex).toContain(`](https://wireseal.dev${path})`);

        const snippets = guide.steps.flatMap((step) => [
          step.code ?? '',
          ...(step.codeBlocks ?? []).map((block) => block.code),
        ]);
        expect(snippets.join('\n'), path).not.toContain('wsl_live_');
        const requests = snippets.filter((code) => code.includes('curl '));
        expect(requests.length, path).toBeGreaterThan(0);
        for (const code of requests) expect(code, path).toContain('$WIRESEAL_API_KEY');
      }
    });

    it('returns empty sitemap on staging environment or workers.dev host', async () => {
      process.env.ENVIRONMENT = 'staging';
      expect(await sitemap()).toEqual([]);

      delete process.env.ENVIRONMENT;
      mockNextHeadersState.current = new Headers({
        host: 'wireseal-web-staging.example.workers.dev',
      });
      expect(await sitemap()).toEqual([]);
    });
  });

  describe('2. robots.txt production & staging rules', () => {
    it('allows search and AI search bots on production and points to /sitemap.xml and /schemamap.xml with Content-Signal', async () => {
      const res = await getRobotsTxt();
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/plain');
      const text = await res.text();
      expect(text).toContain('Content-Signal: ai-train=yes, search=yes, ai-input=yes');
      expect(text).toContain('Sitemap: https://wireseal.dev/sitemap.xml');
      expect(text).toContain('Schemamap: https://wireseal.dev/schemamap.xml');
      expect(text).toContain('Host: wireseal.dev');

      for (const bot of ['*', 'Googlebot', 'Bingbot', 'OAI-SearchBot', 'PerplexityBot', 'Claude-SearchBot']) {
        expect(text, `missing bot rule ${bot}`).toContain(`User-Agent: ${bot}`);
      }
      expect(text).toContain('Disallow: /api/');
      expect(text).toContain('Disallow: /oauth/');
    });

    it('ignores forged X-Forwarded-Host: *.workers.dev so cache poisoning cannot de-index production', async () => {
      mockNextHeadersState.current = new Headers({
        host: 'wireseal.dev',
        'x-forwarded-host': 'evil.workers.dev',
      });
      const robotsRes = await getRobotsTxt();
      const robotsBody = await robotsRes.text();
      expect(robotsBody).toContain('Sitemap: https://wireseal.dev/sitemap.xml');
      expect(robotsBody).toContain('Schemamap: https://wireseal.dev/schemamap.xml');
      const sitemapRes = await sitemap();
      expect(sitemapRes.length).toBeGreaterThan(100);
    });

    it('disallows all crawling on staging hosts', async () => {
      process.env.ENVIRONMENT = 'staging';
      const res = await getRobotsTxt();
      const text = await res.text();
      expect(text).not.toContain('Sitemap:');
      expect(text).toContain('User-Agent: *\nDisallow: /');
    });
  });

  describe('3. Canonical redirects, server.json sync & flagship model integrity', () => {
    it('defines 301 redirects from /alternatives/* to /compare/*-vs-wireseal in next.config.ts', async () => {
      expect(typeof nextConfig.redirects).toBe('function');
      const redirects = await nextConfig.redirects!();

      const expectedPairs: ReadonlyArray<readonly [string, string]> = [
        ['/alternatives/openrouter', '/compare/openrouter-vs-wireseal'],
        ['/alternatives/litellm', '/compare/litellm-vs-wireseal'],
        ['/alternatives/requesty', '/compare/requesty-vs-wireseal'],
        ['/alternatives/portkey', '/compare/portkey-vs-wireseal'],
      ];

      for (const [source, destination] of expectedPairs) {
        const match = redirects.find((r) => r.source === source && r.destination === destination);
        expect(match, `missing 301 redirect ${source} -> ${destination}`).toBeDefined();
        expect('statusCode' in match! ? match.statusCode : undefined).toBe(301);
      }
    });

    it('keeps repo root server.json synced with apps/web/public/server.json at v5.5.0', () => {
      const rootServerJson = readFileSync(
        resolve(import.meta.dirname, '../../../../../server.json'),
        'utf8',
      );
      const webPublicServerJson = readFileSync(
        resolve(import.meta.dirname, '../../../public/server.json'),
        'utf8',
      );

      expect(rootServerJson.trim()).toBe(webPublicServerJson.trim());
      const parsed = JSON.parse(rootServerJson) as { version: string; description: string };
      expect(parsed.version).toBe('5.5.0');
      expect(parsed.description).toContain('Ed25519');
      expect(parsed.description).toContain('zero-card');
    });

    it('ensures every homepage flagship model link resolves canonically', () => {
      for (const href of HOMEPAGE_FLAGSHIP_PATHS) {
        const segments = href.replace(/^\/models\//, '').split('/');
        const resolved = resolveModelFromSlugSegments(segments);
        expect(resolved, `flagship href failed to resolve: ${href}`).not.toBeNull();
        expect(isCanonicalSlugSegments(segments, resolved!.model.id)).toBe(true);
      }
    });
  });

  describe('4. GSC Machine-Spec X-Robots-Tag & Model SSR 5xx Resilience', () => {
    it('publishes the company profile alongside X and GitHub in both footers and discovery mirrors', async () => {
      const linkedin = 'https://www.linkedin.com/company/wireseal';
      const catalog = await (await getAiCatalog()).json();
      expect(catalog.contact).toMatchObject({ linkedin, x: 'https://x.com/Wireseal' });
      const responses = await Promise.all([getLlmsTxt(), getLlmsFullTxt(), getPricingMd()]);
      const mirrors = await Promise.all(responses.map((response) => response.text()));
      for (const path of ['/', '/developers', '/about', '/contact', '/pricing']) {
        mirrors.push(renderRouteMarkdown(path).markdown);
      }
      for (const text of mirrors) {
        expect(text).toContain('github.com/arshiaxbt/wireseal');
        expect(text).toContain('https://x.com/Wireseal');
        expect(text).toContain(linkedin);
      }
      const shell = React.createElement(AppShellFrame, { pathname: '/models' }, null);
      for (const children of [shell, React.createElement(HomePage)]) {
        const html = renderToStaticMarkup(React.createElement(AppProviders, null, children));
        const footer = html.match(/<footer\b.*?<\/footer>/s)?.[0];
        expect(footer).toContain('data-footer-x="true"');
        expect(footer).toContain('github.com/arshiaxbt/wireseal');
        const link = footer?.match(/<a [^>]*data-footer-linkedin="true"[^>]*>.*?<\/a>/s)?.[0];
        expect(link).toContain(`href="${linkedin}"`);
        expect(link).toContain('rel="noopener noreferrer"');
        if (children === shell) {
          expect(link).toContain('aria-label="Wireseal on LinkedIn"');
          expect(link).toContain('title="LinkedIn"');
        } else {
          expect(link).toContain('>LinkedIn</a>');
        }
      }
    });

    it('emits X-Robots-Tag: noindex, follow on dynamic machine specs and static public/_headers', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 503 }));
      const responses = await Promise.all([
        getOpenApi(),
        getLlmsTxt(),
        getLlmsFullTxt(),
        getPricingMd(),
        headPricingMd(),
        getSkillMd(),
        getAiCatalog(),
        getMcpRegistryAuth(),
        getOAuthAuthServer(new Request('https://wireseal.dev/.well-known/oauth-authorization-server')),
        getOAuthProtectedResource(
          new Request('https://wireseal.dev/.well-known/oauth-protected-resource'),
        ),
        getWellKnownSearch(new NextRequest('https://wireseal.dev/.well-known/search?q=deepseek')),
        getWellKnownJwks(new Request('https://wireseal.dev/.well-known/wireseal-jwks.json')),
      ]);

      for (const res of responses) {
        expect(res.status).toBe(200);
        expect(res.headers.get('X-Robots-Tag')).toBe('noindex, follow');
      }

      const publicHeaders = readFileSync(
        resolve(import.meta.dirname, '../../../public/_headers'),
        'utf8',
      );
      expect(publicHeaders).toContain('/server.json');
      expect(publicHeaders).toContain('/.well-known/*');
      expect(publicHeaders).toContain('X-Robots-Tag: noindex, follow');
    });

    it('renders /models/nvidia/nemotron-3.5-decision-8b cleanly even when Cloudflare KV/env fails', async () => {
      mockGetCloudflareEnv.mockRejectedValue(new Error('Simulated Cloudflare KV failure'));

      const element = await ModelDetailPage({
        params: Promise.resolve({ slug: ['nvidia', 'nemotron-3.5-decision-8b'] }),
      });

      const html = renderToStaticMarkup(
        React.createElement(AppProviders, { modelCount: ALL_MODELS.length + MEDIA_MODELS.length, providerCount: PROVIDER_LIST.length }, element),
      );

      expect(html).toContain('Nemotron 3.5 Decision 8B');
      expect(html).toContain('nvidia/nemotron-3.5-decision-8b');
    });
  });

  describe('5. /pricing HTML, Workers.dev Noindex, Clean Landing & Persian RTL', () => {
    it('serves /pricing HTML with clean $0.00 0% BYOK policy, /pricing.md link, and versioned OG_IMAGE_URL', () => {
      const html = renderToStaticMarkup(React.createElement(PricingPage));
      expect(html).toContain('$0.00');
      expect(html).toContain('0% BYOK markup');
      expect(html).toContain('/pricing.md');
      expect(html).not.toMatch(/\bforever\b/i);
      const ogImages = pricingMetadata.openGraph?.images as Array<{ url: string }> | undefined;
      expect(ogImages?.[0]?.url).toBe(OG_IMAGE_URL);
    });

    it('routes /pricing markdown negotiation to /pricing.md and enforces X-Robots-Tag noindex on .workers.dev hosts', () => {
      const mdReq = new NextRequest('https://wireseal.dev/pricing', {
        headers: { host: 'wireseal.dev', Accept: 'text/markdown' },
      });
      const mdRes = proxy(mdReq);
      expect(mdRes.headers.get('x-middleware-rewrite')).toContain('/pricing.md');
      expect(mdRes.headers.get('x-robots-tag')).toBeNull();

      const workersReq = new NextRequest('https://wireseal-web-staging.example.workers.dev/pricing', {
        headers: { host: 'wireseal-web-staging.example.workers.dev', Accept: 'text/html' },
      });
      const workersRes = proxy(workersReq);
      expect(workersRes.headers.get('x-robots-tag')).toBe('noindex, nofollow, noarchive');

      const forgedReq = new NextRequest('https://wireseal.dev/pricing', {
        headers: {
          host: 'wireseal.dev',
          'x-forwarded-host': 'evil.workers.dev',
          Accept: 'text/html',
        },
      });
      const forgedRes = proxy(forgedReq);
      expect(forgedRes.headers.get('x-robots-tag')).toBeNull();
    });

    it('enforces Persian (fa) dir="rtl" and renders clean, uncluttered LandingLusionFlow without overclaims or duplicate tables', () => {
      expect(LOCALE_META.fa.dir).toBe('rtl');
      expect(isRtlLocale('fa')).toBe(true);
      expect(getLocaleDirection('fa')).toBe('rtl');
      expect(isRtlLocale('en')).toBe(false);

      const html = renderToStaticMarkup(
        React.createElement(AppProviders, { modelCount: ALL_MODELS.length + MEDIA_MODELS.length, providerCount: PROVIDER_LIST.length }, React.createElement(HomePage)),
      );

      expect(html).toContain('One key for');
      expect(html).toContain('all your free AI');
      expect(html).toContain('rate limits');
      expect(html).toContain('/pricing');
      expect(html).not.toContain('lusion-chapter-index');
      expect(html).not.toContain('data-hero-429-demo="true"');
      expect(html).not.toContain('6 modalities');
      expect(html).toContain('x.com/Wireseal');
      expect(html).toContain('lusion-star-pill');
      const hero = html.match(/<section id="chapter-1".*?<\/section>/s)?.[0];
      expect(hero).toContain('lusion-scroll-cue');
      expect(html).not.toMatch(/\bforever\b/i);
      expect(html).not.toContain('Exact original weights');
      expect(html).not.toContain('0% Swap');
    });
  });
});
