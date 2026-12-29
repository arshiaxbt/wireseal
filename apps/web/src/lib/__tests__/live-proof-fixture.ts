// SPDX-License-Identifier: AGPL-3.0-only
import { generateReceiptId } from '@wireseal/shared/crypto/receipt';
import type { QuotaSource, WiresealReceipt } from '@wireseal/shared/headers';

// Structurally complete transport fixture. Cryptographic tests use actual key pairs.
export function liveProofReceipt(modelRequested: string, upstreamProvider: string, quotaSource: QuotaSource = 'byok'): WiresealReceipt {
  return {
    version: '1', receiptId: generateReceiptId(), issuedAt: new Date().toISOString(), keyId: 'fixture',
    modelRequested, modelServed: modelRequested.replace(/:zdr$/, ''), upstreamProvider, upstreamRequestId: null,
    proofTier: 'T1-Audited', quotaSource, stream: false, signature: 'a'.repeat(86),
    requestSha256: '0'.repeat(64), responseSha256: '1'.repeat(64), latencyMs: 120,
    ttftMs: 10, promptTokens: 1, completionTokens: 1,
    ...(modelRequested.endsWith(':zdr') ? { privacyPolicy: 'zdr', zdrEnforced: true } : {}),
  };
}
