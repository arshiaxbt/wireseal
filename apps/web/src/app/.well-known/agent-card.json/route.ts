// SPDX-License-Identifier: AGPL-3.0-only
import {
  ACCOUNT_HELP, CATALOG_SUMMARY, EXHAUSTION_HELP, GATEWAY_VERSION, ROUTING_HELP,
} from '@wireseal/shared/discovery';
import { signAgentCardJws } from '@/lib/agent-card-jws';
import { mcpAuthorizationCode, resolvePublicPortalUrls } from '@/lib/ard-catalog';
import { readRuntimeEnvVar } from '@/lib/runtime-env';

export const dynamic = 'force-dynamic';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept, Content-Type',
  'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Robots-Tag': 'noindex, follow',
};

export function OPTIONS() {
  return new Response(null, { status: 204, headers });
}

export async function GET() {
  const { appUrl, apiBase } = await resolvePublicPortalUrls();
  const openapi = `${appUrl}/openapi.json`;
  const mcpCard = `${appUrl}/.well-known/mcp/server-card.json`;
  const card = {
    name: 'Wireseal Verified Free AI Gateway',
    description: `OpenAI, Anthropic, Responses, Calibrated Decisions and MCP gateway with 0% BYOK markup and Ed25519 receipts. ${CATALOG_SUMMARY} ${ACCOUNT_HELP}`,
    version: GATEWAY_VERSION,
    documentationUrl: `${appUrl}/developers`,
    iconUrl: `${appUrl}/icon.svg`,
    provider: { organization: 'Wireseal', url: appUrl },
    // Use explicit binding URIs. Neither endpoint handles standard A2A message:send.
    supportedInterfaces: [
      { url: `${apiBase}/mcp`, protocolBinding: mcpCard, protocolVersion: '1.0' },
      { url: `${apiBase}/v1`, protocolBinding: openapi, protocolVersion: '1.0' },
    ],
    capabilities: {
      streaming: true,
      pushNotifications: false,
      extensions: [{
        uri: `${appUrl}/.well-known/ard.json`,
        description: 'Native Wireseal REST and MCP discovery links',
        required: false,
        params: {
          mcp: `${apiBase}/mcp`,
          docsMcp: `${apiBase}/docs/mcp`,
          openapi,
          apiCatalog: `${appUrl}/.well-known/api-catalog`,
          ask: `${appUrl}/ask`,
          search: `${appUrl}/.well-known/search?q={query}`,
          llmsTxt: `${appUrl}/llms.txt`,
          llmsFull: `${appUrl}/llms-full.txt`,
          auth: `${appUrl}/auth.md`,
          pricing: `${appUrl}/pricing.md`,
          skills: `${appUrl}/.well-known/agent-skills/index.json`,
        },
      }],
    },
    securitySchemes: {
      bearer: { httpAuthSecurityScheme: { scheme: 'Bearer', bearerFormat: 'wsl_live_...' } },
      oauth2: {
        oauth2SecurityScheme: {
          oauth2MetadataUrl: `${appUrl}/.well-known/oauth-authorization-server`,
          flows: { authorizationCode: mcpAuthorizationCode(appUrl) },
        },
      },
    },
    defaultInputModes: ['application/json'],
    defaultOutputModes: ['application/json', 'text/event-stream'],
    skills: [
      {
        id: 'wireseal_list_models',
        name: 'List verified models',
        description: `GET /v1/models?include_media=true or call wireseal_list_live_models for live LLMs. ${ROUTING_HELP}`,
        tags: ['catalog', 'models', 'zdr'],
      },
      {
        id: 'wireseal_chat_completion',
        name: 'Run inference',
        description: `Use OpenAI, Anthropic, or wireseal_delegate_subtask with a scoped key. ${EXHAUSTION_HELP}`,
        tags: ['inference', 'openai', 'anthropic', 'mcp'],
        securityRequirements: [
          { schemes: { bearer: { list: [] } } },
          { schemes: { oauth2: { list: ['mcp:inference'] } } },
        ],
      },
      {
        id: 'wireseal_verify_receipt',
        name: 'Verify a receipt',
        description: 'Check Ed25519 signatures and C2SP Merkle inclusion using wireseal_verify_receipt.',
        tags: ['verification', 'ed25519', 'merkle'],
      },
      {
        id: 'wireseal_site_search',
        name: 'Search documentation and catalog',
        description: `Search ${appUrl}/ask or call search_docs on the read-only documentation server.`,
        tags: ['search', 'docs', 'nlweb'],
      },
    ],
  };

  const privateKey = await readRuntimeEnvVar('WIRESEAL_ED25519_PRIVATE_KEY');
  if (privateKey) {
    const keyId = (await readRuntimeEnvVar('WIRESEAL_ED25519_KEY_ID')) || 'wireseal-v1';
    try {
      const sig = await signAgentCardJws(card, privateKey, keyId);
      return Response.json({ ...card, signatures: [sig] }, { headers });
    } catch {
      // Fall back cleanly to unsigned card if runtime key is malformed
    }
  }

  return Response.json(card, { headers });
}
