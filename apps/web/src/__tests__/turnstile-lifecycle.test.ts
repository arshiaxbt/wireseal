// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TurnstileWidget } from '@/components/turnstile-widget';
import { verifyTurnstileToken } from '@/lib/turnstile';
import { componentProbe } from './component-probe';
import { en } from '@/lib/i18n/locales/en';

const state = vi.hoisted(() => ({ theme: 'light', site: 'configured' }));
vi.mock('@/components/app-providers', () => ({
  useWireseal: () => ({ theme: state.theme, turnstileSiteKey: state.site }),
}));

describe('challenge lifecycle', () => {
  let probe: ReturnType<typeof componentProbe>;
  let script: (EventTarget & { remove(): void }) | null;
  let received: boolean[];
  let nonce = 0;
  let options: Parameters<NonNullable<Window['turnstile']>['render']>[1];
  const render = vi.fn((_container: unknown, opts: typeof options) => {
    options = opts;
    return 'widget';
  });
  const remove = vi.fn();
  const attach = () => { window.turnstile = { render, remove, reset: vi.fn() }; };
  const failed = () => Boolean(probe.find('role', 'alert'));
  const check = () => act(async () => { options.callback!(crypto.randomUUID()); });
  const dispatch = (name: string) => act(async () => { script?.dispatchEvent(new Event(name)); });
  const retry = () => act(async () => { probe.button(en.extras.modelsUi.retryFeedBtn)!.props.onClick!(); });

  beforeEach(() => {
    vi.useFakeTimers();
    received = [];
    nonce = 0;
    state.theme = 'light';
    state.site = 'configured';
    script = null;
    const container = {};
    probe = componentProbe(() => {
      const tree = TurnstileWidget({ onToken: value => received.push(Boolean(value)), resetNonce: nonce });
      const field = tree?.props.children[0]?.props.ref;
      if (field) field.current = container;
      return tree;
    });
    Object.assign(document, {
      querySelector: () => script,
      createElement: () => Object.assign(new EventTarget(), { remove() { if (script === this) script = null; } }),
      head: { appendChild: (node: typeof script) => { script = node; } },
    });
  });
  afterEach(async () => {
    await probe.unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each(['error', 'timeout', 'missing-api'])('can retry the script after %s', async mode => {
    await probe.render();
    const first = script;
    expect(Boolean(first)).toBe(true);
    if (mode === 'timeout') await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
    else await dispatch(mode === 'error' ? 'error' : 'load');
    expect(failed()).toBe(true);
    expect(received.at(-1)).toBe(false);
    await retry();
    expect(script === first).toBe(false);
    attach();
    await dispatch('load');
    await check();
    expect(failed()).toBe(false);
    expect(received.at(-1)).toBe(true);
  });

  it('discards late callbacks after a theme change or unmount', async () => {
    attach();
    await probe.render();
    await check();
    const prior = options;
    state.theme = 'dark';
    await probe.render();
    expect(received.at(-1)).toBe(false);
    await act(async () => { prior.callback!(crypto.randomUUID()); });
    expect(received.at(-1)).toBe(false);
    await check();
    expect(received.at(-1)).toBe(true);
    await probe.unmount();
    const count = received.length;
    expect(received.at(-1)).toBe(false);
    await check();
    expect(received.length).toBe(count);
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it('recovers if rendering throws and clears expired, timed out and failed challenges', async () => {
    attach();
    render.mockImplementationOnce(() => { throw new Error('render unavailable'); });
    await probe.render();
    expect(failed()).toBe(true);
    await retry();
    for (const kind of ['expired-callback', 'timeout-callback', 'error-callback'] as const) {
      await check();
      expect(received.at(-1)).toBe(true);
      await act(async () => { options[kind]!(); });
      expect(received.at(-1)).toBe(false);
    }
    expect(failed()).toBe(true);
    nonce++;
    await probe.render();
    expect(failed()).toBe(false);
    await check();
    expect(received.at(-1)).toBe(true);
  });
});

describe('verification replies', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  it.each([true, false, 'false', 1, null])('requires explicit boolean success (%s)', async success => {
    vi.stubEnv('TURNSTILE_SECRET_KEY', crypto.randomUUID());
    vi.stubGlobal('fetch', async () => Response.json({ success }));
    const result = await verifyTurnstileToken(crypto.randomUUID());
    expect(result.ok).toBe(success === true);
  });
  it('does not await a stalled cancellation before returning a redirect failure', async () => {
    vi.stubEnv('TURNSTILE_SECRET_KEY', crypto.randomUUID());
    const pending = Promise.withResolvers<void>();
    const cancel = vi.fn(() => pending.promise);
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream({ cancel }), { status: 307 }));
    try {
      const result = await Promise.race([
        verifyTurnstileToken(crypto.randomUUID()),
        new Promise<null>(resolve => setTimeout(() => resolve(null), 80)),
      ]);
      expect(result?.ok).toBe(false);
      expect(cancel.mock.calls.length).toBe(1);
    } finally { pending.resolve(); }
  });
});
