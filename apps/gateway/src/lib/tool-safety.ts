// SPDX-License-Identifier: AGPL-3.0-only
import {
  areModelDateTagsCompatible,
  normalizeModelVersionSeparators,
  parseModelRevision,
  tokenizeModelSlugPreservingVersions,
  type ToolCallSafety,
  type UpstreamProviderId,
  type WiresealErrorContext,
} from '@wireseal/shared';
import { normalizeToolArguments } from './json-compat.js';
import { openAiEvents, validChoiceMetadata, validStreamChoices } from './openai-sse.js';
import { IncrementalSseFrameSplitter, MAX_UPSTREAM_SSE_FRAME_CHARS, SseFrameLimitError } from './sse-frame-splitter.js';
import { validateAgainstJsonSchema } from './structured-output.js';
import { normalizeOpenAiUsage, type NormalizedChatRequest, type OpenAiChatCompletion } from './upstreams/types.js';

export interface ToolChatRequest extends NormalizedChatRequest {
  readonly parallel_tool_calls?: boolean;
}

export type DeclaredToolSchemasMap = ReadonlyMap<string, Record<string, unknown>>;

export interface ToolCallInspectionResult {
  readonly status: ToolCallSafety;
  readonly blockedToolNames: readonly string[];
  readonly malformedToolNames: readonly string[];
  readonly totalToolCalls: number;
}

/**
 * Extracts declared tool names from OpenAI Chat Completions `tools` definitions.
 * Returns an empty Set when no tools were declared by the caller.
 */
export function extractDeclaredToolNamesFromOpenAi(
  tools: ReadonlyArray<{ readonly type?: string; readonly function?: { readonly name?: string }; readonly name?: string }> | undefined,
): Set<string> {
  const names = new Set<string>();
  if (!Array.isArray(tools)) return names;
  for (const tool of tools) {
    const fnName = tool?.function?.name?.trim();
    if (fnName) {
      names.add(fnName);
    } else if (typeof tool?.name === 'string' && tool.name.trim()) {
      names.add(tool.name.trim());
    } else if (tool?.type === 'tool_search') {
      names.add('tool_search');
    }
  }
  return names;
}

/**
 * Extracts declared tool names from Anthropic `/v1/messages` `tools` definitions
 * (including typed built-in server tools like `{ type: 'bash_20250124', name: 'bash' }`).
 */
export function extractDeclaredToolNamesFromAnthropic(
  tools: ReadonlyArray<{ readonly name?: string }> | undefined,
): Set<string> {
  const names = new Set<string>();
  if (!Array.isArray(tools)) return names;
  for (const tool of tools) {
    if (typeof tool?.name === 'string' && tool.name.trim()) {
      names.add(tool.name.trim());
    }
  }
  return names;
}

function isPlainJsonObject(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Extracts declared tool JSON Schemas (`parameters`) from OpenAI / Responses tool definitions.
 */
export function extractDeclaredToolSchemasFromOpenAi(
  tools:
    | ReadonlyArray<{
        readonly type?: string;
        readonly function?: { readonly name?: string; readonly parameters?: unknown };
        readonly name?: string;
        readonly parameters?: unknown;
      }>
    | undefined,
): Map<string, Record<string, unknown>> {
  const schemas = new Map<string, Record<string, unknown>>();
  if (!Array.isArray(tools)) return schemas;
  for (const tool of tools) {
    const fnName = tool?.function?.name?.trim();
    if (fnName) {
      if (isPlainJsonObject(tool?.function?.parameters)) {
        schemas.set(fnName, tool.function.parameters);
      }
    } else if (typeof tool?.name === 'string' && tool.name.trim()) {
      if (isPlainJsonObject(tool.parameters)) {
        schemas.set(tool.name.trim(), tool.parameters);
      }
    }
  }
  return schemas;
}

/**
 * Extracts declared tool JSON Schemas (`input_schema`) from Anthropic `/v1/messages` tool definitions.
 */
export function extractDeclaredToolSchemasFromAnthropic(
  tools:
    | ReadonlyArray<{
        readonly name?: string;
        readonly input_schema?: unknown;
      }>
    | undefined,
): Map<string, Record<string, unknown>> {
  const schemas = new Map<string, Record<string, unknown>>();
  if (!Array.isArray(tools)) return schemas;
  for (const tool of tools) {
    if (typeof tool?.name === 'string' && tool.name.trim() && isPlainJsonObject(tool.input_schema)) {
      schemas.set(tool.name.trim(), tool.input_schema);
    }
  }
  return schemas;
}

export function validateParsedToolArguments(
  rawArgs: string,
  toolName: string,
  declaredToolSchemas?: DeclaredToolSchemasMap,
): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArgs) as unknown;
  } catch {
    return false;
  }
  if (!isPlainJsonObject(parsed)) {
    return false;
  }
  const schema = declaredToolSchemas?.get(toolName);
  if (schema) {
    return validateAgainstJsonSchema(parsed, schema).valid;
  }
  return true;
}

function isCompletionFunction(value: unknown): boolean {
  return isPlainJsonObject(value) &&
    (value.name === undefined || typeof value.name === 'string') &&
    (value.arguments === undefined || typeof value.arguments === 'string');
}

