// SPDX-License-Identifier: AGPL-3.0-only
import dns from 'node:dns';
import dnsPromises from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { validateSsrfHostname } from '@wireseal/shared';

export type StandaloneDnsLookupFn = (
  hostname: string,
  options: dns.LookupOptions,
) => Promise<readonly dns.LookupAddress[]>;

export interface CreateStandaloneSsrfSafeFetchOptions {
  /** Reject plain `http://` URLs (default: `true`). */
  readonly requireHttps?: boolean;
  /** Custom DNS resolver (primarily for deterministic unit tests). */
  readonly dnsLookupFn?: StandaloneDnsLookupFn;
  /** Optional transport override for unit tests asserting `lookup` / `servername` behavior. */
  readonly requestFn?: typeof https.request;
}

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

function stripIpv6Brackets(host: string): string {
  return host.trim().replace(/^\[|\]$/g, '');
}

const defaultDnsLookup: StandaloneDnsLookupFn = async (hostname) => {
  const result = await dnsPromises.lookup(hostname, { all: true, family: 0 });
  return Array.isArray(result) ? result : [result];
};

function toAbortError(reason: unknown): Error {
  if (reason instanceof Error) return reason;
  const err = new Error(typeof reason === 'string' && reason ? reason : 'Request aborted');
  err.name = 'AbortError';
  return err;
}

function bodyToBuffer(body: BodyInit | null | undefined): Buffer | null {
  if (body === null || body === undefined) return null;
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  throw new TypeError('Unsupported request body type for DNS-pinned outbound fetch.');
}

/**
 * Zero-dependency Node.js DNS-pinned SSRF-safe `fetch` for self-hosted gateways.
 *
 * - Enforces HTTPS-only (unless explicitly disabled by caller options).
 * - Validates both the literal hostname and EVERY resolved A/AAAA address inside
 *   Node's socket-connect `lookup` hook using `validateSsrfHostname()`, failing closed
 *   on empty results, lookup errors, or any private/loopback/link-local/reserved IP.
 * - Uses `agent: false` so sockets are never reused across DNS transitions.
 * - Preserves TLS SNI (`servername`) for domain HTTPS targets and never follows redirects.
 *
 * IMPORTANT: Only import this module from `standalone.ts` (never from Cloudflare Worker routes).
 */
export function createStandaloneSsrfSafeFetch(
  options: CreateStandaloneSsrfSafeFetchOptions = {},
): typeof globalThis.fetch {
  const requireHttps = options.requireHttps ?? true;
  const dnsLookupFn = options.dnsLookupFn ?? defaultDnsLookup;

  return async (input, init = {}) => {
    if (init.signal?.aborted) {
      throw toAbortError(init.signal.reason);
    }

    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new SsrfBlockedError('Invalid outbound URL.');
    }

    if (parsed.protocol !== 'https:' && (requireHttps || parsed.protocol !== 'http:')) {
      throw new SsrfBlockedError(
        requireHttps ? 'Outbound URL must use https://.' : `Unsupported protocol "${parsed.protocol}".`,
      );
    }

    const hostname = stripIpv6Brackets(parsed.hostname);
    if (!validateSsrfHostname(hostname).safe) {
      throw new SsrfBlockedError('Outbound target host is blocked by SSRF policy.');
    }

    const transport =
      options.requestFn ?? (parsed.protocol === 'https:' ? https.request : http.request);
    const headers: Record<string, string> = {};
    const sourceHeaders =
      init.headers ?? (input instanceof Request ? input.headers : undefined);
    if (sourceHeaders) {
      new Headers(sourceHeaders).forEach((value, key) => {
        headers[key] = value;
      });
    }

    const method = (
      init.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    const bodyBuffer = bodyToBuffer(init.body);
    if (bodyBuffer && !headers['content-length']) {
      headers['content-length'] = String(bodyBuffer.byteLength);
    }

    const lookup: http.RequestOptions['lookup'] = (host, opts, callback) => {
      const lookupHost = stripIpv6Brackets(host);
      const literalFamily = isIP(lookupHost);
      if (literalFamily !== 0) {
        if (!validateSsrfHostname(lookupHost).safe) {
          callback(new SsrfBlockedError('Outbound target IP is blocked by SSRF policy.'), '', 4);
          return;
        }
        const addr: dns.LookupAddress = { address: lookupHost, family: literalFamily };
        if (opts && opts.all) {
          callback(null, [addr]);
        } else {
          callback(null, addr.address, addr.family);
        }
        return;
      }

      if (!validateSsrfHostname(lookupHost).safe) {
        callback(new SsrfBlockedError('Outbound target host is blocked by SSRF policy.'), '', 4);
        return;
      }

      void dnsLookupFn(lookupHost, { all: true, family: 0 }).then(
        (addresses) => {
          if (!addresses || addresses.length === 0) {
            callback(new SsrfBlockedError('DNS lookup returned no addresses.'), '', 4);
            return;
          }

          const normalized: dns.LookupAddress[] = [];
          for (const entry of addresses) {
            const addr = stripIpv6Brackets(entry.address);
            const family = isIP(addr);
            if (family === 0 || !validateSsrfHostname(addr).safe) {
              callback(
                new SsrfBlockedError('Outbound target resolves to a blocked IP address.'),
                '',
                4,
              );
              return;
            }
            normalized.push({ address: addr, family });
          }

          const requestedFamily = opts?.family === 4 || opts?.family === 6 ? opts.family : 0;
          const matching =
            requestedFamily === 0
              ? normalized
              : normalized.filter((entry) => entry.family === requestedFamily);
          if (matching.length === 0) {
            callback(
              new SsrfBlockedError('DNS lookup returned no usable addresses for requested IP family.'),
              '',
              4,
            );
            return;
          }

          if (opts && opts.all) {
            callback(null, matching);
          } else {
            const first = matching[0]!;
            callback(null, first.address, first.family);
          }
        },
        (err) => {
          callback(
            err instanceof SsrfBlockedError
              ? err
              : err instanceof Error
                ? err
                : new Error(String(err)),
            '',
            4,
          );
        },
      );
    };

    const port = parsed.port || (parsed.protocol === 'https:' ? 443 : 80);

    return await new Promise<Response>((resolve, reject) => {
      let settled = false;
      const fail = (err: unknown): void => {
        if (settled) return;
        settled = true;
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      const req = transport(
        {
          protocol: parsed.protocol,
          hostname,
          port,
          path: `${parsed.pathname}${parsed.search}`,
          method,
          headers,
          agent: false,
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
          for (const [key, value] of Object.entries(res.headers)) {
            if (value === undefined) continue;
            if (Array.isArray(value)) {
              for (const item of value) resHeaders.append(key, item);
            } else {
              resHeaders.set(key, value);
            }
          }
          const status = res.statusCode ?? 500;
          const noBodyStatus =
            status === 204 || status === 205 || status === 304 || (status >= 300 && status < 400);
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
                      // stream already cancelled
                    }
                  });
                  res.once('error', (err) => {
                    try {
                      controller.error(err);
                    } catch {
                      // stream already cancelled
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
          const abortErr = toAbortError(init.signal.reason);
          req.destroy(abortErr);
          fail(abortErr);
          return;
        }
        const onAbort = (): void => {
          req.destroy(toAbortError(init.signal?.reason));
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
