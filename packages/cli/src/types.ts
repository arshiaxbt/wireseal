// SPDX-License-Identifier: Apache-2.0
import type { Readable } from 'node:stream';

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly writeRaw?: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly stdin?: Readable;
  readonly fetchFn?: FetchLike;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
  readonly homeDir?: string;
  readonly stdinIsTTY?: boolean;
  readonly promptForKey?: () => Promise<string>;
  readonly openBrowserFn?: (url: string) => Promise<boolean>;
}

export type InitClientTarget =
  | 'claude-code'
  | 'cursor'
  | 'cline'
  | 'opencode'
  | 'codex'
  | 'windsurf'
  | 'zed'
  | 'continue'
  | 'aider'
  | 'goose'
  | 'crush'
  | 'cherry-studio'
  | 'roo-code'
  | 'openwebui'
  | 'pi'
  | 'openclaw'
  | 'qwen-code'
  | 'nanobot'
  | 'factory-droid'
  | 'raycast'
  | 'librechat'
  | 'env'
  | 'all';

export type ConcreteInitClient = Exclude<InitClientTarget, 'all'>;

export interface InitCommandOptions {
  readonly apiKey?: string;
  readonly apiBaseUrl?: string;
  readonly webBaseUrl?: string;
  readonly client?: InitClientTarget;
  readonly redact?: boolean;
  readonly online?: boolean;
  readonly compact?: boolean;
  readonly cache?: boolean;
  readonly fast?: boolean;
  readonly fallback?: boolean;
  readonly zdr?: boolean;
  readonly model?: string;
  readonly neverStop?: boolean;
  readonly nonInteractive?: boolean;
  readonly dryRun?: boolean;
  readonly json?: boolean;
  readonly noColor?: boolean;
  readonly cwd?: string;
  readonly homeDir?: string;
  readonly fetchFn?: FetchLike;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly stdinIsTTY?: boolean;
  readonly promptForApiKey?: () => Promise<string>;
}

export interface InitFileAction {
  readonly client: ConcreteInitClient;
  readonly filePath: string;
  readonly action: 'create' | 'merge' | 'dry-run-create' | 'dry-run-merge' | 'updated' | 'dry-run-update' | 'unchanged';
  readonly written: boolean;
  readonly content: string;
}

export interface InitInstructionSnippet {
  readonly client:
    | 'cursor'
    | 'cline'
    | 'windsurf'
    | 'roo-code'
    | 'openwebui'
    | 'cherry-studio'
    | 'openclaw'
    | 'librechat';
  readonly title: string;
  readonly steps: readonly string[];
  readonly snippet: string;
}

export interface InitSmokeTestResult {
  readonly ran: boolean;
  readonly skippedReason: string | null;
  readonly ok: boolean | null;
  readonly status: number | null;
  readonly latencyMs: number | null;
  readonly receiptId: string | null;
  readonly signatureValid: boolean | null;
  readonly modelServed: string | null;
  readonly upstreamProvider: string | null;
  readonly verifyUrl: string | null;
  readonly error: string | null;
}

export interface InitResult {
  readonly ok: boolean;
  readonly dryRun: boolean;
  readonly nonInteractive: boolean;
  readonly apiBaseUrl: string;
  readonly webBaseUrl: string;
  readonly inGitRepo: boolean;
  readonly zdrOnly: boolean;
  readonly neverStop: boolean;
  readonly model: string;
  readonly detectedClients: readonly ConcreteInitClient[];
  readonly selectedClients: readonly ConcreteInitClient[];
  readonly keyConfigured: boolean;
  readonly files: readonly InitFileAction[];
  readonly instructions: readonly InitInstructionSnippet[];
  readonly smokeTest: InitSmokeTestResult;
  readonly errors: readonly string[];
}

export interface LoginCommandOptions {
  readonly apiKey?: string;
  readonly apiBaseUrl?: string;
  readonly keysUrl?: string;
  readonly noOpen?: boolean;
  readonly homeDir?: string;
  readonly fetchFn?: FetchLike;
  readonly stdinIsTTY?: boolean;
  readonly promptForKey?: () => Promise<string>;
  readonly openBrowserFn?: (url: string) => Promise<boolean>;
  readonly stderr?: (text: string) => void;
}

