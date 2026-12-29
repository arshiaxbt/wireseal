// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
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

  it.each([500, 429, 302])('automatically falls back to Resend on Loops status %i', async (status) => {
    const urls: string[] = [];
    globalThis.fetch = vi.fn(async (url: string) => {
      urls.push(url);
      if (url.includes('loops.so')) return new Response(null, { status });
      return Response.json({ id: 'queued' });
    }) as unknown as typeof fetch;

    const config: TransactionalEmailConfig = {
      loopsApiKey: 'loops_secret',
      loopsTemplateId: 'cm_magic_123',
      resendApiKey: 're_fallback',
      resendFromEmail: 'Wireseal Auth <auth@wireseal.dev>',
    };

    const result = await deliverTransactionalEmail(config, SAMPLE_PAYLOAD);
    expect(result).toEqual({ ok: true, provider: 'resend' });
    expect(urls).toEqual(['https://app.loops.so/api/v1/transactional', 'https://api.resend.com/emails']);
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
    globalThis.fetch = vi.fn(async () => Response.json({ id: 'queued' })) as unknown as typeof fetch;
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

describe('transactional mail acknowledgements and deadlines', () => {
  const config = {
    loopsApiKey: undefined,
    loopsTemplateId: undefined,
    resendApiKey: crypto.randomUUID(),
    resendFromEmail: 'dev@example.com',
  };
  const both = { ...config, loopsApiKey: crypto.randomUUID(), loopsTemplateId: 'magic-link' };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('uses the configured sender on each attempt and never reuses the other transport’s authorization', async () => {
    const authenticated: boolean[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const first = url.includes('loops.so');
      const headers = new Headers(init?.headers);
      authenticated.push(headers.get('Authorization') === 'Bearer ' + (first ? both.loopsApiKey : both.resendApiKey));
      return first ? Response.json({ success: false }) : Response.json({ id: 'queued' });
    }));
    expect(await deliverTransactionalEmail(both, SAMPLE_PAYLOAD)).toEqual({ ok: true, provider: 'resend' });
    expect(authenticated).toEqual([true, true]);
  });

  it.each([null, {}, { id: '' }, { id: 5 }, { id: 'value', error: 'failed' }, { error: null }])(
    'does not acknowledge malformed Resend success %#',
    async payload => {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json(payload)));
      expect(await deliverTransactionalEmail(config, SAMPLE_PAYLOAD))
        .toEqual({ ok: false, provider: 'resend', reason: 'send_failed' });
    },
  );

  it('does not follow a redirect or accept a success shape in the redirect body', async () => {
    let mode: RequestRedirect | undefined;
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      mode = init?.redirect;
      return Response.json({ id: 'unlikely' }, { status: 307 });
    });
    vi.stubGlobal('fetch', fetcher);
    expect(await deliverTransactionalEmail(config, SAMPLE_PAYLOAD))
      .toEqual({ ok: false, provider: 'resend', reason: 'send_failed' });
    expect(mode).toBe('manual');
    expect(fetcher.mock.calls.length).toBe(1);
  });

  it.each([
    [429, {}], [403, { name: 'daily_quota_exceeded' }], [422, { message: 'Rate limit exceeded' }],
  ] as const)('reports quota refusal from Resend (%i)', async (status, error) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(error, { status })));
    expect(await deliverTransactionalEmail(config, SAMPLE_PAYLOAD))
      .toEqual({ ok: false, provider: 'resend', reason: 'quota_exceeded' });
  });

  it('uses the fallback when the Loops acknowledgement exceeds 64 KiB', async () => {
    const fetcher = vi.fn(async (url: string) => url.includes('loops.so')
      ? new Response(new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(JSON.stringify({ success: true, x: 'x'.repeat(65_536) })));
            c.close();
          },
        }))
      : Response.json({ id: 'resend-id' }));
    vi.stubGlobal('fetch', fetcher);
    expect(await deliverTransactionalEmail(both, SAMPLE_PAYLOAD)).toEqual({ ok: true, provider: 'resend' });
    expect(fetcher.mock.calls.length).toBe(2);
  });

  it.each(['headers', 'body'])('releases stalled %s on both attempts', async (stage) => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      if (stage === 'headers') return new Promise<Response>(() => {});
      return new Response(new ReadableStream({ cancel }));
    }));
    let outcome: unknown;
    void deliverTransactionalEmail(both, SAMPLE_PAYLOAD).then(value => { outcome = value; });
    await vi.advanceTimersByTimeAsync(20_001);
    expect(outcome).toEqual({ ok: false, provider: 'resend', reason: 'send_failed' });
    expect(signals.filter(s => s.aborted)).toHaveLength(2);
    expect(cancel).toHaveBeenCalledTimes(stage === 'body' ? 2 : 0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
