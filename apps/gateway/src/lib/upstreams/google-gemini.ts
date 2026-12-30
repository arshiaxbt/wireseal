// SPDX-License-Identifier: AGPL-3.0-only
import { isBlockedSsrfHostname } from '@wireseal/shared';
import { openAiEvents } from '../openai-sse.js';
import { IncrementalSseFrameSplitter, MAX_UPSTREAM_SSE_FRAME_CHARS } from '../sse-frame-splitter.js';
import { parseRateLimitHeaders } from '../rate-limit-headers.js';
import { detectSilentModelSwap } from '../tool-safety.js';
import { peekFirstSseEvent } from './openai-compat.js';
import {
  ClientAbortedError,
  DEFAULT_UPSTREAM_BODY_READ_TIMEOUT_MS,
  ERROR_BODY_READ_TIMEOUT_MS,
  extractUpstreamRequestId,
  fetchUpstreamHeaders,
  isJsonResponse,
  isNormalizedFunctionTool,
  MAX_UPSTREAM_ERROR_BODY_BYTES,
  MAX_UPSTREAM_RESPONSE_BYTES,
  parseRetryAfterSeconds,
  readResponseTextWithCap,
  redactUpstreamAccountFieldsInJson,
  scrubUpstreamAccountIdentifiers,
  SecurityPolicyError,
  UpstreamHttpError,
  withinUpstreamDeadline,
  type NormalizedChatRequest,
  type NormalizedMessage,
  type NormalizedToolCall,
  type OpenAiChatCompletion,
  type UpstreamInvocationResult,
} from './types.js';

const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
export const DEFAULT_GEMINI_TTFB_TIMEOUT_MS = 30_000;
export const REASONING_GEMINI_TTFB_TIMEOUT_MS = 45_000;

/**
 * FAIL-CLOSED security rule:
 * Google API keys MUST be transmitted EXCLUSIVELY via the `x-goog-api-key` HTTP header.
 * Any `?key=` or `&key=` query parameter anywhere in the URL throws immediately before fetch().
 */
