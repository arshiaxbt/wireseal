// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

globalThis.React = React;
import { SUPPORTED_LOCALES } from '@/lib/i18n/types';
import { getServerMessages } from '@/lib/i18n/server';
import { getReceiptPermalinkCopy } from '@/lib/receipt-permalink-i18n';
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { AppProviders } from '@/components/app-providers';
import { VerifySkeleton } from '@/components/workspace-skeletons';
import { GET as getModels } from '@/app/api/models/route';
import { MODEL_FAMILY_HUBS } from '@/app/free/family-catalog';
import { GUIDE_PAGES } from '@/lib/seo-guides-data';

const WEB_ROOT = resolve(import.meta.dirname, '../../..');

describe('Phase 2 web fixes: SSR tabs, 12-locale labels, /login redirect, /api/models?limit & SEO CTR', () => {
  it('localizes receiptVerifierTab and kyotoLabTab across all 12 locales and clarifies 404 sampling hint', () => {
    const enCopy = getReceiptPermalinkCopy('en');
    for (const locale of SUPPORTED_LOCALES) {
      const copy = getReceiptPermalinkCopy(locale);
      expect(copy.receiptVerifierTab.length, locale).toBeGreaterThan(2);
      expect(copy.kyotoLabTab.length, locale).toBeGreaterThan(2);
      if (locale !== 'en') {
        expect(copy.receiptVerifierTab, `${locale} receiptVerifierTab`).not.toBe(
          enCopy.receiptVerifierTab,
        );
        expect(copy.kyotoLabTab, `${locale} kyotoLabTab`).not.toBe(enCopy.kyotoLabTab);
      }
    }
    expect(enCopy.noSavedReceiptNote).toContain('X-Wireseal-Persist-Receipt: true');
    expect(getReceiptPermalinkCopy('fa').noSavedReceiptNote).toContain('X-Wireseal-Persist-Receipt: true');
    expect(getReceiptPermalinkCopy('ar').noSavedReceiptNote).toContain('X-Wireseal-Persist-Receipt: true');
  });

  it('renders real localized ViewModeTabs links inside VerifySkeleton SSR HTML', () => {
    const faMessages = getServerMessages('fa');
    const html = renderToStaticMarkup(
      React.createElement(AppProviders, {
        modelCount: ALL_MODELS.length + MEDIA_MODELS.length,
        providerCount: UPSTREAM_PROVIDER_IDS.length,
        children: React.createElement(VerifySkeleton, {
          copy: faMessages.verify,
          loading: faMessages.common.loading,
          locale: 'fa',
        }),
      }),
    );
    expect(html).toContain('href="/fa/verify"');
    expect(html).toContain('href="/kyoto"');
    expect(html).toContain(getReceiptPermalinkCopy('fa').receiptVerifierTab);
    expect(html).toContain(getReceiptPermalinkCopy('fa').kyotoLabTab);
  });

  it('honors bounded ?limit= on GET /api/models while preserving totalModels and full default', async () => {
    const offline = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 503 }));
    onTestFinished(() => { offline.mockRestore(); });
    const fullRes = await getModels(new Request('https://wireseal.dev/api/models'));
    expect(fullRes.status).toBe(200);
    const fullJson = (await fullRes.json()) as { models: unknown[]; totalModels: number };
    expect(fullJson.models.length).toBeGreaterThan(1);
    expect(fullJson.totalModels).toBe(fullJson.models.length);

    const limitedRes = await getModels(new Request('https://wireseal.dev/api/models?limit=1'));
    expect(limitedRes.status).toBe(200);
    const limitedJson = (await limitedRes.json()) as { models: unknown[]; totalModels: number };
    expect(limitedJson.models.length).toBe(1);
    expect(limitedJson.totalModels).toBe(fullJson.totalModels);

    const invalidRes = await getModels(new Request('https://wireseal.dev/api/models?limit=0'));
    const invalidJson = (await invalidRes.json()) as { models: unknown[] };
    expect(invalidJson.models.length).toBe(fullJson.models.length);
  });

  it('redirects /login and localized /:locale/login to /keys in next.config.ts', () => {
    const cfg = readFileSync(resolve(WEB_ROOT, 'next.config.ts'), 'utf8');
    expect(cfg).toContain("source: '/login'");
    expect(cfg).toContain("destination: '/keys'");
    expect(cfg).toContain("source: '/:locale(fa|zh|es|ja|ko|de|fr|pt|ru|ar|tr)/login'");
    expect(cfg).toContain("destination: '/:locale/keys'");
  });

  it('sharpens GSC CTR titles & descriptions on deepseek-api and free-claude-code-api', () => {
    const deepseek = MODEL_FAMILY_HUBS.find((h) => h.family === 'deepseek-api');
    expect(deepseek).toBeDefined();
    expect(deepseek!.title.length + ' · Wireseal'.length).toBeLessThanOrEqual(65);
    expect(deepseek!.metaDescription).toMatch(/without a credit card/i);

    const claudeGuide = GUIDE_PAGES.find((g) => g.slug === 'free-claude-code-api');
    expect(claudeGuide).toBeDefined();
    expect(claudeGuide!.title).toContain('ANTHROPIC_BASE_URL');
    expect(claudeGuide!.title.length + ' · Wireseal'.length).toBeLessThanOrEqual(65);
    expect(claudeGuide!.metaDescription).toContain('ANTHROPIC_BASE_URL');
    expect(claudeGuide!.metaDescription).toContain('ANTHROPIC_API_KEY');
  });
});