export interface LoginResult {
  readonly ok: boolean;
  readonly apiBaseUrl: string;
  readonly keysUrl: string;
  readonly browserOpened: boolean;
  readonly configPath: string | null;
  readonly keyPrefix: string | null;
  readonly connectedModelsCount: number | null;
  readonly totalModelsCount: number | null;
  readonly error: string | null;
}

export interface ModelsCommandOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
  readonly homeDir?: string;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly zdrOnly?: boolean;
  readonly modality?: string;
  readonly fetchFn?: FetchLike;
}

export interface CliModelEntry {
  readonly id: string;
  readonly ownedBy: string;
  readonly modality: string;
  readonly zdr: boolean;
  readonly zdrCapable: boolean;
  readonly accessible: boolean | null;
  readonly isAlias: boolean;
  readonly isCombo: boolean;
  readonly p50TtftMs: number | null;
}

export interface ModelsResult {
  readonly ok: boolean;
  readonly apiBaseUrl: string;
  readonly filters: {
    readonly zdrOnly: boolean;
    readonly modality: string | null;
  };
  readonly count: number;
  readonly models: readonly CliModelEntry[];
  readonly error: string | null;
}

export type UsageWindow = '24h' | '7d' | '30d';

export interface UsageCommandOptions {
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly window?: UsageWindow;
  readonly fetchFn?: FetchLike;
}

export interface UsageResult {
  readonly ok: boolean;
  readonly apiBaseUrl: string;
  readonly window: UsageWindow;
  readonly telemetry: Record<string, unknown> | null;
  readonly error: string | null;
}

export interface ChatWebCitation {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
  readonly source: string;
}

export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export interface ChatCommandOptions {
  readonly prompt: string;
  readonly model?: string;
  readonly systemPrompt?: string;
  readonly zdr?: boolean;
  readonly redact?: boolean;
  readonly online?: boolean;
  readonly compact?: boolean;
  readonly cache?: boolean;
  readonly neverStop?: boolean;
  readonly persistReceipt?: boolean;
  readonly sessionId?: string;
  readonly signal?: AbortSignal;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly fetchFn?: FetchLike;
}

export interface ChatResult {
  readonly ok: boolean;
  readonly apiBaseUrl: string;
  readonly modelRequested: string;
  readonly content: string;
  readonly receiptId: string | null;
  readonly signature: string | null;
  readonly modelServed: string | null;
  readonly upstreamProvider: string | null;
  readonly redactedCount: number;
  readonly webSources: string | null;
  readonly webCitations: readonly ChatWebCitation[];
  readonly usage: Record<string, unknown> | null;
  readonly error: string | null;
}

export interface StreamChatTurnOptions {
  readonly messages: readonly ChatMessage[];
  readonly model?: string;
  readonly zdr?: boolean;
  readonly redact?: boolean;
  readonly online?: boolean;
  readonly compact?: boolean;
  readonly cache?: boolean;
  readonly neverStop?: boolean;
  readonly persistReceipt?: boolean;
  readonly sessionId?: string;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly signal?: AbortSignal;
  readonly fetchFn?: FetchLike;
  readonly onContentDelta?: (delta: string) => void;
  readonly onReasoningDelta?: (delta: string) => void;
}

export interface StreamChatTurnResult {
  readonly ok: boolean;
  readonly aborted: boolean;
  readonly apiBaseUrl: string;
  readonly modelRequested: string;
  readonly content: string;
  readonly reasoning: string;
  readonly receiptId: string | null;
  readonly signature: string | null;
  readonly keyId: string | null;
  readonly modelServed: string | null;
  readonly upstreamProvider: string | null;
  readonly zdrEnforced: boolean;
  readonly neverStopActive: boolean;
  readonly cacheStatus: string | null;
  readonly failoverCount: number;
  readonly redactedCount: number;
  readonly webSources: string | null;
  readonly webCitations: readonly ChatWebCitation[];
  readonly toolSafety: string | null;
  readonly silentSwap: boolean;
  readonly receiptPersisted: boolean | null;
  readonly latencyMs: number;
  readonly usage: Record<string, unknown> | null;
  readonly error: string | null;
}

