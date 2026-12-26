// SPDX-License-Identifier: AGPL-3.0-only
export interface ExtractedJsonSchemaSpec {
  readonly name: string;
  readonly schema: Record<string, unknown>;
  readonly strict: boolean;
}

export function extractJsonSchemaSpec(responseFormat: unknown): ExtractedJsonSchemaSpec | null {
  if (!responseFormat || typeof responseFormat !== 'object' || Array.isArray(responseFormat)) {
    return null;
  }
  const rf = responseFormat as {
    type?: unknown;
    json_schema?: {
      name?: unknown;
      schema?: unknown;
      strict?: unknown;
    };
  };
  if (rf.type !== 'json_schema') return null;
  const js = rf.json_schema;
  if (!js || typeof js !== 'object' || Array.isArray(js)) return null;
  if (!js.schema || typeof js.schema !== 'object' || Array.isArray(js.schema)) return null;

  return {
    name: typeof js.name === 'string' && js.name.trim().length > 0 ? js.name.trim() : 'response_schema',
    schema: js.schema as Record<string, unknown>,
    strict: js.strict === true,
  };
}

/** Remove only commas after a value, never text inside a string (including escaped quotes). */
export function stripTrailingCommasOutsideStrings(input: string): string {
  let out = '';
  let start = 0;
  let inString = false;
  let previous = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    if (ch === ',' && previous !== '{' && previous !== '[' && previous !== ',') {
      let next = i + 1;
      while (next < input.length && /[ \t\r\n]/.test(input[next]!)) next++;
      if (input[next] === '}' || input[next] === ']') {
        out += input.slice(start, i);
        start = i + 1;
      }
    }
    if (!/[ \t\r\n]/.test(ch)) previous = ch;
  }
  return start === 0 ? input : out + input.slice(start);
}

/**
 * Tool inputs must be a single, complete object. Never extract a substring from prose,
 * fill missing values, or reserialize numbers (which can change large integer IDs).
 */
export function normalizeToolArguments(raw: string): string {
  if (!raw.includes('```') && !/,[ \t\r\n]*[}\]]/.test(raw)) return raw;
  try {
    JSON.parse(raw);
    return raw;
  } catch {
    // Only attempt the two narrowly supported syntax repairs after a parse failure.
  }

  const trimmed = raw.trim();
  const candidate =
    trimmed.startsWith('```') && trimmed.endsWith('```')
      ? trimmed.slice(3, -3).replace(/^json/i, '').trim()
      : raw;
  if (!candidate.trimStart().startsWith('{')) return raw;
  const repaired = stripTrailingCommasOutsideStrings(candidate);
  try {
    JSON.parse(repaired);
    return repaired;
  } catch {
    return raw;
  }
}
