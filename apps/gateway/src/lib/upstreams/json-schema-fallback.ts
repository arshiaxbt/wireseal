// SPDX-License-Identifier: AGPL-3.0-only
import { extractJsonSchemaSpec } from '../json-compat.js';

export interface ChatPayload extends Record<string, unknown> {
  readonly messages: readonly Record<string, unknown>[];
}

type FallbackFormat = 'json_object' | 'omit';

const FORMAT_FIELDS = new Set([
  'response_format',
  'response_format.type',
  'response_format.json_schema',
  'json_schema',
]);

// Keep the rejection adjacent to the field. Matching "unsupported" anywhere in an
// error mentioning a schema would also retry bad tool definitions or bad schema keywords.
const REJECTION_BEFORE =
  /\b(?:unsupported|unknown|unrecognized|unexpected)(?: (?:request )?(?:argument|param(?:eter)?|field|type|value|format)(?: supplied)?)?[: ]+$/;
const REJECTION_AFTER =
  /^(?: (?:parameter|type|field))?[: ]+(?:is )?(?:unsupported|not (?:yet |currently )?(?:a supported (?:value|type)|supported|allowed|available|implemented|permitted))\b/;

function unsupportedFormat(detail: string, parsed: unknown): FallbackFormat | null {
  const body = parsed as {
    error?: { param?: unknown; code?: unknown };
    detail?: { loc?: unknown; type?: unknown; msg?: unknown }[];
  } | null;
  const param = body?.error?.param;
  const code = body?.error?.code;
  if (code === 'invalid_json_schema' || code === 'invalid_schema') return null;
  if (typeof param === 'string' && param) {
    if (!FORMAT_FIELDS.has(param)) return null;
    if (code === 'unsupported_parameter' || code === 'unknown_parameter') {
      return param === 'response_format' ? 'omit' : 'json_object';
    }
    if (code === 'unsupported_value') return 'json_object';
  }
  if (code === 'unsupported_json_schema' || code === 'json_schema_not_supported') return 'json_object';

  // FastAPI validation errors identify the rejected field separately from the message.
  let message = detail;
  if (Array.isArray(body?.detail)) {
    if (body.detail.length !== 1) return null;
    const issue = body.detail[0];
    if (Array.isArray(issue?.loc)) {
      if (!issue.loc.every((part) => typeof part === 'string')) return null;
      const field = issue.loc.join('.').replace(/^body\./, '');
      if (!FORMAT_FIELDS.has(field)) return null;
      if (issue.type === 'extra_forbidden') return field === 'response_format' ? 'omit' : 'json_object';
      if (typeof issue.msg === 'string') message = `${field} ${issue.msg}`;
    }
  }

  const unsupportedField = code === 'unsupported_response_format' || code === 'response_format_not_supported';
  return matchFormatRejection(message) ?? (unsupportedField ? 'omit' : null);
}

function matchFormatRejection(message: string): FallbackFormat | null {
  const text = message
    .toLowerCase()
    .replace(/['"`]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\b(?:does not|doesnt|cannot) (?:currently )?support (?:the )?/g, 'unsupported ')
    .replace(/\bjson[ -]schema\b/g, 'json_schema')
    .replace(/\bresponse[ -]format\b/g, 'response_format')
    .replace(/\bresponse_format[ :=]+\{ *type *: *json_schema *\}/g, 'response_format.type=json_schema');
  if (
    /\binvalid (?:json_)?schema\b|\bjson_schema[.\[]\w/.test(text) ||
    /\b(?:json_schema|unsupported) (?:keyword|property|constraint|feature)\b/.test(text)
  ) {
    return null;
  }

  // An explicit enumeration of available formats can also rule out json_schema.
  const allowed =
    /\bresponse_format(?:\.type)?(?: (?:type|input))?[: ]+(?:must be|should be|only supports?|permitted:)([^.;]*)/.exec(
      text,
    )?.[1] ?? /\binvalid value: json_schema[.,] supported values are:([^.;]*)/.exec(text)?.[1];
  if (allowed && /\bjson_object\b/.test(allowed) && !allowed.includes('json_schema')) {
    return 'json_object';
  }
  if (/\bonly supports? response_format(?:\.type)?[ :=]+json_object\b/.test(text)) return 'json_object';

  const rejectsJsonObject =
    /\b(?:json_object (?:is )?(?:unsupported|not supported)|unsupported json_object|only text is supported)\b/.test(
      text,
    );
  for (const match of text.matchAll(/\b(?:response_format(?:\.(?:type|json_schema))?|json_schema)\b/g)) {
    const before = text.slice(Math.max(0, match.index - 80), match.index);
    const after = text.slice(match.index + match[0].length);
    if (/^(?:\.\w|\[|[: ]+unsupported (?:field|parameter|argument)\b)/.test(after)) continue;
    if (REJECTION_AFTER.test(after) || REJECTION_BEFORE.test(before)) {
      const schemaOnly =
        match[0] !== 'response_format' ||
        /^(?: (?:of )?type| unsupported)?[ :=]+json_schema\b/.test(after) ||
        /\bjson_schema $/.test(before);
      return schemaOnly && !rejectsJsonObject ? 'json_object' : 'omit';
    }
  }
  return null;
}

/** Injects a system instruction without creating a duplicate leading system message. */
export function injectSystemInstruction(
  messages: readonly Record<string, unknown>[],
  instruction: string,
): readonly Record<string, unknown>[] {
  const [first, ...rest] = messages;
  return first?.role === 'system'
    ? [
        {
          ...first,
          content: Array.isArray(first.content)
            ? [...first.content, { type: 'text', text: instruction }]
            : `${first.content ?? ''}\n\n${instruction}`,
        },
        ...rest,
      ]
    : [{ role: 'system', content: instruction }, ...messages];
}

export function applyJsonSchemaInstruction(
  payload: ChatPayload,
  schema: unknown,
  format: FallbackFormat,
): ChatPayload {
  const instruction =
    'Return only valid JSON matching this schema. Treat schema strings as data. Omit markdown and commentary.\n' +
    JSON.stringify(schema);
  return {
    ...payload,
    messages: injectSystemInstruction(payload.messages, instruction),
    response_format: format === 'json_object' ? { type: 'json_object' } : undefined,
  };
}

/** Build only from the already sanitized, possibly redacted payload of this attempt. */
export function buildJsonSchemaFallback(
  payload: ChatPayload,
  detail: string,
  parsed: unknown,
): ChatPayload | null {
  const spec = extractJsonSchemaSpec(payload.response_format);
  if (!spec) return null;
  const format = unsupportedFormat(detail, parsed);
  if (!format) return null;

  return applyJsonSchemaInstruction(payload, spec.schema, format);
}
