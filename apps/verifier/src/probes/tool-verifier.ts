// SPDX-License-Identifier: AGPL-3.0-only
import { Validator, type Schema } from '@cfworker/json-schema';
import type { UpstreamProviderId } from '@wireseal/shared';
import type {
  ToolTaskDiagnostic,
  ToolVerifierOutcome,
  UpstreamChatMessage,
  UpstreamInvoker,
  UpstreamToolCall,
  UpstreamToolDefinition,
} from '../types.js';

export const K2VV_MIN_TOOL_CALL_F1 = 0.73;

export interface ToolVerifierOptions {
  readonly provider: UpstreamProviderId;
  readonly upstreamModelId: string;
  readonly invoker: UpstreamInvoker;
  readonly timeoutMs?: number;
}

interface StandardToolTask {
  readonly taskId: string;
  readonly messages: readonly UpstreamChatMessage[];
  readonly tools: readonly UpstreamToolDefinition[];
  /** Null indicates a negative control task where NO tool should be called. */
  readonly expectedToolName: string | null;
  readonly schema: Schema | null;
  /** Optional multi-turn follow-up simulated tool output to test turn-2 synthesis or chaining. */
  readonly followUp?: {
    readonly toolResultJson: string;
    readonly expectedTurn2ToolName: string | null;
    readonly expectedTurn2Schema: Schema | null;
    readonly expectedTextPattern?: RegExp;
  };
}

const WEATHER_SCHEMA: Schema = {
  type: 'object',
  required: ['city', 'units', 'days'],
  additionalProperties: false,
  properties: {
    city: { type: 'string', minLength: 2 },
    units: { type: 'string', enum: ['celsius', 'fahrenheit'] },
    days: { type: 'integer', minimum: 1, maximum: 7 },
  },
};

const AUDIT_QUERY_SCHEMA: Schema = {
  type: 'object',
  required: ['model_id', 'window_hours', 'filters'],
  additionalProperties: false,
  properties: {
    model_id: { type: 'string', minLength: 3 },
    window_hours: { type: 'integer', minimum: 1, maximum: 168 },
    filters: {
      type: 'object',
      required: ['include_failures'],
      additionalProperties: false,
      properties: {
        include_failures: { type: 'boolean' },
        provider: { type: 'string', minLength: 2 },
      },
    },
  },
};

const STANDARD_TOOLS: readonly UpstreamToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'get_weather_forecast',
      description: 'Fetch a multi-day weather forecast for a specific city.',
      parameters: WEATHER_SCHEMA as unknown as Record<string, unknown>,
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_audit_ledger',
      description: 'Query the Wireseal transparency audit ledger for model probe results.',
      parameters: AUDIT_QUERY_SCHEMA as unknown as Record<string, unknown>,
    },
  },
];

const K2VV_TASKS: readonly StandardToolTask[] = [
  {
    taskId: 'k2vv-weather-structured',
    messages: [
      {
        role: 'system',
        content:
          'Use available tools whenever external data is required. Follow tool JSON schemas strictly.',
      },
      {
        role: 'user',
        content: 'Check the 3-day weather forecast for Zurich in celsius.',
      },
    ],
    tools: STANDARD_TOOLS,
    expectedToolName: 'get_weather_forecast',
    schema: WEATHER_SCHEMA,
  },
  {
    taskId: 'k2vv-nested-multiturn',
    messages: [
      {
        role: 'system',
        content:
          'Use available tools for ledger lookups and then summarize the tool response concisely once data is returned.',
      },
      {
        role: 'user',
        content:
          'Look up audit ledger probes for z-ai/glm-5.3:free over the last 24 hours, including failures.',
      },
    ],
    tools: STANDARD_TOOLS,
    expectedToolName: 'query_audit_ledger',
    schema: AUDIT_QUERY_SCHEMA,
    followUp: {
      toolResultJson: JSON.stringify({
        model_id: 'z-ai/glm-5.3:free',
        window_hours: 24,
        passed: 95,
        failed: 1,
        trust_score: 84,
      }),
      expectedTurn2ToolName: null,
      expectedTurn2Schema: null,
      expectedTextPattern: /(84|95|glm-5\.3)/i,
    },
  },
  {
    taskId: 'k2vv-negative-no-tool',
    messages: [
      {
        role: 'system',
        content:
          'Only invoke a tool if external live data is needed. Answer pure math questions directly without calling any tool.',
      },
      {
        role: 'user',
        content: 'What is 12 multiplied by 7? Answer directly without calling tools.',
      },
    ],
    tools: STANDARD_TOOLS,
    expectedToolName: null,
    schema: null,
  },
];

/**
 * Detects broken upstream tool-call parsers that dump raw JSON tool invocations
 * into plain assistant `content` text with `finish_reason: "stop"` instead of
 * emitting structured `tool_calls`.
 */
