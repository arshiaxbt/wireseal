// SPDX-License-Identifier: Apache-2.0
import {
  CLI_VERSION as _CLI_VERSION,
  DEFAULT_STATE_FILE as _DEFAULT_STATE_FILE,
  formatChatCitations as _formatChatCitations,
  formatChatResult as _formatChatResult,
  formatChatTurnFooter as _formatChatTurnFooter,
  formatLogVerifyResult as _formatLogVerifyResult,
  formatReceiptResult as _formatReceiptResult,
  getBooleanFlag,
  HEADER_WIRESEAL_WEB_CITATIONS as _HEADER_WIRESEAL_WEB_CITATIONS,
  parseArgs,
  parseWebCitationsHeader as _parseWebCitationsHeader,
  runChat as _runChat,
  runChatRepl as _runChatRepl,
  runCli as _runCli,
  runCombos as _runCombos,
  runCooldownsClear as _runCooldownsClear,
  runDiffAudit as _runDiffAudit,
  runDoctor as _runDoctor,
  runInit as _runInit,
  runLogin as _runLogin,
  runLogVerification as _runLogVerification,
  runMcpBridge as _runMcpBridge,
  runModels as _runModels,
  runProbe as _runProbe,
  runReceiptVerification as _runReceiptVerification,
  runReceiptVerificationWithRetry as _runReceiptVerificationWithRetry,
  runUsage as _runUsage,
  streamChatTurn as _streamChatTurn,
} from 'wireseal-verify';
import { completionUsage, generateCompletion } from './completion.js';
import type {
  ChatCommandOptions,
  ChatReplOptions,
  ChatReplResult,
  ChatResult,
  ChatWebCitation,
  CliIo,
  CombosCommandOptions,
  CombosResult,
  CooldownsClearOptions,
  CooldownsClearResult,
  DiffCommandOptions,
  DiffResult,
  DoctorCommandOptions,
  DoctorResult,
  InitCommandOptions,
  InitResult,
  LoginCommandOptions,
  LoginResult,
  LogVerifyOptions,
  LogVerifyResult,
  McpBridgeOptions,
  McpBridgeResult,
  ModelsCommandOptions,
  ModelsResult,
  ProbeCommandOptions,
  ProbeResult,
  ReceiptCommandOptions,
  ReceiptVerificationResult,
  StreamChatTurnOptions,
  StreamChatTurnResult,
  UsageCommandOptions,
  UsageResult,
} from './types.js';

export type {
  ChatCommandOptions,
  ChatMessage,
  ChatReplOptions,
  ChatReplResult,
  ChatResult,
  ChatWebCitation,
  ClearedCooldownEntry,
  CliComboEntry,
  CliIo,
  CliModelEntry,
  CombosCommandOptions,
  CombosResult,
  ConcreteInitClient,
  CooldownsClearOptions,
  CooldownsClearResult,
  DiffCommandOptions,
  DiffPromptComparison,
  DiffProvider,
  DiffResult,
  DoctorCheckItem,
  DoctorCommandOptions,
  DoctorResult,
  FetchLike,
  InitClientTarget,
  InitCommandOptions,
  InitFileAction,
  InitInstructionSnippet,
  InitResult,
  InitSmokeTestResult,
  LoginCommandOptions,
  LoginResult,
  LogVerifyOptions,
  LogVerifyResult,
  McpBridgeOptions,
  McpBridgeResult,
  ModelsCommandOptions,
  ModelsResult,
  ProbeCommandOptions,
  ProbeResult,
  ReceiptCommandOptions,
  ReceiptVerificationResult,
  SingleProbeOutcome,
  StreamChatTurnOptions,
  StreamChatTurnResult,
  UsageCommandOptions,
  UsageResult,
  UsageWindow,
  WiresealPrivacyPolicy,
  WiresealProofTier,
  WiresealQuotaSource,
  WiresealVerifiedReceipt,
} from './types.js';

