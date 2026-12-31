// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { ALL_MODELS } from '@wireseal/shared/models';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VerifyLedger } from '@/components/verify-ledger';
import { ActivationWait } from '@/components/activation-evidence';
import { formatMessage, getDefaultMessages } from '@/lib/i18n';
import { componentProbe } from './component-probe';

const state = vi.hoisted(() => ({
  params: new URLSearchParams(),
  base: 'https://gateway.test',
  strict: true,
  verify: vi.fn(),
  event: vi.fn(),
  directory: {
    source: 'static-catalog', models: [] as unknown[], offlineProviders: [], eliteModels: [], optionalByokModels: [], incidents: [],
    recentReceipts: [] as unknown[], jwks: { keys: [] },
  },
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => state.params }));
vi.mock('@/components/directory-provider', () => ({ useDirectory: () => ({ incidentsLoaded: true }) }));
vi.mock('@/components/app-providers', () => ({
  useWireseal: () => ({ directory: state.directory, apiBaseUrl: state.base, zdrOnly: state.strict }),
}));
vi.mock('@/lib/analytics', () => ({ trackFunnelEvent: state.event }));
vi.mock('@/lib/verify-client', () => ({ verifyReceiptProofInBrowser: state.verify }));

const original = { receiptId: 'rcpt_first_123456789012345', modelServed: 'test/model', upstreamProvider: 'test' };
const second = { ...original, receiptId: 'rcpt_second_123456789012345' };
const proof = { signature: { ok: true, signatureValid: true, modelMatched: true }, merkle: { status: 'uncompacted' } };
const lookup = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
let probe: ReturnType<typeof componentProbe>;
const input = () => probe.find('placeholder', 'rcpt_...')!;
const edit = (value: string) => act(async () => { input().props.onChange!({ target: { value } }); });
const submit = () => act(async () => { probe.all().find(el => el.type === 'form')!.props.onSubmit!({ preventDefault() {} }); });
const seal = () => probe.find('proof', proof);
const sample = () => probe.find('data-receipt-sample', 'true');

beforeEach(() => {
  state.directory.recentReceipts = [];
  state.directory.models = [];
  state.base = 'https://gateway.test';
  state.strict = true;
  state.params = new URLSearchParams();
  state.verify.mockResolvedValue(proof);
  lookup.mockImplementation(async () => Response.json(original));
  vi.stubGlobal('fetch', lookup);
  probe = componentProbe(VerifyLedger);
  Object.assign(window, { matchMedia: () => Object.assign(new EventTarget(), { matches: false }) });
});

afterEach(async () => {
  await probe.unmount();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.useRealTimers();
});

it('upgrades the illustrative sample once when real directory data arrives', async () => {
  state.params.set('sample', '1');
  await probe.render();
  expect(sample()).toBeDefined();
  expect(seal()).toBeUndefined();
  state.directory.recentReceipts = [original];
  await probe.render();
  expect(input().props.value).toBe(original.receiptId);
  expect(seal()).toBeDefined();
  expect(sample()).toBeUndefined();
  expect(lookup).not.toHaveBeenCalled();
  state.directory.recentReceipts = [second];
  await probe.render();
  expect(input().props.value).toBe(original.receiptId);
  expect(state.verify).toHaveBeenCalledOnce();
});

it('leaves a manual draft alone when the sample feed arrives', async () => {
  state.params.set('sample', '1');
  await probe.render();
  await edit(second.receiptId);
  state.directory.recentReceipts = [original];
  await probe.render();
  expect(input().props.value).toBe(second.receiptId);
  expect(seal()).toBeUndefined();
  expect(sample()).toBeUndefined();
  expect(state.verify).not.toHaveBeenCalled();
});

it('verifies an available latest receipt locally even if the lookup store has expired', async () => {
  state.directory.recentReceipts = [original];
  lookup.mockImplementationOnce(async () => new Response(null, { status: 404 }));
  await probe.render();
  const latest = probe.all().find(el => el.type === 'button' && Array.isArray(el.props.children) &&
    el.props.children.includes(getDefaultMessages().verify.tryLatest));
  await act(async () => { latest!.props.onClick!(); });
  expect(input().props.value).toBe(original.receiptId);
  expect(seal()).toBeDefined();
  expect(lookup).not.toHaveBeenCalled();
});

