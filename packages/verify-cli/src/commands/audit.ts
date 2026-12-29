// SPDX-License-Identifier: Apache-2.0
import dns from 'node:dns';
import dnsPromises from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { z } from 'zod';
import {
  getAliasById,
  HEADER_WIRESEAL_MODEL_SERVED,
  HEADER_WIRESEAL_PERSIST_RECEIPT,
  HEADER_WIRESEAL_RECEIPT_ID,
  HEADER_WIRESEAL_SIGNATURE,
  HEADER_WIRESEAL_SILENT_SWAP,
  HEADER_WIRESEAL_UPSTREAM_PROVIDER,
  isBlockedSsrfHostname,
  parseModelSlugModifiers,
  sha256Hex,
  verifyCheckpoint,
  verifyReceipt,
  WiresealReceiptSchema,
} from '@wireseal/shared';
import { resolvePublicKeys, type FetchLike } from '../lib/http.js';
import type { WiresealPublicJwks } from '../lib/public-types.js';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';

export const DEFAULT_AUDIT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1024 * 1024; // 1 MiB
const DEFAULT_RECEIPT_RETRY_DELAYS_MS = [250, 500] as const;

export type AuditCheckStatus = 'pass' | 'warn' | 'fail' | 'skipped';

export interface AuditCheckItem {
  readonly id: string;
  readonly name: string;
  readonly status: AuditCheckStatus;
  readonly detail: string;
  readonly latencyMs: number | null;
}

export interface AuditCommandOptions {
  readonly url: string;
  readonly model?: string;
  readonly apiKey?: string;
  readonly timeoutMs?: number;
  readonly allowLocal?: boolean;
  readonly json?: boolean;
  readonly noColor?: boolean;
  readonly fetchFn?: FetchLike;
  readonly receiptRetryDelaysMs?: readonly number[];
}

export interface AuditSummaryCounts {
  readonly pass: number;
  readonly warn: number;
  readonly fail: number;
  readonly skipped: number;
}

export interface AuditReceiptSummary {
  readonly observed: boolean;
  readonly headersFound: readonly string[];
  readonly receiptId: string | null;
  readonly signatureValid: boolean | null;
  readonly modelServed: string | null;
  readonly upstreamProvider: string | null;
}

export interface AuditResult {
  readonly ok: boolean;
  readonly grade: 'A' | 'B' | 'C' | 'F';
  readonly targetUrl: string;
  readonly normalizedBaseUrl: string | null;
  readonly isHttps: boolean;
  readonly allowLocal: boolean;
  readonly apiKeyProvided: boolean;
  readonly modelsCount: number | null;
  readonly modelProbed: string | null;
  readonly modelReturned: string | null;
  readonly silentSwapDetected: boolean | null;
  readonly completionLatencyMs: number | null;
  readonly streamTtftMs: number | null;
  readonly streamTotalLatencyMs: number | null;
  readonly rateLimitHeaders: Readonly<Record<string, string>>;
  readonly receipt: AuditReceiptSummary;
  readonly checkpointTreeSize: number | null;
  readonly summary: AuditSummaryCounts;
  readonly checks: readonly AuditCheckItem[];
  readonly nextStep: string;
}

export interface AuditUrlValidation {
  readonly ok: boolean;
  readonly normalizedBaseUrl: string | null;
  readonly origin: string | null;
  readonly originBase: string | null;
  readonly apiV1Base: string | null;
  readonly endsWithV1: boolean;
  readonly hostname: string | null;
  readonly isHttps: boolean;
  readonly isLocalOrPrivate: boolean;
  readonly reason: string | null;
}

const Ed25519JwkSchema = z.object({
  kty: z.literal('OKP'),
  crv: z.literal('Ed25519'),
  x: z.string().min(1),
  kid: z.string().min(1),
  use: z.literal('sig').optional().default('sig'),
  alg: z.literal('EdDSA').optional().default('EdDSA'),
});

const AnyJwksSchema = z.object({
  keys: z.array(z.unknown()),
});

const RECEIPT_HEADER_CANDIDATES = [
  'x-wireseal-receipt',
  HEADER_WIRESEAL_RECEIPT_ID.toLowerCase(),
  'x-wireseal-receipt-signature',
  HEADER_WIRESEAL_SIGNATURE.toLowerCase(),
] as const;

const WIRESEAL_ROUTER_ALIASES = new Set([
  'wireseal/never-stop',
  'wireseal/auto-code',
  'wireseal/fast',
  'wireseal/reasoning',
  'wireseal/subagent',
  'wireseal/auto',
  'wireseal/flagship',
  'wireseal/coding',
  'wireseal/vision',
]);

function scrubSecret(text: string, secret: string | undefined): string {
  if (!secret || secret.length < 4) return text;
  return text.split(secret).join('[REDACTED]');
}

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;
}

function sanitizeAuditUrlForDisplay(rawUrl: string, secret: string | undefined): string {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.username || parsed.password) {
      parsed.username = '';
      parsed.password = '';
    }
    return scrubSecret(parsed.toString(), secret);
  } catch {
    return scrubSecret(rawUrl.replace(/\/\/[^/@\s]+@/, '//[REDACTED]@'), secret);
  }
}

/**
 * Delegates SSRF hostname validation to the shared hostname policy so IPv4/IPv6,
 * NAT64, SIIT, 6to4, non-canonical numeric literals, wildcard DNS rebinding
 * domains (`.nip.io`/`.sslip.io`/`.xip.io`), and single-label hosts are all blocked.
 */
export function isBlockedAuditHost(hostname: string): boolean {
  return isBlockedSsrfHostname(hostname);
}

export type AuditDnsLookupFn = (
  hostname: string,
  options: dns.LookupOptions,
) => Promise<readonly dns.LookupAddress[]>;

const defaultDnsLookup: AuditDnsLookupFn = async (hostname, options) => {
  const result = await dnsPromises.lookup(hostname, { ...options, all: true });
  return Array.isArray(result) ? result : [result];
};

/**
 * Creates a zero-dependency `node:http`/`node:https` FetchLike wrapper that
 * validates every resolved IP inside Node's socket-connect `lookup` hook
 * (eliminating DNS-rebinding TOCTOU) and preserves TLS SNI (`servername`).
 */
