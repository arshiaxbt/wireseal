// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  invokeGoogleGemini,
  normalizeGeminiSchema,
  toGeminiPayload,
  UpstreamHttpError,
  type NormalizedToolDefinition,
} from '../lib/upstreams/index.js';
import { createSafeEgressOpenAiSseStream } from '../lib/tool-safety.js';
import { createSseStream } from './helpers.js';

const GEMINI_SCHEMA_ALLOWLIST = new Set([
  'type',
  'format',
  'description',
  'nullable',
  'enum',
  'items',
  'properties',
  'required',
  'anyOf',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'pattern',
]);

const FORBIDDEN_SCHEMA_KEYS = new Set([
  'additionalProperties',
  'unevaluatedProperties',
  'patternProperties',
  'propertyNames',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  '$schema',
  '$id',
  '$ref',
  '$defs',
  'definitions',
  '$comment',
  '$anchor',
  'const',
  'default',
  'examples',
  'title',
  'uniqueItems',
  'contains',
  'prefixItems',
  'additionalItems',
  'oneOf',
  'allOf',
  'not',
  'if',
  'then',
  'else',
  'dependentRequired',
  'dependencies',
  'strict',
  'contentEncoding',
  'contentMediaType',
  'readOnly',
  'writeOnly',
  'deprecated',
  'minProperties',
  'maxProperties',
]);

/**
 * Recursively asserts that a Gemini v1beta Schema object strictly adheres to the allowlist
 * without touching user parameter names inside `properties` dictionaries.
 */
function assertStrictGeminiSchema(schema: unknown, path = 'root'): void {
  expect(schema, `${path} must be an object`).toBeTruthy();
  expect(typeof schema, `${path} must be an object`).toBe('object');
  expect(Array.isArray(schema), `${path} must not be an array`).toBe(false);

  const obj = schema as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    expect(
      FORBIDDEN_SCHEMA_KEYS.has(key),
      `${path} contains forbidden JSON Schema key "${key}"`,
    ).toBe(false);
    expect(
      GEMINI_SCHEMA_ALLOWLIST.has(key),
      `${path} contains non-allowlisted Gemini Schema key "${key}"`,
    ).toBe(true);
  }

  if (obj.type !== undefined) {
    expect(['STRING', 'NUMBER', 'INTEGER', 'BOOLEAN', 'ARRAY', 'OBJECT']).toContain(obj.type);
  }

  if (obj.enum !== undefined) {
    expect(obj.type, `${path}.enum is only allowed on STRING`).toBe('STRING');
    expect(Array.isArray(obj.enum)).toBe(true);
    for (const entry of obj.enum as unknown[]) {
      expect(typeof entry, `${path}.enum entries must be strings`).toBe('string');
    }
  }

  if (obj.type === 'ARRAY') {
    expect(obj.items, `${path} ARRAY schema must include items`).toBeDefined();
    assertStrictGeminiSchema(obj.items, `${path}.items`);
  }

  if (obj.properties !== undefined) {
    expect(typeof obj.properties).toBe('object');
    const props = obj.properties as Record<string, unknown>;
    expect(Object.keys(props).length, `${path}.properties must not be empty`).toBeGreaterThan(0);
    for (const [propName, propSchema] of Object.entries(props)) {
      assertStrictGeminiSchema(propSchema, `${path}.properties.${propName}`);
    }
    if (obj.required !== undefined) {
      expect(Array.isArray(obj.required)).toBe(true);
      for (const reqKey of obj.required as string[]) {
        expect(
          Object.prototype.hasOwnProperty.call(props, reqKey),
          `${path}.required contains orphaned key "${reqKey}"`,
        ).toBe(true);
      }
    }
  }

  if (obj.anyOf !== undefined) {
    expect(Array.isArray(obj.anyOf)).toBe(true);
    const branches = obj.anyOf as unknown[];
    expect(branches.length).toBeGreaterThan(0);
    branches.forEach((branch, i) => assertStrictGeminiSchema(branch, `${path}.anyOf[${i}]`));
  }
}

