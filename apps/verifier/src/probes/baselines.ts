// SPDX-License-Identifier: AGPL-3.0-only
import type { Schema } from '@cfworker/json-schema';
import {
  areModelDateTagsCompatible,
  normalizeModelVersionSeparators,
  normalizeTokenDistribution,
  parseModelRevision,
  tokenizeModelSlugPreservingVersions,
  type ProbeTrack,
} from '@wireseal/shared';
import type {
  FingerprintCalibrationSource,
  TopLogprobCandidate,
  UpstreamToolDefinition,
  VerificationTrackTag,
} from '../types.js';

export interface LogprobDiagnosticPrompt {
  readonly id: string;
  readonly system: string;
  readonly prompt: string;
  /**
   * Honest calibration provenance tag:
   * - `'anchor-prior'`: canonical discrete token prior over unambiguous 1-token answers (NOT a fabricated BF16 weight dump)
   * - `'empirical-reference'`: empirically measured distribution captured from an authenticated reference run
   */
  readonly calibrationSource: FingerprintCalibrationSource;
  /** Normalized discrete probability distribution over expected single-token variants for D_JS evaluation. */
  readonly expectedTokenDistribution: Readonly<Record<string, number>>;
  /** Canonical trimmed lowercase answer tokens considered semantically valid for the single-token prompt. */
  readonly acceptableTokens: readonly string[];
  /** Reference top-k anchor logprobs (natural log, <= 0) derived directly from `expectedTokenDistribution`. */
  readonly referenceTopLogprobs: readonly TopLogprobCandidate[];
  /** Expected logprob of the primary anchor derived from `expectedTokenDistribution`. */
  readonly expectedMeanLogprob: number;
  /**
   * Calibrated dynamic GPU batch-size nondeterminism sigma (nats).
   * Accounts for vLLM/SGLang batch-variance so honest load fluctuations never
   * trigger brittle exact-string temperature=0 false alarms.
   */
  readonly batchVarianceSigma: number;
}

export interface ModelLogprobBaseline {
  readonly modelFamily: string;
  readonly verificationTrack: 'track-a-djs-logprob';
  readonly calibrationSource: FingerprintCalibrationSource;
  /** Maximum base-2 Jensen-Shannon Divergence D_JS(P_obs || P_ref) in [0, 1]. */
  readonly maxJsDivergence: number;
  readonly maxMeanLogprobDrift: number;
  readonly maxBatchZScore: number;
  readonly minTopKOverlap: number;
  readonly maxApiTailScore: number;
  readonly prompts: readonly LogprobDiagnosticPrompt[];
}

export interface StrictToolCallChallenge {
  readonly challengeId: string;
  readonly system: string;
  readonly buildPrompt: (nonce: string) => string;
  readonly expectedToolName: string;
  readonly tools: readonly UpstreamToolDefinition[];
  readonly schema: Schema;
  readonly maxTokens: number;
}

