// SPDX-License-Identifier: Apache-2.0
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';
import { resolveSavedApiKey } from '../lib/config.js';
import { readModelRows, type FetchLike } from '../lib/http.js';

export interface ModelsCommandOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
  readonly homeDir?: string;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly zdrOnly?: boolean;
  readonly modality?: string;
  readonly fetchFn?: FetchLike;
}

export interface CliModelEntry {
  readonly id: string;
  readonly ownedBy: string;
  readonly modality: string;
  readonly zdr: boolean;
  readonly zdrCapable: boolean;
  readonly accessible: boolean | null;
  readonly isAlias: boolean;
  readonly isCombo: boolean;
  readonly p50TtftMs: number | null;
}

export interface ModelsResult {
  readonly ok: boolean;
  readonly apiBaseUrl: string;
  readonly filters: {
    readonly zdrOnly: boolean;
    readonly modality: string | null;
  };
  readonly count: number;
  readonly models: readonly CliModelEntry[];
  readonly error: string | null;
}

export async function runModels(options: ModelsCommandOptions = {}): Promise<ModelsResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const { apiBaseUrl, apiKey } = await resolveSavedApiKey({ ...options, env: options.env ?? process.env });
  const zdrOnly = options.zdrOnly === true;
  const rawModality = options.modality?.trim().toLowerCase() || null;
  const modalityFilter = rawModality === 'embedding' ? 'embeddings' : rawModality;

  const qs = new URLSearchParams({ include_media: 'true' });
  if (zdrOnly) qs.set('zdr', 'true');
  if (modalityFilter && modalityFilter !== 'chat') {
    qs.set('modality', modalityFilter);
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }

  let res: Response;
  try {
    res = await fetchFn(`${apiBaseUrl}/v1/models?${qs.toString()}`, { method: 'GET', headers, redirect: 'manual' });
  } catch (err) {
    return {
      ok: false,
      apiBaseUrl,
      filters: { zdrOnly, modality: modalityFilter },
      count: 0,
      models: [],
      error: `Failed to fetch models: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!res.ok) {
    void res.body?.cancel().catch(() => {});
    return {
      ok: false,
      apiBaseUrl,
      filters: { zdrOnly, modality: modalityFilter },
      count: 0,
      models: [],
      error: `Gateway returned HTTP ${res.status} from /v1/models.`,
    };
  }

  const rawRows = await readModelRows(res);
  if (!rawRows) {
    return {
      ok: false, apiBaseUrl, filters: { zdrOnly, modality: modalityFilter }, count: 0,
      models: [], error: 'Gateway returned an invalid model list from /v1/models.',
    };
  }

  const mapped: CliModelEntry[] = rawRows
    .map((row): CliModelEntry => {
      const id = row.id;
      const privacy =
        row['x_privacy'] && typeof row['x_privacy'] === 'object'
          ? (row['x_privacy'] as Record<string, unknown>)
          : row['privacy'] && typeof row['privacy'] === 'object'
            ? (row['privacy'] as Record<string, unknown>)
            : undefined;
      const verification =
        row['x_verification'] && typeof row['x_verification'] === 'object'
          ? (row['x_verification'] as Record<string, unknown>)
          : row['verification'] && typeof row['verification'] === 'object'
            ? (row['verification'] as Record<string, unknown>)
            : undefined;
      const wiresealMeta =
        row['wireseal'] && typeof row['wireseal'] === 'object'
          ? (row['wireseal'] as Record<string, unknown>)
          : undefined;
      const routes = Array.isArray(row['routes'])
        ? (row['routes'] as Array<Record<string, unknown>>)
        : [];
      const hasZdrRoute = routes.some((r) => r && r['privacy_policy'] === 'zdr');
      const allRoutesZdr =
        routes.length > 0 && routes.every((r) => r && r['privacy_policy'] === 'zdr');

      const hasExplicitZdrFlag =
        row['x_zdr'] !== undefined || privacy?.['zdr'] !== undefined || row['zdr'] !== undefined;
      const zdr =
        row['x_zdr'] === true ||
        privacy?.['zdr'] === true ||
        row['zdr'] === true ||
        (!hasExplicitZdrFlag && allRoutesZdr);
      const zdrCapable =
        zdr ||
        row['x_zdr_capable'] === true ||
        privacy?.['zdr_capable'] === true ||
        privacy?.['policy'] === 'zdr-capable' ||
        privacy?.['policy'] === 'zdr' ||
        hasZdrRoute;
      const rawRowModality =
        typeof row['modality'] === 'string' && row['modality'].trim()
          ? row['modality'].trim().toLowerCase()
          : 'chat';
      const modality = rawRowModality === 'embedding' ? 'embeddings' : rawRowModality;

      const accessible =
        typeof row['x_accessible'] === 'boolean'
          ? row['x_accessible']
          : typeof wiresealMeta?.['user_has_access'] === 'boolean'
            ? wiresealMeta['user_has_access']
            : null;

      const p50TtftMs =
        typeof row['x_live_ttft_ms'] === 'number'
          ? row['x_live_ttft_ms']
          : typeof verification?.['median_ttft_ms'] === 'number'
            ? verification['median_ttft_ms']
            : typeof row['live_ttft_ms'] === 'number'
              ? row['live_ttft_ms']
              : null;

      return {
        id,
        ownedBy: typeof row['owned_by'] === 'string' ? row['owned_by'] : 'wireseal',
        modality,
        zdr,
        zdrCapable,
        accessible,
        isAlias: row['is_alias'] === true,
        isCombo: id.startsWith('wireseal/combo/') || row['owned_by'] === 'wireseal-combo',
        p50TtftMs,
      };
    })
    .filter((m) => (!zdrOnly ? true : m.zdr || m.zdrCapable))
    .filter((m) => (!modalityFilter ? true : m.modality === modalityFilter));

  return {
    ok: true,
    apiBaseUrl,
    filters: { zdrOnly, modality: modalityFilter },
    count: mapped.length,
    models: mapped,
    error: null,
  };
}

export function formatModelsResult(result: ModelsResult, noColor?: boolean): string {
  const s = createStyler(noColor);
  const lines: string[] = [
    `${s.bold('wireseal models')}  ${result.ok ? s.passBadge(`${result.count} MODELS`) : s.failBadge('ERROR')}`,
    formatDivider(s),
    formatKvLine(s, 'Gateway', result.apiBaseUrl),
  ];

  if (result.filters.zdrOnly || result.filters.modality) {
    const active = [
      ...(result.filters.zdrOnly ? ['--zdr'] : []),
      ...(result.filters.modality ? [`--modality=${result.filters.modality}`] : []),
    ];
    lines.push(formatKvLine(s, 'Filters', active.join(' ')));
  }

  if (!result.ok) {
    lines.push(`  ${s.red('✖')} ${result.error ?? 'Unknown error'}`);
    lines.push(formatDivider(s));
    return lines.join('\n');
  }

  lines.push(formatDivider(s));
  if (result.models.length === 0) {
    lines.push(s.dim('  No models matched the selected filters.'));
  } else {
    lines.push(
      `  ${s.dim('MODEL ID'.padEnd(42))} ${s.dim('MODALITY'.padEnd(10))} ${s.dim('ZDR'.padEnd(8))} ${s.dim('ACCESS')}`,
    );
    for (const m of result.models) {
      const zdrLabel = m.zdr ? s.emerald('ZDR') : m.zdrCapable ? s.amber('ZDR*') : s.dim('non-ZDR');
      const accessLabel =
        m.accessible === true
          ? s.emerald('ready')
          : m.accessible === false
            ? s.dim('connect pool')
            : s.dim('public');
      lines.push(
        `  ${m.id.padEnd(42)} ${m.modality.padEnd(10)} ${zdrLabel.padEnd(8)} ${accessLabel}`,
      );
    }
  }

  lines.push(formatDivider(s));
  return lines.join('\n');
}