export interface ChatReplOptions {
  readonly model?: string;
  readonly systemPrompt?: string;
  readonly zdr?: boolean;
  readonly redact?: boolean;
  readonly online?: boolean;
  readonly compact?: boolean;
  readonly cache?: boolean;
  readonly neverStop?: boolean;
  readonly showThinking?: boolean;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly sessionId?: string;
  readonly noColor?: boolean;
  readonly stdin?: Readable;
  readonly stdout?: (text: string) => void;
  readonly writeRaw?: (text: string) => void;
  readonly stderr?: (text: string) => void;
  readonly fetchFn?: FetchLike;
  readonly verifyRetryDelaysMs?: readonly number[];
}

export interface ChatReplResult {
  readonly ok: boolean;
  readonly sessionId: string;
  readonly turns: number;
  readonly lastReceiptId: string | null;
  readonly model: string;
  readonly error: string | null;
}

export interface CombosCommandOptions {
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly fetchFn?: FetchLike;
}

export interface CliComboEntry {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly accessible: boolean | null;
}

export interface CombosResult {
  readonly ok: boolean;
  readonly apiBaseUrl: string;
  readonly count: number;
  readonly combos: readonly CliComboEntry[];
  readonly error: string | null;
}

export interface CooldownsClearOptions {
  readonly provider?: string;
  readonly keyLabel?: string;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly fetchFn?: FetchLike;
}

export interface ClearedCooldownEntry {
  readonly provider: string;
  readonly keyLabel: string | null;
  readonly cleared: boolean;
  readonly clearedCount: number;
}

export interface CooldownsClearResult {
  readonly ok: boolean;
  readonly apiBaseUrl: string;
  readonly cleared: readonly ClearedCooldownEntry[];
  readonly totalCleared: number;
  readonly error: string | null;
}

export interface DoctorCommandOptions {
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly cwd?: string;
  readonly homeDir?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchFn?: FetchLike;
}

export interface DoctorCheckItem {
  readonly name: string;
  readonly status: 'pass' | 'warn' | 'fail';
  readonly detail: string;
}

export interface DoctorResult {
  readonly ok: boolean;
  readonly apiBaseUrl: string;
  readonly hasApiKey: boolean;
  readonly apiKeySource: 'flag' | 'env' | 'dotenv' | 'config' | 'claude-settings' | 'none';
  readonly connectedModelsCount: number | null;
  readonly treeSize: number | null;
  readonly checks: readonly DoctorCheckItem[];
}

export type DoctorClientTarget =
  | 'claude-code'
  | 'opencode'
  | 'cline'
  | 'cursor'
  | 'grok-build';

export type DoctorProtocol = 'chat' | 'responses' | 'messages';

export interface ClientDoctorCheckItem {
  readonly id: string;
  readonly name: string;
  readonly status: 'pass' | 'warn' | 'fail';
  readonly detail: string;
}

export interface ClientDoctorOptions {
  readonly client?: DoctorClientTarget;
  readonly url?: string;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly live?: boolean;
  readonly timeoutMs?: number;
  readonly fetchFn?: FetchLike;
}

export interface ClientDoctorResult {
  readonly ok: boolean;
  readonly mode: 'offline' | 'live';
  readonly client: DoctorClientTarget;
  readonly gatewayOrigin: string;
  readonly protocolsRequired: readonly DoctorProtocol[];
  readonly mcpTransportNote: string;
  readonly modelCount: number | null;
  readonly treeSize: number | null;
  readonly receiptVerified: boolean | null;
  readonly zdrPreserved: boolean | null;
  readonly checks: readonly ClientDoctorCheckItem[];
  readonly shareableSummary: string;
}

export interface McpBridgeOptions {
  readonly homeDir?: string;
  readonly gatewayUrl?: string;
  readonly apiKey?: string;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly input?: Readable;
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
  readonly fetchFn?: FetchLike;
}

export interface McpBridgeResult {
  readonly ok: boolean;
  readonly messagesProcessed: number;
  readonly errorsCount: number;
}

export type WiresealProofTier = 'T1-Audited' | 'T2-Proven' | 'T3-Attested';

