// SPDX-License-Identifier: Apache-2.0
import {
  estimateListPriceEquivalent,
  type ListPriceEquivalentSummary,
  type ListPriceModelUsageEntry,
} from '@wireseal/shared';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';
import { DEFAULT_API_BASE_URL, normalizeApiBaseUrl, type FetchLike } from '../lib/http.js';

export const SUPPORTED_USAGE_WINDOWS = ['24h', '7d', '30d'] as const;
export type UsageWindow = (typeof SUPPORTED_USAGE_WINDOWS)[number];

export function isSupportedUsageWindow(value: string): value is UsageWindow {
  return (SUPPORTED_USAGE_WINDOWS as readonly string[]).includes(value);
}

export interface UsageCommandOptions {
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly window?: UsageWindow;
  readonly fetchFn?: FetchLike;
}

export interface UsageResult {
  readonly ok: boolean;
  readonly apiBaseUrl: string;
  readonly window: UsageWindow;
  readonly telemetry: Record<string, unknown> | null;
  readonly error: string | null;
}

export async function runUsage(options: UsageCommandOptions = {}): Promise<UsageResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const window: UsageWindow = options.window ?? '24h';
  const apiKey = options.apiKey?.trim();

  if (!apiKey) {
    return {
      ok: false,
      apiBaseUrl,
      window,
      telemetry: null,
      error:
        'Missing Wireseal API key. Run `wireseal login`, set WIRESEAL_API_KEY, or pass --key wsl_live_...',
    };
  }

  let res: Response;
  try {
    res = await fetchFn(`${apiBaseUrl}/v1/account/telemetry?window=${encodeURIComponent(window)}`, {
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
      window,
      telemetry: null,
      error: `Failed to fetch telemetry: ${err instanceof Error ? err.message : String(err)}`,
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
      window,
      telemetry: null,
      error: `Account telemetry request failed (${detail}).`,
    };
  }

  const telemetry = (await res.json()) as Record<string, unknown>;
  return {
    ok: true,
    apiBaseUrl,
    window,
    telemetry,
    error: null,
  };
}

function computeTelemetryPricingSummary(
  telemetry: Record<string, unknown>,
): ListPriceEquivalentSummary | null {
  const rawByModel = telemetry['byModel'];
  if (!Array.isArray(rawByModel) || rawByModel.length === 0) {
    return null;
  }
  const entries: ListPriceModelUsageEntry[] = [];
  for (const row of rawByModel) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    const modelId = typeof rec['modelId'] === 'string' ? rec['modelId'] : '';
    if (!modelId) continue;
    entries.push({
      modelId,
      promptTokens: Number(rec['promptTokens'] ?? 0),
      completionTokens: Number(rec['completionTokens'] ?? 0),
    });
  }
  if (entries.length === 0) return null;
  return estimateListPriceEquivalent(entries);
}

export function formatUsageResult(result: UsageResult, noColor?: boolean): string {
  const s = createStyler(noColor);
  const lines: string[] = [
    `${s.bold('wireseal usage')}  ${result.ok ? s.passBadge(result.window.toUpperCase()) : s.failBadge('ERROR')}`,
    formatDivider(s),
    formatKvLine(s, 'Gateway', result.apiBaseUrl),
  ];

  if (!result.ok || !result.telemetry) {
    lines.push(`  ${s.red('✖')} ${result.error ?? 'Unknown error'}`);
    lines.push(formatDivider(s));
    return lines.join('\n');
  }

  const t = result.telemetry;
  const totals =
    t['totalsInWindow'] && typeof t['totalsInWindow'] === 'object'
      ? (t['totalsInWindow'] as Record<string, unknown>)
      : null;

  const requests = Number(totals?.['requests'] ?? t['requestsToday'] ?? 0);
  const promptTokens = Number(totals?.['promptTokens'] ?? t['promptTokensToday'] ?? 0);
  const completionTokens = Number(totals?.['completionTokens'] ?? t['completionTokensToday'] ?? 0);
  const failovers = Number(
    totals?.['failovers'] ?? totals?.['failoversDodged'] ?? t['failoversDodgedToday'] ?? 0,
  );
  const rawUsdSaved = totals?.['estimatedUsdSaved'] ?? t['estimatedUsdSavedToday'];
  const pricingSummary = computeTelemetryPricingSummary(t);

  lines.push(formatKvLine(s, 'Window', result.window));
  lines.push(formatKvLine(s, 'Requests', String(requests)));
  lines.push(
    formatKvLine(
      s,
      'Tokens',
      `${promptTokens.toLocaleString('en-US')} prompt / ${completionTokens.toLocaleString('en-US')} completion`,
    ),
  );
  lines.push(formatKvLine(s, 'Completed After Failover', String(failovers)));
  if (pricingSummary) {
    if (!pricingSummary.hasKnownPricing && pricingSummary.totalTokens > 0) {
      lines.push(formatKvLine(s, 'List-Price Equiv.', s.amber('unknown (no reference prices)')));
    } else {
      const coverageLabel =
        pricingSummary.coveragePct === null
          ? ''
          : pricingSummary.coveragePct < 100
            ? ` (${pricingSummary.coveragePct}% priced; ${pricingSummary.unpricedModels.length} unpriced model${pricingSummary.unpricedModels.length === 1 ? '' : 's'} excluded)`
            : ' (100% priced)';
      lines.push(
        formatKvLine(
          s,
          'List-Price Equiv.',
          `${s.emerald(`$${pricingSummary.estimatedUsd.toFixed(4)}`)}${coverageLabel}`,
        ),
      );
    }
  } else if (typeof rawUsdSaved === 'number' && Number.isFinite(rawUsdSaved)) {
    lines.push(
      formatKvLine(
        s,
        'List-Price Equiv.',
        `${s.emerald(`$${rawUsdSaved.toFixed(4)}`)} (coverage unknown)`,
      ),
    );
  } else {
    lines.push(formatKvLine(s, 'List-Price Equiv.', s.amber('unknown')));
  }

  const byProvider =
    t['byProvider'] && typeof t['byProvider'] === 'object'
      ? (t['byProvider'] as Record<string, unknown>)
      : null;
  if (byProvider && Object.keys(byProvider).length > 0) {
    const summary = Object.entries(byProvider)
      .sort((a, b) => Number(b[1]) - Number(a[1]))
      .slice(0, 6)
      .map(([p, count]) => `${p}=${String(count)}`)
      .join(', ');
    lines.push(formatKvLine(s, 'By Provider', summary));
  }

  const cooldowns = Array.isArray(t['activeCooldowns'])
    ? (t['activeCooldowns'] as Array<Record<string, unknown>>)
    : [];
  if (cooldowns.length > 0) {
    lines.push(
      formatKvLine(
        s,
        'Active Cooldowns',
        s.amber(
          cooldowns
            .map((c) => String(c['provider'] ?? 'unknown'))
            .join(', '),
        ),
      ),
    );
  } else {
    lines.push(formatKvLine(s, 'Active Cooldowns', s.emerald('none')));
  }

  lines.push(formatDivider(s));
  return lines.join('\n');
}
