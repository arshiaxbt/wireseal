// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import {
  buildMcpOAuthCorsHeaders,
  isMcpOAuthDemoFallbackAllowed,
  registerDynamicMcpClient,
  type DynamicClientRegistrationInput,
} from '@/lib/mcp-oauth';

const CORS_HEADERS = buildMcpOAuthCorsHeaders('POST, OPTIONS');

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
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
