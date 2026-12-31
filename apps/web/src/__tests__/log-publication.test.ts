// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LogPublication } from '@/components/log-publication';
import { getDefaultMessages, loadLocaleMessages, SUPPORTED_LOCALES } from '@/lib/i18n';
import { componentProbe } from './component-probe';

const origin = 'https://gateway.test';
let apiBaseUrl = origin;
vi.mock('@/components/app-providers', () => ({ useWiresealCore: () => ({ apiBaseUrl }) }));

const now = Date.UTC(2025, 0, 1, 12);
const ago = (seconds: number) => new Date(now - 1000 * seconds).toISOString();
const sample = { observedAt: ago(0), checkpoint: { treeSize: 41, storedAt: ago(60) },
  oldestPendingAt: null, pendingKnown: true, status: 'current' };
let probe: ReturnType<typeof componentProbe>;
const shown = (text: string) => Boolean(probe.find('children', text));
const status = () => probe.find('role', 'status')?.props.children;
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers({ now });
  apiBaseUrl = origin;
  probe = componentProbe(LogPublication);
});

afterEach(async () => {
  await probe.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('uses public bounded metadata and ages the queue without waiting for another response', async () => {
  const fetcher = vi.fn(async () => Response.json({
    ...sample, oldestPendingAt: ago(1799), checkpoint: { treeSize: 41, storedAt: ago(1798) },
  }));
  vi.stubGlobal('fetch', fetcher);
  await probe.render();
  expect(fetcher).toHaveBeenCalledWith(origin + '/v1/transparency/publication',
    expect.objectContaining({ cache: 'no-store', credentials: 'omit', redirect: 'manual' }));
  expect(status()).toBe('Pending');
  expect(shown('#41')).toBe(true);
  expect(probe.find('dateTime', ago(1799))).toBeDefined();
  await tick(1000);
  expect(status()).toBe('Overdue');
  expect(fetcher).toHaveBeenCalledOnce();
});

it('withdraws a current status while waiting for a refresh, then clears it on a failed response', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ ...sample, observedAt: ago(119), checkpoint: { treeSize: 41, storedAt: ago(120) } }))
    .mockResolvedValueOnce(Response.json(sample))
    .mockResolvedValueOnce(Response.json(sample, { status: 503 }));
  vi.stubGlobal('fetch', fetcher);
  await probe.render();
  expect(status()).toBe('Current');
  expect(shown('None')).toBe(true);
  await tick(1000);
  expect(status()).toBe('Unknown');
  expect(shown('None')).toBe(false);
  await tick(59_000);
  expect(status()).toBe('Current');
  await tick(60_000);
  expect(status()).toBe('Unknown');
  expect(shown('#41')).toBe(false);
});

it.each([
  ['missing queue', () => Response.json({ ...sample, pendingKnown: false })],
  ['missing checkpoint', () => Response.json({ ...sample, checkpoint: null })],
  ['expired', () => Response.json({ ...sample, observedAt: ago(120) })],
  ['invalid', () => Response.json({ ...sample, observedAt: ago(-10) })],
  ['oversized', () => Response.json({ ...sample, padding: 'x'.repeat(8192) })],
  ['redirect', () => Response.json(sample, { status: 302 })],
] as const)('shows unknown for %s data despite a current label', async (_, reply) => {
  vi.stubGlobal('fetch', reply);
  await probe.render();
  expect(status()).toBe('Unknown');
});

it('tolerates a slightly slow visitor browser clock up to 5s while still aging deadlines normally', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    ...sample,
    observedAt: ago(-2),
    checkpoint: { treeSize: 41, storedAt: ago(60) },
  })));
  await probe.render();
  expect(status()).toBe('Current');
  expect(shown('#41')).toBe(true);
});

it('does not turn a regressing checkpoint or cached observation green across refreshes', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ ...sample, oldestPendingAt: ago(20) }))
    .mockResolvedValueOnce(Response.json({ ...sample, observedAt: ago(1) }))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({ ...sample, observedAt: ago(-180), checkpoint: { treeSize: 40, storedAt: ago(60) } }))
    .mockResolvedValueOnce(Response.json({ ...sample, observedAt: ago(-240), checkpoint: { treeSize: 42, storedAt: ago(-200) } }));
  vi.stubGlobal('fetch', fetcher);
  await probe.render();
  expect(status()).toBe('Pending');
  for (let i = 0; i < 3; i++) {
    await tick(60_000);
    expect.soft(status()).toBe('Unknown');
    expect.soft(shown('None')).toBe(false);
  }
  await tick(60_000);
  expect(status()).toBe('Current');
  expect(shown('#42')).toBe(true);
});

it('does not carry a fresh head across gateway changes and stops polling while hidden', async () => {
  let signal: AbortSignal | undefined;
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(sample))
    .mockImplementation((_url, init) => { signal = init.signal; return new Promise(() => {}); });
  vi.stubGlobal('fetch', fetcher);
  await probe.render();
  expect(status()).toBe('Current');
  apiBaseUrl = 'https://other.test';
  await probe.render();
  expect(status()).toBe('Unknown');
  const visibility = (hidden: boolean) => act(async () => {
    Object.assign(document, { hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await visibility(true);
  expect(signal?.aborted).toBe(true);
  await tick(120_000);
  expect(fetcher).toHaveBeenCalledTimes(2);
  await visibility(false);
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(signal?.aborted).toBe(false);
  await probe.unmount();
  expect(signal?.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it('uses localized labels in every locale', async () => {
  vi.useRealTimers();
  const en = getDefaultMessages().extras.publication;
  for (const locale of SUPPORTED_LOCALES) {
    const words = (await loadLocaleMessages(locale)).extras.publication;
    for (const key of Object.keys(en) as Array<keyof typeof en>) {
      expect(words[key].trim().length, locale + '/' + key).toBeGreaterThan(0);
      if (locale !== 'en') expect(words[key], locale + '/' + key).not.toBe(en[key]);
    }
  }
});
