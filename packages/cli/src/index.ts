// SPDX-License-Identifier: Apache-2.0
import {
  CLI_VERSION as _CLI_VERSION,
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
  runUsage as _runUsage,
  streamChatTurn as _streamChatTurn,
} from 'wireseal-verify';
import type {
  ChatCommandOptions,
  ChatReplOptions,
  ChatReplResult,
  ChatResult,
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
export const runCli: (argv: readonly string[], io?: CliIo) => Promise<number> = _runCli;
export const runInit: (options?: InitCommandOptions) => Promise<InitResult> = _runInit;
export const runLogin: (options?: LoginCommandOptions) => Promise<LoginResult> = _runLogin;
export const runModels: (options?: ModelsCommandOptions) => Promise<ModelsResult> = _runModels;
export const runUsage: (options?: UsageCommandOptions) => Promise<UsageResult> = _runUsage;
export const runChat: (options: ChatCommandOptions) => Promise<ChatResult> = _runChat;
export const streamChatTurn: (
  options: StreamChatTurnOptions,
) => Promise<StreamChatTurnResult> = _streamChatTurn;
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
export const runLogVerification: (options?: LogVerifyOptions) => Promise<LogVerifyResult> =
  _runLogVerification;
export const runProbe: (options: ProbeCommandOptions) => Promise<ProbeResult> = _runProbe;
export const runDiffAudit: (options: DiffCommandOptions) => Promise<DiffResult> = _runDiffAudit;
