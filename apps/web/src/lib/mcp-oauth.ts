// SPDX-License-Identifier: AGPL-3.0-only
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToUtf8,
  constantTimeEqual,
  decryptSecret,
  encryptSecret,
  sha256Hex,
  utf8ToBytes,
  type EncryptedEnvelope,
} from '@wireseal/shared';
import { sql } from 'drizzle-orm';
import {
  closeWiresealDb,
  createHyperdriveDb,
  createNeonHttpDb,
  serializeApiKeyMetadata,
  verification,
} from '@wireseal/db';
import {
  mintApiKeyInNeon,
  checkDemoKeyMintQuota,
  recordDemoKeyMint,
} from './api-key-limits';
import { resolveBaseUrl } from './auth';
import {
  getDemoKeysStore,
  getVaultMasterKey,
  isLocalDemoAllowed,
  type CredentialActor,
  type MaskedApiKeyRecord,
} from './credentials-store';
import {
  getCloudflareEnv,
  readRuntimeEnvVar,
  type CloudflareKvBinding,
} from './runtime-env';
import { getPublicApiBaseUrl } from './utils';

export const MCP_OAUTH_SCOPES = ['mcp:read', 'mcp:inference'] as const;
export type McpOAuthScope = (typeof MCP_OAUTH_SCOPES)[number];
export const MCP_OAUTH_DEFAULT_SCOPE = MCP_OAUTH_SCOPES.join(' ');

const MCP_OAUTH_SCOPE_SET = new Set<string>(MCP_OAUTH_SCOPES);
const MCP_CLIENT_KV_PREFIX = 'mcp_oauth_client:';
const MCP_CODE_KV_PREFIX = 'mcp_oauth_code:';
const MCP_CLIENT_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const MCP_CLIENT_TTL_MS = MCP_CLIENT_TTL_SECONDS * 1000;
const MCP_CODE_TTL_SECONDS = 300; // 5 minutes
const MCP_CODE_TTL_MS = MCP_CODE_TTL_SECONDS * 1000;
const MAX_REDIRECT_URIS_PER_CLIENT = 8;
const MAX_CIMD_REDIRECT_URIS = 16;
const MAX_CIMD_BODY_BYTES = 64 * 1024; // 64KB strict cap
const CIMD_TIMEOUT_MS = 5_000;
const MAX_LOCAL_ENTRIES = 512;

const ALLOWED_DESKTOP_SCHEMES = new Set<string>([
  'cursor:',
  'vscode:',
  'vscode-insiders:',
  'windsurf:',
  'claude:',
  'chatgpt:',
]);

// 32 bytes encode to 42 full sextets and one sextet with two zero padding bits.
const PKCE_CODE_CHALLENGE_RE = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const RESERVED_REDIRECT_PARAMS = ['code', 'state', 'error', 'error_description', 'error_uri', 'iss'];
const PKCE_CODE_VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;
const MCP_CODE_RE = /^mcp_code_[A-Za-z0-9_-]{20,128}$/;
const MCP_CLIENT_ID_RE = /^mcp_client_[A-Za-z0-9_-]{16,128}$/;
const MCP_SEALED_CLIENT_PREFIX = 'mcp_c1_';
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

export interface McpOAuthOrigins {
  readonly webOrigin: string;
  readonly apiBase: string;
  readonly mcpResource: string;
}

export interface McpAuthorizationServerMetadata {
  readonly issuer: string;
  readonly authorization_endpoint: string;
  readonly token_endpoint: string;
  readonly registration_endpoint: string;
  readonly revocation_endpoint: string;
  readonly revocation_endpoint_auth_methods_supported: readonly ['none'];
  readonly response_types_supported: readonly ['code'];
  readonly grant_types_supported: readonly ['authorization_code'];
  readonly code_challenge_methods_supported: readonly ['S256'];
  readonly token_endpoint_auth_methods_supported: readonly ['none'];
  readonly scopes_supported: readonly McpOAuthScope[];
  readonly client_id_metadata_document_supported: true;
  readonly service_documentation: string;
}

export interface McpProtectedResourceMetadata {
  readonly resource: string;
  readonly authorization_servers: readonly string[];
  readonly scopes_supported: readonly McpOAuthScope[];
  readonly bearer_methods_supported: readonly ['header'];
  readonly resource_name: string;
  readonly resource_documentation: string;
}

export type RedirectUriValidationResult =
  | {
      readonly ok: true;
      readonly uri: string;
      readonly displayHost: string;
      readonly scheme: string;
      readonly isDesktopScheme: boolean;
      readonly isLoopback: boolean;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

export interface StoredMcpClientRecord {
  readonly v: 1;
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUris: readonly string[];
  readonly tokenEndpointAuthMethod: 'none';
  readonly scope: string;
  readonly issuedAt: number;
  readonly exp: number;
}

export interface ResolvedMcpClient {
  readonly clientId: string;
  readonly clientName: string;
  readonly scope?: string;
  readonly source: 'cimd' | 'dcr' | 'dcr-sealed';
  readonly redirectUri: string;
  readonly redirectDisplayHost: string;
  readonly isDesktopScheme: boolean;
  readonly isLoopback: boolean;
  readonly verifiedDomain: string | null;
}

export interface ValidatedMcpAuthorizeRequest {
  readonly client: ResolvedMcpClient;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: 'S256';
  readonly scope: string;
  readonly scopes: readonly McpOAuthScope[];
  readonly state: string | null;
  readonly resource: string | null;
  readonly canonicalResource: string;
}

interface McpAuthCodeTicket {
  readonly v: 1;
  readonly codeId: string;
  readonly userId: string;
  readonly isDemo: boolean;
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: 'S256';
  readonly scope: string;
  readonly resource: string | null;
  readonly zdrOnly: boolean;
  readonly exp: number;
}

interface LocalCodeEntry {
  readonly envelopeJson: string;
  readonly exp: number;
}

declare global {
  var __wiresealMcpOAuthClients: Map<string, StoredMcpClientRecord> | undefined;
  var __wiresealMcpOAuthCodes: Map<string, LocalCodeEntry> | undefined;
  var __wiresealMcpOAuthConsumedCodes: Map<string, number> | undefined;
}

function getLocalClientsMap(): Map<string, StoredMcpClientRecord> {
  if (!globalThis.__wiresealMcpOAuthClients) {
    globalThis.__wiresealMcpOAuthClients = new Map();
  }
  return globalThis.__wiresealMcpOAuthClients;
}

function getLocalCodesMap(): Map<string, LocalCodeEntry> {
  if (!globalThis.__wiresealMcpOAuthCodes) {
    globalThis.__wiresealMcpOAuthCodes = new Map();
  }
  return globalThis.__wiresealMcpOAuthCodes;
}

function getConsumedCodesMap(): Map<string, number> {
  if (!globalThis.__wiresealMcpOAuthConsumedCodes) {
    globalThis.__wiresealMcpOAuthConsumedCodes = new Map();
  }
  return globalThis.__wiresealMcpOAuthConsumedCodes;
}

export function resetMcpOAuthMemoryStoresForTests(): void {
  globalThis.__wiresealMcpOAuthClients?.clear();
  globalThis.__wiresealMcpOAuthCodes?.clear();
  globalThis.__wiresealMcpOAuthConsumedCodes?.clear();
}

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, maxSize = MAX_LOCAL_ENTRIES): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) {
      map.delete(oldest);
    }
  }
  map.set(key, value);
}