export type WiresealQuotaSource =
  | 'sandbox'
  | 'byok'
  | 'oauth-openrouter'
  | 'oauth-bazaarlink'
  | 'oauth-orcarouter'
  | 'oauth-kilo'
  | 'oauth-cloudflare'
  | 'oauth-kado'
  | 'oauth-pollinations'
  | 'zero-signup-cloud'
  | 'playground-byok';

export type WiresealPrivacyPolicy = 'zdr' | 'upstream-logs-no-train' | 'upstream-trains';

export interface WiresealVerifiedReceipt {
  readonly version: '1';
  readonly receiptId: string;
  readonly issuedAt: string;
  readonly keyId: string;
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly upstreamProvider: string;
  readonly upstreamRequestId: string | null;
  readonly proofTier: WiresealProofTier;
  readonly quotaSource: WiresealQuotaSource;
  readonly stream: boolean;
  readonly requestSha256: string;
  readonly responseSha256: string;
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly ttftMs: number | null;
  readonly latencyMs: number | null;
  readonly upstreamOrigin?: string;
  readonly upstreamModelRequested?: string;
  readonly upstreamModelReturned?: string | null;
  readonly silentSwapDetected?: boolean;
  readonly toolCallSafety?: string;
  readonly zdrEnforced?: boolean;
  readonly privacyPolicy?: WiresealPrivacyPolicy;
  readonly failoverCount?: number;
  readonly failoverReason?: string;
  readonly attemptedProviders?: readonly string[];
  readonly routeTier?: string;
  readonly routeReason?: string;
  readonly comboSlug?: string;
  readonly neverStopActive?: boolean;
  readonly signature: string;
  readonly merkleIndex?: number | null;
  readonly merkleRoot?: string | null;
}

export interface ReceiptCommandOptions {
  readonly receiptId: string;
  readonly apiBaseUrl?: string;
  readonly json?: boolean;
  readonly noColor?: boolean;
  readonly signal?: AbortSignal;
  readonly fetchFn?: FetchLike;
}

export interface ReceiptVerificationResult {
  readonly ok: boolean;
  readonly receiptLookupStatus?: number;
  readonly receiptId: string;
  readonly signatureValid: boolean;
  readonly keyId: string | null;
  readonly silentFallbackDetected: boolean;
  readonly merkle: {
    readonly checked: boolean;
    readonly inclusionValid: boolean | null;
    readonly checkpointValid: boolean | null;
    readonly index: number | null;
    readonly treeSize: number | null;
    readonly rootHashBase64: string | null;
  };
  readonly receipt: WiresealVerifiedReceipt | null;
  readonly errors: readonly string[];
}

export interface LogVerifyOptions {
  readonly apiBaseUrl?: string;
  readonly stateFile?: string;
  readonly json?: boolean;
  readonly noColor?: boolean;
  readonly fetchFn?: FetchLike;
}

export interface LogVerifyResult {
  readonly ok: boolean;
  readonly mode: 'initial-pin' | 'unchanged' | 'consistent-growth' | 'failed';
  readonly origin: string | null;
  readonly keyName: string | null;
  readonly previousTreeSize: number | null;
  readonly currentTreeSize: number | null;
  readonly currentRootHashBase64: string | null;
  readonly checkpointSignatureValid: boolean;
  readonly consistencyVerified: boolean | null;
  readonly tilesFetched: number;
  readonly stateFile: string;
  readonly stateUpdated: boolean;
  readonly errors: readonly string[];
}

export interface ProbeCommandOptions {
  readonly model: string;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly json?: boolean;
  readonly noColor?: boolean;
  readonly fetchFn?: FetchLike;
}

export interface SingleProbeOutcome {
  readonly kind: 'behavioral' | 'tool-call' | 'logprob';
  readonly status: 'pass' | 'fail' | 'unsupported';
  readonly latencyMs: number;
  readonly modelRequested: string | null;
  readonly modelServed: string | null;
  readonly upstreamProvider: string | null;
  readonly proofTier: string | null;
  readonly receiptId: string | null;
  readonly receiptSignatureValid: boolean | null;
  readonly requestHashMatches: boolean | null;
  readonly detail: string;
}

export interface ProbeResult {
  readonly ok: boolean;
  readonly model: string;
  readonly silentFallbackDetected: boolean;
  readonly receiptVerified: boolean;
  readonly probes: readonly SingleProbeOutcome[];
  readonly errors: readonly string[];
}

