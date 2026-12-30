// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import { extractMidStreamError } from './completion.js';
import { importPublicKeyFromJwk } from '@wireseal/shared';
import type { WiresealEd25519PublicJwk, WiresealPublicJwks } from './public-types.js';

export const DEFAULT_API_BASE_URL = 'https://api.wireseal.dev';

// A partial or duplicated count must never be treated as evidence of failover.
export function parseCountHeader(raw: string | null): number {
  const value = raw?.trim();
  if (!value || !/^\d+$/.test(value)) return 0;
  const count = Number(value);
  return Number.isSafeInteger(count) ? count : 0;
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

/** Enforce the stream deadline even when a transport ignores the abort signal before headers. */
export async function fetchStreamHeaders(
  send: FetchLike, url: string, init: RequestInit, signal: AbortSignal,
): Promise<Response> {
  signal.throwIfAborted();
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    const sent = send(url, { ...init, signal, redirect: 'manual' }).then(response => {
      if (signal.aborted) void response.body?.cancel().catch(() => {});
      return response;
    });
    return await Promise.race([sent, cancelled]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

const Ed25519PublicJwkSchema = z.object({
  kty: z.literal('OKP'),
  crv: z.literal('Ed25519'),
  x: z.string().min(1),
  kid: z.string().min(1),
  use: z.literal('sig').optional().default('sig'),
  alg: z.literal('EdDSA').optional().default('EdDSA'),
});

const WiresealJwksSchema = z.object({
  keys: z.array(z.unknown()).transform((entries) => entries.flatMap((entry) => {
    const parsed = Ed25519PublicJwkSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  })),
});

/**
 * Normalizes a Wireseal API base URL by trimming trailing slashes and
 * stripping a trailing `/v1` suffix so both `https://api.wireseal.dev`
 * and `https://api.wireseal.dev/v1` work seamlessly.
 */
export function normalizeApiBaseUrl(rawUrl: string): string {
  let trimmed = rawUrl.trim();
  while (trimmed.endsWith('/')) {
    trimmed = trimmed.slice(0, -1);
  }
  if (!/^https?:\/\/.+/.test(trimmed)) {
    throw new Error(`Invalid API base URL: "${rawUrl}" (must start with http:// or https://)`);
  }
  return trimmed.endsWith('/v1') ? trimmed.slice(0, -3) : trimmed;
}

export function deriveWebBaseUrl(apiBaseUrl: string): string {
  try {
    const parsed = new URL(apiBaseUrl);
    if (parsed.hostname.startsWith('wireseal-gateway-staging.')) {
      parsed.hostname = `wireseal-web-staging.${parsed.hostname.slice('wireseal-gateway-staging.'.length)}`;
      return parsed.origin;
    }
    if (parsed.hostname.startsWith('wireseal-gateway.')) {
      parsed.hostname = `wireseal-web.${parsed.hostname.slice('wireseal-gateway.'.length)}`;
      return parsed.origin;
    }
    if (parsed.hostname.startsWith('api.')) {
      parsed.hostname = parsed.hostname.slice('api.'.length);
      return parsed.origin;
    }
    return parsed.origin;
  } catch {
    return 'https://wireseal.dev';
  }
}

const ModelListSchema = z.object({
  data: z.array(z.object({
    id: z.string().trim().min(1),
    wireseal: z.object({ user_has_access: z.boolean().optional() }).passthrough().nullish(),
  }).passthrough()),
}).passthrough();

export async function readModelRows(response: Response) {
  const result = ModelListSchema.safeParse(await response.json().catch(() => null));
  if (!result.success || extractMidStreamError(result.data)) return null;
  return result.data.data;
}

export async function fetchJwks(
  apiBaseUrl: string,
  fetchFn: FetchLike = globalThis.fetch,
  signal?: AbortSignal,
): Promise<WiresealPublicJwks> {
  const base = normalizeApiBaseUrl(apiBaseUrl);
  const url = `${base}/.well-known/wireseal-jwks.json`;
  const res = await fetchFn(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch JWKS from ${url}: HTTP ${res.status}`);
  }
  const json: unknown = await res.json();
  const parsed = WiresealJwksSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(`Invalid JWKS response from ${url}: ${parsed.error.message}`);
  }
  return parsed.data;
}

export async function resolvePublicKeys(
  jwks: WiresealPublicJwks,
  preferredKid?: string,
): Promise<Array<{ readonly kid: string; readonly key: CryptoKey; readonly jwk: WiresealEd25519PublicJwk }>> {
  const ordered = preferredKid
    ? [
        ...jwks.keys.filter((k) => k.kid === preferredKid),
        ...jwks.keys.filter((k) => k.kid !== preferredKid),
      ]
    : [...jwks.keys];

  const results: Array<{ readonly kid: string; readonly key: CryptoKey; readonly jwk: WiresealEd25519PublicJwk }> = [];
  for (const jwk of ordered) {
    try {
      const key = await importPublicKeyFromJwk({
        ...jwk, use: jwk.use ?? 'sig', alg: jwk.alg ?? 'EdDSA',
      });
      results.push({ kid: jwk.kid, key, jwk });
    } catch {
      // One malformed key must not hide a usable signing or checkpoint key.
    }
  }
  return results;
}
