// SPDX-License-Identifier: AGPL-3.0-only
import {
  exportPublicJwk, generateEd25519KeyPair, generateReceiptId, sha256Hex, signReceipt,
} from '@wireseal/shared/crypto/receipt';
import { ALL_MODELS, PROVIDER_METADATA } from '@wireseal/shared/models';
import { expect, test, type Page } from '@playwright/test';

test('the first fold keeps the scroll cue between the hero actions and chapter two', async ({
  page,
}) => {
  await page.goto('/');
  for (const [width, height] of [
    [1440, 960],
    [1280, 800],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    const layout = await page.evaluate(async () => {
      await document.fonts.ready;
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const cue = rect('.lusion-scroll-cue');
      return {
        nextChapter: rect('#chapter-2').top,
        clearance: cue.top - rect('.lusion-hero-actions').bottom,
        cueBottom: cue.bottom,
      };
    });
    expect(layout.nextChapter).toBeGreaterThan(height - 1);
    expect(layout.clearance).toBeGreaterThan(0);
    expect(layout.cueBottom).toBeLessThan(height);
  }
});

for (const path of ['/models', '/fa/models']) {
  test(`${path} metrics stay under their sort controls through sorting and reset`, async ({
    page,
  }) => {
    await page.goto(path);
    const speed = page.locator('[data-sort-col="speed"]');
    const reset = page.locator('[data-sort-reset]');
    const measure = () =>
      page.evaluate(() => {
        const columns = (group: Element) =>
          Array.from(group.children, (cell) => {
            const { x, width } = cell.getBoundingClientRect();
            return [x, width];
          });
        const header = document.querySelector('[data-sort-col="speed"]')!.parentElement!;
        const rows = document.querySelectorAll('[data-model-row] .precision-row-header > button');
        const metrics = Array.from(rows, (row) => row.children[1]!);
        const edge = document.documentElement.dir === 'rtl' ? 'left' : 'right';
        const range = document.createRange();
        const textOffsets = metrics.flatMap((group) =>
          Array.from(group.children, (cell) => {
            range.selectNodeContents(cell);
            return Math.abs(
              range.getBoundingClientRect()[edge] - cell.getBoundingClientRect()[edge],
            );
          }),
        );
        return {
          header: columns(header),
          rows: metrics.map(columns),
          maxTextOffset: Math.max(...textOffsets),
        };
      });

    await expect(page.locator('[data-model-row]').first()).toBeVisible();
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const initial = await measure();
      await speed.click();
      await expect(reset).toBeVisible();
      const sorted = await measure();
      await reset.click();
      await expect(reset).toHaveCount(0);
      for (const layout of [initial, sorted, await measure()]) {
        expect(layout.header).toEqual(initial.header);
        expect(layout.rows.length).toBeGreaterThan(0);
        expect(layout.maxTextOffset).toBeLessThan(1);
        for (const row of layout.rows) expect(row).toEqual(initial.header);
      }
    }
  });
}

async function mockKeyAccount(page: Page) {
  await page.route('**/api/auth/get-session*', (r) =>
    r.fulfill({
      json: {
        session: { id: 'preview', userId: 'example' },
        user: { id: 'example', email: 'test@example.com', name: 'Tester', emailVerified: true },
      },
    }),
  );
  await page.route('**/api/account/**', (r) => r.fulfill({ json: {}, status: 403 }));
  await page.route('**/api/keys/telemetry**', (r) =>
    r.fulfill({
      json: {
        available: true,
        byProvider: {},
        upstreamRateLimits: [],
        activeCooldowns: [
          { provider: 'groq', keyLabel: 'sample', cooldownUntilMs: Date.now() + 120_000 },
        ],
      },
    }),
  );
  await page.route('**/api/credentials', (r) => r.fulfill({ json: { credentials: [] } }));
}

