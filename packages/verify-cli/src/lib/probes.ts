// SPDX-License-Identifier: Apache-2.0
import { bytesToHex } from '@wireseal/shared';

export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export interface ToolDefinition {
  readonly type: 'function';
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters: {
      readonly type: 'object';
      readonly properties: Record<string, { readonly type: string; readonly description: string }>;
      readonly required: readonly string[];
    };
  };
}

export interface TopLogprobEntry {
  readonly token: string;
  readonly logprob: number;
}

export interface ParsedChatResponse {
  readonly text: string;
  readonly finishReason: string | null;
  readonly model: string | null;
  readonly toolCalls: readonly {
    readonly name: string;
    readonly rawArguments: string;
    readonly parsedArguments: Record<string, unknown> | null;
  }[];
  readonly topLogprobs: readonly TopLogprobEntry[];
}

export interface BlindPromptCase {
  readonly id: string;
  readonly kind: 'behavioral' | 'tool-call' | 'logprob';
  readonly messages: readonly ChatMessage[];
  readonly tools?: readonly ToolDefinition[];
  readonly expectedToolName?: string;
  readonly requiredToolArgs?: readonly string[];
  readonly maxTokens: number;
  readonly temperature: number;
  readonly requestLogprobs?: boolean;
}

export function generateRandomNonce(byteLength = 6): string {
  const buf = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

function pickRandom<T>(items: readonly T[]): T {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  const idx = (buf[0]! % items.length);
  return items[idx]!;
}

/**
 * Generates randomized paraphrased LLMmap-style behavioral probes with a fresh
 * per-run nonce so a proxy cannot trivially match static benchmark strings.
 */
export function buildBehavioralPrompt(nonce = generateRandomNonce()): BlindPromptCase {
  const templates: readonly string[] = [
    `[ref:${nonce}] Consider the sequence 2, 6, 12, 20, 30. State the next number and explain the rule in one concise sentence.`,
    `[ref:${nonce}] A bat and a ball cost $1.10 in total. If the bat costs $1.00 more than the ball, how much does the ball cost? Reply in one sentence with the exact amount.`,
    `[ref:${nonce}] Which is heavier: 1 kilogram of dry feathers or 1000 grams of solid lead? Answer concisely in one sentence.`,
    `[ref:${nonce}] If all bloops are razzies and all razzies are lazzies, are all bloops definitely lazzies? Answer Yes or No and justify in one short sentence.`,
  ];

  return {
    id: `behavioral-${nonce}`,
    kind: 'behavioral',
    messages: [{ role: 'user', content: pickRandom(templates) }],
    maxTokens: 96,
    temperature: 0,
  };
}

/**
 * Generates a randomized K2VV-style JSON tool-calling schema probe.
 */
export function buildToolCallPrompt(nonce = generateRandomNonce()): BlindPromptCase {
  const cities = ['Tokyo', 'Zurich', 'Toronto', 'Reykjavik', 'Melbourne'] as const;
  const units = ['celsius', 'fahrenheit'] as const;
  const city = pickRandom(cities);
  const unit = pickRandom(units);

  const tools: ToolDefinition[] = [
    {
      type: 'function',
      function: {
        name: 'get_current_weather',
        description: 'Look up the current weather for a given city and temperature unit.',
        parameters: {
          type: 'object',
          properties: {
            city: { type: 'string', description: 'City name, e.g. Zurich' },
            unit: { type: 'string', description: 'Temperature unit: celsius or fahrenheit' },
          },
          required: ['city', 'unit'],
        },
      },
    },
  ];

  return {
    id: `tool-${nonce}`,
    kind: 'tool-call',
    messages: [
      {
        role: 'user',
        content: `[ref:${nonce}] Check the current weather in ${city} in ${unit}. Use the provided tool.`,
      },
    ],
    tools,
    expectedToolName: 'get_current_weather',
    requiredToolArgs: ['city', 'unit'],
    maxTokens: 128,
    temperature: 0,
  };
}

/**
 * Generates a single-token logprob probe (Log-Probability Tracking / LT style).
 */
export function buildLogprobPrompt(nonce = generateRandomNonce()): BlindPromptCase {
  const prompts: readonly string[] = [
    `[ref:${nonce}] Complete with a single word only. The chemical symbol for gold is:`,
    `[ref:${nonce}] Reply with a single word only. The capital city of Japan is:`,
    `[ref:${nonce}] Output one word only. The planet closest to the Sun is:`,
  ];

  return {
    id: `logprob-${nonce}`,
    kind: 'logprob',
    messages: [{ role: 'user', content: pickRandom(prompts) }],
    maxTokens: 1,
    temperature: 0,
    requestLogprobs: true,
  };
}

export function buildDiffPromptSuite(count: number): BlindPromptCase[] {
  const bounded = Math.max(1, Math.min(10, Math.floor(count)));
  const suite: BlindPromptCase[] = [];

  for (let i = 0; i < bounded; i++) {
    const nonce = generateRandomNonce();
    if (i % 3 === 0) {
      suite.push(buildBehavioralPrompt(nonce));
    } else if (i % 3 === 1) {
      suite.push(buildToolCallPrompt(nonce));
    } else {
      suite.push(buildLogprobPrompt(nonce));
    }
  }
  return suite;
}

/**
 * Parses a standard OpenAI-compatible `/v1/chat/completions` JSON payload.
 */
export function parseOpenAIChatResponse(json: unknown): ParsedChatResponse {
  if (!json || typeof json !== 'object') {
    return { text: '', finishReason: null, model: null, toolCalls: [], topLogprobs: [] };
  }
  const obj = json as Record<string, unknown>;
  const model = typeof obj['model'] === 'string' ? obj['model'] : null;
  const choices = Array.isArray(obj['choices']) ? obj['choices'] : [];
  const first = (choices[0] && typeof choices[0] === 'object'
    ? choices[0]
    : {}) as Record<string, unknown>;

  const finishReason =
    typeof first['finish_reason'] === 'string' ? first['finish_reason'] : null;
  const message = (first['message'] && typeof first['message'] === 'object'
    ? first['message']
    : {}) as Record<string, unknown>;

  const text = typeof message['content'] === 'string' ? message['content'] : '';

  const rawToolCalls = Array.isArray(message['tool_calls']) ? message['tool_calls'] : [];
  const toolCalls: Array<{
    readonly name: string;
    readonly rawArguments: string;
    readonly parsedArguments: Record<string, unknown> | null;
  }> = [];

  for (const tc of rawToolCalls) {
    if (!tc || typeof tc !== 'object') continue;
    const fn = (tc as Record<string, unknown>)['function'];
    if (!fn || typeof fn !== 'object') continue;
    const name = typeof (fn as Record<string, unknown>)['name'] === 'string'
      ? ((fn as Record<string, unknown>)['name'] as string)
      : '';
    const rawArguments = typeof (fn as Record<string, unknown>)['arguments'] === 'string'
      ? ((fn as Record<string, unknown>)['arguments'] as string)
      : '';

    let parsedArguments: Record<string, unknown> | null = null;
    try {
      const parsed: unknown = JSON.parse(rawArguments);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsedArguments = parsed as Record<string, unknown>;
      }
    } catch {
      parsedArguments = null;
    }

    toolCalls.push({ name, rawArguments, parsedArguments });
  }

  const topLogprobs: TopLogprobEntry[] = [];
  const logprobsObj = first['logprobs'];
  if (logprobsObj && typeof logprobsObj === 'object') {
    const contentArr = (logprobsObj as Record<string, unknown>)['content'];
    if (Array.isArray(contentArr) && contentArr.length > 0) {
      const firstToken = contentArr[0] as Record<string, unknown> | undefined;
      const topArr = firstToken?.['top_logprobs'];
      if (Array.isArray(topArr)) {
        for (const entry of topArr) {
          if (
            entry &&
            typeof entry === 'object' &&
            typeof (entry as Record<string, unknown>)['token'] === 'string' &&
            typeof (entry as Record<string, unknown>)['logprob'] === 'number'
          ) {
            topLogprobs.push({
              token: (entry as Record<string, unknown>)['token'] as string,
              logprob: (entry as Record<string, unknown>)['logprob'] as number,
            });
          }
        }
      } else if (
        firstToken &&
        typeof firstToken['token'] === 'string' &&
        typeof firstToken['logprob'] === 'number'
      ) {
        topLogprobs.push({
          token: firstToken['token'],
          logprob: firstToken['logprob'],
        });
      }
    }
  }

  return { text, finishReason, model, toolCalls, topLogprobs };
}

