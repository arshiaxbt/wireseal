// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  buildOpenApiCurl,
  buildOpenApiSampleValue,
  parseOpenApiSpec,
  resolveOpenApiParameter,
  type OpenApiSpec,
} from '@/components/scalar-api-reference-client';

describe('Native OpenAPI 3.1 Explorer helpers', () => {
  const sampleSpec: OpenApiSpec = {
    info: { title: 'Wireseal API', version: '1.0.0' },
    servers: [{ url: 'https://api.wireseal.dev' }],
    components: {
      parameters: {
        ReceiptId: {
          name: 'receiptId',
          in: 'path',
          required: true,
          description: 'Signed receipt ID',
          schema: { type: 'string', examples: ['rcpt_abc123'] },
        },
        LimitParam: {
          name: 'limit',
          in: 'query',
          schema: { type: 'integer', default: 25 },
        },
      },
      schemas: {
        ChatBody: {
          type: 'object',
          required: ['prompt'],
          properties: {
            prompt: { type: 'string', examples: ["O'Reilly's guide"] },
            stream: { type: 'boolean', default: false },
          },
        },
      },
    },
    paths: {
      '/v1/receipts/{receiptId}': {
        parameters: [{ $ref: '#/components/parameters/ReceiptId' }],
        get: {
          tags: ['Receipts'],
          parameters: [{ $ref: '#/components/parameters/LimitParam' }],
          responses: {
            '200': { description: 'OK' },
            '500': null,
          },
        },
      },
      '/api/status': {
        servers: [{ url: 'https://wireseal.dev' }],
        get: {
          tags: ['Portal'],
          summary: 'Portal status JSON',
          responses: { '200': { description: 'OK' } },
        },
      },
      '/v1/chat/completions': {
        post: {
          tags: ['Inference'],
          servers: [{ url: 'https://custom.wireseal.dev' }],
          requestBody: {
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ChatBody' },
              },
            },
          },
          responses: { '200': { description: 'OK' } },
        },
      },
    },
  };

  it('resolves #/components/parameters/$ref safely and ignores prototype keys', () => {
    expect(
      resolveOpenApiParameter(sampleSpec, { $ref: '#/components/parameters/ReceiptId' }),
    ).toMatchObject({ name: 'receiptId', in: 'path', required: true });
    expect(
      resolveOpenApiParameter(sampleSpec, { $ref: '#/components/parameters/__proto__' }),
    ).toBeNull();
    expect(
      resolveOpenApiParameter(sampleSpec, { $ref: '#/components/parameters/constructor' }),
    ).toBeNull();
    expect(
      resolveOpenApiParameter(sampleSpec, { $ref: '#/components/parameters/Missing' }),
    ).toBeNull();
  });

  it('merges path-level and operation-level parameters and preserves server overrides', () => {
    const parsed = parseOpenApiSpec(sampleSpec);
    const receiptOp = parsed.operations.find((op) => op.path === '/v1/receipts/{receiptId}');
    expect(receiptOp?.parameters?.map((p) => `${p.in}:${p.name}`)).toEqual([
      'path:receiptId',
      'query:limit',
    ]);
    expect(receiptOp?.baseUrl).toBe('https://api.wireseal.dev');

    const portalOp = parsed.operations.find((op) => op.path === '/api/status');
    expect(portalOp?.baseUrl).toBe('https://wireseal.dev');
    expect(buildOpenApiCurl(parsed.baseUrl, portalOp!, sampleSpec)).toContain(
      'https://wireseal.dev/api/status',
    );
  });

  it('reads OpenAPI 3.1 examples[0] and shell-escapes single quotes in cURL', () => {
    expect(
      buildOpenApiSampleValue(sampleSpec, { $ref: '#/components/schemas/ChatBody' }),
    ).toEqual({
      prompt: "O'Reilly's guide",
      stream: false,
    });

    const parsed = parseOpenApiSpec(sampleSpec);
    const chatOp = parsed.operations.find((op) => op.path === '/v1/chat/completions')!;
    const curl = buildOpenApiCurl(parsed.baseUrl, chatOp, sampleSpec);
    expect(curl).toContain('https://custom.wireseal.dev/v1/chat/completions');
    expect(curl).toContain("O'\\''Reilly'\\''s guide");
  });

  it('handles null or empty OpenAPI documents cleanly', () => {
    expect(parseOpenApiSpec(null)).toEqual({
      operations: [],
      tags: [],
      baseUrl: 'https://api.wireseal.dev',
    });
  });

  it('skips malformed non-object path items, operations, and requestBody examples', () => {
    const malformed = {
      servers: [{ url: 'https://api.wireseal.dev' }],
      paths: {
        '/bad-path': 'not-an-object',
        '/mixed': {
          get: null,
          post: {
            tags: ['Test'],
            requestBody: {
              content: {
                'application/json': {
                  examples: {
                    bad: 'primitive',
                    good: { value: { ok: true } },
                  },
                },
              },
            },
            responses: { '200': { description: 'OK' } },
          },
        },
      },
    } as unknown as OpenApiSpec;

    const parsed = parseOpenApiSpec(malformed);
    expect(parsed.operations).toHaveLength(1);
    expect(parsed.operations[0]?.path).toBe('/mixed');
    const curl = buildOpenApiCurl(parsed.baseUrl, parsed.operations[0]!, malformed);
    expect(curl).toContain('"ok": true');
  });
});
