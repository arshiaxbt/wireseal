// SPDX-License-Identifier: AGPL-3.0-only
import { sha256Hex } from '@wireseal/shared';
import { apikey, createNeonHttpDb } from '@wireseal/db';
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { buildMcpOAuthCorsHeaders } from '@/lib/mcp-oauth';
import { getCloudflareEnv, readRuntimeEnvVar } from '@/lib/runtime-env';

const CORS_HEADERS = buildMcpOAuthCorsHeaders('POST, OPTIONS');
const REVOKE_RESPONSE_HEADERS = {
  ...CORS_HEADERS,
  'Cache-Control': 'no-store',
  Pragma: 'no-cache',
};

const MAX_REVOKE_BODY_BYTES = 16 * 1024;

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

async function parseTokenField(request: Request): Promise<string | null> {
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  let text: string | null;
  try {
    text = await readBoundedText(request, MAX_REVOKE_BODY_BYTES);
  } catch {
    return null;
  }
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  if (
    contentType.includes('application/json') ||
    (!contentType.includes('x-www-form-urlencoded') && trimmed.startsWith('{'))
  ) {
    try {
      const json = JSON.parse(trimmed) as unknown;
      if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
      const val = (json as Record<string, unknown>).token;
      return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
    } catch {
      return null;
    }
  }

  const params = new URLSearchParams(trimmed);
  const val = params.get('token')?.trim();
  return val && val.length > 0 ? val : null;
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}

/**
 * RFC 7009 OAuth 2.0 Token Revocation endpoint.
 * Revokes scoped Wireseal virtual keys (`wsl_live_...`) immediately across Neon Postgres and
 * edge KV caches. Per RFC 7009 Section 2.2, unknown or already-revoked tokens still return
 * HTTP 200 to prevent token existence oracle attacks.
 */
export async function POST(request: Request) {
  const token = await parseTokenField(request);
  if (!token) {
    return NextResponse.json(
      {
        error: 'invalid_request',
        error_description: 'Missing required parameter: token.',
      },
      { status: 400, headers: REVOKE_RESPONSE_HEADERS },
    );
  }

  if (token.startsWith('wsl_live_') && token.length >= 24 && token.length <= 256) {
    try {
      const keyHash = await sha256Hex(token);
      const [cfEnv, databaseUrl] = await Promise.all([
        getCloudflareEnv(),
        readRuntimeEnvVar('DATABASE_URL'),
      ]);
      if (!databaseUrl) {
        return NextResponse.json(
          {
            error: 'temporarily_unavailable',
            error_description: 'Database unavailable for token revocation.',
          },
          { status: 503, headers: REVOKE_RESPONSE_HEADERS },
        );
      }

      // 1. Revoke durably in Postgres FIRST (`enabled = false, revokedAt = now()`).
      // Unknown tokens simply match 0 rows and still return HTTP 200 per RFC 7009 §2.2.
      const db = createNeonHttpDb(databaseUrl);
      const now = new Date();
      await db
        .update(apikey)
        .set({ enabled: false, revokedAt: now, updatedAt: now })
        .where(eq(apikey.key, keyHash))
        .returning({ id: apikey.id });

      // 2. Purge BOTH KV key namespaces (`apikey:sha256:${hash}` used by Gateway + legacy `apikey:${hash}`).
      if (cfEnv?.GATEWAY_KV && typeof cfEnv.GATEWAY_KV.delete === 'function') {
        await Promise.all([
          cfEnv.GATEWAY_KV.delete(`apikey:sha256:${keyHash}`),
          cfEnv.GATEWAY_KV.delete(`apikey:${keyHash}`),
        ]);
      }
    } catch {
      return NextResponse.json(
        {
          error: 'temporarily_unavailable',
          error_description: 'Unable to complete token revocation right now. Please retry.',
        },
        { status: 503, headers: REVOKE_RESPONSE_HEADERS },
      );
    }
  }

  return NextResponse.json({ revoked: true }, { status: 200, headers: REVOKE_RESPONSE_HEADERS });
}
