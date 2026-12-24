// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { ALL_MODELS, PROVIDER_LIST } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { readRuntimeEnvVar } from '@/lib/runtime-env';
import { getPublicApiBaseUrl, getPublicAppUrl } from '@/lib/utils';

export const dynamic = 'force-dynamic';

const PRODUCTION_APP_URL = 'https://wireseal.dev';
const PRODUCTION_API_URL = 'https://api.wireseal.dev';

export async function GET() {
  const [runtimeAppUrl, runtimeApiBase] = await Promise.all([
    readRuntimeEnvVar('NEXT_PUBLIC_APP_URL'),
    readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL'),
  ]);

  const rawAppUrl = (runtimeAppUrl || getPublicAppUrl()).replace(/\/+$/, '');
  const rawApiBase = (runtimeApiBase || getPublicApiBaseUrl()).replace(/\/+$/, '');
  const appUrl = rawAppUrl.includes('.workers.dev') ? PRODUCTION_APP_URL : rawAppUrl;
  const apiBase = rawApiBase.includes('.workers.dev') ? PRODUCTION_API_URL : rawApiBase;

  const totalModels = ALL_MODELS.length + MEDIA_MODELS.length;

  const catalog = {
    schema_version: '1.0',
    name: 'Wireseal',
    version: '5.0.0',
    description: `Open-source OpenAI, Anthropic, Responses, and MCP gateway unifying ${PROVIDER_LIST.length} truly $0.00 recurring zero-card AI providers (${totalModels} verified 2026 models) with Ed25519 receipts, C2SP Merkle logs, and 0% BYOK markup.`,
    homepage: appUrl,
    developer_portal: `${appUrl}/developers`,
    contact: {
      email: 'support@wireseal.dev',
      url: `${appUrl}/contact`,
      github: 'https://github.com/arshiaxbt/wireseal',
      x: 'https://x.com/Wireseal',
    },
    resources: [
      {
        type: 'mcp-server',
        name: 'Wireseal Verified Free AI MCP Server',
        transport: 'streamable-http',
        url: `${apiBase}/mcp`,
        manifest: `${appUrl}/server.json`,
        oauth_protected_resource: `${apiBase}/.well-known/oauth-protected-resource`,
        oauth_authorization_server: `${appUrl}/.well-known/oauth-authorization-server`,
      },
      {
        type: 'openapi',
        name: 'Wireseal V5.0 OpenAPI 3.1 Specification',
        url: `${appUrl}/openapi.json`,
        api_base_url: `${apiBase}/v1`,
      },
      {
        type: 'llms-txt',
        name: 'Wireseal llms.txt',
        url: `${appUrl}/llms.txt`,
        full_url: `${appUrl}/llms-full.txt`,
      },
      {
        type: 'pricing',
        name: 'Wireseal Structured Pricing (Markdown)',
        url: `${appUrl}/pricing.md`,
      },
      {
        type: 'agent-skill',
        name: 'Wireseal Setup & Verification Agent Skill',
        url: `${appUrl}/SKILL.md`,
      },
      {
        type: 'jwks',
        name: 'Wireseal Public Ed25519 Verification Keys',
        url: `${apiBase}/.well-known/wireseal-jwks.json`,
      },
      {
        type: 'transparency-log',
        name: 'Wireseal C2SP RFC 6962 Merkle Checkpoint',
        url: `${apiBase}/v1/transparency/checkpoint`,
      },
    ],
  };

  return NextResponse.json(catalog, {
    status: 200,
    headers: {
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