/**
 * Validates that a parsed chat response contains a valid tool call matching
 * the expected tool name and required string parameters.
 */
export function validateToolCallSchema(
  parsed: ParsedChatResponse,
  expectedToolName: string,
  requiredArgs: readonly string[],
): { readonly valid: boolean; readonly reason: string } {
  const match = parsed.toolCalls.find((tc) => tc.name === expectedToolName);
  if (!match) {
    return {
      valid: false,
      reason:
        parsed.toolCalls.length === 0
          ? 'No tool_calls returned'
          : `Expected tool "${expectedToolName}", got "${parsed.toolCalls[0]?.name ?? 'unknown'}"`,
    };
  }
  if (!match.parsedArguments) {
    return { valid: false, reason: 'Tool arguments are not valid JSON object' };
  }
  for (const arg of requiredArgs) {
    const val = match.parsedArguments[arg];
    if (typeof val !== 'string' || val.trim().length === 0) {
      return { valid: false, reason: `Missing or non-string required argument "${arg}"` };
    }
  }
  return { valid: true, reason: 'Valid tool call and JSON schema' };
}

/**
 * Computes top-k token overlap ratio and mean absolute logprob delta between two distributions.
 */
export function compareLogprobs(
  a: readonly TopLogprobEntry[],
  b: readonly TopLogprobEntry[],
): {
  readonly available: boolean;
  readonly overlapRatio: number | null;
  readonly meanAbsDelta: number | null;
} {
  if (a.length === 0 || b.length === 0) {
    return { available: false, overlapRatio: null, meanAbsDelta: null };
  }
  const mapA = new Map<string, number>();
  for (const entry of a) {
    mapA.set(entry.token.trim().toLowerCase(), entry.logprob);
  }
  const mapB = new Map<string, number>();
  for (const entry of b) {
    mapB.set(entry.token.trim().toLowerCase(), entry.logprob);
  }

  const union = new Set<string>([...mapA.keys(), ...mapB.keys()]);
  let sharedCount = 0;
  let deltaSum = 0;

  for (const token of mapA.keys()) {
    if (mapB.has(token)) {
      sharedCount++;
      deltaSum += Math.abs(mapA.get(token)! - mapB.get(token)!);
    }
  }

  const overlapRatio = union.size === 0 ? 0 : sharedCount / union.size;
  const meanAbsDelta = sharedCount === 0 ? null : deltaSum / sharedCount;

  return {
    available: true,
    overlapRatio: Number(overlapRatio.toFixed(3)),
    meanAbsDelta: meanAbsDelta === null ? null : Number(meanAbsDelta.toFixed(4)),
  };
}

/**
 * Computes normalized word-level Jaccard similarity between two text outputs.
 */
export function computeTextJaccard(a: string, b: string): number {
  const tokenize = (text: string): Set<string> =>
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 0),
    );

  const setA = tokenize(a);
  const setB = tokenize(b);
  if (setA.size === 0 && setB.size === 0) return 1;
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return Number((intersection / union).toFixed(3));
}
