// SPDX-License-Identifier: AGPL-3.0-only
import { once } from 'node:events';
import http from 'node:http';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { diagnosticErrorType } from '@wireseal/shared/telemetry/sentry';
import type { GatewayBindings } from './env.js';
import { createGatewayApp } from './index.js';
import { getSigningKeyMaterial } from './lib/signing.js';
import { createStandaloneSsrfSafeFetch } from './lib/standalone-ssrf-fetch.js';

const SHUTDOWN_TIMEOUT_MS = 8_000;
const MAX_REQUEST_BODY_BYTES = 12 * 1024 * 1024;

// Only string bindings used by the gateway. Never forward provider API keys from the host.
const PASSTHROUGH_BINDINGS = [
  'FEATUREFLIP_SERVER_KEY',
  'TLOG_ORIGIN', 'WIRESEAL_ED25519_PREVIOUS_PUBLIC_KEYS_JSON', 'OPENROUTER_BASE_URL',
  'OPENROUTER_MODELS_URL', 'NVIDIA_NIM_BASE_URL', 'NVIDIA_NIM_MODELS_URL',
  'GOOGLE_GEMINI_BASE_URL', 'GROQ_BASE_URL', 'KILO_GATEWAY_BASE_URL', 'KILO_GATEWAY_MODELS_URL',
  'CLOUDFLARE_AI_BASE_URL', 'REQUESTY_BASE_URL', 'REQUESTY_MODELS_URL', 'COHERE_BASE_URL',
  'VAAYA_BASE_URL', 'VAAYA_MODELS_URL', 'CLOD_BASE_URL', 'CLOD_MODELS_URL',
  'FREEINFERENCE_BASE_URL', 'FREEINFERENCE_MODELS_URL', 'ORCAROUTER_BASE_URL',
  'ORCAROUTER_MODELS_URL', 'BAZAARLINK_BASE_URL', 'BAZAARLINK_MODELS_URL',
  'NOUS_PORTAL_BASE_URL', 'NOUS_PORTAL_MODELS_URL', 'AMD_TOKEN_FACTORY_BASE_URL',
  'MODELSCOPE_BASE_URL', 'MODELSCOPE_MODELS_URL', 'COARENA_BASE_URL', 'COARENA_MODELS_URL',
  'KADO_BASE_URL', 'KADO_MODELS_URL', 'AIHORDE_BASE_URL', 'AIHORDE_MODELS_URL',
  'BLOCKRUN_BASE_URL', 'BLOCKRUN_MODELS_URL', 'MUNITO_BASE_URL', 'MUNITO_MODELS_URL',
  'TOKENROUTER_BASE_URL', 'DL_NEW_BASE_URL', 'KITANI_BASE_URL', 'KITANI_MODELS_URL',
  'TOKENHARBOR_BASE_URL', 'ZRO_BASE_URL', 'WATERFALL_BASE_URL', 'WATERFALL_MODELS_URL',
  'LLMTR_BASE_URL', 'LLMTR_MODELS_URL', 'GONKA_BASE_URL', 'GONKA_MODELS_URL',
  'RUNCRATE_BASE_URL', 'RUNCRATE_MODELS_URL', 'ROUTEWAY_BASE_URL', 'ROUTEWAY_MODELS_URL',
  'MERKIUM_BASE_URL', 'OPENTYPHOON_BASE_URL', 'OPENTYPHOON_MODELS_URL', 'PLUGSKY_BASE_URL',
  'PLUGSKY_MODELS_URL', 'MALIBU_BASE_URL', 'MALIBU_MODELS_URL', 'SYNAP402_BASE_URL',
  'SYNAP402_MODELS_URL', 'MOONDREAM_BASE_URL', 'MOONDREAM_MODELS_URL', 'INPHERIO_BASE_URL',
  'INPHERIO_MODELS_URL', 'SILICONFLOW_BASE_URL', 'SILICONFLOW_MODELS_URL', 'LLM_KIWI_BASE_URL',
  'Z_AI_BASE_URL', 'CLOUDFLARE_OAUTH_CLIENT_SECRET', 'KADO_OAUTH_CLIENT_SECRET',
  'KILO_OAUTH_TOKEN_URL', 'CLOUDFLARE_OAUTH_TOKEN_URL', 'KADO_OAUTH_TOKEN_URL',
  'USER_DEFAULT_RPD', 'USER_DEFAULT_TPD', 'CF_ACCOUNT_ID', 'CF_AE_API_TOKEN', 'CF_AE_DATASET',
] as const satisfies readonly (keyof GatewayBindings)[];

