// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockCaptureSentryException, mockReadRuntimeEnvVar } = vi.hoisted(() => ({
  mockCaptureSentryException: vi.fn(async () => true),
  mockReadRuntimeEnvVar: vi.fn(async (key: string) =>
    key === 'SENTRY_DSN' ? 'https://public@o1.ingest.sentry.io/1' : 'production',
  ),
}));

vi.mock('@wireseal/shared/telemetry/sentry', () => ({
  captureSentryException: mockCaptureSentryException,
}));

vi.mock('@/lib/runtime-env', () => ({
  readRuntimeEnvVar: mockReadRuntimeEnvVar,
}));

import { isExternalNextProtocolNoise, onRequestError } from '@/instrumentation';

const SAMPLE_REQUEST = {
  path: '/keys',
  method: 'GET',
  headers: {},
};

const SAMPLE_CONTEXT = {
  routerKind: 'App Router',
  routePath: '/keys/page',
  routeType: 'render',
};

describe('instrumentation onRequestError Next.js protocol probe filter', () => {
  beforeEach(() => {
    delete process.env.SENTRY_DSN;
    mockCaptureSentryException.mockClear();
    mockReadRuntimeEnvVar.mockClear();
  });

  it.each([
    ['malformed router state header', new Error('The router state header was sent but could not be parsed.')],
    ['missing server action probe', new Error('Failed to find Server Action "abc".')],
    ['NEXT_NOT_FOUND digest', { digest: 'NEXT_NOT_FOUND' }],
    ['NEXT_REDIRECT digest', { digest: 'NEXT_REDIRECT;replace;/keys;307;' }],
    ['NEXT_HTTP_ERROR_FALLBACK 404 digest', { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }],
  ])('drops non-bug %s before env lookup or Sentry capture', async (_label, err) => {
    expect(isExternalNextProtocolNoise(err)).toBe(true);
    await onRequestError(err, SAMPLE_REQUEST, SAMPLE_CONTEXT);
    expect(mockReadRuntimeEnvVar).not.toHaveBeenCalled();
    expect(mockCaptureSentryException).not.toHaveBeenCalled();
  });

  it.each([
    ['TypeError', new TypeError('Cannot read properties of undefined')],
    ['Neon connection timeout', new Error('Neon connection timeout')],
    ['TypeError mimicking probe message', new TypeError('The router state header was sent but could not be parsed.')],
    ['HTTP 500 fallback digest', { digest: 'NEXT_HTTP_ERROR_FALLBACK;500' }],
    ['null value', null],
  ])('forwards real error (%s) to Sentry with expected metadata', async (_label, err) => {
    expect(isExternalNextProtocolNoise(err)).toBe(false);
    await onRequestError(err, SAMPLE_REQUEST, SAMPLE_CONTEXT);
    expect(mockCaptureSentryException).toHaveBeenCalledTimes(1);
    expect(mockCaptureSentryException).toHaveBeenCalledWith(
      'https://public@o1.ingest.sentry.io/1',
      err,
      {
        service: 'wireseal-web',
        environment: 'production',
        release: '5.5.0',
        route: '/keys/page',
        omitExceptionDetails: true,
        tags: {
          method: 'GET',
          routerKind: 'App Router',
          routeType: 'render',
        },
      },
    );
  });
});

it('does not use the incoming path or an arbitrary request method as fallback metadata', async () => {
  mockCaptureSentryException.mockClear();
  await onRequestError(new Error('example'), { ...SAMPLE_REQUEST, path: '/verify/example', method: 'EXAMPLE' }, {});
  expect(mockCaptureSentryException).toHaveBeenCalledWith(
    expect.any(String), expect.any(Error),
    expect.objectContaining({ route: 'unknown', omitExceptionDetails: true, tags: expect.objectContaining({ method: 'other' }) }),
  );
});