function pruneExpiredConsumedCodes(nowMs: number): void {
  const consumed = getConsumedCodesMap();
  if (consumed.size < 64) return;
  for (const [id, exp] of consumed) {
    if (exp <= nowMs) {
      consumed.delete(id);
    }
  }
}

function randomBase64Url(byteLength: number): string {
  const buf = new Uint8Array(new ArrayBuffer(byteLength));
  globalThis.crypto.getRandomValues(buf);
  return bytesToBase64Url(buf);
}

export function buildMcpOAuthCorsHeaders(methods: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept',
    'Access-Control-Max-Age': '86400',
  };
}

export async function resolveMcpOAuthOrigins(
  requestUrl?: URL | null,
): Promise<McpOAuthOrigins> {
  const [webOrigin, configuredApiBase] = await Promise.all([
    resolveBaseUrl(requestUrl ?? undefined),
    readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL'),
  ]);

  const normalizedWebOrigin = webOrigin.replace(/\/+$/, '');
  const apiBase = (configuredApiBase || getPublicApiBaseUrl()).replace(/\/+$/, '');
  const mcpResource = `${apiBase}/mcp`;

  return {
    webOrigin: normalizedWebOrigin,
    apiBase,
    mcpResource,
  };
}

export function buildAuthorizationServerMetadata(
  webOrigin: string,
): McpAuthorizationServerMetadata {
  const origin = webOrigin.replace(/\/+$/, '');
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/mcp/token`,
    registration_endpoint: `${origin}/api/oauth/mcp/register`,
    revocation_endpoint: `${origin}/api/oauth/mcp/revoke`,
    revocation_endpoint_auth_methods_supported: ['none'],
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [...MCP_OAUTH_SCOPES],
    client_id_metadata_document_supported: true,
    service_documentation: `${origin}/connect`,
  };
}

export function buildProtectedResourceMetadata(
  webOrigin: string,
  mcpResource: string,
): McpProtectedResourceMetadata {
  const origin = webOrigin.replace(/\/+$/, '');
  const resource = mcpResource.replace(/\/+$/, '');
  return {
    resource,
    authorization_servers: [origin],
    scopes_supported: [...MCP_OAUTH_SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'Wireseal Verified Free AI MCP Server',
    resource_documentation: `${origin}/connect`,
  };
}

// ---------------------------------------------------------------------------
// IP / SSRF & Redirect URI Validation
// ---------------------------------------------------------------------------

function parseIpv4Octets(host: string): readonly [number, number, number, number] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);
  if (
    !Number.isInteger(a) ||
    !Number.isInteger(b) ||
    !Number.isInteger(c) ||
    !Number.isInteger(d) ||
    a > 255 ||
    b > 255 ||
    c > 255 ||
    d > 255
  ) {
    return null;
  }
  return [a, b, c, d] as const;
}

function isBlockedIpv4Octets(octets: readonly [number, number, number, number]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8 (current network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC 1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC 1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC 1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + 255.255.255.255
  return false;
}

function parseIpv6Hextets(rawHost: string): readonly number[] | null {
  let host = rawHost.toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  if (!host.includes(':')) return null;
  // Strip optional zone ID (e.g. %eth0)
  const zoneIdx = host.indexOf('%');
  if (zoneIdx !== -1) {
    host = host.slice(0, zoneIdx);
  }

  // Handle dotted-quad IPv4 tail inside IPv6 (e.g. ::ffff:192.168.0.1)
  const lastColon = host.lastIndexOf(':');
  let tailHextets: number[] = [];
  if (lastColon !== -1 && host.slice(lastColon + 1).includes('.')) {
    const ipv4 = parseIpv4Octets(host.slice(lastColon + 1));
    if (!ipv4) return null;
    tailHextets = [(ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]];
    host = host.slice(0, lastColon);
    if (host.endsWith(':')) {
      host += '0';
    }
  }

  const parts = host.split('::');
  if (parts.length > 2) return null;

  const parseSegment = (segment: string): number[] | null => {
    if (!segment) return [];
    const tokens = segment.split(':');
    const out: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      out.push(Number.parseInt(token, 16));
    }
    return out;
  };

  if (parts.length === 1) {
    const seg = parseSegment(parts[0] ?? '');
    if (!seg) return null;
    const all = [...seg, ...tailHextets];
    return all.length === 8 ? all : null;
  }

  const left = parseSegment(parts[0] ?? '');
  const right = parseSegment(parts[1] ?? '');
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length + tailHextets.length);
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right, ...tailHextets];
}

function isBlockedIpv6Hextets(hextets: readonly number[]): boolean {
  if (hextets.length !== 8) return true;
  const h0 = hextets[0]!;
  const h1 = hextets[1]!;
  const h2 = hextets[2]!;
  const h3 = hextets[3]!;
  const h4 = hextets[4]!;
  const h5 = hextets[5]!;
  const h6 = hextets[6]!;
  const h7 = hextets[7]!;

  const allZeroPrefix6 =
    h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0;
  // ::/128 (unspecified) and ::1/128 (loopback)
  if (allZeroPrefix6 && h6 === 0 && (h7 === 0 || h7 === 1)) return true;
  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) {
    return isBlockedIpv4Octets([h6 >> 8, h6 & 0xff, h7 >> 8, h7 & 0xff]);
  }
  // ::/96 (deprecated IPv4-compatible IPv6)
  if (allZeroPrefix6) {
    return isBlockedIpv4Octets([h6 >> 8, h6 & 0xff, h7 >> 8, h7 & 0xff]);
  }
  // 64:ff9b::/96 (NAT64 well-known prefix)
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    return isBlockedIpv4Octets([h6 >> 8, h6 & 0xff, h7 >> 8, h7 & 0xff]);
  }
  // 2002::/16 (6to4 tunneling)
  if (h0 === 0x2002) {
    return isBlockedIpv4Octets([h1 >> 8, h1 & 0xff, h2 >> 8, h2 & 0xff]);
  }
  // fc00::/7 (Unique Local Address: fc00:: - fdff::)
  if ((h0 & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (Link-local unicast: fe80:: - febf::)
  if ((h0 & 0xffc0) === 0xfe80) return true;
  // fec0::/10 (Deprecated site-local)
  if ((h0 & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (Multicast)
  if ((h0 & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 (Documentation)
  if (h0 === 0x2001 && h1 === 0x0db8) return true;
  // 100::/64 (Discard-only)
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true;

  return false;
}

function isDisallowedPrivateOrLocalHost(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!host) return true;

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === 'metadata'
  ) {
    return true;
  }

  const ipv4 = parseIpv4Octets(host);
  if (ipv4) {
    return isBlockedIpv4Octets(ipv4);
  }

  if (host.includes(':') || host.startsWith('[')) {
    const ipv6 = parseIpv6Hextets(host);
    if (!ipv6) return true; // Malformed IPv6 literal
    return isBlockedIpv6Hextets(ipv6);
  }

  // Reject single-label non-FQDN hostnames (e.g. intranet, metadata, redis)
  if (!host.includes('.')) {
    return true;
  }

  return false;
}

function isLoopbackHttpHost(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

/**
 * Validates an OAuth 2.1 redirect URI for MCP clients:
 * - Allows `https://` public non-IP / public-IP hosts
 * - Allows loopback `http://localhost`, `http://127.0.0.1`, `http://[::1]`
 * - Allows desktop IDE custom schemes (`cursor://`, `vscode://`, `vscode-insiders://`,
 *   `windsurf://`, `claude://`, `chatgpt://`)
 * - Rejects `javascript:`, `data:`, `file:`, remote `http://`, fragments, credentials,
 *   and all private/link-local/metadata/loopback IP ranges on `https://`.
 */
export function validateMcpRedirectUri(rawUri: string): RedirectUriValidationResult {
  if (typeof rawUri !== 'string') {
    return { ok: false, error: 'redirect_uri must be a string.' };
  }
  const uri = rawUri.trim();
  if (!uri || uri.length > 2048 || CONTROL_CHARS_RE.test(uri) || /\s/.test(uri)) {
    return { ok: false, error: 'redirect_uri is empty, too long, or contains invalid characters.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return { ok: false, error: 'redirect_uri is not a valid URL.' };
  }

  if (RESERVED_REDIRECT_PARAMS.some((name) => parsed.searchParams.has(name))) {
    return { ok: false, error: 'redirect_uri contains a reserved OAuth response parameter.' };
  }

  if (parsed.hash) {
    return { ok: false, error: 'redirect_uri must not include a URL fragment.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'redirect_uri must not embed user credentials.' };
  }

  const protocol = parsed.protocol.toLowerCase();

  if (ALLOWED_DESKTOP_SCHEMES.has(protocol)) {
    if (!uri.toLowerCase().startsWith(`${protocol}//`)) {
      return {
        ok: false,
        error: `Desktop scheme redirect_uri must use ${protocol}// authority format.`,
      };
    }
    const authority = parsed.host || parsed.pathname.replace(/^\/+/, '').split('/')[0] || protocol;
    return {
      ok: true,
      uri,
      displayHost: `${protocol}//${authority}`,
      scheme: protocol,
      isDesktopScheme: true,
      isLoopback: false,
    };
  }

  if (protocol === 'http:') {
    if (!isLoopbackHttpHost(parsed.hostname)) {
      return {
        ok: false,
        error: 'Plain HTTP redirect_uri is only allowed for localhost, 127.0.0.1, or [::1].',
      };
    }
    return {
      ok: true,
      uri,
      displayHost: parsed.host,
      scheme: protocol,
      isDesktopScheme: false,
      isLoopback: true,
    };
  }

  if (protocol === 'https:') {
    if (isDisallowedPrivateOrLocalHost(parsed.hostname)) {
      return {
        ok: false,
        error: 'HTTPS redirect_uri must target a public host (private, loopback, or metadata addresses are rejected).',
      };
    }
    return {
      ok: true,
      uri,
      displayHost: parsed.host,
      scheme: protocol,
      isDesktopScheme: false,
      isLoopback: false,
    };
  }

  return {
    ok: false,
    error: `Unsupported redirect_uri scheme "${protocol}".`,
  };
}

/**
 * SSRF-safe validation for CIMD (Client ID Metadata Document) `client_id` URLs.
 * Strictly requires public HTTPS without credentials, fragments, localhost, or private/reserved IPs.
 */
export function validateCimdClientIdUrl(
  rawClientId: string,
): { readonly ok: true; readonly url: URL } | { readonly ok: false; readonly error: string } {
  if (typeof rawClientId !== 'string') {
    return { ok: false, error: 'client_id must be a string.' };
  }
  const trimmed = rawClientId.trim();
  if (!trimmed || trimmed.length > 2048 || CONTROL_CHARS_RE.test(trimmed) || /\s/.test(trimmed)) {
    return { ok: false, error: 'CIMD client_id URL is invalid.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'CIMD client_id is not a valid URL.' };
  }

  if (parsed.protocol.toLowerCase() !== 'https:') {
    return { ok: false, error: 'CIMD client_id must use https://.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'CIMD client_id must not contain credentials.' };
  }

  if (parsed.hash) {
    return { ok: false, error: 'CIMD client_id must not contain a fragment.' };
  }

  if (isDisallowedPrivateOrLocalHost(parsed.hostname)) {
    return {
      ok: false,
      error: 'CIMD client_id must resolve to a public HTTPS host (private, local, and metadata hosts are blocked).',
    };
  }

  return { ok: true, url: parsed };
}

// ---------------------------------------------------------------------------
// PKCE S256 & RFC 8707 Resource Validation
// ---------------------------------------------------------------------------

export function isValidPkceCodeChallenge(value: string): boolean {
  return typeof value === 'string' && PKCE_CODE_CHALLENGE_RE.test(value);
}

export function isValidPkceCodeVerifier(value: string): boolean {
  return typeof value === 'string' && PKCE_CODE_VERIFIER_RE.test(value);
}

export async function computePkceS256Challenge(codeVerifier: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', utf8ToBytes(codeVerifier));
  return bytesToBase64Url(new Uint8Array(digest));
}

export async function verifyPkceS256(
  codeVerifier: string,
  codeChallenge: string,
): Promise<boolean> {
  if (!isValidPkceCodeVerifier(codeVerifier) || !isValidPkceCodeChallenge(codeChallenge)) {
    return false;
  }
  const computed = await computePkceS256Challenge(codeVerifier);
  return constantTimeEqual(utf8ToBytes(computed), utf8ToBytes(codeChallenge));
}

export function validateMcpResource(
  rawResource: string | null | undefined,
  canonicalResource: string,
): { readonly ok: true; readonly resource: string | null } | { readonly ok: false; readonly error: string } {
  if (rawResource === null || rawResource === undefined || rawResource === '') {
    return { ok: true, resource: null };
  }
  if (typeof rawResource !== 'string') {
    return { ok: false, error: 'resource must be a string.' };
  }
  const trimmed = rawResource.trim();
  if (!trimmed) {
    return { ok: true, resource: null };
  }
  const expected = canonicalResource.replace(/\/+$/, '');
  if (trimmed !== expected) {
    return {
      ok: false,
      error: `Invalid resource indicator. Expected exact canonical MCP resource "${expected}".`,
    };
  }
  return { ok: true, resource: expected };
}

export function normalizeMcpScopes(rawScope: unknown): {
  readonly scope: string;
  readonly scopes: readonly McpOAuthScope[];
} | null {
  if (rawScope === undefined || rawScope === null) {
    return { scope: MCP_OAUTH_DEFAULT_SCOPE, scopes: [...MCP_OAUTH_SCOPES] };
  }
  if (typeof rawScope !== 'string' || rawScope.length > 512) return null;
  const tokens = [...new Set(rawScope.trim().split(/\s+/))];
  if (!tokens.every((token): token is McpOAuthScope => MCP_OAUTH_SCOPE_SET.has(token))) return null;
  return { scope: tokens.join(' '), scopes: tokens };
}

function sanitizeClientName(raw: unknown, fallback = 'MCP Client'): string | null {
  if (raw === undefined || raw === null) {
    return fallback;
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (cleaned.length < 1 || cleaned.length > 80) {
    return null;
  }
  return cleaned;
}

// ---------------------------------------------------------------------------
// Dynamic Client Registration (RFC 7591) & CIMD Resolution
// ---------------------------------------------------------------------------

export interface DynamicClientRegistrationInput {
  readonly client_name?: unknown;
  readonly redirect_uris?: unknown;
  readonly token_endpoint_auth_method?: unknown;
  readonly grant_types?: unknown;
  readonly response_types?: unknown;
  readonly scope?: unknown;
}

export interface DynamicClientRegistrationResponse {
  readonly client_id: string;
  readonly client_id_issued_at: number;
  readonly client_name: string;
  readonly redirect_uris: readonly string[];
  readonly grant_types: readonly ['authorization_code'];
  readonly response_types: readonly ['code'];
  readonly token_endpoint_auth_method: 'none';
  readonly scope: string;
}

export type DynamicClientRegistrationResult =
  | { readonly ok: true; readonly client: DynamicClientRegistrationResponse }
  | { readonly ok: false; readonly status: 400 | 503; readonly error: string; readonly error_description: string };

export interface McpOAuthStorageOptions {
  readonly kv?: CloudflareKvBinding | null;
  readonly allowDemoFallback?: boolean;
  readonly fetchImpl?: typeof globalThis.fetch;
}

async function resolveKv(options?: McpOAuthStorageOptions): Promise<CloudflareKvBinding | null> {
  if (options && 'kv' in options) {
    return options.kv ?? null;
  }
  const cfEnv = await getCloudflareEnv();
  return cfEnv?.GATEWAY_KV ?? null;
}

export async function registerDynamicMcpClient(
  input: DynamicClientRegistrationInput,
  options?: McpOAuthStorageOptions,
): Promise<DynamicClientRegistrationResult> {
  if (!Array.isArray(input.redirect_uris) || input.redirect_uris.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_redirect_uri',
      error_description: 'redirect_uris must be a non-empty array of 1 to 8 valid URIs.',
    };
  }

  if (input.redirect_uris.length > MAX_REDIRECT_URIS_PER_CLIENT) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_redirect_uri',
      error_description: `At most ${MAX_REDIRECT_URIS_PER_CLIENT} redirect_uris may be registered per client.`,
    };
  }

  const validatedUris: string[] = [];
  const seenUris = new Set<string>();
  for (const rawUri of input.redirect_uris) {
    if (typeof rawUri !== 'string') {
      return {
        ok: false,
        status: 400,
        error: 'invalid_redirect_uri',
        error_description: 'Every entry in redirect_uris must be a string.',
      };
    }
    const checked = validateMcpRedirectUri(rawUri);
    if (!checked.ok) {
      return {
        ok: false,
        status: 400,
        error: 'invalid_redirect_uri',
        error_description: checked.error,
      };
    }
    if (!seenUris.has(checked.uri)) {
      seenUris.add(checked.uri);
      validatedUris.push(checked.uri);
    }
  }

  const authMethod =
    input.token_endpoint_auth_method === undefined || input.token_endpoint_auth_method === null
      ? 'none'
      : input.token_endpoint_auth_method;
  if (authMethod !== 'none') {
    return {
      ok: false,
      status: 400,
      error: 'invalid_client_metadata',
      error_description: 'Only public PKCE clients with token_endpoint_auth_method "none" are supported.',
    };
  }

  if (input.grant_types !== undefined) {
    if (
      !Array.isArray(input.grant_types) ||
      input.grant_types.length !== 1 || input.grant_types[0] !== 'authorization_code'
    ) {
      return {
        ok: false,
        status: 400,
        error: 'invalid_client_metadata',
        error_description: 'grant_types must contain only "authorization_code".',
      };
    }
  }

  if (input.response_types !== undefined) {
    if (!Array.isArray(input.response_types) || !input.response_types.includes('code')) {
      return {
        ok: false,
        status: 400,
        error: 'invalid_client_metadata',
        error_description: 'response_types must include "code".',
      };
    }
  }

  const clientName = sanitizeClientName(input.client_name, 'MCP Client');
  if (!clientName) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_client_metadata',
      error_description: 'client_name must be between 1 and 80 characters.',
    };
  }

  const registered = normalizeMcpScopes(input.scope);
  if (!registered) {
    return { ok: false, status: 400, error: 'invalid_scope', error_description: 'Unknown MCP scope.' };
  }
  const { scope } = registered;
  const nowMs = Date.now();
  const issuedAt = Math.floor(nowMs / 1000);
  const exp = nowMs + MCP_CLIENT_TTL_MS;

  const kv = await resolveKv(options);
  // Prefer stateless AES-256-GCM sealed client_id (`mcp_c1_...`) whenever vault master key is
  // configured -> ZERO Cloudflare KV writes on unauthenticated Dynamic Client Registration!
  const masterKey = await getVaultMasterKey(Boolean(options?.allowDemoFallback));
  let clientId: string;

  if (masterKey) {
    const sealedPayload = {
      v: 1 as const,
      n: clientName,
      r: validatedUris,
      s: scope,
      i: issuedAt,
      e: exp,
    };
    const envelope = await encryptSecret(
      JSON.stringify(sealedPayload),
      masterKey,
      'mcp-oauth-client:v1',
    );
    clientId = `${MCP_SEALED_CLIENT_PREFIX}${bytesToBase64Url(
      utf8ToBytes(JSON.stringify(envelope)),
    )}`;
    if (clientId.length > 4096) {
      return {
        ok: false,
        status: 400,
        error: 'invalid_client_metadata',
        error_description:
          'Serialized client metadata exceeds the 4096-character limit. Provide fewer or shorter redirect_uris or host a CIMD metadata document.',
      };
    }
    const localRecord: StoredMcpClientRecord = {
      v: 1,
      clientId,
      clientName,
      redirectUris: validatedUris,
      tokenEndpointAuthMethod: 'none',
      scope,
      issuedAt,
      exp,
    };
    setBoundedMap(getLocalClientsMap(), clientId, localRecord);
  } else if (kv) {
    clientId = `mcp_client_${randomBase64Url(24)}`;
    const record: StoredMcpClientRecord = {
      v: 1,
      clientId,
      clientName,
      redirectUris: validatedUris,
      tokenEndpointAuthMethod: 'none',
      scope,
      issuedAt,
      exp,
    };
    await kv.put(`${MCP_CLIENT_KV_PREFIX}${clientId}`, JSON.stringify(record), {
      expirationTtl: MCP_CLIENT_TTL_SECONDS,
    });
  } else {
    return {
      ok: false,
      status: 503,
      error: 'server_error',
      error_description: 'OAuth client registry is temporarily unavailable.',
    };
  }

  return {
    ok: true,
    client: {
      client_id: clientId,
      client_id_issued_at: issuedAt,
      client_name: clientName,
      redirect_uris: validatedUris,
      grant_types: ['authorization_code'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope,
    },
  };
}

async function readResponseTextWithCap(
  response: Response,
  maxBytes: number,
): Promise<{ readonly ok: true; readonly text: string } | { readonly ok: false; readonly error: string }> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return { ok: false, error: 'CIMD metadata document exceeds 64KB size limit.' };
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (utf8ToBytes(text).byteLength > maxBytes) {
      return { ok: false, error: 'CIMD metadata document exceeds 64KB size limit.' };
    }
    return { ok: true, text };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, error: 'CIMD metadata document exceeds 64KB size limit.' };
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: bytesToUtf8(merged) };
}

