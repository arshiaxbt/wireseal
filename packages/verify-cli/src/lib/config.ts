// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_API_BASE_URL, normalizeApiBaseUrl } from './http.js';

export interface WiresealCliConfig {
  readonly apiKey?: string;
  readonly apiBaseUrl?: string;
  readonly updatedAt?: string;
}

export function getWiresealConfigPath(homeDir?: string): string {
  const base = homeDir ? path.resolve(homeDir) : os.homedir();
  return path.join(base, '.wireseal', 'config.json');
}

export async function readWiresealConfig(homeDir?: string): Promise<WiresealCliConfig | null> {
  const configPath = getWiresealConfigPath(homeDir);
  try {
    const raw = await fs.readFile(configPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    return {
      ...(typeof obj.apiKey === 'string' && obj.apiKey.trim()
        ? { apiKey: obj.apiKey.trim() }
        : {}),
      ...(typeof obj.apiBaseUrl === 'string' && obj.apiBaseUrl.trim()
        ? { apiBaseUrl: obj.apiBaseUrl.trim() }
        : {}),
      ...(typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
        ? { updatedAt: obj.updatedAt.trim() }
        : {}),
    };
  } catch {
    return null;
  }
}

export async function writeWiresealConfig(
  config: WiresealCliConfig,
  homeDir?: string,
): Promise<string> {
  const configPath = getWiresealConfigPath(homeDir);
  const dir = path.dirname(configPath);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });

  const existing = (await readWiresealConfig(homeDir)) ?? {};
  const merged: WiresealCliConfig = {
    ...existing,
    ...config,
    updatedAt: new Date().toISOString(),
  };

  await fs.writeFile(configPath, `${JSON.stringify(merged, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  // Enforce 0600 even when overwriting an existing file with looser permissions
  await fs.chmod(configPath, 0o600);
  return configPath;
}

function readDotEnv(cwd: string): WiresealCliConfig {
  try {
    const values: Record<string, string> = {};
    for (const line of readFileSync(path.join(cwd, '.env'), 'utf8').split(/\r?\n/)) {
      const match = /^(?:export\s+)?(WIRESEAL_API_KEY|WIRESEAL_API_URL|WIRESEAL_API_BASE)\s*=\s*(.+)$/.exec(line.trim());
      if (!match) continue;
      const value = match[2]!.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
      if (value) values[match[1]!] ??= value;
    }
    return { apiKey: values.WIRESEAL_API_KEY, apiBaseUrl: values.WIRESEAL_API_BASE ?? values.WIRESEAL_API_URL };
  } catch {
    return {};
  }
}

export function readApiKeyFromDotEnv(cwd: string): string | undefined {
  return readDotEnv(cwd).apiKey;
}

export function credentialBase(savedBase: string, override?: string): string {
  const saved = normalizeApiBaseUrl(savedBase);
  const target = normalizeApiBaseUrl(override ?? saved);
  if (new URL(target).origin !== new URL(saved).origin) {
    throw new Error('Saved API key belongs to a different gateway origin. Pass --key or set WIRESEAL_API_KEY for this gateway.');
  }
  return target;
}

export async function resolveSavedApiKey(options: {
  readonly apiKey?: string;
  readonly apiBaseUrl?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
  readonly homeDir?: string;
}): Promise<{
  readonly apiKey: string | undefined;
  readonly apiBaseUrl: string;
  readonly source: 'flag' | 'env' | 'dotenv' | 'config' | 'none';
}> {
  const env = options.env;
  const override = options.apiBaseUrl ?? env?.WIRESEAL_API_URL ?? env?.WIRESEAL_API_BASE;
  const apiBaseUrl = normalizeApiBaseUrl(override ?? DEFAULT_API_BASE_URL);
  const direct = options.apiKey?.trim();
  if (direct) return { apiKey: direct, apiBaseUrl, source: 'flag' };

  const fromEnv = env?.WIRESEAL_API_KEY?.trim();
  if (fromEnv) return { apiKey: fromEnv, apiBaseUrl, source: 'env' };

  const saved = await readWiresealConfig(options.homeDir ?? env?.HOME ?? env?.USERPROFILE);
  const local = options.cwd ? readDotEnv(options.cwd) : undefined;
  if (local?.apiKey) {
    // Older project files may have copied the login key without its base.
    const base = local.apiKey === saved?.apiKey
      ? credentialBase(saved.apiBaseUrl ?? DEFAULT_API_BASE_URL, local.apiBaseUrl)
      : local.apiBaseUrl;
    return {
      apiKey: local.apiKey, source: 'dotenv',
      apiBaseUrl: base ? credentialBase(base, override) : apiBaseUrl,
    };
  }
  if (saved?.apiKey) {
    return {
      apiKey: saved.apiKey, source: 'config',
      apiBaseUrl: credentialBase(saved.apiBaseUrl ?? DEFAULT_API_BASE_URL, override),
    };
  }

  return { apiKey: undefined, apiBaseUrl, source: 'none' };
}
