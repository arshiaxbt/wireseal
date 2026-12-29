// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_POSTHOG_HOST,
  getEphemeralDistinctId,
  isAnalyticsEnabled,
  resetAnalyticsStateForTests,
  resolvePostHogConfig,
  stripUrlQueryAndHash,
  trackFunnelEvent,
  WIRESEAL_FUNNEL_EVENTS,
} from '@/lib/analytics';
import { PostHogTracker } from '@/components/posthog-tracker';

globalThis.React = React;

describe('V97: Cookieless PostHog Analytics & Activation Funnel', () => {
  const savedKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  const savedHost = process.env.NEXT_PUBLIC_POSTHOG_HOST;

  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_POSTHOG_KEY;
    delete process.env.NEXT_PUBLIC_POSTHOG_HOST;
    resetAnalyticsStateForTests();
  });

  afterEach(() => {
    if (savedKey === undefined) {
      delete process.env.NEXT_PUBLIC_POSTHOG_KEY;
    } else {
      process.env.NEXT_PUBLIC_POSTHOG_KEY = savedKey;
    }
    if (savedHost === undefined) {
      delete process.env.NEXT_PUBLIC_POSTHOG_HOST;
    } else {
      process.env.NEXT_PUBLIC_POSTHOG_HOST = savedHost;
    }
    resetAnalyticsStateForTests();
    vi.restoreAllMocks();
  });

  it('no-ops cleanly when NEXT_PUBLIC_POSTHOG_KEY is unset without making any fetch calls', async () => {
    const fetchSpy = vi.fn();
    expect(isAnalyticsEnabled()).toBe(false);
    expect(resolvePostHogConfig()).toBeNull();

    const sent = await trackFunnelEvent(
      '$pageview',
      { $pathname: '/developers' },
      { fetchFn: fetchSpy as unknown as typeof fetch },
    );
    expect(sent).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('dispatches all activation funnel events via direct /capture/ fetch with zero cookies and persistence: memory', async () => {
    process.env.NEXT_PUBLIC_POSTHOG_KEY = 'phc_test_000000';
    expect(isAnalyticsEnabled()).toBe(true);

    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: typeof input === 'string' ? input : input.toString(), init });
      return new Response(JSON.stringify({ status: 1 }), { status: 200 });
    });

    const firstId = getEphemeralDistinctId();
    expect(firstId.startsWith('anon_')).toBe(true);

    for (const eventName of WIRESEAL_FUNNEL_EVENTS) {
      const ok = await trackFunnelEvent(
        eventName,
        eventName === 'wireseal_github_outbound'
          ? { source: 'landing', receiptId: 'rcpt_should_be_dropped', surface: 'web' }
          : {
              surface: 'web',
              provider: 'openrouter',
              step: 1,
              verified: true,
            },
        { fetchFn: mockFetch as unknown as typeof fetch },
      );
      expect(ok).toBe(true);
    }

    expect(calls).toHaveLength(WIRESEAL_FUNNEL_EVENTS.length);

    for (let i = 0; i < WIRESEAL_FUNNEL_EVENTS.length; i++) {
      const call = calls[i]!;
      expect(call.url).toBe(`${DEFAULT_POSTHOG_HOST}/capture/`);
      expect(call.init?.method).toBe('POST');
      expect(call.init?.credentials).toBe('omit');
      expect(call.init?.redirect).toBe('manual');
      expect(call.init?.keepalive).toBe(true);

      const body = JSON.parse(String(call.init?.body)) as {
        api_key: string;
        event: string;
        distinct_id: string;
        properties: Record<string, unknown>;
        timestamp: string;
      };
      expect(body.api_key).toBe('phc_test_000000');
      expect(body.event).toBe(WIRESEAL_FUNNEL_EVENTS[i]);
      expect(body.distinct_id).toBe(firstId);
      expect(body.properties.$lib).toBe('wireseal-cookieless');
      expect(body.properties.$process_person_profile).toBe(false);
      expect(body.properties.$ip).toBeNull();
      expect(body.properties.persistence).toBe('memory');
      if (WIRESEAL_FUNNEL_EVENTS[i] === 'wireseal_github_outbound') {
        expect(body.properties.source).toBe('landing');
        expect(body.properties.surface).toBeUndefined();
        expect(body.properties.receiptId).toBeUndefined();
      } else {
        expect(body.properties.surface).toBe('web');
        expect(body.properties.step).toBe(1);
        expect(body.properties.verified).toBe(true);
      }
      expect(typeof body.timestamp).toBe('string');
    }

    const rejected = await trackFunnelEvent(
      'wireseal_github_outbound',
      { source: 'arbitrary_value' },
      { fetchFn: mockFetch as unknown as typeof fetch },
    );
    expect(rejected).toBe(false);
  });

  it('respects custom NEXT_PUBLIC_POSTHOG_HOST (e.g. EU region) and rejects unsafe schemes', async () => {
    process.env.NEXT_PUBLIC_POSTHOG_KEY = 'phc_eu_key';
    process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://eu.i.posthog.com///';

    const mockFetch = vi.fn(
      async (_input: RequestInfo | URL) => new Response('{"status":1}', { status: 200 }),
    );
    const ok = await trackFunnelEvent(
      'wireseal_key_minted',
      { scopeCount: 3 },
      { fetchFn: mockFetch as unknown as typeof fetch },
    );
    expect(ok).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0]?.[0]).toBe('https://eu.i.posthog.com/capture/');

    // Reject javascript: or non-local http: hosts
    expect(resolvePostHogConfig({ apiKey: 'phc_x', host: 'javascript:alert(1)' })).toBeNull();
    expect(
      resolvePostHogConfig({ apiKey: 'phc_x', host: 'http://insecure.example.com' }),
    ).toBeNull();
  });

  it('strips sensitive PII properties and URL query strings before dispatching', async () => {
    process.env.NEXT_PUBLIC_POSTHOG_KEY = 'phc_privacy_test';
    const capturedBodies: Array<Record<string, unknown>> = [];
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response('{"status":1}', { status: 200 });
    });

    await trackFunnelEvent(
      'wireseal_oauth_started',
      {
        provider: 'openrouter',
        email: 'user@example.com',
        apiKey: 'wsl_live_secret_key',
        token: 'oauth_secret',
        prompt: 'private prompt text',
        nestedObj: { secret: true },
        $current_url: 'https://wireseal.dev/keys?code=secret_oauth_code#frag',
        $pathname: '/keys?token=abc',
      },
      { fetchFn: mockFetch as unknown as typeof fetch },
    );

    expect(capturedBodies).toHaveLength(1);
    const props = capturedBodies[0]!.properties as Record<string, unknown>;
    expect(props.provider).toBe('openrouter');
    expect(props.email).toBeUndefined();
    expect(props.apiKey).toBeUndefined();
    expect(props.token).toBeUndefined();
    expect(props.prompt).toBeUndefined();
    expect(props.nestedObj).toBeUndefined();
    expect(props.$current_url).toBe('https://wireseal.dev/keys');
    expect(props.$pathname).toBe('/keys');
    expect(stripUrlQueryAndHash('/verify?id=rcpt_123#proof')).toBe('/verify');
  });

  it('swallows redirects, non-2xx responses, and network errors without throwing', async () => {
    process.env.NEXT_PUBLIC_POSTHOG_KEY = 'phc_err_test';

    const redirectFetch = vi.fn(async () => new Response(null, { status: 302 }));
    expect(
      await trackFunnelEvent(
        'wireseal_connect_copied',
        { client: 'claude-code' },
        { fetchFn: redirectFetch as unknown as typeof fetch },
      ),
    ).toBe(false);

    const failFetch = vi.fn(async () => new Response('error', { status: 503 }));
    expect(
      await trackFunnelEvent(
        'wireseal_receipt_verified',
        { valid: true },
        { fetchFn: failFetch as unknown as typeof fetch },
      ),
    ).toBe(false);

    const throwFetch = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(
      await trackFunnelEvent(
        'wireseal_receipt_verified',
        { valid: true },
        { fetchFn: throwFetch as unknown as typeof fetch },
      ),
    ).toBe(false);
  });

  it('renders PostHogTracker with zero DOM footprint', () => {
    const html = renderToStaticMarkup(React.createElement(PostHogTracker));
    expect(html).toBe('');
  });

  it('publishes /developers/reference with proper SEO metadata and links from /developers', async () => {
    const { metadata: refMetadata } = await import('@/app/developers/reference/page');
    const DevelopersPage = (await import('@/app/developers/page')).default;

    expect(refMetadata.title).toBe('Interactive API Reference');
    expect(refMetadata.alternates?.canonical).toBe('/developers/reference');

    const devsHtml = renderToStaticMarkup(React.createElement(DevelopersPage));
    expect(devsHtml).toContain('href="/developers/reference"');
  });
});
