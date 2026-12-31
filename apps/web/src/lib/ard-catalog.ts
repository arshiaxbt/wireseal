// SPDX-License-Identifier: AGPL-3.0-only
import {
  CATALOG_SUMMARY, ACCOUNT_HELP, ROUTING_HELP, EXHAUSTION_HELP,
  DOCS_MCP_DESCRIPTION, GATEWAY_MCP_DESCRIPTION, GATEWAY_VERSION,
} from '@wireseal/shared/discovery';
import { readRuntimeEnvVar } from '@/lib/runtime-env';
import { WIRESEAL_LINKEDIN_URL, WIRESEAL_X_URL } from '@/lib/social-links';
import { getPublicApiBaseUrl, getPublicAppUrl } from '@/lib/utils';

const PRODUCTION_APP_URL = 'https://wireseal.dev';
const PRODUCTION_API_URL = 'https://api.wireseal.dev';

export interface PublicPortalUrls {
  readonly appUrl: string;
  readonly apiBase: string;
}

export async function resolvePublicPortalUrls(): Promise<PublicPortalUrls> {
  const [runtimeAppUrl, runtimeApiBase] = await Promise.all([
    readRuntimeEnvVar('NEXT_PUBLIC_APP_URL'),
    readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL'),
  ]);

  const rawAppUrl = (runtimeAppUrl || getPublicAppUrl() || PRODUCTION_APP_URL).replace(/\/+$/, '');
  const rawApiBase = (runtimeApiBase || getPublicApiBaseUrl() || PRODUCTION_API_URL).replace(
    /\/+$/,
    '',
  );

  return {
    appUrl: rawAppUrl.includes('.workers.dev') ? PRODUCTION_APP_URL : rawAppUrl,
    apiBase: rawApiBase.includes('.workers.dev') ? PRODUCTION_API_URL : rawApiBase,
  };
}

export function mcpAuthorizationCode(appUrl: string) {
  return {
    authorizationUrl: `${appUrl}/oauth/authorize`,
    tokenUrl: `${appUrl}/api/oauth/mcp/token`,
    scopes: {
      'mcp:read': 'Read MCP resources, models, receipt and pool information.',
      'mcp:inference': 'Invoke MCP inference tools using connected provider pools.',
    },
  };
}

export interface ArdTrustManifestRecord {
  readonly contributor: string;
  readonly trustSchema: {
    readonly identifier: string;
    readonly version: string;
    readonly governanceUri: string;
    readonly verificationMethods: readonly string[];
  };
  readonly provenance: ReadonlyArray<{
    readonly relation: string;
    readonly sourceId: string;
  }>;
  readonly attestations: ReadonlyArray<{
    readonly type: string;
    readonly uri: string;
    readonly description: string;
  }>;
  readonly extensions: {
    readonly publicationStatus: string;
    readonly repository: string;
    readonly license: string;
  };
}

export interface ArdCatalogEntry {
  readonly identifier: string;
  readonly version?: string;
  readonly displayName: string;
  readonly type: string;
  readonly url: string;
  readonly description: string;
  readonly tags: readonly string[];
  readonly capabilities: readonly string[];
  readonly representativeQueries: readonly string[];
  readonly auth: {
    readonly type: 'none' | 'oauth2' | 'bearer';
    readonly required: boolean;
    readonly authorizationServer?: string;
    readonly protectedResource?: string;
    readonly instructionsUrl?: string;
  };
  readonly trustManifests: readonly ArdTrustManifestRecord[];
}

export interface ArdManifest {
  readonly specVersion: '1.0';
  readonly host: {
    readonly displayName: 'Wireseal';
    readonly identifier: 'did:web:wireseal.dev';
    readonly documentationUrl: string;
  };
  readonly entries: readonly ArdCatalogEntry[];
}

