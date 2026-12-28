// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  getNeverStopChainForModel,
  getAliasById,
  getModelById,
  HEADER_WIRESEAL_MODEL_SERVED,
  HEADER_WIRESEAL_NEVER_STOP,
  HEADER_WIRESEAL_PERSIST_RECEIPT,
  HEADER_WIRESEAL_RECEIPT_ID,
  HEADER_WIRESEAL_UPSTREAM_PROVIDER,
  HEADER_WIRESEAL_ZDR_ONLY,
  parseModelSlugModifiers,
} from '@wireseal/shared';
import {
  type FetchLike,
} from '../lib/http.js';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';
import { updateCodexToml } from '../lib/init-toml.js';
import { updateContinueModels } from '../lib/init-yaml.js';
import { resolveSavedApiKey } from '../lib/config.js';
import { runReceiptVerificationWithRetry } from './receipt.js';

export const SUPPORTED_INIT_CLIENTS = [
  'claude-code',
  'cursor',
  'cline',
  'opencode',
  'codex',
  'windsurf',
  'zed',
  'continue',
  'aider',
  'goose',
  'crush',
  'cherry-studio',
  'roo-code',
  'openwebui',
  'pi',
  'openclaw',
  'qwen-code',
  'nanobot',
  'factory-droid',
  'raycast',
  'librechat',
  'env',
  'all',
] as const;

export type InitClientTarget = (typeof SUPPORTED_INIT_CLIENTS)[number];
export type ConcreteInitClient = Exclude<InitClientTarget, 'all'>;

export function isSupportedInitClient(value: string): value is InitClientTarget {
  return (SUPPORTED_INIT_CLIENTS as readonly string[]).includes(value);
}

export interface InitCommandOptions {
  readonly apiKey?: string;
  readonly apiBaseUrl?: string;
  readonly webBaseUrl?: string;
  readonly client?: InitClientTarget;
  /** Explicitly force ZDR on (`true`) or off (`false`); omitted auto-enables inside a git repo. */
  readonly redact?: boolean;
  readonly online?: boolean;
  readonly compact?: boolean;
  readonly cache?: boolean;
  readonly fast?: boolean;
  readonly fallback?: boolean;
  readonly zdr?: boolean;
  /** Optional pinned canonical model ID or alias (e.g. `google/gemini-helium`). */
  readonly model?: string;
  /** Enable Never-Stop Mode (default ON when no pinned `--model` is supplied). */
  readonly neverStop?: boolean;
  readonly nonInteractive?: boolean;
  readonly dryRun?: boolean;
  readonly json?: boolean;
  readonly noColor?: boolean;
  readonly cwd?: string;
  readonly homeDir?: string;
  readonly fetchFn?: FetchLike;
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Test hook overriding `process.stdin.isTTY` detection for interactive prompt behavior. */
  readonly stdinIsTTY?: boolean;
  /** Test hook overriding the interactive `node:readline/promises` API key prompt. */
  readonly promptForApiKey?: () => Promise<string>;
}

