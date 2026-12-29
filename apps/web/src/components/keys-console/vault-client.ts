// SPDX-License-Identifier: AGPL-3.0-only
import { fetchBoundedText } from '@wireseal/shared/bounded-fetch';
import type { UpstreamProviderId } from '@wireseal/shared/models';

interface VaultSave {
  provider: UpstreamProviderId;
  keyLabel: string;
  apiKey: string;
  createOnly: boolean;
  complianceAccepted: boolean;
}

export async function saveVaultCredential(input: VaultSave, authHeaders?: HeadersInit, signal?: AbortSignal) {
  const headers = new Headers(authHeaders);
  headers.set('Content-Type', 'application/json');
  const { response, rawResponseBody } = await fetchBoundedText(fetch, '/api/credentials', {
    method: 'POST', headers, signal, body: JSON.stringify(input),
  }, { timeoutMs: 20_000, maxBytes: 16_384, readErrorBody: true });

  let data: {
    saved?: boolean;
    credential?: { provider?: string; keyLabel?: string };
    error?: unknown;
  } | null = null;
  try {
    data = JSON.parse(rawResponseBody);
  } catch {
    // An empty or malformed reply cannot confirm a write.
  }
  const expectedLabel = input.keyLabel.trim().toLowerCase().replace(/\s+/g, '-');
  const saved = response.ok && data?.saved === true &&
    data.credential?.provider === input.provider && data.credential.keyLabel === expectedLabel;
  return { saved, error: !response.ok && typeof data?.error === 'string' ? data.error : undefined };
}
