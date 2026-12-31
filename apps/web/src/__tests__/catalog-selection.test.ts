// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ALL_MODELS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { BeamSplitModels } from '@/components/beam-split-models';
import { createEmptyAccountQuotaSnapshot } from '@/lib/model-quota';
import { en } from '@/lib/i18n/locales/en';
import * as availability from '@/lib/live-availability';
import { componentProbe } from './component-probe';

const model = ALL_MODELS.find(m => m.id === 'prime-intellect/intellect-4:free')!;
const receipt = (id: string) => ({ modelServed: model.id, receiptId: id, signature: id });
const catalog = (id: string) => ({
  models: [{ model, modelId: model.id, id: model.id, aliasIds: [], liveAvailable: true,
    passive: {}, hourly24h: [], latestReceipt: receipt(id), latestReceiptId: id }],
  offlineProviders: [], jwks: { keys: [] },
});
let directory = catalog('first');
const verify = vi.fn();
const showProof = vi.fn();
vi.mock('@/components/directory-provider', () => ({ useDirectory: () => ({}) }));
vi.mock('@/components/app-providers', async () => {
  const { useState } = await import('react');
  return { useWireseal: () => {
    const [activeModelId, setActiveModelId] = useState(model.id);
    const [zdrOnly, setZdrOnly] = useState(false);
    return { directory, activeModelId, setActiveModelId, apiBaseUrl: 'https://gateway.test',
      openProofForModel: showProof, zdrOnly, setZdrOnly };
  } };
});
vi.mock('@/lib/verify-client', () => ({ verifyReceiptInBrowser: (...args: unknown[]) => verify(...args) }));
vi.mock('@/lib/auth-client', () => ({ useSession: () => ({ data: null, isPending: false }) }));
vi.mock('@/hooks/use-account-quotas', () => ({
  syncAccountQuotaSessionUser: vi.fn(),
  useAccountQuotas: () => ({ snapshot: createEmptyAccountQuotaSnapshot(1), hydrated: true, nowMs: 1 }),
}));

let probe: ReturnType<typeof componentProbe>;
beforeEach(() => {
  directory = catalog('first');
  probe = componentProbe(BeamSplitModels);
  Object.assign(window, {
    history: { replaceState: (_state: unknown, _title: string, url: string) => {
      window.location.href = new URL(url, window.location.href).href;
    } },
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
  });
});
afterEach(async () => {
  await probe.unmount();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

it('evaluates the media inventory once when hydrating the text catalog', async () => {
  const evaluate = vi.spyOn(availability, 'evaluateMediaModelAvailability');
  await probe.render();
  expect(evaluate.mock.calls.length).toBe(MEDIA_MODELS.length);
});

it('opens a modified free model link without dropping the strict privacy filter', async () => {
  const entry = directory.models[0]!;
  entry.model = { ...model, routes: model.routes.map(route => ({ ...route, privacyPolicy: 'zdr' })) };
  window.location.search = '?model=' + encodeURIComponent(model.id + ':fast:ZDR');
  await probe.render();
  expect(probe.find('data-model-row', model.id)?.props['data-open']).toBe('true');
  expect(new URLSearchParams(window.location.search).get('zdr')).toBe('1');
});

it('keeps the most recent receipt check when the first response arrives last', async () => {
  window.location.search = '?model=' + encodeURIComponent(model.id);
  const first = Promise.withResolvers<{ ok: boolean }>();
  verify.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ ok: true, durationMs: 2 });
  await probe.render();
  await act(async () => { probe.button(en.home.checkLive)!.props.onClick!(); });
  directory = catalog('second');
  await probe.render();
  await act(async () => { probe.button(en.home.checkLive)!.props.onClick!(); });
  await act(async () => first.resolve({ ok: false }));
  expect(Boolean(probe.button(en.home.runAgain))).toBe(true);
  await act(async () => { probe.button(en.home.signedReceipt)!.props.onClick!(); });
  expect(showProof).toHaveBeenCalledWith(model.id, receipt('second'));
});

it('does not show a previous signature match on a replacement receipt', async () => {
  window.location.search = '?model=' + encodeURIComponent(model.id);
  await probe.render();
  verify.mockResolvedValue({ ok: true, durationMs: 12 });
  await act(async () => { probe.button(en.home.checkLive)!.props.onClick!(); });
  expect(probe.button(en.home.runAgain)).toBeDefined();
  directory = catalog('second');
  await probe.render();
  expect(Boolean(probe.button(en.home.runAgain))).toBe(false);
  await act(async () => { probe.button(en.home.signedReceipt)!.props.onClick!(); });
  expect(showProof).toHaveBeenCalledWith(model.id, undefined);
});

it('links the selected media row instead of a previously selected text model', async () => {
  window.location.search = '?model=' + encodeURIComponent(model.id);
  await probe.render();
  const media = MEDIA_MODELS[0]!;
  await act(async () => {
    window.dispatchEvent(new CustomEvent('wireseal:select-model', {
      detail: { modelId: media.id, tabGroup: media.tabGroup },
    }));
  });
  expect(probe.find('data-media-row', media.id)?.props['data-open']).toBe('true');
  expect(new URLSearchParams(window.location.search).get('model')).toBe(media.id);
});

it.each(['audio', 'decision'] as const)(
  'does not call history.replaceState during initial hydration on ?tab=%s',
  async (tab) => {
    const replaceSpy = vi.fn((_state: unknown, _title: string, url: string) => {
      window.location.href = new URL(url, window.location.href).href;
    });
    window.history.replaceState = replaceSpy;
    window.location.search = `?tab=${tab}`;
    await probe.render();
    await act(async () => {
      await Promise.resolve();
    });
    expect(probe.find('data-media-tab', tab)?.props['aria-selected']).toBe(true);
    expect(replaceSpy).not.toHaveBeenCalled();

    // Only explicit user interaction updates the URL via replaceState
    const otherTab = tab === 'audio' ? 'decision' : 'audio';
    await act(async () => {
      probe.find('data-media-tab', otherTab)?.props.onClick?.();
    });
    expect(replaceSpy).toHaveBeenCalled();
    expect(new URLSearchParams(window.location.search).get('tab')).toBe(otherTab);
  },
);