describe('Google Gemini schema allowlist normalizer & Claude Code 12-tool suite', () => {
  it('normalizes a full 12-tool Claude Code payload and responseSchema with ZERO forbidden keys', async () => {
    const claudeCode12Tools: NormalizedToolDefinition[] = [
      {
        type: 'function',
        function: {
          name: 'Bash',
          description: 'Execute a shell command',
          strict: true,
          parameters: {
            $schema: 'https://json-schema.org/draft/2020-12/schema',
            $id: 'https://example.com/schemas/bash.json',
            title: 'BashToolInput',
            type: 'object',
            properties: {
              command: { type: 'string', description: 'Shell command', minLength: 1 },
              timeout: {
                type: 'number',
                exclusiveMinimum: 0,
                exclusiveMaximum: 600000,
                multipleOf: 100,
                default: 120000,
                description: 'Timeout in ms',
              },
              run_in_background: { type: 'boolean', default: false },
            },
            required: ['command'],
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'Read',
          description: 'Read a file from disk',
          parameters: {
            $schema: 'https://json-schema.org/draft/2020-12/schema',
            type: 'object',
            properties: {
              file_path: { type: 'string', format: 'path', description: 'Absolute file path' },
              offset: { type: 'integer', exclusiveMinimum: 0, description: 'Line offset' },
              limit: { type: 'integer', exclusiveMinimum: 0, exclusiveMaximum: 5000 },
            },
            required: ['file_path', 'nonexistent_ghost_field'],
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'Write',
          description: 'Write content to file',
          parameters: {
            type: 'object',
            properties: {
              file_path: { type: 'string', format: 'uri' },
              content: { type: 'string', contentEncoding: 'utf-8' },
              mode: { const: 'overwrite', description: 'Write mode' },
            },
            required: ['file_path', 'content'],
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'Edit',
          description: 'Replace string in file',
          parameters: {
            type: 'object',
            $defs: {
              EditRange: {
                type: 'object',
                properties: {
                  start_line: { type: 'integer', format: 'int64', exclusiveMinimum: 0 },
                  end_line: { type: 'integer', format: 'int32', minimum: 1 },
                },
                required: ['start_line', 'end_line'],
                additionalProperties: false,
              },
            },
            properties: {
              file_path: { type: 'string' },
              primary_range: { $ref: '#/$defs/EditRange', description: 'Primary range' },
              secondary_range: { $ref: '#/$defs/EditRange' },
              replace_all: { type: ['boolean', 'null'], description: 'Replace all occurrences' },
            },
            required: ['file_path', 'primary_range'],
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'Glob',
          description: 'Find files by pattern',
          parameters: {
            type: 'object',
            properties: {
              pattern: { type: 'string', pattern: '^[^\\0]+$' },
              path: { anyOf: [{ type: 'string', format: 'uri' }, { type: 'null' }], description: 'Root dir' },
              tags: { type: 'array', minItems: 1, maxItems: 20, uniqueItems: true },
            },
            required: ['pattern'],
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'Grep',
          description: 'Search with ripgrep',
          parameters: {
            type: 'object',
            properties: {
              pattern: { type: 'string' },
              output_mode: { oneOf: [{ const: 'content' }, { const: 'files_with_matches' }, { const: 'count' }] },
              context_lines: { type: 'integer', enum: [0, 2, 5], description: 'Context lines' },
              max_results: { oneOf: [{ type: 'null' }, { type: 'integer', exclusiveMinimum: 0 }] },
            },
            required: ['pattern'],
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'TodoWrite',
          description: 'Update task list with literal title property',
          parameters: {
            type: 'object',
            title: 'TodoWriteSchemaTitleShouldBeStripped',
            properties: {
              title: {
                type: 'string',
                title: 'InnerTitleKeywordShouldBeStripped',
                description: 'Plan title',
              },
              todos: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string', format: 'uuid' },
                    title: { type: 'string', description: 'Task title' },
                    status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
                  },
                  required: ['id', 'title', 'status'],
                  additionalProperties: false,
                },
              },
            },
            required: ['title', 'todos'],
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'WebFetch',
          description: 'Fetch a web URL',
          parameters: {
            type: 'object',
            definitions: {
              HeaderMap: {
                type: 'object',
                properties: {},
                additionalProperties: { type: 'string' },
                description: 'Optional HTTP headers',
              },
            },
            properties: {
              url: { type: 'string', format: 'uri', examples: ['https://example.com'] },
              created_after: { type: 'string', format: 'date-time' },
              headers: { $ref: '#/definitions/HeaderMap' },
              retries: { const: 3, description: 'Fixed retry count' },
            },
            required: ['url'],
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'NotebookEdit',
          description: 'Edit Jupyter notebook cells with union & allOf',
          parameters: {
            allOf: [
              {
                type: 'object',
                properties: {
                  notebook_path: { type: 'string' },
                  cell_id: { type: ['string', 'number', 'null'], description: 'Cell identifier' },
                },
                required: ['notebook_path'],
              },
              {
                type: 'object',
                properties: {
                  new_source: { type: 'string' },
                  score: { type: 'number', format: 'double', minimum: 0, maximum: 1 },
                },
                required: ['new_source'],
              },
            ],
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'TreeInspect',
          description: 'Inspect recursive AST node (cyclic $ref test)',
          parameters: {
            type: 'object',
            $defs: {
              AstNode: {
                type: 'object',
                properties: {
                  kind: { type: 'string' },
                  children: {
                    type: 'array',
                    items: { $ref: '#/$defs/AstNode' },
                  },
                },
                required: ['kind'],
                additionalProperties: false,
              },
            },
            properties: {
              root: { $ref: '#/$defs/AstNode' },
            },
            required: ['root'],
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'EnterPlanMode',
          description: 'Zero-argument tool with empty properties',
          parameters: {
            $schema: 'https://json-schema.org/draft/2020-12/schema',
            type: 'object',
            properties: {},
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'ExitPlanMode',
          description: 'Another zero-arg tool with readOnly/deprecated/not metadata',
          parameters: {
            type: 'object',
            properties: {},
            minProperties: 0,
            maxProperties: 0,
            readOnly: true,
            deprecated: false,
            not: { required: ['forbidden'] },
            additionalProperties: false,
          },
        },
      },
    ];

    let capturedBody: Record<string, unknown> | null = null;
    await invokeGoogleGemini({
      upstreamModelId: 'gemini-3.8-pro',
      servedModelId: 'google/gemini-3.8-pro',
      apiKey: 'AIzaSyTestSchemaNormalizerKey',
      nowMs: 1766400000_000,
      request: {
        model: 'google/gemini-3.8-pro',
        stream: false,
        messages: [{ role: 'user', content: 'Run tools' }],
        tools: claudeCode12Tools,
        tool_choice: 'auto',
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'plan_result',
            strict: true,
            schema: {
              $schema: 'https://json-schema.org/draft/2020-12/schema',
              type: 'object',
              title: 'PlanResult',
              properties: {
                title: { type: 'string', description: 'Output title' },
                confidence: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 1 },
                reference_url: { type: ['string', 'null'], format: 'uri' },
              },
              required: ['title', 'confidence'],
              additionalProperties: false,
            },
          },
        },
      },
      fetchImpl: async (_url, init) => {
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            modelVersion: 'gemini-3.8-pro',
            candidates: [{ content: { parts: [{ text: '{"title":"ok","confidence":0.9}' }] }, finishReason: 'STOP' }],
            usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 12, totalTokenCount: 112 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    expect(capturedBody).not.toBeNull();
    const tools = capturedBody!['tools'] as Array<{
      functionDeclarations: Array<Record<string, unknown>>;
    }>;
    const decls = tools[0]!.functionDeclarations;
    expect(decls).toHaveLength(12);

    const byName = new Map(decls.map((d) => [String(d['name']), d]));

    // Validate EVERY declared function's parameters against strict Gemini allowlist
    for (const decl of decls) {
      if (decl['parameters'] !== undefined) {
        assertStrictGeminiSchema(decl['parameters'], `tool.${String(decl['name'])}.parameters`);
      }
    }

    // Validate responseSchema too
    const genCfg = capturedBody!['generationConfig'] as Record<string, unknown>;
    expect(genCfg['responseSchema']).toBeDefined();
    assertStrictGeminiSchema(genCfg['responseSchema'], 'generationConfig.responseSchema');
    const respSchema = genCfg['responseSchema'] as {
      properties: Record<string, Record<string, unknown>>;
      required: string[];
    };
    expect(respSchema.properties['title']).toEqual({ type: 'STRING', description: 'Output title' });
    expect(respSchema.properties['confidence']).toEqual({ type: 'NUMBER', minimum: 0, maximum: 1 });
    expect(respSchema.properties['reference_url']).toEqual({ type: 'STRING', nullable: true });
    expect(respSchema.required).toEqual(['title', 'confidence']);

    // Bash: exclusiveMinimum/exclusiveMaximum on NUMBER -> minimum/maximum
    const bashParams = byName.get('Bash')!['parameters'] as {
      properties: Record<string, Record<string, unknown>>;
    };
    expect(bashParams.properties['timeout']).toEqual({
      type: 'NUMBER',
      description: 'Timeout in ms',
      minimum: 0,
      maximum: 600000,
    });

    // Read: exclusiveMinimum: 0 on INTEGER -> minimum: 1; exclusiveMaximum: 5000 -> maximum: 4999; orphaned required removed; format: "path" stripped
    const readParams = byName.get('Read')!['parameters'] as {
      properties: Record<string, Record<string, unknown>>;
      required: string[];
    };
    expect(readParams.properties['file_path']).toEqual({
      type: 'STRING',
      description: 'Absolute file path',
    });
    expect(readParams.properties['offset']).toEqual({
      type: 'INTEGER',
      description: 'Line offset',
      minimum: 1,
    });
    expect(readParams.properties['limit']).toEqual({
      type: 'INTEGER',
      minimum: 1,
      maximum: 4999,
    });
    expect(readParams.required).toEqual(['file_path']);

    // Write: const: "overwrite" -> STRING enum: ["overwrite"]; format: "uri" stripped
    const writeParams = byName.get('Write')!['parameters'] as {
      properties: Record<string, Record<string, unknown>>;
    };
    expect(writeParams.properties['file_path']).toEqual({ type: 'STRING' });
    expect(writeParams.properties['mode']).toEqual({
      type: 'STRING',
      description: 'Write mode',
      enum: ['overwrite'],
    });

    // Edit: BOTH sibling $ref usages resolved fully (DAG not falsely treated as cycle!), valid int64/int32 formats kept, ["boolean", "null"] -> nullable
    const editParams = byName.get('Edit')!['parameters'] as {
      properties: Record<string, Record<string, unknown>>;
    };
    expect(editParams.properties['primary_range']).toEqual({
      type: 'OBJECT',
      description: 'Primary range',
      properties: {
        start_line: { type: 'INTEGER', format: 'int64', minimum: 1 },
        end_line: { type: 'INTEGER', format: 'int32', minimum: 1 },
      },
      required: ['start_line', 'end_line'],
    });
    expect(editParams.properties['secondary_range']).toEqual({
      type: 'OBJECT',
      properties: {
        start_line: { type: 'INTEGER', format: 'int64', minimum: 1 },
        end_line: { type: 'INTEGER', format: 'int32', minimum: 1 },
      },
      required: ['start_line', 'end_line'],
    });
    expect(editParams.properties['replace_all']).toEqual({
      type: 'BOOLEAN',
      description: 'Replace all occurrences',
      nullable: true,
    });

    // Glob: anyOf with null unwrapped + format: "uri" stripped; ARRAY without items defaults to { type: "STRING" }
    const globParams = byName.get('Glob')!['parameters'] as {
      properties: Record<string, Record<string, unknown>>;
    };
    expect(globParams.properties['path']).toEqual({
      type: 'STRING',
      nullable: true,
      description: 'Root dir',
    });
    expect(globParams.properties['tags']).toEqual({
      type: 'ARRAY',
      items: { type: 'STRING' },
      minItems: 1,
      maxItems: 20,
    });

    // Grep: oneOf pure string consts collapsed to STRING enum; non-string enum dropped with values in description; oneOf with null unwrapped
    const grepParams = byName.get('Grep')!['parameters'] as {
      properties: Record<string, Record<string, unknown>>;
    };
    expect(grepParams.properties['output_mode']).toEqual({
      type: 'STRING',
      enum: ['content', 'files_with_matches', 'count'],
    });
    expect(grepParams.properties['context_lines']).toEqual({
      type: 'INTEGER',
      description: 'Context lines (Allowed values: 0, 2, 5)',
    });
    expect(grepParams.properties['max_results']).toEqual({
      type: 'INTEGER',
      minimum: 1,
      nullable: true,
    });

    // TodoWrite: property literally named "title" is PRESERVED (both top-level and inside items!), while schema-level title keywords are stripped!
    const todoParams = byName.get('TodoWrite')!['parameters'] as {
      properties: Record<string, Record<string, unknown>>;
      required: string[];
    };
    expect(todoParams.properties['title']).toEqual({
      type: 'STRING',
      description: 'Plan title',
    });
    expect(todoParams.required).toEqual(['title', 'todos']);
    const todoItemProps = (
      todoParams.properties['todos']!['items'] as { properties: Record<string, unknown> }
    ).properties;
    expect(todoItemProps['title']).toEqual({ type: 'STRING', description: 'Task title' });
    expect(todoItemProps['id']).toEqual({ type: 'STRING' }); // format: "uuid" stripped

    // WebFetch: nested empty OBJECT keeps description without properties: {}; date-time format kept; numeric const -> INTEGER without enum
    const webFetchParams = byName.get('WebFetch')!['parameters'] as {
      properties: Record<string, Record<string, unknown>>;
    };
    expect(webFetchParams.properties['created_after']).toEqual({
      type: 'STRING',
      format: 'date-time',
    });
    expect(webFetchParams.properties['headers']).toEqual({
      type: 'OBJECT',
      description: 'Optional HTTP headers',
    });
    expect(webFetchParams.properties['retries']).toEqual({
      type: 'INTEGER',
      description: 'Fixed retry count (Allowed value: 3)',
    });

    // NotebookEdit: allOf merged + multi-non-null union ["string", "number", "null"] -> anyOf + nullable; double format kept
    const nbParams = byName.get('NotebookEdit')!['parameters'] as {
      properties: Record<string, Record<string, unknown>>;
      required: string[];
    };
    expect(nbParams.required).toEqual(['notebook_path', 'new_source']);
    expect(nbParams.properties['cell_id']).toEqual({
      anyOf: [{ type: 'STRING' }, { type: 'NUMBER' }],
      description: 'Cell identifier',
      nullable: true,
    });
    expect(nbParams.properties['score']).toEqual({
      type: 'NUMBER',
      format: 'double',
      minimum: 0,
      maximum: 1,
    });

    // TreeInspect: cyclic $ref breaks cleanly to { type: "OBJECT" }
    const treeParams = byName.get('TreeInspect')!['parameters'] as {
      properties: { root: { properties: { children: { items: Record<string, unknown> } } } };
    };
    expect(treeParams.properties.root.properties.children.items).toEqual({ type: 'OBJECT' });

    // EnterPlanMode & ExitPlanMode: empty OBJECT parameters MUST be omitted completely!
    expect(byName.get('EnterPlanMode')!).not.toHaveProperty('parameters');
    expect(byName.get('ExitPlanMode')!).not.toHaveProperty('parameters');
  });

  it('handles oneOf multi-branch conversion to anyOf and allOf same-property refinement directly via normalizeGeminiSchema', () => {
    const normalized = normalizeGeminiSchema({
      oneOf: [
        { type: 'string', minLength: 2 },
        { type: 'array', items: { type: 'integer', exclusiveMinimum: 0 } },
      ],
      description: 'Either a string or positive integer list',
    });
    assertStrictGeminiSchema(normalized);
    expect(normalized).toEqual({
      anyOf: [
        { type: 'STRING', minLength: 2 },
        { type: 'ARRAY', items: { type: 'INTEGER', minimum: 1 } },
      ],
      description: 'Either a string or positive integer list',
    });

    const refinedAllOf = normalizeGeminiSchema({
      allOf: [
        { type: 'object', properties: { count: { type: 'integer', exclusiveMinimum: 0 } }, required: ['count'] },
        { type: 'object', properties: { count: { description: 'Positive count', maximum: 100 } } },
      ],
    });
    assertStrictGeminiSchema(refinedAllOf);
    expect(refinedAllOf).toEqual({
      type: 'OBJECT',
      properties: {
        count: { type: 'INTEGER', description: 'Positive count', minimum: 1, maximum: 100 },
      },
      required: ['count'],
    });
  });
});

describe('Google Gemini multi-turn alternation, unique tool_call_id, empty args, & thoughtSignature', () => {
  it('generates unique call_gem_* IDs, caches & replays thoughtSignature (sync & SSE), and uses bypass sentinel for external calls', async () => {
    // 1. Sync turn returning a functionCall with thoughtSignature
    const turn1Res = await invokeGoogleGemini({
      upstreamModelId: 'gemini-3.8-pro',
      servedModelId: 'google/gemini-3.8-pro',
      apiKey: 'AIzaSyThoughtSigTestKey1',
      nowMs: 1766400100_000,
      request: {
        model: 'google/gemini-3.8-pro',
        stream: false,
        messages: [{ role: 'user', content: 'Inspect repo' }],
      },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { thought: true, text: 'Let me check git status.' },
                    {
                      functionCall: { name: 'Bash', args: { command: 'git status' } },
                      thoughtSignature: 'EoAB_REAL_SYNC_THOUGHT_SIG_001',
                    },
                  ],
                },
                finishReason: 'STOP',
              },
            ],
            usageMetadata: {
              promptTokenCount: 20,
              candidatesTokenCount: 15,
              thoughtsTokenCount: 40,
              totalTokenCount: 75,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });

    expect(turn1Res.stream).toBe(false);
    if (turn1Res.stream) throw new Error('expected non-stream');

    const tc1 = turn1Res.completion.choices[0]!.message.tool_calls![0]!;
    expect(tc1.id).toMatch(/^call_gem_[0-9a-f]{12}$/);
    expect(tc1.id).not.toBe('call_gem_0');
    expect(
      (tc1 as { extra_content?: { google?: { thought_signature?: string } } }).extra_content?.google
        ?.thought_signature,
    ).toBe('EoAB_REAL_SYNC_THOUGHT_SIG_001');
    // thoughtsTokenCount (40) + candidatesTokenCount (15) = 55
    expect(turn1Res.completion.usage?.completion_tokens).toBe(55);
    expect(turn1Res.completion.usage?.total_tokens).toBe(75);

    // 2. Streaming turn returning another functionCall with a different thoughtSignature
    const streamRes = await invokeGoogleGemini({
      upstreamModelId: 'gemini-3.8-pro',
      servedModelId: 'google/gemini-3.8-pro',
      apiKey: 'AIzaSyThoughtSigTestKey1',
      nowMs: 1766400110_000,
      request: {
        model: 'google/gemini-3.8-pro',
        stream: true,
        messages: [{ role: 'user', content: 'Stream tool' }],
      },
      fetchImpl: async () =>
        new Response(
          createSseStream([
            'data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"Planning...","thoughtSignature":"EoAB_REAL_SSE_THOUGHT_SIG_002"}]}}]}\n\n',
            'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"Read","args":{"file_path":"README.md"}}}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":8,"thoughtsTokenCount":22,"totalTokenCount":40}}\n\n',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
    });

    expect(streamRes.stream).toBe(true);
    if (!streamRes.stream) throw new Error('expected stream');
    const sseText = await new Response(streamRes.body).text();
    const sseChunks = sseText
      .split('\n\n')
      .map((frame) => frame.trim())
      .filter((frame) => frame.startsWith('data:') && frame !== 'data: [DONE]')
      .map((frame) => JSON.parse(frame.slice(5).trim()) as Record<string, unknown>);

    expect(sseChunks.length).toBeGreaterThanOrEqual(2);
    // First chunk must emit delta.role = 'assistant'
    expect((sseChunks[0]!['choices'] as Array<{ delta: Record<string, unknown> }>)[0]!.delta['role']).toBe(
      'assistant',
    );
    expect((sseChunks[1]!['choices'] as Array<{ delta: Record<string, unknown> }>)[0]!.delta['role']).toBeUndefined();

    const sseToolCall = (
      sseChunks[1]!['choices'] as Array<{ delta: { tool_calls: Array<Record<string, unknown>> } }>
    )[0]!.delta.tool_calls[0]!;
    const sseCallId = String(sseToolCall['id']);
    expect(sseCallId).toMatch(/^call_gem_[0-9a-f]{12}$/);
    expect(sseCallId).not.toBe(tc1.id);
    expect((sseChunks[1]!['usage'] as Record<string, number>)['completion_tokens']).toBe(30); // 8 + 22

    // 3. Turn 2 multi-turn replay:
    //    - tc1 replayed WITHOUT extra_content (relies on LRU cache!)
    //    - sseCallId replayed WITHOUT extra_content (relies on LRU cache!)
    //    - external Claude/OpenAI call WITH NO cached sig -> bypass sentinel!
    //    - explicit passed extra_content.google.thought_signature -> takes precedence!
    //    - tool results immediately followed by user(<system-reminder>) -> merged into ONE single user turn!
    //    - empty arguments "" and empty tool output "" -> {} (NOT { raw: "" })!
    const passedExtraCall = {
      id: 'call_explicit_extra',
      type: 'function' as const,
      function: { name: 'EnterPlanMode', arguments: '' },
      extra_content: { google: { thought_signature: 'EoAB_PASSED_BY_CLIENT_003' } },
    };

    const payload = toGeminiPayload(
      {
        model: 'google/gemini-3.8-pro',
        stream: false,
        messages: [
          { role: 'user', content: 'Turn 1 prompt' },
          { role: 'user', content: 'Extra user context' },
          {
            role: 'assistant',
            content: 'Calling tools now.',
            tool_calls: [
              { id: tc1.id, type: 'function', function: { name: 'Bash', arguments: '{"command":"git status"}' } },
              { id: sseCallId, type: 'function', function: { name: 'Read', arguments: '{"file_path":"README.md"}' } },
              { id: 'toolu_external_claude_99', type: 'function', function: { name: 'ExitPlanMode', arguments: '' } },
              passedExtraCall,
            ],
          },
          { role: 'tool', tool_call_id: tc1.id, content: '' },
          { role: 'tool', tool_call_id: sseCallId, content: '{"ok":true}' },
          { role: 'tool', tool_call_id: 'toolu_external_claude_99', content: 'done' },
          { role: 'tool', tool_call_id: 'call_explicit_extra', content: '{}' },
          { role: 'user', content: '<system-reminder>Keep output concise.</system-reminder>' },
        ],
      },
      { upstreamModelId: 'gemini-3.8-pro' },
    );

    const contents = payload['contents'] as Array<{
      role: string;
      parts: Array<Record<string, unknown>>;
    }>;

    // Strictly alternating: user (merged) -> model -> user (4 functionResponses + <system-reminder>)
    expect(contents).toHaveLength(3);
    expect(contents.map((c) => c.role)).toEqual(['user', 'model', 'user']);

    // Turn 0: merged user + user
    expect(contents[0]!.parts).toEqual([
      { text: 'Turn 1 prompt' },
      { text: 'Extra user context' },
    ]);

    // Turn 1: model text + 4 functionCall parts with exact thoughtSignature values & empty args -> {}
    const modelParts = contents[1]!.parts;
    expect(modelParts).toHaveLength(5);
    expect(modelParts[1]).toEqual({
      functionCall: { name: 'Bash', args: { command: 'git status' } },
      thoughtSignature: 'EoAB_REAL_SYNC_THOUGHT_SIG_001',
    });
    expect(modelParts[2]).toEqual({
      functionCall: { name: 'Read', args: { file_path: 'README.md' } },
      thoughtSignature: 'EoAB_REAL_SSE_THOUGHT_SIG_002',
    });
    expect(modelParts[3]).toEqual({
      functionCall: { name: 'ExitPlanMode', args: {} },
      thoughtSignature: 'skip_thought_signature_validator',
    });
    expect(modelParts[4]).toEqual({
      functionCall: { name: 'EnterPlanMode', args: {} },
      thoughtSignature: 'EoAB_PASSED_BY_CLIENT_003',
    });

    // Turn 2: single merged user turn with 4 functionResponses + trailing <system-reminder>
    const turn2Parts = contents[2]!.parts;
    expect(turn2Parts).toHaveLength(5);
    expect(turn2Parts[0]).toEqual({
      functionResponse: { name: 'Bash', response: {} },
    });
    expect(turn2Parts[1]).toEqual({
      functionResponse: { name: 'Read', response: { ok: true } },
    });
    expect(turn2Parts[2]).toEqual({
      functionResponse: { name: 'ExitPlanMode', response: { raw: 'done' } },
    });
    expect(turn2Parts[4]).toEqual({
      text: '<system-reminder>Keep output concise.</system-reminder>',
    });
  });

  it('merges consecutive assistant messages and guarantees non-empty contents starting with role=user', () => {
    const sysOnly = toGeminiPayload(
      {
        model: 'google/gemini-3.8-pro',
        stream: false,
        messages: [{ role: 'system', content: 'System only prompt' }],
      },
      { upstreamModelId: 'gemini-3.8-pro' },
    );
    expect(sysOnly['systemInstruction']).toEqual({ parts: [{ text: 'System only prompt' }] });
    expect(sysOnly['contents']).toEqual([{ role: 'user', parts: [{ text: 'Continue.' }] }]);

    const leadingModel = toGeminiPayload(
      {
        model: 'google/gemini-3.8-pro',
        stream: false,
        messages: [
          { role: 'assistant', content: 'Part A' },
          { role: 'assistant', content: 'Part B' },
          { role: 'user', content: 'Next' },
        ],
      },
      { upstreamModelId: 'gemini-3.8-pro' },
    );
    expect(leadingModel['contents']).toEqual([
      { role: 'user', parts: [{ text: 'Continue.' }] },
      { role: 'model', parts: [{ text: 'Part A' }, { text: 'Part B' }] },
      { role: 'user', parts: [{ text: 'Next' }] },
    ]);
  });
});

describe('Google Gemma 4, thinkingConfig, maxOutputTokens, toolConfig, Data URL, finishReason, & Error Hardening', () => {
  it('folds systemInstruction into first user turn on Gemma 4, omits thinkingConfig, clamps maxOutputTokens, and guards toolConfig', () => {
    const gemmaPayload = toGeminiPayload(
      {
        model: 'google/gemma-4-31b-it',
        stream: false,
        max_tokens: 64000,
        reasoning_effort: 'high',
        tool_choice: 'required',
        messages: [
          { role: 'system', content: 'You are a concise coding assistant.' },
          { role: 'user', content: 'Explain closures.' },
        ],
      },
      {
        upstreamModelId: 'gemma-4-31b-it',
        maxOutputTokens: 32768,
      },
    );

    expect(gemmaPayload).not.toHaveProperty('systemInstruction');
    expect(gemmaPayload['contents']).toEqual([
      {
        role: 'user',
        parts: [
          { text: 'You are a concise coding assistant.' },
          { text: 'Explain closures.' },
        ],
      },
    ]);
    const genCfg = gemmaPayload['generationConfig'] as Record<string, unknown>;
    expect(genCfg['maxOutputTokens']).toBe(32768);
    expect(genCfg).not.toHaveProperty('thinkingConfig');
    // toolConfig MUST be omitted when tools is absent!
    expect(gemmaPayload).not.toHaveProperty('toolConfig');
  });

  it('guards thinkingConfig.thinkingBudget < maxOutputTokens and omits thinkingConfig when maxOutputTokens <= 256', () => {
    const lowCap = toGeminiPayload(
      {
        model: 'google/gemini-3.8-pro',
        stream: false,
        max_tokens: 1024,
        reasoning_effort: 'high',
        messages: [{ role: 'user', content: 'Hi' }],
      },
      { upstreamModelId: 'gemini-3.8-pro' },
    );
    const lowGenCfg = lowCap['generationConfig'] as {
      maxOutputTokens: number;
      thinkingConfig: { thinkingBudget: number; includeThoughts: boolean };
    };
    expect(lowGenCfg.maxOutputTokens).toBe(1024);
    expect(lowGenCfg.thinkingConfig.thinkingBudget).toBeLessThan(1024);
    expect(lowGenCfg.thinkingConfig.thinkingBudget).toBeGreaterThan(0);

    const tinyCap = toGeminiPayload(
      {
        model: 'google/gemini-3.8-pro',
        stream: false,
        max_tokens: 256,
        reasoning_effort: 'medium',
        messages: [{ role: 'user', content: 'Hi' }],
      },
      { upstreamModelId: 'gemini-3.8-pro' },
    );
    const tinyGenCfg = tinyCap['generationConfig'] as Record<string, unknown>;
    expect(tinyGenCfg['maxOutputTokens']).toBe(256);
    expect(tinyGenCfg).not.toHaveProperty('thinkingConfig');

    // Empty tools array MUST NOT attach toolConfig
    const emptyTools = toGeminiPayload(
      {
        model: 'google/gemini-3.8-pro',
        stream: false,
        tools: [],
        tool_choice: { type: 'function', function: { name: 'Bash' } },
        messages: [{ role: 'user', content: 'Hi' }],
      },
      { upstreamModelId: 'gemini-3.8-pro' },
    );
    expect(emptyTools).not.toHaveProperty('tools');
    expect(emptyTools).not.toHaveProperty('toolConfig');
  });

  it('parses base64 data URLs with ;charset=...;base64, and strips embedded whitespace/newlines', () => {
    const payload = toGeminiPayload(
      {
        model: 'google/gemini-3.8-pro',
        stream: false,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image_url',
                image_url: {
                  url: 'data:image/png;charset=utf-8;base64,iVBOR\nw0KG go=\r\n',
                },
              },
            ],
          },
        ],
      },
      { upstreamModelId: 'gemini-3.8-pro' },
    );

    const parts = (payload['contents'] as Array<{ parts: unknown[] }>)[0]!.parts;
    expect(parts).toEqual([
      {
        inlineData: {
          mimeType: 'image/png',
          data: 'iVBORw0KGgo=',
        },
      },
    ]);
  });

  it('maps PROHIBITED_CONTENT / BLOCKLIST / SPII / IMAGE_SAFETY and promptFeedback.blockReason to content_filter', async () => {
    for (const reason of ['PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'IMAGE_SAFETY']) {
      const res = await invokeGoogleGemini({
        upstreamModelId: 'gemini-3.8-pro',
        servedModelId: 'google/gemini-3.8-pro',
        apiKey: 'AIzaSyFinishReasonTestKey',
        nowMs: 1766400200_000,
        request: {
          model: 'google/gemini-3.8-pro',
          stream: false,
          messages: [{ role: 'user', content: 'test' }],
        },
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [] }, finishReason: reason }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      });
      expect(res.stream).toBe(false);
      if (!res.stream) {
        expect(res.completion.choices[0]!.finish_reason, `for ${reason}`).toBe('content_filter');
      }
    }

    // Empty candidates + promptFeedback.blockReason
    const blockedRes = await invokeGoogleGemini({
      upstreamModelId: 'gemini-3.8-pro',
      servedModelId: 'google/gemini-3.8-pro',
      apiKey: 'AIzaSyFinishReasonTestKey',
      nowMs: 1766400200_000,
      request: {
        model: 'google/gemini-3.8-pro',
        stream: false,
        messages: [{ role: 'user', content: 'blocked' }],
      },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            candidates: [],
            promptFeedback: { blockReason: 'SAFETY' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    expect(blockedRes.stream).toBe(false);
    if (!blockedRes.stream) {
      expect(blockedRes.completion.choices[0]!.finish_reason).toBe('content_filter');
    }

    // SSE stream with empty candidates + promptFeedback.blockReason
    const blockedStream = await invokeGoogleGemini({
      upstreamModelId: 'gemini-3.8-pro',
      servedModelId: 'google/gemini-3.8-pro',
      apiKey: 'AIzaSyFinishReasonTestKey',
      nowMs: 1766400205_000,
      request: {
        model: 'google/gemini-3.8-pro',
        stream: true,
        messages: [{ role: 'user', content: 'blocked stream' }],
      },
      fetchImpl: async () =>
        new Response(
          createSseStream([
            'data: {"candidates":[],"promptFeedback":{"blockReason":"PROHIBITED_CONTENT"}}\n\n',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
    });
    expect(blockedStream.stream).toBe(true);
    if (blockedStream.stream) {
      const sseText = await new Response(blockedStream.body).text();
      expect(sseText).toContain('"finish_reason":"content_filter"');
      expect(sseText).toContain('"role":"assistant"');
    }
  });

  it('surfaces mid-stream SSE error frames, unwraps Google array errors + retryDelay, maps 400 API_KEY_INVALID -> 401, and catches invalid JSON -> 502', async () => {
    // 1. Mid-stream {"error": ...} frame surfaced as SSE error event (with API key scrubbed)
    const secretKey = 'AIzaSyMidStreamSecretKey987654';
    const midErrStream = await invokeGoogleGemini({
      upstreamModelId: 'gemini-3.8-pro',
      servedModelId: 'google/gemini-3.8-pro',
      apiKey: secretKey,
      nowMs: 1766400300_000,
      request: {
        model: 'google/gemini-3.8-pro',
        stream: true,
        messages: [{ role: 'user', content: 'stream' }],
      },
      fetchImpl: async () =>
        new Response(
          createSseStream([
            'data: {"candidates":[{"content":{"parts":[{"text":"Hello"}]}}]}\n\n',
            `data: {"error":{"code":429,"message":"Quota exceeded for ${secretKey}","status":"RESOURCE_EXHAUSTED"}}\n\n`,
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
    });
    expect(midErrStream.stream).toBe(true);
    if (midErrStream.stream) {
      const sseOut = await new Response(midErrStream.body).text();
      expect(sseOut).toContain('event: error');
      expect(sseOut).toContain('"code":"resource_exhausted"');
      expect(sseOut).toContain('[REDACTED]');
      expect(sseOut).not.toContain(secretKey);
    }

    // 2. Non-2xx Google SSE array error [{"error": {...}}] with details[].retryDelay: "12s"
    let caughtArrayErr: unknown = null;
    try {
      await invokeGoogleGemini({
        upstreamModelId: 'gemini-3.8-pro',
        servedModelId: 'google/gemini-3.8-pro',
        apiKey: 'AIzaSyArrayErrorKey',
        nowMs: 1766400310_000,
        request: {
          model: 'google/gemini-3.8-pro',
          stream: true,
          messages: [{ role: 'user', content: 'rate limit me' }],
        },
        fetchImpl: async () =>
          new Response(
            JSON.stringify([
              {
                error: {
                  code: 429,
                  message: 'You exceeded your current quota',
                  status: 'RESOURCE_EXHAUSTED',
                  details: [
                    {
                      '@type': 'type.googleapis.com/google.rpc.RetryInfo',
                      retryDelay: '12s',
                    },
                  ],
                },
              },
            ]),
            { status: 429, headers: { 'Content-Type': 'application/json' } },
          ),
      });
    } catch (err) {
      caughtArrayErr = err;
    }
    expect(caughtArrayErr).toBeInstanceOf(UpstreamHttpError);
    expect((caughtArrayErr as UpstreamHttpError).status).toBe(429);
    expect((caughtArrayErr as UpstreamHttpError).message).toBe('You exceeded your current quota');
    expect((caughtArrayErr as UpstreamHttpError).retryAfterSeconds).toBe(12);

    // 3. HTTP 400 with API_KEY_INVALID -> mapped to 401!
    let caughtInvalidKeyErr: unknown = null;
    try {
      await invokeGoogleGemini({
        upstreamModelId: 'gemini-3.8-pro',
        servedModelId: 'google/gemini-3.8-pro',
        apiKey: 'AIzaSyBadKey1234567890',
        nowMs: 1766400320_000,
        request: {
          model: 'google/gemini-3.8-pro',
          stream: false,
          messages: [{ role: 'user', content: 'hi' }],
        },
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: {
                code: 400,
                message: 'API key not valid. Please pass a valid API key.',
                status: 'INVALID_ARGUMENT',
                details: [
                  {
                    '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
                    reason: 'API_KEY_INVALID',
                  },
                ],
              },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          ),
      });
    } catch (err) {
      caughtInvalidKeyErr = err;
    }
    expect(caughtInvalidKeyErr).toBeInstanceOf(UpstreamHttpError);
    expect((caughtInvalidKeyErr as UpstreamHttpError).status).toBe(401);
    expect((caughtInvalidKeyErr as UpstreamHttpError).code).toBe('invalid_google_api_key');

    // 4. Non-streaming invalid JSON body -> UpstreamHttpError(502, 'invalid_upstream_json')
    let caughtBadJsonErr: unknown = null;
    try {
      await invokeGoogleGemini({
        upstreamModelId: 'gemini-3.8-pro',
        servedModelId: 'google/gemini-3.8-pro',
        apiKey: 'AIzaSyInvalidJsonKey',
        nowMs: 1766400330_000,
        request: {
          model: 'google/gemini-3.8-pro',
          stream: false,
          messages: [{ role: 'user', content: 'hi' }],
        },
        fetchImpl: async () =>
          new Response('<html>502 Bad Gateway</html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          }),
      });
    } catch (err) {
      caughtBadJsonErr = err;
    }
    expect(caughtBadJsonErr).toBeInstanceOf(UpstreamHttpError);
    expect((caughtBadJsonErr as UpstreamHttpError).status).toBe(502);
    expect((caughtBadJsonErr as UpstreamHttpError).code).toBe('invalid_upstream_json');
  });
});

describe('Gemini reply integrity', () => {
  const name = 'gemini-2.5-flash';
  const event = (payload: unknown) => 'data: ' + JSON.stringify(payload) + '\n\n';
  const candidate = (text: string, finishReason?: string) =>
    ({ candidates: [{ content: { parts: [{ text }] }, finishReason }] });

  function invoke(payload: unknown, stream = false) {
    return invokeGoogleGemini({
      upstreamModelId: name, servedModelId: 'google/' + name,
      nowMs: Date.now(), apiKey: 'fixture',
      request: { model: 'google/' + name, stream, messages: [{ role: 'user', content: 'hello' }] },
      fetchImpl: async () => stream
        ? new Response(createSseStream(Array.from(String(payload))), { headers: { 'Content-Type': 'text/event-stream' } })
        : Response.json(payload),
    });
  }

  async function streamed(wire: string) {
    const response = await invoke(wire, true);
    if (!response.stream) throw new Error('Expected stream');
    const guard = createSafeEgressOpenAiSseStream({
      source: response.body, rawModelOverridePromise: response.rawModelPromise,
      declaredTools: new Set(['read']), receiptId: 'unit', protocol: 'openai',
      upstreamModelRequested: name, canonicalModelId: 'google/' + name,
    });
    const text = await new Response(guard.readable).text();
    return { text, meta: await guard.reportPromise };
  }

  it.each([
    {}, { candidates: [] }, { candidates: [null] }, { candidates: [{ finishReason: 'STOP' }] },
    { candidates: [{ content: { parts: [null] } }] },
    { candidates: [{ content: { parts: { text: 'wrong shape' } } }] },
    { candidates: [{ content: { parts: [{ functionCall: { name: 'read', args: [] } }] } }] },
    { candidates: [{ finishReason: 'MALFORMED_FUNCTION_CALL' }] },
    { candidates: [{ finishReason: 'UNEXPECTED_TOOL_CALL' }] },
    { candidates: [{ finishReason: 'MALFORMED_RESPONSE' }] },
  ])('does not turn a malformed candidate into a success %#', async payload => {
    await expect(invoke(payload)).rejects.toMatchObject({ status: 502, provider: 'google-ai-studio' });
  });

  it.each([['MAX_TOKENS', 'length'], ['SAFETY', 'content_filter']])(
    'reports %s instead of completing a tool', async (finishReason, expected) => {
      const payload = { candidates: [{
        content: { parts: [{ functionCall: { name: 'read', args: {} } }] }, finishReason,
      }] };
      const result = await invoke(payload);
      if (result.stream) throw new Error('Expected JSON');
      expect(result.completion.choices[0]?.finish_reason).toBe(expected);
      expect((await streamed(event(payload))).text).toContain('"finish_reason":"' + expected + '"');
    },
  );

  it('keeps negative, fractional or string usage out of token accounting', async () => {
    const payload = { ...candidate('ok', 'STOP'), usageMetadata: {
      promptTokenCount: -1, candidatesTokenCount: 2, thoughtsTokenCount: '3',
      cachedContentTokenCount: 2.5, totalTokenCount: -1,
    } };
    const result = await invoke(payload);
    if (result.stream) throw new Error('Expected JSON');
    expect(result.completion.usage).toEqual({ prompt_tokens: 0, completion_tokens: 2, total_tokens: 2 });
    expect((await streamed(event(payload))).text).toContain('"completion_tokens":2,');
  });

  it('parses multiline data with CR delimiters and stops at an explicit DONE', async () => {
    const split = event(candidate('東京', 'STOP')).replace('"candidates":[', '"candidates":[\ndata: ');
    const wire = (split + 'data: [DONE]\n\n' + event(candidate('ignore', 'STOP'))).replaceAll('\n', '\r');
    const result = await streamed(wire);
    expect(result.text).toContain('東京');
    expect(result.text).not.toContain('ignore');
    expect(result.text.match(/\[DONE\]/g)).toHaveLength(1);
  });

  it('preserves ordered Google batches including terminal usage and stops on a batched error', async () => {
    const result = await streamed(event([candidate('first'), {
      ...candidate('second', 'STOP'), modelVersion: name, usageMetadata: { candidatesTokenCount: 2 },
    }]));
    expect(result.text).toContain('"content":"second"');
    expect(result.text).toContain('"completion_tokens":2');
    expect(result.meta.upstreamModelReturned).toBe(name);
    expect(result.meta.midStreamErrorStatus).toBeUndefined();
    const error = await streamed(event([candidate('first'), { error: { code: 429 } }, candidate('late', 'STOP')]));
    expect(error.meta.midStreamErrorStatus).toBe(429);
    expect(error.text).not.toContain('late');
  });

  it('prefers the observed modelVersion even when only the last event has it', async () => {
    const result = await streamed(event(candidate('start')) + event({
      ...candidate('end', 'STOP'), modelVersion: 'gemini-2.5-pro',
    }));
    expect(result.meta).toMatchObject({ upstreamModelReturned: 'gemini-2.5-pro', silentSwapDetected: true });
    const missing = await streamed(event(candidate('ok', 'STOP')));
    expect(missing.meta.upstreamModelReturned).toBeNull();
  });

  it('does not promote a truncated reply to a finished stream', async () => {
    const result = await streamed(event(candidate('partial')));
    expect(result.meta.midStreamErrorStatus).toBe(502);
    expect(result.text).toContain('upstream_stream_error');
  });

  it.each(['data: {bad\n\n', event({ candidates: [{ finishReason: 'MALFORMED_FUNCTION_CALL' }] })])(
    'stops after malformed data without accepting later outputs %#', async bad => {
      const result = await streamed(event(candidate('start')) + bad + event(candidate('ignore', 'STOP')));
      expect(result.text).not.toContain('ignore');
      expect(result.meta.midStreamErrorStatus).toBe(502);
    },
  );
});
