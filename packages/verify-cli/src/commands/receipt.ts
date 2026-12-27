// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import {
  base64ToBytes,
  bytesToBase64,
  canonicalReceiptPayload,
  constantTimeEqual,
  hashLeaf,
  hexToBytes,
  isValidReceiptModelMatch,
  MERKLE_HASH_BYTES,
  verifyCheckpoint,
  verifyInclusionProof,
  verifyReceipt,
  WiresealReceiptSchema,
} from '@wireseal/shared';
import type { WiresealVerifiedReceipt } from '../lib/public-types.js';
import {
  DEFAULT_API_BASE_URL,
  fetchJwks,
  normalizeApiBaseUrl,
  resolvePublicKeys,
  type FetchLike,
} from '../lib/http.js';
import { TileFetcher } from '../lib/merkle-tiles.js';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';

const MerkleProofObjectSchema = z.object({
  index: z.number().int().nonnegative(),
  treeSize: z.number().int().positive(),
  hashes: z.array(z.string().min(1)),
  leafHash: z.string().min(1).optional(),
  rootHash: z.string().min(1).optional(),
});

const CheckpointPayloadSchema = z.union([
  z.string().min(1),
  z.object({
    note: z.string().min(1),
    origin: z.string().optional(),
    treeSize: z.number().int().nonnegative().optional(),
    rootHashBase64: z.string().optional(),
  }),
]);

const WrappedReceiptResponseSchema = z.object({
  receipt: WiresealReceiptSchema,
  merkleProof: MerkleProofObjectSchema.nullable().optional(),
  checkpoint: CheckpointPayloadSchema.nullable().optional(),
});

export interface ReceiptCommandOptions {
  readonly receiptId: string;
  readonly apiBaseUrl?: string;
  readonly json?: boolean;
  readonly noColor?: boolean;
  readonly signal?: AbortSignal;
  readonly fetchFn?: FetchLike;
}

export interface ReceiptVerificationResult {
  readonly ok: boolean;
  readonly receiptLookupStatus?: number;
  readonly receiptId: string;
  readonly signatureValid: boolean;
  readonly keyId: string | null;
  readonly silentFallbackDetected: boolean;
  readonly merkle: {
    readonly checked: boolean;
    readonly inclusionValid: boolean | null;
    readonly checkpointValid: boolean | null;
    readonly index: number | null;
    readonly treeSize: number | null;
    readonly rootHashBase64: string | null;
  };
  readonly receipt: WiresealVerifiedReceipt | null;
  readonly errors: readonly string[];
}

function decodeHash32(encoded: string): Uint8Array<ArrayBuffer> {
  const trimmed = encoded.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return hexToBytes(trimmed);
  }
  const decoded = base64ToBytes(trimmed);
  if (decoded.byteLength !== MERKLE_HASH_BYTES) {
    throw new Error(`Expected 32-byte hash, got ${decoded.byteLength} bytes`);
  }
  return decoded;
}

