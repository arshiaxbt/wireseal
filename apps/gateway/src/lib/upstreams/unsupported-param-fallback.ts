// SPDX-License-Identifier: AGPL-3.0-only
import { extractJsonSchemaSpec } from '../json-compat.js';
import {
  applyJsonSchemaInstruction,
  injectSystemInstruction,
  type ChatPayload,
} from './json-schema-fallback.js';
import type { CompatFallback } from './types.js';

export type OptionalStrippableParam =
  | 'reasoning_effort'
  | 'stop'
  | 'response_format'
  | 'seed'
  | 'user'
  | 'top_p'
  | 'temperature'
  | 'prompt_cache_key'
  | 'stream_options'
  | 'parallel_tool_calls';

export const OPTIONAL_STRIPPABLE_PARAMS: ReadonlySet<OptionalStrippableParam> = new Set([
  'reasoning_effort',
  'stop',
  'response_format',
  'seed',
  'user',
  'top_p',
  'temperature',
  'prompt_cache_key',
  'stream_options',
  'parallel_tool_calls',
]);

const JSON_OBJECT_INSTRUCTION =
  'Return only valid JSON. Omit markdown and commentary.';

/** Error thrown when a caller submits `response_format: { type: 'json_schema' }` without a usable schema object. */
export class MalformedJsonSchemaError extends Error {
  constructor(
    message = 'Invalid response_format: type "json_schema" requires a valid json_schema.schema object.',
  ) {
    super(message);
    this.name = 'MalformedJsonSchemaError';
  }
}

export function isJsonSchemaResponseFormat(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return (value as { type?: unknown }).type === 'json_schema';
}

export interface ProactiveStripResult {
  readonly payload: ChatPayload;
  readonly strippedParams: readonly OptionalStrippableParam[];
}

/**
 * Strips known unsupported optional parameters proactively before sending to an upstream model.
 * - `response_format: { type: 'json_schema', ... }` with a valid schema is converted to a system
 *   instruction and annotated with `'json_schema'` in `compatFallbacks` (without marking a retry
 *   as spent!).
 * - Malformed `response_format: { type: 'json_schema' }` throws `MalformedJsonSchemaError` so it
 *   is rejected with HTTP 400 rather than silently dropped to unconstrained text.
 * - `response_format: { type: 'json_object' }` injects a concise JSON-only system instruction.
 */
export function stripProactiveUnsupportedParams(
  payload: ChatPayload,
  unsupportedParams: ReadonlySet<string>,
  compatFallbacks?: CompatFallback[],
): ProactiveStripResult {
  if (unsupportedParams.size === 0) return { payload, strippedParams: [] };
  let next: ChatPayload = payload;
  const strippedParams: OptionalStrippableParam[] = [];
  const clone = (): Record<string, unknown> => {
    if (next === payload) {
      next = { ...payload };
    }
    return next;
  };

  for (const param of OPTIONAL_STRIPPABLE_PARAMS) {
    if (!unsupportedParams.has(param) || next[param] === undefined) continue;
    if (param === 'response_format') {
      if (isJsonSchemaResponseFormat(next.response_format)) {
        const spec = extractJsonSchemaSpec(next.response_format);
        if (!spec) {
          throw new MalformedJsonSchemaError();
        }
        next = applyJsonSchemaInstruction(next, spec.schema, 'omit');
        delete (next as Record<string, unknown>).response_format;
        strippedParams.push(param);
        if (compatFallbacks && !compatFallbacks.includes('json_schema')) {
          compatFallbacks.push('json_schema');
        }
        continue;
      }
      const rfType = (next.response_format as { type?: unknown } | null)?.type;
      if (rfType === 'json_object') {
        next = {
          ...clone(),
          messages: injectSystemInstruction(next.messages, JSON_OBJECT_INSTRUCTION),
        };
      } else {
        clone();
      }
      delete (next as Record<string, unknown>).response_format;
      strippedParams.push(param);
      continue;
    }
    delete clone()[param];
    strippedParams.push(param);
  }

  return { payload: next, strippedParams };
}