export function buildArdEntries(urls: PublicPortalUrls): readonly ArdCatalogEntry[] {
  const { appUrl, apiBase } = urls;

  const trustManifests: readonly ArdTrustManifestRecord[] = [
    {
      contributor: 'did:web:wireseal.dev',
      trustSchema: {
        identifier: `${appUrl}/.well-known/wireseal-jwks.json`,
        version: '1.0',
        governanceUri: `${appUrl}/security`,
        verificationMethods: ['Ed25519', 'RFC6962-C2SP'],
      },
      provenance: [
        {
          relation: 'source-repository',
          sourceId: 'https://github.com/arshiaxbt/wireseal',
        },
      ],
      attestations: [
        {
          type: 'ed25519-jwks',
          uri: `${appUrl}/.well-known/wireseal-jwks.json`,
          description: 'Public Ed25519 receipt verification keys (RFC 8037 OKP JWK Set).',
        },
        {
          type: 'c2sp-merkle-log',
          uri: `${apiBase}/v1/transparency/checkpoint`,
          description: 'RFC 6962 C2SP tlog-tiles Merkle transparency checkpoint.',
        },
      ],
      extensions: {
        publicationStatus: `${apiBase}/v1/transparency/publication`,
        repository: 'https://github.com/arshiaxbt/wireseal',
        license: 'AGPL-3.0-only / Apache-2.0',
      },
    },
  ];

  return [
    {
      identifier: 'urn:air:wireseal.dev:gateway:mcp',
      version: GATEWAY_VERSION,
      displayName: 'Wireseal Verified Free AI Gateway (MCP)',
      type: 'application/mcp-server-card+json',
      url: `${appUrl}/.well-known/mcp/server-card.json`,
      description: GATEWAY_MCP_DESCRIPTION,
      tags: ['mcp', 'free-ai', 'inference', 'ed25519', 'zdr', 'byok'],
      capabilities: [
        'chat-completions',
        'calibrated-decisions',
        'ocr',
        'embeddings',
        'image-generation',
        'receipt-verification',
      ],
      representativeQueries: [
        'List ZDR-capable free coding models on Wireseal',
        'Run a verified completion with wireseal/never-stop:zdr',
        'Verify Ed25519 receipt signature against Wireseal JWKS',
      ],
      auth: {
        type: 'oauth2',
        required: false,
        authorizationServer: `${appUrl}/.well-known/oauth-authorization-server`,
        protectedResource: `${apiBase}/.well-known/oauth-protected-resource`,
        instructionsUrl: `${appUrl}/auth.md`,
      },
      trustManifests,
    },
    {
      identifier: 'urn:air:wireseal.dev:docs:mcp',
      version: GATEWAY_VERSION,
      displayName: 'Wireseal Documentation & Catalog MCP Server',
      type: 'application/mcp-server-card+json',
      url: `${apiBase}/docs/mcp/server-card`,
      description: DOCS_MCP_DESCRIPTION,
      tags: ['mcp', 'documentation', 'catalog', 'guides', 'zero-auth'],
      capabilities: ['search-documentation', 'inspect-models', 'inspect-providers'],
      representativeQueries: [
        'How do I connect Claude Code or Grok Build to Wireseal?',
        'Which zero-card AI providers support 1-Click OAuth and ZDR?',
      ],
      auth: {
        type: 'none',
        required: false,
        instructionsUrl: `${appUrl}/auth.md`,
      },
      trustManifests,
    },
    {
      identifier: 'urn:air:wireseal.dev:api:api',
      version: GATEWAY_VERSION,
      displayName: 'Wireseal OpenAPI 3.1 Gateway Specification',
      type: 'application/openapi+json',
      url: `${appUrl}/openapi.json`,
      description: `OpenAPI 3.1 for OpenAI Chat Completions, Responses, Anthropic Messages, Calibrated Decisions, media, and C2SP verification. ${CATALOG_SUMMARY} ${ACCOUNT_HELP} ${ROUTING_HELP} ${EXHAUSTION_HELP}`,
      tags: ['openapi', 'openai-compatible', 'anthropic-compatible', 'rest-api', 'merkle'],
      capabilities: [
        'openai-chat-completions',
        'openai-responses',
        'anthropic-messages',
        'calibrated-decisions',
        'zero-spend-sandbox',
        'transparency-log-verification',
      ],
      representativeQueries: [
        `Generate an OpenAI-compatible request to ${apiBase}/v1/chat/completions`,
        'Check public live model status via GET /v1/models',
      ],
      auth: {
        type: 'bearer',
        required: false,
        instructionsUrl: `${appUrl}/auth.md`,
      },
      trustManifests,
    },
    {
      identifier: 'urn:air:wireseal.dev:agent:agent',
      version: GATEWAY_VERSION,
      displayName: 'Wireseal A2A v1.0 Agent Card',
      type: 'application/a2a-agent-card+json',
      url: `${appUrl}/.well-known/agent-card.json`,
      description:
        'Capability card for the Wireseal REST and Streamable HTTP MCP interfaces, skills and authentication schemes.',
      tags: ['a2a', 'agent-card', 'multi-agent', 'free-ai', 'ed25519'],
      capabilities: [
        'wireseal_list_models',
        'wireseal_chat_completion',
        'wireseal_verify_receipt',
        'wireseal_site_search',
      ],
      representativeQueries: [
        'Discover Wireseal REST and MCP interfaces',
        'Delegate free ZDR inference and verify the returned Ed25519 receipt',
      ],
      auth: {
        type: 'oauth2',
        required: false,
        authorizationServer: `${appUrl}/.well-known/oauth-authorization-server`,
        instructionsUrl: `${appUrl}/auth.md`,
      },
      trustManifests,
    },
    {
      identifier: 'urn:air:wireseal.dev:nlweb-ask:api',
      displayName: 'Wireseal NLWeb Natural-Language Ask API',
      type: 'application/json',
      url: `${appUrl}/ask`,
      description:
        'NLWeb v0.55 natural-language query endpoint returning Schema.org WebPage results (JSON and SSE streaming) across Wireseal models, zero-card providers, and setup guides.',
      tags: ['nlweb', 'search', 'schema-org', 'sse', 'zero-auth'],
      capabilities: ['natural-language-search', 'schema-org-results', 'sse-streaming'],
      representativeQueries: [
        'Ask Wireseal which free coding models support Zero Data Retention',
        'Find guides for fixing OpenAI 429 insufficient_quota errors for free',
      ],
      auth: {
        type: 'none',
        required: false,
      },
      trustManifests,
    },
    {
      identifier: 'urn:air:wireseal.dev:skills:skill',
      displayName: 'Wireseal Agent Skills Discovery Index',
      type: 'application/json',
      url: `${appUrl}/.well-known/agent-skills/index.json`,
      description:
        'SHA-256-digested Agent Skills discovery manifest for installing wireseal-gateway, wireseal-mcp and wireseal-verify.',
      tags: ['agent-skills', 'skill-md', 'claude-code', 'cursor', 'codex'],
      capabilities: ['gateway-configuration', 'modifier-composition', 'offline-receipt-verification'],
      representativeQueries: [
        'Install the wireseal-gateway SKILL.md for Claude Code or Grok Build',
        'Configure :never-stop:zdr:redact modifiers for coding agents',
      ],
      auth: {
        type: 'none',
        required: false,
      },
      trustManifests,
    },
  ];
}