export async function resolveMcpClient(
  rawClientId: string,
  rawRedirectUri: string,
  options?: McpOAuthStorageOptions,
): Promise<
  | { readonly ok: true; readonly client: ResolvedMcpClient }
  | { readonly ok: false; readonly error: 'invalid_client' | 'invalid_redirect_uri'; readonly error_description: string }
> {
  const clientId = rawClientId.trim();
  const redirectChecked = validateMcpRedirectUri(rawRedirectUri);
  if (!redirectChecked.ok) {
    return {
      ok: false,
      error: 'invalid_redirect_uri',
      error_description: redirectChecked.error,
    };
  }

  if (!clientId || clientId.length > 4096) {
    return {
      ok: false,
      error: 'invalid_client',
      error_description: 'Missing or invalid client_id.',
    };
  }

  // 1. CIMD (Client ID Metadata Document — MCP 2025-11+ / OpenAI standard)
  if (clientId.startsWith('https://') || clientId.startsWith('http://')) {
    const urlCheck = validateCimdClientIdUrl(clientId);
    if (!urlCheck.ok) {
      return {
        ok: false,
        error: 'invalid_client',
        error_description: urlCheck.error,
      };
    }

    const fetchFn = options?.fetchImpl ?? globalThis.fetch;
    let res: Response;
    try {
      res = await fetchFn(urlCheck.url.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Wireseal-MCP-OAuth/1.0 (+https://wireseal.dev)',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(CIMD_TIMEOUT_MS),
      });
    } catch {
      return {
        ok: false,
        error: 'invalid_client',
        error_description: 'Failed to fetch Client ID Metadata Document (timeout, network error, or disallowed redirect).',
      };
    }

    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      return {
        ok: false,
        error: 'invalid_client',
        error_description: 'Failed to fetch Client ID Metadata Document (disallowed redirect).',
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        error: 'invalid_client',
        error_description: `Client ID Metadata Document returned HTTP ${res.status}.`,
      };
    }

    const bodyResult = await readResponseTextWithCap(res, MAX_CIMD_BODY_BYTES);
    if (!bodyResult.ok) {
      return {
        ok: false,
        error: 'invalid_client',
        error_description: bodyResult.error,
      };
    }

    let meta: unknown;
    try {
      meta = JSON.parse(bodyResult.text);
    } catch {
      return {
        ok: false,
        error: 'invalid_client',
        error_description: 'Client ID Metadata Document is not valid JSON.',
      };
    }

    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
      return {
        ok: false,
        error: 'invalid_client',
        error_description: 'Client ID Metadata Document must be a JSON object.',
      };
    }

    const record = meta as Record<string, unknown>;
    if (record.client_id !== clientId) {
      return {
        ok: false,
        error: 'invalid_client',
        error_description: 'CIMD metadata client_id does not exactly match the requested client_id URL.',
      };
    }

    if (
      !Array.isArray(record.redirect_uris) ||
      record.redirect_uris.length === 0 ||
      record.redirect_uris.length > MAX_CIMD_REDIRECT_URIS
    ) {
      return {
        ok: false,
        error: 'invalid_redirect_uri',
        error_description: 'CIMD metadata must declare at least one valid redirect_uri.',
      };
    }

    const exactMatch = record.redirect_uris.some(
      (candidate) => typeof candidate === 'string' && candidate === redirectChecked.uri,
    );
    if (!exactMatch) {
      return {
        ok: false,
        error: 'invalid_redirect_uri',
        error_description: 'redirect_uri does not exactly match any redirect_uris in the CIMD document.',
      };
    }

    const clientName =
      sanitizeClientName(record.client_name, urlCheck.url.hostname) ?? urlCheck.url.hostname;

    return {
      ok: true,
      client: {
        clientId,
        clientName,
        source: 'cimd',
        scope: normalizeMcpScopes(record.scope)?.scope ?? '',
        redirectUri: redirectChecked.uri,
        redirectDisplayHost: redirectChecked.displayHost,
        isDesktopScheme: redirectChecked.isDesktopScheme,
        isLoopback: redirectChecked.isLoopback,
        verifiedDomain: urlCheck.url.hostname,
      },
    };
  }

  // 2. KV-backed Dynamic Client Registration (`mcp_client_...`)
  if (MCP_CLIENT_ID_RE.test(clientId)) {
    const kv = await resolveKv(options);
    let stored: StoredMcpClientRecord | null = null;
    if (kv) {
      const raw = await kv.get(`${MCP_CLIENT_KV_PREFIX}${clientId}`, 'text');
      if (raw) {
        try {
          stored = JSON.parse(raw) as StoredMcpClientRecord;
        } catch {
          stored = null;
        }
      }
    } else {
      stored = getLocalClientsMap().get(clientId) ?? null;
    }

    if (!stored || stored.v !== 1 || stored.clientId !== clientId || Date.now() > stored.exp) {
      return {
        ok: false,
        error: 'invalid_client',
        error_description: 'Unknown or expired MCP OAuth client_id.',
      };
    }

    if (!stored.redirectUris.includes(redirectChecked.uri)) {
      return {
        ok: false,
        error: 'invalid_redirect_uri',
        error_description: 'redirect_uri is not registered for this client_id.',
      };
    }

    return {
      ok: true,
      client: {
        clientId: stored.clientId,
        clientName: stored.clientName,
        source: 'dcr',
        scope: stored.scope,
        redirectUri: redirectChecked.uri,
        redirectDisplayHost: redirectChecked.displayHost,
        isDesktopScheme: redirectChecked.isDesktopScheme,
        isLoopback: redirectChecked.isLoopback,
        verifiedDomain: null,
      },
    };
  }

  // 3. Self-contained encrypted fallback DCR (`mcp_c1_...`) for local dev without KV
  if (clientId.startsWith(MCP_SEALED_CLIENT_PREFIX)) {
    const masterKey = await getVaultMasterKey(Boolean(options?.allowDemoFallback));
    if (!masterKey) {
      return {
        ok: false,
        error: 'invalid_client',
        error_description: 'Unable to verify sealed client_id without master key.',
      };
    }

    try {
      const rawSealed = clientId.slice(MCP_SEALED_CLIENT_PREFIX.length);
      const envelope = JSON.parse(bytesToUtf8(base64UrlToBytes(rawSealed))) as EncryptedEnvelope;
      const plaintext = await decryptSecret(envelope, masterKey, 'mcp-oauth-client:v1');
      const parsed = JSON.parse(plaintext) as {
        readonly v?: unknown;
        readonly n?: unknown;
        readonly r?: unknown;
        readonly s?: unknown;
        readonly e?: unknown;
      };
      if (
        parsed.v !== 1 ||
        typeof parsed.n !== 'string' ||
        !Array.isArray(parsed.r) ||
        typeof parsed.e !== 'number' ||
        Date.now() > parsed.e
      ) {
        return {
          ok: false,
          error: 'invalid_client',
          error_description: 'Invalid or expired client_id.',
        };
      }
      const redirectUris = parsed.r.filter((item): item is string => typeof item === 'string');
      if (!redirectUris.includes(redirectChecked.uri)) {
        return {
          ok: false,
          error: 'invalid_redirect_uri',
          error_description: 'redirect_uri is not registered for this client_id.',
        };
      }
      return {
        ok: true,
        client: {
          clientId,
          clientName: sanitizeClientName(parsed.n, 'MCP Client') ?? 'MCP Client',
          source: 'dcr-sealed',
          scope: normalizeMcpScopes(parsed.s)?.scope ?? '',
          redirectUri: redirectChecked.uri,
          redirectDisplayHost: redirectChecked.displayHost,
          isDesktopScheme: redirectChecked.isDesktopScheme,
          isLoopback: redirectChecked.isLoopback,
          verifiedDomain: null,
        },
      };
    } catch {
      return {
        ok: false,
        error: 'invalid_client',
        error_description: 'Malformed or tampered client_id.',
      };
    }
  }

  return {
    ok: false,
    error: 'invalid_client',
    error_description: 'Unrecognized client_id. Register via RFC 7591 DCR or use an HTTPS CIMD URL.',
  };
}

