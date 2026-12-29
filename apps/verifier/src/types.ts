// SPDX-License-Identifier: AGPL-3.0-only
import type { D1DatabaseLike, R2BucketLike } from '@wireseal/db';
import {
  UPSTREAM_PROVIDER_IDS,
  type Ed25519PublicJwk,
  type ModelStatusSnapshot,
  type ProbeResult,
  type ProbeTrack,
  type ProofTier,
  type StoredCheckpoint,
  type ToolCallSafety,
  type UpstreamProviderId,
  type VerificationState,
  type WiresealReceipt,
} from '@wireseal/shared';
import { z } from 'zod';

/**
 * Structural subset of Cloudflare Workers KVNamespace for clean testability
 * and zero hard coupling to a single workers-types patch version.
 */
export interface KVNamespaceLike {
  get(key: string, type?: 'text'): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number; metadata?: Record<string, unknown> },
  ): Promise<void>;
  delete?(key: string): Promise<void>;
}

export interface HyperdriveLike {
  readonly connectionString: string;
}

/**
 * Verifier Worker environment bindings.
 * Structurally enforces 100% Zero-Operator-AI-Spend:
 * - ZERO Cloudflare Workers `[ai]` binding.
 * - ZERO operator upstream AI provider API keys.
 */
export interface VerifierEnv {
  readonly RECEIPTS_D1?: D1DatabaseLike;
  readonly RECEIPTS_R2?: R2BucketLike;
  readonly GATEWAY_KV?: KVNamespaceLike;
  readonly NEON_HD?: HyperdriveLike;

  readonly DATABASE_URL?: string;
  readonly RECEIPT_STORE_DRIVER?: string;
  readonly PROBE_BATCH_SIZE?: string;
  readonly ENVIRONMENT?: string;
  readonly TLOG_ORIGIN?: string;
  readonly RECEIPT_TTL_SECONDS?: string;

  readonly WIRESEAL_ED25519_PRIVATE_KEY?: string;
  readonly WIRESEAL_ED25519_KEY_ID?: string;
  readonly WIRESEAL_ED25519_PREVIOUS_PUBLIC_KEYS_JSON?: string;
  readonly WIRESEAL_ED25519_ADDITIONAL_PUBLIC_JWKS?: string;
  readonly INTERNAL_VERIFIER_SECRET?: string;
  readonly SENTRY_DSN?: string;
  readonly VERIFIER_HEARTBEAT_URL?: string;

  readonly GITHUB_AUDIT_TOKEN?: string;
  readonly GITHUB_AUDIT_REPO?: string;
  readonly GITHUB_AUDIT_BRANCH?: string;
  readonly GITHUB_AUDIT_PATH?: string;

  readonly OPENROUTER_MODELS_URL?: string;
  readonly NVIDIA_NIM_MODELS_URL?: string;
  readonly KILO_GATEWAY_MODELS_URL?: string;
  readonly REQUESTY_MODELS_URL?: string;
  readonly MODELSCOPE_MODELS_URL?: string;
  readonly VAAYA_MODELS_URL?: string;
  readonly CLOD_MODELS_URL?: string;
  readonly FREEINFERENCE_MODELS_URL?: string;
  readonly ORCAROUTER_MODELS_URL?: string;
  readonly BAZAARLINK_MODELS_URL?: string;
  readonly NOUS_PORTAL_MODELS_URL?: string;
  readonly COARENA_MODELS_URL?: string;
  readonly KADO_MODELS_URL?: string;
  readonly AIHORDE_MODELS_URL?: string;
  readonly BLOCKRUN_MODELS_URL?: string;
  readonly MUNITO_MODELS_URL?: string;
  readonly KITANI_MODELS_URL?: string;
  readonly WATERFALL_MODELS_URL?: string;
  readonly LLMTR_MODELS_URL?: string;
  readonly GONKA_MODELS_URL?: string;
  readonly RUNCRATE_MODELS_URL?: string;
  readonly ROUTEWAY_MODELS_URL?: string;
  readonly OPENTYPHOON_MODELS_URL?: string;
  readonly PLUGSKY_MODELS_URL?: string;
  readonly MALIBU_MODELS_URL?: string;
  readonly SYNAP402_MODELS_URL?: string;
  readonly MOONDREAM_MODELS_URL?: string;
}