export function createSsrfSafeFetch(
  dnsLookupFn: AuditDnsLookupFn = defaultDnsLookup,
): FetchLike {
  return async (input, init = {}) => {
    const parsed = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Unsupported protocol "${parsed.protocol}"`);
    }
    const hostname = stripIpv6Brackets(parsed.hostname);
    if (isBlockedAuditHost(hostname)) {
      throw new Error(`Blocked SSRF target host "${hostname}"`);
    }

    const requestFn = parsed.protocol === 'https:' ? https.request : http.request;
    const headers: Record<string, string> = {};
    if (init.headers) {
      new Headers(init.headers).forEach((value, key) => {
        headers[key] = value;
      });
    }

    const lookup: http.RequestOptions['lookup'] = (host, opts, callback) => {
      const lookupHost = stripIpv6Brackets(host);
      if (isIP(lookupHost) !== 0) {
        if (isBlockedAuditHost(lookupHost)) {
          callback(new Error(`Blocked SSRF target IP "${lookupHost}"`), '', 4);
          return;
        }
        const addr: dns.LookupAddress = { address: lookupHost, family: isIP(lookupHost) };
        if (opts && opts.all) {
          callback(null, [addr]);
        } else {
          callback(null, addr.address, addr.family);
        }
        return;
      }

      void dnsLookupFn(lookupHost, { ...opts, all: true }).then(
        (addresses) => {
          if (!addresses || addresses.length === 0) {
            callback(new Error(`DNS lookup returned no addresses for "${lookupHost}"`), '', 4);
            return;
          }
          const blocked = addresses.find((entry) => isBlockedAuditHost(entry.address));
          if (blocked) {
            callback(
              new Error(`Blocked SSRF target IP ${blocked.address} for "${lookupHost}"`),
              '',
              4,
            );
            return;
          }
          if (opts && opts.all) {
            callback(null, [...addresses]);
          } else {
            const first = addresses[0]!;
            callback(null, first.address, first.family);
          }
        },
        (err) => {
          callback(err instanceof Error ? err : new Error(String(err)), '', 4);
        },
      );
    };

    const bodyBuffer =
      typeof init.body === 'string'
        ? Buffer.from(init.body, 'utf8')
        : init.body instanceof Uint8Array
          ? Buffer.from(init.body)
          : init.body instanceof ArrayBuffer
            ? Buffer.from(init.body)
            : null;
    if (bodyBuffer && !headers['content-length']) {
      headers['content-length'] = String(bodyBuffer.byteLength);
    }

    return await new Promise<Response>((resolve, reject) => {
      let settled = false;
      const fail = (err: unknown): void => {
        if (settled) return;
        settled = true;
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      const req = requestFn(
        {
          protocol: parsed.protocol,
          hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: `${parsed.pathname}${parsed.search}`,
          method: init.method ?? 'GET',
          headers,
          lookup,
          ...(parsed.protocol === 'https:' && isIP(hostname) === 0 ? { servername: hostname } : {}),
        },
        (res) => {
          if (settled) {
            res.destroy();
            return;
          }
          settled = true;
          const resHeaders = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (v === undefined) continue;
            if (Array.isArray(v)) {
              for (const item of v) resHeaders.append(k, item);
            } else {
              resHeaders.set(k, v);
            }
          }
          const status = res.statusCode ?? 500;
          const noBodyStatus = status === 204 || status === 205 || status === 304 || (status >= 300 && status < 400);
          const stream = noBodyStatus
            ? null
            : new ReadableStream<Uint8Array>({
                start(controller) {
                  res.on('data', (chunk: Buffer) => {
                    controller.enqueue(new Uint8Array(chunk));
                  });
                  res.once('end', () => {
                    try {
                      controller.close();
                    } catch {
                      // already cancelled
                    }
                  });
                  res.once('error', (err) => {
                    try {
                      controller.error(err);
                    } catch {
                      // already cancelled
                    }
                  });
                },
                cancel() {
                  res.destroy();
                },
              });
          if (noBodyStatus) {
            res.resume();
          }
          resolve(new Response(stream, { status, headers: resHeaders }));
        },
      );

      if (init.signal) {
        if (init.signal.aborted) {
          req.destroy(init.signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          fail(init.signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          return;
        }
        const onAbort = (): void => {
          req.destroy(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        };
        init.signal.addEventListener('abort', onAbort, { once: true });
        req.once('close', () => init.signal?.removeEventListener('abort', onAbort));
      }

      req.once('error', fail);
      if (bodyBuffer) {
        req.end(bodyBuffer);
      } else {
        req.end();
      }
    });
  };
}

export function validateAuditBaseUrl(rawUrl: string, allowLocal: boolean): AuditUrlValidation {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      normalizedBaseUrl: null,
      origin: null,
      originBase: null,
      apiV1Base: null,
      endsWithV1: false,
      hostname: null,
      isHttps: false,
      isLocalOrPrivate: false,
      reason: 'Invalid URL (expected http:// or https:// URL)',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      ok: false,
      normalizedBaseUrl: null,
      origin: null,
      originBase: null,
      apiV1Base: null,
      endsWithV1: false,
      hostname: parsed.hostname,
      isHttps: false,
      isLocalOrPrivate: false,
      reason: `Unsupported URL protocol "${parsed.protocol}" (only http:// and https:// are allowed)`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      normalizedBaseUrl: null,
      origin: parsed.origin,
      originBase: null,
      apiV1Base: null,
      endsWithV1: false,
      hostname: parsed.hostname,
      isHttps: parsed.protocol === 'https:',
      isLocalOrPrivate: false,
      reason: 'Refusing URL containing embedded credentials (pass --api-key instead).',
    };
  }

  let pathname = parsed.pathname;
  while (pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }
  const endsWithV1 = pathname.endsWith('/v1');
  const originBase = `${parsed.origin}${endsWithV1 ? pathname.slice(0, -3) : pathname}`;
  const apiV1Base = endsWithV1 ? `${parsed.origin}${pathname}` : `${originBase}/v1`;
  const normalizedBaseUrl = `${parsed.origin}${pathname}`;
  const isHttps = parsed.protocol === 'https:';
  const isLocalOrPrivate = isBlockedAuditHost(parsed.hostname);

  if (isLocalOrPrivate && !allowLocal) {
    return {
      ok: false,
      normalizedBaseUrl,
      origin: parsed.origin,
      originBase,
      apiV1Base,
      endsWithV1,
      hostname: parsed.hostname,
      isHttps,
      isLocalOrPrivate: true,
      reason: `Blocked private/loopback/metadata host "${parsed.hostname}" (SSRF guard). Pass --allow-local to audit a local server explicitly.`,
    };
  }

  return {
    ok: true,
    normalizedBaseUrl,
    origin: parsed.origin,
    originBase,
    apiV1Base,
    endsWithV1,
    hostname: parsed.hostname,
    isHttps,
    isLocalOrPrivate,
    reason: null,
  };
}

function isRedirectStatus(status: number): boolean {
  return status >= 300 && status < 400;
}

async function cancelBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {});
}

async function readBoundedText(response: Response, maxBytes = MAX_RESPONSE_BYTES): Promise<string | null> {
  if (!response.body) {
    const txt = await response.text();
    return Buffer.byteLength(txt, 'utf8') > maxBytes ? null : txt;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const text = await readBoundedText(response);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function collectRateLimitHeaders(headers: Headers, target: Record<string, string>): void {
  headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (
      lower === 'retry-after' ||
      lower.startsWith('x-ratelimit-') ||
      lower.startsWith('ratelimit-')
    ) {
      target[lower] = value.slice(0, 128);
    }
  });
}