// ---------------------------------------------------------------------------
// Authorize Request Validation & Redirect Construction
// ---------------------------------------------------------------------------

export interface RawMcpAuthorizeParams {
  readonly response_type?: string | null;
  readonly client_id?: string | null;
  readonly redirect_uri?: string | null;
  readonly code_challenge?: string | null;
  readonly code_challenge_method?: string | null;
  readonly scope?: string | null;
  readonly state?: string | null;
  readonly resource?: string | null;
}

export type ValidateAuthorizeResult =
  | { readonly ok: true; readonly request: ValidatedMcpAuthorizeRequest }
  | {
      readonly ok: false;
      readonly error:
        | 'invalid_request'
        | 'invalid_scope'
        | 'unsupported_response_type'
        | 'invalid_client'
        | 'invalid_redirect_uri'
        | 'invalid_target';
      readonly error_description: string;
    };

export async function validateMcpAuthorizeRequest(
  params: RawMcpAuthorizeParams,
  canonicalResource: string,
  options?: McpOAuthStorageOptions,
): Promise<ValidateAuthorizeResult> {
  const clientId = params.client_id?.trim() ?? '';
  const redirectUri = params.redirect_uri?.trim() ?? '';

  if (!clientId) {
    return {
      ok: false,
      error: 'invalid_client',
      error_description: 'Missing required client_id parameter.',
    };
  }

  if (!redirectUri) {
    return {
      ok: false,
      error: 'invalid_redirect_uri',
      error_description: 'Missing required redirect_uri parameter.',
    };
  }

  // Always validate client + redirect_uri FIRST so we NEVER redirect to an untrusted URI
  const resolvedClient = await resolveMcpClient(clientId, redirectUri, options);
  if (!resolvedClient.ok) {
    return {
      ok: false,
      error: resolvedClient.error,
      error_description: resolvedClient.error_description,
    };
  }

  const responseType = params.response_type?.trim() ?? '';
  if (responseType !== 'code') {
    return {
      ok: false,
      error: 'unsupported_response_type',
      error_description: 'Only response_type=code (OAuth 2.1 Authorization Code + PKCE) is supported.',
    };
  }

  const codeChallengeMethod = params.code_challenge_method?.trim() ?? '';
  if (codeChallengeMethod !== 'S256') {
    return {
      ok: false,
      error: 'invalid_request',
      error_description:
        codeChallengeMethod === 'plain'
          ? 'PKCE code_challenge_method=plain is forbidden by OAuth 2.1. Use S256.'
          : 'PKCE code_challenge_method=S256 is required.',
    };
  }

  const codeChallenge = params.code_challenge ?? '';
  if (!isValidPkceCodeChallenge(codeChallenge)) {
    return {
      ok: false,
      error: 'invalid_request',
      error_description: 'Missing or invalid PKCE code_challenge (expected a canonical 43-character S256 challenge).',
    };
  }

  const resourceCheck = validateMcpResource(params.resource, canonicalResource);
  if (!resourceCheck.ok) {
    return {
      ok: false,
      error: 'invalid_target',
      error_description: resourceCheck.error,
    };
  }

  const rawState = params.state ?? null;
  if (rawState !== null && (rawState.length > 512 || CONTROL_CHARS_RE.test(rawState))) {
    return {
      ok: false,
      error: 'invalid_request',
      error_description: 'Invalid state parameter.',
    };
  }

  const registered = normalizeMcpScopes(resolvedClient.client.scope);
  const requested = params.scope == null ? registered : normalizeMcpScopes(params.scope);
  if (!registered || !requested || requested.scopes.some((scope) => !registered.scopes.includes(scope))) {
    return { ok: false, error: 'invalid_scope', error_description: 'Scope is unknown or not registered for this client.' };
  }
  const { scope, scopes } = requested;

  return {
    ok: true,
    request: {
      client: resolvedClient.client,
      codeChallenge,
      codeChallengeMethod: 'S256',
      scope,
      scopes,
      state: rawState && rawState.length > 0 ? rawState : null,
      resource: resourceCheck.resource,
      canonicalResource: canonicalResource.replace(/\/+$/, ''),
    },
  };
}

