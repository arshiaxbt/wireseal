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

  it.each([
    { name: 'NotFoundError', message: 'API route not found' },
    { name: 'TypeError', message: "Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node." },
    { name: 'ReferenceError', message: 'foo is not defined' },
    { name: 'Error', message: 'The object can not be found here.' },
  ])('forwards real errors to Sentry: $name / $message', async ({ name, message }) => {
    const res = await report({ name, message, route: '/models' }, '198.51.100.2');
    expect(res.status).toBe(204);
    expect(mockCaptureSentryException).toHaveBeenCalledTimes(1);
    expect(mockCaptureSentryException).toHaveBeenCalledWith(
      'https://public@o1.ingest.sentry.io/1',
      expect.objectContaining({ name, message }),
      expect.objectContaining({ service: 'wireseal-web', route: '/models' }),
    );
  });
});
