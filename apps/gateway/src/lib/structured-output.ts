// SPDX-License-Identifier: AGPL-3.0-only
import {
  JSON_SCHEMA_NATIVE_PROVIDERS,
  type UpstreamProviderId,
} from '@wireseal/shared';
import type { GatewayBindings } from '../env.js';
import { extractJsonSchemaSpec, stripTrailingCommasOutsideStrings } from './json-compat.js';
import { setProviderCooldown } from './quota-do.js';
import {
  buildUpstream429RateLimitHints,
  toProviderRateLimitSnapshot,
  type RateLimitHints,
} from './rate-limit-headers.js';
import type { RouteCandidate } from './router.js';
import {
  dispatchToUpstream,
  extractCachedReadTokens,
  isTokenCount,
  UpstreamHttpError,
  type CompatFallback,
  type NormalizedChatRequest,
  type OpenAiChatCompletion,
  type OpenAiUsage,
} from './upstreams/index.js';

export type StructuredOutputHeaderStatus = 'native' | 'validated' | 'repaired' | 'failed';

export { extractJsonSchemaSpec, type ExtractedJsonSchemaSpec } from './json-compat.js';

/**
 * Extracts raw JSON from markdown fences (```` ```json ... ``` ````) or surrounding prose
 * and repairs trailing commas before parsing.
 */
export function cleanAndParseJson(rawText: string):
  | { readonly ok: true; readonly value: unknown; readonly text: string; readonly modified: boolean }
  | { readonly ok: false; readonly error: string } {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: 'Empty response text; expected JSON.' };
  }

  // Fast path: raw text is already strict JSON
  try {
    return { ok: true, value: JSON.parse(trimmed) as unknown, text: trimmed, modified: false };
  } catch {
    // Fall through to cleaning
  }

  // 1. Strip markdown code fences ```json ... ``` or ``` ... ```
  let candidate = trimmed;
  const fenceMatch = /```(?:json|JSON)?\s*\r?\n?([\s\S]*?)```/.exec(trimmed);
  if (fenceMatch && fenceMatch[1]) {
    candidate = fenceMatch[1].trim();
  }

  // 2. Fix trailing commas and try parsing
  const noTrailing = stripTrailingCommasOutsideStrings(candidate);
  try {
    return { ok: true, value: JSON.parse(noTrailing) as unknown, text: noTrailing, modified: true };
  } catch {
    // 3. Try extracting outermost JSON object or array if wrapped in prose
    const firstObj = candidate.indexOf('{');
    const lastObj = candidate.lastIndexOf('}');
    const firstArr = candidate.indexOf('[');
    const lastArr = candidate.lastIndexOf(']');

    const spans: Array<[number, number]> = [];
    if (firstObj !== -1 && lastObj > firstObj) spans.push([firstObj, lastObj]);
    if (firstArr !== -1 && lastArr > firstArr) spans.push([firstArr, lastArr]);
    spans.sort((a, b) => a[0] - b[0]);

    for (const [start, end] of spans) {
      const slice = stripTrailingCommasOutsideStrings(candidate.slice(start, end + 1));
      try {
        return { ok: true, value: JSON.parse(slice) as unknown, text: slice, modified: true };
      } catch {
        // continue
      }
    }

    return { ok: false, error: 'Response is not valid JSON after stripping fences and trailing commas.' };
  }
}

function deepEqualJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqualJson(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const keysA = Object.keys(a as Record<string, unknown>);
    const keysB = Object.keys(b as Record<string, unknown>);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
      if (
        !Object.prototype.hasOwnProperty.call(b, k) ||
        !deepEqualJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])
      ) {
        return false;
      }
    }
    return true;
  }
  return false;
}

function matchesSchemaType(value: unknown, expectedType: string): boolean {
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
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    default:
      return true;
  }
}

const MAX_SCHEMA_VALIDATION_DEPTH = 32;
const DEFAULT_MAX_VALIDATION_ERRORS = 12;
const MAX_DIAGNOSTIC_VALUE_CHARS = 160;

function formatDiagnosticJson(value: unknown): string {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) return 'undefined';
    return serialized.length > MAX_DIAGNOSTIC_VALUE_CHARS
      ? `${serialized.slice(0, MAX_DIAGNOSTIC_VALUE_CHARS)}...`
      : serialized;
  } catch {
    return '[unserializable]';
  }
}

