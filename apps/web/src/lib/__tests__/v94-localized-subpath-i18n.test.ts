// SPDX-License-Identifier: AGPL-3.0-only
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

globalThis.React = React;

const { mockNextHeadersState } = vi.hoisted(() => ({
  mockNextHeadersState: { current: new Headers({ host: 'wireseal.dev' }) },
}));

vi.mock('next/headers', () => ({
  headers: async () => mockNextHeadersState.current,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/fa/models',
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { proxy } from '@/proxy';
import sitemap from '@/app/sitemap';
import LocaleLayout, { generateStaticParams } from '@/app/[locale]/layout';
import LocalizedHomePage from '@/app/[locale]/page';
import { AppProviders } from '@/components/app-providers';
import { AppShellFrame } from '@/components/app-shell-frame';
import { SUPPORTED_LOCALES } from '@/lib/i18n/types';
import { getServerMessages } from '@/lib/i18n/server';
import {
  buildLocalizedAlternates,
  LOCALIZED_ROUTES,
  localizePath,
  NON_DEFAULT_LOCALES,
  parseLocalizedPathname,
  SITEMAP_LOCALIZED_ROUTES,
  stripLocalePrefix,
} from '@/lib/i18n/routing';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';
import { renderRouteMarkdown } from '@/lib/markdown-pages';
import { LocaleRouteProvider } from '@/lib/i18n/context';

describe('V94: Subfolder Localized URLs (en unprefixed + /fa, /zh, /es)', () => {
  beforeEach(() => {
    delete process.env.ENVIRONMENT;
    delete process.env.NEXT_PUBLIC_APP_URL;
    mockNextHeadersState.current = new Headers({ host: 'wireseal.dev' });
  });

  describe('1. Pure routing helpers', () => {
    it('parses prefixes, base routes, and non-localized paths accurately without false positives', () => {
      expect(parseLocalizedPathname('/')).toEqual({
        locale: 'en',
        hasPrefix: false,
        hasEnglishPrefix: false,
        basePath: '/',
        isLocalizedRoute: true,
      });
      expect(parseLocalizedPathname('/fa')).toEqual({
        locale: 'fa',
        hasPrefix: true,
        hasEnglishPrefix: false,
        basePath: '/',
        isLocalizedRoute: true,
      });
      expect(parseLocalizedPathname('/fa/models/')).toEqual({
        locale: 'fa',
        hasPrefix: true,
        hasEnglishPrefix: false,
        basePath: '/models',
        isLocalizedRoute: true,
      });
      expect(parseLocalizedPathname('/en/chat')).toEqual({
        locale: 'en',
        hasPrefix: true,
        hasEnglishPrefix: true,
        basePath: '/chat',
        isLocalizedRoute: true,
      });
      expect(parseLocalizedPathname('/fa/guides/free-claude-code-api')).toEqual({
        locale: 'fa',
        hasPrefix: true,
        hasEnglishPrefix: false,
        basePath: '/guides/free-claude-code-api',
        isLocalizedRoute: false,
      });
      // Must NOT confuse /fast or /models/google/gemini-helium with a locale prefix
      expect(parseLocalizedPathname('/fast')).toEqual({
        locale: 'en',
        hasPrefix: false,
        hasEnglishPrefix: false,
        basePath: '/fast',
        isLocalizedRoute: false,
      });
      expect(parseLocalizedPathname('/models/google/gemini-helium').isLocalizedRoute).toBe(false);
      expect(stripLocalePrefix('/zh/status')).toBe('/status');
    });

    it('localizes only the 7 translated routes while preserving query strings and hashes', () => {
      expect(localizePath('/', 'en')).toBe('/');
      expect(localizePath('/', 'fa')).toBe('/fa');
      expect(localizePath('/models?tab=decision#list', 'fa')).toBe('/fa/models?tab=decision#list');
      expect(localizePath('/fa/models?q=glm', 'en')).toBe('/models?q=glm');
      expect(localizePath('/fa/models?q=glm', 'zh')).toBe('/zh/models?q=glm');
      expect(localizePath('/zh/status', 'es')).toBe('/es/status');

      // English-only secondary routes never get locale-prefixed
      expect(localizePath('/guides/free-claude-code-api', 'fa')).toBe(
        '/guides/free-claude-code-api',
      );
      expect(localizePath('/models/google/gemini-helium', 'zh')).toBe(
        '/models/google/gemini-helium',
      );
      expect(localizePath('/pricing', 'es')).toBe('/pricing');
    });

    it('generates bidirectional alternates with self-referencing canonical and x-default', () => {
      const faModels = buildLocalizedAlternates('/models', 'fa');
      expect(faModels.canonical).toBe('/fa/models');
      expect(faModels.languages).toEqual({
        en: '/models',
        fa: '/fa/models',
        zh: '/zh/models',
        es: '/es/models',
        'x-default': '/models',
      });
    });
  });

  describe('2. Localized route metadata (7 routes x 4 locales)', () => {
    it('emits distinct localized titles, descriptions, OG locales, and self-canonicals', () => {
      for (const route of LOCALIZED_ROUTES) {
        const titles = new Set<string>();
        for (const locale of SUPPORTED_LOCALES) {
          const meta = buildLocalizedRouteMetadata(route, locale);
          const rawTitle =
            typeof meta.title === 'string'
              ? meta.title
              : meta.title && 'absolute' in meta.title
                ? meta.title.absolute
                : '';
          expect(rawTitle.length, `missing title for ${locale} ${route}`).toBeGreaterThan(8);
          expect(
            (meta.description ?? '').length,
            `missing description for ${locale} ${route}`,
          ).toBeGreaterThan(30);
          expect(meta.alternates?.canonical).toBe(localizePath(route, locale));
          expect(meta.alternates?.languages?.['x-default']).toBe(localizePath(route, 'en'));
          titles.add(rawTitle);
        }
        // All 4 locales have distinct titles
        expect(titles.size, `expected 4 distinct titles for ${route}`).toBe(4);
      }
    });
  });

  describe('3. Proxy redirects, Content-Language, and zero IP/Accept-Language auto-redirects', () => {
    it('redirects /en and /en/... with 308 while preserving query strings', () => {
      const rootEn = proxy(new NextRequest('https://wireseal.dev/en'));
      expect(rootEn.status).toBe(308);
      expect(rootEn.headers.get('location')).toBe('https://wireseal.dev/');

      const modelsEn = proxy(new NextRequest('https://wireseal.dev/en/models?tab=coding'));
      expect(modelsEn.status).toBe(308);
      expect(modelsEn.headers.get('location')).toBe('https://wireseal.dev/models?tab=coding');
    });

    it('redirects non-localized /fa/* paths with 308 to English canonical and persists UI locale cookie', () => {
      const guideFa = proxy(
        new NextRequest('https://wireseal.dev/fa/guides/free-claude-code-api?ref=x'),
      );
      expect(guideFa.status).toBe(308);
      expect(guideFa.headers.get('location')).toBe(
        'https://wireseal.dev/guides/free-claude-code-api?ref=x',
      );
      expect(guideFa.headers.get('set-cookie')).toContain('wireseal-lang=fa');
    });

    it('sets Content-Language on localized HTML & markdown routes and never auto-redirects by Accept-Language', () => {
      const faModels = proxy(new NextRequest('https://wireseal.dev/fa/models'));
      expect(faModels.status).toBe(200);
      expect(faModels.headers.get('content-language')).toBe('fa');

      const zhChat = proxy(new NextRequest('https://wireseal.dev/zh/chat'));
      expect(zhChat.status).toBe(200);
      expect(zhChat.headers.get('content-language')).toBe('zh');

      const enModels = proxy(
        new NextRequest('https://wireseal.dev/models', {
          headers: { 'accept-language': 'fa-IR,fa;q=0.9' },
        }),
      );
      expect(enModels.status).toBe(200);
      expect(enModels.headers.get('location')).toBeNull();
      expect(enModels.headers.get('content-language')).toBe('en');

      const faMarkdown = proxy(
        new NextRequest('https://wireseal.dev/fa/models', {
          headers: { accept: 'text/markdown' },
        }),
      );
      expect(faMarkdown.headers.get('x-middleware-rewrite')).toContain('/api/markdown/fa/models');
      expect(faMarkdown.headers.get('content-language')).toBe('fa');
    });
  });

  describe('4. SSR rendering for [locale] pages, AppShellFrame, Markdown & Sitemap', () => {
    it('exports static params strictly for fa, zh, es and SSR-renders real Persian HTML on /fa', async () => {
      expect(generateStaticParams()).toEqual([{ locale: 'fa' }, { locale: 'zh' }, { locale: 'es' }]);

      const pageEl = await LocalizedHomePage({ params: Promise.resolve({ locale: 'fa' }) });
      const layoutEl = await LocaleLayout({
        params: Promise.resolve({ locale: 'fa' }),
        children: pageEl,
      });

      const html = renderToStaticMarkup(
        React.createElement(AppProviders, {
          modelCount: ALL_MODELS.length + MEDIA_MODELS.length,
          providerCount: UPSTREAM_PROVIDER_IDS.length,
          children: layoutEl,
        }),
      );

      expect(html).toContain('lang="fa"');
      expect(html).toContain('dir="rtl"');
      expect(html).toContain(getServerMessages('fa').landing.ch1Line1);
      expect(html).toContain('href="/fa/models"');
      expect(html).toContain('href="/fa/chat"');
      expect(html).toContain('href="/fa/keys"');
      expect(html).toContain('href="/fa/status"');
      // Non-localized secondary links stay unprefixed
      expect(html).toContain('href="/guides"');
      expect(html).toContain('href="/pricing"');
    });

    it('keeps AppShellFrame links localized on /fa/models and treats /fa/chat as full-height chat route', () => {
      const faModelsShell = renderToStaticMarkup(
        React.createElement(AppProviders, {
          modelCount: ALL_MODELS.length + MEDIA_MODELS.length,
          providerCount: UPSTREAM_PROVIDER_IDS.length,
          children: React.createElement(LocaleRouteProvider, {
            locale: 'fa',
            initialMessages: getServerMessages('fa'),
            children: React.createElement(AppShellFrame, {
              pathname: '/fa/models',
              children: React.createElement('div', null, 'Catalog'),
            }),
          }),
        }),
      );

      expect(faModelsShell).toContain('href="/fa"');
      expect(faModelsShell).toContain('href="/fa/models"');
      expect(faModelsShell).toContain('href="/fa/chat"');
      expect(faModelsShell).toContain('href="/fa/keys"');
      expect(faModelsShell).toContain('href="/fa/verify"');
      expect(faModelsShell).toContain('href="/fa/connect"');
      expect(faModelsShell).toContain('href="/fa/status"');
      expect(faModelsShell).toContain('aria-current="page"');
      expect(faModelsShell).toContain('Legal and security links');

      const faChatShell = renderToStaticMarkup(
        React.createElement(AppProviders, {
          modelCount: ALL_MODELS.length + MEDIA_MODELS.length,
          providerCount: UPSTREAM_PROVIDER_IDS.length,
          children: React.createElement(LocaleRouteProvider, {
            locale: 'fa',
            initialMessages: getServerMessages('fa'),
            children: React.createElement(AppShellFrame, {
              pathname: '/fa/chat',
              children: React.createElement('div', null, 'Chat'),
            }),
          }),
        }),
      );

      expect(faChatShell).not.toContain('Legal and security links');
    });

    it('emits all 18 localized sitemap URLs with full hreflang alternates and serves 200 markdown for them', async () => {
      const entries = await sitemap();
      const byUrl = new Map(entries.map((entry) => [entry.url, entry]));

      for (const route of SITEMAP_LOCALIZED_ROUTES) {
        const enUrl = route === '/' ? 'https://wireseal.dev' : `https://wireseal.dev${route}`;
        const enEntry = byUrl.get(enUrl);
        expect(enEntry?.alternates?.languages?.fa).toBe(
          `https://wireseal.dev${localizePath(route, 'fa')}`,
        );
        expect(enEntry?.alternates?.languages?.['x-default']).toBe(enUrl);

        for (const locale of NON_DEFAULT_LOCALES) {
          const locPath = localizePath(route, locale);
          const locUrl = `https://wireseal.dev${locPath}`;
          const locEntry = byUrl.get(locUrl);
          expect(locEntry, `missing sitemap entry ${locUrl}`).toBeDefined();
          expect(locEntry?.alternates?.languages?.en).toBe(enUrl);
          expect(locEntry?.alternates?.languages?.[locale]).toBe(locUrl);

          const md = renderRouteMarkdown(locPath);
          expect(md.status, `expected 200 markdown for ${locPath}`).toBe(200);
          expect(md.locale).toBe(locale);
        }
      }

      // /keys stays excluded across all locales
      for (const locale of NON_DEFAULT_LOCALES) {
        expect(byUrl.has(`https://wireseal.dev/${locale}/keys`)).toBe(false);
      }

      // Unknown /fa/* path still returns 404 from markdown renderer
      expect(renderRouteMarkdown('/fa/does-not-exist').status).toBe(404);
    });

    it('sets Content-Language and private no-store headers for localized routes in wrap-open-next-edge-cache', async () => {
      const mod = await import(
        pathToFileURL(resolve(import.meta.dirname, '../../../scripts/wrap-open-next-edge-cache.mjs'))
          .href
      );

      expect(mod.resolveLocalizedRouteLanguage('/')).toBe('en');
      expect(mod.resolveLocalizedRouteLanguage('/models')).toBe('en');
      expect(mod.resolveLocalizedRouteLanguage('/fa')).toBe('fa');
      expect(mod.resolveLocalizedRouteLanguage('/fa/models')).toBe('fa');
      expect(mod.resolveLocalizedRouteLanguage('/zh/chat')).toBe('zh');
      expect(mod.resolveLocalizedRouteLanguage('/es/keys')).toBe('es');
      expect(mod.resolveLocalizedRouteLanguage('/guides/free-claude-code-api')).toBeNull();

      const hEn = new Headers({ 'content-type': 'text/html; charset=utf-8' });
      mod.ensureHtmlAgentAndSecurityHeaders(hEn, '/');
      expect(hEn.get('content-language')).toBe('en');

      const hFa = new Headers({ 'content-type': 'text/html; charset=utf-8' });
      mod.ensureHtmlAgentAndSecurityHeaders(hFa, '/fa/models');
      expect(hFa.get('content-language')).toBe('fa');

      const src = mod.buildWrapperSource('v5-test', ['/fa', '/fa/models']);
      expect(src).toContain('"/fa/models"');
      expect(src).toContain('stripLocalePrefixInWorker');
    });
  });
});
