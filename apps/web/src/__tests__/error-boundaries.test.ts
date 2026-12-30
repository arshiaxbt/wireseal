// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import GlobalError from '@/app/global-error';
import RouteError from '@/app/error';
import { componentProbe } from './component-probe';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe.each([
  ['global-error-boundary', GlobalError],
  ['route-error-boundary', RouteError],
] as const)('%s', (source, Boundary) => {
  it('displays recovery controls and reports only a section, a class and bundle positions once', async () => {
    const error = Object.assign(new TypeError('example-input'), { digest: 'example-input' });
    error.stack = 'at example-input (https://example.test/_next/static/chunks/212-1234abcf.js:3:15)\nat example-input:1:2';
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const send = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', send);
    const reset = vi.fn();
    const probe = componentProbe(() => Boundary({ error, reset }));
    try {
      window.location.pathname = '/ar/verify/example-input';
      await probe.render();
      await probe.render();
      expect(log).not.toHaveBeenCalled();
      expect(probe.all().some(({ props }) => props.title === error.message || props.children === error.message)).toBe(false);
      expect(probe.find('href', '/ar/models')).toBeDefined();
      probe.button('حاول مرة أخرى')!.props.onClick!();
      expect(reset).toHaveBeenCalledOnce();
      expect(send).toHaveBeenCalledOnce();
      const [url, init] = send.mock.calls[0]!;
      expect(url).toBe('/api/telemetry/error');
      expect(init).toMatchObject({ method: 'POST', redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer' });
      expect(JSON.parse(String(init.body))).toEqual({
        source, name: 'TypeError', route: '/verify', stack: 'at /_next/static/chunks/212-1234abcf.js:3:15',
      });
    } finally { await probe.unmount(); }
  });

  it.each([
    ['/', 'ChunkLoadError', 'Failed to load chunk /_next/static/chunks/home.js from module 1'],
    ['/status', 'Error', 'Failed to load chunk /_next/static/chunks/123.js as a runtime dependency of chunk 2'],
    ['/ar/status', 'TypeError', 'Failed to fetch dynamically imported module'],
  ])('offers a manual full reload for a cached module failure on %s', async (path, name, message) => {
    const error = Object.assign(new Error(message), { name });
    const send = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', send);
    const reload = vi.fn();
    const reset = vi.fn();
    const probe = componentProbe(() => Boundary({ error, reset }));
    try {
      Object.assign(window.location, { pathname: path, reload });
      await probe.render();
      expect(reload).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
      const arabic = path === '/ar/status';
      expect(probe.find('dir', arabic ? 'rtl' : 'ltr')).toBeDefined();
      expect(probe.find('href', arabic ? '/ar/models' : '/models')).toBeDefined();
      probe.button(arabic ? 'إعادة تحميل الصفحة' : 'Reload page')!.props.onClick!();
      expect(reload).toHaveBeenCalledOnce();
      expect(reset).not.toHaveBeenCalled();
    } finally { await probe.unmount(); }
  });

  it('keeps recovery usable if error metadata throws', async () => {
    const error = Object.defineProperty(new Error(), 'message', { get() { throw new Error('test'); } });
    const reset = vi.fn();
    const probe = componentProbe(() => Boundary({ error, reset }));
    try {
      await probe.render();
      probe.button('Try Again')!.props.onClick!();
      expect(reset).toHaveBeenCalledOnce();
    } finally { await probe.unmount(); }
  });

  it('suppresses DOM translation and RSC interruption before dispatch', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const send = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', send);
    let error = new Error('Connection closed.');
    const probe = componentProbe(() => Boundary({ error, reset: vi.fn() }));
    try {
      await probe.render();
      error = Object.assign(new Error('The object can not be found here.'), { name: 'NotFoundError' });
      await probe.render();
      expect(send).not.toHaveBeenCalled();
    } finally { await probe.unmount(); }
  });
});
