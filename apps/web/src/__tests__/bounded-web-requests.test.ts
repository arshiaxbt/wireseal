// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as ask } from '@/app/ask/route';
import { POST as search } from '@/app/.well-known/search/route';
import { POST as register } from '@/app/api/oauth/mcp/register/route';
import { POST as exchange } from '@/app/api/oauth/mcp/token/route';
import { POST as revoke } from '@/app/api/oauth/mcp/revoke/route';
import { POST as authorize } from '@/app/api/oauth/mcp/authorize/route';
import { POST as signIn } from '@/app/api/auth/[...all]/route';

const { handler, verify } = vi.hoisted(() => ({ handler: vi.fn(), verify: vi.fn() }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ origin: 'https://wireseal.dev', host: 'wireseal.dev' }),
}));
vi.mock('@/lib/credentials-store', () => ({ resolveCredentialActor: async () => ({ isDemo: true }) }));
vi.mock('@/lib/mcp-oauth', async (actual) => ({
  ...await actual<typeof import('@/lib/mcp-oauth')>(),
  resolveMcpOAuthOrigins: async () => ({ webOrigin: 'https://wireseal.dev' }),
}));
vi.mock('@/lib/auth', () => ({ getAuth: async () => ({ handler }) }));
vi.mock('@/lib/turnstile', () => ({ verifyTurnstileToken: verify }));
vi.mock('@/lib/email-guard', () => ({
  isDisposableEmailDomain: () => false,
  checkMagicLinkEmailGuard: async () => ({ ok: true }),
}));
vi.mock('@/lib/admin-controls', () => ({
  readAdminRuntimeControlsWithStatus: async () => ({ status: 'ok', controls: { extraBlockedEmailDomains: [] } }),
}));

const magic = '/api/auth/sign-in/magic-link';
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe.each([
  ['/ask', ask, 413],
  ['/.well-known/search', search, 413],
  ['/api/oauth/mcp/register', register, 413],
  ['/api/oauth/mcp/authorize', authorize, 413],
  ['/api/oauth/mcp/token', exchange, 400],
  ['/api/oauth/mcp/revoke', revoke, 400],
  [magic, signIn, 413],
] as const)('bounded upload to %s', (path, post, overLimit) => {
  it.each(['abort', 'timeout', 'oversize', 'declared', 'failed-read'] as const)(
    'ends %s with no locked reader, pending timers, or sign-in',
    async reason => {
      vi.useFakeTimers();
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      const controller = new AbortController();
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          if (reason === 'oversize') stream.enqueue(new Uint8Array(65_537));
          if (reason === 'failed-read') stream.error(new TypeError('read failed'));
        },
        cancel,
      });
      const request = new NextRequest('https://wireseal.dev' + path, {
        method: 'POST', signal: controller.signal, body, duplex: 'half',
        headers: {
          'Content-Type': 'application/json',
          ...(reason === 'declared' ? { 'Content-Length': '65537' } : {}),
        },
      });
      let result: Response | undefined;
      let failed = false;
      void post(request).then(r => { result = r; }, () => { failed = true; });
      await vi.advanceTimersByTimeAsync(1);
      if (reason === 'abort') controller.abort();
      await vi.advanceTimersByTimeAsync(reason === 'timeout' ? 5_000 : 1);
      expect(failed).toBe(false);
      expect(result?.status).toBe(reason === 'oversize' || reason === 'declared' ? overLimit : 400);
      expect(result?.headers.get('cache-control')).toContain('no-store');
      expect(body.locked).toBe(false);
      expect(cancel.mock.calls.length).toBe(reason === 'failed-read' ? 0 : 1);
      expect(vi.getTimerCount()).toBe(0);
      expect(verify.mock.calls.length).toBe(0);
      expect(handler.mock.calls.length).toBe(0);
    },
  );
});

it('forwards exactly the checked sign-in body and original headers to Better Auth once', async () => {
  const serialized = JSON.stringify({ email: 'local@example.test', callbackURL: '/keys?lang=fa', name: 'درود' });
  verify.mockResolvedValue({ ok: true });
  let forwarded = false;
  handler.mockImplementation(async (request: Request) => {
    forwarded = request.method === 'POST' && request.headers.get('x-example') === 'kept' &&
      await request.text() === serialized;
    return Response.json({ ok: true });
  });
  const result = await signIn(new NextRequest('https://wireseal.dev' + magic, {
    method: 'POST', body: serialized, headers: { 'Content-Type': 'application/json', 'x-example': 'kept' },
  }));
  expect(result.status).toBe(200);
  expect(forwarded).toBe(true);
  expect(verify.mock.calls[0]?.[2] instanceof AbortSignal).toBe(true);
  expect(handler.mock.calls.length).toBe(1);
});
