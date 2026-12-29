// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createConfigBackup } from '../lib/backup.js';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';

export const SUPPORTED_MIGRATE_SOURCES = ['openrouter', 'litellm'] as const;
export type MigrateSource = (typeof SUPPORTED_MIGRATE_SOURCES)[number];

export function isSupportedMigrateSource(value: string): value is MigrateSource {
  return (SUPPORTED_MIGRATE_SOURCES as readonly string[]).includes(value);
}

export const WIRESEAL_MIGRATE_BASE_URL = 'https://api.wireseal.dev/v1';

const MAX_SCAN_DEPTH = 6;
const MAX_FILE_BYTES = 512 * 1024;

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  '.next',
  '.open-next',
  '.turbo',
  'coverage',
  '.wireseal',
  'build',
  'out',
]);

const KNOWN_JSON_CONFIG_FILES = new Set([
  'opencode.json',
  'settings.json',
  'config.json',
  'models.json',
  'crush.json',
  '.crush.json',
  'openrouter.json',
  'litellm.json',
]);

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

const SECRET_KEY_NAME_RE =
  /(api[_-]?key|auth[_-]?token|access[_-]?token|secret|password|master[_-]?key|bearer|authorization)/i;

const KNOWN_SECRET_VALUE_RE =
  /\b(sk-or-v1-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{12,}|wsl_(?:live|test)_[A-Za-z0-9_-]{6,}|gsk_[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{10,}|hf_[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{10,}|xai-[A-Za-z0-9_-]{8,})\b/g;

/**
 * Redacts raw secret tokens and sensitive env/YAML/JSON values so `migrate`
 * stdout and `--json` reports never echo credentials.
 */
export function redactSecretsInText(input: string): string {
  let out = input.replace(KNOWN_SECRET_VALUE_RE, '[REDACTED]');

  const envMatch = /^(\s*(?:-\s+)?(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*)(.*)$/.exec(out);
  if (envMatch && envMatch[1] && envMatch[2] && SECRET_KEY_NAME_RE.test(envMatch[2])) {
    const val = (envMatch[3] ?? '').trim();
    if (val.length > 0 && !val.startsWith('${') && !val.startsWith('$') && !val.startsWith('{env:')) {
      return `${envMatch[1]}[REDACTED]`;
    }
  }

  const yamlMatch = /^(\s*(?:-\s+)?["']?([A-Za-z_][A-Za-z0-9_-]*)["']?\s*:\s*)(.*)$/.exec(out);
  if (yamlMatch && yamlMatch[1] && yamlMatch[2] && SECRET_KEY_NAME_RE.test(yamlMatch[2])) {
    const val = (yamlMatch[3] ?? '').trim();
    if (
      val.length > 0 &&
      !val.startsWith('os.environ/') &&
      !val.startsWith('${') &&
      !val.startsWith('$') &&
      !val.startsWith('{env:')
    ) {
      return `${yamlMatch[1]}[REDACTED]`;
    }
  }

  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  return out;
}

export function buildTargetModelSlug(options: {
  readonly zdr: boolean;
  readonly redact: boolean;
  readonly litellmOpenAiPrefix?: boolean;
}): string {
  const modifiers: string[] = [];
  if (options.redact) modifiers.push('redact');
  if (options.zdr) modifiers.push('zdr');
  const core = ['wireseal/never-stop', ...modifiers].join(':');
  return options.litellmOpenAiPrefix ? `openai/${core}` : core;
}

function isCandidateConfigFile(filename: string): boolean {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.bak')) return false;
  if (lower === '.env' || lower.startsWith('.env.')) return true;
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return true;
  if (KNOWN_JSON_CONFIG_FILES.has(lower)) return true;
  return false;
}

function isDotEnvFile(filename: string): boolean {
  const lower = filename.toLowerCase();
  return lower === '.env' || lower.startsWith('.env.');
}

async function collectCandidateFiles(rootDir: string): Promise<{
  readonly files: string[];
  readonly skippedSymlinks: string[];
}> {
  const files: string[] = [];
  const skippedSymlinks: string[] = [];

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > MAX_SCAN_DEPTH) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        if (isCandidateConfigFile(entry.name)) {
          skippedSymlinks.push(fullPath);
        }
        continue;
      }
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        await walk(fullPath, depth + 1);
      } else if (entry.isFile() && isCandidateConfigFile(entry.name)) {
        files.push(fullPath);
      }
    }
  }

  await walk(rootDir, 0);
  return { files, skippedSymlinks };
}

const OPENROUTER_URL_RE = /https?:\/\/openrouter\.ai\/api\/v1\/?/gi;
const LITELLM_URL_RE =
  /http:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|litellm):4000(?:\/v1)?\/?/gi;
