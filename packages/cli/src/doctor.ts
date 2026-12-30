// SPDX-License-Identifier: Apache-2.0
import { readFileSync, statSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { verifyCheckpoint } from '@wireseal/shared/crypto/merkle';
import {
  DEFAULT_API_BASE_URL,
  fetchJwks,
  normalizeApiBaseUrl,
  resolvePublicKeys,
  resolveSavedApiKey,
} from 'wireseal-verify';
import type { CliIo, DoctorCheckItem, DoctorClientTarget, DoctorCommandOptions, DoctorResult, FetchLike } from './types.js';

const TIMEOUT_MS = 5_000;
const CHECKPOINT_PATH = '/v1/transparency/checkpoint';
const MAX_CONFIG_BYTES = 1024 * 1024;

function apiBase(value: unknown, exactPath = false): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(exactPath ? value : normalizeApiBaseUrl(value));
    if (url.username || url.password || url.search || url.hash) return undefined;
    return url.href.replace(/\/$/, '');
  } catch {
    return undefined;
  }
}

// Keep errors, response bodies, redirect locations and key IDs out of the report.
async function probe<T>(
  name: string,
  fetchFn: FetchLike,
  load: (get: FetchLike) => Promise<T>,
): Promise<{ check: DoctorCheckItem; value?: T }> {
  const controller = new AbortController();
  let status: number | undefined;
  let pendingCheckpoint = false;
  const get: FetchLike = async (input, init) => {
    const response = await fetchFn(input, {
      ...init,
      method: 'GET',
      credentials: 'omit',
      redirect: 'manual',
      signal: controller.signal,
    });
    status = response.status;
    if (status === 404 && String(input).endsWith(CHECKPOINT_PATH)) {
      pendingCheckpoint = (await response.json())?.error?.code === 'checkpoint_not_found';
    }
    if (!response.ok) {
      if (!response.bodyUsed) void response.body?.cancel().catch(() => {});
      throw new Error('HTTP failure');
    }
    return response;
  };

  // Keep the deadline active through body reads, even for injected transports
  // that do not honor the abort signal.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(controller.signal.reason);
    }, TIMEOUT_MS);
  });
  try {
    const value = await Promise.race([load(get), deadline]);
    return { check: { name, status: 'pass', detail: `HTTP ${status}` }, value };
  } catch {
    if (pendingCheckpoint) {
      return { check: { name, status: 'warn', detail: 'No signed checkpoint published yet' } };
    }
    let detail = 'Network request failed';
    if (controller.signal.aborted) detail = `Timed out after ${TIMEOUT_MS / 1000} seconds`;
    else if (status !== undefined) {
      if (status >= 300 && status < 400) detail = `HTTP ${status} redirect refused`;
      else if (status >= 200 && status < 300) detail = 'Invalid response';
      else detail = `HTTP ${status}`;
    }
    return { check: { name, status: 'fail', detail } };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

async function checkGateway(base: string, fetchFn: FetchLike) {
  const [health, jwks, checkpoint] = await Promise.all([
    probe('Gateway Health', fetchFn, async (get) => {
      const response = await get(`${base}/health`, { headers: { Accept: 'application/json' } });
      if ((await response.json())?.ok !== true) throw new Error('Unhealthy gateway');
    }),
    probe('Ed25519 JWKS', fetchFn, async (get) => {
      const keys = await resolvePublicKeys(await fetchJwks(base, get));
      if (!keys.length) throw new Error('No usable signing keys');
      return keys;
    }),
    probe('C2SP Merkle Checkpoint', fetchFn, async (get) => {
      const response = await get(`${base}${CHECKPOINT_PATH}`, {
        headers: { Accept: 'text/plain' },
      });
      const text = await response.text();
      const note: unknown = text.trimStart().startsWith('{') ? JSON.parse(text)?.note : text;
      if (typeof note !== 'string' || !note.trim()) throw new Error('Missing checkpoint');
      return note;
    }),
  ]);

  if (jwks.value) {
    jwks.check = { ...jwks.check, detail: `${jwks.value.length} Ed25519 signing key(s) loaded` };
  }
  let treeSize: number | null = null;
  if (checkpoint.value && jwks.value) {
    for (const { key } of jwks.value) {
      const verified = await verifyCheckpoint(checkpoint.value, key);
      if (verified.valid) {
        treeSize = verified.treeSize ?? null;
        break;
      }
    }
    checkpoint.check = treeSize === null
      ? { ...checkpoint.check, status: 'fail', detail: 'Invalid checkpoint signature' }
      : { ...checkpoint.check, detail: `Verified Ed25519 signature, tree size ${treeSize}` };
  } else if (checkpoint.value) {
    checkpoint.check = {
      ...checkpoint.check, status: 'warn', detail: 'Reached, unable to verify without JWKS',
    };
  }
  return { checks: [health.check, jwks.check, checkpoint.check], treeSize };
}

type Config = Record<string, unknown>;

function asObject(value: unknown): Config | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Config : undefined;
}