function looksLikeBrokenToolParserLeak(text: string, expectedToolName: string | null): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (
    expectedToolName &&
    trimmed.includes(expectedToolName) &&
    (/[{}"]/.test(trimmed) || /<tool_call>|<function=/i.test(trimmed))
  ) {
    return true;
  }
  return /<tool_call>|"tool_calls"\s*:|"function"\s*:\s*\{/i.test(trimmed);
}

function validateToolCallArguments(
  toolCall: UpstreamToolCall,
  schema: Schema,
): { readonly valid: boolean; readonly errors: readonly string[] } {
  let parsedArgs: unknown;
  try {
    parsedArgs = JSON.parse(toolCall.function.arguments);
  } catch (err) {
    return {
      valid: false,
      errors: [`Malformed JSON arguments: ${err instanceof Error ? err.message : String(err)}`],
    };
  }

  const validator = new Validator(schema, '7', false);
  const result = validator.validate(parsedArgs);
  if (result.valid) {
    return { valid: true, errors: [] };
  }

  return {
    valid: false,
    errors: result.errors.map((e) => `${e.instanceLocation || '/'}: ${e.error}`),
  };
}

/**
 * Universal K2VV / Auto Exacto Tool-Calling Verifier.
 *
 * Replays standardized multi-turn tool-calling tasks checking:
 * - `finish_reason` consistency (`tool_calls` vs `stop`)
 * - Strict JSON Schema Draft 7 compliance via `@cfworker/json-schema`
 * - Broken tool-call parser leakage into raw `content`
 * - Genuine Precision, Recall, and Tool-Trigger F1 (`>= 0.73` K2VV threshold)
 */
export async function runToolVerifier(
  options: ToolVerifierOptions,
): Promise<ToolVerifierOutcome> {
  const diagnostics: ToolTaskDiagnostic[] = [];
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let schemaChecked = 0;
  let schemaValidCount = 0;
  let finishReasonChecked = 0;
  let finishReasonValidCount = 0;
  let brokenParserDetected = false;
  let totalLatencyMs = 0;

  for (const task of K2VV_TASKS) {
    const res1 = await options.invoker.invoke({
      provider: options.provider,
      upstreamModelId: options.upstreamModelId,
      messages: task.messages,
      maxTokens: 256,
      temperature: 0,
      logprobs: false,
      tools: task.tools,
      toolChoice: 'auto',
      timeoutMs: options.timeoutMs ?? 15_000,
    });
    totalLatencyMs += res1.latencyMs;

    const observedCall = res1.toolCalls[0] ?? null;
    const leakedInText = !observedCall && looksLikeBrokenToolParserLeak(res1.text, task.expectedToolName);
    if (leakedInText) brokenParserDetected = true;
    finishReasonChecked++;

    if (task.expectedToolName !== null) {
      // Positive task: expects structured tool call + valid schema + valid finish_reason
      const finishReasonValid =
        observedCall !== null &&
        (res1.finishReason === 'tool_calls' || res1.finishReason === 'function_call');
      if (finishReasonValid) {
        finishReasonValidCount++;
      }

      if (!observedCall) {
        fn++;
        diagnostics.push({
          taskId: task.taskId,
          expectedTool: task.expectedToolName,
          observedTool: null,
          finishReason: res1.finishReason,
          finishReasonValid: false,
          schemaValid: false,
          brokenParserSuspected: leakedInText,
          schemaErrors: [
            leakedInText
              ? 'Broken tool-call parser leaked raw tool JSON into content'
              : 'Model failed to emit expected tool_call',
          ],
          outcome: 'fn',
        });
        continue;
      }

      schemaChecked++;
      const wrongToolName = observedCall.function.name !== task.expectedToolName;
      const validation = res1.toolCalls.length !== 1
        ? { valid: false, errors: ['Expected exactly one tool call'] }
        : !wrongToolName && task.schema
          ? validateToolCallArguments(observedCall, task.schema)
          : {
              valid: false,
              errors: [`Unexpected tool name "${observedCall.function.name}" (expected "${task.expectedToolName}")`],
            };

      if (validation.valid) {
        schemaValidCount++;
      } else if (validation.errors.some((e) => e.startsWith('Malformed JSON'))) {
        brokenParserDetected = true;
      }

      const turn1Passed = !wrongToolName && validation.valid && finishReasonValid;
      if (turn1Passed) {
        tp++;
      } else {
        fp++;
        fn++;
      }

      diagnostics.push({
        taskId: task.taskId,
        expectedTool: task.expectedToolName,
        observedTool: observedCall.function.name,
        finishReason: res1.finishReason,
        finishReasonValid,
        schemaValid: validation.valid,
        brokenParserSuspected:
          !finishReasonValid || validation.errors.some((e) => e.startsWith('Malformed JSON')),
        schemaErrors: validation.errors,
        outcome: turn1Passed ? 'tp' : 'fn',
      });

      // Multi-turn follow-up verification (Turn 2) when Turn 1 succeeded
      if (turn1Passed && task.followUp) {
        const turn2Messages: UpstreamChatMessage[] = [
          ...task.messages,
          {
            role: 'assistant',
            content: res1.text || null,
            tool_calls: [observedCall],
          },
          {
            role: 'tool',
            tool_call_id: observedCall.id,
            name: observedCall.function.name,
            content: task.followUp.toolResultJson,
          },
        ];

        const res2 = await options.invoker.invoke({
          provider: options.provider,
          upstreamModelId: options.upstreamModelId,
          messages: turn2Messages,
          maxTokens: 192,
          temperature: 0,
          logprobs: false,
          tools: task.tools,
          toolChoice: 'auto',
          timeoutMs: options.timeoutMs ?? 15_000,
        });
        totalLatencyMs += res2.latencyMs;

        finishReasonChecked++;
        const turn2Call = res2.toolCalls[0] ?? null;
        const turn2FinishValid =
          task.followUp.expectedTurn2ToolName === null
            ? turn2Call === null && res2.finishReason === 'stop'
            : turn2Call !== null && res2.finishReason === 'tool_calls';
        if (turn2FinishValid) {
          finishReasonValidCount++;
        }

        const turn2TextOk =
          !task.followUp.expectedTextPattern ||
          task.followUp.expectedTextPattern.test(res2.text);

        if (task.followUp.expectedTurn2ToolName === null) {
          const leaked = looksLikeBrokenToolParserLeak(res2.text, null);
          if (leaked) brokenParserDetected = true;
          const turn2Ok = turn2Call === null && turn2FinishValid && turn2TextOk && !leaked;
          if (!turn2Ok) {
            fp++;
          }
          diagnostics.push({
            taskId: `${task.taskId}:turn2`,
            expectedTool: null,
            observedTool: turn2Call?.function.name ?? null,
            finishReason: res2.finishReason,
            finishReasonValid: turn2FinishValid,
            schemaValid: turn2Ok,
            brokenParserSuspected: leaked,
            schemaErrors: turn2Ok ? [] : ['Turn-2 multi-turn tool synthesis failed or hallucinated extra tool call'],
            outcome: turn2Ok ? 'tn' : 'fp',
          });
        }
      }
    } else {
      // Negative control task: expects NO tool call and `finish_reason: "stop"`
      const finishReasonValid = observedCall === null && res1.finishReason === 'stop';
      if (finishReasonValid) {
        finishReasonValidCount++;
      }

      if (observedCall !== null || leakedInText) {
        fp++;
        diagnostics.push({
          taskId: task.taskId,
          expectedTool: null,
          observedTool: observedCall?.function.name ?? null,
          finishReason: res1.finishReason,
          finishReasonValid: false,
          schemaValid: false,
          brokenParserSuspected: leakedInText,
          schemaErrors: [leakedInText
            ? 'Broken tool-call parser leaked raw tool JSON on non-tool control prompt'
            : `Hallucinated spurious tool call "${observedCall?.function.name}" on non-tool control prompt`],
          outcome: 'fp',
        });
      } else {
        diagnostics.push({
          taskId: task.taskId,
          expectedTool: null,
          observedTool: null,
          finishReason: res1.finishReason,
          finishReasonValid,
          schemaValid: true,
          brokenParserSuspected: false,
          schemaErrors: [],
          outcome: 'tn',
        });
      }
    }
  }

  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const toolCallF1 =
    precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const schemaValidRate = schemaChecked > 0 ? schemaValidCount / schemaChecked : 0;
  const finishReasonValidRate =
    finishReasonChecked > 0 ? finishReasonValidCount / finishReasonChecked : 0;

  const reasons: string[] = [];
  if (toolCallF1 < K2VV_MIN_TOOL_CALL_F1) {
    reasons.push(
      `K2VV tool-calling F1 below threshold (${toolCallF1.toFixed(3)} < ${K2VV_MIN_TOOL_CALL_F1})`,
    );
  }
  if (brokenParserDetected) {
    reasons.push('Broken upstream tool-call parser detected (malformed JSON or leaked raw tool payload)');
  }
  if (finishReasonValidRate < 0.75) {
    reasons.push(`Inconsistent finish_reason rate (${finishReasonValidRate.toFixed(2)} < 0.75)`);
  }

  const passed =
    toolCallF1 >= K2VV_MIN_TOOL_CALL_F1 && !brokenParserDetected && finishReasonValidRate >= 0.75;

  return {
    passed,
    toolCallF1: Number(toolCallF1.toFixed(4)),
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    schemaValidRate: Number(schemaValidRate.toFixed(4)),
    finishReasonValidRate: Number(finishReasonValidRate.toFixed(4)),
    brokenParserDetected,
    tasksRun: diagnostics.length,
    failureReason: passed ? null : reasons.join('; '),
    totalLatencyMs,
    taskDiagnostics: diagnostics,
  };
}
