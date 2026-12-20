import { z } from 'zod';
import {
  base64ToBytes,
  bytesToBase64,
  canonicalReceiptPayload,
  hashLeaf,
  hexToBytes,
  MERKLE_HASH_BYTES,
  verifyCheckpoint,
  verifyInclusionProof,
  verifyReceipt,
  WiresealReceiptSchema,
  type WiresealReceipt,
} from '@wireseal/shared';
import {
  DEFAULT_API_BASE_URL,
  fetchJwks,
  normalizeApiBaseUrl,
  resolvePublicKeys,
  type FetchLike,
} from '../lib/http.js';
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
  readonly fetchFn?: FetchLike;
}

export interface ReceiptVerificationResult {
  readonly ok: boolean;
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
  readonly receipt: WiresealReceipt | null;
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

  const receiptUrl = `${apiBase}/v1/receipts/${encodeURIComponent(receiptId)}`;
  const [receiptRes, jwks] = await Promise.all([
    fetchFn(receiptUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    }),
    fetchJwks(apiBase, fetchFn),
  ]);

  if (!receiptRes.ok) {
    return {
      ok: false,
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

  const rawJson: unknown = await receiptRes.json();

  let receipt: WiresealReceipt;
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

  const matchingJwk = jwks.keys.find((k) => k.kid === receipt.keyId);
  const resolvedKeys = await resolvePublicKeys(jwks, receipt.keyId);

  let signatureValid = false;
  if (!matchingJwk) {
    errors.push(`Signing key "${receipt.keyId}" not found in JWKS`);
  } else {
    const keyEntry = resolvedKeys.find((k) => k.kid === receipt.keyId);
    if (keyEntry) {
      signatureValid = await verifyReceipt(receipt, keyEntry.key);
    }
    if (!signatureValid) {
      errors.push('Ed25519 receipt signature verification failed (possible tampering)');
    }
  }

  const silentFallbackDetected = receipt.modelRequested !== receipt.modelServed;

  let merkleChecked = false;
  let checkpointValid: boolean | null = null;
  let inclusionValid: boolean | null = null;
  let verifiedRootBytes: Uint8Array<ArrayBuffer> | null = null;
  let verifiedTreeSize: number | null = merkleProof?.treeSize ?? null;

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
      const expectedRoot =
        verifiedRootBytes ??
        (merkleProof.rootHash
          ? decodeHash32(merkleProof.rootHash)
          : receipt.merkleRoot
            ? decodeHash32(receipt.merkleRoot)
            : null);

      if (!expectedRoot) {
        inclusionValid = false;
        errors.push('Merkle inclusion proof present, but no root hash or checkpoint available');
      } else {
        let leafHash: Uint8Array<ArrayBuffer>;
        if (merkleProof.leafHash) {
          leafHash = decodeHash32(merkleProof.leafHash);
        } else {
          const {
            signature: _sig,
            merkleIndex: _idx,
            merkleRoot: _root,
            ...corePayload
          } = receipt;
          leafHash = await hashLeaf(canonicalReceiptPayload(corePayload));
        }

        const proofHashes = merkleProof.hashes.map(decodeHash32);
        const treeSize = verifiedTreeSize ?? merkleProof.treeSize;
        inclusionValid = await verifyInclusionProof(
          leafHash,
          merkleProof.index,
          treeSize,
          proofHashes,
          expectedRoot,
        );

        if (!inclusionValid) {
          errors.push('C2SP Merkle inclusion proof verification failed (possible tampering)');
        }
        if (!verifiedRootBytes) {
          verifiedRootBytes = expectedRoot;
        }
      }
    } catch (err) {
      inclusionValid = false;
      errors.push(
        `Merkle proof decoding error: ${err instanceof Error ? err.message : String(err)}`,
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
    lines.push(formatKvLine(s, 'Upstream Request ID', r.upstreamRequestId ?? s.dim('n/a')));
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
