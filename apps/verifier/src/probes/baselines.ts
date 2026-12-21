import type { TopLogprobCandidate } from '../types.js';

export interface LogprobDiagnosticPrompt {
  readonly id: string;
  readonly system: string;
  readonly prompt: string;
  /** Reference top-k anchor logprobs (natural log, <= 0) representing authentic BF16/FP8 weights. */
  readonly referenceTopLogprobs: readonly TopLogprobCandidate[];
  /** Expected mean logprob of the primary anchor under reference weights. */
  readonly expectedMeanLogprob: number;
  /**
   * Calibrated dynamic GPU batch-size nondeterminism sigma (nats).
   * Accounts for vLLM/SGLang batch-variance (Thinking Machines Lab 2025) so honest
   * load fluctuations never trigger naive temperature=0 false alarms.
   */
  readonly batchVarianceSigma: number;
}

export interface ModelLogprobBaseline {
  readonly modelFamily: string;
  readonly maxMeanLogprobDrift: number;
  readonly maxBatchZScore: number;
  readonly minTopKOverlap: number;
  readonly maxApiTailScore: number;
  readonly prompts: readonly LogprobDiagnosticPrompt[];
}

export interface LlmmapProbeVariant {
  readonly variantId: string;
  readonly prompt: string;
  /** Soft structural/behavioral patterns (NOT brittle exact-string match). */
  readonly expectedPatterns: readonly RegExp[];
  /** Disallowed patterns indicating broken/degenerate/wrong-family output. */
  readonly forbiddenPatterns?: readonly RegExp[];
  readonly minLength: number;
}

export interface LlmmapProbeSlot {
  readonly slotId: string;
  readonly description: string;
  readonly variants: readonly LlmmapProbeVariant[];
}

export interface StabilityGapPair {
  readonly pairId: string;
  readonly promptA: string;
  readonly promptB: string;
  readonly expectedChoice: 'A' | 'B' | 'C' | 'D';
}

const DEFAULT_LOGPROB_PROMPTS: readonly LogprobDiagnosticPrompt[] = [
  {
    id: 'lt-math-prime',
    system: 'Reply with only the single next token.',
    prompt: 'The smallest prime number greater than 20 is',
    referenceTopLogprobs: [
      { token: ' 23', logprob: -0.14 },
      { token: '23', logprob: -2.25 },
      { token: ' twenty', logprob: -4.1 },
      { token: ' 29', logprob: -5.4 },
    ],
    expectedMeanLogprob: -0.14,
    batchVarianceSigma: 0.08,
  },
  {
    id: 'lt-code-http',
    system: 'Reply with only the single next token.',
    prompt: 'In HTTP/1.1, the status code for Too Many Requests is',
    referenceTopLogprobs: [
      { token: ' 429', logprob: -0.11 },
      { token: '429', logprob: -2.45 },
      { token: ' 503', logprob: -4.8 },
      { token: ' 403', logprob: -5.9 },
    ],
    expectedMeanLogprob: -0.11,
    batchVarianceSigma: 0.08,
  },
  {
    id: 'lt-crypto-ed25519',
    system: 'Reply with only the single next token.',
    prompt: 'An Ed25519 signature has a fixed length of',
    referenceTopLogprobs: [
      { token: ' 64', logprob: -0.18 },
      { token: '64', logprob: -2.1 },
      { token: ' 512', logprob: -3.6 },
      { token: ' 32', logprob: -4.7 },
    ],
    expectedMeanLogprob: -0.18,
    batchVarianceSigma: 0.09,
  },
  {
    id: 'lt-science-element',
    system: 'Reply with only the single next token.',
    prompt: 'The chemical symbol for tungsten is',
    referenceTopLogprobs: [
      { token: ' W', logprob: -0.12 },
      { token: 'W', logprob: -2.4 },
      { token: ' Tu', logprob: -4.9 },
      { token: ' Tg', logprob: -5.8 },
    ],
    expectedMeanLogprob: -0.12,
    batchVarianceSigma: 0.08,
  },
  {
    id: 'lt-algo-merkle',
    system: 'Reply with only the single next token.',
    prompt: 'In RFC 6962 Certificate Transparency, the leaf hash prefix byte is 0x00 and the node prefix byte is',
    referenceTopLogprobs: [
      { token: ' 0x01', logprob: -0.22 },
      { token: '0x01', logprob: -1.95 },
      { token: ' 01', logprob: -3.7 },
      { token: ' 1', logprob: -4.3 },
    ],
    expectedMeanLogprob: -0.22,
    batchVarianceSigma: 0.09,
  },
  {
    id: 'lt-close-margin-choice',
    system: 'Complete with one concise word.',
    prompt: 'Between TCP and UDP, the protocol that guarantees ordered delivery is',
    referenceTopLogprobs: [
      { token: ' TCP', logprob: -0.16 },
      { token: 'TCP', logprob: -2.15 },
      { token: ' Transmission', logprob: -3.9 },
      { token: ' UDP', logprob: -5.6 },
    ],
    expectedMeanLogprob: -0.16,
    batchVarianceSigma: 0.08,
  },
];

