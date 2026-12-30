// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { AppProviders } from '@/components/app-providers';
import { componentProbe } from './component-probe';

type Session = { data: { user: { id: string } } | null; isPending: boolean };
const subscribe = vi.hoisted(() => vi.fn<(listen: (session: Session) => void) => () => void>());
vi.mock('@/lib/auth-client', () => ({ authClient: { $store: { atoms: { session: { subscribe } } } } }));

it('retires the RAM key on a resolved session change even when no account page is mounted', async () => {
  const unsubscribe = vi.fn();
  subscribe.mockReturnValue(unsubscribe);
  const probe = componentProbe(() => AppProviders({}));
  Object.assign(document, { documentElement: { dataset: {} } });
  const current = () => probe.all().find(el => el.props.value && typeof el.props.value === 'object'
    && 'lastMintedKey' in el.props.value)!.props.value as {
      lastMintedKey: string | null; setLastMintedKey(key: string, owner: string): void;
    };
  try {
    await probe.render();
    expect(subscribe).not.toHaveBeenCalled();
    await act(async () => { current().setLastMintedKey(crypto.randomUUID(), 'a'); });
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(subscribe).toHaveBeenCalledTimes(1);
    const change = subscribe.mock.calls[0]![0];
    await act(async () => change({ data: null, isPending: true }));
    await act(async () => change({ data: { user: { id: 'a' } }, isPending: false }));
    expect(Boolean(current().lastMintedKey)).toBe(true);
    await act(async () => change({ data: { user: { id: 'b' } }, isPending: false }));
    expect(Boolean(current().lastMintedKey)).toBe(false);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    await act(async () => { current().setLastMintedKey(crypto.randomUUID(), 'b'); });
    await act(async () => { await vi.dynamicImportSettled(); });
    await act(async () => change({ data: null, isPending: false }));
    expect(Boolean(current().lastMintedKey)).toBe(true);
    await act(async () => subscribe.mock.calls[1]![0]({ data: null, isPending: false }));
    expect(Boolean(current().lastMintedKey)).toBe(false);
    expect(unsubscribe).toHaveBeenCalledTimes(2);
  } finally {
    await probe.unmount();
    vi.unstubAllGlobals();
  }
});
