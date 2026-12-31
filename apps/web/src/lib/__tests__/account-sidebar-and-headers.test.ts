// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import nextConfig from '../../../next.config';
import { GET as getLlmsTxt } from '@/app/llms.txt/route';
import { GET as getLlmsFullTxt } from '@/app/llms-full.txt/route';
import { GET as getPricingMd } from '@/app/pricing.md/route';
import { GET as getOpenApi } from '@/app/openapi.json/route';
import { MODEL_FAMILY_HUBS } from '@/app/free/family-catalog';
import { MULTIMODAL_HUB_LIST } from '@/app/free/modality-hub';
import { AppProviders } from '@/components/app-providers';
import { AppShellFrame } from '@/components/app-shell-frame';
import { SUPPORTED_LOCALES } from '@/lib/i18n';
import { getServerMessages } from '@/lib/i18n/server';
import { getAccountCopy } from '@/lib/i18n/account-copy';
import { LocaleRouteProvider } from '@/lib/i18n/context';
import { getServerPagesCopy } from '@/lib/i18n/pages';

(globalThis as { React?: typeof React }).React = React;

const sessionState = vi.hoisted(() => ({
  user: null as { id: string; name?: string | null; email?: string | null } | null,
}));

vi.mock('@/lib/auth-client', () => ({
  useSession: () => ({
    data: sessionState.user ? { user: sessionState.user } : null,
    isPending: false,
    refetch: vi.fn(),
  }),
}));

function renderShell(pathname: string, locale: 'en' | 'fa' | 'ar' = 'en'): string {
  return renderToStaticMarkup(
    React.createElement(
      AppProviders,
      {
        modelCount: ALL_MODELS.length + MEDIA_MODELS.length,
        providerCount: UPSTREAM_PROVIDER_IDS.length,
      },
      React.createElement(
        LocaleRouteProvider,
        { locale, initialMessages: getServerMessages(locale) },
        React.createElement(AppShellFrame, { pathname }, React.createElement('div', null, 'Body')),
      ),
    ),
  );
}

describe('Sidebar Account icon & minimal label contract', () => {
  it('shows minimal User icon + Account without initials, name, or email when signed in', () => {
    sessionState.user = {
      id: 'usr_real_1',
      name: 'Arshia Rezaei',
      email: 'arshia@example.com',
    };

    const enHtml = renderShell('/models', 'en');
    expect(enHtml).toContain('data-nav-account="true"');
    expect(enHtml).toContain('aria-label="Account"');
    expect(enHtml).toContain('>Account<');
    expect(enHtml).not.toContain('Arshia Rezaei');
    expect(enHtml).not.toContain('arshia@example.com');
    expect(enHtml).not.toContain('>AR<');
    expect(enHtml).not.toContain('data-account-pending-dot="true"');

    const faHtml = renderShell('/fa/models', 'fa');
    expect(faHtml).toContain('aria-label="حساب کاربری"');
    expect(faHtml).toContain('>حساب کاربری<');
    expect(faHtml).not.toContain('Arshia Rezaei');
    expect(faHtml).not.toContain('>AR<');

    const arHtml = renderShell('/ar/models', 'ar');
    expect(arHtml).toContain('aria-label="الحساب"');
    expect(arHtml).toContain('>الحساب<');
  });

  it('keeps minimal Account label + subtle pending dot only when legacy email verification is pending', () => {
    sessionState.user = {
      id: 'usr_legacy_1',
      name: 'OpenRouter User',
      email: 'openrouter_legacy@oauth.wireseal.dev',
    };

    const html = renderShell('/models', 'en');
    expect(html).toContain('data-nav-account="true"');
    expect(html).toContain('data-account-pending-dot="true"');
    expect(html).toContain('aria-label="Account (Verify email)"');
    expect(html).toContain('>Account<');
    expect(html).not.toContain('OpenRouter User');
    expect(html).not.toContain('openrouter_legacy@oauth.wireseal.dev');
    expect(html).not.toContain('>OR<');
  });

  it('shows Sign in without pending dot when signed out', () => {
    sessionState.user = null;

    const html = renderShell('/models', 'en');
    expect(html).toContain('data-nav-account="true"');
    expect(html).toContain('aria-label="Sign in"');
    expect(html).toContain('>Sign in<');
    expect(html).not.toContain('data-account-pending-dot="true"');
  });
});

