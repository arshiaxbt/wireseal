// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { WIRESEAL_HEADERS } from '@wireseal/shared/header-constants';
import { GET as getOpenApi, OPTIONS as optionsOpenApi } from '@/app/openapi.json/route';

type JsonRecord = Record<string, unknown>;

const OPENAPI_HTTP_METHODS = new Set([
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace',
]);

interface OpenApiDocument {
  openapi: string;
  info: {
    title: string;
    version: string;
    description: string;
  };
  tags?: Array<{ name: string; description?: string }>;
  components: {
    securitySchemes: Record<string, JsonRecord>;
    parameters: Record<string, JsonRecord>;
    headers: Record<string, JsonRecord>;
    schemas: Record<string, JsonRecord>;
  };
  paths: Record<string, Record<string, JsonRecord>>;
}

function collectRefs(node: unknown, out: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectRefs(item, out);
    return;
  }
  const rec = node as JsonRecord;
  if (typeof rec.$ref === 'string') {
    out.add(rec.$ref);
  }
  for (const val of Object.values(rec)) {
    collectRefs(val, out);
  }
}

function resolvePointer(doc: OpenApiDocument, pointer: string): JsonRecord | undefined {
  if (!pointer.startsWith('#/')) return undefined;
  const segments = pointer
    .slice(2)
    .split('/')
    .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur: unknown = doc;
  for (const seg of segments) {
    if (!cur || typeof cur !== 'object' || !(seg in (cur as JsonRecord))) {
      return undefined;
    }
    cur = (cur as JsonRecord)[seg];
  }
  return cur && typeof cur === 'object' ? (cur as JsonRecord) : undefined;
}

function resolveSchema(doc: OpenApiDocument, raw: unknown): JsonRecord | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as JsonRecord;
  if (typeof rec.$ref === 'string') {
    return resolvePointer(doc, rec.$ref);
  }
  return rec;
}

function resolveParam(doc: OpenApiDocument, raw: unknown): JsonRecord | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as JsonRecord;
  if (typeof rec.$ref === 'string') {
    return resolvePointer(doc, rec.$ref);
  }
  return rec;
}