async function mockActivationReceipt(page: Page) {
  const model = 'wireseal/auto-code:zdr:redact';
  const pair = await generateEd25519KeyPair();
  const jwk = await exportPublicJwk(pair.publicKey, 'preview');
  const receipt = await signReceipt({
    version: '1', receiptId: generateReceiptId(), issuedAt: new Date().toISOString(), keyId: jwk.kid,
    modelRequested: model, modelServed: 'qwen/qwen3.8-27b', upstreamProvider: 'groq',
    upstreamRequestId: null, proofTier: 'T3-Attested', quotaSource: 'byok', stream: false,
    requestSha256: await sha256Hex('request'), responseSha256: await sha256Hex('response'),
    promptTokens: 1, completionTokens: 2, latencyMs: 125, ttftMs: 40, zdrEnforced: true, privacyPolicy: 'zdr',
  }, pair.privateKey);
  await page.route('**/api/jwks', r => r.fulfill({ json: { keys: [jwk] } }));
  return { receipt, model };
}

test('inspect proof reserves the receipt space without moving the model filters', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  const { receipt } = await mockActivationReceipt(page);
  const loaded = Promise.withResolvers<void>();
  await page.route('**/api/receipts/' + receipt.receiptId, async route => {
    await loaded.promise;
    await route.fulfill({ json: receipt });
  });
  const filter = page.getByRole('button', { name: /^OpenRouter \(/ });
  const offset = () => filter.evaluate(el => el.getBoundingClientRect().top + scrollY);
  await page.goto('/verify?receipt=' + receipt.receiptId, { waitUntil: 'domcontentloaded' });
  let before: number;
  try {
    await expect(page.locator('[role=status][aria-busy=true]')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    before = await offset();
  } finally {
    loaded.resolve();
  }
  await expect(page.locator('[data-seal-closed=false] path[data-joined=true]')).toHaveCount(1);
  expect(Math.abs((await offset()) - before)).toBeLessThan(20);
});

test('a slow first call keeps Cancel in place and returns to the chosen editor after a verified retry', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mockKeyAccount(page);
  const { receipt, model } = await mockActivationReceipt(page);
  const slow = Promise.withResolvers<void>();
  const calls: unknown[] = [];
  await page.route('**/api/keys', async r => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { mode: 'neon', keys: [] } });
    const { action, model, zdrOnly } = r.request().postDataJSON() as Record<string, unknown>;
    if (action === 'auto_mint_first') return r.fulfill({ json: {
      keys: [{ id: 'preview', name: 'Local', start: 'preview', requestCount: 0, createdAt: new Date().toISOString(), zdrOnly }],
      autoMintedPlaintextKey: 'preview-' + crypto.randomUUID(),
    } });
    calls.push({ action, model, zdrOnly });
    if (calls.length === 1) {
      await slow.promise;
      return r.fulfill({ status: 503, json: {} });
    }
    return r.fulfill({ json: { connected: true, ...receipt, receipt } });
  });

  await page.goto('/connect?client=cursor&model=' + encodeURIComponent(model));
  await page.locator('dialog[open] a[href^="/keys?"]').first().click();
  const run = page.getByRole('button', { name: 'Run my first request', exact: true });
  const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
  const position = () => cancel.evaluate(el => {
    const { x, y } = el.getBoundingClientRect();
    return [Math.round(x + scrollX), Math.round(y + scrollY)];
  });
  await run.click();
  try {
    await expect(cancel).toBeVisible();
    const before = await position();
    await expect(page.locator('text=Waiting for a response')).toBeVisible();
    expect(await position()).toEqual(before);
    await cancel.click();
  } finally {
    slow.resolve();
  }
  await run.click();
  await expect(page.locator('text=Receipt signature verified')).toBeVisible();
  await expect(page.locator('text=Transparency pending')).toBeVisible();
  expect(calls).toEqual(Array(2).fill({ action: 'ping', model, zdrOnly: true }));
  await page.getByRole('link', { name: 'Open Connect' }).first().click();
  await expect(page.locator('dialog[open]').getByRole('heading', { name: 'Grok Build' })).toBeVisible();
});