/**
 * Derives unsupported optional request parameters from an upstream model's declared
 * OpenRouter/Kilo `supported_parameters` allowlist.
 */
export function deriveUnsupportedParamsFromAllowlist(
  supportedParameters: readonly string[],
): Set<OptionalStrippableParam> {
  const supported = new Set(supportedParameters.map((p) => p.trim().toLowerCase()).filter(Boolean));
  const unsupported = new Set<OptionalStrippableParam>();
  for (const param of OPTIONAL_STRIPPABLE_PARAMS) {
    // OpenAI/Kilo model catalogs do not enumerate `stream_options`, `prompt_cache_key`,
    // or `parallel_tool_calls` in `supported_parameters`, so only gate cataloged fields.
    if (
      param === 'stream_options' ||
      param === 'prompt_cache_key' ||
      param === 'parallel_tool_calls'
    ) {
      continue;
    }
    if (!supported.has(param)) {
      unsupported.add(param);
    }
  }
  return unsupported;
}

const UNSUPPORTED_ERROR_CODES = new Set([
  'unsupported_parameter',
  'unknown_parameter',
  'unrecognized_parameter',
  'extra_forbidden',
]);

const REJECTED_PARAM_BEFORE =
  /\b(?:unsupported|unknown|unrecognized|unexpected|disallowed)(?: (?:request )?(?:argument|param(?:eter)?|field|option)s?(?: supplied)?)?(?:[: ]+|.*?\b(?:for|on)\b[^:]{0,40}[: ]+)$/;
const REJECTED_PARAM_AFTER =
  /^(?: (?:parameter|param|argument|field|option))?[: ]+(?:is |are )?(?:unsupported|not (?:yet |currently )?(?:supported|allowed|available|implemented|permitted|recognized|accepted)|unknown|unrecognized)\b/;
const CONTRASTING_PROSE_BOUNDARY =
  /\b(?:supported|allowed|available|valid|permitted|accepted|expected|instead|please|use|try|note|only|must|should|for example|e\.g\.)\b|[.;\n()]|\s--\s/i;
const PARAM_LIST_HEADER =
  /\b(?:unsupported|unknown|unrecognized|disallowed)(?: request)? (?:argument|param(?:eter)?|field)s?(?: (?:for|on|by) [a-z0-9._/: -]+)?[: ]+([^\n.;]+)/gi;

function isOptionalStrippableParam(name: string): name is OptionalStrippableParam {
  return OPTIONAL_STRIPPABLE_PARAMS.has(name as OptionalStrippableParam);
}

