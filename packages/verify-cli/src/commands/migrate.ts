// SPDX-License-Identifier: Apache-2.0
import { constants as fsConstants } from 'node:fs';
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

const STRICT_VAR_REF_RE =
  /^(?:\$\{[A-Za-z_][A-Za-z0-9_:-]*\}|\$[A-Za-z_][A-Za-z0-9_]*|\{env:[A-Za-z_][A-Za-z0-9_]*\}|os\.environ\/[A-Za-z_][A-Za-z0-9_]*)$/;

const KNOWN_SECRET_VALUE_RE =
  /\b(sk-or-v1-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{12,}|wsl_(?:live|test)_[A-Za-z0-9_-]{6,}|gsk_[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{10,}|hf_[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{10,}|xai-[A-Za-z0-9_-]{8,})\b/g;

const SENSITIVE_KEY_ALT =
  '(?:[A-Za-z0-9_-]*(?:api[_-]?key|master[_-]?key|auth[_-]?token|access[_-]?token|client[_-]?secret|password|secret|token|authorization))';

const GLOBAL_KV_REDACT_RE = new RegExp(
  `(["']?${SENSITIVE_KEY_ALT}["']?\\s*[:=]\\s*)(?:"([^"]*)"|'([^']*)'|(\\$\\{[^}\\s]+\\}|\\{env:[^}\\s]+\\}|\\[REDACTED\\]|[^\\s,}\\];#]+))`,
  'gi',
);

const QUERY_PARAM_REDACT_RE =
  /([?&](?:api[_-]?key|master[_-]?key|auth[_-]?token|access[_-]?token|client[_-]?secret|password|secret|token|key)=)([^&#\s"']+)/gi;

function isStrictVarRef(raw: string): boolean {
  const trimmed = raw.trim();
  return STRICT_VAR_REF_RE.test(trimmed);
}

/**
 * Redacts raw secret tokens and sensitive env/YAML/JSON/flow-map/query/userinfo
 * values globally so `migrate` stdout and `--json` reports never echo credentials.
 * Only strict variable references (`$VAR`, `${VAR}`, `{env:VAR}`, `os.environ/VAR`) stay visible.
 */
export function redactSecretsInText(input: string): string {
  let out = input.replace(KNOWN_SECRET_VALUE_RE, '[REDACTED]');

  // URL userinfo (https://user:pass@host)
  out = out.replace(/(https?:\/\/)[^/@\s"']+@/gi, '$1[REDACTED]@');

  // Bearer tokens
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');

  // URL query parameters with sensitive names
  out = out.replace(QUERY_PARAM_REDACT_RE, (full, prefix: string, value: string) => {
    if (value === '[REDACTED]' || isStrictVarRef(value)) return full;
    return `${prefix}[REDACTED]`;
  });

  // Unanchored global key-value redaction across env lines, YAML, single-line JSON, and flow maps
  out = out.replace(
    GLOBAL_KV_REDACT_RE,
    (
      full,
      prefix: string,
      dqVal: string | undefined,
      sqVal: string | undefined,
      bareVal: string | undefined,
    ) => {
      const value = dqVal ?? sqVal ?? bareVal ?? '';
      if (!value || value === '[REDACTED]' || isStrictVarRef(value)) return full;
      if (dqVal !== undefined) return `${prefix}"[REDACTED]"`;
      if (sqVal !== undefined) return `${prefix}'[REDACTED]'`;
      return `${prefix}[REDACTED]`;
    },
  );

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

// Trailing `/` is only consumed before delimiters/end so `/chat/completions`, `/models`, etc. stay intact.
const OPENROUTER_URL_RE =
  /https?:\/\/openrouter\.ai\/api\/v1(?:\/(?=$|[\s"',#}\]]))?(?=$|\/|[\s"',#}\]])/gi;

// Never rewrite LiteLLM healthchecks (`:4000/health*`).
const LITELLM_URL_RE =
  /http:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|litellm):4000(?:\/v1)?(?!\/health\b)(?:\/(?=$|[\s"',#}\]]))?(?=$|\/|[\s"',#}\]])/gi;

const OPENROUTER_FREE_MODEL_RE =
  /(^|[\s"'=:,[])((?:openrouter\/)?[a-z0-9._-]+\/[a-z0-9._-]+:free|openrouter\/free)(?=$|[\s"',}\]])/gi;

const LITELLM_OPENROUTER_MODEL_RE =
  /(^|[\s"'=:,[])(openrouter\/(?:[a-z0-9._-]+\/[a-z0-9._-]+(?::free)?|free))(?=$|[\s"',}\]])/gi;

const LITELLM_PROXY_MODEL_VALUE_RE =
  /^(?:openrouter\/(?:[a-z0-9._-]+\/[a-z0-9._-]+(?::free)?|free)|litellm\/[a-z0-9._/-]+|[a-z0-9._-]+\/[a-z0-9._-]+:free)$/i;

function replaceBaseUrls(raw: string, source: MigrateSource): string {
  let updated = raw.replace(OPENROUTER_URL_RE, WIRESEAL_MIGRATE_BASE_URL);
  if (source === 'litellm') {
    updated = updated.replace(LITELLM_URL_RE, WIRESEAL_MIGRATE_BASE_URL);
  }
  return updated;
}

function isLiteLlmOrOpenRouterBaseUrl(value: string): boolean {
  return (
    /https?:\/\/openrouter\.ai\/api\/v1/i.test(value) ||
    /http:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|litellm):4000(?:\/v1)?(?!\/health\b)/i.test(value)
  );
}

function replaceFreeModels(
  raw: string,
  source: MigrateSource,
  targetModel: string,
  litellmTargetModel: string,
  isYaml: boolean,
): string {
  if (source === 'openrouter') {
    return raw.replace(OPENROUTER_FREE_MODEL_RE, (_m, lead: string) => `${lead}${targetModel}`);
  }
  let updated = raw.replace(
    LITELLM_OPENROUTER_MODEL_RE,
    (_m, lead: string) => `${lead}${isYaml ? litellmTargetModel : targetModel}`,
  );
  updated = updated.replace(
    OPENROUTER_FREE_MODEL_RE,
    (_m, lead: string) => `${lead}${isYaml ? litellmTargetModel : targetModel}`,
  );
  return updated;
}

function rewriteNonLitellmLine(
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
  if (trimmed.startsWith('#') || trimmed.startsWith('//')) return rawLine;

  if (
    (source === 'openrouter' && /^\s*(?:-\s+)?(?:export\s+)?OPENROUTER_API_KEY\s*=/.test(rawLine)) ||
    (source === 'litellm' &&
      (/^\s*(?:-\s+)?(?:export\s+)?LITELLM_(?:API_KEY|MASTER_KEY)\s*=/.test(rawLine) ||
        /^\s*(?:-\s+)?(?:export\s+)?OPENROUTER_API_KEY\s*=/.test(rawLine)))
  ) {
    changes.push({
      line: lineNumber,
      kind: 'secret-preserved',
      before: redactSecretsInText(rawLine),
      after: `${redactSecretsInText(rawLine)} (preserved untouched; 0% BYOK markup)`,
    });
    return rawLine;
  }

  let updated = replaceBaseUrls(rawLine, source);
  if (updated !== rawLine) {
    changes.push({
      line: lineNumber,
      kind: 'base-url',
      before: redactSecretsInText(rawLine),
      after: redactSecretsInText(updated),
    });
  }

  const afterUrlLine = updated;
  updated = replaceFreeModels(updated, source, targetModel, litellmTargetModel, isYaml);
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

function leadingIndent(line: string): number {
  let i = 0;
  while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i++;
  return i;
}

/**
 * Indentation-aware migration for `litellm_config.yaml` / `config.yaml`:
 * - Only rewrites `litellm_params.model` when the block targets OpenRouter, `:free`,
 *   `litellm/*`, or an OpenRouter/`:4000` `api_base` (leaves `ollama/*`, `anthropic/*`, etc. alone).
 * - Inserts `api_base: https://api.wireseal.dev/v1` inside `litellm_params:` when rewriting
 *   a `model:` line to `openai/wireseal/...` in a block that lacks `api_base:`.
 */
function migrateLitellmYamlLines(
  lines: readonly string[],
  fileName: string,
  targetModel: string,
  litellmTargetModel: string,
  changes: MigrateChangeEntry[],
): string[] {
  const output: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (/^litellm_params\s*:\s*$/.test(trimmed)) {
      const blockIndent = leadingIndent(line);
      output.push(line);
      i++;

      const blockStart = i;
      while (i < lines.length) {
        const cur = lines[i]!;
        const curTrim = cur.trim();
        if (curTrim === '' || curTrim.startsWith('#')) {
          i++;
          continue;
        }
        if (leadingIndent(cur) <= blockIndent) break;
        i++;
      }
      const blockLines = lines.slice(blockStart, i);

      let hasApiBase = false;
      let blockTargetsProxyBase = false;
      let blockTargetsProxyModel = false;
      let fieldIndentStr = ' '.repeat(blockIndent + 2);

      for (const bLine of blockLines) {
        const bTrim = bLine.trim();
        if (!bTrim || bTrim.startsWith('#')) continue;
        fieldIndentStr = bLine.slice(0, leadingIndent(bLine));
        const apiBaseMatch = /^api_base\s*:\s*(.+)$/.exec(bTrim);
        if (apiBaseMatch?.[1]) {
          hasApiBase = true;
          if (isLiteLlmOrOpenRouterBaseUrl(apiBaseMatch[1])) {
            blockTargetsProxyBase = true;
          }
        }
        const modelMatch = /^model\s*:\s*(["']?)([^"'\s#]+)\1/.exec(bTrim);
        if (modelMatch?.[2] && LITELLM_PROXY_MODEL_VALUE_RE.test(modelMatch[2])) {
          blockTargetsProxyModel = true;
        }
      }

      const blockIsRelevant = blockTargetsProxyBase || blockTargetsProxyModel;
      let rewroteModelToWireseal = false;
      let modelInsertIndex = -1;

      for (let offset = 0; offset < blockLines.length; offset++) {
        const bLine = blockLines[offset]!;
        const lineNum = blockStart + offset + 1;
        const bTrim = bLine.trim();
        if (!blockIsRelevant || !bTrim || bTrim.startsWith('#')) {
          output.push(bLine);
          continue;
        }

        if (/^api_key\s*:/i.test(bTrim)) {
          changes.push({
            line: lineNum,
            kind: 'secret-preserved',
            before: redactSecretsInText(bLine),
            after: `${redactSecretsInText(bLine)} (preserved untouched; 0% BYOK markup)`,
          });
          output.push(bLine);
          continue;
        }

        let updated = bLine;
        const apiBaseLineMatch = /^(\s*api_base\s*:\s*)(.+)$/.exec(updated);
        if (apiBaseLineMatch?.[1] && apiBaseLineMatch[2]) {
          const rewritten = replaceBaseUrls(updated, 'litellm');
          if (rewritten !== updated) {
            changes.push({
              line: lineNum,
              kind: 'base-url',
              before: redactSecretsInText(updated),
              after: redactSecretsInText(rewritten),
            });
            updated = rewritten;
          }
        }

        const modelLineMatch = /^(\s*model\s*:\s*)(["']?)([^"'\s#]+)\2(.*)$/.exec(updated);
        if (modelLineMatch?.[1] && modelLineMatch[3]) {
          const quote = modelLineMatch[2] ?? '';
          const val = modelLineMatch[3];
          const shouldRewriteModel =
            !val.startsWith('wireseal/') &&
            !val.startsWith('openai/wireseal/') &&
            (LITELLM_PROXY_MODEL_VALUE_RE.test(val) || blockTargetsProxyBase);
          if (shouldRewriteModel) {
            const rewritten = `${modelLineMatch[1]}${quote}${litellmTargetModel}${quote}${modelLineMatch[4] ?? ''}`;
            changes.push({
              line: lineNum,
              kind: 'model',
              before: redactSecretsInText(updated),
              after: redactSecretsInText(rewritten),
            });
            updated = rewritten;
            rewroteModelToWireseal = true;
            modelInsertIndex = output.length + 1;
          }
        }

        output.push(updated);
      }

      if (rewroteModelToWireseal && !hasApiBase && modelInsertIndex >= 0) {
        const apiBaseLine = `${fieldIndentStr}api_base: ${WIRESEAL_MIGRATE_BASE_URL}`;
        output.splice(modelInsertIndex, 0, apiBaseLine);
        changes.push({
          line: blockStart + 1,
          kind: 'base-url',
          before: '(missing api_base)',
          after: apiBaseLine,
        });
      }
      continue;
    }

    output.push(
      rewriteNonLitellmLine(
        line,
        i + 1,
        fileName,
        'litellm',
        targetModel,
        litellmTargetModel,
        changes,
      ),
    );
    i++;
  }

  return output;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFreeModelString(val: string, source: MigrateSource): boolean {
  if (/^openrouter\/free$/i.test(val)) return true;
  if (/^(?:openrouter\/)?[a-z0-9._-]+\/[a-z0-9._-]+:free$/i.test(val)) return true;
  if (source === 'litellm' && /^openrouter\/[a-z0-9._-]+\/[a-z0-9._-]+$/i.test(val)) return true;
  return false;
}

/**
 * Structurally migrates valid JSON configs so multiple `*:free` keys inside a
 * `models` object deduplicate cleanly instead of emitting duplicate object keys,
 * and OpenCode `<providerId>/...` prefixes stay valid.
 */
function migrateJsonContent(
  raw: string,
  source: MigrateSource,
  targetModel: string,
  changes: MigrateChangeEntry[],
): string | null {
  let root: unknown;
  try {
    root = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainObject(root) && !Array.isArray(root)) return null;

  const indentMatch = /^\{\r?\n([ \t]+)/.exec(raw);
  const indent = indentMatch?.[1] ?? '  ';
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const hadTrailingNewline = raw.endsWith('\n');

  const providerIds = new Set<string>();
  if (isPlainObject(root) && isPlainObject(root['provider'])) {
    for (const pid of Object.keys(root['provider'])) {
      providerIds.add(pid);
    }
  }

  const transformNode = (node: unknown, keyPath: string[]): unknown => {
    if (typeof node === 'string') {
      const parentKey = keyPath[keyPath.length - 1] ?? '';
      const urlUpdated = replaceBaseUrls(node, source);
      if (urlUpdated !== node) {
        changes.push({
          line: 1,
          kind: 'base-url',
          before: redactSecretsInText(`"${parentKey}": "${node}"`),
          after: redactSecretsInText(`"${parentKey}": "${urlUpdated}"`),
        });
        return urlUpdated;
      }

      // Preserve OpenCode `<providerId>/` prefix when rewriting `model` at root or matching provider
      if (keyPath.length === 1 && parentKey === 'model') {
        const slashIdx = node.indexOf('/');
        if (slashIdx > 0) {
          const maybeProvider = node.slice(0, slashIdx);
          const rest = node.slice(slashIdx + 1);
          if (providerIds.has(maybeProvider) && isFreeModelString(rest, source)) {
            const rewritten = `${maybeProvider}/${targetModel}`;
            changes.push({
              line: 1,
              kind: 'model',
              before: `"${parentKey}": "${node}"`,
              after: `"${parentKey}": "${rewritten}"`,
            });
            return rewritten;
          }
        }
      }

      if (isFreeModelString(node, source)) {
        changes.push({
          line: 1,
          kind: 'model',
          before: `"${parentKey}": "${node}"`,
          after: `"${parentKey}": "${targetModel}"`,
        });
        return targetModel;
      }
      return node;
    }

    if (Array.isArray(node)) {
      return node.map((item, idx) => transformNode(item, [...keyPath, String(idx)]));
    }

    if (isPlainObject(node)) {
      const isModelsMap = keyPath[keyPath.length - 1] === 'models';
      const next: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node)) {
        const transformedVal = transformNode(v, [...keyPath, k]);
        if (isModelsMap && isFreeModelString(k, source)) {
          if (!Object.prototype.hasOwnProperty.call(next, targetModel)) {
            next[targetModel] = transformedVal;
            changes.push({
              line: 1,
              kind: 'model',
              before: `"${k}"`,
              after: `"${targetModel}"`,
            });
          } else {
            changes.push({
              line: 1,
              kind: 'model',
              before: `"${k}" (duplicate free-slug key)`,
              after: `deduplicated into "${targetModel}"`,
            });
          }
          continue;
        }
        next[k] = transformedVal;
      }
      return next;
    }

    return node;
  };

  const transformed = transformNode(root, []);
  const serialized = JSON.stringify(transformed, null, indent).replace(/\n/g, eol);
  return hadTrailingNewline ? `${serialized}${eol}` : serialized;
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
      /\bopenrouter\/free\b/i.test(content) ||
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

async function readRegularFileNoFollow(filePath: string): Promise<{
  readonly content: string;
  readonly size: number;
} | null> {
  const openFlags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(filePath, openFlags);
    const stat = await handle.stat();
    if (!stat.isFile()) return null;
    if (stat.size > MAX_FILE_BYTES) return { content: '', size: stat.size };
    const content = await handle.readFile('utf8');
    return { content, size: stat.size };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ELOOP') return null;
    throw err;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

async function writeRegularFileNoFollow(
  filePath: string,
  content: string,
  force0600: boolean,
): Promise<boolean> {
  const openFlags = fsConstants.O_WRONLY | (fsConstants.O_NOFOLLOW ?? 0);
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(filePath, openFlags);
    const stat = await handle.stat();
    if (!stat.isFile()) return false;
    if (force0600) {
      await handle.chmod(0o600);
    }
    await handle.truncate(0);
    await handle.writeFile(content, 'utf8');
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ELOOP') return false;
    throw err;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

function quoteShellArg(value: string): string {
  if (/^[A-Za-z0-9._/-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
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
    const lowerFile = fileName.toLowerCase();
    const relativePath = path.relative(rootDir, filePath);

    let readResult: { readonly content: string; readonly size: number } | null;
    try {
      readResult = await readRegularFileNoFollow(filePath);
    } catch (err) {
      errors.push(
        `Failed to read ${relativePath}: ${err instanceof Error ? err.message : String(err)}`,
      );
      continue;
    }

    if (readResult === null) {
      fileResults.push({
        filePath,
        relativePath,
        action: 'skipped-symlink',
        written: false,
        changes: [],
      });
      continue;
    }
    if (readResult.size > MAX_FILE_BYTES) {
      fileResults.push({
        filePath,
        relativePath,
        action: 'skipped-large',
        written: false,
        changes: [],
      });
      continue;
    }

    const raw = readResult.content;
    if (!fileLooksRelevantForSource(fileName, raw, options.from)) {
      continue;
    }

    matchedFiles++;
    const changes: MigrateChangeEntry[] = [];
    let updatedContent: string;

    const jsonMigrated = lowerFile.endsWith('.json')
      ? migrateJsonContent(raw, options.from, targetModel, changes)
      : null;

    if (jsonMigrated !== null) {
      updatedContent = jsonMigrated;
    } else {
      const eol = raw.includes('\r\n') ? '\r\n' : '\n';
      const lines = raw.split(/\r?\n/);
      const isLitellmYaml =
        options.from === 'litellm' &&
        (lowerFile.endsWith('.yaml') || lowerFile.endsWith('.yml')) &&
        (lowerFile.includes('litellm') || lowerFile === 'config.yaml');
      const updatedLines = isLitellmYaml
        ? migrateLitellmYamlLines(lines, fileName, targetModel, litellmTargetModel, changes)
        : lines.map((line, index) =>
            rewriteNonLitellmLine(
              line,
              index + 1,
              fileName,
              options.from,
              targetModel,
              litellmTargetModel,
              changes,
            ),
          );
      updatedContent = updatedLines.join(eol);
    }

    if (updatedContent === raw) {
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
        backupPath = await createConfigBackup(homeDir, filePath, raw);
        const wrote = await writeRegularFileNoFollow(filePath, updatedContent, isDotEnvFile(fileName));
        if (!wrote) {
          fileResults.push({
            filePath,
            relativePath,
            action: 'skipped-symlink',
            written: false,
            changes: [],
          });
          continue;
        }
        written = true;
        modifiedFiles++;
      } catch (err) {
        errors.push(
          `Failed to migrate ${relativePath}: ${err instanceof Error ? err.message : String(err)}`,
        );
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
    const flags = [`--from ${result.from}`, `--path ${quoteShellArg(result.rootDir)}`];
    if (result.zdr) flags.push('--zdr');
    if (result.redact) flags.push('--redact');
    flags.push('--apply');
    lines.push(formatKvLine(s, 'Apply Changes', `npx @wireseal/cli migrate ${flags.join(' ')}`));
  }
  lines.push(formatKvLine(s, 'Next Steps', result.nextSteps.join('  ·  ')));
  lines.push(
    s.dim(
      'Zero-Operator-AI-Spend: existing BYOK credentials stay on disk untouched (0% markup; values redacted above).',
    ),
  );
  return lines.join('\n');
}
