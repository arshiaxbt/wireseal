// SPDX-License-Identifier: AGPL-3.0-only
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as React from 'react';
import { renderToReadableStream, renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

globalThis.React = React;

const { mockNextHeadersState } = vi.hoisted(() => ({
  mockNextHeadersState: { current: new Headers({ host: 'wireseal.dev' }), pathname: '/fa' },
}));

vi.mock('next/headers', () => ({
  headers: async () => mockNextHeadersState.current,
}));

// Vitest has no Next.js chunk manifest. Let the server stream resolve the real frame.
vi.mock('next/dynamic', async () => ({ default: (await import('react')).lazy }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => mockNextHeadersState.pathname,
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
import LocalizedPricingPage from '@/app/[locale]/pricing/page';
import LocalizedFreeAiApiPage from '@/app/[locale]/free-ai-api/page';
import { AppProviders } from '@/components/app-providers';
import { AppShell } from '@/components/app-shell';
import { AppShellFrame } from '@/components/app-shell-frame';
import {
  getLocaleDirection,
  isRtlLocale,
  SUPPORTED_LOCALES,
} from '@/lib/i18n/types';
import { loadKeysUiStrings } from '@/components/keys-console-locales/server';
import { getServerMessages } from '@/lib/i18n/server';
import { getServerPagesCopy } from '@/lib/i18n/pages';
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

describe('V94: 12-Language Subfolder Localized URLs & Complete Translation Parity', () => {
  beforeEach(() => {
    delete process.env.ENVIRONMENT;
    delete process.env.NEXT_PUBLIC_APP_URL;
    mockNextHeadersState.current = new Headers({ host: 'wireseal.dev' });
    mockNextHeadersState.pathname = '/fa';
  });

  describe('1. Pure routing helpers & RTL detection', () => {
    it('enforces RTL strictly on Persian (fa) and Arabic (ar) and LTR on the other 10 locales', () => {
      expect(SUPPORTED_LOCALES).toHaveLength(12);
      expect(NON_DEFAULT_LOCALES).toHaveLength(11);
      expect(LOCALIZED_ROUTES).toHaveLength(14);
      expect(SITEMAP_LOCALIZED_ROUTES).toHaveLength(13);

      for (const locale of SUPPORTED_LOCALES) {
        const expectedRtl = locale === 'fa' || locale === 'ar';
        expect(isRtlLocale(locale)).toBe(expectedRtl);
        expect(getLocaleDirection(locale)).toBe(expectedRtl ? 'rtl' : 'ltr');
      }
    });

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
      expect(parseLocalizedPathname('/ja/free-ai-api/')).toEqual({
        locale: 'ja',
        hasPrefix: true,
        hasEnglishPrefix: false,
        basePath: '/free-ai-api',
        isLocalizedRoute: true,
      });
      expect(parseLocalizedPathname('/ar/pricing')).toEqual({
        locale: 'ar',
        hasPrefix: true,
        hasEnglishPrefix: false,
        basePath: '/pricing',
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
      // Must NOT confuse /fast, /archive, /debug, or /models/google/gemini-helium with a locale prefix
      for (const safe of ['/fast', '/archive', '/debug', '/french', '/models/google/gemini-helium']) {
        expect(parseLocalizedPathname(safe).hasPrefix, safe).toBe(false);
        expect(parseLocalizedPathname(safe).isLocalizedRoute, safe).toBe(false);
      }
      expect(stripLocalePrefix('/ko/observatory')).toBe('/observatory');
      expect(stripLocalePrefix('/de/security')).toBe('/security');
    });

    it('localizes all 14 translated routes while preserving query strings and hashes', () => {
      expect(localizePath('/', 'en')).toBe('/');
      expect(localizePath('/', 'fa')).toBe('/fa');
      expect(localizePath('/', 'ja')).toBe('/ja');
      expect(localizePath('/models?tab=decision#list', 'fa')).toBe('/fa/models?tab=decision#list');
      expect(localizePath('/fa/models?q=glm', 'en')).toBe('/models?q=glm');
      expect(localizePath('/fa/pricing?ref=x', 'ar')).toBe('/ar/pricing?ref=x');
      expect(localizePath('/zh/free-ai-api', 'de')).toBe('/de/free-ai-api');
      expect(localizePath('/tr/sandbox', 'ru')).toBe('/ru/sandbox');

      // Deep programmatic English-only detail routes never get locale-prefixed
      expect(localizePath('/guides/free-claude-code-api', 'fa')).toBe(
        '/guides/free-claude-code-api',
      );
      expect(localizePath('/models/google/gemini-helium', 'ja')).toBe(
        '/models/google/gemini-helium',
      );
      expect(localizePath('/providers/openrouter', 'ar')).toBe('/providers/openrouter');
    });

    it('generates 13-way bidirectional alternates with self-referencing canonical and x-default', () => {
      const arPricing = buildLocalizedAlternates('/pricing', 'ar');
      expect(arPricing.canonical).toBe('/ar/pricing');
      const langs = arPricing.languages as Record<string, string>;
      expect(Object.keys(langs)).toHaveLength(13);
      expect(langs.en).toBe('/pricing');
      expect(langs['x-default']).toBe('/pricing');
      for (const locale of NON_DEFAULT_LOCALES) {
        expect(langs[locale]).toBe(`/${locale}/pricing`);
      }
    });
  });

  describe('2. Localized route metadata & complete translation parity (14 routes x 12 locales = 168)', () => {
    it.each(SUPPORTED_LOCALES)('keeps portal and key-setup translation placeholders usable in %s', async locale => {
      function fields(value: unknown): unknown {
        if (typeof value === 'string') return value.trim() ? (value.match(/\{[a-zA-Z0-9_]+\}/g) ?? []).sort() : null;
        return Object.fromEntries(Object.entries(value as object).map(([name, text]) => [name, fields(text)]));
      }
      const copy = getServerMessages(locale);
      const base = getServerMessages('en');
      expect(fields(copy)).toEqual(fields(base));
      expect(fields(await loadKeysUiStrings(locale))).toEqual(fields(await loadKeysUiStrings('en')));
      expect(copy.chat.starterImagine.startsWith('/imagine ')).toBe(true);
      if (locale === 'en') return;
      expect(copy.chat.starterImagine).not.toBe(base.chat.starterImagine);
      expect(copy.home.upstreamOffline).not.toBe(base.home.upstreamOffline);
      for (const field of ['remoteHttp', 'localStdio', 'claudeConnectorStep'] as const) {
        expect(copy.extras.mcp[field]).not.toBe(base.extras.mcp[field]);
      }
    });

    it('emits distinct native titles, descriptions, OG locales, 13-way hreflang, and self-canonicals for all 168 combos', () => {
      for (const route of LOCALIZED_ROUTES) {
        const titles = new Set<string>();
        const enMeta = buildLocalizedRouteMetadata(route, 'en');
        const enTitle =
          typeof enMeta.title === 'string'
            ? enMeta.title
            : enMeta.title && 'absolute' in enMeta.title
              ? enMeta.title.absolute
              : '';

        for (const locale of SUPPORTED_LOCALES) {
          const meta = buildLocalizedRouteMetadata(route, locale);
          const rawTitle =
            typeof meta.title === 'string'
              ? meta.title
              : meta.title && 'absolute' in meta.title
                ? meta.title.absolute
                : '';
          const desc = meta.description ?? '';

          expect(rawTitle.length, `title too short for ${locale} ${route}`).toBeGreaterThan(8);
          expect(rawTitle.length, `title too long for ${locale} ${route}`).toBeLessThanOrEqual(72);
          expect(desc.length, `desc too short for ${locale} ${route}`).toBeGreaterThan(30);
          expect(desc.length, `desc too long for ${locale} ${route}`).toBeLessThanOrEqual(165);
          expect(desc).not.toMatch(/\{[a-zA-Z]+\}/);
          expect(rawTitle).not.toMatch(/\{[a-zA-Z]+\}/);
          expect(meta.alternates?.canonical).toBe(localizePath(route, locale));
          expect(meta.alternates?.languages?.['x-default']).toBe(localizePath(route, 'en'));
          expect(Object.keys(meta.alternates?.languages ?? {})).toHaveLength(13);

          if (locale !== 'en') {
            expect(rawTitle, `untranslated title for ${locale} ${route}`).not.toBe(enTitle);
            expect(desc, `untranslated description for ${locale} ${route}`).not.toBe(
              enMeta.description,
            );
          }
          titles.add(rawTitle);
        }

        expect(titles.size, `expected 12 distinct titles for ${route}`).toBe(12);
      }
    });

    it('guarantees zero untranslated English leakage across extras & static pages for all 11 non-default locales', () => {
      const enMsg = getServerMessages('en');
      const enPages = getServerPagesCopy('en');

      for (const locale of NON_DEFAULT_LOCALES) {
        const msg = getServerMessages(locale);
        const pages = getServerPagesCopy(locale);

        expect(msg.landing.ch1Line1, `${locale}.landing.ch1Line1`).not.toBe(enMsg.landing.ch1Line1);
        expect(msg.extras.commandPalette.title, `${locale}.commandPalette.title`).not.toBe(
          enMsg.extras.commandPalette.title,
        );
        expect(msg.extras.chainDrawer.subtitle, `${locale}.chainDrawer.subtitle`).not.toBe(
          enMsg.extras.chainDrawer.subtitle,
        );
        expect(msg.extras.connect.failoverModes, `${locale}.connect.failoverModes`).not.toBe(
          enMsg.extras.connect.failoverModes,
        );
        expect(msg.extras.modelsUi.myAccessEmptyTitle, `${locale}.modelsUi.myAccessEmptyTitle`).not.toBe(
          enMsg.extras.modelsUi.myAccessEmptyTitle,
        );
        expect(pages.pricing.h1, `${locale}.pricing.h1`).not.toBe(enPages.pricing.h1);
        expect(pages.freeAiApi.h1, `${locale}.freeAiApi.h1`).not.toBe(enPages.freeAiApi.h1);
        expect(pages.sandbox.h1, `${locale}.sandbox.h1`).not.toBe(enPages.sandbox.h1);
        expect(pages.about.h1, `${locale}.about.h1`).not.toBe(enPages.about.h1);
        expect(pages.contact.h1, `${locale}.contact.h1`).not.toBe(enPages.contact.h1);
        expect(pages.security.h1, `${locale}.security.h1`).not.toBe(enPages.security.h1);
      }
    });
  });

  describe('3. Proxy redirects, Content-Language, and zero IP/Accept-Language auto-redirects', () => {
    it('redirects /en and /en/... with 308 while preserving query strings', () => {
      const rootEn = proxy(new NextRequest('https://wireseal.dev/en'));
      expect(rootEn.status).toBe(308);
      expect(rootEn.headers.get('location')).toBe('https://wireseal.dev/');

      const modelsEn = proxy(new NextRequest('https://wireseal.dev/en/pricing?ref=x'));
      expect(modelsEn.status).toBe(308);
      expect(modelsEn.headers.get('location')).toBe('https://wireseal.dev/pricing?ref=x');
    });

    it('redirects non-localized /<locale>/* paths with 308 to English canonical and persists UI locale cookie', () => {
      const guideJa = proxy(
        new NextRequest('https://wireseal.dev/ja/guides/free-claude-code-api?ref=x'),
      );
      expect(guideJa.status).toBe(308);
      expect(guideJa.headers.get('location')).toBe(
        'https://wireseal.dev/guides/free-claude-code-api?ref=x',
      );
      expect(guideJa.headers.get('set-cookie')).toContain('wireseal-lang=ja');
    });

    it('labels localized HTML and English Markdown by representation without redirecting by Accept-Language', () => {
      for (const locale of NON_DEFAULT_LOCALES) {
        const res = proxy(new NextRequest(`https://wireseal.dev/${locale}/pricing`));
        expect(res.status, `/${locale}/pricing`).toBe(200);
        expect(res.headers.get('content-language')).toBe(locale);
      }

      const enModels = proxy(
        new NextRequest('https://wireseal.dev/models', {
          headers: { 'accept-language': 'ar-SA,ar;q=0.9,ja;q=0.8' },
        }),
      );
      expect(enModels.status).toBe(200);
      expect(enModels.headers.get('location')).toBeNull();
      expect(enModels.headers.get('content-language')).toBe('en');

      const arMarkdown = proxy(
        new NextRequest('https://wireseal.dev/ar/free-ai-api', {
          headers: { accept: 'text/markdown' },
        }),
      );
      expect(arMarkdown.headers.get('x-middleware-rewrite')).toContain(
        '/api/markdown/ar/free-ai-api',
      );
      expect(arMarkdown.headers.get('content-language')).toBe('en');
    });
  });

  describe('4. SSR rendering for [locale] pages, AppShellFrame, Markdown & Sitemap', () => {
    it('exports static params for all 11 non-default locales and SSR-renders Persian & Arabic RTL HTML cleanly', async () => {
      expect(generateStaticParams()).toEqual(NON_DEFAULT_LOCALES.map((locale) => ({ locale })));

      const pageEl = await LocalizedHomePage({ params: Promise.resolve({ locale: 'fa' }) });
      const layoutEl = await LocaleLayout({
        params: Promise.resolve({ locale: 'fa' }),
        children: pageEl,
      });

      const html = renderToStaticMarkup(
        React.createElement(AppProviders, { modelCount: ALL_MODELS.length + MEDIA_MODELS.length, providerCount: UPSTREAM_PROVIDER_IDS.length }, layoutEl),
      );

      expect(html).toContain('lang="fa"');
      expect(html).toContain('dir="rtl"');
      expect(html).toContain(getServerMessages('fa').landing.ch1Line1);
      expect(html).not.toContain('aria-label="Mobile navigation"');
      expect(html).toContain('href="/fa/models"');
      expect(html).toContain('href="/fa/pricing"');
      expect(html).toContain('href="/fa/free-ai-api"');
      expect(html).toContain('href="/fa/security"');
      // Deep English-only hubs stay unprefixed
      expect(html).toContain('href="/guides"');

      // Verify Arabic RTL pricing page + Japanese free-ai-api page SSR directly
      mockNextHeadersState.pathname = '/ar/pricing';
      const arPricingEl = await LocalizedPricingPage({ params: Promise.resolve({ locale: 'ar' }) });
      const arLayout = await LocaleLayout({
        params: Promise.resolve({ locale: 'ar' }),
        children: arPricingEl,
      });
      // Wait for the dynamic frame and check the first HTML before any browser effects.
      const stream = await renderToReadableStream(
        React.createElement(AppProviders, null, React.createElement(AppShell, null, arLayout)),
      );
      await stream.allReady;
      const arHtml = await new Response(stream).text();
      expect(arHtml.match(/<main\b/g)).toHaveLength(1);
      expect(arHtml).toContain('href="/ar/models"');
      expect(arHtml).toContain(getServerMessages('ar').nav.models);
      expect(arHtml).toContain('lang="ar"');
      expect(arHtml).toContain('dir="rtl"');
      expect(arHtml).toContain(getServerPagesCopy('ar').pricing.h1);

      mockNextHeadersState.pathname = '/ja/free-ai-api';
      const jaPillarEl = await LocalizedFreeAiApiPage({
        params: Promise.resolve({ locale: 'ja' }),
      });
      const jaHtml = renderToStaticMarkup(jaPillarEl);
      expect(jaHtml).toContain(getServerPagesCopy('ja').freeAiApi.h1);
    });

    it('keeps AppShellFrame links localized on /ar/models and treats /ar/chat as full-height chat route', () => {
      const arModelsShell = renderToStaticMarkup(
        React.createElement(AppProviders, { modelCount: ALL_MODELS.length + MEDIA_MODELS.length, providerCount: UPSTREAM_PROVIDER_IDS.length }, React.createElement(LocaleRouteProvider, { locale: 'ar', initialMessages: getServerMessages('ar') }, React.createElement(AppShellFrame, { pathname: '/ar/models' }, React.createElement('div', null, 'Catalog')))),
      );

      expect(arModelsShell).toContain('href="/ar"');
      expect(arModelsShell).toContain('href="/ar/models"');
      expect(arModelsShell).toContain('href="/ar/chat"');
      expect(arModelsShell).toContain('href="/ar/keys"');
      expect(arModelsShell).toContain('href="/ar/verify"');
      expect(arModelsShell).toContain('href="/ar/connect"');
      expect(arModelsShell).toContain('href="/ar/status"');
      expect(arModelsShell).toContain('href="/ar/pricing"');
      expect(arModelsShell).toContain('href="/ar/security"');
      expect(arModelsShell).toContain('aria-current="page"');
      expect(arModelsShell).toContain('Legal and security links');

      const arChatShell = renderToStaticMarkup(
        React.createElement(AppProviders, { modelCount: ALL_MODELS.length + MEDIA_MODELS.length, providerCount: UPSTREAM_PROVIDER_IDS.length }, React.createElement(LocaleRouteProvider, { locale: 'ar', initialMessages: getServerMessages('ar') }, React.createElement(AppShellFrame, { pathname: '/ar/chat' }, React.createElement('div', null, 'Chat')))),
      );

      expect(arChatShell).not.toContain('Legal and security links');
    });

    it('emits all 143 localized sitemap URLs with 13-way hreflang alternates and serves 200 markdown for them', async () => {
      const entries = await sitemap();
      const byUrl = new Map(entries.map((entry) => [entry.url, entry]));

      for (const route of SITEMAP_LOCALIZED_ROUTES) {
        const enUrl = route === '/' ? 'https://wireseal.dev' : `https://wireseal.dev${route}`;
        const enEntry = byUrl.get(enUrl);
        expect(enEntry?.alternates?.languages?.fa).toBe(
          `https://wireseal.dev${localizePath(route, 'fa')}`,
        );
        expect(enEntry?.alternates?.languages?.ar).toBe(
          `https://wireseal.dev${localizePath(route, 'ar')}`,
        );
        expect(enEntry?.alternates?.languages?.ja).toBe(
          `https://wireseal.dev${localizePath(route, 'ja')}`,
        );
        expect(enEntry?.alternates?.languages?.['x-default']).toBe(enUrl);
        expect(Object.keys(enEntry?.alternates?.languages ?? {})).toHaveLength(13);

        for (const locale of NON_DEFAULT_LOCALES) {
          const locPath = localizePath(route, locale);
          const locUrl = `https://wireseal.dev${locPath}`;
          const locEntry = byUrl.get(locUrl);
          expect(locEntry, `missing sitemap entry ${locUrl}`).toBeDefined();
          expect(locEntry?.alternates?.languages?.en).toBe(enUrl);
          expect(locEntry?.alternates?.languages?.[locale]).toBe(locUrl);
          expect(Object.keys(locEntry?.alternates?.languages ?? {})).toHaveLength(13);

          const md = renderRouteMarkdown(locPath);
          expect(md.status, `expected 200 markdown for ${locPath}`).toBe(200);
          expect(md.locale).toBe('en');
          expect(md.markdown).toContain('Language Notice');
        }
      }

      // /keys stays excluded across all locales
      for (const locale of NON_DEFAULT_LOCALES) {
        expect(byUrl.has(`https://wireseal.dev/${locale}/keys`)).toBe(false);
      }

      // Unknown /<locale>/* path still returns 404 from markdown renderer
      expect(renderRouteMarkdown('/ar/does-not-exist').status).toBe(404);
    });

    it('sets Content-Language and private no-store headers for all 12 locales in wrap-open-next-edge-cache', async () => {
      const mod = await import(
        pathToFileURL(resolve(import.meta.dirname, '../../../scripts/wrap-open-next-edge-cache.mjs'))
          .href
      );

      expect(mod.resolveLocalizedRouteLanguage('/')).toBe('en');
      expect(mod.resolveLocalizedRouteLanguage('/pricing')).toBe('en');
      expect(mod.resolveLocalizedRouteLanguage('/fa')).toBe('fa');
      expect(mod.resolveLocalizedRouteLanguage('/ar/pricing')).toBe('ar');
      expect(mod.resolveLocalizedRouteLanguage('/ja/free-ai-api')).toBe('ja');
      expect(mod.resolveLocalizedRouteLanguage('/de/observatory')).toBe('de');
      expect(mod.resolveLocalizedRouteLanguage('/tr/keys')).toBe('tr');
      expect(mod.resolveLocalizedRouteLanguage('/ko/chat')).toBe('ko');
      expect(mod.resolveLocalizedRouteLanguage('/guides/free-claude-code-api')).toBeNull();

      const hEn = new Headers({ 'content-type': 'text/html; charset=utf-8' });
      mod.ensureHtmlAgentAndSecurityHeaders(hEn, '/');
      expect(hEn.get('content-language')).toBe('en');

      const hAr = new Headers({ 'content-type': 'text/html; charset=utf-8' });
      mod.ensureHtmlAgentAndSecurityHeaders(hAr, '/ar/pricing');
      expect(hAr.get('content-language')).toBe('ar');

      const src = mod.buildWrapperSource('v5-test', ['/ar/pricing', '/ja/free-ai-api']);
      expect(src).toContain('"/ar/pricing"');
      expect(src).toContain('"/ja/free-ai-api"');
      expect(src).toContain('stripLocalePrefixInWorker');
    });
  });
});
