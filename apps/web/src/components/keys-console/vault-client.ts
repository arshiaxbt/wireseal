// SPDX-License-Identifier: AGPL-3.0-only
import { fetchBoundedText } from '@wireseal/shared/bounded-fetch';
import { parseDisabledZeroSignupPools, type UpstreamProviderId } from '@wireseal/shared/models';

interface VaultSave {
  provider: UpstreamProviderId;
  keyLabel: string;
  apiKey: string;
  createOnly: boolean;
  complianceAccepted: boolean;
}

export async function readAccountJson<T>(path: string, headers: HeadersInit, signal: AbortSignal) {
  try {
    const { response, rawResponseBody } = await fetchBoundedText(fetch, path, {
      headers, signal, cache: 'no-store',
    }, { timeoutMs: 12_000, maxBytes: 2 * 1024 * 1024 });
    return response.ok ? JSON.parse(rawResponseBody) as T : null;
  } catch {
    return null;
  }
}

export async function updatePoolPreferences(
  disabled: readonly UpstreamProviderId[], authHeaders: HeadersInit, signal: AbortSignal,
) {
  const headers = new Headers(authHeaders);
  headers.set('Content-Type', 'application/json');
  const { response, rawResponseBody } = await fetchBoundedText(fetch, '/api/account/pool-preferences', {
    method: 'PUT', headers, signal, body: JSON.stringify({ disabledZeroSignupPools: disabled }),
  }, { timeoutMs: 10_000, maxBytes: 16_384 });
  if (!response.ok) return null;
  const result = parseDisabledZeroSignupPools(JSON.parse(rawResponseBody)?.disabledZeroSignupPools);
  return result && result.length === disabled.length && result.every((id) => disabled.includes(id)) ? result : null;
}

export function canonicalSlotLabel(label: string) {
  return label.trim().toLowerCase().replace(/\s+/g, '-');
}

export async function testVaultCredential(
  provider: UpstreamProviderId, apiKey: string, authHeaders: HeadersInit, signal: AbortSignal,
) {
  const headers = new Headers(authHeaders);
  headers.set('Content-Type', 'application/json');
  const { response, rawResponseBody } = await fetchBoundedText(fetch, '/api/credentials/test', {
    method: 'POST', headers, signal, body: JSON.stringify({ provider, apiKey }),
  }, { timeoutMs: 12_000, maxBytes: 16_384, readErrorBody: true });

  let result: { valid?: unknown; warning?: unknown; detail?: unknown; error?: unknown } | null = null;
  try {
    result = JSON.parse(rawResponseBody);
  } catch {
    // Malformed replies cannot validate a credential.
  }
  return {
    status: response.status,
    valid: response.ok && result?.valid === true,
    limited: result?.warning === 'rate_limited',
    detail: typeof result?.detail === 'string' ? result.detail : undefined,
    error: typeof result?.error === 'string' ? result.error : undefined,
  };
}

export async function removeVaultCredential(
  provider: string, keyLabel: string, authHeaders: HeadersInit, signal: AbortSignal,
) {
  // Omitting keyLabel is the API's explicit remove-all operation.
  if (!keyLabel?.trim()) return false;
  const headers = new Headers(authHeaders);
  headers.set('Content-Type', 'application/json');
  const { response, rawResponseBody } = await fetchBoundedText(fetch, '/api/credentials', {
    method: 'DELETE', headers, signal, body: JSON.stringify({ provider, keyLabel }),
  }, { timeoutMs: 20_000, maxBytes: 16_384 });
  if (!response.ok) return false;
  const data = JSON.parse(rawResponseBody);
  // A retry can legitimately find the same slot already absent.
  return data?.provider === provider && data.keyLabel === canonicalSlotLabel(keyLabel) &&
    typeof data.removed === 'boolean';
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
  const expectedLabel = canonicalSlotLabel(input.keyLabel);
  const saved = response.ok && data?.saved === true &&
    data.credential?.provider === input.provider && data.credential.keyLabel === expectedLabel;
  return { saved, error: !response.ok && typeof data?.error === 'string' ? data.error : undefined };
}
