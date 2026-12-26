// SPDX-License-Identifier: AGPL-3.0-only
import http from 'node:http';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import type { GatewayBindings } from './env.js';
import { createGatewayApp } from './index.js';

const MAX_REQUEST_BODY_BYTES = 12 * 1024 * 1024;

export function buildStandaloneBindings(env: NodeJS.ProcessEnv): GatewayBindings {
  const hasSigningKey = Boolean(env.WIRESEAL_ED25519_PRIVATE_KEY?.trim());
  const rawEnvironment = env.ENVIRONMENT?.trim();
  // Default standalone posture strictly to 'production' (never 'dev'), using the dedicated
  // ALLOW_EPHEMERAL_SIGNING_KEY flag when self-hosting without a pre-generated Ed25519 keypair.
  const effectiveEnvironment = rawEnvironment || 'production';
  const allowEphemeral =
    env.ALLOW_EPHEMERAL_SIGNING_KEY?.trim() || (hasSigningKey ? undefined : 'true');

  return {
    ENVIRONMENT: effectiveEnvironment,
    ...(allowEphemeral ? { ALLOW_EPHEMERAL_SIGNING_KEY: allowEphemeral } : {}),
    RECEIPT_STORE_DRIVER: env.RECEIPT_STORE_DRIVER?.trim() || 'memory',
    ...(env.RECEIPT_PERSIST_SAMPLE_RATE
      ? { RECEIPT_PERSIST_SAMPLE_RATE: env.RECEIPT_PERSIST_SAMPLE_RATE }
      : {}),
    WIRESEAL_ORIGIN: env.WIRESEAL_ORIGIN?.trim() || 'localhost/transparency/v1',
    ...(env.WEB_APP_URL ? { WEB_APP_URL: env.WEB_APP_URL } : {}),
    ...(env.WIRESEAL_ED25519_PRIVATE_KEY
      ? { WIRESEAL_ED25519_PRIVATE_KEY: env.WIRESEAL_ED25519_PRIVATE_KEY }
      : {}),
    WIRESEAL_ED25519_KEY_ID: env.WIRESEAL_ED25519_KEY_ID?.trim() || 'wireseal-selfhost-v1',
    ...(env.WIRESEAL_ED25519_ADDITIONAL_PUBLIC_JWKS
      ? { WIRESEAL_ED25519_ADDITIONAL_PUBLIC_JWKS: env.WIRESEAL_ED25519_ADDITIONAL_PUBLIC_JWKS }
      : {}),
    ...(env.WIRESEAL_BYOK_MASTER_KEY
      ? { WIRESEAL_BYOK_MASTER_KEY: env.WIRESEAL_BYOK_MASTER_KEY }
      : {}),
    ...(env.WIRESEAL_SELFHOST_API_KEY
      ? { WIRESEAL_SELFHOST_API_KEY: env.WIRESEAL_SELFHOST_API_KEY }
      : {}),
    ...(env.WIRESEAL_INTERNAL_SECRET
      ? { WIRESEAL_INTERNAL_SECRET: env.WIRESEAL_INTERNAL_SECRET }
      : {}),
    ...(env.INTERNAL_VERIFIER_SECRET
      ? { INTERNAL_VERIFIER_SECRET: env.INTERNAL_VERIFIER_SECRET }
      : {}),
    ...(env.SENTRY_DSN ? { SENTRY_DSN: env.SENTRY_DSN } : {}),
    ...(env.TURNSTILE_SECRET_KEY ? { TURNSTILE_SECRET_KEY: env.TURNSTILE_SECRET_KEY } : {}),
    ...(env.DATABASE_URL ? { DATABASE_URL: env.DATABASE_URL } : {}),
    ...(env.GLOBAL_DAILY_REQUEST_BUDGET
      ? { GLOBAL_DAILY_REQUEST_BUDGET: env.GLOBAL_DAILY_REQUEST_BUDGET }
      : {}),
    ...(env.GLOBAL_DAILY_TOKEN_BUDGET
      ? { GLOBAL_DAILY_TOKEN_BUDGET: env.GLOBAL_DAILY_TOKEN_BUDGET }
      : {}),
    ...(env.USER_DEFAULT_RPM ? { USER_DEFAULT_RPM: env.USER_DEFAULT_RPM } : {}),
    ...(env.USER_BYOK_RPM ? { USER_BYOK_RPM: env.USER_BYOK_RPM } : {}),
  };
}