function collectReceiptHeaders(
  headers: Headers,
  foundSet: Set<string>,
): {
  readonly inlineReceipt: string | null;
  readonly receiptId: string | null;
  readonly signature: string | null;
  readonly modelServed: string | null;
  readonly upstreamProvider: string | null;
  readonly silentSwapHeader: string | null;
} {
  for (const name of RECEIPT_HEADER_CANDIDATES) {
    if (headers.get(name)) {
      foundSet.add(name);
    }
  }
  return {
    inlineReceipt: headers.get('x-wireseal-receipt'),
    receiptId: headers.get(HEADER_WIRESEAL_RECEIPT_ID),
    signature:
      headers.get('x-wireseal-receipt-signature') ?? headers.get(HEADER_WIRESEAL_SIGNATURE),
    modelServed: headers.get(HEADER_WIRESEAL_MODEL_SERVED),
    upstreamProvider: headers.get(HEADER_WIRESEAL_UPSTREAM_PROVIDER),
    silentSwapHeader: headers.get(HEADER_WIRESEAL_SILENT_SWAP),
  };
}

export function detectModelSwap(
  requested: string,
  returned: string | null,
  silentSwapHeader: string | null,
): boolean | null {
  if (silentSwapHeader?.trim().toLowerCase() === 'true') {
    return true;
  }
  if (!returned) return null;
  const parsedRequested = parseModelSlugModifiers(requested);
  const reqBase = parsedRequested.baseModelId.trim().toLowerCase();
  if (
    WIRESEAL_ROUTER_ALIASES.has(reqBase) ||
    reqBase.startsWith('combo/') ||
    parsedRequested.modifiers.neverStop ||
    parsedRequested.modifiers.fallback ||
    Boolean(getAliasById(parsedRequested.baseModelId))
  ) {
    return false;
  }
  const retBase = parseModelSlugModifiers(returned).baseModelId.trim().toLowerCase();
  return reqBase !== retBase;
}

function decodeInlineReceipt(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed);
  }
  const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
}

async function fetchWithTimeoutAndNoRedirect(
  fetchFn: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<{ readonly response: Response; readonly latencyMs: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = performance.now();
  try {
    const response = await fetchFn(url, {
      ...init,
      redirect: 'manual',
      signal: controller.signal,
    });
    return { response, latencyMs: Math.round(performance.now() - startedAt) };
  } finally {
    clearTimeout(timer);
  }
}

async function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonModels(
  fetchFn: FetchLike,
  apiV1Base: string,
  originBase: string,
  endsWithV1: boolean,
  effectiveApiKey: string | undefined,
  rawSecretToScrub: string | undefined,
  timeoutMs: number,
): Promise<{
  readonly check: AuditCheckItem;
  readonly models: readonly string[];
  readonly headers: Headers | null;
}> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (effectiveApiKey) {
    headers['Authorization'] = `Bearer ${effectiveApiKey}`;
  }
  const candidates = endsWithV1
    ? [`${apiV1Base}/models`]
    : [`${apiV1Base}/models`, `${originBase}/models`];

  let lastError: string | null = null;
  let lastLatency = 0;

  for (let idx = 0; idx < candidates.length; idx++) {
    const url = candidates[idx]!;
    try {
      const { response, latencyMs } = await fetchWithTimeoutAndNoRedirect(
        fetchFn,
        url,
        { method: 'GET', headers },
        timeoutMs,
      );
      lastLatency = latencyMs;
      if (isRedirectStatus(response.status)) {
        await cancelBody(response);
        return {
          check: {
            id: 'models-discovery',
            name: 'Models Discovery',
            status: 'fail',
            detail: `Blocked HTTP ${response.status} redirect from ${url}`,
            latencyMs,
          },
          models: [],
          headers: response.headers,
        };
      }
      if (response.status === 404 && idx < candidates.length - 1) {
        await cancelBody(response);
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        await cancelBody(response);
        return {
          check: {
            id: 'models-discovery',
            name: 'Models Discovery',
            status: 'warn',
            detail: `HTTP ${response.status} at ${url} (authentication required)`,
            latencyMs,
          },
          models: [],
          headers: response.headers,
        };
      }
      if (!response.ok) {
        await cancelBody(response);
        return {
          check: {
            id: 'models-discovery',
            name: 'Models Discovery',
            status: 'fail',
            detail: `HTTP ${response.status} from ${url}`,
            latencyMs,
          },
          models: [],
          headers: response.headers,
        };
      }
      const raw = await readBoundedJson(response);
      const parsed = z
        .object({
          data: z.array(z.object({ id: z.string().min(1) }).passthrough()),
        })
        .safeParse(raw);
      if (!parsed.success) {
        return {
          check: {
            id: 'models-discovery',
            name: 'Models Discovery',
            status: 'warn',
            detail: `HTTP ${response.status} at ${url}, but response did not match OpenAI { data: [{ id }] } shape (or exceeded 1 MiB)`,
            latencyMs,
          },
          models: [],
          headers: response.headers,
        };
      }
      const models = parsed.data.data.map((entry) => entry.id);
      return {
        check: {
          id: 'models-discovery',
          name: 'Models Discovery',
          status: 'pass',
          detail: `HTTP ${response.status} · ${models.length} model${models.length === 1 ? '' : 's'} discovered`,
          latencyMs,
        },
        models,
        headers: response.headers,
      };
    } catch (err) {
      lastError = scrubSecret(err instanceof Error ? err.message : String(err), rawSecretToScrub);
    }
  }

  return {
    check: {
      id: 'models-discovery',
      name: 'Models Discovery',
      status: 'fail',
      detail: lastError ? `Failed to reach /models: ${lastError}` : 'Failed to reach /models',
      latencyMs: lastLatency || null,
    },
    models: [],
    headers: null,
  };
}

async function probeJwks(
  fetchFn: FetchLike,
  origin: string,
  timeoutMs: number,
  rawSecretToScrub: string | undefined,
): Promise<{
  readonly check: AuditCheckItem;
  readonly jwks: WiresealPublicJwks | null;
}> {
  const candidates = [
    `${origin}/.well-known/wireseal-jwks.json`,
    `${origin}/.well-known/jwks.json`,
  ];

  let foundNonEd25519 = false;
  let lastLatency = 0;

  for (const url of candidates) {
    try {
      const { response, latencyMs } = await fetchWithTimeoutAndNoRedirect(
        fetchFn,
        url,
        { method: 'GET', headers: { Accept: 'application/json' } },
        timeoutMs,
      );
      lastLatency = latencyMs;
      if (isRedirectStatus(response.status)) {
        await cancelBody(response);
        return {
          check: {
            id: 'jwks',
            name: 'JWKS Signing Keys',
            status: 'fail',
            detail: `Blocked HTTP ${response.status} redirect from ${url}`,
            latencyMs,
          },
          jwks: null,
        };
      }
      if (!response.ok) {
        await cancelBody(response);
        continue;
      }
      const raw = await readBoundedJson(response);
      const parsed = AnyJwksSchema.safeParse(raw);
      if (!parsed.success) continue;
      const edKeys = parsed.data.keys.flatMap((entry) => {
        const res = Ed25519JwkSchema.safeParse(entry);
        return res.success ? [res.data] : [];
      });
      if (edKeys.length > 0) {
        return {
          check: {
            id: 'jwks',
            name: 'JWKS Signing Keys',
            status: 'pass',
            detail: `${edKeys.length} Ed25519 signing key${edKeys.length === 1 ? '' : 's'} at ${new URL(url).pathname}`,
            latencyMs,
          },
          jwks: { keys: edKeys },
        };
      }
      if (parsed.data.keys.length > 0) foundNonEd25519 = true;
    } catch (err) {
      const msg = scrubSecret(err instanceof Error ? err.message : String(err), rawSecretToScrub);
      return {
        check: {
          id: 'jwks',
          name: 'JWKS Signing Keys',
          status: 'warn',
          detail: `JWKS probe error: ${msg}`,
          latencyMs: null,
        },
        jwks: null,
      };
    }
  }

  return {
    check: {
      id: 'jwks',
      name: 'JWKS Signing Keys',
      status: 'warn',
      detail: foundNonEd25519
        ? 'JWKS found, but no Ed25519 keys published for Wireseal receipt verification'
        : 'No /.well-known/wireseal-jwks.json or /.well-known/jwks.json published',
      latencyMs: lastLatency || null,
    },
    jwks: null,
  };
}