export function buildVerifiedOAuthRedirectUrl(
  verifiedRedirectUri: string,
  params: Readonly<Record<string, string | null | undefined>>,
): string {
  const target = new URL(verifiedRedirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') {
      target.searchParams.set(key, value);
    }
  }
  return target.toString();
}

// ---------------------------------------------------------------------------
// Single-Use Authorization Code Issuance & Token Exchange
// ---------------------------------------------------------------------------

async function openVerificationDb() {
  const url = await readRuntimeEnvVar('DATABASE_URL');
  if (url) return createNeonHttpDb(url);
  const binding = (await getCloudflareEnv())?.NEON_HD as { connectionString?: string } | undefined;
  if (binding?.connectionString) return createHyperdriveDb(binding.connectionString, { maxConnections: 1 });
  const mode = await readRuntimeEnvVar('ENVIRONMENT');
  if (mode === 'production' || mode === 'staging') throw new Error('Missing OAuth database');
  return null;
}

// identifier is indexed but not unique. Reuse it as the primary key as well.
// Never switch to a weaker store on a database error.
async function storeSingleUse(
  identifier: string, fallbackKey: string, value: string, exp: number, options?: McpOAuthStorageOptions,
): Promise<void> {
  const db = await openVerificationDb();
  if (db) {
    try {
      await db.insert(verification).values({ id: identifier, identifier, value, expiresAt: new Date(exp) });
      return;
    } finally {
      await closeWiresealDb(db);
    }
  }
  const kv = await resolveKv(options);
  if (kv) {
    await kv.put(fallbackKey, value, { expirationTtl: Math.ceil((exp - Date.now()) / 1000) });
  } else {
    setBoundedMap(getLocalCodesMap(), fallbackKey, { envelopeJson: value, exp });
  }
}