async function inspectConfig(
  name: string,
  path: string,
  matches?: (config: Config) => boolean,
): Promise<DoctorCheckItem | undefined> {
  try {
    const info = await lstat(path);
    if (!matches) {
      return info.isFile() || info.isDirectory()
        ? { name, status: 'pass', detail: 'Project rules found' }
        : { name, status: 'warn', detail: 'Skipped link or special file' };
    }
    if (!info.isFile() || info.size > MAX_CONFIG_BYTES) {
      return { name, status: 'warn', detail: 'Skipped non-regular or oversized file' };
    }
    const config = asObject(JSON.parse(await readFile(path, 'utf8')));
    if (!config) return { name, status: 'warn', detail: 'Expected a JSON object' };
    return matches(config)
      ? { name, status: 'pass', detail: 'Wireseal configuration found' }
      : { name, status: 'warn', detail: 'No matching Wireseal configuration found' };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    return { name, status: 'warn', detail: 'Could not read or parse configuration' };
  }
}

async function checkClients(
  cwd: string,
  home: string,
  base: string,
  env: NonNullable<DoctorCommandOptions['env']>,
  client?: DoctorClientTarget,
): Promise<DoctorCheckItem[]> {
  const configHome = env.XDG_CONFIG_HOME || join(home, '.config');
  const codeHome = process.platform === 'win32'
    ? env.APPDATA || join(home, 'AppData/Roaming')
    : process.platform === 'darwin' ? join(home, 'Library/Application Support') : configHome;
  const clineExtension = 'Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json';
  const openCode = (config: Config) => {
    const provider = asObject(asObject(config.provider)?.wireseal);
    const url = asObject(provider?.options)?.baseURL;
    // A profile report counts confirmed endpoints. Plain doctor also locates inherited settings.
    return !!provider && (apiBase(url) === base || (!client && url === undefined));
  };
  const claude = (config: Config) => apiBase(asObject(config.env)?.ANTHROPIC_BASE_URL) === base;
  const cline = (config: Config) => {
    if (apiBase(config.openAiBaseUrl) === base) return true;
    const server = asObject(asObject(config.mcpServers)?.wireseal);
    if (!server || server.disabled === true) return false;
    if (server.url !== undefined) return apiBase(server.url, true) === `${base}/mcp`;
    const env = asObject(server.env);
    const target = env?.WIRESEAL_API_URL ?? env?.WIRESEAL_API_BASE;
    if (target === undefined) return !client; // A local bridge can inherit an unknown endpoint.
    const endpoint = apiBase(target);
    return endpoint === base || endpoint === `${base}/mcp`;
  };
  const openCodeDir = join(configHome, 'opencode');
  const configs = await Promise.all([
    ...(!client || client === 'opencode' ? [
      inspectConfig('OpenCode (./opencode.json)', join(cwd, 'opencode.json'), openCode),
      cwd === openCodeDir ? undefined
        : inspectConfig('OpenCode (user opencode.json)', join(openCodeDir, 'opencode.json'), openCode),
    ] : []),
    ...(!client || client === 'claude-code' ? [
      inspectConfig('Claude Code (~/.claude/settings.json)', join(home, '.claude/settings.json'), claude),
      cwd === home ? undefined
        : inspectConfig('Claude Code (./.claude/settings.json)', join(cwd, '.claude/settings.json'), claude),
      inspectConfig('Claude Code (project settings.local.json)', join(cwd, '.claude/settings.local.json'), claude),
    ] : []),
    // A rules file alone cannot confirm a matching gateway configuration.
    client ? undefined : inspectConfig('Cline (./.clinerules)', join(cwd, '.clinerules')),
    ...(!client || client === 'cline' ? [
      inspectConfig('Cline (~/.cline/settings.json)', join(home, '.cline/settings.json'), cline),
      inspectConfig('Cline MCP', join(home, '.cline/data/settings/cline_mcp_settings.json'), cline),
      inspectConfig('Cline MCP (VS Code)', join(codeHome, clineExtension), cline),
    ] : []),
  ]);
  return configs.filter((check): check is DoctorCheckItem => check !== undefined);
}

export async function doctorConfiguration(client: DoctorClientTarget, url: string, io?: CliIo) {
  const base = apiBase(url);
  if (!base || (client !== 'opencode' && client !== 'claude-code' && client !== 'cline')) return null;
  const env = io?.env ?? process.env;
  const home = io?.homeDir ?? env.HOME ?? env.USERPROFILE ?? homedir();
  const checks = await checkClients(io?.cwd ?? process.cwd(), home, base, env, client);
  return {
    matched: checks.filter(check => check.status === 'pass').length,
    warnings: checks.filter(check => check.status === 'warn').length,
  };
}