export const CLI_VERSION: string = _CLI_VERSION;
export const DEFAULT_STATE_FILE: string = _DEFAULT_STATE_FILE;
export const HEADER_WIRESEAL_WEB_CITATIONS: string = _HEADER_WIRESEAL_WEB_CITATIONS;

export async function runCli(argv: readonly string[], io?: CliIo): Promise<number> {
  const { command, flags, positionals } = parseArgs(argv);
  if (getBooleanFlag(flags, 'version')) return _runCli(argv, io);

  const stdout = io?.stdout ?? console.log;
  if (command === 'completion') {
    if (getBooleanFlag(flags, 'help')) {
      stdout(`Usage: ${completionUsage}`);
      return 0;
    }
    const script = positionals.length === 1 && Object.keys(flags).length === 0
      ? generateCompletion(positionals[0]!)
      : undefined;
    if (!script) {
      const stderr = io?.stderr ?? console.error;
      stderr(`Usage: ${completionUsage}`);
      return 1;
    }
    stdout(script);
    return 0;
  }

  const code = await _runCli(argv, io);
  if (!command || getBooleanFlag(flags, 'help')) {
    stdout(`\nShell completion:\n  ${completionUsage}`);
  }
  return code;
}

export const runInit: (options?: InitCommandOptions) => Promise<InitResult> = _runInit;
export const runLogin: (options?: LoginCommandOptions) => Promise<LoginResult> = _runLogin;
export const runModels: (options?: ModelsCommandOptions) => Promise<ModelsResult> = _runModels;
export const runUsage: (options?: UsageCommandOptions) => Promise<UsageResult> = _runUsage;
export const runChat: (options: ChatCommandOptions) => Promise<ChatResult> = _runChat;
export const streamChatTurn: (
  options: StreamChatTurnOptions,
) => Promise<StreamChatTurnResult> = _streamChatTurn;
export const parseWebCitationsHeader: (raw: string | null) => readonly ChatWebCitation[] =
  _parseWebCitationsHeader;
export const formatChatCitations: (
  citations: readonly ChatWebCitation[],
  noColor?: boolean,
) => string = _formatChatCitations;
export const formatChatTurnFooter: (result: StreamChatTurnResult, noColor?: boolean) => string =
  _formatChatTurnFooter;
export const formatChatResult: (result: ChatResult, noColor?: boolean) => string =
  _formatChatResult;
export const runChatRepl: (options?: ChatReplOptions) => Promise<ChatReplResult> = _runChatRepl;
export const runCombos: (options?: CombosCommandOptions) => Promise<CombosResult> = _runCombos;
export const runCooldownsClear: (
  options?: CooldownsClearOptions,
) => Promise<CooldownsClearResult> = _runCooldownsClear;
export const runDoctor: (options?: DoctorCommandOptions) => Promise<DoctorResult> = _runDoctor;
export const runMcpBridge: (options?: McpBridgeOptions) => Promise<McpBridgeResult> = _runMcpBridge;
export const runReceiptVerification: (
  options: ReceiptCommandOptions,
) => Promise<ReceiptVerificationResult> = _runReceiptVerification;
export const runReceiptVerificationWithRetry: (
  options: ReceiptCommandOptions & { readonly retryDelaysMs?: readonly number[] },
) => Promise<ReceiptVerificationResult> = _runReceiptVerificationWithRetry;
export const formatReceiptResult: (
  result: ReceiptVerificationResult,
  noColor?: boolean,
) => string = _formatReceiptResult;
export const runLogVerification: (options?: LogVerifyOptions) => Promise<LogVerifyResult> =
  _runLogVerification;
export const formatLogVerifyResult: (result: LogVerifyResult, noColor?: boolean) => string =
  _formatLogVerifyResult;
export const runProbe: (options: ProbeCommandOptions) => Promise<ProbeResult> = _runProbe;
export const runDiffAudit: (options: DiffCommandOptions) => Promise<DiffResult> = _runDiffAudit;
