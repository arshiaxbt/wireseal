// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { readBoundedText } from '@wireseal/shared';
import { boundaryReport } from '@/lib/error-report';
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

async function readBoundedPayloadText(request: Request, maxBytes: number) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (request.signal.aborted) cancel();
  request.signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 5_000);
  try {
    const { rawResponseBody } = await readBoundedText(new Response(request.body, { headers: request.headers }), {
      maxBytes, signal: controller.signal,
    });
    return { ok: true, text: rawResponseBody } as const;
  } catch (error) {
    return { ok: false, reason: error instanceof RangeError ? 'too_large' : 'read_error' } as const;
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener('abort', cancel);
  }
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

  const report = boundaryReport(payload);
  if (!report) {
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
    const { name, stack, route, digest, source } = report;
    const errorObj = Object.assign(new Error(), { name, stack });
    const reportPromise = captureSentryException(dsn, errorObj, {
      service: 'wireseal-web',
      environment: environment ?? process.env.NODE_ENV ?? 'production',
      release,
      level: 'error',
      omitExceptionDetails: true,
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
