// SPDX-License-Identifier: AGPL-3.0-only
import type { Context } from 'hono';
import type { AppEnv, GatewayBindings } from '../env.js';

export const DEFAULT_WEB_ORIGIN = 'https://wireseal.dev';
export const DEFAULT_STAGING_WEB_ORIGIN = 'https://staging.wireseal.dev';
export const DEFAULT_GATEWAY_ORIGIN = 'https://api.wireseal.dev';

export const MCP_SERVER_CARD_SCHEMA_URL =
  'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json';

export interface McpServerCardOriginOptions {
  readonly origin?: string;
  readonly webOrigin?: string;
}

export function buildMcpServerIcons(webOrigin: string = DEFAULT_WEB_ORIGIN) {
  return [
    {
      src: `${webOrigin}/icon.svg`,
      mimeType: 'image/svg+xml',
      sizes: ['any'],
    },
    {
      src: `${webOrigin}/apple-touch-icon.png`,
      mimeType: 'image/png',
      sizes: ['180x180'],
    },
  ];
}

/**
 * Derive the canonical request origin strictly from the Worker request URL (trusted Host).
 * Never trusts client-supplied X-Forwarded-Host headers.
 */
export function getRequestOrigin(c: Context<AppEnv>): string {
  try {
    const parsed = new URL(c.req.url);
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.origin !== 'null'
    ) {
      return parsed.origin;
    }
    return DEFAULT_GATEWAY_ORIGIN;
  } catch {
    return DEFAULT_GATEWAY_ORIGIN;
  }
}

export function resolveWebOriginForOAuth(
  requestOrigin: string,
  env?: GatewayBindings,
): string {
  const configured = env?.WEB_APP_URL?.trim();
  if (configured) {
    try {
      const parsedConfigured = new URL(configured);
      if (
        (parsedConfigured.protocol === 'https:' || parsedConfigured.protocol === 'http:') &&
        parsedConfigured.origin !== 'null'
      ) {
        return parsedConfigured.origin;
      }
    } catch {
      // Fall through to host-based derivation
    }
  }

  try {
    const parsed = new URL(requestOrigin);
    const host = parsed.hostname.toLowerCase();
    if (host === 'api.wireseal.dev') {
      return DEFAULT_WEB_ORIGIN;
    }
    if (host.startsWith('wireseal-gateway-staging.')) {
      return `${parsed.protocol}//wireseal-web-staging.${host.slice('wireseal-gateway-staging.'.length)}${parsed.port ? `:${parsed.port}` : ''}`;
    }
    if (host.startsWith('api-staging.')) {
      return `https://staging.${host.slice('api-staging.'.length)}`;
    }
    if (host.startsWith('staging-api.')) {
      return `https://staging.${host.slice('staging-api.'.length)}`;
    }
    if (host.startsWith('api.staging.')) {
      return `https://${host.slice('api.'.length)}`;
    }
    if (host.includes('staging')) {
      return DEFAULT_STAGING_WEB_ORIGIN;
    }
  } catch {
    // Fall through to environment / default check
  }

  if (env?.ENVIRONMENT?.trim().toLowerCase() === 'staging') {
    return DEFAULT_STAGING_WEB_ORIGIN;
  }

  return DEFAULT_WEB_ORIGIN;
}