async function openKeyConsole(page: Page) {
  await mockKeyAccount(page);
  let reads = 0;
  await page.route('**/api/keys', (r) => {
    if (r.request().method() === 'PATCH')
      return r.fulfill({ json: { plaintextKey: 'example-rotated' } });
    reads++;
    return r.fulfill({
      json: {
        keys: [
          {
            id: 'sample',
            name: 'Existing',
            start: 'sample',
            enabled: true,
            requestCount: 0,
            rateLimitMax: 120,
            createdAt: new Date().toISOString(),
          },
        ],
      },
    });
  });
  await page.goto('/keys');
  return () => reads;
}

test('key drafts and rotation survive refresh, while dismissed secrets are cleared', async ({
  page,
}) => {
  // Exercise the real minute tick without changing the animation clock.
  await page.addInitScript(() => {
    const schedule = window.setInterval.bind(window);
    window.setInterval = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (delay === 60_000 && typeof fn === 'function') {
        window.addEventListener('test-minute', () => fn(...args));
      }
      return schedule(fn, delay, ...args);
    }) as typeof window.setInterval;
  });
  const tick = () =>
    page.evaluate(() => {
      window.dispatchEvent(new Event('test-minute'));
    });
  const getReads = await openKeyConsole(page);
  const edit = page.getByRole('button', { name: 'Edit', exact: true }).first();
  await edit.click();
  const dialog = page.getByRole('dialog', { name: 'Edit API Key' });
  const name = dialog.getByRole('textbox', { name: 'Key name' });
  await name.fill('Unsaved edit');
  await tick();
  await expect(name).toHaveValue('Unsaved edit');
  expect(
    await dialog.evaluate((el) => !el.closest('main') && el.contains(document.activeElement)),
  ).toBe(true);
  await dialog.getByRole('button', { name: 'Rotate Secret' }).click();
  await expect(dialog.getByText('example-rotated')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Rotate Secret' })).toBeVisible();
  await tick();
  expect(getReads()).toBeGreaterThan(1);
  await expect(name).toHaveValue('Unsaved edit');
  await expect(dialog.getByText('example-rotated')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(edit).toBeFocused();
  await expect(page.locator('text=example-rotated')).toHaveCount(0);

  await page.getByRole('tab', { name: /Free Sources/ }).click();
  const launch = page.getByRole('button', { name: 'Import .env', exact: true });
  const importer = page.getByRole('dialog', { name: 'Import .env keys' });
  await launch.click();
  const text = importer.getByRole('textbox').first();
  await text.fill('EXAMPLE=private');
  await page.keyboard.press('Escape');
  await expect(importer).toHaveCount(0);
  await expect(launch).toBeFocused();
  await launch.click();
  await expect(text).toHaveValue('');
});

test('Verify waits for the incident feed, handles failure and recovers on refresh', async ({
  page,
}) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/models?**', async (route) => {
    await pending;
    await route.fulfill({
      json: { source: 'static-catalog', models: [], incidents: [], incidentsLoaded: false },
    });
  });
  await page.route('**/api/incidents', (route) =>
    route.fulfill({
      json: { incidents: [], incidentsLoaded: true },
    }),
  );
  await page.goto('/verify', { waitUntil: 'domcontentloaded' });
  const health = page.locator('[data-incident-state]:visible');
  await expect(health).toHaveAttribute('data-incident-state', 'loading');
  await expect(health.getByText(/0 swaps/)).toHaveCount(0);
  release();
  await expect(health).toHaveAttribute('data-incident-state', 'error');
  const unknown = page.getByRole('img', { name: 'Unknown', exact: true });
  await expect(unknown).toHaveCount(ALL_MODELS.length);
  await expect(health.getByText(/0 swaps/)).toHaveCount(0);
  await health.getByRole('button').click();
  await expect(health).toHaveAttribute('data-incident-state', 'ready');
  await expect(health.getByText(/0 swaps/)).toBeVisible();
  await expect(unknown).toHaveCount(ALL_MODELS.length);
});