async function probeCheckpoint(
  fetchFn: FetchLike,
  originBase: string,
  origin: string,
  jwks: WiresealPublicJwks | null,
  timeoutMs: number,
  rawSecretToScrub: string | undefined,
): Promise<{ readonly check: AuditCheckItem; readonly treeSize: number | null }> {
  const candidates = Array.from(
    new Set([`${originBase}/v1/transparency/checkpoint`, `${origin}/.well-known/wireseal-checkpoint`]),
  );

  for (const url of candidates) {
    try {
      const { response, latencyMs } = await fetchWithTimeoutAndNoRedirect(
        fetchFn,
        url,
        { method: 'GET', headers: { Accept: 'text/plain, application/json' } },
        timeoutMs,
      );
      if (isRedirectStatus(response.status)) {
        await cancelBody(response);
        return {
          check: {
            id: 'transparency-checkpoint',
            name: 'C2SP Checkpoint',
            status: 'fail',
            detail: `Blocked HTTP ${response.status} redirect from ${url}`,
            latencyMs,
          },
          treeSize: null,
        };
      }
      if (!response.ok) {
        await cancelBody(response);
        continue;
      }
      const contentType = response.headers.get('content-type') ?? '';
      const rawText = await readBoundedText(response);
      if (rawText === null) {
        return {
          check: {
            id: 'transparency-checkpoint',
            name: 'C2SP Checkpoint',
            status: 'warn',
            detail: `Checkpoint endpoint at ${new URL(url).pathname} exceeded 1 MiB limit`,
            latencyMs,
          },
          treeSize: null,
        };
      }
      let note: string | null = null;
      if (contentType.includes('application/json') || rawText.trimStart().startsWith('{')) {
        try {
          const parsed = z.object({ note: z.string().min(1) }).safeParse(JSON.parse(rawText));
          if (parsed.success) note = parsed.data.note;
        } catch {
          note = null;
        }
      } else if (rawText.trim().length > 0) {
        note = rawText;
      }
      if (!note) {
        return {
          check: {
            id: 'transparency-checkpoint',
            name: 'C2SP Checkpoint',
            status: 'warn',
            detail: `Checkpoint endpoint at ${new URL(url).pathname} returned empty/invalid body`,
            latencyMs,
          },
          treeSize: null,
        };
      }
      const sizeMatch = /\n(\d+)\n/.exec(note);
      const parsedSize = sizeMatch?.[1] ? Number.parseInt(sizeMatch[1], 10) : null;
      if (!jwks || jwks.keys.length === 0) {
        return {
          check: {
            id: 'transparency-checkpoint',
            name: 'C2SP Checkpoint',
            status: 'warn',
            detail: `Checkpoint present (tree size ${parsedSize ?? '?'}), but no Ed25519 JWKS available to verify signature`,
            latencyMs,
          },
          treeSize: Number.isSafeInteger(parsedSize) ? parsedSize : null,
        };
      }
      const keys = await resolvePublicKeys(jwks);
      for (const entry of keys) {
        const verified = await verifyCheckpoint(note, entry.key);
        if (verified.valid) {
          return {
            check: {
              id: 'transparency-checkpoint',
              name: 'C2SP Checkpoint',
              status: 'pass',
              detail: `Signed C2SP checkpoint verified (tree size ${verified.treeSize ?? parsedSize ?? '?'}, kid ${entry.kid})`,
              latencyMs,
            },
            treeSize: verified.treeSize ?? (Number.isSafeInteger(parsedSize) ? parsedSize : null),
          };
        }
      }
      return {
        check: {
          id: 'transparency-checkpoint',
          name: 'C2SP Checkpoint',
          status: 'fail',
          detail: 'C2SP Merkle checkpoint Ed25519 signature verification failed',
          latencyMs,
        },
        treeSize: Number.isSafeInteger(parsedSize) ? parsedSize : null,
      };
    } catch (err) {
      const msg = scrubSecret(err instanceof Error ? err.message : String(err), rawSecretToScrub);
      return {
        check: {
          id: 'transparency-checkpoint',
          name: 'C2SP Checkpoint',
          status: 'warn',
          detail: `Checkpoint probe error: ${msg}`,
          latencyMs: null,
        },
        treeSize: null,
      };
    }
  }

  return {
    check: {
      id: 'transparency-checkpoint',
      name: 'C2SP Checkpoint',
      status: 'warn',
      detail: 'No C2SP Merkle transparency checkpoint endpoint advertised',
      latencyMs: null,
    },
    treeSize: null,
  };
}

function suggestMigrateCommand(urlValidation: AuditUrlValidation): string {
  const host = (urlValidation.hostname ?? '').toLowerCase();
  const base = urlValidation.normalizedBaseUrl ?? '';
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    base.includes(':4000') ||
    host.includes('litellm')
  ) {
    return 'npx @wireseal/cli migrate --from litellm';
  }
  return 'npx @wireseal/cli migrate --from openrouter';
}

