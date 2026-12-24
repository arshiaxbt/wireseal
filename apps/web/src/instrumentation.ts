// SPDX-License-Identifier: AGPL-3.0-only
import { captureSentryException } from '@wireseal/shared/telemetry/sentry';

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
      release: '5.1.0',
      route: context.routePath || request.path,
      tags: {
        method: request.method,
        routerKind: context.routerKind ?? 'app',
        routeType: context.routeType ?? 'unknown',
      },
    });
  } catch {
    // Telemetry must never crash Next.js request handling
  }
}
