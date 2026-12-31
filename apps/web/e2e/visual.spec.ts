// SPDX-License-Identifier: AGPL-3.0-only
import { argosScreenshot } from '@argos-ci/playwright';
import { expect, test, type Page } from '@playwright/test';

interface VisualTarget {
  readonly name: string;
  readonly route: string;
  readonly readySelector: string;
  readonly expectedLang: string;
  readonly expectedDir: 'ltr' | 'rtl';
}

const VISUAL_TARGETS: readonly VisualTarget[] = [
  {
    name: 'home-dark',
    route: '/',
    readySelector: 'main h1',
    expectedLang: 'en',
    expectedDir: 'ltr',
  },
  {
    name: 'models-dark',
    route: '/models',
    readySelector: '[data-model-row]',
    expectedLang: 'en',
    expectedDir: 'ltr',
  },
  {
    name: 'chat-dark',
    route: '/chat',
    readySelector: 'main h1',
    expectedLang: 'en',
    expectedDir: 'ltr',
  },
  {
    name: 'keys-dark',
    route: '/keys',
    readySelector: 'main [data-signin-card="true"]',
    expectedLang: 'en',
    expectedDir: 'ltr',
  },
  {
    name: 'account-dark',
    route: '/account',
    readySelector: 'main [data-signin-card="true"]',
    expectedLang: 'en',
    expectedDir: 'ltr',
  },
  {
    name: 'account-fa-rtl',
    route: '/fa/account',
    readySelector: 'main [data-signin-card="true"]',
    expectedLang: 'fa',
    expectedDir: 'rtl',
  },
];

async function prepareDeterministicDarkPage(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    try {
      localStorage.setItem('wireseal-theme', 'dark');
      localStorage.removeItem('wireseal-sidebar-expanded');
    } catch {
      // ignore restricted storage contexts
    }
  });
}

test.describe('Wireseal Visual Regression Snapshots (Argos CI)', () => {
  for (const target of VISUAL_TARGETS) {
    test(`captures deterministic snapshot: ${target.name}`, async ({ page }) => {
      await prepareDeterministicDarkPage(page);

      const response = await page.goto(target.route, { waitUntil: 'load' });
      expect(response, `Expected HTTP response for ${target.route}`).toBeTruthy();
      expect(response!.status(), `Expected < 400 HTTP status for ${target.route}`).toBeLessThan(400);

      await expect(page.locator('html')).toHaveAttribute('lang', target.expectedLang);
      await expect(page.locator('html')).toHaveAttribute('dir', target.expectedDir);
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(page.locator('main').first()).toBeVisible();
      await expect(page.locator(target.readySelector).first()).toBeVisible();

      await page.evaluate(async () => {
        if (document.fonts && 'ready' in document.fonts) {
          await document.fonts.ready;
        }
      });

      await argosScreenshot(page, target.name, {
        fullPage: false,
        stabilize: true,
        disableHover: true,
      });
    });
  }
});
