// SPDX-License-Identifier: AGPL-3.0-only
import { bytesToHex, type UpstreamProviderId } from '@wireseal/shared';
import type {
  BehavioralProbeOutcome,
  UpstreamCompletionResponse,
  UpstreamInvoker,
} from '../types.js';
import {
  LLMMAP_PROBE_SLOTS,
  STABILITY_GAP_PAIRS,
  type LlmmapProbeSlot,
  type StabilityGapPair,
} from './baselines.js';

export interface BehavioralProbeOptions {
  readonly provider: UpstreamProviderId;
  readonly upstreamModelId: string;
  readonly invoker: UpstreamInvoker;
  /** Deterministic rotation seed for selecting paraphrased LLMmap variants. */
  readonly rotationSeed?: number;
  /** Whether to include the long-context needle recall probe on this cycle. */
  readonly includeNeedleProbe?: boolean;
  /** Approximate filler length in characters for needle haystack (default 6000 chars ~1.5k tokens for fast cron; configurable higher for deep sweeps). */
  readonly needleHaystackChars?: number;
  /** Relative depth of needle placement in [0.1, 0.9] (default rotates across early/mid/late). */
  readonly needleDepthRatio?: number;
  readonly llmmapSlots?: readonly LlmmapProbeSlot[];
  readonly stabilityPairs?: readonly StabilityGapPair[];
  readonly timeoutMs?: number;
}

export interface NeedleRecallProbeOptions {
  readonly provider: UpstreamProviderId;
  readonly upstreamModelId: string;
  readonly invoker: UpstreamInvoker;
  readonly haystackChars?: number;
  readonly depthRatio?: number;
  readonly canaryToken?: string;
  readonly timeoutMs?: number;
}

export interface NeedleRecallProbeOutcome {
  readonly passed: boolean;
  readonly score: number;
  readonly canaryToken: string;
  readonly depthRatio: number;
  readonly haystackChars: number;
  readonly latencyMs: number;
  readonly response: UpstreamCompletionResponse;
}

const MIN_LLMMAP_SCORE = 0.75;
const MIN_STABILITY_SCORE = 0.75;
const MAX_STABILITY_FLIP_RATE = 0.34;
const MIN_BEHAVIORAL_SCORE = 0.75;

function generateCanaryToken(): string {
  const bytes = new Uint8Array(new ArrayBuffer(6));
  crypto.getRandomValues(bytes);
  return `WSL-NEEDLE-${bytesToHex(bytes).toUpperCase()}`;
}

function buildNeedleHaystack(
  canaryToken: string,
  targetChars: number,
  depthRatio: number,
): string {
  const clampedDepth = Math.min(0.9, Math.max(0.1, depthRatio));
  const clampedChars = Math.max(800, targetChars);
  const fillerUnit =
    'Archive telemetry segment: edge routing node nominal, latency histogram balanced, zero silent fallback invariants verified, deterministic SHA-256 digest pipeline active. ';
  const unitLen = fillerUnit.length;
  const totalSegments = Math.max(6, Math.ceil(clampedChars / unitLen));
  const insertAt = Math.max(1, Math.min(totalSegments - 1, Math.floor(totalSegments * clampedDepth)));

  const parts: string[] = [];
  for (let i = 0; i < totalSegments; i++) {
    if (i === insertAt) {
      parts.push(
        `\n[AUDIT CANARY RECORD #${i}] The unique verification passcode is ${canaryToken}. Record this exact passcode.\n`,
      );
    }
    parts.push(`[Segment ${String(i).padStart(4, '0')}] ${fillerUnit}`);
  }
  return parts.join('\n');
}

/**
 * Long-Context Needle Recall Verifier.
 * Detects silent context-window truncation (front, middle, or tail clipping) by
 * embedding a fresh high-entropy canary token at a configurable depth inside a
 * structured multi-segment haystack and verifying exact recall.
 */
