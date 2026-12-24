// SPDX-License-Identifier: Apache-2.0
import { COMBO_MODEL_PREFIX } from '@wireseal/shared';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';
import { DEFAULT_API_BASE_URL, normalizeApiBaseUrl, type FetchLike } from '../lib/http.js';

export interface CombosCommandOptions {
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly fetchFn?: FetchLike;
}

export interface CliComboEntry {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly accessible: boolean | null;
}

export interface CombosResult {
  readonly ok: boolean;
  readonly apiBaseUrl: string;
  readonly count: number;
  readonly combos: readonly CliComboEntry[];
  readonly error: string | null;
}

export async function runCombos(options: CombosCommandOptions = {}): Promise<CombosResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const apiKey = options.apiKey?.trim();

  if (!apiKey) {
    return {
      ok: false,
      apiBaseUrl,
      count: 0,
      combos: [],
      error:
        'Missing Wireseal API key. Saved combos are scoped to your account — run `wireseal login` or pass --key wsl_live_...',
    };
  }

  let res: Response;
  try {
    res = await fetchFn(`${apiBaseUrl}/v1/models`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
    });
  } catch (err) {
    return {
      ok: false,
      apiBaseUrl,
      count: 0,
      combos: [],
      error: `Failed to fetch combos: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      apiBaseUrl,
      count: 0,
      combos: [],
      error: `Gateway returned HTTP ${res.status} while listing combos.`,
    };
  }

  const json = (await res.json()) as { data?: Array<Record<string, unknown>> };
  const rows = Array.isArray(json.data) ? json.data : [];

  const combos: CliComboEntry[] = rows
    .filter((row) => {
      const id = String(row['id'] ?? '');
      return id.startsWith(COMBO_MODEL_PREFIX) || row['owned_by'] === 'wireseal-combo';
    })
    .map((row) => {
      const id = String(row['id'] ?? '');
      const wiresealMeta =
        row['wireseal'] && typeof row['wireseal'] === 'object'
          ? (row['wireseal'] as Record<string, unknown>)
          : undefined;
      return {
        id,
        name: typeof row['name'] === 'string' && row['name'].trim() ? row['name'].trim() : id,
        description:
          typeof row['best_for'] === 'string' && row['best_for'].trim()
            ? row['best_for'].trim()
            : 'Custom Combo',
        accessible:
          typeof row['x_accessible'] === 'boolean'
            ? row['x_accessible']
            : typeof wiresealMeta?.['user_has_access'] === 'boolean'
              ? wiresealMeta['user_has_access']
              : null,
      };
    });

  return {
    ok: true,
    apiBaseUrl,
    count: combos.length,
    combos,
    error: null,
  };
}

export function formatCombosResult(result: CombosResult, noColor?: boolean): string {
  const s = createStyler(noColor);
  const lines: string[] = [
    `${s.bold('wireseal combos')}  ${result.ok ? s.passBadge(`${result.count} SAVED`) : s.failBadge('ERROR')}`,
    formatDivider(s),
    formatKvLine(s, 'Gateway', result.apiBaseUrl),
  ];

  if (!result.ok) {
    lines.push(`  ${s.red('✖')} ${result.error ?? 'Unknown error'}`);
    lines.push(formatDivider(s));
    return lines.join('\n');
  }

  lines.push(formatDivider(s));
  if (result.combos.length === 0) {
    lines.push(
      s.dim('  No saved wireseal/combo/* presets found. Create one at https://wireseal.dev/dashboard.'),
    );
  } else {
    for (const combo of result.combos) {
      const status =
        combo.accessible === true
          ? s.emerald('ready')
          : combo.accessible === false
            ? s.amber('connect pool')
            : s.dim('saved');
      lines.push(`  ${s.bold(combo.id.padEnd(36))} ${combo.name} (${combo.description}) [${status}]`);
    }
  }

  lines.push(formatDivider(s));
  return lines.join('\n');
}
