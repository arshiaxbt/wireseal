'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { CopyButton } from './copy-button';

export interface OpenApiExplorerProps {
  readonly specUrl: string;
}

interface JsonSchema {
  readonly type?: string | readonly string[];
  readonly format?: string;
  readonly description?: string;
  readonly enum?: readonly unknown[];
  readonly example?: unknown;
  readonly examples?: readonly unknown[];
  readonly default?: unknown;
  readonly $ref?: string;
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly required?: readonly string[];
  readonly items?: JsonSchema;
  readonly oneOf?: readonly JsonSchema[];
  readonly anyOf?: readonly JsonSchema[];
}

interface OpenApiParameter {
  readonly $ref?: string;
  readonly name?: string;
  readonly in?: string;
  readonly required?: boolean;
  readonly description?: string;
  readonly schema?: JsonSchema;
}

interface ResolvedOpenApiParameter {
  readonly name: string;
  readonly in: string;
  readonly required?: boolean;
  readonly description?: string;
  readonly schema?: JsonSchema;
}

interface OpenApiServer {
  readonly url: string;
  readonly description?: string;
}

interface OpenApiMediaType {
  readonly schema?: JsonSchema;
  readonly example?: unknown;
  readonly examples?: Readonly<Record<string, { readonly value?: unknown }>>;
}

interface OpenApiResponseObject {
  readonly description?: string;
  readonly content?: Readonly<Record<string, OpenApiMediaType>>;
}

export interface OpenApiOperation {
  readonly method: string;
  readonly path: string;
  readonly baseUrl?: string;
  readonly summary?: string;
  readonly description?: string;
  readonly tags: readonly string[];
  readonly parameters?: readonly ResolvedOpenApiParameter[];
  readonly requestBody?: {
    readonly required?: boolean;
    readonly content?: Readonly<Record<string, OpenApiMediaType>>;
  };
  readonly responses?: Readonly<Record<string, OpenApiResponseObject | null | undefined>>;
}

export interface OpenApiSpec {
  readonly info?: { readonly title?: string; readonly version?: string; readonly description?: string };
  readonly servers?: readonly OpenApiServer[];
  readonly paths?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly components?: {
    readonly schemas?: Readonly<Record<string, JsonSchema>>;
    readonly parameters?: Readonly<Record<string, OpenApiParameter>>;
  };
}

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
const DEFAULT_OPENAPI_BASE_URL = 'https://api.wireseal.dev';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function decodeJsonPointerToken(raw: string): string {
  return raw.replace(/~1/g, '/').replace(/~0/g, '~');
}

function firstServerUrl(raw: unknown): string | undefined {
  if (!Array.isArray(raw)) return undefined;
  const first = raw[0] as { readonly url?: unknown } | undefined;
  return first && typeof first.url === 'string' && first.url.trim().length > 0
    ? first.url.trim()
    : undefined;
}

function resolveRef(spec: OpenApiSpec, schema: JsonSchema | undefined, depth = 0): JsonSchema | undefined {
  if (!schema || depth > 5) return schema;
  if (!schema.$ref) return schema;
  const match = /^#\/components\/schemas\/(.+)$/.exec(schema.$ref);
  if (!match?.[1]) return schema;
  const schemas = spec.components?.schemas;
  const key = decodeJsonPointerToken(match[1]);
  if (!schemas || !Object.hasOwn(schemas, key)) return schema;
  return resolveRef(spec, schemas[key], depth + 1) ?? schema;
}

export function resolveOpenApiParameter(
  spec: OpenApiSpec,
  raw: OpenApiParameter | undefined,
  depth = 0,
): ResolvedOpenApiParameter | null {
  if (!raw || typeof raw !== 'object' || depth > 5) return null;
  if (typeof raw.$ref === 'string') {
    const match = /^#\/components\/parameters\/(.+)$/.exec(raw.$ref);
    if (!match?.[1]) return null;
    const params = spec.components?.parameters;
    const key = decodeJsonPointerToken(match[1]);
    if (!params || !Object.hasOwn(params, key)) return null;
    return resolveOpenApiParameter(spec, params[key], depth + 1);
  }
  if (typeof raw.name !== 'string' || !raw.name || typeof raw.in !== 'string' || !raw.in) {
    return null;
  }
  return {
    name: raw.name,
    in: raw.in,
    required: raw.required,
    description: raw.description,
    schema: raw.schema,
  };
}

function mergeParameters(
  spec: OpenApiSpec,
  pathLevel: unknown,
  opLevel: unknown,
): ResolvedOpenApiParameter[] {
  const byKey = new Map<string, ResolvedOpenApiParameter>();
  for (const list of [pathLevel, opLevel]) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const resolved = resolveOpenApiParameter(spec, raw as OpenApiParameter | undefined);
      if (!resolved) continue;
      byKey.set(`${resolved.in}:${resolved.name}`, resolved);
    }
  }
  return Array.from(byKey.values());
}

