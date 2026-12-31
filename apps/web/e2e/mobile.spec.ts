// SPDX-License-Identifier: AGPL-3.0-only
import type { ObservatorySnapshot } from '../src/lib/observatory-snapshot';
import { getServerMessages } from '../src/lib/i18n/server';
import { expect, test, type Page } from '@playwright/test';
import { fa } from '../src/lib/i18n/locales/fa';
import {
  getLocaleDirection,
  LOCALE_COOKIE_NAME,
  LOCALE_META,
  SUPPORTED_LOCALES,
  type Locale,
} from '../src/lib/i18n/types';
import { localizePath } from '../src/lib/i18n/routing';

const routes = [
  '/',
  '/models',
  '/chat',
  '/keys',
  '/connect',
  '/status',
  '/developers',
  '/observatory',
  '/verify',
  '/providers',
  '/guides',
  '/pricing',
];
const controls = ['button', 'textbox', 'searchbox', 'combobox', 'checkbox'] as const;

test.use({
  viewport: { width: 375, height: 812 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: 'reduce',
});

async function visit(page: Page, locale: Locale, route: string): Promise<string> {
  const targetRoute = localizePath(route, locale);
  const publication = route === '/status' ? 'stale' : route === '/verify' ? 'pending'
    : route === '/observatory' ? 'overdue' : null;
  if (publication) {
    // Exercise time-based labels and layout without calling a live gateway from CI.
    const now = Date.now();
    const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
    await page.route('**/v1/transparency/publication', r => r.fulfill({ json: {
      observedAt: ago(0), pendingKnown: true, status: 'current',
      checkpoint: { treeSize: 123456789, storedAt: ago(publication === 'stale' ? 45 : 10) },
      oldestPendingAt: publication === 'stale' ? null : ago(publication === 'pending' ? 3 : 35),
    } }));
  }
  const url = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000';
  await page.context().addCookies([{ name: LOCALE_COOKIE_NAME, value: locale, url }]);
  const response = await page.goto(targetRoute, { waitUntil: 'domcontentloaded' });
  expect(response?.status()).toBe(200);

  // The inline script sets html.lang before React loads the locale bundle.
  const language = LOCALE_META[locale].nativeName;
  await expect(page.locator(`button[aria-label$="${language}"]:visible`).first()).toBeVisible();
  await expect(page.locator('main').first()).toBeVisible();
  if (publication) {
    const status = page.locator(`[data-publication="${publication}"]`);
    await expect(status.getByText(getServerMessages(locale).extras.publication[publication], { exact: true })).toBeVisible();
    await expect(status.getByText('#123456789')).toBeVisible();
  }
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  return targetRoute;
}

for (const locale of SUPPORTED_LOCALES) {
  for (const route of routes) {
    test(`${locale} ${route} fits at 375px and exposes named controls`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      const targetRoute = await visit(page, locale, route);

      const layout = await page.evaluate(() => {
        const html = document.documentElement;
        const main = document.querySelector('main')!;
        return {
          path: location.pathname,
          lang: html.lang,
          dir: getComputedStyle(html).direction,
          overflow: Math.max(
            html.scrollWidth - html.clientWidth,
            main.scrollWidth - main.clientWidth,
          ),
        };
      });
      expect(layout).toEqual({
        path: targetRoute,
        lang: locale,
        dir: getLocaleDirection(locale),
        overflow: 0,
      });
      for (const role of controls) {
        expect(await page.getByRole(role, { name: /^$/ }).count(), `Unnamed ${role}`).toBe(0);
      }
      expect(errors).toEqual([]);
    });
  }

  test(`${locale} /observatory fits long model IDs and copies the Merkle command at 375px`, async ({
    page,
  }) => {
    const { observatory, common } = getServerMessages(locale);
    const modelId = `test/${'long-model-id-'.repeat(12)}`;
    const clean = {
      modelId: 'test/matched',
      provider: 'matched',
      observedCalls24h: 4,
      modelMatchPct: 100,
      silentSwapCount24h: 0,
    };
    const flagged = {
      modelId,
      provider: 'flagged',
      observedCalls24h: 4,
      modelMatchPct: 75,
      silentSwapCount24h: 1,
      receiptId: 'test-swap',
    };
    const lowMatches = ['a', 'b', 'c'].map((provider) => ({
      ...clean,
      provider,
      modelId: `test/${provider}`,
      modelMatchPct: 98,
      observedCalls24h: 50,
    }));
    let integrity = [clean, flagged, ...lowMatches];
    await page.route('**/api/observatory', (route) =>
      route.fulfill({
        json: {
          generated_at: new Date().toISOString(),
          window: '24h',
          data_source: 'receipt-store',
          summary: {
            total_providers: 0, zdr_providers: 0, oauth_providers: 0, observed_providers_24h: 0,
            total_observed_calls_24h: 0, global_success_rate_pct: null, global_429_rate_pct: null,
            median_ttft_ms: null,
          },
          providers: [],
          fastest_routes: [],
          integrity_routes: integrity,
        } satisfies ObservatorySnapshot,
      }),
    );
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await visit(page, locale, '/observatory');
    const tracker = page.getByRole('region', { name: observatory.integrityTitle });
    const refresh = page.getByRole('button', { name: observatory.refresh, exact: true });
    await refresh.click();
    const model = tracker.getByText(modelId, { exact: true });
    await expect(model).toBeVisible();
    await expect(tracker.getByText(clean.modelId, { exact: true })).toBeVisible();
    await expect(tracker.getByText('test/c', { exact: true })).toHaveCount(0);
    await tracker.getByRole('button', { name: observatory.showAll }).click();
    await expect(tracker.getByText('test/c', { exact: true })).toBeVisible();
    await expect(tracker.getByRole('link')).toHaveAttribute(
      'href',
      localizePath('/verify?receipt=test-swap', locale),
    );
    expect(
      await model.evaluate((el) => ({
        direction: getComputedStyle(el).direction,
        truncated:
          el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis',
      })),
    ).toEqual({ direction: 'ltr', truncated: true });
    expect(
      await tracker.evaluate((section) => {
        const html = document.documentElement;
        const main = section.closest('main')!;
        return Math.max(...[html, main, section].map((el) => el.scrollWidth - el.clientWidth));
      }),
    ).toBe(0);
    await tracker.getByRole('button', { name: observatory.copyLogCommand }).click();
    await expect(tracker.getByRole('button', { name: common.copied })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'npx wireseal-verify log-verify --api https://api.wireseal.dev',
    );

    integrity = [clean];
    await refresh.click();
    await expect(tracker.getByText(observatory.noSwaps)).toBeVisible();
    integrity = [];
    await refresh.click();
    await expect(tracker.getByText(observatory.awaitingChecks)).toBeVisible();
    await expect(tracker.getByText(observatory.noSwaps)).toHaveCount(0);
  });
}

