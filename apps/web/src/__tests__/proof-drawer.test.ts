// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ALL_MODELS, createEmptyPassiveModelMetrics, type WiresealReceipt } from '@wireseal/shared';
import { ProofDrawer } from '@/components/proof-drawer';
import { getDefaultMessages } from '@/lib/i18n';
import { liveProofReceipt } from '@/lib/__tests__/live-proof-fixture';
import { componentProbe } from './component-probe';

const state = vi.hoisted(() => ({
  proofTarget: null as unknown,
  verify: vi.fn(),
  event: vi.fn(),
  minted: vi.fn(),
  zdrOnly: false,
  directory: { offlineProviders: [], jwks: { keys: [] } },
}));
vi.mock('@/components/app-providers', () => ({
  useWireseal: () => ({ ...state, apiBaseUrl: 'https://gateway.test', onReceiptMinted: state.minted }),
}));
vi.mock('@/lib/verify-client', async (original) => ({
  ...await original<typeof import('@/lib/verify-client')>(),
  verifyReceiptInBrowser: state.verify,
  verifyReceiptMerkleInclusionInBrowser: async () => ({ status: 'uncompacted' }),
}));
vi.mock('@/lib/analytics', () => ({ trackFunnelEvent: state.event }));

const model = ALL_MODELS.find(m => m.id === 'google/gemma-4-26b-a4b-it:free')!;
const target = (latestReceipt: WiresealReceipt | null = null) => ({
  modelEntry: {
    model, activeProvider: 'openrouter', aliasIds: [], liveAvailable: true,
    verificationState: 'traffic-observed', passive: createEmptyPassiveModelMetrics(),
    trustScore: null, hourly24h: [], quantization: null, latestReceipt,
  },
});
const copy = getDefaultMessages().proofDrawer;
const verified = { ok: true, durationMs: 1, kid: 'fixture' };
const fetchProof = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const requestAt = (index = 0) => JSON.parse(String(fetchProof.mock.calls[index]?.[1]?.body));
const respond = (overrides: Record<string, unknown> = {}) => {
  const request = requestAt(fetchProof.mock.calls.length - 1);
  return Response.json({
    ok: true, passed: true, nonce: request.nonce,
    receipt: liveProofReceipt(model.id, 'cloudflare-workers-ai'), outputPreview: 'observed result', ...overrides,
  });
};
let probe: ReturnType<typeof componentProbe>;
const click = (label: string) => act(async () => { probe.button(label)!.props.onClick!(); });
const run = () => click(copy.runLive);

beforeEach(async () => {
  state.proofTarget = target();
  state.zdrOnly = false;
  state.verify.mockResolvedValue(verified);
  fetchProof.mockImplementation(async () => respond());
  vi.stubGlobal('fetch', fetchProof);
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  probe = componentProbe(ProofDrawer);
  Object.assign(window, { matchMedia: () => Object.assign(new EventTarget(), { matches: false }) });
  await probe.render();
});
afterEach(async () => {
  await probe.unmount();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.useRealTimers();
});

it('drops the ZDR badge on a route-specific outage without losing the standard offer', async () => {
  expect(probe.find('children', 'ZDR')).toBeDefined();
  const offlineRouteKeys = model.routes.filter(r => r.privacyPolicy === 'zdr')
    .map(r => r.provider + ':' + r.upstreamModelId);
  state.proofTarget = { modelEntry: { ...target().modelEntry, offlineRouteKeys } };
  await probe.render();
  expect(probe.find('children', 'ZDR')).toBeUndefined();
  expect(probe.button(copy.runLive)).toBeDefined();
});

it('keeps strict intent on the proof request when global ZDR is off', async () => {
  state.proofTarget = { ...target(), requireZdr: true };
  await probe.render();
  fetchProof.mockImplementationOnce(async () =>
    respond({ receipt: liveProofReceipt(model.id + ':zdr', 'cloudflare-workers-ai') }));
  await run();
  expect(requestAt().zdrOnly).toBe(true);
  expect(state.minted.mock.calls.length).toBe(1);
});

it('uses the calibrated challenge by default and sends explicit custom prompts only', async () => {
  await run();
  expect(requestAt().prompt).toBeUndefined();
  expect(fetchProof.mock.calls[0]?.[1]?.redirect).toBe('manual');
  await click(copy.customize);
  await act(async () => {
    probe.all().find(el => el.type === 'textarea')!.props.onChange!({ target: { value: ' bespoke ' } });
  });
  await run();
  expect(requestAt(1).prompt).toBe('bespoke');
});