it('removes a verdict as soon as the receipt ID changes', async () => {
  await probe.render();
  await edit(original.receiptId);
  await submit();
  expect(seal()).toBeDefined();
  await edit(second.receiptId);
  expect(seal()).toBeUndefined();
});

it('shows the linked receipt on the first frame and never shows the prior proof on navigation', async () => {
  const frames: unknown[] = [];
  await probe.unmount();
  probe = componentProbe(VerifyLedger, () => {
    frames.push([input().props.value, !!probe.find('aria-busy', true), !!seal()]);
  });
  state.params.set('receipt', original.receiptId);
  await probe.render();
  expect(frames[0]).toEqual([original.receiptId, true, false]);
  expect(seal()).toBeDefined();

  frames.length = 0;
  state.params.set('receipt', second.receiptId);
  lookup.mockImplementationOnce(async () => Response.json(second));
  await probe.render();
  expect(frames[0]).toEqual([second.receiptId, true, false]);
  expect(seal()).toBeDefined();

  frames.length = 0;
  state.params.delete('receipt');
  await probe.render();
  expect(frames[0]).toEqual(['', false, false]);
});

it('aborts in-flight lookup when edited and ignores a late reply even if the transport ignores abort', async () => {
  const delayed = Promise.withResolvers<Response>();
  lookup.mockReturnValueOnce(delayed.promise);
  state.params.set('receipt', original.receiptId);
  await probe.render();
  await edit(second.receiptId);
  await act(async () => { delayed.resolve(Response.json(original)); });
  expect(lookup.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(state.verify).not.toHaveBeenCalled();
  expect(state.event).not.toHaveBeenCalled();
  expect(seal()).toBeUndefined();
  expect(input().props.value).toBe(second.receiptId);
});

it('does not publish a late local proof after navigating away from an auto-lookup', async () => {
  const delayed = Promise.withResolvers<typeof proof>();
  state.verify.mockReturnValueOnce(delayed.promise);
  state.params.set('receipt', original.receiptId);
  await probe.render();
  state.params.delete('receipt');
  await probe.render();
  await act(async () => { delayed.resolve(proof); });
  expect(state.event).not.toHaveBeenCalled();
  expect(input().props.value).toBe('');
  expect(seal()).toBeUndefined();
});

it('catches a failed local sample proof and leaves the form usable', async () => {
  state.directory.recentReceipts = [original];
  state.params.set('sample', '1');
  state.verify.mockRejectedValueOnce(new Error('Browser proof failed'));
  await probe.render();
  expect(probe.find('type', 'submit')!.props.disabled).toBe(false);
  expect(probe.find('children', getDefaultMessages().workspace.lookupError)).toBeDefined();
  expect(seal()).toBeUndefined();
  expect(sample()).toBeUndefined();
});

it.each([second, { ...original, modelServed: {} }, null])('rejects unusable or mismatched receipt data before verification (%#)', async (result) => {
  lookup.mockImplementationOnce(async () => Response.json(result));
  state.params.set('receipt', original.receiptId);
  await probe.render();
  expect(state.verify).not.toHaveBeenCalled();
  expect(seal()).toBeUndefined();
  expect(probe.find('children', getDefaultMessages().workspace.lookupError)).toBeDefined();
});

it('never sends invalid identifiers to the lookup service', async () => {
  await probe.render();
  await edit('wrong format');
  await submit();
  expect(lookup).not.toHaveBeenCalled();
  expect(seal()).toBeUndefined();
});

it('recovers the form after an unresponsive receipt lookup', async () => {
  vi.useFakeTimers();
  lookup.mockImplementationOnce((_url, init) => new Promise((_resolve, reject) =>
    init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))));
  state.params.set('receipt', original.receiptId);
  await probe.render();
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(probe.find('type', 'submit')!.props.disabled).toBe(false);
  expect(probe.find('children', getDefaultMessages().workspace.lookupError)).toBeDefined();
});

