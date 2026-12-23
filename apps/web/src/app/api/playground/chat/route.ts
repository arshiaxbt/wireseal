// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { getPublicApiBaseUrl } from '@/lib/utils';

/**
 * Wireseal V2 enforces 100% Zero-Operator-AI-Spend:
 * No server-side playground proxy or operator AI keys exist in apps/web.
 * Callers connect directly to the Wireseal Edge Gateway with their own wsl_live_ key.
 */
export async function POST() {
  const apiBase = getPublicApiBaseUrl();
  return NextResponse.json(
    {
      error:
        'The hosted playground was removed in Wireseal V2 to guarantee Zero-Operator-AI-Spend. Mint your free wsl_live_ key at /keys and send requests directly to the gateway.',
      gateway: `${apiBase}/v1/chat/completions`,
      connect: '/connect',
    },
    { status: 410, headers: { 'Cache-Control': 'no-store' } },
  );
}
