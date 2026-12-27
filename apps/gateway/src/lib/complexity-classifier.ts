// SPDX-License-Identifier: AGPL-3.0-only
import type { RouteComplexityTier } from '@wireseal/shared';
import {
  isNormalizedFunctionTool,
  type NormalizedMessage,
  type NormalizedToolDefinition,
  type ReasoningEffort,
} from './upstreams/types.js';

export interface PromptComplexityInput {
  readonly messages: readonly NormalizedMessage[];
  readonly tools?: readonly NormalizedToolDefinition[];
  readonly reasoningEffort?: ReasoningEffort;
  readonly thinkingBudgetTokens?: number;
}

export interface PromptComplexityResult {
  readonly tier: RouteComplexityTier;
  readonly reason: string;
  readonly requiresVision: boolean;
  readonly estimatedInputTokens: number;
}

const CODE_FENCE_REGEX = /```/;
const DIFF_GIT_REGEX = /(?:^|\n)(?:diff --git\s+|---\s+a\/|\+\+\+\s+b\/|@@\s+-\d+)/;
const STACKTRACE_REGEX =
  /(?:Traceback \(most recent call last\)|^\s*at\s+\S+\s+\([^)]+:\d+:\d+\)|^\s*at\s+\S+:\d+:\d+|(?:TypeError|ReferenceError|SyntaxError|RangeError|RuntimeError|ValueError|NullPointerException|panic:|fatal error:))/m;
const MULTI_FILE_PATH_REGEX =
  /\b(?:[\w.-]+\/)+[\w.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|cpp|c|h|hpp|cs|rb|php|sql|yaml|yml|toml|json|md)\b/g;
const FRONTIER_REASONING_REGEX =
  /\b(?:prove|proof|theorem|architecture|architectural|refactor|refactoring|race condition|deadlock|optimize|optimization|formal verification|security audit|threat model|distributed consensus|time complexity|space complexity|root cause|migration plan)\b/i;

const TRIVIAL_MAX_TOKENS = 150;
const FRONTIER_LONG_CONTEXT_TOKENS = 3000;
const FRONTIER_THINKING_BUDGET = 4096;

/**
 * Pure deterministic `<0.5ms` prompt complexity classifier for `wireseal/auto` and
 * `wireseal/auto-code`. Performs zero network calls and zero external I/O.
 *
 * Strictly NEVER used to override pinned canonical model IDs (Zero-Silent-Swap invariant).
 */
export function classifyPromptComplexity(input: PromptComplexityInput): PromptComplexityResult {
  let requiresVision = false;
  let totalChars = 0;
  let toolTurnDepth = 0;
  let hasCodeFence = false;
  let hasDiffGit = false;
  let hasStacktrace = false;
  let hasFrontierReasoningTrigger = false;
  const distinctFiles = new Set<string>();

  const inspectSignals = (text: string): void => {
    if (!text) return;

    if (!hasCodeFence && CODE_FENCE_REGEX.test(text)) {
      hasCodeFence = true;
    }
    if (!hasDiffGit && DIFF_GIT_REGEX.test(text)) {
      hasDiffGit = true;
    }
    if (!hasStacktrace && STACKTRACE_REGEX.test(text)) {
      hasStacktrace = true;
    }
    if (!hasFrontierReasoningTrigger && FRONTIER_REASONING_REGEX.test(text)) {
      hasFrontierReasoningTrigger = true;
    }
    if (distinctFiles.size < 3) {
      // Bound regex scanning for ultra-large prompts to keep classification <0.5ms
      const slice = text.length > 16_000 ? text.slice(0, 16_000) : text;
      MULTI_FILE_PATH_REGEX.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = MULTI_FILE_PATH_REGEX.exec(slice)) !== null) {
        distinctFiles.add(match[0]);
        if (distinctFiles.size >= 3) break;
      }
    }
  };

  // Measure total context size and tool-turn depth across the full conversation,
  // while scanning content complexity signals across the recent conversation window
  // (up to last 3 non-system messages + tool schemas) so short follow-ups like
  // "Yes, apply that fix" after a diff/tool loop don't falsely downgrade from frontier
  // and verbose system prompts don't falsely escalate trivial turns.
  const nonSystemMessages: NormalizedMessage[] = [];
  for (const msg of input.messages) {
    if (msg.role !== 'system') {
      nonSystemMessages.push(msg);
    }
    if (msg.role === 'tool') {
      toolTurnDepth++;
    }
    if (msg.tool_calls && msg.tool_calls.length > 0) {
      toolTurnDepth += msg.tool_calls.length;
      for (const tc of msg.tool_calls) {
        totalChars += tc.function.name.length + tc.function.arguments.length;
      }
    }

    if (typeof msg.content === 'string') {
      totalChars += msg.content.length;
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part.type === 'text') {
          totalChars += part.text.length;
        } else if (part.type === 'image_url' || part.type === 'video_url') {
          totalChars += 1024;
        } else if (part.type === 'input_audio') {
          totalChars += 512;
        }
      }
    }
  }

  const recentWindow = (
    nonSystemMessages.length > 0 ? nonSystemMessages : input.messages
  ).slice(-3);

  for (const msg of recentWindow) {
    if (msg.tool_calls && msg.tool_calls.length > 0) {
      for (const tc of msg.tool_calls) {
        inspectSignals(tc.function.arguments);
      }
    }
    if (typeof msg.content === 'string') {
      inspectSignals(msg.content);
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part.type === 'text') {
          inspectSignals(part.text);
        } else if (part.type === 'image_url' || part.type === 'video_url') {
          requiresVision = true;
        }
      }
    }
  }

  const toolCount = input.tools?.length ?? 0;
  if (input.tools) {
    for (const tool of input.tools) {
      if (isNormalizedFunctionTool(tool)) {
        totalChars += tool.function.name.length + (tool.function.description?.length ?? 0);
        if (tool.function.parameters) {
          try {
            totalChars += JSON.stringify(tool.function.parameters).length;
          } catch {
            // ignore non-serializable parameters
          }
        }
      } else {
        totalChars += (tool.name?.length ?? tool.type.length) + (tool.description?.length ?? 0);
        if (tool.parameters) {
          try {
            totalChars += JSON.stringify(tool.parameters).length;
          } catch {
            // ignore non-serializable parameters
          }
        }
      }
    }
  }

  const estimatedInputTokens = Math.max(1, Math.ceil(totalChars / 4));
  const thinkingBudget = input.thinkingBudgetTokens ?? 0;

  // === Frontier tier signals ===
  if (input.reasoningEffort === 'high' || thinkingBudget >= FRONTIER_THINKING_BUDGET) {
    return {
      tier: 'frontier',
      reason: 'explicit_high_reasoning',
      requiresVision,
      estimatedInputTokens,
    };
  }

  if (toolCount >= 4 || toolTurnDepth >= 3) {
    return {
      tier: 'frontier',
      reason: 'agentic_multi_tool_loop',
      requiresVision,
      estimatedInputTokens,
    };
  }

  if (hasDiffGit) {
    return {
      tier: 'frontier',
      reason: 'git_diff_review',
      requiresVision,
      estimatedInputTokens,
    };
  }

  if (distinctFiles.size >= 2) {
    return {
      tier: 'frontier',
      reason: 'multi_file_engineering',
      requiresVision,
      estimatedInputTokens,
    };
  }

  if (hasFrontierReasoningTrigger) {
    return {
      tier: 'frontier',
      reason: 'reasoning_trigger_detected',
      requiresVision,
      estimatedInputTokens,
    };
  }

  if (hasCodeFence && hasStacktrace) {
    return {
      tier: 'frontier',
      reason: 'deep_stacktrace_debugging',
      requiresVision,
      estimatedInputTokens,
    };
  }

  if (estimatedInputTokens >= FRONTIER_LONG_CONTEXT_TOKENS) {
    return {
      tier: 'frontier',
      reason: 'long_context_payload',
      requiresVision,
      estimatedInputTokens,
    };
  }

  // === Standard tier signals ===
  if (toolCount > 0 || toolTurnDepth > 0) {
    return {
      tier: 'standard',
      reason: 'tool_calling_task',
      requiresVision,
      estimatedInputTokens,
    };
  }

  if (hasStacktrace) {
    return {
      tier: 'standard',
      reason: 'stacktrace_debugging',
      requiresVision,
      estimatedInputTokens,
    };
  }

  if (hasCodeFence) {
    return {
      tier: 'standard',
      reason: 'code_block_prompt',
      requiresVision,
      estimatedInputTokens,
    };
  }

  if (input.reasoningEffort === 'medium' || thinkingBudget > 0) {
    return {
      tier: 'standard',
      reason: 'moderate_reasoning_effort',
      requiresVision,
      estimatedInputTokens,
    };
  }

  if (requiresVision) {
    return {
      tier: 'standard',
      reason: 'multimodal_vision_input',
      requiresVision,
      estimatedInputTokens,
    };
  }

  if (estimatedInputTokens >= TRIVIAL_MAX_TOKENS || input.messages.length >= 4) {
    return {
      tier: 'standard',
      reason: 'medium_prompt_or_multi_turn',
      requiresVision,
      estimatedInputTokens,
    };
  }

  // === Trivial tier ===
  return {
    tier: 'trivial',
    reason: 'short_simple_prompt',
    requiresVision,
    estimatedInputTokens,
  };
}
