// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs/promises';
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

const LocalCheckpointStateSchema = z.object({
  origin: z.string().min(1),
  treeSize: z.number().int().nonnegative(),
  rootHashBase64: z.string().min(1),
  note: z.string().min(1),
  verifiedAt: z.string().min(1),
  apiBaseUrl: z.string().min(1),
});

export type LocalCheckpointState = z.infer<typeof LocalCheckpointStateSchema>;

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

async function writeLocalState(stateFile: string, state: LocalCheckpointState): Promise<void> {
  await fs.mkdir(path.dirname(stateFile), { recursive: true });
  await fs.writeFile(stateFile, `${JSON.stringify(state, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export async function runLogVerification(options: LogVerifyOptions = {}): Promise<LogVerifyResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const apiBase = normalizeApiBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const stateFile = options.stateFile ?? DEFAULT_STATE_FILE;
  const errors: string[] = [];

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
  const previous = await readLocalState(stateFile);

  if (!previous) {
    await writeLocalState(stateFile, {
      origin: verifiedOrigin,
      treeSize: verifiedTreeSize,
      rootHashBase64: currentRootHashBase64,
      note: noteText,
      verifiedAt: new Date().toISOString(),
      apiBaseUrl: apiBase,
    });
    return {
      ok: true,
      mode: 'initial-pin',
      origin: verifiedOrigin,
      keyName: verifiedKeyName,
      previousTreeSize: null,
      currentTreeSize: verifiedTreeSize,
      currentRootHashBase64,
      checkpointSignatureValid: true,
      consistencyVerified: null,
      tilesFetched: 0,
      stateFile,
      stateUpdated: true,
      errors: [],
    };
  }

  if (previous.origin !== verifiedOrigin) {
    errors.push(
      `Checkpoint origin mismatch: pinned "${previous.origin}", remote "${verifiedOrigin}"`,
    );
  }

  if (verifiedTreeSize < previous.treeSize) {
    errors.push(
      `History rollback detected: treeSize shrank from ${previous.treeSize} to ${verifiedTreeSize}`,
    );
  }

  if (errors.length > 0) {
    return {
      ok: false,
      mode: 'failed',
      origin: verifiedOrigin,
      keyName: verifiedKeyName,
      previousTreeSize: previous.treeSize,
      currentTreeSize: verifiedTreeSize,
      currentRootHashBase64,
      checkpointSignatureValid: true,
      consistencyVerified: false,
      tilesFetched: 0,
      stateFile,
      stateUpdated: false,
      errors,
    };
  }

  const prevRootBytes = base64ToBytes(previous.rootHashBase64);

  if (verifiedTreeSize === previous.treeSize) {
    const rootsMatch = constantTimeEqual(prevRootBytes, verifiedRoot);
    if (!rootsMatch) {
      return {
        ok: false,
        mode: 'failed',
        origin: verifiedOrigin,
        keyName: verifiedKeyName,
        previousTreeSize: previous.treeSize,
        currentTreeSize: verifiedTreeSize,
        currentRootHashBase64,
        checkpointSignatureValid: true,
        consistencyVerified: false,
        tilesFetched: 0,
        stateFile,
        stateUpdated: false,
        errors: [
          `Split-view / root hash tampering detected at treeSize ${verifiedTreeSize}`,
        ],
      };
    }

    return {
      ok: true,
      mode: 'unchanged',
      origin: verifiedOrigin,
      keyName: verifiedKeyName,
      previousTreeSize: previous.treeSize,
      currentTreeSize: verifiedTreeSize,
      currentRootHashBase64,
      checkpointSignatureValid: true,
      consistencyVerified: true,
      tilesFetched: 0,
      stateFile,
      stateUpdated: false,
      errors: [],
    };
  }

  // verifiedTreeSize > previous.treeSize: fetch C2SP tiles & verify append-only consistency
  const tileFetcher = new TileFetcher(apiBase, fetchFn);
  let consistencyOk = false;
  try {
    const proof = await tileFetcher.buildConsistencyProof(
      previous.treeSize,
      verifiedTreeSize,
    );
    consistencyOk = await verifyConsistencyProof(
      previous.treeSize,
      verifiedTreeSize,
      prevRootBytes,
      verifiedRoot,
      proof,
    );
    if (!consistencyOk) {
      errors.push(
        `C2SP consistency proof failed from treeSize ${previous.treeSize} -> ${verifiedTreeSize} (possible history deletion or rewrite)`,
      );
    }
  } catch (err) {
    errors.push(
      `Failed to verify C2SP consistency proof: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!consistencyOk || errors.length > 0) {
    return {
      ok: false,
      mode: 'failed',
      origin: verifiedOrigin,
      keyName: verifiedKeyName,
      previousTreeSize: previous.treeSize,
      currentTreeSize: verifiedTreeSize,
      currentRootHashBase64,
      checkpointSignatureValid: true,
      consistencyVerified: false,
      tilesFetched: tileFetcher.tilesFetched,
      stateFile,
      stateUpdated: false,
      errors,
    };
  }

  await writeLocalState(stateFile, {
    origin: verifiedOrigin,
    treeSize: verifiedTreeSize,
    rootHashBase64: currentRootHashBase64,
    note: noteText,
    verifiedAt: new Date().toISOString(),
    apiBaseUrl: apiBase,
  });

  return {
    ok: true,
    mode: 'consistent-growth',
    origin: verifiedOrigin,
    keyName: verifiedKeyName,
    previousTreeSize: previous.treeSize,
    currentTreeSize: verifiedTreeSize,
    currentRootHashBase64,
    checkpointSignatureValid: true,
    consistencyVerified: true,
    tilesFetched: tileFetcher.tilesFetched,
    stateFile,
    stateUpdated: true,
    errors: [],
  };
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
