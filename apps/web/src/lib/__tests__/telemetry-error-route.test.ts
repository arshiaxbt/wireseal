// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockCaptureSentryException, mockReadRuntimeEnvVar } = vi.hoisted(() => ({
  mockCaptureSentryException: vi.fn(async () => true),
  mockReadRuntimeEnvVar: vi.fn(async (key: string) =>
    key === 'SENTRY_DSN' ? 'https://public@o1.ingest.sentry.io/1' : 'production',
  ),
}));

vi.mock('@wireseal/shared/telemetry/sentry', async (importOriginal) => ({
  ...await importOriginal<typeof import('@wireseal/shared/telemetry/sentry')>(),
  captureSentryException: mockCaptureSentryException,
}));

vi.mock('@/lib/runtime-env', () => ({
  readRuntimeEnvVar: mockReadRuntimeEnvVar,
  getCloudflareExecutionContext: async () => null,
}));

import { POST } from '@/app/api/telemetry/error/route';

function report(body: Record<string, unknown>, ip: string) {
  return POST(
    new Request('https://wireseal.dev/api/telemetry/error', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'cf-connecting-ip': ip,
      },
      body: JSON.stringify(body),
    }),
  );
}

describe('POST /api/telemetry/error external translation DOM noise filter', () => {
  beforeEach(() => {
    mockCaptureSentryException.mockClear();
  });

  it.each([
    "Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node.",
    "Failed to execute 'insertBefore' on 'Node': The node before which the new node is to be inserted is not a child of this node.",
    'The object can not be found here.',
  ])('drops harmless NotFoundError DOM mutation noise: %s', async (message) => {
    const res = await report({ name: 'NotFoundError', message }, '198.51.100.1');
    expect(res.status).toBe(204);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(mockCaptureSentryException).not.toHaveBeenCalled();
  });

  const REAL_BUNDLE_STACK = 'at render (https://wireseal.dev/_next/static/chunks/app-123456ab.js:12:4)';

  it.each([
    { name: 'NotFoundError', message: 'API route not found' },
    { name: 'TypeError', message: "Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node." },
    { name: 'ReferenceError', message: 'foo is not defined' },
    { name: 'Error', message: 'The object can not be found here.' },
  ])('forwards real Wireseal bundle errors to Sentry: $name / $message', async ({ name, message }) => {
    const res = await report({ name, message, route: '/models', stack: REAL_BUNDLE_STACK }, '198.51.100.2');
    expect(res.status).toBe(204);
    expect(mockCaptureSentryException).toHaveBeenCalledTimes(1);
    expect(mockCaptureSentryException).toHaveBeenCalledWith(
      'https://public@o1.ingest.sentry.io/1',
      expect.objectContaining({ name, message: '', stack: 'at /_next/static/chunks/app-123456ab.js:12:4' }),
      expect.objectContaining({ service: 'wireseal-web', route: '/models', omitExceptionDetails: true }),
    );
  });

  it.each([
    { label: 'WIRESEAL-K stackless TypeError without digest', body: { name: 'TypeError', message: 'Cannot read properties of null', route: '/models', source: 'route-error-boundary' } },
    { label: 'third-party browser extension stack without Wireseal chunks', body: { name: 'TypeError', message: 'boom', route: '/models', stack: 'at inject (chrome-extension://abcdef/content.js:10:2)' } },
    { label: 'transient Failed to fetch (visible tab)', body: { name: 'TypeError', message: 'Failed to fetch', route: '/models', stack: REAL_BUNDLE_STACK } },
    { label: 'transient Load failed (visible tab)', body: { name: 'TypeError', message: 'Load failed', route: '/models', stack: REAL_BUNDLE_STACK } },
    { label: 'transient Firefox NetworkError', body: { name: 'TypeError', message: 'NetworkError when attempting to fetch resource.', route: '/models', stack: REAL_BUNDLE_STACK } },
    { label: 'transient AbortError (visible tab)', body: { name: 'AbortError', message: 'The user aborted a request.', route: '/models', stack: REAL_BUNDLE_STACK } },
    { label: 'transient cancelled message', body: { name: 'Error', message: 'cancelled', route: '/models', stack: REAL_BUNDLE_STACK } },
    { label: 'ResizeObserver loop browser noise', body: { name: 'Error', message: 'ResizeObserver loop completed with undelivered notifications.', route: '/models', stack: REAL_BUNDLE_STACK } },
    { label: 'WIRESEAL-J Turbopack-only generic Error without digest', body: { name: 'Error', message: 'Runtime chunk mismatch', route: '/models', source: 'route-error-boundary', stack: 'at t (https://wireseal.dev/_next/static/chunks/turbopack-a1b2c3d4.js:1:420)\nat n (https://wireseal.dev/_next/static/chunks/turbopack-e5f6g7h8.js:1:99)' } },
    { label: 'Turbopack stale deploy module factory error', body: { name: 'Error', message: 'Module 42 was instantiated because it was required from module 11, but the module factory is not available.', route: '/models', stack: REAL_BUNDLE_STACK } },
    { label: 'Turbopack stale deploy Cannot find module error', body: { name: 'Error', message: "Cannot find module './9876.js'", route: '/models', stack: REAL_BUNDLE_STACK } },
  ])('drops non-actionable client noise ($label)', async ({ body }) => {
    const res = await report(body, '198.51.100.11');
    expect(res.status).toBe(204);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(mockCaptureSentryException).not.toHaveBeenCalled();
  });
});

