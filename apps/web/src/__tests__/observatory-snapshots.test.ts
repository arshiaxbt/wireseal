// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/observatory/route';
import { ObservatoryPageContent } from '@/app/observatory/observatory-page-content';
import { ObservatoryView } from '@/components/observatory-view';
import { componentProbe } from './component-probe';

const state = vi.hoisted(() => ({ gateway: vi.fn(), integrity: vi.fn() }));
vi.mock('@/lib/runtime-env', () => ({ getGatewayServiceBinding: state.gateway }));
vi.mock('@/lib/wireseal-data', () => ({ getObservatoryIntegrityRoutes: state.integrity }));
vi.mock('@/hooks/use-reduced-motion', () => ({ useReducedMotion: () => true }));

const now = new Date().toISOString();
const snapshot = {
  object: 'observatory_snapshot', generated_at: now, window: '24h', data_source: 'receipt-store',
  summary: {
    total_providers: 1, zdr_providers: 0, oauth_providers: 0, observed_providers_24h: 1,
    total_observed_calls_24h: 42, global_success_rate_pct: 100, global_429_rate_pct: null,
    median_ttft_ms: null,
  },
  providers: [{
    provider: 'example', name: 'Example', authMode: 'byok', zdr: false,
    activeModelsCount: 2, observedCalls24h: 42, successRatePct: 100,
    rateLimit429Pct: null, p50TtftMs: null, p95TtftMs: null, p50TokPerSec: null,
    avgLatencyMs: null, lastObservedAt: now,
  }],
  fastest_routes: [],
} as const;

const fetcher = vi.fn<(url: string | Request, init?: RequestInit) => Promise<Response>>();
let probe: ReturnType<typeof componentProbe> | undefined;
beforeEach(() => {
  fetcher.mockReset();
  vi.stubGlobal('React', React);
  vi.stubGlobal('fetch', fetcher);
  state.gateway.mockReset().mockResolvedValue(null);
  state.integrity.mockReset().mockResolvedValue([]);
});
afterEach(async () => {
  await probe?.unmount();
  probe = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function initialSnapshot() {
  const page = await ObservatoryPageContent({});
  return page.props.children[1].props.initialData;
}

describe('observatory snapshots', () => {
  it.each([
    {},
    { ...snapshot, generated_at: 'unknown' },
    { ...snapshot, summary: null },
    { ...snapshot, providers: [null] },
    { ...snapshot, providers: [{ ...snapshot.providers[0], observedCalls24h: -1 }] },
    { ...snapshot, fastest_routes: [{}] },
  ])('does not cache malformed data or forward it to server rendering %#', async (body) => {
    fetcher.mockImplementation(async () => Response.json(body));
    const res = await GET();
    expect(res.status).toBe(502);
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    expect(await initialSnapshot()).toBeNull();
  });

  it('accepts a measured receipt snapshot with nullable metrics', async () => {
    fetcher.mockImplementation(async () => Response.json(snapshot));
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ...snapshot, integrity_routes: [] });
    expect(await initialSnapshot()).toMatchObject(snapshot);
  });

  it.each(['binding', 'transport'])('contains %s failures in a non-cacheable response', async (stage) => {
    const err = new Error('test-internal-message');
    if (stage === 'binding') state.gateway.mockRejectedValue(err);
    else fetcher.mockRejectedValue(err);
    const res = await GET();
    expect(res.status).toBe(502);
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    expect(await res.text()).not.toContain(err.message);
    expect(await initialSnapshot()).toBeNull();
  });

  it('releases non-OK response bodies and does not cache upstream errors', async () => {
    const cancel = vi.fn();
    fetcher.mockImplementation(async () => new Response(new ReadableStream({ cancel }), { status: 503 }));
    const res = await GET();
    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    expect(await initialSnapshot()).toBeNull();
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it('fails softly on empty JSON in the browser and leaves refresh enabled', async () => {
    fetcher.mockResolvedValue(Response.json({}));
    probe = componentProbe(() => ObservatoryView({ initialData: null }));
    await probe.render();
    expect(probe.find('role', 'alert')).toBeDefined();
    expect(probe.button('Refresh')?.props.disabled).toBe(false);
  });

  it.each(['server error', 'older snapshot', 'invalid integrity'])('retains the last good rows and reports %s', async (mode) => {
    fetcher.mockResolvedValue(mode === 'server error' ? Response.json({ error: 'failure' }, { status: 502 })
      : Response.json(mode === 'older snapshot'
        ? { ...snapshot, generated_at: new Date(0).toISOString(), providers: [] }
        : { ...snapshot, integrity_routes: [null] }));
    probe = componentProbe(() => ObservatoryView({ initialData: snapshot }));
    await probe.render();
    await act(async () => { probe!.button('Refresh')!.props.onClick!(); });
    expect(probe.find('role', 'alert')).toBeDefined();
    expect(probe.find('children', 'Example')).toBeDefined();
    expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe('manual');
  });

  it('unblocks refresh after a timeout and aborts the next request on unmount', async () => {
    vi.useFakeTimers();
    fetcher.mockImplementation(() => new Promise(() => {}));
    probe = componentProbe(() => ObservatoryView({ initialData: null }));
    await probe.render();
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(probe.button('Refresh')?.props.disabled).toBe(false);
    expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    await act(async () => { probe!.button('Refresh')!.props.onClick!(); });
    await probe.unmount();
    probe = undefined;
    expect(fetcher.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  });
});