export type CallerProviderKeys = Partial<Record<UpstreamProviderId, string>>;

export interface UpstreamChatMessage {
  readonly role: 'system' | 'user' | 'assistant' | 'tool';
  readonly content: string | null;
  readonly name?: string;
  readonly tool_call_id?: string;
  readonly tool_calls?: readonly UpstreamToolCall[];
}

export interface UpstreamToolDefinition {
  readonly type: 'function';
  readonly function: {
    readonly name: string;
    readonly description?: string;
    readonly parameters: Record<string, unknown>;
  };
}

export interface UpstreamToolCall {
  readonly id: string;
  readonly type: 'function';
  readonly function: {
    readonly name: string;
    readonly arguments: string;
  };
}

export interface TopLogprobCandidate {
  readonly token: string;
  readonly logprob: number;
}

export interface TokenLogprobEntry {
  readonly token: string;
  readonly logprob: number;
  readonly topLogprobs: readonly TopLogprobCandidate[];
}

export interface UpstreamCompletionRequest {
  readonly provider: UpstreamProviderId;
  readonly upstreamModelId: string;
  readonly messages: readonly UpstreamChatMessage[];
  readonly maxTokens: number;
  readonly temperature?: number;
  readonly logprobs?: boolean;
  readonly topLogprobs?: number;
  readonly tools?: readonly UpstreamToolDefinition[];
  readonly toolChoice?: 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } };
  readonly nonce?: string;
  readonly timeoutMs?: number;
  /** Caller-owned OAuth PKCE or BYOK key (RAM-only, NEVER persisted or operator-owned). */
  readonly apiKey?: string;
}

export interface UpstreamCompletionResponse {
  readonly text: string;
  readonly modelServed: string | null;
  readonly finishReason: string | null;
  readonly upstreamRequestId: string | null;
  readonly toolCalls: readonly UpstreamToolCall[];
  readonly logprobs: readonly TokenLogprobEntry[] | null;
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly ttftMs: number | null;
  readonly latencyMs: number;
  readonly rawRequestBody: string;
  readonly rawResponseBody: string;
}

export interface UpstreamInvoker {
  invoke(request: UpstreamCompletionRequest): Promise<UpstreamCompletionResponse>;
}

export type FingerprintCalibrationSource = 'empirical-reference' | 'anchor-prior';
export type VerificationTrackTag = 'track-a-djs-logprob' | 'track-b-behavioral-tool';

export interface LogprobSampleTelemetry {
  readonly promptId: string;
  readonly observedToken: string;
  readonly observedLogprob: number;
  readonly expectedMeanLogprob: number;
  readonly batchSigma: number;
  readonly batchZScore: number;
  readonly topKOverlap: number;
  readonly alignedSurprisalResidual: number;
  readonly jsDivergence: number;
  readonly calibrationSource: FingerprintCalibrationSource;
}

export interface LogprobProbeOutcome {
  readonly passed: boolean;
  readonly logprobsAvailable: boolean;
  readonly verificationTrack: 'track-a-djs-logprob';
  readonly calibrationSource: FingerprintCalibrationSource;
  readonly meanJsDivergence: number | null;
  readonly maxJsDivergence: number | null;
  readonly meanLogprobDrift: number | null;
  readonly maxBatchZScore: number | null;
  readonly topKOverlap: number | null;
  readonly estimatedTemperatureScale: number | null;
  readonly apiTailScore: number | null;
  readonly apiTailAnomalyDetected: boolean;
  readonly probesRun: number;
  readonly failureReason: string | null;
  readonly samples: readonly LogprobSampleTelemetry[];
  readonly totalLatencyMs: number;
  readonly lastResponse: UpstreamCompletionResponse | null;
}

export interface BehavioralProbeOutcome {
  readonly passed: boolean;
  readonly behavioralScore: number;
  readonly llmmapScore: number;
  readonly stabilityScore: number;
  readonly flipRate: number;
  readonly needleRecallScore: number | null;
  readonly needleRan: boolean;
  readonly probesRun: number;
  readonly failureReason: string | null;
  readonly totalLatencyMs: number;
  readonly lastResponse: UpstreamCompletionResponse | null;
}

