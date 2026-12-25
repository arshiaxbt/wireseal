// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  formatNeverStopChain,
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
  DEFAULT_API_BASE_URL,
  normalizeApiBaseUrl,
  type FetchLike,
} from '../lib/http.js';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';
import { readWiresealConfig } from '../lib/config.js';
import { runReceiptVerification } from './receipt.js';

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
  'roo-code',
  'openwebui',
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
  readonly action: 'create' | 'merge' | 'dry-run-create' | 'dry-run-merge';
  readonly written: boolean;
  readonly content: string;
}

export interface InitInstructionSnippet {
  readonly client: 'cursor' | 'cline' | 'windsurf' | 'roo-code' | 'openwebui';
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
    hasCursorLocal,
    hasCursorGlobal,
    hasCline,
    hasWindsurf,
    hasRoo,
  ] = await Promise.all([
    pathExists(path.join(homeDir, '.claude')),
    pathExists(path.join(cwd, 'opencode.json')),
    pathExists(path.join(homeDir, '.config', 'opencode')),
    pathExists(path.join(homeDir, '.codex')),
    pathExists(path.join(homeDir, '.config', 'zed')),
    pathExists(path.join(homeDir, '.continue')),
    pathExists(path.join(cwd, '.aider.conf.yml')),
    pathExists(path.join(cwd, '.cursor')),
    pathExists(path.join(homeDir, '.cursor')),
    pathExists(path.join(cwd, '.clinerules')),
    pathExists(path.join(homeDir, '.codeium', 'windsurf')),
    pathExists(path.join(cwd, '.roo')),
  ]);

  if (hasClaude) detected.push('claude-code');
  if (hasOpencodeLocal || hasOpencodeGlobal) detected.push('opencode');
  if (hasCodex) detected.push('codex');
  if (hasZed) detected.push('zed');
  if (hasContinue) detected.push('continue');
  if (hasAider) detected.push('aider');
  if (hasCursorLocal || hasCursorGlobal) detected.push('cursor');
  if (hasCline) detected.push('cline');
  if (hasWindsurf) detected.push('windsurf');
  if (hasRoo) detected.push('roo-code');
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
  if (key.length <= 14) return `${key.slice(0, 6)}••••`;
  return `${key.slice(0, 12)}…${key.slice(-4)}`;
}

function redactSecretsInContent(content: string, effectiveKey: string): string {
  if (!effectiveKey || effectiveKey === PLACEHOLDER_API_KEY) {
    return content;
  }
  return content.split(effectiveKey).join(maskKey(effectiveKey));
}

function applyZdrSuffix(modelId: string, zdrOnly: boolean): string {
  if (!zdrOnly) return modelId;
  const trimmed = modelId.trim();
  if (!trimmed) return trimmed;
  return /:zdr$/i.test(trimmed) ? trimmed : `${trimmed}:zdr`;
}

