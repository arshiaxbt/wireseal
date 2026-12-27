// SPDX-License-Identifier: Apache-2.0
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { verifyCheckpoint } from '@wireseal/shared';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';
import {
  DEFAULT_API_BASE_URL,
  fetchJwks,
  resolvePublicKeys,
  type FetchLike,
} from '../lib/http.js';
import { credentialBase, resolveSavedApiKey, type WiresealCliConfig } from '../lib/config.js';

export interface DoctorCommandOptions {
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly cwd?: string;
  readonly homeDir?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchFn?: FetchLike;
}

export interface DoctorCheckItem {
  readonly name: string;
  readonly status: 'pass' | 'warn' | 'fail';
  readonly detail: string;
}

export interface DoctorResult {
  readonly ok: boolean;
  readonly apiBaseUrl: string;
  readonly hasApiKey: boolean;
  readonly apiKeySource: 'flag' | 'env' | 'dotenv' | 'config' | 'claude-settings' | 'none';
  readonly connectedModelsCount: number | null;
  readonly treeSize: number | null;
  readonly checks: readonly DoctorCheckItem[];
}

async function detectApiKeyFromClaudeSettings(homeDir?: string): Promise<WiresealCliConfig | null> {
  if (!homeDir) return null;
  try {
    const raw = await readFile(join(homeDir, '.claude', 'settings.json'), 'utf8');
    const parsed = JSON.parse(raw) as { env?: Record<string, unknown> };
    const token = parsed?.env?.ANTHROPIC_AUTH_TOKEN ?? parsed?.env?.WIRESEAL_API_KEY;
    if (typeof token === 'string' && token.trim().startsWith('wsl_')) {
      const base = parsed.env?.ANTHROPIC_BASE_URL;
      return { apiKey: token.trim(), apiBaseUrl: typeof base === 'string' ? base : DEFAULT_API_BASE_URL };
    }
  } catch {
    // Not installed or unreadable
  }
  return null;
}

