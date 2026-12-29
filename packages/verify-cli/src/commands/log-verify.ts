// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import {
  base64ToBytes,
  bytesToBase64,
  constantTimeEqual,
  verifyCheckpoint,
  verifyConsistencyProof,
} from '@wireseal/shared';
import {
  DEFAULT_API_BASE_URL,
  fetchJwks,
  normalizeApiBaseUrl,
  resolvePublicKeys,
  type FetchLike,
} from '../lib/http.js';
import { TileFetcher } from '../lib/merkle-tiles.js';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';

export const DEFAULT_STATE_FILE = path.join(os.homedir(), '.wireseal-checkpoint.json');

export interface LocalCheckpointState {
  origin: string;
  treeSize: number;
  rootHashBase64: string;
  note: string;
  verifiedAt: string;
  apiBaseUrl: string;
}

const LocalCheckpointStateSchema: z.ZodType<LocalCheckpointState> = z.object({
  origin: z.string().min(1),
  treeSize: z.number().int().nonnegative(),
  rootHashBase64: z.string().min(1),
  note: z.string().min(1),
  verifiedAt: z.string().min(1),
  apiBaseUrl: z.string().min(1),
});

export interface LogVerifyOptions {
  readonly apiBaseUrl?: string;
  readonly stateFile?: string;
  readonly json?: boolean;
  readonly noColor?: boolean;
  readonly fetchFn?: FetchLike;
}

export interface LogVerifyResult {
  readonly ok: boolean;
  readonly mode: 'initial-pin' | 'unchanged' | 'consistent-growth' | 'failed';
  readonly origin: string | null;
  readonly keyName: string | null;
  readonly previousTreeSize: number | null;
  readonly currentTreeSize: number | null;
  readonly currentRootHashBase64: string | null;
  readonly checkpointSignatureValid: boolean;
  readonly consistencyVerified: boolean | null;
  readonly tilesFetched: number;
  readonly stateFile: string;
  readonly stateUpdated: boolean;
  readonly errors: readonly string[];
}

async function fetchCheckpointNote(
  apiBase: string,
  fetchFn: FetchLike,
): Promise<string> {
  const url = `${apiBase}/v1/transparency/checkpoint`;
  const res = await fetchFn(url, {
    method: 'GET',
    headers: { Accept: 'text/plain, application/json' },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch transparency checkpoint from ${url}: HTTP ${res.status}`);
  }

  const contentType = res.headers.get('content-type') ?? '';
  const bodyText = await res.text();

  if (contentType.includes('application/json') || bodyText.trimStart().startsWith('{')) {
    const parsedJson: unknown = JSON.parse(bodyText);
    const noteSchema = z.object({ note: z.string().min(1) });
    const parsed = noteSchema.safeParse(parsedJson);
    if (!parsed.success) {
      throw new Error(`Invalid JSON checkpoint payload from ${url}`);
    }
    return parsed.data.note;
  }

  return bodyText;
}

async function readLocalState(stateFile: string): Promise<LocalCheckpointState | null> {
  try {
    const raw = await fs.readFile(stateFile, 'utf8');
    const parsed = LocalCheckpointStateSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      throw new Error(`Corrupted local checkpoint state file ${stateFile}: ${parsed.error.message}`);
    }
    return parsed.data;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

function samePin(a: LocalCheckpointState | null, b: LocalCheckpointState | null): boolean {
  return a?.origin === b?.origin && a?.treeSize === b?.treeSize &&
    a?.rootHashBase64 === b?.rootHashBase64;
}

// Only reap the exact file owned by a dead process. Another contender may
// already have recovered the directory and acquired it with a different token.
async function recoverAbandonedLock(lock: string): Promise<void> {
  try {
    const [owner] = await fs.readdir(lock);
    if (!owner) return; // An empty directory can be replaced by rename.
    const match = /^(\d+)\.[a-f0-9-]+$/.exec(owner);
    if (!match) return;
    try {
      process.kill(Number(match[1]), 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
        await fs.unlink(path.join(lock, owner));
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

// Publish a nonempty lock directory in one step. The owner file doubles as
// the prepared state, so even a crash during replacement leaves a complete pin.
async function commitState(
  stateFile: string,
  previous: LocalCheckpointState | null,
  state: LocalCheckpointState,
): Promise<boolean> {
  await fs.mkdir(path.dirname(stateFile), { recursive: true });
  const lock = `${stateFile}.lock`;
  const temp = await fs.mkdtemp(`${lock}-`);
  const owner = `${process.pid}.${randomUUID()}`;
  let acquired = false;
  let primaryFailed = false;
  let cleanupError: unknown = null;
  try {
    await fs.writeFile(path.join(temp, owner), `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    for (let attempt = 0; ; attempt++) {
      try {
        await fs.rename(temp, lock);
        acquired = true;
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'EEXIST' && code !== 'ENOTEMPTY') throw error;
        if (attempt >= 200) throw new Error(`Timed out locking checkpoint state ${stateFile}`);
        await recoverAbandonedLock(lock);
        await delay(15);
      }
    }
    const latest = await readLocalState(stateFile);
    if (!samePin(previous, latest)) return false;
    await fs.rename(path.join(lock, owner), stateFile);
    return true;
  } catch (err) {
    primaryFailed = true;
    throw err;
  } finally {
    const dir = acquired ? lock : temp;
    await fs.rm(path.join(dir, owner), { force: true });
    // Once empty, the directory may already have been replaced by the next writer.
    try {
      await fs.rmdir(dir);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTEMPTY' && code !== 'EEXIST') {
        cleanupError = error;
      }
    }
  }
  if (!primaryFailed && cleanupError) {
    throw cleanupError;
  }
}

