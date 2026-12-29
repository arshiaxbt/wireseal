// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WiresealCloudflareEnv } from '../runtime-env';

const { mockGetCloudflareEnv, mockNextHeadersState } = vi.hoisted(() => ({
  mockGetCloudflareEnv: vi.fn<() => Promise<WiresealCloudflareEnv | null>>(async () => null),
  mockNextHeadersState: { current: new Headers({ host: 'wireseal.dev' }) },
}));

vi.mock('next/headers', () => ({
  headers: async () => mockNextHeadersState.current,
  cookies: async () => ({
    get: () => undefined,
  }),
}));

vi.mock('../runtime-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../runtime-env')>();
  return {
    ...actual,
    getCloudflareEnv: () => mockGetCloudflareEnv(),
  };
});

import { GET as getAgentCard } from '@/app/.well-known/agent-card.json/route';
import { GET as getArdJson } from '@/app/.well-known/ard.json/route';
import { GET as getAiCatalog } from '@/app/.well-known/ai-catalog.json/route';
import { GET as getApiCatalog } from '@/app/.well-known/api-catalog/route';
import { GET as getMcpServerCard } from '@/app/.well-known/mcp/server-card.json/route';
import { GET as getWellKnownMcpJson } from '@/app/.well-known/mcp.json/route';
import { GET as getPoppyJson } from '@/app/.well-known/poppy.json/route';
import { GET as getHttpMessageSigDir } from '@/app/.well-known/http-message-signatures-directory/route';
import { GET as getSecurityTxt } from '@/app/.well-known/security.txt/route';
import {
  GET as getWellKnownSearch,
  POST as postWellKnownSearch,
  OPTIONS as optionsWellKnownSearch,
} from '@/app/.well-known/search/route';
import { GET as getOAuthAuthServer } from '@/app/.well-known/oauth-authorization-server/route';
import { GET as getOAuthProtectedResource } from '@/app/.well-known/oauth-protected-resource/route';
import { OPTIONS as optionsIdentities } from '@/app/api/account/identities/route';
import {
  DELETE as deleteKeys,
  GET as getKeys,
  OPTIONS as optionsKeys,
  PATCH as patchKeys,
  POST as postKeys,
} from '@/app/api/keys/route';
import {
  GET as getKeysTelemetry,
  OPTIONS as optionsTelemetry,
} from '@/app/api/keys/telemetry/route';
import { GET as getAuthMd } from '@/app/auth.md/route';
import { GET as getAsk, POST as postAsk } from '@/app/ask/route';
import { GET as getIndexMd } from '@/app/index.md/route';
import { GET as getLlmsTxt } from '@/app/llms.txt/route';
import { GET as getModelsLlmsTxt } from '@/app/models/llms.txt/route';
import { GET as getGuidesLlmsTxt } from '@/app/guides/llms.txt/route';
import { GET as getDevelopersLlmsTxt } from '@/app/developers/llms.txt/route';
import { GET as getRobotsTxt } from '@/app/robots.txt/route';
import { GET as getSchemamapXml } from '@/app/schemamap.xml/route';
import { metadata as chatMetadata } from '@/app/chat/page';
import { metadata as keysMetadata } from '@/app/keys/page';
import { metadata as guidesMetadata } from '@/app/guides/page';
import { mountWebMcpTools } from '@/components/webmcp-bridge';
import {
  extractSearchTerms,
  MAX_SEARCH_QUERY_CHARS,
  MAX_SEARCH_TERMS,
  runSiteSearch,
  sanitizeSearchQuery,
} from '@/lib/site-search-corpus';
import { buildAgentDiscoveryLinkHeader, proxy } from '@/proxy';
import nextConfig from '../../../next.config';

const WEB_ROOT = resolve(import.meta.dirname, '../../..');
const REPO_ROOT = resolve(WEB_ROOT, '../..');

function walkTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === '.open-next') {
      continue;
    }
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      walkTsFiles(full, out);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx') || entry.name.endsWith('.mjs')) &&
      !entry.name.endsWith('.test.ts')
    ) {
      out.push(full);
    }
  }
  return out;
}