test('Verify labels availability only after loading a live directory', async ({ page }) => {
  await page.route('**/api/models?**', route => route.fulfill({ json: liveDirectory() }));
  await page.goto('/verify');
  await expect(page.getByRole('img', { name: 'Online', exact: true })).toHaveCount(ALL_MODELS.length);
});

function liveDirectory() {
  return {
    source: 'gateway-live', generatedAt: new Date().toISOString(), offlineProviders: [],
    models: ALL_MODELS.map(({ id }) => ({
      id, liveAvailable: true, verificationState: 'catalog-live',
    })),
    incidents: [], incidentsLoaded: true,
  };
}

test('Status finds providers by their free limits and separates observed from estimated speed', async ({ page }) => {
  const snapshot = liveDirectory();
  const provider = PROVIDER_METADATA.openrouter;
  const matches = ALL_MODELS.filter(m => m.routes[0]?.provider === provider.id);
  const models = snapshot.models.map(row => row.id === matches[0]?.id
    ? { ...row, passive: { p50TtftMs: 125, p50TokPerSec: 17 } } : row);
  await page.route('**/api/models?**', route => route.fulfill({ json: { ...snapshot, models } }));
  await page.goto('/status');
  const table = page.locator('tbody');
  await expect(table.getByText('17 t/s', { exact: true })).toHaveCount(1);
  await page.getByRole('textbox', { name: /Search models/ }).fill(provider.freeLimits);
  await expect(page.locator('tbody tr')).toHaveCount(matches.length);
  await expect(table.getByText('17 t/s', { exact: true })).toHaveCount(1);
  await expect(table.getByText(/^≈\d+ t\/s$/)).toHaveCount(matches.length - 1);
});

test('Status shows unknown availability until a failed directory feed recovers', async ({ page }) => {
  let restored = false;
  await page.route('**/api/models?**', route => route.fulfill(restored
    ? { json: liveDirectory() }
    : { status: 503, json: {} }));
  await page.goto('/status');
  const retry = page.getByRole('button', { name: /^Live status unavailable.*Retry live availability check/ });
  await expect(retry).toBeVisible();
  const online = page.locator('tbody').getByText('Online', { exact: true });
  await expect(online).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Online', exact: true })).toHaveAttribute('disabled', '');
  restored = true;
  await retry.click();
  await expect(online).toHaveCount(ALL_MODELS.length);
  await expect(retry).toHaveCount(0);
});

test('workspace hydration keeps the main content and footer stable', async ({ page }) => {
  // Hold Next's async chunks until the entire server layout has painted. This
  // isolates hydration from viewport resizing and partially parsed HTML.
  let scripts: Promise<void>;
  await page.route('**/_next/static/chunks/*.js*', async (route) => {
    await scripts;
    await route.continue();
  });
  const geometry = () =>
    page.evaluate(() =>
      Array.from(
        document.querySelectorAll('main, [data-workspace-strip], main > div > footer'),
      ).map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [el.tagName, x, Math.min(y, innerHeight), width, height];
      }),
    );
  await page.route('**/api/models?**', (route) =>
    route.fulfill({
      json: liveDirectory(),
    }),
  );
  // A retry row must occupy the same space as the loading state.
  await page.route('**/api/observatory', (route) =>
    route.fulfill({ status: 502, json: { error: 'Unavailable' } }),
  );
  const scenarios = [
    ['/models', 320, '[data-workspace-strip] button'],
    ['/verify', 768, '[data-incident-state="ready"]:visible'],
    ['/verify', 320, '[data-incident-state="ready"]:visible'],
    ['/connect', 768, '[data-workspace-strip] button'],
    ['/keys', 375, '[data-signin-card="true"]'],
    ['/account', 375, '[data-signin-card="true"]'],
    ['/chat', 320, 'main textarea'],
    ['/status', 320, '[data-incident-state="ready"]'],
    ['/providers', 320, 'main header h1'],
    ['/observatory', 1440, 'main th[aria-sort]'],
  ] as const;
  for (const [path, width, ready] of scenarios) {
    await page.setViewportSize({ width, height: 812 });
    let release!: () => void;
    scripts = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) return;
      type Shift = PerformanceEntry & { sources: { node: Node | null }[] };
      new PerformanceObserver((list) => {
        for (const shift of list.getEntries() as Shift[]) {
          if (shift.sources.some(({ node }) => node instanceof Element && node.closest('main'))) {
            document.documentElement.dataset.workspaceShift = 'true';
          }
        }
      }).observe({ type: 'layout-shift' });
    });
    const server = await geometry();
    release();
    await page.waitForFunction(() => document.readyState === 'complete');
    await expect(page.locator(ready).first()).toBeVisible();
    const layout = await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const main = document.querySelector('main')!;
      return {
        shifted: document.documentElement.dataset.workspaceShift === 'true',
        overflow: main.scrollWidth - main.clientWidth,
      };
    });
    expect(await geometry(), `${path} at ${width}px`).toEqual(server);
    expect(layout, `${path} at ${width}px`).toEqual({ shifted: false, overflow: 0 });
  }
});