function validateNode(
  value: unknown,
  schema: Record<string, unknown>,
  path: string,
  errors: string[],
  maxErrors: number,
  depth = 0,
): void {
  if (errors.length >= maxErrors) {
    return;
  }
  if (depth > MAX_SCHEMA_VALIDATION_DEPTH) {
    errors.push(`${path}: maximum JSON schema nesting depth (${MAX_SCHEMA_VALIDATION_DEPTH}) exceeded`);
    return;
  }
  if (value === null && schema.nullable === true) {
    return;
  }

  // `enum` check
  if (Array.isArray(schema.enum)) {
    const matched = schema.enum.some((allowed) => deepEqualJson(value, allowed));
    if (!matched) {
      errors.push(
        `${path}: value ${formatDiagnosticJson(value)} is not in enum ${formatDiagnosticJson(schema.enum)}`,
      );
      if (errors.length >= maxErrors) return;
    }
  }

  // `const` check
  if (Object.prototype.hasOwnProperty.call(schema, 'const')) {
    if (!deepEqualJson(value, schema.const)) {
      errors.push(`${path}: expected const ${formatDiagnosticJson(schema.const)}`);
      if (errors.length >= maxErrors) return;
    }
  }

  // `type` check (string or string[])
  if (typeof schema.type === 'string') {
    if (!matchesSchemaType(value, schema.type)) {
      errors.push(`${path}: expected type "${schema.type}", got ${value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value}`);
      return;
    }
  } else if (Array.isArray(schema.type)) {
    const allowedTypes = schema.type.filter((t): t is string => typeof t === 'string');
    if (allowedTypes.length > 0 && !allowedTypes.some((t) => matchesSchemaType(value, t))) {
      errors.push(`${path}: expected one of types [${allowedTypes.join(', ')}]`);
      return;
    }
  }

  // Object checks (`required`, `properties`, `additionalProperties`)
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    const props =
      schema.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties)
        ? (schema.properties as Record<string, unknown>)
        : undefined;

    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (errors.length >= maxErrors) return;
        if (typeof reqKey === 'string' && !Object.prototype.hasOwnProperty.call(obj, reqKey)) {
          errors.push(`${path}: missing required property "${reqKey}"`);
        }
      }
    }

    if (props) {
      for (const [key, propSchema] of Object.entries(props)) {
        if (errors.length >= maxErrors) return;
        if (
          Object.prototype.hasOwnProperty.call(obj, key) &&
          propSchema &&
          typeof propSchema === 'object' &&
          !Array.isArray(propSchema)
        ) {
          validateNode(
            obj[key],
            propSchema as Record<string, unknown>,
            `${path}.${key}`,
            errors,
            maxErrors,
            depth + 1,
          );
        }
      }
    }

    if (schema.additionalProperties === false) {
      for (const key of Object.keys(obj)) {
        if (errors.length >= maxErrors) return;
        if (!props || !Object.prototype.hasOwnProperty.call(props, key)) {
          errors.push(`${path}: additional property "${key}" is not allowed`);
        }
      }
    } else if (
      schema.additionalProperties &&
      typeof schema.additionalProperties === 'object' &&
      !Array.isArray(schema.additionalProperties)
    ) {
      const addSchema = schema.additionalProperties as Record<string, unknown>;
      for (const key of Object.keys(obj)) {
        if (errors.length >= maxErrors) return;
        if (!props || !Object.prototype.hasOwnProperty.call(props, key)) {
          validateNode(obj[key], addSchema, `${path}.${key}`, errors, maxErrors, depth + 1);
        }
      }
    }
  }

  // Array checks (`items`)
  if (Array.isArray(value) && schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items)) {
    const itemSchema = schema.items as Record<string, unknown>;
    for (let i = 0; i < value.length; i++) {
      if (errors.length >= maxErrors) return;
      validateNode(value[i], itemSchema, `${path}[${i}]`, errors, maxErrors, depth + 1);
    }
  }
}

/**
 * Lightweight zero-dependency JSON Schema validator supporting
 * `type`, `required`, `properties`, `enum`, `const`, `items`, `additionalProperties`, and `nullable`.
 */