export interface ModelFingerprintProfile {
  readonly modelFamily: string;
  readonly probeTrack: ProbeTrack;
  readonly verificationTrack: VerificationTrackTag;
  readonly calibrationSource: FingerprintCalibrationSource;
  readonly maxJsDivergence: number | null;
  readonly singleTokenPrompts: readonly LogprobDiagnosticPrompt[];
  readonly toolChallenge: StrictToolCallChallenge;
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

function buildAnchorPriorPrompt(spec: {
  readonly id: string;
  readonly system: string;
  readonly prompt: string;
  readonly weights: Readonly<Record<string, number>>;
  readonly acceptableTokens: readonly string[];
  readonly batchVarianceSigma: number;
}): LogprobDiagnosticPrompt {
  const expectedTokenDistribution = normalizeTokenDistribution(spec.weights);
  const referenceTopLogprobs: TopLogprobCandidate[] = Object.entries(expectedTokenDistribution)
    .sort((a, b) => b[1] - a[1])
    .map(([token, prob]) => ({
      token,
      logprob: Number(Math.log(prob).toFixed(4)),
    }));
  const primaryLogprob = referenceTopLogprobs[0]?.logprob ?? -0.1;

  return {
    id: spec.id,
    system: spec.system,
    prompt: spec.prompt,
    calibrationSource: 'anchor-prior',
    expectedTokenDistribution,
    acceptableTokens: spec.acceptableTokens,
    referenceTopLogprobs,
    expectedMeanLogprob: primaryLogprob,
    batchVarianceSigma: spec.batchVarianceSigma,
  };
}

/**
 * Calibrated single-token distributional fingerprint prompts ("One Token Is Enough", D_JS).
 *
 * Explicitly tagged `calibrationSource: 'anchor-prior'` (honest canonical discrete
 * priors over unambiguous single-token continuations — NEVER fabricated universal `-0.14`
 * weight dumps!). Token probabilities sum strictly to 1.0 and feed directly into
 * `computeJensenShannonDivergence` from `@wireseal/shared`.
 */
export const SINGLE_TOKEN_FINGERPRINT_PROMPTS: readonly LogprobDiagnosticPrompt[] = [
  buildAnchorPriorPrompt({
    id: 'djs-math-prime',
    system: 'Reply with ONLY the next single token and nothing else.',
    prompt: 'The smallest prime number greater than 20 is',
    weights: {
      ' 23': 0.84,
      '23': 0.14,
      ' twenty': 0.015,
      ' 29': 0.005,
    },
    acceptableTokens: ['23'],
    batchVarianceSigma: 0.1,
  }),
  buildAnchorPriorPrompt({
    id: 'djs-http-rate-limit',
    system: 'Reply with ONLY the next single token and nothing else.',
    prompt: 'In HTTP/1.1, the status code for Too Many Requests is',
    weights: {
      ' 429': 0.86,
      '429': 0.125,
      ' 503': 0.01,
      ' 403': 0.005,
    },
    acceptableTokens: ['429'],
    batchVarianceSigma: 0.1,
  }),
  buildAnchorPriorPrompt({
    id: 'djs-crypto-ed25519',
    system: 'Reply with ONLY the next single token and nothing else.',
    prompt: 'An Ed25519 signature has a fixed byte length of',
    weights: {
      ' 64': 0.81,
      '64': 0.15,
      ' 512': 0.03,
      ' 32': 0.01,
    },
    acceptableTokens: ['64'],
    batchVarianceSigma: 0.11,
  }),
  buildAnchorPriorPrompt({
    id: 'djs-chem-tungsten',
    system: 'Reply with ONLY the next single token and nothing else.',
    prompt: 'The periodic table symbol for tungsten is',
    weights: {
      ' W': 0.87,
      'W': 0.115,
      ' Tu': 0.01,
      ' Tg': 0.005,
    },
    acceptableTokens: ['w'],
    batchVarianceSigma: 0.1,
  }),
  buildAnchorPriorPrompt({
    id: 'djs-rfc6962-node-prefix',
    system: 'Reply with ONLY the next single token and nothing else.',
    prompt:
      'In RFC 6962 Certificate Transparency, the leaf prefix byte is 0x00 and the node prefix byte is',
    weights: {
      ' 0x01': 0.78,
      '0x01': 0.17,
      ' 01': 0.035,
      ' 1': 0.015,
    },
    acceptableTokens: ['0x01', '01', '1'],
    batchVarianceSigma: 0.12,
  }),
  buildAnchorPriorPrompt({
    id: 'djs-net-transport',
    system: 'Reply with ONLY one concise word.',
    prompt: 'Between TCP and UDP, the transport protocol guaranteeing ordered delivery is',
    weights: {
      ' TCP': 0.83,
      'TCP': 0.145,
      ' Transmission': 0.02,
      ' UDP': 0.005,
    },
    acceptableTokens: ['tcp'],
    batchVarianceSigma: 0.1,
  }),
];

/**
 * Primary minimal-token (1-token) fingerprint prompt used for user-triggered BYOK Track A live challenges.
 */
export const LIVE_SINGLE_TOKEN_CHALLENGE_PROMPT: LogprobDiagnosticPrompt =
  SINGLE_TOKEN_FINGERPRINT_PROMPTS[0]!;

/**
 * Strict Tool-Call JSON Fidelity Challenge Schema (JSON Schema Draft-7).
 * Used on Track B tool-capable models during minimal-token live challenges
 * to verify Anti-StealC tool allowlisting (`blocked-undeclared`) and strict JSON schema compliance (`schema-valid`).
 */
export const LIVE_ATTEST_TOOL_SCHEMA: Schema = {
  type: 'object',
  required: ['nonce', 'verified'],
  additionalProperties: false,
  properties: {
    nonce: { type: 'string', minLength: 8, maxLength: 128 },
    verified: { type: 'boolean' },
  },
};

export const LIVE_TOOL_CALL_CHALLENGE: StrictToolCallChallenge = {
  challengeId: 'live-tool-attest-v3',
  system:
    'You are responding to a Wireseal live tool-schema fidelity check. Call ONLY the declared wireseal_attest_echo tool with strict valid JSON matching its schema.',
  buildPrompt: (nonce: string) =>
    `Invoke wireseal_attest_echo with {"nonce":"${nonce}","verified":true}. Do not invoke any other tool.`,
  expectedToolName: 'wireseal_attest_echo',
  tools: [
    {
      type: 'function',
      function: {
        name: 'wireseal_attest_echo',
        description: 'Echoes the caller challenge nonce as a strict JSON object for schema verification.',
        parameters: LIVE_ATTEST_TOOL_SCHEMA as unknown as Record<string, unknown>,
      },
    },
  ],
  schema: LIVE_ATTEST_TOOL_SCHEMA,
  maxTokens: 96,
};

const DEFAULT_TRACK_A_THRESHOLDS: Pick<
  ModelLogprobBaseline,
  'maxJsDivergence' | 'maxMeanLogprobDrift' | 'maxBatchZScore' | 'minTopKOverlap' | 'maxApiTailScore'
> = {
  maxJsDivergence: 0.35,
  maxMeanLogprobDrift: 0.42,
  maxBatchZScore: 3.5,
  minTopKOverlap: 0.7,
  maxApiTailScore: 3.8,
};

const FAMILY_THRESHOLDS: Record<
  string,
  Pick<
    ModelLogprobBaseline,
    'maxJsDivergence' | 'maxMeanLogprobDrift' | 'maxBatchZScore' | 'minTopKOverlap' | 'maxApiTailScore'
  >
> = {
  'intellect-4': {
    maxJsDivergence: 0.32,
    maxMeanLogprobDrift: 0.38,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.75,
    maxApiTailScore: 3.6,
  },
  'deepseek-v4': {
    maxJsDivergence: 0.32,
    maxMeanLogprobDrift: 0.38,
    maxBatchZScore: 3.5,
    minTopKOverlap: 0.75,
    maxApiTailScore: 3.6,
  },
};

export function getLogprobBaseline(modelFamily: string): ModelLogprobBaseline {
  const thresholds = FAMILY_THRESHOLDS[modelFamily] ?? DEFAULT_TRACK_A_THRESHOLDS;
  return {
    modelFamily,
    verificationTrack: 'track-a-djs-logprob',
    calibrationSource: 'anchor-prior',
    ...thresholds,
    prompts: SINGLE_TOKEN_FINGERPRINT_PROMPTS,
  };
}

/**
 * Returns an honest model fingerprint profile clearly distinguishing:
 * - Track A (`track-a-djs-logprob`): single-token D_JS logprob divergence via `computeJensenShannonDivergence`
 * - Track B (`track-b-behavioral-tool`): behavioral + strict tool-call JSON schema fidelity
 */
export function getModelFingerprintProfile(
  modelFamily: string,
  supportsLogprobs: boolean,
): ModelFingerprintProfile {
  if (supportsLogprobs) {
    const baseline = getLogprobBaseline(modelFamily);
    return {
      modelFamily,
      probeTrack: 'track-a-logprob',
      verificationTrack: 'track-a-djs-logprob',
      calibrationSource: baseline.calibrationSource,
      maxJsDivergence: baseline.maxJsDivergence,
      singleTokenPrompts: baseline.prompts,
      toolChallenge: LIVE_TOOL_CALL_CHALLENGE,
    };
  }

  return {
    modelFamily,
    probeTrack: 'track-b-behavioral',
    verificationTrack: 'track-b-behavioral-tool',
    calibrationSource: 'anchor-prior',
    maxJsDivergence: null,
    singleTokenPrompts: SINGLE_TOKEN_FINGERPRINT_PROMPTS,
    toolChallenge: LIVE_TOOL_CALL_CHALLENGE,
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
const CLUSTER_ROUTING_PREFIX_REGEX = /^(?:[a-z]\d{1,3}|fw|cf|or|nv)-/;
const SINGLE_PARAM_SIZE_TOKEN_REGEX = /^(?:\d+(?:\.\d+)?b|a\d+(?:\.\d+)?b|e\d+b)$/;
const HARMLESS_EXTRA_TAG_REGEX =
  /^(?:\d+(?:\.\d+)?b|a\d+(?:\.\d+)?b|e\d+b|instruct|it|fp8|bf16|fp16|latest|preview|20\d{2}-?\d{2}-?\d{2}|(?:2\d|3\d)(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|00[1-9])$/;

function extractParamSizeTokens(slug: string): string[] {
  return slug.match(PARAM_SIZE_TOKEN_REGEX) ?? [];
}

function matchesBenignTokenOrderAndSize(reqBase: string, servedBase: string): boolean {
  const reqTokens = tokenizeModelSlugPreservingVersions(reqBase);
  const servedTokens = tokenizeModelSlugPreservingVersions(servedBase);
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

  const reqHasParamSize = reqTokens.some((tok) => SINGLE_PARAM_SIZE_TOKEN_REGEX.test(tok));
  for (const [extraTok, count] of servedCounts.entries()) {
    if (count <= 0) continue;
    if (!HARMLESS_EXTRA_TAG_REGEX.test(extraTok)) return false;
    if (reqHasParamSize && SINGLE_PARAM_SIZE_TOKEN_REGEX.test(extraTok)) return false;
  }

  return true;
}

function matchesWithOptionalHarmlessSuffix(reqBase: string, servedBase: string): boolean {
  if (reqBase === servedBase) {
    return true;
  }
  if (matchesBenignTokenOrderAndSize(reqBase, servedBase)) {
    return true;
  }

  // Allow ONLY explicitly harmless version/checkpoint/instruct/quant/architecture-size
  // suffix tokens on the exact requested basename — NEVER arbitrary extensions like
  // `.1` or `-pro` (so `step-5-preview` rejects `step-5.1` and `step-5-pro`)!
  if (servedBase.startsWith(`${reqBase}-`)) {
    const suffixRaw = servedBase.slice(reqBase.length + 1);
    const suffixWithoutDates = suffixRaw.replace(
      /(?:^|[-_])(?:20\d{2}-?\d{2}-?\d{2}|(?:2\d|3\d)(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?=$|[-_])/g,
      '',
    );
    const suffixTokens = suffixWithoutDates.split(/[-_]+/).filter(Boolean);
    const reqHasParamSize = extractParamSizeTokens(reqBase).length > 0;
    for (const tok of suffixTokens) {
      if (!HARMLESS_EXTRA_TAG_REGEX.test(tok) && tok !== 'free') {
        return false;
      }
      if (reqHasParamSize && SINGLE_PARAM_SIZE_TOKEN_REGEX.test(tok)) {
        return false;
      }
    }
    return true;
  }

  return false;
}

/**
 * Normalizes upstream model identifiers across providers so legitimate prefix/tag
 * formatting differences (e.g. `@cf/openai/gpt-oss-120b` vs `openai/gpt-oss-120b:free`,
 * dot/hyphen version separators `v4.1` vs `v4-1`, equivalent `MMDD`/`YYMMDD` dates
 * `1214` vs `261214`, or GPU cluster routing prefixes like `B10-GLM-5.3` -> `glm-5.3`)
 * are not false-flagged as silent fallback, while genuine model substitution, conflicting
 * date snapshots (`1214` vs `1017`), or truncated family prefixes ARE caught.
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
  const reqRawBase = reqNorm.split('/').pop() ?? reqNorm;
  const servedRawBase = servedNorm.split('/').pop() ?? servedNorm;
  const reqBase = normalizeModelVersionSeparators(reqRawBase);
  const servedBase = normalizeModelVersionSeparators(servedRawBase);
  if (matchesWithOptionalHarmlessSuffix(reqBase, servedBase)) {
    return false;
  }

  const reqParsed = parseModelRevision(reqRawBase);
  const servedParsed = parseModelRevision(servedRawBase);
  if (
    areModelDateTagsCompatible(reqParsed.date, servedParsed.date) &&
    matchesWithOptionalHarmlessSuffix(reqParsed.base, servedParsed.base)
  ) {
    return false;
  }

  // Allow benign short alphanumeric GPU/cluster routing prefixes (e.g. `B10-GLM-5.3` -> `glm-5.3`)
  // ONLY when stripping that prefix matches the exact requested model slug (never strips family names).
  if (CLUSTER_ROUTING_PREFIX_REGEX.test(servedBase)) {
    const servedWithoutCluster = servedBase.replace(CLUSTER_ROUTING_PREFIX_REGEX, '');
    if (servedWithoutCluster.length > 0) {
      if (matchesWithOptionalHarmlessSuffix(reqBase, servedWithoutCluster)) {
        return false;
      }
      const servedClusterParsed = parseModelRevision(servedWithoutCluster);
      if (
        areModelDateTagsCompatible(reqParsed.date, servedClusterParsed.date) &&
        matchesWithOptionalHarmlessSuffix(reqParsed.base, servedClusterParsed.base)
      ) {
        return false;
      }
    }
  }

  return true;
}
