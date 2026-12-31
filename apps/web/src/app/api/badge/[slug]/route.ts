// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { readRuntimeEnvVar } from '@/lib/runtime-env';
import { getPublicApiBaseUrl } from '@/lib/public-env';
import {
  isAllowedBadgeSlug,
  renderTrustBadgeSvg,
  TRUST_BADGE_HEADERS,
  type TrustBadgeSlug,
} from '@/lib/trust-badges';

export const dynamic = 'force-dynamic';

const NOT_FOUND_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'public, max-age=60',
  'X-Robots-Tag': 'noindex, nofollow',
} as const;

async function resolveStatusBadgeSpec(): Promise<{
  readonly label: string;
  readonly message: string;
  readonly color: string;
}> {
  const offlineDemo = await readRuntimeEnvVar('WIRESEAL_OFFLINE_DEMO');
  if (offlineDemo === 'true') {
    return { label: 'Wireseal', message: 'offline demo', color: '#52525b' };
  }

  const configuredBase = await readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL');
  const apiBase = (configuredBase || getPublicApiBaseUrl()).replace(/\/+$/, '');

  try {
    const res = await fetch(`${apiBase}/health`, {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(3000),
    });

    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      return { label: 'Wireseal', message: 'degraded', color: '#d97706' };
    }

    if (res.ok) {
      return { label: 'Wireseal', message: 'operational · Ed25519', color: '#059669' };
    }

    return { label: 'Wireseal', message: 'degraded', color: '#d97706' };
  } catch {
    return { label: 'Wireseal', message: 'status unavailable', color: '#52525b' };
  }
}

async function resolveBadgeSvg(slug: TrustBadgeSlug): Promise<string> {
  if (slug === 'zdr.svg') {
    return renderTrustBadgeSvg({
      label: 'Wireseal',
      message: ':zdr fail-closed · Ed25519',
      color: '#059669',
    });
  }
  if (slug === 'verified.svg') {
    return renderTrustBadgeSvg({
      label: 'Wireseal',
      message: 'Ed25519 · C2SP Merkle',
      color: '#059669',
    });
  }
  const statusSpec = await resolveStatusBadgeSpec();
  return renderTrustBadgeSvg(statusSpec);
}

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    },
  });
}

export async function HEAD(
  _request: Request,
  context: { readonly params: Promise<{ readonly slug: string }> },
) {
  const { slug } = await context.params;
  if (!isAllowedBadgeSlug(slug)) {
    return new NextResponse(null, { status: 404, headers: NOT_FOUND_HEADERS });
  }
  return new NextResponse(null, { status: 200, headers: TRUST_BADGE_HEADERS });
}

export async function GET(
  _request: Request,
  context: { readonly params: Promise<{ readonly slug: string }> },
) {
  const { slug } = await context.params;
  if (!isAllowedBadgeSlug(slug)) {
    return NextResponse.json(
      { error: 'Unknown trust badge slug.' },
      { status: 404, headers: NOT_FOUND_HEADERS },
    );
  }

  const svg = await resolveBadgeSvg(slug);
  return new NextResponse(svg, {
    status: 200,
    headers: TRUST_BADGE_HEADERS,
  });
}