export function validateAgainstJsonSchema(
  value: unknown,
  schema: Record<string, unknown>,
  options?: { readonly maxErrors?: number },
): { readonly valid: boolean; readonly errors: readonly string[] } {
  const maxErrors = Math.max(1, Math.floor(options?.maxErrors ?? DEFAULT_MAX_VALIDATION_ERRORS));
  const errors: string[] = [];
  validateNode(value, schema, '$', errors, maxErrors);
  return { valid: errors.length === 0, errors };
}

function mergeRepairUsage(base: OpenAiUsage, extra: OpenAiUsage): OpenAiUsage {
  const sum = (a?: number, b?: number) => {
    if (a === undefined || b === undefined) return undefined;
    return isTokenCount(a + b) ? a + b : undefined;
  };
  const total = (u: OpenAiUsage) => u.total_tokens ?? sum(u.prompt_tokens, u.completion_tokens);
  const cached = sum(extractCachedReadTokens(base), extractCachedReadTokens(extra));
  return {
    prompt_tokens: sum(base.prompt_tokens, extra.prompt_tokens),
    completion_tokens: sum(base.completion_tokens, extra.completion_tokens),
    total_tokens: sum(total(base), total(extra)),
    ...(cached ? { prompt_tokens_details: { cached_tokens: cached } } : {}),
  };
}

function replaceCompletionContent(
  completion: OpenAiChatCompletion,
  nextContent: string,
  extraUsage?: OpenAiUsage,
): OpenAiChatCompletion {
  const position = completion.choices.findIndex((choice, i) => (choice.index ?? i) === 0);
  if (position === -1) return completion;
  const choices = [...completion.choices];
  const choice = choices[position]!;
  choices[position] = { ...choice, message: { ...choice.message, content: nextContent } };
  return {
    ...completion,
    choices,
    ...(extraUsage ? { usage: completion.usage ? mergeRepairUsage(completion.usage, extraUsage) : extraUsage } : {}),
  };
}

/**
 * Enforces `response_format: { type: 'json_schema', json_schema: { schema } }` on non-streaming completions:
 * - If served by a provider in `JSON_SCHEMA_NATIVE_PROVIDERS` with valid clean JSON -> `'native'`.
 * - Otherwise strips markdown fences & fixes trailing commas, validates against schema -> `'validated'`.
 * - If invalid JSON or schema mismatch -> performs up to 1 fast auto-repair upstream retry passing
 *   the schema + validation errors back -> `'repaired'`!
 */