function peekSavedApiBase(cwd: string, home: string): string | undefined {
  let savedKey: string | undefined;
  let savedBase: string | undefined;
  try {
    const cfgPath = join(home, '.wireseal', 'config.json');
    const info = statSync(cfgPath);
    if (info.isFile() && info.size <= MAX_CONFIG_BYTES) {
      const parsed = asObject(JSON.parse(readFileSync(cfgPath, 'utf8')));
      if (typeof parsed?.apiKey === 'string' && parsed.apiKey.trim()) {
        savedKey = parsed.apiKey.trim();
      }
      if (typeof parsed?.apiBaseUrl === 'string' && parsed.apiBaseUrl.trim()) {
        savedBase = parsed.apiBaseUrl.trim();
      }
    }
  } catch {
    // Absent or unreadable saved config
  }

  try {
    const envPath = join(cwd, '.env');
    const info = statSync(envPath);
    if (info.isFile() && info.size <= MAX_CONFIG_BYTES) {
      const values: Record<string, string> = {};
      for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const match = /^(?:export\s+)?(WIRESEAL_API_KEY|WIRESEAL_API_URL|WIRESEAL_API_BASE)\s*=\s*(.+)$/.exec(
          line.trim(),
        );
        if (!match) continue;
        const val = match[2]!.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
        if (val) values[match[1]!] ??= val;
      }
      if (values.WIRESEAL_API_KEY) {
        const dotenvBase = values.WIRESEAL_API_BASE ?? values.WIRESEAL_API_URL;
        if (dotenvBase) return dotenvBase;
        if (values.WIRESEAL_API_KEY === savedKey && savedBase) return savedBase;
        return DEFAULT_API_BASE_URL;
      }
    }
  } catch {
    // Absent or unreadable .env
  }

  return savedKey ? (savedBase ?? DEFAULT_API_BASE_URL) : DEFAULT_API_BASE_URL;
}

export async function runDoctor(options: DoctorCommandOptions = {}): Promise<DoctorResult> {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const home = options.homeDir ?? env.HOME ?? env.USERPROFILE ?? homedir();
  const explicitRaw = options.apiBaseUrl ?? env.WIRESEAL_API_URL ?? env.WIRESEAL_API_BASE;
  const explicitBase = explicitRaw !== undefined ? apiBase(explicitRaw) : undefined;
  const hasDirectOrEnvKey = Boolean(options.apiKey?.trim() || env.WIRESEAL_API_KEY?.trim());

  const candidateRaw =
    explicitRaw !== undefined
      ? explicitBase
      : hasDirectOrEnvKey
        ? DEFAULT_API_BASE_URL
        : peekSavedApiBase(cwd, home);
  const base = candidateRaw ? (apiBase(candidateRaw) ?? '') : '';

  const keySourcePromise = (async (): Promise<DoctorResult['apiKeySource']> => {
    try {
      const resolved = await resolveSavedApiKey({
        apiKey: options.apiKey,
        apiBaseUrl: explicitRaw !== undefined ? explicitBase : undefined,
        env:
          explicitRaw !== undefined
            ? { ...env, WIRESEAL_API_URL: undefined, WIRESEAL_API_BASE: undefined }
            : env,
        cwd,
        homeDir: home,
      });
      return resolved.source;
    } catch {
      return options.apiKey?.trim() ? 'flag' : env.WIRESEAL_API_KEY?.trim() ? 'env' : 'none';
    }
  })();

  const [apiKeySource, gateway, clients] = await Promise.all([
    keySourcePromise,
    base ? checkGateway(base, options.fetchFn ?? globalThis.fetch) : null,
    checkClients(cwd, home, base, env),
  ]);

  const checks: DoctorCheckItem[] = [
    apiKeySource !== 'none'
      ? { name: 'WIRESEAL_API_KEY', status: 'pass', detail: 'Set (****)' }
      : { name: 'WIRESEAL_API_KEY', status: 'warn', detail: 'Not set. Public checks still work.' },
  ];
  if (!base) {
    checks.push({
      name: 'API URL', status: 'fail', detail: 'Use an HTTP(S) URL without credentials, query or fragment.',
    });
  }
  if (gateway) checks.push(...gateway.checks);
  checks.push(...clients);
  return {
    ok: checks.every((check) => check.status !== 'fail'),
    // A user-supplied path can contain credentials. Only display the origin.
    apiBaseUrl: base ? new URL(base).origin : '',
    hasApiKey: apiKeySource !== 'none',
    apiKeySource,
    // Preserve the public result shape without sending credentials to /v1/models.
    connectedModelsCount: null,
    treeSize: gateway?.treeSize ?? null,
    checks,
  };
}

export function formatDoctorResult(result: DoctorResult): string {
  return [
    `Wireseal Doctor  ${result.apiBaseUrl}`.trimEnd(),
    ...result.checks.map(({ name, status, detail }) => `[${status.toUpperCase()}] ${name}  ${detail}`),
  ].join('\n');
}
