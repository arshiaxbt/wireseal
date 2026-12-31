// SPDX-License-Identifier: Apache-2.0
import { expect, it } from 'vitest';
import { nextPublicationChange, readPublicationStatus } from '../publication.js';

const now = Date.UTC(2025, 0, 1);
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const head = { treeSize: 41, storedAt: ago(5) };
const sample = { observedAt: ago(0), checkpoint: head, pendingKnown: true, oldestPendingAt: null };

it.each([
  [sample, 'current'],
  [{ ...sample, oldestPendingAt: ago(14) }, 'pending'],
  [{ ...sample, oldestPendingAt: ago(30) }, 'overdue'],
  [{ ...sample, checkpoint: { ...head, storedAt: ago(30) } }, 'stale'],
  [{ ...sample, checkpoint: { ...head, storedAt: ago(31) }, oldestPendingAt: ago(35) }, 'overdue'],
  [{ ...sample, checkpoint: null }, 'unknown'],
  [{ ...sample, pendingKnown: false }, 'unknown'],
] as const)('derives %s from the actual observation, ignoring precomputed labels', (data, expected) => {
  expect(readPublicationStatus({ ...data, status: 'current' }, now)?.status).toBe(expected);
});

it.each([
  null, {}, { ...sample, checkpoint: { ...head, treeSize: -1 } },
  { ...sample, checkpoint: { ...head, treeSize: 3.2 } },
  { ...sample, checkpoint: { ...head, storedAt: ago(-1) } },
  { ...sample, checkpoint: { ...head, storedAt: '2025-02-31T00:00:00.000Z' } },
  { ...sample, oldestPendingAt: 'bad' }, { ...sample, oldestPendingAt: ago(-1) },
  { ...sample, pendingKnown: false, oldestPendingAt: ago(7) },
  { ...sample, pendingKnown: 'true' }, { ...sample, observedAt: ago(-1) },
])('rejects unreliable storage metadata', data => {
  expect(readPublicationStatus(data, now)).toBeNull();
});

it('schedules changes at the exact age thresholds even between refreshes', () => {
  const edge = { ...sample, checkpoint: { ...head, storedAt: ago(29.5) }, oldestPendingAt: ago(29) };
  expect(nextPublicationChange(readPublicationStatus(edge, now)!, now)).toBe(now + 30_000);
  expect(nextPublicationChange(readPublicationStatus(edge, now + 30_000)!, now + 30_000)).toBe(now + 60_000);
  expect(nextPublicationChange(readPublicationStatus(edge, now + 60_000)!, now + 60_000)).toBe(now + 120_000);
  expect(nextPublicationChange(readPublicationStatus(sample, now)!, now)).toBe(now + 120_000);
});

it('withdraws a previously current observation even if no refresh arrives', () => {
  const snapshot = readPublicationStatus(sample, now);
  expect(snapshot?.status).toBe('current');
  expect(readPublicationStatus(snapshot, now + 120_000)).toBeNull();
  const near = { ...sample, oldestPendingAt: ago(29) };
  expect(readPublicationStatus(near, now + 60_000)?.status).toBe('overdue');
});

it('tolerates bounded cross-isolate storage skew up to 2s while rejecting larger future timestamps', () => {
  const skewOk = new Date(now + 1_500).toISOString();
  const skewTooFar = new Date(now + 2_500).toISOString();
  expect(readPublicationStatus({ ...sample, checkpoint: { ...head, storedAt: skewOk }, oldestPendingAt: skewOk }, now)?.status).toBe('pending');
  expect(readPublicationStatus({ ...sample, checkpoint: { ...head, storedAt: skewTooFar } }, now)).toBeNull();
  expect(readPublicationStatus({ ...sample, oldestPendingAt: skewTooFar }, now)).toBeNull();
});
