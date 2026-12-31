// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test';

async function mockPublication(page: Page) {
  await page.route('**/v1/transparency/publication', route => {
    const now = new Date().toISOString();
    return route.fulfill({ json: {
      observedAt: now, checkpoint: { treeSize: 1, storedAt: now }, pendingKnown: true, oldestPendingAt: now,
    } });
  });
}

for (const path of ['/', '/status', '/ar/status']) {
  test(`offers one manual retry without hydration on ${path}`, async ({ page }) => {
    let blocked = true;
    await page.route('**/_next/static/chunks/*.js', route =>
      blocked ? route.fulfill({ status: 404, json: null }) : route.continue());
    await mockPublication(page);
    await page.goto(path);
    const retry = page.getByRole('button', { name: path.startsWith('/ar') ? 'إعادة تحميل الصفحة' : 'Reload page' });
    await expect(retry).toBeVisible({ timeout: 3000 });
    await expect(retry).toHaveCount(1);
    expect(await page.evaluate(() => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).type)).toBe('navigate');
    // A partially hydrated React root may intercept clicks before the target.
    await page.evaluate(() => {
      document.addEventListener('click', event => event.stopPropagation(), { capture: true, once: true });
    });
    blocked = false;
    await retry.click();
    await expect(retry).toHaveCount(0);
    if (path === '/') {
      await expect(page.locator('.lusion-scroll-cue')).toHaveAttribute('data-hidden', 'false');
    } else {
      // Wait for a client effect rather than typing into a still-inert SSR input.
      await expect(page.locator('[data-publication="pending"]')).toBeVisible();
      await page.locator('input').first().fill('no-matching-model');
      await expect(page.locator('table tbody td[colspan="7"]')).toBeVisible();
    }
  });
}

test('recovers the key dialog after a late import fails and stays cached', async ({ page }) => {
  await mockPublication(page);
  await page.goto('/status');
  const hydrated = page.locator('[data-publication="pending"]');
  await expect(hydrated).toBeVisible();
  let blocked = true;
  await page.route('**/_next/static/chunks/*.js', route =>
    blocked ? route.fulfill({ status: 404, json: null }) : route.continue());
  const open = page.getByRole('button', { name: 'Get Key', exact: true }).first();
  await open.click();
  const reload = page.getByRole('button', { name: 'Reload page' });
  await expect(reload).toBeVisible();
  blocked = false;
  await reload.click();
  await expect(hydrated).toBeVisible();
  await open.click();
  await expect(page.locator('[role="dialog"]')).toBeVisible();
});

test('workspace stays interactive when the browser denies storage access', async ({ page }) => {
  await page.addInitScript(() => {
    for (const storage of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(window, storage, {
        configurable: true,
        get() { throw new DOMException('Storage disabled', 'SecurityError'); },
      });
    }
  });
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.name));
  await page.goto('/connect');
  await page.getByRole('button', { name: 'More apps', exact: true }).click();
  await expect(page.locator('dialog[open]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('workspace remains usable if WebGL context creation throws', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      value(this: HTMLCanvasElement, ...args: unknown[]) {
        if (args[0] === 'webgl') throw new DOMException('WebGL disabled', 'SecurityError');
        return Reflect.apply(original, this, args);
      },
    });
  });
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.name));
  await page.goto('/connect');
  await expect(page.locator('[data-workspace-strip] > div:first-child[aria-hidden="true"]')).toBeVisible();
  await page.getByRole('button', { name: 'More apps', exact: true }).click();
  await expect(page.locator('dialog[open]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('hidden landing controls leave keyboard navigation until shown again', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  await page.goto('/');
  const cue = page.locator('.lusion-scroll-cue');
  const rail = page.locator('.lusion-chapter-rail');
  await expect(cue).toHaveAttribute('data-hidden', 'false');
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
  for (const control of [cue, rail]) {
    await expect(control).toHaveAttribute('data-hidden', 'true');
    const focused = await control.evaluate((el) => {
      const button = el.querySelector('button') ?? el;
      button.focus({ preventScroll: true });
      return document.activeElement === button;
    });
    expect(focused).toBe(false);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(cue).toHaveAttribute('data-hidden', 'false');
  await expect(rail).toHaveAttribute('data-hidden', 'false');
  await expect(page.locator('.lusion-rail-dot[aria-current="step"]')).toHaveAttribute('data-chapter', '0');
  await cue.evaluate((el) => el.focus());
  await expect(cue).toBeFocused();
});