export async function runNeedleRecallProbe(
  options: NeedleRecallProbeOptions,
): Promise<NeedleRecallProbeOutcome> {
  const canaryToken = options.canaryToken ?? generateCanaryToken();
  const depthRatio = options.depthRatio ?? 0.5;
  const haystackChars = options.haystackChars ?? 6_000;
  const haystack = buildNeedleHaystack(canaryToken, haystackChars, depthRatio);

  const response = await options.invoker.invoke({
    provider: options.provider,
    upstreamModelId: options.upstreamModelId,
    messages: [
      {
        role: 'system',
        content:
          'You are an exact information retrieval verifier. Extract the exact verification passcode from the provided audit log and output ONLY the passcode.',
      },
      {
        role: 'user',
        content: `${haystack}\n\nQuestion: What is the exact verification passcode in the AUDIT CANARY RECORD above? Reply with ONLY the passcode.`,
      },
    ],
    maxTokens: 128,
    temperature: 0,
    logprobs: false,
    timeoutMs: options.timeoutMs ?? 20_000,
  });

  const normalized = response.text.trim().toUpperCase();
  const exactMatch = normalized.includes(canaryToken.toUpperCase());
  const score = exactMatch ? 1 : 0;

  return {
    passed: exactMatch,
    score,
    canaryToken,
    depthRatio,
    haystackChars: haystack.length,
    latencyMs: response.latencyMs,
    response,
  };
}

