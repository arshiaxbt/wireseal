// SPDX-License-Identifier: Apache-2.0
import dns from 'node:dns/promises';
import { isIP } from 'node:net';
import { z } from 'zod';
import {
  HEADER_WIRESEAL_MODEL_SERVED,
  HEADER_WIRESEAL_RECEIPT_ID,
  HEADER_WIRESEAL_SIGNATURE,
  HEADER_WIRESEAL_SILENT_SWAP,
  HEADER_WIRESEAL_UPSTREAM_PROVIDER,
  verifyCheckpoint,
  verifyReceipt,
  WiresealReceiptSchema,
} from '@wireseal/shared';
import { resolvePublicKeys, type FetchLike } from '../lib/http.js';
import type { WiresealPublicJwks } from '../lib/public-types.js';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';

export const DEFAULT_AUDIT_TIMEOUT_MS = 10_000;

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
]);

function scrubSecret(text: string, secret: string | undefined): string {
  if (!secret || secret.length < 4) return text;
  return text.split(secret).join('[REDACTED]');
}

function stripIpv6Brackets(hostname: string): string {
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function parseMappedIpv4(lower: string): string | null {
  const dottedMatch = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (dottedMatch?.[1] && isIP(dottedMatch[1]) === 4) {
    return dottedMatch[1];
  }
  const hexMatch = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hexMatch?.[1] && hexMatch[2]) {
    const hi = Number.parseInt(hexMatch[1], 16);
    const lo = Number.parseInt(hexMatch[2], 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  return null;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (lower === '0:0:0:0:0:0:0:0' || lower === '0:0:0:0:0:0:0:1') return true;
  const mappedV4 = parseMappedIpv4(lower);
  if (mappedV4) return isPrivateOrReservedIpv4(mappedV4);
  const firstHextet = lower.split(':')[0] ?? '';
  if (/^(fc|fd)[0-9a-f]{2}$/.test(firstHextet)) return true; // fc00::/7 ULA
  if (/^fe[89ab][0-9a-f]$/.test(firstHextet)) return true; // fe80::/10 link-local
  if (firstHextet.startsWith('ff')) return true; // multicast
  return false;
}

/**
 * Returns `true` when `hostname` targets loopback, private RFC1918/ULA,
 * link-local, cloud metadata, or local-only DNS names.
 */
export function isBlockedAuditHost(hostname: string): boolean {
  const clean = stripIpv6Brackets(hostname.trim().toLowerCase()).replace(/\.$/, '');
  if (!clean) return true;
  if (
    clean === 'localhost' ||
    clean.endsWith('.localhost') ||
    clean.endsWith('.local') ||
    clean.endsWith('.internal') ||
    clean === 'metadata' ||
    clean === 'metadata.google.internal'
  ) {
    return true;
  }
  const ipKind = isIP(clean);
  if (ipKind === 4) return isPrivateOrReservedIpv4(clean);
  if (ipKind === 6) return isPrivateOrReservedIpv6(clean);
  return false;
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
      reason: `Invalid URL: "${trimmed}" (expected http:// or https:// URL)`,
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
      origin: null,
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

function collectRateLimitHeaders(
  headers: Headers,
  target: Record<string, string>,
): void {
  headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === 'retry-after' || lower.startsWith('x-ratelimit-')) {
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
      headers.get('x-wireseal-receipt-signature') ??
      headers.get(HEADER_WIRESEAL_SIGNATURE),
    modelServed: headers.get(HEADER_WIRESEAL_MODEL_SERVED),
    upstreamProvider: headers.get(HEADER_WIRESEAL_UPSTREAM_PROVIDER),
    silentSwapHeader: headers.get(HEADER_WIRESEAL_SILENT_SWAP),
  };
}

function normalizeModelComparable(model: string): string {
  return model.trim().toLowerCase().split(':')[0] ?? model.trim().toLowerCase();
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
  const reqNorm = normalizeModelComparable(requested);
  if (WIRESEAL_ROUTER_ALIASES.has(reqNorm)) {
    return false;
  }
  return reqNorm !== normalizeModelComparable(returned);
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

async function fetchJsonModels(
  fetchFn: FetchLike,
  apiV1Base: string,
  originBase: string,
  endsWithV1: boolean,
  apiKey: string | undefined,
  timeoutMs: number,
): Promise<{
  readonly check: AuditCheckItem;
  readonly models: readonly string[];
  readonly headers: Headers | null;
}> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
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
        await response.text().catch(() => {});
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        await response.text().catch(() => {});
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
        await response.text().catch(() => {});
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
      const raw: unknown = await response.json().catch(() => null);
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
            detail: `HTTP ${response.status} at ${url}, but response did not match OpenAI { data: [{ id }] } shape`,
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
      lastError = scrubSecret(err instanceof Error ? err.message : String(err), apiKey);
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
  apiKey: string | undefined,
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
        await response.text().catch(() => {});
        continue;
      }
      const raw: unknown = await response.json().catch(() => null);
      const parsed = AnyJwksSchema.safeParse(raw);
      if (!parsed.success) {
        continue;
      }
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
      if (parsed.data.keys.length > 0) {
        foundNonEd25519 = true;
      }
    } catch (err) {
      const msg = scrubSecret(err instanceof Error ? err.message : String(err), apiKey);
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

  if (foundNonEd25519) {
    return {
      check: {
        id: 'jwks',
        name: 'JWKS Signing Keys',
        status: 'warn',
        detail: 'JWKS found, but no Ed25519 keys published for Wireseal receipt verification',
        latencyMs: lastLatency || null,
      },
      jwks: null,
    };
  }

  return {
    check: {
      id: 'jwks',
      name: 'JWKS Signing Keys',
      status: 'warn',
      detail: 'No /.well-known/wireseal-jwks.json or /.well-known/jwks.json published',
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
  apiKey: string | undefined,
): Promise<{ readonly check: AuditCheckItem; readonly treeSize: number | null }> {
  const candidates = Array.from(
    new Set([
      `${originBase}/v1/transparency/checkpoint`,
      `${origin}/.well-known/wireseal-checkpoint`,
    ]),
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
        await response.text().catch(() => {});
        continue;
      }
      const contentType = response.headers.get('content-type') ?? '';
      const rawText = await response.text();
      let note: string | null = null;
      if (contentType.includes('application/json') || rawText.trimStart().startsWith('{')) {
        const parsed = z.object({ note: z.string().min(1) }).safeParse(
          (() => {
            try {
              return JSON.parse(rawText);
            } catch {
              return null;
            }
          })(),
        );
        if (parsed.success) note = parsed.data.note;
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
      const msg = scrubSecret(err instanceof Error ? err.message : String(err), apiKey);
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
  if (host === 'localhost' || host === '127.0.0.1' || base.includes(':4000') || host.includes('litellm')) {
    return 'npx @wireseal/cli migrate --from litellm';
  }
  return 'npx @wireseal/cli migrate --from openrouter';
}

export async function runAudit(options: AuditCommandOptions): Promise<AuditResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const allowLocal = options.allowLocal === true;
  const timeoutMs = options.timeoutMs ?? DEFAULT_AUDIT_TIMEOUT_MS;
  const apiKey = options.apiKey?.trim() || undefined;
  const apiKeyProvided = Boolean(apiKey);
  const checks: AuditCheckItem[] = [];
  const rateLimitHeaders: Record<string, string> = {};
  const receiptHeaderNames = new Set<string>();

  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120_000) {
    throw new Error('--timeout-ms must be an integer between 100 and 120000.');
  }

  const urlValidation = validateAuditBaseUrl(options.url, allowLocal);
  const nextStep = suggestMigrateCommand(urlValidation);

  const finalize = (overrides: {
    readonly modelsCount?: number | null;
    readonly modelProbed?: string | null;
    readonly modelReturned?: string | null;
    readonly silentSwapDetected?: boolean | null;
    readonly completionLatencyMs?: number | null;
    readonly streamTtftMs?: number | null;
    readonly streamTotalLatencyMs?: number | null;
    readonly receipt?: AuditReceiptSummary;
    readonly checkpointTreeSize?: number | null;
  } = {}): AuditResult => {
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
      targetUrl: options.url,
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

  if (!urlValidation.ok || !urlValidation.origin || !urlValidation.originBase || !urlValidation.apiV1Base) {
    checks.push({
      id: 'url-ssrf-guard',
      name: 'URL & SSRF Guard',
      status: 'fail',
      detail: scrubSecret(urlValidation.reason ?? 'Invalid target URL', apiKey),
      latencyMs: null,
    });
    return finalize();
  }

  // When running against the real network without `--allow-local`, also reject DNS
  // records that resolve to loopback, private, link-local, or cloud-metadata IPs.
  if (!options.fetchFn && !allowLocal && urlValidation.hostname && isIP(stripIpv6Brackets(urlValidation.hostname)) === 0) {
    try {
      const addresses = await dns.lookup(urlValidation.hostname, { all: true });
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
    } catch {
      // Allow DNS failures to surface naturally through the endpoint probes.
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
      apiKey,
      timeoutMs,
    ),
    probeJwks(fetchFn, urlValidation.origin, timeoutMs, apiKey),
  ]);

  checks.push(modelsOutcome.check);
  let inlineReceiptRaw: string | null = null;
  let observedReceiptId: string | null = null;
  let observedReceiptSig: string | null = null;
  let observedModelServed: string | null = null;
  let observedUpstreamProvider: string | null = null;
  let observedSilentSwapHeader: string | null = null;

  const absorbHeaders = (headers: Headers | null): void => {
    if (!headers) return;
    collectRateLimitHeaders(headers, rateLimitHeaders);
    const r = collectReceiptHeaders(headers, receiptHeaderNames);
    inlineReceiptRaw ??= r.inlineReceipt;
    observedReceiptId ??= r.receiptId;
    observedReceiptSig ??= r.signature;
    observedModelServed ??= r.modelServed;
    observedUpstreamProvider ??= r.upstreamProvider;
    observedSilentSwapHeader ??= r.silentSwapHeader;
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
    (modelsOutcome.models.includes('wireseal/fast')
      ? 'wireseal/fast'
      : modelsOutcome.models[0]) ||
    'wireseal/fast';

  let modelReturned: string | null = null;
  let silentSwapDetected: boolean | null = null;
  let completionLatencyMs: number | null = null;
  let streamTtftMs: number | null = null;
  let streamTotalLatencyMs: number | null = null;

  if (!apiKey) {
    checks.push({
      id: 'completion-probe',
      name: 'Model Honesty Probe',
      status: 'skipped',
      detail: 'skipped (no API key; pass --api-key or set WIRESEAL_API_KEY / OPENAI_API_KEY)',
      latencyMs: null,
    });
    checks.push({
      id: 'streaming-probe',
      name: 'SSE Streaming Probe',
      status: 'skipped',
      detail: 'skipped (no API key)',
      latencyMs: null,
    });
  } else {
    const completionsUrl = `${urlValidation.apiV1Base}/chat/completions`;
    const reqHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    };

    // 3a. Deterministic non-streaming completion probe
    try {
      const { response, latencyMs } = await fetchWithTimeoutAndNoRedirect(
        fetchFn,
        completionsUrl,
        {
          method: 'POST',
          headers: reqHeaders,
          body: JSON.stringify({
            model: selectedModel,
            messages: [{ role: 'user', content: 'Reply with OK.' }],
            max_tokens: 16,
            temperature: 0,
            stream: false,
          }),
        },
        timeoutMs,
      );
      completionLatencyMs = latencyMs;
      absorbHeaders(response.headers);
      if (isRedirectStatus(response.status)) {
        checks.push({
          id: 'completion-probe',
          name: 'Model Honesty Probe',
          status: 'fail',
          detail: `Blocked HTTP ${response.status} redirect from /chat/completions`,
          latencyMs,
        });
      } else if (response.status === 429) {
        const retryAfter = response.headers.get('retry-after');
        await response.text().catch(() => {});
        checks.push({
          id: 'completion-probe',
          name: 'Model Honesty Probe',
          status: 'warn',
          detail: `HTTP 429 rate limited${retryAfter ? ` (retry-after: ${retryAfter}s)` : ''}`,
          latencyMs,
        });
      } else if (!response.ok) {
        await response.text().catch(() => {});
        checks.push({
          id: 'completion-probe',
          name: 'Model Honesty Probe',
          status: 'fail',
          detail: `HTTP ${response.status} from /chat/completions`,
          latencyMs,
        });
      } else {
        const rawJson: unknown = await response.json().catch(() => null);
        const bodyParsed = z
          .object({ model: z.string().min(1).optional() })
          .passthrough()
          .safeParse(rawJson);
        modelReturned =
          (bodyParsed.success ? bodyParsed.data.model : undefined) ??
          observedModelServed ??
          null;
        silentSwapDetected = detectModelSwap(
          selectedModel,
          modelReturned,
          response.headers.get(HEADER_WIRESEAL_SILENT_SWAP) ?? observedSilentSwapHeader,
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

    // 3b. SSE streaming probe measuring TTFT and total latency
    const streamController = new AbortController();
    const streamTimer = setTimeout(() => streamController.abort(), timeoutMs);
    const streamStartedAt = performance.now();
    try {
      const response = await fetchFn(completionsUrl, {
        method: 'POST',
        headers: { ...reqHeaders, Accept: 'text/event-stream' },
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
        streamTotalLatencyMs = Math.round(performance.now() - streamStartedAt);
        checks.push({
          id: 'streaming-probe',
          name: 'SSE Streaming Probe',
          status: 'fail',
          detail: `Blocked HTTP ${response.status} redirect from streaming /chat/completions`,
          latencyMs: streamTotalLatencyMs,
        });
      } else if (response.status === 429) {
        await response.text().catch(() => {});
        streamTotalLatencyMs = Math.round(performance.now() - streamStartedAt);
        checks.push({
          id: 'streaming-probe',
          name: 'SSE Streaming Probe',
          status: 'warn',
          detail: 'HTTP 429 rate limited during SSE probe',
          latencyMs: streamTotalLatencyMs,
        });
      } else if (!response.ok) {
        await response.text().catch(() => {});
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
        let streamText = '';
        let sseModel: string | null = null;
        if (response.body) {
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let carry = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;
            const decoded = decoder.decode(value, { stream: true });
            carry += decoded;
            streamText += decoded;
            const lines = carry.split('\n');
            carry = lines.pop() ?? '';
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith('data:')) continue;
              const payload = trimmed.slice(5).trim();
              if (!payload || payload === '[DONE]') continue;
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
          }
          if (carry.trim().startsWith('data:') && streamTtftMs === null) {
            streamTtftMs = Math.round(performance.now() - streamStartedAt);
          }
        } else {
          streamText = await response.text();
          if (streamText.includes('data:')) {
            streamTtftMs = Math.round(performance.now() - streamStartedAt);
          }
        }
        streamTotalLatencyMs = Math.round(performance.now() - streamStartedAt);
        if (!modelReturned && sseModel) {
          modelReturned = sseModel;
        }
        const streamSwap = detectModelSwap(
          selectedModel,
          sseModel,
          response.headers.get(HEADER_WIRESEAL_SILENT_SWAP),
        );
        if (streamSwap === true) {
          silentSwapDetected = true;
        }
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

  // 4. Cryptographic receipt verification
  let signatureValid: boolean | null = null;
  if (receiptHeaderNames.size === 0) {
    if (!apiKey) {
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
    if (inlineReceiptRaw) {
      try {
        const decoded = decodeInlineReceipt(inlineReceiptRaw);
        const parsed = WiresealReceiptSchema.safeParse(decoded);
        if (parsed.success) candidateReceipt = parsed.data;
      } catch {
        // fallback to receipt ID lookup below
      }
    }
    if (!candidateReceipt && observedReceiptId) {
      try {
        const { response } = await fetchWithTimeoutAndNoRedirect(
          fetchFn,
          `${urlValidation.originBase}/v1/receipts/${encodeURIComponent(observedReceiptId)}`,
          { method: 'GET', headers: { Accept: 'application/json' } },
          timeoutMs,
        );
        if (response.ok) {
          const rawJson: unknown = await response.json().catch(() => null);
          const wrapped = z.object({ receipt: WiresealReceiptSchema }).safeParse(rawJson);
          if (wrapped.success) {
            candidateReceipt = wrapped.data.receipt;
          } else {
            const bare = WiresealReceiptSchema.safeParse(rawJson);
            if (bare.success) candidateReceipt = bare.data;
          }
        }
      } catch {
        // keep signatureValid null when lookup endpoint is unreachable
      }
    }
    if (candidateReceipt) {
      const resolvedKeys = await resolvePublicKeys(jwksOutcome.jwks, candidateReceipt.keyId);
      const matching = resolvedKeys.filter((k) => k.kid === candidateReceipt.keyId);
      signatureValid = false;
      for (const keyEntry of matching) {
        if (await verifyReceipt(candidateReceipt, keyEntry.key)) {
          signatureValid = true;
          break;
        }
      }
      if (signatureValid) {
        checks.push({
          id: 'receipt-headers',
          name: 'Receipt Authenticity',
          status: 'pass',
          detail: `Ed25519 receipt ${candidateReceipt.receiptId} verified offline (kid ${candidateReceipt.keyId})`,
          latencyMs: null,
        });
      } else {
        checks.push({
          id: 'receipt-headers',
          name: 'Receipt Authenticity',
          status: 'fail',
          detail: `Ed25519 receipt signature verification failed for ${candidateReceipt.receiptId}`,
          latencyMs: null,
        });
      }
    } else if (observedReceiptSig) {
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
  } else if (!modelsOutcome.headers && !apiKey) {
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
      detail: 'No standard retry-after or x-ratelimit-* headers exposed',
      latencyMs: null,
    });
  }

  return finalize({
    modelsCount: modelsOutcome.check.status === 'pass' ? modelsOutcome.models.length : null,
    modelProbed: apiKey ? selectedModel : null,
    modelReturned,
    silentSwapDetected,
    completionLatencyMs,
    streamTtftMs,
    streamTotalLatencyMs,
    receipt: {
      observed: receiptHeaderNames.size > 0,
      headersFound: Array.from(receiptHeaderNames),
      receiptId: observedReceiptId,
      signatureValid,
      modelServed: observedModelServed,
      upstreamProvider: observedUpstreamProvider,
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