export interface InitFileAction {
  readonly client: ConcreteInitClient;
  readonly filePath: string;
  readonly action: 'create' | 'merge' | 'dry-run-create' | 'dry-run-merge' | 'updated' | 'dry-run-update' | 'unchanged';
  readonly written: boolean;
  readonly backupPath?: string;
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

const PLACEHOLDER_API_KEY = 'wsl_live_YOUR_API_KEY';

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Walks upward from `startDir` looking for a `.git` directory or worktree file.
 */
export async function detectGitRepository(startDir: string): Promise<boolean> {
  let current = path.resolve(startDir);
  for (;;) {
    if (await pathExists(path.join(current, '.git'))) {
      return true;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return false;
    }
    current = parent;
  }
}

/**
 * Auto-detects installed developer tools / project config files in `cwd` and `homeDir`.
 */
export async function detectInstalledClients(
  cwd: string,
  homeDir: string,
): Promise<ConcreteInitClient[]> {
  const detected: ConcreteInitClient[] = [];

  const [
    hasClaude,
    hasOpencodeLocal,
    hasOpencodeGlobal,
    hasCodex,
    hasZed,
    hasContinue,
    hasAider,
    hasGoose,
    hasCrushLocal,
    hasCrushDotLocal,
    hasCrushGlobal,
    hasCherryLinux,
    hasCherryMac,
    hasCursorLocal,
    hasCursorGlobal,
    hasCline,
    hasWindsurf,
    hasRoo,
    hasPi,
    hasOpenclaw,
    hasQwen,
    hasNanobot,
    hasFactory,
    hasRaycast,
  ] = await Promise.all([
    pathExists(path.join(homeDir, '.claude')),
    pathExists(path.join(cwd, 'opencode.json')),
    pathExists(path.join(homeDir, '.config', 'opencode')),
    pathExists(path.join(homeDir, '.codex')),
    pathExists(path.join(homeDir, '.config', 'zed')),
    pathExists(path.join(homeDir, '.continue')),
    pathExists(path.join(cwd, '.aider.conf.yml')),
    pathExists(path.join(homeDir, '.config', 'goose')),
    pathExists(path.join(cwd, 'crush.json')),
    pathExists(path.join(cwd, '.crush.json')),
    pathExists(path.join(homeDir, '.config', 'crush')),
    pathExists(path.join(homeDir, '.config', 'CherryStudio')),
    pathExists(path.join(homeDir, 'Library', 'Application Support', 'CherryStudio')),
    pathExists(path.join(cwd, '.cursor')),
    pathExists(path.join(homeDir, '.cursor')),
    pathExists(path.join(cwd, '.clinerules')),
    pathExists(path.join(homeDir, '.codeium', 'windsurf')),
    pathExists(path.join(cwd, '.roo')),
    pathExists(path.join(homeDir, '.pi')),
    pathExists(path.join(homeDir, '.openclaw')),
    pathExists(path.join(homeDir, '.qwen')),
    pathExists(path.join(homeDir, '.nanobot')),
    pathExists(path.join(homeDir, '.factory')),
    pathExists(path.join(homeDir, '.config', 'raycast')),
  ]);

  if (hasClaude) detected.push('claude-code');
  if (hasOpencodeLocal || hasOpencodeGlobal) detected.push('opencode');
  if (hasCodex) detected.push('codex');
  if (hasZed) detected.push('zed');
  if (hasContinue) detected.push('continue');
  if (hasAider) detected.push('aider');
  if (hasGoose) detected.push('goose');
  if (hasCrushLocal || hasCrushDotLocal || hasCrushGlobal) detected.push('crush');
  if (hasCherryLinux || hasCherryMac) detected.push('cherry-studio');
  if (hasCursorLocal || hasCursorGlobal) detected.push('cursor');
  if (hasCline) detected.push('cline');
  if (hasWindsurf) detected.push('windsurf');
  if (hasRoo) detected.push('roo-code');
  if (hasPi) detected.push('pi');
  if (hasOpenclaw) detected.push('openclaw');
  if (hasQwen) detected.push('qwen-code');
  if (hasNanobot) detected.push('nanobot');
  if (hasFactory) detected.push('factory-droid');
  if (hasRaycast) detected.push('raycast');
  detected.push('env');

  return detected;
}

export function deriveWebBaseUrl(apiBaseUrl: string): string {
  try {
    const parsed = new URL(apiBaseUrl);
    if (parsed.hostname.startsWith('wireseal-gateway-staging.')) {
      parsed.hostname = `wireseal-web-staging.${parsed.hostname.slice('wireseal-gateway-staging.'.length)}`;
      return parsed.origin;
    }
    if (parsed.hostname.startsWith('wireseal-gateway.')) {
      parsed.hostname = `wireseal-web.${parsed.hostname.slice('wireseal-gateway.'.length)}`;
      return parsed.origin;
    }
    if (parsed.hostname.startsWith('api.')) {
      parsed.hostname = parsed.hostname.slice('api.'.length);
      return parsed.origin;
    }
    return parsed.origin;
  } catch {
    return 'https://wireseal.dev';
  }
}

async function promptApiKeyFromTty(): Promise<string> {
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  try {
    const answer = await rl.question('Enter your Wireseal API key (wsl_live_...): ');
    return answer.trim();
  } finally {
    rl.close();
  }
}

function maskKey(key: string): string {
  if (key === PLACEHOLDER_API_KEY) return key;
  if (key.length <= 16) return '••••••••';
  return `${key.slice(0, 12)}…${key.slice(-4)}`;
}

function applyZdrSuffix(modelId: string, zdrOnly: boolean): string {
  if (!zdrOnly) return modelId;
  const trimmed = modelId.trim();
  if (!trimmed) return trimmed;
  return /:zdr$/i.test(trimmed) ? trimmed : `${trimmed}:zdr`;
}

function jsonObject(raw: string | null): Record<string, unknown> {
  if (!raw?.trim()) return {};
  try {
    const data: unknown = JSON.parse(raw);
    if (data && typeof data === 'object' && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch {
    // SyntaxError messages can include fragments of credentials from the input.
  }
  throw new Error('Expected a valid JSON object.');
}

function mergeDotEnvContent(
  existingRaw: string | null,
  updates: Readonly<Record<string, string>>,
): string {
  const lines = existingRaw !== null ? existingRaw.replace(/\r\n/g, '\n').split('\n') : [];
  // Remove trailing empty line created by final newline so we don't duplicate blank lines
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  const remainingKeys = new Set(Object.keys(updates));
  const mergedLines = lines.map((line) => {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (match && match[1] && Object.prototype.hasOwnProperty.call(updates, match[1])) {
      const key = match[1];
      remainingKeys.delete(key);
      return `${key}=${updates[key]}`;
    }
    return line;
  });

  if (remainingKeys.size > 0) {
    if (mergedLines.length > 0 && mergedLines[mergedLines.length - 1] !== '') {
      mergedLines.push('');
    }
    if (existingRaw === null || !existingRaw.includes('# Wireseal AI Gateway')) {
      mergedLines.push('# Wireseal AI Gateway (Zero-Card Verified Routing)');
    }
    for (const key of remainingKeys) {
      mergedLines.push(`${key}=${updates[key]}`);
    }
  }

  return `${mergedLines.join('\n')}\n`;
}

export function resolveInitModel(options: InitCommandOptions, inGitRepo: boolean) {
  const pinned = options.model?.trim();
  const pins = pinned ? pinned.split(',').map(parseModelSlugModifiers) : [];
  const requiresZdr = pins.some((pin) => pin.modifiers.zdr);
  const requiresNeverStop = pins.some((pin) =>
    pin.modifiers.neverStop || pin.baseModelId === 'wireseal/never-stop');
  const zdrOnly = requiresZdr || (options.zdr ?? inGitRepo);
  const neverStop = requiresNeverStop || (options.neverStop ?? !pinned);
  const modifiers = (['fast', 'fallback', 'redact', 'compact', 'online', 'cache'] as const)
    .filter((key) => options[key] || pins.some((pin) => pin.modifiers[key]));
  const errors: string[] = [];
  if (requiresZdr && options.zdr === false) errors.push('Cannot combine :zdr with --no-zdr.');
  if (requiresNeverStop && options.neverStop === false) {
    errors.push('Cannot combine Never-Stop routing with --no-never-stop.');
  }
  if (zdrOnly && modifiers.includes('online')) {
    errors.push('Zero Data Retention (:zdr) is incompatible with online search (:online).');
  }
  const ids = pins.map((pin) => pin.baseModelId);
  if (ids.some((id) => !id)) errors.push('Missing model ID in --model.');
  if (zdrOnly) {
    for (const id of ids) {
      const alias = getAliasById(id);
      const candidates = alias ? [alias.targetModelId, ...alias.fallbackModelIds] : [id];
      if ((alias || getModelById(id)) && !candidates.some((candidate) =>
        getModelById(candidate)?.routes.some((route) => route.privacyPolicy === 'zdr'))) {
        errors.push(`Model "${id}" has no ZDR-capable route.`);
      }
    }
  }

  let base = ids.join(',') || (neverStop ? 'wireseal/never-stop' : 'wireseal/auto-code');
  const suffixes: string[] = [...modifiers];
  if (neverStop && ids.length === 1 && getModelById(base)) {
    base = getNeverStopChainForModel(base, { zdrOnly }).join(',');
  } else if (neverStop && ids.length === 1 && base !== 'wireseal/never-stop') {
    suffixes.push('never-stop');
  }
  if (pins.some((pin) => pin.modifiers.neverStop) && !suffixes.includes('never-stop')) {
    suffixes.push('never-stop');
  }
  if (zdrOnly) suffixes.push('zdr');
  return { model: [base, ...suffixes].join(':'), neverStop, zdrOnly, errors };
}

export function buildClaudeCodeConfig(
  existing: Record<string, unknown>,
  apiBase: string,
  apiKey: string,
  zdrOnly: boolean,
  neverStop: boolean,
  model: string,
): Record<string, unknown> {
  const existingEnv =
    existing['env'] && typeof existing['env'] === 'object' && !Array.isArray(existing['env'])
      ? (existing['env'] as Record<string, unknown>)
      : {};

  return {
    ...existing,
    env: {
      ...existingEnv,
      ANTHROPIC_BASE_URL: apiBase,
      ANTHROPIC_AUTH_TOKEN: apiKey,
      ANTHROPIC_MODEL: applyZdrSuffix(model, zdrOnly),
      ANTHROPIC_SMALL_FAST_MODEL: applyZdrSuffix('wireseal/fast', zdrOnly),
      WIRESEAL_ZDR_ONLY: zdrOnly ? 'true' : 'false',
      WIRESEAL_NEVER_STOP: neverStop ? 'true' : 'false',
    },
  };
}

export function buildOpenCodeConfig(
  existing: Record<string, unknown>,
  apiBase: string,
  zdrOnly: boolean,
  neverStop: boolean,
  model: string,
): Record<string, unknown> {
  const existingProviders =
    existing['provider'] &&
    typeof existing['provider'] === 'object' &&
    !Array.isArray(existing['provider'])
      ? (existing['provider'] as Record<string, unknown>)
      : {};

  const options: Record<string, unknown> = {
    baseURL: `${apiBase}/v1`,
    apiKey: '{env:WIRESEAL_API_KEY}',
  };
  const customHeaders: Record<string, string> = {};
  if (zdrOnly) {
    customHeaders[HEADER_WIRESEAL_ZDR_ONLY] = 'true';
  }
  if (neverStop) {
    customHeaders[HEADER_WIRESEAL_NEVER_STOP] = 'true';
  }
  if (Object.keys(customHeaders).length > 0) {
    options['headers'] = customHeaders;
  }

  const effectiveModel = applyZdrSuffix(model, zdrOnly);
  const models: Record<string, { readonly name: string }> = {
    [applyZdrSuffix('wireseal/never-stop', zdrOnly)]: {
      name: 'Wireseal Never-Stop (Cross-Provider Flagship Auto-Failover)',
    },
    [applyZdrSuffix('wireseal/auto-code', zdrOnly)]: {
      name: 'Wireseal Auto-Code (Prompt-Aware Coding Router)',
    },
    [applyZdrSuffix('wireseal/reasoning', zdrOnly)]: {
      name: 'Wireseal Reasoning (Nemotron 3 Ultra)',
    },
    [applyZdrSuffix('wireseal/subagent', zdrOnly)]: {
      name: 'Wireseal Subagent (Tool Calling & Agents)',
    },
    [applyZdrSuffix('wireseal/fast', zdrOnly)]: {
      name: 'Wireseal Fast (Qwen3.8 27B · 450 t/s)',
    },
  };
  if (!Object.prototype.hasOwnProperty.call(models, effectiveModel)) {
    models[effectiveModel] = {
      name: neverStop
        ? `Wireseal Never-Stop Chain (${effectiveModel})`
        : `Wireseal Pinned (${effectiveModel})`,
    };
  }

  return {
    $schema: 'https://opencode.ai/config.json',
    ...existing,
    provider: {
      ...existingProviders,
      wireseal: {
        npm: '@ai-sdk/openai-compatible',
        name: 'Wireseal',
        options,
        models,
      },
    },
    model: typeof existing['model'] === 'string' ? existing['model'] : `wireseal/${effectiveModel}`,
  };
}

function buildCursorInstruction(
  apiBase: string,
  apiKey: string,
  zdrOnly: boolean,
  neverStop: boolean,
  model: string,
): InitInstructionSnippet {
  const displayKey = apiKey === PLACEHOLDER_API_KEY ? PLACEHOLDER_API_KEY : maskKey(apiKey);
  const customModels = Array.from(
    new Set(
      [model, 'wireseal/never-stop', 'wireseal/auto-code', 'wireseal/reasoning', 'wireseal/fast'].map(
        (id) => applyZdrSuffix(id, zdrOnly),
      ),
    ),
  );
  const snippetObj: Record<string, unknown> = {
    'cursor.openaiBaseUrl': `${apiBase}/v1`,
    'cursor.openaiApiKey': displayKey,
    'cursor.customModels': customModels,
    ...(zdrOnly ? { 'wireseal.zdrOnly': true } : {}),
    ...(neverStop ? { 'wireseal.neverStop': true } : {}),
  };

  const steps = [
    'Open Cursor Settings → Models → OpenAI API Key.',
    `Enable "Override OpenAI Base URL" and set it to: ${apiBase}/v1`,
    `Paste your Wireseal API key (${displayKey}) and click Verify.`,
    `Add custom model IDs: ${customModels.join(', ')}.`,
    ...(neverStop
      ? ['Never-Stop Mode ON: automatic cross-provider 402/429 failover with Ed25519 receipt attestation.']
      : []),
    ...(zdrOnly
      ? ['ZDR Mode active: lock this key to ZDR-only in the Wireseal Dashboard or send X-Wireseal-Zdr-Only: true.']
      : []),
  ];

  return {
    client: 'cursor',
    title: 'Cursor IDE Configuration',
    steps,
    snippet: JSON.stringify(snippetObj, null, 2),
  };
}

function buildClineInstruction(
  apiBase: string,
  apiKey: string,
  zdrOnly: boolean,
  neverStop: boolean,
  model: string,
): InitInstructionSnippet {
  const displayKey = apiKey === PLACEHOLDER_API_KEY ? PLACEHOLDER_API_KEY : maskKey(apiKey);
  const openAiHeaders: Record<string, string> = {};
  if (zdrOnly) {
    openAiHeaders[HEADER_WIRESEAL_ZDR_ONLY] = 'true';
  }
  if (neverStop) {
    openAiHeaders[HEADER_WIRESEAL_NEVER_STOP] = 'true';
  }
  const snippetObj: Record<string, unknown> = {
    apiProvider: 'openai',
    openAiBaseUrl: `${apiBase}/v1`,
    openAiApiKey: displayKey,
    openAiModelId: model,
    ...(Object.keys(openAiHeaders).length > 0 ? { openAiHeaders } : {}),
  };

  const steps = [
    'Open Cline / Roo Code Settings → API Provider → select "OpenAI Compatible".',
    `Set Base URL to: ${apiBase}/v1`,
    `Set API Key to: ${displayKey}`,
    `Set Model ID to: ${model} (or wireseal/auto-code / wireseal/reasoning / wireseal/fast).`,
    ...(neverStop
      ? [`Add custom header "${HEADER_WIRESEAL_NEVER_STOP}: true" for Never-Stop cross-provider failover.`]
      : []),
    ...(zdrOnly
      ? [`Add custom header "${HEADER_WIRESEAL_ZDR_ONLY}: true" for Zero Data Retention enforcement.`]
      : []),
  ];

  return {
    client: 'cline',
    title: 'Cline Configuration',
    steps,
    snippet: JSON.stringify(snippetObj, null, 2),
  };
}

export function buildCodexConfigToml(
  existingRaw: string | null,
  apiBase: string,
  model: string,
  zdrOnly: boolean,
  neverStop: boolean,
): string {
  const effectiveModel = applyZdrSuffix(model, zdrOnly);
  const customHeaders: string[] = [];
  if (zdrOnly) {
    customHeaders.push(`"${HEADER_WIRESEAL_ZDR_ONLY}" = "true"`);
  }
  if (neverStop) {
    customHeaders.push(`"${HEADER_WIRESEAL_NEVER_STOP}" = "true"`);
  }

  return updateCodexToml(existingRaw, effectiveModel, {
    name: '"Wireseal"',
    base_url: JSON.stringify(`${apiBase}/v1`),
    env_key: '"WIRESEAL_API_KEY"',
    wire_api: '"responses"',
    http_headers: customHeaders.length ? `{ ${customHeaders.join(', ')} }` : undefined,
  });
}

function buildZedSettingsConfig(
  existing: Record<string, unknown>,
  apiBase: string,
  model: string,
  zdrOnly: boolean,
): Record<string, unknown> {
  const existingLangModels =
    existing['language_models'] &&
    typeof existing['language_models'] === 'object' &&
    !Array.isArray(existing['language_models'])
      ? (existing['language_models'] as Record<string, unknown>)
      : {};
  const existingOpenAiCompat =
    existingLangModels['openai_compatible'] &&
    typeof existingLangModels['openai_compatible'] === 'object' &&
    !Array.isArray(existingLangModels['openai_compatible'])
      ? (existingLangModels['openai_compatible'] as Record<string, unknown>)
      : {};

  const modelIds = Array.from(
    new Set(
      [model, 'wireseal/never-stop', 'wireseal/auto-code', 'wireseal/fast'].map((id) =>
        applyZdrSuffix(id, zdrOnly),
      ),
    ),
  );

  return {
    ...existing,
    language_models: {
      ...existingLangModels,
      openai_compatible: {
        ...existingOpenAiCompat,
        Wireseal: {
          api_url: `${apiBase}/v1`,
          available_models: modelIds.map((id) => ({
            name: id,
            display_name: id,
            max_tokens: 131072,
          })),
        },
      },
    },
  };
}

function buildAiderConfYml(
  existingRaw: string | null,
  apiBase: string,
  apiKey: string,
  model: string,
  zdrOnly: boolean,
): string {
  const effectiveModel = applyZdrSuffix(model, zdrOnly);
  const updates: Record<string, string> = {
    'openai-api-base': `${apiBase}/v1`,
    'openai-api-key': apiKey,
    model: `openai/${effectiveModel}`,
  };
  const lines = existingRaw !== null ? existingRaw.replace(/\r\n/g, '\n').split('\n') : [];
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  const remaining = new Set(Object.keys(updates));
  const merged = lines.map((line) => {
    const match = /^\s*([a-z0-9-]+)\s*:/.exec(line);
    if (match?.[1] && Object.prototype.hasOwnProperty.call(updates, match[1])) {
      const k = match[1];
      remaining.delete(k);
      return `${k}: ${updates[k]}`;
    }
    return line;
  });
  if (remaining.size > 0) {
    if (merged.length > 0 && merged[merged.length - 1] !== '') merged.push('');
    if (!existingRaw?.includes('# Wireseal AI Gateway')) {
      merged.push('# Wireseal AI Gateway');
    }
    for (const k of remaining) {
      merged.push(`${k}: ${updates[k]}`);
    }
  }
  return `${merged.join('\n')}\n`;
}

function buildWindsurfInstruction(
  apiBase: string,
  apiKey: string,
  zdrOnly: boolean,
  neverStop: boolean,
  model: string,
): InitInstructionSnippet {
  const displayKey = apiKey === PLACEHOLDER_API_KEY ? PLACEHOLDER_API_KEY : maskKey(apiKey);
  const snippetObj = {
    provider: 'openai-compatible',
    baseUrl: `${apiBase}/v1`,
    apiKey: displayKey,
    model,
    headers: {
      ...(zdrOnly ? { [HEADER_WIRESEAL_ZDR_ONLY]: 'true' } : {}),
      ...(neverStop ? { [HEADER_WIRESEAL_NEVER_STOP]: 'true' } : {}),
    },
  };
  return {
    client: 'windsurf',
    title: 'Windsurf IDE Configuration',
    steps: [
      'Open Windsurf Settings → Cascade / Models → Add Custom OpenAI-Compatible Provider.',
      `Set Base URL to: ${apiBase}/v1`,
      `Set API Key to: ${displayKey}`,
      `Add Model ID: ${model}`,
    ],
    snippet: JSON.stringify(snippetObj, null, 2),
  };
}

function buildRooCodeInstruction(
  apiBase: string,
  apiKey: string,
  zdrOnly: boolean,
  neverStop: boolean,
  model: string,
): InitInstructionSnippet {
  const displayKey = apiKey === PLACEHOLDER_API_KEY ? PLACEHOLDER_API_KEY : maskKey(apiKey);
  const openAiHeaders: Record<string, string> = {};
  if (zdrOnly) openAiHeaders[HEADER_WIRESEAL_ZDR_ONLY] = 'true';
  if (neverStop) openAiHeaders[HEADER_WIRESEAL_NEVER_STOP] = 'true';
  const snippetObj = {
    apiProvider: 'openai',
    openAiBaseUrl: `${apiBase}/v1`,
    openAiApiKey: displayKey,
    openAiModelId: model,
    ...(Object.keys(openAiHeaders).length > 0 ? { openAiHeaders } : {}),
  };
  return {
    client: 'roo-code',
    title: 'Roo Code Configuration',
    steps: [
      'Open Roo Code Settings → Providers → select "OpenAI Compatible".',
      `Set Base URL to: ${apiBase}/v1`,
      `Set API Key to: ${displayKey}`,
      `Set Model to: ${model}`,
    ],
    snippet: JSON.stringify(snippetObj, null, 2),
  };
}

function buildGooseCustomProviderConfig(
  apiBase: string,
  model: string,
  zdrOnly: boolean,
): Record<string, unknown> {
  const modelIds = Array.from(
    new Set(
      [model, 'wireseal/never-stop', 'wireseal/auto-code', 'wireseal/fast'].map((id) =>
        applyZdrSuffix(id, zdrOnly),
      ),
    ),
  );
  return {
    name: 'wireseal',
    engine: 'openai',
    display_name: 'Wireseal Verified Free AI Gateway',
    base_url: `${apiBase}/v1/chat/completions`,
    api_key_env: 'WIRESEAL_API_KEY',
    models: modelIds.map((id) => ({
      name: id,
      context_limit: 128000,
    })),
    supports_streaming: true,
  };
}

function buildCrushConfig(
  existing: Record<string, unknown>,
  apiBase: string,
  model: string,
  zdrOnly: boolean,
  neverStop: boolean,
): Record<string, unknown> {
  const existingProviders =
    existing['providers'] &&
    typeof existing['providers'] === 'object' &&
    !Array.isArray(existing['providers'])
      ? (existing['providers'] as Record<string, unknown>)
      : {};
  const modelIds = Array.from(
    new Set(
      [model, 'wireseal/never-stop', 'wireseal/auto-code', 'wireseal/fast'].map((id) =>
        applyZdrSuffix(id, zdrOnly),
      ),
    ),
  );
  const extraHeaders: Record<string, string> = {};
  if (zdrOnly) extraHeaders[HEADER_WIRESEAL_ZDR_ONLY] = 'true';
  if (neverStop) extraHeaders[HEADER_WIRESEAL_NEVER_STOP] = 'true';

  return {
    $schema: 'https://charm.land/crush.json',
    ...existing,
    providers: {
      ...existingProviders,
      wireseal: {
        name: 'Wireseal',
        type: 'openai-compat',
        base_url: `${apiBase}/v1`,
        api_key: '$WIRESEAL_API_KEY',
        ...(Object.keys(extraHeaders).length > 0 ? { extra_headers: extraHeaders } : {}),
        models: modelIds.map((id) => ({
          id,
          name: id,
          context_window: 128000,
          default_max_tokens: 8192,
          can_reason: true,
        })),
      },
    },
  };
}

function buildCherryStudioInstruction(
  apiBase: string,
  apiKey: string,
  model: string,
  zdrOnly: boolean,
): InitInstructionSnippet {
  const effectiveModel = applyZdrSuffix(model, zdrOnly);
  const displayKey = apiKey === PLACEHOLDER_API_KEY ? PLACEHOLDER_API_KEY : maskKey(apiKey);
  const snippet = [
    `Provider Type:  OpenAI`,
    `API Host:       ${apiBase}/v1`,
    `API Key:        ${displayKey}`,
    `Model ID:       ${effectiveModel}`,
    `MCP Server URL: ${apiBase}/mcp (Streamable HTTP)`,
  ].join('\n');
  return {
    client: 'cherry-studio',
    title: 'Cherry Studio Configuration',
    steps: [
      'Open Cherry Studio → Settings → Model Provider → Add Custom Provider (OpenAI).',
      `Set API Host to: ${apiBase}/v1`,
      `Set API Key to: ${displayKey}`,
      `Add Model ID: ${effectiveModel} (and optionally connect MCP at ${apiBase}/mcp).`,
    ],
    snippet,
  };
}

function buildOpenWebUiInstruction(
  apiBase: string,
  apiKey: string,
  model: string,
  zdrOnly: boolean,
): InitInstructionSnippet {
  const effectiveModel = applyZdrSuffix(model, zdrOnly);
  const displayKey = apiKey === PLACEHOLDER_API_KEY ? PLACEHOLDER_API_KEY : maskKey(apiKey);
  const snippet = [
    `OPENAI_API_BASE_URL=${apiBase}/v1`,
    `OPENAI_API_KEY=${displayKey}`,
    `DEFAULT_MODELS=${effectiveModel}`,
  ].join('\n');
  return {
    client: 'openwebui',
    title: 'Open WebUI Configuration',
    steps: [
      'Open WebUI Admin Panel → Settings → Connections → OpenAI API (or pass env vars to Docker).',
      `Set URL to: ${apiBase}/v1`,
      `Set API Key to: ${displayKey}`,
      `Select default model: ${effectiveModel}`,
    ],
    snippet,
  };
}

function buildPiModelsConfig(
  existing: Record<string, unknown>,
  apiBase: string,
  model: string,
  zdrOnly: boolean,
  neverStop: boolean,
): Record<string, unknown> {
  const existingProviders =
    existing['providers'] &&
    typeof existing['providers'] === 'object' &&
    !Array.isArray(existing['providers'])
      ? (existing['providers'] as Record<string, unknown>)
      : {};
  const effectiveModel = applyZdrSuffix(model, zdrOnly);
  const headers: Record<string, string> = {};
  if (zdrOnly) headers[HEADER_WIRESEAL_ZDR_ONLY] = 'true';
  if (neverStop) headers[HEADER_WIRESEAL_NEVER_STOP] = 'true';
  const headerField = Object.keys(headers).length > 0 ? { headers } : {};

  const zeroCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const makeModel = (
    id: string,
    api: 'openai-completions' | 'openai-responses' | 'anthropic-messages',
  ) => ({
    id,
    name: `Wireseal (${id})`,
    api,
    reasoning: !id.startsWith('wireseal/fast'),
    input: ['text'],
    cost: zeroCost,
    contextWindow: 128000,
    maxTokens: 8192,
  });

  const completionsIds = Array.from(
    new Set(
      [effectiveModel, 'wireseal/never-stop', 'wireseal/auto-code', 'wireseal/fast'].map((id) =>
        applyZdrSuffix(id, zdrOnly),
      ),
    ),
  );
  const responsesIds = Array.from(
    new Set(
      [effectiveModel, 'wireseal/reasoning'].map((id) => applyZdrSuffix(id, zdrOnly)),
    ),
  );
  const anthropicIds = Array.from(
    new Set(
      [effectiveModel, 'wireseal/auto-code'].map((id) => applyZdrSuffix(id, zdrOnly)),
    ),
  );

  return {
    ...existing,
    providers: {
      ...existingProviders,
      wireseal: {
        baseUrl: `${apiBase}/v1`,
        api: 'openai-completions',
        apiKey: 'WIRESEAL_API_KEY',
        ...headerField,
        models: completionsIds.map((id) => makeModel(id, 'openai-completions')),
      },
      'wireseal-responses': {
        baseUrl: `${apiBase}/v1`,
        api: 'openai-responses',
        apiKey: 'WIRESEAL_API_KEY',
        ...headerField,
        models: responsesIds.map((id) => makeModel(id, 'openai-responses')),
      },
      'wireseal-anthropic': {
        baseUrl: apiBase,
        api: 'anthropic-messages',
        apiKey: 'WIRESEAL_API_KEY',
        ...headerField,
        models: anthropicIds.map((id) => makeModel(id, 'anthropic-messages')),
      },
    },
  };
}

function buildQwenCodeConfig(
  existing: Record<string, unknown>,
  apiBase: string,
  model: string,
  zdrOnly: boolean,
): Record<string, unknown> {
  const existingModelProviders =
    existing['modelProviders'] &&
    typeof existing['modelProviders'] === 'object' &&
    !Array.isArray(existing['modelProviders'])
      ? (existing['modelProviders'] as Record<string, unknown>)
      : {};
  const existingOpenAi = Array.isArray(existingModelProviders['openai'])
    ? existingModelProviders['openai']
    : [];
  const baseUrl = `${apiBase}/v1`;
  const foreignOpenAi = existingOpenAi.filter((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return true;
    const rec = entry as Record<string, unknown>;
    if (rec['envKey'] === 'WIRESEAL_API_KEY') return false;
    if (typeof rec['baseUrl'] === 'string' && (rec['baseUrl'] === baseUrl || rec['baseUrl'].includes('wireseal.dev'))) {
      return false;
    }
    if (typeof rec['id'] === 'string' && rec['id'].startsWith('wireseal/')) return false;
    return true;
  });

  const effectiveModel = applyZdrSuffix(model, zdrOnly);
  const modelIds = Array.from(
    new Set(
      [effectiveModel, 'wireseal/never-stop', 'wireseal/auto-code', 'wireseal/fast'].map((id) =>
        applyZdrSuffix(id, zdrOnly),
      ),
    ),
  );
  const wiresealEntries = modelIds.map((id) => ({
    id,
    name: `Wireseal (${id})`,
    envKey: 'WIRESEAL_API_KEY',
    baseUrl,
  }));

  const existingSecurity =
    existing['security'] &&
    typeof existing['security'] === 'object' &&
    !Array.isArray(existing['security'])
      ? (existing['security'] as Record<string, unknown>)
      : {};
  const existingAuth =
    existingSecurity['auth'] &&
    typeof existingSecurity['auth'] === 'object' &&
    !Array.isArray(existingSecurity['auth'])
      ? (existingSecurity['auth'] as Record<string, unknown>)
      : {};
  const existingModel =
    existing['model'] && typeof existing['model'] === 'object' && !Array.isArray(existing['model'])
      ? (existing['model'] as Record<string, unknown>)
      : {};

  return {
    ...existing,
    modelProviders: {
      ...existingModelProviders,
      openai: [...foreignOpenAi, ...wiresealEntries],
    },
    security: {
      ...existingSecurity,
      auth: {
        ...existingAuth,
        selectedType:
          typeof existingAuth['selectedType'] === 'string'
            ? existingAuth['selectedType']
            : 'openai',
      },
    },
    model:
      typeof existingModel['name'] === 'string'
        ? existingModel
        : { ...existingModel, name: effectiveModel },
  };
}

function buildNanobotConfig(
  existing: Record<string, unknown>,
  apiBase: string,
  apiKey: string,
  model: string,
  zdrOnly: boolean,
  neverStop: boolean,
): Record<string, unknown> {
  const existingProviders =
    existing['providers'] &&
    typeof existing['providers'] === 'object' &&
    !Array.isArray(existing['providers'])
      ? (existing['providers'] as Record<string, unknown>)
      : {};
  const existingCustom =
    existingProviders['custom'] &&
    typeof existingProviders['custom'] === 'object' &&
    !Array.isArray(existingProviders['custom'])
      ? { ...(existingProviders['custom'] as Record<string, unknown>) }
      : {};
  const existingExtraHeaders =
    existingCustom['extraHeaders'] &&
    typeof existingCustom['extraHeaders'] === 'object' &&
    !Array.isArray(existingCustom['extraHeaders'])
      ? { ...(existingCustom['extraHeaders'] as Record<string, unknown>) }
      : {};

  if (zdrOnly) {
    existingExtraHeaders[HEADER_WIRESEAL_ZDR_ONLY] = 'true';
  } else {
    delete existingExtraHeaders[HEADER_WIRESEAL_ZDR_ONLY];
  }
  if (neverStop) {
    existingExtraHeaders[HEADER_WIRESEAL_NEVER_STOP] = 'true';
  } else {
    delete existingExtraHeaders[HEADER_WIRESEAL_NEVER_STOP];
  }

  delete existingCustom['extraHeaders'];
  const customProvider: Record<string, unknown> = {
    ...existingCustom,
    apiKey,
    apiBase: `${apiBase}/v1`,
    ...(Object.keys(existingExtraHeaders).length > 0 ? { extraHeaders: existingExtraHeaders } : {}),
  };

  const existingAgents =
    existing['agents'] &&
    typeof existing['agents'] === 'object' &&
    !Array.isArray(existing['agents'])
      ? (existing['agents'] as Record<string, unknown>)
      : {};
  const existingDefaults =
    existingAgents['defaults'] &&
    typeof existingAgents['defaults'] === 'object' &&
    !Array.isArray(existingAgents['defaults'])
      ? (existingAgents['defaults'] as Record<string, unknown>)
      : {};
  const effectiveModel = applyZdrSuffix(model, zdrOnly);

  return {
    ...existing,
    providers: {
      ...existingProviders,
      custom: customProvider,
    },
    agents: {
      ...existingAgents,
      defaults: {
        ...existingDefaults,
        provider:
          typeof existingDefaults['provider'] === 'string'
            ? existingDefaults['provider']
            : 'custom',
        model:
          typeof existingDefaults['model'] === 'string'
            ? existingDefaults['model']
            : effectiveModel,
      },
    },
  };
}

function buildFactoryDroidConfig(
  existing: Record<string, unknown>,
  apiBase: string,
  apiKey: string,
  model: string,
  zdrOnly: boolean,
  neverStop: boolean,
): Record<string, unknown> {
  const effectiveModel = applyZdrSuffix(model, zdrOnly);
  const existingCustomModels = Array.isArray(existing['customModels'])
    ? existing['customModels']
    : [];
  const foreignModels = existingCustomModels.filter((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return true;
    const rec = entry as Record<string, unknown>;
    if (rec['id'] === 'custom:wireseal') return false;
    if (typeof rec['displayName'] === 'string' && /^Wireseal\b/i.test(rec['displayName'])) {
      return false;
    }
    return true;
  });

  const extraHeaders: Record<string, string> = {};
  if (zdrOnly) extraHeaders[HEADER_WIRESEAL_ZDR_ONLY] = 'true';
  if (neverStop) extraHeaders[HEADER_WIRESEAL_NEVER_STOP] = 'true';

  const wiresealModel: Record<string, unknown> = {
    model: effectiveModel,
    id: 'custom:wireseal',
    displayName: `Wireseal (${effectiveModel})`,
    baseUrl: `${apiBase}/v1`,
    apiKey,
    provider: 'generic-chat-completion-api',
    maxOutputTokens: 8192,
    noImageSupport: false,
    ...(Object.keys(extraHeaders).length > 0 ? { extraHeaders } : {}),
  };

  return {
    ...existing,
    customModels: [...foreignModels, wiresealModel],
  };
}

function raycastYamlScalar(value: string): string {
  return /^[a-zA-Z0-9_][a-zA-Z0-9_./,:()+… -]*$/.test(value) && !value.includes(': ')
    ? value
    : JSON.stringify(value);
}

function buildRaycastProvidersYaml(
  existingRaw: string | null,
  apiBase: string,
  apiKey: string,
  model: string,
  zdrOnly: boolean,
): string {
  const newline = existingRaw?.includes('\r\n') ? '\r\n' : '\n';
  const effectiveModel = applyZdrSuffix(model, zdrOnly);
  const modelIds = Array.from(
    new Set(
      [effectiveModel, 'wireseal/never-stop', 'wireseal/auto-code', 'wireseal/fast'].map((id) =>
        applyZdrSuffix(id, zdrOnly),
      ),
    ),
  );

  const renderWiresealItem = (indentWidth: number): string[] => {
    const p = ' '.repeat(indentWidth);
    const c = ' '.repeat(indentWidth + 2);
    const itemLines = [
      `${p}- id: wireseal`,
      `${c}name: Wireseal`,
      `${c}base_url: ${raycastYamlScalar(`${apiBase}/v1`)}`,
      `${c}api_keys:`,
      `${c}  wireseal: ${raycastYamlScalar(apiKey)}`,
      `${c}models:`,
    ];
    for (const id of modelIds) {
      itemLines.push(
        `${c}  - id: ${raycastYamlScalar(id)}`,
        `${c}    name: ${raycastYamlScalar(`Wireseal (${id})`)}`,
        `${c}    provider: wireseal`,
        `${c}    context: 128000`,
        `${c}    abilities:`,
        `${c}      tools:`,
        `${c}        supported: true`,
      );
    }
    return itemLines;
  };

  if (!existingRaw?.trim()) {
    return `${['providers:', ...renderWiresealItem(2)].join(newline)}${newline}`;
  }

  const lines = existingRaw.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  const headerIdx = lines.findIndex((line) => /^providers\s*:/.test(line));
  if (headerIdx < 0) {
    if (lines.length > 0 && lines[lines.length - 1] !== '') lines.push('');
    lines.push('providers:', ...renderWiresealItem(2));
    return `${lines.join(newline)}${newline}`;
  }

  const headerRest = lines[headerIdx]!.replace(/^providers\s*:/, '').trim();
  if (headerRest === '[]') {
    lines[headerIdx] = 'providers:';
    lines.splice(headerIdx + 1, 0, ...renderWiresealItem(2));
    return `${lines.join(newline)}${newline}`;
  }

  let sectionEnd = headerIdx + 1;
  let listIndent: number | undefined;
  const itemStarts: number[] = [];

  for (; sectionEnd < lines.length; sectionEnd++) {
    const line = lines[sectionEnd]!;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const width = line.length - line.trimStart().length;
    if (width === 0 && !trimmed.startsWith('-')) break;
    if (/^\s*-(?:\s|$)/.test(line)) {
      if (listIndent === undefined) listIndent = width;
      if (width === listIndent) itemStarts.push(sectionEnd);
    }
  }

  const targetIndent = listIndent ?? 2;
  const newItem = renderWiresealItem(targetIndent);
  let replaced = false;

  for (let idx = itemStarts.length - 1; idx >= 0; idx--) {
    const start = itemStarts[idx]!;
    let stop = itemStarts[idx + 1] ?? sectionEnd;
    while (stop > start + 1 && !lines[stop - 1]!.trim()) stop--;
    const isWireseal = lines.slice(start, stop).some((line, offset) => {
      const normalized = offset === 0 ? line.replace(/^(\s*)-\s*/, '$1  ') : line;
      const width = normalized.length - normalized.trimStart().length;
      return (
        width === targetIndent + 2 &&
        /^\s*id\s*:\s*["']?wireseal["']?\s*(?:#.*)?$/i.test(normalized)
      );
    });
    if (isWireseal) {
      lines.splice(start, stop - start, ...newItem);
      replaced = true;
    }
  }

  if (!replaced) {
    let insertAt = sectionEnd;
    while (insertAt > headerIdx + 1 && !lines[insertAt - 1]!.trim()) insertAt--;
    lines.splice(insertAt, 0, ...newItem);
  }

  return `${lines.join(newline)}${newline}`;
}

function buildOpenClawInstruction(
  apiBase: string,
  apiKey: string,
  zdrOnly: boolean,
  neverStop: boolean,
  model: string,
): InitInstructionSnippet {
  const displayKey = apiKey === PLACEHOLDER_API_KEY ? PLACEHOLDER_API_KEY : maskKey(apiKey);
  const baseEffective = applyZdrSuffix(model, zdrOnly);
  const recommendedModel = baseEffective.includes(':redact')
    ? baseEffective
    : `${baseEffective}:redact`;
  const providerConfig = {
    baseUrl: `${apiBase}/v1`,
    apiKey: '${WIRESEAL_API_KEY}',
    api: 'openai-completions',
    models: [
      {
        id: recommendedModel,
        name: 'Wireseal Never-Stop (ZDR + Redact)',
        contextWindow: 128000,
        maxTokens: 8192,
      },
      {
        id: applyZdrSuffix('wireseal/auto-code', zdrOnly),
        name: 'Wireseal Auto-Code',
        contextWindow: 128000,
        maxTokens: 8192,
      },
    ],
  };

  const snippet = [
    `export WIRESEAL_API_KEY="${displayKey}"`,
    `openclaw config set models.providers.wireseal --strict-json '${JSON.stringify(providerConfig, null, 2)}'`,
    `openclaw config set agents.defaults.model.primary "wireseal/${recommendedModel}"`,
  ].join('\n');

  const steps = [
    `Export WIRESEAL_API_KEY (${displayKey}) in your shell or OpenClaw service environment.`,
    `Register Wireseal as a custom provider with baseUrl ${apiBase}/v1 via openclaw config set.`,
    `Set agents.defaults.model.primary to wireseal/${recommendedModel}.`,
    ...(neverStop
      ? ['Never-Stop Mode active: automatic cross-provider 402/429 failover across connected zero-card pools.']
      : []),
    ...(zdrOnly
      ? ['ZDR + :redact active: fail-closed Zero Data Retention (HTTP 422) with reversible RAM-only secret scrubbing.']
      : []),
  ];

  return {
    client: 'openclaw',
    title: 'OpenClaw Configuration',
    steps,
    snippet,
  };
}

function buildLibreChatInstruction(
  apiBase: string,
  apiKey: string,
  zdrOnly: boolean,
  neverStop: boolean,
  model: string,
): InitInstructionSnippet {
  const displayKey = apiKey === PLACEHOLDER_API_KEY ? PLACEHOLDER_API_KEY : maskKey(apiKey);
  const effectiveModel = applyZdrSuffix(model, zdrOnly);
  const fastModel = applyZdrSuffix('wireseal/fast', zdrOnly);
  const headerLines = [
    '        X-Wireseal-Redact: "true"',
    ...(zdrOnly ? [`        ${HEADER_WIRESEAL_ZDR_ONLY}: "true"`] : []),
    ...(neverStop ? [`        ${HEADER_WIRESEAL_NEVER_STOP}: "true"`] : []),
  ];
  const snippet = [
    `# Add to LibreChat .env:`,
    `# WIRESEAL_API_KEY=${displayKey}`,
    ``,
    `# Paste into librechat.yaml:`,
    `version: 1.2.1`,
    `cache: true`,
    `endpoints:`,
    `  custom:`,
    `    - name: "Wireseal"`,
    `      apiKey: "\${WIRESEAL_API_KEY}"`,
    `      baseURL: "${apiBase}/v1"`,
    `      models:`,
    `        default:`,
    `          - "${effectiveModel}"`,
    `          - "${applyZdrSuffix('wireseal/auto-code', zdrOnly)}"`,
    `          - "${fastModel}"`,
    `        fetch: true`,
    `      headers:`,
    ...headerLines,
    `      titleConvo: true`,
    `      titleModel: "${fastModel}"`,
    `      summarize: false`,
  ].join('\n');

  return {
    client: 'librechat',
    title: 'LibreChat Configuration (librechat.yaml)',
    steps: [
      `Add WIRESEAL_API_KEY=${displayKey} to LibreChat’s .env file.`,
      'Paste the endpoints.custom block below into librechat.yaml (fetch: true auto-loads connected models).',
      'Restart LibreChat and choose Wireseal from the endpoint dropdown.',
    ],
    snippet,
  };
}

async function runLiveSmokeTest(options: {
  readonly apiBase: string;
  readonly webBase: string;
  readonly apiKey: string;
  readonly zdrOnly: boolean;
  readonly fetchFn: FetchLike;
}): Promise<InitSmokeTestResult> {
  const url = `${options.apiBase}/v1/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${options.apiKey}`,
    [HEADER_WIRESEAL_PERSIST_RECEIPT]: 'true',
  };
  if (options.zdrOnly) {
    headers[HEADER_WIRESEAL_ZDR_ONLY] = 'true';
  }

  const body = JSON.stringify({
    model: applyZdrSuffix('wireseal/fast', options.zdrOnly),
    messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
    max_tokens: 4,
    temperature: 0,
    stream: false,
  });

  const startedAt = performance.now();
  let res: Response;
  try {
    res = await options.fetchFn(url, {
      method: 'POST',
      headers,
      body,
    });
  } catch (err) {
    return {
      ran: true,
      skippedReason: null,
      ok: false,
      status: null,
      latencyMs: Math.round(performance.now() - startedAt),
      receiptId: null,
      signatureValid: null,
      modelServed: null,
      upstreamProvider: null,
      verifyUrl: null,
      error: `Smoke test network error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const latencyMs = Math.round(performance.now() - startedAt);
  const receiptId = res.headers.get(HEADER_WIRESEAL_RECEIPT_ID);
  const modelServed = res.headers.get(HEADER_WIRESEAL_MODEL_SERVED);
  const upstreamProvider = res.headers.get(HEADER_WIRESEAL_UPSTREAM_PROVIDER);
  const verifyUrl = receiptId
    ? `${options.webBase}/verify?receipt=${encodeURIComponent(receiptId)}`
    : null;

  if (!res.ok) {
    let errDetail = `HTTP ${res.status}`;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) {
        errDetail = `HTTP ${res.status}: ${errBody.error.message}`;
      }
    } catch {
      // ignore non-JSON error body
    }
    return {
      ran: true,
      skippedReason: null,
      ok: false,
      status: res.status,
      latencyMs,
      receiptId,
      signatureValid: null,
      modelServed,
      upstreamProvider,
      verifyUrl,
      error: `Smoke test request failed (${errDetail})`,
    };
  }

  // Drain response body cleanly
  try {
    await res.text();
  } catch {
    // ignore body read failures after status 200
  }

  let signatureValid: boolean | null = null;
  let verifyError: string | null = null;

  if (receiptId) {
    try {
      const check = await runReceiptVerificationWithRetry({
        receiptId,
        apiBaseUrl: options.apiBase,
        fetchFn: options.fetchFn,
        retryDelaysMs: [400, 800, 1200],
      });
      signatureValid = check.ok && check.signatureValid;
      if (!signatureValid && check.errors.length > 0) {
        verifyError = `Receipt signature verification failed: ${check.errors.join('; ')}`;
      }
    } catch (err) {
      signatureValid = false;
      verifyError = `Receipt verification error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  return {
    ran: true,
    skippedReason: null,
    ok: signatureValid !== false,
    status: res.status,
    latencyMs,
    receiptId,
    signatureValid,
    modelServed,
    upstreamProvider,
    verifyUrl,
    error: verifyError,
  };
}

export async function runInit(options: InitCommandOptions = {}): Promise<InitResult> {
  const env = options.env ?? process.env;
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const homeDir = path.resolve(options.homeDir ?? env.HOME ?? env.USERPROFILE ?? os.homedir());
  const dryRun = options.dryRun === true;
  const nonInteractive = options.nonInteractive === true;

  // Do not use the project .env being edited as the source for new credentials.
  const { apiBaseUrl, apiKey } = await resolveSavedApiKey({
    apiKey: options.apiKey, apiBaseUrl: options.apiBaseUrl, env, homeDir,
  });
  let webBaseUrl = (options.webBaseUrl ?? deriveWebBaseUrl(apiBaseUrl)).trim();
  while (webBaseUrl.endsWith('/')) {
    webBaseUrl = webBaseUrl.slice(0, -1);
  }
  let rawApiKey = apiKey ?? '';
  let keyConfigured = rawApiKey.length > 0 && rawApiKey !== PLACEHOLDER_API_KEY;

  const isTty = options.stdinIsTTY ?? Boolean(process.stdin.isTTY);
  if (!keyConfigured && !dryRun && !nonInteractive && isTty) {
    try {
      const promptFn = options.promptForApiKey ?? promptApiKeyFromTty;
      rawApiKey = (await promptFn()).trim();
      keyConfigured = rawApiKey.length > 0 && rawApiKey !== PLACEHOLDER_API_KEY;
    } catch {
      rawApiKey = '';
      keyConfigured = false;
    }
  }

  const effectiveKey = keyConfigured ? rawApiKey : PLACEHOLDER_API_KEY;

  const [inGitRepo, detectedClients] = await Promise.all([
    detectGitRepository(cwd),
    detectInstalledClients(cwd, homeDir),
  ]);

  const { model: effectiveModel, neverStop, zdrOnly, errors } = resolveInitModel(options, inGitRepo);

  let selectedClients: ConcreteInitClient[];
  if (options.client === 'all') {
    selectedClients = [
      'claude-code',
      'opencode',
      'codex',
      'zed',
      'continue',
      'aider',
      'goose',
      'crush',
      'pi',
      'qwen-code',
      'nanobot',
      'factory-droid',
      'raycast',
      'cursor',
      'cline',
      'windsurf',
      'roo-code',
      'openwebui',
      'cherry-studio',
      'openclaw',
      'librechat',
      'env',
    ];
  } else if (options.client) {
    selectedClients = [options.client];
  } else {
    selectedClients = detectedClients;
  }

  const files: InitFileAction[] = [];
  const instructions: InitInstructionSnippet[] = [];
  // Never clobber existing credentials in ~/.claude/settings.json or ./.env with a placeholder key.
  if (!keyConfigured && !dryRun) {
    errors.push(
      'Missing Wireseal API key. Refusing to write placeholder credentials to config files. Pass --key wsl_live_... (or set WIRESEAL_API_KEY), or use --dry-run to preview.',
    );
  }
  if (errors.length > 0) {
    return {
      ok: false,
      dryRun,
      nonInteractive,
      apiBaseUrl,
      webBaseUrl,
      inGitRepo,
      zdrOnly,
      neverStop,
      model: effectiveModel,
      detectedClients,
      selectedClients,
      keyConfigured,
      files,
      instructions,
      smokeTest: {
        ran: false,
        skippedReason: 'invalid setup options',
        ok: null,
        status: null,
        latencyMs: null,
        receiptId: null,
        signatureValid: null,
        modelServed: null,
        upstreamProvider: null,
        verifyUrl: null,
        error: null,
      },
      errors,
    };
  }

  async function ensureSecureBackupDir(): Promise<string> {
    const wiresealDir = path.join(homeDir, '.wireseal');
    const backupsDir = path.join(wiresealDir, 'backups');
    for (const dir of [wiresealDir, backupsDir]) {
      try {
        await fs.mkdir(dir, { mode: 0o700 });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      }
      const stat = await fs.lstat(dir);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error(`Refusing to use non-directory or symlinked backup path: ${dir}`);
      }
      await fs.chmod(dir, 0o700);
    }
    return backupsDir;
  }

  async function createConfigBackup(filePath: string, originalContent: string): Promise<string> {
    const backupsDir = await ensureSecureBackupDir();
    const sanitizedBase = path.basename(filePath).replace(/[^A-Za-z0-9._-]/g, '_') || 'config';
    const pathHash = createHash('sha256').update(path.resolve(filePath)).digest('hex').slice(0, 8);
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const stem = `${sanitizedBase}-${pathHash}-${stamp}`;
    const candidates = [`${stem}.bak`];
    for (let i = 1; i <= 99; i++) {
      candidates.push(`${stem}-${i}.bak`);
    }
    const openFlags =
      fsConstants.O_WRONLY |
      fsConstants.O_CREAT |
      fsConstants.O_EXCL |
      (fsConstants.O_NOFOLLOW ?? 0);
    for (const filename of candidates) {
      const candidate = path.join(backupsDir, filename);
      let handle: fs.FileHandle | undefined;
      try {
        handle = await fs.open(candidate, openFlags, 0o600);
        await handle.chmod(0o600);
        await handle.writeFile(originalContent, 'utf8');
        await handle.close();
        handle = undefined;
        return candidate;
      } catch (err) {
        if (handle) await handle.close().catch(() => {});
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'EEXIST' || code === 'ELOOP') continue;
        throw err;
      }
    }
    throw new Error(`Could not allocate unused backup filename for ${filePath}`);
  }

  // Render previews separately from an empty input. Merged client files can
  // contain arbitrary private values, even in comments and unknown fields.
  async function configure(
    client: ConcreteInitClient,
    filePath: string,
    mode: number,
    render: (raw: string | null, key: string) => string,
  ): Promise<void> {
    try {
      let raw: string | null = null;
      try {
        raw = await fs.readFile(filePath, 'utf8');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
      const content = render(raw, effectiveKey);
      const preview = render(null, maskKey(effectiveKey));
      const changed = raw !== content;
      const written = !dryRun && changed;
      let backupPath: string | undefined;
      if (!dryRun) {
        if (written) {
          await fs.mkdir(path.dirname(filePath), { recursive: true });
          if (raw !== null) {
            backupPath = await createConfigBackup(filePath, raw);
          }
          await fs.writeFile(filePath, content, { encoding: 'utf8', mode });
        }
        if (mode === 0o600) await fs.chmod(filePath, mode);
      }
      let action: InitFileAction['action'];
      if (!changed) action = 'unchanged';
      else if (raw === null) action = dryRun ? 'dry-run-create' : 'create';
      else if (client === 'continue') action = dryRun ? 'dry-run-update' : 'updated';
      else action = dryRun ? 'dry-run-merge' : 'merge';
      files.push({
        client,
        filePath,
        action,
        written,
        ...(backupPath ? { backupPath } : {}),
        content: preview,
      });
    } catch (err) {
      errors.push(`Failed to configure ${client} (${filePath}): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  for (const client of selectedClients) {
    if (client === 'claude-code') {
      await configure(client, path.join(homeDir, '.claude', 'settings.json'), 0o600, (raw, key) =>
        json(buildClaudeCodeConfig(jsonObject(raw), apiBaseUrl, key, zdrOnly, neverStop, effectiveModel)));
    } else if (client === 'opencode') {
      await configure(client, path.join(cwd, 'opencode.json'), 0o644, (raw) =>
        json(buildOpenCodeConfig(jsonObject(raw), apiBaseUrl, zdrOnly, neverStop, effectiveModel)));
    } else if (client === 'env') {
      await configure(client, path.join(cwd, '.env'), 0o600, (raw, key) =>
        mergeDotEnvContent(raw, {
          WIRESEAL_API_KEY: key,
          WIRESEAL_API_BASE: apiBaseUrl,
          OPENAI_BASE_URL: `${apiBaseUrl}/v1`,
          OPENAI_API_KEY: key,
          OPENAI_MODEL: effectiveModel,
          ANTHROPIC_BASE_URL: apiBaseUrl,
          ANTHROPIC_AUTH_TOKEN: key,
          ANTHROPIC_MODEL: effectiveModel,
          WIRESEAL_ZDR_ONLY: zdrOnly ? 'true' : 'false',
          WIRESEAL_NEVER_STOP: neverStop ? 'true' : 'false',
        }));
    } else if (client === 'codex') {
      await configure(client, path.join(homeDir, '.codex', 'config.toml'), 0o600, (raw) =>
        buildCodexConfigToml(raw, apiBaseUrl, effectiveModel, zdrOnly, neverStop));
    } else if (client === 'zed') {
      await configure(client, path.join(homeDir, '.config', 'zed', 'settings.json'), 0o644, (raw) =>
        json(buildZedSettingsConfig(jsonObject(raw), apiBaseUrl, effectiveModel, zdrOnly)));
    } else if (client === 'continue') {
      await configure(client, path.join(homeDir, '.continue', 'config.yaml'), 0o600, (raw, key) =>
        updateContinueModels(raw, apiBaseUrl, key, effectiveModel, zdrOnly, neverStop));
    } else if (client === 'aider') {
      await configure(client, path.join(cwd, '.aider.conf.yml'), 0o600, (raw, key) =>
        buildAiderConfYml(raw, apiBaseUrl, key, effectiveModel, zdrOnly));
    } else if (client === 'goose') {
      await configure(
        client,
        path.join(homeDir, '.config', 'goose', 'custom_providers', 'wireseal.json'),
        0o644,
        () => json(buildGooseCustomProviderConfig(apiBaseUrl, effectiveModel, zdrOnly)),
      );
    } else if (client === 'crush') {
      await configure(client, path.join(cwd, 'crush.json'), 0o644, (raw) =>
        json(buildCrushConfig(jsonObject(raw), apiBaseUrl, effectiveModel, zdrOnly, neverStop)));
    } else if (client === 'pi') {
      await configure(client, path.join(homeDir, '.pi', 'agent', 'models.json'), 0o644, (raw) =>
        json(buildPiModelsConfig(jsonObject(raw), apiBaseUrl, effectiveModel, zdrOnly, neverStop)));
    } else if (client === 'qwen-code') {
      await configure(client, path.join(homeDir, '.qwen', 'settings.json'), 0o644, (raw) =>
        json(buildQwenCodeConfig(jsonObject(raw), apiBaseUrl, effectiveModel, zdrOnly)));
    } else if (client === 'nanobot') {
      await configure(client, path.join(homeDir, '.nanobot', 'config.json'), 0o600, (raw, key) =>
        json(buildNanobotConfig(jsonObject(raw), apiBaseUrl, key, effectiveModel, zdrOnly, neverStop)));
    } else if (client === 'factory-droid') {
      await configure(client, path.join(homeDir, '.factory', 'settings.json'), 0o600, (raw, key) =>
        json(buildFactoryDroidConfig(jsonObject(raw), apiBaseUrl, key, effectiveModel, zdrOnly, neverStop)));
    } else if (client === 'raycast') {
      await configure(
        client,
        path.join(homeDir, '.config', 'raycast', 'ai', 'providers.yaml'),
        0o600,
        (raw, key) => buildRaycastProvidersYaml(raw, apiBaseUrl, key, effectiveModel, zdrOnly),
      );
    } else if (client === 'cursor') {
      instructions.push(
        buildCursorInstruction(apiBaseUrl, effectiveKey, zdrOnly, neverStop, effectiveModel),
      );
    } else if (client === 'cline') {
      instructions.push(
        buildClineInstruction(apiBaseUrl, effectiveKey, zdrOnly, neverStop, effectiveModel),
      );
    } else if (client === 'windsurf') {
      instructions.push(
        buildWindsurfInstruction(apiBaseUrl, effectiveKey, zdrOnly, neverStop, effectiveModel),
      );
    } else if (client === 'roo-code') {
      instructions.push(
        buildRooCodeInstruction(apiBaseUrl, effectiveKey, zdrOnly, neverStop, effectiveModel),
      );
    } else if (client === 'openwebui') {
      instructions.push(
        buildOpenWebUiInstruction(apiBaseUrl, effectiveKey, effectiveModel, zdrOnly),
      );
    } else if (client === 'cherry-studio') {
      instructions.push(
        buildCherryStudioInstruction(apiBaseUrl, effectiveKey, effectiveModel, zdrOnly),
      );
    } else if (client === 'openclaw') {
      instructions.push(
        buildOpenClawInstruction(apiBaseUrl, effectiveKey, zdrOnly, neverStop, effectiveModel),
      );
    } else if (client === 'librechat') {
      instructions.push(
        buildLibreChatInstruction(apiBaseUrl, effectiveKey, zdrOnly, neverStop, effectiveModel),
      );
    }
  }

  let smokeTest: InitSmokeTestResult;
  if (dryRun) {
    smokeTest = {
      ran: false,
      skippedReason: 'dry-run mode enabled',
      ok: null,
      status: null,
      latencyMs: null,
      receiptId: null,
      signatureValid: null,
      modelServed: null,
      upstreamProvider: null,
      verifyUrl: null,
      error: null,
    };
  } else if (!keyConfigured) {
    smokeTest = {
      ran: false,
      skippedReason: 'no live --key provided (pass --key wsl_live_... to run smoke test)',
      ok: null,
      status: null,
      latencyMs: null,
      receiptId: null,
      signatureValid: null,
      modelServed: null,
      upstreamProvider: null,
      verifyUrl: null,
      error: null,
    };
  } else if (errors.length > 0) {
    smokeTest = {
      ran: false,
      skippedReason: 'config generation encountered errors',
      ok: null,
      status: null,
      latencyMs: null,
      receiptId: null,
      signatureValid: null,
      modelServed: null,
      upstreamProvider: null,
      verifyUrl: null,
      error: null,
    };
  } else {
    smokeTest = await runLiveSmokeTest({
      apiBase: apiBaseUrl,
      webBase: webBaseUrl,
      apiKey: effectiveKey,
      zdrOnly,
      fetchFn,
    });
    if (smokeTest.error) {
      errors.push(smokeTest.error);
    }
  }

  const ok = errors.length === 0 && (smokeTest.ok === null || smokeTest.ok);

  return {
    ok,
    dryRun,
    nonInteractive,
    apiBaseUrl,
    webBaseUrl,
    inGitRepo,
    zdrOnly,
    neverStop,
    model: effectiveModel,
    detectedClients,
    selectedClients,
    keyConfigured,
    files,
    instructions,
    smokeTest,
    errors,
  };
}

export function formatInitResult(result: InitResult, noColor?: boolean): string {
  const s = createStyler(noColor);
  const lines: string[] = [];

  const badge = result.dryRun
    ? s.warnBadge('DRY RUN')
    : result.ok
      ? s.passBadge('READY')
      : s.failBadge('FAILED');

  lines.push(`${s.bold('wireseal init')}  ${badge}`);
  lines.push(formatDivider(s));
  lines.push(formatKvLine(s, 'Gateway URL', s.bold(result.apiBaseUrl)));
  lines.push(
    formatKvLine(
      s,
      'ZDR Mode',
      result.zdrOnly
        ? s.emerald(`ON${result.inGitRepo ? ' (git repo detected)' : ''}`)
        : s.amber('OFF (allows non-ZDR / upstream-trains routes)'),
    ),
  );
  lines.push(
    formatKvLine(
      s,
      'Never-Stop Mode',
      result.neverStop
        ? s.emerald('ON (automatic cross-provider 402/429 failover)')
        : s.amber('OFF (strict pinned model / zero auto-switch)'),
    ),
  );
  lines.push(formatKvLine(s, 'Default Model', s.bold(result.model)));
  lines.push(
    formatKvLine(
      s,
      'Target Clients',
      result.selectedClients.join(', '),
    ),
  );
  lines.push(
    formatKvLine(
      s,
      'API Key',
      result.keyConfigured ? s.emerald('configured') : s.amber('placeholder (pass --key wsl_live_...)'),
    ),
  );

  if (result.files.length > 0) {
    lines.push(formatDivider(s));
    for (const file of result.files) {
      const tag = file.action === 'unchanged' ? s.dim('UNCHANGED')
        : !file.written ? s.amber('PREVIEW')
        : s.emerald(file.action === 'create' ? 'CREATED' : file.action === 'updated' ? 'UPDATED' : 'MERGED ');
      lines.push(`  [${tag}] ${s.bold(file.client.padEnd(11))} ${file.filePath}`);
      if (file.backupPath) {
        lines.push(`            ${s.dim(`backup: ${file.backupPath}`)}`);
      }
    }
  }

  if (result.instructions.length > 0) {
    lines.push(formatDivider(s));
    for (const instr of result.instructions) {
      lines.push(`  ${s.bold(instr.title)}`);
      for (const step of instr.steps) {
        lines.push(`    • ${step}`);
      }
      lines.push(s.dim(instr.snippet.split('\n').map((l) => `    ${l}`).join('\n')));
    }
  }

  lines.push(formatDivider(s));
  if (result.smokeTest.ran) {
    const sm = result.smokeTest;
    lines.push(
      formatKvLine(
        s,
        '4-Token Smoke Test',
        sm.ok
          ? s.emerald(`PASS (${sm.latencyMs ?? 0}ms, HTTP ${sm.status ?? 200})`)
          : s.red(`FAIL (${sm.error ?? 'unknown error'})`),
      ),
    );
    if (sm.modelServed) {
      lines.push(
        formatKvLine(
          s,
          'Served By',
          `${sm.modelServed}${sm.upstreamProvider ? ` via ${sm.upstreamProvider}` : ''}`,
        ),
      );
    }
    if (sm.receiptId) {
      lines.push(
        formatKvLine(
          s,
          'Receipt ID',
          `${s.bold(sm.receiptId)} (${sm.signatureValid ? s.emerald('Ed25519 VALID') : s.amber('unverified')})`,
        ),
      );
    }
    if (sm.verifyUrl) {
      lines.push(formatKvLine(s, 'Verify Receipt', sm.verifyUrl));
    }
  } else {
    lines.push(
      formatKvLine(
        s,
        '4-Token Smoke Test',
        s.dim(`SKIPPED (${result.smokeTest.skippedReason ?? 'n/a'})`),
      ),
    );
  }

  if (result.errors.length > 0) {
    lines.push(formatDivider(s));
    for (const err of result.errors) {
      lines.push(`  ${s.red('✖')} ${err}`);
    }
  }

  lines.push(formatDivider(s));
  lines.push(
    s.dim(
      'Zero-Operator-AI-Spend: every call runs on your own OAuth PKCE or Free BYOK provider credential.',
    ),
  );
  if (result.ok && !result.dryRun) {
    lines.push('★ Useful? Star Wireseal on GitHub: https://github.com/arshiaxbt/wireseal');
  }
  return lines.join('\n');
}
