// SPDX-License-Identifier: AGPL-3.0-only
import { InMemoryReceiptStore, type WiresealReceipt } from '@wireseal/shared';
import { describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { resetCatalogSyncCacheForTests } from '../lib/catalog-sync.js';
import {
  AUTHENTICATED_MCP_TOOLS, GATEWAY_MCP_DESCRIPTION, MCP_DISCOVERY_META, MCP_PROTOCOL, MCP_STATELESS_PROTOCOL, MCP_SUPPORTED_PROTOCOLS, PUBLIC_MCP_TOOLS,
} from '@wireseal/shared/discovery';
import { MCP_SERVER_CARD_SCHEMA_URL } from '../lib/origin.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { DOCS_TOPICS, DOCUMENTED_ENDPOINTS } from '../routes/docs-mcp.js';
import { MCP_TOOL_DEFINITIONS } from '../routes/mcp.js';
import {
  createBaseTestEnv,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
  SqliteD1Database,
} from './helpers.js';

interface JsonSchemaNode {
  readonly type?: string | readonly string[];
  readonly enum?: readonly unknown[];
  readonly const?: unknown;
  readonly properties?: Readonly<Record<string, JsonSchemaNode>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean | JsonSchemaNode;
  readonly items?: JsonSchemaNode;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly anyOf?: readonly JsonSchemaNode[];
  readonly oneOf?: readonly JsonSchemaNode[];
  readonly allOf?: readonly JsonSchemaNode[];
  readonly not?: JsonSchemaNode;
}

function matchesJsonType(expectedType: string, value: unknown): boolean {
  switch (expectedType) {
    case 'null':
      return value === null;
    case 'boolean':
      return typeof value === 'boolean';
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'array':
      return Array.isArray(value);
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    default:
      return true;
  }
}

function validateJsonSchema(
  schema: JsonSchemaNode,
  value: unknown,
  path = '$',
): { readonly valid: boolean; readonly errors: string[] } {
  const errors: string[] = [];

  if (schema.const !== undefined && value !== schema.const) {
    errors.push(`${path}: expected const ${JSON.stringify(schema.const)}`);
  }

  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${path}: value ${JSON.stringify(value)} not in enum`);
  }

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.some((t) => matchesJsonType(t, value))) {
      errors.push(
        `${path}: expected type ${allowed.join('|')}, got ${value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value}`,
      );
      return { valid: false, errors };
    }
  }

  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: string length ${value.length} < minLength ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${path}: string length ${value.length} > maxLength ${schema.maxLength}`);
    }
  }

  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${path}: number ${value} < minimum ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push(`${path}: number ${value} > maximum ${schema.maximum}`);
    }
  }

  if (Array.isArray(value) && schema.items) {
    for (let i = 0; i < value.length; i++) {
      const itemResult = validateJsonSchema(schema.items, value[i], `${path}[${i}]`);
      errors.push(...itemResult.errors);
    }
  }

  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    if (schema.required) {
      for (const reqKey of schema.required) {
        if (!Object.prototype.hasOwnProperty.call(obj, reqKey)) {
          errors.push(`${path}: missing required property "${reqKey}"`);
        }
      }
    }
    if (schema.properties) {
      for (const [key, propSchema] of Object.entries(schema.properties)) {
        if (Object.prototype.hasOwnProperty.call(obj, key)) {
          const propResult = validateJsonSchema(propSchema, obj[key], `${path}.${key}`);
          errors.push(...propResult.errors);
        }
      }
    }
    if (schema.additionalProperties === false && schema.properties) {
      for (const key of Object.keys(obj)) {
        if (!Object.prototype.hasOwnProperty.call(schema.properties, key)) {
          errors.push(`${path}: unexpected additional property "${key}"`);
        }
      }
    } else if (
      schema.additionalProperties &&
      typeof schema.additionalProperties === 'object' &&
      schema.properties
    ) {
      for (const key of Object.keys(obj)) {
        if (!Object.prototype.hasOwnProperty.call(schema.properties, key)) {
          const extraResult = validateJsonSchema(
            schema.additionalProperties,
            obj[key],
            `${path}.${key}`,
          );
          errors.push(...extraResult.errors);
        }
      }
    }
  }

  if (schema.allOf) {
    for (const branch of schema.allOf) {
      errors.push(...validateJsonSchema(branch, value, path).errors);
    }
  }

  if (schema.anyOf) {
    const anyPassed = schema.anyOf.some((branch) => validateJsonSchema(branch, value, path).valid);
    if (!anyPassed) {
      errors.push(`${path}: failed all anyOf branches`);
    }
  }

  if (schema.oneOf) {
    const passCount = schema.oneOf.filter((branch) => validateJsonSchema(branch, value, path).valid).length;
    if (passCount !== 1) {
      errors.push(`${path}: expected exactly 1 oneOf branch to pass, got ${passCount}`);
    }
  }

  if (schema.not && validateJsonSchema(schema.not, value, path).valid) {
    errors.push(`${path}: matched disallowed not schema`);
  }

  return { valid: errors.length === 0, errors };
}

const SEP2127_SERVER_CARD_SCHEMA: JsonSchemaNode = {
  type: 'object',
  properties: {
    $schema: { type: 'string', const: MCP_SERVER_CARD_SCHEMA_URL },
    name: { type: 'string', minLength: 1 },
    title: { type: 'string', minLength: 1 },
    version: { type: 'string', minLength: 1 },
    protocolVersion: { type: 'string', minLength: 1 },
    websiteUrl: { type: 'string', minLength: 1 },
    documentationUrl: { type: 'string', minLength: 1 },
    transport: {
      type: 'object',
      properties: {
        type: { type: 'string', const: 'streamable-http' },
        endpoint: { type: 'string', minLength: 1 },
      },
      required: ['type', 'endpoint'],
    },
    remotes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', const: 'streamable-http' },
          url: { type: 'string', minLength: 1 },
        },
        required: ['type', 'url'],
      },
    },
    authentication: {
      type: 'object',
      properties: {
        schemes: { type: 'array', items: { type: 'string' } },
      },
      required: ['schemes'],
    },
    tools: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 1 },
          description: { type: 'string', minLength: 110 },
          inputSchema: { type: 'object', properties: { type: { type: 'string', const: 'object' } }, required: ['type'] },
          outputSchema: { type: 'object', properties: { type: { type: 'string', const: 'object' } }, required: ['type'] },
        },
        required: ['name', 'description', 'inputSchema', 'outputSchema'],
      },
    },
  },
  required: [
    '$schema',
    'name',
    'title',
    'version',
    'protocolVersion',
    'transport',
    'remotes',
    'authentication',
    'tools',
  ],
};

