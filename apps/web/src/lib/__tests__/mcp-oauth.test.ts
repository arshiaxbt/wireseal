// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildAuthorizationServerMetadata,
  buildProtectedResourceMetadata,
  computePkceS256Challenge,
  exchangeMcpAuthorizationCode,
  isSameOriginRequest,
  issueMcpAuthorizationCode,
  registerDynamicMcpClient,
  resetMcpOAuthMemoryStoresForTests,
  resolveMcpClient,
  validateCimdClientIdUrl,
  validateMcpAuthorizeRequest,
  validateMcpRedirectUri,
  validateMcpResource,
  verifyPkceS256,
} from '../mcp-oauth';
import { sanitizeOAuthReturnTo } from '../oauth-pkce';
import type { CloudflareKvBinding } from '../runtime-env';
import {
  GET as getAuthServerMetadata,
  OPTIONS as optionsAuthServerMetadata,
} from '@/app/.well-known/oauth-authorization-server/route';
import {
  GET as getProtectedResourceMetadata,
  OPTIONS as optionsProtectedResourceMetadata,
} from '@/app/.well-known/oauth-protected-resource/route';
import {
  OPTIONS as optionsRegister,
  POST as postRegister,
} from '@/app/api/oauth/mcp/register/route';
import {
  OPTIONS as optionsToken,
  POST as postToken,
} from '@/app/api/oauth/mcp/token/route';

function createMemoryKv(): CloudflareKvBinding & {
  readonly store: Map<string, { value: string; ttl?: number }>;
  readonly deletedKeys: string[];
} {
  const store = new Map<string, { value: string; ttl?: number }>();
  const deletedKeys: string[] = [];
  return {
    store,
    deletedKeys,
    async get(key: string) {
      return store.get(key)?.value ?? null;
    },
    async put(key: string, value: string, options?: { expirationTtl?: number }) {
      store.set(key, { value, ttl: options?.expirationTtl });
    },
    async delete(key: string) {
      deletedKeys.push(key);
      store.delete(key);
    },
  };
}

const VALID_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk_extra_entropy_12345';
const CANONICAL_RESOURCE = 'https://api.wireseal.dev/mcp';

