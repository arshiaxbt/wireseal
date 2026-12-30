// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/observatory/route';
import { ObservatoryPageContent } from '@/app/observatory/observatory-page-content';
import { ObservatoryView } from '@/components/observatory-view';
import { componentProbe } from './component-probe';

const state = vi.hoisted(() => ({ gateway: vi.fn(), integrity: vi.fn(), env: vi.fn() }));
vi.mock('@/lib/runtime-env', () => ({ getGatewayServiceBinding: state.gateway, readRuntimeEnvVar: state.env }));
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
  state.env.mockReset().mockResolvedValue(undefined);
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
  it('does not contact the gateway or load evidence in offline demo mode', async () => {
    state.env.mockImplementation(async name => name === 'WIRESEAL_OFFLINE_DEMO' ? 'true' : undefined);
    fetcher.mockImplementation(async () => Response.json(snapshot));
    expect(await initialSnapshot()).toBeNull();
    const res = await GET();
    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    expect(fetcher).not.toHaveBeenCalled();
    expect(state.gateway).not.toHaveBeenCalled();
    expect(state.integrity).not.toHaveBeenCalled();
  });

  it('hydrates offline without retrying a known unavailable feed until Refresh', async () => {
    state.env.mockImplementation(async name => name === 'WIRESEAL_OFFLINE_DEMO' ? 'true' : undefined);
    const page = await ObservatoryPageContent({});
    fetcher.mockImplementation(async () => Response.json(snapshot));
    probe = componentProbe(() => ObservatoryView(page.props.children[1].props));
    await probe.render();
    expect(fetcher).not.toHaveBeenCalled();
    expect(probe.find('children', 'Offline')).toBeDefined();
    expect(probe.button('Refresh')?.props.disabled).toBe(false);
    await act(async () => { probe!.button('Refresh')!.props.onClick!(); });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(probe.find('children', 'Example')).toBeDefined();
    expect(probe.find('children', 'Offline')).toBeUndefined();
  });

  it('still retries a transient upstream 503 after hydration', async () => {
    fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const page = await ObservatoryPageContent({});
    fetcher.mockImplementation(async () => Response.json(snapshot));
    probe = componentProbe(() => ObservatoryView(page.props.children[1].props));
    await probe.render();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(probe.find('children', 'Example')).toBeDefined();
  });

  it.each(['binding', 'http'])('rejects redirects during server rendering and in the API over %s', async mode => {
    const cancel = vi.fn();
    fetcher.mockImplementation(async () => new Response(new ReadableStream({ cancel }), { status: 307 }));
    if (mode === 'binding') state.gateway.mockResolvedValue({ fetch: fetcher });
    expect(await initialSnapshot()).toBeNull();
    expect((await GET()).status).toBe(502);
    expect(cancel).toHaveBeenCalledTimes(2);
    for (const [input, init] of fetcher.mock.calls) {
      expect(init?.redirect ?? (input instanceof Request ? input.redirect : undefined)).toBe('manual');
    }
  });

  it.each(['headers', 'body'])('bounds stalled service binding %s on both server paths', async phase => {
    vi.useFakeTimers();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    fetcher.mockImplementation(async () => phase === 'headers'
      ? new Promise<Response>(() => {})
      : new Response(new ReadableStream({ cancel })));
    state.gateway.mockResolvedValue({ fetch: fetcher });
    const page = initialSnapshot();
    const api = GET();
    await vi.advanceTimersByTimeAsync(4_501);
    expect(await Promise.race([page, Promise.resolve('pending')])).toBeNull();
    await vi.advanceTimersByTimeAsync(3_500);
    const result = await Promise.race([api, Promise.resolve(null)]);
    expect(result?.status).toBe(502);
    expect(result?.headers.get('Cache-Control')).toContain('no-store');
    if (phase === 'body') expect(cancel).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('returns sound provider telemetry when the optional integrity query stalls', async () => {
    vi.useFakeTimers();
    state.integrity.mockImplementation(() => new Promise(() => {}));
    fetcher.mockImplementation(async () => Response.json(snapshot));
    const page = initialSnapshot();
    const api = GET();
    await vi.advanceTimersByTimeAsync(2_001);
    expect(await Promise.race([page, Promise.resolve(null)])).toMatchObject({ ...snapshot, integrity_routes: [] });
    const result = await Promise.race([api, Promise.resolve(null)]);
    expect(result?.status).toBe(200);
    expect(await result!.json()).toMatchObject({ ...snapshot, integrity_routes: [] });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops waiting for telemetry and optional evidence on disconnect', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const controller = new AbortController();
    fetcher.mockImplementation(async () => new Response(new ReadableStream({ cancel })));
    state.integrity.mockImplementation(() => new Promise(() => {}));
    const api = GET(new Request('https://example.test/api/observatory', { signal: controller.signal }));
    await vi.advanceTimersByTimeAsync(1);
    controller.abort();
    await vi.advanceTimersByTimeAsync(1);
    const result = await Promise.race([api, Promise.resolve(null)]);
    expect(result?.status).toBe(502);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('caps telemetry before parsing and does not cache oversized responses', async () => {
    fetcher.mockImplementation(async () => Response.json(snapshot, {
      headers: { 'Content-Length': String(2 * 1024 * 1024 + 1) },
    }));
    expect(await initialSnapshot()).toBeNull();
    const res = await GET();
    expect(res.status).toBe(502);
    expect(res.headers.get('Cache-Control')).toContain('no-store');
  });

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

  it('reports observed zero only after receiving a valid snapshot', async () => {
    const summary = { ...snapshot.summary, observed_providers_24h: 0, total_observed_calls_24h: 0,
      global_success_rate_pct: null };
    const providers = [{ ...snapshot.providers[0], observedCalls24h: 0, successRatePct: null, lastObservedAt: null }];
    fetcher.mockResolvedValue(Response.json({ ...snapshot, summary, providers }));
    probe = componentProbe(() => ObservatoryView({ initialData: null }));
    await probe.render();
    expect(probe.find('children', '0/1 providers observed')).toBeDefined();
    expect(probe.find('children', '0/10 min samples')).toBeDefined();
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
