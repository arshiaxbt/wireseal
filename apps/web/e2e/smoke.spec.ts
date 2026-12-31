// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test';

const SMOKE_ROUTES = [
  '/',
  '/models',
  '/chat',
  '/keys',
  '/connect',
  '/verify',
  '/status',
  '/kyoto',
  '/developers/reference',
  '/observatory',
  '/free-tts-api',
  '/free/deepseek-api',
] as const;

async function runOptionalAxeScan(page: Page, route: string): Promise<void> {
  try {
    const axeMod = await import('@axe-core/playwright');
    const AxeBuilder = axeMod.default;
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const blocking = results.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious',
    );
    expect(
      blocking.map((v) => {
        const targets = v.nodes
          .slice(0, 2)
          .map((n) => n.target.join(' '))
          .join('; ');
        return `${v.id} (${v.impact}): ${v.description}${targets ? ` [${targets}]` : ''}`;
      }),
      `Blocking axe accessibility violations on ${route}`,
    ).toEqual([]);
  } catch (err) {
    // Only ignore missing @axe-core/playwright in local dev runs — never skip silently in CI
    const msg = err instanceof Error ? err.message : String(err);
    if (
      Boolean(process.env.CI) ||
      (!msg.includes('Cannot find package') && !msg.includes('Cannot find module'))
    ) {
      throw err;
    }
  }
}

