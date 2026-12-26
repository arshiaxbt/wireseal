// SPDX-License-Identifier: Apache-2.0
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildSentryEnvelope,
  captureSentryException,
  parseSentryDsn,
  redactSentryString,
  SENTRY_CAPTURE_TIMEOUT_MS,
} from '../telemetry/sentry.js';

describe('parseSentryDsn', () => {
  it('parses standard HTTPS Sentry DSNs cleanly', () => {
    const parsed = parseSentryDsn('https://abc123def456@o450123.ingest.us.sentry.io/450987654');
    expect(parsed).toEqual({
      raw: 'https://abc123def456@o450123.ingest.us.sentry.io/450987654',
      protocol: 'https:',
      publicKey: 'abc123def456',
      host: 'o450123.ingest.us.sentry.io',
      pathPrefix: '',
      projectId: '450987654',
      envelopeUrl: 'https://o450123.ingest.us.sentry.io/api/450987654/envelope/',
    });
  });

  it('parses HTTP self-hosted DSNs with ports and path prefixes', () => {
    const parsed = parseSentryDsn('  http://pub_key-1@localhost:9000/relay/sub/42  ');
    expect(parsed).toEqual({
      raw: 'http://pub_key-1@localhost:9000/relay/sub/42',
      protocol: 'http:',
      publicKey: 'pub_key-1',
      host: 'localhost:9000',
      pathPrefix: '/relay/sub',
      projectId: '42',
      envelopeUrl: 'http://localhost:9000/relay/sub/api/42/envelope/',
    });
  });

  it('rejects empty, non-HTTP(S), or malformed DSNs', () => {
    expect(parseSentryDsn(undefined)).toBeNull();
    expect(parseSentryDsn(null)).toBeNull();
    expect(parseSentryDsn('')).toBeNull();
    expect(parseSentryDsn('   ')).toBeNull();
    expect(parseSentryDsn('not-a-url')).toBeNull();
    expect(parseSentryDsn('ftp://abc123@sentry.io/123')).toBeNull();
    expect(parseSentryDsn('javascript:alert(1)')).toBeNull();
    expect(parseSentryDsn('https://sentry.io/123')).toBeNull(); // missing public key
    expect(parseSentryDsn('https://abc123@sentry.io/')).toBeNull(); // missing project id
    expect(parseSentryDsn('https://abc123@sentry.io')).toBeNull(); // missing project id
  });
});

