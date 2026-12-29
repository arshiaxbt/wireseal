// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { captureSentryException } from '@wireseal/shared/telemetry/sentry';
import { getCloudflareExecutionContext, readRuntimeEnvVar } from '@/lib/runtime-env';

const MAX_PAYLOAD_BYTES = 8 * 1024;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_PER_IP = 20;
const MAX_TRACKED_IPS = 2_000;

interface IpWindowBucket {
  count: number;
  resetAt: number;
}

const ipBuckets = new Map<string, IpWindowBucket>();

function extractClientIp(request: Request): string {
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  const xff = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (xff) return xff;
  return 'local';
}

function checkRateLimit(ip: string, now: number): boolean {
  if (ipBuckets.size >= MAX_TRACKED_IPS) {
    for (const [key, bucket] of ipBuckets) {
      if (bucket.resetAt <= now) {
        ipBuckets.delete(key);
      }
    }
    if (ipBuckets.size >= MAX_TRACKED_IPS) {
      ipBuckets.clear();
    }
  }

  const existing = ipBuckets.get(ip);
  if (!existing || existing.resetAt <= now) {
    ipBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }

  if (existing.count >= RATE_LIMIT_MAX_PER_IP) {
    return false;
  }

  existing.count += 1;
  return true;
}

function sanitizeShortString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

const RSC_CONNECTION_CLOSED_RE = /^Connection closed\.?$/i;
const DB_OR_SERVER_STACK_RE = /(?:neon|postgres|drizzle|pg-core|database|sql|@wireseal\/db)/i;

function isExternalDomTranslationNoise(name: string, message: string): boolean {
  if (name !== 'NotFoundError') return false;
  return (
    (message.includes('removeChild') && message.includes('not a child of this node')) ||
    (message.includes('insertBefore') && message.includes('not a child of this node')) ||
    message.includes('The object can not be found here')
  );
}

function isClientAbortedRscFlightNoise(
  name: string,
  message: string,
  stack: string | undefined,
  payload: Record<string, unknown>,
): boolean {
  if (stack && DB_OR_SERVER_STACK_RE.test(stack)) return false;

  const trimmed = message.trim();
  const isFlightConnectionClosed =
    (name === 'Error' || name === 'ClientError') && RSC_CONNECTION_CLOSED_RE.test(trimmed);
  if (isFlightConnectionClosed) {
    return true;
  }

  const hiddenOrUnloading =
    payload.documentHidden === true || payload.pageUnloading === true;
  if (
    hiddenOrUnloading &&
    (name === 'AbortError' ||
      /^(?:The operation was aborted\.?|signal is aborted without reason|Load failed|Failed to fetch)$/i.test(
        trimmed,
      ))
  ) {
    return true;
  }

  return false;
}

async function readBoundedPayloadText(
  request: Request,
  maxBytes: number,
): Promise<
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: 'too_large' | 'read_error' }
> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLen = Number(contentLengthHeader);
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      return { ok: false, reason: 'too_large' };
    }
  }

  const reader = request.body?.getReader();
  if (!reader) {
    try {
      const text = await request.text();
      if (new TextEncoder().encode(text).byteLength > maxBytes) {
        return { ok: false, reason: 'too_large' };
      }
      return { ok: true, text };
    } catch {
      return { ok: false, reason: 'read_error' };
    }
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, reason: 'too_large' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, reason: 'read_error' };
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}

export async function POST(request: Request) {
  const ip = extractClientIp(request);
  if (!checkRateLimit(ip, Date.now())) {
    return NextResponse.json(
      { error: 'Too many error reports.' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const readResult = await readBoundedPayloadText(request, MAX_PAYLOAD_BYTES);
  if (!readResult.ok) {
    if (readResult.reason === 'too_large') {
      return NextResponse.json(
        { error: 'Error payload exceeds 8 KB limit.' },
        { status: 413, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  }

  const rawText = readResult.text;

  let payload: Record<string, unknown> = {};
  if (rawText.trim()) {
    try {
      const parsed = JSON.parse(rawText) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        payload = parsed as Record<string, unknown>;
      }
    } catch {
      return NextResponse.json(
        { error: 'Malformed JSON body.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  const errorName = sanitizeShortString(payload.name, 128) ?? 'ClientError';
  const errorMessage = sanitizeShortString(payload.message, 1_024) ?? 'Uncaught client error';
  const errorStack = sanitizeShortString(payload.stack, 4_096);
  if (
    isExternalDomTranslationNoise(errorName, errorMessage) ||
    isClientAbortedRscFlightNoise(errorName, errorMessage, errorStack, payload)
  ) {
    return new NextResponse(null, {
      status: 204,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const [dsn, environment, release] = await Promise.all([
    readRuntimeEnvVar('SENTRY_DSN'),
    readRuntimeEnvVar('ENVIRONMENT'),
    readRuntimeEnvVar('SENTRY_RELEASE'),
  ]);

  if (dsn) {
    const errorObj = {
      name: errorName,
      message: errorMessage,
      stack: errorStack,
    };
    const route = sanitizeShortString(payload.route, 256);
    const digest = sanitizeShortString(payload.digest, 128);
    const source = sanitizeShortString(payload.source, 64) ?? 'error-boundary';

    const reportPromise = captureSentryException(dsn, errorObj, {
      service: 'wireseal-web',
      environment: environment ?? process.env.NODE_ENV ?? 'production',
      release,
      level: 'error',
      route,
      tags: {
        source,
        ...(digest ? { digest } : {}),
      },
    }).catch(() => false);

    const ctx = await getCloudflareExecutionContext();
    if (ctx) {
      ctx.waitUntil(reportPromise);
    } else {
      await reportPromise;
    }
  }

  return new NextResponse(null, {
    status: 204,
    headers: { 'Cache-Control': 'no-store' },
  });
}
