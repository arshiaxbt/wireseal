// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readApiKeyFromDotEnv } from '../commands/mcp.js';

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

export async function resolveSavedApiKey(options: {
  readonly apiKey?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
  readonly homeDir?: string;
}): Promise<{
  readonly apiKey: string | undefined;
  readonly source: 'flag' | 'env' | 'dotenv' | 'config' | 'none';
}> {
  const direct = options.apiKey?.trim();
  if (direct) return { apiKey: direct, source: 'flag' };

  const fromEnv = options.env?.['WIRESEAL_API_KEY']?.trim();
  if (fromEnv) return { apiKey: fromEnv, source: 'env' };

  if (options.cwd) {
    const fromDotEnv = readApiKeyFromDotEnv(options.cwd);
    if (fromDotEnv) return { apiKey: fromDotEnv, source: 'dotenv' };
  }

  const saved = await readWiresealConfig(options.homeDir);
  if (saved?.apiKey) {
    return { apiKey: saved.apiKey, source: 'config' };
  }

  return { apiKey: undefined, source: 'none' };
}
