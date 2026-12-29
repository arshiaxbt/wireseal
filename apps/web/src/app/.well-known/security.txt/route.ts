// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';

const SECURITY_TXT = [
  'Contact: mailto:security@wireseal.dev',
  'Contact: https://github.com/arshiaxbt/wireseal/security/advisories/new',
  'Expires: 2027-12-25T00:00:00.000Z',
  'Preferred-Languages: en, fa',
  'Canonical: https://wireseal.dev/.well-known/security.txt',
  'Policy: https://wireseal.dev/security',
  'Acknowledgments: https://github.com/arshiaxbt/wireseal/security/advisories',
  '',
].join('\n');

const SECURITY_TXT_HEADERS = {
  'Content-Type': 'text/plain; charset=utf-8',
  'Cache-Control': 'public, max-age=3600, s-maxage=86400',
  'Access-Control-Allow-Origin': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Robots-Tag': 'noindex, follow',
} as const;

export function GET() {
  return new NextResponse(SECURITY_TXT, {
    status: 200,
    headers: SECURITY_TXT_HEADERS,
  });
}

export function HEAD() {
  return new NextResponse(null, {
    status: 200,
    headers: SECURITY_TXT_HEADERS,
  });
}
