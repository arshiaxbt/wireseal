// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { metadata as observatoryMetadata } from '@/app/observatory/page';
import { en } from '@/lib/i18n/locales/en';
import { fa } from '@/lib/i18n/locales/fa';
import { zh } from '@/lib/i18n/locales/zh';
import { es } from '@/lib/i18n/locales/es';
import { EN_KEYS_UI } from '@/components/keys-console-locales/en';
import { FA_KEYS_UI } from '@/components/keys-console-locales/fa';
import { ZH_KEYS_UI } from '@/components/keys-console-locales/zh';
import { ES_KEYS_UI } from '@/components/keys-console-locales/es';

const WEB_ROOT = resolve(import.meta.dirname, '../../..');

describe('V8.9 Web Graders A+, Persian RTL Polish & Anti-Slop', () => {
  it('sets strict non-HTML CSP, functional HTML fallback CSP, and tightened Permissions-Policy across config and edge wrapper', () => {
    const nextConfig = readFileSync(resolve(WEB_ROOT, 'next.config.ts'), 'utf8');
    const cspConfig = readFileSync(resolve(WEB_ROOT, 'src/lib/csp-config.ts'), 'utf8');
    expect(nextConfig).toContain('NON_HTML_CSP_HEADER');
    expect(cspConfig).toContain(
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
    );
    expect(nextConfig).toContain('HTML_CSP_HEADER');
    expect(nextConfig).toContain("source: '/api/:path*'");
    expect(nextConfig).toContain(
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    );

    const edgeWrapper = readFileSync(
      resolve(WEB_ROOT, 'scripts/wrap-open-next-edge-cache.mjs'),
      'utf8',
    );
    expect(edgeWrapper).not.toContain('"camera=(), microphone=(), geolocation=()"');
    expect(
      edgeWrapper.match(/camera=\(\), microphone=\(\), geolocation=\(\), payment=\(\), usb=\(\)/g)?.length,
    ).toBe(4);

    const mobileSpec = readFileSync(resolve(WEB_ROOT, 'e2e/mobile.spec.ts'), 'utf8');
    expect(mobileSpec).toContain('observatory.refresh');
    expect(mobileSpec).not.toContain("name: 'Refresh'");

    const headersFile = readFileSync(resolve(WEB_ROOT, 'public/_headers'), 'utf8');
    expect(headersFile).toContain(
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    );
    for (const asset of [
      '/manifest.webmanifest',
      '/favicon.ico',
      '/apple-touch-icon.png',
      '/og-image.png',
      '/icon.svg',
      '/icon-192.png',
      '/icon-512.png',
      '/icon-maskable-512.png',
    ]) {
      expect(headersFile).toContain(asset);
    }
    expect(headersFile).toContain('Cache-Control: public, max-age=86400, s-maxage=604800');
  });

  it('ships valid 192x192, 512x512, and separate maskable PWA icons in manifest.webmanifest', () => {
    for (const file of ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png']) {
      expect(existsSync(resolve(WEB_ROOT, 'public', file))).toBe(true);
    }
    const manifest = JSON.parse(
      readFileSync(resolve(WEB_ROOT, 'public/manifest.webmanifest'), 'utf8'),
    ) as {
      icons: Array<{ src: string; sizes: string; purpose?: string }>;
    };
    expect(manifest.icons.some((i) => i.src === '/icon-192.png' && i.sizes === '192x192' && i.purpose === 'any')).toBe(true);
    expect(manifest.icons.some((i) => i.src === '/icon-512.png' && i.sizes === '512x512' && i.purpose === 'any')).toBe(true);
    expect(manifest.icons.some((i) => i.src === '/icon-maskable-512.png' && i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);
    expect(manifest.icons.every((i) => i.purpose !== 'any maskable')).toBe(true);
  });

  it('keeps /observatory SEO title <= 58 chars, description <= 155 chars, and og:type website', () => {
    const rawTitle =
      typeof observatoryMetadata.title === 'string'
        ? observatoryMetadata.title
        : (observatoryMetadata.title as { default?: string } | undefined)?.default ?? '';
    expect(`${rawTitle} · Wireseal`.length).toBeLessThanOrEqual(58);
    expect((observatoryMetadata.description ?? '').length).toBeLessThanOrEqual(155);
    expect((observatoryMetadata.openGraph as { type?: string } | undefined)?.type).toBe('website');
  });

  it('adds BreadcrumbList and WebApplication JSON-LD to /chat and SSR slimDirectory to /models', () => {
    const chatPage = readFileSync(resolve(WEB_ROOT, 'src/app/chat/page.tsx'), 'utf8');
    expect(chatPage).toContain("'@type': 'BreadcrumbList'");
    expect(chatPage).toContain("'@type': 'WebApplication'");

    const modelsPage = readFileSync(resolve(WEB_ROOT, 'src/app/models/page.tsx'), 'utf8');
    expect(modelsPage).toContain('export const revalidate = 60');
    expect(modelsPage).toContain('toSlimDirectoryPayload(await getWiresealDirectoryData())');
  });

  it('localizes /observatory top half, trims anti-slop copy, and fixes Persian orthography', () => {
    for (const bundle of [en, fa, zh, es]) {
      expect(bundle.observatory.title.length).toBeGreaterThan(0);
      expect(bundle.observatory.kpiObservedCalls.length).toBeGreaterThan(0);
      expect(bundle.observatory.kpiProviderCoverage.length).toBeGreaterThan(0);
      expect(bundle.observatory.kpiGlobalSuccess.length).toBeGreaterThan(0);
      expect(bundle.observatory.kpiGlobal429.length).toBeGreaterThan(0);
    }
    expect(en.observatory.integrityTitle).toBe('Model Integrity');
    expect(en.observatory.swapAlerts).toBe('Silent-swap alerts');
    expect(EN_KEYS_UI.advisorTitle).toBe('Pool Advisor');

    for (const ui of [EN_KEYS_UI, FA_KEYS_UI, ZH_KEYS_UI, ES_KEYS_UI]) {
      expect(ui.oauthOpenRouterSub.length).toBeGreaterThan(0);
      expect(ui.oauthBazaarLinkSub.length).toBeGreaterThan(0);
      expect(ui.oauthOrcaRouterSub.length).toBeGreaterThan(0);
    }

    const faLocaleSrc = readFileSync(resolve(WEB_ROOT, 'src/lib/i18n/locales/fa.ts'), 'utf8');
    const faKeysSrc = readFileSync(
      resolve(WEB_ROOT, 'src/components/keys-console-locales/fa.ts'),
      'utf8',
    );
    expect(faLocaleSrc).not.toContain('بروزرسانی');
    expect(faKeysSrc).not.toContain('بروزرسانی');
    expect(FA_KEYS_UI.autoRefreshLabel).toBe('به‌روزرسانی خودکار');
  });
});