describe('buildSentryEnvelope & secret redaction', () => {
  const dsn = parseSentryDsn('https://deadbeef00112233@o123.ingest.sentry.io/999')!;

  it('constructs a valid 3-line Sentry Envelope with parsed V8 stacktrace frames', () => {
    const err = new TypeError('Upstream connection failed');
    err.stack = [
      'TypeError: Upstream connection failed',
      '    at dispatchUpstream (file:///app/src/router.ts:128:15)',
      '    at async handleChat (/app/src/routes/chat.ts:44:9)',
      '    at node:internal/process/task_queues:95:5',
    ].join('\n');

    const envelope = buildSentryEnvelope(dsn, err, {
      service: 'wireseal-gateway',
      environment: 'production',
      release: 'wireseal@3.3.0',
      level: 'error',
      route: '/v1/chat/completions',
      requestId: 'req_01JTEST',
      timestamp: 1766340000.5,
      tags: { provider: 'openrouter', status: 502 },
      extra: { attempt: 2, ok: false },
    });

    expect(envelope.url).toBe('https://o123.ingest.sentry.io/api/999/envelope/');
    expect(envelope.headers['Content-Type']).toBe('application/x-sentry-envelope');
    expect(envelope.headers['X-Sentry-Auth']).toContain('sentry_key=deadbeef00112233');
    expect(envelope.headers['X-Sentry-Auth']).toContain('sentry_version=7');

    const lines = envelope.body.split('\n');
    expect(lines).toHaveLength(3);

    const header = JSON.parse(lines[0]!) as Record<string, unknown>;
    const itemHeader = JSON.parse(lines[1]!) as Record<string, unknown>;
    const payload = JSON.parse(lines[2]!) as Record<string, unknown>;

    expect(header.event_id).toMatch(/^[0-9a-f]{32}$/);
    expect(header.dsn).toBe(dsn.raw);
    expect(header.sent_at).toBe('2025-12-21T18:00:00.500Z');

    expect(itemHeader.type).toBe('event');
    expect(itemHeader.content_type).toBe('application/json');
    expect(itemHeader.length).toBe(new TextEncoder().encode(lines[2]!).byteLength);

    expect(payload.event_id).toBe(header.event_id);
    expect(payload.timestamp).toBe(1766340000.5);
    expect(payload.level).toBe('error');
    expect(payload.environment).toBe('production');
    expect(payload.release).toBe('wireseal@3.3.0');
    expect(payload.server_name).toBe('wireseal-gateway');
    expect(payload.tags).toEqual({
      service: 'wireseal-gateway',
      route: '/v1/chat/completions',
      request_id: 'req_01JTEST',
      provider: 'openrouter',
      status: '502',
    });
    expect(payload.extra).toEqual({ attempt: 2, ok: false });

    const excValues = (payload.exception as { values: Array<Record<string, unknown>> }).values;
    expect(excValues).toHaveLength(1);
    expect(excValues[0]?.type).toBe('TypeError');
    expect(excValues[0]?.value).toBe('Upstream connection failed');

    // Sentry frames are ordered oldest-to-newest (crash site last)
    const frames = (
      excValues[0]?.stacktrace as { frames: Array<Record<string, unknown>> }
    ).frames;
    expect(frames).toHaveLength(3);
    expect(frames[0]).toMatchObject({
      filename: 'node:internal/process/task_queues',
      lineno: 95,
      colno: 5,
      in_app: false,
    });
    expect(frames[2]).toMatchObject({
      function: 'dispatchUpstream',
      filename: 'file:///app/src/router.ts',
      lineno: 128,
      colno: 15,
      in_app: true,
    });
  });

  it('redacts API keys, tokens, Authorization headers, JWTs, and circular refs in message, tags, and extra', () => {
    const circular: Record<string, unknown> = { safeField: 'hello' };
    circular.self = circular;

    const secretErr = new Error(
      'Failed with Authorization: Bearer sk-or-v1-supersecretkey123456 and wsl_live_abcdefghijklmnop and ?key=AIzaSySecretGoogleKey123456789012345',
    );
    const envelope = buildSentryEnvelope(dsn, secretErr, {
      service: 'wireseal-web',
      tags: {
        authorization: 'Bearer topsecret123456',
        note: 'token=my_inline_secret_value',
      },
      extra: {
        apiKey: 'sk-proj-1234567890abcdef',
        'X-Provider-Key': 'gsk_supersecretgroqkey999',
        nested: {
          access_token: 'nvapi-secret-nvidia-token-1234',
          jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyXzEifQ.signature_part_secret',
          headerText: 'Authorization: Bearer my_bearer_token_999',
          safeCount: 42,
        },
        circular,
      },
    });

    expect(envelope.body).not.toContain('sk-or-v1-supersecretkey123456');
    expect(envelope.body).not.toContain('wsl_live_abcdefghijklmnop');
    expect(envelope.body).not.toContain('AIzaSySecretGoogleKey123456789012345');
    expect(envelope.body).not.toContain('topsecret123456');
    expect(envelope.body).not.toContain('my_inline_secret_value');
    expect(envelope.body).not.toContain('sk-proj-1234567890abcdef');
    expect(envelope.body).not.toContain('gsk_supersecretgroqkey999');
    expect(envelope.body).not.toContain('nvapi-secret-nvidia-token-1234');
    expect(envelope.body).not.toContain('signature_part_secret');
    expect(envelope.body).not.toContain('my_bearer_token_999');

    const payload = JSON.parse(envelope.body.split('\n')[2]!) as {
      tags: Record<string, string>;
      extra: Record<string, unknown>;
      exception: { values: Array<{ value: string }> };
    };
    expect(payload.tags.authorization).toBe('[REDACTED]');
    expect(payload.tags.note).toBe('token=[REDACTED]');
    expect(payload.extra.apiKey).toBe('[REDACTED]');
    expect(payload.extra['X-Provider-Key']).toBe('[REDACTED]');
    expect((payload.extra.nested as Record<string, unknown>).access_token).toBe('[REDACTED]');
    expect((payload.extra.nested as Record<string, unknown>).jwt).toBe('[REDACTED_JWT]');
    expect((payload.extra.nested as Record<string, unknown>).safeCount).toBe(42);
    expect((payload.extra.circular as Record<string, unknown>).self).toBe('[Circular]');
    expect(payload.exception.values[0]?.value).toContain('[REDACTED]');
  });

  it('redacts embedded URL credentials cleanly via redactSentryString', () => {
    const cleaned = redactSentryString('postgres://admin:superpass@db.example.com/wireseal');
    expect(cleaned).not.toContain('superpass');
    expect(cleaned).toBe('postgres://admin:[REDACTED]@db.example.com/wireseal');
  });
});

