// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FlagshipLinks } from '@/components/landing-lusion-flow';
import { ModelLiveAvailability } from '@/components/model-live-availability';
import { ALL_MODELS } from '@wireseal/shared/models';
import { getServerMessages } from '@/lib/i18n/server';
import { SUPPORTED_LOCALES } from '@/lib/i18n';
import { componentProbe } from './component-probe';

const model = ALL_MODELS.find(m => m.id === 'upstage/solar-mini-4-5-free')!;
const payload = {
  source: 'catalog-live',
  generatedAt: '2026-03-08T11:22:33Z',
  models: [{ id: model.id, liveAvailable: true, verificationState: 'traffic-observed' }],
  offlineProviders: [],
};
const feed = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
let id: string;
let kind: 'llm' | 'media';
let probe: ReturnType<typeof componentProbe>;

beforeEach(() => {
  vi.useFakeTimers().setSystemTime(new Date('2026-03-08T11:24:00Z'));
  id = model.id;
  kind = 'llm';
  vi.stubGlobal('fetch', feed);
  probe = componentProbe(() => ModelLiveAvailability({ modelId: id, routes: model.routes, kind }));
});
afterEach(async () => {
  await probe.unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetAllMocks();
});

it('refreshes only the ranked landing links that are still live', async () => {
  await probe.unmount();
  feed.mockResolvedValue(Response.json(payload));
  probe = componentProbe(() => FlagshipLinks({ flagshipCandidates: [
    { id: 'hidden', name: 'Hidden', href: '/models/hidden' },
    { id: model.id, name: 'Shown', href: '/models/shown' },
  ] }));
  await probe.render();
  expect(feed.mock.calls[0]?.[0]).toContain('flagship=true');
  expect(feed.mock.calls[0]?.[0]).toContain('view=availability');
  expect(feed.mock.calls[0]?.[1]?.redirect).toBe('manual');
  expect(probe.find('href', '/models/hidden')).toBeUndefined();
  expect(probe.find('href', '/models/shown')).toBeDefined();
});

it('keeps canonical links on an unusable or stalled refresh', async () => {
  await probe.unmount();
  const cancel = vi.fn();
  feed.mockResolvedValue(new Response(new ReadableStream({ cancel })));
  probe = componentProbe(() => FlagshipLinks({ flagshipCandidates: [
    { id: model.id, name: 'Shown', href: '/models/shown' },
  ] }));
  await probe.render();
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(cancel).toHaveBeenCalledOnce();
  expect(probe.find('href', '/models/shown')).toBeDefined();
});

const status = () => probe.find('role', 'status')?.props.children;
it.each(SUPPORTED_LOCALES)('localizes availability and preserves interpolations in %s', (locale) => {
  const copy = getServerMessages(locale).status;
  expect(copy.liveRouteOne).toContain('{count}');
  expect(copy.liveRouteMany).toContain('{count}');
  expect(copy.liveChecked).toContain('{time}');
  for (const key of ['liveUnavailable', 'routeAvailability', 'liveRetry', 'liveFeedError',
    'prunedOffline', 'liveChecking', 'liveAlternatives'] as const) {
    expect(copy[key]?.trim()).toBeTruthy();
    if (locale !== 'en') expect(copy[key]).not.toBe(getServerMessages('en').status[key]);
  }
});
it.each([
  {}, { ...payload, models: [] }, { ...payload, models: [{ id: model.id }] },
  { ...payload, source: 'static-catalog' }, { ...payload, offlineProviders: 'invalid' },
  { ...payload, generatedAt: 'invalid' },
  { ...payload, models: [{ ...payload.models[0], offlineRouteKeys: 'malformed' }] },
])('does not present an incomplete or static feed as confirmation', async (body) => {
  feed.mockResolvedValue(Response.json(body));
  await probe.render();
  expect(status()).toBe('Live status unavailable');
});

it('reports observed traffic and the snapshot timestamp without claiming verification', async () => {
  feed.mockResolvedValue(Response.json(payload));
  await probe.render();
  expect(status()).toBe('Traffic-Observed');
  expect(probe.all().some(el => String(el.props.children).includes('11:22:33 UTC'))).toBe(true);
  expect(feed.mock.calls[0]?.[0]).toContain('view=availability');
  expect(feed.mock.calls[0]?.[1]?.redirect).toBe('manual');
});

it('uses provider health for media even when the LLM query has no matches', async () => {
  kind = 'media';
  feed.mockResolvedValue(Response.json({ ...payload, models: [], offlineProviders: model.routes.map(r => r.provider) }));
  await probe.render();
  expect(status()).toBe('Pruned / Offline');
});

it('ignores a late success for a different model and cleans up the old request', async () => {
  const prior = Promise.withResolvers<Response>();
  feed.mockReturnValueOnce(prior.promise);
  await probe.render();
  id = 'other/model';
  feed.mockResolvedValue(Response.json({ ...payload, models: [
    { ...payload.models[0], id, liveAvailable: false },
  ] }));
  await probe.render();
  await act(async () => { prior.resolve(Response.json(payload)); });
  expect(status()).toBe('Pruned / Offline');
  expect(feed.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});

it('makes stalled requests retryable and aborts a pending retry on unmount', async () => {
  feed.mockImplementation(() => new Promise(() => {}));
  await probe.render();
  await act(async () => { await vi.advanceTimersByTimeAsync(6001); });
  expect(status()).toBe('Live status unavailable');
  const retry = probe.button('Retry')!;
  expect(retry.props.disabled).toBe(false);
  await act(async () => { retry.props.onClick!(); });
  await probe.unmount();
  expect(feed.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
});