async function fetchCheckpointNote(
  apiBase: string,
  fetchFn: FetchLike,
  signal?: AbortSignal,
): Promise<string | null> {
  try {
    const cpUrl = `${apiBase}/v1/transparency/checkpoint`;
    const cpRes = await fetchFn(cpUrl, {
      method: 'GET',
      headers: { Accept: 'text/plain, application/json' },
      ...(signal ? { signal } : {}),
    });
    if (!cpRes.ok) {
      return null;
    }
    const contentType = cpRes.headers.get('content-type') ?? '';
    const bodyText = await cpRes.text();
    if (contentType.includes('application/json') || bodyText.trimStart().startsWith('{')) {
      const parsedCp = z.object({ note: z.string().min(1) }).safeParse(JSON.parse(bodyText));
      if (parsedCp.success) {
        return parsedCp.data.note;
      }
    } else if (bodyText.trim().length > 0) {
      return bodyText;
    }
  } catch (err) {
    if (
      signal?.aborted ||
      (err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError')
    ) {
      throw err;
    }
    // Fall through to fail-closed caller check
  }
  return null;
}

export async function runReceiptVerification(
  options: ReceiptCommandOptions,
): Promise<ReceiptVerificationResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const apiBase = normalizeApiBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const receiptId = options.receiptId.trim();
  const errors: string[] = [];

  if (!receiptId) {
    return {
      ok: false,
      receiptId: '',
      signatureValid: false,
      keyId: null,
      silentFallbackDetected: false,
      merkle: {
        checked: false,
        inclusionValid: null,
        checkpointValid: null,
        index: null,
        treeSize: null,
        rootHashBase64: null,
      },
      receipt: null,
      errors: ['Missing receipt ID'],
    };
  }

  if (options.signal?.aborted) {
    throw Object.assign(new Error('Receipt verification aborted'), { name: 'AbortError' });
  }

  const receiptUrl = `${apiBase}/v1/receipts/${encodeURIComponent(receiptId)}`;
  // Resolve the lookup first. A JWKS failure must never obscure a receipt
  // status or cause an extra key download on each persistence retry.
  const receiptRes = await fetchFn(receiptUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    ...(options.signal ? { signal: options.signal } : {}),
  });

  if (!receiptRes.ok) {
    return {
      ok: false,
      receiptLookupStatus: receiptRes.status,
      receiptId,
      signatureValid: false,
      keyId: null,
      silentFallbackDetected: false,
      merkle: {
        checked: false,
        inclusionValid: null,
        checkpointValid: null,
        index: null,
        treeSize: null,
        rootHashBase64: null,
      },
      receipt: null,
      errors: [`Failed to fetch receipt ${receiptId}: HTTP ${receiptRes.status}`],
    };
  }

  const rawJson: unknown = await receiptRes.json().catch((err) => {
    if (options.signal?.aborted || err?.name === 'AbortError') throw err;
    return null;
  });

  let receipt: z.infer<typeof WiresealReceiptSchema>;
  let merkleProof: z.infer<typeof MerkleProofObjectSchema> | null = null;
  let checkpointNote: string | null = null;

  const wrappedParsed = WrappedReceiptResponseSchema.safeParse(rawJson);
  if (wrappedParsed.success) {
    receipt = wrappedParsed.data.receipt;
    merkleProof = wrappedParsed.data.merkleProof ?? null;
    const cp = wrappedParsed.data.checkpoint;
    if (typeof cp === 'string') {
      checkpointNote = cp;
    } else if (cp && typeof cp === 'object') {
      checkpointNote = cp.note;
    }
  } else {
    const bareParsed = WiresealReceiptSchema.safeParse(rawJson);
    if (!bareParsed.success) {
      return {
        ok: false,
        receiptLookupStatus: receiptRes.status,
        receiptId,
        signatureValid: false,
        keyId: null,
        silentFallbackDetected: false,
        merkle: {
          checked: false,
          inclusionValid: null,
          checkpointValid: null,
          index: null,
          treeSize: null,
          rootHashBase64: null,
        },
        receipt: null,
        errors: [`Invalid receipt payload: ${bareParsed.error.message}`],
      };
    }
    receipt = bareParsed.data;
  }

  if (receipt.receiptId !== receiptId) {
    errors.push(
      `Receipt ID mismatch: requested "${receiptId}", received "${receipt.receiptId}"`,
    );
  }

  const jwks = await fetchJwks(apiBase, fetchFn, options.signal).catch((err) => {
    if (options.signal?.aborted || err?.name === 'AbortError') throw err;
    errors.push(err instanceof Error ? err.message : 'Failed to load JWKS');
    return { keys: [] };
  });
  const resolvedKeys = await resolvePublicKeys(jwks, receipt.keyId);
  const signingKeys = resolvedKeys.filter((k) => k.kid === receipt.keyId);

  let signatureValid = false;
  if (!signingKeys.length) {
    errors.push(`Signing key "${receipt.keyId}" not found or unusable in JWKS`);
  } else {
    for (const keyEntry of signingKeys) {
      signatureValid = await verifyReceipt(receipt, keyEntry.key);
      if (signatureValid) break;
    }
    if (!signatureValid) {
      errors.push('Ed25519 receipt signature verification failed (possible tampering)');
    }
  }

  const modelMatch = isValidReceiptModelMatch(receipt);
  const silentFallbackDetected = !modelMatch.ok;

  let merkleChecked = false;
  let checkpointValid: boolean | null = null;
  let inclusionValid: boolean | null = null;
  let verifiedRootBytes: Uint8Array<ArrayBuffer> | null = null;
  let verifiedTreeSize: number | null = merkleProof?.treeSize ?? null;

  const hasLiveMerkleIndex = merkleProof === null && typeof receipt.merkleIndex === 'number';

  // Fetch the Ed25519-signed C2SP checkpoint whenever an inline Merkle proof lacks one OR
  // a live Gateway receipt carries `merkleIndex` without an inline proof envelope.
  if ((merkleProof !== null || hasLiveMerkleIndex) && checkpointNote === null) {
    checkpointNote = await fetchCheckpointNote(apiBase, fetchFn, options.signal);
  }

  if (checkpointNote !== null) {
    merkleChecked = true;
    checkpointValid = false;
    for (const candidate of resolvedKeys) {
      const cpResult = await verifyCheckpoint(checkpointNote, candidate.key);
      if (cpResult.valid && cpResult.rootHash && cpResult.treeSize !== undefined) {
        checkpointValid = true;
        verifiedRootBytes = cpResult.rootHash;
        verifiedTreeSize = cpResult.treeSize;
        break;
      }
    }
    if (!checkpointValid) {
      errors.push('C2SP Merkle checkpoint signature verification failed');
    }
  }

  if (merkleProof !== null) {
    merkleChecked = true;
    try {
      if (!verifiedRootBytes || checkpointValid !== true) {
        checkpointValid = false;
        inclusionValid = false;
        errors.push(
          'Merkle inclusion proof requires a valid Ed25519-signed C2SP checkpoint (unsigned rootHash rejected)',
        );
      } else {
        if (merkleProof.treeSize !== verifiedTreeSize) {
          inclusionValid = false;
          errors.push('Merkle proof treeSize does not match signed C2SP checkpoint size');
        }
        if (receipt.merkleIndex != null && receipt.merkleIndex !== merkleProof.index) {
          inclusionValid = false;
          errors.push('Merkle proof index does not match receipt merkleIndex');
        }
        if (merkleProof.rootHash) {
          const proofRootBytes = decodeHash32(merkleProof.rootHash);
          if (!constantTimeEqual(proofRootBytes, verifiedRootBytes)) {
            inclusionValid = false;
            errors.push('Merkle proof rootHash does not match signed C2SP checkpoint root');
          }
        }
        if (receipt.merkleRoot) {
          const receiptRootBytes = decodeHash32(receipt.merkleRoot);
          if (!constantTimeEqual(receiptRootBytes, verifiedRootBytes)) {
            inclusionValid = false;
            errors.push('Receipt merkleRoot does not match signed C2SP checkpoint root');
          }
        }

        const {
          signature: _sig,
          merkleIndex: _idx,
          merkleRoot: _root,
          ...corePayload
        } = receipt;
        const expectedLeafHash = await hashLeaf(canonicalReceiptPayload(corePayload));

        if (merkleProof.leafHash) {
          const providedLeafHash = decodeHash32(merkleProof.leafHash);
          if (!constantTimeEqual(providedLeafHash, expectedLeafHash)) {
            inclusionValid = false;
            errors.push(
              'Merkle proof leafHash does not match verified receipt payload (possible leaf substitution)',
            );
          }
        }

        if (inclusionValid !== false) {
          const proofHashes = merkleProof.hashes.map(decodeHash32);
          const treeSize = verifiedTreeSize ?? merkleProof.treeSize;
          inclusionValid = await verifyInclusionProof(
            expectedLeafHash,
            merkleProof.index,
            treeSize,
            proofHashes,
            verifiedRootBytes,
          );

          if (!inclusionValid) {
            errors.push('C2SP Merkle inclusion proof verification failed (possible tampering)');
          }
        }
      }
    } catch (err) {
      inclusionValid = false;
      errors.push(
        `Merkle proof decoding error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  } else if (hasLiveMerkleIndex && typeof receipt.merkleIndex === 'number') {
    merkleChecked = true;
    try {
      if (!verifiedRootBytes || checkpointValid !== true || verifiedTreeSize === null) {
        checkpointValid = false;
        inclusionValid = false;
        if (checkpointNote === null) {
          errors.push(
            'Failed to fetch signed C2SP checkpoint from /v1/transparency/checkpoint for merklized receipt',
          );
        }
      } else if (receipt.merkleIndex < 0 || receipt.merkleIndex >= verifiedTreeSize) {
        inclusionValid = false;
        errors.push(
          `Receipt merkleIndex #${receipt.merkleIndex} is out of bounds for checkpoint tree size (${verifiedTreeSize})`,
        );
      } else {
        const {
          signature: _sig,
          merkleIndex: _idx,
          merkleRoot: _root,
          ...corePayload
        } = receipt;
        const expectedLeafHash = await hashLeaf(canonicalReceiptPayload(corePayload));
        const tileFetcher = new TileFetcher(apiBase, fetchFn, options.signal);
        const proofHashes = await tileFetcher.buildInclusionProof(
          receipt.merkleIndex,
          verifiedTreeSize,
        );
        inclusionValid = await verifyInclusionProof(
          expectedLeafHash,
          receipt.merkleIndex,
          verifiedTreeSize,
          proofHashes,
          verifiedRootBytes,
        );
        if (!inclusionValid) {
          errors.push('C2SP Merkle tile inclusion proof verification failed (possible tampering)');
        }
      }
    } catch (err) {
      if (
        options.signal?.aborted ||
        (err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError')
      ) {
        throw err;
      }
      inclusionValid = false;
      errors.push(
        `C2SP Merkle tile verification error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const ok =
    errors.length === 0 &&
    signatureValid &&
    (checkpointValid === null || checkpointValid) &&
    (inclusionValid === null || inclusionValid);

  return {
    ok,
    receiptId: receipt.receiptId,
    receiptLookupStatus: receiptRes.status,
    signatureValid,
    keyId: receipt.keyId,
    silentFallbackDetected,
    merkle: {
      checked: merkleChecked,
      inclusionValid,
      checkpointValid,
      index: merkleProof?.index ?? receipt.merkleIndex ?? null,
      treeSize: verifiedTreeSize,
      rootHashBase64: verifiedRootBytes
        ? bytesToBase64(verifiedRootBytes)
        : (receipt.merkleRoot ?? null),
    },
    receipt,
    errors,
  };
}

export function formatReceiptResult(
  result: ReceiptVerificationResult,
  noColor?: boolean,
): string {
  const s = createStyler(noColor);
  const lines: string[] = [];

  lines.push(
    `${s.bold('wireseal-verify receipt')}  ${result.ok ? s.passBadge('VERIFIED') : s.failBadge('FAILED')}`,
  );
  lines.push(formatDivider(s));

  if (result.receipt) {
    const r = result.receipt;
    lines.push(formatKvLine(s, 'Receipt ID', s.bold(r.receiptId)));
    lines.push(formatKvLine(s, 'Issued At', r.issuedAt));
    lines.push(formatKvLine(s, 'Signing Key', r.keyId));
    lines.push(
      formatKvLine(
        s,
        'Ed25519 Signature',
        result.signatureValid ? s.emerald('VALID (offline WebCrypto)') : s.red('INVALID'),
      ),
    );
    lines.push(formatKvLine(s, 'Model Requested', r.modelRequested));
    lines.push(
      formatKvLine(
        s,
        'Model Served',
        result.silentFallbackDetected
          ? s.amber(`${r.modelServed} (differs from requested)`)
          : s.emerald(r.modelServed),
      ),
    );
    lines.push(formatKvLine(s, 'Upstream Provider', r.upstreamProvider));
    if (r.upstreamOrigin) {
      lines.push(formatKvLine(s, 'Upstream Origin', r.upstreamOrigin));
    }
    if (r.upstreamModelReturned) {
      lines.push(
        formatKvLine(
          s,
          'Upstream Model',
          r.silentSwapDetected
            ? s.red(`${r.upstreamModelReturned} (SWAP DETECTED; requested ${r.upstreamModelRequested ?? r.modelServed})`)
            : r.upstreamModelReturned,
        ),
      );
    }
    lines.push(formatKvLine(s, 'Upstream Request ID', r.upstreamRequestId ?? s.dim('n/a')));
    if (r.toolCallSafety) {
      lines.push(
        formatKvLine(
          s,
          'Tool Call Safety',
          r.toolCallSafety === 'blocked-undeclared' || r.toolCallSafety === 'malformed-json'
            ? s.red(r.toolCallSafety)
            : s.emerald(r.toolCallSafety),
        ),
      );
    }
    if (r.zdrEnforced !== undefined) {
      lines.push(
        formatKvLine(
          s,
          'ZDR Enforced',
          r.zdrEnforced ? s.emerald('YES') : s.dim('no'),
        ),
      );
    }
    if (r.privacyPolicy) {
      lines.push(
        formatKvLine(
          s,
          'Privacy Policy',
          r.privacyPolicy === 'zdr' ? s.emerald(r.privacyPolicy) : s.amber(r.privacyPolicy),
        ),
      );
    }
    lines.push(formatKvLine(s, 'Proof Tier', `${r.proofTier} (${r.quotaSource})`));
    lines.push(formatKvLine(s, 'Request SHA-256', s.dim(r.requestSha256)));
    lines.push(formatKvLine(s, 'Response SHA-256', s.dim(r.responseSha256)));

    if (result.merkle.checked) {
      const incStatus =
        result.merkle.inclusionValid === true
          ? s.emerald(
              `VALID (index ${result.merkle.index ?? '?'} / tree ${result.merkle.treeSize ?? '?'})`,
            )
          : result.merkle.inclusionValid === false
            ? s.red('INVALID')
            : s.dim('not provided');
      lines.push(formatKvLine(s, 'Merkle Inclusion', incStatus));
      if (result.merkle.checkpointValid !== null) {
        lines.push(
          formatKvLine(
            s,
            'C2SP Checkpoint',
            result.merkle.checkpointValid ? s.emerald('VALID') : s.red('INVALID'),
          ),
        );
      }
    } else {
      lines.push(formatKvLine(s, 'Merkle Inclusion', s.dim('not attached to receipt')));
    }
  }

  if (result.errors.length > 0) {
    lines.push(formatDivider(s));
    for (const err of result.errors) {
      lines.push(`  ${s.red('✖')} ${err}`);
    }
  }

  lines.push(formatDivider(s));
  lines.push(
    s.dim(
      'Honest scope: Ed25519 proves Wireseal non-repudiation (signed claim), not independent upstream GPU execution.',
    ),
  );
  return lines.join('\n');
}

const RECEIPT_RETRY_DELAYS_MS = [250, 500, 1000] as const;

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      Object.assign(new Error('Receipt verification aborted'), { name: 'AbortError' }),
    );
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(Object.assign(new Error('Receipt verification aborted'), { name: 'AbortError' }));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Retries receipt verification on transient HTTP 404 races when Gateway D1 persistence
 * completes asynchronously via `ctx.waitUntil` milliseconds after returning the response.
 */
export async function runReceiptVerificationWithRetry(
  options: ReceiptCommandOptions & { readonly retryDelaysMs?: readonly number[] },
): Promise<ReceiptVerificationResult> {
  const delays = options.retryDelaysMs ?? RECEIPT_RETRY_DELAYS_MS;
  let lastResult = await runReceiptVerification(options);
  for (let attempt = 0; attempt < delays.length; attempt++) {
    if (options.signal?.aborted) {
      throw Object.assign(new Error('Receipt verification aborted'), { name: 'AbortError' });
    }
    if (lastResult.receiptLookupStatus !== 404) {
      return lastResult;
    }
    const waitMs = delays[attempt] ?? 500;
    await sleepWithAbort(waitMs, options.signal);
    lastResult = await runReceiptVerification(options);
  }
  return lastResult;
}