export type DiffProvider =
  | 'openrouter'
  | 'google-ai-studio'
  | 'google'
  | 'nvidia-nim'
  | 'groq'
  | 'cloudflare-workers-ai'
  | 'kilo-gateway'
  | 'requesty'
  | 'cohere'
  | 'vaaya'
  | 'clod'
  | 'freeinference'
  | 'orcarouter'
  | 'bazaarlink'
  | 'nous-portal'
  | 'amd-token-factory'
  | 'modelscope'
  | 'coarena'
  | 'kado'
  | 'aihorde'
  | 'blockrun'
  | 'munito'
  | 'tokenrouter'
  | 'dl-new'
  | 'kitani'
  | 'tokenharbor'
  | 'zro'
  | 'waterfall'
  | 'llmtr'
  | 'gonka'
  | 'runcrate'
  | 'routeway'
  | 'merkium'
  | 'opentyphoon'
  | 'plugsky'
  | 'malibu'
  | 'synap402'
  | 'moondream'
  | 'inpherio'
  | 'siliconflow'
  | 'llm-kiwi'
  | 'z-ai'
  | 'inferaft'
  | 'openai'
  | 'deepseek';

export interface DiffCommandOptions {
  readonly model: string;
  readonly byokKey: string;
  readonly provider: DiffProvider;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly prompts?: number;
  readonly json?: boolean;
  readonly noColor?: boolean;
  readonly fetchFn?: FetchLike;
}

export interface DiffPromptComparison {
  readonly promptId: string;
  readonly kind: 'behavioral' | 'tool-call' | 'logprob';
  readonly officialLatencyMs: number;
  readonly wiresealLatencyMs: number;
  readonly latencyDeltaMs: number;
  readonly officialOk: boolean;
  readonly wiresealOk: boolean;
  readonly textJaccard: number | null;
  readonly logprobOverlapRatio: number | null;
  readonly logprobMeanAbsDelta: number | null;
  readonly logprobJsDivergence: number | null;
  readonly toolSchemaConsistent: boolean | null;
  readonly receiptId: string | null;
  readonly receiptSignatureValid: boolean | null;
  readonly silentFallbackDetected: boolean;
}

export interface DiffResult {
  readonly ok: boolean;
  readonly verdict: 'consistent' | 'suspicious' | 'failed';
  readonly model: string;
  readonly provider: DiffProvider;
  readonly promptsRun: number;
  readonly allReceiptsVerified: boolean;
  readonly silentFallbackDetected: boolean;
  readonly avgOfficialLatencyMs: number;
  readonly avgWiresealLatencyMs: number;
  readonly comparisons: readonly DiffPromptComparison[];
  readonly errors: readonly string[];
}

export type RunClientTarget = 'claude' | 'codex' | 'opencode';

export interface RunSpawnRequest {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly stdio: 'inherit';
}

export interface RunSpawnOutcome {
  readonly exitCode: number;
  readonly signal: NodeJS.Signals | null;
}

export type RunSpawnFn = (request: RunSpawnRequest) => Promise<RunSpawnOutcome>;

export interface RunPricingSummary {
  readonly estimatedUsd: number;
  readonly hasKnownPricing: boolean;
  readonly totalTokens: number;
  readonly pricedTokens: number;
  readonly unpricedTokens: number;
  readonly coveragePct: number | null;
  readonly unpricedModels: readonly string[];
  readonly methodology: 'list-price-equivalent';
}

export interface RunSessionReport {
  readonly client: RunClientTarget;
  readonly sessionId: string;
  readonly model: string;
  readonly zdrOnly: boolean;
  readonly neverStop: boolean;
  readonly durationMs: number;
  readonly exitCode: number;
  readonly signal: NodeJS.Signals | null;
  readonly telemetryAvailable: boolean;
  readonly requestsDelta: number | null;
  readonly failoversDelta: number | null;
  readonly promptTokensDelta: number | null;
  readonly completionTokensDelta: number | null;
  readonly pricing: RunPricingSummary | null;
}