export async function runLogVerification(options: LogVerifyOptions = {}): Promise<LogVerifyResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const apiBase = normalizeApiBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const stateFile = options.stateFile ?? DEFAULT_STATE_FILE;

  const [noteText, jwks] = await Promise.all([
    fetchCheckpointNote(apiBase, fetchFn),
    fetchJwks(apiBase, fetchFn),
  ]);

  const resolvedKeys = await resolvePublicKeys(jwks);
  let verifiedOrigin: string | null = null;
  let verifiedTreeSize: number | null = null;
  let verifiedRoot: Uint8Array<ArrayBuffer> | null = null;
  let verifiedKeyName: string | null = null;

  for (const candidate of resolvedKeys) {
    const cp = await verifyCheckpoint(noteText, candidate.key);
    if (cp.valid && cp.origin && cp.treeSize !== undefined && cp.rootHash && cp.keyName) {
      verifiedOrigin = cp.origin;
      verifiedTreeSize = cp.treeSize;
      verifiedRoot = cp.rootHash;
      verifiedKeyName = cp.keyName;
      break;
    }
  }

  if (!verifiedOrigin || verifiedTreeSize === null || !verifiedRoot) {
    return {
      ok: false,
      mode: 'failed',
      origin: null,
      keyName: null,
      previousTreeSize: null,
      currentTreeSize: null,
      currentRootHashBase64: null,
      checkpointSignatureValid: false,
      consistencyVerified: null,
      tilesFetched: 0,
      stateFile,
      stateUpdated: false,
      errors: ['Checkpoint Ed25519 signature verification failed against JWKS'],
    };
  }

  const currentRootHashBase64 = bytesToBase64(verifiedRoot);
  const tileFetcher = new TileFetcher(apiBase, fetchFn);
  const current = {
    origin: verifiedOrigin,
    keyName: verifiedKeyName,
    currentTreeSize: verifiedTreeSize,
    currentRootHashBase64,
    checkpointSignatureValid: true,
    stateFile,
  };

  // Do network I/O outside the lock. If a different pin wins the race,
  // discard this proof and verify again from the new root before committing.
  for (;;) {
    const previous = await readLocalState(stateFile);
    const previousTreeSize = previous?.treeSize ?? null;
    const failed = (message: string): LogVerifyResult => ({
      ...current, previousTreeSize, ok: false, mode: 'failed', consistencyVerified: false,
      tilesFetched: tileFetcher.tilesFetched, stateUpdated: false, errors: [message],
    });
    if (previous) {
      if (previous.origin !== verifiedOrigin) {
        return failed(`Checkpoint origin mismatch: pinned "${previous.origin}", remote "${verifiedOrigin}"`);
      }
      if (verifiedTreeSize < previous.treeSize) {
        return failed(`History rollback detected: treeSize shrank from ${previous.treeSize} to ${verifiedTreeSize}`);
      }
      const prevRoot = base64ToBytes(previous.rootHashBase64);
      if (verifiedTreeSize === previous.treeSize) {
        if (!constantTimeEqual(prevRoot, verifiedRoot)) {
          return failed(`Split-view / root hash tampering detected at treeSize ${verifiedTreeSize}`);
        }
        return {
          ...current, previousTreeSize, ok: true, mode: 'unchanged', consistencyVerified: true,
          tilesFetched: tileFetcher.tilesFetched, stateUpdated: false, errors: [],
        };
      }

      try {
        const proof = await tileFetcher.buildConsistencyProof(previous.treeSize, verifiedTreeSize);
        if (!await verifyConsistencyProof(previous.treeSize, verifiedTreeSize, prevRoot, verifiedRoot, proof)) {
          return failed(
            `C2SP consistency proof failed from treeSize ${previous.treeSize} -> ${verifiedTreeSize} (possible history deletion or rewrite)`,
          );
        }
      } catch (err) {
        return failed(`Failed to verify C2SP consistency proof: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    try {
      const committed = await commitState(stateFile, previous, {
        origin: verifiedOrigin,
        treeSize: verifiedTreeSize,
        rootHashBase64: currentRootHashBase64,
        note: noteText,
        verifiedAt: new Date().toISOString(),
        apiBaseUrl: apiBase,
      });
      if (!committed) continue;
    } catch (err) {
      return failed(`Failed to pin checkpoint: ${err instanceof Error ? err.message : String(err)}`);
    }
    return {
      ...current, previousTreeSize, ok: true, mode: previous ? 'consistent-growth' : 'initial-pin',
      consistencyVerified: previous ? true : null, tilesFetched: tileFetcher.tilesFetched,
      stateUpdated: true, errors: [],
    };
  }
}

export function formatLogVerifyResult(
  result: LogVerifyResult,
  noColor?: boolean,
): string {
  const s = createStyler(noColor);
  const lines: string[] = [];

  lines.push(
    `${s.bold('wireseal-verify log-verify')}  ${result.ok ? s.passBadge('CONSISTENT') : s.failBadge('FAILED')}`,
  );
  lines.push(formatDivider(s));
  lines.push(formatKvLine(s, 'Origin', result.origin ?? s.dim('unknown')));
  lines.push(formatKvLine(s, 'Checkpoint Key', result.keyName ?? s.dim('unknown')));
  lines.push(
    formatKvLine(
      s,
      'Checkpoint Sig',
      result.checkpointSignatureValid ? s.emerald('VALID (Ed25519)') : s.red('INVALID'),
    ),
  );
  lines.push(
    formatKvLine(
      s,
      'Tree Size',
      result.previousTreeSize !== null
        ? `${result.previousTreeSize} → ${s.bold(String(result.currentTreeSize ?? '?'))}`
        : `${s.bold(String(result.currentTreeSize ?? '?'))} (initial pin)`,
    ),
  );
  lines.push(
    formatKvLine(
      s,
      'Root Hash',
      s.dim(result.currentRootHashBase64 ?? 'n/a'),
    ),
  );

  const consistencyLabel =
    result.mode === 'initial-pin'
      ? s.emerald('PINNED (first observation)')
      : result.mode === 'unchanged'
        ? s.emerald('MATCHED (no new leaves)')
        : result.consistencyVerified === true
          ? s.emerald(`VERIFIED (${result.tilesFetched} C2SP tile(s))`)
          : s.red('FAILED');

  lines.push(formatKvLine(s, 'Append-Only Proof', consistencyLabel));
  lines.push(formatKvLine(s, 'State File', s.dim(result.stateFile)));

  if (result.errors.length > 0) {
    lines.push(formatDivider(s));
    for (const err of result.errors) {
      lines.push(`  ${s.red('✖')} ${err}`);
    }
  }

  return lines.join('\n');
}
