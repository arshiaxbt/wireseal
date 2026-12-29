// SPDX-License-Identifier: AGPL-3.0-only
import { act, createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { componentProbe } from './component-probe';

afterEach(() => vi.unstubAllGlobals());

it('keeps the server snapshot deterministic without a browser', () => {
  function Example() {
    return useReducedMotion() ? 'reduced' : 'initial';
  }
  expect(renderToString(createElement(Example))).toBe('initial');
});

it('stays still on clients without matchMedia', async () => {
  let reduced = false;
  const probe = componentProbe(() => {
    reduced = useReducedMotion();
    return null;
  });
  try {
    await probe.render();
    expect(reduced).toBe(true);
  } finally {
    await probe.unmount();
  }
});

it.each(['legacy', 'current'])('uses and releases the %s motion listener', async (api) => {
  let reduced = true;
  const probe = componentProbe(() => {
    reduced = useReducedMotion();
    return null;
  });
  const listeners = new Set<() => void>();
  const add = (fn: () => void) => listeners.add(fn);
  const remove = (fn: () => void) => listeners.delete(fn);
  const media = {
    matches: false,
    ...(api === 'legacy' ? { addListener: add, removeListener: remove } : {
      addEventListener: (_: string, fn: () => void) => add(fn),
      removeEventListener: (_: string, fn: () => void) => remove(fn),
    }),
  };
  Object.assign(window, { matchMedia: () => media });
  try {
    await probe.render();
    expect(reduced).toBe(false);
    expect(listeners.size).toBe(1);
    await act(async () => {
      media.matches = true;
      listeners.forEach(listener => listener());
    });
    expect(reduced).toBe(true);
  } finally {
    await probe.unmount();
  }
  expect(listeners.size).toBe(0);
});
