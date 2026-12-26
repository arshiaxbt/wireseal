// SPDX-License-Identifier: AGPL-3.0-only
import type { ObservatoryProviderRow, ObservatorySnapshot } from './observatory-view';

const providerColumns = [
  'provider',
  'name',
  'authMode',
  'zdr',
  'activeModelsCount',
  'observedCalls24h',
  'successRatePct',
  'rateLimit429Pct',
  'p50TtftMs',
  'p95TtftMs',
  'p50TokPerSec',
  'avgLatencyMs',
  'lastObservedAt',
] as const satisfies readonly (keyof ObservatoryProviderRow)[];

export function escapeCsvCell(value: string | number | boolean | null): string {
  if (value == null) return '';
  if (typeof value !== 'string') return String(value);

  // Spreadsheet readers can evaluate formulas even inside quoted CSV fields.
  const text = /^\s*[=+@-]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function formatObservatoryExport(
  snapshot: Pick<ObservatorySnapshot, 'generated_at' | 'window' | 'data_source'>,
  rows: readonly ObservatoryProviderRow[],
  format: 'csv' | 'json',
): string {
  const { generated_at, window, data_source } = snapshot;
  if (format === 'json') {
    return JSON.stringify({ generated_at, window, data_source, providers: rows }, null, 2);
  }

  const header = [...providerColumns, 'generated_at', 'window', 'data_source'].join(',');
  const records = rows.map((row) =>
    [...providerColumns.map((key) => row[key]), generated_at, window, data_source]
      .map(escapeCsvCell)
      .join(','),
  );
  return [header, ...records].join('\r\n');
}