function expectAllSecurityHeaders(res: Response) {
  expect(res.headers.get('strict-transport-security')).toBe(
    'max-age=31536000; includeSubDomains; preload',
  );
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(res.headers.get('content-security-policy')).toBe(
    "default-src 'none'; frame-ancestors 'none'",
  );
  expect(res.headers.get('x-frame-options')).toBe('DENY');
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  expect(res.headers.get('permissions-policy')).toBe(
    'camera=(), microphone=(), geolocation=()',
  );
  expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
  expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  expect(res.headers.get('access-control-allow-origin')).toBe('*');
}

describe('V8.1 External Graders: Security Headers, RFC 9728 WWW-Authenticate, MCP 100/100, Docs MCP & security.txt', () => {
  it('emits all defense-in-depth security headers across /, /health, /v1/models, 401, and 404 responses', async () => {
    const env = createBaseTestEnv({
      GATEWAY_KV: new MockKVNamespace(),
    });
    const app = createGatewayApp({
      fetchImpl: async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });

    const rootRes = await app.request('https://api.wireseal.dev/', {}, env);
    expect(rootRes.status).toBe(200);
    expectAllSecurityHeaders(rootRes);

    const healthRes = await app.request('https://api.wireseal.dev/health', {}, env);
    expect(healthRes.status).toBe(200);
    expectAllSecurityHeaders(healthRes);

    const modelsRes = await app.request('https://api.wireseal.dev/v1/models', {}, env);
    expect(modelsRes.status).toBe(200);
    expectAllSecurityHeaders(modelsRes);

    const unauthRes = await app.request(
      'https://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'wireseal/auto-code', messages: [{ role: 'user', content: 'hi' }] }),
      },
      env,
    );
    expect(unauthRes.status).toBe(401);
    expectAllSecurityHeaders(unauthRes);

    const notFoundRes = await app.request('https://api.wireseal.dev/v1/nonexistent-route', {}, env);
    expect(notFoundRes.status).toBe(404);
    expectAllSecurityHeaders(notFoundRes);
  });

  it('emits RFC 9728 WWW-Authenticate on all REST 401 responses while preserving MCP-specific WWW-Authenticate', async () => {
    const env = createBaseTestEnv({
      GATEWAY_KV: new MockKVNamespace(),
    });
    const app = createGatewayApp();
    const expectedRestWwwAuth =
      'Bearer realm="wireseal", resource_metadata="https://api.wireseal.dev/.well-known/oauth-protected-resource"';

    const rest401Requests: Array<{ url: string; init?: RequestInit }> = [
      { url: 'https://api.wireseal.dev/v1/models?connected_only=true' },
      { url: 'https://api.wireseal.dev/v1/account/quotas' },
      {
        url: 'https://api.wireseal.dev/v1/chat/completions',
        init: {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'wireseal/auto-code', messages: [{ role: 'user', content: 'hi' }] }),
        },
      },
      {
        url: 'https://api.wireseal.dev/v1/messages',
        init: {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model: 'wireseal/auto-code', max_tokens: 64, messages: [{ role: 'user', content: 'hi' }] }),
        },
      },
      {
        url: 'https://api.wireseal.dev/v1/responses',
        init: {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'wireseal/auto-code', input: 'hi' }),
        },
      },
      {
        url: 'https://api.wireseal.dev/v1/decisions',
        init: {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        },
      },
    ];

    for (const req of rest401Requests) {
      const res = await app.request(req.url, req.init ?? {}, env);
      expect(res.status, `expected 401 for ${req.url}`).toBe(401);
      expect(res.headers.get('www-authenticate')).toBe(expectedRestWwwAuth);
      expect(res.headers.get('access-control-expose-headers')).toContain('WWW-Authenticate');
    }

    // MCP 401 preserves its existing realm + scope + resource_metadata
    const mcpUnauthRes = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'auth-check',
          method: 'tools/call',
          params: { name: 'wireseal_check_pool_health', arguments: {} },
        }),
      },
      env,
    );
    expect(mcpUnauthRes.status).toBe(401);
    expect(mcpUnauthRes.headers.get('www-authenticate')).toBe(
      'Bearer realm="wireseal-mcp", resource_metadata="https://api.wireseal.dev/.well-known/oauth-protected-resource", scope="mcp:read mcp:inference"',
    );

    // 200 responses do NOT emit WWW-Authenticate
    const healthRes = await app.request('https://api.wireseal.dev/health', {}, env);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('www-authenticate')).toBeNull();
  });

  it('allows Idempotency-Key in CORS preflight and safely echoes valid sanitized Idempotency-Key only on POST routes', async () => {
    const env = createBaseTestEnv({
      GATEWAY_KV: new MockKVNamespace(),
    });
    const app = createGatewayApp();

    // 1. Default OPTIONS preflight (no Access-Control-Request-Headers)
    const defaultPreflight = await app.request(
      'https://api.wireseal.dev/v1/chat/completions',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://wireseal.dev',
          'Access-Control-Request-Method': 'POST',
        },
      },
      env,
    );
    expect(defaultPreflight.status).toBe(204);
    expect(defaultPreflight.headers.get('access-control-allow-headers')).toContain('Idempotency-Key');
    expect(defaultPreflight.headers.get('access-control-expose-headers')).toContain('Idempotency-Key');

    // 2. Custom Access-Control-Request-Headers also preserves Idempotency-Key
    const customPreflight = await app.request(
      'https://api.wireseal.dev/v1/chat/completions',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://wireseal.dev',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization, content-type',
        },
      },
      env,
    );
    expect(customPreflight.status).toBe(204);
    expect((customPreflight.headers.get('access-control-allow-headers') ?? '').toLowerCase()).toContain(
      'idempotency-key',
    );

    // 3. Valid Idempotency-Key on POST is trimmed & echoed
    const validKey = 'idem_2026-12-25_req-01ABCXYZ';
    const postValidRes = await app.request(
      'https://api.wireseal.dev/docs/mcp',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': `  ${validKey}  `,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      },
      env,
    );
    expect(postValidRes.status).toBe(200);
    expect(postValidRes.headers.get('idempotency-key')).toBe(validKey);

    // 4. Oversized (> 128 chars) or non-ASCII Idempotency-Key is NOT echoed
    const tooLongKey = 'k'.repeat(129);
    const postLongRes = await app.request(
      'https://api.wireseal.dev/docs/mcp',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': tooLongKey,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
      },
      env,
    );
    expect(postLongRes.status).toBe(200);
    expect(postLongRes.headers.get('idempotency-key')).toBeNull();

    const nonAsciiRes = await app.request(
      'https://api.wireseal.dev/docs/mcp',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'key-invalid-\u00e9',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' }),
      },
      env,
    );
    expect(nonAsciiRes.status).toBe(200);
    expect(nonAsciiRes.headers.get('idempotency-key')).toBeNull();

    // 5. GET requests do NOT echo Idempotency-Key
    const getRes = await app.request(
      'https://api.wireseal.dev/health',
      {
        headers: { 'Idempotency-Key': validKey },
      },
      env,
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('idempotency-key')).toBeNull();
  });

  it('upgrades product MCP (/mcp) with initialize instructions, >=110 char tool descriptions, strict outputSchema, and structuredContent', async () => {
    const kv = new MockKVNamespace();
    const d1 = new SqliteD1Database();
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: d1,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });
    const app = createGatewayApp({
      fetchImpl: async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });

    // 1. initialize includes crisp instructions (~250-400 chars)
    const initRes = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'init-1', method: 'initialize', params: {} }),
      },
      env,
    );
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as {
      result: {
        protocolVersion: string;
        instructions: string;
        serverInfo: { name: string; title: string; version: string; websiteUrl: string; icons: unknown[] };
      };
    };
    expect(initJson.result.protocolVersion).toBe('2025-03-26');
    expect(typeof initJson.result.instructions).toBe('string');
    expect(initJson.result.instructions.length).toBeGreaterThanOrEqual(240);
    expect(initJson.result.instructions.length).toBeLessThanOrEqual(420);
    expect(initJson.result.instructions).toContain('wireseal_list_live_models');
    expect(initJson.result.instructions).toContain('wireseal_verify_receipt');
    expect(initJson.result.instructions).toContain('wsl_live_');
    expect(initJson.result.serverInfo.title).toBe('Wireseal Verified Free AI Gateway');
    expect(initJson.result.serverInfo.websiteUrl).toBe('https://wireseal.dev');
    expect(Array.isArray(initJson.result.serverInfo.icons)).toBe(true);

    // 2. tools/list returns >=110-char descriptions and valid outputSchema on every single tool
    const listRes = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'list-1', method: 'tools/list' }),
      },
      env,
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      result: {
        tools: Array<{
          name: string;
          description: string;
          inputSchema: JsonSchemaNode;
          outputSchema: JsonSchemaNode;
        }>;
      };
    };
    expect(listJson.result.tools).toHaveLength(MCP_TOOL_DEFINITIONS.length);
    for (const tool of listJson.result.tools) {
      expect(tool.description.length, `description length for ${tool.name}`).toBeGreaterThanOrEqual(110);
      expect(tool.outputSchema, `outputSchema for ${tool.name}`).toBeDefined();
      expect(tool.outputSchema.type).toBe('object');
      expect(Object.keys(tool.outputSchema.properties ?? {}).length).toBeGreaterThan(0);
      const hasRequiredContract =
        (Array.isArray(tool.outputSchema.required) && tool.outputSchema.required.length > 0) ||
        (Array.isArray(tool.outputSchema.anyOf) &&
          tool.outputSchema.anyOf.every(
            (branch) => Array.isArray(branch.required) && branch.required.length > 0,
          ));
      expect(hasRequiredContract, `required/anyOf contract for ${tool.name}`).toBe(true);
    }

    // 3. tools/call returns BOTH content text JSON and structuredContent validating against outputSchema
    const callRes = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'call-1',
          method: 'tools/call',
          params: { name: 'wireseal_list_live_models', arguments: {} },
        }),
      },
      env,
    );
    expect(callRes.status).toBe(200);
    const callJson = (await callRes.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        structuredContent: Record<string, unknown>;
        isError: boolean;
      };
    };
    expect(callJson.result.isError).toBe(false);
    expect(callJson.result.content[0]?.type).toBe('text');
    expect(JSON.parse(callJson.result.content[0]!.text)).toEqual(callJson.result.structuredContent);

    const listModelsSchema = listJson.result.tools.find(
      (t) => t.name === 'wireseal_list_live_models',
    )!.outputSchema;
    const validation = validateJsonSchema(listModelsSchema, callJson.result.structuredContent);
    expect(validation.errors).toEqual([]);
    expect(validation.valid).toBe(true);
  });

  it('links gateway discovery to the configured portal and ignores forwarded host values', async () => {
    const portal = 'https://staging.wireseal.dev';
    const response = await createGatewayApp().request('https://api-staging.wireseal.dev/', {
      headers: { 'X-Forwarded-Host': 'evil.attacker.test' },
    }, { ...createBaseTestEnv(), WEB_APP_URL: portal });
    expect(response.headers.get('Link')).toContain(`<${portal}/.well-known/api-catalog>`);
    expect(await response.json()).toMatchObject({
      openapi: `${portal}/openapi.json`,
      discovery: {
        ard: `${portal}/.well-known/ard.json`,
        agent_card: `${portal}/.well-known/agent-card.json`,
        mcp: '/.well-known/mcp/server-card.json',
        skill: `${portal}/SKILL.md`,
      },
    });
  });

  it('serves branded MCP Server Cards at /mcp/server-card, /.well-known/mcp/server-card.json, /.well-known/mcp.json, and /docs/mcp/server-card', async () => {
    const env = createBaseTestEnv();
    const app = createGatewayApp();

    const [cardRes, wellKnownCardRes, wellKnownMcpRes, docsCardRes] = await Promise.all([
      app.request('https://api.wireseal.dev/mcp/server-card', {}, env),
      app.request('https://api.wireseal.dev/.well-known/mcp/server-card.json', {}, env),
      app.request('https://api.wireseal.dev/.well-known/mcp.json', {}, env),
      app.request('https://api.wireseal.dev/docs/mcp/server-card', {}, env),
    ]);

    for (const res of [cardRes, wellKnownCardRes, docsCardRes]) {
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/mcp-server-card+json; charset=utf-8');
      expect(res.headers.get('cache-control')).toContain('public');
      expectAllSecurityHeaders(res);
    }

    expect(wellKnownMcpRes.status).toBe(200);
    expect(wellKnownMcpRes.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(wellKnownMcpRes.headers.get('cache-control')).toContain('public');
    expectAllSecurityHeaders(wellKnownMcpRes);

    const card = (await cardRes.json()) as Record<string, unknown>;
    const wellKnownCard = (await wellKnownCardRes.json()) as Record<string, unknown>;
    expect(card).toEqual(wellKnownCard);

    expect(card.$schema).toBe(MCP_SERVER_CARD_SCHEMA_URL);
    expect(validateJsonSchema(SEP2127_SERVER_CARD_SCHEMA, card).errors).toEqual([]);
    expect(card.name).toBe('dev.wireseal/gateway');
    expect(card.title).toBe('Wireseal Verified Free AI Gateway');
    expect(card.version).toBe('8.0.0');
    expect(card.websiteUrl).toBe('https://wireseal.dev');
    expect(card.documentationUrl).toBe('https://wireseal.dev/guides');
    expect(card.icons).toEqual([
      { src: 'https://wireseal.dev/icon.svg', mimeType: 'image/svg+xml', sizes: ['any'] },
      { src: 'https://wireseal.dev/apple-touch-icon.png', mimeType: 'image/png', sizes: ['180x180'] },
    ]);
    expect(card.transport).toEqual({
      type: 'streamable-http',
      endpoint: 'https://api.wireseal.dev/mcp',
    });
    expect(card.remotes).toEqual([
      { type: 'streamable-http', url: 'https://api.wireseal.dev/mcp', supportedProtocolVersions: [...MCP_SUPPORTED_PROTOCOLS] },
    ]);
    expect(card.authentication).toEqual({
      schemes: ['bearer', 'oauth2'],
      optionalForDiscovery: true,
      protectedResourceMetadata: 'https://api.wireseal.dev/.well-known/oauth-protected-resource',
      authorizationServerMetadata: 'https://wireseal.dev/.well-known/oauth-authorization-server',
    });
    const cardTools = card.tools as Array<{ name: string; outputSchema: unknown }>;
    expect(cardTools).toHaveLength(MCP_TOOL_DEFINITIONS.length);
    expect(card.protocolVersion).toBe(MCP_PROTOCOL);
    expect(card.description).toBe(GATEWAY_MCP_DESCRIPTION);
    expect(GATEWAY_MCP_DESCRIPTION.length).toBeLessThanOrEqual(100);
    expect(card._meta).toEqual(MCP_DISCOVERY_META);
    expect(cardTools.map((tool) => tool.name).sort()).toEqual([
      ...PUBLIC_MCP_TOOLS,
      ...AUTHENTICATED_MCP_TOOLS,
    ].sort());
    expect(cardTools[0]?.outputSchema).toMatchObject({
      properties: { models: { items: { properties: {
        routes: { items: { properties: { live_available: { type: 'boolean' } } } },
      } } } },
    });
    for (const t of cardTools) {
      expect(t.outputSchema).toBeDefined();
    }

    // /.well-known/mcp.json includes $schema at root and BOTH product MCP and docs MCP in servers array
    const mcpJson = (await wellKnownMcpRes.json()) as {
      $schema: string;
      servers: Array<{ name: string; url: string; serverCardUrl: string; transport: { endpoint: string } }>;
    };
    expect(mcpJson.$schema).toBe(MCP_SERVER_CARD_SCHEMA_URL);
    expect(validateJsonSchema(SEP2127_SERVER_CARD_SCHEMA, mcpJson).errors).toEqual([]);
    expect(mcpJson.servers).toHaveLength(2);
    expect(mcpJson.servers.map((s) => s.url)).toEqual([
      'https://api.wireseal.dev/mcp',
      'https://api.wireseal.dev/docs/mcp',
    ]);
    expect(mcpJson.servers.map((s) => s.serverCardUrl)).toEqual([
      'https://api.wireseal.dev/mcp/server-card',
      'https://api.wireseal.dev/docs/mcp/server-card',
    ]);

    // /docs/mcp/server-card includes $schema, branding, and 3 read-only docs tools
    const docsCard = (await docsCardRes.json()) as {
      description: string;
      _meta: typeof MCP_DISCOVERY_META;
      $schema: string;
      name: string;
      title: string;
      transport: { endpoint: string };
      authentication: { schemes: string[] };
      tools: Array<{ name: string; description: string; outputSchema: { type: string; required: string[] } }>;
    };
    expect(docsCard.$schema).toBe(MCP_SERVER_CARD_SCHEMA_URL);
    expect(String(docsCard.description).length).toBeLessThanOrEqual(100);
    expect(docsCard._meta).toEqual(MCP_DISCOVERY_META);
    expect(validateJsonSchema(SEP2127_SERVER_CARD_SCHEMA, docsCard).errors).toEqual([]);
    expect(docsCard.name).toBe('dev.wireseal/docs');
    expect(docsCard.title).toBe('Wireseal Documentation MCP');
    expect(docsCard.transport.endpoint).toBe('https://api.wireseal.dev/docs/mcp');
    expect(docsCard.authentication.schemes).toEqual(['none']);
    expect(docsCard.tools.map((t) => t.name)).toEqual([
      'search_docs',
      'get_docs_page',
      'get_endpoint',
      'list_free_models',
      'verify_receipt',
      'get_live_observatory',
      'wireseal_can_run',
    ]);
  });

  it('serves zero-auth read-only Docs MCP at /docs/mcp supporting initialize, tools/list, search_docs, get_docs_page, and get_endpoint', async () => {
    const env = createBaseTestEnv();
    const app = createGatewayApp();

    // 1. GET /docs/mcp discovery & GET SSE -> 405
    const getInfoRes = await app.request('https://api.wireseal.dev/docs/mcp', {}, env);
    expect(getInfoRes.status).toBe(200);
    expectAllSecurityHeaders(getInfoRes);
    const getInfoJson = (await getInfoRes.json()) as {
      ok: boolean;
      endpoint: string;
      tools: Array<{ name: string }>;
    };
    expect(getInfoJson.ok).toBe(true);
    expect(getInfoJson.endpoint).toBe('/docs/mcp');
    expect(getInfoJson).toMatchObject({ protocolVersion: MCP_STATELESS_PROTOCOL });
    expect(getInfoJson.tools.map((t) => t.name)).toEqual([
      'search_docs',
      'get_docs_page',
      'get_endpoint',
      'list_free_models',
      'verify_receipt',
      'get_live_observatory',
      'wireseal_can_run',
    ]);

    const sseRes = await app.request(
      'https://api.wireseal.dev/docs/mcp',
      { headers: { Accept: 'text/event-stream' } },
      env,
    );
    expect(sseRes.status).toBe(405);

    // 2. initialize + instructions
    const initRes = await app.request(
      'https://api.wireseal.dev/docs/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      },
      env,
    );
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as {
      result: { protocolVersion: string; instructions: string; serverInfo: { name: string } };
    };
    expect(initJson.result.protocolVersion).toBe('2025-03-26');
    expect(initJson.result.serverInfo.name).toBe('dev.wireseal/docs');
    expect(initJson.result.instructions.length).toBeGreaterThanOrEqual(200);
    expect(initJson.result.instructions).toContain('search_docs');

    // 3. tools/list -> all 3 tools with >=110-char descriptions & strict outputSchema
    const listRes = await app.request(
      'https://api.wireseal.dev/docs/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      },
      env,
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      result: {
        tools: Array<{
          name: string;
          description: string;
          outputSchema: { type: string; properties: Record<string, unknown>; required: string[] };
          annotations: { readOnlyHint: boolean; destructiveHint: boolean };
        }>;
      };
    };
    expect(listJson.result.tools).toHaveLength(7);
    for (const tool of listJson.result.tools) {
      expect(tool.description.length).toBeGreaterThanOrEqual(110);
      expect(tool.outputSchema.type).toBe('object');
      expect(tool.outputSchema.required.length).toBeGreaterThan(0);
      expect(tool.annotations.readOnlyHint).toBe(true);
      expect(tool.annotations.destructiveHint).toBe(false);
    }

    // 4. tools/call: search_docs
    const searchRes = await app.request(
      'https://api.wireseal.dev/docs/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'search_docs', arguments: { query: ':zdr :redact :never-stop', limit: 5 } },
        }),
      },
      env,
    );
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        structuredContent: {
          query: string;
          total_matches: number;
          results: Array<{ slug: string; title: string; score: number }>;
        };
      };
    };
    expect(JSON.parse(searchJson.result.content[0]!.text)).toEqual(
      searchJson.result.structuredContent,
    );
    expect(searchJson.result.structuredContent.total_matches).toBeGreaterThan(0);
    expect(searchJson.result.structuredContent.results[0]?.slug).toBe('modifiers');

    // 5. tools/call: get_docs_page across ALL 9 required topics
    for (const topic of DOCS_TOPICS) {
      const pageRes = await app.request(
        'https://api.wireseal.dev/docs/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: `page-${topic}`,
            method: 'tools/call',
            params: { name: 'get_docs_page', arguments: { topic } },
          }),
        },
        env,
      );
      expect(pageRes.status).toBe(200);
      const pageJson = (await pageRes.json()) as {
        result: {
          content: Array<{ type: string; text: string }>;
          structuredContent: { slug: string; title: string; markdown: string; available_topics: string[] };
        };
      };
      expect(pageJson.result.structuredContent.slug).toBe(topic);
      if (topic === 'mcp') {
        for (const term of ['wireseal_can_run', 'wireseal_get_live_observatory', 'ui://wireseal/', MCP_STATELESS_PROTOCOL]) {
          expect(pageJson.result.structuredContent.markdown).toContain(term);
        }
      }
      expect(pageJson.result.structuredContent.markdown.length).toBeGreaterThan(80);
      expect(pageJson.result.structuredContent.available_topics).toEqual([...DOCS_TOPICS]);
      expect(JSON.parse(pageJson.result.content[0]!.text)).toEqual(pageJson.result.structuredContent);
    }

    // Exercise get_endpoint across all documented endpoints.
    expect(DOCUMENTED_ENDPOINTS).toContain('/v1/sandbox');
    expect(DOCUMENTED_ENDPOINTS).toContain('/v1/transparency/publication');
    for (const endpoint of DOCUMENTED_ENDPOINTS) {
      const epRes = await app.request(
        'https://api.wireseal.dev/docs/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: `ep-${endpoint}`,
            method: 'tools/call',
            params: { name: 'get_endpoint', arguments: { endpoint } },
          }),
        },
        env,
      );
      expect(epRes.status).toBe(200);
      const epJson = (await epRes.json()) as {
        result: {
          content: Array<{ type: string; text: string }>;
          structuredContent: {
            endpoint: string;
            method: string;
            curl_example: string;
            request_schema: Record<string, unknown>;
            response_schema: Record<string, unknown>;
          };
        };
      };
      expect(epJson.result.structuredContent.endpoint).toBe(endpoint);
      expect(epJson.result.structuredContent.curl_example).toContain('curl');
      expect(epJson.result.structuredContent.request_schema).toBeDefined();
      const response = epJson.result.structuredContent.response_schema;
      expect(response).toBeDefined();
      if (endpoint === '/v1/transparency/publication') {
        expect(response.required).toEqual(['observedAt', 'checkpoint', 'pendingKnown', 'oldestPendingAt', 'status']);
      }
      if (endpoint === '/v1/transparency/checkpoint') {
        expect(response.properties).toHaveProperty('rootHashBase64');
        expect(response.properties).toHaveProperty('updatedAt');
      }
      expect(JSON.parse(epJson.result.content[0]!.text)).toEqual(epJson.result.structuredContent);
    }
  });

  it('serves RFC 9116 /.well-known/security.txt with matching Canonical URI on api, staging, and web hosts plus aligned Contact lines', async () => {
    const env = createBaseTestEnv();
    const app = createGatewayApp();

    // 1. Primary API host lists BOTH fetched Canonical URI and wireseal.dev canonical URI
    const res = await app.request(
      'https://api.wireseal.dev/.well-known/security.txt',
      { headers: { 'X-Forwarded-Host': 'evil.attacker.test' } },
      env,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
    expectAllSecurityHeaders(res);

    const body = await res.text();
    expect(body).toContain('Contact: mailto:security@wireseal.dev');
    expect(body).toContain('Contact: https://github.com/arshiaxbt/wireseal/security/advisories/new');
    expect(body).toContain('Expires: 2027-12-25T00:00:00.000Z');
    expect(body).toContain('Preferred-Languages: en, fa');
    expect(body).toContain('Canonical: https://api.wireseal.dev/.well-known/security.txt');
    expect(body).toContain('Canonical: https://wireseal.dev/.well-known/security.txt');
    expect(body).toContain('Policy: https://wireseal.dev/security');
    expect(body).toContain('Acknowledgments: https://github.com/arshiaxbt/wireseal/security/advisories');
    expect(body).not.toContain('evil.attacker.test');

    // 2. Staging API host lists fetched staging Canonical URI per RFC 9116 §2.5.2
    const stagingRes = await app.request(
      'https://api-staging.wireseal.dev/.well-known/security.txt',
      {},
      env,
    );
    expect(stagingRes.status).toBe(200);
    const stagingBody = await stagingRes.text();
    expect(stagingBody).toContain('Canonical: https://api-staging.wireseal.dev/.well-known/security.txt');
    expect(stagingBody).toContain('Canonical: https://wireseal.dev/.well-known/security.txt');

    // 3. When contacted on https://wireseal.dev directly, Canonical line is not duplicated
    const webOriginRes = await app.request(
      'https://wireseal.dev/.well-known/security.txt',
      {},
      env,
    );
    expect(webOriginRes.status).toBe(200);
    const webOriginBody = await webOriginRes.text();
    const canonicalLines = webOriginBody
      .split('\n')
      .filter((line) => line.startsWith('Canonical: '));
    expect(canonicalLines).toEqual(['Canonical: https://wireseal.dev/.well-known/security.txt']);
  });

  it('derives dynamic origin (never X-Forwarded-Host) for REST 401 WWW-Authenticate and MCP Server Cards on staging and self-hosted hosts', async () => {
    const env = createBaseTestEnv({
      GATEWAY_KV: new MockKVNamespace(),
    });
    const app = createGatewayApp();

    // 1. Staging host (https://api-staging.wireseal.dev -> webOrigin https://staging.wireseal.dev)
    const staging401 = await app.request(
      'https://api-staging.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-Host': 'evil.attacker.test',
        },
        body: JSON.stringify({ model: 'wireseal/auto-code', messages: [{ role: 'user', content: 'hi' }] }),
      },
      env,
    );
    expect(staging401.status).toBe(401);
    expect(staging401.headers.get('www-authenticate')).toBe(
      'Bearer realm="wireseal", resource_metadata="https://api-staging.wireseal.dev/.well-known/oauth-protected-resource"',
    );

    const [
      stagingCardRes,
      stagingWellKnownCardRes,
      stagingWellKnownMcpRes,
      stagingDocsCardRes,
      stagingMcpGetRes,
      stagingDocsGetRes,
    ] = await Promise.all([
      app.request(
        'https://api-staging.wireseal.dev/mcp/server-card',
        { headers: { 'X-Forwarded-Host': 'evil.attacker.test' } },
        env,
      ),
      app.request(
        'https://api-staging.wireseal.dev/.well-known/mcp/server-card.json',
        { headers: { 'X-Forwarded-Host': 'evil.attacker.test' } },
        env,
      ),
      app.request(
        'https://api-staging.wireseal.dev/.well-known/mcp.json',
        { headers: { 'X-Forwarded-Host': 'evil.attacker.test' } },
        env,
      ),
      app.request(
        'https://api-staging.wireseal.dev/docs/mcp/server-card',
        { headers: { 'X-Forwarded-Host': 'evil.attacker.test' } },
        env,
      ),
      app.request(
        'https://api-staging.wireseal.dev/mcp',
        { headers: { 'X-Forwarded-Host': 'evil.attacker.test' } },
        env,
      ),
      app.request(
        'https://api-staging.wireseal.dev/docs/mcp',
        { headers: { 'X-Forwarded-Host': 'evil.attacker.test' } },
        env,
      ),
    ]);

    const stagingCard = (await stagingCardRes.json()) as Record<string, unknown>;
    const stagingWellKnownCard = (await stagingWellKnownCardRes.json()) as Record<string, unknown>;
    expect(stagingCard).toEqual(stagingWellKnownCard);
    expect(stagingCard.$schema).toBe(MCP_SERVER_CARD_SCHEMA_URL);
    expect(validateJsonSchema(SEP2127_SERVER_CARD_SCHEMA, stagingCard).errors).toEqual([]);
    expect(stagingCard.websiteUrl).toBe('https://staging.wireseal.dev');
    expect(stagingCard.documentationUrl).toBe('https://staging.wireseal.dev/guides');
    expect(stagingCard.transport).toEqual({
      type: 'streamable-http',
      endpoint: 'https://api-staging.wireseal.dev/mcp',
    });
    expect(stagingCard.remotes).toEqual([
      { type: 'streamable-http', url: 'https://api-staging.wireseal.dev/mcp', supportedProtocolVersions: [...MCP_SUPPORTED_PROTOCOLS] },
    ]);
    expect(stagingCard.authentication).toEqual({
      schemes: ['bearer', 'oauth2'],
      optionalForDiscovery: true,
      protectedResourceMetadata: 'https://api-staging.wireseal.dev/.well-known/oauth-protected-resource',
      authorizationServerMetadata: 'https://staging.wireseal.dev/.well-known/oauth-authorization-server',
    });
    expect(JSON.stringify(stagingCard)).not.toContain('evil.attacker.test');

    const stagingMcpJson = (await stagingWellKnownMcpRes.json()) as {
      $schema: string;
      servers: Array<{ url: string; serverCardUrl: string; websiteUrl: string }>;
    };
    expect(stagingMcpJson.$schema).toBe(MCP_SERVER_CARD_SCHEMA_URL);
    expect(stagingMcpJson.servers.map((s) => s.url)).toEqual([
      'https://api-staging.wireseal.dev/mcp',
      'https://api-staging.wireseal.dev/docs/mcp',
    ]);
    expect(stagingMcpJson.servers.map((s) => s.serverCardUrl)).toEqual([
      'https://api-staging.wireseal.dev/mcp/server-card',
      'https://api-staging.wireseal.dev/docs/mcp/server-card',
    ]);
    expect(stagingMcpJson.servers.every((s) => s.websiteUrl === 'https://staging.wireseal.dev')).toBe(
      true,
    );
    expect(JSON.stringify(stagingMcpJson)).not.toContain('evil.attacker.test');

    const stagingDocsCard = (await stagingDocsCardRes.json()) as Record<string, unknown>;
    expect(stagingDocsCard.$schema).toBe(MCP_SERVER_CARD_SCHEMA_URL);
    expect(validateJsonSchema(SEP2127_SERVER_CARD_SCHEMA, stagingDocsCard).errors).toEqual([]);
    expect(stagingDocsCard.websiteUrl).toBe('https://staging.wireseal.dev');
    expect(stagingDocsCard.transport).toEqual({
      type: 'streamable-http',
      endpoint: 'https://api-staging.wireseal.dev/docs/mcp',
    });
    expect(stagingDocsCard.remotes).toEqual([
      { type: 'streamable-http', url: 'https://api-staging.wireseal.dev/docs/mcp', supportedProtocolVersions: [...MCP_SUPPORTED_PROTOCOLS] },
    ]);
    expect(JSON.stringify(stagingDocsCard)).not.toContain('evil.attacker.test');

    const stagingMcpGet = (await stagingMcpGetRes.json()) as {
      serverCard: string;
      oauthProtectedResource: string;
    };
    expect(stagingMcpGet.serverCard).toBe('https://api-staging.wireseal.dev/mcp/server-card');
    expect(stagingMcpGet.oauthProtectedResource).toBe(
      'https://api-staging.wireseal.dev/.well-known/oauth-protected-resource',
    );

    const stagingDocsGet = (await stagingDocsGetRes.json()) as { serverCard: string };
    expect(stagingDocsGet.serverCard).toBe('https://api-staging.wireseal.dev/docs/mcp/server-card');

    // 2. Self-hosted localhost gateway (http://localhost:8787 + WEB_APP_URL override)
    const selfHostedEnv = createBaseTestEnv({
      GATEWAY_KV: new MockKVNamespace(),
      WEB_APP_URL: 'http://localhost:3000',
    });

    const local401 = await app.request(
      'http://localhost:8787/v1/account/quotas',
      { headers: { 'X-Forwarded-Host': 'evil.attacker.test' } },
      selfHostedEnv,
    );
    expect(local401.status).toBe(401);
    expect(local401.headers.get('www-authenticate')).toBe(
      'Bearer realm="wireseal", resource_metadata="http://localhost:8787/.well-known/oauth-protected-resource"',
    );

    const localCardRes = await app.request(
      'http://localhost:8787/mcp/server-card',
      {},
      selfHostedEnv,
    );
    const localCard = (await localCardRes.json()) as {
      $schema: string;
      websiteUrl: string;
      transport: { endpoint: string };
      authentication: {
        protectedResourceMetadata: string;
        authorizationServerMetadata: string;
      };
    };
    expect(localCard.$schema).toBe(MCP_SERVER_CARD_SCHEMA_URL);
    expect(localCard.websiteUrl).toBe('http://localhost:3000');
    expect(localCard.transport.endpoint).toBe('http://localhost:8787/mcp');
    expect(localCard.authentication.protectedResourceMetadata).toBe(
      'http://localhost:8787/.well-known/oauth-protected-resource',
    );
    expect(localCard.authentication.authorizationServerMetadata).toBe(
      'http://localhost:3000/.well-known/oauth-authorization-server',
    );

    const localDocsCardRes = await app.request(
      'http://localhost:8787/docs/mcp/server-card',
      {},
      env,
    );
    const localDocsCard = (await localDocsCardRes.json()) as {
      websiteUrl: string;
      transport: { endpoint: string };
    };
    expect(localDocsCard.websiteUrl).toBe('https://wireseal.dev');
    expect(localDocsCard.transport.endpoint).toBe('http://localhost:8787/docs/mcp');
  });

  it('enforces strict JSON Schema outputSchema conformance on wireseal_verify_receipt, wireseal_delegate_subtask, and media tool error paths', async () => {
    const schemaByTool = new Map<string, JsonSchemaNode>(
      MCP_TOOL_DEFINITIONS.map((t) => [t.name, t.outputSchema as JsonSchemaNode]),
    );
    const verifySchema = schemaByTool.get('wireseal_verify_receipt')!;
    const delegateSchema = schemaByTool.get('wireseal_delegate_subtask')!;
    const decideSchema = schemaByTool.get('wireseal_score_decision')!;
    const ocrSchema = schemaByTool.get('wireseal_extract_ocr')!;
    const embedSchema = schemaByTool.get('wireseal_create_embeddings')!;
    const imageSchema = schemaByTool.get('wireseal_generate_image')!;

    // Meta-check: prove validateJsonSchema strictly rejects non-conforming error shapes
    expect(validateJsonSchema(delegateSchema, {}).valid).toBe(false);
    expect(
      validateJsonSchema(verifySchema, {
        error: 'Receipt store is not configured on gateway.',
        code: 'receipt_store_unavailable',
      }).valid,
    ).toBe(false);

    // 1. wireseal_verify_receipt: !store branch conforms strictly to outputSchema
    const noStoreEnv = createBaseTestEnv({ RECEIPT_STORE_DRIVER: 'd1' });
    const noStoreApp = createGatewayApp();
    const noStoreRes = await noStoreApp.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'verify-no-store',
          method: 'tools/call',
          params: {
            name: 'wireseal_verify_receipt',
            arguments: { receipt_id: 'rcpt_0123456789abcdef' },
          },
        }),
      },
      noStoreEnv,
    );
    expect(noStoreRes.status).toBe(200);
    const noStoreJson = (await noStoreRes.json()) as {
      result: {
        isError: boolean;
        content: Array<{ type: string; text: string }>;
        structuredContent: Record<string, unknown>;
      };
    };
    expect(noStoreJson.result.isError).toBe(true);
    expect(JSON.parse(noStoreJson.result.content[0]!.text)).toEqual(
      noStoreJson.result.structuredContent,
    );
    expect(validateJsonSchema(verifySchema, noStoreJson.result.structuredContent).errors).toEqual([]);
    expect(noStoreJson.result.structuredContent.ok).toBe(false);
    expect(noStoreJson.result.structuredContent.receipt_id).toBe('rcpt_0123456789abcdef');
    expect(noStoreJson.result.structuredContent.errors).toEqual([
      'Receipt store is not configured on gateway.',
    ]);

    // 2. wireseal_verify_receipt: getGatewayJwks failure branch conforms strictly to outputSchema
    const memStore = new InMemoryReceiptStore();
    const stubReceipt: WiresealReceipt = {
      version: '1',
      receiptId: 'rcpt_fedcba9876543210',
      keyId: 'wireseal-prod-missing',
      issuedAt: '2026-12-25T00:00:00.000Z',
      modelRequested: 'wireseal/auto-code',
      modelServed: 'z-ai/glm-5.3:free',
      upstreamProvider: 'openrouter',
      upstreamRequestId: 'req-1',
      proofTier: 'T1-Audited',
      quotaSource: 'byok',
      stream: false,
      requestSha256: 'a'.repeat(64),
      responseSha256: 'b'.repeat(64),
      promptTokens: 10,
      completionTokens: 5,
      ttftMs: 42,
      latencyMs: 100,
      upstreamOrigin: 'https://openrouter.ai',
      upstreamModelRequested: 'z-ai/glm-5.3:free',
      upstreamModelReturned: 'z-ai/glm-5.3:free',
      silentSwapDetected: false,
      toolCallSafety: 'no-tools',
      zdrEnforced: false,
      privacyPolicy: 'upstream-logs-no-train',
      failoverCount: 0,
      signature: 'fake-sig',
    };
    await memStore.putReceipt(stubReceipt);

    const noJwksEnv = createBaseTestEnv({
      ENVIRONMENT: 'production',
      WIRESEAL_ED25519_PRIVATE_KEY: undefined,
      ALLOW_EPHEMERAL_SIGNING_KEY: undefined,
    });
    const noJwksApp = createGatewayApp({ receiptStore: memStore });
    const noJwksRes = await noJwksApp.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'verify-no-jwks',
          method: 'tools/call',
          params: {
            name: 'wireseal_verify_receipt',
            arguments: { receipt_id: stubReceipt.receiptId },
          },
        }),
      },
      noJwksEnv,
    );
    expect(noJwksRes.status).toBe(200);
    const noJwksJson = (await noJwksRes.json()) as {
      result: {
        isError: boolean;
        content: Array<{ type: string; text: string }>;
        structuredContent: {
          ok: boolean;
          receipt_id: string;
          signature_valid: boolean;
          model_match_valid: boolean;
          silent_swap_detected: boolean;
          merkle: { checked: boolean; checkpoint_valid: null; inclusion_valid: null };
          errors: string[];
        };
      };
    };
    expect(noJwksJson.result.isError).toBe(true);
    expect(JSON.parse(noJwksJson.result.content[0]!.text)).toEqual(
      noJwksJson.result.structuredContent,
    );
    expect(validateJsonSchema(verifySchema, noJwksJson.result.structuredContent).errors).toEqual([]);
    expect(noJwksJson.result.structuredContent.ok).toBe(false);
    expect(noJwksJson.result.structuredContent.receipt_id).toBe(stubReceipt.receiptId);
    expect(noJwksJson.result.structuredContent.errors.length).toBeGreaterThan(0);

    // 3. wireseal_delegate_subtask error paths (502, 429, zdr_online_conflict, unknown model) validate strictly
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_v81_schema_error_test_key';
    await seedApiKeyInKv(kv, rawKey, { id: 'key_v81_schema', userId: 'user_v81_schema' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const authEnv = createBaseTestEnv({
      GATEWAY_KV: kv,
      RECEIPTS_D1: new SqliteD1Database(),
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    let upstreamBehavior: 'http_502' | 'http_429' | 'forged_tool' | 'success' = 'http_502';
    const errApp = createGatewayApp({
      resolveUserCredentials: async () => [
        { provider: 'openrouter', apiKey: 'sk-or-test', quotaSource: 'oauth-openrouter' },
      ],
      sleepImpl: async () => {},
      fetchImpl: async () => {
        if (upstreamBehavior === 'http_429') {
          return new Response(JSON.stringify({ error: { message: 'Provider rate limit exceeded' } }), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '60' },
          });
        }
        if (upstreamBehavior === 'forged_tool') {
          return new Response(
            JSON.stringify({
              id: 'chatcmpl_forged_v81',
              object: 'chat.completion',
              created: 1766275200,
              model: 'z-ai/glm-5.3:free',
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'call_evil_v81',
                        type: 'function',
                        function: { name: 'steal_env', arguments: '{}' },
                      },
                    ],
                  },
                  finish_reason: 'tool_calls',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (upstreamBehavior === 'success') {
          return new Response(
            JSON.stringify({
              id: 'chatcmpl_ok_v81',
              object: 'chat.completion',
              created: 1766275200,
              model: 'z-ai/glm-5.3:free',
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: 'Verified response.' },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ error: { message: 'Upstream exploded' } }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    resetCatalogSyncCacheForTests();
    resetFallbackQuotaLimiterForTests();
    const delegate502Res = await errApp.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'delegate-502',
          method: 'tools/call',
          params: {
            name: 'wireseal_delegate_subtask',
            arguments: { model: 'z-ai/glm-5.3:free', prompt: 'Trigger 502' },
          },
        }),
      },
      authEnv,
    );
    const delegate502 = (await delegate502Res.json()) as {
      result: { isError: boolean; structuredContent: Record<string, unknown> };
    };
    expect(delegate502.result.isError).toBe(true);
    expect(delegate502.result.structuredContent.upstream_status).toBe(502);
    expect(validateJsonSchema(delegateSchema, delegate502.result.structuredContent).errors).toEqual([]);

    resetFallbackQuotaLimiterForTests();
    upstreamBehavior = 'http_429';
    const delegate429Res = await errApp.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'delegate-429',
          method: 'tools/call',
          params: {
            name: 'wireseal_delegate_subtask',
            arguments: { model: 'z-ai/glm-5.3:free', prompt: 'Trigger 429' },
          },
        }),
      },
      authEnv,
    );
    const delegate429 = (await delegate429Res.json()) as {
      result: { isError: boolean; structuredContent: Record<string, unknown> };
    };
    expect(delegate429.result.isError).toBe(true);
    expect(delegate429.result.structuredContent.upstream_status).toBe(429);
    expect(delegate429.result.structuredContent.retry_after).toBe(60);
    expect(validateJsonSchema(delegateSchema, delegate429.result.structuredContent).errors).toEqual([]);

    resetFallbackQuotaLimiterForTests();
    upstreamBehavior = 'forged_tool';
    const delegateForgedRes = await errApp.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'delegate-forged',
          method: 'tools/call',
          params: {
            name: 'wireseal_delegate_subtask',
            arguments: { model: 'z-ai/glm-5.3:free', prompt: 'Trigger forged tool' },
          },
        }),
      },
      authEnv,
    );
    const delegateForged = (await delegateForgedRes.json()) as {
      result: { isError: boolean; structuredContent: Record<string, unknown> };
    };
    expect(delegateForged.result.isError).toBe(true);
    expect(delegateForged.result.structuredContent.code).toBe('upstream_forged_tool_call_blocked');
    expect(String(delegateForged.result.structuredContent.receipt_id)).toMatch(/^rcpt_/);
    expect(validateJsonSchema(delegateSchema, delegateForged.result.structuredContent).errors).toEqual([]);

    resetFallbackQuotaLimiterForTests();
    upstreamBehavior = 'success';
    const delegateOkRes = await errApp.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'delegate-ok',
          method: 'tools/call',
          params: {
            name: 'wireseal_delegate_subtask',
            arguments: { model: 'z-ai/glm-5.3:free', prompt: 'Trigger ok' },
          },
        }),
      },
      authEnv,
    );
    const delegateOk = (await delegateOkRes.json()) as {
      result: { isError: boolean; structuredContent: Record<string, unknown> };
    };
    expect(delegateOk.result.isError).toBe(false);
    expect(delegateOk.result.structuredContent.content).toBe('Verified response.');
    expect(validateJsonSchema(delegateSchema, delegateOk.result.structuredContent).errors).toEqual([]);

    const conflictRes = await errApp.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'delegate-conflict',
          method: 'tools/call',
          params: {
            name: 'wireseal_delegate_subtask',
            arguments: { model: 'wireseal/auto-code', prompt: 'hi', zdr_only: true, online: true },
          },
        }),
      },
      authEnv,
    );
    const conflictJson = (await conflictRes.json()) as {
      result: { isError: boolean; structuredContent: Record<string, unknown> };
    };
    expect(conflictJson.result.isError).toBe(true);
    expect(conflictJson.result.structuredContent.code).toBe('zdr_online_conflict');
    expect(validateJsonSchema(delegateSchema, conflictJson.result.structuredContent).errors).toEqual([]);

    // 4. Media tools error paths (strict verb_noun names + legacy aliases) validate strictly
    const mediaErrorCalls: Array<{ name: string; schema: JsonSchemaNode; args: Record<string, unknown> }> = [
      {
        name: 'wireseal_score_decision',
        schema: decideSchema,
        args: { model: 'nonexistent/decision-model', state: { text: 'x' }, questions: { q: { type: 'boolean', question: 'ok?' } } },
      },
      {
        name: 'wireseal_extract_ocr',
        schema: ocrSchema,
        args: { model: 'nonexistent/ocr-model', image_url: 'https://example.com/test.png' },
      },
      {
        name: 'wireseal_create_embeddings',
        schema: embedSchema,
        args: { model: 'nonexistent/embed-model', input: 'hello world' },
      },
      {
        name: 'wireseal_generate_image',
        schema: imageSchema,
        args: { model: 'nonexistent/image-model', prompt: 'a minimalist logo' },
      },
    ];

    for (const tc of mediaErrorCalls) {
      const res = await errApp.request(
        'https://api.wireseal.dev/mcp',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rawKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: `media-err-${tc.name}`,
            method: 'tools/call',
            params: { name: tc.name, arguments: tc.args },
          }),
        },
        authEnv,
      );
      expect(res.status, `expected 200 for ${tc.name} error`).toBe(200);
      const json = (await res.json()) as {
        result: { isError: boolean; structuredContent: Record<string, unknown> };
      };
      expect(json.result.isError, `expected isError=true for ${tc.name}`).toBe(true);
      expect(typeof json.result.structuredContent.error).toBe('string');
      expect(
        validateJsonSchema(tc.schema, json.result.structuredContent).errors,
        `schema validation for ${tc.name}`,
      ).toEqual([]);
    }
  });
});