export async function runDoctor(options: DoctorCommandOptions = {}): Promise<DoctorResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const env = options.env ?? process.env;
  const checks: DoctorCheckItem[] = [];

  const resolved = await resolveSavedApiKey({ ...options, env });
  let { apiKey: resolvedKey, apiBaseUrl } = resolved;
  let apiKeySource: DoctorResult['apiKeySource'] = resolved.source;
  if (!resolvedKey) {
    const claude = await detectApiKeyFromClaudeSettings(options.homeDir);
    if (claude?.apiKey) {
      apiBaseUrl = credentialBase(claude.apiBaseUrl ?? DEFAULT_API_BASE_URL,
        options.apiBaseUrl ?? env.WIRESEAL_API_URL ?? env.WIRESEAL_API_BASE);
      resolvedKey = claude.apiKey;
      apiKeySource = 'claude-settings';
    }
  }

  checks.push(
    resolvedKey
      ? {
          name: 'Local API Key',
          status: 'pass',
          detail: `Found via ${apiKeySource} (${resolvedKey.slice(0, 14)}…)`,
        }
      : {
          name: 'Local API Key',
          status: 'warn',
          detail: 'No WIRESEAL_API_KEY found in flags, env, .env, or ~/.claude/settings.json. Run `npx wireseal-verify init` or visit https://wireseal.dev/keys.',
        },
  );

  // 2. Gateway /health check
  try {
    const t0 = Date.now();
    const res = await fetchFn(`${apiBaseUrl}/health`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const ms = Math.max(1, Date.now() - t0);
    if (res.ok && (await res.json().catch(() => null))?.ok === true) {
      checks.push({ name: 'Gateway Health', status: 'pass', detail: `HTTP ${res.status} (${ms}ms)` });
    } else {
      checks.push({ name: 'Gateway Health', status: 'fail', detail: `HTTP ${res.status}` });
    }
  } catch (err) {
    checks.push({
      name: 'Gateway Health',
      status: 'fail',
      detail: err instanceof Error ? err.message : 'Unreachable',
    });
  }

  // 3. Ed25519 JWKS + C2SP Merkle Checkpoint cryptographic check
  let treeSize: number | null = null;
  try {
    const jwks = await fetchJwks(apiBaseUrl, fetchFn);
    const resolvedKeys = await resolvePublicKeys(jwks);
    const firstKey = resolvedKeys[0];
    if (!firstKey) {
      checks.push({ name: 'Ed25519 JWKS', status: 'fail', detail: 'No valid Ed25519 signing keys found' });
    } else {
      checks.push({
        name: 'Ed25519 JWKS',
        status: 'pass',
        detail: `${resolvedKeys.length} signing key(s) loaded (${resolvedKeys.map((k) => k.kid).join(', ')})`,
      });

      const cpRes = await fetchFn(`${apiBaseUrl}/v1/transparency/checkpoint`, {
        method: 'GET',
        headers: { Accept: 'text/plain' },
      });
      if (cpRes.ok) {
        const noteText = await cpRes.text();
        let verified: Awaited<ReturnType<typeof verifyCheckpoint>> = { valid: false };
        for (const candidate of resolvedKeys) {
          const attempt = await verifyCheckpoint(noteText, candidate.key);
          if (attempt.valid) {
            verified = attempt;
            break;
          }
        }
        if (verified.valid) {
          treeSize = verified.treeSize ?? null;
          checks.push({
            name: 'C2SP Checkpoint',
            status: 'pass',
            detail: `Valid Ed25519 signature (treeSize=${verified.treeSize ?? 0})`,
          });
        } else {
          checks.push({
            name: 'C2SP Checkpoint',
            status: 'fail',
            detail: 'Invalid checkpoint signature',
          });
        }
      } else {
        checks.push({
          name: 'C2SP Checkpoint',
          status: 'warn',
          detail: `Checkpoint endpoint returned HTTP ${cpRes.status}`,
        });
      }
    }
  } catch (err) {
    checks.push({
      name: 'Ed25519 JWKS',
      status: 'fail',
      detail: err instanceof Error ? err.message : 'Failed to load JWKS',
    });
  }

  // 4. Live Models & Connected Pools check
  let connectedModelsCount: number | null = null;
  try {
    const modelHeaders: Record<string, string> = { Accept: 'application/json' };
    if (resolvedKey) {
      modelHeaders.Authorization = `Bearer ${resolvedKey}`;
    }
    const res = await fetchFn(`${apiBaseUrl}/v1/models`, {
      method: 'GET',
      headers: modelHeaders,
    });
    if (res.ok) {
      const json = (await res.json()) as {
        data?: Array<{
          id?: string;
          x_accessible?: boolean;
          is_alias?: boolean;
          wireseal?: { user_has_access?: boolean };
        }>;
      };
      const allRows = Array.isArray(json.data) ? json.data : [];
      const rows = allRows.filter((m) => m.is_alias !== true);
      if (resolvedKey) {
        connectedModelsCount = rows.filter(
          (m) => m.x_accessible === true || m.wireseal?.user_has_access === true,
        ).length;
        checks.push({
          name: 'Connected Models',
          status: connectedModelsCount > 0 ? 'pass' : 'warn',
          detail: `${connectedModelsCount} of ${rows.length} models ready with your connected free pools`,
        });
      } else {
        checks.push({
          name: 'Model Catalog',
          status: rows.length > 0 ? 'pass' : 'warn',
          detail: `${rows.length} verified free models published`,
        });
      }
    } else if (res.status === 401) {
      checks.push({
        name: 'API Key Auth',
        status: 'fail',
        detail: 'API key was rejected (HTTP 401). Issue or refresh your key at https://wireseal.dev/keys.',
      });
    } else {
      checks.push({ name: 'Model Catalog', status: 'fail', detail: `HTTP ${res.status}` });
    }
  } catch (err) {
    checks.push({
      name: 'Model Catalog',
      status: 'fail',
      detail: err instanceof Error ? err.message : 'Request failed',
    });
  }

  const ok = checks.every((c) => c.status !== 'fail');
  return {
    ok,
    apiBaseUrl,
    hasApiKey: Boolean(resolvedKey),
    apiKeySource,
    connectedModelsCount,
    treeSize,
    checks,
  };
}

export function formatDoctorResult(result: DoctorResult, noColor = false): string {
  const s = createStyler(noColor);
  const lines: string[] = [
    `${s.bold('Wireseal Doctor')}  ${result.ok ? s.emerald('HEALTHY') : s.red('ISSUES FOUND')}`,
    formatDivider(s),
    formatKvLine(s, 'Gateway', result.apiBaseUrl),
  ];

  for (const check of result.checks) {
    const icon =
      check.status === 'pass'
        ? s.emerald('✓')
        : check.status === 'warn'
          ? s.amber('!')
          : s.red('✖');
    lines.push(`  ${icon} ${s.bold(check.name)}: ${check.detail}`);
  }

  lines.push(formatDivider(s));
  return lines.join('\n');
}
