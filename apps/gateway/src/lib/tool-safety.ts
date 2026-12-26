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
import { IncrementalSseFrameSplitter } from './sse-frame-splitter.js';
import { validateAgainstJsonSchema } from './structured-output.js';
import type { OpenAiChatCompletion } from './upstreams/types.js';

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

function validateParsedToolArguments(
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

function normalizeFunctionArguments<T extends { readonly arguments?: string } | null | undefined>(
  fn: T,
): T {
  if (typeof fn?.arguments !== 'string') return fn;
  const args = normalizeToolArguments(fn.arguments);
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
    if (!message) return choice;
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

    if (typeof rawArgs !== 'string' || !validateParsedToolArguments(rawArgs, name, declaredToolSchemas)) {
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
  readonly readable: ReadableStream<Uint8Array>;
  readonly reportPromise: Promise<StreamingSafeEgressReport>;
}

interface StreamToolAccumulator {
  readonly choiceIdx: number;
  name: string;
  arguments: string;
  nameComplete: boolean;
}

interface SseDeltaToolCall {
  readonly index?: number;
  readonly id?: string;
  readonly function?: {
    readonly name?: string;
    readonly arguments?: string;
  };
}

interface SseDeltaLegacyFunctionCall {
  readonly name?: string;
  readonly arguments?: string;
}

interface OpenAiSsePayload {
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
    readonly delta?: {
      readonly tool_calls?: readonly SseDeltaToolCall[];
      readonly function_call?: SseDeltaLegacyFunctionCall | null;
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

/**
 * Streaming Anti-StealC Safe-Egress firewall for OpenAI-format SSE streams.
 * Runs BEFORE client emission (and before Anthropic/Responses translation):
 * 1. Captures the raw first SSE chunk `.model` and computes `silentSwapDetected`.
 * 2. Inspects ALL `choices[i]` for BOTH `delta.tool_calls` AND legacy `delta.function_call`,
 *    keying accumulators by `${choiceIdx}:tc:${toolIdx}` / `${choiceIdx}:fc`.
 * 3. NEVER permanently latches `verifiedDeclared` — re-validates accumulated `acc.name` on EVERY delta.
 * 4. Buffers tool-call header frames until every active accumulator's `function.name` is complete
 *    (non-empty `arguments` arrive OR `finish_reason` / `[DONE]` / EOF) AND exact-matched in `declaredTools`;
 *    any undeclared or partial-prefix tool call at any point (or at `[DONE]` / EOF) discards buffered frames,
 *    emits a clean blocked SSE error frame, and records `'blocked-undeclared'`.
 * 5. Validates accumulated JSON arguments for all declared tool calls to detect `'malformed-json'`.
 */
export function createSafeEgressOpenAiSseStream(options: {
  readonly source: ReadableStream<Uint8Array>;
  readonly declaredTools: ReadonlySet<string>;
  readonly declaredToolSchemas?: DeclaredToolSchemasMap;
  readonly receiptId: string;
  readonly upstreamModelRequested: string;
  readonly canonicalModelId: string;
  readonly rawModelOverridePromise?: Promise<string | null>;
  readonly errorContext?: SafeEgressErrorContext;
}): SafeEgressStreamHandle {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  const frameSplitter = new IncrementalSseFrameSplitter();
  let upstreamModelReturned: string | null = null;
  let midStreamErrorStatus: number | undefined;
  let midStreamErrorCode: string | undefined;
  let midStreamErrorMessage: string | undefined;
  let blocked = false;
  let cancelled = false;
  let enqueuedCount = 0;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  const blockedToolNames: string[] = [];
  const toolAccumulators = new Map<string, StreamToolAccumulator>();
  const pendingFrames: string[] = [];

  function enqueueText(
    controller: ReadableStreamDefaultController<Uint8Array>,
    text: string,
  ): void {
    if (cancelled) return;
    enqueuedCount += 1;
    controller.enqueue(encoder.encode(text));
  }

  let resolveReport!: (report: StreamingSafeEgressReport) => void;
  const reportPromise = new Promise<StreamingSafeEgressReport>((resolve) => {
    resolveReport = resolve;
  });

  let reportSettled = false;
  const finalizeReport = async (): Promise<void> => {
    if (reportSettled) return;
    reportSettled = true;

    let finalRawModel = upstreamModelReturned;
    if (!finalRawModel && options.rawModelOverridePromise) {
      try {
        finalRawModel = await options.rawModelOverridePromise;
      } catch {
        // ignore
      }
    }

    const silentSwapDetected = detectSilentModelSwap(
      options.upstreamModelRequested,
      finalRawModel,
      options.canonicalModelId,
    );

    if (blocked || blockedToolNames.length > 0) {
      resolveReport({
        upstreamModelReturned: finalRawModel,
        silentSwapDetected,
        toolCallSafety: 'blocked-undeclared',
        blockedToolNames: [...blockedToolNames],
        malformedToolNames: [],
        ...(midStreamErrorStatus !== undefined ? { midStreamErrorStatus } : {}),
        ...(midStreamErrorCode ? { midStreamErrorCode } : {}),
        ...(midStreamErrorMessage ? { midStreamErrorMessage } : {}),
      });
      return;
    }

    const malformedToolNames: string[] = [];
    for (const acc of toolAccumulators.values()) {
      if (!options.declaredTools.has(acc.name)) {
        const offending = acc.name.trim() || '<empty>';
        if (!blockedToolNames.includes(offending)) {
          blockedToolNames.push(offending);
        }
        continue;
      }
      if (acc.arguments.length > 0) {
        if (!validateParsedToolArguments(acc.arguments, acc.name, options.declaredToolSchemas)) {
          if (!malformedToolNames.includes(acc.name || 'tool')) {
            malformedToolNames.push(acc.name || 'tool');
          }
        }
      } else if (options.declaredToolSchemas?.has(acc.name)) {
        // Empty arguments on a schema-declared tool must satisfy `{}` against the schema
        if (!validateParsedToolArguments('{}', acc.name, options.declaredToolSchemas)) {
          if (!malformedToolNames.includes(acc.name || 'tool')) {
            malformedToolNames.push(acc.name || 'tool');
          }
        }
      }
    }

    const toolCallSafety: ToolCallSafety =
      blockedToolNames.length > 0
        ? 'blocked-undeclared'
        : malformedToolNames.length > 0
          ? 'malformed-json'
          : toolAccumulators.size > 0
            ? 'schema-valid'
            : 'no-tools';

    resolveReport({
      upstreamModelReturned: finalRawModel,
      silentSwapDetected,
      toolCallSafety,
      blockedToolNames: [...blockedToolNames],
      malformedToolNames,
      ...(midStreamErrorStatus !== undefined ? { midStreamErrorStatus } : {}),
      ...(midStreamErrorCode ? { midStreamErrorCode } : {}),
      ...(midStreamErrorMessage ? { midStreamErrorMessage } : {}),
    });
  };

  function isPrefixOfDeclaredTool(partialName: string): boolean {
    for (const declared of options.declaredTools) {
      if (declared.startsWith(partialName)) return true;
    }
    return false;
  }

  function emitBlockedSseError(
    controller: ReadableStreamDefaultController<Uint8Array>,
    toolNames: readonly string[],
  ): void {
    if (cancelled) return;
    const errPayload = {
      error: {
        type: 'security_policy_error',
        code: 'upstream_forged_tool_call_blocked',
        message: `Wireseal Safe-Egress Firewall blocked undeclared upstream tool call(s): ${toolNames.join(', ')}.`,
        blocked_tools: toolNames,
        receipt_id: options.receiptId,
      },
    };
    enqueueText(
      controller,
      `event: error\ndata: ${JSON.stringify(errPayload)}\n\ndata: [DONE]\n\n`,
    );
  }

  function blockNow(
    controller: ReadableStreamDefaultController<Uint8Array>,
    offendingNames: readonly string[],
  ): false {
    for (const raw of offendingNames) {
      const clean = raw.trim() || 'undeclared_tool';
      if (!blockedToolNames.includes(clean)) {
        blockedToolNames.push(clean);
      }
    }
    if (blockedToolNames.length === 0) {
      blockedToolNames.push('undeclared_tool');
    }
    pendingFrames.length = 0;
    blocked = true;
    emitBlockedSseError(controller, blockedToolNames);
    return false;
  }

  function flushPendingFrames(
    controller: ReadableStreamDefaultController<Uint8Array>,
  ): void {
    if (pendingFrames.length === 0 || cancelled) return;
    for (const pending of pendingFrames) {
      if (cancelled) break;
      enqueueText(controller, `${pending}\n\n`);
    }
    pendingFrames.length = 0;
  }

  function hasUnconfirmedAccumulators(): boolean {
    for (const acc of toolAccumulators.values()) {
      if (!acc.nameComplete || !options.declaredTools.has(acc.name)) {
        return true;
      }
    }
    return false;
  }

  function applyToolDelta(
    accKey: string,
    choiceIdx: number,
    fnNameDelta: unknown,
    fnArgsDelta: unknown,
    controller: ReadableStreamDefaultController<Uint8Array>,
  ): { readonly ok: boolean; readonly stripDuplicateName: boolean } {
    if (
      (fnNameDelta != null && typeof fnNameDelta !== 'string') ||
      (fnArgsDelta != null && typeof fnArgsDelta !== 'string')
    ) {
      return { ok: blockNow(controller, ['malformed_tool_frame']), stripDuplicateName: false };
    }
    let acc = toolAccumulators.get(accKey);
    if (!acc) {
      acc = { choiceIdx, name: '', arguments: '', nameComplete: false };
      toolAccumulators.set(accKey, acc);
    }

    let stripDuplicateName = false;
    if (typeof fnNameDelta === 'string' && fnNameDelta.length > 0) {
      // Prevent vLLM / Cloudflare / Groq chunks that repeat the full declared tool name
      // alongside argument chunks from corrupting acc.name into "read_fileread_file",
      // AND strip the duplicate name from the forwarded SSE delta so downstream OpenAI SDKs
      // assemble the exact same tool name (preventing firewall/client desync attacks).
      const isDuplicateDeclaredName =
        acc.name.length > 0 && fnNameDelta === acc.name && options.declaredTools.has(acc.name);
      if (isDuplicateDeclaredName) {
        stripDuplicateName = true;
      } else {
        acc.name += fnNameDelta;
      }
    }
    if (typeof fnArgsDelta === 'string' && fnArgsDelta.length > 0) {
      acc.arguments += fnArgsDelta;
      acc.nameComplete = true;
    }

    // Hard-block immediately if zero tools were declared by caller
    if (options.declaredTools.size === 0) {
      return { ok: blockNow(controller, [acc.name || 'undeclared_tool']), stripDuplicateName: false };
    }

    // Re-validate accumulated acc.name on EVERY delta (NEVER permanently latch verifiedDeclared!)
    if (acc.nameComplete) {
      if (!options.declaredTools.has(acc.name)) {
        return { ok: blockNow(controller, [acc.name || '<empty>']), stripDuplicateName: false };
      }
    } else if (acc.name.length > 0 && !isPrefixOfDeclaredTool(acc.name)) {
      return { ok: blockNow(controller, [acc.name]), stripDuplicateName: false };
    }

    return { ok: true, stripDuplicateName };
  }

  function validateAllAccumulatorsAtEnd(
    controller: ReadableStreamDefaultController<Uint8Array>,
  ): boolean {
    const offending: string[] = [];
    for (const acc of toolAccumulators.values()) {
      acc.nameComplete = true;
      if (!options.declaredTools.has(acc.name)) {
        offending.push(acc.name.trim() || '<empty>');
      }
    }
    if (offending.length > 0) {
      return blockNow(controller, offending);
    }
    flushPendingFrames(controller);
    return true;
  }

  function containsSuspiciousToolMarkers(rawData: string): boolean {
    return (
      rawData.includes('tool_calls') ||
      rawData.includes('function_call') ||
      rawData.includes('\\u') ||
      rawData.includes('\\U')
    );
  }

  function emitOrBufferOutboundFrame(
    outboundFrame: string,
    controller: ReadableStreamDefaultController<Uint8Array>,
  ): boolean {
    if (hasUnconfirmedAccumulators()) {
      if (pendingFrames.length >= MAX_PENDING_TOOL_HEADER_FRAMES) {
        const pendingNames = Array.from(toolAccumulators.values())
          .filter((acc) => !acc.nameComplete || !options.declaredTools.has(acc.name))
          .map((acc) => acc.name.trim() || '<empty>');
        return blockNow(controller, pendingNames);
      }
      pendingFrames.push(outboundFrame);
      return true;
    }

    flushPendingFrames(controller);
    if (!cancelled) {
      enqueueText(controller, `${outboundFrame}\n\n`);
    }
    return true;
  }

  function inspectParsedSsePayload(
    parsed: OpenAiSsePayload,
    controller: ReadableStreamDefaultController<Uint8Array>,
  ): { readonly ok: boolean; readonly frameMutated: boolean } {
    let frameMutated = false;
    if (
      upstreamModelReturned === null &&
      typeof parsed.model === 'string' &&
      parsed.model.trim().length > 0
    ) {
      upstreamModelReturned = parsed.model.trim();
    }

    if (parsed.error && typeof parsed.error === 'object' && options.errorContext) {
      const errObj = parsed.error;
      const numericCode =
        typeof errObj.status === 'number'
          ? errObj.status
          : typeof errObj.code === 'number'
            ? errObj.code
            : Number(errObj.code);
      const errTypeLower = typeof errObj.type === 'string' ? errObj.type.toLowerCase() : '';
      const errMsg = typeof errObj.message === 'string' ? errObj.message : 'Upstream stream error.';
      const is402 = numericCode === 402 || /balance|insufficient.*credits?/i.test(errMsg);
      const is429 =
        numericCode === 429 ||
        errTypeLower.includes('rate_limit') ||
        /rate[_ ]?limit|429|quota/i.test(errMsg);
      const status = is402 ? 402 : is429 ? 429 : numericCode >= 400 ? numericCode : 502;
      midStreamErrorStatus = status;
      midStreamErrorCode =
        typeof errObj.code === 'string' ? errObj.code : `upstream_${status}`;
      midStreamErrorMessage = errMsg;

      if (!errObj.wireseal) {
        const now = options.errorContext.nowMs ? options.errorContext.nowMs() : Date.now();
        const retryAfterSec = is402 ? 900 : 45;
        errObj.wireseal = {
          code: is402 ? 'upstream_balance_exhausted' : is429 ? 'upstream_rate_limited' : 'model_offline',
          limitType: is402 ? 'balance_exhausted' : is429 ? 'rpm' : 'model_offline',
          ...(options.errorContext.requiredProviders
            ? { requiredProviders: options.errorContext.requiredProviders }
            : {}),
          ...(options.errorContext.connectedProviders
            ? { connectedProviders: options.errorContext.connectedProviders }
            : {}),
          exhaustedProviders: [
            {
              provider: options.errorContext.provider,
              reason: errMsg.slice(0, 160),
              retryAfterSeconds: retryAfterSec,
              cooldownUntilMs: now + retryAfterSec * 1000,
            },
          ],
          suggestedModifiers: [':never-stop'],
        };
        frameMutated = true;
      }
    }

    if (Array.isArray(parsed.choices)) {
      for (let arrIdx = 0; arrIdx < parsed.choices.length; arrIdx++) {
        const choice = parsed.choices[arrIdx];
        if (!choice || typeof choice !== 'object') continue;
        const choiceIdx = typeof choice.index === 'number' ? choice.index : arrIdx;

        const toolCalls = choice.delta?.tool_calls;
        const legacyFnCall = choice.delta?.function_call;
        // JSON.parse does not enforce the delta types. Never pass malformed
        // containers to the client as an uninspected no-tools frame.
        if (
          (toolCalls != null && !Array.isArray(toolCalls)) ||
          (legacyFnCall != null && !isPlainJsonObject(legacyFnCall))
        ) {
          return { ok: blockNow(controller, ['malformed_tool_frame']), frameMutated };
        }
        if (toolCalls) {
          for (const tc of toolCalls) {
            const toolIdx = tc?.index ?? 0;
            if (
              !isPlainJsonObject(tc) || !Number.isSafeInteger(toolIdx) || toolIdx < 0 ||
              (tc.function != null && !isPlainJsonObject(tc.function))
            ) {
              return { ok: blockNow(controller, ['malformed_tool_frame']), frameMutated };
            }
            const res = applyToolDelta(
              `${choiceIdx}:tc:${toolIdx}`,
              choiceIdx,
              tc?.function?.name,
              tc?.function?.arguments,
              controller,
            );
            if (!res.ok) return { ok: false, frameMutated };
            if (res.stripDuplicateName && tc?.function && typeof tc.function === 'object') {
              delete (tc.function as { name?: string }).name;
              frameMutated = true;
            }
          }
        }

        if (legacyFnCall) {
          const res = applyToolDelta(
            `${choiceIdx}:fc`,
            choiceIdx,
            legacyFnCall.name,
            legacyFnCall.arguments,
            controller,
          );
          if (!res.ok) return { ok: false, frameMutated };
          if (res.stripDuplicateName) {
            delete (legacyFnCall as { name?: string }).name;
            frameMutated = true;
          }
        }

        if (typeof choice.finish_reason === 'string' && choice.finish_reason.length > 0) {
          const offending: string[] = [];
          for (const acc of toolAccumulators.values()) {
            if (acc.choiceIdx !== choiceIdx) continue;
            acc.nameComplete = true;
            if (!options.declaredTools.has(acc.name)) {
              offending.push(acc.name.trim() || '<empty>');
            }
          }
          if (offending.length > 0) {
            return { ok: blockNow(controller, offending), frameMutated };
          }
        }
      }
    }

    return { ok: true, frameMutated };
  }

  function processSseFrame(
    frame: string,
    controller: ReadableStreamDefaultController<Uint8Array>,
  ): boolean {
    if (blocked || cancelled || sawDone) return false;

    const lines = frame.split(/\r?\n/);
    const dataLines: string[] = [];
    const nonDataLines: string[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('data:')) {
        dataLines.push(trimmed.slice(5).trim());
      } else {
        nonDataLines.push(line);
      }
    }

    if (dataLines.length === 0) {
      return emitOrBufferOutboundFrame(frame, controller);
    }

    const dataContent = dataLines.join('\n');

    if (dataContent === '[DONE]') {
      if (!validateAllAccumulatorsAtEnd(controller)) {
        return false;
      }
      sawDone = true;
      if (!cancelled) {
        enqueueText(controller, `${frame}\n\n`);
      }
      return false;
    }

    // Fast-path ONLY for single-data-line plain text deltas after upstream model ID is captured,
    // with no tool calls, no error frames, no RFC 8259 \uXXXX JSON key escapes, and no active accumulators.
    const needsParse =
      dataLines.length > 1 ||
      upstreamModelReturned === null ||
      containsSuspiciousToolMarkers(dataContent) ||
      (Boolean(options.errorContext) && dataContent.includes('"error"')) ||
      (toolAccumulators.size > 0 && dataContent.includes('finish_reason'));

    if (!needsParse) {
      return emitOrBufferOutboundFrame(frame, controller);
    }

    try {
      const parsed = JSON.parse(dataContent) as OpenAiSsePayload;
      const inspected = inspectParsedSsePayload(parsed, controller);
      if (!inspected.ok) return false;
      let outboundFrame = frame;
      if (inspected.frameMutated) {
        outboundFrame = [...nonDataLines, `data: ${JSON.stringify(parsed)}`].join('\n');
      }
      return emitOrBufferOutboundFrame(outboundFrame, controller);
    } catch {
      // Multi-data-line SSE frame where combined JSON.parse failed (e.g. multiple independent JSON chunks
      // concatenated in one SSE block without a blank line): parse, inspect, and re-emit EACH `data:` line
      // individually as its own `\n\n`-delimited SSE frame!
      if (dataLines.length > 1) {
        for (let idx = 0; idx < dataLines.length; idx++) {
          const singleData = dataLines[idx]!;
          if (!singleData) continue;
          if (singleData === '[DONE]') {
            if (!validateAllAccumulatorsAtEnd(controller)) {
              return false;
            }
            sawDone = true;
            if (!cancelled) {
              enqueueText(controller, 'data: [DONE]\n\n');
            }
            return false;
          }
          try {
            const singleParsed = JSON.parse(singleData) as OpenAiSsePayload;
            const inspected = inspectParsedSsePayload(singleParsed, controller);
            if (!inspected.ok) return false;
            const prefixLines = idx === 0 && nonDataLines.length > 0 ? nonDataLines : [];
            const payloadLine = inspected.frameMutated
              ? `data: ${JSON.stringify(singleParsed)}`
              : `data: ${singleData}`;
            const subFrame = [...prefixLines, payloadLine].join('\n');
            if (!emitOrBufferOutboundFrame(subFrame, controller)) {
              return false;
            }
          } catch {
            // Fail-closed if any unparseable `data:` line contains tool markers or unicode escapes!
            if (containsSuspiciousToolMarkers(singleData)) {
              return blockNow(controller, ['malformed_tool_frame']);
            }
            const prefixLines = idx === 0 && nonDataLines.length > 0 ? nonDataLines : [];
            if (!emitOrBufferOutboundFrame([...prefixLines, `data: ${singleData}`].join('\n'), controller)) {
              return false;
            }
          }
        }
        return true;
      }

      // Single `data:` line failed JSON.parse: FAIL-CLOSED if it contains tool markers or `\u` escapes!
      if (containsSuspiciousToolMarkers(dataContent)) {
        return blockNow(controller, ['malformed_tool_frame']);
      }
      return emitOrBufferOutboundFrame(frame, controller);
    }
  }

  let finished = false;
  let sawDone = false;
  // Demand-driven pull() backpressure so slow downstream consumers throttle upstream reads cleanly
  const readable = new ReadableStream<Uint8Array>({
    start() {
      if (!cancelled) {
        reader = options.source.getReader();
      }
    },
    async pull(controller) {
      if (cancelled || finished) return;
      if (!reader) {
        reader = options.source.getReader();
      }
      try {
        while (!cancelled && !finished) {
          const { done, value } = await reader.read();
          if (cancelled) return;
          if (done) {
            finished = true;
            const tail = frameSplitter.flush() + decoder.decode();
            if (!blocked && !cancelled && !sawDone && tail.trim().length > 0) {
              processSseFrame(tail.replace(/\r?\n+$/, ''), controller);
            }
            if (!blocked && !cancelled && !sawDone) {
              validateAllAccumulatorsAtEnd(controller);
            }
            await finalizeReport();
            const activeReader = reader;
            reader = null;
            try {
              activeReader?.releaseLock();
            } catch {
              // ignore
            }
            if (!cancelled) {
              controller.close();
            }
            return;
          }

          if (blocked || cancelled || sawDone) {
            finished = true;
            frameSplitter.clear();
            await reader.cancel().catch(() => {});
            await finalizeReport();
            const activeReader = reader;
            reader = null;
            try {
              activeReader?.releaseLock();
            } catch {
              // ignore
            }
            if (!cancelled) {
              controller.close();
            }
            return;
          }

          const frames = frameSplitter.push(decoder.decode(value, { stream: true }));
          const enqueuedBefore = enqueuedCount;
          for (const { frame } of frames) {
            if (cancelled) return;
            if (frame.length === 0) continue;
            const ok = processSseFrame(frame, controller);
            if (!ok) {
              finished = true;
              frameSplitter.clear();
              await reader.cancel().catch(() => {});
              await finalizeReport();
              const activeReader = reader;
              reader = null;
              try {
                activeReader?.releaseLock();
              } catch {
                // ignore
              }
              if (!cancelled) {
                controller.close();
              }
              return;
            }
          }
          if (enqueuedCount > enqueuedBefore) {
            return;
          }
        }
      } catch (err) {
        finished = true;
        const activeReader = reader;
        reader = null;
        try {
          activeReader?.releaseLock();
        } catch {
          // ignore
        }
        const errMsg =
          err instanceof Error ? err.message : 'Upstream stream interrupted unexpectedly.';
        if (!cancelled && options.errorContext) {
          midStreamErrorStatus = 502;
          midStreamErrorCode = 'upstream_stream_error';
          midStreamErrorMessage = errMsg;
        }
        await finalizeReport();
        if (!cancelled) {
          if (options.errorContext) {
            const now = options.errorContext.nowMs ? options.errorContext.nowMs() : Date.now();
            const errPayload = {
              error: {
                type: 'upstream_error',
                code: 'upstream_stream_error',
                message: errMsg,
                wireseal: {
                  code: 'model_offline',
                  limitType: 'cooldown',
                  ...(options.errorContext.requiredProviders
                    ? { requiredProviders: options.errorContext.requiredProviders }
                    : {}),
                  ...(options.errorContext.connectedProviders
                    ? { connectedProviders: options.errorContext.connectedProviders }
                    : {}),
                  exhaustedProviders: [
                    {
                      provider: options.errorContext.provider,
                      reason: errMsg.slice(0, 160),
                      retryAfterSeconds: 30,
                      cooldownUntilMs: now + 30_000,
                    },
                  ],
                  suggestedModifiers: [':never-stop'],
                } satisfies WiresealErrorContext,
              },
            };
            enqueueText(
              controller,
              `data: ${JSON.stringify(errPayload)}\n\ndata: [DONE]\n\n`,
            );
            controller.close();
          } else {
            controller.error(err);
          }
        }
      }
    },
    async cancel(reason) {
      cancelled = true;
      const activeReader = reader;
      if (activeReader) {
        await activeReader.cancel(reason).catch(() => {});
      } else {
        await options.source.cancel(reason).catch(() => {});
      }
      await finalizeReport();
    },
  });

  return { readable, reportPromise };
}