async function consumeSingleUse(
  identifier: string, fallbackKey: string, options?: McpOAuthStorageOptions,
): Promise<string | null> {
  const db = await openVerificationDb();
  if (db) {
    try {
      const deleted = await db.execute<{ value: string }>(sql`
        DELETE FROM ${verification} WHERE identifier = ${identifier} AND expires_at > NOW() RETURNING value
      `);
      const rows = 'rows' in deleted ? deleted.rows : deleted;
      return rows.length === 1 ? rows[0]!.value : null;
    } finally {
      await closeWiresealDb(db);
    }
  }

  // Local demo/test storage only. No await between checking and claiming the entry.
  const kv = await resolveKv(options);
  const local = getLocalCodesMap();
  const entry = local.get(fallbackKey);
  const value = kv ? await kv.get(fallbackKey, 'text') : entry?.envelopeJson;
  const now = Date.now();
  if (!value || (entry && entry.exp <= now)) return null;
  pruneExpiredConsumedCodes(now);
  const consumed = getConsumedCodesMap();
  if (consumed.has(fallbackKey)) return null;
  setBoundedMap(consumed, fallbackKey, now + 600_000);
  local.delete(fallbackKey);
  await kv?.delete?.(fallbackKey);
  return value;
}

export const MAX_MCP_RETURN_BYTES = 16 * 1024;
const RESUME_ID = /^[A-Za-z0-9_-]{32}$/;

