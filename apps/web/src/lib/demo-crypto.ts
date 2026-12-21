import {
  buildJwks,
  bytesToBase64,
  canonicalReceiptPayload,
  computeMerkleRoot,
  exportPublicJwk,
  generateEd25519KeyPair,
  hashLeaf,
  importPrivateKeyFromPkcs8Base64,
  sha256Hex,
  signCheckpoint,
  signReceipt,
  type Ed25519PublicJwk,
  type ProofTier,
  type QuotaSource,
  type SignedMerkleCheckpoint,
  type WiresealJwks,
  type WiresealReceipt,
} from '@wireseal/shared';

interface SigningContext {
  readonly keyId: string;
  readonly privateKey: CryptoKey;
  readonly publicKey: CryptoKey;
  readonly publicJwk: Ed25519PublicJwk;
  readonly jwks: WiresealJwks;
  readonly mode: 'configured' | 'ephemeral-demo';
}

declare global {
  // Persist the ephemeral dev/demo Ed25519 keypair across Next.js route invocations in the same process
  var __wiresealSigningContextPromise: Promise<SigningContext> | undefined;
  var __wiresealDemoReceipts: Map<string, WiresealReceipt> | undefined;
}

const DEFAULT_KEY_ID = 'wireseal-v1';

function normalizePrivateKeyPemOrBase64(raw: string): string {
  return raw
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, '')
    .replace(/-----END [A-Z0-9 ]+-----/g, '')
    .replace(/\s+/g, '')
    .trim();
}

async function initSigningContext(): Promise<SigningContext> {
  const configuredPriv = process.env.WIRESEAL_ED25519_PRIVATE_KEY?.trim();
  const keyId = process.env.WIRESEAL_ED25519_KEY_ID?.trim() || DEFAULT_KEY_ID;

  if (configuredPriv) {
    try {
      const normalizedPriv = normalizePrivateKeyPemOrBase64(configuredPriv);
      const privateKey = await importPrivateKeyFromPkcs8Base64(normalizedPriv, true);
      const jwkPrivate = await globalThis.crypto.subtle.exportKey('jwk', privateKey);
      const publicKey = await globalThis.crypto.subtle.importKey(
        'jwk',
        { kty: 'OKP', crv: 'Ed25519', x: jwkPrivate.x, ext: true },
        { name: 'Ed25519' },
        true,
        ['verify'],
      );
      const publicJwk = await exportPublicJwk(publicKey, keyId);
      return {
        keyId,
        privateKey,
        publicKey,
        publicJwk,
        jwks: buildJwks([publicJwk]),
        mode: 'configured',
      };
    } catch {
      // Fall through cleanly to ephemeral Ed25519 keypair for preview/offline mode
    }
  }

  const pair = await generateEd25519KeyPair(true);
  const publicJwk = await exportPublicJwk(pair.publicKey, keyId);
  return {
    keyId,
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    publicJwk,
    jwks: buildJwks([publicJwk]),
    mode: 'ephemeral-demo',
  };
}

export function getSigningContext(): Promise<SigningContext> {
  if (!globalThis.__wiresealSigningContextPromise) {
    globalThis.__wiresealSigningContextPromise = initSigningContext();
  }
  return globalThis.__wiresealSigningContextPromise;
}

export function getDemoReceiptStore(): Map<string, WiresealReceipt> {
  if (!globalThis.__wiresealDemoReceipts) {
    globalThis.__wiresealDemoReceipts = new Map<string, WiresealReceipt>();
  }
  return globalThis.__wiresealDemoReceipts;
}

export interface CreateSignedReceiptParams {
  readonly receiptId: string;
  readonly issuedAt: string;
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly upstreamProvider: string;
  readonly upstreamRequestId: string | null;
  readonly proofTier: ProofTier;
  readonly quotaSource: QuotaSource;
  readonly stream: boolean;
  readonly requestText: string;
  readonly responseText: string;
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly ttftMs: number | null;
  readonly latencyMs: number | null;
  readonly merkleIndex?: number;
}

export async function createSignedReceipt(
  params: CreateSignedReceiptParams,
): Promise<WiresealReceipt> {
  const ctx = await getSigningContext();
  const [requestSha256, responseSha256] = await Promise.all([
    sha256Hex(params.requestText),
    sha256Hex(params.responseText),
  ]);

  const signed = await signReceipt(
    {
      version: '1',
      receiptId: params.receiptId,
      issuedAt: params.issuedAt,
      keyId: ctx.keyId,
      modelRequested: params.modelRequested,
      modelServed: params.modelServed,
      upstreamProvider: params.upstreamProvider,
      upstreamRequestId: params.upstreamRequestId,
      proofTier: params.proofTier,
      quotaSource: params.quotaSource,
      stream: params.stream,
      requestSha256,
      responseSha256,
      promptTokens: params.promptTokens,
      completionTokens: params.completionTokens,
      ttftMs: params.ttftMs,
      latencyMs: params.latencyMs,
    },
    ctx.privateKey,
  );

  const { signature: _sig, merkleIndex: _idx, merkleRoot: _root, ...corePayload } = signed;
  const leafHash = await hashLeaf(canonicalReceiptPayload(corePayload));
  const rootBytes = await computeMerkleRoot([leafHash]);
  const fullReceipt: WiresealReceipt = {
    ...signed,
    merkleIndex: params.merkleIndex ?? 84912,
    merkleRoot: bytesToBase64(rootBytes),
  };

  getDemoReceiptStore().set(fullReceipt.receiptId, fullReceipt);
  return fullReceipt;
}

export async function buildSignedDemoCheckpoint(
  receipts: readonly WiresealReceipt[],
): Promise<SignedMerkleCheckpoint> {
  const ctx = await getSigningContext();
  const leafHashes = await Promise.all(
    receipts.map((receipt) => {
      const { signature: _sig, merkleIndex: _idx, merkleRoot: _root, ...core } = receipt;
      return hashLeaf(canonicalReceiptPayload(core));
    }),
  );
  const root = await computeMerkleRoot(leafHashes);
  return signCheckpoint(
    {
      origin: 'wireseal.dev/transparency/v1',
      treeSize: Math.max(84912, receipts.length),
      rootHash: root,
    },
    ctx.privateKey,
    ctx.keyId,
  );
}