describe('V8.1 OpenAPI 3.1 Redocly Compliance & Ora.ai 100% API Readiness', () => {
  it('describes actual receipt write states separately from the boolean storage hint', async () => {
    const { components } = (await (await getOpenApi()).json()) as OpenApiDocument;
    expect(components.headers[WIRESEAL_HEADERS.RECEIPT_PERSISTENCE]?.schema)
      .toEqual({ type: 'string', enum: ['skipped', 'pending', 'confirmed', 'failed'] });
    expect(components.headers[WIRESEAL_HEADERS.RECEIPT_PERSISTED]?.description).toContain('pending');
  });

  it('distinguishes Zero Data Retention from a training opt-out', async () => {
    const { components } = (await (await getOpenApi()).json()) as OpenApiDocument;
    const parameter = components.parameters.ZdrHeader?.description;
    const header = components.headers[WIRESEAL_HEADERS.ZDR_ENFORCED]?.description;
    for (const description of [parameter, header]) {
      expect(description).toContain('Zero Data Retention');
      expect(description).not.toContain('no-training');
    }
    expect(parameter).toContain('HTTP 422');
  });

  it('defines explicit security on 100% of operations (0 Redocly security-defined errors)', async () => {
    const res = await getOpenApi();
    expect(res.status).toBe(200);
    const spec = (await res.json()) as OpenApiDocument;
    expect(spec.openapi).toBe('3.1.0');

    const definedSchemes = new Set(Object.keys(spec.components.securitySchemes));

    for (const [pathKey, methods] of Object.entries(spec.paths)) {
      for (const [method, op] of Object.entries(methods)) {
        if (!OPENAPI_HTTP_METHODS.has(method.toLowerCase())) continue;
        expect(
          Array.isArray(op.security),
          `Operation ${method.toUpperCase()} ${pathKey} is missing explicit security array`,
        ).toBe(true);

        const secList = op.security as Array<Record<string, string[]>>;
        for (const reqObj of secList) {
          for (const schemeName of Object.keys(reqObj)) {
            expect(
              definedSchemes.has(schemeName),
              `Unknown security scheme "${schemeName}" on ${method.toUpperCase()} ${pathKey}`,
            ).toBe(true);
          }
        }
      }
    }

    // Public zero-auth endpoints explicitly declare security: []
    const publicEndpoints: Array<[string, string]> = [
      ['/health', 'get'],
      ['/v1/status', 'get'],
      ['/v1/observatory', 'get'],
      ['/v1/incidents', 'get'],
      ['/v1/receipts/{id}', 'get'],
      ['/.well-known/wireseal-jwks.json', 'get'],
      ['/v1/jwks', 'get'],
      ['/v1/transparency/checkpoint', 'get'],
      ['/oauth/kilo-client.json', 'get'],
      ['/api/status', 'get'],
      ['/api/incidents', 'get'],
      ['/ask', 'get'],
      ['/ask', 'post'],
    ];
    for (const [pathKey, method] of publicEndpoints) {
      expect(spec.paths[pathKey]?.[method]?.security, `${method.toUpperCase()} ${pathKey}`).toEqual([]);
    }

    // Dual-mode endpoints allow unauthenticated ({}) OR Bearer/OAuth2
    expect(spec.paths['/v1/models']?.get?.security).toEqual(
      expect.arrayContaining([{}, { BearerAuth: [] }]),
    );
    expect(spec.paths['/mcp']?.post?.security).toEqual(
      expect.arrayContaining([{}, { BearerAuth: [] }]),
    );
  });

  it('has ZERO unused components across headers, parameters, schemas, and securitySchemes (0 Redocly no-unused-components warnings)', async () => {
    const res = await getOpenApi();
    const spec = (await res.json()) as OpenApiDocument;

    const allRefs = new Set<string>();
    collectRefs(spec, allRefs);

    // Every $ref must resolve cleanly
    for (const ref of allRefs) {
      expect(resolvePointer(spec, ref), `Unresolved $ref: ${ref}`).toBeDefined();
    }

    // Every header component (including all 28 X-Wireseal-* headers) must be referenced
    const headerKeys = Object.keys(spec.components.headers);
    expect(headerKeys.length).toBeGreaterThanOrEqual(28);
    for (const headerName of headerKeys) {
      expect(
        allRefs.has(`#/components/headers/${headerName}`),
        `Unused component header: ${headerName}`,
      ).toBe(true);
    }

    // All 28 X-Wireseal-* response headers must be attached to 200 responses of core LLM inference routes
    const expectedWiresealHeaders = [
      WIRESEAL_HEADERS.RECEIPT_ID,
      WIRESEAL_HEADERS.MODEL_REQUESTED,
      WIRESEAL_HEADERS.MODEL_SERVED,
      WIRESEAL_HEADERS.UPSTREAM_PROVIDER,
      WIRESEAL_HEADERS.UPSTREAM_REQUEST_ID,
      WIRESEAL_HEADERS.PROOF_TIER,
      WIRESEAL_HEADERS.QUOTA_SOURCE,
      WIRESEAL_HEADERS.SIGNATURE,
      WIRESEAL_HEADERS.FAILOVER_COUNT,
      WIRESEAL_HEADERS.ATTEMPTED_PROVIDERS,
      WIRESEAL_HEADERS.ZDR_ENFORCED,
      WIRESEAL_HEADERS.TOOL_SAFETY,
      WIRESEAL_HEADERS.SILENT_SWAP,
      WIRESEAL_HEADERS.MAPPED_FROM,
      WIRESEAL_HEADERS.ROUTE_TIER,
      WIRESEAL_HEADERS.ROUTE_REASON,
      WIRESEAL_HEADERS.QUEUED_MS,
      WIRESEAL_HEADERS.FAILOVER_REASON,
      WIRESEAL_HEADERS.NEVER_STOP_ACTIVE,
      WIRESEAL_HEADERS.CACHE,
      WIRESEAL_HEADERS.CACHE_READ_TOKENS,
      WIRESEAL_HEADERS.REDACTED_COUNT,
      WIRESEAL_HEADERS.COMPACTED_CHARS,
      WIRESEAL_HEADERS.COMPACTED_RATIO,
      WIRESEAL_HEADERS.WEB_SEARCH,
      WIRESEAL_HEADERS.WEB_SOURCES,
      WIRESEAL_HEADERS.STRUCTURED_OUTPUT,
      WIRESEAL_HEADERS.RECEIPT_PERSISTED,
      WIRESEAL_HEADERS.RECEIPT_PERSISTENCE,
    ];
    for (const pathKey of ['/v1/chat/completions', '/v1/responses', '/v1/messages']) {
      const resp200 = (spec.paths[pathKey]?.post?.responses as JsonRecord)?.['200'] as JsonRecord;
      const respHeaders = resp200?.headers as Record<string, { $ref?: string }>;
      expect(respHeaders, `${pathKey} 200 missing headers`).toBeDefined();
      for (const h of expectedWiresealHeaders) {
        expect(respHeaders[h]?.$ref, `${pathKey} missing header ref ${h}`).toBe(
          `#/components/headers/${h}`,
        );
      }
    }

    // Every parameter component must be referenced
    for (const paramName of Object.keys(spec.components.parameters)) {
      expect(
        allRefs.has(`#/components/parameters/${paramName}`),
        `Unused component parameter: ${paramName}`,
      ).toBe(true);
    }

    // Every schema component must be referenced (and no untyped GenericJsonObject)
    expect(spec.components.schemas.GenericJsonObject).toBeUndefined();
    for (const schemaName of Object.keys(spec.components.schemas)) {
      expect(
        allRefs.has(`#/components/schemas/${schemaName}`),
        `Unused component schema: ${schemaName}`,
      ).toBe(true);
    }

    // Every securityScheme must be referenced by at least one operation
    const usedSchemes = new Set<string>();
    for (const methods of Object.values(spec.paths)) {
      for (const [method, op] of Object.entries(methods)) {
        if (!OPENAPI_HTTP_METHODS.has(method.toLowerCase())) continue;
        for (const reqObj of (op.security as Array<Record<string, unknown>>) ?? []) {
          for (const key of Object.keys(reqObj)) usedSchemes.add(key);
        }
      }
    }
    for (const schemeName of Object.keys(spec.components.securitySchemes)) {
      expect(usedSchemes.has(schemeName), `Unused securityScheme: ${schemeName}`).toBe(true);
    }
  });

  it('achieves 100% function-calling compatibility across every operation (unique operationId, summary/description, typed params, typed request/response object schemas)', async () => {
    const res = await getOpenApi();
    const spec = (await res.json()) as OpenApiDocument;

    const declaredTags = new Set((spec.tags ?? []).map((t) => t.name));
    const seenOpIds = new Set<string>();
    let opCount = 0;

    for (const [pathKey, methods] of Object.entries(spec.paths)) {
      for (const [method, op] of Object.entries(methods)) {
        if (!OPENAPI_HTTP_METHODS.has(method.toLowerCase())) continue;
        opCount++;
        const label = `${method.toUpperCase()} ${pathKey}`;

        // Unique valid operationId, summary, description, declared tags
        expect(typeof op.operationId, `${label} operationId`).toBe('string');
        expect(op.operationId as string).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
        expect(seenOpIds.has(op.operationId as string), `Duplicate operationId ${op.operationId}`).toBe(false);
        seenOpIds.add(op.operationId as string);

        expect(typeof op.summary === 'string' && op.summary.trim().length > 5, `${label} summary`).toBe(true);
        expect(
          typeof op.description === 'string' && op.description.trim().length > 10,
          `${label} description`,
        ).toBe(true);
        for (const tag of (op.tags as string[]) ?? []) {
          expect(declaredTags.has(tag), `${label} undeclared tag "${tag}"`).toBe(true);
        }

        // Typed parameters
        for (const rawParam of (op.parameters as unknown[]) ?? []) {
          const param = resolveParam(spec, rawParam);
          expect(param, `${label} unresolved parameter`).toBeDefined();
          expect(typeof param?.name, `${label} param name`).toBe('string');
          expect(typeof param?.description === 'string' && (param.description as string).length > 3).toBe(true);
          const paramSchema = resolveSchema(spec, param?.schema);
          expect(paramSchema?.type, `${label} param ${param?.name} schema.type`).toBeDefined();
        }

        // Typed requestBody schema on every POST / PUT / PATCH operation
        if (method === 'post' && !methods.servers) {
          const reqBody = op.requestBody as JsonRecord | undefined;
          expect(reqBody, `${label} missing requestBody`).toBeDefined();
          const content = reqBody?.content as Record<string, JsonRecord> | undefined;
          expect(content && Object.keys(content).length > 0, `${label} empty requestBody.content`).toBe(true);
          const primaryMedia = content?.['application/json'] ?? Object.values(content ?? {})[0];
          const bodySchema = resolveSchema(spec, primaryMedia?.schema);
          expect(bodySchema?.type, `${label} requestBody schema.type`).toBe('object');
          const props = bodySchema?.properties as Record<string, JsonRecord> | undefined;
          expect(props && Object.keys(props).length > 0, `${label} requestBody schema.properties`).toBe(true);

          for (const [propName, propDef] of Object.entries(props ?? {})) {
            expect(
              propDef.type !== undefined || typeof propDef.$ref === 'string',
              `${label} request property "${propName}" missing type or $ref`,
            ).toBe(true);
            expect(
              propDef.anyOf,
              `${label} request property "${propName}" should avoid anyOf for function-calling compatibility`,
            ).toBeUndefined();
          }
        }

        // Typed 200 / 201 / 202 JSON response schemas
        const responses = op.responses as Record<string, JsonRecord>;
        let has2xx = false;
        for (const [statusCode, resp] of Object.entries(responses)) {
          if (statusCode === '202') {
            if (pathKey === '/v1/3d/generations') {
              expect(resp.content).toBeDefined();
              continue;
            }
            expect(['/mcp', '/docs/mcp']).toContain(pathKey);
            expect(resp.content).toBeUndefined();
            continue;
          }
          if (statusCode === '200' || statusCode === '201') {
            has2xx = true;
            const content = resp.content as Record<string, JsonRecord> | undefined;
            if (pathKey === '/v1/transparency/{tilePath}') {
              const binaryMedia = content?.['application/octet-stream'];
              expect(binaryMedia, `${label} ${statusCode} missing application/octet-stream`).toBeDefined();
              const binSchema = resolveSchema(spec, binaryMedia?.schema);
              expect(binSchema?.type).toBe('string');
              expect(binSchema?.format).toBe('binary');
              continue;
            }
            const jsonMedia = content?.['application/json'];
            expect(jsonMedia, `${label} ${statusCode} missing application/json`).toBeDefined();
            const respSchema = resolveSchema(spec, jsonMedia?.schema);
            expect(respSchema?.type, `${label} ${statusCode} response schema.type`).toBe('object');
            const props = respSchema?.properties as Record<string, JsonRecord> | undefined;
            expect(
              props && Object.keys(props).length > 0,
              `${label} ${statusCode} response schema must declare concrete properties`,
            ).toBe(true);
          }
        }
        expect(has2xx, `${label} missing 2xx response`).toBe(true);
      }
    }

    expect(opCount).toBeGreaterThanOrEqual(38);
  });

  it('describes gateway correlation, list filters, MCP notifications and synchronous media responses', async () => {
    const res = await getOpenApi();
    const spec = (await res.json()) as OpenApiDocument;

    // 1. Idempotency-Key component & attachment to gateway POST operations
    const idemParam = spec.components.parameters.IdempotencyKey;
    expect(idemParam).toBeDefined();
    expect(idemParam?.name).toBe('Idempotency-Key');
    expect(idemParam?.in).toBe('header');
    expect(idemParam?.required).toBe(false);
    expect((idemParam?.schema as JsonRecord | undefined)?.maxLength).toBe(128);
    expect(spec.info.description).toContain('Idempotency-Key');

    for (const [pathKey, methods] of Object.entries(spec.paths)) {
      for (const [method, op] of Object.entries(methods)) {
        if (!OPENAPI_HTTP_METHODS.has(method.toLowerCase())) continue;
        if (method === 'post' && !methods.servers) {
          const params = (op.parameters as Array<{ $ref?: string }>) ?? [];
          expect(
            params.some((p) => p.$ref === '#/components/parameters/IdempotencyKey'),
            `${method.toUpperCase()} ${pathKey} missing Idempotency-Key parameter`,
          ).toBe(true);
        }
      }
    }

    for (const path of ['/v1/models', '/v1/incidents', '/api/incidents', '/api/keys', '/api/combos']) {
      const op = spec.paths[path]?.get;
      expect(op).toBeDefined();
      const names = ((op?.parameters as unknown[]) ?? []).map((p) => resolveParam(spec, p)?.name);
      expect(names).not.toContain('cursor');
      expect(names.includes('limit')).toBe(path.endsWith('/incidents'));
    }
    expect(JSON.stringify(spec)).not.toContain('next_cursor');
    for (const path of ['/v1/3d/generations', '/v1/videos/generations', '/mcp', '/docs/mcp']) {
      const responses = spec.paths[path]?.post?.responses as Record<string, JsonRecord>;
      expect(responses['200']).toBeDefined();
      expect('202' in responses).toBe(path.endsWith('/mcp') || path === '/v1/3d/generations');
    }

    // 4. Newly documented endpoints: GET /v1/account/quotas, GET /ask, POST /ask, GET /health, GET /v1/jwks
    expect(spec.paths['/v1/account/quotas']?.get).toBeDefined();
    expect(spec.paths['/ask']?.get).toBeDefined();
    expect(spec.paths['/ask']?.post).toBeDefined();
    expect(spec.paths['/health']?.get).toBeDefined();
    expect(spec.paths['/v1/jwks']?.get).toBeDefined();

    // 5. No hardcoded volatile model/provider counts in info or operation summaries/descriptions
    expect(spec.info.description).not.toMatch(/\b(94|99)\s+(verified\s+)?models\b/i);
    expect(spec.info.description).not.toMatch(/\b(41|43)\s+(zero-card\s+)?providers\b/i);
    const modelsSummary = String(spec.paths['/v1/models']?.get?.summary ?? '');
    expect(modelsSummary).not.toMatch(/\b\d+\s+(live-verified|LLMs|Multimodal|zero-card)/i);
  });

  it('attaches portal-only servers override to /api/*, /oauth/kilo-client.json, and /ask plus wildcard CORS on GET & OPTIONS /openapi.json', async () => {
    const [getRes, optRes] = await Promise.all([getOpenApi(), Promise.resolve(optionsOpenApi())]);
    expect(getRes.status).toBe(200);
    expect(optRes.status).toBe(204);

    for (const res of [getRes, optRes]) {
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(res.headers.get('Access-Control-Allow-Methods')).toBe('GET, OPTIONS');
      expect(res.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type, Accept');
      expect(res.headers.get('Cross-Origin-Resource-Policy')).toBe('cross-origin');
    }

    const spec = (await getRes.json()) as OpenApiDocument;
    expect(spec.components.schemas.ProviderBalanceSummary?.properties).toMatchObject({
      catalogOnly: { type: 'boolean', description: expect.stringContaining('listing') },
    });
    const expectedPortalPaths = [
      '/api/keys',
      '/api/keys/telemetry',
      '/api/combos',
      '/api/credentials/balances',
      '/oauth/kilo-client.json',
      '/api/status',
      '/api/incidents',
      '/ask',
    ];
    for (const portalPath of expectedPortalPaths) {
      expect(spec.paths[portalPath]?.servers, `${portalPath} missing portal servers`).toEqual([
        {
          url: 'https://wireseal.dev',
          description: 'Wireseal Web Portal API',
        },
      ]);
    }

    // Gateway endpoints continue inheriting root servers rather than portal-only override
    for (const gatewayPath of ['/health', '/v1/models', '/v1/chat/completions', '/mcp']) {
      expect(spec.paths[gatewayPath]?.servers).toBeUndefined();
    }
  });
});