function summarizeSchema(spec: OpenApiSpec, raw: JsonSchema | undefined, depth = 0): string {
  const schema = resolveRef(spec, raw, depth);
  if (!schema) return 'any';
  if (schema.enum && schema.enum.length > 0) {
    return schema.enum.slice(0, 6).map((v) => JSON.stringify(v)).join(' | ') + (schema.enum.length > 6 ? ' | …' : '');
  }
  if (schema.oneOf && schema.oneOf.length > 0) {
    return schema.oneOf.slice(0, 3).map((s) => summarizeSchema(spec, s, depth + 1)).join(' | ');
  }
  if (schema.anyOf && schema.anyOf.length > 0) {
    return schema.anyOf.slice(0, 3).map((s) => summarizeSchema(spec, s, depth + 1)).join(' | ');
  }
  const type = Array.isArray(schema.type)
    ? schema.type.join(' | ')
    : typeof schema.type === 'string'
      ? schema.type
      : undefined;
  if (type === 'array') return `array<${summarizeSchema(spec, schema.items, depth + 1)}>`;
  if (type === 'object' || schema.properties) {
    const keys = Object.keys(schema.properties ?? {});
    return keys.length > 0 ? `{ ${keys.slice(0, 5).join(', ')}${keys.length > 5 ? ', …' : ''} }` : 'object';
  }
  return type ? (schema.format ? `${type}(${schema.format})` : type) : 'object';
}

export function buildOpenApiSampleValue(spec: OpenApiSpec, raw: JsonSchema | undefined, depth = 0): unknown {
  if (depth > 3) return null;
  const schema = resolveRef(spec, raw, depth);
  if (!schema) return {};
  if (schema.example !== undefined) return schema.example;
  if (Array.isArray(schema.examples) && schema.examples.length > 0 && schema.examples[0] !== undefined) {
    return schema.examples[0];
  }
  if (schema.default !== undefined) return schema.default;
  if (schema.enum && schema.enum.length > 0) return schema.enum[0];
  if (schema.oneOf?.[0]) return buildOpenApiSampleValue(spec, schema.oneOf[0], depth + 1);
  if (schema.anyOf?.[0]) return buildOpenApiSampleValue(spec, schema.anyOf[0], depth + 1);
  const t = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (t === 'string') return 'string';
  if (t === 'integer' || t === 'number') return 0;
  if (t === 'boolean') return true;
  if (t === 'array') return [buildOpenApiSampleValue(spec, schema.items, depth + 1)];
  if (t === 'object' || schema.properties) {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(schema.properties ?? {}).slice(0, 8);
    const req = new Set(schema.required ?? []);
    for (const [k, v] of entries) {
      if (req.size === 0 || req.has(k) || Object.keys(out).length < 4) {
        out[k] = buildOpenApiSampleValue(spec, v, depth + 1);
      }
    }
    return out;
  }
  return {};
}