export function buildStandaloneBindings(env: NodeJS.ProcessEnv): GatewayBindings {
  const selfHostKey = env.WIRESEAL_SELFHOST_API_KEY?.trim();
  const signingKey = env.WIRESEAL_ED25519_PRIVATE_KEY?.trim();
  const rawEnvironment = env.ENVIRONMENT?.trim();
  // Default standalone posture strictly to 'production' (never 'dev'), using the dedicated
  // ALLOW_EPHEMERAL_SIGNING_KEY flag when self-hosting without a pre-generated Ed25519 keypair.
  const effectiveEnvironment = rawEnvironment || 'production';
  const allowEphemeral =
    env.ALLOW_EPHEMERAL_SIGNING_KEY?.trim() || (signingKey ? undefined : 'true');

  return {
    ...Object.fromEntries(PASSTHROUGH_BINDINGS.flatMap((name) =>
      env[name] ? [[name, env[name]]] : [])),
    ENVIRONMENT: effectiveEnvironment,
    ...(allowEphemeral ? { ALLOW_EPHEMERAL_SIGNING_KEY: allowEphemeral } : {}),
    RECEIPT_STORE_DRIVER: env.RECEIPT_STORE_DRIVER?.trim() || 'memory',
    ...(env.RECEIPT_PERSIST_SAMPLE_RATE
      ? { RECEIPT_PERSIST_SAMPLE_RATE: env.RECEIPT_PERSIST_SAMPLE_RATE }
      : {}),
    WIRESEAL_ORIGIN: env.WIRESEAL_ORIGIN?.trim() || 'localhost/transparency/v1',
    ...(env.WEB_APP_URL ? { WEB_APP_URL: env.WEB_APP_URL } : {}),
    ...(signingKey ? { WIRESEAL_ED25519_PRIVATE_KEY: signingKey } : {}),
    WIRESEAL_ED25519_KEY_ID: env.WIRESEAL_ED25519_KEY_ID?.trim() || 'wireseal-selfhost-v1',
    ...(env.WIRESEAL_ED25519_ADDITIONAL_PUBLIC_JWKS
      ? { WIRESEAL_ED25519_ADDITIONAL_PUBLIC_JWKS: env.WIRESEAL_ED25519_ADDITIONAL_PUBLIC_JWKS }
      : {}),
    ...(env.WIRESEAL_BYOK_MASTER_KEY
      ? { WIRESEAL_BYOK_MASTER_KEY: env.WIRESEAL_BYOK_MASTER_KEY }
      : {}),
    ...(selfHostKey ? { WIRESEAL_SELFHOST_API_KEY: selfHostKey } : {}),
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
  const pending = new Set<Promise<unknown>>();
  return {
    waitUntil(promise: Promise<unknown>) {
      const tracked = Promise.resolve(promise).catch((err) => {
        console.error('[wireseal-standalone] background task error:', diagnosticErrorType(err));
      });
      pending.add(tracked);
      void tracked.finally(() => pending.delete(tracked));
    },
    async drain() {
      while (pending.size) await Promise.all(pending);
    },
    passThroughOnException() {
      // No-op outside Cloudflare Workers
    },
    props: {},
  };
}

class PayloadTooLargeError extends Error {}

async function readNodeRequestBody(req: http.IncomingMessage, pathname: string): Promise<Uint8Array | undefined> {
  const method = (req.method ?? 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return undefined;

  const limit = pathname === '/v1/audio/transcriptions' ? 25 * 1024 * 1024 : MAX_REQUEST_BODY_BYTES;
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.byteLength;
    if (totalBytes > limit) {
      throw new PayloadTooLargeError(`Request payload exceeds maximum ${limit / 1024 / 1024} MiB standalone limit.`);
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
  const rawPort = procEnv.PORT?.trim() || '8787';
  const port = options?.port ?? Number(rawPort);
  // Only programmatic callers can request an ephemeral port.
  const invalidEnvPort = options?.port === undefined && (!/^\d+$/.test(rawPort) || port === 0);
  if (invalidEnvPort || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }
  const host = (options?.host ?? procEnv.HOST)?.trim() || '0.0.0.0';
  const displayHost = host.includes(':') ? `[${host}]` : host;
  const bindings = buildStandaloneBindings(procEnv);
  if (procEnv.WIRESEAL_SELFHOST_API_KEY && (bindings.WIRESEAL_SELFHOST_API_KEY?.length ?? 0) < 16) {
    throw new Error('WIRESEAL_SELFHOST_API_KEY must be at least 16 characters.');
  }
  const app = createGatewayApp({
    standalone: true,
    userOutboundFetchImpl: createStandaloneSsrfSafeFetch({ requireHttps: true }),
  });
  const execCtx = createStandaloneExecutionContext();
  let closing: Promise<void> | undefined;

  app.get('/ready', async (c) => {
    const signingReady = await getSigningKeyMaterial(bindings).then(
      () => true,
      () => false,
    );
    const ok = signingReady && !closing;
    return c.json({ ok }, ok ? 200 : 503, { 'Cache-Control': 'no-store' });
  });

  function logListening(runtime: string, boundPort: number) {
    console.log(
      `[wireseal-gateway] listening on http://${displayHost}:${boundPort} (runtime=${runtime}, env=${bindings.ENVIRONMENT}, receipts=${bindings.RECEIPT_STORE_DRIVER})`,
    );
    if (!bindings.WIRESEAL_ED25519_PRIVATE_KEY && bindings.ALLOW_EPHEMERAL_SIGNING_KEY === 'true') {
      console.log(
        '[wireseal-gateway] using ephemeral Ed25519 signing key; set WIRESEAL_ED25519_PRIVATE_KEY to pin a persistent keypair.',
      );
    }
    return boundPort;
  }

  const handleFetch = async (request: Request): Promise<Response> => {
    return app.fetch(request, bindings, execCtx as unknown as ExecutionContext);
  };

  // Native Bun runtime fast path (Bun.serve)
  const bunRuntime = (globalThis as {
    Bun?: { serve?: (cfg: unknown) => { port: number; stop: () => Promise<void> } };
  }).Bun;
  if (bunRuntime && typeof bunRuntime.serve === 'function') {
    const server = bunRuntime.serve({
      hostname: host,
      port,
      fetch: handleFetch,
    });
    return {
      ready: Promise.resolve(logListening('bun', server.port)),
      close: () => (closing ??= Promise.resolve(server.stop()).then(execCtx.drain)),
    };
  }

  // Standard Node.js 20+ HTTP server with streaming SSE support
  const server = http.createServer(async (req, res) => {
    function fail(err: unknown, status: 413 | 500 | 502) {
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) {
        res.destroy(err instanceof Error ? err : new Error('Response stream failed'));
        return;
      }
      // Discard the failed representation's length, encoding, cache and receipt headers.
      for (const name of res.getHeaderNames()) res.removeHeader(name);
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({
        error: {
          message: err instanceof PayloadTooLargeError ? err.message :
            status === 502 ? 'Gateway response stream failed' : 'Internal server error',
          type: status === 413 ? 'invalid_request_error' : 'server_error',
          code: status === 413 ? 'payload_too_large' : 'standalone_error',
        },
      }));
    }

    try {
      const originHost = req.headers.host;
      if (!req.url?.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\') ||
          !originHost || !/^(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])(?::\d{1,5})?$/i.test(originHost)) {
        res.writeHead(400).end();
        return;
      }
      const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
      let url: URL;
      try {
        url = new URL(`${proto}://${originHost}${req.url}`);
      } catch {
        res.writeHead(400).end();
        return;
      }
      const controller = new AbortController();
      res.once('close', () => {
        if (!res.writableFinished) controller.abort();
      });
      const body = await readNodeRequestBody(req, url.pathname);
      const webReq = new Request(url, {
        method: req.method ?? 'GET',
        signal: controller.signal,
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
      nodeStream.once('error', (err) => fail(err, 502));
      if (res.destroyed) nodeStream.destroy();
      else {
        res.once('close', () => nodeStream.destroy());
        nodeStream.pipe(res);
      }
    } catch (err) {
      fail(err, err instanceof PayloadTooLargeError ? 413 : 500);
    }
  });

  server.listen({ port, host, ipv6Only: false });
  const ready = once(server, 'listening').then(() => {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No TCP listener');
    return logListening('node', address.port);
  });

  async function drain() {
    // close() may be called before DNS resolution or after a failed bind.
    try {
      await ready;
    } catch {
      return;
    }
    let timer: NodeJS.Timeout | undefined;
    const stopped = new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    try {
      await Promise.race([
        stopped.then(execCtx.drain),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            server.closeAllConnections();
            reject(new Error('Standalone shutdown timed out.'));
          }, SHUTDOWN_TIMEOUT_MS);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  return { ready, close: () => (closing ??= drain()) };
}

// Only the CLI owns process signals. Embedded servers are closed by their caller.
if (process.env.WIRESEAL_STANDALONE_AUTOSTART !== 'false' && !process.env.VITEST) {
  const server = startStandaloneServer();
  server.ready.catch((err: NodeJS.ErrnoException) => {
    console.error('[wireseal-gateway] listen failed:', err.code);
    process.exitCode = 1;
  });
  const shutdown = () => {
    void server.close().then(
      () => process.exit(0),
      () => {
        console.error('[wireseal-gateway] shutdown failed or timed out.');
        process.exit(1);
      },
    );
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
