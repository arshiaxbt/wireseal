// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import {
  buildMcpOAuthCorsHeaders,
  exchangeMcpAuthorizationCode,
  isMcpOAuthDemoFallbackAllowed,
  resolveMcpOAuthOrigins,
  type ExchangeMcpTokenInput,
} from '@/lib/mcp-oauth';

const CORS_HEADERS = buildMcpOAuthCorsHeaders('POST, OPTIONS');
const TOKEN_RESPONSE_HEADERS = {
  ...CORS_HEADERS,
  'Cache-Control': 'no-store',
  Pragma: 'no-cache',
};

function readStringField(obj: Record<string, unknown>, key: string): string | null {
  const val = obj[key];
  return typeof val === 'string' ? val : null;
}

function extractClientIdFromBasicAuth(authHeader: string | null): string | null {
  if (!authHeader) return null;
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(authHeader.trim());
  if (!match || !match[1]) return null;
  try {
    const decoded = atob(match[1]);
    const colonIdx = decoded.indexOf(':');
    const rawId = colonIdx === -1 ? decoded : decoded.slice(0, colonIdx);
    const trimmed = decodeURIComponent(rawId).trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

const MAX_TOKEN_BODY_BYTES = 16 * 1024;

async function readBoundedText(request: Request, maxBytes: number): Promise<string | null> {
  const declaredLength = Number.parseInt(request.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return null;
  }
  const reader = request.body?.getReader();
  if (!reader) {
    const text = await request.text();
    return new TextEncoder().encode(text).byteLength <= maxBytes ? text : null;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

async function parseTokenRequestBody(request: Request): Promise<ExchangeMcpTokenInput | null> {
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  let text: string | null;
  try {
    text = await readBoundedText(request, MAX_TOKEN_BODY_BYTES);
  } catch {
    return null;
  }

  if (text === null) {
    return null;
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: ExchangeMcpTokenInput;
  if (contentType.includes('application/json') || (!contentType.includes('x-www-form-urlencoded') && trimmed.startsWith('{'))) {
    try {
      const json = JSON.parse(trimmed) as unknown;
      if (!json || typeof json !== 'object' || Array.isArray(json)) {
        return null;
      }
      const rec = json as Record<string, unknown>;
      parsed = {
        grant_type: readStringField(rec, 'grant_type'),
        code: readStringField(rec, 'code'),
        redirect_uri: readStringField(rec, 'redirect_uri'),
        client_id: readStringField(rec, 'client_id'),
        code_verifier: readStringField(rec, 'code_verifier'),
        resource: readStringField(rec, 'resource'),
        refresh_token: readStringField(rec, 'refresh_token'),
        claim_token: readStringField(rec, 'claim_token'),
        subject_token: readStringField(rec, 'subject_token'),
      };
    } catch {
      return null;
    }
  } else {
    const params = new URLSearchParams(trimmed);
    parsed = {
      grant_type: params.get('grant_type'),
      code: params.get('code'),
      redirect_uri: params.get('redirect_uri'),
      client_id: params.get('client_id'),
      code_verifier: params.get('code_verifier'),
      resource: params.get('resource'),
      refresh_token: params.get('refresh_token'),
      claim_token: params.get('claim_token'),
      subject_token: params.get('subject_token'),
    };
  }

  if (!parsed.client_id) {
    const basicClientId = extractClientIdFromBasicAuth(request.headers.get('authorization'));
    if (basicClientId) {
      return { ...parsed, client_id: basicClientId };
    }
  }

  return parsed;
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}

export async function POST(request: Request) {
  const payload = await parseTokenRequestBody(request);
  if (!payload) {
    return NextResponse.json(
      {
        error: 'invalid_request',
        error_description: 'Token request body must be application/x-www-form-urlencoded or application/json.',
      },
      { status: 400, headers: TOKEN_RESPONSE_HEADERS },
    );
  }

  const requestUrl = new URL(request.url);
  const [{ mcpResource }, allowDemoFallback] = await Promise.all([
    resolveMcpOAuthOrigins(requestUrl),
    isMcpOAuthDemoFallbackAllowed(request.headers, requestUrl),
  ]);

  const result = await exchangeMcpAuthorizationCode(payload, mcpResource, {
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
        headers:
          result.retryAfterSeconds !== undefined
            ? {
                ...TOKEN_RESPONSE_HEADERS,
                'Retry-After': String(result.retryAfterSeconds),
              }
            : TOKEN_RESPONSE_HEADERS,
      },
    );
  }

  return NextResponse.json(
    {
      access_token: result.access_token,
      token_type: result.token_type,
      scope: result.scope,
    },
    { status: 200, headers: TOKEN_RESPONSE_HEADERS },
  );
}
