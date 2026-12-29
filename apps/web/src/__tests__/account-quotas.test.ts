// SPDX-License-Identifier: AGPL-3.0-only
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchBalancesLazily,
  useAccountQuotas,
  getAccountQuotasStoreStateForTests as state,
  invalidateAccountQuotas as reload,
  resetAccountQuotasStoreForTests,
  syncAccountQuotaSessionUser as switchUser,
} from '@/hooks/use-account-quotas';
import { createEmptyAccountQuotaSnapshot } from '@/lib/model-quota';
import { componentProbe } from './component-probe';

const openrouter = {
  ok: true, isFreeTier: true, limitRemaining: 3, usageDaily: 2, label: '3 left',
};
const quotas = (provider = 'openrouter', mode = 'byok') => Response.json({
  ...createEmptyAccountQuotaSnapshot(0),
  signedIn: true, credentialCounts: { [provider]: 1 }, credentialModes: { [provider]: mode },
});
const balances = () => Response.json({ balances: { openrouter } });
const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

beforeEach(() => {
  vi.stubGlobal('window', {});
  vi.stubGlobal('fetch', fetcher.mockReset());
  switchUser('a');
});
afterEach(() => {
  resetAccountQuotasStoreForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('account quota and balance transport', () => {
  it.each([['groq', 'byok'], ['aihorde', 'zero-signup-cloud']])(
    'avoids a second server round trip for %s without a personal balance target', async (provider, mode) => {
      fetcher.mockResolvedValueOnce(quotas(provider, mode)).mockResolvedValueOnce(balances());
      await reload();
      await fetchBalancesLazily();
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(state().cachedBalances).toBeNull();
    },
  );

  it('uses the empty hydration snapshot even when a client panel is already signed in', async () => {
    fetcher.mockResolvedValueOnce(quotas('groq'));
    await reload();
    function InitialQuota() {
      const { hydrated, snapshot } = useAccountQuotas();
      return hydrated || snapshot.signedIn ? 'private' : 'initial';
    }
    expect(renderToStaticMarkup(createElement(InitialQuota))).toBe('initial');
  });

  it('rechecks the rendered quota snapshot if the session changed before subscription', async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    fetcher.mockResolvedValueOnce(quotas('groq')).mockReturnValueOnce(pending);
    await reload();
    expect(state().snapshot.signedIn).toBe(true);
    let visible: ReturnType<typeof useAccountQuotas> | undefined;
    const panel = componentProbe(() => {
      visible = useAccountQuotas();
      return null;
    }, () => switchUser('b'));
    try {
      await panel.render();
      expect(state().loading).toBe(true);
      expect(visible?.snapshot.signedIn).toBe(false);
      expect(visible?.snapshot.credentialCounts).toEqual({});
      expect(visible?.loading).toBe(true);
      expect(fetcher).toHaveBeenCalledTimes(2);
      await act(async () => finish(quotas('mistral')));
      expect(visible?.loading).toBe(false);
      expect(visible?.snapshot.credentialCounts).toEqual({ mistral: 1 });
    } finally {
      await panel.unmount();
    }
  });

  it('cancels the old quota body immediately when the session changes', async () => {
    const cancelled = vi.fn();
    fetcher.mockResolvedValueOnce(new Response(new ReadableStream({ cancel: cancelled })))
      .mockResolvedValueOnce(quotas('groq'));
    const previous = reload();
    await Promise.resolve();
    switchUser('b');
    await Promise.resolve();
    expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    await previous;
    expect(cancelled).toHaveBeenCalledOnce();
  });

  it('cannot attach a stale balance when the last eligible slot disappears mid-refresh', async () => {
    const delayed = Promise.withResolvers<Response>();
    fetcher.mockResolvedValueOnce(quotas()).mockImplementationOnce(() => delayed.promise)
      .mockResolvedValueOnce(quotas('groq'));
    await reload();
    const previous = fetchBalancesLazily();
    await reload();
    delayed.resolve(balances());
    await previous;
    expect(state().snapshot.balances).toEqual({});
    expect(fetcher.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('removes a disconnected provider from cached and published balances', async () => {
    fetcher.mockResolvedValueOnce(quotas()).mockResolvedValueOnce(balances())
      .mockResolvedValueOnce(quotas('groq'));
    await reload();
    await fetchBalancesLazily();
    expect(state().snapshot.balances.openrouter).toEqual(openrouter);
    await reload();
    expect(state().cachedBalances).toBeNull();
    expect(state().snapshot.balances).toEqual({});
  });

  it('ends a stalled quota fetch and permits a retry', async () => {
    vi.useFakeTimers();
    fetcher.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(quotas('groq'));
    const request = reload();
    await vi.advanceTimersByTimeAsync(12_001);
    expect(state().loading).toBe(false);
    expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    await request;
    await reload();
    expect(state().snapshot.credentialCounts.groq).toBe(1);
  });

  it('discards a stalled provider response, and shares the retry between callers', async () => {
    vi.useFakeTimers();
    const cancelled = vi.fn();
    fetcher.mockResolvedValueOnce(quotas())
      .mockResolvedValueOnce(new Response(new ReadableStream({ cancel: cancelled })))
      .mockResolvedValueOnce(balances());
    await reload();
    await vi.advanceTimersByTimeAsync(12_001);
    expect(cancelled).toHaveBeenCalledOnce();
    await Promise.all([fetchBalancesLazily(), fetchBalancesLazily()]);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(state().cachedBalances?.openrouter).toEqual(openrouter);
    expect(fetcher.mock.calls.every(([, init]) => init?.redirect === 'manual')).toBe(true);
  });

  it('rejects a catalog-only probe with contradictory remaining units', async () => {
    fetcher.mockResolvedValueOnce(quotas('cartesia'))
      .mockResolvedValueOnce(Response.json({ balances: { cartesia: { ...openrouter, catalogOnly: true } } }));
    await reload();
    await fetchBalancesLazily();
    expect(state().cachedBalances).toBeNull();
    expect(state().snapshot.balances).toEqual({});
  });

  it('does not cache malformed or unrelated balance rows as a successful refresh', async () => {
    fetcher.mockResolvedValueOnce(quotas())
      .mockResolvedValueOnce(Response.json({ balances: { openrouter: { label: {} }, aihorde: openrouter } }))
      .mockResolvedValueOnce(balances());
    await reload();
    await fetchBalancesLazily();
    expect(state().cachedBalances).toBeNull();
    await fetchBalancesLazily();
    expect(state().snapshot.balances).toEqual({ openrouter });
  });
});