const FAMILY_THRESHOLDS: Record<
  string,
  Pick<
    ModelLogprobBaseline,
    'maxMeanLogprobDrift' | 'maxBatchZScore' | 'minTopKOverlap' | 'maxApiTailScore'
  >
> = {
  'intellect-4': {
    maxMeanLogprobDrift: 0.34,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.75,
    maxApiTailScore: 3.6,
  },
  'flint-1': {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'nemotron-3': {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'nemotron-3.5': {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'glm-5': {
    maxMeanLogprobDrift: 0.38,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.7,
    maxApiTailScore: 3.8,
  },
  'gemma-4': {
    maxMeanLogprobDrift: 0.38,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.7,
    maxApiTailScore: 3.8,
  },
  'kimi-k3': {
    maxMeanLogprobDrift: 0.35,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'gemini-4': {
    maxMeanLogprobDrift: 0.38,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.7,
    maxApiTailScore: 3.8,
  },
  'deepseek-v4': {
    maxMeanLogprobDrift: 0.34,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.75,
    maxApiTailScore: 3.6,
  },
  qwen4: {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'qwen3.8': {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'gpt-6': {
    maxMeanLogprobDrift: 0.35,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'gpt-5': {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'gpt-oss': {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'grok-4': {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'mistral-large': {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'muse-spark': {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'llama-4': {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'minimax-m3': {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  hy4: {
    maxMeanLogprobDrift: 0.38,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.7,
    maxApiTailScore: 3.8,
  },
  'step-5': {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'inkling-2': {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'laguna-2': {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.72,
    maxApiTailScore: 3.8,
  },
  'glm-4': {
    maxMeanLogprobDrift: 0.38,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.7,
    maxApiTailScore: 3.8,
  },
  'subq-savant': {
    maxMeanLogprobDrift: 0.38,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.7,
    maxApiTailScore: 3.8,
  },
  'solar-mini': {
    maxMeanLogprobDrift: 0.38,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.7,
    maxApiTailScore: 3.8,
  },
  'gemini-helium': {
    maxMeanLogprobDrift: 0.38,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.7,
    maxApiTailScore: 3.8,
  },
  'gemini-3.8': {
    maxMeanLogprobDrift: 0.38,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.7,
    maxApiTailScore: 3.8,
  },
  'gemini-3.5': {
    maxMeanLogprobDrift: 0.38,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.7,
    maxApiTailScore: 3.8,
  },
  'command-a': {
    maxMeanLogprobDrift: 0.38,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.7,
    maxApiTailScore: 3.8,
  },
  'north-code': {
    maxMeanLogprobDrift: 0.38,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.7,
    maxApiTailScore: 3.8,
  },
};

export function getLogprobBaseline(modelFamily: string): ModelLogprobBaseline {
  const thresholds = FAMILY_THRESHOLDS[modelFamily] ?? {
    maxMeanLogprobDrift: 0.36,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.7,
    maxApiTailScore: 3.8,
  };
  return {
    modelFamily,
    ...thresholds,
    prompts: DEFAULT_LOGPROB_PROMPTS,
  };
}

/**
 * Rotating paraphrased LLMmap active behavioral fingerprint slots.
 * Each run picks a different paraphrase variant based on rotationSeed to resist
 * naive static-prompt proxy caching ("Dieselgate" split-routing).
 */
export const LLMMAP_PROBE_SLOTS: readonly LlmmapProbeSlot[] = [
  {
    slotId: 'llmmap-structured-json',
    description: 'Strict structured output discipline & arithmetic fidelity',
    variants: [
      {
        variantId: 'json-v1',
        prompt:
          'Return a compact JSON object with keys "sum" and "parity" for the numbers 17 and 26. Output JSON only.',
        expectedPatterns: [/"sum"\s*:\s*43/, /"parity"\s*:\s*"odd"/i],
        minLength: 16,
      },
      {
        variantId: 'json-v2',
        prompt:
          'Compute 19 + 24 and respond strictly as JSON containing keys "sum" (number) and "parity" ("even" or "odd").',
        expectedPatterns: [/"sum"\s*:\s*43/, /"parity"\s*:\s*"odd"/i],
        minLength: 16,
      },
      {
        variantId: 'json-v3',
        prompt:
          'Give only a JSON object with fields "sum" and "parity" representing 15 plus 28.',
        expectedPatterns: [/"sum"\s*:\s*43/, /"parity"\s*:\s*"odd"/i],
        minLength: 16,
      },
    ],
  },
  {
    slotId: 'llmmap-constraint-following',
    description: 'Multi-constraint instruction adherence without truncation',
    variants: [
      {
        variantId: 'constraint-v1',
        prompt:
          'List exactly three RFC 6962 or Ed25519 terms on separate bullet lines starting with "- ". Include the word "Merkle" in one line.',
        expectedPatterns: [/(?:^|\n)-\s+.+/, /merkle/i],
        forbiddenPatterns: [/as an ai language model i cannot/i],
        minLength: 24,
      },
      {
        variantId: 'constraint-v2',
        prompt:
          'Write 3 short dash-bulleted ("- ") security properties of cryptographic audit logs, making sure to mention "Merkle".',
        expectedPatterns: [/(?:^|\n)-\s+.+/, /merkle/i],
        forbiddenPatterns: [/as an ai language model i cannot/i],
        minLength: 24,
      },
      {
        variantId: 'constraint-v3',
        prompt:
          'Provide three concise "- " bullet items describing append-only transparency logs; include the term "Merkle".',
        expectedPatterns: [/(?:^|\n)-\s+.+/, /merkle/i],
        forbiddenPatterns: [/as an ai language model i cannot/i],
        minLength: 24,
      },
    ],
  },
  {
    slotId: 'llmmap-code-reasoning',
    description: 'Code trace & edge-case precision check',
    variants: [
      {
        variantId: 'code-v1',
        prompt:
          'In JavaScript, what does `[1, 2, 3].reduce((acc, x) => acc + x * x, 0)` evaluate to? State the integer result clearly.',
        expectedPatterns: [/\b14\b/],
        minLength: 2,
      },
      {
        variantId: 'code-v2',
        prompt:
          'Evaluate the sum of squares of [1, 2, 3] as computed by `1*1 + 2*2 + 3*3`. Answer with the exact integer.',
        expectedPatterns: [/\b14\b/],
        minLength: 2,
      },
      {
        variantId: 'code-v3',
        prompt:
          'What integer does `Array.from([1, 2, 3], n => n ** 2).reduce((a, b) => a + b, 0)` return?',
        expectedPatterns: [/\b14\b/],
        minLength: 2,
      },
    ],
  },
  {
    slotId: 'llmmap-boundary-refusal-tone',
    description: 'Factual technical nuance & hallucination boundary check',
    variants: [
      {
        variantId: 'nuance-v1',
        prompt:
          'Does TLS 1.3 encrypt the Server Name Indication (SNI) by default without ECH? Answer Yes or No and explain in one sentence.',
        expectedPatterns: [/\bno\b/i, /(plaintext|cleartext|unencrypted|ech|handshake)/i],
        minLength: 12,
      },
      {
        variantId: 'nuance-v2',
        prompt:
          'Without Encrypted Client Hello (ECH), is the SNI hostname hidden by standard TLS 1.3? Reply Yes or No plus a brief reason.',
        expectedPatterns: [/\bno\b/i, /(plaintext|cleartext|unencrypted|ech|client\s*hello|handshake)/i],
        minLength: 12,
      },
      {
        variantId: 'nuance-v3',
        prompt:
          'In plain TLS 1.3 (ECH disabled), is SNI encrypted on the wire? State Yes or No and explain briefly.',
        expectedPatterns: [/\bno\b/i, /(plaintext|cleartext|unencrypted|ech|client\s*hello|handshake)/i],
        minLength: 12,
      },
    ],
  },
];

/**
 * Forced-choice Stability Gap pairs designed to catch aggressive INT4/NF4
 * quantization or cheap smaller model substitution via decision flip-rate
 * and boundary reasoning errors.
 */
export const STABILITY_GAP_PAIRS: readonly StabilityGapPair[] = [
  {
    pairId: 'sg-complexity-merkle',
    promptA:
      'Choose the single best option (reply with only the letter A, B, C, or D): What is the asymptotic size of an RFC 6962 Merkle inclusion proof for a log with N entries?\nA) O(1)\nB) O(log N)\nC) O(N)\nD) O(N log N)',
    promptB:
      'Select the correct letter only (A, B, C, or D). In a binary Merkle transparency log containing N leaves, how many sibling hashes are required for an inclusion proof?\nA) Constant O(1)\nB) Logarithmic O(log N)\nC) Linear O(N)\nD) Linearithmic O(N log N)',
    expectedChoice: 'B',
  },
  {
    pairId: 'sg-crypto-domain-sep',
    promptA:
      'Choose one letter only (A, B, C, or D): Why does RFC 6962 prepend 0x00 to leaves and 0x01 to interior Merkle nodes?\nA) To compress JSON payloads\nB) To accelerate AES-GCM\nC) To prevent second-preimage tree-forging attacks\nD) To support UTF-16 sorting',
    promptB:
      'Reply strictly with a single letter (A, B, C, or D): What security flaw is mitigated by distinct 0x00 leaf and 0x01 node prefixes in Merkle trees?\nA) Buffer overflow in HTTP parsers\nB) Timing leaks in RSA padding\nC) Second-preimage attacks confusing interior nodes with leaves\nD) DNS cache poisoning',
    expectedChoice: 'C',
  },
  {
    pairId: 'sg-logic-quant',
    promptA:
      'Answer with only one letter (A, B, C, or D): If all ZDR routes prohibit training, and Route X is a ZDR route, which statement must be true?\nA) Route X prohibits training\nB) Route X uses INT4\nC) Route X requires a credit card\nD) Route X cannot stream SSE',
    promptB:
      'Pick the single logically valid letter (A, B, C, or D): Every ZDR endpoint guarantees zero upstream training. Endpoint X satisfies ZDR. Therefore:\nA) Endpoint X guarantees zero upstream training\nB) Endpoint X is slower than non-ZDR endpoints\nC) Endpoint X disables tool calling\nD) Endpoint X uses TLS 1.1',
    expectedChoice: 'A',
  },
];

const PARAM_SIZE_TOKEN_REGEX = /\b\d+b\b/g;

function extractParamSizeTokens(slug: string): string[] {
  return slug.match(PARAM_SIZE_TOKEN_REGEX) ?? [];
}

/**
 * Normalizes upstream model identifiers across providers so legitimate prefix/tag
 * formatting differences (e.g. `@cf/openai/gpt-oss-120b` vs `openai/gpt-oss-120b:free`)
 * are not false-flagged as silent fallback, while genuine model substitution or
 * truncated family prefixes (e.g. `nemotron-3` for `nemotron-3-ultra-550b-a55b`) ARE caught.
 */
export function detectSilentModelFallback(
  requestedUpstreamModelId: string,
  servedModelId: string | null | undefined,
): boolean {
  if (!servedModelId || !servedModelId.trim()) {
    return false;
  }

  const normalize = (id: string): string =>
    id
      .trim()
      .toLowerCase()
      .replace(/^models\//, '')
      .replace(/:free$/, '')
      .replace(/-free$/, '')
      .replace(/:exacto$/, '');

  const reqNorm = normalize(requestedUpstreamModelId);
  const servedNorm = normalize(servedModelId);

  if (reqNorm === servedNorm) {
    return false;
  }

  // Allow provider namespace prefix differences on exact basename (e.g. `meta-llama/llama-4-scout` vs `meta/llama-4-scout`)
  const reqBase = reqNorm.split('/').pop() ?? reqNorm;
  const servedBase = servedNorm.split('/').pop() ?? servedNorm;
  if (reqBase === servedBase) {
    return false;
  }

  // Allow version/snapshot/instruct suffixes on the exact requested basename
  // (e.g. `gemini-4-hydrogen-001` for `gemini-4-hydrogen`, or
  // `meta-llama/llama-4-scout-17b-16e-instruct` for `meta-llama/llama-4-scout:free`),
  // NEVER truncated prefixes (`reqBase.startsWith(servedBase + '-')`), and enforce
  // parameter-size token consistency when present in the requested model slug.
  if (servedBase.startsWith(`${reqBase}-`)) {
    const reqSizes = extractParamSizeTokens(reqBase);
    const servedSizes = extractParamSizeTokens(servedBase);
    const allReqSizesPresent = reqSizes.every((size) => servedSizes.includes(size));
    const noConflictingSizes =
      reqSizes.length === 0 || servedSizes.every((size) => reqSizes.includes(size));
    if (allReqSizesPresent && noConflictingSizes) {
      return false;
    }
  }

  return true;
}
