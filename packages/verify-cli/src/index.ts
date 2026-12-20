export { runCli, CLI_VERSION, type CliIo } from './cli.js';
export {
  runReceiptVerification,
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
export { parseArgs, getStringFlag, getBooleanFlag, type ParsedArgs } from './lib/args.js';
export { createStyler, isColorDisabled, type Styler } from './lib/format.js';
export {
  DEFAULT_API_BASE_URL,
  normalizeApiBaseUrl,
  fetchJwks,
  resolvePublicKeys,
  type FetchLike,
} from './lib/http.js';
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