export async function saveMcpAuthorizeRequest(
  path: string, requestUrl: URL, options?: McpOAuthStorageOptions,
): Promise<string | null> {
  if (utf8ToBytes(path).length > MAX_MCP_RETURN_BYTES) return null;
  const url = new URL(path, requestUrl);
  if (url.origin !== requestUrl.origin || url.pathname !== '/oauth/authorize') return null;
  const { mcpResource } = await resolveMcpOAuthOrigins(requestUrl);
  const params = url.searchParams;
  const validated = await validateMcpAuthorizeRequest({
    client_id: params.get('client_id'), redirect_uri: params.get('redirect_uri'),
    response_type: params.get('response_type'), state: params.get('state'),
    code_challenge: params.get('code_challenge'), code_challenge_method: params.get('code_challenge_method'),
    scope: params.get('scope'), resource: params.get('resource'),
  }, mcpResource, options);
  if (!validated.ok) return null;
  const id = randomBase64Url(24);
  const identifier = `mcp-oauth-req:${id}`;
  await storeSingleUse(identifier, identifier, path, Date.now() + 600_000, options);
  return `/api/oauth/mcp/authorize?req=${id}`;
}

export async function consumeMcpAuthorizeRequest(id: string): Promise<string | null> {
  if (!RESUME_ID.test(id)) return null;
  const identifier = `mcp-oauth-req:${id}`;
  return consumeSingleUse(identifier, identifier);
}

export async function issueMcpAuthorizationCode(
  input: {
    readonly actor: CredentialActor;
    readonly request: ValidatedMcpAuthorizeRequest;
    readonly zdrOnly: boolean;
  },
  options?: McpOAuthStorageOptions,
): Promise<
  | { readonly ok: true; readonly code: string; readonly expiresIn: number }
  | { readonly ok: false; readonly error: string }
> {
  const allowDemo = Boolean(options?.allowDemoFallback || input.actor.isDemo);
  const masterKey = await getVaultMasterKey(allowDemo);
  if (!masterKey) {
    return {
      ok: false,
      error: 'OAuth vault encryption key (WIRESEAL_BYOK_MASTER_KEY) is unavailable.',
    };
  }

  const codeId = randomBase64Url(24);
  const code = `mcp_code_${codeId}`;
  const exp = Date.now() + MCP_CODE_TTL_MS;

  const ticket: McpAuthCodeTicket = {
    v: 1,
    codeId,
    userId: input.actor.userId,
    isDemo: input.actor.isDemo,
    clientId: input.request.client.clientId,
    clientName: input.request.client.clientName,
    redirectUri: input.request.client.redirectUri,
    codeChallenge: input.request.codeChallenge,
    codeChallengeMethod: 'S256',
    scope: input.request.scope,
    resource: input.request.resource,
    zdrOnly: Boolean(input.zdrOnly),
    exp,
  };

  const envelope = await encryptSecret(
    JSON.stringify(ticket),
    masterKey,
    `mcp-oauth-code:${codeId}`,
  );
  const envelopeJson = JSON.stringify(envelope);

  try {
    await storeSingleUse(
      `mcp-oauth-code:${await sha256Hex(code)}`, `${MCP_CODE_KV_PREFIX}${codeId}`,
      envelopeJson, exp, options,
    );
  } catch {
    return { ok: false, error: 'Authorization code storage is unavailable.' };
  }

  return { ok: true, code, expiresIn: MCP_CODE_TTL_SECONDS };
}

export interface MintMcpApiKeyInput {
  readonly userId: string;
  readonly isDemo: boolean;
  readonly clientName: string;
  readonly zdrOnly: boolean;
  readonly scope: string;
  readonly kv: CloudflareKvBinding | null;
  readonly allowDemo: boolean;
}

export type MintMcpApiKeyResult =
  | { readonly ok: true; readonly plaintextKey: string; readonly keyId: string }
  | {
      readonly ok: false;
      readonly status: 400 | 429 | 503;
      readonly error: string;
      readonly error_description: string;
      readonly retryAfterSeconds?: number;
    };

async function mintScopedMcpApiKey(input: MintMcpApiKeyInput): Promise<MintMcpApiKeyResult> {
  const rawSecretBytes = new Uint8Array(new ArrayBuffer(32));
  globalThis.crypto.getRandomValues(rawSecretBytes);
  const plaintextKey = `wsl_live_${bytesToBase64Url(rawSecretBytes)}`;
  const keyHash = await sha256Hex(plaintextKey);
  const visibleStart = plaintextKey.slice(0, 15);
  const keyId = `key_${randomBase64Url(10)}`;
  const now = new Date();
  const keyName = `MCP · ${input.clientName}`.slice(0, 64);
  const oauthScopes = input.scope
    .split(/\s+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const serializedMetadata = serializeApiKeyMetadata({
    ...(input.zdrOnly ? { zdrOnly: true } : {}),
    ...(oauthScopes.length > 0 ? { oauthScopes } : {}),
  });

  if (!input.isDemo) {
    const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
    if (!databaseUrl) {
      return {
        ok: false,
        status: 503,
        error: 'server_error',
        error_description: 'Database unavailable for token issuance.',
      };
    }

    const db = createNeonHttpDb(databaseUrl);
    const quotaCheck = await mintApiKeyInNeon(db, {
      id: keyId,
      name: keyName,
      start: visibleStart,
      key: keyHash,
      userId: input.userId,
      rateLimitMax: 120,
      metadata: serializedMetadata,
      expiresAt: null,
    });
    if (!quotaCheck.ok) {
      return {
        ok: false,
        status: quotaCheck.status,
        error: quotaCheck.status === 429 ? 'temporarily_unavailable' : 'access_denied',
        error_description: quotaCheck.error,
        ...(quotaCheck.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: quotaCheck.retryAfterSeconds }
          : {}),
      };
    }

    // Gateway populates its cache after checking the revocation fence.
    return { ok: true, plaintextKey, keyId };
  }

  if (!input.allowDemo) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_grant',
      error_description: 'Demo authorization codes cannot be exchanged outside local development.',
    };
  }

  const demoStore = getDemoKeysStore();
  const existing = demoStore.get(input.userId) ?? [];
  const demoQuota = checkDemoKeyMintQuota(input.userId, existing, now.getTime());
  if (!demoQuota.ok) {
    return {
      ok: false,
      status: demoQuota.status,
      error: demoQuota.status === 429 ? 'temporarily_unavailable' : 'access_denied',
      error_description: demoQuota.error,
      ...(demoQuota.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: demoQuota.retryAfterSeconds }
        : {}),
    };
  }
  recordDemoKeyMint(input.userId, now.getTime());

  const record: MaskedApiKeyRecord = {
    id: keyId,
    name: keyName,
    start: visibleStart,
    prefix: 'wsl_live_',
    enabled: true,
    createdAt: now.toISOString(),
    lastRequest: null,
    requestCount: 0,
    expiresAt: null,
    rateLimitMax: 120,
    zdrOnly: input.zdrOnly,
    scopePreset: input.zdrOnly ? 'zdr' : 'all',
    allowedModels: [],
    redactSecrets: false,
    compactContext: false,
    cacheEnabled: false,
  };
  demoStore.set(input.userId, [record, ...existing]);

  return { ok: true, plaintextKey, keyId };
}

export interface ExchangeMcpTokenInput {
  readonly grant_type?: string | null;
  readonly code?: string | null;
  readonly redirect_uri?: string | null;
  readonly client_id?: string | null;
  readonly code_verifier?: string | null;
  readonly resource?: string | null;
  readonly refresh_token?: string | null;
  readonly claim_token?: string | null;
  readonly subject_token?: string | null;
}

