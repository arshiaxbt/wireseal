// SPDX-License-Identifier: AGPL-3.0-only
import { ACCOUNT_HELP, CATALOG_SUMMARY, EXHAUSTION_HELP, ROUTING_HELP } from '@wireseal/shared/discovery';
import { NextResponse } from 'next/server';
import { resolvePublicPortalUrls } from '@/lib/ard-catalog';

export const dynamic = 'force-dynamic';

const API_CATALOG_HEADERS = {
  'Content-Type': 'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
  'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept, Content-Type',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Robots-Tag': 'noindex, follow',
} as const;

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: API_CATALOG_HEADERS,
  });
}

export async function GET() {
  const { appUrl, apiBase } = await resolvePublicPortalUrls();

  const linksetPayload = {
    linkset: [
      {
        anchor: `${appUrl}/.well-known/api-catalog`,
        item: [
          {
            href: `${apiBase}/v1`,
            type: 'application/json',
            title: `Wireseal OpenAI, Anthropic, Responses & Calibrated Decisions API. ${CATALOG_SUMMARY}`,
          },
          {
            href: `${apiBase}/mcp`,
            type: 'application/json',
            title: 'Wireseal Streamable HTTP MCP Server',
          },
          {
            href: `${apiBase}/docs/mcp`,
            type: 'application/json',
            title: 'Wireseal Documentation MCP Server',
          },
        ],
        'service-desc': [
          {
            href: `${appUrl}/openapi.json`,
            type: 'application/openapi+json',
            title: 'Wireseal OpenAPI 3.1 Specification',
          },
        ],
        'service-doc': [
          {
            href: `${appUrl}/developers`,
            type: 'text/html',
            title: 'Wireseal API & Developer Portal',
          },
        ],
        status: [
          {
            href: `${appUrl}/status`,
            type: 'text/html',
            title: 'Wireseal Live Model Registry & Uptime Telemetry',
          },
        ],
      },
      {
        anchor: `${apiBase}/v1`,
        'service-desc': [
          {
            href: `${appUrl}/openapi.json`,
            type: 'application/openapi+json',
            title: 'Wireseal OpenAPI 3.1 Specification',
          },
        ],
        'service-doc': [
          {
            href: `${appUrl}/guides`,
            type: 'text/html',
            title: `Wireseal setup and troubleshooting guides. ${ROUTING_HELP} ${EXHAUSTION_HELP}`,
          },
          {
            href: `${appUrl}/developers`,
            type: 'text/html',
            title: 'Wireseal API & Developer Portal',
          },
        ],
        status: [
          {
            href: `${appUrl}/status`,
            type: 'text/html',
            title: 'Wireseal Live Model Registry & Uptime Telemetry',
          },
        ],
        describedby: [
          {
            href: `${appUrl}/auth.md`,
            type: 'text/markdown',
            title: `Wireseal agent authentication. ${ACCOUNT_HELP}`,
          },
          {
            href: `${appUrl}/pricing.md`,
            type: 'text/markdown',
            title: 'Pricing and limits',
          },
        ],
      },
      {
        anchor: `${apiBase}/mcp`,
        'service-desc': [
          {
            href: `${appUrl}/.well-known/mcp/server-card.json`,
            type: 'application/mcp-server-card+json',
            title: 'Wireseal Streamable HTTP MCP Server Card',
          },
        ],
        'service-doc': [
          {
            href: `${appUrl}/connect`,
            type: 'text/html',
            title: 'Wireseal MCP, IDE & SDK Connection Guide',
          },
        ],
        status: [
          {
            href: `${appUrl}/status`,
            type: 'text/html',
            title: 'Wireseal Live Service Status',
          },
        ],
      },
      {
        anchor: `${apiBase}/docs/mcp`,
        'service-desc': [
          { href: `${apiBase}/docs/mcp/server-card`, type: 'application/mcp-server-card+json' },
        ],
        'service-doc': [{ href: `${appUrl}/guides`, type: 'text/html' }],
      },
    ],
  };

  return new NextResponse(JSON.stringify(linksetPayload, null, 2), {
    status: 200,
    headers: API_CATALOG_HEADERS,
  });
}
