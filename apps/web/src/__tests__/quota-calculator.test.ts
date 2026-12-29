// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PROVIDER_METADATA } from '@wireseal/shared/models';
import { getServerMessages } from '@/lib/i18n/server';
import { QuotaCalculator } from '@/components/quota-calculator';
import { componentProbe } from './component-probe';

const { copy, directory } = vi.hoisted(() => ({ copy: vi.fn(), directory: { models: [] } }));
vi.mock('@/components/app-providers', () => ({ useWireseal: () => ({ directory }) }));
vi.mock('@/lib/i18n/context', () => ({ useI18n: () => ({ t: getServerMessages('fa'), locale: 'fa' }) }));
vi.mock('@/hooks/use-clipboard-feedback', () => ({ useClipboardFeedback: () => ({ copy, status: 'idle' }) }));

let probe: ReturnType<typeof componentProbe>;
beforeEach(() => {
  probe = componentProbe(() => QuotaCalculator({ compact: true }));
});
afterEach(async () => {
  await probe.unmount();
  vi.unstubAllGlobals();
  copy.mockReset();
});

const numbers = () => probe.all().map(({ props: { children } }) =>
  Array.isArray(children) ? children.filter((part) => typeof part === 'string').join('') : children);

it('keeps the OpenRouter account ceiling in the slider, row and totals', async () => {
  window.location.search = '?calc=openrouter&keys=3';
  await probe.render();
  const limit = PROVIDER_METADATA.openrouter.estimatedDailyRequests;
  expect(probe.find('type', 'range')?.props.value).toBe(3);
  expect(numbers()).toContain(limit + ' req/d');
  expect(numbers().some((entry) => typeof entry === 'string' && entry.startsWith(limit + '/d'))).toBe(true);
});

it('preserves locale and a deliberately empty provider set across a shared link', async () => {
  window.location.search = '?calc=openrouter&keys=2&preset=research';
  await probe.render();
  const selected = probe.button(PROVIDER_METADATA.openrouter.shortName)!;
  expect(selected.props['aria-pressed']).toBe(true);
  await act(async () => { selected.props.onClick?.(); });
  await act(async () => { probe.button(getServerMessages('fa').calculator.copyShareLink)?.props.onClick?.(); });
  expect(copy).toHaveBeenCalledOnce();
  const url = new URL(copy.mock.calls[0]![0]);
  expect(url.pathname).toBe('/fa/models');
  expect(url.searchParams.get('keys')).toBe('2');
  expect(url.searchParams.get('calc')).toBe('');
  await probe.unmount();
  probe = componentProbe(() => QuotaCalculator({ compact: true }));
  window.location.search = url.search;
  await probe.render();
  expect(probe.button(PROVIDER_METADATA.openrouter.shortName)?.props['aria-pressed']).toBe(false);
  expect(probe.button(getServerMessages('fa').calculator.presetResearch)?.props['aria-pressed']).toBe(true);
  expect(probe.find('type', 'range')?.props.value).toBe(2);
  expect(numbers()).toContain('0 req/d');
});