it('keeps the result when publishing the minted receipt rebuilds the directory entry', async () => {
  const check = Promise.withResolvers<typeof verified>();
  state.verify.mockReturnValueOnce(check.promise);
  await run();
  expect(state.minted.mock.calls.length).toBe(0);
  await act(async () => { check.resolve(verified); });
  expect(state.minted.mock.calls.length).toBe(1);
  state.proofTarget = target(state.minted.mock.calls[0]![1]);
  await probe.render();
  expect(probe.find('children', 'observed result')).toBeDefined();
  expect(state.event).toHaveBeenCalledOnce();
});

it('does not abort a live request or clear the nonce on an unrelated directory refresh', async () => {
  const pending = Promise.withResolvers<Response>();
  fetchProof.mockReturnValueOnce(pending.promise);
  await click(copy.customize);
  await run();
  const nonce = requestAt().nonce;
  state.proofTarget = target();
  await probe.render();
  await act(async () => { pending.resolve(respond()); });
  expect(fetchProof.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
  expect(probe.find('value', nonce)).toBeDefined();
  expect(probe.find('children', 'observed result')).toBeDefined();
});

it('does not mark a failed signature or challenge as successful catalog traffic', async () => {
  state.verify.mockResolvedValueOnce({ ok: false, code: 'invalidSignature', signatureValid: false });
  await run();
  expect(state.minted.mock.calls.length).toBe(0);
  fetchProof.mockImplementationOnce(async () => respond({ passed: false }));
  await run();
  expect(state.minted.mock.calls.length).toBe(0);
  expect(probe.find('data-challenge-result', 'failed')).toBeDefined();
});

it.each(['nonce', 'model', 'zdr'])('does not apply an unrelated live response (%s)', async (mode) => {
  state.zdrOnly = mode === 'zdr';
  await probe.render();
  fetchProof.mockImplementationOnce(async () => {
    if (mode === 'nonce') return respond({ nonce: 'unrelated' });
    const receipt = liveProofReceipt(mode === 'model' ? 'other' : model.id + ':zdr', 'cloudflare-workers-ai');
    return respond({ receipt: { ...receipt, zdrEnforced: false } });
  });
  await run();
  expect(state.minted.mock.calls.length).toBe(0);
  expect(state.event).not.toHaveBeenCalled();
  expect(probe.find('children', 'observed result')).toBeUndefined();
});

it('invalidates a pending browser proof on close and clears the old target', async () => {
  const check = Promise.withResolvers<typeof verified>();
  state.verify.mockReturnValueOnce(check.promise);
  await run();
  await probe.unmount();
  probe = componentProbe(ProofDrawer);
  state.proofTarget = null;
  await probe.render();
  await act(async () => { check.resolve(verified); });
  expect(state.minted.mock.calls.length).toBe(0);
  expect(state.event).not.toHaveBeenCalled();
});

it('keeps strict route and model selection on credential setup links', async () => {
  state.zdrOnly = true;
  await probe.render();
  fetchProof.mockResolvedValueOnce(Response.json({ code: 'zdr_credential_missing' }, { status: 422 }));
  await run();
  const hrefs = probe.all().map(el => el.props.href).filter((h): h is string => typeof h === 'string');
  const setup = hrefs.map(path => new URL(path, 'https://portal.test')).find(url =>
    url.searchParams.get('model') === model.id && url.searchParams.get('zdr') === '1');
  expect(setup).toBeDefined();
  expect(setup!.pathname).not.toContain('openrouter');
  expect(setup!.searchParams.get('provider')).not.toBe('openrouter');
});

it('drops stale output on a new challenge and disables invalid nonce values', async () => {
  await click(copy.customize);
  await run();
  const nonce = requestAt().nonce;
  expect(probe.find('data-challenge-result', 'passed')).toBeDefined();
  await act(async () => { probe.find('value', nonce)!.props.onChange!({ target: { value: 'bad' } }); });
  expect(probe.button(copy.runLive)!.props.disabled).toBe(true);
  expect(probe.find('data-challenge-result', 'passed')).toBeUndefined();
  expect(probe.find('children', 'observed result')).toBeUndefined();
});

it('cancels a stalled web request and makes the challenge retryable', async () => {
  vi.useFakeTimers();
  fetchProof.mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
  }));
  await run();
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(fetchProof.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(probe.button(copy.runLive)!.props.disabled).toBe(false);
  expect(probe.find('children', copy.networkError)).toBeDefined();
});

it('clears the one-time provider input after submitting it', async () => {
  await click(copy.customize);
  await act(async () => {
    probe.find('type', 'password')!.props.onChange!({ target: { value: crypto.randomUUID() } });
  });
  await run();
  expect(String(probe.find('type', 'password')!.props.value).length).toBe(0);
});
