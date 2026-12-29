// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import { secondsUntilPacificMidnight, secondsUntilUtcMidnight } from '../reset-clock';
import { formatRelativeTime } from '../utils';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('provider reset countdowns', () => {
  it.each([
    ['2026-03-08T08:00:00Z', 23 * 3600],
    ['2026-03-08T09:59:59Z', 21 * 3600 + 1],
    ['2026-03-08T10:00:00Z', 21 * 3600],
    ['2026-03-09T06:59:59.999Z', 1],
    ['2026-03-09T07:00:00Z', 24 * 3600],
    ['2026-11-01T07:00:00Z', 25 * 3600],
    ['2026-11-01T08:30:00Z', 23.5 * 3600],
    ['2026-11-01T09:30:00Z', 22.5 * 3600],
    ['2026-11-02T07:59:59.700Z', 1],
    ['2026-11-02T08:00:00Z', 24 * 3600],
    ['2026-01-01T07:30:00Z', 1800],
    ['2024-02-29T12:00:00Z', 20 * 3600],
  ] as const)('uses the length of the Pacific calendar day at %s', (instant, expected) => {
    expect(secondsUntilPacificMidnight(Date.parse(instant))).toBe(expected);
  });

  it('does not display zero before a UTC reset or reuse a Pacific reset on another day', () => {
    expect(secondsUntilUtcMidnight(Date.parse('2026-12-31T23:59:59.999Z'))).toBe(1);
    expect(secondsUntilUtcMidnight(Date.parse('2027-01-01T00:00:00Z'))).toBe(86400);
    expect(secondsUntilPacificMidnight(Date.parse('2026-08-03T08:00:00Z'))).toBe(23 * 3600);
    expect(secondsUntilPacificMidnight(Date.parse('2026-08-02T08:00:00Z'))).toBe(23 * 3600);
  });

  it('does not format a zoned date on each tick', () => {
    const calls = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts');
    const start = Date.parse('2030-07-01T08:00:00.500Z');
    for (let tick = 0; tick < 60; tick++) {
      expect(secondsUntilPacificMidnight(start + tick * 1000)).toBe(23 * 3600 - tick);
    }
    expect(calls.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('leaves the Pacific time unavailable if the locale runtime lacks the timezone', () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockImplementation(() => {
      throw new RangeError();
    });
    expect(secondsUntilPacificMidnight(Date.parse('2035-08-03T08:00:00Z'))).toBeNull();
  });
});

describe('recent activity', () => {
  it('does not report zero minutes or present a malformed timestamp as recent', () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-06-05T00:01:00Z'));
    expect(formatRelativeTime('2026-06-05T00:00:15Z')).toBe('45s ago');
    expect(formatRelativeTime('2026-06-05T00:00:01Z')).toBe('59s ago');
    expect(formatRelativeTime('2026-06-05T00:00:00Z')).toBe('1m ago');
    expect(formatRelativeTime('unknown')).toBe('pending');
    expect(formatRelativeTime('unknown', 'de')).toBe('—');
  });

  it('accepts telemetry in milliseconds and uses locale-specific time units', () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-06-05T00:01:00Z'));
    expect(formatRelativeTime(Date.parse('2026-06-05T00:00:58Z'), 'de'))
      .toBe(new Intl.RelativeTimeFormat('de', { style: 'short' }).format(-2, 'second'));
    expect(formatRelativeTime(Number.MAX_VALUE, 'de')).toBe('—');
  });
});
