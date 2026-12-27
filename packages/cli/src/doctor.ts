// SPDX-License-Identifier: Apache-2.0
import { lstat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { verifyCheckpoint } from '@wireseal/shared/crypto/merkle';
import {
  DEFAULT_API_BASE_URL,
  fetchJwks,
  normalizeApiBaseUrl,
  resolvePublicKeys,
} from 'wireseal-verify';
import type { DoctorCheckItem, DoctorCommandOptions, DoctorResult, FetchLike } from './types.js';

const TIMEOUT_MS = 5_000;
const CHECKPOINT_PATH = '/v1/transparency/checkpoint';
const MAX_CONFIG_BYTES = 1024 * 1024;

function apiBase(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(normalizeApiBaseUrl(value));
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
    if (!response.ok) throw new Error('HTTP failure');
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
): Promise<DoctorCheckItem[]> {
  const configHome = env.XDG_CONFIG_HOME || join(home, '.config');
  const codeHome = process.platform === 'win32'
    ? env.APPDATA || join(home, 'AppData/Roaming')
    : process.platform === 'darwin' ? join(home, 'Library/Application Support') : configHome;
  const clineExtension = 'Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json';
  const openCode = (config: Config) => {
    const provider = asObject(asObject(config.provider)?.wireseal);
    const url = asObject(provider?.options)?.baseURL;
    return !!provider && (url === undefined || apiBase(url) === base);
  };
  const claude = (config: Config) => apiBase(asObject(config.env)?.ANTHROPIC_BASE_URL) === base;
  const cline = (config: Config) =>
    apiBase(config.openAiBaseUrl) === base || !!asObject(asObject(config.mcpServers)?.wireseal);
  const configs = await Promise.all([
    inspectConfig('OpenCode (./opencode.json)', join(cwd, 'opencode.json'), openCode),
    inspectConfig('OpenCode (user opencode.json)', join(configHome, 'opencode/opencode.json'), openCode),
    inspectConfig('Claude Code (~/.claude/settings.json)', join(home, '.claude/settings.json'), claude),
    cwd === home ? undefined
      : inspectConfig('Claude Code (./.claude/settings.json)', join(cwd, '.claude/settings.json'), claude),
    inspectConfig('Claude Code (project settings.local.json)', join(cwd, '.claude/settings.local.json'), claude),
    inspectConfig('Cline (./.clinerules)', join(cwd, '.clinerules')),
    inspectConfig('Cline (~/.cline/settings.json)', join(home, '.cline/settings.json'), cline),
    inspectConfig('Cline MCP', join(home, '.cline/data/settings/cline_mcp_settings.json'), cline),
    inspectConfig('Cline MCP (VS Code)', join(codeHome, clineExtension), cline),
  ]);
  return configs.filter((check): check is DoctorCheckItem => check !== undefined);
}

export async function runDoctor(options: DoctorCommandOptions = {}): Promise<DoctorResult> {
  const env = options.env ?? process.env;
  const hasEnvKey = Boolean(env.WIRESEAL_API_KEY?.trim());
  const apiKeySource = options.apiKey?.trim() ? 'flag' : hasEnvKey ? 'env' : 'none';
  const checks: DoctorCheckItem[] = [
    hasEnvKey
      ? { name: 'WIRESEAL_API_KEY', status: 'pass', detail: 'Set (****)' }
      : { name: 'WIRESEAL_API_KEY', status: 'warn', detail: 'Not set. Public checks still work.' },
  ];

  const raw = options.apiBaseUrl ?? env.WIRESEAL_API_URL ?? env.WIRESEAL_API_BASE ?? DEFAULT_API_BASE_URL;
  const base = apiBase(raw) ?? '';
  if (!base) {
    checks.push({
      name: 'API URL', status: 'fail', detail: 'Use an HTTP(S) URL without credentials, query or fragment.',
    });
  }

  const home = options.homeDir ?? env.HOME ?? env.USERPROFILE ?? homedir();
  const [gateway, clients] = await Promise.all([
    base ? checkGateway(base, options.fetchFn ?? globalThis.fetch) : null,
    checkClients(options.cwd ?? process.cwd(), home, base, env),
  ]);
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