export function assertNoGoogleKeyInUrl(url: string): void {
  if (/[?&]key=/i.test(url)) {
    throw new SecurityPolicyError(
      'Google API keys must never be passed via URL query parameters; use x-goog-api-key header exclusively',
      'GOOGLE_KEY_IN_URL_FORBIDDEN',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SecurityPolicyError(`Invalid Google Gemini upstream URL: ${url}`, 'INVALID_UPSTREAM_URL');
  }
  for (const [paramName] of parsed.searchParams.entries()) {
    if (paramName.toLowerCase() === 'key') {
      throw new SecurityPolicyError(
        'Google API keys must never be passed via URL query parameters; use x-goog-api-key header exclusively',
        'GOOGLE_KEY_IN_URL_FORBIDDEN',
      );
    }
  }
}

export function buildGoogleGeminiUrl(options: {
  readonly baseUrl?: string;
  readonly upstreamModelId: string;
  readonly stream: boolean;
}): string {
  const rawBase = (options.baseUrl?.trim() || DEFAULT_GEMINI_BASE_URL).replace(/\/+$/, '');
  assertNoGoogleKeyInUrl(rawBase);

  const method = options.stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  const url = `${rawBase}/models/${encodeURIComponent(options.upstreamModelId)}:${method}`;
  assertNoGoogleKeyInUrl(url);
  return url;
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  inlineData?: { mimeType: string; data: string };
  fileData?: { mimeType: string; fileUri: string };
  functionCall?: { name: string; args: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiToolCallWithExtra extends NormalizedToolCall {
  readonly extra_content?: {
    readonly google?: {
      readonly thought_signature?: string;
    };
  };
}

const GEMINI_THOUGHT_SIGNATURE_BYPASS_SENTINEL = 'skip_thought_signature_validator';
const THOUGHT_SIGNATURE_CACHE_MAX_ENTRIES = 500;
const thoughtSignatureByToolCallId = new Map<string, string>();

/** @internal */
export function resetGeminiThoughtSignatureCacheForTests(): void {
  thoughtSignatureByToolCallId.clear();
}

function buildThoughtSignatureCacheKey(userId: string | undefined, toolCallId: string): string {
  const cleanUser = userId?.trim() || 'anon';
  return `${cleanUser}:${toolCallId}`;
}

function cacheThoughtSignature(
  userId: string | undefined,
  toolCallId: string,
  signature: string,
): void {
  const trimmed = signature.trim();
  if (!toolCallId || !trimmed) return;
  const scopedKey = buildThoughtSignatureCacheKey(userId, toolCallId);
  if (thoughtSignatureByToolCallId.has(scopedKey)) {
    thoughtSignatureByToolCallId.delete(scopedKey);
  }
  thoughtSignatureByToolCallId.set(scopedKey, trimmed);
  while (thoughtSignatureByToolCallId.size > THOUGHT_SIGNATURE_CACHE_MAX_ENTRIES) {
    const oldestKey = thoughtSignatureByToolCallId.keys().next().value;
    if (oldestKey === undefined) break;
    thoughtSignatureByToolCallId.delete(oldestKey);
  }
}

function readCachedThoughtSignature(
  userId: string | undefined,
  toolCallId: string,
): string | undefined {
  if (!toolCallId) return undefined;
  const scopedKey = buildThoughtSignatureCacheKey(userId, toolCallId);
  const value = thoughtSignatureByToolCallId.get(scopedKey);
  if (value === undefined) return undefined;
  thoughtSignatureByToolCallId.delete(scopedKey);
  thoughtSignatureByToolCallId.set(scopedKey, value);
  return value;
}

function extractPassedThoughtSignature(tc: NormalizedToolCall): string | undefined {
  const maybeExtra = tc as {
    extra_content?: {
      google?: {
        thought_signature?: unknown;
        thoughtSignature?: unknown;
      };
    };
    thought_signature?: unknown;
    thoughtSignature?: unknown;
  };
  const candidates = [
    maybeExtra.extra_content?.google?.thought_signature,
    maybeExtra.extra_content?.google?.thoughtSignature,
    maybeExtra.thought_signature,
    maybeExtra.thoughtSignature,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return undefined;
}

function generateGeminiToolCallId(): string {
  return `call_gem_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

export function parseDataUrl(url: string): { mimeType: string; data: string } | null {
  const trimmed = url.trim();
  if (!/^data:/i.test(trimmed)) return null;
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx === -1) return null;
  const meta = trimmed.slice(5, commaIdx);
  const rawPayload = trimmed.slice(commaIdx + 1);
  const segments = meta
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length < 2) return null;
  const hasBase64 = segments.slice(1).some((s) => s.toLowerCase() === 'base64');
  if (!hasBase64) return null;
  const mimeType = segments[0]!;
  if (!mimeType || mimeType.toLowerCase() === 'base64') return null;
  const data = rawPayload.replace(/\s+/g, '');
  if (!data) return null;
  return { mimeType, data };
}

function scrubSecretFromText(text: string, secret: string | null | undefined): string {
  if (!text) return text;
  let sanitized = scrubUpstreamAccountIdentifiers(text);
  const trimmed = secret?.trim();
  if (!trimmed || trimmed.length < 6) {
    return sanitized;
  }
  sanitized = sanitized.split(trimmed).join('[REDACTED]');
  const encoded = encodeURIComponent(trimmed);
  if (encoded !== trimmed && encoded.length >= 6) {
    sanitized = sanitized.split(encoded).join('[REDACTED]');
  }
  return sanitized;
}

export function isPrivateOrLocalHostname(hostname: string): boolean {
  return isBlockedSsrfHostname(hostname);
}

/**
 * Validates that an external media URL (image_url / video_url) uses HTTPS and targets a public host
 * (blocks non-HTTPS schemes, embedded credentials, metadata IPs, loopback, RFC1918/192.0.0.0/24,
 * single-label hosts, wildcard DNS rebinding domains, and private/transition IPv6).
 */
export function assertSafeHttpsMediaUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SecurityPolicyError(`Invalid media URL: ${rawUrl}`, 'UNSAFE_MEDIA_URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new SecurityPolicyError(
      'External media URLs forwarded to Gemini must use HTTPS or base64 data: URIs',
      'UNSAFE_MEDIA_URL',
    );
  }
  if (parsed.username || parsed.password) {
    throw new SecurityPolicyError(
      'External media URLs must not embed credentials',
      'UNSAFE_MEDIA_URL',
    );
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new SecurityPolicyError(
      'Private, loopback, or metadata media URLs are forbidden',
      'UNSAFE_MEDIA_URL',
    );
  }
  return parsed.toString();
}

export function assertSafeMediaInputUrl(rawUrl: string): string {
  if (parseDataUrl(rawUrl)) {
    return rawUrl.trim();
  }
  return assertSafeHttpsMediaUrl(rawUrl);
}

function inferImageMimeType(url: string): string {
  const lower = url.toLowerCase().split('?')[0] ?? '';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.heic')) return 'image/heic';
  return 'image/jpeg';
}

function inferVideoMimeType(url: string): string {
  const lower = url.toLowerCase().split('?')[0] ?? '';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.avi')) return 'video/avi';
  return 'video/mp4';
}

function audioFormatToMimeType(format: string): string {
  const normalized = format.trim().toLowerCase();
  switch (normalized) {
    case 'wav':
      return 'audio/wav';
    case 'mp3':
      return 'audio/mpeg';
    case 'ogg':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    case 'aac':
    case 'm4a':
      return 'audio/aac';
    case 'webm':
      return 'audio/webm';
    default:
      return normalized.startsWith('audio/') ? normalized : `audio/${normalized || 'wav'}`;
  }
}

function safeJsonParseObject(raw: string): Record<string, unknown> {
  if (raw.trim() === '') {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return { raw };
  }
}

type GeminiSchemaType = 'STRING' | 'NUMBER' | 'INTEGER' | 'BOOLEAN' | 'ARRAY' | 'OBJECT';

const VALID_GEMINI_FORMATS_BY_TYPE: Record<GeminiSchemaType, ReadonlySet<string>> = {
  STRING: new Set(['date-time', 'enum']),
  INTEGER: new Set(['int32', 'int64']),
  NUMBER: new Set(['float', 'double']),
  BOOLEAN: new Set(),
  ARRAY: new Set(),
  OBJECT: new Set(),
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toGeminiScalarType(raw: string): GeminiSchemaType | null {
  switch (raw.trim().toLowerCase()) {
    case 'string':
      return 'STRING';
    case 'number':
      return 'NUMBER';
    case 'integer':
      return 'INTEGER';
    case 'boolean':
      return 'BOOLEAN';
    case 'array':
      return 'ARRAY';
    case 'object':
      return 'OBJECT';
    default:
      return null;
  }
}

function appendDescriptionNote(existing: string | undefined, note: string): string {
  const base = existing?.trim();
  if (!base) return note;
  if (base.includes(note)) return base;
  return `${base} (${note})`;
}

function decodeJsonPointerSegment(segment: string): string {
  const unescaped = segment.replace(/~1/g, '/').replace(/~0/g, '~');
  try {
    return decodeURIComponent(unescaped);
  } catch {
    return unescaped;
  }
}

function collectLocalDefs(
  schema: Record<string, unknown>,
  parentDefs: Record<string, unknown>,
): Record<string, unknown> {
  const hasDefinitions = isPlainRecord(schema.definitions);
  const hasDefs = isPlainRecord(schema.$defs);
  if (!hasDefinitions && !hasDefs) {
    return parentDefs;
  }
  return {
    ...parentDefs,
    ...(hasDefinitions ? (schema.definitions as Record<string, unknown>) : {}),
    ...(hasDefs ? (schema.$defs as Record<string, unknown>) : {}),
  };
}

function resolveLocalRef(
  ref: string,
  rootSchema: Record<string, unknown> | undefined,
  defs: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!ref.startsWith('#/')) return undefined;
  const rawSegments = ref.slice(2).split('/').map(decodeJsonPointerSegment);
  if (
    rawSegments.length === 2 &&
    (rawSegments[0] === '$defs' || rawSegments[0] === 'definitions')
  ) {
    const direct = defs[rawSegments[1]!];
    if (isPlainRecord(direct)) return direct;
  }
  if (!rootSchema) return undefined;
  let current: unknown = rootSchema;
  for (const seg of rawSegments) {
    if (!isPlainRecord(current) || !Object.prototype.hasOwnProperty.call(current, seg)) {
      return undefined;
    }
    current = current[seg];
  }
  return isPlainRecord(current) ? current : undefined;
}

function isNullSchemaBranch(
  branch: unknown,
  rootSchema: Record<string, unknown> | undefined,
  defs: Record<string, unknown>,
  seenRefs: ReadonlySet<string>,
): boolean {
  if (!isPlainRecord(branch)) return false;
  if (typeof branch.$ref === 'string' && !seenRefs.has(branch.$ref)) {
    const resolved = resolveLocalRef(branch.$ref, rootSchema, defs);
    if (resolved) {
      const nextSeen = new Set(seenRefs);
      nextSeen.add(branch.$ref);
      return isNullSchemaBranch(resolved, rootSchema, defs, nextSeen);
    }
  }
  if (typeof branch.type === 'string' && branch.type.trim().toLowerCase() === 'null') {
    return true;
  }
  if (Object.prototype.hasOwnProperty.call(branch, 'const') && branch.const === null) {
    return true;
  }
  if (Array.isArray(branch.enum) && branch.enum.length === 1 && branch.enum[0] === null) {
    return true;
  }
  return false;
}

function mergeRawAllOfSchema(
  node: Record<string, unknown>,
  rootSchema: Record<string, unknown> | undefined,
  defs: Record<string, unknown>,
  seenRefs: ReadonlySet<string>,
): { merged: Record<string, unknown>; seenRefs: Set<string>; defs: Record<string, unknown> } {
  const nextSeen = new Set(seenRefs);
  let mergedDefs = collectLocalDefs(node, defs);
  const merged: Record<string, unknown> = {};
  const mergedProperties: Record<string, unknown> = {};
  let hasMergedProperties = false;
  const mergedRequired = new Set<string>();
  const descriptions: string[] = [];

  const absorb = (rawPart: unknown, localSeen: Set<string>): void => {
    if (!isPlainRecord(rawPart)) return;
    mergedDefs = collectLocalDefs(rawPart, mergedDefs);

    if (typeof rawPart.$ref === 'string') {
      const ref = rawPart.$ref;
      if (localSeen.has(ref)) return;
      const resolved = resolveLocalRef(ref, rootSchema, mergedDefs);
      if (resolved) {
        const branchSeen = new Set(localSeen);
        branchSeen.add(ref);
        nextSeen.add(ref);
        absorb(resolved, branchSeen);
      }
      const { $ref: _ignoredRef, ...siblings } = rawPart;
      if (Object.keys(siblings).length > 0) {
        absorb(siblings, localSeen);
      }
      return;
    }

    if (Array.isArray(rawPart.allOf)) {
      for (const sub of rawPart.allOf) {
        absorb(sub, localSeen);
      }
    }

    if (typeof rawPart.description === 'string' && rawPart.description.trim()) {
      const d = rawPart.description.trim();
      if (!descriptions.includes(d)) descriptions.push(d);
    }
    if (isPlainRecord(rawPart.properties)) {
      hasMergedProperties = true;
      for (const [propName, propVal] of Object.entries(rawPart.properties)) {
        const existingProp = mergedProperties[propName];
        if (isPlainRecord(existingProp) && isPlainRecord(propVal)) {
          mergedProperties[propName] = { ...existingProp, ...propVal };
        } else {
          mergedProperties[propName] = propVal;
        }
      }
    }
    if (Array.isArray(rawPart.required)) {
      for (const reqKey of rawPart.required) {
        if (typeof reqKey === 'string') mergedRequired.add(reqKey);
      }
    }
    if (rawPart.nullable === true) {
      merged.nullable = true;
    }

    for (const key of [
      'type',
      'format',
      'enum',
      'const',
      'items',
      'anyOf',
      'oneOf',
      'minimum',
      'maximum',
      'exclusiveMinimum',
      'exclusiveMaximum',
      'minItems',
      'maxItems',
      'minLength',
      'maxLength',
      'pattern',
    ]) {
      if (Object.prototype.hasOwnProperty.call(rawPart, key) && rawPart[key] !== undefined) {
        merged[key] = rawPart[key];
      }
    }
  };

  if (Array.isArray(node.allOf)) {
    for (const branch of node.allOf) {
      absorb(branch, nextSeen);
    }
  }
  const { allOf: _ignoredAllOf, ...outerWithoutAllOf } = node;
  if (Object.keys(outerWithoutAllOf).length > 0) {
    absorb(outerWithoutAllOf, nextSeen);
  }

  if (hasMergedProperties) {
    merged.properties = mergedProperties;
  }
  if (mergedRequired.size > 0) {
    merged.required = Array.from(mergedRequired);
  }
  if (typeof node.description === 'string' && node.description.trim()) {
    merged.description = node.description.trim();
  } else if (descriptions.length > 0) {
    merged.description = descriptions[0];
  }

  return { merged, seenRefs: nextSeen, defs: mergedDefs };
}

function normalizeGeminiSchemaInternal(
  schema: unknown,
  rootSchema: Record<string, unknown> | undefined,
  defs: Record<string, unknown>,
  seenRefs: ReadonlySet<string>,
): Record<string, unknown> {
  if (!isPlainRecord(schema)) {
    return { type: 'OBJECT' };
  }

  const localDefs = collectLocalDefs(schema, defs);

  // Step A: Resolve local $ref (#/$defs/<name>, #/definitions/<name>, or local JSON Pointer) with cycle guard
  if (typeof schema.$ref === 'string') {
    const ref = schema.$ref;
    if (seenRefs.has(ref)) {
      const desc =
        typeof schema.description === 'string' && schema.description.trim()
          ? schema.description.trim()
          : undefined;
      return {
        type: 'OBJECT',
        ...(desc ? { description: desc } : {}),
        ...(schema.nullable === true ? { nullable: true } : {}),
      };
    }
    const resolved = resolveLocalRef(ref, rootSchema, localDefs);
    if (resolved) {
      const nextSeen = new Set(seenRefs);
      nextSeen.add(ref);
      const { $ref: _ignoredRef, ...siblings } = schema;
      const combined: Record<string, unknown> = { ...resolved };
      for (const [k, v] of Object.entries(siblings)) {
        if (v !== undefined) {
          combined[k] = v;
        }
      }
      return normalizeGeminiSchemaInternal(combined, rootSchema, localDefs, nextSeen);
    }
  }

  // Step B1: Flatten allOf
  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    const { merged, seenRefs: nextSeen, defs: mergedDefs } = mergeRawAllOfSchema(
      schema,
      rootSchema,
      localDefs,
      seenRefs,
    );
    return normalizeGeminiSchemaInternal(merged, rootSchema, mergedDefs, nextSeen);
  }

  let nullable = schema.nullable === true;
  let description =
    typeof schema.description === 'string' && schema.description.trim().length > 0
      ? schema.description.trim()
      : undefined;

  // Step B2: Flatten oneOf -> anyOf and unwrap nullable unions [T, { type: "null" }]
  const rawUnion = Array.isArray(schema.anyOf)
    ? schema.anyOf
    : Array.isArray(schema.oneOf)
      ? schema.oneOf
      : undefined;

  if (rawUnion && rawUnion.length > 0) {
    const nonNullBranches: unknown[] = [];
    for (const branch of rawUnion) {
      if (isNullSchemaBranch(branch, rootSchema, localDefs, seenRefs)) {
        nullable = true;
      } else {
        nonNullBranches.push(branch);
      }
    }

    if (nonNullBranches.length === 0) {
      return {
        type: 'STRING',
        nullable: true,
        ...(description ? { description } : {}),
      };
    }

    if (nonNullBranches.length === 1) {
      const singleBranch = nonNullBranches[0];
      const normalizedSingle = normalizeGeminiSchemaInternal(
        singleBranch,
        rootSchema,
        localDefs,
        seenRefs,
      );
      if (nullable) {
        normalizedSingle.nullable = true;
      }
      if (description) {
        normalizedSingle.description = description;
      }
      return normalizedSingle;
    }

    const normalizedBranches = nonNullBranches.map((branch) =>
      normalizeGeminiSchemaInternal(branch, rootSchema, localDefs, seenRefs),
    );

    // Collapse pure string-enum unions (e.g. Zod z.union([z.literal('a'), z.literal('b')])) into one STRING enum
    const allPureStringEnums = normalizedBranches.every((b) => {
      const keys = Object.keys(b);
      return (
        b.type === 'STRING' &&
        Array.isArray(b.enum) &&
        b.enum.length > 0 &&
        keys.every((k) => k === 'type' || k === 'enum')
      );
    });
    if (allPureStringEnums) {
      const combinedEnum = Array.from(
        new Set(normalizedBranches.flatMap((b) => b.enum as string[])),
      );
      return {
        type: 'STRING',
        enum: combinedEnum,
        ...(description ? { description } : {}),
        ...(nullable ? { nullable: true } : {}),
      };
    }

    return {
      anyOf: normalizedBranches,
      ...(description ? { description } : {}),
      ...(nullable ? { nullable: true } : {}),
    };
  }

  // Step B3: Array union types, e.g. type: ["string", "null"] or type: ["string", "number", "null"]
  let resolvedType: GeminiSchemaType | null = null;
  if (Array.isArray(schema.type)) {
    const scalarTypes: GeminiSchemaType[] = [];
    for (const entry of schema.type) {
      if (typeof entry !== 'string') continue;
      if (entry.trim().toLowerCase() === 'null') {
        nullable = true;
        continue;
      }
      const mapped = toGeminiScalarType(entry);
      if (mapped && !scalarTypes.includes(mapped)) {
        scalarTypes.push(mapped);
      }
    }

    if (scalarTypes.length === 0) {
      return {
        type: 'STRING',
        nullable: true,
        ...(description ? { description } : {}),
      };
    }
    if (scalarTypes.length === 1) {
      resolvedType = scalarTypes[0]!;
    } else {
      const branches = scalarTypes.map((t) => {
        const branchRaw: Record<string, unknown> = { ...schema, type: t };
        delete branchRaw.description;
        delete branchRaw.nullable;
        return normalizeGeminiSchemaInternal(branchRaw, rootSchema, localDefs, seenRefs);
      });
      return {
        anyOf: branches,
        ...(description ? { description } : {}),
        ...(nullable ? { nullable: true } : {}),
      };
    }
  } else if (typeof schema.type === 'string') {
    if (schema.type.trim().toLowerCase() === 'null') {
      return {
        type: 'STRING',
        nullable: true,
        ...(description ? { description } : {}),
      };
    }
    resolvedType = toGeminiScalarType(schema.type);
  }

  // Step B4: Handle `const` and `enum` (Gemini enum ONLY accepts STRING values when type === 'STRING')
  let stringEnum: string[] | undefined;
  if (Object.prototype.hasOwnProperty.call(schema, 'const')) {
    const constVal = schema.const;
    if (constVal === null) {
      nullable = true;
      resolvedType = resolvedType ?? 'STRING';
      description = appendDescriptionNote(description, 'Allowed value: null');
    } else if (typeof constVal === 'string') {
      resolvedType = 'STRING';
      stringEnum = [constVal];
    } else if (typeof constVal === 'number') {
      resolvedType = resolvedType ?? (Number.isInteger(constVal) ? 'INTEGER' : 'NUMBER');
      if (resolvedType === 'STRING') {
        stringEnum = [String(constVal)];
      } else {
        description = appendDescriptionNote(description, `Allowed value: ${constVal}`);
      }
    } else if (typeof constVal === 'boolean') {
      resolvedType = resolvedType ?? 'BOOLEAN';
      if (resolvedType === 'STRING') {
        stringEnum = [String(constVal)];
      } else {
        description = appendDescriptionNote(description, `Allowed value: ${String(constVal)}`);
      }
    } else if (Array.isArray(constVal)) {
      resolvedType = resolvedType ?? 'ARRAY';
      description = appendDescriptionNote(
        description,
        `Allowed value: ${JSON.stringify(constVal)}`,
      );
    } else {
      resolvedType = resolvedType ?? 'OBJECT';
      description = appendDescriptionNote(
        description,
        `Allowed value: ${JSON.stringify(constVal)}`,
      );
    }
  } else if (Array.isArray(schema.enum)) {
    const nonNullValues: unknown[] = [];
    for (const v of schema.enum) {
      if (v === null) {
        nullable = true;
      } else {
        nonNullValues.push(v);
      }
    }
    if (nonNullValues.length > 0) {
      const allStrings = nonNullValues.every((v) => typeof v === 'string');
      if (!resolvedType) {
        if (allStrings) {
          resolvedType = 'STRING';
        } else if (nonNullValues.every((v) => typeof v === 'number')) {
          resolvedType = nonNullValues.every((v) => Number.isInteger(v)) ? 'INTEGER' : 'NUMBER';
        } else if (nonNullValues.every((v) => typeof v === 'boolean')) {
          resolvedType = 'BOOLEAN';
        } else {
          resolvedType = 'STRING';
        }
      }
      if (resolvedType === 'STRING') {
        stringEnum = Array.from(new Set(nonNullValues.map((v) => String(v))));
      } else {
        // Never emit non-string enum on non-STRING types (Gemini returns HTTP 400)
        description = appendDescriptionNote(
          description,
          `Allowed values: ${nonNullValues.map((v) => JSON.stringify(v)).join(', ')}`,
        );
      }
    }
  }

  // Infer type when omitted
  if (!resolvedType) {
    if (isPlainRecord(schema.properties)) {
      resolvedType = 'OBJECT';
    } else if (schema.items !== undefined) {
      resolvedType = 'ARRAY';
    } else if (
      typeof schema.minimum === 'number' ||
      typeof schema.maximum === 'number' ||
      typeof schema.exclusiveMinimum === 'number' ||
      typeof schema.exclusiveMaximum === 'number'
    ) {
      resolvedType = 'NUMBER';
    } else if (
      typeof schema.minLength === 'number' ||
      typeof schema.maxLength === 'number' ||
      typeof schema.pattern === 'string'
    ) {
      resolvedType = 'STRING';
    } else {
      resolvedType = 'OBJECT';
    }
  }

  // Step D: Strict allowlist output construction
  const out: Record<string, unknown> = { type: resolvedType };

  if (description) {
    out.description = description;
  }
  if (nullable) {
    out.nullable = true;
  }

  // Allowlisted format per Gemini v1beta Schema
  if (typeof schema.format === 'string') {
    const fmt = schema.format.trim();
    if (VALID_GEMINI_FORMATS_BY_TYPE[resolvedType].has(fmt)) {
      out.format = fmt;
    }
  }

  if (resolvedType === 'STRING') {
    if (stringEnum && stringEnum.length > 0) {
      out.enum = stringEnum;
    }
    if (typeof schema.minLength === 'number' && Number.isFinite(schema.minLength) && schema.minLength >= 0) {
      out.minLength = Math.trunc(schema.minLength);
    }
    if (typeof schema.maxLength === 'number' && Number.isFinite(schema.maxLength) && schema.maxLength >= 0) {
      out.maxLength = Math.trunc(schema.maxLength);
    }
    if (typeof schema.pattern === 'string' && schema.pattern.length > 0) {
      out.pattern = schema.pattern;
    }
  } else if (resolvedType === 'NUMBER' || resolvedType === 'INTEGER') {
    // Step B5: Convert exclusiveMinimum / exclusiveMaximum -> minimum / maximum
    let effectiveMin: number | undefined =
      typeof schema.minimum === 'number' && Number.isFinite(schema.minimum)
        ? schema.minimum
        : undefined;
    if (typeof schema.exclusiveMinimum === 'number' && Number.isFinite(schema.exclusiveMinimum)) {
      const converted =
        resolvedType === 'INTEGER'
          ? Math.floor(schema.exclusiveMinimum) + 1
          : schema.exclusiveMinimum;
      effectiveMin = effectiveMin !== undefined ? Math.max(effectiveMin, converted) : converted;
    } else if (
      schema.exclusiveMinimum === true &&
      effectiveMin !== undefined &&
      resolvedType === 'INTEGER'
    ) {
      effectiveMin = Math.floor(effectiveMin) + 1;
    }

    let effectiveMax: number | undefined =
      typeof schema.maximum === 'number' && Number.isFinite(schema.maximum)
        ? schema.maximum
        : undefined;
    if (typeof schema.exclusiveMaximum === 'number' && Number.isFinite(schema.exclusiveMaximum)) {
      const converted =
        resolvedType === 'INTEGER'
          ? Math.ceil(schema.exclusiveMaximum) - 1
          : schema.exclusiveMaximum;
      effectiveMax = effectiveMax !== undefined ? Math.min(effectiveMax, converted) : converted;
    } else if (
      schema.exclusiveMaximum === true &&
      effectiveMax !== undefined &&
      resolvedType === 'INTEGER'
    ) {
      effectiveMax = Math.ceil(effectiveMax) - 1;
    }

    if (effectiveMin !== undefined) {
      out.minimum = effectiveMin;
    }
    if (effectiveMax !== undefined) {
      out.maximum = effectiveMax;
    }
  } else if (resolvedType === 'ARRAY') {
    if (isPlainRecord(schema.items)) {
      out.items = normalizeGeminiSchemaInternal(schema.items, rootSchema, localDefs, seenRefs);
    } else if (Array.isArray(schema.items) && schema.items.length > 0) {
      const normalizedTupleItems = schema.items.map((item) =>
        normalizeGeminiSchemaInternal(item, rootSchema, localDefs, seenRefs),
      );
      out.items =
        normalizedTupleItems.length === 1
          ? normalizedTupleItems[0]
          : { anyOf: normalizedTupleItems };
    } else if (Array.isArray(schema.prefixItems) && schema.prefixItems.length > 0) {
      const normalizedTupleItems = schema.prefixItems.map((item) =>
        normalizeGeminiSchemaInternal(item, rootSchema, localDefs, seenRefs),
      );
      out.items =
        normalizedTupleItems.length === 1
          ? normalizedTupleItems[0]
          : { anyOf: normalizedTupleItems };
    } else {
      // Gemini requires `items` on ARRAY schemas
      out.items = { type: 'STRING' };
    }
    if (typeof schema.minItems === 'number' && Number.isFinite(schema.minItems) && schema.minItems >= 0) {
      out.minItems = Math.trunc(schema.minItems);
    }
    if (typeof schema.maxItems === 'number' && Number.isFinite(schema.maxItems) && schema.maxItems >= 0) {
      out.maxItems = Math.trunc(schema.maxItems);
    }
  } else if (resolvedType === 'OBJECT') {
    // Step C: Walk `properties` map entries WITHOUT stripping user property names (e.g. "title", "default", "strict")!
    if (isPlainRecord(schema.properties)) {
      const normalizedProps: Record<string, unknown> = {};
      for (const [propName, propSchema] of Object.entries(schema.properties)) {
        normalizedProps[propName] = normalizeGeminiSchemaInternal(
          propSchema,
          rootSchema,
          localDefs,
          seenRefs,
        );
      }
      if (Object.keys(normalizedProps).length > 0) {
        out.properties = normalizedProps;
        if (Array.isArray(schema.required)) {
          const validRequired: string[] = [];
          const seenReq = new Set<string>();
          for (const key of schema.required) {
            if (
              typeof key === 'string' &&
              Object.prototype.hasOwnProperty.call(normalizedProps, key) &&
              !seenReq.has(key)
            ) {
              seenReq.add(key);
              validRequired.push(key);
            }
          }
          if (validRequired.length > 0) {
            out.required = validRequired;
          }
        }
      }
    }
  }

  return out;
}

/**
 * Schema-aware allowlist normalizer for Google Gemini `v1beta` `Schema`
 * (used for BOTH `functionDeclarations[].parameters` and `generationConfig.responseSchema`).
 */
export function normalizeGeminiSchema(
  schema: unknown,
  defs: Record<string, unknown> = {},
  seenRefs: ReadonlySet<string> = new Set(),
): Record<string, unknown> {
  const rootSchema = isPlainRecord(schema) ? schema : undefined;
  const rootDefs = rootSchema ? collectLocalDefs(rootSchema, defs) : defs;
  return normalizeGeminiSchemaInternal(schema, rootSchema, rootDefs, seenRefs);
}

function isEmptyGeminiObjectSchema(normalized: Record<string, unknown>): boolean {
  if (normalized.type !== 'OBJECT') return false;
  if (!isPlainRecord(normalized.properties)) return true;
  return Object.keys(normalized.properties).length === 0;
}

function mapToolChoiceToGeminiToolConfig(toolChoice: unknown): Record<string, unknown> | undefined {
  if (!toolChoice) return undefined;
  if (typeof toolChoice === 'string') {
    const lower = toolChoice.trim().toLowerCase();
    if (lower === 'auto') {
      return { functionCallingConfig: { mode: 'AUTO' } };
    }
    if (lower === 'none') {
      return { functionCallingConfig: { mode: 'NONE' } };
    }
    if (lower === 'required' || lower === 'any') {
      return { functionCallingConfig: { mode: 'ANY' } };
    }
    return undefined;
  }
  if (typeof toolChoice === 'object' && !Array.isArray(toolChoice)) {
    const obj = toolChoice as {
      type?: unknown;
      name?: unknown;
      function?: { name?: unknown };
    };
    const fnName =
      typeof obj.function?.name === 'string'
        ? obj.function.name.trim()
        : typeof obj.name === 'string'
          ? obj.name.trim()
          : '';
    if (fnName) {
      return {
        functionCallingConfig: {
          mode: 'ANY',
          allowedFunctionNames: [fnName],
        },
      };
    }
    if (typeof obj.type === 'string') {
      const lowerType = obj.type.trim().toLowerCase();
      if (lowerType === 'auto') return { functionCallingConfig: { mode: 'AUTO' } };
      if (lowerType === 'none') return { functionCallingConfig: { mode: 'NONE' } };
      if (lowerType === 'any' || lowerType === 'required') {
        return { functionCallingConfig: { mode: 'ANY' } };
      }
    }
  }
  return undefined;
}

function pushGeminiContent(
  contents: GeminiContent[],
  role: 'user' | 'model',
  parts: GeminiPart[],
): void {
  if (parts.length === 0) return;
  const prev = contents[contents.length - 1];
  if (prev && prev.role === role) {
    prev.parts.push(...parts);
  } else {
    contents.push({ role, parts: [...parts] });
  }
}

export interface ToGeminiPayloadOptions {
  readonly upstreamModelId?: string;
  readonly maxOutputTokens?: number;
  readonly userId?: string;
}

export function toGeminiPayload(
  request: NormalizedChatRequest,
  options: ToGeminiPayloadOptions = {},
): Record<string, unknown> {
  const isGemmaModel =
    typeof options.upstreamModelId === 'string' && /gemma/i.test(options.upstreamModelId);
  const systemParts: GeminiPart[] = [];
  const contents: GeminiContent[] = [];
  const toolNameByCallId = new Map<string, string>();

  for (const msg of request.messages) {
    if (msg.role === 'system' || msg.role === 'developer') {
      const text = extractMessageText(msg);
      if (text) {
        systemParts.push({ text });
      }
      continue;
    }

    if (msg.role === 'assistant') {
      const parts: GeminiPart[] = [];
      if (typeof msg.content === 'string' && msg.content.length > 0) {
        parts.push({ text: msg.content });
      } else if (Array.isArray(msg.content)) {
        for (const p of msg.content) {
          if (p.type === 'text' && p.text.length > 0) parts.push({ text: p.text });
        }
      }
      if (msg.tool_calls) {
        for (const tc of msg.tool_calls) {
          toolNameByCallId.set(tc.id, tc.function.name);
          const thoughtSignature =
            extractPassedThoughtSignature(tc) ??
            readCachedThoughtSignature(options.userId, tc.id) ??
            GEMINI_THOUGHT_SIGNATURE_BYPASS_SENTINEL;
          parts.push({
            functionCall: {
              name: tc.function.name,
              args: safeJsonParseObject(tc.function.arguments),
            },
            thoughtSignature,
          });
        }
      }
      pushGeminiContent(contents, 'model', parts);
      continue;
    }

    if (msg.role === 'tool') {
      const name =
        msg.name || (msg.tool_call_id ? toolNameByCallId.get(msg.tool_call_id) : undefined) || 'tool';
      const contentText = extractMessageText(msg);
      const functionResponsePart: GeminiPart = {
        functionResponse: {
          name,
          response: safeJsonParseObject(contentText),
        },
      };
      pushGeminiContent(contents, 'user', [functionResponsePart]);
      continue;
    }

    // user message
    const parts: GeminiPart[] = [];
    if (typeof msg.content === 'string') {
      if (msg.content.length > 0) {
        parts.push({ text: msg.content });
      }
    } else if (Array.isArray(msg.content)) {
      for (const p of msg.content) {
        if (p.type === 'text') {
          if (p.text.length > 0) {
            parts.push({ text: p.text });
          }
        } else if (p.type === 'image_url') {
          const inline = parseDataUrl(p.image_url.url);
          if (inline) {
            parts.push({ inlineData: inline });
          } else {
            const safeUri = assertSafeHttpsMediaUrl(p.image_url.url);
            parts.push({
              fileData: {
                mimeType: inferImageMimeType(safeUri),
                fileUri: safeUri,
              },
            });
          }
        } else if (p.type === 'input_audio') {
          parts.push({
            inlineData: {
              mimeType: audioFormatToMimeType(p.input_audio.format),
              data: p.input_audio.data,
            },
          });
        } else if (p.type === 'video_url') {
          const inline = parseDataUrl(p.video_url.url);
          if (inline) {
            parts.push({ inlineData: inline });
          } else {
            const safeUri = assertSafeHttpsMediaUrl(p.video_url.url);
            parts.push({
              fileData: {
                mimeType: inferVideoMimeType(safeUri),
                fileUri: safeUri,
              },
            });
          }
        }
      }
    }
    pushGeminiContent(contents, 'user', parts);
  }

  const payload: Record<string, unknown> = { contents };

  // Gemma models reject `systemInstruction`: fold systemParts into the first user turn instead.
  if (isGemmaModel && systemParts.length > 0) {
    if (contents.length === 0) {
      contents.push({ role: 'user', parts: [...systemParts] });
    } else if (contents[0]!.role === 'user') {
      contents[0]!.parts.unshift(...systemParts);
    } else {
      contents.unshift({ role: 'user', parts: [...systemParts] });
    }
  } else if (systemParts.length > 0) {
    payload.systemInstruction = { parts: systemParts };
  }

  // Ensure `contents` is non-empty and starts with `role: 'user'`
  if (contents.length === 0) {
    contents.push({ role: 'user', parts: [{ text: 'Continue.' }] });
  } else if (contents[0]!.role !== 'user') {
    contents.unshift({ role: 'user', parts: [{ text: 'Continue.' }] });
  }

  const generationConfig: Record<string, unknown> = {};
  if (request.temperature !== undefined) generationConfig.temperature = request.temperature;
  if (request.top_p !== undefined) generationConfig.topP = request.top_p;
  if (request.max_tokens !== undefined) {
    let effectiveMaxOutputTokens = request.max_tokens;
    if (
      typeof options.maxOutputTokens === 'number' &&
      Number.isFinite(options.maxOutputTokens) &&
      options.maxOutputTokens > 0
    ) {
      effectiveMaxOutputTokens = Math.min(
        effectiveMaxOutputTokens,
        Math.floor(options.maxOutputTokens),
      );
    }
    if (Number.isFinite(effectiveMaxOutputTokens) && effectiveMaxOutputTokens > 0) {
      generationConfig.maxOutputTokens = Math.floor(effectiveMaxOutputTokens);
    }
  }
  if (request.stop !== undefined) {
    generationConfig.stopSequences = Array.isArray(request.stop) ? request.stop : [request.stop];
  }
  if (request.reasoning_effort !== undefined && !isGemmaModel) {
    let budget =
      request.reasoning_effort === 'high'
        ? 8192
        : request.reasoning_effort === 'medium'
          ? 4096
          : 1024;
    const maxOut =
      typeof generationConfig.maxOutputTokens === 'number'
        ? generationConfig.maxOutputTokens
        : undefined;
    if (maxOut !== undefined) {
      if (maxOut <= 256) {
        budget = 0;
      } else if (budget >= maxOut) {
        budget = Math.max(128, Math.min(maxOut - 128, Math.floor(maxOut * 0.5)));
      }
    }
    if (budget > 0) {
      generationConfig.thinkingConfig = { thinkingBudget: budget, includeThoughts: true };
    }
  }

  // Response format parity (`json_object` & `json_schema`)
  if (request.response_format && typeof request.response_format === 'object') {
    const rf = request.response_format as {
      type?: unknown;
      json_schema?: { schema?: unknown };
    };
    if (rf.type === 'json_object') {
      generationConfig.responseMimeType = 'application/json';
    } else if (rf.type === 'json_schema') {
      generationConfig.responseMimeType = 'application/json';
      if (rf.json_schema?.schema && typeof rf.json_schema.schema === 'object') {
        const normalizedResponseSchema = normalizeGeminiSchema(rf.json_schema.schema);
        if (!isEmptyGeminiObjectSchema(normalizedResponseSchema)) {
          generationConfig.responseSchema = normalizedResponseSchema;
        }
      }
    }
  }

  if (Object.keys(generationConfig).length > 0) {
    payload.generationConfig = generationConfig;
  }

  if (
    typeof request.prompt_cache_key === 'string' &&
    request.prompt_cache_key.trim().startsWith('cachedContents/')
  ) {
    payload.cachedContent = request.prompt_cache_key.trim();
  }

  if (request.tools && request.tools.length > 0) {
    const functionTools = request.tools.filter(isNormalizedFunctionTool);
    if (functionTools.length > 0) {
      payload.tools = [
        {
          functionDeclarations: functionTools.map((t) => {
            const decl: Record<string, unknown> = {
              name: t.function.name,
            };
            if (t.function.description) {
              decl.description = t.function.description;
            }
            if (t.function.parameters && typeof t.function.parameters === 'object') {
              const normalizedParams = normalizeGeminiSchema(t.function.parameters);
              if (!isEmptyGeminiObjectSchema(normalizedParams)) {
                decl.parameters = normalizedParams;
              }
            }
            return decl;
          }),
        },
      ];

      const toolConfig = mapToolChoiceToGeminiToolConfig(request.tool_choice);
      if (toolConfig) {
        payload.toolConfig = toolConfig;
      }
    }
  }

  return payload;
}

function extractMessageText(msg: NormalizedMessage): string {
  if (typeof msg.content === 'string') return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content
      .filter((p): p is { readonly type: 'text'; readonly text: string } => p.type === 'text')
      .map((p) => p.text)
      .join('\n');
  }
  return '';
}

interface GeminiErrorDetail {
  readonly '@type'?: string;
  readonly reason?: string;
  readonly retryDelay?: unknown;
  readonly [key: string]: unknown;
}

interface GeminiErrorBody {
  readonly code?: number;
  readonly message?: string;
  readonly status?: string;
  readonly details?: readonly GeminiErrorDetail[];
}

interface GeminiResponsePayload {
  readonly modelVersion?: string;
  readonly error?: GeminiErrorBody;
  readonly promptFeedback?: {
    readonly blockReason?: string;
    readonly blockReasonMessage?: string;
  };
  readonly candidates?: ReadonlyArray<{
    readonly content?: {
      readonly parts?: readonly GeminiPart[];
    };
    readonly finishReason?: string;
  }>;
  readonly usageMetadata?: {
    readonly promptTokenCount?: number;
    readonly candidatesTokenCount?: number;
    readonly thoughtsTokenCount?: number;
    readonly totalTokenCount?: number;
    readonly cachedContentTokenCount?: number;
  };
}

function hasPromptBlock(payload: GeminiResponsePayload): boolean {
  const block = payload.promptFeedback?.blockReason;
  return typeof block === 'string' && block.length > 0 && block !== 'BLOCK_REASON_UNSPECIFIED';
}

function validateGeminiCandidate(raw: GeminiResponsePayload, streaming: boolean): boolean {
  if (raw.candidates !== undefined && !Array.isArray(raw.candidates)) return false;
  const candidate = raw.candidates?.[0];
  if (candidate === undefined) {
    // Metadata can arrive separately, including before the first text delta.
    return hasPromptBlock(raw) || (streaming && Boolean(raw.usageMetadata || raw.modelVersion));
  }
  if (!isPlainRecord(candidate) || (candidate.content != null && !isPlainRecord(candidate.content))) return false;
  const reason = candidate.finishReason;
  if (reason != null && typeof reason !== 'string') return false;
  if (reason && ['MALFORMED_FUNCTION_CALL', 'UNEXPECTED_TOOL_CALL', 'TOO_MANY_TOOL_CALLS',
    'MISSING_THOUGHT_SIGNATURE', 'MALFORMED_RESPONSE'].includes(reason)) return false;
  const parts = isPlainRecord(candidate.content) ? candidate.content.parts : undefined;
  if (parts !== undefined && !Array.isArray(parts)) return false;
  let hasOutput = false;
  for (const part of parts ?? []) {
    if (!isPlainRecord(part) || (part.text != null && typeof part.text !== 'string')) return false;
    const call = part.functionCall;
    if (call != null && (!isPlainRecord(call) || typeof call.name !== 'string' || !call.name.trim()
        || (call.args != null && !isPlainRecord(call.args)))) return false;
    if (part.text || call) hasOutput = true;
  }
  return streaming || hasOutput || mapGeminiFinishReason(reason ?? undefined, false, raw.promptFeedback?.blockReason) !== 'stop';
}

function mapGeminiFinishReason(
  reason: string | undefined,
  hasToolCalls: boolean,
  promptBlockReason?: string,
): string {
  switch (reason) {
    case 'MAX_TOKENS':
      return 'length';
    case 'LANGUAGE':
    case 'SAFETY':
    case 'RECITATION':
    case 'PROHIBITED_CONTENT':
    case 'BLOCKLIST':
    case 'SPII':
    case 'IMAGE_SAFETY':
    case 'IMAGE_PROHIBITED_CONTENT':
    case 'IMAGE_RECITATION':
      return 'content_filter';
    default:
      if (promptBlockReason && promptBlockReason !== 'BLOCK_REASON_UNSPECIFIED') {
        return 'content_filter';
      }
      return hasToolCalls ? 'tool_calls' : 'stop';
  }
}

function computeGeminiUsage(usage: GeminiResponsePayload['usageMetadata']): {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  prompt_tokens_details?: { cached_tokens: number };
} {
  const count = (value: unknown) =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
  const promptTokens = count(usage?.promptTokenCount);
  const completionTokens = count(count(usage?.candidatesTokenCount) + count(usage?.thoughtsTokenCount));
  const cachedTokens = count(usage?.cachedContentTokenCount);
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: count(usage?.totalTokenCount) || count(promptTokens + completionTokens),
    ...(cachedTokens > 0 ? { prompt_tokens_details: { cached_tokens: cachedTokens } } : {}),
  };
}

function parseGoogleRetryDelaySeconds(details: unknown): number | null {
  if (!Array.isArray(details)) return null;
  for (const item of details) {
    if (!item || typeof item !== 'object') continue;
    const retryDelay = (item as { retryDelay?: unknown }).retryDelay;
    if (typeof retryDelay === 'string') {
      const trimmed = retryDelay.trim();
      const secMatch = /^(\d+(?:\.\d+)?)s$/i.exec(trimmed);
      if (secMatch?.[1]) {
        const secs = Number.parseFloat(secMatch[1]);
        if (Number.isFinite(secs) && secs > 0) {
          return Math.max(1, Math.ceil(secs));
        }
      }
      const msMatch = /^(\d+(?:\.\d+)?)ms$/i.exec(trimmed);
      if (msMatch?.[1]) {
        const ms = Number.parseFloat(msMatch[1]);
        if (Number.isFinite(ms) && ms > 0) {
          return Math.max(1, Math.ceil(ms / 1000));
        }
      }
    } else if (retryDelay && typeof retryDelay === 'object') {
      const obj = retryDelay as { seconds?: unknown; nanos?: unknown };
      const secs =
        typeof obj.seconds === 'number'
          ? obj.seconds
          : typeof obj.seconds === 'string'
            ? Number.parseFloat(obj.seconds)
            : 0;
      const nanos = typeof obj.nanos === 'number' ? obj.nanos : 0;
      const total = secs + nanos / 1_000_000_000;
      if (Number.isFinite(total) && total > 0) {
        return Math.max(1, Math.ceil(total));
      }
    }
  }
  return null;
}

function isGoogleApiKeyInvalidError(errObj: GeminiErrorBody | undefined, message: string): boolean {
  if (/API_KEY_INVALID|API_KEY_EXPIRED|API\s+key\s+not\s+valid|invalid\s+API\s+key/i.test(message)) {
    return true;
  }
  if (Array.isArray(errObj?.details)) {
    for (const detail of errObj.details) {
      if (detail?.reason === 'API_KEY_INVALID' || detail?.reason === 'API_KEY_EXPIRED') {
        return true;
      }
    }
  }
  return false;
}

function unwrapGoogleErrorPayload(rawBody: string): GeminiErrorBody | undefined {
  const tryParse = (text: string): GeminiErrorBody | undefined => {
    try {
      const parsed = JSON.parse(text) as unknown;
      const first = Array.isArray(parsed) ? parsed[0] : parsed;
      if (first && typeof first === 'object' && 'error' in first) {
        const err = (first as { error?: unknown }).error;
        if (err && typeof err === 'object') {
          return err as GeminiErrorBody;
        }
      }
    } catch {
      // fall through
    }
    return undefined;
  };

  const direct = tryParse(rawBody);
  if (direct) return direct;

  // Handle SSE-wrapped error payloads (`data: {"error": ...}`)
  for (const line of rawBody.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    const sseErr = tryParse(payload);
    if (sseErr) return sseErr;
  }

  return undefined;
}

function geminiToOpenAiCompletion(
  raw: GeminiResponsePayload,
  servedModelId: string,
  nowSec: number,
  userId?: string,
): OpenAiChatCompletion {
  const candidate = raw.candidates?.[0];
  const parts = candidate?.content?.parts ?? [];
  let text = '';
  let reasoning = '';
  const toolCalls: GeminiToolCallWithExtra[] = [];
  let pendingThoughtSignature: string | undefined;

  for (const part of parts) {
    const partSig =
      typeof part.thoughtSignature === 'string' && part.thoughtSignature.trim().length > 0
        ? part.thoughtSignature.trim()
        : undefined;
    if (partSig && !part.functionCall) {
      pendingThoughtSignature = partSig;
    }

    if (part.thought && typeof part.text === 'string') {
      reasoning += part.text;
    } else if (typeof part.text === 'string') {
      text += part.text;
    }
    if (part.functionCall) {
      const callId = generateGeminiToolCallId();
      const effectiveSig = partSig ?? pendingThoughtSignature;
      pendingThoughtSignature = undefined;
      if (effectiveSig) {
        cacheThoughtSignature(userId, callId, effectiveSig);
      }
      toolCalls.push({
        id: callId,
        type: 'function',
        function: {
          name: part.functionCall.name,
          arguments: JSON.stringify(part.functionCall.args ?? {}),
        },
        ...(effectiveSig
          ? { extra_content: { google: { thought_signature: effectiveSig } } }
          : {}),
      });
    }
  }

  const usage = computeGeminiUsage(raw.usageMetadata);

  return {
    id: `chatcmpl_gem_${nowSec}`,
    object: 'chat.completion',
    created: nowSec,
    model: servedModelId,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: text.length > 0 ? text : toolCalls.length > 0 ? null : '',
          ...(reasoning.length > 0 ? { reasoning_content: reasoning } : {}),
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
        },
        finish_reason: mapGeminiFinishReason(
          candidate?.finishReason,
          toolCalls.length > 0,
          raw.promptFeedback?.blockReason,
        ),
      },
    ],
    usage,
  };
}

function geminiSseToOpenAiSseStream(
  source: ReadableStream<Uint8Array>,
  servedModelId: string,
  nowSec: number,
  apiKey?: string,
  userId?: string,
): {
  readonly readable: ReadableStream<Uint8Array>;
  readonly rawModelPromise: Promise<string | null>;
} {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const chunkId = `chatcmpl_gem_${nowSec}`;
  const splitter = new IncrementalSseFrameSplitter('normalize', MAX_UPSTREAM_SSE_FRAME_CHARS);
  let ended = false;
  let sawFinish = false;
  let toolCounter = 0;
  let emittedFirstChunk = false;
  let pendingThoughtSignature: string | undefined;
  let capturedModelVersion: string | null = null;
  let resolveRawModel!: (model: string | null) => void;
  let rawModelSettled = false;
  const rawModelPromise = new Promise<string | null>((resolve) => {
    resolveRawModel = resolve;
  });

  const settleRawModel = (): void => {
    if (!rawModelSettled) {
      rawModelSettled = true;
      resolveRawModel(capturedModelVersion);
    }
  };

  let sawToolCalls = false;

  type Controller = TransformStreamDefaultController<Uint8Array>;
  const stop = (controller: Controller, frame: string): void => {
    ended = true;
    settleRawModel();
    controller.enqueue(encoder.encode(frame));
    controller.terminate();
  };

  const invalid = (controller: Controller) => stop(controller,
    'event: error\ndata: {"error":{"type":"upstream_error","code":"invalid_upstream_json","status":502,"message":"Invalid Google Gemini stream reply."}}\n\n',
  );

  const processPayload = (rawParsed: unknown, controller: Controller): void => {
    try {
      if (!isPlainRecord(rawParsed)) return invalid(controller);
      const parsed = rawParsed as GeminiResponsePayload;

      // Surface mid-stream Google error frames cleanly instead of swallowing them
      if (parsed.error && typeof parsed.error === 'object') {
        const errMessage = scrubSecretFromText(
          typeof parsed.error.message === 'string' && parsed.error.message.trim().length > 0
            ? parsed.error.message.trim()
            : 'Google Gemini upstream stream error',
          apiKey,
        );
        const errCode =
          typeof parsed.error.status === 'string' && parsed.error.status.trim().length > 0
            ? parsed.error.status.trim().toLowerCase()
            : 'upstream_stream_error';
        const errFrame = {
          error: {
            type: 'upstream_error',
            code: errCode,
            message: errMessage,
            ...(typeof parsed.error.code === 'number' ? { status: parsed.error.code } : {}),
          },
        };
        return stop(controller, `event: error\ndata: ${JSON.stringify(errFrame)}\n\n`);
      }
      if (!validateGeminiCandidate(parsed, true)) return invalid(controller);

      if (
        capturedModelVersion === null &&
        typeof parsed.modelVersion === 'string' &&
        parsed.modelVersion.trim().length > 0
      ) {
        capturedModelVersion = parsed.modelVersion.trim();
        settleRawModel();
      }

      const candidate = parsed.candidates?.[0];
      const parts = candidate?.content?.parts ?? [];
      let text = '';
      let reasoning = '';
      const toolCalls: Array<Record<string, unknown>> = [];

      for (const part of parts) {
        const partSig =
          typeof part.thoughtSignature === 'string' && part.thoughtSignature.trim().length > 0
            ? part.thoughtSignature.trim()
            : undefined;
        if (partSig && !part.functionCall) {
          pendingThoughtSignature = partSig;
        }

        if (part.thought && typeof part.text === 'string') {
          reasoning += part.text;
        } else if (typeof part.text === 'string') {
          text += part.text;
        }
        if (part.functionCall) {
          sawToolCalls = true;
          const idx = toolCounter++;
          const callId = generateGeminiToolCallId();
          const effectiveSig = partSig ?? pendingThoughtSignature;
          pendingThoughtSignature = undefined;
          if (effectiveSig) {
            cacheThoughtSignature(userId, callId, effectiveSig);
          }
          toolCalls.push({
            index: idx,
            id: callId,
            type: 'function',
            function: {
              name: part.functionCall.name,
              arguments: JSON.stringify(part.functionCall.args ?? {}),
            },
            ...(effectiveSig
              ? { extra_content: { google: { thought_signature: effectiveSig } } }
              : {}),
          });
        }
      }

      const finishReason = candidate?.finishReason && candidate.finishReason !== 'FINISH_REASON_UNSPECIFIED'
        ? mapGeminiFinishReason(candidate.finishReason, sawToolCalls, parsed.promptFeedback?.blockReason)
        : hasPromptBlock(parsed) ? 'content_filter' : null;
      if (finishReason) sawFinish = true;

      const delta: Record<string, unknown> = {};
      if (!emittedFirstChunk) {
        delta.role = 'assistant';
      }
      if (text) delta.content = text;
      if (reasoning) delta.reasoning_content = reasoning;
      if (toolCalls.length > 0) delta.tool_calls = toolCalls;

      // Avoid emitting a completely empty no-op chunk when there is no content, finish reason, or usage
      if (
        !text &&
        !reasoning &&
        toolCalls.length === 0 &&
        finishReason === null &&
        !parsed.usageMetadata
      ) {
        return;
      }

      emittedFirstChunk = true;

      const openAiChunk: Record<string, unknown> = {
        id: chunkId,
        object: 'chat.completion.chunk',
        created: nowSec,
        model: capturedModelVersion ?? servedModelId,
        choices: [
          {
            index: 0,
            delta,
            finish_reason: finishReason,
          },
        ],
      };

      if (parsed.usageMetadata) {
        openAiChunk.usage = computeGeminiUsage(parsed.usageMetadata);
      }

      controller.enqueue(encoder.encode(`data: ${JSON.stringify(openAiChunk)}\n\n`));
    } catch {
      invalid(controller);
    }
  };

  function processFrame(frame: string, controller: Controller) {
    for (const { data, payload } of openAiEvents(frame)) {
      if (ended) return;
      if (!data && !payload) continue;
      if (data === '[DONE]') return stop(controller, 'data: [DONE]\n\n');
      if (payload) processPayload(payload, controller);
      else {
        // A transport batch can carry several deltas and a final usage event.
        let raw: unknown;
        try { raw = JSON.parse(data); } catch { return invalid(controller); }
        if (!Array.isArray(raw) || !raw.length) return invalid(controller);
        for (const item of raw) {
          processPayload(item, controller);
          if (ended) return;
        }
      }
    }
  }

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    cancel: settleRawModel,
    transform(chunk, controller) {
      for (const { frame } of splitter.push(decoder.decode(chunk, { stream: true }))) {
        processFrame(frame, controller);
        if (ended) return;
      }
    },
    flush(controller) {
      const tail = splitter.flush() + decoder.decode();
      if (tail.trim()) processFrame(tail, controller);
      if (ended) return;
      settleRawModel();
      // Without a finish reason, leave EOF visible to the protocol translator.
      if (sawFinish) controller.enqueue(encoder.encode('data: [DONE]\n\n'));
    },
  });

  return {
    readable: source.pipeThrough(transform),
    rawModelPromise,
  };
}

export interface InvokeGoogleGeminiOptions {
  readonly upstreamModelId: string;
  readonly servedModelId: string;
  readonly request: NormalizedChatRequest;
  readonly apiKey: string;
  readonly userId?: string;
  readonly maxOutputTokens?: number;
  readonly baseUrlOverride?: string;
  readonly ttfbTimeoutMs?: number;
  readonly deadlineAtMs?: number;
  readonly signal?: AbortSignal;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
  readonly now?: () => number;
}

export async function invokeGoogleGemini(
  options: InvokeGoogleGeminiOptions,
): Promise<UpstreamInvocationResult> {
  if (!options.apiKey || !options.apiKey.trim()) {
    throw new UpstreamHttpError({
      status: 401,
      message: 'Google AI Studio route requires a user BYOK API key via X-Provider-Key',
      provider: 'google-ai-studio',
      code: 'missing_google_api_key',
    });
  }

  const url = buildGoogleGeminiUrl({
    baseUrl: options.baseUrlOverride,
    upstreamModelId: options.upstreamModelId,
    stream: options.request.stream,
  });

  // Final fail-closed assertion immediately prior to fetch()
  assertNoGoogleKeyInUrl(url);
  const upstreamOrigin = new URL(url).origin;

  const geminiBody = toGeminiPayload(options.request, {
    upstreamModelId: options.upstreamModelId,
    ...(options.maxOutputTokens !== undefined ? { maxOutputTokens: options.maxOutputTokens } : {}),
    ...(options.userId ? { userId: options.userId } : {}),
  });

  if (options.signal?.aborted) {
    throw new ClientAbortedError();
  }

  const ttfbTimeoutMs =
    options.ttfbTimeoutMs ??
    (options.request.reasoning_effort
      ? REASONING_GEMINI_TTFB_TIMEOUT_MS
      : DEFAULT_GEMINI_TTFB_TIMEOUT_MS);
  const requestStartedAtMs = options.now ? options.now() : Date.now();
  const effectiveTimeoutMs =
    options.deadlineAtMs !== undefined
      ? Math.min(ttfbTimeoutMs, options.deadlineAtMs - requestStartedAtMs)
      : ttfbTimeoutMs;
  if (effectiveTimeoutMs <= 0) {
    throw new UpstreamHttpError({
      status: 504,
      message: 'Google Gemini interactive deadline exceeded',
      provider: 'google-ai-studio',
      retryAfterSeconds: 15,
      code: 'upstream_ttfb_timeout',
    });
  }
  const abortController = new AbortController();
  let timedOut = false;
  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    abortController.abort(new Error(`Google Gemini TTFB timeout after ${effectiveTimeoutMs}ms`));
  }, effectiveTimeoutMs);
  const combinedSignal = options.signal
    ? AbortSignal.any([abortController.signal, options.signal])
    : abortController.signal;

  let response: Response;
  try {
    response = await fetchUpstreamHeaders(options.fetchImpl, url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': options.apiKey.trim(),
      },
      body: JSON.stringify(geminiBody),
      redirect: 'manual',
      signal: combinedSignal,
    });
    if (response.status >= 300 && response.status < 400) {
      void response.body?.cancel().catch(() => {});
      throw new UpstreamHttpError({
        status: 502,
        message: `Google Gemini redirect blocked (HTTP ${response.status})`,
        provider: 'google-ai-studio',
        retryAfterSeconds: 15,
        code: 'upstream_redirect_blocked',
      });
    }
  } catch (err) {
    clearTimeout(timeoutHandle);
    if (err instanceof UpstreamHttpError) {
      throw err;
    }
    if (options.signal?.aborted) {
      throw new ClientAbortedError();
    }
    if (timedOut || abortController.signal.aborted) {
      throw new UpstreamHttpError({
        status: 503,
        message: `Google Gemini TTFB timeout after ${ttfbTimeoutMs}ms`,
        provider: 'google-ai-studio',
        retryAfterSeconds: 30,
        code: 'upstream_ttfb_timeout',
      });
    }
    throw new UpstreamHttpError({
      status: 503,
      message:
        err instanceof Error
          ? `Google Gemini network error: ${scrubSecretFromText(err.message, options.apiKey)}`
          : 'Google Gemini network error',
      provider: 'google-ai-studio',
      code: 'upstream_network_error',
      retryAfterSeconds: 15,
    });
  } finally {
    // Clear headers/TTFB timeout immediately once response headers arrive so long SSE streams never abort!
    clearTimeout(timeoutHandle);
  }

  const rateLimitObservedAtMs = options.now ? options.now() : options.nowMs;
  const upstreamRequestId = extractUpstreamRequestId(response.headers);
  const rateLimitHints = parseRateLimitHeaders(response.headers, rateLimitObservedAtMs);

  if (!response.ok) {
    const headerRetryAfter =
      rateLimitHints.retryAfterSeconds ??
      rateLimitHints.resetRequestsSeconds ??
      rateLimitHints.resetTokensSeconds ??
      parseRetryAfterSeconds(response.headers.get('retry-after'));
    let bodyRetryAfter: number | null = null;
    let message = `Google Gemini returned HTTP ${response.status}`;
    let errObj: GeminiErrorBody | undefined;
    try {
      const bodyText = await readResponseTextWithCap(
        response,
        MAX_UPSTREAM_ERROR_BODY_BYTES,
        'google-ai-studio',
        { timeoutMs: withinUpstreamDeadline(ERROR_BODY_READ_TIMEOUT_MS, options), signal: options.signal },
      );
      if (bodyText) {
        // Parse raw JSON FIRST so numeric/null identifier fields keep valid JSON syntax.
        const rawErrObj = unwrapGoogleErrorPayload(bodyText);
        if (rawErrObj) {
          errObj = redactUpstreamAccountFieldsInJson(rawErrObj) as GeminiErrorBody;
          if (errObj?.message) {
            message = errObj.message;
          }
          bodyRetryAfter = parseGoogleRetryDelaySeconds(rawErrObj.details);
        }
      }
    } catch (err) {
      if (err instanceof ClientAbortedError) {
        throw err;
      }
      // ignore body read error/timeout on failed response so original HTTP status surfaces
    }
    message = scrubSecretFromText(message, options.apiKey);

    const isInvalidApiKey =
      response.status === 400 && isGoogleApiKeyInvalidError(errObj, message);
    const mappedStatus = isInvalidApiKey
      ? 401
      : response.status === 429
        ? 429
        : response.status === 502
          ? 502
          : response.status >= 500
            ? 503
            : response.status;

    throw new UpstreamHttpError({
      status: mappedStatus,
      message,
      provider: 'google-ai-studio',
      retryAfterSeconds:
        headerRetryAfter ?? bodyRetryAfter ?? (mappedStatus === 429 ? 30 : 15),
      ...(isInvalidApiKey ? { code: 'invalid_google_api_key' } : {}),
      rateLimitHints,
      observedAtMs: rateLimitObservedAtMs,
    });
  }

  if (response.status === 202) {
    void response.body?.cancel().catch(() => {});
    throw new UpstreamHttpError({
      status: 502,
      code: 'upstream_job_pending',
      message: 'Upstream accepted an asynchronous job without a completion',
      provider: 'google-ai-studio',
      retryAfterSeconds: 15,
    });
  }

  const nowSec = Math.floor(options.nowMs / 1000);

  // The streaming endpoint can return a JSON error under HTTP 200. Apply
  // the same classification as a non-streaming response with error limits.
  const jsonForStream = options.request.stream && isJsonResponse(response);
  if (options.request.stream && !jsonForStream) {
    if (!response.body) {
      throw new UpstreamHttpError({
        status: 502,
        message: 'Google Gemini returned empty stream body',
        provider: 'google-ai-studio',
        rateLimitHints,
        observedAtMs: rateLimitObservedAtMs,
      });
    }
    const { readable, rawModelPromise } = geminiSseToOpenAiSseStream(
      response.body,
      options.servedModelId,
      nowSec,
      options.apiKey,
      options.userId,
    );
    const elapsedHeaderMs = (options.now ?? Date.now)() - requestStartedAtMs;
    const peekFloorMs = Math.min(1_000, Math.max(1, Math.floor(ttfbTimeoutMs / 4)));
    const remainingTtfbTimeoutMs = Math.max(peekFloorMs, ttfbTimeoutMs - elapsedHeaderMs);
    const peekedReadable = await peekFirstSseEvent({
      stream: readable,
      provider: 'google-ai-studio',
      scrubSecrets: (text) => scrubSecretFromText(text, options.apiKey),
      timeoutMs: withinUpstreamDeadline(remainingTtfbTimeoutMs, options),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    return {
      stream: true,
      body: peekedReadable,
      upstreamRequestId,
      upstreamOrigin,
      upstreamModelRequested: options.upstreamModelId,
      rawModelPromise,
      rateLimitHints,
      rateLimitObservedAtMs,
      attemptStartedAtMs: requestStartedAtMs,
    };
  }

  let json: GeminiResponsePayload;
  try {
    const rawText = await readResponseTextWithCap(
      response,
      jsonForStream ? MAX_UPSTREAM_ERROR_BODY_BYTES : MAX_UPSTREAM_RESPONSE_BYTES,
      'google-ai-studio',
      {
        timeoutMs: withinUpstreamDeadline(jsonForStream
          ? ERROR_BODY_READ_TIMEOUT_MS
          : Math.max(DEFAULT_UPSTREAM_BODY_READ_TIMEOUT_MS, ttfbTimeoutMs), options),
        signal: options.signal,
      },
    );
    const parsed = JSON.parse(rawText) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Expected JSON object from Google Gemini');
    }
    json = parsed as GeminiResponsePayload;
  } catch (err) {
    if (err instanceof UpstreamHttpError || err instanceof ClientAbortedError) {
      throw err;
    }
    throw new UpstreamHttpError({
      status: 502,
      message:
        err instanceof Error
          ? `Google Gemini returned invalid JSON: ${scrubSecretFromText(err.message, options.apiKey)}`
          : 'Google Gemini returned invalid JSON',
      provider: 'google-ai-studio',
      retryAfterSeconds: 15,
      code: 'invalid_upstream_json',
      rateLimitHints,
      observedAtMs: rateLimitObservedAtMs,
    });
  }

  if (json.error && typeof json.error === 'object') {
    const errMessage = scrubSecretFromText(
      typeof json.error.message === 'string' && json.error.message.trim().length > 0
        ? json.error.message.trim()
        : 'Google Gemini returned error in 200 response',
      options.apiKey,
    );
    const bodyRetryAfter = parseGoogleRetryDelaySeconds(json.error.details);
    const rawCode = typeof json.error.code === 'number' ? json.error.code : 502;
    const isInvalidApiKey =
      (rawCode === 400 || rawCode === 401) && isGoogleApiKeyInvalidError(json.error, errMessage);
    const mappedStatus = isInvalidApiKey
      ? 401
      : rawCode === 429
        ? 429
        : rawCode >= 500
          ? 503
          : rawCode >= 400
            ? rawCode
            : 502;
    throw new UpstreamHttpError({
      status: mappedStatus,
      message: errMessage,
      provider: 'google-ai-studio',
      retryAfterSeconds: bodyRetryAfter ?? (mappedStatus === 429 ? 30 : 15),
      ...(isInvalidApiKey ? { code: 'invalid_google_api_key' } : {}),
      rateLimitHints,
      observedAtMs: rateLimitObservedAtMs,
    });
  }

  if (jsonForStream || !validateGeminiCandidate(json, false)) {
    throw new UpstreamHttpError({
      status: 502,
      provider: 'google-ai-studio',
      code: 'invalid_upstream_json',
      message: 'Google Gemini returned a missing or invalid completion candidate.',
      rateLimitHints,
      observedAtMs: rateLimitObservedAtMs,
    });
  }

  const upstreamModelReturned =
    typeof json.modelVersion === 'string' && json.modelVersion.trim().length > 0
      ? json.modelVersion.trim()
      : null;
  const silentSwapDetected = detectSilentModelSwap(
    options.upstreamModelId,
    upstreamModelReturned,
    options.servedModelId,
  );

  return {
    stream: false,
    completion: geminiToOpenAiCompletion(json, options.servedModelId, nowSec, options.userId),
    upstreamRequestId,
    upstreamOrigin,
    upstreamModelRequested: options.upstreamModelId,
    upstreamModelReturned,
    silentSwapDetected,
    rateLimitHints,
    rateLimitObservedAtMs,
    attemptStartedAtMs: requestStartedAtMs,
  };
}