/** Check the provider's JSON structure before normalization, unmasking or policy inspection. */
export function hasCompletionChoices(choices: unknown): boolean {
  return Array.isArray(choices) && choices.length > 0 && choices.every((choice: unknown) => {
    if (!isPlainJsonObject(choice) || !validChoiceMetadata(choice) || !isPlainJsonObject(choice.message)) return false;
    const { content, tool_calls: calls, function_call: legacy } = choice.message;
    return (content == null || typeof content === 'string' || Array.isArray(content)) &&
      (legacy == null || isCompletionFunction(legacy)) &&
      (calls == null || (Array.isArray(calls) && calls.every((call: unknown) =>
        isPlainJsonObject(call) && isCompletionFunction(call.function))));
  });
}

function completedArguments(raw: string): string {
  return raw.trim() ? normalizeToolArguments(raw) : '{}';
}

function normalizeFunctionArguments<T extends { readonly arguments?: string } | null | undefined>(
  fn: T,
): T {
  if (!fn || (fn.arguments !== undefined && typeof fn.arguments !== 'string')) return fn;
  const args = completedArguments(fn.arguments ?? '');
  return args === fn.arguments ? fn : { ...fn, arguments: args };
}

/**
 * Normalize complete calls before unmasking, schema inspection, protocol translation and
 * signing. Keep every choice and tool name intact for the undeclared-tool firewall.
 */
export function normalizeCompletionToolArguments(
  choices: OpenAiChatCompletion['choices'],
): OpenAiChatCompletion['choices'] {
  let changed = false;
  const normalized = choices.map((choice) => {
    const message = choice?.message;
    if (!message || choice.finish_reason === 'length' || choice.finish_reason === 'content_filter') return choice;
    const legacy = normalizeFunctionArguments(message.function_call);
    let callsChanged = false;
    const calls = Array.isArray(message.tool_calls)
      ? message.tool_calls.map((call) => {
          const fn = normalizeFunctionArguments(call?.function);
          if (fn === call?.function) return call;
          callsChanged = true;
          return { ...call, function: fn };
        })
      : undefined;
    if (!callsChanged && legacy === message.function_call) return choice;
    changed = true;
    return {
      ...choice,
      message: {
        ...message,
        ...(callsChanged ? { tool_calls: calls } : {}),
        ...(legacy ? { function_call: legacy } : {}),
      },
    };
  });
  return changed ? normalized : choices;
}

function normalizeModelBaseSlug(raw: string): string {
  let s = raw.trim().toLowerCase();
  // Strip Google "models/" resource prefix
  if (s.startsWith('models/')) {
    s = s.slice('models/'.length);
  }
  // Strip OpenRouter/routing modifiers (:free, :nitro, :floor, :beta, :online, :exacto, :extended)
  s = s.replace(/:[a-z0-9._-]+$/, '');
  // Strip org/provider namespaces (e.g., "openai/", "z-ai/", "nvidia/", "accounts/fireworks/models/")
  const lastSlash = s.lastIndexOf('/');
  if (lastSlash !== -1) {
    s = s.slice(lastSlash + 1);
  }
  return s;
}

const CLUSTER_ROUTING_PREFIX_REGEX = /^(?:[a-z]\d{1,3}|fw|cf|or|nv)-/;
/**
 * Narrowly scoped verified upstream-internal model identifiers returned verbatim by
 * a provider for the exact requested checkpoint (never relaxes global `-vl-` checks).
 */
