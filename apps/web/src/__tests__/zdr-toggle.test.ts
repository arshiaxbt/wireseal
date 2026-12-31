// SPDX-License-Identifier: AGPL-3.0-only
import { act, type Dispatch, type SetStateAction } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '@/components/app-providers';
import {
  LEGACY_ZDR_STORAGE_KEY,
  ROUTING_PREFS_STORAGE_KEY,
  readRoutingPrefs,
} from '@/lib/routing-prefs';
import { componentProbe } from './component-probe';

interface CoreSlice {
  readonly zdrOnly: boolean;
  readonly setZdrOnly: Dispatch<SetStateAction<boolean>>;
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    key: (i) => Array.from(map.keys())[i] ?? null,
    removeItem: (k) => map.delete(k),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
  };
}

describe('AppProviders ZDR toggle state & URL sync', () => {
  let probe: ReturnType<typeof componentProbe> | null = null;

  afterEach(async () => {
    if (probe) {
      await probe.unmount();
      probe = null;
    }
    vi.unstubAllGlobals();
  });

  function mountProviders(initialUrl: string) {
    const storage = createMemoryStorage();
    let currentUrl = new URL(initialUrl);
    const replaceState = vi.fn((_data: unknown, _unused: string, nextUrl?: string | URL | null) => {
      if (nextUrl) currentUrl = new URL(String(nextUrl), currentUrl.origin);
    });

    probe = componentProbe(() => AppProviders({ children: null }));
    Object.assign(document, { documentElement: { dataset: { theme: 'dark' } } });
    Object.defineProperty(window, 'location', {
      configurable: true,
      get: () => currentUrl,
    });
    Object.assign(window, {
      localStorage: storage,
      history: { replaceState },
    });

    const getCore = () =>
      probe!.all().find((el) => {
        const val = el.props.value as Record<string, unknown> | undefined;
        return Boolean(val && typeof val.setZdrOnly === 'function');
      })?.props.value as CoreSlice;

    return {
      storage,
      replaceState,
      getUrl: () => currentUrl,
      setUrl: (href: string) => {
        currentUrl = new URL(href, currentUrl.origin);
      },
      getCore,
    };
  }

  it('toggles ZDR OFF cleanly even when ?zdr=1 is present in window.location.search', async () => {
    const env = mountProviders('https://wireseal.dev/models');
    await probe!.render();

    expect(env.getCore().zdrOnly).toBe(false);

    // Click #1: toggle ZDR ON and simulate catalog URL sync setting ?zdr=1
    await act(async () => env.getCore().setZdrOnly((prev) => !prev));
    env.setUrl('/models?zdr=1');
    expect(env.getCore().zdrOnly).toBe(true);
    expect(readRoutingPrefs({ search: '', storage: env.storage }).zdrOnly).toBe(true);

    // Click #2: toggle ZDR OFF while ?zdr=1 is still in the URL
    await act(async () => env.getCore().setZdrOnly((prev) => !prev));

    expect(env.getCore().zdrOnly).toBe(false);
    expect(env.replaceState).toHaveBeenCalledWith(null, '', '/models');
    expect(env.getUrl().search).toBe('');
    expect(readRoutingPrefs({ search: '', storage: env.storage }).zdrOnly).toBe(false);
    expect(env.storage.getItem(LEGACY_ZDR_STORAGE_KEY)).toBe('false');
    expect(env.storage.getItem(ROUTING_PREFS_STORAGE_KEY)).toContain('"zdrOnly":false');
  });

  it('honors direct ?zdr=1 URL entry once on mount and still allows toggling OFF', async () => {
    const env = mountProviders('https://wireseal.dev/models?zdr=1&tab=coding');
    await probe!.render();

    expect(env.getCore().zdrOnly).toBe(true);

    // Toggling OFF clears only zdr, keeps tab=coding, and persists false
    await act(async () => env.getCore().setZdrOnly(false));

    expect(env.getCore().zdrOnly).toBe(false);
    expect(env.replaceState).toHaveBeenCalledWith(null, '', '/models?tab=coding');
    expect(env.getUrl().search).toBe('?tab=coding');
    expect(readRoutingPrefs({ search: '', storage: env.storage }).zdrOnly).toBe(false);
  });
});
