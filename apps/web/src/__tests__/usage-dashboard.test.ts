// SPDX-License-Identifier: AGPL-3.0-only
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UsageDashboard, type UsageTelemetryPayload } from '@/components/usage-dashboard';
import { EN_KEYS_UI as ui } from '@/components/keys-console-locales/en';
import { componentProbe } from './component-probe';

vi.mock('@/hooks/use-reduced-motion', () => ({ useReducedMotion: () => true }));

function snapshot(daysRequested: number, requestsToday: number): UsageTelemetryPayload {
  return {
    daysRequested, requestsToday, available: true, byProvider: {},
    promptTokensToday: 0, completionTokensToday: 0, estimatedUsdSavedToday: 0,
    failoversDodgedToday: 0,
  };
}

let probe: ReturnType<typeof componentProbe>;
let initial: UsageTelemetryPayload | null;
const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const count = () => probe.all().find((node) => typeof node.props.format === 'function')?.props.value;
const error = () => probe.find('children', ui.usageLoadError);
const refresh = () => probe.find('aria-label', ui.usageRefresh)!;

beforeEach(() => {
  fetcher.mockReset();
  vi.stubGlobal('fetch', fetcher);
  initial = snapshot(7, 7);
  probe = componentProbe(() => UsageDashboard({
    keys: [], authHeaders: () => ({}), connectedProviderCount: 0, initialTelemetry: initial,
    connectGuideHref: '/connect', onOpenSources() {}, onRunTestPing() {},
    pinging: false, locale: 'en', ui,
  }));
});
afterEach(async () => {
  await probe.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('usage telemetry windows', () => {
  it('preserves the current locale and escapes the receipt on a usage log link', async () => {
    const initialTelemetry = {
      ...snapshot(7, 1),
      recentLogs: [{
        timestampMs: Date.now(), apiKeyId: null, modelRequested: 'm', modelServed: 'm',
        provider: 'example', status: 200, latencyMs: 1, promptTokens: 1, completionTokens: 1,
        cachedTokens: 0, cacheHit: false, failovers: 0, redactedCount: 0, webSearchSources: 0,
        receiptId: 'example?a=b',
      }],
    };
    probe = componentProbe(() => UsageDashboard({
      keys: [], authHeaders: () => ({}), connectedProviderCount: 0, initialTelemetry,
      connectGuideHref: '/fa/connect', onOpenSources() {}, onRunTestPing() {},
      pinging: false, locale: 'fa', ui,
    }));
    await probe.render();
    expect(probe.find('href', '/fa/verify?receipt=example%3Fa%3Db')).toBeDefined();
  });

  it('uses the parent action label and disabled state before key selection resolves', async () => {
    await probe.unmount();
    probe = componentProbe(() => UsageDashboard({
      keys: [], authHeaders: () => ({}), connectedProviderCount: 1, initialTelemetry: snapshot(7, 0),
      connectGuideHref: '/connect', onOpenSources() {}, onRunTestPing() {},
      pinging: false, pingDisabled: true, pingLabel: 'Checking keys', locale: 'en', ui,
    }));
    await probe.render();
    expect(probe.button('Checking keys')?.props.disabled).toBe(true);
  });

  it.each([0, 3, null])('keeps one test result visible across usage states (%s)', async (requests) => {
    await probe.unmount();
    fetcher.mockResolvedValue(new Response(null, { status: 503 }));
    probe = componentProbe(() => UsageDashboard({
      keys: [], authHeaders: () => ({}), connectedProviderCount: 1,
      initialTelemetry: requests == null ? null : snapshot(7, requests),
      connectGuideHref: '/connect', onOpenSources() {}, onRunTestPing() {},
      pinging: false, locale: 'en', ui, children: createElement('span', null, 'Test result'),
    }));
    await probe.render();
    expect(probe.all().filter(el => el.props.children === 'Test result')).toHaveLength(1);
  });

  it('hydrates a matching initial window once', async () => {
    await probe.render();
    expect(count()).toBe(7);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('cancels a manual refresh on window change and ignores its late body', async () => {
    const late = Promise.withResolvers<Response>();
    fetcher.mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(Response.json(snapshot(1, 21)));
    await probe.render();
    await act(async () => { refresh().props.onClick!(); });
    await act(async () => { probe.button(ui.usageWindow24h)!.props.onClick!(); });
    expect(count()).toBe(21);
    await act(async () => { late.resolve(Response.json(snapshot(7, 90))); });
    expect(count()).toBe(21);
    expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(refresh().props.disabled).toBe(false);
  });

  it('never pairs a new window label with the previous window totals or errors', async () => {
    const late = Promise.withResolvers<Response>();
    const current = Promise.withResolvers<Response>();
    fetcher.mockReturnValueOnce(late.promise).mockReturnValueOnce(current.promise);
    await probe.render();
    await act(async () => { probe.button(ui.usageWindow30d)!.props.onClick!(); });
    expect(count()).toBeUndefined();
    await act(async () => { probe.button(ui.usageWindow24h)!.props.onClick!(); });
    await act(async () => { late.resolve(new Response(null, { status: 503 })); });
    expect(error()).toBeUndefined();
    expect(refresh().props.disabled).toBe(true);
    await act(async () => { current.resolve(Response.json(snapshot(1, 5))); });
    expect(count()).toBe(5);
    expect(error()).toBeUndefined();
  });

  it.each([{}, snapshot(30, 30)])('rejects invalid or mismatched snapshots on refresh %#', async (body) => {
    fetcher.mockResolvedValue(Response.json(body));
    await probe.render();
    await act(async () => { refresh().props.onClick!(); });
    expect(error()).toBeDefined();
    expect(count()).toBe(7);
    expect(refresh().props.disabled).toBe(false);
  });

  it('shows no stale chart when the first load fails', async () => {
    initial = snapshot(30, 30);
    fetcher.mockResolvedValue(new Response(null, { status: 503 }));
    await probe.render();
    expect(count()).toBeUndefined();
    expect(error()).toBeDefined();
  });

  it('lets the user retry a stalled request without accepting its eventual result', async () => {
    vi.useFakeTimers();
    const late = Promise.withResolvers<Response>();
    fetcher.mockReturnValueOnce(late.promise).mockResolvedValueOnce(Response.json(snapshot(7, 9)));
    await probe.render();
    await act(async () => { refresh().props.onClick!(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    expect(refresh().props.disabled).toBe(false);
    expect(error()).toBeDefined();
    expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    await act(async () => { refresh().props.onClick!(); });
    await act(async () => { late.resolve(Response.json(snapshot(7, 42))); });
    expect(count()).toBe(9);
    expect(error()).toBeUndefined();
  });
});

describe('usage chart keyboard controls', () => {
  it('includes cached input only once in the same total as the chart tooltip', async () => {
    initial = {
      ...snapshot(7, 1),
      dailySeries: [{
        day: new Date().toISOString().slice(0, 10), requests: 1,
        promptTokens: 140, completionTokens: 60, cachedTokens: 80,
        cacheHits: 1, errors: 0, failovers: 0, avgLatencyMs: 1, estimatedUsdSaved: 0,
      }],
    };
    await probe.render();
    await act(async () => { probe.button(ui.usageChartMetricTokens)!.props.onClick!(); });
    expect(probe.find('data-chart-bar', 6)!.props['aria-label']).toContain('200 ' + ui.usageChartMetricTokens);
  });

  it('keeps one tab stop and allows keyboard activation to toggle the tooltip', async () => {
    await probe.render();
    const current = () => probe.find('data-chart-bar', 3)!;
    const tabStops = () => probe.all().filter((el) =>
      el.props['data-chart-bar'] !== undefined && el.props.tabIndex === 0);
    await act(async () => { (current().props.onFocus as () => void)(); });
    expect(tabStops().map((el) => el.props['data-chart-bar'])).toEqual([3]);
    const press = async (key: string) => act(async () => {
      (current().props.onKeyDown as (event: unknown) => void)({ key, preventDefault() {} });
    });
    expect(probe.find('role', 'status')).toBeDefined();
    await press('Enter');
    expect(probe.find('role', 'status')).toBeUndefined();
    await press(' ');
    expect(probe.find('role', 'status')).toBeDefined();
    await press('Escape');
    expect(tabStops().map((el) => el.props['data-chart-bar'])).toEqual([3]);
  });
});
