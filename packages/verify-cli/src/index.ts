// SPDX-License-Identifier: Apache-2.0
export { runCli, CLI_VERSION, type CliIo } from './run-cli.js';
export {
  runLogin,
  formatLoginResult,
  DEFAULT_KEYS_DASHBOARD_URL,
  type LoginCommandOptions,
  type LoginResult,
} from './commands/login.js';
export {
  runModels,
  formatModelsResult,
  type ModelsCommandOptions,
  type CliModelEntry,
  type ModelsResult,
} from './commands/models.js';
export {
  runUsage,
  formatUsageResult,
  isSupportedUsageWindow,
  SUPPORTED_USAGE_WINDOWS,
  type UsageWindow,
  type UsageCommandOptions,
  type UsageResult,
} from './commands/usage.js';
export {
  runChat,
  streamChatTurn,
  parseWebCitationsHeader,
  formatChatCitations,
  formatChatTurnFooter,
  formatChatResult,
  HEADER_WIRESEAL_WEB_CITATIONS,
  type ChatCommandOptions,
  type ChatMessage,
  type ChatResult,
  type ChatWebCitation,
  type StreamChatTurnOptions,
  type StreamChatTurnResult,
} from './commands/chat.js';
export {
  runChatRepl,
  type ChatReplOptions,
  type ChatReplResult,
} from './commands/chat-repl.js';
export {
  runCombos,
  formatCombosResult,
  type CombosCommandOptions,
  type CliComboEntry,
  type CombosResult,
} from './commands/combos.js';
export {
  runCooldownsClear,
  formatCooldownsClearResult,
  type CooldownsClearOptions,
  type ClearedCooldownEntry,
  type CooldownsClearResult,
} from './commands/cooldowns.js';
export {
  runInit,
  formatInitResult,
  deriveWebBaseUrl,
  detectGitRepository,
  detectInstalledClients,
  isSupportedInitClient,
  SUPPORTED_INIT_CLIENTS,
  type InitCommandOptions,
  type InitClientTarget,
  type ConcreteInitClient,
  type InitFileAction,
  type InitInstructionSnippet,
  type InitSmokeTestResult,
  type InitResult,
} from './commands/init.js';
export {
  runManagedClient,
  prepareManagedRunEnvironment,
  formatRunSessionReport,
  generateRunSessionId,
  isSupportedRunClient,
  SUPPORTED_RUN_CLIENTS,
  type RunClientTarget,
  type RunCommandOptions,
  type RunCommandResult,
  type RunPreparedEnvironment,
  type RunPricingSummary,
  type RunSessionReport,
  type RunSpawnFn,
  type RunSpawnOutcome,
  type RunSpawnRequest,
} from './commands/run.js';
export {
  runMcpBridge,
  resolveMcpApiKey,
  readApiKeyFromDotEnv,
  type McpBridgeOptions,
  type McpBridgeResult,
} from './commands/mcp.js';
export {
  runDoctor,
  formatDoctorResult,
  type DoctorCommandOptions,
  type DoctorCheckItem,
  type DoctorResult,
} from './commands/doctor.js';
export {
  runClientDoctor,
  formatClientDoctorResult,
  isSupportedDoctorClient,
  SUPPORTED_DOCTOR_CLIENTS,
  DOCTOR_CLIENT_PROFILES,
  type DoctorClientTarget,
  type DoctorProtocol,
  type DoctorClientProfile,
  type ClientDoctorCheckItem,
  type ClientDoctorOptions,
  type ClientDoctorResult,
} from './commands/doctor-client.js';
export {
  runAudit,
  formatAuditResult,
  validateAuditBaseUrl,
  isBlockedAuditHost,
  createSsrfSafeFetch,
  detectModelSwap,
  DEFAULT_AUDIT_TIMEOUT_MS,
  type AuditCheckStatus,
  type AuditCheckItem,
  type AuditCommandOptions,
  type AuditDnsLookupFn,
  type AuditSummaryCounts,
  type AuditReceiptSummary,
  type AuditResult,
  type AuditUrlValidation,
} from './commands/audit.js';
export {
  runMigrate,
  formatMigrateResult,
  isSupportedMigrateSource,
  buildTargetModelSlug,
  redactSecretsInText,
  SUPPORTED_MIGRATE_SOURCES,
  WIRESEAL_MIGRATE_BASE_URL,
  type MigrateSource,
  type MigrateCommandOptions,
  type MigrateChangeEntry,
  type MigrateFileResult,
  type MigrateResult,
} from './commands/migrate.js';
export {
  runReceiptVerification,
  runReceiptVerificationWithRetry,
  formatReceiptResult,
  type ReceiptCommandOptions,
  type ReceiptVerificationResult,
} from './commands/receipt.js';
export {
  runLogVerification,
  formatLogVerifyResult,
  DEFAULT_STATE_FILE,
  type LogVerifyOptions,
  type LogVerifyResult,
  type LocalCheckpointState,
} from './commands/log-verify.js';
export {
  runProbe,
  formatProbeResult,
  type ProbeCommandOptions,
  type ProbeResult,
  type SingleProbeOutcome,
} from './commands/probe.js';
export {
  runDiffAudit,
  formatDiffResult,
  isSupportedDiffProvider,
  SUPPORTED_DIFF_PROVIDERS,
  type DiffCommandOptions,
  type DiffProvider,
  type DiffResult,
  type DiffPromptComparison,
} from './commands/diff.js';
export { parseArgs, getStringFlag, getBooleanFlag, hasFlag, type ParsedArgs } from './lib/args.js';
export {
  getWiresealConfigPath,
  readWiresealConfig,
  writeWiresealConfig,
  resolveSavedApiKey,
  type WiresealCliConfig,
} from './lib/config.js';
export { createStyler, isColorDisabled, type Styler } from './lib/format.js';
export {
  DEFAULT_API_BASE_URL,
  normalizeApiBaseUrl,
  fetchJwks,
  resolvePublicKeys,
  type FetchLike,
} from './lib/http.js';
export type {
  WiresealEd25519PublicJwk,
  WiresealLlmProviderId,
  WiresealPrivacyPolicy,
  WiresealProofTier,
  WiresealPublicJwks,
  WiresealQuotaSource,
  WiresealVerifiedReceipt,
} from './lib/public-types.js';
export { TileFetcher } from './lib/merkle-tiles.js';
export {
  buildBehavioralPrompt,
  buildToolCallPrompt,
  buildLogprobPrompt,
  buildDiffPromptSuite,
  parseOpenAIChatResponse,
  validateToolCallSchema,
  compareLogprobs,
  computeTextJaccard,
  type BlindPromptCase,
  type ParsedChatResponse,
  type TopLogprobEntry,
} from './lib/probes.js';