test.describe('Wireseal Portal E2E Smoke & Accessibility Suite', () => {
  for (const route of SMOKE_ROUTES) {
    test(`renders ${route} cleanly with landmarks, heading & zero uncaught errors`, async ({
      page,
    }) => {
      const pageErrors: string[] = [];
      page.on('pageerror', (err) => {
        pageErrors.push(err.message);
      });

      const response = await page.goto(route, { waitUntil: 'domcontentloaded' });
      expect(response, `Expected HTTP response for ${route}`).toBeTruthy();
      expect(response!.status(), `Expected < 400 HTTP status for ${route}`).toBeLessThan(400);

      const title = await page.title();
      expect(title.trim().length, `Non-empty <title> on ${route}`).toBeGreaterThan(0);

      // Core accessibility landmarks & primary heading
      const mainLandmark = page.locator('main').first();
      await expect(mainLandmark).toBeVisible();

      const h1 = page.locator('h1').first();
      await expect(h1).toBeVisible();
      const h1Text = (await h1.textContent())?.trim() ?? '';
      expect(h1Text.length, `Non-empty <h1> text on ${route}`).toBeGreaterThan(0);

      // Basic DOM hygiene: valid <html lang> and zero missing alt on non-decorative <img>
      const domAudit = await page.evaluate(() => {
        const htmlLang = document.documentElement.lang?.trim() ?? '';
        const imgs = Array.from(document.querySelectorAll('img'));
        const missingAlt = imgs.filter(
          (img) =>
            !img.hasAttribute('alt') &&
            img.getAttribute('aria-hidden') !== 'true' &&
            img.getAttribute('role') !== 'presentation',
        ).length;
        return { htmlLang, missingAlt };
      });
      expect(domAudit.htmlLang.length, `Missing <html lang> on ${route}`).toBeGreaterThan(0);
      expect(domAudit.missingAlt, `Images missing alt text on ${route}`).toBe(0);

      await runOptionalAxeScan(page, route);

      expect(pageErrors, `Uncaught pageerror(s) on ${route}`).toEqual([]);
    });
  }

  for (const route of ['/models', '/connect', '/kyoto']) {
    test(`keeps short labels and touch targets accessible on narrow ${route}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 850 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto(route, { waitUntil: 'load' });
      await expect(page.locator('main').first()).toBeVisible();
      await runOptionalAxeScan(page, route);
      if (route === '/models') {
        const context = page.locator('[data-sort-col="context"]');
        await context.click();
        await expect(context).toHaveAttribute('aria-label', 'Context · Ctx (sorted descending)');
        await context.click();
        await expect(context).toHaveAttribute('aria-label', 'Context · Ctx (sorted ascending)');
      }
    });
  }

  test('redirects retired /playground route cleanly to /chat', async ({ page }) => {
    const response = await page.goto('/playground', { waitUntil: 'domcontentloaded' });
    expect(response).toBeTruthy();
    expect(response!.status()).toBeLessThan(400);
    const finalPathname = await page.evaluate(() => window.location.pathname);
    expect(finalPathname).toBe('/chat');
  });

  test('activates Persian (fa) locale cleanly at /fa with valid direction, URL-synced switcher & canonical redirects', async ({
    page,
  }) => {
    const response = await page.goto('/fa', { waitUntil: 'domcontentloaded' });
    expect(response).toBeTruthy();
    expect(response!.status()).toBeLessThan(400);

    await expect(page.locator('main').first()).toBeVisible();

    await page.waitForFunction(
      () => /[\u0600-\u06FF]/.test(document.body?.innerText ?? ''),
      undefined,
      { timeout: 10_000 },
    );

    const localeState = await page.evaluate(() => {
      const html = document.documentElement;
      const bodyText = document.body?.innerText ?? '';
      const hasPersianChars = /[\u0600-\u06FF]/.test(bodyText);
      const horizontalOverflow =
        document.documentElement.scrollWidth - document.documentElement.clientWidth;
      return {
        pathname: window.location.pathname,
        lang: html.lang,
        dir: html.dir || getComputedStyle(html).direction,
        hasPersianChars,
        horizontalOverflow,
      };
    });

    expect(localeState.pathname).toBe('/fa');
    expect(localeState.lang).toBe('fa');
    expect(localeState.dir).toBe('rtl');
    expect(localeState.hasPersianChars).toBe(true);
    expect(localeState.horizontalOverflow).toBeLessThanOrEqual(4);

    // Language switcher updates the URL cleanly between /models <-> /fa/models
    await page.goto('/models', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.locator('button[aria-label$="English"]:visible').first().click();
    await page.getByRole('menuitemradio', { name: /فارسی/ }).click();
    await page.waitForFunction(() => window.location.pathname === '/fa/models', undefined, {
      timeout: 10_000,
    });
    await expect(page.locator('html')).toHaveAttribute('lang', 'fa');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

    // Arabic RTL route & Japanese CJK route render native scripts and proper direction
    await page.goto('/ar/pricing', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('h1').first()).toBeVisible();

    await page.goto('/ja/free-ai-api', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('h1').first()).toBeVisible();

    // Canonical 308 redirects for /en/* and non-localized /fa/*
    await page.goto('/en/models?tab=coding', { waitUntil: 'domcontentloaded' });
    expect(await page.evaluate(() => `${window.location.pathname}${window.location.search}`)).toBe(
      '/models?tab=coding',
    );
    await page.goto('/fa/guides/free-claude-code-api', { waitUntil: 'domcontentloaded' });
    expect(await page.evaluate(() => window.location.pathname)).toBe(
      '/guides/free-claude-code-api',
    );
  });

  test('/account and /fa/account render SignInCard, sidebar Account entry, and mobile More link cleanly', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/account', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-signin-card="true"]')).toBeVisible();
    await expect(page.locator('[data-nav-account="true"]')).toBeVisible();
    await expect(page.locator('a[href^="/api/oauth/"]')).toHaveCount(0);

    // Expanding legacy recovery disclosure reveals legacy_recovery links only
    await page.locator('[data-legacy-recovery-toggle="true"]').click();
    const firstLegacyHref = await page.locator('a[href^="/api/oauth/"]').first().getAttribute('href');
    expect(firstLegacyHref).toContain('mode=legacy_recovery');

    // Persian RTL /fa/account renders cleanly with no horizontal overflow
    await page.goto('/fa/account', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('lang', 'fa');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('[data-signin-card="true"]')).toBeVisible();

    // Mobile 375x812 More drawer exposes Account entry without horizontal overflow
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/keys', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-signin-card="true"]')).toBeVisible();
    await page.locator('[data-mobile-nav-more="true"]').click();
    await expect(page.locator('[data-mobile-nav-account="true"]')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(4);
    expect(errors).toEqual([]);
  });
});
