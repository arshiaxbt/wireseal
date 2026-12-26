// SPDX-License-Identifier: AGPL-3.0-only
import type { StoredCheckpoint } from '@wireseal/shared';

/** Return true for a retry, false for an advance, and reject incompatible checkpoints. */
export function isCheckpointRetry(
  current: StoredCheckpoint | null,
  next: StoredCheckpoint,
): boolean {
  if (!current || next.treeSize > current.treeSize) return false;
  if (next.treeSize < current.treeSize) {
    throw new Error(`Checkpoint rollback from tree size ${current.treeSize} to ${next.treeSize}`);
  }
  if (next.rootHashBase64 !== current.rootHashBase64) {
    throw new Error(`Conflicting checkpoint root at tree size ${current.treeSize}`);
  }
  return true;
}
