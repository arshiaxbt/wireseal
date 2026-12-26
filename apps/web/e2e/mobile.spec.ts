// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test';
import { fa } from '../src/lib/i18n/locales/fa';
import {
  LOCALE_COOKIE_NAME,
  LOCALE_META,
  SUPPORTED_LOCALES,
  type Locale,
} from '../src/lib/i18n/types';

const routes = [
  '/', '/models', '/chat', '/keys', '/observatory', '/verify', '/providers', '/guides', '/pricing',
];
const controls = ['button', 'textbox', 'searchbox', 'combobox', 'checkbox'] as const;

test.use({
  viewport: { width: 375, height: 812 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: 'reduce',
});

async function visit(page: Page, locale: Locale, route: string) {
  const url = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000';
  await page.context().addCookies([{ name: LOCALE_COOKIE_NAME, value: locale, url }]);
  const response = await page.goto(route, { waitUntil: 'domcontentloaded' });
  expect(response?.status()).toBe(200);

  // The inline script sets html.lang before React loads the locale bundle.
  const language = LOCALE_META[locale].nativeName;
  await expect(page.locator(`button[aria-label$="${language}"]:visible`).first()).toBeVisible();
  await expect(page.locator('main').first()).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

for (const locale of SUPPORTED_LOCALES) {
  for (const route of routes) {
    test(`${locale} ${route} fits at 375px and exposes named controls`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await visit(page, locale, route);

      const layout = await page.evaluate(() => {
        const html = document.documentElement;
        const main = document.querySelector('main')!;
        return {
          path: location.pathname,
          lang: html.lang,
          dir: getComputedStyle(html).direction,
          overflow: Math.max(html.scrollWidth - html.clientWidth, main.scrollWidth - main.clientWidth),
        };
      });
      expect(layout).toEqual({
        path: route,
        lang: locale,
        dir: locale === 'fa' ? 'rtl' : 'ltr',
        overflow: 0,
      });
      for (const role of controls) {
        expect(await page.getByRole(role, { name: /^$/ }).count(), `Unnamed ${role}`).toBe(0);
      }
      expect(errors).toEqual([]);
    });
  }
}

test('Persian Observatory keeps coverage values aligned with their labels', async ({ page }) => {
  await visit(page, 'fa', '/observatory');
  const coverage = page.locator('main section :text-is("Provider Coverage") + div');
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
      await page.locator('nav[aria-label="Mobile navigation"] button').click();
    } else if (dialog === 'proof') {
      await page.locator('[data-model-row] button[aria-expanded=false]').first().click();
      await page.getByRole('button', { name: fa.home.signedReceipt, exact: true }).first().click();
    } else {
      await page.locator('[data-compare-toggle]').first().click();
      await page.locator('[data-compare-launch]').click();
    }
    const model = page.locator(dialog === 'compare' ? '[role=dialog] h3' : '[role=dialog] h2').first();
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
  await visit(page, 'es', '/models');
  const nextModel = page.locator('[data-compare-toggle][aria-pressed=false]').first();
  await nextModel.click();
  await nextModel.click();
  const button = page.locator('[data-compare-launch]');
  await expect(button).toBeVisible();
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
