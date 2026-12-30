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
  getStringFlag,
  HEADER_WIRESEAL_WEB_CITATIONS as _HEADER_WIRESEAL_WEB_CITATIONS,
  parseArgs,
  parseWebCitationsHeader as _parseWebCitationsHeader,
  runChat as _runChat,
  runChatRepl as _runChatRepl,
  runCli as _runCli,
  runCombos as _runCombos,
  runCooldownsClear as _runCooldownsClear,
  runDiffAudit as _runDiffAudit,
  runInit as _runInit,
  runLogin as _runLogin,
  runLogVerification as _runLogVerification,
  runManagedClient as _runManagedClient,
  runMcpBridge as _runMcpBridge,
  formatRunSessionReport as _formatRunSessionReport,
  SUPPORTED_RUN_CLIENTS as _SUPPORTED_RUN_CLIENTS,
  runAudit as _runAudit,
  formatAuditResult as _formatAuditResult,
  runMigrate as _runMigrate,
  formatMigrateResult as _formatMigrateResult,
  SUPPORTED_MIGRATE_SOURCES as _SUPPORTED_MIGRATE_SOURCES,
  runModels as _runModels,
  runClientDoctor as _runClientDoctor,
  formatClientDoctorResult as _formatClientDoctorResult,
  isSupportedDoctorClient as _isSupportedDoctorClient,
  SUPPORTED_DOCTOR_CLIENTS as _SUPPORTED_DOCTOR_CLIENTS,
  runProbe as _runProbe,
  runReceiptVerification as _runReceiptVerification,
  runReceiptVerificationWithRetry as _runReceiptVerificationWithRetry,
  runUsage as _runUsage,
  streamChatTurn as _streamChatTurn,
} from 'wireseal-verify';
import { completionUsage, generateCompletion } from './completion.js';
import { doctorConfiguration, formatDoctorResult, runDoctor } from './doctor.js';
import type {
  AuditCommandOptions,
  AuditResult,
  ChatCommandOptions,
  ChatReplOptions,
  ChatReplResult,
  ChatResult,
  ChatWebCitation,
  CliIo,
  ClientDoctorOptions,
  ClientDoctorResult,
  CombosCommandOptions,
  CombosResult,
  CooldownsClearOptions,
  CooldownsClearResult,
  DiffCommandOptions,
  DiffResult,
  InitCommandOptions,
  InitResult,
  LoginCommandOptions,
  LoginResult,
  LogVerifyOptions,
  LogVerifyResult,
  McpBridgeOptions,
  McpBridgeResult,
  MigrateCommandOptions,
  MigrateResult,
  ModelsCommandOptions,
  ModelsResult,
  ProbeCommandOptions,
  ProbeResult,
  ReceiptCommandOptions,
  ReceiptVerificationResult,
  RunCommandOptions,
  RunCommandResult,
  RunSessionReport,
  StreamChatTurnOptions,
  StreamChatTurnResult,
  UsageCommandOptions,
  UsageResult,
} from './types.js';

