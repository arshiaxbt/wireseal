// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockResendSend } = vi.hoisted(() => ({
  mockResendSend: vi.fn(),
}));

vi.mock('resend', () => ({
  Resend: class MockResend {
    emails = {
      send: mockResendSend,
    };
  },
}));

import {
  deliverTransactionalEmail,
  hasConfiguredEmailTransport,
  type TransactionalEmailConfig,
} from '@/lib/email-delivery';

const SAMPLE_PAYLOAD = {
  to: 'dev@example.com',
  subject: 'Sign in to Wireseal',
  html: '<p>Sign in</p>',
  dataVariables: {
    url: 'https://wireseal.dev/api/auth/magic-link/verify?token=abc',
    email: 'dev@example.com',
    expiresMinutes: 10,
  },
} as const;

describe('V95: Loops primary transactional email delivery + automatic Resend fallback', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mockResendSend.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('reports transport availability accurately for Loops, Resend, or neither', () => {
    expect(
      hasConfiguredEmailTransport({
        loopsApiKey: 'loops_key',
        loopsTemplateId: 'tmpl_magic',
        resendApiKey: undefined,
        resendFromEmail: 'auth@wireseal.dev',
      }),
    ).toBe(true);

    expect(
      hasConfiguredEmailTransport({
        loopsApiKey: 'loops_key',
        loopsTemplateId: undefined,
        resendApiKey: undefined,
        resendFromEmail: 'auth@wireseal.dev',
      }),
    ).toBe(false);

    expect(
      hasConfiguredEmailTransport({
        loopsApiKey: undefined,
        loopsTemplateId: undefined,
        resendApiKey: 're_key',
        resendFromEmail: 'auth@wireseal.dev',
      }),
    ).toBe(true);
  });

  it('sends via Loops with redirect:manual first and skips Resend when Loops succeeds', async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const config: TransactionalEmailConfig = {
      loopsApiKey: 'loops_secret',
      loopsTemplateId: 'cm_magic_123',
      resendApiKey: 're_fallback',
      resendFromEmail: 'Wireseal Auth <auth@wireseal.dev>',
    };

    const result = await deliverTransactionalEmail(config, SAMPLE_PAYLOAD);
    expect(result).toEqual({ ok: true, provider: 'loops' });
    expect(mockResendSend).not.toHaveBeenCalled();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://app.loops.so/api/v1/transactional');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({
      transactionalId: 'cm_magic_123',
      email: 'dev@example.com',
      dataVariables: SAMPLE_PAYLOAD.dataVariables,
    });
  });

  it('automatically falls back to Resend when Loops returns 5xx, 429, or redirect', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(null, { status: 302, headers: { location: 'https://evil.example' } }),
    ) as unknown as typeof fetch;
    mockResendSend.mockResolvedValueOnce({ data: { id: 're_123' }, error: null });

    const config: TransactionalEmailConfig = {
      loopsApiKey: 'loops_secret',
      loopsTemplateId: 'cm_magic_123',
      resendApiKey: 're_fallback',
      resendFromEmail: 'Wireseal Auth <auth@wireseal.dev>',
    };

    const result = await deliverTransactionalEmail(config, SAMPLE_PAYLOAD);
    expect(result).toEqual({ ok: true, provider: 'resend' });
    expect(mockResendSend).toHaveBeenCalledTimes(1);
  });

  it('classifies Loops 429 rate-limit cleanly when no Resend fallback is configured', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ success: false, message: 'Rate limit exceeded' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as unknown as typeof fetch;

    const result = await deliverTransactionalEmail(
      {
        loopsApiKey: 'loops_secret',
        loopsTemplateId: 'cm_magic_123',
        resendApiKey: undefined,
        resendFromEmail: 'Wireseal Auth <auth@wireseal.dev>',
      },
      SAMPLE_PAYLOAD,
    );
    expect(result).toEqual({ ok: false, reason: 'quota_exceeded', provider: 'loops' });
  });

  it('uses Resend directly when Loops is unconfigured and returns not_configured when both are absent', async () => {
    mockResendSend.mockResolvedValueOnce({ data: { id: 're_ok' }, error: null });
    const resendOnly = await deliverTransactionalEmail(
      {
        loopsApiKey: undefined,
        loopsTemplateId: undefined,
        resendApiKey: 're_only',
        resendFromEmail: 'Wireseal Auth <auth@wireseal.dev>',
      },
      SAMPLE_PAYLOAD,
    );
    expect(resendOnly).toEqual({ ok: true, provider: 'resend' });

    const none = await deliverTransactionalEmail(
      {
        loopsApiKey: undefined,
        loopsTemplateId: undefined,
        resendApiKey: undefined,
        resendFromEmail: 'Wireseal Auth <auth@wireseal.dev>',
      },
      SAMPLE_PAYLOAD,
    );
    expect(none).toEqual({ ok: false, reason: 'not_configured' });
  });
});