test('media selections honor the current motion setting after hydration', async ({ page }) => {
  await visit(page, 'en', '/models?tab=image');
  await page.locator('[data-media-row]').first().waitFor({ state: 'visible' });
  await page.evaluate(() => {
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (options) {
      if (this.hasAttribute('data-media-row') && typeof options === 'object') {
        document.documentElement.dataset.mediaScroll = options.behavior;
      } else {
        original.call(this, options);
      }
    };
  });

  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    await page.emulateMedia({ reducedMotion });
    await page.evaluate(() => {
      delete document.documentElement.dataset.mediaScroll;
      const modelId = document.querySelector<HTMLElement>('[data-media-row]')?.dataset.mediaRow;
      window.dispatchEvent(new CustomEvent('wireseal:select-model', {
        detail: { modelId, tabGroup: 'image' },
      }));
    });
    await page.waitForFunction(() => Boolean(document.documentElement.dataset.mediaScroll));
    const behavior = await page.evaluate(() => document.documentElement.dataset.mediaScroll);
    expect(behavior).toBe(reducedMotion === 'reduce' ? 'auto' : 'smooth');
  }
});

test('Persian Observatory keeps coverage values aligned with their labels', async ({ page }) => {
  await visit(page, 'fa', '/observatory');
  const coverage = page.locator(
    `main section :text-is("${fa.observatory.kpiProviderCoverage}") + div`,
  );
  const alignment = await coverage.evaluate((value) => {
    const range = document.createRange();
    range.selectNodeContents(value);
    return value.getBoundingClientRect().right - range.getBoundingClientRect().right;
  });
  expect(alignment).toBeLessThanOrEqual(1);
});

for (const dialog of ['key', 'proof', 'compare']) {
  test(`Persian ${dialog} dialog aligns LTR model names on the right`, async ({ page }) => {
    await visit(page, 'fa', '/models');
    if (dialog === 'key') {
      await page
        .locator('[data-workspace-strip]')
        .getByRole('button', { name: fa.common.getKey })
        .click();
    } else if (dialog === 'proof') {
      await page.locator('[data-model-row] button[aria-expanded=false]').first().click();
      await page.getByRole('button', { name: fa.home.signedReceipt, exact: true }).first().click();
    } else {
      await page.locator('[data-compare-toggle]').first().click();
      await page.locator('[data-compare-launch]').click();
    }
    const model = page
      .locator(dialog === 'compare' ? '[role=dialog] h3' : '[role=dialog] h2')
      .first();
    await expect(model).toBeVisible();
    const styles = await model.evaluate((heading) => ({
      dialog: getComputedStyle(heading.closest('[role=dialog]')!).direction,
      model: getComputedStyle(heading).direction,
      align: getComputedStyle(heading).textAlign,
    }));
    expect(styles).toEqual({ dialog: 'rtl', model: 'ltr', align: 'right' });
  });
}

test('Spanish comparison button fits both its icon and label', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await visit(page, 'es', '/models');
  const nextModel = page.locator('[data-compare-toggle][aria-pressed=false]').first();
  await nextModel.click();
  await nextModel.click();
  const button = page.locator('[data-compare-launch]');
  await expect(button).toBeVisible();
  await expect(page.locator('[data-chain-launch]')).toBeVisible();
  expect(
    await page.locator('[data-compare-dock]').evaluate((dock) => {
      const rect = dock.getBoundingClientRect();
      const nav = document.querySelector('nav.fixed.bottom-0')!;
      return (
        rect.left >= 0 && rect.right <= innerWidth && rect.bottom < nav.getBoundingClientRect().top
      );
    }),
  ).toBe(true);
  const { inset, iconWidth, iconHeight } = await button.evaluate((element) => {
    const label = element.querySelector('span')!;
    const icon = element.querySelector('svg')!.getBoundingClientRect();
    return {
      inset: element.getBoundingClientRect().right - label.getBoundingClientRect().right,
      iconWidth: icon.width,
      iconHeight: icon.height,
    };
  });
  expect(inset).toBeGreaterThan(4);
  expect(iconWidth).toBe(iconHeight);
});

for (const [locale, route] of [['ar', '/status'], ['ru', '/status'], ['de', '/observatory']] as const) {
  test(`${locale} ${route} keeps the whole workspace title beside its actions or above them`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 812 });
    await visit(page, locale, route);
    const header = page.locator('[data-workspace-strip]');
    for (const element of [header, header.getByRole('heading')]) {
      expect(await element.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    }
  });
}
