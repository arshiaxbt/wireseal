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
  | 'stream_options';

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
]);

const JSON_OBJECT_INSTRUCTION =
  'Return only valid JSON. Omit markdown and commentary.';

/**
 * Strips known unsupported optional parameters proactively before sending to an upstream model.
 * - `response_format: { type: 'json_schema', ... }` is converted to a system instruction so
 *   schema requirements are never silently dropped, recording `'json_schema'` in `compatFallbacks`.
 * - `response_format: { type: 'json_object' }` injects a concise JSON-only system instruction.
 */
export function stripProactiveUnsupportedParams(
  payload: ChatPayload,
  unsupportedParams: ReadonlySet<string>,
  compatFallbacks?: CompatFallback[],
): ChatPayload {
  if (unsupportedParams.size === 0) return payload;
  let next: ChatPayload = payload;
  const clone = (): ChatPayload => {
    if (next === payload) {
      next = { ...payload };
    }
    return next;
  };

  for (const param of OPTIONAL_STRIPPABLE_PARAMS) {
    if (!unsupportedParams.has(param) || next[param] === undefined) continue;
    if (param === 'response_format') {
      const spec = extractJsonSchemaSpec(next.response_format);
      if (spec) {
        next = applyJsonSchemaInstruction(next, spec.schema, 'omit');
        delete next.response_format;
        compatFallbacks?.push('json_schema');
      } else {
        const rfType = (next.response_format as { type?: unknown } | null)?.type;
        if (rfType === 'json_object') {
          next = {
            ...clone(),
            messages: injectSystemInstruction(next.messages, JSON_OBJECT_INSTRUCTION),
          };
        } else {
          clone();
        }
        delete next.response_format;
      }
      continue;
    }
    delete clone()[param];
  }

  return next;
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
    // OpenAI/Kilo model catalogs do not enumerate `stream_options` or `prompt_cache_key`
    // in `supported_parameters`, so only gate the standard cataloged sampling/format fields.
    if (param === 'stream_options' || param === 'prompt_cache_key') continue;
    if (!supported.has(param)) {
      unsupported.add(param);
    }
  }
  return unsupported;
}

const REJECTED_PARAM_BEFORE =
  /\b(?:unsupported|unknown|unrecognized|unexpected|invalid|disallowed)(?: (?:request )?(?:argument|param(?:eter)?|field|option)s?(?: supplied)?)?(?:[: ]+|.*?\b(?:for|on)\b[^:]{0,40}[: ]+)$/;
const REJECTED_PARAM_AFTER =
  /^(?: (?:parameter|param|argument|field|option))?[: ]+(?:is |are )?(?:unsupported|not (?:yet |currently )?(?:supported|allowed|available|implemented|permitted|recognized|accepted)|unknown|unrecognized)\b/;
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
  const found = new Set<OptionalStrippableParam>();
  const addIfEligible = (rawName: string): void => {
    const name = rawName.trim().toLowerCase();
    if (!isOptionalStrippableParam(name)) return;
    if (payload[name] === undefined) return;
    // Never silently drop structured json_schema without prompt injection;
    // buildJsonSchemaFallback runs before this helper.
    if (name === 'response_format' && extractJsonSchemaSpec(payload.response_format)) {
      return;
    }
    found.add(name);
  };

  const body = parsed as {
    error?: {
      param?: unknown;
      code?: unknown;
      unsupported_parameters?: unknown;
      params?: unknown;
    };
    detail?: Array<{ loc?: unknown; type?: unknown; msg?: unknown }>;
  } | null;

  const code = typeof body?.error?.code === 'string' ? body.error.code.toLowerCase() : '';
  const param = typeof body?.error?.param === 'string' ? body.error.param.trim() : '';
  if (
    param &&
    (code === 'unsupported_parameter' ||
      code === 'unknown_parameter' ||
      code === 'invalid_parameter' ||
      code === 'extra_forbidden')
  ) {
    addIfEligible(param);
  }

  for (const list of [body?.error?.unsupported_parameters, body?.error?.params]) {
    if (Array.isArray(list)) {
      for (const item of list) {
        if (typeof item === 'string') addIfEligible(item);
      }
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
        addIfEligible(field);
      }
    }
  }

  const normalized = detail
    .toLowerCase()
    .replace(/['"`\[\]]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\b(?:does not|doesnt|cannot|not able to) (?:currently )?support (?:the )?/g, 'unsupported ');

  // 1. Check list headers like "unsupported parameters: reasoning_effort, stop"
  for (const match of normalized.matchAll(PARAM_LIST_HEADER)) {
    const segment = match[1] ?? '';
    for (const token of segment.split(/[\s,]+/)) {
      addIfEligible(token);
    }
  }

  // 2. Check parameter names directly adjacent to rejection language
  for (const candidate of OPTIONAL_STRIPPABLE_PARAMS) {
    if (payload[candidate] === undefined) continue;
    const re = new RegExp(`\\b${candidate}\\b`, 'g');
    for (const match of normalized.matchAll(re)) {
      const idx = match.index ?? 0;
      const before = normalized.slice(Math.max(0, idx - 80), idx);
      const after = normalized.slice(idx + candidate.length);
      if (REJECTED_PARAM_BEFORE.test(before) || REJECTED_PARAM_AFTER.test(after)) {
        addIfEligible(candidate);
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
 * or `response_format` when `type === 'json_schema'`.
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