const OPENROUTER_FREE_MODEL_RE =
  /\b(?:openrouter\/)?[a-z0-9._-]+\/[a-z0-9._-]+:free\b/gi;
const LITELLM_OPENROUTER_MODEL_RE =
  /\bopenrouter\/[a-z0-9._-]+\/[a-z0-9._-]+(?::free)?\b/gi;

function rewriteLine(
  rawLine: string,
  lineNumber: number,
  fileName: string,
  source: MigrateSource,
  targetModel: string,
  litellmTargetModel: string,
  changes: MigrateChangeEntry[],
): string {
  const lowerFile = fileName.toLowerCase();
  const isYaml = lowerFile.endsWith('.yaml') || lowerFile.endsWith('.yml');
  const trimmed = rawLine.trim();

  // Preserve comment lines verbatim.
  if (trimmed.startsWith('#') || trimmed.startsWith('//')) {
    return rawLine;
  }

  // Track BYOK secret preservation without ever altering or echoing the raw value.
  if (
    (source === 'openrouter' && /^\s*(?:export\s+)?OPENROUTER_API_KEY\s*=/.test(rawLine)) ||
    (source === 'litellm' &&
      (/^\s*(?:export\s+)?LITELLM_(?:API_KEY|MASTER_KEY)\s*=/.test(rawLine) ||
        /^\s*(?:export\s+)?OPENROUTER_API_KEY\s*=/.test(rawLine)))
  ) {
    changes.push({
      line: lineNumber,
      kind: 'secret-preserved',
      before: redactSecretsInText(rawLine),
      after: `${redactSecretsInText(rawLine)} (preserved untouched; 0% BYOK markup)`,
    });
    return rawLine;
  }

  if (
    isYaml &&
    /^\s*["']?(?:api_key|master_key)["']?\s*:/i.test(rawLine) &&
    (source === 'litellm' || source === 'openrouter')
  ) {
    // Only record secret preservation for YAML files that already look like LiteLLM/OpenRouter configs
    return rawLine;
  }

  let updated = rawLine;

  // Rewrite provider base URLs
  const hadOpenRouterUrl = OPENROUTER_URL_RE.test(updated);
  OPENROUTER_URL_RE.lastIndex = 0;
  if (hadOpenRouterUrl) {
    updated = updated.replace(OPENROUTER_URL_RE, WIRESEAL_MIGRATE_BASE_URL);
  }

  let hadLiteLlmUrl = false;
  if (source === 'litellm') {
    hadLiteLlmUrl = LITELLM_URL_RE.test(updated);
    LITELLM_URL_RE.lastIndex = 0;
    if (hadLiteLlmUrl) {
      updated = updated.replace(LITELLM_URL_RE, WIRESEAL_MIGRATE_BASE_URL);
    }
  }

  if (updated !== rawLine) {
    changes.push({
      line: lineNumber,
      kind: 'base-url',
      before: redactSecretsInText(rawLine),
      after: redactSecretsInText(updated),
    });
  }

  const afterUrlLine = updated;

  // Rewrite model slugs
  if (source === 'openrouter') {
    if (OPENROUTER_FREE_MODEL_RE.test(updated)) {
      OPENROUTER_FREE_MODEL_RE.lastIndex = 0;
      updated = updated.replace(OPENROUTER_FREE_MODEL_RE, targetModel);
    }
  } else {
    // LiteLLM mode: rewrite `openrouter/...` or `:free` slugs cleanly, and
    // prefix with `openai/` inside YAML `model:` lines so LiteLLM routes via Wireseal's OpenAI API.
    if (LITELLM_OPENROUTER_MODEL_RE.test(updated)) {
      LITELLM_OPENROUTER_MODEL_RE.lastIndex = 0;
      updated = updated.replace(
        LITELLM_OPENROUTER_MODEL_RE,
        isYaml ? litellmTargetModel : targetModel,
      );
    } else if (OPENROUTER_FREE_MODEL_RE.test(updated)) {
      OPENROUTER_FREE_MODEL_RE.lastIndex = 0;
      updated = updated.replace(
        OPENROUTER_FREE_MODEL_RE,
        isYaml ? litellmTargetModel : targetModel,
      );
    } else if (
      isYaml &&
      /^\s*model\s*:\s*["']?(?:litellm\/|openai\/)?(?!wireseal\/)[A-Za-z0-9._/-]+["']?\s*$/.test(
        updated,
      ) &&
      (lowerFile.includes('litellm') || lowerFile === 'config.yaml')
    ) {
      // Only rewrite YAML `model:` inside LiteLLM config files when it targets a proxy/provider model
      const match = /^(\s*model\s*:\s*)(["']?)([^"'\s]+)\2(\s*)$/.exec(updated);
      if (match?.[1] && match[3]) {
        const quote = match[2] ?? '';
        const val = match[3];
        if (!val.startsWith('wireseal/') && !val.startsWith('openai/wireseal/')) {
          updated = `${match[1]}${quote}${litellmTargetModel}${quote}${match[4] ?? ''}`;
        }
      }
    }
  }

  if (updated !== afterUrlLine) {
    changes.push({
      line: lineNumber,
      kind: 'model',
      before: redactSecretsInText(afterUrlLine),
      after: redactSecretsInText(updated),
    });
  }

  return updated;
}

function fileLooksRelevantForSource(
  fileName: string,
  content: string,
  source: MigrateSource,
): boolean {
  const lowerFile = fileName.toLowerCase();
  if (source === 'openrouter') {
    return (
      /openrouter\.ai\/api\/v1/i.test(content) ||
      /\bOPENROUTER_API_KEY\b/.test(content) ||
      /\bOPENROUTER_BASE_URL\b/.test(content) ||
      /\bOPENROUTER_API_BASE\b/.test(content) ||
      /[a-z0-9._-]+\/[a-z0-9._-]+:free\b/i.test(content)
    );
  }
  return (
    lowerFile.includes('litellm') ||
    /\bLITELLM_/i.test(content) ||
    /http:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|litellm):4000/i.test(content) ||
    (lowerFile === 'config.yaml' && /\b(?:model_list|litellm_params)\s*:/.test(content)) ||
    (lowerFile.includes('compose') && /litellm/i.test(content))
  );
}

export async function runMigrate(options: MigrateCommandOptions): Promise<MigrateResult> {
  if (!isSupportedMigrateSource(options.from)) {
    throw new Error(
      `Unsupported --from source "${String(options.from)}". Supported: ${SUPPORTED_MIGRATE_SOURCES.join(', ')}`,
    );
  }
  if (options.dryRun && options.apply) {
    throw new Error('Cannot combine --dry-run with --apply.');
  }

  const apply = options.apply === true;
  const dryRun = !apply;
  const zdr = options.zdr === true;
  const redact = options.redact === true;
  const env = options.env ?? process.env;
  const rootDir = path.resolve(options.path ?? options.cwd ?? process.cwd());
  const homeDir = path.resolve(options.homeDir ?? env.HOME ?? env.USERPROFILE ?? os.homedir());
  const targetModel = buildTargetModelSlug({ zdr, redact });
  const litellmTargetModel = buildTargetModelSlug({ zdr, redact, litellmOpenAiPrefix: true });

  const errors: string[] = [];
  const fileResults: MigrateFileResult[] = [];
  let scannedFiles = 0;
  let matchedFiles = 0;
  let modifiedFiles = 0;

  try {
    const rootStat = await fs.lstat(rootDir);
    if (!rootStat.isDirectory()) {
      throw new Error(`Path is not a directory: ${rootDir}`);
    }
  } catch (err) {
    return {
      ok: false,
      from: options.from,
      rootDir,
      dryRun,
      apply,
      targetBaseUrl: WIRESEAL_MIGRATE_BASE_URL,
      targetModel,
      zdr,
      redact,
      scannedFiles: 0,
      matchedFiles: 0,
      modifiedFiles: 0,
      files: [],
      errors: [err instanceof Error ? err.message : String(err)],
      nextSteps: ['wireseal login', 'wireseal keys', 'wireseal doctor'],
    };
  }

  const { files: candidates, skippedSymlinks } = await collectCandidateFiles(rootDir);

  for (const symlinkPath of skippedSymlinks) {
    fileResults.push({
      filePath: symlinkPath,
      relativePath: path.relative(rootDir, symlinkPath),
      action: 'skipped-symlink',
      written: false,
      changes: [],
    });
  }

  for (const filePath of candidates) {
    scannedFiles++;
    const fileName = path.basename(filePath);
    const relativePath = path.relative(rootDir, filePath);

    let stat;
    try {
      stat = await fs.lstat(filePath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        fileResults.push({
          filePath,
          relativePath,
          action: 'skipped-symlink',
          written: false,
          changes: [],
        });
        continue;
      }
      if (stat.size > MAX_FILE_BYTES) {
        fileResults.push({
          filePath,
          relativePath,
          action: 'skipped-large',
          written: false,
          changes: [],
        });
        continue;
      }
    } catch (err) {
      errors.push(`Failed to inspect ${relativePath}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }

    let raw: string;
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (err) {
      errors.push(`Failed to read ${relativePath}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }

    if (!fileLooksRelevantForSource(fileName, raw, options.from)) {
      continue;
    }

    matchedFiles++;
    const eol = raw.includes('\r\n') ? '\r\n' : '\n';
    const lines = raw.split(/\r?\n/);
    const changes: MigrateChangeEntry[] = [];
    const updatedLines = lines.map((line, index) =>
      rewriteLine(
        line,
        index + 1,
        fileName,
        options.from,
        targetModel,
        litellmTargetModel,
        changes,
      ),
    );
    const updatedContent = updatedLines.join(eol);
    const contentChanged = updatedContent !== raw;

    if (!contentChanged) {
      fileResults.push({
        filePath,
        relativePath,
        action: 'unchanged',
        written: false,
        changes,
      });
      continue;
    }

    let backupPath: string | undefined;
    let written = false;
    if (apply) {
      try {
        const preWriteStat = await fs.lstat(filePath);
        if (preWriteStat.isSymbolicLink() || !preWriteStat.isFile()) {
          fileResults.push({
            filePath,
            relativePath,
            action: 'skipped-symlink',
            written: false,
            changes: [],
          });
          continue;
        }
        backupPath = await createConfigBackup(homeDir, filePath, raw);
        const mode = isDotEnvFile(fileName) ? 0o600 : preWriteStat.mode & 0o777;
        await fs.writeFile(filePath, updatedContent, { encoding: 'utf8', mode });
        if (isDotEnvFile(fileName)) {
          await fs.chmod(filePath, 0o600);
        }
        written = true;
        modifiedFiles++;
      } catch (err) {
        errors.push(`Failed to migrate ${relativePath}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
    } else {
      modifiedFiles++;
    }

    fileResults.push({
      filePath,
      relativePath,
      action: apply ? 'updated' : 'dry-run-update',
      written,
      ...(backupPath ? { backupPath } : {}),
      changes,
    });
  }

  return {
    ok: errors.length === 0,
    from: options.from,
    rootDir,
    dryRun,
    apply,
    targetBaseUrl: WIRESEAL_MIGRATE_BASE_URL,
    targetModel,
    zdr,
    redact,
    scannedFiles,
    matchedFiles,
    modifiedFiles,
    files: fileResults,
    errors,
    nextSteps: ['wireseal login', 'wireseal keys', 'wireseal doctor'],
  };
}

export function formatMigrateResult(result: MigrateResult, noColor?: boolean): string {
  const s = createStyler(noColor);
  const lines: string[] = [];
  const badge = result.dryRun
    ? s.warnBadge('DRY RUN')
    : result.ok
      ? s.passBadge('APPLIED')
      : s.failBadge('FAILED');
  lines.push(`${s.bold(`wireseal migrate --from ${result.from}`)}  ${badge}`);
  lines.push(formatDivider(s));
  lines.push(formatKvLine(s, 'Scan Path', result.rootDir));
  lines.push(formatKvLine(s, 'Target Base URL', s.bold(result.targetBaseUrl)));
  lines.push(formatKvLine(s, 'Target Model', s.bold(result.targetModel)));
  lines.push(
    formatKvLine(
      s,
      'Summary',
      `${result.scannedFiles} scanned · ${result.matchedFiles} matched · ${result.modifiedFiles} ${result.dryRun ? 'would update' : 'updated'}`,
    ),
  );

  if (result.files.length > 0) {
    lines.push(formatDivider(s));
    for (const file of result.files) {
      const tag =
        file.action === 'updated'
          ? s.emerald('UPDATED')
          : file.action === 'dry-run-update'
            ? s.amber('PREVIEW')
            : file.action === 'unchanged'
              ? s.dim('KEPT   ')
              : s.dim('SKIPPED');
      lines.push(`  [${tag}] ${s.bold(file.relativePath)}`);
      if (file.backupPath) {
        lines.push(`            ${s.dim(`backup: ${file.backupPath}`)}`);
      }
      for (const change of file.changes) {
        lines.push(`            L${change.line} (${change.kind}): ${s.dim(change.before)}`);
        lines.push(`            → ${change.after}`);
      }
    }
  } else {
    lines.push(formatDivider(s));
    lines.push(s.dim(`  No matching ${result.from} configuration files found.`));
  }

  if (result.errors.length > 0) {
    lines.push(formatDivider(s));
    for (const err of result.errors) {
      lines.push(`  ${s.red('✖')} ${err}`);
    }
  }

  lines.push(formatDivider(s));
  if (result.dryRun && result.modifiedFiles > 0) {
    lines.push(
      formatKvLine(
        s,
        'Apply Changes',
        `npx @wireseal/cli migrate --from ${result.from} --path ${result.rootDir} --apply`,
      ),
    );
  }
  lines.push(formatKvLine(s, 'Next Steps', result.nextSteps.join('  ·  ')));
  lines.push(
    s.dim(
      'Zero-Operator-AI-Spend: existing BYOK credentials stay on disk untouched (0% markup; values redacted above).',
    ),
  );
  return lines.join('\n');
}
