// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppProviders } from '@/components/app-providers';
import { ALL_MODELS, type WiresealReceipt } from '@wireseal/shared';
import { liveProofReceipt } from '@/lib/__tests__/live-proof-fixture';
import { componentProbe } from './component-probe';

const requested = ALL_MODELS[0]!.id;
const served = ALL_MODELS[1]!.id;
const receipt = () => ({ ...liveProofReceipt(requested, 'openrouter'), modelServed: served });
let probe: ReturnType<typeof componentProbe>;
const context = () => probe.all().find(el => !!el.props.value)?.props.value as {
  onReceiptMinted: (id: string, value: WiresealReceipt) => void;
  mintedReceiptsByModel: Record<string, WiresealReceipt>;
};

beforeEach(async () => {
  probe = componentProbe(() => AppProviders({ children: null }));
  Object.assign(document, { documentElement: { dataset: { theme: 'dark' } } });
  await probe.render();
});
afterEach(async () => {
  await probe.unmount();
  vi.unstubAllGlobals();
});

it('indexes a receipt only under the served model', async () => {
  const value = receipt();
  await act(async () => context().onReceiptMinted(requested, value));
  expect(Object.keys(context().mintedReceiptsByModel)).toEqual([served]);
});

it('does not replace newer local evidence with a delayed or sandbox result', async () => {
  const value = receipt();
  await act(async () => context().onReceiptMinted(served, value));
  const previous = { ...receipt(), issuedAt: new Date(Date.now() - 3_600_000).toISOString() };
  await act(async () => context().onReceiptMinted(served, previous));
  expect(context().mintedReceiptsByModel[served]?.receiptId).toBe(value.receiptId);
  await act(async () => context().onReceiptMinted(served, { ...receipt(), quotaSource: 'sandbox' }));
  expect(context().mintedReceiptsByModel[served]?.receiptId).toBe(value.receiptId);
});