export interface ToolTaskDiagnostic {
  readonly taskId: string;
  readonly expectedTool: string | null;
  readonly observedTool: string | null;
  readonly finishReason: string | null;
  readonly finishReasonValid: boolean;
  readonly schemaValid: boolean;
  readonly brokenParserSuspected: boolean;
  readonly schemaErrors: readonly string[];
  readonly outcome: 'tp' | 'fp' | 'fn' | 'tn';
}

export interface ToolVerifierOutcome {
  readonly passed: boolean;
  readonly toolCallF1: number;
  readonly precision: number;
  readonly recall: number;
  readonly schemaValidRate: number;
  readonly finishReasonValidRate: number;
  readonly brokenParserDetected: boolean;
  readonly tasksRun: number;
  readonly failureReason: string | null;
  readonly totalLatencyMs: number;
  readonly taskDiagnostics: readonly ToolTaskDiagnostic[];
}

export interface ModelProbeExecution {
  readonly probeResult: ProbeResult;
  readonly receipt: WiresealReceipt;
  readonly modelId: string;
  readonly upstreamProvider: UpstreamProviderId;
  readonly upstreamModelId: string;
  readonly probeTrack: ProbeTrack;
  readonly logprobOutcome: LogprobProbeOutcome | null;
  readonly behavioralOutcome: BehavioralProbeOutcome | null;
  readonly toolOutcome: ToolVerifierOutcome | null;
  readonly needleRecallScore: number | null;
  readonly silentFallbackDetected: boolean;
  readonly ttftMs: number | null;
  readonly tokensPerSec: number | null;
  readonly latencyMs: number;
}

export interface MerkleInclusionProofBundle {
  readonly index: number;
  readonly treeSize: number;
  readonly leafHashHex: string;
  readonly rootHashBase64: string;
  readonly hashesBase64: readonly string[];
  readonly checkpointNote: string;
  readonly origin: string;
}

export interface QuarantineTransition {
  readonly modelId: string;
  readonly upstreamProvider: string;
  readonly action: 'quarantined' | 'reinstated';
  readonly reason: string;
  readonly consecutiveFailures: number;
  readonly triggerReceiptId: string;
  readonly occurredAt: string;
}

export interface PublishProbeOutcome {
  readonly merkleIndex: number;
  readonly treeSize: number;
  readonly rootHashBase64: string;
  readonly checkpointNote: string;
  readonly receipt: WiresealReceipt;
  readonly probeResult: ProbeResult;
  readonly modelSnapshot: ModelStatusSnapshot;
  readonly quarantineTransition: QuarantineTransition | null;
  readonly githubMirrored: boolean;
}

const ActiveLiveProofQuotaSourceSchema = z.enum([
  'byok',
  'oauth-openrouter',
  'oauth-bazaarlink',
  'oauth-orcarouter',
  'oauth-kilo',
  'oauth-cloudflare',
  'oauth-kado',
  'zero-signup-cloud',
  'playground-byok',
]);

export const LiveProofRequestSchema = z
  .object({
    modelId: z.string().trim().min(1).max(200),
    prompt: z.string().trim().min(1).max(4000).optional(),
    nonce: z
      .string()
      .trim()
      .min(8, 'nonce must be at least 8 characters')
      .max(128, 'nonce must be at most 128 characters')
      .regex(/^[A-Za-z0-9._:-]+$/, 'nonce may only contain URL-safe characters'),
    upstreamOverride: z.enum(UPSTREAM_PROVIDER_IDS).optional(),
    zdrOnly: z.boolean().optional(),
    /** Caller-owned RAM-only provider key (required at runtime; NEVER stored, logged, or operator-owned). */
    providerApiKey: z.string().trim().min(1).max(512).optional(),
    /** Optional active quotaSource attestation override (retired sources rejected on new probes). */
    quotaSource: ActiveLiveProofQuotaSourceSchema.optional(),
    /** Minimal-token probe cap bounded to 1..512 tokens (Track A anchor stays 1; Track B reasoning models default to 256). */
    maxTokens: z.number().int().min(1).max(512).optional(),
    /** When true (or default on Track B tool-capable models without a custom prompt), runs strict tool-call JSON fidelity check. */
    includeToolCheck: z.boolean().optional(),
    /** When true, skips mutating global `models:status:latest` KV (prevents custom/unauthenticated probes from altering public scores). */
    skipGlobalStatusMutation: z.boolean().optional(),
  })
  .strict();