function collectRejectedOptionalParams(
  detail: string,
  parsed: unknown,
  payload: ChatPayload,
): OptionalStrippableParam[] {
  const structuredFound = new Set<OptionalStrippableParam>();
  const addTo = (target: Set<OptionalStrippableParam>, rawName: string): void => {
    const name = rawName.trim().toLowerCase();
    if (!isOptionalStrippableParam(name)) return;
    if (payload[name] === undefined) return;
    // Never silently drop any json_schema response_format (valid OR malformed).
    // Valid schemas go through buildJsonSchemaFallback; malformed ones must surface HTTP 400.
    if (name === 'response_format' && isJsonSchemaResponseFormat(payload.response_format)) {
      return;
    }
    target.add(name);
  };

  const body = parsed as {
    error?: {
      param?: unknown;
      code?: unknown;
      unsupported_parameters?: unknown;
    };
    detail?: Array<{ loc?: unknown; type?: unknown; msg?: unknown }>;
  } | null;

  const code = typeof body?.error?.code === 'string' ? body.error.code.toLowerCase() : '';
  const param = typeof body?.error?.param === 'string' ? body.error.param.trim() : '';
  if (param && UNSUPPORTED_ERROR_CODES.has(code)) {
    addTo(structuredFound, param);
  }

  if (Array.isArray(body?.error?.unsupported_parameters)) {
    for (const item of body.error.unsupported_parameters) {
      if (typeof item === 'string') addTo(structuredFound, item);
    }
  }

  if (Array.isArray(body?.detail)) {
    for (const issue of body.detail) {
      if (!Array.isArray(issue?.loc) || !issue.loc.every((part) => typeof part === 'string')) {
        continue;
      }
      const field = issue.loc.join('.').replace(/^body\./, '');
      const issueMsg = typeof issue.msg === 'string' ? issue.msg.toLowerCase() : '';
      if (
        issue.type === 'extra_forbidden' ||
        /\b(?:unsupported|not supported|not allowed|unknown|unrecognized|extra inputs are not permitted)\b/.test(
          issueMsg,
        )
      ) {
        addTo(structuredFound, field);
      }
    }
  }

  // Prefer structured rejection fields whenever present so explanatory prose cannot cause over-stripping.
  if (structuredFound.size > 0) {
    return [...structuredFound];
  }

  const found = new Set<OptionalStrippableParam>();
  const normalized = detail
    .toLowerCase()
    .replace(/['"`[\]]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\b(?:does not|doesnt|cannot|not able to) (?:currently )?support (?:the )?/g, 'unsupported ');

  // 1. Parse list headers ("unsupported parameters: reasoning_effort, stop"), stopping strictly
  //    before explanatory/contrasting prose (e.g. ", supported parameters: temperature, top_p").
  for (const match of normalized.matchAll(PARAM_LIST_HEADER)) {
    const rawSegment = match[1] ?? '';
    const boundedSegment = rawSegment.split(CONTRASTING_PROSE_BOUNDARY)[0] ?? '';
    for (const token of boundedSegment.split(/[\s,]+/)) {
      if (!token || token === 'and' || token === 'or') continue;
      addTo(found, token);
    }
  }

  if (found.size > 0) {
    return [...found];
  }

  // 2. Check parameter names directly adjacent to explicit unsupported wording, rejecting
  //    any `before` window that crosses contrasting prose (`supported`, `allowed`, `valid`, etc.).
  for (const candidate of OPTIONAL_STRIPPABLE_PARAMS) {
    if (payload[candidate] === undefined) continue;
    const re = new RegExp(`\\b${candidate}\\b`, 'g');
    for (const match of normalized.matchAll(re)) {
      const idx = match.index ?? 0;
      const before = normalized.slice(Math.max(0, idx - 80), idx);
      const after = normalized.slice(idx + candidate.length);
      const beforeSafe = !CONTRASTING_PROSE_BOUNDARY.test(before);
      if ((beforeSafe && REJECTED_PARAM_BEFORE.test(before)) || REJECTED_PARAM_AFTER.test(after)) {
        addTo(found, candidate);
        break;
      }
    }
  }

  return [...found];
}

export interface UnsupportedParamFallbackResult {
  readonly payload: ChatPayload;
  readonly strippedParams: readonly OptionalStrippableParam[];
}

/**
 * Strips explicitly rejected optional parameters on HTTP 400/422 so requests succeed
 * on stricter providers/models without surfacing raw unsupported-parameter errors.
 * Never strips `model`, `messages`, `stream`, `tools`, `tool_choice`, `max_tokens`,
 * invalid parameter values, or `response_format` when `type === 'json_schema'`.
 */
export function buildUnsupportedParamFallback(
  payload: ChatPayload,
  detail: string,
  parsed: unknown,
  alreadyStripped?: ReadonlySet<OptionalStrippableParam>,
): UnsupportedParamFallbackResult | null {
  const rejected = collectRejectedOptionalParams(detail, parsed, payload).filter(
    (param) => !alreadyStripped?.has(param),
  );
  if (rejected.length === 0) return null;

  let nextMessages = payload.messages;
  const next: Record<string, unknown> = { ...payload };
  for (const param of rejected) {
    if (param === 'response_format') {
      const rfType = (next.response_format as { type?: unknown } | null)?.type;
      if (rfType === 'json_object') {
        nextMessages = injectSystemInstruction(nextMessages, JSON_OBJECT_INSTRUCTION);
      }
    }
    delete next[param];
  }
  return { payload: { ...next, messages: nextMessages }, strippedParams: rejected };
}
