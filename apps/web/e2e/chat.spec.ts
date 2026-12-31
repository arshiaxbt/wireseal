// SPDX-License-Identifier: AGPL-3.0-only
import { getServerMessages } from '../src/lib/i18n/server';
import { expect, test } from '@playwright/test';
import { LOCALE_COOKIE_NAME, type Locale } from '../src/lib/i18n';
import { localizePath } from '../src/lib/i18n/routing';

const E2E_CHAT_LOCALES = ['en', 'fa', 'zh', 'es', 'ja', 'ar'] as const satisfies readonly Locale[];

test.use({
  viewport: { width: 375, height: 812 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: 'reduce',
});

test('starter text keeps full contrast while the chat session resolves', async ({ page }) => {
  const session = Promise.withResolvers<void>();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route('**/api/auth/get-session*', async route => {
    await session.promise;
    await route.fulfill({ json: null });
  });
  const starter = page.getByRole('button', { name: getServerMessages('en').chat.starterCode });
  try {
    await page.goto('/chat', { waitUntil: 'domcontentloaded' });
    await expect(starter).toBeVisible();
    // A disabled opacity would fade through low contrast after the button becomes interactive.
    expect(await starter.evaluate(button => [button.matches(':disabled'), getComputedStyle(button).opacity]))
      .toEqual([true, '1']);
  } finally {
    session.resolve();
  }
});

for (const locale of E2E_CHAT_LOCALES) {
  test(`${locale} /chat preserves a stopped reply and fits technical text at 375px`, async ({
    page,
  }) => {
    const { chat, workspace } = getServerMessages(locale);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    const chatPath = localizePath('/chat', locale);
    const url = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000';
    await page.context().addCookies([{ name: LOCALE_COOKIE_NAME, value: locale, url }]);
    await page.addInitScript(() =>
      sessionStorage.setItem('wireseal_chat_session_key', 'test-chat'),
    );
    await page.goto(chatPath);
    const starter = page.getByRole('button', { name: chat.starterCode });
    const openThreads = page.getByRole('button', { name: chat.threads, exact: true });
    const drawer = page.getByRole('dialog', { name: chat.threads });
    await expect(starter).toBeVisible();

    // Hold the response open independently of the fetch signal to exercise
    // both Stop paths. No inference request or API key leaves this page.
    await page.evaluate(() => {
      const original = window.fetch;
      window.fetch = async (input, init) => {
        if (!String(input).endsWith('/v1/chat/completions')) return original(input, init);
        init?.signal?.addEventListener('abort', () => {
          document.body.dataset.aborted = 'yes';
        });
        const content = [
          'مدل wireseal/auto-code و هش ' + '1234abcd'.repeat(8),
          'مقدار `' + 'x'.repeat(140) + '`',
          '```ts',
          'const value = "' + 'a'.repeat(180) + '";',
          '```',
          'More text.\n\n'.repeat(40),
        ].join('\n');
        const data = JSON.stringify({ choices: [{ delta: { content } }] });
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(`data: ${data}\n\n`));
            },
            cancel() {
              document.body.dataset.cancelled = 'yes';
            },
          }),
          {
            headers: {
              'Content-Type': 'text/event-stream',
              'X-Wireseal-Model-Served': 'test/' + 'model-'.repeat(30),
              'X-Wireseal-Compat-Fallback': 'json_schema, tool_arguments',
            },
          },
        );
      };
    });

    await starter.click();
    const code = page.locator('article pre code');
    await expect(code).toBeVisible();
    await page.getByRole('button', { name: chat.stop, exact: true }).click();
    await expect(page.getByRole('button', { name: chat.send, exact: true })).toBeVisible();
    await expect(page.locator('article [role=alert]')).toHaveCount(0);
    await expect(page.locator('article footer [title="X-Wireseal-Compat-Fallback"]')).toBeVisible();
    expect(
      await page.evaluate(() => [document.body.dataset.aborted, document.body.dataset.cancelled]),
    ).toEqual(['yes', 'yes']);

    const layout = await code.evaluate(async (snippet) => {
      await document.fonts.ready;
      const article = snippet.closest('article')!;
      const scrollArea = article.parentElement!.parentElement!;
      const containers = [document.documentElement, article.closest('main')!, scrollArea, article];
      const technical = [...article.querySelectorAll('pre, code, bdi')];
      return {
        lang: document.documentElement.lang,
        width: window.innerWidth,
        overflow: Math.max(...containers.map((el) => el.scrollWidth - el.clientWidth)),
        prose: getComputedStyle(article.querySelector('p')!).direction,
        isolated: technical.every(
          (el) => el.getAttribute('dir') === 'ltr' && getComputedStyle(el).direction === 'ltr',
        ),
        hasHash: technical.some((el) => el.textContent === '1234abcd'.repeat(8)),
        hasModel: technical.some((el) => el.textContent === 'wireseal/auto-code'),
      };
    });
    expect(layout).toEqual({
      lang: locale,
      width: 375,
      overflow: 0,
      prose: 'rtl',
      isolated: true,
      hasHash: true,
      hasModel: true,
    });

    const input = page.locator('main textarea').first();
    await input.fill('second\nline\nand another\nline');
    await code.evaluate((el) => {
      const area = el.closest('[data-conversation-viewport]')!;
      area.scrollTop = 0;
      area.dispatchEvent(new Event('scroll'));
    });
    const latest = page.getByRole('button', { name: workspace.latest });
    await expect(latest).toBeVisible();
    expect(
      await latest.evaluate((button) => {
        const rect = button.getBoundingClientRect();
        const composer = document.querySelector('main textarea')!.getBoundingClientRect();
        return (
          rect.bottom < composer.top && Math.abs((rect.right + rect.left) / 2 - innerWidth / 2) <= 1
        );
      }),
    ).toBe(true);
    await latest.click();
    await input.fill('');
    await page.getByRole('button', { name: chat.modelPicker }).click();
    await expect(page.getByRole('combobox', { name: chat.searchModels })).toBeVisible();
    await page.keyboard.press('Escape');
    await openThreads.click();
    await drawer.getByRole('button', { name: chat.newChat, exact: true }).click();
    await expect(drawer).toHaveCount(0);
    await expect(starter).toBeVisible();
    await page.goto(chatPath);
    await openThreads.click();
    await drawer
      .getByRole('button', { name: chat.starterCode.slice(0, 20) })
      .first()
      .click();
    await expect(code).toBeVisible();
    await expect(page.locator('article footer [title="X-Wireseal-Compat-Fallback"]')).toBeVisible();
    await openThreads.click();
    await drawer.getByRole('button', { name: chat.clearHistory, exact: true }).click();
    await drawer.getByRole('button', { name: chat.confirmClear, exact: true }).click();
    await expect(drawer.getByText(chat.noThreads)).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test('en /chat recovers from an empty stop and a mid-stream disconnect at quota', async ({
  page,
}) => {
  const { chat } = getServerMessages('en');
  await page.addInitScript(() => sessionStorage.setItem('wireseal_chat_session_key', 'test-chat'));
  await page.goto('/chat');
  const starter = page.getByRole('button', { name: chat.starterCode });
  await expect(starter).toBeVisible();
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('Full', 'QuotaExceededError');
    };
    const original = window.fetch;
    let first = true;
    window.fetch = async (input, init) => {
      if (!String(input).endsWith('/v1/chat/completions')) return original(input, init);
      if (first) {
        first = false;
        document.body.dataset.waiting = 'yes';
        return new Response(new ReadableStream());
      }
      return new Response(
        new ReadableStream({
          start(controller) {
            const line = 'data: {"choices":[{"delta":{"content":"Partial reply"}}]}\n\n';
            controller.enqueue(new TextEncoder().encode(line));
          },
          pull(controller) {
            controller.error(new TypeError('network error'));
          },
        }),
      );
    };
  });

  const replies = page.getByRole('article', { name: 'Assistant reply' });
  const send = page.getByRole('button', { name: chat.send, exact: true });
  const threads = page.getByRole('button', { name: chat.threads, exact: true });
  const drawer = page.getByRole('dialog', { name: chat.threads });
  await starter.click();
  await page.waitForFunction(() => document.body.dataset.waiting === 'yes');
  await page.getByRole('button', { name: chat.stop, exact: true }).click();
  await expect(send).toBeVisible();
  await expect(replies).toHaveCount(0);

  await threads.click();
  await expect(drawer.getByText('History may not save')).toBeVisible();
  await drawer.getByRole('button', { name: chat.newChat, exact: true }).click();
  await page.getByRole('button', { name: chat.starterReason }).click();
  await expect(replies.getByText('Partial reply')).toBeVisible();
  await expect(replies.getByText('Connection interrupted.')).toBeVisible();
  await expect(send).toBeVisible();

  await threads.click();
  await drawer.getByRole('button', { name: chat.newChat, exact: true }).click();
  await threads.click();
  await drawer
    .getByRole('button', { name: chat.starterReason.slice(0, 20) })
    .first()
    .click();
  await expect(replies.getByText('Partial reply')).toBeVisible();
});