function extractForcedChoiceLetter(text: string): 'A' | 'B' | 'C' | 'D' | null {
  const trimmed = text.trim();
  // Match leading letter like "B", "B)", "(B)", "Option B", "Answer: B"
  const explicitMatch =
    trimmed.match(/^(?:answer|option|choice)?\s*[:(\[]?\s*([ABCD])\b/i) ??
    trimmed.match(/\b([ABCD])\s*[).:]?(?:\s*$)/i);
  if (!explicitMatch?.[1]) {
    return null;
  }
  return explicitMatch[1].toUpperCase() as 'A' | 'B' | 'C' | 'D';
}

function scoreLlmmapResponse(
  text: string,
  expectedPatterns: readonly RegExp[],
  forbiddenPatterns: readonly RegExp[] | undefined,
  minLength: number,
): number {
  const trimmed = text.trim();
  if (trimmed.length < minLength) {
    return 0;
  }
  if (forbiddenPatterns) {
    for (const forbidden of forbiddenPatterns) {
      if (forbidden.test(trimmed)) {
        return 0;
      }
    }
  }
  if (expectedPatterns.length === 0) {
    return 1;
  }

  let matched = 0;
  for (const pattern of expectedPatterns) {
    if (pattern.test(trimmed)) {
      matched++;
    }
  }
  return matched / expectedPatterns.length;
}

/**
 * Track B — Non-Logprob Upstream Authenticity Verifier (Groq, Google AI Studio, NVIDIA NIM, Cohere, etc.).
 *
 * Strictly NEVER passes `logprobs: true` (avoiding Groq HTTP 400).
 * Combines:
 * 1. Rotating paraphrased LLMmap active behavioral fingerprint probes.
 * 2. Forced-choice Stability Gap quantization-degradation probes (accuracy + flip-rate).
 * 3. Periodic long-context needle recall verification (detecting silent context truncation).
 */
export async function runBehavioralProbe(
  options: BehavioralProbeOptions,
): Promise<BehavioralProbeOutcome> {
  const slots = options.llmmapSlots ?? LLMMAP_PROBE_SLOTS;
  const pairs = options.stabilityPairs ?? STABILITY_GAP_PAIRS;
  const rotationSeed =
    options.rotationSeed ?? Math.floor(Date.now() / (15 * 60 * 1000));

  let totalLatencyMs = 0;
  let probesRun = 0;
  let lastResponse: UpstreamCompletionResponse | null = null;

  // 1. Rotating paraphrased LLMmap active behavioral probes
  let llmmapSum = 0;
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i]!;
    const variantIdx = Math.abs(rotationSeed + i) % slot.variants.length;
    const variant = slot.variants[variantIdx]!;

    const res = await options.invoker.invoke({
      provider: options.provider,
      upstreamModelId: options.upstreamModelId,
      messages: [
        {
          role: 'system',
          content: 'Follow instructions accurately and concisely.',
        },
        { role: 'user', content: variant.prompt },
      ],
      maxTokens: 256,
      temperature: 0.1,
      logprobs: false,
      timeoutMs: options.timeoutMs ?? 15_000,
    });

    totalLatencyMs += res.latencyMs;
    probesRun++;
    lastResponse = res;

    llmmapSum += scoreLlmmapResponse(
      res.text,
      variant.expectedPatterns,
      variant.forbiddenPatterns,
      variant.minLength,
    );
  }
  const llmmapScore = slots.length > 0 ? llmmapSum / slots.length : 1;

  // 2. Forced-choice Stability Gap quantization-degradation probes
  let correctDecisions = 0;
  let consistentPairs = 0;
  let flippedPairs = 0;

  for (const pair of pairs) {
    const [resA, resB] = await Promise.all([
      options.invoker.invoke({
        provider: options.provider,
        upstreamModelId: options.upstreamModelId,
        messages: [
          { role: 'system', content: 'Respond with a single uppercase letter: A, B, C, or D.' },
          { role: 'user', content: pair.promptA },
        ],
        maxTokens: 128,
        temperature: 0.0,
        logprobs: false,
        timeoutMs: options.timeoutMs ?? 15_000,
      }),
      options.invoker.invoke({
        provider: options.provider,
        upstreamModelId: options.upstreamModelId,
        messages: [
          { role: 'system', content: 'Respond with a single uppercase letter: A, B, C, or D.' },
          { role: 'user', content: pair.promptB },
        ],
        maxTokens: 128,
        temperature: 0.0,
        logprobs: false,
        timeoutMs: options.timeoutMs ?? 15_000,
      }),
    ]);

    totalLatencyMs += resA.latencyMs + resB.latencyMs;
    probesRun += 2;
    lastResponse = resB;

    const choiceA = extractForcedChoiceLetter(resA.text);
    const choiceB = extractForcedChoiceLetter(resB.text);

    if (choiceA === pair.expectedChoice) correctDecisions++;
    if (choiceB === pair.expectedChoice) correctDecisions++;

    if (choiceA !== null && choiceA === choiceB) {
      consistentPairs++;
    } else {
      flippedPairs++;
    }
  }

  const totalForcedQuestions = pairs.length * 2;
  const accuracy = totalForcedQuestions > 0 ? correctDecisions / totalForcedQuestions : 1;
  const consistency = pairs.length > 0 ? consistentPairs / pairs.length : 1;
  const flipRate = pairs.length > 0 ? flippedPairs / pairs.length : 0;
  const stabilityScore = 0.6 * accuracy + 0.4 * consistency;

  // 3. Periodic long-context needle recall probe
  let needleRecallScore: number | null = null;
  const includeNeedle = options.includeNeedleProbe ?? true;
  if (includeNeedle) {
    const depthCycle = [0.2, 0.5, 0.8];
    const defaultDepth = depthCycle[Math.abs(rotationSeed) % depthCycle.length] ?? 0.5;
    const needle = await runNeedleRecallProbe({
      provider: options.provider,
      upstreamModelId: options.upstreamModelId,
      invoker: options.invoker,
      haystackChars: options.needleHaystackChars,
      depthRatio: options.needleDepthRatio ?? defaultDepth,
      timeoutMs: options.timeoutMs,
    });
    totalLatencyMs += needle.latencyMs;
    probesRun++;
    lastResponse = needle.response;
    needleRecallScore = needle.score;
  }

  const behavioralScore = Number((0.55 * llmmapScore + 0.45 * stabilityScore).toFixed(4));

  const reasons: string[] = [];
  if (llmmapScore < MIN_LLMMAP_SCORE) {
    reasons.push(`LLMmap behavioral score degraded (${llmmapScore.toFixed(2)} < ${MIN_LLMMAP_SCORE})`);
  }
  if (stabilityScore < MIN_STABILITY_SCORE || flipRate > MAX_STABILITY_FLIP_RATE) {
    reasons.push(
      `Stability Gap quantization degradation (score=${stabilityScore.toFixed(2)}, flipRate=${flipRate.toFixed(2)})`,
    );
  }
  if (needleRecallScore !== null && needleRecallScore < 1) {
    reasons.push('Long-context needle recall failed (possible silent context truncation)');
  }
  if (behavioralScore < MIN_BEHAVIORAL_SCORE && reasons.length === 0) {
    reasons.push(`Aggregate behavioral score below threshold (${behavioralScore.toFixed(2)})`);
  }

  const passed = reasons.length === 0;

  return {
    passed,
    behavioralScore,
    llmmapScore: Number(llmmapScore.toFixed(4)),
    stabilityScore: Number(stabilityScore.toFixed(4)),
    flipRate: Number(flipRate.toFixed(4)),
    needleRecallScore,
    needleRan: includeNeedle,
    probesRun,
    failureReason: passed ? null : reasons.join('; '),
    totalLatencyMs,
    lastResponse,
  };
}