function createStandaloneExecutionContext() {
  const pending: Promise<unknown>[] = [];
  return {
    waitUntil(promise: Promise<unknown>) {
      const tracked = Promise.resolve(promise).catch((err) => {
        console.error('[wireseal-standalone] background task error:', err);
      });
      pending.push(tracked);
      void tracked.finally(() => {
        const idx = pending.indexOf(tracked);
        if (idx >= 0) pending.splice(idx, 1);
      });
    },
    passThroughOnException() {
      // No-op outside Cloudflare Workers
    },
    props: {},
  };
}

async function readNodeRequestBody(req: http.IncomingMessage): Promise<Uint8Array | undefined> {
  const method = (req.method ?? 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return undefined;

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.byteLength;
    if (totalBytes > MAX_REQUEST_BODY_BYTES) {
      throw new Error('Request payload exceeds maximum 12 MiB standalone limit.');
    }
    chunks.push(buf);
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : undefined;
}

function toWebHeaders(raw: http.IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, value);
    }
  }
  return headers;
}

export function startStandaloneServer(options?: {
  readonly port?: number;
  readonly host?: string;
  readonly env?: NodeJS.ProcessEnv;
}) {
  const procEnv = options?.env ?? process.env;
  const port = Number(options?.port ?? procEnv.PORT ?? 8787);
  const host = options?.host ?? procEnv.HOST ?? '0.0.0.0';
  const bindings = buildStandaloneBindings(procEnv);
  const app = createGatewayApp();
  const execCtx = createStandaloneExecutionContext();

  const handleFetch = async (request: Request): Promise<Response> => {
    return app.fetch(request, bindings, execCtx as unknown as ExecutionContext);
  };

  // Native Bun runtime fast path (Bun.serve)
  const bunRuntime = (globalThis as { Bun?: { serve?: (cfg: unknown) => { stop?: () => void } } }).Bun;
  if (bunRuntime && typeof bunRuntime.serve === 'function') {
    const server = bunRuntime.serve({
      hostname: host,
      port,
      fetch: handleFetch,
    });
    console.log(
      `[wireseal-gateway] listening on http://${host}:${port} (runtime=bun, env=${bindings.ENVIRONMENT}, receipts=${bindings.RECEIPT_STORE_DRIVER})`,
    );
    if (!bindings.WIRESEAL_ED25519_PRIVATE_KEY) {
      console.log(
        '[wireseal-gateway] using ephemeral Ed25519 signing key; set WIRESEAL_ED25519_PRIVATE_KEY to pin a persistent keypair.',
      );
    }
    return {
      close: () => Promise.resolve(server.stop?.()),
    };
  }

  // Standard Node.js 20+ HTTP server with streaming SSE support
  const server = http.createServer(async (req, res) => {
    try {
      const fallbackHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
      const originHost = req.headers.host || `${fallbackHost}:${port}`;
      const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
      const url = `${proto}://${originHost}${req.url ?? '/'}`;
      const body = await readNodeRequestBody(req);
      const webReq = new Request(url, {
        method: req.method ?? 'GET',
        headers: toWebHeaders(req.headers),
        ...(body !== undefined ? { body: Buffer.from(body) } : {}),
      });

      const webRes = await handleFetch(webReq);
      res.statusCode = webRes.status;
      webRes.headers.forEach((val, key) => {
        res.setHeader(key, val);
      });

      if (!webRes.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(webRes.body as unknown as NodeWebReadableStream);
      nodeStream.on('error', () => {
        if (!res.writableEnded) res.end();
      });
      nodeStream.pipe(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Internal server error';
      const status = msg.includes('12 MiB') ? 413 : 500;
      if (!res.headersSent) {
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(
          JSON.stringify({
            error: {
              message: msg,
              type: status === 413 ? 'invalid_request_error' : 'server_error',
              code: status === 413 ? 'payload_too_large' : 'standalone_error',
            },
          }),
        );
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  server.listen(port, host, () => {
    console.log(
      `[wireseal-gateway] listening on http://${host}:${port} (runtime=node, env=${bindings.ENVIRONMENT}, receipts=${bindings.RECEIPT_STORE_DRIVER})`,
    );
    if (!bindings.WIRESEAL_ED25519_PRIVATE_KEY) {
      console.log(
        '[wireseal-gateway] using ephemeral Ed25519 signing key; set WIRESEAL_ED25519_PRIVATE_KEY to pin a persistent keypair.',
      );
    }
  });

  const shutdown = () => {
    server.close(() => {
      process.exit(0);
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  return {
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

if (process.env.WIRESEAL_STANDALONE_AUTOSTART !== 'false' && !process.env.VITEST) {
  startStandaloneServer();
}