export async function runAudit(options: AuditCommandOptions): Promise<AuditResult> {
  const allowLocal = options.allowLocal === true;
  const timeoutMs = options.timeoutMs ?? DEFAULT_AUDIT_TIMEOUT_MS;
  const apiKey = options.apiKey?.trim() || undefined;
  const apiKeyProvided = Boolean(apiKey);
  const fetchFn = options.fetchFn ?? (allowLocal ? globalThis.fetch : createSsrfSafeFetch());
  const retryDelays = options.receiptRetryDelaysMs ?? DEFAULT_RECEIPT_RETRY_DELAYS_MS;
  const checks: AuditCheckItem[] = [];
  const rateLimitHeaders: Record<string, string> = {};
  const receiptHeaderNames = new Set<string>();

  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120_000) {
    throw new Error('--timeout-ms must be an integer between 100 and 120000.');
  }

  const displayTargetUrl = sanitizeAuditUrlForDisplay(options.url, apiKey);
  const urlValidation = validateAuditBaseUrl(options.url, allowLocal);
  const nextStep = suggestMigrateCommand(urlValidation);

  // Never transmit Authorization headers over plaintext non-local HTTP.
  const effectiveApiKey =
    urlValidation.isHttps || (urlValidation.isLocalOrPrivate && allowLocal) ? apiKey : undefined;

  const finalize = (
    overrides: {
      readonly modelsCount?: number | null;
      readonly modelProbed?: string | null;
      readonly modelReturned?: string | null;
      readonly silentSwapDetected?: boolean | null;
      readonly completionLatencyMs?: number | null;
      readonly streamTtftMs?: number | null;
      readonly streamTotalLatencyMs?: number | null;
      readonly receipt?: AuditReceiptSummary;
      readonly checkpointTreeSize?: number | null;
    } = {},
  ): AuditResult => {
    const summary = {
      pass: checks.filter((c) => c.status === 'pass').length,
      warn: checks.filter((c) => c.status === 'warn').length,
      fail: checks.filter((c) => c.status === 'fail').length,
      skipped: checks.filter((c) => c.status === 'skipped').length,
    };
    const ok = summary.fail === 0;
    const grade: AuditResult['grade'] = !ok
      ? 'F'
      : summary.warn === 0
        ? 'A'
        : summary.warn <= 2
          ? 'B'
          : 'C';
    return {
      ok,
      grade,
      targetUrl: displayTargetUrl,
      normalizedBaseUrl: urlValidation.normalizedBaseUrl,
      isHttps: urlValidation.isHttps,
      allowLocal,
      apiKeyProvided,
      modelsCount: overrides.modelsCount ?? null,
      modelProbed: overrides.modelProbed ?? null,
      modelReturned: overrides.modelReturned ?? null,
      silentSwapDetected: overrides.silentSwapDetected ?? null,
      completionLatencyMs: overrides.completionLatencyMs ?? null,
      streamTtftMs: overrides.streamTtftMs ?? null,
      streamTotalLatencyMs: overrides.streamTotalLatencyMs ?? null,
      rateLimitHeaders,
      receipt: overrides.receipt ?? {
        observed: receiptHeaderNames.size > 0,
        headersFound: Array.from(receiptHeaderNames),
        receiptId: null,
        signatureValid: null,
        modelServed: null,
        upstreamProvider: null,
      },
      checkpointTreeSize: overrides.checkpointTreeSize ?? null,
      summary,
      checks,
      nextStep,
    };
  };

  if (
    !urlValidation.ok ||
    !urlValidation.origin ||
    !urlValidation.originBase ||
    !urlValidation.apiV1Base
  ) {
    checks.push({
      id: 'url-ssrf-guard',
      name: 'URL & SSRF Guard',
      status: 'fail',
      detail: scrubSecret(urlValidation.reason ?? 'Invalid target URL', apiKey),
      latencyMs: null,
    });
    return finalize();
  }

  // Fail closed when real-network DNS resolution fails, returns empty, or resolves to private space.
  if (
    !options.fetchFn &&
    !allowLocal &&
    urlValidation.hostname &&
    isIP(stripIpv6Brackets(urlValidation.hostname)) === 0
  ) {
    try {
      const addresses = await defaultDnsLookup(urlValidation.hostname, { all: true });
      if (addresses.length === 0) {
        checks.push({
          id: 'url-ssrf-guard',
          name: 'URL & SSRF Guard',
          status: 'fail',
          detail: `DNS lookup returned no addresses for "${urlValidation.hostname}" (fail-closed SSRF guard).`,
          latencyMs: null,
        });
        return finalize();
      }
      const blockedAddr = addresses.find((entry) => isBlockedAuditHost(entry.address));
      if (blockedAddr) {
        checks.push({
          id: 'url-ssrf-guard',
          name: 'URL & SSRF Guard',
          status: 'fail',
          detail: `Hostname "${urlValidation.hostname}" resolved to private/loopback IP ${blockedAddr.address} (SSRF guard). Pass --allow-local to permit local targets.`,
          latencyMs: null,
        });
        return finalize();
      }
    } catch (err) {
      checks.push({
        id: 'url-ssrf-guard',
        name: 'URL & SSRF Guard',
        status: 'fail',
        detail: `DNS resolution failed for "${urlValidation.hostname}" (fail-closed SSRF guard): ${scrubSecret(err instanceof Error ? err.message : String(err), apiKey)}`,
        latencyMs: null,
      });
      return finalize();
    }
  }

  // 1. Transport / TLS check
  if (urlValidation.isHttps) {
    checks.push({
      id: 'url-tls',
      name: 'TLS / HTTPS',
      status: 'pass',
      detail: `HTTPS enforced (${urlValidation.origin})`,
      latencyMs: null,
    });
  } else if (urlValidation.isLocalOrPrivate && allowLocal) {
    checks.push({
      id: 'url-tls',
      name: 'TLS / HTTPS',
      status: 'warn',
      detail: 'Plaintext HTTP allowed only because --allow-local was passed',
      latencyMs: null,
    });
  } else {
    checks.push({
      id: 'url-tls',
      name: 'TLS / HTTPS',
      status: 'fail',
      detail: 'Plaintext HTTP on a non-local endpoint exposes API keys and prompts in transit',
      latencyMs: null,
    });
  }

  // 2. Discovery: /models, JWKS, and C2SP checkpoint
  const [modelsOutcome, jwksOutcome] = await Promise.all([
    fetchJsonModels(
      fetchFn,
      urlValidation.apiV1Base,
      urlValidation.originBase,
      urlValidation.endsWithV1,
      effectiveApiKey,
      apiKey,
      timeoutMs,
    ),
    probeJwks(fetchFn, urlValidation.origin, timeoutMs, apiKey),
  ]);

  checks.push(modelsOutcome.check);
  const receiptState: {
    inlineReceiptRaw: string | null;
    observedReceiptId: string | null;
    observedReceiptSig: string | null;
    observedModelServed: string | null;
    observedUpstreamProvider: string | null;
    observedSilentSwapHeader: string | null;
  } = {
    inlineReceiptRaw: null,
    observedReceiptId: null,
    observedReceiptSig: null,
    observedModelServed: null,
    observedUpstreamProvider: null,
    observedSilentSwapHeader: null,
  };

  const absorbHeaders = (headers: Headers | null) => {
    if (!headers) return null;
    collectRateLimitHeaders(headers, rateLimitHeaders);
    const r = collectReceiptHeaders(headers, receiptHeaderNames);
    receiptState.inlineReceiptRaw ??= r.inlineReceipt;
    receiptState.observedReceiptId ??= r.receiptId;
    receiptState.observedReceiptSig ??= r.signature;
    receiptState.observedModelServed ??= r.modelServed;
    receiptState.observedUpstreamProvider ??= r.upstreamProvider;
    receiptState.observedSilentSwapHeader ??= r.silentSwapHeader;
    return r;
  };

  absorbHeaders(modelsOutcome.headers);
  checks.push(jwksOutcome.check);

  const checkpointOutcome = await probeCheckpoint(
    fetchFn,
    urlValidation.originBase,
    urlValidation.origin,
    jwksOutcome.jwks,
    timeoutMs,
    apiKey,
  );
  checks.push(checkpointOutcome.check);

  // 3. Authenticated completion & SSE streaming probes
  const selectedModel =
    options.model?.trim() ||
    (modelsOutcome.models.includes('wireseal/fast') ? 'wireseal/fast' : modelsOutcome.models[0]) ||
    'wireseal/fast';

  const isWiresealCompatible = Boolean(jwksOutcome.jwks && jwksOutcome.jwks.keys.length > 0);
  let modelReturned: string | null = null;
  let silentSwapDetected: boolean | null = null;
  let completionLatencyMs: number | null = null;
  let streamTtftMs: number | null = null;
  let streamTotalLatencyMs: number | null = null;
  let completionRequestBody: string | null = null;
  let completionReceiptId: string | null = null;

  if (!effectiveApiKey) {
    const skipReason = apiKey
      ? 'skipped (refusing to transmit API key over plaintext non-local HTTP)'
      : 'skipped (no API key; pass --api-key or set a matching provider env var)';
    checks.push({
      id: 'completion-probe',
      name: 'Model Honesty Probe',
      status: 'skipped',
      detail: skipReason,
      latencyMs: null,
    });
    checks.push({
      id: 'streaming-probe',
      name: 'SSE Streaming Probe',
      status: 'skipped',
      detail: apiKey ? skipReason : 'skipped (no API key)',
      latencyMs: null,
    });
  } else {
    const completionsUrl = `${urlValidation.apiV1Base}/chat/completions`;
    const baseReqHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${effectiveApiKey}`,
    };
    const completionHeaders: Record<string, string> = isWiresealCompatible
      ? { ...baseReqHeaders, [HEADER_WIRESEAL_PERSIST_RECEIPT]: 'true' }
      : baseReqHeaders;

    completionRequestBody = JSON.stringify({
      model: selectedModel,
      messages: [{ role: 'user', content: 'Reply with OK.' }],
      max_tokens: 16,
      temperature: 0,
      stream: false,
    });

    // 3a. Deterministic non-streaming completion probe
    try {
      const { response, latencyMs } = await fetchWithTimeoutAndNoRedirect(
        fetchFn,
        completionsUrl,
        {
          method: 'POST',
          headers: completionHeaders,
          body: completionRequestBody,
        },
        timeoutMs,
      );
      completionLatencyMs = latencyMs;
      const compReceipts = absorbHeaders(response.headers);
      if (compReceipts?.receiptId) {
        completionReceiptId = compReceipts.receiptId;
        receiptState.observedReceiptId = compReceipts.receiptId;
      }
      if (compReceipts?.signature) {
        receiptState.observedReceiptSig = compReceipts.signature;
      }
      if (compReceipts?.inlineReceipt) {
        receiptState.inlineReceiptRaw = compReceipts.inlineReceipt;
      }

      if (isRedirectStatus(response.status)) {
        await cancelBody(response);
        checks.push({
          id: 'completion-probe',
          name: 'Model Honesty Probe',
          status: 'fail',
          detail: `Blocked HTTP ${response.status} redirect from /chat/completions`,
          latencyMs,
        });
      } else if (response.status === 429) {
        const retryAfter = response.headers.get('retry-after');
        await cancelBody(response);
        checks.push({
          id: 'completion-probe',
          name: 'Model Honesty Probe',
          status: 'warn',
          detail: `HTTP 429 rate limited${retryAfter ? ` (retry-after: ${retryAfter}s)` : ''}`,
          latencyMs,
        });
      } else if (!response.ok) {
        await cancelBody(response);
        checks.push({
          id: 'completion-probe',
          name: 'Model Honesty Probe',
          status: 'fail',
          detail: `HTTP ${response.status} from /chat/completions`,
          latencyMs,
        });
      } else {
        const rawJson = await readBoundedJson(response);
        const bodyParsed = z
          .object({ model: z.string().min(1).optional() })
          .passthrough()
          .safeParse(rawJson);
        modelReturned =
          (bodyParsed.success ? bodyParsed.data.model : undefined) ??
          receiptState.observedModelServed ??
          null;
        silentSwapDetected = detectModelSwap(
          selectedModel,
          modelReturned,
          response.headers.get(HEADER_WIRESEAL_SILENT_SWAP) ?? receiptState.observedSilentSwapHeader,
        );
        if (silentSwapDetected === true) {
          checks.push({
            id: 'completion-probe',
            name: 'Model Honesty Probe',
            status: 'warn',
            detail: `Silent model swap detected: requested "${selectedModel}", returned "${modelReturned ?? 'unknown'}" (${latencyMs}ms)`,
            latencyMs,
          });
        } else {
          checks.push({
            id: 'completion-probe',
            name: 'Model Honesty Probe',
            status: 'pass',
            detail: `HTTP 200 · ${latencyMs}ms · model "${modelReturned ?? selectedModel}"`,
            latencyMs,
          });
        }
      }
    } catch (err) {
      checks.push({
        id: 'completion-probe',
        name: 'Model Honesty Probe',
        status: 'fail',
        detail: `Completion probe failed: ${scrubSecret(err instanceof Error ? err.message : String(err), apiKey)}`,
        latencyMs: null,
      });
    }

    // 3b. SSE streaming probe measuring TTFT and total latency (bounded read, early cancel)
    const streamController = new AbortController();
    const streamTimer = setTimeout(() => streamController.abort(), timeoutMs);
    const streamStartedAt = performance.now();
    try {
      const response = await fetchFn(completionsUrl, {
        method: 'POST',
        headers: { ...baseReqHeaders, Accept: 'text/event-stream' },
        body: JSON.stringify({
          model: selectedModel,
          messages: [{ role: 'user', content: 'Reply with OK.' }],
          max_tokens: 16,
          temperature: 0,
          stream: true,
        }),
        redirect: 'manual',
        signal: streamController.signal,
      });
      absorbHeaders(response.headers);
      if (isRedirectStatus(response.status)) {
        await cancelBody(response);
        streamTotalLatencyMs = Math.round(performance.now() - streamStartedAt);
        checks.push({
          id: 'streaming-probe',
          name: 'SSE Streaming Probe',
          status: 'fail',
          detail: `Blocked HTTP ${response.status} redirect from streaming /chat/completions`,
          latencyMs: streamTotalLatencyMs,
        });
      } else if (response.status === 429) {
        await cancelBody(response);
        streamTotalLatencyMs = Math.round(performance.now() - streamStartedAt);
        checks.push({
          id: 'streaming-probe',
          name: 'SSE Streaming Probe',
          status: 'warn',
          detail: 'HTTP 429 rate limited during SSE probe',
          latencyMs: streamTotalLatencyMs,
        });
      } else if (!response.ok) {
        await cancelBody(response);
        streamTotalLatencyMs = Math.round(performance.now() - streamStartedAt);
        checks.push({
          id: 'streaming-probe',
          name: 'SSE Streaming Probe',
          status: 'fail',
          detail: `HTTP ${response.status} during SSE streaming probe`,
          latencyMs: streamTotalLatencyMs,
        });
      } else {
        const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
        const isSse = contentType.includes('text/event-stream');
        let sseModel: string | null = null;
        let bytesRead = 0;
        let sawDone = false;
        if (response.body) {
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let carry = '';
          try {
            for (;;) {
              const { value, done } = await reader.read();
              if (done) break;
              if (!value || value.byteLength === 0) continue;
              bytesRead += value.byteLength;
              carry += decoder.decode(value, { stream: true });
              const lines = carry.split('\n');
              carry = lines.pop() ?? '';
              for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith('data:')) continue;
                const payload = trimmed.slice(5).trim();
                if (!payload) continue;
                if (payload === '[DONE]') {
                  sawDone = true;
                  break;
                }
                if (streamTtftMs === null) {
                  streamTtftMs = Math.round(performance.now() - streamStartedAt);
                }
                try {
                  const parsed = JSON.parse(payload) as { model?: unknown };
                  if (typeof parsed.model === 'string' && parsed.model.length > 0) {
                    sseModel ??= parsed.model;
                  }
                } catch {
                  // ignore malformed SSE chunk
                }
              }
              if (sawDone || bytesRead >= MAX_RESPONSE_BYTES || (streamTtftMs !== null && sseModel !== null)) {
                await reader.cancel().catch(() => {});
                break;
              }
            }
            if (carry.trim().startsWith('data:') && streamTtftMs === null) {
              streamTtftMs = Math.round(performance.now() - streamStartedAt);
            }
          } finally {
            reader.releaseLock();
          }
        } else {
          const fallbackText = await readBoundedText(response);
          if (fallbackText && fallbackText.includes('data:')) {
            streamTtftMs = Math.round(performance.now() - streamStartedAt);
          }
        }
        streamTotalLatencyMs = Math.round(performance.now() - streamStartedAt);
        if (!modelReturned && sseModel) modelReturned = sseModel;
        const streamSwap = detectModelSwap(
          selectedModel,
          sseModel,
          response.headers.get(HEADER_WIRESEAL_SILENT_SWAP),
        );
        if (streamSwap === true) silentSwapDetected = true;
        if (!isSse) {
          checks.push({
            id: 'streaming-probe',
            name: 'SSE Streaming Probe',
            status: 'warn',
            detail: `HTTP 200 but content-type was "${contentType || 'missing'}" instead of text/event-stream`,
            latencyMs: streamTotalLatencyMs,
          });
        } else if (streamSwap === true) {
          checks.push({
            id: 'streaming-probe',
            name: 'SSE Streaming Probe',
            status: 'warn',
            detail: `SSE silent model swap: requested "${selectedModel}", streamed "${sseModel ?? 'unknown'}" (TTFT ${streamTtftMs ?? streamTotalLatencyMs}ms)`,
            latencyMs: streamTotalLatencyMs,
          });
        } else {
          checks.push({
            id: 'streaming-probe',
            name: 'SSE Streaming Probe',
            status: 'pass',
            detail: `SSE OK · TTFT ${streamTtftMs ?? streamTotalLatencyMs}ms · total ${streamTotalLatencyMs}ms`,
            latencyMs: streamTotalLatencyMs,
          });
        }
      }
    } catch (err) {
      streamTotalLatencyMs = Math.round(performance.now() - streamStartedAt);
      checks.push({
        id: 'streaming-probe',
        name: 'SSE Streaming Probe',
        status: 'fail',
        detail: `SSE probe failed: ${scrubSecret(err instanceof Error ? err.message : String(err), apiKey)}`,
        latencyMs: streamTotalLatencyMs,
      });
    } finally {
      clearTimeout(streamTimer);
    }
  }

  // 4. Cryptographic receipt verification (strict binding to headers & request SHA-256)
  let signatureValid: boolean | null = null;
  if (receiptHeaderNames.size === 0) {
    if (!effectiveApiKey) {
      checks.push({
        id: 'receipt-headers',
        name: 'Receipt Authenticity',
        status: 'skipped',
        detail: 'skipped (no receipt headers observed without an authenticated inference probe)',
        latencyMs: null,
      });
    } else {
      checks.push({
        id: 'receipt-headers',
        name: 'Receipt Authenticity',
        status: 'warn',
        detail: 'No X-Wireseal-Receipt* cryptographic receipt headers emitted',
        latencyMs: null,
      });
    }
  } else if (!jwksOutcome.jwks || jwksOutcome.jwks.keys.length === 0) {
    checks.push({
      id: 'receipt-headers',
      name: 'Receipt Authenticity',
      status: 'warn',
      detail: `Receipt headers present (${Array.from(receiptHeaderNames).join(', ')}), but no Ed25519 JWKS available to verify signature`,
      latencyMs: null,
    });
  } else {
    let candidateReceipt: z.infer<typeof WiresealReceiptSchema> | null = null;
    let inlineParseFailed = false;
    if (receiptState.inlineReceiptRaw !== null) {
      try {
        const decoded = decodeInlineReceipt(receiptState.inlineReceiptRaw);
        const parsed = WiresealReceiptSchema.safeParse(decoded);
        if (parsed.success) {
          candidateReceipt = parsed.data;
        } else {
          inlineParseFailed = true;
        }
      } catch {
        inlineParseFailed = true;
      }
    }

    if (inlineParseFailed) {
      signatureValid = false;
      checks.push({
        id: 'receipt-headers',
        name: 'Receipt Authenticity',
        status: 'fail',
        detail: 'Malformed X-Wireseal-Receipt header failed decode/schema verification',
        latencyMs: null,
      });
    } else {
      if (!candidateReceipt && receiptState.observedReceiptId) {
        const receiptUrl = `${urlValidation.originBase}/v1/receipts/${encodeURIComponent(receiptState.observedReceiptId)}`;
        for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
          if (attempt > 0) await sleepMs(retryDelays[attempt - 1] ?? 0);
          try {
            const { response } = await fetchWithTimeoutAndNoRedirect(
              fetchFn,
              receiptUrl,
              { method: 'GET', headers: { Accept: 'application/json' } },
              timeoutMs,
            );
            if (isRedirectStatus(response.status)) {
              await cancelBody(response);
              break;
            }
            if (response.status === 404 && attempt < retryDelays.length) {
              await cancelBody(response);
              continue;
            }
            if (response.ok) {
              const rawJson = await readBoundedJson(response);
              const wrapped = z.object({ receipt: WiresealReceiptSchema }).safeParse(rawJson);
              if (wrapped.success) {
                candidateReceipt = wrapped.data.receipt;
              } else {
                const bare = WiresealReceiptSchema.safeParse(rawJson);
                if (bare.success) candidateReceipt = bare.data;
              }
            } else {
              await cancelBody(response);
            }
            break;
          } catch {
            break;
          }
        }
      }

      if (candidateReceipt) {
        let bindingError: string | null = null;
        if (
          receiptState.observedReceiptId &&
          candidateReceipt.receiptId !== receiptState.observedReceiptId
        ) {
          bindingError = `Receipt ID mismatch: header "${receiptState.observedReceiptId}" vs payload "${candidateReceipt.receiptId}"`;
        } else if (
          receiptState.observedReceiptSig &&
          candidateReceipt.signature !== receiptState.observedReceiptSig
        ) {
          bindingError = 'Receipt signature mismatch between header and receipt payload';
        } else if (
          completionReceiptId &&
          completionRequestBody !== null &&
          candidateReceipt.receiptId === completionReceiptId
        ) {
          const expectedReqHash = await sha256Hex(completionRequestBody);
          if (candidateReceipt.requestSha256 !== expectedReqHash) {
            bindingError = 'Receipt requestSha256 does not match the audited completion request body';
          }
        }

        if (bindingError) {
          signatureValid = false;
          checks.push({
            id: 'receipt-headers',
            name: 'Receipt Authenticity',
            status: 'fail',
            detail: bindingError,
            latencyMs: null,
          });
        } else {
          const verifiedCandidate = candidateReceipt;
          const resolvedKeys = await resolvePublicKeys(jwksOutcome.jwks, verifiedCandidate.keyId);
          const matching = resolvedKeys.filter((k) => k.kid === verifiedCandidate.keyId);
          signatureValid = false;
          for (const keyEntry of matching) {
            if (await verifyReceipt(verifiedCandidate, keyEntry.key)) {
              signatureValid = true;
              break;
            }
          }
          if (signatureValid) {
            checks.push({
              id: 'receipt-headers',
              name: 'Receipt Authenticity',
              status: 'pass',
              detail: `Ed25519 receipt ${verifiedCandidate.receiptId} verified offline (kid ${verifiedCandidate.keyId})`,
              latencyMs: null,
            });
          } else {
            checks.push({
              id: 'receipt-headers',
              name: 'Receipt Authenticity',
              status: 'fail',
              detail: `Ed25519 receipt signature verification failed for ${verifiedCandidate.receiptId}`,
              latencyMs: null,
            });
          }
        }
      } else if (receiptState.observedReceiptSig) {
        checks.push({
          id: 'receipt-headers',
          name: 'Receipt Authenticity',
          status: 'warn',
          detail: `Receipt headers present (${Array.from(receiptHeaderNames).join(', ')}), but receipt body could not be retrieved to verify signature`,
          latencyMs: null,
        });
      } else {
        checks.push({
          id: 'receipt-headers',
          name: 'Receipt Authenticity',
          status: 'warn',
          detail: `Receipt header (${Array.from(receiptHeaderNames).join(', ')}) emitted without verifiable payload/signature`,
          latencyMs: null,
        });
      }
    }
  }

  // 5. Rate-limit header transparency
  const rlKeys = Object.keys(rateLimitHeaders);
  if (rlKeys.length > 0) {
    checks.push({
      id: 'rate-limit-headers',
      name: 'Rate-Limit Headers',
      status: 'pass',
      detail: rlKeys
        .sort()
        .map((k) => `${k}=${rateLimitHeaders[k]}`)
        .join(', '),
      latencyMs: null,
    });
  } else if (!modelsOutcome.headers && !effectiveApiKey) {
    checks.push({
      id: 'rate-limit-headers',
      name: 'Rate-Limit Headers',
      status: 'skipped',
      detail: 'skipped (no HTTP response received)',
      latencyMs: null,
    });
  } else {
    checks.push({
      id: 'rate-limit-headers',
      name: 'Rate-Limit Headers',
      status: 'warn',
      detail: 'No standard retry-after, ratelimit-*, or x-ratelimit-* headers exposed',
      latencyMs: null,
    });
  }

  return finalize({
    modelsCount: modelsOutcome.check.status === 'pass' ? modelsOutcome.models.length : null,
    modelProbed: effectiveApiKey ? selectedModel : null,
    modelReturned,
    silentSwapDetected,
    completionLatencyMs,
    streamTtftMs,
    streamTotalLatencyMs,
    receipt: {
      observed: receiptHeaderNames.size > 0,
      headersFound: Array.from(receiptHeaderNames),
      receiptId: receiptState.observedReceiptId,
      signatureValid,
      modelServed: receiptState.observedModelServed,
      upstreamProvider: receiptState.observedUpstreamProvider,
    },
    checkpointTreeSize: checkpointOutcome.treeSize,
  });
}

export function formatAuditResult(result: AuditResult, noColor?: boolean): string {
  const s = createStyler(noColor);
  const lines: string[] = [];
  const badge = result.ok
    ? s.passBadge(`GRADE ${result.grade}`)
    : s.failBadge(`GRADE ${result.grade}`);
  lines.push(`${s.bold('wireseal-verify audit')}  ${badge}`);
  lines.push(formatDivider(s));
  lines.push(formatKvLine(s, 'Target URL', result.normalizedBaseUrl ?? result.targetUrl));
  lines.push(
    formatKvLine(
      s,
      'Scorecard',
      `${s.emerald(`${result.summary.pass} pass`)} · ${s.amber(`${result.summary.warn} warn`)} · ${s.red(`${result.summary.fail} fail`)} · ${s.dim(`${result.summary.skipped} skipped`)}`,
    ),
  );
  if (result.modelsCount !== null) {
    lines.push(formatKvLine(s, 'Models Listed', String(result.modelsCount)));
  }
  if (result.modelProbed) {
    lines.push(
      formatKvLine(
        s,
        'Model Probed',
        `${result.modelProbed}${result.modelReturned ? ` → ${result.modelReturned}` : ''}`,
      ),
    );
  }
  if (result.streamTtftMs !== null || result.completionLatencyMs !== null) {
    const parts: string[] = [];
    if (result.completionLatencyMs !== null) parts.push(`completion ${result.completionLatencyMs}ms`);
    if (result.streamTtftMs !== null) parts.push(`stream TTFT ${result.streamTtftMs}ms`);
    lines.push(formatKvLine(s, 'Latency', parts.join(' · ')));
  }
  lines.push(formatDivider(s));
  for (const check of result.checks) {
    const label =
      check.status === 'pass'
        ? s.emerald('PASS   ')
        : check.status === 'warn'
          ? s.amber('WARN   ')
          : check.status === 'fail'
            ? s.red('FAIL   ')
            : s.dim('SKIPPED');
    lines.push(`  [${label}] ${s.bold(check.name.padEnd(22))} ${check.detail}`);
  }
  lines.push(formatDivider(s));
  lines.push(formatKvLine(s, 'Next Step', s.bold(result.nextStep)));
  return lines.join('\n');
}