export type ExchangeMcpTokenResult =
  | {
      readonly ok: true;
      readonly access_token: string;
      readonly token_type: 'Bearer';
      readonly scope: string;
    }
  | {
      readonly ok: false;
      readonly status: 400 | 429 | 503;
      readonly error: string;
      readonly error_description: string;
      readonly retryAfterSeconds?: number;
    };

export async function exchangeMcpAuthorizationCode(
  input: ExchangeMcpTokenInput,
  canonicalResource: string,
  options?: McpOAuthStorageOptions & {
    readonly mintApiKeyImpl?: (mintInput: MintMcpApiKeyInput) => Promise<MintMcpApiKeyResult>;
  },
): Promise<ExchangeMcpTokenResult> {
  const grantType = input.grant_type?.trim() ?? '';
  if (grantType !== 'authorization_code') {
    return {
      ok: false,
      status: 400,
      error: 'unsupported_grant_type',
      error_description:
        'Only grant_type=authorization_code is supported.',
    };
  }

  const code = input.code?.trim() ?? '';
  const redirectUri = input.redirect_uri?.trim() ?? '';
  const clientId = input.client_id?.trim() ?? '';
  const codeVerifier = input.code_verifier ?? '';

  if (!code || !redirectUri || !clientId || !codeVerifier) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_request',
      error_description: 'Missing required parameter(s): code, redirect_uri, client_id, and code_verifier are all required.',
    };
  }

  if (!MCP_CODE_RE.test(code)) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_grant',
      error_description: 'Invalid or expired authorization code.',
    };
  }

  if (!isValidPkceCodeVerifier(codeVerifier)) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_grant',
      error_description: 'Invalid PKCE code_verifier format.',
    };
  }

  const resourceCheck = validateMcpResource(input.resource, canonicalResource);
  if (!resourceCheck.ok) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_target',
      error_description: resourceCheck.error,
    };
  }

  const codeId = code.slice('mcp_code_'.length);
  let envelopeJson: string | null;
  try {
    envelopeJson = await consumeSingleUse(
      `mcp-oauth-code:${await sha256Hex(code)}`, `${MCP_CODE_KV_PREFIX}${codeId}`, options,
    );
  } catch {
    return { ok: false, status: 503, error: 'server_error', error_description: 'Authorization code storage is unavailable.' };
  }
  if (!envelopeJson) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_grant',
      error_description: 'Invalid, expired, or already used authorization code.',
    };
  }

  const allowDemo = Boolean(options?.allowDemoFallback);
  const masterKey = await getVaultMasterKey(allowDemo);
  if (!masterKey) {
    return {
      ok: false,
      status: 503,
      error: 'server_error',
      error_description: 'OAuth vault encryption key is unavailable.',
    };
  }

  let ticket: McpAuthCodeTicket;
  try {
    const envelope = JSON.parse(envelopeJson) as EncryptedEnvelope;
    const plaintext = await decryptSecret(envelope, masterKey, `mcp-oauth-code:${codeId}`);
    const parsed = JSON.parse(plaintext) as Partial<McpAuthCodeTicket>;
    if (
      parsed.v !== 1 ||
      parsed.codeId !== codeId ||
      typeof parsed.userId !== 'string' ||
      typeof parsed.isDemo !== 'boolean' ||
      typeof parsed.clientId !== 'string' ||
      typeof parsed.clientName !== 'string' ||
      typeof parsed.redirectUri !== 'string' ||
      typeof parsed.codeChallenge !== 'string' ||
      parsed.codeChallengeMethod !== 'S256' ||
      typeof parsed.scope !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return {
        ok: false,
        status: 400,
        error: 'invalid_grant',
        error_description: 'Corrupted authorization code ticket.',
      };
    }
    ticket = {
      v: 1,
      codeId: parsed.codeId,
      userId: parsed.userId,
      isDemo: parsed.isDemo,
      clientId: parsed.clientId,
      clientName: parsed.clientName,
      redirectUri: parsed.redirectUri,
      codeChallenge: parsed.codeChallenge,
      codeChallengeMethod: 'S256',
      scope: parsed.scope,
      resource: typeof parsed.resource === 'string' ? parsed.resource : null,
      zdrOnly: Boolean(parsed.zdrOnly),
      exp: parsed.exp,
    };
  } catch {
    return {
      ok: false,
      status: 400,
      error: 'invalid_grant',
      error_description: 'Invalid authorization code.',
    };
  }

  if (Date.now() >= ticket.exp) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_grant',
      error_description: 'Authorization code has expired.',
    };
  }

  if (!constantTimeEqual(utf8ToBytes(ticket.clientId), utf8ToBytes(clientId))) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_grant',
      error_description: 'client_id does not match the authorization request.',
    };
  }

  if (!constantTimeEqual(utf8ToBytes(ticket.redirectUri), utf8ToBytes(redirectUri))) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_grant',
      error_description: 'redirect_uri does not match the authorization request.',
    };
  }

  // RFC 8707: resource indicator must stay identical between /authorize and /token
  if ((ticket.resource ?? null) !== (resourceCheck.resource ?? null)) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_target',
      error_description: 'resource parameter does not match the original authorization request.',
    };
  }

  const pkceValid = await verifyPkceS256(codeVerifier, ticket.codeChallenge);
  if (!pkceValid) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_grant',
      error_description: 'PKCE S256 code_verifier verification failed.',
    };
  }

  const minter = options?.mintApiKeyImpl ?? mintScopedMcpApiKey;
  const minted = await minter({
    userId: ticket.userId,
    isDemo: ticket.isDemo,
    clientName: ticket.clientName,
    zdrOnly: ticket.zdrOnly,
    scope: ticket.scope,
    kv: await resolveKv(options),
    allowDemo,
  });

  if (!minted.ok) {
    if (minted.status === 429) {
      const retryHint =
        minted.retryAfterSeconds !== undefined
          ? `after waiting ${minted.retryAfterSeconds}s (Retry-After)`
          : 'after the Retry-After delay';
      return {
        ...minted,
        error_description: `${minted.error_description} This single-use authorization code has been consumed; restart the authorization flow ${retryHint}.`,
      };
    }
    return minted;
  }

  return {
    ok: true,
    access_token: minted.plaintextKey,
    token_type: 'Bearer',
    scope: ticket.scope,
  };
}

// ---------------------------------------------------------------------------
// Same-Origin CSRF Verification for Browser Consent POST
// ---------------------------------------------------------------------------

export function isSameOriginRequest(
  reqHeaders: Headers,
  allowedOrigins: readonly string[],
): boolean {
  const allowedSet = new Set(
    allowedOrigins
      .map((origin) => origin.trim().replace(/\/+$/, '').toLowerCase())
      .filter((origin) => origin.length > 0),
  );
  if (allowedSet.size === 0) return false;

  const originHeader = reqHeaders.get('origin')?.trim();
  if (originHeader) {
    return allowedSet.has(originHeader.replace(/\/+$/, '').toLowerCase());
  }

  const refererHeader = reqHeaders.get('referer')?.trim();
  if (refererHeader) {
    try {
      const refOrigin = new URL(refererHeader).origin.toLowerCase();
      return allowedSet.has(refOrigin);
    } catch {
      return false;
    }
  }

  return false;
}

export async function isMcpOAuthDemoFallbackAllowed(
  reqHeaders: Headers,
  requestUrl: URL,
): Promise<boolean> {
  return isLocalDemoAllowed(reqHeaders, requestUrl);
}