async function readJsonObjectOrEmpty(filePath: string): Promise<{
  readonly existed: boolean;
  readonly data: Record<string, unknown>;
}> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    if (raw.trim().length === 0) {
      return { existed: true, data: {} };
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Expected JSON object in ${filePath}`);
    }
    return { existed: true, data: parsed as Record<string, unknown> };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { existed: false, data: {} };
    }
    throw err;
  }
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

function resolveInitModel(options: {
  readonly pinnedModel?: string;
  readonly neverStop: boolean;
  readonly zdrOnly: boolean;
}): string {
  const { pinnedModel, neverStop, zdrOnly } = options;
  if (!pinnedModel) {
    const base = neverStop ? 'wireseal/never-stop' : 'wireseal/auto-code';
    return applyZdrSuffix(base, zdrOnly);
  }
  if (!neverStop) {
    return applyZdrSuffix(pinnedModel, zdrOnly);
  }
  const parsedPin = parseModelSlugModifiers(pinnedModel);
  if (
    parsedPin.baseModelId === 'wireseal/never-stop' ||
    parsedPin.modifiers.neverStop ||
    pinnedModel.includes(',')
  ) {
    return applyZdrSuffix(pinnedModel, zdrOnly);
  }
  if (getModelById(parsedPin.baseModelId)) {
    return applyZdrSuffix(formatNeverStopChain(parsedPin.baseModelId, { zdrOnly }), zdrOnly);
  }
  const baseWithNeverStop = parsedPin.modifiers.zdr
    ? `${parsedPin.baseModelId}:never-stop`
    : `${pinnedModel}:never-stop`;
  return applyZdrSuffix(baseWithNeverStop, zdrOnly);
}

function buildClaudeCodeConfig(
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

function buildOpenCodeConfig(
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

function buildCodexConfigToml(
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

  const wiresealSectionLines = [
    '# Wireseal AI Gateway (OpenAI Codex CLI)',
    '[model_providers.wireseal]',
    'name = "Wireseal"',
    `base_url = "${apiBase}/v1"`,
    'env_key = "WIRESEAL_API_KEY"',
    'wire_api = "responses"',
  ];
  if (customHeaders.length > 0) {
    wiresealSectionLines.push(`http_headers = { ${customHeaders.join(', ')} }`);
  }
  const wiresealSection = wiresealSectionLines.join('\n');

  if (!existingRaw || existingRaw.trim().length === 0) {
    return `model_provider = "wireseal"\nmodel = "${effectiveModel}"\n\n${wiresealSection}\n`;
  }

  let content = existingRaw.replace(/\r\n/g, '\n');
  if (/^\s*model_provider\s*=/m.test(content)) {
    content = content.replace(/^\s*model_provider\s*=.*$/m, 'model_provider = "wireseal"');
  } else {
    content = `model_provider = "wireseal"\n${content}`;
  }
  if (/^\s*model\s*=/m.test(content)) {
    content = content.replace(/^\s*model\s*=.*$/m, `model = "${effectiveModel}"`);
  } else {
    content = `model = "${effectiveModel}"\n${content}`;
  }

  const lines = content.split('\n');
  const sectionIdx = lines.findIndex((line) => line.trim() === '[model_providers.wireseal]');
  if (sectionIdx >= 0) {
    let startIdx = sectionIdx;
    if (startIdx > 0 && lines[startIdx - 1]?.startsWith('# Wireseal AI Gateway')) {
      startIdx -= 1;
    }
    let endIdx = sectionIdx + 1;
    while (endIdx < lines.length && !lines[endIdx]!.startsWith('[')) {
      endIdx += 1;
    }
    const replacement = wiresealSection.split('\n');
    const needsBlankAfter = endIdx < lines.length;
    lines.splice(
      startIdx,
      endIdx - startIdx,
      ...replacement,
      ...(needsBlankAfter ? [''] : []),
    );
    content = lines.join('\n');
  } else {
    content = `${content.trimEnd()}\n\n${wiresealSection}`;
  }

  return `${content.trimEnd()}\n`;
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

function buildContinueConfigYaml(
  existingRaw: string | null,
  apiBase: string,
  apiKey: string,
  model: string,
  zdrOnly: boolean,
  neverStop: boolean,
): string {
  const effectiveModel = applyZdrSuffix(model, zdrOnly);
  const blockLines = [
    '# Wireseal AI Gateway',
    `  - name: Wireseal (${effectiveModel})`,
    '    provider: openai',
    `    model: ${effectiveModel}`,
    `    apiBase: ${apiBase}/v1`,
    `    apiKey: ${apiKey}`,
  ];
  if (zdrOnly || neverStop) {
    blockLines.push('    requestOptions:');
    blockLines.push('      headers:');
    if (zdrOnly) {
      blockLines.push(`        ${HEADER_WIRESEAL_ZDR_ONLY}: "true"`);
    }
    if (neverStop) {
      blockLines.push(`        ${HEADER_WIRESEAL_NEVER_STOP}: "true"`);
    }
  }
  blockLines.push('    roles:', '      - chat', '      - edit', '      - apply');
  const block = blockLines.join('\n');

  if (!existingRaw || existingRaw.trim().length === 0) {
    return `name: Wireseal Local Config\nversion: 1.0.0\nschema: v1\nmodels:\n${block}\n`;
  }
  if (existingRaw.includes('apiBase:') && existingRaw.includes('Wireseal')) {
    return `${existingRaw.trimEnd()}\n`;
  }
  if (/^models:\s*$/m.test(existingRaw)) {
    return existingRaw.replace(/^models:\s*$/m, `models:\n${block}`);
  }
  return `${existingRaw.trimEnd()}\n\nmodels:\n${block}\n`;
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
      const maxAttempts = 4;
      let check: Awaited<ReturnType<typeof runReceiptVerification>> | null = null;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        check = await runReceiptVerification({
          receiptId,
          apiBaseUrl: options.apiBase,
          fetchFn: options.fetchFn,
        });
        const looksLikeAsyncPersistRace =
          !check.ok &&
          check.errors.some((e) => /\b404\b|not\s+found/i.test(e));
        if (!looksLikeAsyncPersistRace || attempt === maxAttempts) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
      }
      signatureValid = Boolean(check?.ok && check?.signatureValid);
      if (!signatureValid && check && check.errors.length > 0) {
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
  const homeDir = path.resolve(options.homeDir ?? os.homedir());
  const dryRun = options.dryRun === true;
  const nonInteractive = options.nonInteractive === true;

  const apiBaseUrl = normalizeApiBaseUrl(
    options.apiBaseUrl ?? env['WIRESEAL_API_URL'] ?? DEFAULT_API_BASE_URL,
  );
  let webBaseUrl = (options.webBaseUrl ?? deriveWebBaseUrl(apiBaseUrl)).trim();
  while (webBaseUrl.endsWith('/')) {
    webBaseUrl = webBaseUrl.slice(0, -1);
  }
  let rawApiKey = (options.apiKey ?? env['WIRESEAL_API_KEY'] ?? '').trim();
  if (!rawApiKey) {
    const saved = await readWiresealConfig(homeDir);
    if (saved?.apiKey) {
      rawApiKey = saved.apiKey;
    }
  }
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

  // Default ZDR ON when inside a git repo unless explicitly disabled via --no-zdr / zdr: false.
  const zdrOnly = options.zdr !== undefined ? options.zdr : inGitRepo;
  const pinnedModel = options.model?.trim() || undefined;
  // Default Never-Stop ON when running `wireseal init` without a pinned `--model`.
  const neverStop =
    options.neverStop !== undefined ? options.neverStop : pinnedModel === undefined;
  const effectiveModel = resolveInitModel({ pinnedModel, neverStop, zdrOnly });

  let selectedClients: ConcreteInitClient[];
  if (options.client === 'all') {
    selectedClients = [
      'claude-code',
      'opencode',
      'codex',
      'zed',
      'continue',
      'aider',
      'cursor',
      'cline',
      'windsurf',
      'roo-code',
      'openwebui',
      'env',
    ];
  } else if (options.client) {
    selectedClients = [options.client];
  } else {
    selectedClients = detectedClients;
  }

  const files: InitFileAction[] = [];
  const instructions: InitInstructionSnippet[] = [];
  const errors: string[] = [];

  // Never clobber existing credentials in ~/.claude/settings.json or ./.env with a placeholder key.
  if (!keyConfigured && !dryRun) {
    errors.push(
      'Missing Wireseal API key. Refusing to write placeholder credentials to config files. Pass --key wsl_live_... (or set WIRESEAL_API_KEY), or use --dry-run to preview.',
    );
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
      keyConfigured: false,
      files,
      instructions,
      smokeTest: {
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
      },
      errors,
    };
  }

  for (const client of selectedClients) {
    if (client === 'claude-code') {
      const targetPath = path.join(homeDir, '.claude', 'settings.json');
      try {
        const { existed, data } = await readJsonObjectOrEmpty(targetPath);
        const merged = buildClaudeCodeConfig(
          data,
          apiBaseUrl,
          effectiveKey,
          zdrOnly,
          neverStop,
          effectiveModel,
        );
        const content = `${JSON.stringify(merged, null, 2)}\n`;
        if (!dryRun) {
          await fs.mkdir(path.dirname(targetPath), { recursive: true });
          await fs.writeFile(targetPath, content, { encoding: 'utf8', mode: 0o600 });
          await fs.chmod(targetPath, 0o600);
        }
        files.push({
          client: 'claude-code',
          filePath: targetPath,
          action: dryRun
            ? existed
              ? 'dry-run-merge'
              : 'dry-run-create'
            : existed
              ? 'merge'
              : 'create',
          written: !dryRun,
          content: redactSecretsInContent(content, effectiveKey),
        });
      } catch (err) {
        errors.push(
          `Failed to configure Claude Code (${targetPath}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } else if (client === 'opencode') {
      const targetPath = path.join(cwd, 'opencode.json');
      try {
        const { existed, data } = await readJsonObjectOrEmpty(targetPath);
        const merged = buildOpenCodeConfig(data, apiBaseUrl, zdrOnly, neverStop, effectiveModel);
        const content = `${JSON.stringify(merged, null, 2)}\n`;
        if (!dryRun) {
          await fs.writeFile(targetPath, content, { encoding: 'utf8', mode: 0o644 });
        }
        files.push({
          client: 'opencode',
          filePath: targetPath,
          action: dryRun
            ? existed
              ? 'dry-run-merge'
              : 'dry-run-create'
            : existed
              ? 'merge'
              : 'create',
          written: !dryRun,
          content: redactSecretsInContent(content, effectiveKey),
        });
      } catch (err) {
        errors.push(
          `Failed to configure OpenCode (${targetPath}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } else if (client === 'env') {
      const targetPath = path.join(cwd, '.env');
      try {
        let existingRaw: string | null = null;
        try {
          existingRaw = await fs.readFile(targetPath, 'utf8');
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw err;
          }
        }
        const existed = existingRaw !== null;
        const content = mergeDotEnvContent(existingRaw, {
          WIRESEAL_API_KEY: effectiveKey,
          OPENAI_BASE_URL: `${apiBaseUrl}/v1`,
          OPENAI_API_KEY: effectiveKey,
          OPENAI_MODEL: effectiveModel,
          ANTHROPIC_BASE_URL: apiBaseUrl,
          ANTHROPIC_AUTH_TOKEN: effectiveKey,
          ANTHROPIC_MODEL: effectiveModel,
          WIRESEAL_ZDR_ONLY: zdrOnly ? 'true' : 'false',
          WIRESEAL_NEVER_STOP: neverStop ? 'true' : 'false',
        });
        if (!dryRun) {
          await fs.writeFile(targetPath, content, { encoding: 'utf8', mode: 0o600 });
          await fs.chmod(targetPath, 0o600);
        }
        files.push({
          client: 'env',
          filePath: targetPath,
          action: dryRun
            ? existed
              ? 'dry-run-merge'
              : 'dry-run-create'
            : existed
              ? 'merge'
              : 'create',
          written: !dryRun,
          content: redactSecretsInContent(content, effectiveKey),
        });
      } catch (err) {
        errors.push(
          `Failed to write .env (${targetPath}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } else if (client === 'codex') {
      const targetPath = path.join(homeDir, '.codex', 'config.toml');
      try {
        let existingRaw: string | null = null;
        try {
          existingRaw = await fs.readFile(targetPath, 'utf8');
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        }
        const existed = existingRaw !== null;
        const content = buildCodexConfigToml(
          existingRaw,
          apiBaseUrl,
          effectiveModel,
          zdrOnly,
          neverStop,
        );
        if (!dryRun) {
          await fs.mkdir(path.dirname(targetPath), { recursive: true });
          await fs.writeFile(targetPath, content, { encoding: 'utf8', mode: 0o600 });
          await fs.chmod(targetPath, 0o600);
        }
        files.push({
          client: 'codex',
          filePath: targetPath,
          action: dryRun
            ? existed
              ? 'dry-run-merge'
              : 'dry-run-create'
            : existed
              ? 'merge'
              : 'create',
          written: !dryRun,
          content: redactSecretsInContent(content, effectiveKey),
        });
      } catch (err) {
        errors.push(
          `Failed to configure Codex CLI (${targetPath}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } else if (client === 'zed') {
      const targetPath = path.join(homeDir, '.config', 'zed', 'settings.json');
      try {
        const { existed, data } = await readJsonObjectOrEmpty(targetPath);
        const merged = buildZedSettingsConfig(data, apiBaseUrl, effectiveModel, zdrOnly);
        const content = `${JSON.stringify(merged, null, 2)}\n`;
        if (!dryRun) {
          await fs.mkdir(path.dirname(targetPath), { recursive: true });
          await fs.writeFile(targetPath, content, { encoding: 'utf8', mode: 0o644 });
        }
        files.push({
          client: 'zed',
          filePath: targetPath,
          action: dryRun
            ? existed
              ? 'dry-run-merge'
              : 'dry-run-create'
            : existed
              ? 'merge'
              : 'create',
          written: !dryRun,
          content: redactSecretsInContent(content, effectiveKey),
        });
      } catch (err) {
        errors.push(
          `Failed to configure Zed (${targetPath}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } else if (client === 'continue') {
      const targetPath = path.join(homeDir, '.continue', 'config.yaml');
      try {
        let existingRaw: string | null = null;
        try {
          existingRaw = await fs.readFile(targetPath, 'utf8');
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        }
        const existed = existingRaw !== null;
        const content = buildContinueConfigYaml(
          existingRaw,
          apiBaseUrl,
          effectiveKey,
          effectiveModel,
          zdrOnly,
          neverStop,
        );
        if (!dryRun) {
          await fs.mkdir(path.dirname(targetPath), { recursive: true });
          await fs.writeFile(targetPath, content, { encoding: 'utf8', mode: 0o600 });
          await fs.chmod(targetPath, 0o600);
        }
        files.push({
          client: 'continue',
          filePath: targetPath,
          action: dryRun
            ? existed
              ? 'dry-run-merge'
              : 'dry-run-create'
            : existed
              ? 'merge'
              : 'create',
          written: !dryRun,
          content: redactSecretsInContent(content, effectiveKey),
        });
      } catch (err) {
        errors.push(
          `Failed to configure Continue (${targetPath}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } else if (client === 'aider') {
      const targetPath = path.join(cwd, '.aider.conf.yml');
      try {
        let existingRaw: string | null = null;
        try {
          existingRaw = await fs.readFile(targetPath, 'utf8');
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        }
        const existed = existingRaw !== null;
        const content = buildAiderConfYml(
          existingRaw,
          apiBaseUrl,
          effectiveKey,
          effectiveModel,
          zdrOnly,
        );
        if (!dryRun) {
          await fs.writeFile(targetPath, content, { encoding: 'utf8', mode: 0o600 });
          await fs.chmod(targetPath, 0o600);
        }
        files.push({
          client: 'aider',
          filePath: targetPath,
          action: dryRun
            ? existed
              ? 'dry-run-merge'
              : 'dry-run-create'
            : existed
              ? 'merge'
              : 'create',
          written: !dryRun,
          content: redactSecretsInContent(content, effectiveKey),
        });
      } catch (err) {
        errors.push(
          `Failed to configure Aider (${targetPath}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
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
      const tag = file.written
        ? s.emerald(file.action === 'create' ? 'CREATED' : 'MERGED ')
        : s.amber('PREVIEW');
      lines.push(`  [${tag}] ${s.bold(file.client.padEnd(11))} ${file.filePath}`);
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
    lines.push(
      s.dim('Open source (0% markup) · Star on GitHub: https://github.com/arshiaxbt/wireseal'),
    );
  }
  return lines.join('\n');
}