describe('Account SSR noindex headers & localized error copy', () => {
  it('enforces X-Robots-Tag: noindex, nofollow and Cache-Control: private, no-store on /account and /:locale/account', async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const expectedSources = [
      '/account',
      '/account/:path*',
      '/:locale(fa|zh|es|ja|ko|de|fr|pt|ru|ar|tr)/account',
      '/:locale(fa|zh|es|ja|ko|de|fr|pt|ru|ar|tr)/account/:path*',
    ];

    for (const source of expectedSources) {
      const rule = rules.find((entry) => entry.source === source);
      expect(rule, `Missing next.config.ts headers() entry for ${source}`).toBeDefined();
      const map = new Map(rule!.headers.map((h) => [h.key.toLowerCase(), h.value]));
      expect(map.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(map.get('cache-control')).toBe('private, no-store, max-age=0');
    }
  });

  it('provides clean localized OAuth error strings across all 12 locales with zero em-dashes', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const copy = getAccountCopy(locale);
      expect(copy.verifiedEmailRequiredError.length).toBeGreaterThan(20);
      expect(copy.disposableEmailError.length).toBeGreaterThan(20);
      expect(copy.verifiedEmailRequiredError).not.toContain('—');
      expect(copy.disposableEmailError).not.toContain('—');
    }

    const arCopy = getAccountCopy('ar');
    expect(arCopy.authUnavailable).toMatch(/[\u0600-\u06FF]/);
    expect(arCopy.authFailed).toMatch(/[\u0600-\u06FF]/);

    const faSecurity = getServerPagesCopy('fa').security;
    expect(faSecurity.receiptsBodyMid).toContain('مسیر راستی‌آزمایی');
  });

  it('publishes web-domain funding-manifest-urls, clean discovery links, and removes stale V5.0 modifier copy', async () => {
    const webRoot = resolve(import.meta.dirname, '../../..');
    const manifestUrls = readFileSync(
      resolve(webRoot, 'public/.well-known/funding-manifest-urls'),
      'utf8',
    );
    expect(manifestUrls).toBe('https://wireseal.dev/funding.json\n');

    const rules = (await nextConfig.headers?.()) ?? [];
    const fundingRule = rules.find((entry) => entry.source === '/.well-known/funding-manifest-urls');
    expect(fundingRule).toBeDefined();
    const fundingHeaders = new Map(fundingRule!.headers.map((h) => [h.key.toLowerCase(), h.value]));
    expect(fundingHeaders.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(fundingHeaders.get('x-robots-tag')).toBe('noindex, follow');

    const [llmsTxt, llmsFullTxt, pricingMd, openApiText] = await Promise.all(
      [getLlmsTxt(), getLlmsFullTxt(), getPricingMd(), getOpenApi()].map((res) =>
        res.then((r) => r.text()),
      ),
    );

    for (const doc of [llmsTxt, llmsFullTxt]) {
      expect(doc).toContain('https://github.com/arshiaxbt/wireseal/blob/main/COMMERCIAL-LICENSE.md');
      expect(doc).toContain('https://wireseal.dev/funding.json');
      expect(doc).toContain('https://status.wireseal.dev');
    }

    expect(pricingMd).toContain('GitHub, Google, or Email');
    expect(pricingMd).not.toContain('GitHub, Google, or X OAuth');

    const layoutSrc = readFileSync(resolve(webRoot, 'src/app/layout.tsx'), 'utf8');
    expect(layoutSrc).not.toMatch(/composable v5\.0/i);
    expect(openApiText).not.toMatch(/composable v5\.0/i);
  });

  it('keeps /status scope breakdown non-redundant across all 12 locales and removes em-dashes from /free/* headlines', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const scope = getServerMessages(locale).extras.modelsUi.catalogScopeTemplate;
      expect(scope, locale).not.toContain('{total}');
      expect(scope, locale).toContain('{llms}');
      expect(scope, locale).toContain('{media}');
    }
    for (const hub of MODEL_FAMILY_HUBS) {
      expect(hub.headline, hub.family).not.toContain('—');
      expect(hub.headline, hub.family).toContain(':');
    }
    for (const hub of MULTIMODAL_HUB_LIST) {
      expect(hub.headline, hub.slug).not.toContain('—');
      expect(hub.headline, hub.slug).toContain(':');
    }
  });
});
