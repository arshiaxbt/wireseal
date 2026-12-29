// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test';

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