async function renderRow(change: Record<string, unknown> = {}) {
  const model = ALL_MODELS[0]!;
  state.directory.models = [{
    model, activeProvider: model.routes[0]!.provider, latestReceipt: {
      ...original, modelServed: model.id, signature: 'fixture', ...change,
    },
  }];
  await probe.render();
}

const checkRow = () => act(async () => { probe.button(getDefaultMessages().verify.verifyReceipt)!.props.onClick!(); });

it.each(['receipt', 'gateway', 'key set'])('retires a row verdict on a different %s', async mode => {
  await renderRow();
  await checkRow();
  expect(seal()).toBeDefined();
  if (mode === 'gateway') state.base = 'https://second.test';
  if (mode === 'key set') state.directory.jwks = { keys: [] };
  if (mode === 'receipt') await renderRow({ merkleIndex: 0 });
  else await probe.render();
  expect(seal()).toBeUndefined();
  expect(probe.button(getDefaultMessages().verify.verifyReceipt)).toBeDefined();
});

it('cancels the older row check and ignores its late result after replacement', async () => {
  const pending = Promise.withResolvers<typeof proof>();
  state.verify.mockReturnValueOnce(pending.promise);
  await renderRow();
  await checkRow();
  const signal = state.verify.mock.calls[0]?.[3] as AbortSignal | undefined;
  await renderRow({ receiptId: second.receiptId });
  await checkRow();
  expect(seal()).toBeDefined();
  await act(async () => { pending.reject(new Error('late error')); });
  expect(seal()).toBeDefined();
  expect(signal?.aborted).toBe(true);
});

it('aborts in-flight row verification when its signing keys change', async () => {
  const pending = Promise.withResolvers<typeof proof>();
  state.verify.mockReturnValueOnce(pending.promise);
  await renderRow();
  await checkRow();
  const signal = state.verify.mock.calls[0]?.[3] as AbortSignal | undefined;
  state.directory.jwks = { keys: [] };
  await probe.render();
  await act(async () => { pending.resolve(proof); });
  expect(signal?.aborted).toBe(true);
  expect(seal()).toBeUndefined();
});

it('offers a retry instead of a verdict when the browser check throws', async () => {
  state.verify.mockRejectedValueOnce(new Error('browser unavailable'));
  await renderRow();
  await checkRow();
  expect(probe.find('children', 'Could not check the receipt. Try again.')).toBeDefined();
  expect(seal()).toBeUndefined();
  await checkRow();
  expect(seal()).toBeDefined();
});

const liveButton = () => probe.find('aria-label', getDefaultMessages().proofDrawer.runLive);
const startChallenge = () => act(async () => { liveButton()!.props.onClick!(); });

