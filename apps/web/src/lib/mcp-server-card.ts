// SPDX-License-Identifier: AGPL-3.0-only
import type { PublicPortalUrls } from '@/lib/ard-catalog';

export function buildMcpServerCard(urls: PublicPortalUrls) {
  const { appUrl, apiBase } = urls;

  return {
    $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
    name: 'dev.wireseal/gateway',
    title: 'Wireseal Verified Free AI Gateway',
    version: '5.1.0',
    description:
      'Open-source OpenAI, Anthropic, Responses, Calibrated Decisions, and Streamable HTTP MCP gateway across recurring zero-card free AI providers with 0% BYOK markup and Ed25519 cryptographic receipts.',
    websiteUrl: appUrl,
    documentationUrl: `${appUrl}/developers`,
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
        supportedProtocolVersions: ['2025-11-25', '2025-06-18', '2025-03-26'],
      },
      {
        type: 'streamable-http',
        url: `${apiBase}/docs/mcp`,
        supportedProtocolVersions: ['2025-11-25', '2025-06-18', '2025-03-26'],
      },
    ],
    authentication: {
      required: false,
      schemes: ['oauth2', 'bearer'],
      authorizationServer: `${appUrl}/.well-known/oauth-authorization-server`,
      oauthProtectedResource: `${apiBase}/.well-known/oauth-protected-resource`,
      instructionsUrl: `${appUrl}/auth.md`,
    },
    servers: [
      {
        name: 'dev.wireseal/gateway',
        title: 'Wireseal Verified Free AI Gateway (Product MCP)',
        description:
          'Streamable HTTP MCP server for verified zero-card free LLM completions, calibrated decisions, OCR, embeddings, image generation, and Ed25519 receipt verification.',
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
          schemes: ['oauth2', 'bearer'],
          authorizationServer: `${appUrl}/.well-known/oauth-authorization-server`,
          oauthProtectedResource: `${apiBase}/.well-known/oauth-protected-resource`,
        },
      },
      {
        name: 'dev.wireseal/docs',
        title: 'Wireseal Documentation & Catalog MCP Server',
        description:
          'Zero-auth read-only Streamable HTTP MCP server for querying Wireseal setup guides, zero-card provider quotas, and live verified model metadata.',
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
        description:
          'Verified zero-card free AI inference, calibrated decisions, multimodal tools, and Ed25519 receipts.',
        card: `${appUrl}/.well-known/mcp/server-card.json`,
      },
      'wireseal-docs': {
        type: 'streamable-http',
        url: `${apiBase}/docs/mcp`,
        title: 'Wireseal Documentation & Catalog MCP Server',
        description:
          'Zero-auth read-only search across Wireseal setup guides, zero-card providers, and verified models.',
        card: `${apiBase}/docs/mcp/server-card`,
      },
    },
  };
}
