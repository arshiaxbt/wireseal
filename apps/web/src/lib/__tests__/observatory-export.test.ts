// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { escapeCsvCell, formatObservatoryExport } from '@/components/observatory-export';
import type { ObservatoryProviderRow } from '@/components/observatory-view';

const snapshot = {
  generated_at: '2025-03-04T11:04:21.000Z',
  window: '24h',
  data_source: 'analytics-engine',
} as const;

const provider: ObservatoryProviderRow = {
  provider: 'alpha',
  name: 'Alpha, "云"',
  authMode: 'oauth',
  zdr: false,
  activeModelsCount: 3,
  observedCalls24h: 50,
  successRatePct: 98,
  rateLimit429Pct: 0,
  p50TtftMs: 120.5,
  p95TtftMs: null,
  p50TokPerSec: 42,
  avgLatencyMs: null,
  lastObservedAt: null,
};

describe('escapeCsvCell', () => {
  it.each([
    ['A,B', '"A,B"'],
    ['A"B', '"A""B"'],
    ['A\rB', '"A\rB"'],
    ['A\nB', '"A\nB"'],
    ['A\r\nB', '"A\r\nB"'],
    ['A+B@example.org', 'A+B@example.org'],
    ['=1+1', "'=1+1"],
    ['+1', "'+1"],
    ['-1', "'-1"],
    ['@SUM(A1)', "'@SUM(A1)"],
    [' \t=1', "' \t=1"],
    ['=SUM(1,2)', '"\'=SUM(1,2)"'],
  ])('escapes %j', (input, expected) => {
    expect(escapeCsvCell(input)).toBe(expected);
  });

  it('distinguishes numbers from formula-like strings', () => {
    expect(escapeCsvCell(-1)).toBe('-1');
  });
});

describe('formatObservatoryExport', () => {
  const rows = [{ ...provider, provider: 'beta', name: '@Beta' }, provider];

  it('writes stable CSV columns in table order with raw metrics and blank nulls', () => {
    const header =
      'provider,name,authMode,zdr,activeModelsCount,observedCalls24h,successRatePct,' +
      'rateLimit429Pct,p50TtftMs,p95TtftMs,p50TokPerSec,avgLatencyMs,lastObservedAt,' +
      'generated_at,window,data_source';
    const metrics = 'oauth,false,3,50,98,0,120.5,,42,,,2025-03-04T11:04:21.000Z,24h,analytics-engine';
    expect(formatObservatoryExport(snapshot, rows, 'csv')).toBe(
      [header, "beta,'@Beta," + metrics, 'alpha,"Alpha, ""云""",' + metrics].join('\r\n'),
    );
    expect(formatObservatoryExport(snapshot, [], 'csv')).toBe(header);
  });

  it('preserves metadata, types, row order and unmodified names in JSON', () => {
    expect(JSON.parse(formatObservatoryExport(snapshot, rows, 'json'))).toEqual({
      ...snapshot,
      providers: rows,
    });
  });

  it.each(['csv', 'json'] as const)(
    'keeps global integrity rows out of filtered %s downloads',
    (format) => {
      const withIntegrity = {
        ...snapshot,
        integrity_routes: [
          {
            provider: 'beta',
            modelId: 'other',
            observedCalls24h: 2,
            modelMatchPct: 50,
            silentSwapCount24h: 1,
          },
        ],
      };
      expect(formatObservatoryExport(withIntegrity, [provider], format)).toBe(
        formatObservatoryExport(snapshot, [provider], format),
      );
    },
  );
});