it('dispatches only one opt-in batch and ignores a late reply after cancellation', async () => {
  const request = Promise.withResolvers<Response>();
  lookup.mockReturnValue(request.promise);
  await probe.render();
  await act(async () => {
    const run = liveButton()!.props.onClick!;
    run();
    run();
  });
  expect(lookup).toHaveBeenCalledTimes(1);
  const wait = probe.all().find(el => el.type === ActivationWait);
  await act(async () => { (wait!.props.onCancel as () => void)(); });
  expect(lookup.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(liveButton()?.props.disabled).toBe(false);
  await act(async () => { request.resolve(Response.json({ error: 'obsolete' }, { status: 503 })); });
  expect(probe.find('children', 'obsolete')).toBeUndefined();
  expect(probe.find('children', getDefaultMessages().extras.verify.optInChallenge)).toBeUndefined();
});

it('stops the batch if the active policy changes without scheduling another call', async () => {
  lookup.mockReturnValue(new Promise(() => {}));
  await probe.render();
  await startChallenge();
  state.strict = false;
  await probe.render();
  expect(lookup.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(liveButton()?.props.disabled).toBe(false);
  expect(lookup).toHaveBeenCalledTimes(1);
});

it('cancels the live batch transport when leaving Verify', async () => {
  lookup.mockReturnValue(new Promise(() => {}));
  await probe.render();
  await startChallenge();
  await probe.unmount();
  expect(lookup.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});

it('bounds a live challenge that stalls after returning its headers', async () => {
  vi.useFakeTimers();
  const cancel = vi.fn();
  lookup.mockResolvedValue(new Response(new ReadableStream({ cancel })));
  await probe.render();
  await startChallenge();
  await act(async () => { await vi.advanceTimersByTimeAsync(80_000); });
  expect(liveButton()?.props.disabled).toBe(false);
  expect(cancel).toHaveBeenCalledOnce();
  expect(probe.find('children', getDefaultMessages().extras.connect.testTimeout)).toBeDefined();
});

const messages = getDefaultMessages();
const checkResult = {
  ok: true, modelId: original.modelServed, receiptId: original.receiptId, passed: true, trustScore: 92,
};

it.each([
  { ok: true, results: [{ ...checkResult, passed: 'false' }] },
  { ok: true, results: [{ ...checkResult, receiptId: 'missing' }] },
  { ok: true, results: [{ ...checkResult, trustScore: 101 }] },
  { ok: true, results: [{ ...checkResult, ok: 'false' }] },
  { ok: true, results: [] },
  { ok: true, results: {} },
  { ok: true, results: [null] },
  { ok: true, results: Array(4).fill(checkResult) },
  { ok: false, results: [checkResult] },
])('withholds the verdict for a malformed live result %#', async (body) => {
  lookup.mockResolvedValueOnce(Response.json(body));
  await probe.render();
  await startChallenge();
  expect(probe.find('children', messages.proofDrawer.challengeFailed)).toBeDefined();
  expect(probe.find('children', '92/100')).toBeUndefined();
});

it('keeps strict provider recovery in Keys on an unavailable live route', async () => {
  lookup.mockResolvedValueOnce(Response.json({ code: 'zdr_unavailable' }, { status: 422 }));
  await probe.render();
  await startChallenge();
  expect(probe.find('children', messages.extras.recovery.zdr)).toBeDefined();
  const link = probe.find('children', messages.status.connectInKeys);
  expect(link?.props.href).toBe('/keys?zdr=1&tab=sources');
});

it.each([
  [401, 'auth_required', messages.extras.mcpConsent.signInTitle],
  [400, 'no_eligible_models', messages.extras.recovery.credential],
  [400, 'no_connected_providers', messages.extras.recovery.credential],
] as const)('guides provider setup for live %s %s', async (status, code, message) => {
  state.strict = false;
  lookup.mockResolvedValueOnce(Response.json({ code, error: {} }, { status }));
  await probe.render();
  await startChallenge();
  expect(probe.find('children', message)).toBeDefined();
  expect(probe.find('children', messages.status.connectInKeys)?.props.href).toBe('/keys?tab=sources');
});

it('uses the live retry header even for a non-JSON intermediate response', async () => {
  lookup.mockResolvedValueOnce(new Response('slow down', { status: 429, headers: { 'Retry-After': '23' } }));
  await probe.render();
  await startChallenge();
  expect(probe.find('children', formatMessage(messages.extras.recovery.delay, { seconds: 23 }))).toBeDefined();
});

it('keeps valid live results including a failed probe, without echoing raw upstream errors', async () => {
  lookup.mockResolvedValueOnce(Response.json({ ok: true, results: [
    checkResult,
    { modelId: 'other', ok: false, error: 'raw transport failure' },
  ] }));
  await probe.render();
  await startChallenge();
  expect(probe.find('children', '92/100')).toBeDefined();
  expect(probe.find('children', 'other')).toBeDefined();
  expect(probe.find('children', 'raw transport failure')).toBeUndefined();
  expect(probe.find('children', messages.proofDrawer.challengeFailed)).toBeDefined();
});

it('sends the portal ZDR preference on opt-in pool challenges', async () => {
  lookup.mockImplementationOnce(async () => Response.json({ results: [] }));
  await probe.render();
  await act(async () => { probe.find('aria-label', getDefaultMessages().proofDrawer.runLive)!.props.onClick!(); });
  const [url, init] = lookup.mock.calls[0]!;
  expect(url).toBe('/api/verify/live/batch');
  expect(JSON.parse(String(init?.body))).toMatchObject({ zdrOnly: true });
  expect(init?.redirect).toBe('manual');
});
