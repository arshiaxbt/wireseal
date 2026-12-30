// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_MODELS, WIRESEAL_HEADERS, type QuotaSource } from '@wireseal/shared';
import { POST as single } from '@/app/api/verify/live/route';
import { POST as batch } from '@/app/api/verify/live/batch/route';
import { liveProofReceipt } from './live-proof-fixture';

const mocks = vi.hoisted(() => ({
  list: vi.fn(), decrypt: vi.fn(), actor: vi.fn(), cloud: vi.fn(),
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('../csrf', () => ({ checkCookieMutationCsrf: async () => null }));
vi.mock('../credentials-store', () => ({
  resolveCredentialActor: mocks.actor,
  listUserCredentials: mocks.list,
  decryptUserProviderCredentialForModel: mocks.decrypt,
}));
vi.mock('../runtime-env', () => ({
  getCloudflareEnv: mocks.cloud,
  readRuntimeEnvVar: async (name: string) => name === 'VERIFIER_INTERNAL_URL'
    ? 'https://verifier.test' : name === 'INTERNAL_VERIFIER_SECRET' ? crypto.randomUUID() : undefined,
}));

const modelId = ALL_MODELS.find(m => m.routes.some(r => r.provider === 'openrouter'))!.id;
const mixed = 'google/gemma-4-26b-a4b-it:free';
const nonce = 'probe-test-nonce';
const request = (body: object, headers?: Record<string, string>) => new Request('https://portal.test/api/verify/live', {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
});
const batchRequest = () => request({ modelIds: [modelId] });

interface Probe {
  modelId: string;
  nonce: string;
  upstreamOverride: string;
  quotaSource?: QuotaSource;
}

function reply(probe: Probe) {
  return {
    ok: true, passed: true, nonce: probe.nonce,
    receipt: liveProofReceipt(probe.modelId, probe.upstreamOverride, probe.quotaSource),
  };
}
const history: Probe[] = [];
let respond: (probe: Probe) => unknown;
const send = (input: Probe) => {
  const { modelId, nonce, upstreamOverride, quotaSource } = input;
  history.push({ modelId, nonce, upstreamOverride, quotaSource });
  return respond(history.at(-1)!);
};
const vault = (provider: string, quotaSource: QuotaSource) => {
  mocks.list.mockResolvedValue([{ provider }]);
  mocks.decrypt.mockResolvedValue({ provider, quotaSource, apiKey: crypto.randomUUID() });
};

beforeEach(() => {
  mocks.actor.mockResolvedValue({ userId: crypto.randomUUID(), isDemo: false });
  history.length = 0;
  respond = reply;
  vault('openrouter', 'oauth-openrouter');
  mocks.cloud.mockResolvedValue({ VERIFIER: { runLiveProof: async (input: Probe) => send(input) } });
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => Response.json(await send(JSON.parse(String(init?.body)))));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe.each(['rpc', 'http'])('live proof delivery via %s', (mode) => {
  beforeEach(() => {
    if (mode === 'http') mocks.cloud.mockResolvedValue(null);
  });

  it('carries the vault quota source into single and batch receipts, ignoring caller metadata', async () => {
    const res = await single(request({ modelId, nonce, quotaSource: 'oauth-kilo' }));
    expect(res.status).toBe(200);
    expect(res.headers.get(WIRESEAL_HEADERS.QUOTA_SOURCE)).toBe('oauth-openrouter');
    expect((await batch(batchRequest())).status).toBe(200);
    expect(history.map(p => p.quotaSource)).toEqual(['oauth-openrouter', 'oauth-openrouter']);
  });

  it('leaves attribution of ephemeral credentials to the verifier', async () => {
    const res = await single(request({ modelId, nonce, upstreamOverride: 'openrouter', quotaSource: 'oauth-kilo' },
      { [WIRESEAL_HEADERS.PROVIDER_KEY]: crypto.randomUUID() }));
    expect(res.status).toBe(200);
    expect(history.map(p => p.quotaSource)).toEqual([undefined]);
  });

  it.each(['nonce', 'provider', 'requested', 'passed', 'quota', 'empty', 'ok'])('rejects a mismatched or malformed result (%s)', async (reason) => {
    respond = input => {
      const result = reply(input);
      switch (reason) {
        case 'nonce': return { ...result, nonce: 'another-challenge' };
        case 'provider': return { ...result, receipt: { ...result.receipt, upstreamProvider: 'other' } };
        case 'requested': return { ...result, receipt: { ...result.receipt, modelRequested: 'other' } };
        case 'passed': return { ...result, passed: 'false' };
        case 'ok': return { ...result, ok: 'false' };
        case 'quota': return { ...result, receipt: { ...result.receipt, quotaSource: 'byok' } };
        default: return { ...result, receipt: {} };
      }
    };
    const a = await single(request({ modelId, nonce }));
    const b = await batch(batchRequest());
    expect(a.status).toBe(502);
    expect((await b.json()).results[0].ok).toBe(false);
  });

  it('fails closed without dispatch for a strict pool with no eligible credential', async () => {
    vault('openrouter', 'oauth-openrouter');
    const res = await batch(request({ modelIds: [mixed], zdrOnly: true }));
    expect(res.status).toBe(422);
    expect(history).toHaveLength(0);
    expect(mocks.decrypt.mock.calls).toHaveLength(0);
  });

  it('keeps strict suffixes on both transports, with one probe for repeated aliases', async () => {
    vault('cloudflare-workers-ai', 'byok');
    const res = await batch(request({ modelIds: [mixed, mixed + ':ZDR:fast', mixed], zdrOnly: false }));
    expect(res.status).toBe(200);
    expect(history.map(p => p.modelId)).toEqual([mixed + ':zdr']);
    expect(mocks.decrypt.mock.calls[0]?.[3]).toMatchObject({ zdrOnly: true });
    expect((await res.json()).results[0].ok).toBe(true);
  });

  it('does not claim a strict result when the verifier omits the privacy attestation', async () => {
    vault('cloudflare-workers-ai', 'byok');
    respond = input => {
      const result = reply(input);
      return { ...result, receipt: { ...result.receipt, zdrEnforced: false } };
    };
    const res = await batch(request({ modelIds: [mixed], zdrOnly: true }));
    expect(res.status).toBe(422);
  });
});

it('preserves a paused provider response over RPC even if only the error message survives', async () => {
  respond = () => { throw new Error('Live proofs are paused for this provider.'); };
  const ordinary = await single(request({ modelId, nonce }));
  expect(ordinary.status).toBe(503);
  expect(await ordinary.json()).toMatchObject({ code: 'route_unavailable' });
  vault('cloudflare-workers-ai', 'byok');
  const strict = await batch(request({ modelIds: [mixed], zdrOnly: true }));
  expect(strict.status).toBe(422);
  expect(await strict.json()).toMatchObject({ code: 'zdr_unavailable' });
  expect(history).toHaveLength(2);
});

it('reserves the cooldown after both bodies are parsed, before the first asynchronous vault lookup', async () => {
  const ready = Promise.withResolvers<void>();
  let count = 0;
  const body = async () => {
    if (++count === 2) ready.resolve();
    await ready.promise;
    return { modelIds: [modelId] };
  };
  const pending = [batchRequest(), batchRequest()].map(req => {
    vi.spyOn(req, 'json').mockImplementation(body);
    return batch(req);
  });
  const results = await Promise.all(pending);
  expect(results.map(r => r.status).sort()).toEqual([200, 429]);
  expect(history).toHaveLength(1);
});

it('releases the cooldown after all vault entries turn out to be expired', async () => {
  mocks.decrypt.mockResolvedValueOnce(null);
  const empty = await batch(batchRequest());
  expect((await empty.json()).results[0].ok).toBe(false);
  const retry = await batch(batchRequest());
  expect(retry.status).toBe(200);
  expect(history).toHaveLength(1);
});

it('returns 422 for a strict suffix even on an empty pool', async () => {
  mocks.list.mockResolvedValueOnce([]);
  expect((await batch(request({ modelIds: [mixed + ':zdr'] }))).status).toBe(422);
  expect(history).toHaveLength(0);
});

it('does not send credentials when an out-of-date vault response no longer matches a strict route', async () => {
  vault('openrouter', 'oauth-openrouter');
  const res = await single(request({ modelId: mixed + ':zdr', nonce }));
  expect(res.status).toBe(422);
  expect(history).toHaveLength(0);
});

it('keeps vault failures local to the single-proof route', async () => {
  mocks.decrypt.mockRejectedValueOnce(new Error('unavailable storage detail'));
  const res = await single(request({ modelId, nonce }));
  expect(res.status).toBe(503);
  expect((await res.text()).includes('storage detail')).toBe(false);
  expect(history).toHaveLength(0);
});

it('releases a reservation on a credential store error without echoing the failure', async () => {
  mocks.list.mockRejectedValueOnce(new Error('unavailable storage detail'));
  const empty = await batch(batchRequest());
  expect(empty.status).toBe(503);
  expect((await empty.text()).includes('storage detail')).toBe(false);
  expect((await batch(batchRequest())).status).toBe(200);
});

it('bounds a stalled RPC without a second HTTP dispatch', async () => {
  vi.useFakeTimers();
  respond = () => new Promise(() => {});
  const finish = vi.fn();
  void single(request({ modelId, nonce })).then(res => finish(res.status));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(finish).toHaveBeenCalledWith(504);
  expect(history).toHaveLength(1);
});

it('ends a batch when the caller disconnects during the first probe', async () => {
  const stop = new AbortController();
  const req = new Request(request({ maxModels: 3 }), { signal: stop.signal });
  respond = probe => { stop.abort(); return reply(probe); };
  expect((await batch(req)).status).toBe(499);
  expect(history).toHaveLength(1);
});