export async function enforceStructuredOutput(options: {
  readonly completion: OpenAiChatCompletion;
  readonly compatFallbacks?: readonly CompatFallback[];
  /** True strictly when a reactive HTTP 400/422 json_schema retry was already spent upstream. */
  readonly schemaRetrySpent?: boolean;
  readonly responseFormat: unknown;
  readonly provider: UpstreamProviderId;
  readonly request: NormalizedChatRequest;
  readonly candidate: RouteCandidate;
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
  readonly now?: () => number;
  readonly userId?: string;
  readonly signal?: AbortSignal;
  readonly deadlineAtMs?: number;
  readonly onBackgroundWrite?: (promise: Promise<unknown>) => void;
  readonly upstreamModelReturned?: string | null;
  readonly upstreamRequestId?: string | null;
  readonly silentSwapDetected?: boolean;
  readonly rateLimitHints?: RateLimitHints;
  readonly rateLimitObservedAtMs?: number;
}): Promise<{
  readonly completion: OpenAiChatCompletion;
  readonly compatFallbacks?: readonly CompatFallback[];
  readonly status: StructuredOutputHeaderStatus | null;
  readonly upstreamModelReturned: string | null;
  readonly upstreamRequestId: string | null;
  readonly silentSwapDetected: boolean;
  readonly rateLimitHints?: RateLimitHints;
  readonly rateLimitObservedAtMs?: number;
}> {
  let compatFallbacks = options.compatFallbacks;
  let latestUpstreamModelReturned = options.upstreamModelReturned ?? null;
  let latestUpstreamRequestId = options.upstreamRequestId ?? null;
  let combinedSilentSwap = options.silentSwapDetected === true;
  let latestRateLimitHints = options.rateLimitHints;
  let latestRateLimitObservedAtMs = options.rateLimitObservedAtMs;

  const buildResult = (
    completion: OpenAiChatCompletion,
    status: StructuredOutputHeaderStatus | null,
  ) => ({
    completion,
    status,
    compatFallbacks,
    upstreamModelReturned: latestUpstreamModelReturned,
    upstreamRequestId: latestUpstreamRequestId,
    silentSwapDetected: combinedSilentSwap,
    ...(latestRateLimitHints ? { rateLimitHints: latestRateLimitHints } : {}),
    ...(latestRateLimitObservedAtMs !== undefined
      ? { rateLimitObservedAtMs: latestRateLimitObservedAtMs }
      : {}),
  });

  const spec = extractJsonSchemaSpec(options.responseFormat);
  if (!spec) {
    return buildResult(options.completion, null);
  }

  const firstChoice = options.completion.choices?.find((c, i) => (c.index ?? i) === 0);
  if (!firstChoice) {
    return buildResult(options.completion, null);
  }

  // A tool turn may include a text preamble. It is not a final structured response.
  if (firstChoice.message.tool_calls?.length || firstChoice.message.function_call) {
    return buildResult(options.completion, null);
  }
  if (firstChoice.finish_reason === 'length' || firstChoice.finish_reason === 'content_filter' ||
      firstChoice.message.refusal || Array.isArray(firstChoice.message.content)) {
    return buildResult(options.completion, 'failed');
  }

  const rawText = typeof firstChoice.message.content === 'string' ? firstChoice.message.content : '';
  const downgraded = compatFallbacks?.includes('json_schema');
  const retryAlreadySpent = options.schemaRetrySpent === true;
  const isNativeProvider = !downgraded && JSON_SCHEMA_NATIVE_PROVIDERS.has(options.provider);

  const parsedInitial = cleanAndParseJson(rawText);
  let validationErrors: readonly string[] = [];

  if (parsedInitial.ok) {
    const check = validateAgainstJsonSchema(parsedInitial.value, spec.schema, {
      maxErrors: DEFAULT_MAX_VALIDATION_ERRORS,
    });
    if (check.valid) {
      if (isNativeProvider && !parsedInitial.modified) {
        return buildResult(options.completion, 'native');
      }
      return buildResult(
        replaceCompletionContent(options.completion, parsedInitial.text),
        'validated',
      );
    }
    validationErrors = check.errors;
  } else {
    validationErrors = [parsedInitial.error];
  }

  // The reactive format fallback already spent the retry. Never resubmit the rejected schema.
  let repairUsage: OpenAiChatCompletion['usage'];
  const failed = () => buildResult(
    replaceCompletionContent(options.completion, parsedInitial.ok ? parsedInitial.text : rawText, repairUsage),
    'failed',
  );
  if (retryAlreadySpent || options.signal?.aborted ||
      (options.deadlineAtMs !== undefined && (options.now?.() ?? options.nowMs) >= options.deadlineAtMs)) return failed();

  // Up to 1 fast auto-repair retry passing the schema + validation errors back to the upstream
  const repairPrompt = [
    'Your previous response did not conform to the required JSON Schema.',
    'Validation errors:',
    ...validationErrors.slice(0, 12).map((e) => `- ${e}`),
    '',
    'Required JSON Schema:',
    JSON.stringify(spec.schema),
    '',
    'Return ONLY a single valid JSON value conforming strictly to this schema. Do not wrap in markdown fences or add commentary.',
  ].join('\n');

  try {
    const repairRequest: NormalizedChatRequest = {
      ...options.request,
      stream: false,
      temperature: 0,
      model: options.candidate.route.upstreamModelId,
      messages: [
        ...options.request.messages,
        { role: 'assistant', content: rawText },
        { role: 'user', content: repairPrompt },
      ],
    };

    const repairedUpstream = await dispatchToUpstream({
      route: options.candidate.route,
      servedModelId: options.candidate.model.id,
      maxOutputTokens: options.candidate.model.maxOutputTokens,
      request: repairRequest,
      env: options.env,
      apiKey: options.candidate.apiKey,
      ...(options.userId ? { userId: options.userId } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      deadlineAtMs: options.deadlineAtMs,
      fetchImpl: options.fetchImpl,
      nowMs: options.now ? options.now() : options.nowMs,
      ...(options.now ? { now: options.now } : {}),
    });

    if (!repairedUpstream.stream) {
      repairUsage = repairedUpstream.completion.usage;
      if (repairedUpstream.compatFallbacks?.includes('json_schema')) {
        compatFallbacks = [...(compatFallbacks ?? []), 'json_schema'];
      }
      latestUpstreamModelReturned =
        repairedUpstream.upstreamModelReturned ?? latestUpstreamModelReturned;
      latestUpstreamRequestId = repairedUpstream.upstreamRequestId ?? latestUpstreamRequestId;
      combinedSilentSwap = combinedSilentSwap || repairedUpstream.silentSwapDetected;

      const repairHints = repairedUpstream.rateLimitHints;
      const repairObservedAtMs =
        repairedUpstream.rateLimitObservedAtMs ??
        repairHints?.observedAtMs ??
        (options.now ? options.now() : options.nowMs);

      if (
        repairHints &&
        (repairHints.limitRequests !== null ||
          repairHints.remainingRequests !== null ||
          repairHints.limitTokens !== null ||
          repairHints.remainingTokens !== null)
      ) {
        latestRateLimitHints = repairHints;
        latestRateLimitObservedAtMs = repairObservedAtMs;
      }

      if (options.userId && repairHints?.shouldProactivelyCooldown) {
        const proactivePromise = setProviderCooldown(options.env, {
          userId: options.userId,
          provider: options.candidate.route.provider,
          keyLabel: options.candidate.keyLabel,
          durationSeconds: repairHints.proactiveCooldownSeconds ?? 30,
          reason: 'proactive_ratelimit_exhausted',
          nowMs: repairObservedAtMs,
        }).catch(() => {
          // Non-fatal proactive DO cooldown write error
        });
        if (options.onBackgroundWrite) {
          options.onBackgroundWrite(proactivePromise);
        } else {
          void proactivePromise;
        }
      }

      const repairedFirstChoice = repairedUpstream.completion.choices?.find(
        (c, i) => (c.index ?? i) === 0,
      );
      if (!repairedFirstChoice || repairedFirstChoice.finish_reason === 'length' ||
          repairedFirstChoice.finish_reason === 'content_filter' || repairedFirstChoice.message.refusal ||
          repairedFirstChoice.message.tool_calls?.length || repairedFirstChoice.message.function_call ||
          typeof repairedFirstChoice.message.content !== 'string') return failed();
      const repairedRaw = repairedFirstChoice.message.content;
      const repairedParsed = cleanAndParseJson(repairedRaw);
      if (repairedParsed.ok) {
        const repairedCheck = validateAgainstJsonSchema(repairedParsed.value, spec.schema, {
          maxErrors: 1,
        });
        if (repairedCheck.valid) {
          return buildResult(
            replaceCompletionContent(
              options.completion,
              repairedParsed.text,
              repairUsage,
            ),
            'repaired',
          );
        }
      }
    }
  } catch (err) {
    if (err instanceof UpstreamHttpError && err.status === 429) {
      const errObservedAtMs =
        err.observedAtMs ??
        err.rateLimitHints?.observedAtMs ??
        (options.now ? options.now() : options.nowMs);
      const effective429Hints = buildUpstream429RateLimitHints(
        err.rateLimitHints,
        err.retryAfterSeconds,
        errObservedAtMs,
      );
      if (effective429Hints) {
        latestRateLimitHints = effective429Hints;
        latestRateLimitObservedAtMs = effective429Hints.observedAtMs ?? errObservedAtMs;
      }
      if (options.userId) {
        const upstreamRateLimit = effective429Hints
          ? toProviderRateLimitSnapshot(
              options.candidate.route.provider,
              effective429Hints,
              effective429Hints.observedAtMs ?? errObservedAtMs,
            )
          : null;
        const cooldownPromise = setProviderCooldown(options.env, {
          userId: options.userId,
          provider: options.candidate.route.provider,
          keyLabel: options.candidate.keyLabel,
          durationSeconds: err.retryAfterSeconds ?? undefined,
          reason: 'upstream_429',
          ...(upstreamRateLimit ? { upstreamRateLimit } : {}),
          nowMs: errObservedAtMs,
        }).catch(() => {
          // Non-fatal DO cooldown write error
        });
        if (options.onBackgroundWrite) {
          options.onBackgroundWrite(cooldownPromise);
        } else {
          void cooldownPromise;
        }
      }
    }
    // Non-fatal: return best available response below
  }

  return failed();
}