export type LiveProofRequest = z.infer<typeof LiveProofRequestSchema>;

export interface LiveProofTelemetry {
  readonly trustScore: import('@wireseal/shared').TrustScoreBreakdown;
  readonly measurements: {
    readonly checkedAt: string;
    readonly historySamples: number;
    readonly passRate7d: number | null;
    readonly needleRecallScore: number | null;
    readonly toolCallF1: number | null;
    readonly merkleLogConsistent: boolean | null;
    readonly toolChallengeMatched: boolean | null;
    readonly nonceMatched: boolean | null;
  };
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly upstreamProvider: UpstreamProviderId;
  readonly upstreamOrigin: string;
  readonly upstreamModelId: string;
  readonly upstreamModelRequested: string;
  readonly upstreamModelReturned: string | null;
  readonly probeTrack: ProbeTrack;
  readonly verificationTrack: VerificationTrackTag;
  readonly calibrationSource: FingerprintCalibrationSource;
  readonly proofTier: ProofTier;
  readonly latencyMs: number;
  readonly ttftMs: number | null;
  readonly tokensPerSec: number | null;
  readonly silentSwapDetected: boolean;
  readonly silentFallbackDetected: boolean;
  readonly toolCallSafety: ToolCallSafety;
  readonly logprobsAvailable: boolean;
  readonly jsDivergence: number | null;
  readonly logprobDrift: number | null;
  readonly topTokenLogprob: number | null;
  readonly apiTailScore: number | null;
  readonly behavioralScore: number | null;
  readonly responsePreview: string;
}

export interface LiveProofResponse {
  readonly ok: true;
  readonly passed: boolean;
  readonly nonce: string;
  readonly challengeBindingSha256: string;
  readonly checkedAt: string;
  readonly durationMs: number;
  readonly receipt: WiresealReceipt;
  readonly merkleCheckpoint: StoredCheckpoint;
  readonly merkleProof: MerkleInclusionProofBundle;
  readonly publicJwk: Ed25519PublicJwk;
  readonly telemetry: LiveProofTelemetry;
}

export interface CompactionSummary {
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly receiptsCompacted: number;
  readonly receiptsPruned: number;
  readonly treeSize: number;
  readonly checkpointUpdated: boolean;
  readonly checkpoint: StoredCheckpoint | null;
  readonly modelsPublished: number;
  readonly incidentsObserved: number;
  readonly kvWrites: number;
  readonly stateCounts: Readonly<Record<VerificationState, number>>;
}

/**
 * Compact internal state persisted under a single KV key (`verifier:state:v1`)
 * so cron execution stays well below KV Free's 1,000 writes/day cap.
 */
export interface ProbeHistoryEntry {
  readonly checkedAt: string;
  readonly passed: boolean;
  readonly upstreamProvider: string;
  readonly toolCallF1: number | null;
  readonly needleRecallScore: number | null;
  readonly silentFallbackDetected: boolean;
  readonly ttftMs: number | null;
  readonly tokensPerSec: number | null;
}

export interface VerifierStateSnapshot {
  readonly version: 1;
  readonly cursor: number;
  readonly consecutiveFailuresByRoute: Record<string, number>;
  readonly quarantinedRoutesByModel: Record<string, string[]>;
  readonly historyByModel: Record<string, ProbeHistoryEntry[]>;
  readonly lastUpdatedAt: string;
}

export interface CronRunSummary {
  readonly cron: string;
  readonly action: 'compact-batch' | 'probe-batch' | 'prune-receipts';
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly probesExecuted: number;
  readonly probesPassed: number;
  readonly probesFailed: number;
  readonly quarantinedEvents: number;
  readonly deletedExpiredReceipts: number;
  readonly receiptsCompacted?: number;
  readonly modelsPublished?: number;
  readonly incidentsObserved?: number;
  readonly treeSize: number | null;
  readonly kvWrites: number;
  readonly compaction?: CompactionSummary;
}
