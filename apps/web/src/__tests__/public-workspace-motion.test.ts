// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from 'vitest';

vi.mock('motion/react', () => { throw new Error('Public workspaces must render without the animation runtime'); });

it('loads the status workspace without motion/react', async () => {
  const { StatusRegistry } = await import('@/components/status-registry');
  expect(typeof StatusRegistry).toBe('function');
});
