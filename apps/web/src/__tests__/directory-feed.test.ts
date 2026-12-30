// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ALL_MODELS } from '@wireseal/shared/models';
import {
  DirectoryProvider,
  resetLiveDirectoryCacheForTests,
  type DirectoryContextValue,
} from '@/components/directory-provider';
import type { SlimWiresealDirectoryPayload } from '@/lib/wireseal-data';
import { liveProofReceipt } from '@/lib/__tests__/live-proof-fixture';
import { componentProbe } from './component-probe';

const state = vi.hoisted(() => ({
  mintedReceiptsByModel: {},
  activeModelId: 'wireseal/auto-code',
  keyModalRequest: null as { modelId: string; requireZdr?: boolean; client?: string } | null,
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
  resetLiveDirectoryCacheForTests();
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
  expect(feed.mock.calls[0]?.[0]).toContain('view=live');
  expect(feed.mock.calls[1]?.[0]).toContain('view=live');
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
  state.keyModalRequest = { modelId: model.id + ':ZDR:fast:redact', client: 'cursor' };
  state.proofTargetRequest = { modelId: model.id + ':FAST:ZDR:REDACT' };
  await probe.render();
  expect(directory().keyModalModel?.model.id).toBe(model.id);
  expect(directory().keyModalModel?.client).toBe('cursor');
  expect(directory().keyModalModel?.requestedModelId).toBe(model.id + ':ZDR:fast:redact');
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

const when = (offset: number) => new Date(Date.now() - offset).toISOString();
const entry = () => directory().directory.models.find(m => m.id === model.id)!;
const serve = (remote: object, recentReceipts: unknown[] = []) => {
  feed.mockResolvedValue(Response.json({
    ...payload, recentReceipts,
    models: [{ id: model.id, liveAvailable: true, verificationState: 'catalog-live', ...remote }],
  }));
};
it('keeps global aggregate counters and a pruned route offline after a local proof', async () => {
  const local = liveProofReceipt(model.id, model.routes[0]!.provider);
  state.mintedReceiptsByModel = { [model.id]: local };
  serve({ liveAvailable: false, healthyRoutes: 0, healthState: 'pruned', verificationState: 'offline' });
  await probe.render();
  expect(entry()).toMatchObject({
    liveAvailable: false, verificationState: 'offline', latestReceiptId: local.receiptId,
    passive: { observedCalls24h: 0, lastObservedAt: null, p50TtftMs: null },
  });
});

it('preserves a newer receipt and its attached Merkle path across local updates', async () => {
  const local = { ...liveProofReceipt(model.id, model.routes[0]!.provider), issuedAt: when(5000) };
  const remote = { ...liveProofReceipt(model.id, model.routes[0]!.provider), merkleIndex: 9 };
  state.mintedReceiptsByModel = { [model.id]: local };
  serve({ latestReceipt: remote, latestReceiptId: remote.receiptId, latestReceiptAt: remote.issuedAt });
  await probe.render();
  expect(entry().latestReceiptId).toBe(remote.receiptId);
  state.mintedReceiptsByModel = { [model.id]: { ...remote, merkleIndex: null } };
  await probe.render();
  expect(entry().latestReceipt?.merkleIndex).toBe(9);
});

it('merges evidence in timestamp order without duplicates and ignores receipts for unrelated models', async () => {
  const local = { ...liveProofReceipt(model.id, model.routes[0]!.provider), issuedAt: when(5000) };
  const newer = liveProofReceipt('other', 'openrouter');
  state.mintedReceiptsByModel = { wrong: local, [model.id]: local };
  serve({}, [newer]);
  await probe.render();
  expect(directory().directory.recentReceipts.map(row => row.receiptId)).toEqual([newer.receiptId, local.receiptId]);
  state.mintedReceiptsByModel = { [model.id]: newer };
  await probe.render();
  expect(entry().latestReceipt).toBeNull();
});

it('does not apply proof fields with mismatched receipt or model identifiers', async () => {
  const unrelated = liveProofReceipt('other-model', 'openrouter');
  serve({ latestReceipt: unrelated, latestReceiptId: unrelated.receiptId, latestReceiptAt: unrelated.issuedAt });
  await probe.render();
  expect(entry().latestReceipt).toBeNull();
  expect(directory().directory.recentReceipts).toHaveLength(0);
});

it('keeps the previous directory when a refresh returns older data', async () => {
  feed.mockResolvedValueOnce(Response.json(payload))
    .mockResolvedValueOnce(Response.json({ ...payload, generatedAt: when(10_000), offlineProviders: ['coarena'] }));
  await probe.render();
  const prior = directory().directory;
  await act(async () => { directory().retryLiveFeed(); });
  expect(directory().directory).toBe(prior);
  expect(directory().liveFetchedAt).toBe(payload.generatedAt);
  expect(directory().liveError).toBeTruthy();
});

it.each([
  ['kilo-gateway', 'oauth-kilo', 'PKCE'],
  ['kado', 'oauth-kado', 'PKCE'],
  ['cloudflare-workers-ai', 'oauth-cloudflare', 'PKCE'],
  ['blockrun', 'zero-signup-cloud', 'Free Cloud'],
  ['openrouter', 'byok', 'BYOK'],
] as const)('reports the active %s route and its actual quota source', async (activeProvider, quotaSource, quotaBadge) => {
  const target = ALL_MODELS.find(m => m.routes.some(route => route.provider === activeProvider) &&
    (activeProvider !== 'blockrun' || m.accessMode === 'openrouter-free'))!;
  const latestReceipt = liveProofReceipt(target.id, activeProvider, quotaSource);
  serve({ id: target.id, activeProvider, latestReceipt, latestReceiptId: latestReceipt.receiptId, latestReceiptAt: latestReceipt.issuedAt });
  await probe.render();
  expect(directory().directory.models.find(m => m.id === target.id)).toMatchObject({ activeProvider, quotaSource, quotaBadge });
});

it('does not regress when client navigation restores an older SSR snapshot', async () => {
  slim = {
    source: 'kv-snapshot', generatedAt: when(1000), keyId: null,
    modelStates: [], jwks: { keys: [] }, checkpoint: null, incidents: [], offlineProviders: ['blockrun'],
  };
  await probe.render();
  const prior = directory().directory;
  slim = { ...slim, generatedAt: when(5000), offlineProviders: [] };
  await probe.render();
  expect(directory().directory.generatedAt).toBe(prior.generatedAt);
  expect(directory().directory.offlineProviders).toEqual(['blockrun']);
  expect(directory().liveFetchedAt).toBe(prior.generatedAt);
});
