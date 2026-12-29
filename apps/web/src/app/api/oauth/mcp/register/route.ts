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

async function readBoundedRequestText(
  request: Request,
  maxBytes: number,
): Promise<
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: 'too_large' | 'read_error' }
> {
  const declaredLength = Number.parseInt(request.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { ok: false, reason: 'too_large' };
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

  const readResult = await readBoundedRequestText(request, MAX_DCR_BODY_BYTES);
  if (!readResult.ok) {
    if (readResult.reason === 'too_large') {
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

  let body: unknown;
  try {
    body = JSON.parse(readResult.text) as unknown;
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
