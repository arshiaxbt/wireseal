// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';
import { DEFAULT_API_BASE_URL, normalizeApiBaseUrl, type FetchLike } from '../lib/http.js';

export interface CooldownsClearOptions {
  readonly provider?: string;
  readonly keyLabel?: string;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly fetchFn?: FetchLike;
}

export interface ClearedCooldownEntry {
  readonly provider: string;
  readonly keyLabel: string | null;
  readonly cleared: boolean;
  readonly clearedCount: number;
}

export interface CooldownsClearResult {
  readonly ok: boolean;
  readonly apiBaseUrl: string;
  readonly cleared: readonly ClearedCooldownEntry[];
  readonly totalCleared: number;
  readonly error: string | null;
}

export async function runCooldownsClear(
  options: CooldownsClearOptions = {},
): Promise<CooldownsClearResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const apiKey = options.apiKey?.trim();

  if (!apiKey) {
    return {
      ok: false,
      apiBaseUrl,
      cleared: [],
      totalCleared: 0,
      error:
        'Missing Wireseal API key. Run `wireseal login`, set WIRESEAL_API_KEY, or pass --key wsl_live_...',
    };
  }

  if ((options.provider !== undefined && !options.provider.trim()) ||
      (options.keyLabel !== undefined && (!options.provider?.trim() || !options.keyLabel.trim()))) {
    return {
      ok: false, apiBaseUrl, cleared: [], totalCleared: 0,
      error: 'Provide a nonempty --provider when targeting a --key-label.',
    };
  }
  const targets: Array<{ provider: string; keyLabel?: string }> = [];
  if (options.provider?.trim()) {
    targets.push({
      provider: options.provider.trim(),
      ...(options.keyLabel?.trim() ? { keyLabel: options.keyLabel.trim() } : {}),
    });
  } else {
    // Discover active cooldowns from /v1/account/telemetry and clear every active provider
    let telRes: Response;
    try {
      telRes = await fetchFn(`${apiBaseUrl}/v1/account/telemetry`, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
      });
    } catch (err) {
      return {
        ok: false,
        apiBaseUrl,
        cleared: [],
        totalCleared: 0,
        error: `Failed to inspect active cooldowns: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    if (!telRes.ok) {
      return {
        ok: false,
        apiBaseUrl,
        cleared: [],
        totalCleared: 0,
        error: `Failed to inspect active cooldowns (HTTP ${telRes.status}). Pass --provider <id> to clear a specific provider.`,
      };
    }

    const tel = z.object({
      activeCooldowns: z.array(z.object({
        provider: z.string().trim().min(1), keyLabel: z.string().trim().min(1).nullish(),
      })),
    }).safeParse(await telRes.json().catch(() => null));
    if (!tel.success) {
      return { ok: false, apiBaseUrl, cleared: [], totalCleared: 0, error: 'Invalid cooldown telemetry.' };
    }
    const seen = new Set<string>();
    for (const item of tel.data.activeCooldowns) {
      const prov = item.provider;
      const label = item.keyLabel;
      const dedupeKey = `${prov}:${label ?? ''}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      targets.push({ provider: prov, ...(label ? { keyLabel: label } : {}) });
    }
  }

  if (targets.length === 0) {
    return {
      ok: true,
      apiBaseUrl,
      cleared: [],
      totalCleared: 0,
      error: null,
    };
  }

  const clearedEntries: ClearedCooldownEntry[] = [];
  for (const target of targets) {
    const body: Record<string, string> = { provider: target.provider };
    if (target.keyLabel) body['keyLabel'] = target.keyLabel;

    let res: Response;
    try {
      res = await fetchFn(`${apiBaseUrl}/v1/account/cooldowns/clear`, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      return {
        ok: false,
        apiBaseUrl,
        cleared: clearedEntries,
        totalCleared: clearedEntries.reduce((sum, e) => sum + e.clearedCount, 0),
        error: `Failed to clear cooldown for ${target.provider}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errJson = (await res.json()) as { error?: { message?: string } };
        if (errJson?.error?.message) detail = `HTTP ${res.status}: ${errJson.error.message}`;
      } catch {
        // ignore
      }
      return {
        ok: false,
        apiBaseUrl,
        cleared: clearedEntries,
        totalCleared: clearedEntries.reduce((sum, e) => sum + e.clearedCount, 0),
        error: `Failed to clear cooldown for "${target.provider}" (${detail}).`,
      };
    }

    const parsed = z.object({
      ok: z.literal(true), provider: z.literal(target.provider),
      keyLabel: z.string().nullish(), cleared: z.boolean(), clearedCount: z.number().int().nonnegative(),
    }).safeParse(await res.json().catch(() => null));
    if (!parsed.success || parsed.data.cleared !== (parsed.data.clearedCount > 0) ||
        (parsed.data.keyLabel ?? null) !== (target.keyLabel ?? null)) {
      return {
        ok: false, apiBaseUrl, cleared: clearedEntries,
        totalCleared: clearedEntries.reduce((sum, e) => sum + e.clearedCount, 0),
        error: 'Invalid cooldown clear confirmation.',
      };
    }
    const json = parsed.data;
    clearedEntries.push({
      provider: json.provider,
      keyLabel: json.keyLabel ?? null,
      cleared: json.cleared,
      clearedCount: json.clearedCount,
    });
  }

  return {
    ok: true,
    apiBaseUrl,
    cleared: clearedEntries,
    totalCleared: clearedEntries.reduce((sum, e) => sum + e.clearedCount, 0),
    error: null,
  };
}

export function formatCooldownsClearResult(result: CooldownsClearResult, noColor?: boolean): string {
  const s = createStyler(noColor);
  const lines: string[] = [
    `${s.bold('wireseal cooldowns clear')}  ${result.ok ? s.passBadge(`${result.totalCleared} CLEARED`) : s.failBadge('ERROR')}`,
    formatDivider(s),
    formatKvLine(s, 'Gateway', result.apiBaseUrl),
  ];

  if (!result.ok) {
    lines.push(`  ${s.red('✖')} ${result.error ?? 'Unknown error'}`);
    lines.push(formatDivider(s));
    return lines.join('\n');
  }

  if (result.cleared.length === 0) {
    lines.push(s.emerald('  No active provider cooldowns found.'));
  } else {
    for (const entry of result.cleared) {
      lines.push(
        `  ${s.emerald('✓')} ${s.bold(entry.provider)}${entry.keyLabel ? ` (${entry.keyLabel})` : ''} — cleared ${entry.clearedCount} cooldown(s)`,
      );
    }
  }

  lines.push(formatDivider(s));
  return lines.join('\n');
}