export function buildArdManifest(urls: PublicPortalUrls): ArdManifest {
  return {
    specVersion: '1.0',
    host: {
      displayName: 'Wireseal',
      identifier: 'did:web:wireseal.dev',
      documentationUrl: `${urls.appUrl}/guides`,
    },
    entries: buildArdEntries(urls),
  };
}

export function buildAiCatalogManifest(urls: PublicPortalUrls) {
  const { appUrl, apiBase } = urls;
  const ard = buildArdManifest(urls);

  return {
    ...ard,
    schema_version: '1.0',
    name: 'Wireseal',
    version: GATEWAY_VERSION,
    description:
      'Open-source OpenAI, Anthropic, Responses, Decisions, and Streamable HTTP MCP gateway unifying recurring zero-card $0.00 AI providers with Ed25519 receipts, C2SP Merkle logs, and 0% BYOK markup.',
    homepage: appUrl,
    developer_portal: `${appUrl}/developers`,
    contact: {
      email: 'support@wireseal.dev',
      url: `${appUrl}/contact`,
      github: 'https://github.com/arshiaxbt/wireseal',
      x: WIRESEAL_X_URL,
      linkedin: WIRESEAL_LINKEDIN_URL,
    },
    resources: [
      {
        type: 'mcp-server',
        name: 'Wireseal Verified Free AI MCP Server',
        transport: 'streamable-http',
        url: `${apiBase}/mcp`,
        card: `${appUrl}/.well-known/mcp/server-card.json`,
        manifest: `${appUrl}/server.json`,
        oauth_protected_resource: `${apiBase}/.well-known/oauth-protected-resource`,
        oauth_authorization_server: `${appUrl}/.well-known/oauth-authorization-server`,
      },
      {
        type: 'openapi',
        name: 'Wireseal OpenAPI 3.1 Specification',
        url: `${appUrl}/openapi.json`,
        api_base_url: `${apiBase}/v1`,
        sandbox_base_url: 'https://sandbox.wireseal.dev',
      },
      {
        type: 'api-catalog',
        name: 'Wireseal RFC 9727 API Catalog',
        url: `${appUrl}/.well-known/api-catalog`,
      },
      {
        type: 'llms-txt',
        name: 'Wireseal llms.txt',
        url: `${appUrl}/llms.txt`,
        full_url: `${appUrl}/llms-full.txt`,
      },
      {
        type: 'auth-md',
        name: 'Wireseal Agent Authentication Guide (auth.md)',
        url: `${appUrl}/auth.md`,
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
        index: `${appUrl}/.well-known/agent-skills/index.json`,
      },
      {
        type: 'jwks',
        name: 'Wireseal Public Ed25519 Verification Keys',
        url: `${appUrl}/.well-known/wireseal-jwks.json`,
      },
      {
        type: 'transparency-publication',
        name: 'Wireseal Transparency Log Publication Status',
        url: `${apiBase}/v1/transparency/publication`,
      },
      {
        type: 'transparency-log',
        name: 'Wireseal C2SP RFC 6962 Merkle Checkpoint',
        url: `${apiBase}/v1/transparency/checkpoint`,
      },
    ],
  };
}