test('cooldown controls escape the clipped HUD and stay on screen after resizing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openKeyConsole(page);
  await page.getByRole('tab', { name: /Free Sources/ }).click();
  const hud = page.getByRole('region', { name: /Free-Pool Reset Clock/ });
  await hud.getByRole('button').first().click();
  const trigger = hud.getByRole('button', { name: /Cooldowns/ });
  await trigger.click();
  const menu = page.getByRole('dialog', { name: 'Active Cooldowns' });
  await expect(menu.getByText('Groq')).toBeVisible();
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 620 });
    const bounds = await menu.evaluate(async (el) => {
      await new Promise(requestAnimationFrame);
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return {
        portaled: el.parentElement === document.body,
        left,
        top,
        right: innerWidth - right,
        bottom: innerHeight - bottom,
      };
    });
    expect(bounds.portaled).toBe(true);
    for (const margin of [bounds.left, bounds.top, bounds.right, bounds.bottom]) {
      expect(margin >= 0, `Cooldowns at ${width}px ${JSON.stringify(bounds)}`).toBe(true);
    }
  }
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('a stale model link keeps the editor and policies while the user picks a replacement', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/connect?client=cursor&model=retired%2Fexample%3Aredact%3Azdr');
  const dialog = page.locator('dialog[open]');
  const picker = page.locator('dialog[open] button[aria-haspopup="listbox"]');
  const links = page.locator('dialog[open] a[href^="/keys?"]');
  await expect(dialog.getByRole('alert')).toBeVisible();
  expect(await picker.textContent()).toContain('retired/example');
  await expect(links).toHaveCount(0);
  await picker.click();
  await dialog.getByRole('option', { name: /wireseal\/auto-code\b/ }).first().click();
  await expect(links.first()).toBeVisible();
  expect(await picker.textContent()).toContain('wireseal/auto-code:zdr:redact');
  const setup = new URL(await links.first().getAttribute('href') ?? '', 'https://wireseal.test').searchParams;
  expect(setup.get('client')).toBe('cursor');
  expect(setup.get('model')).toBe('wireseal/auto-code:zdr:redact');
  expect(setup.get('zdr')).toBe('1');
});

test('More apps opens setup in the same sheet and returns to the gallery', async ({ page }) => {
  await page.goto('/connect');
  await page.getByRole('button', { name: 'More apps', exact: true }).click();
  const dialog = page.locator('dialog[open]');
  const extra = page.locator('dialog[open] [data-connect-app]').first();
  const app = await extra.textContent();
  await extra.click();
  await expect(dialog).toHaveCount(1);
  await expect(dialog.getByRole('heading', { name: app!.trim(), exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
