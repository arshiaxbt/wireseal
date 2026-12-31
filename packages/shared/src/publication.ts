// SPDX-License-Identifier: Apache-2.0

/** Queue timestamps and storage time are observations. Only the checkpoint tree size is signed. */
export interface PublicationSnapshot {
  readonly observedAt: string;
  readonly checkpoint: { readonly treeSize: number; readonly storedAt: string } | null;
  readonly pendingKnown: boolean;
  readonly oldestPendingAt: string | null;
  readonly status: 'current' | 'pending' | 'overdue' | 'stale' | 'unknown';
}

const TWO_COMPACTION_CYCLES = 30 * 60_000;
const OBSERVATION_TTL = 120_000;
const ISOLATE_CLOCK_SKEW_MS = 2_000;

/** Earliest time a validated observation needs to be re-evaluated, independent of polling. */
export function nextPublicationChange(sample: PublicationSnapshot, nowMs: number): number {
  let next = Date.parse(sample.observedAt) + OBSERVATION_TTL;
  for (const time of [sample.checkpoint?.storedAt, sample.oldestPendingAt]) {
    if (!time) continue;
    const threshold = Date.parse(time) + TWO_COMPACTION_CYCLES;
    if (threshold > nowMs) next = Math.min(next, threshold);
  }
  return next;
}

function utc(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 24) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

/** Re-evaluate the gateway's verified metadata on every read, including cached responses. */
export function readPublicationStatus(value: unknown, nowMs: number): PublicationSnapshot | null {
  if (!value || typeof value !== 'object' || !Number.isFinite(nowMs)) return null;
  const { observedAt, checkpoint, pendingKnown, oldestPendingAt } = value as Partial<PublicationSnapshot>;
  if (!utc(observedAt) || typeof pendingKnown !== 'boolean') return null;
  const observedMs = Date.parse(observedAt);
  if (observedMs > nowMs || nowMs - observedMs >= OBSERVATION_TTL) return null;
  const maxStorageMs = observedMs + ISOLATE_CLOCK_SKEW_MS;
  if (checkpoint !== null && (!checkpoint || !Number.isSafeInteger(checkpoint.treeSize) ||
      checkpoint.treeSize < 0 || !utc(checkpoint.storedAt) || Date.parse(checkpoint.storedAt) > maxStorageMs)) return null;
  if (oldestPendingAt !== null && (!pendingKnown || !utc(oldestPendingAt) || Date.parse(oldestPendingAt) > maxStorageMs)) return null;

  const status = !checkpoint || !pendingKnown ? 'unknown'
    : oldestPendingAt && nowMs - Date.parse(oldestPendingAt) >= TWO_COMPACTION_CYCLES ? 'overdue'
    : nowMs - Date.parse(checkpoint.storedAt) >= TWO_COMPACTION_CYCLES ? 'stale'
    : oldestPendingAt ? 'pending' : 'current';
  return {
    observedAt, pendingKnown, oldestPendingAt, status,
    checkpoint: checkpoint && { treeSize: checkpoint.treeSize, storedAt: checkpoint.storedAt },
  };
}