export function buildOpenApiCurl(baseUrl: string, op: OpenApiOperation, spec: OpenApiSpec): string {
  const effectiveBase = (op.baseUrl ?? baseUrl).replace(/\/+$/, '');
  const url = `${effectiveBase}${op.path}`;
  const lines = [`curl -sS -X ${op.method} "${url}"`];
  const jsonBody = op.requestBody?.content?.['application/json'];
  if (jsonBody) {
    lines.push('  -H "Authorization: Bearer $WIRESEAL_API_KEY"');
    lines.push('  -H "Content-Type: application/json"');
    const firstMediaExample =
      jsonBody.examples && isPlainObject(jsonBody.examples)
        ? Object.values(jsonBody.examples).find((entry) => isPlainObject(entry) && 'value' in entry)?.value
        : undefined;
    const sample =
      jsonBody.example !== undefined
        ? jsonBody.example
        : firstMediaExample !== undefined
          ? firstMediaExample
          : buildOpenApiSampleValue(spec, jsonBody.schema);
    const escaped = JSON.stringify(sample, null, 2).replace(/'/g, "'\\''");
    lines.push(`  -d '${escaped}'`);
  }
  return lines.join(' \\\n');
}

export function parseOpenApiSpec(spec: OpenApiSpec | null): {
  readonly operations: OpenApiOperation[];
  readonly tags: string[];
  readonly baseUrl: string;
} {
  if (!spec?.paths || !isPlainObject(spec.paths)) {
    return { operations: [], tags: [], baseUrl: DEFAULT_OPENAPI_BASE_URL };
  }
  const specBaseUrl = firstServerUrl(spec.servers) ?? DEFAULT_OPENAPI_BASE_URL;
  const ops: OpenApiOperation[] = [];
  const tagSet = new Set<string>();
  for (const [path, pathItem] of Object.entries(spec.paths)) {
    if (!isPlainObject(pathItem)) continue;
    const pathServerUrl = firstServerUrl(pathItem.servers);
    for (const [method, rawOp] of Object.entries(pathItem)) {
      if (!HTTP_METHODS.has(method.toLowerCase()) || !isPlainObject(rawOp)) continue;
      const opTags = Array.isArray(rawOp.tags) && rawOp.tags.length > 0
        ? rawOp.tags.filter((t): t is string => typeof t === 'string')
        : ['General'];
      for (const t of opTags) tagSet.add(t);
      const opServerUrl = firstServerUrl(rawOp.servers) ?? pathServerUrl ?? specBaseUrl;
      const parameters = mergeParameters(spec, pathItem.parameters, rawOp.parameters);
      ops.push({
        method: method.toUpperCase(),
        path,
        baseUrl: opServerUrl,
        summary: typeof rawOp.summary === 'string' ? rawOp.summary : undefined,
        description: typeof rawOp.description === 'string' ? rawOp.description : undefined,
        tags: opTags,
        parameters: parameters.length > 0 ? parameters : undefined,
        requestBody:
          isPlainObject(rawOp.requestBody) && isPlainObject(rawOp.requestBody.content)
            ? (rawOp.requestBody as OpenApiOperation['requestBody'])
            : undefined,
        responses: isPlainObject(rawOp.responses)
          ? (rawOp.responses as OpenApiOperation['responses'])
          : undefined,
      });
    }
  }
  return {
    operations: ops,
    tags: Array.from(tagSet).sort(),
    baseUrl: specBaseUrl,
  };
}

function methodTone(method: string): string {
  if (method === 'GET' || method === 'HEAD') return 'border-verified-border bg-verified-bg text-verified';
  if (method === 'DELETE') return 'border-failed-border bg-failed-bg text-failed';
  if (method === 'PATCH' || method === 'PUT') return 'border-degraded-border bg-degraded-bg text-degraded';
  return 'border-border-strong bg-surface text-foreground';
}

export default function ScalarApiReferenceClient({ specUrl }: OpenApiExplorerProps) {
  const [spec, setSpec] = React.useState<OpenApiSpec | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState('');
  const [selectedTag, setSelectedTag] = React.useState<string>('ALL');
  const [openKey, setOpenKey] = React.useState<string | null>(null);

  React.useEffect(() => {
    const controller = new AbortController();
    fetch(specUrl, { redirect: 'manual', signal: controller.signal })
      .then(async (res) => {
        if (!res.ok || (res.status >= 300 && res.status < 400)) {
          throw new Error(`HTTP ${res.status}`);
        }
        const json: unknown = await res.json();
        if (!isPlainObject(json)) {
          throw new Error('Invalid OpenAPI document');
        }
        return json as OpenApiSpec;
      })
      .then((json) => {
        setSpec(json);
        setError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load OpenAPI spec.');
      });
    return () => controller.abort();
  }, [specUrl]);

  const { operations, tags, baseUrl } = React.useMemo(() => parseOpenApiSpec(spec), [spec]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return operations.filter((op) => {
      if (selectedTag !== 'ALL' && !op.tags.includes(selectedTag)) return false;
      if (!q) return true;
      return (
        op.path.toLowerCase().includes(q) ||
        op.method.toLowerCase().includes(q) ||
        (op.summary ?? '').toLowerCase().includes(q) ||
        (op.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [operations, query, selectedTag]);

  if (error) {
    return (
      <div role="alert" className="rounded-xl border border-failed-border bg-failed-bg px-5 py-6 text-xs text-failed">
        Failed to load OpenAPI 3.1 schema ({error}). Try downloading <code>openapi.json</code> directly.
      </div>
    );
  }

  if (!spec) {
    return (
      <div role="status" aria-live="polite" className="rounded-xl border border-border bg-surface px-5 py-12 text-center text-xs text-muted-foreground">
        Loading OpenAPI 3.1 specification…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-foreground">{spec.info?.title ?? 'Wireseal API'}</h2>
            {spec.info?.version && (
              <span dir="ltr" className="rounded border border-border bg-inset px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                v{spec.info.version}
              </span>
            )}
          </div>
          <p dir="ltr" className="font-mono text-[11px] text-muted-foreground">
            {baseUrl} · {filtered.length}/{operations.length} operations
          </p>
        </div>

        <label className="relative flex min-w-60 items-center">
          <Search className="pointer-events-none absolute start-3 size-3.5 text-muted-foreground" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter endpoints…"
            aria-label="Filter OpenAPI endpoints"
            className="h-9 w-full rounded-full border border-border bg-inset ps-9 pe-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
          />
        </label>
      </div>

      {tags.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by API tag">
          {['ALL', ...tags].map((tag) => {
            const active = selectedTag === tag;
            return (
              <button
                key={tag}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedTag(tag)}
                className={`instrument-press cursor-pointer rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-border-strong bg-primary text-primary-foreground'
                    : 'border-border bg-transparent text-muted-foreground hover:border-border-strong hover:text-foreground'
                }`}
              >
                {tag === 'ALL' ? 'All tags' : tag}
              </button>
            );
          })}
        </div>
      )}

      <div className="divide-y divide-border rounded-2xl border border-border bg-surface">
        {filtered.length === 0 ? (
          <p className="px-5 py-8 text-center text-xs text-muted-foreground">
            No endpoints match &ldquo;{query}&rdquo;.
          </p>
        ) : (
          filtered.map((op) => {
            const key = `${op.method}:${op.path}`;
            const expanded = openKey === key;
            const jsonMedia = op.requestBody?.content?.['application/json'];
            const reqSchema = resolveRef(spec, jsonMedia?.schema);
            const curlCmd = expanded ? buildOpenApiCurl(baseUrl, op, spec) : '';

            return (
              <div key={key} className="min-w-0">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpenKey(expanded ? null : key)}
                  className="flex w-full cursor-pointer flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 text-start transition-colors hover:bg-surface-hover sm:flex-nowrap"
                >
                  <span dir="ltr" className={`inline-flex w-16 shrink-0 justify-center rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-semibold ${methodTone(op.method)}`}>
                    {op.method}
                  </span>
                  <code dir="ltr" className="min-w-0 truncate font-mono text-xs font-medium text-foreground">
                    {op.path}
                  </code>
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {op.summary ?? op.description ?? ''}
                  </span>
                  <ChevronDown
                    aria-hidden="true"
                    className={`ms-auto size-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`}
                  />
                </button>

                {expanded && (
                  <div className="space-y-4 border-t border-border bg-inset px-4 py-4 text-xs">
                    {op.description && (
                      <p className="max-w-[75ch] leading-relaxed text-secondary-foreground">{op.description}</p>
                    )}

                    {op.parameters && op.parameters.length > 0 && (
                      <div className="space-y-1.5">
                        <h3 className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Parameters</h3>
                        <div className="divide-y divide-border rounded-lg border border-border bg-background">
                          {op.parameters.map((param) => (
                            <div key={`${param.in}:${param.name}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2">
                              <code dir="ltr" className="font-mono text-[11.5px] text-foreground">{param.name}</code>
                              <span dir="ltr" className="font-mono text-[10px] text-muted-foreground">
                                {param.in} · {summarizeSchema(spec, param.schema)}{param.required ? ' · required' : ''}
                              </span>
                              {param.description && (
                                <span className="w-full text-[11px] text-secondary-foreground">{param.description}</span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {reqSchema?.properties && (
                      <div className="space-y-1.5">
                        <h3 className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Request Body</h3>
                        <div className="divide-y divide-border rounded-lg border border-border bg-background">
                          {Object.entries(reqSchema.properties).map(([name, prop]) => (
                            <div key={name} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2">
                              <code dir="ltr" className="font-mono text-[11.5px] text-foreground">{name}</code>
                              <span dir="ltr" className="font-mono text-[10px] text-muted-foreground">
                                {summarizeSchema(spec, prop)}{reqSchema.required?.includes(name) ? ' · required' : ''}
                              </span>
                              {prop.description && (
                                <span className="w-full text-[11px] text-secondary-foreground">{prop.description}</span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {op.responses && (
                      <div className="space-y-1.5">
                        <h3 className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Responses</h3>
                        <div className="divide-y divide-border rounded-lg border border-border bg-background">
                          {Object.entries(op.responses).map(([code, resp]) => {
                            if (!resp || typeof resp !== 'object') return null;
                            const statusTone = code.startsWith('2') ? 'text-verified' : code.startsWith('4') || code.startsWith('5') ? 'text-failed' : 'text-foreground';
                            const rSchema = resp.content?.['application/json']?.schema;
                            return (
                              <div key={code} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2">
                                <span dir="ltr" className={`font-mono text-[11px] font-semibold tabular-nums ${statusTone}`}>{code}</span>
                                <span className="text-[11px] text-secondary-foreground">{resp.description ?? ''}</span>
                                {rSchema && (
                                  <span dir="ltr" className="font-mono text-[10px] text-muted-foreground">{summarizeSchema(spec, rSchema)}</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">cURL</h3>
                        <CopyButton value={curlCmd} label="Copy cURL" />
                      </div>
                      <pre dir="ltr" tabIndex={0} className="overflow-x-auto rounded-lg border border-border bg-background p-3 font-mono text-[11px] leading-relaxed text-secondary-foreground">
                        <code>{curlCmd}</code>
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
