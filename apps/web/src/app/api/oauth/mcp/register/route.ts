// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import {
  buildMcpOAuthCorsHeaders,
  isMcpOAuthDemoFallbackAllowed,
  registerDynamicMcpClient,
  type DynamicClientRegistrationInput,
} from '@/lib/mcp-oauth';

const CORS_HEADERS = buildMcpOAuthCorsHeaders('POST, OPTIONS');
const MAX_DCR_BODY_BYTES = 16 * 1024;
const DCR_RATE_WINDOW_MS = 60_000;
const DCR_RATE_MAX_PER_IP = 20;
const dcrIpHits = new Map<string, number[]>();

function isDcrRateLimited(ip: string, nowMs: number): boolean {
  const cutoff = nowMs - DCR_RATE_WINDOW_MS;
  const prev = dcrIpHits.get(ip);
  const recent = prev ? prev.filter((ts) => ts > cutoff) : [];
  if (recent.length >= DCR_RATE_MAX_PER_IP) {
    dcrIpHits.set(ip, recent);
    return true;
  }
  recent.push(nowMs);
  if (dcrIpHits.size > 1024) {
    const oldest = dcrIpHits.keys().next().value;
    if (oldest !== undefined) dcrIpHits.delete(oldest);
  }
  dcrIpHits.set(ip, recent);
  return false;
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}

export async function POST(request: Request) {
  const remoteIp =
    request.headers.get('cf-connecting-ip')?.trim() ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown';
  if (remoteIp !== 'unknown' && isDcrRateLimited(remoteIp, Date.now())) {
    return NextResponse.json(
      {
        error: 'invalid_client_metadata',
        error_description: 'Too many client registration requests. Retry shortly.',
      },
      {
        status: 429,
        headers: {
          ...CORS_HEADERS,
          'Cache-Control': 'no-store',
          'Retry-After': '60',
        },
      },
    );
  }

  const declaredLength = Number.parseInt(request.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_DCR_BODY_BYTES) {
    return NextResponse.json(
      {
        error: 'invalid_client_metadata',
        error_description: 'Client registration metadata exceeds the 16 KB limit.',
      },
      {
        status: 413,
        headers: {
          ...CORS_HEADERS,
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  let body: unknown;
  try {
    const rawText = await request.text();
    if (new TextEncoder().encode(rawText).byteLength > MAX_DCR_BODY_BYTES) {
      return NextResponse.json(
        {
          error: 'invalid_client_metadata',
          error_description: 'Client registration metadata exceeds the 16 KB limit.',
        },
        {
          status: 413,
          headers: {
            ...CORS_HEADERS,
            'Cache-Control': 'no-store',
          },
        },
      );
    }
    body = JSON.parse(rawText) as unknown;
  } catch {
    return NextResponse.json(
      {
        error: 'invalid_client_metadata',
        error_description: 'Request body must be valid JSON.',
      },
      {
        status: 400,
        headers: {
          ...CORS_HEADERS,
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json(
      {
        error: 'invalid_client_metadata',
        error_description: 'Client registration metadata must be a JSON object.',
      },
      {
        status: 400,
        headers: {
          ...CORS_HEADERS,
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  const requestUrl = new URL(request.url);
  const allowDemoFallback = await isMcpOAuthDemoFallbackAllowed(request.headers, requestUrl);
  const result = await registerDynamicMcpClient(body as DynamicClientRegistrationInput, {
    allowDemoFallback,
  });

  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.error,
        error_description: result.error_description,
      },
      {
        status: result.status,
        headers: {
          ...CORS_HEADERS,
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  return NextResponse.json(result.client, {
    status: 201,
    headers: {
      ...CORS_HEADERS,
      'Cache-Control': 'no-store',
    },
  });
}
