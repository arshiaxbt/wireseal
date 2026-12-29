// SPDX-License-Identifier: Apache-2.0
import { spawn } from 'node:child_process';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';
import { writeWiresealConfig } from '../lib/config.js';
import { DEFAULT_API_BASE_URL, deriveWebBaseUrl, normalizeApiBaseUrl, readModelRows, type FetchLike } from '../lib/http.js';

export const DEFAULT_KEYS_DASHBOARD_URL = 'https://wireseal.dev/keys';

export interface LoginCommandOptions {
  readonly apiKey?: string;
  readonly apiBaseUrl?: string;
  readonly keysUrl?: string;
  readonly noOpen?: boolean;
  readonly homeDir?: string;
  readonly fetchFn?: FetchLike;
  readonly stdinIsTTY?: boolean;
  readonly promptForKey?: () => Promise<string>;
  readonly openBrowserFn?: (url: string) => Promise<boolean>;
  readonly stderr?: (text: string) => void;
}

export interface LoginResult {
  readonly ok: boolean;
  readonly apiBaseUrl: string;
  readonly keysUrl: string;
  readonly browserOpened: boolean;
  readonly configPath: string | null;
  readonly keyPrefix: string | null;
  readonly connectedModelsCount: number | null;
  readonly totalModelsCount: number | null;
  readonly error: string | null;
}

export function tryOpenBrowser(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const cmd =
        process.platform === 'darwin'
          ? 'open'
          : process.platform === 'win32'
            ? 'cmd'
            : 'xdg-open';
      const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
      const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
      child.once('error', () => resolve(false));
      child.unref();
      resolve(true);
    } catch {
      resolve(false);
    }
  });
}

async function promptSecretKeyFromTty(): Promise<string> {
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  try {
    const answer = await rl.question('Paste your Wireseal API key (wsl_live_...): ');
    return answer.trim();
  } finally {
    rl.close();
  }
}

function maskKeyPrefix(key: string): string {
  if (key.length <= 14) return `${key.slice(0, 6)}••••`;
  return `${key.slice(0, 14)}…${key.slice(-4)}`;
}

export async function runLogin(options: LoginCommandOptions = {}): Promise<LoginResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const keysUrl = options.keysUrl?.trim() || `${deriveWebBaseUrl(apiBaseUrl)}/keys`;
  const isTty = options.stdinIsTTY ?? Boolean(process.stdin.isTTY);

  let rawKey = options.apiKey?.trim() ?? '';
  let browserOpened = false;

  if (!rawKey) {
    if (!options.noOpen && isTty) {
      const opener = options.openBrowserFn ?? tryOpenBrowser;
      browserOpened = await opener(keysUrl);
    }
    options.stderr?.(
      browserOpened
        ? `Opened ${keysUrl} in your browser.`
        : `Get or create a free Wireseal API key at: ${keysUrl}`,
    );

    if (options.promptForKey) {
      rawKey = (await options.promptForKey()).trim();
    } else if (isTty) {
      rawKey = await promptSecretKeyFromTty();
    }
  }

  if (!rawKey) {
    return {
      ok: false,
      apiBaseUrl,
      keysUrl,
      browserOpened,
      configPath: null,
      keyPrefix: null,
      connectedModelsCount: null,
      totalModelsCount: null,
      error: `Missing API key. Visit ${keysUrl} and pass --key wsl_live_... or run in an interactive terminal.`,
    };
  }

  if (!rawKey.startsWith('wsl_live_') && !rawKey.startsWith('wsl_')) {
    return {
      ok: false,
      apiBaseUrl,
      keysUrl,
      browserOpened,
      configPath: null,
      keyPrefix: null,
      connectedModelsCount: null,
      totalModelsCount: null,
      error: 'Invalid key format: Wireseal API keys must start with "wsl_live_".',
    };
  }

  let res: Response;
  try {
    res = await fetchFn(`${apiBaseUrl}/v1/models?connected_only=false`, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${rawKey}`,
      },
    });
  } catch (err) {
    return {
      ok: false,
      apiBaseUrl,
      keysUrl,
      browserOpened,
      configPath: null,
      keyPrefix: maskKeyPrefix(rawKey),
      connectedModelsCount: null,
      totalModelsCount: null,
      error: `Failed to reach gateway (${apiBaseUrl}): ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as { error?: { message?: string } };
      if (errJson?.error?.message) detail = `HTTP ${res.status}: ${errJson.error.message}`;
    } catch {
      // ignore non-JSON body
    }
    return {
      ok: false,
      apiBaseUrl,
      keysUrl,
      browserOpened,
      configPath: null,
      keyPrefix: maskKeyPrefix(rawKey),
      connectedModelsCount: null,
      totalModelsCount: null,
      error: `API key validation failed (${detail}). Check your key at ${keysUrl}.`,
    };
  }

  const catalog = await readModelRows(res);
  if (!catalog) {
    return {
      ok: false, apiBaseUrl, keysUrl, browserOpened, configPath: null,
      keyPrefix: maskKeyPrefix(rawKey), connectedModelsCount: null, totalModelsCount: null,
      error: 'API key validation failed. Expected a model list from /v1/models.',
    };
  }
  const rows = catalog.filter((m) => m.is_alias !== true);
  const totalModelsCount = rows.length;
  const connectedModelsCount = rows.filter(
    (m) => m.x_accessible === true || m.wireseal?.user_has_access === true,
  ).length;

  const configPath = await writeWiresealConfig(
    {
      apiKey: rawKey,
      apiBaseUrl,
    },
    options.homeDir,
  );

  return {
    ok: true,
    apiBaseUrl,
    keysUrl,
    browserOpened,
    configPath,
    keyPrefix: maskKeyPrefix(rawKey),
    connectedModelsCount,
    totalModelsCount,
    error: null,
  };
}

export function formatLoginResult(result: LoginResult, noColor?: boolean): string {
  const s = createStyler(noColor);
  const lines: string[] = [
    `${s.bold('wireseal login')}  ${result.ok ? s.passBadge('AUTHENTICATED') : s.failBadge('FAILED')}`,
    formatDivider(s),
    formatKvLine(s, 'Gateway URL', result.apiBaseUrl),
  ];

  if (result.ok) {
    if (result.keyPrefix) {
      lines.push(formatKvLine(s, 'API Key', s.emerald(result.keyPrefix)));
    }
    if (result.configPath) {
      lines.push(formatKvLine(s, 'Saved Config', `${result.configPath} (0600)`));
    }
    if (result.totalModelsCount !== null) {
      lines.push(
        formatKvLine(
          s,
          'Accessible Models',
          `${result.connectedModelsCount ?? 0} of ${result.totalModelsCount} catalog models`,
        ),
      );
    }
  } else if (result.error) {
    lines.push(`  ${s.red('✖')} ${result.error}`);
  }

  lines.push(formatDivider(s));
  return lines.join('\n');
}