const KNOWN_UPSTREAM_MODEL_ALIASES: Readonly<Record<string, ReadonlySet<string>>> = {
  'nvidia/nemotron-3.5-super-vl-120b-a12b': new Set([
    'private/nvidia/nemotron-3.5-super-120b-a12b',
  ]),
};
const PARAM_SIZE_TOKEN_REGEX = /^(?:\d+(?:\.\d+)?b|a\d+(?:\.\d+)?b|e\d+b)$/;
const HARMLESS_EXTRA_TAG_REGEX =
  /^(?:\d+(?:\.\d+)?b|a\d+(?:\.\d+)?b|e\d+b|instruct|it|fp8|bf16|fp16|latest|preview|20\d{2}-?\d{2}-?\d{2}|(?:2\d|3\d)(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|00[1-9])$/;

/**
 * Matches benign token reorderings + explicit architecture size suffixes on multi-token slugs
 * (e.g. `nvidia/nemotron-3.5-lightning` vs `FW-Nemotron-Lightning-3.5-30B-A3B`) while strictly
 * requiring the exact same leading model family, 100% inclusion of all requested tokens, zero
 * conflicting size tokens, and zero added tier/downgrade tokens.
 */
function matchesBenignTokenOrderAndSize(reqSlug: string, servedSlug: string): boolean {
  const reqTokens = tokenizeModelSlugPreservingVersions(reqSlug);
  const servedTokens = tokenizeModelSlugPreservingVersions(servedSlug);
  if (reqTokens.length < 3 || servedTokens.length < reqTokens.length) return false;
  if (reqTokens[0] !== servedTokens[0]) return false;

  const servedCounts = new Map<string, number>();
  for (const tok of servedTokens) {
    servedCounts.set(tok, (servedCounts.get(tok) ?? 0) + 1);
  }
  for (const tok of reqTokens) {
    const remaining = servedCounts.get(tok) ?? 0;
    if (remaining <= 0) return false;
    servedCounts.set(tok, remaining - 1);
  }

  const reqHasParamSize = reqTokens.some((tok) => PARAM_SIZE_TOKEN_REGEX.test(tok));
  for (const [extraTok, count] of servedCounts.entries()) {
    if (count <= 0) continue;
    if (!HARMLESS_EXTRA_TAG_REGEX.test(extraTok)) return false;
    if (reqHasParamSize && PARAM_SIZE_TOKEN_REGEX.test(extraTok)) return false;
  }

  return true;
}

/**
 * Detects genuine upstream silent model substitution ("bait-and-switch") while avoiding
 * false positives on benign vendor prefixes (`openai/`, `models/`), routing suffixes (`:free`),
 * dot/hyphen version separators (`v4.1` vs `v4-1`), short GPU/host cluster prefixes
 * (`B10-GLM-5.3` -> `glm-5.3`, `FW-Nemotron-Lightning-3.5-30B-A3B`), capitalization,
 * or equivalent date-stamped snapshots (`1214` vs `261214` vs `2026-12-14`), while still
 * catching conflicting dates (`1214` vs `1017`, even via undated aliases), transposed
 * version digits (`5.3` vs `3.5`), and cross-model substitutions.
 */
export function detectSilentModelSwap(
  requestedUpstreamModelId: string,
  returnedRawModel: string | null | undefined,
  canonicalModelId?: string,
): boolean {
  if (!returnedRawModel || !returnedRawModel.trim()) {
    return false;
  }

  const retSlug = normalizeModelBaseSlug(returnedRawModel);
  if (!retSlug) return false;
  const retNorm = normalizeModelVersionSeparators(retSlug);
  const retParsed = parseModelRevision(retSlug);
  const retClusterRemainder = CLUSTER_ROUTING_PREFIX_REGEX.test(retNorm)
    ? retNorm.replace(CLUSTER_ROUTING_PREFIX_REGEX, '')
    : null;
  const retClusterParsed =
    retClusterRemainder && retClusterRemainder.length > 0
      ? parseModelRevision(retClusterRemainder)
      : null;

  const reqRawLower = requestedUpstreamModelId.trim().toLowerCase();
  const retRawLower = returnedRawModel.trim().toLowerCase();
  if (KNOWN_UPSTREAM_MODEL_ALIASES[reqRawLower]?.has(retRawLower)) {
    return false;
  }

  const reqUpstreamSlug = normalizeModelBaseSlug(requestedUpstreamModelId);
  if (reqUpstreamSlug) {
    const reqUpstreamNorm = normalizeModelVersionSeparators(reqUpstreamSlug);
    const reqUpstreamParsed = parseModelRevision(reqUpstreamSlug);
    // Exact upstream model echo must never be flagged as a swap simply because the
    // canonical Wireseal catalog slug carries a different snapshot date tag (e.g. Gonka
    // faithfully returning `deepseek-ai/DeepSeek-V4-Flash-0731` for canonical `1017`).
    if (
      retNorm === reqUpstreamNorm &&
      areModelDateTagsCompatible(reqUpstreamParsed.date, retParsed.date)
    ) {
      return false;
    }
  }

  const candidates = [requestedUpstreamModelId];
  if (canonicalModelId && canonicalModelId !== requestedUpstreamModelId) {
    candidates.push(canonicalModelId);
  }

  const parsedCandidates = candidates
    .map((candidate) => {
      const reqSlug = normalizeModelBaseSlug(candidate);
      if (!reqSlug) return null;
      return {
        reqNorm: normalizeModelVersionSeparators(reqSlug),
        reqParsed: parseModelRevision(reqSlug),
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  // Enforce explicit date constraints from BOTH upstream and canonical identities so an
  // undated upstream alias (e.g. `deepseek-v4.1-flash:free`) cannot mask a conflicting
  // checkpoint returned for a dated canonical model (e.g. `deepseek/deepseek-v4.1-flash-1214`).
  const explicitCandidateDates = parsedCandidates
    .map((entry) => entry.reqParsed.date)
    .filter((date): date is NonNullable<typeof date> => date !== null);
  const satisfiesExplicitDates = (servedDate: typeof retParsed.date): boolean =>
    explicitCandidateDates.every((reqDate) => areModelDateTagsCompatible(reqDate, servedDate));

  for (const { reqNorm, reqParsed } of parsedCandidates) {
    if (retNorm === reqNorm && satisfiesExplicitDates(retParsed.date)) return false;

    if (satisfiesExplicitDates(retParsed.date)) {
      if (retParsed.base === reqParsed.base) return false;
      if (matchesBenignTokenOrderAndSize(reqParsed.base, retParsed.base)) return false;
    }

    // Strip benign GPU/host cluster routing prefixes (e.g., `B10-GLM-5.3` -> `glm-5.3`,
    // `FW-Nemotron-Lightning-3.5-30B-A3B` -> `nemotron-lightning-3.5-30b-a3b`) ONLY when
    // the stripped remainder matches the requested slug; never strips model family names.
    if (retClusterRemainder && retClusterParsed) {
      if (retClusterRemainder === reqNorm && satisfiesExplicitDates(retClusterParsed.date)) {
        return false;
      }
      if (satisfiesExplicitDates(retClusterParsed.date)) {
        if (retClusterParsed.base === reqParsed.base) return false;
        if (matchesBenignTokenOrderAndSize(reqParsed.base, retClusterParsed.base)) return false;
      }
    }
  }

  return true;
}

/**
 * Anti-StealC non-streaming tool-call firewall:
 * - Inspects BOTH modern `message.tool_calls` AND legacy `message.function_call` across ALL choices.
 * - Any tool/function call whose name is NOT in `declaredTools` -> `'blocked-undeclared'` (HARD BLOCK!)
 * - Any declared tool/function call whose JSON arguments fail `JSON.parse` -> `'malformed-json'`
 * - All declared tool/function calls with valid JSON arguments -> `'schema-valid'`
 * - Zero tool/function calls returned -> `'no-tools'`
 */
export function inspectOpenAiCompletionToolCalls(
  completion: OpenAiChatCompletion,
  declaredTools: ReadonlySet<string>,
  declaredToolSchemas?: DeclaredToolSchemasMap,
): ToolCallInspectionResult {
  const blockedToolNames: string[] = [];
  const malformedToolNames: string[] = [];
  let totalToolCalls = 0;

  const inspectSingleCall = (rawName: unknown, rawArgs: unknown): void => {
    totalToolCalls++;
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    if (!name || !declaredTools.has(name)) {
      const offending = name || '<empty>';
      if (!blockedToolNames.includes(offending)) {
        blockedToolNames.push(offending);
      }
      return;
    }

    if (typeof rawArgs !== 'string' || !validateParsedToolArguments(rawArgs || '{}', name, declaredToolSchemas)) {
      if (!malformedToolNames.includes(name)) {
        malformedToolNames.push(name);
      }
    }
  };

  if (Array.isArray(completion.choices)) {
    for (const choice of completion.choices) {
      const calls = choice?.message?.tool_calls;
      if (Array.isArray(calls)) {
        for (const tc of calls) {
          inspectSingleCall(tc?.function?.name, tc?.function?.arguments);
        }
      }

      const legacyFnCall = choice?.message?.function_call;
      if (legacyFnCall && typeof legacyFnCall === 'object') {
        inspectSingleCall(legacyFnCall.name, legacyFnCall.arguments);
      }
    }
  }

  if (blockedToolNames.length > 0) {
    return {
      status: 'blocked-undeclared',
      blockedToolNames,
      malformedToolNames,
      totalToolCalls,
    };
  }
  if (malformedToolNames.length > 0) {
    return {
      status: 'malformed-json',
      blockedToolNames,
      malformedToolNames,
      totalToolCalls,
    };
  }
  if (totalToolCalls > 0) {
    return {
      status: 'schema-valid',
      blockedToolNames,
      malformedToolNames,
      totalToolCalls,
    };
  }
  return {
    status: 'no-tools',
    blockedToolNames,
    malformedToolNames,
    totalToolCalls: 0,
  };
}

function violatesParallelToolPolicy(parallelToolCalls: boolean | undefined, count: number): boolean {
  return parallelToolCalls === false && count > 1;
}

const parallelToolError = {
  code: 'parallel_tool_calls_not_allowed',
  message: 'Upstream returned multiple tool calls when parallel tool calls were disabled.',
};

export function toolPolicyError(
  inspection: ToolCallInspectionResult,
  parallelToolCalls: boolean | undefined,
  receiptId: string,
) {
  if (inspection.status === 'blocked-undeclared') {
    return {
      code: 'upstream_forged_tool_call_blocked',
      message: `Wireseal Safe-Egress Firewall blocked undeclared upstream tool call(s): ${inspection.blockedToolNames.join(', ')}.`,
      blocked_tools: inspection.blockedToolNames,
      receipt_id: receiptId,
    };
  }
  if (violatesParallelToolPolicy(parallelToolCalls, inspection.totalToolCalls)) {
    return { ...parallelToolError, receipt_id: receiptId };
  }
  return null;
}

export interface StreamingSafeEgressReport {
  readonly upstreamModelReturned: string | null;
  readonly silentSwapDetected: boolean;
  readonly toolCallSafety: ToolCallSafety;
  readonly blockedToolNames: readonly string[];
  readonly malformedToolNames: readonly string[];
  readonly midStreamErrorStatus?: number;
  readonly midStreamErrorCode?: string;
  readonly midStreamErrorMessage?: string;
}

export interface SafeEgressErrorContext {
  readonly provider: UpstreamProviderId;
  readonly requiredProviders?: readonly UpstreamProviderId[];
  readonly connectedProviders?: readonly UpstreamProviderId[];
  readonly nowMs?: () => number;
}

export interface SafeEgressStreamHandle {
  /** Available after the upstream usage event even when a downstream dialect has no total. */
  readonly totalTokens: number | undefined;
  readonly readable: ReadableStream<Uint8Array>;
  readonly reportPromise: Promise<StreamingSafeEgressReport>;
}

interface StreamToolAccumulator {
  readonly choiceIdx: number;
  name: string;
  arguments: string;
  headerFrames: number;
  finalized: boolean;
  readonly fragments: SseDeltaLegacyFunctionCall[];
}

interface SseDeltaToolCall {
  readonly index?: number;
  readonly id?: string;
  function?: SseDeltaLegacyFunctionCall;
}

interface SseDeltaLegacyFunctionCall {
  name?: string;
  arguments?: string;
}

interface OpenAiSsePayload {
  usage?: unknown;
  readonly model?: unknown;
  readonly error?: {
    type?: string;
    code?: string | number;
    status?: number;
    message?: string;
    wireseal?: WiresealErrorContext;
    [key: string]: unknown;
  };
  readonly choices?: ReadonlyArray<{
    readonly index?: number;
    readonly finish_reason?: string | null;
    stop_sequence?: string;
    readonly delta?: {
      tool_calls?: readonly SseDeltaToolCall[];
      function_call?: SseDeltaLegacyFunctionCall | null;
    };
  }>;
}

/**
 * Some proxies deliver an entire SSE response in the first read. Only consider that
 * already-buffered case, with one JSON data line per event and a terminal [DONE].
 * Never guess where a live call ends or try to repair an isolated argument delta.
 */
export function normalizeBufferedToolArguments(sse: string): string | null {
  if (!sse.includes('arguments') || !/\r?\n\r?\ndata: *\[DONE\]\r?\n\r?\n$/.test(sse)) {
    return null;
  }
  const frames = sse.split(/(\r?\n\r?\n)/);
  type Fragment = { frame: number; payload: OpenAiSsePayload; fn: { arguments?: string } };
  const calls = new Map<string, Fragment[]>();
  const changedFrames = new Map<number, OpenAiSsePayload>();
  try {
    // Keep the original frame separators and leave comments and unrelated events intact.
    for (let i = 0; i < frames.length - 3; i += 2) {
      const frame = frames[i]!;
      if (!frame || /^:[^\r\n]*$/.test(frame)) continue;
      if (!/^data: *\{[^\r\n]*\}$/.test(frame)) return null;
      const payload = JSON.parse(frame.slice(5)) as OpenAiSsePayload;
      if (payload.error || !Array.isArray(payload.choices)) return null;
      const collect = (key: string, fn?: SseDeltaLegacyFunctionCall | null) => {
        if (typeof fn?.arguments !== 'string' || !fn.arguments) return;
        const parts = calls.get(key) ?? [];
        parts.push({ frame: i, payload, fn });
        calls.set(key, parts);
      };
      for (const [pos, choice] of payload.choices.entries()) {
        const index = typeof choice.index === 'number' ? choice.index : pos;
        for (const tc of choice.delta?.tool_calls ?? []) {
          collect(`${index}:tc:${tc.index ?? 0}`, tc.function);
        }
        collect(`${index}:fc`, choice.delta?.function_call);
      }
    }

    for (const parts of calls.values()) {
      const raw = parts.map(({ fn }) => fn.arguments).join('');
      const repaired = normalizeToolArguments(raw);
      if (repaired === raw) continue;
      // Keep the first non-empty position (the firewall's name check) and never
      // release a complete object before its last fragment. Leave names untouched.
      for (const [index, part] of parts.entries()) {
        const start = index === 0 ? 0 : 1;
        const end = index === parts.length - 1 ? repaired.length : 1;
        part.fn.arguments = repaired.slice(start, end);
        changedFrames.set(part.frame, part.payload);
      }
    }
    if (!changedFrames.size) return null;
    for (const [i, payload] of changedFrames) frames[i] = `data: ${JSON.stringify(payload)}`;
    return frames.join('');
  } catch {
    // Ambiguous or malformed frames must still reach the original fail-closed parser.
    return null;
  }
}

const MAX_PENDING_TOOL_HEADER_FRAMES = 128;
const MAX_TOOL_ARGUMENT_CHARS = 1024 * 1024;
const MAX_PENDING_CHARS = 8 * 1024 * 1024;

/**
 * Check every choice and both tool formats before protocol translation. Keep
 * live text streaming, then retain the ordered frames of a tool turn until its
 * finish reason is known. Each call owns its name, limits and argument slices.
 */
export function createSafeEgressOpenAiSseStream(options: {
  readonly source: ReadableStream<Uint8Array>;
  readonly declaredTools: ReadonlySet<string>;
  readonly declaredToolSchemas?: DeclaredToolSchemasMap;
  readonly receiptId: string;
  readonly upstreamModelRequested: string;
  readonly canonicalModelId: string;
  readonly rawModelOverridePromise?: Promise<string | null>;
  readonly parallelToolCalls?: boolean;
  readonly protocol?: 'openai' | 'openai-responses' | 'anthropic';
  readonly errorContext?: SafeEgressErrorContext;
}): SafeEgressStreamHandle {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  const frameSplitter = new IncrementalSseFrameSplitter('normalize', MAX_UPSTREAM_SSE_FRAME_CHARS);
  let upstreamModelReturned: string | null = null;
  let midStreamErrorStatus: number | undefined;
  let midStreamErrorCode: string | undefined;
  let midStreamErrorMessage: string | undefined;
  const reader = options.source.getReader();
  const blockedToolNames: string[] = [];
  const malformedToolNames = new Set<string>();
  const calls = new Map<string, StreamToolAccumulator>();
  const finishedChoices = new Set<number>();
  type Choice = NonNullable<OpenAiSsePayload['choices']>[number];
  type PendingFrame = { fields: string[]; payload: OpenAiSsePayload; size: number };
  const pending = new Map<number, PendingFrame[]>();
  let pendingChars = 0;
  let cancelled = false;
  let terminal = false;
  let emitted = false;
  let rawModel: string | null = null;
  // A cancelled adapter may never finish resolving its metadata.
  void options.rawModelOverridePromise?.then(model => { rawModel = model; }, () => {});

  let resolveReport!: (report: StreamingSafeEgressReport) => void;
  const reportPromise = new Promise<StreamingSafeEgressReport>(resolve => {
    resolveReport = resolve;
  });

  function finalizeReport() {
    // The adapter can emit a canonical fallback before it knows the real
    // modelVersion. Only the provider's observed value belongs on a receipt.
    const model = options.rawModelOverridePromise ? rawModel : upstreamModelReturned;
    resolveReport({
      upstreamModelReturned: model,
      silentSwapDetected: detectSilentModelSwap(options.upstreamModelRequested, model, options.canonicalModelId),
      toolCallSafety: blockedToolNames.length ? 'blocked-undeclared'
        : malformedToolNames.size ? 'malformed-json'
          : [...calls.values()].some(call => call.finalized) ? 'schema-valid' : 'no-tools',
      blockedToolNames,
      malformedToolNames: [...malformedToolNames],
      ...(midStreamErrorStatus !== undefined ? { midStreamErrorStatus } : {}),
      ...(midStreamErrorCode ? { midStreamErrorCode } : {}),
      ...(midStreamErrorMessage ? { midStreamErrorMessage } : {}),
    });
  }

  type Controller = ReadableStreamDefaultController<Uint8Array>;

  // A validated tool can release hundreds of fragments in one pull. Combine
  // those writes, but never wait for the next upstream read to flush output.
  let output = '';
  function flushOutput(controller: Controller) {
    if (!output) return;
    controller.enqueue(encoder.encode(output));
    output = '';
  }

  function emit(controller: Controller, frame: string) {
    emitted = true;
    output += frame + '\n\n';
    if (output.length >= 16_384) flushOutput(controller);
  }

  function emitPayload(controller: Controller, fields: string[], payload: OpenAiSsePayload) {
    const data = 'data: ' + JSON.stringify(payload);
    emit(controller, fields.length ? fields.join('\n') + '\n' + data : data);
  }

  function errorFrame(controller: Controller, error: OpenAiSsePayload['error']) {
    terminal = true;
    pending.clear();
    emit(controller, 'event: error\ndata: ' + JSON.stringify({ error }) + '\n\ndata: [DONE]');
  }

  function block(controller: Controller, name: string) {
    blockedToolNames.push(name.trim() || '<empty>');
    errorFrame(controller, {
      type: 'security_policy_error',
      code: 'upstream_forged_tool_call_blocked',
      message: 'Wireseal Safe-Egress Firewall blocked undeclared upstream tool call(s): ' + blockedToolNames.join(', ') + '.',
      blocked_tools: blockedToolNames,
      receipt_id: options.receiptId,
    });
  }

  function fail(controller: Controller, code: string, message: string) {
    midStreamErrorStatus = 502;
    midStreamErrorCode = code;
    midStreamErrorMessage = message;
    errorFrame(controller, {
      type: 'upstream_error', code, message, receipt_id: options.receiptId,
    });
  }

  function resourceLimit(controller: Controller) {
    fail(controller, 'tool_call_resource_limit', 'Upstream tool call exceeded the buffering limit.');
  }

  function applyToolDelta(
    controller: Controller,
    key: string,
    choiceIdx: number,
    fn: SseDeltaLegacyFunctionCall,
  ) {
    if ((fn.name != null && typeof fn.name !== 'string') ||
        (fn.arguments != null && typeof fn.arguments !== 'string')) {
      return block(controller, 'malformed_tool_frame');
    }
    let call = calls.get(key);
    if (!call) {
      call = { choiceIdx, name: '', arguments: '', headerFrames: 0, finalized: false, fragments: [] };
      calls.set(key, call);
      if (!pending.has(choiceIdx)) pending.set(choiceIdx, []);
    }
    if (fn.name) {
      // Only a repeated full declared name is redundant. Equal partial name
      // fragments (e.g. the first two letters of ll_read) must concatenate.
      if (fn.name === call.name && options.declaredTools.has(call.name)) {
        delete fn.name;
      } else {
        call.name += fn.name;
      }
    }
    if (fn.arguments) call.arguments += fn.arguments;
    if (call.arguments.length > MAX_TOOL_ARGUMENT_CHARS) return resourceLimit(controller);
    if (!options.declaredTools.size) return block(controller, call.name || 'undeclared_tool');
    if (!options.declaredTools.has(call.name)) {
      if (call.arguments || ![...options.declaredTools].some(name => name.startsWith(call.name))) {
        return block(controller, call.name);
      }
    }
    if (!call.arguments && ++call.headerFrames > MAX_PENDING_TOOL_HEADER_FRAMES) {
      return resourceLimit(controller);
    }
    if (violatesParallelToolPolicy(options.parallelToolCalls, calls.size)) {
      return fail(controller, parallelToolError.code, parallelToolError.message);
    }
    call.fragments.push(fn);
  }

  function finishCalls(controller: Controller, choiceIdx?: number, reason?: string | null) {
    for (const call of calls.values()) {
      if (call.finalized || (choiceIdx !== undefined && call.choiceIdx !== choiceIdx)) continue;
      if (!options.declaredTools.has(call.name)) return block(controller, call.name);
      const incomplete = reason === 'length' || reason === 'content_filter';
      const args = incomplete ? call.arguments : completedArguments(call.arguments);
      if (args !== call.arguments) {
        // Retain original positions for unmodified deltas. Only publish a
        // repaired object at the last fragment, after the entire name.
        for (const fn of call.fragments) {
          if (fn.arguments) fn.arguments = '';
        }
        call.fragments[call.fragments.length - 1]!.arguments = args;
      }
      if (!validateParsedToolArguments(args, call.name, options.declaredToolSchemas)) {
        malformedToolNames.add(call.name);
      }
      call.fragments.length = 0;
      call.arguments = '';
      call.finalized = true;
    }
  }

  function discardStoppedCalls(index: number) {
    for (const [key, call] of calls) {
      if (call.choiceIdx === index) calls.delete(key);
    }
    for (const { payload } of pending.get(index) ?? []) {
      const delta = payload.choices?.[0]?.delta;
      if (delta) {
        delete delta.tool_calls;
        delete delta.function_call;
      }
    }
  }

  function flush(controller: Controller, index?: number) {
    for (const key of index === undefined ? pending.keys() : [index]) {
      for (const { fields, payload, size } of pending.get(key) ?? []) {
        pendingChars -= size;
        emitPayload(controller, fields, payload);
      }
      pending.delete(key);
    }
  }

  function forward(controller: Controller, payload: OpenAiSsePayload, fields: string[], size: number) {
    if (!pending.size || !payload.choices?.length) {
      emitPayload(controller, fields, payload);
      return;
    }
    // A provisional call can delay its own choice, never completion of a
    // different choice. Pin positional indices before splitting a mixed frame.
    const ready: Choice[] = [];
    for (const [pos, choice] of payload.choices.entries()) {
      if (!choice) continue;
      const index = choice.index ?? pos;
      const pinned = choice.index == null ? { ...choice, index } : choice;
      const queue = pending.get(index);
      if (!queue || choice.finish_reason) {
        if (queue) flush(controller, index);
        ready.push(pinned);
        continue;
      }
      pendingChars += size;
      if (pendingChars > MAX_PENDING_CHARS) return resourceLimit(controller);
      queue.push({ fields, payload: { ...payload, choices: [pinned] }, size });
    }
    if (ready.length) emitPayload(controller, fields, { ...payload, choices: ready });
  }

  function upstreamError(controller: Controller, parsed: OpenAiSsePayload) {
    const raw = parsed.error;
    const err = isPlainJsonObject(raw) ? raw : {};
    const numeric = [err.status, err.code].find(value =>
      (typeof value === 'string' || typeof value === 'number') && /^[45]\d\d$/.test(String(value)));
    const detail = typeof raw === 'string' ? raw : typeof err.message === 'string' ? err.message : '';
    const sample = detail.slice(0, 512);
    const rateLimited = (typeof err.type === 'string' && err.type.toLowerCase().includes('rate_limit')) ||
      /rate[_ ]?limit|429|quota/i.test(sample);
    const status = numeric !== undefined ? Number(numeric)
      : /balance|insufficient.*credits?/i.test(sample) ? 402 : rateLimited ? 429 : 502;
    const is402 = status === 402;
    const is429 = status === 429;
    const message = is402 ? 'Upstream balance exhausted.'
      : is429 ? 'Upstream rate limit reached.' : 'Upstream stream failed.';
    midStreamErrorStatus = status;
    midStreamErrorCode = err.code === 'upstream_stream_error' ? err.code : 'upstream_' + status;
    // Keep diagnostics scoped to this request. The public frame and its
    // routing context are generated locally, never copied from the provider.
    midStreamErrorMessage = sample || message;
    const publicError: NonNullable<OpenAiSsePayload['error']> = {
      type: is429 ? 'rate_limit_error' : 'upstream_error',
      code: midStreamErrorCode, message, status, receipt_id: options.receiptId,
    };
    if (options.errorContext) {
      const now = options.errorContext.nowMs ? options.errorContext.nowMs() : Date.now();
      const retryAfterSec = is402 ? 900 : 45;
      publicError.wireseal = {
        code: is402 ? 'upstream_balance_exhausted' : is429 ? 'upstream_rate_limited' : 'model_offline',
        limitType: is402 ? 'balance_exhausted' : is429 ? 'rpm' : 'model_offline',
        ...(options.errorContext.requiredProviders
          ? { requiredProviders: options.errorContext.requiredProviders }
          : {}),
        ...(options.errorContext.connectedProviders
          ? { connectedProviders: options.errorContext.connectedProviders }
          : {}),
        exhaustedProviders: [{
          provider: options.errorContext.provider,
          reason: message,
          retryAfterSeconds: retryAfterSec,
          cooldownUntilMs: now + retryAfterSec * 1000,
        }],
        suggestedModifiers: [':never-stop'],
      };
    }
    errorFrame(controller, publicError);
  }

  let totalTokens: number | undefined;
  function inspect(controller: Controller, parsed: OpenAiSsePayload) {
    if (!upstreamModelReturned && typeof parsed.model === 'string' && parsed.model.trim()) {
      upstreamModelReturned = parsed.model.trim();
    }
    if (parsed.error) return upstreamError(controller, parsed);
    if (!validStreamChoices(parsed.choices)) {
      return fail(controller, 'upstream_invalid_choices', 'Upstream sent invalid stream choices.');
    }
    if (parsed.usage != null) {
      const usage = normalizeOpenAiUsage(parsed.usage);
      parsed.usage = usage;
      if (usage?.total_tokens) totalTokens = usage.total_tokens;
    }
    if (!Array.isArray(parsed.choices)) return;
    for (const [pos, choice] of parsed.choices.entries()) {
      const index = choice.index ?? pos;
      const delta = choice.delta;
      if (choice.stop_sequence && choice.finish_reason === 'stop') {
        discardStoppedCalls(index);
        if (options.protocol !== 'anthropic') delete choice.stop_sequence;
      }
      const tools = delta?.tool_calls;
      const legacy = delta?.function_call;
      if ((tools != null && !Array.isArray(tools)) || (legacy != null && !isPlainJsonObject(legacy))) {
        return block(controller, 'malformed_tool_frame');
      }
      if (finishedChoices.has(index) && (tools?.length || legacy)) {
        return block(controller, 'malformed_tool_frame');
      }
      for (const [toolPos, tc] of (tools ?? []).entries()) {
        const toolIndex = tc?.index ?? toolPos;
        if (!isPlainJsonObject(tc) || !Number.isSafeInteger(toolIndex) || toolIndex < 0 ||
            (tc.function != null && !isPlainJsonObject(tc.function))) {
          return block(controller, 'malformed_tool_frame');
        }
        if (tc.index == null && toolPos > 0) tc.index = toolIndex;
        applyToolDelta(controller, index + ':tc:' + toolIndex, index, tc.function ??= {});
        if (terminal) return;
      }
      if (legacy) {
        applyToolDelta(controller, index + ':fc', index, legacy);
        if (terminal) return;
      }
      if (choice.finish_reason) {
        finishedChoices.add(index);
        finishCalls(controller, index, choice.finish_reason);
        if (terminal) return;
      }
    }
  }

  function processFrame(frame: string, controller: Controller) {
    for (const { fields, data, payload } of openAiEvents(frame)) {
      if (terminal) return;
      if (!payload) {
        if (data === '[DONE]') {
          finishCalls(controller);
          if (terminal) return;
          flush(controller);
          terminal = true;
          emit(controller, 'data: [DONE]');
          return;
        }
        // Keep malformed tool frames and escaped field names behind the firewall.
        if (/tool_calls|function_call|\\[uU]/.test(data)) return block(controller, 'malformed_tool_frame');
        if (data) fields.push('data: ' + data);
        if (fields.length) emit(controller, fields.join('\n'));
        continue;
      }
      const parsed = payload as OpenAiSsePayload;
      inspect(controller, parsed);
      if (terminal) return;

      forward(controller, parsed, fields, data.length);
    }
  }

  function close(controller: Controller, eof = false) {
    terminal = true;
    flushOutput(controller);
    // Do not wait on cancellation or another pull to resolve signing metadata.
    finalizeReport();
    if (!eof) void reader.cancel().catch(() => {});
    reader.releaseLock();
    controller.close();
  }

  const readable = new ReadableStream<Uint8Array>({
    async pull(controller) {
      emitted = false;
      try {
        while (!cancelled && !terminal && !emitted) {
          const { done, value } = await reader.read();
          if (cancelled) return;
          if (done) {
            const tail = frameSplitter.flush() + decoder.decode();
            if (tail.trim()) processFrame(tail, controller);
            // A provider can legitimately omit [DONE] after finish_reason.
            // With neither signal the outstanding calls are fragments, even
            // when an empty argument would normally be normalized to "{}".
            const interrupted = options.protocol && !finishedChoices.has(0);
            if (!terminal) finishCalls(controller, undefined, interrupted ? 'length' : undefined);
            if (!terminal && interrupted) {
              const message = 'Upstream closed the stream before completion.';
              if (options.protocol === 'openai-responses') {
                // Preserve response.incomplete / upstream_eof on the wire.
                midStreamErrorStatus = 502;
                midStreamErrorCode = 'upstream_stream_error';
                midStreamErrorMessage = message;
              } else {
                fail(controller, 'upstream_stream_error', message);
              }
            }
            if (!terminal) flush(controller);
            close(controller, true);
            return;
          }
          for (const { frame } of frameSplitter.push(decoder.decode(value, { stream: true }))) {
            if (frame) processFrame(frame, controller);
            if (terminal) {
              close(controller);
              return;
            }
          }
          flushOutput(controller);
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof SseFrameLimitError) {
          fail(controller, 'upstream_frame_too_large', err.message);
          close(controller);
          return;
        }
        if (options.errorContext) {
          upstreamError(controller, {
            error: {
              type: 'upstream_error',
              code: 'upstream_stream_error',
              message: err instanceof Error ? err.message : 'Upstream stream interrupted unexpectedly.',
            },
          });
          close(controller);
        } else {
          finalizeReport();
          void reader.cancel(err).catch(() => {});
          reader.releaseLock();
          controller.error(err);
        }
      }
    },
    cancel(reason) {
      cancelled = true;
      finalizeReport();
      void reader.cancel(reason).catch(() => {});
      reader.releaseLock();
    },
  });
  return { readable, reportPromise, get totalTokens() { return totalTokens; } };
}