describe('minimal browser diagnostics', () => {
  beforeEach(() => { mockCaptureSentryException.mockClear(); });

  it('sanitizes older clients again at the route before forwarding to Sentry', async () => {
    const input = {
      name: 'custom-input', message: 'custom-input', route: '/ar/verify/custom-input?q=example',
      source: 'custom-input', digest: 'custom-input',
      stack: 'at custom-input (https://example.test/_next/static/chunks/123456ab.js:19:7)\nat /custom-input:1:2',
    };
    expect((await report(input, '198.51.100.3')).status).toBe(204);
    expect(mockCaptureSentryException).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: 'Error', message: '', stack: 'at /_next/static/chunks/123456ab.js:19:7' }),
      expect.objectContaining({ route: '/verify', tags: { source: 'error-boundary' }, omitExceptionDetails: true }),
    );
  });

  it('keeps the approved source and numeric digest, drops unknown routes and avoids server frames', async () => {
    await report({ name: 'Error', route: '/unknown', source: 'global-error-boundary', digest: '13846' }, '198.51.100.4');
    expect(mockCaptureSentryException).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ stack: '' }),
      expect.objectContaining({ route: undefined, tags: { source: 'global-error-boundary', digest: '13846' } }),
    );
  });

  it.each([{}, { source: 'unused' }])('drops empty events', async (input) => {
    expect((await report(input, '198.51.100.5')).status).toBe(204);
    expect(mockCaptureSentryException).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'ChunkLoadError', message: 'Chunk failed' },
    { name: 'Error', message: 'Failed to load chunk /_next/static/chunks/123.js from module 27' },
    { name: 'Error', message: 'Loading chunk 482 failed. (timeout: https://wireseal.dev/_next/static/chunks/482.js)' },
    { name: 'Error', message: 'Loading CSS chunk styles-abc failed.' },
    { name: 'TypeError', message: 'Failed to fetch dynamically imported module: https://wireseal.dev/_next/static/chunks/3auahouvu2m67.js' },
    { name: 'TypeError', message: 'Importing a module script failed.' },
  ])('suppresses stale-deploy chunk skew noise: $name / $message', async (input) => {
    const res = await report({ ...input, route: '/models' }, '198.51.100.6');
    expect(res.status).toBe(204);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(mockCaptureSentryException).not.toHaveBeenCalled();
  });

  it('keeps DB/server-stack ChunkLoadError and real Turbopack runtime TypeError frames', async () => {
    const serverRes = await report(
      { name: 'ChunkLoadError', message: 'Loading chunk 12 failed', stack: 'at @wireseal/db/client.js:12:4' },
      '198.51.100.7',
    );
    expect(serverRes.status).toBe(204);
    expect(mockCaptureSentryException).toHaveBeenCalledTimes(1);

    mockCaptureSentryException.mockClear();
    const runtimeRes = await report(
      {
        name: 'TypeError',
        message: 'Cannot read properties of undefined',
        route: '/models',
        stack: 'at render (https://wireseal.dev/_next/static/chunks/3auahouvu2m67.js:1:42)',
      },
      '198.51.100.8',
    );
    expect(runtimeRes.status).toBe(204);
    expect(mockCaptureSentryException).toHaveBeenCalledTimes(1);
    expect(mockCaptureSentryException).toHaveBeenCalledWith(
      'https://public@o1.ingest.sentry.io/1',
      expect.objectContaining({
        name: 'TypeError',
        message: '',
        stack: 'at /_next/static/chunks/3auahouvu2m67.js:1:42',
      }),
      expect.objectContaining({ service: 'wireseal-web', route: '/models', omitExceptionDetails: true }),
    );
  });

  it.each(['abort', 'timeout', 'oversize'] as const)('ends %s with a released reader even when cancel stalls', async (reason) => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      const controller = new AbortController();
      const body = new ReadableStream<Uint8Array>({
        start(stream) { if (reason === 'oversize') stream.enqueue(new Uint8Array(8_193)); },
        cancel,
      });
      const request = new Request('https://example.test/api/telemetry/error', {
        method: 'POST', signal: controller.signal, body, duplex: 'half',
      } as RequestInit);
      const pending = POST(request);
      if (reason === 'abort') controller.abort();
      let status: number | undefined;
      void pending.then((r) => { status = r.status; });
      await vi.advanceTimersByTimeAsync(reason === 'timeout' ? 5_000 : 1);
      expect(status).toBe(reason === 'oversize' ? 413 : 204);
      expect(body.locked).toBe(false);
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      expect(mockCaptureSentryException).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
});
