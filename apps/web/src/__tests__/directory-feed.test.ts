// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ALL_MODELS } from '@wireseal/shared/models';
import { DirectoryProvider, type DirectoryContextValue } from '@/components/directory-provider';
import type { SlimWiresealDirectoryPayload } from '@/lib/wireseal-data';
import { componentProbe } from './component-probe';

const state = vi.hoisted(() => ({
  mintedReceiptsByModel: {},
  activeModelId: 'wireseal/auto-code',
  keyModalRequest: null as { modelId: string; requireZdr?: boolean } | null,
  proofTargetRequest: null as { modelId: string } | null,
}));
vi.mock('@/components/app-providers', async () => ({
  DirectorySliceContext: (await import('react')).createContext(null),
  useWiresealCore: () => state,
}));

const model = ALL_MODELS.find(m => m.id === 'upstage/solar-mini-4-5-free')!;
const payload = {
  source: 'catalog-live',
  generatedAt: '2026-03-08T11:22:33Z',
  models: ALL_MODELS.map(m => ({ id: m.id, liveAvailable: true, verificationState: 'catalog-live' })),
  offlineProviders: [],
};
const feed = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
let probe: ReturnType<typeof componentProbe>;
let slim: SlimWiresealDirectoryPayload | undefined;
const directory = () => probe.all()[0]!.props.value as DirectoryContextValue;

beforeEach(() => {
  vi.useFakeTimers().setSystemTime(new Date('2026-03-08T11:22:40Z'));
  state.mintedReceiptsByModel = {};
  state.keyModalRequest = null;
  state.proofTargetRequest = null;
  slim = undefined;
  vi.stubGlobal('fetch', feed);
  probe = componentProbe(() => DirectoryProvider({ children: null, registerGlobally: false, slimDirectory: slim }));
});
afterEach(async () => {
  await probe.unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetAllMocks();
});

it.each([
  { models: [] },
  { ...payload, models: [] },
  { ...payload, source: 'static-catalog' },
  { ...payload, models: [{ id: model.id, liveAvailable: 'true' }] },
  { ...payload, models: [{ id: 'unrelated', liveAvailable: true, verificationState: 'catalog-live' }] },
])('keeps the previous feed and reports an error on an invalid full refresh', async invalid => {
  feed.mockResolvedValueOnce(Response.json(payload)).mockResolvedValueOnce(Response.json(invalid));
  await probe.render();
  const prior = directory().directory;
  expect(prior.source).toBe('catalog-live');
  await act(async () => { directory().retryLiveFeed(); });
  expect(directory().liveError).toBeTruthy();
  expect(directory().isLiveLoading).toBe(false);
  expect(directory().directory).toBe(prior);
});

it('bounds a stalled feed, retries without cache, and ignores a late result', async () => {
  const prior = Promise.withResolvers<Response>();
  feed.mockReturnValueOnce(prior.promise).mockResolvedValueOnce(Response.json(payload));
  await probe.render();
  expect(directory().isLiveLoading).toBe(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(directory().isLiveLoading).toBe(false);
  expect(directory().liveError).toBeTruthy();
  expect(feed.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await act(async () => { directory().retryLiveFeed(); });
  await act(async () => { prior.resolve(Response.json({ ...payload, generatedAt: '2026-03-08T11:19:00Z' })); });
  expect(feed.mock.calls[1]?.[1]).toMatchObject({ cache: 'no-store', redirect: 'manual' });
  expect(directory().liveFetchedAt).toBe(payload.generatedAt);
  expect(directory().liveError).toBeNull();
});

it('stops showing a loading state when a fresh server snapshot supersedes a request', async () => {
  feed.mockImplementation(() => new Promise(() => {}));
  await probe.render();
  slim = {
    source: 'kv-snapshot', generatedAt: new Date().toISOString(), keyId: null,
    modelStates: [], jwks: { keys: [] }, checkpoint: null, incidents: [], offlineProviders: [],
  };
  await probe.render();
  expect(feed.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(directory().isLiveLoading).toBe(false);
  expect(directory().directory.source).toBe('kv-snapshot');
});

it('resolves uppercase routing suffixes and preserves strict intent on both overlays', async () => {
  feed.mockResolvedValue(Response.json(payload));
  state.keyModalRequest = { modelId: model.id + ':ZDR:fast' };
  state.proofTargetRequest = { modelId: model.id + ':FAST:ZDR:REDACT' };
  await probe.render();
  expect(directory().keyModalModel?.model.id).toBe(model.id);
  expect(directory().keyModalModel?.requireZdr).toBe(true);
  expect(directory().proofTarget?.modelEntry.model.id).toBe(model.id);
  expect(directory().proofTarget?.requireZdr).toBe(true);
});

it('picks a live ZDR-capable pool for strict setup without a pinned model', async () => {
  feed.mockResolvedValue(Response.json(payload));
  state.keyModalRequest = { modelId: '', requireZdr: true };
  await probe.render();
  expect(directory().keyModalModel?.requireZdr).toBe(true);
  expect(directory().keyModalModel?.model.routes.some(r => r.privacyPolicy === 'zdr')).toBe(true);
});