describe('captureSentryException', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is a clean no-op returning false when DSN is empty or invalid', async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    expect(await captureSentryException(undefined, new Error('boom'), {}, fetchSpy)).toBe(false);
    expect(await captureSentryException('', new Error('boom'), {}, fetchSpy)).toBe(false);
    expect(await captureSentryException('not-a-dsn', new Error('boom'), {}, fetchSpy)).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('posts envelope to Sentry and returns true on 2xx response', async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    const ok = await captureSentryException(
      'https://publickey123@o1.ingest.sentry.io/42',
      new Error('db timeout'),
      { service: 'wireseal-verifier', environment: 'staging' },
      fetchSpy,
    );

    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('https://o1.ingest.sentry.io/api/42/envelope/');
    expect(init?.method).toBe('POST');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('returns false and never throws on HTTP error or network rejection', async () => {
    const http500Fetch = vi.fn<typeof fetch>(async () => new Response('err', { status: 500 }));
    expect(
      await captureSentryException(
        'https://publickey123@o1.ingest.sentry.io/42',
        new Error('fail'),
        {},
        http500Fetch,
      ),
    ).toBe(false);

    const networkErrorFetch = vi.fn<typeof fetch>(async () => {
      throw new Error('ECONNREFUSED');
    });
    expect(
      await captureSentryException(
        'https://publickey123@o1.ingest.sentry.io/42',
        new Error('fail'),
        {},
        networkErrorFetch,
      ),
    ).toBe(false);
  });

  it('aborts hung fetch requests after 2.5s timeout and returns false without throwing', async () => {
    vi.useFakeTimers();
    let aborted = false;

    const hangingFetch = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            aborted = true;
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );

    const promise = captureSentryException(
      'https://publickey123@o1.ingest.sentry.io/42',
      new Error('slow sentry'),
      {},
      hangingFetch,
    );

    await vi.advanceTimersByTimeAsync(SENTRY_CAPTURE_TIMEOUT_MS + 10);
    expect(await promise).toBe(false);
    expect(aborted).toBe(true);
  });

  it('uses redirect: manual and rejects 3xx redirects without following them', async () => {
    let seenRedirect: RequestRedirect | undefined;
    let bodyCancelled = false;
    const redirectFetch = vi.fn<typeof fetch>(async (_input, init) => {
      seenRedirect = init?.redirect;
      const stream = new ReadableStream<Uint8Array>({
        cancel() {
          bodyCancelled = true;
        },
      });
      return new Response(stream, {
        status: 302,
        headers: { Location: 'https://evil.example/steal' },
      });
    });

    const ok = await captureSentryException(
      'https://publickey123@o1.ingest.sentry.io/42',
      new Error('redirect test'),
      {},
      redirectFetch,
    );
    expect(ok).toBe(false);
    expect(seenRedirect).toBe('manual');
    expect(bodyCancelled).toBe(true);
  });
});