export type {
  AuditCheckItem,
  AuditCheckStatus,
  AuditCommandOptions,
  AuditReceiptSummary,
  AuditResult,
  AuditSummaryCounts,
  ChatCommandOptions,
  ChatMessage,
  ChatReplOptions,
  ChatReplResult,
  ChatResult,
  ChatWebCitation,
  ClearedCooldownEntry,
  CliComboEntry,
  CliIo,
  ClientDoctorCheckItem,
  ClientDoctorOptions,
  ClientDoctorResult,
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
  DoctorClientTarget,
  DoctorCommandOptions,
  DoctorProtocol,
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
  MigrateChangeEntry,
  MigrateCommandOptions,
  MigrateFileResult,
  MigrateResult,
  MigrateSource,
  ModelsCommandOptions,
  ModelsResult,
  ProbeCommandOptions,
  ProbeResult,
  ReceiptCommandOptions,
  ReceiptVerificationResult,
  RunClientTarget,
  RunCommandOptions,
  RunCommandResult,
  RunPreparedEnvironment,
  RunPricingSummary,
  RunSessionReport,
  RunSpawnFn,
  RunSpawnOutcome,
  RunSpawnRequest,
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
export { runDoctor };

const doctorUsage = 'wireseal doctor [--api <url>] [--api-key <key> | --key <key>] [--json]';
const doctorClientUsage = `wireseal doctor [--client <${_SUPPORTED_DOCTOR_CLIENTS.join('|')}>] [--url <baseUrl>] [--live] [--json] [--report]`;

export async function runCli(argv: readonly string[], io?: CliIo): Promise<number> {
  const { command, flags, positionals } = parseArgs(argv);
  if (getBooleanFlag(flags, 'version')) return _runCli(argv, io);

  const stdout = io?.stdout ?? console.log;
  if (command === 'doctor') {
    if (getBooleanFlag(flags, 'help')) {
      stdout(`Usage:\n  ${doctorUsage}\n  ${doctorClientUsage}`);
      return 0;
    }
    if (flags.report !== undefined) {
      return _runCli(argv, {
        ...io, stdout, stderr: io?.stderr ?? console.error,
        doctorConfiguration: (client, target) => doctorConfiguration(client, target, io),
      });
    }
    const clientRaw = getStringFlag(flags, 'client');
    const liveFlag = getBooleanFlag(flags, 'live');
    if (clientRaw !== undefined || liveFlag || flags.url !== undefined) {
      if (clientRaw !== undefined && !_isSupportedDoctorClient(clientRaw)) {
        const stderr = io?.stderr ?? console.error;
        stderr(
          `Error: invalid --client "${clientRaw}". Supported: ${_SUPPORTED_DOCTOR_CLIENTS.join(', ')}`,
        );
        return 1;
      }
      return _runCli(argv, io);
    }
    const api = flags.gateway ?? flags['base-url'] ?? flags['api-base'] ?? flags.api;
    const result = await runDoctor({
      apiBaseUrl: typeof api === 'boolean' ? '' : api,
      apiKey: getStringFlag(flags, 'key') ?? getStringFlag(flags, 'api-key'),
      cwd: io?.cwd,
      homeDir: io?.homeDir,
      env: io?.env,
      fetchFn: io?.fetchFn,
    });
    stdout(getBooleanFlag(flags, 'json') ? JSON.stringify(result, null, 2) : formatDoctorResult(result));
    return result.ok ? 0 : 1;
  }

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

  if (!command || getBooleanFlag(flags, 'help')) {
    const code = await _runCli(argv, {
      ...io,
      stdout: (text) => stdout(text.replace(/^  wireseal doctor .*$/m, `  ${doctorUsage}`)),
      stderr: io?.stderr ?? console.error,
    });
    stdout(`\nShell completion:\n  ${completionUsage}`);
    return code;
  }
  return _runCli(argv, io);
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
export const runMcpBridge: (options?: McpBridgeOptions) => Promise<McpBridgeResult> = _runMcpBridge;
export const SUPPORTED_RUN_CLIENTS = _SUPPORTED_RUN_CLIENTS;
export const runManagedClient: (options: RunCommandOptions) => Promise<RunCommandResult> =
  _runManagedClient;
export const formatRunSessionReport: (report: RunSessionReport, noColor?: boolean) => string =
  _formatRunSessionReport;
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
export const runAudit: (options: AuditCommandOptions) => Promise<AuditResult> = _runAudit;
export const formatAuditResult: (result: AuditResult, noColor?: boolean) => string =
  _formatAuditResult;
export const SUPPORTED_MIGRATE_SOURCES = _SUPPORTED_MIGRATE_SOURCES;
export const runMigrate: (options: MigrateCommandOptions) => Promise<MigrateResult> = _runMigrate;
export const formatMigrateResult: (result: MigrateResult, noColor?: boolean) => string =
  _formatMigrateResult;
export const SUPPORTED_DOCTOR_CLIENTS = _SUPPORTED_DOCTOR_CLIENTS;
export const runClientDoctor: (options?: ClientDoctorOptions) => Promise<ClientDoctorResult> =
  _runClientDoctor;
export const formatClientDoctorResult: (result: ClientDoctorResult, noColor?: boolean) => string =
  _formatClientDoctorResult;