describe('V81 External Graders, Agentic Discovery, Security Headers & Lighthouse 100/100 A11y', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.ENVIRONMENT;
    delete process.env.NEXT_PUBLIC_APP_URL;
    mockGetCloudflareEnv.mockReset();
    mockGetCloudflareEnv.mockResolvedValue(null);
    mockNextHeadersState.current = new Headers({ host: 'wireseal.dev' });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('serves spec-compliant ARD /.well-known/ard.json and backward-compatible /.well-known/ai-catalog.json', async () => {
    const [ardRes, aiCatalogRes] = await Promise.all([getArdJson(), getAiCatalog()]);
    expect(ardRes.status).toBe(200);
    expect(aiCatalogRes.status).toBe(200);
    expect(ardRes.headers.get('X-Robots-Tag')).toBe('noindex, follow');
    expect(ardRes.headers.get('Cross-Origin-Resource-Policy')).toBe('cross-origin');
    expect(aiCatalogRes.headers.get('Cross-Origin-Resource-Policy')).toBe('cross-origin');

    const ard = (await ardRes.json()) as {
      specVersion: string;
      host: { displayName: string; identifier: string; documentationUrl: string };
      entries: Array<Record<string, unknown>>;
    };
    // Keep ard.json root strictly clean for Chrome Lighthouse ard-schema validation
    expect(Object.keys(ard).sort()).toEqual(['entries', 'host', 'specVersion']);
    expect(ard.specVersion).toBe('1.0');
    expect(ard.host).toEqual({
      displayName: 'Wireseal',
      identifier: 'did:web:wireseal.dev',
      documentationUrl: 'https://wireseal.dev/guides',
    });
    expect(Array.isArray(ard.entries)).toBe(true);
    expect(ard.entries).toHaveLength(6);

    const expectedUrns = [
      'urn:air:wireseal.dev:gateway:mcp',
      'urn:air:wireseal.dev:docs:mcp',
      'urn:air:wireseal.dev:api:api',
      'urn:air:wireseal.dev:agent:agent',
      'urn:air:wireseal.dev:nlweb-ask:api',
      'urn:air:wireseal.dev:skills:skill',
    ];
    expect(ard.entries.map((e) => e.identifier)).toEqual(expectedUrns);

    const allowedTrustManifestKeys = new Set([
      'contributor',
      'subject',
      'signature',
      'additionalSignatures',
      'trustSchema',
      'attestations',
      'provenance',
      'extensions',
    ]);
    const allowedAttestationKeys = new Set(['type', 'uri', 'digest', 'size', 'description']);
    const allowedProvenanceKeys = new Set([
      'relation',
      'sourceId',
      'sourceDigest',
      'registryUri',
      'statementUri',
      'signatureRef',
    ]);
    const allowedTrustSchemaKeys = new Set([
      'identifier',
      'version',
      'governanceUri',
      'verificationMethods',
    ]);

    for (const entry of ard.entries) {
      expect(String(entry.identifier)).toMatch(/^urn:air:wireseal\.dev:[a-z0-9-]+:[a-z0-9-]+$/);
      expect(typeof entry.displayName).toBe('string');
      expect(typeof entry.type).toBe('string');
      expect(typeof entry.url).toBe('string');
      expect('data' in entry).toBe(false);
      // Lighthouse ARD §4.5: no deprecated singular trustManifest; strict closed trustManifests[]
      expect('trustManifest' in entry).toBe(false);
      expect(Array.isArray(entry.trustManifests)).toBe(true);
      const manifests = entry.trustManifests as Array<Record<string, unknown>>;
      expect(manifests).toHaveLength(1);
      const tm = manifests[0]!;
      expect('identity' in tm).toBe(false);
      for (const key of Object.keys(tm)) {
        expect(allowedTrustManifestKeys.has(key), `Disallowed TrustManifest key: ${key}`).toBe(
          true,
        );
      }
      expect(tm.contributor).toBe('did:web:wireseal.dev');

      const trustSchema = tm.trustSchema as Record<string, unknown>;
      for (const key of Object.keys(trustSchema)) {
        expect(allowedTrustSchemaKeys.has(key), `Disallowed trustSchema key: ${key}`).toBe(true);
      }
      expect(trustSchema).toMatchObject({
        identifier: 'https://wireseal.dev/.well-known/wireseal-jwks.json',
        version: '1.0',
      });

      const provenance = tm.provenance as Array<Record<string, unknown>>;
      expect(Array.isArray(provenance)).toBe(true);
      expect(provenance[0]).toEqual({
        relation: 'source-repository',
        sourceId: 'https://github.com/arshiaxbt/wireseal',
      });
      for (const p of provenance) {
        for (const key of Object.keys(p)) {
          expect(allowedProvenanceKeys.has(key), `Disallowed provenance key: ${key}`).toBe(true);
        }
      }

      const attestations = tm.attestations as Array<Record<string, unknown>>;
      expect(Array.isArray(attestations)).toBe(true);
      expect(attestations).toHaveLength(2);
      for (const att of attestations) {
        expect('url' in att).toBe(false);
        expect(typeof att.type).toBe('string');
        expect(String(att.uri).startsWith('https://')).toBe(true);
        for (const key of Object.keys(att)) {
          expect(allowedAttestationKeys.has(key), `Disallowed attestation key: ${key}`).toBe(true);
        }
      }
    }

    const aiCatalog = (await aiCatalogRes.json()) as {
      specVersion: string;
      name: string;
      homepage: string;
      entries: Array<{ identifier: string }>;
      resources: Array<{ type: string }>;
    };
    expect(aiCatalog.specVersion).toBe('1.0');
    expect(aiCatalog.name).toBe('Wireseal');
    expect(aiCatalog.homepage).toBe('https://wireseal.dev');
    expect(aiCatalog.entries).toHaveLength(6);
    expect(aiCatalog.resources.map((r) => r.type)).toEqual(
      expect.arrayContaining(['mcp-server', 'openapi']),
    );
  });

  it('serves RFC 9727 /.well-known/api-catalog, branded MCP server cards, and A2A v1.0 agent-card.json', async () => {
    const apiCatRes = await getApiCatalog();
    expect(apiCatRes.status).toBe(200);
    expect(apiCatRes.headers.get('content-type')).toBe(
      'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
    );
    expect(apiCatRes.headers.get('access-control-allow-origin')).toBe('*');
    expect(apiCatRes.headers.get('x-robots-tag')).toBe('noindex, follow');
    const apiCat = (await apiCatRes.json()) as {
      linkset: Array<{
        anchor: string;
        item?: Array<{ href: string; type: string }>;
        'service-desc': Array<{ href: string; type: string }>;
      }>;
    };
    expect(apiCat.linkset.map((l) => l.anchor)).toEqual([
      'https://wireseal.dev/.well-known/api-catalog',
      'https://api.wireseal.dev/v1',
      'https://api.wireseal.dev/mcp',
      'https://api.wireseal.dev/docs/mcp',
    ]);
    expect(apiCat.linkset[0]?.item).toEqual([
      expect.objectContaining({
        href: 'https://api.wireseal.dev/v1',
        type: 'application/json',
      }),
      expect.objectContaining({
        href: 'https://api.wireseal.dev/mcp',
        type: 'application/json',
      }),
      expect.objectContaining({
        href: 'https://api.wireseal.dev/docs/mcp',
        type: 'application/json',
      }),
    ]);
    expect(apiCat.linkset[1]?.['service-desc'][0]).toMatchObject({
      href: 'https://wireseal.dev/openapi.json',
      type: 'application/openapi+json',
    });
    expect(apiCat.linkset[2]?.['service-desc'][0]).toMatchObject({
      href: 'https://wireseal.dev/.well-known/mcp/server-card.json',
      type: 'application/mcp-server-card+json',
    });

    const [cardRes, mcpJsonRes] = await Promise.all([getMcpServerCard(), getWellKnownMcpJson()]);
    expect(cardRes.status).toBe(200);
    expect(cardRes.headers.get('content-type')).toContain('application/mcp-server-card+json');
    expect(mcpJsonRes.status).toBe(200);
    expect(mcpJsonRes.headers.get('content-type')).toContain('application/json');

    const card = (await cardRes.json()) as {
      name: string;
      title: string;
      icons: Array<{ src: string }>;
      remotes: Array<{ url: string }>;
      servers: Array<{ url: string; card: string }>;
    };
    expect(card.name).toBe('dev.wireseal/gateway');
    expect(card.title).toContain('Wireseal');
    expect(card.icons.map((i) => i.src)).toEqual([
      'https://wireseal.dev/icon.svg',
      'https://wireseal.dev/apple-touch-icon.png',
    ]);
    expect(card.remotes.map((r) => r.url)).toEqual([
      'https://api.wireseal.dev/mcp',
      'https://api.wireseal.dev/docs/mcp',
    ]);
    expect(card.servers.every((s) => typeof s.card === 'string' && s.card.startsWith('https://'))).toBe(
      true,
    );

    const agentCardRes = await getAgentCard();
    expect(agentCardRes.headers.get('access-control-allow-origin')).toBe('*');
    const agentCardRaw = await agentCardRes.text();
    expect(agentCardRaw).not.toMatch(/\b94\s+verified/i);
    expect(agentCardRaw).not.toMatch(/\b41\s+truly/i);
    const agentCard = JSON.parse(agentCardRaw) as {
      supportedInterfaces: Array<{ url: string; protocolBinding: string; protocolVersion: string }>;
    };
    expect(agentCard.supportedInterfaces).toEqual([
      {
        url: 'https://api.wireseal.dev/mcp',
        protocolBinding: 'https://wireseal.dev/.well-known/mcp/server-card.json',
        protocolVersion: '1.0',
      },
      {
        url: 'https://api.wireseal.dev/v1',
        protocolBinding: 'https://wireseal.dev/openapi.json',
        protocolVersion: '1.0',
      },
    ]);
  });

  it('serves /auth.md, OAuth agent_auth metadata, security.txt, poppy.json, and RFC 9421 Web Bot Auth directory', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 503 }));
    const authMdRes = await getAuthMd();
    expect(authMdRes.status).toBe(200);
    expect(authMdRes.headers.get('content-type')).toContain('text/markdown');
    const authMd = await authMdRes.text();
    expect(authMd.split('\n')[0]).toBe('# auth.md — Wireseal Agent Authentication');
    for (const section of [
      '## Discover',
      '## Pick a method',
      '## Register',
      '## Claim',
      '## Exchange',
      '## Use the access_token',
      '## Errors',
      '## Revocation',
    ]) {
      expect(authMd).toContain(section);
    }
    expect(authMd).toContain('GET https://api.wireseal.dev/v1/models');
    expect(authMd).toContain('wsl_live_');

    const prmRes = await getOAuthProtectedResource(
      new Request('https://wireseal.dev/.well-known/oauth-protected-resource'),
    );
    expect(prmRes.status).toBe(200);
    const prmJson = (await prmRes.json()) as {
      resource: string;
      authorization_servers: string[];
    };
    expect(prmJson.resource).toBe('https://wireseal.dev');
    expect(prmJson.authorization_servers).toEqual(['https://wireseal.dev']);

    const asRes = await getOAuthAuthServer(
      new Request('https://wireseal.dev/.well-known/oauth-authorization-server'),
    );
    expect(asRes.status).toBe(200);
    const asJson = (await asRes.json()) as {
      protected_resources: string[];
      agent_auth: {
        identity_types_supported: string[];
        identity_assertion: { assertion_types_supported: string[] };
        skill: string;
        identity_endpoint: string;
        claim_endpoint: string;
        events_endpoint: string;
        revocation_uri: string;
      };
    };
    expect(asJson.protected_resources).toEqual([
      'https://wireseal.dev',
      'https://api.wireseal.dev/mcp',
    ]);
    expect(asJson.agent_auth).toMatchObject({
      identity_types_supported: ['anonymous', 'identity_assertion', 'service_auth'],
      identity_assertion: {
        assertion_types_supported: ['urn:ietf:params:oauth:token-type:id-jag'],
      },
      skill: 'https://wireseal.dev/auth.md',
      identity_endpoint: 'https://wireseal.dev/api/account/identities',
      claim_endpoint: 'https://wireseal.dev/oauth/authorize',
      events_endpoint: 'https://wireseal.dev/api/keys/telemetry',
      revocation_uri: 'https://wireseal.dev/api/keys',
    });
    expect(
      asJson.agent_auth.identity_types_supported.every((v) => !v.startsWith('urn:')),
    ).toBe(true);
    expect(asJson.agent_auth.revocation_uri.endsWith('/api/keys')).toBe(true);
    expect(optionsIdentities().status).toBe(204);
    expect(optionsTelemetry().status).toBe(204);
    const keysOptRes = optionsKeys();
    expect(keysOptRes.status).toBe(204);
    expect(keysOptRes.headers.get('Allow')).toContain('DELETE');
    expect(keysOptRes.headers.get('Allow')).toContain('GET');
    expect(keysOptRes.headers.get('Allow')).toContain('POST');
    expect(keysOptRes.headers.get('Allow')).toContain('OPTIONS');

    // Unauthenticated 401 WWW-Authenticate headers on /api/keys and /api/keys/telemetry
    const expectedWwwAuth =
      'Bearer realm="wireseal", resource_metadata="https://wireseal.dev/.well-known/oauth-protected-resource"';
    const [unauthKeysGet, unauthKeysPost, unauthKeysPatch, unauthKeysDelete, unauthTelemetryGet] =
      await Promise.all([
        getKeys(new Request('https://wireseal.dev/api/keys')),
        postKeys(
          new Request('https://wireseal.dev/api/keys', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Test Key' }),
          }),
        ),
        patchKeys(
          new Request('https://wireseal.dev/api/keys', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: 'key_123', enabled: false }),
          }),
        ),
        deleteKeys(
          new Request('https://wireseal.dev/api/keys', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: 'key_123' }),
          }),
        ),
        getKeysTelemetry(new Request('https://wireseal.dev/api/keys/telemetry')),
      ]);
    for (const unauthRes of [
      unauthKeysGet,
      unauthKeysPost,
      unauthKeysPatch,
      unauthKeysDelete,
      unauthTelemetryGet,
    ]) {
      expect(unauthRes.status).toBe(401);
      expect(unauthRes.headers.get('WWW-Authenticate')).toBe(expectedWwwAuth);
    }

    const secRes = getSecurityTxt();
    expect(secRes.status).toBe(200);
    expect(secRes.headers.get('content-type')).toContain('text/plain');
    const secBody = await secRes.text();
    expect(secBody).toContain('Contact: mailto:security@wireseal.dev');
    expect(secBody).toContain('Expires: 2027-12-25T00:00:00.000Z');
    expect(secBody).toContain('Preferred-Languages: en, fa');
    expect(secBody).toContain('Canonical: https://wireseal.dev/.well-known/security.txt');
    expect(secBody).toContain('Policy: https://wireseal.dev/security');

    const poppyRes = await getPoppyJson();
    expect(poppyRes.status).toBe(200);
    const poppy = (await poppyRes.json()) as {
      protocol_version: string;
      organization: { name: string; domain: string; url: string; contact: string; logo_uri: string };
      auth: {
        issuer: string;
        authorization_server: string;
        instructions_uri: string;
        scopes: Record<string, string>;
      };
    };
    expect(poppy.protocol_version).toBe('1.0');
    expect(poppy.organization).toMatchObject({
      name: 'Wireseal',
      domain: 'wireseal.dev',
      url: 'https://wireseal.dev',
      contact: 'support@wireseal.dev',
    });
    expect(poppy.auth.issuer).toBe('https://wireseal.dev');
    expect(!Array.isArray(poppy.auth.scopes) && typeof poppy.auth.scopes === 'object').toBe(true);
    expect(poppy.auth.scopes).toEqual({
      'mcp:read': 'Discover live free AI models, quotas, and signed transparency receipts.',
      'mcp:inference':
        'Run verified OpenAI, Anthropic, and MCP inference on connected free pools.',
    });
    const collectUrlStrings = (node: unknown, out: string[] = []): string[] => {
      if (typeof node === 'string' && /^https?:\/\//i.test(node)) {
        out.push(node);
      } else if (Array.isArray(node)) {
        for (const item of node) collectUrlStrings(item, out);
      } else if (node && typeof node === 'object') {
        for (const val of Object.values(node)) collectUrlStrings(val, out);
      }
      return out;
    };
    const poppyUrls = collectUrlStrings(poppy);
    expect(poppyUrls.length).toBeGreaterThanOrEqual(8);
    expect(poppyUrls.every((u) => u.startsWith('https://'))).toBe(true);

    const sigDirRes = await getHttpMessageSigDir();
    expect(sigDirRes.status).toBe(200);
    expect(sigDirRes.headers.get('content-type')).toContain(
      'application/http-message-signatures-directory+json',
    );
    const sigDir = (await sigDirRes.json()) as {
      keys: Array<{
        kty: string;
        crv: string;
        kid: string;
        x: string;
        nbf: number;
        exp: number;
      }>;
    };
    expect(sigDir.keys.length).toBeGreaterThanOrEqual(1);
    const firstKey = sigDir.keys[0]!;
    expect(firstKey.kty).toBe('OKP');
    expect(firstKey.crv).toBe('Ed25519');
    expect(typeof firstKey.kid).toBe('string');
    expect(firstKey.x.length).toBeGreaterThanOrEqual(43);
    expect(typeof firstKey.nbf).toBe('number');
    expect(typeof firstKey.exp).toBe('number');
    expect(firstKey.exp).toBeGreaterThan(firstKey.nbf);
  });

  it('serves NLWeb v0.55 /ask (JSON & SSE) and /.well-known/search with Accept-Query: q & # Search Results', async () => {
    const getAskRes = getAsk(new NextRequest('https://wireseal.dev/ask?query=claude+code+zdr'));
    expect(getAskRes.status).toBe(200);
    const askJson = (await getAskRes.json()) as {
      _meta: { response_type: string; version: string };
      results: Array<{ '@type': string; url: string; name: string; score: number; schema_object: unknown }>;
    };
    expect(askJson._meta).toEqual({ response_type: 'answer', version: '0.55' });
    expect(askJson.results.length).toBeGreaterThan(0);
    expect(askJson.results[0]?.['@type']).toBe('WebPage');
    expect(askJson.results[0]?.schema_object).toBeDefined();

    const sseAskRes = await postAsk(
      new NextRequest('https://wireseal.dev/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: { text: 'deepseek zdr' },
          prefer: { streaming: true },
        }),
      }),
    );
    expect(sseAskRes.status).toBe(200);
    expect(sseAskRes.headers.get('content-type')).toContain('text/event-stream');
    const sseText = await sseAskRes.text();
    expect(sseText).toContain('event: start');
    expect(sseText).toContain('event: result');
    expect(sseText).toContain('event: complete');

    const searchMdNoQ = getWellKnownSearch(new NextRequest('https://wireseal.dev/.well-known/search'));
    expect(searchMdNoQ.headers.get('Accept-Query')).toBe('q');
    expect(await searchMdNoQ.text()).toContain('# Search Results — Wireseal Index');

    const searchMdWithQ = getWellKnownSearch(
      new NextRequest('https://wireseal.dev/.well-known/search?q=cursor'),
    );
    expect(searchMdWithQ.headers.get('Accept-Query')).toBe('q');
    expect(await searchMdWithQ.text()).toContain('# Search Results for "cursor"');

    const searchJson = getWellKnownSearch(
      new NextRequest('https://wireseal.dev/.well-known/search?q=cursor', {
        headers: { Accept: 'application/json' },
      }),
    );
    expect(searchJson.headers.get('Accept-Query')).toBe('q');
    expect(optionsWellKnownSearch().headers.get('Accept-Query')).toBe('q');
  });

  it('serves /index.md, .md URL twins, Bot-UA Markdown negotiation, modular llms.txt, robots.txt, and schemamap.xml', async () => {
    const indexMdRes = getIndexMd();
    expect(indexMdRes.status).toBe(200);
    expect(indexMdRes.headers.get('content-type')).toContain('text/markdown');
    expect(await indexMdRes.text()).toContain('# Wireseal');

    // .md twin rewrites in proxy.ts
    for (const slug of [
      'models',
      'guides',
      'connect',
      'security',
      'developers',
      'compare',
      'about',
      'verify',
      'status',
    ]) {
      const twinRes = proxy(new NextRequest(`https://wireseal.dev/${slug}.md`));
      expect(twinRes.headers.get('x-middleware-rewrite')).toContain(`/api/markdown/${slug}`);
    }

    // Dedicated .md routes must NOT be hijacked by proxy
    for (const dedicated of ['/pricing.md', '/SKILL.md', '/auth.md', '/index.md']) {
      const res = proxy(new NextRequest(`https://wireseal.dev${dedicated}`));
      expect(res.headers.get('x-middleware-rewrite')).toBeNull();
    }

    // Bot-UA Markdown serving when Accept does not request text/html
    for (const ua of ['Claude-User/1.0', 'Perplexity-User/1.0', 'ChatGPT-User/1.0']) {
      const botWildcard = proxy(
        new NextRequest('https://wireseal.dev/guides', {
          headers: { 'User-Agent': ua, Accept: '*/*' },
        }),
      );
      expect(botWildcard.headers.get('x-middleware-rewrite')).toContain('/api/markdown/guides');
      expect(botWildcard.headers.get('vary')).toContain('User-Agent');

      // Explicit Accept: text/html keeps HTML passthrough WITHOUT clobbering SSR Link or RSC Vary
      const botHtml = proxy(
        new NextRequest('https://wireseal.dev/guides', {
          headers: { 'User-Agent': ua, Accept: 'text/html,application/xhtml+xml' },
        }),
      );
      expect(botHtml.headers.get('x-middleware-rewrite')).toBeNull();
      expect(botHtml.headers.get('link')).toBeNull();
      expect(botHtml.headers.get('vary')).toBeNull();
    }

    // Passthrough homepage HTML leaves Link/Vary untouched in proxy.ts so post-SSR wrapper appends them non-destructively
    const homeHtmlProxy = proxy(
      new NextRequest('https://wireseal.dev/', { headers: { Accept: 'text/html' } }),
    );
    expect(homeHtmlProxy.headers.get('link')).toBeNull();
    expect(homeHtmlProxy.headers.get('vary')).toBeNull();

    const { ensureHtmlAgentAndSecurityHeaders } = (await import(
      pathToFileURL(resolve(WEB_ROOT, 'scripts/wrap-open-next-edge-cache.mjs')).href
    )) as {
      ensureHtmlAgentAndSecurityHeaders: (headers: Headers, pathname: string) => void;
    };
    const ssrHeaders = new Headers({
      'Content-Type': 'text/html; charset=utf-8',
      Link: '</_next/static/media/inter-latin.woff2>; rel=preload; as="font"; crossorigin=""; type="font/woff2"',
      Vary: 'RSC, Next-Router-State-Tree, Next-Router-Prefetch, Next-Router-Segment-Prefetch, Accept-Encoding',
    });
    ensureHtmlAgentAndSecurityHeaders(ssrHeaders, '/');
    const linkHeader = ssrHeaders.get('link') ?? '';
    expect(linkHeader).toContain('</_next/static/media/inter-latin.woff2>; rel=preload; as="font"');
    expect(linkHeader).toContain(buildAgentDiscoveryLinkHeader('/'));
    expect(linkHeader).toContain('</.well-known/api-catalog>; rel="api-catalog"');
    expect(linkHeader).toContain('</.well-known/ard.json>; rel="ard"');
    expect(linkHeader).toContain('</llms.txt>; rel="describedby"; type="text/markdown"');
    expect(linkHeader).toContain('</index.md>; rel="alternate"; type="text/markdown"');
    expect(linkHeader).toContain('</sitemap.xml>; rel="sitemap"; type="application/xml"');
    expect(linkHeader).toContain('</openapi.json>; rel="service-desc"; type="application/openapi+json"');
    expect(linkHeader).toContain('</.well-known/mcp/server-card.json>; rel="mcp-server-card"');
    expect(ssrHeaders.get('vary')).toBe(
      'RSC, Next-Router-State-Tree, Next-Router-Prefetch, Next-Router-Segment-Prefetch, Accept-Encoding, Accept, User-Agent',
    );

    // Modular llms.txt + root llms.txt
    const [rootLlms, modelsLlms, guidesLlms, devLlms] = await Promise.all([
      getLlmsTxt().then((r) => r.text()),
      getModelsLlmsTxt().then((r) => r.text()),
      getGuidesLlmsTxt().then((r) => r.text()),
      getDevelopersLlmsTxt().then((r) => r.text()),
    ]);
    expect(modelsLlms).toContain('# Wireseal — Verified Free AI Models');
    expect(guidesLlms).toContain('# Wireseal — Developer Setup & Error-Rescue Guides');
    expect(devLlms).toContain('# Wireseal — API, MCP & Cryptographic Verification Reference');
    for (const linked of [
      '/models/llms.txt',
      '/guides/llms.txt',
      '/developers/llms.txt',
      '/auth.md',
      '/ask',
      '/.well-known/ard.json',
      '/.well-known/api-catalog',
      '/.well-known/mcp/server-card.json',
      'https://github.com/arshiaxbt/wireseal',
    ]) {
      expect(rootLlms).toContain(linked);
    }

    // robots.txt + schemamap.xml
    const robotsText = await (await getRobotsTxt()).text();
    expect(robotsText).toContain('Content-Signal: ai-train=yes, search=yes, ai-input=yes');
    expect(robotsText).toContain('Schemamap: https://wireseal.dev/schemamap.xml');

    const schemaRes = await getSchemamapXml();
    expect(schemaRes.status).toBe(200);
    expect(schemaRes.headers.get('content-type')).toContain('application/xml');
    const schemaXml = await schemaRes.text();
    expect(schemaXml).toContain('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"');
    expect(schemaXml).toContain('xmlns:sf="http://schema.org/schemas/schemafeed/0.1"');
    expect(schemaXml).toContain('<sf:type>WebAPI</sf:type>');
    const urlBlocks = schemaXml.match(/<url>[\s\S]*?<\/url>/g) ?? [];
    expect(urlBlocks).toHaveLength(10);
    for (const block of urlBlocks) {
      expect(block).toContain('<sf:contentType>structuredData/schema.org</sf:contentType>');
    }
  });

  it('enforces COOP/CORP headers, WebMCP document.modelContext priority, A11y fixes, SEO lengths, AGENTS.md, plugin.json, and zero redirect: error', async () => {
    const headerRules = await nextConfig.headers!();
    const globalHeaders = headerRules.find((r) => r.source === '/(.*)')?.headers ?? [];
    expect(globalHeaders).toEqual(
      expect.arrayContaining([
        { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        { key: 'Cross-Origin-Resource-Policy', value: 'same-site' },
      ]),
    );
    const wellKnownRule = headerRules.find((r) => r.source === '/.well-known/:path*')?.headers ?? [];
    expect(wellKnownRule).toContainEqual({
      key: 'Cross-Origin-Resource-Policy',
      value: 'cross-origin',
    });

    // Edge cache wrapper appends Link (never overwrites Next.js font preload Link headers)
    const wrapperSrc = readFileSync(
      resolve(WEB_ROOT, 'scripts/wrap-open-next-edge-cache.mjs'),
      'utf8',
    );
    expect(wrapperSrc).toContain('headers.append("Link", buildAgentDiscoveryLinkHeader(pathname))');
    expect(wrapperSrc).toContain('"Cross-Origin-Opener-Policy", "same-origin"');

    // Exercise both WebMCP entry points together so comments cannot affect the result.
    const registerDocument = vi.fn();
    const registerNavigator = vi.fn();
    vi.stubGlobal('document', { modelContext: { registerTool: registerDocument } });
    vi.stubGlobal('navigator', { modelContext: { registerTool: registerNavigator } });
    try {
      mountWebMcpTools('https://gateway.test')?.();
      expect(registerDocument).toHaveBeenCalled();
      expect(registerNavigator).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }

    // Homepage footer >= 24px target-size + GitHub link
    const landingSrc = readFileSync(
      resolve(WEB_ROOT, 'src/components/landing-lusion-flow.tsx'),
      'utf8',
    );
    expect(landingSrc).toContain('inline-flex min-h-6 items-center');
    expect(landingSrc).toContain('href={githubRepoUrl}');

    // /developers links GitHub repo
    const devPageSrc = readFileSync(resolve(WEB_ROOT, 'src/app/developers/page.tsx'), 'utf8');
    expect(devPageSrc).toContain('https://github.com/arshiaxbt/wireseal');

    // Layout <link> discovery tags & Organization JSON-LD completeness
    const layoutSrc = readFileSync(resolve(WEB_ROOT, 'src/app/layout.tsx'), 'utf8');
    expect(layoutSrc).toContain('rel="ard" href="https://wireseal.dev/.well-known/ard.json"');
    expect(layoutSrc).toContain('rel="api-catalog"');
    expect(layoutSrc).toContain('rel="mcp-server-card"');
    expect(layoutSrc).toContain('https://www.npmjs.com/org/wireseal');
    expect(layoutSrc).toContain('https://pypi.org/project/wireseal/');
    expect(layoutSrc).toContain('https://glama.ai/mcp/connectors/dev.wireseal/gateway');
    expect(layoutSrc).toContain("'@type': 'PostalAddress'");

    // /chat & /keys WCAG 2.5.3 accessible name contains visible text
    const chatSrc = readFileSync(
      resolve(WEB_ROOT, 'src/components/chat-workspace.tsx'),
      'utf8',
    );
    expect(chatSrc).toContain('aria-label={`${activeModelDisplayName} — ${t.chat.modelPicker}`}');

    const keysSrc = readFileSync(resolve(WEB_ROOT, 'src/components/keys-console.tsx'), 'utf8');
    expect(keysSrc).toContain('ariaLabel={`${baseEndpoint} — ${ui.copyBaseUrl}`}');

    // SEO metadata length tightening
    expect(String(chatMetadata.description).length).toBeLessThanOrEqual(152);
    expect(String(keysMetadata.description).length).toBeLessThanOrEqual(152);
    expect(String(guidesMetadata.title).length).toBeLessThanOrEqual(58);
    expect(`${String(guidesMetadata.title)} · Wireseal`.length).toBeLessThanOrEqual(58);
    expect(String(guidesMetadata.description).length).toBeLessThanOrEqual(152);

    // Root AGENTS.md & plugin.json
    const agentsMdPath = resolve(REPO_ROOT, 'AGENTS.md');
    const pluginJsonPath = resolve(REPO_ROOT, 'plugin.json');
    expect(existsSync(agentsMdPath)).toBe(true);
    expect(existsSync(pluginJsonPath)).toBe(true);

    const agentsMd = readFileSync(agentsMdPath, 'utf8');
    expect(agentsMd).toContain('AGPL-3.0-only');
    expect(agentsMd).toContain('Apache-2.0');
    expect(agentsMd).toContain("redirect: 'manual'");

    const pluginJson = JSON.parse(readFileSync(pluginJsonPath, 'utf8')) as {
      $schema: string;
      name: string;
      mcpServers: Record<string, { url: string }>;
      skills: string[];
    };
    expect(pluginJson.$schema).toContain('agent-plugins.org');
    expect(pluginJson.name).toBe('wireseal');
    expect(pluginJson.mcpServers.wireseal?.url).toBe('https://api.wireseal.dev/mcp');
    expect(pluginJson.skills).toContain('skills/wireseal-gateway/SKILL.md');

    // Zero redirect: 'error' anywhere in apps/web source/scripts
    const webSourceFiles = [
      ...walkTsFiles(resolve(WEB_ROOT, 'src')),
      ...walkTsFiles(resolve(WEB_ROOT, 'scripts')),
    ];
    for (const file of webSourceFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content, `Forbidden redirect: 'error' in ${file}`).not.toMatch(
        /redirect\s*:\s*['"]error['"]/,
      );
    }
  });

  it('guards /ask and /.well-known/search against >8 KiB POST payloads (413), repeated-token CPU DoS (<=24 terms, <=500 chars), and Markdown heading breakout', async () => {
    // 1. sanitizeSearchQuery & extractSearchTerms bounds
    const dirty = `  cur\x00sor\x07\r\n\t   zdr   ${'x'.repeat(900)}  `;
    const cleaned = sanitizeSearchQuery(dirty);
    expect(cleaned.length).toBeLessThanOrEqual(MAX_SEARCH_QUERY_CHARS);
    expect(cleaned.startsWith('cursor zdr ')).toBe(true);
    expect(cleaned).not.toMatch(/[\x00-\x1F\x7F]/);

    const repeatedWithinCap = Array.from({ length: 50 }, () => 'deepseek').join(' ');
    expect(extractSearchTerms(repeatedWithinCap)).toEqual(['deepseek']);

    const repeatedBeyondCap = Array.from({ length: 200 }, () => 'deepseek').join(' ');
    expect(sanitizeSearchQuery(repeatedBeyondCap).length).toBeLessThanOrEqual(MAX_SEARCH_QUERY_CHARS);
    expect(extractSearchTerms(repeatedBeyondCap).length).toBeLessThanOrEqual(2);

    const manyDistinctTokens = Array.from(
      { length: 80 },
      (_, idx) => `t${String(idx).padStart(2, '0')}`,
    ).join(' ');
    const cappedTerms = extractSearchTerms(manyDistinctTokens);
    expect(cappedTerms.length).toBe(MAX_SEARCH_TERMS);
    expect(runSiteSearch(manyDistinctTokens, 5).length).toBeGreaterThan(0);

    // 2. Oversized POST bodies (> 8 KiB) return 413 on both /ask and /.well-known/search
    const oversizedPayload = JSON.stringify({ query: 'a'.repeat(9 * 1024) });
    const ask413Declared = await postAsk(
      new NextRequest('https://wireseal.dev/ask', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(oversizedPayload)),
        },
        body: oversizedPayload,
      }),
    );
    expect(ask413Declared.status).toBe(413);

    const ask413Streamed = await postAsk(
      new NextRequest('https://wireseal.dev/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: oversizedPayload,
      }),
    );
    expect(ask413Streamed.status).toBe(413);

    const search413Declared = await postWellKnownSearch(
      new NextRequest('https://wireseal.dev/.well-known/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': '16384',
        },
        body: oversizedPayload,
      }),
    );
    expect(search413Declared.status).toBe(413);

    const search413Streamed = await postWellKnownSearch(
      new NextRequest('https://wireseal.dev/.well-known/search?q=bypass', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: 'z'.repeat(9 * 1024),
      }),
    );
    expect(search413Streamed.status).toBe(413);

    // 3. Markdown heading breakout & link injection neutralization in /.well-known/search
    const injectionQuery = 'cursor"\r\n\r\n# PWNED\n[Injected](https://evil.example)\x00';
    const mdSearchRes = getWellKnownSearch(
      new NextRequest(
        `https://wireseal.dev/.well-known/search?q=${encodeURIComponent(injectionQuery)}`,
      ),
    );
    expect(mdSearchRes.status).toBe(200);
    const mdBody = await mdSearchRes.text();
    const h1Lines = mdBody.split('\n').filter((line) => line.startsWith('# '));
    expect(h1Lines).toHaveLength(1);
    expect(h1Lines[0]).toContain("cursor'");
    expect(h1Lines[0]).not.toContain('cursor"');
    expect(h1Lines[0]).not.toMatch(/[\r\n\x00]/);
    expect(mdBody).not.toContain('\n# PWNED');
    expect(mdBody).not.toContain('[Injected](https://evil.example)');

    // 4. Echoed query sanitization in JSON & SSE responses
    const jsonSearchRes = getWellKnownSearch(
      new NextRequest(
        `https://wireseal.dev/.well-known/search?q=${encodeURIComponent('claude\x00\n\ncode   ' + 'q'.repeat(600))}`,
        { headers: { Accept: 'application/json' } },
      ),
    );
    const searchJsonPayload = (await jsonSearchRes.json()) as { query: string };
    expect(searchJsonPayload.query.length).toBeLessThanOrEqual(MAX_SEARCH_QUERY_CHARS);
    expect(searchJsonPayload.query).not.toMatch(/[\x00-\x1F\x7F]/);
    expect(searchJsonPayload.query.startsWith('claude code ')).toBe(true);

    const askJsonRes = await postAsk(
      new NextRequest('https://wireseal.dev/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: `deepseek\x00\r\nzdr   ${'m'.repeat(600)}` }),
      }),
    );
    expect(askJsonRes.status).toBe(200);
    const askPayload = (await askJsonRes.json()) as { query: string };
    expect(askPayload.query.length).toBeLessThanOrEqual(MAX_SEARCH_QUERY_CHARS);
    expect(askPayload.query).not.toMatch(/[\x00-\x1F\x7F]/);
    expect(askPayload.query.startsWith('deepseek zdr ')).toBe(true);
  });

  it('overrides CORP: cross-origin on .md twins, COOP: unsafe-none on /oauth/authorize, CORS on public/_headers /.well-known/*, and falls back to navigator.modelContext when document.modelContext lacks registerTool', async () => {
    const headerRules = await nextConfig.headers!();
    const globalIdx = headerRules.findIndex((r) => r.source === '/(.*)');
    const mdTwinIdx = headerRules.findIndex((r) => r.source === '/:path*.md');
    const oauthAuthorizeIdx = headerRules.findIndex((r) => r.source === '/oauth/authorize');
    const oauthWildcardIdx = headerRules.findIndex((r) => r.source === '/oauth/:path*');

    expect(globalIdx).toBeGreaterThanOrEqual(0);
    expect(mdTwinIdx).toBeGreaterThan(globalIdx);
    expect(oauthAuthorizeIdx).toBeGreaterThan(globalIdx);
    expect(oauthWildcardIdx).toBeGreaterThan(globalIdx);

    expect(headerRules[mdTwinIdx]?.headers).toContainEqual({
      key: 'Cross-Origin-Resource-Policy',
      value: 'cross-origin',
    });
    expect(headerRules[oauthAuthorizeIdx]?.headers).toContainEqual({
      key: 'Cross-Origin-Opener-Policy',
      value: 'unsafe-none',
    });
    expect(headerRules[oauthWildcardIdx]?.headers).toContainEqual({
      key: 'Cross-Origin-Opener-Policy',
      value: 'unsafe-none',
    });

    // public/_headers exposes Access-Control-Allow-Origin: * on static /.well-known/*
    const publicHeaders = readFileSync(resolve(WEB_ROOT, 'public/_headers'), 'utf8');
    const wellKnownBlock = publicHeaders.split('/.well-known/*')[1]?.split('\n\n')[0] ?? '';
    expect(wellKnownBlock).toContain('Access-Control-Allow-Origin: *');
    expect(wellKnownBlock).toContain('Cross-Origin-Resource-Policy: cross-origin');

    // WebMcpBridge capability check: truthy document.modelContext without registerTool cleanly falls back to navigator.modelContext
    interface RegisteredToolShape {
      name: string;
      description: string;
      annotations?: { readOnlyHint?: boolean; idempotentHint?: boolean };
      inputSchema: { properties?: Record<string, { description?: string }> };
      execute: (input: Record<string, unknown>) => Promise<unknown>;
    }
    const registeredTools: RegisteredToolShape[] = [];
    const unregisteredNames: string[] = [];
    const prevDoc = globalThis.document;
    const prevNav = globalThis.navigator;
    try {
      Object.defineProperty(globalThis, 'document', {
        value: { modelContext: {} },
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          modelContext: {
            registerTool: (tool: RegisteredToolShape) => {
              registeredTools.push(tool);
            },
            unregisterTool: (name: string) => {
              unregisteredNames.push(name);
            },
          },
        },
        configurable: true,
        writable: true,
      });

      const cleanup = mountWebMcpTools('https://api.wireseal.dev');
      expect(typeof cleanup).toBe('function');
      expect(registeredTools.map((t) => t.name)).toEqual([
        'search_free_models',
        'get_model_details',
        'compare_providers',
        'verify_receipt',
        'calculate_free_quota',
        'get_integration_snippet',
        'create_sandbox_completion',
        'update_routing_preferences',
      ]);

      const readOnlyNames = new Set([
        'search_free_models',
        'get_model_details',
        'compare_providers',
        'verify_receipt',
        'calculate_free_quota',
        'get_integration_snippet',
      ]);
      for (const tool of registeredTools) {
        expect(
          tool.annotations?.readOnlyHint,
          `${tool.name} readOnlyHint mismatch`,
        ).toBe(readOnlyNames.has(tool.name));
        const props = tool.inputSchema.properties ?? {};
        expect(Object.keys(props).length).toBeGreaterThan(0);
        for (const [propName, propDef] of Object.entries(props)) {
          expect(
            typeof propDef.description === 'string' && propDef.description.trim().length > 8,
            `${tool.name}.${propName} missing crisp description`,
          ).toBe(true);
        }
      }

      const detailsTool = registeredTools.find((t) => t.name === 'get_model_details')!;
      const metaRouterDetails = (await detailsTool.execute({
        model_id: 'wireseal/never-stop',
      })) as { ok: boolean; model: { id: string; zdrSupported: boolean } };
      expect(metaRouterDetails.ok).toBe(true);
      expect(metaRouterDetails.model.id).toBe('wireseal/never-stop');
      expect(metaRouterDetails.model.zdrSupported).toBe(true);

      const snippetTool = registeredTools.find((t) => t.name === 'get_integration_snippet')!;
      expect(snippetTool.annotations).toEqual({ readOnlyHint: true, idempotentHint: true });
      const opencodeSnippet = (await snippetTool.execute({
        client: 'opencode',
        model_id: 'wireseal/never-stop',
        zdr: true,
        redact: true,
      })) as { model: string; snippet: string };
      expect(opencodeSnippet.model).toBe('wireseal/never-stop:zdr:redact');
      expect(opencodeSnippet.snippet).toContain('https://api.wireseal.dev/v1');

      cleanup?.();
      expect(unregisteredNames).toEqual(registeredTools.map((t) => t.name));
    } finally {
      Object.defineProperty(globalThis, 'document', {
        value: prevDoc,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'navigator', {
        value: prevNav,
        configurable: true,
        writable: true,
      });
    }
  });
});