describe('MCP OAuth 2.1 Core Engine', () => {
  beforeEach(() => {
    resetMcpOAuthMemoryStoresForTests();
  });

  afterEach(() => {
    resetMcpOAuthMemoryStoresForTests();
  });

  describe('RFC 8414 & RFC 9728 Metadata', () => {
    it('builds exact RFC 8414 Authorization Server Metadata', () => {
      const meta = buildAuthorizationServerMetadata('https://wireseal.dev/');
      expect(meta).toEqual({
        issuer: 'https://wireseal.dev',
        authorization_endpoint: 'https://wireseal.dev/oauth/authorize',
        token_endpoint: 'https://wireseal.dev/api/oauth/mcp/token',
        registration_endpoint: 'https://wireseal.dev/api/oauth/mcp/register',
        revocation_endpoint: 'https://wireseal.dev/api/oauth/mcp/revoke',
        revocation_endpoint_auth_methods_supported: ['none'],
        response_types_supported: ['code'],
        grant_types_supported: [
          'authorization_code',
          'refresh_token',
          'urn:workos:agent-auth:grant-type:claim',
        ],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        scopes_supported: ['mcp:read', 'mcp:inference'],
        client_id_metadata_document_supported: true,
        service_documentation: 'https://wireseal.dev/connect',
      });
    });

    it('builds exact RFC 9728 Protected Resource Metadata', () => {
      const meta = buildProtectedResourceMetadata(
        'https://wireseal.dev',
        'https://api.wireseal.dev/mcp/',
      );
      expect(meta).toEqual({
        resource: 'https://api.wireseal.dev/mcp',
        authorization_servers: ['https://wireseal.dev'],
        scopes_supported: ['mcp:read', 'mcp:inference'],
        bearer_methods_supported: ['header'],
        resource_name: 'Wireseal Verified Free AI MCP Server',
        resource_documentation: 'https://wireseal.dev/connect',
      });
    });
  });

  describe('Strict Redirect URI Validation & SSRF Blocking', () => {
    const allowedUris = [
      'https://claude.ai/api/mcp/auth_callback',
      'https://chatgpt.com/connector_platform_oauth_redirect',
      'https://1.1.1.1/oauth/callback',
      'http://localhost:8787/callback',
      'http://127.0.0.1:43210/oauth/cb',
      'http://[::1]:54321/oauth/cb',
      'cursor://anysphere.cursor-retrieval/oauth/wireseal/callback',
      'vscode://vscode.mcp/callback',
      'vscode-insiders://vscode.mcp/callback',
      'windsurf://auth/callback',
      'claude://oauth/callback',
      'chatgpt://oauth/callback',
    ];

    it.each(allowedUris)('allows valid MCP redirect_uri: %s', (uri) => {
      const result = validateMcpRedirectUri(uri);
      expect(result.ok).toBe(true);
    });

    const rejectedUris = [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'http://example.com/callback',
      'http://10.0.0.1/callback',
      'https://10.0.0.1/callback',
      'https://172.16.0.1/callback',
      'https://172.31.255.254/callback',
      'https://192.168.1.10/callback',
      'https://169.254.169.254/latest/meta-data/',
      'https://0.0.0.0/callback',
      'https://127.0.0.1/callback',
      'https://localhost/callback',
      'https://[fc00::1]/callback',
      'https://[fd12:3456:789a::1]/callback',
      'https://[fe80::1]/callback',
      'https://[::1]/callback',
      'https://[::]/callback',
      'https://[::ffff:169.254.169.254]/callback',
      'https://[::ffff:10.0.0.5]/callback',
      'https://metadata/computeMetadata/v1',
      'https://metadata.google.internal/computeMetadata/v1',
      'https://example.com/callback#fragment',
      'https://user:pass@example.com/callback',
      'customscheme://evil/callback',
      'cursor:no-authority',
    ];

    it.each(rejectedUris)('rejects unsafe redirect_uri: %s', (uri) => {
      const result = validateMcpRedirectUri(uri);
      expect(result.ok).toBe(false);
    });
  });

  describe('PKCE S256 & RFC 8707 Resource Validation', () => {
    it('verifies matching S256 verifier and rejects wrong/short verifiers', async () => {
      const challenge = await computePkceS256Challenge(VALID_VERIFIER);
      expect(challenge.length).toBe(43);
      expect(await verifyPkceS256(VALID_VERIFIER, challenge)).toBe(true);
      expect(await verifyPkceS256(`${VALID_VERIFIER}x`, challenge)).toBe(false);
      expect(await verifyPkceS256('too_short', challenge)).toBe(false);
    });

    it('strictly rejects plain and missing PKCE code_challenge_method', async () => {
      const kv = createMemoryKv();
      const reg = await registerDynamicMcpClient(
        {
          client_name: 'Cursor IDE',
          redirect_uris: ['cursor://anysphere.cursor-retrieval/oauth/callback'],
        },
        { kv },
      );
      expect(reg.ok).toBe(true);
      if (!reg.ok) return;

      const challenge = await computePkceS256Challenge(VALID_VERIFIER);

      const plainAttempt = await validateMcpAuthorizeRequest(
        {
          response_type: 'code',
          client_id: reg.client.client_id,
          redirect_uri: 'cursor://anysphere.cursor-retrieval/oauth/callback',
          code_challenge: challenge,
          code_challenge_method: 'plain',
        },
        CANONICAL_RESOURCE,
        { kv },
      );
      expect(plainAttempt.ok).toBe(false);
      if (!plainAttempt.ok) {
        expect(plainAttempt.error).toBe('invalid_request');
        expect(plainAttempt.error_description).toContain('plain');
      }

      const missingPkce = await validateMcpAuthorizeRequest(
        {
          response_type: 'code',
          client_id: reg.client.client_id,
          redirect_uri: 'cursor://anysphere.cursor-retrieval/oauth/callback',
        },
        CANONICAL_RESOURCE,
        { kv },
      );
      expect(missingPkce.ok).toBe(false);
    });

    it('enforces exact canonical RFC 8707 resource with no trailing slash mismatch', () => {
      expect(validateMcpResource(undefined, CANONICAL_RESOURCE)).toEqual({
        ok: true,
        resource: null,
      });
      expect(validateMcpResource('https://api.wireseal.dev/mcp', CANONICAL_RESOURCE)).toEqual({
        ok: true,
        resource: 'https://api.wireseal.dev/mcp',
      });
      expect(validateMcpResource('https://api.wireseal.dev/mcp/', CANONICAL_RESOURCE).ok).toBe(
        false,
      );
      expect(validateMcpResource('https://evil.example.com/mcp', CANONICAL_RESOURCE).ok).toBe(
        false,
      );
    });
  });

  describe('Dynamic Client Registration (RFC 7591)', () => {
    it('registers KV-backed client with 30-day TTL and validates exact redirect_uri', async () => {
      const kv = createMemoryKv();
      const reg = await registerDynamicMcpClient(
        {
          client_name: 'Claude Desktop',
          redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
        },
        { kv },
      );

      expect(reg.ok).toBe(true);
      if (!reg.ok) return;
      expect(reg.client.client_id.startsWith('mcp_client_')).toBe(true);
      expect(reg.client.token_endpoint_auth_method).toBe('none');

      const kvEntry = kv.store.get(`mcp_oauth_client:${reg.client.client_id}`);
      expect(kvEntry?.ttl).toBe(30 * 24 * 60 * 60);

      const resolvedOk = await resolveMcpClient(
        reg.client.client_id,
        'https://claude.ai/api/mcp/auth_callback',
        { kv },
      );
      expect(resolvedOk.ok).toBe(true);

      const resolvedMismatch = await resolveMcpClient(
        reg.client.client_id,
        'https://evil.example.com/callback',
        { kv },
      );
      expect(resolvedMismatch.ok).toBe(false);
    });

    it('supports encrypted self-contained mcp_c1_ fallback when KV is absent', async () => {
      const reg = await registerDynamicMcpClient(
        {
          client_name: 'Local Dev CLI',
          redirect_uris: ['http://127.0.0.1:41234/cb'],
        },
        { kv: null, allowDemoFallback: true },
      );

      expect(reg.ok).toBe(true);
      if (!reg.ok) return;
      expect(reg.client.client_id.startsWith('mcp_c1_')).toBe(true);

      const resolved = await resolveMcpClient(reg.client.client_id, 'http://127.0.0.1:41234/cb', {
        kv: null,
        allowDemoFallback: true,
      });
      expect(resolved.ok).toBe(true);
      if (resolved.ok) {
        expect(resolved.client.source).toBe('dcr-sealed');
        expect(resolved.client.clientName).toBe('Local Dev CLI');
      }
    });

    it('rejects non-none auth methods and >8 redirect URIs', async () => {
      const kv = createMemoryKv();
      const badAuth = await registerDynamicMcpClient(
        {
          client_name: 'Confidential App',
          redirect_uris: ['https://example.com/cb'],
          token_endpoint_auth_method: 'client_secret_basic',
        },
        { kv },
      );
      expect(badAuth.ok).toBe(false);

      const tooMany = await registerDynamicMcpClient(
        {
          client_name: 'Too Many URIs',
          redirect_uris: Array.from({ length: 9 }, (_, i) => `https://app${i}.example.com/cb`),
        },
        { kv },
      );
      expect(tooMany.ok).toBe(false);
    });
  });

  describe('CIMD (Client ID Metadata Document) & SSRF Protection', () => {
    it('blocks private IPs, localhost, credentials, and non-HTTPS CIMD URLs', () => {
      const badUrls = [
        'http://example.com/client.json',
        'https://localhost/client.json',
        'https://127.0.0.1/client.json',
        'https://169.254.169.254/latest/meta-data/',
        'https://10.1.2.3/client.json',
        'https://192.168.1.1/client.json',
        'https://172.20.0.1/client.json',
        'https://[fc00::1]/client.json',
        'https://[fe80::1]/client.json',
        'https://[::ffff:169.254.169.254]/client.json',
        'https://user:secret@example.com/client.json',
        'https://metadata.google.internal/client.json',
      ];
      for (const url of badUrls) {
        expect(validateCimdClientIdUrl(url).ok).toBe(false);
      }
    });

    it('fetches public HTTPS CIMD with redirect:manual (blocking 3xx safely on Workers), verifies client_id & redirect_uri, and enforces 64KB cap', async () => {
      const cimdUrl = 'https://chatgpt.com/.well-known/oauth-client.json';
      let observedRedirectMode: RequestRedirect | undefined;

      const mockFetch: typeof fetch = async (input, init) => {
        observedRedirectMode = init?.redirect;
        expect(String(input)).toBe(cimdUrl);
        return new Response(
          JSON.stringify({
            client_id: cimdUrl,
            client_name: 'ChatGPT Connectors',
            redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      };

      const resolved = await resolveMcpClient(
        cimdUrl,
        'https://chatgpt.com/connector_platform_oauth_redirect',
        { fetchImpl: mockFetch },
      );
      expect(observedRedirectMode).toBe('manual');
      expect(resolved.ok).toBe(true);
      if (resolved.ok) {
        expect(resolved.client.source).toBe('cimd');
        expect(resolved.client.clientName).toBe('ChatGPT Connectors');
        expect(resolved.client.verifiedDomain).toBe('chatgpt.com');
      }

      // Explicitly reject 302 redirects without following (SSRF protection under redirect:'manual')
      const redirectFetch: typeof fetch = async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
        });
      const redirectRes = await resolveMcpClient(
        cimdUrl,
        'https://chatgpt.com/connector_platform_oauth_redirect',
        { fetchImpl: redirectFetch },
      );
      expect(redirectRes.ok).toBe(false);
      if (!redirectRes.ok) {
        expect(redirectRes.error_description).toContain('redirect');
      }

      // Reject mismatched meta.client_id
      const mismatchFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            client_id: 'https://other.example.com/client.json',
            client_name: 'Spoofed',
            redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
          }),
          { status: 200 },
        );
      const mismatchRes = await resolveMcpClient(
        cimdUrl,
        'https://chatgpt.com/connector_platform_oauth_redirect',
        { fetchImpl: mismatchFetch },
      );
      expect(mismatchRes.ok).toBe(false);

      // Reject oversized >64KB CIMD body
      const hugeFetch: typeof fetch = async () =>
        new Response('a'.repeat(70 * 1024), { status: 200 });
      const hugeRes = await resolveMcpClient(
        cimdUrl,
        'https://chatgpt.com/connector_platform_oauth_redirect',
        { fetchImpl: hugeFetch },
      );
      expect(hugeRes.ok).toBe(false);
    });
  });

  describe('Single-Use Authorization Code & Replay Prevention', () => {
    it('exchanges once, deletes from KV before minting, and rejects replay with 400 invalid_grant', async () => {
      const kv = createMemoryKv();
      const challenge = await computePkceS256Challenge(VALID_VERIFIER);

      const reg = await registerDynamicMcpClient(
        {
          client_name: 'VS Code MCP',
          redirect_uris: ['http://127.0.0.1:49152/callback'],
        },
        { kv },
      );
      expect(reg.ok).toBe(true);
      if (!reg.ok) return;

      const authReq = await validateMcpAuthorizeRequest(
        {
          response_type: 'code',
          client_id: reg.client.client_id,
          redirect_uri: 'http://127.0.0.1:49152/callback',
          code_challenge: challenge,
          code_challenge_method: 'S256',
          scope: 'mcp:read mcp:inference',
          resource: CANONICAL_RESOURCE,
          state: 'opaque-state-123',
        },
        CANONICAL_RESOURCE,
        { kv },
      );
      expect(authReq.ok).toBe(true);
      if (!authReq.ok) return;

      const issued = await issueMcpAuthorizationCode(
        {
          actor: { userId: 'usr_test_123', isDemo: true },
          request: authReq.request,
          zdrOnly: true,
        },
        { kv, allowDemoFallback: true },
      );
      expect(issued.ok).toBe(true);
      if (!issued.ok) return;

      // Ensure stored KV ticket is encrypted (no plaintext userId or codeChallenge)
      const codeId = issued.code.slice('mcp_code_'.length);
      const rawStored = kv.store.get(`mcp_oauth_code:${codeId}`)?.value ?? '';
      expect(rawStored).toContain('"algorithm":"AES-256-GCM"');
      expect(rawStored).not.toContain('usr_test_123');
      expect(rawStored).not.toContain(challenge);

      let deletedBeforeMint = false;
      const firstExchange = await exchangeMcpAuthorizationCode(
        {
          grant_type: 'authorization_code',
          code: issued.code,
          redirect_uri: 'http://127.0.0.1:49152/callback',
          client_id: reg.client.client_id,
          code_verifier: VALID_VERIFIER,
          resource: CANONICAL_RESOURCE,
        },
        CANONICAL_RESOURCE,
        {
          kv,
          allowDemoFallback: true,
          mintApiKeyImpl: async (mintInput) => {
            // Prove KV key was already deleted BEFORE token minting runs
            deletedBeforeMint =
              !kv.store.has(`mcp_oauth_code:${codeId}`) &&
              kv.deletedKeys.includes(`mcp_oauth_code:${codeId}`);
            expect(mintInput.zdrOnly).toBe(true);
            expect(mintInput.clientName).toBe('VS Code MCP');
            return { ok: true, plaintextKey: 'wsl_live_mock_minted_token_123', keyId: 'key_mock' };
          },
        },
      );

      expect(deletedBeforeMint).toBe(true);
      expect(firstExchange).toEqual({
        ok: true,
        access_token: 'wsl_live_mock_minted_token_123',
        token_type: 'Bearer',
        scope: 'mcp:read mcp:inference',
      });

      // Second exchange (replay attack) MUST fail with 400 invalid_grant
      const replayExchange = await exchangeMcpAuthorizationCode(
        {
          grant_type: 'authorization_code',
          code: issued.code,
          redirect_uri: 'http://127.0.0.1:49152/callback',
          client_id: reg.client.client_id,
          code_verifier: VALID_VERIFIER,
          resource: CANONICAL_RESOURCE,
        },
        CANONICAL_RESOURCE,
        { kv, allowDemoFallback: true },
      );
      expect(replayExchange.ok).toBe(false);
      if (!replayExchange.ok) {
        expect(replayExchange.status).toBe(400);
        expect(replayExchange.error).toBe('invalid_grant');
      }
    });

    it('burns the code on failed PKCE verification and rejects resource mismatch between /authorize and /token', async () => {
      const challenge = await computePkceS256Challenge(VALID_VERIFIER);

      const reg = await registerDynamicMcpClient(
        {
          client_name: 'Local Test',
          redirect_uris: ['http://localhost:9999/cb'],
        },
        { kv: null, allowDemoFallback: true },
      );
      expect(reg.ok).toBe(true);
      if (!reg.ok) return;

      const authReq = await validateMcpAuthorizeRequest(
        {
          response_type: 'code',
          client_id: reg.client.client_id,
          redirect_uri: 'http://localhost:9999/cb',
          code_challenge: challenge,
          code_challenge_method: 'S256',
          resource: CANONICAL_RESOURCE,
        },
        CANONICAL_RESOURCE,
        { kv: null, allowDemoFallback: true },
      );
      expect(authReq.ok).toBe(true);
      if (!authReq.ok) return;

      // Test 1: Wrong PKCE verifier consumes the code so subsequent retry with valid verifier fails
      const issued1 = await issueMcpAuthorizationCode(
        {
          actor: { userId: 'demo-user-local', isDemo: true },
          request: authReq.request,
          zdrOnly: false,
        },
        { kv: null, allowDemoFallback: true },
      );
      expect(issued1.ok).toBe(true);
      if (!issued1.ok) return;

      const badPkce = await exchangeMcpAuthorizationCode(
        {
          grant_type: 'authorization_code',
          code: issued1.code,
          redirect_uri: 'http://localhost:9999/cb',
          client_id: reg.client.client_id,
          code_verifier: 'wrong_verifier_with_at_least_43_valid_characters_0123456789',
          resource: CANONICAL_RESOURCE,
        },
        CANONICAL_RESOURCE,
        { kv: null, allowDemoFallback: true },
      );
      expect(badPkce.ok).toBe(false);
      if (!badPkce.ok) {
        expect(badPkce.error).toBe('invalid_grant');
      }

      const retryAfterBadPkce = await exchangeMcpAuthorizationCode(
        {
          grant_type: 'authorization_code',
          code: issued1.code,
          redirect_uri: 'http://localhost:9999/cb',
          client_id: reg.client.client_id,
          code_verifier: VALID_VERIFIER,
          resource: CANONICAL_RESOURCE,
        },
        CANONICAL_RESOURCE,
        { kv: null, allowDemoFallback: true },
      );
      expect(retryAfterBadPkce.ok).toBe(false);
      if (!retryAfterBadPkce.ok) {
        expect(retryAfterBadPkce.error).toBe('invalid_grant');
      }

      // Test 2: Missing resource on /token when bound on /authorize fails with invalid_target
      const issued2 = await issueMcpAuthorizationCode(
        {
          actor: { userId: 'demo-user-local', isDemo: true },
          request: authReq.request,
          zdrOnly: false,
        },
        { kv: null, allowDemoFallback: true },
      );
      expect(issued2.ok).toBe(true);
      if (!issued2.ok) return;

      const resourceMismatch = await exchangeMcpAuthorizationCode(
        {
          grant_type: 'authorization_code',
          code: issued2.code,
          redirect_uri: 'http://localhost:9999/cb',
          client_id: reg.client.client_id,
          code_verifier: VALID_VERIFIER,
          resource: null,
        },
        CANONICAL_RESOURCE,
        { kv: null, allowDemoFallback: true },
      );
      expect(resourceMismatch.ok).toBe(false);
      if (!resourceMismatch.ok) {
        expect(resourceMismatch.error).toBe('invalid_target');
      }
    });
  });

  describe('Same-Origin CSRF & OAuth return_to Hygiene', () => {
    it('enforces exact Origin/Referer match on consent POST', () => {
      const okOrigin = new Headers({ origin: 'https://wireseal.dev' });
      expect(isSameOriginRequest(okOrigin, ['https://wireseal.dev'])).toBe(true);

      const okReferer = new Headers({
        referer: 'https://wireseal.dev/oauth/authorize?client_id=abc',
      });
      expect(isSameOriginRequest(okReferer, ['https://wireseal.dev'])).toBe(true);

      const evilOrigin = new Headers({ origin: 'https://wireseal.dev.evil.com' });
      expect(isSameOriginRequest(evilOrigin, ['https://wireseal.dev'])).toBe(false);

      const missingHeaders = new Headers();
      expect(isSameOriginRequest(missingHeaders, ['https://wireseal.dev'])).toBe(false);
    });

    it('restricts sanitizeOAuthReturnTo strictly to relative /oauth/authorize paths', () => {
      expect(
        sanitizeOAuthReturnTo('/oauth/authorize?client_id=mcp_123&response_type=code'),
      ).toBe('/oauth/authorize?client_id=mcp_123&response_type=code');
      expect(sanitizeOAuthReturnTo('https://evil.com/oauth/authorize')).toBeNull();
      expect(sanitizeOAuthReturnTo('//evil.com/oauth/authorize')).toBeNull();
      expect(sanitizeOAuthReturnTo('/keys')).toBeNull();
      expect(sanitizeOAuthReturnTo('/oauth/authorize\\@evil.com')).toBeNull();
    });
  });

  describe('Route Handler HTTP Contracts (RFC 8414, 9728, 7591, 6749)', () => {
    it('serves /.well-known/oauth-authorization-server with CORS * and Cache-Control', async () => {
      const preflight = await optionsAuthServerMetadata();
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBe('*');

      const res = await getAuthServerMetadata(
        new Request('https://wireseal.dev/.well-known/oauth-authorization-server'),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(res.headers.get('cache-control')).toBe('public, max-age=300');
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.issuer).toBe('https://wireseal.dev');
      expect(body.authorization_endpoint).toBe('https://wireseal.dev/oauth/authorize');
      expect(body.token_endpoint).toBe('https://wireseal.dev/api/oauth/mcp/token');
      expect(body.registration_endpoint).toBe('https://wireseal.dev/api/oauth/mcp/register');
      expect(body.code_challenge_methods_supported).toEqual(['S256']);
      expect(body.client_id_metadata_document_supported).toBe(true);
    });

    it('serves /.well-known/oauth-protected-resource with CORS * and domain-matching portal resource', async () => {
      const preflight = await optionsProtectedResourceMetadata();
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBe('*');

      const res = await getProtectedResourceMetadata(
        new Request('https://wireseal.dev/.well-known/oauth-protected-resource'),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.resource).toBe('https://wireseal.dev');
      expect(body.authorization_servers).toEqual(['https://wireseal.dev']);
    });

    it('registers via POST /api/oauth/mcp/register and exchanges via form-urlencoded AND JSON on /token', async () => {
      const prevDb = process.env.DATABASE_URL;
      const prevEnv = process.env.ENVIRONMENT;
      delete process.env.DATABASE_URL;
      delete process.env.ENVIRONMENT;

      try {
        const regOpt = await optionsRegister();
        expect(regOpt.status).toBe(204);
        expect(regOpt.headers.get('access-control-allow-origin')).toBe('*');

        const regRes = await postRegister(
          new Request('http://localhost:3000/api/oauth/mcp/register', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Host: 'localhost:3000',
            },
            body: JSON.stringify({
              client_name: 'Route Test IDE',
              redirect_uris: ['http://127.0.0.1:51515/cb'],
            }),
          }),
        );
        expect(regRes.status).toBe(201);
        expect(regRes.headers.get('access-control-allow-origin')).toBe('*');
        const regJson = (await regRes.json()) as { client_id: string; client_name: string };
        expect(regJson.client_name).toBe('Route Test IDE');

        const challenge = await computePkceS256Challenge(VALID_VERIFIER);
        const validated = await validateMcpAuthorizeRequest(
          {
            response_type: 'code',
            client_id: regJson.client_id,
            redirect_uri: 'http://127.0.0.1:51515/cb',
            code_challenge: challenge,
            code_challenge_method: 'S256',
            resource: CANONICAL_RESOURCE,
          },
          CANONICAL_RESOURCE,
          { kv: null, allowDemoFallback: true },
        );
        expect(validated.ok).toBe(true);
        if (!validated.ok) return;

        // 1) Exchange via application/x-www-form-urlencoded
        const issuedForm = await issueMcpAuthorizationCode(
          {
            actor: { userId: 'demo-user-local', isDemo: true },
            request: validated.request,
            zdrOnly: false,
          },
          { kv: null, allowDemoFallback: true },
        );
        expect(issuedForm.ok).toBe(true);
        if (!issuedForm.ok) return;

        const tokOpt = await optionsToken();
        expect(tokOpt.status).toBe(204);
        expect(tokOpt.headers.get('access-control-allow-origin')).toBe('*');

        const formBody = new URLSearchParams({
          grant_type: 'authorization_code',
          code: issuedForm.code,
          redirect_uri: 'http://127.0.0.1:51515/cb',
          client_id: regJson.client_id,
          code_verifier: VALID_VERIFIER,
          resource: CANONICAL_RESOURCE,
        });
        const formTokenRes = await postToken(
          new Request('http://localhost:3000/api/oauth/mcp/token', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              Host: 'localhost:3000',
            },
            body: formBody.toString(),
          }),
        );
        expect(formTokenRes.status).toBe(200);
        expect(formTokenRes.headers.get('cache-control')).toBe('no-store');
        expect(formTokenRes.headers.get('pragma')).toBe('no-cache');
        expect(formTokenRes.headers.get('access-control-allow-origin')).toBe('*');
        const formTokenJson = (await formTokenRes.json()) as {
          access_token: string;
          token_type: string;
          scope: string;
        };
        expect(formTokenJson.access_token.startsWith('wsl_live_')).toBe(true);
        expect(formTokenJson.token_type).toBe('Bearer');
        expect(formTokenJson.scope).toBe('mcp:read mcp:inference');

        // Replay of the same code via JSON MUST return 400 invalid_grant
        const replayRes = await postToken(
          new Request('http://localhost:3000/api/oauth/mcp/token', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Host: 'localhost:3000',
            },
            body: JSON.stringify({
              grant_type: 'authorization_code',
              code: issuedForm.code,
              redirect_uri: 'http://127.0.0.1:51515/cb',
              client_id: regJson.client_id,
              code_verifier: VALID_VERIFIER,
              resource: CANONICAL_RESOURCE,
            }),
          }),
        );
        expect(replayRes.status).toBe(400);
        const replayJson = (await replayRes.json()) as { error: string };
        expect(replayJson.error).toBe('invalid_grant');

        // 2) Exchange a fresh code via application/json
        const issuedJson = await issueMcpAuthorizationCode(
          {
            actor: { userId: 'demo-user-local', isDemo: true },
            request: validated.request,
            zdrOnly: true,
          },
          { kv: null, allowDemoFallback: true },
        );
        expect(issuedJson.ok).toBe(true);
        if (!issuedJson.ok) return;

        const jsonTokenRes = await postToken(
          new Request('http://localhost:3000/api/oauth/mcp/token', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Host: 'localhost:3000',
            },
            body: JSON.stringify({
              grant_type: 'authorization_code',
              code: issuedJson.code,
              redirect_uri: 'http://127.0.0.1:51515/cb',
              client_id: regJson.client_id,
              code_verifier: VALID_VERIFIER,
              resource: CANONICAL_RESOURCE,
            }),
          }),
        );
        expect(jsonTokenRes.status).toBe(200);
        const jsonTokenBody = (await jsonTokenRes.json()) as {
          access_token: string;
          token_type: string;
        };
        expect(jsonTokenBody.access_token.startsWith('wsl_live_')).toBe(true);
        expect(jsonTokenBody.token_type).toBe('Bearer');
      } finally {
        if (prevDb !== undefined) process.env.DATABASE_URL = prevDb;
        if (prevEnv !== undefined) process.env.ENVIRONMENT = prevEnv;
      }
    });
  });
});
