// SPDX-License-Identifier: AGPL-3.0-only
import { captureSentryException } from '@wireseal/shared/telemetry/sentry';

const NEXT_MALFORMED_ROUTER_STATE_RE = /The router state header was sent but could not be parsed/i;
const NEXT_MISSING_SERVER_ACTION_RE = /Failed to find Server Action/i;
const RSC_CONNECTION_CLOSED_RE = /^Connection closed\.?$/i;
const CLIENT_ABORT_MESSAGE_RE = /^(?:The operation was aborted\.?|signal is aborted without reason|BodyStreamBuffer was aborted)$/i;
const DB_OR_SERVER_STACK_RE = /(?:neon|postgres|drizzle|pg-core|database|sql|@wireseal\/db)/i;

export function isExternalNextProtocolNoise(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;

  const record = err as {
    readonly digest?: unknown;
    readonly name?: unknown;
    readonly message?: unknown;
    readonly stack?: unknown;
  };
  if (typeof record.digest === 'string') {
    const digest = record.digest;
    if (
      digest === 'NEXT_NOT_FOUND' ||
      digest === 'NEXT_REDIRECT' ||
      digest.startsWith('NEXT_REDIRECT;') ||
      digest === 'NEXT_HTTP_ERROR_FALLBACK;404' ||
      digest.startsWith('NEXT_HTTP_ERROR_FALLBACK;404;')
    ) {
      return true;
    }
  }

  const stack = typeof record.stack === 'string' ? record.stack : '';

  if (typeof record.message === 'string') {
    const isPlainError = record.name === undefined || record.name === 'Error';
    if (
      isPlainError &&
      (NEXT_MALFORMED_ROUTER_STATE_RE.test(record.message) ||
        NEXT_MISSING_SERVER_ACTION_RE.test(record.message))
    ) {
      return true;
    }

    // Client-aborted RSC Flight stream disconnect (e.g. tab closed/backgrounded mid-navigation)
    if (
      isPlainError &&
      RSC_CONNECTION_CLOSED_RE.test(record.message.trim()) &&
      !DB_OR_SERVER_STACK_RE.test(stack)
    ) {
      return true;
    }

    if (
      (record.name === 'AbortError' || CLIENT_ABORT_MESSAGE_RE.test(record.message.trim())) &&
      !DB_OR_SERVER_STACK_RE.test(stack)
    ) {
      return true;
    }
  } else if (record.name === 'AbortError' && !DB_OR_SERVER_STACK_RE.test(stack)) {
    return true;
  }

  return false;
}

export async function register() {
  // No-op registration hook required by Next.js instrumentation entrypoint
}

export async function onRequestError(
  err: unknown,
  request: {
    readonly path: string;
    readonly method: string;
    readonly headers: Record<string, string | string[] | undefined>;
  },
  context: {
    readonly routerKind?: string;
    readonly routePath?: string;
    readonly routeType?: string;
  },
) {
  try {
    if (isExternalNextProtocolNoise(err)) return;

    let dsn =
      typeof process !== 'undefined' && process.env?.SENTRY_DSN
        ? process.env.SENTRY_DSN.trim()
        : '';
    let environment =
      (typeof process !== 'undefined' &&
        (process.env?.ENVIRONMENT?.trim() || process.env?.NODE_ENV)) ||
      'production';
    if (!dsn) {
      try {
        const { readRuntimeEnvVar } = await import('@/lib/runtime-env');
        dsn = (await readRuntimeEnvVar('SENTRY_DSN')) ?? '';
        environment = (await readRuntimeEnvVar('ENVIRONMENT')) ?? environment;
      } catch {
        // Fallback silently outside Cloudflare Worker context
      }
    }
    if (!dsn) return;

    await captureSentryException(dsn, err, {
      service: 'wireseal-web',
      environment,
      release: '5.4.0',
      route: context.routePath || 'unknown',
      omitExceptionDetails: true,
      tags: {
        method: /^(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(request.method) ? request.method : 'other',
        routerKind: context.routerKind ?? 'app',
        routeType: context.routeType ?? 'unknown',
      },
    });
  } catch {
    // Telemetry must never crash Next.js request handling
  }
}
