// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { resolvePublicPortalUrls } from '@/lib/ard-catalog';

export const dynamic = 'force-dynamic';

const POPPY_HEADERS = {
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
    headers: POPPY_HEADERS,
  });
}

export async function GET() {
  const { appUrl, apiBase } = await resolvePublicPortalUrls();
  const safeAppUrl = appUrl.startsWith('https://') ? appUrl : 'https://wireseal.dev';
  const safeApiBase = apiBase.startsWith('https://') ? apiBase : 'https://api.wireseal.dev';
  let domain = 'wireseal.dev';
  try {
    domain = new URL(safeAppUrl).hostname.replace(/^www\./i, '');
  } catch {
    domain = 'wireseal.dev';
  }

  const manifest = {
    protocol_version: '1.0',
    organization: {
      name: 'Wireseal',
      domain,
      url: safeAppUrl,
      contact: 'support@wireseal.dev',
      logo_uri: `${safeAppUrl}/apple-touch-icon.png`,
    },
    auth: {
      issuer: safeAppUrl,
      authorization_server: `${safeAppUrl}/.well-known/oauth-authorization-server`,
      instructions_uri: `${safeAppUrl}/auth.md`,
      scopes: {
        'mcp:read': 'Discover live free AI models, quotas, and signed transparency receipts.',
        'mcp:inference':
          'Run verified OpenAI, Anthropic, and MCP inference on connected free pools.',
      },
      scope_hints: {
        'mcp:read': {
          changes: 'none',
          personal_data: false,
        },
        'mcp:inference': {
          changes: 'reversible',
          personal_data: false,
        },
      },
    },
    agent: {
      protocols: [
        {
          type: 'a2a',
          endpoint: `${safeAppUrl}/.well-known/agent-card.json`,
          description: 'Agent-to-Agent (A2A v1.0) capability card for Wireseal.',
        },
        {
          type: 'nlweb',
          endpoint: `${safeAppUrl}/ask`,
          description: 'NLWeb v0.55 natural-language catalog and documentation ask endpoint.',
        },
      ],
    },
    apis: [
      {
        type: 'mcp',
        url: `${safeApiBase}/mcp`,
        card: `${safeAppUrl}/.well-known/mcp/server-card.json`,
        description: 'Streamable HTTP Model Context Protocol server for verified free AI tools.',
      },
      {
        type: 'mcp',
        url: `${safeApiBase}/docs/mcp`,
        card: `${safeApiBase}/docs/mcp/server-card`,
        description: 'Zero-auth read-only MCP server for Wireseal documentation and model catalog.',
      },
      {
        type: 'openapi',
        url: `${safeAppUrl}/openapi.json`,
        description: 'OpenAPI 3.1 contract for OpenAI, Anthropic, Responses, and Decision APIs.',
      },
    ],
    web: {
      markdown_negotiation: true,
      search_endpoint: `${safeAppUrl}/.well-known/search?q={query}`,
      llms_txt: `${safeAppUrl}/llms.txt`,
    },
  };

  return NextResponse.json(manifest, {
    status: 200,
    headers: POPPY_HEADERS,
  });
}
