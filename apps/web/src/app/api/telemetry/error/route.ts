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

function isExternalDomTranslationNoise(name: string, message: string): boolean {
  if (name !== 'NotFoundError') return false;
  return (
    (message.includes('removeChild') && message.includes('not a child of this node')) ||
    (message.includes('insertBefore') && message.includes('not a child of this node')) ||
    message.includes('The object can not be found here')
  );
}

export async function POST(request: Request) {
  const ip = extractClientIp(request);
  if (!checkRateLimit(ip, Date.now())) {
    return NextResponse.json(
      { error: 'Too many error reports.' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLen = Number(contentLengthHeader);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_PAYLOAD_BYTES) {
      return NextResponse.json(
        { error: 'Error payload exceeds 8 KB limit.' },
        { status: 413, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  let rawText = '';
  try {
    rawText = await request.text();
  } catch {
    return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  }

  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > MAX_PAYLOAD_BYTES) {
    return NextResponse.json(
      { error: 'Error payload exceeds 8 KB limit.' },
      { status: 413, headers: { 'Cache-Control': 'no-store' } },
    );
  }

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
  if (isExternalDomTranslationNoise(errorName, errorMessage)) {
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
      stack: sanitizeShortString(payload.stack, 4_096),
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