export interface RunCommandOptions {
  readonly client: RunClientTarget;
  readonly clientArgs?: readonly string[];
  readonly apiKey?: string;
  readonly apiBaseUrl?: string;
  readonly model?: string;
  readonly zdr?: boolean;
  readonly neverStop?: boolean;
  readonly redact?: boolean;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchFn?: FetchLike;
  readonly spawnFn?: RunSpawnFn;
  readonly sessionId?: string;
  readonly now?: () => number;
  readonly reportStream?: (text: string) => void;
  readonly noColor?: boolean;
}

export interface RunPreparedEnvironment {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly tempDir: string | null;
  readonly configPath: string | null;
  readonly sessionId: string;
  readonly model: string;
  readonly zdrOnly: boolean;
  readonly neverStop: boolean;
}

export interface RunCommandResult {
  readonly ok: boolean;
  readonly exitCode: number;
  readonly report: RunSessionReport | null;
  readonly error: string | null;
}

export type AuditCheckStatus = 'pass' | 'warn' | 'fail' | 'skipped';

export interface AuditCheckItem {
  readonly id: string;
  readonly name: string;
  readonly status: AuditCheckStatus;
  readonly detail: string;
  readonly latencyMs: number | null;
}

export interface AuditCommandOptions {
  readonly url: string;
  readonly model?: string;
  readonly apiKey?: string;
  readonly timeoutMs?: number;
  readonly allowLocal?: boolean;
  readonly json?: boolean;
  readonly noColor?: boolean;
  readonly fetchFn?: FetchLike;
  readonly receiptRetryDelaysMs?: readonly number[];
}

export interface AuditSummaryCounts {
  readonly pass: number;
  readonly warn: number;
  readonly fail: number;
  readonly skipped: number;
}

export interface AuditReceiptSummary {
  readonly observed: boolean;
  readonly headersFound: readonly string[];
  readonly receiptId: string | null;
  readonly signatureValid: boolean | null;
  readonly modelServed: string | null;
  readonly upstreamProvider: string | null;
}

export interface AuditResult {
  readonly ok: boolean;
  readonly grade: 'A' | 'B' | 'C' | 'F';
  readonly targetUrl: string;
  readonly normalizedBaseUrl: string | null;
  readonly isHttps: boolean;
  readonly allowLocal: boolean;
  readonly apiKeyProvided: boolean;
  readonly modelsCount: number | null;
  readonly modelProbed: string | null;
  readonly modelReturned: string | null;
  readonly silentSwapDetected: boolean | null;
  readonly completionLatencyMs: number | null;
  readonly streamTtftMs: number | null;
  readonly streamTotalLatencyMs: number | null;
  readonly rateLimitHeaders: Readonly<Record<string, string>>;
  readonly receipt: AuditReceiptSummary;
  readonly checkpointTreeSize: number | null;
  readonly summary: AuditSummaryCounts;
  readonly checks: readonly AuditCheckItem[];
  readonly nextStep: string;
}

export type MigrateSource = 'openrouter' | 'litellm';

export interface MigrateCommandOptions {
  readonly from: MigrateSource;
  readonly path?: string;
  readonly cwd?: string;
  readonly homeDir?: string;
  readonly dryRun?: boolean;
  readonly apply?: boolean;
  readonly zdr?: boolean;
  readonly redact?: boolean;
  readonly json?: boolean;
  readonly noColor?: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface MigrateChangeEntry {
  readonly line: number;
  readonly kind: 'base-url' | 'model' | 'secret-preserved';
  readonly before: string;
  readonly after: string;
}

export interface MigrateFileResult {
  readonly filePath: string;
  readonly relativePath: string;
  readonly action: 'dry-run-update' | 'updated' | 'unchanged' | 'skipped-symlink' | 'skipped-large';
  readonly written: boolean;
  readonly backupPath?: string;
  readonly changes: readonly MigrateChangeEntry[];
}

export interface MigrateResult {
  readonly ok: boolean;
  readonly from: MigrateSource;
  readonly rootDir: string;
  readonly dryRun: boolean;
  readonly apply: boolean;
  readonly targetBaseUrl: string;
  readonly targetModel: string;
  readonly zdr: boolean;
  readonly redact: boolean;
  readonly scannedFiles: number;
  readonly matchedFiles: number;
  readonly modifiedFiles: number;
  readonly files: readonly MigrateFileResult[];
  readonly errors: readonly string[];
  readonly nextSteps: readonly string[];
}
