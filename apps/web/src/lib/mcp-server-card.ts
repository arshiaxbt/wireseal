// SPDX-License-Identifier: AGPL-3.0-only
import {
  DOCS_MCP_DESCRIPTION,
  GATEWAY_MCP_DESCRIPTION,
  GATEWAY_VERSION,
  MCP_PROTOCOL,
  MCP_SUPPORTED_PROTOCOLS,
  MCP_DISCOVERY_META,
} from '@wireseal/shared/discovery';
import type { PublicPortalUrls } from '@/lib/ard-catalog';

export const MCP_APPS = {
  specification: 'SEP-1865',
  extension: 'io.modelcontextprotocol/ui',
  resources: [
    'ui://wireseal/model-picker',
    'ui://wireseal/receipt-verifier',
    'ui://wireseal/live-observatory',
  ],
  preflight: 'wireseal_can_run',
} as const;

export const MCP_APPS_MARKDOWN = `MCP Apps (${MCP_APPS.specification}, ${MCP_APPS.extension}) on \`/mcp\` and zero-auth \`/docs/mcp\` support the \`${MCP_APPS.preflight}\` preflight tool and interactive chat widgets ${MCP_APPS.resources.map((uri) => '`' + uri + '`').join(', ')}.`;

const appsMeta = { 'dev.wireseal/mcp-apps': MCP_APPS };

export function buildMcpServerCard(urls: PublicPortalUrls) {
  const { appUrl, apiBase } = urls;

  return {
    _meta: { ...MCP_DISCOVERY_META, ...appsMeta },
    $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
    name: 'dev.wireseal/gateway',
    title: 'Wireseal Verified Free AI Gateway',
    version: GATEWAY_VERSION,
    protocolVersion: MCP_PROTOCOL,
    serverInfo: {
      name: 'dev.wireseal/gateway',
      title: 'Wireseal Verified Free AI Gateway',
      version: GATEWAY_VERSION,
    },
    description: GATEWAY_MCP_DESCRIPTION,
    websiteUrl: appUrl,
    documentationUrl: `${appUrl}/guides`,
    repository: {
      url: 'https://github.com/arshiaxbt/wireseal',
      source: 'github',
    },
    icons: [
      {
        src: `${appUrl}/icon.svg`,
        mimeType: 'image/svg+xml',
        sizes: ['any'],
      },
      {
        src: `${appUrl}/apple-touch-icon.png`,
        mimeType: 'image/png',
        sizes: ['180x180'],
      },
    ],
    transport: {
      type: 'streamable-http',
      endpoint: `${apiBase}/mcp`,
    },
    remotes: [
      {
        type: 'streamable-http',
        url: `${apiBase}/mcp`,
        supportedProtocolVersions: [...MCP_SUPPORTED_PROTOCOLS],
      },
      {
        type: 'streamable-http',
        url: `${apiBase}/docs/mcp`,
        supportedProtocolVersions: [...MCP_SUPPORTED_PROTOCOLS],
      },
    ],
    authentication: {
      required: false,
      schemes: ['bearer', 'oauth2'],
      authorizationServer: `${appUrl}/.well-known/oauth-authorization-server`,
      oauthProtectedResource: `${apiBase}/.well-known/oauth-protected-resource`,
      optionalForDiscovery: true,
      protectedResourceMetadata: `${apiBase}/.well-known/oauth-protected-resource`,
      authorizationServerMetadata: `${appUrl}/.well-known/oauth-authorization-server`,
      instructionsUrl: `${appUrl}/auth.md`,
    },
    servers: [
      {
        name: 'dev.wireseal/gateway',
        _meta: appsMeta,
        title: 'Wireseal Verified Free AI Gateway (Product MCP)',
        description: GATEWAY_MCP_DESCRIPTION,
        url: `${apiBase}/mcp`,
        transport: {
          type: 'streamable-http',
          url: `${apiBase}/mcp`,
        },
        card: `${appUrl}/.well-known/mcp/server-card.json`,
        icons: [
          { src: `${appUrl}/icon.svg`, mimeType: 'image/svg+xml', sizes: ['any'] },
          { src: `${appUrl}/apple-touch-icon.png`, mimeType: 'image/png', sizes: ['180x180'] },
        ],
        authentication: {
          required: false,
          schemes: ['bearer', 'oauth2'],
          authorizationServer: `${appUrl}/.well-known/oauth-authorization-server`,
          oauthProtectedResource: `${apiBase}/.well-known/oauth-protected-resource`,
        },
      },
      {
        name: 'dev.wireseal/docs',
        _meta: appsMeta,
        title: 'Wireseal Documentation & Catalog MCP Server',
        description: DOCS_MCP_DESCRIPTION,
        url: `${apiBase}/docs/mcp`,
        transport: {
          type: 'streamable-http',
          url: `${apiBase}/docs/mcp`,
        },
        card: `${apiBase}/docs/mcp/server-card`,
        icons: [
          { src: `${appUrl}/icon.svg`, mimeType: 'image/svg+xml', sizes: ['any'] },
          { src: `${appUrl}/apple-touch-icon.png`, mimeType: 'image/png', sizes: ['180x180'] },
        ],
        authentication: {
          required: false,
          schemes: ['none'],
        },
      },
    ],
  };
}

export function buildWellKnownMcpManifest(urls: PublicPortalUrls) {
  const card = buildMcpServerCard(urls);
  const { appUrl, apiBase } = urls;

  return {
    ...card,
    mcpServers: {
      wireseal: {
        type: 'streamable-http',
        url: `${apiBase}/mcp`,
        title: 'Wireseal Verified Free AI Gateway (Product MCP)',
        description: GATEWAY_MCP_DESCRIPTION,
        card: `${appUrl}/.well-known/mcp/server-card.json`,
      },
      'wireseal-docs': {
        type: 'streamable-http',
        url: `${apiBase}/docs/mcp`,
        title: 'Wireseal Documentation & Catalog MCP Server',
        description: DOCS_MCP_DESCRIPTION,
        card: `${apiBase}/docs/mcp/server-card`,
      },
    },
  };
}
