// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from 'vitest';

vi.mock('motion/react', () => { throw new Error('Public workspaces must render without the animation runtime'); });

it('loads the status workspace without motion/react', async () => {
  const { StatusRegistry } = await import('@/components/status-registry');
  expect(typeof StatusRegistry).toBe('function');
});

it('loads the proof seal and verification workspace without motion/react', async () => {
  const { ReceiptSeal } = await import('@/components/receipt-seal');
  const { VerifyLedger } = await import('@/components/verify-ledger');
  expect(typeof ReceiptSeal).toBe('function');
  expect(typeof VerifyLedger).toBe('function');
});
